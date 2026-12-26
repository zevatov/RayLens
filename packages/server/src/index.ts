#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRayLensServer } from './server.js';

function parseCliArgs(argv: string[]): { dataDir?: string; workspaceRoot?: string; viewerHtmlPath?: string } {
  const out: { dataDir?: string; workspaceRoot?: string; viewerHtmlPath?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg.startsWith('--data-dir=')) {
      out.dataDir = arg.slice('--data-dir='.length);
    } else if (arg === '--data-dir' && next) {
      out.dataDir = next;
      i += 1;
    } else if (arg.startsWith('--data_dir=')) {
      out.dataDir = arg.slice('--data_dir='.length);
    } else if (arg === '--data_dir' && next) {
      out.dataDir = next;
      i += 1;
    } else if (arg.startsWith('--workspace=')) {
      out.workspaceRoot = arg.slice('--workspace='.length);
    } else if (arg === '--workspace' && next) {
      out.workspaceRoot = next;
      i += 1;
    } else if (arg.startsWith('--viewer-html=')) {
      out.viewerHtmlPath = arg.slice('--viewer-html='.length);
    } else if (arg === '--viewer-html' && next) {
      out.viewerHtmlPath = next;
      i += 1;
    }
  }
  return out;
}

function sanitizeArg(val?: string): string | undefined {
  if (!val) return undefined;
  // Ignore unexpanded template placeholders like ${DATA_DIR} when used outside Antigravity
  if (val.includes('${') && val.includes('}')) return undefined;
  return val;
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  const { server, state } = createRayLensServer({
    dataDir: sanitizeArg(cli.dataDir),
    workspaceRoot: sanitizeArg(cli.workspaceRoot),
    viewerHtmlPath: sanitizeArg(cli.viewerHtmlPath),
  });

  const shutdown = () => {
    state.dispose();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[RayLens MCP] Fatal error:', err);
  process.exit(1);
});
