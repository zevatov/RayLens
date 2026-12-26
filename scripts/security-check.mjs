#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', '.raylens', 'coverage', '.cache']);
const IGNORE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.glb', '.fbx', '.woff2', '.ico']);

const FORBIDDEN = [
  { name: 'Private project name', regex: /VodolazGame|DeepScrape|Deep Scrape/i },
  { name: 'Personal home path', regex: /\/Users\/stanislav\b/i },
  { name: 'OpenAI/Anthropic/GitHub secret', regex: /\b(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})\b/ },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (IGNORE_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    const rel = path.relative(root, full);
    if (rel === 'scripts/security-check.mjs') continue;
    const text = fs.readFileSync(full, 'utf8');
    for (const rule of FORBIDDEN) {
      const m = text.match(rule.regex);
      if (m) {
        findings.push(`${rel}: matched [${rule.name}] -> ${m[0]}`);
      }
    }
  }
}

walk(root);

if (findings.length > 0) {
  console.error(`FAIL: Zero-Leak security check found ${findings.length} issue(s):`);
  for (const f of findings) console.error('  -', f);
  process.exit(1);
}
console.log('PASS: Zero-Leak security check passed (0 secrets, 0 private paths, 0 private project names)');
