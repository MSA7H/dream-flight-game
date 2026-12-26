import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CameraMode, InputState, MovementState } from '../types';
import { NeighborhoodWorld } from '../world/NeighborhoodWorld';
import { SoundEngine } from '../audio/SoundEngine';
import { isMobileDevice } from '../utils/device';

interface FlapClothData {
  mesh: THREE.Mesh;
  side: -1 | 1;
  restPos: Float32Array;
  uNorm: Float32Array; // 0 = attached side seam, 1 = free front zipper edge
  vNorm: Float32Array; // 0 = bottom hem (gripped by hand), 1 = top shoulder/collar
}

interface AirTrail {
  mesh: THREE.Mesh;
  points: THREE.Vector3[];
  maxPoints: number;
  width: number;
}

export class DreamerController {
  public position = new THREE.Vector3(0, 0.0, 26);
  public velocity = new THREE.Vector3(0, 0, 0);
  public yaw = 0; // 0 faces -Z straight down Main Dream Avenue!
  public cameraYaw = 0;
  public cameraPitch = 0.14;
  public cameraMode: CameraMode = 'third-person';
  public cameraBlend = 0; // 0 = 3rd person, 1 = 1st person

  // Dream mechanics state
  public movementState: MovementState = 'idle';
  public isGrounded = true;
  public zipOpenTarget = 0; // 0 zipped, 1 unzipped
  public zipOpen = 0;
  public flapGripTarget = 0; // 0 relaxed, 1 hands holding left & right jacket edges
  public flapGrip = 0;
  public runSustainTime = 0; // builds automatically while running -> morphs into Dream-Skating!
  public skateBlend = 0; // 0 normal run/walk, 1 frictionless dream-skating
  public flightBlend = 0; // 0 ground, 1 soaring flight
  public momentumGauge = 0; // 0..1 UI readout

  // Public callbacks for poetic HUD notifications
  public onToast?: (text: string) => void;

  // Rig references loaded from Blender character_dreamer.glb
  public root = new THREE.Group();
  private modelRoot!: THREE.Object3D;
  private hips!: THREE.Object3D;
  private torso!: THREE.Object3D;
  private head!: THREE.Object3D;
  private headMeshes: THREE.Object3D[] = [];
  private shoulderL!: THREE.Object3D;
  private shoulderR!: THREE.Object3D;
  private elbowL!: THREE.Object3D;
  private elbowR!: THREE.Object3D;
  private handL!: THREE.Object3D;
  private handR!: THREE.Object3D;
  private hipL!: THREE.Object3D;
  private hipR!: THREE.Object3D;
  private kneeL!: THREE.Object3D;
  private kneeR!: THREE.Object3D;
  private footL!: THREE.Object3D;
  private footR!: THREE.Object3D;
  private zipperSlider!: THREE.Object3D;

  private flapLeft!: FlapClothData;
  private flapRight!: FlapClothData;

  // Animation timers & smoothness helpers
  private stridePhase = 0;
  private skatePhase = 0;
  private lastStepSign = 1;
  private bodyRoll = 0;
  private bodyPitch = 0;
  private zipAnimTimer = 0;
  private smoothCamPos = new THREE.Vector3(0, 2.5, 31);
  private smoothCamLook = new THREE.Vector3(0, 1.4, 20);
  private hasShownSkateToast = false;
  private hasShownStreetlightToast = false;
  private hasShownRooftopToast = false;

  // Subtle silvery-amber dream air trails (from sneakers during skating & jacket tips during flight)
  private trails: { leftHand: AirTrail; rightHand: AirTrail; leftFoot: AirTrail; rightFoot: AirTrail } | null = null;
  private contactShadow: THREE.Mesh | null = null;
  private lastSupportY = 0;
  private scene: THREE.Scene;
  private isMobile = isMobileDevice();

  // Pre-allocated scratch math objects (zero per-frame GC churn!)
  private _invTorso = new THREE.Matrix4();
  private _v1 = new THREE.Vector3();
  private _v2 = new THREE.Vector3();
  private _v3 = new THREE.Vector3();
  private _v4 = new THREE.Vector3();
  private _v5 = new THREE.Vector3();
  private _v6 = new THREE.Vector3();
  private flapsAtRest = false;
  private clothFrame = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.position.copy(this.position);
    this.scene.add(this.root);

    if (this.isMobile) {
      this.contactShadow = this.createContactShadow();
      this.scene.add(this.contactShadow);
    }
  }

  private createContactShadow(): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, 'rgba(6, 8, 16, 0.58)');
    grad.addColorStop(0.55, 'rgba(6, 8, 16, 0.25)');
    grad.addColorStop(1, 'rgba(6, 8, 16, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);

    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const geo = new THREE.PlaneGeometry(1.35, 1.35);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(this.position.x, 0.03, this.position.z);
    return mesh;
  }

  public async load(loader: GLTFLoader): Promise<void> {
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.load('./models/character_dreamer.glb', resolve, undefined, reject);
    });

    this.modelRoot = gltf.scene;
    this.modelRoot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = !this.isMobile;
        m.receiveShadow = !this.isMobile;
        // Make jacket flaps double-sided & crisp for both 3rd & 1st person views
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        mats.forEach((mat) => {
          if (mat instanceof THREE.MeshStandardMaterial) {
            if (m.name.includes('JacketFlap')) {
              mat.side = THREE.DoubleSide;
              mat.roughness = 0.54;
            }
          }
        });
      }
    });

    this.root.add(this.modelRoot);

    const findNode = (name: string): THREE.Object3D => {
      const node = this.modelRoot.getObjectByName(name);
      if (!node) throw new Error(`Missing Blender rig node: ${name}`);
      return node;
    };

    this.hips = findNode('Hips');
    this.torso = findNode('Torso');
    this.head = findNode('Head');
    this.shoulderL = findNode('ShoulderL');
    this.shoulderR = findNode('ShoulderR');
    this.elbowL = findNode('ElbowL');
    this.elbowR = findNode('ElbowR');
    this.handL = findNode('HandL');
    this.handR = findNode('HandR');
    this.hipL = findNode('HipL');
    this.hipR = findNode('HipR');
    this.kneeL = findNode('KneeL');
    this.kneeR = findNode('KneeR');
    this.footL = findNode('FootL');
    this.footR = findNode('FootR');
    this.zipperSlider = findNode('ZipperSlider');

    // Collect head child meshes so we hide ONLY head in First-Person mode (keeping arms, jacket flaps & sneakers visible!)
    this.head.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        this.headMeshes.push(child);
      }
    });

    // Prepare real-time cloth vertex data for JacketFlapLeft and JacketFlapRight
    this.flapLeft = this.initFlapCloth(findNode('JacketFlapLeft') as THREE.Mesh, -1);
    this.flapRight = this.initFlapCloth(findNode('JacketFlapRight') as THREE.Mesh, 1);

    // Build delicate gossamer dream-wind wisps (subtle, below bloom threshold)
    this.trails = {
      leftHand: this.createAirTrail(20, 0.048, '#caa876', 0.11),
      rightHand: this.createAirTrail(20, 0.048, '#caa876', 0.11),
      leftFoot: this.createAirTrail(16, 0.040, '#88aed4', 0.11),
      rightFoot: this.createAirTrail(16, 0.040, '#88aed4', 0.11),
    };
  }

  private initFlapCloth(mesh: THREE.Mesh, side: -1 | 1): FlapClothData {
    // Clone geometry so we deform cleanly every frame
    mesh.geometry = mesh.geometry.clone();
    mesh.frustumCulled = false;

    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const count = posAttr.count;
    const restPos = new Float32Array(posAttr.array.length);
    restPos.set(posAttr.array as Float32Array);

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const y = restPos[i * 3 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    const uNorm = new Float32Array(count);
    const vNorm = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const rx = restPos[i * 3];
      const ry = restPos[i * 3 + 1];
      const rz = restPos[i * 3 + 2];

      // vNorm: 0 at bottom hem, 1 at top collar/shoulder
      vNorm[i] = THREE.MathUtils.clamp((ry - minY) / Math.max(0.001, maxY - minY), 0, 1);

      // Angle in XZ plane: side seam is around 22 deg, front center zipper (-Z) is around 89 deg
      const angRad = Math.atan2(-rz, rx * side);
      const angDeg = THREE.MathUtils.radToDeg(angRad);
      uNorm[i] = THREE.MathUtils.clamp((angDeg - 22) / 67, 0, 1);
    }

    return { mesh, side, restPos, uNorm, vNorm };
  }

  private createAirTrail(maxPoints: number, width: number, colorHex: string, opacity: number): AirTrail {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(maxPoints * 2 * 3);
    const uvs = new Float32Array(maxPoints * 2 * 2);
    const indices: number[] = [];

    for (let i = 0; i < maxPoints; i++) {
      const t = i / (maxPoints - 1);
      uvs[i * 4] = t;
      uvs[i * 4 + 1] = 0;
      uvs[i * 4 + 2] = t;
      uvs[i * 4 + 3] = 1;
      if (i < maxPoints - 1) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, b, c, b, d, c);
      }
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uColor: { value: new THREE.Color(colorHex) },
        uOpacity: { value: 0 },
        uMaxOpacity: { value: opacity },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float fadeTail = pow(1.0 - vUv.x, 1.6) * smoothstep(0.0, 0.15, vUv.x);
          float edgeSoft = sin(vUv.y * 3.14159265);
          gl_FragColor = vec4(uColor, fadeTail * edgeSoft * uOpacity);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    const points: THREE.Vector3[] = [];
    for (let i = 0; i < maxPoints; i++) {
      points.push(this.position.clone());
    }
    return { mesh, points, maxPoints, width };
  }

  public toggleCamera(): CameraMode {
    this.cameraMode = this.cameraMode === 'third-person' ? 'first-person' : 'third-person';
    this.onToast?.(
      this.cameraMode === 'first-person'
        ? 'منظور الشخص الأول — شاهد يديك تمسك أطراف السترة والشارع ينزلق تحت قدميك'
        : 'منظور الشخص الثالث السينمائي'
    );
    return this.cameraMode;
  }

  private lastZipToggleAt = 0;

  public toggleZipper(sound: SoundEngine): void {
    const now = performance.now();
    if (now - this.lastZipToggleAt < 220) return;
    this.lastZipToggleAt = now;

    if (this.flightBlend > 0.35 && this.zipOpenTarget > 0.5) {
      // Can't zip closed while holding the flaps in midair; gently release to descend first
      this.flapGripTarget = 0;
      this.onToast?.('أفلتّ أطراف السترة — هبوط تدريجي نحو الشارع');
      return;
    }
    this.zipOpenTarget = this.zipOpenTarget > 0.5 ? 0 : 1;
    this.zipAnimTimer = 0.42;
    sound.playZipper(this.zipOpenTarget > 0.5);
    this.onToast?.(
      this.zipOpenTarget > 0.5
        ? 'تم سحب السحّابة — السترة مفتوحة وجاهزة لالتقاط الهواء'
        : 'تم إغلاق سحّابة السترة'
    );
  }

  public update(
    dt: number,
    elapsed: number,
    input: InputState,
    world: NeighborhoodWorld,
    sound: SoundEngine,
    camera: THREE.PerspectiveCamera
  ): void {
    const safeDt = Math.min(dt, 0.05);

    // 1. Handle camera look input & mode toggles
    this.cameraYaw -= input.lookDeltaX;
    this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + input.lookDeltaY, -0.58, 0.85);

    if (input.cameraTogglePressed) {
      this.toggleCamera();
    }
    if (input.zipperTogglePressed) {
      this.toggleZipper(sound);
    }

    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);

    // 2. Trigger Jacket Grip & Flight!
    if (input.flyTogglePressed) {
      if (this.isGrounded) {
        // Auto-unzip fluidly if still zipped when player initiates flight!
        if (this.zipOpenTarget < 0.5) {
          this.zipOpenTarget = 1;
          this.zipAnimTimer = 0.35;
          sound.playZipper(true);
        }
        this.flapGripTarget = 1;
        sound.playWingCatch();

        // Give gentle dream takeoff impulse scaled by running/skating speed!
        const forwardDir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
        const takeoffBoostSpeed = Math.max(horizSpeed, 9.2);
        this.velocity.x = forwardDir.x * takeoffBoostSpeed;
        this.velocity.z = forwardDir.z * takeoffBoostSpeed;
        this.velocity.y = 3.2 + Math.min(3.8, horizSpeed * 0.16);
        this.isGrounded = false;
        this.position.y += 0.15;
        this.onToast?.('أمسكت طرفي السترة باليمين واليسار — الهواء يرفعك شيئاً فشيئاً!');
      } else {
        // In mid-air: pressing Space toggles/re-engages full wing grip & climb pulse
        if (this.flapGripTarget < 0.5) {
          this.flapGripTarget = 1;
          sound.playWingCatch();
        }
      }
    }

    // Smoothly animate zipper & grip transitions
    this.zipOpen = THREE.MathUtils.damp(this.zipOpen, this.zipOpenTarget, 8.5, safeDt);
    this.flapGrip = THREE.MathUtils.damp(this.flapGrip, this.flapGripTarget, 7.0, safeDt);
    if (this.zipAnimTimer > 0) this.zipAnimTimer = Math.max(0, this.zipAnimTimer - safeDt);

    // 3. Locomotion & Aerodynamic Physics
    const moveMag = Math.min(1, Math.hypot(input.forward, input.right));

    if (this.isGrounded) {
      this.updateGroundLocomotion(safeDt, input, moveMag, sound);
    } else {
      this.updateFlightPhysics(safeDt, input, world, sound);
    }

    // 4. Integrate Position & Resolve World / Rooftop Collisions
    this.integrateAndCollide(safeDt, world, sound);

    // 5. Update Poetic Altitude Milestones
    if (!this.isGrounded) {
      if (this.position.y > 6.8 && !this.hasShownStreetlightToast) {
        this.hasShownStreetlightToast = true;
        this.onToast?.('أنت الآن بمستوى أعمدة الإنارة المتوهجة...');
      }
      if (this.position.y > 11.5 && !this.hasShownRooftopToast) {
        this.hasShownRooftopToast = true;
        this.onToast?.('أعلى من سطوح البيوت! واصل التحليق أو اضغط C للهبوط بهدوء');
      }
    }

    // 6. Update Skeleton Animation + Real-Time Jacket Cloth Wing Deformation + Trails
    const currentHorizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.momentumGauge = THREE.MathUtils.clamp(currentHorizSpeed / 22.0, 0, 1);

    this.root.position.copy(this.position);
    this.root.rotation.y = this.yaw;

    this.animateRig(safeDt, elapsed, currentHorizSpeed, input, sound);
    this.root.updateMatrixWorld(true);
    this.deformJacketFlaps(elapsed, currentHorizSpeed);
    this.updateAirTrails(currentHorizSpeed);

    // 7. Update Dual Camera (Smooth 3rd-Person <-> 1st-Person blend)
    this.updateCamera(safeDt, currentHorizSpeed, camera);

    // 8. Feed Continuous Sound Engine
    sound.updateContinuous(
      this.velocity.length(),
      this.position.y,
      this.skateBlend,
      this.flightBlend,
      this.zipOpen,
      input.right
    );
  }

  private updateGroundLocomotion(
    dt: number,
    input: InputState,
    moveMag: number,
    _sound: SoundEngine
  ): void {
    this.flightBlend = THREE.MathUtils.damp(this.flightBlend, 0, 6.0, dt);

    // Relax jacket grip when slowing down on the ground (unless still carrying high skating speed with open jacket!)
    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (speed < 3.5 && this.flapGripTarget > 0.5) {
      this.flapGripTarget = 0;
    }

    // Camera-relative movement direction (zero allocations)
    const camForward = this._v1.set(-Math.sin(this.cameraYaw), 0, -Math.cos(this.cameraYaw));
    const camRight = this._v2.set(Math.cos(this.cameraYaw), 0, -Math.sin(this.cameraYaw));
    const wishDir = this._v3
      .set(0, 0, 0)
      .addScaledVector(camForward, input.forward)
      .addScaledVector(camRight, input.right);

    if (wishDir.lengthSq() > 0.001) {
      wishDir.normalize();
      const targetYaw = Math.atan2(-wishDir.x, -wishDir.z);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;

      // Smooth carving turn radius when dream-skating at high speed!
      const turnRate = THREE.MathUtils.lerp(11.0, 4.8, this.skateBlend);
      this.yaw += diff * Math.min(1, turnRate * dt);
    }

    // Build Run -> Dream-Skating Momentum!
    // Just like the dream: start walking/running normally; after a short distance of running,
    // the normal sneakers magically glide like effortless skating and accelerate amazingly!
    const wantsRun = moveMag > 0.45 && (input.sprint || this.runSustainTime > 1.35 || speed > 5.8);
    if (moveMag > 0.25) {
      const buildRate = input.sprint ? 1.55 : 0.72;
      this.runSustainTime = Math.min(6.0, this.runSustainTime + dt * buildRate);
    } else {
      this.runSustainTime = Math.max(0, this.runSustainTime - dt * 2.4);
    }

    const enteringSkate = this.runSustainTime > 1.85 && (input.sprint || moveMag > 0.7);
    const targetSkate = enteringSkate || speed > 8.6 ? 1 : 0;
    this.skateBlend = THREE.MathUtils.damp(this.skateBlend, targetSkate, 2.8, dt);

    if (this.skateBlend > 0.65 && !this.hasShownSkateToast) {
      this.hasShownSkateToast = true;
      this.onToast?.('التزلج الحالم! سرعتك تتضاعف بحذائك العادي — اضغط Space لمسك السترة والإقلاع');
    }

    // Target speed progression: Walk (3.1) -> Normal Run (6.8) -> Dream-Skating Surge (up to 23.5 m/s!)
    let targetSpeed = 0;
    if (moveMag > 0.05) {
      if (this.skateBlend > 0.15) {
        // Carving/gliding builds extraordinary speed!
        const skateSurge = input.sprint ? 23.5 : 17.5;
        targetSpeed = THREE.MathUtils.lerp(6.8, skateSurge, this.skateBlend) * moveMag;
      } else if (wantsRun) {
        targetSpeed = 6.8 * moveMag;
      } else {
        targetSpeed = 3.2 * moveMag;
      }
    }

    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);

    if (moveMag > 0.05) {
      // Lower friction during Dream-Skating gives that surreal buttery glide inertia!
      const accel = this.skateBlend > 0.4 ? 5.2 : 12.5;
      const desiredVx = fwdX * targetSpeed;
      const desiredVz = fwdZ * targetSpeed;
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, desiredVx, accel, dt);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, desiredVz, accel, dt);
    } else {
      // Smooth glassy coasting slowdown when releasing keys during dream-skating!
      const friction = this.skateBlend > 0.35 ? 1.55 : 9.5;
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, 0, friction, dt);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, 0, friction, dt);
    }

    this.velocity.y = 0;

    // Gentle auto-follow camera behind direction of motion if player isn't manually dragging
    if (moveMag > 0.25 && this.cameraMode === 'third-person') {
      let yawDiff = this.yaw - this.cameraYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      this.cameraYaw += yawDiff * Math.min(1, dt * 1.45);
    }

    // Update UI movement label
    const finalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (finalSpeed < 0.4) this.movementState = 'idle';
    else if (this.skateBlend > 0.45 && finalSpeed > 7.5) this.movementState = 'skate';
    else if (finalSpeed > 4.4) this.movementState = 'run';
    else this.movementState = 'walk';
  }

  private updateFlightPhysics(
    dt: number,
    input: InputState,
    world: NeighborhoodWorld,
    _sound: SoundEngine
  ): void {
    this.flightBlend = THREE.MathUtils.damp(this.flightBlend, 1, 4.2, dt);
    this.skateBlend = THREE.MathUtils.damp(this.skateBlend, 0, 2.5, dt);

    // Steering bank (A/D smoothly curves flight heading with aerodynamic roll!)
    const steer = -input.right;
    const bankTurnRate = 1.65;
    this.yaw += steer * bankTurnRate * dt;

    // Also follow subtle mouse look in First-Person mode so flying feels ultra natural!
    if (this.cameraMode === 'first-person') {
      let camDiff = this.cameraYaw - this.yaw;
      while (camDiff > Math.PI) camDiff -= Math.PI * 2;
      while (camDiff < -Math.PI) camDiff += Math.PI * 2;
      this.yaw += camDiff * Math.min(1, dt * 3.2);
    } else {
      let yawDiff = this.yaw - this.cameraYaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      this.cameraYaw += yawDiff * Math.min(1, dt * 2.4);
    }

    const forwardVec = this._v1.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    let airspeed = Math.hypot(this.velocity.x, this.velocity.z);

    // Dream aerodynamic jacket wing lift:
    // - Holding Space / Ascend (or pulling S back slightly) spreads the jacket wider to catch upward wind -> rises gradually past streetlights (8.5m) & above rooftops (12-36m)!
    // - Holding W accelerates forward glide (swooping smoothly through the night air)
    // - Holding C / Descend tucks jacket edges gently to descend smoothly onto a street or rooftop!
    const wingActive = this.flapGrip > 0.35;

    if (wingActive) {
      // Forward airspeed management: dreamy effortless cruise between 11 and 24 m/s
      const cruiseTarget = input.forward > 0.1 ? 22.0 : input.forward < -0.1 ? 10.5 : 15.5;
      const diveBoost = input.descend ? 3.5 : 0;
      airspeed = THREE.MathUtils.damp(airspeed, cruiseTarget + diveBoost, 1.8, dt);

      // Gentle dream lift & gradual climb
      let targetVy = -0.32; // ultra-graceful natural glider float
      if (input.ascend) {
        // Gradual poetic climb: faster near streetlights, gently tapering near 42m sky ceiling
        const ceilingFactor = THREE.MathUtils.clamp(1.0 - (this.position.y - 26) / 22, 0.12, 1.0);
        targetVy = (3.4 + Math.min(2.6, airspeed * 0.12)) * ceilingFactor;
      } else if (input.descend) {
        targetVy = -4.6;
      } else if (input.forward < -0.25) {
        // Pull back gently to rise like a real wing
        targetVy = 2.6;
      } else if (input.forward > 0.25) {
        // Gentle forward cruise / slight swoop
        targetVy = -0.15;
      }

      // Check warm thermal updrafts above streetlights & rooftops!
      for (const tz of world.thermals) {
        const dx = this.position.x - tz.position.x;
        const dz = this.position.z - tz.position.z;
        const dSq = dx * dx + dz * dz;
        if (dSq < tz.radius * tz.radius && this.position.y >= tz.minY && this.position.y <= tz.maxY) {
          const proximity = 1.0 - Math.sqrt(dSq) / tz.radius;
          targetVy += tz.strength * proximity * 0.6;
          airspeed = Math.min(26, airspeed + dt * 3.5 * proximity);
        }
      }

      this.velocity.y = THREE.MathUtils.damp(this.velocity.y, targetVy, 3.2, dt);
      this.velocity.x = forwardVec.x * airspeed;
      this.velocity.z = forwardVec.z * airspeed;
    } else {
      // Flaps released -> gentle gravity descent
      this.velocity.y = Math.max(-12, this.velocity.y - 11.5 * dt);
      this.velocity.x = THREE.MathUtils.damp(this.velocity.x, forwardVec.x * Math.max(4, airspeed * 0.94), 1.5, dt);
      this.velocity.z = THREE.MathUtils.damp(this.velocity.z, forwardVec.z * Math.max(4, airspeed * 0.94), 1.5, dt);
    }

    this.movementState = this.position.y < 3.5 && this.velocity.y > 0.4 ? 'takeoff' : 'fly';
  }

  private integrateAndCollide(dt: number, world: NeighborhoodWorld, sound: SoundEngine): void {
    const prevY = this.position.y;
    const nextX = this.position.x + this.velocity.x * dt;
    const nextY = this.position.y + this.velocity.y * dt;
    const nextZ = this.position.z + this.velocity.z * dt;

    // Soft neighborhood district wrap/turnback boundary so player stays inside the detailed Iraqi mahalla
    const limit = world.worldHalfSize - 10;
    let px = THREE.MathUtils.clamp(nextX, -limit, limit);
    let pz = THREE.MathUtils.clamp(nextZ, -limit, limit);
    let py = Math.min(48, nextY);

    const playerRadius = 0.45;
    const playerHeight = 1.72;

    // 1. Check flat Iraqi Rooftop landing decks first!
    let supportY = 0.0;
    // Slightly raised sidewalks away from main road strips (5 N-S avenues & 6 E-W cross streets)
    const onMainRoad =
      Math.abs(px) < 6.1 ||
      Math.abs(px + 72) < 5.3 ||
      Math.abs(px - 72) < 5.3 ||
      Math.abs(px + 144) < 5.3 ||
      Math.abs(px - 144) < 5.3;
    const onCrossRoad =
      Math.abs(pz + 160) < 5.3 ||
      Math.abs(pz + 96) < 5.3 ||
      Math.abs(pz + 32) < 5.3 ||
      Math.abs(pz - 32) < 5.3 ||
      Math.abs(pz - 96) < 5.3 ||
      Math.abs(pz - 160) < 5.3;
    if (!onMainRoad && !onCrossRoad) {
      supportY = 0.16;
    }

    for (const roof of world.roofs) {
      if (px >= roof.minX && px <= roof.maxX && pz >= roof.minZ && pz <= roof.maxZ) {
        if (prevY >= roof.minY - 0.35 && py <= roof.maxY + 0.18 && this.velocity.y <= 0.5) {
          supportY = Math.max(supportY, roof.maxY - 0.14);
        }
      }
    }

    // 2. Resolve solid horizontal building / wall / car / pole colliders smoothly (slide along walls!)
    for (const box of world.colliders) {
      if (py + playerHeight <= box.minY + 0.08 || py >= box.maxY - 0.12) continue;

      const minX = box.minX - playerRadius;
      const maxX = box.maxX + playerRadius;
      const minZ = box.minZ - playerRadius;
      const maxZ = box.maxZ + playerRadius;

      if (px > minX && px < maxX && pz > minZ && pz < maxZ) {
        // Push out along shallowest axis
        const dLeft = px - minX;
        const dRight = maxX - px;
        const dBack = pz - minZ;
        const dFront = maxZ - pz;
        const m = Math.min(dLeft, dRight, dBack, dFront);

        if (m === dLeft) {
          px = minX;
          if (this.velocity.x > 0) this.velocity.x = 0;
        } else if (m === dRight) {
          px = maxX;
          if (this.velocity.x < 0) this.velocity.x = 0;
        } else if (m === dBack) {
          pz = minZ;
          if (this.velocity.z > 0) this.velocity.z = 0;
        } else {
          pz = maxZ;
          if (this.velocity.z < 0) this.velocity.z = 0;
        }
      }
    }

    // 3. Ground / Rooftop Touch-and-Go Landing!
    if (py <= supportY + 0.02 && this.velocity.y <= 0.2) {
      const wasAirborne = !this.isGrounded;
      py = supportY;
      this.velocity.y = 0;
      this.isGrounded = true;

      if (wasAirborne) {
        const landSpeed = Math.hypot(this.velocity.x, this.velocity.z);
        sound.playFootstep(0.95);
        this.flapGripTarget = 0;
        if (landSpeed > 7.5) {
          // Seamless Touch-and-Go right back into Dream-Skating!
          this.skateBlend = 0.95;
          this.runSustainTime = 3.5;
          this.onToast?.(
            supportY > 3.0
              ? 'هبوط سلس على السطح! يمكنك الركض والقفز للطيران مجدداً'
              : 'هبوط انزلاقي سلس — عدت فوراً إلى التزلج السريع!'
          );
        }
      }
    } else if (py > supportY + 0.35 && this.isGrounded) {
      // Stepped off a rooftop parapet into the night air!
      this.isGrounded = false;
      if (this.zipOpen > 0.4) {
        this.flapGripTarget = 1;
        sound.playWingCatch();
      }
    }

    this.position.set(px, py, pz);
    this.lastSupportY = supportY;

    if (this.contactShadow) {
      const hAbove = Math.max(0, py - this.lastSupportY);
      if (hAbove > 9.5) {
        this.contactShadow.visible = false;
      } else {
        this.contactShadow.visible = true;
        this.contactShadow.position.set(px, this.lastSupportY + 0.03, pz);
        const s = 1.0 + hAbove * 0.14;
        this.contactShadow.scale.set(s, 1, s);
        (this.contactShadow.material as THREE.MeshBasicMaterial).opacity =
          THREE.MathUtils.clamp(1.0 - hAbove / 9.5, 0, 1);
      }
    }
  }

  private animateRig(
    dt: number,
    elapsed: number,
    horizSpeed: number,
    input: InputState,
    sound: SoundEngine
  ): void {
    // Animate zipper slider down the chest as jacket opens!
    this.zipperSlider.position.y = THREE.MathUtils.lerp(0.36, -0.07, this.zipOpen);
    this.zipperSlider.visible = this.zipOpen < 0.97;

    // Smooth body pitch & roll
    const targetRoll =
      this.flightBlend > 0.3
        ? -input.right * 0.42
        : this.skateBlend > 0.35
          ? -input.right * 0.28 + Math.sin(this.skatePhase) * 0.16 * this.skateBlend
          : -input.right * 0.08;

    const targetPitch =
      this.flightBlend > 0.3
        ? -0.58 + THREE.MathUtils.clamp(this.velocity.y * 0.055, -0.22, 0.28)
        : this.skateBlend > 0.35
          ? -0.34 * this.skateBlend
          : -Math.min(0.18, horizSpeed * 0.025);

    this.bodyRoll = THREE.MathUtils.damp(this.bodyRoll, targetRoll, 7.0, dt);
    this.bodyPitch = THREE.MathUtils.damp(this.bodyPitch, targetPitch, 6.5, dt);

    // Advance walk/run & dream-skate cycles
    if (this.isGrounded && horizSpeed > 0.35) {
      const stepFreq = THREE.MathUtils.clamp(horizSpeed * 1.35, 3.5, 11.5);
      this.stridePhase += dt * stepFreq;
      // Footstep audio ONLY during normal walk/run (silent glassy glide during Dream-Skating!)
      if (this.skateBlend < 0.55) {
        const stepSign = Math.sin(this.stridePhase) >= 0 ? 1 : -1;
        if (stepSign !== this.lastStepSign) {
          this.lastStepSign = stepSign;
          sound.playFootstep(THREE.MathUtils.clamp(horizSpeed / 7.5, 0.25, 0.9));
        }
      }
      // Rhythmic long gliding speed-skater carving strokes!
      this.skatePhase += dt * (2.6 + Math.min(2.2, horizSpeed * 0.1));
    }

    const walkWeight = this.isGrounded ? THREE.MathUtils.clamp(horizSpeed / 3.5, 0, 1) * (1 - this.skateBlend) : 0;
    const skateWeight = this.isGrounded ? this.skateBlend * THREE.MathUtils.clamp(horizSpeed / 5.0, 0, 1) : 0;
    const flyWeight = this.flightBlend;

    // Hips height bob & posture
    const walkBob = Math.abs(Math.sin(this.stridePhase)) * 0.055 * walkWeight;
    const skateCrouch = -0.14 * skateWeight + Math.abs(Math.cos(this.skatePhase)) * 0.035 * skateWeight;
    const flyHover = Math.sin(elapsed * 2.4) * 0.03 * flyWeight;
    this.hips.position.y = 0.94 + walkBob + skateCrouch + flyHover;
    this.hips.rotation.set(this.bodyPitch, 0, this.bodyRoll);

    // Torso subtle counter-twist during walk/skate
    const torsoTwist =
      Math.sin(this.stridePhase) * 0.10 * walkWeight + Math.sin(this.skatePhase) * 0.18 * skateWeight;
    this.torso.rotation.set(0.05 * flyWeight, torsoTwist, 0);

    // Head looks naturally forward along the street/horizon even while leaning forward into flight!
    const headPitchComp = -this.bodyPitch * 0.78 + Math.sin(elapsed * 1.4) * 0.02;
    this.head.rotation.set(headPitchComp, -torsoTwist * 0.5, -this.bodyRoll * 0.45);

    // --- LEGS: Normal Walk/Run vs Rhythmic Dream-Skating vs Soaring Flight ---
    const wSwing = Math.sin(this.stridePhase) * (0.36 + Math.min(0.42, horizSpeed * 0.055)) * walkWeight;
    const wKneeL = Math.max(0, -Math.sin(this.stridePhase + 0.5)) * 0.85 * walkWeight;
    const wKneeR = Math.max(0, Math.sin(this.stridePhase + 0.5)) * 0.85 * walkWeight;

    // Dream-skating: long fluid ice-skater stride push (one leg glides bent forward, other pushes gracefully out & back!)
    const skWave = Math.sin(this.skatePhase);
    const skPushL = Math.max(0, skWave) * skateWeight;
    const skPushR = Math.max(0, -skWave) * skateWeight;
    const skGlideL = Math.max(0, -skWave) * skateWeight;
    const skGlideR = Math.max(0, skWave) * skateWeight;

    // Flight legs: trailing gracefully backward like the concept art!
    const flyLegX = (-0.28 + Math.sin(elapsed * 2.1) * 0.06) * flyWeight;
    const flyKnee = (-0.26 - Math.cos(elapsed * 2.1) * 0.05) * flyWeight;

    this.hipL.rotation.set(
      wSwing + skGlideL * 0.46 - skPushL * 0.55 + flyLegX,
      0,
      -skPushL * 0.34 - 0.05 * flyWeight
    );
    this.hipR.rotation.set(
      -wSwing + skGlideR * 0.46 - skPushR * 0.55 + flyLegX - 0.08 * flyWeight,
      0,
      skPushR * 0.34 + 0.05 * flyWeight
    );

    this.kneeL.rotation.x = -wKneeL - skGlideL * 0.52 - skPushL * 0.16 + flyKnee;
    this.kneeR.rotation.x = -wKneeR - skGlideR * 0.52 - skPushR * 0.16 + flyKnee - 0.1 * flyWeight;

    this.footL.rotation.x = -0.35 * flyWeight + skPushL * 0.25;
    this.footR.rotation.x = -0.35 * flyWeight + skPushR * 0.25;

    // --- ARMS: Walk Swing -> Skating Balance -> Zipper Pull -> Holding Right & Left Jacket Flaps Wide! ---
    const grip = this.flapGrip;
    const armWalkL = -wSwing * 0.85;
    const armWalkR = wSwing * 0.85;

    // Skating arm rhythm (low wide speed-skater sway)
    const armSkateLX = -skWave * 0.42 * skateWeight;
    const armSkateRX = skWave * 0.42 * skateWeight;
    const armSkateOut = 0.26 * skateWeight;

    // Right hand briefly reaches to chest during zipper pull!
    const zipGesture = this.zipAnimTimer > 0 && grip < 0.2 ? Math.sin((this.zipAnimTimer / 0.42) * Math.PI) : 0;

    // Gripping jacket flaps pose:
    // - In 3rd-person: iconic wide outstretched arms holding right & left jacket edges like wings
    // - In 1st-person: arms sweep forward & slightly higher so both hands gripping the fluttering
    //   jacket edges frame the lower-left and lower-right edges of your view!
    const fp = this.cameraBlend;
    const gripOutAngle = THREE.MathUtils.lerp(1.06 + Math.min(0.14, horizSpeed * 0.005), 0.72, fp);
    const gripForwardX = THREE.MathUtils.lerp(0.36, 1.38, fp) + Math.sin(elapsed * 4.5) * 0.025;
    const gripElbowBend = THREE.MathUtils.lerp(0.24, 0.36, fp);

    // Blend Left Arm
    const shLX = THREE.MathUtils.lerp(armWalkL + armSkateLX, gripForwardX, grip);
    const shLZ = THREE.MathUtils.lerp(-0.08 - armSkateOut, -gripOutAngle, grip);
    this.shoulderL.rotation.set(shLX, 0, shLZ);
    this.elbowL.rotation.set(
      THREE.MathUtils.lerp(0.28 * walkWeight + 0.35 * skateWeight, gripElbowBend, grip),
      0,
      0
    );

    // Blend Right Arm
    const shRX = THREE.MathUtils.lerp(armWalkR + armSkateRX + zipGesture * 0.65, gripForwardX, grip);
    const shRZ = THREE.MathUtils.lerp(0.08 + armSkateOut - zipGesture * 0.35, gripOutAngle, grip);
    this.shoulderR.rotation.set(shRX, 0, shRZ);
    this.elbowR.rotation.set(
      THREE.MathUtils.lerp(0.28 * walkWeight + 0.35 * skateWeight + zipGesture * 1.15, gripElbowBend, grip),
      0,
      0
    );
  }

  private deformJacketFlaps(elapsed: number, airspeed: number): void {
    const isClosed = this.zipOpen < 0.005 && this.flapGrip < 0.005;
    if (isClosed && this.flapsAtRest) {
      return;
    }

    const flaps: Array<{ data: FlapClothData; hand: THREE.Object3D }> = [
      { data: this.flapLeft, hand: this.handL },
      { data: this.flapRight, hand: this.handR },
    ];

    if (isClosed) {
      for (const { data } of flaps) {
        const posAttr = data.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        (posAttr.array as Float32Array).set(data.restPos);
        posAttr.needsUpdate = true;
        data.mesh.geometry.computeVertexNormals();
      }
      this.flapsAtRest = true;
      return;
    }
    this.flapsAtRest = false;

    this._invTorso.copy(this.torso.matrixWorld).invert();
    const palmOffset = this._v1;
    const handLocal = this._v2;

    const speedFactor = THREE.MathUtils.clamp(airspeed / 18, 0.08, 1.35);
    const shouldRecomputeNormals = !this.isMobile || (this.clothFrame++ & 1) === 0;

    for (const { data, hand } of flaps) {
      // Anchor directly into the curled palm/fingers (0.095m beyond wrist pivot along hand local -Y!)
      palmOffset.set(0, -0.095, 0.015).applyMatrix4(hand.matrixWorld);
      handLocal.copy(palmOffset).applyMatrix4(this._invTorso);

      const posAttr = data.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const rest = data.restPos;
      const uArr = data.uNorm;
      const vArr = data.vNorm;
      const s = data.side;
      const count = posAttr.count;

      const sliderV = 1.0 - this.zipOpen; // slides from 1 (top) down to 0 (bottom)

      for (let i = 0; i < count; i++) {
        const rx = rest[i * 3];
        const ry = rest[i * 3 + 1];
        const rz = rest[i * 3 + 2];
        const u = uArr[i]; // 0 = attached side seam, 1 = free zipper edge
        const v = vArr[i]; // 0 = bottom hem, 1 = top shoulder/collar

        let x = rx;
        let y = ry;
        let z = rz;

        // 1. Unzipped fluttering state (when open & not yet gripped as wings)
        if (this.zipOpen > 0.01) {
          const peeled = THREE.MathUtils.smoothstep(v, sliderV - 0.14, sliderV + 0.12);
          const openAmt = peeled * this.zipOpen * (1.0 - this.flapGrip);
          if (openAmt > 0.001) {
            const flutter =
              Math.sin(elapsed * (11 + speedFactor * 10) - u * 5.2 + v * 3.4 + s) *
              0.028 *
              u *
              (1.0 - v * 0.45) *
              speedFactor;
            x += s * u * (0.18 + 0.14 * speedFactor) * openAmt * (1.0 - 0.42 * v) + flutter;
            z += u * (0.12 + 0.30 * speedFactor) * openAmt * (1.0 - 0.50 * v);
            y += u * 0.05 * speedFactor * openAmt * (1.0 - v);
          }
        }

        // 2. Gripped Jacket Wing State (Left hand pinches left hem corner, Right hand pinches right hem corner!)
        if (this.flapGrip > 0.001) {
          const g = this.flapGrip;
          const collarHold = Math.pow(v, 1.85);
          const edgeX = THREE.MathUtils.lerp(handLocal.x, rx + s * 0.14, collarHold);
          const edgeY = THREE.MathUtils.lerp(handLocal.y, ry + 0.015, Math.pow(v, 0.92));
          const edgeZ = THREE.MathUtils.lerp(handLocal.z, rz + 0.02, collarHold);

          const uCurve = Math.pow(u, 0.88);
          const targetX = THREE.MathUtils.lerp(rx, edgeX, uCurve);
          const targetY = THREE.MathUtils.lerp(ry, edgeY, uCurve);
          const targetZ = THREE.MathUtils.lerp(rz, edgeZ, uCurve);

          const belly = Math.sin(u * Math.PI) * (1.0 - v * 0.48);
          const billowLift = (0.13 + 0.08 * speedFactor) * belly * g;
          const billowBack = (0.14 + 0.09 * speedFactor) * belly * g;

          const ripple =
            (Math.sin(elapsed * (16 + speedFactor * 10) - u * 7.5 + v * 5.0 + s * 1.7) * 0.014 +
              Math.cos(elapsed * 24 - u * 12.0) * 0.006) *
            u *
            (1.0 - v * 0.62) *
            (0.5 + speedFactor * 0.7) *
            g;

          x = THREE.MathUtils.lerp(x, targetX, g);
          y = THREE.MathUtils.lerp(y, targetY, g) + billowLift + ripple;
          z = THREE.MathUtils.lerp(z, targetZ, g) + billowBack + ripple * 0.55;
        }

        arr[i * 3] = x;
        arr[i * 3 + 1] = y;
        arr[i * 3 + 2] = z;
      }

      posAttr.needsUpdate = true;
      if (shouldRecomputeNormals) {
        data.mesh.geometry.computeVertexNormals();
      }
    }
  }

  private updateAirTrails(horizSpeed: number): void {
    if (!this.trails) return;

    const wp = this._v1;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    const updateOne = (trail: AirTrail, anchor: THREE.Object3D, activeOpacity: number, upOffset = 0) => {
      if (activeOpacity < 0.01) {
        if (trail.mesh.visible) {
          trail.mesh.visible = false;
        }
        return;
      }

      anchor.getWorldPosition(wp);
      wp.y += upOffset;

      if (!trail.mesh.visible) {
        trail.mesh.visible = true;
        for (let i = 0; i < trail.maxPoints; i++) {
          trail.points[i].copy(wp);
        }
      } else {
        for (let i = trail.maxPoints - 1; i > 0; i--) {
          trail.points[i].copy(trail.points[i - 1]);
        }
        trail.points[0].copy(wp);
      }

      const posAttr = trail.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;

      for (let i = 0; i < trail.maxPoints; i++) {
        const p = trail.points[i];
        const w = trail.width * (1.0 - (i / trail.maxPoints) * 0.75);
        arr[i * 6] = p.x - rightX * w;
        arr[i * 6 + 1] = p.y;
        arr[i * 6 + 2] = p.z - rightZ * w;
        arr[i * 6 + 3] = p.x + rightX * w;
        arr[i * 6 + 4] = p.y;
        arr[i * 6 + 5] = p.z + rightZ * w;
      }
      posAttr.needsUpdate = true;

      const mat = trail.mesh.material as THREE.ShaderMaterial;
      const maxOp = mat.uniforms.uMaxOpacity.value as number;
      mat.uniforms.uOpacity.value = activeOpacity * maxOp;
    };

    const wingTrailOp = this.flightBlend * THREE.MathUtils.clamp(horizSpeed / 12, 0, 1);
    const skateTrailOp = this.skateBlend * THREE.MathUtils.clamp((horizSpeed - 6) / 14, 0, 1);

    updateOne(this.trails.leftHand, this.handL, wingTrailOp, -0.04);
    updateOne(this.trails.rightHand, this.handR, wingTrailOp, -0.04);
    updateOne(this.trails.leftFoot, this.footL, skateTrailOp, -0.03);
    updateOne(this.trails.rightFoot, this.footR, skateTrailOp, -0.03);
  }

  private updateCamera(dt: number, horizSpeed: number, camera: THREE.PerspectiveCamera): void {
    const targetBlend = this.cameraMode === 'first-person' ? 1 : 0;
    this.cameraBlend = THREE.MathUtils.damp(this.cameraBlend, targetBlend, 7.5, dt);

    // Hide head meshes only when fully close to First-Person eye position!
    const showHead = this.cameraBlend < 0.55;
    for (let i = 0; i < this.headMeshes.length; i++) {
      this.headMeshes[i].visible = showHead;
    }

    // Dynamic FOV surge during Dream-Skating and soaring Flight!
    const speedFovBoost = THREE.MathUtils.clamp((horizSpeed - 5) * 0.85, 0, 17);
    const baseFov = this.cameraMode === 'first-person' ? 76 : 58;
    const targetFov = baseFov + speedFovBoost + this.flightBlend * 5.0;
    const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 4.5, dt);
    if (Math.abs(nextFov - camera.fov) > 0.015) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    // --- Compute 3rd-Person Cinematic Camera (zero allocations!) ---
    const dist = 4.35 + this.skateBlend * 0.75 + this.flightBlend * 1.45;
    const heightOff = 1.75 + this.flightBlend * 0.35;
    const cosPitch = Math.cos(this.cameraPitch);
    const sinPitch = Math.sin(this.cameraPitch);
    const sinYaw = Math.sin(this.cameraYaw);
    const cosYaw = Math.cos(this.cameraYaw);

    const tpPos = this._v1.set(
      this.position.x + sinYaw * cosPitch * dist,
      Math.max(0.45, this.position.y + sinPitch * dist + heightOff),
      this.position.z + cosYaw * cosPitch * dist
    );
    const tpLook = this._v2.set(
      this.position.x,
      this.position.y + 1.38 - this.flightBlend * 0.15,
      this.position.z
    );

    // --- Compute 1st-Person Immersive Eye Camera ---
    const headWorld = this._v3;
    this.head.getWorldPosition(headWorld);
    const fpForward = this._v4
      .set(-sinYaw * cosPitch, -sinPitch, -cosYaw * cosPitch)
      .normalize();
    const fpPos = this._v5
      .set(headWorld.x, headWorld.y + 0.14, headWorld.z)
      .addScaledVector(fpForward, -0.02);
    const fpLook = this._v6.copy(fpPos).addScaledVector(fpForward, 12.0);

    // Smoothly damp 3rd-person position, then blend cleanly into 1st-person
    this.smoothCamPos.x = THREE.MathUtils.damp(this.smoothCamPos.x, tpPos.x, 9.5, dt);
    this.smoothCamPos.y = THREE.MathUtils.damp(this.smoothCamPos.y, tpPos.y, 9.5, dt);
    this.smoothCamPos.z = THREE.MathUtils.damp(this.smoothCamPos.z, tpPos.z, 9.5, dt);

    this.smoothCamLook.x = THREE.MathUtils.damp(this.smoothCamLook.x, tpLook.x, 12.0, dt);
    this.smoothCamLook.y = THREE.MathUtils.damp(this.smoothCamLook.y, tpLook.y, 12.0, dt);
    this.smoothCamLook.z = THREE.MathUtils.damp(this.smoothCamLook.z, tpLook.z, 12.0, dt);

    camera.position.lerpVectors(this.smoothCamPos, fpPos, this.cameraBlend);
    const finalLook = this._v1.lerpVectors(this.smoothCamLook, fpLook, this.cameraBlend);
    camera.lookAt(finalLook);

    // Subtle dream flight horizon roll in First-Person for visceral banking feel!
    if (this.cameraBlend > 0.25 && this.flightBlend > 0.1) {
      camera.rotateZ(this.bodyRoll * 0.30 * this.cameraBlend * this.flightBlend);
    }
  }
}
