import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Camera,
  Download,
  Maximize2,
  Minimize2,
  Palette,
  RotateCw,
  Save,
  Sun,
  Layers,
  X,
} from 'lucide-react';
import type {
  Building,
  ExteriorFacadeConfig,
  ExteriorLightingPreset,
  ExteriorPaletteId,
} from '@ai-floor-planner/core';
import { computeReraAreaStatement } from '@ai-floor-planner/planning-engine';
import { ReraAreaStatementCard } from '../argon/ReraAreaStatementCard';
import {
  buildExteriorBuildingGroup,
  type ExteriorBuildingBounds,
} from './ExteriorBuildingBuilder';
import {
  createDefaultExteriorFacadeConfig,
  createProceduralSkyEnvironment,
  EXTERIOR_PALETTES,
} from './ExteriorFacadeTextures';

export interface Building3DWorkspaceProps {
  readonly building: Building;
  readonly onBuildingUpdate?: (updated: Building) => void;
}

type CameraPresetId = 'hero' | 'front' | 'rear' | 'left' | 'right' | 'street';

const LIGHTING_CONFIG: Record<
  ExteriorLightingPreset,
  {
    readonly label: string;
    readonly bgHex: string;
    readonly sunPos: [number, number, number];
    readonly sunColor: string;
    readonly sunIntensity: number;
    readonly hemiSky: string;
    readonly hemiGround: string;
    readonly hemiIntensity: number;
    readonly fogColor: string;
  }
> = {
  morning: {
    label: 'Morning',
    bgHex: '#DCECFB',
    sunPos: [34, 24, 18],
    sunColor: '#FFF6E8',
    sunIntensity: 2.35,
    hemiSky: '#D5EAFF',
    hemiGround: '#8D877D',
    hemiIntensity: 1.05,
    fogColor: '#DCECFB',
  },
  midday: {
    label: 'Midday',
    bgHex: '#E5EFF8',
    sunPos: [14, 48, 20],
    sunColor: '#FFFFFF',
    sunIntensity: 2.75,
    hemiSky: '#E6F2FF',
    hemiGround: '#8E9399',
    hemiIntensity: 1.15,
    fogColor: '#E5EFF8',
  },
  golden: {
    label: 'Golden',
    bgHex: '#EFE4D3',
    sunPos: [-32, 16, 26],
    sunColor: '#FFD6A3',
    sunIntensity: 2.55,
    hemiSky: '#DDE6F2',
    hemiGround: '#7C6E5F',
    hemiIntensity: 0.95,
    fogColor: '#EFE4D3',
  },
  dusk: {
    label: 'Dusk',
    bgHex: '#19263D',
    sunPos: [-28, 9, -24],
    sunColor: '#FF9E66',
    sunIntensity: 1.35,
    hemiSky: '#3B5482',
    hemiGround: '#1F2430',
    hemiIntensity: 0.72,
    fogColor: '#19263D',
  },
};

export const Building3DWorkspace: React.FC<Building3DWorkspaceProps> = ({
  building,
  onBuildingUpdate,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);

  const [config, setConfig] = useState<ExteriorFacadeConfig>(() =>
    createDefaultExteriorFacadeConfig(building.metadata?.exteriorFacadeConfig),
  );
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reraOpen, setReraOpen] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetId>('hero');
  const [fps, setFps] = useState<number>(60);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [bounds, setBounds] = useState<ExteriorBuildingBounds>({
    widthM: 18,
    depthM: 14,
    heightM: 15,
    radiusM: 12,
    floorCount: building.floors.length,
  });

  // Keep synced when switching project
  useEffect(() => {
    setConfig(createDefaultExteriorFacadeConfig(building.metadata?.exteriorFacadeConfig));
  }, [building.id, building.metadata?.exteriorFacadeConfig]);

  const reraStatement = useMemo(
    () => building.metadata?.reraAreaStatement ?? computeReraAreaStatement(building),
    [building],
  );

  // Three.js mutable refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sunRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiRef = useRef<THREE.HemisphereLight | null>(null);
  const envTexRef = useRef<THREE.Texture | null>(null);
  const builtDisposeRef = useRef<(() => void) | null>(null);
  const buildingGroupRef = useRef<THREE.Group | null>(null);
  const animCancelRef = useRef<number | null>(null);
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  // Initialize persistent WebGL2 Renderer + Scene + OrbitControls
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const width = Math.max(320, host.clientWidth);
    const height = Math.max(240, host.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#EFE4D3');
    scene.fog = new THREE.Fog('#EFE4D3', 48, 160);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.25, 450);
    camera.position.set(22, 17, 25);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('data-testid', 'building-3d-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 6;
    controls.maxDistance = 120;
    controls.target.set(0, 6.5, 0);
    controls.update();
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight('#DDE6F2', '#7C6E5F', 0.95);
    scene.add(hemi);
    hemiRef.current = hemi;

    const sun = new THREE.DirectionalLight('#FFD6A3', 2.55);
    sun.position.set(-32, 16, 26);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 140;
    const d = 32;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0006;
    scene.add(sun);
    scene.add(sun.target);
    sunRef.current = sun;

    const resizeObserver = new ResizeObserver(() => {
      if (!host || !rendererRef.current || !cameraRef.current) return;
      const w = Math.max(320, host.clientWidth);
      const h = Math.max(240, host.clientHeight);
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    resizeObserver.observe(host);

    let rafId = 0;
    let lastTime = performance.now();
    let frameCount = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.autoRotate = autoRotateRef.current;
      controls.autoRotateSpeed = 0.95;
      controls.update();
      renderer.render(scene, camera);

      frameCount++;
      const now = performance.now();
      if (now - lastTime >= 500) {
        const measured = Math.min(120, Math.round((frameCount * 1000) / (now - lastTime)));
        setFps(measured);
        frameCount = 0;
        lastTime = now;
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      if (animCancelRef.current !== null) cancelAnimationFrame(animCancelRef.current);
      resizeObserver.disconnect();
      builtDisposeRef.current?.();
      envTexRef.current?.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
    };
  }, []);

  // Apply Lighting & Sky Environment preset
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const sun = sunRef.current;
    const hemi = hemiRef.current;
    if (!scene || !renderer || !sun || !hemi) return;

    const isSketchUp = config.renderMode === 'sketchup_clean';
    const light = LIGHTING_CONFIG[config.lightingPreset];
    const bgHex = isSketchUp ? '#FFFFFF' : light.bgHex;
    scene.background = new THREE.Color(bgHex);
    scene.fog = isSketchUp ? null : new THREE.Fog(light.fogColor, 55, 165);

    sun.position.set(...light.sunPos);
    sun.color.set(isSketchUp ? '#FFFFFF' : light.sunColor);
    sun.intensity = isSketchUp ? 1.5 : light.sunIntensity;

    hemi.color.set(isSketchUp ? '#FFFFFF' : light.hemiSky);
    hemi.groundColor.set(isSketchUp ? '#E2E8F0' : light.hemiGround);
    hemi.intensity = isSketchUp ? 1.35 : light.hemiIntensity;

    envTexRef.current?.dispose();
    envTexRef.current = isSketchUp
      ? null
      : createProceduralSkyEnvironment(renderer, config.lightingPreset);
    scene.environment = envTexRef.current;
  }, [config.lightingPreset, config.renderMode]);

  // Rebuild Exterior Building 1:1m Mesh Group whenever building or facade config changes
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (buildingGroupRef.current) {
      scene.remove(buildingGroupRef.current);
      buildingGroupRef.current = null;
    }
    builtDisposeRef.current?.();
    builtDisposeRef.current = null;

    const built = buildExteriorBuildingGroup(building, config);
    scene.add(built.group);
    buildingGroupRef.current = built.group;
    builtDisposeRef.current = built.dispose;
    setBounds(built.bounds);

    if (!heroInitializedRef.current && cameraRef.current && controlsRef.current) {
      heroInitializedRef.current = true;
      const dist = Math.max(24, built.bounds.radiusM * 2.65, built.bounds.heightM * 1.9);
      cameraRef.current.position.set(
        dist * 0.74,
        Math.max(built.bounds.heightM * 0.95, dist * 0.48),
        dist * 0.78,
      );
      controlsRef.current.target.set(0, Math.max(3.5, built.bounds.heightM * 0.48), 0);
      controlsRef.current.update();
    }
  }, [building, config]);

  // Animated Camera Presets
  const applyCameraPreset = useCallback(
    (preset: CameraPresetId) => {
      setActivePreset(preset);
      const camera = cameraRef.current;
      const controls = controlsRef.current;
      if (!camera || !controls) return;

      const dist = Math.max(24, bounds.radiusM * 2.65, bounds.heightM * 1.9);
      const midY = Math.max(3.5, bounds.heightM * 0.48);
      let targetPos = new THREE.Vector3(dist * 0.74, Math.max(bounds.heightM * 0.95, dist * 0.48), dist * 0.78);
      let targetLook = new THREE.Vector3(0, midY, 0);

      if (preset === 'front') {
        targetPos = new THREE.Vector3(0, midY + 1.5, dist * 1.18);
      } else if (preset === 'rear') {
        targetPos = new THREE.Vector3(0, midY + 1.5, -dist * 1.18);
      } else if (preset === 'left') {
        targetPos = new THREE.Vector3(-dist * 1.18, midY + 1.5, 0);
      } else if (preset === 'right') {
        targetPos = new THREE.Vector3(dist * 1.18, midY + 1.5, 0);
      } else if (preset === 'street') {
        targetPos = new THREE.Vector3(dist * 0.62, 1.75, dist * 0.92);
        targetLook = new THREE.Vector3(0, Math.max(3.5, bounds.heightM * 0.36), 0);
      }

      if (animCancelRef.current !== null) cancelAnimationFrame(animCancelRef.current);
      const startPos = camera.position.clone();
      const startTarget = controls.target.clone();
      const startTime = performance.now();
      const duration = 360;

      const step = (now: number) => {
        const raw = Math.min(1, (now - startTime) / duration);
        const t = 1 - Math.pow(1 - raw, 3);
        camera.position.lerpVectors(startPos, targetPos, t);
        controls.target.lerpVectors(startTarget, targetLook, t);
        controls.update();
        if (raw < 1) {
          animCancelRef.current = requestAnimationFrame(step);
        } else {
          animCancelRef.current = null;
        }
      };
      animCancelRef.current = requestAnimationFrame(step);
    },
    [bounds],
  );

  // Track whether Hero camera was framed on first real building mesh
  const heroInitializedRef = useRef(false);

  const applyPalette = (paletteId: ExteriorPaletteId) => {
    const p = EXTERIOR_PALETTES.find(item => item.id === paletteId);
    if (!p) return;
    setConfig(prev => ({
      ...prev,
      paletteId: p.id,
      primaryWallColor: p.primaryWallColor,
      accentBandColor: p.accentBandColor,
      slabTrimColor: p.slabTrimColor,
      mullionColor: p.mullionColor,
      glassTint: p.glassTint,
      roofParapetColor: p.roofParapetColor,
    }));
  };

  const handleSaveFacadeStyle = async () => {
    const updated: Building = {
      ...building,
      version: building.version + 1,
      metadata: {
        ...building.metadata,
        exteriorFacadeConfig: config,
      },
      updatedAt: new Date().toISOString(),
    };
    onBuildingUpdate?.(updated);
    try {
      await fetch(`/api/v1/projects/${encodeURIComponent(building.projectId)}/canonical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building: updated }),
      });
      setSaveToast('Saved Exterior Style');
    } catch {
      setSaveToast('Updated Locally');
    }
    setTimeout(() => setSaveToast(null), 2200);
  };

  const handleExport1080pPng = () => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (!renderer || !scene || !camera) return;

    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);
    const prevPixelRatio = renderer.getPixelRatio();
    const prevAspect = camera.aspect;

    renderer.setPixelRatio(1);
    renderer.setSize(1920, 1080, false);
    camera.aspect = 1920 / 1080;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);

    const dataUrl = renderer.domElement.toDataURL('image/png');
    const approxBytes = Math.round(((dataUrl.length - 'data:image/png;base64,'.length) * 3) / 4);
    (window as unknown as { __LAST_BUILDING_PNG_BYTES__?: number }).__LAST_BUILDING_PNG_BYTES__ = approxBytes;

    renderer.setPixelRatio(prevPixelRatio);
    renderer.setSize(prevSize.x, prevSize.y, false);
    camera.aspect = prevAspect;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(building.name || 'Building').replace(/\s+/g, '-')}-3D-Elevation-1920x1080.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setSaveToast(`Exported 1920×1080 PNG (${Math.round(approxBytes / 1024)} KB)`);
    setTimeout(() => setSaveToast(null), 2600);
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen?.().catch(() => undefined);
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen?.().catch(() => undefined);
      setIsFullscreen(false);
    }
  };

  const isSketchUp = config.renderMode === 'sketchup_clean';

  return (
    <div
      ref={containerRef}
      data-testid="3d-building-workspace"
      className="relative w-full h-full overflow-hidden bg-slate-950 select-none"
    >
      {/* Full-Viewport 3D Exterior Canvas */}
      <div ref={canvasHostRef} className="w-full h-full" />

      {/* Top Slim Glassmorphic HUD */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 z-20">
        {/* Left HUD: Facade Drawer Toggle + Elevation Telemetry */}
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            data-testid="building-facade-drawer-toggle"
            onClick={() => setDrawerOpen(o => !o)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold shadow-md backdrop-blur-md transition ${
              drawerOpen
                ? 'bg-amber-500 text-slate-950 border-amber-400'
                : 'bg-slate-900/80 text-slate-100 border-slate-700/80 hover:bg-slate-800/90'
            }`}
          >
            <Palette className="w-3.5 h-3.5" />
            <span>Facade &amp; Colors</span>
          </button>

          <div
            data-testid="building-telemetry-pill"
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900/80 border border-slate-700/80 text-[11px] font-mono text-slate-200 shadow-md backdrop-blur-md"
          >
            <span>{bounds.floorCount} Floors</span>
            <span className="text-slate-500">·</span>
            <span>{bounds.heightM}m H</span>
            <span className="text-slate-500">·</span>
            <span className="text-emerald-300 font-semibold">
              RERA {Math.round(reraStatement.totalReraCarpetSqft).toLocaleString()} sq ft
            </span>
            <span className="text-slate-500">·</span>
            <span data-testid="building-fps-pill" className="text-sky-300">
              {fps} FPS
            </span>
          </div>
        </div>

        {/* Right HUD: Render Mode + Sun Preset + RERA Popover + Fullscreen */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          {/* Render Mode Switch: Realistic PBR <-> SketchUp Clean */}
          <div
            data-testid="building-render-mode-toggle"
            className="inline-flex rounded-lg bg-slate-900/90 border border-slate-700/80 p-0.5 text-[11px] font-semibold backdrop-blur-md shadow-md"
          >
            <button
              type="button"
              data-testid="render-mode-realistic_pbr"
              onClick={() => setConfig(prev => ({ ...prev, renderMode: 'realistic_pbr' }))}
              className={`px-2.5 py-1 rounded-md transition ${
                !isSketchUp ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              Realistic PBR
            </button>
            <button
              type="button"
              data-testid="render-mode-sketchup_clean"
              onClick={() => setConfig(prev => ({ ...prev, renderMode: 'sketchup_clean' }))}
              className={`px-2.5 py-1 rounded-md transition ${
                isSketchUp ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
              }`}
            >
              SketchUp Clean
            </button>
          </div>

          {/* Lighting Presets */}
          <div className="hidden md:inline-flex items-center gap-0.5 rounded-lg bg-slate-900/90 border border-slate-700/80 p-0.5 text-[11px] font-semibold backdrop-blur-md shadow-md">
            <Sun className="w-3.5 h-3.5 text-amber-400 mx-1.5" />
            {(['morning', 'midday', 'golden', 'dusk'] as const).map(preset => (
              <button
                key={preset}
                type="button"
                data-testid={`lighting-${preset}`}
                onClick={() => setConfig(prev => ({ ...prev, lightingPreset: preset }))}
                className={`px-2 py-1 rounded-md transition ${
                  config.lightingPreset === preset
                    ? 'bg-slate-100 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {LIGHTING_CONFIG[preset].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="building-rera-toggle"
            onClick={() => setReraOpen(o => !o)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold backdrop-blur-md shadow-md transition ${
              reraOpen
                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                : 'bg-slate-900/80 text-slate-100 border-slate-700/80 hover:bg-slate-800/90'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>RERA Statement</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="p-1.5 rounded-lg bg-slate-900/80 border border-slate-700/80 text-slate-200 hover:text-white backdrop-blur-md shadow-md"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Collapsible Left Facade & Color Studio Drawer (closed by default for >85% viewport) */}
      {drawerOpen && (
        <aside
          data-testid="building-facade-drawer"
          className="absolute top-16 left-3 bottom-16 w-72 z-30 overflow-y-auto rounded-xl bg-slate-900/95 border border-slate-700/85 p-3.5 text-slate-100 shadow-2xl backdrop-blur-md space-y-4"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-800">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
              Exterior Facade Studio
            </span>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="p-1 rounded hover:bg-slate-800 text-slate-400"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 5 Architectural Palettes */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400">Architectural Palettes</div>
            <div className="space-y-1.5">
              {EXTERIOR_PALETTES.map(p => {
                const active = config.paletteId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`palette-card-${p.id}`}
                    onClick={() => applyPalette(p.id)}
                    className={`w-full flex items-center gap-2.5 p-2 rounded-lg border text-left transition ${
                      active
                        ? 'border-amber-400 bg-amber-500/15'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex -space-x-1 shrink-0">
                      <span
                        className="w-4 h-4 rounded-full border border-white/20"
                        style={{ backgroundColor: p.primaryWallColor }}
                      />
                      <span
                        className="w-4 h-4 rounded-full border border-white/20"
                        style={{ backgroundColor: p.accentBandColor }}
                      />
                      <span
                        className="w-4 h-4 rounded-full border border-white/20"
                        style={{ backgroundColor: p.glassTint }}
                      />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">{p.name}</div>
                      <div className="text-[10px] text-slate-400 truncate">{p.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Custom Material Swatch Pickers */}
          <div className="space-y-2 pt-2 border-t border-slate-800">
            <div className="text-[11px] font-semibold text-slate-400">Custom Surface Colors</div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              {([
                ['primaryWallColor', 'Primary Wall'],
                ['accentBandColor', 'Accent Band'],
                ['slabTrimColor', 'Slab Trim'],
                ['mullionColor', 'Mullions'],
                ['glassTint', 'Glass Tint'],
                ['roofParapetColor', 'Parapet'],
              ] as const).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-slate-950/70 border border-slate-800 cursor-pointer"
                >
                  <span className="truncate">{label}</span>
                  <input
                    type="color"
                    data-testid={`swatch-${key}`}
                    value={config[key]}
                    onChange={(e) => setConfig(prev => ({ ...prev, [key]: e.target.value }))}
                    className="w-5 h-5 rounded border-0 bg-transparent cursor-pointer"
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Architectural Massing Toggles */}
          <div className="space-y-1.5 pt-2 border-t border-slate-800 text-xs">
            <div className="text-[11px] font-semibold text-slate-400">Facade Details</div>
            {([
              ['showChajjas', 'Window Sunshade Chajjas'],
              ['showFacadeLouvers', 'Balcony Privacy Louvers'],
              ['showTerraceFeatures', 'Terrace Mumty, OHT & Solar PV'],
              ['showGroundLandscaping', 'Ground Plinth & Landscaping'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 py-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config[key]}
                  onChange={(e) => setConfig(prev => ({ ...prev, [key]: e.target.checked }))}
                  className="accent-amber-500"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>

          <button
            type="button"
            data-testid="building-save-facade-btn"
            onClick={() => void handleSaveFacadeStyle()}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shadow-md transition"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Exterior Style</span>
          </button>
        </aside>
      )}

      {/* Compact RERA Area Statement Overlay */}
      {reraOpen && (
        <div className="absolute top-16 right-3 w-[440px] max-w-[calc(100vw-24px)] z-30">
          <ReraAreaStatementCard
            building={building}
            compact
            onClose={() => setReraOpen(false)}
          />
        </div>
      )}

      {/* Save / Export Toast */}
      {saveToast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 px-3 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-lg">
          {saveToast}
        </div>
      )}

      {/* Bottom Compact Camera & Export Dock */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[96vw]">
        <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/80 shadow-xl backdrop-blur-md text-[11px] font-semibold">
          <Camera className="w-3.5 h-3.5 text-amber-400 mx-1 hidden sm:block" />
          {([
            ['hero', 'Hero 3/4'],
            ['front', 'Front'],
            ['rear', 'Rear'],
            ['left', 'Left'],
            ['right', 'Right'],
            ['street', 'Street Level'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`camera-preset-${id}`}
              onClick={() => applyCameraPreset(id)}
              className={`px-2.5 py-1 rounded-lg transition ${
                activePreset === id
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
            >
              {label}
            </button>
          ))}

          <div className="h-4 w-px bg-slate-700 mx-0.5" />

          <button
            type="button"
            data-testid="building-autorotate-btn"
            onClick={() => setAutoRotate(r => !r)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg transition ${
              autoRotate ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-200 hover:bg-slate-800'
            }`}
          >
            <RotateCw className={`w-3.5 h-3.5 ${autoRotate ? 'animate-spin' : ''}`} />
            <span>Auto-Rotate</span>
          </button>

          <button
            type="button"
            data-testid="building-export-png-btn"
            onClick={handleExport1080pPng}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PNG</span>
          </button>
        </div>
      </div>
    </div>
  );
};
