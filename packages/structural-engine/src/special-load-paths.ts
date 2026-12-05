import type { ColumnDesignResult, BeamDesignResult } from './code-checks.js';
import type { DerivedBuildingFrame } from './building-to-frame.js';

export interface StaircaseZBeamDesign {
  readonly beamTag: string;
  readonly spanHorizontalMm: number;
  readonly flightRiseMm: number;
  readonly crankAngleDeg: number;
  readonly widthMm: number;
  readonly waistDepthMm: number;
  readonly momentKneeKnM: number;
  readonly shearKneeKn: number;
  readonly bottomMainBars: string;
  readonly topMainBars: string;
  readonly kneeLoopAnchorageMm: number;
  readonly stirrupAtKneeSpec: string;
  readonly stirrupMidspanSpec: string;
  readonly dcRatio: number;
  readonly status: 'PASS' | 'WARN' | 'FAIL';
  readonly elevationProfileMm: readonly (readonly [number, number])[];
  readonly engineeringNotes: readonly string[];
}

export interface FoldedStaircaseDesign {
  readonly flightTag: string;
  readonly spanMm: number;
  readonly waistThicknessMm: number;
  readonly riserMm: number;
  readonly treadMm: number;
  readonly mainLongitudinalSteel: string;
  readonly distributionSteel: string;
  readonly foldedStepStirrupSpec: string;
  readonly anchorageIntoSupportMm: number;
  readonly momentKnMPerM: number;
  readonly shearDc: number;
  readonly status: 'PASS' | 'WARN' | 'FAIL';
}

export interface FloatingColumnTransferDesign {
  readonly floatingColumnId: string;
  readonly columnTag: string;
  readonly startFloorIndex: number;
  readonly floorName: string;
  readonly irregularityClause: 'IS_1893_2016_TABLE_6_VERTICAL_IRREGULARITY';
  readonly seismicAmplificationFactor: 2.5;
  readonly unamplifiedAxialKn: number;
  readonly amplifiedTransferLoadKn: number;
  readonly supportingTransferBeamId: string;
  readonly amplifiedTransferMomentKnM: number;
  readonly amplifiedTransferShearKn: number;
  readonly hangerStirrupSpec: string;
  readonly hangerStirrupCountEachSide: number;
  readonly status: 'PASS' | 'WARN' | 'FAIL';
}

export interface SpecialLoadPathsSummary {
  readonly staircaseZBeam: StaircaseZBeamDesign;
  readonly foldedStaircase: FoldedStaircaseDesign;
  readonly floatingColumns: readonly FloatingColumnTransferDesign[];
  readonly hasFloatingColumnIrregularity: boolean;
  readonly summaryNotes: readonly string[];
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Design cranked Z-beam stair stringer / landing beam (generalized from ANDHARE Z-BEAM practice + SP 34 / IS 13920).
 * Ensures continuous knee bar overlap >= 60d into the compression face so re-entrant tensile bars never straighten out.
 */
export function designStaircaseZBeam(input: {
  readonly flightRiseMm: number;
  readonly landingSpanMm?: number;
  readonly widthMm?: number;
  readonly waistDepthMm?: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly liveLoadKnM2?: number;
}): StaircaseZBeamDesign {
  const b = Math.max(230, input.widthMm ?? 230);
  const D = Math.max(380, input.waistDepthMm ?? 450);
  const riseMm = Math.max(1200, input.flightRiseMm);
  const runMm = Math.max(2400, Math.round(riseMm * 1.45));
  const landingMm = Math.max(1000, input.landingSpanMm ?? 1200);
  const totalHorizMm = landingMm + runMm + landingMm;
  const crankAngleDeg = r1((Math.atan2(riseMm, runMm) * 180) / Math.PI);

  const spanM = totalHorizMm / 1000;
  const selfKnM = (b / 1000) * (D / 1000) * 25;
  const tribFlightKnM = 1.3 * (0.20 * 25 + 1.5 + (input.liveLoadKnM2 ?? 3.0));
  const wuKnM = 1.5 * (selfKnM + tribFlightKnM);

  const momentKneeKnM = r1((wuKnM * spanM * spanM) / 9);
  const shearKneeKn = r1(0.55 * wuKnM * spanM);
  const dEff = D - 30 - 8 - 10;

  const astReq = Math.max(
    (0.85 * b * dEff) / input.fyMpa,
    (momentKneeKnM * 1_000_000) / (0.87 * input.fyMpa * 0.85 * dEff),
  );
  const barDia = astReq > 900 ? 20 : astReq > 450 ? 16 : 12;
  const barArea = (Math.PI * barDia * barDia) / 4;
  const botCount = Math.max(3, Math.min(5, Math.ceil(astReq / barArea)));
  const topCount = Math.max(2, Math.ceil(botCount * 0.65));

  const kneeLoopAnchorageMm = 60 * barDia;
  const muCap = (0.87 * input.fyMpa * botCount * barArea * 0.85 * dEff) / 1_000_000;
  const vuCap = ((0.62 * Math.sqrt(Math.min(40, input.fckMpa))) * b * dEff) / 1000;
  const dcRatio = r3(Math.max(momentKneeKnM / Math.max(1, muCap), shearKneeKn / Math.max(1, vuCap)));

  return {
    beamTag: 'ZB1_STAIR',
    spanHorizontalMm: totalHorizMm,
    flightRiseMm: riseMm,
    crankAngleDeg,
    widthMm: b,
    waistDepthMm: D,
    momentKneeKnM,
    shearKneeKn,
    bottomMainBars: `${botCount}-T${barDia} Cont. w/ straight cross-lap >= ${kneeLoopAnchorageMm}mm at both knees`,
    topMainBars: `${topCount}-T${barDia} + 2-T12 Top Cranks across kink joints`,
    kneeLoopAnchorageMm,
    stirrupAtKneeSpec: `T8 2L Closed @ 75 c/c over 1.5D (${Math.round(1.5 * D)}mm each side of bend)`,
    stirrupMidspanSpec: 'T8 2L @ 150 c/c',
    dcRatio,
    status: dcRatio <= 0.90 ? 'PASS' : dcRatio <= 1.0 ? 'WARN' : 'FAIL',
    elevationProfileMm: [
      [0, 0],
      [landingMm, 0],
      [landingMm + runMm, riseMm],
      [totalHorizMm, riseMm],
    ],
    engineeringNotes: [
      `Re-entrant kink joint Rule (SP 34 Ch. 8): extend bottom & top flexural bars straight past knee bend by >= 60d (${kneeLoopAnchorageMm} mm) — NEVER bend tension bar tightly around concave corner.`,
      'Provide radial/diagonal bursting stirrups T8 @ 75 c/c across inclined waist-to-landing intersection.',
    ],
  };
}

/**
 * Design folded-plate / stepped staircase flight with twin-leg closed folding stirrups.
 */
export function designFoldedStaircase(input: {
  readonly spanMm: number;
  readonly riserMm?: number;
  readonly treadMm?: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly liveLoadKnM2?: number;
}): FoldedStaircaseDesign {
  const riserMm = input.riserMm ?? 160;
  const treadMm = input.treadMm ?? 275;
  const waistThicknessMm = Math.max(150, Math.min(250, Math.ceil((input.spanMm / 22) / 10) * 10));
  const dlSlopeKnM2 = (waistThicknessMm / 1000) * 25 * Math.hypot(riserMm, treadMm) / treadMm + 1.5;
  const wu = 1.5 * (dlSlopeKnM2 + (input.liveLoadKnM2 ?? 3.0));
  const spanM = input.spanMm / 1000;
  const momentKnMPerM = r1((wu * spanM * spanM) / 8);
  const vuKn = 0.5 * wu * spanM;
  const dEff = waistThicknessMm - 20 - 6;
  const shearCapKn = (0.36 * Math.sqrt(Math.min(40, input.fckMpa)) * 1000 * dEff) / 1000;
  const shearDc = r3(vuKn / Math.max(1, shearCapKn));
  const astReq = (momentKnMPerM * 1_000_000) / (0.87 * input.fyMpa * 0.85 * dEff);
  const mainDia = astReq > 820 ? 16 : 12;
  const mainArea = (Math.PI * mainDia * mainDia) / 4;
  const pitch = Math.max(100, Math.min(150, Math.floor(((1000 * mainArea) / Math.max(250, astReq)) / 25) * 25));

  return {
    flightTag: 'FS1_FOLDED',
    spanMm: input.spanMm,
    waistThicknessMm,
    riserMm,
    treadMm,
    mainLongitudinalSteel: `T${mainDia} @ ${pitch} c/c Top & Bottom (cranked across tread/riser folds)`,
    distributionSteel: 'T8 @ 200 c/c transverse',
    foldedStepStirrupSpec: 'T8 2L Closed Step-Loop Stirrups @ 150 c/c along fold ribs',
    anchorageIntoSupportMm: 60 * mainDia,
    momentKnMPerM,
    shearDc,
    status: shearDc <= 0.85 ? 'PASS' : shearDc <= 1.0 ? 'WARN' : 'FAIL',
  };
}

/**
 * Detect floating / planted columns lacking continuous column support to foundation,
 * flag IS 1893 Table 6 Vertical Irregularity, and design 2.5x amplified transfer beam + hanger stirrups.
 */
export function detectFloatingColumnsAndAmplify(input: {
  readonly derived: DerivedBuildingFrame;
  readonly columns: readonly ColumnDesignResult[];
  readonly beams: readonly BeamDesignResult[];
  readonly syntheticFloatingColumns?: readonly {
    readonly columnId: string;
    readonly columnTag: string;
    readonly floorIndex: number;
    readonly axialPuKn: number;
    readonly supportingBeamId?: string;
  }[];
}): FloatingColumnTransferDesign[] {
  const { derived, columns, beams } = input;
  const colByFloorAndGrid = new Set(derived.columns.map(c => `${c.floorIndex}:${c.columnGridIndex}`));
  const results: FloatingColumnTransferDesign[] = [];

  for (const colMeta of derived.columns) {
    if (colMeta.floorIndex === 0) continue;
    const hasSupportBelow = colByFloorAndGrid.has(`${colMeta.floorIndex - 1}:${colMeta.columnGridIndex}`);
    if (hasSupportBelow) continue;

    const colDesign = columns.find(c => c.id === colMeta.id);
    const puKn = colDesign?.puKn ?? 450;
    const transferBeam = beams
      .filter(b => b.floorIndex === colMeta.floorIndex - 1)
      .sort((a, c) => a.spanM - c.spanM)[0];
    const amplifiedLoad = r1(2.5 * puKn);
    const beamSpanM = transferBeam?.spanM ?? 4.5;
    const ampMu = r1((amplifiedLoad * beamSpanM) / 4);
    const ampVu = r1(amplifiedLoad * 0.65);

    const hangerReqMm2 = (amplifiedLoad * 1000) / (0.87 * derived.fyMpa);
    const legArea = (Math.PI * 10 * 10) / 4;
    const countEachSide = Math.max(3, Math.ceil(hangerReqMm2 / (4 * legArea)));

    results.push({
      floatingColumnId: colMeta.id,
      columnTag: colMeta.tag,
      startFloorIndex: colMeta.floorIndex,
      floorName: colMeta.floorName,
      irregularityClause: 'IS_1893_2016_TABLE_6_VERTICAL_IRREGULARITY',
      seismicAmplificationFactor: 2.5,
      unamplifiedAxialKn: r1(puKn),
      amplifiedTransferLoadKn: amplifiedLoad,
      supportingTransferBeamId: transferBeam?.id ?? `TB_L${colMeta.floorIndex}`,
      amplifiedTransferMomentKnM: ampMu,
      amplifiedTransferShearKn: ampVu,
      hangerStirrupSpec: `${countEachSide} sets of 4L-T10 Closed Hanger Stirrups @ 75 c/c each side`,
      hangerStirrupCountEachSide: countEachSide,
      status: 'WARN',
    });
  }

  for (const syn of input.syntheticFloatingColumns ?? []) {
    const transferBeam = (syn.supportingBeamId
      ? beams.find(b => b.id === syn.supportingBeamId)
      : beams.find(b => b.floorIndex === Math.max(0, syn.floorIndex - 1))) ?? beams[0];
    const amplifiedLoad = r1(2.5 * syn.axialPuKn);
    const spanM = transferBeam?.spanM ?? 4.8;
    const ampMu = r1((amplifiedLoad * spanM) / 4);
    const ampVu = r1(amplifiedLoad * 0.65);
    const hangerReqMm2 = (amplifiedLoad * 1000) / (0.87 * derived.fyMpa);
    const legArea = (Math.PI * 10 * 10) / 4;
    const countEachSide = Math.max(3, Math.ceil(hangerReqMm2 / (4 * legArea)));

    results.push({
      floatingColumnId: syn.columnId,
      columnTag: syn.columnTag,
      startFloorIndex: syn.floorIndex,
      floorName: `Level ${syn.floorIndex + 1}`,
      irregularityClause: 'IS_1893_2016_TABLE_6_VERTICAL_IRREGULARITY',
      seismicAmplificationFactor: 2.5,
      unamplifiedAxialKn: r1(syn.axialPuKn),
      amplifiedTransferLoadKn: amplifiedLoad,
      supportingTransferBeamId: transferBeam?.id ?? `TB_L${syn.floorIndex}`,
      amplifiedTransferMomentKnM: ampMu,
      amplifiedTransferShearKn: ampVu,
      hangerStirrupSpec: `${countEachSide} sets of 4L-T10 Closed Hanger Stirrups @ 75 c/c each side`,
      hangerStirrupCountEachSide: countEachSide,
      status: 'WARN',
    });
  }

  return results;
}

export function buildSpecialLoadPathsSummary(input: {
  readonly derived: DerivedBuildingFrame;
  readonly columns: readonly ColumnDesignResult[];
  readonly beams: readonly BeamDesignResult[];
  readonly syntheticFloatingColumns?: Parameters<typeof detectFloatingColumnsAndAmplify>[0]['syntheticFloatingColumns'];
}): SpecialLoadPathsSummary {
  const flightRiseMm = Math.round((input.derived.levels[0]?.floorHeightMm ?? 3000) / 2);
  const staircaseZBeam = designStaircaseZBeam({
    flightRiseMm,
    fckMpa: input.derived.fckMpa,
    fyMpa: input.derived.fyMpa,
    liveLoadKnM2: input.derived.liveLoadKnM2,
  });
  const foldedStaircase = designFoldedStaircase({
    spanMm: Math.max(3200, Math.round(flightRiseMm * 2.1)),
    fckMpa: input.derived.fckMpa,
    fyMpa: input.derived.fyMpa,
    liveLoadKnM2: input.derived.liveLoadKnM2,
  });
  const floatingColumns = detectFloatingColumnsAndAmplify(input);
  const hasFloatingColumnIrregularity = floatingColumns.length > 0;

  return {
    staircaseZBeam,
    foldedStaircase,
    floatingColumns,
    hasFloatingColumnIrregularity,
    summaryNotes: [
      `Staircase Z-Beam ${staircaseZBeam.beamTag}: crank angle ${staircaseZBeam.crankAngleDeg} deg, ${staircaseZBeam.kneeLoopAnchorageMm}mm straight knee cross-lap (SP 34).`,
      `Folded Staircase ${foldedStaircase.flightTag}: ${foldedStaircase.waistThicknessMm}mm waist slab, ${foldedStaircase.mainLongitudinalSteel}.`,
      hasFloatingColumnIrregularity
        ? `ALERT: ${floatingColumns.length} floating column(s) detected — IS 1893 Table 6 Vertical Irregularity flagged; 2.5x seismic amplification + hanger stirrups designed.`
        : 'Column vertical load path continuous to foundation (0 floating columns).',
    ],
  };
}
