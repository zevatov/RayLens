---
name: raylens
description: Inspect 3D models (.glb, .gltf, .fbx, .obj, .stl) in the native Antigravity side pane, stream live geometry and PBR texture edits in real time (even before the first mesh exists on disk), read human review pins with exact 3D/UV pixel passports, steer camera/lighting/explode/animations, and verify fixes with BEFORE | AFTER comparisons. Trigger whenever the user asks to create, model, preview, inspect, edit, review, annotate, or visually verify 3D assets before engine import.
license: MIT
compatibility: Runs locally using Antigravity's bundled Node.js runtime (Node.js 20+). Optional Blender 4.0+ enables FBX-to-GLB caching.
---

# RayLens — Live 3D Visual Review & Pinning Workflow

**RayLens** is a local-first Three.js WebGL MCP App (`ui://raylens/viewer.html`) designed as a fast, two-way **Human ↔ AI** live viewport and visual QA bridge for 3D models before importing them into Unity, Unreal, or Godot.

## Compact Tool Surface (7 Model-Visible Tools + Custom 3D File Viewer)

1. `open_model` — Open a `.glb`, `.gltf`, `.fbx`, `.obj`, or `.stl` file **or start a pre-mesh live session** (planned output `path` does not need to exist yet!) in the right side pane (`aux_pane` with `tabKey: "resourceUri"`) and left sidebar (`global`). Accepts `path`, `referenceImage`, `texturesDir`, `watchDir`, `stageLabel`, `autoShowReference`, and `preserveCameraView`. Auto-resolves Unity `.mat`/`.meta` GUIDs, mirrored `Models/ ↔ Textures/` trees, embedded material slots (`Mat_*` → `T_*`), `Docs/Concepts/` 2D refs, LODs, animations, and review pins. Calling `{}` reopens the active live session cleanly without losing references.
2. `preview_in_chat` — Render an interactive live RayLens 3D viewport **directly inline inside the chat stream** (guaranteed visible even if the side panel is closed) with a 1-click **Side Pane** dock button. Call with `{}` to embed the active live session.
3. `list_models` — Search workspace 3D assets with format, size, LOD/texture badges, and open pin counts.
4. `get_pins` — Read `.raylens/` review pins (default: `status: "open"`, compact digest). Pass `pinId` for the full JSON passport (`worldHitPoint`, `worldHitNormal`, `uvHit.baseColorPixelTopLeft`, `uvHit.uvWrapped`, `texelsPerMeter`, `brush.radiusMeters`, `brush.radiusPxEstimated`, `camera`).
5. `control_view` — Steer the live viewport (shares the same `aux_pane` tab via `tabKey: "resourceUri"`): `cameraPreset`, `renderMode`, `channel`, `lightPreset`, `explode`, `isolatePart`, `clipName`, `clipTime`, `playing`, `skeleton`, `focusPinId`, and `liveStatus`.
6. `capture_view` — Save a PNG snapshot of the current live 3D view (or a specific `preset` / `pinId`) into `.raylens/captures/`.
7. `resolve_pin` — Update a pin's status (`in_progress`, `fixed`, `approved`, `wontfix`). When `status: "fixed"` and `verify: true`, RayLens flies the camera back to the pin's exact saved pose, captures an `AFTER` frame, and stitches `.raylens/captures/pin_XXX_compare.png` (`BEFORE | AFTER`).

> **Native Custom File Viewer (`type: "file"`):** RayLens registers for `.glb`, `.gltf`, `.fbx`, `.obj`, and `.stl` files. Clicking any `[model.fbx](file:///...)` link in chat or in `Overview > Files` opens **RayLens 3D directly in the right side pane beside the chat** and automatically upgrades workspace files with external PBR textures, 2D refs, and review pins.

## Live Streaming Protocol (Meshy-Style Real-Time Edits)

1. **Open at Step 0 (even pre-mesh):** Call `open_model({ path: "/abs/path/to/asset.fbx", referenceImage: "/abs/path/to/ref.png", texturesDir: "/abs/path/to/Textures", watchDir: "/abs/path/to/_work", stageLabel: "Stage 0 · Starting build" })` BEFORE generating meshes or textures. The side pane opens right beside chat showing the 2D reference and live progress.
2. **Stream every Blender stage live (never wait until final export):**
   The bundled `scripts/raylens_live.py` helper lives in `<plugin-root>/scripts/` (typically `~/.gemini/config/plugins/raylens/scripts` or `.agents/plugins/raylens/scripts`):
   ```python
   import pathlib, sys
   for p in [
       pathlib.Path.home() / ".gemini/config/plugins/raylens/scripts",
       pathlib.Path(".agents/plugins/raylens/scripts"),
   ]:
       if (p / "raylens_live.py").exists():
           sys.path.insert(0, str(p))
           break
   from raylens_live import RayLensLive

   rl = RayLensLive(
       model="Assets/Models/asset.fbx",
       preview_glb="_work/asset_live.glb",
       ref="Docs/Concepts/asset_ref.png",
       textures_dir="Assets/Textures/Asset",
   )
   with rl.stage("Stage 1/3 · Primary blocking"):
       build_blocking()
   with rl.stage("Stage 2/3 · Secondary details & bevels"):
       build_details()
   with rl.stage("Stage 3/3 · UVs & final materials"):
       apply_materials()
   ```
   Each stage exports a lightweight geometry-only GLB (`~1 MB`, `<0.3s`) while RayLens automatically binds & caches external PBR textures from `texturesDir` and plays the holographic scan-wave with camera preserved.
3. **Instant texture hot-swap:** Overwriting any PBR map (`BaseColor`, `Normal`, `MaskMap`, `Emission`) in `Textures/` hot-reloads straight onto the live 3D mesh in `<0.3s` without rebuilding geometry.

## Standard Human ↔ AI Pin Fix Loop

1. **Discover open work:** Call `get_pins({ status: "open" })` (never re-fix already-fixed pins unless explicitly asked by ID).
2. **Inspect visual context:** Read `.raylens/contact_sheet.png` or the pin's `captures/pin_XXX_before.png` & `captures/pin_XXX_zoom.png` if needed.
3. **Use exact coordinates:**
   - **2D Image / PIL / OpenCV fixes:** Use `uvHit.baseColorPixelTopLeft` `(x, y)` on `uvHit.textures.baseColor` (origin top-left) and `brush.radiusPxEstimated`.
   - **Bottom-Left UV / Blender / Unity fixes:** Use `uvHit.uvWrapped` `(u, v)` (`V=0` bottom, `V=1` top) and `uvHit.baseColorPixelBottomLeft`.
   - **3D Geometry / Sphere heal fixes:** Use `worldHitPoint`, `worldHitNormal`, `brush.radiusMeters`, and `objectName` / `hierarchyPath`.
4. **Verify:** After live-reloading the fix, call:
   ```json
   resolve_pin({ "pinId": "pin_001", "status": "fixed", "resolutionNote": "...", "verify": true })
   ```
5. **Visual sign-off:** Inspect the stitched `BEFORE | AFTER` image and report concise results so the user can approve the pin in the side pane.
