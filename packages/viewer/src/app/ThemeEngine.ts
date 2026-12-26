import {
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type { PrismThemeProfile } from '@raylens/shared';

type ThemeChangeListener = (state: EffectiveThemeState) => void;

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
}

/**
 * 3-Layer Clean-Room Theme Engine (100% MIT):
 * 1. Official SEP-1865 host context (`applyDocumentTheme` + `applyHostStyleVariables` + `onhostcontextchanged`).
 * 2. Optional `postMessage` theme listener (`theme-change` / `ag-prism-workbench-sync`).
 * 3. Server-synced read-only `PrismThemeProfile` from `~/.gemini/config/plugins/obsidian-prism/config.json`.
 */
export class ThemeEngine {
  private hostTheme: 'dark' | 'light' = 'dark';
  private prismProfile: PrismThemeProfile | null = null;
  private postMsgOverride: Partial<EffectiveThemeState> | null = null;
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

    // Layer 2A: Sidecar theme-change protocol
    if (data.type === 'theme-change' && data.payload && typeof data.payload === 'object') {
      const p = data.payload as {
        themeType?: string;
        theme?: string;
        cssVariables?: Record<string, string>;
      };
      if (p.cssVariables) {
        const root = document.documentElement;
        for (const [k, v] of Object.entries(p.cssVariables)) {
          if (k.startsWith('--') && typeof v === 'string') {
            root.style.setProperty(k, v);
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

    const theme: 'dark' | 'light' =
      pm?.theme ??
      (p?.detected && p.mode !== 'auto' ? p.mode : this.hostTheme);

    const palette = pm?.palette ?? (p?.detected ? p.palette : 'host');
    const lightPreset = pm?.lightPreset ?? (p?.detected ? p.lightPreset : 'crystal');
    const accentTone = pm?.accentTone ?? (p?.detected ? p.accentTone : 'follow');
    const cornerStyle = pm?.cornerStyle ?? (p?.detected ? p.cornerStyle : 'balanced');
    const smokedGlass = p?.detected ? p.smokedGlass : false;
    const performanceMode = p?.detected ? p.performanceMode : 'balanced';
    const reducedMotion = p?.detected ? p.reducedMotion : false;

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
    };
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

    for (const cb of this.listeners) {
      try {
        cb(state);
      } catch {
        // ignore listener errors
      }
    }
  }
}
