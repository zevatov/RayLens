import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-preact';
import type { AssetManifest } from '@raylens/shared';
import type { McpAppBridge } from '../app/McpAppBridge.js';

interface RefSplitPanelProps {
  manifest: AssetManifest;
  bridge: McpAppBridge;
  refUrlsById: Record<string, string>;
  onCacheRefUrl: (refId: string, url: string) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function RefSplitPanel({
  manifest,
  bridge,
  refUrlsById,
  onCacheRefUrl,
  onClose,
}: RefSplitPanelProps) {
  const refs = manifest.references || [];
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [zoomPct, setZoomPct] = useState(100);

  // GPU-accelerated pan/zoom refs (zero Preact re-renders while dragging or scrolling!)
  const stageRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const xformRef = useRef({ zoom: 1, x: 0, y: 0 });
  const rafRef = useRef(0);
  const dragRef = useRef({ active: false, sx: 0, sy: 0, ox: 0, oy: 0 });

  // Reset expanded index if model switches
  useEffect(() => {
    setExpandedIdx(null);
  }, [manifest.assetId]);

  // Eagerly fetch previews for all 2D references in order so the vertical gallery populates immediately
  useEffect(() => {
    if (refs.length === 0) return;
    let alive = true;
    const loadMissing = async () => {
      for (const ref of refs) {
        if (!alive) break;
        if (refUrlsById[ref.id]) continue;
        try {
          const res = await bridge.fetchTextureBlobUrl(manifest.assetId, ref.id, {
            kind: 'reference',
            maxSize: 1600,
            absPath: manifest.absPath,
          });
          if (alive) onCacheRefUrl(ref.id, res.blobUrl);
        } catch {
          // continue to next ref
        }
      }
    };
    void loadMissing();
    return () => {
      alive = false;
    };
  }, [manifest.assetId, refs.length]);

  const applyTransformDom = () => {
    rafRef.current = 0;
    const el = innerRef.current;
    if (!el) return;
    const { zoom, x, y } = xformRef.current;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`;
  };

  const scheduleTransform = (syncBadge = false) => {
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(applyTransformDom);
    }
    if (syncBadge) {
      setZoomPct(Math.round(xformRef.current.zoom * 100));
    }
  };

  const resetZoom = () => {
    xformRef.current = { zoom: 1, x: 0, y: 0 };
    scheduleTransform(true);
  };

  const stepZoom = (factor: number, clientX?: number, clientY?: number) => {
    const stage = stageRef.current;
    const cur = xformRef.current;
    const nextZoom = Math.max(0.5, Math.min(12, cur.zoom * factor));
    if (nextZoom === cur.zoom) return;

    if (stage && clientX !== undefined && clientY !== undefined) {
      const rect = stage.getBoundingClientRect();
      const cx = clientX - rect.left - rect.width / 2;
      const cy = clientY - rect.top - rect.height / 2;
      const ratio = nextZoom / cur.zoom;
      cur.x = cx - (cx - cur.x) * ratio;
      cur.y = cy - (cy - cur.y) * ratio;
    } else {
      const ratio = nextZoom / cur.zoom;
      cur.x *= ratio;
      cur.y *= ratio;
    }
    cur.zoom = nextZoom;
    if (nextZoom <= 1.01 && Math.abs(cur.x) < 4 && Math.abs(cur.y) < 4) {
      cur.x = 0;
      cur.y = 0;
    }
    scheduleTransform(true);
  };

  useEffect(() => {
    resetZoom();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [expandedIdx]);

  const activeRef = expandedIdx !== null ? refs[expandedIdx] ?? null : null;
  const activeUrl = activeRef ? refUrlsById[activeRef.id] : null;

  return (
    <aside class="rl-drawer wide rl-glass-strong" aria-label="2D Concept References">
      <div class="rl-drawer-header">
        <div class="rl-group" style="min-width:0;">
          {activeRef && (
            <button
              type="button"
              class="rl-btn icon-only"
              title="Back to all references"
              onClick={() => setExpandedIdx(null)}
            >
              <ArrowLeft size={14} />
            </button>
          )}
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            {activeRef ? activeRef.name : `2D Refs (${refs.length})`}
          </span>
        </div>

        <div class="rl-group">
          {activeRef && refs.length > 1 && expandedIdx !== null && (
            <>
              <button
                type="button"
                class="rl-btn icon-only"
                title="Previous reference"
                onClick={() => setExpandedIdx((expandedIdx - 1 + refs.length) % refs.length)}
              >
                <ChevronLeft size={13} />
              </button>
              <span class="rl-mono" style="font-size:10px;color:var(--rl-text-3);">
                {expandedIdx + 1}/{refs.length}
              </span>
              <button
                type="button"
                class="rl-btn icon-only"
                title="Next reference"
                onClick={() => setExpandedIdx((expandedIdx + 1) % refs.length)}
              >
                <ChevronRight size={13} />
              </button>
            </>
          )}
          <button type="button" class="rl-btn icon-only" aria-label="Close 2D Refs" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      {activeRef ? (
        /* ── Expanded Interactive GPU Zoom/Pan Reference Viewer ── */
        <div class="rl-ref-expanded">
          <div class="rl-ref-toolbar">
            <div class="rl-group">
              <button
                type="button"
                class="rl-chip"
                title="Zoom out"
                onClick={() => stepZoom(0.75)}
              >
                <ZoomOut size={12} />
              </button>
              <button
                type="button"
                class="rl-chip"
                title="Reset zoom (100%)"
                onClick={resetZoom}
              >
                <Maximize2 size={11} /> {zoomPct}%
              </button>
              <button
                type="button"
                class="rl-chip"
                title="Zoom in"
                onClick={() => stepZoom(1.33)}
              >
                <ZoomIn size={12} />
              </button>
            </div>
            {activeRef.absPath && (
              <button
                type="button"
                class="rl-btn"
                title="Open image file in Antigravity tab"
                onClick={() => void bridge.openFileInHostAuxPane(activeRef.absPath)}
              >
                <ExternalLink size={12} /> Open
              </button>
            )}
          </div>

          <div
            ref={stageRef}
            class="rl-zoom-stage"
            onWheel={(e) => {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
              stepZoom(factor, e.clientX, e.clientY);
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              dragRef.current = {
                active: true,
                sx: e.clientX,
                sy: e.clientY,
                ox: xformRef.current.x,
                oy: xformRef.current.y,
              };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current.active) return;
              xformRef.current.x = dragRef.current.ox + (e.clientX - dragRef.current.sx);
              xformRef.current.y = dragRef.current.oy + (e.clientY - dragRef.current.sy);
              scheduleTransform(false);
            }}
            onPointerUp={(e) => {
              if (dragRef.current.active) {
                dragRef.current.active = false;
                try {
                  (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
              }
            }}
            onPointerCancel={() => {
              dragRef.current.active = false;
            }}
            onDblClick={(e) => {
              if (xformRef.current.zoom > 1.15) {
                resetZoom();
              } else {
                stepZoom(2.5, e.clientX, e.clientY);
              }
            }}
          >
            <div ref={innerRef} class="rl-zoom-inner">
              {activeUrl ? (
                <img
                  src={activeUrl}
                  alt={activeRef.name}
                  draggable={false}
                  class="rl-zoom-img"
                />
              ) : (
                <div style="color:var(--rl-text-3);font-size:11px;">Loading reference…</div>
              )}
            </div>
          </div>

          <div class="rl-mono rl-ref-footer">
            {activeRef.width > 0 ? `${activeRef.width}×${activeRef.height} · ` : ''}
            {formatBytes(activeRef.byteSize)} · Scroll to zoom · Drag to pan · Double-click 2.5×
          </div>
        </div>
      ) : (
        /* ── Vertical Gallery of All 2D References (click any to expand & zoom) ── */
        <div class="rl-drawer-body rl-scroll rl-ref-gallery">
          {refs.map((ref, idx) => {
            const url = refUrlsById[ref.id];
            return (
              <button
                key={ref.id}
                type="button"
                class="rl-ref-card"
                title={`Expand & zoom ${ref.name}`}
                onClick={() => setExpandedIdx(idx)}
              >
                <div class="rl-ref-card-media">
                  {url ? (
                    <img src={url} alt={ref.name} loading="lazy" draggable={false} />
                  ) : (
                    <div class="rl-ref-card-loading">Loading…</div>
                  )}
                  <span class="rl-ref-card-zoom-hint">
                    <ZoomIn size={12} />
                  </span>
                </div>
                <div class="rl-ref-card-meta">
                  <span class="rl-ref-card-name" title={ref.relPath}>
                    {ref.name}
                  </span>
                  <span class="rl-mono rl-ref-card-dim">
                    {ref.width > 0 ? `${ref.width}×${ref.height}` : formatBytes(ref.byteSize)}
                  </span>
                </div>
              </button>
            );
          })}
          {refs.length === 0 && (
            <div style="color:var(--rl-text-3);text-align:center;padding:18px 8px;">
              No 2D references found.
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
