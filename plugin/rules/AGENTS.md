# RayLens 3D Side-Pane — Always-Live Workflow Rule

Whenever working on **any** 3D model (creating a brand-new asset from scratch, editing an existing `.glb`/`.gltf`/`.fbx`/`.obj`/`.stl`, or painting/baking PBR textures `BaseColor`, `Normal`, `MaskMap`, `ORM`, `Roughness`, `Metallic`, `AO`, `Emission`, `.mat`):

1. **Open IMMEDIATELY at Step 0 — EVEN BEFORE the first 3D file exists on disk:**
   - As soon as a 3D modeling, concept-to-3D, geometry fix, or texturing task starts (or as soon as a 2D concept reference exists/is approved), call `open_model` on `raylens_raylens` right away so the native side pane opens beside the chat immediately:
     ```json
     open_model({
       "path": "<planned or existing model path .glb/.fbx>",
       "referenceImage": "<2D concept/ref image if available>",
       "texturesDir": "<external PBR textures folder if known>",
       "watchDir": "<staging folder where preview exports land>",
       "stageLabel": "<short status in user's language>"
     })
     ```
   - `open_model` natively supports planned output paths that do not exist yet — it immediately displays the 2D reference and live progress in the side pane and auto-mounts the 3D mesh the instant the first stage exports.

2. **Stream EVERY modeling milestone live (Meshy-style — NEVER wait until the end of the dialog!):**
   - For multi-step Blender Python scripts (`blender --background --python ...`), ALWAYS import `RayLensLive` from `~/.gemini/config/plugins/raylens/scripts/raylens_live.py` and wrap each logical construction phase (e.g. `1/4 Blocking` → `2/4 Details` → `3/4 Interior/Parts` → `4/4 UVs & Materials`) in `with rl.stage("<stage in user's language>"):`.
   - Each `with rl.stage(...)` block automatically exports a lightweight (~1 MB, `<0.3s`) geometry GLB and updates `.raylens/live_stage.json` so the user watches the 3D asset take shape live in real time while preserving their camera angle.
   - Keep external PBR textures in `Textures/` (passed via `texturesDir` or standard mirrored `Art/Textures/...` folders) — RayLens binds and caches them across geometry reloads and hot-reloads edited maps in `<0.3s` without re-exporting a 30 MB packed GLB.
   - Before heavy standalone shell/texture commands, call `control_view({ liveStatus: "<short stage description in user's language>" })`.

3. **Human ↔ AI Pin Fix Loop:**
   - When the user asks to fix visual defects or sends pins from RayLens, call `get_pins({ status: "open" })` first, use exact UV pixel coordinates (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) and 3D sphere coordinates (`worldHitPoint`, `brush.radiusMeters`) for targeted fixes, then call `resolve_pin({ pinId, status: "fixed", resolutionNote, verify: true })` to capture `BEFORE | AFTER` verification.

4. **Steer the view when presenting:**
   - Use `control_view` (`cameraPreset`, `renderMode`, `channel`, `lightPreset`, `explode`, `skeleton`, `clipName`) to highlight specific aspects (`lightPreset: "night"` for emission, `renderMode: "clay"` for silhouette/normals, `explode: 0.6` for multi-part seams).
