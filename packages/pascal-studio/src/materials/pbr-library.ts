import * as THREE from 'three';

export type InteriorThemeId =
  | 'warm_minimalist'
  | 'italian_marble_luxury'
  | 'japandi_oak'
  | 'modern_dark_accent';

export type FloorMaterialId =
  | 'italian_marble'
  | 'herringbone_oak'
  | 'walnut_plank'
  | 'warm_travertine'
  | 'slate_ceramic'
  | 'terrazzo_lobby'
  | 'teak_deck';

export type WallMaterialId =
  | 'warm_plaster'
  | 'linen_greige'
  | 'sage_accent'
  | 'terracotta_warm'
  | 'fluted_oak'
  | 'charcoal_modern';

export type DoorFinishId =
  | 'teak'
  | 'walnut'
  | 'natural_oak'
  | 'matte_white'
  | 'charcoal_matte';

export type DoorStyleId =
  | 'flush_timber'
  | 'paneled_classic'
  | 'french_double_glass'
  | 'sliding_glass_patio'
  | 'arch_framed';

export type DoorHardwareId = 'brushed_brass' | 'matte_black' | 'satin_chrome';

export type WindowFrameFinishId =
  | 'anodized_black'
  | 'champagne_bronze'
  | 'white_upvc'
  | 'warm_timber';

export type WindowGlassTintId = 'clear' | 'solar_grey' | 'blue_green';

export type FurnitureFinishId =
  | 'warm_linen'
  | 'cognac_leather'
  | 'charcoal_boucle'
  | 'sage_velvet'
  | 'natural_oak'
  | 'walnut_espresso';

export interface InteriorThemeDefinition {
  id: InteriorThemeId;
  name: string;
  description: string;
  palette: [string, string, string, string];
  livingFloor: FloorMaterialId;
  diningFloor: FloorMaterialId;
  bedroomFloor: FloorMaterialId;
  bathFloor: FloorMaterialId;
  kitchenFloor: FloorMaterialId;
  lobbyFloor: FloorMaterialId;
  balconyFloor: FloorMaterialId;
  livingWall: WallMaterialId;
  bedroomWall: WallMaterialId;
  bathWall: WallMaterialId;
  doorFinish: DoorFinishId;
  doorHardware: DoorHardwareId;
  windowFrameFinish: WindowFrameFinishId;
  windowGlassTint: WindowGlassTintId;
  furnitureFinish: FurnitureFinishId;
}

export const INTERIOR_THEMES: Record<InteriorThemeId, InteriorThemeDefinition> = {
  warm_minimalist: {
    id: 'warm_minimalist',
    name: 'Warm Minimalist',
    description: 'Sunlit travertine, European oak floors, plaster walls & brushed brass.',
    palette: ['#E8DFD3', '#C9A97E', '#EFEAE2', '#C9A35E'],
    livingFloor: 'warm_travertine',
    diningFloor: 'italian_marble',
    bedroomFloor: 'herringbone_oak',
    bathFloor: 'slate_ceramic',
    kitchenFloor: 'slate_ceramic',
    lobbyFloor: 'terrazzo_lobby',
    balconyFloor: 'teak_deck',
    livingWall: 'warm_plaster',
    bedroomWall: 'linen_greige',
    bathWall: 'warm_plaster',
    doorFinish: 'natural_oak',
    doorHardware: 'brushed_brass',
    windowFrameFinish: 'anodized_black',
    windowGlassTint: 'clear',
    furnitureFinish: 'warm_linen',
  },
  italian_marble_luxury: {
    id: 'italian_marble_luxury',
    name: 'Italian Marble Luxury',
    description: 'Calacatta marble salons, espresso walnut bedrooms & champagne bronze glazing.',
    palette: ['#F3EFE8', '#523523', '#8E795E', '#D5B574'],
    livingFloor: 'italian_marble',
    diningFloor: 'warm_travertine',
    bedroomFloor: 'walnut_plank',
    bathFloor: 'italian_marble',
    kitchenFloor: 'slate_ceramic',
    lobbyFloor: 'terrazzo_lobby',
    balconyFloor: 'teak_deck',
    livingWall: 'linen_greige',
    bedroomWall: 'warm_plaster',
    bathWall: 'linen_greige',
    doorFinish: 'walnut',
    doorHardware: 'brushed_brass',
    windowFrameFinish: 'champagne_bronze',
    windowGlassTint: 'solar_grey',
    furnitureFinish: 'cognac_leather',
  },
  japandi_oak: {
    id: 'japandi_oak',
    name: 'Japandi Oak',
    description: 'Fluted oak accent walls, herringbone timber, warm linen & matte black.',
    palette: ['#C7A174', '#B79367', '#EFEAE2', '#1E2228'],
    livingFloor: 'herringbone_oak',
    diningFloor: 'italian_marble',
    bedroomFloor: 'herringbone_oak',
    bathFloor: 'warm_travertine',
    kitchenFloor: 'slate_ceramic',
    lobbyFloor: 'herringbone_oak',
    balconyFloor: 'teak_deck',
    livingWall: 'fluted_oak',
    bedroomWall: 'warm_plaster',
    bathWall: 'warm_plaster',
    doorFinish: 'natural_oak',
    doorHardware: 'matte_black',
    windowFrameFinish: 'warm_timber',
    windowGlassTint: 'clear',
    furnitureFinish: 'warm_linen',
  },
  modern_dark_accent: {
    id: 'modern_dark_accent',
    name: 'Modern Dark Accent',
    description: 'Speckled terrazzo, charcoal feature walls, smoked glass & black steel.',
    palette: ['#343A42', '#D8D2C8', '#2B3037', '#697A88'],
    livingFloor: 'terrazzo_lobby',
    diningFloor: 'warm_travertine',
    bedroomFloor: 'walnut_plank',
    bathFloor: 'slate_ceramic',
    kitchenFloor: 'slate_ceramic',
    lobbyFloor: 'terrazzo_lobby',
    balconyFloor: 'teak_deck',
    livingWall: 'charcoal_modern',
    bedroomWall: 'linen_greige',
    bathWall: 'slate_ceramic' as WallMaterialId,
    doorFinish: 'charcoal_matte',
    doorHardware: 'matte_black',
    windowFrameFinish: 'anodized_black',
    windowGlassTint: 'solar_grey',
    furnitureFinish: 'charcoal_boucle',
  },
};

function noise2D(x: number, y: number, period: number, seed: number): number {
  const hash = (ix: number, iy: number) => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    const h = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const gx = x * period;
  const gy = y * period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  return (
    (hash(x0, y0) * (1 - u) + hash(x0 + 1, y0) * u) * (1 - v) +
    (hash(x0, y0 + 1) * (1 - u) + hash(x0 + 1, y0 + 1) * u) * v
  );
}

function fbm(u: number, v: number, octaves: number, basePeriod: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2D(u, v, period, seed + i * 17);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function buildNormalFromHeight(heightMap: Float32Array, size: number, strength: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heightMap[wy * size + wx] ?? 0.5;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvasTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function buildRoughnessFromArray(roughData: Float32Array, size: number, repeatX: number, repeatY: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(12, Math.min(250, Math.round((roughData[i] ?? 0.5) * 255)));
    const idx = i * 4;
    img.data[idx] = v;
    img.data[idx + 1] = v;
    img.data[idx + 2] = v;
    img.data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return makeCanvasTexture(canvas, repeatX, repeatY, false);
}

const floorMatCache = new Map<string, THREE.MeshStandardMaterial>();
const wallMatCache = new Map<string, THREE.MeshStandardMaterial>();
const doorMatCache = new Map<string, THREE.MeshStandardMaterial>();
const hardwareMatCache = new Map<string, THREE.MeshStandardMaterial>();
const frameMatCache = new Map<string, THREE.MeshStandardMaterial>();
const glassMatCache = new Map<string, THREE.MeshPhysicalMaterial>();
const furnitureMatCache = new Map<string, THREE.MeshStandardMaterial>();

export function getFloorPBRMaterial(idRaw: string): THREE.MeshStandardMaterial {
  const id = (idRaw || 'warm_travertine') as FloorMaterialId;
  const cached = floorMatCache.get(id);
  if (cached) return cached;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const height = new Float32Array(size * size);
  const rough = new Float32Array(size * size);

  let repeat = 0.48;
  let baseRoughness = 0.45;
  let normalStrength = 1.4;
  let envMapIntensity = 0.55;

  if (id === 'italian_marble') {
    repeat = 0.35;
    baseRoughness = 0.2;
    normalStrength = 0.8;
    envMapIntensity = 0.78;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const warp = fbm(u * 1.4, v * 1.4, 3, 4, 21);
        const veinRaw = Math.abs(Math.sin((u * 2.2 + v * 1.6 + warp * 2.1) * Math.PI));
        const veinMask = Math.pow(1 - Math.min(1, veinRaw * 1.6), 4);
        const fineVein = Math.pow(1 - Math.min(1, Math.abs(Math.cos((u * 3.5 - v * 2.1 + warp * 1.4) * Math.PI)) * 2.2), 5);
        const vein = Math.min(1, veinMask * 0.85 + fineVein * 0.45);
        const cloud = fbm(u, v, 2, 6, 33) * 10;

        // Subtle 2x2 slab joints
        const gx = x % (size / 2);
        const gy = y % (size / 2);
        const seam = gx < 2 || gy < 2 ? 1 : 0;

        const r = seam ? 196 : Math.round(244 - vein * 42 + cloud * 0.4);
        const g = seam ? 190 : Math.round(239 - vein * 46 + cloud * 0.35);
        const b = seam ? 182 : Math.round(232 - vein * 48 + cloud * 0.3);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = Math.min(255, r);
        img.data[idx + 1] = Math.min(255, g);
        img.data[idx + 2] = Math.min(255, b);
        img.data[idx + 3] = 255;
        height[i] = seam ? 0.25 : 0.75 - vein * 0.1;
        rough[i] = seam ? 0.65 : 0.16 + vein * 0.14;
      }
    }
  } else if (id === 'herringbone_oak') {
    repeat = 0.5;
    baseRoughness = 0.44;
    normalStrength = 1.9;
    envMapIntensity = 0.52;
    const plankW = size / 8;
    const plankL = plankW * 3;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Chevron / herringbone lattice
        const cx = x / plankW;
        const cy = y / plankW;
        const band = Math.floor(cx + cy);
        const isA = band % 2 === 0;
        const localU = isA ? x / plankL : y / plankL;
        const localV = isA ? (y - x) / plankW : (x - y) / plankW;
        const tileId = Math.floor(localU) * 31 + Math.floor(localV) * 17;
        const fracU = localU - Math.floor(localU);
        const fracV = localV - Math.floor(localV);
        const seam = fracU < 0.025 || fracU > 0.975 || fracV < 0.04 || fracV > 0.96;

        const toneVar = ((Math.sin(tileId * 12.9898) * 43758.5453) % 1) * 18;
        const grain = Math.sin((localV * 14 + fbm(x / size, y / size, 2, 8, 55) * 3.5) * Math.PI) * 0.5 + 0.5;
        const r = seam ? 116 : Math.round(188 + toneVar + grain * 18);
        const g = seam ? 86 : Math.round(145 + toneVar * 0.8 + grain * 15);
        const b = seam ? 60 : Math.round(98 + toneVar * 0.6 + grain * 11);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = Math.max(0, Math.min(255, r));
        img.data[idx + 1] = Math.max(0, Math.min(255, g));
        img.data[idx + 2] = Math.max(0, Math.min(255, b));
        img.data[idx + 3] = 255;
        height[i] = seam ? 0.15 : 0.65 + grain * 0.18;
        rough[i] = seam ? 0.78 : 0.36 + (1 - grain) * 0.16;
      }
    }
  } else if (id === 'walnut_plank') {
    repeat = 0.5;
    baseRoughness = 0.4;
    normalStrength = 1.8;
    envMapIntensity = 0.58;
    const rows = 6;
    const rowH = size / rows;
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y / rowH);
      const yInRow = y % rowH;
      const offset = (row % 2) * (size * 0.5) + ((row * 97) % 180);
      for (let x = 0; x < size; x++) {
        const px = (x + offset) % size;
        const seam = yInRow < 2 || px < 2;
        const plankSeed = row * 13 + Math.floor(px / (size * 0.5));
        const tone = Math.sin(plankSeed * 7.3) * 10;
        const grain = fbm(x / size, (y / size) * 6, 3, 8, 71);
        const r = seam ? 48 : Math.round(98 + tone + grain * 24);
        const g = seam ? 33 : Math.round(64 + tone * 0.7 + grain * 16);
        const b = seam ? 24 : Math.round(44 + tone * 0.5 + grain * 12);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = Math.max(0, Math.min(255, r));
        img.data[idx + 1] = Math.max(0, Math.min(255, g));
        img.data[idx + 2] = Math.max(0, Math.min(255, b));
        img.data[idx + 3] = 255;
        height[i] = seam ? 0.18 : 0.62 + grain * 0.22;
        rough[i] = seam ? 0.75 : 0.32 + (1 - grain) * 0.18;
      }
    }
  } else if (id === 'slate_ceramic') {
    repeat = 0.62;
    baseRoughness = 0.52;
    normalStrength = 1.6;
    envMapIntensity = 0.42;
    const cell = size / 4;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const seam = (x % cell) < 3 || (y % cell) < 3;
        const tileHash = Math.floor(x / cell) * 19 + Math.floor(y / cell) * 29;
        const tone = Math.sin(tileHash * 3.1) * 7;
        const tex = fbm(x / size, y / size, 3, 12, 91);
        const val = seam ? 44 : Math.round(68 + tone + tex * 18);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = val;
        img.data[idx + 1] = val + 3;
        img.data[idx + 2] = val + 7;
        img.data[idx + 3] = 255;
        height[i] = seam ? 0.2 : 0.68 + tex * 0.14;
        rough[i] = seam ? 0.85 : 0.45 + tex * 0.15;
      }
    }
  } else if (id === 'terrazzo_lobby') {
    repeat = 0.55;
    baseRoughness = 0.3;
    normalStrength = 0.9;
    envMapIntensity = 0.65;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const baseN = fbm(u, v, 2, 8, 107);
        const chip1 = noise2D(u, v, 24, 111);
        const chip2 = noise2D(u, v, 36, 131);
        let r = 224 + baseN * 12;
        let g = 219 + baseN * 12;
        let b = 210 + baseN * 10;
        if (chip1 > 0.84) {
          r = 152; g = 144; b = 136;
        } else if (chip2 > 0.87) {
          r = 196; g = 165; b = 138;
        } else if (chip1 < 0.08) {
          r = 98; g = 104; b = 110;
        }
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = Math.round(r);
        img.data[idx + 1] = Math.round(g);
        img.data[idx + 2] = Math.round(b);
        img.data[idx + 3] = 255;
        height[i] = 0.72 + (chip1 > 0.84 ? 0.08 : 0);
        rough[i] = chip1 > 0.84 ? 0.22 : 0.34;
      }
    }
  } else if (id === 'teak_deck') {
    repeat = 0.65;
    baseRoughness = 0.56;
    normalStrength = 2.1;
    envMapIntensity = 0.35;
    const slatH = size / 8;
    for (let y = 0; y < size; y++) {
      const slatIdx = Math.floor(y / slatH);
      const yMod = y % slatH;
      const gap = yMod < 4;
      const tone = Math.sin(slatIdx * 4.7) * 9;
      for (let x = 0; x < size; x++) {
        const grain = fbm(x / size, (y / size) * 4, 2, 10, 151);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = gap ? 54 : Math.round(156 + tone + grain * 22);
        img.data[idx + 1] = gap ? 40 : Math.round(108 + tone * 0.7 + grain * 18);
        img.data[idx + 2] = gap ? 28 : Math.round(70 + tone * 0.5 + grain * 14);
        img.data[idx + 3] = 255;
        height[i] = gap ? 0.1 : 0.7 + grain * 0.16;
        rough[i] = gap ? 0.9 : 0.5 + (1 - grain) * 0.16;
      }
    }
  } else {
    // warm_travertine (default)
    repeat = 0.45;
    baseRoughness = 0.46;
    normalStrength = 1.2;
    envMapIntensity = 0.48;
    const cell = size / 3;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const seam = (x % Math.floor(cell)) < 2 || (y % Math.floor(cell)) < 2;
        const streak = fbm(u * 0.8, v * 3.5, 3, 6, 41);
        const r = seam ? 168 : Math.round(220 + streak * 20);
        const g = seam ? 158 : Math.round(208 + streak * 20);
        const b = seam ? 142 : Math.round(188 + streak * 18);
        const i = y * size + x;
        const idx = i * 4;
        img.data[idx] = r;
        img.data[idx + 1] = g;
        img.data[idx + 2] = b;
        img.data[idx + 3] = 255;
        height[i] = seam ? 0.25 : 0.7 + streak * 0.15;
        rough[i] = seam ? 0.78 : 0.4 + streak * 0.16;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  const map = makeCanvasTexture(canvas, repeat, repeat, true);
  const normalMap = buildNormalFromHeight(height, size, normalStrength);
  normalMap.repeat.set(repeat, repeat);
  const roughnessMap = buildRoughnessFromArray(rough, size, repeat, repeat);

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap,
    roughness: baseRoughness,
    metalness: 0.04,
    envMapIntensity,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  floorMatCache.set(id, mat);
  return mat;
}

const WALL_PALETTES: Record<string, { rgb: [number, number, number]; roughness: number; fluted?: boolean }> = {
  warm_plaster: { rgb: [239, 234, 226], roughness: 0.86 },
  linen_greige: { rgb: [221, 213, 201], roughness: 0.88 },
  sage_accent: { rgb: [143, 160, 142], roughness: 0.84 },
  terracotta_warm: { rgb: [183, 110, 84], roughness: 0.85 },
  fluted_oak: { rgb: [184, 142, 98], roughness: 0.52, fluted: true },
  charcoal_modern: { rgb: [54, 60, 68], roughness: 0.82 },
  slate_ceramic: { rgb: [72, 78, 86], roughness: 0.6 },
};

export function getWallPBRMaterial(idRaw: string): THREE.MeshStandardMaterial {
  const id = idRaw || 'warm_plaster';
  const cached = wallMatCache.get(id);
  if (cached) return cached;

  const spec = (WALL_PALETTES[id] ?? WALL_PALETTES.warm_plaster)!;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const i = y * size + x;
      const idx = i * 4;
      if (spec.fluted) {
        const flutePhase = (x % 16) / 16;
        const ridge = Math.sin(flutePhase * Math.PI);
        const woodGrain = fbm(u * 2, v * 0.5, 2, 12, 81) * 16;
        img.data[idx] = Math.round(spec.rgb[0] * (0.62 + 0.38 * ridge) + woodGrain * 0.5);
        img.data[idx + 1] = Math.round(spec.rgb[1] * (0.62 + 0.38 * ridge) + woodGrain * 0.4);
        img.data[idx + 2] = Math.round(spec.rgb[2] * (0.62 + 0.38 * ridge) + woodGrain * 0.25);
        img.data[idx + 3] = 255;
        height[i] = 0.25 + ridge * 0.7;
      } else {
        const trowel = fbm(u, v, 3, 8, 29) * 14 - 7;
        img.data[idx] = Math.max(0, Math.min(255, Math.round(spec.rgb[0] + trowel)));
        img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(spec.rgb[1] + trowel)));
        img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(spec.rgb[2] + trowel)));
        img.data[idx + 3] = 255;
        height[i] = 0.5 + trowel * 0.015;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = makeCanvasTexture(canvas, 0.5, 0.5, true);
  const normalMap = buildNormalFromHeight(height, size, spec.fluted ? 2.4 : 0.7);
  normalMap.repeat.set(0.5, 0.5);

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(spec.fluted ? 0.85 : 0.25, spec.fluted ? 0.85 : 0.25),
    roughness: spec.roughness,
    metalness: 0.03,
    envMapIntensity: spec.fluted ? 0.45 : 0.25,
  });
  wallMatCache.set(id, mat);
  return mat;
}

const DOOR_FINISH_SPECS: Record<string, { rgb: [number, number, number]; roughness: number; woodGrain: boolean; metalness?: number }> = {
  teak: { rgb: [143, 91, 52], roughness: 0.44, woodGrain: true },
  natural_teak: { rgb: [143, 91, 52], roughness: 0.44, woodGrain: true },
  walnut: { rgb: [79, 50, 34], roughness: 0.4, woodGrain: true },
  dark_walnut: { rgb: [79, 50, 34], roughness: 0.4, woodGrain: true },
  natural_oak: { rgb: [199, 162, 117], roughness: 0.48, woodGrain: true },
  european_oak: { rgb: [199, 162, 117], roughness: 0.48, woodGrain: true },
  honey_ash: { rgb: [216, 185, 139], roughness: 0.48, woodGrain: true },
  matte_white: { rgb: [243, 242, 238], roughness: 0.42, woodGrain: false },
  warm_greige: { rgb: [190, 182, 168], roughness: 0.50, woodGrain: false },
  sage_green: { rgb: [125, 146, 125], roughness: 0.50, woodGrain: false },
  navy_blue: { rgb: [40, 59, 82], roughness: 0.46, woodGrain: false },
  charcoal_matte: { rgb: [42, 47, 54], roughness: 0.45, woodGrain: false },
  brushed_black_steel: { rgb: [27, 31, 36], roughness: 0.34, woodGrain: false, metalness: 0.72 },
};

export function getDoorPBRMaterial(finishRaw?: string, styleRaw?: string, colorHex?: string): THREE.MeshStandardMaterial {
  const finish = finishRaw || 'natural_teak';
  const style = styleRaw || 'flush_modern';
  const key = `${finish}::${style}::${colorHex || ''}`;
  const cached = doorMatCache.get(key);
  if (cached) return cached;

  const baseSpec = (DOOR_FINISH_SPECS[finish] ?? DOOR_FINISH_SPECS.natural_teak)!;
  let customRgb: [number, number, number] | null = null;
  if (colorHex && /^#[0-9a-f]{6}$/i.test(colorHex)) {
    const c = new THREE.Color(colorHex);
    customRgb = [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)];
  }
  const spec = customRgb ? { ...baseSpec, rgb: customRgb } : baseSpec;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const i = y * size + x;
      const idx = i * 4;
      const grain = spec.woodGrain ? fbm(u * 4, v * 0.6, 3, 8, 17) * 24 - 12 : (fbm(u, v, 2, 6, 17) * 4 - 2);

      // Raised shaker/classic panel bevels for paneled_classic
      let panelBoost = 0;
      let bevel = 0.5;
      if (style === 'paneled_classic') {
        const inLeftRight = u > 0.18 && u < 0.82;
        const inUpper = v > 0.14 && v < 0.44;
        const inLower = v > 0.54 && v < 0.84;
        if (inLeftRight && (inUpper || inLower)) {
          const edge = Math.min(
            Math.abs(u - 0.18),
            Math.abs(u - 0.82),
            inUpper ? Math.min(Math.abs(v - 0.14), Math.abs(v - 0.44)) : Math.min(Math.abs(v - 0.54), Math.abs(v - 0.84)),
          );
          if (edge < 0.035) {
            panelBoost = -18;
            bevel = 0.25;
          } else {
            panelBoost = 8;
            bevel = 0.8;
          }
        }
      }

      img.data[idx] = Math.max(0, Math.min(255, Math.round(spec.rgb[0] + grain + panelBoost)));
      img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(spec.rgb[1] + grain * 0.85 + panelBoost)));
      img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(spec.rgb[2] + grain * 0.7 + panelBoost)));
      img.data[idx + 3] = 255;
      height[i] = bevel + grain * 0.01;
    }
  }
  ctx.putImageData(img, 0, 0);
  const map = makeCanvasTexture(canvas, 1, 1, true);
  const normalMap = buildNormalFromHeight(height, size, 1.5);

  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: spec.roughness,
    metalness: spec.metalness ?? 0.06,
    envMapIntensity: 0.55,
  });
  doorMatCache.set(key, mat);
  return mat;
}

const HARDWARE_SPECS: Record<string, { hex: string; roughness: number; metalness: number }> = {
  brushed_brass: { hex: '#C9A35E', roughness: 0.24, metalness: 0.92 },
  matte_black: { hex: '#1E2228', roughness: 0.42, metalness: 0.75 },
  satin_chrome: { hex: '#CBD2D9', roughness: 0.2, metalness: 0.94 },
  antique_bronze: { hex: '#6F523B', roughness: 0.32, metalness: 0.85 },
};

export function getDoorHardwareMaterial(hardwareRaw?: string): THREE.MeshStandardMaterial {
  const hw = hardwareRaw || 'brushed_brass';
  const cached = hardwareMatCache.get(hw);
  if (cached) return cached;
  const spec = (HARDWARE_SPECS[hw] ?? HARDWARE_SPECS.brushed_brass)!;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(spec.hex),
    roughness: spec.roughness,
    metalness: spec.metalness,
    envMapIntensity: 1.0,
  });
  hardwareMatCache.set(hw, mat);
  return mat;
}

const WINDOW_FRAME_SPECS: Record<string, { hex: string; metalness: number; roughness: number }> = {
  anodized_black: { hex: '#1F242B', metalness: 0.78, roughness: 0.3 },
  champagne_bronze: { hex: '#8E795E', metalness: 0.82, roughness: 0.28 },
  white_upvc: { hex: '#F3F4F6', metalness: 0.06, roughness: 0.35 },
  warm_timber: { hex: '#9A6A40', metalness: 0.05, roughness: 0.48 },
  natural_teak: { hex: '#8F5B34', metalness: 0.05, roughness: 0.48 },
  dark_walnut: { hex: '#4F3222', metalness: 0.05, roughness: 0.44 },
  silver_aluminum: { hex: '#C6CDD4', metalness: 0.85, roughness: 0.26 },
};

export function getWindowFrameMaterial(finishRaw?: string, colorHex?: string): THREE.MeshStandardMaterial {
  const f = finishRaw || 'anodized_black';
  const key = `${f}::${colorHex || ''}`;
  const cached = frameMatCache.get(key);
  if (cached) return cached;
  const spec = (WINDOW_FRAME_SPECS[f] ?? WINDOW_FRAME_SPECS.anodized_black)!;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex && /^#[0-9a-f]{6}$/i.test(colorHex) ? colorHex : spec.hex),
    metalness: spec.metalness,
    roughness: spec.roughness,
    envMapIntensity: 0.85,
  });
  frameMatCache.set(key, mat);
  return mat;
}

const GLASS_TINT_SPECS: Record<string, { hex: string; opacity: number; roughness?: number }> = {
  clear: { hex: '#DCECF7', opacity: 0.28 },
  solar_grey: { hex: '#5D6C79', opacity: 0.44 },
  blue_green: { hex: '#6BA1A8', opacity: 0.38 },
  frosted_privacy: { hex: '#E5EBF0', opacity: 0.72, roughness: 0.45 },
};

export function getWindowGlassMaterial(tintRaw?: string): THREE.MeshPhysicalMaterial {
  const t = tintRaw || 'clear';
  const cached = glassMatCache.get(t);
  if (cached) return cached;
  const spec = (GLASS_TINT_SPECS[t] ?? GLASS_TINT_SPECS.clear)!;
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(spec.hex),
    transparent: true,
    opacity: spec.opacity,
    roughness: spec.roughness ?? 0.06,
    metalness: 0.1,
    reflectivity: 0.92,
    ior: 1.52,
    envMapIntensity: 1.45,
    depthWrite: false,
  });
  glassMatCache.set(t, mat);
  return mat;
}

const FURNITURE_FINISH_SPECS: Record<string, { hex: string; roughness: number; metalness: number }> = {
  warm_linen: { hex: '#DDD4C6', roughness: 0.82, metalness: 0.02 },
  boucle_cream: { hex: '#F1ECE2', roughness: 0.88, metalness: 0.02 },
  cognac_leather: { hex: '#9B5B34', roughness: 0.42, metalness: 0.05 },
  charcoal_boucle: { hex: '#3B4048', roughness: 0.85, metalness: 0.02 },
  sage_velvet: { hex: '#6E8272', roughness: 0.76, metalness: 0.04 },
  terracotta_suede: { hex: '#B4684D', roughness: 0.74, metalness: 0.03 },
  navy_velvet: { hex: '#283A54', roughness: 0.72, metalness: 0.04 },
  natural_oak: { hex: '#C29B6C', roughness: 0.46, metalness: 0.04 },
  walnut_espresso: { hex: '#4A3122', roughness: 0.40, metalness: 0.06 },
  carrara_marble: { hex: '#EAE6DF', roughness: 0.24, metalness: 0.06 },
  travertine_stone: { hex: '#D8CEBC', roughness: 0.54, metalness: 0.03 },
  brushed_brass: { hex: '#C8A35A', roughness: 0.28, metalness: 0.85 },
};

export function getFurniturePBRMaterial(finishRaw?: string, colorHex?: string): THREE.MeshStandardMaterial {
  const f = finishRaw || 'warm_linen';
  const key = `${f}::${colorHex || ''}`;
  const cached = furnitureMatCache.get(key);
  if (cached) return cached;
  const spec = (FURNITURE_FINISH_SPECS[f] ?? FURNITURE_FINISH_SPECS.warm_linen)!;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex && /^#[0-9a-f]{6}$/i.test(colorHex) ? colorHex : spec.hex),
    roughness: spec.roughness,
    metalness: spec.metalness,
    envMapIntensity: 0.5,
  });
  furnitureMatCache.set(key, mat);
  return mat;
}

export function resolveRoomFloorMaterial(
  roomType: string | undefined,
  explicitFloor: string | undefined,
  themeId: string | undefined,
): FloorMaterialId {
  if (explicitFloor) return explicitFloor as FloorMaterialId;
  const theme = INTERIOR_THEMES[(themeId as InteriorThemeId) || 'warm_minimalist'] ?? INTERIOR_THEMES.warm_minimalist;
  const t = String(roomType || '').toLowerCase();
  if (t.includes('balcony') || t.includes('terrace') || t.includes('sitout') || t.includes('deck')) {
    return theme.balconyFloor;
  }
  if (t.includes('bath') || t.includes('toilet') || t.includes('wc') || t.includes('utility') || t.includes('wash')) {
    return theme.bathFloor;
  }
  if (t.includes('kitchen') || t.includes('pantry')) {
    return theme.kitchenFloor;
  }
  if (t.includes('dining')) {
    return theme.diningFloor;
  }
  if (t.includes('bed') || t.includes('master') || t.includes('study')) {
    return theme.bedroomFloor;
  }
  if (t.includes('lobby') || t.includes('foyer') || t.includes('corridor') || t.includes('stair') || t.includes('stilt') || t.includes('parking')) {
    return theme.lobbyFloor;
  }
  return theme.livingFloor;
}

export function resolveRoomWallMaterial(
  roomType: string | undefined,
  explicitWall: string | undefined,
  themeId: string | undefined,
): WallMaterialId {
  if (explicitWall) return explicitWall as WallMaterialId;
  const theme = INTERIOR_THEMES[(themeId as InteriorThemeId) || 'warm_minimalist'] ?? INTERIOR_THEMES.warm_minimalist;
  const t = String(roomType || '').toLowerCase();
  if (t.includes('bath') || t.includes('toilet') || t.includes('wc')) {
    return theme.bathWall;
  }
  if (t.includes('bed') || t.includes('master')) {
    return theme.bedroomWall;
  }
  return theme.livingWall;
}
