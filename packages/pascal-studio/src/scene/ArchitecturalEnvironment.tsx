import React, { useMemo, useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PMREMGenerator as WebGPUPMREMGenerator } from 'three/webgpu';
import { EffectComposer, RenderPass, EffectPass, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { getLevelElevations, useScene } from '@pascal-app/core';
import { SceneGroundReplacement, useViewer } from '@pascal-app/viewer';
import {
  createProceduralStuccoBumpTexture,
  createProceduralGrassTexture,
  createProceduralPavingTexture,
  createSkyDomeTextureForPreset,
  buildEquirectForPreset,
  type LightingPresetName,
} from './procedural-textures';
import {
  getFloorPBRMaterial,
  getWallPBRMaterial,
  getDoorPBRMaterial,
  getDoorHardwareMaterial,
  getWindowFrameMaterial,
  getWindowGlassMaterial,
  getFurniturePBRMaterial,
  resolveRoomFloorMaterial,
  resolveRoomWallMaterial,
  INTERIOR_THEMES,
  type InteriorThemeId,
} from '../materials/pbr-library';
import { studioStageStore, useStudioStageStore } from './studio-stage-store';

function emitStageSBridgeEvent(payload: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent('stage-s-bridge-emit', { detail: payload }));
}

function resolvePascalNodeIdFromObject(
  obj: THREE.Object3D | null,
  nodes: Record<string, any>,
): { nodeId: string; node: any; isZoneFloor: boolean } | null {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (cur.userData?.isZoneFloor && typeof cur.userData?.nodeId === 'string' && nodes[cur.userData.nodeId]) {
      return { nodeId: cur.userData.nodeId, node: nodes[cur.userData.nodeId], isZoneFloor: true };
    }
    const uid = typeof cur.userData?.nodeId === 'string' ? cur.userData.nodeId : null;
    if (uid && nodes[uid]) {
      return { nodeId: uid, node: nodes[uid], isZoneFloor: false };
    }
    if (cur.name && nodes[cur.name]) {
      return { nodeId: cur.name, node: nodes[cur.name], isZoneFloor: false };
    }
    cur = cur.parent;
  }
  return null;
}

function pointInPoly2D(px: number, pz: number, poly: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0];
    const zi = poly[i]![1];
    const xj = poly[j]![0];
    const zj = poly[j]![1];
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Room Floor Plates Subcomponent (Stage S):
 * Merges floor plates by resolved PBR material ID (~5-7 draw calls total for 50 FPS)
 * while resolving exact clicked/hovered rooms via 2D point-in-polygon hit coordinate lookup.
 */
export const RoomFloorPlates: React.FC = () => {
  const nodes = useScene((s) => s.nodes);
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const levelMode = useViewer((v) => v.levelMode);
  const customizationVersion = useStudioStageStore((s) => s.customizationVersion);

  const buildingTheme = useMemo(() => {
    const bldg = Object.values(nodes).find((n: any) => n && n.type === 'building') as any;
    return bldg?.metadata?.interiorTheme as string | undefined;
  }, [nodes, customizationVersion]);

  const floorPlates = useMemo(() => {
    const plates: Array<{
      id: string;
      levelElevation: number;
      shape: THREE.Shape;
      explicitFloor?: string;
      roomType: string;
      levelId: string;
    }> = [];

    const sortedLevels = Object.values(nodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const pascalLevelElevs = getLevelElevations(nodes);
    const levelElevMap = new Map<string, number>();
    sortedLevels.forEach((lvl: any, idx: number) => {
      const base = pascalLevelElevs.get(lvl.id)?.baseY ?? 0;
      const explodedOffset = levelMode === 'exploded' ? idx * 2.2 : 0;
      levelElevMap.set(lvl.id, base + explodedOffset);
    });

    for (const node of Object.values(nodes)) {
      if ((node as any).type !== 'zone') continue;
      const zone = node as any;
      if (!Array.isArray(zone.polygon) || zone.polygon.length < 3) continue;

      const levelElevation = levelElevMap.get(zone.parentId) ?? pascalLevelElevs.get(zone.parentId)?.baseY ?? 0;

      const shape = new THREE.Shape();
      zone.polygon.forEach((pt: [number, number], idx: number) => {
        if (idx === 0) shape.moveTo(pt[0], -pt[1]);
        else shape.lineTo(pt[0], -pt[1]);
      });
      shape.closePath();

      plates.push({
        id: zone.id,
        levelElevation,
        shape,
        explicitFloor: zone.metadata?.floorMaterial as string | undefined,
        roomType: String(zone.metadata?.type || zone.name || 'living'),
        levelId: zone.parentId,
      });
    }

    return plates;
  }, [nodes, levelMode]);

  const visiblePlates = useMemo(() => {
    if (levelMode === 'solo' && selectedLevelId) {
      return floorPlates.filter((p) => p.levelId === selectedLevelId);
    }
    return floorPlates;
  }, [floorPlates, levelMode, selectedLevelId]);

  const mergedBatches = useMemo(() => {
    const byMatId = new Map<string, THREE.BufferGeometry[]>();
    for (const plate of visiblePlates) {
      const liveZone = (nodes[plate.id] as any) ?? {};
      const matId = resolveRoomFloorMaterial(
        plate.roomType,
        liveZone.metadata?.floorMaterial ?? plate.explicitFloor,
        buildingTheme,
      );
      const g = new THREE.ShapeGeometry(plate.shape);
      g.rotateX(-Math.PI / 2);
      g.translate(0, plate.levelElevation + 0.005, 0);
      const list = byMatId.get(matId) ?? [];
      list.push(g);
      byMatId.set(matId, list);
    }
    const out: Array<{ matId: string; geometry: THREE.BufferGeometry }> = [];
    for (const [matId, geos] of byMatId.entries()) {
      const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
      if (merged) out.push({ matId, geometry: merged });
    }
    return out;
  }, [visiblePlates, nodes, buildingTheme, customizationVersion]);

  return (
    <group name="RoomFloorPlates">
      {mergedBatches.map((batch) => (
        <mesh
          key={batch.matId}
          name={`zone-floor-${batch.matId}`}
          geometry={batch.geometry}
          material={getFloorPBRMaterial(batch.matId)}
          receiveShadow
          userData={{
            isZoneFloor: true,
            floorKind: batch.matId,
          }}
        />
      ))}
    </group>
  );
};

interface N8AOPostProcessingProps {
  composerRef: React.MutableRefObject<EffectComposer | null>;
}

function isHardwareWebGLRenderer(gl: any): boolean {
  if (!gl || Boolean(gl?.isWebGPURenderer) || !(gl instanceof THREE.WebGLRenderer)) {
    return false;
  }
  try {
    const ctx = gl.getContext?.();
    if (!ctx) return false;
    const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
    const rendererStr = String(
      dbg ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER) ?? '',
    );
    if (/swiftshader|llvmpipe|mesa offscreen|software|microsoft basic render/i.test(rendererStr)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const N8AOComposerRunner: React.FC<N8AOPostProcessingProps> = ({ composerRef }) => {
  const { gl, scene, camera, size } = useThree();
  const activeRef = useRef(false);

  useEffect(() => {
    if (size.width <= 0 || size.height <= 0) {
      composerRef.current?.dispose();
      composerRef.current = null;
      activeRef.current = false;
      (window as any).__STAGE_S_AO_ACTIVE__ = false;
      return;
    }

    let disposed = false;
    let localComposer: EffectComposer | null = null;
    try {
      const composer = new EffectComposer(gl, {
        frameBufferType: THREE.HalfFloatType,
        multisampling: 0,
      });
      const renderPass = new RenderPass(scene, camera);
      const n8aoPass = new N8AOPostPass(scene, camera, size.width, size.height);
      n8aoPass.configuration.halfRes = true;
      n8aoPass.configuration.aoRadius = 1.65;
      n8aoPass.configuration.distanceFalloff = 1.1;
      n8aoPass.configuration.intensity = 1.65;
      n8aoPass.configuration.aoSamples = 8;
      n8aoPass.configuration.denoiseSamples = 4;
      n8aoPass.configuration.denoiseRadius = 8;
      n8aoPass.configuration.denoiseIterations = 1;
      n8aoPass.configuration.gammaCorrection = false;
      n8aoPass.configuration.transparencyAware = true;

      const tonePass = new EffectPass(
        camera,
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
      );

      composer.addPass(renderPass);
      composer.addPass(n8aoPass);
      composer.addPass(tonePass);
      composer.setSize(size.width, size.height);

      if (!disposed) {
        localComposer = composer;
        composerRef.current = composer;
        activeRef.current = true;
        (window as any).__STAGE_S_AO_ACTIVE__ = true;
      } else {
        composer.dispose();
      }
    } catch (err) {
      console.warn('[Stage S] N8AO initialization skipped, falling back to standard PBR:', err);
      composerRef.current = null;
      activeRef.current = false;
      (window as any).__STAGE_S_AO_ACTIVE__ = false;
    }

    return () => {
      disposed = true;
      activeRef.current = false;
      if (localComposer) {
        if (composerRef.current === localComposer) {
          composerRef.current = null;
        }
        try {
          localComposer.dispose();
        } catch {
          // ignore
        }
      }
      (window as any).__STAGE_S_AO_ACTIVE__ = false;
    };
  }, [gl, scene, camera, composerRef]);

  useEffect(() => {
    if (composerRef.current && size.width > 0 && size.height > 0) {
      try {
        composerRef.current.setSize(size.width, size.height);
      } catch {
        // ignore
      }
    }
  }, [size.width, size.height, composerRef]);

  useFrame((_, delta) => {
    const composer = composerRef.current;
    if (!composer || !activeRef.current) return;
    try {
      composer.render(delta);
    } catch {
      activeRef.current = false;
      composerRef.current = null;
      (window as any).__STAGE_S_AO_ACTIVE__ = false;
      gl.render(scene, camera);
    }
  }, 1);

  return null;
};

const N8AOPostProcessing: React.FC<N8AOPostProcessingProps> = ({ composerRef }) => {
  const { gl } = useThree();
  const aoEnabled = useStudioStageStore((s) => s.aoEnabled);

  const isHardwareWebGL = useMemo(() => isHardwareWebGLRenderer(gl), [gl]);

  useEffect(() => {
    if (!isHardwareWebGL || !aoEnabled) {
      composerRef.current?.dispose();
      composerRef.current = null;
      (window as any).__STAGE_S_AO_ACTIVE__ = false;
    }
  }, [isHardwareWebGL, aoEnabled, composerRef]);

  if (!isHardwareWebGL || !aoEnabled) {
    return null;
  }

  return <N8AOComposerRunner composerRef={composerRef} />;
};

/**
 * Architectural Cutaway Caps (#272C33) + Horizontal Slab Fascia Bands (#363C44)
 * + Warm Architectural Louver / Soffit Accents (#9C6B43).
 */
const ArchitecturalCapsAndFascia: React.FC = () => {
  const nodes = useScene((s) => s.nodes);
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const levelMode = useViewer((v) => v.levelMode);

  const { cutCaps, slabBands, louverAccents } = useMemo(() => {
    const sortedLevels = Object.values(nodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const pascalLevelElevs = getLevelElevations(nodes);
    const levelElevMap = new Map<string, number>();
    sortedLevels.forEach((lvl: any, idx: number) => {
      const base = pascalLevelElevs.get(lvl.id)?.baseY ?? 0;
      const explodedOffset = levelMode === 'exploded' ? idx * 2.2 : 0;
      levelElevMap.set(lvl.id, base + explodedOffset);
    });

    const caps: Array<{
      id: string;
      cx: number;
      y: number;
      cz: number;
      len: number;
      thick: number;
      angle: number;
    }> = [];

    const bands: Array<{
      id: string;
      cx: number;
      y: number;
      cz: number;
      len: number;
      height: number;
      angle: number;
    }> = [];

    const louvers: Array<{
      id: string;
      cx: number;
      y: number;
      cz: number;
      len: number;
      angle: number;
    }> = [];

    for (const node of Object.values(nodes)) {
      if (!node || typeof node !== 'object') continue;
      if ((node as any).type === 'wall') {
        const w = node as any;
        if (w.wallType === 'railing' || w.metadata?.isBalconyRailing || w.metadata?.wallUse === 'PARAPET') continue;
        if (levelMode === 'solo' && selectedLevelId && w.parentId !== selectedLevelId) continue;
        const h = Number(w.height ?? 3.0);
        if (h < 1.35 || h > 2.05) continue;
        if (!Array.isArray(w.start) || !Array.isArray(w.end)) continue;
        const dx = w.end[0] - w.start[0];
        const dz = w.end[1] - w.start[1];
        const len = Math.hypot(dx, dz);
        if (len < 0.08) continue;
        const elev = levelElevMap.get(w.parentId) ?? 0;
        caps.push({
          id: w.id,
          cx: (w.start[0] + w.end[0]) / 2,
          y: elev + h + 0.008,
          cz: (w.start[1] + w.end[1]) / 2,
          len,
          thick: Number(w.thickness ?? 0.2) + 0.015,
          angle: -Math.atan2(dz, dx),
        });
      } else if ((node as any).type === 'slab') {
        const s = node as any;
        if (levelMode === 'solo' && selectedLevelId && s.parentId !== selectedLevelId) continue;
        const poly = Array.isArray(s.polygon) ? s.polygon : Array.isArray(s.points) ? s.points : null;
        if (!poly || poly.length < 3) continue;
        const elev = levelElevMap.get(s.parentId) ?? 0;
        const slabThick = Math.max(0.22, Number(s.thickness ?? 0.22));
        const isBalcony = Boolean(s.metadata?.isBalcony);
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const b = poly[(i + 1) % poly.length];
          if (!a || !b) continue;
          const dx = b[0] - a[0];
          const dz = b[1] - a[1];
          const len = Math.hypot(dx, dz);
          if (len < 0.2) continue;
          const cx = (a[0] + b[0]) / 2;
          const cz = (a[1] + b[1]) / 2;
          const angle = -Math.atan2(dz, dx);
          bands.push({
            id: `${s.id}_${i}`,
            cx,
            y: elev - slabThick / 2 + 0.02,
            cz,
            len: len + 0.06,
            height: slabThick,
            angle,
          });
          if (isBalcony && i === 0 && len > 1.2) {
            louvers.push({
              id: `louver_${s.id}_${i}`,
              cx,
              y: elev - slabThick - 0.018,
              cz,
              len: len * 0.96,
              angle,
            });
          }
        }
      }
    }

    return { cutCaps: caps, slabBands: bands, louverAccents: louvers };
  }, [nodes, levelMode, selectedLevelId]);

  const { capMaterial, bandMaterial, louverMaterial } = useMemo(
    () => ({
      capMaterial: new THREE.MeshStandardMaterial({ color: '#272C33', roughness: 0.78, metalness: 0.06 }),
      bandMaterial: new THREE.MeshStandardMaterial({ color: '#363C44', roughness: 0.56, metalness: 0.18 }),
      louverMaterial: new THREE.MeshStandardMaterial({ color: '#9C6B43', roughness: 0.48, metalness: 0.22 }),
    }),
    [],
  );

  const mergedChunks = useMemo(() => {
    const buildChunks = (
      items: Array<{ cx: number; y: number; cz: number; len: number; h: number; d: number; angle: number }>,
      prefix: string,
      mat: THREE.MeshStandardMaterial,
      receiveShadow: boolean,
      targetChunks: number,
    ) => {
      if (items.length === 0) return [];
      const chunkSize = Math.max(1, Math.ceil(items.length / targetChunks));
      const out: Array<{
        key: string;
        geometry: THREE.BufferGeometry;
        material: THREE.MeshStandardMaterial;
        receiveShadow: boolean;
      }> = [];
      for (let i = 0; i < items.length; i += chunkSize) {
        const slice = items.slice(i, i + chunkSize);
        const geos = slice.map((item) => {
          const g = new THREE.BoxGeometry(item.len, item.h, item.d);
          g.rotateY(item.angle);
          g.translate(item.cx, item.y, item.cz);
          return g;
        });
        const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
        if (merged) {
          out.push({ key: `${prefix}-${i}`, geometry: merged, material: mat, receiveShadow });
        }
      }
      return out;
    };

    return [
      ...buildChunks(
        cutCaps.map((c) => ({ cx: c.cx, y: c.y, cz: c.cz, len: c.len, h: 0.024, d: c.thick, angle: c.angle })),
        'caps',
        capMaterial,
        false,
        5,
      ),
      ...buildChunks(
        slabBands.map((b) => ({ cx: b.cx, y: b.y, cz: b.cz, len: b.len, h: b.height, d: 0.085, angle: b.angle })),
        'bands',
        bandMaterial,
        true,
        6,
      ),
      ...buildChunks(
        louverAccents.map((l) => ({ cx: l.cx, y: l.y, cz: l.cz, len: l.len, h: 0.036, d: 0.14, angle: l.angle })),
        'louvers',
        louverMaterial,
        true,
        2,
      ),
    ];
  }, [cutCaps, slabBands, louverAccents, capMaterial, bandMaterial, louverMaterial]);

  if (mergedChunks.length === 0) return null;

  return (
    <group name="ArchitecturalCapsAndFascia" raycast={() => null}>
      {mergedChunks.map((chunk) => (
        <mesh
          key={chunk.key}
          geometry={chunk.geometry}
          material={chunk.material}
          receiveShadow={chunk.receiveShadow}
          raycast={() => null}
        />
      ))}
    </group>
  );
};

const LIGHTING_CONFIGS: Record<
  LightingPresetName,
  {
    exposure: number;
    fogColor: string;
    envIntensity: number;
    sunPos: [number, number, number];
    sunColor: string;
    sunIntensity: number;
    hemiSky: string;
    hemiGround: string;
    hemiIntensity: number;
    interiorGlow: boolean;
    pascalTimeOfDay: 'dawn' | 'midday' | 'golden' | 'night';
  }
> = {
  morning: {
    exposure: 1.04,
    fogColor: '#DCE5F2',
    envIntensity: 0.9,
    sunPos: [48, 28, 22],
    sunColor: '#FFF0DF',
    sunIntensity: 1.35,
    hemiSky: '#B8D4F5',
    hemiGround: '#8B7D6B',
    hemiIntensity: 0.55,
    interiorGlow: false,
    pascalTimeOfDay: 'dawn',
  },
  midday: {
    exposure: 1.02,
    fogColor: '#C8E4FA',
    envIntensity: 0.85,
    sunPos: [36, 48, 30],
    sunColor: '#FFFDF7',
    sunIntensity: 1.2,
    hemiSky: '#DCEEFF',
    hemiGround: '#8A8072',
    hemiIntensity: 0.5,
    interiorGlow: false,
    pascalTimeOfDay: 'midday',
  },
  golden: {
    exposure: 1.06,
    fogColor: '#E8B88C',
    envIntensity: 0.92,
    sunPos: [-44, 16, 36],
    sunColor: '#FFB870',
    sunIntensity: 1.65,
    hemiSky: '#F0B88A',
    hemiGround: '#6B5546',
    hemiIntensity: 0.48,
    interiorGlow: true,
    pascalTimeOfDay: 'golden',
  },
  evening: {
    exposure: 1.15,
    fogColor: '#263452',
    envIntensity: 0.72,
    sunPos: [-28, 38, -40],
    sunColor: '#9FB6E8',
    sunIntensity: 0.65,
    hemiSky: '#3A4F7A',
    hemiGround: '#1F2430',
    hemiIntensity: 0.35,
    interiorGlow: true,
    pascalTimeOfDay: 'night',
  },
};

export const ArchitecturalEnvironment: React.FC = () => {
  const { scene, camera, gl, controls, size } = useThree();
  const nodes = useScene((s) => s.nodes);
  const lightingPreset = useStudioStageStore((s) => s.lightingPreset);
  const customizationVersion = useStudioStageStore((s) => s.customizationVersion);
  const pendingRenderRequest = useStudioStageStore((s) => s.pendingRenderRequest);

  const composerRef = useRef<EffectComposer | null>(null);
  const sweepFnRef = useRef<(() => void) | null>(null);
  const warmupRef = useRef({
    lastMs: 0,
    smoothCount: 0,
    startedAt: 0,
    lastGeoCount: 0,
    lastGeoChangeAt: 0,
    done: false,
  });

  useEffect(() => {
    const now = performance.now();
    warmupRef.current = {
      lastMs: 0,
      smoothCount: 0,
      startedAt: now,
      lastGeoCount: (gl as any)?.info?.memory?.geometries ?? 0,
      lastGeoChangeAt: now,
      done: false,
    };
    (window as any).__PASCAL_WARMED__ = false;
    const tCompile = window.setTimeout(() => {
      try {
        (gl as any).compileAsync?.(scene, camera)?.catch?.(() => {});
      } catch {
        // Ignore if backend does not support compileAsync
      }
    }, 350);
    return () => window.clearTimeout(tCompile);
  }, [nodes, gl, scene, camera]);

  useFrame(() => {
    const cfg = LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = cfg.exposure;
    (window as any).__STAGE_S_LIGHTING__ = lightingPreset;

    const w = warmupRef.current;
    if (!w.done) {
      const now = performance.now();
      const dtMs = w.lastMs > 0 ? now - w.lastMs : 999;
      w.lastMs = now;
      const framesRendered = (gl as any)?.info?.frame ?? (gl as any)?.info?.render?.frame ?? 0;
      const geoCount = (gl as any)?.info?.memory?.geometries ?? 0;
      if (geoCount !== w.lastGeoCount) {
        w.lastGeoCount = geoCount;
        w.lastGeoChangeAt = now;
        w.smoothCount = 0;
      }
      const elapsed = now - w.startedAt;
      const settledMs = now - w.lastGeoChangeAt;
      if (scene.environment && framesRendered >= 18) {
        if (dtMs < 55) {
          w.smoothCount += 1;
        } else {
          w.smoothCount = 0;
        }
        if ((elapsed >= 2800 && settledMs >= 1400 && w.smoothCount >= 12) || elapsed > 20000) {
          sweepFnRef.current?.();
          w.done = true;
          (window as any).__PASCAL_WARMED__ = true;
          window.dispatchEvent(new Event('pascal-studio-warmed'));
        }
      }
    }
  }, -0.5);

  // Expose Three.js scene & camera globally for headless audit & test inspection
  useEffect(() => {
    (window as any).__THREE_SCENE__ = scene;
    (window as any).__THREE_CAMERA__ = camera;
    (window as any).__THREE_GL__ = gl;
    (window as any).__THREE_CONTROLS__ = controls;
  }, [scene, camera, gl, controls]);

  // Compute building footprint bounding box in meters + ground slab contours for courtyard detection
  const bounds = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    const sortedLevels = Object.values(nodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const groundLevelId = (sortedLevels[0] as any)?.id ?? null;
    const groundSlabPolys: Array<{
      outer: Array<[number, number]>;
      holes: Array<Array<[number, number]>>;
    }> = [];

    for (const node of Object.values(nodes)) {
      if ((node as any).type === 'slab') {
        const poly = (node as any).polygon ?? (node as any).points;
        if (Array.isArray(poly) && poly.length >= 3) {
          if (!groundLevelId || (node as any).parentId === groundLevelId) {
            const rawHoles = Array.isArray((node as any).holes) ? (node as any).holes : [];
            groundSlabPolys.push({
              outer: poly.map((pt: [number, number]) => [Number(pt[0]), Number(pt[1])] as [number, number]),
              holes: rawHoles
                .filter((h: any) => Array.isArray(h) && h.length >= 3)
                .map((h: any) => h.map((pt: [number, number]) => [Number(pt[0]), Number(pt[1])] as [number, number])),
            });
          }
          for (const pt of poly) {
            if (Array.isArray(pt) && pt.length >= 2) {
              minX = Math.min(minX, pt[0]);
              maxX = Math.max(maxX, pt[0]);
              minZ = Math.min(minZ, pt[1]);
              maxZ = Math.max(maxZ, pt[1]);
            }
          }
        }
      } else if ((node as any).type === 'wall' && Array.isArray((node as any).start) && Array.isArray((node as any).end)) {
        const s = (node as any).start;
        const e = (node as any).end;
        minX = Math.min(minX, s[0], e[0]);
        maxX = Math.max(maxX, s[0], e[0]);
        minZ = Math.min(minZ, s[1], e[1]);
        maxZ = Math.max(maxZ, s[1], e[1]);
      }
    }

    // Default residential building plot if scene has not loaded yet
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      minX = 0;
      maxX = 25;
      minZ = 0;
      maxZ = 30;
    }

    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const bldgWidth = maxX - minX;
    const bldgDepth = maxZ - minZ;

    // Pad adds neat 2.5m paved apron around building
    const apron = 2.5;
    const padWidth = bldgWidth + apron * 2;
    const padDepth = bldgDepth + apron * 2;
    const padRadius = Math.max(padWidth, padDepth) / 2;

    return {
      centerX,
      centerZ,
      bldgWidth,
      bldgDepth,
      bldgMinX: minX,
      bldgMaxX: maxX,
      bldgMinZ: minZ,
      bldgMaxZ: maxZ,
      padWidth,
      padDepth,
      padRadius,
      minX: centerX - padWidth / 2,
      maxX: centerX + padWidth / 2,
      minZ: centerZ - padDepth / 2,
      maxZ: centerZ + padDepth / 2,
      groundSlabPolys,
    };
  }, [nodes]);

  // Cached offline procedural textures
  const { colorMap: grassColor, roughnessMap: grassRough } = useMemo(() => createProceduralGrassTexture(), []);
  const pavingTexture = useMemo(() => createProceduralPavingTexture(), []);
  const skyTexture = useMemo(() => createSkyDomeTextureForPreset(lightingPreset), [lightingPreset]);
  const stuccoBumpTexture = useMemo(() => createProceduralStuccoBumpTexture(), []);

  // Configure Offline Daylight/Preset IBL (PMREM), ACESFilmic Tone Mapping, DPR Clamp, Shadows & Fog
  const levelMode = useViewer((v) => v.levelMode);
  const wallMode = useViewer((v) => v.wallMode);
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const walkthroughMode = useViewer((v) => v.walkthroughMode);
  const showMeasurements = useViewer((v) => v.showMeasurements);

  useEffect(() => {
    gl.shadowMap.needsUpdate = true;
  }, [gl, nodes, levelMode, wallMode, lightingPreset, customizationVersion]);

  useEffect(() => {
    const cfg = LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday;
    try {
      (useViewer.getState() as any).setTimeOfDay?.(cfg.pascalTimeOfDay);
    } catch {
      // ignore if viewer does not expose setTimeOfDay
    }

    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    gl.shadowMap.enabled = true;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    gl.shadowMap.type = THREE.PCFShadowMap;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = cfg.exposure;

    if (camera instanceof THREE.PerspectiveCamera) {
      if (camera.far < 850) {
        camera.far = 900;
        camera.updateProjectionMatrix();
      }
    }

    // Offline Procedural Preset IBL Environment
    const equirectTex = buildEquirectForPreset(lightingPreset);
    let envTex: THREE.Texture = equirectTex;
    let pmremTarget: THREE.RenderTarget | null = null;
    let pmremGen: { dispose?: () => void } | null = null;
    try {
      const isWebGPU = Boolean((gl as any)?.isWebGPURenderer);
      if (isWebGPU) {
        const gen = new WebGPUPMREMGenerator(gl as any);
        pmremGen = gen;
        pmremTarget = gen.fromEquirectangular(equirectTex);
      } else {
        const gen = new THREE.PMREMGenerator(gl as any);
        pmremGen = gen;
        gen.compileEquirectangularShader();
        pmremTarget = gen.fromEquirectangular(equirectTex);
      }
      if (pmremTarget?.texture) {
        envTex = pmremTarget.texture;
      }
    } catch {
      equirectTex.mapping = THREE.EquirectangularReflectionMapping;
    }

    scene.environment = envTex;
    if ('environmentIntensity' in scene) {
      (scene as any).environmentIntensity = cfg.envIntensity;
    }

    const fog = new THREE.Fog(cfg.fogColor, 140, 380);
    scene.fog = fog;

    return () => {
      if (scene.environment === envTex) {
        scene.environment = null;
      }
      pmremTarget?.dispose();
      pmremGen?.dispose?.();
      equirectTex.dispose();
      scene.fog = null;
    };
  }, [gl, scene, camera, lightingPreset]);

  // Stage S dynamic lighting relies cleanly on sky dome, PMREM environment, and warm interior material bounce (zero dynamic light node recompiles)
  void LIGHTING_CONFIGS;

  // 1-Click 1920x1080 Studio Photo Render Capture Handler
  useEffect(() => {
    if (!pendingRenderRequest) return;
    const { requestId, width, height } = pendingRenderRequest;
    const targetW = width || 1920;
    const targetH = height || 1080;

    const rafId = window.requestAnimationFrame(() => {
      const origSize = new THREE.Vector2();
      gl.getSize(origSize);
      const origW = Math.max(1, Math.round(origSize.x || size.width || 1280));
      const origH = Math.max(1, Math.round(origSize.y || size.height || 720));
      const origPixelRatio = gl.getPixelRatio();
      const origExposure = gl.toneMappingExposure;
      const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
      const origAspect = persp ? persp.aspect : targetW / targetH;

      try {
        sweepFnRef.current?.();
        gl.shadowMap.needsUpdate = true;
        gl.setPixelRatio(1);
        gl.setSize(targetW, targetH, false);
        if (persp) {
          persp.aspect = targetW / targetH;
          persp.updateProjectionMatrix();
        }
        gl.toneMappingExposure = Math.min(1.25, origExposure + 0.04);

        if (composerRef.current) {
          composerRef.current.setSize(targetW, targetH);
          composerRef.current.render(0.016);
        } else {
          gl.render(scene, camera);
        }

        const dataUrl = gl.domElement.toDataURL('image/png');
        const b64Len = Math.max(0, dataUrl.length - 'data:image/png;base64,'.length);
        const byteSize = Math.round(b64Len * 0.75);

        emitStageSBridgeEvent({
          type: 'STUDIO_RENDER_READY',
          requestId,
          dataUrl,
          width: targetW,
          height: targetH,
          byteSize,
          lightingPreset,
        });
      } catch (err) {
        emitStageSBridgeEvent({
          type: 'STUDIO_RENDER_READY',
          requestId,
          dataUrl: '',
          width: targetW,
          height: targetH,
          byteSize: 0,
          lightingPreset,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        try {
          gl.toneMappingExposure = origExposure;
          gl.setPixelRatio(origPixelRatio);
          gl.setSize(origW, origH, false);
          if (persp) {
            persp.aspect = origAspect;
            persp.updateProjectionMatrix();
          }
          if (composerRef.current) {
            composerRef.current.setSize(origW, origH);
            composerRef.current.render(0.016);
          } else {
            gl.render(scene, camera);
          }
        } catch {
          // ignore restore failure
        }
        studioStageStore.clearCaptureRender();
      }
    });

    return () => window.cancelAnimationFrame(rafId);
  }, [pendingRenderRequest, gl, scene, camera, size.width, size.height, lightingPreset]);

  // Stage S Pointer Hover Highlight + Click-to-Select Picking (Doors, Windows, Rooms, Furniture)
  useEffect(() => {
    const dom = gl.domElement;
    if (!dom) return;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastHoverEmitAt = 0;
    let lastHoveredId: string | null = null;
    const hoveredSwaps: Array<{ mesh: THREE.Mesh; origMat: THREE.Material | THREE.Material[]; cloneMat: THREE.Material }> = [];

    const clearHoverHighlight = () => {
      for (const item of hoveredSwaps) {
        item.mesh.material = item.origMat;
        item.cloneMat.dispose();
      }
      hoveredSwaps.length = 0;
    };

    const applyHoverHighlight = (root: THREE.Object3D) => {
      clearHoverHighlight();
      const tintMesh = (m: THREE.Mesh) => {
        if (Array.isArray(m.material)) return;
        const std = m.material as THREE.MeshStandardMaterial;
        if (!std || !std.isMeshStandardMaterial) return;
        const cloned = std.clone();
        cloned.emissive = new THREE.Color('#D97706');
        cloned.emissiveIntensity = 0.24;
        hoveredSwaps.push({ mesh: m, origMat: m.material, cloneMat: cloned });
        m.material = cloned;
      };
      if (root instanceof THREE.Mesh) {
        tintMesh(root);
      } else {
        root.traverse((child) => {
          if (child instanceof THREE.Mesh && hoveredSwaps.length < 12) tintMesh(child);
        });
      }
    };

    const pickAtPointer = (clientX: number, clientY: number) => {
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(scene.children, true);
      for (const hit of hits) {
        if (!hit.object.visible) continue;
        // Skip ArchitecturalEnvironment helpers (except RoomFloorPlates)
        let p: THREE.Object3D | null = hit.object;
        let isEnvNonFloor = false;
        while (p) {
          if (p.name === 'ArchitecturalSkyDome' || p.name === 'ArchitecturalGrassTerrain' || p.name === 'ArchitecturalCapsAndFascia') {
            isEnvNonFloor = true;
            break;
          }
          p = p.parent;
        }
        if (isEnvNonFloor) continue;

        if (hit.object.userData?.isZoneFloor) {
          // Resolve exact room polygon at hit.point (x, z)
          const activeZones = Object.values(nodes).filter(
            (n: any) =>
              n &&
              n.type === 'zone' &&
              Array.isArray(n.polygon) &&
              n.polygon.length >= 3 &&
              (levelMode !== 'solo' || !selectedLevelId || n.parentId === selectedLevelId),
          ) as any[];
          const matchedZone = activeZones.find((z) => pointInPoly2D(hit.point.x, hit.point.z, z.polygon));
          if (matchedZone) {
            return { nodeId: matchedZone.id, node: matchedZone, isZoneFloor: true, nType: 'room', hitObject: hit.object };
          }
          continue;
        }

        const resolved = resolvePascalNodeIdFromObject(hit.object, nodes);
        if (!resolved) continue;
        const nType = resolved.isZoneFloor ? 'room' : String(resolved.node?.type || '');
        if (nType === 'door' || nType === 'window' || nType === 'item' || nType === 'room' || nType === 'wall') {
          return { ...resolved, nType, hitObject: hit.object };
        }
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (walkthroughMode || showMeasurements || e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const picked = pickAtPointer(e.clientX, e.clientY);
      if (!picked) return;
      emitStageSBridgeEvent({
        type: 'NODE_SELECTED',
        nodeId: picked.nodeId,
        nodeType: picked.nType === 'room' ? 'zone' : picked.nType,
        nodeData: picked.node,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      if (walkthroughMode || showMeasurements || e.buttons !== 0) {
        if (lastHoveredId) {
          lastHoveredId = null;
          clearHoverHighlight();
          emitStageSBridgeEvent({ type: 'HOVER_NODE', nodeId: null });
        }
        return;
      }
      const now = performance.now();
      if (now - lastHoverEmitAt < 40) return;
      lastHoverEmitAt = now;

      const picked = pickAtPointer(e.clientX, e.clientY);
      if (!picked) {
        if (lastHoveredId !== null) {
          lastHoveredId = null;
          clearHoverHighlight();
          dom.style.cursor = '';
          emitStageSBridgeEvent({ type: 'HOVER_NODE', nodeId: null });
        }
        return;
      }

      if (picked.nodeId !== lastHoveredId) {
        lastHoveredId = picked.nodeId;
        if (picked.isZoneFloor) {
          clearHoverHighlight();
        } else {
          applyHoverHighlight(scene.getObjectByName(picked.nodeId) || picked.hitObject);
        }
      }
      dom.style.cursor = 'pointer';

      const rect = dom.getBoundingClientRect();
      const rawName = String(picked.node?.name || picked.node?.metadata?.kind || picked.nodeId);
      const label =
        picked.nType === 'room'
          ? `${rawName} · Floor & Walls`
          : picked.nType === 'door'
            ? `Door · ${picked.node?.metadata?.doorFinish || 'Click to customize'}`
            : picked.nType === 'window'
              ? `Window · ${picked.node?.metadata?.windowFrameFinish || 'Click to customize'}`
              : picked.nType === 'item'
                ? `${rawName} · Finish & Placement`
                : `Wall · Surface`;

      emitStageSBridgeEvent({
        type: 'HOVER_NODE',
        nodeId: picked.nodeId,
        nodeType: picked.nType,
        label,
        screenX: e.clientX - rect.left,
        screenY: e.clientY - rect.top,
        summary: 'Click to customize in 3D',
      });
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointermove', onPointerMove);
    return () => {
      clearHoverHighlight();
      dom.style.cursor = '';
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointermove', onPointerMove);
    };
  }, [gl, scene, camera, nodes, walkthroughMode, showMeasurements]);

  // Performance + Live PBR Customization Sweep:
  // 1) Disable shadow casting on small interior clutter / ceiling downlights
  // 2) Suppress unintended debug sphere / ground helper artifacts inside Pascal viewer
  // 3) Apply live PBR materials for customized Doors, Windows, Interior Walls, and Furniture
  // 4) Runtime safety guard clamping any StairNode mesh within stairRoomBoundsM
  useEffect(() => {
    const runSweep = () => {
      const box = new THREE.Box3();
      const size = new THREE.Vector3();
      const stairMetaById = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();
      const itemNodeIds = new Set<string>();

      const bldgNode = Object.values(nodes).find((n: any) => n && n.type === 'building') as any;
      const activeThemeId = bldgNode?.metadata?.interiorTheme as InteriorThemeId | undefined;
      const activeTheme = activeThemeId ? INTERIOR_THEMES[activeThemeId] : undefined;

      // Map canonical roomId -> zone node for wall material lookup
      const zoneByRoomId = new Map<string, any>();
      for (const n of Object.values(nodes)) {
        if ((n as any)?.type === 'stair' && (n as any).metadata?.stairRoomBoundsM) {
          stairMetaById.set((n as any).id, (n as any).metadata.stairRoomBoundsM);
        } else if ((n as any)?.type === 'item' && (n as any).id) {
          itemNodeIds.add((n as any).id);
        } else if ((n as any)?.type === 'zone') {
          const z = n as any;
          const rid = z.metadata?.canonicalRoomId || z.id;
          zoneByRoomId.set(rid, z);
          zoneByRoomId.set(z.id, z);
        }
      }

      scene.traverse((obj) => {
        // Runtime staircase enclosure guard
        const stairId = stairMetaById.has(obj.name)
          ? obj.name
          : typeof obj.userData?.nodeId === 'string' && stairMetaById.has(obj.userData.nodeId)
            ? obj.userData.nodeId
            : null;
        if (stairId) {
          const rb = stairMetaById.get(stairId)!;
          box.setFromObject(obj);
          if (!box.isEmpty()) {
            const roomW = Math.max(0.5, rb.maxX - rb.minX - 0.04);
            const roomD = Math.max(0.5, rb.maxZ - rb.minZ - 0.04);
            const curW = box.max.x - box.min.x;
            const curD = box.max.z - box.min.z;
            if (curW > roomW + 0.02 || curD > roomD + 0.02) {
              const sx = curW > roomW ? roomW / curW : 1;
              const sz = curD > roomD ? roomD / curD : 1;
              obj.scale.x *= sx;
              obj.scale.z *= sz;
              obj.updateMatrixWorld(true);
              box.setFromObject(obj);
            }
            if (box.min.x < rb.minX + 0.02) obj.position.x += rb.minX + 0.02 - box.min.x;
            if (box.max.x > rb.maxX - 0.02) obj.position.x -= box.max.x - (rb.maxX - 0.02);
            if (box.min.z < rb.minZ + 0.02) obj.position.z += rb.minZ + 0.02 - box.min.z;
            if (box.max.z > rb.maxZ - 0.02) obj.position.z -= box.max.z - (rb.maxZ - 0.02);
          }
        }

        if (!(obj instanceof THREE.Mesh)) return;
        const nameLower = (obj.name || '').toLowerCase();
        // Suppress leftover Pascal default ground or debug sphere helpers
        if (
          nameLower.includes('horizon') ||
          (nameLower.includes('ground') && !nameLower.includes('architectural'))
        ) {
          obj.visible = false;
          return;
        }
        if (
          obj.geometry instanceof THREE.SphereGeometry &&
          !nameLower.includes('sky') &&
          obj.geometry.parameters?.radius !== undefined &&
          obj.geometry.parameters.radius < 0.16 &&
          obj.material &&
          !Array.isArray(obj.material) &&
          (obj.material as THREE.MeshStandardMaterial).color
        ) {
          const hex = (obj.material as THREE.MeshStandardMaterial).color.getHexString();
          if (hex === 'ef4444' || hex === '3b82f6' || hex === '2563eb' || hex === 'ff0000') {
            obj.visible = false;
            return;
          }
        }

        // Apply live Stage S customization materials based on owning Pascal node
        const owner = !obj.userData?.isZoneFloor ? resolvePascalNodeIdFromObject(obj, nodes) : null;
        if (owner && owner.node) {
          const pNode = owner.node as any;
          const pMeta = pNode.metadata ?? {};
          const singleMat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          const isNodeMat = Boolean((singleMat as any)?.isNodeMaterial);

          if (pNode.type === 'door' && !isNodeMat) {
            const finish = pMeta.doorFinish || activeTheme?.doorFinish;
            const dStyle = pMeta.doorStyle || pMeta.style;
            const hardware = pMeta.doorHardware || activeTheme?.doorHardware;
            const isGlassMat = Boolean(singleMat?.transparent && singleMat.opacity < 0.85);
            if (isGlassMat || ((dStyle === 'french_double_glass' || dStyle === 'sliding_glass_patio') && nameLower.includes('glass'))) {
              obj.material = getWindowGlassMaterial('clear');
            } else if (finish || dStyle || hardware) {
              box.setFromObject(obj);
              box.getSize(size);
              const diag = size.length();
              if (hardware && (diag < 0.25 || nameLower.includes('handle') || (singleMat?.metalness ?? 0) > 0.5)) {
                obj.material = getDoorHardwareMaterial(hardware);
              } else if (finish || dStyle) {
                obj.material = getDoorPBRMaterial(finish, dStyle);
              }
            }
          } else if (pNode.type === 'window' && !isNodeMat) {
            const frameFin = pMeta.windowFrameFinish || activeTheme?.windowFrameFinish;
            const glassTint = pMeta.windowGlassTint || activeTheme?.windowGlassTint;
            const isGlass = Boolean(singleMat?.transparent && singleMat.opacity < 0.85) || nameLower.includes('glass');
            if (isGlass && glassTint) {
              obj.material = getWindowGlassMaterial(glassTint);
            } else if (!isGlass && frameFin) {
              obj.material = getWindowFrameMaterial(frameFin);
            }
          } else if (pNode.type === 'wall' && !isNodeMat) {
            const wallUse = String(pMeta.wallUse || '');
            const isInternal = wallUse !== 'EXTERNAL' && wallUse !== 'PARAPET' && wallUse !== 'BALCONY';
            if (isInternal) {
              let explicitWallMat = pMeta.wallMaterial as string | undefined;
              let roomTypeHint: string | undefined;
              if (!explicitWallMat && Array.isArray(pMeta.roomIds)) {
                for (const rid of pMeta.roomIds) {
                  const z = zoneByRoomId.get(rid);
                  if (z?.metadata?.wallMaterial) {
                    explicitWallMat = z.metadata.wallMaterial;
                    roomTypeHint = z.metadata?.type;
                    break;
                  }
                  if (z?.metadata?.type && !roomTypeHint) {
                    roomTypeHint = z.metadata.type;
                  }
                }
              }
              if (explicitWallMat || activeThemeId) {
                const resolvedWallId = resolveRoomWallMaterial(roomTypeHint, explicitWallMat, activeThemeId);
                obj.material = getWallPBRMaterial(resolvedWallId);
              }
            }
          } else if (pNode.type === 'item' && !isNodeMat) {
            const furnFin = pMeta.furnitureFinish || activeTheme?.furnitureFinish;
            const kindLower = String(pMeta.kind || pNode.asset?.id || '').toLowerCase();
            const isSanitaryOrAppliance =
              kindLower.includes('toilet') ||
              kindLower.includes('wc') ||
              kindLower.includes('basin') ||
              kindLower.includes('shower') ||
              kindLower.includes('fridge') ||
              kindLower.includes('washing') ||
              kindLower.includes('light') ||
              kindLower.includes('fan');
            if (furnFin && !isSanitaryOrAppliance) {
              const std = singleMat as THREE.MeshStandardMaterial | undefined;
              if (std && std.isMeshStandardMaterial && !std.transparent && (std.metalness ?? 0) < 0.45) {
                obj.material = getFurniturePBRMaterial(furnFin);
              }
            }
          }
        }

        // Architectural PBR material polish (stucco micro-bump + crisp reflective glazing)
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          const mat = m as THREE.MeshStandardMaterial | undefined;
          if (!mat || !mat.isMeshStandardMaterial || mat.userData?.__stageMPolished) continue;
          mat.userData = { ...(mat.userData ?? {}), __stageMPolished: true };
          if (mat.transparent && mat.opacity > 0.05 && mat.opacity < 0.78) {
            mat.roughness = Math.min(mat.roughness ?? 0.1, 0.06);
            mat.metalness = Math.max(mat.metalness ?? 0, 0.1);
            mat.envMapIntensity = 1.6;
          } else if (mat.color) {
            const hex = mat.color.getHexString().toLowerCase();
            if (
              (hex === 'eae4da' || hex === 'eae3d8' || hex === 'f2efe9' || hex === 'e8e4dd') &&
              !(mat as any).isNodeMaterial
            ) {
              mat.roughness = 0.84;
            }
          }
        }

        // Disable expensive shadow casting on interior furniture items & small clutter / recessed lights
        if (obj.castShadow && obj.geometry && obj.name !== 'ArchitecturalEnvironment') {
          let isItemMesh = false;
          let cur: THREE.Object3D | null = obj;
          while (cur) {
            const cid = typeof cur.userData?.nodeId === 'string' ? cur.userData.nodeId : cur.name;
            if (cid && itemNodeIds.has(cid)) {
              isItemMesh = true;
              break;
            }
            cur = cur.parent;
          }
          if (isItemMesh) {
            obj.castShadow = false;
          } else {
            box.setFromObject(obj);
            if (!box.isEmpty()) {
              box.getSize(size);
              if (Math.max(size.x, size.y, size.z) < 1.25) {
                obj.castShadow = false;
              }
            }
          }
        }
      });
      gl.shadowMap.needsUpdate = true;
    };
    sweepFnRef.current = runSweep;
    const timer = window.setTimeout(runSweep, 80);
    return () => {
      sweepFnRef.current = null;
      window.clearTimeout(timer);
    };
  }, [scene, nodes, stuccoBumpTexture, customizationVersion]);

  // Undulating Terrain Geometry (420m x 420m, 32x32 lean mesh, flat at y = -0.15m under plot,
  // perimeter hills rise STRICTLY above -0.15m so zero negative dips intersect Pascal y=0 plane)
  const terrainGeometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(420, 420, 32, 32);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position!;
    const { centerX, centerZ, padRadius } = bounds;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);

      const dx = x - centerX;
      const dz = z - centerZ;
      const dist = Math.sqrt(dx * dx + dz * dz);

      let y = -0.15;

      // Flat perimeter apron up to padRadius + 10m; distant rolling hills strictly >= 0 elevation offset
      const flatZone = padRadius + 10;
      if (dist > flatZone) {
        const factor = Math.min(1.0, (dist - flatZone) / 55);
        const wave =
          (Math.sin(x * 0.022) * Math.cos(z * 0.022) + 1) * 1.4 +
          (Math.sin(x * 0.045 + 1.5) + 1) * 0.55 +
          (Math.cos(z * 0.038 - 0.8) + 1) * 0.65;
        y += wave * factor;
      }

      pos.setY(i, y);
    }

    geo.computeVertexNormals();
    return geo;
  }, [bounds]);

  // Detect open concave courtyard pockets inside building footprint (H, U, T, L, Cruciform, Curved)
  const courtyardFeatures = useMemo(() => {
    const {
      bldgMinX,
      bldgMaxX,
      bldgMinZ,
      bldgMaxZ,
      bldgWidth,
      bldgDepth,
      groundSlabPolys,
    } = bounds;
    const spots: Array<{ x: number; z: number; clearance: number }> = [];
    if (groundSlabPolys.length === 0 || bldgWidth < 6 || bldgDepth < 6) {
      return { spots, pools: [] as Array<{ x: number; z: number; w: number; d: number }> };
    }

    const isInsideAnyGroundSlab = (px: number, pz: number) =>
      groundSlabPolys.some(
        (slab) => pointInPoly2D(px, pz, slab.outer) && !slab.holes.some((h) => pointInPoly2D(px, pz, h)),
      );

    const step = 1.4;
    const candidates: Array<{ x: number; z: number }> = [];
    for (let x = bldgMinX + 2.0; x <= bldgMaxX - 2.0; x += step) {
      for (let z = bldgMinZ + 2.0; z <= bldgMaxZ - 2.0; z += step) {
        if (isInsideAnyGroundSlab(x, z)) continue;
        // Require 1.6m cardinal clearance from slab walls so courtyard trees/pools sit cleanly inside open courts
        const clear =
          !isInsideAnyGroundSlab(x + 1.6, z) &&
          !isInsideAnyGroundSlab(x - 1.6, z) &&
          !isInsideAnyGroundSlab(x, z + 1.6) &&
          !isInsideAnyGroundSlab(x, z - 1.6);
        if (clear) candidates.push({ x, z });
      }
    }

    // Greedily pick well-spaced courtyard anchors (at least 4.5m apart, max 5 pockets)
    for (const c of candidates) {
      if (spots.length >= 5) break;
      const tooClose = spots.some((s) => Math.hypot(s.x - c.x, s.z - c.z) < 4.5);
      if (!tooClose) {
        const wideClear =
          !isInsideAnyGroundSlab(c.x + 2.6, c.z) &&
          !isInsideAnyGroundSlab(c.x - 2.6, c.z) &&
          !isInsideAnyGroundSlab(c.x, c.z + 2.6) &&
          !isInsideAnyGroundSlab(c.x, c.z - 2.6);
        spots.push({ x: c.x, z: c.z, clearance: wideClear ? 2.6 : 1.6 });
      }
    }

    const pools: Array<{ x: number; z: number; w: number; d: number }> = [];
    for (const s of spots) {
      if (pools.length >= 2 && s.clearance < 2.2) continue;
      if (s.clearance >= 2.2 && pools.length < 2) {
        pools.push({ x: s.x, z: s.z, w: 3.2, d: 2.2 });
      }
    }

    return { spots, pools };
  }, [bounds]);

  // Multi-cluster instanced trees (perimeter + driveway + courtyard pockets) & boxwood hedges
  const { trunkMatrices, lowerCanopyMatrices, upperCanopyMatrices, hedgeMatrices } = useMemo(() => {
    const trunks: THREE.Matrix4[] = [];
    const lowerCanopies: THREE.Matrix4[] = [];
    const upperCanopies: THREE.Matrix4[] = [];
    const hedges: THREE.Matrix4[] = [];

    const { centerX, centerZ, padRadius, minZ, padWidth, padDepth } = bounds;
    let seed = 12345;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    const yAtTerrain = (x: number, z: number) => {
      const d = Math.hypot(x - centerX, z - centerZ);
      let y = -0.15;
      const flatZone = padRadius + 10;
      if (d > flatZone) {
        const factor = Math.min(1.0, (d - flatZone) / 55);
        const wave =
          (Math.sin(x * 0.022) * Math.cos(z * 0.022) + 1) * 1.4 +
          (Math.sin(x * 0.045 + 1.5) + 1) * 0.55 +
          (Math.cos(z * 0.038 - 0.8) + 1) * 0.65;
        y += wave * factor;
      }
      return y;
    };

    const addMultiClusterTree = (x: number, y: number, z: number, scale: number, rotY: number) => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
      const tMat = new THREE.Matrix4().compose(
        new THREE.Vector3(x, y, z),
        q,
        new THREE.Vector3(scale, scale, scale),
      );
      trunks.push(tMat);

      // 3 lower broad crown clusters + 2 sunlit upper crown clusters for sculpted architectural canopy
      const lowerOffsets: Array<[number, number, number, number]> = [
        [-0.78 * scale, 3.15 * scale, -0.45 * scale, 1.05 * scale],
        [0.82 * scale, 3.25 * scale, -0.3 * scale, 0.98 * scale],
        [0.05 * scale, 3.1 * scale, 0.85 * scale, 1.02 * scale],
      ];
      for (const [ox, oy, oz, cs] of lowerOffsets) {
        const rx = ox * Math.cos(rotY) - oz * Math.sin(rotY);
        const rz = ox * Math.sin(rotY) + oz * Math.cos(rotY);
        lowerCanopies.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(x + rx, y + oy, z + rz),
            q,
            new THREE.Vector3(cs, cs * 0.82, cs),
          ),
        );
      }
      const upperOffsets: Array<[number, number, number, number]> = [
        [-0.25 * scale, 4.15 * scale, 0.15 * scale, 0.92 * scale],
        [0.35 * scale, 4.4 * scale, -0.22 * scale, 0.78 * scale],
      ];
      for (const [ox, oy, oz, cs] of upperOffsets) {
        const rx = ox * Math.cos(rotY) - oz * Math.sin(rotY);
        const rz = ox * Math.sin(rotY) + oz * Math.cos(rotY);
        upperCanopies.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(x + rx, y + oy, z + rz),
            q,
            new THREE.Vector3(cs, cs * 0.88, cs),
          ),
        );
      }
    };

    // 1. Perimeter landscaped grove trees (16 framing trees around site apron)
    for (let i = 0; i < 16; i++) {
      const angle = rnd() * Math.PI * 2;
      const dist = padRadius + 5 + rnd() * 34;
      const x = centerX + Math.cos(angle) * dist;
      const z = centerZ + Math.sin(angle) * dist;
      if (Math.abs(x - centerX) < 5.5 && z < minZ) continue;
      addMultiClusterTree(x, yAtTerrain(x, z), z, 0.82 + rnd() * 0.52, rnd() * Math.PI * 2);
    }

    // 2. Sculptural courtyard trees inside detected H / U / T / L / curved pockets
    for (const spot of courtyardFeatures.spots) {
      const tx = spot.clearance >= 2.2 ? spot.x + 1.85 : spot.x;
      const tz = spot.clearance >= 2.2 ? spot.z + 0.95 : spot.z;
      addMultiClusterTree(tx, -0.04, tz, 0.62 + rnd() * 0.16, rnd() * Math.PI * 2);
      // Courtyard accent boxwood hedge border
      for (let h = -1; h <= 1; h += 2) {
        hedges.push(
          new THREE.Matrix4().compose(
            new THREE.Vector3(spot.x + h * 1.4, 0.22, spot.z - 1.3),
            new THREE.Quaternion(),
            new THREE.Vector3(1.1, 0.65, 0.65),
          ),
        );
      }
    }

    // 3. Low boxwood hedges flanking driveway & site apron corners
    const hedgeSpacing = 2.4;
    for (let dz = -padDepth / 2 - 2; dz >= -padDepth / 2 - 13; dz -= hedgeSpacing) {
      hedges.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(centerX - 3.9, 0.22, centerZ + dz),
          new THREE.Quaternion(),
          new THREE.Vector3(0.75, 0.68, 1.35),
        ),
        new THREE.Matrix4().compose(
          new THREE.Vector3(centerX + 3.9, 0.22, centerZ + dz),
          new THREE.Quaternion(),
          new THREE.Vector3(0.75, 0.68, 1.35),
        ),
      );
    }
    const cornerSigns: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ];
    for (const [sx, sz] of cornerSigns) {
      hedges.push(
        new THREE.Matrix4().compose(
          new THREE.Vector3(centerX + sx * (padWidth / 2 + 0.7), 0.22, centerZ + sz * (padDepth / 2 + 0.7)),
          new THREE.Quaternion(),
          new THREE.Vector3(1.4, 0.72, 1.4),
        ),
      );
    }

    return {
      trunkMatrices: trunks,
      lowerCanopyMatrices: lowerCanopies,
      upperCanopyMatrices: upperCanopies,
      hedgeMatrices: hedges,
    };
  }, [bounds, courtyardFeatures]);

  const trunkMeshRef = useRef<THREE.InstancedMesh>(null);
  const foliageLowerRef = useRef<THREE.InstancedMesh>(null);
  const foliageUpperRef = useRef<THREE.InstancedMesh>(null);
  const hedgeMeshRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    if (trunkMeshRef.current) {
      trunkMatrices.forEach((mat, idx) => trunkMeshRef.current!.setMatrixAt(idx, mat));
      trunkMeshRef.current.instanceMatrix.needsUpdate = true;
    }
    if (foliageLowerRef.current) {
      lowerCanopyMatrices.forEach((mat, idx) => foliageLowerRef.current!.setMatrixAt(idx, mat));
      foliageLowerRef.current.instanceMatrix.needsUpdate = true;
    }
    if (foliageUpperRef.current) {
      upperCanopyMatrices.forEach((mat, idx) => foliageUpperRef.current!.setMatrixAt(idx, mat));
      foliageUpperRef.current.instanceMatrix.needsUpdate = true;
    }
    if (hedgeMeshRef.current) {
      hedgeMatrices.forEach((mat, idx) => hedgeMeshRef.current!.setMatrixAt(idx, mat));
      hedgeMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [trunkMatrices, lowerCanopyMatrices, upperCanopyMatrices, hedgeMatrices]);

  const trunkGeo = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.14, 0.34, 3.3, 10);
    geo.translate(0, 1.65, 0);
    return geo;
  }, []);

  const canopyClusterGeo = useMemo(() => {
    return new THREE.DodecahedronGeometry(1.42, 1);
  }, []);

  const hedgeGeo = useMemo(() => {
    return new THREE.BoxGeometry(1, 0.72, 1);
  }, []);

  const curbMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#888580', roughness: 0.65 }),
    [],
  );
  const poolCopingMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#CFC9BE', roughness: 0.62 }),
    [],
  );
  const poolWaterMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#2D6A7B', roughness: 0.07, metalness: 0.22, envMapIntensity: 1.6 }),
    [],
  );

  // Sync subtle warm architectural glow on PBR interior floor plates during Golden/Evening at zero shader cost
  useEffect(() => {
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.userData?.isZoneFloor) return;
      const mat = obj.material as THREE.MeshStandardMaterial | undefined;
      if (!mat || !mat.isMeshStandardMaterial) return;
      if (lightingPreset === 'evening') {
        mat.emissive.set('#FFD08A');
        mat.emissiveIntensity = 0.14;
      } else if (lightingPreset === 'golden') {
        mat.emissive.set('#FFCE84');
        mat.emissiveIntensity = 0.06;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    });
  }, [scene, lightingPreset, customizationVersion]);

  const lightCfg = LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday;

  return (
    <group name="ArchitecturalEnvironment" raycast={() => null}>
      {/* Stage S N8AO Real-Time Ambient Occlusion + ACES Filmic Post-Processing (WebGL2) */}
      <N8AOPostProcessing composerRef={composerRef} />

      {/* Suppress Pascal's default horizon fill plane & expand orbit range cleanly */}
      <SceneGroundReplacement />

      {/* 2. Sky Gradient Dome */}
      <mesh name="ArchitecturalSkyDome" position={[bounds.centerX, 0, bounds.centerZ]} raycast={() => null}>
        <sphereGeometry args={[320, 24, 16]} />
        <meshBasicMaterial
          map={skyTexture}
          side={THREE.BackSide}
          depthWrite={false}
        />
      </mesh>

      {/* 3. Lush 3D Meadow Terrain */}
      <mesh
        name="ArchitecturalGrassTerrain"
        geometry={terrainGeometry}
        receiveShadow
        raycast={() => null}
      >
        <meshStandardMaterial
          map={grassColor}
          roughnessMap={grassRough}
          roughness={0.92}
          metalness={0.02}
        />
      </mesh>

      {/* 4. Clean Architectural Site Pad (Under Building + 2.5m Apron at y = -0.04m) */}
      <group position={[bounds.centerX, -0.04, bounds.centerZ]} raycast={() => null}>
        {/* Main Paved Apron / Foundation Pad */}
        <mesh receiveShadow rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[bounds.padWidth, bounds.padDepth]} />
          <meshStandardMaterial
            map={pavingTexture}
            roughness={0.76}
            metalness={0.04}
          />
        </mesh>

        {/* Paved Front Driveway & Entry Walkway Strip */}
        <mesh
          position={[0, 0, -bounds.padDepth / 2 - 7.5]}
          receiveShadow
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <planeGeometry args={[6.5, 15]} />
          <meshStandardMaterial
            map={pavingTexture}
            roughness={0.80}
            metalness={0.04}
          />
        </mesh>

        {/* Subtle Chamfered Granite Curb Border around Pad */}
        <mesh position={[0, 0.015, bounds.padDepth / 2]} material={curbMaterial} receiveShadow>
          <boxGeometry args={[bounds.padWidth + 0.4, 0.03, 0.2]} />
        </mesh>
        <mesh position={[bounds.padWidth / 2, 0.015, 0]} material={curbMaterial} receiveShadow>
          <boxGeometry args={[0.2, 0.03, bounds.padDepth + 0.4]} />
        </mesh>
        <mesh position={[-bounds.padWidth / 2, 0.015, 0]} material={curbMaterial} receiveShadow>
          <boxGeometry args={[0.2, 0.03, bounds.padDepth + 0.4]} />
        </mesh>
        <mesh position={[-(bounds.padWidth / 2 + 3.5) / 2, 0.015, -bounds.padDepth / 2]} material={curbMaterial} receiveShadow>
          <boxGeometry args={[(bounds.padWidth - 7) / 2, 0.03, 0.2]} />
        </mesh>
        <mesh position={[(bounds.padWidth / 2 + 3.5) / 2, 0.015, -bounds.padDepth / 2]} material={curbMaterial} receiveShadow>
          <boxGeometry args={[(bounds.padWidth - 7) / 2, 0.03, 0.2]} />
        </mesh>
      </group>

      {/* 4B. Concave Shape Courtyard Reflecting Pools & Stone Coping Borders */}
      {courtyardFeatures.pools.map((pool, idx) => (
        <group key={`courtyard-pool-${idx}`} position={[pool.x, -0.02, pool.z]} raycast={() => null}>
          <mesh position={[0, 0.015, 0]} material={poolCopingMaterial} receiveShadow>
            <boxGeometry args={[pool.w + 0.36, 0.04, pool.d + 0.36]} />
          </mesh>
          <mesh position={[0, 0.038, 0]} rotation={[-Math.PI / 2, 0, 0]} material={poolWaterMaterial}>
            <planeGeometry args={[pool.w, pool.d]} />
          </mesh>
        </group>
      ))}

      {/* 5. Distinct Architect-Grade Room Floor Plates + Cutaway Caps & Slab Fascia Bands */}
      <RoomFloorPlates />
      <ArchitecturalCapsAndFascia />

      {/* 6. Multi-Cluster Instanced 3D Trees & Boxwood Hedges */}
      {trunkMatrices.length > 0 && (
        <>
          <instancedMesh
            ref={trunkMeshRef}
            args={[trunkGeo, undefined, trunkMatrices.length]}
            receiveShadow
            raycast={() => null}
          >
            <meshStandardMaterial color="#4E3728" roughness={0.88} />
          </instancedMesh>
          <instancedMesh
            ref={foliageLowerRef}
            args={[canopyClusterGeo, undefined, lowerCanopyMatrices.length]}
            receiveShadow
            raycast={() => null}
          >
            <meshStandardMaterial color="#2B6E31" roughness={0.82} />
          </instancedMesh>
          <instancedMesh
            ref={foliageUpperRef}
            args={[canopyClusterGeo, undefined, upperCanopyMatrices.length]}
            receiveShadow
            raycast={() => null}
          >
            <meshStandardMaterial color="#3F8840" roughness={0.78} />
          </instancedMesh>
        </>
      )}
      {hedgeMatrices.length > 0 && (
        <instancedMesh
          ref={hedgeMeshRef}
          args={[hedgeGeo, undefined, hedgeMatrices.length]}
          receiveShadow
          raycast={() => null}
        >
          <meshStandardMaterial color="#2D6432" roughness={0.84} />
        </instancedMesh>
      )}
    </group>
  );
};
