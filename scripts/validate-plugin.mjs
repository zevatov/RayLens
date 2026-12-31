#!/usr/bin/env node
/**
 * RayLens — Antigravity Marketplace Plugin Validator
 * Enforces https://antigravity.google/schemas/v1/plugin.json and
 * https://antigravity.google/docs/build-plugins pre-publish rules.
 */
import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_MANIFEST_KEYS = new Set([
  '$schema',
  'name',
  'displayName',
  'display_name',
  'description',
  'version',
  'disabled',
  'logo',
  'suggestedPrompts',
  'suggested_prompts',
  'skills',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'extensions',
]);

const FORBIDDEN_BRAND_PREFIX = /^(?:antigravity|gemini|claude|cursor)\b/i;
const KEBAB_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const LOGO_REL_RE = /^(?![A-Za-z][A-Za-z0-9+.-]*:)(?!\/)\S.*\.([Pp][Nn][Gg]|[Ss][Vv][Gg]|[Jj][Pp][Ee]?[Gg]|[Ww][Ee][Bb][Pp])$/;

const args = process.argv.slice(2);
const strict = args.includes('--strict');
const portable = args.includes('--portable');
const targetArg = args.find((a) => !a.startsWith('-'));
const pluginDir = path.resolve(targetArg || path.join(process.cwd(), 'plugin'));

const errors = [];
const warnings = [];
const notes = [];

function err(file, msg) {
  errors.push({ severity: 'error', file, message: msg });
}
function warn(file, msg) {
  warnings.push({ severity: 'warning', file, message: msg });
}
function note(file, msg) {
  notes.push({ severity: 'note', file, message: msg });
}

if (!fs.existsSync(pluginDir) || !fs.statSync(pluginDir).isDirectory()) {
  console.error(`FAIL: Plugin directory not found: ${pluginDir}`);
  process.exit(1);
}

// 1. Manifest location & JSON validation
const manifestPath = fs.existsSync(path.join(pluginDir, '.antigravity-plugin', 'plugin.json'))
  ? path.join(pluginDir, '.antigravity-plugin', 'plugin.json')
  : path.join(pluginDir, 'plugin.json');
const manifestRel = path.relative(pluginDir, manifestPath);

if (!fs.existsSync(manifestPath)) {
  err('plugin.json', 'Missing required plugin.json manifest');
} else {
  let m;
  try {
    m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    err(manifestRel, `Invalid JSON: ${e.message}`);
  }

  if (m && typeof m === 'object' && !Array.isArray(m)) {
    for (const k of Object.keys(m)) {
      if (!ALLOWED_MANIFEST_KEYS.has(k)) {
        warn(manifestRel, `Unknown top-level key "${k}" (not in official v1 schema)`);
      }
    }

    if (m.$schema !== 'https://antigravity.google/schemas/v1/plugin.json') {
      warn(manifestRel, 'Missing recommended "$schema": "https://antigravity.google/schemas/v1/plugin.json"');
    }

    if (typeof m.name !== 'string' || !KEBAB_RE.test(m.name)) {
      err(manifestRel, `Invalid "name": "${m.name}" (must be lowercase kebab-case ^[a-z0-9]+(-[a-z0-9]+)*$)`);
    } else if (FORBIDDEN_BRAND_PREFIX.test(m.name)) {
      err(manifestRel, `Plugin "name" must not start with Antigravity/Gemini/Claude/Cursor: "${m.name}"`);
    }

    if (typeof m.displayName !== 'string' || !m.displayName.trim()) {
      warn(manifestRel, 'Missing required Marketplace field "displayName"');
    } else {
      if (FORBIDDEN_BRAND_PREFIX.test(m.displayName)) {
        err(manifestRel, `"displayName" must not start with Antigravity/Gemini/Claude/Cursor: "${m.displayName}"`);
      }
      if (/\b(?:plugin|mcp)\s*$/i.test(m.displayName)) {
        warn(manifestRel, `"displayName" should omit trailing "Plugin" or "MCP": "${m.displayName}"`);
      }
    }

    if (typeof m.version !== 'string' || !SEMVER_RE.test(m.version)) {
      warn(manifestRel, `Invalid or missing SemVer "version": "${m.version}"`);
    }

    if (typeof m.description !== 'string' || !m.description.trim()) {
      warn(manifestRel, 'Missing required Marketplace field "description"');
    } else if (m.description.length > 180) {
      warn(manifestRel, `"description" is ${m.description.length} chars (120-160 chars recommended for Marketplace cards)`);
    } else if (m.description.length < 40) {
      warn(manifestRel, `"description" is very short (${m.description.length} chars)`);
    }

    if (typeof m.logo !== 'string' || !LOGO_REL_RE.test(m.logo)) {
      warn(manifestRel, `Invalid or missing relative "logo" path: "${m.logo}"`);
    } else {
      const logoAbs = path.resolve(pluginDir, m.logo);
      if (!logoAbs.startsWith(pluginDir + path.sep) || !fs.existsSync(logoAbs)) {
        err(manifestRel, `Bundled logo file not found inside plugin: "${m.logo}"`);
      } else if (m.logo.toLowerCase().endsWith('.svg')) {
        const svg = fs.readFileSync(logoAbs, 'utf8');
        const vb = svg.match(/viewBox=["']\s*0\s+0\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*["']/);
        if (vb && Number(vb[1]) !== Number(vb[2])) {
          warn(m.logo, `SVG logo viewBox is not 1:1 square (${vb[1]}x${vb[2]})`);
        }
      }
    }

    if (!Array.isArray(m.suggestedPrompts) || m.suggestedPrompts.length === 0) {
      warn(manifestRel, 'Missing recommended "suggestedPrompts" (up to 3 starter prompts)');
    } else if (m.suggestedPrompts.length > 3) {
      err(manifestRel, `"suggestedPrompts" has ${m.suggestedPrompts.length} items (max 3 allowed)`);
    } else if (m.suggestedPrompts.some((p) => typeof p !== 'string' || !p.trim())) {
      err(manifestRel, '"suggestedPrompts" contains empty or non-string entries');
    }

    if (!m.author) {
      warn(manifestRel, 'Missing required Marketplace field "author"');
    } else if (typeof m.author === 'object') {
      if (!m.author.name || typeof m.author.name !== 'string') {
        err(manifestRel, '"author.name" must be a non-empty string');
      }
      if (m.author.url && !/^https:\/\//.test(m.author.url)) {
        err(manifestRel, '"author.url" must start with https://');
      }
    }

    if (m.homepage && !/^https:\/\//.test(m.homepage)) {
      err(manifestRel, '"homepage" must start with https://');
    }
    if (m.repository && !/^https:\/\//.test(m.repository)) {
      err(manifestRel, '"repository" must start with https://');
    }
    if (!m.license || typeof m.license !== 'string') {
      warn(manifestRel, 'Missing recommended SPDX "license" field');
    }
    if (!Array.isArray(m.keywords) || m.keywords.length === 0) {
      warn(manifestRel, 'Missing recommended "keywords" array for Marketplace search');
    } else if (m.keywords.some((k) => typeof k !== 'string' || k !== k.toLowerCase())) {
      warn(manifestRel, '"keywords" should be lowercase strings');
    }
  }
}

// 2. Pre-install README.md (required for Marketplace detail page)
const readmePath = path.join(pluginDir, 'README.md');
if (!fs.existsSync(readmePath)) {
  warn('README.md', 'Missing plugin README.md for Marketplace pre-install overview');
} else if (fs.statSync(readmePath).size < 100) {
  warn('README.md', 'Plugin README.md looks too brief (< 100 bytes)');
}

// 3. MCP Config validation
const mcpPath = path.join(pluginDir, 'mcp_config.json');
if (fs.existsSync(mcpPath)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
    if (cfg.variables !== undefined) {
      err('mcp_config.json', '"variables" must be declared inside mcpServers.<server>.variables, not at root');
    }
    if (!cfg.mcpServers || typeof cfg.mcpServers !== 'object' || Object.keys(cfg.mcpServers).length === 0) {
      err('mcp_config.json', 'Missing non-empty "mcpServers" object');
    } else {
      for (const [serverKey, srv] of Object.entries(cfg.mcpServers)) {
        if (!srv || typeof srv !== 'object') {
          err('mcp_config.json', `Invalid server definition for "${serverKey}"`);
          continue;
        }
        if (srv.oauth && typeof srv.oauth === 'object' && srv.oauth.clientSecret) {
          err('mcp_config.json', `Server "${serverKey}" must not commit plaintext oauth.clientSecret`);
        }
        if (srv.env && ('PLUGIN_ROOT' in srv.env || 'PLUGIN_DATA' in srv.env)) {
          warn('mcp_config.json', `Server "${serverKey}" duplicates PLUGIN_ROOT/PLUGIN_DATA in env (auto-exported by host)`);
        }
        const argList = Array.isArray(srv.args) ? srv.args : [];
        for (const a of argList) {
          if (typeof a === 'string' && a.includes('${PLUGIN_ROOT}/')) {
            const relTarget = a.replace(/^.*\$\{PLUGIN_ROOT\}\//, '');
            const absTarget = path.join(pluginDir, relTarget);
            if (!fs.existsSync(absTarget)) {
              if (fs.existsSync(path.join(pluginDir, 'dist'))) {
                err('mcp_config.json', `Referenced \${PLUGIN_ROOT}/${relTarget} does not exist in bundle`);
              } else {
                note('mcp_config.json', `Source-only template check: ${relTarget} is generated during packaging`);
              }
            }
          }
        }
      }
    }
  } catch (e) {
    err('mcp_config.json', `Invalid JSON: ${e.message}`);
  }
}

// 4. Skills validation
const skillsDir = path.join(pluginDir, 'skills');
if (fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory()) {
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillMd = path.join(skillsDir, entry.name, 'SKILL.md');
    const rel = path.relative(pluginDir, skillMd);
    if (!fs.existsSync(skillMd)) {
      err(rel, `Skill folder "${entry.name}" is missing SKILL.md`);
      continue;
    }
    const content = fs.readFileSync(skillMd, 'utf8');
    const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!fm) {
      err(rel, 'Missing YAML frontmatter in SKILL.md');
      continue;
    }
    const nameMatch = fm[1].match(/^name:\s*["']?([^\r\n"']+)["']?\s*$/m);
    const descMatch = fm[1].match(/^description:\s*([^\r\n]+(?:\r?\n[ \t]+[^\r\n]+)*)/m);
    if (!nameMatch) {
      err(rel, 'Missing frontmatter "name" in SKILL.md');
    } else if (nameMatch[1].trim() !== entry.name) {
      err(rel, `SKILL.md name "${nameMatch[1].trim()}" does not match parent folder "${entry.name}"`);
    }
    if (!descMatch || !descMatch[1].trim()) {
      err(rel, 'Missing frontmatter "description" in SKILL.md');
    } else if (descMatch[1].trim().length > 1024) {
      err(rel, `SKILL.md description exceeds 1024 chars (${descMatch[1].trim().length})`);
    }
  }
}

// 5. Rules validation
const rulesDir = path.join(pluginDir, 'rules');
if (fs.existsSync(rulesDir) && fs.statSync(rulesDir).isDirectory()) {
  for (const entry of fs.readdirSync(rulesDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const rulePath = path.join(rulesDir, entry.name);
    const rel = path.relative(pluginDir, rulePath);
    const raw = fs.readFileSync(rulePath, 'utf8');
    const bytes = Buffer.byteLength(raw, 'utf8');
    if (bytes > 24000) {
      err(rel, `Rule exceeds 24,000 byte per-file cap (${bytes} bytes)`);
    }
    if (entry.name === 'AGENTS.md' || entry.name === 'GEMINI.md') {
      if (raw.startsWith('---\n') || raw.startsWith('---\r\n')) {
        warn(rel, `${entry.name} should not contain YAML frontmatter`);
      }
    } else {
      const fm = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
      if (fm && /^\s*globs:\s*\r?\n\s*-/m.test(fm[1])) {
        err(rel, 'Rule "globs" must be a comma-separated string, not a YAML array');
      }
    }
  }
}

// 6. Bundled scripts permissions (0755 on POSIX)
const scriptsDir = path.join(pluginDir, 'scripts');
if (process.platform !== 'win32' && fs.existsSync(scriptsDir) && fs.statSync(scriptsDir).isDirectory()) {
  for (const entry of fs.readdirSync(scriptsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(?:py|sh|mjs|cjs|js)$/i.test(entry.name)) continue;
    const full = path.join(scriptsDir, entry.name);
    const mode = fs.statSync(full).mode & 0o777;
    if ((mode & 0o111) === 0) {
      warn(path.relative(pluginDir, full), `Script in scripts/ is not executable (mode 0${mode.toString(8)}, expected 0755)`);
    }
  }
}

// 7. Single-file viewer HTML CSP & size check (when built bundle is present)
const viewerHtml = path.join(pluginDir, 'dist', 'viewer', 'index.html');
if (fs.existsSync(viewerHtml)) {
  const size = fs.statSync(viewerHtml).size;
  if (size >= 10 * 1024 * 1024) {
    err('dist/viewer/index.html', `Viewer HTML exceeds 10 MiB limit (${(size / (1024 * 1024)).toFixed(2)} MiB)`);
  }
  const html = fs.readFileSync(viewerHtml, 'utf8');
  if (/<(?:script|link)[^>]+(?:src|href)=["']https?:\/\//i.test(html)) {
    err('dist/viewer/index.html', 'Viewer HTML contains external script/stylesheet URLs (violates strict CSP)');
  }
}

// 8. Portable Marketplace bundle check (no OS-specific native binaries or __pycache__)
if (portable) {
  const nm = path.join(pluginDir, 'dist', 'node_modules');
  if (fs.existsSync(nm)) {
    err('dist/node_modules', 'Portable Marketplace bundle must not include OS-specific native node_modules binaries');
  }
  const pycache = path.join(pluginDir, 'scripts', '__pycache__');
  if (fs.existsSync(pycache)) {
    err('scripts/__pycache__', 'Portable Marketplace bundle must not include __pycache__ artifacts');
  }
}

// Summary output
for (const n of notes) console.log(`  [note]    ${n.file}: ${n.message}`);
for (const w of warnings) console.warn(`  [warning] ${w.file}: ${w.message}`);
for (const e of errors) console.error(`  [error]   ${e.file}: ${e.message}`);

const failed = errors.length > 0 || (strict && warnings.length > 0);
if (failed) {
  console.error(
    `FAIL: Antigravity plugin validation failed for ${pluginDir} (${errors.length} error(s), ${warnings.length} warning(s))`
  );
  process.exit(1);
}

console.log(
  `PASS: Antigravity Marketplace plugin validation passed for ${pluginDir} (0 errors, ${warnings.length} warning(s))`
);
