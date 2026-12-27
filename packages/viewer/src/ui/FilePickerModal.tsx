import { useMemo, useState } from 'preact/hooks';
import { ArrowUpDown, Box, Clock, FolderOpen, Search, Sparkles, X } from 'lucide-preact';
import type { ModelFormat, ModelSortOrder, RecentModelEntry, WorkspaceModelEntry } from '@raylens/shared';

type PickerScope = 'project_recent' | 'all_project' | 'all_recent';

interface FilePickerModalProps {
  models: WorkspaceModelEntry[];
  projectRecentModels: RecentModelEntry[];
  allRecentModels: RecentModelEntry[];
  workspaceRoot: string;
  activeProjectRoot: string;
  activeModelPath?: string;
  canClose: boolean;
  onSelectModel: (absPath: string) => void;
  onOpenDemo: () => void;
  onRefreshSearch: (query: string) => void;
  onClose: () => void;
}

const FORMAT_FILTERS: Array<{ id: 'all' | ModelFormat; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'fbx', label: 'FBX' },
  { id: 'glb', label: 'GLB' },
  { id: 'gltf', label: 'GLTF' },
  { id: 'obj', label: 'OBJ' },
  { id: 'stl', label: 'STL' },
];

const SORT_OPTIONS: Array<{ id: ModelSortOrder; label: string }> = [
  { id: 'recent_opened', label: 'Recently Opened' },
  { id: 'modified', label: 'Recently Modified' },
  { id: 'name_asc', label: 'Name (A → Z)' },
  { id: 'name_desc', label: 'Name (Z → A)' },
  { id: 'size_desc', label: 'Size (Largest)' },
  { id: 'size_asc', label: 'Size (Smallest)' },
  { id: 'pins_desc', label: 'Most Open Pins' },
];

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtRelativeTime(ts?: number): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

function baseProjectLabel(rootPath: string): string {
  if (!rootPath) return 'Workspace';
  const clean = rootPath.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean;
}

export function FilePickerModal({
  models,
  projectRecentModels,
  allRecentModels,
  workspaceRoot,
  activeProjectRoot,
  activeModelPath,
  canClose,
  onSelectModel,
  onOpenDemo,
  onRefreshSearch,
  onClose,
}: FilePickerModalProps) {
  const [scope, setScope] = useState<PickerScope>(
    projectRecentModels.length > 0 ? 'project_recent' : 'all_project'
  );
  const [sortBy, setSortBy] = useState<ModelSortOrder>(
    projectRecentModels.length > 0 ? 'recent_opened' : 'modified'
  );
  const [formatFilter, setFormatFilter] = useState<'all' | ModelFormat>('all');
  const [onlyTextured, setOnlyTextured] = useState(false);
  const [onlyPinned, setOnlyPinned] = useState(false);
  const [query, setQuery] = useState('');
  const [manualPath, setManualPath] = useState('');

  const projectName = baseProjectLabel(activeProjectRoot || workspaceRoot);

  const visibleItems = useMemo(() => {
    const source: Array<WorkspaceModelEntry & { projectRoot?: string; openCount?: number }> =
      scope === 'project_recent'
        ? projectRecentModels
        : scope === 'all_recent'
          ? allRecentModels
          : models;

    const q = query.trim().toLowerCase();
    const filtered = source.filter((m) => {
      if (formatFilter !== 'all' && m.format !== formatFilter) return false;
      if (onlyTextured && !m.hasTextures) return false;
      if (onlyPinned && m.openPinCount <= 0) return false;
      if (q) {
        return (
          m.name.toLowerCase().includes(q) ||
          m.relPath.toLowerCase().includes(q) ||
          (m.projectRoot && m.projectRoot.toLowerCase().includes(q))
        );
      }
      return true;
    });

    const sorted = [...filtered];
    switch (sortBy) {
      case 'recent_opened':
        sorted.sort((a, b) => {
          const la = a.lastOpenedAt ?? 0;
          const lb = b.lastOpenedAt ?? 0;
          if (la !== lb) return lb - la;
          return b.mtimeMs - a.mtimeMs;
        });
        break;
      case 'name_asc':
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'name_desc':
        sorted.sort((a, b) => b.name.localeCompare(a.name));
        break;
      case 'size_desc':
        sorted.sort((a, b) => b.byteSize - a.byteSize);
        break;
      case 'size_asc':
        sorted.sort((a, b) => a.byteSize - b.byteSize);
        break;
      case 'pins_desc':
        sorted.sort((a, b) => {
          if (a.openPinCount !== b.openPinCount) return b.openPinCount - a.openPinCount;
          return (b.lastOpenedAt ?? b.mtimeMs) - (a.lastOpenedAt ?? a.mtimeMs);
        });
        break;
      case 'modified':
      default:
        sorted.sort((a, b) => b.mtimeMs - a.mtimeMs);
        break;
    }
    return sorted;
  }, [scope, projectRecentModels, allRecentModels, models, query, formatFilter, onlyTextured, onlyPinned, sortBy]);

  return (
    <div class="rl-center-overlay">
      <div class="rl-picker-card rl-glass-strong">
        <div class="rl-drawer-header">
          <div style="display:flex;flex-direction:column;min-width:0;">
            <span style="display:inline-flex;align-items:center;gap:6px;">
              <FolderOpen size={14} /> 3D Models · {projectName}
            </span>
            <span
              class="rl-mono"
              style="font-size:9.5px;color:var(--rl-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
              title={activeProjectRoot || workspaceRoot}
            >
              {activeProjectRoot || workspaceRoot || 'Local workspace'}
            </span>
          </div>
          <div class="rl-group">
            <button type="button" class="rl-chip" onClick={onOpenDemo}>
              <Sparkles size={11} /> Calibration MK-II
            </button>
            {canClose && (
              <button type="button" class="rl-btn icon-only" onClick={onClose}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Scope Tabs + Sort Selector */}
        <div style="padding:8px 11px;display:flex;flex-direction:column;gap:7px;border-bottom:1px solid var(--rl-border-1);">
          <div class="rl-row" style="flex-wrap:wrap;gap:6px;">
            <div class="rl-chip-grid">
              <button
                type="button"
                class={`rl-chip ${scope === 'project_recent' ? 'active' : ''}`}
                onClick={() => {
                  setScope('project_recent');
                  setSortBy('recent_opened');
                }}
              >
                <Clock size={11} /> Recent ({projectRecentModels.length})
              </button>
              <button
                type="button"
                class={`rl-chip ${scope === 'all_project' ? 'active' : ''}`}
                onClick={() => {
                  setScope('all_project');
                  if (sortBy === 'recent_opened') setSortBy('modified');
                }}
              >
                Project ({models.length})
              </button>
              {allRecentModels.length > projectRecentModels.length && (
                <button
                  type="button"
                  class={`rl-chip ${scope === 'all_recent' ? 'active' : ''}`}
                  onClick={() => {
                    setScope('all_recent');
                    setSortBy('recent_opened');
                  }}
                >
                  All Recents ({allRecentModels.length})
                </button>
              )}
            </div>

            <div style="display:inline-flex;align-items:center;gap:4px;">
              <ArrowUpDown size={11} style="color:var(--rl-text-3);" />
              <select
                class="rl-select"
                aria-label="Sort 3D models"
                value={sortBy}
                onChange={(e) => setSortBy((e.target as HTMLSelectElement).value as ModelSortOrder)}
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Search Input */}
          <div style="display:flex;gap:6px;">
            <input
              type="text"
              class="rl-input"
              placeholder="Filter by filename or path…"
              value={query}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setQuery(v);
                if (scope === 'all_project') onRefreshSearch(v);
              }}
            />
          </div>

          {/* Format + Attribute Filter Chips */}
          <div class="rl-chip-grid">
            {FORMAT_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                class={`rl-chip ${formatFilter === f.id ? 'active' : ''}`}
                onClick={() => setFormatFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
            <button
              type="button"
              class={`rl-chip ${onlyTextured ? 'active' : ''}`}
              onClick={() => setOnlyTextured(!onlyTextured)}
            >
              Textured
            </button>
            <button
              type="button"
              class={`rl-chip ${onlyPinned ? 'active' : ''}`}
              onClick={() => setOnlyPinned(!onlyPinned)}
            >
              Pinned
            </button>
          </div>

          {/* Direct Path Open */}
          <form
            style="display:flex;gap:6px;"
            onSubmit={(e) => {
              e.preventDefault();
              if (manualPath.trim()) onSelectModel(manualPath.trim());
            }}
          >
            <input
              type="text"
              class="rl-input rl-mono"
              placeholder="Or paste absolute/relative 3D file path…"
              value={manualPath}
              onInput={(e) => setManualPath((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="rl-btn primary">
              <Search size={12} /> Open
            </button>
          </form>
        </div>

        {/* Model List */}
        <div class="rl-drawer-body rl-scroll" style="max-height:320px;gap:4px;">
          {visibleItems.map((m) => {
            const isCurrent = Boolean(activeModelPath && m.absPath === activeModelPath);
            const timeStr = fmtRelativeTime(m.lastOpenedAt || m.mtimeMs);
            return (
              <button
                key={`${scope}:${m.absPath}`}
                type="button"
                class={`rl-part-row ${isCurrent ? 'selected' : ''}`}
                style="width:100%;text-align:left;background:transparent;color:inherit;"
                onClick={() => onSelectModel(m.absPath)}
              >
                <Box size={14} style="flex-shrink:0;color:var(--rl-accent);" />
                <div style="flex:1;min-width:0;">
                  <div style="display:flex;align-items:center;gap:5px;min-width:0;">
                    <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                      {m.name}
                    </span>
                    {isCurrent && <span class="rl-pill-tag live">LIVE</span>}
                    {m.openedBy === 'agent' && m.lastOpenedAt && (
                      <span class="rl-pill-tag agent">Agent</span>
                    )}
                  </div>
                  <div
                    class="rl-mono"
                    style="font-size:10px;color:var(--rl-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                  >
                    {scope === 'all_recent' && m.projectRoot
                      ? `[${baseProjectLabel(m.projectRoot)}] ${m.relPath}`
                      : m.relPath}
                  </div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px;flex-shrink:0;">
                  <div style="display:inline-flex;align-items:center;gap:4px;">
                    <span class="rl-kbd">{m.format.toUpperCase()}</span>
                    <span class="rl-mono" style="font-size:10px;color:var(--rl-text-3);">
                      {fmtSize(m.byteSize)}
                    </span>
                    {m.openPinCount > 0 && <span class="rl-badge">{m.openPinCount}</span>}
                  </div>
                  {timeStr && (
                    <span class="rl-mono" style="font-size:9.5px;color:var(--rl-text-3);">
                      {m.lastOpenedAt ? `opened ${timeStr}` : `mod ${timeStr}`}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
          {visibleItems.length === 0 && (
            <div style="text-align:center;padding:24px 8px;color:var(--rl-text-3);font-size:11.5px;">
              {scope === 'project_recent' ? (
                <>
                  No recently opened models in <b>{projectName}</b> yet.
                  <br />
                  Switch to <b>Project ({models.length})</b> or ask an AI agent to open a model.
                </>
              ) : (
                <>
                  No matching 3D models found in <code>{activeProjectRoot || workspaceRoot || 'workspace'}</code>.
                  <br />
                  Paste a file path above or inspect the built-in <b>Calibration MK-II</b>.
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
