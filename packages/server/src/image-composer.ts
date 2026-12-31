import fs from 'node:fs';
import { PNG } from 'pngjs';
import type { PinRecord } from '@raylens/shared';
import { readImageDimensionsSync } from './image-header.js';

type SharpFn = (input?: Buffer | string | { create: { width: number; height: number; channels: 4; background: { r: number; g: number; b: number; alpha: number } } }) => {
  resize: (opts: { width?: number; height?: number; fit?: string; withoutEnlargement?: boolean }) => ReturnType<SharpFn>;
  extract: (region: { left: number; top: number; width: number; height: number }) => ReturnType<SharpFn>;
  composite: (layers: Array<{ input: Buffer; left?: number; top?: number }>) => ReturnType<SharpFn>;
  metadata: () => Promise<{ width?: number; height?: number; format?: string }>;
  png: (opts?: { compressionLevel?: number }) => ReturnType<SharpFn>;
  webp: (opts?: { quality?: number }) => ReturnType<SharpFn>;
  jpeg: (opts?: { quality?: number }) => ReturnType<SharpFn>;
  toBuffer: () => Promise<Buffer>;
};

let sharpPromise: Promise<SharpFn | null> | null = null;

async function getSharp(): Promise<SharpFn | null> {
  if (!sharpPromise) {
    sharpPromise = import('sharp')
      .then((m) => ((m.default ?? m) as unknown as SharpFn))
      .catch(() => null);
  }
  return sharpPromise;
}

export function decodeBase64Png(dataUrlOrBase64: string): Buffer {
  const cleaned = dataUrlOrBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
  return Buffer.from(cleaned, 'base64');
}

/**
 * Resize an image on disk for Fast-Start GPU preview while keeping aspect ratio.
 * Returns raw encoded bytes + mimeType + actual output dimensions.
 */
export async function loadResizedTextureBuffer(
  absPath: string,
  maxSize: number
): Promise<{ buffer: Buffer; mimeType: string; width: number; height: number }> {
  const lower = absPath.toLowerCase();
  const directMime = lower.endsWith('.png')
    ? 'image/png'
    : lower.endsWith('.webp')
      ? 'image/webp'
      : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
        ? 'image/jpeg'
        : null;

  const sharp = await getSharp();
  if (sharp) {
    const img = sharp(absPath);
    const meta = await img.metadata();
    const origW = meta.width ?? 0;
    const origH = meta.height ?? 0;
    const needsResize = maxSize > 0 && (origW > maxSize || origH > maxSize);

    // Fast-path: never bloat already-compressed PNG/JPEG/WebP files by re-encoding when no resize is needed
    if (!needsResize && directMime) {
      return {
        buffer: fs.readFileSync(absPath),
        mimeType: directMime,
        width: origW,
        height: origH,
      };
    }

    let pipeline = sharp(absPath);
    if (needsResize) {
      pipeline = pipeline.resize({
        width: maxSize,
        height: maxSize,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }
    const outBuf = await pipeline.png({ compressionLevel: 6 }).toBuffer();
    const outMeta = await sharp(outBuf).metadata();
    return {
      buffer: outBuf,
      mimeType: 'image/png',
      width: outMeta.width ?? origW,
      height: outMeta.height ?? origH,
    };
  }

  // Pure-JS fallback without native sharp (cross-platform Marketplace bundles):
  // Read header dimensions in <0.5ms for PNG/JPEG/WebP/BMP/TGA and stream raw bytes directly.
  const raw = fs.readFileSync(absPath);
  const dims = readImageDimensionsSync(absPath);
  return {
    buffer: raw,
    mimeType:
      directMime ??
      (dims.format === 'png'
        ? 'image/png'
        : dims.format === 'webp'
          ? 'image/webp'
          : 'image/jpeg'),
    width: dims.width,
    height: dims.height,
  };
}

/** Tiny 5x7 pixel font for crisp zero-dependency labels on pngjs fallback */
function drawBadgeSvg(label: string, bgColor: string, width = 140, height = 28): Buffer {
  const safe = label.replace(/[<>&"]/g, '');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="${bgColor}" fill-opacity="0.86"/>
    <text x="12" y="19" fill="#FFFFFF" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700">${safe}</text>
  </svg>`;
  return Buffer.from(svg, 'utf8');
}

/**
 * Stitches side-by-side BEFORE | AFTER comparison PNG with crisp labels and divider.
 */
export async function stitchBeforeAfterPng(
  beforePath: string,
  afterPath: string,
  pinId: string
): Promise<Buffer> {
  const beforeBuf = fs.readFileSync(beforePath);
  const afterBuf = fs.readFileSync(afterPath);

  const sharp = await getSharp();
  if (sharp) {
    const bMeta = await sharp(beforeBuf).metadata();
    const targetW = Math.min(bMeta.width ?? 960, 960);
    const targetH = Math.min(bMeta.height ?? 720, 720);

    const leftImg = await sharp(beforeBuf)
      .resize({ width: targetW, height: targetH, fit: 'cover' })
      .png()
      .toBuffer();
    const rightImg = await sharp(afterBuf)
      .resize({ width: targetW, height: targetH, fit: 'cover' })
      .png()
      .toBuffer();

    const gap = 4;
    const totalW = targetW * 2 + gap;
    const beforeBadge = drawBadgeSvg(`BEFORE · ${pinId}`, '#D9434F', 176, 28);
    const afterBadge = drawBadgeSvg(`AFTER · ${pinId}`, '#2E9E6B', 166, 28);

    return sharp({
      create: {
        width: totalW,
        height: targetH,
        channels: 4,
        background: { r: 16, g: 17, b: 22, alpha: 1 },
      },
    })
      .composite([
        { input: leftImg, left: 0, top: 0 },
        { input: rightImg, left: targetW + gap, top: 0 },
        { input: beforeBadge, left: 12, top: 12 },
        { input: afterBadge, left: targetW + gap + 12, top: 12 },
      ])
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  // Pure JS pngjs fallback
  const leftPng = PNG.sync.read(beforeBuf);
  const rightPng = PNG.sync.read(afterBuf);
  const h = Math.max(leftPng.height, rightPng.height);
  const gap = 4;
  const out = new PNG({ width: leftPng.width + rightPng.width + gap, height: h });
  out.data.fill(20);
  PNG.bitblt(leftPng, out, 0, 0, leftPng.width, leftPng.height, 0, 0);
  PNG.bitblt(rightPng, out, 0, 0, rightPng.width, rightPng.height, leftPng.width + gap, 0);
  return PNG.sync.write(out);
}

/**
 * Generates a 2x zoom crop centered around normalized screen coordinates (nx, ny).
 */
export async function createZoomCropPng(
  sourcePngBuf: Buffer,
  normX: number,
  normY: number
): Promise<Buffer> {
  const sharp = await getSharp();
  if (sharp) {
    const meta = await sharp(sourcePngBuf).metadata();
    const w = meta.width ?? 1024;
    const h = meta.height ?? 768;
    const cropW = Math.max(128, Math.round(w * 0.4));
    const cropH = Math.max(128, Math.round(h * 0.4));
    const cx = Math.round(Math.max(0, Math.min(1, normX)) * w);
    const cy = Math.round(Math.max(0, Math.min(1, normY)) * h);
    const left = Math.max(0, Math.min(w - cropW, cx - Math.floor(cropW / 2)));
    const top = Math.max(0, Math.min(h - cropH, cy - Math.floor(cropH / 2)));

    return sharp(sourcePngBuf)
      .extract({ left, top, width: Math.min(cropW, w - left), height: Math.min(cropH, h - top) })
      .resize({ width: 512, height: 512, fit: 'inside' })
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  // Pure JS fallback
  const src = PNG.sync.read(sourcePngBuf);
  const cropW = Math.max(64, Math.min(src.width, Math.round(src.width * 0.4)));
  const cropH = Math.max(64, Math.min(src.height, Math.round(src.height * 0.4)));
  const cx = Math.round(Math.max(0, Math.min(1, normX)) * src.width);
  const cy = Math.round(Math.max(0, Math.min(1, normY)) * src.height);
  const left = Math.max(0, Math.min(src.width - cropW, cx - Math.floor(cropW / 2)));
  const top = Math.max(0, Math.min(src.height - cropH, cy - Math.floor(cropH / 2)));
  const out = new PNG({ width: cropW, height: cropH });
  PNG.bitblt(src, out, left, top, cropW, cropH, 0, 0);
  return PNG.sync.write(out);
}

/**
 * Stitches up to 12 pending pins into a single token-saving 2-column contact sheet PNG.
 */
export async function buildContactSheetPng(
  pins: PinRecord[],
  resolvePath: (rel: string) => string
): Promise<Buffer | null> {
  const candidates = pins
    .map((pin) => {
      const rel = pin.compareImagePath || pin.beforeImagePath;
      if (!rel) return null;
      const abs = resolvePath(rel);
      if (!fs.existsSync(abs)) return null;
      return { pin, abs };
    })
    .filter((x): x is { pin: PinRecord; abs: string } => x !== null)
    .slice(0, 12);

  if (candidates.length === 0) return null;

  const cols = candidates.length === 1 ? 1 : 2;
  const rows = Math.ceil(candidates.length / cols);
  const tileW = 480;
  const tileH = 300;
  const pad = 12;
  const totalW = cols * tileW + (cols + 1) * pad;
  const totalH = rows * tileH + (rows + 1) * pad;

  const sharp = await getSharp();
  if (sharp) {
    const layers: Array<{ input: Buffer; left: number; top: number }> = [];
    for (let i = 0; i < candidates.length; i++) {
      const { pin, abs } = candidates[i];
      const col = i % cols;
      const row = Math.floor(i / cols);
      const left = pad + col * (tileW + pad);
      const top = pad + row * (tileH + pad);
      const resized = await sharp(abs)
        .resize({ width: tileW, height: tileH, fit: 'cover' })
        .png()
        .toBuffer();
      layers.push({ input: resized, left, top });

      const tagStr = pin.tags.length > 0 ? ` [${pin.tags[0]}]` : '';
      const shortNote = (pin.note || pin.objectName || pin.mode).slice(0, 32);
      const badgeColor = pin.status === 'fixed' ? '#D4A024' : '#705CE2';
      const badge = drawBadgeSvg(`${pin.id}${tagStr} ${shortNote}`, badgeColor, tileW - 16, 26);
      layers.push({ input: badge, left: left + 8, top: top + 8 });
    }

    return sharp({
      create: {
        width: totalW,
        height: totalH,
        channels: 4,
        background: { r: 12, g: 13, b: 18, alpha: 1 },
      },
    })
      .composite(layers)
      .png({ compressionLevel: 6 })
      .toBuffer();
  }

  // Fallback: return first tile if sharp is unavailable
  return fs.readFileSync(candidates[0].abs);
}
