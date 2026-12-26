import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import type { AssetStatsSummary, ModelFormat } from '@raylens/shared';

let gltfValidatorPromise: Promise<{ validateBytes: (bytes: Uint8Array) => Promise<unknown> } | null> | null = null;

async function getGltfValidator(): Promise<{ validateBytes: (bytes: Uint8Array) => Promise<unknown> } | null> {
  if (!gltfValidatorPromise) {
    gltfValidatorPromise = import('gltf-validator')
      .then((mod) => {
        const api = (mod as unknown as { default?: { validateBytes?: unknown }; validateBytes?: unknown });
        const fn = api.validateBytes ?? api.default?.validateBytes;
        return typeof fn === 'function' ? { validateBytes: fn as (b: Uint8Array) => Promise<unknown> } : null;
      })
      .catch(() => null);
  }
  return gltfValidatorPromise;
}

export async function inspectAssetStats(
  absPath: string,
  format: ModelFormat,
  loadPath: string,
  loadFormat: ModelFormat
): Promise<AssetStatsSummary> {
  const empty: AssetStatsSummary = {
    triangles: 0,
    vertices: 0,
    meshes: 0,
    materials: 0,
    bones: 0,
    animations: [],
  };

  // Fast GLB/GLTF inspection using @gltf-transform/core (+ optional gltf-validator)
  if (loadFormat === 'glb' || loadFormat === 'gltf') {
    try {
      const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
      const doc = await io.read(loadPath);
      const root = doc.getRoot();
      let triangles = 0;
      let vertices = 0;
      const meshes = root.listMeshes();
      const materials = root.listMaterials();
      const skins = root.listSkins();
      const animations = root.listAnimations().map((a, idx) => a.getName() || `Clip_${idx}`);

      const boneSet = new Set<object>();
      for (const skin of skins) {
        for (const j of skin.listJoints()) boneSet.add(j);
      }

      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

      for (const mesh of meshes) {
        for (const prim of mesh.listPrimitives()) {
          const pos = prim.getAttribute('POSITION');
          if (pos) {
            vertices += pos.getCount();
            const pMin = pos.getMin([0, 0, 0]);
            const pMax = pos.getMax([0, 0, 0]);
            if (pMin[0] < minX) minX = pMin[0];
            if (pMin[1] < minY) minY = pMin[1];
            if (pMin[2] < minZ) minZ = pMin[2];
            if (pMax[0] > maxX) maxX = pMax[0];
            if (pMax[1] > maxY) maxY = pMax[1];
            if (pMax[2] > maxZ) maxZ = pMax[2];
          }
          const idx = prim.getIndices();
          if (idx) {
            triangles += Math.floor(idx.getCount() / 3);
          } else if (pos) {
            triangles += Math.floor(pos.getCount() / 3);
          }
        }
      }

      const boundsMeters: [number, number, number] | undefined =
        Number.isFinite(minX) && Number.isFinite(maxX)
          ? [
              Number((maxX - minX).toFixed(3)),
              Number((maxY - minY).toFixed(3)),
              Number((maxZ - minZ).toFixed(3)),
            ]
          : undefined;

      let validatorErrors: number | undefined;
      let validatorWarnings: number | undefined;
      if (loadFormat === 'glb') {
        const st = fs.statSync(loadPath);
        if (st.size <= 16 * 1024 * 1024) {
          const val = await getGltfValidator();
          if (val) {
            try {
              const bytes = new Uint8Array(fs.readFileSync(loadPath));
              const report = (await val.validateBytes(bytes)) as {
                issues?: { numErrors?: number; numWarnings?: number };
              };
              validatorErrors = report?.issues?.numErrors ?? 0;
              validatorWarnings = report?.issues?.numWarnings ?? 0;
            } catch {
              // ignore validator errors
            }
          }
        }
      }

      return {
        triangles,
        vertices,
        meshes: meshes.length,
        materials: materials.length,
        bones: boneSet.size,
        animations,
        boundsMeters,
        validatorErrors,
        validatorWarnings,
      };
    } catch {
      // Fall through to lightweight fallback
    }
  }

  // Lightweight companion metrics.json reader if present next to asset
  try {
    const metricsPath = path.join(path.dirname(absPath), 'metrics.json');
    if (fs.existsSync(metricsPath)) {
      const m = JSON.parse(fs.readFileSync(metricsPath, 'utf8')) as Record<string, unknown>;
      const clips = Array.isArray(m.clips)
        ? m.clips.map(String)
        : Array.isArray(m.actions)
          ? m.actions.map(String)
          : [];
      const bbox = Array.isArray(m.bbox_m) && m.bbox_m.length === 3
        ? [Number(m.bbox_m[0]), Number(m.bbox_m[1]), Number(m.bbox_m[2])] as [number, number, number]
        : undefined;
      return {
        triangles: Number(m.final_tris ?? m.raw_tris ?? 0) || 0,
        vertices: Number(m.final_verts ?? 0) || 0,
        meshes: 1,
        materials: Number(m.materials ?? 1) || 1,
        bones: Number(m.bones ?? 0) || 0,
        animations: clips,
        boundsMeters: bbox,
      };
    }
  } catch {
    // ignore
  }

  // Fast STL binary triangle count
  if (format === 'stl') {
    try {
      const fd = fs.openSync(absPath, 'r');
      const header = Buffer.alloc(84);
      const n = fs.readSync(fd, header, 0, 84, 0);
      fs.closeSync(fd);
      if (n === 84) {
        const triCount = header.readUInt32LE(80);
        const expectedSize = 84 + triCount * 50;
        if (Math.abs(fs.statSync(absPath).size - expectedSize) <= 2) {
          return {
            triangles: triCount,
            vertices: triCount * 3,
            meshes: 1,
            materials: 1,
            bones: 0,
            animations: [],
          };
        }
      }
    } catch {
      // ignore
    }
  }

  return empty;
}
