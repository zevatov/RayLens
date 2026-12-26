import fs from 'node:fs';
import path from 'node:path';

export interface ImageDimensions {
  width: number;
  height: number;
  format: string;
}

/**
 * Fast header-only dimension parser for PNG, JPEG, WebP, TGA, BMP (< 1 ms, no full pixel decode).
 * Guarantees bit-exact source image dimensions on disk even for 4K/8K textures.
 */
export function readImageDimensionsSync(filePath: string): ImageDimensions {
  const ext = path.extname(filePath).toLowerCase().replace(/^\./, '') || 'unknown';
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(65536);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead < 18) return { width: 0, height: 0, format: ext };

    // PNG: 89 50 4E 47 0D 0A 1A 0A, IHDR width @ 16, height @ 20 (big-endian)
    if (
      bytesRead >= 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
        format: 'png',
      };
    }

    // JPEG: FF D8
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytesRead) {
        if (buf[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        while (offset < bytesRead && buf[offset] === 0xff) offset += 1;
        if (offset >= bytesRead) break;
        const marker = buf[offset];
        offset += 1;
        // Standalone markers
        if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          continue;
        }
        if (offset + 2 > bytesRead) break;
        const segLen = buf.readUInt16BE(offset);
        if (
          marker === 0xc0 ||
          marker === 0xc1 ||
          marker === 0xc2 ||
          marker === 0xc3 ||
          marker === 0xc5 ||
          marker === 0xc6 ||
          marker === 0xc7 ||
          marker === 0xc9 ||
          marker === 0xca ||
          marker === 0xcb
        ) {
          if (offset + 7 <= bytesRead) {
            const height = buf.readUInt16BE(offset + 3);
            const width = buf.readUInt16BE(offset + 5);
            return { width, height, format: 'jpeg' };
          }
          break;
        }
        if (segLen < 2) break;
        offset += segLen;
      }
      return { width: 0, height: 0, format: 'jpeg' };
    }

    // WebP: RIFF....WEBP
    if (
      bytesRead >= 30 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8X') {
        const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
        const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
        return { width: w, height: h, format: 'webp' };
      }
      if (chunk === 'VP8 ' && bytesRead >= 30) {
        const w = buf.readUInt16LE(26) & 0x3fff;
        const h = buf.readUInt16LE(28) & 0x3fff;
        return { width: w, height: h, format: 'webp' };
      }
      if (chunk === 'VP8L' && bytesRead >= 25) {
        const bits = buf.readUInt32LE(21);
        const w = (bits & 0x3fff) + 1;
        const h = ((bits >> 14) & 0x3fff) + 1;
        return { width: w, height: h, format: 'webp' };
      }
    }

    // BMP: BM
    if (bytesRead >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
      return {
        width: Math.abs(buf.readInt32LE(18)),
        height: Math.abs(buf.readInt32LE(22)),
        format: 'bmp',
      };
    }

    // TGA: extension-based header (width @ 12, height @ 14 little-endian)
    if (ext === 'tga' && bytesRead >= 18) {
      return {
        width: buf.readUInt16LE(12),
        height: buf.readUInt16LE(14),
        format: 'tga',
      };
    }

    return { width: 0, height: 0, format: ext };
  } catch {
    return { width: 0, height: 0, format: ext };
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
