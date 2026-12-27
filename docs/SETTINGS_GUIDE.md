<div align="center">

**English** · **[Русский](SETTINGS_GUIDE.ru.md)** · [← Back to README](../README.md)

</div>

# RayLens — Configuration, Fast-Start & Theme Guide

This guide documents every CLI flag, environment variable, Fast-Start FBX caching option, `.raylens/` storage detail, and **Obsidian Prism** theme integration setting in **RayLens**.

---

## 1. CLI Flags & Environment Variables

The RayLens MCP server (`packages/server/dist/index.js` or installed `dist/server/index.mjs`) supports both `--flag=value` and `--flag value` syntax:

| CLI Flag | Environment Variable | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `--workspace <dir>` | `RAYLENS_WORKSPACE` | `process.cwd()` | Default root directory scanned by `list_models` and `open_model({})`. |
| `--data-dir <dir>` | `RAYLENS_CACHE_DIR` | `<os.tmpdir()>/raylens-cache` | Persistent directory for Fast-Start `.fbx → .glb` cache (`glb/`) and structured `recent.json`. In Antigravity plugins, passed via `${PLUGIN_DATA}`. |
| `--viewer-html <path>` | `RAYLENS_VIEWER_HTML` | Auto-resolved `dist/viewer/index.html` | Override the single-file viewer bundle path (handy for live Vite watch dev). |
| — | `RAYLENS_BLENDER_PATH` | Auto-detected OS path | Explicit path to the `blender` executable used for Fast-Start `.fbx → .glb` caching. |
| — | `RAYLENS_PLUGIN_DIR` | `~/.gemini/config/plugins/raylens` | Target directory used by `./scripts/install-plugin.sh`. |

---

## 2. Fast-Start FBX Loading Modes (`loaderMode`)

When calling `open_model({ path, loaderMode })`, you can choose how `.fbx` models are delivered:

| Mode | Behavior | Best For |
| :--- | :--- | :--- |
| `auto` *(default)* | Small static FBX (`< 4 MiB`, no rig/animation markers) stream directly via `FBXLoader` (`< 50 ms`). Heavy (`>= 4 MiB`) or rigged/animated FBX files convert once into a content-hashed `.glb` via local Blender CLI (`~20×` smaller, multi-Action NLA export). Falls back to `FBXLoader` if Blender is not installed. | Everyday work across props, modular vehicles, and Mixamo characters. |
| `glb_cache` | Forces Blender `.fbx → .glb` cache conversion regardless of file size (still falls back gracefully if Blender is absent). | Testing multi-clip FBX animations or validating glTF parity. |
| `direct_fbx` | Always streams the raw `.fbx` directly to Three.js `FBXLoader` without invoking Blender. | Debugging raw FBX material slots or comparing direct loader behavior. |

> **Cache Invalidation:** Cache keys hash `(realpath, mtimeMs, byteSize, hasExternalTextures)`. Modifying the source `.fbx` on disk automatically invalidates the cached `.glb` and triggers live-reload.

---

## 3. Texture Quality Tiers & Unity `MaskMap` Resolution

### Progressive Quality Tiers
In the viewer's TopBar or Display Drawer, toggle between **`1K`**, **`2K`** *(default)*, and **`Native`**:
- `1K` / `2K` resize oversized 4K/8K textures server-side (via native `sharp` when available) for instant GPU upload and low VRAM usage.
- **UV Pixel Accuracy Is Always 1:1 Native:** Even when previewing at `1K` or `2K`, `uvHit.baseColorSize`, `uvHit.baseColorPixelTopLeft`, and `uvHit.texelsPerMeter` are always computed against the **original full-resolution texture dimensions on disk**.

### 3-Tier Texture Discovery Priority
1. **Unity `.mat` + `.meta` GUIDs:** Parses sibling `Materials/*.mat` YAML files (`_BaseMap`, `_MainTex`, `_BumpMap`, `_MaskMap`, `_EmissionMap`, etc.) and maps 32-char GUIDs from `*.meta` files inside `Textures/`.
2. **Folder & Working-Suffix Heuristics:** Matches suffixes (`_BaseColor`, `_Albedo`, `_Normal`, `_MaskMap`, `_ORM`, `_Metallic`, `_Roughness`, `_Smoothness`, `_AO`, `_Emission`) in the model directory and sibling `Textures/` or `Maps/` directories — automatically stripping working-copy suffixes (`_wn`, `_fixed`, `_textured`, `_rigged`, `_mixamo`, `_class_a`, etc.).
3. **Cached Project-Wide Index + Embedded & Companions:** Falls back to a cached project-wide `.mat`/`.meta`/texture index for staging exports located outside their final material folder, decodes embedded glTF/FBX maps via CSP-safe `HTMLImageElement`, discovers `LODs/*_LOD1/2.*`, and matches 2D references in `Refs/`. You can also override texture lookup explicitly with `open_model({ path, texturesDir })`.

### Unity `MaskMap` Channel Mapping
| MaskMap Channel | Decoded Meaning | Three.js PBR Slot |
| :--- | :--- | :--- |
| **R** (Red) | Metallic | `metalnessMap` |
| **G** (Green) | Ambient Occlusion | `aoMap` |
| **A** (Alpha) | Smoothness | `roughnessMap` (`1 - A`) |

---

## 4. `.raylens/` Storage & Pin Passport Contract

Pins are eagerly persisted atomically inside `<projectRoot>/.raylens/` (zero data loss if the side pane closes):

```text
.raylens/
├── pins.json                     # Canonical collection + active session metadata
├── pins.md                       # Strict 3-section AI digest (🔴 TODO vs 🟡 Already Fixed)
├── contact_sheet.png             # 2-column visual overview of all pending pins
├── archive.jsonl                 # Archived approved/wontfix pins
└── captures/
    ├── pin_001.json              # Full per-pin UV/3D passport (UnityGrab & PIL compatible)
    ├── pin_001_before.png        # Viewport frame when the pin was created
    ├── pin_001_zoom.png          # 2x centered zoom crop around the hit point
    ├── pin_001_after.png         # Captured automatically on resolve_pin(..., verify: true)
    └── pin_001_compare.png       # Stitched side-by-side BEFORE | AFTER verification PNG
```

### UV Coordinate Convention (PIL / OpenCV / Unity / Blender Parity)
- `uvHit.uvWrapped`: Canonical **Bottom-Left** UV in `[0, 1)` (`V = 0` bottom, `V = 1` top), matching Unity, Blender, `UnityGrab`, and Python texture-healing scripts. For glTF/GLB (`flipY = false`), RayLens automatically flips raw V (`1 - rawV`) before storing canonical UV.
- `uvHit.baseColorPixelTopLeft`: Exact `(px, py)` pixel in **Top-Left** image space (`py = H - 1 - floor(v * H)`), ready for PIL / Pillow / OpenCV / Photoshop.
- `uvHit.baseColorPixelBottomLeft`: Exact `(px, py)` pixel in **Bottom-Left** space.
- `brush.radiusPxEstimated`: `round(brush.radiusMeters * uvHit.texelsPerMeter)`.

---

## 5. Obsidian Prism Theme Sync

RayLens includes **clean-room native theme synchronization** with **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism) (MIT-safe; zero GPL code copied):

1. **Layer 1 (SEP-1865 Host Context):** Listens to `app.onhostcontextchanged` and applies `applyDocumentTheme()` + `applyHostStyleVariables()`.
2. **Layer 2 (Live Workbench Bridge):** Listens to `window.postMessage` (`theme-change` and `ag-prism-workbench-sync`) for zero-latency switching and bridges live CSS custom properties dynamically for forward compatibility with future Obsidian Prism versions.
3. **Layer 3 (Read-Only Config Sync):** Server watches `~/.gemini/config/plugins/obsidian-prism/config.json` strictly read-only and mirrors:
   - **4 Palettes:** `Obsidian Dark`, `Warm Charcoal`, `Daylight Crystal`, `Warm Alabaster`
   - **5 Accents:** `Follow`, `Cobalt`, `Iris`, `Amber`, `Mono`
   - **3 Corner Scales:** `Sharp`, `Balanced`, `Soft`
   - **Surface & Layout:** Smoked Glass translucency, Reduced Motion respect, and responsive narrow `aux_pane` layout down to `332px`.

If Obsidian Prism is not installed, RayLens falls back cleanly to **100% pure native Antigravity styling** (`data-palette="host"`) with zero warnings. You can also override the theme manually inside the viewer via **Display → UI Theme** (`Auto`, `Antigravity`, `Obsidian`, `Warm`, `Crystal`, `Alabaster`).

---

## 6. Live Stage Streaming (`scripts/raylens_live.py`)

For multi-step Python / Blender / PIL asset scripts, you can stream real-time progress stages into the RayLens side pane using the bundled zero-dependency helper [`scripts/raylens_live.py`](../scripts/raylens_live.py):

```python
from raylens_live import RayLensStage

with RayLensStage("Assets/Models/hero.glb", "Stage 1/2 · Refining bevels", kind="geometry"):
    # ... export updated .glb/.fbx ...
    pass

with RayLensStage("Assets/Models/hero.glb", "Stage 2/2 · Updating BaseColor", kind="texture"):
    # ... save updated BaseColor.png ...
    pass
```

RayLens watches `.raylens/live_stage.json` alongside the model and texture folders, displaying the live status pill and triggering the holographic scan-wave automatically on each reload.
