import { useState } from 'preact/hooks';
import { Bone, Pause, Play, Repeat, RotateCcw } from 'lucide-preact';
import type { AnimationStateSnapshot } from '../engine/AnimationRig.js';

interface AnimBarProps {
  anim: AnimationStateSnapshot;
  onSelectClip: (index: number) => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onSetSpeed: (speed: number) => void;
  onToggleLoop: () => void;
  onBindPose: () => void;
  onToggleSkeleton: () => void;
}

const SPEEDS = [0.25, 0.5, 1, 2];

export function AnimBar({
  anim,
  onSelectClip,
  onTogglePlay,
  onSeek,
  onSetSpeed,
  onToggleLoop,
  onBindPose,
  onToggleSkeleton,
}: AnimBarProps) {
  const [showBonesList, setShowBonesList] = useState(false);

  if (!anim.hasRigOrAnim) return null;

  const fps = 30;
  const curFrame = Math.round(anim.time * fps);
  const totalFrames = Math.max(1, Math.round(anim.duration * fps));
  const hasClips = anim.clips.length > 0;

  return (
    <>
      {showBonesList && anim.bones.length > 0 && (
        <div
          class="rl-glass-strong rl-scroll"
          style="position:absolute;right:8px;bottom:56px;width:240px;max-height:240px;overflow-y:auto;z-index:26;border-radius:var(--rl-r-md);padding:8px;"
        >
          <div class="rl-section-title">Skeleton Bones ({anim.bones.length})</div>
          {anim.bones.map((b, i) => (
            <div
              key={`${b.name}_${i}`}
              class="rl-mono"
              style={`padding:2px 0;padding-left:${Math.min(b.depth, 8) * 9}px;font-size:10px;color:var(--rl-text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`}
            >
              {b.depth > 0 ? '└ ' : ''}
              {b.name}
            </div>
          ))}
        </div>
      )}

      <div class="rl-anim-bar rl-glass" role="region" aria-label="Animation & Skeleton Player">
        {hasClips && (
          <>
            <button
              type="button"
              class="rl-btn icon-only primary"
              title={anim.playing ? 'Pause [Space]' : 'Play [Space]'}
              onClick={onTogglePlay}
            >
              {anim.playing ? <Pause size={13} /> : <Play size={13} />}
            </button>

            <select
              class="rl-select"
              aria-label="Animation Clip"
              value={anim.activeClipIndex}
              onChange={(e) => onSelectClip(Number((e.target as HTMLSelectElement).value))}
            >
              {anim.clips.map((c) => (
                <option key={c.index} value={c.index}>
                  {c.name} ({c.duration.toFixed(1)}s)
                </option>
              ))}
            </select>

            <div style="flex:1;min-width:90px;display:flex;align-items:center;gap:6px;">
              <input
                type="range"
                class="rl-range"
                aria-label="Timeline Scrubber"
                min="0"
                max={Math.max(0.01, anim.duration)}
                step="0.01"
                value={anim.time}
                style={{
                  '--control-value': String(anim.time),
                  '--attr-min': '0',
                  '--attr-max': String(Math.max(0.01, anim.duration)),
                } as Record<string, string>}
                onInput={(e) => onSeek(Number((e.target as HTMLInputElement).value))}
              />
              <span class="rl-mono" style="white-space:nowrap;color:var(--rl-text-2);">
                {anim.time.toFixed(2)}s · f{curFrame}/{totalFrames}
              </span>
            </div>

            <button
              type="button"
              class="rl-btn"
              title="Playback Speed"
              onClick={() => {
                const idx = SPEEDS.indexOf(anim.speed);
                onSetSpeed(SPEEDS[(idx + 1) % SPEEDS.length]);
              }}
            >
              {anim.speed}×
            </button>

            <button
              type="button"
              class={`rl-btn ${anim.loopMode === 'pingpong' ? 'active' : ''}`}
              title={`Loop Mode: ${anim.loopMode}`}
              onClick={onToggleLoop}
            >
              <Repeat size={12} />
              <span>{anim.loopMode === 'pingpong' ? 'PingPong' : 'Loop'}</span>
            </button>
          </>
        )}

        {anim.bones.length > 0 && (
          <>
            <button
              type="button"
              class={`rl-btn ${anim.bindPose ? 'active' : ''}`}
              title="Reset to Bind Pose / T-Pose"
              onClick={onBindPose}
            >
              <RotateCcw size={12} />
              <span>T-Pose</span>
            </button>
            <button
              type="button"
              class={`rl-btn ${anim.skeletonVisible ? 'active' : ''}`}
              title="Toggle Skeleton / Bones X-Ray Overlay"
              onClick={onToggleSkeleton}
            >
              <Bone size={12} />
              <span>{anim.bones.length}</span>
            </button>
            <button
              type="button"
              class={`rl-btn ${showBonesList ? 'active' : ''}`}
              title="Show Bone Hierarchy List"
              onClick={() => setShowBonesList(!showBonesList)}
            >
              Bones
            </button>
          </>
        )}
      </div>
    </>
  );
}
