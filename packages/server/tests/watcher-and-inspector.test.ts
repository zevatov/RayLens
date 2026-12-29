import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { AssetFileWatcher } from '../src/file-watcher.js';
import { inspectAssetStats } from '../src/asset-inspector.js';
import { RayLensServerState } from '../src/state.js';
import { resolveAssetCompanionFiles } from '../src/texture-resolver.js';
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

      // Let macOS FSEvents settle before writing test files
      await new Promise((r) => setTimeout(r, 80));

      // Trigger live_stage.json write
      fs.writeFileSync(stageFile, JSON.stringify({ status: 'running', label: 'Baking normals', kind: 'texture' }));
      // Trigger new companion texture creation
      fs.writeFileSync(path.join(texDir, 'prop_Normal.png'), Buffer.alloc(32));

      await new Promise((r) => setTimeout(r, 450));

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

  it('supports pre-mesh pending open_model, preserves 2D reference across open_model({}), and propagates cross-tab model switches', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-live-v03-'));
    const dataDir = path.join(tmp, 'data');
    const proj = path.join(tmp, 'proj');
    const state = new RayLensServerState({ dataDir, workspaceRoot: proj });
    try {
      fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
      fs.mkdirSync(path.join(proj, '_work', 'stage'), { recursive: true });
      fs.mkdirSync(path.join(proj, 'Docs', 'Concepts', 'beacon'), { recursive: true });

      // Minimal valid 1x1 PNG header for real dimension check
      const png1x1 = Buffer.from(
        '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d84e0000000049454e44ae426082',
        'hex'
      );
      const refPath = path.join(proj, 'Docs', 'Concepts', 'beacon', 'APPROVED_beacon_closeup.png');
      fs.writeFileSync(refPath, png1x1);

      const plannedGlb = path.join(proj, '_work', 'stage', 'Beacon_live.glb');

      // 1. Open planned model BEFORE it exists on disk
      const pendingOut = await state.openModel({
        path: plannedGlb,
        referenceImage: refPath,
        watchDir: path.join(proj, '_work', 'stage'),
        stageLabel: 'Stage 1/3 · Blocking',
      });
      expect(pendingOut.manifest).not.toBeNull();
      expect(pendingOut.manifest!.pending).toBe(true);
      expect(pendingOut.manifest!.autoShowReference).toBe(true);
      expect(pendingOut.manifest!.references.length).toBe(1);
      expect(pendingOut.manifest!.references[0].width).toBe(1);
      expect(pendingOut.manifest!.references[0].height).toBe(1);

      // 2. Simulate Antigravity sidebar/aux_pane calling open_model({}) -> MUST NOT wipe 2D ref or pending state!
      const emptyOpen = await state.openModel({});
      expect(emptyOpen.manifest!.assetId).toBe(pendingOut.manifest!.assetId);
      expect(emptyOpen.manifest!.references.length).toBe(1);
      expect(emptyOpen.manifest!.references[0].name).toBe('APPROVED_beacon_closeup.png');

      // 3. Export first GLB + promote live, then verify pollState detects cross-tab assetSwitched!
      await makeMinimalGlb(plannedGlb);
      const liveOut = await state.openModel({
        path: plannedGlb,
        stageLabel: 'Stage 2/3 · Mesh exported',
      });
      expect(liveOut.manifest!.pending).toBeUndefined();
      expect(liveOut.manifest!.stats.triangles).toBe(1);
      expect(liveOut.manifest!.references.length).toBe(1);

      // Old tab still holding pending assetId polls -> must receive assetSwitched: true + new manifest!
      const poll = state.pollState({
        assetId: pendingOut.manifest!.assetId,
        lastAssetRev: 1,
        lastSessionSeq: pendingOut.sessionSeq,
        followLive: true,
      });
      expect(poll.assetSwitched).toBe(true);
      expect(poll.activeAssetId).toBe(liveOut.manifest!.assetId);
      expect(poll.manifest?.absPath).toBe(plannedGlb);
    } finally {
      state.dispose();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('resolves mirrored Models/->Textures/ PBR maps, embedded material slots, Docs/Concepts refs, and ignores QA bake sheets', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-mirror-'));
    try {
      fs.mkdirSync(path.join(tmp, 'ProjectSettings'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.0.1f1\n');

      const modelDir = path.join(tmp, 'Assets', 'Art', 'Models', 'Zone2', 'Beacon');
      const texDir = path.join(tmp, 'Assets', 'Art', 'Textures', 'Zone2', 'Beacon');
      const conceptDir = path.join(tmp, 'Docs', 'Concepts', 'zone2_beacon');
      const workDir = path.join(tmp, '_work', 'beacon_qa');
      fs.mkdirSync(modelDir, { recursive: true });
      fs.mkdirSync(texDir, { recursive: true });
      fs.mkdirSync(conceptDir, { recursive: true });
      fs.mkdirSync(workDir, { recursive: true });

      const png1x1 = Buffer.from(
        '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d84e0000000049454e44ae426082',
        'hex'
      );

      // Write textures using abbreviated material token (Z2_BCN) matching embedded GLB material Mat_Z2_BCN_Tower!
      fs.writeFileSync(path.join(texDir, 'T_Z2_BCN_Tower_BaseMap.png'), png1x1);
      fs.writeFileSync(path.join(texDir, 'T_Z2_BCN_Tower_NormalMap.png'), png1x1);
      fs.writeFileSync(path.join(texDir, 'T_Z2_BCN_Tower_MaskMap.png'), png1x1);
      fs.writeFileSync(path.join(conceptDir, 'APPROVED_zone2_beacon_hero.png'), png1x1);
      // Stray Cycles bake AO next to staging GLB must NOT hijack material resolution!
      fs.writeFileSync(path.join(workDir, 'baked_tower_ao.png'), png1x1);

      // Build GLB with embedded material Mat_Z2_BCN_Tower
      const doc = new Document();
      const buf = doc.createBuffer();
      const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buf);
      const idx = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2])).setBuffer(buf);
      const mat = doc.createMaterial('Mat_Z2_BCN_Tower');
      const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx).setMaterial(mat);
      doc.createScene('Scene').addChild(doc.createNode('Root').setMesh(doc.createMesh('Tower').addPrimitive(prim)));
      const glbBytes = await new NodeIO().writeBinary(doc);
      const stagingGlb = path.join(workDir, 'Zone2_Beacon_preview.glb');
      fs.writeFileSync(stagingGlb, glbBytes);

      const res = resolveAssetCompanionFiles(stagingGlb, tmp);
      expect(res.textures.map((t) => t.name).sort()).toEqual([
        'T_Z2_BCN_Tower_BaseMap.png',
        'T_Z2_BCN_Tower_MaskMap.png',
        'T_Z2_BCN_Tower_NormalMap.png',
      ]);
      expect(res.materials.some((m) => m.name === 'Mat_Z2_BCN_Tower')).toBe(true);
      expect(res.materials.some((m) => m.name === 'baked_tower')).toBe(false);
      expect(res.references.map((r) => r.name)).toEqual(['APPROVED_zone2_beacon_hero.png']);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('anchors relative watchDir/referenceImage/texturesDir to project root when path is absolute (never plugin cwd)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-rel-watch-'));
    const fakePluginDir = path.join(tmp, 'fake_plugin_cwd');
    const projectDir = path.join(tmp, 'real_game_project');
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(fakePluginDir, { recursive: true });
    fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'Docs', 'Concepts', 'car'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'Docs', 'Work', 'car', 'Textures'), { recursive: true });

    const png1x1 = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d84e0000000049454e44ae426082',
      'hex'
    );
    const refAbs = path.join(projectDir, 'Docs', 'Concepts', 'car', 'APPROVED_car.png');
    fs.writeFileSync(refAbs, png1x1);

    const state = new RayLensServerState({ workspaceRoot: fakePluginDir, dataDir });
    try {
      const plannedAbs = path.join(projectDir, 'Docs', 'Work', 'car', 'Car_Hero.fbx');
      const out = await state.openModel({
        path: plannedAbs,
        watchDir: 'Docs/Work/car/live',
        texturesDir: 'Docs/Work/car/Textures',
        referenceImage: 'Docs/Concepts/car/APPROVED_car.png',
        stageLabel: 'Stage 0 · Pre-mesh',
      });

      expect(out.manifest?.pending).toBe(true);
      expect(out.manifest?.projectRoot).toBe(projectDir);
      expect(out.manifest?.relPath).toBe('Docs/Work/car/Car_Hero.fbx');
      expect(out.manifest?.watchDir).toBe(path.join(projectDir, 'Docs', 'Work', 'car', 'live'));
      expect(out.manifest?.references.map((r) => r.absPath)).toContain(refAbs);
    } finally {
      state.dispose();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('serves multi-tab asset contexts without "Asset not active" and transparently recovers stale assetIds after server restart', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-multitab-'));
    const dataDir = path.join(tmp, 'data');
    const proj = path.join(tmp, 'proj');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'Textures'), { recursive: true });

    const modelA = path.join(proj, 'modelA.glb');
    const modelB = path.join(proj, 'modelB.glb');
    const modelC = path.join(proj, 'modelC.glb');
    await makeMinimalGlb(modelA);
    await makeMinimalGlb(modelB);
    await makeMinimalGlb(modelC);

    const png1x1 = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d84e0000000049454e44ae426082',
      'hex'
    );
    fs.writeFileSync(path.join(proj, 'Textures', 'TestMat_BaseMap.png'), png1x1);

    const state1 = new RayLensServerState({ dataDir, workspaceRoot: proj });
    try {
      const outA = await state1.openModel({ path: modelA });
      const outB = await state1.openModel({ path: modelB });
      expect(state1.getActiveModelPath()).toBe(modelB);

      // Opening model B must NOT invalidate in-flight or multi-tab chunk/texture fetches for model A!
      const chunkA = await state1.fetchAssetChunk({
        assetId: outA.manifest!.assetId,
        chunkIndex: 0,
      });
      expect(Buffer.from(chunkA.base64, 'base64').subarray(0, 4).toString('ascii')).toBe('glTF');

      const texIdA = outA.manifest!.textures[0].id;
      const texA = await state1.fetchTextureOrRef({
        assetId: outA.manifest!.assetId,
        textureId: texIdA,
        kind: 'texture',
      });
      expect(texA.mimeType).toBe('image/png');

      // Opening model C with keepActiveSession=true must leave model B active while caching C
      const outC = await state1.openModel({ path: modelC, keepActiveSession: true });
      expect(state1.getActiveModelPath()).toBe(modelB);
      const chunkC = await state1.fetchAssetChunk({
        assetId: outC.manifest!.assetId,
        chunkIndex: 0,
      });
      expect(Buffer.from(chunkC.base64, 'base64').subarray(0, 4).toString('ascii')).toBe('glTF');
    } finally {
      state1.dispose();
    }

    // Simulate MCP server restart with brand-new state instance and stale assetId from earlier chat step
    const state2 = new RayLensServerState({ dataDir, workspaceRoot: proj });
    try {
      const recovered = await state2.fetchAssetChunk({
        assetId: 'asset_stale_from_prev_session',
        absPath: modelA,
        chunkIndex: 0,
      });
      expect(Buffer.from(recovered.base64, 'base64').subarray(0, 4).toString('ascii')).toBe('glTF');
    } finally {
      state2.dispose();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('refreshes texture mtimeMs/byteSize on live disk edits via pollState so client caches never pair stale UVs', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-texlive-'));
    const dataDir = path.join(tmp, 'data');
    const proj = path.join(tmp, 'proj');
    fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
    fs.mkdirSync(path.join(proj, 'Textures'), { recursive: true });

    const modelPath = path.join(proj, 'prop.glb');
    await makeMinimalGlb(modelPath);

    // 1x1 red PNG vs 2x2 valid PNG (different byte size + mtime)
    const pngRed1x1 = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f80f00000101000518d84e0000000049454e44ae426082',
      'hex'
    );
    const pngBlue2x2 = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001449444154789c636060f8cf8007600c030c0300023c01fe9e6508c20000000049454e44ae426082',
      'hex'
    );
    const texPath = path.join(proj, 'Textures', 'TestMat_BaseMap.png');
    fs.writeFileSync(texPath, pngRed1x1);

    const state = new RayLensServerState({ dataDir, workspaceRoot: proj });
    try {
      const opened = await state.openModel({ path: modelPath });
      const tex0 = opened.manifest!.textures[0];
      expect(tex0.byteSize).toBe(pngRed1x1.length);
      const initialMtime = tex0.mtimeMs ?? 0;

      // Overwrite texture on disk with new valid PNG and bump mtime explicitly
      fs.writeFileSync(texPath, pngBlue2x2);
      const futureTime = new Date(Date.now() + 2000);
      fs.utimesSync(texPath, futureTime, futureTime);

      const poll = state.pollState({
        assetId: opened.manifest!.assetId,
        lastAssetRev: 1,
        lastSessionSeq: opened.sessionSeq,
        followLive: true,
      });
      expect(poll.assetChangeKind).toBe('texture');
      expect(poll.changedTextureIds).toContain(tex0.id);
      expect(poll.manifest?.textures[0].byteSize).toBe(pngBlue2x2.length);
      expect((poll.manifest?.textures[0].mtimeMs ?? 0)).toBeGreaterThan(initialMtime);

      const fetched = await state.fetchTextureOrRef({
        assetId: opened.manifest!.assetId,
        absPath: modelPath,
        textureId: tex0.id,
        kind: 'texture',
        maxSize: 0,
      });
      expect(fetched.fileSizeBytes).toBe(pngBlue2x2.length);
    } finally {
      state.dispose();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
