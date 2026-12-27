import {
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type { PrismThemeProfile } from '@raylens/shared';

type ThemeChangeListener = (state: EffectiveThemeState) => void;

export type ThemeUserOverride = 'auto' | 'host' | 'obsidian' | 'warm' | 'crystal' | 'alabaster';

export interface EffectiveThemeState {
  theme: 'dark' | 'light';
  palette: 'obsidian' | 'warm' | 'host';
  lightPreset: 'crystal' | 'alabaster';
  accentTone: 'follow' | 'cobalt' | 'iris' | 'amber' | 'mono';
  cornerStyle: 'sharp' | 'balanced' | 'soft';
  smokedGlass: boolean;
  performanceMode: 'quality' | 'balanced' | 'performance';
  reducedMotion: boolean;
  prismDetected: boolean;
  userOverride: ThemeUserOverride;
}

/**
 * 3-Layer Forward-Compatible Clean-Room Theme Engine (100% MIT):
 * 1. Official SEP-1865 host context (`applyDocumentTheme` + `applyHostStyleVariables` + `onhostcontextchanged`).
 * 2. Optional `postMessage` theme listener (`theme-change` / `ag-prism-workbench-sync`) with live CSS variable bridging
 *    so future Obsidian Prism versions with new palettes/accents automatically style RayLens dynamically.
 * 3. Server-synced read-only `PrismThemeProfile` from `~/.gemini/config/plugins/obsidian-prism/config.json`.
 *    When Obsidian Prism is absent (or user selects Host Native), RayLens renders 100% pure native Antigravity styling.
 */
export class ThemeEngine {
  private hostTheme: 'dark' | 'light' = 'dark';
  private prismProfile: PrismThemeProfile | null = null;
  private postMsgOverride: Partial<EffectiveThemeState> | null = null;
  private livePrismCssVars: Record<string, string> = {};
  private userOverride: ThemeUserOverride = 'auto';
  private listeners = new Set<ThemeChangeListener>();
  private messageHandler: (ev: MessageEvent) => void;

  constructor() {
    if (typeof window !== 'undefined' && window.matchMedia) {
      this.hostTheme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    }
    this.messageHandler = (ev: MessageEvent) => this.handleWindowMessage(ev);
    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.messageHandler);
    }
    this.apply();
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.messageHandler);
    }
    this.listeners.clear();
  }

  public onChange(cb: ThemeChangeListener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  public setUserOverride(mode: ThemeUserOverride): void {
    this.userOverride = mode;
    this.apply();
  }

  public getUserOverride(): ThemeUserOverride {
    return this.userOverride;
  }

  public applyHostContext(ctx: McpUiHostContext | undefined | null): void {
    if (!ctx) return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      this.hostTheme = ctx.theme;
      applyDocumentTheme(ctx.theme);
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    this.apply();
  }

  public applyPrismProfile(profile: PrismThemeProfile | null | undefined): void {
    if (!profile) return;
    this.prismProfile = profile;
    this.apply();
  }

  private handleWindowMessage(ev: MessageEvent): void {
    const data = ev.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;

    // Layer 2A: Sidecar theme-change protocol (forward-compatible live CSS vars from Obsidian Prism)
    if (data.type === 'theme-change' && data.payload && typeof data.payload === 'object') {
      const p = data.payload as {
        themeType?: string;
        theme?: string;
        cssVariables?: Record<string, string>;
      };
      if (p.cssVariables) {
        this.livePrismCssVars = {};
        const root = document.documentElement;
        for (const [k, v] of Object.entries(p.cssVariables)) {
          if (k.startsWith('--') && typeof v === 'string' && v.trim()) {
            this.livePrismCssVars[k] = v.trim();
            root.style.setProperty(k, v.trim());
          }
        }
      }
      if (p.themeType === 'dark' || p.themeType === 'light') {
        this.postMsgOverride = {
          ...(this.postMsgOverride ?? {}),
          theme: p.themeType,
          prismDetected: true,
        };
        this.apply();
      }
      return;
    }

    // Layer 2B: Workbench sync protocol
    if (data.type === 'ag-prism-workbench-sync') {
      const next: Partial<EffectiveThemeState> = { prismDetected: true };
      if (data.theme === 'dark' || data.theme === 'light') next.theme = data.theme;
      if (data.palette === 'obsidian' || data.palette === 'warm' || data.palette === 'host') {
        next.palette = data.palette;
      } else if (typeof data.palette === 'string') {
        // Unknown future palette -> gracefully inherit live host/Prism CSS vars
        next.palette = 'host';
      }
      if (data.lightPreset === 'crystal' || data.lightPreset === 'alabaster') {
        next.lightPreset = data.lightPreset;
      }
      if (
        data.accent === 'follow' ||
        data.accent === 'cobalt' ||
        data.accent === 'iris' ||
        data.accent === 'amber' ||
        data.accent === 'mono'
      ) {
        next.accentTone = data.accent;
      } else if (typeof data.accent === 'string') {
        next.accentTone = 'follow';
      }
      if (data.corners === 'sharp' || data.corners === 'balanced' || data.corners === 'soft') {
        next.cornerStyle = data.corners;
      }
      this.postMsgOverride = { ...(this.postMsgOverride ?? {}), ...next };
      this.apply();
    }
  }

  public getEffectiveState(): EffectiveThemeState {
    const p = this.prismProfile;
    const pm = this.postMsgOverride;
    const prismDetected = Boolean(p?.detected || pm?.prismDetected);

    let theme: 'dark' | 'light' =
      pm?.theme ?? (p?.detected && p.mode !== 'auto' ? p.mode : this.hostTheme);
    let palette: 'obsidian' | 'warm' | 'host' = pm?.palette ?? (p?.detected ? p.palette : 'host');
    let lightPreset: 'crystal' | 'alabaster' = pm?.lightPreset ?? (p?.detected ? p.lightPreset : 'crystal');
    let accentTone: EffectiveThemeState['accentTone'] =
      pm?.accentTone ?? (p?.detected ? p.accentTone : 'follow');
    const cornerStyle = pm?.cornerStyle ?? (p?.detected ? p.cornerStyle : 'balanced');
    let smokedGlass = p?.detected ? p.smokedGlass : false;
    const performanceMode = p?.detected ? p.performanceMode : 'balanced';
    const reducedMotion = p?.detected ? p.reducedMotion : false;

    // Explicit user override from DisplayDrawer (allows pinning pure native Antigravity or any preset)
    if (this.userOverride === 'host') {
      theme = this.hostTheme;
      palette = 'host';
      accentTone = 'follow';
      smokedGlass = false;
    } else if (this.userOverride === 'obsidian') {
      theme = 'dark';
      palette = 'obsidian';
      smokedGlass = true;
    } else if (this.userOverride === 'warm') {
      theme = 'dark';
      palette = 'warm';
      smokedGlass = true;
    } else if (this.userOverride === 'crystal') {
      theme = 'light';
      palette = 'obsidian';
      lightPreset = 'crystal';
      smokedGlass = true;
    } else if (this.userOverride === 'alabaster') {
      theme = 'light';
      palette = 'warm';
      lightPreset = 'alabaster';
      smokedGlass = true;
    }

    return {
      theme,
      palette,
      lightPreset,
      accentTone,
      cornerStyle,
      smokedGlass,
      performanceMode,
      reducedMotion,
      prismDetected,
      userOverride: this.userOverride,
    };
  }

  private applyLivePrismBridgedVars(root: HTMLElement, state: EffectiveThemeState): void {
    const useLivePrism =
      this.userOverride !== 'host' &&
      state.prismDetected &&
      Object.keys(this.livePrismCssVars).length > 0;

    if (!useLivePrism) {
      root.removeAttribute('data-prism-live');
      root.style.removeProperty('--rl-prism-live-accent');
      root.style.removeProperty('--rl-prism-live-bg');
      root.style.removeProperty('--rl-prism-live-surface');
      return;
    }

    root.setAttribute('data-prism-live', '1');
    const liveAccent = this.livePrismCssVars['--accent'] || this.livePrismCssVars['--primary'];
    const liveBg = this.livePrismCssVars['--bg'] || this.livePrismCssVars['--background'];
    const liveSurface = this.livePrismCssVars['--surface'] || this.livePrismCssVars['--card'];

    if (liveAccent) root.style.setProperty('--rl-prism-live-accent', liveAccent);
    else root.style.removeProperty('--rl-prism-live-accent');

    if (liveBg) root.style.setProperty('--rl-prism-live-bg', liveBg);
    else root.style.removeProperty('--rl-prism-live-bg');

    if (liveSurface) root.style.setProperty('--rl-prism-live-surface', liveSurface);
    else root.style.removeProperty('--rl-prism-live-surface');
  }

  private apply(): void {
    const state = this.getEffectiveState();
    const root = document.documentElement;
    root.setAttribute('data-theme', state.theme);
    root.setAttribute('data-palette', state.palette);
    root.setAttribute('data-light-preset', state.lightPreset);
    root.setAttribute('data-accent', state.accentTone);
    root.setAttribute('data-corners', state.cornerStyle);
    root.setAttribute('data-glass', state.smokedGlass ? 'on' : 'off');
    root.setAttribute('data-perf', state.performanceMode);
    root.setAttribute('data-motion', state.reducedMotion ? 'reduced' : 'standard');
    root.style.colorScheme = state.theme;

    this.applyLivePrismBridgedVars(root, state);

    for (const cb of this.listeners) {
      try {
        cb(state);
      } catch {
        // ignore listener errors
      }
    }
  }
}
