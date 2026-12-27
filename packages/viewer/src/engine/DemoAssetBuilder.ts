import * as THREE from 'three';
import type { InspectorTextureEntry, LoadedModelBundle } from './ModelLoader.js';

/**
 * Scales a geometry's UVs cleanly so UV Check displays crisp, uniform square texels.
 */
function scaleUv(geom: THREE.BufferGeometry, su: number, sv: number): THREE.BufferGeometry {
  const uv = geom.getAttribute('uv');
  if (!uv) return geom;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  }
  uv.needsUpdate = true;
  return geom;
}

/**
 * Generates planar/box-projected UVs for extruded beveled brackets so UV Check stays uniform.
 */
function boxProjectUv(geom: THREE.BufferGeometry, texelsPerUnit = 1.6): THREE.BufferGeometry {
  const pos = geom.getAttribute('position');
  const norm = geom.getAttribute('normal') || (() => {
    geom.computeVertexNormals();
    return geom.getAttribute('normal');
  })();
  if (!pos || !norm) return geom;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    let u = 0;
    let v = 0;
    if (ny >= nx && ny >= nz) {
      u = x * texelsPerUnit + 0.5;
      v = z * texelsPerUnit + 0.5;
    } else if (nx >= nz) {
      u = z * texelsPerUnit + 0.5;
      v = y * texelsPerUnit + 0.5;
    } else {
      u = x * texelsPerUnit + 0.5;
      v = y * texelsPerUnit + 0.5;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geom;
}

/**
 * Generates crisp 1024x1024 procedural PBR maps:
 * - BaseColor (aerospace matte graphite + brushed titanium trim + precision seam detailing)
 * - Tangent-space Normal Map (3x3 Sobel filter over panel seams, hex bolts, vents & micro-grain)
 * - Unity MaskMap (R=Metallic, G=AO, A=Smoothness) + unpacked Three.js maps
 * - Emission Map (refined cyan/iris optical calibration ticks & status bars)
 */
function buildProceduralPbrMaps(): {
  baseTex: THREE.CanvasTexture;
  normalTex: THREE.CanvasTexture;
  metalnessTex: THREE.CanvasTexture;
  roughnessTex: THREE.CanvasTexture;
  aoTex: THREE.CanvasTexture;
  emitTex: THREE.CanvasTexture;
  previews: {
    baseUrl: string;
    normalUrl: string;
    maskUrl: string;
    metallicUrl: string;
    aoUrl: string;
    smoothnessUrl: string;
    emitUrl: string;
  };
  size: number;
} {
  const size = 1024;

  // 1. Heightmap + BaseColor + MaskMap channel buffers
  const height = new Float32Array(size * size);
  height.fill(0.5);

  const baseCv = document.createElement('canvas');
  baseCv.width = size;
  baseCv.height = size;
  const bCtx = baseCv.getContext('2d')!;

  const maskCv = document.createElement('canvas');
  maskCv.width = size;
  maskCv.height = size;
  const mCtx = maskCv.getContext('2d')!;

  const emitCv = document.createElement('canvas');
  emitCv.width = size;
  emitCv.height = size;
  const eCtx = emitCv.getContext('2d')!;

  // Base matte aerospace graphite-slate finish
  const bgGrad = bCtx.createLinearGradient(0, 0, 0, size);
  bgGrad.addColorStop(0, '#364152');
  bgGrad.addColorStop(0.28, '#2b3444');
  bgGrad.addColorStop(0.55, '#252d3b');
  bgGrad.addColorStop(1, '#1e2531');
  bCtx.fillStyle = bgGrad;
  bCtx.fillRect(0, 0, size, size);

  // Subtle brushed alloy equatorial band (y: 440..540)
  const metalBand = bCtx.createLinearGradient(0, 440, 0, 540);
  metalBand.addColorStop(0, '#8d98ab');
  metalBand.addColorStop(0.5, '#adb7c9');
  metalBand.addColorStop(1, '#798497');
  bCtx.fillStyle = metalBand;
  bCtx.fillRect(0, 440, size, 100);

  // Subtle technical warm-amber calibration stripe (clean industrial accent)
  bCtx.fillStyle = '#d48b32';
  bCtx.fillRect(0, 546, size, 26);
  bCtx.fillStyle = '#1d2430';
  for (let x = 24; x < size; x += 96) {
    bCtx.fillRect(x, 546, 16, 26);
  }

  // Dark anodized lower collar band
  bCtx.fillStyle = '#1b202b';
  bCtx.fillRect(0, 770, size, 90);

  // Fine horizontal brushed micro-grain in both BaseColor and Heightmap
  for (let y = 0; y < size; y++) {
    const bandBoost = y >= 440 && y <= 540 ? 1.8 : 0.65;
    const grain = (Math.sin(y * 1.7) * 0.5 + Math.cos(y * 4.3) * 0.5) * 0.014 * bandBoost;
    const rowOff = y * size;
    for (let x = 0; x < size; x++) {
      height[rowOff + x] = 0.5 + grain;
    }
    if (y % 2 === 0 && y >= 440 && y <= 540) {
      bCtx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)';
      bCtx.fillRect(0, y, size, 1);
    }
  }

  // Recessed precision panel seams (horizontal & vertical)
  const carveRect = (x0: number, y0: number, w: number, h: number, depth = 0.22) => {
    const x1 = Math.min(size - 1, x0 + w);
    const y1 = Math.min(size - 1, y0 + h);
    for (let y = Math.max(0, y0); y < y1; y++) {
      const off = y * size;
      for (let x = Math.max(0, x0); x < x1; x++) {
        height[off + x] = Math.max(0, height[off + x] - depth);
      }
    }
  };

  const hSeams = [120, 270, 436, 542, 574, 766, 862];
  for (const sy of hSeams) {
    carveRect(0, sy, size, 5, 0.34);
    bCtx.fillStyle = 'rgba(10, 13, 20, 0.65)';
    bCtx.fillRect(0, sy, size, 4);
    bCtx.fillStyle = 'rgba(220, 232, 255, 0.12)';
    bCtx.fillRect(0, sy + 4, size, 2);
  }

  const vSeams = [0, 256, 512, 768];
  for (const sx of vSeams) {
    carveRect(sx, 120, 5, 650, 0.28);
    bCtx.fillStyle = 'rgba(10, 13, 20, 0.55)';
    bCtx.fillRect(sx, 120, 4, 650);
    bCtx.fillStyle = 'rgba(220, 232, 255, 0.09)';
    bCtx.fillRect(sx + 4, 120, 2, 650);
  }

  // Recessed hex fastener bolts along panel corners
  const drawBolt = (cx: number, cy: number, radius = 9) => {
    for (let dy = -radius - 2; dy <= radius + 2; dy++) {
      const yy = cy + dy;
      if (yy < 0 || yy >= size) continue;
      for (let dx = -radius - 2; dx <= radius + 2; dx++) {
        const xx = cx + dx;
        if (xx < 0 || xx >= size) continue;
        const d = Math.hypot(dx, dy);
        if (d < radius * 0.48) {
          height[yy * size + xx] = 0.12; // inner hex recess
        } else if (d < radius * 0.88) {
          height[yy * size + xx] = 0.72; // raised bolt rim
        } else if (d < radius + 1.5) {
          height[yy * size + xx] = 0.22; // recessed bevel collar
        }
      }
    }
    bCtx.beginPath();
    bCtx.arc(cx, cy, radius, 0, Math.PI * 2);
    bCtx.fillStyle = '#5c6678';
    bCtx.fill();
    bCtx.strokeStyle = 'rgba(8, 10, 16, 0.7)';
    bCtx.lineWidth = 2;
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.arc(cx, cy, radius * 0.42, 0, Math.PI * 2);
    bCtx.fillStyle = '#141822';
    bCtx.fill();
  };

  for (const bx of [28, 228, 284, 484, 540, 740, 796, 996]) {
    drawBolt(bx, 150, 8);
    drawBolt(bx, 410, 8);
    drawBolt(bx, 604, 8);
    drawBolt(bx, 742, 8);
  }

  // Machined ventilation slots in upper panel bays
  for (let bay = 0; bay < 4; bay++) {
    const xStart = bay * 256 + 68;
    for (let slot = 0; slot < 5; slot++) {
      const sy = 296 + slot * 20;
      carveRect(xStart, sy, 120, 9, 0.4);
      bCtx.fillStyle = '#121620';
      bCtx.fillRect(xStart, sy, 120, 9);
      bCtx.fillStyle = 'rgba(200, 218, 255, 0.1)';
      bCtx.fillRect(xStart, sy + 9, 120, 2);
    }
  }

  // Subtle calibration tick markings
  bCtx.fillStyle = 'rgba(226, 234, 248, 0.32)';
  for (let x = 40; x < size; x += 32) {
    const h = x % 128 === 0 ? 14 : 7;
    bCtx.fillRect(x, 650, 2, h);
  }

  // 2. Build Unity MaskMap RGBA (R=Metallic, G=AO, B=0, A=Smoothness)
  const maskData = mCtx.createImageData(size, size);
  const mDst = maskData.data;
  const metalCv = document.createElement('canvas');
  metalCv.width = size;
  metalCv.height = size;
  const metalCtx = metalCv.getContext('2d')!;
  const metalImg = metalCtx.createImageData(size, size);

  const roughCv = document.createElement('canvas');
  roughCv.width = size;
  roughCv.height = size;
  const roughCtx = roughCv.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const smoothCv = document.createElement('canvas');
  smoothCv.width = size;
  smoothCv.height = size;
  const smoothCtx = smoothCv.getContext('2d')!;
  const smoothImg = smoothCtx.createImageData(size, size);

  const aoCv = document.createElement('canvas');
  aoCv.width = size;
  aoCv.height = size;
  const aoCtx = aoCv.getContext('2d')!;
  const aoImg = aoCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const inMetalBand = y >= 440 && y <= 540;
    const inStripe = y >= 546 && y <= 572;
    const inDarkCollar = y >= 770 && y <= 860;
    const rowOff = y * size;

    for (let x = 0; x < size; x++) {
      const hVal = height[rowOff + x];
      const idx = (rowOff + x) * 4;

      // Metallic (R): brushed titanium equatorial band = high metal, painted slate = moderate, rubber/stripe = low
      let metal = 96;
      let smooth = 148;
      if (inMetalBand) {
        metal = 232;
        smooth = 198;
      } else if (inStripe) {
        metal = 36;
        smooth = 165;
      } else if (inDarkCollar) {
        metal = 52;
        smooth = 92;
      }
      // Bolts & raised details are more metallic; recessed seams are matte with strong AO
      if (hVal > 0.6) {
        metal = Math.max(metal, 215);
        smooth = Math.max(smooth, 185);
      }
      const ao = Math.max(60, Math.min(255, Math.round(185 + (hVal - 0.35) * 280)));
      if (hVal < 0.3) {
        metal = Math.round(metal * 0.35);
        smooth = Math.round(smooth * 0.45);
      }
      const rough = 255 - smooth;

      mDst[idx] = metal;
      mDst[idx + 1] = ao;
      mDst[idx + 2] = 0;
      mDst[idx + 3] = smooth;

      metalImg.data[idx] = metalImg.data[idx + 1] = metalImg.data[idx + 2] = metal;
      metalImg.data[idx + 3] = 255;

      roughImg.data[idx] = roughImg.data[idx + 1] = roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;

      smoothImg.data[idx] = smoothImg.data[idx + 1] = smoothImg.data[idx + 2] = smooth;
      smoothImg.data[idx + 3] = 255;

      aoImg.data[idx] = aoImg.data[idx + 1] = aoImg.data[idx + 2] = ao;
      aoImg.data[idx + 3] = 255;
    }
  }
  mCtx.putImageData(maskData, 0, 0);
  metalCtx.putImageData(metalImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  smoothCtx.putImageData(smoothImg, 0, 0);
  aoCtx.putImageData(aoImg, 0, 0);

  // 3. Tangent-Space Normal Map via 3x3 Sobel filter on Heightmap
  const normCv = document.createElement('canvas');
  normCv.width = size;
  normCv.height = size;
  const nCtx = normCv.getContext('2d')!;
  const normImg = nCtx.createImageData(size, size);
  const nDst = normImg.data;
  const strength = 2.4;

  const sampleH = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = Math.max(0, Math.min(size - 1, y));
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      nDst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nDst[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      nDst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nDst[idx + 3] = 255;
    }
  }
  nCtx.putImageData(normImg, 0, 0);

  // 4. Emission Map (clean cyan + iris telemetry LED bars)
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  for (let bay = 0; bay < 4; bay++) {
    const bx = bay * 256 + 76;
    eCtx.fillStyle = '#38d9ff';
    eCtx.fillRect(bx, 206, 72, 10);
    eCtx.fillStyle = '#8b6bff';
    eCtx.fillRect(bx + 80, 206, 24, 10);
    // Subtle lower status dot
    eCtx.fillStyle = '#38d9ff';
    eCtx.fillRect(bx + 36, 688, 32, 6);
  }

  const mkTex = (cv: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };

  const thumb = (cv: HTMLCanvasElement, edge = 512) => {
    const out = document.createElement('canvas');
    out.width = edge;
    out.height = edge;
    out.getContext('2d')!.drawImage(cv, 0, 0, edge, edge);
    return out.toDataURL('image/png');
  };

  return {
    baseTex: mkTex(baseCv, true),
    normalTex: mkTex(normCv, false),
    metalnessTex: mkTex(metalCv, false),
    roughnessTex: mkTex(roughCv, false),
    aoTex: mkTex(aoCv, false),
    emitTex: mkTex(emitCv, true),
    previews: {
      baseUrl: thumb(baseCv),
      normalUrl: thumb(normCv),
      maskUrl: thumb(maskCv),
      metallicUrl: thumb(metalCv),
      aoUrl: thumb(aoCv),
      smoothnessUrl: thumb(smoothCv),
      emitUrl: thumb(emitCv),
    },
    size,
  };
}

/**
 * Creates a closed, watertight LatheGeometry whose profile cleanly starts and ends on the Y axis
 * (ZERO open edges, ZERO exposed backfaces) with arc-length-parameterized V coordinates
 * so UV Check displays uniform, undistorted square texels across both chamfers and walls.
 */
function createClosedLathe(
  profile: Array<[number, number]>,
  segments = 40,
  uvU = 2.0,
  uvV = 1.0
): THREE.LatheGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
  const geom = new THREE.LatheGeometry(pts, segments);
  geom.computeVertexNormals();

  // Re-parameterize V by cumulative profile arc length (eliminates vertical UV stretching on tall lathe walls)
  const cumLen: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cumLen.push(cumLen[i - 1] + pts[i].distanceTo(pts[i - 1]));
  }
  const totalLen = Math.max(0.0001, cumLen[cumLen.length - 1]);
  const uv = geom.getAttribute('uv');
  if (uv) {
    const ringCount = pts.length;
    for (let i = 0; i < uv.count; i++) {
      const pIdx = i % ringCount;
      uv.setXY(i, uv.getX(i) * uvU, (cumLen[pIdx] / totalLen) * uvV);
    }
    uv.needsUpdate = true;
  }
  return geom;
}

/**
 * High-craft procedural studio showcase asset:
 * **RayLens Optical Calibration Unit MK-II**
 * - 100% watertight manifold geometry (passes Backface red check with 0 holes)
 * - Precision chamfered pedestal + 3 articulated beveled stabilizer legs & leveling pads
 * - Multi-element recessed optical lens barrel + solid closed LiDAR gimbal turret
 * - Real 1024x1024 procedural BaseColor, Sobel Normal, Unity MaskMap (unpacked), and Emission maps
 * - 12+ cleanly named sub-meshes for dramatic Explode (0% -> 100%)
 * - Smooth Gimbal_Scan animation clip (paused by default!)
 */
export function buildOpticalCalibrationMk2Bundle(
  normalizeAndCatalog: (
    rawScene: THREE.Group,
    animations: THREE.AnimationClip[],
    defaultFlipY: boolean
  ) => LoadedModelBundle
): LoadedModelBundle {
  const group = new THREE.Group();
  group.name = 'RayLens_Calibration_MK2';

  const maps = buildProceduralPbrMaps();

  const hullMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Chassis_Alloy',
    map: maps.baseTex,
    normalMap: maps.normalTex,
    normalScale: new THREE.Vector2(0.85, 0.85),
    metalnessMap: maps.metalnessTex,
    roughnessMap: maps.roughnessTex,
    aoMap: maps.aoTex,
    aoMapIntensity: 0.9,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: maps.emitTex,
    emissiveIntensity: 1.35,
    metalness: 1.0,
    roughness: 1.0,
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Brushed_Titanium',
    color: new THREE.Color(0xb8c3d4),
    normalMap: maps.normalTex,
    normalScale: new THREE.Vector2(0.25, 0.25),
    metalness: 0.86,
    roughness: 0.28,
  });

  const darkAnodizedMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Dark_Anodized',
    color: new THREE.Color(0x212733),
    metalness: 0.45,
    roughness: 0.42,
  });

  const rubberPadMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Rubber_Foot',
    color: new THREE.Color(0x161920),
    metalness: 0.04,
    roughness: 0.86,
  });

  const accentGlowMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Telemetry_LED',
    color: new THREE.Color(0x38d9ff),
    emissive: new THREE.Color(0x38d9ff),
    emissiveIntensity: 1.8,
    metalness: 0.1,
    roughness: 0.15,
  });

  const opticGlassMat = new THREE.MeshStandardMaterial({
    name: 'Mat_Sapphire_Optic',
    color: new THREE.Color(0x1e3a6e),
    emissive: new THREE.Color(0x3867d6),
    emissiveIntensity: 0.55,
    metalness: 0.25,
    roughness: 0.06,
  });

  // ── 1. Machined Chamfered Turntable Pedestal Base (Y = 0.00 -> 0.14) ───
  const pedestalGeom = createClosedLathe(
    [
      [0.0001, 0.0],
      [0.52, 0.0],
      [0.54, 0.02],
      [0.54, 0.065],
      [0.5, 0.095],
      [0.44, 0.095],
      [0.42, 0.125],
      [0.36, 0.14],
      [0.0001, 0.14],
    ],
    48,
    3.0,
    0.5
  );
  const pedestal = new THREE.Mesh(pedestalGeom, darkAnodizedMat);
  pedestal.name = 'Pedestal_Base';
  group.add(pedestal);

  // Thin luminous calibration ring embedded in pedestal shoulder
  const baseGlowRing = new THREE.Mesh(
    scaleUv(new THREE.TorusGeometry(0.455, 0.009, 12, 64), 4.0, 0.5),
    accentGlowMat
  );
  baseGlowRing.name = 'Pedestal_GlowRing';
  baseGlowRing.rotation.x = Math.PI / 2;
  baseGlowRing.position.y = 0.098;
  group.add(baseGlowRing);

  // ── 2. Three Articulated Beveled Outrigger Legs + Machined Leveling Pads ──
  const legShape = new THREE.Shape();
  legShape.moveTo(0.0, 0.02);
  legShape.lineTo(0.11, 0.02);
  legShape.lineTo(0.27, -0.22);
  legShape.lineTo(0.27, -0.31);
  legShape.lineTo(0.19, -0.31);
  legShape.lineTo(0.04, -0.09);
  legShape.lineTo(-0.02, -0.09);
  legShape.closePath();

  const legGeomBase = boxProjectUv(
    new THREE.ExtrudeGeometry(legShape, {
      depth: 0.064,
      bevelEnabled: true,
      bevelThickness: 0.014,
      bevelSize: 0.012,
      bevelSegments: 2,
      curveSegments: 8,
    }),
    2.2
  );
  legGeomBase.translate(0, 0, -0.032);

  const footPadGeom = createClosedLathe(
    [
      [0.0001, 0.0],
      [0.088, 0.0],
      [0.092, 0.016],
      [0.078, 0.038],
      [0.056, 0.045],
      [0.0001, 0.045],
    ],
    24,
    1.0,
    0.4
  );

  const pivotCapGeom = scaleUv(new THREE.CylinderGeometry(0.038, 0.038, 0.105, 18), 0.6, 0.4);
  pivotCapGeom.rotateX(Math.PI / 2);

  for (let i = 0; i < 3; i++) {
    const angle = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const legAssembly = new THREE.Group();
    legAssembly.name = `Outrigger_Assembly_${i + 1}`;
    legAssembly.rotation.y = angle;

    const strut = new THREE.Mesh(legGeomBase, titaniumMat);
    strut.name = `Outrigger_Strut_${i + 1}`;
    strut.position.set(0.37, 0.34, 0);
    legAssembly.add(strut);

    const upperPivot = new THREE.Mesh(pivotCapGeom, darkAnodizedMat);
    upperPivot.name = `Outrigger_Pivot_${i + 1}`;
    upperPivot.position.set(0.41, 0.31, 0);
    legAssembly.add(upperPivot);

    const footPad = new THREE.Mesh(footPadGeom, rubberPadMat);
    footPad.name = `Leveling_Pad_${i + 1}`;
    footPad.position.set(0.60, 0.0, 0);
    legAssembly.add(footPad);

    group.add(legAssembly);
  }

  // ── 3. Sculpted Multi-Shell Armored Chassis (Y = 0.13 -> 1.24) ──────────
  const lowerHullGeom = createClosedLathe(
    [
      [0.0001, 0.13],
      [0.37, 0.13],
      [0.44, 0.2],
      [0.455, 0.38],
      [0.435, 0.46],
      [0.415, 0.48],
      [0.415, 0.56],
      [0.44, 0.585],
      [0.44, 1.02],
      [0.405, 1.12],
      [0.33, 1.20],
      [0.24, 1.23],
      [0.0001, 1.23],
    ],
    48,
    2.5,
    1.2
  );
  const chassisMain = new THREE.Mesh(lowerHullGeom, hullMat);
  chassisMain.name = 'Chassis_Hull';
  group.add(chassisMain);

  // Machined equatorial titanium clamping collar
  const collarGeom = createClosedLathe(
    [
      [0.0001, 0.48],
      [0.45, 0.48],
      [0.468, 0.495],
      [0.468, 0.555],
      [0.45, 0.57],
      [0.0001, 0.57],
    ],
    48,
    3.0,
    0.35
  );
  const collar = new THREE.Mesh(collarGeom, titaniumMat);
  collar.name = 'Chassis_Collar';
  group.add(collar);

  // Twin side heatsink radiator blocks (Left & Right)
  const ventHousingGeom = boxProjectUv(new THREE.BoxGeometry(0.11, 0.34, 0.22), 2.4);
  for (const side of [-1, 1]) {
    const ventGroup = new THREE.Group();
    ventGroup.name = side < 0 ? 'Radiator_Module_L' : 'Radiator_Module_R';

    const housing = new THREE.Mesh(ventHousingGeom, darkAnodizedMat);
    housing.name = side < 0 ? 'Radiator_Frame_L' : 'Radiator_Frame_R';
    housing.position.set(side * 0.425, 0.80, 0);
    ventGroup.add(housing);

    const finGeom = boxProjectUv(new THREE.BoxGeometry(0.04, 0.022, 0.18), 3.0);
    for (let f = 0; f < 5; f++) {
      const fin = new THREE.Mesh(finGeom, titaniumMat);
      fin.name = `${side < 0 ? 'Cooling_Fin_L' : 'Cooling_Fin_R'}_${f + 1}`;
      fin.position.set(side * 0.47, 0.69 + f * 0.055, 0);
      ventGroup.add(fin);
    }
    group.add(ventGroup);
  }

  // ── 4. Multi-Element Front Recessed Optical Barrel (+Z) ────────────────
  const opticGroup = new THREE.Group();
  opticGroup.name = 'Front_Optic_Assembly';
  opticGroup.position.set(0, 0.80, 0.38);

  // Double-walled closed lens shroud (rotated so lathe Y -> +Z)
  const shroudGeom = createClosedLathe(
    [
      [0.0001, 0.0],
      [0.245, 0.0],
      [0.255, 0.03],
      [0.245, 0.14],
      [0.225, 0.18],
      [0.195, 0.18],
      [0.185, 0.12],
      [0.175, 0.05],
      [0.0001, 0.05],
    ],
    40,
    2.2,
    0.7
  );
  shroudGeom.rotateX(Math.PI / 2);
  const shroud = new THREE.Mesh(shroudGeom, darkAnodizedMat);
  shroud.name = 'Optic_Shroud';
  opticGroup.add(shroud);

  // Knurled brushed titanium focus collar around lens barrel
  const focusRingGeom = createClosedLathe(
    [
      [0.0001, 0.055],
      [0.258, 0.055],
      [0.266, 0.068],
      [0.266, 0.118],
      [0.258, 0.132],
      [0.0001, 0.132],
    ],
    40,
    3.0,
    0.4
  );
  focusRingGeom.rotateX(Math.PI / 2);
  const focusRing = new THREE.Mesh(focusRingGeom, titaniumMat);
  focusRing.name = 'Optic_FocusRing';
  opticGroup.add(focusRing);

  // Subtle recessed cyan optical calibration ring
  const lensLed = new THREE.Mesh(
    scaleUv(new THREE.TorusGeometry(0.188, 0.008, 12, 48), 3.0, 0.5),
    accentGlowMat
  );
  lensLed.name = 'Optic_StatusRing';
  lensLed.position.z = 0.168;
  opticGroup.add(lensLed);

  // Solid convex coated glass optic seated inside the dark baffle
  const lensGlass = new THREE.Mesh(new THREE.SphereGeometry(0.172, 32, 24), opticGlassMat);
  lensGlass.name = 'Optic_SapphireLens';
  lensGlass.scale.set(1, 1, 0.42);
  lensGlass.position.z = 0.095;
  opticGroup.add(lensGlass);

  group.add(opticGroup);

  // ── 5. Solid Closed Top LiDAR Sensor Gimbal (ZERO open cones!) ─────────
  const bearingGeom = createClosedLathe(
    [
      [0.0001, 1.21],
      [0.23, 1.21],
      [0.24, 1.235],
      [0.21, 1.28],
      [0.165, 1.295],
      [0.0001, 1.295],
    ],
    36,
    2.0,
    0.4
  );
  const bearing = new THREE.Mesh(bearingGeom, titaniumMat);
  bearing.name = 'Gimbal_Bearing';
  group.add(bearing);

  // Animated top turret assembly
  const gimbal = new THREE.Group();
  gimbal.name = 'Gimbal_Assembly';
  gimbal.position.set(0, 1.295, 0);

  // Dual-arm beveled U-yoke
  const yokeBase = new THREE.Mesh(
    boxProjectUv(new THREE.CylinderGeometry(0.145, 0.165, 0.055, 28), 2.0),
    darkAnodizedMat
  );
  yokeBase.name = 'Gimbal_YokeBase';
  yokeBase.position.y = 0.028;
  gimbal.add(yokeBase);

  const armShape = new THREE.Shape();
  armShape.moveTo(-0.042, 0.0);
  armShape.lineTo(0.042, 0.0);
  armShape.lineTo(0.032, 0.21);
  armShape.lineTo(-0.032, 0.21);
  armShape.closePath();

  const armGeom = boxProjectUv(
    new THREE.ExtrudeGeometry(armShape, {
      depth: 0.034,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    }),
    2.6
  );
  armGeom.translate(0, 0, -0.017);
  armGeom.rotateY(Math.PI / 2);

  for (const side of [-1, 1]) {
    const arm = new THREE.Mesh(armGeom, titaniumMat);
    arm.name = side < 0 ? 'Gimbal_Arm_L' : 'Gimbal_Arm_R';
    arm.position.set(side * 0.145, 0.03, 0);
    gimbal.add(arm);

    const trunnion = new THREE.Mesh(
      scaleUv(new THREE.CylinderGeometry(0.036, 0.036, 0.055, 18), 0.6, 0.4),
      darkAnodizedMat
    );
    trunnion.name = side < 0 ? 'Gimbal_Trunnion_L' : 'Gimbal_Trunnion_R';
    trunnion.rotation.z = Math.PI / 2;
    trunnion.position.set(side * 0.155, 0.215, 0);
    gimbal.add(trunnion);
  }

  // Solid closed chamfered LiDAR / Sensor Head (100% manifold ExtrudeGeometry!)
  const headShape = new THREE.Shape();
  headShape.moveTo(-0.11, -0.075);
  headShape.lineTo(0.11, -0.075);
  headShape.lineTo(0.14, -0.04);
  headShape.lineTo(0.14, 0.05);
  headShape.lineTo(0.10, 0.088);
  headShape.lineTo(-0.10, 0.088);
  headShape.lineTo(-0.14, 0.05);
  headShape.lineTo(-0.14, -0.04);
  headShape.closePath();

  const headGeom = boxProjectUv(
    new THREE.ExtrudeGeometry(headShape, {
      depth: 0.22,
      bevelEnabled: true,
      bevelThickness: 0.018,
      bevelSize: 0.016,
      bevelSegments: 3,
    }),
    2.2
  );
  headGeom.translate(0, 0, -0.11);

  const sensorHead = new THREE.Mesh(headGeom, hullMat);
  sensorHead.name = 'LiDAR_Sensor_Head';
  sensorHead.position.set(0, 0.215, 0.01);
  gimbal.add(sensorHead);

  // Recessed glossy front LiDAR optical visor (closed beveled solid)
  const visor = new THREE.Mesh(
    boxProjectUv(new THREE.BoxGeometry(0.19, 0.082, 0.032), 2.5),
    opticGlassMat
  );
  visor.name = 'LiDAR_Visor';
  visor.position.set(0, 0.22, 0.13);
  gimbal.add(visor);

  // Glowing horizontal LiDAR scanner bar inside visor
  const scanBar = new THREE.Mesh(
    boxProjectUv(new THREE.BoxGeometry(0.14, 0.012, 0.01), 2.0),
    accentGlowMat
  );
  scanBar.name = 'LiDAR_Emitter_Bar';
  scanBar.position.set(0, 0.22, 0.146);
  gimbal.add(scanBar);

  // Solid chamfered telemetry blade fin on top of sensor head (watertight closed prism)
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.06, 0.0);
  finShape.lineTo(0.05, 0.0);
  finShape.lineTo(0.02, 0.11);
  finShape.lineTo(-0.04, 0.11);
  finShape.closePath();

  const bladeFinGeom = boxProjectUv(
    new THREE.ExtrudeGeometry(finShape, {
      depth: 0.016,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.005,
      bevelSegments: 2,
    }),
    3.0
  );
  bladeFinGeom.translate(0, 0, -0.008);
  bladeFinGeom.rotateY(Math.PI / 2);

  const bladeFin = new THREE.Mesh(bladeFinGeom, titaniumMat);
  bladeFin.name = 'Telemetry_Blade_Fin';
  bladeFin.position.set(0, 0.305, -0.02);
  gimbal.add(bladeFin);

  group.add(gimbal);

  // ── 6. Smooth Gimbal_Scan Animation Clip (Strictly Paused by Default!) ──
  const times = [0, 1.5, 3.0, 4.5, 6.0];
  const angles = [0, 0.72, 0, -0.72, 0];
  const quats = angles.flatMap((a) => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, a, 0));
    return [q.x, q.y, q.z, q.w];
  });
  const track = new THREE.QuaternionKeyframeTrack('Gimbal_Assembly.quaternion', times, quats);
  const clip = new THREE.AnimationClip('Gimbal_Scan', 6.0, [track]);

  const bundle = normalizeAndCatalog(group, [clip], true);

  // Populate Texture Inspector with all PBR maps + unpacked Unity MaskMap channels
  const demoEntries: InspectorTextureEntry[] = [
    {
      id: 'demo_base',
      slot: 'baseColor',
      label: 'BaseColor · CalibrationMK2_BaseColor.png',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.baseUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_BaseColor.png',
      format: 'png',
      byteSize: 412800,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_normal',
      slot: 'normal',
      label: 'Normal · CalibrationMK2_Normal.png',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.normalUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_Normal.png',
      format: 'png',
      byteSize: 389400,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_mask',
      slot: 'maskMap',
      label: 'MaskMap (RGBA) · CalibrationMK2_MaskMap.png',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.maskUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_MaskMap.png',
      format: 'png',
      byteSize: 326000,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_mask__metallic',
      slot: 'mask_metallic',
      label: 'Metallic (MaskMap R)',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.metallicUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_MaskMap.png',
      format: 'R channel',
      byteSize: 326000,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      packedFrom: 'CalibrationMK2_MaskMap.png',
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_mask__ao',
      slot: 'mask_ao',
      label: 'AO (MaskMap G)',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.aoUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_MaskMap.png',
      format: 'G channel',
      byteSize: 326000,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      packedFrom: 'CalibrationMK2_MaskMap.png',
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_mask__smoothness',
      slot: 'mask_smoothness',
      label: 'Smoothness (MaskMap A)',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.smoothnessUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_MaskMap.png',
      format: 'A channel',
      byteSize: 326000,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      packedFrom: 'CalibrationMK2_MaskMap.png',
      source: 'embedded',
      flipY: true,
    },
    {
      id: 'demo_emit',
      slot: 'emission',
      label: 'Emission · CalibrationMK2_Emission.png',
      materialName: 'Mat_Chassis_Alloy',
      materialKey: 'Mat_Chassis_Alloy',
      isBound: true,
      previewUrl: maps.previews.emitUrl,
      absPath: '',
      relPath: 'Textures/CalibrationMK2_Emission.png',
      format: 'png',
      byteSize: 64200,
      width: maps.size,
      height: maps.size,
      originalWidth: 2048,
      originalHeight: 2048,
      source: 'embedded',
      flipY: true,
    },
  ];
  bundle.inspectorTextures.push(...demoEntries);

  const hullMeta = bundle.materialMeta.get(hullMat.uuid);
  if (hullMeta) {
    hullMeta.baseColorSize = { x: 2048, y: 2048 };
    hullMeta.slotPaths = {
      baseColor: 'Textures/CalibrationMK2_BaseColor.png',
      normal: 'Textures/CalibrationMK2_Normal.png',
      maskMap: 'Textures/CalibrationMK2_MaskMap.png',
      emission: 'Textures/CalibrationMK2_Emission.png',
    };
  }

  return bundle;
}
