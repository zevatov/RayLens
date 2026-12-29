import { useEffect, useRef, useState } from 'preact/hooks';
import { Vector3 } from 'three';
import { ChevronLeft, ChevronRight, X } from 'lucide-preact';
import type {
  AssetManifest,
  CameraPresetName,
  FileViewerToolOutput,
  LiveStageState,
  OpenModelToolOutput,
  PinMode,
  PinRecord,
  PinStatus,
  PinTag,
  RecentModelEntry,
  ResolvedMaterialBinding,
  TextureQualityTier,
  WorkspaceModelEntry,
} from '@raylens/shared';
import { createEmptyUvHit } from '@raylens/shared';
import { McpAppBridge, type HostCapabilityFlags } from './app/McpAppBridge.js';
import { ThemeEngine, type ThemeUserOverride } from './app/ThemeEngine.js';
import type { AnimationStateSnapshot } from './engine/AnimationRig.js';
import type { SurfacePickHit } from './engine/BvhPicker.js';
import type { OutlinerPartItem } from './engine/ExplodeController.js';
import type { LightingSettings } from './engine/LightingRig.js';
import type { InspectorTextureEntry } from './engine/ModelLoader.js';
import { SceneManager, type ProjectedPinMarker, type SceneStatsSnapshot } from './engine/SceneManager.js';
import type { DisplayState } from './engine/ShaderModes.js';
import { AnimBar } from './ui/AnimBar.js';
import { DisplayDrawer } from './ui/DisplayDrawer.js';
import { FilePickerModal } from './ui/FilePickerModal.js';
import { HudOverlay } from './ui/HudOverlay.js';
import { OutlinerPanel } from './ui/OutlinerPanel.js';
import { PinDrawer } from './ui/PinDrawer.js';
import { RefSplitPanel } from './ui/RefSplitPanel.js';
import { TextureInspector } from './ui/TextureInspector.js';
import { TopBar, type ActiveDrawer } from './ui/TopBar.js';

const ALL_TAGS: PinTag[] = ['texture', 'geometry', 'uv', 'recolor', 'rig/anim', 'lighting'];

interface PendingPinDraft {
  mode: PinMode;
  hit?: SurfacePickHit;
  part?: OutlinerPartItem;
  areaRect?: { x: number; y: number; width: number; height: number };
  areaNormRect?: { x: number; y: number; width: number; height: number };
  areaParts?: string[];
  screenPoint: { x: number; y: number };
  normalizedScreenPoint: { x: number; y: number };
  beforePngBase64: string;
}

export function App() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SceneManager | null>(null);
  const themeRef = useRef<ThemeEngine | null>(null);
  const bridgeRef = useRef<McpAppBridge | null>(null);
  const isInViewportRef = useRef(true);

  const [capabilities, setCapabilities] = useState<HostCapabilityFlags>({
    connected: false,
    serverTools: false,
    canMessage: false,
    canUpdateContext: false,
    canOpenLinks: false,
    isInlineSurface: false,
  });
  const [prismDetected, setPrismDetected] = useState(false);
  const [themeOverride, setThemeOverride] = useState<ThemeUserOverride>('auto');

  const [manifest, setManifest] = useState<AssetManifest | null>(null);
  const [recentModels, setRecentModels] = useState<WorkspaceModelEntry[]>([]);
  const [projectRecentModels, setProjectRecentModels] = useState<RecentModelEntry[]>([]);
  const [allRecentModels, setAllRecentModels] = useState<RecentModelEntry[]>([]);
  const [workspaceRoot, setWorkspaceRoot] = useState('');
  const [activeProjectRoot, setActiveProjectRoot] = useState('');
  const [showFilePicker, setShowFilePicker] = useState(false);

  const [loadingStage, setLoadingStage] = useState<string | null>(null);
  const [loadingPct, setLoadingPct] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [liveStage, setLiveStage] = useState<LiveStageState | null>(null);
  const [textureWarnings, setTextureWarnings] = useState<string[]>([]);

  const [stats, setStats] = useState<SceneStatsSnapshot | null>(null);
  const [parts, setParts] = useState<OutlinerPartItem[]>([]);
  const [textures, setTextures] = useState<InspectorTextureEntry[]>([]);
  const [explode, setExplode] = useState(0);
  const [selectedPartUuid, setSelectedPartUuid] = useState<string | null>(null);
  const [lodIndex, setLodIndex] = useState(0);
  const [textureTier, setTextureTier] = useState<TextureQualityTier>('2k');
  const [refUrlsById, setRefUrlsById] = useState<Record<string, string>>({});
  const [refIndex, setRefIndex] = useState(0);
  const [followLive, setFollowLive] = useState(true);

  const [display, setDisplay] = useState<DisplayState>({
    renderMode: 'lit',
    channel: null,
    normalMapInSolid: true,
    wireframe: false,
    wireframeOnly: false,
    wireframeAlpha: 0.35,
  });
  const [lighting, setLighting] = useState<LightingSettings>({
    preset: 'unity_urp',
    sunAzimuth: 42,
    sunElevation: 48,
    intensity: 1,
    exposure: 1.05,
    shadows: true,
    toneMapping: 'aces',
    background: 'theme',
  });
  const [helpers, setHelpers] = useState({ showGrid: true, showBounds: false, showScaleRef: false });
  const [anim, setAnim] = useState<AnimationStateSnapshot>({
    hasRigOrAnim: false,
    clips: [],
    activeClipIndex: 0,
    playing: false,
    time: 0,
    duration: 0,
    speed: 1,
    loopMode: 'repeat',
    bindPose: false,
    skeletonVisible: false,
    bones: [],
  });

  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(null);
  const [activePinMode, setActivePinMode] = useState<PinMode | null>(null);
  const [pins, setPins] = useState<PinRecord[]>([]);
  const [projectedPins, setProjectedPins] = useState<ProjectedPinMarker[]>([]);
  const [pendingPin, setPendingPin] = useState<PendingPinDraft | null>(null);
  const [draftNote, setDraftNote] = useState('');
  const [draftTags, setDraftTags] = useState<PinTag[]>(['texture']);

  // Area marquee drag state
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const areaDragRef = useRef<{ active: boolean; sx: number; sy: number } | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);

  // Sync revisions for app_poll_state
  const pollRevRef = useRef({ assetRev: 1, themeRev: 0, cmdId: 0, pinsRev: 0, sessionSeq: 0 });
  const manifestRef = useRef<AssetManifest | null>(null);
  const pinsRef = useRef<PinRecord[]>([]);
  const textureTierRef = useRef<TextureQualityTier>('2k');
  const followLiveRef = useRef(true);
  const liveStageRef = useRef<LiveStageState | null>(null);
  const lastActivityTsRef = useRef(Date.now());
  const loadSeqRef = useRef(0);
  const refUrlsRef = useRef<Record<string, string>>({});
  manifestRef.current = manifest;
  pinsRef.current = pins;
  textureTierRef.current = textureTier;
  followLiveRef.current = followLive;
  liveStageRef.current = liveStage;
  refUrlsRef.current = refUrlsById;

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveStageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastLiveStageTsRef = useRef(0);

  const showToast = (msg: string, ms = 2600) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), ms);
  };

  const flashLiveStage = (next: LiveStageState | null) => {
    if (liveStageTimerRef.current) {
      clearTimeout(liveStageTimerRef.current);
      liveStageTimerRef.current = null;
    }
    if (!next || next.status === 'idle' || !next.label) {
      setLiveStage(null);
      return;
    }
    setLiveStage(next);
    if (next.status === 'synced') {
      liveStageTimerRef.current = setTimeout(() => {
        setLiveStage(null);
      }, 2800);
    }
  };

  const loadDemoProbe = () => {
    const sm = sceneRef.current;
    if (!sm) return;
    const bundle = sm.loader.createProceduralShowcaseBundle();
    const res = sm.mountBundle(bundle, { preserveCameraView: false });
    setManifest(null);
    setStats(res.stats);
    setParts(res.parts);
    setTextures(res.textures);
    setTextureWarnings([]);
    setAnim(res.anim);
    setShowFilePicker(false);
    setActiveDrawer((cur) => (cur === 'refs' ? null : cur));
    showToast('Loaded Optical Calibration Unit MK-II');
  };

  const ensureReferencePreview = async (
    targetManifest: AssetManifest,
    index = 0,
    autoOpenSplit = false
  ): Promise<string | null> => {
    const bridge = bridgeRef.current;
    const refs = targetManifest.references || [];
    if (!bridge || refs.length === 0) return null;
    const safeIdx = ((index % refs.length) + refs.length) % refs.length;
    const ref = refs[safeIdx];
    setRefIndex(safeIdx);

    const cached = refUrlsRef.current[ref.id];
    if (cached) {
      if (autoOpenSplit) {
        setActiveDrawer('refs');
      }
      return cached;
    }

    try {
      const res = await bridge.fetchTextureBlobUrl(targetManifest.assetId, ref.id, {
        kind: 'reference',
        maxSize: 1600,
        absPath: targetManifest.absPath,
      });
      setRefUrlsById((prev) => ({ ...prev, [ref.id]: res.blobUrl }));
      if (autoOpenSplit) {
        setActiveDrawer('refs');
      }
      return res.blobUrl;
    } catch {
      return null;
    }
  };

  const loadManifestIntoScene = async (
    nextManifest: AssetManifest,
    targetLod = 0,
    tierOverride?: TextureQualityTier,
    preserveCameraOverride?: boolean,
    liveUpdateKind?: 'geometry' | 'texture',
    isRecoveryRetry = false
  ) => {
    const sm = sceneRef.current;
    const bridge = bridgeRef.current;
    if (!sm || !bridge) return;

    // Pre-mesh pending session: show staging canvas + 2D reference immediately without trying to download bytes!
    if (nextManifest.pending) {
      setShowFilePicker(false);
      setLoadingStage(null);
      pollRevRef.current.assetRev = nextManifest.revision;
      if (nextManifest.references.length > 0) {
        void ensureReferencePreview(nextManifest, 0, false);
      }
      return;
    }

    const myLoadSeq = ++loadSeqRef.current;
    const effectiveTier = tierOverride ?? nextManifest.defaultTextureTier;
    const shouldPreserve = preserveCameraOverride ?? nextManifest.preserveCameraView;
    setTextureTier(effectiveTier);
    setLodIndex(targetLod);
    setLoadingStage(`Loading ${nextManifest.name}…`);
    setLoadingPct(5);

    try {
      const bundle = await sm.loader.loadFromManifest(
        nextManifest,
        targetLod,
        bridge,
        effectiveTier,
        (stage, pct) => {
          if (myLoadSeq !== loadSeqRef.current) return;
          setLoadingStage(stage);
          setLoadingPct(pct);
        }
      );
      if (myLoadSeq !== loadSeqRef.current) return;
      const res = sm.mountBundle(bundle, {
        preserveCameraView: shouldPreserve,
      });
      setStats(res.stats);
      setParts(res.parts);
      setTextures(res.textures);
      setTextureWarnings(bundle.warnings || []);
      setAnim(res.anim);
      setExplode(0);
      setShowFilePicker(false);
      pollRevRef.current.assetRev = nextManifest.revision;

      if (liveUpdateKind || shouldPreserve) {
        sm.triggerLiveSyncEffect(liveUpdateKind ?? 'geometry');
      }

      if (bundle.warnings && bundle.warnings.length > 0) {
        showToast(`${bundle.warnings.length} map warning(s) — inspect Maps panel`, 3600);
      } else if (nextManifest.conversionMessage) {
        showToast(nextManifest.conversionMessage, 2400);
      }
    } catch (err) {
      if (myLoadSeq !== loadSeqRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      // Seamless 1-shot self-healing after MCP server restart, re-export mtime change, or multi-tab replay
      if (!isRecoveryRetry && nextManifest.absPath && /Asset not active|No active asset|not found/i.test(msg)) {
        try {
          const refreshed = await bridge.openModelFromUi(nextManifest.absPath, {
            preserveCameraView: shouldPreserve,
            keepActiveSession: !followLiveRef.current,
          });
          if (myLoadSeq !== loadSeqRef.current) return;
          if (refreshed.manifest) {
            setManifest(refreshed.manifest);
            await loadManifestIntoScene(
              refreshed.manifest,
              targetLod,
              tierOverride,
              shouldPreserve,
              liveUpdateKind,
              true
            );
            return;
          }
        } catch {
          // fall through to user toast below
        }
      }
      showToast(`Load error: ${msg}`, 4500);
    } finally {
      if (myLoadSeq === loadSeqRef.current) {
        setLoadingStage(null);
      }
    }
  };

  const applyOpenModelResult = async (output: OpenModelToolOutput) => {
    lastActivityTsRef.current = Date.now();
    if (output.sessionSeq) pollRevRef.current.sessionSeq = output.sessionSeq;
    setRecentModels(output.recentModels || []);
    if (output.projectRecentModels) setProjectRecentModels(output.projectRecentModels);
    if (output.allRecentModels) setAllRecentModels(output.allRecentModels);
    setWorkspaceRoot(output.workspaceRoot || '');
    if (output.activeProjectRoot) setActiveProjectRoot(output.activeProjectRoot);
    setPins(output.pins || []);
    if (output.theme) {
      themeRef.current?.applyPrismProfile(output.theme);
      pollRevRef.current.themeRev = output.theme.revision;
    }

    if (!output.manifest) {
      setManifest(null);
      setShowFilePicker(true);
      return;
    }

    const prevManifest = manifestRef.current;
    const isSameLiveReload = Boolean(prevManifest && !prevManifest.pending && prevManifest.absPath === output.manifest.absPath);
    const transitionedFromPending = Boolean(prevManifest?.pending && !output.manifest.pending);
    setManifest(output.manifest);

    // Auto-fetch 2D concept reference (and auto-open 2D Ref drawer when agent explicitly passed referenceImage!)
    if (output.manifest.references.length > 0) {
      const shouldAutoSplit = Boolean(output.manifest.autoShowReference) && !output.manifest.pending;
      void ensureReferencePreview(output.manifest, 0, shouldAutoSplit);
    } else if (!isSameLiveReload) {
      setActiveDrawer((cur) => (cur === 'refs' ? null : cur));
    }

    await loadManifestIntoScene(
      output.manifest,
      0,
      undefined,
      transitionedFromPending ? false : undefined,
      isSameLiveReload || transitionedFromPending ? 'geometry' : undefined
    );

    if (output.liveStage && output.liveStage.label) {
      lastLiveStageTsRef.current = output.liveStage.updatedAt;
      flashLiveStage(output.liveStage);
    } else if (output.stageLabel) {
      flashLiveStage({
        status: output.manifest.pending ? 'running' : 'synced',
        label: output.stageLabel,
        kind: output.manifest.pending ? 'stage' : 'geometry',
        updatedAt: Date.now(),
      });
    } else if (isSameLiveReload || transitionedFromPending) {
      flashLiveStage({
        status: 'synced',
        label: `${output.manifest.name} updated`,
        kind: 'geometry',
        updatedAt: Date.now(),
      });
    }

    if (output.initialView && sceneRef.current && !output.manifest.pending) {
      const applied = sceneRef.current.applyControlPayload(output.initialView, output.pins || []);
      if (applied.display) setDisplay(applied.display);
      if (applied.lighting) setLighting(applied.lighting);
      if (applied.explode !== undefined) setExplode(applied.explode);
      if (applied.parts) setParts(applied.parts);
      if (applied.anim) setAnim(applied.anim);
    }
  };

  /** Antigravity custom `file` viewer handler (`antigravity-file://` + smart workspace companion upgrade). */
  const applyFileViewerResult = async (fvOut: FileViewerToolOutput) => {
    const sm = sceneRef.current;
    const bridge = bridgeRef.current;
    if (!sm || !bridge) return;

    const fv = fvOut.fileViewer;
    if (fvOut.theme) {
      themeRef.current?.applyPrismProfile(fvOut.theme);
      pollRevRef.current.themeRev = fvOut.theme.revision;
    }
    if (fvOut.workspaceRoot) setWorkspaceRoot(fvOut.workspaceRoot);
    if (fvOut.activeProjectRoot) setActiveProjectRoot(fvOut.activeProjectRoot);

    const myLoadSeq = ++loadSeqRef.current;
    setShowFilePicker(false);
    setLoadingStage(`Opening ${fv.name}…`);
    setLoadingPct(12);

    const tryUpgradeCandidate = async (
      cand: { absPath: string; isActive?: boolean }
    ): Promise<boolean> => {
      try {
        if (!cand.isActive) {
          setFollowLive(false);
          followLiveRef.current = false;
        }
        const full = await bridge.openModelFromUi(cand.absPath, {
          keepActiveSession: !cand.isActive,
        });
        if (myLoadSeq !== loadSeqRef.current) return true;
        await applyOpenModelResult(full);
        return true;
      } catch {
        return false;
      }
    };

    try {
      let bytes: Uint8Array | null = null;
      let readErr: unknown = null;
      try {
        const res = await bridge.readHostFileResource(fv.resourceUri);
        bytes = res.bytes;
      } catch (err) {
        readErr = err;
      }
      if (myLoadSeq !== loadSeqRef.current) return;

      // Smart companion upgrade: if exact byte size matches a workspace/active file,
      // upgrade to full RayLens manifest (Unity PBR textures, MaskMap, 2D Refs, Pins, Blender GLB cache, Live-Reload).
      const candidates = fv.diskCandidates || [];
      if (bytes) {
        const exactBySize = candidates.filter((c) => c.byteSize === bytes!.byteLength);
        const preferred =
          exactBySize.find((c) => c.isActive) ||
          (exactBySize.length === 1 ? exactBySize[0] : undefined);
        if (preferred) {
          const upgraded = await tryUpgradeCandidate(preferred);
          if (upgraded) return;
        }

        // Standalone raw-bytes load (works for ANY .glb/.gltf/.fbx/.obj/.stl anywhere on disk!)
        setFollowLive(false);
        followLiveRef.current = false;
        const bundle = await sm.loader.loadFromRawBytes(bytes, fv.format, fv.name, (stage, pct) => {
          if (myLoadSeq !== loadSeqRef.current) return;
          setLoadingStage(stage);
          setLoadingPct(pct);
        });
        if (myLoadSeq !== loadSeqRef.current) return;
        const res = sm.mountBundle(bundle, { preserveCameraView: false });
        const syntheticManifest: AssetManifest = {
          assetId: `file_${fv.name}_${bytes.byteLength}`,
          name: fv.name,
          absPath: '',
          relPath: fv.name,
          projectRoot: fvOut.activeProjectRoot || fvOut.workspaceRoot || '',
          format: fv.format,
          loadFormat: fv.format,
          byteSize: bytes.byteLength,
          loadByteSize: bytes.byteLength,
          convertedFromFbx: false,
          conversionStatus: 'direct',
          blenderAvailable: false,
          loaderMode: 'auto',
          defaultTextureTier: 'native',
          revision: 1,
          preserveCameraView: false,
          stats: {
            triangles: res.stats.triangles,
            vertices: res.stats.vertices,
            meshes: res.stats.meshes,
            materials: res.stats.materials,
            bones: res.stats.bones,
            animations: res.anim.clips.map((c) => c.name),
          },
          materials: [],
          textures: [],
          references: [],
          lods: [],
          openPinCount: 0,
          totalPinCount: 0,
        };
        setManifest(syntheticManifest);
        setPins([]);
        setStats(res.stats);
        setParts(res.parts);
        setTextures(res.textures);
        setTextureWarnings(bundle.warnings || []);
        setAnim(res.anim);
        setExplode(0);
        setActiveDrawer((cur) => (cur === 'refs' ? null : cur));
        return;
      }

      // Fallback when host resources/read fails (e.g., > 10 MiB file): stream from matched disk candidate via chunked MCP
      if (candidates.length > 0) {
        const fallback = candidates.find((c) => c.isActive) || candidates[0];
        const upgraded = await tryUpgradeCandidate(fallback);
        if (upgraded) return;
      }

      const msg = readErr instanceof Error ? readErr.message : 'Unable to read 3D file resource';
      showToast(`File viewer error: ${msg}`, 4500);
    } finally {
      if (myLoadSeq === loadSeqRef.current) {
        setLoadingStage(null);
      }
    }
  };

  // Boot Three.js + ThemeEngine + MCP App Bridge
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const themeEngine = new ThemeEngine();
    const sm = new SceneManager(el);
    const bridge = new McpAppBridge(themeEngine);

    themeRef.current = themeEngine;
    sceneRef.current = sm;
    bridgeRef.current = bridge;

    const syncCanvasTheme = () => {
      const eff = themeEngine.getEffectiveState();
      setPrismDetected(eff.prismDetected);
      const bg = getComputedStyle(document.documentElement)
        .getPropertyValue('--rl-bg-canvas')
        .trim();
      sm.lighting.setThemeColors(eff.theme, bg || (eff.theme === 'light' ? '#eef3fa' : '#0b0c10'));
      sm.markDirty();
    };
    const offTheme = themeEngine.onChange(syncCanvasTheme);
    syncCanvasTheme();

    sm.setOnFrame((a) => setAnim(a));

    // Reproject 3D pins when camera moves (throttled to <= 1 RAF, zero work when no pins)
    let pinProjRaf = 0;
    const onCamChange = () => {
      if (pinsRef.current.length === 0 || pinProjRaf) return;
      pinProjRaf = requestAnimationFrame(() => {
        pinProjRaf = 0;
        if (pinsRef.current.length > 0) {
          setProjectedPins(sm.projectPinsToScreen(pinsRef.current));
        }
      });
    };
    sm.controls.addEventListener('change', onCamChange);

    bridge.setHandlers({
      onCapabilities: (caps) => setCapabilities(caps),
      onFileViewer: (fvOut) => {
        void applyFileViewerResult(fvOut);
      },
      onToolInput: (args) => {
        if (args.file && typeof (args.file as { name?: unknown }).name === 'string') {
          setLoadingStage(`Opening ${(args.file as { name: string }).name}…`);
          setLoadingPct(6);
        }
        if (typeof args.stageLabel === 'string' && args.stageLabel.trim()) {
          flashLiveStage({
            status: 'running',
            label: args.stageLabel.trim(),
            kind: 'stage',
            updatedAt: Date.now(),
          });
        }
        if (typeof args.liveStatus === 'string') {
          flashLiveStage(
            args.liveStatus.trim()
              ? { status: 'running', label: args.liveStatus.trim(), kind: 'stage', updatedAt: Date.now() }
              : null
          );
        }
        if (typeof args.path === 'string' && args.path) {
          setLoadingStage(`Preparing ${args.path.split('/').pop()}…`);
          setLoadingPct(4);
        }
      },
      onToolResult: (openOut, raw) => {
        if (openOut) {
          void applyOpenModelResult(openOut);
        } else if (raw.control && sceneRef.current) {
          const ctrl = raw.control as Record<string, unknown>;
          if ('liveStatus' in ctrl) {
            const ls = typeof ctrl.liveStatus === 'string' ? ctrl.liveStatus.trim() : '';
            flashLiveStage(
              ls ? { status: 'running', label: ls, kind: 'stage', updatedAt: Date.now() } : null
            );
          }
          const applied = sceneRef.current.applyControlPayload(
            ctrl,
            pinsRef.current
          );
          if (applied.display) setDisplay(applied.display);
          if (applied.lighting) setLighting(applied.lighting);
          if (applied.explode !== undefined) setExplode(applied.explode);
          if (applied.parts) setParts(applied.parts);
          if (applied.anim) setAnim(applied.anim);
        }
      },
    });

    void bridge.connect().then((caps) => {
      if (!caps.connected) {
        // Standalone browser preview / README media capture mode
        loadDemoProbe();
      }
    });

    // Expose safe local demo controller on window for headless README screenshot/GIF automation
    (window as unknown as Record<string, unknown>).__RAYLENS_DEMO__ = {
      setTheme: (patch: Record<string, unknown>) => {
        window.postMessage({ type: 'ag-prism-workbench-sync', ...patch }, '*');
      },
      setControl: (payload: Record<string, unknown>) => {
        const applied = sm.applyControlPayload(payload, pinsRef.current);
        if (applied.display) setDisplay(applied.display);
        if (applied.lighting) setLighting(applied.lighting);
        if (applied.explode !== undefined) setExplode(applied.explode);
        if (applied.parts) setParts(applied.parts);
        if (applied.anim) setAnim(applied.anim);
      },
      setDrawer: (d: ActiveDrawer) => setActiveDrawer(d),
      setRefSplitDemo: (url: string | null, extraUrls?: Record<string, string>) => {
        if (extraUrls) setRefUrlsById((prev) => ({ ...prev, ...extraUrls }));
        else if (url && manifestRef.current?.references[0]) {
          const id = manifestRef.current.references[0].id;
          setRefUrlsById((prev) => ({ ...prev, [id]: url }));
        }
        setActiveDrawer(url ? 'refs' : null);
      },
      setPinMode: (m: PinMode | null) => setActivePinMode(m),
      showSphereDemo: (x: number, y: number, z: number, r: number) => {
        sm.picker.setBrushRadius(r);
        sm.picker.showBrushAt(new Vector3(x, y, z), new Vector3(0, 0.2, 1));
        sm.markDirty();
      },
      hideSphereDemo: () => {
        sm.picker.hideBrush();
        sm.markDirty();
      },
      setPinsDemo: (demoPins: PinRecord[]) => {
        setPins(demoPins);
        setProjectedPins(sm.projectPinsToScreen(demoPins));
      },
      setCameraDemo: (pos: [number, number, number], target: [number, number, number]) => {
        sm.camera.position.set(pos[0], pos[1], pos[2]);
        sm.controls.target.set(target[0], target[1], target[2]);
        sm.controls.update();
        sm.camera.updateMatrixWorld();
        if (pinsRef.current.length > 0) {
          setProjectedPins(sm.projectPinsToScreen(pinsRef.current));
        }
        sm.markDirty();
      },
      loadDemo: () => loadDemoProbe(),
      getRenderCount: () => sm.renderCount,
      setThemeOverride: (mode: ThemeUserOverride) => {
        themeEngine.setUserOverride(mode);
        setThemeOverride(mode);
      },
      triggerLiveSync: (kind: 'geometry' | 'texture' = 'geometry', label?: string) => {
        sm.triggerLiveSyncEffect(kind);
        if (label) {
          flashLiveStage({ status: 'synced', label, kind, updatedAt: Date.now() });
        }
      },
      setLiveStageDemo: (stage: LiveStageState | null) => flashLiveStage(stage),
      openPickerDemo: (data?: {
        models?: WorkspaceModelEntry[];
        projectRecentModels?: RecentModelEntry[];
        allRecentModels?: RecentModelEntry[];
        activeProjectRoot?: string;
      }) => {
        if (data?.models) setRecentModels(data.models);
        if (data?.projectRecentModels) setProjectRecentModels(data.projectRecentModels);
        if (data?.allRecentModels) setAllRecentModels(data.allRecentModels);
        if (data?.activeProjectRoot) setActiveProjectRoot(data.activeProjectRoot);
        setShowFilePicker(true);
      },
      loadTestAsset: async (manifestObj: AssetManifest, modelBytesB64: string, texDataUrls: Record<string, { url: string; width: number; height: number }>) => {
        const bin = atob(modelBytesB64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const mockBridge = {
          fetchAssetBytes: async () => ({ bytes, format: manifestObj.loadFormat }),
          fetchTextureBlobUrl: async (_aid: string, tid: string) => {
            const entry = texDataUrls[tid];
            return { blobUrl: entry.url, width: entry.width, height: entry.height };
          },
        } as unknown as McpAppBridge;
        const bundle = await sm.loader.loadFromManifest(manifestObj, 0, mockBridge, 'native');
        const res = sm.mountBundle(bundle, { preserveCameraView: false });
        setManifest(manifestObj);
        setStats(res.stats);
        setParts(res.parts);
        setTextures(res.textures);
        setAnim(res.anim);
        const meshDebug: Array<Record<string, unknown>> = [];
        bundle.root.traverse((o) => {
          if ((o as unknown as { isMesh?: boolean }).isMesh) {
            const m = (o as unknown as { material: unknown }).material as { name?: string; color?: { getHexString: () => string }; map?: unknown; normalMap?: unknown; metalness?: number; roughness?: number };
            const list = Array.isArray(m) ? m : [m];
            meshDebug.push({
              mesh: o.name,
              mats: list.map((x) => ({
                name: x?.name,
                color: x?.color?.getHexString?.(),
                hasMap: Boolean(x?.map),
                mapImg: Boolean((x?.map as { image?: unknown } | undefined)?.image),
                hasNorm: Boolean(x?.normalMap),
                metalness: x?.metalness,
                roughness: x?.roughness,
                binding: bundle.materialMeta.get((x as { uuid?: string })?.uuid || '')?.binding?.name || null,
              })),
            });
          }
        });
        return { stats: res.stats, meshDebug };
      },
    };

    return () => {
      if (pinProjRaf) cancelAnimationFrame(pinProjRaf);
      offTheme();
      sm.controls.removeEventListener('change', onCamChange);
      themeEngine.dispose();
      sm.dispose();
    };
  }, []);

  // Re-project pin markers whenever pins change
  useEffect(() => {
    if (sceneRef.current) {
      setProjectedPins(sceneRef.current.projectPinsToScreen(pins));
    }
  }, [pins]);

  // Adaptive Meshy-speed app_poll_state loop (250ms while active/building, 700ms normal, 1800ms quiet idle; paused when tab hidden!)
  useEffect(() => {
    if (!capabilities.connected) return;
    let disposed = false;
    let busy = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const getNextIntervalMs = () => {
      const isHot =
        liveStageRef.current?.status === 'running' ||
        Boolean(manifestRef.current?.pending) ||
        Date.now() - lastActivityTsRef.current < 15_000;
      if (isHot) return 250;
      if (Date.now() - lastActivityTsRef.current < 60_000) return 700;
      return 1800;
    };

    const scheduleNext = (delayMs?: number) => {
      if (disposed) return;
      if (timerId) clearTimeout(timerId);
      timerId = setTimeout(() => void runPoll(), delayMs ?? getNextIntervalMs());
    };

    const runPoll = async () => {
      if (disposed) return;
      if (busy || document.visibilityState !== 'visible' || !isInViewportRef.current) {
        scheduleNext();
        return;
      }
      const bridge = bridgeRef.current;
      const sm = sceneRef.current;
      if (!bridge || !sm) {
        scheduleNext();
        return;
      }
      busy = true;
      try {
        const poll = await bridge.pollState({
          assetId: manifestRef.current?.assetId,
          lastAssetRev: pollRevRef.current.assetRev,
          lastThemeRev: pollRevRef.current.themeRev,
          lastCmdId: pollRevRef.current.cmdId,
          lastPinsRev: pollRevRef.current.pinsRev,
          lastSessionSeq: pollRevRef.current.sessionSeq,
          followLive: followLiveRef.current,
        });

        if (poll.sessionSeq) pollRevRef.current.sessionSeq = poll.sessionSeq;

        if (poll.theme && poll.themeRevision > pollRevRef.current.themeRev) {
          pollRevRef.current.themeRev = poll.themeRevision;
          themeRef.current?.applyPrismProfile(poll.theme);
        }

        if (poll.pins && poll.pinsRevision > pollRevRef.current.pinsRev) {
          pollRevRef.current.pinsRev = poll.pinsRevision;
          setPins(poll.pins);
        }

        // Live-stage status updates from control_view({ liveStatus }) or .raylens/live_stage.json
        if (poll.liveStage && poll.liveStage.updatedAt > lastLiveStageTsRef.current) {
          lastLiveStageTsRef.current = poll.liveStage.updatedAt;
          lastActivityTsRef.current = Date.now();
          flashLiveStage(poll.liveStage);
        }

        // CRITICAL FIX: Instant cross-tab & pending->live model switch!
        if (poll.assetSwitched && poll.manifest) {
          lastActivityTsRef.current = Date.now();
          const prevM = manifestRef.current;
          const samePath = Boolean(prevM && !prevM.pending && prevM.absPath === poll.manifest.absPath);
          const promoted = Boolean(prevM?.pending && !poll.manifest.pending);
          pollRevRef.current.assetRev = poll.assetRevision;
          setManifest(poll.manifest);
          if (poll.pins) setPins(poll.pins);

          if (poll.manifest.references.length > 0) {
            const shouldAutoSplit = Boolean(poll.manifest.autoShowReference) && !poll.manifest.pending;
            void ensureReferencePreview(poll.manifest, 0, shouldAutoSplit);
          } else if (!samePath) {
            setActiveDrawer((cur) => (cur === 'refs' ? null : cur));
          }

          await loadManifestIntoScene(
            poll.manifest,
            0,
            undefined,
            samePath ? true : promoted ? false : poll.manifest.preserveCameraView,
            'geometry'
          );
          if (!poll.manifest.pending) {
            flashLiveStage({
              status: 'synced',
              label: poll.liveStage?.label || `Live · ${poll.manifest.name}`,
              kind: 'geometry',
              updatedAt: Date.now(),
            });
          }
        } else if (poll.assetChangeKind && poll.assetChangeKind !== 'none' && poll.manifest) {
          // Live-reload on disk edits with preserveCameraView = true + holographic scan-wave!
          lastActivityTsRef.current = Date.now();
          pollRevRef.current.assetRev = poll.assetRevision;
          if (poll.assetChangeKind === 'texture' && (poll.changedTextureIds?.length ?? 0) > 0) {
            setManifest(poll.manifest);
            const updatedTex = await sm.hotReloadTextures(
              poll.manifest,
              poll.changedTextureIds!,
              bridge,
              textureTierRef.current
            );
            setTextures(updatedTex);
            flashLiveStage({
              status: 'synced',
              label: 'Textures hot-reloaded · camera preserved',
              kind: 'texture',
              updatedAt: Date.now(),
            });
          } else {
            if ((poll.changedTextureIds?.length ?? 0) > 0) {
              sm.loader.invalidateTextureCache(poll.changedTextureIds);
            }
            setManifest(poll.manifest);
            await loadManifestIntoScene(poll.manifest, lodIndex, textureTierRef.current, true, 'geometry');
            flashLiveStage({
              status: 'synced',
              label: 'Model synced from disk · camera preserved',
              kind: 'geometry',
              updatedAt: Date.now(),
            });
          }
        }

        // Execute queued commands from control_view / capture_view / resolve_pin
        for (const cmd of poll.commands) {
          lastActivityTsRef.current = Date.now();
          if (cmd.id > pollRevRef.current.cmdId) pollRevRef.current.cmdId = cmd.id;
          if (cmd.type === 'control_view') {
            if ('liveStatus' in cmd.payload) {
              const ls = typeof cmd.payload.liveStatus === 'string' ? cmd.payload.liveStatus.trim() : '';
              flashLiveStage(
                ls ? { status: 'running', label: ls, kind: 'stage', updatedAt: Date.now() } : null
              );
            }
            const applied = sm.applyControlPayload(cmd.payload, pinsRef.current);
            if (applied.display) setDisplay(applied.display);
            if (applied.lighting) setLighting(applied.lighting);
            if (applied.explode !== undefined) setExplode(applied.explode);
            if (applied.parts) setParts(applied.parts);
            if (applied.anim) setAnim(applied.anim);
            if (cmd.payload.lodIndex !== undefined && manifestRef.current) {
              void loadManifestIntoScene(manifestRef.current, cmd.payload.lodIndex, textureTierRef.current, true);
            }
          } else if (cmd.type === 'capture_view') {
            const req = cmd.payload;
            const prevCam = sm.getCameraPosePassport();
            if (req.camera) {
              sm.applyCameraPose(req.camera, false);
            } else if (req.preset) {
              sm.setCameraPreset(req.preset, false);
            }
            const pngBase64 = sm.captureCanvasPngBase64({ width: req.width, height: req.height });
            if (req.camera || req.preset) {
              sm.applyCameraPose({ position: prevCam.position, target: prevCam.target, fov: prevCam.fieldOfView }, false);
            }
            await bridge.saveCapture({
              requestId: req.requestId,
              pinId: req.pinId,
              kind: req.kind,
              pngBase64,
            });
          } else if (cmd.type === 'pin_status_changed') {
            setPins((prev) =>
              prev.map((p) =>
                p.id === cmd.payload.pinId
                  ? {
                      ...p,
                      status: cmd.payload.status,
                      resolutionNote: cmd.payload.resolutionNote ?? p.resolutionNote,
                      compareImagePath: cmd.payload.compareImagePath ?? p.compareImagePath,
                    }
                  : p
              )
            );
          }
        }
      } catch {
        // transient poll error ignored
      } finally {
        busy = false;
        scheduleNext();
      }
    };

    const onVisChange = () => {
      if (document.visibilityState === 'visible' && isInViewportRef.current) {
        lastActivityTsRef.current = Date.now();
        scheduleNext(60);
      }
    };
    document.addEventListener('visibilitychange', onVisChange);

    // Pause polling on inline chat cards when scrolled off-screen to preserve 0% idle CPU
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined' && rootRef.current) {
      io = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((e) => e.isIntersecting);
          isInViewportRef.current = visible;
          if (visible && document.visibilityState === 'visible') {
            lastActivityTsRef.current = Date.now();
            scheduleNext(80);
          }
        },
        { threshold: 0.01 }
      );
      io.observe(rootRef.current);
    }

    scheduleNext(200);

    return () => {
      disposed = true;
      if (timerId) clearTimeout(timerId);
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [capabilities.connected, lodIndex]);

  // Keyboard shortcuts: [1][2][3][4], Esc, Space, W, C, R
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') {
          setPendingPin(null);
        }
        return;
      }

      if (e.key === '1') setActivePinMode((m) => (m === 'point' ? null : 'point'));
      else if (e.key === '2') setActivePinMode((m) => (m === 'sphere' ? null : 'sphere'));
      else if (e.key === '3') setActivePinMode((m) => (m === 'part' ? null : 'part'));
      else if (e.key === '4') setActivePinMode((m) => (m === 'area' ? null : 'area'));
      else if (e.key === 'Escape') {
        setActivePinMode(null);
        setPendingPin(null);
        sceneRef.current?.picker.hideBrush();
        sceneRef.current?.markDirty();
      } else if (e.key === ' ') {
        if (anim.clips.length > 0 && sceneRef.current) {
          e.preventDefault();
          sceneRef.current.animRig.setPlaying(!anim.playing);
          setAnim(sceneRef.current.animRig.getState());
          sceneRef.current.markDirty();
        }
      } else if (e.key.toLowerCase() === 'w') {
        updateDisplay({ wireframe: !display.wireframe, wireframeOnly: false });
      } else if (e.key.toLowerCase() === 'c') {
        updateDisplay({ renderMode: display.renderMode === 'clay' ? 'lit' : 'clay', channel: null });
      } else if (e.key.toLowerCase() === 'r') {
        sceneRef.current?.setCameraPreset('reset', true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [anim.clips.length, anim.playing, display.wireframe, display.renderMode]);

  // Toggle orbit controls in Area Box mode & hide brush when leaving Sphere mode
  useEffect(() => {
    const sm = sceneRef.current;
    if (!sm) return;
    sm.controls.enabled = activePinMode !== 'area';
    if (activePinMode !== 'sphere') {
      sm.picker.hideBrush();
      sm.markDirty();
    }
  }, [activePinMode]);

  const updateDisplay = (patch: Partial<DisplayState>) => {
    const sm = sceneRef.current;
    if (!sm) return;
    sm.shaders.update(patch, sm.getBundle()?.root ?? null);
    setDisplay(sm.shaders.getState());
    sm.markDirty();
  };

  const updateLighting = (patch: Partial<LightingSettings>) => {
    const sm = sceneRef.current;
    if (!sm) return;
    sm.lighting.update(patch);
    setLighting(sm.lighting.getSettings());
    sm.markShadowDirty();
  };

  const updateHelpers = (patch: { showGrid?: boolean; showBounds?: boolean; showScaleRef?: boolean }) => {
    const sm = sceneRef.current;
    if (!sm) return;
    sm.setHelpers(patch);
    setHelpers(sm.getHelpersState());
  };

  // Pointer handlers on WebGL stage for [1] Point, [2] 3D Sphere Brush, [3] Part Select, [4] Area Box
  const handleStagePointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };

    if (activePinMode === 'area' && stageRef.current) {
      const rect = stageRef.current.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      areaDragRef.current = { active: true, sx, sy };
      setMarquee({ x: sx, y: sy, w: 0, h: 0 });
    }
  };

  const handleStagePointerMove = (e: PointerEvent) => {
    const sm = sceneRef.current;
    if (!sm || !stageRef.current) return;

    if (activePinMode === 'area' && areaDragRef.current?.active) {
      const rect = stageRef.current.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setMarquee({
        x: Math.min(areaDragRef.current.sx, cx),
        y: Math.min(areaDragRef.current.sy, cy),
        w: Math.abs(cx - areaDragRef.current.sx),
        h: Math.abs(cy - areaDragRef.current.sy),
      });
      return;
    }

    if (activePinMode === 'sphere') {
      const hit = sm.pickAtClientCoords(e.clientX, e.clientY);
      if (hit) {
        sm.picker.showBrushAt(hit.worldPoint, hit.worldNormal);
      } else {
        sm.picker.hideBrush();
      }
      sm.markDirty();
    }
  };

  const handleStagePointerUp = (e: PointerEvent) => {
    const sm = sceneRef.current;
    const stage = stageRef.current;
    if (!sm || !stage || !activePinMode) return;

    if (activePinMode === 'area' && areaDragRef.current?.active) {
      areaDragRef.current = null;
      const rect = stage.getBoundingClientRect();
      const m = marquee;
      setMarquee(null);
      if (!m || m.w < 10 || m.h < 10) return;

      const normRect = {
        x: m.x / rect.width,
        y: m.y / rect.height,
        width: m.w / rect.width,
        height: m.h / rect.height,
      };
      const areaParts = sm.picker.collectMeshesInScreenRect(normRect, sm.camera);
      const beforePngBase64 = sm.captureCanvasPngBase64();
      setPendingPin({
        mode: 'area',
        areaRect: { x: m.x, y: m.y, width: m.w, height: m.h },
        areaNormRect: normRect,
        areaParts,
        screenPoint: { x: m.x + m.w / 2, y: m.y + m.h / 2 },
        normalizedScreenPoint: { x: normRect.x + normRect.width / 2, y: normRect.y + normRect.height / 2 },
        beforePngBase64,
      });
      setDraftNote('');
      setDraftTags(['geometry']);
      return;
    }

    // Ignore orbit drags (> 6px movement)
    const down = pointerDownPosRef.current;
    pointerDownPosRef.current = null;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) return;

    const hit = sm.pickAtClientCoords(e.clientX, e.clientY);
    if (!hit) return;

    const rect = stage.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (activePinMode === 'part') {
      sm.explode.highlightPart(hit.mesh.uuid);
      setSelectedPartUuid(hit.mesh.uuid);
      sm.markDirty();
    }

    const beforePngBase64 = sm.captureCanvasPngBase64({ hideHelpers: activePinMode !== 'sphere' });
    setPendingPin({
      mode: activePinMode,
      hit,
      screenPoint: { x: sx, y: sy },
      normalizedScreenPoint: { x: sx / rect.width, y: sy / rect.height },
      beforePngBase64,
    });
    setDraftNote('');
    setDraftTags(activePinMode === 'sphere' ? ['texture', 'uv'] : activePinMode === 'part' ? ['geometry'] : ['texture']);
  };

  const handleStageWheel = (e: WheelEvent) => {
    const sm = sceneRef.current;
    if (!sm || activePinMode !== 'sphere') return;
    // In 3D Sphere Brush mode [2], Shift+Wheel (or bare Wheel while brush visible) scales sphere radius!
    if (e.shiftKey || sm.picker.brushGroup.visible) {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      sm.picker.setBrushRadius(sm.picker.getBrushRadius() * factor);
      sm.markDirty();
      showToast(`3D Brush Radius: ${sm.picker.getBrushRadius().toFixed(3)} m`, 1200);
    }
  };

  const handleCommitPin = async () => {
    const sm = sceneRef.current;
    const bridge = bridgeRef.current;
    if (!sm || !pendingPin) return;

    const cam = sm.getCameraPosePassport();
    const hit = pendingPin.hit;
    const part = pendingPin.part;
    const modelPath = manifest?.relPath || 'DemoProbe';
    const modelName = manifest?.name || 'DemoProbe';

    const brush =
      pendingPin.mode === 'sphere' && hit ? sm.picker.computeSphereBrushPassport(hit) : undefined;

    const pinPayload: Record<string, unknown> = {
      mode: pendingPin.mode,
      status: 'open',
      note: draftNote.trim() || `${pendingPin.mode} review note`,
      tags: draftTags,
      modelPath,
      modelName,
      objectName: hit?.objectName || part?.name || (pendingPin.areaParts?.[0] ?? modelName),
      hierarchyPath: hit?.hierarchyPath || part?.hierarchyPath || modelName,
      logicalRootPath: modelName,
      partNames: pendingPin.areaParts ?? (part ? [part.name] : hit ? [hit.objectName] : []),
      hitType: pendingPin.mode === 'area' ? 'area' : pendingPin.mode === 'part' ? 'part' : 'mesh',
      hasWorldHit: Boolean(hit),
      worldHitPoint: hit ? { x: hit.worldPoint.x, y: hit.worldPoint.y, z: hit.worldPoint.z } : { x: 0, y: 0, z: 0 },
      worldHitNormal: hit ? { x: hit.worldNormal.x, y: hit.worldNormal.y, z: hit.worldNormal.z } : { x: 0, y: 1, z: 0 },
      hitDistance: hit?.distance ?? 0,
      screenPoint: pendingPin.screenPoint,
      normalizedScreenPoint: pendingPin.normalizedScreenPoint,
      hasBounds: false,
      boundsCenter: { x: 0, y: 0, z: 0 },
      boundsSize: { x: 0, y: 0, z: 0 },
      uvHit: hit?.uvHit ?? createEmptyUvHit(),
      ...(brush ? { brush } : {}),
      ...(pendingPin.areaRect && pendingPin.areaNormRect
        ? {
            area: {
              hasArea: true,
              screenRect: pendingPin.areaRect,
              normalizedRect: pendingPin.areaNormRect,
              partNames: pendingPin.areaParts ?? [],
            },
          }
        : {}),
      camera: cam,
      renderState: {
        renderMode: display.renderMode,
        channel: display.channel,
        lightPreset: lighting.preset,
        explode,
        clipName: anim.clips[anim.activeClipIndex]?.name,
        clipTime: anim.time,
      },
    };

    if (capabilities.connected && bridge) {
      try {
        const saved = await bridge.savePin(pinPayload, pendingPin.beforePngBase64);
        pollRevRef.current.pinsRev = saved.pinsRevision;
        setPins((prev) => [...prev, saved.pin]);
        showToast(`Saved ${saved.pin.id} to .raylens/`);
      } catch (err) {
        showToast(`Pin save failed: ${err instanceof Error ? err.message : String(err)}`, 4000);
      }
    } else {
      // Standalone local demo mode
      const num = pins.length + 1;
      const localPin: PinRecord = {
        ...(pinPayload as unknown as PinRecord),
        schemaVersion: 1,
        id: `pin_${String(num).padStart(3, '0')}`,
        number: num,
        source: 'raylens_viewer',
        createdAtUtc: new Date().toISOString(),
        updatedAtUtc: new Date().toISOString(),
        sessionId: 'session_001',
        sessionLabel: 'Demo',
        resolutionNote: '',
        beforeImagePath: '',
        zoomCropImagePath: '',
        afterImagePath: '',
        compareImagePath: '',
      };
      setPins((prev) => [...prev, localPin]);
      showToast(`Created ${localPin.id}`);
    }

    setPendingPin(null);
    setActivePinMode(null);
    setActiveDrawer('pins');
  };

  const handleFocusPin = (pin: PinRecord) => {
    const sm = sceneRef.current;
    if (!sm) return;
    if (pin.camera?.valid) {
      sm.applyCameraPose(
        { position: pin.camera.position, target: pin.camera.target, fov: pin.camera.fieldOfView },
        true
      );
    }
  };

  const handleVerifyPin = async (pin: PinRecord) => {
    const sm = sceneRef.current;
    const bridge = bridgeRef.current;
    if (!sm || !bridge || !capabilities.connected) {
      showToast('BEFORE | AFTER capture requires connected MCP server');
      return;
    }
    if (pin.camera?.valid) {
      sm.applyCameraPose(
        { position: pin.camera.position, target: pin.camera.target, fov: pin.camera.fieldOfView },
        false
      );
    }
    const afterPngBase64 = sm.captureCanvasPngBase64();
    const res = await bridge.saveCapture({ pinId: pin.id, kind: 'after', pngBase64: afterPngBase64 });
    if (res.pin) {
      setPins((prev) => prev.map((p) => (p.id === res.pin!.id ? res.pin! : p)));
      showToast(`Stitched BEFORE | AFTER for ${pin.id}`);
    }
  };

  const handleOpenInSidePane = async () => {
    const bridge = bridgeRef.current;
    const m = manifestRef.current;
    if (!bridge || !m) {
      showToast('Open side panel: Cmd+Shift+B → + → RayLens 3D', 3200);
      return;
    }
    const targetFile = !m.pending && m.absPath ? m.absPath : m.references?.[0]?.absPath || '';
    if (!targetFile) {
      showToast('Waiting for first export — or press Cmd+Shift+B → + → RayLens 3D', 3200);
      return;
    }
    const ok = await bridge.openFileInHostAuxPane(targetFile);
    if (ok) {
      showToast(`Opened ${!m.pending ? m.name : '2D Ref'} in Right Side Pane`, 2200);
    } else {
      showToast('Open side panel: Cmd+Shift+B → + → RayLens 3D', 3200);
    }
  };

  const openPinCount = pins.filter((p) => p.status === 'open' || p.status === 'in_progress').length;

  return (
    <div ref={rootRef} class="rl-root">
      {/* Top Glass Bar (Non-overlapping chrome header so 2D Ref Split & Drawers never clip under it) */}
      <TopBar
        manifest={manifest}
        activePinMode={activePinMode}
        activeDrawer={activeDrawer}
        openPinCount={openPinCount}
        lodIndex={lodIndex}
        textureTier={textureTier}
        followLive={followLive}
        refCount={manifest?.references.length ?? 0}
        isInline={capabilities.isInlineSurface}
        onOpenInSidePane={() => void handleOpenInSidePane()}
        onOpenFilePicker={() => {
          setShowFilePicker(true);
          if (capabilities.connected && bridgeRef.current) {
            void bridgeRef.current
              .listWorkspaceFiles()
              .then((res) => {
                setRecentModels(res.models || []);
                setProjectRecentModels(res.projectRecentModels || []);
                setAllRecentModels(res.allRecentModels || []);
                setWorkspaceRoot(res.workspaceRoot || '');
                setActiveProjectRoot(res.activeProjectRoot || res.workspaceRoot || '');
              })
              .catch(() => {});
          }
        }}
        onToggleFollowLive={() => {
          const next = !followLive;
          setFollowLive(next);
          if (next) lastActivityTsRef.current = Date.now();
          showToast(next ? 'Live Follow ON — auto-syncing with AI builds' : 'Live Follow paused', 1800);
        }}
        onTogglePinMode={(m) => setActivePinMode((cur) => (cur === m ? null : m))}
        onToggleDrawer={(d) => setActiveDrawer((cur) => (cur === d ? null : d))}
        onSelectLod={(idx) => {
          if (manifest) void loadManifestIntoScene(manifest, idx, textureTier, true);
        }}
        onChangeTextureTier={(t) => {
          if (manifest) void loadManifestIntoScene(manifest, lodIndex, t, true);
        }}
      />

      <div class="rl-stage">
        {/* Main 3D WebGL Canvas Stage (owns HUD, Gizmo, AnimBar & Pin Composer so they never cover 2D Ref split) */}
        <div
          ref={stageRef}
          class={`rl-canvas-wrap ${activePinMode ? 'pin-mode-active' : ''}`}
          onPointerDown={(e) => handleStagePointerDown(e as unknown as PointerEvent)}
          onPointerMove={(e) => handleStagePointerMove(e as unknown as PointerEvent)}
          onPointerUp={(e) => handleStagePointerUp(e as unknown as PointerEvent)}
          onWheelCapture={(e) => handleStageWheel(e as unknown as WheelEvent)}
        >
          {/* Projected 3D Pin Markers */}
          <div class="rl-pin-layer">
            {projectedPins
              .filter((m) => m.visible)
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  class={`rl-pin-dot status-${m.status}`}
                  style={`left:${m.x}px;top:${m.y}px;`}
                  title={`Focus ${m.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const found = pins.find((p) => p.id === m.id);
                    if (found) {
                      handleFocusPin(found);
                      setActiveDrawer('pins');
                    }
                  }}
                >
                  {m.number}
                </button>
              ))}
          </div>

          {marquee && (
            <div
              class="rl-area-marquee"
              style={`left:${marquee.x}px;top:${marquee.y}px;width:${marquee.w}px;height:${marquee.h}px;`}
            />
          )}

          {/* Pre-Mesh Live Staging View (shows 2D reference + live build progress BEFORE first export lands on disk!) */}
          {manifest?.pending && (
            <div class="rl-pending-stage">
              <div class="rl-pending-card rl-glass-strong">
                <div class="rl-pending-badge">
                  <span class="rl-live-dot" />
                  <span>{liveStage?.label || `Waiting for ${manifest.name}…`}</span>
                </div>
                {manifest.references.length > 0 && (() => {
                  const activeRef = manifest.references[refIndex] || manifest.references[0];
                  const activeRefUrl = activeRef ? refUrlsById[activeRef.id] : null;
                  return activeRefUrl ? (
                    <div class="rl-pending-ref-wrap">
                      <img src={activeRefUrl} alt={activeRef.name} class="rl-pending-ref-img" />
                      <div class="rl-pending-ref-cap">
                        <span>{activeRef.name}</span>
                        {manifest.references.length > 1 && (
                          <span class="rl-group">
                            <button
                              type="button"
                              class="rl-btn icon-only"
                              onClick={() => void ensureReferencePreview(manifest, refIndex - 1, false)}
                            >
                              <ChevronLeft size={12} />
                            </button>
                            <span class="rl-mono" style="font-size:10px;">
                              {refIndex + 1}/{manifest.references.length}
                            </span>
                            <button
                              type="button"
                              class="rl-btn icon-only"
                              onClick={() => void ensureReferencePreview(manifest, refIndex + 1, false)}
                            >
                              <ChevronRight size={12} />
                            </button>
                          </span>
                        )}
                      </div>
                    </div>
                  ) : null;
                })()}
                <div class="rl-mono" style="font-size:10.5px;color:var(--rl-text-3);word-break:break-all;">
                  Target: {manifest.relPath}
                  <br />
                  Auto-mounting mesh live the instant first stage exports…
                </div>
              </div>
            </div>
          )}

          {/* Auto-appearing Animation & Skeleton Player */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
          >
            <AnimBar
              anim={anim}
              onSelectClip={(idx) => {
                sceneRef.current?.animRig.selectClip(idx, anim.playing);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
                sceneRef.current?.markShadowDirty();
              }}
              onTogglePlay={() => {
                sceneRef.current?.animRig.setPlaying(!anim.playing);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
                sceneRef.current?.markShadowDirty();
              }}
              onSeek={(t) => {
                sceneRef.current?.animRig.seek(t);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
                sceneRef.current?.markShadowDirty();
              }}
              onSetSpeed={(s) => {
                sceneRef.current?.animRig.setSpeed(s);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
              }}
              onToggleLoop={() => {
                const next = anim.loopMode === 'repeat' ? 'pingpong' : 'repeat';
                sceneRef.current?.animRig.setLoopMode(next);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
              }}
              onBindPose={() => {
                sceneRef.current?.animRig.resetToBindPose();
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
                sceneRef.current?.markShadowDirty();
              }}
              onToggleSkeleton={() => {
                sceneRef.current?.animRig.setSkeletonVisible(!anim.skeletonVisible);
                if (sceneRef.current) setAnim(sceneRef.current.animRig.getState());
                sceneRef.current?.markDirty();
              }}
            />
          </div>

          {/* Bottom Stats + Orientation Gizmo + Live Sync Pill + Toast */}
          <HudOverlay
            stats={stats}
            hasAnimBar={anim.hasRigOrAnim}
            toast={toast}
            liveStage={liveStage}
            onCameraPreset={(p: CameraPresetName) => sceneRef.current?.setCameraPreset(p, true)}
          />

          {/* Pin Composer Popover */}
          {pendingPin && (
            <div
              class="rl-pin-composer rl-glass-strong"
              role="dialog"
              aria-label="New Review Pin"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
            >
              <div class="rl-row">
                <span style="font-weight:700;">
                  New {pendingPin.mode.toUpperCase()} Pin ·{' '}
                  {pendingPin.hit?.objectName || pendingPin.part?.name || 'Area'}
                </span>
                <button type="button" class="rl-btn icon-only" onClick={() => setPendingPin(null)}>
                  <X size={14} />
                </button>
              </div>

              {pendingPin.hit?.uvHit.hasBaseColorPixel && (
                <div class="rl-mono" style="font-size:10px;color:var(--rl-text-3);">
                  PIL ({pendingPin.hit.uvHit.baseColorPixelTopLeft.x},{' '}
                  {pendingPin.hit.uvHit.baseColorPixelTopLeft.y}) /{' '}
                  {pendingPin.hit.uvHit.baseColorSize.x}×{pendingPin.hit.uvHit.baseColorSize.y} · ~
                  {Math.round(pendingPin.hit.uvHit.texelsPerMeter)} px/m
                  {pendingPin.mode === 'sphere'
                    ? ` · r=${sceneRef.current?.picker.getBrushRadius().toFixed(3)}m`
                    : ''}
                </div>
              )}

              <textarea
                class="rl-textarea"
                rows={2}
                placeholder="Describe what to fix (Enter to save)…"
                value={draftNote}
                autoFocus
                onInput={(e) => setDraftNote((e.target as HTMLTextAreaElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleCommitPin();
                  }
                }}
              />

              <div class="rl-chip-grid">
                {ALL_TAGS.map((tag) => {
                  const active = draftTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      class={`rl-chip ${active ? 'active' : ''}`}
                      onClick={() =>
                        setDraftTags((prev) =>
                          active ? prev.filter((t) => t !== tag) : [...prev, tag]
                        )
                      }
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>

              <div class="rl-row" style="justify-content:flex-end;">
                <button type="button" class="rl-btn" onClick={() => setPendingPin(null)}>
                  Cancel
                </button>
                <button type="button" class="rl-btn primary" onClick={() => void handleCommitPin()}>
                  Save Pin
                </button>
              </div>
            </div>
          )}

          {/* Loading Progress Pill */}
          {loadingStage && (
            <div class="rl-loader-bar rl-glass-strong">
              <div style="font-size:11.5px;font-weight:600;">{loadingStage}</div>
              <div class="rl-progress-track">
                <div class="rl-progress-fill" style={`width:${Math.max(4, Math.min(100, loadingPct))}%`} />
              </div>
            </div>
          )}
        </div>

        {/* Floating Drawers (ALL 5 tabs float cleanly over the 3D canvas -> ZERO WebGL resize/reload!) */}
        {activeDrawer === 'refs' && manifest && !manifest.pending && bridgeRef.current && (
          <RefSplitPanel
            manifest={manifest}
            bridge={bridgeRef.current}
            refUrlsById={refUrlsById}
            onCacheRefUrl={(refId, url) => setRefUrlsById((prev) => ({ ...prev, [refId]: url }))}
            onClose={() => setActiveDrawer(null)}
          />
        )}

        {/* Drawers (Positioned cleanly inside .rl-stage below TopBar) */}
        {activeDrawer === 'display' && (
          <DisplayDrawer
            display={display}
            lighting={lighting}
            helpers={helpers}
            prismDetected={prismDetected}
            themeOverride={themeOverride}
            onChangeThemeOverride={(mode) => {
              themeRef.current?.setUserOverride(mode);
              setThemeOverride(mode);
            }}
            onUpdateDisplay={updateDisplay}
            onUpdateLighting={updateLighting}
            onUpdateHelpers={updateHelpers}
            onClose={() => setActiveDrawer(null)}
          />
        )}

        {activeDrawer === 'textures' && bridgeRef.current && (
          <TextureInspector
            manifest={manifest}
            bundle={sceneRef.current?.getBundle() ?? null}
            textures={textures}
            warnings={textureWarnings}
            pins={pins}
            bridge={bridgeRef.current}
            onApplyMaterialBinding={async (binding: ResolvedMaterialBinding) => {
              if (!sceneRef.current || !manifest || !bridgeRef.current) return;
              const updated = await sceneRef.current.applyManualMaterialBinding(
                binding,
                manifest,
                bridgeRef.current,
                textureTierRef.current
              );
              setTextures(updated);
              flashLiveStage({
                status: 'synced',
                label: `Applied ${binding.name} textures`,
                kind: 'texture',
                updatedAt: Date.now(),
              });
            }}
            onFocusPin={handleFocusPin}
            onClose={() => setActiveDrawer(null)}
          />
        )}

        {activeDrawer === 'parts' && (
          <OutlinerPanel
            parts={parts}
            explode={explode}
            selectedPartUuid={selectedPartUuid}
            onExplodeChange={(v) => {
              setExplode(v);
              sceneRef.current?.explode.setExplode(v);
              sceneRef.current?.markShadowDirty();
            }}
            onToggleVisible={(uuid) => {
              if (!sceneRef.current) return;
              setParts(sceneRef.current.explode.toggleVisibility(uuid));
              sceneRef.current.markShadowDirty();
            }}
            onSoloPart={(uuid) => {
              if (!sceneRef.current) return;
              setParts(sceneRef.current.explode.setSolo(uuid));
              sceneRef.current.markShadowDirty();
            }}
            onShowAll={() => {
              if (!sceneRef.current) return;
              setParts(sceneRef.current.explode.showAll());
              sceneRef.current.markShadowDirty();
            }}
            onToggleColliders={(visible) => {
              if (!sceneRef.current) return;
              setParts(sceneRef.current.explode.setCollidersVisible(visible));
              sceneRef.current.markShadowDirty();
            }}
            onHoverPart={(uuid) => {
              setSelectedPartUuid(uuid);
              sceneRef.current?.explode.highlightPart(uuid);
              sceneRef.current?.markDirty();
            }}
            onPinPart={(part) => {
              const sm = sceneRef.current;
              if (!sm) return;
              sm.explode.highlightPart(part.uuid);
              const beforePngBase64 = sm.captureCanvasPngBase64();
              setPendingPin({
                mode: 'part',
                part,
                screenPoint: { x: 0, y: 0 },
                normalizedScreenPoint: { x: 0.5, y: 0.5 },
                beforePngBase64,
              });
              setDraftNote('');
              setDraftTags(['geometry']);
            }}
            onClose={() => setActiveDrawer(null)}
          />
        )}

        {activeDrawer === 'pins' && bridgeRef.current && (
          <PinDrawer
            manifest={manifest}
            pins={pins}
            capabilities={capabilities}
            bridge={bridgeRef.current}
            onFocusPin={handleFocusPin}
            onUpdateStatus={async (pinId, status) => {
              if (capabilities.connected && bridgeRef.current) {
                const res = await bridgeRef.current.updatePin(pinId, { status });
                pollRevRef.current.pinsRev = res.pinsRevision;
              }
              setPins((prev) => prev.map((p) => (p.id === pinId ? { ...p, status } : p)));
            }}
            onDeletePin={async (pinId) => {
              if (capabilities.connected && bridgeRef.current) {
                const res = await bridgeRef.current.updatePin(pinId, { delete: true });
                pollRevRef.current.pinsRev = res.pinsRevision;
              }
              setPins((prev) => prev.filter((p) => p.id !== pinId));
            }}
            onVerifyPin={handleVerifyPin}
            onAttachContext={async () => {
              const ok = await bridgeRef.current?.attachPinsContext(
                pins,
                manifest?.relPath || 'DemoProbe'
              );
              showToast(ok ? 'Attached open pins to next chat message' : 'Host does not support context attach');
            }}
            onSendToAgent={async () => {
              const ok = await bridgeRef.current?.sendPinsToAgent(
                pins,
                manifest?.relPath || 'DemoProbe'
              );
              showToast(ok ? 'Sent open pins to AI agent' : 'Host does not support sendMessage');
            }}
            onClose={() => setActiveDrawer(null)}
          />
        )}
      </div>

      {/* Workspace 3D File Picker Modal */}
      {showFilePicker && (
        <FilePickerModal
          models={recentModels}
          projectRecentModels={projectRecentModels}
          allRecentModels={allRecentModels}
          workspaceRoot={workspaceRoot}
          activeProjectRoot={activeProjectRoot || manifest?.projectRoot || workspaceRoot}
          activeModelPath={manifest?.absPath}
          canClose={Boolean(stats)}
          onSelectModel={async (absPath) => {
            setShowFilePicker(false);
            if (capabilities.connected && bridgeRef.current) {
              try {
                const res = await bridgeRef.current.openModelFromUi(absPath);
                await applyOpenModelResult(res);
              } catch (err) {
                showToast(`Failed to open: ${err instanceof Error ? err.message : String(err)}`, 4000);
              }
            } else {
              showToast('Connect RayLens as an MCP App to load local disk files');
            }
          }}
          onOpenDemo={loadDemoProbe}
          onRefreshSearch={(q) => {
            if (capabilities.connected && bridgeRef.current) {
              void bridgeRef.current
                .listWorkspaceFiles({ query: q })
                .then((res) => {
                  setRecentModels(res.models || []);
                  if (res.projectRecentModels) setProjectRecentModels(res.projectRecentModels);
                  if (res.allRecentModels) setAllRecentModels(res.allRecentModels);
                })
                .catch(() => {});
            }
          }}
          onClose={() => setShowFilePicker(false)}
        />
      )}
    </div>
  );
}
