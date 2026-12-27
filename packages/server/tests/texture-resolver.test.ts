import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { clearProjectTextureIndexCache, resolveAssetCompanionFiles } from '../src/texture-resolver.js';

function writeTinyPng(filePath: string, width = 32, height = 16): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const png = new PNG({ width, height });
  png.data.fill(180);
  fs.writeFileSync(filePath, PNG.sync.write(png));
}

describe('3-Tier Texture, Unity .mat/.meta GUID, Ref & LOD Resolver', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('Tier 1: resolves multi-material Unity .mat GUIDs, LODs, and Refs', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-resolver-t1-'));
    tempDirs.push(root);

    const hullsDir = path.join(root, 'Assets', 'Vehicles', 'Hulls');
    const lodsDir = path.join(hullsDir, 'LODs');
    const matsDir = path.join(root, 'Assets', 'Vehicles', 'Materials');
    const texDir = path.join(root, 'Assets', 'Vehicles', 'Textures');
    const refsDir = path.join(root, 'Assets', 'Vehicles', 'Refs');

    fs.mkdirSync(lodsDir, { recursive: true });
    fs.mkdirSync(matsDir, { recursive: true });
    fs.mkdirSync(texDir, { recursive: true });
    fs.mkdirSync(refsDir, { recursive: true });

    const modelPath = path.join(hullsDir, 'craft_nova_cruiser.fbx');
    fs.writeFileSync(modelPath, 'Kaydara FBX Binary  \0');
    fs.writeFileSync(path.join(lodsDir, 'craft_nova_cruiser_LOD1.fbx'), 'Kaydara FBX Binary  \0');
    fs.writeFileSync(path.join(lodsDir, 'craft_nova_cruiser_LOD2.fbx'), 'Kaydara FBX Binary  \0');

    // Create textures + Unity .meta GUID files
    const bodyBase = path.join(texDir, 'T_NovaGT_Body_BaseColor.png');
    const bodyNorm = path.join(texDir, 'T_NovaGT_Body_Normal.png');
    const bodyMask = path.join(texDir, 'T_NovaGT_Body_MaskMap.png');
    const hullBase = path.join(texDir, 'T_NovaCarbon_BaseColor.png');
    writeTinyPng(bodyBase, 256, 256);
    writeTinyPng(bodyNorm, 256, 256);
    writeTinyPng(bodyMask, 256, 256);
    writeTinyPng(hullBase, 128, 128);

    const g1 = '11111111111111111111111111111111';
    const g2 = '22222222222222222222222222222222';
    const g3 = '33333333333333333333333333333333';
    const g4 = '44444444444444444444444444444444';
    fs.writeFileSync(`${bodyBase}.meta`, `fileFormatVersion: 2\nguid: ${g1}\n`);
    fs.writeFileSync(`${bodyNorm}.meta`, `fileFormatVersion: 2\nguid: ${g2}\n`);
    fs.writeFileSync(`${bodyMask}.meta`, `fileFormatVersion: 2\nguid: ${g3}\n`);
    fs.writeFileSync(`${hullBase}.meta`, `fileFormatVersion: 2\nguid: ${g4}\n`);

    // Create two Unity .mat files matching "nova"
    fs.writeFileSync(
      path.join(matsDir, 'Mat_NovaBody.mat'),
      `%YAML 1.1
Material:
  m_Name: Mat_NovaBody
  m_SavedProperties:
    m_TexEnvs:
    - _BaseMap:
        m_Texture: {fileID: 2800000, guid: ${g1}, type: 3}
    - _BumpMap:
        m_Texture: {fileID: 2800000, guid: ${g2}, type: 3}
    - _MaskMap:
        m_Texture: {fileID: 2800000, guid: ${g3}, type: 3}
    m_Floats:
    - _BumpScale: 1.2
    - _Smoothness: 0.85
`
    );

    fs.writeFileSync(
      path.join(matsDir, 'Mat_NovaHullBase.mat'),
      `%YAML 1.1
Material:
  m_Name: Mat_NovaHullBase
  m_SavedProperties:
    m_TexEnvs:
    - _BaseMap:
        m_Texture: {fileID: 2800000, guid: ${g4}, type: 3}
`
    );

    // 2D Reference concept art
    writeTinyPng(path.join(refsDir, 'Ref_craft_nova_cruiser.png'), 64, 64);

    const res = resolveAssetCompanionFiles(modelPath, root);
    expect(res.materials.length).toBe(2);
    expect(res.textures.length).toBe(4);
    expect(res.textures.some((t) => t.name === 'T_NovaGT_Body_BaseColor.png' && t.slot === 'baseColor')).toBe(true);
    expect(res.textures.some((t) => t.name === 'T_NovaGT_Body_MaskMap.png' && t.slot === 'maskMap')).toBe(true);
    expect(res.textures.some((t) => t.name === 'T_NovaCarbon_BaseColor.png' && t.slot === 'baseColor')).toBe(true);
    expect(res.lods.map((l) => l.label)).toEqual(['LOD0', 'LOD1', 'LOD2']);
    expect(res.references.length).toBe(1);
    expect(res.references[0].name).toBe('Ref_craft_nova_cruiser.png');
  });

  it('Tier 1b: extracts embedded FBX material names to match exact .mat & color-only .mat slots', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-resolver-fbx-mats-'));
    tempDirs.push(root);

    const hullsDir = path.join(root, 'Hulls');
    const matsDir = path.join(root, 'Materials');
    const texDir = path.join(root, 'Textures');
    fs.mkdirSync(hullsDir, { recursive: true });
    fs.mkdirSync(matsDir, { recursive: true });
    fs.mkdirSync(texDir, { recursive: true });

    // Synthetic binary FBX header containing 3 embedded Material markers
    const modelPath = path.join(hullsDir, 'sport_yacht.fbx');
    fs.writeFileSync(
      modelPath,
      Buffer.concat([
        Buffer.from('Kaydara FBX Binary  \0'),
        Buffer.from('Mat_V4_CraftBody_yellow\x00\x01Material'),
        Buffer.from('Mat_V4_CraftHullBase\x00\x01Material'),
        Buffer.from('Mat_V4_BronzeProp\x00\x01Material'),
      ])
    );

    const bodyPng = path.join(texDir, 'T_Body_BaseColor.png');
    const hullPng = path.join(texDir, 'T_Carbon_BaseColor.png');
    writeTinyPng(bodyPng, 64, 64);
    writeTinyPng(hullPng, 64, 64);
    const gBody = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const gHull = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    fs.writeFileSync(`${bodyPng}.meta`, `fileFormatVersion: 2\nguid: ${gBody}\n`);
    fs.writeFileSync(`${hullPng}.meta`, `fileFormatVersion: 2\nguid: ${gHull}\n`);

    fs.writeFileSync(
      path.join(matsDir, 'Mat_V4_CraftBody.mat'),
      `%YAML 1.1\nMaterial:\n  m_Name: Mat_V4_CraftBody\n  m_SavedProperties:\n    m_TexEnvs:\n    - _BaseMap:\n        m_Texture: {fileID: 2800000, guid: ${gBody}, type: 3}\n`
    );
    fs.writeFileSync(
      path.join(matsDir, 'Mat_V4_CraftHullBase.mat'),
      `%YAML 1.1\nMaterial:\n  m_Name: Mat_V4_CraftHullBase\n  m_SavedProperties:\n    m_TexEnvs:\n    - _BaseMap:\n        m_Texture: {fileID: 2800000, guid: ${gHull}, type: 3}\n`
    );
    fs.writeFileSync(
      path.join(matsDir, 'Mat_V4_BronzeProp.mat'),
      `%YAML 1.1\nMaterial:\n  m_Name: Mat_V4_BronzeProp\n  m_SavedProperties:\n    m_TexEnvs: []\n    m_Floats:\n    - _Smoothness: 0.7\n    m_Colors:\n    - _BaseColor: {r: 0.8, g: 0.54, b: 0.2, a: 1}\n`
    );

    const res = resolveAssetCompanionFiles(modelPath, root);
    const matNames = res.materials.map((m) => m.name).sort();
    expect(matNames).toEqual(['Mat_V4_BronzeProp', 'Mat_V4_CraftBody', 'Mat_V4_CraftHullBase']);
    const bronze = res.materials.find((m) => m.name === 'Mat_V4_BronzeProp')!;
    expect(bronze.baseColorFactor).toEqual([0.8, 0.54, 0.2, 1]);
  });

  it('Tier 2: resolves sibling Textures/ folder PBR maps including Emission without .mat files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-resolver-t2-'));
    tempDirs.push(root);

    const propDir = path.join(root, 'Props', 'field_scanner');
    fs.mkdirSync(propDir, { recursive: true });
    const modelPath = path.join(propDir, 'field_scanner.fbx');
    fs.writeFileSync(modelPath, 'Kaydara FBX Binary  \0');

    writeTinyPng(path.join(propDir, 'field_scanner_BaseColor.png'), 64, 64);
    writeTinyPng(path.join(propDir, 'field_scanner_Normal.png'), 64, 64);
    writeTinyPng(path.join(propDir, 'field_scanner_MaskMap.png'), 64, 64);
    writeTinyPng(path.join(propDir, 'field_scanner_Emission.png'), 64, 64);

    const res = resolveAssetCompanionFiles(modelPath, root);
    expect(res.materials.length).toBe(1);
    const slots = res.textures.map((t) => t.slot).sort();
    expect(slots).toEqual(['baseColor', 'emission', 'maskMap', 'normal']);
    expect(res.textures[0].originalWidth).toBe(64);
    expect(res.textures[0].originalHeight).toBe(64);
  });

  it('Tier 3: resolves canonical project textures for staging exports (_work/.../Model_wn.fbx) and cross-folder rigged assets', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-resolver-t3-'));
    tempDirs.push(root);

    // Simulate Unity project root with canonical textures under Assets/Art/Textures/
    fs.mkdirSync(path.join(root, 'ProjectSettings'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ProjectSettings', 'ProjectVersion.txt'), 'm_EditorVersion: 6000.0\n');

    const texDir = path.join(root, 'Assets', 'Art', 'Fleet', 'Textures');
    const stagingDir = path.join(root, '_work', 'geo_align', 'fixed');
    const rigDir = path.join(root, 'Assets', 'Art', 'Characters', 'Rigged');
    const propMatDir = path.join(root, 'Assets', 'Art', 'Staging', 'tool_glove');
    fs.mkdirSync(texDir, { recursive: true });
    fs.mkdirSync(stagingDir, { recursive: true });
    fs.mkdirSync(rigDir, { recursive: true });
    fs.mkdirSync(propMatDir, { recursive: true });

    // Canonical module textures far away from _work/geo_align/fixed/
    writeTinyPng(path.join(texDir, 'T_Mod_Aft_Chamber_BaseColor.png'), 128, 128);
    writeTinyPng(path.join(texDir, 'T_Mod_Aft_Chamber_Normal.png'), 128, 128);
    writeTinyPng(path.join(texDir, 'T_Mod_Aft_Chamber_MaskMap.png'), 128, 128);

    const stagedFbx = path.join(stagingDir, 'Mod_Aft_Chamber_wn.fbx');
    fs.writeFileSync(stagedFbx, 'Kaydara FBX Binary  \0');

    const stagedRes = resolveAssetCompanionFiles(stagedFbx, root);
    expect(stagedRes.textures.length).toBe(3);
    expect(stagedRes.textures.every((t) => t.source === 'project_index')).toBe(true);
    expect(stagedRes.textures.map((t) => t.slot).sort()).toEqual(['baseColor', 'maskMap', 'normal']);

    // Cross-folder rigged model whose embedded material matches a .mat in another folder
    const glovePng = path.join(propMatDir, 'tool_glove_BaseColor.png');
    writeTinyPng(glovePng, 64, 64);
    const gGlove = 'cccccccccccccccccccccccccccccccc';
    fs.writeFileSync(`${glovePng}.meta`, `fileFormatVersion: 2\nguid: ${gGlove}\n`);
    fs.writeFileSync(
      path.join(propMatDir, 'Mat_tool_glove.mat'),
      `%YAML 1.1\nMaterial:\n  m_Name: Mat_tool_glove\n  m_SavedProperties:\n    m_TexEnvs:\n    - _BaseMap:\n        m_Texture: {fileID: 2800000, guid: ${gGlove}, type: 3}\n`
    );

    const riggedFbx = path.join(rigDir, 'PlayerGlove_Right_Rigged.fbx');
    fs.writeFileSync(
      riggedFbx,
      Buffer.concat([
        Buffer.from('Kaydara FBX Binary  \0'),
        Buffer.from('Mat_tool_glove\x00\x01Material'),
      ])
    );

    clearProjectTextureIndexCache();
    const riggedRes = resolveAssetCompanionFiles(riggedFbx, root);
    expect(riggedRes.materials.some((m) => m.name === 'Mat_tool_glove')).toBe(true);
    expect(riggedRes.textures.length).toBe(1);
    expect(riggedRes.textures[0].name).toBe('tool_glove_BaseColor.png');
  });
});
