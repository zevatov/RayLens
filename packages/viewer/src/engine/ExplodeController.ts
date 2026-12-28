import * as THREE from 'three';

export interface OutlinerPartItem {
  uuid: string;
  name: string;
  hierarchyPath: string;
  triangles: number;
  materialNames: string[];
  visible: boolean;
  isolated: boolean;
  isCollider: boolean;
}

interface ExplodeEntry {
  mesh: THREE.Mesh;
  baseLocalPos: THREE.Vector3;
  worldOffsetDir: THREE.Vector3;
  explodeDistance: number;
  userVisible: boolean;
  isCollider: boolean;
  triangles: number;
  materialNames: string[];
  hierarchyPath: string;
}

export class ExplodeController {
  private entries: ExplodeEntry[] = [];
  private explodeFactor = 0;
  private soloUuid: string | null = null;
  private highlightedUuid: string | null = null;
  private highlightHelper: THREE.BoxHelper | null = null;
  private readonly scene: THREE.Scene;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public bindModel(root: THREE.Object3D, bounds: THREE.Box3): OutlinerPartItem[] {
    this.clearHighlight();
    this.entries = [];
    this.explodeFactor = 0;
    this.soloUuid = null;

    const modelCenter = new THREE.Vector3();
    const modelSize = new THREE.Vector3();
    bounds.getCenter(modelCenter);
    bounds.getSize(modelSize);
    const modelDiag = Math.max(modelSize.length(), 0.25);

    const meshBox = new THREE.Box3();
    const meshCenter = new THREE.Vector3();

    root.updateMatrixWorld(true);
    root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (mesh.userData.__raylensOverlay) return;

      meshBox.setFromObject(mesh);
      meshBox.getCenter(meshCenter);

      const dir = meshCenter.clone().sub(modelCenter);
      const distFromCenter = dir.length();
      if (distFromCenter < 1e-4) {
        // Deterministic outward direction for centered sub-meshes
        const idx = this.entries.length;
        const angle = idx * 2.39996;
        dir.set(Math.cos(angle), 0.35 + (idx % 3) * 0.2, Math.sin(angle)).normalize();
      } else {
        dir.normalize();
      }

      const geom = mesh.geometry;
      const pos = geom?.getAttribute('position');
      const triangles = geom?.index
        ? Math.floor(geom.index.count / 3)
        : pos
          ? Math.floor(pos.count / 3)
          : 0;

      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const materialNames = mats
        .filter(Boolean)
        .map((m) => m.name || 'Material');

      const pathParts: string[] = [];
      let cur: THREE.Object3D | null = mesh;
      while (cur && cur !== root) {
        if (cur.name) pathParts.push(cur.name);
        cur = cur.parent;
      }

      this.entries.push({
        mesh,
        baseLocalPos: mesh.position.clone(),
        worldOffsetDir: dir,
        explodeDistance: Math.max(modelDiag * 0.32, distFromCenter * 0.85),
        userVisible: mesh.visible,
        isCollider: Boolean(mesh.userData.__raylensCollider),
        triangles,
        materialNames: Array.from(new Set(materialNames)),
        hierarchyPath: pathParts.reverse().join('/') || mesh.name || `Mesh_${this.entries.length}`,
      });
    });

    return this.getParts();
  }

  public getExplode(): number {
    return this.explodeFactor;
  }

  public getParts(): OutlinerPartItem[] {
    return this.entries.map((e) => ({
      uuid: e.mesh.uuid,
      name: e.mesh.name || 'Mesh',
      hierarchyPath: e.hierarchyPath,
      triangles: e.triangles,
      materialNames: e.materialNames,
      visible: e.mesh.visible,
      isolated: this.soloUuid === e.mesh.uuid,
      isCollider: e.isCollider,
    }));
  }

  public setExplode(factor: number): void {
    const clamped = Math.max(0, Math.min(1, factor));
    this.explodeFactor = clamped;

    const parentInv = new THREE.Matrix4();
    const worldDelta = new THREE.Vector3();
    const localDelta = new THREE.Vector3();

    for (const e of this.entries) {
      if (clamped === 0) {
        e.mesh.position.copy(e.baseLocalPos);
        continue;
      }
      worldDelta.copy(e.worldOffsetDir).multiplyScalar(e.explodeDistance * clamped);
      if (e.mesh.parent) {
        e.mesh.parent.updateMatrixWorld(true);
        parentInv.copy(e.mesh.parent.matrixWorld).invert();
        localDelta.copy(worldDelta).transformDirection(parentInv);
        const parentScale = new THREE.Vector3();
        e.mesh.parent.getWorldScale(parentScale);
        const avgScale = Math.max((Math.abs(parentScale.x) + Math.abs(parentScale.y) + Math.abs(parentScale.z)) / 3, 1e-4);
        localDelta.multiplyScalar(worldDelta.length() / avgScale);
        e.mesh.position.copy(e.baseLocalPos).add(localDelta);
      } else {
        e.mesh.position.copy(e.baseLocalPos).add(worldDelta);
      }
    }
    this.refreshHighlight();
  }

  public toggleVisibility(uuid: string): OutlinerPartItem[] {
    const entry = this.entries.find((e) => e.mesh.uuid === uuid);
    if (!entry) return this.getParts();
    this.soloUuid = null;
    entry.userVisible = !entry.userVisible;
    entry.mesh.visible = entry.userVisible;
    return this.getParts();
  }

  public setSolo(uuidOrName: string | null): OutlinerPartItem[] {
    if (!uuidOrName) {
      this.soloUuid = null;
      for (const e of this.entries) e.mesh.visible = e.userVisible;
      return this.getParts();
    }
    const target = this.entries.find(
      (e) => e.mesh.uuid === uuidOrName || e.mesh.name === uuidOrName || e.hierarchyPath === uuidOrName
    );
    if (!target) return this.getParts();

    if (this.soloUuid === target.mesh.uuid) {
      this.soloUuid = null;
      for (const e of this.entries) e.mesh.visible = e.userVisible;
    } else {
      this.soloUuid = target.mesh.uuid;
      for (const e of this.entries) {
        e.mesh.visible = e.mesh.uuid === this.soloUuid;
      }
    }
    return this.getParts();
  }

  public showAll(): OutlinerPartItem[] {
    this.soloUuid = null;
    for (const e of this.entries) {
      // Keep physics colliders hidden on "Show All" visual reset; toggle them explicitly via setCollidersVisible!
      const vis = !e.isCollider;
      e.userVisible = vis;
      e.mesh.visible = vis;
    }
    return this.getParts();
  }

  public setCollidersVisible(visible: boolean): OutlinerPartItem[] {
    this.soloUuid = null;
    for (const e of this.entries) {
      if (!e.isCollider) continue;
      e.userVisible = visible;
      e.mesh.visible = visible;
    }
    return this.getParts();
  }

  public highlightPart(uuid: string | null): void {
    this.highlightedUuid = uuid;
    this.clearHighlight();
    if (!uuid) return;
    const entry = this.entries.find((e) => e.mesh.uuid === uuid);
    if (!entry || !entry.mesh.visible) return;
    this.highlightHelper = new THREE.BoxHelper(entry.mesh, 0xa58af8);
    this.highlightHelper.raycast = () => {};
    this.scene.add(this.highlightHelper);
  }

  public refreshHighlight(): void {
    if (this.highlightHelper) {
      this.highlightHelper.update();
    }
  }

  public getMeshByUuid(uuid: string): THREE.Mesh | null {
    return this.entries.find((e) => e.mesh.uuid === uuid)?.mesh ?? null;
  }

  private clearHighlight(): void {
    if (this.highlightHelper) {
      this.highlightHelper.removeFromParent();
      this.highlightHelper.dispose();
      this.highlightHelper = null;
    }
  }

  public dispose(): void {
    this.clearHighlight();
    this.entries = [];
  }
}
