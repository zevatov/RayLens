import { useState } from 'preact/hooks';
import { Eye, EyeOff, Focus, MapPin, RotateCcw, X } from 'lucide-preact';
import type { OutlinerPartItem } from '../engine/ExplodeController.js';

interface OutlinerPanelProps {
  parts: OutlinerPartItem[];
  explode: number;
  selectedPartUuid: string | null;
  onExplodeChange: (val: number) => void;
  onToggleVisible: (uuid: string) => void;
  onSoloPart: (uuid: string) => void;
  onShowAll: () => void;
  onToggleColliders: (visible: boolean) => void;
  onHoverPart: (uuid: string | null) => void;
  onPinPart: (part: OutlinerPartItem) => void;
  onClose: () => void;
}

export function OutlinerPanel({
  parts,
  explode,
  selectedPartUuid,
  onExplodeChange,
  onToggleVisible,
  onSoloPart,
  onShowAll,
  onToggleColliders,
  onHoverPart,
  onPinPart,
  onClose,
}: OutlinerPanelProps) {
  const [query, setQuery] = useState('');
  const colliderParts = parts.filter((p) => p.isCollider);
  const collidersVisible = colliderParts.some((p) => p.visible);
  const visualCount = parts.length - colliderParts.length;
  const filtered = query.trim()
    ? parts.filter(
        (p) =>
          p.name.toLowerCase().includes(query.toLowerCase()) ||
          p.hierarchyPath.toLowerCase().includes(query.toLowerCase()) ||
          p.materialNames.some((m) => m.toLowerCase().includes(query.toLowerCase()))
      )
    : parts;

  return (
    <aside class="rl-drawer rl-glass-strong" aria-label="Parts Outliner & Explode">
      <div class="rl-drawer-header">
        <span>Parts &amp; Explode ({visualCount})</span>
        <div class="rl-group">
          {colliderParts.length > 0 && (
            <button
              type="button"
              class={`rl-chip ${collidersVisible ? 'active' : ''}`}
              title="Toggle hidden physics collider meshes (*_COL / UCX_*)"
              onClick={() => onToggleColliders(!collidersVisible)}
            >
              COL ({colliderParts.length})
            </button>
          )}
          <button type="button" class="rl-btn" title="Show All Visual Parts" onClick={onShowAll}>
            <RotateCcw size={12} /> All
          </button>
          <button type="button" class="rl-btn icon-only" aria-label="Close" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div class="rl-drawer-body rl-scroll">
        {/* Explode Slider */}
        <div class="rl-slider-row">
          <div class="rl-slider-meta">
            <span>Explode Parts</span>
            <span class="rl-mono">{Math.round(explode * 100)}%</span>
          </div>
          <input
            type="range"
            class="rl-range"
            min="0"
            max="1"
            step="0.01"
            value={explode}
            style={{
              '--control-value': String(explode),
              '--attr-min': '0',
              '--attr-max': '1',
            } as Record<string, string>}
            onInput={(e) => onExplodeChange(Number((e.target as HTMLInputElement).value))}
          />
        </div>

        <input
          type="text"
          class="rl-input"
          placeholder="Filter sub-meshes or materials…"
          value={query}
          onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
        />

        <div style="display:flex;flex-direction:column;gap:3px;">
          {filtered.map((part) => (
            <div
              key={part.uuid}
              class={`rl-part-row ${selectedPartUuid === part.uuid ? 'selected' : ''}`}
              onMouseEnter={() => onHoverPart(part.uuid)}
              onMouseLeave={() => onHoverPart(null)}
            >
              <button
                type="button"
                class="rl-btn icon-only"
                title={part.visible ? 'Hide part' : 'Show part'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleVisible(part.uuid);
                }}
              >
                {part.visible ? <Eye size={13} /> : <EyeOff size={13} />}
              </button>

              <button
                type="button"
                class={`rl-btn icon-only ${part.isolated ? 'active' : ''}`}
                title="Solo / Isolate part"
                onClick={(e) => {
                  e.stopPropagation();
                  onSoloPart(part.uuid);
                }}
              >
                <Focus size={13} />
              </button>

              <div style="flex:1;min-width:0;" onClick={() => onHoverPart(part.uuid)}>
                <div style="display:flex;align-items:center;gap:5px;min-width:0;">
                  <span style="font-size:11.5px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                    {part.name}
                  </span>
                  {part.isCollider && <span class="rl-pill-tag live">COL</span>}
                </div>
                <div class="rl-mono" style="font-size:9.5px;color:var(--rl-text-3);">
                  {part.triangles.toLocaleString()} tris
                  {part.isCollider
                    ? ' · Physics Collider (hidden by default)'
                    : part.materialNames[0]
                      ? ` · ${part.materialNames[0]}`
                      : ''}
                </div>
              </div>

              <button
                type="button"
                class="rl-btn icon-only"
                title="Drop Part Pin on this sub-mesh"
                onClick={(e) => {
                  e.stopPropagation();
                  onPinPart(part);
                }}
              >
                <MapPin size={12} />
              </button>
            </div>
          ))}
          {filtered.length === 0 && (
            <div style="color:var(--rl-text-3);font-size:11px;text-align:center;padding:12px 0;">
              No matching parts
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
