import { describe, expect, it } from 'vitest';
import {
  computeBarycentric,
  computeUvPixelHit,
  estimateBrushRadiusPx,
  repeat01,
} from '../src/uv-math.js';

describe('UV & Texel Density Math (UnityGrab / PIL parity)', () => {
  it('wraps negative and >1 UV coordinates into [0, 1)', () => {
    expect(repeat01(0)).toBe(0);
    expect(repeat01(1)).toBe(0);
    expect(repeat01(1.25)).toBeCloseTo(0.25, 6);
    expect(repeat01(-0.25)).toBeCloseTo(0.75, 6);
    expect(repeat01(Number.NaN)).toBe(0);
  });

  it('computes exact barycentric weights inside a 3D triangle', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 2, y: 0, z: 0 };
    const c = { x: 0, y: 2, z: 0 };
    const center = { x: 0.5, y: 0.5, z: 0 };
    const bary = computeBarycentric(center, a, b, c);
    expect(bary.x + bary.y + bary.z).toBeCloseTo(1, 6);
    expect(bary.x).toBeCloseTo(0.5, 6);
    expect(bary.y).toBeCloseTo(0.25, 6);
    expect(bary.z).toBeCloseTo(0.25, 6);
  });

  it('computes identical Bottom-Left & Top-Left pixels for flipY=true (FBX/OBJ/Unity)', () => {
    // 1m x 1m right triangle mapped to full [0..1] UV on a 2048x2048 BaseColor
    const res = computeUvPixelHit({
      v0: { x: 0, y: 0, z: 0 },
      v1: { x: 1, y: 0, z: 0 },
      v2: { x: 0, y: 1, z: 0 },
      uv0: { x: 0, y: 0 },
      uv1: { x: 1, y: 0 },
      uv2: { x: 0, y: 1 },
      barycentric: { x: 0.5, y: 0.25, z: 0.25 }, // u = 0.25, v = 0.25 (Bottom-Left)
      textureFlipY: true,
      baseColorSize: { x: 2048, y: 2048 },
    });

    expect(res.hasBaseColorPixel).toBe(true);
    expect(res.uvWrapped.x).toBeCloseTo(0.25, 6);
    expect(res.uvWrapped.y).toBeCloseTo(0.25, 6);
    // px = floor(0.25 * 2048) = 512
    // pyBottomLeft = floor(0.25 * 2048) = 512
    // pyTopLeft = 2048 - 1 - 512 = 1535
    expect(res.baseColorPixelBottomLeft).toEqual({ x: 512, y: 512 });
    expect(res.baseColorPixelTopLeft).toEqual({ x: 512, y: 1535 });
    // World area = 0.5 m^2, UV area = 0.5, texel area = 0.5 * 2048 * 2048 -> sqrt(2048^2) = 2048 px/m
    expect(res.texelsPerMeter).toBeCloseTo(2048, 3);
  });

  it('flips glTF V (flipY=false) into canonical Bottom-Left UV space so Top-Left PIL pixel matches', () => {
    // In glTF (flipY=false), rawV=0.25 is 25% down from TOP -> canonical Bottom-Left V = 0.75
    const res = computeUvPixelHit({
      v0: { x: 0, y: 0, z: 0 },
      v1: { x: 2, y: 0, z: 0 },
      v2: { x: 0, y: 2, z: 0 },
      uv0: { x: 0, y: 0 },
      uv1: { x: 1, y: 0 },
      uv2: { x: 0, y: 1 },
      barycentric: { x: 0.5, y: 0.25, z: 0.25 }, // rawU = 0.25, rawV = 0.25
      textureFlipY: false,
      baseColorSize: { x: 1024, y: 1024 },
    });

    expect(res.uvWrapped.x).toBeCloseTo(0.25, 6);
    expect(res.uvWrapped.y).toBeCloseTo(0.75, 6);
    // pyBottomLeft = floor(0.75 * 1024) = 768
    // pyTopLeft = 1024 - 1 - 768 = 255 (25% down from top!)
    expect(res.baseColorPixelTopLeft).toEqual({ x: 256, y: 255 });
    expect(res.baseColorPixelBottomLeft).toEqual({ x: 256, y: 768 });
    // 2m x 2m right triangle = 2.0 m^2, UV area = 0.5 -> sqrt((0.5 * 1024^2) / 2.0) = 512 px/m
    expect(res.texelsPerMeter).toBeCloseTo(512, 3);
  });

  it('estimates pixel radius from real-world 3D brush radius and texelsPerMeter', () => {
    expect(estimateBrushRadiusPx(0.05, 1024)).toBe(51);
    expect(estimateBrushRadiusPx(0.0001, 100)).toBe(1);
    expect(estimateBrushRadiusPx(0, 1024)).toBe(0);
    expect(estimateBrushRadiusPx(0.1, 0)).toBe(0);
  });
});
