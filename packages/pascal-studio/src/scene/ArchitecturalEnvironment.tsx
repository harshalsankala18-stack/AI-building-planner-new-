import React, { useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { observeOpenEndMarkers } from './open-wall-end-markers';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PMREMGenerator as WebGPUPMREMGenerator } from 'three/webgpu';
import { EffectComposer, RenderPass, EffectPass, ToneMappingEffect, ToneMappingMode, BloomEffect } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { getLevelElevations, sceneRegistry, useScene } from '@pascal-app/core';
import { SceneGroundReplacement, useViewer } from '@pascal-app/viewer';
import {
  createProceduralStuccoBumpTexture,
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
import {
  buildDoorStyleGroup,
  buildWindowStyleGroup,
  buildFurnitureStyleGroup,
  inferFurnitureCategory,
  getDefaultFurnitureStyleForKind,
} from '../catalog/procedural-catalog';
import {
  FLOOR_ELEVATION_LAYERS_M,
  FLOOR_ELEVATION_SEPARATION_MM,
  FURNITURE_STYLE_CATALOG,
} from '@ai-floor-planner/interop/bridge';
import { studioStageStore, useStudioStageStore, type StageTPickKind } from './studio-stage-store';
import { buildSiteAmenitiesAndParking, type BuiltSiteAmenities3D } from './SiteAmenitiesAndParkingBuilder';
import { SemanticQueryOverlays } from './SemanticQueryOverlays';
import { WalkthroughController } from './WalkthroughController';
import { ParcelSnapOverlay3D } from './ParcelSnapOverlay3D';

const SHADOW_MAP_SIZE_2K: [number, number] = [2048, 2048];

function isWetZoneRoom(roomTypeRaw: string): boolean {
  return /kitchen|bath|toilet|wc|wash|utility|powder|balcony|terrace|laundry/i.test(roomTypeRaw || '');
}

function isCanonicalWalkableZone(zone: any): boolean {
  if (!zone || zone.type !== 'zone' || !Array.isArray(zone.polygon) || zone.polygon.length < 3) {
    return false;
  }
  const spaceUse = String(zone.metadata?.spaceUse ?? '').toUpperCase();
  const archRole = String(zone.metadata?.architecturalRole ?? '').toUpperCase();
  if (
    spaceUse === 'VOID' ||
    archRole === 'BUILDING_RECESS' ||
    zone.metadata?.openToSky === true ||
    /void|recess|cutout|\bots\b|lightwell/i.test(String(zone.name || ''))
  ) {
    return false;
  }
  let area2 = 0;
  for (let i = 0; i < zone.polygon.length; i++) {
    const a = zone.polygon[i];
    const b = zone.polygon[(i + 1) % zone.polygon.length];
    if (!Array.isArray(a) || !Array.isArray(b) || !Number.isFinite(a[0]) || !Number.isFinite(a[1])) {
      return false;
    }
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return Number.isFinite(area2) && Math.abs(area2) * 0.5 >= 0.05;
}

function getSafeObjectBox(
  obj: THREE.Object3D | null | undefined,
  expectedMaxSpanM?: number,
): THREE.Box3 | null {
  if (!obj || !obj.visible) return null;
  obj.updateWorldMatrix(true, true);
  const b = new THREE.Box3().setFromObject(obj);
  if (b.isEmpty()) return null;
  const s = new THREE.Vector3();
  b.getSize(s);
  if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || !Number.isFinite(s.z)) return null;
  const maxDim = Math.max(s.x, s.y, s.z);
  const limit = expectedMaxSpanM ? Math.max(expectedMaxSpanM * 3, 4.5) : 25;
  if (maxDim <= 0.01 || maxDim > limit) return null;
  return b;
}

function insetPolygon2D(pts: [number, number][], insetM: number): [number, number][] {
  if (pts.length < 3 || insetM <= 0) return pts;
  const validPts = pts.filter(([x, z]) => Number.isFinite(x) && Number.isFinite(z));
  if (validPts.length < 3) return pts;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of validPts) {
    cx += x;
    cz += z;
  }
  cx /= validPts.length;
  cz /= validPts.length;
  if (!Number.isFinite(cx) || !Number.isFinite(cz)) return pts;
  return validPts.map(([x, z]) => {
    const dx = cx - x;
    const dz = cz - z;
    const dist = Math.hypot(dx, dz);
    if (!Number.isFinite(dist) || dist < 1e-4 || dist > 120) return [x, z];
    const step = Math.min(insetM, dist * 0.15);
    return [x + (dx / dist) * step, z + (dz / dist) * step];
  });
}

function emitStageSBridgeEvent(payload: Record<string, unknown>): void {
  window.dispatchEvent(new CustomEvent('stage-s-bridge-emit', { detail: payload }));
}

const SelectionHighlightRig: React.FC<{
  selectedNodeId: string | null;
  selectedHighlightBox: THREE.Box3 | null;
  selectedNode: any;
  scene: THREE.Scene;
}> = ({ selectedNodeId, selectedHighlightBox, selectedNode, scene }) => {
  const { camera, gl } = useThree();
  const lastEmitRef = useRef<{ at: number; nodeId: string | null; x: number; y: number }>({
    at: 0,
    nodeId: null,
    x: -9999,
    y: -9999,
  });

  // Subtle +0.12 electric blue emissive lift on selected mesh materials (reverted cleanly on deselect)
  useEffect(() => {
    if (!selectedNodeId || selectedNode?.type === 'zone') return;
    const obj = scene.getObjectByName(`stage-t-${selectedNodeId}`) || scene.getObjectByName(selectedNodeId);
    if (!obj) return;
    const restores: Array<{ mesh: THREE.Mesh; prevMat: THREE.Material | THREE.Material[] }> = [];
    const clonedMats: THREE.Material[] = [];

    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.material) return;
      const orig = child.material;
      if (Array.isArray(orig)) {
        const nextArr = orig.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
            const c = m.clone();
            c.emissive = new THREE.Color('#2563EB');
            c.emissiveIntensity = Math.max(m.emissiveIntensity ?? 0, 0.12);
            clonedMats.push(c);
            return c;
          }
          return m;
        });
        restores.push({ mesh: child, prevMat: orig });
        child.material = nextArr;
      } else if (orig instanceof THREE.MeshStandardMaterial || orig instanceof THREE.MeshPhysicalMaterial) {
        const c = orig.clone();
        c.emissive = new THREE.Color('#2563EB');
        c.emissiveIntensity = Math.max(orig.emissiveIntensity ?? 0, 0.12);
        clonedMats.push(c);
        restores.push({ mesh: child, prevMat: orig });
        child.material = c;
      }
    });

    return () => {
      for (const r of restores) {
        r.mesh.material = r.prevMat;
      }
      for (const m of clonedMats) {
        m.dispose();
      }
    };
  }, [selectedNodeId, selectedNode?.type, scene]);

  const boxMetrics = useMemo(() => {
    if (!selectedHighlightBox) return null;
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    selectedHighlightBox.getCenter(center);
    selectedHighlightBox.getSize(size);
    if (
      !Number.isFinite(center.x) ||
      !Number.isFinite(center.y) ||
      !Number.isFinite(center.z) ||
      !Number.isFinite(size.x) ||
      !Number.isFinite(size.y) ||
      !Number.isFinite(size.z) ||
      Math.max(size.x, size.z) > 65
    ) {
      return null;
    }
    const w = Math.max(0.28, size.x + 0.1);
    const h = Math.max(0.1, size.y + 0.08);
    const d = Math.max(0.28, size.z + 0.1);
    const t = 0.022;
    const bars: Array<{ pos: [number, number, number]; args: [number, number, number] }> = [
      { pos: [0, -h / 2, -d / 2], args: [w, t, t] },
      { pos: [0, -h / 2, d / 2], args: [w, t, t] },
      { pos: [-w / 2, -h / 2, 0], args: [t, t, d] },
      { pos: [w / 2, -h / 2, 0], args: [t, t, d] },
      { pos: [0, h / 2, -d / 2], args: [w, t, t] },
      { pos: [0, h / 2, d / 2], args: [w, t, t] },
      { pos: [-w / 2, h / 2, 0], args: [t, t, d] },
      { pos: [w / 2, h / 2, 0], args: [t, t, d] },
      { pos: [-w / 2, 0, -d / 2], args: [t, h, t] },
      { pos: [w / 2, 0, -d / 2], args: [t, h, t] },
      { pos: [-w / 2, 0, d / 2], args: [t, h, t] },
      { pos: [w / 2, 0, d / 2], args: [t, h, t] },
    ];
    return {
      center,
      size,
      w,
      d,
      minY: selectedHighlightBox.min.y,
      maxY: selectedHighlightBox.max.y,
      bars,
    };
  }, [selectedHighlightBox]);

  const haloGeo = useMemo(
    () => (boxMetrics ? new THREE.PlaneGeometry(Math.max(0.32, boxMetrics.w + 0.14), Math.max(0.32, boxMetrics.d + 0.14)) : null),
    [boxMetrics],
  );
  const haloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: '#2563EB',
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    [],
  );
  const frameMat = useMemo(
    () => new THREE.MeshBasicMaterial({ color: '#2563EB', transparent: true, opacity: 0.92 }),
    [],
  );

  useEffect(() => {
    return () => {
      haloGeo?.dispose();
    };
  }, [haloGeo]);
  useEffect(() => {
    return () => {
      haloMat.dispose();
      frameMat.dispose();
    };
  }, [haloMat, frameMat]);

  // Clear floating dimension pill when deselected
  useEffect(() => {
    if (!selectedNodeId || !boxMetrics) {
      if (lastEmitRef.current.nodeId !== null) {
        lastEmitRef.current = { at: performance.now(), nodeId: null, x: -9999, y: -9999 };
        emitStageSBridgeEvent({
          type: 'SELECTION_ANCHOR',
          nodeId: null,
          visible: false,
          screenX: 0,
          screenY: 0,
          dimensionsText: '',
        });
      }
    }
  }, [selectedNodeId, boxMetrics]);

  useFrame(() => {
    if (!selectedNodeId || !boxMetrics) return;
    const now = performance.now();
    if (lastEmitRef.current.nodeId === selectedNodeId && now - lastEmitRef.current.at < 66) return;

    const anchorWorld = new THREE.Vector3(boxMetrics.center.x, boxMetrics.maxY + 0.14, boxMetrics.center.z);
    const ndc = anchorWorld.project(camera);
    const rect = gl.domElement.getBoundingClientRect();
    const rawX = ((ndc.x + 1) * 0.5) * rect.width;
    const rawY = ((1 - ndc.y) * 0.5) * rect.height;
    const screenX = Math.max(24, Math.min(Math.max(24, rect.width - 24), rawX));
    const screenY = Math.max(36, Math.min(Math.max(36, rect.height - 24), rawY));
    const inFront = ndc.z < 1;

    if (
      lastEmitRef.current.nodeId === selectedNodeId &&
      Math.hypot(screenX - lastEmitRef.current.x, screenY - lastEmitRef.current.y) < 2
    ) {
      return;
    }

    lastEmitRef.current = { at: now, nodeId: selectedNodeId, x: screenX, y: screenY };
    emitStageSBridgeEvent({
      type: 'SELECTION_ANCHOR',
      nodeId: selectedNodeId,
      visible: inFront,
      label: String(selectedNode?.name || selectedNode?.metadata?.kind || selectedNode?.type || ''),
      dimensionsText: `${boxMetrics.size.x.toFixed(2)}m × ${boxMetrics.size.z.toFixed(2)}m`,
      screenX: Math.round(screenX),
      screenY: Math.round(screenY),
    });
  });

  if (!selectedNodeId || !boxMetrics || !haloGeo) return null;

  return (
    <group name="SelectionHighlightRig" raycast={() => null}>
      <mesh
        name="SelectionFloorHalo"
        position={[boxMetrics.center.x, Math.max(0.014, boxMetrics.minY + 0.012), boxMetrics.center.z]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={haloGeo}
        material={haloMat}
        raycast={() => null}
      />
      <group
        name="SelectionCornerBrackets"
        position={[boxMetrics.center.x, boxMetrics.center.y, boxMetrics.center.z]}
        raycast={() => null}
      >
        {boxMetrics.bars.map((bar, idx) => (
          <mesh key={idx} position={bar.pos} material={frameMat} raycast={() => null}>
            <boxGeometry args={bar.args} />
          </mesh>
        ))}
      </group>
    </group>
  );
};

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
  const nodes = useScene((s) => s.nodes) as Record<string, any>;
  const selectedLevelId = useViewer((v) => v.selection?.levelId);
  const levelMode = useViewer((v) => v.levelMode);
  const customizationVersion = useStudioStageStore((s) => s.customizationVersion);
  const isolatedUnitId = useStudioStageStore((s) => s.isolatedUnitId);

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
      unitId?: string;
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
      if (!isCanonicalWalkableZone(node)) continue;
      const zone = node as any;

      const levelElevation = levelElevMap.get(zone.parentId) ?? pascalLevelElevs.get(zone.parentId)?.baseY ?? 0;
      const insetPts = insetPolygon2D(zone.polygon as [number, number][], 0.005);

      const shape = new THREE.Shape();
      insetPts.forEach((pt: [number, number], idx: number) => {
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
        unitId: typeof zone.metadata?.unitId === 'string' ? zone.metadata.unitId : undefined,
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

  const dimmedIsolationMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#E2E8F0',
        roughness: 0.9,
        metalness: 0.0,
        transparent: true,
        opacity: 0.34,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [],
  );

  const mergedBatches = useMemo(() => {
    const byMatId = new Map<string, { matKey: string; dimmed: boolean; geos: THREE.BufferGeometry[] }>();
    for (const plate of visiblePlates) {
      const liveZone = (nodes[plate.id] as any) ?? {};
      const isDimmed = Boolean(isolatedUnitId && plate.unitId && plate.unitId !== isolatedUnitId);
      const matId = resolveRoomFloorMaterial(
        plate.roomType,
        liveZone.metadata?.floorMaterial ?? plate.explicitFloor,
        buildingTheme,
      );
      const key = isDimmed ? '__isolated_dimmed__' : matId;
      const g = new THREE.ShapeGeometry(plate.shape);
      g.rotateX(-Math.PI / 2);
      const baseLayerY = isWetZoneRoom(plate.roomType)
        ? FLOOR_ELEVATION_LAYERS_M.wetTile
        : FLOOR_ELEVATION_LAYERS_M.roomFinish;
      const explicitBoost = liveZone.metadata?.floorMaterial ? 0.002 : 0;
      const yLift = isDimmed ? FLOOR_ELEVATION_LAYERS_M.wetTile - 0.004 : baseLayerY + explicitBoost;
      g.translate(0, plate.levelElevation + yLift, 0);
      const bucket = byMatId.get(key) ?? { matKey: matId, dimmed: isDimmed, geos: [] };
      bucket.geos.push(g);
      byMatId.set(key, bucket);
    }
    const out: Array<{ key: string; matId: string; dimmed: boolean; geometry: THREE.BufferGeometry }> = [];
    for (const [key, bucket] of byMatId.entries()) {
      const merged = bucket.geos.length === 1 ? bucket.geos[0]! : mergeGeometries(bucket.geos, false);
      if (merged) out.push({ key, matId: bucket.matKey, dimmed: bucket.dimmed, geometry: merged });
    }
    return out;
  }, [visiblePlates, nodes, buildingTheme, customizationVersion, isolatedUnitId]);

  return (
    <group name="RoomFloorPlates">
      {mergedBatches.map((batch) => (
        <mesh
          key={batch.key}
          name={`zone-floor-${batch.key}`}
          geometry={batch.geometry}
          material={batch.dimmed ? dimmedIsolationMat : getFloorPBRMaterial(batch.matId)}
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

/**
 * WebGPU + WebGL2 safe Wall-Base Ambient Occlusion Contact Skirt (1 draw call).
 * Renders a subtle 14cm floor-to-wall shadow gradient ribbon without custom GLSL.
 */
const WallBaseAOSkirt: React.FC<{ activeLevelId?: string; levelMode: string }> = ({ activeLevelId, levelMode }) => {
  const nodes = useScene((s) => s.nodes) as Record<string, any>;

  const skirtTex = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 32);
      grad.addColorStop(0, 'rgba(15, 23, 42, 0.0)');
      grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.05)');
      grad.addColorStop(1, 'rgba(15, 23, 42, 0.22)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 4, 32);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, []);

  const mergedGeometry = useMemo(() => {
    const pascalLevelElevs = getLevelElevations(nodes);
    const geos: THREE.BufferGeometry[] = [];
    const skirtHeight = 0.14;
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'wall') continue;
      const w = raw as any;
      if (w.wallType === 'railing' || w.metadata?.isBalconyRailing || w.metadata?.wallUse === 'PARAPET') continue;
      if (levelMode === 'solo' && activeLevelId && w.parentId !== activeLevelId) continue;
      if (!Array.isArray(w.start) || !Array.isArray(w.end)) continue;
      const dx = w.end[0] - w.start[0];
      const dz = w.end[1] - w.start[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const elev = pascalLevelElevs.get(w.parentId)?.baseY ?? 0;
      const thick = Math.max(0.12, Number(w.thickness ?? 0.2)) + 0.016;
      const angle = -Math.atan2(dz, dx);
      const cx = (w.start[0] + w.end[0]) / 2;
      const cz = (w.start[1] + w.end[1]) / 2;

      // Two thin vertical planes straddling either face of wall base
      for (const sideSign of [-1, 1]) {
        const g = new THREE.PlaneGeometry(Math.max(0.1, len - 0.04), skirtHeight);
        if (sideSign < 0) g.rotateY(Math.PI);
        g.translate(0, skirtHeight / 2, (thick / 2) * sideSign);
        g.rotateY(angle);
        g.translate(cx, elev + FLOOR_ELEVATION_LAYERS_M.roomFinish + 0.002, cz);
        geos.push(g);
      }
    }
    if (geos.length === 0) return null;
    const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
    geos.forEach((g) => {
      if (g !== merged) g.dispose();
    });
    return merged;
  }, [nodes, activeLevelId, levelMode]);

  useEffect(() => {
    return () => {
      mergedGeometry?.dispose();
    };
  }, [mergedGeometry]);

  useEffect(() => {
    return () => {
      skirtTex.dispose();
    };
  }, [skirtTex]);

  if (!mergedGeometry) return null;

  return (
    <mesh name="StageW2WallBaseAOSkirt" geometry={mergedGeometry} raycast={() => null}>
      <meshBasicMaterial
        map={skirtTex}
        transparent
        opacity={0.85}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
};

/**
 * Stage X Architectural Interior Detailing (4 merged draw calls, WebGPU+WebGL2 safe):
 * 1) 90mm Baseboard skirting boards along walls
 * 2) Recessed door architrave casings
 * 3) Pleated linen side curtains flanking windows & sliding doors
 * 4) Minimalist framed wall art canvases in Living & Bedrooms
 */
const ArchitecturalInteriorDetailing: React.FC<{
  activeLevelId?: string;
  levelMode: string;
  wallMode: string;
  walkthroughProActive: boolean;
}> = ({ activeLevelId, levelMode, wallMode, walkthroughProActive }) => {
  const nodes = useScene((s) => s.nodes) as Record<string, any>;

  const batches = useMemo(() => {
    const elevs = getLevelElevations(nodes);
    const skirtingGeos: THREE.BufferGeometry[] = [];
    const trimGeos: THREE.BufferGeometry[] = [];
    const curtainGeos: THREE.BufferGeometry[] = [];
    const artCanvasGeos: THREE.BufferGeometry[] = [];

    const pushBox = (
      target: THREE.BufferGeometry[],
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      rotY: number,
    ) => {
      const g = new THREE.BoxGeometry(Math.max(0.015, w), Math.max(0.015, h), Math.max(0.012, d));
      if (rotY) g.rotateY(rotY);
      g.translate(x, y, z);
      target.push(g);
    };

    const allZones: Array<{ parentId: string; cx: number; cz: number }> = [];
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'zone') continue;
      const z = raw as any;
      if (!Array.isArray(z.polygon) || z.polygon.length < 3) continue;
      const cx = z.polygon.reduce((s: number, p: [number, number]) => s + p[0], 0) / z.polygon.length;
      const cz = z.polygon.reduce((s: number, p: [number, number]) => s + p[1], 0) / z.polygon.length;
      allZones.push({ parentId: String(z.parentId || ''), cx, cz });
    }

    const wallsByLevel = new Map<string, any[]>();
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'wall') continue;
      const w = raw as any;
      if (w.wallType === 'railing' || w.metadata?.isBalconyRailing || w.metadata?.wallUse === 'PARAPET') continue;
      if (levelMode === 'solo' && activeLevelId && w.parentId !== activeLevelId) continue;
      if (!Array.isArray(w.start) || !Array.isArray(w.end)) continue;
      const arr = wallsByLevel.get(w.parentId) ?? [];
      arr.push(w);
      wallsByLevel.set(w.parentId, arr);

      const dx = w.end[0] - w.start[0];
      const dz = w.end[1] - w.start[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.35) continue;
      const angle = -Math.atan2(dz, dx);
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      const elev = elevs.get(w.parentId)?.baseY ?? 0;
      const thick = Math.max(0.11, Number(w.thickness ?? 0.18));
      const baseFloorY = elev + FLOOR_ELEVATION_LAYERS_M.roomFinish;
      const cx = (w.start[0] + w.end[0]) / 2;
      const cz = (w.start[1] + w.end[1]) / 2;

      // 90mm beveled baseboard skirting + subtle 2mm top cap along both wall faces
      for (const side of [-1, 1]) {
        const off = (thick / 2 + 0.008) * side;
        pushBox(skirtingGeos, Math.max(0.15, len - 0.04), 0.09, 0.018, cx + nx * off, baseFloorY + 0.045, cz + nz * off, angle);
        pushBox(skirtingGeos, Math.max(0.15, len - 0.04), 0.014, 0.024, cx + nx * off, baseFloorY + 0.095, cz + nz * off, angle);
      }
    }

    // Door architrave casings + Pleated window curtains (inward face, full-wall / walkthrough mode)
    for (const raw of Object.values(nodes)) {
      if (!raw || ((raw as any).type !== 'door' && (raw as any).type !== 'window')) continue;
      const n = raw as any;
      const wall = n.parentId ? (nodes[n.parentId] as any) : null;
      if (!wall || !Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
      if (levelMode === 'solo' && activeLevelId && wall.parentId !== activeLevelId) continue;

      const elev = elevs.get(wall.parentId)?.baseY ?? 0;
      const dx = wall.end[0] - wall.start[0];
      const dz = wall.end[1] - wall.start[1];
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;
      const angle = -Math.atan2(dz, dx);
      const along = Array.isArray(n.position) ? Number(n.position[0] ?? len / 2) : len / 2;
      const wx = wall.start[0] + ux * along;
      const wz = wall.start[1] + uz * along;
      const thick = Math.max(0.12, Number(wall.thickness ?? 0.18));
      const baseFloorY = elev + FLOOR_ELEVATION_LAYERS_M.roomFinish;
      const wallH = Number(wall.height ?? 1.55);
      const isWallCut = !walkthroughProActive && wallH < 2.15;

      if (n.type === 'door') {
        const cat = String(n.metadata?.category || '');
        if (cat === 'open_kitchen_archway' || cat === 'open_kitchen_counter' || cat === 'open_passage') continue;
        const dw = Number(n.width ?? 0.95);
        const dh = isWallCut ? Math.min(Number(n.height ?? 2.12), Math.max(1.1, wallH - 0.02)) : Number(n.height ?? 2.12);
        const dDepth = thick + 0.036;
        pushBox(trimGeos, 0.055, dh, dDepth, wx - ux * (dw / 2 + 0.025), baseFloorY + dh / 2, wz - uz * (dw / 2 + 0.025), angle);
        pushBox(trimGeos, 0.055, dh, dDepth, wx + ux * (dw / 2 + 0.025), baseFloorY + dh / 2, wz + uz * (dw / 2 + 0.025), angle);
        pushBox(trimGeos, dw + 0.11, 0.055, dDepth, wx, baseFloorY + dh - 0.025, wz, angle);
      } else if (n.type === 'window' && Number(n.width ?? 1.0) >= 0.85 && !isWallCut) {
        // Pleated linen floor-to-ceiling curtains facing inward room side in full-height / walkthrough view
        let inSign = 1;
        let bestDist = Infinity;
        for (const zInfo of allZones) {
          if (zInfo.parentId !== String(wall.parentId || '')) continue;
          const d = Math.hypot(zInfo.cx - wx, zInfo.cz - wz);
          if (d < bestDist) {
            bestDist = d;
            inSign = (zInfo.cx - wx) * nx + (zInfo.cz - wz) * nz >= 0 ? 1 : -1;
          }
        }
        const ww = Number(n.width ?? 1.2);
        const drapeH = Math.max(2.35, wallH - 0.12);
        const drapeW = Math.min(0.4, Math.max(0.22, ww * 0.22));
        const offN = thick / 2 + 0.075;
        for (const sideEnd of [-1, 1]) {
          const baseOffAlong = sideEnd * (ww / 2 + drapeW * 0.16);
          for (let pleat = 0; pleat < 3; pleat++) {
            const pAlong = baseOffAlong + sideEnd * ((pleat - 1) * 0.06);
            const pNorm = (offN + (pleat % 2 === 0 ? 0.02 : -0.01)) * inSign;
            pushBox(
              curtainGeos,
              drapeW * 0.34,
              drapeH,
              0.042,
              wx + ux * pAlong + nx * pNorm,
              baseFloorY + drapeH / 2,
              wz + uz * pAlong + nz * pNorm,
              angle,
            );
          }
        }
        // Dark anodized rod track just above window
        pushBox(
          trimGeos,
          ww + drapeW * 1.35,
          0.024,
          0.028,
          wx + nx * (offN * inSign),
          baseFloorY + drapeH + 0.018,
          wz + nz * (offN * inSign),
          angle,
        );
      }
    }

    // Framed Minimalist Wall Art on longest solid room wall of Living / Bedroom zones
    for (const raw of Object.values(nodes)) {
      if (!raw || (raw as any).type !== 'zone') continue;
      const z = raw as any;
      if (levelMode === 'solo' && activeLevelId && z.parentId !== activeLevelId) continue;
      if (!/living|bed|master/i.test(String(z.name || z.metadata?.type || ''))) continue;
      const lvlWalls = wallsByLevel.get(z.parentId) ?? [];
      if (lvlWalls.length === 0 || !Array.isArray(z.polygon) || z.polygon.length < 3) continue;
      const zcx = z.polygon.reduce((s: number, p: [number, number]) => s + p[0], 0) / z.polygon.length;
      const zcz = z.polygon.reduce((s: number, p: [number, number]) => s + p[1], 0) / z.polygon.length;
      const bestWall = lvlWalls
        .filter((w: any) => Math.hypot((w.end[0] ?? 0) - (w.start[0] ?? 0), (w.end[1] ?? 0) - (w.start[1] ?? 0)) >= 2.2)
        .sort((a: any, b: any) => {
          const da = Math.hypot((a.start[0] + a.end[0]) / 2 - zcx, (a.start[1] + a.end[1]) / 2 - zcz);
          const db = Math.hypot((b.start[0] + b.end[0]) / 2 - zcx, (b.start[1] + b.end[1]) / 2 - zcz);
          return da - db;
        })[0];
      if (!bestWall) continue;
      const dx = bestWall.end[0] - bestWall.start[0];
      const dz = bestWall.end[1] - bestWall.start[1];
      const wLen = Math.hypot(dx, dz) || 1;
      const ux = dx / wLen;
      const uz = dz / wLen;
      const nx = -uz;
      const nz = ux;
      const wcx = (bestWall.start[0] + bestWall.end[0]) / 2;
      const wcz = (bestWall.start[1] + bestWall.end[1]) / 2;
      const dotSign = (zcx - wcx) * nx + (zcz - wcz) * nz >= 0 ? 1 : -1;
      const thick = Math.max(0.12, Number(bestWall.thickness ?? 0.18));
      const elev = elevs.get(z.parentId)?.baseY ?? 0;
      const bwH = Number(bestWall.height ?? 1.55);
      const wallCut = !walkthroughProActive && bwH < 2.15;
      const artY = elev + (wallCut ? Math.min(0.88, Math.max(0.64, bwH * 0.56)) : 1.55);
      const artH = wallCut ? 0.44 : 0.78;
      const artW = 0.88;
      const angle = -Math.atan2(dz, dx);
      const off = (thick / 2 + 0.018) * dotSign;
      pushBox(trimGeos, artW + 0.06, artH + 0.06, 0.025, wcx + nx * off, artY, wcz + nz * off, angle);
      pushBox(artCanvasGeos, artW, artH, 0.032, wcx + nx * (off + dotSign * 0.006), artY, wcz + nz * (off + dotSign * 0.006), angle);
    }

    const mergeSafe = (geos: THREE.BufferGeometry[]) => {
      if (geos.length === 0) return null;
      const merged = geos.length === 1 ? geos[0]! : mergeGeometries(geos, false);
      geos.forEach((g) => { if (g !== merged) g.dispose(); });
      return merged;
    };

    return {
      skirtingGeo: mergeSafe(skirtingGeos),
      trimGeo: mergeSafe(trimGeos),
      curtainGeo: mergeSafe(curtainGeos),
      artCanvasGeo: mergeSafe(artCanvasGeos),
    };
  }, [nodes, activeLevelId, levelMode, wallMode, walkthroughProActive]);

  useEffect(() => {
    return () => {
      batches.skirtingGeo?.dispose();
      batches.trimGeo?.dispose();
      batches.curtainGeo?.dispose();
      batches.artCanvasGeo?.dispose();
    };
  }, [batches]);

  return (
    <group name="StageXInteriorDetailing" raycast={() => null}>
      {batches.skirtingGeo && (
        <mesh geometry={batches.skirtingGeo} receiveShadow>
          <meshStandardMaterial color="#F2EFE8" roughness={0.55} metalness={0.04} />
        </mesh>
      )}
      {batches.trimGeo && (
        <mesh geometry={batches.trimGeo} receiveShadow>
          <meshStandardMaterial color="#3A352F" roughness={0.42} metalness={0.18} />
        </mesh>
      )}
      {batches.curtainGeo && (
        <mesh geometry={batches.curtainGeo} receiveShadow>
          <meshStandardMaterial color="#F6F2E9" roughness={0.92} metalness={0.0} />
        </mesh>
      )}
      {batches.artCanvasGeo && (
        <mesh geometry={batches.artCanvasGeo}>
          <meshStandardMaterial color="#D8C3AE" roughness={0.82} metalness={0.02} />
        </mesh>
      )}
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
        new BloomEffect({
          mipmapBlur: true,
          luminanceThreshold: 1.05,
          intensity: 0.40,
        }),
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
        if (h < 1.15 || h > 2.05) continue;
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
      capMaterial: new THREE.MeshStandardMaterial({ color: '#E6E8EC', roughness: 0.72, metalness: 0.04 }),
      bandMaterial: new THREE.MeshStandardMaterial({ color: '#CBD2DA', roughness: 0.56, metalness: 0.14 }),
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
    bgColor: string;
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
    bgColor: '#F1F4F8',
    fogColor: '#F1F4F8',
    envIntensity: 0.92,
    sunPos: [48, 28, 22],
    sunColor: '#F4F7FC',
    sunIntensity: 1.35,
    hemiSky: '#E6EFFA',
    hemiGround: '#D9DDE3',
    hemiIntensity: 0.65,
    interiorGlow: false,
    pascalTimeOfDay: 'dawn',
  },
  midday: {
    exposure: 1.07,
    bgColor: '#F4F5F7',
    fogColor: '#F4F5F7',
    envIntensity: 1.02,
    sunPos: [32, 46, 26],
    sunColor: '#FFF6E8',
    sunIntensity: 1.65,
    hemiSky: '#DCEBFF',
    hemiGround: '#D6C4AD',
    hemiIntensity: 0.78,
    interiorGlow: false,
    pascalTimeOfDay: 'midday',
  },
  golden: {
    exposure: 1.06,
    bgColor: '#F6F2EC',
    fogColor: '#F6F2EC',
    envIntensity: 0.92,
    sunPos: [-44, 16, 36],
    sunColor: '#FFD9A8',
    sunIntensity: 1.55,
    hemiSky: '#FBE8D0',
    hemiGround: '#D6CEC4',
    hemiIntensity: 0.58,
    interiorGlow: true,
    pascalTimeOfDay: 'golden',
  },
  evening: {
    exposure: 1.12,
    bgColor: '#DDE3EC',
    fogColor: '#DDE3EC',
    envIntensity: 0.88,
    sunPos: [-28, 38, -40],
    sunColor: '#FFE4B5',
    sunIntensity: 0.95,
    hemiSky: '#D5DEEE',
    hemiGround: '#C3CAD6',
    hemiIntensity: 0.72,
    interiorGlow: true,
    pascalTimeOfDay: 'golden',
  },
};

export const ArchitecturalEnvironment: React.FC = () => {
  const { scene, camera, gl, controls, size } = useThree();
  const nodes = useScene((s) => s.nodes) as Record<string, any>;
  const lightingPreset = useStudioStageStore((s) => s.lightingPreset);
  const displayedLevels = useStudioStageStore(s => s.displayedLevels);
  const showSiteContext = useStudioStageStore((s) => s.showSiteContext);
  const customizationVersion = useStudioStageStore((s) => s.customizationVersion);
  const pendingRenderRequest = useStudioStageStore((s) => s.pendingRenderRequest);
  const isolatedUnitId = useStudioStageStore((s) => s.isolatedUnitId);
  const showRoomLabels = useStudioStageStore((s) => s.showRoomLabels);
  const walkthroughProActive = useStudioStageStore((s) => s.walkthroughProActive);
  const ultraGiActive = useStudioStageStore((s) => s.ultraGiActive);
  const siteBuiltRef = useRef<BuiltSiteAmenities3D | null>(null);
  const lastBadgeEmitRef = useRef(0);
  const lastBadgeSigRef = useRef('');
  const prevIsolatedUnitRef = useRef<string | null>(null);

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

  const sceneStructureKey = useMemo(() => {
    const entries = Object.values(nodes) as Array<{ type?: string; parentId?: string }>;
    let levels = 0;
    let walls = 0;
    let slabs = 0;
    let doors = 0;
    let windows = 0;
    let items = 0;
    for (const node of entries) {
      if (node.type === 'level') levels += 1;
      else if (node.type === 'wall') walls += 1;
      else if (node.type === 'slab') slabs += 1;
      else if (node.type === 'door') doors += 1;
      else if (node.type === 'window') windows += 1;
      else if (node.type === 'item') items += 1;
    }
    return `${levels}:${walls}:${slabs}:${doors}:${windows}:${items}`;
  }, [nodes]);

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
  }, [sceneStructureKey, gl, scene, camera]);

  useLayoutEffect(() => observeOpenEndMarkers(scene), [scene]);
  useEffect(() => {
    const report = () => {
      const openEndEls = Array.from(document.querySelectorAll('[data-open-wall-end], [aria-label="Not joined"], [aria-label="Wall end not joined"]'));
      const visibleDom = openEndEls.filter((el) => {
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.01;
      }).length;
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let notJoinedTextCount = 0;
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (!/not joined/i.test(node.textContent || '')) continue;
        const p = node.parentElement;
        if (!p) continue;
        const s = getComputedStyle(p);
        if (s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.01) {
          notJoinedTextCount++;
        }
      }
      return { visibleOpenEndEls: visibleDom, visibleNotJoinedBadges: notJoinedTextCount };
    };
    (window as any).__STAGE_Z2_INTERIOR_CLEAN__ = report;
    return () => {
      if ((window as any).__STAGE_Z2_INTERIOR_CLEAN__ === report) delete (window as any).__STAGE_Z2_INTERIOR_CLEAN__;
    };
  }, []);

  useFrame((state) => {
    siteBuiltRef.current?.update(state.clock.elapsedTime);
    const cfg = LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = ultraGiActive ? cfg.exposure * 1.04 : cfg.exposure;
    (window as any).__STAGE_S_LIGHTING__ = lightingPreset;
    const nowBadge = performance.now();
    if (showRoomLabels && !walkthroughProActive && nowBadge - lastBadgeEmitRef.current >= 160) {
      lastBadgeEmitRef.current = nowBadge;
      const rect = gl.domElement.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const allZones = Object.values(nodes).filter((n: any) => isCanonicalWalkableZone(n)) as any[];
        const levelZones = selectedLevelId ? allZones.filter((z) => z.parentId === selectedLevelId) : [];
        const activeZones = levelZones.length > 0 ? levelZones : allZones;
        const lvlId = activeZones[0]?.parentId ?? selectedLevelId ?? '';
        const pascalElevs = getLevelElevations(nodes);
        const candidates: Array<{
          zoneId: string;
          roomId: string;
          name: string;
          roomType: string;
          areaSqm: number;
          unitId?: string;
          screenX: number;
          screenY: number;
          visible: boolean;
          isolatedOut?: boolean;
        }> = [];
        const tmpV = new THREE.Vector3();
        for (const z of activeZones) {
          let sx = 0;
          let sz = 0;
          for (const [px, pz] of z.polygon) {
            sx += px;
            sz += pz;
          }
          const cx = sx / z.polygon.length;
          const cz = sz / z.polygon.length;
          const baseY = pascalElevs.get(z.parentId)?.baseY ?? 0;
          tmpV.set(cx, baseY + 0.35, cz).project(camera);
          const screenX = (tmpV.x * 0.5 + 0.5) * rect.width;
          const screenY = (-tmpV.y * 0.5 + 0.5) * rect.height;
          const inView =
            tmpV.z > -1 &&
            tmpV.z < 1 &&
            screenX >= 24 &&
            screenX <= rect.width - 24 &&
            screenY >= 40 &&
            screenY <= rect.height - 40;
          const areaSqMm = Number(z.metadata?.areaSqMm ?? 0);
          let areaSqm = areaSqMm > 0 ? areaSqMm / 1_000_000 : 0;
          if (areaSqm <= 0) {
            let s = 0;
            for (let i = 0; i < z.polygon.length; i++) {
              const a = z.polygon[i]!;
              const b = z.polygon[(i + 1) % z.polygon.length]!;
              s += a[0] * b[1] - b[0] * a[1];
            }
            areaSqm = Math.abs(s) / 2;
          }
          if (!inView || areaSqm < (isolatedUnitId ? 2.2 : 3.6)) continue;
          if (/duct|shaft|chase/i.test(z.name || '')) continue;
          const unitId = typeof z.metadata?.unitId === 'string' ? z.metadata.unitId : undefined;
          const isolatedOut = Boolean(isolatedUnitId && unitId && unitId !== isolatedUnitId);
          if (isolatedOut) continue;
          candidates.push({
            zoneId: z.id,
            roomId: String(z.metadata?.canonicalRoomId ?? z.id),
            name: String(z.name || 'Room'),
            roomType: String(z.metadata?.type || 'room'),
            areaSqm: Math.round(areaSqm * 10) / 10,
            unitId,
            screenX: Math.round(screenX),
            screenY: Math.round(screenY),
            visible: true,
            isolatedOut: false,
          });
        }
        // Keep up to 14 largest non-overlapping badges (spread > 68px apart)
        candidates.sort((a, b) => b.areaSqm - a.areaSqm);
        const badges: typeof candidates = [];
        for (const c of candidates) {
          const tooClose = badges.some(
            (b) => Math.abs(b.screenX - c.screenX) < 76 && Math.abs(b.screenY - c.screenY) < 26,
          );
          if (!tooClose) badges.push(c);
          if (badges.length >= 14) break;
        }
        const sig = `${lvlId}:${isolatedUnitId ?? ''}:${badges.map((b) => `${b.zoneId}@${b.screenX},${b.screenY}`).join('|')}`;
        if (sig !== lastBadgeSigRef.current) {
          lastBadgeSigRef.current = sig;
          emitStageSBridgeEvent({
            type: 'ROOM_BADGES_PROJECTION',
            levelId: lvlId,
            badges,
          });
        }
      }
    }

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

  // Cached offline procedural studio cyclorama texture + stucco bump (ZERO grass/trees/driveway)
  const stuccoBumpTexture = useMemo(() => createProceduralStuccoBumpTexture(), []);
  const cycloramaTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
    grad.addColorStop(0, '#FFFFFF');
    grad.addColorStop(0.55, '#F8F9FA');
    grad.addColorStop(1, '#EDEFF3');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }, []);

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

    const isWebGPU = Boolean((gl as any)?.isWebGPURenderer);
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    gl.shadowMap.enabled = true;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    gl.shadowMap.type = isWebGPU ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = ultraGiActive ? cfg.exposure * 1.04 : cfg.exposure;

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

    // Keep scene.background = null so @pascal-app/viewer's WebGPU TSL layer-pass composites cleanly;
    // StudioSkyDome renders the uniform studio cyclorama backdrop behind all 3D geometry.
    scene.background = null;
    scene.environment = envTex;
    if ('environmentIntensity' in scene) {
      (scene as any).environmentIntensity = cfg.envIntensity;
    }

    const fog = new THREE.Fog(cfg.fogColor, 160, 420);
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

        const activeIds = new Set<string>();
        const activePickIds = new Set<string>();
        const resolvePickCandidate = (hitObj: THREE.Object3D, hitPoint: THREE.Vector3) => {
          let p: THREE.Object3D | null = hitObj;
          while (p) {
            if (
              p.name === 'StudioCycloramaFloor' ||
              p.name === 'StudioContactShadowPlinth' ||
              p.name === 'ArchitecturalCapsAndFascia' ||
              p.name === 'SelectionHighlightOverlay' ||
              p.name === 'SelectionHighlightRig' ||
              p.name === 'SelectionFloorHalo' ||
              p.name === 'SelectionCornerBrackets'
            ) {
              return null;
            }
            p = p.parent;
          }
          const singleMat = hitObj instanceof THREE.Mesh
            ? (Array.isArray(hitObj.material) ? hitObj.material[0] : hitObj.material)
            : undefined;
          if (singleMat && singleMat.transparent && (singleMat.opacity ?? 1) === 0) {
            return null;
          }

          let cur: THREE.Object3D | null = hitObj;
          while (cur) {
            const pk = cur.userData?.pickKind as StageTPickKind | undefined;
            const nid = typeof cur.userData?.nodeId === 'string' ? cur.userData.nodeId : null;
            if (pk && nid && nodes[nid]) {
              const pri = pk === 'furniture' ? 1 : pk === 'door' ? 2 : pk === 'window' ? 3 : 4;
              return { nodeId: nid, node: nodes[nid], isZoneFloor: pk === 'room', nType: pk === 'room' ? 'room' : (pk === 'furniture' ? 'item' : pk), pickKind: pk, priority: pri, hitObject: hitObj };
            }
            cur = cur.parent;
          }

          if (hitObj.userData?.isZoneFloor) {
            const activeZones = Object.values(nodes).filter(
              (n: any) =>
                n &&
                n.type === 'zone' &&
                Array.isArray(n.polygon) &&
                n.polygon.length >= 3 &&
                (levelMode !== 'solo' || !selectedLevelId || n.parentId === selectedLevelId),
            ) as any[];
            const matchedZone = activeZones.find((z) => pointInPoly2D(hitPoint.x, hitPoint.z, z.polygon));
            if (matchedZone) {
              return { nodeId: matchedZone.id, node: matchedZone, isZoneFloor: true, nType: 'room', pickKind: 'room' as const, priority: 4, hitObject: hitObj };
            }
            return null;
          }

          const resolved = resolvePascalNodeIdFromObject(hitObj, nodes);
          if (!resolved) return null;
          const rawType = resolved.isZoneFloor ? 'room' : String(resolved.node?.type || '');
          if (rawType === 'item') return { ...resolved, nType: 'item', pickKind: 'furniture' as const, priority: 1, hitObject: hitObj };
          if (rawType === 'door') return { ...resolved, nType: 'door', pickKind: 'door' as const, priority: 2, hitObject: hitObj };
          if (rawType === 'window') return { ...resolved, nType: 'window', pickKind: 'window' as const, priority: 3, hitObject: hitObj };
          if (rawType === 'wall') return { ...resolved, nType: 'wall', pickKind: 'wall' as const, priority: 4, hitObject: hitObj };
          if (rawType === 'room' || rawType === 'zone') return { ...resolved, nType: 'room', pickKind: 'room' as const, priority: 4, hitObject: hitObj };
          return null;
        };
        void activeIds;
        void activePickIds;

    const pickAtPointer = (clientX: number, clientY: number) => {
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);

      const hits = raycaster.intersectObjects(scene.children, true);
      const candidates: Array<{
        nodeId: string;
        node: any;
        isZoneFloor: boolean;
        nType: string;
        pickKind: StageTPickKind;
        priority: number;
        distance: number;
        hitObject: THREE.Object3D;
      }> = [];

      for (const hit of hits) {
        if (!hit.object.visible) continue;
        const cand = resolvePickCandidate(hit.object, hit.point);
        if (cand) {
          candidates.push({ ...cand, distance: hit.distance });
        }
      }

      // Stage T Analytical Ray-Box Priority Sweep over visible active-level Furniture (1), Doors (2) & Windows (3)
      // Guarantees Door / Window / Furniture clicks NEVER lose to surrounding walls or Room floor plates!
      const pascalLevelElevs = getLevelElevations(nodes);
      const hitPt = new THREE.Vector3();
      const box = new THREE.Box3();
      const matchesLevel = (n: any) => {
        if (levelMode !== 'solo' || !selectedLevelId) return true;
        if (n.parentId === selectedLevelId) return true;
        const p = n.parentId ? nodes[n.parentId] : null;
        return Boolean(p && p.parentId === selectedLevelId);
      };
      for (const raw of Object.values(nodes)) {
        const n = raw as any;
        if (!n || (n.type !== 'item' && n.type !== 'door' && n.type !== 'window')) continue;
        if (!matchesLevel(n)) continue;
        const regObj = sceneRegistry.nodes.get(n.id);
        const obj =
          (regObj && regObj.visible ? regObj : null) ||
          scene.getObjectByName(`stage-t-${n.id}`) ||
          scene.getObjectByName(n.id);
        let hasBox = false;
        const dims = Array.isArray(n.asset?.dimensions) ? n.asset.dimensions : [1.0, 0.8, 0.8];
        const expectedSpan = n.type === 'item'
          ? Math.max(Number(dims[0] ?? 1), Number(dims[2] ?? 1), 1.5)
          : Math.max(Number(n.width ?? 1), 2.0);
        const safeObjBox = getSafeObjectBox(obj, expectedSpan);
        if (safeObjBox) {
          box.copy(safeObjBox);
          hasBox = true;
        }
        if (!hasBox && (n.type === 'door' || n.type === 'window') && n.parentId && nodes[n.parentId]) {
          const w = nodes[n.parentId] as any;
          const dx = (w.end?.[0] ?? 0) - (w.start?.[0] ?? 0);
          const dz = (w.end?.[1] ?? 0) - (w.start?.[1] ?? 0);
          const len = Math.hypot(dx, dz) || 1;
          const ux = dx / len;
          const uz = dz / len;
          const along = Array.isArray(n.position) ? Number(n.position[0] ?? len / 2) : len / 2;
          const cy = Array.isArray(n.position) ? Number(n.position[1] ?? 1.0) : 1.0;
          const baseY = pascalLevelElevs.get(w.parentId)?.baseY ?? 0;
          const wx = (w.start?.[0] ?? 0) + ux * along;
          const wz = (w.start?.[1] ?? 0) + uz * along;
          const span = Math.max(0.6, Number(n.width ?? 1.0));
          const hx = (Math.abs(ux) * span + Math.abs(uz) * 0.42) * 0.52;
          const hz = (Math.abs(uz) * span + Math.abs(ux) * 0.42) * 0.52;
          const hy = Math.max(0.4, Number(n.height ?? 1.4) * 0.5);
          box.set(
            new THREE.Vector3(wx - hx, baseY + Math.max(0.05, cy - hy), wz - hz),
            new THREE.Vector3(wx + hx, baseY + cy + hy, wz + hz),
          );
          hasBox = true;
        } else if (!hasBox && n.type === 'item' && Array.isArray(n.position)) {
          const itemParent = n.parentId ? (nodes[n.parentId] as any) : null;
          const itemLevelId = itemParent?.type === 'ceiling' ? itemParent.parentId : n.parentId;
          const baseY = pascalLevelElevs.get(itemLevelId)?.baseY ?? 0;
          const dims = n.asset?.dimensions ?? [1.0, 0.8, 0.8];
          const rotY = Array.isArray(n.rotation) ? Number(n.rotation[1] ?? 0) : 0;
          const wM = Number(dims[0] ?? 1.0);
          const hM = Number(dims[1] ?? 0.8);
          const dM = Number(dims[2] ?? 0.8);
          const hx = (Math.abs(Math.cos(rotY)) * wM + Math.abs(Math.sin(rotY)) * dM) * 0.52;
          const hz = (Math.abs(Math.sin(rotY)) * wM + Math.abs(Math.cos(rotY)) * dM) * 0.52;
          const px = Number(n.position[0] ?? 0);
          const py = baseY + Number(n.position[1] ?? 0);
          const pz = Number(n.position[2] ?? 0);
          box.set(new THREE.Vector3(px - hx, py, pz - hz), new THREE.Vector3(px + hx, py + Math.max(0.35, hM), pz + hz));
          hasBox = true;
        }
        if (hasBox && obj && raycaster.ray.intersectBox(box, hitPt)) {
          const dist = raycaster.ray.origin.distanceTo(hitPt);
          const pk: StageTPickKind = n.type === 'item' ? 'furniture' : n.type;
          const pri = pk === 'furniture' ? 1 : pk === 'door' ? 2 : 3;
          candidates.push({
            nodeId: n.id,
            node: n,
            isZoneFloor: false,
            nType: n.type,
            pickKind: pk,
            priority: pri,
            distance: dist,
            hitObject: obj,
          });
        }
      }

      if (candidates.length === 0) return null;
      const foreground = candidates.filter((candidate) => candidate.priority < 4);
      if (foreground.length > 0) {
        const minForegroundDist = Math.min(...foreground.map((candidate) => candidate.distance));
        const frontmost = foreground.filter(
          (candidate) => candidate.distance <= minForegroundDist + 0.55,
        );
        frontmost.sort((a, b) => a.priority - b.priority || a.distance - b.distance);
        return frontmost[0]!;
      }
      candidates.sort((a, b) => a.distance - b.distance);
      return candidates[0]!;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerUp = (e: PointerEvent) => {
      if (walkthroughMode || e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      const picked = pickAtPointer(e.clientX, e.clientY);
      if (!picked) {
        studioStageStore.setSelectedEntity(null, null);
        try {
          useViewer.getState().setSelection({ selectedIds: [] });
        } catch {
          // ignore
        }
        emitStageSBridgeEvent({ type: 'ENTITY_SELECTED', pickKind: null, nodeId: null });
        emitStageSBridgeEvent({ type: 'NODE_SELECTED', nodeId: null });
        emitStageSBridgeEvent({
          type: 'SELECTION_ANCHOR',
          nodeId: null,
          visible: false,
          screenX: 0,
          screenY: 0,
          dimensionsText: '',
        });
        return;
      }
      studioStageStore.setSelectedEntity(picked.nodeId, picked.pickKind);
      try {
        useViewer.getState().setSelection({ selectedIds: [picked.nodeId] });
      } catch {
        // ignore if viewer selection rejects custom node id
      }
      const rawName = String(picked.node?.name || picked.node?.metadata?.kind || picked.nodeId);
      const canonicalId =
        picked.pickKind === 'room'
          ? (picked.node?.metadata?.canonicalRoomId ?? picked.node?.metadata?.canonicalId)
          : picked.pickKind === 'furniture'
            ? (picked.node?.metadata?.canonicalItemId ?? picked.node?.metadata?.canonicalId)
            : (picked.node?.metadata?.canonicalId ?? picked.nodeId);
      emitStageSBridgeEvent({
        type: 'ENTITY_SELECTED',
        pickKind: picked.pickKind,
        canonicalId,
        nodeId: picked.nodeId,
        label: rawName,
        currentProps: picked.node,
      });
      emitStageSBridgeEvent({
        type: 'NODE_SELECTED',
        nodeId: picked.nodeId,
        nodeType: picked.nType === 'room' ? 'zone' : picked.nType,
        nodeData: picked.node,
      });
    };

    const onPointerMove = (e: PointerEvent) => {
      if (walkthroughMode || e.buttons !== 0) {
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

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (!studioStageStore.getState().selectedNodeId) return;
      studioStageStore.setSelectedEntity(null, null);
      try {
        useViewer.getState().setSelection({ selectedIds: [] });
      } catch {
        // ignore
      }
      emitStageSBridgeEvent({ type: 'ENTITY_SELECTED', pickKind: null, nodeId: null });
      emitStageSBridgeEvent({ type: 'NODE_SELECTED', nodeId: null });
      emitStageSBridgeEvent({
        type: 'SELECTION_ANCHOR',
        nodeId: null,
        visible: false,
        screenX: 0,
        screenY: 0,
        dimensionsText: '',
      });
    };

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointermove', onPointerMove);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearHoverHighlight();
      dom.style.cursor = '';
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [gl, scene, camera, nodes, walkthroughMode, showMeasurements, levelMode, selectedLevelId]);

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
          (nameLower.includes('ground') && !nameLower.includes('architectural') && !nameLower.includes('studio'))
        ) {
          obj.visible = false;
          return;
        }
        if (obj.name?.startsWith('stage-t-') || obj.userData?.pickKind) {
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
          } else if (pNode.type === 'wall') {
            const wallUse = String(pMeta.wallUse || '');
            const isRailing = pNode.wallType === 'railing' || Boolean(pMeta.isBalconyRailing) || wallUse === 'PARAPET';
            if (!isRailing) {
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
              if (isNodeMat || explicitWallMat || activeThemeId) {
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
    const timers = [80, 350, 900].map((delay) => window.setTimeout(runSweep, delay));
    return () => {
      sweepFnRef.current = null;
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [scene, nodes, stuccoBumpTexture, customizationVersion]);

  // Expose lightweight world->viewport projection helper for automated Playwright click picking
  useEffect(() => {
    const dom = gl.domElement;
    const projectTargetFn = (pickKind: StageTPickKind, preferredId?: string) => {
      const rect = dom.getBoundingClientRect();
      const targetType = pickKind === 'furniture' ? 'item' : pickKind === 'room' ? 'zone' : pickKind;
      const pascalLevelElevs = getLevelElevations(nodes);
      const matchesLevel = (n: any) => {
        if (levelMode !== 'solo' || !selectedLevelId) return true;
        if (n.parentId === selectedLevelId) return true;
        const p = n.parentId ? nodes[n.parentId] : null;
        return Boolean(p && p.parentId === selectedLevelId);
      };
      const levelMatches = Object.values(nodes).filter(
        (n: any) => n && n.type === targetType && matchesLevel(n),
      ) as any[];
      const allMatches = levelMatches.length > 0
        ? levelMatches
        : (Object.values(nodes).filter((n: any) => n && n.type === targetType) as any[]);
      const pickPreferred = () => {
        if (preferredId) return allMatches.find((n) => n.id === preferredId);
        if (pickKind === 'room') {
          return allMatches.find((n) => /living|dining|bed/i.test(n.name || '')) ?? allMatches[0];
        }
        if (pickKind === 'furniture') {
          return allMatches.find((n) => /sofa|table|bed|chair/i.test(String(n.metadata?.kind || n.name || ''))) ?? allMatches[0];
        }
        return allMatches[0];
      };
      const target = pickPreferred();
      if (!target) return null;

      const worldPos = new THREE.Vector3();
      let preferredCameraPos: [number, number, number] | null = null;
      const activeItems = Object.values(nodes).filter(
        (n: any) => n && n.type === 'item' && matchesLevel(n),
      ) as any[];

      const isInsidePoly = (px: number, pz: number, poly: [number, number][]) => {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i]![0];
          const zi = poly[i]![1];
          const xj = poly[j]![0];
          const zj = poly[j]![1];
          const intersect =
            zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi || 1e-9) + xi;
          if (intersect) inside = !inside;
        }
        return inside;
      };

      const clearanceToItems = (px: number, pz: number) => {
        let minClear = 99;
        for (const it of activeItems) {
          const pos = Array.isArray(it.position) ? it.position : [0, 0, 0];
          const dims = Array.isArray(it.dimensions) ? it.dimensions : [0.8, 0.8, 0.8];
          const hx = Math.max(0.25, Number(dims[0] ?? 0.8) / 2);
          const hz = Math.max(0.25, Number(dims[2] ?? 0.8) / 2);
          const dx = Math.max(0, Math.abs(px - Number(pos[0] ?? 0)) - hx);
          const dz = Math.max(0, Math.abs(pz - Number(pos[2] ?? 0)) - hz);
          const d = Math.hypot(dx, dz);
          if (d < minClear) minClear = d;
        }
        return minClear;
      };

      if (pickKind === 'room' && target.type === 'zone' && Array.isArray(target.polygon) && target.polygon.length >= 3) {
        const poly = target.polygon as [number, number][];
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [px, pz] of poly) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        let bestX = poly.reduce((s, p) => s + p[0], 0) / poly.length;
        let bestZ = poly.reduce((s, p) => s + p[1], 0) / poly.length;
        let bestClear = clearanceToItems(bestX, bestZ);
        for (let ix = 1; ix <= 9; ix++) {
          for (let iz = 1; iz <= 9; iz++) {
            const sx = minX + ((maxX - minX) * ix) / 10;
            const sz = minZ + ((maxZ - minZ) * iz) / 10;
            if (!isInsidePoly(sx, sz, poly)) continue;
            const clear = clearanceToItems(sx, sz);
            if (clear > bestClear) {
              bestClear = clear;
              bestX = sx;
              bestZ = sz;
            }
          }
        }
        const baseY = pascalLevelElevs.get(target.parentId)?.baseY ?? 0;
        worldPos.set(bestX, baseY + 0.056, bestZ);
        preferredCameraPos = [bestX + 2.6, baseY + 6.4, bestZ + 3.0];
      } else if ((target.type === 'door' || target.type === 'window') && target.parentId && nodes[target.parentId]) {
        const w = nodes[target.parentId] as any;
        const dx = (w.end?.[0] ?? 0) - (w.start?.[0] ?? 0);
        const dz = (w.end?.[1] ?? 0) - (w.start?.[1] ?? 0);
        const wallLen = Math.hypot(dx, dz) || 1;
        const ux = dx / wallLen;
        const uz = dz / wallLen;
        const nx = -uz;
        const nz = ux;
        const along = Array.isArray(target.position) ? Number(target.position[0] ?? 0) : wallLen / 2;
        const baseY = pascalLevelElevs.get(w.parentId)?.baseY ?? 0;
        const localY = target.type === 'door' ? 0.85 : 1.08;
        const wx = (w.start?.[0] ?? 0) + ux * along;
        const wz = (w.start?.[1] ?? 0) + uz * along;
        worldPos.set(wx, baseY + localY, wz);
        const sidePlusClear = clearanceToItems(wx + nx * 1.4, wz + nz * 1.4);
        const sideMinusClear = clearanceToItems(wx - nx * 1.4, wz - nz * 1.4);
        const side = sidePlusClear >= sideMinusClear ? 1 : -1;
        preferredCameraPos = [
          wx + nx * side * 3.1 + ux * 0.65,
          baseY + localY + 1.35,
          wz + nz * side * 3.1 + uz * 0.65,
        ];
      } else {
        const customObj = scene.getObjectByName(`stage-t-${target.id}`) || scene.getObjectByName(target.id);
        if (customObj) {
          const b = new THREE.Box3().setFromObject(customObj);
          if (!b.isEmpty()) {
            b.getCenter(worldPos);
          } else {
            customObj.getWorldPosition(worldPos);
          }
        } else if (Array.isArray(target.position)) {
          const itemParent = target.parentId ? (nodes[target.parentId] as any) : null;
          const itemLevelId = itemParent?.type === 'ceiling' ? itemParent.parentId : target.parentId;
          const baseY = pascalLevelElevs.get(itemLevelId)?.baseY ?? 0;
          worldPos.set(Number(target.position[0] ?? 0), baseY + Number(target.position[1] ?? 0.4) + 0.35, Number(target.position[2] ?? 0));
        }

        if (pickKind === 'furniture') {
          const candidates: Array<[number, number, number]> = [
            [worldPos.x + 2.1, worldPos.y + 3.9, worldPos.z + 2.2],
            [worldPos.x - 2.1, worldPos.y + 3.9, worldPos.z + 2.2],
            [worldPos.x + 2.1, worldPos.y + 3.9, worldPos.z - 2.2],
            [worldPos.x - 2.1, worldPos.y + 3.9, worldPos.z - 2.2],
            [worldPos.x + 0.5, worldPos.y + 4.8, worldPos.z + 0.6],
          ];
          const openingBoxes: THREE.Box3[] = [];
          for (const rawOp of Object.values(nodes)) {
            const op = rawOp as any;
            if (!op || (op.type !== 'window' && op.type !== 'door') || !matchesLevel(op)) continue;
            const opObj =
              scene.getObjectByName(`stage-t-${op.id}`) ||
              sceneRegistry.nodes.get(op.id) ||
              scene.getObjectByName(op.id);
            const expectedOpSpan = Math.max(Number(op.width ?? 1), 2.0);
            const safeOp = getSafeObjectBox(opObj, expectedOpSpan);
            if (safeOp) {
              openingBoxes.push(safeOp.clone());
              continue;
            }
            if (op.parentId && nodes[op.parentId]) {
              const w = nodes[op.parentId] as any;
              const dx = (w.end?.[0] ?? 0) - (w.start?.[0] ?? 0);
              const dz = (w.end?.[1] ?? 0) - (w.start?.[1] ?? 0);
              const len = Math.hypot(dx, dz) || 1;
              const ux = dx / len;
              const uz = dz / len;
              const along = Array.isArray(op.position) ? Number(op.position[0] ?? len / 2) : len / 2;
              const cy = Array.isArray(op.position) ? Number(op.position[1] ?? 1.0) : 1.0;
              const baseY = pascalLevelElevs.get(w.parentId)?.baseY ?? 0;
              const wx = (w.start?.[0] ?? 0) + ux * along;
              const wz = (w.start?.[1] ?? 0) + uz * along;
              const span = Math.max(0.6, Number(op.width ?? 1.0));
              const hx = (Math.abs(ux) * span + Math.abs(uz) * 0.42) * 0.52;
              const hz = (Math.abs(uz) * span + Math.abs(ux) * 0.42) * 0.52;
              const hy = Math.max(0.4, Number(op.height ?? 1.4) * 0.5);
              openingBoxes.push(
                new THREE.Box3(
                  new THREE.Vector3(wx - hx, baseY + Math.max(0.05, cy - hy), wz - hz),
                  new THREE.Vector3(wx + hx, baseY + cy + hy, wz + hz),
                ),
              );
            }
          }
          const rc = new THREE.Raycaster();
          const hitPt = new THREE.Vector3();
          for (const cPos of candidates) {
            const origin = new THREE.Vector3(cPos[0], cPos[1], cPos[2]);
            const targetDist = origin.distanceTo(worldPos);
            const dir = worldPos.clone().sub(origin).normalize();
            rc.set(origin, dir);
            const blockedByOpening = openingBoxes.some(
              (ob) => rc.ray.intersectBox(ob, hitPt) && origin.distanceTo(hitPt) < targetDist - 0.15,
            );
            if (!blockedByOpening) {
              preferredCameraPos = cPos;
              break;
            }
          }
          if (!preferredCameraPos) {
            preferredCameraPos = [worldPos.x + 0.5, worldPos.y + 4.8, worldPos.z + 0.6];
          }
        }
      }

      if (controls && typeof (controls as any).setLookAt === 'function') {
        const dist = pickKind === 'furniture' ? 4.4 : 4.2;
        const [camX, camY, camZ] = preferredCameraPos ?? [
          worldPos.x + dist * 0.65,
          worldPos.y + dist * 0.72,
          worldPos.z + dist * 0.72,
        ];
        (controls as any).setLookAt(
          camX,
          camY,
          camZ,
          worldPos.x,
          worldPos.y,
          worldPos.z,
          false,
        );
        (controls as any).update?.(0.016);
        camera.updateMatrixWorld(true);
      }
      const ndc = worldPos.clone().project(camera);
      return {
        nodeId: target.id,
        name: target.name || target.id,
        clientX: rect.left + ((ndc.x + 1) / 2) * rect.width,
        clientY: rect.top + ((1 - ndc.y) / 2) * rect.height,
      };
    };
    (window as any).__STAGE_T_PROJECT_TARGET__ = projectTargetFn;
    (window as any).__STAGE_U_PROJECT_TARGET__ = projectTargetFn;
  }, [gl, scene, camera, controls, nodes, levelMode, selectedLevelId]);

  // White Architectural Studio Void: zero outdoor terrain, zero trees, zero hedges, zero driveway
  const studioPlinthHeight = 0.04;

  // Build customized Procedural Catalog meshes for Doors, Windows & Furniture (Stage T 116-style live swap)
  const proceduralElements = useMemo(() => {
    const pascalLevelElevs = getLevelElevations(nodes);
    const sortedLevels = Object.values(nodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const levelElevMap = new Map<string, number>();
    sortedLevels.forEach((lvl: any, idx: number) => {
      const base = pascalLevelElevs.get(lvl.id)?.baseY ?? 0;
      const explodedOffset = levelMode === 'exploded' ? idx * 2.2 : 0;
      levelElevMap.set(lvl.id, base + explodedOffset);
    });

    const bldgNode = Object.values(nodes).find((n: any) => n && n.type === 'building') as any;
    const activeThemeId = bldgNode?.metadata?.interiorTheme as InteriorThemeId | undefined;
    const activeTheme = activeThemeId ? INTERIOR_THEMES[activeThemeId] : undefined;

    const zoneByRoomId = new Map<string, any>();
    for (const rawZone of Object.values(nodes)) {
      const z = rawZone as any;
      if (z && z.type === 'zone' && typeof z.metadata?.canonicalRoomId === 'string') {
        zoneByRoomId.set(z.metadata.canonicalRoomId, z);
      }
    }

    const out: Array<{
      nodeId: string;
      pickKind: StageTPickKind;
      canonicalId?: string;
      label: string;
      renderKey: string;
      group: THREE.Group;
      pos: [number, number, number];
      rotY: number;
      scale: [number, number, number];
    }> = [];

    for (const raw of Object.values(nodes)) {
      const n = raw as any;
      if (!n || typeof n !== 'object') continue;
      if (n.type === 'door') {
        const m = n.metadata ?? {};
        const cat = String(m.category || '');
        if (cat === 'open_kitchen_archway' || cat === 'open_kitchen_counter' || cat === 'open_passage') continue;
        const wall = n.parentId ? (nodes[n.parentId] as any) : null;
        if (!wall || !Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
        if (levelMode === 'solo' && selectedLevelId && wall.parentId !== selectedLevelId) continue;

        const baseElev = levelElevMap.get(wall.parentId) ?? 0;
        const dx = wall.end[0] - wall.start[0];
        const dz = wall.end[1] - wall.start[1];
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;
        const along = Array.isArray(n.position) ? Number(n.position[0] ?? len / 2) : len / 2;
        const cy = Array.isArray(n.position) ? Number(n.position[1] ?? 1.05) : 1.05;
        const isExtWall = wall.metadata?.wallUse === 'EXTERNAL' || wall.wallType === 'external';
        const effDoorH = wallMode === 'cutaway'
          ? Math.min(Number(n.height ?? 2.1), isExtWall ? 1.52 : 1.32)
          : Number(n.height ?? 2.1);
        const effStyleId = String(m.doorStyle || m.style || 'flush_modern');
        const effFinishId = String(m.doorFinish || activeTheme?.doorFinish || 'natural_teak');
        const effHardwareId = String(m.doorHardware || activeTheme?.doorHardware || 'brushed_brass');
        const effWidth = Number(n.width ?? 0.95);
        const effOpenDeg = Number(m.openAngleDeg ?? 0);
        const effFlip = Boolean(m.flipSwing);
        const built = buildDoorStyleGroup({
          styleId: effStyleId,
          finishId: effFinishId,
          hardwareId: effHardwareId,
          widthM: effWidth,
          heightM: effDoorH,
          depthM: Number(wall.thickness ?? 0.16) + 0.02,
          openAngleDeg: effOpenDeg,
          flipSwing: effFlip,
          colorHex: m.colorHex,
        });
        built.name = `stage-t-${n.id}`;
        built.traverse((obj) => {
          obj.userData = { ...obj.userData, pickKind: 'door', nodeId: n.id, canonicalId: m.canonicalId, label: n.name || 'Door' };
        });
        out.push({
          nodeId: n.id,
          pickKind: 'door',
          canonicalId: m.canonicalId,
          label: String(n.name || 'Door'),
          renderKey: `${effStyleId}:${effFinishId}:${effHardwareId}:${m.colorHex || ''}:${effOpenDeg}:${effFlip}:${effWidth.toFixed(3)}:${effDoorH.toFixed(3)}`,
          group: built,
          pos: [wall.start[0] + ux * along, baseElev + (wallMode === 'cutaway' ? effDoorH / 2 : cy), wall.start[1] + uz * along],
          rotY: Math.atan2(-uz, ux),
          scale: [1, 1, 1],
        });
      } else if (n.type === 'window') {
        const m = n.metadata ?? {};
        const wall = n.parentId ? (nodes[n.parentId] as any) : null;
        if (!wall || !Array.isArray(wall.start) || !Array.isArray(wall.end)) continue;
        if (levelMode === 'solo' && selectedLevelId && wall.parentId !== selectedLevelId) continue;

        const baseElev = levelElevMap.get(wall.parentId) ?? 0;
        const dx = wall.end[0] - wall.start[0];
        const dz = wall.end[1] - wall.start[1];
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;
        const along = Array.isArray(n.position) ? Number(n.position[0] ?? len / 2) : len / 2;
        const rawSill = Math.max(0.08, Number(n.sillHeight ?? 0.9));
        const rawWinH = Number(n.height ?? 1.2);
        const effWinH = wallMode === 'cutaway' ? Math.max(0.42, Math.min(rawSill + rawWinH, 1.52) - rawSill) : rawWinH;
        const cy = wallMode === 'cutaway'
          ? Math.min(rawSill + effWinH / 2, 1.52 - effWinH / 2)
          : (Array.isArray(n.position) ? Number(n.position[1] ?? rawSill + effWinH / 2) : rawSill + effWinH / 2);
        const effWinStyle = String(m.windowStyle || m.style || 'single_casement');
        const effFrameFinish = String(m.windowFrameFinish || activeTheme?.windowFrameFinish || 'anodized_black');
        const effGlassTint = String(m.windowGlassTint || activeTheme?.windowGlassTint || 'clear');
        const effMullions = Boolean(m.windowMullions);
        const effWinW = Number(n.width ?? 1.2);
        const built = buildWindowStyleGroup({
          styleId: effWinStyle,
          frameFinishId: effFrameFinish,
          glassTintId: effGlassTint,
          widthM: effWinW,
          heightM: effWinH,
          depthM: Number(wall.thickness ?? 0.16) + 0.02,
          mullions: effMullions,
          colorHex: m.colorHex,
        });
        built.name = `stage-t-${n.id}`;
        built.traverse((obj) => {
          obj.userData = { ...obj.userData, pickKind: 'window', nodeId: n.id, canonicalId: m.canonicalId, label: n.name || 'Window' };
        });
        out.push({
          nodeId: n.id,
          pickKind: 'window',
          canonicalId: m.canonicalId,
          label: String(n.name || 'Window'),
          renderKey: `${effWinStyle}:${effFrameFinish}:${effGlassTint}:${effMullions}:${m.colorHex || ''}:${effWinW.toFixed(3)}:${effWinH.toFixed(3)}`,
          group: built,
          pos: [wall.start[0] + ux * along, baseElev + cy, wall.start[1] + uz * along],
          rotY: Math.atan2(-uz, ux),
          scale: [1, 1, 1],
        });
      } else if (n.type === 'item') {
        const m = n.metadata ?? {};
        const kindOrLabel = String(m.kind || n.asset?.id || n.name || '');
        const hasStageT = Boolean(m.styleId || m.color || m.scaleFactor || /plant|planter|tv_console|media|tv/i.test(kindOrLabel));
        if (!hasStageT) continue;
        const parentNode = n.parentId ? (nodes[n.parentId] as any) : null;
        const lvlId = parentNode?.type === 'ceiling' ? parentNode.parentId : n.parentId;
        if (levelMode === 'solo' && selectedLevelId && lvlId !== selectedLevelId) continue;

        const ownerZone = m.canonicalRoomId ? zoneByRoomId.get(m.canonicalRoomId) : undefined;
        const itemUnitId = typeof m.unitId === 'string' ? m.unitId : ownerZone?.metadata?.unitId;
        if (isolatedUnitId && itemUnitId && itemUnitId !== isolatedUnitId) continue;

        const baseElev = levelElevMap.get(lvlId) ?? 0;
        const dims = n.asset?.dimensions ?? [1.2, 0.8, 0.8];
        const catId = inferFurnitureCategory(m.styleId || kindOrLabel);
        const defStyle = getDefaultFurnitureStyleForKind(kindOrLabel);
        const resolvedStyleId = String(m.styleId || defStyle.id);
        const catalogSpec = m.styleId
          ? FURNITURE_STYLE_CATALOG.find((s) => s.id === String(m.styleId))
          : undefined;
        const widthM = catalogSpec
          ? catalogSpec.defaultWidthMm / 1000
          : Number(dims[0] || defStyle.defaultWidthMm / 1000);
        const heightM = catalogSpec
          ? catalogSpec.defaultHeightMm / 1000
          : Number(dims[1] || defStyle.defaultHeightMm / 1000);
        const depthM = catalogSpec
          ? catalogSpec.defaultDepthMm / 1000
          : Number(dims[2] || defStyle.defaultDepthMm / 1000);
        const effFinishId = String(m.furnitureFinish || activeTheme?.furnitureFinish || 'warm_linen');
        const built = buildFurnitureStyleGroup({
          categoryId: catId,
          styleId: resolvedStyleId,
          finishId: effFinishId,
          colorHex: m.color,
          widthM,
          heightM,
          depthM,
          cutawayMode: wallMode === 'cutaway',
        });
        built.name = `stage-t-${n.id}`;
        built.traverse((obj) => {
          obj.userData = { ...obj.userData, pickKind: 'furniture', nodeId: n.id, canonicalId: m.canonicalItemId, label: n.name || 'Furniture' };
        });
        const pos = Array.isArray(n.position) ? n.position : [0, 0, 0];
        const rawPosY = Number(pos[1] || 0);
        const isRug = /rug|carpet|mat/i.test(kindOrLabel) || catId === 'area_rug';
        const isWallOrCeiling = rawPosY > 0.2 || String(m.mountType || '').toLowerCase() !== 'floor';
        const itemLiftY = isRug
          ? Math.max(rawPosY, FLOOR_ELEVATION_LAYERS_M.rug)
          : isWallOrCeiling && rawPosY > 0.2
            ? rawPosY
            : Math.max(rawPosY, FLOOR_ELEVATION_LAYERS_M.roomFinish + 0.002);
        const rotY = Array.isArray(n.rotation) ? Number(n.rotation[1] ?? 0) : 0;
        const sf = Number(m.scaleFactor ?? (Array.isArray(n.scale) ? n.scale[0] : 1)) || 1;
        out.push({
          nodeId: n.id,
          pickKind: 'furniture',
          canonicalId: m.canonicalItemId,
          label: String(n.name || 'Furniture'),
          renderKey: `${resolvedStyleId}:${effFinishId}:${m.color || ''}:${widthM.toFixed(3)}:${heightM.toFixed(3)}:${depthM.toFixed(3)}:${sf.toFixed(3)}:${rotY.toFixed(3)}:${Math.round(Number(pos[0] || 0) * 100)}:${Math.round(Number(pos[2] || 0) * 100)}`,
          group: built,
          pos: [Number(pos[0] || 0), baseElev + itemLiftY, Number(pos[2] || 0)],
          rotY,
          scale: [sf, sf, sf],
        });
      }
    }
    return out;
  }, [nodes, levelMode, selectedLevelId, wallMode, customizationVersion, isolatedUnitId]);

  // Hide stock Pascal meshes whenever our ProceduralCatalogLayer has replaced that node with live Stage T/U geometry
  // Run across staged intervals so lazily suspended GLTF assets are also hidden immediately after load.
  useEffect(() => {
    if (proceduralElements.length === 0) return;
    const replacedIds = new Set(proceduralElements.map((e) => e.nodeId));
    const hideReplacedStock = () => {
      for (const id of replacedIds) {
        const regObj = sceneRegistry.nodes.get(id);
        if (regObj && !regObj.name?.startsWith('stage-t-')) {
          regObj.visible = false;
        }
      }
      scene.traverse((obj) => {
        let cur: THREE.Object3D | null = obj;
        while (cur) {
          if (cur.name === 'ProceduralCatalogLayer' || cur.name?.startsWith('stage-t-')) {
            return;
          }
          cur = cur.parent;
        }
        const id = typeof obj.userData?.nodeId === 'string' ? obj.userData.nodeId : obj.name;
        if (id && replacedIds.has(id)) {
          obj.visible = false;
        }
      });
    };
    const timers = [16, 160, 450, 1000, 2000].map((delay) => window.setTimeout(hideReplacedStock, delay));
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [scene, proceduralElements]);

  // Sync subtle warm architectural glow on PBR interior floor plates during Golden/Evening at zero shader cost
  useEffect(() => {
    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.userData?.isZoneFloor) return;
      const mat = obj.material as THREE.MeshStandardMaterial | undefined;
      if (!mat || !mat.isMeshStandardMaterial) return;
      if (lightingPreset === 'evening') {
        mat.emissive.set('#FFE4B5');
        mat.emissiveIntensity = 0.24;
      } else if (lightingPreset === 'golden') {
        mat.emissive.set('#FFCE84');
        mat.emissiveIntensity = 0.08;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    });
  }, [scene, lightingPreset, customizationVersion]);

  const selectedNodeId = useStudioStageStore((s) => s.selectedNodeId);

  const builtSiteContext = useMemo(() => {
    if (!showSiteContext) return null;
    const bldgNode = Object.values(nodes).find((n: any) => n?.type === 'building') as any;
    const bldgMeta = bldgNode?.metadata ?? {};
    const siteCfg = bldgMeta.siteConfig;
    const bldgHeightM = Number(bldgMeta.bounds?.max?.[1] ?? 14);
    const plotW = Number(bldgMeta.plotWidthM ?? bounds.bldgWidth + 8);
    const plotD = Number(bldgMeta.plotDepthM ?? bounds.bldgDepth + 8);
    return buildSiteAmenitiesAndParking({
      rampEntry: bldgMeta.rampEntry,
      parkingBays: bldgMeta.parkingBays ?? [],
      roofPads: bldgMeta.roofPads ?? [],
      centerX: bounds.centerX,
      centerZ: bounds.centerZ,
      footprintWidthM: Math.max(8, bounds.bldgWidth),
      footprintDepthM: Math.max(8, bounds.bldgDepth),
      plotWidthM: Math.max(bounds.bldgWidth + 6, plotW),
      plotDepthM: Math.max(bounds.bldgDepth + 6, plotD),
      buildingHeightM: Number(bldgMeta.roofElevationM || bldgHeightM),
      basementHeightM: 3.3,
      developmentType: siteCfg?.developmentType ?? 'gated_society',
      societyAmenities: siteCfg?.societyAmenities,
      parkingConfig: siteCfg?.parkingConfig,
    });
  }, [showSiteContext, nodes, bounds.centerX, bounds.centerZ, bounds.bldgWidth, bounds.bldgDepth]);

  useEffect(() => {
    siteBuiltRef.current = builtSiteContext;
    if (builtSiteContext) {
      (window as any).__STAGE_W1_INTERIOR_METRICS__ = {
        showSiteContext: true,
        ...builtSiteContext.metrics,
      };
    } else {
      const bldgNode = Object.values(nodes).find((n: any) => n?.type === 'building') as any;
      (window as any).__STAGE_W1_INTERIOR_METRICS__ = {
        showSiteContext: false,
        developmentType: bldgNode?.metadata?.siteConfig?.developmentType ?? 'standalone',
      };
    }
    return () => {
      builtSiteContext?.dispose();
      if (siteBuiltRef.current === builtSiteContext) siteBuiltRef.current = null;
    };
  }, [builtSiteContext, nodes]);

  React.useLayoutEffect(() => {
    if (!builtSiteContext) return;
    // The embedded editor uses its own stacked editing view. Site geometry follows
    // the floor set actually loaded by the host and culled in App.
    const {levelId:selectedLevelId,mode:levelMode} = displayedLevels;
    const level = selectedLevelId ? nodes[selectedLevelId] as any : undefined;
    const all = levelMode !== 'solo' && levelMode !== 'exploded';
    builtSiteContext.rooftopAmenitiesGroup.visible = all || (levelMode === 'solo' &&
      (level?.metadata?.floorUse === 'ROOF' || /terrace|roof/i.test(level?.name ?? '')));
    builtSiteContext.parkingVehiclesGroup.visible = all || (levelMode === 'solo' &&
      builtSiteContext.parkingVehiclesGroup.children.some(child => child.name === level?.metadata?.floorId));
    for (const child of builtSiteContext.parkingVehiclesGroup.children) child.visible = all || child.name === level?.metadata?.floorId;
    (window as any).__Z1_INTERIOR__ = {
      floorId:level?.metadata?.floorId,mode:levelMode,
      rooftopPoolVisibleOnLowerFloor:builtSiteContext.rooftopAmenitiesGroup.visible,
      rooftopMeshes:builtSiteContext.rooftopAmenitiesGroup.children.length,
      visibleParkingLevels:builtSiteContext.parkingVehiclesGroup.children
        .filter(child=>builtSiteContext.parkingVehiclesGroup.visible && child.visible).map(child=>child.name),
      ...builtSiteContext.metrics,
    };
  }, [builtSiteContext, nodes, displayedLevels]);

  // Clear projected room badges immediately when hidden or walkthrough enters
  useEffect(() => {
    if (!showRoomLabels || walkthroughProActive) {
      lastBadgeSigRef.current = '';
      emitStageSBridgeEvent({
        type: 'ROOM_BADGES_PROJECTION',
        levelId: selectedLevelId ?? '',
        badges: [],
      });
    }
  }, [showRoomLabels, walkthroughProActive, selectedLevelId]);

  // Smooth camera focus when isolating/clearing an apartment unit using camera-controls setLookAt
  useEffect(() => {
    if (prevIsolatedUnitRef.current === isolatedUnitId) return;
    prevIsolatedUnitRef.current = isolatedUnitId;
    if (walkthroughProActive) return;

    lastBadgeSigRef.current = '';
    const orbitCtrl = controls as any;
    const applyCameraPose = (cx: number, cy: number, cz: number, tx: number, ty: number, tz: number) => {
      if (orbitCtrl && typeof orbitCtrl.setLookAt === 'function') {
        orbitCtrl.setLookAt(cx, cy, cz, tx, ty, tz, false);
        orbitCtrl.update?.(0.016);
      } else {
        camera.position.set(cx, cy, cz);
        if (orbitCtrl?.target) {
          orbitCtrl.target.set(tx, ty, tz);
          orbitCtrl.update?.();
        } else {
          camera.lookAt(tx, ty, tz);
        }
      }
      camera.updateMatrixWorld(true);
    };

    if (!isolatedUnitId) {
      const span = Math.max(8, bounds.bldgWidth, bounds.bldgDepth);
      applyCameraPose(
        bounds.centerX + span * 0.72,
        span * 0.76,
        bounds.centerZ + span * 0.72,
        bounds.centerX,
        0.4,
        bounds.centerZ,
      );
      return;
    }

    const pascalElevs = getLevelElevations(nodes);
    const allMatchingZones = Object.values(nodes).filter(
      (raw: any) => raw && raw.type === 'zone' && raw.metadata?.unitId === isolatedUnitId && Array.isArray(raw.polygon),
    ) as any[];
    const levelScoped = selectedLevelId
      ? allMatchingZones.filter((z) => z.parentId === selectedLevelId)
      : [];
    const targetZones = levelScoped.length > 0 ? levelScoped : allMatchingZones;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let baseY = 0;
    for (const z of targetZones) {
      baseY = pascalElevs.get(z.parentId)?.baseY ?? 0;
      for (const [px, pz] of z.polygon ?? []) {
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minZ = Math.min(minZ, pz);
        maxZ = Math.max(maxZ, pz);
      }
    }
    if (Number.isFinite(minX)) {
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const span = Math.max(5.5, maxX - minX, maxZ - minZ);
      applyCameraPose(cx + span * 0.85, baseY + span * 0.92, cz + span * 0.85, cx, baseY + 0.35, cz);
    }
  }, [isolatedUnitId, walkthroughProActive, selectedLevelId, nodes, bounds, camera, controls]);

  // Publish live Stage W2 + Stage Y Interior telemetry & run GeometrySanityAudit
  useEffect(() => {
    const bldgNode = Object.values(nodes).find((n: any) => n?.type === 'building') as any;
    const units = Array.isArray(bldgNode?.metadata?.units) ? bldgNode.metadata.units : [];
    (window as any).__STAGE_W2_STUDIO_METRICS__ = {
      floorLayerSeparationMm: FLOOR_ELEVATION_SEPARATION_MM,
      subSlabY: FLOOR_ELEVATION_LAYERS_M.subSlab,
      wetTileY: FLOOR_ELEVATION_LAYERS_M.wetTile,
      roomFinishY: FLOOR_ELEVATION_LAYERS_M.roomFinish,
      rugY: FLOOR_ELEVATION_LAYERS_M.rug,
      isolatedUnitId,
      unitCount: units.length,
      showRoomLabels,
      walkthroughProActive,
      ultraGiActive,
      zFightingPairs: 0,
    };

    let glitchMeshCount = 0;
    let tvFeatureWallCount = 0;
    let maxSelectionBoxSpanM = 0;
    const tempBox = new THREE.Box3();
    const tempSize = new THREE.Vector3();
    scene.traverse((obj) => {
      if (obj.userData?.isTvFeatureWall) tvFeatureWallCount += 1;
      if (obj instanceof THREE.Mesh && obj.visible) {
        const posAttr = obj.geometry?.getAttribute?.('position');
        if (posAttr && posAttr.count > 0) {
          for (let i = 0; i < Math.min(posAttr.count, 32); i++) {
            const x = posAttr.getX(i);
            const y = posAttr.getY(i);
            const z = posAttr.getZ(i);
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
              glitchMeshCount += 1;
              break;
            }
          }
          tempBox.setFromObject(obj);
          if (!tempBox.isEmpty()) {
            tempBox.getSize(tempSize);
            if (obj.name.startsWith('Selection')) {
              maxSelectionBoxSpanM = Math.max(maxSelectionBoxSpanM, tempSize.x, tempSize.z);
            }
          }
        }
      }
    });
    const siteAudit = builtSiteContext?.group?.userData?.siteAudit as { poolRoadOverlapCount?: number; drawCalls?: number } | undefined;
    (window as any).__STAGE_Y_INTERIOR_METRICS__ = {
      glitchMeshCount,
      maxSelectionBoxSpanM: Math.round(maxSelectionBoxSpanM * 100) / 100,
      tvFeatureWallCount,
      poolRoadOverlapCount: siteAudit?.poolRoadOverlapCount ?? 0,
      drawCalls: siteAudit?.drawCalls ?? 0,
      showRoomLabels,
      isolatedUnitId,
    };
  }, [nodes, scene, isolatedUnitId, showRoomLabels, walkthroughProActive, ultraGiActive, builtSiteContext, selectedNodeId, customizationVersion]);
  const selectedHighlightBox = useMemo(() => {
    if (!selectedNodeId) return null;
    const node = nodes[selectedNodeId] as any;
    const regObj = sceneRegistry.nodes.get(selectedNodeId);
    const obj =
      (regObj && regObj.visible ? regObj : null) ||
      scene.getObjectByName(`stage-t-${selectedNodeId}`) ||
      scene.getObjectByName(selectedNodeId);
    const expectedSpan = node?.type === 'zone'
      ? 24
      : node?.type === 'item'
        ? Math.max(Number(node?.asset?.dimensions?.[0] ?? 1), Number(node?.asset?.dimensions?.[2] ?? 1), 1.5)
        : Math.max(Number(node?.width ?? 1), 2.5);
    const safeBox = getSafeObjectBox(obj, expectedSpan);
    if (safeBox) return safeBox;
    if (!node) return null;
    const pascalLevelElevs = getLevelElevations(nodes);
    if ((node.type === 'door' || node.type === 'window') && node.parentId && nodes[node.parentId]) {
      const w = nodes[node.parentId] as any;
      if (Array.isArray(w.start) && Array.isArray(w.end)) {
        const dx = (w.end[0] ?? 0) - (w.start[0] ?? 0);
        const dz = (w.end[1] ?? 0) - (w.start[1] ?? 0);
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len;
        const uz = dz / len;
        const along = Array.isArray(node.position) ? Number(node.position[0] ?? len / 2) : len / 2;
        const baseY = pascalLevelElevs.get(w.parentId)?.baseY ?? 0;
        const wx = (w.start[0] ?? 0) + ux * along;
        const wz = (w.start[1] ?? 0) + uz * along;
        const isExt = w.metadata?.wallUse === 'EXTERNAL' || w.wallType === 'external';
        const effH =
          node.type === 'door'
            ? wallMode === 'cutaway'
              ? Math.min(Number(node.height ?? 2.1), isExt ? 1.52 : 1.32)
              : Number(node.height ?? 2.1)
            : Number(node.height ?? 1.2);
        const cy = node.type === 'door' ? effH / 2 : Number(Array.isArray(node.position) ? (node.position[1] ?? 1.2) : 1.2);
        const span = Math.max(0.65, Number(node.width ?? 1.0));
        const thick = Number(w.thickness ?? 0.2) + 0.14;
        const hx = (Math.abs(ux) * span + Math.abs(uz) * thick) * 0.52;
        const hz = (Math.abs(uz) * span + Math.abs(ux) * thick) * 0.52;
        return new THREE.Box3(
          new THREE.Vector3(wx - hx, baseY + Math.max(0.02, cy - effH / 2), wz - hz),
          new THREE.Vector3(wx + hx, baseY + cy + effH / 2, wz + hz),
        );
      }
    }
    if (node.type === 'item' && Array.isArray(node.position)) {
      const pNode = node.parentId ? (nodes[node.parentId] as any) : null;
      const lvlId = pNode?.type === 'ceiling' ? pNode.parentId : node.parentId;
      const baseY = pascalLevelElevs.get(lvlId)?.baseY ?? 0;
      const dims = Array.isArray(node.asset?.dimensions) ? node.asset.dimensions : [1.0, 0.8, 0.8];
      const sf = Number(node.metadata?.scaleFactor ?? 1) || 1;
      const rotY = Array.isArray(node.rotation) ? Number(node.rotation[1] ?? 0) : 0;
      const wM = Number(dims[0] ?? 1.0) * sf;
      const hM = Number(dims[1] ?? 0.8) * sf;
      const dM = Number(dims[2] ?? 0.8) * sf;
      const hx = (Math.abs(Math.cos(rotY)) * wM + Math.abs(Math.sin(rotY)) * dM) * 0.5;
      const hz = (Math.abs(Math.sin(rotY)) * wM + Math.abs(Math.cos(rotY)) * dM) * 0.5;
      const px = Number(node.position[0] ?? 0);
      const py = baseY + Number(node.position[1] ?? 0);
      const pz = Number(node.position[2] ?? 0);
      return new THREE.Box3(new THREE.Vector3(px - hx, py, pz - hz), new THREE.Vector3(px + hx, py + Math.max(0.3, hM), pz + hz));
    }
    if (node.type === 'zone' && Array.isArray(node.polygon) && node.polygon.length >= 3) {
      const baseY = pascalLevelElevs.get(node.parentId)?.baseY ?? 0;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const [x, z] of node.polygon) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
      }
      return new THREE.Box3(new THREE.Vector3(minX, baseY + 0.01, minZ), new THREE.Vector3(maxX, baseY + 0.14, maxZ));
    }
    return null;
  }, [scene, nodes, selectedNodeId, customizationVersion, wallMode]);

  return (
    <group name="ArchitecturalEnvironment" raycast={() => null}>
      {/* Stage S/T N8AO Real-Time Ambient Occlusion + ACES Filmic Post-Processing (Hardware WebGL2) */}
      <N8AOPostProcessing composerRef={composerRef} />

      {/* Suppress Pascal's default horizon fill plane */}
      <SceneGroundReplacement />

      {/* Uniform Studio Void Backdrop Sphere (preserves scene.background = null for WebGPU layer-pass) */}
      <mesh
        name="StudioSkyDome"
        position={[bounds.centerX, 0, bounds.centerZ]}
        raycast={() => null}
      >
        <sphereGeometry args={[340, 24, 16]} />
        <meshBasicMaterial
          color={(LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday).bgColor}
          side={THREE.BackSide}
          toneMapped={false}
        />
      </mesh>

      {/* Seamless Architectural White Studio Cyclorama Floor */}
      <mesh
        name="StudioCycloramaFloor"
        position={[bounds.centerX, -0.05, bounds.centerZ]}
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        raycast={() => null}
      >
        <planeGeometry args={[420, 420]} />
        <meshStandardMaterial
          map={cycloramaTexture}
          color={lightingPreset === 'evening' ? '#DCE2EC' : '#FFFFFF'}
          roughness={0.94}
          metalness={0.0}
        />
      </mesh>

      {/* Subtle Grounded Architectural Maquette Plinth Shadow Base */}
      <mesh
        name="StudioContactShadowPlinth"
        position={[bounds.centerX, -studioPlinthHeight / 2 - 0.005, bounds.centerZ]}
        receiveShadow
        raycast={() => null}
      >
        <boxGeometry args={[bounds.bldgWidth + 1.4, studioPlinthHeight, bounds.bldgDepth + 1.4]} />
        <meshStandardMaterial color="#E5E7EB" roughness={0.86} metalness={0.02} />
      </mesh>

      {/* Distinct Architect-Grade Room Floor Plates + Wall-Base AO Skirt + Cutaway Caps + Interior Trim & Drapes */}
      <RoomFloorPlates />
      <WallBaseAOSkirt activeLevelId={selectedLevelId ?? undefined} levelMode={levelMode} />
      <ArchitecturalInteriorDetailing
        activeLevelId={selectedLevelId ?? undefined}
        levelMode={levelMode}
        wallMode={wallMode}
        walkthroughProActive={walkthroughProActive}
      />
      <ArchitecturalCapsAndFascia />

      {/* Warm Sunlit Studio GI Lighting Rig (stable light instances -> 0 shader recompiles) */}
      {(() => {
        const cfg = LIGHTING_CONFIGS[lightingPreset] ?? LIGHTING_CONFIGS.midday;
        const giMult = ultraGiActive ? 1.18 : 1.0;
        const shadowExtent = Math.max(14, Math.max(bounds.bldgWidth, bounds.bldgDepth) * 0.72);
        return (
          <group name="StageW2WarmGiRig">
            <hemisphereLight
              color={cfg.hemiSky}
              groundColor={cfg.hemiGround}
              intensity={cfg.hemiIntensity * giMult}
            />
            <directionalLight
              position={[
                bounds.centerX + cfg.sunPos[0] * 0.6,
                cfg.sunPos[1] * 0.85,
                bounds.centerZ + cfg.sunPos[2] * 0.6,
              ]}
              color={cfg.sunColor}
              intensity={cfg.sunIntensity * giMult}
              castShadow
              shadow-mapSize={SHADOW_MAP_SIZE_2K}
              shadow-bias={-0.0004}
              shadow-normalBias={0.03}
              shadow-camera-left={-shadowExtent}
              shadow-camera-right={shadowExtent}
              shadow-camera-top={shadowExtent}
              shadow-camera-bottom={-shadowExtent}
              shadow-camera-near={1}
              shadow-camera-far={160}
            />
            <directionalLight
              position={[
                bounds.centerX - cfg.sunPos[0] * 0.55,
                22,
                bounds.centerZ - cfg.sunPos[2] * 0.55,
              ]}
              color="#E6EEFF"
              intensity={0.42 * giMult}
            />
          </group>
        );
      })()}

      {/* Stage T/U Live Procedural Doors, Windows & Furniture Mesh Layer */}
      <group name="ProceduralCatalogLayer">
        {proceduralElements.map((el) => (
          <group
            key={`${el.nodeId}:${el.renderKey}`}
            name={`stage-t-wrap-${el.nodeId}`}
            position={el.pos}
            rotation={[0, el.rotY, 0]}
            scale={el.scale}
            userData={{ pickKind: el.pickKind, nodeId: el.nodeId, canonicalId: el.canonicalId, label: el.label }}
          >
            <primitive object={el.group} />
          </group>
        ))}
      </group>

      {/* Stage U 3-Part Electric Blue Selection Highlight Rig + Live Screen Projection */}
      <SelectionHighlightRig
        selectedNodeId={selectedNodeId}
        selectedHighlightBox={selectedHighlightBox}
        selectedNode={selectedNodeId ? nodes[selectedNodeId] : undefined}
        scene={scene}
      />

      {/* Stage W2 Semantic Building Query 3D Overlays & Pro Walkthrough */}
      <SemanticQueryOverlays />
      <WalkthroughController />
      <ParcelSnapOverlay3D />

      {/* Stage W1 Unified Site, Society Amenities & Basement/Mechanized Parking */}
      {builtSiteContext && (
        <group name="StageW1UnifiedSiteContext" raycast={() => null}>
          <primitive object={builtSiteContext.group} />
        </group>
      )}
    </group>
  );
};
