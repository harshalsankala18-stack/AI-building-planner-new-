import * as THREE from 'three';

export interface SiteAmenities3DParkingConfig {
  readonly systemType:
    | 'surface_open'
    | 'standard_stilt'
    | 'underground_basement'
    | 'hydraulic_stack'
    | 'puzzle_lift_slide'
    | 'rotary_tower';
  readonly basementLevels?: number;
  readonly stackLevels?: 2 | 3;
  readonly includeRotaryTower?: boolean;
  readonly rampSlopeRatio?: number;
  readonly rotarySetbackMm?: number;
}

export interface SiteAmenities3DSocietyFlags {
  readonly causticSwimmingPool?: boolean;
  readonly kidsSplashPool?: boolean;
  readonly poolsideDeckCabanas?: boolean;
  readonly glassClubhouseGym?: boolean;
  readonly landscapedGardenJogging?: boolean;
  readonly childrensPlayArea?: boolean;
  readonly multiSportsCourt?: boolean;
  readonly seniorSitoutAmphitheatre?: boolean;
  readonly evChargingBays?: boolean;
  readonly rooftopSolarPv?: boolean;
  readonly rooftopInfinityPool?: boolean;
}

export interface SiteAmenities3DInput {
  readonly centerX: number;
  readonly centerZ: number;
  readonly footprintWidthM: number;
  readonly footprintDepthM: number;
  readonly plotWidthM: number;
  readonly plotDepthM: number;
  readonly buildingHeightM: number;
  readonly basementHeightM?: number;
  readonly developmentType?: 'standalone' | 'gated_society';
  readonly societyAmenities?: SiteAmenities3DSocietyFlags;
  readonly parkingConfig?: SiteAmenities3DParkingConfig;
}

export interface SiteAmenities3DMetrics {
  readonly developmentType: 'standalone' | 'gated_society';
  readonly parkingSystemType: string;
  readonly basementLevelsRendered: number;
  readonly hasCausticPool: boolean;
  readonly hasBasementRamp: boolean;
  readonly hasHydraulicStackLifts: boolean;
  readonly hasPuzzleGrid: boolean;
  readonly hasRotaryTower: boolean;
  readonly stackedCarsCount: number;
  readonly palmAndTreeCount: number;
  readonly amenityCount: number;
  readonly lollipopTreeMeshes: 0;
}

export interface BuiltSiteAmenities3D {
  readonly group: THREE.Group;
  readonly metrics: SiteAmenities3DMetrics;
  readonly update: (elapsedSec: number) => void;
  readonly dispose: () => void;
}

/**
 * Generates a tileable Voronoi-like procedural caustic water CanvasTexture that is
 * 100% compatible with both Three.js WebGPURenderer (NodeBuilder) and WebGLRenderer.
 */
function createProceduralCausticWaterTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * Math.PI * 2;
      const a = Math.sin(nx * 3.0 + Math.cos(ny * 2.0)) * Math.cos(ny * 3.0 - Math.sin(nx * 2.0));
      const b = Math.sin((nx + ny) * 4.0) * Math.cos((nx - ny) * 4.0);
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(a + b) * 0.9), 3.0);
      const idx = (y * size + x) * 4;
      d[idx] = Math.round(28 + ridge * 175);
      d[idx + 1] = Math.round(145 + ridge * 95);
      d[idx + 2] = Math.round(196 + ridge * 58);
      d[idx + 3] = 228;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 5);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Unified 3D Site Context, Gated Society Amenities & Mechanized/Basement Parking Builder.
 * Shared identically across 3D Building Exterior & 3D Interior Studio (WebGPU-safe).
 */
export function buildSiteAmenitiesAndParking(input: SiteAmenities3DInput): BuiltSiteAmenities3D {
  const root = new THREE.Group();
  root.name = 'unified-site-amenities-parking';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    texs.push(t);
    return t;
  };

  const addMesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot?: [number, number, number],
    castShadow = true,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(trackGeo(geo), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const developmentType = input.developmentType ?? 'standalone';
  const amenities = input.societyAmenities ?? {};
  const parkingCfg = input.parkingConfig ?? { systemType: 'standard_stilt', basementLevels: 0 };
  const basementLevels = Math.max(
    0,
    Math.min(2, parkingCfg.basementLevels ?? (parkingCfg.systemType === 'underground_basement' ? 1 : 0)),
  );
  const basementH = Math.max(2.9, input.basementHeightM ?? 3.3);
  const stackLevels = parkingCfg.stackLevels === 3 ? 3 : 2;
  const includeRotary = Boolean(
    parkingCfg.includeRotaryTower || parkingCfg.systemType === 'rotary_tower',
  );

  const minMargin = developmentType === 'gated_society' ? 22 : 11;
  const siteW = Math.max(input.footprintWidthM + minMargin, input.plotWidthM + (developmentType === 'gated_society' ? 10 : 4));
  const siteD = Math.max(input.footprintDepthM + minMargin, input.plotDepthM + (developmentType === 'gated_society' ? 12 : 4));
  const cx = input.centerX;
  const cz = input.centerZ;
  const halfBW = input.footprintWidthM / 2;
  const halfBD = input.footprintDepthM / 2;

  const siteGroup = new THREE.Group();
  siteGroup.position.set(cx, 0, cz);
  root.add(siteGroup);

  const asphaltMat = trackMat(new THREE.MeshStandardMaterial({ color: '#3F4550', roughness: 0.9 }));
  const paverMat = trackMat(new THREE.MeshStandardMaterial({ color: '#D6D0C4', roughness: 0.88 }));
  const lawnMat = trackMat(new THREE.MeshStandardMaterial({ color: '#58824B', roughness: 0.94 }));
  const trackMatJog = trackMat(new THREE.MeshStandardMaterial({ color: '#C56E52', roughness: 0.86 }));
  const compoundMat = trackMat(new THREE.MeshStandardMaterial({ color: '#E2DED5', roughness: 0.82 }));
  const copingMat = trackMat(new THREE.MeshStandardMaterial({ color: '#475569', roughness: 0.72 }));
  const trunkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#6E503B', roughness: 0.92 }));
  const frondMatA = trackMat(new THREE.MeshStandardMaterial({ color: '#3B6F3E', roughness: 0.82 }));
  const frondMatB = trackMat(new THREE.MeshStandardMaterial({ color: '#4E874B', roughness: 0.82 }));
  const frondMatC = trackMat(new THREE.MeshStandardMaterial({ color: '#2F5B33', roughness: 0.85 }));
  const tileMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1A7FA0', roughness: 0.35 }));
  const deckWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: '#9D6D47', roughness: 0.74 }));
  const pavilionGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#7CBAD8',
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.68,
    }),
  );
  const frameDarkMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.35, metalness: 0.65 }));
  const steelBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1D4ED8', roughness: 0.36, metalness: 0.72 }));
  const safetyAmberMat = trackMat(new THREE.MeshStandardMaterial({ color: '#F59E0B', roughness: 0.45, metalness: 0.35 }));
  const rampConcreteMat = trackMat(new THREE.MeshStandardMaterial({ color: '#94A3B8', roughness: 0.88 }));
  const basementWallMat = trackMat(new THREE.MeshStandardMaterial({ color: '#64748B', roughness: 0.85 }));
  const courtBlueMat = trackMat(new THREE.MeshStandardMaterial({ color: '#2563EB', roughness: 0.82 }));
  const epdmMat = trackMat(new THREE.MeshStandardMaterial({ color: '#E07A5F', roughness: 0.9 }));
  const evGreenMat = trackMat(new THREE.MeshStandardMaterial({ color: '#10B981', roughness: 0.45 }));
  const solarMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1E3A8A', roughness: 0.25, metalness: 0.6 }));

  const causticTex = createProceduralCausticWaterTexture();
  if (causticTex) trackTex(causticTex);
  const poolWaterMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#22B5D4',
      ...(causticTex ? { map: causticTex, emissive: '#147A96', emissiveMap: causticTex, emissiveIntensity: 0.45 } : {}),
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.86,
    }),
  );

  const carColors = ['#E11D48', '#F8FAFC', '#334155', '#2563EB', '#D97706', '#0F766E'].map((hex) =>
    trackMat(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.28, metalness: 0.62 })),
  );
  const carGlassMat = trackMat(new THREE.MeshStandardMaterial({ color: '#1E293B', roughness: 0.12, metalness: 0.85 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.9 }));

  let stackedCarsCount = 0;
  let palmAndTreeCount = 0;
  let amenityCount = 0;
  let hasCausticPool = false;
  let hasBasementRamp = false;
  let hasHydraulicStackLifts = false;
  let hasPuzzleGrid = false;
  let hasRotaryTower = false;

  const addStylizedCar = (
    parent: THREE.Object3D,
    x: number,
    yBase: number,
    z: number,
    rotY = 0,
    colorIdx = 0,
  ) => {
    const car = new THREE.Group();
    car.position.set(x, yBase, z);
    car.rotation.y = rotY;
    const paint = carColors[colorIdx % carColors.length]!;
    addMesh(car, new THREE.BoxGeometry(1.78, 0.56, 4.15), paint, [0, 0.46, 0]);
    addMesh(car, new THREE.BoxGeometry(1.52, 0.46, 2.05), carGlassMat, [0, 0.94, -0.15]);
    addMesh(car, new THREE.BoxGeometry(1.54, 0.08, 1.9), paint, [0, 1.18, -0.15]);
    for (const [wx, wz] of [
      [-0.82, 1.3],
      [0.82, 1.3],
      [-0.82, -1.3],
      [0.82, -1.3],
    ] as const) {
      addMesh(car, new THREE.CylinderGeometry(0.28, 0.28, 0.22, 12), tireMat, [wx, 0.28, wz], [0, 0, Math.PI / 2]);
    }
    parent.add(car);
    stackedCarsCount++;
  };

  const addPalmTree = (x: number, z: number, heightM = 5.4) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    const trunk = addMesh(grp, new THREE.CylinderGeometry(0.13, 0.24, heightM, 8), trunkMat, [0, heightM / 2, 0]);
    trunk.rotation.z = 0.04;
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const frond = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.28, 0.04, 2.35)), i % 2 === 0 ? frondMatA : frondMatB);
      frond.position.set(Math.sin(a) * 1.1, heightM - 0.08, Math.cos(a) * 1.1);
      frond.rotation.y = a;
      frond.rotation.x = 0.34;
      frond.castShadow = true;
      grp.add(frond);
    }
    siteGroup.add(grp);
    palmAndTreeCount++;
  };

  const addOrnamentalTree = (x: number, z: number, scale = 1) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    addMesh(grp, new THREE.CylinderGeometry(0.12 * scale, 0.2 * scale, 2.3 * scale, 7), trunkMat, [0, 1.15 * scale, 0]);
    const clusters: ReadonlyArray<{ off: [number, number, number]; rx: number; ry: number; rz: number; m: THREE.Material }> = [
      { off: [0, 2.8 * scale, 0], rx: 1.35 * scale, ry: 0.72 * scale, rz: 1.25 * scale, m: frondMatA },
      { off: [0.65 * scale, 2.4 * scale, 0.45 * scale], rx: 0.95 * scale, ry: 0.58 * scale, rz: 0.9 * scale, m: frondMatB },
      { off: [-0.68 * scale, 2.55 * scale, -0.35 * scale], rx: 1.0 * scale, ry: 0.62 * scale, rz: 0.92 * scale, m: frondMatC },
      { off: [0.1 * scale, 3.25 * scale, -0.25 * scale], rx: 0.82 * scale, ry: 0.52 * scale, rz: 0.8 * scale, m: frondMatB },
    ];
    for (const c of clusters) {
      const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(c.rx * 1.4, c.ry * 1.35, c.rz * 1.4)), c.m);
      m.position.set(...c.off);
      m.rotation.set(0.15, c.off[0] * 0.4, -0.1);
      m.castShadow = true;
      m.receiveShadow = true;
      grp.add(m);
    }
    siteGroup.add(grp);
    palmAndTreeCount++;
  };

  const apronY = basementLevels > 0 ? -0.08 : -0.06;
  addMesh(siteGroup, new THREE.BoxGeometry(siteW, 0.1, siteD), paverMat, [0, apronY, 0], undefined, false);

  const roadStripW = 4.2;
  addMesh(siteGroup, new THREE.BoxGeometry(siteW - 2.4, 0.04, roadStripW), asphaltMat, [0, -0.005, siteD / 2 - roadStripW / 2 - 1.2], undefined, false);
  addMesh(siteGroup, new THREE.BoxGeometry(roadStripW, 0.04, siteD - 2.4), asphaltMat, [-siteW / 2 + roadStripW / 2 + 1.2, -0.005, 0], undefined, false);
  addMesh(siteGroup, new THREE.BoxGeometry(roadStripW, 0.04, siteD - 2.4), asphaltMat, [siteW / 2 - roadStripW / 2 - 1.2, -0.005, 0], undefined, false);

  const wallH = 1.65;
  addMesh(siteGroup, new THREE.BoxGeometry(siteW, wallH, 0.25), compoundMat, [0, wallH / 2, -siteD / 2 + 0.15]);
  addMesh(siteGroup, new THREE.BoxGeometry(0.25, wallH, siteD), compoundMat, [-siteW / 2 + 0.15, wallH / 2, 0]);
  addMesh(siteGroup, new THREE.BoxGeometry(0.25, wallH, siteD), compoundMat, [siteW / 2 - 0.15, wallH / 2, 0]);
  const gateOpenW = 6.2;
  const frontSegW = Math.max(2, (siteW - gateOpenW) / 2);
  addMesh(siteGroup, new THREE.BoxGeometry(frontSegW, wallH, 0.25), compoundMat, [-siteW / 2 + frontSegW / 2, wallH / 2, siteD / 2 - 0.15]);
  addMesh(siteGroup, new THREE.BoxGeometry(frontSegW, wallH, 0.25), compoundMat, [siteW / 2 - frontSegW / 2, wallH / 2, siteD / 2 - 0.15]);

  const gateZ = siteD / 2 - 0.25;
  addMesh(siteGroup, new THREE.BoxGeometry(0.65, 3.6, 0.65), copingMat, [-gateOpenW / 2, 1.8, gateZ]);
  addMesh(siteGroup, new THREE.BoxGeometry(0.65, 3.6, 0.65), copingMat, [gateOpenW / 2, 1.8, gateZ]);
  addMesh(siteGroup, new THREE.BoxGeometry(gateOpenW + 1.2, 0.42, 1.15), copingMat, [0, 3.6, gateZ]);
  addMesh(siteGroup, new THREE.BoxGeometry(2.6, 2.6, 2.2), pavilionGlassMat, [-gateOpenW / 2 - 1.75, 1.3, gateZ - 1.1]);
  addMesh(siteGroup, new THREE.BoxGeometry(2.8, 0.16, 2.4), frameDarkMat, [-gateOpenW / 2 - 1.75, 2.65, gateZ - 1.1]);
  addMesh(siteGroup, new THREE.CylinderGeometry(0.04, 0.04, 3.6, 8), safetyAmberMat, [0, 1.05, gateZ - 0.9], [0, 0, Math.PI / 2]);

  if (basementLevels > 0) {
    hasBasementRamp = true;
    const baseW = Math.max(input.footprintWidthM + 2.2, 16);
    const baseD = Math.max(input.footprintDepthM + 2.2, 14);
    for (let b = 1; b <= basementLevels; b++) {
      const floorY = -b * basementH;
      addMesh(siteGroup, new THREE.BoxGeometry(baseW, 0.28, baseD), basementWallMat, [0, floorY, 0]);
      addMesh(siteGroup, new THREE.BoxGeometry(baseW, basementH, 0.35), basementWallMat, [0, floorY + basementH / 2, -baseD / 2]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.35, basementH, baseD), basementWallMat, [-baseW / 2, floorY + basementH / 2, 0]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.35, basementH, baseD), basementWallMat, [baseW / 2, floorY + basementH / 2, 0]);

      const rowCount = Math.min(4, Math.max(2, Math.floor((baseW - 4) / 3.2)));
      for (let c = 0; c < rowCount; c++) {
        addStylizedCar(siteGroup, -baseW / 2 + 2.8 + c * 3.1, floorY + 0.14, -baseD / 4, 0, c + b);
      }
    }

    const rampLen = Math.min(18, basementH * 3.8);
    const rampAngle = Math.atan2(basementH, rampLen);
    const rampHyp = Math.hypot(rampLen, basementH);
    const rampX = Math.min(siteW / 2 - 3.6, halfBW + 2.8);
    const rampZ = Math.max(-halfBD + 2, 2.5);
    addMesh(
      siteGroup,
      new THREE.BoxGeometry(3.6, 0.28, rampHyp),
      rampConcreteMat,
      [rampX, -basementH / 2, rampZ],
      [rampAngle, 0, 0],
    );
    for (let s = -2; s <= 2; s++) {
      const frac = s / 5;
      addMesh(
        siteGroup,
        new THREE.BoxGeometry(2.4, 0.05, 0.25),
        safetyAmberMat,
        [rampX, -basementH / 2 + frac * basementH + 0.18, rampZ - frac * rampLen],
        [rampAngle, 0, 0],
        false,
      );
    }
    amenityCount++;
  }

  if (parkingCfg.systemType === 'hydraulic_stack') {
    hasHydraulicStackLifts = true;
    const stackZBase = halfBD + 3.4;
    const bays = 3;
    for (let b = 0; b < bays; b++) {
      const bx = 2.0 + b * 3.4;
      const colH = stackLevels === 3 ? 5.2 : 3.2;
      addMesh(siteGroup, new THREE.BoxGeometry(0.18, colH, 0.18), steelBlueMat, [bx - 1.35, colH / 2, stackZBase]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.18, colH, 0.18), steelBlueMat, [bx + 1.35, colH / 2, stackZBase]);
      addMesh(siteGroup, new THREE.BoxGeometry(2.9, 0.12, 4.4), safetyAmberMat, [bx, 2.15, stackZBase]);
      addStylizedCar(siteGroup, bx, 0.02, stackZBase, 0, b);
      addStylizedCar(siteGroup, bx, 2.22, stackZBase, 0, b + 2);
      if (stackLevels === 3) {
        addMesh(siteGroup, new THREE.BoxGeometry(2.9, 0.12, 4.4), safetyAmberMat, [bx, 4.25, stackZBase]);
        addStylizedCar(siteGroup, bx, 4.32, stackZBase, 0, b + 4);
      }
    }
    amenityCount++;
  }

  if (parkingCfg.systemType === 'puzzle_lift_slide') {
    hasPuzzleGrid = true;
    const gridX = -halfBW - 4.2;
    for (let col = 0; col < 3; col++) {
      const gx = gridX;
      const gz = -4.5 + col * 4.5;
      addMesh(siteGroup, new THREE.BoxGeometry(0.16, 4.6, 0.16), frameDarkMat, [gx - 1.3, 2.3, gz - 1.8]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.16, 4.6, 0.16), frameDarkMat, [gx + 1.3, 2.3, gz + 1.8]);
      addMesh(siteGroup, new THREE.BoxGeometry(2.8, 0.12, 4.2), safetyAmberMat, [gx, 2.3, gz]);
      addStylizedCar(siteGroup, gx, 0.02, gz, Math.PI / 2, col);
      addStylizedCar(siteGroup, gx, 2.36, gz, Math.PI / 2, col + 3);
    }
    amenityCount++;
  }

  if (includeRotary) {
    hasRotaryTower = true;
    const setbackM = Math.max(1.6, (parkingCfg.rotarySetbackMm ?? 1800) / 1000);
    const towerX = halfBW + setbackM + 2.8;
    const towerZ = -halfBD + 3.2;
    const towerH = 12.6;
    for (const dx of [-2.4, 2.4]) {
      for (const dz of [-2.0, 2.0]) {
        addMesh(siteGroup, new THREE.BoxGeometry(0.24, towerH, 0.24), steelBlueMat, [towerX + dx, towerH / 2, towerZ + dz]);
      }
    }
    addMesh(siteGroup, new THREE.BoxGeometry(5.3, 0.3, 4.5), copingMat, [towerX, towerH + 0.15, towerZ]);
    for (let level = 0; level < 4; level++) {
      const cy = 1.4 + level * 2.8;
      addMesh(siteGroup, new THREE.BoxGeometry(4.4, 0.12, 2.2), safetyAmberMat, [towerX, cy, towerZ]);
      addStylizedCar(siteGroup, towerX, cy + 0.06, towerZ, Math.PI / 2, level);
    }
    amenityCount++;
  }

  if (developmentType === 'gated_society' ? amenities.evChargingBays !== false : true) {
    for (let e = 0; e < 2; e++) {
      const ex = -halfBW + 2.2 + e * 3.1;
      const ez = halfBD + 3.2;
      addMesh(siteGroup, new THREE.BoxGeometry(2.5, 0.03, 5.0), asphaltMat, [ex, 0.01, ez], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(0.35, 1.35, 0.25), evGreenMat, [ex, 0.68, ez - 2.6]);
      addStylizedCar(siteGroup, ex, 0.03, ez, 0, e + 1);
    }
    amenityCount++;
  }

  if (developmentType === 'gated_society') {
    const yardX = halfBW + 6.4;
    const poolZ = 3.2;

    if (amenities.causticSwimmingPool !== false) {
      hasCausticPool = true;
      const poolW = 5.4;
      const poolD = 10.2;
      addMesh(siteGroup, new THREE.BoxGeometry(poolW + 1.2, 0.24, poolD + 1.2), copingMat, [yardX, 0.12, poolZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(poolW, 0.08, poolD), tileMat, [yardX, 0.22, poolZ], undefined, false);
      const waterPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(poolW - 0.18, poolD - 0.18, 24, 16)), poolWaterMat);
      waterPlane.rotation.x = -Math.PI / 2;
      waterPlane.position.set(yardX, 0.29, poolZ);
      waterPlane.name = 'caustic-swimming-pool-water';
      siteGroup.add(waterPlane);
      amenityCount++;
    }

    if (amenities.kidsSplashPool !== false) {
      addMesh(siteGroup, new THREE.BoxGeometry(3.8, 0.22, 3.2), copingMat, [yardX, 0.11, poolZ + 7.4]);
      const kidsWater = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(3.3, 2.7, 12, 8)), poolWaterMat);
      kidsWater.rotation.x = -Math.PI / 2;
      kidsWater.position.set(yardX, 0.23, poolZ + 7.4);
      siteGroup.add(kidsWater);
      amenityCount++;
    }

    if (amenities.poolsideDeckCabanas !== false) {
      addMesh(siteGroup, new THREE.BoxGeometry(2.8, 0.14, 10.0), deckWoodMat, [yardX - 4.3, 0.07, poolZ]);
      for (let l = 0; l < 3; l++) {
        addMesh(siteGroup, new THREE.BoxGeometry(1.8, 0.28, 0.85), paverMat, [yardX - 4.3, 0.26, poolZ - 3.2 + l * 2.1]);
      }
      const cabZ = poolZ + 3.4;
      for (const dx of [-1.0, 1.0]) {
        for (const dz of [-1.1, 1.1]) {
          addMesh(siteGroup, new THREE.BoxGeometry(0.12, 2.5, 0.12), deckWoodMat, [yardX - 4.3 + dx, 1.3, cabZ + dz]);
        }
      }
      addMesh(siteGroup, new THREE.BoxGeometry(2.4, 0.1, 2.6), deckWoodMat, [yardX - 4.3, 2.55, cabZ]);
      amenityCount++;
    }

    if (amenities.glassClubhouseGym !== false) {
      const clubZ = -halfBD - 5.2;
      const clubX = halfBW * 0.45;
      addMesh(siteGroup, new THREE.BoxGeometry(8.2, 0.24, 5.6), copingMat, [clubX, 0.12, clubZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(7.6, 4.2, 5.0), pavilionGlassMat, [clubX, 2.2, clubZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(8.8, 0.28, 6.2), frameDarkMat, [clubX, 4.42, clubZ]);
      amenityCount++;
    }

    if (amenities.multiSportsCourt !== false) {
      const courtX = -halfBW - 6.2;
      const courtZ = -3.0;
      addMesh(siteGroup, new THREE.BoxGeometry(6.8, 0.08, 10.6), courtBlueMat, [courtX, 0.04, courtZ], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(0.16, 3.1, 0.16), frameDarkMat, [courtX, 1.55, courtZ - 5.1]);
      addMesh(siteGroup, new THREE.BoxGeometry(1.4, 0.9, 0.08), paverMat, [courtX, 2.95, courtZ - 4.8]);
      amenityCount++;
    }

    if (amenities.childrensPlayArea !== false) {
      const playX = -halfBW - 5.5;
      const playZ = halfBD + 2.8;
      addMesh(siteGroup, new THREE.BoxGeometry(6.0, 0.08, 5.2), epdmMat, [playX, 0.04, playZ], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(0.1, 2.4, 0.1), safetyAmberMat, [playX - 1.2, 1.2, playZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.1, 2.4, 0.1), safetyAmberMat, [playX + 1.2, 1.2, playZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(2.6, 0.1, 0.1), steelBlueMat, [playX, 2.38, playZ]);
      amenityCount++;
    }

    if (amenities.seniorSitoutAmphitheatre !== false) {
      const amX = halfBW + 6.2;
      const amZ = -4.5;
      addMesh(siteGroup, new THREE.BoxGeometry(4.8, 0.35, 3.6), copingMat, [amX, 0.18, amZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(3.8, 0.35, 2.4), paverMat, [amX, 0.52, amZ - 0.3]);
      amenityCount++;
    }

    if (amenities.landscapedGardenJogging !== false) {
      addMesh(siteGroup, new THREE.BoxGeometry(siteW - 10, 0.05, 2.4), lawnMat, [0, 0.025, siteD / 2 - 6.0], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(siteW - 10, 0.055, 1.35), trackMatJog, [0, 0.03, -siteD / 2 + 2.2], undefined, false);
      for (let t = -2; t <= 2; t++) {
        addPalmTree(t * (siteW * 0.18), -siteD / 2 + 2.4, 5.6);
        if (t !== 0) addOrnamentalTree(t * (siteW * 0.2), siteD / 2 - 4.6, 1.0);
      }
      amenityCount++;
    }

    if (amenities.rooftopSolarPv && input.buildingHeightM > 4) {
      for (let s = -1; s <= 1; s++) {
        addMesh(siteGroup, new THREE.BoxGeometry(2.2, 0.08, 1.35), solarMat, [s * 2.6, input.buildingHeightM + 0.35, -1.5], [0.28, 0, 0]);
      }
      amenityCount++;
    }
    if (amenities.rooftopInfinityPool && input.buildingHeightM > 4) {
      addMesh(siteGroup, new THREE.BoxGeometry(5.6, 0.28, 3.2), copingMat, [2.2, input.buildingHeightM + 0.15, 2.2]);
      const skyWater = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(5.2, 2.8, 12, 8)), poolWaterMat);
      skyWater.rotation.x = -Math.PI / 2;
      skyWater.position.set(2.2, input.buildingHeightM + 0.3, 2.2);
      siteGroup.add(skyWater);
      amenityCount++;
    }
  } else {
    addOrnamentalTree(-halfBW - 3.0, halfBD + 1.8, 0.92);
    addOrnamentalTree(halfBW + 3.0, halfBD + 1.8, 0.92);
    addPalmTree(-halfBW - 2.8, -halfBD - 1.8, 4.8);
    addPalmTree(halfBW + 2.8, -halfBD - 1.8, 4.8);
  }

  const update = (elapsedSec: number) => {
    if (causticTex) {
      causticTex.offset.x = (elapsedSec * 0.045) % 1;
      causticTex.offset.y = (elapsedSec * 0.032) % 1;
    }
  };

  return {
    group: root,
    metrics: {
      developmentType,
      parkingSystemType: parkingCfg.systemType,
      basementLevelsRendered: basementLevels,
      hasCausticPool,
      hasBasementRamp,
      hasHydraulicStackLifts,
      hasPuzzleGrid,
      hasRotaryTower,
      stackedCarsCount,
      palmAndTreeCount,
      amenityCount,
      lollipopTreeMeshes: 0,
    },
    update,
    dispose: () => {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose());
    },
  };
}
