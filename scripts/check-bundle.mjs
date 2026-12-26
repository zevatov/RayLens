#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const htmlPath = path.resolve(process.cwd(), 'packages/viewer/dist/index.html');
if (!fs.existsSync(htmlPath)) {
  console.error(`FAIL: viewer bundle not found at ${htmlPath}`);
  process.exit(1);
}

const stat = fs.statSync(htmlPath);
const maxBytes = 10 * 1024 * 1024; // Antigravity MCP App hard limit: 10 MiB
const sizeMiB = (stat.size / (1024 * 1024)).toFixed(2);
const html = fs.readFileSync(htmlPath, 'utf8');

// Check for disallowed external script/style URLs (violates default-src 'none' CSP)
const externalScripts = [...html.matchAll(/<script[^>]+src=["']https?:\/\//gi)];
const externalLinks = [...html.matchAll(/<link[^>]+href=["']https?:\/\//gi)];

let ok = true;
if (stat.size >= maxBytes) {
  console.error(`FAIL: viewer HTML is ${sizeMiB} MiB (must be < 10 MiB)`);
  ok = false;
}
if (externalScripts.length > 0) {
  console.error(`FAIL: found ${externalScripts.length} external <script src="http..."> tags`);
  ok = false;
}
if (externalLinks.length > 0) {
  console.error(`FAIL: found ${externalLinks.length} external <link href="http..."> tags`);
  ok = false;
}

if (!ok) process.exit(1);
console.log(`PASS: viewer single-file HTML = ${sizeMiB} MiB (< 10 MiB limit), 0 external scripts/styles`);
