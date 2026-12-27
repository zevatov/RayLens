import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  PrismAccentTone,
  PrismCornerStyle,
  PrismLightPreset,
  PrismPalette,
  PrismPerfMode,
  PrismThemeProfile,
} from '@raylens/shared';

const VALID_PALETTES = new Set<PrismPalette>(['obsidian', 'warm', 'host']);
const VALID_LIGHT_PRESETS = new Set<PrismLightPreset>(['crystal', 'alabaster']);
const VALID_ACCENTS = new Set<PrismAccentTone>(['follow', 'cobalt', 'iris', 'amber', 'mono']);
const VALID_CORNERS = new Set<PrismCornerStyle>(['sharp', 'balanced', 'soft']);
const VALID_PERF = new Set<PrismPerfMode>(['quality', 'balanced', 'performance']);

export function getDefaultPrismConfigPath(): string {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', 'obsidian-prism', 'config.json');
}

export function createDefaultThemeProfile(revision = 0): PrismThemeProfile {
  return {
    detected: false,
    source: 'host_default',
    revision,
    mode: 'auto',
    palette: 'host',
    lightPreset: 'crystal',
    accentTone: 'follow',
    cornerStyle: 'balanced',
    smokedGlass: false,
    performanceMode: 'balanced',
    reducedMotion: false,
  };
}

/**
 * Forward- and backward-compatible Obsidian Prism config parser (clean-room MIT).
 * Unknown future palettes/accents gracefully fall back to 'host'/'follow' so live
 * Layer 1 (SEP-1865) + Layer 2 (theme-change CSS vars) style RayLens automatically.
 */
export function parsePrismConfigJson(raw: string, revision: number): PrismThemeProfile {
  try {
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    const rawPaletteStr = typeof cfg.palette === 'string' ? cfg.palette.trim().toLowerCase() : 'obsidian';
    // Backward alias ('claude' -> 'warm'); unknown future palettes fall back to 'host' (inherit live CSS vars!)
    const normalizedPalette = rawPaletteStr === 'claude' ? 'warm' : rawPaletteStr;
    const palette: PrismPalette = VALID_PALETTES.has(normalizedPalette as PrismPalette)
      ? (normalizedPalette as PrismPalette)
      : 'host';

    const overrideRaw = String(cfg.themeOverride ?? cfg.theme ?? 'auto').toLowerCase();
    const mode: 'dark' | 'light' | 'auto' =
      overrideRaw === 'dark' || overrideRaw === 'light' ? overrideRaw : 'auto';

    const lpRaw = String(cfg.lightPreset ?? 'crystal').toLowerCase();
    const lightPreset: PrismLightPreset = VALID_LIGHT_PRESETS.has(lpRaw as PrismLightPreset)
      ? (lpRaw as PrismLightPreset)
      : 'crystal';

    const rawAccentStr = typeof cfg.accentTone === 'string'
      ? cfg.accentTone.trim().toLowerCase()
      : typeof cfg.accent === 'string'
        ? cfg.accent.trim().toLowerCase()
        : 'follow';
    const accentTone: PrismAccentTone = VALID_ACCENTS.has(rawAccentStr as PrismAccentTone)
      ? (rawAccentStr as PrismAccentTone)
      : 'follow';

    const cornerRaw = String(cfg.cornerStyle ?? cfg.corners ?? 'balanced').toLowerCase();
    const cornerStyle: PrismCornerStyle = VALID_CORNERS.has(cornerRaw as PrismCornerStyle)
      ? (cornerRaw as PrismCornerStyle)
      : 'balanced';

    const perfRaw = String(cfg.performanceMode ?? 'balanced').toLowerCase();
    const performanceMode: PrismPerfMode = VALID_PERF.has(perfRaw as PrismPerfMode)
      ? (perfRaw as PrismPerfMode)
      : 'balanced';

    const motionLevel = String(cfg.motionLevel ?? 'standard').toLowerCase();
    const reducedMotion = motionLevel === 'off' || motionLevel === 'reduced';
    const smokedGlass = palette !== 'host';
    const themeId = typeof cfg.themeId === 'string' ? cfg.themeId : undefined;

    return {
      detected: true,
      source: 'prism_config',
      revision,
      mode,
      palette,
      rawPalette: rawPaletteStr,
      lightPreset,
      accentTone,
      rawAccentTone: rawAccentStr,
      themeId,
      cornerStyle,
      smokedGlass,
      performanceMode,
      reducedMotion,
    };
  } catch {
    return createDefaultThemeProfile(revision);
  }
}

export class PrismThemeSync {
  private readonly configPath: string;
  private profile: PrismThemeProfile;
  private revision = 1;
  private lastRaw = '';
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(configPath = getDefaultPrismConfigPath()) {
    this.configPath = configPath;
    this.profile = createDefaultThemeProfile(this.revision);
    this.reload();
    this.startWatching();
  }

  public getProfile(): PrismThemeProfile {
    return { ...this.profile };
  }

  public getRevision(): number {
    return this.revision;
  }

  public reload(): boolean {
    try {
      if (!fs.existsSync(this.configPath)) {
        if (this.profile.detected) {
          this.revision += 1;
          this.lastRaw = '';
          this.profile = createDefaultThemeProfile(this.revision);
          return true;
        }
        return false;
      }
      const raw = fs.readFileSync(this.configPath, 'utf8');
      if (raw === this.lastRaw) return false;
      this.lastRaw = raw;
      this.revision += 1;
      this.profile = parsePrismConfigJson(raw, this.revision);
      return true;
    } catch {
      return false;
    }
  }

  private startWatching(): void {
    try {
      const dir = path.dirname(this.configPath);
      const base = path.basename(this.configPath);
      if (!fs.existsSync(dir)) return;
      this.watcher = fs.watch(dir, (_event, filename) => {
        if (filename && filename !== base) return;
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.reload();
        }, 120);
      });
      this.watcher.on('error', () => {
        // Silently ignore watcher errors; read-only optional integration
      });
    } catch {
      // Optional integration
    }
  }

  public dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // ignore
      }
      this.watcher = null;
    }
  }
}
