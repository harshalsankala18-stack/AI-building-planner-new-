import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { BimApiResponse, BimClashItem, BimDiscipline, BimElementMeta, BimPoint3D, ImportedIfcModel } from './bim-types';

export type ArchShellMode = 'ghost' | 'solid' | 'hidden';

export interface Bim3DCoordinationViewerProps {
  model: BimApiResponse | null;
  importedModel: ImportedIfcModel | null;
  visibleDisciplines: Readonly<Record<BimDiscipline, boolean>>;
  archMode: ArchShellMode;
  activeStoryIndex: number | null;
  sectionRatio: number; // 0..100 % of height
  focusPoint: BimPoint3D | null;
  selectedId: string | null;
  suppressTooltip?: boolean;
  onSelectElement: (el: BimElementMeta | null) => void;
  onSelectClash: (cl: BimClashItem | null) => void;
}

const DISC_COLORS: Record<BimDiscipline, number> = {
  ARCH: 0xe5dfd5,
  STRUCT: 0x64748b,
  PLUMBING: 0x06b6d4,
  ELECTRICAL: 0xf59e0b,
  HVAC: 0x10b981,
  FIRE: 0xef4444,
};

interface HoverTip {
  x: number;
  y: number;
  title: string;
  subtitle: string;
  badge: string;
}

export const Bim3DCoordinationViewer: React.FC<Bim3DCoordinationViewerProps> = ({
  model,
  importedModel,
  visibleDisciplines,
  archMode,
  activeStoryIndex,
  sectionRatio,
  focusPoint,
  selectedId,
  suppressTooltip = false,
  onSelectElement,
  onSelectClash,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoverTip, setHoverTip] = useState<HoverTip | null>(null);

  useEffect(() => {
    if (suppressTooltip) setHoverTip(null);
  }, [suppressTooltip]);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const clipPlaneRef = useRef<THREE.Plane>(new THREE.Plane(new THREE.Vector3(0, -1, 0), 100));
  const onSelectElementRef = useRef(onSelectElement);
  onSelectElementRef.current = onSelectElement;
  const onSelectClashRef = useRef(onSelectClash);
  onSelectClashRef.current = onSelectClash;

  const maxBuildingH_M = Math.max(4, ((model?.boundsMm.maxZ ?? importedModel?.boundsMm.maxZ ?? 9600) + 1800) / 1000);

  // Sync horizontal section clipping height smoothly without tearing down the Three scene
  useEffect(() => {
    const clipY = -1.5 + (Math.max(5, sectionRatio) / 100) * (maxBuildingH_M + 2.5);
    clipPlaneRef.current.constant = clipY;
  }, [sectionRatio, maxBuildingH_M]);

  // Smooth camera focus when user clicks a clash row or clash pin
  useEffect(() => {
    if (!focusPoint || !cameraRef.current || !controlsRef.current) return;
    const tx = focusPoint[0] / 1000;
    const ty = focusPoint[2] / 1000;
    const tz = focusPoint[1] / 1000;
    controlsRef.current.target.set(tx, ty, tz);
    cameraRef.current.position.set(tx + 3.2, ty + 2.1, tz + 3.2);
    controlsRef.current.update();
  }, [focusPoint]);

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    const width = Math.max(320, host.clientWidth);
    const height = Math.max(280, host.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf7f5f0);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 400);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.localClippingEnabled = true;
    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controlsRef.current = controls;

    // Studio Lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.72));
    const sun = new THREE.DirectionalLight(0xfffbeb, 0.95);
    sun.position.set(22, 34, 18);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0xdbeafe, 0.45);
    rim.position.set(-18, 16, -20);
    scene.add(rim);

    // Subtle ground grid
    const grid = new THREE.GridHelper(44, 44, 0xd6d0c4, 0xe8e4da);
    grid.position.y = -0.02;
    scene.add(grid);

    const clipPlanes = [clipPlaneRef.current];
    const pickables: THREE.Object3D[] = [];
    const bounds = importedModel ? importedModel.boundsMm : model?.boundsMm;
    const minX = (bounds?.minX ?? 0) / 1000;
    const maxX = (bounds?.maxX ?? 14000) / 1000;
    const minY = (bounds?.minY ?? 0) / 1000;
    const maxY = (bounds?.maxY ?? 11000) / 1000;
    const maxZ = (bounds?.maxZ ?? 9600) / 1000;
    const cx = (minX + maxX) / 2;
    const cz = (minY + maxY) / 2;
    const span = Math.max(10, maxX - minX, maxY - minY, maxZ);

    grid.position.set(cx, -0.02, cz);
    controls.target.set(cx, maxZ * 0.45, cz);
    camera.position.set(cx + span * 1.15, maxZ * 0.95 + span * 0.55, cz + span * 1.15);
    controls.update();

    const disposables: Array<{ dispose: () => void }> = [];
    const addBoxMesh = (
      minMm: BimPoint3D,
      maxMm: BimPoint3D,
      colorHex: number,
      opacity: number,
      meta: { type: 'ELEMENT'; data: BimElementMeta } | { type: 'IMPORT'; title: string; sub: string; badge: string },
      wireframe = false,
      emissiveHex = 0x000000,
      cylindrical = false,
    ) => {
      const dx = Math.max(0.03, (maxMm[0] - minMm[0]) / 1000);
      const dy = Math.max(0.03, (maxMm[2] - minMm[2]) / 1000);
      const dz = Math.max(0.03, (maxMm[1] - minMm[1]) / 1000);
      const geo = cylindrical
        ? new THREE.CylinderGeometry(Math.max(dx, dz) * 0.5, Math.max(dx, dz) * 0.5, dy, 18)
        : new THREE.BoxGeometry(dx, dy, dz);
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: emissiveHex,
        emissiveIntensity: emissiveHex ? 0.35 : 0,
        transparent: opacity < 1,
        opacity,
        wireframe,
        roughness: 0.48,
        metalness: 0.12,
        clippingPlanes: clipPlanes,
        clipShadows: true,
        depthWrite: opacity >= 0.95,
      });
      disposables.push(geo, mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        (minMm[0] + maxMm[0]) / 2000,
        (minMm[2] + maxMm[2]) / 2000,
        (minMm[1] + maxMm[1]) / 2000,
      );
      mesh.userData = meta;
      scene.add(mesh);
      pickables.push(mesh);
    };

    if (importedModel) {
      // External Uploaded IFC Round-Trip Visualization
      for (const el of importedModel.elements) {
        if (activeStoryIndex !== null && importedModel.storeys[activeStoryIndex] && el.storeyName !== importedModel.storeys[activeStoryIndex]) {
          continue;
        }
        const cls = el.ifcClass.toUpperCase();
        const color = cls.includes('PIPE')
          ? DISC_COLORS.PLUMBING
          : cls.includes('CABLE') || cls.includes('ELECTRIC')
            ? DISC_COLORS.ELECTRICAL
            : cls.includes('DUCT') || cls.includes('UNITARY') || cls.includes('FAN')
              ? DISC_COLORS.HVAC
              : cls.includes('FIRE')
                ? DISC_COLORS.FIRE
                : cls.includes('BEAM') || cls.includes('COLUMN') || cls.includes('FOOTING')
                  ? DISC_COLORS.STRUCT
                  : 0xd6d3cd;
        addBoxMesh(
          el.minMm,
          el.maxMm,
          color,
          cls.includes('SPACE') ? 0.14 : 0.85,
          { type: 'IMPORT', title: `${el.ifcClass}: ${el.name}`, sub: `${el.storeyName} · #${el.expressId}`, badge: 'IFC4 IMPORT' },
        );
      }
    } else if (model) {
      // 1. Federated Architectural & Structural Elements
      for (const el of model.elements) {
        if (activeStoryIndex !== null && el.storyIndex !== activeStoryIndex) continue;
        if (el.discipline !== 'ARCH' && el.discipline !== 'STRUCT') continue;
        if (!visibleDisciplines[el.discipline]) continue;
        if (el.discipline === 'ARCH' && archMode === 'hidden') continue;

        const isSel = selectedId === el.id;
        if (el.ifcClass === 'IfcSpace') continue; // keep air open for interior MEP clarity
        const opacity =
          el.discipline === 'ARCH'
            ? archMode === 'ghost'
              ? 0.14
              : 0.90
            : el.ifcClass === 'IfcSlab'
              ? 0.14
              : 0.48;
        const color = el.ifcClass === 'IfcWindow' ? 0x93c5fd : el.ifcClass === 'IfcDoor' ? 0xb45309 : DISC_COLORS[el.discipline];
        const firstPset = Object.values(el.psets)[0];
        const shapeProf = typeof firstPset?.ShapeProfile === 'string' ? firstPset.ShapeProfile : 'RECT';
        const isCyl = el.ifcClass === 'IfcPile' || shapeProf === 'CIRCLE' || shapeProf === 'CFST';
        addBoxMesh(el.minMm, el.maxMm, color, opacity, { type: 'ELEMENT', data: el }, false, isSel ? 0xf59e0b : 0x000000, isCyl);
      }

      // 2. True 3D Cylindrical MEP Pipes, Cable Trays, Ducts & Sleeves
      const elementMap = new Map(model.elements.map(e => [e.id, e]));
      const upVec = new THREE.Vector3(0, 1, 0);

      for (const seg of model.mep.segments) {
        if (activeStoryIndex !== null && seg.storyIndex !== activeStoryIndex) continue;
        if (!visibleDisciplines[seg.discipline]) continue;

        const p1 = new THREE.Vector3(seg.startMm[0] / 1000, seg.startMm[2] / 1000, seg.startMm[1] / 1000);
        const p2 = new THREE.Vector3(seg.endMm[0] / 1000, seg.endMm[2] / 1000, seg.endMm[1] / 1000);
        const dir = new THREE.Vector3().subVectors(p2, p1);
        const len = Math.max(0.05, dir.length());
        const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);

        const isRect = seg.ifcClass === 'IfcDuctSegment' || seg.ifcClass === 'IfcCableCarrierSegment';
        const geo = isRect
          ? new THREE.BoxGeometry(Math.max(0.04, seg.widthMm / 1000), len, Math.max(0.03, seg.heightMm / 1000))
          : new THREE.CylinderGeometry(Math.max(0.02, seg.diameterMm / 2000), Math.max(0.02, seg.diameterMm / 2000), len, 10);

        const color = seg.kind === 'CORE_SLEEVE' ? 0x8b5cf6 : DISC_COLORS[seg.discipline];
        const isSel = selectedId === seg.id;
        const mat = new THREE.MeshStandardMaterial({
          color,
          emissive: isSel ? 0xffffff : color,
          emissiveIntensity: isSel ? 0.55 : 0.28,
          roughness: 0.32,
          metalness: 0.30,
          clippingPlanes: clipPlanes,
          clipShadows: true,
        });
        disposables.push(geo, mat);

        const mesh = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 2;
        mesh.position.copy(mid);
        if (dir.lengthSq() > 1e-6) {
          mesh.quaternion.setFromUnitVectors(upVec, dir.clone().normalize());
        }
        const metaEl = elementMap.get(seg.id);
        if (metaEl) mesh.userData = { type: 'ELEMENT', data: metaEl };
        scene.add(mesh);
        pickables.push(mesh);
      }

      // 3. MEP Equipment Nodes (Tanks, Pumps, LT Switchgear, DBs, IDUs/ODUs, Fire Skids)
      for (const eq of model.mep.equipment) {
        if (activeStoryIndex !== null && eq.storyIndex !== activeStoryIndex) continue;
        if (!visibleDisciplines[eq.discipline]) continue;
        const metaEl = elementMap.get(eq.id);
        if (!metaEl) continue;
        const isSel = selectedId === eq.id;
        addBoxMesh(eq.minMm, eq.maxMm, DISC_COLORS[eq.discipline], 0.92, { type: 'ELEMENT', data: metaEl }, false, isSel ? 0xffffff : 0x000000);
      }

      // 4. Glowing 3D Clash Pins
      for (const cl of model.clashes) {
        if (activeStoryIndex !== null && cl.storyIndex !== activeStoryIndex) continue;
        const isHard = cl.severity === 'HARD';
        const pinGeo = new THREE.SphereGeometry(isHard ? 0.22 : 0.16, 16, 16);
        const pinMat = new THREE.MeshStandardMaterial({
          color: isHard ? 0xdc2626 : 0xf59e0b,
          emissive: isHard ? 0xef4444 : 0xd97706,
          emissiveIntensity: selectedId === cl.id ? 0.9 : 0.55,
          roughness: 0.2,
        });
        disposables.push(pinGeo, pinMat);
        const pin = new THREE.Mesh(pinGeo, pinMat);
        pin.position.set(cl.centerMm[0] / 1000, cl.centerMm[2] / 1000, cl.centerMm[1] / 1000);
        pin.userData = { type: 'CLASH', data: cl };
        scene.add(pin);
        pickables.push(pin);

        // Beacon ring
        const haloGeo = new THREE.TorusGeometry(0.32, 0.025, 8, 24);
        const haloMat = new THREE.MeshBasicMaterial({ color: isHard ? 0xfca5a5 : 0xfcd34d });
        disposables.push(haloGeo, haloMat);
        const halo = new THREE.Mesh(haloGeo, haloMat);
        halo.rotation.x = Math.PI / 2;
        halo.position.copy(pin.position);
        scene.add(halo);
      }
    }

    // Interactive Raycaster Hover + Click
    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const pickAt = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(mouse, camera);
      const hits = raycaster.intersectObjects(pickables, false);
      const first = hits[0]?.object;
      return { hit: first, relX: e.clientX - rect.left, relY: e.clientY - rect.top };
    };

    const onPointerMove = (e: PointerEvent) => {
      const { hit, relX, relY } = pickAt(e);
      if (!hit || !hit.userData?.type) {
        setHoverTip(null);
        renderer.domElement.style.cursor = 'grab';
        return;
      }
      renderer.domElement.style.cursor = 'pointer';
      const u = hit.userData as
        | { type: 'ELEMENT'; data: BimElementMeta }
        | { type: 'CLASH'; data: BimClashItem }
        | { type: 'IMPORT'; title: string; sub: string; badge: string };

      if (u.type === 'CLASH') {
        setHoverTip({
          x: relX,
          y: relY,
          title: `${u.data.code} · ${u.data.levelGridKey ?? u.data.storyName}`,
          subtitle: `${u.data.elementAName} vs ${u.data.elementBName}`,
          badge: u.data.severity,
        });
      } else if (u.type === 'IMPORT') {
        setHoverTip({ x: relX, y: relY, title: u.title, subtitle: u.sub, badge: u.badge });
      } else {
        setHoverTip({
          x: relX,
          y: relY,
          title: u.data.name,
          subtitle: `${u.data.storyName} · ${u.data.material}`,
          badge: u.data.discipline,
        });
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const moveDist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (moveDist > 5) return;
      const { hit } = pickAt(e);
      if (!hit || !hit.userData?.type) {
        onSelectClashRef.current(null);
        onSelectElementRef.current(null);
        return;
      }
      const u = hit.userData as { type: string; data?: BimElementMeta | BimClashItem };
      if (u.type === 'CLASH' && u.data) {
        onSelectElementRef.current(null);
        onSelectClashRef.current(u.data as BimClashItem);
      } else if (u.type === 'ELEMENT' && u.data) {
        onSelectClashRef.current(null);
        onSelectElementRef.current(u.data as BimElementMeta);
      }
    };

    const onPointerLeaveCanvas = () => setHoverTip(null);

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeaveCanvas);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      if (!host) return;
      const w = Math.max(320, host.clientWidth);
      const h = Math.max(280, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeaveCanvas);
      controls.dispose();
      disposables.forEach(d => d.dispose());
      renderer.dispose();
    };
  }, [model, importedModel, visibleDisciplines, archMode, activeStoryIndex, selectedId]);

  return (
    <div className="relative w-full h-full" onPointerLeave={() => setHoverTip(null)}>
      <div ref={containerRef} data-testid="bim-3d-canvas" className="w-full h-full" />
      {hoverTip && !suppressTooltip && (
        <div
          data-testid="bim-hover-tooltip"
          style={{ left: Math.min(hoverTip.x + 14, 720), top: Math.max(64, hoverTip.y - 12) }}
          className="pointer-events-none absolute z-30 max-w-xs rounded-lg border border-slate-700/70 bg-slate-900/95 px-2.5 py-1.5 text-[11px] text-white shadow-lg"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <span className="px-1.5 py-0.5 rounded bg-white/15 text-[9px] uppercase tracking-wide">{hoverTip.badge}</span>
            <span className="truncate">{hoverTip.title}</span>
          </div>
          <div className="text-[10px] text-slate-300 truncate mt-0.5">{hoverTip.subtitle}</div>
        </div>
      )}
    </div>
  );
};
