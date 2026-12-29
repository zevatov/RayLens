import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SERVER_BIN = path.join(REPO_ROOT, 'packages/server/dist/index.js');
const VIEWER_HTML = path.join(REPO_ROOT, 'packages/viewer/dist/index.html');

async function createSampleGlb(outPath: string): Promise<void> {
  const doc = new Document();
  const buf = doc.createBuffer();
  const pos = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buf);
  const norm = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]))
    .setBuffer(buf);
  const uv = doc
    .createAccessor()
    .setType('VEC2')
    .setArray(new Float32Array([0, 0, 1, 0, 0, 1]))
    .setBuffer(buf);
  const indices = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array([0, 1, 2]))
    .setBuffer(buf);

  const mat = doc.createMaterial('SampleMat').setBaseColorFactor([0.3, 0.5, 0.9, 1]);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', pos)
    .setAttribute('NORMAL', norm)
    .setAttribute('TEXCOORD_0', uv)
    .setIndices(indices)
    .setMaterial(mat);
  const mesh = doc.createMesh('SampleTri').addPrimitive(prim);
  const node = doc.createNode('SampleNode').setMesh(mesh);
  doc.createScene('Scene').addChild(node);

  const io = new NodeIO();
  await io.write(outPath, doc);
}

describe('RayLens MCP Server End-to-End (Stdio Protocol & SEP-1865 Limits)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const d of tempDirs) {
      fs.rmSync(d, { recursive: true, force: true });
    }
    tempDirs.length = 0;
  });

  it('registers 7 model-visible + 10 app/file tools, tabKey=resourceUri, inline preview_in_chat, custom file viewer, and runs full pin lifecycle', async () => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'raylens-mcp-e2e-'));
    const dataDir = path.join(workspace, '.data');
    tempDirs.push(workspace);

    const glbPath = path.join(workspace, 'demo_triangle.glb');
    await createSampleGlb(glbPath);

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        SERVER_BIN,
        '--workspace',
        workspace,
        '--data-dir',
        dataDir,
        '--viewer-html',
        VIEWER_HTML,
      ],
    });
    const client = new Client({ name: 'raylens-test-client', version: '0.3.0' });
    await client.connect(transport);

    try {
      // 1. Check tool count, visibility split & Antigravity entrypoints (tabKey, inline, file)
      const toolsResp = await client.listTools();
      const modelTools = toolsResp.tools.filter((t) => {
        const uiMeta = (t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
        return !(uiMeta?.visibility?.length === 1 && uiMeta.visibility[0] === 'app');
      });
      const appOnlyTools = toolsResp.tools.filter((t) => {
        const uiMeta = (t._meta as { ui?: { visibility?: string[] } } | undefined)?.ui;
        return uiMeta?.visibility?.length === 1 && uiMeta.visibility[0] === 'app';
      });

      expect(modelTools.map((t) => t.name).sort()).toEqual([
        'capture_view',
        'control_view',
        'get_pins',
        'list_models',
        'open_model',
        'preview_in_chat',
        'resolve_pin',
      ]);
      expect(appOnlyTools.length).toBe(10);

      // Verify shared tabKey: 'resourceUri' on open_model & control_view
      const openTool = toolsResp.tools.find((t) => t.name === 'open_model');
      const ctrlTool = toolsResp.tools.find((t) => t.name === 'control_view');
      const inlineTool = toolsResp.tools.find((t) => t.name === 'preview_in_chat');
      const fileTool = toolsResp.tools.find((t) => t.name === 'app_view_file');

      const getEntrypoints = (t: typeof openTool) =>
        ((t?._meta as Record<string, unknown> | undefined)?.['com.google.antigravity/ui'] as
          | { entrypoints?: Array<{ type: string; tabKey?: string; extensions?: string[] }> }
          | undefined)?.entrypoints;

      expect(getEntrypoints(openTool)?.find((e) => e.type === 'aux_pane')?.tabKey).toBe('resourceUri');
      expect(getEntrypoints(ctrlTool)?.find((e) => e.type === 'aux_pane')?.tabKey).toBe('resourceUri');
      expect(getEntrypoints(inlineTool)).toBeUndefined();
      expect((inlineTool?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri).toBe(
        'ui://raylens/viewer.html'
      );
      const fileEp = getEntrypoints(fileTool)?.find((e) => e.type === 'file');
      expect(fileEp?.extensions).toEqual(['.glb', '.gltf', '.fbx', '.obj', '.stl']);

      // 2. Check UI Resource MIME & < 10 MiB limit
      const uiRes = await client.readResource({ uri: 'ui://raylens/viewer.html' });
      expect(uiRes.contents[0].mimeType).toBe('text/html;profile=mcp-app');
      const htmlText = 'text' in uiRes.contents[0] ? uiRes.contents[0].text : '';
      expect(Buffer.byteLength(htmlText, 'utf8')).toBeLessThan(10 * 1024 * 1024);
      expect(htmlText).toContain('<!doctype html');

      // 3. Call open_model({}) — Antigravity aux_pane zero-arg boot contract
      const emptyOpen = await client.callTool({ name: 'open_model', arguments: {} });
      expect(emptyOpen.isError).not.toBe(true);
      const emptyPayload = emptyOpen.structuredContent as { recentModels: Array<{ name: string }> };
      expect(emptyPayload.recentModels.some((m) => m.name === 'demo_triangle.glb')).toBe(true);

      // 4. Call open_model({ path }) — compact response (< 32 KB)
      const openResp = await client.callTool({
        name: 'open_model',
        arguments: { path: glbPath },
      });
      expect(openResp.isError).not.toBe(true);
      const rawOpenBytes = Buffer.byteLength(JSON.stringify(openResp), 'utf8');
      expect(rawOpenBytes).toBeLessThan(32 * 1024);

      const openData = openResp.structuredContent as {
        manifest: { assetId: string; stats: { triangles: number }; geometry: { totalChunks: number } };
      };
      expect(openData.manifest.stats.triangles).toBe(1);

      // 5. Fetch binary geometry chunk via app_fetch_asset_chunk (< 1 MiB)
      const chunkResp = await client.callTool({
        name: 'app_fetch_asset_chunk',
        arguments: { assetId: openData.manifest.assetId, lodIndex: 0, chunkIndex: 0 },
      });
      expect(chunkResp.isError).not.toBe(true);
      expect(Buffer.byteLength(JSON.stringify(chunkResp), 'utf8')).toBeLessThan(1024 * 1024);
      const chunkData = chunkResp.structuredContent as { base64: string; totalChunks: number };
      expect(Buffer.from(chunkData.base64, 'base64').subarray(0, 4).toString('ascii')).toBe('glTF');

      // 6. Save pin via app_save_pin & retrieve via get_pins
      const saveResp = await client.callTool({
        name: 'app_save_pin',
        arguments: {
          pin: {
            mode: 'point',
            status: 'open',
            tags: ['geometry'],
            note: 'Check silhouette corner',
            modelPath: glbPath,
            modelName: 'demo_triangle.glb',
            objectName: 'SampleNode',
            hierarchyPath: 'Scene/SampleNode',
            logicalRootPath: 'Scene',
            hitType: 'mesh',
            hasWorldHit: true,
            worldHitPoint: { x: 0.25, y: 0.25, z: 0 },
            worldHitNormal: { x: 0, y: 0, z: 1 },
            hitDistance: 2.0,
            camera: {
              valid: true,
              position: { x: 0.5, y: 0.5, z: 2 },
              target: { x: 0.5, y: 0.5, z: 0 },
              fieldOfView: 42,
            },
          },
        },
      });
      expect(saveResp.isError).not.toBe(true);

      const pinsResp = await client.callTool({ name: 'get_pins', arguments: { status: 'open' } });
      const pinsData = pinsResp.structuredContent as { openCount: number; pins: Array<{ id: string }> };
      expect(pinsData.openCount).toBe(1);
      expect(pinsData.pins[0].id).toBe('pin_001');

      // 7. Control view (including liveStatus) + project-scoped recents + resolve pin
      const ctrlResp = await client.callTool({
        name: 'control_view',
        arguments: {
          renderMode: 'clay',
          explode: 0.4,
          lightPreset: 'night',
          liveStatus: 'Refining hull bevels…',
        },
      });
      expect(ctrlResp.isError).not.toBe(true);

      const pollResp = await client.callTool({
        name: 'app_poll_state',
        arguments: { assetId: openData.manifest.assetId },
      });
      const pollData = pollResp.structuredContent as { liveStage?: { status: string; label: string } };
      expect(pollData.liveStage?.status).toBe('running');
      expect(pollData.liveStage?.label).toBe('Refining hull bevels…');

      const filesResp = await client.callTool({
        name: 'app_list_workspace_files',
        arguments: { sortBy: 'recent_opened' },
      });
      const filesData = filesResp.structuredContent as {
        projectRecentModels: Array<{ name: string; openedBy: string }>;
        activeModelPath: string;
      };
      expect(filesData.projectRecentModels.length).toBeGreaterThanOrEqual(1);
      expect(filesData.projectRecentModels[0].name).toBe('demo_triangle.glb');
      expect(filesData.projectRecentModels[0].openedBy).toBe('agent');
      expect(filesData.activeModelPath).toBe(glbPath);

      const resResp = await client.callTool({
        name: 'resolve_pin',
        arguments: { pinId: 'pin_001', status: 'fixed', resolutionNote: 'Smoothed bevel', verify: false },
      });
      expect(resResp.isError).not.toBe(true);
      const resolvedData = resResp.structuredContent as { status: string };
      expect(resolvedData.status).toBe('fixed');

      // 8. Inline preview_in_chat({}) + Custom File Viewer app_view_file
      const inlineResp = await client.callTool({ name: 'preview_in_chat', arguments: {} });
      expect(inlineResp.isError).not.toBe(true);
      const inlineData = inlineResp.structuredContent as { inline?: boolean; manifest?: { name: string } };
      expect(inlineData.inline).toBe(true);
      expect(inlineData.manifest?.name).toBe('demo_triangle.glb');

      const fileResp = await client.callTool({
        name: 'app_view_file',
        arguments: {
          file: {
            name: 'demo_triangle.glb',
            resourceUri: 'antigravity-file://test-uuid/demo_triangle.glb',
            mimeType: 'model/gltf-binary',
          },
        },
      });
      expect(fileResp.isError).not.toBe(true);
      const fileData = fileResp.structuredContent as {
        fileViewer?: {
          name: string;
          format: string;
          diskCandidates: Array<{ absPath: string; byteSize: number; isActive?: boolean }>;
        };
      };
      expect(fileData.fileViewer?.format).toBe('glb');
      expect(fileData.fileViewer?.diskCandidates[0]?.absPath).toBe(glbPath);
      expect(fileData.fileViewer?.diskCandidates[0]?.byteSize).toBe(fs.statSync(glbPath).size);
      expect(fileData.fileViewer?.diskCandidates[0]?.isActive).toBe(true);

      // 9. Verify stale assetId + absPath transparently recovers without "Asset not active"
      const staleChunk = await client.callTool({
        name: 'app_fetch_asset_chunk',
        arguments: {
          assetId: 'asset_stale_replay_id',
          absPath: glbPath,
          lodIndex: 0,
          chunkIndex: 0,
        },
      });
      expect(staleChunk.isError).not.toBe(true);
      const staleData = staleChunk.structuredContent as { base64: string };
      expect(Buffer.from(staleData.base64, 'base64').subarray(0, 4).toString('ascii')).toBe('glTF');
    } finally {
      await client.close();
    }
  }, 20000);
});
