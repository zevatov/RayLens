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

export function parsePrismConfigJson(raw: string, revision: number): PrismThemeProfile {
  try {
    const cfg = JSON.parse(raw) as Record<string, unknown>;
    const paletteRaw = String(cfg.palette ?? 'obsidian').toLowerCase() as PrismPalette;
    const palette: PrismPalette = VALID_PALETTES.has(paletteRaw) ? paletteRaw : 'obsidian';

    const overrideRaw = String(cfg.themeOverride ?? 'auto').toLowerCase();
    const mode: 'dark' | 'light' | 'auto' =
      overrideRaw === 'dark' || overrideRaw === 'light' ? overrideRaw : 'auto';

    const lpRaw = String(cfg.lightPreset ?? 'crystal').toLowerCase() as PrismLightPreset;
    const lightPreset: PrismLightPreset = VALID_LIGHT_PRESETS.has(lpRaw) ? lpRaw : 'crystal';

    const accentRaw = String(cfg.accentTone ?? 'follow').toLowerCase() as PrismAccentTone;
    const accentTone: PrismAccentTone = VALID_ACCENTS.has(accentRaw) ? accentRaw : 'follow';

    const cornerRaw = String(cfg.cornerStyle ?? 'balanced').toLowerCase() as PrismCornerStyle;
    const cornerStyle: PrismCornerStyle = VALID_CORNERS.has(cornerRaw) ? cornerRaw : 'balanced';

    const perfRaw = String(cfg.performanceMode ?? 'balanced').toLowerCase() as PrismPerfMode;
    const performanceMode: PrismPerfMode = VALID_PERF.has(perfRaw) ? perfRaw : 'balanced';

    const motionLevel = String(cfg.motionLevel ?? 'standard').toLowerCase();
    const reducedMotion = motionLevel === 'off' || motionLevel === 'reduced';
    const customCss = String(cfg.customCss ?? 'off').toLowerCase();
    const smokedGlass = palette !== 'host' || customCss === 'on';

    return {
      detected: true,
      source: 'prism_config',
      revision,
      mode,
      palette,
      lightPreset,
      accentTone,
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
