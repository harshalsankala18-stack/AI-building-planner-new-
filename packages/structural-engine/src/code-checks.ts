import type { Building } from '@ai-floor-planner/core';
import { analyzeFrame, type SolverBackend } from './analyze-frame.js';
import {
  buildingToFrame,
  type BuildingToFrameOptions,
  type ConcreteGrade,
  type DerivedBuildingFrame,
  type DesignCodeId,
  type SeismicZone,
  type SteelGrade,
} from './building-to-frame.js';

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
}

export interface StoryDriftResult {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly elevationM: number;
  readonly displacementMm: number;
  readonly interStoryDriftMm: number;
  readonly driftRatio: number;
  readonly limit: number;
  readonly seismicWeightKn: number;
  readonly lateralForceKn: number;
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
  readonly serviceLoadKn: number;
  readonly xMm: number;
  readonly yMm: number;
}

export interface MaterialBoq {
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly columnsConcreteM3: number;
  readonly beamsConcreteM3: number;
  readonly slabsConcreteM3: number;
  readonly footingsConcreteM3: number;
  readonly columnsSteelKg: number;
  readonly beamsSteelKg: number;
  readonly slabsSteelKg: number;
  readonly footingsSteelKg: number;
}

export interface StructuralEvaluationResult {
  readonly designCode: DesignCodeId;
  readonly seismicZone: SeismicZone;
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
  readonly baseShearKn: number;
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
  readonly stories: readonly StoryDriftResult[];
  readonly footings: readonly FootingDesignResult[];
  readonly boq: MaterialBoq;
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
      concreteCompFactor: 0.65 * 0.80 * 0.85, // phi * 0.80 * 0.85 fc'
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
      concreteCompFactor: 0.85 / 1.5, // alpha_cc * fck / gamma_c
      steelAxFactor: 1 / 1.15,
      flexureSteelFactor: 1 / 1.15,
      minColSteelRatio: 0.008,
      maxColSteelRatio: 0.04,
      kLimFactor: 0.167 / 1.5 * 1.15,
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
  code: DesignCodeId,
): number {
  const factors = designCodeFactors(code);
  const ag = widthMm * depthMm;
  const ac = Math.max(0, ag - ascMm2);
  const puzKn = (0.45 * fckMpa * ac + 0.75 * fyMpa * ascMm2) / 1000;
  const puCapKn = (factors.concreteCompFactor * fckMpa * ac + factors.steelAxFactor * fyMpa * ascMm2) / 1000;

  // Uniaxial moment capacities at axial load Pu using IS 456 / Whitney interaction envelope
  const coverMm = 40;
  const dEffX = Math.max(100, depthMm - coverMm);
  const dEffY = Math.max(100, widthMm - coverMm);
  const fyd = factors.flexureSteelFactor * fyMpa;
  const m0xKnM = (0.5 * ascMm2 * fyd * (dEffX - coverMm)) / 1_000_000;
  const m0yKnM = (0.5 * ascMm2 * fyd * (dEffY - coverMm)) / 1_000_000;
  const pBalKn = 0.36 * fckMpa * ag / 1000;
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
 * Evaluate RCC member capacities (IS 456:2000 + IS 1893:2016, ACI 318, or Eurocode 2),
 * story drifts, footing sizing, and material BOQ from a solved 3D FEA frame.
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

    // Select lightest bar schedule meeting minimum steel & keeping D/C <= 0.88 if within 4% max steel
    let chosenSchedule: (typeof COLUMN_BAR_SCHEDULES)[number] = COLUMN_BAR_SCHEDULES[1]!;
    let chosenDc = Infinity;

    for (const sched of COLUMN_BAR_SCHEDULES) {
      if (sched.areaMm2 < minAsc) continue;
      if (sched.areaMm2 > maxAsc && sched !== COLUMN_BAR_SCHEDULES[0]) continue;
      const dc = columnInteractionRatio(
        govPuKn, govMuxKnM, govMuyKnM, col.widthMm, col.depthMm, sched.areaMm2, fckMpa, fyMpa, designCode,
      );
      chosenSchedule = sched;
      chosenDc = dc;
      if (dc <= 0.88) break;
    }

    if (!Number.isFinite(chosenDc)) {
      chosenSchedule = COLUMN_BAR_SCHEDULES[COLUMN_BAR_SCHEDULES.length - 1]!;
      chosenDc = columnInteractionRatio(
        govPuKn, govMuxKnM, govMuyKnM, col.widthMm, col.depthMm, chosenSchedule.areaMm2, fckMpa, fyMpa, designCode,
      );
    }

    const tieDia = chosenSchedule.barDiaMm >= 25 ? 10 : 8;
    const tieSpacing = seismicZone === 'IV' || seismicZone === 'V' ? 100 : 150;
    const ties = `${tieDia}Ø @ ${tieSpacing} c/c`;
    const dcRatio = roundTo(chosenDc, 3);

    return {
      id: col.id,
      tag: col.tag,
      floorIndex: col.floorIndex,
      floorName: col.floorName,
      widthMm: col.widthMm,
      depthMm: col.depthMm,
      xMm: col.xMm,
      yMm: col.yMm,
      puKn: roundTo(govPuKn, 1),
      muxKnM: roundTo(govMuxKnM, 1),
      muyKnM: roundTo(govMuyKnM, 1),
      dcRatio,
      bars: chosenSchedule.label,
      ties,
      steelRatioPct: roundTo((chosenSchedule.areaMm2 / ag) * 100, 2),
      governingCase: govCase,
      status: statusFromDc(dcRatio),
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
      // vFea already includes frame beam self-weight + masonry end shear + seismic sway; do not double-count wU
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
    const d = Math.max(150, beam.depthMm - 40);
    const fyd = factors.flexureSteelFactor * fyMpa;
    const muLimKnM = (factors.kLimFactor * fckMpa * b * d * d) / 1_000_000;
    const astMin = Math.max((0.85 * b * d) / fyMpa, 0.002 * b * d);
    const astMax = 0.025 * b * d;

    // Pick bar schedule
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

    // Shear check (IS 456 Table 19 / Table 20)
    const ptPct = Math.min(2.5, (chosenBeamSched.botAreaMm2 / (b * d)) * 100);
    const beta = Math.max(1, (0.8 * fckMpa) / (6.89 * ptPct));
    const tauC = (0.85 * Math.sqrt(0.8 * fckMpa) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
    const tauCMax = factors.shearMaxFactor * Math.sqrt(fckMpa);
    const tauV = (govVuKn * 1000) / (b * d);
    const vucKn = (tauC * b * d) / 1000;
    const vusKn = Math.max(0, govVuKn - vucKn);
    // 8mm 2-legged stirrups (100.5 mm2) or 10mm 2-legged ductile stirrups (157.1 mm2) when high shear
    const use10mmStirrup = vusKn > 135;
    const asv = use10mmStirrup ? 157.08 : 100.53;
    const stirrupDia = use10mmStirrup ? 10 : 8;
    const reqSpacing = vusKn > 0.5 ? (fyd * asv * d) / (vusKn * 1000) : 250;
    const spacing = reqSpacing <= 110 ? 100 : reqSpacing <= 135 ? 125 : reqSpacing <= 175 ? 150 : 200;
    const stirrupCapKn = vucKn + (fyd * asv * d) / (spacing * 1000);
    const shearDc = Math.max(tauV / tauCMax, govVuKn / Math.max(1, stirrupCapKn));

    // Deflection check (span/d <= 26 * modification factor 1.15 = 29.9)
    const deflectionDc = (beam.lengthMm / d) / 29.9;

    const dcRatio = roundTo(Math.max(flexureDc, shearDc, deflectionDc), 3);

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
      stirrups: `${stirrupDia}Ø 2L @ ${spacing} c/c`,
      steelAreaMm2: roundTo(chosenBeamSched.topAreaMm2 + chosenBeamSched.botAreaMm2, 1),
      governingCase: govCase,
      status: statusFromDc(dcRatio),
    };
  });

  // 3. Story Drift Table (IS 1893:2016 Cl. 7.11.1, service seismic EQX / EQY, limit = 0.0040)
  const eqxCase = analysis.cases.find(c => c.id === 'EQX') ?? analysis.cases[0]!;
  const eqyCase = analysis.cases.find(c => c.id === 'EQY') ?? analysis.cases[0]!;
  const eqxNodeMap = new Map(eqxCase.nodes.map(n => [n.id, n.displacement]));
  const eqyNodeMap = new Map(eqyCase.nodes.map(n => [n.id, n.displacement]));

  let prevDxMm = 0;
  let prevDyMm = 0;
  const driftLimit = 0.0040;
  const stories: StoryDriftResult[] = derived.levels.map(lvl => {
    const avgDx = lvl.nodeIds.reduce((s, id) => s + Math.abs(eqxNodeMap.get(id)?.[0] ?? 0), 0) / Math.max(1, lvl.nodeIds.length);
    const avgDy = lvl.nodeIds.reduce((s, id) => s + Math.abs(eqyNodeMap.get(id)?.[1] ?? 0), 0) / Math.max(1, lvl.nodeIds.length);
    const interX = Math.abs(avgDx - prevDxMm);
    const interY = Math.abs(avgDy - prevDyMm);
    prevDxMm = avgDx;
    prevDyMm = avgDy;

    const displacementMm = roundTo(Math.max(avgDx, avgDy), 2);
    const interStoryDriftMm = roundTo(Math.max(interX, interY), 2);
    const driftRatio = roundTo(interStoryDriftMm / Math.max(1000, lvl.floorHeightMm), 5);
    const status: CheckStatus = driftRatio > driftLimit ? 'FAIL' : driftRatio >= driftLimit * 0.75 ? 'WARN' : 'PASS';

    return {
      storyIndex: lvl.storyIndex,
      storyName: lvl.storyName,
      elevationM: roundTo(lvl.levelElevationMm / 1000, 2),
      displacementMm,
      interStoryDriftMm,
      driftRatio,
      limit: driftLimit,
      seismicWeightKn: roundTo(lvl.seismicWeightKn, 1),
      lateralForceKn: roundTo(lvl.lateralForceKn, 1),
      status,
    };
  });

  // 4. Footing Sizing Schedule (from DL + LL base reactions at z = 0)
  const dlCase = analysis.cases.find(c => c.id === 'DL') ?? analysis.cases[0]!;
  const llCase = analysis.cases.find(c => c.id === 'LL');
  const dlBaseMap = new Map(dlCase.nodes.map(n => [n.id, n.reactions]));
  const llBaseMap = new Map((llCase ?? dlCase).nodes.map(n => [n.id, n.reactions]));
  const sbcKpa = 180; // Standard medium soil SBC

  const footings: FootingDesignResult[] = derived.baseColumnNodes.map((base, idx) => {
    const dlRz = Math.abs(dlBaseMap.get(base.baseNodeId)?.[2] ?? 150_000) / 1000;
    const llRz = llCase ? Math.abs(llBaseMap.get(base.baseNodeId)?.[2] ?? 40_000) / 1000 : 0;
    const serviceLoadKn = Math.max(80, dlRz + llRz);
    const reqAreaM2 = (1.10 * serviceLoadKn) / sbcKpa;

    const colAspect = Math.max(1.0, Math.min(1.4, base.depthMm / Math.max(200, base.widthMm)));
    let widthM = Math.max(1.2, Math.sqrt(reqAreaM2 / colAspect));
    let lengthM = Math.max(1.2, widthM * colAspect);
    widthM = Math.ceil(widthM * 10) / 10;
    lengthM = Math.ceil(lengthM * 10) / 10;

    const areaM2 = lengthM * widthM;
    const bearingPressureKpa = roundTo((1.10 * serviceLoadKn) / areaM2, 1);
    const factoredQuKpa = (1.5 * serviceLoadKn) / areaM2;
    const cantileverM = Math.max(0.3, (lengthM - base.depthMm / 1000) / 2);
    // Depth governed by flexure & two-way punching shear
    const depthRawMm = Math.max(350, cantileverM * 1000 * Math.sqrt(factoredQuKpa / (0.25 * fckMpa * 1000)) * 0.9 + 120);
    const depthMm = Math.ceil(depthRawMm / 50) * 50;
    const rebar = depthMm >= 550 ? '16Ø @ 150 c/c both ways' : '12Ø @ 150 c/c both ways';

    return {
      footingId: `F${idx + 1}`,
      columnTag: base.columnTag,
      footingType: 'ISOLATED',
      lengthM: roundTo(lengthM, 2),
      widthM: roundTo(widthM, 2),
      depthMm,
      rebar,
      bearingPressureKpa,
      serviceLoadKn: roundTo(serviceLoadKn, 1),
      xMm: base.xMm,
      yMm: base.yMm,
    };
  });

  // 5. Material BOQ
  let columnsConcreteM3 = 0;
  let columnsSteelKg = 0;
  derived.columns.forEach((col, i) => {
    const vol = (col.widthMm / 1000) * (col.depthMm / 1000) * (col.lengthMm / 1000);
    columnsConcreteM3 += vol;
    const ratio = (columns[i]?.steelRatioPct ?? 1.2) / 100;
    columnsSteelKg += vol * ratio * 7850 * 1.15; // +15% for lateral ties & laps
  });

  let beamsConcreteM3 = 0;
  let beamsSteelKg = 0;
  derived.beams.forEach((beam, i) => {
    const vol = (beam.widthMm / 1000) * (beam.depthMm / 1000) * (beam.lengthMm / 1000);
    beamsConcreteM3 += vol;
    const steelAreaM2 = (beams[i]?.steelAreaMm2 ?? 900) / 1_000_000;
    beamsSteelKg += steelAreaM2 * (beam.lengthMm / 1000) * 7850 * 1.20; // +20% for stirrups & laps
  });

  let slabsConcreteM3 = 0;
  for (const lvl of derived.levels) {
    slabsConcreteM3 += lvl.floorAreaM2 * (lvl.slabThicknessMm / 1000);
  }
  const slabsSteelKg = slabsConcreteM3 * 85;

  let footingsConcreteM3 = 0;
  for (const ftg of footings) {
    footingsConcreteM3 += ftg.lengthM * ftg.widthM * (ftg.depthMm / 1000);
  }
  const footingsSteelKg = footingsConcreteM3 * 75;

  const concreteM3 = roundTo(columnsConcreteM3 + beamsConcreteM3 + slabsConcreteM3 + footingsConcreteM3, 2);
  const steelMt = roundTo((columnsSteelKg + beamsSteelKg + slabsSteelKg + footingsSteelKg) / 1000, 2);

  const boq: MaterialBoq = {
    concreteM3,
    steelMt,
    columnsConcreteM3: roundTo(columnsConcreteM3, 2),
    beamsConcreteM3: roundTo(beamsConcreteM3, 2),
    slabsConcreteM3: roundTo(slabsConcreteM3, 2),
    footingsConcreteM3: roundTo(footingsConcreteM3, 2),
    columnsSteelKg: roundTo(columnsSteelKg, 0),
    beamsSteelKg: roundTo(beamsSteelKg, 0),
    slabsSteelKg: roundTo(slabsSteelKg, 0),
    footingsSteelKg: roundTo(footingsSteelKg, 0),
  };

  const maxDriftRatio = roundTo(Math.max(0, ...stories.map(s => s.driftRatio)), 5);
  const maxDcRatio = roundTo(Math.max(0, ...columns.map(c => c.dcRatio), ...beams.map(b => b.dcRatio)), 3);

  const overallStatus: CheckStatus =
    maxDcRatio > 0.95 || maxDriftRatio > driftLimit
      ? 'FAIL'
      : maxDcRatio > 0.92 || maxDriftRatio > driftLimit * 0.9
        ? 'WARN'
        : 'PASS';

  return {
    designCode,
    seismicZone,
    concreteGrade,
    steelGrade,
    baseShearKn: roundTo(derived.baseShearKn, 2),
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
    stories,
    footings,
    boq,
  };
}

/**
 * Upsize any column or beam with `dcRatio > 0.95` (and columns on drifting stories
 * if drift > 0.0040) by +50mm width/depth increments and re-solve via 3D FEA.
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
    if (passChanges === 0) break;
    currentDerived = buildingToFrame(building, { ...options, upsizedMembers: upsized });
    currentAnalysis = await analyzeFrame(currentDerived.frame, options.solverBackend ?? 'auto');
    currentEval = evaluateStructuralDesign(currentDerived, currentAnalysis);
  }

  return {
    optimizedCount: upsizedIds.size,
    previousMaxDc,
    upsizedMembers: upsized,
    derived: currentDerived,
    analysis: currentAnalysis,
    evaluation: currentEval,
  };
}
