#!/usr/bin/env node
/**
 * Parameterized local smoke verification script for real-world 3D assets.
 *
 * Usage:
 *   RAYLENS_TEST_ASSETS_DIR=/path/to/your/3d-assets node scripts/verify-local-assets.mjs
 *
 * Keeps zero private paths or project names in the open-source repository while letting
 * developers benchmark RayLens's 3-tier PBR/Unity .mat resolver, Fast-Start FBX->GLB cache,
 * animation/rig inspector, and pin JSON passport schema against arbitrary local model libraries.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveAssetCompanionFiles } from '../packages/server/dist/texture-resolver.js';
import { FbxGlbCache } from '../packages/server/dist/fbx-cache.js';
import { inspectAssetStats } from '../packages/server/dist/asset-inspector.js';
import { computeUvPixelHit, createEmptyUvHit } from '../packages/shared/dist/index.js';

const assetsRoot = process.env.RAYLENS_TEST_ASSETS_DIR || process.argv[2];
if (!assetsRoot || !fs.existsSync(assetsRoot)) {
  console.error('Usage: RAYLENS_TEST_ASSETS_DIR=/path/to/3d-models node scripts/verify-local-assets.mjs [relPath1 relPath2 ...]');
  process.exit(1);
}

const explicitArgs = process.env.RAYLENS_TEST_ASSETS_DIR ? process.argv.slice(2) : process.argv.slice(3);
const explicitRelPaths = explicitArgs.length > 0
  ? explicitArgs
  : (process.env.RAYLENS_TEST_MODEL_LIST || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

function collectModels(dir, out = [], depth = 0) {
  if (depth > 5 || out.length >= 12) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['LODs', 'Archive', 'Old'].includes(entry.name)) continue;
      collectModels(full, out, depth + 1);
    } else if (/\.(glb|gltf|fbx|obj|stl)$/i.test(entry.name) && !/_LOD[1-9]\./i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const models = explicitRelPaths.length > 0
  ? explicitRelPaths.map((rel) => path.resolve(assetsRoot, rel))
  : collectModels(assetsRoot);

const tempCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-smoke-cache-'));
const fbxCache = new FbxGlbCache(tempCacheDir);

console.log(`RayLens Local Asset Smoke Test`);
console.log(`  Assets Root : ${assetsRoot}`);
console.log(`  Blender CLI : ${fbxCache.isBlenderAvailable() ? 'detected' : 'not found (FBXLoader fallback)'}`);
console.log(`  Models      : ${models.length}\n`);

let failures = 0;

for (const modelPath of models) {
  if (!fs.existsSync(modelPath)) {
    console.error(`FAIL [missing] ${modelPath}`);
    failures += 1;
    continue;
  }
  const rel = path.relative(assetsRoot, modelPath);
  const t0 = Date.now();
  try {
    const companion = resolveAssetCompanionFiles(modelPath, assetsRoot);
    const origFormat = path.extname(modelPath).slice(1).toLowerCase();
    let loadPath = modelPath;
    let loadFormat = origFormat;
    let cacheInfo = 'native';

    if (origFormat === 'fbx') {
      const conv = await fbxCache.prepareFbx(modelPath, 'auto', companion.textures.length > 0);
      loadPath = conv.loadPath;
      loadFormat = conv.loadFormat;
      const origMb = (fs.statSync(modelPath).size / (1024 * 1024)).toFixed(2);
      const delMb = (fs.statSync(loadPath).size / (1024 * 1024)).toFixed(2);
      cacheInfo = `${loadFormat} (${origMb}MB -> ${delMb}MB, status=${conv.conversionStatus})`;
    }

    const stats = await inspectAssetStats(modelPath, origFormat, loadPath, loadFormat);
    const ms = Date.now() - t0;
    const slots = companion.textures.map((t) => `${t.slot}:${t.name}`).join(', ') || 'none';
    const animSummary = `${stats.animations.length} clips [${stats.animations.slice(0, 4).join(', ')}] / ${stats.bones} bones`;
    const lodSummary = companion.lods.map((l) => l.label).join('/');
    const refSummary = companion.references.map((r) => r.name).join(', ') || 'none';
    const dims = stats.boundsMeters
      ? `${stats.boundsMeters[0].toFixed(2)}m x ${stats.boundsMeters[1].toFixed(2)}m x ${stats.boundsMeters[2].toFixed(2)}m`
      : 'computed-on-GPU (direct FBX)';

    console.log(`PASS [${ms}ms] ${rel}`);
    console.log(`     delivery : ${cacheInfo}`);
    console.log(`     geometry : ${stats.triangles.toLocaleString()} tris, ${stats.meshes} meshes, ${stats.materials} mats | ${animSummary}`);
    console.log(`     bounds   : ${dims}`);
    console.log(`     textures : ${companion.textures.length} (${slots})`);
    console.log(`     LODs/Ref : ${lodSummary} | refs: ${refSummary}`);
  } catch (err) {
    console.error(`FAIL ${rel}: ${err instanceof Error ? err.message : String(err)}`);
    failures += 1;
  }
}

// Verify Pin JSON passport schema with Python PIL coordinate formula
const uvRes = computeUvPixelHit({
  v0: { x: 0, y: 0, z: 0 },
  v1: { x: 1, y: 0, z: 0 },
  v2: { x: 0, y: 1, z: 0 },
  uv0: { x: 0, y: 0 },
  uv1: { x: 1, y: 0 },
  uv2: { x: 0, y: 1 },
  barycentric: { x: 0.4, y: 0.35, z: 0.25 },
  textureFlipY: false,
  baseColorSize: { x: 2048, y: 2048 },
});

const samplePin = {
  schemaVersion: 1,
  id: 'pin_001',
  mode: 'brush',
  uvHit: {
    ...createEmptyUvHit(),
    hasUv: true,
    hasBaseColorPixel: uvRes.hasBaseColorPixel,
    uv: uvRes.uvCanonical,
    uvWrapped: uvRes.uvWrapped,
    baseColorSize: { x: 2048, y: 2048 },
    baseColorPixelTopLeft: uvRes.baseColorPixelTopLeft,
    baseColorPixelBottomLeft: uvRes.baseColorPixelBottomLeft,
    texelsPerMeter: uvRes.texelsPerMeter,
  },
};

const pinFile = path.join(tempCacheDir, 'pin_001.json');
fs.writeFileSync(pinFile, JSON.stringify(samplePin, null, 2));
const pyOut = execFileSync(
  'python3',
  [
    '-c',
    `import json, math, sys
p = json.load(open(sys.argv[1]))
uv = p['uvHit']['uvWrapped']
w, h = p['uvHit']['baseColorSize']['x'], p['uvHit']['baseColorSize']['y']
px = max(0, min(w - 1, math.floor(uv['x'] * w)))
py_tl = max(0, min(h - 1, h - 1 - math.floor(uv['y'] * h)))
assert px == p['uvHit']['baseColorPixelTopLeft']['x'], (px, p['uvHit']['baseColorPixelTopLeft'])
assert py_tl == p['uvHit']['baseColorPixelTopLeft']['y'], (py_tl, p['uvHit']['baseColorPixelTopLeft'])
print(f"Python UV parity PASS: px={px}, py_top_left={py_tl}, texelsPerMeter={p['uvHit']['texelsPerMeter']:.1f}")`,
    pinFile,
  ],
  { encoding: 'utf8' }
);
console.log(`\n${pyOut.trim()}`);

fs.rmSync(tempCacheDir, { recursive: true, force: true });
process.exit(failures > 0 ? 1 : 0);
