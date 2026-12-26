import {createArrivalFilm,type FilmMode} from './BuildingCinematicDirector';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Camera,
  ChevronDown,
  Download,
  Eye,
  Film,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Paintbrush,
  Palette,
  Pause,
  Play,
  RotateCw,
  Ruler,
  Save,
  Scissors,
  Sparkles,
  Sun,
  Video,
  Wand2,
  X,
  ZoomIn,
} from 'lucide-react';
import { AiPhotorealModal, type PhotorealMoodId } from '../shared-3d/AiPhotorealModal';
import { D5RenderStudioModal } from '../shared-3d/D5RenderStudioModal';
import { FloorOptimizerControl } from '../shared-3d/FloorOptimizerControl';
import { authService } from '../../services/auth-service';
import {
  ARCHITECTURAL_PAINT_SWATCHES,
  createDefaultExteriorFacadeConfig,
  EXTERIOR_PALETTES,
  GLASS_TINT_PRESETS,
  PAINT_BUCKET_SWATCHES,
} from './ExteriorFacadeTextures';
import {
  BUILDING_ARCHETYPES,
  getBuildingArchetype,
  getIndianBuildingStyleById,
  INDIAN_BUILDING_STYLES,
  indianStyleToFacadeConfig,
  type Building,
  type BuildingArchetypeId,
  type ExteriorFacadeConfig,
  type ExteriorInstructionSpec,
  type ExteriorLightingPreset,
  type ExteriorPaletteId,
  type ExteriorRenderMode,
  type ExteriorWallTextureStyle,
  type IndianBuildingStyleId,
} from '@ai-floor-planner/core';
import { computeReraAreaStatement, withAreaAssessment } from '@ai-floor-planner/planning-engine';
import { ReraAreaStatementCard } from '../argon/ReraAreaStatementCard';
import {
  buildExteriorBuildingGroup,
  DEFAULT_EXTERIOR_LAYERS,
  type BuiltExteriorBuilding,
  type ExteriorBuildingBounds,
  type ExteriorLayerVisibility,
} from './ExteriorBuildingBuilder';
import {
  computeSolarPosition,
  createExteriorSkySystem,
  presetToSolarParams,
  type SkyEnvironmentHandle,
} from './ExteriorSkySystem';

export interface Building3DWorkspaceProps {
  readonly building: Building;
  readonly expectedBaseRevision?: number;
  readonly onBuildingUpdate?: (
    updated: Building,
    meta?: { revision?: number; canonicalHash?: string },
  ) => void;
  readonly onRevisionConflict?: (conflict: {
    expectedBaseRevision?: number;
    currentRevision?: number;
    currentHash?: string;
    currentBuilding?: Building;
  }) => void;
}

type CameraPresetId = 'hero' | 'top' | 'front' | 'rear' | 'left' | 'right' | 'street';
type ProjectionMode = 'perspective' | 'parallel';
type SectionAxis = 'off' | 'z' | 'x' | 'y';
type ActivePopover = 'none' | 'section' | 'shadows' | 'layers' | 'rera' | 'floors';

interface CinematicShot {
  readonly id: number;
  readonly label: string;
  readonly points: (r: number, h: number) => THREE.Vector3[];
  readonly lookAt: (h: number) => THREE.Vector3;
  readonly lighting?: ExteriorLightingPreset;
}

const WALL_TEXTURE_OPTIONS: readonly { id: ExteriorWallTextureStyle; label: string }[] = [
  { id: 'limestone_ashlar', label: 'Limestone Ashlar' },
  { id: 'smooth_stucco', label: 'Smooth Stucco' },
  { id: 'arch_concrete', label: 'Board Concrete' },
  { id: 'warm_sandstone', label: 'Warm Sandstone' },
  { id: 'exposed_brick', label: 'Terracotta Brick' },
];

const MULLION_FINISHES: readonly { label: string; hex: string }[] = [
  { label: 'Charcoal', hex: '#25211E' },
  { label: 'Bronze', hex: '#5B4736' },
  { label: 'Matte Black', hex: '#0F172A' },
  { label: 'Pure White', hex: '#F1F5F9' },
  { label: 'Natural Teak', hex: '#8A5A36' },
];

const RENDER_STYLE_OPTIONS: readonly { id: ExteriorRenderMode; short: string; label: string }[] = [
  { id: 'photoreal_pbr', short: 'Photoreal', label: 'Photoreal PBR' },
  { id: 'sketchup_shaded_edges', short: 'Shaded+Edges', label: 'SketchUp Shaded + Edges' },
  { id: 'sketchup_hidden_line', short: 'Hidden Line', label: 'SketchUp Hidden Line' },
  { id: 'sketchup_xray', short: 'X-Ray', label: 'SketchUp X-Ray' },
];

const LAYER_LABELS: readonly { key: keyof ExteriorLayerVisibility; label: string }[] = [
  { key: 'roof', label: 'Roof Parapet & Solar PV' },
  { key: 'windows', label: 'Recessed Windows & Glazing' },
  { key: 'balconies', label: 'Carved Balconies & Railings' },
  { key: 'louvers', label: 'Privacy & Timber Louvers' },
  { key: 'floorLines', label: 'Floor Level Datum Lines' },
  { key: 'interior', label: 'Interior Partitions (Cut/X-Ray)' },
  { key: 'stilt', label: 'Stilt Columns & Lobby' },
  { key: 'site', label: 'Site Plinth & Trees' },
];

const CINEMATIC_SHOTS: readonly CinematicShot[] = [
  {
    id: 0,
    label: '01 Hero Orbital Sweep',
    points: (r, h) => [
      new THREE.Vector3(r * 2.25, h * 0.92, r * 2.15),
      new THREE.Vector3(r * 0.85, h * 1.12, r * 2.45),
      new THREE.Vector3(-r * 1.45, h * 0.88, r * 1.95),
    ],
    lookAt: (h) => new THREE.Vector3(0, Math.max(3.5, h * 0.45), 0),
  },
  {
    id: 1,
    label: '02 Street Reveal',
    points: (r, h) => [
      new THREE.Vector3(-r * 1.1, 1.85, r * 2.4),
      new THREE.Vector3(0, 2.25, r * 2.25),
      new THREE.Vector3(r * 1.15, h * 0.36, r * 1.95),
    ],
    lookAt: (h) => new THREE.Vector3(0, Math.max(4.0, h * 0.48), 0),
  },
  {
    id: 2,
    label: '03 Balcony & Corner Glaze',
    points: (r, h) => [
      new THREE.Vector3(r * 1.65, h * 0.55, r * 1.55),
      new THREE.Vector3(r * 1.8, h * 0.72, -r * 0.15),
      new THREE.Vector3(r * 1.45, h * 0.95, -r * 1.45),
    ],
    lookAt: (h) => new THREE.Vector3(0, Math.max(3.8, h * 0.52), 0),
  },
  {
    id: 3,
    label: '04 Golden Hour Sun Sweep',
    lighting: 'golden',
    points: (r, h) => [
      new THREE.Vector3(-r * 2.15, h * 0.75, -r * 1.75),
      new THREE.Vector3(-r * 2.35, h * 1.05, r * 0.4),
      new THREE.Vector3(-r * 1.65, h * 1.25, r * 1.95),
    ],
    lookAt: (h) => new THREE.Vector3(0, Math.max(3.8, h * 0.46), 0),
  },
  {
    id: 4,
    label: '05 Dusk Illuminated Monolith',
    lighting: 'dusk',
    points: (r, h) => [
      new THREE.Vector3(r * 1.95, h * 0.38, r * 1.85),
      new THREE.Vector3(r * 0.3, h * 0.58, r * 2.35),
      new THREE.Vector3(-r * 1.75, h * 0.85, r * 1.65),
    ],
    lookAt: (h) => new THREE.Vector3(0, Math.max(3.6, h * 0.44), 0),
  },
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMetersAndFeet(meters: number): string {
  const totalIn = meters * 39.3700787;
  const ft = Math.floor(totalIn / 12);
  const inch = Math.round(totalIn - ft * 12);
  return `${meters.toFixed(2)} m (${ft}'-${inch}")`;
}

export const Building3DWorkspace: React.FC<Building3DWorkspaceProps> = ({
  building,
  expectedBaseRevision,
  onBuildingUpdate,
  onRevisionConflict,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);

  const [config, setConfig] = useState<ExteriorFacadeConfig>(() =>
    createDefaultExteriorFacadeConfig(building.metadata?.exteriorFacadeConfig),
  );
  const [layers, setLayers] = useState<ExteriorLayerVisibility>(DEFAULT_EXTERIOR_LAYERS);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activePopover, setActivePopover] = useState<ActivePopover>('none');
  const [autoRotate, setAutoRotate] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activePreset, setActivePreset] = useState<CameraPresetId>('hero');
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('perspective');

  // SketchUp Section Plane State
  const [sectionAxis, setSectionAxis] = useState<SectionAxis>('off');
  const [sectionPosM, setSectionPosM] = useState<number>(6.2);
  const [sectionFlipped, setSectionFlipped] = useState(false);
  const [showDatumLines, setShowDatumLines] = useState(true);

  // SunCalc Shadows State
  const initialSolar = presetToSolarParams(config.lightingPreset);
  const [sunMonth, setSunMonth] = useState<number>(initialSolar.month);
  const [sunHour, setSunHour] = useState<number>(initialSolar.hour);
  const [shadowsEnabled, setShadowsEnabled] = useState(true);

  // Tape Measure State
  const [measureActive, setMeasureActive] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<THREE.Vector3[]>([]);
  const [measureDistanceM, setMeasureDistanceM] = useState<number | null>(null);

  // Cinematic Drone Mode State
  const [filmMode,setFilmMode]=useState<FilmMode>('normal_architectural');
  const filmRef=useRef<ReturnType<typeof createArrivalFilm>|null>(null);
  const timelineRef=useRef<HTMLInputElement>(null);
  const [controlsIdle,setControlsIdle]=useState(false);
  const [cinematicOpen, setCinematicOpen] = useState(false);
  const [cinematicPlaying, setCinematicPlaying] = useState(true);
  const [cinematicShotIdx, setCinematicShotIdx] = useState(0);
  const [cinematicSpeed, setCinematicSpeed] = useState<0.5 | 1 | 1.5>(1);
  const [letterboxOn, setLetterboxOn] = useState(true);
  const [recordingWebm, setRecordingWebm] = useState(false);

  const [fps] = useState<number>(60);
  const fpsRef = useRef<number>(60);
  const fpsSpanRef = useRef<HTMLSpanElement | null>(null);
  const [pushPullActive, setPushPullActive] = useState(false);
  const [paintBucketActive, setPaintBucketActive] = useState(false);
  const [paintBrushColor, setPaintBrushColor] = useState<string>(PAINT_BUCKET_SWATCHES[0]!.hex);
  const [paintOverrides, setPaintOverrides] = useState<Record<string, string>>({});
  const [pushPullOffsets, setPushPullOffsets] = useState<Record<string, number>>({});
  const [d5StudioOpen, setD5StudioOpen] = useState(false);
  const splineCacheRef = useRef<{ radiusM: number; heightM: number; curves: THREE.CatmullRomCurve3[] } | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Stage X + Z3: Prompt-Driven Exterior Editor (Gemini 4 Hydrogen) & AI Photoreal Render (Nano Banana 2.1)
  const [aiFacadeOpen, setAiFacadeOpen] = useState(false);
  const [aiFacadePrompt, setAiFacadePrompt] = useState(
    'Clad podium in warm travertine stone, add circular colonnade piers, vertical bronze fins, and sky gardens every 4 floors',
  );
  const [isApplyingAiFacade, setIsApplyingAiFacade] = useState(false);
  const [aiFacadeNotes, setAiFacadeNotes] = useState<{
    text: string;
    changes?: readonly string[];
    model?: string;
    error?: string;
  } | null>(null);
  const [exteriorEditSpec, setExteriorEditSpec] = useState<ExteriorInstructionSpec | undefined>(
    () => building.metadata?.exteriorEditSpec,
  );
  const [exteriorUndoStack, setExteriorUndoStack] = useState<
    Array<{ instruction: string; summary: string; prevSpec?: ExteriorInstructionSpec; nextSpec: ExteriorInstructionSpec }>
  >([]);
  const [exteriorRedoStack, setExteriorRedoStack] = useState<
    Array<{ instruction: string; summary: string; prevSpec?: ExteriorInstructionSpec; nextSpec: ExteriorInstructionSpec }>
  >([]);

  const [aiPhotorealOpen, setAiPhotorealOpen] = useState(false);
  const [aiPhotorealBeforeUrl, setAiPhotorealBeforeUrl] = useState<string | null>(null);
  const [aiPhotorealAfterUrl, setAiPhotorealAfterUrl] = useState<string | null>(null);
  const [isRenderingAiPhotoreal, setIsRenderingAiPhotoreal] = useState(false);
  const [aiPhotorealMood, setAiPhotorealMood] = useState<PhotorealMoodId>('golden_hour');
  const [aiPhotorealMeta, setAiPhotorealMeta] = useState<{ model?: string; latencyMs?: number; caption?: string; error?: string | null }>({});
  const [bounds, setBounds] = useState<ExteriorBuildingBounds>({
    widthM: 18,
    depthM: 14,
    heightM: 15,
    radiusM: 12,
    floorCount: building.floors.length,
    floorLevels: [],
  });

  // Sync project metadata config when switching projects
  useEffect(() => {
    const nextCfg = createDefaultExteriorFacadeConfig(building.metadata?.exteriorFacadeConfig);
    setConfig(nextCfg);
    const solar = presetToSolarParams(nextCfg.lightingPreset);
    setSunMonth(solar.month);
    setSunHour(solar.hour);
  }, [building.id, building.metadata?.exteriorFacadeConfig]);

  const reraStatement = useMemo(
    () => withAreaAssessment(building).metadata?.reraAreaStatement ?? computeReraAreaStatement(building),
    [building],
  );

  // Three.js refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const perspCamRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthoCamRef = useRef<THREE.OrthographicCamera | null>(null);
  const activeCamRef = useRef<THREE.PerspectiveCamera | THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const sunRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiRef = useRef<THREE.HemisphereLight | null>(null);
  const skySystemRef = useRef<SkyEnvironmentHandle | null>(null);
  const builtRef = useRef<BuiltExteriorBuilding | null>(null);
  const sectionFrameRef = useRef<THREE.LineSegments | null>(null);
  const measureGroupRef = useRef<THREE.Group | null>(null);
  const animCancelRef = useRef<number | null>(null);
  const heroInitializedRef = useRef(false);

  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;
  const cinematicStateRef = useRef({
    open: cinematicOpen,
    playing: cinematicPlaying,
    shotIdx: cinematicShotIdx,
    speed: cinematicSpeed,
    progress: 0,
  });
  cinematicStateRef.current.open = cinematicOpen;
  cinematicStateRef.current.playing = cinematicPlaying;
  cinematicStateRef.current.shotIdx = cinematicShotIdx;
  cinematicStateRef.current.speed = cinematicSpeed;

  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const configRef = useRef(config);
  configRef.current = config;
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  // Persistent WebGL2 Renderer + Cameras + Sky + Section Wireframe
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const width = Math.max(320, host.clientWidth);
    const height = Math.max(240, host.clientHeight);

    const scene = new THREE.Scene();
    sceneRef.current = scene;

    const skySystem = createExteriorSkySystem();
    scene.add(skySystem.domeMesh);
    skySystemRef.current = skySystem;

    const perspCam = new THREE.PerspectiveCamera(42, width / height, 0.25, 450);
    perspCam.position.set(22, 17, 25);
    perspCamRef.current = perspCam;

    const frustumHalf = 18;
    const aspect = width / height;
    const orthoCam = new THREE.OrthographicCamera(
      -frustumHalf * aspect,
      frustumHalf * aspect,
      frustumHalf,
      -frustumHalf,
      -200,
      450,
    );
    orthoCam.position.copy(perspCam.position);
    orthoCamRef.current = orthoCam;
    activeCamRef.current = perspCam;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('data-testid', 'building-3d-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    host.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(perspCam, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.015;
    controls.minDistance = 5;
    controls.maxDistance = 140;
    controls.target.set(0, 6.5, 0);
    controls.update();
    controlsRef.current = controls;

    const hemi = new THREE.HemisphereLight('#DDE6F2', '#7C6E5F', 1.0);
    scene.add(hemi);
    hemiRef.current = hemi;

    const sun = new THREE.DirectionalLight('#FFD6A3', 2.45);
    sun.position.set(-32, 16, 26);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 150;
    const d = 34;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0006;
    scene.add(sun);
    scene.add(sun.target);
    sunRef.current = sun;

    // Orange SketchUp section plane wireframe indicator
    const planeGeo = new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1));
    const frameLines = new THREE.LineSegments(
      planeGeo,
      new THREE.LineBasicMaterial({ color: '#F97316', transparent: true, opacity: 0.92 }),
    );
    frameLines.visible = false;
    scene.add(frameLines);
    sectionFrameRef.current = frameLines;

    const measureGroup = new THREE.Group();
    scene.add(measureGroup);
    measureGroupRef.current = measureGroup;

    const resizeObserver = new ResizeObserver(() => {
      if (!host || !rendererRef.current || !perspCamRef.current || !orthoCamRef.current) return;
      const w = Math.max(320, host.clientWidth);
      const h = Math.max(240, host.clientHeight);
      const asp = w / h;
      perspCamRef.current.aspect = asp;
      perspCamRef.current.updateProjectionMatrix();

      const halfH = orthoCamRef.current.top;
      orthoCamRef.current.left = -halfH * asp;
      orthoCamRef.current.right = halfH * asp;
      orthoCamRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    });
    resizeObserver.observe(host);

    let rafId = 0;
    let lastTime = performance.now();
    let prevTick = performance.now();
    let frameCount = 0;
    let totalFrames = 0;
    const durations:number[]=[];
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const frameMs=now-prevTick;
      const dtSec = Math.min(0.1,frameMs / 1000);
      if(totalFrames>=10 && frameMs>0) {
        durations.push(frameMs);
        if(durations.length>120)durations.shift();
      }
      prevTick = now;

      const cam = activeCamRef.current ?? perspCam;
      if (cinematicStateRef.current.open) {
        const b = boundsRef.current;
        const shotIdx = cinematicStateRef.current.shotIdx;
        const shot = CINEMATIC_SHOTS[shotIdx] ?? CINEMATIC_SHOTS[0]!;
        const r = Math.max(12, b.radiusM);
        const h = Math.max(12, b.heightM);
        if (cinematicStateRef.current.playing) cinematicStateRef.current.progress =
          (cinematicStateRef.current.progress + dtSec / (filmRef.current ? (filmRef.current.duration) : 16) * cinematicStateRef.current.speed) % 1;
        if (
          !splineCacheRef.current ||
          splineCacheRef.current.radiusM !== r ||
          splineCacheRef.current.heightM !== h
        ) {
          splineCacheRef.current = {
            radiusM: r,
            heightM: h,
            curves: CINEMATIC_SHOTS.map(
              (s) => new THREE.CatmullRomCurve3(s.points(r, h), false, 'catmullrom', 0.45),
            ),
          };
        }
        const progress=cinematicStateRef.current.progress;
        if(timelineRef.current)timelineRef.current.value=String(progress);
        const arrival=filmRef.current?.update(progress);
        const segment=Math.min(CINEMATIC_SHOTS.length-1,Math.floor(progress*CINEMATIC_SHOTS.length));
        if(!arrival && segment!==shotIdx)setCinematicShotIdx(segment);
        const curve = splineCacheRef.current.curves[segment] ?? splineCacheRef.current.curves[0]!;
        const pos = arrival?.pos ?? curve.getPointAt(progress*CINEMATIC_SHOTS.length%1);
        const look = arrival?.look ?? shot.lookAt(h);
        perspCam.position.lerp(pos, 0.14);
        controls.target.lerp(look, 0.14);
        activeCamRef.current = perspCam;
        controls.object = perspCam;
        controls.autoRotate = false;
        controls.update();
      } else {
        controls.autoRotate = autoRotateRef.current;
        controls.autoRotateSpeed = 0.95;
        controls.update();
      }

      builtRef.current?.update?.(now / 1000);
      renderer.render(scene, cam);

      frameCount++;
      totalFrames++;
      if (now - lastTime >= 500) {
        const measured = Math.min(120, Math.round((frameCount * 1000) / (now - lastTime)));
        fpsRef.current = measured;
        if (fpsSpanRef.current) {
          fpsSpanRef.current.textContent = `${measured} FPS`;
        }
        const bStats = builtRef.current?.stats;
        const w1Metrics = {
          ...(bStats ?? {}),
          ...(bStats?.siteMetrics ?? {}),
          buildingStyleId: configRef.current.buildingStyleId ?? building.metadata?.buildingStyleId,
          film: filmRef.current?.state() ?? null,
          measuredFps: measured,
          frameSamples:durations.length,
          sampledFrames:totalFrames,
          medianFps:durations.length ? 1000/[...durations].sort((a,b)=>a-b)[Math.floor(durations.length/2)]! : 0,
          gpuDrawCalls:renderer.info.render.calls,
          fps: measured,
          floorCount: boundsRef.current.floorCount,
          heightM: boundsRef.current.heightM,
          renderMode: configRef.current.renderMode,
        };
        (window as unknown as { __STAGE_V2_BUILDING_METRICS__?: Record<string, unknown> }).__STAGE_V2_BUILDING_METRICS__ = w1Metrics;
        (window as unknown as { __STAGE_W1_BUILDING_METRICS__?: Record<string, unknown> }).__STAGE_W1_BUILDING_METRICS__ = w1Metrics;
        (window as unknown as { __BUILDING_3D_STATS__?: Record<string, unknown> }).__BUILDING_3D_STATS__ = {
          fps: measured,
          drawCalls: bStats?.drawCalls ?? renderer.info.render.calls,
          structuralPillarCount: bStats?.structuralPillarCount ?? 0,
          poolRoadOverlapCount: bStats?.siteMetrics?.poolRoadOverlapCount ?? 0,
          archetypeAppliedId: bStats?.archetypeAppliedId,
          columnShapeRendered: bStats?.columnShapeRendered,
        };
        frameCount = 0;
        lastTime = now;
      }
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      if (animCancelRef.current !== null) cancelAnimationFrame(animCancelRef.current);
      resizeObserver.disconnect();
      builtRef.current?.dispose();
      skySystem.dispose();
      planeGeo.dispose();
      (frameLines.material as THREE.Material).dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      perspCamRef.current = null;
      orthoCamRef.current = null;
      activeCamRef.current = null;
      controlsRef.current = null;
    };
  }, []);

  // SunCalc Sky Dome + Atmosphere + Shadows update
  useEffect(() => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const skySystem = skySystemRef.current;
    const sun = sunRef.current;
    const hemi = hemiRef.current;
    if (!scene || !renderer || !skySystem || !sun || !hemi) return;

    const solar = computeSolarPosition(sunMonth, sunHour, Math.max(44, bounds.radiusM * 2.4));
    const isHiddenLine = config.renderMode === 'sketchup_hidden_line';
    const isSketchUpLight = isHiddenLine || config.renderMode === 'sketchup_shaded_edges';

    skySystem.applyAtmosphere(renderer, scene, config.lightingPreset, {
      isSketchUpWhite: isHiddenLine,
      sunPosition: solar.position,
    });

    sun.position.set(...solar.position);
    sun.castShadow = shadowsEnabled && !isHiddenLine;
    sun.color.set(
      isHiddenLine
        ? '#FFFFFF'
        : config.lightingPreset === 'dusk'
          ? '#FF9E66'
          : solar.altitudeDeg < 22
            ? '#FFD29E'
            : '#FFFDF7',
    );
    sun.intensity = isHiddenLine ? 1.35 : config.lightingPreset === 'dusk' ? 1.3 : isSketchUpLight ? 1.85 : 2.5;
    hemi.color.set(isHiddenLine ? '#FFFFFF' : config.lightingPreset === 'dusk' ? '#405B8A' : '#E2EFFF');
    hemi.groundColor.set(isHiddenLine ? '#E2E8F0' : config.lightingPreset === 'dusk' ? '#1E2430' : '#857C70');
    hemi.intensity = isHiddenLine ? 1.28 : config.lightingPreset === 'dusk' ? 0.8 : 1.05;
    renderer.shadowMap.needsUpdate = true;
  }, [config.lightingPreset, config.renderMode, sunMonth, sunHour, shadowsEnabled, bounds.radiusM]);

  // Structural Exterior Building Build (only rebuilds geometry when building, wallTextureStyle, or showChajjas changes)
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (builtRef.current) {
      scene.remove(builtRef.current.group);
      builtRef.current.dispose();
      builtRef.current = null;
    }

    const built = buildExteriorBuildingGroup(building, configRef.current, {
      paintOverrides,
      pushPullOffsets,
      exteriorEditSpec,
    });
    scene.add(built.group);
    builtRef.current = built;
    setBounds(built.bounds);
    setSectionPosM(Math.round(built.bounds.heightM * 0.45 * 10) / 10);

    built.applyVisualStyleAndColors(configRef.current, layersRef.current);
    if (rendererRef.current) rendererRef.current.shadowMap.needsUpdate = true;

    if (!heroInitializedRef.current && perspCamRef.current && controlsRef.current) {
      heroInitializedRef.current = true;
      const dist = Math.max(24, built.bounds.radiusM * 2.55, built.bounds.heightM * 1.85);
      const opening = built.group.userData.courtyardDirection;
      const xSign = opening && opening.x < -1 ? -1 : 1;
      const zSign = opening && opening.z < -1 ? -1 : 1;
      perspCamRef.current.position.set(
        xSign * dist * .69,
        Math.max(built.bounds.heightM * .92, dist * (opening ? .68 : .46)),
        zSign * dist * .78,
      );
      controlsRef.current.target.set(0, Math.max(3.5, built.bounds.heightM * 0.46), 0);
      controlsRef.current.update();
    }

    const initialMetrics = {
      ...built.stats,
      ...(built.stats.siteMetrics ?? {}),
      buildingStyleId: configRef.current.buildingStyleId ?? building.metadata?.buildingStyleId,
      measuredFps: fpsRef.current,
      fps: fpsRef.current,
      floorCount: built.bounds.floorCount,
      heightM: built.bounds.heightM,
      renderMode: configRef.current.renderMode,
      archetypeAppliedId: built.stats.archetypeAppliedId,
      columnShapeRendered: built.stats.columnShapeRendered,
    };
    (window as unknown as { __STAGE_V2_BUILDING_METRICS__?: Record<string, unknown> }).__STAGE_V2_BUILDING_METRICS__ = initialMetrics;
    (window as unknown as { __STAGE_W1_BUILDING_METRICS__?: Record<string, unknown> }).__STAGE_W1_BUILDING_METRICS__ = initialMetrics;
    (window as unknown as { __BUILDING_3D_STATS__?: Record<string, unknown> }).__BUILDING_3D_STATS__ = {
      fps: fpsRef.current,
      drawCalls: built.stats.drawCalls,
      structuralPillarCount: built.stats.structuralPillarCount,
      poolRoadOverlapCount: built.stats.siteMetrics?.poolRoadOverlapCount ?? 0,
      archetypeAppliedId: built.stats.archetypeAppliedId,
      columnShapeRendered: built.stats.columnShapeRendered,
    };
  }, [
    building,
    config.wallTextureStyle,
    config.showChajjas,
    config.buildingStyleId,
    paintOverrides,
    pushPullOffsets,
    exteriorEditSpec,
  ]);

  // Fast <20ms Live Material / Style / Layer Swapper (no geometry rebuild!)
  useEffect(() => {
    const built = builtRef.current;
    if (!built) return;
    built.applyVisualStyleAndColors(config, layers);
    const isPhotoreal = config.renderMode === 'photoreal_pbr' || config.renderMode === 'realistic_pbr';
    built.tagGroups.floorLines.visible = layers.floorLines && (showDatumLines && (!isPhotoreal || sectionAxis !== 'off'));
  }, [config, layers, showDatumLines, sectionAxis]);

  // Live Section Cut & Orange Plane Indicator + Floor Datum Lines
  useEffect(() => {
    const built = builtRef.current;
    const frame = sectionFrameRef.current;
    if (!built || !frame) return;

    const sign = sectionFlipped ? 1 : -1;
    const spanW = Math.max(12, bounds.widthM + 5);
    const spanD = Math.max(12, bounds.depthM + 5);
    const spanH = Math.max(8, bounds.heightM + 3);

    if (sectionAxis === 'off') {
      const isPhotoreal = config.renderMode === 'photoreal_pbr' || config.renderMode === 'realistic_pbr';
      built.applyClippingPlanes([], layers.floorLines && showDatumLines && !isPhotoreal);
      frame.visible = false;
      if (rendererRef.current) rendererRef.current.shadowMap.needsUpdate = true;
      return;
    }

    let plane: THREE.Plane;
    frame.visible = true;
    frame.rotation.set(0, 0, 0);

    if (sectionAxis === 'z') {
      plane = new THREE.Plane(new THREE.Vector3(0, sign, 0), -sign * sectionPosM);
      frame.scale.set(spanW, spanD, 1);
      frame.rotation.x = -Math.PI / 2;
      frame.position.set(0, sectionPosM, 0);
    } else if (sectionAxis === 'x') {
      plane = new THREE.Plane(new THREE.Vector3(sign, 0, 0), -sign * sectionPosM);
      frame.scale.set(spanD, spanH, 1);
      frame.rotation.y = Math.PI / 2;
      frame.position.set(sectionPosM, bounds.heightM * 0.5, 0);
    } else {
      plane = new THREE.Plane(new THREE.Vector3(0, 0, sign), -sign * sectionPosM);
      frame.scale.set(spanW, spanH, 1);
      frame.position.set(0, bounds.heightM * 0.5, sectionPosM);
    }

    built.applyClippingPlanes([plane], showDatumLines);
    if (rendererRef.current) rendererRef.current.shadowMap.needsUpdate = true;
  }, [sectionAxis, sectionPosM, sectionFlipped, showDatumLines, bounds, building, config.renderMode, layers.floorLines]);

  // Switch between PerspectiveCamera and OrthographicCamera cleanly
  const toggleProjectionMode = useCallback(
    (forceMode?: ProjectionMode) => {
      const next: ProjectionMode = forceMode ?? (projectionMode === 'perspective' ? 'parallel' : 'perspective');
      const persp = perspCamRef.current;
      const ortho = orthoCamRef.current;
      const controls = controlsRef.current;
      const host = canvasHostRef.current;
      if (!persp || !ortho || !controls || !host) return;

      const cur = activeCamRef.current ?? persp;
      const asp = Math.max(0.4, host.clientWidth / Math.max(200, host.clientHeight));

      if (next === 'parallel') {
        const dist = Math.max(8, cur.position.distanceTo(controls.target));
        const halfH = Math.max(6, dist * Math.tan(THREE.MathUtils.degToRad(20)));
        ortho.left = -halfH * asp;
        ortho.right = halfH * asp;
        ortho.top = halfH;
        ortho.bottom = -halfH;
        ortho.zoom = 1;
        ortho.position.copy(cur.position);
        ortho.quaternion.copy(cur.quaternion);
        ortho.updateProjectionMatrix();
        activeCamRef.current = ortho;
        controls.object = ortho;
      } else {
        persp.position.copy(cur.position);
        persp.quaternion.copy(cur.quaternion);
        persp.updateProjectionMatrix();
        activeCamRef.current = persp;
        controls.object = persp;
      }
      controls.update();
      setProjectionMode(next);
    },
    [projectionMode],
  );

  // Camera Preset Animator + Zoom Extents
  const applyCameraPreset = useCallback(
    (preset: CameraPresetId) => {
      setActivePreset(preset);
      const cam = activeCamRef.current;
      const controls = controlsRef.current;
      if (!cam || !controls) return;

      const dist = Math.max(24, bounds.radiusM * 2.55, bounds.heightM * 1.85);
      const midY = Math.max(3.5, bounds.heightM * 0.46);
      let targetPos = new THREE.Vector3(dist * 0.74, Math.max(bounds.heightM * 0.92, dist * 0.46), dist * 0.78);
      let targetLook = new THREE.Vector3(0, midY, 0);

      if (preset === 'top') {
        targetPos = new THREE.Vector3(0, dist * 1.45, 0.12);
      } else if (preset === 'front') {
        targetPos = new THREE.Vector3(0, midY, dist * 1.18);
      } else if (preset === 'rear') {
        targetPos = new THREE.Vector3(0, midY, -dist * 1.18);
      } else if (preset === 'left') {
        targetPos = new THREE.Vector3(-dist * 1.18, midY, 0);
      } else if (preset === 'right') {
        targetPos = new THREE.Vector3(dist * 1.18, midY, 0);
      } else if (preset === 'street') {
        targetPos = new THREE.Vector3(dist * 0.62, 1.75, dist * 0.92);
        targetLook = new THREE.Vector3(0, Math.max(3.5, bounds.heightM * 0.36), 0);
      }

      if (animCancelRef.current !== null) cancelAnimationFrame(animCancelRef.current);
      const startPos = cam.position.clone();
      const startTarget = controls.target.clone();
      const startTime = performance.now();
      const duration = 320;

      const step = (now: number) => {
        const raw = Math.min(1, (now - startTime) / duration);
        const t = 1 - Math.pow(1 - raw, 3);
        cam.position.lerpVectors(startPos, targetPos, t);
        controls.target.lerpVectors(startTarget, targetLook, t);
        if (cam instanceof THREE.OrthographicCamera) {
          const halfH = Math.max(8, bounds.heightM * 0.75, bounds.radiusM * 0.85);
          const asp = (canvasHostRef.current?.clientWidth || 1280) / Math.max(240, canvasHostRef.current?.clientHeight || 720);
          cam.left = -halfH * asp;
          cam.right = halfH * asp;
          cam.top = halfH;
          cam.bottom = -halfH;
          cam.zoom = 1;
          cam.updateProjectionMatrix();
        }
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

  // Update 3D Tape Measure visualization
  useEffect(() => {
    const grp = measureGroupRef.current;
    if (!grp) return;
    while (grp.children.length > 0) {
      const child = grp.children.pop()!;
      if ('geometry' in child && child.geometry) (child.geometry as THREE.BufferGeometry).dispose();
      if ('material' in child && child.material) (child.material as THREE.Material).dispose();
    }
    if (measurePoints.length === 0) return;

    for (const pt of measurePoints) {
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 12, 12),
        new THREE.MeshBasicMaterial({ color: '#F59E0B', depthTest: false }),
      );
      dot.position.copy(pt);
      dot.renderOrder = 999;
      grp.add(dot);
    }

    if (measurePoints.length === 2) {
      const lineGeo = new THREE.BufferGeometry().setFromPoints([measurePoints[0]!, measurePoints[1]!]);
      const line = new THREE.Line(
        lineGeo,
        new THREE.LineBasicMaterial({ color: '#FBBF24', depthTest: false }),
      );
      line.renderOrder = 998;
      grp.add(line);
      setMeasureDistanceM(measurePoints[0]!.distanceTo(measurePoints[1]!));
    } else {
      setMeasureDistanceM(null);
    }
  }, [measurePoints]);

  // Raycast click handler for Tape Measure, SketchUp Push/Pull (P) & Paint Bucket (B)
  const resolveClickedFacadeTarget = (hit: THREE.Intersection): string | null => {
    const tagged = hit.object?.userData?.facadeElementId;
    if (typeof tagged === 'string' && tagged.length > 0) return tagged;
    // Merged geometry fallback: map world (x, y, z) hit back to closest floor wall
    const floors = building.floors.filter(f => f.floorUse !== 'ROOF' && f.floorUse !== 'BASEMENT' && f.level >= 0);
    if (floors.length === 0) return null;
    const pts = building.floors.flatMap(f => f.rooms.map(r => [r.x, r.x + r.width, r.y, r.y + r.height] as const));
    const minX = pts.length ? Math.min(...pts.map(p => p[0])) : 0;
    const maxX = pts.length ? Math.max(...pts.map(p => p[1])) : 20000;
    const minY = pts.length ? Math.min(...pts.map(p => p[2])) : 0;
    const maxY = pts.length ? Math.max(...pts.map(p => p[3])) : 20000;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const hitMmX = hit.point.x * 1000 + cx;
    const hitMmY = hit.point.z * 1000 + cy;
    const floorIdx = Math.max(0, Math.min(floors.length - 1, Math.floor(Math.max(0, hit.point.y - 0.25) / 3.0)));
    const fl = floors[floorIdx] ?? floors[0]!;
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const w of fl.walls) {
      const mx = (w.startPoint.x + w.endPoint.x) / 2;
      const my = (w.startPoint.y + w.endPoint.y) / 2;
      const d = Math.hypot(hitMmX - mx, hitMmY - my);
      if (d < bestDist) {
        bestDist = d;
        bestId = w.id;
      }
    }
    return bestId;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((!measureActive && !pushPullActive && !paintBucketActive) || e.button !== 0) return;
    const renderer = rendererRef.current;
    const cam = activeCamRef.current;
    const built = builtRef.current;
    if (!renderer || !cam || !built) return;

    const rect = renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const hits = raycaster.intersectObjects(built.group.children, true).filter(h => h.object.type === 'Mesh');
    if (hits.length === 0) return;

    const firstHit = hits[0]!;
    if (measureActive) {
      const hitPt = firstHit.point.clone();
      setMeasurePoints(prev => (prev.length >= 2 ? [hitPt] : [...prev, hitPt]));
      return;
    }

    const targetId = resolveClickedFacadeTarget(firstHit);
    if (!targetId) return;
    if (paintBucketActive) {
      setPaintOverrides(prev => ({ ...prev, [targetId]: paintBrushColor }));
      setSaveToast(`Painted facade element`);
      setTimeout(() => setSaveToast(null), 1600);
    } else if (pushPullActive) {
      const delta = e.shiftKey ? -0.15 : 0.15;
      setPushPullOffsets(prev => ({
        ...prev,
        [targetId]: Math.max(-0.1, Math.min(0.9, (prev[targetId] ?? 0) + delta)),
      }));
      setSaveToast(`Push/Pull ${delta > 0 ? '+150mm' : '-150mm'}`);
      setTimeout(() => setSaveToast(null), 1600);
    }
  };

  // Keyboard shortcuts: T (Measure), P (Push/Pull), B (Paint Bucket), Shift+Z (Zoom Extents), Esc (Clear)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) return;
      if (e.key === 'Escape') {
        if (cinematicOpen) {
          setCinematicOpen(false);
        } else if (measureActive || measurePoints.length > 0) {
          setMeasureActive(false);
          setMeasurePoints([]);
          setMeasureDistanceM(null);
        } else if (pushPullActive || paintBucketActive) {
          setPushPullActive(false);
          setPaintBucketActive(false);
        } else {
          setActivePopover('none');
        }
      } else if (e.key === 'p' || e.key === 'P') {
        if (!cinematicOpen) {
          setPushPullActive(p => !p);
          setPaintBucketActive(false);
          setMeasureActive(false);
        }
      } else if (e.key === 'b' || e.key === 'B') {
        if (!cinematicOpen) {
          setPaintBucketActive(b => !b);
          setPushPullActive(false);
          setMeasureActive(false);
        }
      } else if (e.key === 't' || e.key === 'T') {
        if (!cinematicOpen) {
          setMeasureActive(m => !m);
          setPushPullActive(false);
          setPaintBucketActive(false);
          setMeasurePoints([]);
        }
      } else if (e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        applyCameraPreset('hero');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cinematicOpen, measureActive, measurePoints.length, applyCameraPreset]);

  useEffect(()=>{
    const built=builtRef.current,scene=sceneRef.current;
    if(!cinematicOpen || !scene || !built)return;
    const parked=built.group.getObjectByName('parkingVehiclesGroup');
    const visible=parked?.visible;
    if(parked)parked.visible=false;
    const film=filmMode==='normal_architectural'?null:createArrivalFilm(scene,built,filmMode);
    filmRef.current=film;
    return ()=>{film?.dispose();filmRef.current=null;if(parked)parked.visible=visible ?? true;};
  },[cinematicOpen,filmMode,building,config.wallTextureStyle,config.showChajjas,config.buildingStyleId,paintOverrides,pushPullOffsets]);
  useEffect(()=>{
    if(!cinematicOpen)return;
    let timer:ReturnType<typeof setTimeout>;
    const wake=()=>{setControlsIdle(false);clearTimeout(timer);timer=setTimeout(()=>setControlsIdle(true),3200);};
    wake();window.addEventListener('pointermove',wake);window.addEventListener('keydown',wake);
    return ()=>{clearTimeout(timer);window.removeEventListener('pointermove',wake);window.removeEventListener('keydown',wake);};
  },[cinematicOpen]);
  // Apply shot-specific lighting in Cinematic Mode when shot includes morning/golden/dusk
  useEffect(() => {
    if (!cinematicOpen) return;
    const shot = CINEMATIC_SHOTS[cinematicShotIdx];
    if (shot?.lighting) {
      const solar = presetToSolarParams(shot.lighting);
      setConfig(prev => ({ ...prev, lightingPreset: shot.lighting! }));
      setSunMonth(solar.month);
      setSunHour(solar.hour);
    }
  }, [cinematicOpen, cinematicShotIdx]);

  useEffect(()=>{
    if(!cinematicOpen && mediaRecorderRef.current?.state==='recording')mediaRecorderRef.current.stop();
  },[cinematicOpen]);

  const startCinematicMode = () => {
    setDrawerOpen(false);
    setActivePopover('none');
    setMeasureActive(false);
    if (projectionMode !== 'perspective') toggleProjectionMode('perspective');
    cinematicStateRef.current.progress = 0;
    setCinematicShotIdx(0);
    setCinematicPlaying(true);
    setCinematicOpen(true);
  };

  const handleToggleWebmRecord = () => {
    const canvas = rendererRef.current?.domElement;
    if (!canvas) return;
    if (recordingWebm && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecordingWebm(false);
      return;
    }
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      setSaveToast('Video capture unsupported in headless browser');
      setTimeout(() => setSaveToast(null), 2200);
      return;
    }
    const stream = canvas.captureStream(30);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach(track=>track.stop());
      setRecordingWebm(false);
      const blob = new Blob(chunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(building.name || 'Building').replace(/\s+/g, '-')}-Drone-Flythrough.webm`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSaveToast('Saved Drone Fly-Through (.webm)');
      setTimeout(() => setSaveToast(null), 2400);
    };
    mediaRecorderRef.current = recorder;
    recorder.start(250);
    setRecordingWebm(true);
  };

  const applyPalette = (paletteId: ExteriorPaletteId) => {
    const p = EXTERIOR_PALETTES.find(item => item.id === paletteId);
    if (!p) return;
    setConfig(prev => ({
      ...prev,
      paletteId: p.id,
      wallTextureStyle: p.wallTextureStyle,
      primaryWallColor: p.primaryWallColor,
      accentBandColor: p.accentBandColor,
      slabTrimColor: p.slabTrimColor,
      mullionColor: p.mullionColor,
      glassTint: p.glassTint,
      roofParapetColor: p.roofParapetColor,
    }));
  };

  const applyIndianStyle = (styleId: IndianBuildingStyleId) => {
    const spec = getIndianBuildingStyleById(styleId);
    if (!spec) return;
    const facade = indianStyleToFacadeConfig(spec);
    setConfig(prev => ({
      ...prev,
      ...facade,
      buildingStyleId: spec.id,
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
      const token =
        typeof window !== 'undefined'
          ? JSON.parse(window.localStorage.getItem('argon_auth_session') || '{}')?.token
          : undefined;
      const res = await fetch(`/api/projects/${encodeURIComponent(building.projectId)}/canonical`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ building: updated }),
      });
      setSaveToast(res.ok ? 'Saved Exterior Style' : 'Updated Locally');
    } catch {
      setSaveToast('Updated Locally');
    }
    setTimeout(() => setSaveToast(null), 2200);
  };

  const captureCanvasPng = (widthPx = 1920, heightPx = 1080): { dataUrl: string; approxBytes: number } | null => {
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const cam = activeCamRef.current;
    if (!renderer || !scene || !cam) return null;

    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);
    const prevPixelRatio = renderer.getPixelRatio();
    const prevAspect = cam instanceof THREE.PerspectiveCamera ? cam.aspect : 16 / 9;

    renderer.setPixelRatio(1);
    renderer.setSize(widthPx, heightPx, false);
    if (cam instanceof THREE.PerspectiveCamera) {
      cam.aspect = widthPx / heightPx;
      cam.updateProjectionMatrix();
    }
    renderer.render(scene, cam);

    const dataUrl = renderer.domElement.toDataURL('image/png');
    const approxBytes = Math.round(((dataUrl.length - 'data:image/png;base64,'.length) * 3) / 4);

    renderer.setPixelRatio(prevPixelRatio);
    renderer.setSize(prevSize.x, prevSize.y, false);
    if (cam instanceof THREE.PerspectiveCamera) {
      cam.aspect = prevAspect;
      cam.updateProjectionMatrix();
    }
    renderer.render(scene, cam);
    return { dataUrl, approxBytes };
  };

  const handleExportHiResPng = (widthPx = 1920, heightPx = 1080) => {
    const shot = captureCanvasPng(widthPx, heightPx);
    if (!shot) return;
    const { dataUrl, approxBytes } = shot;
    (window as unknown as { __LAST_BUILDING_PNG_BYTES__?: number }).__LAST_BUILDING_PNG_BYTES__ = approxBytes;

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${(building.name || 'Building').replace(/\s+/g, '-')}-${widthPx}x${heightPx}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setSaveToast(`Exported ${widthPx}x${heightPx} PNG (${Math.round(approxBytes / 1024)} KB)`);
    setTimeout(() => setSaveToast(null), 2600);
  };

  const applyExteriorSpecToConfig = (spec: ExteriorInstructionSpec, summaryText?: string, changes?: readonly string[], modelUsed?: string) => {
    const mapTex = (m?: string): ExteriorWallTextureStyle => {
      if (m === 'travertine' || m === 'limestone_ashlar') return 'limestone_ashlar';
      if (m === 'exposed_brick' || m === 'terracotta_cladding') return 'exposed_brick';
      if (m === 'board_concrete' || m === 'unitized_glass_curtain') return 'arch_concrete';
      return 'smooth_stucco';
    };
    const glassMap: Record<string, string> = {
      solar_blue: '#6EA3C4',
      clear_low_e: '#A8D0E6',
      smoke_grey: '#64748B',
      bronze_tint: '#8D7257',
      emerald_low_e: '#5A9A84',
    };
    setExteriorEditSpec(spec);
    const nextCfg: ExteriorFacadeConfig = {
      ...config,
      wallTextureStyle: mapTex(spec.facadeMaterial),
      primaryWallColor: spec.primaryColor,
      accentBandColor: spec.accentColor,
      mullionColor: spec.frameColor,
      glassTint: glassMap[spec.glassTint] ?? config.glassTint,
      showFacadeLouvers: spec.finStyle !== 'none',
      lightingPreset: spec.lightingPreset || config.lightingPreset,
    };
    setConfig(nextCfg);
    const solar = presetToSolarParams(nextCfg.lightingPreset);
    setSunMonth(solar.month);
    setSunHour(solar.hour);
    if (summaryText) {
      setAiFacadeNotes({ text: summaryText, changes, model: modelUsed });
    }
    if (onBuildingUpdate) {
      onBuildingUpdate({
        ...building,
        metadata: {
          ...(building.metadata ?? {}),
          exteriorEditSpec: spec,
          exteriorFacadeConfig: nextCfg,
        },
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleApplyAiFacade = async (promptOverride?: string) => {
    const prompt = (promptOverride ?? aiFacadePrompt).trim();
    if (!prompt || isApplyingAiFacade) return;
    setAiFacadePrompt(prompt);
    setIsApplyingAiFacade(true);
    setAiFacadeNotes(null);
    try {
      const pid = building.projectId || building.id || 'default-building';
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/ai/edit-exterior-instructions`, {
        method: 'POST',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          instruction: prompt,
          currentExteriorSpec: exteriorEditSpec ?? building.metadata?.exteriorEditSpec,
          buildingArchetype: building.metadata?.archetypeId ?? 'residential_apartment',
          floorCount: building.floors.length,
          columnType: building.metadata?.structuralPreferences?.columnType ?? 'rectangular_rcc',
          history: exteriorUndoStack.slice(-5).map((h) => ({ instruction: h.instruction, summary: h.summary })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) throw new Error(data?.error?.message || `Exterior AI edit failed (${res.status})`);
      const nextSpec: ExteriorInstructionSpec = data.nextSpec;
      const summary = data.patch?.appliedSummary || 'Applied exterior instruction patch.';
      const changes: readonly string[] = Array.isArray(data.patch?.changeList) ? data.patch.changeList : [];
      setExteriorUndoStack((prev) => [
        ...prev.slice(-11),
        { instruction: prompt, summary, prevSpec: exteriorEditSpec, nextSpec },
      ]);
      setExteriorRedoStack([]);
      applyExteriorSpecToConfig(nextSpec, summary, changes, data.model || data.patch?.modelUsed);
    } catch (err) {
      setAiFacadeNotes({ text: '', error: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsApplyingAiFacade(false);
    }
  };

  const handleUndoExteriorEdit = () => {
    const last = exteriorUndoStack[exteriorUndoStack.length - 1];
    if (!last) return;
    setExteriorUndoStack((prev) => prev.slice(0, -1));
    setExteriorRedoStack((prev) => [...prev, last]);
    if (last.prevSpec) {
      applyExteriorSpecToConfig(last.prevSpec, `Reverted "${last.instruction.slice(0, 48)}"`);
    } else {
      setExteriorEditSpec(undefined);
      setAiFacadeNotes({ text: `Reverted "${last.instruction.slice(0, 48)}" to baseline exterior.` });
    }
  };

  const handleRedoExteriorEdit = () => {
    const nextItem = exteriorRedoStack[exteriorRedoStack.length - 1];
    if (!nextItem) return;
    setExteriorRedoStack((prev) => prev.slice(0, -1));
    setExteriorUndoStack((prev) => [...prev, nextItem]);
    applyExteriorSpecToConfig(nextItem.nextSpec, nextItem.summary);
  };

  const runExteriorAiPhotoreal = async (mood: PhotorealMoodId, existingBeforeUrl?: string | null) => {
    let beforeUrl = existingBeforeUrl;
    if (!beforeUrl) {
      const shot = captureCanvasPng(1280, 720);
      if (!shot) return;
      beforeUrl = shot.dataUrl;
    }
    setAiPhotorealBeforeUrl(beforeUrl);
    setAiPhotorealAfterUrl(null);
    setIsRenderingAiPhotoreal(true);
    setAiPhotorealMeta({ error: null });
    try {
      const pid = building.projectId || building.id || 'default-building';
      const b64 = beforeUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/ai/photoreal-render`, {
        method: 'POST',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          imageBase64: b64,
          mimeType: 'image/png',
          viewType: 'exterior',
          mood,
          sceneContext: `${building.name || 'Tower'} (${config.buildingStyleId || config.wallTextureStyle})`,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) throw new Error(data?.error?.message || `AI Photoreal Render failed (${res.status})`);
      setAiPhotorealAfterUrl(data.renderedDataUrl || null);
      setAiPhotorealMeta({
        model: data.model || 'gemini-nano-banana-2.1',
        latencyMs: data.latencyMs,
        caption: data.caption,
        error: null,
      });
    } catch (err) {
      setAiPhotorealMeta({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      setIsRenderingAiPhotoreal(false);
    }
  };

  const handleOpenExteriorAiPhotoreal = (moodOverride?: PhotorealMoodId) => {
    const mood = moodOverride ?? aiPhotorealMood;
    setAiPhotorealMood(mood);
    setAiPhotorealOpen(true);
    void runExteriorAiPhotoreal(mood, moodOverride ? aiPhotorealBeforeUrl : null);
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

  const sectionMin = sectionAxis === 'z' ? 0 : sectionAxis === 'x' ? -Math.ceil(bounds.widthM / 2) : -Math.ceil(bounds.depthM / 2);
  const sectionMax = sectionAxis === 'z' ? Math.ceil(bounds.heightM) : sectionAxis === 'x' ? Math.ceil(bounds.widthM / 2) : Math.ceil(bounds.depthM / 2);

  return (
    <div
      ref={containerRef}
      data-testid="3d-building-workspace"
      className={`relative w-full h-full overflow-hidden bg-slate-950 select-none ${measureActive ? 'cursor-crosshair' : ''}`}
    >
      {/* Full-Viewport 3D Exterior Canvas */}
      <div
        ref={canvasHostRef}
        onPointerDown={handleCanvasPointerDown}
        className="w-full h-full"
      />

      {/* NORMAL STUDIO HUD (Hidden cleanly when "View in Cinematic" is active) */}
      {!cinematicOpen && (
        <>
          {/* Zero-Clip Top Glassmorphic Studio & SketchUp Inspection Bar */}
          <div
            data-testid="building-top-hud"
            className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 max-w-[calc(100vw-20px)] flex flex-wrap items-center justify-between gap-1.5 z-20"
          >
            {/* Left Cluster: Colors & Facade + Telemetry */}
            <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                data-testid="building-facade-drawer-toggle"
                onClick={() => setDrawerOpen(o => !o)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold shadow-md backdrop-blur-md transition ${
                  drawerOpen
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <Palette className="w-3.5 h-3.5 shrink-0" />
                <span>Colors &amp; Facade</span>
              </button>

              <button
                type="button"
                data-testid="building-ai-style-btn"
                onClick={() => setAiFacadeOpen(o => !o)}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-bold shadow-md backdrop-blur-md transition whitespace-nowrap ${
                  aiFacadeOpen
                    ? 'bg-indigo-500 text-white border-indigo-400'
                    : 'bg-gradient-to-r from-indigo-600/90 to-sky-600/90 hover:from-indigo-500 hover:to-sky-500 text-white border-indigo-400/50'
                }`}
                title="Prompt-Driven 3D Exterior Editor (Gemini 4 Hydrogen)"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>Edit Exterior (AI)</span>
              </button>

              <button
                type="button"
                data-testid="building-floors-popover-toggle"
                onClick={() => setActivePopover(p => (p === 'floors' ? 'none' : 'floors'))}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-bold shadow-md backdrop-blur-md transition whitespace-nowrap ${
                  activePopover === 'floors'
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
                title={
                  bounds.frameTopElevationM
                    ? `Exterior shell (incl. 0.25m plinth) ${bounds.heightM}m · Structural frame grid EL +${bounds.frameTopElevationM.toFixed(2)}m (incl. terrace storey height)`
                    : 'Optimize Tower Height (1-40 Floors) & Building Archetype'
                }
              >
                <Layers className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                <span data-testid="building-height-datum">{bounds.floorCount}F · Ext {bounds.heightM}m{bounds.frameTopElevationM ? ` · Frame +${bounds.frameTopElevationM.toFixed(2)}m` : ' · Frame deferred'}</span>
              </button>

              <div
                data-testid="building-telemetry-pill"
                className="hidden 2xl:flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-slate-900/85 border border-slate-700/80 text-[11px] font-mono text-slate-200 shadow-md backdrop-blur-md"
              >
                <span className="text-emerald-300 font-semibold">
                  RERA {Math.round(reraStatement.totalReraCarpetSqft).toLocaleString()} sq ft
                </span>
                <span className="text-slate-600">·</span>
                <span ref={fpsSpanRef} data-testid="building-fps-pill" className="text-sky-300">
                  {fps} FPS
                </span>
              </div>
            </div>

            {/* Right Cluster: 4 SketchUp Visual Styles + Section/Ortho/Measure/Shadows/Tags/RERA + Cinematic */}
            <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1 min-w-0">
              {/* 4 Visual Styles Switcher */}
              <div
                data-testid="building-style-switcher"
                className="inline-flex rounded-lg bg-slate-900/90 border border-slate-700/80 p-0.5 text-[10px] font-semibold backdrop-blur-md shadow-md"
              >
                {RENDER_STYLE_OPTIONS.map(opt => {
                  const active =
                    config.renderMode === opt.id ||
                    (opt.id === 'photoreal_pbr' && config.renderMode === 'realistic_pbr') ||
                    (opt.id === 'sketchup_shaded_edges' && config.renderMode === 'sketchup_clean');
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`render-mode-${opt.id}`}
                      onClick={() => setConfig(prev => ({ ...prev, renderMode: opt.id }))}
                      className={`px-2 py-1 rounded-md transition whitespace-nowrap ${
                        active ? 'bg-amber-500 text-slate-950 font-bold' : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.short}
                    </button>
                  );
                })}
              </div>

              {/* Section Cut Popover Button */}
              <button
                type="button"
                data-testid="sketchup-section-toggle"
                onClick={() => setActivePopover(p => (p === 'section' ? 'none' : 'section'))}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  sectionAxis !== 'off' || activePopover === 'section'
                    ? 'bg-orange-500 text-slate-950 border-orange-400 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Section</span>
              </button>

              {/* Parallel (Ortho) / Perspective Projection Toggle */}
              <button
                type="button"
                data-testid="sketchup-projection-toggle"
                onClick={() => toggleProjectionMode()}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  projectionMode === 'parallel'
                    ? 'bg-sky-400 text-slate-950 border-sky-300 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{projectionMode === 'parallel' ? 'Parallel (Ortho)' : 'Perspective'}</span>
              </button>

              {/* Tape Measure Tool */}
              <button
                type="button"
                data-testid="sketchup-measure-btn"
                onClick={() => {
                  setMeasureActive(m => !m);
                  setMeasurePoints([]);
                }}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  measureActive
                    ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
                title="Tape Measure Tool (Shortcut: T)"
              >
                <Ruler className="w-3.5 h-3.5" />
                <span>Measure</span>
              </button>

              {/* Sun & Shadows Popover Button */}
              <button
                type="button"
                data-testid="sketchup-shadows-toggle"
                onClick={() => setActivePopover(p => (p === 'shadows' ? 'none' : 'shadows'))}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  activePopover === 'shadows'
                    ? 'bg-amber-500 text-slate-950 border-amber-400 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span>Sun</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>

              {/* Layer / Tag Outliner Popover Button */}
              <button
                type="button"
                data-testid="sketchup-layers-toggle"
                onClick={() => setActivePopover(p => (p === 'layers' ? 'none' : 'layers'))}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  activePopover === 'layers'
                    ? 'bg-indigo-400 text-slate-950 border-indigo-300 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Tags</span>
              </button>

              {/* RERA Statement Popover Button */}
              <button
                type="button"
                data-testid="building-rera-toggle"
                onClick={() => setActivePopover(p => (p === 'rera' ? 'none' : 'rera'))}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-[11px] font-semibold backdrop-blur-md shadow-md transition whitespace-nowrap ${
                  activePopover === 'rera'
                    ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold'
                    : 'bg-slate-900/85 text-slate-100 border-slate-700/80 hover:bg-slate-800'
                }`}
              >
                <span>RERA</span>
              </button>

              {/* Stage X 1-Click AI Photoreal Render (Nano Banana 2.1) */}
              <button
                type="button"
                data-testid="ai-photoreal-render-btn"
                onClick={() => handleOpenExteriorAiPhotoreal()}
                className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold text-[11px] shadow-md transition whitespace-nowrap"
                title="AI Photoreal Render via Gemini Nano Banana 2.1"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI Photoreal</span>
              </button>

              {/* View in Cinematic Button */}
              <button
                type="button"
                data-testid="building-cinematic-btn"
                onClick={startCinematicMode}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-600/70 text-amber-300 font-bold text-[11px] shadow-md transition whitespace-nowrap"
              >
                <Film className="w-3.5 h-3.5" />
                <span>View in Cinematic</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="p-1.5 rounded-lg bg-slate-900/85 border border-slate-700/80 text-slate-200 hover:text-white backdrop-blur-md shadow-md"
                title="Toggle Fullscreen"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Left Vertical SketchUp Tool Rail (Push/Pull P, Paint Bucket B, D5 Render Studio) */}
          <div
            data-testid="building-sketchup-rail"
            className="absolute left-3 top-[92px] z-20 flex flex-col gap-1.5 p-1.5 rounded-xl bg-slate-900/90 border border-slate-700/80 shadow-xl backdrop-blur-md"
          >
            <button
              type="button"
              data-testid="sketchup-pushpull-btn"
              onClick={() => {
                setPushPullActive(p => !p);
                setPaintBucketActive(false);
                setMeasureActive(false);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                pushPullActive
                  ? 'bg-sky-400 text-slate-950 font-bold'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
              title="SketchUp Push / Pull Wall or Column Depth (P) — Shift+Click pulls back"
            >
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              <span>Push/Pull (P)</span>
            </button>

            <button
              type="button"
              data-testid="sketchup-paint-btn"
              onClick={() => {
                setPaintBucketActive(b => !b);
                setPushPullActive(false);
                setMeasureActive(false);
              }}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                paintBucketActive
                  ? 'bg-amber-400 text-slate-950 font-bold'
                  : 'text-slate-200 hover:bg-slate-800'
              }`}
              title="SketchUp Paint Bucket Facade Cladding Tool (B)"
            >
              <Paintbrush className="w-3.5 h-3.5 shrink-0" />
              <span>Paint (B)</span>
            </button>

            {paintBucketActive && (
              <div
                data-testid="sketchup-paint-swatches"
                className="grid grid-cols-4 gap-1 p-1.5 rounded-lg bg-slate-950/95 border border-slate-700"
              >
                {PAINT_BUCKET_SWATCHES.map((sw) => (
                  <button
                    key={sw.id}
                    type="button"
                    title={sw.label}
                    onClick={() => setPaintBrushColor(sw.hex)}
                    className={`w-5 h-5 rounded border cursor-pointer ${
                      paintBrushColor === sw.hex ? 'border-white ring-2 ring-amber-400 scale-110' : 'border-white/25'
                    }`}
                    style={{ backgroundColor: sw.hex }}
                  />
                ))}
              </div>
            )}

            <button
              type="button"
              data-testid="building-d5-render-btn"
              onClick={() => setD5StudioOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-[11px] font-bold shadow cursor-pointer"
              title="Launch D5 Path-Traced & AI Photoreal Render Studio"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>D5 Studio</span>
            </button>
          </div>

          {/* Left Collapsible Facade, Wall Textures & Architectural Color Studio Drawer */}
          {drawerOpen && (
            <aside
              data-testid="building-facade-drawer"
              className="absolute top-14 left-2.5 bottom-16 w-72 max-w-[calc(100vw-20px)] z-30 overflow-y-auto rounded-xl bg-slate-900/95 border border-slate-700/85 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-3.5"
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  Facade &amp; Color Studio
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="p-1 rounded hover:bg-slate-800 text-slate-400"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Stage Z3: Building Archetype & 1-40 Floor Height Optimizer */}
              <div className="space-y-2 pb-2.5 border-b border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Building Archetype (8 Types)</div>
                <select
                  data-testid="building-archetype-select"
                  value={building.metadata?.archetypeId ?? 'residential_apartment'}
                  onChange={(e) => {
                    const archId = e.target.value as BuildingArchetypeId;
                    const archSpec = getBuildingArchetype(archId);
                    setExteriorEditSpec(archSpec.exteriorPreset);
                    onBuildingUpdate?.({
                      ...building,
                      metadata: {
                        ...(building.metadata ?? {}),
                        archetypeId: archId,
                        exteriorEditSpec: archSpec.exteriorPreset,
                        structuralPreferences: {
                          columnType: archSpec.defaultColumnType,
                          framingSystem: archSpec.recommendedFraming,
                          ...(building.metadata?.structuralPreferences ?? {}),
                        },
                      },
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-[11px] text-slate-100 font-semibold"
                >
                  {BUILDING_ARCHETYPES.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.shortName} · {a.name}
                    </option>
                  ))}
                </select>
                <FloorOptimizerControl
                  projectId={building.projectId || building.id || 'proj-demo'}
                  building={building}
                  expectedBaseRevision={expectedBaseRevision ?? building.version}
                  currentFloorCount={building.floors.filter((f) => f.level >= 1).length || building.floors.length}
                  archetypeId={building.metadata?.archetypeId}
                  staircaseStyleId={building.metadata?.staircaseStyleId}
                  columnType={building.metadata?.structuralPreferences?.columnType}
                  compact
                  onRevisionConflict={onRevisionConflict}
                  onOptimized={(res) => {
                    onBuildingUpdate?.(res.updatedBuilding, {
                      revision: res.revision,
                      canonicalHash: res.canonicalHash,
                    });
                    setSaveToast(res.summary);
                  }}
                />
              </div>

              {/* Stage W1: 24 Indian Metro Building Styles Live Switcher */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400">Indian Metro City Style (24)</div>
                <select
                  data-testid="building-style-live-select"
                  value={config.buildingStyleId ?? building.metadata?.buildingStyleId ?? ''}
                  onChange={(e) => {
                    if (e.target.value) applyIndianStyle(e.target.value as IndianBuildingStyleId);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-[11px] text-slate-100 font-semibold"
                >
                  <option value="">Default Contemporary</option>
                  {(['mumbai', 'pune', 'delhi', 'bengaluru'] as const).map((city) => (
                    <optgroup
                      key={city}
                      label={
                        city === 'mumbai'
                          ? 'Mumbai (DCPR 2034)'
                          : city === 'pune'
                            ? 'Pune (UDCPR)'
                            : city === 'delhi'
                              ? 'Delhi NCR (UBBL 2016)'
                              : 'Bengaluru (BBMP)'
                      }
                    >
                      {INDIAN_BUILDING_STYLES.filter((s) => s.city === city).map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <div className="grid grid-cols-4 gap-1">
                  {([
                    { city: 'mumbai', label: 'Mumbai', id: 'mumbai_worli_sky_tower' },
                    { city: 'pune', label: 'Pune', id: 'pune_baner_rotated_trays' },
                    { city: 'delhi', label: 'Delhi', id: 'delhi_modern_jaali' },
                    { city: 'bengaluru', label: 'Bengaluru', id: 'blr_whitefield_sky_garden' },
                  ] as const).map((q) => (
                    <button
                      key={q.city}
                      type="button"
                      data-testid={`quick-style-${q.city}`}
                      onClick={() => applyIndianStyle(q.id)}
                      className={`px-1.5 py-1 rounded border text-[10px] font-semibold truncate ${
                        (config.buildingStyleId ?? building.metadata?.buildingStyleId) === q.id
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 6 Architectural Palettes */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400">Curated Exterior Palettes</div>
                <div className="space-y-1">
                  {EXTERIOR_PALETTES.map(p => {
                    const active = config.paletteId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        data-testid={`palette-card-${p.id}`}
                        onClick={() => applyPalette(p.id)}
                        className={`w-full flex items-center gap-2 p-1.5 rounded-lg border text-left transition ${
                          active
                            ? 'border-amber-400 bg-amber-500/15'
                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex -space-x-1 shrink-0">
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.primaryWallColor }} />
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.accentBandColor }} />
                          <span className="w-3.5 h-3.5 rounded-full border border-white/25" style={{ backgroundColor: p.glassTint }} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold truncate">{p.name}</div>
                          <div className="text-[10px] text-slate-400 truncate">{p.subtitle}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5 Procedural Wall Cladding / Plaster Finishes */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Exterior Wall Finish</div>
                <div className="grid grid-cols-2 gap-1">
                  {WALL_TEXTURE_OPTIONS.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      data-testid={`wall-texture-${t.id}`}
                      onClick={() => setConfig(prev => ({ ...prev, wallTextureStyle: t.id }))}
                      className={`px-2 py-1 rounded text-[10px] font-semibold border transition text-left truncate ${
                        config.wallTextureStyle === t.id
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                          : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 12 Curated Exterior Paint Swatches */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Architectural Wall Paint Swatches</div>
                <div className="grid grid-cols-6 gap-1.5">
                  {ARCHITECTURAL_PAINT_SWATCHES.map((sw, idx) => (
                    <button
                      key={sw.hex}
                      type="button"
                      title={sw.label}
                      data-testid={`paint-swatch-${idx}`}
                      onClick={() => setConfig(prev => ({ ...prev, primaryWallColor: sw.hex }))}
                      className={`h-6 rounded border transition ${
                        config.primaryWallColor.toLowerCase() === sw.hex.toLowerCase()
                          ? 'border-amber-400 scale-110 ring-1 ring-amber-400'
                          : 'border-white/20 hover:scale-105'
                      }`}
                      style={{ backgroundColor: sw.hex }}
                    />
                  ))}
                </div>
              </div>

              {/* Mullion Finish + Glass Tint */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Window Mullions &amp; Glazing</div>
                <div className="flex flex-wrap gap-1">
                  {MULLION_FINISHES.map(m => (
                    <button
                      key={m.hex}
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, mullionColor: m.hex }))}
                      className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${
                        config.mullionColor.toLowerCase() === m.hex.toLowerCase()
                          ? 'border-amber-400 bg-amber-500/15'
                          : 'border-slate-800 bg-slate-950/60'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full border border-white/20" style={{ backgroundColor: m.hex }} />
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-1 pt-1">
                  {GLASS_TINT_PRESETS.map((g, idx) => (
                    <button
                      key={g.hex}
                      type="button"
                      data-testid={`glass-tint-${idx}`}
                      onClick={() => setConfig(prev => ({ ...prev, glassTint: g.hex }))}
                      className={`px-1.5 py-1 rounded border text-[10px] truncate ${
                        config.glassTint.toLowerCase() === g.hex.toLowerCase()
                          ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300'
                      }`}
                    >
                      {g.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Fine Color Pickers */}
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <div className="text-[11px] font-semibold text-slate-400">Custom Surface Pickers</div>
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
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
                      className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-slate-950/70 border border-slate-800 cursor-pointer"
                    >
                      <span className="truncate">{label}</span>
                      <input
                        type="color"
                        data-testid={`swatch-${key}`}
                        value={config[key]}
                        onChange={(e) => setConfig(prev => ({ ...prev, [key]: e.target.value }))}
                        className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Facade Architectural Toggles */}
              <div className="space-y-1 pt-2 border-t border-slate-800 text-[11px]">
                {([
                  ['showChajjas', 'Window Sunshade Chajjas'],
                  ['showFacadeLouvers', 'Balcony Privacy Louvers'],
                  ['showTerraceFeatures', 'Terrace Pergola, OHT & Solar PV'],
                  ['showGroundLandscaping', 'Site Plinth, Road & Trees'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 py-0.5 cursor-pointer">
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

          {/* SketchUp Section Cut Popover */}
          {activePopover === 'section' && (
            <div
              data-testid="sketchup-section-panel"
              className="absolute top-14 right-2.5 w-80 max-w-[calc(100vw-20px)] z-30 rounded-xl bg-slate-900/95 border border-orange-500/40 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-orange-400 uppercase tracking-wider">
                  SketchUp Section Plane
                </span>
                <button type="button" onClick={() => setActivePopover('none')} className="p-0.5 text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1 text-[10px] font-bold">
                {([
                  ['off', 'Off'],
                  ['z', 'Plan Cut (Z)'],
                  ['x', 'Long (X)'],
                  ['y', 'Cross (Y)'],
                ] as const).map(([axis, label]) => (
                  <button
                    key={axis}
                    type="button"
                    data-testid={`section-axis-${axis}`}
                    onClick={() => {
                      setSectionAxis(axis);
                      if (axis === 'z') setSectionPosM(Math.round(bounds.heightM * 0.45 * 10) / 10);
                      if (axis === 'x' || axis === 'y') setSectionPosM(0);
                    }}
                    className={`py-1.5 rounded border transition ${
                      sectionAxis === axis
                        ? 'bg-orange-500 text-slate-950 border-orange-400'
                        : 'bg-slate-950/70 text-slate-300 border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {sectionAxis !== 'off' && (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <span>Cut Position</span>
                      <span className="text-orange-300 font-bold">{sectionPosM.toFixed(2)} m</span>
                    </div>
                    <input
                      type="range"
                      data-testid="section-slider"
                      min={sectionMin}
                      max={sectionMax}
                      step={0.1}
                      value={sectionPosM}
                      onChange={(e) => setSectionPosM(parseFloat(e.target.value))}
                      className="w-full accent-orange-500"
                    />
                  </div>
                  {sectionAxis === 'z' && bounds.floorLevels.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {bounds.floorLevels.map(lv => (
                        <button
                          key={lv.id}
                          type="button"
                          data-testid={`section-floor-${lv.label}`}
                          onClick={() => setSectionPosM(Math.round((lv.baseYM + 1.25) * 100) / 100)}
                          className="px-2 py-0.5 rounded bg-slate-800 hover:bg-orange-500 hover:text-slate-950 text-[10px] font-mono font-bold transition"
                        >
                          {lv.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-between pt-1 text-[11px]">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showDatumLines}
                        onChange={(e) => setShowDatumLines(e.target.checked)}
                        className="accent-orange-500"
                      />
                      <span>Floor Datum Lines</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setSectionFlipped(f => !f)}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-semibold"
                    >
                      Flip Cut Side
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* SunCalc Shadows & Presets Popover */}
          {activePopover === 'shadows' && (
            <div
              data-testid="sketchup-shadows-panel"
              className="absolute top-14 right-2.5 w-76 max-w-[calc(100vw-20px)] z-30 rounded-xl bg-slate-900/95 border border-amber-500/40 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                  Heliodon Sun &amp; Shadows
                </span>
                <button type="button" onClick={() => setActivePopover('none')} className="p-0.5 text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1 text-[10px] font-bold">
                {(['morning', 'midday', 'golden', 'dusk'] as const).map(preset => (
                  <button
                    key={preset}
                    type="button"
                    data-testid={`lighting-${preset}`}
                    onClick={() => {
                      const solar = presetToSolarParams(preset);
                      setConfig(prev => ({ ...prev, lightingPreset: preset }));
                      setSunMonth(solar.month);
                      setSunHour(solar.hour);
                    }}
                    className={`py-1 rounded border capitalize ${
                      config.lightingPreset === preset
                        ? 'bg-amber-500 text-slate-950 border-amber-400'
                        : 'bg-slate-950/70 text-slate-300 border-slate-800'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="space-y-1 text-[11px]">
                <div className="flex justify-between font-mono">
                  <span>Solar Time</span>
                  <span className="text-amber-300">
                    {Math.floor(sunHour).toString().padStart(2, '0')}:
                    {Math.round((sunHour % 1) * 60).toString().padStart(2, '0')}
                  </span>
                </div>
                <input
                  type="range"
                  data-testid="sun-hour-slider"
                  min={6}
                  max={18.5}
                  step={0.25}
                  value={sunHour}
                  onChange={(e) => setSunHour(parseFloat(e.target.value))}
                  className="w-full accent-amber-500"
                />
                <div className="flex justify-between font-mono pt-1">
                  <span>Month</span>
                  <span className="text-amber-300">{MONTHS[sunMonth - 1]}</span>
                </div>
                <input
                  type="range"
                  data-testid="sun-month-slider"
                  min={1}
                  max={12}
                  step={1}
                  value={sunMonth}
                  onChange={(e) => setSunMonth(parseInt(e.target.value, 10))}
                  className="w-full accent-amber-500"
                />
              </div>
              <label className="flex items-center gap-2 text-[11px] pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shadowsEnabled}
                  onChange={(e) => setShadowsEnabled(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>Cast Physical Building Shadows</span>
              </label>
            </div>
          )}

          {/* SketchUp Layer / Tag Outliner Popover */}
          {activePopover === 'layers' && (
            <div
              data-testid="sketchup-layers-panel"
              className="absolute top-14 right-2.5 w-68 max-w-[calc(100vw-20px)] z-30 rounded-xl bg-slate-900/95 border border-indigo-500/40 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-2"
            >
              <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                <span className="text-xs font-bold text-indigo-300 uppercase tracking-wider">
                  Model Tag Outliner
                </span>
                <button type="button" onClick={() => setActivePopover('none')} className="p-0.5 text-slate-400 hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1 text-[11px]">
                {LAYER_LABELS.map(item => (
                  <label key={item.key} className="flex items-center justify-between py-0.5 cursor-pointer">
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      data-testid={`layer-toggle-${item.key}`}
                      checked={layers[item.key]}
                      onChange={(e) =>
                        setLayers(prev => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="accent-indigo-400"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* RERA Area Statement Popover */}
          {activePopover === 'rera' && (
            <div className="absolute top-14 right-2.5 w-[420px] max-w-[calc(100vw-20px)] z-30">
              <ReraAreaStatementCard
                building={building}
                compact
                onClose={() => setActivePopover('none')}
              />
            </div>
          )}

          {/* Tape Measure Active Readout Pill */}
          {(measureActive || measureDistanceM !== null) && (
            <div
              data-testid="measure-readout"
              className="absolute bottom-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-900/95 border border-amber-400 text-xs font-mono text-amber-200 shadow-xl"
            >
              <Ruler className="w-3.5 h-3.5 text-amber-400" />
              {measureDistanceM !== null ? (
                <span className="font-bold">Distance: {formatMetersAndFeet(measureDistanceM)}</span>
              ) : (
                <span>
                  {measurePoints.length === 0
                    ? 'Click 1st 3D point on building...'
                    : 'Click 2nd 3D point to measure (Esc clears)'}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setMeasurePoints([]);
                  setMeasureDistanceM(null);
                  setMeasureActive(false);
                }}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Bottom Camera Preset & Export Dock */}
          <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-20px)]">
            <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 px-2 py-1 rounded-xl bg-slate-900/90 border border-slate-700/80 shadow-xl backdrop-blur-md text-[11px] font-semibold">
              <Camera className="w-3.5 h-3.5 text-amber-400 mx-0.5 hidden sm:block" />
              {([
                ['hero', 'Iso 3/4'],
                ['top', 'Top'],
                ['front', 'Front'],
                ['rear', 'Rear'],
                ['left', 'Left'],
                ['right', 'Right'],
                ['street', 'Street Eye'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  data-testid={`camera-preset-${id}`}
                  onClick={() => applyCameraPreset(id)}
                  className={`px-2 py-1 rounded-lg transition ${
                    activePreset === id
                      ? 'bg-amber-500 text-slate-950 font-bold'
                      : 'text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}

              <button
                type="button"
                data-testid="camera-zoom-extents"
                onClick={() => applyCameraPreset('hero')}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-slate-200 hover:bg-slate-800"
                title="Zoom Extents (Shift+Z)"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>

              <div className="h-4 w-px bg-slate-700 mx-0.5" />

              <button
                type="button"
                data-testid="building-autorotate-btn"
                onClick={() => setAutoRotate(r => !r)}
                className={`flex items-center gap-1 px-2 py-1 rounded-lg transition ${
                  autoRotate ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-200 hover:bg-slate-800'
                }`}
              >
                <RotateCw className={`w-3.5 h-3.5 ${autoRotate ? 'animate-spin' : ''}`} />
                <span>Orbit</span>
              </button>

              <button
                type="button"
                data-testid="building-export-png-btn"
                onClick={() => handleExportHiResPng(1920, 1080)}
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export PNG</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* CINEMATIC ARCHITECTURAL DRONE MODE ("View in Cinematic") */}
      {cinematicOpen && (
        <div data-testid="cinematic-overlay" className="pointer-events-none absolute inset-0 z-30">
          {letterboxOn && (
            <>
              <div className="absolute top-0 left-0 right-0 h-8 bg-black/95" />
              <div className="absolute bottom-0 left-0 right-0 h-8 bg-black/95" />
            </>
          )}

          {/* Architectural Title Slate */}
          <div className="absolute top-12 left-6 text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]">
            <div className="text-[10px] uppercase tracking-[0.28em] text-amber-300 font-semibold">
              Architectural Fly-Through
            </div>
            <div className="text-lg font-bold tracking-wide">
              {building.name || 'Residential Tower'} · {bounds.floorCount} Floors ·{' '}
              {Math.round(reraStatement.totalReraCarpetSqft).toLocaleString()} sq ft RERA
            </div>
          </div>

          {/* Minimal Floating Bottom Cinematic Control Pill */}
          <div style={{opacity:controlsIdle?0:1,transition:'opacity .35s'}} className="pointer-events-auto absolute bottom-10 left-1/2 -translate-x-1/2 max-w-[calc(100vw-24px)] flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-slate-950/90 border border-slate-700/80 text-[11px] text-slate-100 shadow-2xl backdrop-blur-md">
            {([['car_arrival','Car Arrival','car'],['family_arrival','Family Arrival','family'],['normal_architectural','Architectural','normal']] as const).map(([mode,label,id])=>
              <button key={mode} aria-pressed={filmMode===mode} data-testid={'cinematic-mode-'+id} className={filmMode===mode?'text-amber-300 font-bold px-2':'px-2'} onClick={()=>{cinematicStateRef.current.progress=0;setFilmMode(mode);setCinematicPlaying(true);}}>{label}</button>)}
            <input ref={timelineRef} type="range" min="0" max=".9999" step=".001" aria-label="Film timeline" defaultValue="0" onInput={e=>{cinematicStateRef.current.progress=Number(e.currentTarget.value);}}/>
            <button
              type="button"
              data-testid="cinematic-play-toggle"
              onClick={() => setCinematicPlaying(p => !p)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold"
            >
              {cinematicPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{cinematicPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <div className="flex items-center gap-0.5">
              {CINEMATIC_SHOTS.map(s => (
                <button
                  key={s.id}
                  type="button"
                  data-testid={`cinematic-shot-${s.id}`}
                  onClick={() => {
                    setFilmMode('normal_architectural');
                    cinematicStateRef.current.progress = s.id/CINEMATIC_SHOTS.length;
                    setCinematicShotIdx(s.id);
                    setCinematicPlaying(true);
                  }}
                  className={`px-2 py-1 rounded-full font-mono text-[10px] transition ${
                    cinematicShotIdx === s.id
                      ? 'bg-slate-100 text-slate-950 font-bold'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  0{s.id + 1}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-0.5 border-l border-slate-700 pl-1.5">
              {([0.5, 1, 1.5] as const).map(spd => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setCinematicSpeed(spd)}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                    cinematicSpeed === spd ? 'bg-sky-400 text-slate-950 font-bold' : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setLetterboxOn(l => !l)}
              className={`px-2 py-1 rounded-full text-[10px] font-semibold ${
                letterboxOn ? 'bg-slate-800 text-amber-300' : 'text-slate-400'
              }`}
            >
              2.35:1
            </button>

            <button
              type="button"
              data-testid="cinematic-record-btn"
              onClick={handleToggleWebmRecord}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold ${
                recordingWebm ? 'bg-rose-500 text-white animate-pulse' : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>{recordingWebm ? 'Stop Rec' : 'Record .webm'}</span>
            </button>

            <button
              type="button"
              data-testid="cinematic-still-btn"
              onClick={() => handleExportHiResPng(3840, 2160)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold"
            >
              <Download className="w-3.5 h-3.5" />
              <span>4K Still</span>
            </button>

            <button
              type="button"
              data-testid="cinematic-exit-btn"
              onClick={() => setCinematicOpen(false)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit (Esc)</span>
            </button>
          </div>
        </div>
      )}

      {/* Save / Export Toast */}
      {saveToast && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-lg">
          {saveToast}
        </div>
      )}

      {/* Stage Z3: Floors & Archetype Optimizer Popover */}
      {activePopover === 'floors' && !cinematicOpen && (
        <div
          data-testid="building-floors-popover"
          className="absolute top-14 left-2.5 z-40 w-[min(360px,calc(100vw-20px))] rounded-xl bg-slate-900/95 border border-amber-400/40 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300 uppercase tracking-wider">
              Floor Height &amp; Archetype Optimizer (1–40F)
            </span>
            <button type="button" onClick={() => setActivePopover('none')} className="p-0.5 text-slate-400 hover:text-white">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <select
            data-testid="building-popover-archetype-select"
            value={building.metadata?.archetypeId ?? 'residential_apartment'}
            onChange={(e) => {
              const archId = e.target.value as BuildingArchetypeId;
              const archSpec = getBuildingArchetype(archId);
              setExteriorEditSpec(archSpec.exteriorPreset);
              onBuildingUpdate?.({
                ...building,
                metadata: {
                  ...(building.metadata ?? {}),
                  archetypeId: archId,
                  exteriorEditSpec: archSpec.exteriorPreset,
                  structuralPreferences: {
                    columnType: archSpec.defaultColumnType,
                    framingSystem: archSpec.recommendedFraming,
                    ...(building.metadata?.structuralPreferences ?? {}),
                  },
                },
                updatedAt: new Date().toISOString(),
              });
            }}
            className="w-full px-2 py-1.5 rounded-lg border border-slate-700 bg-slate-950 text-[11px] text-slate-100 font-semibold"
          >
            {BUILDING_ARCHETYPES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.shortName} · {a.name} ({a.liveLoadKnM2} kN/m²)
              </option>
            ))}
          </select>
          <FloorOptimizerControl
            projectId={building.projectId || building.id || 'proj-demo'}
            building={building}
            expectedBaseRevision={expectedBaseRevision ?? building.version}
            currentFloorCount={building.floors.filter((f) => f.level >= 1).length || building.floors.length}
            archetypeId={building.metadata?.archetypeId}
            staircaseStyleId={building.metadata?.staircaseStyleId}
            columnType={building.metadata?.structuralPreferences?.columnType}
            compact
            onRevisionConflict={onRevisionConflict}
            onOptimized={(res) => {
              onBuildingUpdate?.(res.updatedBuilding, {
                revision: res.revision,
                canonicalHash: res.canonicalHash,
              });
              setSaveToast(res.summary);
            }}
          />
        </div>
      )}

      {/* Stage X + Z3 Prompt-Driven 3D Exterior Instruction Editor */}
      {aiFacadeOpen && !cinematicOpen && (
        <div
          data-testid="building-exterior-instruction-panel"
          className="absolute top-14 left-2.5 z-40 w-[min(440px,calc(100vw-20px))] rounded-xl bg-slate-900/95 border border-indigo-400/40 p-3 text-slate-100 shadow-2xl backdrop-blur-md space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Edit Exterior (AI Instructions)</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 text-indigo-200 text-[9px] font-mono">
                gemini-4-hydrogen
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="building-exterior-undo-btn"
                disabled={exteriorUndoStack.length === 0}
                onClick={handleUndoExteriorEdit}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 disabled:opacity-40 cursor-pointer"
                title="Undo last AI exterior edit"
              >
                Undo
              </button>
              <button
                type="button"
                data-testid="building-exterior-redo-btn"
                disabled={exteriorRedoStack.length === 0}
                onClick={handleRedoExteriorEdit}
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-200 disabled:opacity-40 cursor-pointer"
                title="Redo exterior edit"
              >
                Redo
              </button>
              <button
                type="button"
                onClick={() => setAiFacadeOpen(false)}
                className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <textarea
            rows={2}
            data-testid="building-exterior-instruction-input"
            value={aiFacadePrompt}
            onChange={(e) => setAiFacadePrompt(e.target.value)}
            placeholder="e.g., Clad facade in warm travertine + vertical bronze fins + circular podium colonnade + sky gardens every 4 floors"
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-indigo-400"
          />

          {/* 4 Instant Architectural Prompt Chips */}
          <div className="grid grid-cols-2 gap-1">
            {[
              { label: 'Travertine + Bronze Fins', prompt: 'Clad facade in warm travertine stone with full-height vertical bronze fins and charcoal frames' },
              { label: 'Circular Podium Piers', prompt: 'Convert ground podium columns to grand circular stone colonnade piers with dusk uplighting' },
              { label: 'Sky Gardens Every 4F', prompt: 'Add double-height planted sky gardens every 4 floors with cantilevered timber balconies' },
              { label: 'Glass Curtain + Infinity Roof', prompt: 'Upgrade envelope to unitized solar-blue glass curtain wall with rooftop infinity pool crown' },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => void handleApplyAiFacade(chip.prompt)}
                disabled={isApplyingAiFacade}
                className="px-2 py-1 rounded border border-slate-700/80 bg-slate-800/80 hover:bg-slate-700 text-left text-[10px] text-slate-200 truncate cursor-pointer"
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="building-exterior-save-btn"
                onClick={() => void handleSaveFacadeStyle()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-semibold text-slate-100 cursor-pointer"
              >
                <Save className="w-3 h-3" />
                <span>Save Exterior</span>
              </button>
              <button
                type="button"
                data-testid="building-exterior-photoreal-btn"
                onClick={() => handleOpenExteriorAiPhotoreal()}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-[10px] font-semibold text-white cursor-pointer"
              >
                <Camera className="w-3 h-3" />
                <span>Render Photoreal AI</span>
              </button>
            </div>
            <button
              type="button"
              data-testid="building-ai-facade-apply-btn"
              onClick={() => void handleApplyAiFacade()}
              disabled={isApplyingAiFacade || !aiFacadePrompt.trim()}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-bold cursor-pointer disabled:opacity-50"
            >
              {isApplyingAiFacade ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              <span>Apply to 3D</span>
            </button>
          </div>

          {aiFacadeNotes && (
            <div
              data-testid="building-ai-facade-notes"
              className={`p-2 rounded-lg border text-[11px] space-y-1 ${
                aiFacadeNotes.error
                  ? 'bg-rose-950/60 border-rose-400/40 text-rose-200'
                  : 'bg-emerald-950/50 border-emerald-400/40 text-emerald-100'
              }`}
            >
              <div className="flex items-center justify-between gap-2 font-semibold">
                <span>{aiFacadeNotes.error || aiFacadeNotes.text}</span>
                {aiFacadeNotes.model && (
                  <span className="text-[9px] font-mono opacity-80">{aiFacadeNotes.model}</span>
                )}
              </div>
              {aiFacadeNotes.changes && aiFacadeNotes.changes.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-[10px] text-emerald-200/90">
                  {aiFacadeNotes.changes.map((c, idx) => (
                    <li key={idx}>{c}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage X Exterior AI Photoreal Comparison Slider Modal */}
      <AiPhotorealModal
        isOpen={aiPhotorealOpen}
        onClose={() => setAiPhotorealOpen(false)}
        viewType="exterior"
        sceneContext={`${building.name || 'Residential Tower'} · ${config.wallTextureStyle}`}
        capturedBeforeUrl={aiPhotorealBeforeUrl}
        renderedAfterUrl={aiPhotorealAfterUrl}
        isCapturing={false}
        isRendering={isRenderingAiPhotoreal}
        selectedMood={aiPhotorealMood}
        onSelectMood={setAiPhotorealMood}
        onRegenerate={(mood) => handleOpenExteriorAiPhotoreal(mood)}
        modelName={aiPhotorealMeta.model}
        latencyMs={aiPhotorealMeta.latencyMs}
        caption={aiPhotorealMeta.caption}
        errorMessage={aiPhotorealMeta.error}
      />

      {/* Stage Y D5 Real-Time Path-Traced & AI Photoreal Render Studio Modal */}
      <D5RenderStudioModal
        isOpen={d5StudioOpen}
        onClose={() => setD5StudioOpen(false)}
        viewType="exterior"
        sceneContext={`${building.name || 'Residential Tower'} · ${config.wallTextureStyle}`}
        captureSnapshot={() => captureCanvasPng(1600, 900)?.dataUrl ?? null}
        sourceScene={sceneRef.current}
        sourceCamera={activeCamRef.current}
      />
    </div>
  );
};
