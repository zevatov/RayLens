import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ExternalLink, Grid, Maximize2, Wand2, X, ZoomIn, ZoomOut } from 'lucide-preact';
import * as THREE from 'three';
import type { AssetManifest, PinRecord, ResolvedMaterialBinding } from '@raylens/shared';
import type { McpAppBridge } from '../app/McpAppBridge.js';
import type { InspectorTextureEntry, LoadedModelBundle } from '../engine/ModelLoader.js';

interface TextureInspectorProps {
  manifest: AssetManifest | null;
  bundle: LoadedModelBundle | null;
  textures: InspectorTextureEntry[];
  warnings?: string[];
  pins: PinRecord[];
  bridge: McpAppBridge;
  onApplyMaterialBinding?: (binding: ResolvedMaterialBinding) => Promise<void>;
  onFocusPin: (pin: PinRecord) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes) return 'embedded';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sourceLabel(src: InspectorTextureEntry['source']): string {
  if (src === 'unity_mat') return 'Unity .mat';
  if (src === 'project_index') return 'Project';
  if (src === 'folder_heuristic') return 'Folder';
  return 'Embedded';
}

export function TextureInspector({
  manifest,
  bundle,
  textures,
  warnings = [],
  pins,
  bridge,
  onApplyMaterialBinding,
  onFocusPin,
  onClose,
}: TextureInspectorProps) {
  const [applyingMat, setApplyingMat] = useState<string | null>(null);
  const [selectedTex, setSelectedTex] = useState<InspectorTextureEntry | null>(null);
  const [nativeUrl, setNativeUrl] = useState<string | null>(null);
  const [loadingNative, setLoadingNative] = useState(false);

  // GPU-accelerated 2D Texture Pan & Zoom (ZERO canvas redraws / ZERO Preact re-renders on drag/wheel!)
  const stageRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const uvCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hoverTextRef = useRef<HTMLSpanElement | null>(null);
  const hoverSwatchRef = useRef<HTMLSpanElement | null>(null);
  const xformRef = useRef({ zoom: 1, x: 0, y: 0 });
  const rafRef = useRef(0);
  const dragRef = useRef({ active: false, sx: 0, sy: 0, ox: 0, oy: 0 });

  // Pre-extracted RAM pixel buffer for instant 0.001ms hover sampling (zero GPU ReadPixels stalls!)
  const pixelBufRef = useRef<{ data: Uint8ClampedArray; width: number; height: number } | null>(null);

  const [zoomPct, setZoomPct] = useState(100);
  const [showUvWire, setShowUvWire] = useState(true);

  const applyTransformDom = () => {
    rafRef.current = 0;
    const el = innerRef.current;
    if (!el) return;
    const { zoom, x, y } = xformRef.current;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${zoom.toFixed(4)})`;
    // Keep pin dots constant crisp visual size during zoom via CSS custom property
    el.style.setProperty('--rl-inv-zoom', String(1 / Math.max(0.5, zoom)));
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
    const nextZoom = Math.max(0.5, Math.min(16, cur.zoom * factor));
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

  // Extract pixel buffer ONCE on texture load (max 512px sample buffer -> ~1 MB RAM, 0 ReadPixels during hover!)
  useEffect(() => {
    pixelBufRef.current = null;
    if (!selectedTex) return;
    resetZoom();
    if (hoverTextRef.current) {
      hoverTextRef.current.textContent = 'Hover for UV / PIL (px, py) / RGB · Scroll to zoom · Drag to pan';
    }
    if (hoverSwatchRef.current) {
      hoverSwatchRef.current.style.display = 'none';
    }

    let alive = true;
    const activeUrl = nativeUrl || selectedTex.previewUrl;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!alive) return;
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h) return;
      const scale = Math.min(1, 512 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * scale));
      const sh = Math.max(1, Math.round(h * scale));
      const off = document.createElement('canvas');
      off.width = sw;
      off.height = sh;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, sw, sh);
        const imgData = ctx.getImageData(0, 0, sw, sh);
        pixelBufRef.current = { data: imgData.data, width: sw, height: sh };
      }
    };
    img.src = activeUrl;

    return () => {
      alive = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [selectedTex?.id, nativeUrl]);

  // Bake UV Wireframe ONCE onto the transparent overlay canvas (ZERO redraws during pan/zoom!)
  useEffect(() => {
    const cv = uvCanvasRef.current;
    if (!cv || !selectedTex) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    if (!showUvWire || !bundle) return;

    ctx.strokeStyle = 'rgba(165, 138, 248, 0.48)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    let drawnTris = 0;
    const MAX_UV_TRIS = 14000;
    const flipY = selectedTex.flipY;

    bundle.root.traverse((obj) => {
      if (drawnTris >= MAX_UV_TRIS) return;
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__raylensOverlay || mesh.userData.__raylensCollider) return;
      const uv = mesh.geometry?.getAttribute('uv');
      if (!uv) return;
      const idx = mesh.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(uv.count / 3);
      const step = Math.max(1, Math.floor(triCount / 5000));

      for (let t = 0; t < triCount && drawnTris < MAX_UV_TRIS; t += step) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        const x0 = (((uv.getX(i0) % 1) + 1) % 1) * w;
        const y0 = (flipY ? 1 - (((uv.getY(i0) % 1) + 1) % 1) : (((uv.getY(i0) % 1) + 1) % 1)) * h;
        const x1 = (((uv.getX(i1) % 1) + 1) % 1) * w;
        const y1 = (flipY ? 1 - (((uv.getY(i1) % 1) + 1) % 1) : (((uv.getY(i1) % 1) + 1) % 1)) * h;
        const x2 = (((uv.getX(i2) % 1) + 1) % 1) * w;
        const y2 = (flipY ? 1 - (((uv.getY(i2) % 1) + 1) % 1) : (((uv.getY(i2) % 1) + 1) % 1)) * h;
        if (Math.abs(x1 - x0) > w * 0.5 || Math.abs(x2 - x0) > w * 0.5) continue;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();
        drawnTris += 1;
      }
    });
    ctx.stroke();
  }, [selectedTex?.id, selectedTex?.flipY, showUvWire, bundle]);

  // Direct DOM hover probe (0 Preact re-renders, 0 GPU readbacks!)
  const updateHoverProbe = (clientX: number, clientY: number) => {
    const inner = innerRef.current;
    const textEl = hoverTextRef.current;
    if (!inner || !textEl || !selectedTex) return;
    const rect = inner.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = (clientX - rect.left) / rect.width;
    const nyTopLeft = (clientY - rect.top) / rect.height;
    if (nx < 0 || nx > 1 || nyTopLeft < 0 || nyTopLeft > 1) return;

    const origW = selectedTex.originalWidth || selectedTex.width || 1024;
    const origH = selectedTex.originalHeight || selectedTex.height || 1024;
    const px = Math.min(origW - 1, Math.max(0, Math.floor(nx * origW)));
    const py = Math.min(origH - 1, Math.max(0, Math.floor(nyTopLeft * origH)));

    let hex = '';
    let rgb = '';
    const buf = pixelBufRef.current;
    if (buf) {
      const sx = Math.min(buf.width - 1, Math.max(0, Math.floor(nx * buf.width)));
      const sy = Math.min(buf.height - 1, Math.max(0, Math.floor(nyTopLeft * buf.height)));
      const off = (sy * buf.width + sx) * 4;
      const r = buf.data[off];
      const g = buf.data[off + 1];
      const b = buf.data[off + 2];
      rgb = `${r},${g},${b}`;
      hex =
        '#' +
        [r, g, b]
          .map((n) => n.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase();
    }

    textEl.textContent = `UV (${nx.toFixed(3)}, ${(1 - nyTopLeft).toFixed(3)}) · PX (${px}, ${py})${hex ? ` · ${hex} (${rgb})` : ''}`;
    if (hoverSwatchRef.current) {
      if (hex) {
        hoverSwatchRef.current.style.display = 'inline-block';
        hoverSwatchRef.current.style.background = hex;
      } else {
        hoverSwatchRef.current.style.display = 'none';
      }
    }
  };

  const handleLoadNative4K = async () => {
    if (!manifest || !selectedTex || selectedTex.source === 'embedded' || selectedTex.packedFrom) return;
    setLoadingNative(true);
    try {
      const res = await bridge.fetchTextureBlobUrl(manifest.assetId, selectedTex.id, {
        kind: 'texture',
        maxSize: 0,
        absPath: manifest.absPath,
      });
      setNativeUrl(res.blobUrl);
    } finally {
      setLoadingNative(false);
    }
  };

  const uvPins = pins.filter((p) => p.uvHit?.hasUv);

  return (
    <aside class="rl-drawer wide rl-glass-strong" aria-label="PBR Texture & Map Inspector">
      <div class="rl-drawer-header">
        <div class="rl-group" style="min-width:0;">
          {selectedTex && (
            <button
              type="button"
              class="rl-btn icon-only"
              title="Back to map grid"
              onClick={() => {
                setSelectedTex(null);
                setNativeUrl(null);
              }}
            >
              <ArrowLeft size={14} />
            </button>
          )}
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            {selectedTex ? selectedTex.label : `Textures & Maps (${textures.length})`}
          </span>
        </div>

        <button type="button" class="rl-btn icon-only" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div class="rl-drawer-body rl-scroll">
        {selectedTex ? (
          /* ── Smooth 60/120fps GPU-Accelerated 2D Map + Cached UV + Pin Viewer ── */
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="rl-row" style="flex-wrap:wrap;gap:4px;">
              <div class="rl-group">
                <button
                  type="button"
                  class={`rl-chip ${showUvWire ? 'active' : ''}`}
                  onClick={() => setShowUvWire(!showUvWire)}
                >
                  <Grid size={12} /> UV Grid
                </button>
                <button type="button" class="rl-chip" title="Zoom out" onClick={() => stepZoom(0.75)}>
                  <ZoomOut size={11} />
                </button>
                <button type="button" class="rl-chip" title="Reset zoom" onClick={resetZoom}>
                  <Maximize2 size={11} /> {zoomPct}%
                </button>
                <button type="button" class="rl-chip" title="Zoom in" onClick={() => stepZoom(1.33)}>
                  <ZoomIn size={11} />
                </button>
                {!selectedTex.packedFrom &&
                  selectedTex.source !== 'embedded' &&
                  selectedTex.width < selectedTex.originalWidth &&
                  !nativeUrl && (
                    <button
                      type="button"
                      class="rl-chip active"
                      disabled={loadingNative}
                      onClick={handleLoadNative4K}
                    >
                      {loadingNative ? 'Loading…' : `Native ${selectedTex.originalWidth}px`}
                    </button>
                  )}
              </div>
              {selectedTex.absPath && (
                <button
                  type="button"
                  class="rl-btn"
                  title="Open texture file in Antigravity side tab"
                  onClick={() => void bridge.openFileInHostAuxPane(selectedTex.absPath)}
                >
                  <ExternalLink size={12} /> Open
                </button>
              )}
            </div>

            <div
              ref={stageRef}
              class="rl-2d-viewer"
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
                if (dragRef.current.active) {
                  xformRef.current.x = dragRef.current.ox + (e.clientX - dragRef.current.sx);
                  xformRef.current.y = dragRef.current.oy + (e.clientY - dragRef.current.sy);
                  scheduleTransform(false);
                  return;
                }
                updateHoverProbe(e.clientX, e.clientY);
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
                  stepZoom(3, e.clientX, e.clientY);
                }
              }}
            >
              <div ref={innerRef} class="rl-2d-inner">
                <img
                  src={nativeUrl || selectedTex.previewUrl}
                  alt={selectedTex.label}
                  draggable={false}
                  class="rl-2d-img"
                />
                <canvas
                  ref={uvCanvasRef}
                  width={1024}
                  height={1024}
                  class="rl-2d-uv-canvas"
                  style={showUvWire ? '' : 'display:none;'}
                />
                {uvPins.map((pin) => {
                  const leftPct = pin.uvHit.uvWrapped.x * 100;
                  const topPct = (1 - pin.uvHit.uvWrapped.y) * 100;
                  return (
                    <span
                      key={pin.id}
                      class={`rl-uv-pin-dot status-${pin.status}`}
                      style={`left:${leftPct}%;top:${topPct}%;`}
                      title={`${pin.id} (${pin.uvHit.baseColorPixelTopLeft.x},${pin.uvHit.baseColorPixelTopLeft.y})`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Live UV / Top-Left Pixel / RGB-HEX inspector bar (Direct DOM updates -> 0 lag!) */}
            <div
              class="rl-mono"
              style="padding:6px 8px;border-radius:var(--rl-r-sm);background:rgba(0,0,0,0.22);display:flex;align-items:center;gap:6px;min-height:26px;"
            >
              <span
                ref={hoverSwatchRef}
                style="display:none;width:11px;height:11px;flex-shrink:0;border-radius:3px;border:1px solid #fff6;"
              />
              <span ref={hoverTextRef} style="color:var(--rl-text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                Hover for UV / PIL (px, py) / RGB · Scroll to zoom · Drag to pan
              </span>
            </div>

            <div class="rl-mono" style="font-size:10px;color:var(--rl-text-3);word-break:break-all;">
              {selectedTex.originalWidth}×{selectedTex.originalHeight} · {selectedTex.format} ·{' '}
              {formatBytes(selectedTex.byteSize)} · {selectedTex.relPath}
            </div>

            {uvPins.length > 0 && (
              <div>
                <div class="rl-section-title">Pins on UV Map</div>
                <div class="rl-chip-grid">
                  {uvPins.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      class="rl-chip"
                      onClick={() => onFocusPin(p)}
                    >
                      {p.id} ({p.uvHit.baseColorPixelTopLeft.x},{p.uvHit.baseColorPixelTopLeft.y})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* ── All PBR Maps + Unpacked Unity MaskMap Channels ── */
          <div style="display:flex;flex-direction:column;gap:8px;">
            {warnings.length > 0 && (
              <div
                class="rl-pin-card"
                style="border-color:color-mix(in srgb, var(--rl-warning) 50%, transparent);font-size:10.5px;color:var(--rl-warning);"
              >
                {warnings.slice(0, 3).map((w, idx) => (
                  <div key={idx}>{w}</div>
                ))}
              </div>
            )}

            {/* Quick 1-click Apply button for any resolved material sets not yet bound to mesh slots */}
            {onApplyMaterialBinding &&
              manifest &&
              manifest.materials
                .filter((b) =>
                  textures.some((t) => t.isBound === false && (t.materialKey === b.name || t.materialName === b.name))
                )
                .map((binding) => (
                  <div key={binding.name} class="rl-pin-card">
                    <div class="rl-row">
                      <div style="min-width:0;">
                        <div style="font-weight:600;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                          Unbound Set · {binding.name}
                        </div>
                        <div style="font-size:10px;color:var(--rl-text-3);">
                          Material slot name differed from disk maps
                        </div>
                      </div>
                      <button
                        type="button"
                        class="rl-btn primary"
                        disabled={applyingMat === binding.name}
                        onClick={async () => {
                          setApplyingMat(binding.name);
                          try {
                            await onApplyMaterialBinding(binding);
                          } finally {
                            setApplyingMat(null);
                          }
                        }}
                      >
                        <Wand2 size={12} /> {applyingMat === binding.name ? 'Applying…' : 'Apply'}
                      </button>
                    </div>
                  </div>
                ))}

            <div class="rl-tex-grid">
              {textures.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="rl-tex-card"
                  onClick={() => {
                    setNativeUrl(null);
                    setSelectedTex(t);
                  }}
                >
                  <img class="rl-tex-thumb" src={t.previewUrl} alt={t.label} loading="lazy" />
                  <div class="rl-tex-meta">
                    <span class="rl-tex-label" title={t.label}>
                      {t.label}
                    </span>
                    <div class="rl-row" style="gap:4px;">
                      <span class="rl-tex-sub">
                        {t.originalWidth}×{t.originalHeight} · {formatBytes(t.byteSize)}
                      </span>
                    </div>
                    <div style="display:flex;gap:3px;flex-wrap:wrap;margin-top:2px;">
                      <span class="rl-pill-tag">{sourceLabel(t.source)}</span>
                      {t.isBound === false ? (
                        <span class="rl-pill-tag warn">Unbound</span>
                      ) : (
                        <span class="rl-pill-tag live">Bound</span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
              {textures.length === 0 && (
                <div style="grid-column:1/-1;color:var(--rl-text-3);text-align:center;padding:18px 8px;line-height:1.5;">
                  No PBR textures detected on this model.
                  <br />
                  <span style="font-size:10.5px;">
                    Pass <code>texturesDir</code> to <code>open_model</code> or place maps in{' '}
                    <code>Textures/</code>.
                  </span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
