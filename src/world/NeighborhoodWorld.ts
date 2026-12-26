import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ColliderBox, StreetlightAnchor, ThermalZone } from '../types';

interface LoadedAssets {
  houseA: THREE.Group;
  houseB: THREE.Group;
  houseC: THREE.Group;
  streetlight: THREE.Group;
  palm: THREE.Group;
  car: THREE.Group;
}

interface ActivePoleLight {
  light: THREE.PointLight;
  assignedIndex: number;
}

export class NeighborhoodWorld {
  public colliders: ColliderBox[] = [];
  public roofs: ColliderBox[] = [];
  public thermals: ThermalZone[] = [];
  public streetlightAnchors: StreetlightAnchor[] = [];
  public asphaltMat!: THREE.MeshStandardMaterial;

  private scene: THREE.Scene;
  private palms: { group: THREE.Object3D; phase: number; baseRotZ: number }[] = [];
  private lightPool: ActivePoleLight[] = [];
  private worldGroup = new THREE.Group();

  // Expanded neighborhood bounds (~464m x 464m rich explorable Iraqi district!)
  public readonly worldHalfSize = 232;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.scene.add(this.worldGroup);
  }

  public async build(
    loader: GLTFLoader,
    texLoader: THREE.TextureLoader,
    onProgress?: (pct: number, label: string) => void
  ): Promise<{ dustTex: THREE.Texture; haloTex: THREE.Texture }> {
    onProgress?.(18, 'جارٍ تحميل خامات الإسفلت وبلاط الرصيف...');

    const isMobile =
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
      window.matchMedia('(pointer: coarse)').matches;
    const aniso = isMobile ? 4 : 8;

    const loadTex = (url: string, repeatX = 1, repeatY = 1, isColor = true): Promise<THREE.Texture> =>
      new Promise((resolve, reject) => {
        texLoader.load(
          url,
          (t) => {
            t.wrapS = THREE.RepeatWrapping;
            t.wrapT = THREE.RepeatWrapping;
            t.repeat.set(repeatX, repeatY);
            if (isColor) t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = aniso;
            resolve(t);
          },
          undefined,
          reject
        );
      });

    const [
      asphaltAlbedo,
      asphaltNormal,
      asphaltRough,
      sidewalkAlbedo,
      sidewalkNormal,
      sidewalkRough,
      haloTex,
      dustTex,
    ] = await Promise.all([
      loadTex('./textures/asphalt_albedo.jpg', 1, 1, true),
      loadTex('./textures/asphalt_normal.png', 1, 1, false),
      loadTex('./textures/asphalt_roughness.jpg', 1, 1, false),
      loadTex('./textures/sidewalk_tiles_albedo.jpg', 1, 1, true),
      loadTex('./textures/sidewalk_tiles_normal.png', 1, 1, false),
      loadTex('./textures/sidewalk_tiles_roughness.jpg', 1, 1, false),
      loadTex('./textures/light_halo.png', 1, 1, true),
      loadTex('./textures/dust_mote.png', 1, 1, true),
    ]);

    haloTex.wrapS = THREE.ClampToEdgeWrapping;
    haloTex.wrapT = THREE.ClampToEdgeWrapping;
    dustTex.wrapS = THREE.ClampToEdgeWrapping;
    dustTex.wrapT = THREE.ClampToEdgeWrapping;

    onProgress?.(36, 'جارٍ تحميل نماذج Blender للبيوت العراقية والأعمدة والنخيل...');

    const loadModel = (url: string, castShadows = true): Promise<THREE.Group> =>
      new Promise((resolve, reject) => {
        loader.load(
          url,
          (gltf) => {
            gltf.scene.traverse((child) => {
              if ((child as THREE.Mesh).isMesh) {
                const m = child as THREE.Mesh;
                m.castShadow = castShadows;
                m.receiveShadow = true;
                const mats = Array.isArray(m.material) ? m.material : [m.material];
                mats.forEach((mat) => {
                  if (mat instanceof THREE.MeshStandardMaterial) {
                    mat.envMapIntensity = 0.7;
                  }
                });
              }
            });
            resolve(gltf.scene);
          },
          undefined,
          reject
        );
      });

    const [houseA, houseB, houseC, streetlight, palm, car] = await Promise.all([
      loadModel('./models/iraqi_house_a.glb', !isMobile),
      loadModel('./models/iraqi_house_b.glb', !isMobile),
      loadModel('./models/iraqi_house_c.glb', !isMobile),
      loadModel('./models/streetlight_iraqi.glb', true),
      loadModel('./models/date_palm.glb', true),
      loadModel('./models/parked_car.glb', true),
    ]);

    const assets: LoadedAssets = { houseA, houseB, houseC, streetlight, palm, car };

    onProgress?.(62, 'جارٍ بناء الحي العراقي الموسّع والشوارع والسطوح...');

    this.buildGroundAndRoads(
      asphaltAlbedo,
      asphaltNormal,
      asphaltRough,
      sidewalkAlbedo,
      sidewalkNormal,
      sidewalkRough
    );
    this.buildBlocksAndHouses(assets);
    this.buildStreetlightsAndWires(assets, haloTex);
    this.buildPalmsAndParkedCars(assets);
    this.buildDistantHorizonCity();
    this.initDynamicStreetlightPool(isMobile ? 6 : 8);

    onProgress?.(82, 'جارٍ تجهيز تيارات الهواء الليلية...');
    return { dustTex, haloTex };
  }

  private buildGroundAndRoads(
    asphaltAlbedo: THREE.Texture,
    asphaltNormal: THREE.Texture,
    asphaltRough: THREE.Texture,
    sidewalkAlbedo: THREE.Texture,
    sidewalkNormal: THREE.Texture,
    sidewalkRough: THREE.Texture
  ): void {
    // Expansive desert-earth / urban ground plane far to horizon
    const earthMat = new THREE.MeshStandardMaterial({
      color: '#221c18',
      roughness: 0.96,
      metalness: 0.0,
    });
    const baseGround = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), earthMat);
    baseGround.rotation.x = -Math.PI / 2;
    baseGround.position.y = -0.06;
    baseGround.receiveShadow = true;
    this.worldGroup.add(baseGround);

    // Master PBR Asphalt Material for North-South Avenues
    const aCol = asphaltAlbedo.clone();
    const aNorm = asphaltNormal.clone();
    const aRough = asphaltRough.clone();
    [aCol, aNorm, aRough].forEach((t) => {
      t.needsUpdate = true;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(3, 82);
    });

    this.asphaltMat = new THREE.MeshStandardMaterial({
      map: aCol,
      normalMap: aNorm,
      normalScale: new THREE.Vector2(0.82, 0.82),
      roughnessMap: aRough,
      roughness: 0.82,
      metalness: 0.06,
      color: new THREE.Color('#c8c2ba'),
    });

    // Cross-road asphalt material (East-West)
    const crossCol = asphaltAlbedo.clone();
    const crossNorm = asphaltNormal.clone();
    const crossRough = asphaltRough.clone();
    [crossCol, crossNorm, crossRough].forEach((t) => {
      t.needsUpdate = true;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(68, 2.5);
    });
    const crossAsphaltMat = new THREE.MeshStandardMaterial({
      map: crossCol,
      normalMap: crossNorm,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: crossRough,
      roughness: 0.84,
      metalness: 0.06,
      color: new THREE.Color('#c2bcb4'),
    });

    // Sidewalk concrete slab PBR material
    const swCol = sidewalkAlbedo.clone();
    const swNorm = sidewalkNormal.clone();
    const swRough = sidewalkRough.clone();
    [swCol, swNorm, swRough].forEach((t) => {
      t.needsUpdate = true;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(22, 22);
    });
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: swCol,
      normalMap: swNorm,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughnessMap: swRough,
      roughness: 0.9,
      color: new THREE.Color('#b6aa98'),
    });

    const curbMat = new THREE.MeshStandardMaterial({
      color: '#7c7368',
      roughness: 0.92,
    });

    // Expanded Road Network (2.5x larger district!):
    // 5 North-South Avenues at X = -144, -72, 0 (Grand Dream Avenue!), +72, +144
    // 6 East-West Cross Streets at Z = -160, -96, -32, +32, +96, +160
    const nsAvenues = [-144, -72, 0, 72, 144];
    const ewStreets = [-160, -96, -32, 32, 96, 160];

    const dashMat = new THREE.MeshStandardMaterial({
      color: '#b59d78',
      roughness: 0.88,
      transparent: true,
      opacity: 0.36,
    });

    for (const ax of nsAvenues) {
      const roadW = ax === 0 ? 12.2 : 10.6;
      const road = new THREE.Mesh(new THREE.PlaneGeometry(roadW, 740), this.asphaltMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(ax, 0.0, 0);
      road.receiveShadow = true;
      this.worldGroup.add(road);

      // Subtle dashed centerlines along main & parallel avenues
      if (Math.abs(ax) <= 72) {
        for (let z = -212; z <= 212; z += 8.0) {
          if (ewStreets.some((sz) => Math.abs(z - sz) < 7.5)) continue;
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3.2), dashMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(ax, 0.012, z);
          this.worldGroup.add(dash);
        }
      }
    }

    for (const sz of ewStreets) {
      const road = new THREE.Mesh(new THREE.PlaneGeometry(480, 10.6), crossAsphaltMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.006, sz);
      road.receiveShadow = true;
      this.worldGroup.add(road);
    }

    // Raised Sidewalk & Block Pads across expanded 6x7 grid
    const blockRangesX: [number, number][] = [
      [-204, -149.6],
      [-138.4, -77.6],
      [-66.4, -6.3],
      [6.3, 66.4],
      [77.6, 138.4],
      [149.6, 204],
    ];
    const blockRangesZ: [number, number][] = [
      [-214, -165.6],
      [-154.4, -101.6],
      [-90.4, -37.6],
      [-26.4, 26.4],
      [37.6, 90.4],
      [101.6, 154.4],
      [165.6, 214],
    ];

    for (const [x0, x1] of blockRangesX) {
      for (const [z0, z1] of blockRangesZ) {
        const w = x1 - x0;
        const d = z1 - z0;
        const cx = 0.5 * (x0 + x1);
        const cz = 0.5 * (z0 + z1);
        const pad = new THREE.Mesh(new THREE.BoxGeometry(w, 0.16, d), sidewalkMat);
        pad.position.set(cx, 0.08, cz);
        pad.receiveShadow = true;
        this.worldGroup.add(pad);

        const curbTop = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.18, 0.25), curbMat);
        curbTop.position.set(cx, 0.09, z0);
        this.worldGroup.add(curbTop);
        const curbBot = curbTop.clone();
        curbBot.position.z = z1;
        this.worldGroup.add(curbBot);
      }
    }

    // Two iconic Palm Roundabout Planters along Grand Main Avenue: North (0, -96) & South (0, +96)!
    const planterMat = new THREE.MeshStandardMaterial({ color: '#8d7d69', roughness: 0.88 });
    for (const pz of [-96, 96]) {
      const planter = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.5, 0.45, 20), planterMat);
      planter.position.set(0, 0.22, pz);
      planter.castShadow = true;
      planter.receiveShadow = true;
      this.worldGroup.add(planter);
      this.colliders.push({
        minX: -2.4,
        maxX: 2.4,
        minY: 0,
        maxY: 1.4,
        minZ: pz - 2.4,
        maxZ: pz + 2.4,
      });
    }
  }

  private placeHouse(
    template: THREE.Group,
    variant: 'A' | 'B' | 'C',
    x: number,
    z: number,
    rotY: number
  ): void {
    const inst = template.clone();
    inst.position.set(x, 0.16, z);
    inst.rotation.y = rotY;
    this.worldGroup.add(inst);

    const roofHeight = variant === 'A' ? 7.62 : variant === 'B' ? 8.02 : 8.42;
    const localMinX = -5.4;
    const localMaxX = 5.4;
    const localMinZ = variant === 'C' ? -4.5 : -2.1;
    const localMaxZ = 5.9;

    const corners = [
      new THREE.Vector3(localMinX, 0, localMinZ),
      new THREE.Vector3(localMaxX, 0, localMinZ),
      new THREE.Vector3(localMinX, 0, localMaxZ),
      new THREE.Vector3(localMaxX, 0, localMaxZ),
    ];
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const c of corners) {
      const wx = x + c.x * cos + c.z * sin;
      const wz = z - c.x * sin + c.z * cos;
      minX = Math.min(minX, wx);
      maxX = Math.max(maxX, wx);
      minZ = Math.min(minZ, wz);
      maxZ = Math.max(maxZ, wz);
    }

    this.colliders.push({
      minX,
      maxX,
      minY: 0,
      maxY: roofHeight,
      minZ,
      maxZ,
    });

    this.roofs.push({
      minX: minX + 0.3,
      maxX: maxX - 0.3,
      minY: roofHeight - 0.25,
      maxY: roofHeight + 0.15,
      minZ: minZ + 0.3,
      maxZ: maxZ - 0.3,
      isRoof: true,
    });

    const yardCorners = [
      new THREE.Vector3(-5.4, 0, -5.6),
      new THREE.Vector3(5.4, 0, -5.6),
      new THREE.Vector3(-5.4, 0, localMinZ),
      new THREE.Vector3(5.4, 0, localMinZ),
    ];
    let yMinX = Infinity,
      yMaxX = -Infinity,
      yMinZ = Infinity,
      yMaxZ = -Infinity;
    for (const c of yardCorners) {
      const wx = x + c.x * cos + c.z * sin;
      const wz = z - c.x * sin + c.z * cos;
      yMinX = Math.min(yMinX, wx);
      yMaxX = Math.max(yMaxX, wx);
      yMinZ = Math.min(yMinZ, wz);
      yMaxZ = Math.max(yMaxZ, wz);
    }
    this.colliders.push({
      minX: yMinX,
      maxX: yMaxX,
      minY: 0,
      maxY: 2.5,
      minZ: yMinZ,
      maxZ: yMaxZ,
    });
  }

  private buildBlocksAndHouses(assets: LoadedAssets): void {
    const variants: Array<{ tpl: THREE.Group; tag: 'A' | 'B' | 'C' }> = [
      { tpl: assets.houseA, tag: 'A' },
      { tpl: assets.houseB, tag: 'B' },
      { tpl: assets.houseC, tag: 'C' },
    ];
    let seed = 29;
    const pick = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return variants[seed % variants.length];
    };

    // 1. Grand Main Dream Avenue (X = 0) extended north & south from Z=-196 to Z=+196!
    const mainZSlots = [
      -194, -178,
      -144, -128, -112,
      -81, -67, -53,
      -19, -5, 9, 21,
      46, 60, 74, 86,
      112, 128, 144,
      178, 194,
    ];
    for (let i = 0; i < mainZSlots.length; i++) {
      const z = mainZSlots[i];
      const vW = variants[(i * 2) % 3];
      const vE = variants[(i * 2 + 1) % 3];
      this.placeHouse(vW.tpl, vW.tag, -14.8, z, -Math.PI / 2);
      this.placeHouse(vE.tpl, vE.tag, 14.8, z, Math.PI / 2);
    }

    // 2. Inner Neighborhood Avenues (X = ±72) & Mid-Block Rows (X = ±36, ±57.8, ±86.2, ±129.6)
    const midZSlots = [-142, -116, -80, -56, -18, 4, 20, 48, 74, 114, 142];
    const rowConfigs: [number, number][] = [
      [-57.8, Math.PI / 2],
      [-34.0, -Math.PI / 2],
      [34.0, Math.PI / 2],
      [57.8, -Math.PI / 2],
      [-86.2, -Math.PI / 2],
      [86.2, Math.PI / 2],
    ];
    for (const [rx, rot] of rowConfigs) {
      for (let i = 0; i < midZSlots.length; i++) {
        // Skip every 4th slot on mid-block to create authentic little courtyard open spaces & palm pockets!
        if (Math.abs(rx) === 34 && i % 4 === 2) continue;
        const v = pick();
        this.placeHouse(v.tpl, v.tag, rx, midZSlots[i], rot);
      }
    }

    // 3. Outer Neighborhood Avenues (X = ±144 -> houses at ±129.6 and ±158.4)
    const outerZSlots = [-138, -80, -48, -14, 16, 52, 82, 134];
    for (const oz of outerZSlots) {
      const v1 = pick();
      const v2 = pick();
      const v3 = pick();
      const v4 = pick();
      this.placeHouse(v1.tpl, v1.tag, -129.6, oz, Math.PI / 2);
      this.placeHouse(v2.tpl, v2.tag, -158.4, oz, -Math.PI / 2);
      this.placeHouse(v3.tpl, v3.tag, 129.6, oz, -Math.PI / 2);
      this.placeHouse(v4.tpl, v4.tag, 158.4, oz, Math.PI / 2);
    }

    // 22 Warm Thermal Breeze Updrafts spread across the entire expanded neighborhood
    const thermalSpots: [number, number, number][] = [
      [0, 6.5, -18],
      [0, 6.5, 22],
      [0, 7.5, -62],
      [0, 7.5, 62],
      [0, 8.0, -96],
      [0, 8.0, 96],
      [0, 8.0, -160],
      [0, 8.0, 160],
      [-34, 9.5, -32],
      [34, 9.5, -32],
      [-34, 9.5, 32],
      [34, 9.5, 32],
      [-72, 7.5, -64],
      [72, 7.5, -64],
      [-72, 7.5, 64],
      [72, 7.5, 64],
      [-72, 8.0, 0],
      [72, 8.0, 0],
      [-115, 9.0, -32],
      [115, 9.0, -32],
      [-115, 9.0, 32],
      [115, 9.0, 32],
    ];
    for (const [tx, ty, tz] of thermalSpots) {
      this.thermals.push({
        position: new THREE.Vector3(tx, ty, tz),
        radius: 10.5,
        minY: ty - 2.0,
        maxY: 40.0,
        strength: 5.8,
      });
    }
  }

  private buildStreetlightsAndWires(assets: LoadedAssets, haloTex: THREE.Texture): void {
    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color('#ffaa42') },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying vec2 vUv;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        void main() {
          float vertFade = smoothstep(0.0, 0.85, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
          float edgeSoft = pow(abs(dot(vNormal, vViewDir)), 1.65);
          float alpha = vertFade * edgeSoft * 0.14;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });

    const poolDecalMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      color: new THREE.Color('#ff9d3b'),
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const spriteMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: new THREE.Color('#ffb95a'),
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const coneGeo = new THREE.ConeGeometry(4.4, 8.6, 16, 1, true);
    const poolGeo = new THREE.PlaneGeometry(13.5, 13.5);

    const addPole = (x: number, z: number, rotY: number, side: -1 | 1, corridorKey: string) => {
      const pole = assets.streetlight.clone();
      pole.position.set(x, 0.15, z);
      pole.rotation.y = rotY;
      this.worldGroup.add(pole);

      const localLamp = new THREE.Vector3(0, 8.58, -2.34).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
      const lampPos = new THREE.Vector3(x + localLamp.x, 0.15 + localLamp.y, z + localLamp.z);
      const groundPos = new THREE.Vector3(lampPos.x, 0.03, lampPos.z);

      const halo = new THREE.Sprite(spriteMat);
      halo.position.copy(lampPos);
      halo.scale.set(4.8, 4.8, 1);
      this.worldGroup.add(halo);

      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lampPos.x, lampPos.y - 4.3, lampPos.z);
      this.worldGroup.add(cone);

      const pool = new THREE.Mesh(poolGeo, poolDecalMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.copy(groundPos);
      this.worldGroup.add(pool);

      const insulators = [-0.68, 0, 0.68].map((ix) => {
        const v = new THREE.Vector3(ix, 6.92, 0.05).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
        return new THREE.Vector3(x + v.x, 0.15 + v.y, z + v.z);
      });

      this.streetlightAnchors.push({ lampPos, groundPos, insulators, side, corridorKey });

      this.colliders.push({
        minX: x - 0.25,
        maxX: x + 0.25,
        minY: 0,
        maxY: 8.6,
        minZ: z - 0.25,
        maxZ: z + 0.25,
      });
    };

    // Grand Main Avenue Poles extended from Z = -196 to +196!
    const mainZ = [-196, -174, -146, -122, -84, -62, -40, -18, 4, 24, 46, 68, 90, 118, 146, 174, 196];
    for (const z of mainZ) {
      addPole(-6.55, z, -Math.PI / 2, -1, 'main-west');
      addPole(6.55, z + 6.0, Math.PI / 2, 1, 'main-east');
    }

    // Cross streets at Z = -96, -32, +32, +96
    const crossX = [-122, -94, -56, -32, -16, 16, 32, 56, 94, 122];
    for (const cx of crossX) {
      addPole(cx, -26.5, 0, 1, 'cross-north');
      addPole(cx, 26.5, Math.PI, -1, 'cross-south');
    }
    const outerCrossX = [-96, -42, 42, 96];
    for (const cx of outerCrossX) {
      addPole(cx, -90.5, 0, 1, 'cross-far-north');
      addPole(cx, 90.5, Math.PI, -1, 'cross-far-south');
    }

    // Parallel avenues at X = ±72 and X = ±144
    const sideZ = [-142, -110, -76, -46, -12, 18, 52, 82, 116, 146];
    for (const sz of sideZ) {
      addPole(-66.5, sz, Math.PI / 2, 1, 'west-ave');
      addPole(66.5, sz, -Math.PI / 2, -1, 'east-ave');
    }
    const farSideZ = [-120, -64, -12, 46, 112];
    for (const sz of farSideZ) {
      addPole(-138.5, sz, Math.PI / 2, 1, 'far-west-ave');
      addPole(138.5, sz, -Math.PI / 2, -1, 'far-east-ave');
    }

    // Sagging catenary overhead utility wires between consecutive corridor poles
    const wireMat = new THREE.LineBasicMaterial({
      color: '#1b1922',
      transparent: true,
      opacity: 0.76,
    });

    const corridors = new Map<string, StreetlightAnchor[]>();
    for (const a of this.streetlightAnchors) {
      const list = corridors.get(a.corridorKey) ?? [];
      list.push(a);
      corridors.set(a.corridorKey, list);
    }

    for (const [, list] of corridors) {
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i];
        const b = list[i + 1];
        if (a.lampPos.distanceTo(b.lampPos) > 38) continue;
        for (let w = 0; w < 3; w++) {
          const p0 = a.insulators[w];
          const p1 = b.insulators[w];
          const pts: THREE.Vector3[] = [];
          const segs = 9;
          const sag = 0.65 + w * 0.14;
          for (let s = 0; s <= segs; s++) {
            const t = s / segs;
            const p = new THREE.Vector3().lerpVectors(p0, p1, t);
            p.y -= 4.0 * sag * t * (1.0 - t);
            pts.push(p);
          }
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          this.worldGroup.add(new THREE.Line(geo, wireMat));
        }
      }
    }
  }

  private buildPalmsAndParkedCars(assets: LoadedAssets): void {
    const palmSpots: [number, number, number, number][] = [
      // Hero roundabout palms (North & South!)
      [0.0, -96.0, 1.26, 1.8],
      [0.0, 96.0, 1.24, 4.2],
      // Grand Main Avenue palms
      [-9.4, -24.0, 1.08, 0.4],
      [9.8, -11.0, 1.15, 2.1],
      [-10.2, 16.5, 1.02, 1.2],
      [10.0, 38.0, 1.18, 3.6],
      [-9.8, -59.0, 1.12, 0.9],
      [10.2, -73.0, 1.05, 4.4],
      [-10.4, 70.0, 1.14, 2.7],
      [9.6, 82.0, 1.06, 5.1],
      [-10.0, -135.0, 1.16, 1.6],
      [10.0, -150.0, 1.12, 3.9],
      [-10.0, 134.0, 1.14, 0.7],
      [10.0, 152.0, 1.10, 2.8],
      // Cross streets & inner neighborhood palm pockets
      [-23.5, -24.5, 1.16, 0.3],
      [24.0, -24.5, 1.10, 2.9],
      [-24.0, 24.5, 1.12, 4.1],
      [23.5, 24.5, 1.18, 1.5],
      [-44.0, -24.0, 1.15, 3.2],
      [44.0, 24.0, 1.12, 0.8],
      [-46.0, 42.0, 1.20, 2.2],
      [46.0, -44.0, 1.08, 5.4],
      [-24.0, -68.0, 1.14, 1.1],
      [25.0, 64.0, 1.16, 3.9],
      [-65.0, -24.0, 1.05, 0.5],
      [65.0, -24.0, 1.10, 2.5],
      [-65.0, 24.0, 1.12, 4.7],
      [65.0, 24.0, 1.08, 1.9],
      // Expanded outer avenues palms
      [-80.0, -90.0, 1.15, 2.0],
      [80.0, -90.0, 1.12, 4.5],
      [-80.0, 90.0, 1.14, 1.3],
      [80.0, 90.0, 1.18, 3.7],
      [-116.0, -24.0, 1.15, 0.8],
      [116.0, -24.0, 1.12, 3.1],
      [-116.0, 24.0, 1.18, 5.2],
      [116.0, 24.0, 1.10, 2.4],
      [-136.0, -86.0, 1.14, 1.9],
      [136.0, 86.0, 1.16, 4.4],
    ];

    for (let i = 0; i < palmSpots.length; i++) {
      const [px, pz, scl, rotY] = palmSpots[i];
      const p = assets.palm.clone();
      p.position.set(px, 0.14, pz);
      p.rotation.y = rotY;
      p.scale.setScalar(scl);
      this.worldGroup.add(p);
      this.palms.push({ group: p, phase: i * 1.13, baseRotZ: 0 });
    }

    const carSpots: [number, number, number, string][] = [
      [-4.6, -12.0, 0.02, '#7d7364'],
      [4.7, 14.5, Math.PI - 0.03, '#a89f92'],
      [-4.6, -54.0, 0.01, '#435163'],
      [4.6, -74.0, Math.PI, '#695c50'],
      [-4.7, 52.0, -0.02, '#8b4d3e'],
      [4.6, 78.0, Math.PI + 0.02, '#4a5d52'],
      [-4.6, -128.0, 0.01, '#8c8376'],
      [4.7, 132.0, Math.PI, '#505b6d'],
      [-28.0, -35.6, Math.PI / 2, '#9a9285'],
      [28.0, 35.6, -Math.PI / 2, '#5a6270'],
      [-76.2, -16.0, 0.02, '#7a5948'],
      [76.2, 18.0, Math.PI, '#6f7468'],
      [-76.2, 62.0, 0.0, '#968d7f'],
      [76.2, -68.0, Math.PI, '#485466'],
      [-104.0, -28.4, -Math.PI / 2, '#827768'],
      [104.0, 28.4, Math.PI / 2, '#5b665d'],
    ];

    for (const [cx, cz, rotY, paintHex] of carSpots) {
      const car = assets.car.clone();
      car.position.set(cx, 0.0, cz);
      car.rotation.y = rotY;
      car.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          if (m.material instanceof THREE.MeshStandardMaterial && m.material.name === 'Mat_CarPaint') {
            const cMat = m.material.clone();
            cMat.color.set(paintHex);
            m.material = cMat;
          }
        }
      });
      this.worldGroup.add(car);

      const isRotated = Math.abs(Math.sin(rotY)) > 0.5;
      const hx = isRotated ? 2.2 : 0.95;
      const hz = isRotated ? 0.95 : 2.2;
      this.colliders.push({
        minX: cx - hx,
        maxX: cx + hx,
        minY: 0,
        maxY: 1.48,
        minZ: cz - hz,
        maxZ: cz + hz,
      });
    }
  }

  private buildDistantHorizonCity(): void {
    // Realistic low-rise warm Iraqi skyline ring pushed out to 250m..365m for the expanded world!
    const silMat = new THREE.MeshStandardMaterial({
      color: '#251e2b',
      roughness: 0.94,
    });
    const litDotMat = new THREE.MeshBasicMaterial({
      color: '#ffbe68',
    });
    const warmStreetMat = new THREE.MeshBasicMaterial({
      color: '#ff9c3d',
    });

    const count = 160;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (i % 3) * 0.02;
      const ring = i % 3;
      const dist = 250 + ring * 34 + ((i * 11) % 18);
      const w = 13 + (i % 4) * 5.0;
      const d = 12 + ((i * 7) % 3) * 4.5;
      const h = 5.5 + ((i * 13) % 7.5);
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;

      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), silMat);
      b.position.set(bx, h * 0.5, bz);
      b.rotation.y = -ang;
      this.worldGroup.add(b);

      const inward = new THREE.Vector3(-Math.cos(ang), 0, -Math.sin(ang));
      if (i % 2 === 0) {
        const dot = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.1), litDotMat);
        dot.position.set(bx + inward.x * (d * 0.52), h * 0.58, bz + inward.z * (d * 0.52));
        dot.lookAt(0, h * 0.58, 0);
        this.worldGroup.add(dot);
      }
      if (i % 3 === 1) {
        const sl = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), warmStreetMat);
        sl.position.set(bx + inward.x * (d * 0.65), 4.2, bz + inward.z * (d * 0.65));
        sl.lookAt(0, 4.2, 0);
        this.worldGroup.add(sl);
      }
    }
  }

  private initDynamicStreetlightPool(poolSize: number): void {
    for (let i = 0; i < poolSize; i++) {
      const pt = new THREE.PointLight('#ff9d3b', 46, 30, 1.65);
      pt.position.set(0, -50, 0);
      this.scene.add(pt);
      this.lightPool.push({ light: pt, assignedIndex: -1 });
    }
  }

  public setAsphaltRoughnessScale(scale: number): void {
    if (!this.asphaltMat) return;
    const isWet = scale < 0.65;
    this.asphaltMat.roughness = THREE.MathUtils.clamp(0.82 * scale, 0.36, 0.88);
    this.asphaltMat.metalness = isWet ? 0.16 : 0.06;
    const ns = isWet ? 0.22 : 0.82;
    this.asphaltMat.normalScale.set(ns, ns);
    this.asphaltMat.color.set(isWet ? '#9c9898' : '#c8c2ba');
  }

  public update(elapsed: number, playerPos: THREE.Vector3): void {
    for (const palm of this.palms) {
      palm.group.rotation.z = Math.sin(elapsed * 0.85 + palm.phase) * 0.018;
      palm.group.rotation.x = Math.cos(elapsed * 0.65 + palm.phase * 0.7) * 0.012;
    }

    const scored = this.streetlightAnchors
      .map((anchor, idx) => ({
        idx,
        distSq: anchor.lampPos.distanceToSquared(playerPos),
      }))
      .sort((a, b) => a.distSq - b.distSq);

    for (let i = 0; i < this.lightPool.length; i++) {
      const entry = this.lightPool[i];
      if (i < scored.length) {
        const anchor = this.streetlightAnchors[scored[i].idx];
        entry.light.position.copy(anchor.lampPos);
        entry.light.position.y -= 0.25;
        entry.light.intensity = 46 + Math.sin(elapsed * 2.4 + scored[i].idx * 1.9) * 1.5;
      }
    }
  }
}
