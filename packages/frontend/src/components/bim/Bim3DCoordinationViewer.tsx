import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import CameraControls from 'camera-controls';
import {
  acceleratedRaycast,
  computeBatchedBoundsTree,
  computeBoundsTree,
  disposeBatchedBoundsTree,
  disposeBoundsTree,
} from 'three-mesh-bvh';
import type {
  BimApiResponse,
  BimClashItem,
  BimDiscipline,
  BimElementMeta,
  BimEquipmentNode3D,
  BimLayerVisibility,
  BimPoint3D,
  BimSectionAxis,
  BimSegment3D,
  BimViewerTelemetry,
  BwicSleeveItemUi,
  ImportedIfcModel,
} from './bim-types';

// Install Three extensions idempotently for camera-controls & three-mesh-bvh
let threeExtensionsInstalled = false;
function ensureThreeExtensions(): void {
  if (threeExtensionsInstalled) return;
  CameraControls.install({ THREE });
  const bufProto = THREE.BufferGeometry.prototype as unknown as {
    computeBoundsTree?: typeof computeBoundsTree;
    disposeBoundsTree?: typeof disposeBoundsTree;
  };
  if (!bufProto.computeBoundsTree) {
    bufProto.computeBoundsTree = computeBoundsTree;
    bufProto.disposeBoundsTree = disposeBoundsTree;
  }
  const batchProto = THREE.BatchedMesh.prototype as unknown as {
    computeBoundsTree?: typeof computeBatchedBoundsTree;
    disposeBoundsTree?: typeof disposeBatchedBoundsTree;
  };
  if (!batchProto.computeBoundsTree) {
    batchProto.computeBoundsTree = computeBatchedBoundsTree;
    batchProto.disposeBoundsTree = disposeBatchedBoundsTree;
  }
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
  threeExtensionsInstalled = true;
}

export type ArchShellMode = 'ghost' | 'solid' | 'hidden';

export interface Bim3DCoordinationViewerProps {
  model: BimApiResponse | null;
  importedModel?: ImportedIfcModel | null;
  visibleDisciplines?: Record<BimDiscipline, boolean>;
  layerVisibility?: BimLayerVisibility;
  archMode: ArchShellMode;
  activeStoryIndex: number | null;
  sectionRatio: number; // 10..100 (% height/width/depth)
  sectionAxis?: BimSectionAxis;
  focusPoint: BimPoint3D | null;
  selectedId: string | null;
  suppressTooltip?: boolean;
  onSelectElement: (el: BimElementMeta | null) => void;
  onSelectClash: (clash: BimClashItem | null) => void;
  onViewerStats?: (stats: BimViewerTelemetry) => void;
}

/**
 * IS 2379:1990 Colour Coding for Pipelines & Services:
 * - Water (Potable CWS/HWS): #009e60 (Sea Green)
 * - Fire Protection / Sprinklers: #dc2626 (Fire Red)
 * - Air / HVAC Ducts: #38bdf8 (Sky Blue)
 * - Drainage / SWR Soil & Waste: #1e293b (Dark Charcoal / Black)
 * - HV Electrical Busbar / Power (Band II): #f59e0b (Amber)
 * - ELV / Data Conduit (Band I): #6366f1 (Indigo)
 */
export const IS_2379_COLORS = {
  WATER_POTABLE: 0x009e60,
  FIRE_RED: 0xdc2626,
  AIR_HVAC: 0x38bdf8,
  DRAINAGE_SWR: 0x1e293b,
  ELEC_HV_AMBER: 0xf59e0b,
  ELEC_ELV_INDIGO: 0x6366f1,
  ARCH_GHOST: 0xe2ddd5,
  ARCH_SOLID: 0xd6d0c6,
  STRUCT_CONCRETE: 0x94a3b8,
  STRUCT_SLAB: 0xcbd5e1,
  BWIC_APPROVED: 0x10b981,
  BWIC_REROUTE: 0xf43f5e,
  CLEARANCE_ZONE: 0x38bdf8,
  CLASH_HARD: 0xef4444,
  CLASH_SOFT: 0xf97316,
  STENCIL_CAP: 0xcbd5e1,
} as const;

interface PickRecord {
  readonly kind: 'element' | 'clash' | 'sleeve';
  readonly element?: BimElementMeta;
  readonly clash?: BimClashItem;
  readonly label: string;
  readonly subLabel: string;
}

interface HoverTip {
  x: number;
  y: number;
  title: string;
  subtitle: string;
}

function resolveSegmentIs2379Color(seg: BimSegment3D): number {
  if (seg.discipline === 'FIRE') return IS_2379_COLORS.FIRE_RED;
  if (seg.discipline === 'HVAC') return IS_2379_COLORS.AIR_HVAC;
  if (seg.discipline === 'ELECTRICAL') {
    const isElv =
      seg.bandClassification === 'ELV_BAND_I' ||
      /ELV|DATA|CCTV|CONDUIT/i.test(`${seg.kind} ${seg.systemName}`);
    return isElv ? IS_2379_COLORS.ELEC_ELV_INDIGO : IS_2379_COLORS.ELEC_HV_AMBER;
  }
  const sys = `${seg.kind} ${seg.systemName}`.toUpperCase();
  if (seg.isGravityDrainage || sys.includes('SWR') || sys.includes('SOIL') || sys.includes('WASTE') || sys.includes('DRAIN') || sys.includes('RAIN')) {
    return IS_2379_COLORS.DRAINAGE_SWR;
  }
  return IS_2379_COLORS.WATER_POTABLE;
}

function resolveEquipmentIs2379Color(eq: BimEquipmentNode3D): number {
  if (eq.discipline === 'FIRE') return IS_2379_COLORS.FIRE_RED;
  if (eq.discipline === 'HVAC') return 0x0284c7;
  if (eq.discipline === 'ELECTRICAL') {
    return /ELV|IDF|SERVER|CCTV/i.test(`${eq.kind} ${eq.name}`) ? IS_2379_COLORS.ELEC_ELV_INDIGO : IS_2379_COLORS.ELEC_HV_AMBER;
  }
  return IS_2379_COLORS.WATER_POTABLE;
}

function formatReadableElementTitle(name: string, systemName?: string): string {
  const clean = name.replace(/_/g, ' ').trim();
  if (systemName && !clean.toLowerCase().includes(systemName.toLowerCase())) {
    return `${systemName} — ${clean}`;
  }
  return clean;
}

/**
 * Builds a single closed triangle BufferGeometry combining axis-aligned structural boxes
 * centered around `(cx, cz)` so WebGL Stencil clipping paints solid concrete section caps
 * in 3 GPU passes (back increment + front decrement + cap plane).
 */
function buildMergedBoxGeometry(
  boxes: ReadonlyArray<{
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly minZ: number;
    readonly maxZ: number;
  }>,
  cx: number,
  cz: number,
): THREE.BufferGeometry | null {
  if (boxes.length === 0) return null;
  const proto = new THREE.BoxGeometry(1, 1, 1);
  const protoPos = proto.attributes.position as THREE.BufferAttribute;
  const protoNorm = proto.attributes.normal as THREE.BufferAttribute;
  const protoIdx = proto.index!;
  const vPerBox = protoPos.count;
  const iPerBox = protoIdx.count;

  const positions = new Float32Array(boxes.length * vPerBox * 3);
  const normals = new Float32Array(boxes.length * vPerBox * 3);
  const indices = new Uint32Array(boxes.length * iPerBox);

  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b]!;
    const sx = Math.max(0.05, box.maxX - box.minX);
    const sy = Math.max(0.05, box.maxY - box.minY);
    const sz = Math.max(0.05, box.maxZ - box.minZ);
    const tx = (box.minX + box.maxX) * 0.5 - cx;
    const ty = (box.minY + box.maxY) * 0.5;
    const tz = (box.minZ + box.maxZ) * 0.5 - cz;

    const vOff = b * vPerBox;
    for (let v = 0; v < vPerBox; v++) {
      const o = (vOff + v) * 3;
      positions[o] = protoPos.getX(v) * sx + tx;
      positions[o + 1] = protoPos.getY(v) * sy + ty;
      positions[o + 2] = protoPos.getZ(v) * sz + tz;
      normals[o] = protoNorm.getX(v);
      normals[o + 1] = protoNorm.getY(v);
      normals[o + 2] = protoNorm.getZ(v);
    }
    const iOff = b * iPerBox;
    for (let i = 0; i < iPerBox; i++) {
      indices[iOff + i] = protoIdx.getX(i) + vOff;
    }
  }
  proto.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}

function buildElementMetaLookup(model: BimApiResponse): Map<string, BimElementMeta> {
  const map = new Map<string, BimElementMeta>();
  for (const el of model.elements) {
    map.set(el.id, el);
  }
  return map;
}

function synthesizeMetaFromSegment(seg: BimSegment3D): BimElementMeta {
  return {
    id: seg.id,
    globalId: `IFC_${seg.tag}`,
    ifcClass: seg.ifcClass,
    discipline: seg.discipline,
    name: seg.humanLabel || formatReadableElementTitle(seg.tag, seg.systemName),
    storyIndex: seg.storyIndex,
    storyName: seg.storyName,
    minMm: [
      Math.min(seg.startMm[0], seg.endMm[0]),
      Math.min(seg.startMm[1], seg.endMm[1]),
      Math.min(seg.startMm[2], seg.endMm[2]),
    ],
    maxMm: [
      Math.max(seg.startMm[0], seg.endMm[0]),
      Math.max(seg.startMm[1], seg.endMm[1]),
      Math.max(seg.startMm[2], seg.endMm[2]),
    ],
    lengthM: Math.hypot(
      seg.endMm[0] - seg.startMm[0],
      seg.endMm[1] - seg.startMm[1],
      seg.endMm[2] - seg.startMm[2],
    ) / 1000,
    areaM2: 0.25,
    volumeM3: 0.04,
    material: seg.discipline === 'ELECTRICAL' ? 'GI Perforated Ladder / Copper' : 'CPVC / Galvanized Steel',
    psets: {
      Pset_MepService: {
        System: seg.systemName,
        DiameterMm: seg.diameterMm,
        WidthMm: seg.widthMm,
        HeightMm: seg.heightMm,
        Slope: seg.slopeRatio ? `1:${Math.round(1 / seg.slopeRatio)}` : 'Pressurized',
        Band: seg.bandClassification ?? 'Standard',
        Rerouted: Boolean(seg.rerouted),
      },
    },
  };
}

function synthesizeMetaFromEquipment(eq: BimEquipmentNode3D): BimElementMeta {
  return {
    id: eq.id,
    globalId: `IFC_${eq.tag}`,
    ifcClass: eq.ifcClass,
    discipline: eq.discipline,
    name: eq.humanLabel || eq.name,
    storyIndex: eq.storyIndex,
    storyName: eq.storyName,
    minMm: eq.minMm,
    maxMm: eq.maxMm,
    lengthM: (eq.maxMm[0] - eq.minMm[0]) / 1000,
    areaM2: ((eq.maxMm[0] - eq.minMm[0]) * (eq.maxMm[1] - eq.minMm[1])) / 1_000_000,
    volumeM3:
      ((eq.maxMm[0] - eq.minMm[0]) * (eq.maxMm[1] - eq.minMm[1]) * (eq.maxMm[2] - eq.minMm[2])) /
      1_000_000_000,
    material: 'Factory-Built MEP Assembly',
    psets: {
      Pset_EquipmentData: {
        Capacity: eq.capacityLabel,
        Load: eq.loadLabel,
        IfcClass: eq.ifcClass,
      },
    },
  };
}

export const Bim3DCoordinationViewer: React.FC<Bim3DCoordinationViewerProps> = ({
  model,
  importedModel,
  visibleDisciplines,
  layerVisibility,
  archMode,
  activeStoryIndex,
  sectionRatio,
  sectionAxis = 'y',
  focusPoint,
  selectedId,
  suppressTooltip = false,
  onSelectElement,
  onSelectClash,
  onViewerStats,
}) => {
  ensureThreeExtensions();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<CameraControls | null>(null);
  const rootGroupRef = useRef<THREE.Group | null>(null);
  const pickTargetsRef = useRef<THREE.Object3D[]>([]);
  const pickLookupRef = useRef<Map<string, PickRecord[]>>(new Map());
  const centerRef = useRef<{ cx: number; cz: number; maxX: number; minX: number; maxZ: number; minZ: number; maxH: number }>({
    cx: 0,
    cz: 0,
    minX: -12,
    maxX: 12,
    minZ: -12,
    maxZ: 12,
    maxH: 18,
  });
  const clipPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, -1, 0), 100));
  const stencilMaterialsRef = useRef<THREE.Material[]>([]);
  const stencilCapMeshRef = useRef<THREE.Mesh | null>(null);
  const disposableRef = useRef<Array<{ dispose: () => void }>>([]);

  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);

  const onSelectElementRef = useRef(onSelectElement);
  const onSelectClashRef = useRef(onSelectClash);
  const onViewerStatsRef = useRef(onViewerStats);
  const suppressTooltipRef = useRef(suppressTooltip);
  const sectionRatioRef = useRef(sectionRatio);
  const sectionAxisRef = useRef(sectionAxis);
  const framedModelKeyRef = useRef<string | null>(null);
  onSelectElementRef.current = onSelectElement;
  onSelectClashRef.current = onSelectClash;
  onViewerStatsRef.current = onViewerStats;
  suppressTooltipRef.current = suppressTooltip;
  sectionRatioRef.current = sectionRatio;
  sectionAxisRef.current = sectionAxis;

  // Normalize granular layers with backwards-compatible fallback from visibleDisciplines
  const effectiveLayers: BimLayerVisibility = layerVisibility ?? {
    ARCH: visibleDisciplines?.ARCH ?? true,
    STRUCT: visibleDisciplines?.STRUCT ?? true,
    PLUMBING: visibleDisciplines?.PLUMBING ?? true,
    ELECTRICAL_HV: visibleDisciplines?.ELECTRICAL ?? true,
    ELECTRICAL_ELV: visibleDisciplines?.ELECTRICAL ?? true,
    HVAC: visibleDisciplines?.HVAC ?? true,
    FIRE: visibleDisciplines?.FIRE ?? true,
    BWIC_SLEEVES: true,
    CLEARANCE_ZONES: true,
    BCF_ISSUES: true,
  };

  useEffect(() => {
    if (suppressTooltip && hoverTip) {
      setHoverTip(null);
    }
  }, [suppressTooltip, hoverTip]);

  // 1. Initialize WebGLRenderer (with stencil: true), CameraControls, Lighting & Resize loop
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      stencil: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.localClippingEnabled = true;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf4f2ed);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 800);
    camera.position.set(22, 18, 22);
    cameraRef.current = camera;

    const controls = new CameraControls(camera, renderer.domElement);
    controls.dollyToCursor = true;
    controls.dampingFactor = 0.09;
    controls.draggingDampingFactor = 0.14;
    controls.minDistance = 2.5;
    controls.maxDistance = 190;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.setLookAt(22, 18, 22, 0, 5, 0, false);
    controlsRef.current = controls;

    scene.add(new THREE.AmbientLight(0xffffff, 0.84));
    scene.add(new THREE.HemisphereLight(0xf8fafc, 0xcbd5e1, 0.55));
    const keyLight = new THREE.DirectionalLight(0xfffcf5, 0.95);
    keyLight.position.set(28, 44, 24);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xe0f2fe, 0.42);
    rimLight.position.set(-24, 20, -22);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(90, 45, 0xcbd5e1, 0xe2dfd7);
    grid.position.y = -0.02;
    scene.add(grid);

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);
    rootGroupRef.current = rootGroup;

    const raycaster = new THREE.Raycaster();
    raycaster.firstHitOnly = true;
    const ndc = new THREE.Vector2();
    let pointerDownPos: { x: number; y: number } | null = null;

    const resolveHit = (clientX: number, clientY: number): PickRecord | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(pickTargetsRef.current, false);
      if (hits.length === 0) return null;
      const top = hits[0]!;
      const records = pickLookupRef.current.get(top.object.uuid);
      if (!records) return null;
      const hitIdx = (top as unknown as { batchId?: number }).batchId ?? top.instanceId ?? 0;
      return records[hitIdx] ?? null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (suppressTooltipRef.current) return;
      const rec = resolveHit(e.clientX, e.clientY);
      if (!rec) {
        setHoverTip(null);
        renderer.domElement.style.cursor = 'grab';
        return;
      }
      renderer.domElement.style.cursor = 'pointer';
      const rect = renderer.domElement.getBoundingClientRect();
      setHoverTip({
        x: Math.min(rect.width - 230, Math.max(12, e.clientX - rect.left + 12)),
        y: Math.min(rect.height - 64, Math.max(12, e.clientY - rect.top + 12)),
        title: rec.label,
        subtitle: rec.subLabel,
      });
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (!pointerDownPos) return;
      const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      pointerDownPos = null;
      if (moved > 5) return;
      const rec = resolveHit(e.clientX, e.clientY);
      if (!rec) {
        onSelectElementRef.current(null);
        onSelectClashRef.current(null);
        return;
      }
      if (rec.kind === 'clash' && rec.clash) {
        onSelectClashRef.current(rec.clash);
      } else if (rec.element) {
        onSelectElementRef.current(rec.element);
      }
    };

    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const clock = new THREE.Clock();
    let rafId = 0;
    let lastStatsTs = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.1);
      controls.update(delta);
      renderer.render(scene, camera);

      const now = performance.now();
      if (now - lastStatsTs > 600 && onViewerStatsRef.current) {
        lastStatsTs = now;
        const root = rootGroupRef.current;
        let instCount = 0;
        let batchCount = 0;
        if (root) {
          root.traverse(obj => {
            if (obj instanceof THREE.BatchedMesh) batchCount++;
            else if (obj instanceof THREE.InstancedMesh) instCount++;
          });
        }
        onViewerStatsRef.current({
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          instancedMeshes: instCount,
          batchedMeshes: batchCount,
          bvhGeometries: 3,
          sectionActive: sectionRatioRef.current < 100,
          sectionAxis: sectionAxisRef.current,
        });
      }
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      for (const item of disposableRef.current) {
        item.dispose();
      }
      disposableRef.current = [];
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // 2. Build hybrid BatchedMesh + InstancedMesh + BVH + Stencil Clipping Group when data/toggles change
  useEffect(() => {
    const root = rootGroupRef.current;
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!root || !camera || !controls) return;

    while (root.children.length > 0) {
      root.remove(root.children[0]!);
    }
    for (const d of disposableRef.current) {
      d.dispose();
    }
    disposableRef.current = [];
    stencilMaterialsRef.current = [];
    stencilCapMeshRef.current = null;
    pickTargetsRef.current = [];
    pickLookupRef.current.clear();

    if (!model && !importedModel) return;

    const bounds = model ? model.boundsMm : importedModel!.boundsMm;
    const minXm = bounds.minX / 1000;
    const maxXm = bounds.maxX / 1000;
    const minZm = bounds.minY / 1000;
    const maxZm = bounds.maxY / 1000;
    const maxHm = Math.max(3.6, bounds.maxZ / 1000);
    const cx = (minXm + maxXm) * 0.5;
    const cz = (minZm + maxZm) * 0.5;
    centerRef.current = { cx, cz, minX: minXm, maxX: maxXm, minZ: minZm, maxZ: maxZm, maxH: maxHm };

    // Shared BVH-accelerated primitive geometries
    const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    unitBoxGeo.computeBoundsTree();
    const unitCylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
    unitCylGeo.computeBoundsTree();
    const unitSphereGeo = new THREE.SphereGeometry(0.5, 14, 14);
    unitSphereGeo.computeBoundsTree();
    const unitRingGeo = new THREE.TorusGeometry(0.5, 0.14, 10, 20);
    disposableRef.current.push(unitBoxGeo, unitCylGeo, unitSphereGeo, unitRingGeo);

    const activeClip = sectionRatio < 100 ? [clipPlaneRef.current] : [];

    // Helper for BatchedMesh box groups (Arch & Struct solids)
    const buildBatchedBoxGroup = (
      items: ReadonlyArray<{
        minX: number;
        maxX: number;
        minY: number;
        maxY: number;
        minZ: number;
        maxZ: number;
        color: number;
        pick: PickRecord;
      }>,
      material: THREE.Material,
      pickable: boolean,
    ) => {
      if (items.length === 0) return;
      const batched = new THREE.BatchedMesh(items.length, 32, 48, material);
      const geoId = batched.addGeometry(unitBoxGeo);
      const mtx = new THREE.Matrix4();
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const col = new THREE.Color();
      const records: PickRecord[] = [];

      for (const item of items) {
        const instId = batched.addInstance(geoId);
        const sx = Math.max(0.04, item.maxX - item.minX);
        const sy = Math.max(0.04, item.maxY - item.minY);
        const sz = Math.max(0.04, item.maxZ - item.minZ);
        pos.set((item.minX + item.maxX) * 0.5 - cx, (item.minY + item.maxY) * 0.5, (item.minZ + item.maxZ) * 0.5 - cz);
        scale.set(sx, sy, sz);
        mtx.compose(pos, quat, scale);
        batched.setMatrixAt(instId, mtx);
        col.setHex(item.color);
        batched.setColorAt(instId, col);
        records[instId] = item.pick;
      }
      batched.computeBoundingBox();
      batched.computeBoundingSphere();
      root.add(batched);
      disposableRef.current.push(batched);
      if (pickable) {
        pickTargetsRef.current.push(batched);
        pickLookupRef.current.set(batched.uuid, records);
      }
    };

    if (importedModel && !model) {
      const impItems: Array<{
        minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; color: number; pick: PickRecord;
      }> = [];
      for (const el of importedModel.elements) {
        const isStruct = /BEAM|COLUMN|SLAB|FOOTING/.test(el.ifcClass.toUpperCase());
        const isPipe = /PIPE|DUCT|FLOW/.test(el.ifcClass.toUpperCase());
        const color = isPipe ? IS_2379_COLORS.WATER_POTABLE : isStruct ? IS_2379_COLORS.STRUCT_CONCRETE : 0xd6d0c6;
        impItems.push({
          minX: el.minMm[0] / 1000,
          maxX: el.maxMm[0] / 1000,
          minY: el.minMm[2] / 1000,
          maxY: el.maxMm[2] / 1000,
          minZ: el.minMm[1] / 1000,
          maxZ: el.maxMm[1] / 1000,
          color,
          pick: {
            kind: 'element',
            label: el.name,
            subLabel: `${el.ifcClass} · ${el.storeyName}`,
            element: {
              id: el.id,
              globalId: el.id,
              ifcClass: el.ifcClass,
              discipline: isPipe ? 'PLUMBING' : isStruct ? 'STRUCT' : 'ARCH',
              name: el.name,
              storyIndex: 0,
              storyName: el.storeyName,
              minMm: el.minMm,
              maxMm: el.maxMm,
              lengthM: (el.maxMm[0] - el.minMm[0]) / 1000,
              areaM2: 1,
              volumeM3: 0.25,
              material: 'Imported IFC4 STEP',
              psets: el.psets,
            },
          },
        });
      }
      const impMat = new THREE.MeshStandardMaterial({
        roughness: 0.65,
        metalness: 0.1,
        clippingPlanes: activeClip,
        clipShadows: true,
      });
      disposableRef.current.push(impMat);
      stencilMaterialsRef.current.push(impMat);
      buildBatchedBoxGroup(impItems, impMat, true);
    }

    if (model) {
      const metaMap = buildElementMetaLookup(model);

      // A. Architectural Shell (BatchedMesh)
      if (effectiveLayers.ARCH && archMode !== 'hidden') {
        const archBoxes: Array<{
          minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; color: number; pick: PickRecord;
        }> = [];
        for (const el of model.elements) {
          if (el.discipline !== 'ARCH') continue;
          if (activeStoryIndex !== null && el.storyIndex !== activeStoryIndex) continue;
          const isSelected = selectedId === el.id;
          archBoxes.push({
            minX: el.minMm[0] / 1000,
            maxX: el.maxMm[0] / 1000,
            minY: el.minMm[2] / 1000,
            maxY: el.maxMm[2] / 1000,
            minZ: el.minMm[1] / 1000,
            maxZ: el.maxMm[1] / 1000,
            color: isSelected ? 0x0f766e : archMode === 'ghost' ? IS_2379_COLORS.ARCH_GHOST : IS_2379_COLORS.ARCH_SOLID,
            pick: {
              kind: 'element',
              element: el,
              label: formatReadableElementTitle(el.name),
              subLabel: `Architecture · ${el.storyName}`,
            },
          });
        }
        const archMat = new THREE.MeshStandardMaterial({
          roughness: 0.8,
          metalness: 0.04,
          transparent: archMode === 'ghost',
          opacity: archMode === 'ghost' ? 0.18 : 0.9,
          depthWrite: archMode !== 'ghost',
          clippingPlanes: activeClip,
        });
        disposableRef.current.push(archMat);
        stencilMaterialsRef.current.push(archMat);
        buildBatchedBoxGroup(archBoxes, archMat, archMode === 'solid');
      }

      // B. Structural Core (BatchedMesh + Stencil Solid Capping Group)
      if (effectiveLayers.STRUCT) {
        const structBoxes: Array<{
          minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number; color: number; pick: PickRecord;
        }> = [];
        for (const el of model.elements) {
          if (el.discipline !== 'STRUCT') continue;
          if (activeStoryIndex !== null && el.storyIndex !== activeStoryIndex) continue;
          const isSelected = selectedId === el.id;
          const isSlab = el.ifcClass === 'IfcSlab';
          structBoxes.push({
            minX: el.minMm[0] / 1000,
            maxX: el.maxMm[0] / 1000,
            minY: el.minMm[2] / 1000,
            maxY: el.maxMm[2] / 1000,
            minZ: el.minMm[1] / 1000,
            maxZ: el.maxMm[1] / 1000,
            color: isSelected
              ? 0x0f766e
              : isSlab
                ? IS_2379_COLORS.STRUCT_SLAB
                : IS_2379_COLORS.STRUCT_CONCRETE,
            pick: {
              kind: 'element',
              element: el,
              label: formatReadableElementTitle(el.name),
              subLabel: `${el.ifcClass} · ${el.storyName}`,
            },
          });
        }
        const structMat = new THREE.MeshStandardMaterial({
          roughness: 0.72,
          metalness: 0.12,
          transparent: true,
          opacity: archMode === 'ghost' ? 0.44 : 0.88,
          depthWrite: true,
          side: THREE.DoubleSide,
          clippingPlanes: activeClip,
          clipShadows: true,
        });
        disposableRef.current.push(structMat);
        stencilMaterialsRef.current.push(structMat);
        buildBatchedBoxGroup(structBoxes, structMat, true);

        // Stencil Capping Group for Structural Concrete Cut Planes (columns & beams solid-capped!)
        const closedStructBoxes = structBoxes.filter(b => b.maxY - b.minY > 0.08);
        const mergedStructGeo = buildMergedBoxGeometry(closedStructBoxes, cx, cz);
        if (mergedStructGeo) {
          disposableRef.current.push(mergedStructGeo);
          const backStencilMat = new THREE.MeshBasicMaterial({
            depthWrite: false,
            depthTest: false,
            colorWrite: false,
            side: THREE.BackSide,
            stencilWrite: true,
            stencilFunc: THREE.AlwaysStencilFunc,
            stencilFail: THREE.IncrementWrapStencilOp,
            stencilZFail: THREE.IncrementWrapStencilOp,
            stencilZPass: THREE.IncrementWrapStencilOp,
            clippingPlanes: activeClip,
          });
          const frontStencilMat = new THREE.MeshBasicMaterial({
            depthWrite: false,
            depthTest: false,
            colorWrite: false,
            side: THREE.FrontSide,
            stencilWrite: true,
            stencilFunc: THREE.AlwaysStencilFunc,
            stencilFail: THREE.DecrementWrapStencilOp,
            stencilZFail: THREE.DecrementWrapStencilOp,
            stencilZPass: THREE.DecrementWrapStencilOp,
            clippingPlanes: activeClip,
          });
          const backMesh = new THREE.Mesh(mergedStructGeo, backStencilMat);
          backMesh.renderOrder = 2;
          backMesh.visible = sectionRatio < 100;
          const frontMesh = new THREE.Mesh(mergedStructGeo, frontStencilMat);
          frontMesh.renderOrder = 2;
          frontMesh.visible = sectionRatio < 100;

          const span = Math.max(maxXm - minXm, maxZm - minZm, maxHm) + 16;
          const capGeo = new THREE.PlaneGeometry(span, span);
          const capMat = new THREE.MeshStandardMaterial({
            color: IS_2379_COLORS.STENCIL_CAP,
            roughness: 0.65,
            metalness: 0.1,
            side: THREE.DoubleSide,
            stencilWrite: true,
            stencilRef: 0,
            stencilFunc: THREE.NotEqualStencilFunc,
            stencilFail: THREE.ReplaceStencilOp,
            stencilZFail: THREE.ReplaceStencilOp,
            stencilZPass: THREE.ReplaceStencilOp,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          });
          const capMesh = new THREE.Mesh(capGeo, capMat);
          capMesh.renderOrder = 2.5;
          capMesh.visible = sectionRatio < 100;
          capMesh.onAfterRender = (r) => {
            r.clearStencil();
          };

          root.add(backMesh, frontMesh, capMesh);
          stencilMaterialsRef.current.push(backStencilMat, frontStencilMat);
          stencilCapMeshRef.current = capMesh;
          disposableRef.current.push(backStencilMat, frontStencilMat, capGeo, capMat);
        }
      }

      // C. MEP Linear Segments -> Grouped into 2 InstancedMeshes (Cylinders + Trays/Ducts)
      const cylSegs: BimSegment3D[] = [];
      const boxSegs: BimSegment3D[] = [];
      for (const seg of model.mep.segments) {
        if (activeStoryIndex !== null && seg.storyIndex !== activeStoryIndex) continue;
        if (seg.discipline === 'PLUMBING' && !effectiveLayers.PLUMBING) continue;
        if (seg.discipline === 'HVAC' && !effectiveLayers.HVAC) continue;
        if (seg.discipline === 'FIRE' && !effectiveLayers.FIRE) continue;
        if (seg.discipline === 'ELECTRICAL') {
          const isElv = seg.bandClassification === 'ELV_BAND_I' || /ELV|DATA/i.test(`${seg.kind} ${seg.systemName}`);
          if (isElv && !effectiveLayers.ELECTRICAL_ELV) continue;
          if (!isElv && !effectiveLayers.ELECTRICAL_HV) continue;
        }
        if (seg.discipline === 'PLUMBING' || seg.discipline === 'FIRE') {
          cylSegs.push(seg);
        } else {
          boxSegs.push(seg);
        }
      }

      const mepMaterial = new THREE.MeshStandardMaterial({
        roughness: 0.34,
        metalness: 0.32,
        clippingPlanes: activeClip,
      });
      disposableRef.current.push(mepMaterial);
      stencilMaterialsRef.current.push(mepMaterial);

      if (cylSegs.length > 0) {
        const instPipes = new THREE.InstancedMesh(unitCylGeo, mepMaterial, cylSegs.length);
        const mtx = new THREE.Matrix4();
        const mid = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        const up = new THREE.Vector3(0, 1, 0);
        const dir = new THREE.Vector3();
        const col = new THREE.Color();
        const records: PickRecord[] = [];

        cylSegs.forEach((seg, idx) => {
          const sPos = new THREE.Vector3(seg.startMm[0] / 1000 - cx, seg.startMm[2] / 1000, seg.startMm[1] / 1000 - cz);
          const ePos = new THREE.Vector3(seg.endMm[0] / 1000 - cx, seg.endMm[2] / 1000, seg.endMm[1] / 1000 - cz);
          const len = Math.max(0.06, sPos.distanceTo(ePos));
          dir.subVectors(ePos, sPos).normalize();
          mid.addVectors(sPos, ePos).multiplyScalar(0.5);
          quat.setFromUnitVectors(up, dir.lengthSq() > 0 ? dir : up);
          const radiusScale = Math.max(0.06, seg.diameterMm / 1000);
          scale.set(radiusScale, len, radiusScale);
          mtx.compose(mid, quat, scale);
          instPipes.setMatrixAt(idx, mtx);
          const isSelected = selectedId === seg.id;
          col.setHex(isSelected ? 0x0f766e : resolveSegmentIs2379Color(seg));
          instPipes.setColorAt(idx, col);

          const meta = metaMap.get(seg.id) ?? synthesizeMetaFromSegment(seg);
          records.push({
            kind: 'element',
            element: meta,
            label: meta.name,
            subLabel: `${seg.systemName} · Ø${seg.diameterMm}mm · ${seg.storyName}`,
          });
        });
        instPipes.instanceMatrix.needsUpdate = true;
        if (instPipes.instanceColor) instPipes.instanceColor.needsUpdate = true;
        root.add(instPipes);
        disposableRef.current.push(instPipes);
        pickTargetsRef.current.push(instPipes);
        pickLookupRef.current.set(instPipes.uuid, records);
      }

      if (boxSegs.length > 0) {
        const instBoxes = new THREE.InstancedMesh(unitBoxGeo, mepMaterial, boxSegs.length);
        const mtx = new THREE.Matrix4();
        const mid = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        const fwd = new THREE.Vector3(1, 0, 0);
        const dir = new THREE.Vector3();
        const col = new THREE.Color();
        const records: PickRecord[] = [];

        boxSegs.forEach((seg, idx) => {
          const sPos = new THREE.Vector3(seg.startMm[0] / 1000 - cx, seg.startMm[2] / 1000, seg.startMm[1] / 1000 - cz);
          const ePos = new THREE.Vector3(seg.endMm[0] / 1000 - cx, seg.endMm[2] / 1000, seg.endMm[1] / 1000 - cz);
          const len = Math.max(0.08, sPos.distanceTo(ePos));
          dir.subVectors(ePos, sPos).normalize();
          mid.addVectors(sPos, ePos).multiplyScalar(0.5);
          quat.setFromUnitVectors(fwd, dir.lengthSq() > 0 ? dir : fwd);
          scale.set(len, Math.max(0.06, seg.heightMm / 1000), Math.max(0.08, seg.widthMm / 1000));
          mtx.compose(mid, quat, scale);
          instBoxes.setMatrixAt(idx, mtx);
          col.setHex(selectedId === seg.id ? 0x0f766e : resolveSegmentIs2379Color(seg));
          instBoxes.setColorAt(idx, col);

          const meta = metaMap.get(seg.id) ?? synthesizeMetaFromSegment(seg);
          records.push({
            kind: 'element',
            element: meta,
            label: meta.name,
            subLabel: `${seg.systemName} · ${seg.widthMm}×${seg.heightMm}mm · ${seg.storyName}`,
          });
        });
        instBoxes.instanceMatrix.needsUpdate = true;
        if (instBoxes.instanceColor) instBoxes.instanceColor.needsUpdate = true;
        root.add(instBoxes);
        disposableRef.current.push(instBoxes);
        pickTargetsRef.current.push(instBoxes);
        pickLookupRef.current.set(instBoxes.uuid, records);
      }

      // D. MEP Equipment + LOD 350 Service Clearance Envelopes (InstancedMesh)
      const visibleEquip = model.mep.equipment.filter((eq) => {
        if (activeStoryIndex !== null && eq.storyIndex !== activeStoryIndex) return false;
        if (eq.discipline === 'PLUMBING' && !effectiveLayers.PLUMBING) return false;
        if (eq.discipline === 'HVAC' && !effectiveLayers.HVAC) return false;
        if (eq.discipline === 'FIRE' && !effectiveLayers.FIRE) return false;
        if (eq.discipline === 'ELECTRICAL') {
          const isElv = /ELV|IDF|SERVER|CCTV/i.test(`${eq.kind} ${eq.name}`);
          if (isElv && !effectiveLayers.ELECTRICAL_ELV) return false;
          if (!isElv && !effectiveLayers.ELECTRICAL_HV) return false;
        }
        return true;
      });

      if (visibleEquip.length > 0) {
        const instEq = new THREE.InstancedMesh(unitBoxGeo, mepMaterial, visibleEquip.length);
        const mtx = new THREE.Matrix4();
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        const col = new THREE.Color();
        const records: PickRecord[] = [];

        visibleEquip.forEach((eq, idx) => {
          const sx = Math.max(0.24, (eq.maxMm[0] - eq.minMm[0]) / 1000);
          const sy = Math.max(0.24, (eq.maxMm[2] - eq.minMm[2]) / 1000);
          const sz = Math.max(0.24, (eq.maxMm[1] - eq.minMm[1]) / 1000);
          pos.set(
            (eq.minMm[0] + eq.maxMm[0]) / 2000 - cx,
            (eq.minMm[2] + eq.maxMm[2]) / 2000,
            (eq.minMm[1] + eq.maxMm[1]) / 2000 - cz,
          );
          scale.set(sx, sy, sz);
          mtx.compose(pos, quat, scale);
          instEq.setMatrixAt(idx, mtx);
          col.setHex(selectedId === eq.id ? 0x0f766e : resolveEquipmentIs2379Color(eq));
          instEq.setColorAt(idx, col);

          const meta = metaMap.get(eq.id) ?? synthesizeMetaFromEquipment(eq);
          records.push({
            kind: 'element',
            element: meta,
            label: meta.name,
            subLabel: `${eq.capacityLabel} · ${eq.storyName}`,
          });
        });
        instEq.instanceMatrix.needsUpdate = true;
        if (instEq.instanceColor) instEq.instanceColor.needsUpdate = true;
        root.add(instEq);
        disposableRef.current.push(instEq);
        pickTargetsRef.current.push(instEq);
        pickLookupRef.current.set(instEq.uuid, records);

        // LOD 350 Service / Filter-Pull / Panel-Swing Clearance Volumes
        if (effectiveLayers.CLEARANCE_ZONES) {
          const clrMat = new THREE.MeshBasicMaterial({
            color: IS_2379_COLORS.CLEARANCE_ZONE,
            transparent: true,
            opacity: 0.14,
            wireframe: true,
            clippingPlanes: activeClip,
          });
          disposableRef.current.push(clrMat);
          stencilMaterialsRef.current.push(clrMat);
          const instClr = new THREE.InstancedMesh(unitBoxGeo, clrMat, visibleEquip.length);
          visibleEquip.forEach((eq, idx) => {
            const margin = eq.discipline === 'HVAC' ? 0.6 : eq.discipline === 'ELECTRICAL' ? 0.8 : 0.4;
            const sx = Math.max(0.4, (eq.maxMm[0] - eq.minMm[0]) / 1000 + margin);
            const sy = Math.max(0.4, (eq.maxMm[2] - eq.minMm[2]) / 1000 + 0.15);
            const sz = Math.max(0.4, (eq.maxMm[1] - eq.minMm[1]) / 1000 + margin);
            pos.set(
              (eq.minMm[0] + eq.maxMm[0]) / 2000 - cx,
              (eq.minMm[2] + eq.maxMm[2]) / 2000,
              (eq.minMm[1] + eq.maxMm[1]) / 2000 - cz,
            );
            scale.set(sx, sy, sz);
            mtx.compose(pos, quat, scale);
            instClr.setMatrixAt(idx, mtx);
          });
          instClr.instanceMatrix.needsUpdate = true;
          root.add(instClr);
          disposableRef.current.push(instClr);
        }
      }

      // E. BWIC Structural Sleeves (Torus rings aligned with MEP penetration points)
      const sleeves: readonly BwicSleeveItemUi[] = model.bwicSleeves ?? [];
      if (effectiveLayers.BWIC_SLEEVES && sleeves.length > 0) {
        const segByTag = new Map<string, BimSegment3D>();
        for (const s of model.mep.segments) {
          segByTag.set(s.id, s);
        }
        const sleevePositions: Array<{ s: BwicSleeveItemUi; pos: THREE.Vector3 }> = [];
        for (const sl of sleeves) {
          const hostEl = model.elements.find(e => e.id === sl.hostMemberId);
          if (hostEl) {
            if (activeStoryIndex !== null && hostEl.storyIndex !== activeStoryIndex) continue;
            sleevePositions.push({
              s: sl,
              pos: new THREE.Vector3(
                (hostEl.minMm[0] + hostEl.maxMm[0]) / 2000 - cx,
                (hostEl.minMm[2] + hostEl.maxMm[2]) / 2000,
                (hostEl.minMm[1] + hostEl.maxMm[1]) / 2000 - cz,
              ),
            });
          } else {
            const firstSeg = segByTag.values().next().value;
            if (firstSeg) {
              sleevePositions.push({
                s: sl,
                pos: new THREE.Vector3(
                  (firstSeg.startMm[0] + firstSeg.endMm[0]) / 2000 - cx,
                  (firstSeg.startMm[2] + firstSeg.endMm[2]) / 2000,
                  (firstSeg.startMm[1] + firstSeg.endMm[1]) / 2000 - cz,
                ),
              });
            }
          }
        }
        if (sleevePositions.length > 0) {
          const sleeveMat = new THREE.MeshStandardMaterial({
            roughness: 0.25,
            metalness: 0.45,
            clippingPlanes: activeClip,
          });
          disposableRef.current.push(sleeveMat);
          stencilMaterialsRef.current.push(sleeveMat);
          const instSleeves = new THREE.InstancedMesh(unitRingGeo, sleeveMat, sleevePositions.length);
          const mtx = new THREE.Matrix4();
          const quat = new THREE.Quaternion();
          const scale = new THREE.Vector3();
          const col = new THREE.Color();
          const records: PickRecord[] = [];
          sleevePositions.forEach(({ s, pos }, idx) => {
            const r = Math.max(0.18, (s.diameterMm ?? 150) / 800);
            scale.set(r, r, r);
            mtx.compose(pos, quat, scale);
            instSleeves.setMatrixAt(idx, mtx);
            col.setHex(s.status === 'APPROVED' ? IS_2379_COLORS.BWIC_APPROVED : IS_2379_COLORS.BWIC_REROUTE);
            instSleeves.setColorAt(idx, col);
            records.push({
              kind: 'sleeve',
              label: `BWIC Sleeve ${s.openingMm} (${s.status})`,
              subLabel: `${s.hostMemberType} · ${s.storyName} · Offset ${s.distanceFromSupportMm}mm`,
            });
          });
          instSleeves.instanceMatrix.needsUpdate = true;
          if (instSleeves.instanceColor) instSleeves.instanceColor.needsUpdate = true;
          root.add(instSleeves);
          disposableRef.current.push(instSleeves);
          pickTargetsRef.current.push(instSleeves);
          pickLookupRef.current.set(instSleeves.uuid, records);
        }
      }

      // F. BCF / Clash Spheres (InstancedMesh)
      const visibleClashes = effectiveLayers.BCF_ISSUES
        ? model.clashes.filter(c => activeStoryIndex === null || c.storyIndex === activeStoryIndex)
        : [];
      if (visibleClashes.length > 0) {
        const clashMat = new THREE.MeshStandardMaterial({
          roughness: 0.2,
          metalness: 0.2,
          transparent: true,
          opacity: 0.92,
          clippingPlanes: activeClip,
        });
        disposableRef.current.push(clashMat);
        stencilMaterialsRef.current.push(clashMat);
        const instClashes = new THREE.InstancedMesh(unitSphereGeo, clashMat, visibleClashes.length);
        const mtx = new THREE.Matrix4();
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        const scale = new THREE.Vector3();
        const col = new THREE.Color();
        const records: PickRecord[] = [];

        visibleClashes.forEach((clash, idx) => {
          const isSelected = selectedId === clash.id;
          const d = clash.severity === 'HARD' ? (isSelected ? 0.62 : 0.42) : (isSelected ? 0.5 : 0.3);
          pos.set(clash.centerMm[0] / 1000 - cx, clash.centerMm[2] / 1000, clash.centerMm[1] / 1000 - cz);
          scale.set(d, d, d);
          mtx.compose(pos, quat, scale);
          instClashes.setMatrixAt(idx, mtx);
          col.setHex(clash.severity === 'HARD' ? IS_2379_COLORS.CLASH_HARD : IS_2379_COLORS.CLASH_SOFT);
          instClashes.setColorAt(idx, col);
          records.push({
            kind: 'clash',
            clash,
            label: `${clash.severity} Clash: ${clash.elementAName} ↔ ${clash.elementBName}`,
            subLabel: `${clash.storyName} · ${clash.description}`,
          });
        });
        instClashes.instanceMatrix.needsUpdate = true;
        if (instClashes.instanceColor) instClashes.instanceColor.needsUpdate = true;
        root.add(instClashes);
        disposableRef.current.push(instClashes);
        pickTargetsRef.current.push(instClashes);
        pickLookupRef.current.set(instClashes.uuid, records);
      }
    }

    // Frame CameraControls once per loaded building/imported IFC model (keep user orbit intact across layer toggles)
    const modelKey = model ? `bim:${model.buildingId}` : importedModel ? `imp:${importedModel.fileName}` : null;
    const span = Math.max(maxXm - minXm, maxZm - minZm, 12);
    if (modelKey && framedModelKeyRef.current !== modelKey) {
      framedModelKeyRef.current = modelKey;
      controls.setLookAt(span * 1.05, maxHm * 0.95 + 6, span * 1.05, 0, maxHm * 0.42, 0, true);
    }
  }, [
    model,
    importedModel,
    effectiveLayers.ARCH,
    effectiveLayers.STRUCT,
    effectiveLayers.PLUMBING,
    effectiveLayers.ELECTRICAL_HV,
    effectiveLayers.ELECTRICAL_ELV,
    effectiveLayers.HVAC,
    effectiveLayers.FIRE,
    effectiveLayers.BWIC_SLEEVES,
    effectiveLayers.CLEARANCE_ZONES,
    effectiveLayers.BCF_ISSUES,
    archMode,
    activeStoryIndex,
    sectionRatio,
    selectedId,
  ]);

  // 3. Synchronize 3D Solid-Capped Stencil Clip Plane across X / Y / Z axes without tearing down geometry
  useEffect(() => {
    const renderer = rendererRef.current;
    const plane = clipPlaneRef.current;
    const c = centerRef.current;
    const active = sectionRatio < 100;
    const frac = Math.max(0.05, Math.min(1, sectionRatio / 100));

    if (sectionAxis === 'y') {
      const cutY = c.maxH * frac + 0.15;
      plane.set(new THREE.Vector3(0, -1, 0), cutY);
      if (stencilCapMeshRef.current) {
        stencilCapMeshRef.current.rotation.set(-Math.PI / 2, 0, 0);
        stencilCapMeshRef.current.position.set(0, cutY, 0);
      }
    } else if (sectionAxis === 'x') {
      const halfX = Math.max(3, (c.maxX - c.minX) * 0.5 + 0.5);
      const cutX = -halfX + 2 * halfX * frac;
      plane.set(new THREE.Vector3(-1, 0, 0), cutX);
      if (stencilCapMeshRef.current) {
        stencilCapMeshRef.current.rotation.set(0, Math.PI / 2, 0);
        stencilCapMeshRef.current.position.set(cutX, c.maxH * 0.5, 0);
      }
    } else {
      const halfZ = Math.max(3, (c.maxZ - c.minZ) * 0.5 + 0.5);
      const cutZ = -halfZ + 2 * halfZ * frac;
      plane.set(new THREE.Vector3(0, 0, -1), cutZ);
      if (stencilCapMeshRef.current) {
        stencilCapMeshRef.current.rotation.set(0, 0, 0);
        stencilCapMeshRef.current.position.set(0, c.maxH * 0.5, cutZ);
      }
    }

    if (renderer) {
      renderer.localClippingEnabled = true;
    }
    const activePlanes = active ? [plane] : [];
    for (const mat of stencilMaterialsRef.current) {
      mat.clippingPlanes = activePlanes;
      mat.needsUpdate = true;
    }
    if (stencilCapMeshRef.current) {
      stencilCapMeshRef.current.visible = active;
    }
    rootGroupRef.current?.traverse(obj => {
      if (obj instanceof THREE.Mesh && (obj.renderOrder === 2)) {
        obj.visible = active;
      }
    });
  }, [sectionRatio, sectionAxis, model, importedModel]);

  // 4. Smooth CameraControls fly-to when user inspects a Clash or Element
  useEffect(() => {
    if (!focusPoint || !controlsRef.current) return;
    const { cx, cz } = centerRef.current;
    const tx = focusPoint[0] / 1000 - cx;
    const ty = focusPoint[2] / 1000;
    const tz = focusPoint[1] / 1000 - cz;
    controlsRef.current.setLookAt(tx + 5.2, ty + 3.4, tz + 5.2, tx, ty, tz, true);
  }, [focusPoint]);

  return (
    <div className="relative w-full h-full select-none">
      <div ref={containerRef} data-testid="bim-3d-canvas" className="w-full h-full" />
      {hoverTip && !suppressTooltip && (
        <div
          data-testid="bim-hover-tooltip"
          style={{ left: hoverTip.x, top: hoverTip.y }}
          className="pointer-events-none absolute z-30 max-w-[240px] rounded-lg border border-slate-700/80 bg-slate-900/95 px-2.5 py-1.5 text-white shadow-xl"
        >
          <div className="text-[11px] font-semibold leading-tight">{hoverTip.title}</div>
          <div className="mt-0.5 text-[10px] text-slate-300 leading-tight">{hoverTip.subtitle}</div>
        </div>
      )}
    </div>
  );
};
