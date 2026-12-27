# RayLens 3D Side-Pane Workflow Rule

When working on any 3D asset (`.glb`, `.gltf`, `.fbx`, `.obj`, `.stl`) or its PBR textures (`BaseColor`, `Normal`, `MaskMap`, `Emission`):

1. **Show live in the right side pane:** After creating, exporting, downloading (e.g. Blender/Meshy), or modifying a 3D model or texture, proactively call `open_model({ path })` on the `raylens_raylens` MCP server so the user sees the updated model immediately beside the chat (re-calling on the same path preserves the user's camera angle automatically). Ask the user to inspect it or drop 3D review pins.
2. **Stage-by-stage live preview in 3D workflows:** During multi-step 3D generation/editing pipelines, call `open_model({ path, preserveCameraView: true })` after each major milestone (blocking → sculpted/textured → rigged/animated) so the user can review progress in real time.
3. **Human ↔ AI Pin Fix Loop:** When the user asks to fix visual defects or sends pins from RayLens, call `get_pins({ status: "open" })` first, use the exact UV pixel (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) and 3D sphere coordinates (`worldHitPoint`, `brush.radiusMeters`) to make targeted edits, then call `resolve_pin({ pinId, status: "fixed", resolutionNote, verify: true })` to capture `BEFORE | AFTER` verification.
4. **Steer the view when presenting:** Use `control_view` (`renderMode`, `channel`, `lightPreset`, `explode`, `skeleton`, `clipName`) to highlight specific aspects (e.g. `lightPreset: "night"` for emission maps, `renderMode: "clay"` for silhouettes/normals, `explode: 0.6` for multi-part seams).
