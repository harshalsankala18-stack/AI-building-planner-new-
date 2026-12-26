import * as THREE from 'three';
import type {
  ExteriorFacadeConfig,
  ExteriorLightingPreset,
  ExteriorPaletteId,
  ExteriorWallTextureStyle,
} from '@ai-floor-planner/core';

export interface ExteriorPalettePreset {
  readonly id: ExteriorPaletteId;
  readonly name: string;
  readonly subtitle: string;
  readonly wallTextureStyle: ExteriorWallTextureStyle;
  readonly primaryWallColor: string;
  readonly accentBandColor: string;
  readonly slabTrimColor: string;
  readonly mullionColor: string;
  readonly glassTint: string;
  readonly roofParapetColor: string;
}

export const EXTERIOR_PALETTES: readonly ExteriorPalettePreset[] = [
  {
    id: 'travertine_bronze',
    name: 'Warm Travertine & Bronze',
    subtitle: 'Limestone ashlar, bronze mullions',
    wallTextureStyle: 'limestone_ashlar',
    primaryWallColor: '#ECE3D2',
    accentBandColor: '#5B4736',
    slabTrimColor: '#D5C9B4',
    mullionColor: '#25211E',
    glassTint: '#6EA3C4',
    roofParapetColor: '#DFD4C0',
  },
  {
    id: 'concrete_teak',
    name: 'Modern Concrete & Teak',
    subtitle: 'Board-formed concrete & teak slats',
    wallTextureStyle: 'arch_concrete',
    primaryWallColor: '#CFD4DC',
    accentBandColor: '#9A5A32',
    slabTrimColor: '#E5E7EB',
    mullionColor: '#1E293B',
    glassTint: '#689EC0',
    roofParapetColor: '#B8BFC8',
  },
  {
    id: 'ivory_charcoal',
    name: 'Minimalist Ivory & Charcoal',
    subtitle: 'Smooth plaster & charcoal steel trim',
    wallTextureStyle: 'smooth_stucco',
    primaryWallColor: '#F3F1EC',
    accentBandColor: '#2C333D',
    slabTrimColor: '#DADDE3',
    mullionColor: '#111827',
    glassTint: '#7EB0CF',
    roofParapetColor: '#E3E0D8',
  },
  {
    id: 'terracotta_slate',
    name: 'Terracotta & Slate',
    subtitle: 'Kiln brick cladding with basalt bands',
    wallTextureStyle: 'exposed_brick',
    primaryWallColor: '#BF6749',
    accentBandColor: '#374151',
    slabTrimColor: '#EAE0D6',
    mullionColor: '#1F2937',
    glassTint: '#75A3BC',
    roofParapetColor: '#A9553B',
  },
  {
    id: 'nordic_white',
    name: 'White Plaster & Black Steel',
    subtitle: 'Gallery white facade & jet black mullions',
    wallTextureStyle: 'smooth_stucco',
    primaryWallColor: '#F8FAFC',
    accentBandColor: '#1E293B',
    slabTrimColor: '#E2E8F0',
    mullionColor: '#0F172A',
    glassTint: '#84B9DC',
    roofParapetColor: '#EDF2F7',
  },
  {
    id: 'mediterranean_limestone',
    name: 'Sandstone & Graphite',
    subtitle: 'Warm Agra sandstone & matte graphite',
    wallTextureStyle: 'warm_sandstone',
    primaryWallColor: '#DFC9A6',
    accentBandColor: '#3A3E44',
    slabTrimColor: '#EFE4D0',
    mullionColor: '#1C1E22',
    glassTint: '#7A9FB2',
    roofParapetColor: '#D6BE99',
  },
];

export const ARCHITECTURAL_PAINT_SWATCHES: readonly { label: string; hex: string }[] = [
  { label: 'Alabaster', hex: '#F4F1EA' },
  { label: 'Travertine', hex: '#EAE0CC' },
  { label: 'Sandstone', hex: '#DEC7A4' },
  { label: 'Greige', hex: '#C9C3B8' },
  { label: 'Concrete', hex: '#C6CCD4' },
  { label: 'Slate', hex: '#64748B' },
  { label: 'Charcoal', hex: '#333A42' },
  { label: 'Espresso', hex: '#524033' },
  { label: 'Terracotta', hex: '#BF6749' },
  { label: 'Sage Plaster', hex: '#98A899' },
  { label: 'Ochre', hex: '#D4A86A' },
  { label: 'Pure White', hex: '#F8FAFC' },
];

export const GLASS_TINT_PRESETS: readonly { label: string; hex: string }[] = [
  { label: 'Sky Blue', hex: '#6EA3C4' },
  { label: 'Smoked', hex: '#4B5563' },
  { label: 'Bronze', hex: '#8F7358' },
  { label: 'Ultra Clear', hex: '#B9DDF0' },
];

export const PAINT_BUCKET_SWATCHES: readonly { id: string; label: string; hex: string }[] = [
  { id: 'travertine', label: 'Travertine Cream', hex: '#ECE3D2' },
  { id: 'slate_grey', label: 'Basalt Grey', hex: '#4B5563' },
  { id: 'teak_warm', label: 'Burmese Teak', hex: '#9A5A32' },
  { id: 'ivory_plaster', label: 'Gallery Ivory', hex: '#F5F2EB' },
  { id: 'terracotta', label: 'Kiln Terracotta', hex: '#BF6749' },
  { id: 'sage_lime', label: 'Sage Limewash', hex: '#8A9A86' },
  { id: 'charcoal_steel', label: 'Charcoal Steel', hex: '#232931' },
  { id: 'sandstone', label: 'Agra Sandstone', hex: '#DFC9A6' },
];

const FACADE_TEX_CACHE = new Map<string, HTMLCanvasElement>();

export interface FacadePbrMaps {
  readonly map: THREE.CanvasTexture;
  readonly normalMap: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  readonly bumpMap: THREE.CanvasTexture;
}

export type { ExteriorFacadeConfig };

export function createDefaultExteriorFacadeConfig(
  override?: Partial<ExteriorFacadeConfig>,
): ExteriorFacadeConfig {
  const base = EXTERIOR_PALETTES[0]!;
  return {
    paletteId: override?.paletteId ?? base.id,
    wallTextureStyle: override?.wallTextureStyle ?? base.wallTextureStyle,
    primaryWallColor: override?.primaryWallColor ?? base.primaryWallColor,
    accentBandColor: override?.accentBandColor ?? base.accentBandColor,
    slabTrimColor: override?.slabTrimColor ?? base.slabTrimColor,
    mullionColor: override?.mullionColor ?? base.mullionColor,
    glassTint: override?.glassTint ?? base.glassTint,
    roofParapetColor: override?.roofParapetColor ?? base.roofParapetColor,
    renderMode: override?.renderMode ?? 'photoreal_pbr',
    lightingPreset: override?.lightingPreset ?? 'golden',
    showTerraceFeatures: override?.showTerraceFeatures ?? true,
    showGroundLandscaping: override?.showGroundLandscaping ?? true,
    showChajjas: override?.showChajjas ?? true,
    showFacadeLouvers: override?.showFacadeLouvers ?? true,
  };
}

function makeCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureRepeatTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function heightCanvasToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;
  const [outCanvas, outCtx] = makeCanvas(w);
  const out = outCtx.createImageData(w, h);
  const dst = out.data;

  const sampleH = (x: number, y: number) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4]! / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sampleH(x + 1, y) - sampleH(x - 1, y)) * strength;
      const dy = (sampleH(x, y + 1) - sampleH(x, y - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(out, 0, 0);
  return outCanvas;
}

function buildFacadeHeightAlbedoRoughnessCanvases(style: ExteriorWallTextureStyle): {
  height: HTMLCanvasElement;
  albedo: HTMLCanvasElement;
  roughness: HTMLCanvasElement;
  normal: HTMLCanvasElement;
} {
  const key = `pbr:${style}`;
  const height = FACADE_TEX_CACHE.get(`${key}:h`);
  const albedo = FACADE_TEX_CACHE.get(`${key}:a`);
  const roughness = FACADE_TEX_CACHE.get(`${key}:r`);
  const normal = FACADE_TEX_CACHE.get(`${key}:n`);
  if (height && albedo && roughness && normal) {
    return { height, albedo, roughness, normal };
  }

  const S = 512;
  const rand = mulberry32(style === 'exposed_brick' ? 6113 : style === 'arch_concrete' ? 8429 : 4217);
  const [hC, hCtx] = makeCanvas(S);
  const [aC, aCtx] = makeCanvas(S);
  const [rC, rCtx] = makeCanvas(S);

  hCtx.fillStyle = '#929292';
  hCtx.fillRect(0, 0, S, S);
  aCtx.fillStyle = '#F2F0EB';
  aCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = style === 'smooth_stucco' ? '#D6D6D6' : '#C8C8C8';
  rCtx.fillRect(0, 0, S, S);

  if (style === 'limestone_ashlar' || style === 'warm_sandstone') {
    const courseH = 128;
    const blockW = 256;
    for (let row = 0; row < S / courseH; row++) {
      const y = row * courseH;
      const stagger = row % 2 === 0 ? 0 : blockW / 2;
      for (let col = -1; col <= S / blockW; col++) {
        const x = col * blockW + stagger;
        const delta = Math.round((rand() - 0.5) * 20);
        const aVal = Math.max(210, Math.min(252, 240 + delta));
        aCtx.fillStyle = `rgb(${aVal},${aVal - 3},${aVal - 9})`;
        aCtx.fillRect(x, y, blockW, courseH);

        const rVal = Math.max(150, Math.min(235, 194 + Math.round((rand() - 0.5) * 28)));
        rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rCtx.fillRect(x, y, blockW, courseH);

        const hVal = Math.max(125, Math.min(185, 152 + Math.round((rand() - 0.5) * 18)));
        hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
        hCtx.fillRect(x, y, blockW, courseH);

        // Delicate linear travertine veining inside each stone block
        for (let v = 0; v < 5; v++) {
          const vy = y + 10 + rand() * (courseH - 20);
          aCtx.fillStyle = rand() > 0.5 ? 'rgba(255,252,246,0.18)' : 'rgba(130,115,98,0.14)';
          aCtx.fillRect(x + 6, vy, blockW - 12, 1.5 + rand() * 2.5);
        }
      }
    }
    // Chamfered ashlar mortar reveals (recessed joints)
    for (const [ctx, col, lw] of [
      [hCtx, 'rgba(42,42,42,0.88)', 3.5],
      [aCtx, 'rgba(115,104,90,0.45)', 2.5],
      [rCtx, 'rgba(245,245,245,0.85)', 3.5],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      for (let y = 0; y < S; y += courseH) {
        ctx.beginPath();
        ctx.moveTo(0, y + 1);
        ctx.lineTo(S, y + 1);
        ctx.stroke();
        const stagger = (y / courseH) % 2 === 0 ? 0 : 128;
        for (let x = stagger; x < S; x += blockW) {
          ctx.beginPath();
          ctx.moveTo(x + 1, y);
          ctx.lineTo(x + 1, y + courseH);
          ctx.stroke();
        }
      }
    }
  } else if (style === 'exposed_brick') {
    const courseH = 42;
    const brickW = 128;
    for (let row = 0; row < Math.ceil(S / courseH); row++) {
      const y = row * courseH;
      const offset = row % 2 === 0 ? 0 : brickW / 2;
      for (let col = -1; col <= Math.ceil(S / brickW); col++) {
        const x = col * brickW + offset;
        const warmShift = Math.round((rand() - 0.5) * 34);
        const luma = Math.max(175, Math.min(248, 224 + warmShift));
        aCtx.fillStyle = `rgb(${luma},${Math.max(150, luma - 18)},${Math.max(135, luma - 28)})`;
        aCtx.fillRect(x + 2, y + 2, brickW - 4, courseH - 4);
        const hv = Math.max(130, Math.min(200, 165 + warmShift));
        hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
        hCtx.fillRect(x + 2, y + 2, brickW - 4, courseH - 4);
      }
    }
    for (const [ctx, col] of [
      [hCtx, '#383838'],
      [aCtx, 'rgba(130,122,115,0.72)'],
      [rCtx, '#F0F0F0'],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 4;
      for (let y = 0; y <= S; y += courseH) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(S, y);
        ctx.stroke();
        const offset = Math.round(y / courseH) % 2 === 0 ? 0 : brickW / 2;
        for (let x = offset; x < S; x += brickW) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + courseH);
          ctx.stroke();
        }
      }
    }
  } else if (style === 'arch_concrete') {
    for (let b = 0; b < 8; b++) {
      const y = b * 64;
      const tone = 228 + Math.round((rand() - 0.5) * 18);
      aCtx.fillStyle = `rgb(${tone},${tone},${tone - 2})`;
      aCtx.fillRect(0, y, S, 64);
    }
    for (const [ctx, col] of [
      [hCtx, 'rgba(65,65,65,0.65)'],
      [aCtx, 'rgba(120,124,130,0.42)'],
      [rCtx, 'rgba(235,235,235,0.6)'],
    ] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.strokeRect(1, 1, S - 2, 254);
      ctx.strokeRect(1, 257, S - 2, 254);
    }
    for (const tx of [72, 256, 440]) {
      for (const ty of [72, 184, 328, 440]) {
        hCtx.fillStyle = '#424242';
        hCtx.beginPath();
        hCtx.arc(tx, ty, 5.5, 0, Math.PI * 2);
        hCtx.fill();
        aCtx.fillStyle = 'rgba(110,115,122,0.55)';
        aCtx.beginPath();
        aCtx.arc(tx, ty, 5, 0, Math.PI * 2);
        aCtx.fill();
      }
    }
  }

  // Fine mineral grain across all three maps
  const density = style === 'smooth_stucco' ? 4200 : 8400;
  const amp = style === 'smooth_stucco' ? 14 : 30;
  for (let i = 0; i < density; i++) {
    const x = Math.floor(rand() * S);
    const y = Math.floor(rand() * S);
    const v = 128 + Math.floor((rand() - 0.5) * amp);
    hCtx.fillStyle = `rgba(${v},${v},${v},0.35)`;
    hCtx.fillRect(x, y, 2, 2);
    const aTone = Math.max(195, Math.min(255, 238 + Math.floor((rand() - 0.5) * amp)));
    aCtx.fillStyle = `rgba(${aTone},${aTone},${aTone},0.16)`;
    aCtx.fillRect(x, y, 2, 2);
  }

  const nC = heightCanvasToNormalCanvas(hC, style === 'smooth_stucco' ? 1.1 : 2.3);
  FACADE_TEX_CACHE.set(`${key}:h`, hC);
  FACADE_TEX_CACHE.set(`${key}:a`, aC);
  FACADE_TEX_CACHE.set(`${key}:r`, rC);
  FACADE_TEX_CACHE.set(`${key}:n`, nC);
  return { height: hC, albedo: aC, roughness: rC, normal: nC };
}

export function createFacadeWallPbrTextures(
  style: ExteriorWallTextureStyle = 'limestone_ashlar',
  repeat = 3.5,
): FacadePbrMaps {
  const { height, albedo, roughness, normal } = buildFacadeHeightAlbedoRoughnessCanvases(style);
  const map = configureRepeatTexture(albedo, repeat, repeat, true);
  const normalMap = configureRepeatTexture(normal, repeat, repeat, false);
  const roughnessMap = configureRepeatTexture(roughness, repeat, repeat, false);
  const bumpMap = configureRepeatTexture(height, repeat, repeat, false);
  return { map, normalMap, roughnessMap, bumpMap };
}

export function createFacadeWallBumpTexture(
  style: ExteriorWallTextureStyle = 'limestone_ashlar',
  repeat = 3.5,
): THREE.CanvasTexture {
  const { height } = buildFacadeHeightAlbedoRoughnessCanvases(style);
  return configureRepeatTexture(height, repeat, repeat, false);
}

export function createTimberLouverTexture(baseHex: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512);
  const col = new THREE.Color(baseHex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 512, 512);
  const rand = mulberry32(9911);
  for (let x = 0; x < 512; x += 24) {
    const shade = (rand() - 0.5) * 28;
    const sr = Math.max(0, Math.min(255, r + shade));
    const sg = Math.max(0, Math.min(255, g + shade * 0.85));
    const sb = Math.max(0, Math.min(255, b + shade * 0.7));
    ctx.fillStyle = `rgb(${sr},${sg},${sb})`;
    ctx.fillRect(x, 0, 18, 512);
    // Fine vertical wood grain streaks
    for (let s = 0; s < 3; s++) {
      ctx.fillStyle = 'rgba(40,20,8,0.16)';
      ctx.fillRect(x + 3 + s * 5, 0, 1.5, 512);
    }
    ctx.fillStyle = 'rgba(18,12,8,0.42)';
    ctx.fillRect(x + 18, 0, 6, 512);
  }
  return configureRepeatTexture(canvas, 3, 2, true);
}

export function createIlluminatedInteriorTexture(variant: 0 | 1 | 2 = 0): THREE.CanvasTexture {
  const key = `interior:${variant}`;
  let cached = FACADE_TEX_CACHE.get(key);
  if (!cached) {
    const [canvas, ctx] = makeCanvas(256);
    // Warm sunlit/amber room backdrop (ceiling + far room wall + floor perspective glow)
    const wallGrad = ctx.createLinearGradient(0, 0, 0, 256);
    if (variant === 0) {
      wallGrad.addColorStop(0.0, '#FFF1CF');
      wallGrad.addColorStop(0.18, '#FFE1A3');
      wallGrad.addColorStop(0.62, '#C78A52');
      wallGrad.addColorStop(1.0, '#4E3724');
    } else if (variant === 1) {
      wallGrad.addColorStop(0.0, '#FFF5DC');
      wallGrad.addColorStop(0.22, '#F7D294');
      wallGrad.addColorStop(0.68, '#9F6D45');
      wallGrad.addColorStop(1.0, '#3C2D22');
    } else {
      wallGrad.addColorStop(0.0, '#FFEEC9');
      wallGrad.addColorStop(0.2, '#E9B978');
      wallGrad.addColorStop(0.65, '#8E6242');
      wallGrad.addColorStop(1.0, '#33251B');
    }
    ctx.fillStyle = wallGrad;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle interior perspective room box corners + pendant / cove lighting hotspot
    ctx.strokeStyle = 'rgba(72,46,28,0.34)';
    ctx.lineWidth = 2;
    ctx.strokeRect(42, 42, 172, 172);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(42, 42);
    ctx.moveTo(256, 0);
    ctx.lineTo(214, 42);
    ctx.moveTo(0, 256);
    ctx.lineTo(42, 214);
    ctx.moveTo(256, 256);
    ctx.lineTo(214, 214);
    ctx.stroke();

    // Warm recessed ceiling cove + pendant lamp bloom
    const lampX = variant === 0 ? 128 : variant === 1 ? 156 : 98;
    const radial = ctx.createRadialGradient(lampX, 56, 4, lampX, 64, 96);
    radial.addColorStop(0.0, 'rgba(255,250,235,0.95)');
    radial.addColorStop(0.35, 'rgba(255,212,135,0.68)');
    radial.addColorStop(1.0, 'rgba(255,175,90,0)');
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, 256, 200);

    // Architectural sofa / console silhouette near floor for interior depth
    ctx.fillStyle = 'rgba(42,30,22,0.52)';
    ctx.fillRect(58, 174, 140, 38);
    ctx.fillStyle = 'rgba(76,56,42,0.45)';
    ctx.fillRect(66, 154, 124, 24);

    // Sheer curtain pleats along left & right edges
    for (const sideX of [0, 224]) {
      const drapeGrad = ctx.createLinearGradient(sideX, 0, sideX + 32, 0);
      drapeGrad.addColorStop(0.0, 'rgba(232,216,192,0.55)');
      drapeGrad.addColorStop(0.5, 'rgba(175,154,130,0.28)');
      drapeGrad.addColorStop(1.0, 'rgba(232,216,192,0.50)');
      ctx.fillStyle = drapeGrad;
      ctx.fillRect(sideX, 0, 32, 256);
    }

    FACADE_TEX_CACHE.set(key, canvas);
    cached = canvas;
  }
  return configureRepeatTexture(cached, 1, 1, true);
}

export function createConcreteSlabTexture(baseHex: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  const col = new THREE.Color(baseHex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 256, 256);
  const rand = mulberry32(7331);
  for (let i = 0; i < 1800; i++) {
    const d = (rand() - 0.5) * 14;
    ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r + d))},${Math.max(0, Math.min(255, g + d))},${Math.max(0, Math.min(255, b + d))})`;
    ctx.fillRect(Math.floor(rand() * 256), Math.floor(rand() * 256), 2, 2);
  }
  return configureRepeatTexture(canvas, 4, 4, true);
}

export function createProceduralSkyEnvironment(
  renderer: THREE.WebGLRenderer,
  preset: ExteriorLightingPreset,
): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, preset === 'dusk' ? '#101C36' : '#3D6FB3');
  grad.addColorStop(0.5, preset === 'dusk' ? '#C86D48' : '#FFE2B3');
  grad.addColorStop(1.0, '#6B675E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return envTarget.texture;
}
