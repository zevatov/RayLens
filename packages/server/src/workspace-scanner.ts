import fs from 'node:fs';
import path from 'node:path';
import type { ModelFormat, WorkspaceModelEntry } from '@raylens/shared';
import { PinStore } from './pin-store.js';

const MODEL_EXTS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl']);
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'Library',
  'Temp',
  'Obj',
  'Logs',
  'Builds',
  'UserSettings',
  '.raylens',
  '.unitygrab',
  'dist',
  'coverage',
  '.cache',
]);

/** Find the logical project root (prefers Unity project root, git root, or package.json root; falls back to model dir) */
export function detectProjectRoot(startPath: string): string {
  const abs = path.resolve(startPath);
  const startDir = fs.existsSync(abs) && fs.statSync(abs).isDirectory() ? abs : path.dirname(abs);
  let cur = startDir;
  for (let i = 0; i < 10; i++) {
    if (
      fs.existsSync(path.join(cur, 'ProjectSettings', 'ProjectVersion.txt')) ||
      fs.existsSync(path.join(cur, '.git')) ||
      fs.existsSync(path.join(cur, '.raylens')) ||
      fs.existsSync(path.join(cur, 'package.json'))
    ) {
      return cur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return startDir;
}

export function scanWorkspaceModels(
  rootDir: string,
  options: { query?: string; limit?: number; includeLods?: boolean } = {}
): WorkspaceModelEntry[] {
  const absRoot = path.resolve(rootDir);
  if (!fs.existsSync(absRoot)) return [];

  const limit = Math.max(1, Math.min(options.limit ?? 60, 200));
  const queryLow = (options.query || '').trim().toLowerCase();
  const includeLods = options.includeLods ?? false;

  // Build open-pin count lookup from project root
  const projectRoot = detectProjectRoot(absRoot);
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

  const results: WorkspaceModelEntry[] = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: absRoot, depth: 0 }];
  const MAX_DEPTH = 9;
  let dirsVisited = 0;

  while (queue.length > 0 && dirsVisited < 1500) {
    const { dir, depth } = queue.shift()!;
    dirsVisited += 1;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const dirHasImages = entries.some(
      (e) => e.isFile() && /\.(png|jpg|jpeg|webp|tga)$/i.test(e.name)
    );
    const dirHasLodFolder = entries.some(
      (e) => e.isDirectory() && /^lods?$/i.test(e.name)
    );
    const parentHasTex = fs.existsSync(path.join(path.dirname(dir), 'Textures'));
    const parentHasRefs = fs.existsSync(path.join(path.dirname(dir), 'Refs'));

    for (const entry of entries) {
      if (entry.name.startsWith('.') && entry.name !== '.raylens') continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (!includeLods && /^lods?$/i.test(entry.name)) continue;
        if (depth < MAX_DEPTH) {
          queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
        }
        continue;
      }

      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!MODEL_EXTS.has(ext)) continue;
      if (!includeLods && /_LOD[1-9]\d*\./i.test(entry.name)) continue;

      const absPath = path.join(dir, entry.name);
      const relPath = path.relative(absRoot, absPath).split(path.sep).join('/');
      if (queryLow && !relPath.toLowerCase().includes(queryLow) && !entry.name.toLowerCase().includes(queryLow)) {
        continue;
      }

      try {
        const st = fs.statSync(absPath);
        const relFromProj = path.relative(projectRoot, absPath).split(path.sep).join('/').toLowerCase();
        const openPinCount =
          openPinsByPath.get(relFromProj) ??
          openPinsByPath.get(absPath.toLowerCase()) ??
          openPinsByPath.get(entry.name.toLowerCase()) ??
          0;

        results.push({
          absPath,
          relPath,
          name: entry.name,
          format: ext.slice(1) as ModelFormat,
          byteSize: st.size,
          mtimeMs: st.mtimeMs,
          hasTextures: dirHasImages || parentHasTex,
          hasRefs: parentHasRefs || fs.existsSync(path.join(dir, 'Refs')),
          lodCount: dirHasLodFolder ? 1 : 0,
          openPinCount,
        });
      } catch {
        // skip unreadable
      }
    }
  }

  // Sort: open pins first, then newest modified
  results.sort((a, b) => {
    if (a.openPinCount !== b.openPinCount) return b.openPinCount - a.openPinCount;
    return b.mtimeMs - a.mtimeMs;
  });

  return results.slice(0, limit);
}
