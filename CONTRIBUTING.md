# Contributing to RayLens

Thank you for your interest in improving **RayLens**! Every bug report, UX polish, format parser fix, and documentation improvement is welcome.

## Development Setup

### Prerequisites
- **Node.js 20+** and **npm 10+**
- *(Optional)* **Blender 4.0+** for testing Fast-Start `.fbx → .glb` caching (`RAYLENS_BLENDER_PATH` or standard install path)

### Clone, Build & Verify

```bash
git clone https://github.com/zevatov/RayLens.git
cd RayLens
npm install
npm run build
npm run typecheck
npm test
npm run bundle:check
npm run security:check
```

### Hot-Iterating the Side-Pane Viewer

Run Vite in watch mode and point the MCP server at the live output bundle:

```bash
npm run dev -w @raylens/viewer
# In another shell:
RAYLENS_VIEWER_HTML="$PWD/packages/viewer/dist/index.html" node packages/server/dist/index.js
```

### Installing Your Local Build into Google Antigravity

```bash
./scripts/install-plugin.sh
```

## Architecture Guardrails (Please Respect in PRs)

1. **Compact AI Context Surface:** Keep model-visible MCP tools compact (`open_model`, `list_models`, `get_pins`, `control_view`, `capture_view`, `resolve_pin`; tool responses `< 32 KB`). Heavy binary chunks, textures, and pin writes must stay on `visibility: ["app"]` tools (`< 1 MiB` per call).
2. **CSP-Strict Single-File Viewer:** `packages/viewer/dist/index.html` must stay `< 10 MiB` with zero external URLs (`npm run bundle:check`).
3. **UV Coordinate Parity:** `uvHit.uvWrapped` is always canonical **Bottom-Left** (`V=0` bottom, `V=1` top), and `uvHit.baseColorPixelTopLeft` is always **Top-Left** (`py = H - 1 - floor(v * H)`), ensuring compatibility with `UnityGrab`, PIL/OpenCV scripts, Blender, and Unity.
4. **Clean-Room MIT License:** Do not copy GPL/proprietary code or stylesheets into this repository. Theme integration with third-party workbench plugins (such as [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)) must remain clean-room via public `postMessage` / CSS variables / read-only JSON parsing.
5. **Zero-Leak Hygiene:** Never commit personal paths, private asset names, tokens, or proprietary test models (`npm run security:check`).

## Pull Request Checklist

- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm run build` succeeds across all workspaces
- [ ] `npm test` passes (unit + MCP stdio integration)
- [ ] `npm run bundle:check` passes (`< 10 MiB`, 0 external URLs)
- [ ] `npm run security:check` passes
- [ ] Updated `README.md` / `README.ru.md` or `docs/` if user-facing behavior changed
