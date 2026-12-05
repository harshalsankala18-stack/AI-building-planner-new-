import type { Building, CanonicalStructuralDesign } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame } from '../building-to-frame.js';
import type { AnalyzedFrameResult } from '../analyze-frame.js';
import type { StructuralEvaluationResult } from '../code-checks.js';
import type { StructuralRatingScorecard } from '../structural-scorer.js';
import { architectureSyncReport, type ArchitectureSyncReport } from './architecture-sync.js';
import { designFoundationSystem, type Part2FoundationDesign, type Part2FoundationOptions } from './foundation-designer.js';
import { governingMemberDiagrams } from './member-force-diagrams.js';
import { jointBbsCsv, jointCatalogue, type JointDetail } from './rebar-detailing.js';
import { MAHARASHTRA_ZONE_PRESETS, simulateSeismicScenario, type SeismicScenario, type SeismicSimulationResult } from './seismic-simulator.js';

export * from './architecture-sync.js';
export * from './foundation-designer.js';
export * from './settlement.js';
export * from './least-material-optimizer.js';
export * from './member-force-diagrams.js';
export * from './rebar-detailing.js';
export * from './seismic-simulator.js';

export interface Part2StructuralOutputs {
  readonly sync: ArchitectureSyncReport;
  readonly foundation: Part2FoundationDesign;
  readonly diagrams: ReturnType<typeof governingMemberDiagrams>;
  readonly joints: readonly JointDetail[];
  readonly jointBbsCsv: string;
  readonly seismic: SeismicSimulationResult;
  readonly zonePresets: typeof MAHARASHTRA_ZONE_PRESETS;
  readonly canonical: CanonicalStructuralDesign;
}

/** Assemble every Part 2 output for an analysed frame. */
export function buildPart2Outputs(
  building: Building,
  derived: DerivedBuildingFrame,
  analysis: AnalyzedFrameResult,
  evaluation: StructuralEvaluationResult,
  rating: StructuralRatingScorecard,
  options: Part2FoundationOptions & { readonly scenario?: SeismicScenario; readonly beamId?: string } = {},
): Part2StructuralOutputs {
  const sync = architectureSyncReport(building, derived);
  const foundation = designFoundationSystem(derived, analysis, options);
  const joints = jointCatalogue(derived, evaluation);
  const scenario: SeismicScenario = options.scenario ?? { zone: derived.seismicZone as SeismicScenario['zone'], magnitude: MAHARASHTRA_ZONE_PRESETS.find(p => p.zone === derived.seismicZone)?.designMagnitude ?? 6, direction: 'EQX+0.3EQY' };
  const seismic = simulateSeismicScenario(derived, analysis, evaluation, scenario, foundation);
  const canonical: CanonicalStructuralDesign = {
    architectureGeometryHash: sync.architectureGeometryHash,
    structuralStoryCount: sync.structuralStoryCount,
    activeBuildingStructuralLevelCount: sync.activeBuildingStructuralLevelCount,
    storyCountDelta: sync.storyCountDelta,
    concreteGrade: derived.concreteGrade,
    steelGrade: derived.steelGrade + 'D',
    seismicZone: derived.seismicZone,
    score: rating.totalScore,
    maxMemberDc: evaluation.maxDcRatio,
    maxDriftRatio: evaluation.maxDriftRatio,
    columns: derived.columns.map(c => ({ id: c.id, tag: c.tag, storyIndex: c.floorIndex, xMm: c.xMm, yMm: c.yMm, widthMm: c.widthMm, depthMm: c.depthMm, topElevationMm: c.levelElevationMm, heightMm: c.lengthMm })),
    beams: derived.beams.map(b => ({ id: b.id, storyIndex: b.floorIndex, startMm: b.startMm, endMm: b.endMm, widthMm: b.widthMm, depthMm: b.depthMm, topElevationMm: b.levelElevationMm })),
    shearWalls: derived.shearWalls.map(w => ({ id: w.id, storyIndex: w.floorIndex, startMm: w.startMm, endMm: w.endMm, thicknessMm: w.thicknessMm, baseElevationMm: w.baseElevationMm, heightMm: w.heightMm })),
    foundations: {
      type: foundation.selectedType,
      sbcKnM2: foundation.sbcKnM2,
      anchorElevationMm: foundation.anchorElevationMm,
      items: foundation.footings.map(f => ({ tag: f.tag, kind: f.kind, centreMm: f.centreMm, lengthMm: f.lengthMm, widthMm: f.widthMm, depthMm: f.depthMm, status: f.status })),
      raft: foundation.raft ? { footprintMm: foundation.raft.footprintMm, tag: foundation.raft.tag, minX: foundation.raft.minX, maxX: foundation.raft.maxX, minY: foundation.raft.minY, maxY: foundation.raft.maxY, thicknessMm: foundation.raft.thicknessMm } : undefined,
      piles: foundation.footings.flatMap(f => f.piles ?? []).map(p => ({ tag: p.tag, xMm: p.xMm, yMm: p.yMm, diameterMm: p.diameterMm, lengthMm: p.lengthMm })),
      tieBeams: foundation.tieBeams.map(t => ({ tag: t.tag, startMm: t.startMm, endMm: t.endMm, widthMm: t.widthMm, depthMm: t.depthMm })),
    },
    ...(evaluation.consultantDrawingPack ? { consultantDrawingPack: evaluation.consultantDrawingPack as unknown as CanonicalStructuralDesign['consultantDrawingPack'] } : {}),
    professionalReviewRequired: true,
  };
  return { sync, foundation, diagrams: governingMemberDiagrams(derived, analysis, evaluation, options.beamId), joints, jointBbsCsv: jointBbsCsv(joints), seismic, zonePresets: MAHARASHTRA_ZONE_PRESETS, canonical };
}
