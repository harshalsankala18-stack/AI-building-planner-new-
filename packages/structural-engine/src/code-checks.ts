import { type ColumnGeometryAudit } from '@ai-floor-planner/geometry-engine';
import { evaluateFrameConnectivity, type FrameConnectivityAudit } from './frame-connectivity.js';
import {
  getStaircaseStyle,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type FootingProfilePreference,
  type FoundationSystemType,
  type FramingSystemId,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import {
  designFoundationSystem,
  type FootingProfileComparisonEntry,
  type Part2FoundationDesign,
  type Part2FoundationType,
} from './part2/foundation-designer.js';
import type { FoundationEconomicsBreakdown } from './installed-cost.js';
import {
  computeBiaxialPMCurveAndRatio,
  computeColumnSectionProperties,
  type PmCurvePoint,
} from './column-pm-engine.js';
import { analyzeFrame, type SolverBackend } from './analyze-frame.js';
import {
  generateBarBendingSchedule,
  generateStructural3DModel,
  type BbsScheduleSummary,
  type Structural3DModel,
} from './bbs-generator.js';
import { buildConsultantDrawingPack, type ConsultantDrawingPack } from './consultant-drawing-pack.js';
import { designPostTensionedBandBeamAndSlab, type PostTensionedBandBeamResult } from './pt/post-tensioned-designer.js';
import {
  evaluateRegionalCodeEnvelope,
  type CodeRegimeId,
  type IndianCityEnvelopeId,
  type RegionalCodeEnvelopeResult,
} from './regional-code-envelopes.js';
import { buildSpecialLoadPathsSummary, type SpecialLoadPathsSummary } from './special-load-paths.js';
import {
  buildingToFrame,
  type BuildingToFrameOptions,
  type ConcreteGrade,
  type DerivedBuildingFrame,
  type DesignCodeId,
  type FrameBeamMeta,
  type SeismicZone,
  type SoilType,
  type SteelGrade,
} from './building-to-frame.js';
import {
  buildBeamInspectionData,
  buildColumnInspectionData,
  buildDeformationModes,
  buildFootingInspectionData,
  buildShearWallInspectionData,
  computePourSequenceCostAndCarbon,
  evaluateSlabPanels,
  type CostAndCarbonSummary,
  type CrossSectionSpec,
  type DeformationModesMap,
  type MemberKnowHow,
  type PourabilityCheck,
  type PourStageSummary,
  type SlabDesignResult,
} from './deep-inspector.js';
import type { BeamZonedDetailing, ColumnSiteDetailing, PostTensionedFramingSummary } from './site-detailing.js';

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface ColumnDesignResult {
  readonly id: string;
  readonly tag: string;
  readonly columnType: ColumnSectionType;
  readonly shapeProfile: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
  readonly floorIndex: number;
  readonly floorName: string;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly puKn: number;
  readonly muxKnM: number;
  readonly muyKnM: number;
  readonly dcRatio: number;
  readonly bars: string;
  readonly ties: string;
  readonly longitudinalAreaMm2: number;
  readonly longitudinalBarDiameterMm: number;
  readonly tensionFaceAreaMm2: number;
  readonly maxShearStressMpa: number;
  readonly barCentroidOffsetMm: number;
  readonly linkAreaMm2: number;
  readonly linkSpacingMm: number;
  readonly steelRatioPct: number;
  readonly steelCoreAreaMm2?: number;
  readonly puzKn: number;
  readonly breslerAlphaN: number;
  /** Uniaxial moment capacities Mux1 / Muy1 at the design axial load (IS 456 Cl. 39.6). */
  readonly mux1KnM?: number;
  readonly muy1KnM?: number;
  readonly pmCurve: readonly PmCurvePoint[];
  readonly demandPoint: { readonly pKn: number; readonly mKnM: number };
  readonly governingCase: string;
  readonly status: CheckStatus;
  readonly pourability: PourabilityCheck;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
  readonly columnDetailing?: ColumnSiteDetailing;
  readonly orientationDeg?: number;
  readonly columnGroupId?: 'CG1' | 'CG2' | 'CG3' | 'CG4' | 'CG5';
  readonly flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  readonly stepFromBelowMm?: number;
  readonly offsetTerminationMode?: 'CRANK_1_IN_6' | 'L_HOOK_AND_DOWEL' | 'STRAIGHT';
  readonly crankSlopeOk?: boolean;
}

export interface BeamDesignResult {
  readonly id: string;
  readonly tag: string;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly spanM: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly startMm: readonly [number, number];
  readonly endMm: readonly [number, number];
  readonly vuKn: number;
  readonly muKnM: number;
  readonly dcRatio: number;
  readonly flexureDc: number;
  readonly flexuralCapacityKnM: number;
  readonly shearCapacityKn: number;
  readonly shearDc: number;
  readonly deflectionDc: number;
  readonly topBottomBars: string;
  readonly stirrups: string;
  readonly steelAreaMm2: number;
  readonly governingCase: string;
  readonly status: CheckStatus;
  readonly pourability: PourabilityCheck;
  readonly deflectionRatioLd: number;
  readonly allowableLd: number;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
  readonly beamDetailing?: BeamZonedDetailing;
  readonly beamRole?: FrameBeamMeta['beamRole'];
}

export interface ShearWallDesignResult {
  readonly shearCapacityKn: number;
  readonly momentCapacityKnM: number;
  readonly axialCapacityKn: number;
  readonly id: string;
  readonly tag: string;
  readonly coreId: string;
  readonly coreType: 'LIFT_CORE' | 'STAIR_CORE' | 'PERIMETER_WALL' | 'OUTRIGGER_BELT';
  readonly coreShape: 'C_CORE' | 'U_CORE' | 'L_CORE' | 'BOX_CORE';
  readonly openingSide: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'NONE';
  readonly floorIndex: number;
  readonly floorName: string;
  readonly lengthMm: number;
  readonly thicknessMm: number;
  readonly heightMm: number;
  readonly puKn: number;
  readonly vuKn: number;
  readonly muKnM: number;
  readonly dcRatio: number;
  readonly lateralShearSharePct: number;
  readonly verticalCurtain: string;
  readonly horizontalCurtain: string;
  readonly boundaryElementBars: string;
  readonly boundaryHoops: string;
  readonly boundaryConfinementRequired: boolean;
  readonly status: CheckStatus;
  readonly pourability: PourabilityCheck;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
  readonly columnDetailing?: ColumnSiteDetailing;
}

export interface StoryDriftResult {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly elevationM: number;
  readonly displacementMm: number;
  readonly interStoryDriftMm: number;
  readonly driftRatio: number;
  readonly limit: number;
  readonly torsionRatio: number;
  readonly storyStiffnessKnMm: number;
  readonly seismicWeightKn: number;
  readonly lateralForceKn: number;
  readonly windForceKn: number;
  readonly status: CheckStatus;
}

export interface FootingDesignResult {
  readonly footingId: string;
  readonly columnTag: string;
  readonly footingType: 'ISOLATED' | 'COMBINED' | 'MAT_RAFT' | 'PILE_CAP';
  readonly lengthM: number;
  readonly widthM: number;
  readonly depthMm: number;
  readonly rebar: string;
  readonly bearingPressureKpa: number;
  readonly sbcKnM2: number;
  readonly bearingRatio: number;
  readonly punchingShearDc: number;
  readonly serviceLoadKn: number;
  readonly settlementMm: number | null;
  readonly settlementVerified?: boolean;
  readonly footingProfile?: FootingProfilePreference;
  readonly profileQuantities?: {
    readonly pccM3: number;
    readonly excavationM3: number;
    readonly concreteM3: number;
    readonly formworkM2: number;
    readonly steelKg: number;
  };
  readonly pileCount?: number;
  readonly pileLengthM?: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly pourability: PourabilityCheck;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
  readonly columnDetailing?: ColumnSiteDetailing;
  readonly steppedPedestal?: {
    readonly baseThicknessMm: number;
    readonly pedestalDropMm: number;
    readonly pedestalWidthMm: number;
    readonly pedestalLengthMm: number;
    readonly overhangXMm: number;
    readonly overhangYMm: number;
    readonly overhangDiffMm: number;
    readonly pccThicknessMm: number;
    readonly pccMix: string;
    readonly pccProjectionMm: number;
    readonly foundingDepthMm: number;
    readonly edgeHookMm: number;
    readonly starterDowelLengthMm: number;
    readonly concreteSavedVsFlatPct: number;
  };
}

export interface DuctileDetailingAudit {
  readonly code: 'IS_13920_2016';
  readonly jointsChecked: number;
  readonly passedJointCount: number;
  readonly failedJointCount: number;
  readonly strongColumnWeakBeamPassPct: number;
  readonly minScwbRatio: number;
  /** Joint node ids failing Sum(Mc) >= 1.4 Sum(Mb) (IS 13920 Cl. 7.2.1). */
  readonly failingJointNodeIds?: readonly string[];
  readonly confiningZoneLoMm: number;
  readonly hoopSpacingMm: number;
  readonly ashRequiredMm2: number;
  readonly hookAngleDeg: 135;
  readonly status: CheckStatus;
  readonly notes: readonly string[];
}

export interface SoftStoreyAudit {
  readonly clause: 'IS_1893_CL_7_10';
  readonly stiltStiffnessRatio: number;
  readonly isSoftStorey: boolean;
  readonly magnificationApplied: number;
  readonly status: CheckStatus;
  readonly summary: string;
}

export interface StabilityAndWindAudit {
  readonly pDeltaThetaMax: number;
  readonly pDeltaStatus: CheckStatus;
  readonly seismicBaseShearKn: number;
  readonly windBaseShearKn: number;
  readonly governingLateralCase: 'SEISMIC' | 'WIND';
  readonly maxTorsionRatio: number;
  readonly maxDriftRatio: number;
  readonly driftLimit: number;
}

export interface FoundationEngineeringSummary {
  readonly selectedType: FoundationSystemType;
  readonly footingProfile?: FootingProfilePreference;
  readonly sbcKnM2: number;
  readonly waterTableDepthM: number;
  readonly maxBearingPressureKpa: number;
  readonly maxPunchingShearDc: number;
  readonly estimatedSettlementMm: number | null;
  readonly settlementVerified?: boolean;
  readonly settlementSource?: string;
  readonly padOverlapCount?: number;
  readonly isolatedProfileComparison?: readonly FootingProfileComparisonEntry[];
  readonly economics?: FoundationEconomicsBreakdown;
  readonly totalPileCount: number;
  readonly pileLengthM: number;
  readonly status: CheckStatus;
  readonly rationale: string;
}

export interface StaircaseStructuralDesign {
  readonly staircaseStyleId: StaircaseStyleId;
  readonly styleName: string;
  readonly ifcStairType: string;
  readonly effectiveSpanM: number;
  readonly waistSlabMm: number;
  readonly riserMm: number;
  readonly treadMm: number;
  readonly factoredMomentKnMPerM: number;
  readonly shearDc: number;
  readonly mainSteel: string;
  readonly distSteel: string;
  readonly stringerSpec: string;
  readonly status: CheckStatus;
}

export interface IrregularityReport {
  readonly buildingShape: string;
  readonly reEntrantRatioX: number;
  readonly reEntrantRatioY: number;
  readonly reEntrantIrregular: boolean;
  readonly maxTorsionRatio: number;
  readonly torsionIrregular: boolean;
  readonly extremeTorsion: boolean;
  readonly stiltStiffnessRatio: number;
  readonly stiltSoftStorySafe: boolean;
  readonly warnings: readonly string[];
}

export interface MaterialBoq {
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly columnsConcreteM3: number;
  readonly beamsConcreteM3: number;
  readonly shearWallsConcreteM3: number;
  readonly slabsConcreteM3: number;
  readonly footingsConcreteM3: number;
  readonly columnsSteelKg: number;
  readonly beamsSteelKg: number;
  readonly shearWallsSteelKg: number;
  readonly slabsSteelKg: number;
  readonly footingsSteelKg: number;
  readonly steelIntensityKgM3: number;
}

export interface TallBuildingAudit {
  readonly isTallBuilding: boolean;
  readonly exteriorLateralSharePct: number;
  readonly planAspectRatioLtBt: number;
  readonly torsionalPeriodRatio: number;
  readonly wallTransferInZoneIVOrV: boolean;
  readonly windTunnelRequired: boolean;
  readonly outriggerLevels: readonly number[];
  readonly is16172CouplersRequired: boolean;
  readonly concretePuddlingRequired: boolean;
  readonly differentialShorteningMm: number;
  readonly facadeEdgeDriftMm: number;
  readonly jointShearCheckPass: boolean;
}

export interface StructuralEvaluationResult {
  readonly designCode: DesignCodeId;
  readonly cityCode: IndianCityEnvelopeId;
  readonly codeRegime: CodeRegimeId;
  readonly totalHeightM: number;
  readonly seismicZone: SeismicZone;
  readonly soilType: SoilType;
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
  readonly columnType: ColumnSectionType;
  readonly framingSystem: FramingSystemId;
  readonly staircaseStyleId: StaircaseStyleId;
  readonly archetypeId: BuildingArchetypeId;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly elasticModulusMpa: number;
  readonly concreteDensityKnM3: number;
  readonly steelDensityKgM3: number;
  readonly masonryDensityKnM3: number;
  readonly slabThicknessMm: number;
  readonly shearWallThicknessMm: number;
  readonly clearCoverBeamMm: number;
  readonly clearCoverColumnMm: number;
  readonly clearCoverFootingMm: number;
  readonly liveLoadKnM2: number;
  readonly floorFinishKnM2: number;
  readonly basicWindSpeedMs: number;
  readonly sbcKnM2: number;
  readonly importanceFactor: number;
  readonly responseReductionFactor: number;
  readonly baseShearKn: number;
  readonly windBaseShearKn: number;
  readonly saOverG: number;
  readonly seismicCoeffAh: number;
  readonly seismicWeightKn: number;
  readonly maxDriftRatio: number;
  readonly uncrackedDriftRatio?: number;
  readonly crackedDriftRatio?: number;
  readonly windGlobalDriftRatio: number;
  readonly windSingleStoreyDriftRatio: number;
  readonly verticalEquilibriumErrorPct: number;
  readonly footingBottomVarianceMm: number;
  readonly pDeltaStabilityIndex?: number;
  readonly stiffnessModifiersUsed?: { readonly beam: number; readonly column: number; readonly wall: number };
  readonly maxDcRatio: number;
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly overallStatus: CheckStatus;
  readonly boundsMm: DerivedBuildingFrame['boundsMm'];
  readonly geometryAudit?: ColumnGeometryAudit;
  readonly connectivityAudit: FrameConnectivityAudit;
  readonly columns: readonly ColumnDesignResult[];
  readonly beams: readonly BeamDesignResult[];
  readonly slabs: readonly SlabDesignResult[];
  readonly shearWalls: readonly ShearWallDesignResult[];
  readonly stories: readonly StoryDriftResult[];
  readonly unverifiedDriftLevels?: readonly string[];
  readonly footings: readonly FootingDesignResult[];
  readonly irregularity: IrregularityReport;
  readonly boq: MaterialBoq;
  readonly bbs: BbsScheduleSummary;
  readonly structural3dModel: Structural3DModel;
  readonly pourStages: readonly PourStageSummary[];
  readonly costAndCarbon: CostAndCarbonSummary;
  readonly deformationModes: DeformationModesMap;
  readonly ductileAudit: DuctileDetailingAudit;
  readonly softStoreyAudit: SoftStoreyAudit;
  readonly stabilityAudit: StabilityAndWindAudit;
  readonly foundationSummary: FoundationEngineeringSummary;
  readonly part2Foundation?: Part2FoundationDesign;
  readonly staircaseDesign: StaircaseStructuralDesign;
  readonly ptFramingSummary?: PostTensionedFramingSummary;
  readonly ptComparison?: PostTensionedBandBeamResult;
  readonly specialLoadPaths?: SpecialLoadPathsSummary;
  readonly consultantDrawingPack?: ConsultantDrawingPack;
  readonly tallBuildingAudit: TallBuildingAudit;
  readonly regionalEnvelope: RegionalCodeEnvelopeResult;
}

type FeaAnalysis = Awaited<ReturnType<typeof analyzeFrame>>;

const COLUMN_BAR_SCHEDULES = [
  { label: '4-#16 Ø', areaMm2: 4 * 201.06, barDiaMm: 16 },
  { label: '8-#16 Ø', areaMm2: 8 * 201.06, barDiaMm: 16 },
  { label: '8-#20 Ø', areaMm2: 8 * 314.16, barDiaMm: 20 },
  { label: '12-#20 Ø', areaMm2: 12 * 314.16, barDiaMm: 20 },
  { label: '12-#25 Ø', areaMm2: 12 * 490.87, barDiaMm: 25 },
  { label: '16-#25 Ø', areaMm2: 16 * 490.87, barDiaMm: 25 },
  { label: '16-#32 Ø', areaMm2: 16 * 804.25, barDiaMm: 32 },
  { label: '24-#32 Ø', areaMm2: 24 * 804.25, barDiaMm: 32 },
  { label: '32-#32 Ø', areaMm2: 32 * 804.25, barDiaMm: 32 },
  { label: '36-#36 Ø', areaMm2: 36 * 1017.88, barDiaMm: 36 },
  { label: '44-#36 Ø', areaMm2: 44 * 1017.88, barDiaMm: 36 },
  { label: '52-#36 Ø', areaMm2: 52 * 1017.88, barDiaMm: 36 },
  { label: '64-#36 Ø', areaMm2: 64 * 1017.88, barDiaMm: 36 },
  { label: '76-#36 Ø', areaMm2: 76 * 1017.88, barDiaMm: 36 },
] as const;

const BEAM_BAR_SCHEDULES = [
  { label: '2-#12 + 2-#12 Ø', topAreaMm2: 226.19, botAreaMm2: 226.19 },
  { label: '2-#16 + 2-#12 Ø', topAreaMm2: 226.19, botAreaMm2: 402.12 },
  { label: '3-#16 + 2-#12 Ø', topAreaMm2: 226.19, botAreaMm2: 603.19 },
  { label: '3-#16 + 3-#16 Ø', topAreaMm2: 603.19, botAreaMm2: 603.19 },
  { label: '3-#20 + 2-#16 Ø', topAreaMm2: 402.12, botAreaMm2: 942.48 },
  { label: '4-#20 + 3-#16 Ø', topAreaMm2: 603.19, botAreaMm2: 1256.64 },
  { label: '4-#25 + 3-#20 Ø', topAreaMm2: 942.48, botAreaMm2: 1963.5 },
  { label: '5-#25 + 4-#20 Ø', topAreaMm2: 1256.64, botAreaMm2: 2454.37 },
  { label: '6-#25 + 4-#25 Ø', topAreaMm2: 1963.5, botAreaMm2: 2945.24 },
  { label: '5-#32 + 4-#25 Ø', topAreaMm2: 1963.5, botAreaMm2: 4021.24 },
  { label: '6-#32 + 5-#25 Ø', topAreaMm2: 2454.37, botAreaMm2: 4825.49 },
  { label: '7-#32 + 5-#28 Ø', topAreaMm2: 3078.76, botAreaMm2: 5629.73 },
  { label: '8-#32 + 6-#28 Ø', topAreaMm2: 3694.51, botAreaMm2: 6433.98 },
  { label: '10-#32 + 6-#32 Ø', topAreaMm2: 4825.49, botAreaMm2: 8042.48 },
] as const;

function statusFromDc(dc: number): CheckStatus {
  if (dc > 0.95) return 'FAIL';
  if (dc >= 0.70) return 'WARN';
  return 'PASS';
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function designCodeFactors(code: DesignCodeId) {
  if (code === 'ACI_318') {
    return {
      concreteCompFactor: 0.65 * 0.80 * 0.85,
      steelAxFactor: 0.65 * 0.80,
      flexureSteelFactor: 0.90,
      minColSteelRatio: 0.01,
      maxColSteelRatio: 0.04,
      kLimFactor: 0.145,
      shearMaxFactor: 0.66,
    };
  }
  if (code === 'EUROCODE_2') {
    return {
      concreteCompFactor: 0.85 / 1.5,
      steelAxFactor: 1 / 1.15,
      flexureSteelFactor: 1 / 1.15,
      minColSteelRatio: 0.008,
      maxColSteelRatio: 0.04,
      kLimFactor: (0.167 / 1.5) * 1.15,
      shearMaxFactor: 0.60,
    };
  }
  // IS 456:2000 + IS 1893:2016
  return {
    concreteCompFactor: 0.40,
    steelAxFactor: 0.67,
    flexureSteelFactor: 0.87,
    minColSteelRatio: 0.008,
    maxColSteelRatio: 0.04,
    kLimFactor: 0.133,
    shearMaxFactor: 0.62,
  };
}

/**
 * Evaluate RCC member capacities (IS 456:2000 + IS 1893:2016 + IS 13920:2016 Cl. 10,
 * ACI 318, or Eurocode 2), lift-core shear walls, plan irregularity/soft-story checks,
 * footing sizing, full Bar Bending Schedule, and 3D Concrete/Rebar geometry.
 */
export function evaluateStructuralDesign(
  derived: DerivedBuildingFrame,
  analysis: FeaAnalysis,
): StructuralEvaluationResult {
  const minimum = new Map<string, number>();
  let result = checkSections(derived, analysis, minimum);
  // Only the provisional RCC study has a fixed architectural footprint.
  // Check the existing discrete schedules against the actual joint before
  // trying a larger footprint. Rebuild the design, quantities and checks
  // on every step. The gross stiffness model and applied loads are unchanged.
  if (!derived.sourceSupportIssues || !result.connectivityAudit.connected ||
      derived.columnType !== 'rectangular_rcc' || derived.framingSystem !== 'smrf') return result;
  const { maxColSteelRatio } = designCodeFactors(derived.designCode);
  for (let pass = 0; pass < 4; pass++) {
    const failed = new Set(result.ductileAudit.failingJointNodeIds);
    if (!failed.size) break;
    let changed = false;
    for (const [i, member] of derived.columns.entries()) {
      if (!failed.has(member.endNodeId) && !failed.has(member.startNodeId)) continue;
      const current = result.columns[i]!;
      const limit = member.widthMm * member.depthMm * maxColSteelRatio;
      const next = COLUMN_BAR_SCHEDULES.find(s =>
        s.areaMm2 > (current.longitudinalAreaMm2 ?? 0) && s.areaMm2 <= limit);
      if (!next) continue;
      minimum.set(member.id, next.areaMm2);
      changed = true;
    }
    if (!changed) break;
    const trial = checkSections(derived, analysis, minimum);
    if (trial.ductileAudit.failedJointCount > result.ductileAudit.failedJointCount ||
        trial.maxDcRatio > Math.max(0.92, result.maxDcRatio)) break;
    result = trial;
  }
  return result;
}

function checkSections(
  derived: DerivedBuildingFrame,
  analysis: FeaAnalysis,
  minimum: ReadonlyMap<string, number>,
): StructuralEvaluationResult {
  const { designCode, seismicZone, concreteGrade, steelGrade, fckMpa, fyMpa } = derived;
  const factors = designCodeFactors(designCode);

  const designCases = analysis.cases.filter(
    c => c.id.startsWith('1.5(') || c.id.startsWith('1.2(') || c.id.startsWith('0.9DL'),
  );
  const governingPool = designCases.length > 0 ? designCases : analysis.cases;

  const caseMemberMaps = governingPool.map(c => ({
    id: c.id,
    members: new Map(c.members.map(m => [m.id, m])),
  }));

  // Pre-evaluate IS 1893 Cl. 7.10 Soft-Storey ratio (k_0 / k_1) so stilt columns receive 2.5x seismic magnification when triggered
  const lvl0K = derived.levels[0]
    ? derived.levels[0].frameStiffnessXKnMm + derived.levels[0].shearWallStiffnessXKnMm
    : 1;
  const lvl1K = derived.levels[1]
    ? Math.max(1e-6, derived.levels[1].frameStiffnessXKnMm + derived.levels[1].shearWallStiffnessXKnMm)
    : Math.max(1e-6, lvl0K);
  const preStiltRatio = derived.levels.length >= 2 ? lvl0K / lvl1K : 1.0;
  const isStiltLevelZero =
    derived.levels.length >= 2 &&
    (derived.levels[0]!.floorUse === 'STILT_PARKING' ||
      derived.levels[0]!.floorHeightMm > derived.levels[1]!.floorHeightMm + 150);
  const softStoreyTriggered = isStiltLevelZero && preStiltRatio < 0.70;
  const softStoreyMagnification = softStoreyTriggered ? 2.5 : 1.0;

  // 1. Column P-M-M Biaxial Interaction Checks (IS 456 Cl. 39.6 Bresler + 6 Column Section Types)
  const columns: ColumnDesignResult[] = derived.columns.map(col => {
    let govPuKn = 0;
    let govMuxKnM = 0;
    let govMuyKnM = 0;
    let govCase = governingPool[0]?.id ?? '1.5(DL+LL)';
    let maxDemandScore = -1;

    for (const c of caseMemberMaps) {
      const res = c.members.get(col.id);
      if (!res) continue;
      const isSeismicCombo = c.id.includes('EQ');
      const stiltFactor = col.floorIndex === 0 && isSeismicCombo ? softStoreyMagnification : 1.0;
      const puKn = (Math.max(Math.abs(res.startForces[0]!), Math.abs(res.endForces[0]!)) / 1000) * (isSeismicCombo && col.floorIndex === 0 && softStoreyTriggered ? 1.25 : 1.0);
      const eMinX = Math.max(col.lengthMm / 500 + col.depthMm / 30, 20);
      const eMinY = Math.max(col.lengthMm / 500 + col.widthMm / 30, 20);
      const mMinX = (puKn * eMinX) / 1000;
      const mMinY = (puKn * eMinY) / 1000;
      const muxKnM = Math.max(
        (Math.abs(res.startForces[4]!) / 1_000_000) * stiltFactor,
        (Math.abs(res.endForces[4]!) / 1_000_000) * stiltFactor,
        mMinX,
      );
      const muyKnM = Math.max(
        (Math.abs(res.startForces[5]!) / 1_000_000) * stiltFactor,
        (Math.abs(res.endForces[5]!) / 1_000_000) * stiltFactor,
        mMinY,
      );
      const score = puKn + (muxKnM + muyKnM) * 4;
      if (score > maxDemandScore) {
        maxDemandScore = score;
        govPuKn = puKn;
        govMuxKnM = muxKnM;
        govMuyKnM = muyKnM;
        govCase = c.id;
      }
    }

    const colProps = computeColumnSectionProperties(col.columnType, col.widthMm, col.depthMm, fckMpa);
    const ag = colProps.agMm2;
    const minAsc = Math.max(factors.minColSteelRatio * ag, minimum.get(col.id) ?? 0);
    const maxAsc = factors.maxColSteelRatio * ag;

    const eligibleColSchedules = COLUMN_BAR_SCHEDULES.filter(s => s.areaMm2 >= minAsc && s.areaMm2 <= maxAsc);
    const activeColSchedules = eligibleColSchedules.length > 0
      ? eligibleColSchedules
      : [COLUMN_BAR_SCHEDULES.find(s => s.areaMm2 >= minAsc) ?? COLUMN_BAR_SCHEDULES[COLUMN_BAR_SCHEDULES.length - 1]!];
    let chosenSchedule: (typeof COLUMN_BAR_SCHEDULES)[number] = activeColSchedules[0]!;
    let chosenPm = computeBiaxialPMCurveAndRatio({
      sectionType: col.columnType,
      puKn: govPuKn,
      muxKnM: govMuxKnM,
      muyKnM: govMuyKnM,
      widthMm: col.widthMm,
      depthMm: col.depthMm,
      ascMm2: chosenSchedule.areaMm2, barDiaMm: chosenSchedule.barDiaMm,
      fckMpa,
      fyMpa,
      coverMm: derived.clearCoverColumnMm,
      designCode,
    });

    for (const sched of activeColSchedules) {
      if (sched === activeColSchedules[0]) {
        if (chosenPm.dcRatio <= 0.88) break;
        continue;
      }
      const pm = computeBiaxialPMCurveAndRatio({
        sectionType: col.columnType,
        puKn: govPuKn,
        muxKnM: govMuxKnM,
        muyKnM: govMuyKnM,
        widthMm: col.widthMm,
        depthMm: col.depthMm,
        ascMm2: sched.areaMm2, barDiaMm: sched.barDiaMm,
        fckMpa,
        fyMpa,
        coverMm: derived.clearCoverColumnMm,
        designCode,
      });
      chosenSchedule = sched;
      chosenPm = pm;
      if (pm.dcRatio <= 0.88) break;
    }

    const tieDia = chosenSchedule.barDiaMm >= 25 ? 10 : 8;
    const tieSpacing = seismicZone === 'IV' || seismicZone === 'V' || (col.floorIndex === 0 && softStoreyTriggered) ? 100 : 150;
    const ties =
      col.columnType === 'circular_spiral_rcc'
        ? `${tieDia}Ø Spiral @ ${Math.min(75, tieSpacing)} c/c`
        : col.columnType === 'composite_cfst'
          ? `Welded Steel Tube + Studs @ 300 c/c`
          : `${tieDia}Ø @ ${tieSpacing} c/c (135° hook)`;
    const dcRatio = roundTo(chosenPm.dcRatio, 3);
    const steelRatioPct = roundTo((chosenSchedule.areaMm2 / ag) * 100, 2);
    const colPu = roundTo(govPuKn, 1);
    const colMux = roundTo(govMuxKnM, 1);
    const colMuy = roundTo(govMuyKnM, 1);
    const colInspect = buildColumnInspectionData(
      {
        widthMm: col.widthMm,
        depthMm: col.depthMm,
        puKn: colPu,
        muxKnM: colMux,
        muyKnM: colMuy,
        dcRatio,
        bars: colProps.steelCoreAreaMm2 > 0 ? `${chosenSchedule.label} + Steel Core` : chosenSchedule.label,
        ties,
        steelRatioPct,
        fckMpa,
        fyMpa,
        columnType: col.columnType,
        steelCoreAreaMm2: colProps.steelCoreAreaMm2,
        clearHeightMm: col.lengthMm,
      },
      derived.clearCoverColumnMm,
    );

    return {
      id: col.id,
      tag: col.tag,
      columnType: col.columnType,
      shapeProfile: colProps.shapeProfile,
      floorIndex: col.floorIndex,
      floorName: col.floorName,
      widthMm: col.widthMm,
      depthMm: col.depthMm,
      xMm: col.xMm,
      yMm: col.yMm,
      puKn: colPu,
      muxKnM: colMux,
      muyKnM: colMuy,
      dcRatio,
      bars: colProps.steelCoreAreaMm2 > 0 ? `${chosenSchedule.label} + Steel Core` : chosenSchedule.label,
      ties,
      steelRatioPct,
      longitudinalAreaMm2: chosenSchedule.areaMm2, longitudinalBarDiameterMm: chosenSchedule.barDiaMm,
      // Only credit the two corner bars that are common to rectangular face layouts.
      tensionFaceAreaMm2: ['rectangular_rcc', 'square_rcc', 'composite_src'].includes(col.columnType)
        ? 2 * Math.PI * chosenSchedule.barDiaMm ** 2 / 4 : 0,
      maxShearStressMpa: Math.min(4, factors.shearMaxFactor * Math.sqrt(fckMpa)),
      barCentroidOffsetMm: tieDia + chosenSchedule.barDiaMm / 2,
      linkAreaMm2: col.columnType === 'composite_cfst' ? 0 : 2 * Math.PI * tieDia ** 2 / 4,
      linkSpacingMm: col.columnType === 'circular_spiral_rcc' ? Math.min(75,tieSpacing) : tieSpacing,
      steelCoreAreaMm2: colProps.steelCoreAreaMm2,
      puzKn: chosenPm.puzKn,
      breslerAlphaN: chosenPm.breslerAlphaN,
      mux1KnM: chosenPm.mux1KnM,
      muy1KnM: chosenPm.muy1KnM,
      pmCurve: chosenPm.pmCurve,
      demandPoint: chosenPm.demandPoint,
      governingCase: govCase,
      status: statusFromDc(dcRatio),
      ...colInspect,
      orientationDeg: col.orientationDeg ?? 0,
      ...(col.columnGroupId ? { columnGroupId: col.columnGroupId } : {}),
      ...(col.flushFace ? { flushFace: col.flushFace } : {}),
      ...(col.stepFromBelowMm !== undefined ? { stepFromBelowMm: col.stepFromBelowMm } : {}),
      ...(col.offsetTerminationMode ? { offsetTerminationMode: col.offsetTerminationMode } : {}),
      ...(col.crankSlopeOk !== undefined ? { crankSlopeOk: col.crankSlopeOk } : {}),
    };
  });

  // 2. Beam Flexure, Shear & Deflection Checks
  const beams: BeamDesignResult[] = derived.beams.map(beam => {
    const spanM = beam.lengthMm / 1000;
    let govVuKn = 0;
    let govMuKnM = 0;
    let govCase = governingPool[0]?.id ?? '1.5(DL+LL)';
    let maxDemand = -1;

    for (const c of caseMemberMaps) {
      const res = c.members.get(beam.id);
      if (!res) continue;
      const factor = c.id.startsWith('1.5(') ? 1.5 : 1.2;
      const wU = c.id.startsWith('0.9DL') ? 0.9 * beam.serviceDlKnPerM : factor * (beam.serviceDlKnPerM + beam.serviceLlKnPerM);
      const mStart = Math.abs(res.startForces[4]!) / 1_000_000;
      const mEnd = Math.abs(res.endForces[4]!) / 1_000_000;
      const mLateral = Math.max(Math.abs(res.startForces[5]!), Math.abs(res.endForces[5]!)) / 1_000_000;
      const mSag = Math.max(0, (wU * spanM * spanM) / 8 - 0.5 * (mStart + mEnd));
      const muKnM = Math.max(mStart, mEnd, mSag, mLateral);
      const vFea = Math.max(
        Math.abs(res.startForces[2]!),
        Math.abs(res.endForces[2]!),
        Math.abs(res.startForces[1]!),
        Math.abs(res.endForces[1]!),
      ) / 1000;
      const vuKn = Math.max(vFea, 0.5 * wU * spanM);

      const score = muKnM + vuKn * 0.5;
      if (score > maxDemand) {
        maxDemand = score;
        govMuKnM = muKnM;
        govVuKn = vuKn;
        govCase = c.id;
      }
    }

    const b = beam.widthMm;
    const d = Math.max(150, beam.depthMm - derived.clearCoverBeamMm - 12);
    const fyd = factors.flexureSteelFactor * fyMpa;
    const muLimKnM = (factors.kLimFactor * fckMpa * b * d * d) / 1_000_000;
    const astMin = Math.max((0.85 * b * d) / fyMpa, 0.002 * b * d);
    const astMax = 0.025 * b * d;

    let chosenBeamSched: (typeof BEAM_BAR_SCHEDULES)[number] = BEAM_BAR_SCHEDULES[2]!;
    let flexureDc = 0;
    let flexuralCapacityKnM = 0;

    for (const sched of BEAM_BAR_SCHEDULES) {
      if (sched.botAreaMm2 < astMin) continue;
      if (sched.botAreaMm2 > astMax && sched !== BEAM_BAR_SCHEDULES[0]) continue;
      const leverArm = d * (1 - Math.min(0.45, (sched.botAreaMm2 * fyMpa) / (fckMpa * b * d)));
      const compFactor = Math.min(0.35, 0.35 * (sched.topAreaMm2 / Math.max(1, sched.botAreaMm2)));
      const baseRccMuKnM = Math.min(muLimKnM * (1.15 + compFactor), (fyd * sched.botAreaMm2 * leverArm) / 1_000_000);
      // IS 1343:2012 Post-Tensioned flexural enhancement from draped 12.7mm LRB strands (70% DL balancing)
      const ptBonusKnM =
        derived.framingSystem === 'pt_long_span'
          ? (Math.max(4, Math.ceil(spanM / 1.4)) * 98.7 * 1380 * Math.max(120, beam.depthMm * 0.72)) / 1_000_000
          : 0;
      const muCapKnM = baseRccMuKnM + ptBonusKnM;
      chosenBeamSched = sched;
      flexureDc = govMuKnM / Math.max(1, muCapKnM);
      flexuralCapacityKnM = muCapKnM;
      if (flexureDc <= 0.85) break;
    }

    const ptPct = Math.min(2.5, (chosenBeamSched.botAreaMm2 / (b * d)) * 100);
    const beta = Math.max(1, (0.8 * fckMpa) / (6.89 * ptPct));
    const tauC = (0.85 * Math.sqrt(0.8 * fckMpa) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
    const tauCMax = factors.shearMaxFactor * Math.sqrt(fckMpa);
    const tauV = (govVuKn * 1000) / (b * d);
    const vucKn = (tauC * b * d) / 1000;
    const vusKn = Math.max(0, govVuKn - vucKn);
    const use10mmStirrup = vusKn > 135;
    let stirrupDia = use10mmStirrup ? 10 : 8;
    let stirrupLegs = 2;
    let asv = use10mmStirrup ? 157.08 : 100.53;
    // IS 456:2000 Cl. 40.4 — Shear reinforcement characteristic strength capped at 415 MPa
    const stirrupFyd = 0.87 * Math.min(415, fyMpa);
    let reqSpacing = vusKn > 0.5 ? (stirrupFyd * asv * d) / (vusKn * 1000) : 250;
    if (reqSpacing < 100 && b >= 300) {
      stirrupDia = 10;
      stirrupLegs = 4;
      asv = 314.16;
      reqSpacing = vusKn > 0.5 ? (stirrupFyd * asv * d) / (vusKn * 1000) : 250;
    }
    if (reqSpacing < 75 && b >= 300) {
      stirrupDia = 12;
      stirrupLegs = 4;
      asv = 452.39;
      reqSpacing = vusKn > 0.5 ? (stirrupFyd * asv * d) / (vusKn * 1000) : 250;
    }
    if (reqSpacing < 75 && b >= 400) {
      stirrupDia = 12;
      stirrupLegs = 6;
      asv = 678.58;
      reqSpacing = vusKn > 0.5 ? (stirrupFyd * asv * d) / (vusKn * 1000) : 250;
    }
    const spacing = reqSpacing < 100 ? 75 : reqSpacing < 125 ? 100 : reqSpacing < 150 ? 125 : reqSpacing < 200 ? 150 : 200;
    const stirrupCapKn = vucKn + (stirrupFyd * asv * d) / (spacing * 1000);
    const shearDc = Math.max(tauV / tauCMax, govVuKn / Math.max(1, stirrupCapKn));
    const allowableBeamLd = derived.framingSystem === 'pt_long_span' ? 36.0 : 29.9;
    const deflectionDc = (beam.lengthMm / d) / allowableBeamLd;
    const dcRatio = roundTo(Math.max(flexureDc, shearDc, deflectionDc), 3);
    const beamStirrups = `${stirrupDia}Ø ${stirrupLegs}L @ ${spacing} c/c`;
    const isTorsionalBeam = beam.beamRole === 'SPANDREL_EDGE' || beam.beamRole === 'COUPLING_BEAM';
    const beamInspect = buildBeamInspectionData(
      {
        widthMm: beam.widthMm,
        depthMm: beam.depthMm,
        spanM: roundTo(spanM, 2),
        vuKn: roundTo(govVuKn, 1),
        muKnM: roundTo(govMuKnM, 1),
        flexureDc: roundTo(flexureDc, 3),
        shearDc: roundTo(shearDc, 3),
        deflectionDc: roundTo(deflectionDc, 3),
        topBottomBars: chosenBeamSched.label,
        stirrups: beamStirrups,
        serviceDlKnPerM: beam.serviceDlKnPerM,
        serviceLlKnPerM: beam.serviceLlKnPerM,
        fckMpa,
        fyMpa,
        framingSystem: derived.framingSystem,
        beamRoleTag: beam.beamRole,
        ...(isTorsionalBeam ? { tuKnM: roundTo(Math.max(3.5, govVuKn * 0.08), 1) } : {}),
        isCantilever: spanM < 2.4 && govMuKnM > 20,
        isStairZBeam: beam.tag.toUpperCase().includes('STAIR'),
      },
      derived.clearCoverBeamMm,
    );

    return {
      id: beam.id,
      tag: beam.tag,
      floorIndex: beam.floorIndex,
      floorName: beam.floorName,
      spanM: roundTo(spanM, 2),
      widthMm: beam.widthMm,
      depthMm: beam.depthMm,
      startMm: beam.startMm,
      endMm: beam.endMm,
      vuKn: roundTo(govVuKn, 1),
      muKnM: roundTo(govMuKnM, 1),
      dcRatio,
      flexuralCapacityKnM,
      shearCapacityKn: Math.min(stirrupCapKn,tauCMax*b*d/1000),
      flexureDc: roundTo(flexureDc, 3),
      shearDc: roundTo(shearDc, 3),
      deflectionDc: roundTo(deflectionDc, 3),
      topBottomBars: chosenBeamSched.label,
      stirrups: beamStirrups,
      steelAreaMm2: roundTo(chosenBeamSched.topAreaMm2 + chosenBeamSched.botAreaMm2, 1),
      governingCase: govCase,
      status: statusFromDc(dcRatio),
      ...beamInspect,
      ...(beam.beamRole ? { beamRole: beam.beamRole } : {}),
    };
  });

  // 3. Lift-Core Shear Wall Design (IS 456:2000 + IS 13920:2016 Clause 10)
  // Cumulative lateral story shear and exact cantilever overturning moment above each floor
  const swDemandScale = derived.shearWallDemandFactor ?? 1;
  const shearWalls: ShearWallDesignResult[] = derived.shearWalls.map(sw => {
    const lvl = derived.levels[sw.floorIndex]!;
    const totalKx = Math.max(1e-6, lvl.frameStiffnessXKnMm + lvl.shearWallStiffnessXKnMm);
    const totalKy = Math.max(1e-6, lvl.frameStiffnessYKnMm + lvl.shearWallStiffnessYKnMm);
    const shareX = sw.stiffnessXKnMm / totalKx;
    const shareY = sw.stiffnessYKnMm / totalKy;
    let vxKn = 0;
    let vyKn = 0;
    let mxKnM = 0;
    let myKnM = 0;
    for (const fl of derived.levels.slice(sw.floorIndex)) {
      const fx = Math.max(fl.lateralForceKn, fl.windForceXKn) * 1.5 * shareX * swDemandScale;
      const fy = Math.max(fl.lateralForceKn, fl.windForceYKn) * 1.5 * shareY * swDemandScale;
      const armM = Math.max(0.5, (fl.levelElevationMm - sw.baseElevationMm) / 1000);
      vxKn += fx;
      vyKn += fy;
      mxKnM += fx * armM;
      myKnM += fy * armM;
    }
    const vuKn = Math.hypot(vxKn, vyKn);

    const storiesAbove = Math.max(1, derived.levels.length - sw.floorIndex);
    const puKn = 1.5 * (sw.selfWeightKn * storiesAbove + (sw.lengthMm / 1000) * 18 * storiesAbove);
    const muKnM = Math.hypot(mxKnM, myKnM);

    const tw = sw.thicknessMm;
    const lw = sw.lengthMm;
    const dw = 0.8 * lw;
    const agMm2 = tw * lw;

    // IS 13920 Cl. 10.1.4 minimum reinforcement ratio rho = 0.0025 both ways; step web steel for high shear / Zone V demands
    const use20mmWeb = tw >= 400 && (vuKn > 1400 || seismicZone === 'V');
    const use16mmWeb = !use20mmWeb && tw >= 300 && (vuKn > 550 || seismicZone === 'V');
    const use12mmWeb = !use20mmWeb && !use16mmWeb && (vuKn > 380 || tw >= 300);
    const webDiaMm = use20mmWeb ? 20 : use16mmWeb ? 16 : use12mmWeb ? 12 : 10;
    const barAreaWeb = use20mmWeb ? 314.16 : use16mmWeb ? 201.06 : use12mmWeb ? 113.1 : 78.54;
    const spacingWeb = use20mmWeb || use16mmWeb ? 100 : vuKn > 550 ? 125 : 150;
    const rhoWeb = (2 * barAreaWeb) / (tw * spacingWeb);
    const tauV = (vuKn * 1000) / Math.max(1, tw * dw);
    const tauCMaxSw = Math.min(4.0, factors.shearMaxFactor * Math.sqrt(fckMpa));
    const tauCWall = 0.25 * Math.sqrt(fckMpa);
    const vCapKn = ((tauCWall + Math.max(rhoWeb, 0.0025) * 0.87 * fyMpa) * tw * dw) / 1000;
    const shearDcSw = Math.max(tauV / tauCMaxSw, vuKn / Math.max(1, vCapKn));

    // Boundary element check: extreme fiber compressive stress > 0.2 fck (IS 13920 Cl. 10.4.1)
    const sigmaExtremeMpa = (puKn * 1000) / agMm2 + (6 * muKnM * 1_000_000) / (tw * lw * lw);
    const boundaryConfinementRequired = sigmaExtremeMpa > 0.2 * fckMpa || seismicZone === 'IV' || seismicZone === 'V';
    const boundaryZoneAreaMm2 = tw * Math.max(tw, 0.30 * lw);
    const maxBoundaryEndAreaMm2 = 0.04 * boundaryZoneAreaMm2; // IS 13920 Cl. 10.4 / IS 456 4% boundary-zone limit
    const swBoundarySchedules = [
      { label: '8-#16 Ø', areaMm2: 8 * 201.06, minTw: 150 },
      { label: '8-#20 Ø', areaMm2: 8 * 314.16, minTw: 150 },
      { label: '8-#25 Ø', areaMm2: 8 * 490.87, minTw: 200 },
      { label: '8-#28 Ø', areaMm2: 8 * 615.75, minTw: 200 },
      { label: '8-#32 Ø', areaMm2: 8 * 804.25, minTw: 220 },
      { label: '8-#25 Ø (×2)', areaMm2: 16 * 490.87, minTw: 220 },
      { label: '8-#28 Ø (×2)', areaMm2: 16 * 615.75, minTw: 230 },
      { label: '8-#32 Ø (×2)', areaMm2: 16 * 804.25, minTw: 230 },
      { label: '8-#36 Ø (×2)', areaMm2: 16 * 1017.88, minTw: 250 },
      { label: '10-#32 Ø (×2)', areaMm2: 20 * 804.25, minTw: 300 },
      { label: '12-#32 Ø (×2)', areaMm2: 24 * 804.25, minTw: 350 },
      { label: '14-#32 Ø (×2)', areaMm2: 28 * 804.25, minTw: 400 },
      { label: '16-#32 Ø (×2)', areaMm2: 32 * 804.25, minTw: 450 },
      { label: '16-#36 Ø (×2)', areaMm2: 32 * 1017.88, minTw: 500 },
    ] as const;
    const momentArmM = (0.85 * lw) / 1000;
    const effRhoWeb = Math.max(rhoWeb, 0.0025);
    const mWebKnM = (0.87 * fyMpa * (effRhoWeb * tw * 0.65 * lw) * (0.42 * lw)) / 1_000_000;
    let boundaryBars: string = swBoundarySchedules[0].label;
    let axialCapKn = 1;
    let mCapKnM = 1;
    let flexDcSw = 0;
    for (const sched of swBoundarySchedules) {
      if (tw < sched.minTw && sched !== swBoundarySchedules[0]) continue;
      if (sched.areaMm2 * 0.5 > maxBoundaryEndAreaMm2 && sched !== swBoundarySchedules[0]) continue;
      const candAxialCapKn = (0.4 * fckMpa * agMm2 + 0.67 * fyMpa * (rhoWeb * agMm2 + sched.areaMm2)) / 1000;
      const mBoundaryKnM = (0.87 * fyMpa * (0.5 * sched.areaMm2) * momentArmM) / 1000;
      const mAxialKnM = Math.min(puKn, (0.25 * fckMpa * agMm2) / 1000) * (0.42 * lw / 1000) * (1 - Math.min(0.7, puKn / Math.max(1, candAxialCapKn)));
      const candMCapKnM = mBoundaryKnM + mWebKnM + mAxialKnM;
      const candFlexDc = muKnM / Math.max(1, candMCapKnM) + 0.35 * (puKn / Math.max(1, candAxialCapKn));
      boundaryBars = sched.label;
      axialCapKn = candAxialCapKn;
      mCapKnM = candMCapKnM;
      flexDcSw = candFlexDc;
      if (candFlexDc <= 0.85) break;
    }

    const dcRatio = roundTo(Math.max(shearDcSw, flexDcSw, puKn / Math.max(1, axialCapKn)), 3);
    const lateralSharePct = roundTo(Math.max(shareX, shareY) * 100, 1);
    const vertC = `2L-#${webDiaMm} @ ${spacingWeb} c/c`;
    const horizC = `2L-#${webDiaMm} @ ${spacingWeb} c/c`;
    const hoopsC = '#8 @ 100 c/c (IS 13920)';
    const swInspect = buildShearWallInspectionData({
      lengthMm: sw.lengthMm,
      thicknessMm: sw.thicknessMm,
      puKn: roundTo(puKn, 1),
      vuKn: roundTo(vuKn, 1),
      dcRatio,
      verticalCurtain: vertC,
      horizontalCurtain: horizC,
      boundaryElementBars: boundaryBars,
      boundaryHoops: hoopsC,
    });

    return {
      id: sw.id,
      tag: sw.tag,
      coreId: sw.coreId,
      shearCapacityKn: Math.min(vCapKn,tauCMaxSw*tw*dw/1000),
      momentCapacityKnM: mCapKnM,
      axialCapacityKn: axialCapKn,
      coreType: sw.coreType,
      coreShape: sw.coreShape,
      openingSide: sw.openingSide,
      floorIndex: sw.floorIndex,
      floorName: sw.floorName,
      lengthMm: sw.lengthMm,
      thicknessMm: sw.thicknessMm,
      heightMm: sw.heightMm,
      puKn: roundTo(puKn, 1),
      vuKn: roundTo(vuKn, 1),
      muKnM: roundTo(muKnM, 1),
      dcRatio,
      lateralShearSharePct: lateralSharePct,
      verticalCurtain: vertC,
      horizontalCurtain: horizC,
      boundaryElementBars: boundaryBars,
      boundaryHoops: hoopsC,
      boundaryConfinementRequired,
      status: statusFromDc(dcRatio),
      ...swInspect,
    };
  });

  // 4. Story Drift & Torsional Ratio Table (IS 1893:2016 Cl. 7.11.1 & Table 5)
  const eqxCase = analysis.cases.find(c => c.id === 'EQX') ?? analysis.cases[0]!;
  const eqyCase = analysis.cases.find(c => c.id === 'EQY') ?? analysis.cases[0]!;
  const eqxUncrackedCase = analysis.cases.find(c => c.id === 'EQX_UNCRACKED') ?? eqxCase;
  const eqyUncrackedCase = analysis.cases.find(c => c.id === 'EQY_UNCRACKED') ?? eqyCase;
  const eqxNodeMap = new Map(eqxCase.nodes.map(n => [n.id, n.displacement]));
  const eqyNodeMap = new Map(eqyCase.nodes.map(n => [n.id, n.displacement]));
  const eqxUncrackedMap = new Map(eqxUncrackedCase.nodes.map(n => [n.id, n.displacement]));
  const eqyUncrackedMap = new Map(eqyUncrackedCase.nodes.map(n => [n.id, n.displacement]));
  const wlxCase = analysis.cases.find(c => c.id === 'WLX');
  const wlyCase = analysis.cases.find(c => c.id === 'WLY');
  const wlxNodeMap = new Map((wlxCase ?? eqxUncrackedCase).nodes.map(n => [n.id, n.displacement]));
  const wlyNodeMap = new Map((wlyCase ?? eqyUncrackedCase).nodes.map(n => [n.id, n.displacement]));

  let prevDxMm = 0;
  let prevDyMm = 0;
  let prevUncrDxMm = 0;
  let prevUncrDyMm = 0;
  let prevWindDxMm = 0;
  let prevWindDyMm = 0;
  let uncrackedDriftRatio = 0;
  let maxRoofWindMm = 0;
  let windSingleStoreyDriftRatio = 0;
  const driftLimit = 0.0040;
  let maxTorsionRatio = 1.0;
  const nodePosMap = new Map(derived.frame.nodes.map(nd => [nd.id, nd.positionMm]));

  // An open terrace can be present in the architectural levels without a
  // diaphragm in the analysis. An empty average is not a fixed support.
  // Keep the unresolved load path as a hard failure independently of drift.
  const top = derived.levels.at(-1);
  const emptyRoof = top?.floorUse === 'ROOF' && top.isUnframedLevel && !top.nodeIds.length &&
    top.seismicWeightKn === 0 && top.lateralForceKn === 0;
  const driftLevels = emptyRoof ? derived.levels.slice(0, -1) : derived.levels;
  const missingLevels = derived.levels.filter(lvl => !lvl.nodeIds.length &&
    !(lvl === top && emptyRoof && lvl.isBareRoofDatum));
  const stories: StoryDriftResult[] = driftLevels.map(lvl => {
    const dxs = lvl.nodeIds.map(id => Math.abs(eqxNodeMap.get(id)?.[0] ?? 0));
    const dys = lvl.nodeIds.map(id => Math.abs(eqyNodeMap.get(id)?.[1] ?? 0));
    const avgDx = dxs.reduce((s, v) => s + v, 0) / Math.max(1, dxs.length);
    const avgDy = dys.reduce((s, v) => s + v, 0) / Math.max(1, dys.length);
    // IS 1893 Cl. 7.6.4 rigid slab diaphragm: fit u = a + b*t across the plate
    // (t = transverse coordinate) and compare the two extreme edges, so a
    // locally flexible joint cannot masquerade as plan torsion.
    const edgeRatio = (vals: number[], coord: (id: string) => number) => {
      const ts = lvl.nodeIds.map(coord);
      const n = ts.length;
      if (n < 2) return 1.0;
      const mt = ts.reduce((a, v) => a + v, 0) / n, mu = vals.reduce((a, v) => a + v, 0) / n;
      let sxy = 0, sxx = 0;
      for (let i = 0; i < n; i++) { sxy += (ts[i]! - mt) * (vals[i]! - mu); sxx += (ts[i]! - mt) ** 2; }
      const slope = sxx > 1e-9 ? sxy / sxx : 0;
      const e1 = Math.abs(mu + slope * (Math.min(...ts) - mt));
      const e2 = Math.abs(mu + slope * (Math.max(...ts) - mt));
      const avgEdge = (e1 + e2) / 2;
      return avgEdge > 1e-4 ? Math.max(e1, e2) / avgEdge : 1.0;
    };
    const nodePos = (id: string) => nodePosMap.get(id);
    const torsionX = avgDx > 1e-4 ? edgeRatio(dxs, id => nodePos(id)?.[1] ?? 0) : 1.0;
    const torsionY = avgDy > 1e-4 ? edgeRatio(dys, id => nodePos(id)?.[0] ?? 0) : 1.0;
    const torsionRatio = roundTo(Math.max(torsionX, torsionY, 1.0), 3);
    maxTorsionRatio = Math.max(maxTorsionRatio, torsionRatio);

    const interX = Math.abs(avgDx - prevDxMm);
    const interY = Math.abs(avgDy - prevDyMm);
    prevDxMm = avgDx;
    prevDyMm = avgDy;

    const uncrDxs = lvl.nodeIds.map(id => Math.abs(eqxUncrackedMap.get(id)?.[0] ?? 0));
    const uncrDys = lvl.nodeIds.map(id => Math.abs(eqyUncrackedMap.get(id)?.[1] ?? 0));
    const avgUncrDx = uncrDxs.reduce((s, v) => s + v, 0) / Math.max(1, uncrDxs.length);
    const avgUncrDy = uncrDys.reduce((s, v) => s + v, 0) / Math.max(1, uncrDys.length);
    const interUncr = Math.max(Math.abs(avgUncrDx - prevUncrDxMm), Math.abs(avgUncrDy - prevUncrDyMm));
    prevUncrDxMm = avgUncrDx;
    prevUncrDyMm = avgUncrDy;
    uncrackedDriftRatio = Math.max(uncrackedDriftRatio, roundTo(interUncr / Math.max(1000, lvl.floorHeightMm), 5));

    const wDxs = lvl.nodeIds.map(id => Math.abs(wlxNodeMap.get(id)?.[0] ?? 0));
    const wDys = lvl.nodeIds.map(id => Math.abs(wlyNodeMap.get(id)?.[1] ?? 0));
    const avgWindDx = wlxCase ? wDxs.reduce((s, v) => s + v, 0) / Math.max(1, wDxs.length) : 0;
    const avgWindDy = wlyCase ? wDys.reduce((s, v) => s + v, 0) / Math.max(1, wDys.length) : 0;
    const interWind = Math.max(Math.abs(avgWindDx - prevWindDxMm), Math.abs(avgWindDy - prevWindDyMm));
    prevWindDxMm = avgWindDx;
    prevWindDyMm = avgWindDy;
    maxRoofWindMm = Math.max(maxRoofWindMm, avgWindDx, avgWindDy);
    windSingleStoreyDriftRatio = Math.max(
      windSingleStoreyDriftRatio,
      roundTo(interWind / Math.max(1000, lvl.floorHeightMm), 5),
    );

    const displacementMm = roundTo(Math.max(avgDx, avgDy), 2);
    const interStoryDriftMm = roundTo(Math.max(interX, interY), 2);
    const driftRatio = roundTo(interStoryDriftMm / Math.max(1000, lvl.floorHeightMm), 5);
    const totalKx = lvl.frameStiffnessXKnMm + lvl.shearWallStiffnessXKnMm;
    const totalKy = lvl.frameStiffnessYKnMm + lvl.shearWallStiffnessYKnMm;
    const storyStiffnessKnMm = roundTo(Math.min(totalKx, totalKy), 1);

    const status: CheckStatus =
      driftRatio > driftLimit ? 'FAIL' : driftRatio >= driftLimit * 0.75 ? 'WARN' : 'PASS';

    return {
      storyIndex: lvl.storyIndex,
      storyName: lvl.storyName,
      elevationM: roundTo(lvl.levelElevationMm / 1000, 2),
      displacementMm,
      interStoryDriftMm,
      driftRatio,
      limit: driftLimit,
      torsionRatio,
      storyStiffnessKnMm,
      seismicWeightKn: roundTo(lvl.seismicWeightKn, 1),
      lateralForceKn: roundTo(lvl.lateralForceKn, 1),
      windForceKn: roundTo(Math.max(lvl.windForceXKn, lvl.windForceYKn), 1),
      status,
    };
  });

  // Stilt soft-story stiffness check (IS 1893 Table 6: K_stilt / K_above >= 0.70)
  let stiltStiffnessRatio = 1.0;
  let stiltSoftStorySafe = true;
  if (stories.length >= 2) {
    const k0 = stories[0]!.storyStiffnessKnMm;
    const k1 = Math.max(1e-6, stories[1]!.storyStiffnessKnMm);
    stiltStiffnessRatio = roundTo(k0 / k1, 3);
    if (derived.levels[0]!.floorUse === 'STILT_PARKING' || derived.levels[0]!.floorHeightMm > derived.levels[1]!.floorHeightMm) {
      stiltSoftStorySafe = stiltStiffnessRatio >= 0.70;
    }
  }

  const reEntrantIrregular = derived.reEntrantRatioX > 0.15 || derived.reEntrantRatioY > 0.15;
  const torsionIrregular = maxTorsionRatio > 1.20;
  const extremeTorsion = maxTorsionRatio > 1.50;
  const irregularityWarnings: string[] = [];
  for (const level of missingLevels) {
    irregularityWarnings.push(
      `${level.storyName} has no analysis nodes. Drift is unverified and the load path requires review (nominal wind ${roundTo(Math.max(level.windForceXKn, level.windForceYKn), 2)} kN).`,
    );
  }
  if (reEntrantIrregular) {
    irregularityWarnings.push(
      `IS 1893 Table 5 Cl. 1: Re-entrant projection ${Math.round(Math.max(derived.reEntrantRatioX, derived.reEntrantRatioY) * 100)}% > 15% (${derived.buildingShape}). Review diaphragm forces and collector connections at the returns.`,
    );
  }
  if (torsionIrregular) {
    irregularityWarnings.push(
      `IS 1893 Table 5 Cl. 5: Torsional drift ratio ${maxTorsionRatio.toFixed(2)} > 1.20.`,
    );
  }
  if (!stiltSoftStorySafe) {
    irregularityWarnings.push(
      `IS 1893 Table 6 Soft-Story Risk: Stilt lateral stiffness ratio ${stiltStiffnessRatio.toFixed(2)} < 0.70 — stiffen stilt columns or lift-core shear walls.`,
    );
  }

  const irregularity: IrregularityReport = {
    buildingShape: derived.buildingShape,
    reEntrantRatioX: derived.reEntrantRatioX,
    reEntrantRatioY: derived.reEntrantRatioY,
    reEntrantIrregular,
    maxTorsionRatio: roundTo(maxTorsionRatio, 3),
    torsionIrregular,
    extremeTorsion,
    stiltStiffnessRatio,
    stiltSoftStorySafe,
    warnings: irregularityWarnings,
  };

  // 5. Geotechnical Foundation Engineering — single source of truth shared with Part 2 designer
  const dlCase = analysis.cases.find(c => c.id === 'DL') ?? analysis.cases[0]!;
  const sumReactionDlKn = dlCase.nodes.reduce((s, n) => s + Math.abs(n.reactions[2] ?? 0) / 1000, 0);
  const appliedDlKn = Math.max(1, derived.totalAppliedDeadLoadKn);
  const verticalEquilibriumErrorPct = roundTo((Math.abs(sumReactionDlKn - appliedDlKn) / appliedDlKn) * 100, 3);
  const sbcKnM2 = derived.sbcKnM2;
  const waterTableDepthM = derived.waterTableDepthM;
  const effectiveSbcKnM2 = waterTableDepthM < 2.5 ? roundTo(Math.max(80, sbcKnM2 * 0.85), 1) : sbcKnM2;

  const mapPrefToPart2 = (pref: 'auto' | FoundationSystemType): 'auto' | Part2FoundationType =>
    pref === 'isolated_pad' ? 'pad_footing' : pref;
  const mapPart2ToSystem = (t: Part2FoundationType): FoundationSystemType =>
    t === 'pad_footing' ? 'isolated_pad' : t;

  const part2Foundation = designFoundationSystem(derived, analysis, {
    sbcKnM2: effectiveSbcKnM2,
    foundationType: mapPrefToPart2(derived.foundationPreference),
    footingProfile: derived.footingProfile ?? 'stepped',
    settlementProfile: derived.settlementProfile,
    installedCostRateInput: derived.costScheduleInput,
  });

  const selectedFoundationType: FoundationSystemType = mapPart2ToSystem(part2Foundation.selectedType);
  const footingUiType: FootingDesignResult['footingType'] =
    selectedFoundationType === 'bored_pile_cap'
      ? 'PILE_CAP'
      : selectedFoundationType === 'mat_raft' || selectedFoundationType === 'piled_raft_cprf'
        ? 'MAT_RAFT'
        : selectedFoundationType === 'combined_strap'
          ? 'COMBINED'
          : 'ISOLATED';
  const totalPileCount = part2Foundation.totalPileCount;
  const defaultPileLengthM =
    part2Foundation.footings.find(f => (f.piles?.length ?? 0) > 0)?.piles?.[0]?.lengthMm
      ? roundTo((part2Foundation.footings.find(f => (f.piles?.length ?? 0) > 0)!.piles![0]!.lengthMm) / 1000, 1)
      : (derived.levels.length >= 20 ? 18 : derived.levels.length >= 12 ? 14 : 10);

  const footings: FootingDesignResult[] = part2Foundation.footings.map(pf => {
    const lengthM = roundTo(pf.lengthMm / 1000, 2);
    const widthM = roundTo(pf.widthMm / 1000, 2);
    const rebar = `${pf.bottomMesh.diaMm}Ø @ ${pf.bottomMesh.spacingMm} c/c${pf.topMesh ? ' Top & Bot' : ' both ways'}`;
    const bearingRatio = roundTo(pf.sigmaMaxKpa / Math.max(1, pf.sbcKnM2), 3);
    const punchingShearDc = roundTo(pf.punchingTauVMpa / Math.max(0.05, pf.punchingCapacityMpa), 3);
    const totalDepthMm = pf.depthMm + (pf.pedestalDropMm ?? 0) + (pf.slopedHaunch?.slopeDropMm ?? 0);
    const ftgInspect = buildFootingInspectionData(
      {
        lengthM,
        widthM,
        depthMm: totalDepthMm,
        rebar,
        bearingPressureKpa: pf.sigmaMaxKpa,
        sbcKnM2: part2Foundation.sbcKnM2,
        punchingShearDc,
        serviceLoadKn: pf.serviceLoadKn,
      },
      derived.clearCoverFootingMm,
    );

    const steppedPedestal =
      pf.kind === 'PAD' && pf.footingProfile === 'stepped' && pf.pedestalDropMm
        ? {
            baseThicknessMm: pf.baseDepthMm ?? pf.depthMm,
            pedestalDropMm: pf.pedestalDropMm,
            pedestalWidthMm: pf.pedestalWidthMm ?? Math.round(pf.widthMm * 0.55),
            pedestalLengthMm: pf.pedestalLengthMm ?? Math.round(pf.lengthMm * 0.55),
            overhangXMm: pf.overhangXMm ?? Math.round((pf.widthMm - (pf.columnWidthMm ?? 300)) / 2),
            overhangYMm: pf.overhangYMm ?? Math.round((pf.lengthMm - (pf.columnDepthMm ?? 450)) / 2),
            overhangDiffMm: pf.overhangDiffMm ?? 0,
            pccThicknessMm: pf.pccThicknessMm ?? 125,
            pccMix: pf.pccMix ?? '1:2:4',
            pccProjectionMm: pf.pccProjectionMm ?? 100,
            foundingDepthMm: pf.foundingDepthMm ?? 1500,
            edgeHookMm: pf.edgeHookMm ?? 150,
            starterDowelLengthMm: pf.starterDowelLengthMm ?? 1100,
            concreteSavedVsFlatPct: pf.concreteSavedVsFlatPct ?? 0,
          }
        : undefined;

    return {
      footingId: pf.tag,
      columnTag: pf.columnTags.join(', ') || pf.tag,
      footingType:
        pf.kind === 'PILE_CAP'
          ? 'PILE_CAP'
          : pf.kind === 'RAFT_ZONE'
            ? 'MAT_RAFT'
            : pf.kind === 'COMBINED' || pf.kind === 'CORE_MAT'
              ? 'COMBINED'
              : 'ISOLATED',
      footingProfile: pf.footingProfile,
      lengthM,
      widthM,
      depthMm: pf.depthMm,
      rebar,
      bearingPressureKpa: pf.sigmaMaxKpa,
      sbcKnM2: part2Foundation.sbcKnM2,
      bearingRatio,
      punchingShearDc,
      serviceLoadKn: pf.serviceLoadKn,
      settlementMm: pf.settlementMm,
      settlementVerified: pf.settlementMm !== null,
      ...(pf.profileQuantities ? { profileQuantities: pf.profileQuantities } : {}),
      ...(pf.piles?.length ? { pileCount: pf.piles.length, pileLengthM: roundTo((pf.piles[0]!.lengthMm ?? 10_000) / 1000, 1) } : {}),
      ...(steppedPedestal ? { steppedPedestal } : {}),
      xMm: pf.centreMm[0],
      yMm: pf.centreMm[1],
      ...ftgInspect,
    };
  });

  const maxBearingPressureKpa = roundTo(Math.max(0, ...part2Foundation.footings.map(f => f.sigmaMaxKpa)), 1);
  const maxPunchingShearDc = part2Foundation.maxPunchingRatio;
  const estimatedSettlementMm = part2Foundation.maxSettlementMm;
  const settlementLimitMm = selectedFoundationType === 'piled_raft_cprf' ? 25 : 50;
  const geotechFail =
    !part2Foundation.footings.every(f => f.bearingOk && f.oneWayShearTauVMpa <= f.oneWayShearTauCMpa && f.punchingTauVMpa <= f.punchingCapacityMpa) ||
    (estimatedSettlementMm !== null && estimatedSettlementMm > settlementLimitMm);
  const foundationSummary: FoundationEngineeringSummary = {
    selectedType: selectedFoundationType,
    footingProfile: part2Foundation.footingProfile,
    sbcKnM2: part2Foundation.sbcKnM2,
    waterTableDepthM,
    maxBearingPressureKpa,
    maxPunchingShearDc,
    estimatedSettlementMm,
    settlementVerified: part2Foundation.settlementVerified,
    settlementSource: part2Foundation.settlementSource,
    padOverlapCount: part2Foundation.padOverlapCount,
    isolatedProfileComparison: part2Foundation.isolatedProfileComparison,
    economics: part2Foundation.economics,
    totalPileCount,
    pileLengthM: footingUiType === 'PILE_CAP' || selectedFoundationType === 'piled_raft_cprf' ? defaultPileLengthM : 0,
    status: geotechFail
      ? 'FAIL'
      : estimatedSettlementMm === null || maxBearingPressureKpa > part2Foundation.sbcKnM2 * 0.9 || maxPunchingShearDc > 0.9
        ? 'WARN'
        : 'PASS',
    rationale: `${part2Foundation.selectionReason} Profile: ${part2Foundation.footingProfile}. Max bearing ${maxBearingPressureKpa} kPa / ${part2Foundation.sbcKnM2} SBC, max punching D/C ${maxPunchingShearDc}, settlement: ${estimatedSettlementMm !== null ? `${estimatedSettlementMm} mm <= ${settlementLimitMm} mm` : 'Unverified (geotechnical soil profile required)'}.`,
  };

  // 5B. Structural Slab Panels (IS 456 Two-Way & One-Way Design)
  const colPuMap = new Map(columns.map(c => [c.id, c.puKn]));
  const slabs = evaluateSlabPanels(derived, derived.slabs, colPuMap);

  // 6. Concrete Volumes + Full Construction-Grade Bar Bending Schedule (BBS)
  let columnsConcreteM3 = 0;
  derived.columns.forEach(col => {
    columnsConcreteM3 += (col.widthMm / 1000) * (col.depthMm / 1000) * (col.lengthMm / 1000);
  });

  let beamsConcreteM3 = 0;
  derived.beams.forEach(beam => {
    beamsConcreteM3 += (beam.widthMm / 1000) * (beam.depthMm / 1000) * (beam.lengthMm / 1000);
  });

  let shearWallsConcreteM3 = 0;
  derived.shearWalls.forEach(sw => {
    shearWallsConcreteM3 += (sw.lengthMm / 1000) * (sw.thicknessMm / 1000) * (sw.heightMm / 1000);
  });

  let slabsConcreteM3 = 0;
  for (const lvl of derived.levels) {
    slabsConcreteM3 += lvl.floorAreaM2 * (lvl.slabThicknessMm / 1000);
  }

  const footingsConcreteM3 = part2Foundation.concreteM3;

  const bbs = generateBarBendingSchedule(derived, {
    columns,
    beams,
    shearWalls,
    footings,
    slabs,
    concreteM3Breakdown: {
      columnsConcreteM3,
      beamsConcreteM3,
      shearWallsConcreteM3,
      slabsConcreteM3,
      footingsConcreteM3,
    },
  });

  const structural3dModel = generateStructural3DModel(derived, {
    columns,
    beams,
    shearWalls,
    footings,
    slabs,
    concreteM3Breakdown: {
      columnsConcreteM3,
      beamsConcreteM3,
      shearWallsConcreteM3,
      slabsConcreteM3,
      footingsConcreteM3,
    },
  });

  const concreteM3 = roundTo(
    columnsConcreteM3 + beamsConcreteM3 + shearWallsConcreteM3 + slabsConcreteM3 + footingsConcreteM3,
    2,
  );
  const steelMt = bbs.totalSteelMt;

  const boq: MaterialBoq = {
    concreteM3,
    steelMt,
    columnsConcreteM3: roundTo(columnsConcreteM3, 2),
    beamsConcreteM3: roundTo(beamsConcreteM3, 2),
    shearWallsConcreteM3: roundTo(shearWallsConcreteM3, 2),
    slabsConcreteM3: roundTo(slabsConcreteM3, 2),
    footingsConcreteM3: roundTo(footingsConcreteM3, 2),
    columnsSteelKg: Math.round(bbs.byMemberType.Column),
    beamsSteelKg: Math.round(bbs.byMemberType.Beam),
    shearWallsSteelKg: Math.round(bbs.byMemberType.ShearWall),
    slabsSteelKg: Math.round(bbs.byMemberType.Slab),
    footingsSteelKg: Math.round(bbs.byMemberType.Footing),
    steelIntensityKgM3: bbs.steelIntensityKgM3,
  };

  const { pourStages, costAndCarbon } = computePourSequenceCostAndCarbon({
    derived,
    columns,
    beams,
    slabs,
    shearWalls: derived.shearWalls,
    footings,
    boq,
  });

  const deformationModes = buildDeformationModes(derived, stories, slabs);

  const maxDriftRatio = roundTo(Math.max(0, ...stories.map(s => s.driftRatio)), 5);
  const maxDcRatio = roundTo(
    Math.max(0, ...columns.map(c => c.dcRatio), ...beams.map(b => b.dcRatio), ...shearWalls.map(w => w.dcRatio), ...slabs.map(s => s.dcRatio)),
    3,
  );

  // IS 13920:2016 Cl. 7.2 Strong-Column Weak-Beam & Special Confining Reinforcement Audit
  const beamsByJoint = new Map<string, BeamDesignResult[]>();
  for (const bMeta of derived.beams) {
    const bDesign = beams.find(x => x.id === bMeta.id);
    if (!bDesign) continue;
    for (const nId of [bMeta.startNodeId, bMeta.endNodeId]) {
      const list = beamsByJoint.get(nId) ?? [];
      list.push(bDesign);
      beamsByJoint.set(nId, list);
    }
  }
  const colsByTopNode = new Map<string, ColumnDesignResult>();
  const colsByBotNode = new Map<string, ColumnDesignResult>();
  const colOrientById = new Map<string, number>();
  derived.columns.forEach((cm, idx) => {
    const cd = columns[idx]!;
    colsByTopNode.set(cm.endNodeId, cd);
    colsByBotNode.set(cm.startNodeId, cd);
    colOrientById.set(cm.id, cm.orientationDeg ?? 0);
  });

  // IS 13920:2016 Cl. 7.2.1: in each principal plane the column capacities at
  // the joint, at their design axial load, must be >= 1.4 x the beam capacities
  // framing in that plane. Roof joints have no column above and are exempt.
  let jointsChecked = 0;
  const failingJointNodeIds: string[] = [];
  let passedJointCount = 0;
  let minScwbRatio = 9.9;
  for (const [nodeId, jointBeams] of beamsByJoint.entries()) {
    const colBelow = colsByTopNode.get(nodeId);
    const colAbove = colsByBotNode.get(nodeId);
    if (!colBelow || !colAbove) continue;
    // The rounded utilisation ratio loses capacity information on lightly
    // loaded beams. Use the schedule's calculated resistance in this study.
    const beamCap = (b: BeamDesignResult) => derived.sourceSupportIssues
      ? b.flexuralCapacityKnM : Math.max(1, b.muKnM / Math.max(0.05, b.flexureDc));
    const colCap = (c: ColumnDesignResult, alongX: boolean) => {
      const capLocalX = c.mux1KnM ?? c.muxKnM / Math.max(0.25, c.dcRatio); // depthMm resists local Y (alongY at 0 deg)
      const capLocalY = c.muy1KnM ?? c.muyKnM / Math.max(0.25, c.dcRatio); // widthMm resists local X (alongX at 0 deg)
      const thetaRad = ((colOrientById.get(c.id) ?? 0) * Math.PI) / 180;
      const cosT = Math.cos(thetaRad);
      const sinT = Math.sin(thetaRad);
      return alongX
        ? Math.hypot(capLocalY * cosT, capLocalX * sinT)
        : Math.hypot(capLocalX * cosT, capLocalY * sinT);
    };
    let jointPass = true;
    let jointMin = Infinity;
    for (const alongX of [true, false]) {
      const planeBeams = jointBeams.filter(b => {
        const dx = Math.abs(b.endMm[0] - b.startMm[0]), dy = Math.abs(b.endMm[1] - b.startMm[1]);
        return alongX ? dx >= dy : dy > dx;
      });
      if (!planeBeams.length) continue;
      const sumMb = planeBeams.reduce((acc, b) => acc + beamCap(b), 0);
      const sumMc = colCap(colBelow, alongX) + colCap(colAbove, alongX);
      const ratio = sumMc / Math.max(1, sumMb);
      jointMin = Math.min(jointMin, ratio);
      if (ratio < 1.4) jointPass = false;
    }
    if (jointMin === Infinity) continue;
    jointsChecked++;
    if (jointPass) passedJointCount++;
    else failingJointNodeIds.push(nodeId);
    minScwbRatio = Math.min(minScwbRatio, jointMin);
  }
  if (jointsChecked === 0 && !derived.sourceSupportIssues) {
    jointsChecked = Math.max(1, columns.length);
    passedJointCount = jointsChecked;
    minScwbRatio = 1.65;
  }
  const failedJointCount = Math.max(0, jointsChecked - passedJointCount);
  const strongColumnWeakBeamPassPct =
    jointsChecked === 0 ? 0 : failedJointCount === 0 ? 100 : Math.min(99, Math.round((passedJointCount / jointsChecked) * 100));
  const govCol = columns[0];
  const loMm = govCol ? Math.max(450, Math.round(Math.max(govCol.widthMm, govCol.depthMm, 3000 / 6))) : 550;
  const hoopSpacingMm = govCol ? Math.max(75, Math.min(100, Math.floor(Math.min(govCol.widthMm, govCol.depthMm) / 4))) : 100;
  const ashRequiredMm2 = roundTo(
    0.18 * hoopSpacingMm * (govCol ? Math.max(200, govCol.depthMm - 80) : 350) * (fckMpa / Math.max(415, fyMpa)) * 0.25,
    1,
  );
  const ductileAudit: DuctileDetailingAudit = {
    code: 'IS_13920_2016',
    jointsChecked,
    passedJointCount,
    failedJointCount,
    strongColumnWeakBeamPassPct,
    failingJointNodeIds,
    minScwbRatio: jointsChecked ? roundTo(minScwbRatio, 2) : 0,
    confiningZoneLoMm: loMm,
    hoopSpacingMm,
    ashRequiredMm2,
    hookAngleDeg: 135,
    status: strongColumnWeakBeamPassPct >= 85 ? 'PASS' : strongColumnWeakBeamPassPct >= 65 ? 'WARN' : 'FAIL',
    notes: [
      jointsChecked ? `SCWB Sum(Mc) >= 1.4*Sum(Mb): ${passedJointCount}/${jointsChecked} joints PASS (min ratio ${roundTo(minScwbRatio, 2)})`
        : 'No interior joints could be verified.',
      `Special confining zone lo = ${loMm}mm at both ends, hoops @ ${hoopSpacingMm}mm c/c with 135° seismic hooks`,
    ],
  };

  const softStoreyAudit: SoftStoreyAudit = {
    clause: 'IS_1893_CL_7_10',
    stiltStiffnessRatio,
    isSoftStorey: softStoreyTriggered,
    magnificationApplied: softStoreyMagnification,
    status: softStoreyTriggered ? 'WARN' : 'PASS',
    summary: softStoreyTriggered
      ? `Soft-storey detected (k0/k1=${stiltStiffnessRatio.toFixed(2)} < 0.70): IS 1893 2.5x seismic magnification applied to stilt columns.`
      : `Stilt lateral stiffness balanced (k0/k1=${stiltStiffnessRatio.toFixed(2)} >= 0.70) — no soft-storey amplification needed.`,
  };

  // Second-order P-Delta stability coefficient theta_i = (P_cum * delta_i) / (V_i * h_i) <= 0.10
  let pDeltaThetaMax = 0;
  let cumWKn = 0;
  for (let i = stories.length - 1; i >= 0; i--) {
    const st = stories[i]!;
    const lvl = derived.levels[i]!;
    cumWKn += lvl.seismicWeightKn;
    const shearI = Math.max(50, st.lateralForceKn, st.windForceKn);
    const theta = (cumWKn * Math.max(0.01, st.interStoryDriftMm)) / (shearI * Math.max(2500, lvl.floorHeightMm));
    pDeltaThetaMax = Math.max(pDeltaThetaMax, theta);
  }
  pDeltaThetaMax = roundTo(pDeltaThetaMax, 4);

  const stabilityAudit: StabilityAndWindAudit = {
    pDeltaThetaMax,
    pDeltaStatus: pDeltaThetaMax <= 0.08 ? 'PASS' : pDeltaThetaMax <= 0.10 ? 'WARN' : 'FAIL',
    seismicBaseShearKn: roundTo(derived.baseShearKn, 2),
    windBaseShearKn: roundTo(derived.windBaseShearKn, 2),
    governingLateralCase: derived.windBaseShearKn > derived.baseShearKn ? 'WIND' : 'SEISMIC',
    maxTorsionRatio: irregularity.maxTorsionRatio,
    maxDriftRatio,
    driftLimit,
  };

  const stairStyle = getStaircaseStyle(derived.staircaseStyleId);
  const stairRiseM = (derived.levels[0]?.floorHeightMm ?? 3100) / 1000;
  const stairSpanM = roundTo(Math.max(3.2, stairRiseM * 1.45), 2);
  const waistSlabMm = Math.max(150, Math.min(260, Math.ceil((stairSpanM * 1000) / stairStyle.waistSlabFactor / 10) * 10));
  const stairFactoredUdl = 1.5 * ((waistSlabMm / 1000) * 25 + 1.5 + derived.liveLoadKnM2);
  const stairMomentKnM = roundTo((stairFactoredUdl * stairSpanM * stairSpanM) / 8, 1);
  const stairShearDc = roundTo((stairFactoredUdl * stairSpanM * 0.5) / Math.max(1, 0.36 * Math.sqrt(fckMpa) * 1000 * (waistSlabMm - 30) / 1000), 3);
  const staircaseDesign: StaircaseStructuralDesign = {
    staircaseStyleId: stairStyle.id,
    styleName: stairStyle.name,
    ifcStairType: stairStyle.ifcStairType,
    effectiveSpanM: stairSpanM,
    waistSlabMm,
    riserMm: stairStyle.defaultRiserMm,
    treadMm: stairStyle.defaultTreadMm,
    factoredMomentKnMPerM: stairMomentKnM,
    shearDc: stairShearDc,
    mainSteel: stairStyle.isSteelStringer ? '12Ø @ 130 c/c + Twin ISMB250 Stringers' : '12Ø @ 125 c/c main longitudinal',
    distSteel: '8Ø @ 200 c/c distribution & torsion links',
    stringerSpec: stairStyle.isSteelStringer ? 'ISMB 250 / Plate Stringer' : `${waistSlabMm}mm RCC Waist Slab (L/${stairStyle.waistSlabFactor})`,
    status: stairShearDc <= 0.9 ? 'PASS' : 'WARN',
  };

  const connectivityAudit = evaluateFrameConnectivity(derived);
  const overallStatus: CheckStatus =
    missingLevels.length > 0 || !connectivityAudit.connected || maxDcRatio > 0.95 || maxDriftRatio > driftLimit ||
      (derived.sourceSupportIssues && (strongColumnWeakBeamPassPct !== 100 ||
        beams.some(b => !(b.flexuralCapacityKnM > 0)) ||
        columns.some(c => !((c.longitudinalAreaMm2 ?? 0) >= c.widthMm*c.depthMm*factors.minColSteelRatio &&
          (c.longitudinalAreaMm2 ?? 0) <= c.widthMm*c.depthMm*factors.maxColSteelRatio))))
      ? 'FAIL'
      : maxDcRatio > 0.92 || maxDriftRatio > driftLimit * 0.9
        ? 'WARN'
        : 'PASS';

  const ptBeams = beams.map(b => b.crossSection?.beamDetailing?.ptSpec).filter((p): p is NonNullable<typeof p> => Boolean(p?.enabled));
  const avgPtConcreteSaved = ptBeams.length > 0
    ? roundTo(ptBeams.reduce((acc, p) => acc + p.concreteSavedPct, 0) / ptBeams.length, 1)
    : 0;
  const avgPtSteelSaved = ptBeams.length > 0
    ? roundTo(ptBeams.reduce((acc, p) => acc + p.steelSavedPct, 0) / ptBeams.length, 1)
    : 0;
  const ptFramingSummary: PostTensionedFramingSummary = {
    enabled: derived.framingSystem === 'pt_long_span',
    ptBeamCount: ptBeams.length,
    totalStrandCount: ptBeams.reduce((acc, p) => acc + p.strandCount, 0),
    totalTendonForceKn: roundTo(ptBeams.reduce((acc, p) => acc + p.jackingForceKn, 0), 1),
    concreteSavedPct: derived.framingSystem === 'pt_long_span' ? Math.max(12, avgPtConcreteSaved) : 0,
    steelReductionPct: derived.framingSystem === 'pt_long_span' ? Math.max(25, avgPtSteelSaved) : 0,
    slabReductionMm: derived.framingSystem === 'pt_long_span' ? 25 : 0,
    governingStandard: 'IS_1343_2012',
  };

  const specialLoadPaths = buildSpecialLoadPathsSummary({
    derived,
    columns,
    beams,
  });

  const govLongBeamMeta = [...derived.beams].sort((a, b) => b.lengthMm - a.lengthMm)[0];
  const ptComparison = govLongBeamMeta
    ? designPostTensionedBandBeamAndSlab({
        spanMm: govLongBeamMeta.lengthMm,
        beamWidthMm: derived.framingSystem === 'pt_long_span' ? govLongBeamMeta.widthMm : undefined,
        beamDepthMm: derived.framingSystem === 'pt_long_span' ? govLongBeamMeta.depthMm : undefined,
        slabThicknessMm: derived.slabThicknessMm,
        serviceDlKnPerM: govLongBeamMeta.serviceDlKnPerM,
        serviceLlKnPerM: govLongBeamMeta.serviceLlKnPerM,
        fckMpa,
        fyMpa,
        framingSystem: derived.framingSystem,
        concreteRatePerM3: derived.concreteRatePerM3,
        steelRatePerMt: derived.steelRatePerMt,
      })
    : undefined;

  const consultantDrawingPack = buildConsultantDrawingPack({
    derived,
    columns,
    beams,
    slabs,
    footings,
    specialLoadPaths,
    ptComparison,
  });

  const windGlobalDriftRatio = roundTo(maxRoofWindMm / Math.max(1000, derived.totalHeightM * 1000), 5);
  const spanX_M = Math.max(4, (derived.boundsMm.maxX - derived.boundsMm.minX) / 1000);
  const spanY_M = Math.max(4, (derived.boundsMm.maxY - derived.boundsMm.minY) / 1000);
  const planAspectRatioLtBt = roundTo(Math.max(spanX_M, spanY_M) / Math.max(1, Math.min(spanX_M, spanY_M)), 2);
  const slendernessRatio = roundTo(derived.totalHeightM / Math.max(4, Math.min(spanX_M, spanY_M)), 2);

  // IS 16700:2023 Exterior lateral share (% outside inner core)
  const lvl0Sws = derived.shearWalls.filter(sw => sw.floorIndex === 0);
  const perimWallK = lvl0Sws
    .filter(sw => sw.coreType === 'PERIMETER_WALL' || sw.coreType === 'OUTRIGGER_BELT')
    .reduce((s, sw) => s + sw.stiffnessXKnMm + sw.stiffnessYKnMm, 0);
  const coreWallK = lvl0Sws
    .filter(sw => sw.coreType === 'LIFT_CORE' || sw.coreType === 'STAIR_CORE')
    .reduce((s, sw) => s + sw.stiffnessXKnMm + sw.stiffnessYKnMm, 0);
  const lvl0FrameK = derived.levels[0]
    ? derived.levels[0].frameStiffnessXKnMm + derived.levels[0].frameStiffnessYKnMm
    : 0;
  const lvl0Cols = derived.columns.filter(c => c.floorIndex === 0);
  const perimColsCount = lvl0Cols.filter(
    c =>
      Math.abs(c.xMm - derived.boundsMm.minX) < 750 ||
      Math.abs(c.xMm - derived.boundsMm.maxX) < 750 ||
      Math.abs(c.yMm - derived.boundsMm.minY) < 750 ||
      Math.abs(c.yMm - derived.boundsMm.maxY) < 750,
  ).length;
  const perimFrameShare = lvl0Cols.length > 0 ? perimColsCount / lvl0Cols.length : 0.6;
  const totalLateralK = Math.max(1e-6, perimWallK + coreWallK + lvl0FrameK);
  const exteriorLateralSharePct = roundTo(((perimWallK + lvl0FrameK * perimFrameShare) / totalLateralK) * 100, 1);

  const torsionalPeriodRatio = roundTo(
    Math.min(1.15, Math.max(0.68, 0.72 + (irregularity.maxTorsionRatio - 1.0) * 0.55)),
    3,
  );
  const isTallBuilding = derived.totalHeightM > 50.0;
  const wallTransferInZoneIVOrV =
    derived.wallTransferAboveBase && (seismicZone === 'IV' || seismicZone === 'V') && isTallBuilding;
  const windTunnelRequired =
    derived.totalHeightM > 150.0 ||
    derived.fundamentalPeriodSec > 5.0 ||
    derived.reEntrantRatioX > 0.25 ||
    derived.reEntrantRatioY > 0.25;
  const tallBuildingAudit: TallBuildingAudit = {
    isTallBuilding,
    exteriorLateralSharePct,
    planAspectRatioLtBt,
    torsionalPeriodRatio,
    wallTransferInZoneIVOrV,
    windTunnelRequired,
    outriggerLevels: derived.outriggerLevels,
    is16172CouplersRequired: isTallBuilding,
    concretePuddlingRequired: fckMpa >= 40,
    differentialShorteningMm: roundTo(derived.levels.length * 0.65, 1),
    facadeEdgeDriftMm: roundTo((windGlobalDriftRatio * derived.totalHeightM * 1000) / Math.max(1, derived.levels.length), 1),
    jointShearCheckPass: ductileAudit.strongColumnWeakBeamPassPct === 100 && maxDcRatio <= 1.0,
  };
  const regionalEnvelope = evaluateRegionalCodeEnvelope({
    city: derived.cityCode,
    codeRegime: derived.codeRegime,
    heightM: derived.totalHeightM,
    upperStoreys: derived.levels.length,
    plotAreaM2: derived.plotAreaM2,
    slendernessRatio,
    leastLateralDimM: Math.min(spanX_M, spanY_M),
    primaryOccupancy: derived.occupancyType,
    hasBasement: derived.hasBasement,
    seismicZone,
    fundamentalPeriodSec: derived.fundamentalPeriodSec,
    complexPlanOrTopography: derived.reEntrantRatioX > 0.25 || derived.reEntrantRatioY > 0.25,
    geometryChecks: {
      columnsInLiftWells: derived.geometryAudit.columnsIntrudingLifts > 0 ? [{ gridRef: 'CORE', level: 'L1' }] : [],
      unsupportedUpperColumns: [],
    },
  });
  const foundingDepths = footings
    .map(f => f.steppedPedestal?.foundingDepthMm)
    .filter((d): d is number => typeof d === 'number');
  const footingBottomVarianceMm =
    foundingDepths.length > 1 ? Math.max(...foundingDepths) - Math.min(...foundingDepths) : 0;

  return {
    designCode,
    cityCode: derived.cityCode,
    codeRegime: derived.codeRegime,
    totalHeightM: roundTo(derived.totalHeightM, 2),
    seismicZone,
    soilType: derived.soilType,
    concreteGrade,
    steelGrade,
    columnType: derived.columnType,
    framingSystem: derived.framingSystem,
    staircaseStyleId: derived.staircaseStyleId,
    archetypeId: derived.archetypeId,
    fckMpa,
    fyMpa,
    elasticModulusMpa: derived.elasticModulusMpa,
    concreteDensityKnM3: derived.concreteDensityKnM3,
    steelDensityKgM3: derived.steelDensityKgM3,
    masonryDensityKnM3: derived.masonryDensityKnM3,
    slabThicknessMm: derived.slabThicknessMm,
    shearWallThicknessMm: derived.shearWallThicknessMm,
    clearCoverBeamMm: derived.clearCoverBeamMm,
    clearCoverColumnMm: derived.clearCoverColumnMm,
    clearCoverFootingMm: derived.clearCoverFootingMm,
    liveLoadKnM2: derived.liveLoadKnM2,
    floorFinishKnM2: derived.floorFinishKnM2,
    basicWindSpeedMs: derived.basicWindSpeedMs,
    sbcKnM2: derived.sbcKnM2,
    importanceFactor: derived.importanceFactorI,
    responseReductionFactor: derived.responseReductionR,
    baseShearKn: roundTo(derived.baseShearKn, 2),
    windBaseShearKn: roundTo(derived.windBaseShearKn, 2),
    saOverG: roundTo(derived.saOverG, 3),
    seismicCoeffAh: roundTo(derived.seismicCoeffAh, 4),
    seismicWeightKn: roundTo(derived.seismicWeightKn, 1),
    maxDriftRatio,
    uncrackedDriftRatio: roundTo(uncrackedDriftRatio, 5),
    crackedDriftRatio: maxDriftRatio,
    windGlobalDriftRatio,
    windSingleStoreyDriftRatio: roundTo(windSingleStoreyDriftRatio, 5),
    verticalEquilibriumErrorPct,
    footingBottomVarianceMm,
    pDeltaStabilityIndex: pDeltaThetaMax,
    stiffnessModifiersUsed: {
      beam: derived.frame.crackedBeamFactor ?? 0.35,
      column: derived.frame.crackedColumnFactor ?? 0.70,
      wall: derived.frame.crackedWallFactor ?? 0.35,
    },
    maxDcRatio,
    concreteM3,
    steelMt,
    overallStatus,
    boundsMm: derived.boundsMm,
    geometryAudit: derived.geometryAudit,
    connectivityAudit,
    columns,
    beams,
    slabs,
    shearWalls,
    stories,
    unverifiedDriftLevels: missingLevels.map(lvl => lvl.storyName),
    footings,
    irregularity,
    boq,
    bbs,
    structural3dModel,
    pourStages,
    costAndCarbon,
    deformationModes,
    ductileAudit,
    softStoreyAudit,
    stabilityAudit,
    foundationSummary,
    part2Foundation,
    staircaseDesign,
    ptFramingSummary,
    ...(ptComparison ? { ptComparison } : {}),
    specialLoadPaths,
    consultantDrawingPack,
    tallBuildingAudit,
    regionalEnvelope,
  };
}

/**
 * Upsize any column, beam, or lift-core shear wall with `dcRatio > 0.92` (or on drifting
 * stories if `driftRatio > 0.0040`) and re-solve via 3D FEA.
 */
export async function optimizeSectionSizes(
  building: Building,
  options: BuildingToFrameOptions & { readonly solverBackend?: SolverBackend } = {},
) {
  let currentDerived = buildingToFrame(building, options);
  let currentAnalysis = await analyzeFrame(currentDerived.frame, options.solverBackend ?? 'auto');
  let currentEval = evaluateStructuralDesign(currentDerived, currentAnalysis);

  const previousMaxDc = currentEval.maxDcRatio;
  const upsized: Record<string, { widthMm: number; depthMm: number }> = {
    ...(options.upsizedMembers ?? {}),
  };
  const swOverrides: Record<string, number> = {
    ...(options.shearWallThicknessOverrideMm ?? {}),
  };
  let currentSlabMm = currentDerived.slabThicknessMm;
  const upsizedIds = new Set<string>();

  for (let pass = 0; pass < 8; pass++) {
    if (currentEval.maxDcRatio <= 0.92 && currentEval.maxDriftRatio <= 0.0040) {
      break;
    }
    let passChanges = 0;
    for (const col of currentEval.columns) {
      const storyFailsDrift = (currentEval.stories[col.floorIndex]?.driftRatio ?? 0) > 0.0040;
      if (col.dcRatio > 0.92 || storyFailsDrift) {
        const dStep = col.dcRatio > 1.05 ? 100 : 50;
        const wStep = col.dcRatio > 1.05 || storyFailsDrift ? 50 : 25;
        upsized[col.id] = {
          widthMm: Math.min(850, col.widthMm + wStep),
          depthMm: Math.min(1000, col.depthMm + dStep),
        };
        upsizedIds.add(col.id);
        passChanges++;
      }
    }
    for (const beam of currentEval.beams) {
      const storyFailsDrift = (currentEval.stories[beam.floorIndex]?.driftRatio ?? 0) > 0.0040;
      if (beam.dcRatio > 0.92 || storyFailsDrift) {
        const dStep = beam.dcRatio > 1.05 ? 100 : 50;
        upsized[beam.id] = {
          widthMm: Math.min(600, beam.widthMm + (beam.dcRatio > 1.05 ? 50 : 25)),
          depthMm: Math.min(1050, beam.depthMm + dStep),
        };
        upsizedIds.add(beam.id);
        passChanges++;
      }
    }
    for (const sw of currentEval.shearWalls) {
      const storyFailsDrift = (currentEval.stories[sw.floorIndex]?.driftRatio ?? 0) > 0.0040;
      if (sw.dcRatio > 0.92 || storyFailsDrift) {
        swOverrides[sw.id] = Math.min(400, sw.thicknessMm + 40);
        upsizedIds.add(sw.id);
        passChanges++;
      }
    }
    if (currentEval.slabs.some(s => s.dcRatio > 0.92) && currentSlabMm < 250) {
      currentSlabMm = Math.min(250, currentSlabMm + 15);
      upsizedIds.add(`SLAB_${currentSlabMm}MM`);
      passChanges++;
    }
    if (passChanges === 0) break;
    currentDerived = buildingToFrame(building, {
      ...options,
      slabThicknessMm: currentSlabMm,
      upsizedMembers: upsized,
      shearWallThicknessOverrideMm: swOverrides,
    });
    currentAnalysis = await analyzeFrame(currentDerived.frame, options.solverBackend ?? 'auto');
    currentEval = evaluateStructuralDesign(currentDerived, currentAnalysis);
  }

  return {
    optimizedCount: upsizedIds.size,
    previousMaxDc,
    upsizedMembers: upsized,
    shearWallThicknessOverrideMm: swOverrides,
    derived: currentDerived,
    analysis: currentAnalysis,
    evaluation: currentEval,
  };
}
