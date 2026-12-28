import type { CameraPresetName, LiveStageState } from '@raylens/shared';
import type { SceneStatsSnapshot } from '../engine/SceneManager.js';

interface HudOverlayProps {
  stats: SceneStatsSnapshot | null;
  hasAnimBar: boolean;
  toast: string | null;
  liveStage: LiveStageState | null;
  onCameraPreset: (preset: CameraPresetName) => void;
}

export function HudOverlay({ stats, hasAnimBar, toast, liveStage, onCameraPreset }: HudOverlayProps) {
  const showLivePill = Boolean(liveStage && liveStage.status !== 'idle' && liveStage.label);

  return (
    <>
      {showLivePill && liveStage && (
        <div class={`rl-live-pill rl-glass-strong ${liveStage.status}`} role="status" aria-live="polite">
          <span class="rl-live-dot" />
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            {liveStage.status === 'running' ? `Live · ${liveStage.label}` : `Synced · ${liveStage.label}`}
          </span>
        </div>
      )}

      {!showLivePill && toast && <div class="rl-toast rl-glass-strong">{toast}</div>}

      {stats && (
        <div class={`rl-stats-pill rl-glass ${hasAnimBar ? 'lifted' : ''}`}>
          <span class="rl-stat" title="Triangles">
            <strong>{stats.triangles.toLocaleString('en-US')}</strong>
            <em>tris</em>
          </span>
          <span class="rl-stat" title="Vertices">
            <strong>{stats.vertices.toLocaleString('en-US')}</strong>
            <em>verts</em>
          </span>
          <span class="rl-stat" title="Sub-meshes / Parts">
            <strong>{stats.meshes}</strong>
            <em>parts</em>
          </span>
          <span class="rl-stat" title="Materials">
            <strong>{stats.materials}</strong>
            <em>mats</em>
          </span>
          <span class="rl-stat rl-stat-dims" title="Width × Height × Depth (meters)">
            <strong>{stats.widthM.toFixed(2)}</strong>
            <em class="rl-dim-x">×</em>
            <strong>{stats.heightM.toFixed(2)}</strong>
            <em class="rl-dim-x">×</em>
            <strong>{stats.depthM.toFixed(2)}</strong>
            <em>m</em>
          </span>
        </div>
      )}

      {/* Compact Orientation Gizmo */}
      <div
        class={`rl-gizmo rl-glass ${hasAnimBar ? 'lifted' : ''}`}
        role="group"
        aria-label="Camera Orientation Presets"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
      >
        <div class="rl-gizmo-grid">
          <button type="button" class="rl-gizmo-btn" title="Top View" onClick={() => onCameraPreset('top')}>
            T
          </button>
          <button type="button" class="rl-gizmo-btn" title="Front View" onClick={() => onCameraPreset('front')}>
            F
          </button>
          <button type="button" class="rl-gizmo-btn" title="Hero 3/4 View" onClick={() => onCameraPreset('hero26')}>
            ¾
          </button>
          <button type="button" class="rl-gizmo-btn" title="Left View" onClick={() => onCameraPreset('left')}>
            L
          </button>
          <button type="button" class="rl-gizmo-btn rl-gizmo-center" title="Reset View [R]" onClick={() => onCameraPreset('reset')}>
            ●
          </button>
          <button type="button" class="rl-gizmo-btn" title="Right View" onClick={() => onCameraPreset('right')}>
            R
          </button>
          <button type="button" class="rl-gizmo-btn" title="Bottom View" onClick={() => onCameraPreset('bottom')}>
            B
          </button>
          <button type="button" class="rl-gizmo-btn" title="Back View" onClick={() => onCameraPreset('back')}>
            K
          </button>
          <button type="button" class="rl-gizmo-btn" title="Rear 3/4" onClick={() => onCameraPreset('rr34')}>
            ↗
          </button>
        </div>
      </div>
    </>
  );
}
