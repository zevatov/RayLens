<div align="center">

**English** · **[Русский](README.ru.md)**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Local-First 3D WebGL Viewer & Visual QA MCP App" width="100%" />

<br /><br />

[![CI](https://img.shields.io/github/actions/workflow/status/zevatov/RayLens/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/zevatov/RayLens/actions)
[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Synced-9a88ff?style=for-the-badge)](https://github.com/RMvdesi/obsidian-prism)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)

Local-first Three.js WebGL2 3D model viewer and visual QA pinning bridge (`SEP-1865` MCP App) for Google Antigravity, Claude Desktop, and Cursor.
<br />
Inspect `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` files before engine import, drop 3D review pins with exact UV `(px, py)` coordinates, stream live disk edits without losing camera pose, and verify fixes `BEFORE | AFTER`.

[Install](#install) · [Demos](#demos) · [Features](#features) · [Obsidian Prism](#obsidian-prism-theme-sync) · [MCP Tools](#mcp-tools) · [Settings](docs/SETTINGS_GUIDE.md)

</div>

---

## Demos

<div align="center">

<img src="assets/demo-workflow.gif" alt="Live-sync wave, render modes, 3D sphere brush, and pin drawer" width="840" />

</div>

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode, Outliner &amp; Texture / MaskMap UV Inspector</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="Explode slider, part outliner, animation scrubbing, and 2D texture/UV inspector" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong><a href="https://github.com/RMvdesi/obsidian-prism">Obsidian Prism</a> + Native Antigravity (440px)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="Obsidian Prism palettes and native Antigravity fallback in 440px side pane" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary><strong>Static Screenshots</strong> (Viewport Overview, Texture &amp; MaskMap Inspector, 3D Sphere Pinning)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center"><img src="assets/viewport_overview.png" alt="Viewport overview" width="100%" /><br /><sub>Display &amp; Lighting</sub></td>
    <td width="33%" align="center"><img src="assets/texture_inspector.png" alt="Texture inspector" width="100%" /><br /><sub>MaskMap &amp; Normal Maps</sub></td>
    <td width="33%" align="center"><img src="assets/pins_before_after.png" alt="3D sphere pinning" width="100%" /><br /><sub>3D Sphere Brush &amp; Pins</sub></td>
  </tr>
</table>
</details>

---

## Features

- **Formats & Texture Resolution:** Loads `.glb`, `.gltf`, `.fbx`, `.obj`, `.stl` with CSP-safe embedded GLB/FBX image decoding (`HTMLImageElement`, zero WASM CSP warnings, no `fetch(blob:)`). 3-tier resolver reads Unity `Materials/*.mat` + `.meta` GUIDs, mirrors `Models/ <-> Textures/Materials/Refs/` trees, matches embedded material slots (`Mat_* -> T_*`) even before `.mat` files exist, strips working suffixes (`_wn`, `_fixed`, `_rigged`, `_mixamo`), unpacks Unity `MaskMap` (`R=Metallic`, `G=AO`, `A=Smoothness -> Roughness=1-A`), and auto-discovers `LODs/`, `Refs/`, and `Docs/Concepts/` 2D references.
- **Fast-Start FBX Cache:** Small static `.fbx` (`< 4 MiB`) stream directly via `FBXLoader`. Heavy or rigged `.fbx` convert once via local Blender CLI into a content-hashed `.glb` cache (~20x smaller, multi-clip NLA export), with transparent `FBXLoader` fallback if Blender is absent.
- **3D Pinning & Exact UV Passports:** 4 modes powered by `three-mesh-bvh` — `[1]` Point, `[2]` 3D Sphere Brush (scroll adjusts meter radius), `[3]` Part Select, `[4]` Screen Area Box. Writes atomic passports to `.raylens/` with 3D world hit, normal, sub-mesh name, canonical bottom-left UV `(u, v)`, top-left PIL/OpenCV pixel `(px, py)` at native disk resolution, `texelsPerMeter`, `radiusPxEstimated`, zoom crops, `contact_sheet.png`, and `BEFORE | AFTER` comparisons.
- **Viewport Diagnostics & Lighting:** `Lit PBR`, `Clay` (+ Normal toggle), `Matcap`, `Unlit`, `UV Checker` (1024px), `Red-Backface`, `X-Ray`, Wireframe overlay, Solo PBR channel view (`BaseColor`, `Normal`, `Metallic`, `Roughness`, `Smoothness`, `AO`, `Emission`, `UV`), zero-lag GPU 2D Texture/UV inspector, floating 2D **Ref** gallery drawer (zero WebGL resize), auto-hidden game physics colliders (`*_COL`/`UCX_*` + `COL (N)` Outliner toggle), `Unity URP Daylight` + 4 lighting presets, segmented metrics HUD (`W x H x D`, tris/verts/mats, bounds, `1.70 m` scale silhouette), Outliner with `Explode (0-100%)`, and Animation Mixer (paused by default) + Skeleton overlay.
- **Real-Time Pre-Mesh, Inline Preview & Native 3D File Viewer:** `open_model` & `control_view` share a single right side-pane tab (`tabKey: "resourceUri"`) and support planned paths before the first mesh exists on disk. `RayLensLive` ([`scripts/raylens_live.py`](scripts/raylens_live.py)) streams lightweight Blender stages (`with rl.stage("..."):`) in `<0.3s` with preserved camera pose, adaptive `250 ms` live follow, and cross-reload texture caching. `preview_in_chat` embeds an interactive viewport inline in chat with a 1-click **Side Pane** dock button, and the custom `file` viewer opens `.glb/.gltf/.fbx/.obj/.stl` links directly in the right side pane.
- **Local & Strict CSP:** Single-file viewer bundle is `~1.35 MiB` (`367 kB` gzip) with `0` external URLs and `0` telemetry.

---

## Obsidian Prism Theme Sync

RayLens syncs live with **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** (by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism)) — changing palettes, accents, or corner styles in Obsidian Prism updates RayLens automatically.

- **3-Layer Clean-Room Sync (MIT):** SEP-1865 host CSS variables + `postMessage` live bridge (forward-compatible with newer Obsidian Prism palettes) + read-only watch on `~/.gemini/config/plugins/obsidian-prism/config.json`.
- **Supported Styles:** All 4 palettes (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), 5 accents, 3 corner scales, Smoked Glass, Reduced Motion, and narrow `332px+` `aux_pane` layouts.
- **Without Obsidian Prism:** Falls back to pure native Antigravity styling (`data-palette="host"`) with zero purple fallbacks. Also overridable anytime via **Display -> UI Theme**.

---

## Install

Requires **Node.js 20+** and **npm 10+** (optional: **Blender 4.0+** for FBX -> GLB caching).

### Google Antigravity

```bash
git clone https://github.com/zevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

Installs the standalone plugin (server bundle, single-file HTML viewer, `rules/AGENTS.md`, `skills/raylens/SKILL.md`, `scripts/raylens_live.py`) into `~/.gemini/config/plugins/raylens/` and runs an MCP stdio smoke check. Refresh MCP servers in Antigravity to use.

### Claude Desktop / Cursor / Other SEP-1865 Hosts

Run `npm install && npm run build`, then add to your MCP config:

```json
{
  "mcpServers": {
    "raylens": {
      "command": "node",
      "args": [
        "/path/to/RayLens/packages/server/dist/index.js",
        "--workspace=/path/to/your/3d-project"
      ]
    }
  }
}
```

CLI flags, cache tuning, `.raylens/` schema, and Python live streaming: **[docs/SETTINGS_GUIDE.md](docs/SETTINGS_GUIDE.md)**.

---

## MCP Tools

7 model-visible tools (`<= 32 KB` outputs) keep LLM context clean; binary chunks, textures, recents, polling, pin writes, and Antigravity's custom 3D file viewer run over 10 hidden `visibility: ["app"]` tools (`< 1 MiB` per call).

| Tool | Purpose |
| :--- | :--- |
| `open_model` | Open `.glb/.gltf/.fbx/.obj/.stl` or start a pre-mesh live session in the side pane (`aux_pane`, `tabKey: "resourceUri"`) and sidebar (`global`). |
| `preview_in_chat` | Embed an interactive live 3D viewport inline inside the chat stream with a 1-click **Side Pane** dock button. |
| `list_models` | Search workspace 3D assets with format, size, texture/LOD flags, and open pin counts. |
| `get_pins` | Fetch open pins digest or full 3D/UV JSON passport for a `pinId`. |
| `control_view` | Set camera, render mode, solo PBR channel, lighting, `explode`, part visibility, animation, skeleton, or `liveStatus` (shares `tabKey: "resourceUri"`). |
| `capture_view` | Save a viewport PNG (or specific angle/pin) to `.raylens/captures/`. |
| `resolve_pin` | Update pin status (`in_progress`, `fixed`, `approved`, `wontfix`); `status: "fixed", verify: true` stitches `BEFORE \| AFTER`. |

<details>
<summary><strong>Hidden App-Only & File Viewer Tools (10)</strong></summary>

`app_fetch_asset_chunk`, `app_fetch_texture`, `app_get_theme_sync`, `app_list_workspace_files`, `app_open_model`, `app_poll_state`, `app_save_capture`, `app_save_pin`, `app_update_pin`, `app_view_file` *(custom Antigravity `file` viewer for `.glb/.gltf/.fbx/.obj/.stl` + internal binary/UI transport)*.

</details>

---

## Shortcuts & Verification

| Keys | Action |
| :--- | :--- |
| `1` / `2` / `3` / `4` | Pin mode: Point / 3D Sphere Brush (`Scroll` = radius) / Part / Area Box |
| `W` / `C` / `X` / `B` | Wireframe / Clay / X-Ray / Red-Backface |
| `G` / `F` / `Space` / `Esc` | Grid / Frame camera / Play-Pause animation / Cancel or close drawer |

```bash
npm run build           # Build shared, single-file viewer, and server
npm run typecheck       # Strict TypeScript check
npm test                # Vitest unit suites + MCP stdio E2E
npm run bundle:check    # Verify HTML < 10 MiB and 0 external URLs
npm run security:check  # Zero-leak path/secret check
```

---

## Related Projects

- **[UnityGrab](https://github.com/zevatov/unity-grab)** — Sister open-source Unity UPM package for in-engine 3D & uGUI pinning directly in Play Mode (`[F9]`) and Scene View (`[Shift+G]`). Shares the same UV `(px, py)` pixel passport and `BEFORE | AFTER` verification workflow (use **RayLens** before import, **UnityGrab** inside Unity).
- **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** — Optical UI theme suite for Google Antigravity by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism), synced natively by RayLens.

---

MIT © 2026 [Stanislav (`@zevatov`)](https://github.com/zevatov) · Dev notes: [t.me/vostr_dev](https://t.me/vostr_dev)
