# Changelog

All notable changes to **RayLens** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] — 2026-12-28

### Added
- **Pre-Mesh Live Staging Sessions (`open_model` at Step 0):** `open_model` now accepts planned target paths that do not exist yet on disk (plus optional `watchDir` and `autoShowReference`), immediately opening the Antigravity side pane with the 2D concept reference and live stage banner, watching for the first export, and auto-mounting the mesh live the instant it lands on disk.
- **Meshy-Style `RayLensLive` Blender Stage Streamer (`scripts/raylens_live.py`):** Added `RayLensLive` context manager (`with rl.stage("..."):`) that atomically exports lightweight geometry-only preview GLBs (`~0.5–1.5 MB`, `<0.3s`) after every modeling block and broadcasts `.raylens/live_stage.json` (`previewPath`, `referenceImage`, `texturesDir`, `stageSeq`) so users see 3D models take shape live stage-by-stage instead of waiting until the end of the dialog.
- **1-Click Floating `Ref` Gallery Drawer & Auto-Open 2D Reference:** Added a dedicated `Ref` button in `TopBar` that opens a floating overlay gallery drawer (zero WebGL canvas resize or scene reload, mutually exclusive with `Display` / `Maps` / `Parts` / `Pins`) listing all resolved 2D concept references stacked vertically with click-to-expand cursor-anchored GPU zoom/pan, plus project-wide `Docs/Concepts/` / `Concepts/` auto-discovery.
- **Native Custom 3D File Viewer (`type: "file"`), Shared `tabKey: "resourceUri"`, & Inline `preview_in_chat`:** Registered `app_view_file` for `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` so clicking any 3D file link in chat or `Overview > Files` opens RayLens directly in the right side pane (reading opaque `antigravity-file://` resources with automatic byte-size-verified upgrade to full workspace PBR textures, 2D refs, and pins); added `tabKey: "resourceUri"` on both `open_model` and `control_view` so they share and update one side-pane tab; added `preview_in_chat` to embed an interactive 480px live viewport inline in chat with a 1-click **Side Pane** dock button and offscreen `IntersectionObserver` poll pausing.
- **Auto-Hidden Game Physics Colliders & `COL (N)` Outliner Toggle:** Automatically detects standard Unity/Unreal/Godot collision hulls (`*_COL`, `*_Collider`, `*_Collision`, `UCX_*`, `UBX_*`, `USP_*`, `UCP_*`, `*-col*`), hides them by default so they never occlude visual geometry or skew bounds/polycounts, and provides a 1-click green `COL (N)` wireframe/translucent hull toggle in `Parts`.
- **Live Follow (`● Live`) Toggle & Cross-Tab Model Sync:** Added a `Live` toggle pill in `TopBar` (ON by default) backed by `pollState` `assetSwitched` + `sessionSeq` propagation so open `aux_pane` and `global` sidebar tabs switch instantly whenever the agent opens or promotes a model.

### Fixed
- **Relative `watchDir` / `referenceImage` / `texturesDir` Resolution Against Plugin CWD:** Fixed pre-mesh `open_model` calls that mixed an absolute `path` with relative `watchDir`/`referenceImage`/`texturesDir` — `projectRoot` is now anchored strictly to an explicit absolute path instead of resolving relative directories against the plugin's own install folder.
- **Zero-Lag 2D Texture Zoom/Pan & HUD Visual Polish:** Rewrote `TextureInspector` 2D view to bake the UV wireframe once onto a cached overlay canvas, run pan/zoom via GPU CSS `transform: translate3d/scale` inside `requestAnimationFrame` (zero Preact re-renders/canvas redraws), and sample pixel RGB/HEX from an in-memory array instead of GPU `getImageData` stalls; removed the redundant `2D Ref` tab from `Maps`; replaced the clipped circular orientation gizmo with a rounded-square dock and segmented the bottom HUD stats into readable micro-pills.
- **Glass & Untextured Material Cross-Slot Binding Guard:** Tightened `scoreMaterialMatch()` to require matching final distinctive tokens and blocked non-glass texture sets from binding onto glass material slots that merely share an asset prefix.
- **Cross-Tab Model Switch Freeze (`pollState` `assetId` mismatch):** Fixed `pollState` returning `assetChangeKind: 'none'` whenever an agent opened a different model while a RayLens tab was already open on an earlier model.
- **`open_model({})` & Watcher Rescan Reference Loss:** Opening the RayLens pane/tab via `open_model({})` or triggering a companion rescan no longer wipes explicitly passed `referenceImage`, `texturesDir`, or `liveStage` (also persisted in `${PLUGIN_DATA}/live_session.json` across server restarts, with real image `width`/`height` headers).
- **Mirrored Art Trees & Embedded Material PBR Binding:** Added mirrored `Models/ ↔ Textures/Materials/Refs/` directory discovery, Tier-3A-bis direct embedded material-slot matching (`Mat_*` → `T_*_BaseMap/NormalMap/MaskMap/EmissionMap` even before Unity `.mat` files exist), prefixed `.mat` `endsWith` + flat-color PBR material support, and Tier-2 QA/bake artifact filtering (`baked_*`, `qa_*`, `*_sheet*`).
- **Meshy-Speed Live Polling, 680 KB Chunking & Cross-Reload Texture Cache:** Replaced fixed 1400 ms polling with adaptive `250ms / 700ms / 1800ms` polling + 90 ms watcher debounce + fast `statSync` belt-and-suspenders detection for `.raylens/live_stage.json` (even when `.raylens/` is created mid-session), raised MCP chunks to 680 KB, cached external texture blobs across geometry stage reloads, and avoided redundant external texture re-downloads on self-contained GLBs while keeping disk hot-reload wired up.
- **Clean Antigravity Side-Pane Tool Metadata & Zero CSP WASM Errors:** Added read-only tool annotations on `open_model`/`control_view`, removed stray inline `resourceUri` metadata from `control_view`/`resolve_pin` so they drive the single open `aux_pane` without spawning duplicate chat cards, and removed eager WASM `MeshoptDecoder` instantiation that triggered strict CSP warnings.

## [0.2.0] — 2026-12-27

### Fixed
- **Strict Antigravity CSP Embedded GLB Textures (`ImageBitmapLoader` `fetch(blob:)` block):** Registered a CSP-safe `GLTFLoader` plugin (`RAYLENS_CSP_SAFE_IMAGE_LOADER`) that decodes embedded textures via `HTMLImageElement` (`TextureLoader`) instead of `fetch(blob:)`, fixing grey/untextured `.glb` models and empty `Maps` drawers inside Antigravity iframes.
- **Staging & Cross-Folder Texture Resolution (Tier-3 Project Index):** Added a fast cached project-wide `.mat`/`.meta` GUID + PBR texture index and working suffix stripping (`_wn`, `_fixed`, `_textured`, `_rigged`, `_mixamo`, `_class_a`, etc.), automatically resolving textures for models exported into staging folders (e.g., `_work/...`) or separate rig folders.
- **FBX Async Embedded Texture Decode & Unbound Maps Visibility:** Awaited embedded `FBXLoader` image decoding before cataloging `Maps`, kept all resolved manifest textures visible in `TextureInspector` with `Bound` / `Unbound` badges + 1-click **Apply** binding, replaced silent `catch {}` with surfaced warnings, avoided stripping embedded FBX textures when not all slots are externally bound, and passed unresized PNG/JPEG/WebP textures straight from disk without re-encoding bloat.
- **Persistent Plugin Data Directory:** Fixed `plugin/mcp_config.json` to use `--data-dir=${PLUGIN_DATA}` instead of `${DATA_DIR}` so `recent.json` and the GLB cache persist reliably across restarts.

### Added
- **Project-Scoped Recents & Smart File Picker Sorting:** Upgraded `recent.json` to track project root, timestamps, open counts, and `Agent` vs `User` attribution; redesigned `FilePickerModal` with `Recent (Project)` / `Project` / `All Recents` tabs, 7 sort modes (`Recently Opened`, `Recently Modified`, `Name A→Z / Z→A`, `Size`, `Most Open Pins`), format/attribute filter chips, and a live `LIVE` badge.
- **Meshy 3D IDE-Style Live Update Animation & Always-Live Agent Streaming:** Added `LiveSyncEffect.ts` (zero-idle-cost 650 ms GPU holographic scan-wave + Fresnel rim pulse on live geometry/texture reloads), floating Live Sync activity pill (`open_model({ stageLabel })`, `control_view({ liveStatus })`, and `.raylens/live_stage.json`), upgraded `AssetFileWatcher` to detect newly created textures and `.mat` files, added zero-dependency Python helper `scripts/raylens_live.py`, and strengthened `plugin/rules/AGENTS.md`.
- **Forward-Compatible Obsidian Prism Sync & Pure Antigravity Fallback:** Removed leftover purple fallback tokens in `:root` so `palette: "host"` renders 100% pure native Antigravity styling when Obsidian Prism is absent; added live CSS variable bridging for future unknown Obsidian Prism palettes/accents + an in-drawer **UI Theme** override selector (`Auto`, `Antigravity`, `Obsidian`, `Warm`, `Crystal`, `Alabaster`).
- **Redesigned Watertight Default Demo Model (`Optical Calibration Unit MK-II`):** Replaced the old Demo Probe with a closed-manifold industrial optical LiDAR calibration unit (machined chamfered pedestal, 3 beveled articulated stabilizer legs, closed solid LiDAR gimbal passing `Backface` with 0 holes, `1024×1024` Sobel Normal map + real unpacked Unity `MaskMap` + uniform UVs + paused-by-default `Gimbal_Scan` clip).

## [0.1.0] — 2026-04-14

### Added
- **MCP App (SEP-1865) Architecture:**
  - Single-file CSP-strict Three.js WebGL2 viewer (`ui://raylens/viewer.html`, ~1.29 MiB uncompressed / ~351 kB gzip, 0 external network URLs).
  - Compact 6-tool model-visible surface (`open_model`, `list_models`, `get_pins`, `control_view`, `capture_view`, `resolve_pin`) + 8 `visibility: ["app"]` binary/sync tools (`< 1 MiB` chunked transfer).
  - Ready-to-install Antigravity plugin bundle (`plugin/`, `scripts/install-plugin.sh`) supporting `aux_pane`, `global`, and `inline` entrypoints plus Claude Desktop and Cursor stdio compatibility.
- **Format Loading, Fast-Start Engine & Live-Reload:**
  - Native `.glb`, `.gltf` (Meshopt), `.fbx`, `.obj`, and `.stl` loading.
  - 3-tier PBR & Unity companion asset resolver: Unity `.mat` + `.meta` GUID bindings, sibling `Textures/` heuristics, embedded textures, `LODs/` (`LOD0`/`LOD1`/`LOD2` switcher), and 2D `Refs/` concept art.
  - Adaptive Fast-Start `.fbx → .glb` Blender CLI cache (compresses multi-clip rigged Mixamo FBX files up to ~20×) with automatic fallback to client-side `FBXLoader` when Blender is absent.
  - Progressive `1K / 2K / Native` texture quality tiers and debounced `fs.watch` live-reload preserving camera pose.
- **Two-Way Visual QA Pinning (UnityGrab-Compatible Passport):**
  - 4 annotation modes: `[1]` Point Pin, `[2]` 3D Sphere Brush (`three-mesh-bvh` shapecast + scroll-wheel radius), `[3]` Part Select, `[4]` Screen Area Marquee.
  - Exact UV `(u, v)` + Top-Left PIL `(px, py)` + Bottom-Left Unity `(px, py)` + `texelsPerMeter` + `radiusPxEstimated` passport calculation (`flipY` aware for glTF vs FBX/OBJ).
  - Atomic `.raylens/` storage (`pins.json`, strict 3-section `pins.md`, per-pin JSON passports, 2× zoom crops, 2-column `contact_sheet.png`, and `BEFORE | AFTER` verification stitching).
  - Live Antigravity chat integration via `app.updateModelContext()` and `app.sendMessage()`.
- **Viewport Diagnostics, Unity URP Lighting, Textures, Outliner & Animation:**
  - Display modes: `Lit PBR`, `Clay + Normal Map`, `Matcap`, `Unlit`, `UV Checker`, `Red-Backface`, `X-Ray`, plus configurable `Wireframe Overlay` and `HUD` (`W × H × D`, tris/verts/meshes/mats, Bounds, `1.70 m` human scale silhouette).
  - Lighting presets: `Unity URP Daylight` (ACES Filmic / AgX + PMREM RoomEnvironment + soft PCF shadows), `Sunset`, `Night` (emission showcase), `Neutral Studio`, `Overcast`, plus sun azimuth/elevation, exposure, and background controls.
  - Solo PBR Channel inspection on 3D + 2D Texture & Map Inspector with Unity `MaskMap` auto-unpacking (`Metallic (R)`, `AO (G)`, `Smoothness (A) → Roughness (1-A)`), UV wireframe overlay, pin markers on UV, pixel/HEX cursor probe, and 2D Reference split view.
  - Interactive Outliner (visibility, solo isolate, tri counts) + `Explode (0–100%)` slider.
  - Animation player (`AnimationMixer` clip switcher, play/pause, timeline scrubber, speed `0.25×–2×`, Loop/PingPong, Bind/T-Pose reset) + X-Ray Skeleton/Bones overlay.
- **Native Clean-Room Obsidian Prism Theme Sync:**
  - 3-layer automatic synchronization (SEP-1865 host CSS tokens + `postMessage` live workbench bridge + read-only `config.json` watcher) across all 4 palettes (`Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`), 5 accents (`Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`), 3 corner scales, Smoked Glass, and narrow `332px+` `aux_pane` layouts.
