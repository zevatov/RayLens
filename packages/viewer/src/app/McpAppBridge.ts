import { App } from '@modelcontextprotocol/ext-apps';
import type {
  AssetManifest,
  FileViewerToolOutput,
  ModelFormat,
  ModelSortOrder,
  OpenModelToolOutput,
  PinRecord,
  PollStateResponse,
  PrismThemeProfile,
  RecentModelEntry,
  ViewControlPayload,
  WorkspaceModelEntry,
} from '@raylens/shared';
import { z } from 'zod';
import { ThemeEngine } from './ThemeEngine.js';

export interface HostCapabilityFlags {
  connected: boolean;
  serverTools: boolean;
  canMessage: boolean;
  canUpdateContext: boolean;
  canOpenLinks: boolean;
  isInlineSurface: boolean;
}

type ToolResultHandler = (data: OpenModelToolOutput | null, raw: Record<string, unknown>) => void;
type FileViewerHandler = (data: FileViewerToolOutput) => void;
type ToolInputHandler = (args: Record<string, unknown>) => void;

const MAX_CONCURRENT_SERVER_CALLS = 3; // Antigravity enforces <= 4 in-flight calls

export class McpAppBridge {
  public readonly app: App;
  public readonly themeEngine: ThemeEngine;
  private capabilities: HostCapabilityFlags = {
    connected: false,
    serverTools: false,
    canMessage: false,
    canUpdateContext: false,
    canOpenLinks: false,
    isInlineSurface: false,
  };

  private inFlight = 0;
  private queue: Array<() => void> = [];
  private onToolResultCb?: ToolResultHandler;
  private onFileViewerCb?: FileViewerHandler;
  private onToolInputCb?: ToolInputHandler;
  private onCapabilitiesCb?: (caps: HostCapabilityFlags) => void;

  constructor(themeEngine: ThemeEngine) {
    this.themeEngine = themeEngine;
    this.app = new App({ name: 'RayLens', version: '0.3.1' }, {});
  }

  public getCapabilities(): HostCapabilityFlags {
    return { ...this.capabilities };
  }

  public setHandlers(handlers: {
    onToolResult?: ToolResultHandler;
    onFileViewer?: FileViewerHandler;
    onToolInput?: ToolInputHandler;
    onCapabilities?: (caps: HostCapabilityFlags) => void;
  }): void {
    this.onToolResultCb = handlers.onToolResult;
    this.onFileViewerCb = handlers.onFileViewer;
    this.onToolInputCb = handlers.onToolInput;
    this.onCapabilitiesCb = handlers.onCapabilities;
  }

  public applyInlineSurface(maxHeightHint?: number): void {
    const targetHeight = Math.min(520, Math.max(380, maxHeightHint ? Math.min(maxHeightHint, 520) : 480));
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.rlSurface = 'inline';
      document.documentElement.style.setProperty('--rl-inline-height', `${targetHeight}px`);
    }
    if (!this.capabilities.isInlineSurface) {
      this.capabilities = { ...this.capabilities, isInlineSurface: true };
      this.onCapabilitiesCb?.(this.capabilities);
    }
    if (this.capabilities.connected) {
      try {
        void this.app.sendSizeChanged({
          width: Math.max(320, Math.ceil(window.innerWidth || 720)),
          height: targetHeight,
        });
      } catch {
        // ignore if host ignores size-changed
      }
    }
  }

  public async connect(): Promise<HostCapabilityFlags> {
    // MANDATORY SEP-1865: register handlers BEFORE calling connect() so initial notifications are never missed
    this.app.ontoolinput = (params) => {
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      this.onToolInputCb?.(args);
    };

    this.app.ontoolresult = (result) => {
      const structured = (result?.structuredContent ?? null) as Record<string, unknown> | null;
      if (!structured) return;
      if (structured.theme) {
        this.themeEngine.applyPrismProfile(structured.theme as PrismThemeProfile);
      }
      if (structured.inline === true) {
        const ctx = this.app.getHostContext();
        const maxH = (ctx?.containerDimensions as { maxHeight?: number } | undefined)?.maxHeight;
        this.applyInlineSurface(typeof maxH === 'number' ? maxH : undefined);
      }
      if ('fileViewer' in structured && structured.fileViewer) {
        this.onFileViewerCb?.(structured as unknown as FileViewerToolOutput);
      } else if ('manifest' in structured || 'recentModels' in structured) {
        this.onToolResultCb?.(structured as unknown as OpenModelToolOutput, structured);
      } else {
        this.onToolResultCb?.(null, structured);
      }
    };

    this.app.onhostcontextchanged = (ctx) => {
      this.themeEngine.applyHostContext(ctx);
      const maxH = (ctx?.containerDimensions as { maxHeight?: number } | undefined)?.maxHeight;
      if (typeof maxH === 'number' && maxH > 0) {
        this.applyInlineSurface(maxH);
      }
    };

    // Detect if running inside a real MCP App host iframe (window.parent !== window)
    const inIframe = typeof window !== 'undefined' && window.parent !== window;
    if (!inIframe) {
      this.capabilities = {
        connected: false,
        serverTools: false,
        canMessage: false,
        canUpdateContext: false,
        canOpenLinks: false,
        isInlineSurface: false,
      };
      this.onCapabilitiesCb?.(this.capabilities);
      return this.capabilities;
    }

    try {
      await Promise.race([
        this.app.connect(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('MCP host connect timeout')), 4000)),
      ]);
      const ctx = this.app.getHostContext();
      this.themeEngine.applyHostContext(ctx);

      const maxH = (ctx?.containerDimensions as { maxHeight?: number } | undefined)?.maxHeight;
      const isInline = typeof maxH === 'number' && maxH > 0;
      const rawCaps = this.app.getHostCapabilities();
      this.capabilities = {
        connected: true,
        serverTools: Boolean(rawCaps?.serverTools ?? true),
        canMessage: Boolean(rawCaps?.message),
        canUpdateContext: Boolean(rawCaps?.updateModelContext),
        canOpenLinks: Boolean(rawCaps?.openLinks),
        isInlineSurface: isInline,
      };
      if (isInline) {
        this.applyInlineSurface(maxH);
      }
      this.onCapabilitiesCb?.(this.capabilities);

      // Sync Prism theme profile immediately on startup
      void this.fetchThemeSync().catch(() => {});
    } catch {
      this.capabilities = {
        connected: false,
        serverTools: false,
        canMessage: false,
        canUpdateContext: false,
        canOpenLinks: false,
        isInlineSurface: false,
      };
      this.onCapabilitiesCb?.(this.capabilities);
    }
    return this.capabilities;
  }

  /** Concurrency-limited wrapper around app.callServerTool (<= 3 in-flight for Antigravity safety) */
  public async callTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>
  ): Promise<T> {
    if (!this.capabilities.connected) {
      throw new Error(`MCP server not connected (tool: ${name})`);
    }
    await this.acquireSlot();
    try {
      const res = await this.app.callServerTool({ name, arguments: args });
      if (res.isError) {
        const msg =
          res.content?.find((c) => c.type === 'text')?.text || `Tool ${name} returned error`;
        throw new Error(msg);
      }
      return (res.structuredContent ?? {}) as T;
    } finally {
      this.releaseSlot();
    }
  }

  private acquireSlot(): Promise<void> {
    if (this.inFlight < MAX_CONCURRENT_SERVER_CALLS) {
      this.inFlight += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push(() => {
        this.inFlight += 1;
        resolve();
      });
    });
  }

  private releaseSlot(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    const next = this.queue.shift();
    if (next) next();
  }

  public async fetchThemeSync(): Promise<PrismThemeProfile | null> {
    const res = await this.callTool<{ theme?: PrismThemeProfile }>('app_get_theme_sync', {});
    if (res.theme) {
      this.themeEngine.applyPrismProfile(res.theme);
      return res.theme;
    }
    return null;
  }

  public async openModelFromUi(
    modelPath: string,
    options: {
      preserveCameraView?: boolean;
      loaderMode?: 'auto' | 'glb_cache' | 'direct_fbx';
      keepActiveSession?: boolean;
    } = {}
  ): Promise<OpenModelToolOutput> {
    try {
      return await this.callTool<OpenModelToolOutput>('app_open_model', {
        path: modelPath,
        preserveCameraView: options.preserveCameraView,
        loaderMode: options.loaderMode,
        keepActiveSession: options.keepActiveSession,
      });
    } catch {
      return this.callTool<OpenModelToolOutput>('open_model', {
        path: modelPath,
        preserveCameraView: options.preserveCameraView,
        loaderMode: options.loaderMode,
      });
    }
  }

  public async listWorkspaceFiles(
    options: string | { query?: string; sortBy?: ModelSortOrder; format?: ModelFormat; limit?: number } = {}
  ): Promise<{
    models: WorkspaceModelEntry[];
    projectRecentModels: RecentModelEntry[];
    allRecentModels: RecentModelEntry[];
    workspaceRoot: string;
    activeProjectRoot: string;
    activeModelPath: string;
  }> {
    const args = typeof options === 'string' ? { query: options } : options;
    return this.callTool('app_list_workspace_files', {
      query: args.query,
      sortBy: args.sortBy,
      format: args.format,
      limit: args.limit ?? 120,
    });
  }

  public async fetchAssetBytes(
    assetId: string,
    lodIndex: number,
    onProgress?: (loaded: number, total: number) => void,
    absPath?: string
  ): Promise<{ bytes: Uint8Array; format: AssetManifest['loadFormat'] }> {
    const CHUNK = 680 * 1024;
    const pathParam = absPath ? { absPath } : {};
    const first = await this.callTool<{
      chunkIndex: number;
      totalChunks: number;
      totalBytes: number;
      format: AssetManifest['loadFormat'];
      base64: string;
    }>('app_fetch_asset_chunk', { assetId, ...pathParam, lodIndex, chunkIndex: 0, chunkSize: CHUNK });

    const parts: Uint8Array[] = new Array(first.totalChunks);
    parts[0] = base64ToBytes(first.base64);
    let loadedBytes = parts[0].byteLength;
    onProgress?.(loadedBytes, first.totalBytes);

    if (first.totalChunks > 1) {
      // Fetch remaining chunks with <= 3 parallel slots (handled by callTool semaphore)
      const indices = Array.from({ length: first.totalChunks - 1 }, (_, i) => i + 1);
      await Promise.all(
        indices.map(async (idx) => {
          const ch = await this.callTool<{ base64: string }>('app_fetch_asset_chunk', {
            assetId,
            ...pathParam,
            lodIndex,
            chunkIndex: idx,
            chunkSize: CHUNK,
          });
          parts[idx] = base64ToBytes(ch.base64);
          loadedBytes += parts[idx].byteLength;
          onProgress?.(loadedBytes, first.totalBytes);
        })
      );
    }

    const totalLen = parts.reduce((acc, p) => acc + p.byteLength, 0);
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const p of parts) {
      out.set(p, offset);
      offset += p.byteLength;
    }
    return { bytes: out, format: first.format };
  }

  public async fetchTextureBlobUrl(
    assetId: string,
    textureId: string,
    options: { kind?: 'texture' | 'reference' | 'capture'; maxSize?: number; absPath?: string } = {}
  ): Promise<{
    blobUrl: string;
    mimeType: string;
    width: number;
    height: number;
    originalWidth: number;
    originalHeight: number;
    absPath: string;
  }> {
    const CHUNK = 680 * 1024;
    const pathParam = options.absPath ? { absPath: options.absPath } : {};
    const first = await this.callTool<{
      mimeType: string;
      width: number;
      height: number;
      originalWidth: number;
      originalHeight: number;
      absPath: string;
      chunkIndex: number;
      totalChunks: number;
      base64: string;
    }>('app_fetch_texture', {
      assetId,
      ...pathParam,
      textureId,
      kind: options.kind ?? 'texture',
      maxSize: options.maxSize ?? 2048,
      chunkIndex: 0,
      chunkSize: CHUNK,
    });

    const parts: Uint8Array[] = new Array(first.totalChunks);
    parts[0] = base64ToBytes(first.base64);

    if (first.totalChunks > 1) {
      const indices = Array.from({ length: first.totalChunks - 1 }, (_, i) => i + 1);
      await Promise.all(
        indices.map(async (idx) => {
          const ch = await this.callTool<{ base64: string }>('app_fetch_texture', {
            assetId,
            ...pathParam,
            textureId,
            kind: options.kind ?? 'texture',
            maxSize: options.maxSize ?? 2048,
            chunkIndex: idx,
            chunkSize: CHUNK,
          });
          parts[idx] = base64ToBytes(ch.base64);
        })
      );
    }

    const blobParts = parts.map((p) => p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer);
    const blob = new Blob(blobParts, { type: first.mimeType || 'image/png' });
    return {
      blobUrl: URL.createObjectURL(blob),
      mimeType: first.mimeType,
      width: first.width,
      height: first.height,
      originalWidth: first.originalWidth,
      originalHeight: first.originalHeight,
      absPath: first.absPath,
    };
  }

  public async pollState(params: {
    assetId?: string;
    lastAssetRev?: number;
    lastThemeRev?: number;
    lastCmdId?: number;
    lastPinsRev?: number;
    lastSessionSeq?: number;
    followLive?: boolean;
  }): Promise<PollStateResponse> {
    return this.callTool<PollStateResponse>('app_poll_state', params);
  }

  public async savePin(
    pin: Record<string, unknown>,
    beforePngBase64?: string,
    zoomPngBase64?: string
  ): Promise<{ pin: PinRecord; markdownPath: string; pinsRevision: number }> {
    return this.callTool('app_save_pin', { pin, beforePngBase64, zoomPngBase64 });
  }

  public async updatePin(
    pinId: string,
    patch: { delete?: boolean; status?: string; note?: string; resolutionNote?: string; tags?: string[] }
  ): Promise<{ pin?: PinRecord; deleted?: boolean; pinsRevision: number }> {
    return this.callTool('app_update_pin', { pinId, ...patch });
  }

  public async saveCapture(args: {
    requestId?: string;
    pinId?: string;
    kind: 'snapshot' | 'after';
    pngBase64: string;
  }): Promise<{ absPath: string; compareAbsPath?: string; pin?: PinRecord }> {
    return this.callTool('app_save_capture', args);
  }

  public async attachPinsContext(pins: PinRecord[], modelRelPath: string): Promise<boolean> {
    if (!this.capabilities.canUpdateContext) return false;
    const openPins = pins.filter((p) => p.status === 'open' || p.status === 'in_progress');
    if (openPins.length === 0) {
      await this.app.updateModelContext({ content: [] });
      return true;
    }
    const lines = [
      `RayLens 3D Review Context (${openPins.length} open pin(s) on ${modelRelPath}):`,
      ...openPins.map((p) => {
        const uv = p.uvHit?.hasBaseColorPixel
          ? ` | BaseColor px=(${p.uvHit.baseColorPixelTopLeft.x},${p.uvHit.baseColorPixelTopLeft.y})/${p.uvHit.baseColorSize.x}x${p.uvHit.baseColorSize.y} (~${Math.round(p.uvHit.texelsPerMeter)} px/m)`
          : '';
        const br = p.brush?.hasBrush ? ` | Sphere r=${p.brush.radiusMeters.toFixed(3)}m (~${p.brush.radiusPxEstimated}px)` : '';
        return `- ${p.id} [${p.mode}${p.tags.length ? ':' + p.tags.join(',') : ''}] part="${p.objectName}": ${p.note}${uv}${br}`;
      }),
      `Call raylens get_pins() for full JSON passports, exact texture paths, and .raylens/contact_sheet.png.`,
    ];
    await this.app.updateModelContext({
      content: [{ type: 'text', text: lines.join('\n') }],
    });
    return true;
  }

  public async sendPinsToAgent(pins: PinRecord[], modelRelPath: string): Promise<boolean> {
    if (!this.capabilities.canMessage) return false;
    const openPins = pins.filter((p) => p.status === 'open' || p.status === 'in_progress');
    if (openPins.length === 0) return false;
    const summary = openPins
      .map((p) => {
        const uv = p.uvHit?.hasBaseColorPixel
          ? ` (UV px ${p.uvHit.baseColorPixelTopLeft.x},${p.uvHit.baseColorPixelTopLeft.y} on ${p.uvHit.textures.baseColor || 'BaseColor'})`
          : '';
        const br = p.brush?.hasBrush ? ` [3D sphere r=${p.brush.radiusMeters.toFixed(3)}m]` : '';
        return `• ${p.id} [${p.mode}] ${p.objectName}: ${p.note}${uv}${br}`;
      })
      .join('\n');

    const msg =
      `Reviewing \`${modelRelPath}\` in RayLens — please fix these ${openPins.length} open pin(s), then call \`resolve_pin(..., status: "fixed", verify: true)\` so I can check BEFORE | AFTER:\n\n${summary}\n\n(Use \`get_pins({ status: "open" })\` for full UV/3D passports and \`.raylens/contact_sheet.png\`.)`;

    await this.app.sendMessage({
      role: 'user',
      content: [{ type: 'text', text: msg }],
    });
    return true;
  }

  /** Read opaque antigravity-file:// resource directly from the Antigravity host (custom `file` viewer entrypoint). */
  public async readHostFileResource(resourceUri: string): Promise<{ bytes: Uint8Array; mimeType: string }> {
    if (!this.capabilities.connected) {
      throw new Error('MCP host not connected');
    }
    const res = await this.app.readServerResource({ uri: resourceUri });
    const entry = res?.contents?.[0];
    if (!entry) {
      throw new Error(`Empty resource returned for ${resourceUri}`);
    }
    if ('blob' in entry && typeof entry.blob === 'string') {
      return {
        bytes: base64ToBytes(entry.blob),
        mimeType: entry.mimeType || 'application/octet-stream',
      };
    }
    if ('text' in entry && typeof entry.text === 'string') {
      return {
        bytes: new TextEncoder().encode(entry.text),
        mimeType: entry.mimeType || 'text/plain',
      };
    }
    throw new Error(`Unsupported resource payload for ${resourceUri}`);
  }

  /** Antigravity-only helper to open a 3D model or texture file in its own right side pane tab (gracefully ignored on other hosts) */
  public async openFileInHostAuxPane(absPath: string): Promise<boolean> {
    if (!this.capabilities.connected || !absPath) return false;
    try {
      const uri = `file://${encodeURI(absPath)}`;
      const customRequest = this.app.request.bind(this.app) as unknown as (
        req: { method: string; params?: Record<string, unknown> },
        schema: z.ZodType<{ isError?: boolean }>
      ) => Promise<{ isError?: boolean }>;
      const res = await customRequest(
        {
          method: 'com.google.antigravity/toggle-aux-pane',
          params: { tabType: 'fileView', uri },
        },
        z.object({ isError: z.boolean().optional() }).passthrough()
      );
      return !res.isError;
    } catch {
      return false;
    }
  }
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export type { ViewControlPayload };
