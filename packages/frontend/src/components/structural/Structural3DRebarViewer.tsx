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
import { finishes, colorHex, setConcreteUVs, createRibbedSteel } from './structural-finishes';
import type { ColumnFailureSimulationState } from './StructuralMemberInspector';

export type Structural3DViewMode = 'concrete' | 'xray-rebar' | 'utilization';
export type DeformationModeKey = 'NONE' | 'GRAVITY' | 'EQX' | 'EQY' | 'WIND';

function extrudeFootprint(plate: [number, number][][][], x0: number, y0: number, depth: number) {
  const local = (ring: [number, number][]) => ring.map(([x, y]) =>
    new THREE.Vector2(x / 1000 - x0, y0 - y / 1000));
  const shapes = plate.map(([outer, ...holes]) => {
    const shape = new THREE.Shape(local(outer!));
    shape.holes = holes.map(ring => new THREE.Path(local(ring)));
    return shape;
  });
  return new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false })
    .rotateX(-Math.PI / 2).translate(0, -depth / 2, 0);
}

export interface Structural3DConcreteElement {
  id: string;
  memberType: 'COLUMN' | 'BEAM' | 'SHEAR_WALL' | 'SLAB' | 'FOOTING';
  storyIndex: number;
  storyName: string;
  footprintMm?: [number, number][][][];
  orientationDeg?: number;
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

/** Part 2 overlays: mandatory foundations, instanced X-ray rebar and seismic breakage state. */
export interface Part2ViewerOverlay {
  foundations?: {
    type: string;
    anchorElevationMm: number;
    uniformPccBottomElevationMm?: number;
    uniformPccTopElevationMm?: number;
    plinthBeamTopElevationMm?: number;
    footingBottomVarianceMm?: number;
    items: ReadonlyArray<{
      tag: string;
      kind: string;
      centreMm: readonly [number, number];
      lengthMm: number;
      widthMm: number;
      depthMm: number;
      orientationDeg?: number;
      pccBottomElevationMm?: number;
      pccTopElevationMm?: number;
      baseBottomElevationMm?: number;
      baseTopElevationMm?: number;
      baseDepthMm?: number;
      pedestalLengthMm?: number;
      pedestalWidthMm?: number;
      pedestalDepthMm?: number;
      pedestalTopElevationMm?: number;
      columnWidthMm?: number;
      columnDepthMm?: number;
      status: string;
    }>;
    raft?: { footprintMm?: [number, number][][][]; tag: string; minX: number; maxX: number; minY: number; maxY: number; thicknessMm: number; bottomElevationMm?: number; pccBottomElevationMm?: number };
    piles: ReadonlyArray<{ tag: string; xMm: number; yMm: number; diameterMm: number; lengthMm: number }>;
    tieBeams: ReadonlyArray<{ tag: string; kind?: 'PLINTH_TIE' | 'GRADE_BEAM' | 'STRAP'; startMm: readonly [number, number]; endMm: readonly [number, number]; widthMm: number; depthMm: number; topElevationMm?: number }>;
  };
  rebarCage?: {
    storyIndex: number;
    stride: number;
    groups: Readonly<Record<string, readonly number[]>>;
    memberIds?: Readonly<Record<string, readonly string[]>>;
  } | null;
  seismic?: {
    members: ReadonlyArray<{ id: string; kind: string; state: 'ELASTIC' | 'HINGE_FORMING' | 'FAILED'; governingRatio: number }>;
    storeys: ReadonlyArray<{ storyIndex: number; displacementMm: number }>;
    direction: string;
    exaggeration: number;
  } | null;
}

export const REBAR_KIND_COLORS: Record<string, number> = {
  beam_top: 0xff4d4f,
  beam_bottom: 0x38bdf8,
  beam_extra_top: 0xf59e0b,
  beam_side_face: 0x10b981,
  cantilever_top: 0xf59e0b,
  stirrup: 0x10b981,
  column_long: 0x38bdf8,
  column_tie: 0x10b981,
  spiral: 0x22d3ee,
  slab_top: 0xff4d4f,
  slab_bottom: 0x38bdf8,
  slab_crank: 0x22d3ee,
  pt_tendon: 0xc084fc,
  dowel: 0xf59e0b,
};

export interface Structural3DRebarViewerProps {
  model: Structural3DModelData;
  concreteGrade?: string;
  steelGrade?: string;
  stories: ReadonlyArray<{ storyIndex: number; storyName: string }>;
  viewMode: Structural3DViewMode;
  storySliceLimit: 'all' | number;
  selectedMemberId?: string | null;
  isolateSelected?: boolean;
  onToggleIsolateSelected?: () => void;
  onSelectElement?: (el: Structural3DConcreteElement) => void;
  deformationMode?: DeformationModeKey;
  deformationVectors?: readonly StoryDeformationVectorUi[];
  seismicPlaying?: boolean;
  seismicExaggeration?: number;
  pourTimeline?: PourTimelineState | null;
  columnFailureSim?: ColumnFailureSimulationState | null;
  memberDetailsById?: Readonly<Record<string, MemberHoverSummary>>;
  part2Overlay?: Part2ViewerOverlay;
  hideOverlayHud?: boolean;
}

/** Heatmap / failure views only: green < 0.85, amber 0.85–1.0, crimson > 1.0. */
function utilizationColorHex(dc: number): number {
  if (dc > 1.0) return 0xdc2626;
  if (dc >= 0.85) return 0xf59e0b;
  return 0x10b981;
}

/** Neutral engineering palette for the normal view. */
function concreteBaseColor(type: Structural3DConcreteElement['memberType']): number {
  return finishes[type].color;
}

export const Structural3DRebarViewer = forwardRef<
  Structural3DRebarViewerHandle,
  Structural3DRebarViewerProps
>(function Structural3DRebarViewer(
  {
    model,
    concreteGrade,
    steelGrade,
    viewMode,
    storySliceLimit,
    selectedMemberId = null,
    isolateSelected,
    onToggleIsolateSelected,
    onSelectElement,
    deformationMode = 'NONE',
    deformationVectors = [],
    seismicPlaying = false,
    seismicExaggeration = 40,
    pourTimeline = null,
    columnFailureSim = null,
    memberDetailsById = {},
    part2Overlay,
    hideOverlayHud = false,
  },
  ref,
) {
  const aimCamera = useRef<((view: 'top' | 'iso' | 'footings') => void) | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const [webglError, setWebglError] = useState('');
  const [showBarFamilies, setShowBarFamilies] = useState(true);
  const [internalIsolate, setInternalIsolate] = useState(false);
  const effectiveIsolate = Boolean(selectedMemberId) && (isolateSelected !== undefined ? isolateSelected : internalIsolate);
  const handleToggleIsolate = () => {
    if (onToggleIsolateSelected) onToggleIsolateSelected();
    else setInternalIsolate(v => !v);
  };
  const applyBarColors = useRef<((enabled: boolean) => void) | null>(null);
  const barFamilyPreference = useRef(showBarFamilies);
  useEffect(() => {
    barFamilyPreference.current = showBarFamilies;
    applyBarColors.current?.(showBarFamilies);
  }, [showBarFamilies]);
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

  const hasPart2Foundations = Boolean(part2Overlay?.foundations?.items.length);
  const filteredConcrete = useMemo(() => {
    return model.concreteElements.filter(el => {
      if (hasPart2Foundations && el.memberType === 'FOOTING') return false;
      if (storySliceLimit !== 'all' && el.storyIndex > storySliceLimit) return false;
      if (pourTimeline && el.storyIndex > pourTimeline.activeFloorIndex) return false;
      return true;
    });
  }, [model.concreteElements, storySliceLimit, pourTimeline, hasPart2Foundations]);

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
    const selectedElObj = selectedMemberId ? filteredConcrete.find(e => e.id === selectedMemberId) : undefined;
    const isIsolatedView = Boolean(effectiveIsolate && selectedElObj);
    if (isIsolatedView && selectedElObj) {
      const smx = (selectedElObj.minMm[0] + selectedElObj.maxMm[0]) / 2000;
      const smy = (selectedElObj.minMm[1] + selectedElObj.maxMm[1]) / 2000;
      const smz = (selectedElObj.minMm[2] + selectedElObj.maxMm[2]) / 2000;
      const sSpan = Math.max(
        2.6,
        (selectedElObj.maxMm[0] - selectedElObj.minMm[0]) / 1000,
        (selectedElObj.maxMm[1] - selectedElObj.minMm[1]) / 1000,
        (selectedElObj.maxMm[2] - selectedElObj.minMm[2]) / 1000,
      );
      camera.position.set(smx + sSpan * 1.15, smz + sSpan * 0.72, smy + sSpan * 1.15);
    } else {
      camera.position.set(cx + span * 1.24, model.boundsMm.maxZ / 2000 + span * 0.62, cy + span * 1.24);
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    if (isIsolatedView && selectedElObj) {
      const smx = (selectedElObj.minMm[0] + selectedElObj.maxMm[0]) / 2000;
      const smy = (selectedElObj.minMm[1] + selectedElObj.maxMm[1]) / 2000;
      const smz = (selectedElObj.minMm[2] + selectedElObj.maxMm[2]) / 2000;
      controls.target.set(smx, smz, smy);
    } else {
      controls.target.set(cx, (model.boundsMm.maxZ / 2000) * 0.72, cy);
    }
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();
    const frameBaseZM =
      (model.concreteElements
        .filter(e => e.memberType === 'COLUMN' && e.storyIndex === 0)
        .reduce((minZ, e) => Math.min(minZ, e.minMm[2]), 0)) / 1000;
    aimCamera.current = view => {
      if (view === 'footings') {
        const ftgFocusY = frameBaseZM - 0.65;
        controls.target.set(cx, ftgFocusY, cy);
        camera.position.set(cx + span * 0.68, frameBaseZM - Math.max(3.2, span * 0.42), cy + span * 0.68);
      } else {
        controls.target.set(cx, model.boundsMm.maxZ / 2500, cy);
        if (view === 'top') {
          camera.position.set(cx, model.boundsMm.maxZ / 1000 + span * 1.6, cy + span * 0.0001);
        } else {
          camera.position.set(cx + span * 1.24, model.boundsMm.maxZ / 2000 + span * 0.62, cy + span * 1.24);
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };

    scene.add(new THREE.HemisphereLight(0xf6f8ff, 0xc5bfb5, isDarkBg ? 1.35 : 1.10));
    const sun = new THREE.DirectionalLight(0xfff7e9, 1.52);
    sun.position.set(cx + span * 1.4, span * 2.2, cy + span * 0.9);
    sun.target.position.set(cx, 0, cy);
    scene.add(sun, sun.target);
    const fill = new THREE.DirectionalLight(0xcbd5e1, 0.45);
    fill.position.set(cx - span, span * 0.8, cy - span);
    fill.target.position.set(cx, 0, cy);
    scene.add(fill, fill.target);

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
    disposables.push(gridHelper.geometry, gridHelper.material);
    const materialView = viewMode === 'concrete' && !columnFailureSim && !part2Overlay?.seismic;
    const scan = materialView ? new THREE.TextureLoader().load('/materials/cast-concrete.webp') : null;
    if (scan) {
      scan.colorSpace = THREE.SRGBColorSpace;
      scan.wrapS = scan.wrapT = THREE.RepeatWrapping;
      scan.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      disposables.push(scan);
    }
    const tintBars: Array<(enabled: boolean) => void> = [];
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
    const seismicState = new Map((part2Overlay?.seismic?.members ?? []).map(m => [m.id, m]));
    const seismicActive = Boolean(part2Overlay?.seismic);
    let verifiedWallMeshes = 0, redVerifiedWallMeshes = 0;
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
      const geo = el.footprintMm?.length
        ? extrudeFootprint(el.footprintMm, cx + mx, cy + my, dz)
        : isCylindrical
        ? new THREE.CylinderGeometry(Math.max(dx, dy) / 2, Math.max(dx, dy) / 2, dz, 16)
        : new THREE.BoxGeometry(dx, dz, dy);
      disposables.push(geo);

      const isSlab = el.memberType === 'SLAB';
      const isXray = viewMode === 'xray-rebar';
      const isSelected = selectedMemberId === el.id;
      const isRemovedCol = removedId === el.id;
      const effDc = simDcMap[el.id] ?? el.dcRatio;
      const isExposedSteel = el.columnShapeProfile === 'CFST';

      const simMember = seismicState.get(el.id);
      let color =
        seismicActive && simMember
          ? simMember.state === 'FAILED' ? 0xdc2626 : simMember.state === 'HINGE_FORMING' ? 0xf59e0b : concreteBaseColor(el.memberType)
          : viewMode === 'utilization' || Boolean(columnFailureSim)
          ? utilizationColorHex(effDc)
          : isExposedSteel
            ? finishes.CFST.color
            : concreteBaseColor(el.memberType);

      let opacity = isXray ? (isIsolatedView ? (isSelected ? 0.09 : 0.025) : (isSlab ? 0.035 : 0.065)) : 1;
      let transparent = isXray;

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

      const surface = !isExposedSteel && !transparent ? scan : null;
      if (surface) setConcreteUVs(geo, mx, mz, my);
      const mat = new THREE.MeshStandardMaterial({
        color,
        map: surface,
        bumpMap: surface,
        bumpScale: isSlab ? 0.0015 : 0.004,
        transparent,
        opacity,
        depthWrite: !transparent,
        roughness: isExposedSteel ? 0.5 : isSlab ? 0.78 : 0.94,
        metalness: isExposedSteel ? 0.48 : 0,
        emissive: isSelected ? new THREE.Color(0xb45309) : isRemovedCol ? new THREE.Color(0x991b1b) : new THREE.Color(0x000000),
        emissiveIntensity: isSelected ? 0.45 : isRemovedCol ? 0.55 : 0,
        side: isSlab ? THREE.DoubleSide : THREE.FrontSide,
      });
      disposables.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(mx, mz, my);
      if (!el.footprintMm?.length && el.orientationDeg) {
        mesh.rotation.y = -(el.orientationDeg * Math.PI) / 180;
      }
      mesh.userData = { element: el };
      if (el.memberType === 'SHEAR_WALL' && effDc <= 1 && (!seismicActive || simMember?.state === 'ELASTIC')) {
        verifiedWallMeshes++;
        const rgb = new THREE.Color();
        rgb.copy(mesh.material.color).convertLinearToSRGB();
        if (rgb.r > 0.5 && rgb.r > 2 * rgb.g && rgb.r > 2 * rgb.b) redVerifiedWallMeshes++;
      }
      const grp = getStoryGroup(el.storyIndex);
      grp.add(mesh);
      if (!isIsolatedView || isSelected) selectableMeshes.push(mesh);

      if (el.memberType === 'SHEAR_WALL' || !isSlab || isSelected) {
        const edges = new THREE.EdgesGeometry(geo);
        disposables.push(edges);
        const lineMat = new THREE.LineBasicMaterial({
          color: isSelected
            ? 0xfbbf24
            : isRemovedCol
              ? 0xef4444
              : el.memberType === 'SHEAR_WALL'
                ? 0x4b5563
                : isXray
                  ? 0x475569
                  : 0x334155,
          transparent: true,
          opacity: isSelected ? (isIsolatedView ? 0.20 : 0.98) : isIsolatedView ? 0.04 : isXray ? 0.11 : materialView ? 0.16 : 0.45,
        });
        disposables.push(lineMat);
        const wire = new THREE.LineSegments(edges, lineMat);
        wire.position.copy(mesh.position);
        wire.rotation.copy(mesh.rotation);
        grp.add(wire);
      }
    }

    // Batched Rebar Geometry grouped by (storyIndex, role) for per-story seismic + 4D pour sync
    const roleConfigs: Array<{ role: Structural3DRebarElement['role']; color: number; opacity: number }> = [
      { role: 'MAIN', color: 0x38bdf8, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.96 : 0.34 },
      { role: 'CURTAIN', color: 0xff4d4f, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.95 : 0.38 },
      { role: 'STIRRUP', color: 0x10b981, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.88 : 0.26 },
      { role: 'TIE', color: 0x22d3ee, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.88 : 0.26 },
      { role: 'MAT', color: 0xf59e0b, opacity: viewMode === 'xray-rebar' || pourTimeline?.phase === 'REBAR' ? 0.95 : 0.42 },
    ];

    const storyIndices = new Set<number>(isDarkBg && !part2Overlay?.rebarCage
      ? filteredRebar.map(r => r.storyIndex)
      : pourTimeline?.phase === 'REBAR' ? [pourTimeline.activeFloorIndex] : []);
    for (const sIdx of storyIndices) {
      const grp = getStoryGroup(sIdx);
      for (const cfg of roleConfigs) {
        const verts: number[] = [];
        for (const bar of filteredRebar) {
          if (bar.storyIndex !== sIdx || bar.role !== cfg.role) continue;
          if (bar.parentId === removedId) continue;
          if (isIsolatedView && selectedMemberId && bar.parentId !== selectedMemberId) continue;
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
          tintBars.push(enabled => lineMat.color.setHex(enabled ? cfg.color : finishes.REBAR.color));
          disposables.push(lineGeo, lineMat);
          grp.add(new THREE.LineSegments(lineGeo, lineMat));
        }
      }
    }

    // ── Part 2: Single-Datum Level PCC + 3-Tier IS 456 Stepped Footings Rotated 1:1 With Columns + Clean Plinth Tie Beams ──
    const toV = (xMm: number, yMm: number, zMm: number) => new THREE.Vector3(xMm / 1000 - cx, zMm / 1000, yMm / 1000 - cy);
    let foundationMeshCount = 0;
    const fdn = part2Overlay?.foundations;
    if (fdn) {
      const baseZ = frameBaseZM * 1000 + (fdn.anchorElevationMm ?? 0);
      const uniformPccTopZ = baseZ + (fdn.uniformPccTopElevationMm ?? -1500);
      const uniformPccBotZ = baseZ + (fdn.uniformPccBottomElevationMm ?? (fdn.uniformPccTopElevationMm ?? -1500) - 125);
      const grp = getStoryGroup(-1);
      const pccMat = new THREE.MeshStandardMaterial({ color: 0xa8a69f, map: scan, roughness: 0.98, transparent: isDarkBg, opacity: isDarkBg ? 0.09 : 0.96, depthWrite: !isDarkBg });
      const earth = new THREE.MeshStandardMaterial({ color: finishes.FOOTING.color, map: scan, roughness: 0.94, transparent: isDarkBg, opacity: isDarkBg ? (isIsolatedView ? 0.05 : 0.12) : 1, depthWrite: !isDarkBg });
      const pedestalMat = new THREE.MeshStandardMaterial({ color: finishes.FOOTING.color, map: scan, roughness: 0.90, transparent: isDarkBg, opacity: isDarkBg ? (isIsolatedView ? 0.06 : 0.14) : 1, depthWrite: !isDarkBg });
      const neckMat = new THREE.MeshStandardMaterial({ color: finishes.COLUMN.color, map: scan, roughness: 0.92, transparent: isDarkBg, opacity: isDarkBg ? 0.12 : 1, depthWrite: !isDarkBg });
      const plinthMat = new THREE.MeshStandardMaterial({ color: finishes.BEAM.color, map: scan, roughness: 0.92, transparent: isDarkBg, opacity: isDarkBg ? 0.12 : 1, depthWrite: !isDarkBg });
      const failMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.7 });
      const stepEdgeMat = new THREE.LineBasicMaterial({ color: isDarkBg ? 0x475569 : 0x334155, transparent: true, opacity: isDarkBg ? 0.18 : 0.55 });
      disposables.push(pccMat, earth, pedestalMat, neckMat, plinthMat, failMat, stepEdgeMat);

      const addSteppedTier = (
        xMm: number,
        yMm: number,
        wLocalMm: number,
        lLocalMm: number,
        zBotMm: number,
        zTopMm: number,
        rotDeg: number,
        mat: THREE.Material,
        tag: string,
        status: string,
        selectable = true,
        footprint?: [number, number][][][],
      ) => {
        const hMm = Math.max(40, zTopMm - zBotMm);
        const geo = footprint?.length
          ? extrudeFootprint(footprint, xMm / 1000, yMm / 1000, hMm / 1000)
          : new THREE.BoxGeometry(wLocalMm / 1000, hMm / 1000, lLocalMm / 1000);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.copy(toV(xMm, yMm, (zBotMm + zTopMm) / 2));
        if (!footprint?.length && rotDeg) {
          mesh.rotation.y = -(rotDeg * Math.PI) / 180;
        }
        if (scan) setConcreteUVs(geo, mesh.position.x, mesh.position.y, mesh.position.z);
        if (selectable) {
          mesh.userData = {
            element: {
              id: tag,
              memberType: 'FOOTING',
              storyIndex: -1,
              storyName: 'FOUNDATION',
              minMm: [xMm - wLocalMm / 2, yMm - lLocalMm / 2, zBotMm],
              maxMm: [xMm + wLocalMm / 2, yMm + lLocalMm / 2, zTopMm],
              status,
              summary: tag,
            },
          };
          selectableMeshes.push(mesh);
        }
        grp.add(mesh);
        const edges = new THREE.EdgesGeometry(geo);
        disposables.push(edges);
        const wire = new THREE.LineSegments(edges, stepEdgeMat);
        wire.position.copy(mesh.position);
        wire.rotation.copy(mesh.rotation);
        grp.add(wire);
        foundationMeshCount++;
      };

      if (fdn.raft) {
        const r = fdn.raft;
        const rBotZ = baseZ + (r.bottomElevationMm ?? fdn.uniformPccTopElevationMm ?? -1500);
        const pccBotZ = baseZ + (r.pccBottomElevationMm ?? rBotZ - 125);
        const rW = r.maxX - r.minX;
        const rL = r.maxY - r.minY;
        const rCx = (r.minX + r.maxX) / 2;
        const rCy = (r.minY + r.maxY) / 2;
        // Uniform PCC bed under mat/raft
        addSteppedTier(rCx, rCy, rW + 200, rL + 200, pccBotZ, rBotZ, 0, pccMat, `${r.tag}_PCC`, 'PASS', false);
        addSteppedTier(
          rCx,
          rCy,
          rW,
          rL,
          rBotZ,
          rBotZ + r.thicknessMm,
          0,
          earth,
          r.tag,
          fdn.items.some(i => i.status === 'FAIL') ? 'FAIL' : fdn.items.length && fdn.items.every(i => i.status === 'PASS') ? 'PASS' : 'NOT_VERIFIED',
          true,
          r.footprintMm,
        );
      }

      const failingFootings = new Set((part2Overlay?.seismic?.members ?? []).filter(m => m.kind === 'FOOTING' && m.state === 'FAILED').map(m => m.id));
      for (const it of fdn.items) {
        const oriDeg = it.orientationDeg ?? 0;
        const itFail = failingFootings.has(it.tag) || it.status === 'FAIL';
        const matBase = itFail ? failMat : earth;
        if (it.kind === 'RAFT_ZONE') {
          // Column neck connecting plinth (baseZ) down to raft top
          const rTopZ = baseZ + (fdn.raft?.bottomElevationMm ?? fdn.uniformPccTopElevationMm ?? -1500) + (fdn.raft?.thicknessMm ?? it.depthMm);
          if (baseZ - rTopZ > 60 && it.columnWidthMm && it.columnDepthMm) {
            addSteppedTier(it.centreMm[0], it.centreMm[1], it.columnWidthMm, it.columnDepthMm, rTopZ, baseZ, oriDeg, neckMat, `${it.tag}_NECK`, it.status ?? 'PASS', false);
          }
          continue;
        }

        const pccBotZ = baseZ + (it.pccBottomElevationMm ?? uniformPccBotZ - baseZ);
        const pccTopZ = baseZ + (it.pccTopElevationMm ?? uniformPccTopZ - baseZ);
        const baseBotZ = baseZ + (it.baseBottomElevationMm ?? pccTopZ - baseZ);
        const baseD = it.baseDepthMm ?? it.depthMm;
        const baseTopZ = baseZ + (it.baseTopElevationMm ?? (baseBotZ - baseZ + baseD));
        const pedD = it.pedestalDepthMm ?? 0;
        const pedTopZ = baseZ + (it.pedestalTopElevationMm ?? (baseTopZ - baseZ + pedD));

        // Tier 1: Uniform Level PCC 1:2:4 Bed
        addSteppedTier(it.centreMm[0], it.centreMm[1], it.widthMm + 200, it.lengthMm + 200, pccBotZ, pccTopZ, oriDeg, pccMat, `${it.tag}_PCC`, 'PASS', false);
        // Tier 2: Lower RCC Base Flange (bottom strictly anchored on uniformPccTopElevationMm)
        addSteppedTier(it.centreMm[0], it.centreMm[1], it.widthMm, it.lengthMm, baseBotZ, baseTopZ, oriDeg, matBase, it.tag, it.status ?? 'NOT_VERIFIED', true);
        // Tier 3: Concentric Upper Stepped Pedestal
        if (pedD >= 50 && it.pedestalWidthMm && it.pedestalLengthMm) {
          addSteppedTier(it.centreMm[0], it.centreMm[1], it.pedestalWidthMm, it.pedestalLengthMm, baseTopZ, pedTopZ, oriDeg, itFail ? failMat : pedestalMat, `${it.tag}_PED`, it.status ?? 'PASS', false);
        }
        // Tier 4: Column Neck up to plinth datum (baseZ = 0)
        if (baseZ - pedTopZ > 40 && it.columnWidthMm && it.columnDepthMm) {
          addSteppedTier(it.centreMm[0], it.centreMm[1], it.columnWidthMm, it.columnDepthMm, pedTopZ, baseZ, oriDeg, neckMat, `${it.tag}_NECK`, 'PASS', false);
        }
      }

      // Uniform Plinth / Tie Beams at Plinth Level (strictly clear above all stepped footings)
      for (const tb of fdn.tieBeams) {
        const len = Math.hypot(tb.endMm[0] - tb.startMm[0], tb.endMm[1] - tb.startMm[1]);
        if (len < 1) continue;
        const tbTopZ = baseZ + (tb.topElevationMm ?? 0);
        const geo = new THREE.BoxGeometry(len / 1000, tb.depthMm / 1000, tb.widthMm / 1000);
        disposables.push(geo);
        const mesh = new THREE.Mesh(geo, plinthMat);
        mesh.position.copy(toV((tb.startMm[0] + tb.endMm[0]) / 2, (tb.startMm[1] + tb.endMm[1]) / 2, tbTopZ - tb.depthMm / 2));
        mesh.rotation.y = -Math.atan2(tb.endMm[1] - tb.startMm[1], tb.endMm[0] - tb.startMm[0]);
        if (scan) setConcreteUVs(geo, mesh.position.x, mesh.position.y, mesh.position.z);
        grp.add(mesh);
        const edges = new THREE.EdgesGeometry(geo);
        disposables.push(edges);
        const wire = new THREE.LineSegments(edges, stepEdgeMat);
        wire.position.copy(mesh.position);
        wire.rotation.copy(mesh.rotation);
        grp.add(wire);
        foundationMeshCount++;
      }

      if (fdn.piles.length) {
        // Visible bored-pile cylinders below the uniform PCC + pile caps
        const pileGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
        disposables.push(pileGeo);
        const piles = new THREE.InstancedMesh(pileGeo, earth, fdn.piles.length);
        const m = new THREE.Matrix4();
        fdn.piles.forEach((p, i) => {
          m.compose(toV(p.xMm, p.yMm, uniformPccBotZ - p.lengthMm / 2), new THREE.Quaternion(), new THREE.Vector3(p.diameterMm / 1000, p.lengthMm / 1000, p.diameterMm / 1000));
          piles.setMatrixAt(i, m);
        });
        grp.add(piles);
        foundationMeshCount += 1;
      }
    }

    // ── Part 2: X-ray rebar cage as InstancedMesh per bar family (one draw call each) ──
    let instancedBars = 0;
    const cage = viewMode === 'xray-rebar' ? part2Overlay?.rebarCage : null;
    if (cage) {
      const grp = getStoryGroup(cage.storyIndex);
      const barGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
      const steel = createRibbedSteel();
      disposables.push(barGeo, steel.material, steel.bump);
      const up = new THREE.Vector3(0, 1, 0);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), dir = new THREE.Vector3(), mid = new THREE.Vector3(), sc = new THREE.Vector3();
      const padMm = 650;
      const inSelectedZone = (xMm: number, yMm: number, zMm: number) => {
        if (!selectedElObj) return true;
        return (
          xMm >= selectedElObj.minMm[0] - padMm && xMm <= selectedElObj.maxMm[0] + padMm &&
          yMm >= selectedElObj.minMm[1] - padMm && yMm <= selectedElObj.maxMm[1] + padMm &&
          zMm >= selectedElObj.minMm[2] - padMm && zMm <= selectedElObj.maxMm[2] + padMm
        );
      };
      for (const [kind, flat] of Object.entries(cage.groups)) {
        const totalN = Math.floor(flat.length / cage.stride);
        if (!totalN) continue;
        const kindMemberIds = cage.memberIds?.[kind];
        const indices: number[] = [];
        for (let i = 0; i < totalN; i++) {
          if (isIsolatedView && selectedMemberId) {
            const mId = kindMemberIds?.[i];
            if (mId && (mId === selectedMemberId || mId === `CB_${selectedMemberId}`)) {
              indices.push(i);
              continue;
            }
            const o = i * cage.stride;
            const xA = flat[o]!, yA = flat[o + 1]!, zA = flat[o + 2]!;
            const xB = flat[o + 3]!, yB = flat[o + 4]!, zB = flat[o + 5]!;
            const mxSeg = (xA + xB) / 2;
            const mySeg = (yA + yB) / 2;
            const mzSeg = (zA + zB) / 2;
            const isJointHookKind =
              kind === 'beam_top' ||
              kind === 'beam_bottom' ||
              kind === 'beam_extra_top' ||
              kind === 'column_tie' ||
              kind === 'dowel';
            if ((!mId || isJointHookKind) && (inSelectedZone(mxSeg, mySeg, mzSeg) || inSelectedZone(xA, yA, zA) || inSelectedZone(xB, yB, zB))) {
              indices.push(i);
            }
          } else {
            indices.push(i);
          }
        }
        if (!indices.length) continue;
        const familyColor = REBAR_KIND_COLORS[kind] ?? 0x38bdf8;
        const mat = new THREE.MeshStandardMaterial({
          color: familyColor,
          emissive: new THREE.Color(familyColor),
          emissiveIntensity: isIsolatedView ? 0.42 : 0.30,
          metalness: 0.35,
          roughness: 0.36,
        });
        disposables.push(mat);
        const inst = new THREE.InstancedMesh<THREE.CylinderGeometry, THREE.Material>(barGeo, mat, indices.length);
        disposables.push(inst);
        tintBars.push(enabled => { inst.material = enabled ? mat : steel.material; });
        indices.forEach((segIdx, outIdx) => {
          const o = segIdx * cage.stride;
          const a = toV(flat[o]!, flat[o + 1]!, flat[o + 2]!), b = toV(flat[o + 3]!, flat[o + 4]!, flat[o + 5]!);
          dir.subVectors(b, a);
          const len = Math.max(1e-4, dir.length());
          mid.addVectors(a, b).multiplyScalar(0.5);
          q.setFromUnitVectors(up, dir.normalize());
          const rad = flat[o + 6]! / 2000;
          sc.set(rad, len, rad);
          m.compose(mid, q, sc);
          inst.setMatrixAt(outIdx, m);
        });
        inst.userData = { rebarKind: kind };
        grp.add(inst);
        instancedBars += indices.length;
      }
    }

    applyBarColors.current = enabled => tintBars.forEach(tint => tint(isDarkBg && enabled));
    applyBarColors.current(barFamilyPreference.current);

    // ── Part 2: seismic hinge rings (amber) and fracture markers (crimson) ──
    let hingeRings = 0, fractureMarkers = 0;
    if (seismicActive) {
      const ringGeo = new THREE.TorusGeometry(0.32, 0.06, 8, 20);
      const markGeo = new THREE.OctahedronGeometry(0.34);
      const amber = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      const crimson = new THREE.MeshBasicMaterial({ color: 0xdc2626 });
      disposables.push(ringGeo, markGeo, amber, crimson);
      for (const el of filteredConcrete) {
        const st = seismicState.get(el.id);
        if (!st || st.state === 'ELASTIC') continue;
        const grp = getStoryGroup(el.storyIndex);
        const isBeam = el.memberType === 'BEAM';
        const ends: [number, number, number][] = isBeam
          ? [[el.minMm[0], el.minMm[1], el.maxMm[2]], [el.maxMm[0], el.maxMm[1], el.maxMm[2]]]
          : [[(el.minMm[0] + el.maxMm[0]) / 2, (el.minMm[1] + el.maxMm[1]) / 2, el.maxMm[2]]];
        for (const p of ends) {
          const mesh = new THREE.Mesh(st.state === 'FAILED' ? markGeo : ringGeo, st.state === 'FAILED' ? crimson : amber);
          mesh.position.copy(toV(p[0], p[1], p[2]));
          if (st.state !== 'FAILED') mesh.rotation.x = Math.PI / 2;
          grp.add(mesh);
          if (st.state === 'FAILED') fractureMarkers++;
          else hingeRings++;
        }
      }
    }
    const metricsWin = window as unknown as { __PART2_STRUCTURAL_METRICS__?: Record<string, unknown> };
    metricsWin.__PART2_STRUCTURAL_METRICS__ = {
      ...(metricsWin.__PART2_STRUCTURAL_METRICS__ ?? {}),
      foundationType: fdn?.type ?? null,
      foundationMeshCount,
      verifiedWallMeshes, redVerifiedWallMeshes,
      pileCount: fdn?.piles.length ?? 0,
      instancedBars,
      rebarKinds: cage ? Object.keys(cage.groups) : [],
      hingeRings,
      fractureMarkers,
      seismicActive,
      viewMode,
    };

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
    let fpsFrames = 0, fpsStart = startTs;
    const seismicStoreys = new Map((part2Overlay?.seismic?.storeys ?? []).map(st => [st.storyIndex, st.displacementMm]));
    const seismicDir = part2Overlay?.seismic?.direction ?? 'EQX';
    const seismicExag = part2Overlay?.seismic?.exaggeration ?? 60;
    const animate = (ts: number) => {
      rafId = window.requestAnimationFrame(animate);
      fpsFrames++;
      if (ts - fpsStart >= 1000) {
        const pm = (window as unknown as { __PART2_STRUCTURAL_METRICS__?: Record<string, unknown> }).__PART2_STRUCTURAL_METRICS__;
        if (pm) pm.measuredFps = Math.round((fpsFrames * 1000) / (ts - fpsStart));
        fpsFrames = 0;
        fpsStart = ts;
      }
      const sim = simRef.current;
      const activeMode = sim.deformationMode;

      if (seismicActive) {
        // Static deformed shape: each storey offset by its simulated displacement
        // (inter-storey shear makes the columns read in double curvature).
        const ux = seismicDir === 'EQY' ? 0 : 1, uy = seismicDir === 'EQX' ? 0 : seismicDir === 'EQY' ? 1 : 0.3;
        for (const [sIdx, grp] of storyGroups.entries()) {
          const d = ((seismicStoreys.get(sIdx) ?? 0) * seismicExag) / 1000;
          grp.position.set(cx + d * ux, 0, cy + d * uy);
          grp.rotation.set(0, 0, 0);
        }
        controls.update();
        renderer.render(scene, camera);
        return;
      }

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
      aimCamera.current = null;
      applyBarColors.current = null;
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [filteredConcrete, filteredRebar, model.boundsMm, viewMode, selectedMemberId, effectiveIsolate, pourTimeline, columnFailureSim, part2Overlay]);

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
      data-isolated={String(effectiveIsolate)}
      className="relative h-full w-full overflow-hidden bg-[#0B1220]"
    >
      {webglError ? (
        <div className="flex h-full items-center justify-center p-6 text-center text-xs text-slate-300">
          {webglError} ({filteredConcrete.length} concrete elements, {filteredRebar.length} rebar cages ready)
        </div>
      ) : (
        <div ref={mountRef} className="h-full w-full" />
      )}

      {!hideOverlayHud && !webglError && <div className="absolute right-3 bottom-20 z-20 flex gap-1 rounded bg-slate-900/90 p-1 text-xs text-slate-100" aria-label="Camera view">
        <button type="button" data-testid="structural-view-top" className="rounded px-2 py-1 hover:bg-slate-700" onClick={() => aimCamera.current?.('top')}>Top-down</button>
        <button type="button" data-testid="structural-view-iso" className="rounded px-2 py-1 hover:bg-slate-700" onClick={() => aimCamera.current?.('iso')}>Isometric</button>
        <button type="button" data-testid="structural-view-footings" className="rounded px-2 py-1 hover:bg-slate-700" onClick={() => aimCamera.current?.('footings')}>Footings</button>
      </div>}
      {!hideOverlayHud && <div className="absolute bottom-20 left-3 z-20 max-w-[calc(100%-10rem)] rounded-md border border-slate-600 bg-slate-950/95 text-[11px] leading-4 text-slate-100 shadow-lg">
        {part2Overlay?.seismic ? (
          <p className="px-3 py-2">Seismic state · Grey elastic · Amber hinge forming · Red failed</p>
        ) : viewMode === 'utilization' || columnFailureSim ? (
          <details className="px-3 py-2">
            <summary className="cursor-pointer font-semibold">Demand / capacity</summary>
            <ul className="mt-1.5 space-y-1">
              {[[0x10b981, 'Below 0.85'], [0xf59e0b, '0.85 through 1.00'], [0xdc2626, 'Above 1.00 · exceeds capacity']].map(([color, label]) => (
                <li key={String(label)} className="flex items-center gap-2"><i className="h-2 w-2 rounded-full" style={{ backgroundColor: colorHex(Number(color)) }} />{label}</li>
              ))}
              <li className="text-slate-300">Foundations show check status separately.</li>
            </ul>
          </details>
        ) : viewMode === 'xray-rebar' ? (
          <div className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <strong>Reinforcement</strong><span>{steelGrade}</span>
              <div role="group" aria-label="Reinforcement finish" className="inline-flex overflow-hidden rounded border border-slate-500 text-xs">
                <button type="button" data-testid="structural-bar-steel" aria-pressed={!showBarFamilies}
                  className="px-2 py-1 hover:bg-slate-700 aria-pressed:bg-sky-800 aria-pressed:text-white" onClick={() => setShowBarFamilies(false)}>Mill steel</button>
                <button type="button" data-testid="structural-bar-colors" aria-pressed={showBarFamilies}
                  className="border-l border-slate-500 px-2 py-1 hover:bg-slate-700 aria-pressed:bg-sky-800 aria-pressed:text-white" onClick={() => setShowBarFamilies(true)}>Bar families</button>
              </div>
              {selectedMemberId && (
                <button type="button" data-testid="structural-isolate-cage" aria-pressed={effectiveIsolate}
                  className={`rounded border px-2 py-0.5 font-semibold transition ${
                    effectiveIsolate
                      ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                      : 'border-slate-500 text-slate-200 hover:bg-slate-700'
                  }`}
                  onClick={handleToggleIsolate}>
                  {effectiveIsolate ? 'Show Full Frame' : 'Isolate Cage'}
                </button>
              )}
            </div>
            {showBarFamilies ? (
              <details className="mt-1">
                <summary className="cursor-pointer font-medium text-slate-200">Bar family legend</summary>
                <ul className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
                  {[
                    ['Top Main / Curtains', 0xff4d4f],
                    ['Bottom / Col Long', 0x38bdf8],
                    ['0.30L Extra / Cant / Dowel', 0xf59e0b],
                    ['Shear Stirrups / Ties', 0x10b981],
                    ['Spiral / Slab Cranks', 0x22d3ee],
                    ['PT Tendons (IS 1343)', 0xc084fc],
                  ].map(([label, color]) => (
                    <li key={String(label)} className="flex items-center gap-1.5 whitespace-nowrap"><i className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: colorHex(Number(color)) }} />{label}</li>
                  ))}
                </ul>
              </details>
            ) : <div className="mt-1 flex items-center gap-2 text-slate-200">
              <i className="h-3 w-3 rounded-sm border border-white/25" style={{ backgroundColor: colorHex(finishes.REBAR.color) }} />
              {finishes.REBAR.finish} <code>{colorHex(finishes.REBAR.color)}</code>
            </div>}
          </div>
        ) : (
          <details data-testid="structural-material-key" className="px-3 py-2 text-xs">
            <summary className="cursor-pointer font-semibold">Material finishes <span className="ml-2 font-normal text-slate-300">{[concreteGrade, steelGrade].filter(Boolean).join(' · ')}</span></summary>
            <dl className="mt-2 space-y-1.5 border-t border-slate-700 pt-2">
              {Object.entries(finishes).filter(([key]) => key !== 'CFST' || filteredConcrete.some(e => e.columnShapeProfile === 'CFST')).map(([key, f]) => (
                <div key={key} className="flex items-center gap-2"><i className="h-3 w-3 rounded-sm border border-white/25" style={{ backgroundColor: colorHex(f.color) }} /><dt className="w-16">{f.label}</dt>
                  <dd className="flex flex-1 justify-between gap-3 text-slate-300"><span>{f.finish}</span><code>{colorHex(f.color)}</code></dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>}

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
                !Number.isFinite(hoverEffDc) ? 'bg-slate-600 text-white' : hoverEffDc > 1.0 ? 'bg-red-600 text-white' : hoverEffDc >= 0.85 ? 'bg-amber-500 text-slate-950' : 'bg-emerald-500 text-slate-950'
              }`}
            >
              {Number.isFinite(hoverEffDc) ? `D/C ${hoverEffDc.toFixed(2)}` : hoverInfo.element.status}
            </span>
          </div>
          <p className="mt-1 text-slate-200">
            {hoverInfo.element.columnShapeProfile === 'CFST' ? finishes.CFST.finish : [concreteGrade, finishes[hoverInfo.element.memberType].finish].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-1 font-mono text-[10px] text-slate-200 truncate">
            {hoverMeta?.bars ?? hoverInfo.element.summary}
          </p>
          <div className="mt-1 flex items-center justify-between text-[9.5px] text-slate-400">
            <span>{hoverInfo.element.storyName}</span>
            <span className={hoverMeta?.pourStatus === 'CONGESTED' ? 'text-amber-300 font-semibold' : 'text-emerald-300'}>
              {hoverMeta?.pourStatus ? `Pour: ${hoverMeta.pourStatus}` : hoverInfo.element.status}
            </span>
          </div>
          <p className="mt-1 text-[9px] text-sky-300">Click to inspect cross-section & know-how →</p>
        </div>
      )}
    </div>
  );
});
