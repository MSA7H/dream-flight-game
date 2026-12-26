import './style.css';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import { MoodPreset, MovementState } from './types';
import { SkyAtmosphere } from './world/SkyAtmosphere';
import { NeighborhoodWorld } from './world/NeighborhoodWorld';
import { DreamerController } from './player/DreamerController';
import { SoundEngine } from './audio/SoundEngine';
import { InputManager } from './input/InputManager';

const STATE_UI: Record<MovementState, { label: string; dot: string }> = {
  idle: { label: 'وقوف في الشارع', dot: '#a8b8d8' },
  walk: { label: 'مشي هادئ', dot: '#9ec4e8' },
  run: { label: 'ركض طبيعي', dot: '#7ecbff' },
  skate: { label: 'تزلج حالم فائق السرعة ⚡', dot: '#5ce1ff' },
  takeoff: { label: 'إقلاع بالسترة ✦', dot: '#ffd27d' },
  fly: { label: 'تحليق فوق الحي ☾', dot: '#ffae45' },
};

const MOOD_LIST: { id: MoodPreset; label: string }[] = [
  { id: 'warm-night', label: 'ليلة دافئة' },
  { id: 'purple-dusk', label: 'غسق المساء' },
  { id: 'after-rain', label: 'بعد المطر' },
];

class DreamFlightApp {
  private renderer!: THREE.WebGLRenderer;
  private composer!: EffectComposer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;

  private world!: NeighborhoodWorld;
  private sky!: SkyAtmosphere;
  private player!: DreamerController;
  private sound = new SoundEngine();
  private input!: InputManager;

  private clock = new THREE.Clock();
  private elapsed = 0;
  private isStarted = false;
  private moodIndex = 0;
  private toastTimeout: number | null = null;

  // DOM Elements
  private introOverlay = document.getElementById('intro-overlay')!;
  private loadingWrap = document.getElementById('loading-wrap')!;
  private loadingFill = document.getElementById('loading-fill')!;
  private loadingText = document.getElementById('loading-text')!;
  private startBtn = document.getElementById('start-btn')!;
  private hud = document.getElementById('hud')!;

  private stateLabelEl = document.getElementById('state-label')!;
  private stateDotEl = document.getElementById('state-dot')!;
  private speedValEl = document.getElementById('speed-val')!;
  private altValEl = document.getElementById('alt-val')!;
  private momentumFillEl = document.getElementById('momentum-fill')!;
  private jacketStatusTagEl = document.getElementById('jacket-status-tag')!;
  private camLabelEl = document.getElementById('cam-label')!;
  private moodLabelEl = document.getElementById('mood-label')!;
  private soundIconEl = document.getElementById('sound-icon')!;
  private dreamToastEl = document.getElementById('dream-toast')!;
  private controlsPanelEl = document.getElementById('controls-panel')!;

  public async boot(): Promise<void> {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

    const isMobile =
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      window.matchMedia('(pointer: coarse)').matches;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isMobile,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b0e1e');

    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.08, 780);
    this.camera.position.set(0, 2.4, 31);

    // Post-Processing Composer with subtle cinematic warm amber Bloom!
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.32, // velvety amber streetlight bloom without washing out windows/moon
      0.56, // radius
      0.80  // threshold
    );
    this.composer.addPass(bloomPass);
    this.composer.addPass(new OutputPass());

    this.input = new InputManager(canvas);

    // Build World + Character from Blender 4.0 GLB assets
    const gltfLoader = new GLTFLoader();
    const texLoader = new THREE.TextureLoader();

    this.world = new NeighborhoodWorld(this.scene);
    const { dustTex } = await this.world.build(gltfLoader, texLoader, (pct, msg) => {
      this.setLoadProgress(pct, msg);
    });

    this.sky = new SkyAtmosphere(this.scene, dustTex);
    this.sky.initThermalWisps(this.world.thermals, dustTex);

    this.setLoadProgress(90, 'جارٍ تحميل الشخصية والسترة القماشية...');
    this.player = new DreamerController(this.scene);
    await this.player.load(gltfLoader);
    this.player.onToast = (msg) => this.showToast(msg);

    this.setLoadProgress(100, 'الحلم جاهز...');
    this.loadingWrap.classList.add('hidden');
    this.startBtn.classList.remove('hidden');

    this.bindUIEvents();
    this.exposeDebugHooks();

    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('orientationchange', () => {
      window.setTimeout(() => this.onResize(), 180);
    });

    this.clock.start();
    this.animate();
  }

  private setLoadProgress(pct: number, text: string): void {
    this.loadingFill.style.width = `${pct}%`;
    this.loadingText.textContent = text;
  }

  private zipBtnLabelEl = document.getElementById('zip-btn-label');
  private touchZipEl = document.getElementById('touch-zip');
  private touchZipLabelEl = document.getElementById('touch-zip-label');
  private touchFlyLabelEl = document.getElementById('touch-fly-label');
  private zipPillEl = document.getElementById('btn-zipper');

  private async requestLandscapeFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore if browser/WebView disallows programmatic fullscreen
    }
    try {
      const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
      if (orient && typeof orient.lock === 'function') {
        await orient.lock('landscape');
      }
    } catch {
      // Orientation lock handled natively in Android APK Manifest
    }
  }

  private bindUIEvents(): void {
    this.startBtn.addEventListener('click', () => {
      this.startBtn.blur();
      void this.requestLandscapeFullscreen();
      this.startGame();
    });

    document.getElementById('btn-camera')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      const mode = this.player.toggleCamera();
      this.camLabelEl.textContent = mode === 'first-person' ? 'شخص أول' : 'شخص ثالث';
    });

    document.getElementById('btn-zipper')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.sound.init();
      this.player.toggleZipper(this.sound);
    });

    document.getElementById('btn-mood')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.cycleMood();
    });

    document.getElementById('btn-sound')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.sound.init();
      this.sound.setMuted(!this.sound.muted);
      this.soundIconEl.textContent = this.sound.muted ? '🔇' : '🔊';
    });

    document.getElementById('btn-fullscreen')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      if (document.fullscreenElement) {
        void document.exitFullscreen?.();
      } else {
        void this.requestLandscapeFullscreen();
      }
    });

    document.getElementById('btn-help')?.addEventListener('click', (e) => {
      (e.currentTarget as HTMLElement).blur();
      this.controlsPanelEl.classList.toggle('collapsed');
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'KeyH' && !e.repeat) {
        this.controlsPanelEl.classList.toggle('collapsed');
      }
      if (!this.isStarted && (e.code === 'Enter' || e.code === 'Space')) {
        this.startGame();
      }
    });
  }

  private startGame(): void {
    if (this.isStarted) return;
    this.isStarted = true;
    this.input.sample();
    this.sound.init();
    this.introOverlay.classList.remove('visible');
    this.hud.classList.remove('hidden');
    const isTouch = document.body.classList.contains('is-touch');
    this.showToast(
      isTouch
        ? 'ادفع عصا التحكم للأمام للتزلج السريع، ثم اضغط «طيران ✦» للتحليق بسترتك!'
        : 'امشِ واركض في الشارع (W + Shift) لتبدأ بالتزلج، ثم Z و Space للطيران'
    );
  }

  private cycleMood(): void {
    this.moodIndex = (this.moodIndex + 1) % MOOD_LIST.length;
    const item = MOOD_LIST[this.moodIndex];
    const roughScale = this.sky.setMood(item.id);
    this.world.setAsphaltRoughnessScale(roughScale);
    this.moodLabelEl.textContent = item.label;
    this.showToast(`أجواء الحلم: ${item.label}`);
  }

  private showToast(msg: string): void {
    this.dreamToastEl.textContent = msg;
    this.dreamToastEl.classList.add('show');
    if (this.toastTimeout !== null) {
      window.clearTimeout(this.toastTimeout);
    }
    this.toastTimeout = window.setTimeout(() => {
      this.dreamToastEl.classList.remove('show');
    }, 4200);
  }

  private updateHUD(): void {
    const st = STATE_UI[this.player.movementState];
    this.stateLabelEl.textContent = st.label;
    this.stateDotEl.style.background = st.dot;
    this.stateDotEl.style.boxShadow = `0 0 10px ${st.dot}`;

    const kmh = Math.round(Math.hypot(this.player.velocity.x, this.player.velocity.z) * 3.6);
    this.speedValEl.textContent = String(kmh);
    this.altValEl.textContent = Math.max(0, this.player.position.y).toFixed(1);

    this.momentumFillEl.style.width = `${Math.round(this.player.momentumGauge * 100)}%`;

    if (this.player.flapGrip > 0.5) {
      this.jacketStatusTagEl.textContent = 'السترة مفرودة كأجنحة ✦';
      if (this.zipBtnLabelEl) this.zipBtnLabelEl.textContent = 'إفلات السترة';
      if (this.touchZipLabelEl) this.touchZipLabelEl.textContent = 'إفلات';
      if (this.touchFlyLabelEl) this.touchFlyLabelEl.textContent = 'صعود ↑';
      this.touchZipEl?.classList.add('toggled-on');
      this.zipPillEl?.classList.add('active-pill');
    } else if (this.player.zipOpen > 0.5) {
      this.jacketStatusTagEl.textContent = 'السحّابة مفتوحة';
      if (this.zipBtnLabelEl) this.zipBtnLabelEl.textContent = 'إغلاق السحّابة';
      if (this.touchZipLabelEl) this.touchZipLabelEl.textContent = 'مفتوحة';
      if (this.touchFlyLabelEl) this.touchFlyLabelEl.textContent = 'طيران';
      this.touchZipEl?.classList.add('toggled-on');
      this.zipPillEl?.classList.add('active-pill');
    } else {
      this.jacketStatusTagEl.textContent = 'السترة مغلقة';
      if (this.zipBtnLabelEl) this.zipBtnLabelEl.textContent = 'فتح السحّابة';
      if (this.touchZipLabelEl) this.touchZipLabelEl.textContent = 'السحّابة';
      if (this.touchFlyLabelEl) this.touchFlyLabelEl.textContent = 'طيران';
      this.touchZipEl?.classList.remove('toggled-on');
      this.zipPillEl?.classList.remove('active-pill');
    }

    this.camLabelEl.textContent =
      this.player.cameraMode === 'first-person' ? 'شخص أول' : 'شخص ثالث';
  }

  private exposeDebugHooks(): void {
    (window as unknown as Record<string, unknown>).__dreamGame = {
      start: () => this.startGame(),
      setMood: (idx: number) => {
        this.moodIndex = (idx + MOOD_LIST.length - 1) % MOOD_LIST.length;
        this.cycleMood();
      },
      setCameraMode: (mode: 'third-person' | 'first-person') => {
        if (this.player.cameraMode !== mode) {
          this.player.toggleCamera();
        }
      },
      demoPose: (mode: 'street' | 'skate' | 'streetlight-fly' | 'rooftop-fly' | 'first-person-fly') => {
        this.startGame();
        if (mode === 'street') {
          this.player.position.set(0, 0, 22);
          this.player.velocity.set(0, 0, -3.5);
          this.player.isGrounded = true;
          this.player.zipOpenTarget = 0;
          this.player.flapGripTarget = 0;
          this.player.cameraMode = 'third-person';
        } else if (mode === 'skate') {
          this.player.position.set(0, 0, 14);
          this.player.velocity.set(0, 0, -21);
          this.player.isGrounded = true;
          this.player.skateBlend = 1;
          this.player.runSustainTime = 4.5;
          this.player.zipOpenTarget = 1;
          this.player.flapGripTarget = 0;
          this.player.cameraMode = 'third-person';
        } else if (mode === 'streetlight-fly') {
          this.player.position.set(0, 8.2, 6);
          this.player.velocity.set(0, 0.8, -17);
          this.player.isGrounded = false;
          this.player.zipOpenTarget = 1;
          this.player.zipOpen = 1;
          this.player.flapGripTarget = 1;
          this.player.flapGrip = 1;
          this.player.flightBlend = 1;
          this.player.cameraMode = 'third-person';
          this.player.cameraYaw = 0.28;
          this.player.cameraPitch = 0.10;
        } else if (mode === 'rooftop-fly') {
          this.player.position.set(-2.5, 14.5, -18);
          this.player.velocity.set(0, 0.3, -18);
          this.player.isGrounded = false;
          this.player.zipOpenTarget = 1;
          this.player.zipOpen = 1;
          this.player.flapGripTarget = 1;
          this.player.flapGrip = 1;
          this.player.flightBlend = 1;
          this.player.cameraMode = 'third-person';
          this.player.cameraYaw = -0.32;
          this.player.cameraPitch = 0.22;
        } else if (mode === 'first-person-fly') {
          this.player.position.set(0, 8.6, 2);
          this.player.velocity.set(0, 0.4, -18);
          this.player.isGrounded = false;
          this.player.zipOpenTarget = 1;
          this.player.zipOpen = 1;
          this.player.flapGripTarget = 1;
          this.player.flapGrip = 1;
          this.player.flightBlend = 1;
          this.player.cameraMode = 'first-person';
          this.player.cameraBlend = 1;
          this.player.cameraYaw = 0;
          this.player.cameraPitch = 0.22;
        }
      },
      getState: () => ({
        started: this.isStarted,
        movementState: this.player.movementState,
        pos: this.player.position.toArray().map((n) => Number(n.toFixed(2))),
        speedKmh: Math.round(Math.hypot(this.player.velocity.x, this.player.velocity.z) * 3.6),
        zipOpen: Number(this.player.zipOpen.toFixed(2)),
        flapGrip: Number(this.player.flapGrip.toFixed(2)),
        cameraMode: this.player.cameraMode,
      }),
    };
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
  }

  private animate = (): void => {
    requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += dt;

    if (this.isStarted) {
      const sample = this.input.sample();
      if (sample.moodTogglePressed) {
        this.cycleMood();
      }
      this.player.update(dt, this.elapsed, sample, this.world, this.sound, this.camera);
      this.updateHUD();
    } else {
      // Gentle atmospheric flyover camera behind the waiting Dreamer while intro card is open!
      const angle = Math.sin(this.elapsed * 0.16) * 0.35;
      this.camera.position.set(Math.sin(angle) * 6.5, 4.2 + Math.sin(this.elapsed * 0.4) * 0.4, 34);
      this.camera.lookAt(0, 3.2, 8);
    }

    this.world.update(this.elapsed, this.player.position);
    this.sky.update(dt, this.elapsed, this.player.position);

    this.composer.render();
  };
}

const app = new DreamFlightApp();
app.boot().catch((err) => {
  console.error('DreamFlight boot error:', err);
  const lt = document.getElementById('loading-text');
  if (lt) lt.textContent = `حدث خطأ أثناء التحميل: ${String(err)}`;
});
