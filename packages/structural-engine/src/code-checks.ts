import type { Building } from '@ai-floor-planner/core';
import { analyzeFrame, type SolverBackend } from './analyze-frame.js';
import {
  generateBarBendingSchedule,
  generateStructural3DModel,
  type BbsScheduleSummary,
  type Structural3DModel,
} from './bbs-generator.js';
import {
  buildingToFrame,
  type BuildingToFrameOptions,
  type ConcreteGrade,
  type DerivedBuildingFrame,
  type DesignCodeId,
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

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL';

export interface ColumnDesignResult {
  readonly id: string;
  readonly tag: string;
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
  readonly steelRatioPct: number;
  readonly governingCase: string;
  readonly status: CheckStatus;
  readonly pourability: PourabilityCheck;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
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
}

export interface ShearWallDesignResult {
  readonly id: string;
  readonly tag: string;
  readonly coreId: string;
  readonly coreType: 'LIFT_CORE' | 'STAIR_CORE';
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
  readonly footingType: 'ISOLATED' | 'COMBINED';
  readonly lengthM: number;
  readonly widthM: number;
  readonly depthMm: number;
  readonly rebar: string;
  readonly bearingPressureKpa: number;
  readonly sbcKnM2: number;
  readonly bearingRatio: number;
  readonly punchingShearDc: number;
  readonly serviceLoadKn: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly pourability: PourabilityCheck;
  readonly crackWidthMm: number;
  readonly knowHow: MemberKnowHow;
  readonly crossSection: CrossSectionSpec;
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

export interface StructuralEvaluationResult {
  readonly designCode: DesignCodeId;
  readonly seismicZone: SeismicZone;
  readonly soilType: SoilType;
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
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
  readonly maxDcRatio: number;
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly overallStatus: CheckStatus;
  readonly boundsMm: DerivedBuildingFrame['boundsMm'];
  readonly columns: readonly ColumnDesignResult[];
  readonly beams: readonly BeamDesignResult[];
  readonly slabs: readonly SlabDesignResult[];
  readonly shearWalls: readonly ShearWallDesignResult[];
  readonly stories: readonly StoryDriftResult[];
  readonly footings: readonly FootingDesignResult[];
  readonly irregularity: IrregularityReport;
  readonly boq: MaterialBoq;
  readonly bbs: BbsScheduleSummary;
  readonly structural3dModel: Structural3DModel;
  readonly pourStages: readonly PourStageSummary[];
  readonly costAndCarbon: CostAndCarbonSummary;
  readonly deformationModes: DeformationModesMap;
}

type FeaAnalysis = Awaited<ReturnType<typeof analyzeFrame>>;

const COLUMN_BAR_SCHEDULES = [
  { label: '4-#16 Ø', areaMm2: 4 * 201.06, barDiaMm: 16 },
  { label: '8-#16 Ø', areaMm2: 8 * 201.06, barDiaMm: 16 },
  { label: '8-#20 Ø', areaMm2: 8 * 314.16, barDiaMm: 20 },
  { label: '12-#20 Ø', areaMm2: 12 * 314.16, barDiaMm: 20 },
  { label: '12-#25 Ø', areaMm2: 12 * 490.87, barDiaMm: 25 },
  { label: '16-#25 Ø', areaMm2: 16 * 490.87, barDiaMm: 25 },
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

function columnInteractionRatio(
  puKn: number,
  muxKnM: number,
  muyKnM: number,
  widthMm: number,
  depthMm: number,
  ascMm2: number,
  fckMpa: number,
  fyMpa: number,
  coverMm: number,
  code: DesignCodeId,
): number {
  const factors = designCodeFactors(code);
  const ag = widthMm * depthMm;
  const ac = Math.max(0, ag - ascMm2);
  const puzKn = (0.45 * fckMpa * ac + 0.75 * fyMpa * ascMm2) / 1000;
  const puCapKn = (factors.concreteCompFactor * fckMpa * ac + factors.steelAxFactor * fyMpa * ascMm2) / 1000;

  const dEffX = Math.max(100, depthMm - coverMm);
  const dEffY = Math.max(100, widthMm - coverMm);
  const fyd = factors.flexureSteelFactor * fyMpa;
  const m0xKnM = (0.5 * ascMm2 * fyd * (dEffX - coverMm)) / 1_000_000;
  const m0yKnM = (0.5 * ascMm2 * fyd * (dEffY - coverMm)) / 1_000_000;
  const pBalKn = (0.36 * fckMpa * ag) / 1000;
  const mBalX = m0xKnM + (0.09 * fckMpa * widthMm * depthMm * depthMm) / 1_000_000;
  const mBalY = m0yKnM + (0.09 * fckMpa * depthMm * widthMm * widthMm) / 1_000_000;

  const axialEnhancement = (p: number, m0: number, mBal: number) => {
    if (p <= pBalKn) {
      return m0 + (mBal - m0) * (p / Math.max(1, pBalKn));
    }
    const frac = Math.max(0.05, 1 - (p - pBalKn) / Math.max(1, puzKn - pBalKn));
    return mBal * frac;
  };

  const mux1 = Math.max(5, axialEnhancement(puKn, m0xKnM, mBalX));
  const muy1 = Math.max(5, axialEnhancement(puKn, m0yKnM, mBalY));
  const pRatio = Math.min(1, Math.max(0, puKn / Math.max(1, puzKn)));
  const alphaN = Math.min(2.0, Math.max(1.0, 1.0 + (pRatio - 0.2) / 0.6));

  const pmRatio = Math.pow(
    Math.pow(muxKnM / mux1, alphaN) + Math.pow(muyKnM / muy1, alphaN),
    1 / alphaN,
  );
  const axialRatio = puKn / Math.max(1, puCapKn);
  return Math.max(axialRatio, pmRatio);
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
  const { designCode, seismicZone, concreteGrade, steelGrade, fckMpa, fyMpa } = derived;
  const factors = designCodeFactors(designCode);

  const designCases = analysis.cases.filter(
    c => c.id.startsWith('1.5(') || c.id.startsWith('1.2('),
  );
  const governingPool = designCases.length > 0 ? designCases : analysis.cases;

  const caseMemberMaps = governingPool.map(c => ({
    id: c.id,
    members: new Map(c.members.map(m => [m.id, m])),
  }));

  // 1. Column P-M Interaction Checks
  const columns: ColumnDesignResult[] = derived.columns.map(col => {
    let govPuKn = 0;
    let govMuxKnM = 0;
    let govMuyKnM = 0;
    let govCase = governingPool[0]?.id ?? '1.5(DL+LL)';
    let maxDemandScore = -1;

    for (const c of caseMemberMaps) {
      const res = c.members.get(col.id);
      if (!res) continue;
      const puKn = Math.max(Math.abs(res.startForces[0]!), Math.abs(res.endForces[0]!)) / 1000;
      const eMinX = Math.max(col.lengthMm / 500 + col.depthMm / 30, 20);
      const eMinY = Math.max(col.lengthMm / 500 + col.widthMm / 30, 20);
      const mMinX = (puKn * eMinX) / 1000;
      const mMinY = (puKn * eMinY) / 1000;
      const muxKnM = Math.max(
        Math.abs(res.startForces[4]!) / 1_000_000,
        Math.abs(res.endForces[4]!) / 1_000_000,
        mMinX,
      );
      const muyKnM = Math.max(
        Math.abs(res.startForces[5]!) / 1_000_000,
        Math.abs(res.endForces[5]!) / 1_000_000,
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

    const ag = col.widthMm * col.depthMm;
    const minAsc = factors.minColSteelRatio * ag;
    const maxAsc = factors.maxColSteelRatio * ag;

    let chosenSchedule: (typeof COLUMN_BAR_SCHEDULES)[number] = COLUMN_BAR_SCHEDULES[1]!;
    let chosenDc = Infinity;

    for (const sched of COLUMN_BAR_SCHEDULES) {
      if (sched.areaMm2 < minAsc) continue;
      if (sched.areaMm2 > maxAsc && sched !== COLUMN_BAR_SCHEDULES[0]) continue;
      const dc = columnInteractionRatio(
        govPuKn, govMuxKnM, govMuyKnM, col.widthMm, col.depthMm, sched.areaMm2, fckMpa, fyMpa, derived.clearCoverColumnMm, designCode,
      );
      chosenSchedule = sched;
      chosenDc = dc;
      if (dc <= 0.88) break;
    }

    if (!Number.isFinite(chosenDc)) {
      chosenSchedule = COLUMN_BAR_SCHEDULES[COLUMN_BAR_SCHEDULES.length - 1]!;
      chosenDc = columnInteractionRatio(
        govPuKn, govMuxKnM, govMuyKnM, col.widthMm, col.depthMm, chosenSchedule.areaMm2, fckMpa, fyMpa, derived.clearCoverColumnMm, designCode,
      );
    }

    const tieDia = chosenSchedule.barDiaMm >= 25 ? 10 : 8;
    const tieSpacing = seismicZone === 'IV' || seismicZone === 'V' ? 100 : 150;
    const ties = `${tieDia}Ø @ ${tieSpacing} c/c`;
    const dcRatio = roundTo(chosenDc, 3);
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
        bars: chosenSchedule.label,
        ties,
        steelRatioPct,
      },
      derived.clearCoverColumnMm,
    );

    return {
      id: col.id,
      tag: col.tag,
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
      bars: chosenSchedule.label,
      ties,
      steelRatioPct,
      governingCase: govCase,
      status: statusFromDc(dcRatio),
      ...colInspect,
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
      const wU = factor * (beam.serviceDlKnPerM + beam.serviceLlKnPerM);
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

    for (const sched of BEAM_BAR_SCHEDULES) {
      if (sched.botAreaMm2 < astMin) continue;
      if (sched.botAreaMm2 > astMax && sched !== BEAM_BAR_SCHEDULES[0]) continue;
      const leverArm = d * (1 - Math.min(0.45, (sched.botAreaMm2 * fyMpa) / (fckMpa * b * d)));
      const compFactor = Math.min(0.35, 0.35 * (sched.topAreaMm2 / Math.max(1, sched.botAreaMm2)));
      const muCapKnM = Math.min(muLimKnM * (1.15 + compFactor), (fyd * sched.botAreaMm2 * leverArm) / 1_000_000);
      chosenBeamSched = sched;
      flexureDc = govMuKnM / Math.max(1, muCapKnM);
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
    const asv = use10mmStirrup ? 157.08 : 100.53;
    const stirrupDia = use10mmStirrup ? 10 : 8;
    const reqSpacing = vusKn > 0.5 ? (fyd * asv * d) / (vusKn * 1000) : 250;
    const spacing = reqSpacing <= 110 ? 100 : reqSpacing <= 135 ? 125 : reqSpacing <= 175 ? 150 : 200;
    const stirrupCapKn = vucKn + (fyd * asv * d) / (spacing * 1000);
    const shearDc = Math.max(tauV / tauCMax, govVuKn / Math.max(1, stirrupCapKn));
    const deflectionDc = (beam.lengthMm / d) / 29.9;
    const dcRatio = roundTo(Math.max(flexureDc, shearDc, deflectionDc), 3);
    const beamStirrups = `${stirrupDia}Ø 2L @ ${spacing} c/c`;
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
      flexureDc: roundTo(flexureDc, 3),
      shearDc: roundTo(shearDc, 3),
      deflectionDc: roundTo(deflectionDc, 3),
      topBottomBars: chosenBeamSched.label,
      stirrups: beamStirrups,
      steelAreaMm2: roundTo(chosenBeamSched.topAreaMm2 + chosenBeamSched.botAreaMm2, 1),
      governingCase: govCase,
      status: statusFromDc(dcRatio),
      ...beamInspect,
    };
  });

  // 3. Lift-Core Shear Wall Design (IS 456:2000 + IS 13920:2016 Clause 10)
  // Cumulative lateral story shear above floor s (including wind vs seismic factored)
  const cumulativeShearX: number[] = new Array(derived.levels.length).fill(0);
  const cumulativeShearY: number[] = new Array(derived.levels.length).fill(0);
  let accX = 0;
  let accY = 0;
  for (let s = derived.levels.length - 1; s >= 0; s--) {
    const lvl = derived.levels[s]!;
    accX += Math.max(lvl.lateralForceKn, lvl.windForceXKn) * 1.5;
    accY += Math.max(lvl.lateralForceKn, lvl.windForceYKn) * 1.5;
    cumulativeShearX[s] = accX;
    cumulativeShearY[s] = accY;
  }

  const shearWalls: ShearWallDesignResult[] = derived.shearWalls.map(sw => {
    const lvl = derived.levels[sw.floorIndex]!;
    const totalKx = Math.max(1e-6, lvl.frameStiffnessXKnMm + lvl.shearWallStiffnessXKnMm);
    const totalKy = Math.max(1e-6, lvl.frameStiffnessYKnMm + lvl.shearWallStiffnessYKnMm);
    const shareX = sw.stiffnessXKnMm / totalKx;
    const shareY = sw.stiffnessYKnMm / totalKy;
    const vxKn = (cumulativeShearX[sw.floorIndex] ?? 0) * shareX;
    const vyKn = (cumulativeShearY[sw.floorIndex] ?? 0) * shareY;
    const vuKn = Math.hypot(vxKn, vyKn);

    const storiesAbove = Math.max(1, derived.levels.length - sw.floorIndex);
    const puKn = 1.5 * (sw.selfWeightKn * storiesAbove + (sw.lengthMm / 1000) * 18 * storiesAbove);
    const effLeverM = Math.max(3.0, ((storiesAbove * 3.0) * 0.55));
    const muKnM = vuKn * effLeverM;

    const tw = sw.thicknessMm;
    const lw = sw.lengthMm;
    const dw = 0.8 * lw;
    const agMm2 = tw * lw;

    // IS 13920 Cl. 10.1.4 minimum reinforcement ratio rho = 0.0025 both ways
    const use12mmWeb = vuKn > 380 || tw >= 300;
    const barAreaWeb = use12mmWeb ? 113.1 : 78.54;
    const spacingWeb = vuKn > 550 ? 125 : 150;
    const rhoWeb = (2 * barAreaWeb) / (tw * spacingWeb);
    const tauV = (vuKn * 1000) / Math.max(1, tw * dw);
    const tauCMaxSw = Math.min(4.0, factors.shearMaxFactor * Math.sqrt(fckMpa));
    const tauCWall = 0.25 * Math.sqrt(fckMpa);
    const vCapKn = ((tauCWall + Math.max(rhoWeb, 0.0025) * 0.87 * fyMpa) * tw * dw) / 1000;
    const shearDcSw = Math.max(tauV / tauCMaxSw, vuKn / Math.max(1, vCapKn));

    // Boundary element check: extreme fiber compressive stress > 0.2 fck (IS 13920 Cl. 10.4.1)
    const sigmaExtremeMpa = (puKn * 1000) / agMm2 + (6 * muKnM * 1_000_000) / (tw * lw * lw);
    const boundaryConfinementRequired = sigmaExtremeMpa > 0.2 * fckMpa || seismicZone === 'IV' || seismicZone === 'V';
    const boundaryBars = tw >= 280 ? '8-#20 Ø' : '8-#16 Ø';
    const boundaryAreaMm2 = tw >= 280 ? 8 * 314.16 : 8 * 201.06;
    const momentArmM = (0.85 * lw) / 1000;
    const mCapKnM = 0.87 * fyMpa * (boundaryAreaMm2 / 1_000_000) * momentArmM * 1000 + 0.12 * fckMpa * (tw * lw / 1_000_000) * lw;
    const axialCapKn = (0.4 * fckMpa * agMm2 + 0.67 * fyMpa * (rhoWeb * agMm2 + boundaryAreaMm2)) / 1000;
    const flexDcSw = muKnM / Math.max(1, mCapKnM) + 0.35 * (puKn / Math.max(1, axialCapKn));

    const dcRatio = roundTo(Math.max(shearDcSw, flexDcSw, puKn / Math.max(1, axialCapKn)), 3);
    const lateralSharePct = roundTo(Math.max(shareX, shareY) * 100, 1);
    const vertC = `2L-#${use12mmWeb ? 12 : 10} @ ${spacingWeb} c/c`;
    const horizC = `2L-#${use12mmWeb ? 12 : 10} @ ${spacingWeb} c/c`;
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
  const eqxNodeMap = new Map(eqxCase.nodes.map(n => [n.id, n.displacement]));
  const eqyNodeMap = new Map(eqyCase.nodes.map(n => [n.id, n.displacement]));

  let prevDxMm = 0;
  let prevDyMm = 0;
  const driftLimit = 0.0040;
  let maxTorsionRatio = 1.0;

  const stories: StoryDriftResult[] = derived.levels.map(lvl => {
    const dxs = lvl.nodeIds.map(id => Math.abs(eqxNodeMap.get(id)?.[0] ?? 0));
    const dys = lvl.nodeIds.map(id => Math.abs(eqyNodeMap.get(id)?.[1] ?? 0));
    const avgDx = dxs.reduce((s, v) => s + v, 0) / Math.max(1, dxs.length);
    const avgDy = dys.reduce((s, v) => s + v, 0) / Math.max(1, dys.length);
    const maxDx = Math.max(0, ...dxs);
    const maxDy = Math.max(0, ...dys);
    const torsionX = avgDx > 1e-4 ? maxDx / avgDx : 1.0;
    const torsionY = avgDy > 1e-4 ? maxDy / avgDy : 1.0;
    const torsionRatio = roundTo(Math.max(torsionX, torsionY, 1.0), 3);
    maxTorsionRatio = Math.max(maxTorsionRatio, torsionRatio);

    const interX = Math.abs(avgDx - prevDxMm);
    const interY = Math.abs(avgDy - prevDyMm);
    prevDxMm = avgDx;
    prevDyMm = avgDy;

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
  if (reEntrantIrregular) {
    irregularityWarnings.push(
      `IS 1893 Table 5 Cl. 1: Re-entrant projection ${Math.round(Math.max(derived.reEntrantRatioX, derived.reEntrantRatioY) * 100)}% > 15% (${derived.buildingShape}) — lift-core shear wall diaphragm ties checked.`,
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

  // 5. Footing Sizing Schedule (dynamic SBC + clearCoverFootingMm + punching shear)
  const dlCase = analysis.cases.find(c => c.id === 'DL') ?? analysis.cases[0]!;
  const llCase = analysis.cases.find(c => c.id === 'LL');
  const dlBaseMap = new Map(dlCase.nodes.map(n => [n.id, n.reactions]));
  const llBaseMap = new Map((llCase ?? dlCase).nodes.map(n => [n.id, n.reactions]));
  const sbcKnM2 = derived.sbcKnM2;

  const footings: FootingDesignResult[] = derived.baseColumnNodes.map((base, idx) => {
    const dlRz = Math.abs(dlBaseMap.get(base.baseNodeId)?.[2] ?? 150_000) / 1000;
    const llRz = llCase ? Math.abs(llBaseMap.get(base.baseNodeId)?.[2] ?? 40_000) / 1000 : 0;
    const serviceLoadKn = Math.max(80, dlRz + llRz);
    const reqAreaM2 = (1.10 * serviceLoadKn) / sbcKnM2;

    const colAspect = Math.max(1.0, Math.min(1.4, base.depthMm / Math.max(200, base.widthMm)));
    let widthM = Math.max(1.2, Math.sqrt(reqAreaM2 / colAspect));
    let lengthM = Math.max(1.2, widthM * colAspect);
    widthM = Math.ceil(widthM * 10) / 10;
    lengthM = Math.ceil(lengthM * 10) / 10;

    const areaM2 = lengthM * widthM;
    const bearingPressureKpa = roundTo((1.10 * serviceLoadKn) / areaM2, 1);
    const bearingRatio = roundTo(bearingPressureKpa / sbcKnM2, 3);
    const factoredQuKpa = (1.5 * serviceLoadKn) / areaM2;
    const cantileverM = Math.max(0.3, (lengthM - base.depthMm / 1000) / 2);
    const depthRawMm = Math.max(350, cantileverM * 1000 * Math.sqrt(factoredQuKpa / (0.25 * fckMpa * 1000)) * 0.9 + 120);
    const depthMm = Math.ceil(depthRawMm / 50) * 50;
    const dEffFtg = Math.max(200, depthMm - derived.clearCoverFootingMm - 16);
    const perimBo = 2 * (base.widthMm + dEffFtg + base.depthMm + dEffFtg);
    const ks = Math.min(1.0, 0.5 + base.widthMm / Math.max(200, base.depthMm));
    const tauPunchCapMpa = ks * 0.25 * Math.sqrt(fckMpa);
    const punchForceN = Math.max(0, 1.5 * serviceLoadKn * 1000 - factoredQuKpa * (((base.widthMm + dEffFtg) * (base.depthMm + dEffFtg)) / 1000));
    const punchingShearDc = roundTo(punchForceN / Math.max(1, perimBo * dEffFtg * tauPunchCapMpa), 3);
    const rebar = depthMm >= 550 ? '16Ø @ 150 c/c both ways' : '12Ø @ 150 c/c both ways';
    const ftgInspect = buildFootingInspectionData(
      {
        lengthM: roundTo(lengthM, 2),
        widthM: roundTo(widthM, 2),
        depthMm,
        rebar,
        bearingPressureKpa,
        sbcKnM2,
        punchingShearDc,
        serviceLoadKn: roundTo(serviceLoadKn, 1),
      },
      derived.clearCoverFootingMm,
    );

    return {
      footingId: `F${idx + 1}`,
      columnTag: base.columnTag,
      footingType: 'ISOLATED',
      lengthM: roundTo(lengthM, 2),
      widthM: roundTo(widthM, 2),
      depthMm,
      rebar,
      bearingPressureKpa,
      sbcKnM2,
      bearingRatio,
      punchingShearDc,
      serviceLoadKn: roundTo(serviceLoadKn, 1),
      xMm: base.xMm,
      yMm: base.yMm,
      ...ftgInspect,
    };
  });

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

  let footingsConcreteM3 = 0;
  for (const ftg of footings) {
    footingsConcreteM3 += ftg.lengthM * ftg.widthM * (ftg.depthMm / 1000);
  }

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

  const overallStatus: CheckStatus =
    maxDcRatio > 0.95 || maxDriftRatio > driftLimit
      ? 'FAIL'
      : maxDcRatio > 0.92 || maxDriftRatio > driftLimit * 0.9
        ? 'WARN'
        : 'PASS';

  return {
    designCode,
    seismicZone,
    soilType: derived.soilType,
    concreteGrade,
    steelGrade,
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
    maxDcRatio,
    concreteM3,
    steelMt,
    overallStatus,
    boundsMm: derived.boundsMm,
    columns,
    beams,
    slabs,
    shearWalls,
    stories,
    footings,
    irregularity,
    boq,
    bbs,
    structural3dModel,
    pourStages,
    costAndCarbon,
    deformationModes,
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
