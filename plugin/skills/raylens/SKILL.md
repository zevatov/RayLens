---
name: raylens
description: Inspect 3D models (.glb, .gltf, .fbx, .obj, .stl) in the native Antigravity side pane, stream live geometry and PBR texture edits in real time, read human review pins with exact 3D/UV pixel passports, steer camera/lighting/explode/animations, and verify fixes with BEFORE | AFTER comparisons. Trigger whenever the user asks to preview, inspect, edit, review, annotate, or visually verify 3D assets before engine import.
---

# RayLens — Live 3D Visual Review & Pinning Workflow

**RayLens** is a local-first Three.js WebGL MCP App (`ui://raylens/viewer.html`) designed as a compact, two-way **Human ↔ AI** live viewport and visual QA bridge for 3D models before importing them into Unity, Unreal, or Godot.

## Compact Tool Surface (6 Model-Visible Tools)

1. `open_model` — Open a `.glb`, `.gltf`, `.fbx`, `.obj`, or `.stl` file in the side pane. Auto-resolves local Unity `.mat`/`.meta` GUIDs, sibling PBR textures, and project-wide texture sets (even for staging exports in `_work/`). Supports optional `stageLabel`, `texturesDir`, `referenceImage`, and `preserveCameraView` (default `true` on same file). Call with `{}` to reopen the last model or browse project-scoped recent models.
2. `list_models` — Search workspace 3D assets with format, size, LOD/texture badges, and open pin counts.
3. `get_pins` — Read `.raylens/` review pins (default: `status: "open"`, compact digest). Pass `pinId` for the full JSON passport (`worldHitPoint`, `worldHitNormal`, `uvHit.baseColorPixelTopLeft`, `uvHit.uvWrapped`, `texelsPerMeter`, `brush.radiusMeters`, `brush.radiusPxEstimated`, `camera`).
4. `control_view` — Steer the live viewport: `cameraPreset`, `renderMode`, `channel`, `lightPreset`, `explode`, `isolatePart`, `clipName`, `clipTime`, `playing`, `skeleton`, `focusPinId`, and `liveStatus` (displays a live stage badge while editing).
5. `capture_view` — Save a PNG snapshot of the current live 3D view (or a specific `preset` / `pinId`) into `.raylens/captures/`.
6. `resolve_pin` — Update a pin's status (`in_progress`, `fixed`, `approved`, `wontfix`). When `status: "fixed"` and `verify: true`, RayLens flies the camera back to the pin's exact saved pose, captures an `AFTER` frame, and stitches `.raylens/captures/pin_XXX_compare.png` (`BEFORE | AFTER`).

## Live Streaming Protocol (Meshy-Style Real-Time Edits)

1. **Open first:** Call `open_model({ path, stageLabel: "Initial preview" })` before modifying a model or its textures so the side pane opens and `AssetFileWatcher` attaches.
2. **Broadcast active stage:** Call `control_view({ liveStatus: "Sculpting hull vents…" })` before running heavy Blender/Python edits, or write `.raylens/live_stage.json` via `RayLensStage` (`scripts/raylens_live.py`) inside multi-step scripts.
3. **Overwrite to hot-reload:** Saving the mesh, `.mat`, or any PBR texture (`BaseColor`, `Normal`, `MaskMap`, `Emission` — including newly generated maps) automatically triggers a live reload with preserved camera and a holographic scan-wave sweep.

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
