import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  AssetManifest,
  CameraPosePassport,
  CameraPresetName,
  PinRecord,
  ResolvedMaterialBinding,
  TextureQualityTier,
  ViewControlPayload,
} from '@raylens/shared';
import type { McpAppBridge } from '../app/McpAppBridge.js';
import { AnimationRig, type AnimationStateSnapshot } from './AnimationRig.js';
import { BvhPicker, type SurfacePickHit } from './BvhPicker.js';
import { ExplodeController, type OutlinerPartItem } from './ExplodeController.js';
import { LightingRig, type LightingSettings } from './LightingRig.js';
import { LiveSyncEffect } from './LiveSyncEffect.js';
import {
  decodeUnityMaskMap,
  ModelLoader,
  type InspectorTextureEntry,
  type LoadedModelBundle,
} from './ModelLoader.js';
import { ShaderModes, type DisplayState } from './ShaderModes.js';

export interface SceneStatsSnapshot {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  bones: number;
  widthM: number;
  heightM: number;
  depthM: number;
}

export interface ProjectedPinMarker {
  id: string;
  number: number;
  status: PinRecord['status'];
  x: number;
  y: number;
  visible: boolean;
}

const CAMERA_PRESET_ANGLES: Record<CameraPresetName, [number, number]> = {
  front: [0, 12],
  fr34: [40, 22],
  right: [90, 12],
  rr34: [135, 22],
  back: [180, 12],
  rl34: [-135, 22],
  left: [-90, 12],
  fl34: [-40, 22],
  top: [0, 84],
  bottom: [0, -82],
  hero26: [28, 20],
  reset: [32, 22],
};

function createHumanScaleSilhouette(): THREE.Group {
  const g = new THREE.Group();
  g.name = '__RayLens_Scale170m';
  const mat = new THREE.MeshStandardMaterial({
    color: 0x8b95ad,
    transparent: true,
    opacity: 0.42,
    roughness: 0.8,
    metalness: 0.1,
    depthWrite: false,
  });

  // 1.70 m stylized standing human figure (legs + torso + arms + head)
  const addPart = (geom: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(geom, mat);
    m.position.set(x, y, z);
    m.raycast = () => {};
    g.add(m);
  };
  addPart(new THREE.CylinderGeometry(0.065, 0.055, 0.78, 12), -0.1, 0.39, 0);  // left leg
  addPart(new THREE.CylinderGeometry(0.065, 0.055, 0.78, 12), 0.1, 0.39, 0);   // right leg
  addPart(new THREE.CylinderGeometry(0.18, 0.14, 0.56, 16), 0, 1.06, 0);       // torso
  addPart(new THREE.CylinderGeometry(0.048, 0.042, 0.56, 10), -0.24, 1.04, 0); // left arm
  addPart(new THREE.CylinderGeometry(0.048, 0.042, 0.56, 10), 0.24, 1.04, 0);  // right arm
  addPart(new THREE.CylinderGeometry(0.05, 0.055, 0.08, 10), 0, 1.38, 0);      // neck
  addPart(new THREE.SphereGeometry(0.115, 16, 14), 0, 1.56, 0);                // head (top ~1.675-1.70m)

  // Thin 1.70m ruler bar beside the figure
  const lineGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-0.38, 0, 0),
    new THREE.Vector3(-0.38, 1.7, 0),
    new THREE.Vector3(-0.43, 1.7, 0),
    new THREE.Vector3(-0.33, 1.7, 0),
    new THREE.Vector3(-0.43, 0, 0),
    new THREE.Vector3(-0.33, 0, 0),
  ]);
  const line = new THREE.LineSegments(
    lineGeom,
    new THREE.LineBasicMaterial({ color: 0xa58af8, transparent: true, opacity: 0.75 })
  );
  line.raycast = () => {};
  g.add(line);

  g.visible = false;
  return g;
}

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly controls: OrbitControls;
  public readonly lighting: LightingRig;
  public readonly loader = new ModelLoader();
  public readonly shaders = new ShaderModes();
  public readonly picker: BvhPicker;
  public readonly explode: ExplodeController;
  public readonly animRig: AnimationRig;
  public readonly liveSync: LiveSyncEffect;

  private container: HTMLElement;
  private bundle: LoadedModelBundle | null = null;
  private gridHelper: THREE.GridHelper | null = null;
  private boundsHelper: THREE.Box3Helper | null = null;
  private scaleSilhouette: THREE.Group;

  private showGrid = true;
  private showBounds = false;
  private showScaleRef = false;

  // On-demand render & smooth fly-to loop (sleeps at 0 FPS when idle, strictly <= 1 RAF)
  private rafId = 0;
  private inTick = false;
  private dirty = true;
  private lastTickMs = 0;
  public renderCount = 0;
  private flyAnim: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
    startMs: number;
    durationMs: number;
  } | null = null;

  private resizeObserver: ResizeObserver;
  private onFrameCallback?: (animState: AnimationStateSnapshot) => void;
  private lastAnimEmitMs = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    this.scene = new THREE.Scene();

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.01, 600);
    this.camera.position.set(2.2, 1.6, 2.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.domElement.className = 'rl-webgl';
    container.appendChild(this.renderer.domElement);

    this.shaders.setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.14;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 1.1;
    this.controls.panSpeed = 0.9;
    this.controls.addEventListener('change', () => this.markDirty());

    this.lighting = new LightingRig(this.scene, this.renderer);
    this.picker = new BvhPicker(this.scene);
    this.explode = new ExplodeController(this.scene);
    this.animRig = new AnimationRig(this.scene);
    this.liveSync = new LiveSyncEffect(this.scene);

    this.scaleSilhouette = createHumanScaleSilhouette();
    this.scene.add(this.scaleSilhouette);

    this.rebuildGrid(2.0);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.markDirty();
  }

  public setOnFrame(cb: (anim: AnimationStateSnapshot) => void): void {
    this.onFrameCallback = cb;
  }

  public getBundle(): LoadedModelBundle | null {
    return this.bundle;
  }

  public markDirty(): void {
    this.dirty = true;
    if (!this.rafId && !this.inTick) {
      this.lastTickMs = performance.now();
      this.rafId = requestAnimationFrame((now) => this.tick(now));
    }
  }

  /** Marks both shadow map and viewport dirty (call when lights, explode, animation, or mesh visibility changes) */
  public markShadowDirty(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.markDirty();
  }

  private tick(now: number): void {
    this.rafId = 0;
    this.inTick = true;
    try {
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTickMs) / 1000));
      this.lastTickMs = now;

      let keepRunning = false;

      if (this.flyAnim) {
        const t = Math.min(1, (now - this.flyAnim.startMs) / this.flyAnim.durationMs);
        const ease = 1 - Math.pow(1 - t, 3);
        this.camera.position.lerpVectors(this.flyAnim.startPos, this.flyAnim.endPos, ease);
        this.controls.target.lerpVectors(this.flyAnim.startTarget, this.flyAnim.endTarget, ease);
        if (t >= 1) {
          this.flyAnim = null;
        } else {
          keepRunning = true;
        }
        this.dirty = true;
      }

      // controls.update() may fire 'change' synchronously -> markDirty() is guarded by inTick!
      const dampingChanged = this.controls.update();
      if (dampingChanged) {
        keepRunning = true;
        this.dirty = true;
      }

      if (this.animRig.isAnimating()) {
        this.animRig.update(dt);
        this.renderer.shadowMap.needsUpdate = true;
        keepRunning = true;
        this.dirty = true;
        if (now - this.lastAnimEmitMs > 120) {
          this.lastAnimEmitMs = now;
          this.onFrameCallback?.(this.animRig.getState());
        }
      }

      if (this.liveSync.isActive()) {
        const stillActive = this.liveSync.update(now);
        this.dirty = true;
        if (stillActive) keepRunning = true;
      }

      if (this.dirty) {
        this.dirty = false;
        this.renderer.render(this.scene, this.camera);
        this.renderCount += 1;
      }

      if ((keepRunning || this.dirty) && !this.rafId) {
        this.rafId = requestAnimationFrame((nextNow) => this.tick(nextNow));
      }
    } finally {
      this.inTick = false;
    }
  }

  public handleResize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.markDirty();
  }

  public mountBundle(
    bundle: LoadedModelBundle,
    options: { preserveCameraView?: boolean } = {}
  ): {
    stats: SceneStatsSnapshot;
    parts: OutlinerPartItem[];
    textures: InspectorTextureEntry[];
    anim: AnimationStateSnapshot;
  } {
    const savedPos = this.camera.position.clone();
    const savedTarget = this.controls.target.clone();
    const hadPrevious = Boolean(this.bundle);

    this.disposeCurrentModel();
    this.bundle = bundle;
    this.scene.add(bundle.root);

    this.shaders.bindModel(bundle.root);
    this.picker.bindModel(bundle, this.shaders);
    const parts = this.explode.bindModel(bundle.root, bundle.bounds);
    const anim = this.animRig.bindModel(bundle.root, bundle.animations);

    const size = new THREE.Vector3();
    bundle.bounds.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 0.2);

    this.lighting.fitToBounds(bundle.bounds);
    this.rebuildGrid(maxDim);
    this.rebuildBoundsHelper(bundle.bounds);
    this.positionScaleSilhouette(bundle.bounds);
    this.renderer.shadowMap.needsUpdate = true;

    // Clip planes scaled cleanly to model size (handles both 0.25m camera prop and 25m yacht!)
    this.camera.near = Math.max(0.002, maxDim * 0.002);
    this.camera.far = Math.max(120, maxDim * 80);
    this.camera.updateProjectionMatrix();

    if (options.preserveCameraView && hadPrevious) {
      this.camera.position.copy(savedPos);
      this.controls.target.copy(savedTarget);
      this.controls.update();
    } else {
      this.setCameraPreset('hero26', false);
    }

    this.markDirty();
    return {
      stats: {
        triangles: bundle.triangles,
        vertices: bundle.vertices,
        meshes: bundle.meshCount,
        materials: bundle.materialCount,
        bones: bundle.boneCount,
        widthM: Number(size.x.toFixed(3)),
        heightM: Number(size.y.toFixed(3)),
        depthM: Number(size.z.toFixed(3)),
      },
      parts,
      textures: bundle.inspectorTextures,
      anim,
    };
  }

  /** Hot-reload specific textures from disk without rebuilding geometry or touching the camera! */
  public async hotReloadTextures(
    manifest: AssetManifest,
    changedTextureIds: string[],
    bridge: McpAppBridge,
    tier: TextureQualityTier
  ): Promise<InspectorTextureEntry[]> {
    if (!this.bundle) return [];
    const maxSize = tier === '1k' ? 1024 : tier === '2k' ? 2048 : 0;

    // Immediately evict stale entries from ModelLoader's cross-reload cache so subsequent geometry reloads
    // NEVER revert to an outdated UV texture!
    this.loader.invalidateTextureCache(changedTextureIds);

    // Collect every unique original MeshStandardMaterial once (supports multi-material meshes & avoids N-fold dispose races!)
    const matByUuid = new Map<string, THREE.MeshStandardMaterial>();
    this.bundle.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__raylensOverlay || mesh.userData.__raylensCollider) return;
      for (const orig of this.shaders.getOriginalMaterials(mesh)) {
        if ((orig as THREE.MeshStandardMaterial).isMeshStandardMaterial && !matByUuid.has(orig.uuid)) {
          matByUuid.set(orig.uuid, orig as THREE.MeshStandardMaterial);
        }
      }
    });

    const buildPreservingTexture = (
      img: HTMLImageElement,
      srgb: boolean,
      flipY: boolean,
      prevTex: THREE.Texture | null | undefined
    ): THREE.Texture => {
      const tex = new THREE.Texture(img);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.flipY = flipY;
      tex.wrapS = prevTex?.wrapS ?? THREE.RepeatWrapping;
      tex.wrapT = prevTex?.wrapT ?? THREE.RepeatWrapping;
      if (prevTex) {
        tex.channel = prevTex.channel;
        tex.repeat.copy(prevTex.repeat);
        tex.offset.copy(prevTex.offset);
        tex.rotation = prevTex.rotation;
        tex.center.copy(prevTex.center);
      }
      tex.anisotropy = Math.max(4, prevTex?.anisotropy ?? 4);
      tex.needsUpdate = true;
      return tex;
    };

    for (const texId of changedTextureIds) {
      const texAsset = manifest.textures.find((t) => t.id === texId);
      if (!texAsset) continue;
      try {
        const fetched = await bridge.fetchTextureBlobUrl(manifest.assetId, texId, {
          kind: 'texture',
          maxSize,
          absPath: manifest.absPath,
        });
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = fetched.blobUrl;
        });

        let unpackedForInspector: Awaited<ReturnType<typeof decodeUnityMaskMap>> | null = null;

        for (const [matUuid, meta] of this.bundle.materialMeta.entries()) {
          if (!meta.binding) continue;
          const boundSlot = Object.entries(meta.binding.textures).find(([, id]) => id === texId)?.[0];
          if (!boundSlot) continue;

          const std = matByUuid.get(matUuid);
          if (!std) continue;
          const targetFlipY = meta.textureFlipY ?? this.bundle.defaultFlipY;

          if (boundSlot === 'maskMap') {
            const unpacked = await decodeUnityMaskMap(fetched.blobUrl, targetFlipY);
            unpackedForInspector = unpacked;
            std.metalnessMap?.dispose();
            std.roughnessMap?.dispose();
            std.aoMap?.dispose();
            std.metalnessMap = unpacked.metalnessTex;
            std.roughnessMap = unpacked.roughnessTex;
            std.aoMap = unpacked.aoTex;
            std.metalness = 1.0;
            std.roughness = 1.0;
            std.aoMapIntensity = 0.85;
            std.needsUpdate = true;
          } else if (boundSlot === 'orm') {
            const prev = std.roughnessMap ?? std.metalnessMap ?? std.aoMap;
            const ormTex = buildPreservingTexture(img, false, targetFlipY, prev);
            const oldSet = new Set([std.aoMap, std.roughnessMap, std.metalnessMap].filter(Boolean));
            oldSet.forEach((t) => t?.dispose());
            std.aoMap = ormTex;
            std.roughnessMap = ormTex;
            std.metalnessMap = ormTex;
            std.metalness = 1.0;
            std.roughness = 1.0;
            std.needsUpdate = true;
          } else if (boundSlot === 'baseColor') {
            const newTex = buildPreservingTexture(img, true, targetFlipY, std.map);
            std.map?.dispose();
            std.map = newTex;
            std.color.setHex(0xffffff);
            meta.baseColorSize = {
              x: fetched.originalWidth || fetched.width,
              y: fetched.originalHeight || fetched.height,
            };
            std.needsUpdate = true;
          } else if (boundSlot === 'normal') {
            const newTex = buildPreservingTexture(img, false, targetFlipY, std.normalMap);
            std.normalMap?.dispose();
            std.normalMap = newTex;
            std.needsUpdate = true;
          } else if (boundSlot === 'emission') {
            const newTex = buildPreservingTexture(img, true, targetFlipY, std.emissiveMap);
            std.emissiveMap?.dispose();
            std.emissiveMap = newTex;
            std.emissive.setHex(0xffffff);
            if (std.emissiveIntensity <= 0) {
              std.emissiveIntensity =
                meta.binding.emissionStrength && meta.binding.emissionStrength > 0
                  ? meta.binding.emissionStrength
                  : 1.35;
            }
            std.needsUpdate = true;
          } else if (boundSlot === 'metallic') {
            const newTex = buildPreservingTexture(img, false, targetFlipY, std.metalnessMap);
            std.metalnessMap?.dispose();
            std.metalnessMap = newTex;
            std.metalness = 1.0;
            std.needsUpdate = true;
          } else if (boundSlot === 'roughness') {
            const newTex = buildPreservingTexture(img, false, targetFlipY, std.roughnessMap);
            std.roughnessMap?.dispose();
            std.roughnessMap = newTex;
            std.roughness = 1.0;
            std.needsUpdate = true;
          } else if (boundSlot === 'ao') {
            const newTex = buildPreservingTexture(img, false, targetFlipY, std.aoMap);
            std.aoMap?.dispose();
            std.aoMap = newTex;
            std.needsUpdate = true;
          }
        }

        // Update inspector preview URLs & dimensions (including unpacked Unity MaskMap channels & embedded GLB slots!)
        const updatedSlotsForMat = new Set<string>();
        for (const [matUuid, meta] of this.bundle.materialMeta.entries()) {
          const slot = meta.binding
            ? Object.entries(meta.binding.textures).find(([, id]) => id === texId)?.[0]
            : undefined;
          const m = matByUuid.get(matUuid);
          if (slot && m) updatedSlotsForMat.add(`${m.name}:${slot}`);
        }
        for (const entry of this.bundle.inspectorTextures) {
          if (
            entry.id === texId ||
            (entry.source === 'embedded' && updatedSlotsForMat.has(`${entry.materialName}:${entry.slot}`))
          ) {
            entry.previewUrl = fetched.blobUrl;
            entry.width = fetched.width;
            entry.height = fetched.height;
            entry.originalWidth = fetched.originalWidth || fetched.width;
            entry.originalHeight = fetched.originalHeight || fetched.height;
          } else if (unpackedForInspector && entry.id === `${texId}__metallic`) {
            entry.previewUrl = unpackedForInspector.metallicPreviewUrl;
          } else if (unpackedForInspector && entry.id === `${texId}__ao`) {
            entry.previewUrl = unpackedForInspector.aoPreviewUrl;
          } else if (unpackedForInspector && entry.id === `${texId}__smoothness`) {
            entry.previewUrl = unpackedForInspector.smoothnessPreviewUrl;
          }
        }
      } catch {
        // continue
      }
    }

    if (this.bundle) {
      // Clear derived materials (Unlit, Clay+Normal, Matcap+Normal, Solo Channels) so they rebind fresh textures!
      this.shaders.invalidateDerivedCache();
      this.shaders.applyToModel(this.bundle.root);
      this.triggerLiveSyncEffect('texture');
    }
    this.markDirty();
    return this.bundle ? [...this.bundle.inspectorTextures] : [];
  }

  private rebuildGrid(maxDim: number): void {
    if (this.gridHelper) {
      this.gridHelper.removeFromParent();
      this.gridHelper.geometry.dispose();
      (this.gridHelper.material as THREE.Material | THREE.Material[]);
    }
    // Adaptive metric step: 0.1m for tiny props (<0.6m), 0.5m for medium, 1m for ships/vehicles
    const step = maxDim < 0.6 ? 0.1 : maxDim < 3 ? 0.5 : 1.0;
    const halfCells = Math.max(8, Math.min(30, Math.ceil((maxDim * 2.4) / step)));
    const totalSize = halfCells * 2 * step;
    this.gridHelper = new THREE.GridHelper(totalSize, halfCells * 2, 0x6c7293, 0x2a2d3d);
    this.gridHelper.name = '__RayLens_Grid';
    this.gridHelper.position.y = -0.002;
    this.gridHelper.visible = this.showGrid;
    this.gridHelper.raycast = () => {};
    this.scene.add(this.gridHelper);
  }

  private rebuildBoundsHelper(bounds: THREE.Box3): void {
    if (this.boundsHelper) {
      this.boundsHelper.removeFromParent();
      this.boundsHelper.dispose();
      this.boundsHelper = null;
    }
    if (bounds.isEmpty()) return;
    this.boundsHelper = new THREE.Box3Helper(bounds, new THREE.Color(0xa58af8));
    this.boundsHelper.name = '__RayLens_BoundsHelper';
    this.boundsHelper.visible = this.showBounds;
    this.boundsHelper.raycast = () => {};
    this.scene.add(this.boundsHelper);
  }

  private positionScaleSilhouette(bounds: THREE.Box3): void {
    if (bounds.isEmpty()) {
      this.scaleSilhouette.position.set(1.2, 0, 0);
      return;
    }
    const size = new THREE.Vector3();
    bounds.getSize(size);
    const offsetX = size.x * 0.5 + 0.55;
    this.scaleSilhouette.position.set(offsetX, bounds.min.y, 0);
  }

  public setHelpers(opts: { showGrid?: boolean; showBounds?: boolean; showScaleRef?: boolean }): void {
    if (opts.showGrid !== undefined) {
      this.showGrid = opts.showGrid;
      if (this.gridHelper) this.gridHelper.visible = this.showGrid;
    }
    if (opts.showBounds !== undefined) {
      this.showBounds = opts.showBounds;
      if (this.boundsHelper) this.boundsHelper.visible = this.showBounds;
    }
    if (opts.showScaleRef !== undefined) {
      this.showScaleRef = opts.showScaleRef;
      this.scaleSilhouette.visible = this.showScaleRef;
    }
    this.markDirty();
  }

  public getHelpersState() {
    return {
      showGrid: this.showGrid,
      showBounds: this.showBounds,
      showScaleRef: this.showScaleRef,
    };
  }

  public setCameraPreset(preset: CameraPresetName, animate = true): void {
    const [azDeg, elDeg] = CAMERA_PRESET_ANGLES[preset] ?? CAMERA_PRESET_ANGLES.hero26;
    const center = new THREE.Vector3(0, 0.5, 0);
    let radius = 1.2;

    if (this.bundle && !this.bundle.bounds.isEmpty()) {
      const box = this.bundle.bounds;
      box.getCenter(center);
      const sphere = new THREE.Sphere();
      box.getBoundingSphere(sphere);
      radius = Math.max(sphere.radius, 0.15);
    }

    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const dist = (radius / Math.sin(fovRad / 2)) * 1.18;
    const az = THREE.MathUtils.degToRad(azDeg);
    const el = THREE.MathUtils.degToRad(elDeg);
    const cosEl = Math.cos(el);

    const endPos = new THREE.Vector3(
      center.x + Math.sin(az) * cosEl * dist,
      center.y + Math.sin(el) * dist,
      center.z + Math.cos(az) * cosEl * dist
    );

    if (animate) {
      this.flyTo(endPos, center, 280);
    } else {
      this.flyAnim = null;
      this.camera.position.copy(endPos);
      this.controls.target.copy(center);
      this.controls.update();
      this.markDirty();
    }
  }

  public flyTo(position: THREE.Vector3, target: THREE.Vector3, durationMs = 320): void {
    this.flyAnim = {
      startPos: this.camera.position.clone(),
      endPos: position.clone(),
      startTarget: this.controls.target.clone(),
      endTarget: target.clone(),
      startMs: performance.now(),
      durationMs,
    };
    this.markDirty();
  }

  public applyCameraPose(pose: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov?: number }, animate = false): void {
    if (pose.fov && pose.fov > 5 && pose.fov < 140) {
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
    }
    const pos = new THREE.Vector3(pose.position.x, pose.position.y, pose.position.z);
    const tgt = new THREE.Vector3(pose.target.x, pose.target.y, pose.target.z);
    if (animate) {
      this.flyTo(pos, tgt, 300);
    } else {
      this.flyAnim = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(tgt);
      this.controls.update();
      this.markDirty();
    }
  }

  public getCameraPosePassport(): CameraPosePassport {
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    const w = this.renderer.domElement.width;
    const h = this.renderer.domElement.height;
    return {
      valid: true,
      cameraName: 'RayLensCamera',
      position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      target: { x: this.controls.target.x, y: this.controls.target.y, z: this.controls.target.z },
      rotationEuler: {
        x: THREE.MathUtils.radToDeg(euler.x),
        y: THREE.MathUtils.radToDeg(euler.y),
        z: THREE.MathUtils.radToDeg(euler.z),
      },
      forward: { x: forward.x, y: forward.y, z: forward.z },
      fieldOfView: this.camera.fov,
      orthographic: false,
      orthographicSize: 5,
      nearClip: this.camera.near,
      farClip: this.camera.far,
      aspect: this.camera.aspect,
      captureWidth: w,
      captureHeight: h,
    };
  }

  public projectPinsToScreen(pins: PinRecord[]): ProjectedPinMarker[] {
    this.camera.updateMatrixWorld();
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const vec = new THREE.Vector3();
    return pins
      .filter((p) => p.hasWorldHit)
      .map((p) => {
        vec.set(p.worldHitPoint.x, p.worldHitPoint.y, p.worldHitPoint.z).project(this.camera);
        const visible = vec.z >= -1 && vec.z <= 1;
        return {
          id: p.id,
          number: p.number,
          status: p.status,
          x: (vec.x * 0.5 + 0.5) * w,
          y: (-vec.y * 0.5 + 0.5) * h,
          visible,
        };
      });
  }

  public pickAtClientCoords(clientX: number, clientY: number): SurfacePickHit | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    return this.picker.pickAtNdc(ndcX, ndcY, this.camera);
  }

  /** Renders a crisp synchronous PNG snapshot from the WebGL canvas (optionally hiding brush) */
  public captureCanvasPngBase64(options: { width?: number; height?: number; hideHelpers?: boolean } = {}): string {
    const prevBrush = this.picker.brushGroup.visible;
    if (options.hideHelpers !== false) {
      this.picker.brushGroup.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
    const dataUrl = this.renderer.domElement.toDataURL('image/png');
    this.picker.brushGroup.visible = prevBrush;
    this.markDirty();
    return dataUrl.replace(/^data:image\/png;base64,/, '');
  }

  public applyControlPayload(
    payload: ViewControlPayload,
    pins: PinRecord[]
  ): {
    display?: DisplayState;
    lighting?: LightingSettings;
    explode?: number;
    parts?: OutlinerPartItem[];
    anim?: AnimationStateSnapshot;
  } {
    const out: {
      display?: DisplayState;
      lighting?: LightingSettings;
      explode?: number;
      parts?: OutlinerPartItem[];
      anim?: AnimationStateSnapshot;
    } = {};

    if (
      payload.renderMode !== undefined ||
      payload.channel !== undefined ||
      payload.normalMapInSolid !== undefined ||
      payload.wireframe !== undefined ||
      payload.wireframeOnly !== undefined ||
      payload.wireframeAlpha !== undefined
    ) {
      this.shaders.update(
        {
          ...(payload.renderMode !== undefined ? { renderMode: payload.renderMode } : {}),
          ...(payload.channel !== undefined ? { channel: payload.channel } : {}),
          ...(payload.normalMapInSolid !== undefined ? { normalMapInSolid: payload.normalMapInSolid } : {}),
          ...(payload.wireframe !== undefined ? { wireframe: payload.wireframe } : {}),
          ...(payload.wireframeOnly !== undefined ? { wireframeOnly: payload.wireframeOnly } : {}),
          ...(payload.wireframeAlpha !== undefined ? { wireframeAlpha: payload.wireframeAlpha } : {}),
        },
        this.bundle?.root ?? null
      );
      out.display = this.shaders.getState();
    }

    if (
      payload.lightPreset !== undefined ||
      payload.sunAzimuth !== undefined ||
      payload.sunElevation !== undefined ||
      payload.lightIntensity !== undefined ||
      payload.exposure !== undefined ||
      payload.shadows !== undefined ||
      payload.background !== undefined
    ) {
      this.lighting.update({
        ...(payload.lightPreset !== undefined ? { preset: payload.lightPreset } : {}),
        ...(payload.sunAzimuth !== undefined ? { sunAzimuth: payload.sunAzimuth } : {}),
        ...(payload.sunElevation !== undefined ? { sunElevation: payload.sunElevation } : {}),
        ...(payload.lightIntensity !== undefined ? { intensity: payload.lightIntensity } : {}),
        ...(payload.exposure !== undefined ? { exposure: payload.exposure } : {}),
        ...(payload.shadows !== undefined ? { shadows: payload.shadows } : {}),
        ...(payload.background !== undefined ? { background: payload.background } : {}),
      });
      out.lighting = this.lighting.getSettings();
    }

    if (payload.explode !== undefined) {
      this.explode.setExplode(payload.explode);
      out.explode = this.explode.getExplode();
    }
    if (payload.isolatePart !== undefined) {
      out.parts = this.explode.setSolo(payload.isolatePart);
    }

    if (payload.clipName !== undefined) {
      this.animRig.selectClip(payload.clipName, payload.playing ?? false);
      out.anim = this.animRig.getState();
    }
    if (payload.playing !== undefined) {
      this.animRig.setPlaying(payload.playing);
      out.anim = this.animRig.getState();
    }
    if (payload.clipTime !== undefined) {
      this.animRig.seek(payload.clipTime);
      out.anim = this.animRig.getState();
    }
    if (payload.skeleton !== undefined) {
      this.animRig.setSkeletonVisible(payload.skeleton);
      out.anim = this.animRig.getState();
    }

    if (
      payload.showGrid !== undefined ||
      payload.showBounds !== undefined ||
      payload.showScaleRef !== undefined
    ) {
      this.setHelpers({
        showGrid: payload.showGrid,
        showBounds: payload.showBounds,
        showScaleRef: payload.showScaleRef,
      });
    }

    if (payload.focusPinId) {
      const pin = pins.find((p) => p.id.toLowerCase() === payload.focusPinId!.toLowerCase());
      if (pin?.camera?.valid) {
        this.applyCameraPose(
          { position: pin.camera.position, target: pin.camera.target, fov: pin.camera.fieldOfView },
          true
        );
      }
    } else if (payload.camera) {
      this.applyCameraPose(payload.camera, true);
    } else if (payload.cameraPreset) {
      this.setCameraPreset(payload.cameraPreset, true);
    }

    this.markShadowDirty();
    return out;
  }

  /** Triggers the Meshy-style holographic scan-wave sweep on live geometry or texture updates */
  public triggerLiveSyncEffect(kind: 'geometry' | 'texture' = 'geometry'): void {
    if (!this.bundle) return;
    const accent =
      typeof document !== 'undefined'
        ? getComputedStyle(document.documentElement).getPropertyValue('--rl-accent').trim()
        : '#669df6';
    if (this.liveSync.trigger(this.bundle.root, this.bundle.bounds, kind, accent)) {
      this.markDirty();
    }
  }

  /** Manually bind a resolved material texture set onto the loaded model from the Maps inspector */
  public async applyManualMaterialBinding(
    binding: ResolvedMaterialBinding,
    manifest: AssetManifest,
    bridge: McpAppBridge,
    tier: TextureQualityTier
  ): Promise<InspectorTextureEntry[]> {
    if (!this.bundle) return [];
    await this.loader.applyBindingToBundle(this.bundle, binding, manifest, bridge, tier);
    this.shaders.bindModel(this.bundle.root);
    this.triggerLiveSyncEffect('texture');
    this.markShadowDirty();
    return [...this.bundle.inspectorTextures];
  }

  private disposeCurrentModel(): void {
    if (!this.bundle) return;
    this.liveSync.clear();
    this.animRig.dispose();
    this.explode.dispose();
    this.bundle.root.removeFromParent();
    this.bundle.root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const g = mesh.geometry as THREE.BufferGeometry & { disposeBoundsTree?: () => void };
        try {
          g.disposeBoundsTree?.();
        } catch {
          // ignore
        }
        g.dispose();
      }
    });
    this.bundle = null;
  }

  public dispose(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.disposeCurrentModel();
    this.loader.releaseBlobUrls();
    this.shaders.dispose();
    this.liveSync.dispose();
    this.picker.dispose();
    this.lighting.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
