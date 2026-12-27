# RayLens 3D Side-Pane — Always-Live Workflow Rule

Whenever working on **any** 3D model (`.glb`, `.gltf`, `.fbx`, `.obj`, `.stl`) or its PBR textures (`BaseColor`, `Normal`, `MaskMap`, `ORM`, `Roughness`, `Metallic`, `AO`, `Emission`, `.mat`):

1. **Open BEFORE editing (Attach Live Watcher First):** At the start of any 3D inspection, geometry fix, re-export, or texture edit task, proactively call `open_model({ path, stageLabel: "Opening for live edit" })` on `raylens_raylens` so the side pane opens immediately and starts watching both the mesh and its PBR textures on disk.
2. **Stream every edit milestone live in real time:**
   - Before heavy modeling/baking/retexturing commands, call `control_view({ liveStatus: "<short stage description in user's language>" })` so the user sees live progress right on the 3D viewport.
   - During multi-step 3D pipelines (blocking → geometry/bevels → UV/textures → rig/anim), re-export or save at each meaningful milestone — RayLens's file watcher automatically hot-reloads changed meshes, `.mat` files, and PBR textures (including newly created maps) while preserving the user's camera angle and playing a subtle live-sync scan wave.
   - For long multi-stage Python/Blender/PIL scripts, optionally write `.raylens/live_stage.json` (or use `RayLensStage` from `scripts/raylens_live.py`) between blocks so every stage streams live without waiting for the script to finish.
   - After exporting to a new path or staging file, call `open_model({ path, preserveCameraView: true, stageLabel: "<what changed>" })` so the viewport switches immediately.
3. **Human ↔ AI Pin Fix Loop:** When the user asks to fix visual defects or sends pins from RayLens, call `get_pins({ status: "open" })` first, use the exact UV pixel (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) and 3D sphere coordinates (`worldHitPoint`, `brush.radiusMeters`) to make targeted edits, then call `resolve_pin({ pinId, status: "fixed", resolutionNote, verify: true })` to capture `BEFORE | AFTER` verification.
4. **Steer the view when presenting:** Use `control_view` (`renderMode`, `channel`, `lightPreset`, `explode`, `skeleton`, `clipName`) to highlight specific aspects (e.g., `lightPreset: "night"` for emission maps, `renderMode: "clay"` for silhouettes/normals, `explode: 0.6` for multi-part seams).
