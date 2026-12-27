import type { PinRecord, PinStatus, Vec3 } from './pin.js';

export type ModelFormat = 'glb' | 'gltf' | 'fbx' | 'obj' | 'stl';

export type RenderMode =
  | 'lit'
  | 'clay'
  | 'matcap'
  | 'unlit'
  | 'uv_checker'
  | 'backface'
  | 'xray';

export type ChannelMode =
  | null
  | 'baseColor'
  | 'normal'
  | 'metallic'
  | 'roughness'
  | 'smoothness'
  | 'ao'
  | 'emission'
  | 'uv';

export type LightPreset = 'unity_urp' | 'sunset' | 'night' | 'studio' | 'overcast';

export type BackgroundMode = 'theme' | 'dark' | 'light' | 'sky';

export type LoaderStrategy = 'auto' | 'glb_cache' | 'direct_fbx';

export type TextureQualityTier = '1k' | '2k' | 'native';

export type TextureSlotKind =
  | 'baseColor'
  | 'normal'
  | 'maskMap'
  | 'orm'
  | 'metallic'
  | 'roughness'
  | 'smoothness'
  | 'ao'
  | 'emission';

export interface ResolvedTextureAsset {
  id: string;
  slot: TextureSlotKind;
  materialKey: string;
  name: string;
  absPath: string;
  relPath: string;
  format: string;
  byteSize: number;
  originalWidth: number;
  originalHeight: number;
  source: 'unity_mat' | 'folder_heuristic' | 'embedded';
}

export interface ResolvedMaterialBinding {
  name: string;
  matAssetPath?: string;
  shaderName?: string;
  baseColorFactor?: [number, number, number, number];
  metallic?: number;
  bumpScale?: number;
  smoothness?: number;
  emissionStrength?: number;
  emissionColor?: [number, number, number];
  alphaClip?: boolean;
  alphaCutoff?: number;
  doubleSided?: boolean;
  textures: Partial<Record<TextureSlotKind, string>>; // textureId
}

export interface ResolvedReferenceAsset {
  id: string;
  name: string;
  absPath: string;
  relPath: string;
  width: number;
  height: number;
  byteSize: number;
}

export interface LodVariantInfo {
  index: number;
  label: string;
  absPath: string;
  relPath: string;
  byteSize: number;
  format: ModelFormat;
}

export interface AssetStatsSummary {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  bones: number;
  animations: string[];
  boundsMeters?: [number, number, number];
  validatorErrors?: number;
  validatorWarnings?: number;
}

export interface AssetManifest {
  assetId: string;
  name: string;
  absPath: string;
  relPath: string;
  projectRoot: string;
  format: ModelFormat;
  loadFormat: ModelFormat;
  byteSize: number;
  loadByteSize: number;
  convertedFromFbx: boolean;
  conversionStatus: 'ready' | 'direct' | 'converting' | 'fallback_direct';
  conversionMessage?: string;
  blenderAvailable: boolean;
  loaderMode: LoaderStrategy;
  defaultTextureTier: TextureQualityTier;
  revision: number;
  preserveCameraView: boolean;
  stats: AssetStatsSummary;
  materials: ResolvedMaterialBinding[];
  textures: ResolvedTextureAsset[];
  references: ResolvedReferenceAsset[];
  lods: LodVariantInfo[];
  openPinCount: number;
  totalPinCount: number;
}

export interface WorkspaceModelEntry {
  absPath: string;
  relPath: string;
  name: string;
  format: ModelFormat;
  byteSize: number;
  mtimeMs: number;
  hasTextures: boolean;
  hasRefs: boolean;
  lodCount: number;
  openPinCount: number;
}

export type PrismPalette = 'obsidian' | 'warm' | 'host';
export type PrismLightPreset = 'crystal' | 'alabaster';
export type PrismAccentTone = 'follow' | 'cobalt' | 'iris' | 'amber' | 'mono';
export type PrismCornerStyle = 'sharp' | 'balanced' | 'soft';
export type PrismPerfMode = 'quality' | 'balanced' | 'performance';

export interface PrismThemeProfile {
  detected: boolean;
  source: 'prism_config' | 'post_message' | 'host_default';
  revision: number;
  mode: 'dark' | 'light' | 'auto';
  palette: PrismPalette;
  lightPreset: PrismLightPreset;
  accentTone: PrismAccentTone;
  cornerStyle: PrismCornerStyle;
  smokedGlass: boolean;
  performanceMode: PrismPerfMode;
  reducedMotion: boolean;
}

export type CameraPresetName =
  | 'front'
  | 'fr34'
  | 'right'
  | 'rr34'
  | 'back'
  | 'rl34'
  | 'left'
  | 'fl34'
  | 'top'
  | 'bottom'
  | 'hero26'
  | 'reset';

export interface ViewControlPayload {
  cameraPreset?: CameraPresetName;
  camera?: {
    position: Vec3;
    target: Vec3;
    fov?: number;
  };
  focusPinId?: string;
  renderMode?: RenderMode;
  channel?: ChannelMode;
  normalMapInSolid?: boolean;
  wireframe?: boolean;
  wireframeOnly?: boolean;
  wireframeAlpha?: number;
  lightPreset?: LightPreset;
  sunAzimuth?: number;
  sunElevation?: number;
  lightIntensity?: number;
  exposure?: number;
  shadows?: boolean;
  background?: BackgroundMode;
  explode?: number;
  isolatePart?: string | null;
  clipName?: string;
  clipTime?: number;
  playing?: boolean;
  skeleton?: boolean;
  lodIndex?: number;
  showGrid?: boolean;
  showBounds?: boolean;
  showScaleRef?: boolean;
}

export interface CaptureRequestPayload {
  requestId: string;
  pinId?: string;
  preset?: CameraPresetName;
  camera?: { position: Vec3; target: Vec3; fov?: number };
  kind: 'snapshot' | 'after';
  width: number;
  height: number;
}

export type ViewportCommand =
  | { id: number; type: 'control_view'; payload: ViewControlPayload }
  | { id: number; type: 'capture_view'; payload: CaptureRequestPayload }
  | { id: number; type: 'pin_status_changed'; payload: { pinId: string; status: PinStatus; resolutionNote?: string; compareImagePath?: string } };

export interface OpenModelToolOutput {
  manifest: AssetManifest | null;
  theme: PrismThemeProfile;
  pins: PinRecord[];
  recentModels: WorkspaceModelEntry[];
  workspaceRoot: string;
  initialView?: ViewControlPayload;
}

export interface PollStateResponse {
  assetRevision: number;
  assetChangeKind?: 'none' | 'geometry' | 'texture';
  changedTextureIds?: string[];
  manifest?: AssetManifest;
  themeRevision: number;
  theme?: PrismThemeProfile;
  commands: ViewportCommand[];
  pinsRevision: number;
  pins?: PinRecord[];
}
