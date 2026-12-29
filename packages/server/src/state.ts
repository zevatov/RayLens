import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AssetManifest,
  CaptureRequestPayload,
  FileViewerDiskCandidate,
  LiveStageState,
  LoaderStrategy,
  ModelFormat,
  ModelSortOrder,
  OpenModelToolOutput,
  PinRecord,
  PinStatus,
  PollStateResponse,
  PrismThemeProfile,
  RecentModelEntry,
  ResolvedReferenceAsset,
  ResolvedTextureAsset,
  TextureQualityTier,
  ViewControlPayload,
  ViewportCommand,
  WorkspaceModelEntry,
} from '@raylens/shared';
import { inspectAssetStats } from './asset-inspector.js';
import { FbxGlbCache } from './fbx-cache.js';
import { AssetFileWatcher, readLiveStageFileSync } from './file-watcher.js';
import { loadResizedTextureBuffer } from './image-composer.js';
import { readImageDimensionsSync } from './image-header.js';
import { PinStore } from './pin-store.js';
import { PrismThemeSync } from './prism-theme-sync.js';
import { clearProjectTextureIndexCache, resolveAssetCompanionFiles } from './texture-resolver.js';
import { detectProjectRoot, scanWorkspaceModels } from './workspace-scanner.js';

const MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl']);
const MAX_CACHED_ASSET_CONTEXTS = 12;

/** Fast (<0.1ms) check that a PNG/JPEG on disk is completely flushed (prevents reading partial live PIL/Blender writes). */
function isCompleteImageFileSync(absPath: string): boolean {
  try {
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size < 16) return false;
    const ext = path.extname(absPath).toLowerCase();
    if (ext === '.png') {
      if (st.size < 33) return false;
      const fd = fs.openSync(absPath, 'r');
      try {
        const hdr = Buffer.alloc(8);
        fs.readSync(fd, hdr, 0, 8, 0);
        // PNG magic: 89 50 4E 47 0D 0A 1A 0A
        if (hdr[0] !== 0x89 || hdr[1] !== 0x50 || hdr[2] !== 0x4e || hdr[3] !== 0x47) return false;
        const tailLen = Math.min(24, st.size);
        const tail = Buffer.alloc(tailLen);
        fs.readSync(fd, tail, 0, tailLen, st.size - tailLen);
        return tail.includes(Buffer.from('IEND', 'ascii'));
      } finally {
        fs.closeSync(fd);
      }
    }
    if (ext === '.jpg' || ext === '.jpeg') {
      const fd = fs.openSync(absPath, 'r');
      try {
        const hdr = Buffer.alloc(2);
        fs.readSync(fd, hdr, 0, 2, 0);
        if (hdr[0] !== 0xff || hdr[1] !== 0xd8) return false;
        const tailLen = Math.min(16, st.size);
        const tail = Buffer.alloc(tailLen);
        fs.readSync(fd, tail, 0, tailLen, st.size - tailLen);
        for (let i = tailLen - 2; i >= 0; i--) {
          if (tail[i] === 0xff && tail[i + 1] === 0xd9) return true;
        }
        return false;
      } finally {
        fs.closeSync(fd);
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function waitForCompleteImageFile(absPath: string, maxWaitMs = 1500): Promise<void> {
  if (isCompleteImageFileSync(absPath)) return;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 60));
    if (isCompleteImageFileSync(absPath)) return;
  }
}

/** Fast (<0.1ms) check that a GLB/3D file on disk has reached its full header byte length. */
function isCompleteModelFileSync(absPath: string): boolean {
  try {
    const st = fs.statSync(absPath);
    if (!st.isFile() || st.size === 0) return false;
    const ext = path.extname(absPath).toLowerCase();
    if (ext === '.glb') {
      if (st.size < 20) return false;
      const fd = fs.openSync(absPath, 'r');
      try {
        const hdr = Buffer.alloc(12);
        fs.readSync(fd, hdr, 0, 12, 0);
        if (hdr.toString('ascii', 0, 4) !== 'glTF') return false;
        const declaredLen = hdr.readUInt32LE(8);
        return declaredLen >= 20 && st.size >= declaredLen;
      } finally {
        fs.closeSync(fd);
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function waitForCompleteModelFile(absPath: string, maxWaitMs = 1500): Promise<void> {
  if (isCompleteModelFileSync(absPath)) return;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 60));
    if (isCompleteModelFileSync(absPath)) return;
  }
}

interface StoredRecentRecord {
  absPath: string;
  projectRoot: string;
  lastOpenedAt: number;
  openCount: number;
  openedBy: 'agent' | 'user';
}

interface StoredLiveSession {
  activePath: string;
  referenceImages: string[];
  texturesDir?: string;
  watchDir?: string;
  stageLabel?: string;
  updatedAt: number;
}

interface LoadedAssetContext {
  manifest: AssetManifest;
  loadPath: string;
  loadFormat: ModelFormat;
  lastModelMtimeMs: number;
  lodLoadPaths: Map<number, { loadPath: string; loadFormat: ModelFormat }>;
  texturesById: Map<string, ResolvedTextureAsset>;
  referencesById: Map<string, ResolvedReferenceAsset>;
  explicitReferences: ResolvedReferenceAsset[];
  watchedMatPaths: string[];
  watchedTextureDirs: string[];
  texturesDirOverride?: string;
  watchDir?: string;
  autoShowReference?: boolean;
  stripExternalImages: boolean;
  pinStore: PinStore;
}

interface PendingCaptureWaiter {
  resolve: (result: { absPath: string; compareAbsPath?: string }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface CachedTexturePayload {
  key: string;
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export class RayLensServerState {
  public readonly dataDir: string;
  public readonly workspaceRoot: string;
  public readonly prismSync: PrismThemeSync;
  public readonly fbxCache: FbxGlbCache;
  public readonly fileWatcher: AssetFileWatcher;

  private active: LoadedAssetContext | null = null;
  /** LRU pool of recently opened contexts so multi-tab views (inline + aux_pane + file viewer) never throw "Asset not active" */
  private readonly assetContexts = new Map<string, LoadedAssetContext>();
  private readonly latestAssetIdByPath = new Map<string, string>();
  private defaultPinStore: PinStore;
  private commandSeq = 0;
  private sessionSeq = 0;
  private readonly commands: ViewportCommand[] = [];
  private readonly pendingCaptures = new Map<string, PendingCaptureWaiter>();
  private readonly textureCache = new Map<string, CachedTexturePayload>();
  private recentRecords: StoredRecentRecord[] = [];
  private readonly recentJsonPath: string;
  private readonly liveSessionJsonPath: string;
  private liveStage: LiveStageState | null = null;
  private lastStageFileMtimeMs = 0;
  private lastStageProcessedSeq = 0;
  private promotingStage = false;
  private fbxSyncInFlight = false;

  constructor(options: { dataDir?: string; workspaceRoot?: string; prismConfigPath?: string } = {}) {
    this.dataDir = path.resolve(
      options.dataDir || process.env.RAYLENS_DATA_DIR || path.join(os.tmpdir(), 'raylens-data')
    );
    this.workspaceRoot = path.resolve(options.workspaceRoot || process.cwd());
    this.recentJsonPath = path.join(this.dataDir, 'recent.json');
    this.liveSessionJsonPath = path.join(this.dataDir, 'live_session.json');
    this.prismSync = new PrismThemeSync(options.prismConfigPath);
    this.fbxCache = new FbxGlbCache(path.join(this.dataDir, 'cache'));
    this.fileWatcher = new AssetFileWatcher();
    this.defaultPinStore = new PinStore(detectProjectRoot(this.workspaceRoot));

    this.loadRecent();

    this.fileWatcher.setOnLiveStage((stage) => {
      this.handleIncomingLiveStage(stage);
    });

    this.fileWatcher.setOnChange((ev) => {
      if (!this.active) return;
      const cur = this.active;

      // If a pending model (or newly exported model in watchDir) just appeared on disk, promote live!
      if (ev.discoveredModelPath && (cur.manifest.pending || cur.watchDir)) {
        if (fs.existsSync(ev.discoveredModelPath)) {
          const st = fs.statSync(ev.discoveredModelPath);
          if (st.isFile() && st.size > 0) {
            void this.promoteOrSwitchModel(ev.discoveredModelPath, {
              stageLabel: this.liveStage?.label || `Live export · ${path.basename(ev.discoveredModelPath)}`,
              kind: 'geometry',
            });
            return;
          }
        }
      }

      if (cur.manifest.pending) return;

      // Refresh texture mtimeMs & byteSize on EVERY change (geometry OR texture) so client persistentBlobCache
      // NEVER pairs stale cached textures from an old UV layout onto freshly re-exported geometry!
      const statChangedTexIds = this.refreshContextTextureStats(cur, ev.changedTextureIds);
      const mergedChangedTexIds = Array.from(new Set([...ev.changedTextureIds, ...statChangedTexIds]));
      ev.changedTextureIds = mergedChangedTexIds;

      // Clear cached resized textures on texture edits
      for (const texId of mergedChangedTexIds) {
        for (const key of Array.from(this.textureCache.keys())) {
          if (key.startsWith(`${texId}@`)) this.textureCache.delete(key);
        }
      }

      // If new companion textures or .mat files appeared/changed, re-resolve immediately while preserving explicit 2D refs!
      if (ev.needsCompanionRescan) {
        clearProjectTextureIndexCache();
        try {
          const prevDirCount = cur.watchedTextureDirs.length;
          const companions = resolveAssetCompanionFiles(
            cur.manifest.absPath,
            cur.manifest.projectRoot,
            { texturesDir: cur.texturesDirOverride }
          );
          const mergedRefs = this.mergeReferences(cur.explicitReferences, companions.references);
          cur.manifest.materials = companions.materials;
          cur.manifest.textures = companions.textures;
          cur.manifest.references = mergedRefs;
          cur.manifest.lods = companions.lods;
          cur.texturesById.clear();
          for (const t of companions.textures) cur.texturesById.set(t.id, t);
          cur.referencesById.clear();
          for (const r of mergedRefs) cur.referencesById.set(r.id, r);
          cur.watchedMatPaths = companions.watchedMatPaths;
          cur.watchedTextureDirs = companions.watchedTextureDirs;
          cur.stripExternalImages = this.shouldStripFbxImages(companions);

          // If new texture directories appeared, re-attach watchers cleanly
          if (cur.watchedTextureDirs.length > prevDirCount) {
            const liveStageFile = path.join(cur.manifest.projectRoot, '.raylens', 'live_stage.json');
            this.fileWatcher.watch(
              cur.manifest.absPath,
              companions.textures,
              companions.watchedMatPaths,
              companions.watchedTextureDirs,
              liveStageFile,
              { pending: false, watchDir: cur.watchDir }
            );
          }
        } catch {
          // keep previous companion state if transient FS race
        }
      }

      // If an FBX using Blender GLB cache changed on disk, wait until conversion finishes BEFORE exposing
      // the new revision to the viewer — prevents downloading stale cached geometry with new UV textures!
      if (
        ev.kind === 'geometry' &&
        cur.manifest.format === 'fbx' &&
        this.fbxCache.shouldUseGlbCache(cur.manifest.absPath, cur.manifest.loaderMode)
      ) {
        try {
          if (fs.existsSync(cur.manifest.absPath)) {
            const st = fs.statSync(cur.manifest.absPath);
            cur.lastModelMtimeMs = st.mtimeMs;
            cur.manifest.modelMtimeMs = st.mtimeMs;
            cur.manifest.byteSize = st.size;
            this.syncChangedFbxGeometry(cur, st.size);
          }
        } catch {
          // ignore
        }
        return;
      }

      cur.manifest.revision = ev.revision;
      try {
        if (fs.existsSync(cur.manifest.absPath)) {
          const st = fs.statSync(cur.manifest.absPath);
          cur.lastModelMtimeMs = st.mtimeMs;
          cur.manifest.modelMtimeMs = st.mtimeMs;
          cur.manifest.byteSize = st.size;
          if (!cur.manifest.convertedFromFbx) {
            cur.manifest.loadByteSize = st.size;
          }
        }
      } catch {
        // ignore
      }

      // Update live stage banner so user sees instant feedback
      const changedNames = mergedChangedTexIds
        .map((id) => cur.texturesById.get(id)?.slot)
        .filter((s): s is NonNullable<typeof s> => Boolean(s));
      this.liveStage = {
        status: 'synced',
        label:
          ev.kind === 'texture' && changedNames.length > 0
            ? `Textures synced (${Array.from(new Set(changedNames)).join(', ')})`
            : ev.needsCompanionRescan
              ? 'Materials & textures updated'
              : 'Geometry synced from disk',
        kind: ev.kind,
        updatedAt: Date.now(),
      };
    });
  }

  private rememberAssetContext(ctx: LoadedAssetContext, aliasAssetId?: string): void {
    const id = ctx.manifest.assetId;
    this.assetContexts.delete(id);
    this.assetContexts.set(id, ctx);
    if (aliasAssetId && aliasAssetId !== id) {
      this.assetContexts.delete(aliasAssetId);
      this.assetContexts.set(aliasAssetId, ctx);
    }
    if (ctx.manifest.absPath) {
      this.latestAssetIdByPath.set(path.resolve(ctx.manifest.absPath).toLowerCase(), id);
    }
    while (this.assetContexts.size > MAX_CACHED_ASSET_CONTEXTS) {
      const oldestKey = this.assetContexts.keys().next().value;
      if (!oldestKey) break;
      if (this.active && oldestKey === this.active.manifest.assetId) {
        // Re-insert active at the tail so we never evict it
        const act = this.assetContexts.get(oldestKey)!;
        this.assetContexts.delete(oldestKey);
        this.assetContexts.set(oldestKey, act);
        const nextOldest = this.assetContexts.keys().next().value;
        if (!nextOldest || nextOldest === oldestKey) break;
        this.assetContexts.delete(nextOldest);
      } else {
        this.assetContexts.delete(oldestKey);
      }
    }
  }

  private async resolveAssetContext(assetId: string, absPath?: string): Promise<LoadedAssetContext | null> {
    if (this.active && this.active.manifest.assetId === assetId) {
      return this.active;
    }

    const cached = this.assetContexts.get(assetId);
    if (cached) {
      // Refresh LRU position
      this.assetContexts.delete(assetId);
      this.assetContexts.set(assetId, cached);
      return cached;
    }

    // Transparent recovery after MCP server restart, file mtimeMs change, or multi-tab switch
    const cleanAbs = absPath ? this.cleanInputPath(absPath) : '';
    if (cleanAbs) {
      const resolvedPath = path.resolve(cleanAbs);
      const pathKey = resolvedPath.toLowerCase();
      const latestId = this.latestAssetIdByPath.get(pathKey);
      if (latestId) {
        const latestCtx = this.assetContexts.get(latestId);
        if (latestCtx) {
          this.rememberAssetContext(latestCtx, assetId);
          return latestCtx;
        }
      }
      const ext = path.extname(resolvedPath).toLowerCase();
      if (MODEL_EXTS.has(ext) && fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
        const keepActiveSession = Boolean(this.active && path.resolve(this.active.manifest.absPath).toLowerCase() !== pathKey);
        const reopened = await this.openModel({
          path: resolvedPath,
          keepActiveSession,
          openedBy: 'user',
        });
        if (reopened.manifest) {
          const ctx = this.assetContexts.get(reopened.manifest.assetId) ?? this.active;
          if (ctx) {
            this.rememberAssetContext(ctx, assetId);
            return ctx;
          }
        }
      }
    }

    // Final fallback when server freshly restarted and caller didn't pass absPath: restore persisted live session
    if (!this.active) {
      const saved = this.loadLiveSession();
      if (saved?.activePath && fs.existsSync(saved.activePath)) {
        const restored = await this.openModel({ path: saved.activePath, openedBy: 'user' });
        if (restored.manifest) {
          const ctx = this.assetContexts.get(restored.manifest.assetId) ?? this.active;
          if (ctx) {
            this.rememberAssetContext(ctx, assetId);
            return ctx;
          }
        }
      }
    }

    return null;
  }

  /** Fast stat refresh on all resolved textures so manifest mtimeMs/byteSize never go stale across live edits. */
  private refreshContextTextureStats(ctx: LoadedAssetContext, forceIds: string[] = []): string[] {
    const forceSet = new Set(forceIds);
    const changed: string[] = [];
    for (const tex of ctx.manifest.textures) {
      try {
        if (!fs.existsSync(tex.absPath)) continue;
        const st = fs.statSync(tex.absPath);
        if (!st.isFile() || st.size === 0) continue;
        const prevMtime = tex.mtimeMs ?? 0;
        const prevSize = tex.byteSize ?? 0;
        const statDiffers = Math.abs(st.mtimeMs - prevMtime) > 1 || st.size !== prevSize;
        if (statDiffers || forceSet.has(tex.id)) {
          // Only promote mtime/byteSize once the image write is complete so partial writes never poison caches
          if (!isCompleteImageFileSync(tex.absPath)) continue;
          tex.mtimeMs = st.mtimeMs;
          tex.byteSize = st.size;
          const byId = ctx.texturesById.get(tex.id);
          if (byId && byId !== tex) {
            byId.mtimeMs = st.mtimeMs;
            byId.byteSize = st.size;
          }
          for (const key of Array.from(this.textureCache.keys())) {
            if (key.startsWith(`${tex.id}@`)) this.textureCache.delete(key);
          }
          changed.push(tex.id);
        }
      } catch {
        // ignore transient stat errors during atomic replace
      }
    }
    return changed;
  }

  /** Re-converts an edited FBX to cached GLB before bumping revision so viewer never loads stale geometry with new UVs. */
  private syncChangedFbxGeometry(cur: LoadedAssetContext, stSize: number): void {
    if (this.fbxSyncInFlight) return;
    this.fbxSyncInFlight = true;
    this.liveStage = {
      status: 'running',
      label: `Syncing ${cur.manifest.name}…`,
      kind: 'geometry',
      updatedAt: Date.now(),
    };
    void this.fbxCache
      .prepareFbx(cur.manifest.absPath, cur.manifest.loaderMode, cur.stripExternalImages)
      .then((prep) => {
        if (this.active !== cur) return;
        cur.loadPath = prep.loadPath;
        cur.loadFormat = prep.loadFormat;
        cur.lodLoadPaths.set(0, { loadPath: prep.loadPath, loadFormat: prep.loadFormat });
        cur.manifest.loadFormat = prep.loadFormat;
        cur.manifest.loadByteSize = fs.existsSync(prep.loadPath) ? fs.statSync(prep.loadPath).size : stSize;
        cur.manifest.convertedFromFbx = prep.convertedFromFbx;
        cur.manifest.conversionStatus = prep.conversionStatus;
        this.refreshContextTextureStats(cur);
        const ev = this.fileWatcher.bumpRevision({ kind: 'geometry', changedTextureIds: [] });
        cur.manifest.revision = ev.revision;
        this.liveStage = {
          status: 'synced',
          label: 'Geometry synced from disk',
          kind: 'geometry',
          updatedAt: Date.now(),
        };
      })
      .catch(() => {
        if (this.active !== cur) return;
        const ev = this.fileWatcher.bumpRevision({ kind: 'geometry', changedTextureIds: [] });
        cur.manifest.revision = ev.revision;
      })
      .finally(() => {
        this.fbxSyncInFlight = false;
      });
  }

  private buildExplicitReference(absPath: string, projectRoot: string): ResolvedReferenceAsset | null {
    try {
      const resolved = path.resolve(absPath);
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) return null;
      const stat = fs.statSync(resolved);
      const dims = readImageDimensionsSync(resolved);
      return {
        id: `ref_${crypto.createHash('sha1').update(resolved).digest('hex').slice(0, 10)}`,
        name: path.basename(resolved),
        absPath: resolved,
        relPath: path.relative(projectRoot, resolved).split(path.sep).join('/'),
        width: dims.width,
        height: dims.height,
        byteSize: stat.size,
      };
    } catch {
      return null;
    }
  }

  private mergeReferences(
    explicit: ResolvedReferenceAsset[],
    discovered: ResolvedReferenceAsset[]
  ): ResolvedReferenceAsset[] {
    const out: ResolvedReferenceAsset[] = [];
    const seen = new Set<string>();
    for (const r of [...explicit, ...discovered]) {
      const key = path.resolve(r.absPath).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  }

  private handleIncomingLiveStage(stage: LiveStageState): void {
    this.liveStage = stage;
    const cur = this.active;
    if (!cur) return;

    // Attach newly announced referenceImage on the fly
    if (stage.referenceImage) {
      const refAbs = path.isAbsolute(stage.referenceImage)
        ? stage.referenceImage
        : path.resolve(cur.manifest.projectRoot, stage.referenceImage);
      const built = this.buildExplicitReference(refAbs, cur.manifest.projectRoot);
      if (built && !cur.referencesById.has(built.id)) {
        cur.explicitReferences = this.mergeReferences([built], cur.explicitReferences);
        cur.manifest.references = this.mergeReferences(cur.explicitReferences, cur.manifest.references);
        cur.referencesById.set(built.id, built);
        cur.manifest.autoShowReference = true;
      }
    }

    // Determine target preview/model file announced by live_stage.json
    const candidateRaw = stage.previewPath || stage.modelPath;
    if (!candidateRaw) return;
    const candidateAbs = path.isAbsolute(candidateRaw)
      ? path.resolve(candidateRaw)
      : path.resolve(cur.manifest.projectRoot, candidateRaw);
    const ext = path.extname(candidateAbs).toLowerCase();
    if (!MODEL_EXTS.has(ext)) return;

    try {
      if (!fs.existsSync(candidateAbs)) return;
      const st = fs.statSync(candidateAbs);
      if (!st.isFile() || st.size === 0) return;

      const isDifferentFile = path.resolve(cur.manifest.absPath) !== candidateAbs;
      const stageSeq = stage.stageSeq ?? stage.updatedAt;

      if (cur.manifest.pending || (isDifferentFile && stage.status === 'synced' && stageSeq > this.lastStageProcessedSeq)) {
        this.lastStageProcessedSeq = stageSeq;
        void this.promoteOrSwitchModel(candidateAbs, {
          stageLabel: stage.label || `Stage synced · ${path.basename(candidateAbs)}`,
          texturesDir: stage.texturesDir,
          referenceImage: stage.referenceImage,
          kind: stage.kind ?? 'geometry',
        });
      } else if (!isDifferentFile && st.mtimeMs > cur.lastModelMtimeMs + 1) {
        cur.lastModelMtimeMs = st.mtimeMs;
        const ev = this.fileWatcher.bumpRevision({ kind: 'geometry', changedTextureIds: [] });
        cur.manifest.revision = ev.revision;
      }
    } catch {
      // ignore transient FS error
    }
  }

  private async promoteOrSwitchModel(
    targetAbs: string,
    opts: { stageLabel?: string; texturesDir?: string; referenceImage?: string; kind?: LiveStageState['kind'] } = {}
  ): Promise<void> {
    if (this.promotingStage) return;
    this.promotingStage = true;
    try {
      const prev = this.active;
      const preservedRef = opts.referenceImage || prev?.explicitReferences[0]?.absPath;
      const preservedTexDir = opts.texturesDir || prev?.texturesDirOverride;
      const preservedWatchDir = prev?.watchDir;
      await this.openModel({
        path: targetAbs,
        preserveCameraView: prev ? !prev.manifest.pending : false,
        referenceImage: preservedRef,
        texturesDir: preservedTexDir,
        watchDir: preservedWatchDir,
        stageLabel: opts.stageLabel,
        autoShowReference: prev?.autoShowReference,
        openedBy: 'agent',
      });
    } catch {
      // ignore transient race if file is still being flushed
    } finally {
      this.promotingStage = false;
    }
  }

  private shouldStripFbxImages(companions: {
    textures: ResolvedTextureAsset[];
    materials: Array<{ textures: Partial<Record<string, string>> }>;
    embeddedMaterialNames: string[];
  }): boolean {
    if (companions.textures.length === 0) return false;
    const texturedMats = companions.materials.filter((m) => Object.keys(m.textures).length > 0).length;
    if (companions.embeddedMaterialNames.length <= 1) return texturedMats >= 1;
    // Only strip embedded images if we resolved textured bindings covering all embedded material slots
    return texturedMats >= companions.embeddedMaterialNames.length;
  }

  public dispose(): void {
    this.fileWatcher.stop();
    this.prismSync.dispose();
    for (const waiter of this.pendingCaptures.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('Server shutting down'));
    }
    this.pendingCaptures.clear();
  }

  public getActiveProjectRoot(): string {
    return this.active?.manifest.projectRoot || detectProjectRoot(this.workspaceRoot);
  }

  public getActiveModelPath(): string | undefined {
    return this.active?.manifest.absPath;
  }

  public getActivePinStore(forModelPath?: string): PinStore {
    if (forModelPath) {
      const resolved = this.resolveModelPath(forModelPath);
      if (resolved) return new PinStore(detectProjectRoot(resolved));
    }
    if (this.active) return this.active.pinStore;
    return this.defaultPinStore;
  }

  public getActiveManifest(): AssetManifest | null {
    return this.active ? this.active.manifest : null;
  }

  public getThemeProfile(): PrismThemeProfile {
    this.prismSync.reload();
    return this.prismSync.getProfile();
  }

  public setLiveStage(status: LiveStageState['status'], label: string, kind: LiveStageState['kind'] = 'stage'): void {
    if (status === 'idle' || !label.trim()) {
      this.liveStage = { status: 'idle', label: '', kind, updatedAt: Date.now() };
      return;
    }
    this.liveStage = { status, label: label.trim(), kind, updatedAt: Date.now() };
  }

  public getLiveStage(): LiveStageState | null {
    return this.liveStage ? { ...this.liveStage } : null;
  }

  public enqueueCommand(
    type: ViewportCommand['type'],
    payload: ViewportCommand['payload']
  ): ViewportCommand {
    this.commandSeq += 1;
    const cmd = { id: this.commandSeq, type, payload } as ViewportCommand;
    this.commands.push(cmd);
    if (this.commands.length > 60) {
      this.commands.splice(0, this.commands.length - 60);
    }
    return cmd;
  }

  private cleanInputPath(inputPath: string): string {
    const trimmed = inputPath.trim().replace(/^file:\/\//i, '');
    if (trimmed.startsWith('/')) {
      try {
        return decodeURIComponent(trimmed);
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }

  private resolveAgainstRoots(inputPath: string, roots: Array<string | undefined | null>): string {
    const cleaned = this.cleanInputPath(inputPath);
    if (path.isAbsolute(cleaned)) return path.resolve(cleaned);
    const validRoots = roots.filter((r): r is string => Boolean(r && path.isAbsolute(r)));
    for (const root of validRoots) {
      const cand = path.resolve(root, cleaned);
      if (fs.existsSync(cand)) return cand;
    }
    return path.resolve(validRoots[0] || this.workspaceRoot, cleaned);
  }

  public resolveModelPath(inputPath?: string, extraRoots: Array<string | undefined | null> = []): string | null {
    if (!inputPath || !inputPath.trim()) return null;
    const decoded = this.cleanInputPath(inputPath);
    const candidates = path.isAbsolute(decoded)
      ? [decoded]
      : [
          ...extraRoots.filter((r): r is string => Boolean(r && path.isAbsolute(r))).map((r) => path.resolve(r, decoded)),
          this.active ? path.resolve(this.active.manifest.projectRoot, decoded) : '',
          path.resolve(this.workspaceRoot, decoded),
        ].filter(Boolean);

    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const ext = path.extname(c).toLowerCase();
        if (MODEL_EXTS.has(ext)) return path.resolve(c);
      }
    }
    return null;
  }

  /** Find disk candidates matching a basename clicked in Antigravity's custom `file` viewer (verified by byteSize on client). */
  public resolveFileViewerCandidates(fileName: string): FileViewerDiskCandidate[] {
    const targetBase = path.basename(fileName || '').toLowerCase();
    if (!targetBase) return [];

    const out: FileViewerDiskCandidate[] = [];
    const seen = new Set<string>();
    const addCandidate = (absPath: string, projectRoot: string, isActive = false) => {
      try {
        const resolved = path.resolve(absPath);
        const key = resolved.toLowerCase();
        if (seen.has(key)) return;
        if (!fs.existsSync(resolved)) return;
        const st = fs.statSync(resolved);
        if (!st.isFile()) return;
        if (path.basename(resolved).toLowerCase() !== targetBase) return;
        seen.add(key);
        out.push({
          absPath: resolved,
          relPath: path.relative(projectRoot, resolved).split(path.sep).join('/'),
          byteSize: st.size,
          isActive,
        });
      } catch {
        // ignore inaccessible candidate
      }
    };

    // 1. Active model & its watchDir (highest priority — preserves live session seamlessly!)
    if (this.active) {
      const cur = this.active;
      if (!cur.manifest.pending) {
        addCandidate(cur.manifest.absPath, cur.manifest.projectRoot, true);
      }
      if (cur.watchDir) {
        addCandidate(path.join(cur.watchDir, fileName), cur.manifest.projectRoot, true);
      }
      addCandidate(path.join(path.dirname(cur.manifest.absPath), fileName), cur.manifest.projectRoot, false);
    }

    // 2. Recent models across projects
    for (const rec of this.recentRecords) {
      if (path.basename(rec.absPath).toLowerCase() === targetBase) {
        addCandidate(rec.absPath, rec.projectRoot || detectProjectRoot(rec.absPath), false);
      }
    }

    // 3. Active project + last known recent project scan (covers fresh server restart when workspaceRoot is plugin dir)
    const scanRoots = new Set<string>([this.getActiveProjectRoot()]);
    if (this.recentRecords[0]?.projectRoot) {
      scanRoots.add(path.resolve(this.recentRecords[0].projectRoot));
    }
    const savedSession = this.loadLiveSession();
    if (savedSession?.activePath) {
      addCandidate(savedSession.activePath, detectProjectRoot(savedSession.activePath), true);
      scanRoots.add(detectProjectRoot(savedSession.activePath));
    }
    for (const scanRoot of scanRoots) {
      const scanned = scanWorkspaceModels(scanRoot, { query: targetBase, limit: 30, includeLods: true });
      for (const m of scanned) {
        if (m.name.toLowerCase() === targetBase) {
          addCandidate(m.absPath, scanRoot, false);
        }
      }
    }

    return out.slice(0, 8);
  }

  private sortModelEntries<T extends WorkspaceModelEntry>(entries: T[], sortBy?: ModelSortOrder): T[] {
    const out = [...entries];
    switch (sortBy) {
      case 'recent_opened':
        out.sort((a, b) => {
          const la = a.lastOpenedAt ?? 0;
          const lb = b.lastOpenedAt ?? 0;
          if (la !== lb) return lb - la;
          return b.mtimeMs - a.mtimeMs;
        });
        break;
      case 'name_asc':
        out.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'name_desc':
        out.sort((a, b) => b.name.localeCompare(a.name));
        break;
      case 'size_desc':
        out.sort((a, b) => b.byteSize - a.byteSize);
        break;
      case 'size_asc':
        out.sort((a, b) => a.byteSize - b.byteSize);
        break;
      case 'pins_desc':
        out.sort((a, b) => {
          if (a.openPinCount !== b.openPinCount) return b.openPinCount - a.openPinCount;
          return (b.lastOpenedAt ?? b.mtimeMs) - (a.lastOpenedAt ?? a.mtimeMs);
        });
        break;
      case 'modified':
      default:
        out.sort((a, b) => b.mtimeMs - a.mtimeMs);
        break;
    }
    return out;
  }

  private buildOpenPinLookup(projectRoot: string): Map<string, number> {
    const openPinsByPath = new Map<string, number>();
    try {
      const store = new PinStore(projectRoot);
      const { matched } = store.listPins({ status: 'open' });
      for (const p of matched) {
        const k = (p.modelPath || '').toLowerCase();
        if (k) openPinsByPath.set(k, (openPinsByPath.get(k) ?? 0) + 1);
        const n = (p.modelName || '').toLowerCase();
        if (n) openPinsByPath.set(n, (openPinsByPath.get(n) ?? 0) + 1);
      }
    } catch {
      // ignore
    }
    return openPinsByPath;
  }

  public getRecentModels(options: { projectRoot?: string; limit?: number } = {}): RecentModelEntry[] {
    const targetProject = options.projectRoot ? path.resolve(options.projectRoot) : null;
    const limit = Math.max(1, Math.min(options.limit ?? 40, 100));
    const pinLookupCache = new Map<string, Map<string, number>>();
    const out: RecentModelEntry[] = [];

    for (const rec of this.recentRecords) {
      if (targetProject) {
        const recProj = path.resolve(rec.projectRoot);
        const insideProject =
          recProj === targetProject ||
          rec.absPath === targetProject ||
          rec.absPath.startsWith(`${targetProject}${path.sep}`);
        if (!insideProject) continue;
      }
      if (!fs.existsSync(rec.absPath)) continue;

      try {
        const st = fs.statSync(rec.absPath);
        if (!st.isFile()) continue;
        const ext = path.extname(rec.absPath).toLowerCase();
        if (!MODEL_EXTS.has(ext)) continue;

        const projRoot = path.resolve(rec.projectRoot || detectProjectRoot(rec.absPath));
        let pinMap = pinLookupCache.get(projRoot);
        if (!pinMap) {
          pinMap = this.buildOpenPinLookup(projRoot);
          pinLookupCache.set(projRoot, pinMap);
        }
        const relPath = path.relative(projRoot, rec.absPath).split(path.sep).join('/');
        const name = path.basename(rec.absPath);
        const openPinCount =
          pinMap.get(relPath.toLowerCase()) ??
          pinMap.get(rec.absPath.toLowerCase()) ??
          pinMap.get(name.toLowerCase()) ??
          0;
        const dir = path.dirname(rec.absPath);
        const parentDir = path.dirname(dir);
        const hasTextures =
          fs.existsSync(path.join(dir, 'Textures')) ||
          fs.existsSync(path.join(parentDir, 'Textures')) ||
          fs.readdirSync(dir).some((f) => /\.(?:png|jpg|jpeg|webp|tga)$/i.test(f));

        out.push({
          absPath: rec.absPath,
          relPath,
          name,
          format: ext.slice(1) as ModelFormat,
          byteSize: st.size,
          mtimeMs: st.mtimeMs,
          hasTextures,
          hasRefs: fs.existsSync(path.join(dir, 'Refs')) || fs.existsSync(path.join(parentDir, 'Refs')),
          lodCount: fs.existsSync(path.join(dir, 'LODs')) ? 1 : 0,
          openPinCount,
          projectRoot: projRoot,
          lastOpenedAt: rec.lastOpenedAt,
          openCount: rec.openCount,
          openedBy: rec.openedBy,
        });
        if (out.length >= limit) break;
      } catch {
        // skip inaccessible recent entry
      }
    }
    return out;
  }

  public listWorkspaceModels(options: {
    directory?: string;
    query?: string;
    limit?: number;
    sortBy?: ModelSortOrder;
    format?: ModelFormat;
  } = {}): WorkspaceModelEntry[] {
    const dir = options.directory
      ? path.isAbsolute(options.directory)
        ? options.directory
        : path.resolve(this.workspaceRoot, options.directory)
      : this.getActiveProjectRoot();
    let models = scanWorkspaceModels(dir, { query: options.query, limit: options.limit ?? 120 });

    const recByPath = new Map<string, StoredRecentRecord>();
    for (const r of this.recentRecords) recByPath.set(path.resolve(r.absPath), r);

    models = models.map((m) => {
      const rec = recByPath.get(path.resolve(m.absPath));
      return rec
        ? { ...m, lastOpenedAt: rec.lastOpenedAt, openedBy: rec.openedBy }
        : m;
    });

    if (options.format) {
      models = models.filter((m) => m.format === options.format);
    }
    if (options.sortBy) {
      models = this.sortModelEntries(models, options.sortBy);
    }
    return models.slice(0, options.limit ?? 100);
  }

  public async openModel(args: {
    path?: string;
    preserveCameraView?: boolean;
    referenceImage?: string;
    texturesDir?: string;
    watchDir?: string;
    stageLabel?: string;
    autoShowReference?: boolean;
    loaderMode?: LoaderStrategy;
    initialView?: ViewControlPayload;
    openedBy?: 'agent' | 'user';
    /** When true and another live session is already active, load & cache this asset without displacing the active live session. */
    keepActiveSession?: boolean;
  } = {}): Promise<OpenModelToolOutput> {
    const theme = this.getThemeProfile();
    const openedBy = args.openedBy ?? 'agent';
    const hasExplicitOverrides = Boolean(
      args.path || args.referenceImage || args.texturesDir || args.watchDir || args.stageLabel || args.loaderMode
    );

    // CRITICAL FIX: When Antigravity opens the side pane or sidebar tab via open_model({}),
    // return the already-active live session WITHOUT wiping explicit 2D references, texturesDir, or liveStage!
    if (!hasExplicitOverrides && this.active) {
      const cur = this.active;
      const stillValid = cur.manifest.pending || fs.existsSync(cur.manifest.absPath);
      if (stillValid) {
        const pins = cur.pinStore.listPins({ status: 'all', modelPath: cur.manifest.relPath }).matched;
        const recentModels = this.listWorkspaceModels({ directory: cur.manifest.projectRoot, limit: 25 });
        const projectRecentModels = this.getRecentModels({ projectRoot: cur.manifest.projectRoot, limit: 15 });
        const allRecentModels = this.getRecentModels({ limit: 15 });
        return {
          manifest: cur.manifest,
          theme,
          pins,
          recentModels,
          projectRecentModels,
          allRecentModels,
          workspaceRoot: this.workspaceRoot,
          activeProjectRoot: cur.manifest.projectRoot,
          initialView: args.initialView,
          liveStage: this.getLiveStage(),
          sessionSeq: this.sessionSeq,
        };
      }
    }

    let targetAbs: string | null = null;
    let isPendingTarget = false;
    let restoredSession: StoredLiveSession | null = null;

    // Anchor relative companion paths against any absolute path provided in this call (NEVER server cwd / plugin dir!)
    const firstExplicitAbs = [args.path, args.referenceImage, args.texturesDir, args.watchDir]
      .filter((p): p is string => Boolean(p && p.trim()))
      .map((p) => this.cleanInputPath(p))
      .find((p) => path.isAbsolute(p));
    const hintProjectRoot = firstExplicitAbs ? detectProjectRoot(firstExplicitAbs) : undefined;

    if (args.path) {
      targetAbs = this.resolveModelPath(args.path, [hintProjectRoot]);
      if (!targetAbs) {
        // Meshy-style Pre-Mesh Live Session: allow opening a planned .glb/.fbx/.obj/.stl BEFORE it exists on disk!
        const decoded = this.cleanInputPath(args.path);
        const candidateAbs = path.isAbsolute(decoded)
          ? path.resolve(decoded)
          : path.resolve(hintProjectRoot || this.active?.manifest.projectRoot || this.workspaceRoot, decoded);
        const ext = path.extname(candidateAbs).toLowerCase();
        if (MODEL_EXTS.has(ext)) {
          targetAbs = candidateAbs;
          isPendingTarget = true;
        } else {
          throw new Error(`3D model not found or unsupported format: "${args.path}"`);
        }
      }
    } else if (args.referenceImage || args.watchDir || args.stageLabel) {
      // Pre-Mesh Live Session started purely from a 2D reference or watchDir before even picking a filename!
      const fallbackRoot = hintProjectRoot || this.getActiveProjectRoot();
      const baseDir = args.watchDir
        ? this.resolveAgainstRoots(args.watchDir, [fallbackRoot, this.workspaceRoot])
        : args.referenceImage
          ? path.dirname(this.resolveAgainstRoots(args.referenceImage, [fallbackRoot, this.workspaceRoot]))
          : fallbackRoot;
      targetAbs = path.join(baseDir, 'live_preview.glb');
      isPendingTarget = !fs.existsSync(targetAbs);
    } else if (this.active && (this.active.manifest.pending || fs.existsSync(this.active.manifest.absPath))) {
      targetAbs = this.active.manifest.absPath;
      isPendingTarget = Boolean(this.active.manifest.pending);
    } else {
      restoredSession = this.loadLiveSession();
      if (restoredSession?.activePath && fs.existsSync(restoredSession.activePath)) {
        targetAbs = restoredSession.activePath;
      } else {
        for (const rec of this.recentRecords) {
          if (fs.existsSync(rec.absPath)) {
            targetAbs = rec.absPath;
            break;
          }
        }
      }
    }

    if (!targetAbs) {
      const activeProjectRoot = this.getActiveProjectRoot();
      const recentModels = this.listWorkspaceModels({ directory: activeProjectRoot, limit: 25 });
      const projectRecentModels = this.getRecentModels({ projectRoot: activeProjectRoot, limit: 15 });
      const allRecentModels = this.getRecentModels({ limit: 15 });
      return {
        manifest: null,
        theme,
        pins: this.defaultPinStore.listPins({ status: 'all' }).matched,
        recentModels,
        projectRecentModels,
        allRecentModels,
        workspaceRoot: this.workspaceRoot,
        activeProjectRoot,
        initialView: args.initialView,
        liveStage: this.getLiveStage(),
        sessionSeq: this.sessionSeq,
      };
    }

    const isSamePath = this.active?.manifest.absPath === targetAbs;
    const isSameModel = isSamePath && !this.active?.manifest.pending;
    const preserveCameraView = args.preserveCameraView ?? isSameModel;
    const loaderMode: LoaderStrategy = args.loaderMode ?? 'auto';

    const ext = (path.extname(targetAbs).toLowerCase().slice(1) || 'glb') as ModelFormat;
    const stat = !isPendingTarget && fs.existsSync(targetAbs) ? fs.statSync(targetAbs) : null;
    // CRITICAL FIX: ALWAYS detect projectRoot from an absolute path (targetAbs or explicit absolute companion),
    // NEVER from a relative watchDir/referenceImage which previously resolved against the plugin's own install dir!
    const absProjectAnchor = firstExplicitAbs || targetAbs;
    const projectRoot = detectProjectRoot(absProjectAnchor);
    const relPath = path.relative(projectRoot, targetAbs).split(path.sep).join('/');
    const pinStore = new PinStore(projectRoot);
    const companionRoots = [projectRoot, path.dirname(targetAbs), this.workspaceRoot];

    const effectiveTexturesDirInput =
      args.texturesDir ||
      (isSamePath ? this.active?.texturesDirOverride : undefined) ||
      (restoredSession?.activePath === targetAbs ? restoredSession.texturesDir : undefined);
    let resolvedTexturesDir: string | undefined;
    if (effectiveTexturesDirInput) {
      const cand = this.resolveAgainstRoots(effectiveTexturesDirInput, companionRoots);
      if (fs.existsSync(cand) && fs.statSync(cand).isDirectory()) {
        resolvedTexturesDir = cand;
      }
    }

    const effectiveWatchDirInput =
      args.watchDir ||
      (isSamePath ? this.active?.watchDir : undefined) ||
      (restoredSession?.activePath === targetAbs ? restoredSession.watchDir : undefined);
    const resolvedWatchDir = effectiveWatchDirInput
      ? this.resolveAgainstRoots(effectiveWatchDirInput, companionRoots)
      : undefined;

    // Refresh project-wide Tier-3 texture & concept index on explicit openModel so newly created maps/refs are always visible
    clearProjectTextureIndexCache();

    const companions = resolveAssetCompanionFiles(targetAbs, projectRoot, {
      texturesDir: resolvedTexturesDir,
    });

    // Preserve explicit 2D references across reloads, pending->live promotions & restarts
    const explicitReferences: ResolvedReferenceAsset[] = [];
    const candidateRefInputs: string[] = [];
    if (args.referenceImage) candidateRefInputs.push(args.referenceImage);
    if (isSamePath && this.active?.explicitReferences.length) {
      for (const r of this.active.explicitReferences) candidateRefInputs.push(r.absPath);
    }
    if (restoredSession?.activePath === targetAbs && restoredSession.referenceImages?.length) {
      for (const r of restoredSession.referenceImages) candidateRefInputs.push(r);
    }
    for (const rawRef of candidateRefInputs) {
      const refAbs = this.resolveAgainstRoots(rawRef, companionRoots);
      const built = this.buildExplicitReference(refAbs, projectRoot);
      if (built && !explicitReferences.some((e) => e.absPath === built.absPath)) {
        explicitReferences.push(built);
      }
    }
    const mergedReferences = this.mergeReferences(explicitReferences, companions.references);

    let loadPath = targetAbs;
    let loadFormat: ModelFormat = ext;
    let convertedFromFbx = false;
    let conversionStatus: AssetManifest['conversionStatus'] = 'direct';
    let conversionMessage: string | undefined;
    const stripExternalImages = this.shouldStripFbxImages(companions);

    if (!isPendingTarget && ext === 'fbx') {
      const prep = await this.fbxCache.prepareFbx(targetAbs, loaderMode, stripExternalImages);
      loadPath = prep.loadPath;
      loadFormat = prep.loadFormat;
      convertedFromFbx = prep.convertedFromFbx;
      conversionStatus = prep.conversionStatus;
      conversionMessage = prep.conversionMessage;
    }

    const loadByteSize = !isPendingTarget && fs.existsSync(loadPath) ? fs.statSync(loadPath).size : (stat?.size ?? 0);
    const stats = isPendingTarget
      ? { triangles: 0, vertices: 0, meshes: 0, materials: 0, bones: 0, animations: [] as string[] }
      : await inspectAssetStats(targetAbs, ext, loadPath, loadFormat);

    const largeTexCount = companions.textures.filter((t) => t.byteSize > 4 * 1024 * 1024).length;
    const defaultTextureTier: TextureQualityTier = largeTexCount >= 1 ? '2k' : 'native';

    const assetId = `asset_${crypto
      .createHash('sha1')
      .update(
        `${targetAbs}|${isPendingTarget ? 'pending' : stat?.mtimeMs ?? 0}|${loadFormat}|${loaderMode}|${companions.textures.length}|${mergedReferences.length}`
      )
      .digest('hex')
      .slice(0, 12)}`;

    const pinSummary = pinStore.listPins({ status: 'all', modelPath: relPath });
    const allModelPins = pinSummary.matched;
    const openPinCount = allModelPins.filter((p) => p.status === 'open' || p.status === 'in_progress').length;

    const autoShowReference =
      args.autoShowReference !== undefined
        ? args.autoShowReference
        : Boolean(args.referenceImage) || (isPendingTarget && mergedReferences.length > 0);

    const manifest: AssetManifest = {
      assetId,
      name: path.basename(targetAbs),
      absPath: targetAbs,
      relPath,
      projectRoot,
      format: ext,
      loadFormat,
      byteSize: stat?.size ?? 0,
      loadByteSize,
      modelMtimeMs: stat?.mtimeMs ?? 0,
      convertedFromFbx,
      conversionStatus,
      conversionMessage,
      blenderAvailable: this.fbxCache.isBlenderAvailable(),
      loaderMode,
      defaultTextureTier,
      revision: 1,
      preserveCameraView,
      pending: isPendingTarget || undefined,
      watchDir: resolvedWatchDir,
      autoShowReference: autoShowReference || undefined,
      stats,
      materials: companions.materials,
      textures: companions.textures,
      references: mergedReferences,
      lods: companions.lods,
      openPinCount,
      totalPinCount: allModelPins.length,
    };

    const texturesById = new Map<string, ResolvedTextureAsset>();
    for (const t of companions.textures) texturesById.set(t.id, t);
    const referencesById = new Map<string, ResolvedReferenceAsset>();
    for (const r of mergedReferences) referencesById.set(r.id, r);
    const lodLoadPaths = new Map<number, { loadPath: string; loadFormat: ModelFormat }>();
    if (!isPendingTarget) {
      lodLoadPaths.set(0, { loadPath, loadFormat });
    }

    const newCtx: LoadedAssetContext = {
      manifest,
      loadPath,
      loadFormat,
      lastModelMtimeMs: stat?.mtimeMs ?? 0,
      lodLoadPaths,
      texturesById,
      referencesById,
      explicitReferences,
      watchedMatPaths: companions.watchedMatPaths,
      watchedTextureDirs: companions.watchedTextureDirs,
      texturesDirOverride: resolvedTexturesDir,
      watchDir: resolvedWatchDir,
      autoShowReference,
      stripExternalImages,
      pinStore,
    };
    this.rememberAssetContext(newCtx);

    const preserveExistingActive = Boolean(args.keepActiveSession && this.active);
    if (!preserveExistingActive) {
      this.sessionSeq += 1;
      this.active = newCtx;

      const liveStageFile = path.join(projectRoot, '.raylens', 'live_stage.json');
      this.fileWatcher.watch(
        targetAbs,
        companions.textures,
        companions.watchedMatPaths,
        companions.watchedTextureDirs,
        liveStageFile,
        { pending: isPendingTarget, watchDir: resolvedWatchDir }
      );
      if (!isPendingTarget) {
        this.recordRecent(targetAbs, projectRoot, openedBy);
      }

      if (args.stageLabel) {
        this.liveStage = {
          status: isPendingTarget ? 'running' : 'synced',
          label: args.stageLabel,
          kind: isPendingTarget ? 'stage' : 'geometry',
          updatedAt: Date.now(),
        };
      } else if (isPendingTarget) {
        this.liveStage = {
          status: 'running',
          label: `Waiting for ${path.basename(targetAbs)}…`,
          kind: 'stage',
          updatedAt: Date.now(),
        };
      }

      this.saveLiveSession({
        activePath: targetAbs,
        referenceImages: explicitReferences.map((r) => r.absPath),
        texturesDir: resolvedTexturesDir,
        watchDir: resolvedWatchDir,
        stageLabel: args.stageLabel,
        updatedAt: Date.now(),
      });
    } else if (!isPendingTarget) {
      this.recordRecent(targetAbs, projectRoot, openedBy);
    }

    const recentModels = this.listWorkspaceModels({ directory: projectRoot, limit: 25 });
    const projectRecentModels = this.getRecentModels({ projectRoot, limit: 15 });
    const allRecentModels = this.getRecentModels({ limit: 15 });

    return {
      manifest,
      theme,
      pins: allModelPins,
      recentModels,
      projectRecentModels,
      allRecentModels,
      workspaceRoot: this.workspaceRoot,
      activeProjectRoot: projectRoot,
      initialView: args.initialView,
      stageLabel: args.stageLabel,
      liveStage: this.getLiveStage(),
      sessionSeq: this.sessionSeq,
    };
  }

  public async fetchAssetChunk(args: {
    assetId: string;
    absPath?: string;
    lodIndex?: number;
    chunkIndex: number;
    chunkSize?: number;
  }): Promise<{
    assetId: string;
    lodIndex: number;
    format: ModelFormat;
    chunkIndex: number;
    totalChunks: number;
    totalBytes: number;
    base64: string;
  }> {
    const ctx = await this.resolveAssetContext(args.assetId, args.absPath);
    if (!ctx) {
      throw new Error(`Asset not active: ${args.assetId}`);
    }

    const lodIndex = args.lodIndex ?? 0;
    let target = ctx.lodLoadPaths.get(lodIndex);
    if (!target) {
      const lodInfo = ctx.manifest.lods.find((l) => l.index === lodIndex);
      if (!lodInfo) throw new Error(`LOD index ${lodIndex} not found`);
      if (lodInfo.format === 'fbx') {
        const prep = await this.fbxCache.prepareFbx(
          lodInfo.absPath,
          ctx.manifest.loaderMode,
          ctx.stripExternalImages
        );
        target = { loadPath: prep.loadPath, loadFormat: prep.loadFormat };
      } else {
        target = { loadPath: lodInfo.absPath, loadFormat: lodInfo.format };
      }
      ctx.lodLoadPaths.set(lodIndex, target);
    }

    if (args.chunkIndex === 0) {
      await waitForCompleteModelFile(target.loadPath, 1500);
    }

    const chunkSize = Math.max(64 * 1024, Math.min(args.chunkSize ?? 680 * 1024, 700 * 1024));
    const st = fs.statSync(target.loadPath);
    const totalBytes = st.size;
    const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
    const idx = Math.max(0, Math.min(args.chunkIndex, totalChunks - 1));
    const offset = idx * chunkSize;
    const length = Math.min(chunkSize, Math.max(0, totalBytes - offset));

    const buf = Buffer.alloc(length);
    if (length > 0) {
      const fd = fs.openSync(target.loadPath, 'r');
      try {
        fs.readSync(fd, buf, 0, length, offset);
      } finally {
        fs.closeSync(fd);
      }
    }

    return {
      assetId: args.assetId,
      lodIndex,
      format: target.loadFormat,
      chunkIndex: idx,
      totalChunks,
      totalBytes,
      base64: buf.toString('base64'),
    };
  }

  public async fetchTextureOrRef(args: {
    assetId: string;
    absPath?: string;
    textureId: string;
    kind?: 'texture' | 'reference' | 'capture';
    maxSize?: number;
    chunkIndex?: number;
    chunkSize?: number;
  }): Promise<{
    textureId: string;
    mimeType: string;
    width: number;
    height: number;
    originalWidth: number;
    originalHeight: number;
    fileSizeBytes: number;
    absPath: string;
    chunkIndex: number;
    totalChunks: number;
    base64: string;
  }> {
    const ctx = await this.resolveAssetContext(args.assetId, args.absPath);
    if (!ctx) {
      throw new Error(`Asset not active: ${args.assetId}`);
    }

    let absPath = '';
    let originalWidth = 0;
    let originalHeight = 0;
    let fileSizeBytes = 0;

    if (args.kind === 'capture') {
      absPath = ctx.pinStore.resolveMediaPath(args.textureId);
      if (!fs.existsSync(absPath)) throw new Error(`Capture not found: ${args.textureId}`);
      fileSizeBytes = fs.statSync(absPath).size;
    } else if (args.kind === 'reference') {
      const ref = ctx.referencesById.get(args.textureId);
      if (!ref) throw new Error(`Reference not found: ${args.textureId}`);
      absPath = ref.absPath;
      originalWidth = ref.width;
      originalHeight = ref.height;
      fileSizeBytes = ref.byteSize;
    } else {
      const tex = ctx.texturesById.get(args.textureId);
      if (!tex) throw new Error(`Texture not found: ${args.textureId}`);
      absPath = tex.absPath;
      originalWidth = tex.originalWidth;
      originalHeight = tex.originalHeight;
      fileSizeBytes = tex.byteSize;
    }

    // Wait briefly if a live PIL/Blender script is mid-write on this PNG/JPG so we never read or cache truncated data
    await waitForCompleteImageFile(absPath, 1500);

    const maxSize = args.maxSize ?? 2048;
    const stNow = fs.statSync(absPath);
    const mtime = stNow.mtimeMs;
    fileSizeBytes = stNow.size;
    if (args.kind !== 'capture' && args.kind !== 'reference') {
      const texRec = ctx.texturesById.get(args.textureId);
      if (texRec) {
        texRec.mtimeMs = mtime;
        texRec.byteSize = stNow.size;
      }
    }
    const cacheKey = `${args.textureId}@${maxSize}@${mtime}@${stNow.size}`;
    let payload = this.textureCache.get(cacheKey);
    if (!payload) {
      const loaded = await loadResizedTextureBuffer(absPath, maxSize);
      payload = { key: cacheKey, ...loaded };
      this.textureCache.set(cacheKey, payload);
      if (this.textureCache.size > 24) {
        const oldest = this.textureCache.keys().next().value;
        if (oldest) this.textureCache.delete(oldest);
      }
    }

    const chunkSize = Math.max(64 * 1024, Math.min(args.chunkSize ?? 680 * 1024, 700 * 1024));
    const totalChunks = Math.max(1, Math.ceil(payload.buffer.length / chunkSize));
    const idx = Math.max(0, Math.min(args.chunkIndex ?? 0, totalChunks - 1));
    const slice = payload.buffer.subarray(idx * chunkSize, (idx + 1) * chunkSize);

    return {
      textureId: args.textureId,
      mimeType: payload.mimeType,
      width: payload.width || originalWidth,
      height: payload.height || originalHeight,
      originalWidth: originalWidth || payload.width,
      originalHeight: originalHeight || payload.height,
      fileSizeBytes,
      absPath,
      chunkIndex: idx,
      totalChunks,
      base64: slice.toString('base64'),
    };
  }

  public pollState(args: {
    assetId?: string;
    lastAssetRev?: number;
    lastThemeRev?: number;
    lastCmdId?: number;
    lastPinsRev?: number;
    lastSessionSeq?: number;
    followLive?: boolean;
  }): PollStateResponse {
    this.prismSync.reload();

    // Belt-and-suspenders fast stat check (<0.05ms): catch .raylens/live_stage.json AND atomic model writes
    // even if macOS FSEvents coalesced an event or .raylens/ was just created!
    if (this.active) {
      const cur = this.active;
      const stageFile = path.join(cur.manifest.projectRoot, '.raylens', 'live_stage.json');
      try {
        if (fs.existsSync(stageFile)) {
          const st = fs.statSync(stageFile);
          if (st.mtimeMs > this.lastStageFileMtimeMs) {
            this.lastStageFileMtimeMs = st.mtimeMs;
            const parsed = readLiveStageFileSync(stageFile);
            if (parsed) this.handleIncomingLiveStage(parsed);
          }
        }
      } catch {
        // ignore
      }

      if (cur.manifest.pending && !this.promotingStage) {
        try {
          if (fs.existsSync(cur.manifest.absPath)) {
            const st = fs.statSync(cur.manifest.absPath);
            if (st.isFile() && st.size > 0) {
              void this.promoteOrSwitchModel(cur.manifest.absPath, {
                stageLabel: this.liveStage?.label || `First export · ${cur.manifest.name}`,
              });
            }
          }
        } catch {
          // ignore
        }
      } else if (!cur.manifest.pending) {
        let modelUpdated = false;
        try {
          if (fs.existsSync(cur.manifest.absPath)) {
            const st = fs.statSync(cur.manifest.absPath);
            if (st.isFile() && st.size > 0 && st.mtimeMs > cur.lastModelMtimeMs + 5 && isCompleteModelFileSync(cur.manifest.absPath)) {
              modelUpdated = true;
              cur.lastModelMtimeMs = st.mtimeMs;
              cur.manifest.modelMtimeMs = st.mtimeMs;
              cur.manifest.byteSize = st.size;
              this.refreshContextTextureStats(cur);
              if (cur.manifest.format === 'fbx' && this.fbxCache.shouldUseGlbCache(cur.manifest.absPath, cur.manifest.loaderMode)) {
                this.syncChangedFbxGeometry(cur, st.size);
              } else {
                cur.manifest.loadByteSize = st.size;
                const ev = this.fileWatcher.bumpRevision({ kind: 'geometry', changedTextureIds: [] });
                cur.manifest.revision = ev.revision;
              }
            }
          }
        } catch {
          // ignore
        }

        // Fast stat check on external PBR textures too: catches macOS FSEvents coalesced/skipped os.replace() edits!
        if (!modelUpdated) {
          const texChangedIds = this.refreshContextTextureStats(cur);
          if (texChangedIds.length > 0) {
            const ev = this.fileWatcher.bumpRevision({ kind: 'texture', changedTextureIds: texChangedIds });
            cur.manifest.revision = ev.revision;
            const changedSlots = texChangedIds
              .map((id) => cur.texturesById.get(id)?.slot)
              .filter((s): s is NonNullable<typeof s> => Boolean(s));
            this.liveStage = {
              status: 'synced',
              label:
                changedSlots.length > 0
                  ? `Textures synced (${Array.from(new Set(changedSlots)).join(', ')})`
                  : 'Textures synced from disk',
              kind: 'texture',
              updatedAt: Date.now(),
            };
          }
        }
      }
    }

    const themeRev = this.prismSync.getRevision();
    const assetRev = this.active ? this.fileWatcher.getRevision() : 0;
    const lastEv = this.fileWatcher.getLastEvent();
    const pinStore = this.getActivePinStore();
    const pinsRev = pinStore.getRevision();
    const followLive = args.followLive !== false;

    // CRITICAL FIX: Detect when an agent opened a DIFFERENT model or promoted a pending model -> live!
    const assetSwitched =
      followLive &&
      Boolean(this.active) &&
      (args.assetId !== this.active!.manifest.assetId ||
        (args.lastSessionSeq !== undefined && this.sessionSeq > args.lastSessionSeq));

    const assetChanged =
      !assetSwitched &&
      Boolean(this.active) &&
      args.assetId === this.active?.manifest.assetId &&
      args.lastAssetRev !== undefined &&
      assetRev > args.lastAssetRev;

    const commands = this.commands.filter((c) => c.id > (args.lastCmdId ?? 0));

    // Expire stale 'synced' badges automatically after 6s so idle polling stays quiet
    let activeStage = this.liveStage;
    if (activeStage && activeStage.status === 'synced' && Date.now() - activeStage.updatedAt > 6000) {
      activeStage = null;
    }

    const resp: PollStateResponse = {
      activeAssetId: this.active?.manifest.assetId,
      assetSwitched: assetSwitched || undefined,
      sessionSeq: this.sessionSeq,
      assetRevision: assetRev,
      assetChangeKind: assetChanged ? (lastEv?.kind ?? 'geometry') : 'none',
      changedTextureIds: assetChanged ? (lastEv?.changedTextureIds ?? []) : [],
      liveStage: activeStage,
      themeRevision: themeRev,
      commands,
      pinsRevision: pinsRev,
    };

    if ((assetSwitched || assetChanged) && this.active) {
      resp.manifest = this.active.manifest;
    }
    if (args.lastThemeRev === undefined || themeRev > args.lastThemeRev) {
      resp.theme = this.prismSync.getProfile();
    }
    if (
      this.active &&
      (assetSwitched || (args.lastPinsRev !== undefined && pinsRev > args.lastPinsRev))
    ) {
      resp.pins = pinStore.listPins({ status: 'all', modelPath: this.active.manifest.relPath }).matched;
    }
    return resp;
  }

  public requestViewerCapture(
    payload: Omit<CaptureRequestPayload, 'requestId'>,
    timeoutMs = 8000
  ): Promise<{
    absPath: string;
    compareAbsPath?: string;
  }> {
    const requestId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.enqueueCommand('capture_view', { ...payload, requestId });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCaptures.delete(requestId);
        reject(new Error('Timed out waiting for RayLens viewer canvas capture. Ensure the RayLens side pane is open.'));
      }, timeoutMs);
      this.pendingCaptures.set(requestId, { resolve, reject, timer });
    });
  }

  public async fulfillCapture(args: {
    requestId?: string;
    pinId?: string;
    kind: 'snapshot' | 'after';
    pngBase64: string;
  }): Promise<{ absPath: string; compareAbsPath?: string; pin?: PinRecord }> {
    const pinStore = this.getActivePinStore();
    let result: { absPath: string; compareAbsPath?: string; pin?: PinRecord };

    if (args.kind === 'after' && args.pinId) {
      const saved = await pinStore.saveAfterCaptureAndCompare(args.pinId, args.pngBase64);
      if (!saved) throw new Error(`Pin not found: ${args.pinId}`);
      result = {
        absPath: saved.afterAbsPath,
        compareAbsPath: saved.compareAbsPath || undefined,
        pin: saved.pin,
      };
    } else {
      const prefix = args.pinId || this.active?.manifest.name.replace(/\.[^.]+$/, '') || 'view';
      const absPath = pinStore.saveStandaloneSnapshot(prefix, args.pngBase64);
      result = { absPath };
    }

    if (args.requestId) {
      const waiter = this.pendingCaptures.get(args.requestId);
      if (waiter) {
        clearTimeout(waiter.timer);
        this.pendingCaptures.delete(args.requestId);
        waiter.resolve({ absPath: result.absPath, compareAbsPath: result.compareAbsPath });
      }
    }

    return result;
  }

  private loadRecent(): void {
    try {
      if (!fs.existsSync(this.recentJsonPath)) return;
      const parsed = JSON.parse(fs.readFileSync(this.recentJsonPath, 'utf8'));
      if (!Array.isArray(parsed)) return;

      const now = Date.now();
      const loaded: StoredRecentRecord[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < parsed.length; i++) {
        const item = parsed[i];
        // Backward-compatible migration from v0.1 string[] format
        if (typeof item === 'string') {
          const abs = path.resolve(item);
          if (seen.has(abs)) continue;
          seen.add(abs);
          loaded.push({
            absPath: abs,
            projectRoot: detectProjectRoot(abs),
            lastOpenedAt: now - i * 60_000,
            openCount: 1,
            openedBy: 'agent',
          });
        } else if (item && typeof item === 'object' && typeof (item as StoredRecentRecord).absPath === 'string') {
          const rec = item as Partial<StoredRecentRecord>;
          const abs = path.resolve(rec.absPath!);
          if (seen.has(abs)) continue;
          seen.add(abs);
          loaded.push({
            absPath: abs,
            projectRoot: rec.projectRoot ? path.resolve(rec.projectRoot) : detectProjectRoot(abs),
            lastOpenedAt: typeof rec.lastOpenedAt === 'number' ? rec.lastOpenedAt : now - i * 60_000,
            openCount: typeof rec.openCount === 'number' && rec.openCount > 0 ? rec.openCount : 1,
            openedBy: rec.openedBy === 'user' ? 'user' : 'agent',
          });
        }
      }
      loaded.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
      this.recentRecords = loaded.slice(0, 100);
    } catch {
      this.recentRecords = [];
    }
  }

  private recordRecent(absPath: string, projectRoot: string, openedBy: 'agent' | 'user'): void {
    const resolved = path.resolve(absPath);
    const existing = this.recentRecords.find((r) => r.absPath === resolved);
    const entry: StoredRecentRecord = {
      absPath: resolved,
      projectRoot: path.resolve(projectRoot),
      lastOpenedAt: Date.now(),
      openCount: (existing?.openCount ?? 0) + 1,
      openedBy,
    };
    this.recentRecords = [entry, ...this.recentRecords.filter((r) => r.absPath !== resolved)].slice(0, 100);
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.recentJsonPath, JSON.stringify(this.recentRecords, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }

  private loadLiveSession(): StoredLiveSession | null {
    try {
      if (!fs.existsSync(this.liveSessionJsonPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.liveSessionJsonPath, 'utf8')) as Partial<StoredLiveSession>;
      if (!parsed || typeof parsed.activePath !== 'string') return null;
      return {
        activePath: parsed.activePath,
        referenceImages: Array.isArray(parsed.referenceImages)
          ? parsed.referenceImages.filter((x): x is string => typeof x === 'string')
          : [],
        texturesDir: typeof parsed.texturesDir === 'string' ? parsed.texturesDir : undefined,
        watchDir: typeof parsed.watchDir === 'string' ? parsed.watchDir : undefined,
        stageLabel: typeof parsed.stageLabel === 'string' ? parsed.stageLabel : undefined,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      };
    } catch {
      return null;
    }
  }

  private saveLiveSession(session: StoredLiveSession): void {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.liveSessionJsonPath, JSON.stringify(session, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }
}
