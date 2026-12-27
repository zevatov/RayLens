import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, Columns2, ExternalLink, Grid, Maximize2, Wand2, X } from 'lucide-preact';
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
  refSplitUrl: string | null;
  onApplyMaterialBinding?: (binding: ResolvedMaterialBinding) => Promise<void>;
  onToggleRefSplit: (url: string | null) => void;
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
  refSplitUrl,
  onApplyMaterialBinding,
  onToggleRefSplit,
  onFocusPin,
  onClose,
}: TextureInspectorProps) {
  const [applyingMat, setApplyingMat] = useState<string | null>(null);
  const [tab, setTab] = useState<'maps' | 'refs'>('maps');
  const [selectedTex, setSelectedTex] = useState<InspectorTextureEntry | null>(null);
  const [nativeUrl, setNativeUrl] = useState<string | null>(null);
  const [loadingNative, setLoadingNative] = useState(false);

  // 2D Map viewer pan/zoom/UV/pixel state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const pixelCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showUvWire, setShowUvWire] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<{
    u: number;
    v: number;
    px: number;
    py: number;
    rgb: string;
    hex: string;
  } | null>(null);
  const dragRef = useRef<{ active: boolean; sx: number; sy: number; px: number; py: number }>({
    active: false,
    sx: 0,
    sy: 0,
    px: 0,
    py: 0,
  });

  // 2D References cache
  const [refUrls, setRefUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!manifest || manifest.references.length === 0) return;
    let alive = true;
    for (const ref of manifest.references) {
      if (refUrls[ref.id]) continue;
      void bridge
        .fetchTextureBlobUrl(manifest.assetId, ref.id, { kind: 'reference', maxSize: 1600 })
        .then((res) => {
          if (alive) setRefUrls((prev) => ({ ...prev, [ref.id]: res.blobUrl }));
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [manifest?.assetId, manifest?.references.length]);

  // Load selected texture image into offscreen pixel sampler + draw canvas
  useEffect(() => {
    if (!selectedTex) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setHoverInfo(null);
    const activeUrl = nativeUrl || selectedTex.previewUrl;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imgRef.current = img;
      const off = document.createElement('canvas');
      off.width = img.naturalWidth || img.width;
      off.height = img.naturalHeight || img.height;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        pixelCtxRef.current = ctx;
      }
      draw2DCanvas();
    };
    img.src = activeUrl;
  }, [selectedTex?.id, nativeUrl]);

  const draw2DCanvas = () => {
    const cv = canvasRef.current;
    const img = imgRef.current;
    if (!cv || !img || !selectedTex) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const w = cv.width;
    const h = cv.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0f1117';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2 + pan.x, h / 2 + pan.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -h / 2);

    ctx.imageSmoothingEnabled = zoom < 3;
    ctx.drawImage(img, 0, 0, w, h);

    // Optional UV Wireframe overlay from loaded Three.js meshes
    if (showUvWire && bundle) {
      ctx.strokeStyle = 'rgba(165, 138, 248, 0.42)';
      ctx.lineWidth = Math.max(0.5, 1 / zoom);
      ctx.beginPath();
      let drawnTris = 0;
      const MAX_UV_TRIS = 18000;
      bundle.root.traverse((obj) => {
        if (drawnTris >= MAX_UV_TRIS) return;
        if (!(obj as THREE.Mesh).isMesh) return;
        const mesh = obj as THREE.Mesh;
        if (mesh.userData.__raylensOverlay) return;
        const uv = mesh.geometry?.getAttribute('uv');
        if (!uv) return;
        const idx = mesh.geometry.index;
        const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(uv.count / 3);
        const step = Math.max(1, Math.floor(triCount / 6000));
        const flipY = selectedTex.flipY;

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
          // Skip triangles wrapping across seam (> 0.5 jump)
          if (Math.abs(x1 - x0) > w * 0.5 || Math.abs(x2 - x0) > w * 0.5) continue;
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          drawnTris += 1;
        }
      });
      ctx.stroke();
    }

    // Draw all 3D pins onto UV map!
    for (const pin of pins) {
      if (!pin.uvHit?.hasUv) continue;
      const u = pin.uvHit.uvWrapped.x;
      const vBottomLeft = pin.uvHit.uvWrapped.y;
      const px = u * w;
      const py = (1 - vBottomLeft) * h;
      const r = 7 / zoom;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = pin.status === 'fixed' ? '#e5a93b' : pin.status === 'approved' ? '#30a46c' : '#e5484d';
      ctx.fill();
      ctx.lineWidth = 1.8 / zoom;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }

    ctx.restore();
  };

  useEffect(() => {
    draw2DCanvas();
  }, [zoom, pan, showUvWire, pins]);

  const handleCanvasMove = (e: MouseEvent) => {
    const cv = canvasRef.current;
    if (!cv || !selectedTex) return;
    if (dragRef.current.active) {
      setPan({
        x: dragRef.current.px + (e.clientX - dragRef.current.sx),
        y: dragRef.current.py + (e.clientY - dragRef.current.sy),
      });
      return;
    }

    const rect = cv.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * cv.width;
    const cy = ((e.clientY - rect.top) / rect.height) * cv.height;
    const imgX = (cx - cv.width / 2 - pan.x) / zoom + cv.width / 2;
    const imgY = (cy - cv.height / 2 - pan.y) / zoom + cv.height / 2;
    const nx = Math.max(0, Math.min(1, imgX / cv.width));
    const nyTopLeft = Math.max(0, Math.min(1, imgY / cv.height));

    const origW = selectedTex.originalWidth || selectedTex.width || 1024;
    const origH = selectedTex.originalHeight || selectedTex.height || 1024;
    const px = Math.min(origW - 1, Math.floor(nx * origW));
    const py = Math.min(origH - 1, Math.floor(nyTopLeft * origH));

    let rgb = '—';
    let hex = '#000000';
    const pCtx = pixelCtxRef.current;
    if (pCtx && imgRef.current) {
      const sx = Math.min(pCtx.canvas.width - 1, Math.floor(nx * pCtx.canvas.width));
      const sy = Math.min(pCtx.canvas.height - 1, Math.floor(nyTopLeft * pCtx.canvas.height));
      const d = pCtx.getImageData(sx, sy, 1, 1).data;
      rgb = `${d[0]}, ${d[1]}, ${d[2]}`;
      hex =
        '#' +
        [d[0], d[1], d[2]]
          .map((n) => n.toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase();
    }

    setHoverInfo({
      u: Number(nx.toFixed(4)),
      v: Number((1 - nyTopLeft).toFixed(4)),
      px,
      py,
      rgb,
      hex,
    });
  };

  const handleLoadNative4K = async () => {
    if (!manifest || !selectedTex || selectedTex.source === 'embedded' || selectedTex.packedFrom) return;
    setLoadingNative(true);
    try {
      const res = await bridge.fetchTextureBlobUrl(manifest.assetId, selectedTex.id, {
        kind: 'texture',
        maxSize: 0,
      });
      setNativeUrl(res.blobUrl);
    } finally {
      setLoadingNative(false);
    }
  };

  return (
    <aside class="rl-drawer wide rl-glass-strong" aria-label="Texture & Reference Inspector">
      <div class="rl-drawer-header">
        <div class="rl-group">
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
          <span>{selectedTex ? selectedTex.label : 'Textures & 2D Refs'}</span>
        </div>

        <div class="rl-group">
          {!selectedTex && (
            <>
              <button
                type="button"
                class={`rl-chip ${tab === 'maps' ? 'active' : ''}`}
                onClick={() => setTab('maps')}
              >
                Maps ({textures.length})
              </button>
              <button
                type="button"
                class={`rl-chip ${tab === 'refs' ? 'active' : ''}`}
                onClick={() => setTab('refs')}
              >
                2D Ref ({manifest?.references.length ?? 0})
              </button>
            </>
          )}
          <button type="button" class="rl-btn icon-only" aria-label="Close" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div class="rl-drawer-body rl-scroll">
        {selectedTex ? (
          /* ── Interactive 2D Map + UV + Pin Viewer ── */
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
                <button
                  type="button"
                  class="rl-chip"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                >
                  <Maximize2 size={11} /> 1×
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
                      {loadingNative
                        ? 'Loading…'
                        : `Load Native ${selectedTex.originalWidth}px`}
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
              class="rl-2d-viewer"
              onWheel={(e) => {
                e.preventDefault();
                const factor = e.deltaY < 0 ? 1.18 : 0.85;
                setZoom((z) => Math.max(0.5, Math.min(8, z * factor)));
              }}
              onMouseDown={(e) => {
                dragRef.current = {
                  active: true,
                  sx: e.clientX,
                  sy: e.clientY,
                  px: pan.x,
                  py: pan.y,
                };
              }}
              onMouseMove={(e) => handleCanvasMove(e as unknown as MouseEvent)}
              onMouseUp={() => {
                dragRef.current.active = false;
              }}
              onMouseLeave={() => {
                dragRef.current.active = false;
              }}
            >
              <canvas ref={canvasRef} width={512} height={512} style="width:100%;height:100%;display:block;" />
            </div>

            {/* Live UV / Top-Left Pixel / RGB-HEX inspector bar */}
            <div
              class="rl-mono"
              style="padding:6px 8px;border-radius:var(--rl-r-sm);background:rgba(0,0,0,0.22);display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;"
            >
              {hoverInfo ? (
                <>
                  <span>
                    UV ({hoverInfo.u.toFixed(4)}, {hoverInfo.v.toFixed(4)})
                  </span>
                  <span>
                    PX ({hoverInfo.px}, {hoverInfo.py})
                  </span>
                  <span style="display:inline-flex;align-items:center;gap:5px;">
                    <span
                      style={`display:inline-block;width:11px;height:11px;border-radius:3px;border:1px solid #fff6;background:${hoverInfo.hex};`}
                    />
                    {hoverInfo.hex} ({hoverInfo.rgb})
                  </span>
                </>
              ) : (
                <span style="color:var(--rl-text-3);">
                  Hover for UV / PIL (px, py) / RGB · Scroll to zoom · Drag to pan
                </span>
              )}
            </div>

            <div class="rl-mono" style="font-size:10px;color:var(--rl-text-3);word-break:break-all;">
              {selectedTex.originalWidth}×{selectedTex.originalHeight} · {selectedTex.format} ·{' '}
              {formatBytes(selectedTex.byteSize)} · {selectedTex.relPath}
            </div>

            {pins.some((p) => p.uvHit?.hasUv) && (
              <div>
                <div class="rl-section-title">Pins on UV Map</div>
                <div class="rl-chip-grid">
                  {pins
                    .filter((p) => p.uvHit?.hasUv)
                    .map((p) => (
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
        ) : tab === 'maps' ? (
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
        ) : (
          /* ── 2D Concept References (Refs/) ── */
          <div style="display:flex;flex-direction:column;gap:10px;">
            {(manifest?.references ?? []).map((ref) => {
              const url = refUrls[ref.id];
              const isSplit = Boolean(url && refSplitUrl === url);
              return (
                <div key={ref.id} class="rl-pin-card">
                  <div class="rl-row">
                    <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                      {ref.name}
                    </span>
                    {url && (
                      <button
                        type="button"
                        class={`rl-chip ${isSplit ? 'active' : ''}`}
                        onClick={() => onToggleRefSplit(isSplit ? null : url)}
                      >
                        <Columns2 size={12} /> {isSplit ? 'Close Split' : 'Split 1:1'}
                      </button>
                    )}
                  </div>
                  {url ? (
                    <img
                      src={url}
                      alt={ref.name}
                      style="width:100%;border-radius:var(--rl-r-sm);object-fit:contain;max-height:260px;background:#0d0e13;"
                    />
                  ) : (
                    <div style="color:var(--rl-text-3);font-size:11px;">Loading reference…</div>
                  )}
                  <div class="rl-mono" style="font-size:10px;color:var(--rl-text-3);">
                    {ref.width}×{ref.height} · {formatBytes(ref.byteSize)} · {ref.relPath}
                  </div>
                </div>
              );
            })}
            {(manifest?.references?.length ?? 0) === 0 && (
              <div style="color:var(--rl-text-3);text-align:center;padding:18px 0;">
                No 2D reference found in <code>Refs/</code>. Pass <code>referenceImage</code> in{' '}
                <code>open_model</code> to compare 1-to-1.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
