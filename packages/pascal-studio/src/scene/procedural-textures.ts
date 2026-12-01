import * as THREE from 'three';

function tileableValueNoise(x: number, y: number, period: number, seedOffset: number): number {
  const hash = (ix: number, iy: number) => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    const h = Math.sin(wx * 127.1 + wy * 311.7 + seedOffset * 74.7) * 43758.5453;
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
  const n00 = hash(x0, y0);
  const n10 = hash(x0 + 1, y0);
  const n01 = hash(x0, y0 + 1);
  const n11 = hash(x0 + 1, y0 + 1);
  return (n00 * (1 - u) + n10 * u) * (1 - v) + (n01 * (1 - u) + n11 * u) * v;
}

export type FloorTextureKind =
  | 'travertine'
  | 'white_oak'
  | 'charcoal_slate'
  | 'porcelain_kitchen'
  | 'weathered_teak'
  | 'terrazzo';

export interface FloorMaterialMaps {
  map: THREE.CanvasTexture;
  roughness: number;
  repeatScale: number;
}

const cachedFloorMaps = new Map<FloorTextureKind, FloorMaterialMaps>();
let cachedGrassMaps: { colorMap: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } | null = null;
let cachedPavingTexture: THREE.CanvasTexture | null = null;
let cachedStuccoBump: THREE.CanvasTexture | null = null;

function finalizeTileTexture(canvas: HTMLCanvasElement, repeatX: number, repeatY: number, isColor = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Cached procedural PBR floor material textures (100% offline CanvasTexture).
 * UVs on Three.js ShapeGeometry are in world meters, so `repeatScale = 0.5` maps 1 tile to 2m x 2m.
 */
export function getProceduralFloorMaps(kind: FloorTextureKind): FloorMaterialMaps {
  const existing = cachedFloorMaps.get(kind);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  if (kind === 'travertine') {
    // Honed warm travertine / porcelain tile with subtle mineral veins & crisp grout grid
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const vein = tileableValueNoise(u * 2, v * 0.5, 6, 11) * 0.6 + tileableValueNoise(u, v, 16, 13) * 0.4;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round(216 + vein * 18);
        img.data[idx + 1] = Math.round(205 + vein * 18);
        img.data[idx + 2] = Math.round(186 + vein * 16);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(148, 138, 122, 0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= size; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.45, 0.45), roughness: 0.32, repeatScale: 0.45 };
    cachedFloorMaps.set(kind, res);
    return res;
  }

  if (kind === 'white_oak') {
    // Warm natural European white-oak planks with staggered joints & woodgrain
    const plankH = 32; // 8 planks across 2m -> 25cm wide planks
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const plankRow = Math.floor(y / plankH);
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const grain = tileableValueNoise(u * 0.35, v * 4.5, 12, 21 + plankRow);
        const toneShift = ((plankRow * 37) % 13) - 6;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.max(0, Math.min(255, Math.round(188 + grain * 24 + toneShift)));
        img.data[idx + 1] = Math.max(0, Math.min(255, Math.round(151 + grain * 20 + toneShift * 0.8)));
        img.data[idx + 2] = Math.max(0, Math.min(255, Math.round(108 + grain * 16 + toneShift * 0.6)));
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(92, 64, 38, 0.52)';
    ctx.lineWidth = 1.5;
    for (let row = 0; row < size / plankH; row++) {
      const y = row * plankH;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
      const jointX = ((row * 96 + 48) % size);
      ctx.beginPath(); ctx.moveTo(jointX, y); ctx.lineTo(jointX, y + plankH); ctx.stroke();
    }
    const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.55, 0.55), roughness: 0.48, repeatScale: 0.55 };
    cachedFloorMaps.set(kind, res);
    return res;
  }

  if (kind === 'charcoal_slate') {
    // Matte charcoal slate porcelain tiles
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n = tileableValueNoise(u, v, 10, 31) * 0.65 + tileableValueNoise(u, v, 24, 33) * 0.35;
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round(66 + n * 18);
        img.data[idx + 1] = Math.round(72 + n * 18);
        img.data[idx + 2] = Math.round(80 + n * 18);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(36, 40, 46, 0.8)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= size; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.65, 0.65), roughness: 0.40, repeatScale: 0.65 };
    cachedFloorMaps.set(kind, res);
    return res;
  }

  if (kind === 'weathered_teak') {
    // Exterior weathered teak decking planks with drainage slats
    const plankH = 24;
    const img = ctx.createImageData(size, size);
    for (let y = 0; y < size; y++) {
      const row = Math.floor(y / plankH);
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const grain = tileableValueNoise(u * 0.3, v * 5, 14, 41 + row);
        const idx = (y * size + x) * 4;
        img.data[idx] = Math.round(138 + grain * 26);
        img.data[idx + 1] = Math.round(101 + grain * 20);
        img.data[idx + 2] = Math.round(68 + grain * 14);
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(42, 30, 20, 0.72)';
    ctx.lineWidth = 2.5;
    for (let y = 0; y <= size; y += plankH) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
    }
    const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.65, 0.65), roughness: 0.68, repeatScale: 0.65 };
    cachedFloorMaps.set(kind, res);
    return res;
  }

  if (kind === 'terrazzo') {
    // Honed terrazzo with mineral chips
    ctx.fillStyle = '#DCD6CC';
    ctx.fillRect(0, 0, size, size);
    let seed = 918273;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    const chipPalette = ['#9E9589', '#756E65', '#C2B7A6', '#565B62', '#EFECE6'];
    for (let i = 0; i < 480; i++) {
      ctx.fillStyle = chipPalette[i % chipPalette.length]!;
      const cx = rnd() * size;
      const cy = rnd() * size;
      const r = 1.2 + rnd() * 3.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.55, 0.55), roughness: 0.28, repeatScale: 0.55 };
    cachedFloorMaps.set(kind, res);
    return res;
  }

  // porcelain_kitchen
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = tileableValueNoise(u, v, 8, 51);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round(206 + n * 14);
      img.data[idx + 1] = Math.round(211 + n * 14);
      img.data[idx + 2] = Math.round(216 + n * 14);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = 'rgba(130, 138, 148, 0.55)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= size; i += 64) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }
  const res: FloorMaterialMaps = { map: finalizeTileTexture(canvas, 0.55, 0.55), roughness: 0.34, repeatScale: 0.55 };
  cachedFloorMaps.set(kind, res);
  return res;
}

export function createProceduralStuccoBumpTexture(): THREE.CanvasTexture {
  if (cachedStuccoBump) return cachedStuccoBump;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n = tileableValueNoise(u, v, 16, 71) * 0.55 + tileableValueNoise(u, v, 48, 73) * 0.45;
      const val = Math.round(108 + n * 48);
      const idx = (y * size + x) * 4;
      img.data[idx] = val;
      img.data[idx + 1] = val;
      img.data[idx + 2] = val;
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  cachedStuccoBump = finalizeTileTexture(canvas, 2.5, 2.5, false);
  return cachedStuccoBump;
}

export function createProceduralGrassTexture(): {
  colorMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  if (cachedGrassMaps) return cachedGrassMaps;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(size, size);
  const data = imgData.data;

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      const nLow = tileableValueNoise(u, v, 4, 1);
      const nMid = tileableValueNoise(u, v, 10, 2);
      const nFine = tileableValueNoise(u, v, 24, 3);
      const blend = nLow * 0.52 + nMid * 0.33 + nFine * 0.15;
      const idx = (py * size + px) * 4;
      data[idx] = Math.round(46 + blend * 42);
      data[idx + 1] = Math.round(106 + blend * 54);
      data[idx + 2] = Math.round(44 + blend * 34);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  const colorMap = new THREE.CanvasTexture(canvas);
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.repeat.set(28, 28);
  colorMap.colorSpace = THREE.SRGBColorSpace;

  const roughSize = 128;
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughSize;
  roughCanvas.height = roughSize;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(roughSize, roughSize);
  for (let py = 0; py < roughSize; py++) {
    for (let px = 0; px < roughSize; px++) {
      const val = Math.round(212 + tileableValueNoise(px / roughSize, py / roughSize, 12, 7) * 32);
      const idx = (py * roughSize + px) * 4;
      rImg.data[idx] = val;
      rImg.data[idx + 1] = val;
      rImg.data[idx + 2] = val;
      rImg.data[idx + 3] = 255;
    }
  }
  rCtx.putImageData(rImg, 0, 0);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(28, 28);

  cachedGrassMaps = { colorMap, roughnessMap };
  return cachedGrassMaps;
}

export function createProceduralPavingTexture(): THREE.CanvasTexture {
  if (cachedPavingTexture) return cachedPavingTexture;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const imgData = ctx.createImageData(size, size);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const n = tileableValueNoise(px / size, py / size, 16, 61);
      const idx = (py * size + px) * 4;
      imgData.data[idx] = Math.round(212 + n * 16);
      imgData.data[idx + 1] = Math.round(205 + n * 16);
      imgData.data[idx + 2] = Math.round(194 + n * 15);
      imgData.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(imgData, 0, 0);

  ctx.strokeStyle = '#ADA598';
  ctx.lineWidth = 3;
  for (let i = 0; i <= size; i += 128) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }

  cachedPavingTexture = finalizeTileTexture(canvas, 8, 8);
  return cachedPavingTexture;
}

const presetSkyCache = new Map<string, THREE.CanvasTexture>();

export type LightingPresetName = 'morning' | 'midday' | 'golden' | 'evening';

export function createSkyDomeTexture(): THREE.CanvasTexture {
  return createSkyDomeTextureForPreset('midday');
}

export function createSkyDomeTextureForPreset(preset: LightingPresetName): THREE.CanvasTexture {
  const existing = presetSkyCache.get(preset);
  if (existing) return existing;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  if (preset === 'morning') {
    grad.addColorStop(0, '#3668B8');
    grad.addColorStop(0.42, '#82B6EA');
    grad.addColorStop(0.76, '#E4D8DF');
    grad.addColorStop(0.9, '#F7DFCF');
    grad.addColorStop(1.0, '#8A939E');
  } else if (preset === 'golden') {
    grad.addColorStop(0, '#2C4980');
    grad.addColorStop(0.4, '#6E7EAA');
    grad.addColorStop(0.72, '#D99364');
    grad.addColorStop(0.89, '#F7BC74');
    grad.addColorStop(1.0, '#6F584A');
  } else if (preset === 'evening') {
    grad.addColorStop(0, '#0C1429');
    grad.addColorStop(0.45, '#1D2D52');
    grad.addColorStop(0.78, '#3B4F7A');
    grad.addColorStop(0.92, '#576285');
    grad.addColorStop(1.0, '#1D2434');
  } else {
    grad.addColorStop(0, '#1D74CC');
    grad.addColorStop(0.42, '#62B0F0');
    grad.addColorStop(0.76, '#C4E0F7');
    grad.addColorStop(0.89, '#EAF3FB');
    grad.addColorStop(1.0, '#8596A1');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  presetSkyCache.set(preset, tex);
  return tex;
}

/**
 * Generates an offline procedural daylight equirectangular sky-dome + sun-bounce + warm ground
 * DataTexture (zero network fetch) and runs PMREM when supported by the renderer.
 */
export function buildProceduralDaylightEquirectTexture(): THREE.DataTexture {
  return buildEquirectForPreset('midday');
}

export function buildEquirectForPreset(preset: LightingPresetName): THREE.DataTexture {
  const width = 128;
  const height = 64;
  const data = new Float32Array(width * height * 4);

  const sunDir =
    preset === 'morning'
      ? new THREE.Vector3(0.78, 0.36, 0.42).normalize()
      : preset === 'golden'
        ? new THREE.Vector3(-0.76, 0.24, 0.58).normalize()
        : preset === 'evening'
          ? new THREE.Vector3(-0.35, 0.52, -0.75).normalize()
          : new THREE.Vector3(0.48, 0.65, 0.58).normalize();
  const dir = new THREE.Vector3();

  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const phi = (1 - v) * Math.PI;
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = u * Math.PI * 2;
      dir.set(sinPhi * Math.cos(theta), cosPhi, sinPhi * Math.sin(theta));

      let r: number;
      let g: number;
      let b: number;

      if (cosPhi <= 0) {
        const k = 1 + cosPhi * 0.2;
        if (preset === 'evening') {
          r = 0.36 * k; g = 0.40 * k; b = 0.48 * k;
        } else if (preset === 'golden') {
          r = 0.78 * k; g = 0.72 * k; b = 0.66 * k;
        } else {
          r = 0.84 * k; g = 0.86 * k; b = 0.89 * k;
        }
      } else {
        const t = Math.pow(cosPhi, 0.55);
        if (preset === 'morning') {
          r = 0.96 + (0.64 - 0.96) * t;
          g = 0.95 + (0.78 - 0.95) * t;
          b = 0.96 + (0.94 - 0.96) * t;
        } else if (preset === 'golden') {
          r = 1.02 + (0.68 - 1.02) * t;
          g = 0.86 + (0.72 - 0.86) * t;
          b = 0.74 + (0.84 - 0.74) * t;
        } else if (preset === 'evening') {
          r = 0.54 + (0.38 - 0.54) * t;
          g = 0.60 + (0.46 - 0.60) * t;
          b = 0.72 + (0.64 - 0.72) * t;
        } else {
          r = 0.98 + (0.86 - 0.98) * t;
          g = 0.98 + (0.90 - 0.98) * t;
          b = 0.99 + (0.96 - 0.99) * t;
        }

        const sunDot = Math.max(0, dir.dot(sunDir));
        const glowScale = preset === 'evening' ? 0.45 : 0.95;
        const glow = (Math.pow(sunDot, 16) * 0.7 + Math.pow(sunDot, 160) * 2.8) * glowScale;
        if (preset === 'golden') {
          r += glow * 1.15; g += glow * 0.82; b += glow * 0.52;
        } else if (preset === 'evening') {
          r += glow * 0.85; g += glow * 0.88; b += glow * 0.95;
        } else {
          r += glow * 1.0; g += glow * 0.98; b += glow * 0.92;
        }
      }

      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
