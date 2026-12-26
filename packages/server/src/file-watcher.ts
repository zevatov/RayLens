import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedTextureAsset } from '@raylens/shared';

export interface AssetWatchEvent {
  revision: number;
  kind: 'geometry' | 'texture';
  changedTextureIds: string[];
}

export class AssetFileWatcher {
  private watchers: fs.FSWatcher[] = [];
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingGeometry = false;
  private pendingTextureIds = new Set<string>();
  private revision = 1;
  private lastEvent: AssetWatchEvent | null = null;
  private onChangeCallback?: (ev: AssetWatchEvent) => void;

  public setOnChange(cb: (ev: AssetWatchEvent) => void): void {
    this.onChangeCallback = cb;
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
    matPaths: string[]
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

    // Group by parent directory (macOS/Linux atomic rename writes trigger dir watcher reliably)
    const dirsToFiles = new Map<string, Map<string, { kind: 'geometry' | 'texture'; texId?: string }>>();
    for (const [abs, role] of fileToRole.entries()) {
      const dir = path.dirname(abs);
      const base = path.basename(abs);
      let entryMap = dirsToFiles.get(dir);
      if (!entryMap) {
        entryMap = new Map();
        dirsToFiles.set(dir, entryMap);
      }
      entryMap.set(base, role);
    }

    for (const [dir, entryMap] of dirsToFiles.entries()) {
      try {
        if (!fs.existsSync(dir)) continue;
        const w = fs.watch(dir, (_eventType, filename) => {
          if (!filename) return;
          const role = entryMap.get(filename.toString());
          if (!role) return;
          if (role.kind === 'geometry') {
            this.pendingGeometry = true;
          } else if (role.texId) {
            this.pendingTextureIds.add(role.texId);
          }
          this.scheduleFlush();
        });
        w.on('error', () => {
          // ignore watch errors
        });
        this.watchers.push(w);
      } catch {
        // ignore unwatchable dir
      }
    }
  }

  private scheduleFlush(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      const isGeom = this.pendingGeometry;
      const texIds = Array.from(this.pendingTextureIds);
      this.pendingGeometry = false;
      this.pendingTextureIds.clear();
      if (!isGeom && texIds.length === 0) return;

      this.revision += 1;
      const ev: AssetWatchEvent = {
        revision: this.revision,
        kind: isGeom ? 'geometry' : 'texture',
        changedTextureIds: texIds,
      };
      this.lastEvent = ev;
      this.onChangeCallback?.(ev);
    }, 250);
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
    this.pendingTextureIds.clear();
  }
}
