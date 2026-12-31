# RayLens

Local-first Three.js WebGL2 3D model viewer and visual QA pinning MCP App (`SEP-1865`) for Google Antigravity.

Inspect `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` models directly inside the Antigravity side panel, inline in chat, or as a native custom 3D file viewer before importing into Unity, Unreal, or Godot. Drop 3D review pins with exact UV pixel coordinates, stream live Blender/texture edits without losing your camera angle, and verify fixes side by side (`BEFORE | AFTER`).

## Features

- **Native 3D Surfaces:** Opens in the right side panel (`aux_pane` with shared `tabKey`), full-width from the left sidebar (`global`), inline inside chat (`preview_in_chat`), and automatically as a custom `file` viewer when clicking `.glb`, `.gltf`, `.fbx`, `.obj`, or `.stl` links.
- **PBR & Game Engine Asset Resolution:** Auto-resolves Unity `.mat` + `.meta` GUID bindings, mirrored `Models/ <-> Textures/Materials/Refs/` trees, embedded material slots (`Mat_* -> T_*`), unpacked Unity `MaskMap` channels (`R=Metallic`, `G=AO`, `A=Smoothness`), `LODs/`, and 2D concept references.
- **Real-Time Live Streaming:** Supports pre-mesh staging sessions before the first file lands on disk, hot-reloads geometry and PBR textures with camera pose preserved, and ships `scripts/raylens_live.py` (`RayLensLive`) for sub-second Blender stage previews.
- **Visual QA Pinning & UV Passports:** Four BVH-accelerated annotation modes — Point `[1]`, 3D Sphere Brush `[2]`, Part Select `[3]`, and Screen Area `[4]` — writing atomic `.raylens/` passports with exact `uvHit.baseColorPixelTopLeft`, `texelsPerMeter`, 3D sphere radius, contact sheets, and `BEFORE | AFTER` verification captures.
- **Viewport Diagnostics & Animation:** `Lit PBR`, `Clay` (+ Normal Map toggle), `Matcap`, `Unlit`, `UV Checker`, `Red-Backface`, `X-Ray`, Wireframe overlay, Solo PBR channel view, GPU-accelerated 2D Texture/UV Inspector, floating 2D **Ref** gallery drawer, auto-hidden physics colliders (`*_COL`/`UCX_*`), `Unity URP Daylight` + 4 lighting presets, Outliner + `Explode (0–100%)`, and Animation Mixer + Skeleton overlay.
- **Theme Sync:** Adapts automatically to Antigravity Light/Dark themes and syncs natively with Obsidian Prism palettes when installed.

## Requirements

- **Antigravity App** (uses Antigravity's built-in Node.js runtime — no separate Node.js install or API key required).
- **Optional:** Local **Blender 4.0+** for automatic `.fbx -> .glb` caching on heavy/rigged FBX models (falls back transparently to client-side `FBXLoader` when Blender is absent).

## Included Tools

| Tool | Purpose |
| --- | --- |
| `open_model` | Open a 3D model or start a pre-mesh live staging session in the side panel |
| `preview_in_chat` | Embed an interactive live 3D viewport inline in chat with a 1-click **Side Pane** dock button |
| `list_models` | Search workspace 3D files with sizes, texture/LOD/ref presence, and open pin counts |
| `get_pins` | Read open review pins and full 3D/UV pixel passports from `.raylens/` |
| `control_view` | Steer camera presets, render modes, solo PBR channels, lighting, explode, parts, animations, and live status |
| `capture_view` | Save a PNG viewport snapshot or `BEFORE \| AFTER` comparison image |
| `resolve_pin` | Mark a pin `in_progress`, `fixed`, `approved`, or `wontfix` with optional `BEFORE \| AFTER` verification |

*(Additional internal `visibility: ["app"]` tools handle chunked local mesh/texture streaming and pin persistence, plus the host-invoked custom `file` viewer for `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl`.)*

## Try It

- *"Open the latest 3D model in RayLens so I can inspect textures and drop review pins"*
- *"Read all open RayLens pins with UV pixel coordinates and fix the reported texture defects"*
- *"Show the rigged character in RayLens with skeleton overlay and cycle its animation clips"*

## Privacy & Data Handling

RayLens is **100% local-first** and runs strictly on your machine:

- **Zero network requests or telemetry:** The single-file HTML viewer (`~1.35 MiB`) contains zero external scripts, styles, or network endpoints and runs under Antigravity's strict default-deny CSP.
- **No silent installs or remote overrides:** Never downloads binaries or modifies external services. Review pins and screenshots are written only inside your active project's `.raylens/` folder, and plugin cache/recents stay inside `${PLUGIN_DATA}`.

## Support & Source

- Repository & Documentation: https://github.com/zevatov/RayLens
- Issues & Support: https://github.com/zevatov/RayLens/issues
- License: MIT
