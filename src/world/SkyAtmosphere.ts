import * as THREE from 'three';
import { MoodPreset, ThermalZone } from '../types';
import { isMobileDevice } from '../utils/device';

interface MoodColors {
  zenith: THREE.Color;
  midSky: THREE.Color;
  horizon: THREE.Color;
  fog: THREE.Color;
  fogDensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  moonIntensity: number;
  asphaltRoughnessScale: number;
}

const MOOD_TABLE: Record<MoodPreset, MoodColors> = {
  'warm-night': {
    zenith: new THREE.Color('#070b1a'),
    midSky: new THREE.Color('#1a1732'),
    horizon: new THREE.Color('#4c3024'),
    fog: new THREE.Color('#191527'),
    fogDensity: 0.0042,
    hemiSky: new THREE.Color('#4a5488'),
    hemiGround: new THREE.Color('#5a3d24'),
    hemiIntensity: 0.74,
    moonIntensity: 0.85,
    asphaltRoughnessScale: 1.0,
  },
  'purple-dusk': {
    zenith: new THREE.Color('#111638'),
    midSky: new THREE.Color('#3b2852'),
    horizon: new THREE.Color('#8e4d37'),
    fog: new THREE.Color('#2d2138'),
    fogDensity: 0.0036,
    hemiSky: new THREE.Color('#7a6ea8'),
    hemiGround: new THREE.Color('#754a32'),
    hemiIntensity: 0.98,
    moonIntensity: 0.95,
    asphaltRoughnessScale: 0.95,
  },
  'after-rain': {
    zenith: new THREE.Color('#050814'),
    midSky: new THREE.Color('#14192d'),
    horizon: new THREE.Color('#3e2d2c'),
    fog: new THREE.Color('#131726'),
    fogDensity: 0.0048,
    hemiSky: new THREE.Color('#4e6494'),
    hemiGround: new THREE.Color('#5e432c'),
    hemiIntensity: 0.78,
    moonIntensity: 0.92,
    asphaltRoughnessScale: 0.48,
  },
};

export class SkyAtmosphere {
  private skyMat: THREE.ShaderMaterial;
  private skyMesh: THREE.Mesh;
  private stars: THREE.Points;
  private dustMotes: THREE.Points;
  private dustBase: Float32Array;
  private thermalWisps: THREE.Points | null = null;
  private thermalData: Float32Array | null = null;

  public hemiLight: THREE.HemisphereLight;
  public moonLight: THREE.DirectionalLight;
  public currentMood: MoodPreset = 'warm-night';
  private fog: THREE.FogExp2;
  private scene: THREE.Scene;
  private isMobile: boolean;
  private particleAccumDt = 0;

  constructor(scene: THREE.Scene, dustTex: THREE.Texture) {
    this.scene = scene;
    this.isMobile = isMobileDevice();
    const preset = MOOD_TABLE['warm-night'];

    this.fog = new THREE.FogExp2(preset.fog.getHex(), preset.fogDensity);
    scene.fog = this.fog;

    // Atmospheric twilight/night sky dome shader with crescent moon
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: preset.zenith.clone() },
        uMidSky: { value: preset.midSky.clone() },
        uHorizon: { value: preset.horizon.clone() },
        uMoonDir: { value: new THREE.Vector3(-0.34, 0.36, -0.87).normalize() },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform vec3 uMoonDir;
        uniform float uTime;
        varying vec3 vWorldDir;

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, -0.1, 1.0);

          // Rich horizon -> mid-purple -> deep indigo gradient
          vec3 col = mix(uHorizon, uMidSky, smoothstep(-0.02, 0.24, h));
          col = mix(col, uZenith, smoothstep(0.18, 0.72, h));

          // Soft warm urban glow band near low horizon
          float cityGlow = exp(-abs(h - 0.015) * 14.0) * 0.26;
          col += vec3(0.95, 0.56, 0.24) * cityGlow;

          // Subtle dreamy cloud wisps
          float cloudBand = sin(dir.x * 7.0 + uTime * 0.03) * cos(dir.z * 6.0 - uTime * 0.02);
          float cloudMask = smoothstep(0.05, 0.42, h) * (1.0 - smoothstep(0.45, 0.85, h));
          col += vec3(0.16, 0.12, 0.22) * max(0.0, cloudBand) * cloudMask * 0.35;

          // Crescent Moon!
          float moonDot = dot(dir, uMoonDir);
          float moonDisc = smoothstep(0.99875, 0.99915, moonDot);
          vec3 shadowDir = normalize(uMoonDir + vec3(-0.018, 0.014, 0.0));
          float shadowDisc = smoothstep(0.99865, 0.99905, dot(dir, shadowDir));
          float crescent = clamp(moonDisc - shadowDisc * 0.95, 0.0, 1.0);
          float lunarHalo = pow(max(0.0, moonDot), 96.0) * 0.55 + pow(max(0.0, moonDot), 14.0) * 0.14;

          col += vec3(1.0, 0.93, 0.78) * crescent * 1.8;
          col += vec3(0.68, 0.64, 0.86) * lunarHalo;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const skyRadius = this.isMobile ? 490 : 560;
    this.skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(skyRadius, this.isMobile ? 20 : 32, this.isMobile ? 14 : 24),
      this.skyMat
    );
    this.skyMesh.renderOrder = -10;
    scene.add(this.skyMesh);

    // Starfield dome (lean count on mobile)
    const starCount = this.isMobile ? 480 : 950;
    const starPos = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const starRadius = this.isMobile ? 460 : 500;
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.12 + Math.random() * 0.88);
      starPos[i * 3] = starRadius * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = starRadius * Math.cos(phi);
      starPos[i * 3 + 2] = starRadius * Math.sin(phi) * Math.sin(theta);

      const tint = Math.random();
      const bright = 0.45 + Math.random() * 0.55;
      starColors[i * 3] = bright * (tint > 0.7 ? 1.0 : 0.86);
      starColors[i * 3 + 1] = bright * (tint > 0.7 ? 0.9 : 0.9);
      starColors[i * 3 + 2] = bright * (tint > 0.7 ? 0.72 : 1.0);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
    const starMat = new THREE.PointsMaterial({
      map: dustTex,
      size: 2.6,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(starGeo, starMat);
    scene.add(this.stars);

    // Floating warm golden dust motes around player (fewer on mobile for less overdraw)
    const dustCount = this.isMobile ? 80 : 240;
    const dustPos = new Float32Array(dustCount * 3);
    this.dustBase = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      const x = (Math.random() - 0.5) * 64;
      const y = 0.6 + Math.random() * 32;
      const z = (Math.random() - 0.5) * 64;
      dustPos[i * 3] = x;
      dustPos[i * 3 + 1] = y;
      dustPos[i * 3 + 2] = z;
      this.dustBase[i * 3] = x;
      this.dustBase[i * 3 + 1] = y;
      this.dustBase[i * 3 + 2] = z;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({
      map: dustTex,
      size: 0.34,
      color: new THREE.Color('#ffda9e'),
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.dustMotes = new THREE.Points(dustGeo, dustMat);
    this.dustMotes.frustumCulled = false;
    scene.add(this.dustMotes);

    // Lighting rig: cool night sky hemisphere + moonlight with tight player-focused shadows on mobile
    this.hemiLight = new THREE.HemisphereLight(
      preset.hemiSky.getHex(),
      preset.hemiGround.getHex(),
      preset.hemiIntensity
    );
    scene.add(this.hemiLight);

    this.moonLight = new THREE.DirectionalLight('#b4c4f0', preset.moonIntensity);
    this.moonLight.position.set(-45, 58, -95);
    this.moonLight.castShadow = !this.isMobile;
    if (!this.isMobile) {
      this.moonLight.shadow.mapSize.set(2048, 2048);
      this.moonLight.shadow.camera.near = 10;
      this.moonLight.shadow.camera.far = 220;
      this.moonLight.shadow.camera.left = -55;
      this.moonLight.shadow.camera.right = 55;
      this.moonLight.shadow.camera.top = 55;
      this.moonLight.shadow.camera.bottom = -55;
      this.moonLight.shadow.bias = -0.0005;
    }
    scene.add(this.moonLight);
    scene.add(this.moonLight.target);
  }

  public initThermalWisps(thermals: ThermalZone[], dustTex: THREE.Texture): void {
    const perThermal = this.isMobile ? 9 : 22;
    const total = thermals.length * perThermal;
    if (total === 0) return;

    const positions = new Float32Array(total * 3);
    this.thermalData = new Float32Array(total * 6);

    let idx = 0;
    for (const tz of thermals) {
      for (let i = 0; i < perThermal; i++) {
        const phase = Math.random();
        const angle = Math.random() * Math.PI * 2;
        const r = tz.radius * (0.35 + Math.random() * 0.65);
        const y = tz.minY + phase * (tz.maxY - tz.minY);
        positions[idx * 3] = tz.position.x + Math.cos(angle) * r;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = tz.position.z + Math.sin(angle) * r;

        this.thermalData[idx * 6] = tz.position.x;
        this.thermalData[idx * 6 + 1] = tz.position.z;
        this.thermalData[idx * 6 + 2] = r;
        this.thermalData[idx * 6 + 3] = tz.minY;
        this.thermalData[idx * 6 + 4] = tz.maxY;
        this.thermalData[idx * 6 + 5] = phase;
        idx++;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: dustTex,
      size: 0.72,
      color: new THREE.Color('#ffd386'),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.thermalWisps = new THREE.Points(geo, mat);
    this.thermalWisps.frustumCulled = false;
    this.scene.add(this.thermalWisps);
  }

  public setMood(mood: MoodPreset): number {
    this.currentMood = mood;
    const p = MOOD_TABLE[mood];
    this.skyMat.uniforms.uZenith.value.copy(p.zenith);
    this.skyMat.uniforms.uMidSky.value.copy(p.midSky);
    this.skyMat.uniforms.uHorizon.value.copy(p.horizon);
    this.fog.color.copy(p.fog);
    this.fog.density = p.fogDensity;
    this.hemiLight.color.copy(p.hemiSky);
    this.hemiLight.groundColor.copy(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;
    this.moonLight.intensity = p.moonIntensity;
    return p.asphaltRoughnessScale;
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3): void {
    this.skyMat.uniforms.uTime.value = elapsed;
    this.skyMesh.position.set(playerPos.x, 0, playerPos.z);
    this.stars.position.set(playerPos.x, 0, playerPos.z);

    // Keep shadow frustum centered near player when shadows are active
    if (this.moonLight.castShadow) {
      this.moonLight.position.set(playerPos.x - 45, 58, playerPos.z - 95);
      this.moonLight.target.position.set(playerPos.x, 0, playerPos.z);
      this.moonLight.target.updateMatrixWorld();
    }

    // Throttle particle CPU + GPU buffer upload to ~30 Hz on mobile (visually seamless!)
    this.particleAccumDt += dt;
    const minStep = this.isMobile ? 0.032 : 0.0;
    if (this.particleAccumDt < minStep) return;
    const stepDt = this.particleAccumDt;
    this.particleAccumDt = 0;

    // Wrap ambient floating dust motes smoothly around player
    const dAttr = this.dustMotes.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = dAttr.array as Float32Array;
    const span = 60;
    const half = span * 0.5;
    const dustCount = arr.length / 3;
    for (let i = 0; i < dustCount; i++) {
      let wx = this.dustBase[i * 3] + Math.sin(elapsed * 0.35 + i) * 0.8;
      const wy = this.dustBase[i * 3 + 1] + Math.cos(elapsed * 0.45 + i * 1.7) * 0.5;
      let wz = this.dustBase[i * 3 + 2] + Math.cos(elapsed * 0.3 + i * 0.7) * 0.8;

      wx = playerPos.x + ((((wx - playerPos.x + half) % span) + span) % span) - half;
      wz = playerPos.z + ((((wz - playerPos.z + half) % span) + span) % span) - half;
      arr[i * 3] = wx;
      arr[i * 3 + 1] = wy;
      arr[i * 3 + 2] = wz;
    }
    dAttr.needsUpdate = true;

    // Swirl subtle warm thermal breeze wisps upwards
    if (this.thermalWisps && this.thermalData) {
      const tAttr = this.thermalWisps.geometry.getAttribute('position') as THREE.BufferAttribute;
      const tArr = tAttr.array as Float32Array;
      const count = tArr.length / 3;
      for (let i = 0; i < count; i++) {
        const cx = this.thermalData[i * 6];
        const cz = this.thermalData[i * 6 + 1];
        const rad = this.thermalData[i * 6 + 2];
        const minY = this.thermalData[i * 6 + 3];
        const maxY = this.thermalData[i * 6 + 4];
        const phase = (this.thermalData[i * 6 + 5] + stepDt * 0.14) % 1.0;
        this.thermalData[i * 6 + 5] = phase;

        const angle = phase * Math.PI * 4.5 + i * 0.9;
        const r = rad * (0.8 + 0.28 * Math.sin(phase * Math.PI));
        tArr[i * 3] = cx + Math.cos(angle) * r;
        tArr[i * 3 + 1] = minY + phase * (maxY - minY);
        tArr[i * 3 + 2] = cz + Math.sin(angle) * r;
      }
      tAttr.needsUpdate = true;
    }
  }
}
