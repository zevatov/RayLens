import { useState } from 'preact/hooks';
import { Box, FolderOpen, Search, Sparkles, X } from 'lucide-preact';
import type { WorkspaceModelEntry } from '@raylens/shared';

interface FilePickerModalProps {
  models: WorkspaceModelEntry[];
  workspaceRoot: string;
  canClose: boolean;
  onSelectModel: (absPath: string) => void;
  onOpenDemo: () => void;
  onRefreshSearch: (query: string) => void;
  onClose: () => void;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FilePickerModal({
  models,
  workspaceRoot,
  canClose,
  onSelectModel,
  onOpenDemo,
  onRefreshSearch,
  onClose,
}: FilePickerModalProps) {
  const [query, setQuery] = useState('');
  const [manualPath, setManualPath] = useState('');

  const filtered = query.trim()
    ? models.filter(
        (m) =>
          m.name.toLowerCase().includes(query.toLowerCase()) ||
          m.relPath.toLowerCase().includes(query.toLowerCase())
      )
    : models;

  return (
    <div class="rl-center-overlay">
      <div class="rl-picker-card rl-glass-strong">
        <div class="rl-drawer-header">
          <span style="display:inline-flex;align-items:center;gap:6px;">
            <FolderOpen size={14} /> Open 3D Model in RayLens
          </span>
          <div class="rl-group">
            <button type="button" class="rl-chip" onClick={onOpenDemo}>
              <Sparkles size={11} /> Demo Probe
            </button>
            {canClose && (
              <button type="button" class="rl-btn icon-only" onClick={onClose}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        <div style="padding:10px 11px;display:flex;flex-direction:column;gap:8px;border-bottom:1px solid var(--rl-border-1);">
          <div style="display:flex;gap:6px;">
            <input
              type="text"
              class="rl-input"
              placeholder="Search .glb, .gltf, .fbx, .obj, .stl…"
              value={query}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value;
                setQuery(v);
                onRefreshSearch(v);
              }}
            />
          </div>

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
              placeholder="Or paste absolute/relative file path…"
              value={manualPath}
              onInput={(e) => setManualPath((e.target as HTMLInputElement).value)}
            />
            <button type="submit" class="rl-btn primary">
              <Search size={12} /> Open
            </button>
          </form>
        </div>

        <div class="rl-drawer-body rl-scroll" style="max-height:340px;">
          {filtered.map((m) => (
            <button
              key={m.absPath}
              type="button"
              class="rl-part-row"
              style="width:100%;text-align:left;background:transparent;color:inherit;"
              onClick={() => onSelectModel(m.absPath)}
            >
              <Box size={14} style="flex-shrink:0;color:var(--rl-accent);" />
              <div style="flex:1;min-width:0;">
                <div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                  {m.name}
                </div>
                <div
                  class="rl-mono"
                  style="font-size:10px;color:var(--rl-text-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"
                >
                  {m.relPath}
                </div>
              </div>
              <span class="rl-kbd">{m.format.toUpperCase()}</span>
              <span class="rl-mono" style="font-size:10px;color:var(--rl-text-3);">
                {fmtSize(m.byteSize)}
              </span>
              {m.openPinCount > 0 && <span class="rl-badge">{m.openPinCount}</span>}
            </button>
          ))}
          {filtered.length === 0 && (
            <div style="text-align:center;padding:24px 8px;color:var(--rl-text-3);font-size:11.5px;">
              No 3D models found in <code>{workspaceRoot || 'workspace'}</code>.
              <br />
              Paste a file path above or open the built-in <b>Demo Probe</b>.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
