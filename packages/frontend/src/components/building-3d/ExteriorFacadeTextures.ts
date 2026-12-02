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

export function createFacadeWallBumpTexture(
  style: ExteriorWallTextureStyle = 'limestone_ashlar',
  repeat = 3.5,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  const rand = mulberry32(4217);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);

  const density = style === 'smooth_stucco' ? 2800 : style === 'arch_concrete' ? 3600 : 4800;
  const amp = style === 'smooth_stucco' ? 18 : 38;
  for (let i = 0; i < density; i++) {
    const x = Math.floor(rand() * 256);
    const y = Math.floor(rand() * 256);
    const v = 128 + Math.floor((rand() - 0.5) * amp);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }

  if (style === 'limestone_ashlar' || style === 'warm_sandstone') {
    ctx.strokeStyle = 'rgba(68,68,68,0.45)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < 256; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(256, y + 0.5);
      ctx.stroke();
      const stagger = (y / 64) % 2 === 0 ? 0 : 64;
      for (let x = stagger; x < 256; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, y);
        ctx.lineTo(x + 0.5, y + 64);
        ctx.stroke();
      }
    }
  } else if (style === 'exposed_brick') {
    ctx.strokeStyle = 'rgba(55,55,55,0.58)';
    ctx.lineWidth = 1.5;
    for (let y = 0; y < 256; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(256, y + 0.5);
      ctx.stroke();
      const offset = (y / 24) % 2 === 0 ? 0 : 32;
      for (let x = offset; x < 256; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, y);
        ctx.lineTo(x + 0.5, y + 24);
        ctx.stroke();
      }
    }
  } else if (style === 'arch_concrete') {
    ctx.strokeStyle = 'rgba(78,78,78,0.42)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, 255, 127);
    ctx.strokeRect(0.5, 128.5, 255, 127);
    for (const tx of [36, 128, 220]) {
      for (const ty of [36, 92, 164, 220]) {
        ctx.fillStyle = '#505050';
        ctx.beginPath();
        ctx.arc(tx, ty, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  return configureRepeatTexture(canvas, repeat, repeat, false);
}

export function createTimberLouverTexture(baseHex: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  const col = new THREE.Color(baseHex);
  const r = Math.round(col.r * 255);
  const g = Math.round(col.g * 255);
  const b = Math.round(col.b * 255);
  ctx.fillStyle = `rgb(${r},${g},${b})`;
  ctx.fillRect(0, 0, 256, 256);
  const rand = mulberry32(9911);
  for (let x = 0; x < 256; x += 16) {
    const shade = (rand() - 0.5) * 22;
    ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r + shade))},${Math.max(0, Math.min(255, g + shade))},${Math.max(0, Math.min(255, b + shade))})`;
    ctx.fillRect(x, 0, 12, 256);
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x + 12, 0, 4, 256);
  }
  return configureRepeatTexture(canvas, 3, 2, true);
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
