import * as THREE from 'three';
import {
  DOOR_STYLE_CATALOG,
  FURNITURE_STYLE_CATALOG,
  WINDOW_STYLE_CATALOG,
} from '@ai-floor-planner/interop/bridge';
import {
  buildDoorStyleGroup,
  buildFurnitureStyleGroup,
  buildWindowStyleGroup,
} from './procedural-catalog';

const THUMB_W = 180;
const THUMB_H = 135;

const categoryCache = new Map<string, Record<string, string>>();

let sharedRenderer: THREE.WebGLRenderer | null = null;
let sharedScene: THREE.Scene | null = null;
let sharedCamera: THREE.PerspectiveCamera | null = null;

function ensurePhotoBooth(): {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
} | null {
  if (sharedRenderer && sharedScene && sharedCamera) {
    return { renderer: sharedRenderer, scene: sharedScene, camera: sharedCamera };
  }
  if (typeof document === 'undefined') return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_W;
    canvas.height = THUMB_H;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
    renderer.setSize(THUMB_W, THUMB_H, false);
    renderer.setPixelRatio(1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#F8FAFC');

    const hemi = new THREE.HemisphereLight('#FFFFFF', '#CBD5E1', 1.15);
    const key = new THREE.DirectionalLight('#FFFDF8', 1.55);
    key.position.set(3.2, 4.8, 4.0);
    const fill = new THREE.DirectionalLight('#E0ECFF', 0.65);
    fill.position.set(-3.5, 2.2, 2.5);
    const rim = new THREE.DirectionalLight('#FFFFFF', 0.45);
    rim.position.set(0, 3.0, -4.0);

    const catcher = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 28),
      new THREE.MeshBasicMaterial({ color: '#EDF1F6' }),
    );
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.y = -0.005;
    catcher.name = '__booth_static__';

    hemi.name = '__booth_static__';
    key.name = '__booth_static__';
    fill.name = '__booth_static__';
    rim.name = '__booth_static__';

    scene.add(hemi, key, fill, rim, catcher);
    const camera = new THREE.PerspectiveCamera(32, THUMB_W / THUMB_H, 0.05, 60);

    sharedRenderer = renderer;
    sharedScene = scene;
    sharedCamera = camera;
    return { renderer, scene, camera };
  } catch {
    return null;
  }
}

function buildFallbackDataUrl(label: string, accentHex: string): string {
  const c = document.createElement('canvas');
  c.width = THUMB_W;
  c.height = THUMB_H;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, THUMB_W, THUMB_H);
  ctx.fillStyle = '#E2E8F0';
  ctx.beginPath();
  ctx.ellipse(THUMB_W / 2, THUMB_H * 0.78, 56, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accentHex;
  ctx.fillRect(THUMB_W / 2 - 34, THUMB_H / 2 - 28, 68, 54);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(THUMB_W / 2 - 34, THUMB_H / 2 - 28, 68, 54);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label.slice(0, 20), THUMB_W / 2, THUMB_H - 12);
  return c.toDataURL('image/png');
}

function snapGroupThumbnail(
  booth: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera },
  group: THREE.Group,
  elevationAngle: 'front34' | 'iso34',
): string {
  for (let i = booth.scene.children.length - 1; i >= 0; i--) {
    const ch = booth.scene.children[i]!;
    if (ch.name !== '__booth_static__') {
      booth.scene.remove(ch);
    }
  }

  const box = new THREE.Box3().setFromObject(group);
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  if (!box.isEmpty()) {
    box.getCenter(center);
    box.getSize(size);
  } else {
    size.set(1, 1, 1);
  }

  // Rest object cleanly on y = 0 studio floor
  group.position.set(-center.x, -box.min.y, -center.z);
  booth.scene.add(group);

  const maxDim = Math.max(0.5, size.x, size.y, size.z);
  const fovRad = (booth.camera.fov * Math.PI) / 180;
  const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.48;
  const targetY = size.y * 0.48;

  if (elevationAngle === 'front34') {
    booth.camera.position.set(dist * 0.56, targetY + dist * 0.24, dist * 0.92);
  } else {
    booth.camera.position.set(dist * 0.72, targetY + dist * 0.62, dist * 0.78);
  }
  booth.camera.lookAt(0, targetY, 0);
  booth.camera.updateMatrixWorld(true);

  booth.renderer.render(booth.scene, booth.camera);
  const dataUrl = booth.renderer.domElement.toDataURL('image/png');
  booth.scene.remove(group);
  return dataUrl;
}

export function renderCategoryThumbnails(category: string): Record<string, string> {
  const existing = categoryCache.get(category);
  if (existing) return existing;

  const booth = ensurePhotoBooth();
  const out: Record<string, string> = {};

  if (category === 'door') {
    for (const st of DOOR_STYLE_CATALOG) {
      if (!booth) {
        out[st.id] = buildFallbackDataUrl(st.label, '#8F5B34');
        continue;
      }
      const grp = buildDoorStyleGroup({
        styleId: st.id,
        finishId: st.subCategory === 'glass' ? 'charcoal_matte' : 'natural_teak',
        hardwareId: 'brushed_brass',
        widthM: st.subCategory === 'double' || st.subCategory === 'sliding' ? 1.55 : 0.96,
        heightM: 2.08,
        depthM: 0.16,
        openAngleDeg: st.subCategory === 'sliding' ? 28 : 18,
      });
      out[st.id] = snapGroupThumbnail(booth, grp, 'front34');
    }
  } else if (category === 'window') {
    for (const st of WINDOW_STYLE_CATALOG) {
      if (!booth) {
        out[st.id] = buildFallbackDataUrl(st.label, '#334155');
        continue;
      }
      const grp = buildWindowStyleGroup({
        styleId: st.id,
        frameFinishId: 'anodized_black',
        glassTintId: 'blue_green',
        widthM: st.id.includes('panoramic') || st.id.includes('3_track') ? 2.1 : 1.35,
        heightM: 1.35,
        depthM: 0.16,
        mullions: st.id.includes('mullion') || st.id.includes('panoramic'),
      });
      out[st.id] = snapGroupThumbnail(booth, grp, 'front34');
    }
  } else {
    const items = FURNITURE_STYLE_CATALOG.filter((f) => f.category === category);
    for (const st of items) {
      if (!booth) {
        out[st.id] = buildFallbackDataUrl(st.label, '#9B5B34');
        continue;
      }
      const finish =
        category === 'sofa'
          ? 'cognac_leather'
          : category === 'table'
            ? st.id.includes('marble') || st.id.includes('travertine')
              ? 'carrara_marble'
              : 'natural_oak'
            : category === 'bed'
              ? 'warm_linen'
              : category === 'kitchen'
                ? 'carrara_marble'
                : category === 'bathroom'
                  ? 'carrara_marble'
                  : 'natural_oak';
      const grp = buildFurnitureStyleGroup({
        categoryId: st.category,
        styleId: st.id,
        finishId: finish,
        widthM: st.defaultWidthMm / 1000,
        heightM: st.defaultHeightMm / 1000,
        depthM: st.defaultDepthMm / 1000,
      });
      out[st.id] = snapGroupThumbnail(booth, grp, 'iso34');
    }
  }

  categoryCache.set(category, out);
  return out;
}
