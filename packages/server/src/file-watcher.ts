import fs from 'node:fs';
import path from 'node:path';
import type { LiveStageState, ResolvedTextureAsset } from '@raylens/shared';

const WATCH_IMAGE_RE = /\.(?:png|jpg|jpeg|webp|tga|bmp)$/i;

export interface AssetWatchEvent {
  revision: number;
  kind: 'geometry' | 'texture';
  changedTextureIds: string[];
  needsCompanionRescan?: boolean;
}

export class AssetFileWatcher {
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingGeometry = false;
  private pendingRescan = false;
  private pendingTextureIds = new Set<string>();
  private revision = 1;
  private lastEvent: AssetWatchEvent | null = null;
  private onChangeCallback?: (ev: AssetWatchEvent) => void;
  private onLiveStageCallback?: (stage: LiveStageState) => void;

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

  public watch(
    modelAbsPath: string,
    textures: ResolvedTextureAsset[],
    matPaths: string[],
    extraTextureDirs: string[] = [],
    liveStageFilePath?: string
  ): void {
    this.stop();
    this.revision = 1;
    this.lastEvent = null;

    const fileToRole = new Map<string, { kind: 'geometry' | 'texture'; texId?: string }>();
    fileToRole.set(path.resolve(modelAbsPath), { kind: 'geometry' });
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

    // Also watch sibling/candidate texture dirs so newly created PBR maps auto-stream live!
    const watchNewImagesInDirs = new Set<string>();
    for (const d of [path.dirname(modelAbsPath), ...extraTextureDirs]) {
      const resolved = path.resolve(d);
      if (fs.existsSync(resolved)) {
        ensureDirMap(resolved);
        watchNewImagesInDirs.add(resolved);
      }
    }

    for (const [dir, entryMap] of dirsToFiles.entries()) {
      try {
        if (!fs.existsSync(dir)) continue;
        const detectNewMaps = watchNewImagesInDirs.has(dir);
        const w = fs.watch(dir, (_eventType, filename) => {
          if (!filename) return;
          const base = filename.toString();
          if (base.startsWith('.') || base.endsWith('.tmp') || base.endsWith('.meta')) return;
          const role = entryMap.get(base);
          if (role) {
            if (role.kind === 'geometry') {
              this.pendingGeometry = true;
              if (base.toLowerCase().endsWith('.mat')) this.pendingRescan = true;
            } else if (role.texId) {
              this.pendingTextureIds.add(role.texId);
            }
            this.scheduleFlush();
            return;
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

    // Optional live-stage signal file watcher (.raylens/live_stage.json for Blender/PIL scripts)
    if (liveStageFilePath) {
      const stageDir = path.dirname(path.resolve(liveStageFilePath));
      const stageBase = path.basename(liveStageFilePath);
      try {
        if (fs.existsSync(stageDir)) {
          const w = fs.watch(stageDir, (_ev, filename) => {
            if (!filename || filename.toString() !== stageBase) return;
            try {
              if (!fs.existsSync(liveStageFilePath)) return;
              const raw = JSON.parse(fs.readFileSync(liveStageFilePath, 'utf8')) as {
                status?: string;
                label?: string;
                kind?: 'geometry' | 'texture' | 'stage';
                updatedAt?: number;
              };
              const status =
                raw.status === 'running' || raw.status === 'synced' || raw.status === 'idle'
                  ? raw.status
                  : 'running';
              this.onLiveStageCallback?.({
                status,
                label: typeof raw.label === 'string' ? raw.label : '',
                kind: raw.kind ?? 'stage',
                updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
              });
            } catch {
              // ignore transient partial writes
            }
          });
          w.on('error', () => {});
          this.watchers.push(w);
        }
      } catch {
        // ignore
      }
    }
  }

  private scheduleFlush(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const isGeom = this.pendingGeometry;
      const needsRescan = this.pendingRescan;
      const texIds = Array.from(this.pendingTextureIds);
      this.pendingGeometry = false;
      this.pendingRescan = false;
      this.pendingTextureIds.clear();
      if (!isGeom && texIds.length === 0) return;

      this.revision += 1;
      const ev: AssetWatchEvent = {
        revision: this.revision,
        kind: isGeom ? 'geometry' : 'texture',
        changedTextureIds: texIds,
        needsCompanionRescan: needsRescan || undefined,
      };
      this.lastEvent = ev;
      this.onChangeCallback?.(ev);
    }, 220);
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
  }
}
