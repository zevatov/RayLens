# RayLens 3D Side-Pane — Always-Live Workflow Rule

Whenever working on **any** 3D model (creating a brand-new asset from scratch, editing an existing `.glb`/`.gltf`/`.fbx`/`.obj`/`.stl`, or painting/baking PBR textures `BaseColor`, `Normal`, `MaskMap`, `ORM`, `Roughness`, `Metallic`, `AO`, `Emission`, `.mat`):

1. **Open IMMEDIATELY at Step 0 — EVEN BEFORE the first 3D file exists on disk:**
   - As soon as a 3D modeling, concept-to-3D, geometry fix, or texturing task starts (or as soon as a 2D concept reference exists/is approved), call `open_model` on `raylens_raylens` with **absolute paths** right away so the live session and side pane (`aux_pane`, shared via `tabKey: "resourceUri"`) start immediately:
     ```json
     open_model({
       "path": "/abs/path/to/model.fbx",
       "referenceImage": "/abs/path/to/concept.png",
       "texturesDir": "/abs/path/to/Textures",
       "watchDir": "/abs/path/to/live_staging",
       "stageLabel": "<short status in user's language>"
     })
     ```
   - `open_model` natively supports planned output paths that do not exist yet — it immediately displays the 2D reference and live progress and auto-mounts the 3D mesh the instant the first stage exports.
   - **Guarantee instant visibility in chat + 1-click Right Side Pane launch:**
     - Call `preview_in_chat({})` once at the start of a new model (or when presenting a completed milestone) so an interactive live 3D viewport renders **directly inline in the chat** with a 1-click **Side Pane** dock button — even if the host's side panel is currently closed.
     - Whenever a `.glb`/`.gltf`/`.fbx`/`.obj`/`.stl` file exists on disk, include a clickable `[ModelName.fbx](file:///abs/path/to/ModelName.fbx)` link in your reply: RayLens registers as Antigravity's native custom `file` viewer for 3D extensions, so clicking the link opens **RayLens 3D directly in the right side pane beside the chat** (with auto-upgraded external PBR textures, 2D refs, and pins).

2. **Stream EVERY modeling milestone live (never wait until the end of the dialog):**
   - For multi-step Blender Python scripts (`blender --background --python ...`), import `RayLensLive` from the bundled `scripts/raylens_live.py` helper (under `~/.gemini/config/plugins/raylens/scripts` or `.agents/plugins/raylens/scripts`) and wrap each logical construction phase (e.g. `1/4 Blocking` → `2/4 Details` → `3/4 Interior/Parts` → `4/4 UVs & Materials`) in `with rl.stage("<stage in user's language>"):`.
   - Each `with rl.stage(...)` block automatically exports a lightweight (~1 MB, `<0.3s`) geometry GLB and updates `.raylens/live_stage.json` so the user watches the 3D asset take shape live in real time while preserving their camera angle.
   - Keep external PBR textures in `Textures/` (passed via `texturesDir` or standard mirrored `Art/Textures/...` folders) — RayLens binds and caches them across geometry reloads and hot-reloads edited maps in `<0.3s` without re-exporting a 30 MB packed GLB.
   - Before heavy standalone shell/texture commands, call `control_view({ liveStatus: "<short stage description in user's language>" })`.

3. **Human ↔ AI Pin Fix Loop:**
   - When the user asks to fix visual defects or sends pins from RayLens, call `get_pins({ status: "open" })` first, use exact UV pixel coordinates (`uvHit.baseColorPixelTopLeft`, `texelsPerMeter`) and 3D sphere coordinates (`worldHitPoint`, `brush.radiusMeters`) for targeted fixes, then call `resolve_pin({ pinId, status: "fixed", resolutionNote, verify: true })` to capture `BEFORE | AFTER` verification.

4. **Steer the view when presenting:**
   - Use `control_view` (`cameraPreset`, `renderMode`, `channel`, `lightPreset`, `explode`, `skeleton`, `clipName`) to highlight specific aspects (`lightPreset: "night"` for emission, `renderMode: "clay"` for silhouette/normals, `explode: 0.6` for multi-part seams). Both `open_model` and `control_view` share the same single side-pane tab (`tabKey: "resourceUri"`).
