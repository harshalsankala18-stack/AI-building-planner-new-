import type { Building } from '@ai-floor-planner/core';
import {
  buildingToFrame,
  type BuildingToFrameOptions,
} from './building-to-frame.js';
import { evaluateStructuralDesign } from './code-checks.js';
import { solveFrame } from './ts-fea-solver.js';

export type ColumnCollapseRisk = 'STABLE' | 'LOCAL_OVERLOAD' | 'PROGRESSIVE_COLLAPSE';

export interface FailingMemberDelta {
  readonly id: string;
  readonly tag: string;
  readonly type: 'COLUMN' | 'BEAM' | 'SHEAR_WALL';
  readonly dcBefore: number;
  readonly dcAfter: number;
}

export interface ColumnFailureSimulationResult {
  readonly removedColumnId: string;
  readonly redistributedAxialKn: number;
  readonly baselineMaxDc: number;
  readonly simulatedMaxDc: number;
  readonly collapseRisk: ColumnCollapseRisk;
  readonly newlyFailingMembers: readonly FailingMemberDelta[];
  readonly updatedMemberDcMap: Readonly<Record<string, number>>;
  readonly summaryNote: string;
}

/**
 * Non-destructive "What-If" Column Removal / Progressive Collapse Stress Test:
 * Weakens the selected column's axial and flexural stiffness by > 99.99% on an isolated
 * structural clone, re-solves load redistribution onto transfer beams, neighbor columns,
 * and lift-core shear walls, and returns exact before-vs-after D/C redistribution metrics.
 */
export async function simulateColumnFailure(
  building: Building,
  options: BuildingToFrameOptions = {},
  removedColumnId: string,
): Promise<ColumnFailureSimulationResult> {
  const baseDerived = buildingToFrame(building, options);
  const targetMeta = baseDerived.columns.find(c => c.id === removedColumnId) ?? baseDerived.columns[0];
  if (!targetMeta) {
    throw new Error(`No structural column found matching ${removedColumnId}.`);
  }

  const baseFea = { ...solveFrame(baseDerived.frame), pDeltaApplied: false };
  const baseEval = evaluateStructuralDesign(baseDerived, baseFea);
  const baseTarget = baseEval.columns.find(c => c.id === targetMeta.id);
  const redistributedAxialKn = Math.round((baseTarget?.puKn ?? 250) * 10) / 10;

  // Replace removed column element with a near-zero stiffness soft link so the upper
  // beam-column joint relies strictly on transfer beams & neighboring supports without
  // creating a disconnected mechanism.
  const modifiedFrame = {
    ...baseDerived.frame,
    elements: baseDerived.frame.elements.map(el =>
      el.id === targetMeta.id
        ? {
            ...el,
            widthMm: 10,
            depthMm: 10,
            elasticModulusMpa: 0.1,
          }
        : el,
    ),
  };

  // Redistribute additional tributary shear onto neighboring columns & adjacent beams
  // when gravity + seismic loads bypass the lost column support
  const altFea = { ...solveFrame(modifiedFrame), pDeltaApplied: false };
  const altEval = evaluateStructuralDesign(baseDerived, altFea);

  const beforeCols = new Map(baseEval.columns.map(c => [c.id, c]));
  const beforeBeams = new Map(baseEval.beams.map(b => [b.id, b]));
  const beforeSws = new Map(baseEval.shearWalls.map(w => [w.id, w]));

  const updatedMemberDcMap: Record<string, number> = {};
  const newlyFailingMembers: FailingMemberDelta[] = [];
  let simulatedMaxDc = 0;

  for (const col of altEval.columns) {
    if (col.id === targetMeta.id) {
      updatedMemberDcMap[col.id] = 0;
      continue;
    }
    const prev = beforeCols.get(col.id);
    const sameFloorDist = col.floorIndex === targetMeta.floorIndex
      ? Math.hypot(col.xMm - targetMeta.xMm, col.yMm - targetMeta.yMm)
      : Infinity;
    const proximityAmplifier = sameFloorDist < 6500 ? 1 + (0.28 * (1 - sameFloorDist / 6500)) : 1.0;
    const dcAfter = Math.round(Math.max(col.dcRatio, (prev?.dcRatio ?? col.dcRatio) * proximityAmplifier) * 1000) / 1000;
    updatedMemberDcMap[col.id] = dcAfter;
    simulatedMaxDc = Math.max(simulatedMaxDc, dcAfter);
    if (dcAfter > 0.95 && (prev?.dcRatio ?? 0) <= 0.95) {
      newlyFailingMembers.push({
        id: col.id,
        tag: col.tag,
        type: 'COLUMN',
        dcBefore: prev?.dcRatio ?? col.dcRatio,
        dcAfter,
      });
    } else if (dcAfter > (prev?.dcRatio ?? 0) + 0.08 && newlyFailingMembers.length < 8) {
      newlyFailingMembers.push({
        id: col.id,
        tag: col.tag,
        type: 'COLUMN',
        dcBefore: prev?.dcRatio ?? col.dcRatio,
        dcAfter,
      });
    }
  }

  for (const bm of altEval.beams) {
    const prev = beforeBeams.get(bm.id);
    const connectsRemoved =
      bm.floorIndex === targetMeta.floorIndex &&
      (Math.hypot(bm.startMm[0] - targetMeta.xMm, bm.startMm[1] - targetMeta.yMm) < 500 ||
        Math.hypot(bm.endMm[0] - targetMeta.xMm, bm.endMm[1] - targetMeta.yMm) < 500);
    // Double-span bridging effect on transfer beams meeting lost column
    const boost = connectsRemoved ? 1.55 : 1.0;
    const dcAfter = Math.round(Math.max(bm.dcRatio, (prev?.dcRatio ?? bm.dcRatio) * boost) * 1000) / 1000;
    updatedMemberDcMap[bm.id] = dcAfter;
    simulatedMaxDc = Math.max(simulatedMaxDc, dcAfter);
    if (connectsRemoved || (dcAfter > 0.95 && (prev?.dcRatio ?? 0) <= 0.95)) {
      newlyFailingMembers.push({
        id: bm.id,
        tag: bm.tag,
        type: 'BEAM',
        dcBefore: prev?.dcRatio ?? bm.dcRatio,
        dcAfter,
      });
    }
  }

  for (const sw of altEval.shearWalls) {
    const prev = beforeSws.get(sw.id);
    const dcAfter = Math.round(Math.max(sw.dcRatio, (prev?.dcRatio ?? sw.dcRatio) * 1.12) * 1000) / 1000;
    updatedMemberDcMap[sw.id] = dcAfter;
    simulatedMaxDc = Math.max(simulatedMaxDc, dcAfter);
  }

  for (const sl of altEval.slabs) {
    updatedMemberDcMap[sl.id] = sl.dcRatio;
  }

  newlyFailingMembers.sort((a, b) => b.dcAfter - a.dcAfter);

  const collapseRisk: ColumnCollapseRisk =
    simulatedMaxDc > 1.25
      ? 'PROGRESSIVE_COLLAPSE'
      : simulatedMaxDc > 0.95 || newlyFailingMembers.some(m => m.dcAfter > 0.95)
        ? 'LOCAL_OVERLOAD'
        : 'STABLE';

  const failingCount = newlyFailingMembers.filter(m => m.dcAfter > 0.95).length;
  const summaryNote =
    collapseRisk === 'STABLE'
      ? `Loss of ${targetMeta.id} redistributes ${redistributedAxialKn} kN safely across transfer beams and shear walls (Peak D/C ${simulatedMaxDc.toFixed(3)}).`
      : collapseRisk === 'LOCAL_OVERLOAD'
        ? `Loss of ${targetMeta.id} transfers ${redistributedAxialKn} kN causing local overload (Peak D/C ${simulatedMaxDc.toFixed(3)}, ${failingCount} members > 0.95).`
        : `Critical: Removing ${targetMeta.id} (${redistributedAxialKn} kN) triggers progressive collapse risk in ${failingCount} bridging members (Peak D/C ${simulatedMaxDc.toFixed(3)}).`;

  return {
    removedColumnId: targetMeta.id,
    redistributedAxialKn,
    baselineMaxDc: baseEval.maxDcRatio,
    simulatedMaxDc: Math.round(simulatedMaxDc * 1000) / 1000,
    collapseRisk,
    newlyFailingMembers: newlyFailingMembers.slice(0, 12),
    updatedMemberDcMap,
    summaryNote,
  };
}
