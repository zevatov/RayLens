import * as THREE from 'three';

const SCAN_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SCAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uProgress;
  uniform float uMinCoord;
  uniform float uMaxCoord;
  uniform float uMode; // 0.0 = vertical geometry wave, 1.0 = diagonal texture shimmer
  uniform vec3 uColor;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    float span = max(0.001, uMaxCoord - uMinCoord);
    float rawCoord = uMode < 0.5 ? vWorldPos.y : (vWorldPos.x * 0.65 + vWorldPos.y * 0.75);
    float normCoord = (rawCoord - uMinCoord) / span;

    // Sweep band from -0.2 to 1.2 so entry and exit feel silky smooth
    float head = mix(-0.22, 1.24, uProgress);
    float dist = normCoord - head;

    // Sharp leading scanline + soft trailing holographic glow
    float leading = exp(-abs(dist) * 26.0);
    float trail = dist < 0.0 ? exp(dist * 7.5) * 0.42 : 0.0;

    // Subtle Fresnel rim highlight so the entire updated silhouette pulses gently
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float fresnel = pow(1.0 - clamp(abs(dot(normalize(vWorldNormal), viewDir)), 0.0, 1.0), 2.4);
    float envelope = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);

    float intensity = (leading * 0.85 + trail * 0.65 + fresnel * 0.42) * envelope;
    if (intensity < 0.008) discard;

    vec3 finalCol = mix(uColor, vec3(1.0), leading * 0.55);
    gl_FragColor = vec4(finalCol * intensity, clamp(intensity * 0.78, 0.0, 0.82));
  }
`;

/**
 * Meshy 3D IDE-style GPU live-sync holographic scan-wave overlay.
 * Runs for ~550-650ms on geometry/texture live reloads, then cleanly disposes
 * all overlay resources so SceneManager immediately returns to 0 FPS idle.
 */
export class LiveSyncEffect {
  private readonly scene: THREE.Scene;
  private overlayGroup: THREE.Group | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private startMs = 0;
  private durationMs = 640;
  private active = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public isActive(): boolean {
    return this.active;
  }

  public trigger(
    modelRoot: THREE.Object3D | null,
    bounds: THREE.Box3 | null,
    kind: 'geometry' | 'texture' = 'geometry',
    accentCssColor?: string
  ): boolean {
    this.clear();
    if (!modelRoot || !bounds || bounds.isEmpty()) return false;

    // Respect OS or Obsidian Prism reduced-motion preference
    if (typeof window !== 'undefined') {
      const reducedAttr = document.documentElement.getAttribute('data-motion') === 'reduced';
      const reducedOs = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reducedAttr || reducedOs) return false;
    }

    const color = new THREE.Color('#669df6');
    if (accentCssColor) {
      try {
        color.set(accentCssColor.trim());
      } catch {
        // fallback to default blue
      }
    }

    const isTex = kind === 'texture';
    const minCoord = isTex
      ? bounds.min.x * 0.65 + bounds.min.y * 0.75
      : bounds.min.y;
    const maxCoord = isTex
      ? bounds.max.x * 0.65 + bounds.max.y * 0.75
      : bounds.max.y;

    this.material = new THREE.ShaderMaterial({
      vertexShader: SCAN_VERTEX_SHADER,
      fragmentShader: SCAN_FRAGMENT_SHADER,
      uniforms: {
        uProgress: { value: 0 },
        uMinCoord: { value: minCoord },
        uMaxCoord: { value: maxCoord },
        uMode: { value: isTex ? 1.0 : 0.0 },
        uColor: { value: color },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const grp = new THREE.Group();
    grp.name = '__RayLens_LiveSyncOverlay';

    modelRoot.updateMatrixWorld(true);
    let meshCount = 0;
    modelRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!mesh.visible || mesh.userData.__raylensOverlay || !mesh.geometry) return;
      // Cap overlay draw calls for ultra-complex scenes
      if (meshCount >= 96) return;
      meshCount += 1;

      const clone = new THREE.Mesh(mesh.geometry, this.material!);
      clone.matrixAutoUpdate = false;
      clone.matrix.copy(mesh.matrixWorld);
      clone.matrixWorld.copy(mesh.matrixWorld);
      clone.renderOrder = 25;
      clone.raycast = () => {};
      clone.userData.__raylensOverlay = true;
      grp.add(clone);
    });

    if (meshCount === 0) {
      this.material.dispose();
      this.material = null;
      return false;
    }

    this.overlayGroup = grp;
    this.scene.add(grp);
    this.startMs = performance.now();
    this.durationMs = isTex ? 520 : 650;
    this.active = true;
    return true;
  }

  /** Returns true while the animation is still active and needs another frame. */
  public update(nowMs: number): boolean {
    if (!this.active || !this.material) return false;
    const raw = (nowMs - this.startMs) / this.durationMs;
    if (raw >= 1) {
      this.clear();
      return false;
    }
    // Smooth cubic ease-in-out sweep
    const t = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
    this.material.uniforms.uProgress.value = t;
    return true;
  }

  public clear(): void {
    this.active = false;
    if (this.overlayGroup) {
      this.overlayGroup.removeFromParent();
      this.overlayGroup = null;
    }
    if (this.material) {
      this.material.dispose();
      this.material = null;
    }
  }

  public dispose(): void {
    this.clear();
  }
}
