import * as THREE from 'three';
import type { ChannelMode, RenderMode } from '@raylens/shared';

export interface DisplayState {
  renderMode: RenderMode;
  channel: ChannelMode;
  normalMapInSolid: boolean;
  wireframe: boolean;
  wireframeOnly: boolean;
  wireframeAlpha: number;
}

function createProceduralMatcapTexture(): THREE.CanvasTexture {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx * 0.72, cy * 0.62, 6, cx, cy, cx);
  grad.addColorStop(0.0, '#ffffff');
  grad.addColorStop(0.18, '#dce3ee');
  grad.addColorStop(0.48, '#7e889b');
  grad.addColorStop(0.78, '#2b303c');
  grad.addColorStop(0.93, '#4c5870');
  grad.addColorStop(1.0, '#181b22');

  ctx.fillStyle = '#181b22';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, cx, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createUvCheckerTexture(): THREE.CanvasTexture {
  const size = 1024;
  const cv = document.createElement('canvas');
  cv.width = size;
  cv.height = size;
  const ctx = cv.getContext('2d')!;

  const macro = 8; // 8x8 labeled tiles (A1..H8)
  const sub = 2;   // 2x2 sub-checker inside each tile = 16x16 crisp squares
  const tilePx = size / macro;
  const subPx = tilePx / sub;

  // Clean studio UV quadrant palette (top-left teal, top-right indigo, bottom-left amber, bottom-right rose)
  const quadrantTint = (tx: number, ty: number): [number, number, number] => {
    const right = tx >= macro / 2;
    const bottom = ty >= macro / 2;
    if (!right && !bottom) return [72, 138, 152];
    if (right && !bottom) return [104, 98, 178];
    if (!right && bottom) return [156, 122, 74];
    return [154, 88, 118];
  };

  for (let ty = 0; ty < macro; ty++) {
    for (let tx = 0; tx < macro; tx++) {
      const [tr, tg, tb] = quadrantTint(tx, ty);
      const x0 = tx * tilePx;
      const y0 = ty * tilePx;

      // 2x2 sub-squares with globally alternating parity (true 16x16 checkerboard, zero seam clumping)
      for (let sy = 0; sy < sub; sy++) {
        for (let sx = 0; sx < sub; sx++) {
          const gx = tx * sub + sx;
          const gy = ty * sub + sy;
          const isDark = (gx + gy) % 2 === 0;
          if (isDark) {
            ctx.fillStyle = `rgb(${Math.round(tr * 0.48 + 24)},${Math.round(tg * 0.48 + 26)},${Math.round(tb * 0.48 + 32)})`;
          } else {
            ctx.fillStyle = `rgb(${Math.round(tr * 0.28 + 168)},${Math.round(tg * 0.28 + 170)},${Math.round(tb * 0.28 + 176)})`;
          }
          ctx.fillRect(x0 + sx * subPx, y0 + sy * subPx, subPx, subPx);
        }
      }

      // Subtle macro tile frame
      ctx.strokeStyle = 'rgba(10, 12, 18, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 1, y0 + 1, tilePx - 2, tilePx - 2);

      // Inscribed distortion-check circle (turns oval immediately if UVs stretch)
      const cx = x0 + tilePx * 0.5;
      const cy = y0 + tilePx * 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, tilePx * 0.38, 0, Math.PI * 2);
      ctx.stroke();

      // Clean circular badge with coordinate (A1..H8)
      const label = `${String.fromCharCode(65 + tx)}${macro - ty}`;
      ctx.fillStyle = 'rgba(14, 16, 24, 0.82)';
      ctx.beginPath();
      ctx.roundRect(cx - 24, cy - 15, 48, 30, 7);
      ctx.fill();
      ctx.fillStyle = '#f8faff';
      ctx.font = '700 20px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + 1);

      // Small upward +V chevron at top center of tile
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.moveTo(cx, y0 + 7);
      ctx.lineTo(cx - 6, y0 + 16);
      ctx.lineTo(cx + 6, y0 + 16);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createBackfaceMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec3 vNormalView;
      void main() {
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vNormalView;
      void main() {
        if (!gl_FrontFacing) {
          gl_FragColor = vec4(1.0, 0.14, 0.24, 1.0);
          return;
        }
        vec3 n = normalize(vNormalView);
        float ndl = clamp(dot(n, normalize(vec3(0.4, 0.7, 0.6))) * 0.55 + 0.45, 0.15, 1.0);
        gl_FragColor = vec4(vec3(0.76, 0.78, 0.82) * ndl, 1.0);
      }
    `,
  });
}

function createXrayMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uColor: { value: new THREE.Color(0x88b4ff) },
    },
    vertexShader: `
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float fresnel = pow(1.0 - abs(dot(normalize(vNormalView), normalize(vViewPos))), 1.75);
        float alpha = clamp(0.14 + fresnel * 0.68, 0.12, 0.85);
        gl_FragColor = vec4(mix(uColor * 0.45, uColor * 1.25, fresnel), alpha);
      }
    `,
  });
}

function createUvGradientMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      void main() {
        vec2 f = fract(vUv);
        gl_FragColor = vec4(f.x, f.y, 0.15, 1.0);
      }
    `,
  });
}

function createChannelMaterial(orig: THREE.Material, channel: Exclude<ChannelMode, null>): THREE.Material {
  const std = orig as THREE.MeshStandardMaterial;
  if (channel === 'uv') return createUvGradientMaterial();

  if (channel === 'baseColor') {
    return new THREE.MeshBasicMaterial({
      map: std.map ?? null,
      color: std.map ? 0xffffff : (std.color ? std.color.clone() : new THREE.Color(0xcfd4de)),
      side: std.side,
    });
  }

  if (channel === 'normal') {
    if (std.normalMap) {
      return new THREE.MeshBasicMaterial({ map: std.normalMap, side: std.side });
    }
    return new THREE.MeshNormalMaterial({ side: std.side });
  }

  if (channel === 'emission') {
    if (std.emissiveMap) {
      return new THREE.MeshBasicMaterial({ map: std.emissiveMap, side: std.side });
    }
    return new THREE.MeshBasicMaterial({
      color: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
      side: std.side,
    });
  }

  if (channel === 'metallic') {
    return new THREE.MeshBasicMaterial({
      map: std.metalnessMap ?? null,
      color: std.metalnessMap
        ? 0xffffff
        : new THREE.Color().setScalar(std.metalness ?? 0),
      side: std.side,
    });
  }

  if (channel === 'ao') {
    return new THREE.MeshBasicMaterial({
      map: std.aoMap ?? null,
      color: 0xffffff,
      side: std.side,
    });
  }

  if (channel === 'roughness' || channel === 'smoothness') {
    const map = std.roughnessMap ?? null;
    if (!map) {
      const r = std.roughness ?? 0.5;
      const val = channel === 'smoothness' ? 1 - r : r;
      return new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(val), side: std.side });
    }
    if (channel === 'roughness') {
      return new THREE.MeshBasicMaterial({ map, side: std.side });
    }
    // Smoothness = 1 - Roughness in fragment shader
    return new THREE.ShaderMaterial({
      side: std.side,
      uniforms: { uMap: { value: map } },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec2 vUv;
        void main() {
          float s = 1.0 - texture2D(uMap, vUv).g;
          gl_FragColor = vec4(vec3(s), 1.0);
        }
      `,
    });
  }

  return orig;
}

export class ShaderModes {
  private originalMaterials = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private wireframeOverlays = new Map<THREE.Mesh, THREE.Mesh>();
  private derivedCache = new Map<string, THREE.Material>();

  private readonly matcapTex: THREE.CanvasTexture;
  private readonly uvCheckerTex: THREE.CanvasTexture;
  private readonly clayBaseMat: THREE.MeshStandardMaterial;
  private readonly matcapBaseMat: THREE.MeshMatcapMaterial;
  private readonly uvCheckerMat: THREE.MeshStandardMaterial;
  private readonly backfaceMat: THREE.ShaderMaterial;
  private readonly xrayMat: THREE.ShaderMaterial;
  private readonly wireMat: THREE.MeshBasicMaterial;

  private state: DisplayState = {
    renderMode: 'lit',
    channel: null,
    normalMapInSolid: true,
    wireframe: false,
    wireframeOnly: false,
    wireframeAlpha: 0.35,
  };

  constructor() {
    this.matcapTex = createProceduralMatcapTexture();
    this.uvCheckerTex = createUvCheckerTexture();

    this.clayBaseMat = new THREE.MeshStandardMaterial({
      color: 0xd5d8df,
      roughness: 0.68,
      metalness: 0.04,
    });
    this.matcapBaseMat = new THREE.MeshMatcapMaterial({
      matcap: this.matcapTex,
      color: 0xffffff,
    });
    this.uvCheckerMat = new THREE.MeshStandardMaterial({
      map: this.uvCheckerTex,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 0.3,
    });
    this.backfaceMat = createBackfaceMaterial();
    this.xrayMat = createXrayMaterial();
    this.wireMat = new THREE.MeshBasicMaterial({
      color: 0x0f1320,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }

  public getState(): DisplayState {
    return { ...this.state };
  }

  public setMaxAnisotropy(maxAnisotropy: number): void {
    this.uvCheckerTex.anisotropy = Math.max(1, Math.min(16, maxAnisotropy));
    this.uvCheckerTex.needsUpdate = true;
  }

  public bindModel(root: THREE.Object3D): void {
    this.clearOverlays();
    this.derivedCache.forEach((m) => m.dispose());
    this.derivedCache.clear();

    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__raylensOverlay) return;
      this.originalMaterials.set(mesh, mesh.material);
    });
    this.applyToModel(root);
  }

  public update(patch: Partial<DisplayState>, root: THREE.Object3D | null): void {
    Object.assign(this.state, patch);
    if (root) this.applyToModel(root);
  }

  public getOriginalMaterial(mesh: THREE.Mesh, subMeshIndex = 0): THREE.Material | null {
    const orig = this.originalMaterials.get(mesh) ?? mesh.material;
    if (Array.isArray(orig)) {
      return orig[Math.max(0, Math.min(subMeshIndex, orig.length - 1))] ?? null;
    }
    return orig ?? null;
  }

  public getOriginalMaterials(mesh: THREE.Mesh): THREE.Material[] {
    const orig = this.originalMaterials.get(mesh) ?? mesh.material;
    if (!orig) return [];
    return Array.isArray(orig) ? orig.filter(Boolean) : [orig];
  }

  /** Dispose cached derived materials (unlit, clay+normal, matcap+normal, solo channels) after live texture hot-reload. */
  public invalidateDerivedCache(): void {
    this.derivedCache.forEach((m) => m.dispose());
    this.derivedCache.clear();
  }

  private resolveMaterial(orig: THREE.Material): THREE.Material {
    if (this.state.wireframeOnly) {
      return this.wireMat;
    }

    if (this.state.channel) {
      const key = `ch:${this.state.channel}:${orig.uuid}`;
      let mat = this.derivedCache.get(key);
      if (!mat) {
        mat = createChannelMaterial(orig, this.state.channel);
        this.derivedCache.set(key, mat);
      }
      return mat;
    }

    const mode = this.state.renderMode;
    if (mode === 'lit') return orig;
    if (mode === 'uv_checker') return this.uvCheckerMat;
    if (mode === 'backface') return this.backfaceMat;
    if (mode === 'xray') return this.xrayMat;

    const std = orig as THREE.MeshStandardMaterial;
    if (mode === 'unlit') {
      const key = `unlit:${orig.uuid}`;
      let mat = this.derivedCache.get(key);
      if (!mat) {
        mat = new THREE.MeshBasicMaterial({
          map: std.map ?? null,
          color: std.map ? 0xffffff : (std.color ? std.color.clone() : new THREE.Color(0xcfd4de)),
          side: std.side,
        });
        this.derivedCache.set(key, mat);
      }
      return mat;
    }

    if (mode === 'clay') {
      if (!this.state.normalMapInSolid || !std.normalMap) {
        return this.clayBaseMat;
      }
      const key = `clay_n:${orig.uuid}`;
      let mat = this.derivedCache.get(key);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: 0xd5d8df,
          roughness: 0.68,
          metalness: 0.04,
          normalMap: std.normalMap,
          normalScale: std.normalScale ? std.normalScale.clone() : new THREE.Vector2(1, 1),
          side: std.side,
        });
        this.derivedCache.set(key, mat);
      }
      return mat;
    }

    if (mode === 'matcap') {
      if (!std.normalMap) return this.matcapBaseMat;
      const key = `matcap_n:${orig.uuid}`;
      let mat = this.derivedCache.get(key);
      if (!mat) {
        mat = new THREE.MeshMatcapMaterial({
          matcap: this.matcapTex,
          normalMap: std.normalMap,
          normalScale: std.normalScale ? std.normalScale.clone() : new THREE.Vector2(1, 1),
          side: std.side,
        });
        this.derivedCache.set(key, mat);
      }
      return mat;
    }

    return orig;
  }

  public applyToModel(root: THREE.Object3D): void {
    this.wireMat.opacity = this.state.wireframeAlpha;
    this.wireMat.color.setHex(
      this.state.renderMode === 'clay' || this.state.renderMode === 'matcap' ? 0x161924 : 0xa58af8
    );

    const showOverlay = this.state.wireframe && !this.state.wireframeOnly;

    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__raylensOverlay) return;

      const orig = this.originalMaterials.get(mesh);
      if (!orig) return;

      if (Array.isArray(orig)) {
        mesh.material = orig.map((m) => this.resolveMaterial(m));
      } else {
        mesh.material = this.resolveMaterial(orig);
      }

      // Manage wireframe overlay child
      let overlay = this.wireframeOverlays.get(mesh);
      if (showOverlay) {
        if (!overlay) {
          overlay = (mesh as THREE.SkinnedMesh).isSkinnedMesh
            ? new THREE.SkinnedMesh(mesh.geometry, this.wireMat)
            : new THREE.Mesh(mesh.geometry, this.wireMat);
          if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
            (overlay as THREE.SkinnedMesh).bind((mesh as THREE.SkinnedMesh).skeleton, (mesh as THREE.SkinnedMesh).bindMatrix);
          }
          overlay.userData.__raylensOverlay = true;
          overlay.raycast = () => {};
          overlay.renderOrder = 2;
          mesh.add(overlay);
          this.wireframeOverlays.set(mesh, overlay);
        }
        overlay.visible = mesh.visible;
      } else if (overlay) {
        overlay.visible = false;
      }
    });
  }

  private clearOverlays(): void {
    for (const overlay of this.wireframeOverlays.values()) {
      overlay.removeFromParent();
    }
    this.wireframeOverlays.clear();
  }

  public dispose(): void {
    this.clearOverlays();
    this.derivedCache.forEach((m) => m.dispose());
    this.derivedCache.clear();
    this.matcapTex.dispose();
    this.uvCheckerTex.dispose();
    this.clayBaseMat.dispose();
    this.matcapBaseMat.dispose();
    this.uvCheckerMat.dispose();
    this.backfaceMat.dispose();
    this.xrayMat.dispose();
    this.wireMat.dispose();
  }
}
