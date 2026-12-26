#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createRayLensServer } from './server.js';

function parseCliArgs(argv: string[]): { dataDir?: string; workspaceRoot?: string; viewerHtmlPath?: string } {
  const out: { dataDir?: string; workspaceRoot?: string; viewerHtmlPath?: string } = {};
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      out.dataDir = arg.slice('--data-dir='.length);
    } else if (arg.startsWith('--data_dir=')) {
      out.dataDir = arg.slice('--data_dir='.length);
    } else if (arg.startsWith('--workspace=')) {
      out.workspaceRoot = arg.slice('--workspace='.length);
    } else if (arg.startsWith('--viewer-html=')) {
      out.viewerHtmlPath = arg.slice('--viewer-html='.length);
    }
  }
  return out;
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  const { server, state } = createRayLensServer(cli);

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
