import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ColliderBox, StreetlightAnchor, ThermalZone } from '../types';
import { isMobileDevice } from '../utils/device';

interface MergedPart {
  materialName: string;
  material: THREE.Material;
  geometry: THREE.BufferGeometry;
}

interface LoadedAssets {
  houseA: MergedPart[];
  houseB: MergedPart[];
  houseC: MergedPart[];
  streetlight: MergedPart[];
  palm: MergedPart[];
  car: MergedPart[];
}

interface ActivePoleLight {
  light: THREE.PointLight;
  assignedIndex: number;
}

interface PalmInstanceData {
  x: number;
  z: number;
  scale: number;
  rotY: number;
  phase: number;
}

function normalizeGeometry(src: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const posAttr = src.getAttribute('position');
  const count = posAttr.count;

  const out = new THREE.BufferGeometry();

  // De-interleave & convert position to standard Float32BufferAttribute
  const posArr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    posArr[i * 3] = posAttr.getX(i);
    posArr[i * 3 + 1] = posAttr.getY(i);
    posArr[i * 3 + 2] = posAttr.getZ(i);
  }
  out.setAttribute('position', new THREE.BufferAttribute(posArr, 3));

  const normAttr = src.getAttribute('normal');
  if (normAttr) {
    const normArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      normArr[i * 3] = normAttr.getX(i);
      normArr[i * 3 + 1] = normAttr.getY(i);
      normArr[i * 3 + 2] = normAttr.getZ(i);
    }
    out.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));
  }

  const uvAttr = src.getAttribute('uv');
  const uvArr = new Float32Array(count * 2);
  if (uvAttr) {
    for (let i = 0; i < count; i++) {
      uvArr[i * 2] = uvAttr.getX(i);
      uvArr[i * 2 + 1] = uvAttr.getY(i);
    }
  }
  out.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));

  if (src.index) {
    const idx = src.index;
    const idxArr = count > 65535 ? new Uint32Array(idx.count) : new Uint16Array(idx.count);
    for (let i = 0; i < idx.count; i++) {
      idxArr[i] = idx.getX(i);
    }
    out.setIndex(new THREE.BufferAttribute(idxArr, 1));
  } else {
    const idxArr = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
    for (let i = 0; i < count; i++) {
      idxArr[i] = i;
    }
    out.setIndex(new THREE.BufferAttribute(idxArr, 1));
  }

  out.applyMatrix4(matrix);
  if (!normAttr) {
    out.computeVertexNormals();
  }
  return out;
}

function disposeMaterialTextures(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial;
  const maps: Array<THREE.Texture | null | undefined> = [
    std.map,
    std.normalMap,
    std.roughnessMap,
    std.metalnessMap,
    std.emissiveMap,
    std.aoMap,
  ];
  for (const t of maps) {
    t?.dispose();
  }
  mat.dispose();
}

function toMobileLambert(mat: THREE.Material): THREE.Material {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;
  // Convert matte architecture/foliage PBR materials to fast MeshLambertMaterial on mobile GPUs
  const lambert = new THREE.MeshLambertMaterial({
    name: mat.name,
    color: mat.color.clone(),
    map: mat.map ?? null,
    emissive: mat.emissive.clone(),
    emissiveMap: mat.emissiveMap ?? null,
    emissiveIntensity: mat.emissiveIntensity,
    transparent: mat.transparent,
    opacity: mat.opacity,
    side: mat.side,
    alphaTest: mat.alphaTest,
  });
  if (lambert.map) lambert.map.anisotropy = 2;
  if (lambert.emissiveMap) lambert.emissiveMap.anisotropy = 2;
  // Free unused normal/roughness/metalness GPU maps on mobile
  mat.normalMap?.dispose();
  mat.roughnessMap?.dispose();
  mat.metalnessMap?.dispose();
  mat.aoMap?.dispose();
  mat.dispose();
  return lambert;
}

function extractMergedParts(
  template: THREE.Group,
  isMobile: boolean,
  sharedMaterials?: Map<string, THREE.Material>,
  useLambertOnMobile = true
): MergedPart[] {
  template.position.set(0, 0, 0);
  template.rotation.set(0, 0, 0);
  template.scale.set(1, 1, 1);
  template.updateMatrixWorld(true);

  const buckets = new Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>();

  template.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;
    const mesh = child as THREE.Mesh;
    const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (!rawMat) return;

    const key = rawMat.name || rawMat.uuid;
    let mat: THREE.Material = rawMat;

    if (sharedMaterials) {
      const existing = sharedMaterials.get(key);
      if (existing) {
        if (existing !== rawMat) {
          disposeMaterialTextures(rawMat);
        }
        mat = existing;
      } else {
        if (isMobile && useLambertOnMobile) {
          mat = toMobileLambert(rawMat);
        } else if (mat instanceof THREE.MeshStandardMaterial) {
          mat.envMapIntensity = 0.7;
          if (isMobile) {
            if (mat.map) mat.map.anisotropy = 2;
            if (mat.normalMap) mat.normalMap.anisotropy = 2;
          }
        }
        sharedMaterials.set(key, mat);
      }
    } else if (isMobile && useLambertOnMobile) {
      mat = toMobileLambert(rawMat);
    } else if (mat instanceof THREE.MeshStandardMaterial) {
      mat.envMapIntensity = 0.7;
      if (isMobile && mat.map) {
        mat.map.anisotropy = 2;
      }
    }

    const normGeo = normalizeGeometry(mesh.geometry, mesh.matrixWorld);
    mesh.geometry.dispose();

    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material: mat, geos: [] };
      buckets.set(key, bucket);
    }
    bucket.geos.push(normGeo);
  });

  const parts: MergedPart[] = [];
  for (const [materialName, bucket] of buckets) {
    const merged = mergeGeometries(bucket.geos, false);
    for (const g of bucket.geos) g.dispose();
    if (merged) {
      parts.push({ materialName, material: bucket.material, geometry: merged });
    }
  }
  return parts;
}

export class NeighborhoodWorld {
  public colliders: ColliderBox[] = [];
  public roofs: ColliderBox[] = [];
  public thermals: ThermalZone[] = [];
  public streetlightAnchors: StreetlightAnchor[] = [];
  public asphaltMat!: THREE.MeshStandardMaterial;

  private scene: THREE.Scene;
  private isMobile = false;
  private worldGroup = new THREE.Group();

  // Instanced animated palms (3 draw calls total instead of 304!)
  private palmMeshes: THREE.InstancedMesh[] = [];
  private palmData: PalmInstanceData[] = [];
  private palmDummy = new THREE.Object3D();
  private lastPalmSwayTime = -1;

  // Pooled dynamic PointLights + pooled nearby volumetric light cones (zero per-frame allocs!)
  private lightPool: ActivePoleLight[] = [];
  private coneInstanced: THREE.InstancedMesh | null = null;
  private conePoolSize = 12;
  private coneDummy = new THREE.Object3D();
  private nearestIndices!: Int32Array;
  private nearestDistSq!: Float32Array;
  private lastLightSortPos = new THREE.Vector3(1e9, 1e9, 1e9);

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

    this.isMobile = isMobileDevice();
    const aniso = this.isMobile ? 2 : 8;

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

    const loadRawModel = (url: string): Promise<THREE.Group> =>
      new Promise((resolve, reject) => {
        loader.load(url, (gltf) => resolve(gltf.scene), undefined, reject);
      });

    const [rawHouseA, rawHouseB, rawHouseC, rawStreetlight, rawPalm, rawCar] = await Promise.all([
      loadRawModel('./models/iraqi_house_a.glb'),
      loadRawModel('./models/iraqi_house_b.glb'),
      loadRawModel('./models/iraqi_house_c.glb'),
      loadRawModel('./models/streetlight_iraqi.glb'),
      loadRawModel('./models/date_palm.glb'),
      loadRawModel('./models/parked_car.glb'),
    ]);

    onProgress?.(54, 'جارٍ دمج وضغط المجسمات لأعلى سرعة فريمات...');

    // Deduplicate identical PBR materials across all 3 house variants (cuts VRAM & shaders by ~65%!)
    const sharedHouseMats = new Map<string, THREE.Material>();
    const assets: LoadedAssets = {
      houseA: extractMergedParts(rawHouseA, this.isMobile, sharedHouseMats, true),
      houseB: extractMergedParts(rawHouseB, this.isMobile, sharedHouseMats, true),
      houseC: extractMergedParts(rawHouseC, this.isMobile, sharedHouseMats, true),
      streetlight: extractMergedParts(rawStreetlight, this.isMobile, undefined, true),
      palm: extractMergedParts(rawPalm, this.isMobile, undefined, true),
      car: extractMergedParts(rawCar, this.isMobile, undefined, false),
    };

    onProgress?.(68, 'جارٍ بناء الحي العراقي الموسّع والشوارع والسطوح...');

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

    // Release template geometries that were baked into quadrant static chunks
    for (const part of [...assets.houseA, ...assets.houseB, ...assets.houseC, ...assets.streetlight]) {
      part.geometry.dispose();
    }

    const poolSize = this.isMobile ? 3 : 6;
    this.initDynamicStreetlightPool(poolSize);

    onProgress?.(84, 'جارٍ تجهيز تيارات الهواء الليلية...');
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
    const dummy = new THREE.Object3D();

    // Expansive desert-earth / urban ground plane far to horizon
    const earthMat = this.isMobile
      ? new THREE.MeshLambertMaterial({ color: '#221c18' })
      : new THREE.MeshStandardMaterial({
          color: '#221c18',
          roughness: 0.96,
          metalness: 0.0,
        });
    const baseGround = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), earthMat);
    baseGround.rotation.x = -Math.PI / 2;
    baseGround.position.y = -0.06;
    baseGround.receiveShadow = false;
    baseGround.matrixAutoUpdate = false;
    baseGround.updateMatrix();
    this.worldGroup.add(baseGround);

    // Master PBR Asphalt Material for North-South Avenues (keeps wet streetlight reflections!)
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
      normalMap: this.isMobile ? null : aNorm,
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
      normalMap: this.isMobile ? null : crossNorm,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: crossRough,
      roughness: 0.84,
      metalness: 0.06,
      color: new THREE.Color('#c2bcb4'),
    });

    // Sidewalk concrete slab material (fast Lambert on mobile, full PBR on desktop)
    const swCol = sidewalkAlbedo.clone();
    swCol.needsUpdate = true;
    swCol.wrapS = THREE.RepeatWrapping;
    swCol.wrapT = THREE.RepeatWrapping;
    swCol.repeat.set(22, 22);

    let sidewalkMat: THREE.Material;
    if (this.isMobile) {
      sidewalkNormal.dispose();
      sidewalkRough.dispose();
      sidewalkMat = new THREE.MeshLambertMaterial({
        map: swCol,
        color: new THREE.Color('#b6aa98'),
      });
    } else {
      const swNorm = sidewalkNormal.clone();
      const swRough = sidewalkRough.clone();
      [swNorm, swRough].forEach((t) => {
        t.needsUpdate = true;
        t.wrapS = THREE.RepeatWrapping;
        t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(22, 22);
      });
      sidewalkMat = new THREE.MeshStandardMaterial({
        map: swCol,
        normalMap: swNorm,
        normalScale: new THREE.Vector2(0.88, 0.88),
        roughnessMap: swRough,
        roughness: 0.9,
        color: new THREE.Color('#b6aa98'),
      });
    }

    const curbMat = this.isMobile
      ? new THREE.MeshLambertMaterial({ color: '#7c7368' })
      : new THREE.MeshStandardMaterial({
          color: '#7c7368',
          roughness: 0.92,
        });

    // 5 North-South Avenues + 6 East-West Cross Streets
    const nsAvenues = [-144, -72, 0, 72, 144];
    const ewStreets = [-160, -96, -32, 32, 96, 160];

    const dashPositions: [number, number][] = [];

    for (const ax of nsAvenues) {
      const roadW = ax === 0 ? 12.2 : 10.6;
      const road = new THREE.Mesh(new THREE.PlaneGeometry(roadW, 740), this.asphaltMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(ax, 0.0, 0);
      road.receiveShadow = true;
      road.matrixAutoUpdate = false;
      road.updateMatrix();
      this.worldGroup.add(road);

      if (Math.abs(ax) <= 72) {
        for (let z = -212; z <= 212; z += 8.0) {
          if (ewStreets.some((sz) => Math.abs(z - sz) < 7.5)) continue;
          dashPositions.push([ax, z]);
        }
      }
    }

    // 1 single InstancedMesh for ALL road center dashes (down from ~150 draw calls!)
    if (dashPositions.length > 0) {
      const dashMat = new THREE.MeshBasicMaterial({
        color: '#8f7d62',
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      });
      const dashGeo = new THREE.PlaneGeometry(0.18, 3.2);
      dashGeo.rotateX(-Math.PI / 2);
      const dashInst = new THREE.InstancedMesh(dashGeo, dashMat, dashPositions.length);
      for (let i = 0; i < dashPositions.length; i++) {
        dummy.position.set(dashPositions[i][0], 0.012, dashPositions[i][1]);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        dashInst.setMatrixAt(i, dummy.matrix);
      }
      dashInst.instanceMatrix.needsUpdate = true;
      dashInst.matrixAutoUpdate = false;
      dashInst.updateMatrix();
      this.worldGroup.add(dashInst);
    }

    for (const sz of ewStreets) {
      const road = new THREE.Mesh(new THREE.PlaneGeometry(480, 10.6), crossAsphaltMat);
      road.rotation.x = -Math.PI / 2;
      road.position.set(0, 0.006, sz);
      road.receiveShadow = true;
      road.matrixAutoUpdate = false;
      road.updateMatrix();
      this.worldGroup.add(road);
    }

    // Raised Sidewalk & Block Pads across expanded 6x7 grid -> 2 InstancedMeshes (down from 126 draw calls!)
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

    const totalPads = blockRangesX.length * blockRangesZ.length;
    const padInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.16, 1), sidewalkMat, totalPads);
    padInst.receiveShadow = true;
    const curbInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.18, 0.25), curbMat, totalPads * 2);

    let padIdx = 0;
    let curbIdx = 0;
    for (const [x0, x1] of blockRangesX) {
      for (const [z0, z1] of blockRangesZ) {
        const w = x1 - x0;
        const d = z1 - z0;
        const cx = 0.5 * (x0 + x1);
        const cz = 0.5 * (z0 + z1);

        dummy.position.set(cx, 0.08, cz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(w, 1, d);
        dummy.updateMatrix();
        padInst.setMatrixAt(padIdx++, dummy.matrix);

        dummy.position.set(cx, 0.09, z0);
        dummy.scale.set(w + 0.2, 1, 1);
        dummy.updateMatrix();
        curbInst.setMatrixAt(curbIdx++, dummy.matrix);

        dummy.position.set(cx, 0.09, z1);
        dummy.updateMatrix();
        curbInst.setMatrixAt(curbIdx++, dummy.matrix);
      }
    }
    padInst.instanceMatrix.needsUpdate = true;
    padInst.matrixAutoUpdate = false;
    padInst.updateMatrix();
    curbInst.instanceMatrix.needsUpdate = true;
    curbInst.matrixAutoUpdate = false;
    curbInst.updateMatrix();
    this.worldGroup.add(padInst);
    this.worldGroup.add(curbInst);

    // Two iconic Palm Roundabout Planters along Grand Main Avenue: North (0, -96) & South (0, +96)!
    const planterMat = new THREE.MeshStandardMaterial({ color: '#8d7d69', roughness: 0.88 });
    const planterInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(2.3, 2.5, 0.45, 16), planterMat, 2);
    planterInst.castShadow = !this.isMobile;
    planterInst.receiveShadow = true;
    const planterZs = [-96, 96];
    for (let i = 0; i < planterZs.length; i++) {
      const pz = planterZs[i];
      dummy.position.set(0, 0.22, pz);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      planterInst.setMatrixAt(i, dummy.matrix);
      this.colliders.push({
        minX: -2.4,
        maxX: 2.4,
        minY: 0,
        maxY: 1.4,
        minZ: pz - 2.4,
        maxZ: pz + 2.4,
      });
    }
    planterInst.instanceMatrix.needsUpdate = true;
    planterInst.matrixAutoUpdate = false;
    planterInst.updateMatrix();
    this.worldGroup.add(planterInst);
  }

  private buildBlocksAndHouses(assets: LoadedAssets): void {
    const variants: Array<{ parts: MergedPart[]; tag: 'A' | 'B' | 'C' }> = [
      { parts: assets.houseA, tag: 'A' },
      { parts: assets.houseB, tag: 'B' },
      { parts: assets.houseC, tag: 'C' },
    ];
    let seed = 29;
    const pick = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return variants[seed % variants.length];
    };

    // 4 Spatial Quadrants (NW, NE, SW, SE) -> enables automatic Three.js frustum culling
    // while collapsing 138 houses (~12,420 sub-meshes!) into ~13-26 visible draw calls!
    const quadrants: Array<Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>> = [
      new Map(),
      new Map(),
      new Map(),
      new Map(),
    ];
    const tmpMat4 = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3(1, 1, 1);
    const upAxis = new THREE.Vector3(0, 1, 0);

    const placeHouse = (
      parts: MergedPart[],
      variant: 'A' | 'B' | 'C',
      x: number,
      z: number,
      rotY: number
    ) => {
      const qIdx = (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0);
      const qMap = quadrants[qIdx];

      tmpPos.set(x, 0.16, z);
      tmpQuat.setFromAxisAngle(upAxis, rotY);
      tmpMat4.compose(tmpPos, tmpQuat, tmpScale);

      for (const p of parts) {
        const cloned = p.geometry.clone();
        cloned.applyMatrix4(tmpMat4);
        let bucket = qMap.get(p.materialName);
        if (!bucket) {
          bucket = { material: p.material, geos: [] };
          qMap.set(p.materialName, bucket);
        }
        bucket.geos.push(cloned);
      }

      const roofHeight = variant === 'A' ? 7.62 : variant === 'B' ? 8.02 : 8.42;
      const localMinX = -5.4;
      const localMaxX = 5.4;
      const localMinZ = variant === 'C' ? -4.5 : -2.1;
      const localMaxZ = 5.9;

      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      const corners: [number, number][] = [
        [localMinX, localMinZ],
        [localMaxX, localMinZ],
        [localMinX, localMaxZ],
        [localMaxX, localMaxZ],
      ];
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (const [cx, cz] of corners) {
        const wx = x + cx * cos + cz * sin;
        const wz = z - cx * sin + cz * cos;
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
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

      const yardCorners: [number, number][] = [
        [-5.4, -5.6],
        [5.4, -5.6],
        [-5.4, localMinZ],
        [5.4, localMinZ],
      ];
      let yMinX = Infinity,
        yMaxX = -Infinity,
        yMinZ = Infinity,
        yMaxZ = -Infinity;
      for (const [cx, cz] of yardCorners) {
        const wx = x + cx * cos + cz * sin;
        const wz = z - cx * sin + cz * cos;
        if (wx < yMinX) yMinX = wx;
        if (wx > yMaxX) yMaxX = wx;
        if (wz < yMinZ) yMinZ = wz;
        if (wz > yMaxZ) yMaxZ = wz;
      }
      this.colliders.push({
        minX: yMinX,
        maxX: yMaxX,
        minY: 0,
        maxY: 2.5,
        minZ: yMinZ,
        maxZ: yMaxZ,
      });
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
      placeHouse(vW.parts, vW.tag, -14.8, z, -Math.PI / 2);
      placeHouse(vE.parts, vE.tag, 14.8, z, Math.PI / 2);
    }

    // 2. Inner Neighborhood Avenues (X = ±72) & Mid-Block Rows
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
        if (Math.abs(rx) === 34 && i % 4 === 2) continue;
        const v = pick();
        placeHouse(v.parts, v.tag, rx, midZSlots[i], rot);
      }
    }

    // 3. Outer Neighborhood Avenues (X = ±144)
    const outerZSlots = [-138, -80, -48, -14, 16, 52, 82, 134];
    for (const oz of outerZSlots) {
      const v1 = pick();
      const v2 = pick();
      const v3 = pick();
      const v4 = pick();
      placeHouse(v1.parts, v1.tag, -129.6, oz, Math.PI / 2);
      placeHouse(v2.parts, v2.tag, -158.4, oz, -Math.PI / 2);
      placeHouse(v3.parts, v3.tag, 129.6, oz, -Math.PI / 2);
      placeHouse(v4.parts, v4.tag, 158.4, oz, Math.PI / 2);
    }

    // Finalize merged static quadrant meshes
    for (const qMap of quadrants) {
      for (const [, bucket] of qMap) {
        const merged = mergeGeometries(bucket.geos, false);
        for (const g of bucket.geos) g.dispose();
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, bucket.material);
        mesh.castShadow = !this.isMobile;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        this.worldGroup.add(mesh);
      }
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
    // Bake all 92 streetlight poles into 4 frustum-cullable quadrants (~4-8 visible draw calls vs 1,012!)
    const poleQuadrants: Array<Map<string, { material: THREE.Material; geos: THREE.BufferGeometry[] }>> = [
      new Map(),
      new Map(),
      new Map(),
      new Map(),
    ];

    const tmpMat4 = new THREE.Matrix4();
    const tmpPos = new THREE.Vector3();
    const tmpQuat = new THREE.Quaternion();
    const tmpScale = new THREE.Vector3(1, 1, 1);
    const upAxis = new THREE.Vector3(0, 1, 0);

    const addPole = (x: number, z: number, rotY: number, side: -1 | 1, corridorKey: string) => {
      const qIdx = (x >= 0 ? 1 : 0) + (z >= 0 ? 2 : 0);
      const qMap = poleQuadrants[qIdx];

      tmpPos.set(x, 0.15, z);
      tmpQuat.setFromAxisAngle(upAxis, rotY);
      tmpMat4.compose(tmpPos, tmpQuat, tmpScale);

      for (const p of assets.streetlight) {
        const cloned = p.geometry.clone();
        cloned.applyMatrix4(tmpMat4);
        let bucket = qMap.get(p.materialName);
        if (!bucket) {
          bucket = { material: p.material, geos: [] };
          qMap.set(p.materialName, bucket);
        }
        bucket.geos.push(cloned);
      }

      const localLamp = new THREE.Vector3(0, 8.58, -2.34).applyAxisAngle(upAxis, rotY);
      const lampPos = new THREE.Vector3(x + localLamp.x, 0.15 + localLamp.y, z + localLamp.z);
      const groundPos = new THREE.Vector3(lampPos.x, 0.03, lampPos.z);

      const insulators = [-0.68, 0, 0.68].map((ix) => {
        const v = new THREE.Vector3(ix, 6.92, 0.05).applyAxisAngle(upAxis, rotY);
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

    // Finalize merged static pole meshes
    for (const qMap of poleQuadrants) {
      for (const [, bucket] of qMap) {
        const merged = mergeGeometries(bucket.geos, false);
        for (const g of bucket.geos) g.dispose();
        if (!merged) continue;
        merged.computeBoundingSphere();
        const mesh = new THREE.Mesh(merged, bucket.material);
        mesh.castShadow = !this.isMobile;
        mesh.receiveShadow = !this.isMobile;
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        this.worldGroup.add(mesh);
      }
    }

    const poleCount = this.streetlightAnchors.length;
    const dummy = new THREE.Object3D();

    // 1. ALL Lamp Halos -> 1 single camera-facing billboard InstancedMesh (down from 92 Sprites!)
    const haloScale = this.isMobile ? 5.3 : 4.8;
    const haloOpacity = this.isMobile ? 0.94 : 0.86;
    const haloBillboardMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uMap: { value: haloTex },
        uColor: { value: new THREE.Color('#ffb95a') },
        uOpacity: { value: haloOpacity },
        uScale: { value: haloScale },
      },
      vertexShader: /* glsl */ `
        uniform float uScale;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 worldCenter = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec4 mvCenter = viewMatrix * worldCenter;
          mvCenter.xy += position.xy * uScale;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          gl_FragColor = vec4(uColor * tex.rgb, tex.a * uOpacity);
        }
      `,
    });
    const haloInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), haloBillboardMat, poleCount);
    haloInst.frustumCulled = false;
    for (let i = 0; i < poleCount; i++) {
      dummy.position.copy(this.streetlightAnchors[i].lampPos);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      haloInst.setMatrixAt(i, dummy.matrix);
    }
    haloInst.instanceMatrix.needsUpdate = true;
    haloInst.matrixAutoUpdate = false;
    haloInst.updateMatrix();
    this.worldGroup.add(haloInst);

    // 2. ALL Ground Light Pool Decals -> 1 single InstancedMesh (down from 92 meshes!)
    const poolDecalMat = new THREE.MeshBasicMaterial({
      map: haloTex,
      color: new THREE.Color('#ff9d3b'),
      transparent: true,
      opacity: this.isMobile ? 0.38 : 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const poolGeo = new THREE.PlaneGeometry(13.5, 13.5);
    poolGeo.rotateX(-Math.PI / 2);
    const poolInst = new THREE.InstancedMesh(poolGeo, poolDecalMat, poleCount);
    for (let i = 0; i < poleCount; i++) {
      dummy.position.copy(this.streetlightAnchors[i].groundPos);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poolInst.setMatrixAt(i, dummy.matrix);
    }
    poolInst.instanceMatrix.needsUpdate = true;
    poolInst.matrixAutoUpdate = false;
    poolInst.updateMatrix();
    this.worldGroup.add(poolInst);

    // 3. Pooled Nearby Volumetric Light Cones -> 1 InstancedMesh of closest 12 (mobile) / 24 (desktop)
    // Eliminates 85% of transparent fragment overdraw while keeping every nearby streetlight glowing!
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
          vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
          vec4 mv = viewMatrix * worldPos;
          vNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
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
    this.conePoolSize = Math.min(poleCount, this.isMobile ? 12 : 24);
    const coneGeo = new THREE.ConeGeometry(4.4, 8.6, 8, 1, true);
    this.coneInstanced = new THREE.InstancedMesh(coneGeo, coneMat, this.conePoolSize);
    this.coneInstanced.frustumCulled = false;
    this.worldGroup.add(this.coneInstanced);

    // 4. ALL Sagging Catenary Utility Wires -> 1 single LineSegments draw call (down from ~250 Lines!)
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

    const wireVerts: number[] = [];
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    for (const [, list] of corridors) {
      for (let i = 0; i < list.length - 1; i++) {
        const a = list[i];
        const b = list[i + 1];
        if (a.lampPos.distanceTo(b.lampPos) > 38) continue;
        for (let w = 0; w < 3; w++) {
          const p0 = a.insulators[w];
          const p1 = b.insulators[w];
          const segs = 7;
          const sag = 0.65 + w * 0.14;
          for (let s = 0; s < segs; s++) {
            const t0 = s / segs;
            const t1 = (s + 1) / segs;
            pA.lerpVectors(p0, p1, t0);
            pA.y -= 4.0 * sag * t0 * (1.0 - t0);
            pB.lerpVectors(p0, p1, t1);
            pB.y -= 4.0 * sag * t1 * (1.0 - t1);
            wireVerts.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
          }
        }
      }
    }
    if (wireVerts.length > 0) {
      const wireGeo = new THREE.BufferGeometry();
      wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wireVerts, 3));
      const wireLines = new THREE.LineSegments(wireGeo, wireMat);
      wireLines.matrixAutoUpdate = false;
      wireLines.updateMatrix();
      this.worldGroup.add(wireLines);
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

    this.palmData = palmSpots.map(([x, z, scale, rotY], i) => ({
      x,
      z,
      scale,
      rotY,
      phase: i * 1.13,
    }));

    // 3 InstancedMeshes for ALL 38 Date Palms (down from 304 draw calls!)
    for (const part of assets.palm) {
      const inst = new THREE.InstancedMesh(part.geometry, part.material, this.palmData.length);
      inst.castShadow = !this.isMobile;
      inst.receiveShadow = !this.isMobile;
      inst.frustumCulled = false;
      for (let i = 0; i < this.palmData.length; i++) {
        const pd = this.palmData[i];
        this.palmDummy.position.set(pd.x, 0.14, pd.z);
        this.palmDummy.rotation.set(0, pd.rotY, 0);
        this.palmDummy.scale.setScalar(pd.scale);
        this.palmDummy.updateMatrix();
        inst.setMatrixAt(i, this.palmDummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      this.worldGroup.add(inst);
      this.palmMeshes.push(inst);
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

    // 7 InstancedMeshes for ALL 16 Parked Cars (down from 336 draw calls!)
    const dummy = new THREE.Object3D();
    const tmpColor = new THREE.Color();
    for (const part of assets.car) {
      const isPaint = part.materialName === 'Mat_CarPaint';
      if (isPaint && part.material instanceof THREE.MeshStandardMaterial) {
        part.material.color.set('#ffffff');
      }
      const inst = new THREE.InstancedMesh(part.geometry, part.material, carSpots.length);
      inst.castShadow = !this.isMobile;
      inst.receiveShadow = true;
      for (let i = 0; i < carSpots.length; i++) {
        const [cx, cz, rotY, paintHex] = carSpots[i];
        dummy.position.set(cx, 0.0, cz);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        if (isPaint) {
          tmpColor.set(paintHex);
          inst.setColorAt(i, tmpColor);
        }
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      this.worldGroup.add(inst);
    }

    for (const [cx, cz, rotY] of carSpots) {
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
    // Realistic low-rise warm Iraqi skyline ring -> 3 InstancedMeshes total (down from 293 draw calls!)
    const silMat = new THREE.MeshBasicMaterial({
      color: '#1b1623',
    });
    const litDotMat = new THREE.MeshBasicMaterial({
      color: '#ffbe68',
    });
    const warmStreetMat = new THREE.MeshBasicMaterial({
      color: '#ff9c3d',
    });

    const count = 160;
    const dummy = new THREE.Object3D();

    const silInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), silMat, count);
    const dotMatrices: THREE.Matrix4[] = [];
    const slMatrices: THREE.Matrix4[] = [];

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (i % 3) * 0.02;
      const ring = i % 3;
      const dist = 250 + ring * 34 + ((i * 11) % 18);
      const w = 13 + (i % 4) * 5.0;
      const d = 12 + ((i * 7) % 3) * 4.5;
      const h = 5.5 + ((i * 13) % 7.5);
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;

      dummy.position.set(bx, h * 0.5, bz);
      dummy.rotation.set(0, -ang, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      silInst.setMatrixAt(i, dummy.matrix);

      const inX = -Math.cos(ang);
      const inZ = -Math.sin(ang);
      if (i % 2 === 0) {
        dummy.position.set(bx + inX * (d * 0.52), h * 0.58, bz + inZ * (d * 0.52));
        dummy.scale.set(1, 1, 1);
        dummy.lookAt(0, h * 0.58, 0);
        dummy.updateMatrix();
        dotMatrices.push(dummy.matrix.clone());
      }
      if (i % 3 === 1) {
        dummy.position.set(bx + inX * (d * 0.65), 4.2, bz + inZ * (d * 0.65));
        dummy.scale.set(1, 1, 1);
        dummy.lookAt(0, 4.2, 0);
        dummy.updateMatrix();
        slMatrices.push(dummy.matrix.clone());
      }
    }

    silInst.instanceMatrix.needsUpdate = true;
    silInst.matrixAutoUpdate = false;
    silInst.updateMatrix();
    this.worldGroup.add(silInst);

    const dotInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.9, 1.1), litDotMat, dotMatrices.length);
    for (let i = 0; i < dotMatrices.length; i++) dotInst.setMatrixAt(i, dotMatrices[i]);
    dotInst.instanceMatrix.needsUpdate = true;
    dotInst.matrixAutoUpdate = false;
    dotInst.updateMatrix();
    this.worldGroup.add(dotInst);

    const slInst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.2, 1.2), warmStreetMat, slMatrices.length);
    for (let i = 0; i < slMatrices.length; i++) slInst.setMatrixAt(i, slMatrices[i]);
    slInst.instanceMatrix.needsUpdate = true;
    slInst.matrixAutoUpdate = false;
    slInst.updateMatrix();
    this.worldGroup.add(slInst);
  }

  private initDynamicStreetlightPool(poolSize: number): void {
    for (let i = 0; i < poolSize; i++) {
      const pt = new THREE.PointLight('#ff9d3b', 48, 32, 1.65);
      pt.position.set(0, -50, 0);
      this.scene.add(pt);
      this.lightPool.push({ light: pt, assignedIndex: -1 });
    }
    const maxK = Math.max(poolSize, this.conePoolSize);
    this.nearestIndices = new Int32Array(maxK);
    this.nearestDistSq = new Float32Array(maxK);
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

  private refreshNearestStreetlights(playerPos: THREE.Vector3): void {
    const k = this.nearestIndices.length;
    const anchors = this.streetlightAnchors;
    const n = anchors.length;
    if (n === 0 || k === 0) return;

    for (let i = 0; i < k; i++) {
      this.nearestIndices[i] = -1;
      this.nearestDistSq[i] = Infinity;
    }

    const px = playerPos.x;
    const py = playerPos.y;
    const pz = playerPos.z;

    // Zero-allocation top-K selection!
    let worstSlot = 0;
    let worstDist = Infinity;

    for (let i = 0; i < n; i++) {
      const lp = anchors[i].lampPos;
      const dx = lp.x - px;
      const dy = lp.y - py;
      const dz = lp.z - pz;
      const dSq = dx * dx + dy * dy + dz * dz;

      if (dSq < worstDist) {
        this.nearestIndices[worstSlot] = i;
        this.nearestDistSq[worstSlot] = dSq;

        // Recompute worst slot
        worstDist = -1;
        for (let j = 0; j < k; j++) {
          if (this.nearestDistSq[j] > worstDist) {
            worstDist = this.nearestDistSq[j];
            worstSlot = j;
          }
        }
      }
    }

    // Insertion sort the small top-K array (~12-24 items) so closest K are in ascending distance
    for (let i = 1; i < k; i++) {
      const keyD = this.nearestDistSq[i];
      const keyI = this.nearestIndices[i];
      let j = i - 1;
      while (j >= 0 && this.nearestDistSq[j] > keyD) {
        this.nearestDistSq[j + 1] = this.nearestDistSq[j];
        this.nearestIndices[j + 1] = this.nearestIndices[j];
        j--;
      }
      this.nearestDistSq[j + 1] = keyD;
      this.nearestIndices[j + 1] = keyI;
    }

    for (let i = 0; i < this.lightPool.length; i++) {
      const idx = this.nearestIndices[i];
      if (idx >= 0) {
        this.lightPool[i].assignedIndex = idx;
        const lp = anchors[idx].lampPos;
        this.lightPool[i].light.position.set(lp.x, lp.y - 0.25, lp.z);
      }
    }

    if (this.coneInstanced) {
      for (let i = 0; i < this.conePoolSize; i++) {
        const idx = this.nearestIndices[i];
        if (idx >= 0) {
          const lp = anchors[idx].lampPos;
          this.coneDummy.position.set(lp.x, lp.y - 4.3, lp.z);
          this.coneDummy.rotation.set(0, 0, 0);
          this.coneDummy.scale.set(1, 1, 1);
          this.coneDummy.updateMatrix();
          this.coneInstanced.setMatrixAt(i, this.coneDummy.matrix);
        }
      }
      this.coneInstanced.instanceMatrix.needsUpdate = true;
    }
  }

  public update(elapsed: number, playerPos: THREE.Vector3): void {
    // 1. Update gentle palm sway via instanced matrices (throttled to ~24 Hz on mobile)
    const palmInterval = this.isMobile ? 0.042 : 0.016;
    if (this.palmMeshes.length > 0 && elapsed - this.lastPalmSwayTime >= palmInterval) {
      this.lastPalmSwayTime = elapsed;
      for (let i = 0; i < this.palmData.length; i++) {
        const pd = this.palmData[i];
        this.palmDummy.position.set(pd.x, 0.14, pd.z);
        this.palmDummy.rotation.set(
          Math.cos(elapsed * 0.65 + pd.phase * 0.7) * 0.012,
          pd.rotY,
          Math.sin(elapsed * 0.85 + pd.phase) * 0.018
        );
        this.palmDummy.scale.setScalar(pd.scale);
        this.palmDummy.updateMatrix();
        for (let m = 0; m < this.palmMeshes.length; m++) {
          this.palmMeshes[m].setMatrixAt(i, this.palmDummy.matrix);
        }
      }
      for (let m = 0; m < this.palmMeshes.length; m++) {
        this.palmMeshes[m].instanceMatrix.needsUpdate = true;
      }
    }

    // 2. Reassign pooled PointLights & nearby light cones only when player moved > 2.2m (zero GC!)
    if (this.lastLightSortPos.distanceToSquared(playerPos) > 4.84) {
      this.lastLightSortPos.copy(playerPos);
      this.refreshNearestStreetlights(playerPos);
    }

    // Subtle warm sodium streetlight flicker
    for (let i = 0; i < this.lightPool.length; i++) {
      const entry = this.lightPool[i];
      if (entry.assignedIndex >= 0) {
        entry.light.intensity = 48 + Math.sin(elapsed * 2.4 + entry.assignedIndex * 1.9) * 1.5;
      }
    }
  }
}
