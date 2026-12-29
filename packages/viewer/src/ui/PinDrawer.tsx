import { useEffect, useState } from 'preact/hooks';
import {
  Camera,
  Check,
  Paperclip,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-preact';
import type { AssetManifest, PinRecord, PinStatus } from '@raylens/shared';
import type { HostCapabilityFlags, McpAppBridge } from '../app/McpAppBridge.js';

interface PinDrawerProps {
  manifest: AssetManifest | null;
  pins: PinRecord[];
  capabilities: HostCapabilityFlags;
  bridge: McpAppBridge;
  onFocusPin: (pin: PinRecord) => void;
  onUpdateStatus: (pinId: string, status: PinStatus) => void;
  onDeletePin: (pinId: string) => void;
  onVerifyPin: (pin: PinRecord) => Promise<void>;
  onAttachContext: () => Promise<void>;
  onSendToAgent: () => Promise<void>;
  onClose: () => void;
}

type StatusFilter = 'open' | 'fixed' | 'approved' | 'all';

export function PinDrawer({
  manifest,
  pins,
  capabilities,
  bridge,
  onFocusPin,
  onUpdateStatus,
  onDeletePin,
  onVerifyPin,
  onAttachContext,
  onSendToAgent,
  onClose,
}: PinDrawerProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [comparePinId, setComparePinId] = useState<string | null>(null);
  const [wipePct, setWipePct] = useState(50);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  const filtered = pins.filter((p) => {
    if (filter === 'all') return true;
    if (filter === 'open') return p.status === 'open' || p.status === 'in_progress';
    return p.status === filter;
  });

  const openCount = pins.filter((p) => p.status === 'open' || p.status === 'in_progress').length;

  // Load BEFORE & AFTER images for the active compare pin
  useEffect(() => {
    if (!comparePinId || !manifest) return;
    const pin = pins.find((p) => p.id === comparePinId);
    if (!pin) return;
    const paths = [pin.beforeImagePath, pin.afterImagePath].filter(Boolean);
    for (const rel of paths) {
      if (mediaUrls[rel]) continue;
      void bridge
        .fetchTextureBlobUrl(manifest.assetId, rel, { kind: 'capture', maxSize: 1024, absPath: manifest.absPath })
        .then((res) => setMediaUrls((prev) => ({ ...prev, [rel]: res.blobUrl })))
        .catch(() => {});
    }
  }, [comparePinId, pins]);

  return (
    <aside class="rl-drawer rl-glass-strong" aria-label="Review Pins">
      <div class="rl-drawer-header">
        <span>Review Pins ({pins.length})</span>
        <button type="button" class="rl-btn icon-only" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div style="padding:7px 11px;border-bottom:1px solid var(--rl-border-1);display:flex;gap:4px;flex-wrap:wrap;">
        {(['all', 'open', 'fixed', 'approved'] as StatusFilter[]).map((f) => (
          <button
            key={f}
            type="button"
            class={`rl-chip ${filter === f ? 'active' : ''}`}
            onClick={() => setFilter(f)}
          >
            {f === 'open' ? `Open (${openCount})` : f[0].toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>

      <div class="rl-drawer-body rl-scroll">
        {filtered.map((pin) => {
          const isComparing = comparePinId === pin.id;
          const beforeUrl = pin.beforeImagePath ? mediaUrls[pin.beforeImagePath] : null;
          const afterUrl = pin.afterImagePath ? mediaUrls[pin.afterImagePath] : null;

          return (
            <div key={pin.id} class="rl-pin-card">
              <div class="rl-row">
                <button
                  type="button"
                  class="rl-btn"
                  style="padding:0 4px;font-weight:700;color:var(--rl-text-1);"
                  title="Fly camera to this pin"
                  onClick={() => onFocusPin(pin)}
                >
                  <span
                    style={`display:inline-block;width:8px;height:8px;border-radius:50%;background:${
                      pin.status === 'approved'
                        ? '#30a46c'
                        : pin.status === 'fixed'
                          ? '#e5a93b'
                          : pin.status === 'in_progress'
                            ? '#3b82f6'
                            : '#e5484d'
                    };`}
                  />
                  {pin.id}
                  <span class="rl-kbd">{pin.mode}</span>
                </button>

                <div class="rl-group">
                  {pin.status !== 'approved' ? (
                    <button
                      type="button"
                      class="rl-btn icon-only"
                      title="Approve fix"
                      onClick={() => onUpdateStatus(pin.id, 'approved')}
                    >
                      <Check size={13} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      class="rl-btn icon-only"
                      title="Reopen pin"
                      onClick={() => onUpdateStatus(pin.id, 'open')}
                    >
                      <RotateCcw size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    class="rl-btn icon-only"
                    title="Delete pin"
                    onClick={() => onDeletePin(pin.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              <div style="font-size:12px;color:var(--rl-text-1);user-select:text;">
                {pin.note || <span style="color:var(--rl-text-3);">(no note)</span>}
              </div>

              {pin.tags.length > 0 && (
                <div class="rl-chip-grid">
                  {pin.tags.map((t) => (
                    <span key={t} class="rl-kbd">
                      {t}
                    </span>
                  ))}
                </div>
              )}

              <div class="rl-mono" style="font-size:10px;color:var(--rl-text-3);line-height:1.45;">
                {pin.objectName && <div>Part: {pin.objectName}</div>}
                {pin.uvHit?.hasBaseColorPixel && (
                  <div>
                    PIL px: ({pin.uvHit.baseColorPixelTopLeft.x}, {pin.uvHit.baseColorPixelTopLeft.y}) /{' '}
                    {pin.uvHit.baseColorSize.x}×{pin.uvHit.baseColorSize.y} (~
                    {Math.round(pin.uvHit.texelsPerMeter)} px/m)
                  </div>
                )}
                {pin.brush?.hasBrush && (
                  <div>
                    3D Sphere: r={pin.brush.radiusMeters.toFixed(3)}m (~{pin.brush.radiusPxEstimated}px,{' '}
                    {pin.brush.affectedTriangles} tris)
                  </div>
                )}
                {pin.resolutionNote && (
                  <div style="color:var(--rl-success);">Fix: {pin.resolutionNote}</div>
                )}
              </div>

              <div class="rl-row" style="gap:4px;">
                <button
                  type="button"
                  class="rl-chip"
                  disabled={verifyingId === pin.id}
                  onClick={async () => {
                    setVerifyingId(pin.id);
                    try {
                      await onVerifyPin(pin);
                      setComparePinId(pin.id);
                    } finally {
                      setVerifyingId(null);
                    }
                  }}
                >
                  <Camera size={11} />
                  {verifyingId === pin.id ? 'Shooting…' : 'BEFORE | AFTER'}
                </button>

                {pin.afterImagePath && (
                  <button
                    type="button"
                    class={`rl-chip ${isComparing ? 'active' : ''}`}
                    onClick={() => setComparePinId(isComparing ? null : pin.id)}
                  >
                    {isComparing ? 'Hide Wipe' : 'Compare Wipe'}
                  </button>
                )}
              </div>

              {/* Interactive BEFORE | AFTER Wipe Slider */}
              {isComparing && beforeUrl && afterUrl && (
                <div style="display:flex;flex-direction:column;gap:4px;margin-top:4px;">
                  <div class="rl-wipe-box">
                    <img src={afterUrl} alt="After fix" />
                    <img
                      src={beforeUrl}
                      alt="Before fix"
                      style={`clip-path: inset(0 ${100 - wipePct}% 0 0);`}
                    />
                    <div
                      style={`position:absolute;top:0;bottom:0;left:${wipePct}%;width:2px;background:#fff;box-shadow:0 0 6px #000;pointer-events:none;`}
                    />
                    <span
                      class="rl-kbd"
                      style="position:absolute;top:6px;left:6px;background:rgba(217,67,79,0.88);color:#fff;border:0;"
                    >
                      BEFORE
                    </span>
                    <span
                      class="rl-kbd"
                      style="position:absolute;top:6px;right:6px;background:rgba(46,158,107,0.88);color:#fff;border:0;"
                    >
                      AFTER
                    </span>
                  </div>
                  <input
                    type="range"
                    class="rl-range"
                    aria-label="Before / After Wipe"
                    min="0"
                    max="100"
                    value={wipePct}
                    style={{
                      '--control-value': String(wipePct),
                      '--attr-min': '0',
                      '--attr-max': '100',
                    } as Record<string, string>}
                    onInput={(e) => setWipePct(Number((e.target as HTMLInputElement).value))}
                  />
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div style="color:var(--rl-text-3);text-align:center;padding:24px 8px;font-size:11.5px;">
            No pins yet. Pick <span class="rl-kbd">1</span> Point, <span class="rl-kbd">2</span> 3D
            Sphere, <span class="rl-kbd">3</span> Part, or <span class="rl-kbd">4</span> Area in the
            top bar and click the model.
          </div>
        )}
      </div>

      {/* Host-capability-gated Chat Actions (hidden automatically in Global view) */}
      {(capabilities.canUpdateContext || capabilities.canMessage) && (
        <div style="padding:8px 11px;border-top:1px solid var(--rl-border-1);display:flex;gap:6px;">
          {capabilities.canUpdateContext && (
            <button
              type="button"
              class="rl-btn"
              style="flex:1;border:1px solid var(--rl-border-2);"
              disabled={openCount === 0}
              title="Attach compact open pins pill to your next chat message"
              onClick={() => void onAttachContext()}
            >
              <Paperclip size={12} /> Attach ({openCount})
            </button>
          )}
          {capabilities.canMessage && (
            <button
              type="button"
              class="rl-btn primary"
              style="flex:1;"
              disabled={openCount === 0}
              title="Send open pins directly to the AI agent"
              onClick={() => void onSendToAgent()}
            >
              <Send size={12} /> Send to Agent
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
