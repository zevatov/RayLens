import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveAssetCompanionFiles } from '../src/texture-resolver.js';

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
});
