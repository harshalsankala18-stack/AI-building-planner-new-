import * as THREE from 'three';
import {
  getDoorHardwareMaterial,
  getDoorPBRMaterial,
  getFurniturePBRMaterial,
  getWindowFrameMaterial,
  getWindowGlassMaterial,
} from '../materials/pbr-library';

export function inferFurnitureCategory(kindOrLabel?: string): string {
  const s = (kindOrLabel || '').toLowerCase();
  if (/sofa|sectional|loveseat|daybed|couch/.test(s)) return 'sofa';
  if (/bed|mattress/.test(s)) return 'bed';
  if (/wardrobe|closet|tv_console|console|credenza|bookshelf|media|sideboard|cabinet|study_desk|desk/.test(s)) {
    return 'wardrobe';
  }
  if (/kitchen|counter|island|stove|cooktop|oven|fridge|refrigerator|washing|pantry/.test(s)) return 'kitchen';
  if (/toilet|wc|basin|vanity|shower|tub|bath|sink/.test(s)) return 'bathroom';
  if (/chair|armchair|stool|pouf|ottoman/.test(s)) return 'chair';
  if (/table|dining|coffee|bistro/.test(s)) return 'table';
  if (/lamp|light|pendant|chandelier|fan|sconce|rug|plant|planter|art|mirror|pedestal/.test(s)) {
    return 'lighting_decor';
  }
  return 'sofa';
}

export function getDefaultFurnitureStyleForKind(kindOrLabel?: string): {
  id: string;
  defaultWidthMm: number;
  defaultDepthMm: number;
  defaultHeightMm: number;
} {
  const s = (kindOrLabel || '').toLowerCase();
  const cat = inferFurnitureCategory(s);
  if (cat === 'sofa') {
    if (s.includes('l_sectional') || s.includes('sectional')) return { id: 'sofa_l_sectional_modern', defaultWidthMm: 2600, defaultDepthMm: 1650, defaultHeightMm: 780 };
    if (s.includes('2seater')) return { id: 'sofa_2seater_loveseat', defaultWidthMm: 1600, defaultDepthMm: 880, defaultHeightMm: 780 };
    return { id: 'sofa_3seater_tuxedo', defaultWidthMm: 2200, defaultDepthMm: 920, defaultHeightMm: 780 };
  }
  if (cat === 'table') {
    if (s.includes('coffee')) return { id: 'table_coffee_round_travertine', defaultWidthMm: 950, defaultDepthMm: 950, defaultHeightMm: 400 };
    if (s.includes('round')) return { id: 'table_round_marble_pedestal', defaultWidthMm: 1350, defaultDepthMm: 1350, defaultHeightMm: 750 };
    return { id: 'table_rect_6seat_oak', defaultWidthMm: 1850, defaultDepthMm: 950, defaultHeightMm: 750 };
  }
  if (cat === 'chair') {
    if (s.includes('armchair')) return { id: 'chair_accent_boucle', defaultWidthMm: 780, defaultDepthMm: 780, defaultHeightMm: 760 };
    return { id: 'chair_wishbone_wood', defaultWidthMm: 560, defaultDepthMm: 540, defaultHeightMm: 780 };
  }
  if (cat === 'bed') {
    if (s.includes('single')) return { id: 'bed_twin_single', defaultWidthMm: 1050, defaultDepthMm: 2000, defaultHeightMm: 940 };
    return { id: 'bed_upholstered_tufted_king', defaultWidthMm: 1950, defaultDepthMm: 2150, defaultHeightMm: 1180 };
  }
  if (cat === 'wardrobe') {
    if (s.includes('tv') || s.includes('console')) return { id: 'storage_floating_tv_console', defaultWidthMm: 1800, defaultDepthMm: 450, defaultHeightMm: 520 };
    return { id: 'wardrobe_sliding_glass', defaultWidthMm: 1800, defaultDepthMm: 620, defaultHeightMm: 2150 };
  }
  if (cat === 'kitchen') {
    if (s.includes('fridge')) return { id: 'kitchen_tall_appliance_tower', defaultWidthMm: 900, defaultDepthMm: 650, defaultHeightMm: 2100 };
    return { id: 'kitchen_l_shape_quartz', defaultWidthMm: 2200, defaultDepthMm: 1600, defaultHeightMm: 900 };
  }
  if (cat === 'bathroom') {
    if (s.includes('wc') || s.includes('toilet')) return { id: 'bath_wall_hung_wc', defaultWidthMm: 420, defaultDepthMm: 560, defaultHeightMm: 450 };
    if (s.includes('shower')) return { id: 'bath_walkin_glass_shower', defaultWidthMm: 1100, defaultDepthMm: 950, defaultHeightMm: 2100 };
    return { id: 'bath_floating_double_vanity', defaultWidthMm: 1400, defaultDepthMm: 520, defaultHeightMm: 820 };
  }
  if (s.includes('rug')) return { id: 'decor_woven_area_rug', defaultWidthMm: 2400, defaultDepthMm: 1700, defaultHeightMm: 30 };
  if (s.includes('plant')) return { id: 'decor_fiddle_leaf_plant', defaultWidthMm: 520, defaultDepthMm: 520, defaultHeightMm: 1450 };
  if (s.includes('pendant') || s.includes('light') || s.includes('fan')) {
    return { id: 'decor_globe_chandelier', defaultWidthMm: 780, defaultDepthMm: 780, defaultHeightMm: 560 };
  }
  return { id: 'sofa_3seater_tuxedo', defaultWidthMm: 2200, defaultDepthMm: 920, defaultHeightMm: 780 };
}

const sharedGeoCache = new Map<string, THREE.BufferGeometry>();

function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const key = `box:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}`;
  let g = sharedGeoCache.get(key);
  if (!g) {
    g = new THREE.BoxGeometry(Math.max(0.01, w), Math.max(0.01, h), Math.max(0.01, d));
    sharedGeoCache.set(key, g);
  }
  return g;
}

function cylGeo(rTop: number, rBot: number, h: number, segs = 16): THREE.BufferGeometry {
  const key = `cyl:${rTop.toFixed(3)}:${rBot.toFixed(3)}:${h.toFixed(3)}:${segs}`;
  let g = sharedGeoCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(Math.max(0.005, rTop), Math.max(0.005, rBot), Math.max(0.01, h), segs);
    sharedGeoCache.set(key, g);
  }
  return g;
}

function sphereGeo(r: number, wSeg = 16, hSeg = 12): THREE.BufferGeometry {
  const key = `sph:${r.toFixed(3)}:${wSeg}:${hSeg}`;
  let g = sharedGeoCache.get(key);
  if (!g) {
    g = new THREE.SphereGeometry(Math.max(0.01, r), wSeg, hSeg);
    sharedGeoCache.set(key, g);
  }
  return g;
}

function makeMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  return m;
}

const DARK_METAL = new THREE.MeshStandardMaterial({ color: '#1F242B', roughness: 0.35, metalness: 0.8 });
const WARM_WOOD_LEG = new THREE.MeshStandardMaterial({ color: '#6E472B', roughness: 0.48, metalness: 0.05 });
const PORCELAIN_MAT = new THREE.MeshStandardMaterial({ color: '#F6F5F0', roughness: 0.16, metalness: 0.04 });
const BRASS_ACCENT = new THREE.MeshStandardMaterial({ color: '#CCA65A', roughness: 0.25, metalness: 0.88 });
const PLANT_LEAF_MAT = new THREE.MeshStandardMaterial({ color: '#3B6F3E', roughness: 0.62, metalness: 0.02 });
const OLIVE_LEAF_MAT = new THREE.MeshStandardMaterial({ color: '#557B48', roughness: 0.60, metalness: 0.02 });
const TERRA_PLANTER_MAT = new THREE.MeshStandardMaterial({ color: '#C6B8A6', roughness: 0.72, metalness: 0.03 });
const CHROME_MAT = new THREE.MeshStandardMaterial({ color: '#D3D9DF', roughness: 0.18, metalness: 0.92 });
const TV_SCREEN_MAT = new THREE.MeshStandardMaterial({ color: '#0E1217', roughness: 0.08, metalness: 0.35 });
const THROW_ACCENT_MAT = new THREE.MeshStandardMaterial({ color: '#B57B5A', roughness: 0.86, metalness: 0.0 });
const CUSHION_ACCENT_MAT = new THREE.MeshStandardMaterial({ color: '#D8C7B2', roughness: 0.82, metalness: 0.0 });
const BOOK_COVER_A = new THREE.MeshStandardMaterial({ color: '#2F3E46', roughness: 0.55, metalness: 0.05 });
const BOOK_COVER_B = new THREE.MeshStandardMaterial({ color: '#8C6D53', roughness: 0.55, metalness: 0.05 });
const WARM_GLOW_MAT = new THREE.MeshStandardMaterial({
  color: '#FFF4DC',
  emissive: new THREE.Color('#FFD28A'),
  emissiveIntensity: 1.45,
  roughness: 0.28,
});

/**
 * Builds distinct multi-part 3D geometry for ALL 24 Stage T Door styles.
 */
export function buildDoorStyleGroup(params: {
  styleId?: string;
  finishId?: string;
  hardwareId?: string;
  widthM: number;
  heightM: number;
  depthM?: number;
  openAngleDeg?: number;
  flipSwing?: boolean;
  colorHex?: string;
}): THREE.Group {
  const {
    styleId = 'flush_modern',
    finishId = 'natural_teak',
    hardwareId = 'brushed_brass',
    widthM,
    heightM,
    depthM = 0.16,
    openAngleDeg = 0,
    flipSwing = false,
    colorHex,
  } = params;

  const group = new THREE.Group();
  const leafMat = getDoorPBRMaterial(finishId, styleId, colorHex);
  const frameMat = getDoorPBRMaterial(finishId, 'flush_modern', colorHex);
  const hwMat = getDoorHardwareMaterial(hardwareId);
  const glassMat = getWindowGlassMaterial('clear');
  const frostedMat = getWindowGlassMaterial('frosted_privacy');

  const jt = 0.05;
  const fDepth = Math.max(0.09, depthM);
  const innerW = Math.max(0.5, widthM - jt * 2);
  const innerH = Math.max(0.85, heightM - jt);
  const slabT = 0.046;

  // Outer Jambs + Head + Threshold
  group.add(makeMesh(boxGeo(jt, heightM, fDepth), frameMat, -widthM / 2 + jt / 2, 0, 0));
  group.add(makeMesh(boxGeo(jt, heightM, fDepth), frameMat, widthM / 2 - jt / 2, 0, 0));
  group.add(makeMesh(boxGeo(widthM, jt, fDepth), frameMat, 0, heightM / 2 - jt / 2, 0));
  group.add(makeMesh(boxGeo(widthM, 0.022, fDepth + 0.02), DARK_METAL, 0, -heightM / 2 + 0.011, 0));

  const addLeafContent = (
    leafGroup: THREE.Group,
    lw: number,
    lh: number,
    isLeftLeaf: boolean,
  ) => {
    const s = styleId;
    const isGlassStyle =
      s === 'full_frameless_glass' ||
      s === 'steel_grid_crittall' ||
      s === 'sliding_2_track_glass' ||
      s === 'sliding_3_track_panoramic' ||
      s === 'french_double_glass';
    const isHalfGlass = s === 'half_glass_frosted';
    const isVision = s === 'vision_strip_office';

    if (s === 'full_frameless_glass') {
      leafGroup.add(makeMesh(boxGeo(lw, lh, 0.016), glassMat, 0, 0, 0));
      leafGroup.add(makeMesh(boxGeo(0.08, 0.04, 0.03), hwMat, -lw / 2 + 0.05, lh / 2 - 0.03, 0));
      leafGroup.add(makeMesh(boxGeo(0.08, 0.04, 0.03), hwMat, -lw / 2 + 0.05, -lh / 2 + 0.03, 0));
    } else if (isGlassStyle) {
      const stile = s === 'steel_grid_crittall' ? 0.035 : 0.085;
      const borderMat = s === 'steel_grid_crittall' ? DARK_METAL : leafMat;
      leafGroup.add(makeMesh(boxGeo(stile, lh, slabT), borderMat, -lw / 2 + stile / 2, 0, 0));
      leafGroup.add(makeMesh(boxGeo(stile, lh, slabT), borderMat, lw / 2 - stile / 2, 0, 0));
      leafGroup.add(makeMesh(boxGeo(lw, stile, slabT), borderMat, 0, lh / 2 - stile / 2, 0));
      const kickH = s === 'french_double_glass' ? 0.34 : stile;
      leafGroup.add(makeMesh(boxGeo(lw, kickH, slabT), borderMat, 0, -lh / 2 + kickH / 2, 0));
      const gH = Math.max(0.4, lh - stile - kickH);
      const gY = -lh / 2 + kickH + gH / 2;
      leafGroup.add(makeMesh(boxGeo(Math.max(0.15, lw - stile * 2), gH, 0.014), glassMat, 0, gY, 0));
      // Muntin grid lines
      const cols = s === 'steel_grid_crittall' ? 3 : 2;
      const rows = s === 'steel_grid_crittall' ? 4 : 3;
      for (let c = 1; c < cols; c++) {
        const mx = -lw / 2 + (lw * c) / cols;
        leafGroup.add(makeMesh(boxGeo(0.022, gH, slabT * 0.72), borderMat, mx, gY, 0));
      }
      for (let r = 1; r < rows; r++) {
        const my = -lh / 2 + kickH + (gH * r) / rows;
        leafGroup.add(makeMesh(boxGeo(lw - stile * 2, 0.022, slabT * 0.72), borderMat, 0, my, 0));
      }
    } else if (isHalfGlass) {
      leafGroup.add(makeMesh(boxGeo(lw, lh * 0.45, slabT), leafMat, 0, -lh * 0.275, 0));
      leafGroup.add(makeMesh(boxGeo(0.08, lh * 0.55, slabT), leafMat, -lw / 2 + 0.04, lh * 0.225, 0));
      leafGroup.add(makeMesh(boxGeo(0.08, lh * 0.55, slabT), leafMat, lw / 2 - 0.04, lh * 0.225, 0));
      leafGroup.add(makeMesh(boxGeo(lw, 0.08, slabT), leafMat, 0, lh / 2 - 0.04, 0));
      leafGroup.add(makeMesh(boxGeo(lw - 0.16, lh * 0.47, 0.016), frostedMat, 0, lh * 0.21, 0));
    } else if (s === 'shoji_lattice_slider') {
      leafGroup.add(makeMesh(boxGeo(0.05, lh, slabT), leafMat, -lw / 2 + 0.025, 0, 0));
      leafGroup.add(makeMesh(boxGeo(0.05, lh, slabT), leafMat, lw / 2 - 0.025, 0, 0));
      leafGroup.add(makeMesh(boxGeo(lw, 0.05, slabT), leafMat, 0, lh / 2 - 0.025, 0));
      leafGroup.add(makeMesh(boxGeo(lw, 0.05, slabT), leafMat, 0, -lh / 2 + 0.025, 0));
      leafGroup.add(makeMesh(boxGeo(lw - 0.1, lh - 0.1, 0.012), frostedMat, 0, 0, 0));
      for (let i = 1; i <= 3; i++) {
        leafGroup.add(makeMesh(boxGeo(0.018, lh - 0.08, slabT * 0.8), leafMat, -lw / 2 + (lw * i) / 4, 0, 0));
      }
      for (let j = 1; j <= 5; j++) {
        leafGroup.add(makeMesh(boxGeo(lw - 0.08, 0.018, slabT * 0.8), leafMat, 0, -lh / 2 + (lh * j) / 6, 0));
      }
    } else {
      // Solid core slab with style reliefs
      leafGroup.add(makeMesh(boxGeo(lw, lh, slabT), leafMat, 0, 0, 0));

      if (s === 'panel_2_classic' || s === 'double_grand_panelled' || s === 'double_teak_carved' || s === 'arched_double_entry') {
        const pw = Math.max(0.18, lw - 0.24);
        leafGroup.add(makeMesh(boxGeo(pw, lh * 0.34, slabT + 0.022), leafMat, 0, lh * 0.20, 0));
        leafGroup.add(makeMesh(boxGeo(pw, lh * 0.34, slabT + 0.022), leafMat, 0, -lh * 0.22, 0));
      } else if (s === 'panel_4_heritage') {
        const pw = (lw - 0.26) / 2;
        for (const px of [-lw / 4 + 0.02, lw / 4 - 0.02]) {
          leafGroup.add(makeMesh(boxGeo(pw, lh * 0.33, slabT + 0.02), leafMat, px, lh * 0.21, 0));
          leafGroup.add(makeMesh(boxGeo(pw, lh * 0.33, slabT + 0.02), leafMat, px, -lh * 0.22, 0));
        }
      } else if (s === 'panel_6_colonial') {
        const pw = (lw - 0.26) / 2;
        for (const px of [-lw / 4 + 0.02, lw / 4 - 0.02]) {
          for (const py of [lh * 0.30, 0.02, -lh * 0.28]) {
            leafGroup.add(makeMesh(boxGeo(pw, lh * 0.22, slabT + 0.02), leafMat, px, py, 0));
          }
        }
      } else if (s === 'vertical_fluted_slats') {
        const slats = 9;
        for (let i = 0; i < slats; i++) {
          const sx = -lw * 0.40 + (lw * 0.80 * i) / Math.max(1, slats - 1);
          leafGroup.add(makeMesh(boxGeo(0.026, lh * 0.90, slabT + 0.028), leafMat, sx, 0, 0));
        }
      } else if (s === 'louvered_ventilated') {
        for (let i = -5; i <= 5; i++) {
          leafGroup.add(makeMesh(boxGeo(lw - 0.22, 0.03, slabT + 0.024), leafMat, 0, i * (lh * 0.075), 0, 0.32, 0, 0));
        }
      } else if (s === 'double_barn_track') {
        // Bold X-brace cross bucks for unmistakable barn door look
        leafGroup.add(makeMesh(boxGeo(lw * 0.88, 0.06, slabT + 0.024), leafMat, 0, lh * 0.32, 0));
        leafGroup.add(makeMesh(boxGeo(lw * 0.88, 0.06, slabT + 0.024), leafMat, 0, -lh * 0.32, 0));
        leafGroup.add(makeMesh(boxGeo(lw * 0.95, 0.055, slabT + 0.024), leafMat, 0, 0, 0, 0, 0, 0.65));
        leafGroup.add(makeMesh(boxGeo(lw * 0.95, 0.055, slabT + 0.024), leafMat, 0, 0, 0, 0, 0, -0.65));
      } else if (isVision) {
        leafGroup.add(makeMesh(boxGeo(0.18, lh * 0.64, slabT + 0.018), glassMat, lw * 0.2, 0.05, 0));
      } else if (s === 'dutch_split_door') {
        leafGroup.add(makeMesh(boxGeo(lw, 0.026, slabT + 0.022), hwMat, 0, -0.02, 0));
      } else if (s === 'fire_rated_flush_steel') {
        leafGroup.add(makeMesh(boxGeo(lw * 0.72, 0.045, slabT + 0.04), CHROME_MAT, 0, -0.05, slabT * 0.6));
      }
    }

    // Handle / Hardware
    const hx = isLeftLeaf ? lw / 2 - 0.09 : -lw / 2 + 0.09;
    const isPullBar = s.includes('sliding') || s.includes('pivot') || s === 'full_frameless_glass' || s === 'double_barn_track';
    if (isPullBar) {
      leafGroup.add(makeMesh(cylGeo(0.012, 0.012, Math.min(0.44, lh * 0.38), 12), hwMat, hx, 0.02, slabT * 0.85));
      leafGroup.add(makeMesh(cylGeo(0.012, 0.012, Math.min(0.44, lh * 0.38), 12), hwMat, hx, 0.02, -slabT * 0.85));
    } else {
      leafGroup.add(makeMesh(boxGeo(0.11, 0.024, 0.032), hwMat, hx + (isLeftLeaf ? -0.04 : 0.04), -0.02, slabT * 0.8));
      leafGroup.add(makeMesh(boxGeo(0.11, 0.024, 0.032), hwMat, hx + (isLeftLeaf ? -0.04 : 0.04), -0.02, -slabT * 0.8));
      leafGroup.add(makeMesh(cylGeo(0.022, 0.022, slabT + 0.02, 12), hwMat, hx, -0.02, 0, Math.PI / 2, 0, 0));
    }
  };

  const isDouble =
    styleId.startsWith('double_') ||
    styleId === 'french_double_glass' ||
    styleId === 'arched_double_entry' ||
    styleId === 'sliding_2_track_glass' ||
    styleId === 'sliding_3_track_panoramic' ||
    styleId === 'shoji_lattice_slider' ||
    styleId === 'bifold_2_leaf' ||
    styleId === 'accordion_multi_fold' ||
    widthM >= 1.28;

  const isSliding = styleId.includes('slide') || styleId.includes('sliding') || styleId.includes('barn') || styleId.includes('accordion');

  // Arched header for arched_double_entry (fits strictly inside heightM)
  if (styleId === 'arched_double_entry') {
    group.add(makeMesh(cylGeo(innerW * 0.44, innerW * 0.44, fDepth * 0.6, 20), glassMat, 0, heightM * 0.28, 0, Math.PI / 2, 0, 0));
  }

  // Overhead track rail for barn/pocket/3-track panoramic sliders
  if (styleId === 'double_barn_track' || styleId === 'single_pocket_slide' || styleId === 'sliding_3_track_panoramic') {
    group.add(makeMesh(boxGeo(widthM + 0.16, 0.045, fDepth * 0.65), hwMat, 0, heightM / 2 - 0.025, slabT * 0.65));
  }

  const rad = ((Math.max(0, Math.min(90, openAngleDeg)) * Math.PI) / 180) * (flipSwing ? -1 : 1);

  if (styleId === 'sliding_3_track_panoramic') {
    const panelW = innerW / 3 + 0.03;
    for (let i = 0; i < 3; i++) {
      const panelG = new THREE.Group();
      addLeafContent(panelG, panelW, innerH, i === 0);
      panelG.position.set(-innerW / 3 + i * (innerW / 3), -jt / 2, (i - 1) * 0.038);
      group.add(panelG);
    }
  } else if (styleId === 'bifold_2_leaf' || styleId === 'accordion_multi_fold') {
    const foldAngle = 0.38;
    const lw = innerW / 2;
    const g1 = new THREE.Group();
    addLeafContent(g1, lw, innerH, true);
    g1.position.set(-innerW / 4, -jt / 2, Math.sin(foldAngle) * lw * 0.35);
    g1.rotation.y = foldAngle;
    const g2 = new THREE.Group();
    addLeafContent(g2, lw, innerH, false);
    g2.position.set(innerW / 4, -jt / 2, Math.sin(foldAngle) * lw * 0.35);
    g2.rotation.y = -foldAngle;
    group.add(g1, g2);
  } else if (isDouble) {
    const lw = innerW / 2 - 0.004;
    if (isSliding) {
      const leftG = new THREE.Group();
      addLeafContent(leftG, lw * 1.02, innerH, true);
      leftG.position.set(-innerW / 4 - (openAngleDeg / 90) * (lw * 0.6), -jt / 2, 0.022);
      const rightG = new THREE.Group();
      addLeafContent(rightG, lw * 1.02, innerH, false);
      rightG.position.set(innerW / 4 + (openAngleDeg / 90) * (lw * 0.6), -jt / 2, -0.022);
      group.add(leftG, rightG);
    } else {
      // Hinged double leaves rotating about outer jambs
      const leftPivot = new THREE.Group();
      leftPivot.position.set(-innerW / 2, -jt / 2, 0);
      leftPivot.rotation.y = rad;
      const leftMeshHolder = new THREE.Group();
      leftMeshHolder.position.set(lw / 2, 0, 0);
      addLeafContent(leftMeshHolder, lw, innerH, true);
      leftPivot.add(leftMeshHolder);

      const rightPivot = new THREE.Group();
      rightPivot.position.set(innerW / 2, -jt / 2, 0);
      rightPivot.rotation.y = -rad;
      const rightMeshHolder = new THREE.Group();
      rightMeshHolder.position.set(-lw / 2, 0, 0);
      addLeafContent(rightMeshHolder, lw, innerH, false);
      rightPivot.add(rightMeshHolder);
      group.add(leftPivot, rightPivot);
    }
  } else {
    if (isSliding) {
      const leafG = new THREE.Group();
      addLeafContent(leafG, innerW, innerH, true);
      leafG.position.set((openAngleDeg / 90) * (innerW * 0.72), -jt / 2, 0.016);
      group.add(leafG);
    } else {
      const hingeX = flipSwing ? innerW / 2 : -innerW / 2;
      const pivot = new THREE.Group();
      pivot.position.set(hingeX, -jt / 2, 0);
      pivot.rotation.y = rad;
      const holder = new THREE.Group();
      holder.position.set(flipSwing ? -innerW / 2 : innerW / 2, 0, 0);
      addLeafContent(holder, innerW, innerH, !flipSwing);
      pivot.add(holder);
      group.add(pivot);
    }
  }

  return group;
}

/**
 * Builds distinct multi-part 3D geometry for ALL 12 Stage T Window styles.
 */
export function buildWindowStyleGroup(params: {
  styleId?: string;
  frameFinishId?: string;
  glassTintId?: string;
  widthM: number;
  heightM: number;
  depthM?: number;
  mullions?: boolean;
  colorHex?: string;
}): THREE.Group {
  const {
    styleId = 'single_casement',
    frameFinishId = 'anodized_black',
    glassTintId = 'clear',
    widthM,
    heightM,
    depthM = 0.16,
    mullions = false,
    colorHex,
  } = params;

  const group = new THREE.Group();
  const frameMat = getWindowFrameMaterial(frameFinishId, colorHex);
  const glassMat = getWindowGlassMaterial(glassTintId);
  const ft = 0.048;
  const fDepth = Math.max(0.10, depthM);
  const iw = Math.max(0.3, widthM - ft * 2);
  const ih = Math.max(0.3, heightM - ft * 2);

  // Outer perimeter frame
  group.add(makeMesh(boxGeo(ft, heightM, fDepth), frameMat, -widthM / 2 + ft / 2, 0, 0));
  group.add(makeMesh(boxGeo(ft, heightM, fDepth), frameMat, widthM / 2 - ft / 2, 0, 0));
  group.add(makeMesh(boxGeo(widthM, ft, fDepth), frameMat, 0, heightM / 2 - ft / 2, 0));
  group.add(makeMesh(boxGeo(widthM, ft, fDepth), frameMat, 0, -heightM / 2 + ft / 2, 0));
  // Exterior Sill projection
  group.add(makeMesh(boxGeo(widthM + 0.06, 0.028, fDepth + 0.06), frameMat, 0, -heightM / 2 - 0.008, 0.015));

  if (styleId === 'bay_projection') {
    const proj = 0.34;
    const bayBox = new THREE.Group();
    bayBox.add(makeMesh(boxGeo(iw * 0.72, ih, 0.018), glassMat, 0, 0, proj));
    bayBox.add(makeMesh(boxGeo(iw * 0.72, 0.04, 0.045), frameMat, 0, ih / 2 - 0.02, proj));
    bayBox.add(makeMesh(boxGeo(iw * 0.72, 0.04, 0.045), frameMat, 0, -ih / 2 + 0.02, proj));
    const sideW = Math.hypot(iw * 0.14, proj);
    const sideAngle = Math.atan2(proj, iw * 0.14);
    bayBox.add(makeMesh(boxGeo(sideW, ih, 0.016), glassMat, -iw * 0.43, 0, proj * 0.5, 0, sideAngle, 0));
    bayBox.add(makeMesh(boxGeo(sideW, ih, 0.016), glassMat, iw * 0.43, 0, proj * 0.5, 0, -sideAngle, 0));
    group.add(bayBox);
    return group;
  }

  if (styleId === 'louvered_ventilator') {
    const blades = 7;
    for (let i = 0; i < blades; i++) {
      const y = -ih * 0.4 + (ih * 0.8 * i) / (blades - 1);
      group.add(makeMesh(boxGeo(iw, 0.028, 0.09), glassMat, 0, y, 0, 0.42, 0, 0));
    }
    return group;
  }

  if (styleId === 'awning_top_hung') {
    const sash = makeMesh(boxGeo(iw - 0.04, ih - 0.04, 0.02), glassMat, 0, 0, 0.08, -0.22, 0, 0);
    group.add(sash);
    group.add(makeMesh(boxGeo(iw, 0.032, 0.04), frameMat, 0, 0, 0.05));
    return group;
  }

  // Standard or Multi-track Glass + Mullions
  const tracks = styleId === 'sliding_3_track' || styleId === 'floor_to_ceiling_panoramic' ? 3 : styleId === 'sliding_2_track' || styleId === 'double_casement' || styleId === 'corner_wrap_window' ? 2 : 1;
  if (tracks > 1) {
    const panelW = iw / tracks;
    for (let i = 0; i < tracks; i++) {
      const px = -iw / 2 + panelW * (i + 0.5);
      const pz = (i % 2 === 0 ? 1 : -1) * 0.018;
      group.add(makeMesh(boxGeo(panelW - 0.02, ih, 0.014), glassMat, px, 0, pz));
      if (i > 0) {
        group.add(makeMesh(boxGeo(0.032, ih, fDepth * 0.72), frameMat, -iw / 2 + panelW * i, 0, 0));
      }
    }
  } else {
    group.add(makeMesh(boxGeo(iw, ih, 0.014), glassMat, 0, 0, 0));
  }

  if (styleId === 'arched_top_window') {
    group.add(makeMesh(cylGeo(widthM * 0.45, widthM * 0.45, fDepth * 0.7, 20), frameMat, 0, heightM / 2 + 0.04, 0, Math.PI / 2, 0, 0));
  }

  if (mullions || styleId === 'french_mullion' || styleId === 'floor_to_ceiling_panoramic' || styleId === 'corner_wrap_window') {
    const cols = styleId === 'french_mullion' ? 3 : 2;
    const rows = styleId === 'french_mullion' ? 3 : 2;
    for (let c = 1; c < cols; c++) {
      group.add(makeMesh(boxGeo(0.022, ih, fDepth * 0.55), frameMat, -iw / 2 + (iw * c) / cols, 0, 0));
    }
    for (let r = 1; r < rows; r++) {
      group.add(makeMesh(boxGeo(iw, 0.022, fDepth * 0.55), frameMat, 0, -ih / 2 + (ih * r) / rows, 0));
    }
  }

  if (styleId === 'corner_wrap_window') {
    group.add(makeMesh(boxGeo(0.04, heightM, 0.45), glassMat, widthM / 2 + 0.02, 0, 0.22));
    group.add(makeMesh(boxGeo(ft, heightM, ft), frameMat, widthM / 2 + 0.02, 0, 0.44));
  }

  return group;
}

/**
 * Builds distinct multi-part parametric 3D geometry for ALL 80 Furniture styles
 * across 8 categories cleanly fitted inside `[widthM, heightM, depthM]`.
 */
export function buildFurnitureStyleGroup(params: {
  categoryId: string;
  styleId: string;
  finishId?: string;
  colorHex?: string;
  widthM: number;
  heightM: number;
  depthM: number;
  cutawayMode?: boolean;
}): THREE.Group {
  const { categoryId, styleId, finishId = 'warm_linen', colorHex, widthM, heightM, depthM, cutawayMode = false } = params;
  const g = new THREE.Group();
  const mainMat = getFurniturePBRMaterial(finishId, colorHex);
  const woodMat = WARM_WOOD_LEG;
  const w = Math.max(0.25, widthM);
  const h = Math.max(0.04, heightM);
  const d = Math.max(0.25, depthM);

  if (categoryId === 'sofa') {
    const legH = styleId === 'sofa_japandi_low' ? 0.04 : 0.14;
    const seatH = styleId === 'sofa_modular_pit' ? 0.36 : 0.28;
    // Legs
    if (styleId === 'sofa_midcentury_wood' || styleId === 'sofa_3seater_tuxedo') {
      for (const lx of [-w / 2 + 0.08, w / 2 - 0.08]) {
        for (const lz of [-d / 2 + 0.08, d / 2 - 0.08]) {
          g.add(makeMesh(cylGeo(0.022, 0.014, legH, 8), woodMat, lx, legH / 2, lz));
        }
      }
    }
    // Main Seat Base
    g.add(makeMesh(boxGeo(w * 0.96, seatH, d * 0.72), mainMat, 0, legH + seatH / 2, -d * 0.12));
    // Backrest
    const backH = Math.max(0.32, h - legH - seatH);
    g.add(makeMesh(boxGeo(w * 0.96, backH, 0.16), mainMat, 0, legH + seatH + backH / 2 - 0.05, -d * 0.42));
    // Style variations with unmistakable silhouette contrast
    if (styleId === 'sofa_l_sectional_modern' || styleId === 'sofa_u_shape_lounge') {
      g.add(makeMesh(boxGeo(w * 0.36, seatH, d * 0.96), mainMat, -w * 0.30, legH + seatH / 2, 0));
      if (styleId === 'sofa_u_shape_lounge') {
        g.add(makeMesh(boxGeo(w * 0.32, seatH, d * 0.96), mainMat, w * 0.32, legH + seatH / 2, 0));
      }
      g.add(makeMesh(boxGeo(0.28, 0.24, 0.14), PORCELAIN_MAT, -w * 0.30, legH + seatH + 0.12, -d * 0.26, 0, 0.25, 0));
    } else if (styleId === 'sofa_curved_boucle') {
      g.add(makeMesh(cylGeo(w * 0.45, w * 0.47, seatH * 1.15, 22), mainMat, 0, legH + seatH / 2, 0.04));
      for (let seg = -2; seg <= 2; seg++) {
        const ang = seg * 0.34;
        const bx = Math.sin(ang) * (w * 0.38);
        const bz = -Math.cos(ang) * (d * 0.36) + 0.04;
        g.add(makeMesh(boxGeo(w * 0.22, backH, 0.16), mainMat, bx, legH + seatH + backH / 2 - 0.04, bz, 0, -ang, 0));
      }
    } else if (styleId !== 'sofa_chaise_daybed') {
      // Sculpted linear cushions & squared tuxedo arms
      const armH = seatH + 0.24;
      g.add(makeMesh(boxGeo(0.14, armH, d * 0.76), mainMat, -w * 0.44, legH + armH / 2, -d * 0.1));
      g.add(makeMesh(boxGeo(0.14, armH, d * 0.76), mainMat, w * 0.44, legH + armH / 2, -d * 0.1));
      for (let cIdx = -1; cIdx <= 1; cIdx++) {
        g.add(makeMesh(boxGeo(w * 0.24, 0.09, d * 0.56), mainMat, cIdx * (w * 0.26), legH + seatH + 0.04, -d * 0.08));
      }
    }
    if (styleId === 'sofa_chesterfield_tufted') {
      for (let i = -2; i <= 2; i++) {
        g.add(makeMesh(sphereGeo(0.035, 8, 8), BRASS_ACCENT, i * (w * 0.16), legH + seatH + 0.18, -d * 0.33));
      }
    }
    // Layered Accent Throw Pillows + Folded Sofa Blanket (game-ready living realism)
    const seatTopY = legH + seatH + 0.07;
    g.add(makeMesh(boxGeo(0.32, 0.28, 0.11), CUSHION_ACCENT_MAT, -w * 0.31, seatTopY + 0.11, -d * 0.22, -0.18, 0.32, 0.06));
    g.add(makeMesh(boxGeo(0.30, 0.26, 0.11), THROW_ACCENT_MAT, w * 0.31, seatTopY + 0.10, -d * 0.22, -0.18, -0.28, -0.06));
    if (styleId !== 'sofa_curved_boucle') {
      g.add(makeMesh(boxGeo(0.36, 0.035, d * 0.52), THROW_ACCENT_MAT, w * 0.22, seatTopY - 0.02, -d * 0.05));
    }
    return g;
  }

  if (categoryId === 'table') {
    const topT = 0.055;
    const isCoffee = styleId.includes('coffee');
    const isRound = styleId.includes('round') || styleId.includes('drum') || styleId.includes('oval') || styleId.includes('nested');
    if (styleId === 'table_coffee_fluted_drum') {
      g.add(makeMesh(cylGeo(w * 0.45, w * 0.45, h, 20), mainMat, 0, h / 2, 0));
      g.add(makeMesh(cylGeo(0.14, 0.14, 0.02, 16), CUSHION_ACCENT_MAT, -w * 0.1, h + 0.01, 0.04));
      g.add(makeMesh(cylGeo(0.05, 0.07, 0.16, 12), PORCELAIN_MAT, -w * 0.1, h + 0.09, 0.04));
      return g;
    }
    if (isRound) {
      const rx = w * 0.48;
      const top = makeMesh(cylGeo(rx, rx, topT, 24), styleId.includes('glass') ? getWindowGlassMaterial('clear') : mainMat, 0, h - topT / 2, 0);
      if (styleId.includes('oval')) top.scale.z = d / w;
      g.add(top);
      // Fluted central pedestal column
      const pedH = h - topT;
      g.add(makeMesh(cylGeo(rx * 0.25, rx * 0.35, pedH, 16), woodMat, 0, pedH / 2, 0));
      for (let r = 0; r < 6; r++) {
        const a = (r * Math.PI * 2) / 6;
        g.add(makeMesh(cylGeo(0.032, 0.04, pedH * 0.92, 8), woodMat, Math.cos(a) * rx * 0.24, pedH / 2, Math.sin(a) * rx * 0.24));
      }
      if (styleId === 'table_coffee_nested_dual') {
        g.add(makeMesh(cylGeo(rx * 0.65, rx * 0.65, topT * 0.9, 20), BRASS_ACCENT, w * 0.28, h * 0.72, d * 0.16));
      }
      if (isCoffee) {
        g.add(makeMesh(boxGeo(0.24, 0.025, 0.18), BOOK_COVER_A, -rx * 0.22, h + 0.012, 0.02, 0, 0.2, 0));
        g.add(makeMesh(boxGeo(0.20, 0.022, 0.16), BOOK_COVER_B, -rx * 0.22, h + 0.035, 0.02, 0, 0.05, 0));
        g.add(makeMesh(cylGeo(0.045, 0.06, 0.14, 12), TERRA_PLANTER_MAT, rx * 0.18, h + 0.07, -0.04));
      } else {
        g.add(makeMesh(cylGeo(0.14, 0.09, 0.07, 16), PORCELAIN_MAT, 0, h + 0.035, 0));
      }
    } else {
      const topMat = styleId.includes('glass') ? getWindowGlassMaterial('clear') : mainMat;
      g.add(makeMesh(boxGeo(w, topT, d), topMat, 0, h - topT / 2, 0));
      const legMat = styleId.includes('brass') ? BRASS_ACCENT : woodMat;
      for (const lx of [-w / 2 + 0.07, w / 2 - 0.07]) {
        for (const lz of [-d / 2 + 0.07, d / 2 - 0.07]) {
          g.add(makeMesh(boxGeo(0.055, h - topT, 0.055), legMat, lx, (h - topT) / 2, lz));
        }
      }
      if (!isCoffee && w >= 1.35) {
        // Tuck proportional upholstered dining chairs + ceramic centerpiece
        g.add(makeMesh(cylGeo(0.16, 0.16, 0.02, 18), CUSHION_ACCENT_MAT, 0, h + 0.01, 0));
        g.add(makeMesh(cylGeo(0.055, 0.075, 0.18, 12), PORCELAIN_MAT, 0, h + 0.10, 0));
        g.add(makeMesh(sphereGeo(0.09, 10, 8), OLIVE_LEAF_MAT, 0, h + 0.22, 0));
        for (const cx of [-w * 0.28, 0, w * 0.28]) {
          for (const sideZ of [-1, 1]) {
            const cz = sideZ * (d * 0.56);
            for (const lx of [-0.15, 0.15]) {
              for (const lz of [-0.15, 0.15]) {
                g.add(makeMesh(cylGeo(0.016, 0.012, 0.42, 6), woodMat, cx + lx, 0.21, cz + lz));
              }
            }
            g.add(makeMesh(boxGeo(0.39, 0.055, 0.39), CUSHION_ACCENT_MAT, cx, 0.44, cz));
            g.add(makeMesh(boxGeo(0.39, 0.34, 0.05), mainMat, cx, 0.64, cz + sideZ * 0.17));
          }
        }
      }
      if (isCoffee) {
        g.add(makeMesh(boxGeo(w * 0.84, 0.025, d * 0.74), woodMat, 0, 0.12, 0));
        g.add(makeMesh(boxGeo(0.24, 0.026, 0.18), BOOK_COVER_A, -w * 0.18, h + 0.013, 0.02, 0, 0.15, 0));
        g.add(makeMesh(cylGeo(0.12, 0.12, 0.018, 16), PORCELAIN_MAT, w * 0.18, h + 0.009, -0.02));
        g.add(makeMesh(cylGeo(0.04, 0.055, 0.13, 12), BRASS_ACCENT, w * 0.18, h + 0.075, -0.02));
      }
    }
    return g;
  }

  if (categoryId === 'chair') {
    if (styleId === 'chair_ottoman_pouf') {
      g.add(makeMesh(cylGeo(w * 0.48, w * 0.44, h, 20), mainMat, 0, h / 2, 0));
      return g;
    }
    const seatY = styleId === 'chair_bar_stool_high' ? h * 0.68 : h * 0.48;
    const legH = seatY - 0.04;
    for (const lx of [-w * 0.36, w * 0.36]) {
      for (const lz of [-d * 0.36, d * 0.36]) {
        g.add(makeMesh(cylGeo(0.02, 0.015, legH, 8), styleId.includes('cantilever') || styleId.includes('bar') ? CHROME_MAT : woodMat, lx, legH / 2, lz));
      }
    }
    g.add(makeMesh(boxGeo(w * 0.82, 0.07, d * 0.78), mainMat, 0, seatY, 0));
    const backH = h - seatY;
    g.add(makeMesh(boxGeo(w * 0.82, backH, 0.08), mainMat, 0, seatY + backH / 2, -d * 0.35));
    if (styleId === 'chair_accent_boucle' || styleId === 'chair_wingback_lounge' || styleId === 'chair_swivel_barrel') {
      g.add(makeMesh(boxGeo(0.08, backH * 0.65, d * 0.7), mainMat, -w * 0.38, seatY + backH * 0.3, 0));
      g.add(makeMesh(boxGeo(0.08, backH * 0.65, d * 0.7), mainMat, w * 0.38, seatY + backH * 0.3, 0));
    }
    return g;
  }

  if (categoryId === 'bed') {
    const baseH = styleId === 'bed_platform_low_oak' ? 0.24 : styleId === 'bed_storage_box' ? 0.42 : 0.32;
    g.add(makeMesh(boxGeo(w, baseH, d * 0.94), woodMat, 0, baseH / 2, 0.03));
    // Plush mattress + folded crisp duvet + knitted bed runner throw
    g.add(makeMesh(boxGeo(w * 0.94, 0.24, d * 0.88), PORCELAIN_MAT, 0, baseH + 0.12, 0.04));
    g.add(makeMesh(boxGeo(w * 0.95, 0.07, d * 0.62), mainMat, 0, baseH + 0.23, d * 0.16));
    g.add(makeMesh(boxGeo(w * 0.96, 0.03, d * 0.24), THROW_ACCENT_MAT, 0, baseH + 0.27, d * 0.31));
    // 4 Staggered layered pillows (rear sleeping shams + front contrast cushions)
    g.add(makeMesh(boxGeo(w * 0.38, 0.12, 0.34), PORCELAIN_MAT, -w * 0.22, baseH + 0.29, -d * 0.30, 0.15, 0, 0));
    g.add(makeMesh(boxGeo(w * 0.30, 0.11, 0.24), CUSHION_ACCENT_MAT, -w * 0.21, baseH + 0.33, -d * 0.21, 0.35, 0, 0));
    if (styleId !== 'bed_twin_single') {
      g.add(makeMesh(boxGeo(w * 0.38, 0.12, 0.34), PORCELAIN_MAT, w * 0.22, baseH + 0.29, -d * 0.30, 0.15, 0, 0));
      g.add(makeMesh(boxGeo(w * 0.30, 0.11, 0.24), CUSHION_ACCENT_MAT, w * 0.21, baseH + 0.33, -d * 0.21, 0.35, 0, 0));
    }
    // Headboard + fluted vertical panels + twin warm bedside table lamps
    const hbH = Math.max(0.55, h - baseH);
    g.add(makeMesh(boxGeo(w + (styleId === 'bed_wingback_velvet' ? 0.16 : 0.28), hbH, 0.11), mainMat, 0, baseH + hbH / 2 - 0.1, -d * 0.44));
    for (let i = -3; i <= 3; i++) {
      g.add(makeMesh(boxGeo(0.03, hbH * 0.82, 0.025), woodMat, i * (w * 0.12), baseH + hbH / 2 - 0.08, -d * 0.38));
    }
    for (const sideX of [-w * 0.56, w * 0.56]) {
      g.add(makeMesh(cylGeo(0.08, 0.09, 0.05, 12), BRASS_ACCENT, sideX, baseH + 0.18, -d * 0.34));
      g.add(makeMesh(cylGeo(0.015, 0.015, 0.22, 8), BRASS_ACCENT, sideX, baseH + 0.29, -d * 0.34));
      g.add(makeMesh(cylGeo(0.11, 0.14, 0.18, 16), WARM_GLOW_MAT, sideX, baseH + 0.45, -d * 0.34));
    }
    if (styleId === 'bed_canopy_four_poster') {
      for (const px of [-w * 0.47, w * 0.47]) {
        for (const pz of [-d * 0.45, d * 0.45]) {
          g.add(makeMesh(boxGeo(0.06, h, 0.06), woodMat, px, h / 2, pz));
        }
      }
      g.add(makeMesh(boxGeo(w, 0.06, 0.06), woodMat, 0, h - 0.03, -d * 0.45));
      g.add(makeMesh(boxGeo(w, 0.06, 0.06), woodMat, 0, h - 0.03, d * 0.45));
    }
    if (styleId === 'bed_floating_led_base') {
      g.add(makeMesh(boxGeo(w * 0.92, 0.04, d * 0.84), WARM_GLOW_MAT, 0, 0.05, 0.03));
    }
    return g;
  }

  if (categoryId === 'wardrobe') {
    if (styleId.includes('desk')) {
      g.add(makeMesh(boxGeo(w, 0.05, d), woodMat, 0, h * 0.96, 0));
      for (const lx of [-w * 0.44, w * 0.44]) {
        for (const lz of [-d * 0.42, d * 0.42]) {
          g.add(makeMesh(boxGeo(0.045, h * 0.94, 0.045), DARK_METAL, lx, h * 0.47, lz));
        }
      }
      // Laptop + glowing desk lamp
      g.add(makeMesh(boxGeo(0.32, 0.015, 0.22), CHROME_MAT, -0.05, h + 0.008, 0.06));
      g.add(makeMesh(boxGeo(0.32, 0.20, 0.014), TV_SCREEN_MAT, -0.05, h + 0.11, -0.05, -0.18, 0, 0));
      g.add(makeMesh(cylGeo(0.06, 0.07, 0.03, 12), BRASS_ACCENT, w * 0.34, h + 0.015, -d * 0.25));
      g.add(makeMesh(cylGeo(0.014, 0.014, 0.34, 8), BRASS_ACCENT, w * 0.34, h + 0.18, -d * 0.25));
      g.add(makeMesh(cylGeo(0.09, 0.11, 0.10, 14), WARM_GLOW_MAT, w * 0.32, h + 0.34, -d * 0.18));
      return g;
    }
    if (styleId.includes('tv_console') || styleId.includes('credenza')) {
      const credenzaH = Math.min(0.48, h * 0.72);
      const maxTotalH = cutawayMode ? 1.24 : 1.88;
      const panelH = Math.max(0.54, Math.min(cutawayMode ? 0.72 : 1.05, maxTotalH - credenzaH - 0.04));
      const panelCenterY = credenzaH + 0.04 + panelH / 2;
      g.userData.isTvFeatureWall = true;
      g.add(makeMesh(boxGeo(w, credenzaH, d), mainMat, 0, credenzaH / 2, 0));
      g.add(makeMesh(boxGeo(w * 0.92, credenzaH * 0.34, 0.04), DARK_METAL, 0, credenzaH * 0.52, d * 0.51));
      // Brass drawer pulls + fluted oak backing + mounted TV + warm LED halo glow (capped <= 1.24m in cutaway)
      for (const hx of [-w * 0.28, w * 0.28]) {
        g.add(makeMesh(boxGeo(0.18, 0.016, 0.025), BRASS_ACCENT, hx, credenzaH * 0.78, d * 0.52));
      }
      g.add(makeMesh(boxGeo(w * 0.82, panelH, 0.035), woodMat, 0, panelCenterY, -d * 0.38));
      g.add(makeMesh(boxGeo(w * 0.72, panelH * 0.86, 0.018), WARM_GLOW_MAT, 0, panelCenterY, -d * 0.35));
      g.add(makeMesh(boxGeo(w * 0.68, panelH * 0.78, 0.03), TV_SCREEN_MAT, 0, panelCenterY, -d * 0.32));
      g.add(makeMesh(cylGeo(0.06, 0.08, 0.14, 12), PORCELAIN_MAT, w * 0.34, credenzaH + 0.07, 0.04));
      return g;
    }
    g.add(makeMesh(boxGeo(w, h, d), mainMat, 0, h / 2, 0));
    g.add(makeMesh(boxGeo(w + 0.03, 0.05, d + 0.03), woodMat, 0, h - 0.025, 0));
    const doorCols = styleId.includes('4door') ? 4 : styleId.includes('3door') ? 3 : 2;
    for (let c = 1; c < doorCols; c++) {
      const mx = -w / 2 + (w * c) / doorCols;
      g.add(makeMesh(boxGeo(0.025, h * 0.94, 0.025), DARK_METAL, mx, h / 2, d / 2 + 0.01));
      g.add(makeMesh(boxGeo(0.018, 0.42, 0.028), BRASS_ACCENT, mx - 0.045, h * 0.48, d / 2 + 0.02));
    }
    if (styleId === 'wardrobe_sliding_glass' || styleId === 'wardrobe_mirrored_front') {
      g.add(makeMesh(boxGeo(w * 0.94, h * 0.92, 0.02), getWindowGlassMaterial('solar_grey'), 0, h / 2, d / 2 + 0.01));
    }
    return g;
  }

  if (categoryId === 'kitchen') {
    if (styleId === 'kitchen_tall_appliance_tower') {
      g.add(makeMesh(boxGeo(w, h, d), CHROME_MAT, 0, h / 2, 0));
      g.add(makeMesh(boxGeo(0.025, h * 0.92, 0.02), DARK_METAL, 0, h / 2, d / 2 + 0.012));
      g.add(makeMesh(boxGeo(0.022, h * 0.38, 0.035), DARK_METAL, -0.055, h * 0.62, d / 2 + 0.022));
      g.add(makeMesh(boxGeo(0.022, h * 0.38, 0.035), DARK_METAL, 0.055, h * 0.62, d / 2 + 0.022));
      return g;
    }
    if (styleId === 'kitchen_open_bar_peninsula' || styleId === 'kitchen_breakfast_peninsula' || styleId === 'kitchen_island_breakfast') {
      g.add(makeMesh(boxGeo(w * 0.96, h - 0.05, d * 0.72), mainMat, 0, (h - 0.05) / 2, -d * 0.1));
      g.add(makeMesh(boxGeo(w + 0.06, 0.055, d + 0.06), getFurniturePBRMaterial('carrara_marble'), 0, h - 0.028, 0));
      g.add(makeMesh(cylGeo(0.11, 0.08, 0.09, 14), PORCELAIN_MAT, 0, h + 0.045, 0));
      for (const sx of [-w * 0.26, w * 0.26]) {
        g.add(makeMesh(cylGeo(0.18, 0.18, 0.05, 14), DARK_METAL, sx, 0.65, d * 0.45));
        g.add(makeMesh(cylGeo(0.03, 0.04, 0.64, 8), DARK_METAL, sx, 0.32, d * 0.45));
      }
      return g;
    }
    g.add(makeMesh(boxGeo(w, h - 0.05, d * 0.94), mainMat, 0, (h - 0.05) / 2, 0));
    // Stone Countertop + Marble Backsplash + Upper Frosted Glass Cabinets + Under-Cabinet LED Strip + Chimney Hood
    g.add(makeMesh(boxGeo(w + 0.04, 0.05, d + 0.04), getFurniturePBRMaterial('carrara_marble'), 0, h - 0.025, 0));
    g.add(makeMesh(boxGeo(w, 0.55, 0.03), getFurniturePBRMaterial('carrara_marble'), 0, h + 0.275, -d * 0.46));
    // Upper modular cabinets + warm LED strip beneath
    g.add(makeMesh(boxGeo(w * 0.62, 0.56, 0.34), getWindowGlassMaterial('solar_grey'), w * 0.17, h + 0.84, -d * 0.28));
    g.add(makeMesh(boxGeo(w * 0.62, 0.022, 0.08), WARM_GLOW_MAT, w * 0.17, h + 0.55, -d * 0.36));
    // Chimney Hood above hob
    g.add(makeMesh(boxGeo(0.64, 0.07, 0.44), CHROME_MAT, -w * 0.22, h + 0.72, -d * 0.12));
    g.add(makeMesh(boxGeo(0.24, 0.48, 0.22), CHROME_MAT, -w * 0.22, h + 0.98, -d * 0.20));
    // Drawer reveal brass pulls
    for (const dx of [-w * 0.26, 0, w * 0.26]) {
      g.add(makeMesh(boxGeo(0.16, 0.015, 0.02), BRASS_ACCENT, dx, h * 0.72, d * 0.48));
      g.add(makeMesh(boxGeo(0.16, 0.015, 0.02), BRASS_ACCENT, dx, h * 0.36, d * 0.48));
    }
    // Hob + burner rings / Sink + arched brass gooseneck faucet
    g.add(makeMesh(boxGeo(0.56, 0.02, 0.42), DARK_METAL, -w * 0.22, h + 0.01, 0));
    g.add(makeMesh(boxGeo(0.46, 0.02, 0.38), CHROME_MAT, w * 0.22, h + 0.01, 0));
    g.add(makeMesh(cylGeo(0.015, 0.015, 0.26, 8), BRASS_ACCENT, w * 0.22, h + 0.13, -0.14));
    g.add(makeMesh(boxGeo(0.022, 0.022, 0.12), BRASS_ACCENT, w * 0.22, h + 0.26, -0.09));
    if (styleId === 'kitchen_l_shape_quartz' || styleId === 'kitchen_u_shape_chef') {
      g.add(makeMesh(boxGeo(0.62, h - 0.05, d), mainMat, -w * 0.35, (h - 0.05) / 2, d * 0.25));
    }
    return g;
  }

  if (categoryId === 'bathroom') {
    if (styleId.includes('shower')) {
      g.add(makeMesh(boxGeo(w, 0.06, d), PORCELAIN_MAT, 0, 0.03, 0));
      g.add(makeMesh(boxGeo(w, h * 0.94, 0.016), getWindowGlassMaterial('clear'), 0, h * 0.5, d / 2 - 0.02));
      g.add(makeMesh(boxGeo(0.016, h * 0.94, d), getWindowGlassMaterial('clear'), w / 2 - 0.02, h * 0.5, 0));
      g.add(makeMesh(cylGeo(0.11, 0.11, 0.02, 16), CHROME_MAT, 0, h * 0.92, -d * 0.25));
      return g;
    }
    if (styleId === 'bath_freestanding_tub') {
      g.add(makeMesh(cylGeo(w * 0.48, w * 0.42, h, 24), PORCELAIN_MAT, 0, h / 2, 0));
      return g;
    }
    if (styleId.includes('wc') || styleId.includes('toilet')) {
      g.add(makeMesh(boxGeo(w * 0.92, h * 0.85, d * 0.32), PORCELAIN_MAT, 0, h * 0.425, -d * 0.34));
      g.add(makeMesh(cylGeo(w * 0.42, w * 0.32, h * 0.56, 18), PORCELAIN_MAT, 0, h * 0.28, d * 0.12));
      return g;
    }
    // Floating vanity + marble top + vessel basin + brass tap + backlit halo LED mirror
    g.add(makeMesh(boxGeo(w, h * 0.58, d), mainMat, 0, h * 0.62, 0));
    g.add(makeMesh(boxGeo(w + 0.03, 0.05, d + 0.03), getFurniturePBRMaterial('carrara_marble'), 0, h * 0.92, 0));
    g.add(makeMesh(cylGeo(0.20, 0.16, 0.12, 18), PORCELAIN_MAT, 0, h * 0.99, 0.02));
    g.add(makeMesh(cylGeo(0.015, 0.015, 0.16, 8), BRASS_ACCENT, 0, h + 0.05, -d * 0.28));
    g.add(makeMesh(cylGeo(0.38, 0.38, 0.02, 24), WARM_GLOW_MAT, 0, h + 0.58, -d * 0.47, Math.PI / 2, 0, 0));
    g.add(makeMesh(cylGeo(0.35, 0.35, 0.026, 24), getWindowGlassMaterial('solar_grey'), 0, h + 0.58, -d * 0.45, Math.PI / 2, 0, 0));
    return g;
  }

  // Lighting & Decor
  if (styleId.includes('rug')) {
    g.add(makeMesh(boxGeo(w, 0.018, d), CUSHION_ACCENT_MAT, 0, 0.009, 0));
    g.add(makeMesh(boxGeo(w * 0.92, 0.024, d * 0.90), mainMat, 0, 0.013, 0));
    return g;
  }
  if (styleId.includes('plant') || styleId.includes('planter')) {
    // Ribbed ceramic pot + woody stems + layered organic botanical foliage clusters (no lollipops!)
    g.add(makeMesh(cylGeo(w * 0.34, w * 0.25, h * 0.34, 16), TERRA_PLANTER_MAT, 0, h * 0.17, 0));
    g.add(makeMesh(cylGeo(w * 0.36, w * 0.34, h * 0.05, 16), PORCELAIN_MAT, 0, h * 0.34, 0));
    for (const [sx, sz, tiltZ, heightRatio] of [
      [0, 0, 0.06, 0.62],
      [-w * 0.08, w * 0.06, -0.18, 0.52],
      [w * 0.09, -w * 0.05, 0.20, 0.48],
    ] as const) {
      g.add(makeMesh(cylGeo(0.014, 0.022, h * heightRatio, 7), woodMat, sx * 0.4, h * (0.34 + heightRatio * 0.42), sz * 0.4, sz * 0.4, 0, tiltZ));
      for (let li = 0; li < 4; li++) {
        const a = li * 1.57 + sx * 8;
        const leafY = h * (0.48 + (li % 3) * 0.16);
        g.add(makeMesh(
          boxGeo(w * 0.36, 0.018, w * 0.22),
          li % 2 === 0 ? PLANT_LEAF_MAT : OLIVE_LEAF_MAT,
          sx + Math.cos(a) * w * 0.18,
          leafY,
          sz + Math.sin(a) * w * 0.18,
          0.35 * Math.sin(a),
          a,
          0.35 * Math.cos(a),
        ));
      }
    }
    return g;
  }
  if (styleId.includes('pendant') || styleId.includes('chandelier') || styleId.includes('lamp')) {
    g.add(makeMesh(cylGeo(0.022, 0.022, h * 0.55, 10), BRASS_ACCENT, 0, h * 0.52, 0));
    g.add(makeMesh(boxGeo(w * 0.72, 0.025, 0.025), BRASS_ACCENT, 0, h * 0.28, 0));
    for (const gx of [-w * 0.28, 0, w * 0.28]) {
      g.add(makeMesh(sphereGeo(Math.min(w, h) * 0.16, 16, 12), WARM_GLOW_MAT, gx, h * 0.22, 0));
    }
    return g;
  }
  // Art / Mirror / Pedestal
  g.add(makeMesh(boxGeo(w, h, d), mainMat, 0, h / 2, 0));
  return g;
}
