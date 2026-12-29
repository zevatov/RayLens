import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  LodVariantInfo,
  ModelFormat,
  ResolvedMaterialBinding,
  ResolvedReferenceAsset,
  ResolvedTextureAsset,
  TextureSlotKind,
} from '@raylens/shared';
import { readImageDimensionsSync } from './image-header.js';

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.tga', '.bmp']);
const MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl']);

const SKIP_INDEX_DIRS = new Set([
  '.git',
  'node_modules',
  'Library',
  'Temp',
  'Obj',
  'Logs',
  'Builds',
  'UserSettings',
  '.raylens',
  '.unitygrab',
  'dist',
  'coverage',
  '.cache',
  '_work',
  'UI',
  'Icons',
  'ShopIcons',
  'Refs',
  'References',
  'Benchmark',
]);

export interface TextureResolutionResult {
  materials: ResolvedMaterialBinding[];
  textures: ResolvedTextureAsset[];
  references: ResolvedReferenceAsset[];
  lods: LodVariantInfo[];
  watchedMatPaths: string[];
  watchedTextureDirs: string[];
  embeddedMaterialNames: string[];
}

interface ParsedUnityMat {
  matPath: string;
  name: string;
  shaderName?: string;
  texGuids: Partial<Record<TextureSlotKind, string>>;
  baseColorFactor?: [number, number, number, number];
  metallic?: number;
  bumpScale?: number;
  smoothness?: number;
  emissionStrength?: number;
  emissionColor?: [number, number, number];
  alphaClip?: boolean;
  alphaCutoff?: number;
  doubleSided?: boolean;
}

interface ProjectAssetIndex {
  createdAt: number;
  matFiles: Array<{ absPath: string; stem: string }>;
  guidToImage: Map<string, string>;
  pbrImages: Array<{ absPath: string; name: string; slot: TextureSlotKind; baseGroup: string }>;
  conceptRefs: Array<{ absPath: string; name: string; stem: string; relHint: string }>;
}

const projectIndexCache = new Map<string, ProjectAssetIndex>();
const PROJECT_INDEX_TTL_MS = 15_000;

export function clearProjectTextureIndexCache(): void {
  projectIndexCache.clear();
}

const UNITY_TEX_PROP_TO_SLOT: Array<[RegExp, TextureSlotKind]> = [
  [/^_(?:BaseMap|MainTex|AlbedoMap|ColorMap|DiffuseMap|Diffuse)$/, 'baseColor'],
  [/^_(?:BumpMap|NormalMap|DetailNormalMap)$/, 'normal'],
  [/^_(?:MaskMap|MADSMap)$/, 'maskMap'],
  [/^_(?:ORMMap|ARMMap)$/, 'orm'],
  [/^_(?:MetallicGlossMap|MetallicMap)$/, 'metallic'],
  [/^_(?:RoughnessMap)$/, 'roughness'],
  [/^_(?:SmoothnessMap)$/, 'smoothness'],
  [/^_(?:OcclusionMap|AOMap)$/, 'ao'],
  [/^_(?:EmissionMap|EmissiveMap)$/, 'emission'],
];

const SUFFIX_PATTERNS: Array<{ slot: TextureSlotKind; regex: RegExp }> = [
  { slot: 'maskMap', regex: /(?:^|[_\-\s.])(maskmap|mads|mask)(?:$|[_\-\s.])/i },
  { slot: 'orm', regex: /(?:^|[_\-\s.])(orm|arm|occlusionroughnessmetallic)(?:$|[_\-\s.])/i },
  { slot: 'baseColor', regex: /(?:^|[_\-\s.])(basecolor|basemap|albedo|diffuse|color|bc|col)(?:$|[_\-\s.])/i },
  { slot: 'normal', regex: /(?:^|[_\-\s.])(normalmap|normal|norm|bump|nrm|nor)(?:$|[_\-\s.])/i },
  { slot: 'metallic', regex: /(?:^|[_\-\s.])(metallicgloss|metallic|metalness|metal)(?:$|[_\-\s.])/i },
  { slot: 'roughness', regex: /(?:^|[_\-\s.])(roughness|rough)(?:$|[_\-\s.])/i },
  { slot: 'smoothness', regex: /(?:^|[_\-\s.])(smoothness|gloss|glossiness)(?:$|[_\-\s.])/i },
  { slot: 'ao', regex: /(?:^|[_\-\s.])(ambientocclusion|occlusion|ao)(?:$|[_\-\s.])/i },
  { slot: 'emission', regex: /(?:^|[_\-\s.])(emissionmap|emissivemap|emission|emissive|emit)(?:$|[_\-\s.])/i },
];

function makeId(prefix: string, absPath: string): string {
  const hash = crypto.createHash('sha1').update(absPath).digest('hex').slice(0, 10);
  return `${prefix}_${hash}`;
}

/**
 * Strips common staging/pipeline suffixes iteratively so working exports like
 * `Mod_Cabin_wn`, `Hero_fixed_textured`, `Car_class_a`, `Prop_LOD0` map back to canonical names.
 */
export function stripWorkingSuffixes(stem: string): string {
  let cur = stem.replace(/\.[^.]+$/, '').replace(/\.\d{3}$/, '');
  const suffixRe =
    /[_\-.](?:wn|fixed|textured|untextured|retopo|decimated|class[_\-]?a|backup|draft|wip|clean|edit|final|split|aligned|baked|preview|rigged|smartrig|mixamo|mesh|model|lod\d+|v\d+)$/i;
  for (let i = 0; i < 4; i++) {
    const next = cur.replace(suffixRe, '');
    if (next === cur || next.length < 3) break;
    cur = next;
  }
  return cur;
}

function normalizeTokens(name: string): string[] {
  return stripWorkingSuffixes(name)
    .replace(/^(?:T|Tex|Mat|M|Ref|SM|SK)_/i, '')
    .replace(/^FleetV\d+_/i, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        t.length >= 2 &&
        ![
          'mat',
          'tex',
          'ref',
          'stand',
          'fleet',
          'v4',
          'v3',
          'v2',
          'ship',
          'mod',
          'prop',
          'env',
          'npc',
          'mesh',
          'body',
          'base',
        ].includes(t)
    );
}

function normalizeMatKey(name: string): string {
  return name
    .replace(/\.mat$/i, '')
    .replace(/\.\d{3}$/, '')
    .replace(/^(?:Mat|M|T|Tex)_/i, '')
    .replace(/^FleetV\d+_/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Fast (< 2 ms) extraction of embedded material slot names directly from FBX / GLB / GLTF / OBJ files
 * so Unity .mat files can be bound 1:1 to exact sub-mesh material slots!
 */
export function extractModelMaterialNames(modelAbsPath: string): string[] {
  try {
    const ext = path.extname(modelAbsPath).toLowerCase();
    const stat = fs.statSync(modelAbsPath);
    const out = new Set<string>();

    if (ext === '.fbx') {
      const fd = fs.openSync(modelAbsPath, 'r');
      try {
        // Binary FBX often stores Material definitions near the tail of large (> 4 MiB) meshes.
        // Scan up to 4 MiB from the head AND up to 4 MiB from the tail so multi-material assets never miss slots.
        const scanSlice = (offset: number, length: number) => {
          if (length <= 0) return;
          const buf = Buffer.alloc(length);
          const bytesRead = fs.readSync(fd, buf, 0, length, offset);
          const raw = buf.subarray(0, bytesRead).toString('latin1');
          const binRe = /([A-Za-z0-9_.\- ]{2,80})\x00\x01Material/g;
          let m: RegExpExecArray | null;
          while ((m = binRe.exec(raw)) !== null) {
            const clean = m[1].trim();
            if (clean && clean !== 'Material') out.add(clean);
          }
          const ascRe = /Material::([A-Za-z0-9_.-]{2,80})/g;
          while ((m = ascRe.exec(raw)) !== null) {
            const clean = m[1].trim();
            if (clean && clean !== 'Material') out.add(clean);
          }
        };
        const headCap = Math.min(stat.size, 4 * 1024 * 1024);
        scanSlice(0, headCap);
        if (stat.size > headCap) {
          const tailCap = Math.min(stat.size - headCap, 4 * 1024 * 1024);
          scanSlice(stat.size - tailCap, tailCap);
        }
      } finally {
        fs.closeSync(fd);
      }
    } else if (ext === '.obj') {
      const cap = Math.min(stat.size, 2 * 1024 * 1024);
      const fd = fs.openSync(modelAbsPath, 'r');
      try {
        const buf = Buffer.alloc(cap);
        fs.readSync(fd, buf, 0, cap, 0);
        const text = buf.toString('utf8');
        const re = /^usemtl\s+(.+)$/gm;
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          const clean = m[1].trim();
          if (clean) out.add(clean);
        }
      } finally {
        fs.closeSync(fd);
      }
    } else if (ext === '.glb' && stat.size > 20) {
      const fd = fs.openSync(modelAbsPath, 'r');
      try {
        const hdr = Buffer.alloc(20);
        fs.readSync(fd, hdr, 0, 20, 0);
        if (hdr.toString('ascii', 0, 4) === 'glTF') {
          const jsonLen = hdr.readUInt32LE(12);
          const chunkType = hdr.readUInt32LE(16);
          if (chunkType === 0x4e4f534a && jsonLen > 2 && jsonLen < 8 * 1024 * 1024) {
            const jBuf = Buffer.alloc(jsonLen);
            fs.readSync(fd, jBuf, 0, jsonLen, 20);
            const parsed = JSON.parse(jBuf.toString('utf8')) as { materials?: Array<{ name?: string }> };
            for (const mat of parsed.materials ?? []) {
              if (mat.name) out.add(mat.name.trim());
            }
          }
        }
      } finally {
        fs.closeSync(fd);
      }
    } else if (ext === '.gltf' && stat.size < 8 * 1024 * 1024) {
      const parsed = JSON.parse(fs.readFileSync(modelAbsPath, 'utf8')) as {
        materials?: Array<{ name?: string }>;
      };
      for (const mat of parsed.materials ?? []) {
        if (mat.name) out.add(mat.name.trim());
      }
    }
    return Array.from(out);
  } catch {
    return [];
  }
}

function scoreMaterialNameDirectMatch(modelMatNames: string[], matFileStem: string): number {
  if (modelMatNames.length === 0) return 0;
  if (/refstand|ref_stand|stagingstand|gallery_acc/i.test(matFileStem)) return 0;
  const candExact = matFileStem.toLowerCase();
  const candNorm = normalizeMatKey(matFileStem);
  if (!candNorm) return 0;

  let best = 0;
  for (const rawModelMat of modelMatNames) {
    const modExact = rawModelMat.replace(/\.\d{3}$/, '').toLowerCase();
    const modNorm = normalizeMatKey(rawModelMat);
    if (!modNorm) continue;

    if (modExact === candExact || modNorm === candNorm) {
      best = Math.max(best, 120);
      continue;
    }
    if (
      modExact.startsWith(`${candExact}_`) ||
      modExact.startsWith(`${candExact}-`) ||
      candExact.startsWith(`${modExact}_`) ||
      candExact.endsWith(`_${modExact}`) ||
      candExact.endsWith(`-${modExact}`) ||
      (candNorm.length >= 6 &&
        modNorm.length >= 6 &&
        (modNorm.startsWith(candNorm) ||
          candNorm.startsWith(modNorm) ||
          candNorm.endsWith(modNorm) ||
          modNorm.endsWith(candNorm)))
    ) {
      best = Math.max(best, 108);
    }
  }
  return best;
}

function stripSlotSuffix(stem: string): string {
  return stem
    .replace(/^(?:T|Tex)_/i, '')
    .replace(
      /[_\-.](?:BaseColor|BaseMap|Albedo|Diffuse|Color|NormalMap|Normal|Bump|MaskMap|Mask|MADS|ORM|ARM|MetallicGloss|Metallic|Metalness|Roughness|Smoothness|Occlusion|AO|EmissionMap|Emission|Emissive)$/i,
      ''
    );
}

function detectSlotFromFilename(filename: string): TextureSlotKind | null {
  const stem = path.basename(filename, path.extname(filename));
  const trailing = stem.match(
    /[_\-.](BaseColor|BaseMap|Albedo|Diffuse|Color|NormalMap|Normal|Bump|MaskMap|Mask|MADS|ORM|ARM|MetallicGloss|Metallic|Metalness|Roughness|Smoothness|Occlusion|AO|EmissionMap|Emission|Emissive)$/i
  );
  if (trailing) {
    const key = trailing[1].toLowerCase();
    if (key === 'maskmap' || key === 'mask' || key === 'mads') return 'maskMap';
    if (key === 'orm' || key === 'arm') return 'orm';
    if (['basecolor', 'basemap', 'albedo', 'diffuse', 'color'].includes(key)) return 'baseColor';
    if (['normalmap', 'normal', 'bump'].includes(key)) return 'normal';
    if (['metallicgloss', 'metallic', 'metalness'].includes(key)) return 'metallic';
    if (key === 'roughness') return 'roughness';
    if (key === 'smoothness') return 'smoothness';
    if (key === 'occlusion' || key === 'ao') return 'ao';
    if (['emissionmap', 'emission', 'emissive'].includes(key)) return 'emission';
  }
  for (const pat of SUFFIX_PATTERNS) {
    if (pat.regex.test(stem)) return pat.slot;
  }
  return null;
}

function safeListDir(dir: string): fs.Dirent[] {
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function collectCandidateDirs(
  modelDir: string,
  extraTexturesDir?: string
): {
  textureDirs: string[];
  materialDirs: string[];
  refDirs: string[];
  lodDirs: string[];
} {
  const parentDir = path.dirname(modelDir);
  const grandParent = path.dirname(parentDir);

  // Mirrored art-tree discovery: e.g. Art/Models/Loc2/Lighthouse -> Art/Textures/Loc2/Lighthouse, Art/Materials/Loc2/Lighthouse
  const mirrorDirs = (targetSegment: string): string[] => {
    const segs = path.resolve(modelDir).split(path.sep);
    const out: string[] = [];
    for (let i = segs.length - 1; i >= 1; i--) {
      if (/^(?:models|meshes|geometry|prefabs|characters)$/i.test(segs[i])) {
        const replaced = [...segs];
        replaced[i] = targetSegment;
        const full = replaced.join(path.sep) || path.sep;
        out.push(full);
        if (i < segs.length - 1) {
          out.push(path.dirname(full));
        }
        break;
      }
    }
    return out;
  };

  const uniq = (list: Array<string | undefined>) => {
    const out: string[] = [];
    const seenKeys = new Set<string>();
    for (const raw of list) {
      if (!raw) continue;
      const resolved = path.resolve(raw);
      if (!fs.existsSync(resolved)) continue;
      let canonical = resolved;
      try {
        canonical = fs.realpathSync(resolved);
      } catch {
        // fallback to resolved
      }
      let key = canonical.toLowerCase();
      try {
        const st = fs.statSync(canonical);
        if (st.dev && st.ino) key = `${st.dev}:${st.ino}`;
      } catch {
        // fallback to lowercase path
      }
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      out.push(canonical);
    }
    return out;
  };

  return {
    textureDirs: uniq([
      extraTexturesDir,
      modelDir,
      path.join(modelDir, 'Textures'),
      path.join(modelDir, 'textures'),
      path.join(modelDir, 'Maps'),
      path.join(modelDir, 'maps'),
      ...mirrorDirs('Textures'),
      ...mirrorDirs('textures'),
      path.join(parentDir, 'Textures'),
      path.join(parentDir, 'textures'),
      path.join(parentDir, 'Maps'),
      path.join(grandParent, 'Textures'),
    ]),
    materialDirs: uniq([
      extraTexturesDir,
      modelDir,
      path.join(modelDir, 'Materials'),
      path.join(modelDir, 'materials'),
      ...mirrorDirs('Materials'),
      ...mirrorDirs('materials'),
      path.join(parentDir, 'Materials'),
      path.join(parentDir, 'materials'),
      path.join(grandParent, 'Materials'),
    ]),
    refDirs: uniq([
      modelDir,
      path.join(modelDir, 'Refs'),
      path.join(modelDir, 'refs'),
      path.join(modelDir, 'References'),
      ...mirrorDirs('Refs'),
      ...mirrorDirs('References'),
      path.join(parentDir, 'Refs'),
      path.join(parentDir, 'refs'),
      path.join(grandParent, 'Refs'),
    ]),
    lodDirs: uniq([
      modelDir,
      path.join(modelDir, 'LODs'),
      path.join(modelDir, 'lods'),
      path.join(modelDir, 'LOD'),
    ]),
  };
}

/** Parse Unity .meta files in candidate texture dirs to map guid -> image absPath */
function indexUnityMetaGuids(dirs: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const dir of dirs) {
    for (const entry of safeListDir(dir)) {
      if (!entry.isFile() || !entry.name.endsWith('.meta')) continue;
      const assetName = entry.name.slice(0, -5);
      const ext = path.extname(assetName).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      const assetPath = path.join(dir, assetName);
      if (!fs.existsSync(assetPath)) continue;
      try {
        const head = fs.readFileSync(path.join(dir, entry.name), 'utf8').slice(0, 256);
        const m = head.match(/^guid:\s*([a-f0-9]{32})/m);
        if (m) map.set(m[1], assetPath);
      } catch {
        // ignore unreadable meta
      }
    }
  }
  return map;
}

/**
 * Tier-3 fast cached project-wide index of .mat files, image .meta GUIDs, and PBR textures.
 * Enables staging exports (_work/, fixed/, objs/) and separate rig folders to find canonical project maps!
 */
function getProjectAssetIndex(projectRoot: string): ProjectAssetIndex {
  const rootKey = path.resolve(projectRoot);
  const now = Date.now();
  const cached = projectIndexCache.get(rootKey);
  if (cached && now - cached.createdAt < PROJECT_INDEX_TTL_MS) {
    return cached;
  }

  const matFiles: Array<{ absPath: string; stem: string }> = [];
  const guidToImage = new Map<string, string>();
  const pbrImages: Array<{ absPath: string; name: string; slot: TextureSlotKind; baseGroup: string }> = [];
  const conceptRefs: Array<{ absPath: string; name: string; stem: string; relHint: string }> = [];

  // Prefer Assets/ subfolder on Unity projects to skip unrelated root folders cleanly
  const assetsDir = path.join(rootKey, 'Assets');
  const startDir = fs.existsSync(assetsDir) && fs.statSync(assetsDir).isDirectory() ? assetsDir : rootKey;

  const queue: Array<{ dir: string; depth: number }> = [{ dir: startDir, depth: 0 }];
  const MAX_DEPTH = 9;
  let dirsVisited = 0;

  while (queue.length > 0 && dirsVisited < 1800) {
    const { dir, depth } = queue.shift()!;
    dirsVisited += 1;
    const entries = safeListDir(dir);

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (SKIP_INDEX_DIRS.has(entry.name)) continue;
        if (depth < MAX_DEPTH) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
        continue;
      }
      if (!entry.isFile()) continue;

      const low = entry.name.toLowerCase();
      if (low.endsWith('.mat')) {
        matFiles.push({
          absPath: path.join(dir, entry.name),
          stem: path.basename(entry.name, '.mat'),
        });
        continue;
      }

      if (low.endsWith('.meta')) {
        const assetName = entry.name.slice(0, -5);
        const aExt = path.extname(assetName).toLowerCase();
        if (!IMAGE_EXTS.has(aExt)) continue;
        const imgAbs = path.join(dir, assetName);
        if (!fs.existsSync(imgAbs)) continue;
        try {
          const head = fs.readFileSync(path.join(dir, entry.name), 'utf8').slice(0, 256);
          const m = head.match(/^guid:\s*([a-f0-9]{32})/m);
          if (m) guidToImage.set(m[1], imgAbs);
        } catch {
          // ignore
        }
        continue;
      }

      const ext = path.extname(low);
      if (!IMAGE_EXTS.has(ext)) continue;
      if (/^(?:ref_|icon_|ui_|sprite_)/i.test(entry.name)) continue;
      const slot = detectSlotFromFilename(entry.name);
      if (!slot) continue;
      const stem = path.basename(entry.name, ext);
      const baseGroup = stripSlotSuffix(stem);
      if (!baseGroup) continue;
      pbrImages.push({
        absPath: path.join(dir, entry.name),
        name: entry.name,
        slot,
        baseGroup,
      });
    }
  }

  // Fast bounded scan of project Concept / Reference directories (Docs/Concepts, Concepts, Refs, References)
  // Deduplicate by realpath / dev:ino so case-insensitive filesystems (macOS APFS / Windows NTFS) never double-scan!
  const rawConceptRoots = [
    path.join(rootKey, 'Docs', 'Concepts'),
    path.join(rootKey, 'docs', 'concepts'),
    path.join(rootKey, 'Concepts'),
    path.join(rootKey, 'concepts'),
    path.join(rootKey, 'Refs'),
    path.join(rootKey, 'References'),
  ];
  const conceptRoots: string[] = [];
  const seenConceptRootKeys = new Set<string>();
  for (const rawDir of rawConceptRoots) {
    try {
      if (!fs.existsSync(rawDir) || !fs.statSync(rawDir).isDirectory()) continue;
      const real = fs.realpathSync(rawDir);
      const st = fs.statSync(real);
      const key = st.dev && st.ino ? `${st.dev}:${st.ino}` : real.toLowerCase();
      if (seenConceptRootKeys.has(key)) continue;
      seenConceptRootKeys.add(key);
      conceptRoots.push(real);
    } catch {
      // ignore
    }
  }

  const cQueue: Array<{ dir: string; depth: number }> = conceptRoots.map((dir) => ({ dir, depth: 0 }));
  let cVisited = 0;
  while (cQueue.length > 0 && cVisited < 250) {
    const { dir, depth } = cQueue.shift()!;
    cVisited += 1;
    for (const entry of safeListDir(dir)) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isDirectory()) {
        if (depth < 5) cQueue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      const absPath = path.join(dir, entry.name);
      const stem = path.basename(entry.name, ext);
      const relHint = path.relative(rootKey, absPath).split(path.sep).join('/');
      conceptRefs.push({ absPath, name: entry.name, stem, relHint });
    }
  }

  const index: ProjectAssetIndex = {
    createdAt: now,
    matFiles,
    guidToImage,
    pbrImages,
    conceptRefs,
  };
  projectIndexCache.set(rootKey, index);
  return index;
}

/** Lightweight parser for Unity YAML .mat files */
export function parseUnityMaterialFile(matPath: string): ParsedUnityMat | null {
  try {
    const content = fs.readFileSync(matPath, 'utf8');
    if (!content.includes('Material:')) return null;
    const nameMatch = content.match(/^[ \t]*m_Name:[ \t]*([^\r\n]+)$/m);
    const parsedName = nameMatch ? nameMatch[1].trim() : '';
    const name = parsedName && !parsedName.endsWith(':') ? parsedName : path.basename(matPath, '.mat');
    const texGuids: Partial<Record<TextureSlotKind, string>> = {};

    const texRegex = /^\s*-\s+(_[A-Za-z0-9_]+):\s*\r?\n\s*m_Texture:\s*\{[^}]*guid:\s*([a-f0-9]{32})/gm;
    let m: RegExpExecArray | null;
    while ((m = texRegex.exec(content)) !== null) {
      const propName = m[1];
      const guid = m[2];
      for (const [pat, slot] of UNITY_TEX_PROP_TO_SLOT) {
        if (pat.test(propName)) {
          if (!texGuids[slot]) texGuids[slot] = guid;
          break;
        }
      }
    }

    const readFloat = (prop: string): number | undefined => {
      const fm = content.match(new RegExp(`^\\s*-\\s+${prop}:\\s*([+-]?\\d+(?:\\.\\d+)?)`, 'm'));
      return fm ? Number.parseFloat(fm[1]) : undefined;
    };

    const metallic = readFloat('_Metallic');
    const bumpScale = readFloat('_BumpScale');
    const smoothness = readFloat('_Smoothness');
    const emissionStrength = readFloat('_EmissionStrength');
    const alphaClipFloat = readFloat('_UseAlphaClip') ?? readFloat('_AlphaClip');
    const alphaCutoff = readFloat('_Cutoff');
    const cullMode = readFloat('_CullMode') ?? readFloat('_Cull');

    let baseColorFactor: [number, number, number, number] | undefined;
    const baseColorMatch = content.match(
      /^\s*-\s+_(?:BaseColor|Color):\s*\{r:\s*([\d.eE+-]+),\s*g:\s*([\d.eE+-]+),\s*b:\s*([\d.eE+-]+),\s*a:\s*([\d.eE+-]+)/m
    );
    if (baseColorMatch) {
      baseColorFactor = [
        Number.parseFloat(baseColorMatch[1]),
        Number.parseFloat(baseColorMatch[2]),
        Number.parseFloat(baseColorMatch[3]),
        Number.parseFloat(baseColorMatch[4]),
      ];
    }

    let emissionColor: [number, number, number] | undefined;
    const emColorMatch = content.match(
      /^\s*-\s+_EmissionColor:\s*\{r:\s*([\d.eE+-]+),\s*g:\s*([\d.eE+-]+),\s*b:\s*([\d.eE+-]+)/m
    );
    if (emColorMatch) {
      emissionColor = [
        Number.parseFloat(emColorMatch[1]),
        Number.parseFloat(emColorMatch[2]),
        Number.parseFloat(emColorMatch[3]),
      ];
    }

    return {
      matPath,
      name,
      texGuids,
      baseColorFactor,
      metallic,
      bumpScale,
      smoothness,
      emissionStrength,
      emissionColor,
      alphaClip: alphaClipFloat !== undefined ? alphaClipFloat > 0.5 : undefined,
      alphaCutoff,
      doubleSided: cullMode !== undefined ? cullMode === 0 : undefined,
    };
  } catch {
    return null;
  }
}

function scoreNameMatch(modelStem: string, modelTokens: string[], candidateName: string): number {
  const stemLow = stripWorkingSuffixes(modelStem).toLowerCase();
  const candLow = candidateName.toLowerCase();

  if (/refstand|ref_stand|stagingstand|gallery_acc/i.test(candLow)) return 0;

  if (candLow === stemLow) return 110;
  if (candLow.includes(stemLow) && stemLow.length >= 4) return 100;
  const cleanCand = candLow.replace(/^(?:mat|t|tex|m)_/i, '').replace(/^fleetv\d+_/i, '');
  if (cleanCand === stemLow) return 108;
  if (stemLow.includes(cleanCand) && cleanCand.length >= 4) return 85;
  if (cleanCand.includes(stemLow) && stemLow.length >= 4) return 92;

  const candTokens = normalizeTokens(candidateName);
  if (modelTokens.length === 0 || candTokens.length === 0) return 0;

  let hits = 0;
  for (const mt of modelTokens) {
    if (candTokens.some((ct) => ct === mt || ct.includes(mt) || mt.includes(ct))) {
      hits += 1;
    }
  }
  if (hits === 0) return 0;
  const ratio = hits / Math.min(modelTokens.length, candTokens.length);
  if (hits >= 2) return 55 + hits * 15;
  const matchedDistinctive = modelTokens.some(
    (mt) =>
      mt.length >= 4 &&
      !/^(?:loc|zone|area|level|lvl|map|island|scene)\d*$/i.test(mt) &&
      candTokens.some((ct) => ct.startsWith(mt) || mt.startsWith(ct))
  );
  if (matchedDistinctive && ratio >= 0.34) return 50;
  return 0;
}

function buildTextureAsset(
  absPath: string,
  projectRoot: string,
  slot: TextureSlotKind,
  materialKey: string,
  source: 'unity_mat' | 'folder_heuristic' | 'project_index'
): ResolvedTextureAsset {
  const stat = fs.statSync(absPath);
  const dims = readImageDimensionsSync(absPath);
  const relPath = path.relative(projectRoot, absPath).split(path.sep).join('/');
  return {
    id: makeId('tex', `${absPath}#${slot}`),
    slot,
    materialKey,
    name: path.basename(absPath),
    absPath,
    relPath,
    format: dims.format,
    byteSize: stat.size,
    mtimeMs: stat.mtimeMs,
    originalWidth: dims.width,
    originalHeight: dims.height,
    source,
  };
}

/**
 * 3-Tier Texture, Unity .mat/.meta GUID, Project-Wide Staging Index, 2D Reference & LOD Resolver.
 */
export function resolveAssetCompanionFiles(
  modelAbsPath: string,
  projectRoot: string,
  options: { texturesDir?: string } = {}
): TextureResolutionResult {
  const modelDir = path.dirname(modelAbsPath);
  const modelExt = path.extname(modelAbsPath).toLowerCase();
  const modelStem = path.basename(modelAbsPath, modelExt);
  const canonicalStem = stripWorkingSuffixes(modelStem);
  const modelTokens = normalizeTokens(canonicalStem);
  const dirs = collectCandidateDirs(modelDir, options.texturesDir);

  const texturesByPath = new Map<string, ResolvedTextureAsset>();
  const materials: ResolvedMaterialBinding[] = [];
  const watchedMatPaths: string[] = [];
  const watchedTextureDirs = new Set<string>(dirs.textureDirs);

  const modelExists = fs.existsSync(modelAbsPath) && fs.statSync(modelAbsPath).isFile();
  const modelMatNames = modelExists ? extractModelMaterialNames(modelAbsPath) : [];

  const addParsedUnityMat = (
    parsed: ParsedUnityMat,
    guidLookup: Map<string, string>,
    directMatMatch: boolean,
    texSource: 'unity_mat' | 'project_index'
  ): boolean => {
    if (materials.some((m) => m.name.toLowerCase() === parsed.name.toLowerCase())) return false;
    const binding: ResolvedMaterialBinding = {
      name: parsed.name,
      matAssetPath: path.relative(projectRoot, parsed.matPath).split(path.sep).join('/'),
      baseColorFactor: parsed.baseColorFactor,
      metallic: parsed.metallic,
      bumpScale: parsed.bumpScale,
      smoothness: parsed.smoothness,
      emissionStrength: parsed.emissionStrength,
      emissionColor: parsed.emissionColor,
      alphaClip: parsed.alphaClip,
      alphaCutoff: parsed.alphaCutoff,
      doubleSided: parsed.doubleSided,
      textures: {},
    };

    let boundAnyTex = false;
    for (const [slotKey, guid] of Object.entries(parsed.texGuids) as Array<[TextureSlotKind, string]>) {
      const imgPath = guidLookup.get(guid);
      if (!imgPath) continue;
      let tex = texturesByPath.get(imgPath);
      if (!tex) {
        tex = buildTextureAsset(imgPath, projectRoot, slotKey, parsed.name, texSource);
        texturesByPath.set(imgPath, tex);
      }
      watchedTextureDirs.add(path.dirname(imgPath));
      binding.textures[slotKey] = tex.id;
      boundAnyTex = true;
    }

    if (boundAnyTex || (directMatMatch && parsed.baseColorFactor)) {
      materials.push(binding);
      watchedMatPaths.push(parsed.matPath);
      return true;
    }
    return false;
  };

  // ── Tier 1: Local Unity .mat + .meta GUID resolution ────────────────────
  const localGuidIndex = indexUnityMetaGuids(dirs.textureDirs);
  if (localGuidIndex.size > 0 || modelMatNames.length > 0) {
    const candidateMats: Array<{ parsed: ParsedUnityMat; score: number; directMatMatch: boolean }> = [];
    for (const mDir of dirs.materialDirs) {
      const isSameDir =
        path.resolve(mDir) === path.resolve(modelDir) ||
        (Boolean(options.texturesDir) && path.resolve(mDir) === path.resolve(options.texturesDir!));
      for (const entry of safeListDir(mDir)) {
        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.mat')) continue;
        const fullMat = path.join(mDir, entry.name);
        const matStem = path.basename(entry.name, '.mat');
        const directScore = scoreMaterialNameDirectMatch(modelMatNames, matStem);
        const stemScore = isSameDir
          ? Math.max(70, scoreNameMatch(canonicalStem, modelTokens, matStem))
          : scoreNameMatch(canonicalStem, modelTokens, matStem);
        const score = Math.max(directScore, stemScore);
        const directMatMatch = directScore >= 100;
        if (score >= 50) {
          const parsed = parseUnityMaterialFile(fullMat);
          const hasTextures = parsed ? Object.keys(parsed.texGuids).length > 0 : false;
          if (parsed && (hasTextures || (directMatMatch && parsed.baseColorFactor))) {
            candidateMats.push({ parsed, score, directMatMatch });
          }
        }
      }
    }

    candidateMats.sort((a, b) => b.score - a.score);
    const bestScore = candidateMats[0]?.score ?? 0;
    const minKeep = bestScore >= 100 ? 85 : bestScore >= 95 ? 70 : 50;

    for (const { parsed, score, directMatMatch } of candidateMats) {
      if (!directMatMatch && score < minKeep) continue;
      addParsedUnityMat(parsed, localGuidIndex, directMatMatch, 'unity_mat');
    }
  }

  // ── Tier 2: Local folder & filename heuristic resolution ────────────────
  const heuristicGroups = new Map<string, Partial<Record<TextureSlotKind, ResolvedTextureAsset>>>();
  const QA_OR_BAKE_RE =
    /^(?:qa[_\-]|baked?[_\-]|render[_\-]|screenshot[_\-]|contact[_\-]sheet|debug[_\-]|tmp[_\-]|temp[_\-]|uv[_\-]?debug)|[_\-](?:qa[_\-]?sheet|sheet|preview|turntable|render|debug|tmp|backup)$/i;

  for (const tDir of dirs.textureDirs) {
    const isExplicitOrSameDir =
      path.resolve(tDir) === path.resolve(modelDir) ||
      (Boolean(options.texturesDir) && path.resolve(tDir) === path.resolve(options.texturesDir!));
    const isMirroredDedicatedDir =
      !isExplicitOrSameDir &&
      path.basename(tDir).toLowerCase() === path.basename(modelDir).toLowerCase() &&
      /textures/i.test(tDir);

    for (const entry of safeListDir(tDir)) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      if (/^(?:Ref_|ref_|concept)/i.test(entry.name)) continue;

      const absImg = path.join(tDir, entry.name);
      if (texturesByPath.has(absImg)) continue;

      const slot = detectSlotFromFilename(entry.name);
      if (!slot) continue;

      const stem = path.basename(entry.name, ext);
      const baseGroup = stripSlotSuffix(stem);
      const directMatScore = scoreMaterialNameDirectMatch(modelMatNames, baseGroup);

      // Skip stray QA contact sheets / intermediate Cycles bake files (e.g. baked_tower_ao.png in _work/)
      // unless they directly match an embedded material name!
      if (QA_OR_BAKE_RE.test(stem) && directMatScore < 100) continue;

      const matchScore = Math.max(
        directMatScore,
        isExplicitOrSameDir || isMirroredDedicatedDir
          ? Math.max(75, scoreNameMatch(canonicalStem, modelTokens, baseGroup))
          : scoreNameMatch(canonicalStem, modelTokens, baseGroup)
      );

      if (!isExplicitOrSameDir && !isMirroredDedicatedDir && matchScore < 50) continue;

      const groupKey = baseGroup || canonicalStem;
      const tex = buildTextureAsset(absImg, projectRoot, slot, groupKey, 'folder_heuristic');
      texturesByPath.set(absImg, tex);

      let grp = heuristicGroups.get(groupKey);
      if (!grp) {
        grp = {};
        heuristicGroups.set(groupKey, grp);
      }
      if (!grp[slot]) grp[slot] = tex;
    }
  }

  for (const [groupKey, slotMap] of heuristicGroups.entries()) {
    const alreadyExists = materials.some((m) => m.name.toLowerCase() === groupKey.toLowerCase());
    if (alreadyExists) continue;
    const texIds: Partial<Record<TextureSlotKind, string>> = {};
    for (const [slot, tex] of Object.entries(slotMap) as Array<[TextureSlotKind, ResolvedTextureAsset]>) {
      texIds[slot] = tex.id;
    }
    materials.push({
      name: groupKey,
      textures: texIds,
    });
  }

  // ── Tier 3: Project-wide staging & cross-folder fallback index ──────────
  // Triggers when local dirs resolved 0 textures OR left any non-glass embedded material slot unmatched.
  const nonGlassModelMats = modelMatNames.filter((n) => !/glass|window|windshield|canopy/i.test(n));
  const isSlotBound = (matName: string) =>
    materials.some((m) => scoreMaterialNameDirectMatch([matName], m.name) >= 100);
  const unmatchedModelMats = nonGlassModelMats.filter((n) => !isSlotBound(n));
  const hasAllSlotsResolved = texturesByPath.size > 0 && unmatchedModelMats.length === 0;

  let projIdxCache: ProjectAssetIndex | null = null;
  const ensureProjectIndex = (): ProjectAssetIndex => {
    if (!projIdxCache) projIdxCache = getProjectAssetIndex(projectRoot);
    return projIdxCache;
  };

  if (!hasAllSlotsResolved && path.resolve(projectRoot) !== path.resolve(modelDir)) {
    const projIdx = ensureProjectIndex();

    // 3A. Match embedded model material names against project .mat files + project GUID index
    if (modelMatNames.length > 0 && projIdx.matFiles.length > 0) {
      const matchedMats: Array<{ parsed: ParsedUnityMat; score: number }> = [];
      for (const mf of projIdx.matFiles) {
        if (/nofog|refstand|stagingstand|gallery_acc/i.test(mf.stem)) continue;
        const directScore = scoreMaterialNameDirectMatch(modelMatNames, mf.stem);
        if (directScore >= 100) {
          const parsed = parseUnityMaterialFile(mf.absPath);
          if (parsed && (Object.keys(parsed.texGuids).length > 0 || Boolean(parsed.baseColorFactor))) {
            matchedMats.push({ parsed, score: directScore });
          }
        }
      }
      matchedMats.sort((a, b) => b.score - a.score);
      for (const { parsed } of matchedMats) {
        addParsedUnityMat(parsed, projIdx.guidToImage, true, 'project_index');
      }
    }

    // 3A-bis. Match any STILL-unmatched embedded material names directly against project PBR texture sets!
    // (Handles Blender/staging exports like Mat_Loc2_LH_TowerExterior -> T_Loc2_LH_TowerExterior_BaseMap.png
    //  even before Unity .mat files exist!)
    const stillUnmatchedMats = nonGlassModelMats.filter((n) => !isSlotBound(n));
    if (stillUnmatchedMats.length > 0 && projIdx.pbrImages.length > 0) {
      for (const rawMat of stillUnmatchedMats) {
        const matchedSlots: Partial<Record<TextureSlotKind, { absPath: string; score: number }>> = {};
        for (const img of projIdx.pbrImages) {
          const s = scoreMaterialNameDirectMatch([rawMat], img.baseGroup);
          if (s < 100) continue;
          const prev = matchedSlots[img.slot];
          if (!prev || s > prev.score) {
            matchedSlots[img.slot] = { absPath: img.absPath, score: s };
          }
        }
        const texIds: Partial<Record<TextureSlotKind, string>> = {};
        for (const [slot, pick] of Object.entries(matchedSlots) as Array<
          [TextureSlotKind, { absPath: string; score: number }]
        >) {
          let tex = texturesByPath.get(pick.absPath);
          if (!tex) {
            tex = buildTextureAsset(pick.absPath, projectRoot, slot, rawMat, 'project_index');
            texturesByPath.set(pick.absPath, tex);
          }
          watchedTextureDirs.add(path.dirname(pick.absPath));
          texIds[slot] = tex.id;
        }
        if (Object.keys(texIds).length > 0) {
          materials.push({
            name: rawMat,
            textures: texIds,
          });
        }
      }
    }

    // 3B. If still 0 textures, match canonical model stem against project PBR texture sets
    if (texturesByPath.size === 0 && projIdx.pbrImages.length > 0) {
      const compactModel = normalizeMatKey(canonicalStem);
      const projGroups = new Map<
        string,
        { score: number; slots: Partial<Record<TextureSlotKind, string>> }
      >();

      for (const img of projIdx.pbrImages) {
        const compactGroup = normalizeMatKey(img.baseGroup);
        let score = 0;
        if (compactGroup && compactModel && compactGroup === compactModel) {
          score = 120;
        } else {
          score = scoreNameMatch(canonicalStem, modelTokens, img.baseGroup);
        }
        // Require high confidence for project-wide fallback to avoid false positives
        if (score < 85) continue;

        let grp = projGroups.get(img.baseGroup);
        if (!grp) {
          grp = { score, slots: {} };
          projGroups.set(img.baseGroup, grp);
        }
        if (score > grp.score) grp.score = score;
        if (!grp.slots[img.slot]) grp.slots[img.slot] = img.absPath;
      }

      const ranked = Array.from(projGroups.entries()).sort((a, b) => b[1].score - a[1].score);
      const topScore = ranked[0]?.[1].score ?? 0;
      for (const [groupKey, entry] of ranked) {
        if (entry.score < topScore - 10) break;
        const texIds: Partial<Record<TextureSlotKind, string>> = {};
        for (const [slot, absImg] of Object.entries(entry.slots) as Array<[TextureSlotKind, string]>) {
          if (texturesByPath.has(absImg)) continue;
          const tex = buildTextureAsset(absImg, projectRoot, slot, groupKey, 'project_index');
          texturesByPath.set(absImg, tex);
          watchedTextureDirs.add(path.dirname(absImg));
          texIds[slot] = tex.id;
        }
        if (Object.keys(texIds).length > 0) {
          materials.push({
            name: groupKey,
            textures: texIds,
          });
        }
      }
    }
  }

  // ── 2D Reference discovery (Local Refs/ + Project Concepts/) ────────────
  const references: ResolvedReferenceAsset[] = [];
  const seenRefs = new Set<string>();
  const addRefFile = (absRef: string) => {
    const resolvedRef = path.resolve(absRef);
    let canonicalRef = resolvedRef;
    try {
      canonicalRef = fs.realpathSync(resolvedRef);
    } catch {
      // fallback
    }
    const dedupKey = canonicalRef.toLowerCase();
    if (seenRefs.has(dedupKey) || !fs.existsSync(canonicalRef)) return;
    seenRefs.add(dedupKey);
    const stat = fs.statSync(canonicalRef);
    const dims = readImageDimensionsSync(canonicalRef);
    references.push({
      id: makeId('ref', canonicalRef),
      name: path.basename(canonicalRef),
      absPath: canonicalRef,
      relPath: path.relative(projectRoot, canonicalRef).split(path.sep).join('/'),
      width: dims.width,
      height: dims.height,
      byteSize: stat.size,
    });
  };

  for (const rDir of dirs.refDirs) {
    const isRefsFolder = /refs|references/i.test(path.basename(rDir));
    for (const entry of safeListDir(rDir)) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!IMAGE_EXTS.has(ext)) continue;
      const stem = path.basename(entry.name, ext);
      const looksLikeRef =
        /^(?:ref[_\-]|concept|approved[_\-])/i.test(stem) || /(?:[_\-]ref|concept|turnaround)$/i.test(stem);
      if (!looksLikeRef && !isRefsFolder) continue;

      const cleanRefStem = stem
        .replace(/^(?:ref|approved)[_\-]/i, '')
        .replace(/[_\-](?:ref|closeup|overview|sheet|turnaround)$/i, '');
      const score = scoreNameMatch(canonicalStem, modelTokens, cleanRefStem);
      if (score < 70 && cleanRefStem.toLowerCase() !== canonicalStem.toLowerCase()) continue;
      addRefFile(path.join(rDir, entry.name));
    }
  }

  // Project-wide Concept / Reference fallback (Docs/Concepts/, Concepts/, Refs/) when local Refs/ found none
  if (references.length === 0 && modelTokens.length > 0) {
    const projIdx = ensureProjectIndex();
    const scoredConcepts: Array<{ absPath: string; score: number }> = [];
    for (const c of projIdx.conceptRefs) {
      const folderAndStem = `${path.basename(path.dirname(c.absPath))}_${c.stem}`;
      const baseScore = Math.max(
        scoreNameMatch(canonicalStem, modelTokens, c.stem),
        scoreNameMatch(canonicalStem, modelTokens, folderAndStem)
      );
      if (baseScore < 70) continue;
      let bonus = 0;
      if (/^approved[_\-]/i.test(c.stem)) bonus += 35;
      if (/closeup|hero|front|turnaround/i.test(c.stem)) bonus += 20;
      if (/overview|sheet|2x2|3col/i.test(c.stem)) bonus += 5;
      scoredConcepts.push({ absPath: c.absPath, score: baseScore + bonus });
    }
    scoredConcepts.sort((a, b) => b.score - a.score);
    for (const item of scoredConcepts.slice(0, 6)) {
      addRefFile(item.absPath);
    }
  }

  // ── LOD Variant discovery (LODs/) ───────────────────────────────────────
  const lods: LodVariantInfo[] = [];
  const lod0Stat = modelExists ? fs.statSync(modelAbsPath) : null;
  const lod0Format = (modelExt.slice(1) || 'glb') as ModelFormat;
  lods.push({
    index: 0,
    label: 'LOD0',
    absPath: modelAbsPath,
    relPath: path.relative(projectRoot, modelAbsPath).split(path.sep).join('/'),
    byteSize: lod0Stat?.size ?? 0,
    format: lod0Format,
  });

  const baseStemNoLod = modelStem.replace(/_LOD\d+$/i, '');
  const lodMap = new Map<number, LodVariantInfo>();
  for (const lDir of dirs.lodDirs) {
    for (const entry of safeListDir(lDir)) {
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MODEL_EXTS.has(ext)) continue;
      const stem = path.basename(entry.name, ext);
      const lm = stem.match(/^(.+)_LOD(\d+)$/i);
      if (!lm) continue;
      if (lm[1].toLowerCase() !== baseStemNoLod.toLowerCase()) continue;
      const idx = Number.parseInt(lm[2], 10);
      if (idx <= 0 || lodMap.has(idx)) continue;
      const absLod = path.join(lDir, entry.name);
      const st = fs.statSync(absLod);
      lodMap.set(idx, {
        index: idx,
        label: `LOD${idx}`,
        absPath: absLod,
        relPath: path.relative(projectRoot, absLod).split(path.sep).join('/'),
        byteSize: st.size,
        format: ext.slice(1) as ModelFormat,
      });
    }
  }
  const sortedLods = Array.from(lodMap.values()).sort((a, b) => a.index - b.index);
  lods.push(...sortedLods);

  return {
    materials,
    textures: Array.from(texturesByPath.values()),
    references,
    lods,
    watchedMatPaths,
    watchedTextureDirs: Array.from(watchedTextureDirs),
    embeddedMaterialNames: modelMatNames,
  };
}
