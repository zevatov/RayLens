# Security Policy

## Local-First & Privacy Architecture

**RayLens** is built from the ground up as a **100% local-first, zero-telemetry** MCP App (SEP-1865):

- **Zero External Network Requests:** The single-file Three.js WebGL viewer (`ui://raylens/viewer.html`) runs inside the host's strict Content Security Policy (`default-src 'none'`) with zero CDN fetches, zero analytics, and zero external script/font links (enforced automatically in CI via `npm run bundle:check`).
- **Zero Cloud Uploads:** All 3D models (`.glb`, `.gltf`, `.fbx`, `.obj`, `.stl`), textures, 2D references, and `.raylens/` review captures stay strictly on your local filesystem.
- **Scoped File Access & Safe Path Validation:** Capture media resolution enforces path traversal containment within `.raylens/`, and Obsidian Prism theme synchronization opens `~/.gemini/config/plugins/obsidian-prism/config.json` strictly **read-only**.
- **No Shell Interpolation:** Optional local Blender CLI conversion invokes `execFile` directly with explicit argument arrays (never `exec` or shell string concatenation).

## Supported Versions

| Version | Supported |
| --- | --- |
| `0.1.x` | Yes |

## Reporting a Vulnerability

If you discover a security vulnerability (for example, path traversal in media/asset loading, CSP bypass, or command-argument handling):

1. **Do not** open a public GitHub issue with exploit details.
2. Report it privately via GitHub Security Advisories (**Security → Advisories → Report a vulnerability**) or contact the maintainer directly.
3. Include reproduction steps, affected file paths, and Node.js / host version details.

You will receive an acknowledgment within **48 hours** and a remediation plan or patch as soon as verified.
