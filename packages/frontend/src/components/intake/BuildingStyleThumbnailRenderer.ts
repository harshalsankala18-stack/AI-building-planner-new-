import * as THREE from 'three';
import {
  INDIAN_BUILDING_STYLES,
  type IndianBuildingStyleId,
  type IndianBuildingStyleSpec,
} from '@ai-floor-planner/core';

const THUMB_WIDTH = 240;
const THUMB_HEIGHT = 160;
const THUMB_CACHE = new Map<IndianBuildingStyleId, string>();

let sharedRenderer: THREE.WebGLRenderer | null | undefined;
let webglUnavailable = false;

function getSharedRenderer(): THREE.WebGLRenderer | null {
  if (webglUnavailable || typeof document === 'undefined') return null;
  if (sharedRenderer !== undefined) return sharedRenderer;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_WIDTH;
    canvas.height = THUMB_HEIGHT;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    renderer.setSize(THUMB_WIDTH, THUMB_HEIGHT, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    sharedRenderer = renderer;
    return renderer;
  } catch {
    webglUnavailable = true;
    sharedRenderer = null;
    return null;
  }
}

function disposeGroup(group: THREE.Object3D): void {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      mat.forEach((m) => m.dispose());
    } else if (mat) {
      mat.dispose();
    }
  });
}

function renderCanvas2DFallback(style: IndianBuildingStyleSpec): string {
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = THUMB_WIDTH;
  canvas.height = THUMB_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const sky = ctx.createLinearGradient(0, 0, 0, THUMB_HEIGHT);
  sky.addColorStop(0, '#DCE8F5');
  sky.addColorStop(0.68, '#F2F5F9');
  sky.addColorStop(1, '#DCE5D7');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);

  ctx.fillStyle = '#C7D3C0';
  ctx.fillRect(0, 126, THUMB_WIDTH, 34);

  // Isometric building silhouette using style palette
  const floors = style.podiumLevels > 0 ? 5 : 4;
  const bx = 76;
  const bw = 88;
  const flH = 16;
  const topY = 128 - floors * flH;

  ctx.fillStyle = style.primaryColor;
  ctx.fillRect(bx, topY, bw, floors * flH);
  ctx.fillStyle = style.accentColor;
  ctx.fillRect(bx + bw - 22, topY, 22, floors * flH);

  // Floor slabs + glazing + balconies
  for (let f = 0; f < floors; f++) {
    const y = topY + f * flH;
    ctx.fillStyle = style.slabTrimColor;
    ctx.fillRect(bx - 3, y, bw + 6, 3);
    ctx.fillStyle = style.glassTint;
    ctx.fillRect(bx + 8, y + 4, 24, flH - 6);
    ctx.fillRect(bx + 38, y + 4, 22, flH - 6);
    if (f > 0 && style.balconyStyle !== 'jaali_screened') {
      const shift = style.balconyStyle === 'rotated_trays' && f % 2 === 1 ? 6 : 0;
      ctx.fillStyle = style.slabTrimColor;
      ctx.fillRect(bx - 6 + shift, y + flH - 5, 22, 4);
    }
  }

  // Roof crown
  ctx.fillStyle = style.accentColor;
  if (style.roofStyle === 'pitched_eave') {
    ctx.beginPath();
    ctx.moveTo(bx - 8, topY);
    ctx.lineTo(bx + bw / 2, topY - 14);
    ctx.lineTo(bx + bw + 8, topY);
    ctx.closePath();
    ctx.fill();
  } else if (style.roofStyle === 'pergola_garden') {
    ctx.fillRect(bx + 4, topY - 8, bw - 8, 5);
    ctx.fillStyle = '#4A8B4A';
    ctx.fillRect(bx + 8, topY - 5, bw - 16, 4);
  } else {
    ctx.fillRect(bx - 4, topY - 6, bw + 8, 6);
  }

  return canvas.toDataURL('image/png');
}

function buildMiniatureBuilding(style: IndianBuildingStyleSpec): THREE.Group {
  const root = new THREE.Group();

  const primaryMat = new THREE.MeshStandardMaterial({
    color: style.primaryColor,
    roughness: style.facadeMaterial === 'smooth_stucco' ? 0.35 : 0.72,
    metalness: 0.04,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: style.accentColor,
    roughness: 0.55,
    metalness: 0.12,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: style.slabTrimColor,
    roughness: 0.45,
    metalness: 0.08,
  });
  const frameMat = new THREE.MeshStandardMaterial({
    color: style.frameColor,
    roughness: 0.32,
    metalness: 0.65,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: style.glassTint,
    roughness: 0.08,
    metalness: 0.1,
    transmission: 0.25,
    transparent: true,
    opacity: 0.88,
  });
  const greeneryMat = new THREE.MeshStandardMaterial({
    color: '#4D8B4C',
    roughness: 0.85,
  });
  const groundMat = new THREE.MeshStandardMaterial({
    color: '#D5DEC9',
    roughness: 0.9,
  });

  // Plinth / Ground Pad
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.22, 7.6), groundMat);
  plinth.position.y = -0.11;
  root.add(plinth);

  const shape = style.recommendedMassingShape;
  const levels = style.podiumLevels > 0 ? 6 : 5;
  const levelH = 0.85;
  const baseW = shape === 'curved_arc' ? 5.6 : 5.2;
  const baseD = shape === 'l_shape' || shape === 'u_shape' ? 4.4 : 3.6;

  // Stilt or Podium Base
  const podium = new THREE.Mesh(new THREE.BoxGeometry(baseW + 0.5, 0.7, baseD + 0.4), accentMat);
  podium.position.y = 0.35;
  root.add(podium);

  // Typical Floors
  for (let i = 0; i < levels; i++) {
    const yCenter = 0.7 + i * levelH + levelH / 2;
    const isTop = i === levels - 1;

    if (shape === 'curved_arc') {
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(baseW * 0.48, baseW * 0.5, levelH - 0.08, 20, 1, false, -0.7, 1.4),
        primaryMat,
      );
      body.position.set(0, yCenter, -0.3);
      root.add(body);
    } else {
      const floorBox = new THREE.Mesh(new THREE.BoxGeometry(baseW, levelH - 0.09, baseD), primaryMat);
      floorBox.position.y = yCenter;
      root.add(floorBox);

      if (shape === 'l_shape' || shape === 'u_shape' || shape === 't_shape') {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(1.7, levelH - 0.09, 1.5), accentMat);
        wing.position.set(baseW / 2 + 0.55, yCenter, shape === 'l_shape' ? -baseD / 4 : 0);
        root.add(wing);
      }
      if (shape === 'u_shape' || shape === 'h_shape' || shape === 'cruciform_plus') {
        const wing2 = new THREE.Mesh(new THREE.BoxGeometry(1.6, levelH - 0.09, 1.5), accentMat);
        wing2.position.set(-baseW / 2 - 0.5, yCenter, 0);
        root.add(wing2);
      }
    }

    // Horizontal Slab Band
    const slab = new THREE.Mesh(new THREE.BoxGeometry(baseW + 0.24, 0.09, baseD + 0.22), trimMat);
    slab.position.y = 0.7 + (i + 1) * levelH - 0.04;
    root.add(slab);

    // Front Glazing Windows
    for (let w = -1; w <= 1; w++) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(1.15, levelH * 0.56, 0.08), glassMat);
      win.position.set(w * 1.55, yCenter + 0.03, baseD / 2 + 0.03);
      root.add(win);
    }

    // Style-specific Balconies
    const altShift = style.balconyStyle === 'rotated_trays' || style.balconyStyle === 'staggered_planted'
      ? (i % 2 === 0 ? -0.95 : 0.95)
      : 0;
    if (style.balconyStyle === 'sky_deck' && !isTop) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.09, 0.95), trimMat);
      deck.position.set(0, yCenter - levelH / 2 + 0.05, baseD / 2 + 0.48);
      root.add(deck);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.28, 0.05), glassMat);
      rail.position.set(0, yCenter - levelH / 2 + 0.24, baseD / 2 + 0.92);
      root.add(rail);
    } else if (style.balconyStyle !== 'recessed_sitout') {
      const bal = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.72), trimMat);
      bal.position.set(altShift, yCenter - levelH / 2 + 0.04, baseD / 2 + 0.36);
      root.add(bal);
      const guard = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.26, 0.04), glassMat);
      guard.position.set(altShift, yCenter - levelH / 2 + 0.21, baseD / 2 + 0.7);
      root.add(guard);
      if (style.balconyStyle === 'staggered_planted') {
        const planter = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.18, 0.26), greeneryMat);
        planter.position.set(altShift, yCenter - levelH / 2 + 0.16, baseD / 2 + 0.54);
        root.add(planter);
      }
    }
  }

  // Louvers / Vertical Fins / Jaali Screens
  if (style.louverStyle !== 'none') {
    const finCount = style.louverStyle === 'cnc_jaali' || style.louverStyle === 'terracotta_screen' ? 6 : 4;
    const totalH = levels * levelH;
    for (let f = 0; f < finCount; f++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, totalH, 0.28), frameMat);
      fin.position.set(-baseW * 0.42 + f * (baseW * 0.17), 0.7 + totalH / 2, baseD / 2 + 0.15);
      root.add(fin);
    }
  }

  // Roofline Crown
  const roofY = 0.7 + levels * levelH;
  if (style.roofStyle === 'pitched_eave') {
    const eave = new THREE.Mesh(new THREE.ConeGeometry(baseW * 0.72, 1.05, 4), accentMat);
    eave.rotation.y = Math.PI / 4;
    eave.position.y = roofY + 0.48;
    root.add(eave);
  } else if (style.roofStyle === 'art_deco_crown' || style.roofStyle === 'classical_cornice') {
    const step1 = new THREE.Mesh(new THREE.BoxGeometry(baseW + 0.38, 0.22, baseD + 0.36), trimMat);
    step1.position.y = roofY + 0.11;
    root.add(step1);
    const step2 = new THREE.Mesh(new THREE.BoxGeometry(baseW * 0.62, 0.36, baseD * 0.62), accentMat);
    step2.position.y = roofY + 0.38;
    root.add(step2);
  } else if (style.roofStyle === 'pergola_garden' || style.roofStyle === 'club_deck') {
    const perg = new THREE.Mesh(new THREE.BoxGeometry(baseW * 0.85, 0.08, baseD * 0.75), frameMat);
    perg.position.y = roofY + 0.45;
    root.add(perg);
    const turf = new THREE.Mesh(new THREE.BoxGeometry(baseW * 0.82, 0.12, baseD * 0.72), greeneryMat);
    turf.position.y = roofY + 0.07;
    root.add(turf);
  } else {
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(baseW + 0.18, 0.24, baseD + 0.18), trimMat);
    parapet.position.y = roofY + 0.12;
    root.add(parapet);
  }

  // Flanking trees for scale
  for (const sx of [-baseW * 0.68, baseW * 0.68]) {
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), greeneryMat);
    crown.position.set(sx, 0.75, baseD * 0.35);
    root.add(crown);
  }

  return root;
}

/**
 * Renders or retrieves cached 240×160 photoreal isometric thumbnail dataURL for any
 * of the 24 Indian building architectural styles using one shared offscreen WebGLRenderer.
 */
export function renderBuildingStyleThumbnail(styleId: IndianBuildingStyleId): string {
  const cached = THUMB_CACHE.get(styleId);
  if (cached) return cached;

  const style = INDIAN_BUILDING_STYLES.find((s) => s.id === styleId) ?? INDIAN_BUILDING_STYLES[0]!;
  const renderer = getSharedRenderer();
  if (!renderer) {
    const fallback = renderCanvas2DFallback(style);
    if (fallback) THUMB_CACHE.set(styleId, fallback);
    return fallback;
  }

  try {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#EDF2F7');

    const camera = new THREE.PerspectiveCamera(34, THUMB_WIDTH / THUMB_HEIGHT, 0.1, 100);
    camera.position.set(7.4, 5.4, 8.2);
    camera.lookAt(0, 2.3, 0);

    const hemi = new THREE.HemisphereLight('#FFFFFF', '#CBD5E1', 1.25);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight('#FFF5E1', 2.1);
    sun.position.set(9, 14, 7);
    scene.add(sun);
    const rim = new THREE.DirectionalLight('#BFDBFE', 0.65);
    rim.position.set(-7, 5, -6);
    scene.add(rim);

    const model = buildMiniatureBuilding(style);
    scene.add(model);
    renderer.render(scene, camera);

    const dataUrl = renderer.domElement.toDataURL('image/png');
    disposeGroup(model);
    THUMB_CACHE.set(styleId, dataUrl);
    return dataUrl;
  } catch {
    webglUnavailable = true;
    const fallback = renderCanvas2DFallback(style);
    if (fallback) THUMB_CACHE.set(styleId, fallback);
    return fallback;
  }
}

export function getCachedStyleThumbnailCount(): number {
  return THUMB_CACHE.size;
}
