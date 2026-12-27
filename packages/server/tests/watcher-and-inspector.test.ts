import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { AssetFileWatcher } from '../src/file-watcher.js';
import { inspectAssetStats } from '../src/asset-inspector.js';
import { detectProjectRoot, scanWorkspaceModels } from '../src/workspace-scanner.js';

function makeBinaryStl(triangles: number): Buffer {
  const buf = Buffer.alloc(84 + triangles * 50);
  buf.write('RayLens binary STL test', 0, 'ascii');
  buf.writeUInt32LE(triangles, 80);
  return buf;
}

async function makeMinimalGlb(outPath: string): Promise<void> {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]))
    .setBuffer(buf);
  const idx = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array([0, 1, 2]))
    .setBuffer(buf);
  const mat = doc.createMaterial('TestMat').setBaseColorFactor([0.8, 0.8, 0.8, 1]);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx).setMaterial(mat);
  const mesh = doc.createMesh('TestMesh').addPrimitive(prim);
  const node = doc.createNode('Root').setMesh(mesh);
  doc.createScene('Scene').addChild(node);
  const io = new NodeIO();
  const glb = await io.writeBinary(doc);
  fs.writeFileSync(outPath, glb);
}

describe('Asset inspector, workspace scanner, file watcher & raylens_live.py', () => {
  it('inspects binary STL, companion metrics.json, and valid GLB stats', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-inspect-'));
    try {
      // 1. Binary STL
      const stlPath = path.join(tmp, 'bracket.stl');
      fs.writeFileSync(stlPath, makeBinaryStl(4));
      const stlStats = await inspectAssetStats(stlPath, 'stl', stlPath, 'stl');
      expect(stlStats.triangles).toBe(4);
      expect(stlStats.vertices).toBe(12);

      // 2. Companion metrics.json for non-GLB model
      const objDir = path.join(tmp, 'prop');
      fs.mkdirSync(objDir, { recursive: true });
      const objPath = path.join(objDir, 'crate.obj');
      fs.writeFileSync(objPath, 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
      fs.writeFileSync(
        path.join(objDir, 'metrics.json'),
        JSON.stringify({ final_tris: 240, final_verts: 180, bbox_m: [1.2, 0.8, 1.0], clips: ['Open'] })
      );
      const objStats = await inspectAssetStats(objPath, 'obj', objPath, 'obj');
      expect(objStats.triangles).toBe(240);
      expect(objStats.boundsMeters).toEqual([1.2, 0.8, 1.0]);
      expect(objStats.animations).toEqual(['Open']);

      // 3. Real GLB via gltf-transform + gltf-validator
      const glbPath = path.join(tmp, 'tri.glb');
      await makeMinimalGlb(glbPath);
      const glbStats = await inspectAssetStats(glbPath, 'glb', glbPath, 'glb');
      expect(glbStats.triangles).toBe(1);
      expect(glbStats.vertices).toBe(3);
      expect(glbStats.meshes).toBe(1);
      expect(glbStats.materials).toBe(1);
      expect(glbStats.boundsMeters).toEqual([2, 3, 0]);
      expect(glbStats.validatorErrors ?? 0).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects Unity/Git project roots and scans workspace models while skipping ignored dirs and LODs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-scan-'));
    try {
      fs.mkdirSync(path.join(tmp, 'ProjectSettings'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');

      const artDir = path.join(tmp, 'Assets', 'Models', 'Props');
      const texDir = path.join(tmp, 'Assets', 'Models', 'Textures');
      const lodDir = path.join(artDir, 'LODs');
      const libDir = path.join(tmp, 'Library', 'Artifacts');
      fs.mkdirSync(artDir, { recursive: true });
      fs.mkdirSync(texDir, { recursive: true });
      fs.mkdirSync(lodDir, { recursive: true });
      fs.mkdirSync(libDir, { recursive: true });

      const heroModel = path.join(artDir, 'lantern.glb');
      fs.writeFileSync(heroModel, Buffer.alloc(64));
      fs.writeFileSync(path.join(artDir, 'lantern_LOD1.glb'), Buffer.alloc(32));
      fs.writeFileSync(path.join(lodDir, 'lantern_LOD2.glb'), Buffer.alloc(16));
      fs.writeFileSync(path.join(libDir, 'cached.fbx'), Buffer.alloc(128));
      fs.writeFileSync(path.join(texDir, 'lantern_BaseColor.png'), Buffer.alloc(16));

      expect(detectProjectRoot(heroModel)).toBe(tmp);

      const scanned = scanWorkspaceModels(tmp);
      expect(scanned.map((m) => m.name)).toEqual(['lantern.glb']);
      expect(scanned[0].hasTextures).toBe(true);
      expect(scanned[0].lodCount).toBe(1);

      const withLods = scanWorkspaceModels(tmp, { includeLods: true });
      expect(withLods.length).toBe(3);

      const filtered = scanWorkspaceModels(tmp, { query: 'missing_xyz' });
      expect(filtered).toEqual([]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('watches live_stage.json updates and newly created companion textures', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-watch-'));
    const watcher = new AssetFileWatcher();
    try {
      const modelPath = path.join(tmp, 'prop.obj');
      const texDir = path.join(tmp, 'Textures');
      const stageDir = path.join(tmp, '.raylens');
      const stageFile = path.join(stageDir, 'live_stage.json');
      fs.mkdirSync(texDir, { recursive: true });
      fs.mkdirSync(stageDir, { recursive: true });
      fs.writeFileSync(modelPath, 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');

      const stageEvents: Array<{ status: string; label: string }> = [];
      const watchEvents: Array<{ kind: string; needsCompanionRescan?: boolean }> = [];

      watcher.setOnLiveStage((st) => stageEvents.push({ status: st.status, label: st.label }));
      watcher.setOnChange((ev) => watchEvents.push({ kind: ev.kind, needsCompanionRescan: ev.needsCompanionRescan }));
      watcher.watch(modelPath, [], [], [texDir], stageFile);

      // Trigger live_stage.json write
      fs.writeFileSync(stageFile, JSON.stringify({ status: 'running', label: 'Baking normals', kind: 'texture' }));
      // Trigger new companion texture creation
      fs.writeFileSync(path.join(texDir, 'prop_Normal.png'), Buffer.alloc(32));

      await new Promise((r) => setTimeout(r, 500));

      expect(stageEvents.some((e) => e.status === 'running' && e.label === 'Baking normals')).toBe(true);
      expect(watchEvents.some((e) => e.needsCompanionRescan === true)).toBe(true);
      expect(watcher.getRevision()).toBeGreaterThan(1);
    } finally {
      watcher.stop();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('scripts/raylens_live.py writes valid atomic .raylens/live_stage.json payloads', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-py-'));
    const scriptDir = path.resolve(process.cwd(), 'scripts');
    try {
      const modelPath = path.join(tmp, 'hero.glb');
      fs.writeFileSync(modelPath, Buffer.alloc(16));
      const pyCode = [
        'import sys',
        `sys.path.insert(0, ${JSON.stringify(scriptDir)})`,
        'from raylens_live import RayLensStage',
        `with RayLensStage(${JSON.stringify(modelPath)}, "Stage 2/2 · PBR synced", kind="texture"):`,
        '    pass',
      ].join('\n');
      execFileSync('python3', ['-B', '-c', pyCode], { stdio: 'pipe' });

      const stageFile = path.join(tmp, '.raylens', 'live_stage.json');
      expect(fs.existsSync(stageFile)).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(stageFile, 'utf8')) as {
        status: string;
        label: string;
        kind: string;
        updatedAt: number;
      };
      expect(parsed.status).toBe('synced');
      expect(parsed.label).toBe('Stage 2/2 · PBR synced');
      expect(parsed.kind).toBe('texture');
      expect(typeof parsed.updatedAt).toBe('number');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
