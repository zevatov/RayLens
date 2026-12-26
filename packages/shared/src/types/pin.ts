export type PinMode = 'point' | 'sphere' | 'part' | 'area';
export type PinStatus = 'open' | 'in_progress' | 'fixed' | 'approved' | 'wontfix';
export type PinTag = 'texture' | 'geometry' | 'uv' | 'recolor' | 'rig/anim' | 'lighting';

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Int2 {
  x: number;
  y: number;
}

export interface RectData {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextureSlotsPassport {
  baseColor: string;
  normal: string;
  maskMap: string;
  metallic: string;
  roughness: string;
  occlusion: string;
  emission: string;
}

export interface UvHitPassport {
  hasUv: boolean;
  subMeshIndex: number;
  triangleIndex: number;
  barycentric: Vec3;
  /** Canonical Bottom-Left UV (V=0 bottom, V=1 top) — 100% compatible with UnityGrab & vision_magic_brush.py */
  uv: Vec2;
  uvWrapped: Vec2;
  hasUv1: boolean;
  uv1: Vec2;
  meshName: string;
  meshAssetPath: string;
  materialName: string;
  materialAssetPath: string;
  shaderName: string;
  textures: TextureSlotsPassport;
  hasBaseColorPixel: boolean;
  /** Original full-resolution image dimensions on disk (never preview-scaled) */
  baseColorSize: Int2;
  /** Top-left PIL / OpenCV / Photoshop pixel */
  baseColorPixelTopLeft: Int2;
  /** Bottom-left Unity / Blender pixel */
  baseColorPixelBottomLeft: Int2;
  texelsPerMeter: number;
}

export interface SphereBrushPassport {
  hasBrush: boolean;
  centerWorld: Vec3;
  normalWorld: Vec3;
  radiusMeters: number;
  radiusPxEstimated: number;
  affectedParts: string[];
  affectedTriangles: number;
  uvBoundsMin?: Vec2;
  uvBoundsMax?: Vec2;
}

export interface AreaPassport {
  hasArea: boolean;
  screenRect: RectData;
  normalizedRect: RectData;
  partNames: string[];
}

export interface CameraPosePassport {
  valid: boolean;
  cameraName: string;
  position: Vec3;
  target: Vec3;
  rotationEuler: Vec3;
  forward: Vec3;
  fieldOfView: number;
  orthographic: boolean;
  orthographicSize: number;
  nearClip: number;
  farClip: number;
  aspect: number;
  captureWidth: number;
  captureHeight: number;
}

export interface PinRenderSnapshot {
  renderMode: string;
  channel: string | null;
  lightPreset: string;
  explode: number;
  clipName?: string;
  clipTime?: number;
}

export interface PinRecord {
  schemaVersion: 1;
  id: string;
  number: number;
  mode: PinMode;
  status: PinStatus;
  source: 'raylens_viewer';
  createdAtUtc: string;
  updatedAtUtc: string;
  sessionId: string;
  sessionLabel: string;
  note: string;
  resolutionNote: string;
  tags: PinTag[];

  // Asset & Part identity (compatible with UnityGrab objectName / hierarchyPath)
  modelPath: string;
  modelName: string;
  objectName: string;
  hierarchyPath: string;
  logicalRootPath: string;
  partNames?: string[];

  // Raycast hit & bounds
  hitType: 'mesh' | 'part' | 'area' | 'none';
  hasWorldHit: boolean;
  worldHitPoint: Vec3;
  worldHitNormal: Vec3;
  hitDistance: number;
  screenPoint: Vec2;
  normalizedScreenPoint: Vec2;
  hasBounds: boolean;
  boundsCenter: Vec3;
  boundsSize: Vec3;

  // Specialized passports
  uvHit: UvHitPassport;
  brush?: SphereBrushPassport;
  area?: AreaPassport;
  camera: CameraPosePassport;
  renderState?: PinRenderSnapshot;

  // Media paths relative to .raylens/
  beforeImagePath: string;
  zoomCropImagePath: string;
  afterImagePath: string;
  compareImagePath: string;
}

export interface PinSessionSummary {
  sessionId: string;
  sessionLabel: string;
  modelName: string;
  startedAtUtc: string;
  openCount: number;
  inProgressCount: number;
  fixedCount: number;
  approvedCount: number;
  wontFixCount: number;
  totalCount: number;
}

export interface PinCollection {
  schemaVersion: 1;
  nextPinNumber: number;
  nextSessionNumber: number;
  activeSessionId: string;
  activeSessionLabel: string;
  activeSessionStartedUtc: string;
  activeModelPath: string;
  projectRoot: string;
  updatedAtUtc: string;
  pins: PinRecord[];
}

export function isPinPendingWork(status: PinStatus): boolean {
  return status === 'open' || status === 'in_progress';
}

export function createEmptyUvHit(): UvHitPassport {
  return {
    hasUv: false,
    subMeshIndex: 0,
    triangleIndex: 0,
    barycentric: { x: 0, y: 0, z: 0 },
    uv: { x: 0, y: 0 },
    uvWrapped: { x: 0, y: 0 },
    hasUv1: false,
    uv1: { x: 0, y: 0 },
    meshName: '',
    meshAssetPath: '',
    materialName: '',
    materialAssetPath: '',
    shaderName: '',
    textures: {
      baseColor: '',
      normal: '',
      maskMap: '',
      metallic: '',
      roughness: '',
      occlusion: '',
      emission: '',
    },
    hasBaseColorPixel: false,
    baseColorSize: { x: 0, y: 0 },
    baseColorPixelTopLeft: { x: 0, y: 0 },
    baseColorPixelBottomLeft: { x: 0, y: 0 },
    texelsPerMeter: 0,
  };
}
