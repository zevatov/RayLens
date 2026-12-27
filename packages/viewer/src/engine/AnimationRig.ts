import * as THREE from 'three';

export interface AnimClipInfo {
  index: number;
  name: string;
  duration: number;
}

export interface BoneInfo {
  name: string;
  depth: number;
  parentName: string;
}

export interface AnimationStateSnapshot {
  hasRigOrAnim: boolean;
  clips: AnimClipInfo[];
  activeClipIndex: number;
  playing: boolean;
  time: number;
  duration: number;
  speed: number;
  loopMode: 'repeat' | 'pingpong';
  bindPose: boolean;
  skeletonVisible: boolean;
  bones: BoneInfo[];
}

/**
 * AnimationMixer + X-Ray Skeleton Overlay (renders crisp bones & joints over skinned meshes).
 */
export class AnimationRig {
  private mixer: THREE.AnimationMixer | null = null;
  private clips: THREE.AnimationClip[] = [];
  private activeAction: THREE.AnimationAction | null = null;
  private activeClipIndex = 0;
  private playing = false;
  private speed = 1;
  private loopMode: 'repeat' | 'pingpong' = 'repeat';
  private bindPose = false;
  private skeletonVisible = false;

  private skinnedMeshes: THREE.SkinnedMesh[] = [];
  private bones: THREE.Bone[] = [];
  private boneInfos: BoneInfo[] = [];

  private skeletonGroup: THREE.Group | null = null;
  private boneLines: THREE.LineSegments | null = null;
  private jointPoints: THREE.Points | null = null;
  private bonePairs: Array<[THREE.Bone, THREE.Bone]> = [];

  constructor(private readonly scene: THREE.Scene) {}

  public bindModel(root: THREE.Object3D, clips: THREE.AnimationClip[]): AnimationStateSnapshot {
    this.dispose();

    this.clips = clips;
    this.skinnedMeshes = [];
    const boneSet = new Set<THREE.Bone>();

    root.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        const sm = obj as THREE.SkinnedMesh;
        this.skinnedMeshes.push(sm);
        if (sm.skeleton) {
          for (const b of sm.skeleton.bones) boneSet.add(b);
        }
      }
      if ((obj as THREE.Bone).isBone) {
        boneSet.add(obj as THREE.Bone);
      }
    });

    this.bones = Array.from(boneSet);
    this.boneInfos = this.bones.map((b) => {
      let depth = 0;
      let cur = b.parent;
      while (cur && (cur as THREE.Bone).isBone) {
        depth += 1;
        cur = cur.parent;
      }
      return {
        name: b.name || 'Bone',
        depth,
        parentName: b.parent && (b.parent as THREE.Bone).isBone ? b.parent.name : '(root)',
      };
    });

    if (this.bones.length > 0) {
      this.buildSkeletonOverlay();
    }

    if (clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(root);
      this.selectClip(0, false);
    }

    return this.getState();
  }

  private buildSkeletonOverlay(): void {
    this.bonePairs = [];
    for (const b of this.bones) {
      if (b.parent && (b.parent as THREE.Bone).isBone) {
        this.bonePairs.push([b.parent as THREE.Bone, b]);
      }
    }

    this.skeletonGroup = new THREE.Group();
    this.skeletonGroup.name = '__RayLens_SkeletonOverlay';
    this.skeletonGroup.visible = this.skeletonVisible;

    if (this.bonePairs.length > 0) {
      const lineGeom = new THREE.BufferGeometry();
      lineGeom.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(this.bonePairs.length * 6), 3)
      );
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x38e8ff,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.92,
      });
      this.boneLines = new THREE.LineSegments(lineGeom, lineMat);
      this.boneLines.renderOrder = 999;
      this.boneLines.frustumCulled = false;
      this.boneLines.raycast = () => {};
      this.skeletonGroup.add(this.boneLines);
    }

    if (this.bones.length > 0) {
      const ptGeom = new THREE.BufferGeometry();
      ptGeom.setAttribute(
        'position',
        new THREE.BufferAttribute(new Float32Array(this.bones.length * 3), 3)
      );
      const ptMat = new THREE.PointsMaterial({
        color: 0xffd166,
        size: 6,
        sizeAttenuation: false,
        depthTest: false,
        depthWrite: false,
      });
      this.jointPoints = new THREE.Points(ptGeom, ptMat);
      this.jointPoints.renderOrder = 1000;
      this.jointPoints.frustumCulled = false;
      this.jointPoints.raycast = () => {};
      this.skeletonGroup.add(this.jointPoints);
    }

    this.scene.add(this.skeletonGroup);
    this.syncSkeletonOverlay();
  }

  public syncSkeletonOverlay(): void {
    if (!this.skeletonGroup || !this.skeletonVisible) return;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();

    if (this.boneLines && this.bonePairs.length > 0) {
      const attr = this.boneLines.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < this.bonePairs.length; i++) {
        const [a, b] = this.bonePairs[i];
        a.getWorldPosition(pA);
        b.getWorldPosition(pB);
        attr.setXYZ(i * 2, pA.x, pA.y, pA.z);
        attr.setXYZ(i * 2 + 1, pB.x, pB.y, pB.z);
      }
      attr.needsUpdate = true;
    }

    if (this.jointPoints && this.bones.length > 0) {
      const attr = this.jointPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < this.bones.length; i++) {
        this.bones[i].getWorldPosition(pA);
        attr.setXYZ(i, pA.x, pA.y, pA.z);
      }
      attr.needsUpdate = true;
    }
  }

  public isAnimating(): boolean {
    return this.playing && Boolean(this.mixer) && !this.bindPose;
  }

  public update(deltaSec: number): void {
    if (this.mixer && this.playing && !this.bindPose) {
      this.mixer.update(deltaSec * this.speed);
    }
    if (this.skeletonVisible) {
      this.syncSkeletonOverlay();
    }
  }

  public selectClip(indexOrName: number | string, autoPlay = false): void {
    if (!this.mixer || this.clips.length === 0) return;
    let idx = typeof indexOrName === 'number' ? indexOrName : this.clips.findIndex((c) => c.name === indexOrName);
    if (idx < 0 || idx >= this.clips.length) idx = 0;

    this.bindPose = false;
    this.activeClipIndex = idx;
    if (this.activeAction) {
      this.activeAction.stop();
    }
    const clip = this.clips[idx];
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setLoop(this.loopMode === 'pingpong' ? THREE.LoopPingPong : THREE.LoopRepeat, Infinity);
    action.play();
    this.activeAction = action;
    this.playing = autoPlay;
    this.mixer.update(0);
    this.syncSkeletonOverlay();
  }

  public setPlaying(play: boolean): void {
    if (!this.mixer || this.clips.length === 0) return;
    if (play && this.bindPose) {
      this.selectClip(this.activeClipIndex, true);
      return;
    }
    this.playing = play;
  }

  public seek(timeSec: number): void {
    if (!this.mixer || !this.activeAction) return;
    this.bindPose = false;
    const dur = Math.max(0.0001, this.clips[this.activeClipIndex]?.duration ?? 1);
    const clamped = Math.max(0, Math.min(timeSec, dur));
    this.activeAction.time = clamped;
    this.mixer.update(0);
    this.syncSkeletonOverlay();
  }

  public setSpeed(speed: number): void {
    this.speed = Math.max(0.1, Math.min(speed, 4));
  }

  public setLoopMode(mode: 'repeat' | 'pingpong'): void {
    this.loopMode = mode;
    if (this.activeAction) {
      this.activeAction.setLoop(mode === 'pingpong' ? THREE.LoopPingPong : THREE.LoopRepeat, Infinity);
    }
  }

  public resetToBindPose(): void {
    this.playing = false;
    this.bindPose = true;
    if (this.activeAction) {
      this.activeAction.stop();
    }
    for (const sm of this.skinnedMeshes) {
      sm.skeleton?.pose();
    }
    this.syncSkeletonOverlay();
  }

  public setSkeletonVisible(visible: boolean): void {
    this.skeletonVisible = visible;
    if (this.skeletonGroup) {
      this.skeletonGroup.visible = visible;
      if (visible) this.syncSkeletonOverlay();
    }
  }

  public getState(): AnimationStateSnapshot {
    const activeClip = this.clips[this.activeClipIndex];
    const duration = activeClip?.duration ?? 0;
    const time = this.activeAction && !this.bindPose ? this.activeAction.time % Math.max(duration, 0.0001) : 0;
    return {
      hasRigOrAnim: this.clips.length > 0 || this.bones.length > 0,
      clips: this.clips.map((c, idx) => ({
        index: idx,
        name: c.name || `Clip_${idx}`,
        duration: c.duration,
      })),
      activeClipIndex: this.activeClipIndex,
      playing: this.playing,
      time,
      duration,
      speed: this.speed,
      loopMode: this.loopMode,
      bindPose: this.bindPose,
      skeletonVisible: this.skeletonVisible,
      bones: this.boneInfos,
    };
  }

  public dispose(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.activeAction = null;
    this.clips = [];
    this.playing = false;
    this.bindPose = false;
    this.skinnedMeshes = [];
    this.bones = [];
    this.boneInfos = [];
    this.bonePairs = [];
    if (this.skeletonGroup) {
      this.skeletonGroup.removeFromParent();
      if (this.boneLines) {
        this.boneLines.geometry.dispose();
        (this.boneLines.material as THREE.Material).dispose();
      }
      if (this.jointPoints) {
        this.jointPoints.geometry.dispose();
        (this.jointPoints.material as THREE.Material).dispose();
      }
      this.skeletonGroup = null;
      this.boneLines = null;
      this.jointPoints = null;
    }
  }
}
