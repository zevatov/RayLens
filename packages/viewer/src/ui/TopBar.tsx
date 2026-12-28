import {
  Box,
  CircleDot,
  Columns2,
  Crosshair,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  MapPin,
  PanelRightOpen,
  Radio,
  SlidersHorizontal,
  SquareDashedMousePointer,
} from 'lucide-preact';
import type { AssetManifest, PinMode, TextureQualityTier } from '@raylens/shared';

export type ActiveDrawer = null | 'refs' | 'display' | 'textures' | 'parts' | 'pins';

interface TopBarProps {
  manifest: AssetManifest | null;
  activePinMode: PinMode | null;
  activeDrawer: ActiveDrawer;
  openPinCount: number;
  lodIndex: number;
  textureTier: TextureQualityTier;
  followLive: boolean;
  refCount: number;
  isInline?: boolean;
  onOpenInSidePane?: () => void;
  onOpenFilePicker: () => void;
  onToggleFollowLive: () => void;
  onTogglePinMode: (mode: PinMode) => void;
  onToggleDrawer: (drawer: Exclude<ActiveDrawer, null>) => void;
  onSelectLod: (idx: number) => void;
  onChangeTextureTier: (tier: TextureQualityTier) => void;
}

export function TopBar({
  manifest,
  activePinMode,
  activeDrawer,
  openPinCount,
  lodIndex,
  textureTier,
  followLive,
  refCount,
  isInline,
  onOpenInSidePane,
  onOpenFilePicker,
  onToggleFollowLive,
  onTogglePinMode,
  onToggleDrawer,
  onSelectLod,
  onChangeTextureTier,
}: TopBarProps) {
  const modelTitle = manifest?.name || 'Calibration MK-II';
  const hasLods = (manifest?.lods?.length ?? 0) > 1;
  const has4kTex = (manifest?.textures ?? []).some(
    (t) => t.originalWidth > 2048 || t.originalHeight > 2048
  );

  return (
    <div class="rl-topbar rl-glass" role="toolbar" aria-label="RayLens Viewport Controls">
      <button
        type="button"
        class="rl-model-btn"
        title={manifest?.relPath || 'Open 3D model'}
        onClick={onOpenFilePicker}
      >
        <FolderOpen size={13} />
        <span class="rl-model-name">{modelTitle}</span>
      </button>

      <button
        type="button"
        class={`rl-btn rl-follow-btn ${followLive ? 'active live-on' : ''}`}
        title={
          followLive
            ? 'Live Follow ON: auto-switches & hot-reloads as AI builds/edits models (click to pause)'
            : 'Live Follow PAUSED: click to resume following live AI updates'
        }
        onClick={onToggleFollowLive}
      >
        <Radio size={12} />
        <span class="rl-btn-label">Live</span>
      </button>

      {isInline && onOpenInSidePane && (
        <button
          type="button"
          class="rl-btn rl-dock-btn"
          title="Open this 3D model directly in the right side pane beside the chat"
          onClick={onOpenInSidePane}
        >
          <PanelRightOpen size={12} />
          <span>Side Pane</span>
        </button>
      )}

      {hasLods && manifest && (
        <select
          class="rl-select"
          aria-label="LOD Variant"
          value={lodIndex}
          onChange={(e) => onSelectLod(Number((e.target as HTMLSelectElement).value))}
        >
          {manifest.lods.map((lod) => (
            <option key={lod.index} value={lod.index}>
              {lod.label}
            </option>
          ))}
        </select>
      )}

      {has4kTex && (
        <select
          class="rl-select"
          aria-label="Texture GPU Quality"
          title="3D preview texture tier (UV pixel math always uses full native resolution)"
          value={textureTier}
          onChange={(e) => onChangeTextureTier((e.target as HTMLSelectElement).value as TextureQualityTier)}
        >
          <option value="1k">1K Fast</option>
          <option value="2k">2K Auto</option>
          <option value="native">4K Full</option>
        </select>
      )}

      <span class="rl-sep" />

      {/* 4 Pin Modes: [1] Point, [2] 3D Sphere Brush, [3] Part Select, [4] Screen Area */}
      <div class="rl-group" role="group" aria-label="Pin Modes">
        <button
          type="button"
          class={`rl-btn icon-only ${activePinMode === 'point' ? 'active' : ''}`}
          title="Point Pin [1]"
          onClick={() => onTogglePinMode('point')}
        >
          <Crosshair size={14} />
        </button>
        <button
          type="button"
          class={`rl-btn icon-only ${activePinMode === 'sphere' ? 'active' : ''}`}
          title="3D Sphere Brush Region [2] (Scroll wheel adjusts radius)"
          onClick={() => onTogglePinMode('sphere')}
        >
          <CircleDot size={14} />
        </button>
        <button
          type="button"
          class={`rl-btn icon-only ${activePinMode === 'part' ? 'active' : ''}`}
          title="Part Select Pin [3]"
          onClick={() => onTogglePinMode('part')}
        >
          <Box size={14} />
        </button>
        <button
          type="button"
          class={`rl-btn icon-only ${activePinMode === 'area' ? 'active' : ''}`}
          title="Screen Area Box Pin [4]"
          onClick={() => onTogglePinMode('area')}
        >
          <SquareDashedMousePointer size={14} />
        </button>
      </div>

      <div class="rl-spacer" />

      {/* Inspector Drawers + 1-Click 2D Ref Split */}
      <div class="rl-group">
        {refCount > 0 && (
          <button
            type="button"
            class={`rl-btn ${activeDrawer === 'refs' ? 'active' : ''}`}
            title="2D Concept References Gallery & Zoom"
            onClick={() => onToggleDrawer('refs')}
          >
            <Columns2 size={13} />
            <span class="rl-btn-label">Ref</span>
            {refCount > 1 && <span class="rl-badge">{refCount}</span>}
          </button>
        )}
        <button
          type="button"
          class={`rl-btn ${activeDrawer === 'display' ? 'active' : ''}`}
          title="Display, Channels & Unity URP Lighting"
          onClick={() => onToggleDrawer('display')}
        >
          <SlidersHorizontal size={13} />
          <span class="rl-btn-label">Display</span>
        </button>
        <button
          type="button"
          class={`rl-btn ${activeDrawer === 'textures' ? 'active' : ''}`}
          title="PBR Texture & MaskMap Inspector + 2D Reference"
          onClick={() => onToggleDrawer('textures')}
        >
          <ImageIcon size={13} />
          <span class="rl-btn-label">Maps</span>
        </button>
        <button
          type="button"
          class={`rl-btn ${activeDrawer === 'parts' ? 'active' : ''}`}
          title="Sub-mesh Outliner & Explode"
          onClick={() => onToggleDrawer('parts')}
        >
          <Layers size={13} />
          <span class="rl-btn-label">Parts</span>
        </button>
        <button
          type="button"
          class={`rl-btn ${activeDrawer === 'pins' ? 'active' : ''}`}
          title="Review Pins & BEFORE | AFTER"
          onClick={() => onToggleDrawer('pins')}
        >
          <MapPin size={13} />
          <span class="rl-btn-label">Pins</span>
          {openPinCount > 0 && <span class="rl-badge">{openPinCount}</span>}
        </button>
      </div>
    </div>
  );
}
