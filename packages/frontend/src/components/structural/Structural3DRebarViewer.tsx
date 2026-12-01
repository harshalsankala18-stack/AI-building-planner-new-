import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type Structural3DViewMode = 'concrete' | 'xray-rebar' | 'utilization';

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
      return 0xe2e8f0;
  }
}

export function Structural3DRebarViewer({
  model,
  stories,
}: {
  model: Structural3DModelData;
  stories: ReadonlyArray<{ storyIndex: number; storyName: string }>;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<Structural3DViewMode>('xray-rebar');
  const [storyFilter, setStoryFilter] = useState<'all' | number>('all');
  const [selectedElement, setSelectedElement] = useState<Structural3DConcreteElement | null>(null);
  const [webglError, setWebglError] = useState('');

  const filteredConcrete = useMemo(
    () =>
      storyFilter === 'all'
        ? model.concreteElements
        : model.concreteElements.filter(el => el.storyIndex === storyFilter || el.storyIndex === -1),
    [model.concreteElements, storyFilter],
  );

  const filteredRebar = useMemo(
    () =>
      storyFilter === 'all'
        ? model.rebarElements
        : model.rebarElements.filter(r => r.storyIndex === storyFilter || r.storyIndex === -1),
    [model.rebarElements, storyFilter],
  );

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;
    setWebglError('');

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      setWebglError('WebGL unavailable in this headless browser context.');
      return;
    }

    const width = Math.max(360, container.clientWidth || 720);
    const height = Math.max(300, container.clientHeight || 420);
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.setAttribute('data-testid', 'structural-3d-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(viewMode === 'xray-rebar' ? 0x0f172a : 0xf4f2ee);

    const cx = ((model.boundsMm.minX + model.boundsMm.maxX) / 2) / 1000;
    const cy = ((model.boundsMm.minY + model.boundsMm.maxY) / 2) / 1000;
    const span = Math.max(
      10,
      (model.boundsMm.maxX - model.boundsMm.minX) / 1000,
      (model.boundsMm.maxY - model.boundsMm.minY) / 1000,
      (model.boundsMm.maxZ || 9000) / 1000,
    );

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 400);
    camera.position.set(cx + span * 1.15, (model.boundsMm.maxZ / 2000) + span * 0.72, cy + span * 1.15);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, (model.boundsMm.maxZ / 2000) * 0.8, cy);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.update();

    const ambient = new THREE.AmbientLight(0xffffff, viewMode === 'xray-rebar' ? 0.85 : 0.75);
    scene.add(ambient);
    const sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(cx + span * 1.4, span * 2.2, cy + span * 0.9);
    scene.add(sun);
    const fill = new THREE.DirectionalLight(0xcbd5e1, 0.45);
    fill.position.set(cx - span, span * 0.8, cy - span);
    scene.add(fill);

    // Reference ground grid (in meters; Three.js Y-up: CAD X -> +X, CAD Y -> +Z, CAD Z -> +Y)
    const gridHelper = new THREE.GridHelper(Math.ceil(span * 2), 20, 0x475569, viewMode === 'xray-rebar' ? 0x1e293b : 0xcbd5e1);
    gridHelper.position.set(cx, -0.02, cy);
    scene.add(gridHelper);

    const selectableMeshes: THREE.Mesh[] = [];
    const disposables: Array<{ dispose: () => void }> = [];

    for (const el of filteredConcrete) {
      const dx = Math.max(0.05, (el.maxMm[0] - el.minMm[0]) / 1000);
      const dy = Math.max(0.05, (el.maxMm[1] - el.minMm[1]) / 1000);
      const dz = Math.max(0.05, (el.maxMm[2] - el.minMm[2]) / 1000);
      const mx = (el.minMm[0] + el.maxMm[0]) / 2000;
      const my = (el.minMm[1] + el.maxMm[1]) / 2000;
      const mz = (el.minMm[2] + el.maxMm[2]) / 2000;

      const geo = new THREE.BoxGeometry(dx, dz, dy);
      disposables.push(geo);

      const isSlab = el.memberType === 'SLAB';
      const isXray = viewMode === 'xray-rebar';
      const color =
        viewMode === 'utilization'
          ? utilizationColorHex(el.dcRatio)
          : concreteBaseColor(el.memberType);

      const mat = new THREE.MeshStandardMaterial({
        color,
        transparent: isXray || isSlab,
        opacity: isXray ? (isSlab ? 0.08 : 0.16) : isSlab ? 0.34 : 0.92,
        depthWrite: !(isXray || isSlab),
        roughness: 0.65,
        metalness: 0.05,
      });
      disposables.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(mx, mz, my);
      mesh.userData = { element: el };
      scene.add(mesh);
      selectableMeshes.push(mesh);

      if (el.memberType === 'SHEAR_WALL' || !isSlab) {
        const edges = new THREE.EdgesGeometry(geo);
        disposables.push(edges);
        const lineMat = new THREE.LineBasicMaterial({
          color: el.memberType === 'SHEAR_WALL' ? 0xf59e0b : isXray ? 0x475569 : 0x334155,
          transparent: true,
          opacity: isXray ? 0.45 : 0.55,
        });
        disposables.push(lineMat);
        const wire = new THREE.LineSegments(edges, lineMat);
        wire.position.copy(mesh.position);
        scene.add(wire);
      }
    }

    // Batched Rebar Geometry by Role for fast WebGL rendering
    if (viewMode === 'xray-rebar' || filteredRebar.length > 0) {
      const roleConfigs: Array<{ role: Structural3DRebarElement['role']; color: number; opacity: number }> = [
        { role: 'MAIN', color: 0x38bdf8, opacity: viewMode === 'xray-rebar' ? 0.96 : 0.35 },
        { role: 'CURTAIN', color: 0xf43f5e, opacity: viewMode === 'xray-rebar' ? 0.95 : 0.38 },
        { role: 'STIRRUP', color: 0xfbbf24, opacity: viewMode === 'xray-rebar' ? 0.85 : 0.25 },
        { role: 'TIE', color: 0xa78bfa, opacity: viewMode === 'xray-rebar' ? 0.85 : 0.25 },
        { role: 'MAT', color: 0x34d399, opacity: viewMode === 'xray-rebar' ? 0.95 : 0.45 },
      ];

      for (const cfg of roleConfigs) {
        const verts: number[] = [];
        for (const bar of filteredRebar) {
          if (bar.role !== cfg.role) continue;
          for (let i = 0; i < bar.pointsMm.length - 1; i++) {
            const p1 = bar.pointsMm[i]!;
            const p2 = bar.pointsMm[i + 1]!;
            verts.push(p1[0] / 1000, p1[2] / 1000, p1[1] / 1000);
            verts.push(p2[0] / 1000, p2[2] / 1000, p2[1] / 1000);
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
          scene.add(new THREE.LineSegments(lineGeo, lineMat));
        }
      }
    }

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onPointerDown = (evt: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((evt.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((evt.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(selectableMeshes, false);
      const hitEl = hits[0]?.object?.userData?.element as Structural3DConcreteElement | undefined;
      if (hitEl) setSelectedElement(hitEl);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);

    const onResize = () => {
      if (!container) return;
      const w = Math.max(360, container.clientWidth);
      const h = Math.max(300, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      controls.dispose();
      for (const d of disposables) d.dispose();
      renderer.dispose();
    };
  }, [filteredConcrete, filteredRebar, model.boundsMm, viewMode]);

  return (
    <div
      data-testid="structural-3d-viewer"
      data-view-mode={viewMode}
      data-concrete-meshes={filteredConcrete.length}
      data-rebar-meshes={filteredRebar.length}
      data-shear-wall-meshes={model.stats.shearWallMeshCount}
      className="flex flex-col rounded-lg border border-[#E2DDD5] bg-white overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2DDD5] bg-[#FAF8F5]">
        <div className="flex items-center gap-1.5">
          {([
            ['xray-rebar', 'X-Ray Rebar Cages'],
            ['concrete', 'Concrete Pour'],
            ['utilization', 'Utilization 3D'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`structural-3d-mode-${id}`}
              onClick={() => setViewMode(id)}
              className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                viewMode === id
                  ? 'bg-[#B45309] text-white shadow-sm'
                  : 'bg-white text-[#525866] border border-[#E2DDD5] hover:bg-[#F7F5F0]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <label className="flex items-center gap-1.5 text-[#525866]">
            <span>Story</span>
            <select
              value={String(storyFilter)}
              onChange={e => setStoryFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              className="rounded border border-[#E2DDD5] bg-white px-2 py-0.5 text-[11px] text-[#181D23]"
            >
              <option value="all">All Stories + Foundation</option>
              <option value="-1">Foundation Footings</option>
              {stories.map(s => (
                <option key={s.storyIndex} value={s.storyIndex}>
                  {s.storyName}
                </option>
              ))}
            </select>
          </label>
          <span className="font-mono text-[10px] text-[#525866] bg-[#F1EEE8] px-2 py-0.5 rounded">
            {filteredConcrete.length} Concrete · {filteredRebar.length} Rebar
          </span>
        </div>
      </div>

      <div className="relative h-[360px] w-full bg-[#0F172A]">
        {webglError ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-xs text-slate-300">
            {webglError} ({filteredConcrete.length} structural concrete elements, {filteredRebar.length} rebar segments ready)
          </div>
        ) : (
          <div ref={mountRef} className="h-full w-full" />
        )}

        <div className="pointer-events-none absolute left-3 bottom-3 flex flex-wrap gap-2 rounded bg-slate-900/80 px-2.5 py-1.5 text-[10px] text-slate-200 backdrop-blur-sm">
          <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-sky-400" /> Main Rebar</span>
          <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-amber-400" /> Ties/Stirrups</span>
          <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-rose-500" /> Lift-Core Wall Mesh</span>
          <span className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full bg-emerald-400" /> Footing Mat</span>
        </div>

        {selectedElement && (
          <div className="absolute right-3 bottom-3 max-w-xs rounded border border-slate-700 bg-slate-900/90 px-3 py-2 text-[11px] text-white shadow-lg">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-amber-400">{selectedElement.memberType} · {selectedElement.id}</span>
              <button
                type="button"
                onClick={() => setSelectedElement(null)}
                className="text-slate-400 hover:text-white"
              >
                ×
              </button>
            </div>
            <p className="mt-0.5 text-slate-200">{selectedElement.summary}</p>
            <p className="mt-0.5 font-mono text-[10px] text-slate-400">{selectedElement.storyName} · {selectedElement.status}</p>
          </div>
        )}
      </div>
    </div>
  );
}
