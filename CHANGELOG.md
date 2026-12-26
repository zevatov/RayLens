# Changelog

All notable changes to **RayLens** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
