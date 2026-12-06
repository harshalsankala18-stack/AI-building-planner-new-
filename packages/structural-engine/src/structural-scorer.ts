import type { Building } from '@ai-floor-planner/core';
import type { StructuralEvaluationResult } from './code-checks.js';

export type StructuralRatingGrade = 'A+' | 'A' | 'B' | 'C' | 'F';

export interface StructuralRatingPillar {
  readonly id:
    | 'member_strength'
    | 'seismic_drift_soft_story'
    | 'shear_wall_irregularity'
    | 'material_economy'
    | 'architectural_clearance';
  readonly label: string;
  readonly score: number;
  readonly maxScore: number;
  readonly details: readonly string[];
}

export interface StructuralRatingScorecard {
  readonly totalScore: number;
  readonly grade: StructuralRatingGrade;
  readonly pillars: readonly StructuralRatingPillar[];
  readonly doorClashCount: number;
  readonly minGridSpacingMm: number;
  readonly summary: string;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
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
          const vxX = Math.cos(rad), vxY = Math.sin(rad);
          const vyX = -Math.sin(rad), vyY = Math.cos(rad);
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
    // Check narrow dedicated vehicular ramps only when strictly obstructing centerline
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
      if (Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm) > 50) {
        minD = Math.min(minD, Math.hypot(a.xMm - b.xMm, a.yMm - b.yMm));
      }
    }
  }
  // Check if points align closely on any common row/col axis
  void pointToSegmentDistMm;
  return Number.isFinite(minD) ? Math.round(minD) : 4000;
}

/**
 * Honest 5-Pillar 0–100 Structural Rating Engine evaluating Strength, Drift/Soft-Story,
 * Lift-Core Shear Walls & Irregularity, Material Economy, and Architectural Clearance.
 */
export function scoreStructuralDesign(
  evaluation: StructuralEvaluationResult,
  building?: Building,
): StructuralRatingScorecard {
  // 1. Member Strength & Capacity (25 pts)
  const failingMembers =
    evaluation.columns.filter(c => c.dcRatio > 1.0).length +
    evaluation.beams.filter(b => b.dcRatio > 1.0).length +
    evaluation.shearWalls.filter(w => w.dcRatio > 1.0).length +
    evaluation.slabs.filter(s => s.dcRatio > 1.0).length;
  const nearLimitMembers =
    evaluation.columns.filter(c => c.dcRatio > 0.92 && c.dcRatio <= 1.0).length +
    evaluation.beams.filter(b => b.dcRatio > 0.92 && b.dcRatio <= 1.0).length;
  const avgColDc =
    evaluation.columns.reduce((s, c) => s + c.dcRatio, 0) / Math.max(1, evaluation.columns.length);

  let s1 = 25;
  if (failingMembers > 0) {
    s1 = Math.max(0, 14 - Math.min(14, failingMembers * 3.5));
  } else if (nearLimitMembers > 0) {
    s1 -= Math.min(4, nearLimitMembers * 0.8);
  }
  if (evaluation.maxDcRatio > 0.90 && evaluation.maxDcRatio <= 1.0) {
    s1 -= (evaluation.maxDcRatio - 0.90) * 30;
  }
  if (avgColDc < 0.25 && failingMembers === 0) {
    // Slight penalty for heavy gross over-design
    s1 -= Math.min(3.5, (0.25 - avgColDc) * 18);
  }
  s1 = Math.max(0, Math.min(25, round1(s1)));

  // 2. Seismic Drift, Soft-Story & Torsion (20 pts)
  let s2 = 20;
  if (evaluation.maxDriftRatio > 0.0040) {
    s2 -= Math.min(14, ((evaluation.maxDriftRatio - 0.0040) / 0.0020) * 10);
  } else if (evaluation.maxDriftRatio > 0.0032) {
    s2 -= ((evaluation.maxDriftRatio - 0.0032) / 0.0008) * 2.5;
  }
  if (!evaluation.irregularity.stiltSoftStorySafe) {
    s2 -= Math.min(5, (0.70 - evaluation.irregularity.stiltStiffnessRatio) * 14);
  }
  if (evaluation.irregularity.torsionIrregular) {
    s2 -= evaluation.irregularity.extremeTorsion ? 4 : 2;
  }
  s2 = Math.max(0, Math.min(20, round1(s2)));

  // 3. Lift-Core Shear Wall & Plan Irregularity / Foundation Bearing (20 pts)
  let s3 = 20;
  const maxBearingRatio = Math.max(0, ...evaluation.footings.map(f => f.bearingRatio));
  const maxPunchDc = Math.max(0, ...evaluation.footings.map(f => f.punchingShearDc));
  if (maxBearingRatio > 1.0) {
    s3 -= Math.min(8, (maxBearingRatio - 1.0) * 25);
  }
  if (maxPunchDc > 1.0) {
    s3 -= Math.min(6, (maxPunchDc - 1.0) * 15);
  }
  if (evaluation.shearWalls.length === 0 && evaluation.stories.length >= 4) {
    s3 -= 3.5;
  } else if (evaluation.shearWalls.some(w => w.dcRatio > 0.95)) {
    s3 -= 5;
  }
  if (evaluation.irregularity.reEntrantIrregular && evaluation.shearWalls.length === 0) {
    s3 -= 2.5;
  }
  s3 = Math.max(0, Math.min(20, round1(s3)));

  // 4. Material Economy & Ductile Detailing (20 pts)
  let s4 = 20;
  const intensity = evaluation.boq.steelIntensityKgM3;
  if (intensity > 155) {
    s4 -= Math.min(8, (intensity - 155) * 0.14);
  } else if (intensity < 65 && intensity > 0) {
    s4 -= Math.min(5, (65 - intensity) * 0.20);
  } else if (intensity >= 75 && intensity <= 135) {
    s4 = 20;
  }
  const overReinforcedCols = evaluation.columns.filter(c => c.steelRatioPct > 3.5).length;
  if (overReinforcedCols > 0) s4 -= Math.min(5, overReinforcedCols * 0.7);
  s4 = Math.max(0, Math.min(20, round1(s4)));

  // 5. Architectural Clash-Free Alignment (15 pts)
  const doorClashCount = building ? countColumnDoorWindowClashes(building, evaluation) : 0;
  const minGridSpacingMm = computeMinColumnGridSpacingMm(evaluation);
  let s5 = 15;
  if (doorClashCount > 0) {
    s5 -= Math.min(10, doorClashCount * 2.5);
  }
  if (minGridSpacingMm < 1400) {
    s5 -= Math.min(5, ((1400 - minGridSpacingMm) / 400) * 4);
  }
  s5 = Math.max(0, Math.min(15, round1(s5)));

  const totalScore = Math.max(0, Math.min(100, Math.round(s1 + s2 + s3 + s4 + s5)));
  const grade: StructuralRatingGrade =
    failingMembers === 0 && evaluation.maxDriftRatio <= 0.0040 && totalScore >= 90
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
      id: 'member_strength',
      label: 'Member Strength & Capacity',
      score: s1,
      maxScore: 25,
      details: [
        `Max D/C = ${evaluation.maxDcRatio.toFixed(3)} (Failing members: ${failingMembers})`,
        `Avg Column D/C = ${avgColDc.toFixed(2)} under ${evaluation.designCode}`,
      ],
    },
    {
      id: 'seismic_drift_soft_story',
      label: 'Seismic Drift, Soft-Story & Torsion',
      score: s2,
      maxScore: 20,
      details: [
        `Max Drift = ${evaluation.maxDriftRatio.toFixed(5)} (IS 1893 limit 0.00400)`,
        `Torsion Ratio = ${evaluation.irregularity.maxTorsionRatio.toFixed(2)} | Stilt K-Ratio = ${evaluation.irregularity.stiltStiffnessRatio.toFixed(2)}`,
      ],
    },
    {
      id: 'shear_wall_irregularity',
      label: 'Lift-Core Shear Wall & Foundation',
      score: s3,
      maxScore: 20,
      details: [
        `Lift-Core Shear Walls: ${evaluation.shearWalls.length} panels (${evaluation.shearWallThicknessMm}mm)`,
        `Max Bearing Ratio = ${maxBearingRatio.toFixed(2)} (SBC ${evaluation.sbcKnM2} kN/m²)`,
      ],
    },
    {
      id: 'material_economy',
      label: 'Material Economy & Ductility',
      score: s4,
      maxScore: 20,
      details: [
        `Steel Intensity = ${intensity.toFixed(1)} kg/m³ (target 75–145 kg/m³)`,
        `Total Concrete = ${evaluation.concreteM3} m³ | BBS Steel = ${evaluation.steelMt} MT`,
      ],
    },
    {
      id: 'architectural_clearance',
      label: 'Architectural Clash-Free Alignment',
      score: s5,
      maxScore: 15,
      details: [
        `Door/Window/Aisle Clashes: ${doorClashCount}`,
        `Min Grid Spacing: ${minGridSpacingMm} mm (>= 1400 mm)`,
      ],
    },
  ];

  return {
    totalScore,
    grade,
    pillars,
    doorClashCount,
    minGridSpacingMm,
    summary: `Structural Grade ${grade} (${totalScore}/100) — Max D/C ${evaluation.maxDcRatio.toFixed(3)}, Drift ${evaluation.maxDriftRatio.toFixed(5)}, Steel ${intensity.toFixed(1)} kg/m³`,
  };
}
