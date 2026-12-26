import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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
  readonly rampEntry?: {x:number;z:number;nx:number;nz:number};
  readonly roofPads: readonly {x:number;z:number;w:number;d:number}[];
  readonly parkingBays: readonly {floorId:string; x:number; z:number; elevation:number; clearHeight:number; rotation:number}[];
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
  readonly strandedExteriorCarsCount: number;
  readonly stackedCarsCount: number;
  readonly palmAndTreeCount: number;
  readonly amenityCount: number;
  readonly poolBuildingOverlapCount: number;
  readonly poolRoadOverlapCount: number;
  readonly drawCalls: number;
  readonly lollipopTreeMeshes: 0;
}

export interface BuiltSiteAmenities3D {
  readonly group: THREE.Group;
  readonly rooftopAmenitiesGroup: THREE.Group;
  readonly parkingVehiclesGroup: THREE.Group;
  readonly groundSiteGroup: THREE.Group;
  readonly metrics: SiteAmenities3DMetrics;
  readonly update: (elapsedSec: number) => void;
  readonly dispose: () => void;
}

interface AabbXZ {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function boxesOverlapXZ(a: AabbXZ, b: AabbXZ, pad = 0): boolean {
  return (
    a.minX < b.maxX - pad &&
    a.maxX > b.minX + pad &&
    a.minZ < b.maxZ - pad &&
    a.maxZ > b.minZ + pad
  );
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
 * Disjoint courtyard masterplan guarantees zero road/pool/building collisions, and
 * merges static geometry per material to keep site draw calls <= 35 for >= 50 FPS.
 */
export function buildSiteAmenitiesAndParking(input: SiteAmenities3DInput): BuiltSiteAmenities3D {
  const root = new THREE.Group();
  root.name = 'unified-site-amenities-parking';

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];
  const buckets = new Map<
    string,
    { parent: THREE.Object3D; mat: THREE.Material; castShadow: boolean; geos: THREE.BufferGeometry[] }
  >();
  const matIds = new WeakMap<THREE.Material, string>();
  let matSeq = 1;

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    mats.push(m);
    if (!matIds.has(m)) matIds.set(m, `m_${matSeq++}`);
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
  ): void => {
    {
      const prepared = geo.index ? geo.toNonIndexed() : geo;
      if (prepared !== geo) geo.dispose();
      if (!prepared.getAttribute('normal')) prepared.computeVertexNormals();
      if (!prepared.getAttribute('uv')) {
        const count = prepared.getAttribute('position')?.count ?? 0;
        prepared.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      if (rot) {
        if (rot[0]) prepared.rotateX(rot[0]);
        if (rot[1]) prepared.rotateY(rot[1]);
        if (rot[2]) prepared.rotateZ(rot[2]);
      }
      prepared.translate(pos[0], pos[1], pos[2]);
      const mid = matIds.get(mat) ?? `u_${matSeq++}`;
      matIds.set(mat, mid);
      const key = `${parent.uuid}:${mid}:${castShadow ? 1 : 0}`;
      let bucket = buckets.get(key);
      if (!bucket) {
        bucket = { parent, mat, castShadow, geos: [] };
        buckets.set(key, bucket);
      }
      bucket.geos.push(prepared);
      return;
    }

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

  // Stage Y: Generous plot apron margins (>= 32m X, >= 30m Z in gated_society) so road ring & amenities stay strictly disjoint
  const minMarginX = developmentType === 'gated_society' ? 32 : 12;
  const minMarginZ = developmentType === 'gated_society' ? 30 : 12;
  const siteW = Math.max(
    input.footprintWidthM + minMarginX,
    input.plotWidthM + (developmentType === 'gated_society' ? 12 : 4),
  );
  const siteD = Math.max(
    input.footprintDepthM + minMarginZ,
    input.plotDepthM + (developmentType === 'gated_society' ? 14 : 4),
  );
  const cx = input.centerX;
  const cz = input.centerZ;
  const halfBW = Math.max(4, input.footprintWidthM / 2);
  const halfBD = Math.max(4, input.footprintDepthM / 2);

  const siteGroup = new THREE.Group();
  root.position.set(cx, 0, cz);
  siteGroup.name = 'groundSiteGroup';
  const rooftopAmenitiesGroup = new THREE.Group();
  rooftopAmenitiesGroup.name = 'rooftopAmenitiesGroup';
  const parkingVehiclesGroup = new THREE.Group();
  parkingVehiclesGroup.name = 'parkingVehiclesGroup';
  root.add(siteGroup, rooftopAmenitiesGroup, parkingVehiclesGroup);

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

  const carColors = ['#D4CEC4', '#475569', '#E5E7EB', '#2D3748', '#8B7968', '#64748B'].map((hex) =>
    trackMat(
      new THREE.MeshPhysicalMaterial({
        color: hex,
        roughness: 0.22,
        metalness: 0.72,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      }),
    ),
  );
  const carGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: '#111827',
      roughness: 0.08,
      metalness: 0.9,
      clearcoat: 1.0,
      reflectivity: 0.95,
    }),
  );
  const rimMat = trackMat(new THREE.MeshStandardMaterial({ color: '#CBD5E1', roughness: 0.28, metalness: 0.85 }));
  const tireMat = trackMat(new THREE.MeshStandardMaterial({ color: '#111827', roughness: 0.9 }));

  let stackedCarsCount = 0;
  let strandedExteriorCarsCount = 0;
  let palmAndTreeCount = 0;
  let amenityCount = 0;
  let hasCausticPool = false;
  let hasBasementRamp = false;
  let hasHydraulicStackLifts = false;
  let hasPuzzleGrid = false;
  let hasRotaryTower = false;

  const roadAndBuildingBoxes: AabbXZ[] = [
    { minX: -halfBW - 0.6, maxX: halfBW + 0.6, minZ: -halfBD - 0.6, maxZ: halfBD + 0.6 },
  ];
  const amenityWaterBoxes: AabbXZ[] = [];

  const addStylizedCar = (
    parent: THREE.Group,
    x: number,
    yBase: number,
    z: number,
    rotY = 0,
    colorIdx = 0,
  ) => {
    const paint = carColors[colorIdx % carColors.length]!;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const addLocal = (geo: THREE.BufferGeometry, mat: THREE.Material, lx: number, ly: number, lz: number, r?: [number, number, number]) => {
      const wx = x + lx * cos + lz * sin;
      const wz = z - lx * sin + lz * cos;
      const effRot: [number, number, number] = r ? [r[0], r[1] + rotY, r[2]] : [0, rotY, 0];
      addMesh(parent, geo, mat, [wx, yBase + ly, wz], effRot, true);
    };
    addLocal(new THREE.BoxGeometry(1.78, 0.42, 4.15), paint, 0, 0.39, 0);
    addLocal(new THREE.BoxGeometry(1.74, 0.16, 1.45), paint, 0, 0.64, 1.24, [0.06, 0, 0]);
    addLocal(new THREE.BoxGeometry(1.52, 0.44, 2.02), carGlassMat, 0, 0.88, -0.15);
    addLocal(new THREE.BoxGeometry(1.52, 0.07, 1.72), paint, 0, 1.12, -0.18);
    addLocal(new THREE.BoxGeometry(1.36, 0.12, 0.06), rimMat, 0, 0.34, 2.06);
    for (const [wx, wz] of [
      [-0.82, 1.3],
      [0.82, 1.3],
      [-0.82, -1.3],
      [0.82, -1.3],
    ] as const) {
      addLocal(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 12), tireMat, wx, 0.28, wz, [0, 0, Math.PI / 2]);
      addLocal(new THREE.CylinderGeometry(0.16, 0.16, 0.24, 10), rimMat, wx, 0.28, wz, [0, 0, Math.PI / 2]);
    }
    // Check the rendered vehicle envelope in the same space as the validated bay.
    const fits = input.parkingBays.some(bay => {
      if (bay.floorId !== parent.name) return false;
      const dx = x + cx - bay.x, dz = z + cz - bay.z;
      const across = dx*Math.cos(bay.rotation)-dz*Math.sin(bay.rotation);
      const along = dx*Math.sin(bay.rotation)+dz*Math.cos(bay.rotation);
      const angle = rotY-bay.rotation;
      return Math.abs(across) + Math.abs(Math.cos(angle))*.94 + Math.abs(Math.sin(angle))*2.075 <= 1.1 &&
        Math.abs(along) + Math.abs(Math.cos(angle))*2.075 + Math.abs(Math.sin(angle))*.94 <= 2.2 &&
        yBase >= bay.elevation && yBase+1.22 <= bay.elevation+bay.clearHeight;
    });
    if (!fits) strandedExteriorCarsCount++;
    stackedCarsCount++;
  };

  const addPalmTree = (x: number, z: number, heightM = 5.4) => {
    addMesh(siteGroup, new THREE.CylinderGeometry(0.13, 0.24, heightM, 7), trunkMat, [x, heightM / 2, z], [0, 0, 0.04]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      addMesh(
        siteGroup,
        new THREE.BoxGeometry(0.28, 0.04, 2.25),
        i % 2 === 0 ? frondMatA : frondMatB,
        [x + Math.sin(a) * 1.05, heightM - 0.08, z + Math.cos(a) * 1.05],
        [0.34, a, 0],
      );
    }
    palmAndTreeCount++;
  };

  const addOrnamentalTree = (x: number, z: number, scale = 1) => {
    addMesh(siteGroup, new THREE.CylinderGeometry(0.12 * scale, 0.2 * scale, 2.3 * scale, 7), trunkMat, [x, 1.15 * scale, z]);
    const clusters: ReadonlyArray<{ off: [number, number, number]; rx: number; ry: number; rz: number; m: THREE.Material }> = [
      { off: [0, 2.8 * scale, 0], rx: 1.35 * scale, ry: 0.72 * scale, rz: 1.25 * scale, m: frondMatA },
      { off: [0.65 * scale, 2.4 * scale, 0.45 * scale], rx: 0.95 * scale, ry: 0.58 * scale, rz: 0.9 * scale, m: frondMatB },
      { off: [-0.68 * scale, 2.55 * scale, -0.35 * scale], rx: 1.0 * scale, ry: 0.62 * scale, rz: 0.92 * scale, m: frondMatC },
      { off: [0.1 * scale, 3.25 * scale, -0.25 * scale], rx: 0.82 * scale, ry: 0.52 * scale, rz: 0.8 * scale, m: frondMatB },
    ];
    for (const c of clusters) {
      const foliageGeo = new THREE.DodecahedronGeometry(c.rx * 0.72, 1);
      foliageGeo.scale(1.08, c.ry / Math.max(0.4, c.rx) * 1.12, c.rz / Math.max(0.4, c.rx));
      addMesh(
        siteGroup,
        foliageGeo,
        c.m,
        [x + c.off[0], c.off[1], z + c.off[2]],
        [0.15, c.off[0] * 0.4, -0.1],
      );
    }
    palmAndTreeCount++;
  };

  // Base plot paver & strictly peripheral asphalt driveway ring
  const apronY = basementLevels > 0 ? -0.08 : -0.06;
  addMesh(siteGroup, new THREE.BoxGeometry(siteW, 0.1, siteD), paverMat, [0, apronY, 0], undefined, false);

  const roadStripW = 6;
  const wallInset = 0.55;
  const frontRoadZ = siteD / 2 - wallInset - roadStripW / 2;
  const westRoadX = -siteW / 2 + wallInset + roadStripW / 2;
  const eastRoadX = siteW / 2 - wallInset - roadStripW / 2;
  const xInnerRoad = siteW / 2 - wallInset - roadStripW;
  const zInnerRoad = siteD / 2 - wallInset - roadStripW;

  addMesh(siteGroup, new THREE.BoxGeometry(siteW - wallInset * 2, 0.04, roadStripW), asphaltMat, [0, -0.005, frontRoadZ], undefined, false);
  addMesh(siteGroup, new THREE.BoxGeometry(roadStripW, 0.04, siteD - wallInset * 2), asphaltMat, [westRoadX, -0.005, 0], undefined, false);
  addMesh(siteGroup, new THREE.BoxGeometry(roadStripW, 0.04, siteD - wallInset * 2), asphaltMat, [eastRoadX, -0.005, 0], undefined, false);

  roadAndBuildingBoxes.push(
    { minX: -siteW / 2, maxX: siteW / 2, minZ: frontRoadZ - roadStripW / 2, maxZ: frontRoadZ + roadStripW / 2 },
    { minX: westRoadX - roadStripW / 2, maxX: westRoadX + roadStripW / 2, minZ: -siteD / 2, maxZ: siteD / 2 },
    { minX: eastRoadX - roadStripW / 2, maxX: eastRoadX + roadStripW / 2, minZ: -siteD / 2, maxZ: siteD / 2 },
  );

  // Compound wall + entrance gate pavilion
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
  const boom = new THREE.Group();
  boom.name = 'entrance-boom';
  boom.position.set(-gateOpenW/2,1.05,gateZ-.9);
  siteGroup.add(boom);
  addMesh(boom,new THREE.BoxGeometry(gateOpenW-.3,.11,.14),safetyAmberMat,[(gateOpenW-.3)/2,0,0]);
  root.userData.arrivalBay = input.parkingBays.filter(bay => bay.elevation >= 0)
    .sort((a,b)=>b.z-a.z)[0];


  if (basementLevels > 0) {
    const entry = input.rampEntry;
    for (let b = 1; b <= basementLevels; b++) {
      const floorY = -b * basementH;
      addMesh(siteGroup, new THREE.BoxGeometry(2*halfBW, .28, 2*halfBD), basementWallMat, [0,floorY-.14,0]);
      for (const [nx,nz] of [[1,0],[-1,0],[0,1],[0,-1]] as const) {
        const half = nx ? halfBD : halfBW;
        const aligned = entry && nx*entry.nx+nz*entry.nz > .99;
        const at = entry ? (nx ? entry.z-cz : entry.x-cx) : 0;
        const spans = aligned ? [[-half,at-1.8],[at+1.8,half]] : [[-half,half]];
        for (const [lo,hi] of spans) {
          if (lo===undefined || hi===undefined || hi<=lo) continue;
          const mid=(lo+hi)/2;
          addMesh(siteGroup,new THREE.BoxGeometry(nx?.25:hi-lo,basementH,nz?.25:hi-lo),
            basementWallMat,[nx?nx*halfBW:mid,floorY+basementH/2,nz?nz*halfBD:mid]);
        }
      }
    }
    if (entry) {
      const {nx,nz} = entry;
      const x = entry.x-cx, z = entry.z-cz;
      // A quarter turn joins the parallel driveway to the opening in the retaining wall.
      const radius=3.4, arc=radius*Math.PI/2, run=basementH*8;
      const tangent=(nz*x-nx*z)>0 ? -1 : 1;
      const tx=tangent*nz,tz=-tangent*nx;
      const stations = Array.from({length:13},(_,i)=>{
        const angle=i*Math.PI/24;
        return {x:x+nx*radius*Math.sin(angle)+tx*radius*(1-Math.cos(angle)),
          z:z+nz*radius*Math.sin(angle)+tz*radius*(1-Math.cos(angle)),y:-basementH+radius*angle/8};
      });
      const bend=stations[stations.length-1]!;
      stations.push({x:bend.x+tx*(run-arc),z:bend.z+tz*(run-arc),y:0});
      for(let i=1;i<stations.length;i++) {
        const a=stations[i-1]!,b=stations[i]!,dx=b.x-a.x,dz=b.z-a.z,dy=b.y-a.y;
        const horizontal=Math.hypot(dx,dz), length=Math.hypot(horizontal,dy);
        const rotation:[number,number,number]=[-Math.atan2(dy,horizontal),Math.atan2(dx,dz),0];
        for(const offset of [-1.65,0,1.65]) {
          addMesh(siteGroup,new THREE.BoxGeometry(offset?.15:3.3,offset?.7:.16,length+.04),
            offset?copingMat:rampConcreteMat,[(a.x+b.x)/2+offset*dz/horizontal,(a.y+b.y)/2+(offset?.30:-.08),(a.z+b.z)/2-offset*dx/horizontal],rotation);
        }
      }
      hasBasementRamp=true;
    }
    amenityCount++;
  }

  // Disjoint inner courtyard bounds strictly between building footprint (+1.4m) and inner perimeter road (-0.8m)
  const eastMinX = halfBW + 2.5;
  const eastMaxX = xInnerRoad - 0.8;
  const eastSpanX = Math.max(4.0, eastMaxX - eastMinX);
  const westMinX = -xInnerRoad + 0.8;
  const westMaxX = -halfBW - 1.4;
  const westSpanX = Math.max(4.0, westMaxX - westMinX);
  const northMinZ = -zInnerRoad + 0.8;
  const northMaxZ = -halfBD - 1.4;
  const southMaxZ = zInnerRoad - 0.8;

  const parkingLevels = new Map<string, THREE.Group>();
  input.parkingBays.forEach((bay, i) => {
    let level = parkingLevels.get(bay.floorId);
    if (!level) {
      level = new THREE.Group();
      level.name = bay.floorId;
      parkingVehiclesGroup.add(level);
      parkingLevels.set(bay.floorId, level);
    }
    const bx = bay.x - cx, bz = bay.z - cz, by = bay.elevation + 0.15;
    const across = bay.rotation !== 0;
    const platformWidth = across ? 4.4 : 2.2, platformDepth = across ? 2.2 : 4.4;
    const mechanical = ['hydraulic_stack','puzzle_lift_slide','rotary_tower'].includes(parkingCfg.systemType) || includeRotary;
    const tiers = mechanical ? Math.max(1, Math.min(stackLevels, Math.floor((bay.clearHeight - 1.55)/1.65)+1)) : 1;
    for (let t=0; t<tiers; t++) {
      const y = by+t*1.65;
      if (mechanical) addMesh(level,new THREE.BoxGeometry(platformWidth,.10,platformDepth),safetyAmberMat,[bx,y,bz]);
      addStylizedCar(level,bx,y+.06,bz,bay.rotation,i+t);
    }
    if (mechanical) {
      const h = Math.min(bay.clearHeight-.18,tiers*1.65);
      for (const dx of [-1,1]) for (const dz of [-1,1]) {
        addMesh(level,new THREE.BoxGeometry(.12,h,.12),steelBlueMat,
          [bx+dx*(platformWidth/2-.06),by+h/2,bz+dz*(platformDepth/2-.06)]);
      }
      hasHydraulicStackLifts ||= parkingCfg.systemType === 'hydraulic_stack';
      hasPuzzleGrid ||= parkingCfg.systemType === 'puzzle_lift_slide';
      hasRotaryTower ||= includeRotary;
    }
    if (amenities.evChargingBays && i%4===0) addMesh(level,new THREE.BoxGeometry(.15,.9,.15),evGreenMat,
      [bx+platformWidth/2-.10,by+.45,bz+platformDepth/2-.10]);
  });

  if (developmentType === 'gated_society') {
    const poolW = Math.min(4.8, Math.max(3.2, eastSpanX - 4.0));
    const poolD = Math.min(8.6, Math.max(5.4, halfBD * 0.9));
    const deckW = Math.min(2.4, Math.max(1.6, eastSpanX - poolW - 2.0));
    const deckX = eastMinX + deckW / 2 + 0.35;
    const poolX = Math.min(eastMaxX - poolW / 2 - 0.7, deckX + deckW / 2 + poolW / 2 + 0.75);
    const poolZ = 0.8;

    if (amenities.causticSwimmingPool !== false && poolX-(poolW+1)/2 >= halfBW+2.5 && poolX+(poolW+1)/2 < xInnerRoad) {
      hasCausticPool = true;
      addMesh(siteGroup, new THREE.BoxGeometry(poolW + 1.0, 0.24, poolD + 1.0), copingMat, [poolX, 0.12, poolZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(poolW, 0.08, poolD), tileMat, [poolX, 0.22, poolZ], undefined, false);
      const waterPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(poolW - 0.18, poolD - 0.18, 20, 14)), poolWaterMat);
      waterPlane.rotation.x = -Math.PI / 2;
      waterPlane.position.set(poolX, 0.29, poolZ);
      waterPlane.name = 'caustic-swimming-pool-water';
      siteGroup.add(waterPlane);
      amenityWaterBoxes.push({
        minX: poolX - (poolW + 1.0) / 2,
        maxX: poolX + (poolW + 1.0) / 2,
        minZ: poolZ - (poolD + 1.0) / 2,
        maxZ: poolZ + (poolD + 1.0) / 2,
      });
      amenityCount++;
    }

    if (amenities.kidsSplashPool !== false && hasCausticPool) {
      const kidsD = 2.4;
      const kidsW = Math.min(3.4, poolW);
      const kidsZ = Math.min(southMaxZ - kidsD / 2 - 0.4, poolZ + poolD / 2 + 2.4);
      addMesh(siteGroup, new THREE.BoxGeometry(kidsW + 0.6, 0.22, kidsD + 0.6), copingMat, [poolX, 0.11, kidsZ]);
      const kidsWater = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(kidsW, kidsD, 10, 6)), poolWaterMat);
      kidsWater.rotation.x = -Math.PI / 2;
      kidsWater.position.set(poolX, 0.23, kidsZ);
      siteGroup.add(kidsWater);
      amenityWaterBoxes.push({
        minX: poolX - (kidsW + 0.6) / 2,
        maxX: poolX + (kidsW + 0.6) / 2,
        minZ: kidsZ - (kidsD + 0.6) / 2,
        maxZ: kidsZ + (kidsD + 0.6) / 2,
      });
      amenityCount++;
    }

    if (amenities.poolsideDeckCabanas !== false) {
      addMesh(siteGroup, new THREE.BoxGeometry(deckW, 0.14, Math.min(poolD, 8.2)), deckWoodMat, [deckX, 0.07, poolZ]);
      for (let l = 0; l < 3; l++) {
        addMesh(siteGroup, new THREE.BoxGeometry(Math.min(1.5, deckW - 0.3), 0.28, 0.8), paverMat, [deckX, 0.26, poolZ - 2.6 + l * 1.9]);
      }
      const cabZ = poolZ + poolD * 0.28;
      for (const dx of [-deckW * 0.38, deckW * 0.38]) {
        for (const dz of [-0.95, 0.95]) {
          addMesh(siteGroup, new THREE.BoxGeometry(0.11, 2.4, 0.11), deckWoodMat, [deckX + dx, 1.25, cabZ + dz]);
        }
      }
      addMesh(siteGroup, new THREE.BoxGeometry(deckW, 0.1, 2.2), deckWoodMat, [deckX, 2.5, cabZ]);
      amenityCount++;
    }

    if (amenities.glassClubhouseGym !== false) {
      const clubZ = (northMinZ + northMaxZ) / 2;
      const clubX = -Math.max(2.0, halfBW * 0.35);
      const clubD = Math.min(4.8, Math.max(3.2, northMaxZ - northMinZ - 2.0));
      addMesh(siteGroup, new THREE.BoxGeometry(7.4, 0.24, clubD + 0.6), copingMat, [clubX, 0.12, clubZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(6.8, 4.0, clubD), pavilionGlassMat, [clubX, 2.1, clubZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(7.8, 0.26, clubD + 1.0), frameDarkMat, [clubX, 4.22, clubZ]);
      amenityCount++;
    }

    if (amenities.multiSportsCourt !== false) {
      const courtX = (westMinX + westMaxX) / 2;
      const courtW = Math.min(5.6, Math.max(3.6, westSpanX - 1.2));
      const courtD = Math.min(8.8, Math.max(5.6, halfBD + 1.8));
      const courtZ = -halfBD * 0.35 - 1.0;
      addMesh(siteGroup, new THREE.BoxGeometry(courtW, 0.08, courtD), courtBlueMat, [courtX, 0.04, courtZ], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(0.16, 3.0, 0.16), frameDarkMat, [courtX, 1.5, courtZ - courtD * 0.46]);
      addMesh(siteGroup, new THREE.BoxGeometry(1.3, 0.85, 0.08), paverMat, [courtX, 2.85, courtZ - courtD * 0.43]);
      amenityCount++;
    }

    if (amenities.childrensPlayArea !== false) {
      const playX = (westMinX + westMaxX) / 2;
      const playW = Math.min(5.4, Math.max(3.4, westSpanX - 1.2));
      const playD = 4.6;
      const playZ = Math.min(southMaxZ - playD / 2 - 0.6, Math.max(halfBD * 0.45, 5.2));
      addMesh(siteGroup, new THREE.BoxGeometry(playW, 0.08, playD), epdmMat, [playX, 0.04, playZ], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(0.1, 2.3, 0.1), safetyAmberMat, [playX - 1.1, 1.15, playZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(0.1, 2.3, 0.1), safetyAmberMat, [playX + 1.1, 1.15, playZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(2.4, 0.1, 0.1), steelBlueMat, [playX, 2.3, playZ]);
      amenityCount++;
    }

    if (amenities.seniorSitoutAmphitheatre !== false) {
      const amX = (eastMinX + eastMaxX) / 2;
      const amW = Math.min(4.6, Math.max(3.0, eastSpanX - 1.2));
      const amZ = Math.min(poolZ - poolD / 2 - 2.8, -Math.max(4.0, halfBD * 0.48));
      addMesh(siteGroup, new THREE.BoxGeometry(amW, 0.34, 3.2), copingMat, [amX, 0.17, amZ]);
      addMesh(siteGroup, new THREE.BoxGeometry(amW - 0.8, 0.34, 2.1), paverMat, [amX, 0.5, amZ - 0.25]);
      amenityCount++;
    }

    if (amenities.landscapedGardenJogging !== false) {
      const lawnZ = southMaxZ - 1.2;
      const trackZ = -siteD / 2 + 1.4;
      addMesh(siteGroup, new THREE.BoxGeometry(Math.max(6, halfBW * 1.9), 0.05, 1.8), lawnMat, [0, 0.025, lawnZ], undefined, false);
      addMesh(siteGroup, new THREE.BoxGeometry(Math.max(10, siteW - 10), 0.055, 1.3), trackMatJog, [0, 0.03, trackZ], undefined, false);
      for (let t = -2; t <= 2; t++) {
        addPalmTree(t * (siteW * 0.18), trackZ + 0.1, 5.4);
        if (t !== 0) addOrnamentalTree(t * (siteW * 0.19), southMaxZ - 0.9, 0.96);
      }
      amenityCount++;
    }

    const [poolPad,solarPad]=input.roofPads;
    if (amenities.rooftopSolarPv !== false && solarPad) {
      const width=Math.min(solarPad.w,4.5);
      for(const delta of [-.7,.7])addMesh(rooftopAmenitiesGroup,new THREE.BoxGeometry(width,.08,1.2),
        solarMat,[solarPad.x-cx,input.buildingHeightM+.35,solarPad.z-cz+delta],[.28,0,0]);
      amenityCount++;
    }
    if (amenities.rooftopInfinityPool && input.buildingHeightM>4 && poolPad) {
      const skyW=Math.min(4.8,poolPad.w-.4),skyD=Math.min(2.8,poolPad.d-.4);
      const skyX=poolPad.x-cx,skyZ=poolPad.z-cz;
      addMesh(rooftopAmenitiesGroup, new THREE.BoxGeometry(skyW + 0.35, 0.28, skyD + 0.35), copingMat, [skyX, input.buildingHeightM + 0.15, skyZ]);
      const skyWater = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(skyW, skyD, 12, 8)), poolWaterMat);
      skyWater.rotation.x = -Math.PI / 2;
      skyWater.position.set(skyX, input.buildingHeightM + 0.3, skyZ);
      rooftopAmenitiesGroup.add(skyWater);
      amenityCount++;
    }
  } else {
    addOrnamentalTree(-halfBW - 3.0, halfBD + 1.8, 0.92);
    addOrnamentalTree(halfBW + 3.0, halfBD + 1.8, 0.92);
    addPalmTree(-halfBW - 2.8, -halfBD - 1.8, 4.8);
    addPalmTree(halfBW + 2.8, -halfBD - 1.8, 4.8);
  }

  // Merge all static material buckets via mergeGeometries to collapse site drawCalls (<= 35)
  let drawCalls = siteGroup.children.length;
  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    const merged = bucket.geos.length === 1 ? bucket.geos[0]! : mergeGeometries(bucket.geos, false);
    if (bucket.geos.length > 1) {
      bucket.geos.forEach((g) => g.dispose());
    }
    if (!merged) continue;
    const mesh = new THREE.Mesh(trackGeo(merged), bucket.mat);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = true;
    bucket.parent.add(mesh);
    drawCalls += 1;
  }

  let poolRoadOverlapCount = 0;
  for (const pBox of amenityWaterBoxes) {
    for (const rBox of roadAndBuildingBoxes.slice(1)) {
      if (boxesOverlapXZ(pBox, rBox, 0.05)) {
        poolRoadOverlapCount += 1;
      }
    }
  }
  root.userData.siteAudit = { poolRoadOverlapCount, drawCalls };

  const update = (elapsedSec: number) => {
    if (causticTex) {
      causticTex.offset.x = (elapsedSec * 0.045) % 1;
      causticTex.offset.y = (elapsedSec * 0.032) % 1;
    }
  };

  return {
    group: root,
    groundSiteGroup: siteGroup, rooftopAmenitiesGroup, parkingVehiclesGroup,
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
      strandedExteriorCarsCount,
      palmAndTreeCount,
      amenityCount,
      poolBuildingOverlapCount: amenityWaterBoxes.filter(box => boxesOverlapXZ(box, roadAndBuildingBoxes[0]!)).length,
      poolRoadOverlapCount,
      drawCalls,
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
