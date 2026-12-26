import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LoaderStrategy } from '@raylens/shared';

const execFileAsync = promisify(execFile);

const AUTO_GLB_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MiB

const BLENDER_CONVERT_PY = `
import bpy, sys, os

argv = sys.argv
idx = argv.index("--") + 1
src_fbx = argv[idx]
dst_glb = argv[idx + 1]
strip_images = argv[idx + 2] == "1"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(
    filepath=src_fbx,
    use_anim=True,
    ignore_leaf_bones=False,
    automatic_bone_orientation=False,
    use_image_search=False if strip_images else True,
)

# Push every imported Action onto NLA tracks on the active Armature/Object so ALL clips export to GLB
armatures = [o for o in bpy.data.objects if o.type == 'ARMATURE']
target_obj = armatures[0] if armatures else (bpy.data.objects[0] if bpy.data.objects else None)
if target_obj is not None and len(bpy.data.actions) > 1:
    if target_obj.animation_data is None:
        target_obj.animation_data_create()
    existing_actions = set()
    for tr in target_obj.animation_data.nla_tracks:
        for st in tr.strips:
            if st.action:
                existing_actions.add(st.action.name)
    for act in bpy.data.actions:
        if act.name in existing_actions:
            continue
        track = target_obj.animation_data.nla_tracks.new()
        track.name = act.name
        start_f = int(act.frame_range[0]) if act.frame_range else 0
        strip = track.strips.new(act.name, start_f, act)
        strip.name = act.name

# Avoid embedding giant external PNGs inside the GLB cache when external PBR maps are already resolved
if strip_images:
    for mat in bpy.data.materials:
        if mat.use_nodes and mat.node_tree:
            for node in list(mat.node_tree.nodes):
                if node.type == 'TEX_IMAGE':
                    mat.node_tree.nodes.remove(node)

os.makedirs(os.path.dirname(dst_glb), exist_ok=True)
tmp_glb = dst_glb + ".tmp.glb"
bpy.ops.export_scene.gltf(
    filepath=tmp_glb,
    export_format='GLB',
    export_texcoords=True,
    export_normals=True,
    export_tangents=True,
    export_materials='EXPORT',
    export_skins=True,
    export_animations=True,
    export_nla_strips=True,
    export_animation_mode='ACTIONS',
    export_yup=True,
)
os.replace(tmp_glb, dst_glb)
`;

export interface FbxPrepareResult {
  loadPath: string;
  loadFormat: 'glb' | 'fbx';
  convertedFromFbx: boolean;
  conversionStatus: 'ready' | 'direct' | 'fallback_direct';
  conversionMessage?: string;
}

export class FbxGlbCache {
  private readonly cacheDir: string;
  private blenderPath: string | null | undefined = undefined;
  private readonly inFlight = new Map<string, Promise<FbxPrepareResult>>();

  constructor(dataDir?: string) {
    const base = dataDir || process.env.RAYLENS_CACHE_DIR || path.join(os.tmpdir(), 'raylens-cache');
    this.cacheDir = path.join(base, 'glb');
  }

  public detectBlenderPath(): string | null {
    if (this.blenderPath !== undefined) return this.blenderPath;

    const candidates: string[] = [];
    if (process.env.RAYLENS_BLENDER_PATH) candidates.push(process.env.RAYLENS_BLENDER_PATH);
    if (process.platform === 'darwin') {
      candidates.push('/Applications/Blender.app/Contents/MacOS/Blender');
      candidates.push('/opt/homebrew/bin/blender');
      candidates.push('/usr/local/bin/blender');
    } else if (process.platform === 'win32') {
      candidates.push('C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe');
      candidates.push('C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe');
      candidates.push('blender.exe');
    } else {
      candidates.push('/usr/bin/blender');
      candidates.push('/usr/local/bin/blender');
    }

    for (const c of candidates) {
      if (path.isAbsolute(c) && fs.existsSync(c)) {
        this.blenderPath = c;
        return c;
      }
    }

    // Fallback PATH search
    const pathEntries = (process.env.PATH || '').split(path.delimiter);
    const binName = process.platform === 'win32' ? 'blender.exe' : 'blender';
    for (const dir of pathEntries) {
      if (!dir) continue;
      const full = path.join(dir, binName);
      if (fs.existsSync(full)) {
        this.blenderPath = full;
        return full;
      }
    }

    this.blenderPath = null;
    return null;
  }

  public isBlenderAvailable(): boolean {
    return this.detectBlenderPath() !== null;
  }

  /** Fast binary scan of FBX header/chunks for animation or skinning markers */
  public looksRiggedOrAnimatedFbx(fbxPath: string): boolean {
    let fd: number | null = null;
    try {
      const stat = fs.statSync(fbxPath);
      if (stat.size >= AUTO_GLB_THRESHOLD_BYTES) return true;
      fd = fs.openSync(fbxPath, 'r');
      const len = Math.min(stat.size, 256 * 1024);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, 0);
      const ascii = buf.toString('latin1');
      return (
        ascii.includes('AnimationStack') ||
        ascii.includes('LimbNode') ||
        ascii.includes('Deformer') ||
        ascii.includes('Skin')
      );
    } catch {
      return false;
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }

  public shouldUseGlbCache(fbxPath: string, loaderMode: LoaderStrategy): boolean {
    if (loaderMode === 'direct_fbx') return false;
    if (!this.isBlenderAvailable()) return false;
    if (loaderMode === 'glb_cache') return true;
    // Auto mode: convert heavy (> 4 MiB) or rigged/animated FBX for 10x faster streaming & multi-clip support
    try {
      const stat = fs.statSync(fbxPath);
      if (stat.size >= AUTO_GLB_THRESHOLD_BYTES) return true;
      return this.looksRiggedOrAnimatedFbx(fbxPath);
    } catch {
      return false;
    }
  }

  private computeCacheFile(fbxPath: string, stripExternalImages: boolean): string {
    const real = fs.realpathSync(fbxPath);
    const stat = fs.statSync(real);
    const hash = crypto
      .createHash('sha1')
      .update(`${real}|${stat.mtimeMs}|${stat.size}|strip=${stripExternalImages ? 1 : 0}|v1`)
      .digest('hex');
    return path.join(this.cacheDir, `${hash}.glb`);
  }

  public async prepareFbx(
    fbxPath: string,
    loaderMode: LoaderStrategy,
    hasExternalTextures: boolean
  ): Promise<FbxPrepareResult> {
    if (!this.shouldUseGlbCache(fbxPath, loaderMode)) {
      return {
        loadPath: fbxPath,
        loadFormat: 'fbx',
        convertedFromFbx: false,
        conversionStatus: 'direct',
      };
    }

    const blender = this.detectBlenderPath();
    if (!blender) {
      return {
        loadPath: fbxPath,
        loadFormat: 'fbx',
        convertedFromFbx: false,
        conversionStatus: 'fallback_direct',
        conversionMessage: 'Blender CLI not found; using direct FBXLoader',
      };
    }

    const cacheFile = this.computeCacheFile(fbxPath, hasExternalTextures);
    if (fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 64) {
      return {
        loadPath: cacheFile,
        loadFormat: 'glb',
        convertedFromFbx: true,
        conversionStatus: 'ready',
        conversionMessage: 'Loaded from cached GLB',
      };
    }

    const existing = this.inFlight.get(cacheFile);
    if (existing) return existing;

    const task = (async (): Promise<FbxPrepareResult> => {
      try {
        fs.mkdirSync(this.cacheDir, { recursive: true });
        await execFileAsync(
          blender,
          [
            '--background',
            '--factory-startup',
            '--python-expr',
            BLENDER_CONVERT_PY,
            '--',
            fbxPath,
            cacheFile,
            hasExternalTextures ? '1' : '0',
          ],
          { timeout: 90_000, maxBuffer: 10 * 1024 * 1024 }
        );
        if (fs.existsSync(cacheFile) && fs.statSync(cacheFile).size > 64) {
          return {
            loadPath: cacheFile,
            loadFormat: 'glb',
            convertedFromFbx: true,
            conversionStatus: 'ready',
            conversionMessage: 'Converted FBX → cached GLB via local Blender',
          };
        }
        throw new Error('Blender produced empty GLB output');
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          loadPath: fbxPath,
          loadFormat: 'fbx',
          convertedFromFbx: false,
          conversionStatus: 'fallback_direct',
          conversionMessage: `Blender cache fallback (${msg.slice(0, 120)}); using direct FBXLoader`,
        };
      } finally {
        this.inFlight.delete(cacheFile);
      }
    })();

    this.inFlight.set(cacheFile, task);
    return task;
  }
}
