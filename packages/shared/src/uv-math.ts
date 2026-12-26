import type { Int2, Vec2, Vec3 } from './types/pin.js';

export interface TriangleUvInput {
  /** World-space triangle vertices */
  v0: Vec3;
  v1: Vec3;
  v2: Vec3;
  /** Raw UV0 coordinates at triangle vertices */
  uv0: Vec2;
  uv1: Vec2;
  uv2: Vec2;
  /** Barycentric weights (w0, w1, w2) summing to 1 */
  barycentric: Vec3;
  /** True for Three.js textures with flipY=true (FBX/OBJ/default ImageTexture); false for GLTF/GLB */
  textureFlipY: boolean;
  /** Original full-resolution BaseColor dimensions on disk */
  baseColorSize: Int2;
  /** Optional texture repeat/offset */
  uvRepeat?: Vec2;
  uvOffset?: Vec2;
}

export interface TriangleUvResult {
  uvRaw: Vec2;
  /** Canonical Bottom-Left UV (V=0 bottom, V=1 top) matching UnityGrab & vision_magic_brush.py */
  uvCanonical: Vec2;
  /** Wrapped canonical Bottom-Left UV in [0, 1) */
  uvWrapped: Vec2;
  worldTriangleArea: number;
  uvTriangleArea: number;
  hasBaseColorPixel: boolean;
  /** Top-Left origin (PIL / OpenCV / Photoshop) */
  baseColorPixelTopLeft: Int2;
  /** Bottom-Left origin (Unity / Blender UV) */
  baseColorPixelBottomLeft: Int2;
  texelsPerMeter: number;
}

/** Positive modulo into [0, 1) matching Unity Mathf.Repeat */
export function repeat01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const r = value - Math.floor(value);
  return r >= 1 ? 0 : r < 0 ? r + 1 : r;
}

export function clampInt(value: number, min: number, max: number): number {
  if (max < min) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value | 0;
}

/**
 * Computes exact UV coordinates, top-left PIL pixel, bottom-left Unity pixel, and texelsPerMeter.
 *
 * Coordinate convention verification:
 * - In Three.js GLTF/GLB (`flipY = false`), V=0 is the TOP of the image (glTF 2.0 spec),
 *   so canonical Bottom-Left V = 1 - rawV.
 * - In Three.js FBX/OBJ/default Texture (`flipY = true`), V=0 is the BOTTOM of the image
 *   (identical to Unity & Blender), so canonical Bottom-Left V = rawV.
 * - `vision_magic_brush.py` and `UnityGrab` expect `uvWrapped` in Bottom-Left space and compute
 *   `pyTopLeft = H - 1 - floor(vBottomLeft * H)`.
 */
export function computeUvPixelHit(input: TriangleUvInput): TriangleUvResult {
  const { v0, v1, v2, uv0, uv1, uv2, barycentric, textureFlipY, baseColorSize } = input;
  const w = barycentric.x;
  const u = barycentric.y;
  const v = barycentric.z;

  const rawU = uv0.x * w + uv1.x * u + uv2.x * v;
  const rawV = uv0.y * w + uv1.y * u + uv2.y * v;

  const repX = input.uvRepeat?.x ?? 1;
  const repY = input.uvRepeat?.y ?? 1;
  const offX = input.uvOffset?.x ?? 0;
  const offY = input.uvOffset?.y ?? 0;

  const scaledU = rawU * repX + offX;
  const scaledV = rawV * repY + offY;

  // Normalize V to canonical Bottom-Left (V=0 bottom, V=1 top)
  const canonicalV = textureFlipY ? scaledV : 1 - scaledV;
  const uvCanonical: Vec2 = { x: scaledU, y: canonicalV };
  const uvWrapped: Vec2 = { x: repeat01(scaledU), y: repeat01(canonicalV) };

  // World triangle area: 0.5 * |(v1 - v0) x (v2 - v0)|
  const e1x = v1.x - v0.x;
  const e1y = v1.y - v0.y;
  const e1z = v1.z - v0.z;
  const e2x = v2.x - v0.x;
  const e2y = v2.y - v0.y;
  const e2z = v2.z - v0.z;

  const cx = e1y * e2z - e1z * e2y;
  const cy = e1z * e2x - e1x * e2z;
  const cz = e1x * e2y - e1y * e2x;
  const worldTriangleArea = 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);

  // UV triangle area in scaled UV space: 0.5 * |(t1 - t0) x (t2 - t0)|
  const t1x = (uv1.x - uv0.x) * repX;
  const t1y = (uv1.y - uv0.y) * repY;
  const t2x = (uv2.x - uv0.x) * repX;
  const t2y = (uv2.y - uv0.y) * repY;
  const uvTriangleArea = 0.5 * Math.abs(t1x * t2y - t1y * t2x);

  const imgW = Math.max(0, Math.floor(baseColorSize.x));
  const imgH = Math.max(0, Math.floor(baseColorSize.y));

  let hasBaseColorPixel = false;
  let baseColorPixelTopLeft: Int2 = { x: 0, y: 0 };
  let baseColorPixelBottomLeft: Int2 = { x: 0, y: 0 };
  let texelsPerMeter = 0;

  if (imgW > 0 && imgH > 0) {
    hasBaseColorPixel = true;
    const px = clampInt(Math.floor(uvWrapped.x * imgW), 0, imgW - 1);
    const pyBottomLeft = clampInt(Math.floor(uvWrapped.y * imgH), 0, imgH - 1);
    const pyTopLeft = clampInt(imgH - 1 - pyBottomLeft, 0, imgH - 1);
    baseColorPixelTopLeft = { x: px, y: pyTopLeft };
    baseColorPixelBottomLeft = { x: px, y: pyBottomLeft };

    if (worldTriangleArea > 1e-10 && uvTriangleArea > 1e-12) {
      const texelArea = uvTriangleArea * imgW * imgH;
      texelsPerMeter = Math.sqrt(texelArea / worldTriangleArea);
    }
  }

  return {
    uvRaw: { x: rawU, y: rawV },
    uvCanonical,
    uvWrapped,
    worldTriangleArea,
    uvTriangleArea,
    hasBaseColorPixel,
    baseColorPixelTopLeft,
    baseColorPixelBottomLeft,
    texelsPerMeter,
  };
}

/** Converts a real-world 3D sphere brush radius (meters) into estimated pixel radius on BaseColor */
export function estimateBrushRadiusPx(radiusMeters: number, texelsPerMeter: number): number {
  if (!Number.isFinite(radiusMeters) || !Number.isFinite(texelsPerMeter)) return 0;
  if (radiusMeters <= 0 || texelsPerMeter <= 0) return 0;
  return Math.max(1, Math.round(radiusMeters * texelsPerMeter));
}

/** Compute barycentric weights for point P in triangle (A, B, C) */
export function computeBarycentric(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const v0x = b.x - a.x;
  const v0y = b.y - a.y;
  const v0z = b.z - a.z;
  const v1x = c.x - a.x;
  const v1y = c.y - a.y;
  const v1z = c.z - a.z;
  const v2x = p.x - a.x;
  const v2y = p.y - a.y;
  const v2z = p.z - a.z;

  const d00 = v0x * v0x + v0y * v0y + v0z * v0z;
  const d01 = v0x * v1x + v0y * v1y + v0z * v1z;
  const d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z;
  const d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-12) {
    return { x: 1 / 3, y: 1 / 3, z: 1 / 3 };
  }
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  const u = 1 - v - w;
  return { x: u, y: v, z: w };
}
