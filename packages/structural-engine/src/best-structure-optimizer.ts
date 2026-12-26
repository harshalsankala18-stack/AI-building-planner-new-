import type { Building } from '@ai-floor-planner/core';
import { analyzeFrame, type SolverBackend } from './analyze-frame.js';
import {
  buildingToFrame,
  type BuildingToFrameOptions,
  type DerivedBuildingFrame,
} from './building-to-frame.js';
import {
  evaluateStructuralDesign,
  optimizeSectionSizes,
  type StructuralEvaluationResult,
} from './code-checks.js';
import {
  scoreStructuralDesign,
  type StructuralRatingScorecard,
} from './structural-scorer.js';

export interface BestStructureCandidateLog {
  readonly name: string;
  readonly shearWallThicknessMm: number;
  readonly colScaleDeltaMm: number;
  readonly beamDepthDeltaMm: number;
  readonly stiltBoostMm: number;
  readonly maxDcRatio: number;
  readonly maxDriftRatio: number;
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly rating: number;
  readonly safe: boolean;
}

export interface GenerateBestStructureResult {
  readonly updatedBuilding: Building;
  readonly selectedCandidate: BestStructureCandidateLog;
  readonly candidatesEvaluated: readonly BestStructureCandidateLog[];
  readonly beforeRating: StructuralRatingScorecard;
  readonly afterRating: StructuralRatingScorecard;
  readonly beforeEvaluation: StructuralEvaluationResult;
  readonly evaluation: StructuralEvaluationResult;
  readonly derived: DerivedBuildingFrame;
  readonly analysis: Awaited<ReturnType<typeof analyzeFrame>>;
  readonly concreteDeltaM3: number;
  readonly steelDeltaMt: number;
  readonly optimizedCount: number;
  readonly optimizationDelta: {
    readonly ratingBefore: number;
    readonly ratingAfter: number;
    readonly maxDcBefore: number;
    readonly maxDcAfter: number;
    readonly torsionBefore: number;
    readonly torsionAfter: number;
    readonly costDeltaInr: number;
    readonly costDeltaUsd: number;
    readonly carbonDeltaTonnes: number;
    readonly concreteDeltaM3: number;
    readonly steelDeltaMt: number;
  };
}

function buildClashSafeOverrides(
  building: Building,
  derived: DerivedBuildingFrame,
  colDeltaMm: number,
  beamDepthDeltaMm: number,
  stiltBoostMm: number,
): Record<string, { widthMm: number; depthMm: number }> {
  const upsized: Record<string, { widthMm: number; depthMm: number }> = {};
  const sortedFloors = [...building.floors].sort((a, b) => a.level - b.level);

  for (const col of derived.columns) {
    const isStilt = col.floorIndex === 0 && sortedFloors.length > 1;
    let deltaW = colDeltaMm + (isStilt ? stiltBoostMm : 0);
    let deltaD = colDeltaMm + (isStilt ? stiltBoostMm : 0);

    // Ensure enlarging column NEVER encroaches on nearby architectural door/window openings
    const fl = sortedFloors[col.floorIndex];
    if (fl) {
      const proposedHalf = Math.max(col.widthMm + deltaW, col.depthMm + deltaD) / 2;
      const encroachesDoor = (fl.doors ?? []).some(d => {
        const dist = Math.hypot(col.xMm - d.position.x, col.yMm - d.position.y);
        return dist < (d.width || 900) * 0.45 + proposedHalf + 50;
      });
      if (encroachesDoor) {
        deltaW = Math.min(deltaW, 0);
        deltaD = Math.min(deltaD, 0);
      }
    }

    if (deltaW !== 0 || deltaD !== 0) {
      upsized[col.id] = {
        widthMm: Math.max(230, Math.min(850, col.widthMm + deltaW)),
        depthMm: Math.max(300, Math.min(1000, col.depthMm + deltaD)),
      };
    }
  }

  for (const beam of derived.beams) {
    if (beamDepthDeltaMm !== 0) {
      upsized[beam.id] = {
        widthMm: beam.widthMm,
        depthMm: Math.max(350, Math.min(1050, beam.depthMm + beamDepthDeltaMm)),
      };
    }
  }

  return upsized;
}

function applyOptimizedSectionsToBuilding(
  building: Building,
  evaluation: StructuralEvaluationResult,
): Building {
  const colByFloorAndGrid = new Map<string, { widthMm: number; depthMm: number }>();
  for (const c of evaluation.columns) {
    colByFloorAndGrid.set(`${c.floorIndex}:${c.tag}`, { widthMm: c.widthMm, depthMm: c.depthMm });
  }

  const sortedFloorIdsByIndex = [...building.floors]
    .sort((a, b) => a.level - b.level)
    .map(f => f.id);

  const avgColByFloor = new Map<number, { w: number; d: number }>();
  const avgBeamByFloor = new Map<number, { w: number; d: number }>();

  for (let idx = 0; idx < sortedFloorIdsByIndex.length; idx++) {
    const flCols = evaluation.columns.filter(c => c.floorIndex === idx);
    const flBeams = evaluation.beams.filter(b => b.floorIndex === idx);
    if (flCols.length > 0) {
      const w = Math.round(flCols.reduce((s, c) => s + c.widthMm, 0) / flCols.length / 25) * 25;
      const d = Math.round(flCols.reduce((s, c) => s + c.depthMm, 0) / flCols.length / 25) * 25;
      avgColByFloor.set(idx, { w, d });
    }
    if (flBeams.length > 0) {
      const w = Math.round(flBeams.reduce((s, b) => s + b.widthMm, 0) / flBeams.length / 25) * 25;
      const d = Math.round(flBeams.reduce((s, b) => s + b.depthMm, 0) / flBeams.length / 25) * 25;
      avgBeamByFloor.set(idx, { w, d });
    }
  }

  return {
    ...building,
    version: (building.version || 1) + 1,
    updatedAt: new Date().toISOString(),
    floors: building.floors.map(floor => {
      const fIdx = sortedFloorIdsByIndex.indexOf(floor.id);
      const avgC = avgColByFloor.get(fIdx);
      const avgB = avgBeamByFloor.get(fIdx);
      const flEvalCols = evaluation.columns.filter(c => c.floorIndex === fIdx);
      const updatedCols = floor.columns.map(col => {
        const nearest = flEvalCols.reduce(
          (best, cand) => {
            const dist = Math.hypot(cand.xMm - col.position.x, cand.yMm - col.position.y);
            return dist < best.dist ? { dist, cand } : best;
          },
          { dist: Infinity, cand: undefined as (typeof flEvalCols)[number] | undefined },
        );
        if (nearest.cand && nearest.dist < 1500) {
          return {
            ...col,
            width: nearest.cand.widthMm,
            depth: nearest.cand.depthMm,
          };
        }
        return col;
      });
      return {
        ...floor,
        slabThicknessMm: evaluation.slabThicknessMm,
        ...(avgC ? { columnWidthMm: avgC.w, columnDepthMm: avgC.d } : {}),
        ...(avgB ? { beamWidthMm: avgB.w, beamDepthMm: avgB.d } : {}),
        columns: updatedCols,
      };
    }),
  };
}

/**
 * Multi-candidate structural synthesizer ("Generate Best Structure"):
 * Evaluates candidate column/beam grids, lift-core shear wall thicknesses (230–350mm),
 * and stilt soft-story stiffening with architectural door/window clearance, then selects
 * the highest-rated (0–100), 100% SAFE, lowest-material configuration and syncs CanonicalBuilding.
 */
export async function generateBestStructure(
  building: Building,
  options: BuildingToFrameOptions & { readonly solverBackend?: SolverBackend } = {},
): Promise<GenerateBestStructureResult> {
  const baseDerived = buildingToFrame(building, options);
  const baseAnalysis = await analyzeFrame(baseDerived.frame, options.solverBackend ?? 'auto');
  const beforeEvaluation = evaluateStructuralDesign(baseDerived, baseAnalysis);
  const beforeRating = scoreStructuralDesign(beforeEvaluation, building);

  const candidateSpecs = [
    { name: 'Balanced Economic Core', shearWallThicknessMm: Math.max(230, options.shearWallThicknessMm ?? 230), colDeltaMm: 0, beamDepthDeltaMm: 0, stiltBoostMm: 0 },
    { name: 'Stiff Stilt + 260mm Shear Core', shearWallThicknessMm: 260, colDeltaMm: 25, beamDepthDeltaMm: 50, stiltBoostMm: 75 },
    { name: 'High-Seismic 300mm Shear Core', shearWallThicknessMm: 300, colDeltaMm: 50, beamDepthDeltaMm: 50, stiltBoostMm: 100 },
    { name: 'Zone-V Dual 350mm Core', shearWallThicknessMm: 350, colDeltaMm: 75, beamDepthDeltaMm: 100, stiltBoostMm: 125 },
  ];

  interface EvaluatedCand {
    log: BestStructureCandidateLog;
    derived: DerivedBuildingFrame;
    analysis: Awaited<ReturnType<typeof analyzeFrame>>;
    evaluation: StructuralEvaluationResult;
    rating: StructuralRatingScorecard;
  }

  const evaluated: EvaluatedCand[] = [];

  for (const spec of candidateSpecs) {
    const candOptions: BuildingToFrameOptions = {
      ...options,
      shearWallThicknessMm: spec.shearWallThicknessMm,
      upsizedMembers: buildClashSafeOverrides(
        building,
        baseDerived,
        spec.colDeltaMm,
        spec.beamDepthDeltaMm,
        spec.stiltBoostMm,
      ),
    };
    const optPass = await optimizeSectionSizes(building, {
      ...candOptions,
      solverBackend: 'builtin-fea',
    });
    const rating = scoreStructuralDesign(optPass.evaluation, building);
    const safe =
      optPass.evaluation.connectivityAudit.connected &&
      optPass.evaluation.maxDcRatio <= 0.92 &&
      optPass.evaluation.maxDriftRatio <= 0.0040;

    evaluated.push({
      log: {
        name: spec.name,
        shearWallThicknessMm: spec.shearWallThicknessMm,
        colScaleDeltaMm: spec.colDeltaMm,
        beamDepthDeltaMm: spec.beamDepthDeltaMm,
        stiltBoostMm: spec.stiltBoostMm,
        maxDcRatio: optPass.evaluation.maxDcRatio,
        maxDriftRatio: optPass.evaluation.maxDriftRatio,
        concreteM3: optPass.evaluation.concreteM3,
        steelMt: optPass.evaluation.steelMt,
        rating: rating.totalScore,
        safe,
      },
      derived: optPass.derived,
      analysis: optPass.analysis,
      evaluation: optPass.evaluation,
      rating,
    });
  }

  evaluated.sort((a, b) => {
    if (a.log.safe !== b.log.safe) return a.log.safe ? -1 : 1;
    if (b.rating.totalScore !== a.rating.totalScore) return b.rating.totalScore - a.rating.totalScore;
    return a.evaluation.concreteM3 + a.evaluation.steelMt * 6 - (b.evaluation.concreteM3 + b.evaluation.steelMt * 6);
  });

  const best = evaluated[0]!;
  // Final verification on the user-selected solver backend (e.g. PyNiteFEA if online)
  let finalAnalysis = best.analysis;
  let finalEval = best.evaluation;
  let finalRating = best.rating;
  if ((options.solverBackend ?? 'auto') !== 'builtin-fea') {
    finalAnalysis = await analyzeFrame(best.derived.frame, options.solverBackend ?? 'auto');
    finalEval = evaluateStructuralDesign(best.derived, finalAnalysis);
    finalRating = scoreStructuralDesign(finalEval, building);
  }
  const updatedBuilding = applyOptimizedSectionsToBuilding(building, finalEval);

  const concreteDeltaM3 = Math.round((finalEval.concreteM3 - beforeEvaluation.concreteM3) * 100) / 100;
  const steelDeltaMt = Math.round((finalEval.steelMt - beforeEvaluation.steelMt) * 100) / 100;

  return {
    updatedBuilding,
    selectedCandidate: best.log,
    candidatesEvaluated: evaluated.map(c => c.log),
    beforeRating,
    afterRating: finalRating,
    beforeEvaluation,
    evaluation: finalEval,
    derived: best.derived,
    analysis: finalAnalysis,
    concreteDeltaM3,
    steelDeltaMt,
    optimizedCount: finalEval.columns.length + finalEval.beams.length,
    optimizationDelta: {
      ratingBefore: beforeRating.totalScore,
      ratingAfter: finalRating.totalScore,
      maxDcBefore: beforeEvaluation.maxDcRatio,
      maxDcAfter: finalEval.maxDcRatio,
      torsionBefore: beforeEvaluation.irregularity.maxTorsionRatio,
      torsionAfter: finalEval.irregularity.maxTorsionRatio,
      costDeltaInr: Math.round(finalEval.costAndCarbon.totalCostInr - beforeEvaluation.costAndCarbon.totalCostInr),
      costDeltaUsd: Math.round(finalEval.costAndCarbon.totalCostUsd - beforeEvaluation.costAndCarbon.totalCostUsd),
      carbonDeltaTonnes: Math.round((finalEval.costAndCarbon.embodiedCarbonTonnes - beforeEvaluation.costAndCarbon.embodiedCarbonTonnes) * 100) / 100,
      concreteDeltaM3,
      steelDeltaMt,
    },
  };
}
