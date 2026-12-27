import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type {
  AssetManifest,
  ModelFormat,
  ResolvedMaterialBinding,
  ResolvedTextureAsset,
  TextureQualityTier,
  TextureSlotKind,
} from '@raylens/shared';
import type { McpAppBridge } from '../app/McpAppBridge.js';

export interface InspectorTextureEntry {
  id: string;
  slot: TextureSlotKind | 'mask_metallic' | 'mask_ao' | 'mask_smoothness' | 'mask_roughness';
  label: string;
  materialName: string;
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
  source: 'unity_mat' | 'folder_heuristic' | 'embedded';
  flipY: boolean;
}

export interface LoadedModelBundle {
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  inspectorTextures: InspectorTextureEntry[];
  /** Lookup from Three.js Material UUID -> resolved server material + original texture sizes */
  materialMeta: Map<string, {
    binding?: ResolvedMaterialBinding;
    baseColorTex?: ResolvedTextureAsset;
    slotPaths: Record<string, string>;
    baseColorSize: { x: number; y: number };
    textureFlipY: boolean;
  }>;
  bounds: THREE.Box3;
  normalizationOffset: THREE.Vector3;
  triangles: number;
  vertices: number;
  meshCount: number;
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

  // Three.js MeshStandardMaterial reads metalness from B (or RGB grayscale), roughness from G, ao from R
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

  // Variant prefix match (e.g. LamboBody_arancio starts with LamboBody)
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

  // Meaningful camelCase token overlap (ignoring boilerplate like Mat_, FleetV4_)
  const ta = tokenizeMatName(threeMatName);
  const tb = tokenizeMatName(bindingName);
  if (ta.length === 0 || tb.length === 0) return 0;
  let hits = 0;
  for (const tok of ta) {
    if (tb.some((x) => x === tok || (tok.length >= 4 && x.length >= 4 && (x.includes(tok) || tok.includes(x))))) {
      hits += 1;
    }
  }
  if (hits === 0) return 0;
  const ratio = hits / Math.max(ta.length, tb.length);
  return Math.round(hits * 22 + ratio * 35);
}

export class ModelLoader {
  private activeBlobUrls: string[] = [];

  public releaseBlobUrls(): void {
    for (const u of this.activeBlobUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
    this.activeBlobUrls = [];
  }

  public async parseModelBytes(
    bytes: Uint8Array,
    format: ModelFormat
  ): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[]; defaultFlipY: boolean }> {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

    if (format === 'glb' || format === 'gltf') {
      const loader = new GLTFLoader();
      loader.setMeshoptDecoder(MeshoptDecoder);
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
    const { bytes, format } = await bridge.fetchAssetBytes(manifest.assetId, lodIndex, (loaded, total) => {
      const ratio = total > 0 ? loaded / total : 0.5;
      onProgress?.(`Downloading geometry (${Math.round(ratio * 100)}%)…`, 10 + ratio * 55);
    });

    onProgress?.('Parsing 3D scene…', 68);
    const { scene, animations, defaultFlipY } = await this.parseModelBytes(bytes, format);

    const bundle = this.normalizeAndCatalogScene(scene, animations, defaultFlipY, manifest);

    // Stage 2: Load external PBR textures & Unity .mat bindings
    if (manifest.materials.length > 0 || manifest.textures.length > 0) {
      onProgress?.(`Loading PBR maps (${textureTier.toUpperCase()})…`, 76);
      await this.applyExternalTextures(bundle, manifest, bridge, textureTier, defaultFlipY, onProgress);
    }

    // Also harvest embedded textures into Texture Inspector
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

    // Ensure every mesh uses MeshStandardMaterial, casts/receives shadows, and has uv1 for aoMap
    let triangles = 0;
    let vertices = 0;
    let meshCount = 0;
    const matSet = new Set<THREE.Material>();
    const convertedMatCache = new Map<THREE.Material, THREE.Material>();
    const boneSet = new Set<THREE.Bone>();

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
      meshCount += 1;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const geom = mesh.geometry;
      if (geom) {
        const pos = geom.getAttribute('position');
        if (pos) vertices += pos.count;
        if (geom.index) triangles += Math.floor(geom.index.count / 3);
        else if (pos) triangles += Math.floor(pos.count / 3);

        // Copy uv -> uv1 if uv1 is missing so Three.js aoMap works on all models!
        const uv0 = geom.getAttribute('uv');
        if (uv0 && !geom.getAttribute('uv1')) {
          geom.setAttribute('uv1', uv0);
        }
        if (!geom.getAttribute('normal')) {
          geom.computeVertexNormals();
        }
      }

      // Upgrade non-standard materials (e.g. FBX Phong/Lambert) to MeshStandardMaterial with deduplication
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
        // CRITICAL: Blender FBX exports white EmissiveColor=(1,1,1) with EmissiveFactor=0.
        // Never turn emissiveIntensity=0 into glowing white!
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

    // Compute world bounds & ground model onto Y=0 centered on XZ
    rawScene.updateMatrixWorld(true);
    const rawBounds = new THREE.Box3().setFromObject(rawScene);
    const offset = new THREE.Vector3();
    if (!rawBounds.isEmpty()) {
      const center = new THREE.Vector3();
      rawBounds.getCenter(center);
      offset.set(-center.x, -rawBounds.min.y, -center.z);
      rawScene.position.add(offset);
      rawScene.updateMatrixWorld(true);
    }

    const bounds = new THREE.Box3().setFromObject(root);
    const materialMeta = new Map<string, {
      binding?: ResolvedMaterialBinding;
      baseColorTex?: ResolvedTextureAsset;
      slotPaths: Record<string, string>;
      baseColorSize: { x: number; y: number };
      textureFlipY: boolean;
    }>();

    for (const m of matSet) {
      const std = m as THREE.MeshStandardMaterial;
      const img = std.map?.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | undefined;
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
      materialMeta,
      bounds,
      normalizationOffset: offset,
      triangles,
      vertices,
      meshCount,
      materialCount: matSet.size,
      boneCount: boneSet.size,
    };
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

    // Collect unique Three.js MeshStandardMaterials in scene
    const sceneMats: THREE.MeshStandardMaterial[] = [];
    const seenUuid = new Set<string>();
    bundle.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = (obj as THREE.Mesh).material;
      const list = Array.isArray(m) ? m : [m];
      for (const mat of list) {
        if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial && !seenUuid.has(mat.uuid)) {
          seenUuid.add(mat.uuid);
          sceneMats.push(mat as THREE.MeshStandardMaterial);
        }
      }
    });

    if (manifest.materials.length === 0 || sceneMats.length === 0) return;

    // Match each Three.js material to its best ResolvedMaterialBinding
    // CRITICAL: In multi-material models, NEVER blindly slap manifest.materials[0] onto an unmatched
    // slot (such as glass, trim, or a separate metal slot) — keep its native FBX appearance instead!
    const assignments = new Map<THREE.MeshStandardMaterial, ResolvedMaterialBinding>();
    const isSingleSlotModel = sceneMats.length === 1 && manifest.materials.length === 1;

    for (let i = 0; i < sceneMats.length; i++) {
      const mat = sceneMats[i];
      if (isSingleSlotModel) {
        assignments.set(mat, manifest.materials[0]);
        continue;
      }
      let best: ResolvedMaterialBinding | null = null;
      let bestScore = 0;
      for (const b of manifest.materials) {
        const s = scoreMaterialMatch(mat.name, b.name);
        if (s > bestScore) {
          bestScore = s;
          best = b;
        }
      }
      if (best && bestScore >= 40) {
        assignments.set(mat, best);
      } else if (manifest.materials.length === 1 && /^(?:material|default|lambert|phong|standard|mesh)/i.test(mat.name || 'material')) {
        // Generic unnamed material in a single-binding asset
        assignments.set(mat, manifest.materials[0]);
      } else if (/glass|window|windshield|canopy/i.test(mat.name)) {
        // Polish unmatched glass slots cleanly instead of leaving flat Phong defaults
        mat.roughness = 0.08;
        mat.metalness = 0.15;
        if (mat.color.r > 0.7 && mat.color.g > 0.7 && mat.color.b > 0.7) {
          mat.color.setHex(0x283648);
        }
        mat.needsUpdate = true;
      }
    }

    const maxSize = tierToMaxSize(textureTier);
    const loadedBlobByTexId = new Map<string, { blobUrl: string; width: number; height: number }>();

    const fetchTex = async (texAsset: ResolvedTextureAsset) => {
      let cached = loadedBlobByTexId.get(texAsset.id);
      if (cached) return cached;
      const res = await bridge.fetchTextureBlobUrl(manifest.assetId, texAsset.id, {
        kind: 'texture',
        maxSize,
      });
      this.activeBlobUrls.push(res.blobUrl);
      cached = { blobUrl: res.blobUrl, width: res.width, height: res.height };
      loadedBlobByTexId.set(texAsset.id, cached);
      return cached;
    };

    const loadThreeTex = async (url: string, srgb: boolean, flipY: boolean): Promise<THREE.Texture> => {
      const img = await loadImageElement(url);
      const tex = new THREE.Texture(img);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.flipY = flipY;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    };

    // Priority order: BaseColor first for instant visual paint, then Normal/MaskMap/Emission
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

    const inspectedIds = new Set<string>();
    let doneCount = 0;
    const totalTex = manifest.textures.length;

    for (const [mat, binding] of assignments.entries()) {
      const meta = bundle.materialMeta.get(mat.uuid) ?? {
        slotPaths: {},
        baseColorSize: { x: 0, y: 0 },
        textureFlipY: defaultFlipY,
      };
      meta.binding = binding;
      meta.textureFlipY = defaultFlipY;

      // Apply Unity scalar & color hints (critical for color-only .mat files like metallic bronze)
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
      } else if (!binding.textures.maskMap && !binding.textures.metallic && /bronze|metal|steel|chrome|iron|gold|brass|propeller/i.test(binding.name)) {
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

      for (const slot of priorityOrder) {
        const texId = binding.textures[slot];
        if (!texId) continue;
        const texAsset = texById.get(texId);
        if (!texAsset) continue;

        try {
          const fetched = await fetchTex(texAsset);
          doneCount += 1;
          onProgress?.(
            `Loading ${texAsset.name} (${doneCount}/${totalTex})…`,
            76 + Math.min(20, (doneCount / Math.max(1, totalTex)) * 20)
          );

          meta.slotPaths[slot] = texAsset.relPath;

          if (slot === 'baseColor') {
            mat.map = await loadThreeTex(fetched.blobUrl, true, defaultFlipY);
            mat.color.setHex(0xffffff);
            meta.baseColorTex = texAsset;
            meta.baseColorSize = {
              x: texAsset.originalWidth || fetched.width,
              y: texAsset.originalHeight || fetched.height,
            };
          } else if (slot === 'normal') {
            mat.normalMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY);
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
                  materialName: binding.name,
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
                  materialName: binding.name,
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
                  materialName: binding.name,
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
                  materialName: binding.name,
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
            const ormTex = await loadThreeTex(fetched.blobUrl, false, defaultFlipY);
            mat.aoMap = ormTex;
            mat.roughnessMap = ormTex;
            mat.metalnessMap = ormTex;
            mat.metalness = 1.0;
            mat.roughness = 1.0;
          } else if (slot === 'metallic') {
            mat.metalnessMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY);
            mat.metalness = 1.0;
          } else if (slot === 'roughness') {
            mat.roughnessMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY);
            mat.roughness = 1.0;
          } else if (slot === 'ao') {
            mat.aoMap = await loadThreeTex(fetched.blobUrl, false, defaultFlipY);
          } else if (slot === 'emission') {
            mat.emissiveMap = await loadThreeTex(fetched.blobUrl, true, defaultFlipY);
            mat.emissive.setHex(0xffffff);
            mat.emissiveIntensity = binding.emissionStrength && binding.emissionStrength > 0 ? binding.emissionStrength : 1.35;
          }

          if (slot !== 'maskMap' && !inspectedIds.has(texAsset.id)) {
            inspectedIds.add(texAsset.id);
            bundle.inspectorTextures.push({
              id: texAsset.id,
              slot,
              label: `${slot} · ${texAsset.name}`,
              materialName: binding.name,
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
        } catch {
          // Continue loading remaining textures if one fails
        }
      }

      bundle.materialMeta.set(mat.uuid, meta);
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
          try {
            const cv = document.createElement('canvas');
            const scale = Math.min(1, 512 / Math.max(w, h));
            cv.width = Math.max(1, Math.round(w * scale));
            cv.height = Math.max(1, Math.round(h * scale));
            cv.getContext('2d')!.drawImage(img as CanvasImageSource, 0, 0, cv.width, cv.height);
            bundle.inspectorTextures.push({
              id: `emb_${tex.uuid.slice(0, 8)}`,
              slot,
              label: `${slot} (embedded)`,
              materialName: mat.name || 'Material',
              previewUrl: cv.toDataURL('image/png'),
              absPath: '',
              relPath: '(embedded)',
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
   * Generates a clean, 100% open-source procedural multi-part PBR + animated showcase model
   * (used for standalone browser preview & README demo GIF capture — zero private assets!).
   */
  public createProceduralShowcaseBundle(): LoadedModelBundle {
    const group = new THREE.Group();
    group.name = 'RayLens_DemoProbe';

    // Procedural 512x512 BaseColor, Normal, MaskMap, Emission textures
    const size = 512;
    const baseCv = document.createElement('canvas');
    baseCv.width = size;
    baseCv.height = size;
    const bCtx = baseCv.getContext('2d')!;
    bCtx.fillStyle = '#253245';
    bCtx.fillRect(0, 0, size, size);
    // Hazard & panel detailing
    bCtx.fillStyle = '#d98a2b';
    bCtx.fillRect(0, 180, size, 64);
    bCtx.fillStyle = '#1b2029';
    for (let x = -64; x < size + 64; x += 48) {
      bCtx.beginPath();
      bCtx.moveTo(x, 180);
      bCtx.lineTo(x + 24, 180);
      bCtx.lineTo(x + 6, 244);
      bCtx.lineTo(x - 18, 244);
      bCtx.closePath();
      bCtx.fill();
    }
    bCtx.strokeStyle = 'rgba(255,255,255,0.16)';
    bCtx.lineWidth = 3;
    for (let y = 32; y < size; y += 64) {
      bCtx.strokeRect(12, y, size - 24, 52);
    }

    const emitCv = document.createElement('canvas');
    emitCv.width = size;
    emitCv.height = size;
    const eCtx = emitCv.getContext('2d')!;
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, size, size);
    eCtx.fillStyle = '#7c5cff';
    eCtx.fillRect(48, 80, 140, 26);
    eCtx.fillStyle = '#38d9ff';
    eCtx.beginPath();
    eCtx.arc(360, 340, 48, 0, Math.PI * 2);
    eCtx.fill();

    const maskCv = document.createElement('canvas');
    maskCv.width = size;
    maskCv.height = size;
    const mCtx = maskCv.getContext('2d')!;
    mCtx.fillStyle = 'rgba(190, 235, 0, 0.72)';
    mCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = 'rgba(40, 180, 0, 0.35)';
    mCtx.fillRect(0, 180, size, 64);

    const baseTex = new THREE.CanvasTexture(baseCv);
    baseTex.colorSpace = THREE.SRGBColorSpace;
    const emitTex = new THREE.CanvasTexture(emitCv);
    emitTex.colorSpace = THREE.SRGBColorSpace;

    const hullMat = new THREE.MeshStandardMaterial({
      name: 'Mat_Probe_Hull',
      map: baseTex,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: emitTex,
      emissiveIntensity: 1.4,
      metalness: 0.55,
      roughness: 0.34,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      name: 'Mat_Titanium_Trim',
      color: 0xb9c3d4,
      metalness: 0.88,
      roughness: 0.24,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      name: 'Mat_Optic_Lens',
      color: 0x3b82f6,
      emissive: new THREE.Color(0x6366f1),
      emissiveIntensity: 0.7,
      metalness: 0.2,
      roughness: 0.08,
    });

    const scaleUv = (geom: THREE.BufferGeometry, su: number, sv: number) => {
      const uv = geom.getAttribute('uv');
      if (!uv) return geom;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
      }
      uv.needsUpdate = true;
      return geom;
    };

    const coreHull = new THREE.Mesh(
      scaleUv(new THREE.CylinderGeometry(0.42, 0.48, 0.95, 32), 2.5, 1.0),
      hullMat
    );
    coreHull.name = 'Hull_Core';
    coreHull.position.y = 0.72;
    group.add(coreHull);

    const topCap = new THREE.Mesh(
      scaleUv(new THREE.SphereGeometry(0.42, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), 2.0, 0.8),
      trimMat
    );
    topCap.name = 'Dome_Cap';
    topCap.position.y = 1.19;
    group.add(topCap);

    const opticRing = new THREE.Mesh(
      scaleUv(new THREE.TorusGeometry(0.24, 0.045, 16, 36), 3.0, 0.6),
      trimMat
    );
    opticRing.name = 'Optic_Bezel';
    opticRing.position.set(0, 0.78, 0.44);
    group.add(opticRing);

    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 24), glassMat);
    lens.name = 'Optic_Lens';
    lens.position.set(0, 0.78, 0.42);
    lens.scale.set(1, 1, 0.45);
    group.add(lens);

    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
      const leg = new THREE.Mesh(scaleUv(new THREE.BoxGeometry(0.08, 0.44, 0.14), 0.25, 0.6), trimMat);
      leg.name = `Landing_Strut_${i + 1}`;
      leg.position.set(Math.sin(a) * 0.46, 0.22, Math.cos(a) * 0.46);
      leg.rotation.y = a;
      leg.rotation.x = 0.22;
      group.add(leg);
    }

    const mast = new THREE.Group();
    mast.name = 'Scanner_Turret';
    mast.position.set(0, 1.62, 0);
    const mastPole = new THREE.Mesh(scaleUv(new THREE.CylinderGeometry(0.03, 0.04, 0.24, 16), 0.4, 0.4), trimMat);
    mastPole.name = 'Turret_Mast';
    mast.add(mastPole);
    const dish = new THREE.Mesh(scaleUv(new THREE.ConeGeometry(0.22, 0.12, 24, 1, true), 1.5, 0.5), trimMat);
    dish.name = 'Radar_Dish';
    dish.position.set(0, 0.14, 0.06);
    dish.rotation.x = -Math.PI / 2.6;
    mast.add(dish);
    group.add(mast);

    // Build a smooth rotation animation clip for Scanner_Turret
    const times = [0, 1, 2, 3, 4];
    const q0 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0));
    const q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 0.5, 0));
    const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0));
    const q3 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 1.5, 0));
    const q4 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 2, 0));
    const track = new THREE.QuaternionKeyframeTrack(
      'Scanner_Turret.quaternion',
      times,
      [
        q0.x, q0.y, q0.z, q0.w,
        q1.x, q1.y, q1.z, q1.w,
        q2.x, q2.y, q2.z, q2.w,
        q3.x, q3.y, q3.z, q3.w,
        q4.x, q4.y, q4.z, q4.w,
      ]
    );
    const clip = new THREE.AnimationClip('Scan_Idle', 4, [track]);

    const bundle = this.normalizeAndCatalogScene(group, [clip], true);
    bundle.inspectorTextures.push(
      {
        id: 'demo_base',
        slot: 'baseColor',
        label: 'BaseColor · DemoProbe_BaseColor.png',
        materialName: 'Mat_Probe_Hull',
        previewUrl: baseCv.toDataURL('image/png'),
        absPath: '',
        relPath: 'Textures/DemoProbe_BaseColor.png',
        format: 'png',
        byteSize: 184320,
        width: size,
        height: size,
        originalWidth: 2048,
        originalHeight: 2048,
        source: 'embedded',
        flipY: true,
      },
      {
        id: 'demo_mask',
        slot: 'maskMap',
        label: 'MaskMap (RGBA) · DemoProbe_MaskMap.png',
        materialName: 'Mat_Probe_Hull',
        previewUrl: maskCv.toDataURL('image/png'),
        absPath: '',
        relPath: 'Textures/DemoProbe_MaskMap.png',
        format: 'png',
        byteSize: 142000,
        width: size,
        height: size,
        originalWidth: 2048,
        originalHeight: 2048,
        source: 'embedded',
        flipY: true,
      },
      {
        id: 'demo_emit',
        slot: 'emission',
        label: 'Emission · DemoProbe_Emission.png',
        materialName: 'Mat_Probe_Hull',
        previewUrl: emitCv.toDataURL('image/png'),
        absPath: '',
        relPath: 'Textures/DemoProbe_Emission.png',
        format: 'png',
        byteSize: 48120,
        width: size,
        height: size,
        originalWidth: 2048,
        originalHeight: 2048,
        source: 'embedded',
        flipY: true,
      }
    );

    const hullMeta = bundle.materialMeta.get(hullMat.uuid);
    if (hullMeta) {
      hullMeta.baseColorSize = { x: 2048, y: 2048 };
      hullMeta.slotPaths = {
        baseColor: 'Textures/DemoProbe_BaseColor.png',
        maskMap: 'Textures/DemoProbe_MaskMap.png',
        emission: 'Textures/DemoProbe_Emission.png',
      };
    }

    return bundle;
  }
}
