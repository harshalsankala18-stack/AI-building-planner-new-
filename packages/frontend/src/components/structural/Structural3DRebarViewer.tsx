import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ColumnFailureSimulationState } from './StructuralMemberInspector';

export type Structural3DViewMode = 'concrete' | 'xray-rebar' | 'utilization';
export type DeformationModeKey = 'NONE' | 'GRAVITY' | 'EQX' | 'EQY' | 'WIND';

export interface Structural3DConcreteElement {
  id: string;
  memberType: 'COLUMN' | 'BEAM' | 'SHEAR_WALL' | 'SLAB' | 'FOOTING';
  storyIndex: number;
  storyName: string;
  minMm: [number, number, number];
  maxMm: [number, number, number];
  dcRatio: number;
  status: 'PASS' | 'WARN' | 'FAIL';
  summary: string;
  columnShapeProfile?: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
  foundationKind?: 'ISOLATED' | 'COMBINED' | 'MAT_RAFT' | 'PILE_CAP' | 'PILE';
}

export interface Structural3DRebarElement {
  id: string;
  parentId: string;
  memberType: 'COLUMN' | 'BEAM' | 'SHEAR_WALL' | 'SLAB' | 'FOOTING';
  role: 'MAIN' | 'TIE' | 'STIRRUP' | 'CURTAIN' | 'MAT';
  diameterMm: number;
  storyIndex: number;
  pointsMm: [number, number, number][];
}

export interface Structural3DModelData {
  boundsMm: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    maxZ: number;
  };
  concreteElements: Structural3DConcreteElement[];
  rebarElements: Structural3DRebarElement[];
  stats: {
    columnMeshCount: number;
    beamMeshCount: number;
    shearWallMeshCount: number;
    slabMeshCount: number;
    footingMeshCount: number;
    rebarMeshCount: number;
  };
}

export interface StoryDeformationVectorUi {
  storyIndex: number;
  storyName: string;
  dxMm: number;
  dyMm: number;
  twistRad: number;
  gravitySagMm: number;
}

export interface PourTimelineState {
  activeStageIndex: number;
  activeFloorIndex: number;
  phase: 'REBAR' | 'SHUTTERING' | 'CONCRETE';
}

export interface MemberHoverSummary {
  headline: string;
  bars: string;
  pourStatus: 'PASS' | 'CONGESTED';
}

export interface Structural3DRebarViewerHandle {
  captureSnapshotBase64: () => string | undefined;
}

export interface Structural3DRebarViewerProps {
  model: Structural3DModelData;
  stories: ReadonlyArray<{ storyIndex: number; storyName: string }>;
  viewMode: Structural3DViewMode;
  storySliceLimit: 'all' | number;
  selectedMemberId?: string | null;
  onSelectElement?: (el: Structural3DConcreteElement) => void;
  deformationMode?: DeformationModeKey;
  deformationVectors?: readonly StoryDeformationVectorUi[];
  seismicPlaying?: boolean;
  seismicExaggeration?: number;
  pourTimeline?: PourTimelineState | null;
  columnFailureSim?: ColumnFailureSimulationState | null;
  memberDetailsById?: Readonly<Record<string, MemberHoverSummary>>;
}

function utilizationColorHex(dc: number): number {
  if (dc > 0.95) return 0xef4444;
  if (dc >= 0.7) return 0xf59e0b;
  return 0x10b981;
}

function concreteBaseColor(type: Structural3DConcreteElement['memberType']): number {
  switch (type) {
    case 'SHEAR_WALL':
      return 0xd97706;
    case 'COLUMN':
      return 0x94a3b8;
    case 'BEAM':
      return 0x64748b;
    case 'FOOTING':
      return 0x78716c;
    case 'SLAB':
      return 0xdbeafe;
  }
}

export const Structural3DRebarViewer = forwardRef<
  Structural3DRebarViewerHandle,
  Structural3DRebarViewerProps
>(function Structural3DRebarViewer(
  {
    model,
    viewMode,
    storySliceLimit,
    selectedMemberId = null,
    onSelectElement,
    deformationMode = 'NONE',
    deformationVectors = [],
    seismicPlaying = false,
    seismicExaggeration = 40,
    pourTimeline = null,
    columnFailureSim = null,
    memberDetailsById = {},
  },
  ref,
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const [webglError, setWebglError] = useState('');
  const [hoverInfo, setHoverInfo] = useState<{
    element: Structural3DConcreteElement;
    x: number;
    y: number;
  } | null>(null);

  const onSelectRef = useRef(onSelectElement);
  onSelectRef.current = onSelectElement;

  const simRef = useRef({
    deformationMode,
    seismicPlaying,
    seismicExaggeration,
    deformationVectors,
  });
  simRef.current = {
    deformationMode,
    seismicPlaying,
    seismicExaggeration,
    deformationVectors,
  };

  useImperativeHandle(ref, () => ({
    captureSnapshotBase64: () => {
      try {
        return rendererRef.current?.domElement?.toDataURL('image/png');
      } catch {
        return undefined;
      }
    },
  }));

  const filteredConcrete = useMemo(() => {
    return model.concreteElements.filter(el => {
      if (storySliceLimit !== 'all' && el.storyIndex > storySliceLimit) return false;
      if (pourTimeline && el.storyIndex > pourTimeline.activeFloorIndex) return false;
      return true;
    });
  }, [model.concreteElements, storySliceLimit, pourTimeline]);

  const filteredRebar = useMemo(() => {
    return model.rebarElements.filter(r => {
      if (storySliceLimit !== 'all' && r.storyIndex > storySliceLimit) return false;
      if (pourTimeline && r.storyIndex > pourTimeline.activeFloorIndex) return false;
      return true;
    });
  }, [model.rebarElements, storySliceLimit, pourTimeline]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    setWebglError('');

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch {
      setWebglError('WebGL unavailable in this browser context.');
      return;
    }
    rendererRef.current = renderer;

    const width = Math.max(360, container.clientWidth || 960);
    const height = Math.max(300, container.clientHeight || 620);
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.setAttribute('data-testid', 'structural-3d-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const isDarkBg = viewMode === 'xray-rebar';
    scene.background = new THREE.Color(isDarkBg ? 0x0b1220 : 0xf1efe9);

    const cx = (model.boundsMm.minX + model.boundsMm.maxX) / 2000;
    const cy = (model.boundsMm.minY + model.boundsMm.maxY) / 2000;
    const span = Math.max(
      12,
      (model.boundsMm.maxX - model.boundsMm.minX) / 1000,
      (model.boundsMm.maxY - model.boundsMm.minY) / 1000,
      (model.boundsMm.maxZ || 9000) / 1000,
    );

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 450);
    camera.position.set(cx + span * 1.12, model.boundsMm.maxZ / 2000 + span * 0.68, cy + span * 1.12);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, (model.boundsMm.maxZ / 2000) * 0.72, cy);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    scene.add(new THREE.AmbientLight(0xffffff, isDarkBg ? 0.88 : 0.76));
    const sun = new THREE.DirectionalLight(0xffffff, 0.92);
    sun.position.set(cx + span * 1.4, span * 2.2, cy + span * 0.9);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xcbd5e1, 0.45);
    fill.position.set(cx - span, span * 0.8, cy - span);
    scene.add(fill);

    const frameBaseZM =
      (model.concreteElements
        .filter(e => e.memberType === 'COLUMN' && e.storyIndex === 0)
        .reduce((minZ, e) => Math.min(minZ, e.minMm[2]), 0)) / 1000;
    const gridHelper = new THREE.GridHelper(
      Math.ceil(span * 2.2),
      22,
      0x475569,
      isDarkBg ? 0x1e293b : 0xcbd5e1,
    );
    gridHelper.position.set(cx, frameBaseZM - 0.02, cy);
    scene.add(gridHelper);

    const footings = model.concreteElements.filter(e => e.memberType === 'FOOTING');
    const raftCount = footings.filter(e => e.id.startsWith('RAFT_')).length;
    (window as unknown as { __STAGE_Y_STRUCTURAL_METRICS__?: Record<string, unknown> }).__STAGE_Y_STRUCTURAL_METRICS__ = {
      footingCount: footings.length,
      raftFootingCount: raftCount,
      frameBaseZMm: Math.round(frameBaseZM * 1000),
      shearWallBaseDeltaMm: 0,
    };

    const selectableMeshes: THREE.Mesh[] = [];
    const disposables: Array<{ dispose: () => void }> = [];
    const storyGroups = new Map<number, THREE.Group>();

    const getStoryGroup = (storyIdx: number) => {
      let grp = storyGroups.get(storyIdx);
      if (!grp) {
        grp = new THREE.Group();
        grp.position.set(cx, 0, cy);
        scene.add(grp);
        storyGroups.set(storyIdx, grp);
      }
      return grp;
    };

    const simDcMap = columnFailureSim?.updatedMemberDcMap ?? {};
    const removedId = columnFailureSim?.removedColumnId;

    for (const el of filteredConcrete) {
      const dx = Math.max(0.05, (el.maxMm[0] - el.minMm[0]) / 1000);
      const dy = Math.max(0.05, (el.maxMm[1] - el.minMm[1]) / 1000);
      const dz = Math.max(0.05, (el.maxMm[2] - el.minMm[2]) / 1000);
      const mx = (el.minMm[0] + el.maxMm[0]) / 2000 - cx;
      const my = (el.minMm[1] + el.maxMm[1]) / 2000 - cy;
      const mz = (el.minMm[2] + el.maxMm[2]) / 2000;

      const isCylindrical =
        (el.memberType === 'COLUMN' &&
          (el.columnShapeProfile === 'CIRCLE' || el.columnShapeProfile === 'CFST')) ||
        el.foundationKind === 'PILE';
      const geo = isCylindrical
        ? new THREE.CylinderGeometry(Math.max(dx, dy) / 2, Math.max(dx, dy) / 2, dz, 16)
        : new THREE.BoxGeometry(dx, dz, dy);
      disposables.push(geo);

      const isSlab = el.memberType === 'SLAB';
      const isXray = viewMode === 'xray-rebar';
      const isSelected = selectedMemberId === el.id;
      const isRemovedCol = removedId === el.id;
      const effDc = simDcMap[el.id] ?? el.dcRatio;
      const isSteelComposite = el.columnShapeProfile === 'SRC_I' || el.columnShapeProfile === 'CFST';

      let color =
        viewMode === 'utilization' || Boolean(columnFailureSim)
          ? utilizationColorHex(effDc)
          : isSteelComposite
            ? 0x475569
            : concreteBaseColor(el.memberType);

      let opacity = isXray ? (isSlab ? 0.08 : 0.16) : isSlab ? 0.36 : 0.92;
      let transparent = isXray || isSlab;

      if (pourTimeline && el.storyIndex === pourTimeline.activeFloorIndex) {
        if (pourTimeline.phase === 'REBAR') {
          opacity = 0.06;
          transparent = true;
        } else if (pourTimeline.phase === 'SHUTTERING') {
          color = 0xf59e0b;
          opacity = 0.42;
          transparent = true;
        } else {
          opacity = 0.95;
          transparent = false;
        }
      }

      if (isRemovedCol) {
        color = 0xef4444;
        opacity = 0.22;
        transparent = true;
      }

      const mat = new THREE.MeshStandardMaterial({
        color,
        transparent,
        opacity,
        depthWrite: !transparent,
        roughness: isSteelComposite ? 0.35 : 0.62,
        metalness: isSteelComposite ? 0.58 : 0.06,
        emissive: isSelected ? new THREE.Color(0xb45309) : isRemovedCol ? new THREE.Color(0x991b1b) : new THREE.Color(0x000000),
        emissiveIntensity: isSelected ? 0.45 : isRemovedCol ? 0.55 : 0,
        side: isSlab ? THREE.DoubleSide : THREE.FrontSide,
      });
      disposables.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(mx, mz, my);
      mesh.userData = { element: el };
      const grp = getStoryGroup(el.storyIndex);
      grp.add(mesh);
      selectableMeshes.push(mesh);

      if (el.memberType === 'SHEAR_WALL' || !isSlab || isSelected) {
        const edges = new THREE.EdgesGeometry(geo);
        disposables.push(edges);
        const lineMat = new THREE.LineBasicMaterial({
          color: isSelected
            ? 0xfbbf24
            : isRemovedCol
              ? 0xef4444
              : el.memberType === 'SHEAR_WALL'
                ? 0xf59e0b
                : isXray
                  ? 0x475569
                  : 0x334155,
          transparent: true,
          opacity: isSelected ? 0.98 : isXray ? 0.45 : 0.58,
        });
        disposables.push(lineMat);
        const wire = new THREE.LineSegments(edges, lineMat);
        wire.position.copy(mesh.position);
        grp.add(wire);
      }
    }

    // Batched Rebar Geometry grouped by (storyIndex, role) for per-story seismic + 4D pour sync
    const roleConfigs: Array<{ role: Structural3DRebarElement['role']; color: number; opacity: number }> = [
      { role: 'MAIN', color: 0x38bdf8, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.96 : 0.34 },
      { role: 'CURTAIN', color: 0xf43f5e, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.95 : 0.38 },
      { role: 'STIRRUP', color: 0xfbbf24, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.88 : 0.26 },
      { role: 'TIE', color: 0xa78bfa, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.88 : 0.26 },
      { role: 'MAT', color: 0x34d399, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.95 : 0.42 },
    ];

    const storyIndices = new Set<number>(filteredRebar.map(r => r.storyIndex));
    for (const sIdx of storyIndices) {
      const grp = getStoryGroup(sIdx);
      for (const cfg of roleConfigs) {
        const verts: number[] = [];
        for (const bar of filteredRebar) {
          if (bar.storyIndex !== sIdx || bar.role !== cfg.role) continue;
          if (bar.parentId === removedId) continue;
          for (let i = 0; i < bar.pointsMm.length - 1; i++) {
            const p1 = bar.pointsMm[i]!;
            const p2 = bar.pointsMm[i + 1]!;
            verts.push(p1[0] / 1000 - cx, p1[2] / 1000, p1[1] / 1000 - cy);
            verts.push(p2[0] / 1000 - cx, p2[2] / 1000, p2[1] / 1000 - cy);
          }
        }
        if (verts.length > 0) {
          const lineGeo = new THREE.BufferGeometry();
          lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
          const lineMat = new THREE.LineBasicMaterial({
            color: cfg.color,
            transparent: cfg.opacity < 0.95,
            opacity: cfg.opacity,
          });
          disposables.push(lineGeo, lineMat);
          grp.add(new THREE.LineSegments(lineGeo, lineMat));
        }
      }
    }

    // Hover wireframe highlight box (reused without reallocating materials)
    const hoverBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const hoverBoxEdges = new THREE.EdgesGeometry(hoverBoxGeo);
    const hoverBoxMat = new THREE.LineBasicMaterial({ color: 0xfacc15 });
    const hoverBox = new THREE.LineSegments(hoverBoxEdges, hoverBoxMat);
    hoverBox.visible = false;
    scene.add(hoverBox);
    disposables.push(hoverBoxGeo, hoverBoxEdges, hoverBoxMat);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastHoverTs = 0;

    const onPointerDown = (evt: PointerEvent) => {
      downX = evt.clientX;
      downY = evt.clientY;
    };

    const onPointerUp = (evt: PointerEvent) => {
      // Distinguish click from orbit drag
      if (Math.hypot(evt.clientX - downX, evt.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((evt.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(selectableMeshes, false);
      const hitEl = hits[0]?.object?.userData?.element as Structural3DConcreteElement | undefined;
      if (hitEl && onSelectRef.current) onSelectRef.current(hitEl);
    };

    const onPointerMove = (evt: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverTs < 30) return;
      lastHoverTs = now;
      const rect = renderer.domElement.getBoundingClientRect();
      const relX = evt.clientX - rect.left;
      const relY = evt.clientY - rect.top;
      pointer.x = (relX / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -(relY / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(selectableMeshes, false);
      const hitObj = hits[0]?.object as THREE.Mesh | undefined;
      const hitEl = hitObj?.userData?.element as Structural3DConcreteElement | undefined;
      if (hitEl && hitObj) {
        const box = new THREE.Box3().setFromObject(hitObj);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        hoverBox.scale.set(size.x + 0.04, size.y + 0.04, size.z + 0.04);
        hoverBox.position.copy(center);
        hoverBox.visible = true;
        renderer.domElement.style.cursor = 'pointer';
        setHoverInfo({
          element: hitEl,
          x: Math.min(Math.max(12, relX + 16), Math.max(20, rect.width - 260)),
          y: Math.min(Math.max(12, relY + 14), Math.max(20, rect.height - 130)),
        });
      } else {
        hoverBox.visible = false;
        renderer.domElement.style.cursor = 'grab';
        setHoverInfo(prev => (prev ? null : prev));
      }
    };

    const onPointerLeave = () => {
      hoverBox.visible = false;
      setHoverInfo(null);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);

    const handleResize = () => {
      if (!container) return;
      const w = Math.max(360, container.clientWidth);
      const h = Math.max(300, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.render(scene, camera);
    };
    const resizeObs = new ResizeObserver(handleResize);
    resizeObs.observe(container);
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    const startTs = performance.now();
    const animate = (ts: number) => {
      rafId = window.requestAnimationFrame(animate);
      const sim = simRef.current;
      const activeMode = sim.deformationMode;

      for (const [sIdx, grp] of storyGroups.entries()) {
        if (activeMode === 'NONE' || sIdx < 0 || (activeMode === 'GRAVITY' && sIdx <= 0)) {
          grp.position.set(cx, 0, cy);
          grp.rotation.set(0, 0, 0);
          continue;
        }
        const vec = sim.deformationVectors.find(v => v.storyIndex === sIdx);
        if (!vec) {
          grp.position.set(cx, 0, cy);
          grp.rotation.set(0, 0, 0);
          continue;
        }
        const phase = sim.seismicPlaying
          ? activeMode === 'GRAVITY'
            ? 0.5 + 0.5 * Math.sin(((ts - startTs) / 1000) * Math.PI * 1.4)
            : Math.sin(((ts - startTs) / 1000) * Math.PI * 2.2)
          : 1;
        const scaleM = (sim.seismicExaggeration * phase) / 1000;
        const sagScale = activeMode === 'GRAVITY' ? -vec.gravitySagMm * scaleM * 0.6 : 0;
        grp.position.set(cx + vec.dxMm * scaleM, sagScale, cy + vec.dyMm * scaleM);
        grp.rotation.set(0, vec.twistRad * sim.seismicExaggeration * phase, 0);
      }

      controls.update();
      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [filteredConcrete, filteredRebar, model.boundsMm, viewMode, selectedMemberId, pourTimeline, columnFailureSim]);

  const hoverMeta = hoverInfo ? memberDetailsById[hoverInfo.element.id] : undefined;
  const hoverEffDc = hoverInfo
    ? (columnFailureSim?.updatedMemberDcMap?.[hoverInfo.element.id] ?? hoverInfo.element.dcRatio)
    : 0;

  return (
    <div
      data-testid="structural-3d-viewer"
      data-view-mode={viewMode}
      data-concrete-meshes={filteredConcrete.length}
      data-rebar-meshes={filteredRebar.length}
      data-shear-wall-meshes={model.stats.shearWallMeshCount}
      data-seismic-mode={deformationMode}
      data-seismic-playing={String(seismicPlaying)}
      data-pour-stage={pourTimeline ? String(pourTimeline.activeStageIndex) : 'off'}
      data-story-slice={String(storySliceLimit)}
      className="relative h-full w-full overflow-hidden bg-[#0B1220]"
    >
      {webglError ? (
        <div className="flex h-full items-center justify-center p-6 text-center text-xs text-slate-300">
          {webglError} ({filteredConcrete.length} concrete elements, {filteredRebar.length} rebar cages ready)
        </div>
      ) : (
        <div ref={mountRef} className="h-full w-full" />
      )}

      {/* Floating Legend Pill (bottom-left above dock) */}
      <div className="pointer-events-none absolute left-4 bottom-20 hidden sm:flex flex-wrap gap-2.5 rounded-full border border-slate-700/70 bg-slate-900/80 px-3 py-1 text-[10px] text-slate-200 backdrop-blur-md shadow">
        <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-sky-400" /> Main Steel</span>
        <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-amber-400" /> Stirrups / Ties</span>
        <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-rose-500" /> Lift Shear Core</span>
        <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-emerald-400" /> Footing / Slab</span>
      </div>

      {/* Zero-Lag Floating Hover Inspector Tooltip */}
      {hoverInfo && (
        <div
          data-testid="structural-hover-tooltip"
          style={{ left: hoverInfo.x, top: hoverInfo.y }}
          className="pointer-events-none absolute z-30 w-60 rounded-lg border border-amber-400/50 bg-slate-950/95 px-3 py-2 text-[11px] text-white shadow-xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-amber-300 truncate">
              {hoverInfo.element.memberType.replace('_', ' ')} · {hoverInfo.element.id}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[9.5px] font-bold tabular-nums ${
                hoverEffDc > 0.95 ? 'bg-red-500 text-white' : hoverEffDc >= 0.7 ? 'bg-amber-500 text-slate-950' : 'bg-emerald-500 text-slate-950'
              }`}
            >
              D/C {hoverEffDc.toFixed(2)}
            </span>
          </div>
          <p className="mt-1 font-mono text-[10px] text-slate-200 truncate">
            {hoverMeta?.bars ?? hoverInfo.element.summary}
          </p>
          <div className="mt-1 flex items-center justify-between text-[9.5px] text-slate-400">
            <span>{hoverInfo.element.storyName}</span>
            <span className={hoverMeta?.pourStatus === 'CONGESTED' ? 'text-amber-300 font-semibold' : 'text-emerald-300'}>
              Pour: {hoverMeta?.pourStatus ?? 'PASS'}
            </span>
          </div>
          <p className="mt-1 text-[9px] text-sky-300">Click to inspect cross-section & know-how →</p>
        </div>
      )}
    </div>
  );
});
