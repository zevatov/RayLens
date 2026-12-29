import fs from 'node:fs';
import path from 'node:path';
import type { LiveStageState, ResolvedTextureAsset } from '@raylens/shared';

const WATCH_IMAGE_RE = /\.(?:png|jpg|jpeg|webp|tga|bmp)$/i;
const WATCH_MODEL_RE = /\.(?:glb|gltf|fbx|obj|stl)$/i;
const IGNORE_NEW_FILE_RE = /^(?:\.|~|tmp[_\-]|temp[_\-]|debug[_\-]|qa[_\-]|bake[_\-]|baked[_\-])|\.(?:tmp|part|swp|meta|bak|blend\d*)$/i;

export interface AssetWatchEvent {
  revision: number;
  kind: 'geometry' | 'texture';
  changedTextureIds: string[];
  needsCompanionRescan?: boolean;
  /** Set when a pending target model or a newly exported stage model appears in watchDir. */
  discoveredModelPath?: string;
}

export function readLiveStageFileSync(liveStageFilePath: string): LiveStageState | null {
  try {
    if (!fs.existsSync(liveStageFilePath)) return null;
    const raw = JSON.parse(fs.readFileSync(liveStageFilePath, 'utf8')) as {
      status?: string;
      label?: string;
      kind?: 'geometry' | 'texture' | 'stage';
      updatedAt?: number;
      stageSeq?: number;
      modelPath?: string;
      previewPath?: string;
      referenceImage?: string;
      texturesDir?: string;
    };
    const status =
      raw.status === 'running' || raw.status === 'synced' || raw.status === 'idle'
        ? raw.status
        : 'running';
    return {
      status,
      label: typeof raw.label === 'string' ? raw.label : '',
      kind: raw.kind ?? 'stage',
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
      stageSeq: typeof raw.stageSeq === 'number' ? raw.stageSeq : undefined,
      modelPath: typeof raw.modelPath === 'string' ? raw.modelPath : undefined,
      previewPath: typeof raw.previewPath === 'string' ? raw.previewPath : undefined,
      referenceImage: typeof raw.referenceImage === 'string' ? raw.referenceImage : undefined,
      texturesDir: typeof raw.texturesDir === 'string' ? raw.texturesDir : undefined,
    };
  } catch {
    return null;
  }
}

function findNearestExistingDir(targetPath: string): string | null {
  let cur = path.resolve(targetPath);
  for (let i = 0; i < 8; i++) {
    try {
      if (fs.existsSync(cur) && fs.statSync(cur).isDirectory()) return cur;
    } catch {
      // ignore
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

export class AssetFileWatcher {
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingGeometry = false;
  private pendingRescan = false;
  private pendingTextureIds = new Set<string>();
  private pendingDiscoveredModel: string | null = null;
  private revision = 1;
  private lastEvent: AssetWatchEvent | null = null;
  private onChangeCallback?: (ev: AssetWatchEvent) => void;
  private onLiveStageCallback?: (stage: LiveStageState) => void;
  private watchedStageFilePath?: string;
  private stageWatcherAttached = false;

  public setOnChange(cb: (ev: AssetWatchEvent) => void): void {
    this.onChangeCallback = cb;
  }

  public setOnLiveStage(cb: (stage: LiveStageState) => void): void {
    this.onLiveStageCallback = cb;
  }

  public getRevision(): number {
    return this.revision;
  }

  public getLastEvent(): AssetWatchEvent | null {
    return this.lastEvent;
  }

  public bumpRevision(ev: Omit<AssetWatchEvent, 'revision'>): AssetWatchEvent {
    this.revision += 1;
    const full: AssetWatchEvent = { revision: this.revision, ...ev };
    this.lastEvent = full;
    return full;
  }

  public watch(
    modelAbsPath: string,
    textures: ResolvedTextureAsset[],
    matPaths: string[],
    extraTextureDirs: string[] = [],
    liveStageFilePath?: string,
    options: { pending?: boolean; watchDir?: string } = {}
  ): void {
    this.stop();
    this.revision = 1;
    this.lastEvent = null;
    this.watchedStageFilePath = liveStageFilePath ? path.resolve(liveStageFilePath) : undefined;
    this.stageWatcherAttached = false;

    const resolvedModel = path.resolve(modelAbsPath);
    const modelBase = path.basename(resolvedModel);

    const fileToRole = new Map<string, { kind: 'geometry' | 'texture'; texId?: string }>();
    fileToRole.set(resolvedModel, { kind: 'geometry' });
    for (const mp of matPaths) {
      fileToRole.set(path.resolve(mp), { kind: 'geometry' });
    }
    for (const tex of textures) {
      fileToRole.set(path.resolve(tex.absPath), { kind: 'texture', texId: tex.id });
    }

    const dirsToFiles = new Map<string, Map<string, { kind: 'geometry' | 'texture'; texId?: string }>>();
    const ensureDirMap = (dir: string) => {
      const resolved = path.resolve(dir);
      let entryMap = dirsToFiles.get(resolved);
      if (!entryMap) {
        entryMap = new Map();
        dirsToFiles.set(resolved, entryMap);
      }
      return entryMap;
    };

    for (const [abs, role] of fileToRole.entries()) {
      ensureDirMap(path.dirname(abs)).set(path.basename(abs), role);
    }

    // Watch sibling/candidate texture dirs + optional staging watchDir for newly created PBR maps & stage models
    const watchNewImagesInDirs = new Set<string>();
    const watchNewModelsInDirs = new Set<string>();

    const modelParentExisting = findNearestExistingDir(path.dirname(resolvedModel));
    if (modelParentExisting) {
      ensureDirMap(modelParentExisting);
      watchNewImagesInDirs.add(modelParentExisting);
      if (options.pending) {
        watchNewModelsInDirs.add(modelParentExisting);
      }
    }

    for (const d of extraTextureDirs) {
      const existing = findNearestExistingDir(d);
      if (existing) {
        ensureDirMap(existing);
        watchNewImagesInDirs.add(existing);
      }
    }

    if (options.watchDir) {
      const existingWatch = findNearestExistingDir(options.watchDir);
      if (existingWatch) {
        ensureDirMap(existingWatch);
        watchNewImagesInDirs.add(existingWatch);
        watchNewModelsInDirs.add(existingWatch);
      }
    }

    for (const [dir, entryMap] of dirsToFiles.entries()) {
      try {
        if (!fs.existsSync(dir)) continue;
        const detectNewMaps = watchNewImagesInDirs.has(dir);
        const detectNewModels = watchNewModelsInDirs.has(dir);
        const w = fs.watch(dir, (_eventType, filename) => {
          if (!filename) return;
          const base = filename.toString();
          if (base.startsWith('.') || base.endsWith('.tmp') || base.endsWith('.part') || base.endsWith('.meta')) return;

          const role = entryMap.get(base);
          if (role) {
            if (role.kind === 'geometry') {
              this.pendingGeometry = true;
              if (base.toLowerCase().endsWith('.mat')) this.pendingRescan = true;
              if (options.pending && base === modelBase) {
                this.pendingDiscoveredModel = resolvedModel;
              }
            } else if (role.texId) {
              this.pendingTextureIds.add(role.texId);
            }
            this.scheduleFlush();
            return;
          }

          if (IGNORE_NEW_FILE_RE.test(base)) return;

          // Detect newly created model files in pending target dir or explicit staging watchDir
          if (detectNewModels && WATCH_MODEL_RE.test(base)) {
            const fullCandidate = path.join(dir, base);
            if (fs.existsSync(fullCandidate)) {
              this.pendingDiscoveredModel = fullCandidate;
              this.pendingGeometry = true;
              this.scheduleFlush();
              return;
            }
          }

          // Detect newly created or replaced companion texture/.mat files in watched directories
          if (detectNewMaps && (WATCH_IMAGE_RE.test(base) || base.toLowerCase().endsWith('.mat'))) {
            this.pendingRescan = true;
            this.pendingGeometry = true;
            this.scheduleFlush();
          }
        });
        w.on('error', () => {
          // ignore watch errors
        });
        this.watchers.push(w);
      } catch {
        // ignore unwatchable dir
      }
    }

    // Attach .raylens/live_stage.json watcher (even if .raylens/ doesn't exist yet!)
    if (this.watchedStageFilePath) {
      this.attachLiveStageWatcher(this.watchedStageFilePath);
    }
  }

  private attachLiveStageWatcher(liveStageFilePath: string): void {
    const stageDir = path.dirname(liveStageFilePath);
    const stageBase = path.basename(liveStageFilePath);
    if (fs.existsSync(stageDir)) {
      if (this.stageWatcherAttached) return;
      try {
        const w = fs.watch(stageDir, (_ev, filename) => {
          if (filename && filename.toString() !== stageBase) return;
          const parsed = readLiveStageFileSync(liveStageFilePath);
          if (parsed) this.onLiveStageCallback?.(parsed);
        });
        w.on('error', () => {});
        this.watchers.push(w);
        this.stageWatcherAttached = true;
      } catch {
        // ignore
      }
      return;
    }

    // .raylens/ does not exist yet: watch its parent (projectRoot) so the moment a script creates .raylens/, we hook it!
    const parentDir = path.dirname(stageDir);
    const stageDirName = path.basename(stageDir);
    if (fs.existsSync(parentDir)) {
      try {
        const w = fs.watch(parentDir, (_ev, filename) => {
          if (!filename || filename.toString() !== stageDirName) return;
          if (fs.existsSync(stageDir)) {
            this.attachLiveStageWatcher(liveStageFilePath);
            const parsed = readLiveStageFileSync(liveStageFilePath);
            if (parsed) this.onLiveStageCallback?.(parsed);
          }
        });
        w.on('error', () => {});
        this.watchers.push(w);
      } catch {
        // ignore
      }
    }
  }

  private scheduleFlush(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    // 160ms debounce coalesces multi-chunk 4K PNG / GLB / FBX writes cleanly while staying sub-second live
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const isGeom = this.pendingGeometry;
      const needsRescan = this.pendingRescan;
      const texIds = Array.from(this.pendingTextureIds);
      const discoveredModelPath = this.pendingDiscoveredModel ?? undefined;
      this.pendingGeometry = false;
      this.pendingRescan = false;
      this.pendingTextureIds.clear();
      this.pendingDiscoveredModel = null;
      if (!isGeom && texIds.length === 0 && !discoveredModelPath) return;

      this.revision += 1;
      const ev: AssetWatchEvent = {
        revision: this.revision,
        kind: isGeom || discoveredModelPath ? 'geometry' : 'texture',
        changedTextureIds: texIds,
        needsCompanionRescan: needsRescan || undefined,
        discoveredModelPath,
      };
      this.lastEvent = ev;
      this.onChangeCallback?.(ev);
    }, 160);
  }

  public stop(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    for (const w of this.watchers) {
      try {
        w.close();
      } catch {
        // ignore
      }
    }
    this.watchers = [];
    this.pendingGeometry = false;
    this.pendingRescan = false;
    this.pendingTextureIds.clear();
    this.pendingDiscoveredModel = null;
    this.stageWatcherAttached = false;
  }
}
