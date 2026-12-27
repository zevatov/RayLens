# Third-Party Notices & Attributions

**RayLens** is licensed under the **MIT License** (see [LICENSE](LICENSE)).

This project builds on outstanding open-source libraries, each retaining its respective permissive license:

- **Three.js** (`three`) — MIT License — 3D WebGL2 renderer, loaders (`GLTFLoader`, `FBXLoader`, `OBJLoader`, `STLLoader`, `MeshoptDecoder`), `RoomEnvironment`, `AnimationMixer`, `SkeletonHelper`.
- **three-mesh-bvh** (`three-mesh-bvh`) — MIT License — Accelerated BVH raycasting and 3D sphere shapecasting.
- **Model Context Protocol SDK & MCP Apps** (`@modelcontextprotocol/sdk`, `@modelcontextprotocol/ext-apps`) — MIT License — MCP stdio transport and SEP-1865 interactive UI host bridge.
- **glTF-Transform** (`@gltf-transform/core`, `extensions`, `functions`) — MIT License — Fast server-side glTF/GLB metadata inspection.
- **Khronos glTF Validator** (`gltf-validator`) — Apache-2.0 License — Optional GLB structure diagnostics.
- **Preact** (`preact`) & **Lucide** (`lucide-preact`) — MIT / ISC Licenses — Lightweight UI shell and icons.
- **sharp** (`sharp`) & **pngjs** (`pngjs`) — Apache-2.0 / MIT Licenses — Local image resizing, zoom cropping, `BEFORE | AFTER` stitching, and contact sheets.
- **Zod** (`zod`) — MIT License — Schema validation.

## Clean-Room Theme Interoperability Notice

RayLens provides native visual interoperability with **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)** (by [`RMvdesi`](https://github.com/RMvdesi/obsidian-prism)) strictly via clean-room methods (SEP-1865 host CSS custom properties, public `window.postMessage` theme events, and read-only JSON preference parsing of `config.json`). Zero source code, stylesheets, or assets from Obsidian Prism are copied or redistributed in this repository.
