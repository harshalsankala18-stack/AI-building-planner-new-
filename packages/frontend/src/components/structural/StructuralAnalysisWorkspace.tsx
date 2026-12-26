import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StiltComparison } from './StiltComparison';
import { Sparkles } from 'lucide-react';
import {
  STAIRCASE_STYLES,
  architectureGeometryHash,
  canonicalBuildingHash,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type FoundationSystemType,
  type FramingSystemId,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import {
  EngineeringAiAdvisorDrawer,
  type EngineeringAdvisorRecommendation,
} from '../shared-3d/EngineeringAiAdvisorDrawer';
import { FloorOptimizerControl } from '../shared-3d/FloorOptimizerControl';
import { MemberDiagramPanel } from './MemberDiagramPanel';
import {
  Structural3DRebarViewer,
  type DeformationModeKey,
  type MemberHoverSummary,
  type PourTimelineState,
  type StoryDeformationVectorUi,
  type Structural3DConcreteElement,
  type Structural3DModelData,
  type Structural3DRebarViewerHandle,
  type Structural3DViewMode,
} from './Structural3DRebarViewer';
import {
  StructuralMemberInspector,
  type ColumnFailureSimulationState,
  type InspectorBeamItem,
  type InspectorColumnItem,
  type InspectorFootingItem,
  type InspectorShearWallItem,
  type InspectorSlabItem,
} from './StructuralMemberInspector';
import { ArgonBadge, ArgonButton } from '../argon/ui';
import {
  FoundationSummary,
  JointDetailPanel,
  LeastMaterialPill,
  PtSavingsComparisonPill,
  SeismicSimulatorPanel,
  SfdBmdPanel,
  type Part2LeastMaterial,
  type Part2Outputs,
  type Part2SeismicResult,
  type SimDirection,
  type SimZone,
} from './Part2StructuralPanels';
import type { Part2ViewerOverlay } from './Structural3DRebarViewer';
import { authService } from '../../services/auth-service';

type CheckStatus = 'PASS' | 'WARN' | 'FAIL';
type SubViewTab = '3d-rebar' | 'heatmap' | 'diagrams' | 'bbs' | 'shear-footings' | 'sfd-bmd' | 'joints';

/** Map the workspace foundation preference onto the Part 2 designer's types. */
function part2FoundationType(pref: string): string {
  if (pref === 'isolated_pad') return 'pad_footing';
  if (pref === 'combined_strap' || pref === 'mat_raft' || pref === 'bored_pile_cap' || pref === 'piled_raft_cprf') return pref;
  return 'auto';
}

interface StoryDrift {
  storyIndex: number;
  storyName: string;
  elevationM: number;
  displacementMm: number;
  interStoryDriftMm: number;
  driftRatio: number;
  limit: number;
  torsionRatio: number;
  storyStiffnessKnMm?: number;
  seismicWeightKn: number;
  lateralForceKn: number;
  windForceKn: number;
  status: CheckStatus;
}

interface IrregularityReport {
  buildingShape: string;
  reEntrantRatioX: number;
  reEntrantRatioY: number;
  reEntrantIrregular: boolean;
  maxTorsionRatio: number;
  torsionIrregular: boolean;
  extremeTorsion: boolean;
  stiltStiffnessRatio: number;
  stiltSoftStorySafe: boolean;
  warnings: string[];
}

interface BbsSummary {
  steelDensityKgM3: number;
  concreteDensityKnM3: number;
  totalSteelKg: number;
  totalSteelMt: number;
  totalConcreteM3: number;
  steelIntensityKgM3: number;
  entries: Array<{
    barMark: string;
    memberType: string;
    memberTag: string;
    story: string;
    description: string;
    shapeCode: string;
    diameterMm: number;
    barCount: number;
    cutLengthMm: number;
    totalLengthM: number;
    unitWeightKgM: number;
    totalWeightKg: number;
  }>;
  byDiameter: Array<{
    diameterMm: number;
    label: string;
    totalLengthM: number;
    totalWeightKg: number;
    totalWeightMt: number;
  }>;
}

interface RatingPillar {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  status: 'GOOD' | 'FAIR' | 'RISK';
  details: string[];
}

interface VetoGateItem {
  id: string;
  label: string;
  passed: boolean;
  measuredValue: string;
  threshold: string;
  clause: string;
}

interface StructuralRatingScorecard {
  totalScore: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D' | 'F';
  summary: string;
  pillars: RatingPillar[];
  vetoGates?: VetoGateItem[];
  vetoFailureCount?: number;
  vetoPassed?: boolean;
  connectivityPassed?: boolean;
  readinessStatus?: 'CONSTRUCTION_READY' | 'FAILED' | 'UNVERIFIED';
  blockingFailures?: string[];
}

interface PourStageItem {
  stageIndex: number;
  stageName: string;
  floorIndex: number;
  concreteM3: number;
  steelMt: number;
  shutteringM2: number;
  cementBags: number;
  sandM3: number;
  aggregateM3: number;
  estimatedCostInr: number;
  estimatedCostUsd: number;
  embodiedCarbonTonnes: number;
  cumulativeConcreteM3: number;
  cumulativeSteelMt: number;
  cumulativeShutteringM2: number;
  cumulativeCostInr: number;
  cumulativeCostUsd: number;
  cumulativeCarbonTonnes: number;
  memberIds: string[];
}

interface CostAndCarbonSummary {
  currency: 'INR' | 'USD';
  concreteRatePerM3: number;
  steelRatePerMt: number;
  shutteringRatePerM2: number;
  concretePlacementLabourPerM3?: number;
  rebarFixingLabourPerMt?: number;
  shutteringLabourPerM2?: number;
  totalConcreteM3: number;
  totalSteelKg?: number;
  totalSteelMt: number;
  totalShutteringM2: number;
  totalCementBags: number;
  totalSandM3: number;
  totalAggregateM3: number;
  concreteMaterialInr?: number;
  steelMaterialInr?: number;
  shutteringMaterialInr?: number;
  materialCostInr?: number;
  concretePlacementLabourInr?: number;
  rebarFixingLabourInr?: number;
  shutteringLabourInr?: number;
  labourCostInr?: number;
  installedCostInr?: number;
  installedCostUsd?: number;
  totalCostInr: number;
  totalCostUsd: number;
  materialSharePct?: number;
  labourSharePct?: number;
  rateLocality?: string;
  rateEffectiveDate?: string;
  rateStatus?: string;
  rateProvenance?: Array<{
    key: string;
    label: string;
    basis: string;
    category: string;
    rateInr: number;
    unit: string;
    source: string;
    locality: string;
    effectiveDate: string;
    customOverride: boolean;
  }>;
  missingInputs?: Array<{
    field: string;
    label: string;
    unit: string;
    reason: string;
    fallbackApplied: boolean;
    fallbackRateInr: number;
  }>;
  embodiedCarbonTonnes: number;
  concreteCarbonKgPerM3: number;
}

interface OptimizationDelta {
  ratingBefore: number;
  ratingAfter: number;
  maxDcBefore: number;
  maxDcAfter: number;
  torsionBefore: number;
  torsionAfter: number;
  costDeltaInr: number;
  costDeltaUsd: number;
  carbonDeltaTonnes: number;
  concreteDeltaM3: number;
  steelDeltaMt: number;
}

type SolveResult = {
  backend: 'pynite' | 'builtin-fea';
  revision: string;
  columnsAnalyzed: number;
  beamsAnalyzed: number;
  shearWallsAnalyzed?: number;
  designStatus: 'NOT_VERIFIED' | 'PRELIMINARY_CODE_CHECKED';
  overallStatus?: CheckStatus;
  designCode?: string;
  seismicZone?: string;
  soilType?: string;
  concreteGrade?: string;
  steelGrade?: string;
  columnType?: ColumnSectionType;
  framingSystem?: FramingSystemId;
  staircaseStyleId?: StaircaseStyleId;
  archetypeId?: BuildingArchetypeId;
  ductileAudit?: {
    strongColumnWeakBeamPassPct: number;
    jointsChecked: number;
    passedJointCount: number;
    confiningZoneLoMm: number;
    hoopSpacingMm: number;
    status: CheckStatus;
    notes: string[];
  };
  softStoreyAudit?: {
    stiltStiffnessRatio: number;
    isSoftStorey: boolean;
    magnificationApplied: number;
    status: CheckStatus;
    summary: string;
  };
  stabilityAudit?: {
    pDeltaThetaMax: number;
    pDeltaStatus: CheckStatus;
    governingLateralCase: 'SEISMIC' | 'WIND';
    maxTorsionRatio: number;
    maxDriftRatio: number;
    driftLimit: number;
  };
  foundationSummary?: {
    selectedType: FoundationSystemType;
    sbcKnM2: number;
    waterTableDepthM: number;
    maxBearingPressureKpa: number;
    maxPunchingShearDc: number;
    estimatedSettlementMm: number | null;
    totalPileCount: number;
    pileLengthM: number;
    status: CheckStatus;
    rationale: string;
    footingProfile?: 'stepped' | 'uniform' | 'sloped';
    settlementVerified?: boolean;
    padOverlapCount?: number;
  };
  staircaseDesign?: {
    staircaseStyleId: StaircaseStyleId;
    styleName: string;
    ifcStairType: string;
    effectiveSpanM: number;
    waistSlabMm: number;
    mainSteel: string;
    distSteel: string;
    stringerSpec: string;
    factoredMomentKnMPerM: number;
    shearDc: number;
    status: CheckStatus;
  };
  ptFramingSummary?: {
    enabled: boolean;
    ptBeamCount: number;
    totalStrandCount: number;
    totalTendonForceKn: number;
    concreteSavedPct: number;
    steelReductionPct: number;
    slabReductionMm: number;
    governingStandard: 'IS_1343_2012';
  };
  ptComparison?: {
    enabled: boolean;
    stresses?: { stressesPass: boolean };
    comparisonVsConventionalRcc?: {
      concreteSavingsPct: number;
      steelSavingsPct: number;
      floorDepthReductionMm: number;
      costDeltaInr?: number;
    };
  };
  consultantDrawingPack?: Record<string, any>;
  cityCode?: string;
  codeRegime?: string;
  totalHeightM?: number;
  windGlobalDriftRatio?: number;
  verticalEquilibriumErrorPct?: number;
  footingBottomVarianceMm?: number;
  tallBuildingAudit?: {
    isTallBuilding: boolean;
    exteriorLateralSharePct: number;
    planAspectRatioLtBt: number;
    torsionalPeriodRatio: number;
    wallTransferInZoneIVOrV: boolean;
    windTunnelRequired: boolean;
    is16172CouplersRequired: boolean;
    concretePuddlingRequired: boolean;
    differentialShorteningMm: number;
  };
  regionalEnvelope?: {
    city: string;
    cityLabel: string;
    codeRegime: string;
    heightM: number;
    highRiseTriggered: boolean;
    reviewRoute: string;
    is16700InScope: boolean;
    windTunnelRequired: boolean;
    is16172CouplersRequired: boolean;
    refugeSchedule?: {
      refugeRequired: boolean;
      refugeHabitableFloors: number[];
      fireCheckRequired: boolean;
      fireCheckLevelsM: number[];
    };
    coastalDurability?: {
      isCoastal: boolean;
      exposureClass: string;
      minConcreteGrade: string;
      minCoverColumnMm: number;
      minCoverBeamMm: number;
    };
  };
  elasticModulusMpa?: number;
  concreteDensityKnM3?: number;
  steelDensityKgM3?: number;
  masonryDensityKnM3?: number;
  slabThicknessMm?: number;
  shearWallThicknessMm?: number;
  basicWindSpeedMs?: number;
  sbcKnM2?: number;
  baseShearKn?: number;
  windBaseShearKn?: number;
  seismicWeightKn?: number;
  seismicCoeffAh?: number;
  maxDriftRatio?: number;
  maxDcRatio?: number;
  concreteM3?: number;
  steelMt?: number;
  boundsMm?: { minX: number; maxX: number; minY: number; maxY: number };
  coordinationIssues?: string[];
  connectivityAudit?: {
    supportPaths?: {
      checkedColumns: number;
      rootedColumns: number;
      checkedBeams: number;
      issues: Array<{ floorIndex: number; memberId: string; reason: string }>;
      crossingsWithoutNode: Array<{ floorIndex: number; first: string; second: string }>;
    };
    connected: boolean;
    status: 'PASS' | 'FAIL';
    affectedFloors: number[];
    unresolvedLoadPath: string | null;
    floors: Array<{
      floorIndex: number;
      storyName: string;
      floorUse?: string;
      columnCount: number;
      beamCount: number;
      shearWallCount?: number;
      connected: boolean;
      verified?: boolean;
      framingStatus?: 'CONNECTED' | 'DISCONNECTED' | 'UNVERIFIED_EMPTY_LEVEL' | 'INTENTIONALLY_UNFRAMED';
      framingReason?: string;
      componentSizes: number[];
      isolatedColumnTags: string[];
    }>;
  };
  columns?: Array<InspectorColumnItem & { xMm: number; yMm: number }>;
  beams?: Array<InspectorBeamItem & { startMm: [number, number]; endMm: [number, number] }>;
  slabs?: InspectorSlabItem[];
  shearWalls?: Array<InspectorShearWallItem & { startMm?: [number, number]; endMm?: [number, number] }>;
  stories?: StoryDrift[];
  footings?: Array<InspectorFootingItem & { xMm: number; yMm: number }>;
  irregularity?: IrregularityReport;
  bbs?: BbsSummary;
  structural3dModel?: Structural3DModelData;
  structuralRating?: StructuralRatingScorecard;
  beforeRating?: StructuralRatingScorecard;
  selectedCandidate?: { name: string; rating: number; shearWallThicknessMm: number };
  pourStages?: PourStageItem[];
  costAndCarbon?: CostAndCarbonSummary;
  deformationModes?: Record<'GRAVITY' | 'EQX' | 'EQY' | 'WIND', StoryDeformationVectorUi[]>;
  optimizationDelta?: OptimizationDelta;
  concreteDeltaM3?: number;
  steelDeltaMt?: number;
  optimizedCount?: number;
  previousMaxDc?: number;
  updatedBuilding?: Building;
  architectureGeometryHash?: string;
  part2?: Part2Outputs;
  leastMaterial?: Part2LeastMaterial;
  recommendation?: string;
  cases: Array<{
    id: string;
    normalizedFreeResidual: number;
    nodes: Array<{ id: string; displacement: number[]; reactions: number[] }>;
    members: Array<{ id: string; lengthMm: number; startForces: number[]; endForces: number[] }>;
  }>;
};

function dcColor(dc: number): string {
  if (dc > 1.0) return '#DC2626';
  if (dc >= 0.85) return '#F59E0B';
  return '#10B981';
}

function statusBadgeVariant(status?: CheckStatus): 'pass' | 'warn' | 'error' | 'neutral' {
  if (status === 'PASS') return 'pass';
  if (status === 'WARN') return 'warn';
  if (status === 'FAIL') return 'error';
  return 'neutral';
}

export function StructuralAnalysisWorkspace({
  projectId,
  building,
  activeFloorId,
  onActiveFloorChange,
  expectedBaseRevision,
  onBuildingUpdate,
  onRevisionConflict,
  onOpenDetailingInCad,
}: {
  projectId: string;
  building?: Building;
  activeFloorId?: string;
  onActiveFloorChange?: (floorId: string) => void;
  expectedBaseRevision?: number;
  onBuildingUpdate?: (
    updated: Building,
    meta?: { revision?: number; canonicalHash?: string },
  ) => void;
  onRevisionConflict?: (conflict: {
    expectedBaseRevision?: number;
    currentRevision?: number;
    currentHash?: string;
    currentBuilding?: Building;
  }) => void;
  onOpenDetailingInCad?: () => void;
}) {
  // Engineering Controls
  const [designCode, setDesignCode] = useState('IS_456_2000');
  const [cityCode, setCityCode] = useState<'mumbai' | 'delhi' | 'chennai' | 'pune' | 'india_nbc'>('india_nbc');
  const [codeRegime, setCodeRegime] = useState<'STATE_BYELAW_NBC_2016' | 'NBCS_2026_SP7'>('STATE_BYELAW_NBC_2016');
  const [solverBackend, setSolverBackend] = useState('auto');
  const [columnType, setColumnType] = useState<ColumnSectionType>(
    building?.metadata?.structuralPreferences?.columnType ?? 'rectangular_rcc',
  );
  const [framingSystem, setFramingSystem] = useState<FramingSystemId>(
    building?.metadata?.structuralPreferences?.framingSystem ?? 'smrf',
  );
  const [floorBeamSystem, setFloorBeamSystem] = useState<'conventional_rcc' | 'post_tensioned_is1343'>(
    (building?.metadata?.structuralPreferences?.framingSystem ?? 'smrf') === 'pt_long_span'
      ? 'post_tensioned_is1343'
      : 'conventional_rcc',
  );
  const [columnCoreTier, setColumnCoreTier] = useState<
    'confined_multilink_rcc' | 'double_layer_inner_core_rcc' | 'composite_central_steel_core'
  >(
    building?.metadata?.structuralPreferences?.columnType === 'composite_src' ||
      building?.metadata?.structuralPreferences?.columnType === 'composite_cfst'
      ? 'composite_central_steel_core'
      : 'confined_multilink_rcc',
  );
  const [foundationPreference, setFoundationPreference] = useState<'auto' | FoundationSystemType>(
    building?.metadata?.structuralPreferences?.foundationPreference ?? 'auto',
  );
  const [footingProfile, setFootingProfile] = useState<'stepped' | 'uniform' | 'sloped'>(
    building?.metadata?.structuralPreferences?.footingProfile ?? 'stepped',
  );
  const [waterTableDepthM, setWaterTableDepthM] = useState(
    building?.metadata?.structuralPreferences?.waterTableDepthM ?? 6.0,
  );
  const [concreteGrade, setConcreteGrade] = useState(
    building?.metadata?.structuralPreferences?.concreteGrade ?? 'M30',
  );
  const [steelGrade, setSteelGrade] = useState(
    building?.metadata?.structuralPreferences?.steelGrade ?? 'Fe500',
  );
  const [concreteDensityKnM3, setConcreteDensityKnM3] = useState(25.0);
  const [steelDensityKgM3, setSteelDensityKgM3] = useState(7850);
  const [masonryDensityKnM3, setMasonryDensityKnM3] = useState(20.0);
  const [slabThicknessMm, setSlabThicknessMm] = useState<number>();
  const [shearWallThicknessMm, setShearWallThicknessMm] = useState<number>();
  const [clearCoverBeamMm, setClearCoverBeamMm] = useState(30);
  const [clearCoverColumnMm, setClearCoverColumnMm] = useState(40);
  const [clearCoverFootingMm, setClearCoverFootingMm] = useState(50);

  const [seismicZone, setSeismicZone] = useState('III');
  const [soilType, setSoilType] = useState('II');
  const [importanceFactor, setImportanceFactor] = useState(1.0);
  const [responseReductionFactor, setResponseReductionFactor] = useState(5.0);
  const [liveLoadKnM2, setLiveLoadKnM2] = useState(2.0);
  const [floorFinishKnM2, setFloorFinishKnM2] = useState(1.5);
  const [basicWindSpeedMs, setBasicWindSpeedMs] = useState(39);
  const [sbcKnM2, setSbcKnM2] = useState(200);

  // Cost Rate Controls (Stage P + Phase C Labour)
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [concreteRatePerM3, setConcreteRatePerM3] = useState(7200);
  const [steelRatePerMt, setSteelRatePerMt] = useState(68000);
  const [shutteringRatePerM2, setShutteringRatePerM2] = useState(650);
  const [concretePlacementLabourPerM3, setConcretePlacementLabourPerM3] = useState<number | null>(1150);
  const [rebarFixingLabourPerMt, setRebarFixingLabourPerMt] = useState<number | null>(12500);
  const [shutteringLabourPerM2, setShutteringLabourPerM2] = useState<number | null>(320);

  // Flagship Studio UI States
  const [result, setResult] = useState<SolveResult | null>(null);
  const [subView, setSubView] = useState<SubViewTab>('3d-rebar');
  const [view3dMode, setView3dMode] = useState<Structural3DViewMode>('concrete');
  const [inputsDrawerOpen, setInputsDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showScorecardPopover, setShowScorecardPopover] = useState(false);
  const sortedBuildingFloors = useMemo(
    () => [...(building?.floors ?? [])].sort((a, b) => a.level - b.level),
    [building?.floors],
  );
  const syncedFloorIdx = useMemo(() => {
    if (!activeFloorId) return -1;
    return sortedBuildingFloors.findIndex(f => f.id === activeFloorId);
  }, [sortedBuildingFloors, activeFloorId]);

  const [storySliceLimit, setStorySliceLimit] = useState<'all' | number>('all');
  const [selectedFloorIdx, setSelectedFloorIdx] = useState<number>(() => (syncedFloorIdx >= 0 ? syncedFloorIdx : 0));

  useEffect(() => {
    if (syncedFloorIdx >= 0) {
      setSelectedFloorIdx(syncedFloorIdx);
    }
  }, [syncedFloorIdx]);
  const [caseIndex, setCaseIndex] = useState(0);
  const [selectedElement, setSelectedElement] = useState<Structural3DConcreteElement | null>(null);
  const [isolateCage, setIsolateCage] = useState(false);
  const [bbsFilterType, setBbsFilterType] = useState<string>('ALL');
  const [showSavingsCard, setShowSavingsCard] = useState(false);
  const [optimizeNote, setOptimizeNote] = useState('');
  const [cadBridgeNote, setCadBridgeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Seismic Shake Simulator
  const [seismicSimOpen, setSeismicSimOpen] = useState(false);
  const [deformationMode, setDeformationMode] = useState<DeformationModeKey>('NONE');
  const [seismicPlaying, setSeismicPlaying] = useState(false);
  const [seismicExaggeration, setSeismicExaggeration] = useState(45);

  // 4D Pour Sequence Simulator
  const [pour4dOpen, setPour4dOpen] = useState(false);
  const [pourStageIdx, setPourStageIdx] = useState(0);
  const [pourPhase, setPourPhase] = useState<'REBAR' | 'SHUTTERING' | 'CONCRETE'>('CONCRETE');
  const [pourPlaying, setPourPlaying] = useState(false);

  // What-If Column Failure Simulation
  const [columnFailureSim, setColumnFailureSim] = useState<ColumnFailureSimulationState | null>(null);
  const [simulatingFailure, setSimulatingFailure] = useState(false);

  // Stage X: AI Structural Engineer Advisor (Gemini 4 Hydrogen)
  const [aiAdvisorOpen, setAiAdvisorOpen] = useState(false);
  const [aiAdvisorBusy, setAiAdvisorBusy] = useState(false);
  const [aiAdvisorError, setAiAdvisorError] = useState<string | null>(null);
  const [aiAdvisorData, setAiAdvisorData] = useState<{
    healthSummary: string;
    riskStatus: string;
    recommendations: readonly EngineeringAdvisorRecommendation[];
    answer: string;
    model: string;
  } | null>(null);

  // Part 2: least-material optimiser, Maharashtra seismic simulator and X-ray rebar cage
  const [leastMaterialNote, setLeastMaterialNote] = useState('');
  const [p2SimOpen, setP2SimOpen] = useState(false);
  const [p2SimBusy, setP2SimBusy] = useState(false);
  const [p2Scenario, setP2Scenario] = useState<{ zone: SimZone; magnitude: number; direction: SimDirection }>({ zone: 'III', magnitude: 6.5, direction: 'EQX+0.3EQY' });
  const [p2SimResult, setP2SimResult] = useState<Part2SeismicResult | null>(null);
  const [p2UpgradeNote, setP2UpgradeNote] = useState('');
  const [rebarCage, setRebarCage] = useState<Part2ViewerOverlay['rebarCage']>(null);
  const sourceHash = useMemo(() => building && canonicalBuildingHash(building), [building]);
  const geometryHash = useMemo(() => (building ? architectureGeometryHash(building) : ''), [building]);

  const viewerRef = useRef<Structural3DRebarViewerHandle | null>(null);
  const effectiveProjectId = projectId && projectId !== 'new' ? projectId : (building?.projectId || 'proj-demo-canonical');
  const endpoint = '/api/projects/' + encodeURIComponent(effectiveProjectId) + '/structural/';
  const abortRef = useRef<AbortController | null>(null);
  const skipVersionRef = useRef<number | null>(null);

  // Keyboard shortcuts: F to toggle fullscreen, Escape to close fullscreen/inspector
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setIsFullscreen(prev => !prev);
      } else if (e.key === 'Escape') {
        if (selectedElement) setSelectedElement(null);
        else if (isFullscreen) setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen, selectedElement]);

  // 4D Pour Auto-Play interval
  useEffect(() => {
    if (!pour4dOpen || !pourPlaying || !result?.pourStages?.length) return;
    const totalStages = result.pourStages.length;
    const timer = window.setInterval(() => {
      setPourPhase(prevPhase => {
        if (prevPhase === 'REBAR') return 'SHUTTERING';
        if (prevPhase === 'SHUTTERING') return 'CONCRETE';
        setPourStageIdx(prevIdx => {
          if (prevIdx + 1 >= totalStages) {
            setPourPlaying(false);
            return prevIdx;
          }
          return prevIdx + 1;
        });
        return 'REBAR';
      });
    }, 950);
    return () => window.clearInterval(timer);
  }, [pour4dOpen, pourPlaying, result?.pourStages]);

  const buildRequestPayload = useCallback(
    (includeBuilding = true) => ({
      designCode,
      cityCode,
      codeRegime,
      seismicZone,
      soilType,
      concreteGrade,
      steelGrade,
      columnType,
      columnCoreTier,
      framingSystem,
      floorBeamSystem,
      foundationPreference,
      footingProfile,
      waterTableDepthM,
      archetypeId: building?.metadata?.archetypeId,
      staircaseStyleId: building?.metadata?.staircaseStyleId,
      concreteDensityKnM3,
      steelDensityKgM3,
      masonryDensityKnM3,
      slabThicknessMm,
      shearWallThicknessMm,
      clearCoverBeamMm,
      clearCoverColumnMm,
      clearCoverFootingMm,
      liveLoadKnM2,
      floorFinishKnM2,
      importanceFactor,
      responseReductionFactor,
      basicWindSpeedMs,
      sbcKnM2,
      foundationType: part2FoundationType(foundationPreference),
      concreteRatePerM3,
      steelRatePerMt,
      shutteringRatePerM2,
      concretePlacementLabourPerM3,
      rebarFixingLabourPerMt,
      shutteringLabourPerM2,
      currency,
      solverBackend,
      expectedBaseRevision: expectedBaseRevision ?? building?.version,
      ...(includeBuilding && building ? { building } : {}),
    }),
    [
      designCode, cityCode, codeRegime, seismicZone, soilType, concreteGrade, steelGrade,
      columnType, columnCoreTier, framingSystem, floorBeamSystem, foundationPreference, footingProfile, waterTableDepthM,
      concreteDensityKnM3, steelDensityKgM3, masonryDensityKnM3,
      slabThicknessMm, shearWallThicknessMm, clearCoverBeamMm, clearCoverColumnMm,
      clearCoverFootingMm, liveLoadKnM2, floorFinishKnM2, importanceFactor,
      responseReductionFactor, basicWindSpeedMs, sbcKnM2,
      concreteRatePerM3, steelRatePerMt, shutteringRatePerM2,
      concretePlacementLabourPerM3, rebarFixingLabourPerMt, shutteringLabourPerM2,
      currency, expectedBaseRevision, building,
      solverBackend,
    ],
  );

  const send = useCallback(
    async (action: string, init?: RequestInit, allowSyncFallback = true): Promise<Response> => {
      const token = authService.getSession()?.token;
      const mergedHeaders = new Headers(init?.headers);
      if (token && !mergedHeaders.has('Authorization')) {
        mergedHeaders.set('Authorization', `Bearer ${token}`);
      }
      const response = await fetch(endpoint + action, {
        ...init,
        credentials: 'include',
        headers: mergedHeaders,
      });

      if (response.status === 404 && allowSyncFallback && building) {
        const bId = building.projectId || effectiveProjectId;
        await fetch('/api/projects/' + encodeURIComponent(effectiveProjectId) + '/canonical', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ building: { ...building, projectId: bId } }),
        }).catch(() => {});
        return send(action, init, false);
      }

      if (!response.ok) {
        let message = 'Structural request failed (' + response.status + ')';
        try {
          const payload = (await response.json()) as {
            error?: { message?: string };
            expectedBaseRevision?: number;
            currentRevision?: number;
            currentHash?: string;
            currentBuilding?: Building;
          };
          if (payload.error?.message) message = payload.error.message;
          if (response.status === 409) {
            onRevisionConflict?.(payload);
          }
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      return response;
    },
    [endpoint, building, effectiveProjectId, onRevisionConflict],
  );

  const runAnalysis = useCallback(
    async (collapseDrawer = false, overridePayload?: Record<string, unknown>) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setBusy(true);
      setError('');
      setColumnFailureSim(null);
      try {
        const response = await send('analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...buildRequestPayload(true), ...(overridePayload ?? {}) }),
          signal: controller.signal,
        });
        const data = (await response.json()) as SolveResult;
        if (controller.signal.aborted) return;
        setResult(data);
        if (data.concreteGrade && data.concreteGrade !== concreteGrade) {
          setConcreteGrade(data.concreteGrade);
        }
        setCaseIndex(0);
        setSelectedFloorIdx(prev =>
          syncedFloorIdx >= 0
            ? Math.min(syncedFloorIdx, Math.max(0, (data.stories?.length ?? 1) - 1))
            : Math.min(Math.max(0, prev), Math.max(0, (data.stories?.length ?? 1) - 1)),
        );
        if (collapseDrawer) setInputsDrawerOpen(false);
      } catch (e) {
        if ((e as Error)?.name === 'AbortError') return;
        setError(e instanceof Error ? e.message : 'Structural analysis failed.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    },
    [send, buildRequestPayload],
  );

  const runStructuralAiAdvisor = useCallback(
    async (question?: string) => {
      setAiAdvisorBusy(true);
      setAiAdvisorError(null);
      try {
        const governingCols = (result?.columns ?? [])
          .slice()
          .sort((a, b) => (b.dcRatio ?? 0) - (a.dcRatio ?? 0))
          .slice(0, 3)
          .map((c) => ({ id: c.id, role: 'Column', dcRatio: Number((c.dcRatio ?? 0).toFixed(3)) }));
        const governingBeams = (result?.beams ?? [])
          .slice()
          .sort((a, b) => (b.dcRatio ?? 0) - (a.dcRatio ?? 0))
          .slice(0, 3)
          .map((b) => ({ id: b.id, role: 'Beam', dcRatio: Number((b.dcRatio ?? 0).toFixed(3)) }));

        const res = await fetch(
          `/api/projects/${encodeURIComponent(effectiveProjectId)}/ai/structural-advisor`,
          {
            method: 'POST',
            credentials: 'include',
            headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              question,
              metrics: {
                bestScore: result?.structuralRating?.totalScore,
                maxDc: result?.maxDcRatio,
                concreteGrade: result?.concreteGrade ?? concreteGrade,
                steelGrade: result?.steelGrade ?? steelGrade,
                seismicZone: result?.seismicZone ?? seismicZone,
                rebarTonnageMt: result?.costAndCarbon?.totalSteelMt ?? result?.steelMt,
                concreteVolumeM3: result?.costAndCarbon?.totalConcreteM3 ?? result?.concreteM3,
                totalCostInr: result?.costAndCarbon?.totalCostInr,
                embodiedCo2Kg: result?.costAndCarbon?.embodiedCarbonTonnes
                  ? Math.round(result.costAndCarbon.embodiedCarbonTonnes * 1000)
                  : undefined,
                governingMembers: [...governingCols, ...governingBeams],
              },
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as any;
        if (!res.ok) throw new Error(data?.error?.message || `AI Structural Advisor failed (${res.status})`);
        setAiAdvisorData({
          healthSummary: data.healthSummary,
          riskStatus: data.riskStatus || 'SAFE_OPTIMIZED',
          recommendations: data.recommendations ?? [],
          answer: data.answer,
          model: data.model || 'gemini-4-hydrogen',
        });
      } catch (err) {
        setAiAdvisorError(err instanceof Error ? err.message : String(err));
      } finally {
        setAiAdvisorBusy(false);
      }
    },
    [effectiveProjectId, result, concreteGrade, steelGrade, seismicZone],
  );

  const handleApplyRecommendationFea = (rec: EngineeringAdvisorRecommendation) => {
    if (rec.suggestedConcreteGrade) {
      setConcreteGrade(rec.suggestedConcreteGrade);
      setOptimizeNote(`AI Engineering recommendation applied: Re-running real FEA at ${rec.suggestedConcreteGrade}...`);
      void runAnalysis(false, { concreteGrade: rec.suggestedConcreteGrade });
    } else {
      void optimizeSections();
    }
  };

  const prevStructuralProjectRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevStructuralProjectRef.current !== null && prevStructuralProjectRef.current !== effectiveProjectId) {
      setResult(null);
    }
    prevStructuralProjectRef.current = effectiveProjectId;
    if (skipVersionRef.current !== null && building?.version === skipVersionRef.current) {
      skipVersionRef.current = null;
      return;
    }
    void runAnalysis(false);
    return () => abortRef.current?.abort();
    // 1:1 live sync: any architectural geometry change re-derives the frame.
  }, [effectiveProjectId, building?.id, building?.version, geometryHash]);

  // X-ray rebar cage (instanced in the viewer) for the selected storey or selected member's storey.
  const cageStory = typeof storySliceLimit === 'number'
    ? Math.max(0, storySliceLimit)
    : selectedElement && selectedElement.storyIndex >= 0
      ? selectedElement.storyIndex
      : Math.min(1, Math.max(0, (result?.stories?.length ?? 1) - 1));
  useEffect(() => {
    if (!result?.part2 || view3dMode !== 'xray-rebar') return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await send('rebar-cage?story=' + cageStory);
        const data = (await res.json()) as NonNullable<Part2ViewerOverlay['rebarCage']>;
        if (!cancelled) setRebarCage(data);
      } catch {
        if (!cancelled) setRebarCage(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [result?.revision, result?.part2?.sync.architectureGeometryHash, result?.leastMaterial?.comparisonPill, result?.framingSystem, result?.columnType, view3dMode, cageStory]);

  const runLeastMaterial = async () => {
    setBusy(true);
    setError('');
    setLeastMaterialNote('');
    setP2SimResult(null);
    try {
      const response = await send('least-material', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await response.json()) as SolveResult;
      setResult(data);
      if (data.concreteGrade) setConcreteGrade(data.concreteGrade);
      setLeastMaterialNote(data.leastMaterial?.comparisonPill ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Least-material optimisation failed.');
    } finally {
      setBusy(false);
    }
  };

  const runSeismicScenario = async (scenario = p2Scenario) => {
    setP2SimBusy(true);
    setError('');
    try {
      const response = await send('seismic-simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...buildRequestPayload(true), simZone: scenario.zone, magnitude: scenario.magnitude, direction: scenario.direction }),
      });
      setP2SimResult((await response.json()) as Part2SeismicResult);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Seismic simulation failed.');
    } finally {
      setP2SimBusy(false);
    }
  };

  const upgradeForZone = async () => {
    setP2SimBusy(true);
    setError('');
    setP2UpgradeNote('');
    try {
      const response = await send('upgrade-zone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...buildRequestPayload(true), simZone: p2Scenario.zone, magnitude: p2Scenario.magnitude, direction: p2Scenario.direction }),
      });
      const data = (await response.json()) as SolveResult;
      setResult(data);
      if (data.part2?.seismic) setP2SimResult(data.part2.seismic);
      setP2UpgradeNote([data.leastMaterial?.comparisonPill, data.recommendation].filter(Boolean).join(' — '));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Structural upgrade failed.');
    } finally {
      setP2SimBusy(false);
    }
  };

  const optimizeSections = async () => {
    setBusy(true);
    setError('');
    setOptimizeNote('');
    setColumnFailureSim(null);
    try {
      const response = await send('optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await response.json()) as SolveResult;
      setResult(data);
      setInputsDrawerOpen(false);
      setOptimizeNote(
        `Optimized ${data.optimizedCount ?? 0} members — Max D/C ${(data.previousMaxDc ?? 0).toFixed(3)} -> ${(data.maxDcRatio ?? 0).toFixed(3)}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Section optimization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateBest = async () => {
    setBusy(true);
    setError('');
    setOptimizeNote('');
    setColumnFailureSim(null);
    try {
      const response = await send('generate-best', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await response.json()) as SolveResult & {
        projectRevision?: number;
        canonicalHash?: string;
      };
      setResult(data);
      setInputsDrawerOpen(false);
      setShowSavingsCard(Boolean(data.optimizationDelta));
      if (data.selectedCandidate) {
        setShearWallThicknessMm(data.selectedCandidate.shearWallThicknessMm);
      }
      if (data.updatedBuilding && onBuildingUpdate) {
        skipVersionRef.current = data.updatedBuilding.version;
        onBuildingUpdate(data.updatedBuilding, {
          revision: data.projectRevision ?? data.updatedBuilding.version,
          canonicalHash: data.canonicalHash,
        });
      }
      setOptimizeNote(
        `Best Structure ("${data.selectedCandidate?.name ?? 'Optimized'}") — Rating ${data.beforeRating?.totalScore ?? 0} -> ${data.structuralRating?.totalScore ?? 0}/100, Max D/C ${(data.maxDcRatio ?? 0).toFixed(3)}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Generate Best Structure failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateColumnFailure = async (columnId: string) => {
    setSimulatingFailure(true);
    setError('');
    try {
      const res = await send('simulate-column-failure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...buildRequestPayload(true),
          removedColumnId: columnId,
        }),
      });
      const sim = (await res.json()) as ColumnFailureSimulationState;
      setColumnFailureSim(sim);
      setSubView('3d-rebar');
      setView3dMode('utilization');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not run What-If column failure simulation.');
    } finally {
      setSimulatingFailure(false);
    }
  };

  const handleDownloadPdf = async () => {
    setBusy(true);
    setError('');
    try {
      const snapshotPngBase64 = viewerRef.current?.captureSnapshotBase64();
      const response = await send('report.pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshotPngBase64 ? { snapshotPngBase64 } : {}),
      });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'structural-dbr-report.pdf';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to download DBR PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadConstructionPdf = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await send('construction-drawings.pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'vanto-construction-drawings-s01-s04.pdf';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to download Construction Drawing Pack PDF.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadFile = async (action: 'bbs.csv' | 'detailing.dxf' | 'joints-bbs.csv', fallbackFilename: string) => {
    setBusy(true);
    setError('');
    try {
      const response = await send(action);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fallbackFilename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to download ${fallbackFilename}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDetailingInCad = async () => {
    setBusy(true);
    setError('');
    setCadBridgeNote('');
    try {
      const res = await send('open-in-cad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await res.json()) as { entityCount: number; layerCount: number };
      setCadBridgeNote(`Exported ${data.entityCount} CAD entities across ${data.layerCount} structural layers.`);
      if (onOpenDetailingInCad) onOpenDetailingInCad();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open structural detailing in CAD Editor.');
    } finally {
      setBusy(false);
    }
  };

  const memberDetailsById = useMemo<Record<string, MemberHoverSummary>>(() => {
    const map: Record<string, MemberHoverSummary> = {};
    for (const c of result?.columns ?? []) {
      map[c.id] = { headline: `${c.widthMm}×${c.depthMm}`, bars: c.bars, pourStatus: c.pourability?.status ?? 'PASS' };
    }
    for (const b of result?.beams ?? []) {
      map[b.id] = { headline: `${b.widthMm}×${b.depthMm}`, bars: b.topBottomBars, pourStatus: b.pourability?.status ?? 'PASS' };
    }
    for (const s of result?.slabs ?? []) {
      map[s.id] = { headline: `${s.panelType} t=${s.thicknessMm}`, bars: s.mainBarX, pourStatus: s.pourability?.status ?? 'PASS' };
    }
    for (const w of result?.shearWalls ?? []) {
      map[w.id] = { headline: `${w.lengthMm}×${w.thicknessMm}`, bars: w.verticalCurtain, pourStatus: w.pourability?.status ?? 'PASS' };
    }
    for (const f of result?.footings ?? []) {
      map[f.footingId] = { headline: `${f.lengthM}×${f.widthM}m`, bars: f.rebar, pourStatus: f.pourability?.status ?? 'PASS' };
    }
    return map;
  }, [result]);

  const floorOptions = useMemo(() => result?.stories?.map(s => s.storyName) ?? ['Floor 1'], [result]);
  const floorColumns = useMemo(() => (result?.columns ?? []).filter(c => c.floorIndex === selectedFloorIdx), [result, selectedFloorIdx]);
  const floorBeams = useMemo(() => (result?.beams ?? []).filter(b => b.floorIndex === selectedFloorIdx), [result, selectedFloorIdx]);
  const floorSlabs = useMemo(() => (result?.slabs ?? []).filter(s => s.floorIndex === selectedFloorIdx), [result, selectedFloorIdx]);
  const filteredBbsEntries = useMemo(() => {
    const entries = result?.bbs?.entries ?? [];
    return bbsFilterType === 'ALL' ? entries : entries.filter(e => e.memberType === bbsFilterType);
  }, [result, bbsFilterType]);

  const activeCase = result?.cases?.[caseIndex];
  const selectedMemberRef = selectedElement?.id || result?.columns?.[0]?.id || activeCase?.members?.[0]?.id || '';
  const rating = result?.structuralRating;
  const maxStoryIndex = Math.max(0, (result?.stories?.length ?? 1) - 1);
  const currentPourStage = pour4dOpen && result?.pourStages?.length
    ? result.pourStages[Math.min(pourStageIdx, result.pourStages.length - 1)]!
    : null;

  const pourTimelineProp: PourTimelineState | null = currentPourStage
    ? {
        activeStageIndex: currentPourStage.stageIndex,
        activeFloorIndex: currentPourStage.floorIndex,
        phase: pourPhase,
      }
    : null;

  const activeDeformationVectors: StoryDeformationVectorUi[] = useMemo(() => {
    if (!result?.deformationModes || deformationMode === 'NONE') return [];
    return result.deformationModes[deformationMode] ?? [];
  }, [result?.deformationModes, deformationMode]);

  const part2Overlay = useMemo<Part2ViewerOverlay | undefined>(() => {
    if (!result?.part2) return undefined;
    return {
      foundations: result.part2.canonical.foundations,
      rebarCage: view3dMode === 'xray-rebar' ? rebarCage : null,
      seismic: p2SimOpen && p2SimResult
        ? { members: p2SimResult.members, storeys: p2SimResult.storeys, direction: p2SimResult.scenario.direction, exaggeration: 60 }
        : null,
    };
  }, [result?.part2, rebarCage, view3dMode, p2SimOpen, p2SimResult]);

  const toggleSeismicSim = () => {
    setSubView('3d-rebar');
    if (seismicSimOpen) {
      setSeismicSimOpen(false);
      setSeismicPlaying(false);
      setDeformationMode('NONE');
    } else {
      setPour4dOpen(false);
      setPourPlaying(false);
      setSeismicSimOpen(true);
      setDeformationMode('EQX');
      setSeismicPlaying(true);
    }
  };

  const togglePour4d = () => {
    setSubView('3d-rebar');
    if (pour4dOpen) {
      setPour4dOpen(false);
      setPourPlaying(false);
    } else {
      setSeismicSimOpen(false);
      setSeismicPlaying(false);
      setDeformationMode('NONE');
      setPour4dOpen(true);
      setPourStageIdx(0);
      setPourPhase('REBAR');
    }
  };

  const formatMoney = (inr: number, usd: number) =>
    currency === 'USD' ? `$${usd.toLocaleString('en-US')}` : `₹${inr.toLocaleString('en-IN')}`;

  return (
    <div
      data-testid="structural-analysis-workspace"
      data-fullscreen={String(isFullscreen)}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 h-screen w-screen overflow-hidden bg-[#0B1220]'
          : 'relative h-full w-full overflow-hidden bg-[#0B1220]'
      }
    >
      {/* FULL-BLEED 3D VIEWPORT */}
      <div className="absolute inset-0">
        {result?.structural3dModel ? (
          <Structural3DRebarViewer
            ref={viewerRef}
            model={result.structural3dModel}
            concreteGrade={result.concreteGrade}
            steelGrade={result.steelGrade}
            stories={result.stories ?? [{ storyIndex: 0, storyName: 'Ground Floor' }]}
            viewMode={view3dMode}
            storySliceLimit={storySliceLimit}
            selectedMemberId={selectedElement?.id}
            isolateSelected={isolateCage}
            onToggleIsolateSelected={() => {
              const next = !isolateCage;
              setIsolateCage(next);
              if (next) {
                setSubView('3d-rebar');
                setView3dMode('xray-rebar');
              }
            }}
            onSelectElement={el => setSelectedElement(el)}
            deformationMode={deformationMode}
            deformationVectors={activeDeformationVectors}
            seismicPlaying={seismicPlaying}
            seismicExaggeration={seismicExaggeration}
            pourTimeline={pourTimelineProp}
            columnFailureSim={columnFailureSim}
            memberDetailsById={memberDetailsById}
            part2Overlay={part2Overlay}
            hideOverlayHud={subView !== '3d-rebar'}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#0B1220] text-xs text-slate-300">
            {busy ? 'Running 3D Finite Element & IS 456 Structural Analysis...' : 'Click Design Inputs to run structural analysis.'}
          </div>
        )}
      </div>

      {/* SLIM FLOATING TOP HUD + NON-OVERLAPPING SUB-RIBBON */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex flex-col gap-1.5">
      <header className="pointer-events-none flex flex-wrap items-center justify-between gap-2">
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            data-testid="structural-inputs-drawer-toggle"
            onClick={() => setInputsDrawerOpen(prev => !prev)}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold shadow-lg backdrop-blur-md transition ${
              inputsDrawerOpen
                ? 'border-amber-400 bg-[#B45309] text-white'
                : 'border-slate-700/80 bg-slate-900/85 text-slate-100 hover:bg-slate-800'
            }`}
          >
            <span>Design Inputs</span>
            <span className="text-[10px] opacity-80">{inputsDrawerOpen ? 'Hide' : 'Open'}</span>
          </button>

          <span data-testid="structural-datum-summary" className="hidden sm:inline-flex items-center rounded-full border border-slate-700/70 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-200 backdrop-blur-md">
            {result?.backend === 'pynite' ? 'PyNiteFEA 3.2.1' : '3D FEA'} · {result?.concreteGrade ?? concreteGrade}/{result?.steelGrade ?? steelGrade} · Zone {result?.seismicZone ?? seismicZone}{result?.totalHeightM ? ` · Frame EL +${result.totalHeightM.toFixed(2)}m` : ''}
          </span>

          {/* Direct 6-Column Type Quick Selector */}
          <select
            data-testid="structural-column-type-selector"
            aria-label="Column section type"
            value={columnType}
            onChange={(e) => {
              const nextCol = e.target.value as ColumnSectionType;
              const nextTier =
                nextCol === 'composite_src' || nextCol === 'composite_cfst'
                  ? 'composite_central_steel_core'
                  : columnCoreTier === 'composite_central_steel_core'
                    ? 'confined_multilink_rcc'
                    : columnCoreTier;
              setColumnType(nextCol);
              setColumnCoreTier(nextTier);
              if (building && onBuildingUpdate) {
                const updated: Building = {
                  ...building,
                  version: (building.version ?? 1) + 1,
                  metadata: {
                    ...building.metadata,
                    structuralPreferences: {
                      ...building.metadata?.structuralPreferences,
                      columnType: nextCol,
                    },
                  },
                };
                skipVersionRef.current = updated.version;
                onBuildingUpdate(updated);
              }
              void runAnalysis(false, { columnType: nextCol, columnCoreTier: nextTier });
            }}
            className="rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold text-amber-300 shadow-lg backdrop-blur-md focus:outline-none focus:border-amber-400"
          >
            <option value="rectangular_rcc">Col: Rectangular RCC</option>
            <option value="square_rcc">Col: Square RCC</option>
            <option value="circular_spiral_rcc">Col: Circular Spiral</option>
            <option value="l_t_flush_rcc">Col: Wall-Flush L/T</option>
            <option value="composite_src">Col: Composite SRC</option>
            <option value="composite_cfst">Col: Composite CFST</option>
          </select>

          {result?.columns?.length ? (
            <button
              type="button"
              data-testid="structural-inspect-column-btn"
              onClick={() => {
                const topCol = [...(result.columns ?? [])].sort((a, b) => b.dcRatio - a.dcRatio)[0];
                const hit =
                  (topCol && result.structural3dModel?.concreteElements.find(el => el.id === topCol.id)) ||
                  result.structural3dModel?.concreteElements.find(el => el.memberType === 'COLUMN');
                if (hit) setSelectedElement(hit);
              }}
              className="rounded-full border border-sky-500/50 bg-slate-900/90 px-2.5 py-1 text-[11px] font-semibold text-sky-300 hover:bg-slate-800 shadow-lg backdrop-blur-md"
              title="Inspect governing column & interactive P-M interaction diagram"
            >
              P-M Chart
            </button>
          ) : null}
          <button
            type="button"
            data-testid="structural-pt-toggle-btn"
            aria-pressed={framingSystem === 'pt_long_span'}
            onClick={() => {
              const nextFraming: FramingSystemId = framingSystem === 'pt_long_span' ? 'smrf' : 'pt_long_span';
              const nextFloorSys = nextFraming === 'pt_long_span' ? 'post_tensioned_is1343' : 'conventional_rcc';
              const nextGrade = nextFraming === 'pt_long_span' && (concreteGrade === 'M20' || concreteGrade === 'M25' || concreteGrade === 'M30') ? 'M35' : concreteGrade;
              setFramingSystem(nextFraming);
              setFloorBeamSystem(nextFloorSys);
              if (nextGrade !== concreteGrade) setConcreteGrade(nextGrade);
              void runAnalysis(false, { framingSystem: nextFraming, floorBeamSystem: nextFloorSys, concreteGrade: nextGrade });
            }}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-bold shadow-lg backdrop-blur-md transition whitespace-nowrap ${
              framingSystem === 'pt_long_span'
                ? 'border-purple-400 bg-purple-600/85 text-white'
                : 'border-slate-700/80 bg-slate-900/85 text-purple-200 hover:bg-slate-800'
            }`}
            title="Switch Floor/Beam System between Conventional RCC and Post-Tensioned (PT) IS 1343 Beams & Slabs"
          >
            {framingSystem === 'pt_long_span' ? 'PT IS 1343 ON' : 'RCC → PT Mode'}
          </button>
        </div>

        {/* Compact KPI Pill */}
        <div className="pointer-events-auto hidden md:flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-700/70 bg-slate-900/95 px-3 py-1.5 text-xs text-slate-200 backdrop-blur-md shadow-lg">
          <div className="flex items-center gap-1.5">
            <span className="text-slate-300">Base shear</span>
            <dd data-testid="kpi-base-shear" className="font-mono font-bold text-white tabular-nums">
              {result?.baseShearKn?.toFixed(1) ?? '—'}
            </dd>
            <span className="text-[10px] text-slate-400">kN</span>
          </div>
          <div className="h-3 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Steel</span>
            <dd data-testid="kpi-steel-mt" className="font-mono font-bold text-sky-300 tabular-nums">
              {result?.steelMt?.toFixed(2) ?? '—'}
            </dd>
            <span className="text-[10px] text-slate-400">MT</span>
          </div>
          <div className="h-3 w-px bg-slate-700" />
          <div className="flex items-center gap-1.5">
            <span className="text-slate-400">Drift</span>
            <span className={`font-mono font-bold tabular-nums ${result?.maxDriftRatio !== undefined && result.maxDriftRatio > 0.004 ? 'text-red-300' : 'text-slate-100'}`}>
              {result?.maxDriftRatio?.toFixed(4) ?? '—'}
            </span>
          </div>
          {result?.connectivityAudit && (() => {
            const audit = result.connectivityAudit;
            const unverifiedFloors = audit.floors.filter(f => f.framingStatus === 'UNVERIFIED_EMPTY_LEVEL');
            const unframedFloors = audit.floors.filter(f => f.framingStatus === 'INTENTIONALLY_UNFRAMED');
            const firstSplit = audit.floors.find(f => f.componentSizes.length > 1);
            const firstFramedSizes = audit.floors.find(f => f.componentSizes.length > 0)?.componentSizes.join('+') ?? '0';
            const statusText = !audit.connected
              ? unverifiedFloors.length > 0
                ? `Frame Unverified (Empty Level: ${unverifiedFloors.map(f => f.storyName).join(', ')})`
                : firstSplit
                  ? `Frame Disconnected · ${firstSplit.storyName.replace(/_PLAN$/i, '').replaceAll('_', ' ')} · ${firstSplit.componentSizes.length} groups`
                  : 'Frame Disconnected'
              : unframedFloors.length > 0
                ? `Frame Connected (${firstFramedSizes}) · Intentionally Unframed: ${unframedFloors.map(f => f.storyName).join(', ')}`
                : `Frame Connected (${firstFramedSizes})`;
            const tooltipText =
              audit.unresolvedLoadPath ??
              (unframedFloors.length > 0
                ? unframedFloors.map(f => f.framingReason).filter(Boolean).join(' | ')
                : 'Single connected structural frame per floor');
            return (
              <>
                <div className="h-3 w-px bg-slate-700" />
                <div
                  data-testid="frame-connectivity-pill"
                  className={`flex items-center gap-1 font-mono text-[10.5px] font-semibold ${
                    audit.connected ? 'text-emerald-300' : 'text-red-300'
                  }`}
                  title={tooltipText}
                >
                  <span>{statusText}</span>
                </div>
              </>
            );
          })()}
          {result?.costAndCarbon && (
            <>
              <div className="h-3 w-px bg-slate-700" />
              <div data-testid="installed-cost-status-pill" className="flex items-center gap-1.5 font-mono text-[10.5px] text-amber-200">
                <span>
                  Installed {formatMoney(result.costAndCarbon.installedCostInr ?? result.costAndCarbon.totalCostInr, result.costAndCarbon.installedCostUsd ?? result.costAndCarbon.totalCostUsd)}
                  {result.costAndCarbon.materialCostInr != null && result.costAndCarbon.labourCostInr != null
                    ? ` (Mat ₹${Math.round(result.costAndCarbon.materialCostInr).toLocaleString('en-IN')} + Lab ₹${Math.round(result.costAndCarbon.labourCostInr).toLocaleString('en-IN')})`
                    : ''}
                </span>
                <span className="text-slate-400">·</span>
                <span>{result.costAndCarbon.embodiedCarbonTonnes.toFixed(1)} tCO₂e</span>
              </div>
            </>
          )}
        </div>

        {/* Right Rating Badge + Fullscreen */}
        {(() => {
          const connectivityFailed = result?.connectivityAudit
            ? !result.connectivityAudit.connected
            : rating?.connectivityPassed === false;
          const isUnverifiedLevel =
            rating?.readinessStatus === 'UNVERIFIED' ||
            Boolean(result?.connectivityAudit?.floors.some(f => f.framingStatus === 'UNVERIFIED_EMPTY_LEVEL'));
          const isFailedRating = Boolean(connectivityFailed || isUnverifiedLevel || (rating && (!rating.vetoPassed || rating.grade === 'F' || rating.readinessStatus === 'FAILED')));
          const readinessTag = isUnverifiedLevel ? 'UNVERIFIED' : isFailedRating ? 'FAILED' : 'PASS';
          return (
        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            data-testid="structural-rating-badge"
            onClick={() => setShowScorecardPopover(prev => !prev)}
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-bold text-white shadow-lg backdrop-blur-md transition ${
              busy && !result
                ? 'border-slate-600 bg-slate-900/85'
                : isFailedRating
                  ? 'border-red-500/80 bg-red-950/90 hover:border-red-300'
                  : 'border-slate-700/80 bg-slate-900/85 hover:border-amber-400'
            }`}
          >
            {busy && !result ? (
              <span className="font-mono text-amber-200">Calculating...</span>
            ) : (
              <>
                {isFailedRating && (
                  <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    {readinessTag}
                  </span>
                )}
                <span className="font-mono text-amber-300 tabular-nums">{rating ? `Score ${rating.totalScore}/100` : 'Pending'}</span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] ${rating?.grade === 'F' ? 'bg-red-500/25 text-red-200' : 'bg-amber-500/20 text-amber-200'}`}>
                  {rating?.grade ?? '—'}
                </span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="structural-fullscreen-btn"
            onClick={() => setIsFullscreen(prev => !prev)}
            title="Toggle Fullscreen (F / Esc)"
            className="rounded-full border border-slate-700/80 bg-slate-900/85 px-3 py-1.5 text-xs font-semibold text-slate-100 shadow-lg backdrop-blur-md hover:bg-slate-800"
          >
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>

          {result?.connectivityAudit && building?.metadata?.tags?.includes('PROVISIONAL_EXISTING_PROFILE') &&
            building.metadata.areaAssessment?.parking?.coordination && rating && (
            <button type="button" aria-expanded={showScorecardPopover}
              onClick={() => {setInputsDrawerOpen(false); setShowScorecardPopover(prev=>!prev);}}
              className="rounded-full bg-teal-900 px-3 py-1.5 text-xs font-semibold text-white">Stilt layouts</button>
          )}
          {showScorecardPopover && rating && (
            <div
              data-testid="structural-scorecard-popover"
              className="absolute left-0 top-full z-40 w-[410px] max-w-full max-h-[54vh] overflow-y-auto rounded-xl border border-[#DDD6CC] bg-white p-3.5 shadow-2xl text-[#181D23]"
            >
              <div className="flex items-center justify-between border-b border-[#EAE4DB] pb-2 mb-2.5">
                <span className={`text-xs font-bold ${isFailedRating ? 'text-red-700' : ''}`}>
                  {isFailedRating ? `${readinessTag} · ` : ''}6-Pillar Scorecard ({rating.totalScore}/100 · Grade {rating.grade})
                </span>
                <button type="button" onClick={() => setShowScorecardPopover(false)} className="text-xs font-bold text-[#525866]">×</button>
              </div>
              <div className="space-y-2">
                {rating.pillars.map(p => (
                  <div key={p.key} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium">{p.label}</span>
                      <span className="font-mono font-bold tabular-nums">{p.score}/{p.maxScore}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full ${p.status === 'GOOD' ? 'bg-emerald-500' : p.status === 'FAIR' ? 'bg-amber-500' : 'bg-red-500'}`}
                        style={{ width: `${Math.round((p.score / Math.max(1, p.maxScore)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div data-testid="structural-veto-gates" className="mt-3 pt-2 border-t border-[#EAE4DB]">
                <div className="flex items-center justify-between text-[10.5px] font-bold mb-1.5">
                  <span>Hard-Fail Engineering Veto Gates</span>
                  <span className={!connectivityFailed && (rating.vetoFailureCount ?? 0) === 0 ? 'text-emerald-700' : 'text-red-700'}>
                    {rating.vetoFailureCount ?? 0}/8 Member Vetos{connectivityFailed ? ' + Connectivity FAIL' : ''}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1">
                  <div className={`flex items-center justify-between text-[10px] rounded px-2 py-1 ${connectivityFailed ? 'bg-red-50 border border-red-200' : 'bg-[#FAF8F4]'}`}>
                    <span className="truncate pr-2 font-semibold text-[#181D23]">3D Frame Connectivity &amp; Level Framing</span>
                    <span className={`font-mono font-bold shrink-0 ${connectivityFailed ? 'text-red-700' : 'text-emerald-700'}`}>
                      {connectivityFailed ? 'FAIL' : 'PASS'}
                    </span>
                  </div>
                  {rating.vetoGates?.map(v => (
                    <div key={v.id} className="flex items-center justify-between text-[10px] rounded bg-[#FAF8F4] px-2 py-1">
                      <span className="truncate pr-2 text-[#181D23]">{v.label}</span>
                      <span className={`font-mono font-bold shrink-0 ${v.passed ? 'text-emerald-700' : 'text-red-700'}`}>
                        {v.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              {result?.regionalEnvelope && (
                <div data-testid="structural-regional-envelope-card" className="mt-3 pt-2 border-t border-[#EAE4DB] text-[10.5px] text-[#525866] space-y-0.5">
                  <p className="font-bold text-[#181D23]">{result.regionalEnvelope.cityLabel} · {result.regionalEnvelope.codeRegime === 'NBCS_2026_SP7' ? 'NBCS 2026 (SP 7:2026)' : 'State Byelaw / NBC 2016'}</p>
                  <p>Route: <strong>{result.regionalEnvelope.reviewRoute}</strong></p>
                  <p>Height: <strong>{result.regionalEnvelope.heightM.toFixed(2)} m</strong> · IS 16700 (&gt;50m): <strong>{result.regionalEnvelope.is16700InScope ? 'Active' : 'Standard'}</strong> · PCC Variance: <strong>{result.footingBottomVarianceMm ?? 0} mm</strong></p>
                  {result.regionalEnvelope.refugeSchedule?.refugeRequired && (
                    <p>Refuge Hab Floors: <strong>{result.regionalEnvelope.refugeSchedule.refugeHabitableFloors.join(', ') || 'None'}</strong>{result.regionalEnvelope.refugeSchedule.fireCheckRequired ? ` · Fire-Check: ${result.regionalEnvelope.refugeSchedule.fireCheckLevelsM.join(', ')}m` : ''}</p>
                  )}
                  {result.regionalEnvelope.coastalDurability && (
                    <p>Durability ({result.regionalEnvelope.coastalDurability.exposureClass}): Min {result.regionalEnvelope.coastalDurability.minConcreteGrade} / Col Cover {result.regionalEnvelope.coastalDurability.minCoverColumnMm}mm</p>
                  )}
                </div>
              )}
              {result?.connectivityAudit && (
                <div data-testid="frame-connectivity-levels" className="mt-2 pt-2 border-t border-[#EAE4DB] text-[10px] space-y-1">
                  <p className="font-bold text-[#181D23]">Per-Level Framing Status</p>
                  {!!result.coordinationIssues?.length && (
                    <details className="text-red-800">
                      <summary>{result.coordinationIssues.length} unresolved architectural conflicts</summary>
                      {result.coordinationIssues.map((issue,i) => <p key={i}>{issue}</p>)}
                    </details>
                  )}
                  {building?.metadata?.tags?.includes('PROVISIONAL_EXISTING_PROFILE') &&
                    building.metadata.areaAssessment?.parking?.coordination && (
                    <StiltComparison
                      sourceHash={sourceHash}
                      revision={JSON.stringify([effectiveProjectId,building.version,sourceHash,result.revision,buildRequestPayload(false)])}
                      compare={(compareGrades,compareHeights,signal,compareWindows) => send('coordinate-stilt', {
                        method:'POST',signal,headers:{'Content-Type':'application/json'},
                        body:JSON.stringify({...buildRequestPayload(true),compareGrades,compareHeights,compareWindows}),
                      },false)}
                    />
                  )}
                  {result.connectivityAudit.supportPaths && (
                    <div data-testid="frame-support-paths" className="space-y-1 leading-snug">
                      <p>{result.connectivityAudit.supportPaths.rootedColumns} of {result.connectivityAudit.supportPaths.checkedColumns} columns trace to a restrained base · {result.connectivityAudit.supportPaths.checkedBeams} beams checked.</p>
                      {result.connectivityAudit.supportPaths.issues.length > 0 && (
                        <details className="text-red-800">
                          <summary className="cursor-pointer">{result.connectivityAudit.supportPaths.issues.length} support path issues</summary>
                          {result.connectivityAudit.supportPaths.issues.map((i, index) => (
                            <p key={index}>Level {i.floorIndex} · {i.memberId} · {i.reason}</p>
                          ))}
                        </details>
                      )}
                      {result.connectivityAudit.supportPaths.crossingsWithoutNode.length > 0 && (
                        <details className="text-amber-800">
                          <summary className="cursor-pointer">Review beam crossings without a shared node ({result.connectivityAudit.supportPaths.crossingsWithoutNode.length})</summary>
                          <p>These crossings provide no modelled connection. Verify the joint details and elevations.</p>
                          {result.connectivityAudit.supportPaths.crossingsWithoutNode.map(c => (
                            <p key={c.first + '/' + c.second}>Level {c.floorIndex} · {c.first} / {c.second}</p>
                          ))}
                        </details>
                      )}
                    </div>
                  )}
                  {result.connectivityAudit.floors.map(fl => (
                    <div key={fl.floorIndex} className="rounded bg-[#FAF8F4] px-2 py-1 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#181D23]">{fl.storyName} ({fl.columnCount}C / {fl.beamCount}B)</span>
                        <span
                          className={`font-mono font-bold ${
                            fl.framingStatus === 'INTENTIONALLY_UNFRAMED'
                              ? 'text-amber-700'
                              : fl.connected
                                ? 'text-emerald-700'
                                : 'text-red-700'
                          }`}
                        >
                          {fl.framingStatus ?? (fl.connected ? 'CONNECTED' : 'DISCONNECTED')}
                        </span>
                      </div>
                      {fl.framingReason && (
                        <p className="text-[9.5px] text-[#525866] leading-snug">{fl.framingReason}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {result?.irregularity && (
                <div className="mt-2 pt-2 border-t border-[#EAE4DB] text-[10.5px] text-[#525866] space-y-0.5">
                  <p>Shape: <strong>{result.irregularity.buildingShape}</strong> · Max Torsion Ratio: <strong>{result.irregularity.maxTorsionRatio}</strong></p>
                  <p>Stilt Stiffness Ratio: <strong>{result.irregularity.stiltStiffnessRatio}</strong> ({result.irregularity.stiltSoftStorySafe ? 'Safe' : 'Soft Story Risk'})</p>
                </div>
              )}
            </div>
          )}
        </div>
          );
        })()}
      </header>

      {/* FLOATING SUB-RIBBON: LEAST-MATERIAL, IS 1343 PT & COLUMN CORE REDUCTION PILLS */}
      {!inputsDrawerOpen && (result?.leastMaterial || result?.ptFramingSummary?.enabled || result?.columns?.some(c => c.crossSection?.columnDetailing?.srcCore || c.columnGroupId)) && subView === '3d-rebar' && (
        <div className="pointer-events-none flex flex-wrap items-center gap-2">
          {result?.leastMaterial ? <LeastMaterialPill lm={result.leastMaterial} /> : null}
          {result?.ptFramingSummary?.enabled ? <PtSavingsComparisonPill pt={result.ptFramingSummary} ptComparison={result.ptComparison} /> : null}
          {(() => {
            const cols = result?.columns ?? [];
            const srcCol = cols.find(c => c.crossSection?.columnDetailing?.srcCore || c.columnDetailing?.srcCore);
            const srcMeta = srcCol?.crossSection?.columnDetailing?.srcCore ?? srcCol?.columnDetailing?.srcCore;
            const groups = Array.from(new Set(cols.map(c => c.columnGroupId).filter(Boolean))).sort();
            if (!srcMeta && !groups.length) return null;
            return (
              <div
                data-testid="column-core-summary-pill"
                className="pointer-events-auto rounded-full border border-sky-400/55 bg-slate-900/90 px-3 py-1 text-[10.5px] font-bold text-sky-200 shadow-lg backdrop-blur-md whitespace-nowrap"
              >
                {srcMeta ? `SRC Steel Core · Footprint -${srcMeta.areaReductionPct}%` : columnCoreTier === 'double_layer_inner_core_rcc' ? 'Double-Layer Core RC' : 'Multi-Link Confined RC'}
                {groups.length ? ` · Groups ${groups.join('/')} Taper` : ''}
              </div>
            );
          })()}
        </div>
      )}
      </div>

      {/* COLLAPSIBLE FLOATING LEFT DESIGN INPUTS DRAWER */}
      {inputsDrawerOpen && (
        <aside
          data-testid="structural-inputs-drawer"
          className="pointer-events-auto absolute top-14 bottom-20 left-3 z-30 w-[308px] max-w-[calc(100vw-24px)] flex flex-col rounded-xl border border-[#DDD6CC] bg-white/95 shadow-2xl backdrop-blur-md overflow-hidden"
        >
          <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[#EAE4DB] bg-[#FAF8F4]">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#181D23]">
              Design Parameters & Physics
            </h2>
            <button
              type="button"
              onClick={() => setInputsDrawerOpen(false)}
              className="text-xs font-bold text-[#525866] hover:text-[#181D23]"
            >
              ×
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
            <FloorOptimizerControl
              projectId={effectiveProjectId}
              building={building}
              expectedBaseRevision={expectedBaseRevision ?? building?.version}
              currentFloorCount={Math.max(1, (building?.floors.filter(f => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'BASEMENT' && f.floorUse !== 'ROOF').length ?? 4))}
              columnType={columnType}
              onRevisionConflict={onRevisionConflict}
              onOptimized={(res) => {
                if (onBuildingUpdate && res.updatedBuilding) {
                  skipVersionRef.current = res.updatedBuilding.version;
                  onBuildingUpdate(res.updatedBuilding, {
                    revision: res.revision,
                    canonicalHash: res.canonicalHash,
                  });
                  const prefs = res.updatedBuilding.metadata?.structuralPreferences;
                  if (prefs?.columnType) setColumnType(prefs.columnType);
                  if (prefs?.framingSystem) setFramingSystem(prefs.framingSystem);
                  if (prefs?.foundationPreference) setFoundationPreference(prefs.foundationPreference);
                  if (prefs?.footingProfile) setFootingProfile(prefs.footingProfile);
                  if (prefs?.concreteGrade) setConcreteGrade(prefs.concreteGrade);
                  if (prefs?.steelGrade) setSteelGrade(prefs.steelGrade);
                  setOptimizeNote(res.summary);
                  void runAnalysis(false, {
                    columnType: prefs?.columnType ?? columnType,
                    framingSystem: prefs?.framingSystem ?? framingSystem,
                    foundationPreference: prefs?.foundationPreference ?? foundationPreference,
                    footingProfile: prefs?.footingProfile ?? footingProfile,
                    concreteGrade: prefs?.concreteGrade ?? concreteGrade,
                    steelGrade: prefs?.steelGrade ?? steelGrade,
                    building: res.updatedBuilding,
                  });
                }
              }}
            />

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Design Code
                <select value={designCode} onChange={e => setDesignCode(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                  <option value="IS_456_2000">IS 456 + 1893 + 13920</option>
                  <option value="ACI_318_19">ACI 318-19</option>
                  <option value="EUROCODE_2">Eurocode 2</option>
                </select>
              </label>
              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Solver
                <select value={solverBackend} onChange={e => setSolverBackend(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                  <option value="auto">Auto (PyNite 3.2.1)</option>
                  <option value="pynite">PyNiteFEA 3D</option>
                  <option value="builtin-fea">Built-in 3D FEA</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Floor / Beam System
                <select
                  data-testid="structural-floor-beam-system-selector"
                  value={floorBeamSystem}
                  onChange={e => {
                    const nextSys = e.target.value as 'conventional_rcc' | 'post_tensioned_is1343';
                    const nextFraming: FramingSystemId = nextSys === 'post_tensioned_is1343' ? 'pt_long_span' : 'smrf';
                    const nextG = nextSys === 'post_tensioned_is1343' && (concreteGrade === 'M20' || concreteGrade === 'M25' || concreteGrade === 'M30') ? 'M35' : concreteGrade;
                    setFloorBeamSystem(nextSys);
                    setFramingSystem(nextFraming);
                    if (nextG !== concreteGrade) setConcreteGrade(nextG);
                    void runAnalysis(false, { floorBeamSystem: nextSys, framingSystem: nextFraming, concreteGrade: nextG });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="conventional_rcc">Conventional RCC (IS 456)</option>
                  <option value="post_tensioned_is1343">Post-Tensioned (IS 1343)</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Column Core Tier
                <select
                  data-testid="structural-column-core-tier-selector"
                  value={columnCoreTier}
                  onChange={e => {
                    const nextTier = e.target.value as 'confined_multilink_rcc' | 'double_layer_inner_core_rcc' | 'composite_central_steel_core';
                    const nextCol: ColumnSectionType = nextTier === 'composite_central_steel_core' ? 'composite_src' : 'rectangular_rcc';
                    setColumnCoreTier(nextTier);
                    setColumnType(nextCol);
                    void runAnalysis(false, { columnCoreTier: nextTier, columnType: nextCol });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="confined_multilink_rcc">Confined Multi-Link RC</option>
                  <option value="double_layer_inner_core_rcc">Double-Layer Inner-Core RC</option>
                  <option value="composite_central_steel_core">Composite Central Steel Core</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Framing System
                <select
                  data-testid="structural-framing-selector"
                  value={framingSystem}
                  onChange={e => {
                    const nextF = e.target.value as FramingSystemId;
                    const nextSys = nextF === 'pt_long_span' ? 'post_tensioned_is1343' : 'conventional_rcc';
                    const nextG = nextF === 'pt_long_span' && (concreteGrade === 'M20' || concreteGrade === 'M25') ? 'M35' : concreteGrade;
                    setFramingSystem(nextF);
                    setFloorBeamSystem(nextSys);
                    if (nextG !== concreteGrade) setConcreteGrade(nextG);
                    void runAnalysis(false, { framingSystem: nextF, floorBeamSystem: nextSys, concreteGrade: nextG });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="smrf">SMRF Ductile Frame (Conv. RCC)</option>
                  <option value="dual_shear_core">Dual SMRF + Shear Core</option>
                  <option value="flat_slab_drop">Flat Slab + Drop Panels</option>
                  <option value="pt_long_span">Post-Tensioned (PT) Beams & Slabs (IS 1343)</option>
                  <option value="peb_portal_frame">PEB Steel Portal Frame</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Foundation System
                <select
                  data-testid="structural-foundation-selector"
                  value={foundationPreference}
                  onChange={e => {
                    const nextF = e.target.value as 'auto' | FoundationSystemType;
                    setFoundationPreference(nextF);
                    void runAnalysis(false, { foundationPreference: nextF });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="auto">Auto (SBC-Driven)</option>
                  <option value="isolated_pad">Isolated Pad Footings</option>
                  <option value="combined_strap">Combined / Strap Footings</option>
                  <option value="mat_raft">Mat / Raft Foundation</option>
                  <option value="piled_raft_cprf">Piled-Raft CPRF (&gt;50m IS 19117)</option>
                  <option value="bored_pile_cap">Bored Piles + Pile-Cap</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Footing Profile
                <select
                  data-testid="structural-footing-profile-selector"
                  value={footingProfile}
                  onChange={e => {
                    const nextP = e.target.value as 'stepped' | 'uniform' | 'sloped';
                    setFootingProfile(nextP);
                    void runAnalysis(false, { footingProfile: nextP });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="stepped">Stepped Pedestal (Default)</option>
                  <option value="uniform">Uniform Flat Pad</option>
                  <option value="sloped">Sloped / Haunched</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                City / Regional Envelope
                <select
                  data-testid="structural-city-envelope-selector"
                  value={cityCode}
                  onChange={e => {
                    const nextC = e.target.value as 'mumbai' | 'delhi' | 'chennai' | 'pune' | 'india_nbc';
                    setCityCode(nextC);
                    void runAnalysis(false, { cityCode: nextC });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="mumbai">Mumbai (DCPR 2034 + Reg 19(2A))</option>
                  <option value="delhi">Delhi (DDA UBBL / DFS Rule 27)</option>
                  <option value="chennai">Chennai (TNCDBR G.O. 194 — 19.50 m)</option>
                  <option value="pune">Pune (UDCPR)</option>
                  <option value="india_nbc">Pan-India baseline · city unconfirmed</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                2026 Code Regime (IS 1893:2016 Active)
                <select
                  data-testid="structural-code-regime-selector"
                  value={codeRegime}
                  onChange={e => {
                    const nextR = e.target.value as 'STATE_BYELAW_NBC_2016' | 'NBCS_2026_SP7';
                    setCodeRegime(nextR);
                    void runAnalysis(false, { codeRegime: nextR });
                  }}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="STATE_BYELAW_NBC_2016">State Byelaw / SP 7:2016</option>
                  <option value="NBCS_2026_SP7">NBCS 2026 (SP 7:2026 Apr 2026)</option>
                </select>
              </label>
            </div>

            <div className="pt-2 border-t border-[#EAE4DB]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#B45309] mb-1.5">
                Materials & Live Unit Weights
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Concrete
                  <select value={concreteGrade} onChange={e => setConcreteGrade(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    {['M20', 'M25', 'M30', 'M35', 'M40', 'M45', 'M50', 'M55', 'M60'].map(g => (
                      <option key={g} value={g}>{g}</option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  RCC Density (kN/m³)
                  <input data-testid="input-concrete-density" type="number" step="0.5" min={18} max={28} value={concreteDensityKnM3} onChange={e => setConcreteDensityKnM3(Number(e.target.value) || 25)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Steel Grade
                  <select value={steelGrade} onChange={e => setSteelGrade(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="Fe415">Fe 415</option>
                    <option value="Fe500">Fe 500</option>
                    <option value="Fe550">Fe 550</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Steel Density (kg/m³)
                  <input data-testid="input-steel-density" type="number" step="25" min={7600} max={8050} value={steelDensityKgM3} onChange={e => setSteelDensityKgM3(Number(e.target.value) || 7850)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Masonry (kN/m³)
                  <input data-testid="input-masonry-density" type="number" step="0.5" min={8} max={22} value={masonryDensityKnM3} onChange={e => setMasonryDensityKnM3(Number(e.target.value) || 20)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Shear Wall (mm)
                  <input data-testid="input-shear-wall-mm" type="number" step="10" min={200} max={400} value={shearWallThicknessMm ?? ''} placeholder={`Auto (${result?.shearWallThicknessMm ?? 230})`} onChange={e => setShearWallThicknessMm(Number(e.target.value) || undefined)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Slab (mm)
                  <input type="number" step="5" min={120} max={250} value={slabThicknessMm ?? ''} placeholder={`Auto (${result?.slabThicknessMm ?? 150})`} onChange={e => setSlabThicknessMm(Number(e.target.value) || undefined)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Covers B/C/F (mm)
                  <div className="grid grid-cols-3 gap-1">
                    <input type="number" min={20} max={60} value={clearCoverBeamMm} onChange={e => setClearCoverBeamMm(Number(e.target.value) || 30)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" />
                    <input type="number" min={25} max={75} value={clearCoverColumnMm} onChange={e => setClearCoverColumnMm(Number(e.target.value) || 40)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" />
                    <input type="number" min={40} max={100} value={clearCoverFootingMm} onChange={e => setClearCoverFootingMm(Number(e.target.value) || 50)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" />
                  </div>
                </label>
              </div>
            </div>

            <div className="pt-2 border-t border-[#EAE4DB]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#B45309] mb-1.5">
                Seismic, Wind & Soil SBC
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Seismic Zone
                  <select value={seismicZone} onChange={e => setSeismicZone(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="II">Zone II</option>
                    <option value="III">Zone III</option>
                    <option value="IV">Zone IV</option>
                    <option value="V">Zone V</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Soil Type
                  <select value={soilType} onChange={e => setSoilType(e.target.value)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="I">Type I (Rock)</option>
                    <option value="II">Type II (Medium)</option>
                    <option value="III">Type III (Soft)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Importance (I)
                  <select value={String(importanceFactor)} onChange={e => setImportanceFactor(Number(e.target.value))} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="1">1.0</option>
                    <option value="1.2">1.2</option>
                    <option value="1.5">1.5</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  R Factor
                  <select value={String(responseReductionFactor)} onChange={e => setResponseReductionFactor(Number(e.target.value))} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="5">5.0 (SMRF)</option>
                    <option value="4">4.0 (Dual)</option>
                    <option value="3">3.0 (OMRF)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Live Load (kN/m²)
                  <input type="number" step="0.5" min={1.5} max={5.0} value={liveLoadKnM2} onChange={e => setLiveLoadKnM2(Number(e.target.value) || 2)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Floor Finish (kN/m²)
                  <input type="number" step="0.25" min={0.5} max={2.5} value={floorFinishKnM2} onChange={e => setFloorFinishKnM2(Number(e.target.value) || 1.5)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Wind Vb (m/s)
                  <input type="number" step="1" min={33} max={55} value={basicWindSpeedMs} onChange={e => setBasicWindSpeedMs(Number(e.target.value) || 39)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Soil SBC (kN/m²)
                  <input data-testid="input-soil-sbc" type="number" step="10" min={80} max={600} value={sbcKnM2} onChange={e => setSbcKnM2(Number(e.target.value) || 200)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Water Table (m)
                  <input type="number" step="0.5" min={0.5} max={30} value={waterTableDepthM} onChange={e => setWaterTableDepthM(Number(e.target.value) || 6)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>
              </div>
            </div>

            <div className="pt-2 border-t border-[#EAE4DB]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#B45309] mb-1.5">
                Cost & Carbon Unit Rates
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Currency
                  <select value={currency} onChange={e => setCurrency(e.target.value as 'INR' | 'USD')} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]">
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Mix Rate (₹/m³)
                  <input type="number" step="200" min={3000} max={25000} value={concreteRatePerM3} onChange={e => setConcreteRatePerM3(Number(e.target.value) || 7200)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Rebar Steel (₹/MT)
                  <input type="number" step="1000" min={40000} max={140000} value={steelRatePerMt} onChange={e => setSteelRatePerMt(Number(e.target.value) || 68000)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Shuttering Material (₹/m²)
                  <input type="number" step="50" min={250} max={2500} value={shutteringRatePerM2} onChange={e => setShutteringRatePerM2(Number(e.target.value) || 650)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Placement Labour (₹/m³)
                  <input
                    data-testid="input-labour-concrete-placement"
                    type="number"
                    step="50"
                    min={0}
                    max={10000}
                    value={concretePlacementLabourPerM3 ?? ''}
                    onChange={e => setConcretePlacementLabourPerM3(e.target.value === '' ? null : Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Rebar Fixing Labour (₹/MT)
                  <input
                    data-testid="input-labour-rebar-fixing"
                    type="number"
                    step="500"
                    min={0}
                    max={60000}
                    value={rebarFixingLabourPerMt ?? ''}
                    onChange={e => setRebarFixingLabourPerMt(e.target.value === '' ? null : Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]"
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Shuttering Labour (₹/m²)
                  <input
                    data-testid="input-labour-shuttering"
                    type="number"
                    step="25"
                    min={0}
                    max={5000}
                    value={shutteringLabourPerM2 ?? ''}
                    onChange={e => setShutteringLabourPerM2(e.target.value === '' ? null : Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]"
                  />
                </label>
              </div>
            </div>

            <div className="pt-2 border-t border-[#EAE4DB] flex flex-col gap-1.5">
              <ArgonButton data-testid="structural-analyze-btn" variant="secondary" disabled={busy} onClick={() => void runAnalysis(true)} className="w-full">
                {busy ? 'Solving FEA...' : 'Run FEA & Code Check'}
              </ArgonButton>
              <ArgonButton variant="ghost" disabled={busy} onClick={optimizeSections} className="w-full border border-[#E2DDD5]">
                Auto-Optimize Sections
              </ArgonButton>
            </div>
          </div>
        </aside>
      )}

      {/* RIGHT-EDGE VERTICAL STORY STACK & SLICE SLIDER */}
      {subView === '3d-rebar' && result?.stories && (
        <div
          data-testid="structural-story-rail"
          className="pointer-events-auto absolute right-3 top-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-1.5 rounded-xl border border-slate-700/75 bg-slate-900/85 p-2 text-[10px] text-slate-200 backdrop-blur-md shadow-xl"
        >
          <button
            type="button"
            onClick={() => setStorySliceLimit('all')}
            className={`w-full rounded px-1.5 py-0.5 font-bold ${storySliceLimit === 'all' ? 'bg-[#B45309] text-white' : 'hover:bg-slate-800 text-slate-300'}`}
          >
            ALL
          </button>
          {[...result.stories].reverse().map(st => (
            <button
              key={st.storyIndex}
              type="button"
              onClick={() => {
                setStorySliceLimit(st.storyIndex);
                setSelectedFloorIdx(st.storyIndex);
                const mappedFloor = sortedBuildingFloors[st.storyIndex];
                if (mappedFloor?.id) onActiveFloorChange?.(mappedFloor.id);
              }}
              className={`w-full rounded px-1.5 py-0.5 font-mono truncate max-w-[54px] ${
                storySliceLimit === st.storyIndex ? 'bg-amber-500 text-slate-950 font-bold' : 'hover:bg-slate-800 text-slate-300'
              }`}
              title={st.storyName}
            >
              {st.storyName.replace(/_PLAN$/i, '').replace(/^BASEMENT_/, '').replace(/^STILT_PARKING$/, 'STILT').replace(/^(\d+)(?:ST|ND|RD|TH)_FLOOR$/i, '$1F').replace(/_/g, ' ')}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setStorySliceLimit(-1)}
            className={`w-full rounded px-1.5 py-0.5 font-mono ${storySliceLimit === -1 ? 'bg-emerald-500 text-slate-950 font-bold' : 'hover:bg-slate-800 text-slate-300'}`}
          >
            FDN
          </button>
          <input
            data-testid="structural-floor-slice-slider"
            type="range"
            min={-1}
            max={maxStoryIndex}
            step={1}
            value={storySliceLimit === 'all' ? maxStoryIndex : storySliceLimit}
            onChange={e => {
              const v = Number(e.target.value);
              setStorySliceLimit(v);
              if (v >= 0) {
                setSelectedFloorIdx(v);
                const mappedFloor = sortedBuildingFloors[v];
                if (mappedFloor?.id) onActiveFloorChange?.(mappedFloor.id);
              }
            }}
            aria-label="Floor Slice Level"
            className="w-14 accent-amber-500 cursor-pointer"
          />
        </div>
      )}

      {/* WHAT-IF COLUMN FAILURE IMPACT BANNER */}
      {columnFailureSim && (
        <div
          data-testid="column-failure-impact-banner"
          className={`pointer-events-auto absolute top-14 left-3 z-30 flex flex-wrap items-center gap-2.5 rounded-xl border border-rose-500/70 bg-rose-950/95 px-3.5 py-2 text-xs text-white shadow-2xl backdrop-blur-md ${
            selectedElement ? 'max-w-[calc(100%-470px)]' : 'max-w-[calc(100%-96px)]'
          }`}
        >
          <span className="rounded bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase">
            {columnFailureSim.collapseRisk.replace('_', ' ')}
          </span>
          <span className="font-mono">
            Removed: <strong>{columnFailureSim.removedColumnId}</strong> · Peak D/C:{' '}
            <strong>{columnFailureSim.baselineMaxDc.toFixed(2)} → {columnFailureSim.simulatedMaxDc.toFixed(2)}</strong> · Redistributed:{' '}
            <strong>{columnFailureSim.redistributedAxialKn.toFixed(0)} kN</strong>
          </span>
          <button
            type="button"
            data-testid="reset-column-failure-banner-btn"
            onClick={() => setColumnFailureSim(null)}
            className="rounded border border-rose-300/50 bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-white/25"
          >
            Reset Simulation
          </button>
        </div>
      )}

      {/* GENERATE BEST SAVINGS COMPARISON CARD */}
      {showSavingsCard && result?.optimizationDelta && (
        <div
          data-testid="best-structure-savings-card"
          className="pointer-events-auto absolute bottom-20 left-4 z-30 w-[330px] rounded-xl border border-emerald-400/60 bg-slate-950/95 p-3 text-xs text-white shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-bold text-emerald-300">
              Optimal Candidate: {result.selectedCandidate?.name ?? 'Best Structure'}
            </span>
            <button type="button" onClick={() => setShowSavingsCard(false)} className="text-slate-400 hover:text-white">×</button>
          </div>
          <div className="grid grid-cols-2 gap-1.5 font-mono text-[10.5px]">
            <div>Rating: <strong>{result.optimizationDelta.ratingBefore} → {result.optimizationDelta.ratingAfter}/100</strong></div>
            <div>Max D/C: <strong>{result.optimizationDelta.maxDcBefore.toFixed(2)} → {result.optimizationDelta.maxDcAfter.toFixed(2)}</strong></div>
            <div>Δ Cost: <strong>{formatMoney(result.optimizationDelta.costDeltaInr, result.optimizationDelta.costDeltaUsd)}</strong></div>
            <div>Δ CO₂e: <strong>{result.optimizationDelta.carbonDeltaTonnes >= 0 ? '+' : ''}{result.optimizationDelta.carbonDeltaTonnes} t</strong></div>
            <div>Δ Conc: <strong>{result.optimizationDelta.concreteDeltaM3 >= 0 ? '+' : ''}{result.optimizationDelta.concreteDeltaM3} m³</strong></div>
            <div>Δ Steel: <strong>{result.optimizationDelta.steelDeltaMt >= 0 ? '+' : ''}{result.optimizationDelta.steelDeltaMt} MT</strong></div>
          </div>
        </div>
      )}

      {/* RIGHT SLIDE-OVER DEEP X-RAY MEMBER INSPECTOR */}
      {selectedElement && result && (subView === '3d-rebar' || subView === 'heatmap') && (
        <div className="pointer-events-none absolute top-14 right-20 bottom-20 z-30 flex justify-end">
          <StructuralMemberInspector
            element={selectedElement}
            columns={result.columns ?? []}
            beams={result.beams ?? []}
            slabs={result.slabs ?? []}
            shearWalls={result.shearWalls ?? []}
            footings={result.footings ?? []}
            columnFailureSim={columnFailureSim}
            simulatingFailure={simulatingFailure}
            onSimulateColumnFailure={colId => void handleSimulateColumnFailure(colId)}
            onResetColumnFailure={() => setColumnFailureSim(null)}
            diagramEndpoint={endpoint}
            loadCaseId={activeCase?.id ?? 'COMB1'}
            isolateCage={isolateCage}
            onToggleIsolateCage={() => {
              const next = !isolateCage;
              setIsolateCage(next);
              if (next) {
                setSubView('3d-rebar');
                setView3dMode('xray-rebar');
              }
            }}
            onClose={() => {
              setSelectedElement(null);
              setIsolateCage(false);
            }}
          />
        </div>
      )}

      {/* OVERLAY SUBVIEWS (2D Heatmap / BMD+Drift / Rebar+BBS / ShearWalls+Footings) */}
      {subView !== '3d-rebar' && result && (
        <div className="pointer-events-auto absolute inset-x-4 top-14 bottom-20 z-[25] flex flex-col rounded-xl border border-[#DDD6CC] bg-white/95 shadow-2xl overflow-hidden text-[#181D23]">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#EAE4DB] bg-[#FAF8F4]">
            <div className="flex items-center gap-3">
              <h3 className="text-xs font-bold uppercase tracking-wider">
                {subView === 'heatmap' ? '2D Structural Framing Utilization Heatmap'
                  : subView === 'diagrams' ? 'Member BMD / SFD & IS 1893 Drift Profile'
                  : subView === 'bbs' ? 'Bar Bending Schedule (BBS), Slabs & 4D Pour Schedule'
                  : subView === 'sfd-bmd' ? 'SFD / BMD / AFD & Biaxial P-M (IS 456 / IS 1893)'
                  : subView === 'joints' ? 'Joint Detailing — 90° / 135° Bends, Ld & IS 2502 BBS'
                  : 'Lift-Core Shear Walls & Footing Sizing'}
              </h3>
              <select
                data-testid="structural-floor-select"
                value={selectedFloorIdx}
                onChange={e => {
                  const idx = Number(e.target.value);
                  setSelectedFloorIdx(idx);
                  const mappedFloor = sortedBuildingFloors[idx];
                  if (mappedFloor?.id) onActiveFloorChange?.(mappedFloor.id);
                }}
                className="rounded border border-[#E2DDD5] bg-white px-2 py-0.5 text-[11px]"
              >
                {floorOptions.map((name, idx) => (
                  <option key={idx} value={idx}>{name}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => setSubView('3d-rebar')}
              className="rounded-md bg-[#181D23] px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
            >
              Back to 3D Canvas
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            {subView === 'heatmap' && (
              <div className="space-y-3">
                <svg
                  data-testid="structural-utilization-heatmap"
                  viewBox={`${(result.boundsMm?.minX ?? 0) - 1800} ${(result.boundsMm?.minY ?? 0) - 1800} ${Math.max(2000, (result.boundsMm?.maxX ?? 20000) - (result.boundsMm?.minX ?? 0)) + 3600} ${Math.max(2000, (result.boundsMm?.maxY ?? 16000) - (result.boundsMm?.minY ?? 0)) + 3600}`}
                  className="w-full h-[380px] rounded-lg bg-[#FAF9F6] border border-[#E2DDD5]"
                >
                  {floorSlabs.map(sl => (
                    sl.xMinMm != null && sl.xMaxMm != null && sl.yMinMm != null && sl.yMaxMm != null ? (
                      <rect
                        key={sl.id}
                        data-member-type="SLAB"
                        data-testid={`heatmap-slab-${sl.id}`}
                        x={sl.xMinMm + 120}
                        y={sl.yMinMm + 120}
                        width={Math.max(200, sl.xMaxMm - sl.xMinMm - 240)}
                        height={Math.max(200, sl.yMaxMm - sl.yMinMm - 240)}
                        fill={dcColor(sl.dcRatio)}
                        fillOpacity={0.14}
                        stroke={dcColor(sl.dcRatio)}
                        strokeWidth={45}
                        strokeDasharray="160 100"
                        className="cursor-pointer hover:fill-opacity-30"
                        onClick={() => {
                          const hit = result.structural3dModel?.concreteElements.find(el => el.id === sl.id);
                          if (hit) setSelectedElement(hit);
                        }}
                      />
                    ) : null
                  ))}
                  {floorBeams.map(bm => (
                    <line
                      key={bm.id}
                      x1={bm.startMm[0]}
                      y1={bm.startMm[1]}
                      x2={bm.endMm[0]}
                      y2={bm.endMm[1]}
                      stroke={dcColor(bm.dcRatio)}
                      strokeWidth={220}
                      strokeLinecap="round"
                      className="cursor-pointer"
                      onClick={() => {
                        const hit = result.structural3dModel?.concreteElements.find(el => el.id === bm.id);
                        if (hit) setSelectedElement(hit);
                      }}
                    />
                  ))}
                  {floorColumns.map(col => (
                    <rect
                      key={col.id}
                      x={col.xMm - 260}
                      y={col.yMm - 260}
                      width={520}
                      height={520}
                      rx={80}
                      fill={dcColor(col.dcRatio)}
                      stroke="#181D23"
                      strokeWidth={60}
                      className="cursor-pointer"
                      onClick={() => {
                        const hit = result.structural3dModel?.concreteElements.find(el => el.id === col.id);
                        if (hit) setSelectedElement(hit);
                      }}
                    />
                  ))}
                </svg>
                <p className="text-[11px] text-[#525866]">Click any column, beam, or slab panel in the framing plan to open the Deep X-Ray Member Inspector.</p>
              </div>
            )}

            {subView === 'diagrams' && (
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg border border-[#EAE4DB] p-3">
                  <h4 className="font-bold text-[11px] uppercase text-[#525866] mb-2">IS 1893 Story Drift vs 0.0040 Limit</h4>
                  <div data-testid="structural-drift-profile" className="space-y-1.5">
                    {(result.stories ?? []).map(st => (
                      <div key={st.storyIndex} className="grid grid-cols-[120px_minmax(0,1fr)_85px] items-center gap-2 text-[11px]">
                        <span className="truncate font-medium">{st.storyName}</span>
                        <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={st.driftRatio > 0.004 ? 'h-full bg-red-500' : 'h-full bg-emerald-500'}
                            style={{ width: `${Math.min(100, Math.round((st.driftRatio / 0.004) * 100))}%` }}
                          />
                        </div>
                        <span className="font-mono text-right tabular-nums">{st.driftRatio.toFixed(5)}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <MemberDiagramPanel
                  endpoint={endpoint}
                  loadCaseId={activeCase?.id ?? 'COMB1'}
                  members={[...(result.beams ?? []), ...(result.columns ?? [])].map(m => ({ id: m.id }))}
                  selectedMemberId={selectedMemberRef}
                  onSelectMember={id => {
                    const hit = result.structural3dModel?.concreteElements.find(el => el.id === id);
                    if (hit) setSelectedElement(hit);
                  }}
                />
              </div>
            )}

            {subView === 'bbs' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {['ALL', 'Column', 'Beam', 'ShearWall', 'Slab', 'Footing'].map(t => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setBbsFilterType(t)}
                        className={`rounded px-2.5 py-1 text-[11px] font-semibold ${bbsFilterType === t ? 'bg-[#B45309] text-white' : 'bg-[#F7F5F0] text-[#525866]'}`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" data-testid="structural-download-bbs-btn" onClick={() => void handleDownloadFile('bbs.csv', 'structural-bar-bending-schedule.csv')} className="rounded border border-[#DDD6CC] px-2.5 py-1 text-[11px] font-semibold">
                      Export BBS CSV
                    </button>
                    <button type="button" data-testid="structural-download-dxf-btn" onClick={() => void handleDownloadFile('detailing.dxf', 'structural-detailing-bbs.dxf')} className="rounded border border-[#DDD6CC] px-2.5 py-1 text-[11px] font-semibold">
                      Export Detailing DXF
                    </button>
                    <button type="button" data-testid="structural-bbs-construction-pdf-btn" onClick={() => void handleDownloadConstructionPdf()} className="rounded bg-[#B45309] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#92400E]">
                      Download Construction Drawing Pack (PDF)
                    </button>
                  </div>
                </div>

                {result.costAndCarbon && (
                  <div
                    data-testid="installed-cost-comparison-card"
                    className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F4] p-3 text-[11px] text-[#181D23] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EAE4DB] pb-1.5">
                      <span className="font-bold uppercase tracking-wider text-[#B45309]">
                        Installed Structural Cost Breakdown (Material + Site Labour, INR)
                      </span>
                      <span className="text-[10px] text-[#525866]">
                        {result.costAndCarbon.rateLocality ?? 'India Reference'} · {result.costAndCarbon.rateEffectiveDate ?? '2026-10-01'}
                      </span>
                    </div>

                    {result.costAndCarbon.missingInputs && result.costAndCarbon.missingInputs.length > 0 && (
                      <div
                        data-testid="installed-cost-missing-inputs"
                        className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10.5px] text-amber-900"
                      >
                        <strong>Missing / fallback rate inputs:</strong>{' '}
                        {result.costAndCarbon.missingInputs.map(m => `${m.label} (${m.unit})`).join('; ')}
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                      <div className="rounded bg-white border border-[#EAE4DB] p-2">
                        <div className="text-[10px] font-sans text-[#525866]">Quantities</div>
                        <div>{result.costAndCarbon.totalConcreteM3.toFixed(1)} m³ conc</div>
                        <div>{(result.costAndCarbon.totalSteelKg ?? Math.round(result.costAndCarbon.totalSteelMt * 1000)).toLocaleString('en-IN')} kg ({result.costAndCarbon.totalSteelMt.toFixed(2)} MT)</div>
                        <div>{result.costAndCarbon.totalShutteringM2.toFixed(0)} m² formwork</div>
                      </div>
                      <div className="rounded bg-white border border-[#EAE4DB] p-2">
                        <div className="text-[10px] font-sans text-[#525866]">Material Supply Only</div>
                        <div>Conc: ₹{Math.round(result.costAndCarbon.concreteMaterialInr ?? 0).toLocaleString('en-IN')}</div>
                        <div>Steel: ₹{Math.round(result.costAndCarbon.steelMaterialInr ?? 0).toLocaleString('en-IN')}</div>
                        <div>Formwork: ₹{Math.round(result.costAndCarbon.shutteringMaterialInr ?? 0).toLocaleString('en-IN')}</div>
                        <div className="font-bold pt-0.5 border-t border-[#F1EDE6]">Subtotal: ₹{Math.round(result.costAndCarbon.materialCostInr ?? 0).toLocaleString('en-IN')}</div>
                      </div>
                      <div className="rounded bg-white border border-[#EAE4DB] p-2">
                        <div className="text-[10px] font-sans text-[#525866]">Site Labour Only</div>
                        <div>Pour/Cure: ₹{Math.round(result.costAndCarbon.concretePlacementLabourInr ?? 0).toLocaleString('en-IN')}</div>
                        <div>Rebar Fix: ₹{Math.round(result.costAndCarbon.rebarFixingLabourInr ?? 0).toLocaleString('en-IN')}</div>
                        <div>Shuttering: ₹{Math.round(result.costAndCarbon.shutteringLabourInr ?? 0).toLocaleString('en-IN')}</div>
                        <div className="font-bold pt-0.5 border-t border-[#F1EDE6]">Subtotal: ₹{Math.round(result.costAndCarbon.labourCostInr ?? 0).toLocaleString('en-IN')}</div>
                      </div>
                      <div className="rounded bg-white border border-[#EAE4DB] p-2 flex flex-col justify-between">
                        <div>
                          <div className="text-[10px] font-sans text-[#525866]">Installed Total (No Overlap)</div>
                          <div data-testid="installed-cost-total-inr" className="text-sm font-bold text-[#B45309]">
                            ₹{Math.round(result.costAndCarbon.installedCostInr ?? result.costAndCarbon.totalCostInr).toLocaleString('en-IN')}
                          </div>
                        </div>
                        <div className="text-[10px] text-[#525866]">
                          Mat {result.costAndCarbon.materialSharePct ?? '—'}% · Lab {result.costAndCarbon.labourSharePct ?? '—'}%
                        </div>
                      </div>
                    </div>

                    {result.leastMaterial && (
                      <div data-testid="least-material-installed-comparison" className="flex flex-wrap items-center justify-between gap-2 rounded bg-white border border-emerald-200 px-2.5 py-1.5 text-[10.5px]">
                        <span>
                          <strong>Layout Cost Comparison ({result.leastMaterial.optimized.concreteGrade}/{result.leastMaterial.optimized.steelGrade} vs Baseline):</strong>{' '}
                          Baseline Installed ₹{Math.round(result.leastMaterial.baseline.totals.installedCostInr ?? result.leastMaterial.baseline.totals.costInr).toLocaleString('en-IN')}
                          {' → '}
                          Optimized Installed ₹{Math.round(result.leastMaterial.optimized.totals.installedCostInr ?? result.leastMaterial.optimized.totals.costInr).toLocaleString('en-IN')}
                        </span>
                        <span className="font-mono text-emerald-700 font-semibold">
                          Mat {result.leastMaterial.deltas.materialCostPct ?? result.leastMaterial.deltas.costPct}% · Lab {result.leastMaterial.deltas.labourCostPct ?? result.leastMaterial.deltas.costPct}% · Installed {result.leastMaterial.deltas.installedCostPct ?? result.leastMaterial.deltas.costPct}%
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {result.slabs && result.slabs.length > 0 && (
                  <div className="rounded-lg border border-[#EAE4DB] overflow-x-auto">
                    <table data-testid="slab-schedule-table" className="w-full text-left text-[11px] border-collapse">
                      <thead className="bg-[#FAF8F4] border-b border-[#EAE4DB]">
                        <tr>
                          <th className="p-2">Slab</th>
                          <th className="p-2">Type</th>
                          <th className="p-2">Span (m)</th>
                          <th className="p-2">t (mm)</th>
                          <th className="p-2">Main X</th>
                          <th className="p-2">Dist Y</th>
                          <th className="p-2">L/d</th>
                          <th className="p-2">Punch D/C</th>
                          <th className="p-2">Pour</th>
                        </tr>
                      </thead>
                      <tbody>
                        {result.slabs.slice(0, 24).map(s => (
                          <tr
                            key={s.id}
                            className="cursor-pointer border-b border-[#F1EDE6] hover:bg-amber-50/60"
                            onClick={() => {
                              const hit = result.structural3dModel?.concreteElements.find(el => el.id === s.id);
                              if (hit) {
                                setSelectedElement(hit);
                                setSubView('3d-rebar');
                              }
                            }}
                          >
                            <td className="p-2 font-mono font-bold">{s.id}</td>
                            <td className="p-2">{s.panelType}</td>
                            <td className="p-2 font-mono">{s.lxM}×{s.lyM}</td>
                            <td className="p-2 font-mono">{s.thicknessMm}</td>
                            <td className="p-2 font-mono">{s.mainBarX}</td>
                            <td className="p-2 font-mono">{s.distBarY}</td>
                            <td className="p-2 font-mono">{s.deflectionRatioLd}≤{s.allowableLd}</td>
                            <td className="p-2 font-mono">{s.punchingShearDc.toFixed(2)}</td>
                            <td className="p-2"><ArgonBadge variant={s.pourability.status === 'PASS' ? 'pass' : 'warn'}>{s.pourability.status}</ArgonBadge></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="rounded-lg border border-[#EAE4DB] overflow-x-auto">
                  <table data-testid="bbs-schedule-table" className="w-full text-left text-[11px] border-collapse">
                    <thead className="bg-[#FAF8F4] border-b border-[#EAE4DB]">
                      <tr>
                        <th className="p-2">Mark</th>
                        <th className="p-2">Member</th>
                        <th className="p-2">Story</th>
                        <th className="p-2">Shape</th>
                        <th className="p-2">Dia</th>
                        <th className="p-2">Qty</th>
                        <th className="p-2">Cut (mm)</th>
                        <th className="p-2">Weight (kg)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredBbsEntries.slice(0, 60).map(e => (
                        <tr key={e.barMark + e.memberTag} className="border-b border-[#F1EDE6]">
                          <td className="p-2 font-mono font-bold">{e.barMark}</td>
                          <td className="p-2">{e.memberTag} ({e.memberType})</td>
                          <td className="p-2">{e.story}</td>
                          <td className="p-2">{e.shapeCode}</td>
                          <td className="p-2 font-mono">#{e.diameterMm}</td>
                          <td className="p-2 font-mono">{e.barCount}</td>
                          <td className="p-2 font-mono">{e.cutLengthMm}</td>
                          <td className="p-2 font-mono font-bold">{e.totalWeightKg.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {subView === 'sfd-bmd' && result.part2 && <SfdBmdPanel part2={result.part2} />}
            {subView === 'joints' && result.part2 && (
              <JointDetailPanel joints={result.part2.joints} onDownloadCsv={() => void handleDownloadFile('joints-bbs.csv', 'structural-joint-bbs-is2502.csv')} />
            )}
            {subView === 'shear-footings' && result.part2 && (
              <FoundationSummary foundation={result.part2.foundation} sync={result.part2.sync} />
            )}
            {subView === 'shear-footings' && (
              <div className="space-y-4">
                {(result.ductileAudit || result.foundationSummary || result.staircaseDesign) && (
                  <div data-testid="structural-pe-audits-grid" className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {result.ductileAudit && (
                      <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F4] p-3 text-[11px] space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#181D23]">IS 13920 Ductile Detailing</span>
                          <ArgonBadge variant={statusBadgeVariant(result.ductileAudit.status)}>{result.ductileAudit.status}</ArgonBadge>
                        </div>
                        <p className="font-mono text-[#525866]">SCWB ≥ 1.4: <strong>{result.ductileAudit.strongColumnWeakBeamPassPct}%</strong> ({result.ductileAudit.passedJointCount}/{result.ductileAudit.jointsChecked})</p>
                        <p className="font-mono text-[#525866]">Hinge lo={result.ductileAudit.confiningZoneLoMm}mm · Hoops @{result.ductileAudit.hoopSpacingMm}mm c/c</p>
                        {result.softStoreyAudit && <p className="text-[10.5px] text-amber-800">{result.softStoreyAudit.summary}</p>}
                      </div>
                    )}
                    {result.foundationSummary && (
                      <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F4] p-3 text-[11px] space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#181D23]">Geotech & Foundation</span>
                          <div className="flex items-center gap-1">
                            {result.foundationSummary.footingProfile && (
                              <span className="rounded bg-[#EAE4DB] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#525866]">
                                {result.foundationSummary.footingProfile}
                              </span>
                            )}
                            <ArgonBadge variant={statusBadgeVariant(result.foundationSummary.status)}>{result.foundationSummary.selectedType.replace(/_/g, ' ')}</ArgonBadge>
                          </div>
                        </div>
                        <p className="font-mono text-[#525866]">
                          Settlement: <strong>{result.foundationSummary.estimatedSettlementMm !== null ? `${result.foundationSummary.estimatedSettlementMm} mm` : 'Unverified (soil profile needed)'}</strong> · Punch D/C: <strong>{result.foundationSummary.maxPunchingShearDc}</strong>
                        </p>
                        <p className="font-mono text-[#525866]">{result.foundationSummary.totalPileCount > 0 ? `Bored Piles: ${result.foundationSummary.totalPileCount} × ${result.foundationSummary.pileLengthM}m` : `Bearing Max: ${result.foundationSummary.maxBearingPressureKpa} kPa / ${result.foundationSummary.sbcKnM2} SBC`}</p>
                      </div>
                    )}
                    {result.staircaseDesign && (
                      <div className="rounded-lg border border-[#EAE4DB] bg-[#FAF8F4] p-3 text-[11px] space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#181D23]">Staircase Engineering</span>
                          <select
                            data-testid="structural-staircase-selector"
                            value={building?.metadata?.staircaseStyleId ?? result.staircaseDesign.staircaseStyleId}
                            onChange={(e) => {
                              const nextStyle = e.target.value as StaircaseStyleId;
                              if (building && onBuildingUpdate) {
                                onBuildingUpdate({
                                  ...building,
                                  metadata: {
                                    ...building.metadata,
                                    staircaseStyleId: nextStyle,
                                  },
                                });
                              }
                            }}
                            className="px-2 py-0.5 rounded border border-[#D4CFC7] bg-white text-[10px] font-semibold text-[#181D23]"
                          >
                            {STAIRCASE_STYLES.map((st) => (
                              <option key={st.id} value={st.id}>
                                {st.shortName}
                              </option>
                            ))}
                          </select>
                        </div>
                        <p className="font-mono text-[#525866]">{result.staircaseDesign.stringerSpec} · Mu={result.staircaseDesign.factoredMomentKnMPerM} kN·m/m</p>
                        <p className="font-mono text-[#525866]">{result.staircaseDesign.mainSteel}</p>
                      </div>
                    )}
                  </div>
                )}

                <div className="rounded-lg border border-[#EAE4DB] overflow-x-auto">
                  <table data-testid="shear-wall-schedule-table" className="w-full text-left text-[11px] border-collapse">
                    <thead className="bg-[#FAF8F4] border-b border-[#EAE4DB]">
                      <tr>
                        <th className="p-2">Wall</th>
                        <th className="p-2">Core</th>
                        <th className="p-2">Story</th>
                        <th className="p-2">Size</th>
                        <th className="p-2">D/C</th>
                        <th className="p-2">Web Curtain</th>
                        <th className="p-2">Boundary Element</th>
                        <th className="p-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(result.shearWalls ?? []).map(sw => (
                        <tr key={sw.id} className="border-b border-[#F1EDE6]">
                          <td className="p-2 font-mono font-bold">{sw.id}</td>
                          <td className="p-2">{sw.coreId} ({sw.coreShape})</td>
                          <td className="p-2">{sw.floorName}</td>
                          <td className="p-2 font-mono">{sw.lengthMm}×{sw.thicknessMm}</td>
                          <td className="p-2 font-mono">{sw.dcRatio.toFixed(3)}</td>
                          <td className="p-2 font-mono">{sw.verticalCurtain}</td>
                          <td className="p-2 font-mono">{sw.boundaryElementBars}</td>
                          <td className="p-2"><ArgonBadge variant={statusBadgeVariant(sw.status as CheckStatus)}>{sw.status}</ArgonBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="rounded-lg border border-[#EAE4DB] overflow-x-auto">
                  <table className="w-full text-left text-[11px] border-collapse">
                    <thead className="bg-[#FAF8F4] border-b border-[#EAE4DB]">
                      <tr>
                        <th className="p-2">Footing</th>
                        <th className="p-2">Column</th>
                        <th className="p-2">L × B (m)</th>
                        <th className="p-2">Depth</th>
                        <th className="p-2">Bearing / SBC</th>
                        <th className="p-2">Rebar Mesh</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(result.footings ?? []).map(f => (
                        <tr key={f.footingId} className="border-b border-[#F1EDE6]">
                          <td className="p-2 font-mono font-bold">{f.footingId}</td>
                          <td className="p-2">{f.columnTag}</td>
                          <td className="p-2 font-mono">{f.lengthM} × {f.widthM}</td>
                          <td className="p-2 font-mono">{f.depthMm}mm</td>
                          <td className="p-2 font-mono">{f.bearingPressureKpa.toFixed(1)} / {f.sbcKnM2} kPa</td>
                          <td className="p-2 font-mono">{f.rebar}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SEISMIC SHAKE SIMULATOR MINI-BAR */}
      {seismicSimOpen && subView === '3d-rebar' && (
        <div
          data-testid="seismic-shake-bar"
          className="pointer-events-auto absolute bottom-16 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/60 bg-slate-950/95 px-3.5 py-2 text-[11px] text-white shadow-2xl backdrop-blur-md"
        >
          <span className="font-bold text-amber-300">Deformation</span>
          {(['EQX', 'EQY', 'WIND', 'GRAVITY'] as const).map(mode => (
            <button
              key={mode}
              type="button"
              data-testid={`seismic-mode-${mode}`}
              onClick={() => {
                setDeformationMode(mode);
                setSeismicPlaying(true);
              }}
              className={`rounded px-2 py-0.5 font-semibold ${deformationMode === mode ? 'bg-[#B45309] text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
            >
              {mode === 'EQX' ? 'EQ-X' : mode === 'EQY' ? 'EQ-Y' : mode === 'WIND' ? 'Wind' : 'Gravity Sag'}
            </button>
          ))}
          <button
            type="button"
            data-testid="seismic-play-btn"
            onClick={() => setSeismicPlaying(p => !p)}
            className="rounded bg-emerald-600 px-2.5 py-0.5 font-semibold hover:bg-emerald-500"
          >
            {seismicPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            data-testid="seismic-stop-btn"
            onClick={() => {
              setSeismicPlaying(false);
              setDeformationMode('NONE');
            }}
            className="rounded bg-slate-700 px-2 py-0.5 font-semibold hover:bg-slate-600"
          >
            Reset
          </button>
          <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
            <span>{seismicExaggeration}×</span>
            <input
              data-testid="seismic-exaggeration-slider"
              type="range"
              min={10}
              max={100}
              step={5}
              value={seismicExaggeration}
              onChange={e => setSeismicExaggeration(Number(e.target.value))}
              className="w-20 accent-amber-500"
            />
          </label>
        </div>
      )}

      {/* 4D CONSTRUCTION POUR SEQUENCE TIMELINE BAR */}
      {pour4dOpen && subView === '3d-rebar' && result?.pourStages && result.pourStages.length > 0 && (
        <div
          data-testid="pour-4d-bar"
          className="pointer-events-auto absolute bottom-16 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/60 bg-slate-950/95 px-3.5 py-2 text-[11px] text-white shadow-2xl backdrop-blur-md max-w-[95vw]"
        >
          <button
            type="button"
            data-testid="pour-play-btn"
            onClick={() => setPourPlaying(p => !p)}
            className="rounded bg-emerald-600 px-2.5 py-0.5 font-semibold hover:bg-emerald-500"
          >
            {pourPlaying ? 'Pause 4D' : 'Play 4D'}
          </button>
          <input
            data-testid="pour-stage-slider"
            type="range"
            min={0}
            max={Math.max(0, result.pourStages.length - 1)}
            step={1}
            value={pourStageIdx}
            onChange={e => {
              setPourPlaying(false);
              setPourStageIdx(Number(e.target.value));
            }}
            className="w-28 accent-emerald-400"
          />
          <div className="flex items-center gap-1">
            {(['REBAR', 'SHUTTERING', 'CONCRETE'] as const).map(ph => (
              <button
                key={ph}
                type="button"
                data-testid={`pour-phase-${ph}`}
                onClick={() => setPourPhase(ph)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${pourPhase === ph ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'}`}
              >
                {ph}
              </button>
            ))}
          </div>
          {currentPourStage && (
            <div data-testid="pour-cumulative-readout" className="flex flex-wrap items-center gap-2 font-mono text-[10.5px] text-emerald-200">
              <strong>{currentPourStage.stageName}</strong>
              <span>· {currentPourStage.cumulativeConcreteM3.toFixed(1)} m³</span>
              <span>· {currentPourStage.cumulativeSteelMt.toFixed(2)} MT</span>
              <span>· {currentPourStage.cumulativeShutteringM2.toFixed(0)} m²</span>
              <span>· {formatMoney(currentPourStage.cumulativeCostInr, currentPourStage.cumulativeCostUsd)}</span>
              <span>· {currentPourStage.cumulativeCarbonTonnes.toFixed(1)} tCO₂e</span>
            </div>
          )}
        </div>
      )}

      {/* INLINE ERROR OR STATUS TOAST */}
      {(error || optimizeNote || cadBridgeNote) && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1">
          {error && <div className="pointer-events-auto rounded-lg border border-red-400 bg-red-950/90 px-3 py-1 text-xs text-red-100 shadow-lg">{error}</div>}
          {!error && (optimizeNote || cadBridgeNote) && (
            <div className="pointer-events-auto rounded-lg border border-emerald-500/60 bg-slate-900/90 px-3 py-1 text-[11px] text-emerald-200 shadow-lg">
              {cadBridgeNote || optimizeNote}
            </div>
          )}
        </div>
      )}

      {p2SimOpen && result?.part2 && (
        <SeismicSimulatorPanel
          presets={result.part2.zonePresets}
          scenario={p2Scenario}
          onScenario={setP2Scenario}
          result={p2SimResult}
          busy={p2SimBusy || busy}
          onRun={() => void runSeismicScenario()}
          onUpgrade={() => void upgradeForZone()}
          onSelectMember={id => {
            const hit = result.structural3dModel?.concreteElements.find(el => el.id === id);
            if (hit) setSelectedElement(hit);
          }}
          onClose={() => setP2SimOpen(false)}
          upgradeNote={p2UpgradeNote}
        />
      )}
      {leastMaterialNote ? <span data-testid="least-material-note" className="sr-only">{leastMaterialNote}</span> : null}

      {/* SLEEK FLOATING BOTTOM PILL DOCK */}
      <nav
        data-testid="structural-subview-tabs"
        className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2 z-30 flex w-max max-w-[calc(100%-24px)] flex-wrap items-center justify-center gap-0.5 rounded-xl border border-slate-700/80 bg-slate-900/95 px-2 py-1 text-xs text-slate-200 shadow-2xl backdrop-blur-md whitespace-nowrap"
      >
        {([
          ['concrete', 'Concrete Pour'],
          ['xray-rebar', 'X-Ray Rebar'],
          ['utilization', 'Utilization 3D'],
        ] as const).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            data-testid={`structural-3d-mode-${mode}`}
            aria-pressed={subView === '3d-rebar' && view3dMode === mode}
            onClick={() => {
              setSubView('3d-rebar');
              setView3dMode(mode);
            }}
            className={`rounded-full px-2 py-1 font-semibold transition ${
              subView === '3d-rebar' && view3dMode === mode
                ? 'bg-[#B45309] text-white shadow'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}

        <div className="h-4 w-px bg-slate-700 mx-0.5 shrink-0" />

        {([
          ['heatmap', '2D Heatmap'],
          ['diagrams', 'BMD & Drift'],
          ['bbs', 'Rebar & BBS'],
          ['shear-footings', 'Walls & Footings'],
          ['sfd-bmd', 'SFD / BMD'],
          ['joints', 'Joints'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-testid={`structural-subview-${id}`}
            onClick={() => setSubView(id)}
            className={`rounded-full px-2 py-1 font-semibold transition ${
              subView === id ? 'bg-white text-slate-950 shadow' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        ))}

        <div className="h-4 w-px bg-slate-700 mx-0.5 shrink-0" />

        <button
          type="button"
          data-testid="structural-seismic-sim-btn"
          onClick={toggleSeismicSim}
          className={`rounded-full px-2 py-1 font-semibold transition ${
            seismicSimOpen ? 'bg-amber-500 text-slate-950' : 'text-amber-300 hover:bg-slate-800'
          }`}
        >
          Seismic
        </button>

        <button
          type="button"
          data-testid="structural-4d-pour-btn"
          onClick={togglePour4d}
          className={`rounded-full px-2 py-1 font-semibold transition ${
            pour4dOpen ? 'bg-emerald-500 text-slate-950' : 'text-emerald-300 hover:bg-slate-800'
          }`}
        >
          4D Pour
        </button>

        <div className="h-4 w-px bg-slate-700 mx-0.5 shrink-0" />

        <button
          type="button"
          data-testid="structural-maharashtra-sim-btn"
          onClick={() => {
            setSubView('3d-rebar');
            setP2SimOpen(o => !o);
            if (!p2SimResult) void runSeismicScenario();
          }}
          className={`rounded-full px-2 py-1 font-semibold transition ${p2SimOpen ? 'bg-red-600 text-white' : 'text-red-300 hover:bg-slate-800'}`}
        >
          MH Seismic
        </button>

        <button
          type="button"
          data-testid="structural-least-material-btn"
          disabled={busy}
          onClick={() => void runLeastMaterial()}
          className="rounded-full bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          title="Optimize Least-Material Design"
        >
          ⚡ Least-Material
        </button>

        <button
          type="button"
          data-testid="structural-generate-best-btn"
          disabled={busy}
          onClick={() => void handleGenerateBest()}
          className="rounded-full bg-[#B45309] px-2.5 py-1 font-bold text-white hover:bg-[#92400E] disabled:opacity-50"
        >
          Generate Best
        </button>

        <button
          type="button"
          data-testid="structural-open-cad-btn"
          disabled={!result || busy}
          onClick={() => void handleOpenDetailingInCad()}
          className="rounded-full border border-slate-600 px-2 py-1 font-semibold text-slate-100 hover:bg-slate-800 disabled:opacity-50"
        >
          CAD Editor
        </button>

        <button
          type="button"
          data-testid="structural-ai-advisor-btn"
          onClick={() => {
            setAiAdvisorOpen(o => !o);
            if (!aiAdvisorData && !aiAdvisorBusy) {
              void runStructuralAiAdvisor();
            }
          }}
          className="flex items-center gap-1 rounded-full bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-500 hover:to-sky-500 px-2 py-1 font-bold text-white"
          title="AI Engineer Review"
        >
          <Sparkles className="w-3 h-3" />
          <span>AI Review</span>
        </button>

        <button
          type="button"
          data-testid="structural-download-pdf-btn"
          disabled={!result || busy}
          onClick={() => void handleDownloadPdf()}
          className="rounded-full border border-amber-400/60 bg-amber-500/15 px-2 py-1 font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
        >
          DBR PDF
        </button>

        <button
          type="button"
          data-testid="structural-download-construction-pdf-btn"
          disabled={!result || busy}
          onClick={() => void handleDownloadConstructionPdf()}
          className="rounded-full border border-cyan-400/60 bg-cyan-500/15 px-2 py-1 font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
          title="Download Construction Drawing Pack (Sheets S-01 to S-04 ISO A3 Vector PDF)"
        >
          Drawings PDF
        </button>
      </nav>

      {/* Stage X AI Structural Engineering Advisor Slide-Over */}
      <EngineeringAiAdvisorDrawer
        isOpen={aiAdvisorOpen}
        onClose={() => setAiAdvisorOpen(false)}
        domain="structural"
        testIdPrefix="structural-ai-advisor"
        isLoading={aiAdvisorBusy}
        errorMessage={aiAdvisorError}
        modelName={aiAdvisorData?.model}
        badgeText={
          result
            ? `Score ${result.structuralRating?.totalScore ?? '--'}/100 · Max D/C ${(result.maxDcRatio ?? 0).toFixed(3)} · ${result.concreteGrade ?? concreteGrade}`
            : undefined
        }
        summary={aiAdvisorData?.healthSummary}
        recommendations={aiAdvisorData?.recommendations}
        answer={aiAdvisorData?.answer}
        onAskQuestion={(q) => void runStructuralAiAdvisor(q)}
        onApplyRecommendation={handleApplyRecommendationFea}
      />
    </div>
  );
}
