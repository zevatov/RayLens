import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AssetManifest,
  CaptureRequestPayload,
  LoaderStrategy,
  ModelFormat,
  OpenModelToolOutput,
  PinRecord,
  PinStatus,
  PollStateResponse,
  PrismThemeProfile,
  ResolvedReferenceAsset,
  ResolvedTextureAsset,
  TextureQualityTier,
  ViewControlPayload,
  ViewportCommand,
  WorkspaceModelEntry,
} from '@raylens/shared';
import { inspectAssetStats } from './asset-inspector.js';
import { FbxGlbCache } from './fbx-cache.js';
import { AssetFileWatcher } from './file-watcher.js';
import { loadResizedTextureBuffer } from './image-composer.js';
import { PinStore } from './pin-store.js';
import { PrismThemeSync } from './prism-theme-sync.js';
import { resolveAssetCompanionFiles } from './texture-resolver.js';
import { detectProjectRoot, scanWorkspaceModels } from './workspace-scanner.js';

const MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl']);

interface LoadedAssetContext {
  manifest: AssetManifest;
  loadPath: string;
  loadFormat: ModelFormat;
  lodLoadPaths: Map<number, { loadPath: string; loadFormat: ModelFormat }>;
  texturesById: Map<string, ResolvedTextureAsset>;
  referencesById: Map<string, ResolvedReferenceAsset>;
  watchedMatPaths: string[];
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
  private defaultPinStore: PinStore;
  private commandSeq = 0;
  private readonly commands: ViewportCommand[] = [];
  private readonly pendingCaptures = new Map<string, PendingCaptureWaiter>();
  private readonly textureCache = new Map<string, CachedTexturePayload>();
  private recentPaths: string[] = [];
  private readonly recentJsonPath: string;

  constructor(options: { dataDir?: string; workspaceRoot?: string; prismConfigPath?: string } = {}) {
    this.dataDir = path.resolve(
      options.dataDir || process.env.RAYLENS_DATA_DIR || path.join(os.tmpdir(), 'raylens-data')
    );
    this.workspaceRoot = path.resolve(options.workspaceRoot || process.cwd());
    this.recentJsonPath = path.join(this.dataDir, 'recent.json');
    this.prismSync = new PrismThemeSync(options.prismConfigPath);
    this.fbxCache = new FbxGlbCache(path.join(this.dataDir, 'cache'));
    this.fileWatcher = new AssetFileWatcher();
    this.defaultPinStore = new PinStore(detectProjectRoot(this.workspaceRoot));

    this.loadRecent();

    this.fileWatcher.setOnChange((ev) => {
      if (!this.active) return;
      this.active.manifest.revision = ev.revision;
      // Clear cached resized textures on texture edits
      for (const texId of ev.changedTextureIds) {
        for (const key of Array.from(this.textureCache.keys())) {
          if (key.startsWith(`${texId}@`)) this.textureCache.delete(key);
        }
      }
      // If geometry changed on disk, re-prepare FBX cache in background so next chunk pull gets updated mesh
      if (ev.kind === 'geometry' && this.active.manifest.format === 'fbx') {
        const cur = this.active;
        void this.fbxCache
          .prepareFbx(cur.manifest.absPath, cur.manifest.loaderMode, cur.manifest.textures.length > 0)
          .then((prep) => {
            if (this.active !== cur) return;
            cur.loadPath = prep.loadPath;
            cur.loadFormat = prep.loadFormat;
            cur.lodLoadPaths.set(0, { loadPath: prep.loadPath, loadFormat: prep.loadFormat });
            cur.manifest.loadFormat = prep.loadFormat;
            cur.manifest.loadByteSize = fs.existsSync(prep.loadPath)
              ? fs.statSync(prep.loadPath).size
              : cur.manifest.byteSize;
            cur.manifest.convertedFromFbx = prep.convertedFromFbx;
            cur.manifest.conversionStatus = prep.conversionStatus;
          })
          .catch(() => {
            // fallback keeps previous path
          });
      }
    });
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

  public resolveModelPath(inputPath?: string): string | null {
    if (!inputPath || !inputPath.trim()) return null;
    const trimmed = inputPath.trim().replace(/^file:\/\//i, '');
    const decoded = trimmed.startsWith('/') ? decodeURIComponent(trimmed) : trimmed;
    const candidates = path.isAbsolute(decoded)
      ? [decoded]
      : [
          path.resolve(this.workspaceRoot, decoded),
          this.active ? path.resolve(this.active.manifest.projectRoot, decoded) : '',
        ].filter(Boolean);

    for (const c of candidates) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) {
        const ext = path.extname(c).toLowerCase();
        if (MODEL_EXTS.has(ext)) return path.resolve(c);
      }
    }
    return null;
  }

  public listWorkspaceModels(options: { directory?: string; query?: string; limit?: number } = {}): WorkspaceModelEntry[] {
    const dir = options.directory
      ? path.isAbsolute(options.directory)
        ? options.directory
        : path.resolve(this.workspaceRoot, options.directory)
      : this.active?.manifest.projectRoot || this.workspaceRoot;
    return scanWorkspaceModels(dir, { query: options.query, limit: options.limit });
  }

  public async openModel(args: {
    path?: string;
    preserveCameraView?: boolean;
    referenceImage?: string;
    loaderMode?: LoaderStrategy;
    initialView?: ViewControlPayload;
  } = {}): Promise<OpenModelToolOutput> {
    const theme = this.getThemeProfile();
    let targetAbs: string | null = null;

    if (args.path) {
      targetAbs = this.resolveModelPath(args.path);
      if (!targetAbs) {
        throw new Error(`3D model not found or unsupported format: "${args.path}"`);
      }
    } else if (this.active && fs.existsSync(this.active.manifest.absPath)) {
      targetAbs = this.active.manifest.absPath;
    } else {
      // Try last recent model that still exists
      for (const rp of this.recentPaths) {
        if (fs.existsSync(rp)) {
          targetAbs = rp;
          break;
        }
      }
    }

    if (!targetAbs) {
      const recentModels = this.listWorkspaceModels({ limit: 30 });
      return {
        manifest: null,
        theme,
        pins: this.defaultPinStore.listPins({ status: 'all' }).matched,
        recentModels,
        workspaceRoot: this.workspaceRoot,
        initialView: args.initialView,
      };
    }

    const isSameModel = this.active?.manifest.absPath === targetAbs;
    const preserveCameraView = args.preserveCameraView ?? isSameModel;
    const loaderMode: LoaderStrategy = args.loaderMode ?? 'auto';

    const ext = path.extname(targetAbs).toLowerCase().slice(1) as ModelFormat;
    const stat = fs.statSync(targetAbs);
    const projectRoot = detectProjectRoot(targetAbs);
    const relPath = path.relative(projectRoot, targetAbs).split(path.sep).join('/');
    const pinStore = new PinStore(projectRoot);
    const companions = resolveAssetCompanionFiles(targetAbs, projectRoot);

    // Optional explicit reference image override
    if (args.referenceImage) {
      const refAbs = path.isAbsolute(args.referenceImage)
        ? args.referenceImage
        : path.resolve(projectRoot, args.referenceImage);
      if (fs.existsSync(refAbs) && fs.statSync(refAbs).isFile()) {
        const already = companions.references.some((r) => r.absPath === refAbs);
        if (!already) {
          const rStat = fs.statSync(refAbs);
          companions.references.unshift({
            id: `ref_${crypto.createHash('sha1').update(refAbs).digest('hex').slice(0, 10)}`,
            name: path.basename(refAbs),
            absPath: refAbs,
            relPath: path.relative(projectRoot, refAbs).split(path.sep).join('/'),
            width: 0,
            height: 0,
            byteSize: rStat.size,
          });
        }
      }
    }

    let loadPath = targetAbs;
    let loadFormat: ModelFormat = ext;
    let convertedFromFbx = false;
    let conversionStatus: AssetManifest['conversionStatus'] = 'direct';
    let conversionMessage: string | undefined;

    if (ext === 'fbx') {
      const prep = await this.fbxCache.prepareFbx(
        targetAbs,
        loaderMode,
        companions.textures.length > 0
      );
      loadPath = prep.loadPath;
      loadFormat = prep.loadFormat;
      convertedFromFbx = prep.convertedFromFbx;
      conversionStatus = prep.conversionStatus;
      conversionMessage = prep.conversionMessage;
    }

    const loadByteSize = fs.existsSync(loadPath) ? fs.statSync(loadPath).size : stat.size;
    const stats = await inspectAssetStats(targetAbs, ext, loadPath, loadFormat);

    // Pick smart Fast-Start default texture tier:
    // If asset has >= 3 large (>4MB) textures (e.g. 4K packs), default to 2K Fast-Start; otherwise 2K/native
    const largeTexCount = companions.textures.filter((t) => t.byteSize > 4 * 1024 * 1024).length;
    const defaultTextureTier: TextureQualityTier = largeTexCount >= 1 ? '2k' : 'native';

    const assetId = `asset_${crypto
      .createHash('sha1')
      .update(`${targetAbs}|${stat.mtimeMs}|${loadFormat}|${loaderMode}`)
      .digest('hex')
      .slice(0, 12)}`;

    const pinSummary = pinStore.listPins({ status: 'all', modelPath: relPath });
    const allModelPins = pinSummary.matched;
    const openPinCount = allModelPins.filter((p) => p.status === 'open' || p.status === 'in_progress').length;

    const manifest: AssetManifest = {
      assetId,
      name: path.basename(targetAbs),
      absPath: targetAbs,
      relPath,
      projectRoot,
      format: ext,
      loadFormat,
      byteSize: stat.size,
      loadByteSize,
      convertedFromFbx,
      conversionStatus,
      conversionMessage,
      blenderAvailable: this.fbxCache.isBlenderAvailable(),
      loaderMode,
      defaultTextureTier,
      revision: 1,
      preserveCameraView,
      stats,
      materials: companions.materials,
      textures: companions.textures,
      references: companions.references,
      lods: companions.lods,
      openPinCount,
      totalPinCount: allModelPins.length,
    };

    const texturesById = new Map<string, ResolvedTextureAsset>();
    for (const t of companions.textures) texturesById.set(t.id, t);
    const referencesById = new Map<string, ResolvedReferenceAsset>();
    for (const r of companions.references) referencesById.set(r.id, r);
    const lodLoadPaths = new Map<number, { loadPath: string; loadFormat: ModelFormat }>();
    lodLoadPaths.set(0, { loadPath, loadFormat });

    this.active = {
      manifest,
      loadPath,
      loadFormat,
      lodLoadPaths,
      texturesById,
      referencesById,
      watchedMatPaths: companions.watchedMatPaths,
      pinStore,
    };

    this.fileWatcher.watch(targetAbs, companions.textures, companions.watchedMatPaths);
    this.recordRecent(targetAbs);

    const recentModels = this.listWorkspaceModels({ directory: projectRoot, limit: 25 });
    return {
      manifest,
      theme,
      pins: allModelPins,
      recentModels,
      workspaceRoot: projectRoot,
      initialView: args.initialView,
    };
  }

  public async fetchAssetChunk(args: {
    assetId: string;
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
    if (!this.active || this.active.manifest.assetId !== args.assetId) {
      throw new Error(`Asset not active: ${args.assetId}`);
    }

    const lodIndex = args.lodIndex ?? 0;
    let target = this.active.lodLoadPaths.get(lodIndex);
    if (!target) {
      const lodInfo = this.active.manifest.lods.find((l) => l.index === lodIndex);
      if (!lodInfo) throw new Error(`LOD index ${lodIndex} not found`);
      if (lodInfo.format === 'fbx') {
        const prep = await this.fbxCache.prepareFbx(
          lodInfo.absPath,
          this.active.manifest.loaderMode,
          this.active.manifest.textures.length > 0
        );
        target = { loadPath: prep.loadPath, loadFormat: prep.loadFormat };
      } else {
        target = { loadPath: lodInfo.absPath, loadFormat: lodInfo.format };
      }
      this.active.lodLoadPaths.set(lodIndex, target);
    }

    const chunkSize = Math.max(64 * 1024, Math.min(args.chunkSize ?? 512 * 1024, 512 * 1024));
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
    if (!this.active || this.active.manifest.assetId !== args.assetId) {
      throw new Error(`Asset not active: ${args.assetId}`);
    }

    let absPath = '';
    let originalWidth = 0;
    let originalHeight = 0;
    let fileSizeBytes = 0;

    if (args.kind === 'capture') {
      absPath = this.active.pinStore.resolveMediaPath(args.textureId);
      if (!fs.existsSync(absPath)) throw new Error(`Capture not found: ${args.textureId}`);
      fileSizeBytes = fs.statSync(absPath).size;
    } else if (args.kind === 'reference') {
      const ref = this.active.referencesById.get(args.textureId);
      if (!ref) throw new Error(`Reference not found: ${args.textureId}`);
      absPath = ref.absPath;
      originalWidth = ref.width;
      originalHeight = ref.height;
      fileSizeBytes = ref.byteSize;
    } else {
      const tex = this.active.texturesById.get(args.textureId);
      if (!tex) throw new Error(`Texture not found: ${args.textureId}`);
      absPath = tex.absPath;
      originalWidth = tex.originalWidth;
      originalHeight = tex.originalHeight;
      fileSizeBytes = tex.byteSize;
    }

    const maxSize = args.maxSize ?? 2048;
    const mtime = fs.statSync(absPath).mtimeMs;
    const cacheKey = `${args.textureId}@${maxSize}@${mtime}`;
    let payload = this.textureCache.get(cacheKey);
    if (!payload) {
      const loaded = await loadResizedTextureBuffer(absPath, maxSize);
      payload = { key: cacheKey, ...loaded };
      this.textureCache.set(cacheKey, payload);
      // Cap texture cache to 24 entries
      if (this.textureCache.size > 24) {
        const oldest = this.textureCache.keys().next().value;
        if (oldest) this.textureCache.delete(oldest);
      }
    }

    const chunkSize = Math.max(64 * 1024, Math.min(args.chunkSize ?? 512 * 1024, 512 * 1024));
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
  }): PollStateResponse {
    this.prismSync.reload();
    const themeRev = this.prismSync.getRevision();
    const assetRev = this.active ? this.fileWatcher.getRevision() : 0;
    const lastEv = this.fileWatcher.getLastEvent();
    const pinStore = this.getActivePinStore();
    const pinsRev = pinStore.getRevision();

    const assetChanged =
      Boolean(this.active) &&
      args.assetId === this.active?.manifest.assetId &&
      args.lastAssetRev !== undefined &&
      assetRev > args.lastAssetRev;

    const commands = this.commands.filter((c) => c.id > (args.lastCmdId ?? 0));

    const resp: PollStateResponse = {
      assetRevision: assetRev,
      assetChangeKind: assetChanged ? (lastEv?.kind ?? 'geometry') : 'none',
      changedTextureIds: assetChanged ? (lastEv?.changedTextureIds ?? []) : [],
      themeRevision: themeRev,
      commands,
      pinsRevision: pinsRev,
    };

    if (assetChanged && this.active) {
      resp.manifest = this.active.manifest;
    }
    if (args.lastThemeRev === undefined || themeRev > args.lastThemeRev) {
      resp.theme = this.prismSync.getProfile();
    }
    if (args.lastPinsRev !== undefined && pinsRev > args.lastPinsRev && this.active) {
      resp.pins = pinStore.listPins({ status: 'all', modelPath: this.active.manifest.relPath }).matched;
    }
    return resp;
  }

  public requestViewerCapture(payload: Omit<CaptureRequestPayload, 'requestId'>, timeoutMs = 8000): Promise<{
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
      if (fs.existsSync(this.recentJsonPath)) {
        const arr = JSON.parse(fs.readFileSync(this.recentJsonPath, 'utf8'));
        if (Array.isArray(arr)) this.recentPaths = arr.filter((x): x is string => typeof x === 'string').slice(0, 20);
      }
    } catch {
      this.recentPaths = [];
    }
  }

  private recordRecent(absPath: string): void {
    this.recentPaths = [absPath, ...this.recentPaths.filter((p) => p !== absPath)].slice(0, 20);
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.recentJsonPath, JSON.stringify(this.recentPaths, null, 2), 'utf8');
    } catch {
      // non-fatal
    }
  }
}
