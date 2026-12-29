import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type {
  AssetManifest,
  ModelFormat,
  ResolvedMaterialBinding,
  ResolvedTextureAsset,
  TextureQualityTier,
  TextureSlotKind,
} from '@raylens/shared';
import type { McpAppBridge } from '../app/McpAppBridge.js';
import { buildOpticalCalibrationMk2Bundle } from './DemoAssetBuilder.js';

export interface InspectorTextureEntry {
  id: string;
  slot: TextureSlotKind | 'mask_metallic' | 'mask_ao' | 'mask_smoothness' | 'mask_roughness';
  label: string;
  materialName: string;
  materialKey?: string;
  isBound?: boolean;
  previewUrl: string;
  absPath: string;
  relPath: string;
  format: string;
  byteSize: number;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  packedFrom?: string;
  source: 'unity_mat' | 'folder_heuristic' | 'project_index' | 'embedded';
  flipY: boolean;
}

export function isColliderMeshName(name: string): boolean {
  if (!name) return false;
  const clean = name.replace(/\.\d{3}$/, '').replace(/_\d+$/, '');
  return (
    /(?:^|[_\-\s.])(?:col|collider|collision|colonly|convcol|convcolonly|collisionmesh)$/i.test(clean) ||
    /^(?:ucx|ubx|usp|ucp|col|collider)[_\-\s.]/i.test(clean)
  );
}

function isColliderObject(mesh: THREE.Mesh): boolean {
  return (
    isColliderMeshName(mesh.name || '') ||
    Boolean(mesh.parent?.name && isColliderMeshName(mesh.parent.name))
  );
}

export interface LoadedModelBundle {
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  inspectorTextures: InspectorTextureEntry[];
  warnings: string[];
  /** Authoritative texture flipY convention for the loaded 3D format (false for glTF/GLB, true for FBX/OBJ/STL) */
  defaultFlipY: boolean;
  /** Lookup from Three.js Material UUID -> resolved server material + original texture sizes */
  materialMeta: Map<
    string,
    {
      binding?: ResolvedMaterialBinding;
      baseColorTex?: ResolvedTextureAsset;
      slotPaths: Record<string, string>;
      baseColorSize: { x: number; y: number };
      textureFlipY: boolean;
    }
  >;
  bounds: THREE.Box3;
  normalizationOffset: THREE.Vector3;
  triangles: number;
  vertices: number;
  meshCount: number;
  colliderCount: number;
  materialCount: number;
  boneCount: number;
}

interface UnpackedMaskMap {
  metalnessTex: THREE.CanvasTexture;
  roughnessTex: THREE.CanvasTexture;
  aoTex: THREE.CanvasTexture;
  metallicPreviewUrl: string;
  aoPreviewUrl: string;
  smoothnessPreviewUrl: string;
  roughnessPreviewUrl: string;
  width: number;
  height: number;
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = url;
  });
}

function makeChannelCanvas(
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  extract: (r: number, g: number, b: number, a: number) => number
): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = width;
  cv.height = height;
  const ctx = cv.getContext('2d')!;
  const out = ctx.createImageData(width, height);
  const dst = out.data;
  for (let i = 0; i < rgba.length; i += 4) {
    const v = extract(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]);
    dst[i] = v;
    dst[i + 1] = v;
    dst[i + 2] = v;
    dst[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return cv;
}

function makePreviewThumbUrl(sourceCanvas: HTMLCanvasElement, maxEdge = 384): string {
  const scale = Math.min(1, maxEdge / Math.max(sourceCanvas.width, sourceCanvas.height, 1));
  const w = Math.max(1, Math.round(sourceCanvas.width * scale));
  const h = Math.max(1, Math.round(sourceCanvas.height * scale));
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  cv.getContext('2d')!.drawImage(sourceCanvas, 0, 0, w, h);
  return cv.toDataURL('image/png');
}

/**
 * Decodes a Unity MaskMap (R=Metallic, G=AO, A=Smoothness -> Roughness=1-A)
 * into exact Three.js metalnessMap, roughnessMap, aoMap + individual inspector thumbnails.
 */
export async function decodeUnityMaskMap(
  imageUrl: string,
  flipY: boolean
): Promise<UnpackedMaskMap> {
  const img = await loadImageElement(imageUrl);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const srcCv = document.createElement('canvas');
  srcCv.width = w;
  srcCv.height = h;
  const srcCtx = srcCv.getContext('2d', { willReadFrequently: true })!;
  srcCtx.drawImage(img, 0, 0, w, h);
  const { data } = srcCtx.getImageData(0, 0, w, h);

  const metalCv = makeChannelCanvas(w, h, data, (r) => r);
  const aoCv = makeChannelCanvas(w, h, data, (_r, g) => g);
  const roughCv = makeChannelCanvas(w, h, data, (_r, _g, _b, a) => 255 - a);
  const smoothCv = makeChannelCanvas(w, h, data, (_r, _g, _b, a) => a);

  const mkTex = (cv: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.NoColorSpace;
    t.flipY = flipY;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };

  return {
    metalnessTex: mkTex(metalCv),
    roughnessTex: mkTex(roughCv),
    aoTex: mkTex(aoCv),
    metallicPreviewUrl: makePreviewThumbUrl(metalCv),
    aoPreviewUrl: makePreviewThumbUrl(aoCv),
    smoothnessPreviewUrl: makePreviewThumbUrl(smoothCv),
    roughnessPreviewUrl: makePreviewThumbUrl(roughCv),
    width: w,
    height: h,
  };
}

function tierToMaxSize(tier: TextureQualityTier): number {
  if (tier === '1k') return 1024;
  if (tier === '2k') return 2048;
  return 0; // native full resolution
}

function normalizeMatStem(name: string): string {
  return name
    .replace(/\.\d{3}$/, '')
    .replace(/^(?:Mat|M|T|Tex|SM|SK)_/i, '')
    .replace(/^FleetV\d+_/i, '')
    .trim();
}

function tokenizeMatName(name: string): string[] {
  const stop = new Set(['mat', 'tex', 'fleet', 'v4', 'v3', 'v2', 'ship', 'mod', 'prop', 'mesh', 'material']);
  return normalizeMatStem(name)
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((x) => x.length >= 2 && !stop.has(x));
}

function scoreMaterialMatch(threeMatName: string, bindingName: string): number {
  const rawA = threeMatName.replace(/\.\d{3}$/, '').toLowerCase();
  const rawB = bindingName.replace(/\.\d{3}$/, '').toLowerCase();
  if (!rawA || !rawB) return 0;
  if (rawA === rawB) return 120;

  const cleanA = normalizeMatStem(threeMatName).toLowerCase();
  const cleanB = normalizeMatStem(bindingName).toLowerCase();
  if (!cleanA || !cleanB) return 0;
  if (cleanA === cleanB) return 115;

  if (
    cleanA.startsWith(`${cleanB}_`) ||
    cleanA.startsWith(`${cleanB}-`) ||
    cleanB.startsWith(`${cleanA}_`) ||
    cleanB.startsWith(`${cleanA}-`)
  ) {
    return 100;
  }

  const compactA = cleanA.replace(/[^a-z0-9]/g, '');
  const compactB = cleanB.replace(/[^a-z0-9]/g, '');
  if (compactA === compactB) return 110;
  if (compactB.length >= 6 && (compactA.startsWith(compactB) || compactB.startsWith(compactA))) {
    return 90;
  }

  const ta = tokenizeMatName(threeMatName);
  const tb = tokenizeMatName(bindingName);
  if (ta.length === 0 || tb.length === 0) return 0;

  // Reject cross-slot matches where both names share a project/asset prefix (e.g. Loc2_LH_Glass vs Loc2_LH_Timber)
  // but their final distinctive material-type token differs completely!
  const lastA = ta[ta.length - 1];
  const lastB = tb[tb.length - 1];
  const lastMatches =
    lastA === lastB ||
    (lastA.length >= 4 && lastB.length >= 4 && (lastA.includes(lastB) || lastB.includes(lastA)));

  let hits = 0;
  for (const tok of ta) {
    if (tb.some((x) => x === tok || (tok.length >= 4 && x.length >= 4 && (x.includes(tok) || tok.includes(x))))) {
      hits += 1;
    }
  }
  if (hits === 0) return 0;
  if (!lastMatches && ta.length >= 2 && tb.length >= 2) {
    return 0;
  }
  const ratio = hits / Math.max(ta.length, tb.length);
  return Math.round(hits * 22 + ratio * 35);
}

/** Wait briefly for any asynchronously decoding HTMLImageElement embedded textures (e.g. from FBXLoader) */
async function waitForEmbeddedImagesToDecode(root: THREE.Object3D, timeoutMs = 1800): Promise<void> {
  const pending: Array<Promise<void>> = [];
  const seen = new Set<string>();

  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = (obj as THREE.Mesh).material;
    const list = Array.isArray(m) ? m : [m];
    for (const rawMat of list) {
      if (!rawMat) continue;
      const mat = rawMat as THREE.MeshStandardMaterial;
      for (const tex of [mat.map, mat.normalMap, mat.metalnessMap, mat.roughnessMap, mat.aoMap, mat.emissiveMap]) {
        if (!tex || seen.has(tex.uuid)) continue;
        seen.add(tex.uuid);
        const img = tex.image as HTMLImageElement | undefined;
        if (img && typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) {
          if (!img.complete || img.naturalWidth === 0) {
            pending.push(
              new Promise<void>((resolve) => {
                const done = () => {
                  tex.needsUpdate = true;
                  resolve();
                };
                img.addEventListener('load', done, { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
                setTimeout(resolve, timeoutMs);
              })
            );
          }
        }
      }
    }
  });

  if (pending.length > 0) {
    await Promise.all(pending);
  }
}

export class ModelLoader {
  private activeBlobUrls: string[] = [];
  /** Persistent cross-reload texture cache keyed by `${texId}@${mtimeOrSize}@${maxSize}` for instant stage geometry reloads */
  private persistentBlobCache = new Map<string, { blobUrl: string; width: number; height: number }>();

  public invalidateTextureCache(textureIds?: string[]): void {
    if (!textureIds || textureIds.length === 0) {
      for (const entry of this.persistentBlobCache.values()) {
        try {
          URL.revokeObjectURL(entry.blobUrl);
        } catch {
          // ignore
        }
      }
      this.persistentBlobCache.clear();
      return;
    }
    const prefixes = textureIds.map((id) => `${id}@`);
    for (const [key, entry] of Array.from(this.persistentBlobCache.entries())) {
      if (prefixes.some((p) => key.startsWith(p))) {
        this.persistentBlobCache.delete(key);
        try {
          URL.revokeObjectURL(entry.blobUrl);
        } catch {
          // ignore
        }
      }
    }
  }

  public releaseBlobUrls(clearCache = false): void {
    for (const u of this.activeBlobUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
    this.activeBlobUrls = [];
    if (clearCache) {
      for (const entry of this.persistentBlobCache.values()) {
        try {
          URL.revokeObjectURL(entry.blobUrl);
        } catch {
          // ignore
        }
      }
      this.persistentBlobCache.clear();
    }
  }

  public async parseModelBytes(
    bytes: Uint8Array,
    format: ModelFormat
  ): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[]; defaultFlipY: boolean }> {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    if (format === 'glb' || format === 'gltf') {
      const loader = new GLTFLoader();
      // CRITICAL CSP FIX FOR ANTIGRAVITY:
      // 1. Do NOT eagerly instantiate WebAssembly MeshoptDecoder (strict `script-src 'unsafe-inline'` forbids WASM compile).
      // 2. Replace parser.textureLoader with TextureLoader so embedded textures decode via <img src="blob:..."> instead of fetch(blob:).
      loader.register((parser) => {
        const texLoader = new THREE.TextureLoader(parser.options.manager);
        texLoader.setCrossOrigin(parser.options.crossOrigin);
        (parser as unknown as { textureLoader: THREE.Loader }).textureLoader = texLoader;
        return { name: 'RAYLENS_CSP_SAFE_IMAGE_LOADER' };
      });
      const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
        (resolve, reject) => {
          loader.parse(
            ab,
            '',
            (res) => resolve({ scene: res.scene, animations: res.animations || [] }),
            (err) => reject(err)
          );
        }
      );
      return { scene: gltf.scene, animations: gltf.animations, defaultFlipY: false };
    }

    if (format === 'fbx') {
      // Prevent FBXLoader from firing forbidden file:// or relative HTTP requests inside CSP iframe;
      // external PBR textures are streamed cleanly via our 3-tier server resolver instead.
      const manager = new THREE.LoadingManager();
      const blankDataUri = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      manager.setURLModifier((url) => {
        if (url.startsWith('data:') || url.startsWith('blob:')) return url;
        return blankDataUri;
      });
      const loader = new FBXLoader(manager);
      const obj = loader.parse(ab, '');
      const anims = (obj.animations ?? []) as THREE.AnimationClip[];
      return { scene: obj, animations: anims, defaultFlipY: true };
    }

    if (format === 'obj') {
      const loader = new OBJLoader();
      const text = new TextDecoder().decode(bytes);
      const obj = loader.parse(text);
      return { scene: obj, animations: [], defaultFlipY: true };
    }

    if (format === 'stl') {
      const loader = new STLLoader();
      const geom = loader.parse(ab);
      geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ color: 0xbec4cf, roughness: 0.55, metalness: 0.1 });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.name = 'STL_Mesh';
      const grp = new THREE.Group();
      grp.add(mesh);
      return { scene: grp, animations: [], defaultFlipY: true };
    }

    throw new Error(`Unsupported 3D format: ${format}`);
  }

  public async loadFromManifest(
    manifest: AssetManifest,
    lodIndex: number,
    bridge: McpAppBridge,
    textureTier: TextureQualityTier,
    onProgress?: (stage: string, pct: number) => void
  ): Promise<LoadedModelBundle> {
    this.releaseBlobUrls();

    onProgress?.(
      manifest.convertedFromFbx ? 'Streaming cached GLB…' : `Streaming ${manifest.format.toUpperCase()}…`,
      10
    );
    const { bytes, format } = await bridge.fetchAssetBytes(
      manifest.assetId,
      lodIndex,
      (loaded, total) => {
        const ratio = total > 0 ? loaded / total : 0.5;
        onProgress?.(`Downloading geometry (${Math.round(ratio * 100)}%)…`, 10 + ratio * 55);
      },
      manifest.absPath
    );

    onProgress?.('Parsing 3D scene…', 68);
    const { scene, animations, defaultFlipY } = await this.parseModelBytes(bytes, format);

    // Wait for any embedded blob: textures (e.g. FBXLoader / GLTFLoader TextureLoader) to decode
    await waitForEmbeddedImagesToDecode(scene);

    const bundle = this.normalizeAndCatalogScene(scene, animations, defaultFlipY, manifest);

    // Stage 2: Load external PBR textures & Unity .mat bindings (if resolved)
    if (manifest.materials.length > 0 || manifest.textures.length > 0) {
      onProgress?.(`Loading PBR maps (${textureTier.toUpperCase()})…`, 76);
      await this.applyExternalTextures(bundle, manifest, bridge, textureTier, defaultFlipY, onProgress);
    }

    // Harvest embedded textures into Texture Inspector (skip duplicates already registered externally)
    this.collectEmbeddedInspectorTextures(bundle, defaultFlipY);

    onProgress?.('Ready', 100);
    return bundle;
  }

  /** Direct raw-bytes loader used by Antigravity custom `file` viewer (`antigravity-file://` resources). */
  public async loadFromRawBytes(
    bytes: Uint8Array,
    format: ModelFormat,
    displayName: string,
    onProgress?: (stage: string, pct: number) => void
  ): Promise<LoadedModelBundle> {
    this.releaseBlobUrls();
    onProgress?.(`Parsing ${displayName}…`, 45);
    const { scene, animations, defaultFlipY } = await this.parseModelBytes(bytes, format);
    await waitForEmbeddedImagesToDecode(scene);
    onProgress?.('Building scene & materials…', 82);
    const bundle = this.normalizeAndCatalogScene(scene, animations, defaultFlipY);
    bundle.root.name = displayName || 'ModelRoot';
    this.collectEmbeddedInspectorTextures(bundle, defaultFlipY);
    onProgress?.('Ready', 100);
    return bundle;
  }

  public normalizeAndCatalogScene(
    rawScene: THREE.Group,
    animations: THREE.AnimationClip[],
    defaultFlipY: boolean,
    manifest?: AssetManifest
  ): LoadedModelBundle {
    const root = new THREE.Group();
    root.name = manifest?.name || 'ModelRoot';
    root.add(rawScene);

    let triangles = 0;
    let vertices = 0;
    let meshCount = 0;
    let colliderCount = 0;
    const matSet = new Set<THREE.Material>();
    const convertedMatCache = new Map<THREE.Material, THREE.Material>();
    const boneSet = new Set<THREE.Bone>();
    let sharedColliderMat: THREE.MeshStandardMaterial | null = null;

    const isPlaceholderTex = (tex: THREE.Texture | null | undefined): boolean => {
      if (!tex) return true;
      const src = (tex.image as { src?: string } | undefined)?.src;
      return typeof src === 'string' && src.startsWith('data:image/gif;base64,R0lGODlhAQAB');
    };

    rawScene.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) {
        boneSet.add(obj as THREE.Bone);
      }
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      const geom = mesh.geometry;
      if (geom) {
        const uv0 = geom.getAttribute('uv');
        if (uv0 && !geom.getAttribute('uv1')) {
          geom.setAttribute('uv1', uv0);
        }
        if (!geom.getAttribute('normal')) {
          geom.computeVertexNormals();
        }
      }

      // Game-engine physics collider meshes (*_COL, *_Collider, UCX_*, UBX_*, *-col, etc.):
      // Hide by default so they never cover the visual model, and give them a clean green collision hull shader when toggled ON!
      if (isColliderObject(mesh)) {
        colliderCount += 1;
        mesh.userData.__raylensCollider = true;
        mesh.visible = false;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        if (!sharedColliderMat) {
          sharedColliderMat = new THREE.MeshStandardMaterial({
            name: 'RayLens_ColliderHull',
            color: 0x22c55e,
            emissive: 0x16a34a,
            emissiveIntensity: 0.25,
            roughness: 0.65,
            metalness: 0.05,
            transparent: true,
            opacity: 0.28,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
        }
        mesh.material = sharedColliderMat;
        return;
      }

      meshCount += 1;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      if (geom) {
        const pos = geom.getAttribute('position');
        if (pos) vertices += pos.count;
        if (geom.index) triangles += Math.floor(geom.index.count / 3);
        else if (pos) triangles += Math.floor(pos.count / 3);
      }

      const convertMat = (m: THREE.Material): THREE.Material => {
        const existing = convertedMatCache.get(m);
        if (existing) return existing;
        if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          matSet.add(m);
          convertedMatCache.set(m, m);
          return m;
        }
        const phong = m as THREE.MeshPhongMaterial;
        const map = isPlaceholderTex(phong.map) ? null : phong.map ?? null;
        const normalMap = isPlaceholderTex(phong.normalMap) ? null : phong.normalMap ?? null;
        const emissiveMap = isPlaceholderTex(phong.emissiveMap) ? null : phong.emissiveMap ?? null;
        const rawEmissiveIntensity = typeof phong.emissiveIntensity === 'number' ? phong.emissiveIntensity : 0;
        const hasRealEmission = Boolean(emissiveMap) || rawEmissiveIntensity > 0.001;
        const std = new THREE.MeshStandardMaterial({
          name: m.name || 'Material',
          color: phong.color ? phong.color.clone() : new THREE.Color(0xd0d4dc),
          map,
          normalMap,
          emissive: hasRealEmission && phong.emissive ? phong.emissive.clone() : new THREE.Color(0x000000),
          emissiveIntensity: hasRealEmission ? rawEmissiveIntensity : 0,
          emissiveMap,
          roughness: 0.6,
          metalness: 0.05,
          transparent: m.transparent,
          opacity: m.opacity,
          side: m.side,
        });
        matSet.add(std);
        convertedMatCache.set(m, std);
        return std;
      };

      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map(convertMat);
      } else if (mesh.material) {
        mesh.material = convertMat(mesh.material);
      } else {
        const fallback = new THREE.MeshStandardMaterial({
          name: 'DefaultMaterial',
          color: 0xc8ccd6,
          roughness: 0.55,
          metalness: 0.08,
        });
        mesh.material = fallback;
        matSet.add(fallback);
      }
    });

    rawScene.updateMatrixWorld(true);
    // Compute visual bounds excluding hidden physics collider meshes (fallback to full scene if only colliders exist)
    const rawBounds = new THREE.Box3();
    rawScene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (m.userData.__raylensCollider) return;
      rawBounds.expandByObject(m);
    });
    if (rawBounds.isEmpty()) {
      rawBounds.setFromObject(rawScene);
    }

    const offset = new THREE.Vector3();
    if (!rawBounds.isEmpty()) {
      const center = new THREE.Vector3();
      rawBounds.getCenter(center);
      offset.set(-center.x, -rawBounds.min.y, -center.z);
      rawScene.position.add(offset);
      rawScene.updateMatrixWorld(true);
    }

    const bounds = new THREE.Box3();
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (m.userData.__raylensCollider) return;
      bounds.expandByObject(m);
    });
    if (bounds.isEmpty()) {
      bounds.setFromObject(root);
    }
    const materialMeta = new Map<
      string,
      {
        binding?: ResolvedMaterialBinding;
        baseColorTex?: ResolvedTextureAsset;
        slotPaths: Record<string, string>;
        baseColorSize: { x: number; y: number };
        textureFlipY: boolean;
      }
    >();

    for (const m of matSet) {
      const std = m as THREE.MeshStandardMaterial;
      const img = std.map?.image as
        | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
        | undefined;
      const w = img?.naturalWidth || img?.width || 0;
      const h = img?.naturalHeight || img?.height || 0;
      materialMeta.set(m.uuid, {
        slotPaths: {},
        baseColorSize: { x: w, y: h },
        textureFlipY: std.map ? std.map.flipY : defaultFlipY,
      });
    }

    return {
      root,
      animations,
      inspectorTextures: [],
      warnings: [],
      defaultFlipY,
      materialMeta,
      bounds,
      normalizationOffset: offset,
      triangles,
      vertices,
      meshCount,
      colliderCount,
      materialCount: matSet.size,
      boneCount: boneSet.size,
    };
  }

  private collectSceneMaterials(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
    const sceneMats: THREE.MeshStandardMaterial[] = [];
    const seenUuid = new Set<string>();
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      if ((obj as THREE.Mesh).userData.__raylensCollider) return;
      const m = (obj as THREE.Mesh).material;
      const list = Array.isArray(m) ? m : [m];
      for (const mat of list) {
        if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !seenUuid.has(mat.uuid)) {
          seenUuid.add(mat.uuid);
          sceneMats.push(mat as THREE.MeshStandardMaterial);
        }
      }
    });
    return sceneMats;
  }

  /**
   * Manually apply a resolved material binding (texture set) onto all non-glass materials in the active bundle.
   */
  public async applyBindingToBundle(
    bundle: LoadedModelBundle,
    binding: ResolvedMaterialBinding,
    manifest: AssetManifest,
    bridge: McpAppBridge,
    textureTier: TextureQualityTier
  ): Promise<void> {
    const sceneMats = this.collectSceneMaterials(bundle.root);
    const targets = sceneMats.filter((m) => !/glass|window|windshield|canopy/i.test(m.name));
    const applyTargets = targets.length > 0 ? targets : sceneMats;
    if (applyTargets.length === 0) return;

    const defaultFlipY = bundle.defaultFlipY;
    const texById = new Map<string, ResolvedTextureAsset>();
    for (const t of manifest.textures) texById.set(t.id, t);

    const maxSize = tierToMaxSize(textureTier);
    const loadedBlobByTexId = new Map<string, { blobUrl: string; width: number; height: number }>();

    for (const mat of applyTargets) {
      await this.bindSlotsToMaterial(
        bundle,
        mat,
        binding,
        manifest,
        texById,
        bridge,
        maxSize,
        defaultFlipY,
        loadedBlobByTexId,
        new Set(bundle.inspectorTextures.map((e) => e.id))
      );
    }

    // Mark inspector entries for this binding as bound
    for (const entry of bundle.inspectorTextures) {
      if (entry.materialKey === binding.name || entry.materialName === binding.name) {
        entry.isBound = true;
      }
    }
  }

  private async bindSlotsToMaterial(
    bundle: LoadedModelBundle,
    mat: THREE.MeshStandardMaterial,
    binding: ResolvedMaterialBinding,
    manifest: AssetManifest,
    texById: Map<string, ResolvedTextureAsset>,
    bridge: McpAppBridge,
    maxSize: number,
    defaultFlipY: boolean,
    loadedBlobByTexId: Map<string, { blobUrl: string; width: number; height: number }>,
    inspectedIds: Set<string>,
    onTexLoaded?: (texAsset: ResolvedTextureAsset) => void
  ): Promise<void> {
    const fetchTex = async (texAsset: ResolvedTextureAsset) => {
      let cached = loadedBlobByTexId.get(texAsset.id);
      if (cached) return cached;
      const persistKey = `${texAsset.id}@${texAsset.mtimeMs ?? 0}@${texAsset.byteSize}@${maxSize}`;
      const persisted = this.persistentBlobCache.get(persistKey);
      if (persisted) {
        loadedBlobByTexId.set(texAsset.id, persisted);
        return persisted;
      }
      const res = await bridge.fetchTextureBlobUrl(manifest.assetId, texAsset.id, {
        kind: 'texture',
        maxSize,
        absPath: manifest.absPath,
      });
      cached = { blobUrl: res.blobUrl, width: res.width, height: res.height };
      loadedBlobByTexId.set(texAsset.id, cached);
      this.persistentBlobCache.set(persistKey, cached);
      if (this.persistentBlobCache.size > 48) {
        const oldestKey = this.persistentBlobCache.keys().next().value;
        if (oldestKey) {
          const old = this.persistentBlobCache.get(oldestKey);
          this.persistentBlobCache.delete(oldestKey);
          if (old) {
            try { URL.revokeObjectURL(old.blobUrl); } catch { /* ignore */ }
          }
        }
      }
      return cached;
    };

    const loadThreeTex = async (
      url: string,
      srgb: boolean,
      flipY: boolean,
      prevTex?: THREE.Texture | null
    ): Promise<THREE.Texture> => {
      const img = await loadImageElement(url);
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

    const meta = bundle.materialMeta.get(mat.uuid) ?? {
      slotPaths: {},
      baseColorSize: { x: 0, y: 0 },
      textureFlipY: defaultFlipY,
    };
    meta.binding = binding;
    meta.textureFlipY = defaultFlipY;

    // Prevent unmapped pure-white emissiveFactor (common on Blender export_image_format='NONE' live GLBs)
    // from blowing out the entire model when no emission map is attached yet.
    if (
      !binding.textures.emission &&
      !mat.emissiveMap &&
      mat.emissive.r > 0.95 &&
      mat.emissive.g > 0.95 &&
      mat.emissive.b > 0.95
    ) {
      mat.emissive.setHex(0x000000);
      mat.emissiveIntensity = 0;
    }

    if (binding.baseColorFactor && !binding.textures.baseColor) {
      mat.map = null;
      mat.color.setRGB(
        binding.baseColorFactor[0],
        binding.baseColorFactor[1],
        binding.baseColorFactor[2],
        THREE.SRGBColorSpace
      );
      if (binding.baseColorFactor[3] < 0.99) {
        mat.transparent = true;
        mat.opacity = binding.baseColorFactor[3];
      }
    }
    if (binding.smoothness !== undefined && !binding.textures.maskMap && !binding.textures.roughness) {
      mat.roughness = Math.max(0.05, Math.min(1, 1 - binding.smoothness));
    }
    if (binding.metallic !== undefined && !binding.textures.maskMap && !binding.textures.metallic) {
      mat.metalness = Math.max(0, Math.min(1, binding.metallic));
    } else if (
      !binding.textures.maskMap &&
      !binding.textures.metallic &&
      /bronze|metal|steel|chrome|iron|gold|brass|propeller/i.test(binding.name)
    ) {
      mat.metalness = 0.85;
    }
    if (binding.bumpScale !== undefined) {
      mat.normalScale.set(binding.bumpScale, binding.bumpScale);
    }
    if (binding.doubleSided) {
      mat.side = THREE.DoubleSide;
    }
    if (binding.alphaClip) {
      mat.alphaTest = binding.alphaCutoff ?? 0.45;
    }
    mat.needsUpdate = true;

    const priorityOrder: TextureSlotKind[] = [
      'baseColor',
      'normal',
      'maskMap',
      'orm',
      'metallic',
      'roughness',
      'smoothness',
      'ao',
      'emission',
    ];

    for (const slot of priorityOrder) {
      const texId = binding.textures[slot];
      if (!texId) continue;
      const texAsset = texById.get(texId);
      if (!texAsset) continue;

      try {
        const fetched = await fetchTex(texAsset);
        onTexLoaded?.(texAsset);
        meta.slotPaths[slot] = texAsset.relPath;

        if (slot === 'baseColor') {
          mat.map = await loadThreeTex(fetched.blobUrl, true, defaultFlipY, mat.map);
          mat.color.setHex(0xffffff);
          meta.baseColorTex = texAsset;
          meta.baseColorSize = {
            x: texAsset.originalWidth || fetched.width,
            y: texAsset.originalHeight || fetched.height,
          };
        } else if (slot === 'normal') {
          mat.normalMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY, mat.normalMap);
        } else if (slot === 'maskMap') {
          const unpacked = await decodeUnityMaskMap(fetched.blobUrl, defaultFlipY);
          mat.metalnessMap = unpacked.metalnessTex;
          mat.roughnessMap = unpacked.roughnessTex;
          mat.aoMap = unpacked.aoTex;
          mat.metalness = 1.0;
          mat.roughness = 1.0;
          mat.aoMapIntensity = 0.85;

          if (!inspectedIds.has(texAsset.id)) {
            inspectedIds.add(texAsset.id);
            bundle.inspectorTextures.push(
              {
                id: texAsset.id,
                slot: 'maskMap',
                label: `MaskMap (RGBA) · ${texAsset.name}`,
                materialName: mat.name || binding.name,
                materialKey: binding.name,
                isBound: true,
                previewUrl: fetched.blobUrl,
                absPath: texAsset.absPath,
                relPath: texAsset.relPath,
                format: texAsset.format,
                byteSize: texAsset.byteSize,
                width: fetched.width,
                height: fetched.height,
                originalWidth: texAsset.originalWidth || fetched.width,
                originalHeight: texAsset.originalHeight || fetched.height,
                source: texAsset.source,
                flipY: defaultFlipY,
              },
              {
                id: `${texAsset.id}__metallic`,
                slot: 'mask_metallic',
                label: 'Metallic (MaskMap R)',
                materialName: mat.name || binding.name,
                materialKey: binding.name,
                isBound: true,
                previewUrl: unpacked.metallicPreviewUrl,
                absPath: texAsset.absPath,
                relPath: texAsset.relPath,
                format: 'R channel',
                byteSize: texAsset.byteSize,
                width: unpacked.width,
                height: unpacked.height,
                originalWidth: texAsset.originalWidth || unpacked.width,
                originalHeight: texAsset.originalHeight || unpacked.height,
                packedFrom: texAsset.name,
                source: texAsset.source,
                flipY: defaultFlipY,
              },
              {
                id: `${texAsset.id}__ao`,
                slot: 'mask_ao',
                label: 'AO (MaskMap G)',
                materialName: mat.name || binding.name,
                materialKey: binding.name,
                isBound: true,
                previewUrl: unpacked.aoPreviewUrl,
                absPath: texAsset.absPath,
                relPath: texAsset.relPath,
                format: 'G channel',
                byteSize: texAsset.byteSize,
                width: unpacked.width,
                height: unpacked.height,
                originalWidth: texAsset.originalWidth || unpacked.width,
                originalHeight: texAsset.originalHeight || unpacked.height,
                packedFrom: texAsset.name,
                source: texAsset.source,
                flipY: defaultFlipY,
              },
              {
                id: `${texAsset.id}__smoothness`,
                slot: 'mask_smoothness',
                label: 'Smoothness (MaskMap A)',
                materialName: mat.name || binding.name,
                materialKey: binding.name,
                isBound: true,
                previewUrl: unpacked.smoothnessPreviewUrl,
                absPath: texAsset.absPath,
                relPath: texAsset.relPath,
                format: 'A channel',
                byteSize: texAsset.byteSize,
                width: unpacked.width,
                height: unpacked.height,
                originalWidth: texAsset.originalWidth || unpacked.width,
                originalHeight: texAsset.originalHeight || unpacked.height,
                packedFrom: texAsset.name,
                source: texAsset.source,
                flipY: defaultFlipY,
              }
            );
          }
        } else if (slot === 'orm') {
          const ormTex = await loadThreeTex(
            fetched.blobUrl,
            false,
            defaultFlipY,
            mat.roughnessMap ?? mat.metalnessMap ?? mat.aoMap
          );
          mat.aoMap = ormTex;
          mat.roughnessMap = ormTex;
          mat.metalnessMap = ormTex;
          mat.metalness = 1.0;
          mat.roughness = 1.0;
        } else if (slot === 'metallic') {
          mat.metalnessMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY, mat.metalnessMap);
          mat.metalness = 1.0;
        } else if (slot === 'roughness') {
          mat.roughnessMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY, mat.roughnessMap);
          mat.roughness = 1.0;
        } else if (slot === 'ao') {
          mat.aoMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY, mat.aoMap);
        } else if (slot === 'emission') {
          mat.emissiveMap = await loadThreeTex(fetched.blobUrl, true, defaultFlipY, mat.emissiveMap);
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity =
            binding.emissionStrength && binding.emissionStrength > 0 ? binding.emissionStrength : 1.35;
        }

        if (slot !== 'maskMap' && !inspectedIds.has(texAsset.id)) {
          inspectedIds.add(texAsset.id);
          bundle.inspectorTextures.push({
            id: texAsset.id,
            slot,
            label: `${slot} · ${texAsset.name}`,
            materialName: mat.name || binding.name,
            materialKey: binding.name,
            isBound: true,
            previewUrl: fetched.blobUrl,
            absPath: texAsset.absPath,
            relPath: texAsset.relPath,
            format: texAsset.format,
            byteSize: texAsset.byteSize,
            width: fetched.width,
            height: fetched.height,
            originalWidth: texAsset.originalWidth || fetched.width,
            originalHeight: texAsset.originalHeight || fetched.height,
            source: texAsset.source,
            flipY: defaultFlipY,
          });
        }

        mat.needsUpdate = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        bundle.warnings.push(`Failed loading ${texAsset.name}: ${msg}`);
      }
    }

    bundle.materialMeta.set(mat.uuid, meta);
  }

  private async applyExternalTextures(
    bundle: LoadedModelBundle,
    manifest: AssetManifest,
    bridge: McpAppBridge,
    textureTier: TextureQualityTier,
    defaultFlipY: boolean,
    onProgress?: (stage: string, pct: number) => void
  ): Promise<void> {
    const texById = new Map<string, ResolvedTextureAsset>();
    for (const t of manifest.textures) texById.set(t.id, t);

    const sceneMats = this.collectSceneMaterials(bundle.root);
    const assignments = new Map<THREE.MeshStandardMaterial, ResolvedMaterialBinding>();

    if (manifest.materials.length > 0 && sceneMats.length > 0) {
      const isSingleSlotModel = sceneMats.length === 1 && manifest.materials.length === 1;

      for (let i = 0; i < sceneMats.length; i++) {
        const mat = sceneMats[i];
        if (isSingleSlotModel) {
          assignments.set(mat, manifest.materials[0]);
          continue;
        }
        const matIsGlass = /glass|window|windshield|canopy/i.test(mat.name);
        let best: ResolvedMaterialBinding | null = null;
        let bestScore = 0;
        for (const b of manifest.materials) {
          if (matIsGlass && !/glass|window|windshield|canopy/i.test(b.name)) continue;
          const s = scoreMaterialMatch(mat.name, b.name);
          if (s > bestScore) {
            bestScore = s;
            best = b;
          }
        }
        if (best && bestScore >= 40) {
          assignments.set(mat, best);
        } else if (
          !matIsGlass &&
          manifest.materials.length === 1 &&
          /^(?:material|default|lambert|phong|standard|mesh|tripo|meshy|pbr)/i.test(mat.name || 'material')
        ) {
          assignments.set(mat, manifest.materials[0]);
        } else if (matIsGlass) {
          mat.roughness = 0.08;
          mat.metalness = 0.15;
          if (mat.color.r > 0.7 && mat.color.g > 0.7 && mat.color.b > 0.7) {
            mat.color.setHex(0x283648);
          }
          mat.needsUpdate = true;
        }
      }

      // Smart fallback: if a single texture-set binding exists and NONE of the mesh materials matched by name
      // (and meshes don't already carry embedded textures), bind it to all non-glass untextured slots!
      if (assignments.size === 0 && manifest.materials.length === 1) {
        const untextured = sceneMats.filter(
          (m) => !m.map && !/glass|window|windshield|canopy/i.test(m.name)
        );
        for (const mat of untextured) {
          assignments.set(mat, manifest.materials[0]);
        }
      }
    }

    const maxSize = tierToMaxSize(textureTier);
    const loadedBlobByTexId = new Map<string, { blobUrl: string; width: number; height: number }>();
    const inspectedIds = new Set<string>();
    let doneCount = 0;
    const totalTex = manifest.textures.length;

    const handleLoaded = (texAsset: ResolvedTextureAsset) => {
      doneCount += 1;
      onProgress?.(
        `Loading ${texAsset.name} (${doneCount}/${totalTex})…`,
        76 + Math.min(20, (doneCount / Math.max(1, totalTex)) * 20)
      );
    };

    for (const [mat, binding] of assignments.entries()) {
      // Fast-path for self-contained GLB/GLTF whose material ALREADY carries embedded textures:
      // Record disk slot paths & binding metadata immediately for exact UV passports + live hot-reload
      // WITHOUT redundantly re-streaming 16x 2K external PNGs over MCP on initial load —
      // UNLESS an external texture on disk is NEWER than the GLB (live texture edits must always win!).
      const hasNewerExternalTex = Object.values(binding.textures).some((tid) => {
        const t = tid ? texById.get(tid) : undefined;
        return Boolean(t?.mtimeMs && manifest.modelMtimeMs && t.mtimeMs > manifest.modelMtimeMs + 500);
      });
      const alreadyHasEmbeddedPbr =
        (manifest.format === 'glb' || manifest.format === 'gltf') &&
        !hasNewerExternalTex &&
        Boolean(mat.map && (mat.map.image as { width?: number } | undefined)?.width);
      if (alreadyHasEmbeddedPbr) {
        const meta = bundle.materialMeta.get(mat.uuid) ?? {
          slotPaths: {},
          baseColorSize: { x: 0, y: 0 },
          textureFlipY: mat.map?.flipY ?? defaultFlipY,
        };
        meta.binding = binding;
        meta.textureFlipY = mat.map?.flipY ?? defaultFlipY;
        for (const [slot, texId] of Object.entries(binding.textures) as Array<[TextureSlotKind, string]>) {
          const texAsset = texById.get(texId);
          if (!texAsset) continue;
          meta.slotPaths[slot] = texAsset.relPath;
          if (slot === 'baseColor') {
            meta.baseColorTex = texAsset;
            if (texAsset.originalWidth > 0 && texAsset.originalHeight > 0) {
              meta.baseColorSize = { x: texAsset.originalWidth, y: texAsset.originalHeight };
            }
          }
          inspectedIds.add(texAsset.id);
        }
        bundle.materialMeta.set(mat.uuid, meta);
        continue;
      }

      await this.bindSlotsToMaterial(
        bundle,
        mat,
        binding,
        manifest,
        texById,
        bridge,
        maxSize,
        defaultFlipY,
        loadedBlobByTexId,
        inspectedIds,
        handleLoaded
      );
    }

    // ALWAYS catalog any remaining resolved manifest textures into Texture Inspector (marked unbound)
    // so the Maps drawer is NEVER mysteriously empty when external textures exist on disk!
    for (const texAsset of manifest.textures) {
      if (inspectedIds.has(texAsset.id)) continue;
      try {
        let fetched = loadedBlobByTexId.get(texAsset.id);
        if (!fetched) {
          const res = await bridge.fetchTextureBlobUrl(manifest.assetId, texAsset.id, {
            kind: 'texture',
            maxSize: Math.min(maxSize || 1024, 1024),
            absPath: manifest.absPath,
          });
          this.activeBlobUrls.push(res.blobUrl);
          fetched = { blobUrl: res.blobUrl, width: res.width, height: res.height };
          loadedBlobByTexId.set(texAsset.id, fetched);
        }
        inspectedIds.add(texAsset.id);
        bundle.inspectorTextures.push({
          id: texAsset.id,
          slot: texAsset.slot,
          label: `${texAsset.slot} · ${texAsset.name}`,
          materialName: texAsset.materialKey,
          materialKey: texAsset.materialKey,
          isBound: false,
          previewUrl: fetched.blobUrl,
          absPath: texAsset.absPath,
          relPath: texAsset.relPath,
          format: texAsset.format,
          byteSize: texAsset.byteSize,
          width: fetched.width,
          height: fetched.height,
          originalWidth: texAsset.originalWidth || fetched.width,
          originalHeight: texAsset.originalHeight || fetched.height,
          source: texAsset.source,
          flipY: defaultFlipY,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        bundle.warnings.push(`Preview failed for ${texAsset.name}: ${msg}`);
      }
    }
  }

  private collectEmbeddedInspectorTextures(bundle: LoadedModelBundle, defaultFlipY: boolean): void {
    const existingSlots = new Set(bundle.inspectorTextures.map((t) => `${t.materialName}:${t.slot}`));
    const seen = new Set<string>();
    bundle.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = (obj as THREE.Mesh).material;
      const list = Array.isArray(m) ? m : [m];
      for (const rawMat of list) {
        if (!rawMat || !(rawMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) continue;
        const mat = rawMat as THREE.MeshStandardMaterial;
        const slots: Array<[TextureSlotKind, THREE.Texture | null]> = [
          ['baseColor', mat.map],
          ['normal', mat.normalMap],
          ['metallic', mat.metalnessMap],
          ['roughness', mat.roughnessMap],
          ['ao', mat.aoMap],
          ['emission', mat.emissiveMap],
        ];
        for (const [slot, tex] of slots) {
          if (!tex || !tex.image || seen.has(tex.uuid)) continue;
          if (existingSlots.has(`${mat.name}:${slot}`)) continue;
          seen.add(tex.uuid);
          const img = tex.image as HTMLImageElement | HTMLCanvasElement | ImageBitmap;
          const w = (img as HTMLImageElement).naturalWidth || img.width || 0;
          const h = (img as HTMLImageElement).naturalHeight || img.height || 0;
          if (w === 0 || h === 0) continue;

          // Keep baseColorSize synced for embedded GLB/FBX UV pixel accuracy
          if (slot === 'baseColor') {
            const meta = bundle.materialMeta.get(mat.uuid);
            if (meta && (!meta.baseColorSize.x || !meta.baseColorSize.y)) {
              meta.baseColorSize = { x: w, y: h };
            }
          }

          try {
            const cv = document.createElement('canvas');
            const scale = Math.min(1, 512 / Math.max(w, h));
            cv.width = Math.max(1, Math.round(w * scale));
            cv.height = Math.max(1, Math.round(h * scale));
            cv.getContext('2d')!.drawImage(img as CanvasImageSource, 0, 0, cv.width, cv.height);
            bundle.inspectorTextures.push({
              id: `emb_${tex.uuid.slice(0, 8)}`,
              slot,
              label: `${slot} · ${tex.name || '(embedded)'}`,
              materialName: mat.name || 'Material',
              materialKey: mat.name || 'Material',
              isBound: true,
              previewUrl: cv.toDataURL('image/png'),
              absPath: '',
              relPath: tex.name ? `(embedded) ${tex.name}` : '(embedded)',
              format: 'embedded',
              byteSize: 0,
              width: w,
              height: h,
              originalWidth: w,
              originalHeight: h,
              source: 'embedded',
              flipY: tex.flipY ?? defaultFlipY,
            });
          } catch {
            // non-drawable image source
          }
        }
      }
    });
  }

  /**
   * High-craft watertight studio demo model (Optical Calibration Unit MK-II).
   * Zero private assets — 100% open-source procedural PBR + paused-by-default animation.
   */
  public createProceduralShowcaseBundle(): LoadedModelBundle {
    return buildOpticalCalibrationMk2Bundle((rawScene, anims, flipY) =>
      this.normalizeAndCatalogScene(rawScene, anims, flipY)
    );
  }
}
