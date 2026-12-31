import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type {
  CameraPresetName,
  ChannelMode,
  LightPreset,
  LoaderStrategy,
  ModelFormat,
  ModelSortOrder,
  PinMode,
  PinRecord,
  PinStatus,
  PinTag,
  RenderMode,
  ViewControlPayload,
} from '@raylens/shared';
import { createEmptyUvHit } from '@raylens/shared';
import { z } from 'zod';
import { RayLensServerState } from './state.js';

export const VIEWER_RESOURCE_URI = 'ui://raylens/viewer.html';
export const MCP_APP_MIME_TYPE = 'text/html;profile=mcp-app';

const PANE_META = {
  ui: { resourceUri: VIEWER_RESOURCE_URI },
  'ui/resourceUri': VIEWER_RESOURCE_URI,
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'RayLens 3D', tabKey: 'resourceUri' },
      { type: 'global', title: 'RayLens' },
    ],
  },
};

const SHARED_AUX_PANE_META = {
  ui: { resourceUri: VIEWER_RESOURCE_URI },
  'ui/resourceUri': VIEWER_RESOURCE_URI,
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'RayLens 3D', tabKey: 'resourceUri' },
    ],
  },
};

const INLINE_META = {
  ui: { resourceUri: VIEWER_RESOURCE_URI },
  'ui/resourceUri': VIEWER_RESOURCE_URI,
};

const FILE_VIEWER_META = {
  ui: { resourceUri: VIEWER_RESOURCE_URI, visibility: ['app'] },
  'ui/resourceUri': VIEWER_RESOURCE_URI,
  'com.google.antigravity/ui': {
    entrypoints: [
      {
        type: 'file',
        title: 'RayLens 3D',
        extensions: ['.glb', '.gltf', '.fbx', '.obj', '.stl'],
      },
    ],
  },
};

const APP_ONLY_META = {
  ui: { visibility: ['app'] },
};

const vec3Schema = z.object({ x: z.number(), y: z.number(), z: z.number() });
const vec2Schema = z.object({ x: z.number(), y: z.number() });
const int2Schema = z.object({ x: z.number(), y: z.number() });

function resolveViewerHtmlPath(customPath?: string): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    customPath,
    process.env.RAYLENS_VIEWER_HTML,
    path.resolve(here, '../viewer/index.html'),        // Installed plugin layout: dist/server -> dist/viewer/index.html
    path.resolve(here, '../../viewer/dist/index.html'), // Monorepo layout: packages/server/dist -> packages/viewer/dist/index.html
    path.resolve(here, '../../../packages/viewer/dist/index.html'),
  ].filter((p): p is string => Boolean(p));

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function readViewerHtml(customPath?: string): string {
  const htmlPath = resolveViewerHtmlPath(customPath);
  if (htmlPath) {
    return fs.readFileSync(htmlPath, 'utf8');
  }
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>RayLens 3D</title></head>
<body style="background:#0e0e11;color:#f2f2f5;font-family:system-ui,sans-serif;padding:20px;">
  <h3>RayLens Viewer bundle not built yet</h3>
  <p>Run <code>npm run build</code> in the RayLens repository to generate <code>viewer/dist/index.html</code>.</p>
</body>
</html>`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface CreateRayLensServerOptions {
  dataDir?: string;
  workspaceRoot?: string;
  viewerHtmlPath?: string;
  prismConfigPath?: string;
}

export function createRayLensServer(options: CreateRayLensServerOptions = {}): {
  server: McpServer;
  state: RayLensServerState;
} {
  const state = new RayLensServerState({
    dataDir: options.dataDir,
    workspaceRoot: options.workspaceRoot,
    prismConfigPath: options.prismConfigPath,
  });

  const server = new McpServer(
    { name: 'raylens', version: '0.3.1' },
    {
      capabilities: {
        resources: {},
        tools: {},
      },
    }
  );

  // ── UI Resource (ui://raylens/viewer.html) ──────────────────────────────
  server.registerResource(
    'RayLens 3D Viewer',
    VIEWER_RESOURCE_URI,
    {
      description: 'Interactive single-file Three.js 3D WebGL viewer & visual pinning MCP App.',
      mimeType: MCP_APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
    async () => ({
      contents: [
        {
          uri: VIEWER_RESOURCE_URI,
          mimeType: MCP_APP_MIME_TYPE,
          text: readViewerHtml(options.viewerHtmlPath),
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    })
  );

  // ════════════════════════════════════════════════════════════════════════
  // A. 6 MODEL-VISIBLE TOOLS (compact context, <= 32 KB JSON)
  // ════════════════════════════════════════════════════════════════════════

  // 1. open_model (aux_pane + global entrypoint — supports both existing models AND pre-mesh live sessions!)
  server.registerTool(
    'open_model',
    {
      title: 'RayLens 3D',
      description:
        'Open a 3D model (.glb, .gltf, .fbx, .obj, .stl) OR start a pre-mesh live modeling session in the RayLens 3D side pane (auto-opens beside chat!). Supports planned output paths that do not exist yet on disk (shows the 2D reference & live stage progress, watches watchDir/target path, and auto-mounts the mesh the instant it is exported). Auto-resolves Unity .mat/.meta GUIDs, mirrored Textures/ trees, embedded material slots, 2D concepts, LODs, animations, and review pins. Call with {} to reopen the active live session without losing references.',
      inputSchema: {
        path: z
          .string()
          .optional()
          .describe('Path to 3D file (.glb/.gltf/.fbx/.obj/.stl). May be a planned target path that does not exist yet for pre-mesh live builds.'),
        preserveCameraView: z.boolean().optional().describe('Keep current camera pose when reloading the same model (default: true on same file).'),
        referenceImage: z.string().optional().describe('Path to a 2D concept/reference image to display automatically in Split 1:1 alongside the 3D model.'),
        texturesDir: z.string().optional().describe('Optional folder containing external PBR textures or Unity .mat files for this model.'),
        watchDir: z.string().optional().describe('Optional staging folder to watch for newly exported stage meshes during a live build.'),
        stageLabel: z.string().optional().describe('Optional live stage label shown in the viewport during iterative edits (e.g. "Stage 1/4 · Blocking tower shell").'),
        autoShowReference: z.boolean().optional().describe('Automatically open the 2D reference split pane when a reference image is present (default: true when referenceImage is passed).'),
        renderMode: z.enum(['lit', 'clay', 'matcap', 'unlit', 'uv_checker', 'backface', 'xray']).optional(),
        lightPreset: z.enum(['unity_urp', 'sunset', 'night', 'studio', 'overcast']).optional(),
        focusPinId: z.string().optional().describe('Optional pin ID (e.g. pin_001) to fly the camera to immediately.'),
        loaderMode: z.enum(['auto', 'glb_cache', 'direct_fbx']).optional().describe('FBX loading strategy (default: auto).'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: PANE_META,
    },
    async (args) => {
      const initialView: ViewControlPayload | undefined =
        args.renderMode || args.lightPreset || args.focusPinId
          ? {
              renderMode: args.renderMode as RenderMode | undefined,
              lightPreset: args.lightPreset as LightPreset | undefined,
              focusPinId: args.focusPinId,
            }
          : undefined;

      const output = await state.openModel({
        path: args.path,
        preserveCameraView: args.preserveCameraView,
        referenceImage: args.referenceImage,
        texturesDir: args.texturesDir,
        watchDir: args.watchDir,
        stageLabel: args.stageLabel,
        autoShowReference: args.autoShowReference,
        loaderMode: args.loaderMode as LoaderStrategy | undefined,
        initialView,
        openedBy: 'agent',
      });

      if (!output.manifest) {
        const text = `RayLens 3D ready (workspace: ${output.workspaceRoot}). Found ${output.recentModels.length} 3D model(s). Select a model in the RayLens panel or pass path to open_model.`;
        return {
          content: [{ type: 'text', text }],
          structuredContent: output as unknown as Record<string, unknown>,
        };
      }

      const m = output.manifest;
      if (m.pending) {
        const summaryLines = [
          `Started live RayLens 3D staging session for **${m.name}** (\`${m.relPath}\`, waiting for first export).`,
          `- Watching: \`${m.watchDir || path.dirname(m.absPath)}\` + \`.raylens/live_stage.json\``,
          `- 2D Reference(s): ${m.references.length}${m.references.length > 0 ? ` (${m.references[0].name})` : ''}`,
          `- Live Stage: ${args.stageLabel || 'Waiting for first blocking export…'}`,
        ];
        return {
          content: [{ type: 'text', text: summaryLines.join('\n') }],
          structuredContent: output as unknown as Record<string, unknown>,
        };
      }

      const boundsStr = m.stats.boundsMeters
        ? `${m.stats.boundsMeters[0]}×${m.stats.boundsMeters[1]}×${m.stats.boundsMeters[2]}m`
        : 'computed on load';
      const summaryLines = [
        `Opened **${m.name}** (\`${m.relPath}\`, ${formatBytes(m.byteSize)}${m.convertedFromFbx ? ` → cached GLB ${formatBytes(m.loadByteSize)}` : ''}) in RayLens 3D.`,
        `- Geometry: ${m.stats.triangles.toLocaleString()} tris, ${m.stats.vertices.toLocaleString()} verts, ${m.stats.meshes} mesh(es), bounds ${boundsStr}`,
        `- Materials/Textures: ${m.materials.length} material binding(s), ${m.textures.length} texture map(s), ${m.references.length} 2D ref(s), ${m.lods.length} LOD(s)`,
        `- Rig/Anim: ${m.stats.bones} bone(s), ${m.stats.animations.length} clip(s)${m.stats.animations.length > 0 ? ` (${m.stats.animations.slice(0, 6).join(', ')})` : ''}`,
        `- Review Pins: ${m.openPinCount} open / ${m.totalPinCount} total`,
      ];

      return {
        content: [{ type: 'text', text: summaryLines.join('\n') }],
        structuredContent: output as unknown as Record<string, unknown>,
      };
    }
  );

  // 2. list_models
  server.registerTool(
    'list_models',
    {
      title: 'RayLens: List 3D Models',
      description: 'Search and list 3D model files (.glb, .gltf, .fbx, .obj, .stl) in a workspace or directory with sizes, texture/LOD/ref presence, and open pin counts.',
      inputSchema: {
        directory: z.string().optional().describe('Directory to scan (defaults to active project or workspace root).'),
        query: z.string().optional().describe('Optional case-insensitive filename/path filter.'),
        limit: z.number().int().min(1).max(200).optional().describe('Maximum models returned (default: 50).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const models = state.listWorkspaceModels({
        directory: args.directory,
        query: args.query,
        limit: args.limit ?? 50,
      });
      const payload = {
        count: models.length,
        models: models.map((m) => ({
          relPath: m.relPath,
          absPath: m.absPath,
          format: m.format,
          size: formatBytes(m.byteSize),
          hasTextures: m.hasTextures,
          hasRefs: m.hasRefs,
          openPinCount: m.openPinCount,
        })),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  // 3. get_pins
  server.registerTool(
    'get_pins',
    {
      title: 'RayLens: Get Visual Review Pins',
      description:
        'List RayLens visual review pins (defaults to status="open", returning ONLY open + in_progress TODO pins so AI agents never re-fix already-fixed pins) or fetch the full AI passport JSON for a single pinId (including exact BaseColor Top-Left PIL pixel, texelsPerMeter, 3D sphere brush radius, part name, and camera pose).',
      inputSchema: {
        pinId: z.string().optional().describe('Specific pin ID (e.g. pin_001) to fetch detailed passport.'),
        status: z
          .enum(['open', 'in_progress', 'fixed', 'approved', 'wontfix', 'all'])
          .optional()
          .describe('Status filter (default: open = open + in_progress TODO only).'),
        modelPath: z.string().optional().describe('Optional model path or filename filter.'),
        compact: z.boolean().optional().describe('Compact passport mode (default: true).'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const store = state.getActivePinStore(args.modelPath);
      if (args.pinId) {
        const pin = store.getPin(args.pinId);
        if (!pin) {
          return {
            content: [{ type: 'text', text: JSON.stringify({ error: 'pin_not_found', pinId: args.pinId }) }],
            isError: true,
          };
        }
        const data = args.compact === false ? pin : store.toCompactPin(pin);
        return {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
          structuredContent: data as unknown as Record<string, unknown>,
        };
      }

      const res = store.listPins({
        status: args.status ?? 'open',
        modelPath: args.modelPath,
      });
      const payload = {
        total: res.collection.pins.length,
        openCount: res.openCount,
        fixedCount: res.fixedCount,
        statusFilter: args.status ?? 'open',
        matched: res.matched.length,
        markdownPath: store.getPinsMarkdownPath(),
        contactSheetPath: fs.existsSync(store.getContactSheetPath()) ? store.getContactSheetPath() : '',
        sessions: res.sessions,
        pins: res.matched.map((p) => store.toCompactPin(p)),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  // 4. control_view
  server.registerTool(
    'control_view',
    {
      title: 'RayLens: Control Viewport',
      description:
        'Programmatically steer the open RayLens 3D viewport: switch camera preset/pose, focus a pin, change renderMode/channel/wireframe, lightPreset/sun angles, explode factor (0..1), isolate part, or scrub animation clips and skeleton overlay.',
      inputSchema: {
        cameraPreset: z
          .enum(['front', 'fr34', 'right', 'rr34', 'back', 'rl34', 'left', 'fl34', 'top', 'bottom', 'hero26', 'reset'])
          .optional(),
        camera: z
          .object({
            position: vec3Schema,
            target: vec3Schema,
            fov: z.number().optional(),
          })
          .optional(),
        focusPinId: z.string().optional(),
        renderMode: z.enum(['lit', 'clay', 'matcap', 'unlit', 'uv_checker', 'backface', 'xray']).optional(),
        channel: z
          .enum(['baseColor', 'normal', 'metallic', 'roughness', 'smoothness', 'ao', 'emission', 'uv'])
          .nullable()
          .optional(),
        normalMapInSolid: z.boolean().optional(),
        wireframe: z.boolean().optional(),
        wireframeOnly: z.boolean().optional(),
        wireframeAlpha: z.number().min(0.05).max(1).optional(),
        lightPreset: z.enum(['unity_urp', 'sunset', 'night', 'studio', 'overcast']).optional(),
        sunAzimuth: z.number().optional(),
        sunElevation: z.number().optional(),
        lightIntensity: z.number().optional(),
        exposure: z.number().optional(),
        shadows: z.boolean().optional(),
        background: z.enum(['theme', 'dark', 'light', 'sky']).optional(),
        explode: z.number().min(0).max(1).optional(),
        isolatePart: z.string().nullable().optional(),
        clipName: z.string().optional(),
        clipTime: z.number().min(0).optional(),
        playing: z.boolean().optional(),
        skeleton: z.boolean().optional(),
        lodIndex: z.number().int().min(0).optional(),
        showGrid: z.boolean().optional(),
        showBounds: z.boolean().optional(),
        showScaleRef: z.boolean().optional(),
        liveStatus: z
          .string()
          .nullable()
          .optional()
          .describe('Optional live activity badge shown on the viewport while editing (pass null or "" to clear).'),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: SHARED_AUX_PANE_META,
    },
    async (args) => {
      // Manual aux_pane launch passes {} — return the active live session cleanly
      if (Object.keys(args).length === 0) {
        const output = await state.openModel({ openedBy: 'user' });
        return {
          content: [{ type: 'text', text: output.manifest ? `RayLens 3D active: ${output.manifest.name}` : 'RayLens 3D ready.' }],
          structuredContent: output as unknown as Record<string, unknown>,
        };
      }
      const payload: ViewControlPayload = {
        ...args,
        cameraPreset: args.cameraPreset as CameraPresetName | undefined,
        renderMode: args.renderMode as RenderMode | undefined,
        channel: args.channel as ChannelMode | undefined,
        lightPreset: args.lightPreset as LightPreset | undefined,
      };
      if (args.liveStatus !== undefined) {
        if (!args.liveStatus) {
          state.setLiveStage('idle', '');
        } else {
          state.setLiveStage('running', args.liveStatus, 'stage');
        }
      }
      const cmd = state.enqueueCommand('control_view', payload);
      return {
        content: [{ type: 'text', text: JSON.stringify({ ok: true, commandId: cmd.id, applied: payload }) }],
        structuredContent: { ok: true, commandId: cmd.id, control: payload },
      };
    }
  );

  // 4b. preview_in_chat (Inline chat widget with 1-click "Side Pane ↗" launcher!)
  server.registerTool(
    'preview_in_chat',
    {
      title: 'RayLens: Inline 3D Preview in Chat',
      description:
        'Render an interactive live RayLens 3D viewport directly inline inside the conversation stream (guaranteed visible immediately even if the side panel is closed) with a 1-click "Side Pane ↗" button to dock the model in the right side panel. Call with {} to embed the active live session, or pass path/referenceImage/texturesDir/watchDir/stageLabel.',
      inputSchema: {
        path: z.string().optional().describe('Optional path to 3D file (.glb/.gltf/.fbx/.obj/.stl) or planned pre-mesh target.'),
        referenceImage: z.string().optional().describe('Optional 2D concept/reference image path.'),
        texturesDir: z.string().optional().describe('Optional folder containing external PBR textures or Unity .mat files.'),
        watchDir: z.string().optional().describe('Optional staging folder watched for live Blender stage exports.'),
        stageLabel: z.string().optional().describe('Optional live stage banner shown in the viewport.'),
        renderMode: z.enum(['lit', 'clay', 'matcap', 'unlit', 'uv_checker', 'backface', 'xray']).optional(),
        lightPreset: z.enum(['unity_urp', 'sunset', 'night', 'studio', 'overcast']).optional(),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: INLINE_META,
    },
    async (args) => {
      const initialView: ViewControlPayload | undefined =
        args.renderMode || args.lightPreset
          ? {
              renderMode: args.renderMode as RenderMode | undefined,
              lightPreset: args.lightPreset as LightPreset | undefined,
            }
          : undefined;
      const output = await state.openModel({
        path: args.path,
        referenceImage: args.referenceImage,
        texturesDir: args.texturesDir,
        watchDir: args.watchDir,
        stageLabel: args.stageLabel,
        initialView,
        openedBy: 'agent',
      });
      const m = output.manifest;
      const text = m
        ? m.pending
          ? `Embedded live RayLens pre-mesh preview for **${m.name}** inline in chat (${m.references.length} 2D ref(s)).`
          : `Embedded interactive **${m.name}** inline in chat — click **Side Pane ↗** or [${m.name}](file://${encodeURI(m.absPath)}) to open in the right side panel.`
        : 'Embedded RayLens 3D inline preview in chat.';
      return {
        content: [{ type: 'text', text }],
        structuredContent: { ...output, inline: true } as unknown as Record<string, unknown>,
      };
    }
  );

  // 5. capture_view
  server.registerTool(
    'capture_view',
    {
      title: 'RayLens: Capture Viewport Screenshot',
      description:
        'Capture a PNG screenshot from the open RayLens 3D viewport (optionally moving to a preset angle or a specific pin camera pose for BEFORE | AFTER comparison) and save it to .raylens/captures/ on disk.',
      inputSchema: {
        preset: z
          .enum(['front', 'fr34', 'right', 'rr34', 'back', 'rl34', 'left', 'fl34', 'top', 'bottom', 'hero26'])
          .optional(),
        pinId: z.string().optional().describe('If provided, aims camera to the pin exact original pose.'),
        mode: z.enum(['single', 'compare_before_after']).optional().describe('Use compare_before_after with pinId to shoot AFTER and stitch BEFORE | AFTER.'),
        width: z.number().int().min(256).max(2048).optional().describe('Capture width in px (default: 1024).'),
        height: z.number().int().min(256).max(2048).optional().describe('Capture height in px (default: 768).'),
      },
    },
    async (args) => {
      const kind = args.mode === 'compare_before_after' && args.pinId ? 'after' : 'snapshot';
      let camera: { position: { x: number; y: number; z: number }; target: { x: number; y: number; z: number }; fov?: number } | undefined;
      if (args.pinId) {
        const pin = state.getActivePinStore().getPin(args.pinId);
        if (pin?.camera?.valid) {
          camera = {
            position: pin.camera.position,
            target: pin.camera.target,
            fov: pin.camera.fieldOfView,
          };
        }
      }
      try {
        const res = await state.requestViewerCapture({
          pinId: args.pinId,
          preset: args.preset as CameraPresetName | undefined,
          camera,
          kind,
          width: args.width ?? 1024,
          height: args.height ?? 768,
        });
        const out = {
          ok: true,
          imagePath: res.absPath,
          compareImagePath: res.compareAbsPath ?? '',
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          structuredContent: out,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: msg }) }],
          isError: true,
        };
      }
    }
  );

  // 6. resolve_pin
  server.registerTool(
    'resolve_pin',
    {
      title: 'RayLens: Resolve Pin Status & Verify BEFORE | AFTER',
      description:
        'Update a RayLens pin status (open, in_progress, fixed, approved, wontfix), attach a resolutionNote, and optionally set verify=true to capture AFTER from the pin exact original camera pose and stitch a side-by-side BEFORE | AFTER PNG.',
      inputSchema: {
        pinId: z.string().describe('Pin ID such as pin_001.'),
        status: z.enum(['open', 'in_progress', 'fixed', 'approved', 'wontfix']),
        resolutionNote: z.string().optional().describe('Short summary of what was fixed or decided.'),
        verify: z
          .boolean()
          .optional()
          .describe('When true, captures AFTER from the pin exact camera pose in the open viewer and stitches BEFORE | AFTER.'),
        archiveResolved: z.boolean().optional().describe('Archive all approved/wontfix pins to .raylens/archive.jsonl.'),
      },
    },
    async (args) => {
      const store = state.getActivePinStore();
      const updated = await store.updatePin(args.pinId, {
        status: args.status as PinStatus,
        resolutionNote: args.resolutionNote,
      });
      if (!updated) {
        return {
          content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'pin_not_found', pinId: args.pinId }) }],
          isError: true,
        };
      }

      let afterImagePath = '';
      let compareImagePath = updated.compareImagePath ? store.resolveMediaPath(updated.compareImagePath) : '';
      let verifyNote = '';

      if (args.verify && updated.camera?.valid) {
        try {
          const cap = await state.requestViewerCapture({
            pinId: updated.id,
            camera: {
              position: updated.camera.position,
              target: updated.camera.target,
              fov: updated.camera.fieldOfView,
            },
            kind: 'after',
            width: updated.camera.captureWidth || 1024,
            height: updated.camera.captureHeight || 768,
          });
          afterImagePath = cap.absPath;
          compareImagePath = cap.compareAbsPath ?? '';
        } catch (err) {
          verifyNote = err instanceof Error ? err.message : String(err);
        }
      }

      let archivedCount = 0;
      if (args.archiveResolved) {
        archivedCount = store.archiveResolved().archivedCount;
      }

      state.enqueueCommand('pin_status_changed', {
        pinId: updated.id,
        status: updated.status,
        resolutionNote: updated.resolutionNote,
        compareImagePath: updated.compareImagePath,
      });

      const out = {
        ok: true,
        pinId: updated.id,
        status: updated.status,
        resolutionNote: updated.resolutionNote,
        afterImagePath,
        compareImagePath,
        archivedCount,
        ...(verifyNote ? { verifyWarning: verifyNote } : {}),
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
        structuredContent: out,
      };
    }
  );

  // ════════════════════════════════════════════════════════════════════════
  // B. 8 APP-ONLY TOOLS (visibility: ["app"], hidden from LLM)
  // ════════════════════════════════════════════════════════════════════════

  // 1. app_fetch_asset_chunk
  server.registerTool(
    'app_fetch_asset_chunk',
    {
      description: 'App-only: stream binary 3D model chunks (<= 512 KB raw per chunk).',
      inputSchema: {
        assetId: z.string(),
        absPath: z.string().optional(),
        lodIndex: z.number().int().min(0).optional(),
        chunkIndex: z.number().int().min(0),
        chunkSize: z.number().int().min(65536).max(716800).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const chunk = await state.fetchAssetChunk(args);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: chunk as unknown as Record<string, unknown>,
      };
    }
  );

  // 2. app_fetch_texture
  server.registerTool(
    'app_fetch_texture',
    {
      description: 'App-only: fetch PBR texture, 2D reference, or pin capture (with optional maxSize downscale and chunking).',
      inputSchema: {
        assetId: z.string(),
        absPath: z.string().optional(),
        textureId: z.string(),
        kind: z.enum(['texture', 'reference', 'capture']).optional(),
        maxSize: z.number().int().min(0).max(8192).optional(),
        chunkIndex: z.number().int().min(0).optional(),
        chunkSize: z.number().int().min(65536).max(716800).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const data = await state.fetchTextureOrRef(args);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: data as unknown as Record<string, unknown>,
      };
    }
  );

  // 3. app_get_theme_sync
  server.registerTool(
    'app_get_theme_sync',
    {
      description: 'App-only: fetch live Obsidian Prism clean-room theme profile.',
      inputSchema: {},
      _meta: APP_ONLY_META,
    },
    async () => {
      const theme = state.getThemeProfile();
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { theme } as unknown as Record<string, unknown>,
      };
    }
  );

  // 4. app_poll_state
  server.registerTool(
    'app_poll_state',
    {
      description: 'App-only: lightweight heartbeat for instant model switching, pending-model promotion, file-watch live-reload, theme updates, and control_view commands.',
      inputSchema: {
        assetId: z.string().optional(),
        lastAssetRev: z.number().int().optional(),
        lastThemeRev: z.number().int().optional(),
        lastCmdId: z.number().int().optional(),
        lastPinsRev: z.number().int().optional(),
        lastSessionSeq: z.number().int().optional(),
        followLive: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const poll = state.pollState(args);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: poll as unknown as Record<string, unknown>,
      };
    }
  );

  // 5. app_save_pin
  server.registerTool(
    'app_save_pin',
    {
      description: 'App-only: eagerly persist a newly created 3D review pin + captures to .raylens/.',
      inputSchema: {
        pin: z.object({
          mode: z.enum(['point', 'sphere', 'part', 'area']),
          status: z.enum(['open', 'in_progress', 'fixed', 'approved', 'wontfix']).default('open'),
          note: z.string().default(''),
          tags: z.array(z.enum(['texture', 'geometry', 'uv', 'recolor', 'rig/anim', 'lighting'])).default([]),
          modelPath: z.string(),
          modelName: z.string(),
          objectName: z.string().default(''),
          hierarchyPath: z.string().default(''),
          logicalRootPath: z.string().default(''),
          partNames: z.array(z.string()).optional(),
          hitType: z.enum(['mesh', 'part', 'area', 'none']).default('mesh'),
          hasWorldHit: z.boolean().default(false),
          worldHitPoint: vec3Schema.default({ x: 0, y: 0, z: 0 }),
          worldHitNormal: vec3Schema.default({ x: 0, y: 1, z: 0 }),
          hitDistance: z.number().default(0),
          screenPoint: vec2Schema.default({ x: 0, y: 0 }),
          normalizedScreenPoint: vec2Schema.default({ x: 0.5, y: 0.5 }),
          hasBounds: z.boolean().default(false),
          boundsCenter: vec3Schema.default({ x: 0, y: 0, z: 0 }),
          boundsSize: vec3Schema.default({ x: 0, y: 0, z: 0 }),
          uvHit: z.any().optional(),
          brush: z.any().optional(),
          area: z.any().optional(),
          camera: z.object({
            valid: z.boolean(),
            cameraName: z.string().default('RayLensCamera'),
            position: vec3Schema,
            target: vec3Schema,
            rotationEuler: vec3Schema.default({ x: 0, y: 0, z: 0 }),
            forward: vec3Schema.default({ x: 0, y: 0, z: -1 }),
            fieldOfView: z.number().default(45),
            orthographic: z.boolean().default(false),
            orthographicSize: z.number().default(5),
            nearClip: z.number().default(0.01),
            farClip: z.number().default(500),
            aspect: z.number().default(1.333),
            captureWidth: z.number().default(1024),
            captureHeight: z.number().default(768),
          }),
          renderState: z.any().optional(),
        }),
        beforePngBase64: z.string().optional(),
        zoomPngBase64: z.string().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const store = state.getActivePinStore(args.pin.modelPath);
      const saved = await store.addPin(
        {
          mode: args.pin.mode as PinMode,
          status: args.pin.status as PinStatus,
          source: 'raylens_viewer',
          note: args.pin.note,
          resolutionNote: '',
          tags: args.pin.tags as PinTag[],
          modelPath: args.pin.modelPath,
          modelName: args.pin.modelName,
          objectName: args.pin.objectName,
          hierarchyPath: args.pin.hierarchyPath,
          logicalRootPath: args.pin.logicalRootPath,
          partNames: args.pin.partNames,
          hitType: args.pin.hitType,
          hasWorldHit: args.pin.hasWorldHit,
          worldHitPoint: args.pin.worldHitPoint,
          worldHitNormal: args.pin.worldHitNormal,
          hitDistance: args.pin.hitDistance,
          screenPoint: args.pin.screenPoint,
          normalizedScreenPoint: args.pin.normalizedScreenPoint,
          hasBounds: args.pin.hasBounds,
          boundsCenter: args.pin.boundsCenter,
          boundsSize: args.pin.boundsSize,
          uvHit: args.pin.uvHit ?? createEmptyUvHit(),
          brush: args.pin.brush,
          area: args.pin.area,
          camera: args.pin.camera,
          renderState: args.pin.renderState,
          beforeImagePath: '',
          zoomCropImagePath: '',
          afterImagePath: '',
          compareImagePath: '',
        },
        args.beforePngBase64,
        args.zoomPngBase64
      );

      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          pin: saved,
          markdownPath: store.getPinsMarkdownPath(),
          contactSheetPath: store.getContactSheetPath(),
          pinsRevision: store.getRevision(),
        } as unknown as Record<string, unknown>,
      };
    }
  );

  // 6. app_update_pin
  server.registerTool(
    'app_update_pin',
    {
      description: 'App-only: eagerly update or delete an existing pin.',
      inputSchema: {
        pinId: z.string(),
        delete: z.boolean().optional(),
        status: z.enum(['open', 'in_progress', 'fixed', 'approved', 'wontfix']).optional(),
        note: z.string().optional(),
        resolutionNote: z.string().optional(),
        tags: z.array(z.enum(['texture', 'geometry', 'uv', 'recolor', 'rig/anim', 'lighting'])).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const store = state.getActivePinStore();
      if (args.delete) {
        const deleted = await store.deletePin(args.pinId);
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: { deleted, pinsRevision: store.getRevision() },
        };
      }
      const updated = await store.updatePin(args.pinId, {
        status: args.status as PinStatus | undefined,
        note: args.note,
        resolutionNote: args.resolutionNote,
        tags: args.tags as PinTag[] | undefined,
      });
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: { pin: updated, pinsRevision: store.getRevision() } as unknown as Record<string, unknown>,
      };
    }
  );

  // 7. app_save_capture
  server.registerTool(
    'app_save_capture',
    {
      description: 'App-only: save a captured WebGL canvas PNG (and stitch BEFORE | AFTER when kind="after").',
      inputSchema: {
        requestId: z.string().optional(),
        pinId: z.string().optional(),
        kind: z.enum(['snapshot', 'after']).default('snapshot'),
        pngBase64: z.string(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const saved = await state.fulfillCapture(args);
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: saved as unknown as Record<string, unknown>,
      };
    }
  );

  // 8. app_list_workspace_files
  server.registerTool(
    'app_list_workspace_files',
    {
      description: 'App-only: list project-scoped recent & workspace 3D files with sorting for the viewer file picker.',
      inputSchema: {
        directory: z.string().optional(),
        query: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        sortBy: z
          .enum(['recent_opened', 'modified', 'name_asc', 'name_desc', 'size_desc', 'size_asc', 'pins_desc'])
          .optional(),
        format: z.enum(['glb', 'gltf', 'fbx', 'obj', 'stl']).optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const activeProjectRoot = args.directory || state.getActiveProjectRoot();
      const models = state.listWorkspaceModels({
        directory: activeProjectRoot,
        query: args.query,
        limit: args.limit ?? 120,
        sortBy: args.sortBy as ModelSortOrder | undefined,
        format: args.format as ModelFormat | undefined,
      });
      const projectRecentModels = state.getRecentModels({ projectRoot: activeProjectRoot, limit: 40 });
      const allRecentModels = state.getRecentModels({ limit: 50 });
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: {
          models,
          projectRecentModels,
          allRecentModels,
          workspaceRoot: state.workspaceRoot,
          activeProjectRoot,
          activeModelPath: state.getActiveModelPath() ?? '',
        } as unknown as Record<string, unknown>,
      };
    }
  );

  // 9. app_open_model (UI-initiated open, preserves agent-vs-user recents attribution)
  server.registerTool(
    'app_open_model',
    {
      description: 'App-only: open a 3D model selected directly by the user in the RayLens File Picker.',
      inputSchema: {
        path: z.string(),
        preserveCameraView: z.boolean().optional(),
        loaderMode: z.enum(['auto', 'glb_cache', 'direct_fbx']).optional(),
        keepActiveSession: z.boolean().optional(),
      },
      _meta: APP_ONLY_META,
    },
    async (args) => {
      const output = await state.openModel({
        path: args.path,
        preserveCameraView: args.preserveCameraView,
        loaderMode: args.loaderMode as LoaderStrategy | undefined,
        keepActiveSession: args.keepActiveSession,
        openedBy: 'user',
      });
      return {
        content: [{ type: 'text', text: 'ok' }],
        structuredContent: output as unknown as Record<string, unknown>,
      };
    }
  );

  // 10. app_view_file (Antigravity custom `file` viewer entrypoint for .glb/.gltf/.fbx/.obj/.stl — hidden from model)
  server.registerTool(
    'app_view_file',
    {
      title: 'RayLens 3D',
      description:
        'Host-invoked custom 3D file viewer for .glb, .gltf, .fbx, .obj, and .stl files opened from chat links, Overview > Files, or Command Palette.',
      inputSchema: {
        file: z
          .object({
            name: z.string(),
            resourceUri: z.string(),
          })
          .passthrough()
          .optional(),
      },
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      _meta: FILE_VIEWER_META,
    },
    async (args) => {
      if (!args.file?.name || !args.file?.resourceUri) {
        const output = await state.openModel({ openedBy: 'user' });
        return {
          content: [{ type: 'text', text: 'ok' }],
          structuredContent: output as unknown as Record<string, unknown>,
        };
      }
      const rawExt = path.extname(args.file.name).toLowerCase().slice(1);
      const format: ModelFormat = (['glb', 'gltf', 'fbx', 'obj', 'stl'].includes(rawExt) ? rawExt : 'glb') as ModelFormat;
      const diskCandidates = state.resolveFileViewerCandidates(args.file.name);
      const payload = {
        fileViewer: {
          name: args.file.name,
          resourceUri: args.file.resourceUri,
          format,
          diskCandidates,
        },
        theme: state.getThemeProfile(),
        workspaceRoot: state.workspaceRoot,
        activeProjectRoot: state.getActiveProjectRoot(),
      };
      return {
        content: [{ type: 'text', text: `Opened ${args.file.name} in RayLens 3D File Viewer.` }],
        structuredContent: payload as unknown as Record<string, unknown>,
      };
    }
  );

  return { server, state };
}
