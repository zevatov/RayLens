import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AssetManifest,
  CaptureRequestPayload,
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
import { AssetFileWatcher } from './file-watcher.js';
import { loadResizedTextureBuffer } from './image-composer.js';
import { PinStore } from './pin-store.js';
import { PrismThemeSync } from './prism-theme-sync.js';
import { clearProjectTextureIndexCache, resolveAssetCompanionFiles } from './texture-resolver.js';
import { detectProjectRoot, scanWorkspaceModels } from './workspace-scanner.js';

const MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl']);

interface StoredRecentRecord {
  absPath: string;
  projectRoot: string;
  lastOpenedAt: number;
  openCount: number;
  openedBy: 'agent' | 'user';
}

interface LoadedAssetContext {
  manifest: AssetManifest;
  loadPath: string;
  loadFormat: ModelFormat;
  lodLoadPaths: Map<number, { loadPath: string; loadFormat: ModelFormat }>;
  texturesById: Map<string, ResolvedTextureAsset>;
  referencesById: Map<string, ResolvedReferenceAsset>;
  watchedMatPaths: string[];
  watchedTextureDirs: string[];
  texturesDirOverride?: string;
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
  private defaultPinStore: PinStore;
  private commandSeq = 0;
  private readonly commands: ViewportCommand[] = [];
  private readonly pendingCaptures = new Map<string, PendingCaptureWaiter>();
  private readonly textureCache = new Map<string, CachedTexturePayload>();
  private recentRecords: StoredRecentRecord[] = [];
  private readonly recentJsonPath: string;
  private liveStage: LiveStageState | null = null;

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

    this.fileWatcher.setOnLiveStage((stage) => {
      this.liveStage = stage;
    });

    this.fileWatcher.setOnChange((ev) => {
      if (!this.active) return;
      const cur = this.active;
      cur.manifest.revision = ev.revision;

      // Clear cached resized textures on texture edits
      for (const texId of ev.changedTextureIds) {
        for (const key of Array.from(this.textureCache.keys())) {
          if (key.startsWith(`${texId}@`)) this.textureCache.delete(key);
        }
      }

      // If new companion textures or .mat files appeared/changed, re-resolve immediately!
      if (ev.needsCompanionRescan) {
        clearProjectTextureIndexCache();
        try {
          const companions = resolveAssetCompanionFiles(
            cur.manifest.absPath,
            cur.manifest.projectRoot,
            { texturesDir: cur.texturesDirOverride }
          );
          cur.manifest.materials = companions.materials;
          cur.manifest.textures = companions.textures;
          cur.manifest.references = companions.references;
          cur.manifest.lods = companions.lods;
          cur.texturesById.clear();
          for (const t of companions.textures) cur.texturesById.set(t.id, t);
          cur.referencesById.clear();
          for (const r of companions.references) cur.referencesById.set(r.id, r);
          cur.watchedMatPaths = companions.watchedMatPaths;
          cur.watchedTextureDirs = companions.watchedTextureDirs;
          cur.stripExternalImages = this.shouldStripFbxImages(companions);
        } catch {
          // keep previous companion state if transient FS race
        }
      }

      // Update live stage banner so user sees instant feedback
      const changedNames = ev.changedTextureIds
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

      // If geometry changed on disk, re-prepare FBX cache in background so next chunk pull gets updated mesh
      if (ev.kind === 'geometry' && cur.manifest.format === 'fbx') {
        void this.fbxCache
          .prepareFbx(cur.manifest.absPath, cur.manifest.loaderMode, cur.stripExternalImages)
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
    stageLabel?: string;
    loaderMode?: LoaderStrategy;
    initialView?: ViewControlPayload;
    openedBy?: 'agent' | 'user';
  } = {}): Promise<OpenModelToolOutput> {
    const theme = this.getThemeProfile();
    const openedBy = args.openedBy ?? 'agent';
    let targetAbs: string | null = null;

    if (args.path) {
      targetAbs = this.resolveModelPath(args.path);
      if (!targetAbs) {
        throw new Error(`3D model not found or unsupported format: "${args.path}"`);
      }
    } else if (this.active && fs.existsSync(this.active.manifest.absPath)) {
      targetAbs = this.active.manifest.absPath;
    } else {
      for (const rec of this.recentRecords) {
        if (fs.existsSync(rec.absPath)) {
          targetAbs = rec.absPath;
          break;
        }
      }
    }

    if (!targetAbs) {
      const activeProjectRoot = this.getActiveProjectRoot();
      const recentModels = this.listWorkspaceModels({ directory: activeProjectRoot, limit: 60 });
      const projectRecentModels = this.getRecentModels({ projectRoot: activeProjectRoot, limit: 30 });
      const allRecentModels = this.getRecentModels({ limit: 40 });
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

    let resolvedTexturesDir: string | undefined;
    if (args.texturesDir) {
      const cand = path.isAbsolute(args.texturesDir)
        ? args.texturesDir
        : path.resolve(projectRoot, args.texturesDir);
      if (fs.existsSync(cand) && fs.statSync(cand).isDirectory()) {
        resolvedTexturesDir = cand;
      }
    }

    // Refresh project-wide Tier-3 texture index on explicit openModel so newly created maps/materials are always visible
    clearProjectTextureIndexCache();

    const companions = resolveAssetCompanionFiles(targetAbs, projectRoot, {
      texturesDir: resolvedTexturesDir,
    });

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
    const stripExternalImages = this.shouldStripFbxImages(companions);

    if (ext === 'fbx') {
      const prep = await this.fbxCache.prepareFbx(targetAbs, loaderMode, stripExternalImages);
      loadPath = prep.loadPath;
      loadFormat = prep.loadFormat;
      convertedFromFbx = prep.convertedFromFbx;
      conversionStatus = prep.conversionStatus;
      conversionMessage = prep.conversionMessage;
    }

    const loadByteSize = fs.existsSync(loadPath) ? fs.statSync(loadPath).size : stat.size;
    const stats = await inspectAssetStats(targetAbs, ext, loadPath, loadFormat);

    const largeTexCount = companions.textures.filter((t) => t.byteSize > 4 * 1024 * 1024).length;
    const defaultTextureTier: TextureQualityTier = largeTexCount >= 1 ? '2k' : 'native';

    const assetId = `asset_${crypto
      .createHash('sha1')
      .update(`${targetAbs}|${stat.mtimeMs}|${loadFormat}|${loaderMode}|${companions.textures.length}`)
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
      watchedTextureDirs: companions.watchedTextureDirs,
      texturesDirOverride: resolvedTexturesDir,
      stripExternalImages,
      pinStore,
    };

    const liveStageFile = path.join(projectRoot, '.raylens', 'live_stage.json');
    this.fileWatcher.watch(
      targetAbs,
      companions.textures,
      companions.watchedMatPaths,
      companions.watchedTextureDirs,
      liveStageFile
    );
    this.recordRecent(targetAbs, projectRoot, openedBy);

    if (args.stageLabel) {
      this.liveStage = {
        status: 'synced',
        label: args.stageLabel,
        kind: 'geometry',
        updatedAt: Date.now(),
      };
    }

    const recentModels = this.listWorkspaceModels({ directory: projectRoot, limit: 60 });
    const projectRecentModels = this.getRecentModels({ projectRoot, limit: 30 });
    const allRecentModels = this.getRecentModels({ limit: 40 });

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
          this.active.stripExternalImages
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

    // Expire stale 'synced' badges automatically after 6s so idle polling stays quiet
    let activeStage = this.liveStage;
    if (activeStage && activeStage.status === 'synced' && Date.now() - activeStage.updatedAt > 6000) {
      activeStage = null;
    }

    const resp: PollStateResponse = {
      assetRevision: assetRev,
      assetChangeKind: assetChanged ? (lastEv?.kind ?? 'geometry') : 'none',
      changedTextureIds: assetChanged ? (lastEv?.changedTextureIds ?? []) : [],
      liveStage: activeStage,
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
}
