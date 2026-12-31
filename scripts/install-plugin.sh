#!/usr/bin/env bash
set -euo pipefail

# RayLens — One-Command Antigravity Plugin Installer & Portable Marketplace Packager
# Builds @raylens/shared, @raylens/viewer (single-file HTML), and a standalone ESM server bundle,
# installs into ~/.gemini/config/plugins/raylens/ (or RAYLENS_PLUGIN_DIR), and runs strict validation
# + standalone MCP stdio smoke check.
#
# Set RAYLENS_PORTABLE=1 to produce a pure cross-platform Marketplace bundle (no OS-specific sharp binary).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
TARGET_DIR="${RAYLENS_PLUGIN_DIR:-${HOME}/.gemini/config/plugins/raylens}"
PORTABLE="${RAYLENS_PORTABLE:-0}"

echo "==> Building RayLens packages..."
cd "${REPO_ROOT}"
npm run build
npm run bundle:check

echo "==> Preparing plugin bundle at ${TARGET_DIR}..."
rm -rf "${TARGET_DIR}/scripts/__pycache__"
mkdir -p "${TARGET_DIR}/dist/server" "${TARGET_DIR}/dist/viewer" "${TARGET_DIR}/skills/raylens" "${TARGET_DIR}/rules" "${TARGET_DIR}/scripts" "${TARGET_DIR}/assets"

# Copy plugin metadata, pre-install Marketplace README, MIT license, MCP config, skill, agent rule, live helper, and logo
cp "${REPO_ROOT}/plugin/plugin.json" "${TARGET_DIR}/plugin.json"
cp "${REPO_ROOT}/plugin/README.md" "${TARGET_DIR}/README.md"
cp "${REPO_ROOT}/LICENSE" "${TARGET_DIR}/LICENSE"
cp "${REPO_ROOT}/plugin/mcp_config.json" "${TARGET_DIR}/mcp_config.json"
cp "${REPO_ROOT}/plugin/skills/raylens/SKILL.md" "${TARGET_DIR}/skills/raylens/SKILL.md"
cp "${REPO_ROOT}/plugin/rules/AGENTS.md" "${TARGET_DIR}/rules/AGENTS.md"
cp "${REPO_ROOT}/scripts/raylens_live.py" "${TARGET_DIR}/scripts/raylens_live.py"
chmod 0755 "${TARGET_DIR}/scripts/raylens_live.py"
cp "${REPO_ROOT}/plugin/assets/logo.svg" "${TARGET_DIR}/assets/logo.svg"

# Copy self-contained single-file viewer HTML (< 10 MiB)
cp "${REPO_ROOT}/packages/viewer/dist/index.html" "${TARGET_DIR}/dist/viewer/index.html"

# Bundle MCP server into a single standalone ESM file (sharp kept external/optional)
echo "==> Bundling standalone MCP server..."
npx --no-install esbuild "${REPO_ROOT}/packages/server/src/index.ts" \
  --bundle \
  --platform=node \
  --target=node20 \
  --format=esm \
  --external:sharp \
  --banner:js="import { createRequire as __rlCreateRequire } from 'node:module'; const require = __rlCreateRequire(import.meta.url);" \
  --outfile="${TARGET_DIR}/dist/server/index.mjs"
chmod 0755 "${TARGET_DIR}/dist/server/index.mjs"

# Optionally copy native sharp addon for local workstation speed; omit in RAYLENS_PORTABLE=1 Marketplace builds
if [[ "${PORTABLE}" == "1" ]]; then
  echo "==> Portable Marketplace mode: stripping OS-specific native sharp binaries (using pure-JS fallback)..."
  rm -rf "${TARGET_DIR}/dist/node_modules"
elif [[ -d "${REPO_ROOT}/node_modules/sharp" ]]; then
  echo "==> Copying optional native sharp image accelerator..."
  mkdir -p "${TARGET_DIR}/dist/node_modules"
  rm -rf "${TARGET_DIR}/dist/node_modules/sharp" "${TARGET_DIR}/dist/node_modules/@img" "${TARGET_DIR}/dist/node_modules/detect-libc" "${TARGET_DIR}/dist/node_modules/semver"
  cp -R "${REPO_ROOT}/node_modules/sharp" "${TARGET_DIR}/dist/node_modules/sharp"
  [[ -d "${REPO_ROOT}/node_modules/@img" ]] && cp -R "${REPO_ROOT}/node_modules/@img" "${TARGET_DIR}/dist/node_modules/@img"
  [[ -d "${REPO_ROOT}/node_modules/detect-libc" ]] && cp -R "${REPO_ROOT}/node_modules/detect-libc" "${TARGET_DIR}/dist/node_modules/detect-libc"
  [[ -d "${REPO_ROOT}/node_modules/semver" ]] && cp -R "${REPO_ROOT}/node_modules/semver" "${TARGET_DIR}/dist/node_modules/semver"
fi

echo "==> Validating plugin bundle against Antigravity Marketplace schema..."
if [[ "${PORTABLE}" == "1" ]]; then
  node "${REPO_ROOT}/scripts/validate-plugin.mjs" --strict --portable "${TARGET_DIR}"
else
  node "${REPO_ROOT}/scripts/validate-plugin.mjs" --strict "${TARGET_DIR}"
fi

echo "==> Running standalone MCP smoke check from /tmp..."
node -e "
import { Client } from '${REPO_ROOT}/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js';
import { StdioClientTransport } from '${REPO_ROOT}/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js';
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ['${TARGET_DIR}/dist/server/index.mjs', '--data-dir', '/tmp/raylens-smoke-data'],
  cwd: '/tmp',
});
const client = new Client({ name: 'raylens-install-check', version: '0.3.1' });
await client.connect(transport);
const tools = await client.listTools();
const ui = await client.readResource({ uri: 'ui://raylens/viewer.html' });
const bytes = Buffer.byteLength(ui.contents[0].text || '', 'utf8');
console.log('Standalone check PASS:', tools.tools.length, 'tools,', (bytes / (1024 * 1024)).toFixed(2), 'MiB viewer HTML');
await client.close();
"

echo ""
echo "✅ RayLens installed to: ${TARGET_DIR}"
echo "   Restart or refresh MCP servers in Antigravity, then open RayLens from the side pane or ask your agent to inspect any 3D model."
