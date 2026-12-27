import { X } from 'lucide-preact';
import type { BackgroundMode, ChannelMode, LightPreset, RenderMode } from '@raylens/shared';
import type { ThemeUserOverride } from '../app/ThemeEngine.js';
import type { LightingSettings } from '../engine/LightingRig.js';
import type { DisplayState } from '../engine/ShaderModes.js';

interface DisplayDrawerProps {
  display: DisplayState;
  lighting: LightingSettings;
  helpers: { showGrid: boolean; showBounds: boolean; showScaleRef: boolean };
  prismDetected: boolean;
  themeOverride: ThemeUserOverride;
  onChangeThemeOverride: (mode: ThemeUserOverride) => void;
  onUpdateDisplay: (patch: Partial<DisplayState>) => void;
  onUpdateLighting: (patch: Partial<LightingSettings>) => void;
  onUpdateHelpers: (patch: { showGrid?: boolean; showBounds?: boolean; showScaleRef?: boolean }) => void;
  onClose: () => void;
}

const RENDER_MODES: Array<{ id: RenderMode; label: string }> = [
  { id: 'lit', label: 'Lit PBR' },
  { id: 'clay', label: 'Clay' },
  { id: 'matcap', label: 'Matcap' },
  { id: 'unlit', label: 'Unlit' },
  { id: 'uv_checker', label: 'UV Check' },
  { id: 'backface', label: 'Backface' },
  { id: 'xray', label: 'X-Ray' },
];

const CHANNELS: Array<{ id: ChannelMode; label: string }> = [
  { id: null, label: 'Lit' },
  { id: 'baseColor', label: 'BaseColor' },
  { id: 'normal', label: 'Normal' },
  { id: 'metallic', label: 'Metallic' },
  { id: 'roughness', label: 'Roughness' },
  { id: 'smoothness', label: 'Smoothness' },
  { id: 'ao', label: 'AO' },
  { id: 'emission', label: 'Emission' },
  { id: 'uv', label: 'UV' },
];

const LIGHT_PRESETS: Array<{ id: LightPreset; label: string }> = [
  { id: 'unity_urp', label: 'Unity URP' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'night', label: 'Night (Emit)' },
  { id: 'studio', label: 'Studio' },
  { id: 'overcast', label: 'Overcast' },
];

const BACKGROUNDS: Array<{ id: BackgroundMode; label: string }> = [
  { id: 'theme', label: 'Theme' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'sky', label: 'Sky' },
];

const THEME_MODES: Array<{ id: ThemeUserOverride; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'host', label: 'Antigravity' },
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'warm', label: 'Warm' },
  { id: 'crystal', label: 'Crystal' },
  { id: 'alabaster', label: 'Alabaster' },
];

function rangeStyle(val: number, min: number, max: number) {
  return {
    '--control-value': String(val),
    '--attr-min': String(min),
    '--attr-max': String(max),
  } as Record<string, string>;
}

export function DisplayDrawer({
  display,
  lighting,
  helpers,
  prismDetected,
  themeOverride,
  onChangeThemeOverride,
  onUpdateDisplay,
  onUpdateLighting,
  onUpdateHelpers,
  onClose,
}: DisplayDrawerProps) {
  return (
    <aside class="rl-drawer rl-glass-strong" aria-label="Display & Lighting Settings">
      <div class="rl-drawer-header">
        <span>Display &amp; Lighting</span>
        <button type="button" class="rl-btn icon-only" aria-label="Close" onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div class="rl-drawer-body rl-scroll">
        {/* Render Modes */}
        <div>
          <div class="rl-section-title">Surface Shading</div>
          <div class="rl-chip-grid">
            {RENDER_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                class={`rl-chip ${display.renderMode === m.id && !display.channel ? 'active' : ''}`}
                onClick={() => onUpdateDisplay({ renderMode: m.id, channel: null })}
              >
                {m.label}
              </button>
            ))}
          </div>

          {display.renderMode === 'clay' && (
            <label class="rl-row" style="margin-top:8px;cursor:pointer;">
              <span>Normal Map in Clay</span>
              <input
                type="checkbox"
                checked={display.normalMapInSolid}
                onChange={(e) => onUpdateDisplay({ normalMapInSolid: (e.target as HTMLInputElement).checked })}
              />
            </label>
          )}
        </div>

        {/* Wireframe */}
        <div>
          <div class="rl-section-title">Wireframe</div>
          <div class="rl-chip-grid">
            <button
              type="button"
              class={`rl-chip ${display.wireframe && !display.wireframeOnly ? 'active' : ''}`}
              onClick={() =>
                onUpdateDisplay({ wireframe: !display.wireframe, wireframeOnly: false })
              }
            >
              Overlay
            </button>
            <button
              type="button"
              class={`rl-chip ${display.wireframeOnly ? 'active' : ''}`}
              onClick={() =>
                onUpdateDisplay({
                  wireframeOnly: !display.wireframeOnly,
                  wireframe: !display.wireframeOnly ? true : display.wireframe,
                })
              }
            >
              Wireframe Only
            </button>
          </div>
          {(display.wireframe || display.wireframeOnly) && (
            <div class="rl-slider-row" style="margin-top:6px;">
              <div class="rl-slider-meta">
                <span>Wire Opacity</span>
                <span class="rl-mono">{Math.round(display.wireframeAlpha * 100)}%</span>
              </div>
              <input
                type="range"
                class="rl-range"
                min="0.05"
                max="1"
                step="0.05"
                value={display.wireframeAlpha}
                style={rangeStyle(display.wireframeAlpha, 0.05, 1)}
                onInput={(e) =>
                  onUpdateDisplay({ wireframeAlpha: Number((e.target as HTMLInputElement).value) })
                }
              />
            </div>
          )}
        </div>

        {/* Solo Channels */}
        <div>
          <div class="rl-section-title">Solo Channel (3D)</div>
          <div class="rl-chip-grid">
            {CHANNELS.map((c) => (
              <button
                key={String(c.id)}
                type="button"
                class={`rl-chip ${display.channel === c.id ? 'active' : ''}`}
                onClick={() => onUpdateDisplay({ channel: c.id })}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Unity URP Lighting Presets */}
        <div>
          <div class="rl-section-title">Lighting Preset</div>
          <div class="rl-chip-grid">
            {LIGHT_PRESETS.map((lp) => (
              <button
                key={lp.id}
                type="button"
                class={`rl-chip ${lighting.preset === lp.id ? 'active' : ''}`}
                onClick={() => onUpdateLighting({ preset: lp.id })}
              >
                {lp.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sun & Exposure Sliders */}
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div class="rl-slider-row">
            <div class="rl-slider-meta">
              <span>Sun Azimuth</span>
              <span class="rl-mono">{Math.round(lighting.sunAzimuth)}°</span>
            </div>
            <input
              type="range"
              class="rl-range"
              min="-180"
              max="180"
              step="1"
              value={lighting.sunAzimuth}
              style={rangeStyle(lighting.sunAzimuth, -180, 180)}
              onInput={(e) =>
                onUpdateLighting({ sunAzimuth: Number((e.target as HTMLInputElement).value) })
              }
            />
          </div>

          <div class="rl-slider-row">
            <div class="rl-slider-meta">
              <span>Sun Elevation</span>
              <span class="rl-mono">{Math.round(lighting.sunElevation)}°</span>
            </div>
            <input
              type="range"
              class="rl-range"
              min="-15"
              max="85"
              step="1"
              value={lighting.sunElevation}
              style={rangeStyle(lighting.sunElevation, -15, 85)}
              onInput={(e) =>
                onUpdateLighting({ sunElevation: Number((e.target as HTMLInputElement).value) })
              }
            />
          </div>

          <div class="rl-slider-row">
            <div class="rl-slider-meta">
              <span>Light Intensity</span>
              <span class="rl-mono">{lighting.intensity.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              class="rl-range"
              min="0.1"
              max="2.5"
              step="0.05"
              value={lighting.intensity}
              style={rangeStyle(lighting.intensity, 0.1, 2.5)}
              onInput={(e) =>
                onUpdateLighting({ intensity: Number((e.target as HTMLInputElement).value) })
              }
            />
          </div>

          <div class="rl-slider-row">
            <div class="rl-slider-meta">
              <span>Exposure</span>
              <span class="rl-mono">{lighting.exposure.toFixed(2)}</span>
            </div>
            <input
              type="range"
              class="rl-range"
              min="0.3"
              max="2.2"
              step="0.05"
              value={lighting.exposure}
              style={rangeStyle(lighting.exposure, 0.3, 2.2)}
              onInput={(e) =>
                onUpdateLighting({ exposure: Number((e.target as HTMLInputElement).value) })
              }
            />
          </div>

          <div class="rl-row">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input
                type="checkbox"
                checked={lighting.shadows}
                onChange={(e) => onUpdateLighting({ shadows: (e.target as HTMLInputElement).checked })}
              />
              <span>Shadows</span>
            </label>
            <div class="rl-chip-grid">
              <button
                type="button"
                class={`rl-chip ${lighting.toneMapping === 'aces' ? 'active' : ''}`}
                onClick={() => onUpdateLighting({ toneMapping: 'aces' })}
              >
                ACES
              </button>
              <button
                type="button"
                class={`rl-chip ${lighting.toneMapping === 'agx' ? 'active' : ''}`}
                onClick={() => onUpdateLighting({ toneMapping: 'agx' })}
              >
                AgX
              </button>
            </div>
          </div>
        </div>

        {/* Background */}
        <div>
          <div class="rl-section-title">
            Background {prismDetected ? '· Obsidian Prism Sync' : ''}
          </div>
          <div class="rl-chip-grid">
            {BACKGROUNDS.map((bg) => (
              <button
                key={bg.id}
                type="button"
                class={`rl-chip ${lighting.background === bg.id ? 'active' : ''}`}
                onClick={() => onUpdateLighting({ background: bg.id })}
              >
                {bg.label}
              </button>
            ))}
          </div>
        </div>

        {/* UI Theme / Obsidian Prism Sync */}
        <div>
          <div class="rl-section-title">
            UI Theme · {prismDetected ? 'Obsidian Prism Sync' : 'Native Antigravity'}
          </div>
          <div class="rl-chip-grid">
            {THEME_MODES.map((tm) => (
              <button
                key={tm.id}
                type="button"
                class={`rl-chip ${themeOverride === tm.id ? 'active' : ''}`}
                onClick={() => onChangeThemeOverride(tm.id)}
              >
                {tm.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scale & Scene Helpers */}
        <div>
          <div class="rl-section-title">Scene Guides</div>
          <div class="rl-chip-grid">
            <button
              type="button"
              class={`rl-chip ${helpers.showGrid ? 'active' : ''}`}
              onClick={() => onUpdateHelpers({ showGrid: !helpers.showGrid })}
            >
              Floor Grid
            </button>
            <button
              type="button"
              class={`rl-chip ${helpers.showBounds ? 'active' : ''}`}
              onClick={() => onUpdateHelpers({ showBounds: !helpers.showBounds })}
            >
              Bounds Box
            </button>
            <button
              type="button"
              class={`rl-chip ${helpers.showScaleRef ? 'active' : ''}`}
              onClick={() => onUpdateHelpers({ showScaleRef: !helpers.showScaleRef })}
            >
              1.70 m Scale
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
