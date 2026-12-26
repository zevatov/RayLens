---
name: raylens
description: Inspect 3D models (.glb, .gltf, .fbx, .obj, .stl) in the native Antigravity side pane, read human review pins with exact 3D/UV pixel passports, steer camera/lighting/explode/animations, and verify fixes with BEFORE | AFTER comparisons. Trigger whenever the user asks to preview, inspect, review, annotate, or visually verify 3D assets before engine import.
---

# RayLens — 3D Visual Review & Pinning Workflow

**RayLens** is a local-first Three.js WebGL MCP App (`ui://raylens/viewer.html`) designed as a compact, two-way **Human ↔ AI** visual QA bridge for 3D models before importing them into Unity, Unreal, or Godot.

## Compact Tool Surface (6 Model-Visible Tools)

1. `open_model` — Open a `.glb`, `.gltf`, `.fbx`, `.obj`, or `.stl` file in the side pane. Call with `{}` to browse workspace models or reopen the last model. Re-calling on the same path preserves the user's camera angle by default (`preserveCameraView: true`).
2. `list_models` — Search workspace 3D assets with format, size, LOD/texture badges, and open pin counts.
3. `get_pins` — Read `.raylens/` review pins (default: `status: "open"`, compact digest). Pass `pinId` for the full JSON passport (`worldHitPoint`, `worldHitNormal`, `uvHit.baseColorPixelTopLeft`, `uvHit.uvWrapped`, `texelsPerMeter`, `brush.radiusMeters`, `brush.radiusPxEstimated`, `camera`).
4. `control_view` — Steer the live viewport: `cameraPreset` (`front/back/left/right/top/iso`), `renderMode` (`lit/clay/matcap/unlit/uv_checker/backface/xray`), `channel` (`baseColor/normal/metallic/roughness/smoothness/ao/emission/uv`), `lightPreset` (`unity_urp/sunset/night/studio/overcast`), `explode` (`0..1`), `partVisibility`, `animationClip`, `animationTime`, `skeleton`, `focusPinId`.
5. `capture_view` — Save a PNG snapshot of the current live 3D view (or a specific `cameraPreset` / `pinId`) into `.raylens/captures/`.
6. `resolve_pin` — Update a pin's status (`in_progress`, `fixed`, `approved`, `wontfix`). When `status: "fixed"` and `verify: true`, RayLens flies the camera back to the pin's exact saved pose, captures an `AFTER` frame, and stitches `.raylens/captures/pin_XXX_compare.png` (`BEFORE | AFTER`).

## Standard Human ↔ AI Fix Loop

1. **Discover open work:** Call `get_pins({ status: "open" })` (never re-fix pins listed under `🟡 Already Fixed by AI` unless the user explicitly asks by ID).
2. **Inspect visual context:** Read `.raylens/contact_sheet.png` or the pin's `captures/pin_XXX_before.png` & `captures/pin_XXX_zoom.png` if needed.
3. **Use exact coordinates:**
   - **2D Image / PIL / OpenCV fixes:** Use `uvHit.baseColorPixelTopLeft` `(x, y)` on `uvHit.textures.baseColor` (origin top-left) and `brush.radiusPxEstimated` (or `round(brush.radiusMeters * uvHit.texelsPerMeter)`).
   - **Bottom-Left UV / Blender / Unity fixes:** Use `uvHit.uvWrapped` `(u, v)` (`V=0` bottom, `V=1` top) and `uvHit.baseColorPixelBottomLeft`.
   - **3D Geometry / Sphere heal fixes:** Use `worldHitPoint`, `worldHitNormal`, `brush.radiusMeters`, and `objectName` / `hierarchyPath`.
4. **Live-reload & verify:** Overwrite the texture or 3D file on disk — RayLens watches the file and hot-reloads it while preserving the camera view. Then call:
   ```json
   resolve_pin({ "pinId": "pin_001", "status": "fixed", "resolutionNote": "...", "verify": true })
   ```
5. **Visual sign-off:** Inspect the generated `BEFORE | AFTER` image and report concise results so the user can approve the pin in the side pane.

## Tips for Specific Inspection Tasks

- **Check Emission / Glow Maps:** `control_view({ lightPreset: "night" })` or `control_view({ channel: "emission" })`.
- **Check Normal Map & Silhouettes Without Albedo:** `control_view({ renderMode: "clay" })` (normal map stays active in clay mode by default).
- **Inspect Multi-Part Seams & Intersections:** `control_view({ explode: 0.65 })`.
- **Inspect Flipped Normals / Holes:** `control_view({ renderMode: "backface" })` (backfaces highlight bright red).
- **Check Rig & Mixamo Animations:** `control_view({ skeleton: true, animationClip: "Walking" })`.
