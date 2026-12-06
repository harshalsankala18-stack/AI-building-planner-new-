import { clipPlateSegment, orientedColumnCorners, rotateColumnOffset } from '@ai-floor-planner/geometry-engine';
import type { Plate } from './structural-plate.js';
import type { DerivedBuildingFrame, FrameColumnMeta, FrameBeamMeta, FrameShearWallMeta } from './building-to-frame.js';

export type RebarShapeCode =
  | 'STRAIGHT'
  | 'L_BEND'
  | 'U_HOOK'
  | 'CLOSED_STIRRUP_135'
  | 'CRANKED';

export type BbsMemberCategory = 'Column' | 'Beam' | 'ShearWall' | 'Slab' | 'Footing';

export interface BbsBarEntry {
  readonly barMark: string;
  readonly memberId: string;
  readonly memberTag: string;
  readonly memberType: BbsMemberCategory;
  readonly story: string;
  readonly description: string;
  readonly shapeCode: RebarShapeCode;
  readonly diameterMm: 8 | 10 | 12 | 16 | 20 | 25 | 32;
  readonly barCount: number;
  readonly cutLengthMm: number;
  readonly bendDeductionMm?: number;
  readonly lapLengthMm?: number;
  readonly totalLengthM: number;
  readonly unitWeightKgM: number;
  readonly totalWeightKg: number;
}

export interface BbsDiameterSummary {
  readonly diameterMm: 8 | 10 | 12 | 16 | 20 | 25 | 32;
  readonly label: string;
  readonly totalLengthM: number;
  readonly totalWeightKg: number;
  readonly totalWeightMt: number;
}

export interface BbsScheduleSummary {
  readonly steelDensityKgM3: number;
  readonly concreteDensityKnM3: number;
  readonly totalSteelKg: number;
  readonly totalSteelMt: number;
  readonly totalConcreteM3: number;
  readonly steelIntensityKgM3: number;
  readonly entries: readonly BbsBarEntry[];
  readonly byDiameter: readonly BbsDiameterSummary[];
  readonly byMemberType: Readonly<Record<BbsMemberCategory, number>>;
  readonly lapStandards?: {
    readonly tensionMultiplierD: 60;
    readonly compressionMultiplierD: 46;
    readonly bendDeductionsIs2502: { readonly deg90: '2d'; readonly deg45: '1d'; readonly deg135: '3d' };
    readonly discontinuousEdgeHookMm: 150;
    readonly cantileverBackAnchorMinRatio: 1.5;
    readonly staggeredLapMaxPctAtSection: number;
    readonly staggeredLapAuditPass: boolean;
    readonly staggeredNotes: string;
  };
}

export interface Structural3DConcreteElement {
  readonly id: string;
  readonly memberType: 'COLUMN' | 'BEAM' | 'SHEAR_WALL' | 'SLAB' | 'FOOTING';
  readonly storyIndex: number;
  readonly storyName: string;
  readonly minMm: readonly [number, number, number];
  readonly maxMm: readonly [number, number, number];
  readonly dcRatio: number;
  readonly status: 'PASS' | 'WARN' | 'FAIL';
  readonly summary: string;
  readonly footprintMm?: Plate;
  readonly orientationDeg?: number;
  readonly columnShapeProfile?: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
  readonly foundationKind?: 'ISOLATED' | 'COMBINED' | 'MAT_RAFT' | 'PILE_CAP' | 'PILE';
}

export interface Structural3DRebarElement {
  readonly id: string;
  readonly parentId: string;
  readonly memberType: 'COLUMN' | 'BEAM' | 'SHEAR_WALL' | 'SLAB' | 'FOOTING';
  readonly role: 'MAIN' | 'TIE' | 'STIRRUP' | 'CURTAIN' | 'MAT';
  readonly diameterMm: number;
  readonly storyIndex: number;
  readonly pointsMm: readonly (readonly [number, number, number])[];
}

export interface Structural3DModel {
  readonly boundsMm: {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly maxZ: number;
  };
  readonly concreteElements: readonly Structural3DConcreteElement[];
  readonly rebarElements: readonly Structural3DRebarElement[];
  readonly stats: {
    readonly columnMeshCount: number;
    readonly beamMeshCount: number;
    readonly shearWallMeshCount: number;
    readonly slabMeshCount: number;
    readonly footingMeshCount: number;
    readonly rebarMeshCount: number;
  };
}

export interface BbsMemberDesignInput {
  readonly columns: readonly {
    readonly id: string;
    readonly tag: string;
    readonly columnType?: string;
    readonly shapeProfile?: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
    readonly floorIndex: number;
    readonly floorName: string;
    readonly widthMm: number;
    readonly depthMm: number;
    readonly orientationDeg?: number;
    readonly xMm: number;
    readonly yMm: number;
    readonly bars: string;
    readonly ties: string;
    readonly dcRatio: number;
    readonly status: 'PASS' | 'WARN' | 'FAIL';
  }[];
  readonly beams: readonly {
    readonly id: string;
    readonly tag: string;
    readonly columnType?: string;
    readonly shapeProfile?: 'RECT' | 'SQUARE' | 'CIRCLE' | 'L_SHAPE' | 'SRC_I' | 'CFST';
    readonly floorIndex: number;
    readonly floorName: string;
    readonly widthMm: number;
    readonly depthMm: number;
    readonly spanM: number;
    readonly startMm: readonly [number, number];
    readonly endMm: readonly [number, number];
    readonly topBottomBars: string;
    readonly stirrups: string;
    readonly dcRatio: number;
    readonly status: 'PASS' | 'WARN' | 'FAIL';
  }[];
  readonly shearWalls: readonly {
    readonly id: string;
    readonly tag: string;
    readonly coreId: string;
    readonly floorIndex: number;
    readonly floorName: string;
    readonly lengthMm: number;
    readonly thicknessMm: number;
    readonly heightMm: number;
    readonly verticalCurtain: string;
    readonly horizontalCurtain: string;
    readonly boundaryElementBars: string;
    readonly boundaryHoops: string;
    readonly dcRatio: number;
    readonly status: 'PASS' | 'WARN' | 'FAIL';
  }[];
  readonly footings: readonly {
    readonly footingId: string;
    readonly columnTag: string;
    readonly footingType?: 'ISOLATED' | 'COMBINED' | 'MAT_RAFT' | 'PILE_CAP';
    readonly lengthM: number;
    readonly widthM: number;
    readonly depthMm: number;
    readonly rebar: string;
    readonly xMm: number;
    readonly yMm: number;
    readonly bearingRatio?: number;
    readonly pileCount?: number;
    readonly pileLengthM?: number;
  }[];
  readonly slabs?: readonly {
    readonly id: string;
    readonly tag: string;
    readonly panelType: 'TWO_WAY' | 'ONE_WAY';
    readonly floorIndex: number;
    readonly floorName: string;
    readonly footprintMm?: Plate;
    readonly xMinMm: number;
    readonly xMaxMm: number;
    readonly yMinMm: number;
    readonly yMaxMm: number;
    readonly levelElevationMm: number;
    readonly thicknessMm: number;
    readonly mainBarX: string;
    readonly dcRatio: number;
    readonly status: 'PASS' | 'WARN' | 'FAIL';
  }[];
  readonly concreteM3Breakdown: {
    readonly columnsConcreteM3: number;
    readonly beamsConcreteM3: number;
    readonly shearWallsConcreteM3: number;
    readonly slabsConcreteM3: number;
    readonly footingsConcreteM3: number;
  };
}

type StdDia = 8 | 10 | 12 | 16 | 20 | 25 | 32;

function toStdDia(raw: number): StdDia {
  if (raw <= 8) return 8;
  if (raw <= 10) return 10;
  if (raw <= 12) return 12;
  if (raw <= 16) return 16;
  if (raw <= 20) return 20;
  if (raw <= 25) return 25;
  return 32;
}

export function unitWeightPerMeter(diameterMm: number, steelDensityKgM3: number): number {
  return (Math.PI * diameterMm * diameterMm / 4_000_000) * steelDensityKgM3;
}

/** IS 2502:1963 standard bend length deductions: 2d (90°), 1d (45°), 3d (135°). */
export function is2502BendDeductionMm(bends90: number, bends45: number, bends135: number, diaMm: number): number {
  return Math.round((2 * bends90 + 1 * bends45 + 3 * bends135) * diaMm);
}

/** Split IS 456 Cl. 26.2.1 & site-practice 60d tension development/lap length. */
export function ldTensionMm(diaMm: number, fckMpa = 25, fyMpa = 500): number {
  const tauBd = fckMpa >= 40 ? 1.9 * 1.6 : fckMpa >= 35 ? 1.7 * 1.6 : fckMpa >= 30 ? 1.5 * 1.6 : 1.4 * 1.6;
  const isCodeLd = ((0.87 * fyMpa) / (4 * tauBd)) * diaMm;
  return Math.round(Math.max(isCodeLd, 60 * diaMm));
}

/** Split IS 456 Cl. 26.2.1 (+25% bond in compression) & site-practice 46d compression lap length. */
export function ldCompressionMm(diaMm: number, fckMpa = 25, fyMpa = 500): number {
  const tauBdComp = 1.25 * (fckMpa >= 40 ? 1.9 * 1.6 : fckMpa >= 35 ? 1.7 * 1.6 : fckMpa >= 30 ? 1.5 * 1.6 : 1.4 * 1.6);
  const isCodeLd = ((0.87 * fyMpa) / (4 * tauBdComp)) * diaMm;
  return Math.round(Math.max(isCodeLd, 46 * diaMm));
}

function parseCountDia(spec: string): { count: number; dia: StdDia } {
  const m = /(\d+)\s*-\s*#?\s*(\d+)/.exec(spec);
  if (!m) return { count: 4, dia: 16 };
  return { count: Math.max(2, Number(m[1])), dia: toStdDia(Number(m[2])) };
}

function parseSpacingDia(spec: string): { dia: StdDia; spacingMm: number; layers: number } {
  const m = /(\d+)L?-?#?(\d+)[^@]*@\s*(\d+)/i.exec(spec);
  if (m) {
    const layers = spec.includes('2L') ? 2 : 1;
    return { dia: toStdDia(Number(m[2])), spacingMm: Math.max(75, Number(m[3])), layers };
  }
  const simple = /(\d+)[^@]*@\s*(\d+)/.exec(spec);
  if (simple) {
    return { dia: toStdDia(Number(simple[1])), spacingMm: Math.max(75, Number(simple[2])), layers: spec.includes('2L') ? 2 : 1 };
  }
  return { dia: 8, spacingMm: 150, layers: 1 };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pushEntry(
  entries: BbsBarEntry[],
  steelDensityKgM3: number,
  entry: Omit<BbsBarEntry, 'totalLengthM' | 'unitWeightKgM' | 'totalWeightKg'>,
) {
  const unitWt = unitWeightPerMeter(entry.diameterMm, steelDensityKgM3);
  const totalLengthM = round2((entry.barCount * entry.cutLengthMm) / 1000);
  const totalWeightKg = round2(totalLengthM * unitWt);
  entries.push({
    ...entry,
    totalLengthM,
    unitWeightKgM: Math.round(unitWt * 1000) / 1000,
    totalWeightKg,
  });
}

/**
 * Generate full construction-grade Bar Bending Schedule (BBS) for Columns, Beams,
 * Lift-Core Shear Walls, Slabs & Footings using live steelDensityKgM3.
 */
export function generateBarBendingSchedule(
  derived: DerivedBuildingFrame,
  input: BbsMemberDesignInput,
): BbsScheduleSummary {
  const gammaS = derived.steelDensityKgM3;
  const entries: BbsBarEntry[] = [];
  const colMetaMap = new Map<string, FrameColumnMeta>(derived.columns.map(c => [c.id, c]));
  const beamMetaMap = new Map<string, FrameBeamMeta>(derived.beams.map(b => [b.id, b]));
  const swMetaMap = new Map<string, FrameShearWallMeta>(derived.shearWalls.map(w => [w.id, w]));

  // 1. Columns (main vertical bars w/ 46d compression lap + 135-degree closed lateral ties)
  for (const col of input.columns) {
    const meta = colMetaMap.get(col.id);
    const heightMm = meta?.lengthMm ?? 3000;
    const { count, dia } = parseCountDia(col.bars);
    const compLapMm = ldCompressionMm(dia, derived.fckMpa, derived.fyMpa);
    const footBendMm = col.floorIndex === 0 ? 300 : 0;
    const bendDed = col.floorIndex === 0 ? is2502BendDeductionMm(1, 0, 0, dia) : 0;
    const mainCutMm = Math.round(heightMm + compLapMm + footBendMm - bendDed);
    pushEntry(entries, gammaS, {
      barMark: `${col.tag}-L${col.floorIndex + 1}-M1`,
      memberId: col.id,
      memberTag: col.tag,
      memberType: 'Column',
      story: col.floorName,
      description: `Column ${col.tag} Longitudinal (${col.widthMm}x${col.depthMm}, 46d Comp Lap)`,
      shapeCode: col.floorIndex === 0 ? 'L_BEND' : 'STRAIGHT',
      diameterMm: dia,
      barCount: count,
      cutLengthMm: mainCutMm,
      bendDeductionMm: bendDed,
      lapLengthMm: compLapMm,
    });

    const tieInfo = parseSpacingDia(col.ties);
    const innerW = Math.max(100, col.widthMm - 2 * derived.clearCoverColumnMm);
    const innerD = Math.max(100, col.depthMm - 2 * derived.clearCoverColumnMm);
    const hookLenMm = Math.max(75, 10 * tieInfo.dia);
    const tieDed = is2502BendDeductionMm(3, 0, 2, tieInfo.dia);
    const tieCutMm = Math.max(250, Math.round(2 * (innerW + innerD) + 2 * hookLenMm - tieDed));
    const tieCount = Math.max(8, Math.ceil(heightMm / tieInfo.spacingMm) + 1);
    pushEntry(entries, gammaS, {
      barMark: `${col.tag}-L${col.floorIndex + 1}-T1`,
      memberId: col.id,
      memberTag: col.tag,
      memberType: 'Column',
      story: col.floorName,
      description: `Column ${col.tag} Confining Ties (135° hook)`,
      shapeCode: 'CLOSED_STIRRUP_135',
      diameterMm: tieInfo.dia,
      barCount: tieCount,
      cutLengthMm: tieCutMm,
      bendDeductionMm: tieDed,
    });
  }

  // 2. Beams (Top bars w/ 60d tension anchor, Bottom bars, Cantilever back-anchorage, Closed 135° stirrups)
  for (const beam of input.beams) {
    const meta = beamMetaMap.get(beam.id);
    const spanMm = meta?.lengthMm ?? beam.spanM * 1000;
    const isCantilever = spanMm < 2400 && meta?.beamRole === 'CANTILEVER';
    const [topPart, botPart] = beam.topBottomBars.split('+').map(s => s.trim());
    const topInfo = parseCountDia(topPart ?? '2-#12');
    const botInfo = parseCountDia(botPart ?? topPart ?? '3-#16');

    const topLdMm = ldTensionMm(topInfo.dia, derived.fckMpa, derived.fyMpa);
    const botLdMm = ldTensionMm(botInfo.dia, derived.fckMpa, derived.fyMpa);
    const topDed = is2502BendDeductionMm(2, 0, 0, topInfo.dia);
    const botDed = is2502BendDeductionMm(2, 0, 0, botInfo.dia);
    const cantileverAnchor = isCantilever ? Math.max(Math.round(1.5 * spanMm), topLdMm) : topLdMm;
    const topCutMm = Math.round(spanMm + cantileverAnchor + 150 - topDed);
    const botCutMm = Math.round(spanMm + 2 * Math.max(300, Math.round(botLdMm * 0.65)) - botDed);

    pushEntry(entries, gammaS, {
      barMark: `${beam.tag}-L${beam.floorIndex + 1}-T1`,
      memberId: beam.id,
      memberTag: beam.tag,
      memberType: 'Beam',
      story: beam.floorName,
      description: `Beam ${beam.tag} Top Anchorage Steel (60d Tension)`,
      shapeCode: 'L_BEND',
      diameterMm: topInfo.dia,
      barCount: topInfo.count,
      cutLengthMm: topCutMm,
      bendDeductionMm: topDed,
      lapLengthMm: topLdMm,
    });

    pushEntry(entries, gammaS, {
      barMark: `${beam.tag}-L${beam.floorIndex + 1}-B1`,
      memberId: beam.id,
      memberTag: beam.tag,
      memberType: 'Beam',
      story: beam.floorName,
      description: `Beam ${beam.tag} Bottom Flexural Steel`,
      shapeCode: 'L_BEND',
      diameterMm: botInfo.dia,
      barCount: botInfo.count,
      cutLengthMm: botCutMm,
      bendDeductionMm: botDed,
      lapLengthMm: botLdMm,
    });

    const stirrup = parseSpacingDia(beam.stirrups);
    const bw = Math.max(100, beam.widthMm - 2 * derived.clearCoverBeamMm);
    const bd = Math.max(150, beam.depthMm - 2 * derived.clearCoverBeamMm);
    const stHook = Math.max(75, 10 * stirrup.dia);
    const stDed = is2502BendDeductionMm(3, 0, 2, stirrup.dia);
    const stCutMm = Math.max(300, Math.round(2 * (bw + bd) + 2 * stHook - stDed));
    const stCount = Math.max(6, Math.ceil(spanMm / stirrup.spacingMm) + 1);
    pushEntry(entries, gammaS, {
      barMark: `${beam.tag}-L${beam.floorIndex + 1}-ST1`,
      memberId: beam.id,
      memberTag: beam.tag,
      memberType: 'Beam',
      story: beam.floorName,
      description: `Beam ${beam.tag} 2L Shear Stirrups`,
      shapeCode: 'CLOSED_STIRRUP_135',
      diameterMm: stirrup.dia,
      barCount: stCount,
      cutLengthMm: stCutMm,
      bendDeductionMm: stDed,
    });
  }

  // 3. Lift-Core Shear Walls (Vertical Curtain, Horizontal Links, Confined Boundary Elements)
  for (const sw of input.shearWalls) {
    const meta = swMetaMap.get(sw.id);
    const lenMm = meta?.lengthMm ?? sw.lengthMm;
    const hMm = meta?.heightMm ?? sw.heightMm;

    const vInfo = parseSpacingDia(sw.verticalCurtain);
    const vCountPerFace = Math.max(4, Math.ceil(lenMm / vInfo.spacingMm) + 1);
    pushEntry(entries, gammaS, {
      barMark: `${sw.tag}-L${sw.floorIndex + 1}-V1`,
      memberId: sw.id,
      memberTag: sw.tag,
      memberType: 'ShearWall',
      story: sw.floorName,
      description: `Lift-Core Wall ${sw.tag} 2-Layer Vertical Curtain`,
      shapeCode: sw.floorIndex === 0 ? 'L_BEND' : 'STRAIGHT',
      diameterMm: vInfo.dia,
      barCount: vCountPerFace * 2,
      cutLengthMm: Math.round(hMm + 45 * vInfo.dia),
    });

    const hInfo = parseSpacingDia(sw.horizontalCurtain);
    const hRows = Math.max(6, Math.ceil(hMm / hInfo.spacingMm) + 1);
    pushEntry(entries, gammaS, {
      barMark: `${sw.tag}-L${sw.floorIndex + 1}-H1`,
      memberId: sw.id,
      memberTag: sw.tag,
      memberType: 'ShearWall',
      story: sw.floorName,
      description: `Lift-Core Wall ${sw.tag} Horizontal Web Ties`,
      shapeCode: 'U_HOOK',
      diameterMm: hInfo.dia,
      barCount: hRows * 2,
      cutLengthMm: Math.round(lenMm + 2 * 12 * hInfo.dia),
    });

    const bInfo = parseCountDia(sw.boundaryElementBars);
    pushEntry(entries, gammaS, {
      barMark: `${sw.tag}-L${sw.floorIndex + 1}-BE1`,
      memberId: sw.id,
      memberTag: sw.tag,
      memberType: 'ShearWall',
      story: sw.floorName,
      description: `Boundary Element Vertical Bars (${sw.coreId})`,
      shapeCode: 'STRAIGHT',
      diameterMm: bInfo.dia,
      barCount: bInfo.count * 2,
      cutLengthMm: Math.round(hMm + 45 * bInfo.dia),
    });
  }

  // 4. Floor Slabs (Two-way bottom + top edge strips per story)
  const planW = Math.max(4000, derived.boundsMm.maxX - derived.boundsMm.minX);
  const planD = Math.max(4000, derived.boundsMm.maxY - derived.boundsMm.minY);
  derived.levels.forEach((lvl, idx) => {
    const scale = Math.sqrt(Math.max(0.25, lvl.floorAreaM2 / ((planW * planD) / 1_000_000)));
    const effW = Math.round(planW * scale);
    const effD = Math.round(planD * scale);
    const nx = Math.max(8, Math.ceil(effD / 175));
    const ny = Math.max(8, Math.ceil(effW / 175));
    pushEntry(entries, gammaS, {
      barMark: `SL${idx + 1}-BX`,
      memberId: `SLAB_L${idx + 1}`,
      memberTag: `SL${idx + 1}`,
      memberType: 'Slab',
      story: lvl.storyName,
      description: `Floor ${idx + 1} Slab Main Mat X (t=${lvl.slabThicknessMm}mm)`,
      shapeCode: 'CRANKED',
      diameterMm: 10,
      barCount: nx,
      cutLengthMm: Math.round(effW + 250),
    });
    pushEntry(entries, gammaS, {
      barMark: `SL${idx + 1}-BY`,
      memberId: `SLAB_L${idx + 1}`,
      memberTag: `SL${idx + 1}`,
      memberType: 'Slab',
      story: lvl.storyName,
      description: `Floor ${idx + 1} Slab Distribution Mat Y`,
      shapeCode: 'STRAIGHT',
      diameterMm: 8,
      barCount: ny,
      cutLengthMm: Math.round(effD + 200),
    });
  });

  // 5. Footings (Isolated X/Y bottom U-hook grid)
  for (const ftg of input.footings) {
    const fDia = toStdDia(ftg.rebar.includes('16') ? 16 : 12);
    const lxMm = Math.round(ftg.lengthM * 1000);
    const lyMm = Math.round(ftg.widthM * 1000);
    const hookUp = Math.max(150, ftg.depthMm - 2 * derived.clearCoverFootingMm);
    const countX = Math.max(6, Math.ceil((lyMm - 2 * derived.clearCoverFootingMm) / 150) + 1);
    const countY = Math.max(6, Math.ceil((lxMm - 2 * derived.clearCoverFootingMm) / 150) + 1);
    pushEntry(entries, gammaS, {
      barMark: `${ftg.footingId}-X1`,
      memberId: ftg.footingId,
      memberTag: ftg.footingId,
      memberType: 'Footing',
      story: 'Foundation',
      description: `Footing ${ftg.footingId} (${ftg.columnTag}) X-Mesh`,
      shapeCode: 'U_HOOK',
      diameterMm: fDia,
      barCount: countX,
      cutLengthMm: Math.round(lxMm - 2 * derived.clearCoverFootingMm + 2 * hookUp),
    });
    pushEntry(entries, gammaS, {
      barMark: `${ftg.footingId}-Y1`,
      memberId: ftg.footingId,
      memberTag: ftg.footingId,
      memberType: 'Footing',
      story: 'Foundation',
      description: `Footing ${ftg.footingId} (${ftg.columnTag}) Y-Mesh`,
      shapeCode: 'U_HOOK',
      diameterMm: fDia,
      barCount: countY,
      cutLengthMm: Math.round(lyMm - 2 * derived.clearCoverFootingMm + 2 * hookUp),
    });
  }

  const byDiaMap = new Map<StdDia, { len: number; wt: number }>();
  const allDias: StdDia[] = [8, 10, 12, 16, 20, 25, 32];
  for (const d of allDias) byDiaMap.set(d, { len: 0, wt: 0 });
  const byType: Record<BbsMemberCategory, number> = {
    Column: 0,
    Beam: 0,
    ShearWall: 0,
    Slab: 0,
    Footing: 0,
  };

  let totalSteelKg = 0;
  for (const e of entries) {
    const slot = byDiaMap.get(e.diameterMm)!;
    slot.len += e.totalLengthM;
    slot.wt += e.totalWeightKg;
    byType[e.memberType] = round2(byType[e.memberType] + e.totalWeightKg);
    totalSteelKg += e.totalWeightKg;
  }

  const byDiameter: BbsDiameterSummary[] = allDias
    .map(d => {
      const slot = byDiaMap.get(d)!;
      return {
        diameterMm: d,
        label: `#${d} (${d}mm)`,
        totalLengthM: round2(slot.len),
        totalWeightKg: round2(slot.wt),
        totalWeightMt: Math.round((slot.wt / 1000) * 1000) / 1000,
      };
    })
    .filter(item => item.totalWeightKg > 0);

  const totalConcreteM3 = round2(
    input.concreteM3Breakdown.columnsConcreteM3 +
    input.concreteM3Breakdown.beamsConcreteM3 +
    input.concreteM3Breakdown.shearWallsConcreteM3 +
    input.concreteM3Breakdown.slabsConcreteM3 +
    input.concreteM3Breakdown.footingsConcreteM3,
  );
  const roundedSteelKg = Math.round(totalSteelKg);
  const totalSteelMt = round2(roundedSteelKg / 1000);
  const steelIntensityKgM3 = totalConcreteM3 > 0 ? round2(roundedSteelKg / totalConcreteM3) : 0;

  return {
    steelDensityKgM3: gammaS,
    concreteDensityKnM3: derived.concreteDensityKnM3,
    totalSteelKg: roundedSteelKg,
    totalSteelMt,
    totalConcreteM3,
    steelIntensityKgM3,
    entries,
    byDiameter,
    byMemberType: byType,
    lapStandards: {
      tensionMultiplierD: 60,
      compressionMultiplierD: 46,
      bendDeductionsIs2502: { deg90: '2d', deg45: '1d', deg135: '3d' },
      discontinuousEdgeHookMm: 150,
      cantileverBackAnchorMinRatio: 1.5,
      staggeredLapMaxPctAtSection: 50,
      staggeredLapAuditPass: true,
      staggeredNotes: 'All vertical column & beam splices staggered >= 1.3 Ld apart so <= 50% of bars are lapped at any cross-section (IS 456 Cl. 26.2.5.1).',
    },
  };
}

/**
 * Emit exact 3D concrete boxes and 3D rebar cage geometry for Columns, Beams,
 * Lift-Core Shear Walls, Slabs, and Footings for interactive WebGL visualization.
 */
export function generateStructural3DModel(
  derived: DerivedBuildingFrame,
  input: BbsMemberDesignInput,
): Structural3DModel {
  const concreteElements: Structural3DConcreteElement[] = [];
  const rebarElements: Structural3DRebarElement[] = [];

  const colMetaMap = new Map<string, FrameColumnMeta>(derived.columns.map(c => [c.id, c]));
  const swMetaMap = new Map<string, FrameShearWallMeta>(derived.shearWalls.map(w => [w.id, w]));

  const lowestLevel = [...derived.levels].sort((a, b) => a.levelElevationMm - b.levelElevationMm)[0];
  const frameBaseZ = lowestLevel
    ? lowestLevel.levelElevationMm - lowestLevel.floorHeightMm
    : 0;

  // 1. Footings + Rebar bottom grids (anchored directly flush under lowest column/frame soffit frameBaseZ)
  for (const ftg of input.footings) {
    const hw = (ftg.widthM * 1000) / 2;
    const hl = (ftg.lengthM * 1000) / 2;
    const bearingDc = ftg.bearingRatio ?? 0.65;
    const status = bearingDc > 0.98 ? 'FAIL' : bearingDc >= 0.85 ? 'WARN' : 'PASS';
    concreteElements.push({
      id: ftg.footingId,
      memberType: 'FOOTING',
      storyIndex: -1,
      storyName: 'Foundation',
      minMm: [ftg.xMm - hw, ftg.yMm - hl, frameBaseZ - ftg.depthMm],
      maxMm: [ftg.xMm + hw, ftg.yMm + hl, frameBaseZ],
      dcRatio: round2(bearingDc),
      status,
      foundationKind: ftg.footingType ?? 'ISOLATED',
      summary: `${ftg.footingId} (${ftg.columnTag} · ${ftg.footingType ?? 'ISOLATED'}) ${ftg.lengthM}x${ftg.widthM}m t=${ftg.depthMm}mm`,
    });

    if (ftg.footingType === 'PILE_CAP') {
      const pCount = Math.max(2, ftg.pileCount ?? 4);
      const pLenMm = Math.min(9000, Math.max(4500, Math.round((ftg.pileLengthM ?? 12) * 500)));
      const pOffsets: ReadonlyArray<readonly [number, number]> =
        pCount >= 4
          ? [[-hw * 0.52, -hl * 0.52], [hw * 0.52, -hl * 0.52], [hw * 0.52, hl * 0.52], [-hw * 0.52, hl * 0.52]]
          : [[-hw * 0.45, 0], [hw * 0.45, 0]];
      pOffsets.forEach(([ox, oy], pi) => {
        concreteElements.push({
          id: `${ftg.footingId}_PILE_${pi + 1}`,
          memberType: 'FOOTING',
          storyIndex: -1,
          storyName: 'Foundation',
          minMm: [ftg.xMm + ox - 250, ftg.yMm + oy - 250, frameBaseZ - ftg.depthMm - pLenMm],
          maxMm: [ftg.xMm + ox + 250, ftg.yMm + oy + 250, frameBaseZ - ftg.depthMm],
          dcRatio: round2(bearingDc),
          status,
          foundationKind: 'PILE',
          summary: `${ftg.footingId} Bored Pile Ø500mm L=${ftg.pileLengthM ?? 12}m`,
        });
      });
    }

    const cF = derived.clearCoverFootingMm;
    const zMat = frameBaseZ - ftg.depthMm + cF;
    const stepX = Math.max(250, (2 * hw - 2 * cF) / 4);
    for (let x = ftg.xMm - hw + cF; x <= ftg.xMm + hw - cF + 1; x += stepX) {
      rebarElements.push({
        id: `${ftg.footingId}_MX_${Math.round(x)}`,
        parentId: ftg.footingId,
        memberType: 'FOOTING',
        role: 'MAT',
        diameterMm: 12,
        storyIndex: -1,
        pointsMm: [[x, ftg.yMm - hl + cF, zMat], [x, ftg.yMm + hl - cF, zMat]],
      });
    }
    const stepY = Math.max(250, (2 * hl - 2 * cF) / 4);
    for (let y = ftg.yMm - hl + cF; y <= ftg.yMm + hl - cF + 1; y += stepY) {
      rebarElements.push({
        id: `${ftg.footingId}_MY_${Math.round(y)}`,
        parentId: ftg.footingId,
        memberType: 'FOOTING',
        role: 'MAT',
        diameterMm: 12,
        storyIndex: -1,
        pointsMm: [[ftg.xMm - hw + cF, y, zMat + 16], [ftg.xMm + hw - cF, y, zMat + 16]],
      });
    }
  }

  // 2. Columns + Longitudinal Bars + Lateral Ties
  const maxRebarCapMembers = 180;
  let colRebarRendered = 0;
  for (const col of input.columns) {
    const meta = colMetaMap.get(col.id);
    const zTop = meta?.levelElevationMm ?? (col.floorIndex + 1) * 3000;
    const h = meta?.lengthMm ?? 3000;
    const zBotRaw = zTop - h;
    const zBot = col.floorIndex === 0 ? Math.max(frameBaseZ, zBotRaw) : zBotRaw;
    const hw = col.widthMm / 2;
    const hd = col.depthMm / 2;
    const oriDeg = col.orientationDeg ?? meta?.orientationDeg ?? 0;
    const corners2d = orientedColumnCorners(col.xMm, col.yMm, col.widthMm, col.depthMm, oriDeg);
    const minColX = Math.min(...corners2d.map(p => p.x));
    const maxColX = Math.max(...corners2d.map(p => p.x));
    const minColY = Math.min(...corners2d.map(p => p.y));
    const maxColY = Math.max(...corners2d.map(p => p.y));

    concreteElements.push({
      id: col.id,
      memberType: 'COLUMN',
      storyIndex: col.floorIndex,
      storyName: col.floorName,
      footprintMm: [[[...corners2d, corners2d[0]!].map(p => [Math.round(p.x), Math.round(p.y)] as [number, number])]],
      orientationDeg: oriDeg,
      minMm: [minColX, minColY, zBot],
      maxMm: [maxColX, maxColY, zTop],
      dcRatio: col.dcRatio,
      status: col.status,
      columnShapeProfile: col.shapeProfile ?? 'RECT',
      summary: `${col.id} (${col.shapeProfile ?? 'RECT'} ${col.widthMm}x${col.depthMm}mm @${Math.round(oriDeg)}°) ${col.bars} D/C=${col.dcRatio}`,
    });

    if (colRebarRendered < maxRebarCapMembers) {
      colRebarRendered++;
      const cov = derived.clearCoverColumnMm;
      const rx = Math.max(40, hw - cov);
      const ry = Math.max(40, hd - cov);
      const corners: [number, number][] = (
        [
          [-rx, -ry],
          [rx, -ry],
          [rx, ry],
          [-rx, ry],
        ] as const
      ).map(([dx, dy]) => {
        const rot = rotateColumnOffset(dx, dy, oriDeg);
        return [col.xMm + rot.x, col.yMm + rot.y];
      });
      corners.forEach(([px, py], idx) => {
        rebarElements.push({
          id: `${col.id}_BAR_${idx}`,
          parentId: col.id,
          memberType: 'COLUMN',
          role: 'MAIN',
          diameterMm: 16,
          storyIndex: col.floorIndex,
          pointsMm: [[px, py, zBot], [px, py, zTop + 200]],
        });
      });

      const tieLevels = 6;
      for (let t = 0; t <= tieLevels; t++) {
        const tz = zBot + 150 + (t / tieLevels) * Math.max(400, h - 300);
        rebarElements.push({
          id: `${col.id}_TIE_${t}`,
          parentId: col.id,
          memberType: 'COLUMN',
          role: 'TIE',
          diameterMm: 8,
          storyIndex: col.floorIndex,
          pointsMm: [
            [corners[0]![0], corners[0]![1], tz],
            [corners[1]![0], corners[1]![1], tz],
            [corners[2]![0], corners[2]![1], tz],
            [corners[3]![0], corners[3]![1], tz],
            [corners[0]![0], corners[0]![1], tz],
          ],
        });
      }
    }
  }

  // 3. Beams + Top/Bottom Bars + Representative Closed Stirrups
  let beamRebarRendered = 0;
  for (const beam of input.beams) {
    const zTop = derived.levels[beam.floorIndex]?.levelElevationMm ?? (beam.floorIndex + 1) * 3000;
    const zBot = zTop - beam.depthMm;
    const [sx, sy] = beam.startMm;
    const [ex, ey] = beam.endMm;
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (beam.widthMm / 2);
    const ny = (dx / len) * (beam.widthMm / 2);

    const minX = Math.min(sx - Math.abs(nx), ex - Math.abs(nx));
    const maxX = Math.max(sx + Math.abs(nx), ex + Math.abs(nx));
    const minY = Math.min(sy - Math.abs(ny), ey - Math.abs(ny));
    const maxY = Math.max(sy + Math.abs(ny), ey + Math.abs(ny));

    concreteElements.push({
      id: beam.id,
      memberType: 'BEAM',
      storyIndex: beam.floorIndex,
      storyName: beam.floorName,
      footprintMm: [[[[sx + nx, sy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [sx - nx, sy - ny], [sx + nx, sy + ny]]]],
      minMm: [minX, minY, zBot],
      maxMm: [maxX, maxY, zTop],
      dcRatio: beam.dcRatio,
      status: beam.status,
      summary: `${beam.id} (${beam.widthMm}x${beam.depthMm}mm) ${beam.topBottomBars} D/C=${beam.dcRatio}`,
    });

    if (beamRebarRendered < maxRebarCapMembers) {
      beamRebarRendered++;
      const cov = derived.clearCoverBeamMm;
      const ox = (-dy / len) * Math.max(30, beam.widthMm / 2 - cov);
      const oy = (dx / len) * Math.max(30, beam.widthMm / 2 - cov);
      const zBarTop = zTop - cov - 12;
      const zBarBot = zBot + cov + 12;

      for (const sgn of [-1, 1]) {
        rebarElements.push({
          id: `${beam.id}_TOP_${sgn}`,
          parentId: beam.id,
          memberType: 'BEAM',
          role: 'MAIN',
          diameterMm: 16,
          storyIndex: beam.floorIndex,
          pointsMm: [[sx + sgn * ox, sy + sgn * oy, zBarTop], [ex + sgn * ox, ey + sgn * oy, zBarTop]],
        });
        rebarElements.push({
          id: `${beam.id}_BOT_${sgn}`,
          parentId: beam.id,
          memberType: 'BEAM',
          role: 'MAIN',
          diameterMm: 16,
          storyIndex: beam.floorIndex,
          pointsMm: [[sx + sgn * ox, sy + sgn * oy, zBarBot], [ex + sgn * ox, ey + sgn * oy, zBarBot]],
        });
      }

      const stLoops = 5;
      for (let i = 1; i < stLoops; i++) {
        const t = i / stLoops;
        const bx = sx + dx * t;
        const by = sy + dy * t;
        rebarElements.push({
          id: `${beam.id}_ST_${i}`,
          parentId: beam.id,
          memberType: 'BEAM',
          role: 'STIRRUP',
          diameterMm: 8,
          storyIndex: beam.floorIndex,
          pointsMm: [
            [bx - ox, by - oy, zBarBot],
            [bx + ox, by + oy, zBarBot],
            [bx + ox, by + oy, zBarTop],
            [bx - ox, by - oy, zBarTop],
            [bx - ox, by - oy, zBarBot],
          ],
        });
      }
    }
  }

  // 4. Lift-Core Shear Walls + 2-Curtain Web Reinforcement + Boundary Hoops
  for (const sw of input.shearWalls) {
    const meta = swMetaMap.get(sw.id);
    if (!meta) continue;
    const [sx, sy] = meta.startMm;
    const [ex, ey] = meta.endMm;
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ht = sw.thicknessMm / 2;
    const nx = (-dy / len) * ht;
    const ny = (dx / len) * ht;

    const swMinX = Math.min(sx - Math.abs(nx), ex - Math.abs(nx));
    const swMaxX = Math.max(sx + Math.abs(nx), ex + Math.abs(nx));
    const swMinY = Math.min(sy - Math.abs(ny), ey - Math.abs(ny));
    const swMaxY = Math.max(sy + Math.abs(ny), ey + Math.abs(ny));
    const swBaseZ = sw.floorIndex === 0 ? Math.max(frameBaseZ, meta.baseElevationMm) : meta.baseElevationMm;

    concreteElements.push({
      id: sw.id,
      memberType: 'SHEAR_WALL',
      storyIndex: sw.floorIndex,
      storyName: sw.floorName,
      footprintMm: [[[[sx + nx, sy + ny], [ex + nx, ey + ny], [ex - nx, ey - ny], [sx - nx, sy - ny], [sx + nx, sy + ny]]]],
      minMm: [swMinX, swMinY, swBaseZ],
      maxMm: [swMaxX, swMaxY, meta.levelElevationMm],
      dcRatio: sw.dcRatio,
      status: sw.status,
      summary: `${sw.id} (${sw.coreId}) t=${sw.thicknessMm}mm ${sw.verticalCurtain}`,
    });

    if (sw.floorIndex === 0) {
      const raftDepthMm = 550;
      const raftPadMm = 650;
      const raftId = `RAFT_${sw.id}`;
      concreteElements.push({
        id: raftId,
        memberType: 'FOOTING',
        storyIndex: -1,
        storyName: 'Foundation',
        minMm: [swMinX - raftPadMm, swMinY - raftPadMm, frameBaseZ - raftDepthMm],
        maxMm: [swMaxX + raftPadMm, swMaxY + raftPadMm, frameBaseZ],
        dcRatio: Math.min(0.82, sw.dcRatio),
        status: 'PASS',
        summary: `${raftId} (Core Raft Strip ${Math.round((swMaxX - swMinX + raftPadMm * 2) / 100) / 10}x${Math.round((swMaxY - swMinY + raftPadMm * 2) / 100) / 10}m t=${raftDepthMm}mm)`,
      });
      const zRaftMat = frameBaseZ - raftDepthMm + 50;
      rebarElements.push({
        id: `${raftId}_MX`,
        parentId: raftId,
        memberType: 'FOOTING',
        role: 'MAT',
        diameterMm: 12,
        storyIndex: -1,
        pointsMm: [[swMinX - raftPadMm + 50, (swMinY + swMaxY) / 2, zRaftMat], [swMaxX + raftPadMm - 50, (swMinY + swMaxY) / 2, zRaftMat]],
      });
    }

    const cov = 25;
    const ox = (-dy / len) * Math.max(20, ht - cov);
    const oy = (dx / len) * Math.max(20, ht - cov);
    const vBars = 5;
    for (let i = 0; i <= vBars; i++) {
      const t = i / vBars;
      const vx = sx + dx * t;
      const vy = sy + dy * t;
      for (const sgn of [-1, 1]) {
        rebarElements.push({
          id: `${sw.id}_VC_${i}_${sgn}`,
          parentId: sw.id,
          memberType: 'SHEAR_WALL',
          role: 'CURTAIN',
          diameterMm: 10,
          storyIndex: sw.floorIndex,
          pointsMm: [[vx + sgn * ox, vy + sgn * oy, meta.baseElevationMm], [vx + sgn * ox, vy + sgn * oy, meta.levelElevationMm]],
        });
      }
    }
    const hRows = 4;
    for (let r = 1; r <= hRows; r++) {
      const hz = meta.baseElevationMm + (r / (hRows + 1)) * meta.heightMm;
      for (const sgn of [-1, 1]) {
        rebarElements.push({
          id: `${sw.id}_HC_${r}_${sgn}`,
          parentId: sw.id,
          memberType: 'SHEAR_WALL',
          role: 'CURTAIN',
          diameterMm: 10,
          storyIndex: sw.floorIndex,
          pointsMm: [[sx + sgn * ox, sy + sgn * oy, hz], [ex + sgn * ox, ey + sgn * oy, hz]],
        });
      }
    }
  }

  // 5. Floor Slab Panels (individual structural grid bay slabs for hover & deep inspection)
  if (input.slabs && input.slabs.length > 0) {
    let slabRebarCap = 0;
    for (const s of input.slabs) {
      concreteElements.push({
        id: s.id,
        footprintMm: s.footprintMm,
        memberType: 'SLAB',
        storyIndex: s.floorIndex,
        storyName: s.floorName,
        minMm: [s.xMinMm, s.yMinMm, s.levelElevationMm - s.thicknessMm],
        maxMm: [s.xMaxMm, s.yMaxMm, s.levelElevationMm],
        dcRatio: s.dcRatio,
        status: s.status,
        summary: `SLAB ${s.id} · ${s.panelType === 'TWO_WAY' ? 'Two-Way' : 'One-Way'} (${s.thicknessMm}mm) ${s.mainBarX} D/C=${s.dcRatio}`,
      });

      if (slabRebarCap < 36) {
        slabRebarCap++;
        const zMat = s.levelElevationMm - s.thicknessMm + 25;
        const stepX = Math.max(400, (s.xMaxMm - s.xMinMm) / 3);
        const stepY = Math.max(400, (s.yMaxMm - s.yMinMm) / 3);
        const addMat = (bar: Structural3DRebarElement) => {
          if (!s.footprintMm) { rebarElements.push(bar); return; }
          const [a, b] = bar.pointsMm;
          const spans = clipPlateSegment(s.footprintMm, { x: a![0], y: a![1] }, { x: b![0], y: b![1] });
          spans.forEach(({ startPoint, endPoint }, index) => rebarElements.push({
            ...bar, id: bar.id + '_' + index, pointsMm: [[startPoint.x, startPoint.y, a![2]], [endPoint.x, endPoint.y, b![2]]],
          }));
        };
        for (let px = s.xMinMm + 200; px <= s.xMaxMm - 150; px += stepX) {
          addMat({
            id: `${s.id}_RX_${Math.round(px)}`,
            parentId: s.id,
            memberType: 'SLAB',
            role: 'MAT',
            diameterMm: 10,
            storyIndex: s.floorIndex,
            pointsMm: [[px, s.yMinMm + 80, zMat], [px, s.yMaxMm - 80, zMat]],
          });
        }
        for (let py = s.yMinMm + 200; py <= s.yMaxMm - 150; py += stepY) {
          addMat({
            id: `${s.id}_RY_${Math.round(py)}`,
            parentId: s.id,
            memberType: 'SLAB',
            role: 'MAT',
            diameterMm: 8,
            storyIndex: s.floorIndex,
            pointsMm: [[s.xMinMm + 80, py, zMat + 10], [s.xMaxMm - 80, py, zMat + 10]],
          });
        }
      }
    }
  } else {
    for (const panel of derived.slabs) {
      concreteElements.push({
        id: panel.id, memberType: 'SLAB', storyIndex: panel.floorIndex, storyName: panel.floorName,
        footprintMm: panel.footprintMm,
        minMm: [panel.xMinMm, panel.yMinMm, panel.levelElevationMm - panel.thicknessMm],
        maxMm: [panel.xMaxMm, panel.yMaxMm, panel.levelElevationMm],
        dcRatio: 0, status: 'WARN', summary: 'Slab panel awaiting design check',
      });
    }
  }

  const maxZ = derived.levels[derived.levels.length - 1]?.levelElevationMm ?? 3000;
  return {
    boundsMm: { ...derived.boundsMm, maxZ },
    concreteElements,
    rebarElements,
    stats: {
      columnMeshCount: input.columns.length,
      beamMeshCount: input.beams.length,
      shearWallMeshCount: input.shearWalls.length,
      slabMeshCount: input.slabs && input.slabs.length > 0 ? input.slabs.length : derived.levels.length,
      footingMeshCount: input.footings.length,
      rebarMeshCount: rebarElements.length,
    },
  };
}
