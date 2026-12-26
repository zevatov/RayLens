import { isPinPendingWork, type PinCollection, type PinRecord, type PinStatus } from '@raylens/shared';

function formatStatusBadge(status: PinStatus): string {
  switch (status) {
    case 'in_progress':
      return '🔵 InProgress';
    case 'fixed':
      return '🟡 Fixed';
    case 'approved':
      return '🟢 Approved';
    case 'wontfix':
      return '⚪ WontFix';
    default:
      return '🔴 Open';
  }
}

function escapeTable(s: string): string {
  return (s || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatShortTime(iso: string): string {
  if (!iso) return '—';
  return iso.length >= 16 ? iso.slice(5, 16).replace('T', ' ') : iso;
}

function appendPinDetail(lines: string[], p: PinRecord): void {
  const badge = formatStatusBadge(p.status);
  const target = p.objectName || p.modelName || '(Area)';
  lines.push(`### ${p.id} — ${badge} \`[${p.mode.toUpperCase()}]\` ${target} • \`${formatShortTime(p.createdAtUtc)}\``);
  lines.push('');
  lines.push(`- **Note:** ${p.note || '(none)'}`);
  if (p.tags.length > 0) {
    lines.push(`- **Tags:** ${p.tags.map((t) => `\`${t}\``).join(', ')}`);
  }
  if (p.sessionLabel) {
    lines.push(`- **Session:** \`${p.sessionLabel}\``);
  }
  if (p.resolutionNote) {
    lines.push(`- **AI Resolution:** ${p.resolutionNote}`);
  }
  lines.push(`- **Model:** \`${p.modelPath}\` • **Source:** \`${p.source}\``);
  if (p.hierarchyPath) {
    lines.push(`- **Part / Hierarchy:** \`${p.hierarchyPath}\``);
  }
  if (p.hasWorldHit) {
    const h = p.worldHitPoint;
    const n = p.worldHitNormal;
    lines.push(
      `- **Hit (\`${p.hitType}\`):** World \`(${h.x.toFixed(3)}, ${h.y.toFixed(3)}, ${h.z.toFixed(3)})\` • Normal \`(${n.x.toFixed(3)}, ${n.y.toFixed(3)}, ${n.z.toFixed(3)})\` • Dist \`${p.hitDistance.toFixed(2)}m\``
    );
  }
  if (p.brush?.hasBrush) {
    lines.push(
      `- **3D Sphere Brush:** Radius \`${p.brush.radiusMeters.toFixed(3)}m\` (est. \`~${p.brush.radiusPxEstimated}px\`) • Affected Tris \`${p.brush.affectedTriangles}\` • Parts: ${p.brush.affectedParts.map((x) => `\`${x}\``).join(', ')}`
    );
  }
  if (p.uvHit?.hasUv) {
    const u = p.uvHit;
    lines.push(
      `- **Mesh & UV Hit:** SubMesh \`${u.subMeshIndex}\`, Tri \`${u.triangleIndex}\`, UV \`(${u.uv.x.toFixed(4)}, ${u.uv.y.toFixed(4)})\` (wrapped \`(${u.uvWrapped.x.toFixed(4)}, ${u.uvWrapped.y.toFixed(4)})\`)`
    );
    if (u.materialName) {
      lines.push(`  - Material: \`${u.materialName}\`${u.materialAssetPath ? ` (\`${u.materialAssetPath}\`)` : ''}`);
    }
    if (u.hasBaseColorPixel) {
      lines.push(
        `  - **Exact Texture Pixel (Top-Left / PIL):** \`(${u.baseColorPixelTopLeft.x}, ${u.baseColorPixelTopLeft.y})\` of \`${u.baseColorSize.x}x${u.baseColorSize.y}\` (Bottom-Left/Unity: \`(${u.baseColorPixelBottomLeft.x}, ${u.baseColorPixelBottomLeft.y})\`) • Scale: \`~${Math.round(u.texelsPerMeter)} px/m\``
      );
    }
    const slots: Array<[string, string]> = [
      ['BaseColor', u.textures.baseColor],
      ['Normal', u.textures.normal],
      ['MaskMap', u.textures.maskMap],
      ['Metallic', u.textures.metallic],
      ['Roughness', u.textures.roughness],
      ['Occlusion', u.textures.occlusion],
      ['Emission', u.textures.emission],
    ];
    for (const [label, texPath] of slots) {
      if (texPath) lines.push(`  - Texture \`${label}\`: \`${texPath}\``);
    }
  }
  if (p.area?.hasArea) {
    lines.push(
      `- **Screen Area Box:** Rect \`(${Math.round(p.area.screenRect.x)}, ${Math.round(p.area.screenRect.y)}, ${Math.round(p.area.screenRect.width)}x${Math.round(p.area.screenRect.height)})\` • Parts: ${p.area.partNames.map((x) => `\`${x}\``).join(', ') || '(none)'}`
    );
  }
  if (p.camera?.valid) {
    const c = p.camera;
    lines.push(
      `- **Camera Pose:** Pos \`(${c.position.x.toFixed(3)}, ${c.position.y.toFixed(3)}, ${c.position.z.toFixed(3)})\` • Target \`(${c.target.x.toFixed(3)}, ${c.target.y.toFixed(3)}, ${c.target.z.toFixed(3)})\` • FOV \`${c.fieldOfView.toFixed(1)}\` • Res \`${c.captureWidth}x${c.captureHeight}\``
    );
  }
  const media: string[] = [];
  if (p.beforeImagePath) media.push(`Before: \`.raylens/${p.beforeImagePath}\``);
  if (p.zoomCropImagePath) media.push(`ZoomCrop: \`.raylens/${p.zoomCropImagePath}\``);
  if (p.afterImagePath) media.push(`After: \`.raylens/${p.afterImagePath}\``);
  if (p.compareImagePath) media.push(`Compare: \`.raylens/${p.compareImagePath}\``);
  lines.push(`- **Media:** ${media.length > 0 ? media.join(' • ') : '(none)'}`);
  lines.push('');
}

/**
 * Generates a strict 3-section agent-safe `.raylens/pins.md` digest (matching UnityGrab session hygiene):
 * 1. 🔴 TODO — Open Pins (grouped by session, newest first, full passports)
 * 2. 🟡 Already Fixed by AI — DO NOT RE-FIX (compact 1-line table, zero full passports)
 * 3. Resolved Pins (count summary only)
 */
export function exportPinsMarkdown(collection: PinCollection, hasContactSheet: boolean): string {
  const pins = collection.pins;
  const openCount = pins.filter((p) => p.status === 'open').length;
  const inProgCount = pins.filter((p) => p.status === 'in_progress').length;
  const fixedCount = pins.filter((p) => p.status === 'fixed').length;
  const approvedCount = pins.filter((p) => p.status === 'approved').length;
  const wontFixCount = pins.filter((p) => p.status === 'wontfix').length;

  const todoPins = pins.filter((p) => isPinPendingWork(p.status));
  const fixedPins = pins.filter((p) => p.status === 'fixed');
  const resolvedPins = pins.filter((p) => p.status === 'approved' || p.status === 'wontfix');

  const lines: string[] = [];
  lines.push('# RayLens 3D Pin Queue');
  lines.push('');
  lines.push(`- **Updated:** \`${collection.updatedAtUtc}\``);
  if (collection.activeSessionLabel) {
    lines.push(`- **Current Session:** \`${collection.activeSessionLabel}\` (\`${collection.activeSessionId}\`)`);
  }
  lines.push(
    `- **Counts:** TODO Open: **${openCount}** | InProgress: **${inProgCount}** | Already Fixed (DO NOT RE-FIX): **${fixedCount}** | Approved: **${approvedCount}** | WontFix: **${wontFixCount}** | Total: **${pins.length}**`
  );
  if (hasContactSheet) {
    lines.push(`- **Contact Sheet (pending pins in 1 image):** \`.raylens/contact_sheet.png\``);
  }
  lines.push('');
  lines.push(
    '> **AI Agent Rule:** Work **ONLY** on **🔴 TODO — Open Pins** below. **NEVER** re-fix pins under **🟡 Already Fixed by AI** unless the user explicitly names their ID. Call `resolve_pin` immediately after fixing each pin.'
  );
  lines.push('');

  if (pins.length === 0) {
    lines.push('_No pins yet. Drop a Point `[1]`, 3D Sphere `[2]`, Part `[3]`, or Area `[4]` pin in RayLens._');
    return lines.join('\n') + '\n';
  }

  if (todoPins.length === 0) {
    lines.push('## 🔴 TODO — Open Pins (0)');
    lines.push('');
    lines.push('_Zero open pins remaining! Waiting for user visual approval or a new QA pass._');
    lines.push('');
  } else {
    lines.push(`## 🔴 TODO — Open Pins (${todoPins.length})`);
    lines.push('');

    // Group by session, newest session first
    const groups: Array<{ sid: string; label: string; items: PinRecord[] }> = [];
    const lookup = new Map<string, number>();
    for (const p of todoPins) {
      const sid = p.sessionId || 'session_001';
      const label = p.sessionLabel || sid;
      let idx = lookup.get(sid);
      if (idx === undefined) {
        idx = groups.length;
        lookup.set(sid, idx);
        groups.push({ sid, label, items: [] });
      }
      groups[idx].items.push(p);
    }

    for (let g = groups.length - 1; g >= 0; g--) {
      const grp = groups[g];
      const latestTag = g === groups.length - 1 && groups.length > 1 ? ' *(Latest)*' : '';
      lines.push(`### Session \`${grp.label}\` — ${grp.items.length} open${latestTag}`);
      lines.push('');
      lines.push('| ID | Time | Status | Mode | Target | Note | Model | Passport |');
      lines.push('|---|---|---|---|---|---|---|---|');
      for (const p of grp.items) {
        lines.push(
          `| \`${p.id}\` | \`${formatShortTime(p.createdAtUtc)}\` | ${formatStatusBadge(p.status)} | \`${p.mode}\` | \`${escapeTable(p.objectName || '(area)')}\` | ${escapeTable(p.note || '—')} | \`${escapeTable(p.modelName)}\` | \`.raylens/captures/${p.id}.json\` |`
        );
      }
      lines.push('');
    }

    lines.push('## Open Pin Passports');
    lines.push('');
    const detailed = todoPins.slice(-20);
    if (detailed.length < todoPins.length) {
      lines.push(
        `> Showing detailed passports for the latest **${detailed.length}** of **${todoPins.length}** open pins. Call \`get_pins({ pinId })\` for older IDs.`
      );
      lines.push('');
    }
    for (const p of detailed) {
      appendPinDetail(lines, p);
    }
  }

  if (fixedPins.length > 0) {
    lines.push(`## 🟡 Already Fixed by AI — DO NOT RE-FIX (${fixedPins.length})`);
    lines.push('');
    lines.push('_These pins were already fixed in an earlier pass and are awaiting visual approval._');
    lines.push('');
    lines.push('| ID | Model | Target | AI Resolution | Compare |');
    lines.push('|---|---|---|---|---|');
    for (const p of fixedPins) {
      const cmp = p.compareImagePath ? `\`.raylens/${p.compareImagePath}\`` : '—';
      lines.push(
        `| \`${p.id}\` | \`${escapeTable(p.modelName)}\` | \`${escapeTable(p.objectName || '(area)')}\` | ${escapeTable(p.resolutionNote || '(fixed)')} | ${cmp} |`
      );
    }
    lines.push('');
  }

  if (resolvedPins.length > 0) {
    lines.push(`## Resolved Pins (${resolvedPins.length} omitted from details)`);
    lines.push('');
    const sample = resolvedPins.slice(0, 12).map((p) => `\`${p.id}\``).join(', ');
    const more = resolvedPins.length > 12 ? ` (+${resolvedPins.length - 12} more)` : '';
    lines.push(`- ${sample}${more} — archived cleanly to save AI context tokens.`);
    lines.push('');
  }

  return lines.join('\n');
}
