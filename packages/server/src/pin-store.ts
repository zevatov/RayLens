import fs from 'node:fs';
import path from 'node:path';
import {
  isPinPendingWork,
  type PinCollection,
  type PinRecord,
  type PinSessionSummary,
  type PinStatus,
} from '@raylens/shared';
import {
  buildContactSheetPng,
  createZoomCropPng,
  decodeBase64Png,
  stitchBeforeAfterPng,
} from './image-composer.js';
import { exportPinsMarkdown } from './pin-markdown.js';

export const RAYLENS_DIR_NAME = '.raylens';

export class PinStore {
  private readonly storageDir: string;
  private readonly capturesDir: string;
  private readonly pinsJsonPath: string;
  private readonly pinsMdPath: string;
  private readonly contactSheetPath: string;
  private readonly archivePath: string;
  private readonly projectRoot: string;
  private revision = 1;

  constructor(projectRoot: string) {
    this.projectRoot = path.resolve(projectRoot);
    this.storageDir = path.join(this.projectRoot, RAYLENS_DIR_NAME);
    this.capturesDir = path.join(this.storageDir, 'captures');
    this.pinsJsonPath = path.join(this.storageDir, 'pins.json');
    this.pinsMdPath = path.join(this.storageDir, 'pins.md');
    this.contactSheetPath = path.join(this.storageDir, 'contact_sheet.png');
    this.archivePath = path.join(this.storageDir, 'archive.jsonl');
  }

  public getStorageDir(): string {
    return this.storageDir;
  }

  public getPinsMarkdownPath(): string {
    return this.pinsMdPath;
  }

  public getContactSheetPath(): string {
    return this.contactSheetPath;
  }

  public getRevision(): number {
    return this.revision;
  }

  public resolveMediaPath(relPath: string): string {
    const resolved = path.resolve(this.storageDir, relPath);
    if (!resolved.startsWith(this.storageDir)) {
      throw new Error(`Invalid relative media path: ${relPath}`);
    }
    return resolved;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.capturesDir, { recursive: true });
  }

  private createEmptyCollection(): PinCollection {
    const now = new Date().toISOString();
    return {
      schemaVersion: 1,
      nextPinNumber: 1,
      nextSessionNumber: 1,
      activeSessionId: 'session_001',
      activeSessionLabel: `S1 · ${now.slice(5, 16).replace('T', ' ')}`,
      activeSessionStartedUtc: now,
      activeModelPath: '',
      projectRoot: this.projectRoot,
      updatedAtUtc: now,
      pins: [],
    };
  }

  public load(): PinCollection {
    try {
      if (!fs.existsSync(this.pinsJsonPath)) {
        return this.createEmptyCollection();
      }
      const parsed = JSON.parse(fs.readFileSync(this.pinsJsonPath, 'utf8')) as PinCollection;
      if (!Array.isArray(parsed.pins)) parsed.pins = [];
      return parsed;
    } catch {
      return this.createEmptyCollection();
    }
  }

  private persist(col: PinCollection): void {
    this.ensureDirs();
    col.updatedAtUtc = new Date().toISOString();
    const tmpJson = `${this.pinsJsonPath}.tmp`;
    fs.writeFileSync(tmpJson, JSON.stringify(col, null, 2), 'utf8');
    fs.renameSync(tmpJson, this.pinsJsonPath);

    const md = exportPinsMarkdown(col, fs.existsSync(this.contactSheetPath));
    const tmpMd = `${this.pinsMdPath}.tmp`;
    fs.writeFileSync(tmpMd, md, 'utf8');
    fs.renameSync(tmpMd, this.pinsMdPath);
    this.revision += 1;
  }

  private writeSinglePinJson(pin: PinRecord): void {
    this.ensureDirs();
    const target = path.join(this.capturesDir, `${pin.id}.json`);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(pin, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  }

  public async addPin(
    draft: Omit<PinRecord, 'id' | 'number' | 'createdAtUtc' | 'updatedAtUtc' | 'sessionId' | 'sessionLabel' | 'schemaVersion'>,
    beforePngBase64?: string,
    zoomPngBase64?: string
  ): Promise<PinRecord> {
    this.ensureDirs();
    const col = this.load();
    const num = col.nextPinNumber++;
    const id = `pin_${String(num).padStart(3, '0')}`;
    const now = new Date().toISOString();

    if (!col.activeSessionId) {
      col.activeSessionId = `session_${String(col.nextSessionNumber).padStart(3, '0')}`;
      col.activeSessionLabel = `S${col.nextSessionNumber} · ${now.slice(5, 16).replace('T', ' ')}`;
      col.activeSessionStartedUtc = now;
    }
    col.activeModelPath = draft.modelPath || col.activeModelPath;

    let beforeImagePath = draft.beforeImagePath || '';
    let zoomCropImagePath = draft.zoomCropImagePath || '';

    if (beforePngBase64) {
      const beforeBuf = decodeBase64Png(beforePngBase64);
      beforeImagePath = `captures/${id}_before.png`;
      fs.writeFileSync(this.resolveMediaPath(beforeImagePath), beforeBuf);

      if (zoomPngBase64) {
        zoomCropImagePath = `captures/${id}_zoom.png`;
        fs.writeFileSync(this.resolveMediaPath(zoomCropImagePath), decodeBase64Png(zoomPngBase64));
      } else {
        try {
          const zoomBuf = await createZoomCropPng(
            beforeBuf,
            draft.normalizedScreenPoint?.x ?? 0.5,
            draft.normalizedScreenPoint?.y ?? 0.5
          );
          zoomCropImagePath = `captures/${id}_zoom.png`;
          fs.writeFileSync(this.resolveMediaPath(zoomCropImagePath), zoomBuf);
        } catch {
          // zoom crop is optional enhancement
        }
      }
    }

    const record: PinRecord = {
      ...draft,
      schemaVersion: 1,
      id,
      number: num,
      createdAtUtc: now,
      updatedAtUtc: now,
      sessionId: col.activeSessionId,
      sessionLabel: col.activeSessionLabel,
      beforeImagePath,
      zoomCropImagePath,
      afterImagePath: '',
      compareImagePath: '',
    };

    col.pins.push(record);
    this.writeSinglePinJson(record);
    await this.rebuildContactSheetInternal(col);
    this.persist(col);
    return record;
  }

  public async updatePin(
    pinId: string,
    patch: Partial<Pick<PinRecord, 'status' | 'note' | 'resolutionNote' | 'tags'>>
  ): Promise<PinRecord | null> {
    const col = this.load();
    const norm = this.normalizePinId(pinId);
    const pin = col.pins.find((p) => p.id.toLowerCase() === norm.toLowerCase());
    if (!pin) return null;

    if (patch.status !== undefined) pin.status = patch.status;
    if (patch.note !== undefined) pin.note = patch.note;
    if (patch.resolutionNote !== undefined) pin.resolutionNote = patch.resolutionNote;
    if (patch.tags !== undefined) pin.tags = patch.tags;
    pin.updatedAtUtc = new Date().toISOString();

    this.writeSinglePinJson(pin);
    await this.rebuildContactSheetInternal(col);
    this.persist(col);
    return pin;
  }

  public async deletePin(pinId: string): Promise<boolean> {
    const col = this.load();
    const norm = this.normalizePinId(pinId);
    const idx = col.pins.findIndex((p) => p.id.toLowerCase() === norm.toLowerCase());
    if (idx === -1) return false;
    col.pins.splice(idx, 1);
    await this.rebuildContactSheetInternal(col);
    this.persist(col);
    return true;
  }

  public async saveAfterCaptureAndCompare(
    pinId: string,
    afterPngBase64: string
  ): Promise<{ pin: PinRecord; afterAbsPath: string; compareAbsPath: string } | null> {
    this.ensureDirs();
    const col = this.load();
    const norm = this.normalizePinId(pinId);
    const pin = col.pins.find((p) => p.id.toLowerCase() === norm.toLowerCase());
    if (!pin) return null;

    const afterRel = `captures/${pin.id}_after.png`;
    const afterAbs = this.resolveMediaPath(afterRel);
    fs.writeFileSync(afterAbs, decodeBase64Png(afterPngBase64));
    pin.afterImagePath = afterRel;

    let compareAbs = '';
    if (pin.beforeImagePath) {
      const beforeAbs = this.resolveMediaPath(pin.beforeImagePath);
      if (fs.existsSync(beforeAbs)) {
        const compareRel = `captures/${pin.id}_compare.png`;
        compareAbs = this.resolveMediaPath(compareRel);
        const stitched = await stitchBeforeAfterPng(beforeAbs, afterAbs, pin.id);
        fs.writeFileSync(compareAbs, stitched);
        pin.compareImagePath = compareRel;
      }
    }

    pin.updatedAtUtc = new Date().toISOString();
    this.writeSinglePinJson(pin);
    await this.rebuildContactSheetInternal(col);
    this.persist(col);
    return { pin, afterAbsPath: afterAbs, compareAbsPath: compareAbs };
  }

  public saveStandaloneSnapshot(namePrefix: string, pngBase64: string): string {
    this.ensureDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safePrefix = namePrefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'snapshot';
    const absPath = path.join(this.capturesDir, `${safePrefix}_${stamp}.png`);
    fs.writeFileSync(absPath, decodeBase64Png(pngBase64));
    return absPath;
  }

  public archiveResolved(): { archivedCount: number } {
    const col = this.load();
    const keep: PinRecord[] = [];
    const archive: PinRecord[] = [];
    for (const p of col.pins) {
      if (p.status === 'approved' || p.status === 'wontfix') {
        archive.push(p);
      } else {
        keep.push(p);
      }
    }
    if (archive.length === 0) return { archivedCount: 0 };

    this.ensureDirs();
    const lines = archive.map((p) => JSON.stringify(p)).join('\n') + '\n';
    fs.appendFileSync(this.archivePath, lines, 'utf8');
    col.pins = keep;
    this.persist(col);
    return { archivedCount: archive.length };
  }

  public getPin(pinId: string): PinRecord | null {
    const col = this.load();
    const norm = this.normalizePinId(pinId);
    return col.pins.find((p) => p.id.toLowerCase() === norm.toLowerCase()) ?? null;
  }

  public listPins(filter: {
    status?: string;
    modelPath?: string;
    sessionId?: string;
  } = {}): {
    collection: PinCollection;
    matched: PinRecord[];
    sessions: PinSessionSummary[];
    openCount: number;
    fixedCount: number;
  } {
    const col = this.load();
    const statusNorm = (filter.status || 'open').trim().toLowerCase();
    const matched = col.pins.filter((p) => {
      let ok = false;
      if (statusNorm === 'all') ok = true;
      else if (statusNorm === 'open' || statusNorm === 'pending' || statusNorm === 'todo') {
        ok = isPinPendingWork(p.status);
      } else {
        ok = p.status.toLowerCase() === statusNorm;
      }
      if (!ok) return false;
      if (filter.sessionId && p.sessionId.toLowerCase() !== filter.sessionId.toLowerCase()) {
        return false;
      }
      if (filter.modelPath) {
        const q = filter.modelPath.toLowerCase();
        const mp = (p.modelPath || '').toLowerCase();
        const mn = (p.modelName || '').toLowerCase();
        if (mp !== q && mn !== q && !mp.endsWith(q)) return false;
      }
      return true;
    });

    const sessionMap = new Map<string, PinSessionSummary>();
    for (const p of col.pins) {
      const sid = p.sessionId || 'session_001';
      let s = sessionMap.get(sid);
      if (!s) {
        s = {
          sessionId: sid,
          sessionLabel: p.sessionLabel || sid,
          modelName: p.modelName || '',
          startedAtUtc: p.createdAtUtc,
          openCount: 0,
          inProgressCount: 0,
          fixedCount: 0,
          approvedCount: 0,
          wontFixCount: 0,
          totalCount: 0,
        };
        sessionMap.set(sid, s);
      }
      s.totalCount += 1;
      if (p.status === 'open') s.openCount += 1;
      else if (p.status === 'in_progress') s.inProgressCount += 1;
      else if (p.status === 'fixed') s.fixedCount += 1;
      else if (p.status === 'approved') s.approvedCount += 1;
      else if (p.status === 'wontfix') s.wontFixCount += 1;
    }

    const sessions = Array.from(sessionMap.values()).reverse();
    const openCount = col.pins.filter((p) => isPinPendingWork(p.status)).length;
    const fixedCount = col.pins.filter((p) => p.status === 'fixed').length;
    return { collection: col, matched, sessions, openCount, fixedCount };
  }

  public toCompactPin(p: PinRecord): Record<string, unknown> {
    const out: Record<string, unknown> = {
      id: p.id,
      mode: p.mode,
      status: p.status,
      sessionId: p.sessionId,
      createdAtUtc: p.createdAtUtc,
      note: p.note,
      tags: p.tags,
      modelPath: p.modelPath,
      objectName: p.objectName,
      hierarchyPath: p.hierarchyPath,
    };
    if (p.resolutionNote) out.resolutionNote = p.resolutionNote;
    if (p.hasWorldHit) {
      out.worldHitPoint = p.worldHitPoint;
      out.worldHitNormal = p.worldHitNormal;
      out.hitDistance = p.hitDistance;
    }
    if (p.brush?.hasBrush) out.brush = p.brush;
    if (p.uvHit?.hasUv) out.uvHit = p.uvHit;
    if (p.area?.hasArea) out.area = p.area;
    if (p.partNames && p.partNames.length > 0) out.partNames = p.partNames;
    if (p.camera?.valid) out.camera = p.camera;
    if (p.beforeImagePath) out.beforeImage = this.resolveMediaPath(p.beforeImagePath);
    if (p.zoomCropImagePath) out.zoomCropImage = this.resolveMediaPath(p.zoomCropImagePath);
    if (p.afterImagePath) out.afterImage = this.resolveMediaPath(p.afterImagePath);
    if (p.compareImagePath) out.compareImage = this.resolveMediaPath(p.compareImagePath);
    return out;
  }

  private normalizePinId(raw: string): string {
    const s = raw.trim();
    if (/^#?\d+$/.test(s)) {
      const n = Number.parseInt(s.replace(/^#/, ''), 10);
      return `pin_${String(n).padStart(3, '0')}`;
    }
    return s;
  }

  private async rebuildContactSheetInternal(col: PinCollection): Promise<void> {
    try {
      const pending = col.pins.filter((p) => isPinPendingWork(p.status));
      const target = pending.length > 0 ? pending : col.pins.filter((p) => p.status === 'fixed');
      const buf = await buildContactSheetPng(target, (rel) => this.resolveMediaPath(rel));
      if (buf) {
        fs.writeFileSync(this.contactSheetPath, buf);
      }
    } catch {
      // contact sheet is best-effort
    }
  }
}
