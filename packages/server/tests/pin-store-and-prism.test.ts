import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { createEmptyUvHit } from '@raylens/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { PinStore } from '../src/pin-store.js';
import { loadResizedTextureBuffer } from '../src/image-composer.js';
import { PrismThemeSync, parsePrismConfigJson } from '../src/prism-theme-sync.js';
import { RayLensServerState } from '../src/state.js';

function makeSolidPngBase64(r: number, g: number, b: number, width = 96, height = 64): string {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png).toString('base64');
}

describe('PinStore, 3-Section Markdown, BEFORE|AFTER & Contact Sheet', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('persists pins atomically, generates BEFORE|AFTER compare PNG, and keeps fixed pins out of TODO', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-pinstore-'));
    tempDirs.push(root);

    const store = new PinStore(root);
    const uvHit = createEmptyUvHit();
    uvHit.hasUv = true;
    uvHit.hasBaseColorPixel = true;
    uvHit.meshName = 'Hull_Top';
    uvHit.materialName = 'Mat_Hull';
    uvHit.uv = { x: 0.42, y: 0.61 };
    uvHit.uvWrapped = { x: 0.42, y: 0.61 };
    uvHit.baseColorSize = { x: 2048, y: 2048 };
    uvHit.baseColorPixelTopLeft = { x: 860, y: 798 };
    uvHit.baseColorPixelBottomLeft = { x: 860, y: 1249 };
    uvHit.texelsPerMeter = 512.5;
    uvHit.textures.baseColor = 'Textures/Hull_BaseColor.png';

    const beforeB64 = makeSolidPngBase64(210, 60, 70);
    const afterB64 = makeSolidPngBase64(50, 180, 110);

    const pin1 = await store.addPin(
      {
        mode: 'sphere',
        status: 'open',
        source: 'raylens_viewer',
        tags: ['texture', 'recolor'],
        note: 'Remove dark seam near cockpit rim',
        resolutionNote: '',
        modelPath: 'Models/craft.glb',
        modelName: 'craft.glb',
        objectName: 'Hull_Top',
        hierarchyPath: 'Root/Hull_Top',
        logicalRootPath: 'Root',
        hitType: 'mesh',
        hasWorldHit: true,
        worldHitPoint: { x: 0.12, y: 0.88, z: -0.4 },
        worldHitNormal: { x: 0, y: 1, z: 0 },
        hitDistance: 2.4,
        hasBounds: true,
        boundsCenter: { x: 0, y: 0.6, z: 0 },
        boundsSize: { x: 1.8, y: 1.2, z: 3.6 },
        camera: {
          valid: true,
          cameraName: 'RayLensCamera',
          position: { x: 2, y: 1.5, z: 2.5 },
          target: { x: 0, y: 0.6, z: 0 },
          rotationEuler: { x: -18, y: 35, z: 0 },
          forward: { x: -0.6, y: -0.25, z: -0.75 },
          fieldOfView: 42,
          orthographic: false,
          orthographicSize: 5,
          nearClip: 0.01,
          farClip: 500,
          aspect: 1.5,
          captureWidth: 96,
          captureHeight: 64,
        },
        screenPoint: { x: 48, y: 32 },
        normalizedScreenPoint: { x: 0.5, y: 0.5 },
        uvHit,
        brush: {
          hasBrush: true,
          centerWorld: { x: 0.12, y: 0.88, z: -0.4 },
          normalWorld: { x: 0, y: 1, z: 0 },
          radiusMeters: 0.08,
          radiusPxEstimated: 41,
          affectedParts: ['Hull_Top'],
          affectedTriangles: 64,
        },
        area: {
          hasArea: false,
          screenRect: { x: 0, y: 0, width: 0, height: 0 },
          normalizedRect: { x: 0, y: 0, width: 0, height: 0 },
          partNames: [],
        },
        beforeImagePath: '',
        zoomCropImagePath: '',
        afterImagePath: '',
        compareImagePath: '',
      },
      beforeB64
    );

    expect(pin1.id).toBe('pin_001');
    expect(fs.existsSync(path.join(root, '.raylens', 'captures', 'pin_001.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.raylens', 'captures', 'pin_001_before.png'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.raylens', 'contact_sheet.png'))).toBe(true);

    // Mark as fixed & attach AFTER capture
    await store.updatePin('pin_001', { status: 'fixed', resolutionNote: 'Healed seam via UV brush' });
    const cmp = await store.saveAfterCaptureAndCompare('pin_001', afterB64);
    expect(cmp).not.toBeNull();
    expect(fs.existsSync(cmp!.compareAbsPath)).toBe(true);

    const comparePng = PNG.sync.read(fs.readFileSync(cmp!.compareAbsPath));
    expect(comparePng.width).toBeGreaterThan(150);

    // Verify 3-section Markdown contract: fixed pin must be in Already Fixed, NOT in TODO
    const md = fs.readFileSync(store.getPinsMarkdownPath(), 'utf8');
    const fixedMarker = '## 🟡 Already Fixed by AI';
    expect(md).toContain(fixedMarker);
    const [todoSection, rest] = md.split(fixedMarker);
    const fixedSection = rest.split('## Resolved Pins')[0];
    expect(todoSection).not.toContain('pin_001');
    expect(fixedSection).toContain('pin_001');
    expect(fixedSection).toContain('pin_001_compare.png');
  });
});

describe('Obsidian Prism Theme Sync (Clean-Room)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('parses all Obsidian Prism palettes, accents, corners, and smoked glass flags', () => {
    const obsidianIris = parsePrismConfigJson(
      JSON.stringify({
        palette: 'obsidian',
        themeOverride: 'dark',
        lightPreset: 'crystal',
        accentTone: 'iris',
        cornerStyle: 'soft',
        customCss: 'on',
        motionLevel: 'standard',
      }),
      3
    );
    expect(obsidianIris.detected).toBe(true);
    expect(obsidianIris.palette).toBe('obsidian');
    expect(obsidianIris.mode).toBe('dark');
    expect(obsidianIris.accentTone).toBe('iris');
    expect(obsidianIris.cornerStyle).toBe('soft');
    expect(obsidianIris.smokedGlass).toBe(true);

    const warmAlabaster = parsePrismConfigJson(
      JSON.stringify({
        palette: 'warm',
        themeOverride: 'light',
        lightPreset: 'alabaster',
        accentTone: 'amber',
        cornerStyle: 'sharp',
        motionLevel: 'reduced',
      }),
      4
    );
    expect(warmAlabaster.palette).toBe('warm');
    expect(warmAlabaster.lightPreset).toBe('alabaster');
    expect(warmAlabaster.accentTone).toBe('amber');
    expect(warmAlabaster.cornerStyle).toBe('sharp');
    expect(warmAlabaster.reducedMotion).toBe(true);
  });

  it('gracefully falls back to host_default when Obsidian Prism is not installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-prism-missing-'));
    tempDirs.push(root);
    const sync = new PrismThemeSync(path.join(root, 'nonexistent', 'config.json'));
    const prof = sync.getProfile();
    expect(prof.detected).toBe(false);
    expect(prof.source).toBe('host_default');
    expect(prof.palette).toBe('host');
    expect(prof.smokedGlass).toBe(false);
    sync.dispose();
  });

  it('forward-compatibly inherits live CSS vars when a future Obsidian Prism introduces unknown palettes/accents', () => {
    const future = parsePrismConfigJson(
      JSON.stringify({
        configVersion: 3,
        palette: 'aurora_v2',
        accentTone: 'emerald_prism',
        cornerStyle: 'soft',
        themeOverride: 'dark',
      }),
      5
    );
    expect(future.detected).toBe(true);
    expect(future.palette).toBe('host');
    expect(future.rawPalette).toBe('aurora_v2');
    expect(future.accentTone).toBe('follow');
    expect(future.rawAccentTone).toBe('emerald_prism');
  });

  it('migrates legacy recent.json, scopes recents per project, and avoids bloating unresized PNGs', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-recents-'));
    tempDirs.push(root);

    const projA = path.join(root, 'ProjectA');
    const projB = path.join(root, 'ProjectB');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(path.join(projA, '.git'), { recursive: true });
    fs.mkdirSync(path.join(projB, '.git'), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const modelA = path.join(projA, 'ship.obj');
    const modelB = path.join(projB, 'drone.obj');
    const objText = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';
    fs.writeFileSync(modelA, objText);
    fs.writeFileSync(modelB, objText);

    // Seed legacy v0.1 flat string[] recent.json
    fs.writeFileSync(path.join(dataDir, 'recent.json'), JSON.stringify([modelB, modelA]));

    const state = new RayLensServerState({ dataDir, workspaceRoot: projA });
    try {
      const recA = state.getRecentModels({ projectRoot: projA });
      expect(recA.map((r) => r.name)).toEqual(['ship.obj']);
      const recAll = state.getRecentModels({});
      expect(recAll.map((r) => r.name)).toEqual(['drone.obj', 'ship.obj']);

      await state.openModel({ path: modelA, openedBy: 'user', stageLabel: 'Initial check' });
      expect(state.getLiveStage()?.label).toBe('Initial check');
      const recAAfter = state.getRecentModels({ projectRoot: projA });
      expect(recAAfter[0].openedBy).toBe('user');
      expect(recAAfter[0].openCount).toBe(2);
    } finally {
      state.dispose();
    }

    // Verify image pass-through preserves exact raw PNG byte size when no resize is needed
    const samplePngPath = path.join(root, 'sample.png');
    const rawPng = Buffer.from(makeSolidPngBase64(120, 180, 220, 64, 64), 'base64');
    fs.writeFileSync(samplePngPath, rawPng);
    const loaded = await loadResizedTextureBuffer(samplePngPath, 2048);
    expect(loaded.buffer.length).toBe(rawPng.length);
    expect(loaded.width).toBe(64);
    expect(loaded.height).toBe(64);
  });
});
