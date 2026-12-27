import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { BackgroundMode, LightPreset } from '@raylens/shared';

export interface LightingSettings {
  preset: LightPreset;
  sunAzimuth: number;   // degrees 0..360
  sunElevation: number; // degrees -15..85
  intensity: number;    // multiplier 0.1..3.0
  exposure: number;     // toneMappingExposure 0.3..2.5
  shadows: boolean;
  toneMapping: 'aces' | 'agx';
  background: BackgroundMode;
}

interface PresetConfig {
  sunColor: number;
  sunIntensity: number;
  sunAzimuth: number;
  sunElevation: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fillColor: number;
  fillIntensity: number;
  envIntensity: number;
  exposure: number;
  shadowOpacity: number;
}

const PRESETS: Record<LightPreset, PresetConfig> = {
  // Unity URP Forward+ Daylight default
  unity_urp: {
    sunColor: 0xfff7ea,
    sunIntensity: 2.35,
    sunAzimuth: 42,
    sunElevation: 48,
    hemiSky: 0x90c2f4,
    hemiGround: 0x4d463c,
    hemiIntensity: 0.72,
    fillColor: 0xb7d4ff,
    fillIntensity: 0.35,
    envIntensity: 0.92,
    exposure: 1.05,
    shadowOpacity: 0.34,
  },
  sunset: {
    sunColor: 0xff9b52,
    sunIntensity: 2.6,
    sunAzimuth: 68,
    sunElevation: 15,
    hemiSky: 0x6f7eb8,
    hemiGround: 0x3b2c26,
    hemiIntensity: 0.65,
    fillColor: 0x7b98e8,
    fillIntensity: 0.45,
    envIntensity: 0.7,
    exposure: 1.02,
    shadowOpacity: 0.38,
  },
  // Night preset tuned specifically to inspect EmissionMap glow cleanly
  night: {
    sunColor: 0x6b92d1,
    sunIntensity: 0.48,
    sunAzimuth: -38,
    sunElevation: 38,
    hemiSky: 0x1a2847,
    hemiGround: 0x0c0e14,
    hemiIntensity: 0.32,
    fillColor: 0x2c4170,
    fillIntensity: 0.22,
    envIntensity: 0.22,
    exposure: 1.12,
    shadowOpacity: 0.25,
  },
  studio: {
    sunColor: 0xffffff,
    sunIntensity: 1.8,
    sunAzimuth: 35,
    sunElevation: 52,
    hemiSky: 0xf4f6fa,
    hemiGround: 0x474a52,
    hemiIntensity: 0.75,
    fillColor: 0xe3ebff,
    fillIntensity: 0.65,
    envIntensity: 1.05,
    exposure: 1.0,
    shadowOpacity: 0.28,
  },
  overcast: {
    sunColor: 0xe9eff8,
    sunIntensity: 0.95,
    sunAzimuth: 20,
    sunElevation: 68,
    hemiSky: 0xd5e0ee,
    hemiGround: 0x63676e,
    hemiIntensity: 1.25,
    fillColor: 0xdbe5f2,
    fillIntensity: 0.5,
    envIntensity: 0.95,
    exposure: 1.0,
    shadowOpacity: 0.16,
  },
};

export class LightingRig {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly shadowCatcher: THREE.Mesh;
  private readonly shadowMat: THREE.ShadowMaterial;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private skyMesh: THREE.Mesh;
  private skyMat: THREE.ShaderMaterial;

  private settings: LightingSettings = {
    preset: 'unity_urp',
    sunAzimuth: PRESETS.unity_urp.sunAzimuth,
    sunElevation: PRESETS.unity_urp.sunElevation,
    intensity: 1.0,
    exposure: PRESETS.unity_urp.exposure,
    shadows: true,
    toneMapping: 'aces',
    background: 'theme',
  };

  private sceneRadius = 2.0;
  private sceneCenter = new THREE.Vector3(0, 0.8, 0);
  private themeMode: 'dark' | 'light' = 'dark';
  private themeBgHex = '#0b0c10';

  constructor(private readonly scene: THREE.Scene, private readonly renderer: THREE.WebGLRenderer) {
    this.group.name = '__RayLens_LightingRig';

    this.sunLight = new THREE.DirectionalLight(0xfff7ea, 2.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.radius = 2.0;
    this.group.add(this.sunLight);
    this.group.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(0xb7d4ff, 0.35);
    this.fillLight.position.set(-4, 2.5, -5);
    this.group.add(this.fillLight);

    this.hemiLight = new THREE.HemisphereLight(0x90c2f4, 0x4d463c, 0.72);
    this.group.add(this.hemiLight);

    // Dynamic shadow catcher plane sitting right under model minY=0
    this.shadowMat = new THREE.ShadowMaterial({ opacity: 0.34, depthWrite: false });
    this.shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.shadowMat);
    this.shadowCatcher.name = '__RayLens_ShadowCatcher';
    this.shadowCatcher.rotation.x = -Math.PI / 2;
    this.shadowCatcher.position.y = -0.001;
    this.shadowCatcher.receiveShadow = true;
    this.shadowCatcher.raycast = () => {};
    this.group.add(this.shadowCatcher);

    // Procedural sky gradient dome (visible when background === 'sky')
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color(0x2d64b8) },
        uHorizon: { value: new THREE.Color(0xa9c9eb) },
        uBottom: { value: new THREE.Color(0x2a2f3a) },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uHorizon;
        uniform vec3 uBottom;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp(vWorldPos.y, -1.0, 1.0);
          vec3 col = h >= 0.0
            ? mix(uHorizon, uTop, pow(h, 0.55))
            : mix(uHorizon, uBottom, pow(-h, 0.45));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(240, 24, 16), this.skyMat);
    this.skyMesh.name = '__RayLens_SkyDome';
    this.skyMesh.raycast = () => {};
    this.skyMesh.visible = false;
    this.group.add(this.skyMesh);

    this.scene.add(this.group);
    this.initEnvironment();
    this.apply();
  }

  private initEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    pmrem.compileEquirectangularShader();
    const room = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    room.dispose();
    pmrem.dispose();
  }

  public getSettings(): LightingSettings {
    return { ...this.settings };
  }

  public setThemeColors(mode: 'dark' | 'light', canvasBgHex: string): void {
    this.themeMode = mode;
    this.themeBgHex = canvasBgHex || (mode === 'light' ? '#eef3fa' : '#0b0c10');
    this.updateBackground();
  }

  public fitToBounds(box: THREE.Box3): void {
    const size = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(this.sceneCenter);
    const maxDim = Math.max(size.x, size.y, size.z, 0.25);
    this.sceneRadius = maxDim * 0.85;

    const planeSize = Math.max(maxDim * 4.5, 4);
    this.shadowCatcher.scale.set(planeSize, planeSize, 1);
    this.shadowCatcher.position.set(this.sceneCenter.x, box.min.y - maxDim * 0.001, this.sceneCenter.z);

    const ext = Math.max(maxDim * 1.35, 1.2);
    this.sunLight.shadow.camera.left = -ext;
    this.sunLight.shadow.camera.right = ext;
    this.sunLight.shadow.camera.top = ext;
    this.sunLight.shadow.camera.bottom = -ext;
    this.sunLight.shadow.camera.near = Math.max(0.05, maxDim * 0.05);
    this.sunLight.shadow.camera.far = Math.max(25, maxDim * 8);
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.updateSunPosition();
  }

  public applyPreset(preset: LightPreset): void {
    const cfg = PRESETS[preset] ?? PRESETS.unity_urp;
    this.settings.preset = preset;
    this.settings.sunAzimuth = cfg.sunAzimuth;
    this.settings.sunElevation = cfg.sunElevation;
    this.settings.exposure = cfg.exposure;
    this.apply();
  }

  public update(patch: Partial<LightingSettings>): void {
    if (patch.preset && patch.preset !== this.settings.preset) {
      const cfg = PRESETS[patch.preset];
      this.settings.preset = patch.preset;
      this.settings.sunAzimuth = patch.sunAzimuth ?? cfg.sunAzimuth;
      this.settings.sunElevation = patch.sunElevation ?? cfg.sunElevation;
      this.settings.exposure = patch.exposure ?? cfg.exposure;
    }
    Object.assign(this.settings, patch);
    this.apply();
  }

  private apply(): void {
    const cfg = PRESETS[this.settings.preset];
    const mul = this.settings.intensity;

    this.sunLight.color.setHex(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity * mul;
    this.sunLight.castShadow = this.settings.shadows;

    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity * mul;

    this.fillLight.color.setHex(cfg.fillColor);
    this.fillLight.intensity = cfg.fillIntensity * mul;

    this.scene.environmentIntensity = cfg.envIntensity * Math.min(1.8, Math.max(0.25, mul));
    this.shadowMat.opacity = this.settings.shadows ? cfg.shadowOpacity : 0;
    this.shadowCatcher.visible = this.settings.shadows;

    this.renderer.toneMapping =
      this.settings.toneMapping === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.settings.exposure;
    this.renderer.shadowMap.enabled = this.settings.shadows;

    this.updateSunPosition();
    this.updateBackground();
  }

  private updateSunPosition(): void {
    const az = THREE.MathUtils.degToRad(this.settings.sunAzimuth);
    const el = THREE.MathUtils.degToRad(this.settings.sunElevation);
    const dist = Math.max(5, this.sceneRadius * 3.5);
    const cosEl = Math.cos(el);
    this.sunLight.position.set(
      this.sceneCenter.x + Math.sin(az) * cosEl * dist,
      this.sceneCenter.y + Math.sin(el) * dist,
      this.sceneCenter.z + Math.cos(az) * cosEl * dist
    );
    this.sunLight.target.position.copy(this.sceneCenter);
    this.sunLight.target.updateMatrixWorld();

    // Fill opposes sun horizontally
    this.fillLight.position.set(
      this.sceneCenter.x - Math.sin(az) * dist * 0.7,
      this.sceneCenter.y + dist * 0.45,
      this.sceneCenter.z - Math.cos(az) * dist * 0.7
    );
  }

  private updateBackground(): void {
    const bg = this.settings.background;
    if (bg === 'sky') {
      this.skyMesh.visible = true;
      this.scene.background = null;
      if (this.settings.preset === 'night') {
        this.skyMat.uniforms.uTop.value.setHex(0x060a16);
        this.skyMat.uniforms.uHorizon.value.setHex(0x162442);
        this.skyMat.uniforms.uBottom.value.setHex(0x080a10);
      } else if (this.settings.preset === 'sunset') {
        this.skyMat.uniforms.uTop.value.setHex(0x283561);
        this.skyMat.uniforms.uHorizon.value.setHex(0xe8905e);
        this.skyMat.uniforms.uBottom.value.setHex(0x241d21);
      } else {
        this.skyMat.uniforms.uTop.value.setHex(0x2d64b8);
        this.skyMat.uniforms.uHorizon.value.setHex(0xbad4f0);
        this.skyMat.uniforms.uBottom.value.setHex(0x2f3542);
      }
      return;
    }

    this.skyMesh.visible = false;
    if (bg === 'dark') {
      this.scene.background = new THREE.Color(0x0e0f14);
    } else if (bg === 'light') {
      this.scene.background = new THREE.Color(0xeef2f7);
    } else {
      // 'theme': match active Antigravity / Obsidian Prism surface
      if (this.settings.preset === 'night') {
        this.scene.background = new THREE.Color(0x080a12);
      } else {
        this.scene.background = new THREE.Color(
          this.themeMode === 'light' ? this.themeBgHex : this.themeBgHex
        );
      }
    }
  }

  public dispose(): void {
    this.envRenderTarget?.dispose();
    this.shadowCatcher.geometry.dispose();
    this.shadowMat.dispose();
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
  }
}
