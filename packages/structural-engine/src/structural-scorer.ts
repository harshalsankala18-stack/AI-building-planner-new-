import type { Building } from '@ai-floor-planner/core';
import type { StructuralEvaluationResult } from './code-checks.js';

export type StructuralRatingGrade = 'A+' | 'A' | 'B' | 'C' | 'F';

export interface StructuralVetoGate {
  readonly id:
    | 'zero_intrusion'
    | 'bidirectional_columns'
    | 'uniform_pcc_datum'
    | 'member_strength_punching'
    | 'drift_wind_seismic'
    | 'scwb_all_joints'
    | 'no_wall_transfer_zone_iv_v'
    | 'equilibrium_and_cad_audit';
  readonly label: string;
  readonly passed: boolean;
  readonly measuredValue: string;
  readonly threshold: string;
  readonly clause: string;
}

export interface StructuralRatingPillar {
  readonly id:
    | 'arch_core_clearance'
    | 'stiffness_drift_torsion'
    | 'member_strength_ductility'
    | 'foundation_uniform_datum'
    | 'material_economy_constructability'
    | 'detailing_regional_completeness';
  readonly key: string;
  readonly label: string;
  readonly score: number;
  readonly maxScore: number;
  readonly status: 'GOOD' | 'FAIR' | 'RISK';
  readonly details: readonly string[];
}

export interface StructuralRatingScorecard {
  readonly totalScore: number;
  readonly grade: StructuralRatingGrade;
  readonly pillars: readonly StructuralRatingPillar[];
  readonly vetoGates: readonly StructuralVetoGate[];
  readonly vetoFailureCount: number;
  readonly vetoPassed: boolean;
  readonly connectivityPassed?: boolean;
  readonly readinessStatus?: 'CONSTRUCTION_READY' | 'FAILED' | 'UNVERIFIED';
  readonly blockingFailures?: readonly string[];
  readonly doorClashCount: number;
  readonly minGridSpacingMm: number;
  readonly summary: string;
}

export interface StructuralScoreOptions {
  readonly dxfAuditErrors?: number;
  readonly columnsIntrudingLifts?: number;
  readonly columnsIntrudingStairs?: number;
  readonly columnsInCourtyard?: number;
  readonly singleDirectionOnly?: boolean;
  readonly wallFlushAlignedPct?: number;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function pillarStatus(score: number, maxScore: number): 'GOOD' | 'FAIR' | 'RISK' {
  const ratio = score / Math.max(1, maxScore);
  return ratio >= 0.85 ? 'GOOD' : ratio >= 0.65 ? 'FAIR' : 'RISK';
}

function pointToSegmentDistMm(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy));
}

export function countColumnDoorWindowClashes(
  building: Building,
  evaluation: StructuralEvaluationResult,
): number {
  let clashes = 0;
  const sortedFloors = [...building.floors].sort((a, b) => a.level - b.level);
  for (const col of evaluation.columns) {
    const fl = sortedFloors[col.floorIndex];
    if (!fl) continue;
    const radiusMm = Math.max(col.widthMm, col.depthMm) / 2;
    const wallMap = new Map((fl.walls ?? []).map(w => [w.id, w]));
    const hitsOpening = (
      op: { wallId?: string; position: { x: number; y: number }; width?: number },
      widthDefault: number,
      spanFactor: number,
    ): boolean => {
      const opW = op.width || widthDefault;
      const w = op.wallId ? wallMap.get(op.wallId) : undefined;
      if (w) {
        const dx = w.endPoint.x - w.startPoint.x;
        const dy = w.endPoint.y - w.startPoint.y;
        const len = Math.hypot(dx, dy);
        if (len > 10) {
          const ux = dx / len;
          const uy = dy / len;
          const rad = ((col.orientationDeg ?? 0) * Math.PI) / 180;
          const hw = col.widthMm / 2;
          const hd = col.depthMm / 2;
          const vxX = Math.cos(rad);
          const vxY = Math.sin(rad);
          const vyX = -Math.sin(rad);
          const vyY = Math.cos(rad);
          const halfAlong = Math.abs(ux * vxX + uy * vxY) * hw + Math.abs(ux * vyX + uy * vyY) * hd;
          const halfPerp = Math.abs(-uy * vxX + ux * vxY) * hw + Math.abs(-uy * vyX + ux * vyY) * hd;
          const perp = Math.abs((col.xMm - w.startPoint.x) * uy - (col.yMm - w.startPoint.y) * ux);
          const wallHalf = (w.thickness || 230) / 2;
          if (perp > wallHalf + halfPerp * 0.65 + 40) return false;
          const alongOp = (op.position.x - w.startPoint.x) * ux + (op.position.y - w.startPoint.y) * uy;
          const alongCol = (col.xMm - w.startPoint.x) * ux + (col.yMm - w.startPoint.y) * uy;
          return Math.abs(alongCol - alongOp) < opW * 0.40 + halfAlong * 0.50;
        }
      }
      const clearDist = Math.hypot(col.xMm - op.position.x, col.yMm - op.position.y);
      return clearDist < opW * spanFactor + radiusMm * 0.4;
    };
    for (const door of fl.doors ?? []) {
      if (hitsOpening(door, 900, 0.35)) clashes++;
    }
    for (const win of fl.windows ?? []) {
      if (hitsOpening(win, 1000, 0.30)) clashes++;
    }
    for (const room of fl.rooms ?? []) {
      if (
        room.architecturalRole === 'VEHICLE_AISLE' &&
        Math.min(room.width, room.height) <= 4200 &&
        /ramp/i.test(room.name ?? '')
      ) {
        const insideX = col.xMm > room.x + 250 && col.xMm < room.x + room.width - 250;
        const insideY = col.yMm > room.y + 250 && col.yMm < room.y + room.height - 250;
        if (insideX && insideY) clashes++;
      }
    }
  }
  return clashes;
}

export function computeMinColumnGridSpacingMm(evaluation: StructuralEvaluationResult): number {
  const level0Cols = evaluation.columns.filter(c => c.floorIndex === 0);
  if (level0Cols.length < 2) return 4000;
  let minD = Infinity;
  for (let i = 0; i < level0Cols.length; i++) {
    for (let j = i + 1; j < level0Cols.length; j++) {
      const a = level0Cols[i]!;
      const b = level0Cols[j]!;
      const d = Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm);
      if (d > 50) {
        minD = Math.min(minD, d);
      }
    }
  }
  void pointToSegmentDistMm;
  return Number.isFinite(minD) ? Math.round(minD) : 4000;
}

/**
 * 6-Pillar 0-100 Structural Quality Scorecard + 8 Hard-Fail Veto Gates
 * matching INDIAN_STRUCTURAL_ENGINE_BLUEPRINT.md.
 */
export function scoreStructuralDesign(
  evaluation: StructuralEvaluationResult,
  building?: Building,
  opts: StructuralScoreOptions = {},
): StructuralRatingScorecard {
  const audit = evaluation.geometryAudit;
  const liftsIntr = opts.columnsIntrudingLifts ?? audit?.columnsIntrudingLifts ?? 0;
  const stairsIntr = opts.columnsIntrudingStairs ?? audit?.columnsIntrudingStairs ?? 0;
  const ductsIntr = audit?.columnsIntrudingDucts ?? 0;
  const courtyardIntr = opts.columnsInCourtyard ?? audit?.columnsInCourtyard ?? 0;
  const totalCoreIntrusions = liftsIntr + stairsIntr + ductsIntr + courtyardIntr;
  const wallFlushPct = opts.wallFlushAlignedPct ?? audit?.wallFlushAlignedPct ?? 100;
  const doorClashCount = building ? countColumnDoorWindowClashes(building, evaluation) : 0;
  const minGridSpacingMm = computeMinColumnGridSpacingMm(evaluation);

  // Global X/Y column stiffness split from local dimensions + orientationDeg
  const lvl0Cols = evaluation.columns.filter(c => c.floorIndex === 0);
  let sumColIxGlobal = 0;
  let sumColIyGlobal = 0;
  let rectCols = 0;
  let xDirRect = 0;
  let yDirRect = 0;
  let angledRect = 0;
  for (const col of lvl0Cols) {
    const b = col.widthMm;
    const d = col.depthMm;
    const rad = ((col.orientationDeg ?? 0) * Math.PI) / 180;
    const c2 = Math.cos(rad) ** 2;
    const s2 = Math.sin(rad) ** 2;
    const iLocalX = (d * Math.pow(b, 3)) / 12; // stiffness in local X
    const iLocalY = (b * Math.pow(d, 3)) / 12; // stiffness in local Y
    sumColIxGlobal += iLocalX * c2 + iLocalY * s2;
    sumColIyGlobal += iLocalX * s2 + iLocalY * c2;
    if (Math.abs(b - d) > 25) {
      rectCols++;
      const modDeg = ((col.orientationDeg ?? 0) % 180 + 180) % 180;
      const majorIsX = d > b ? modDeg >= 60 && modDeg <= 120 : modDeg < 30 || modDeg > 150;
      const majorIsY = d > b ? modDeg < 30 || modDeg > 150 : modDeg >= 60 && modDeg <= 120;
      if (majorIsX) xDirRect++;
      else if (majorIsY) yDirRect++;
      else angledRect++;
    }
  }
  const xStiffSharePct =
    sumColIxGlobal + sumColIyGlobal > 0
      ? (sumColIxGlobal / (sumColIxGlobal + sumColIyGlobal)) * 100
      : 50;
  const singleDirectionDetected =
    rectCols >= 4 &&
    angledRect === 0 &&
    ((xDirRect === rectCols && yDirRect === 0) || (yDirRect === rectCols && xDirRect === 0));
  const singleDirectionOnly = opts.singleDirectionOnly ?? singleDirectionDetected;

  // 1. Architectural & Core Clearance (20 pts)
  let s1 = 10;
  if (totalCoreIntrusions > 0) {
    s1 -= Math.min(10, totalCoreIntrusions * 4);
  }
  if (doorClashCount > 0) {
    s1 -= Math.min(6, doorClashCount * 2);
  }
  s1 = Math.max(0, s1);
  const s1WallFlush = Math.min(6, (Math.max(0, Math.min(100, wallFlushPct)) / 100) * 6);
  const s1Spacing = minGridSpacingMm >= 1400 ? 4 : Math.max(0, 4 - ((1400 - minGridSpacingMm) / 400) * 3.5);
  const p1Score = Math.max(0, Math.min(20, round1(s1 + s1WallFlush + s1Spacing)));

  // 2. Bi-Directional Stiffness, Drift & Torsion (20 pts)
  let p2Split = 5;
  if (singleDirectionOnly) {
    p2Split = 0;
  } else if (xStiffSharePct < 35 || xStiffSharePct > 65) {
    const dev = Math.max(35 - xStiffSharePct, xStiffSharePct - 65);
    p2Split = Math.max(1.5, 5 - dev * 0.2);
  }

  let p2Drift = 6;
  const windDrift = evaluation.windGlobalDriftRatio ?? 0;
  const isTall = evaluation.tallBuildingAudit?.isTallBuilding ?? evaluation.totalHeightM > 50;
  if (evaluation.maxDriftRatio > 0.0040) {
    p2Drift -= Math.min(4.5, ((evaluation.maxDriftRatio - 0.0040) / 0.0020) * 4);
  } else if (evaluation.maxDriftRatio > 0.0032) {
    p2Drift -= ((evaluation.maxDriftRatio - 0.0032) / 0.0008) * 1.0;
  }
  if (isTall && windDrift > 0.0020) {
    p2Drift -= Math.min(3, ((windDrift - 0.0020) / 0.0010) * 2.5);
  }
  p2Drift = Math.max(0, p2Drift);

  let p2Torsion = 5;
  const torsionPeriod = evaluation.tallBuildingAudit?.torsionalPeriodRatio ?? 0.78;
  const extShare = evaluation.tallBuildingAudit?.exteriorLateralSharePct ?? 45;
  if (evaluation.irregularity.torsionIrregular) {
    p2Torsion -= evaluation.irregularity.extremeTorsion ? 2.5 : 1.0;
  }
  if (torsionPeriod > 0.90) {
    p2Torsion -= Math.min(2.5, (torsionPeriod - 0.90) * 10);
  }
  if (isTall && extShare < 25) {
    p2Torsion -= Math.min(2.5, (25 - extShare) * 0.15);
  }
  p2Torsion = Math.max(0, p2Torsion);

  let p2Soft = 4;
  if (!evaluation.irregularity.stiltSoftStorySafe) {
    p2Soft -= Math.min(3.5, (0.70 - evaluation.irregularity.stiltStiffnessRatio) * 10);
  }
  p2Soft = Math.max(0, p2Soft);
  const p2Score = Math.max(0, Math.min(20, round1(p2Split + p2Drift + p2Torsion + p2Soft)));

  // 3. Member Strength & Ductile Detailing (20 pts)
  const failingMembers =
    evaluation.columns.filter(c => c.dcRatio > 1.0).length +
    evaluation.beams.filter(b => b.dcRatio > 1.0).length +
    evaluation.shearWalls.filter(w => w.dcRatio > 1.0).length +
    evaluation.slabs.filter(s => s.dcRatio > 1.0).length;
  const avgColDc =
    evaluation.columns.reduce((s, c) => s + c.dcRatio, 0) / Math.max(1, evaluation.columns.length);

  let p3Strength = 7;
  if (failingMembers > 0) {
    p3Strength = Math.max(0, 3.5 - Math.min(3.5, failingMembers * 1.2));
  } else if (evaluation.maxDcRatio > 0.92) {
    p3Strength -= (evaluation.maxDcRatio - 0.92) * 20;
  }
  if (avgColDc < 0.22 && failingMembers === 0) {
    p3Strength -= Math.min(1.5, (0.22 - avgColDc) * 10);
  }
  p3Strength = Math.max(0, p3Strength);

  const scwbPct = evaluation.ductileAudit.strongColumnWeakBeamPassPct;
  const p3Scwb = scwbPct >= 100 ? 5 : Math.max(0, (scwbPct / 100) * 4 - 0.5);

  const punchingFailCount = evaluation.slabs.filter(
    s =>
      s.punchingShearDc > 1.0 ||
      (s.punchingCheck && s.punchingCheck.status === 'FAIL_VETO'),
  ).length;
  let p3Ductile = 5;
  if (punchingFailCount > 0) p3Ductile -= Math.min(3.5, punchingFailCount * 1.5);
  if (evaluation.columns.some(c => c.puKn / Math.max(1, c.puzKn) > 0.40)) p3Ductile -= 1.0;
  p3Ductile = Math.max(0, p3Ductile);

  const p3Detailing = evaluation.ductileAudit.hookAngleDeg === 135 ? 3 : 1.5;
  const p3Score = Math.max(0, Math.min(20, round1(p3Strength + p3Scwb + p3Ductile + p3Detailing)));

  // 4. Foundation Integrity & Uniform Datum (15 pts)
  const varianceMm = evaluation.footingBottomVarianceMm ?? 0;
  const p4Datum = varianceMm === 0 ? 4 : 0;
  const steppedOverhangIssues = evaluation.footings.filter(
    f => f.steppedPedestal && f.steppedPedestal.overhangDiffMm > 50,
  ).length;
  const p4Pedestal = Math.max(0, 5 - Math.min(5, steppedOverhangIssues * 0.5));
  const maxBearingRatio = Math.max(0, ...evaluation.footings.map(f => f.bearingRatio));
  const maxFootPunchDc = Math.max(0, ...evaluation.footings.map(f => f.punchingShearDc));
  let p4Geotech = 6;
  if (maxBearingRatio > 1.0) p4Geotech -= Math.min(3, (maxBearingRatio - 1.0) * 10);
  if (maxFootPunchDc > 1.0) p4Geotech -= Math.min(2, (maxFootPunchDc - 1.0) * 8);
  if (evaluation.foundationSummary.status === 'FAIL') p4Geotech -= 1.5;
  p4Geotech = Math.max(0, p4Geotech);
  const p4Score = Math.max(0, Math.min(15, round1(p4Datum + p4Pedestal + p4Geotech)));

  // 5. Material Economy & Constructability (15 pts)
  const colGroups = new Set(evaluation.columns.map(c => c.columnGroupId).filter(Boolean)).size;
  const badTapers = evaluation.columns.filter(c => (c.stepFromBelowMm ?? 0) > 100).length;
  let p5Groups = 5;
  if (colGroups > 5) p5Groups -= 1.5;
  if (badTapers > 0) p5Groups -= Math.min(3, badTapers * 0.5);
  p5Groups = Math.max(0, p5Groups);

  const congestedBeams = evaluation.beams.filter(b => b.pourability?.status === 'CONGESTED').length;
  const p5Beams = Math.max(0, 5 - Math.min(3, congestedBeams * 0.5));

  const intensity = evaluation.boq.steelIntensityKgM3;
  let p5Steel = 5;
  if (intensity > 165) p5Steel -= Math.min(3.5, (intensity - 165) * 0.08);
  else if (intensity < 60 && intensity > 0) p5Steel -= Math.min(2.5, (60 - intensity) * 0.12);
  p5Steel = Math.max(0, p5Steel);
  const p5Score = Math.max(0, Math.min(15, round1(p5Groups + p5Beams + p5Steel)));

  // 6. Detailing & Regional Code Completeness (10 pts)
  const dxfErrors = opts.dxfAuditErrors ?? 0;
  const p6Crank = evaluation.slabs.length > 0 ? 4 : 3;
  const p6Sched = evaluation.bbs.entries.length > 0 && evaluation.beams.length > 0 ? 3 : 1.5;
  const p6Reg =
    dxfErrors === 0 && (evaluation.regionalEnvelope?.geometryValid ?? true)
      ? 3
      : Math.max(0, 3 - dxfErrors * 1.5);
  const p6Score = Math.max(0, Math.min(10, round1(p6Crank + p6Sched + p6Reg)));

  // 8 Hard-Fail Veto Gates
  const eqErrPct = evaluation.verticalEquilibriumErrorPct ?? 0;
  const wallTransferZoneIVV = Boolean(evaluation.tallBuildingAudit?.wallTransferInZoneIVOrV);
  const vetoGates: StructuralVetoGate[] = [
    {
      id: 'zero_intrusion',
      label: 'Zero Column Intrusion (Lifts / Stairs / Ducts / Courtyard)',
      passed: totalCoreIntrusions === 0 && (evaluation.regionalEnvelope?.geometryValid ?? true),
      measuredValue: `${totalCoreIntrusions} intrusions`,
      threshold: '0 intrusions',
      clause: 'IS 456 / NBC Core Clearance',
    },
    {
      id: 'bidirectional_columns',
      label: 'Bi-Directional Column Orientation',
      passed: !singleDirectionOnly,
      measuredValue: singleDirectionOnly ? 'Single-direction only' : `${round1(xStiffSharePct)}% X / ${round1(100 - xStiffSharePct)}% Y`,
      threshold: 'Multi-directional',
      clause: 'IS 1893 Cl. 7.1',
    },
    {
      id: 'uniform_pcc_datum',
      label: 'Uniform Flat PCC Bottom Datum (0 mm Variance)',
      passed: varianceMm === 0,
      measuredValue: `${varianceMm} mm variance`,
      threshold: '0 mm variance',
      clause: 'IS 1904 / IS 456 Foundation Datum',
    },
    {
      id: 'member_strength_punching',
      label: 'All Member D/C <= 1.0 & Punching Shear Cap',
      passed: failingMembers === 0 && punchingFailCount === 0,
      measuredValue: `Max D/C ${evaluation.maxDcRatio.toFixed(3)}, Punching fails ${punchingFailCount}`,
      threshold: 'D/C <= 1.000 & <= 1.5*tau_c',
      clause: 'IS 456 Cl. 26 / Cl. 31.6',
    },
    {
      id: 'drift_wind_seismic',
      label: 'Cracked Seismic Drift (<= 0.0040h) & Tall Wind Drift (<= H/500)',
      passed: !evaluation.unverifiedDriftLevels?.length &&
        evaluation.maxDriftRatio <= 0.0040 && (!isTall || windDrift <= 0.0020),
      measuredValue: evaluation.unverifiedDriftLevels?.length
        ? `Unverified levels: ${evaluation.unverifiedDriftLevels.join(', ')}`
        : `EQ ${evaluation.maxDriftRatio.toFixed(5)} / WL ${windDrift.toFixed(5)}`,
      threshold: '<= 0.00400 / <= 0.00200',
      clause: 'IS 1893 Cl. 7.11.1 / IS 16700 Table 5',
    },
    {
      id: 'scwb_all_joints',
      label: 'SCWB Ratio >= 1.40 at 100% Non-Roof Joints',
      passed: scwbPct === 100,
      measuredValue: `${scwbPct}% (min ${evaluation.ductileAudit.minScwbRatio.toFixed(2)})`,
      threshold: '100% >= 1.40',
      clause: 'IS 13920:2016 Cl. 7.2',
    },
    {
      id: 'no_wall_transfer_zone_iv_v',
      label: 'No Discontinuous Structural Wall Transfer in Zones IV/V',
      passed: !wallTransferZoneIVV,
      measuredValue: wallTransferZoneIVV ? `Transfer in Zone ${evaluation.seismicZone}` : 'Continuous walls',
      threshold: 'Zero transfer in Zone IV/V > 50 m',
      clause: 'IS 16700:2023 Cl. 5.1',
    },
    {
      id: 'equilibrium_and_cad_audit',
      label: 'Vertical Equilibrium (<= 1.0%) & DXF CAD Audit (0 Errors)',
      passed: eqErrPct <= 1.0 && dxfErrors === 0,
      measuredValue: `Eq err ${eqErrPct.toFixed(2)}% / DXF ${dxfErrors} err`,
      threshold: '<= 1.00% / 0 err',
      clause: '3D FEA Equilibrium / AutoCAD R2018 Audit',
    },
  ];

  const vetoFailureCount = vetoGates.filter(v => !v.passed).length;
  const connectivityPassed = evaluation.connectivityAudit?.connected ?? true;
  const vetoPassed = vetoFailureCount === 0 && connectivityPassed;
  const totalScore = Math.max(0, Math.min(100, Math.round(p1Score + p2Score + p3Score + p4Score + p5Score + p6Score)));
  const grade: StructuralRatingGrade = !vetoPassed
    ? 'F'
    : totalScore >= 90
      ? 'A+'
      : totalScore >= 82
        ? 'A'
        : totalScore >= 68
          ? 'B'
          : totalScore >= 50
            ? 'C'
            : 'F';

  const pillars: StructuralRatingPillar[] = [
    {
      id: 'arch_core_clearance',
      key: 'arch_core_clearance',
      label: 'Architectural & Core Clearance',
      score: p1Score,
      maxScore: 20,
      status: pillarStatus(p1Score, 20),
      details: [
        `Intrusions: ${totalCoreIntrusions} (lifts/stairs/ducts/courtyard) · Door clashes: ${doorClashCount}`,
        `Wall-flush: ${wallFlushPct}% · Min spacing: ${minGridSpacingMm} mm`,
      ],
    },
    {
      id: 'stiffness_drift_torsion',
      key: 'stiffness_drift_torsion',
      label: 'Bi-Directional Stiffness, Drift & Torsion',
      score: p2Score,
      maxScore: 20,
      status: pillarStatus(p2Score, 20),
      details: [
        `X/Y Stiffness Split: ${round1(xStiffSharePct)}%/${round1(100 - xStiffSharePct)}% · EQ Drift ${evaluation.maxDriftRatio.toFixed(5)} · WL ${windDrift.toFixed(5)}`,
        `Torsion Period ${torsionPeriod.toFixed(2)} · Exterior Share ${extShare}% · Stilt K-Ratio ${evaluation.irregularity.stiltStiffnessRatio.toFixed(2)}`,
      ],
    },
    {
      id: 'member_strength_ductility',
      key: 'member_strength_ductility',
      label: 'Member Strength & Ductile Detailing',
      score: p3Score,
      maxScore: 20,
      status: pillarStatus(p3Score, 20),
      details: [
        `Max D/C = ${evaluation.maxDcRatio.toFixed(3)} (Failing: ${failingMembers}) · Punching fails: ${punchingFailCount}`,
        `SCWB = ${scwbPct}% (min ${evaluation.ductileAudit.minScwbRatio.toFixed(2)}) · 135° hooks`,
      ],
    },
    {
      id: 'foundation_uniform_datum',
      key: 'foundation_uniform_datum',
      label: 'Foundation Integrity & Uniform Datum',
      score: p4Score,
      maxScore: 15,
      status: pillarStatus(p4Score, 15),
      details: [
        `PCC Datum Variance = ${varianceMm} mm · Overhang issues: ${steppedOverhangIssues}`,
        `Bearing Ratio ${maxBearingRatio.toFixed(2)} · Type ${evaluation.foundationSummary.selectedType}`,
      ],
    },
    {
      id: 'material_economy_constructability',
      key: 'material_economy_constructability',
      label: 'Material Economy & Constructability',
      score: p5Score,
      maxScore: 15,
      status: pillarStatus(p5Score, 15),
      details: [
        `Column groups: ${colGroups} · Taper steps >100mm: ${badTapers}`,
        `Steel Intensity = ${intensity.toFixed(1)} kg/m³ · Concrete = ${evaluation.concreteM3} m³`,
      ],
    },
    {
      id: 'detailing_regional_completeness',
      key: 'detailing_regional_completeness',
      label: 'Detailing & Regional Code Completeness',
      score: p6Score,
      maxScore: 10,
      status: pillarStatus(p6Score, 10),
      details: [
        `SP 34 dual X-X/Y-Y cranks + ${evaluation.bbs.entries.length} BBS marks`,
        `Regional: ${evaluation.cityCode} (${evaluation.codeRegime}) · DXF audit errors: ${dxfErrors}`,
      ],
    },
  ];

  const failedVetoLabels = vetoGates
    .filter(v => !v.passed)
    .map(v => `${v.label} (${v.measuredValue} vs ${v.threshold})`);
  const connectivityAudit = evaluation.connectivityAudit;
  const hasEmptyUnverifiedLevel = Boolean(
    connectivityAudit?.floors.some(f => f.framingStatus === 'UNVERIFIED_EMPTY_LEVEL'),
  );
  const connectivityFailureMsg = !connectivityPassed
    ? (connectivityAudit?.unresolvedLoadPath
      ?? `Framing disconnected across floor(s) ${connectivityAudit?.affectedFloors.join(', ') ?? '?'}`)
    : undefined;
  const blockingFailures = [
    ...failedVetoLabels,
    ...(connectivityFailureMsg ? [connectivityFailureMsg] : []),
  ];
  const readinessStatus: StructuralRatingScorecard['readinessStatus'] = vetoPassed
    ? 'CONSTRUCTION_READY'
    : hasEmptyUnverifiedLevel && vetoFailureCount === 0
      ? 'UNVERIFIED'
      : 'FAILED';
  const totalCheckCount = vetoGates.length + 1;
  const failedCheckCount = vetoFailureCount + (connectivityPassed ? 0 : 1);
  const summaryPrefix =
    readinessStatus === 'CONSTRUCTION_READY'
      ? `Structural Grade ${grade} (${totalScore}/100, ${failedCheckCount}/${totalCheckCount} checks failed)`
      : `${readinessStatus} · Grade ${grade} (Score ${totalScore}/100, ${vetoFailureCount}/8 member vetos + ${connectivityPassed ? 'connectivity PASS' : 'CONNECTIVITY VETO FAILED'})`;

  return {
    totalScore,
    grade,
    pillars,
    vetoGates,
    vetoFailureCount,
    vetoPassed,
    connectivityPassed,
    readinessStatus,
    blockingFailures,
    doorClashCount,
    minGridSpacingMm,
    summary: `${summaryPrefix} — Max D/C ${evaluation.maxDcRatio.toFixed(3)}, EQ Drift ${evaluation.maxDriftRatio.toFixed(5)}, Steel ${intensity.toFixed(1)} kg/m³${connectivityFailureMsg ? ` · ${connectivityFailureMsg}` : ''}`,
  };
}
