import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import type { ThreeElements } from '@react-three/fiber';
import { useThree } from '@react-three/fiber';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements extends ThreeElements {}
  }
}

declare module 'react/jsx-runtime' {
  namespace JSX {
    interface IntrinsicElements extends ThreeElements {}
  }
}

interface R3fCameraLike {
  readonly matrixWorldInverse: { readonly elements: ArrayLike<number> };
  readonly projectionMatrix: { readonly elements: ArrayLike<number> };
  readonly matrixWorld: { readonly elements: ArrayLike<number> };
  readonly projectionMatrixInverse: { readonly elements: ArrayLike<number> };
  readonly near?: number;
  readonly far?: number;
  readonly isOrthographicCamera?: boolean;
}

const _projViewMat = new THREE.Matrix4();
const _projMat = new THREE.Matrix4();
const _rayWorldMat = new THREE.Matrix4();
const _rayProjInvMat = new THREE.Matrix4();
const _rayUnproj = new THREE.Vector3();

function projectWithR3fCamera(
  worldPos: THREE.Vector3,
  cam: R3fCameraLike,
  out: THREE.Vector3,
): THREE.Vector3 {
  _projViewMat.fromArray(cam.matrixWorldInverse.elements);
  _projMat.fromArray(cam.projectionMatrix.elements);
  return out.copy(worldPos).applyMatrix4(_projViewMat).applyMatrix4(_projMat);
}

function setRayFromR3fCamera(
  raycaster: THREE.Raycaster,
  ndc: THREE.Vector2,
  cam: R3fCameraLike,
): void {
  _rayWorldMat.fromArray(cam.matrixWorld.elements);
  _rayProjInvMat.fromArray(cam.projectionMatrixInverse.elements);
  if (cam.isOrthographicCamera) {
    const near = cam.near ?? 0.1;
    const far = cam.far ?? 1000;
    const ndcZ = (near + far) / (near - far);
    raycaster.ray.origin
      .set(ndc.x, ndc.y, ndcZ)
      .applyMatrix4(_rayProjInvMat)
      .applyMatrix4(_rayWorldMat);
    raycaster.ray.direction.set(0, 0, -1).transformDirection(_rayWorldMat);
  } else {
    raycaster.ray.origin.setFromMatrixPosition(_rayWorldMat);
    _rayUnproj
      .set(ndc.x, ndc.y, 0.5)
      .applyMatrix4(_rayProjInvMat)
      .applyMatrix4(_rayWorldMat);
    raycaster.ray.direction.copy(_rayUnproj).sub(raycaster.ray.origin).normalize();
  }
}
import { getLevelElevations, useScene } from '@pascal-app/core';
import { useViewer } from '@pascal-app/viewer';
import {
  SNAP_TOLERANCE_PX_3D,
  computeSiteSetbackPolygons,
  extractUniqueParcelCorners,
  resolveProjectedPointSnap,
  type EditablePointSnapResult,
  type ParcelCornerTarget,
} from '@ai-floor-planner/interop/bridge';
import { useStudioStageStore } from './studio-stage-store';

interface DragPreviewState {
  readonly wallId: string;
  readonly endpoint: 'start' | 'end';
  readonly baseY: number;
  readonly origPointMm: { readonly x: number; readonly y: number };
  readonly otherPointMm: { readonly x: number; readonly y: number };
  readonly currentPointMm: { readonly x: number; readonly y: number };
  readonly snap: EditablePointSnapResult;
}

export interface PointMm {
  readonly x: number;
  readonly y: number;
}

/**
 * Extracts raw canonical parcel boundary vertices (in mm) and computes declared setback
 * rings via the shared CAD `computeSiteSetbackPolygons` geometry engine.
 * Keeps setback vertices separate from parcel corner snap targets.
 */
export function extractCanonicalParcelBoundaryMm(siteNode: any): PointMm[] {
  const meta = siteNode?.metadata ?? {};
  if (meta.hasCanonicalPlotBoundary === false) {
    return [];
  }
  if (Array.isArray(meta.plotBoundaryPointsMm) && meta.plotBoundaryPointsMm.length >= 3) {
    return meta.plotBoundaryPointsMm
      .filter((p: any) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
      .map((p: any) => ({ x: Number(p.x), y: Number(p.y) }));
  }
  const pts = siteNode?.polygon?.points;
  if (Array.isArray(pts) && pts.length >= 3) {
    return pts
      .filter((p: any) => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])))
      .map((p: [number, number]) => ({ x: Number(p[0]) * 1000, y: Number(p[1]) * 1000 }));
  }
  return [];
}

export function computeOverlayDeclaredSetbackRingsMm(siteNode: any): PointMm[][] {
  const boundaryMm = extractCanonicalParcelBoundaryMm(siteNode);
  if (boundaryMm.length < 3) return [];
  const setbacks = siteNode?.metadata?.declaredSetbacks as
    | { front?: number; rear?: number; left?: number; right?: number }
    | undefined;
  if (!setbacks) return [];
  const facingRaw = String(siteNode?.metadata?.roadFacing ?? 'north').toLowerCase();
  const roadFacing =
    facingRaw === 'north' || facingRaw === 'south' || facingRaw === 'east' || facingRaw === 'west'
      ? facingRaw
      : 'north';

  return computeSiteSetbackPolygons(
    { points: boundaryMm },
    {
      front: Number(setbacks.front ?? 0),
      rear: Number(setbacks.rear ?? 0),
      left: Number(setbacks.left ?? 0),
      right: Number(setbacks.right ?? 0),
    },
    roadFacing as any,
  );
}

function createLinePositionsFromXZ(
  pointsXZ: readonly [number, number][],
  y: number,
  closed = true,
): Float32Array {
  // WebGPU has no LineLoop primitive. Supply complete segment pairs so
  // the closing edge survives on both the WebGPU and WebGL renderers.
  const edges = Math.max(0, pointsXZ.length - (closed ? 0 : 1));
  const positions = new Float32Array(edges * 6);
  for (let i = 0; i < edges; i++) {
    const a = pointsXZ[i]!;
    const b = pointsXZ[(i + 1) % pointsXZ.length]!;
    positions.set([a[0], y, a[1], b[0], y, b[1]], i * 6);
  }
  return positions;
}

/**
 * Renders canonical parcel boundary corners, keeps declared setback outlines visually
 * distinct, and provides oblique-camera elevation-preserving wall endpoint handles that
 * snap to canonical parcel vertices in millimetres.
 */
export const ParcelSnapOverlay3D: React.FC = () => {
  const nodes = useScene((state) => state.nodes) as Record<string, any>;
  const viewerSelectedIds = useViewer((state) => state.selection?.selectedIds ?? []);
  const activeLevelId = useViewer((state) => state.selection?.levelId ?? null);
  const stageSelectedId = useStudioStageStore((state) => state.selectedNodeId);
  const { camera, gl, controls } = useThree();

  const [dragPreview, setDragPreview] = useState<DragPreviewState | null>(null);
  const dragRef = useRef<DragPreviewState | null>(null);
  const startHandleRef = useRef<THREE.Mesh | null>(null);
  const endHandleRef = useRef<THREE.Mesh | null>(null);

  const levelElevations = useMemo(() => getLevelElevations(nodes as any), [nodes]);

  const activeLevelBaseY = useMemo(() => {
    if (activeLevelId && levelElevations.has(activeLevelId)) {
      return levelElevations.get(activeLevelId)!.baseY;
    }
    return 0;
  }, [activeLevelId, levelElevations]);

  const siteNode = useMemo(
    () => Object.values(nodes).find((n: any) => n?.type === 'site') as any,
    [nodes],
  );

  const parcelBoundaryMm = useMemo(() => extractCanonicalParcelBoundaryMm(siteNode), [siteNode]);

  const parcelCornersMm: readonly ParcelCornerTarget[] = useMemo(() => {
    if (parcelBoundaryMm.length < 3) return [];
    return extractUniqueParcelCorners(parcelBoundaryMm);
  }, [parcelBoundaryMm]);

  const selectedWall = useMemo(() => {
    const candidateId =
      (viewerSelectedIds[0] && nodes[viewerSelectedIds[0]]?.type === 'wall'
        ? viewerSelectedIds[0]
        : null) ??
      (stageSelectedId && nodes[stageSelectedId]?.type === 'wall' ? stageSelectedId : null);
    return candidateId ? (nodes[candidateId] as any) : null;
  }, [nodes, stageSelectedId, viewerSelectedIds]);

  const selectedWallBaseY = useMemo(() => {
    if (!selectedWall?.parentId) return activeLevelBaseY;
    return levelElevations.get(selectedWall.parentId)?.baseY ?? activeLevelBaseY;
  }, [activeLevelBaseY, levelElevations, selectedWall?.parentId]);

  // Authoritative parcel-relative declared setback rings (supports concave & split regions; omits when consumed)
  const declaredSetbackRingsMm = useMemo(
    () => computeOverlayDeclaredSetbackRingsMm(siteNode),
    [siteNode],
  );

  const parcelLoopPositions = useMemo(() => {
    if (parcelCornersMm.length < 3) return null;
    return createLinePositionsFromXZ(
      parcelCornersMm.map((c) => [c.x / 1000, c.y / 1000] as [number, number]),
      0.035,
      true,
    );
  }, [parcelCornersMm]);

  const declaredSetbackPositionsList = useMemo(
    () =>
      declaredSetbackRingsMm
        .filter((ring) => ring.length >= 3)
        .map((ring) =>
          createLinePositionsFromXZ(
            ring.map((p) => [p.x / 1000, p.y / 1000] as [number, number]),
            0.025,
            true,
          ),
        ),
    [declaredSetbackRingsMm],
  );

  const previewLinePositions = useMemo(() => {
    if (!dragPreview) return null;
    const isStart = dragPreview.endpoint === 'start';
    const startPt: [number, number] = isStart
      ? [dragPreview.currentPointMm.x / 1000, dragPreview.currentPointMm.y / 1000]
      : [dragPreview.otherPointMm.x / 1000, dragPreview.otherPointMm.y / 1000];
    const endPt: [number, number] = isStart
      ? [dragPreview.otherPointMm.x / 1000, dragPreview.otherPointMm.y / 1000]
      : [dragPreview.currentPointMm.x / 1000, dragPreview.currentPointMm.y / 1000];
    return createLinePositionsFromXZ([startPt, endPt], dragPreview.baseY + 0.08, false);
  }, [dragPreview]);

  // Publish compact read-only telemetry on window for diagnostics/verification
  useEffect(() => {
    const tmp = new THREE.Vector3();
    (window as any).__PASCAL_PARCEL_SNAP__ = {
      parcelCornersMm,
      declaredSetbackRingsMm,
      selectedWallId: selectedWall?.id ?? null,
      selectedWallBaseY,
      selectedWallStartMm: selectedWall?.start
        ? { x: Math.round(selectedWall.start[0] * 1000), y: Math.round(selectedWall.start[1] * 1000) }
        : null,
      selectedWallEndMm: selectedWall?.end
        ? { x: Math.round(selectedWall.end[0] * 1000), y: Math.round(selectedWall.end[1] * 1000) }
        : null,
      cameraPos: [camera.position.x, camera.position.y, camera.position.z],
      getCameraPos: () => [camera.position.x, camera.position.y, camera.position.z] as [number, number, number],
      projectWorldM: (x: number, y: number, z: number) => {
        const rect = gl.domElement.getBoundingClientRect();
        projectWithR3fCamera(tmp.set(x, y, z), camera, tmp);
        return {
          x: rect.left + (tmp.x * 0.5 + 0.5) * rect.width,
          y: rect.top + (-tmp.y * 0.5 + 0.5) * rect.height,
        };
      },
      dragPreview: dragPreview
        ? {
            wallId: dragPreview.wallId,
            endpoint: dragPreview.endpoint,
            baseY: dragPreview.baseY,
            currentPointMm: dragPreview.currentPointMm,
            snapKind: dragPreview.snap.snapKind,
            targetCornerIndex: dragPreview.snap.targetCorner?.index ?? null,
          }
        : null,
    };
  }, [camera, declaredSetbackRingsMm, dragPreview, gl.domElement, parcelCornersMm, selectedWall, selectedWallBaseY]);

  // Capture pointerdown on handle meshes before camera-controls so oblique drags never orbit camera
  useEffect(() => {
    const dom = gl.domElement;
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    let suppressNextCanvasClickUntil = 0;
    const hitVec = new THREE.Vector3();
    const projA = new THREE.Vector3();
    const projB = new THREE.Vector3();

    const projectToClient = (worldPos: THREE.Vector3, rect: DOMRect) => {
      projectWithR3fCamera(worldPos, camera, projA);
      if (projA.z < -1 || projA.z > 1) return null;
      return {
        x: rect.left + (projA.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-projA.y * 0.5 + 0.5) * rect.height,
      };
    };

    const beginEndpointDrag = (endpoint: 'start' | 'end', wall: any, baseY: number) => {
      const origStartM: [number, number] = [Number(wall.start?.[0] ?? 0), Number(wall.start?.[1] ?? 0)];
      const origEndM: [number, number] = [Number(wall.end?.[0] ?? 0), Number(wall.end?.[1] ?? 0)];
      const origPtMm =
        endpoint === 'start'
          ? { x: Math.round(origStartM[0] * 1000), y: Math.round(origStartM[1] * 1000) }
          : { x: Math.round(origEndM[0] * 1000), y: Math.round(origEndM[1] * 1000) };
      const otherPtMm =
        endpoint === 'start'
          ? { x: Math.round(origEndM[0] * 1000), y: Math.round(origEndM[1] * 1000) }
          : { x: Math.round(origStartM[0] * 1000), y: Math.round(origStartM[1] * 1000) };

      const orbitCtrl = controls as any;
      const prevControlsEnabled = orbitCtrl ? orbitCtrl.enabled : undefined;
      if (orbitCtrl && 'enabled' in orbitCtrl) {
        orbitCtrl.enabled = false;
      }

      const initial: DragPreviewState = {
        wallId: wall.id,
        endpoint,
        baseY,
        origPointMm: origPtMm,
        otherPointMm: otherPtMm,
        currentPointMm: origPtMm,
        snap: { point: origPtMm, snapKind: 'none', targetCorner: null, distanceMm: 0 },
      };
      dragRef.current = initial;
      setDragPreview(initial);

      const levelWallEndpointsMm: Array<{ x: number; y: number }> = [];
      for (const rawNode of Object.values(useScene.getState().nodes)) {
        const w = rawNode as any;
        if (!w || w.type !== 'wall' || w.id === wall.id || w.parentId !== wall.parentId) continue;
        if (Array.isArray(w.start)) {
          levelWallEndpointsMm.push({ x: Number(w.start[0]) * 1000, y: Number(w.start[1]) * 1000 });
        }
        if (Array.isArray(w.end)) {
          levelWallEndpointsMm.push({ x: Number(w.end[0]) * 1000, y: Number(w.end[1]) * 1000 });
        }
      }

      const onWindowMove = (moveEvt: PointerEvent) => {
        const drag = dragRef.current;
        if (!drag) return;
        const rect = dom.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        pointerNdc.x = ((moveEvt.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((moveEvt.clientY - rect.top) / rect.height) * 2 + 1;
        setRayFromR3fCamera(raycaster, pointerNdc, camera);
        dragPlane.set(new THREE.Vector3(0, 1, 0), -drag.baseY);
        if (!raycaster.ray.intersectPlane(dragPlane, hitVec)) return;

        const rawMm = { x: hitVec.x * 1000, y: hitVec.z * 1000 };

        // Filter and rank every candidate strictly by projected screen-space pixel distance
        const snap = resolveProjectedPointSnap({
          pointerScreenPx: { x: moveEvt.clientX, y: moveEvt.clientY },
          rawPointMm: rawMm,
          parcelCorners: parcelCornersMm,
          wallEndpoints: levelWallEndpointsMm,
          projectPointMmToScreen: (ptMm) =>
            projectToClient(projB.set(ptMm.x / 1000, drag.baseY, ptMm.y / 1000), rect),
          snapTolerancePx: SNAP_TOLERANCE_PX_3D,
          gridStepMm: 500,
          snapEnabled: true,
        });

        const segLenMm = Math.hypot(snap.point.x - drag.otherPointMm.x, snap.point.y - drag.otherPointMm.y);
        const nextPt = segLenMm >= 100 ? snap.point : drag.currentPointMm;
        const nextState: DragPreviewState = {
          ...drag,
          currentPointMm: nextPt,
          snap: segLenMm >= 100 ? snap : { ...snap, point: nextPt, snapKind: 'none', targetCorner: null },
        };
        dragRef.current = nextState;
        setDragPreview(nextState);
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onWindowMove);
        window.removeEventListener('pointerup', onWindowUp, true);
        window.removeEventListener('pointercancel', onWindowCancel, true);
        window.removeEventListener('keydown', onWindowKeyDown, true);
        if (orbitCtrl && prevControlsEnabled !== undefined) {
          orbitCtrl.enabled = prevControlsEnabled;
        }
        dragRef.current = null;
        setDragPreview(null);
      };

      const onWindowUp = (upEvt: PointerEvent) => {
        suppressNextCanvasClickUntil = performance.now() + 250;
        upEvt.stopImmediatePropagation();
        upEvt.preventDefault();
        const drag = dragRef.current;
        cleanup();
        if (!drag) return;
        const movedMm = Math.hypot(
          drag.currentPointMm.x - drag.origPointMm.x,
          drag.currentPointMm.y - drag.origPointMm.y,
        );
        const segLenMm = Math.hypot(
          drag.currentPointMm.x - drag.otherPointMm.x,
          drag.currentPointMm.y - drag.otherPointMm.y,
        );
        if (movedMm < 1 || segLenMm < 100) return;

        const state = useScene.getState();
        const nodeRecord = state.nodes as Record<string, any>;
        const prevWall = nodeRecord[drag.wallId];
        if (!prevWall || prevWall.type !== 'wall') return;

        const nextCoordM: [number, number] = [
          Math.round(drag.currentPointMm.x) / 1000,
          Math.round(drag.currentPointMm.y) / 1000,
        ];
        const updatedWall = {
          ...prevWall,
          ...(drag.endpoint === 'start' ? { start: nextCoordM } : { end: nextCoordM }),
        };
        const dirty = new Set<string>(state.dirtyNodes as Iterable<string> ?? []);
        dirty.add(drag.wallId);

        window.dispatchEvent(
          new CustomEvent('argon-pascal-commit-nodes', {
            detail: {
              nodeIds: [drag.wallId],
              undoSnapshot: { [drag.wallId]: structuredClone(prevWall) },
              updatedNodes: { [drag.wallId]: updatedWall },
            },
          }),
        );
        useScene.setState({
          nodes: { ...nodeRecord, [drag.wallId]: updatedWall } as any,
          dirtyNodes: dirty as any,
        });
      };

      const onWindowCancel = () => {
        suppressNextCanvasClickUntil = performance.now() + 200;
        cleanup();
      };

      const onWindowKeyDown = (keyEvt: KeyboardEvent) => {
        if (keyEvt.key === 'Escape') {
          keyEvt.preventDefault();
          keyEvt.stopPropagation();
          cleanup();
        }
      };

      window.addEventListener('pointermove', onWindowMove);
      window.addEventListener('pointerup', onWindowUp, true);
      window.addEventListener('pointercancel', onWindowCancel, true);
      window.addEventListener('keydown', onWindowKeyDown, true);
    };

    const onDomPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || !selectedWall) return;
      const handles = [startHandleRef.current, endHandleRef.current].filter(
        (m): m is THREE.Mesh => Boolean(m),
      );
      if (handles.length === 0) return;
      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      setRayFromR3fCamera(raycaster, pointerNdc, camera);
      const hits = raycaster.intersectObjects(handles, false);
      if (hits.length === 0) return;

      const hitEndpoint = hits[0]!.object.userData?.endpoint as 'start' | 'end' | undefined;
      if (!hitEndpoint) return;

      e.stopImmediatePropagation();
      e.preventDefault();
      beginEndpointDrag(hitEndpoint, selectedWall, selectedWallBaseY);
    };

    const onDomClickCapture = (e: MouseEvent) => {
      if (performance.now() <= suppressNextCanvasClickUntil) {
        suppressNextCanvasClickUntil = 0;
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    };

    dom.addEventListener('pointerdown', onDomPointerDown, { capture: true });
    dom.addEventListener('click', onDomClickCapture, { capture: true });
    return () => {
      dom.removeEventListener('pointerdown', onDomPointerDown, { capture: true });
      dom.removeEventListener('click', onDomClickCapture, { capture: true });
    };
  }, [camera, controls, gl.domElement, parcelCornersMm, selectedWall, selectedWallBaseY]);

  return (
    <group name="ParcelSnapOverlay3D">
      {/* Parcel boundary perimeter outline (canonical site.plotBoundary.points) */}
      {parcelLoopPositions && (
        <lineSegments frustumCulled={false} raycast={() => null}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[parcelLoopPositions, 3]} />
          </bufferGeometry>
          <lineBasicMaterial color="#1E293B" linewidth={2} />
        </lineSegments>
      )}

      {/* Declared setback rings rendered distinctly from parcel boundary (supports multi-ring split; omits when consumed) */}
      {declaredSetbackPositionsList.map((positions, idx) => (
        <lineSegments key={`declared-setback-ring-${idx}`} frustumCulled={false} raycast={() => null}>
          <bufferGeometry>
            <bufferAttribute attach="attributes-position" args={[positions, 3]} />
          </bufferGeometry>
          <lineBasicMaterial color="#D97706" transparent opacity={0.8} />
        </lineSegments>
      ))}

      {/* Unique parcel corner snap targets */}
      {parcelCornersMm.map((corner) => {
        const cxM = corner.x / 1000;
        const czM = corner.y / 1000;
        const isSnapped =
          dragPreview?.snap.snapKind === 'parcel-corner' &&
          dragPreview.snap.targetCorner?.index === corner.index;
        const yMarker = activeLevelBaseY + 0.04;

        return (
          <group key={`parcel-corner-3d-${corner.index}`} position={[cxM, yMarker, czM]}>
            <mesh raycast={() => null}>
              <cylinderGeometry args={[isSnapped ? 0.22 : 0.12, isSnapped ? 0.22 : 0.12, 0.05, 16]} />
              <meshBasicMaterial
                color={isSnapped ? '#10B981' : corner.isConcave ? '#F59E0B' : '#334155'}
                toneMapped={false}
              />
            </mesh>
            {isSnapped && (
              <>
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.03, 0]} raycast={() => null}>
                  <ringGeometry args={[0.28, 0.42, 24]} />
                  <meshBasicMaterial color="#10B981" side={THREE.DoubleSide} toneMapped={false} />
                </mesh>
                <Html center position={[0, 0.55, 0]} style={{ pointerEvents: 'none' }}>
                  <div
                    data-testid="pascal-parcel-snap-badge"
                    style={{
                      background: 'rgba(15, 23, 42, 0.94)',
                      color: '#34D399',
                      border: '1px solid #10B981',
                      borderRadius: '6px',
                      padding: '3px 8px',
                      fontSize: '11px',
                      fontFamily: 'monospace',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    SNAP: Parcel #{corner.index} ({corner.x}, {corner.y} mm)
                  </div>
                </Html>
              </>
            )}
          </group>
        );
      })}

      {/* Draggable Wall Endpoint Handles at exact wall floor elevation */}
      {selectedWall &&
        (() => {
          const activeDrag = dragPreview?.wallId === selectedWall.id ? dragPreview : null;
          const sx =
            activeDrag?.endpoint === 'start'
              ? activeDrag.currentPointMm.x / 1000
              : Number(selectedWall.start?.[0] ?? 0);
          const sz =
            activeDrag?.endpoint === 'start'
              ? activeDrag.currentPointMm.y / 1000
              : Number(selectedWall.start?.[1] ?? 0);
          const ex =
            activeDrag?.endpoint === 'end'
              ? activeDrag.currentPointMm.x / 1000
              : Number(selectedWall.end?.[0] ?? 0);
          const ez =
            activeDrag?.endpoint === 'end'
              ? activeDrag.currentPointMm.y / 1000
              : Number(selectedWall.end?.[1] ?? 0);
          const handleY = selectedWallBaseY + 0.16;

          return (
            <group name={`wall-handles-${selectedWall.id}`}>
              {previewLinePositions && (
                <lineSegments frustumCulled={false} raycast={() => null} renderOrder={1004}>
                  <bufferGeometry>
                    <bufferAttribute attach="attributes-position" args={[previewLinePositions, 3]} />
                  </bufferGeometry>
                  <lineBasicMaterial color="#10B981" linewidth={2} depthTest={false} transparent />
                </lineSegments>
              )}
              <mesh
                ref={startHandleRef}
                name="wall-endpoint-handle-3d-start"
                position={[sx, handleY, sz]}
                renderOrder={1005}
                userData={{ wallEndpointHandle: true, wallId: selectedWall.id, endpoint: 'start' }}
              >
                <sphereGeometry args={[0.24, 18, 18]} />
                <meshBasicMaterial
                  color={
                    dragPreview?.endpoint === 'start' && dragPreview.snap.snapKind === 'parcel-corner'
                      ? '#10B981'
                      : '#0284C7'
                  }
                  depthTest={false}
                  transparent
                  toneMapped={false}
                />
              </mesh>
              <mesh
                ref={endHandleRef}
                name="wall-endpoint-handle-3d-end"
                position={[ex, handleY, ez]}
                renderOrder={1005}
                userData={{ wallEndpointHandle: true, wallId: selectedWall.id, endpoint: 'end' }}
              >
                <sphereGeometry args={[0.24, 18, 18]} />
                <meshBasicMaterial
                  color={
                    dragPreview?.endpoint === 'end' && dragPreview.snap.snapKind === 'parcel-corner'
                      ? '#10B981'
                      : '#0284C7'
                  }
                  depthTest={false}
                  transparent
                  toneMapped={false}
                />
              </mesh>
            </group>
          );
        })()}
    </group>
  );
};
