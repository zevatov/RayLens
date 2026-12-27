<div align="center">

🌐 **English** · **[Русский](README.ru.md)**

<br />

<img src="assets/hero_banner.png" alt="RayLens — Native 3D WebGL Viewer & Visual Review MCP App" width="100%" />

<br /><br />

[![MCP Apps](https://img.shields.io/badge/MCP_Apps-SEP--1865-7c72ff?style=for-the-badge)](https://modelcontextprotocol.io)
[![Three.js](https://img.shields.io/badge/Three.js-WebGL2-049ef4?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org)
[![License](https://img.shields.io/badge/License-MIT-38d4c2?style=for-the-badge)](LICENSE)
[![Local-First](https://img.shields.io/badge/100%25_Local--First-Zero_Telemetry-10b981?style=for-the-badge)](SECURITY.md)
[![Obsidian Prism](https://img.shields.io/badge/Obsidian_Prism-Synced-9a88ff?style=for-the-badge)](https://github.com/RMvdesi/obsidian-prism)
[![Hosts](https://img.shields.io/badge/Works_With-Antigravity_%C2%B7_Claude_%C2%B7_Cursor-2a2f45?style=for-the-badge)](#-quick-start)

**A lightweight, local-first 3D WebGL model viewer and live visual QA pinning bridge directly inside the Google Antigravity side pane.**
<br />
Inspect `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` models *before* importing them into your game engine — watch AI edits stream live with a holographic scan-wave, unpack Unity `MaskMap` channels, explode multi-part assemblies, scrub Mixamo animations, drop 3D sphere review pins with exact UV `(px, py)` pixel passports, and verify fixes **BEFORE | AFTER** from the exact same camera pose.

[Quick Start](#-quick-start) · [Live Demos](#-live-viewport-demos) · [Features](#-feature-overview) · [Obsidian Prism Sync](#-obsidian-prism-theme-sync) · [MCP Tools](#-compact-mcp-tool-surface) · [Settings Guide](docs/SETTINGS_GUIDE.md) · [Русская версия](README.ru.md)

</div>

---

## 🎬 Live Viewport Demos

<div align="center">

**Live-Sync Scan-Wave, Inspection Modes & 3D Sphere Pinning** *(Live-Sync Wave → Unity URP Daylight → Clay + Normal → Wireframe → Night Emission → `[2]` 3D Sphere Brush → Pin Drawer)*

<img src="assets/demo-workflow.gif" alt="RayLens live-sync holographic scan-wave, 3D inspection modes, 3D sphere brush, and pin drawer workflow" width="840" />

</div>

<br />

<table>
  <tr>
    <td width="62%" align="center" valign="top">
      <strong>Explode (0–100%), Outliner &amp; Texture/MaskMap UV Inspector</strong><br /><br />
      <img src="assets/demo-textures-explode.gif" alt="RayLens explode slider, part outliner, animation scrubbing, and 2D texture/UV inspector" width="100%" />
    </td>
    <td width="38%" align="center" valign="top">
      <strong><a href="https://github.com/RMvdesi/obsidian-prism">Obsidian Prism</a> Sync + Native Antigravity (440px Side Pane)</strong><br /><br />
      <img src="assets/demo-prism-themes.gif" alt="RayLens live Obsidian Prism theme sync across Obsidian Dark, Warm Charcoal, Daylight Crystal, Warm Alabaster, and Native Antigravity" width="100%" />
    </td>
  </tr>
</table>

<details>
<summary>📸 <strong>View High-Resolution Static Screenshots</strong> (Overview + UI Theme Switcher, Texture &amp; UV Inspector, 3D Sphere Pinning)</summary>
<br />
<table>
  <tr>
    <td width="33%" align="center">
      <img src="assets/viewport_overview.png" alt="RayLens Viewport Overview" width="100%" /><br />
      <sub><b>Unity URP Daylight + Display Drawer + UI Theme + HUD</b></sub>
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

When collaborating with AI agents on 3D assets (Blender scripts, Meshy/Hunyuan outputs, procedural props, PBR texture repairs, rigging), visual QA breaks down in three places:

1. **Engine Import Overhead:** Importing every draft `.fbx` or `.glb` into Unity/Unreal just to spot a dark UV seam, flipped normals, or broken Mixamo bone weights wastes minutes per iteration.
2. **Vague Text Feedback:** Saying *"fix the scratch on the upper-left side of the hull"* forces the AI to guess coordinates. With **RayLens**, you drop a **3D Sphere Brush** directly on the defect — the agent instantly receives the exact **3D world point**, **normal**, **sub-mesh name**, **UV `(u, v)`**, **top-left pixel `(px, py)` on `BaseColor.png`**, **`texelsPerMeter`**, and **estimated pixel brush radius**.
3. **Heavy Standalone Viewers & Bloated Context:** Heavy CAD suites live outside your IDE and don't talk to AI agents. RayLens ships as a **1.35 MiB** single-file CSP-strict WebGL2 MCP App (`ui://raylens/viewer.html`) with **0 FPS idle drain** and only **6 compact model-visible tools**, keeping your agent's context window clean.

> 💡 **Working with 3D inside Unity too?** Check out **[UnityGrab](https://github.com/zevatov/unity-grab)** — our sister open-source UPM package (*"React Grab + Agentation for Unity 3D & uGUI"*). Use **RayLens** to inspect, live-stream, and QA raw `.glb` / `.fbx` / `.obj` assets *before* engine import, and **[UnityGrab](https://github.com/zevatov/unity-grab)** to pin 3D props, colliders, URP shaders, and uGUI widgets directly inside Unity Play Mode (`[F9]`) and Scene View (`[Shift+G]`). Both share the exact same UV `(px, py)` pixel passport (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) and closed-loop **`BEFORE | AFTER`** verification workflow.

---

## ✨ Feature Overview

### 1. Multi-Format Loading, Tier-3 Texture Resolver & Fast-Start Cache
- **Formats:** Native `.glb`, `.gltf` (`MeshoptDecoder`), `.fbx`, `.obj`, and `.stl` — with a **CSP-safe embedded GLB/FBX texture loader** (`HTMLImageElement` instead of `fetch(blob:)`) so textures render reliably inside strict Antigravity iframes.
- **3-Tier Zero-Setup PBR & Unity Asset Resolver:**
  - **Tier 1 (Unity `.mat` + `.meta` GUIDs):** Automatically parses sibling `Materials/*.mat` files and resolves Unity texture GUIDs across multi-material hulls and props.
  - **Tier 2 (Folder & Working-Copy Heuristics):** Discovers maps in the model folder and sibling `Textures/` / `Maps/` directories (`BaseColor`/`Albedo`, `Normal`, `MaskMap`, `ORM`, `Metallic`, `Roughness`, `AO`, `Emission`), automatically stripping working suffixes like `_wn`, `_fixed`, `_textured`, `_rigged`, `_mixamo`, `_class_a`.
  - **Tier 3 (Cached Project-Wide Index + Companions):** Even when a model is exported into a staging or work folder away from its materials, RayLens scans the project's `.mat`/`.meta` index automatically, discovers `LODs/` (`LOD0` / `LOD1` / `LOD2` quick switcher), and locates 2D concept art in `Refs/`.
- **Fast-Start Adaptive FBX Engine:**
  - Small static `.fbx` files load directly in **< 50 ms** via `FBXLoader`.
  - Heavy (`>= 4 MiB`) or rigged/multi-clip animated `.fbx` files convert once via local Blender CLI into a content-hashed `.glb` cache — shrinking 38 MB Mixamo FBX characters down to **~1.7–2.0 MB** (~20× faster streaming) while preserving every `Action` clip and skeleton bone. Without Blender, RayLens transparently falls back to client-side `FBXLoader`.
- **Progressive Texture Tiers (`1K` / `2K` / `Native`):** Streams fast 2K GPU previews (with raw disk pass-through when no downscaling is needed) while computing UV pixels against full native disk dimensions.

### 2. Always-Live AI Streaming & Holographic Scan-Wave
- **Watch Edits Happen in Real Time:** RayLens watches the active mesh, its sibling texture/material folders (including newly created maps), and `.raylens/live_stage.json` — hot-reloading every agent milestone **while preserving your exact camera angle** (`preserveCameraView`).
- **Meshy-Style Live-Sync Scan-Wave (0 FPS Idle Cost):** Each geometry or texture update plays a crisp 650 ms GPU holographic scan-wave + Fresnel rim pulse alongside a floating stage badge (`Live · ...` / `Synced · ...`), then immediately settles back to **0 idle renders**.
- **Built-in Python Streaming Helper:** Bundled [`scripts/raylens_live.py`](scripts/raylens_live.py) lets Blender/PIL/Python asset pipelines stream stage progress (`RayLensStage`) with zero external dependencies, paired with a proactive Antigravity agent rule (`plugin/rules/AGENTS.md`).

### 3. Project-Scoped Recents & Smart File Picker
- Click the top-left model pill to switch between **`Recent (Project)`**, **`Project`** (full workspace scan), and **`All Recents`**.
- **7 Sort Modes:** `Recently Opened`, `Recently Modified`, `Name (A → Z)`, `Name (Z → A)`, `Size (Largest)`, `Size (Smallest)`, and `Most Open Pins`.
- Filter by format (`GLB`, `FBX`, `OBJ`, `STL`) or attributes (`Textured`, `LODs`, `Pinned`), with live **`LIVE`** and **`Agent`** attribution badges showing which assets your AI agent opened recently.

### 4. Two-Way Human ↔ AI Visual Pinning (4 Modes)
- **`[1]` Point Pin:** Sub-millisecond `three-mesh-bvh` surface hit with exact barycentric UV & pixel math.
- **`[2]` 3D Sphere Brush:** Interactive 3D sphere on the mesh surface (scroll wheel adjusts real-world meter radius). Uses BVH `shapecast` to report `radiusMeters`, `radiusPxEstimated`, `affectedParts`, and `affectedTriangles` — ready for 3D texture healing scripts.
- **`[3]` Part Select:** Click any sub-mesh in a multi-part assembly to bind feedback to that exact hierarchy node.
- **`[4]` Screen Area Box:** Drag a 2D marquee rectangle over the viewport to capture a cropped region and every visible part inside it.
- **Pin Workflow & `BEFORE | AFTER` Verification:** Tag pins (`texture`, `geometry`, `uv`, `recolor`, `rig/anim`, `lighting`), click any pin to fly the camera back to its exact pose, attach open pins to Antigravity chat via `updateModelContext()`, click **Send to Agent** (`sendMessage()`), and inspect stitched **`BEFORE | AFTER`** comparisons once the agent calls `resolve_pin(..., status: "fixed", verify: true)`.

### 5. Geometry Diagnostics, Unity URP Lighting & Scale HUD
- **Render Modes:** `Lit PBR`, `Clay` (with toggleable **Normal Map in Clay** to inspect micro-relief without color), `Matcap` (studio reflection check for dents/pinching), `Unlit`, `UV Checker` (crisp 1024×1024 labeled checker grid), `Red-Backface` (bright-red flipped normals & holes), and `X-Ray`.
- **Wireframe Overlay:** Toggleable overlay or wireframe-only mode with opacity slider.
- **Unity URP Lighting Presets:** **`Unity URP Daylight`** *(default: soft PCF sun + hemisphere fill + `PMREMGenerator` `RoomEnvironment` + `ACESFilmic` / `AgX`)*, plus `Sunset / Golden Hour`, `Night` *(moonlight for `Emission` maps)*, `Neutral Studio`, and `Overcast`, with live azimuth/elevation, intensity, exposure, shadows, and background controls.
- **Scale & Metrics HUD:** Live triangle/vertex/sub-mesh/material counts, real-world `W × H × D` meters, floor grid, bounding box (`Bounds`), and a **`1.70 m` human silhouette** for instant proportion sanity checks.

### 6. Solo PBR Channels, Unity `MaskMap` Unpacker & 2D UV Inspector
- **Solo Channel on 3D Model:** `Lit` | `BaseColor` | `Normal` | `Metallic` | `Roughness` | `Smoothness` | `AO` | `Emission` | `UV`.
- **Automatic Unity `MaskMap` Decoding:** Unpacks RGBA `MaskMap` textures (`R = Metallic`, `G = AO`, `A = Smoothness → Roughness = 1 - A`) both into Three.js PBR slots and into individual preview cards inside the Texture Inspector. Every discovered map stays visible with `Bound` / `Unbound` badges and a 1-click **Apply** button.
- **2D Texture & UV Viewer:** Zoom & pan any map, overlay the mesh's **UV wireframe**, see all 3D pins projected onto UV space, and read live `(u, v)`, `(px, py)` top-left, and `RGB / HEX` values under your cursor.
- **2D Reference Split:** Open matched `Refs/` concept art alongside the live 3D model for 1-to-1 silhouette and color checks.

### 7. Multi-Part Outliner, Explode (0–100%), Animations & Skeleton
- **Outliner & Explode:** Browse the full mesh/part hierarchy with per-part triangle counts, visibility toggles (`Eye`), **Solo** isolation, highlight-on-select, and a smooth **`Explode (0%–100%)`** slider to inspect internal seams and intersections.
- **Animation Player & X-Ray Skeleton:** Auto-discovers glTF/GLB and FBX clips (`THREE.AnimationMixer`, **paused by default** to save GPU/battery until you press Play), with clip selector, timeline scrubber, speed (`0.25×` / `0.5×` / `1×` / `2×`), `Loop` / `PingPong`, **`Bind / T-Pose`** reset, and X-Ray **Skeleton / Bones Overlay**.

---

## 🎨 Obsidian Prism Theme Sync

RayLens is **natively synchronized with [Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** *(Optical UI & Motion Suite for Google Antigravity by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism))* — so whenever you change your visual style in Obsidian Prism, RayLens restyles itself live to match your workspace.

- **Instant 3-Layer Live Sync (Clean-Room MIT):**
  1. **SEP-1865 Host Tokens** (`applyDocumentTheme` + `applyHostStyleVariables`)
  2. **Live `postMessage` Workbench Bridge** (zero-latency switching + dynamic CSS variable bridging for future Obsidian Prism palettes and accents)
  3. **Read-Only `config.json` Watcher** (`~/.gemini/config/plugins/obsidian-prism/config.json`)
- **Full Style Coverage:** Mirrors all **4 Obsidian Prism themes** (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), **5 accents** (`Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`), **3 corner scales** (`Sharp`, `Balanced`, `Soft`), Smoked Glass translucency, Reduced Motion, and narrow **`332px+`** `aux_pane` layouts.
- **Pure Native Antigravity Fallback + Manual Override:** Don't have Obsidian Prism installed? RayLens automatically renders in **100% pure native Antigravity styling** (neutral host tokens, zero leftover purple accents, zero warnings). You can also switch styles manually anytime via **Display → UI Theme** (`Auto`, `Antigravity`, `Obsidian`, `Warm`, `Crystal`, `Alabaster`).

---

## 🚀 Quick Start

### Requirements
- **Node.js 20+** and **npm 10+**
- *(Optional)* **Blender 4.0+** for Fast-Start `.fbx → .glb` caching of heavy/rigged FBX models (works without Blender via direct `FBXLoader`)

### Option A: Google Antigravity (Recommended — 1 Command)

```bash
git clone https://github.com/zevatov/RayLens.git
cd RayLens
npm install
./scripts/install-plugin.sh
```

This builds `@raylens/shared`, the single-file `@raylens/viewer` (`~1.35 MiB`), and a standalone ESM `@raylens/server` bundle, then installs the self-contained plugin (including `rules/AGENTS.md`, `skills/raylens/SKILL.md`, and `scripts/raylens_live.py`) into `~/.gemini/config/plugins/raylens/` and verifies it via a standalone MCP smoke test.

Refresh MCP servers (or restart Antigravity), then either:
- Open **RayLens 3D** from the Antigravity side pane (`aux_pane`) or global apps menu (opens with the built-in watertight **Optical Calibration Unit MK-II** demo model so you can explore every tool immediately), or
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

For full configuration options, environment variables, Fast-Start cache controls, Python live-stage streaming, and Obsidian Prism details, see **[docs/SETTINGS_GUIDE.md](docs/SETTINGS_GUIDE.md)**.

---

## 🛠️ Compact MCP Tool Surface

RayLens keeps AI context consumption minimal by exposing only **6 compact model-visible tools** (`<= 32 KB` outputs) while routing binary geometry chunks, resized textures, project recents, live heartbeats, and eager pin writes through **9 hidden `visibility: ["app"]` tools** (`< 1 MiB` per call):

| Model-Visible Tool | Purpose |
| :--- | :--- |
| `open_model` | Open a `.glb/.gltf/.fbx/.obj/.stl` model in the side pane (`{}` opens recent/workspace picker). Supports `stageLabel`, `texturesDir`, `loaderMode`, and `preserveCameraView`. |
| `list_models` | Search workspace 3D assets with format, size, LOD/texture badges, and open pin counts. |
| `get_pins` | Fetch open review pins (`status: "open"` digest) or the full UV/3D JSON passport for a specific `pinId`. |
| `control_view` | Steer camera preset, render mode, solo PBR channel, lighting preset, `explode`, part visibility, animation clip/time, skeleton overlay, `liveStatus` pill, or fly to a pin. |
| `capture_view` | Capture a PNG screenshot of the live 3D viewport (or a specific angle/pin) into `.raylens/captures/`. |
| `resolve_pin` | Mark a pin `in_progress`, `fixed`, `approved`, or `wontfix`. Setting `status: "fixed", verify: true` automatically captures `AFTER` and stitches `BEFORE \| AFTER`. |

<details>
<summary>🔌 <strong>App-Only Tools (Hidden from LLM Context — <code>visibility: ["app"]</code>)</strong></summary>

- `app_fetch_asset_chunk` — Streams binary geometry in `<= 512 KB` base64 chunks.
- `app_fetch_texture` — Streams resized (`1K` / `2K` / `Native`) PBR maps (with raw pass-through when unresized) and 2D references.
- `app_get_theme_sync` — Returns the clean-room Obsidian Prism / host theme profile.
- `app_poll_state` — Lightweight heartbeat for live file-watch reloads, `.raylens/live_stage.json` updates, theme sync, and queued `control_view` commands.
- `app_list_workspace_files` — Returns `projectRecentModels`, `allRecentModels`, and workspace 3D assets with open pin counts.
- `app_open_model` — Opens a model directly from the File Picker UI while recording user-vs-agent recents attribution.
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

- **Zero External Network Calls:** `packages/viewer/dist/index.html` is **1.35 MiB** (`368 kB` gzip) with **0** `<script src>`, `<link href>`, or external URLs — verified in CI by `npm run bundle:check`.
- **On-Demand Rendering (0 FPS Idle):** Three.js only renders when orbiting, playing an animation, or running the 650 ms live-sync scan-wave — keeping GPU and battery usage at zero while idle.
- **100% Local-First:** Models, textures, and `.raylens/` review sessions never leave your machine.
- **Clean-Room MIT Licensing:** Every dependency is permissively licensed; interoperability with **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** uses strictly clean-room CSS variables, `postMessage`, and read-only JSON parsing (see [NOTICE.md](NOTICE.md)).
- **Strict Agent Session Hygiene:** `.raylens/pins.md` separates **🔴 TODO — Open Pins** from **🟡 Already Fixed by AI — DO NOT RE-FIX**, preventing AI agents from accidentally re-working resolved items.

---

## 🧩 Development & Verification

```bash
npm run build           # Build shared, viewer (single-file HTML), and server
npm run typecheck       # Strict TypeScript check across shared, server, and viewer
npm test                # Vitest unit tests (UV math, Tier 1-3 resolver, PinStore, Prism, recents) + MCP stdio E2E
npm run bundle:check    # Verify single-file HTML < 10 MiB and 0 external URLs
npm run security:check  # Zero-Leak hygiene check (no private paths or secrets)
```

Benchmark against your own local 3D asset library:

```bash
RAYLENS_TEST_ASSETS_DIR=/path/to/your/3d-assets node scripts/verify-local-assets.mjs
```

---

## 🗺️ Roadmap

- [x] Core MCP App (SEP-1865) single-file Three.js WebGL2 viewer (`~1.35 MiB`, strict CSP, 0 FPS idle)
- [x] 3-Tier Unity `.mat`/`.meta` GUID + project-wide staging texture resolver + `MaskMap` unpacker + Fast-Start Blender `.fbx → .glb` cache
- [x] 4 Pin Modes (`three-mesh-bvh` 3D Sphere Brush, exact UV pixels, `BEFORE | AFTER`, `contact_sheet.png`)
- [x] Always-Live streaming with Meshy-style holographic scan-wave, `scripts/raylens_live.py`, and Project-Scoped Recents + 7-mode sorting
- [x] Forward-compatible clean-room **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** 3-layer sync + pure native Antigravity fallback + UI Theme switcher
- [ ] Optional server-side Draco (`KHR_draco_mesh_compression`) & KTX2 (`KHR_texture_basisu`) transcoding for offline CSP playback
- [ ] Morph target / BlendShape sliders alongside skeletal animations
- [ ] Side-by-side dual-model diff viewport (compare two `.glb`/`.fbx` revisions live in 3D)

---

## 🌐 Ecosystem, Credits & Author

Built by **[Stanislav Zevatov](https://github.com/zevatov)** as part of a focused suite of local-first open-source developer & AI-agent tools:

| Project | Role |
| :--- | :--- |
| **RayLens** *(this repo)* | Offline pre-import 3D WebGL model viewer, live agent preview & visual QA pinning MCP App |
| **[UnityGrab](https://github.com/zevatov/unity-grab)** | **Companion Unity 3D & uGUI tool** — in-engine visual pinning, exact UV pixel raycasting & `BEFORE \| AFTER` QA bridge for Unity 2022.3+ / Unity 6 |
| **[SingAR](https://github.com/zevatov/SingAR)** | Native voice input, dictation & vibe-coding assistant for macOS (local Whisper + Metal) |
| **[ReTypeR](https://github.com/zevatov/ReTypeR)** | Native macOS smart keyboard layout switcher (`ghbdtn` → `привет`, 100% offline) |

**Theme Ecosystem Partner:**
- 🎨 **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism) — Optical UI & Motion Suite for Google Antigravity. RayLens syncs live with Obsidian Prism themes, accents, and corner styles out of the box.

<div align="center">

💬 Updates & dev notes: **[t.me/vostr_dev](https://t.me/vostr_dev)** · Released under the **[MIT License](LICENSE)**

</div>
