import * as THREE from 'three';
import { getPosition as getSunPosition } from 'suncalc';
import type { ExteriorLightingPreset } from '@ai-floor-planner/core';

export interface SolarVectorState {
  readonly position: [number, number, number];
  readonly azimuthDeg: number;
  readonly altitudeDeg: number;
  readonly isDaylight: boolean;
}

const DEFAULT_LAT = 18.5204; // Pune, India
const DEFAULT_LON = 73.8567;

export function computeSolarPosition(
  month: number,
  hourOfDay: number,
  distanceM = 48,
  lat = DEFAULT_LAT,
  lon = DEFAULT_LON,
): SolarVectorState {
  const safeMonth = Math.max(1, Math.min(12, Math.round(month)));
  const h = Math.floor(hourOfDay);
  const m = Math.round((hourOfDay - h) * 60);
  const date = new Date(2026, safeMonth - 1, 21, h, m, 0);
  const pos = getSunPosition(date, lat, lon);

  // Convert azimuth (0 = South in SunCalc, positive West) + altitude into Three.js XYZ (North = -Z, East = +X, South = +Z)
  const alt = Math.max(0.08, pos.altitude);
  const az = pos.azimuth;
  const horiz = Math.cos(alt) * distanceM;
  const x = -Math.sin(az) * horiz;
  const y = Math.sin(alt) * distanceM;
  const z = Math.cos(az) * horiz;

  return {
    position: [x, y, z],
    azimuthDeg: Math.round(((az * 180) / Math.PI + 180) * 10) / 10,
    altitudeDeg: Math.round(((pos.altitude * 180) / Math.PI) * 10) / 10,
    isDaylight: pos.altitude > 0.02,
  };
}

export function presetToSolarParams(preset: ExteriorLightingPreset): { month: number; hour: number } {
  switch (preset) {
    case 'morning':
      return { month: 4, hour: 8.5 };
    case 'midday':
      return { month: 5, hour: 12.75 };
    case 'golden':
      return { month: 11, hour: 17.15 };
    case 'dusk':
      return { month: 11, hour: 18.15 };
  }
}

export interface SkyEnvironmentHandle {
  readonly domeMesh: THREE.Mesh;
  readonly applyAtmosphere: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    preset: ExteriorLightingPreset,
    options?: { isSketchUpWhite?: boolean; sunPosition?: [number, number, number] },
  ) => void;
  readonly dispose: () => void;
}

export function createExteriorSkySystem(): SkyEnvironmentHandle {
  const domeGeo = new THREE.SphereGeometry(240, 32, 20);
  let currentTex: THREE.CanvasTexture | null = null;
  let currentEnv: THREE.WebGLRenderTarget | null = null;
  let cachedPmrem: { renderer: THREE.WebGLRenderer; gen: THREE.PMREMGenerator } | null = null;

  const domeMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.name = 'exterior-sky-dome';
  domeMesh.frustumCulled = false;

  const buildSkyCanvas = (
    preset: ExteriorLightingPreset,
    sunPos?: [number, number, number],
  ): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 256);

    if (preset === 'dusk') {
      grad.addColorStop(0.0, '#0C162B');
      grad.addColorStop(0.38, '#1E3159');
      grad.addColorStop(0.50, '#C86D48');
      grad.addColorStop(0.56, '#433A46');
      grad.addColorStop(1.0, '#161C24');
    } else if (preset === 'golden') {
      grad.addColorStop(0.0, '#3D6FB3');
      grad.addColorStop(0.36, '#87B4DE');
      grad.addColorStop(0.49, '#F9C98E');
      grad.addColorStop(0.54, '#D9CBB9');
      grad.addColorStop(1.0, '#6B665D');
    } else if (preset === 'morning') {
      grad.addColorStop(0.0, '#4A89D2');
      grad.addColorStop(0.42, '#BAE0FA');
      grad.addColorStop(0.51, '#FBF4E4');
      grad.addColorStop(0.58, '#D8D6CF');
      grad.addColorStop(1.0, '#787A75');
    } else {
      // midday
      grad.addColorStop(0.0, '#2B6EC2');
      grad.addColorStop(0.42, '#A4D3F6');
      grad.addColorStop(0.51, '#EBF4FB');
      grad.addColorStop(0.58, '#CFD4DA');
      grad.addColorStop(1.0, '#727880');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 256);

    // Map directional sun vector onto equirectangular UV for crisp sky reflections
    let sunU = preset === 'dusk' ? 0.22 : preset === 'golden' ? 0.78 : preset === 'morning' ? 0.28 : 0.54;
    let sunV = preset === 'dusk' ? 0.49 : preset === 'golden' ? 0.43 : preset === 'morning' ? 0.36 : 0.20;
    if (sunPos) {
      const len = Math.max(1, Math.hypot(sunPos[0], sunPos[1], sunPos[2]));
      const phi = Math.atan2(sunPos[2], sunPos[0]);
      const theta = Math.asin(Math.max(-1, Math.min(1, sunPos[1] / len)));
      sunU = ((phi / (Math.PI * 2)) + 1) % 1;
      sunV = Math.max(0.08, Math.min(0.49, 0.5 - theta / Math.PI));
    }
    const sunX = sunU * 512;
    const sunY = sunV * 256;
    const sunGlow = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 44);
    sunGlow.addColorStop(0, preset === 'dusk' ? 'rgba(255,195,120,0.92)' : 'rgba(255,252,240,0.96)');
    sunGlow.addColorStop(0.35, preset === 'dusk' ? 'rgba(244,132,74,0.38)' : 'rgba(255,244,214,0.35)');
    sunGlow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 44, 0, Math.PI * 2);
    ctx.fill();
    return canvas;
  };

  const applyAtmosphere = (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    preset: ExteriorLightingPreset,
    options?: { isSketchUpWhite?: boolean; sunPosition?: [number, number, number] },
  ) => {
    const isWhite = Boolean(options?.isSketchUpWhite);
    domeMesh.visible = !isWhite;
    if (isWhite) {
      scene.background = new THREE.Color('#FFFFFF');
      scene.environment = null;
      return;
    }

    const skyCanvas = buildSkyCanvas(preset, options?.sunPosition);
    const equirect = new THREE.CanvasTexture(skyCanvas);
    equirect.mapping = THREE.EquirectangularReflectionMapping;
    equirect.colorSpace = THREE.SRGBColorSpace;
    equirect.needsUpdate = true;

    currentTex?.dispose();
    currentTex = equirect;
    domeMat.map = equirect;
    domeMat.needsUpdate = true;
    scene.background = equirect;

    if (!cachedPmrem || cachedPmrem.renderer !== renderer) {
      cachedPmrem?.gen.dispose();
      cachedPmrem = { renderer, gen: new THREE.PMREMGenerator(renderer) };
    }
    const envTarget = cachedPmrem.gen.fromEquirectangular(equirect);
    currentEnv?.dispose();
    currentEnv = envTarget;
    scene.environment = envTarget.texture;
  };

  const dispose = () => {
    domeGeo.dispose();
    domeMat.dispose();
    currentTex?.dispose();
    currentEnv?.dispose();
    cachedPmrem?.gen.dispose();
    cachedPmrem = null;
  };

  return { domeMesh, applyAtmosphere, dispose };
}
