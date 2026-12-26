import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from 'three-mesh-bvh';
import {
  computeBarycentric,
  computeUvPixelHit,
  createEmptyUvHit,
  estimateBrushRadiusPx,
  type SphereBrushPassport,
  type UvHitPassport,
  type Vec2,
  type Vec3,
} from '@raylens/shared';
import type { LoadedModelBundle } from './ModelLoader.js';
import type { ShaderModes } from './ShaderModes.js';

// Register three-mesh-bvh prototypes once
(THREE.BufferGeometry.prototype as unknown as { computeBoundsTree: typeof computeBoundsTree }).computeBoundsTree =
  computeBoundsTree;
(THREE.BufferGeometry.prototype as unknown as { disposeBoundsTree: typeof disposeBoundsTree }).disposeBoundsTree =
  disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface SurfacePickHit {
  mesh: THREE.Mesh;
  objectName: string;
  hierarchyPath: string;
  worldPoint: THREE.Vector3;
  worldNormal: THREE.Vector3;
  distance: number;
  subMeshIndex: number;
  triangleIndex: number;
  uvHit: UvHitPassport;
}

function buildHierarchyPath(obj: THREE.Object3D, stopAt?: THREE.Object3D): string {
  const parts: string[] = [];
  let cur: THREE.Object3D | null = obj;
  while (cur && cur !== stopAt) {
    if (cur.name) parts.push(cur.name);
    cur = cur.parent;
  }
  return parts.reverse().join('/') || obj.name || 'Mesh';
}

function getSubMeshIndex(geom: THREE.BufferGeometry, faceIndex: number): number {
  if (!geom.groups || geom.groups.length === 0) return 0;
  const idxOffset = faceIndex * 3;
  for (let i = 0; i < geom.groups.length; i++) {
    const g = geom.groups[i];
    if (idxOffset >= g.start && idxOffset < g.start + g.count) {
      return g.materialIndex ?? i;
    }
  }
  return 0;
}

export class BvhPicker {
  private raycaster = new THREE.Raycaster();
  private pickableMeshes: THREE.Mesh[] = [];
  private buildCancelled = false;
  private bundle: LoadedModelBundle | null = null;
  private shaderModes: ShaderModes | null = null;

  // Live 3D Sphere Brush indicator in scene
  public readonly brushGroup = new THREE.Group();
  private readonly brushSphere: THREE.Mesh;
  private readonly brushRing: THREE.Mesh;
  private brushRadiusMeters = 0.12;

  constructor(scene: THREE.Scene) {
    this.raycaster.firstHitOnly = true;

    this.brushGroup.name = '__RayLens_SphereBrush';
    this.brushGroup.visible = false;

    const sphMat = new THREE.MeshBasicMaterial({
      color: 0xa58af8,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.brushSphere = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), sphMat);
    this.brushSphere.raycast = () => {};
    this.brushGroup.add(this.brushSphere);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xd4c7ff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.brushRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 1.0, 40), ringMat);
    this.brushRing.raycast = () => {};
    this.brushGroup.add(this.brushRing);

    scene.add(this.brushGroup);
  }

  public getBrushRadius(): number {
    return this.brushRadiusMeters;
  }

  public setBrushRadius(meters: number): void {
    this.brushRadiusMeters = Math.max(0.005, Math.min(meters, 10));
    this.brushSphere.scale.setScalar(this.brushRadiusMeters);
    this.brushRing.scale.setScalar(this.brushRadiusMeters);
  }

  public hideBrush(): void {
    this.brushGroup.visible = false;
  }

  public showBrushAt(point: THREE.Vector3, normal: THREE.Vector3): void {
    this.brushGroup.visible = true;
    this.brushGroup.position.copy(point);
    this.brushSphere.scale.setScalar(this.brushRadiusMeters);
    this.brushRing.scale.setScalar(this.brushRadiusMeters);

    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      normal.clone().normalize()
    );
    this.brushRing.quaternion.copy(q);
    this.brushRing.position.copy(normal).multiplyScalar(0.002);
  }

  /**
   * CSP-safe time-sliced BVH construction (never fails under default-src 'none' worker restrictions,
   * stays under ~8 ms per frame so UI stays responsive on 200k+ tri models).
   */
  public bindModel(bundle: LoadedModelBundle, shaderModes: ShaderModes): void {
    this.buildCancelled = true;
    this.bundle = bundle;
    this.shaderModes = shaderModes;
    this.pickableMeshes = [];

    // Scale default brush radius proportionally to model size (~4% of diagonal)
    const size = new THREE.Vector3();
    bundle.bounds.getSize(size);
    const diag = Math.max(size.length(), 0.2);
    this.setBrushRadius(Number((diag * 0.045).toFixed(3)));

    const meshes: THREE.Mesh[] = [];
    bundle.root.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      if (m.userData.__raylensOverlay) return;
      meshes.push(m);
    });
    this.pickableMeshes = meshes;

    // Schedule incremental time-sliced boundsTree builds
    this.buildCancelled = false;
    const token = {};
    let idx = 0;

    const step = () => {
      if (this.buildCancelled || this.bundle !== bundle) return;
      const start = performance.now();
      while (idx < meshes.length && performance.now() - start < 8) {
        const geom = meshes[idx].geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
        if (geom && !geom.boundsTree && geom.getAttribute('position')) {
          try {
            geom.boundsTree = new MeshBVH(geom, { targetLeafSize: 10 });
          } catch {
            // Non-indexed or degenerate geometry falls back to standard Three raycast
          }
        }
        idx += 1;
      }
      if (idx < meshes.length && token) {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }

  public pickAtNdc(ndcX: number, ndcY: number, camera: THREE.Camera): SurfacePickHit | null {
    if (!this.bundle || this.pickableMeshes.length === 0) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

    const visibleMeshes = this.pickableMeshes.filter((m) => m.visible);
    if (visibleMeshes.length === 0) return null;

    // For skinned meshes, disable firstHitOnly temporarily so Three computes accurate posed hits
    const hasSkinned = visibleMeshes.some((m) => (m as THREE.SkinnedMesh).isSkinnedMesh);
    this.raycaster.firstHitOnly = !hasSkinned;

    const hits = this.raycaster.intersectObjects(visibleMeshes, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const mesh = hit.object as THREE.Mesh;
    const geom = mesh.geometry;
    const faceIndex = hit.faceIndex ?? 0;
    const subMeshIndex = getSubMeshIndex(geom, faceIndex);

    // Compute world normal accurately
    const worldNormal = new THREE.Vector3(0, 1, 0);
    if (hit.face) {
      worldNormal.copy(hit.face.normal).transformDirection(mesh.matrixWorld).normalize();
    }

    const uvHit = this.buildUvHit(mesh, hit, subMeshIndex, faceIndex);

    return {
      mesh,
      objectName: mesh.name || 'Mesh',
      hierarchyPath: buildHierarchyPath(mesh, this.bundle.root),
      worldPoint: hit.point.clone(),
      worldNormal,
      distance: hit.distance,
      subMeshIndex,
      triangleIndex: faceIndex,
      uvHit,
    };
  }

  private buildUvHit(
    mesh: THREE.Mesh,
    hit: THREE.Intersection,
    subMeshIndex: number,
    faceIndex: number
  ): UvHitPassport {
    const passport = createEmptyUvHit();
    passport.meshName = mesh.name || 'Mesh';
    passport.subMeshIndex = subMeshIndex;
    passport.triangleIndex = faceIndex;

    const origMat = this.shaderModes?.getOriginalMaterial(mesh, subMeshIndex) ?? null;
    const stdMat = origMat as THREE.MeshStandardMaterial | null;
    const meta = origMat ? this.bundle?.materialMeta.get(origMat.uuid) : undefined;

    if (origMat) {
      passport.materialName = origMat.name || meta?.binding?.name || '';
      passport.materialAssetPath = meta?.binding?.matAssetPath ?? '';
      passport.shaderName = meta?.binding?.shaderName || 'Standard PBR';
    }

    if (meta) {
      passport.textures = {
        baseColor: meta.slotPaths.baseColor ?? '',
        normal: meta.slotPaths.normal ?? '',
        maskMap: meta.slotPaths.maskMap ?? '',
        metallic: meta.slotPaths.metallic ?? '',
        roughness: meta.slotPaths.roughness ?? '',
        occlusion: meta.slotPaths.ao ?? '',
        emission: meta.slotPaths.emission ?? '',
      };
    }

    const geom = mesh.geometry;
    const posAttr = geom.getAttribute('position');
    const uvAttr = geom.getAttribute('uv');
    const uv1Attr = geom.getAttribute('uv1');
    if (!posAttr || !uvAttr || !hit.face) return passport;

    const { a, b, c } = hit.face;
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();

    // Respect current skeletal pose for SkinnedMesh!
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      const sk = mesh as THREE.SkinnedMesh;
      sk.getVertexPosition(a, v0).applyMatrix4(sk.matrixWorld);
      sk.getVertexPosition(b, v1).applyMatrix4(sk.matrixWorld);
      sk.getVertexPosition(c, v2).applyMatrix4(sk.matrixWorld);
    } else {
      v0.fromBufferAttribute(posAttr, a).applyMatrix4(mesh.matrixWorld);
      v1.fromBufferAttribute(posAttr, b).applyMatrix4(mesh.matrixWorld);
      v2.fromBufferAttribute(posAttr, c).applyMatrix4(mesh.matrixWorld);
    }

    const bary = computeBarycentric(
      { x: hit.point.x, y: hit.point.y, z: hit.point.z },
      { x: v0.x, y: v0.y, z: v0.z },
      { x: v1.x, y: v1.y, z: v1.z },
      { x: v2.x, y: v2.y, z: v2.z }
    );

    const uv0: Vec2 = { x: uvAttr.getX(a), y: uvAttr.getY(a) };
    const uv1: Vec2 = { x: uvAttr.getX(b), y: uvAttr.getY(b) };
    const uv2: Vec2 = { x: uvAttr.getX(c), y: uvAttr.getY(c) };

    const texFlipY = stdMat?.map ? stdMat.map.flipY : (meta?.textureFlipY ?? true);
    const imgSize = meta?.baseColorSize ?? { x: 0, y: 0 };

    const res = computeUvPixelHit({
      v0: { x: v0.x, y: v0.y, z: v0.z },
      v1: { x: v1.x, y: v1.y, z: v1.z },
      v2: { x: v2.x, y: v2.y, z: v2.z },
      uv0,
      uv1,
      uv2,
      barycentric: bary,
      textureFlipY: texFlipY,
      baseColorSize: imgSize,
      uvRepeat: stdMat?.map ? { x: stdMat.map.repeat.x, y: stdMat.map.repeat.y } : undefined,
      uvOffset: stdMat?.map ? { x: stdMat.map.offset.x, y: stdMat.map.offset.y } : undefined,
    });

    passport.hasUv = true;
    passport.barycentric = bary;
    passport.uv = res.uvCanonical;
    passport.uvWrapped = res.uvWrapped;
    passport.hasBaseColorPixel = res.hasBaseColorPixel;
    passport.baseColorSize = imgSize;
    passport.baseColorPixelTopLeft = res.baseColorPixelTopLeft;
    passport.baseColorPixelBottomLeft = res.baseColorPixelBottomLeft;
    passport.texelsPerMeter = Number(res.texelsPerMeter.toFixed(2));

    if (uv1Attr) {
      passport.hasUv1 = true;
      passport.uv1 = {
        x: uv1Attr.getX(a) * bary.x + uv1Attr.getX(b) * bary.y + uv1Attr.getX(c) * bary.z,
        y: uv1Attr.getY(a) * bary.x + uv1Attr.getY(b) * bary.y + uv1Attr.getY(c) * bary.z,
      };
    }

    return passport;
  }

  /**
   * Computes exact affected triangles, parts, and UV bounding box inside the 3D Sphere Brush
   * via `three-mesh-bvh` shapecast (ready for `sphere_3d_heal` scripts!).
   */
  public computeSphereBrushPassport(hit: SurfacePickHit): SphereBrushPassport {
    const radius = this.brushRadiusMeters;
    const center = hit.worldPoint;
    const affectedParts = new Set<string>([hit.objectName]);
    let affectedTriangles = 0;

    let minU = Infinity, minV = Infinity;
    let maxU = -Infinity, maxV = -Infinity;

    const invMat = new THREE.Matrix4();
    const localSphere = new THREE.Sphere();
    const triClosest = new THREE.Vector3();

    for (const mesh of this.pickableMeshes) {
      if (!mesh.visible) continue;
      const geom = mesh.geometry as THREE.BufferGeometry & { boundsTree?: MeshBVH };
      const bvh = geom?.boundsTree;
      if (!bvh) continue;

      invMat.copy(mesh.matrixWorld).invert();
      const maxScale = Math.max(
        new THREE.Vector3().setFromMatrixColumn(mesh.matrixWorld, 0).length(),
        new THREE.Vector3().setFromMatrixColumn(mesh.matrixWorld, 1).length(),
        new THREE.Vector3().setFromMatrixColumn(mesh.matrixWorld, 2).length(),
        1e-5
      );
      localSphere.center.copy(center).applyMatrix4(invMat);
      localSphere.radius = radius / maxScale;

      const uvAttr = geom.getAttribute('uv');
      const idxAttr = geom.index;
      let meshHitCount = 0;

      (bvh as MeshBVH).shapecast({
        intersectsBounds: (box) => box.intersectsSphere(localSphere),
        intersectsTriangle: (tri: THREE.Triangle, triIdx: number) => {
          tri.closestPointToPoint(localSphere.center, triClosest);
          if (triClosest.distanceToSquared(localSphere.center) <= localSphere.radius * localSphere.radius) {
            meshHitCount += 1;
            if (uvAttr) {
              const i0 = idxAttr ? idxAttr.getX(triIdx * 3) : triIdx * 3;
              const i1 = idxAttr ? idxAttr.getX(triIdx * 3 + 1) : triIdx * 3 + 1;
              const i2 = idxAttr ? idxAttr.getX(triIdx * 3 + 2) : triIdx * 3 + 2;
              for (const vi of [i0, i1, i2]) {
                const u = uvAttr.getX(vi);
                const v = uvAttr.getY(vi);
                if (u < minU) minU = u;
                if (v < minV) minV = v;
                if (u > maxU) maxU = u;
                if (v > maxV) maxV = v;
              }
            }
          }
          return false;
        },
      });

      if (meshHitCount > 0) {
        affectedTriangles += meshHitCount;
        affectedParts.add(mesh.name || 'Mesh');
      }
    }

    const radiusPxEstimated = estimateBrushRadiusPx(radius, hit.uvHit.texelsPerMeter);
    return {
      hasBrush: true,
      centerWorld: { x: center.x, y: center.y, z: center.z } as Vec3,
      normalWorld: { x: hit.worldNormal.x, y: hit.worldNormal.y, z: hit.worldNormal.z } as Vec3,
      radiusMeters: Number(radius.toFixed(4)),
      radiusPxEstimated,
      affectedParts: Array.from(affectedParts),
      affectedTriangles: Math.max(1, affectedTriangles),
      ...(Number.isFinite(minU)
        ? {
            uvBoundsMin: { x: Number(minU.toFixed(4)), y: Number(minV.toFixed(4)) },
            uvBoundsMax: { x: Number(maxU.toFixed(4)), y: Number(maxV.toFixed(4)) },
          }
        : {}),
    };
  }

  /** Collect all meshes whose screen-projected bounding box intersects a normalized screen rect */
  public collectMeshesInScreenRect(
    normRect: { x: number; y: number; width: number; height: number },
    camera: THREE.Camera
  ): string[] {
    const rx0 = normRect.x;
    const ry0 = normRect.y;
    const rx1 = normRect.x + normRect.width;
    const ry1 = normRect.y + normRect.height;

    const found: string[] = [];
    const box = new THREE.Box3();
    const corner = new THREE.Vector3();

    for (const mesh of this.pickableMeshes) {
      if (!mesh.visible) continue;
      box.setFromObject(mesh);
      if (box.isEmpty()) continue;

      let minSx = Infinity, minSy = Infinity, maxSx = -Infinity, maxSy = -Infinity;
      const xs = [box.min.x, box.max.x];
      const ys = [box.min.y, box.max.y];
      const zs = [box.min.z, box.max.z];
      for (const x of xs) {
        for (const y of ys) {
          for (const z of zs) {
            corner.set(x, y, z).project(camera);
            const sx = (corner.x + 1) * 0.5;
            const sy = (1 - corner.y) * 0.5;
            if (sx < minSx) minSx = sx;
            if (sy < minSy) minSy = sy;
            if (sx > maxSx) maxSx = sx;
            if (sy > maxSy) maxSy = sy;
          }
        }
      }

      if (maxSx >= rx0 && minSx <= rx1 && maxSy >= ry0 && minSy <= ry1) {
        found.push(mesh.name || 'Mesh');
      }
    }
    return Array.from(new Set(found));
  }

  public dispose(): void {
    this.buildCancelled = true;
    this.brushSphere.geometry.dispose();
    (this.brushSphere.material as THREE.Material).dispose();
    this.brushRing.geometry.dispose();
    (this.brushRing.material as THREE.Material).dispose();
  }
}
