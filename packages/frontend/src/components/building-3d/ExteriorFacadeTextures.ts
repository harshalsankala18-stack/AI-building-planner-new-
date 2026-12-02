import * as THREE from 'three';
import type {
  ExteriorFacadeConfig,
  ExteriorLightingPreset,
  ExteriorPaletteId,
} from '@ai-floor-planner/core';

export interface ExteriorPalettePreset {
  readonly id: ExteriorPaletteId;
  readonly name: string;
  readonly subtitle: string;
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
    subtitle: 'Limestone blocks, dark bronze mullions',
    primaryWallColor: '#EDE4D3',
    accentBandColor: '#5B4938',
    slabTrimColor: '#D6CBB8',
    mullionColor: '#23201E',
    glassTint: '#7CA8C4',
    roofParapetColor: '#DFD5C3',
  },
  {
    id: 'concrete_teak',
    name: 'Modern Concrete & Teak',
    subtitle: 'Architectural grey formwork & warm timber louvers',
    primaryWallColor: '#D2D6DC',
    accentBandColor: '#9C5C33',
    slabTrimColor: '#E5E7EB',
    mullionColor: '#1E293B',
    glassTint: '#6EA1BF',
    roofParapetColor: '#B8BFC8',
  },
  {
    id: 'ivory_charcoal',
    name: 'Minimalist Ivory & Charcoal',
    subtitle: 'Crisp off-white stucco & charcoal steel trim',
    primaryWallColor: '#F3F1EC',
    accentBandColor: '#2D343E',
    slabTrimColor: '#D9DCE2',
    mullionColor: '#111827',
    glassTint: '#85B3D1',
    roofParapetColor: '#E2E0DA',
  },
  {
    id: 'terracotta_slate',
    name: 'Terracotta & Slate',
    subtitle: 'Kiln terracotta cladding with dark basalt bands',
    primaryWallColor: '#C36A4B',
    accentBandColor: '#374151',
    slabTrimColor: '#EADFD5',
    mullionColor: '#1F2937',
    glassTint: '#7AA6BE',
    roofParapetColor: '#A9553B',
  },
  {
    id: 'nordic_white',
    name: 'White Plaster & Black Steel',
    subtitle: 'Gallery white facade with deep black frames',
    primaryWallColor: '#F8FAFC',
    accentBandColor: '#1E293B',
    slabTrimColor: '#E2E8F0',
    mullionColor: '#0F172A',
    glassTint: '#8EC1E0',
    roofParapetColor: '#EDF2F7',
  },
];

export function createDefaultExteriorFacadeConfig(
  override?: Partial<ExteriorFacadeConfig>,
): ExteriorFacadeConfig {
  const base = EXTERIOR_PALETTES[0]!;
  return {
    paletteId: override?.paletteId ?? base.id,
    primaryWallColor: override?.primaryWallColor ?? base.primaryWallColor,
    accentBandColor: override?.accentBandColor ?? base.accentBandColor,
    slabTrimColor: override?.slabTrimColor ?? base.slabTrimColor,
    mullionColor: override?.mullionColor ?? base.mullionColor,
    glassTint: override?.glassTint ?? base.glassTint,
    roofParapetColor: override?.roofParapetColor ?? base.roofParapetColor,
    renderMode: override?.renderMode ?? 'realistic_pbr',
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

/** Deterministic PRNG for zero-flicker offline textures. */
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

export function createStuccoBumpTexture(repeat = 4): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256);
  const rand = mulberry32(4217);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4200; i++) {
    const x = Math.floor(rand() * 256);
    const y = Math.floor(rand() * 256);
    const v = 108 + Math.floor(rand() * 44);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // Subtle horizontal architectural course joints
  ctx.strokeStyle = 'rgba(72,72,72,0.38)';
  ctx.lineWidth = 1.5;
  for (let y = 0; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(256, y + 0.5);
    ctx.stroke();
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
  for (let i = 0; i < 2200; i++) {
    const d = (rand() - 0.5) * 16;
    ctx.fillStyle = `rgb(${Math.max(0, Math.min(255, r + d))},${Math.max(0, Math.min(255, g + d))},${Math.max(0, Math.min(255, b + d))})`;
    ctx.fillRect(Math.floor(rand() * 256), Math.floor(rand() * 256), 2, 2);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, 127, 127);
  ctx.strokeRect(128.5, 128.5, 127, 127);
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
  if (preset === 'dusk') {
    grad.addColorStop(0.0, '#101C36');
    grad.addColorStop(0.45, '#2E4068');
    grad.addColorStop(0.54, '#D97B48');
    grad.addColorStop(0.62, '#4A4448');
    grad.addColorStop(1.0, '#1C222B');
  } else if (preset === 'golden') {
    grad.addColorStop(0.0, '#4B78B8');
    grad.addColorStop(0.42, '#9DC3E6');
    grad.addColorStop(0.52, '#FFE2B3');
    grad.addColorStop(0.60, '#C8BDAE');
    grad.addColorStop(1.0, '#6B675E');
  } else if (preset === 'morning') {
    grad.addColorStop(0.0, '#5A8ED1');
    grad.addColorStop(0.46, '#CBE4FA');
    grad.addColorStop(0.53, '#F9F3E3');
    grad.addColorStop(0.62, '#D7D5CE');
    grad.addColorStop(1.0, '#787B75');
  } else {
    // midday
    grad.addColorStop(0.0, '#3C7AC9');
    grad.addColorStop(0.46, '#B8DCF7');
    grad.addColorStop(0.54, '#F2F6FA');
    grad.addColorStop(0.64, '#CFD3D6');
    grad.addColorStop(1.0, '#787C82');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Crisp sun disk highlight for realistic window reflections
  const sunX = preset === 'dusk' ? 110 : preset === 'golden' ? 390 : preset === 'morning' ? 140 : 280;
  const sunY = preset === 'dusk' ? 128 : preset === 'golden' ? 112 : preset === 'morning' ? 92 : 42;
  const sunGrad = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 38);
  sunGrad.addColorStop(0, preset === 'dusk' ? 'rgba(255,210,150,0.95)' : 'rgba(255,252,240,0.95)');
  sunGrad.addColorStop(1, 'rgba(255,252,240,0)');
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 38, 0, Math.PI * 2);
  ctx.fill();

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
