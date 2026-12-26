<div align="center">

🌐 **English** · **[Русский](README.ru.md)**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Native 3D WebGL Viewer & Visual Review MCP App" width="100%" />

<br /><br />

[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)
[![Local-First](https://img.shields.io/badge/100%25_Local--First-Zero_Telemetry-10b981?style=for-the-badge)](SECURITY.md)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Native_Sync-9a88ff?style=for-the-badge)](docs/SETTINGS_GUIDE.md#obsidian-prism-theme-sync)
[![Hosts](https://img.shields.io/badge/Works_With-Antigravity_%C2%B7_Claude_%C2%B7_Cursor-2a2f45?style=for-the-badge)](#quick-start)

**A lightweight, local-first 3D WebGL model viewer and visual QA pinning bridge directly inside the Google Antigravity side pane.**
<br />
Inspect `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` models *before* importing them into your game engine — unpack Unity `MaskMap` channels, explode multi-part assemblies, scrub Mixamo animations, paint 3D sphere review pins with exact UV `(px, py)` pixel passports, and verify AI fixes **BEFORE | AFTER** from the exact same camera pose.

[Quick Start](#-quick-start) · [Live Demos](#-live-viewport-demos) · [Features](#-feature-overview) · [MCP Tools](#-compact-mcp-tool-surface) · [Settings Guide](docs/SETTINGS_GUIDE.md) · [Русская версия](README.ru.md)

</div>

---

## 🎬 Live Viewport Demos

<div align="center">

**End-to-End Inspection & 3D Pinning Workflow** *(Unity URP Daylight → Clay + Normal → Wireframe → Night Emission → `[2]` 3D Sphere Brush → Pin Drawer)*

<img src="assets/demo-workflow.gif" alt="RayLens 3D inspection, display modes, 3D sphere brush, and pin drawer workflow" width="840" />

</div>

<br />

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode (0–100%), Outliner &amp; Texture/MaskMap UV Inspector</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="RayLens explode slider, part outliner, animation scrubbing, and 2D texture/UV inspector" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong>Obsidian Prism Sync (440px Side Pane)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="RayLens live Obsidian Prism theme sync across Obsidian Dark, Warm Charcoal, Daylight Crystal, and Warm Alabaster" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary>📸 <strong>View High-Resolution Static Screenshots</strong> (Overview, Texture &amp; UV Inspector, 3D Sphere Pinning)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center">
      <img src="assets/viewport_overview.png" alt="RayLens Viewport Overview" width="100%" /><br />
      <sub><b>Unity URP Daylight + Display Drawer + HUD</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/texture_inspector.png" alt="RayLens Texture and UV Inspector" width="100%" /><br />
      <sub><b>Texture &amp; MaskMap Channel Inspector + UV Overlay</b></sub>
    </td>
    <td width="33%" align="center">
      <img src="assets/pins_before_after.png" alt="RayLens 3D Sphere Brush and Pins" width="100%" /><br />
      <sub><b>3D Sphere Brush + Pin Passport Queue</b></sub>
    </td>
  </tr>
</table>
</details>

---

## 🎯 Why RayLens?

When collaborating with AI agents on 3D assets (Blender scripts, Meshy/Hunyuan outputs, procedural props, texture repairs, rigging), visual QA breaks down in three places:

1. **Engine Import Overhead:** Importing every draft `.fbx` or `.glb` into Unity/Unreal just to spot a dark UV seam, flipped normals, or broken Mixamo bone weights wastes minutes per iteration.
2. **Vague Text Feedback:** Saying *"fix the scratch on the upper-left side of the hull"* forces the AI to guess coordinates. With **RayLens**, you drop a **3D Sphere Brush** directly on the defect — the agent instantly receives the exact **3D world point**, **normal**, **sub-mesh name**, **UV `(u, v)`**, **top-left pixel `(px, py)` on `BaseColor.png`**, **`texelsPerMeter`**, and **estimated pixel brush radius**.
3. **Heavy Standalone Viewers & Bloated Context:** Heavy CAD suites live outside your IDE and don't talk to AI agents. RayLens ships as a **1.29 MiB** single-file CSP-strict WebGL2 MCP App (`ui://raylens/viewer.html`) with only **6 compact model-visible tools**, leaving your agent's context window clean.

> **Companion to [UnityGrab](https://github.com/stanislavzevatov/UnityGrab):** RayLens is the offline pre-import twin of UnityGrab and shares the exact same UV coordinate conventions (`uvHit.uvWrapped` bottom-left, `uvHit.baseColorPixelTopLeft` top-left PIL/OpenCV pixels, `texelsPerMeter`, and strict 3-section `pins.md` hygiene).

---

## ✨ Feature Overview

### 1. Multi-Format Loading, Fast-Start Cache & Live-Reload
- **Formats:** Native `.glb`, `.gltf` (`MeshoptDecoder`), `.fbx`, `.obj`, and `.stl`.
- **3-Tier Companion Asset Resolver (Zero Manual Setup):**
  - **Tier 1 (Unity `.mat` + `.meta` GUIDs):** Automatically parses sibling `Materials/*.mat` files and resolves Unity texture GUIDs across multi-material hulls and props.
  - **Tier 2 (Folder Heuristics):** Discovers maps in the model folder and sibling `Textures/` / `Maps/` directories (`BaseColor`/`Albedo`, `Normal`, `MaskMap`, `ORM`, `Metallic`, `Roughness`, `AO`, `Emission`).
  - **Tier 3 (Embedded + Companions):** Uses embedded textures, detects `LODs/` (`LOD0` / `LOD1` / `LOD2` quick switcher), and finds 2D concept art in `Refs/`.
- **Fast-Start Adaptive FBX Engine:**
  - Small static `.fbx` files load directly in **< 50 ms** via `FBXLoader`.
  - Heavy (`> 4 MiB`) or rigged/multi-clip animated `.fbx` files automatically convert once via local Blender CLI into a content-hashed `.glb` cache — shrinking 38 MB Mixamo FBX characters down to **~1.7–2.0 MB** (~20× faster streaming) while preserving every `Action` clip and skeleton bone. If Blender is not installed, RayLens transparently falls back to client-side `FBXLoader`.
- **Progressive Texture Tiers (`1K` / `2K` / `Native`) & Live-Reload:** Streams fast 2K GPU previews while preserving full original texture dimensions for UV pixel math. File watchers hot-reload edited textures or geometry on disk **while preserving your exact camera angle** (`preserveCameraView`).

### 2. Two-Way Human ↔ AI Visual Pinning (4 Modes)
- **`[1]` Point Pin:** Sub-millisecond `three-mesh-bvh` surface hit with exact barycentric UV & pixel math.
- **`[2]` 3D Sphere Brush:** Interactive 3D sphere on the mesh surface (scroll wheel adjusts real-world meter radius). Uses BVH `shapecast` to report `radiusMeters`, `radiusPxEstimated`, `affectedParts`, and `affectedTriangles` — ready for 3D texture healing scripts.
- **`[3]` Part Select:** Click any sub-mesh in a multi-part assembly to bind feedback to that exact hierarchy node.
- **`[4]` Screen Area Box:** Drag a 2D marquee rectangle over the viewport to capture a cropped region and every visible part inside it.
- **Pin Workflow & `BEFORE | AFTER` Verification:** Tag pins (`texture`, `geometry`, `uv`, `recolor`, `rig/anim`, `lighting`), click any pin to fly the camera back to its exact pose, attach open pins to Antigravity chat via `updateModelContext()`, click **Send to Agent** (`sendMessage()`), and inspect stitched **`BEFORE | AFTER`** comparisons once the agent calls `resolve_pin(..., status: "fixed", verify: true)`.

### 3. Geometry Diagnostics & Scale HUD
- **Render Modes:** `Lit PBR`, `Clay` (with toggleable **Normal Map in Clay** to inspect micro-relief without color), `Matcap` (studio reflection check for dents/pinching), `Unlit`, `UV Checker`, `Red-Backface` (bright-red flipped normals & holes), and `X-Ray`.
- **Wireframe Overlay:** Toggleable overlay or wireframe-only mode with opacity slider.
- **Scale & Metrics HUD:** Live triangle/vertex/sub-mesh/material counts, real-world `W × H × D` meters, floor grid, bounding box (`Bounds`), and a **`1.70 m` human silhouette** for instant proportion sanity checks.

### 4. Unity URP Lighting & Atmosphere Presets
- **`Unity URP Daylight`** *(default)*: Soft PCF directional sun + hemisphere sky/ground fill + `PMREMGenerator` `RoomEnvironment` + `ACESFilmic` / `AgX` tone mapping calibrated to closely match Unity URP Forward+.
- **4 Additional Presets:** `Sunset / Golden Hour`, `Night` *(moonlight for inspecting `Emission` maps)*, `Neutral Studio`, and `Overcast`.
- **Live Controls:** Sun azimuth/elevation, light intensity, exposure, shadows toggle, and background mode (`Theme`, `Dark`, `Light`, `Sky`).

### 5. Solo PBR Channels, Unity `MaskMap` Unpacker & 2D UV Inspector
- **Solo Channel on 3D Model:** `Lit` | `BaseColor` | `Normal` | `Metallic` | `Roughness` | `Smoothness` | `AO` | `Emission` | `UV`.
- **Automatic Unity `MaskMap` Decoding:** Unpacks RGBA `MaskMap` textures (`R = Metallic`, `G = AO`, `A = Smoothness → Roughness = 1 - A`) both into Three.js PBR slots and into individual preview cards inside the Texture Inspector.
- **2D Texture & UV Viewer:** Zoom & pan any map, overlay the mesh's **UV wireframe**, see all 3D pins projected onto UV space, and read live `(u, v)`, `(px, py)` top-left, and `RGB / HEX` values under your cursor.
- **2D Reference Split:** Open matched `Refs/` concept art alongside the live 3D model for 1-to-1 silhouette and color checks.

### 6. Multi-Part Outliner & Explode (0–100%)
- Browse the full mesh/part hierarchy with per-part triangle counts, visibility toggles (`Eye`), **Solo** isolation, and highlight-on-select.
- Drag the **`Explode (0%–100%)`** slider to smoothly expand assembly parts outward from the center and inspect internal seams, intersections, and hidden backfaces.

### 7. Animation Player & X-Ray Skeleton Overlay
- Auto-discovers all glTF/GLB and FBX clips (`THREE.AnimationMixer`) and opens the compact bottom transport bar automatically whenever clips or bones exist.
- Switch clips, Play/Pause (`Space`), scrub the timeline in seconds/frames, adjust speed (`0.25×` / `0.5×` / `1×` / `2×`), toggle `Loop` / `PingPong`, reset to **`Bind / T-Pose`**, and toggle the **X-Ray Skeleton / Bones Overlay** (`SkeletonHelper` + bone list).

### 8. Native Clean-Room Obsidian Prism Theme Sync
- Automatically adapts to Google Antigravity's native light/dark theme via SEP-1865 host tokens (`applyDocumentTheme` + `applyHostStyleVariables`).
- When the **[Obsidian Prism](https://github.com/stanislavzevatov)** visual workbench plugin is installed, RayLens syncs live across **3 layers** (SEP-1865 tokens + `postMessage` workbench bridge + read-only `fs.watch` on `config.json`) — matching all **4 palettes** (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), **5 accents** (`Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`), **3 corner scales**, Smoked Glass translucency, and narrow **`332px+`** `aux_pane` layouts.

---

## 🚀 Quick Start

### Requirements
- **Node.js 20+** and **npm 10+**
- *(Optional)* **Blender 4.0+** for Fast-Start `.fbx → .glb` caching of heavy/rigged FBX models (works without Blender via direct `FBXLoader`)

### Option A: Google Antigravity (Recommended — 1 Command)

```bash
git clone https://github.com/stanislavzevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

This builds `@raylens/shared`, the single-file `@raylens/viewer` (`~1.29 MiB`), and a standalone ESM `@raylens/server` bundle, then installs the self-contained plugin into `~/.gemini/config/plugins/raylens/` and verifies it via a standalone MCP smoke test.

Refresh MCP servers (or restart Antigravity), then either:
- Open **RayLens 3D** from the Antigravity side pane (`aux_pane`) or global apps menu, or
- Ask your agent: *"Open `path/to/model.fbx` in RayLens so I can review textures and drop pins."*

### Option B: Claude Desktop / Cursor / Any SEP-1865 MCP Host

Build the repository (`npm install && npm run build`), then add RayLens to your MCP config:

```json
{
  "mcpServers": {
    "raylens": {
      "command": "node",
      "args": [
        "/absolute/path/to/RayLens/packages/server/dist/index.js",
        "--workspace=/absolute/path/to/your/3d-project"
      ]
    }
  }
}
```

For full configuration options, environment variables, Fast-Start cache controls, and Obsidian Prism details, see **[docs/SETTINGS_GUIDE.md](docs/SETTINGS_GUIDE.md)**.

---

## 🛠️ Compact MCP Tool Surface

RayLens keeps AI context consumption minimal by exposing only **6 compact model-visible tools** (`<= 32 KB` outputs) while routing all binary geometry chunks, resized textures, polling heartbeats, and eager pin writes through **8 hidden `visibility: ["app"]` tools** (`< 1 MiB` per call):

| Model-Visible Tool | Purpose |
| :--- | :--- |
| `open_model` | Open a `.glb/.gltf/.fbx/.obj/.stl` model in the side pane (`{}` opens recent/workspace picker). Preserves camera on same-file reload. |
| `list_models` | Search workspace 3D assets with format, size, LOD/texture badges, and open pin counts. |
| `get_pins` | Fetch open review pins (`status: "open"` digest) or the full UV/3D JSON passport for a specific `pinId`. |
| `control_view` | Steer camera preset, render mode, solo PBR channel, lighting preset, `explode`, part visibility, animation clip/time, skeleton overlay, or fly to a pin. |
| `capture_view` | Capture a PNG screenshot of the live 3D viewport (or a specific angle/pin) into `.raylens/captures/`. |
| `resolve_pin` | Mark a pin `in_progress`, `fixed`, `approved`, or `wontfix`. Setting `status: "fixed", verify: true` automatically captures `AFTER` and stitches `BEFORE \| AFTER`. |

<details>
<summary>🔌 <strong>App-Only Tools (Hidden from LLM Context — <code>visibility: ["app"]</code>)</strong></summary>

- `app_fetch_asset_chunk` — Streams binary geometry in `<= 512 KB` base64 chunks.
- `app_fetch_texture` — Streams resized (`1K` / `2K` / `Native`) PBR maps and 2D references.
- `app_get_theme_sync` — Returns the clean-room Obsidian Prism theme profile.
- `app_poll_state` — Lightweight heartbeat for live file-watch reloads, theme updates, and queued `control_view` commands.
- `app_save_pin` / `app_update_pin` / `app_delete_pin` — Eager atomic persistence to `.raylens/pins.json`, `.raylens/pins.md`, `.raylens/captures/pin_XXX.json`, zoom crops, and `contact_sheet.png`.
- `app_save_pin_after` — Saves the `AFTER` snapshot and stitches side-by-side `BEFORE | AFTER` PNGs.

</details>

---

## ⌨️ Keyboard Shortcuts

| Key | Action |
| :--- | :--- |
| `1` / `2` / `3` / `4` | Toggle Pin Mode: **Point** / **3D Sphere Brush** / **Part Select** / **Screen Area Box** |
| `Scroll` *(in Sphere mode)* | Adjust 3D Sphere Brush radius in real-world meters |
| `W` | Toggle Wireframe Overlay |
| `C` | Toggle Lit PBR ↔ Clay (+ Normal Map) |
| `X` | Toggle X-Ray mode |
| `B` | Toggle Red-Backface (flipped normals check) |
| `G` | Toggle Floor Grid |
| `F` | Reset / Frame camera on model |
| `Space` | Play / Pause active animation clip |
| `Esc` | Cancel active pin mode or close open drawer |

---

## 🔒 Privacy, Security & Performance Guarantees

- **Zero External Network Calls:** `packages/viewer/dist/index.html` is **1.29 MiB** (`351 kB` gzip) with **0** `<script src>`, `<link href>`, or external URLs — verified in CI by `npm run bundle:check`.
- **100% Local-First:** Models, textures, and `.raylens/` review sessions never leave your machine.
- **Clean-Room MIT Licensing:** Every dependency is permissively licensed; Obsidian Prism integration uses strictly clean-room CSS variables, `postMessage`, and read-only JSON parsing (see [NOTICE.md](NOTICE.md)).
- **Strict Agent Session Hygiene:** `.raylens/pins.md` separates **🔴 TODO — Open Pins** from **🟡 Already Fixed by AI — DO NOT RE-FIX**, preventing AI agents from accidentally re-working resolved items.

---

## 🧩 Development & Verification

```bash
npm run typecheck       # Strict TypeScript check across shared, server, and viewer
npm run build           # Build all workspaces + single-file HTML bundle
npm test                # Vitest unit tests (UV math, Unity .mat resolver, PinStore, Prism) + MCP stdio E2E
npm run bundle:check    # Verify single-file HTML < 10 MiB and 0 external URLs
npm run security:check  # Zero-Leak hygiene check (no private paths or secrets)
```

Benchmark against your own local 3D asset library:

```bash
RAYLENS_TEST_ASSETS_DIR=/path/to/your/3d-assets node scripts/verify-local-assets.mjs
```

---

## 🗺️ Roadmap

- [x] Core MCP App (SEP-1865) single-file Three.js WebGL2 viewer (`< 1.3 MiB`)
- [x] 3-Tier Unity `.mat`/`.meta` GUID + PBR `MaskMap` unpacker + Fast-Start Blender `.fbx → .glb` cache
- [x] 4 Pin Modes (`three-mesh-bvh` 3D Sphere Brush, exact UV pixels, `BEFORE | AFTER`, `contact_sheet.png`)
- [x] Native clean-room Obsidian Prism 3-layer theme sync
- [ ] Optional server-side Draco (`KHR_draco_mesh_compression`) & KTX2 (`KHR_texture_basisu`) transcoding for offline CSP playback
- [ ] Morph target / BlendShape sliders alongside skeletal animations
- [ ] Side-by-side dual-model diff viewport (compare two `.glb`/`.fbx` revisions live in 3D)

---

## 🌐 Ecosystem & Author

Built by **Stanislav Zevatov** as part of a focused suite of open-source developer & AI-agent tools:

| Project | Role |
| :--- | :--- |
| **RayLens** *(this repo)* | Offline pre-import 3D WebGL model viewer & visual QA pinning MCP App |
| **[UnityGrab](https://github.com/stanislavzevatov/UnityGrab)** | In-engine Unity visual pinning & Human ↔ AI QA bridge (shared UV passport format) |
| **[SingAR](https://github.com/stanislavzevatov/SingAR)** | Local-first AR & creative media tooling |
| **[ReTypeR](https://github.com/stanislavzevatov/ReTypeR)** | Lightweight productivity & layout utility |

<div align="center">

💬 Updates & dev notes: **[t.me/vostr_dev](https://t.me/vostr_dev)** · Released under the **[MIT License](LICENSE)**

</div>
