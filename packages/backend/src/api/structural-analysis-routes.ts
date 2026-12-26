import { createHash } from 'node:crypto';
import { studyVertical } from '../services/vertical-study.js';
import { isCoordinatedStilt, studyStilt, stiltTrialIssues } from '../services/stilt-study.js';
import { assessAreas, auditStiltVertical, checkStiltFit } from '@ai-floor-planner/planning-engine';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  canonicalGeometryHash,
  parseStructuralProjectForExport,
  structuralProjectReviewJson,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type FootingProfilePreference,
  type FoundationSystemType,
  type FramingSystemId,
  type StaircaseStyleId,
  type StructuralAnalysisInput,
} from '@ai-floor-planner/core';
import { structuralDetailingToDxf } from '@ai-floor-planner/interop/dxf';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateFrameConnectivity,
  evaluateStructuralDesign,
  generateBestStructure,
  memberDiagram,
  optimizeBuildingForFloorCount,
  optimizeSectionSizes,
  reviewedProjectToFrame,
  scoreStructuralDesign,
  simulateColumnFailure,
  type BestStructureCandidateLog,
  type BuildingToFrameOptions,
  type ConcreteGrade,
  type SteelGrade,
  type FrameModel,
  type FrameShearWallMeta,
  type GenerateBestStructureResult,
  type SolverBackend,
  type StructuralEvaluationResult,
  type StructuralRatingScorecard,
  architectureGeometryHash,
  buildPart2Outputs,
  buildConsultantDrawingPack,
  buildStoreyRebarCage,
  optimizeLeastMaterialStructure,
  convergeStructuralDesignTo85Plus,
  simulateSeismicScenario,
  upgradeStructureForScenario,
  type AnalyzedFrameResult,
  type ConvergenceAudit,
  type DerivedBuildingFrame,
  type LeastMaterialResult,
  validSettlementProfile,
  type SettlementProfile,
  type Part2FoundationType,
  type Part2StructuralOutputs,
  type SeismicScenario,
} from '@ai-floor-planner/structural-engine';
import { renderConsultingDbrPdf } from '../services/structural-dbr-pdf.js';
import { renderConsultantConstructionPdf } from '../services/structural-construction-pdf.js';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding, registerProjectBuilding } from './pascal-scene-routes.js';
import {
  RevisionConflictError,
  type ProjectRepository,
} from '../persistence/project-repository.js';
import {
  extractTruthfulProjectStatus,
  markComplianceStaleIfAssessed,
} from '../services/project-status.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';
import { canonicalRevisionHash } from '../services/geometry-report.js';

function parseExpectedBaseRevision(body: unknown): number | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const obj = body as Record<string, unknown>;
  const raw = obj.expectedBaseRevision ?? obj.baseRevision;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

type ReviewedResult = Awaited<ReturnType<typeof analyzeFrame>> & {
  revision: string;
  columnsAnalyzed: number;
  beamsAnalyzed: number;
  designStatus: 'NOT_VERIFIED';
};

type WorkbenchResult = Awaited<ReturnType<typeof analyzeFrame>> &
  StructuralEvaluationResult & {
    revision: string;
    columnsAnalyzed: number;
    beamsAnalyzed: number;
    shearWallsAnalyzed: number;
    designStatus: 'PRELIMINARY_CODE_CHECKED';
    structuralRating: StructuralRatingScorecard;
    optimizedCount?: number;
    previousMaxDc?: number;
    beforeRating?: StructuralRatingScorecard;
    selectedCandidate?: BestStructureCandidateLog;
    candidatesEvaluated?: readonly BestStructureCandidateLog[];
    concreteDeltaM3?: number;
    steelDeltaMt?: number;
    optimizationDelta?: GenerateBestStructureResult['optimizationDelta'];
    updatedBuilding?: Building;
    architectureGeometryHash?: string;
    part2?: Omit<Part2StructuralOutputs, 'jointBbsCsv'>;
    leastMaterial?: Omit<LeastMaterialResult, 'derived' | 'analysis' | 'evaluation' | 'rating' | 'options'>;
    optimizerAudit?: ConvergenceAudit;
    coordinationIssues?: string[];
  };

type AnyAnalysisResult = ReviewedResult | WorkbenchResult;

interface CachedReportRecord {
  result: AnyAnalysisResult;
  frame: FrameModel;
  shearWallSegments: readonly FrameShearWallMeta[];
  building: Building;
  buildingName: string;
  options?: BuildingToFrameOptions & { solverBackend?: SolverBackend };
  upsizedMembers?: Record<string, { widthMm: number; depthMm: number }>;
  derived?: DerivedBuildingFrame;
  analysis?: AnalyzedFrameResult;
  jointBbsCsv?: string;
}

type Part2Options = {
  settlementProfile?: SettlementProfile;
  sbcKnM2?: number;
  foundationType?: 'auto' | Part2FoundationType;
  footingProfile?: FootingProfilePreference;
  scenario?: SeismicScenario;
};

function parseScenario(payload: Record<string, unknown> | null | undefined): SeismicScenario | undefined {
  const zone = payload?.simZone;
  if (zone !== 'II' && zone !== 'III' && zone !== 'IV' && zone !== 'V') return undefined;
  const magnitude = Math.max(5, Math.min(8, Number(payload?.magnitude ?? 6.5)));
  const direction = payload?.direction === 'EQY' || payload?.direction === 'EQX' ? payload.direction : 'EQX+0.3EQY';
  return { zone, magnitude: Number.isFinite(magnitude) ? magnitude : 6.5, direction };
}

function part2Options(payload: Record<string, unknown> | null | undefined, existing?: BuildingToFrameOptions): Part2Options {
  const sbc = typeof payload?.sbcKnM2 === 'number' ? payload.sbcKnM2 : existing?.sbcKnM2;
  const ft = payload?.foundationType;
  const fp = payload?.footingProfile;
  return {
    sbcKnM2: typeof sbc === 'number' && Number.isFinite(sbc) ? Math.max(80, Math.min(600, sbc)) : undefined,
    foundationType: ft === 'pad_footing' || ft === 'combined_strap' || ft === 'mat_raft' || ft === 'bored_pile_cap' || ft === 'piled_raft_cprf' ? ft : 'auto',
    footingProfile:
      fp === 'stepped' || fp === 'uniform' || fp === 'sloped'
        ? fp
        : existing?.footingProfile,
    settlementProfile: validSettlementProfile(payload?.settlementProfile) ? payload.settlementProfile : undefined,
    scenario: parseScenario(payload),
  };
}

/** Revision of the architecture only; the attached structural design never invalidates itself. */
function architectureRevision(building: Building): string {
  return canonicalRevisionHash({ ...building, structuralDesign: undefined });
}

const cleanAscii = (value: string) =>
  value
    .replace(/Ø/g, 'mm')
    .replace(/³/g, '3')
    .replace(/²/g, '2')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, 115);

function isWorkbenchResult(result: AnyAnalysisResult): result is WorkbenchResult {
  return result.designStatus === 'PRELIMINARY_CODE_CHECKED';
}

function csvEscape(v: string | number): string {
  const s = String(v ?? '');
  return /[,"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function formatBbsCsv(result: WorkbenchResult, buildingName: string, building?: Building): string {
  const revId =
    building?.structuralDesign?.revisionId ??
    `REV-${building?.version ?? 1}-${(result.architectureGeometryHash ?? result.revision).slice(0, 10)}`;
  const archHash = building?.structuralDesign?.architectureGeometryHash ?? result.architectureGeometryHash ?? result.revision;
  const lines = [
    `# Structural Bar Bending Schedule (BBS) - ${cleanAscii(buildingName)}`,
    `# RevisionId=${revId}, ArchitectureGeometryHash=${archHash}`,
    `# Grade=${result.concreteGrade} (${result.concreteDensityKnM3} kN/m3), Rebar=${result.steelGrade} (${result.steelDensityKgM3} kg/m3), Code=${result.designCode}, Zone=${result.seismicZone}`,
    `# TotalConcreteM3=${result.bbs.totalConcreteM3}, TotalSteelKg=${result.bbs.totalSteelKg}, TotalSteelMT=${result.bbs.totalSteelMt}, IntensityKgM3=${result.bbs.steelIntensityKgM3}`,
    'BarMark,MemberType,MemberTag,Story,Description,ShapeCode,DiameterMm,BarCount,CutLengthMm,TotalLengthM,UnitWeightKgM,TotalWeightKg',
  ];
  for (const e of result.bbs.entries) {
    lines.push([
      e.barMark,
      e.memberType,
      e.memberTag,
      e.story,
      e.description,
      e.shapeCode,
      e.diameterMm,
      e.barCount,
      e.cutLengthMm,
      e.totalLengthM.toFixed(2),
      e.unitWeightKgM.toFixed(3),
      e.totalWeightKg.toFixed(2),
    ].map(csvEscape).join(','));
  }
  const bwicStirrups = building?.structuralDesign?.bwicConfiningStirrups ?? [];
  if (bwicStirrups.length > 0) {
    lines.push('');
    lines.push('# BWIC Beam Opening Confining Stirrups (IS 456 Cl. 40.4, fy <= 415 MPa, 2*Vu over <= 0.5d each side)');
    for (const st of bwicStirrups) {
      lines.push([
        st.barMark,
        'BeamOpening',
        st.hostMemberId,
        st.story,
        st.description,
        st.shapeCode,
        st.diameterMm,
        st.barCount,
        st.cutLengthMm,
        st.totalLengthM.toFixed(2),
        st.unitWeightKgM.toFixed(3),
        st.totalWeightKg.toFixed(2),
      ].map(csvEscape).join(','));
    }
  }
  lines.push('');
  lines.push('DiameterSummary,TotalLengthM,TotalWeightKg,TotalWeightMT');
  for (const d of result.bbs.byDiameter) {
    lines.push([d.label, d.totalLengthM.toFixed(2), d.totalWeightKg.toFixed(2), d.totalWeightMt.toFixed(3)].map(csvEscape).join(','));
  }
  return lines.join('\n') + '\n';
}

function extractWorkbenchOptions(
  payload: (StructuralAnalysisInput & { [k: string]: unknown }) | null | undefined,
  existing?: BuildingToFrameOptions & { solverBackend?: SolverBackend },
  requestedBackend: SolverBackend = 'auto',
): BuildingToFrameOptions & { solverBackend: SolverBackend } {
  const numOpt = (v: unknown, fallback?: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  const rateField = (
    key:
      | 'concreteRatePerM3'
      | 'steelRatePerMt'
      | 'shutteringRatePerM2'
      | 'concretePlacementLabourPerM3'
      | 'rebarFixingLabourPerMt'
      | 'shutteringLabourPerM2',
  ): Record<string, number | null> => {
    if (payload && Object.prototype.hasOwnProperty.call(payload, key)) {
      const raw = payload[key];
      return { [key]: typeof raw === 'number' && Number.isFinite(raw) ? raw : null };
    }
    if (existing && Object.prototype.hasOwnProperty.call(existing, key) && existing[key] !== undefined) {
      return { [key]: existing[key] ?? null };
    }
    return {};
  };
  return {
    cityCode: (typeof payload?.cityCode === 'string' ? payload.cityCode : existing?.cityCode) as BuildingToFrameOptions['cityCode'],
    codeRegime: (typeof payload?.codeRegime === 'string' ? payload.codeRegime : existing?.codeRegime) as BuildingToFrameOptions['codeRegime'],
    plotAreaM2: numOpt(payload?.plotAreaM2, existing?.plotAreaM2),
    occupancyType: (typeof payload?.occupancyType === 'string' ? payload.occupancyType : existing?.occupancyType) as BuildingToFrameOptions['occupancyType'],
    hasBasement: typeof payload?.hasBasement === 'boolean' ? payload.hasBasement : existing?.hasBasement,
    designCode: typeof payload?.designCode === 'string' ? payload.designCode : existing?.designCode ?? 'IS_456_2000',
    seismicZone: typeof payload?.seismicZone === 'string' ? payload.seismicZone : existing?.seismicZone ?? 'III',
    soilType: typeof payload?.soilType === 'string' ? payload.soilType : existing?.soilType ?? 'II',
    concreteGrade: typeof payload?.concreteGrade === 'string' ? payload.concreteGrade : existing?.concreteGrade,
    steelGrade: typeof payload?.steelGrade === 'string' ? payload.steelGrade : existing?.steelGrade ?? 'Fe500',
    columnType: (typeof payload?.columnType === 'string' ? payload.columnType : existing?.columnType) as ColumnSectionType | undefined,
    framingSystem: (
      typeof payload?.framingSystem === 'string'
        ? payload.framingSystem
        : payload?.floorBeamSystem === 'post_tensioned_is1343'
          ? 'pt_long_span'
          : existing?.framingSystem
    ) as FramingSystemId | undefined,
    columnCoreTier: (typeof payload?.columnCoreTier === 'string' ? payload.columnCoreTier : existing?.columnCoreTier) as BuildingToFrameOptions['columnCoreTier'],
    foundationPreference: (typeof payload?.foundationPreference === 'string' ? payload.foundationPreference : existing?.foundationPreference) as ('auto' | FoundationSystemType) | undefined,
    footingProfile: (
      payload?.footingProfile === 'stepped' ||
      payload?.footingProfile === 'uniform' ||
      payload?.footingProfile === 'sloped'
        ? payload.footingProfile
        : existing?.footingProfile
    ) as FootingProfilePreference | undefined,
    waterTableDepthM: numOpt(payload?.waterTableDepthM, existing?.waterTableDepthM),
    staircaseStyleId: (typeof payload?.staircaseStyleId === 'string' ? payload.staircaseStyleId : existing?.staircaseStyleId) as StaircaseStyleId | undefined,
    archetypeId: (typeof payload?.archetypeId === 'string' ? payload.archetypeId : existing?.archetypeId) as BuildingArchetypeId | undefined,
    concreteDensityKnM3: numOpt(payload?.concreteDensityKnM3, existing?.concreteDensityKnM3),
    steelDensityKgM3: numOpt(payload?.steelDensityKgM3, existing?.steelDensityKgM3),
    masonryDensityKnM3: numOpt(payload?.masonryDensityKnM3, existing?.masonryDensityKnM3),
    slabThicknessMm: numOpt(payload?.slabThicknessMm, existing?.slabThicknessMm),
    shearWallThicknessMm: numOpt(payload?.shearWallThicknessMm, existing?.shearWallThicknessMm),
    clearCoverBeamMm: numOpt(payload?.clearCoverBeamMm, existing?.clearCoverBeamMm),
    clearCoverColumnMm: numOpt(payload?.clearCoverColumnMm, existing?.clearCoverColumnMm),
    clearCoverFootingMm: numOpt(payload?.clearCoverFootingMm, existing?.clearCoverFootingMm),
    liveLoadKnM2: numOpt(payload?.liveLoadKnM2, existing?.liveLoadKnM2),
    floorFinishKnM2: numOpt(payload?.floorFinishKnM2, existing?.floorFinishKnM2),
    importanceFactor: numOpt(payload?.importanceFactor, existing?.importanceFactor),
    responseReductionFactor: numOpt(payload?.responseReductionFactor, existing?.responseReductionFactor),
    basicWindSpeedMs: numOpt(payload?.basicWindSpeedMs, existing?.basicWindSpeedMs),
    sbcKnM2: numOpt(payload?.sbcKnM2, existing?.sbcKnM2),
    ...rateField('concreteRatePerM3'),
    ...rateField('steelRatePerMt'),
    ...rateField('shutteringRatePerM2'),
    ...rateField('concretePlacementLabourPerM3'),
    ...rateField('rebarFixingLabourPerMt'),
    ...rateField('shutteringLabourPerM2'),
    rateLocality: typeof payload?.rateLocality === 'string' ? payload.rateLocality : existing?.rateLocality,
    rateEffectiveDate: typeof payload?.rateEffectiveDate === 'string' ? payload.rateEffectiveDate : existing?.rateEffectiveDate,
    rateSource: typeof payload?.rateSource === 'string' ? payload.rateSource : existing?.rateSource,
    strictNoCostFallback: typeof payload?.strictNoCostFallback === 'boolean' ? payload.strictNoCostFallback : existing?.strictNoCostFallback,
    currency: payload?.currency === 'USD' ? 'USD' : existing?.currency ?? 'INR',
    solverBackend: requestedBackend,
  };
}

function workbenchFromParts(
  building: Building,
  revision: string,
  derived: DerivedBuildingFrame,
  analysis: AnalyzedFrameResult,
  evaluation: StructuralEvaluationResult,
  structuralRating: StructuralRatingScorecard,
  p2opts: Part2Options = {},
): { result: WorkbenchResult; jointBbsCsv: string } {
  const { jointBbsCsv, ...part2Raw } = buildPart2Outputs(building, derived, analysis, evaluation, structuralRating, {
    sbcKnM2: p2opts.sbcKnM2 ?? (derived.waterTableDepthM < 2.5 ? Math.max(80, Math.round(derived.sbcKnM2 * 0.85 * 10) / 10) : derived.sbcKnM2),
    foundationType: p2opts.foundationType,
    footingProfile: p2opts.footingProfile ?? derived.footingProfile,
    settlementProfile: p2opts.settlementProfile,
    installedCostRateInput: derived.costScheduleInput,
    scenario: p2opts.scenario,
  });
  // Keep wire HTTP payload under Chromium's 10 MB inspector buffer: drop raw _UNCRACKED FEA duplicates,
  // omit duplicate canonical pack copy on wire, and compact float64 string bloat after full-precision evaluation.
  const { consultantDrawingPack: _dupPack, ...canonicalWireBase } = part2Raw.canonical;
  const canonicalWire = {
    ...canonicalWireBase,
    revisionId: `REV-${building.version}-${part2Raw.sync.architectureGeometryHash.slice(0, 10)}`,
    ...(building.structuralDesign?.bwicSleeves ? { bwicSleeves: building.structuralDesign.bwicSleeves } : {}),
    ...(building.structuralDesign?.bwicConfiningStirrups ? { bwicConfiningStirrups: building.structuralDesign.bwicConfiningStirrups } : {}),
  };
  const part2 = { ...part2Raw, canonical: canonicalWire };
  const rDisp = (v: number) => Math.round(v * 10000) / 10000;
  const rForce = (v: number) => Math.round(v * 10) / 10;
  const wireCases = analysis.cases
    .filter(c => !c.id.endsWith('_UNCRACKED'))
    .map(c => ({
      ...c,
      nodes: c.nodes.map(n => ({
        ...n,
        displacement: n.displacement.map(rDisp),
        reactions: n.reactions.map(rForce),
      })),
      members: c.members.map(m => ({
        ...m,
        startForces: m.startForces.map(rForce),
        endForces: m.endForces.map(rForce),
      })),
    }));
  const result: WorkbenchResult = {
    ...analysis,
    cases: wireCases,
    ...evaluation,
    revision,
    columnsAnalyzed: evaluation.columns.length,
    beamsAnalyzed: evaluation.beams.length,
    shearWallsAnalyzed: evaluation.shearWalls.length,
    designStatus: 'PRELIMINARY_CODE_CHECKED',
    structuralRating,
    architectureGeometryHash: part2.sync.architectureGeometryHash,
    part2,
  };
  return { result, jointBbsCsv };
}

function buildDxfPayload(wbRecord: CachedReportRecord) {
  const wbRes = wbRecord.result as WorkbenchResult;
  return {
    buildingName: wbRecord.buildingName,
    boundsMm: wbRecord.derived?.boundsMm,
    designCode: wbRes.designCode,
    seismicZone: wbRes.seismicZone,
    concreteGrade: wbRes.concreteGrade,
    steelGrade: wbRes.steelGrade,
    sbcKnM2: wbRes.foundationSummary?.sbcKnM2,
    maxDcRatio: wbRes.maxDcRatio,
    maxDriftRatio: wbRes.maxDriftRatio,
    structuralRating: wbRes.structuralRating,
    cityCode: wbRes.cityCode ?? wbRecord.derived?.cityCode,
    codeRegime: wbRes.codeRegime ?? wbRecord.derived?.codeRegime,
    totalHeightM: wbRes.totalHeightM,
    columns: wbRes.columns.filter(c => c.floorIndex <= 1),
    beams: wbRes.beams.filter(b => b.floorIndex === 0),
    slabs: wbRes.slabs.filter(s => s.floorIndex === 0),
    shearWalls: wbRes.shearWalls.filter(w => w.floorIndex === 0),
    shearWallSegments: wbRecord.shearWallSegments.filter(w => w.floorIndex === 0),
    footings: wbRes.footings,
    foundations: wbRes.part2?.canonical.foundations,
    part2Foundations: wbRes.part2?.canonical.foundations,
  };
}

async function runWorkbenchAnalysis(
  building: Building,
  revision: string,
  options: BuildingToFrameOptions & { solverBackend?: SolverBackend },
  p2opts: Part2Options = {},
): Promise<{
  result: WorkbenchResult;
  frame: FrameModel;
  shearWallSegments: readonly FrameShearWallMeta[];
  derived: DerivedBuildingFrame;
  analysis: AnalyzedFrameResult;
  jointBbsCsv: string;
  options: BuildingToFrameOptions & {solverBackend?: SolverBackend};
}> {
  let selected = options;
  let derived = buildingToFrame(building, selected);
  let analysis = await analyzeFrame(derived.frame, selected.solverBackend ?? 'auto');
  let evaluation = evaluateStructuralDesign(derived, analysis);
  let structuralRating = scoreStructuralDesign(evaluation, building);
  // Section and grade searches cannot establish a missing support path.
  // Retain the original disconnected frame and its diagnostic evidence.
  const connected = evaluation.connectivityAudit.connected;
  const coordinated = isCoordinatedStilt(building);
  const conflicts = evaluation.connectivityAudit.supportPaths.crossingsWithoutNode.length;
  const coordinationIssues = coordinated ? checkStiltFit(building) : undefined;
  if (coordinationIssues?.length || (coordinated && conflicts)) {
    evaluation = { ...evaluation, overallStatus:'FAIL' };
  }
  let optimizerAudit: ConvergenceAudit = {
    triggered: false,
    optimizerPasses: 0,
    beforeScore: structuralRating.totalScore,
    finalScore: structuralRating.totalScore,
    converged: connected && structuralRating.totalScore >= 86 && !structuralRating.vetoFailureCount &&
      evaluation.overallStatus === 'PASS' && (!coordinated || !conflicts),
    actionsApplied: [!connected ? 'blocked_unresolved_support_path' :
      coordinated ? 'evaluated_as_drawn' : 'baseline_pass'],
  };
  const userSizedMembers = options.upsizedMembers && Object.keys(options.upsizedMembers).length;
  const needsAutoConvergence =
    structuralRating.totalScore <= 85 ||
    evaluation.maxDcRatio > 0.90 ||
    evaluation.maxDriftRatio > 0.0040 ||
    evaluation.ductileAudit.strongColumnWeakBeamPassPct < 100 ||
    evaluation.softStoreyAudit.status === 'FAIL';
  if (connected && !coordinated && !userSizedMembers && needsAutoConvergence) {
    const explicitGrade = Boolean((options as { explicitConcreteGrade?: boolean }).explicitConcreteGrade);
    const hasExplicitThickness = options.slabThicknessMm !== undefined || options.shearWallThicknessMm !== undefined;
    const conv = await convergeStructuralDesignTo85Plus(
      building,
      { options: selected, derived, analysis, evaluation, rating: structuralRating },
      {
        maxPasses: 6,
        targetMinScore: 86,
        verifyBackend: options.solverBackend ?? 'auto',
        preserveExplicitGrade: explicitGrade,
        preserveExplicitThickness: hasExplicitThickness,
      },
    );
    selected = conv.options;
    derived = conv.derived;
    analysis = conv.analysis;
    evaluation = conv.evaluation;
    structuralRating = conv.rating;
    optimizerAudit = conv.audit;

    // Fallback multi-grade search if score still <= 85 on extreme high-rise / irregular plates
    if (structuralRating.totalScore <= 85 || evaluation.maxDcRatio > 0.98) {
      const baseCGrade = derived.concreteGrade as ConcreteGrade;
      const baseSGrade = derived.steelGrade as SteelGrade;
      const candidateGrades: ConcreteGrade[] = explicitGrade
        ? [baseCGrade]
        : (['M30', 'M35', 'M40', 'M50', 'M60'] as const).filter(
            g => Number(g.slice(1)) >= Number(baseCGrade.slice(1)),
          );
      const candidateSteels: SteelGrade[] = explicitGrade ? [baseSGrade] : ['Fe500', 'Fe550'];
      const sizingOptions = {
        baseOptions: options,
        concreteGrades: candidateGrades.length ? candidateGrades : [baseCGrade],
        steelGrades: candidateSteels,
        maxIterations: building.floors.length >= 18 ? 3 : 10,
        minimumScore: 86,
        preserveExplicitThickness: hasExplicitThickness,
        verifyBackend: options.solverBackend ?? 'auto',
      };
      let sized = await optimizeLeastMaterialStructure(building, sizingOptions);
      if (!sized.feasible && building.floors.length < 18) {
        const alternative = await optimizeLeastMaterialStructure(building, { ...sizingOptions, maxMemberDc: 0.96 });
        if (alternative.feasible || alternative.rating.totalScore > sized.rating.totalScore) sized = alternative;
      }
      if (sized.evaluation.connectivityAudit.connected &&
          sized.rating.totalScore > structuralRating.totalScore && sized.evaluation.maxDcRatio <= 0.98 &&
          sized.evaluation.maxDriftRatio <= 0.004 && sized.evaluation.ductileAudit.strongColumnWeakBeamPassPct === 100 &&
          sized.evaluation.softStoreyAudit.status !== 'FAIL') {
        selected = { ...options, ...sized.options,
          ...(options.slabThicknessMm !== undefined ? { slabThicknessMm: options.slabThicknessMm } : {}),
          ...(options.shearWallThicknessMm !== undefined ? { shearWallThicknessMm: options.shearWallThicknessMm } : {}) };
        derived = sized.derived; analysis = sized.analysis; evaluation = sized.evaluation; structuralRating = sized.rating;
        optimizerAudit = {
          triggered: true,
          optimizerPasses: optimizerAudit.optimizerPasses + 1,
          beforeScore: optimizerAudit.beforeScore,
          finalScore: structuralRating.totalScore,
          converged: structuralRating.totalScore >= 86,
          actionsApplied: [...optimizerAudit.actionsApplied, 'least_material_grade_escalation'],
        };
      }
    }
    console.info(
      `[structural:auto-converge] ${optimizerAudit.beforeScore} -> ${optimizerAudit.finalScore} (${optimizerAudit.optimizerPasses} passes): ${optimizerAudit.actionsApplied.join(', ')}`,
    );
  }
  const { result, jointBbsCsv } = workbenchFromParts(building, revision, derived, analysis, evaluation, structuralRating, p2opts);
  return { result: { ...result, optimizerAudit, coordinationIssues }, frame: derived.frame, shearWallSegments: derived.shearWalls, derived, analysis, jointBbsCsv, options: selected };

}

type SendJson = (response: ServerResponse, status: number, payload: unknown) => void;

export function createStructuralAnalysisRoutes() {
  const reports = new Map<string, CachedReportRecord>();

  const setCache = (key: string, record: CachedReportRecord) => {
    reports.delete(key);
    reports.set(key, record);
    const oldest = reports.keys().next().value;
    if (reports.size > 16 && oldest) reports.delete(oldest);
  };

  async function handleStructuralAnalysisRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    readBody: (request: IncomingMessage) => Promise<string>,
    sendJson: SendJson,
    cors: Record<string, string>,
    repository: ProjectRepository,
    storage?: ObjectStorageAdapter,
  ): Promise<boolean> {
    const match = /^\/api\/projects\/([^/]+)\/structural\/(analyze|coordinate-stilt|optimize|optimize-floors|generate-best|simulate-column-failure|open-in-cad|report\.pdf|construction-drawings\.pdf|bbs\.csv|detailing\.dxf|member-diagram|least-material|seismic-simulate|upgrade-zone|rebar-cage|joints-bbs\.csv)$/.exec(url.pathname);
    if (!match) return false;
    const [, encodedId, action] = match;
    const projectId = decodeURIComponent(encodedId!);
    const postActions = new Set(['analyze', 'coordinate-stilt', 'optimize', 'optimize-floors', 'generate-best', 'simulate-column-failure', 'open-in-cad', 'least-material', 'seismic-simulate', 'upgrade-zone']);
    const reply = (status: number, code: string, message: string) =>
      sendJson(response, status, { error: { code, message } });
    const replyConflict = (err: RevisionConflictError) =>
      sendJson(response, 409, {
        error: { code: err.code, message: err.message },
        expectedBaseRevision: err.expectedBaseRevision,
        currentRevision: err.currentRevision,
        currentHash: err.currentHash,
        currentBuilding: err.currentBuilding,
      });

    if (action === 'report.pdf' || action === 'construction-drawings.pdf') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        reply(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST for this endpoint.');
        return true;
      }
    } else {
      const expectedMethod = postActions.has(action!) ? 'POST' : 'GET';
      if (request.method !== expectedMethod) {
        reply(405, 'METHOD_NOT_ALLOWED', 'Use ' + expectedMethod + ' for this endpoint.');
        return true;
      }
    }

    const session = sessionForRequest(request);
    if (!session) {
      reply(401, 'SESSION_REQUIRED', 'Sign in to use structural analysis.');
      return true;
    }

    let rawBody = '';
    let parsedPayload: (StructuralAnalysisInput & Record<string, any> & {
      structuralProject?: unknown;
      building?: Building;
      snapshotPngBase64?: string;
      removedColumnId?: string;
    }) | null = {};
    if (request.method === 'POST') {
      rawBody = await readBody(request);
      if (rawBody.trim().length > 0) {
        try {
          parsedPayload = JSON.parse(rawBody);
        } catch {
          reply(400, 'INVALID_JSON', 'Provide a valid JSON request.');
          return true;
        }
      }
    }

    const fallback = await repository.getProjectSnapshot(projectId, undefined, true);
    let building = fallback?.building ?? getProjectBuilding(projectId, false);
    // Compute against a posted unsaved draft only locally; never overwrite the
    // shared project registry before durability or revision checks succeed.
    const posted = parsedPayload?.building && Array.isArray(parsedPayload.building.floors) ? parsedPayload.building : undefined;
    if (posted && building && building.projectId === projectId && (posted.projectId ?? projectId) === projectId &&
        (action === 'coordinate-stilt' || architectureGeometryHash(posted) !== architectureGeometryHash(building))) {
      building = { ...posted, projectId };
    }
    if ((!building || building.projectId !== projectId) && posted) {
      building = posted.projectId === projectId ? posted : { ...posted, projectId };
    }
    if (!building || building.projectId !== projectId) {
      reply(404, 'PROJECT_NOT_FOUND', 'The architectural project could not be found.');
      return true;
    }

    const expectedBaseRevision = parseExpectedBaseRevision(parsedPayload);
    const idempotencyKey =
      typeof parsedPayload?.idempotencyKey === 'string' && parsedPayload.idempotencyKey.trim().length > 0
        ? parsedPayload.idempotencyKey.trim()
        : undefined;

    const revision = architectureRevision(building);
    const geometryHash = architectureGeometryHash(building);
    const cacheKey = session.token + ':' + projectId + ':' + geometryHash;

    const ensureCachedWorkbench = async (): Promise<CachedReportRecord> => {
      let record = reports.get(cacheKey);
      if (!record || record.result.revision !== revision || !isWorkbenchResult(record.result)) {
        const defaultOpts: BuildingToFrameOptions & { solverBackend: SolverBackend } = {
          designCode: 'IS_456_2000',
          seismicZone: 'III',
          steelGrade: 'Fe500',
          solverBackend: 'auto',
        };
        const computed = await runWorkbenchAnalysis(building!, revision, defaultOpts);
        record = {
          result: computed.result,
          frame: computed.frame,
          shearWallSegments: computed.shearWallSegments,
          building: building!,
          buildingName: building!.name,
          options: defaultOpts,
          upsizedMembers: {},
          derived: computed.derived,
          analysis: computed.analysis,
          jointBbsCsv: computed.jointBbsCsv,
        };
        setCache(cacheKey, record);
      }
      return record;
    };

    if (action === 'rebar-cage' || action === 'joints-bbs.csv') {
      let record = reports.get(cacheKey);
      if (!record || record.result.revision !== revision || !record.derived) record = await ensureCachedWorkbench();
      const wb = record.result as WorkbenchResult;
      if (action === 'joints-bbs.csv') {
        const bytes = Buffer.from(record.jointBbsCsv ?? '', 'utf8');
        response.writeHead(200, { ...cors, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="structural-joint-bbs-is2502.csv"', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' });
        response.end(bytes);
        return true;
      }
      const storyIndex = Math.max(0, Math.min(record.derived!.levels.length - 1, Number(url.searchParams.get('story') ?? 1) || 0));
      const cage = buildStoreyRebarCage(record.derived!, wb, storyIndex);
      // Compact payload: [ax, ay, az, bx, by, bz, dia] per segment, plus parallel memberIds[kind] for per-member Isolate Cage.
      const groups: Record<string, number[]> = {};
      const memberIds: Record<string, string[]> = {};
      for (const seg of cage.segments) {
        (groups[seg.kind] ??= []).push(Math.round(seg.a[0]), Math.round(seg.a[1]), Math.round(seg.a[2]), Math.round(seg.b[0]), Math.round(seg.b[1]), Math.round(seg.b[2]), seg.diaMm);
        (memberIds[seg.kind] ??= []).push(seg.memberId);
      }
      sendJson(response, 200, { storyIndex, counts: cage.counts, stirrupSpacing: cage.stirrupSpacing, curtailmentFraction: cage.curtailmentFraction, stride: 7, groups, memberIds });
      return true;
    }

    if (action === 'report.pdf' || action === 'construction-drawings.pdf' || action === 'member-diagram' || action === 'bbs.csv' || action === 'detailing.dxf') {
      const existing = reports.get(cacheKey);
      const record = existing && existing.result.revision === revision ? existing : await ensureCachedWorkbench();

      if (action === 'member-diagram') {
        const loadCase = record.result.cases.find(item => item.id === url.searchParams.get('case'));
        const member = url.searchParams.get('member');
        const points = loadCase && member ? memberDiagram(record.frame, loadCase, member) : undefined;
        if (!points) {
          reply(404, 'MEMBER_DIAGRAM_NOT_FOUND', 'Choose a member and load case from the current analysis.');
        } else {
          sendJson(response, 200, { basis: 'ELASTIC_NODAL_LOAD_CASE', plane: 'LOCAL_XZ', points });
        }
        return true;
      }

      if (action === 'bbs.csv') {
        const wbRecord = isWorkbenchResult(record.result) ? record : await ensureCachedWorkbench();
        const latestBldg = getProjectBuilding(projectId, false) ?? wbRecord.building;
        const csv = formatBbsCsv(wbRecord.result as WorkbenchResult, wbRecord.buildingName, latestBldg) +
          (wbRecord.jointBbsCsv ? '\n# Joint detailing schedule (IS 2502 shape codes, IS 13920 bend rules)\n' + wbRecord.jointBbsCsv : '');
        const bytes = Buffer.from(csv, 'utf8');
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="structural-bar-bending-schedule.csv"',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(bytes);
        return true;
      }

      if (action === 'detailing.dxf') {
        const wbRecord = isWorkbenchResult(record.result) ? record : await ensureCachedWorkbench();
        const wbRes = wbRecord.result as WorkbenchResult;
        const dxfPayload = buildDxfPayload(wbRecord);
        let dxfOut = structuralDetailingToDxf(wbRecord.building, { ...wbRes, shearWallSegments: wbRecord.shearWallSegments });
        const solverBase = process.env.STRUCTURAL_SOLVER_URL?.trim();
        if (solverBase) {
          try {
            const pyResp = await fetch(`${solverBase.replace(/\/$/, '')}/cad/structural-dxf`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(dxfPayload),
              signal: AbortSignal.timeout(30000),
            });
            if (pyResp.ok) {
              const pyJson = (await pyResp.json()) as { dxfText?: string; entityCount?: number; layerCount?: number; layerNames?: string[]; auditErrors?: number };
              if (pyJson.dxfText && pyJson.dxfText.includes('SECTION')) {
                dxfOut = {
                  ...dxfOut,
                  dxfText: pyJson.dxfText,
                  entityCount: pyJson.entityCount ?? dxfOut.entityCount,
                  layerCount: pyJson.layerCount ?? dxfOut.layerCount,
                  layerNames: pyJson.layerNames ?? dxfOut.layerNames,
                  auditErrors: pyJson.auditErrors ?? 0,
                } as typeof dxfOut;
              }
            }
          } catch {
            // Fall back cleanly to upgraded TS DXF output
          }
        }
        const bytes = Buffer.from(dxfOut.dxfText, 'utf8');
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'application/dxf; charset=utf-8',
          'Content-Disposition': 'attachment; filename="structural-detailing-bbs.dxf"',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(bytes);
        return true;
      }

      if (action === 'construction-drawings.pdf') {
        const wbRecord = isWorkbenchResult(record.result) ? record : await ensureCachedWorkbench();
        const wbRes = wbRecord.result as WorkbenchResult;
        const pack =
          wbRes.consultantDrawingPack ??
          buildConsultantDrawingPack({
            derived: wbRecord.derived!,
            columns: wbRes.columns,
            beams: wbRes.beams,
            slabs: wbRes.slabs,
            footings: wbRes.footings,
            specialLoadPaths: wbRes.specialLoadPaths!,
            ptComparison: wbRes.ptComparison,
          });
        const bytes = await renderConsultantConstructionPdf(wbRes, wbRecord.buildingName, pack);
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="vanto-construction-drawings-s01-s04.pdf"',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(bytes);
        return true;
      }

      const bytes = await renderConsultingDbrPdf(
        record.result,
        record.buildingName,
        typeof parsedPayload?.snapshotPngBase64 === 'string' ? parsedPayload.snapshotPngBase64 : undefined,
      );
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="structural-dbr-report.pdf"',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    const payload = parsedPayload;
    const requested = payload?.solverBackend ?? 'auto';
    if (requested !== 'auto' && requested !== 'pynite' && requested !== 'builtin-fea') {
      reply(400, 'INVALID_SOLVER', 'Choose auto, pynite, or builtin-fea.');
      return true;
    }

    if (action === 'coordinate-stilt') {
      if (posted?.projectId && posted.projectId !== projectId) {
        reply(409, 'STILT_PROJECT_MISMATCH', 'The submitted project identity differs from the active project.');
        return true;
      }
      const sourceRevisionHash = canonicalRevisionHash(building);
      if (fallback && (fallback.canonicalHash !== sourceRevisionHash ||
          (expectedBaseRevision !== undefined && fallback.versionNumber !== expectedBaseRevision))) {
        reply(409, 'STALE_STILT_REVISION', 'Save or refresh the current revision before comparing layouts.');
        return true;
      }
      const options = extractWorkbenchOptions(payload,undefined,requested);
      const verticalReview = studyVertical(building);
      const comparison = await studyStilt(building,options,payload?.compareGrades === true,
        payload?.compareHeights === true,payload?.compareWindows === true);
      const latest = await repository.getProjectSnapshot(projectId, undefined, true);
      if (latest?.canonicalHash !== fallback?.canonicalHash) {
        reply(409, 'STALE_STILT_REVISION', 'The project changed during comparison. Refresh and compare again.');
        return true;
      }
      sendJson(response,200,{...comparison,verticalReview,revision,geometryHash,sourceRevisionHash,
        sourceVersion:building.version,designStatus:'NOT_VERIFIED',saved:false,deliveryBlocked:true});
      return true;
    }

    if (action === 'open-in-cad') {
      const wbRecord = await ensureCachedWorkbench();
      const wbRes = wbRecord.result as WorkbenchResult;
      const dxfPayload = buildDxfPayload(wbRecord);
      let dxfOut = structuralDetailingToDxf(wbRecord.building, { ...wbRes, shearWallSegments: wbRecord.shearWallSegments });
      const solverBase = process.env.STRUCTURAL_SOLVER_URL?.trim();
      if (solverBase) {
        try {
          const pyResp = await fetch(`${solverBase.replace(/\/$/, '')}/cad/structural-dxf`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(dxfPayload),
            signal: AbortSignal.timeout(30000),
          });
          if (pyResp.ok) {
            const pyJson = (await pyResp.json()) as { dxfText?: string; entityCount?: number; layerCount?: number; layerNames?: string[]; auditErrors?: number };
            if (pyJson.dxfText && pyJson.dxfText.includes('SECTION')) {
              dxfOut = {
                ...dxfOut,
                dxfText: pyJson.dxfText,
                entityCount: pyJson.entityCount ?? dxfOut.entityCount,
                layerCount: pyJson.layerCount ?? dxfOut.layerCount,
                layerNames: pyJson.layerNames ?? dxfOut.layerNames,
                auditErrors: pyJson.auditErrors ?? 0,
              } as typeof dxfOut;
            }
          }
        } catch {
          // Fall back cleanly to upgraded TS DXF output
        }
      }
      const cadRevision = canonicalRevisionHash({
        ...wbRecord.building,
        createdAt: '',
        updatedAt: '',
      });
      const cadFloorId = 'STRUCTURAL_DETAILING';
      if (storage) {
        const id = createHash('sha256')
          .update(JSON.stringify([session.user.id, projectId, cadFloorId, cadRevision]))
          .digest('hex');
        const key = 'private-cad/' + id + '.json';
        const filename = (wbRecord.buildingName + '-Structural_Detailing').replace(/[^\w.-]+/g, '_') + '.dxf';
        await storage.putObject({
          key,
          body: JSON.stringify({
            floorId: cadFloorId,
            revision: cadRevision,
            source: 'structural-detailing',
            filename,
            updatedAt: new Date().toISOString(),
            ...dxfOut,
          }),
          contentType: 'application/json',
        });
      }
      sendJson(response, 200, {
        floorId: cadFloorId,
        revision: cadRevision,
        entityCount: dxfOut.entityCount,
        layerCount: dxfOut.layerCount,
        layerNames: dxfOut.layerNames,
      });
      return true;
    }

    if (action === 'simulate-column-failure') {
      const existing = reports.get(cacheKey);
      const simOptions = extractWorkbenchOptions(payload, existing?.options, requested);
      const removedColumnId = typeof payload?.removedColumnId === 'string' ? payload.removedColumnId.trim() : '';
      if (!removedColumnId) {
        reply(400, 'COLUMN_ID_REQUIRED', 'Provide removedColumnId to simulate column removal.');
        return true;
      }
      try {
        const simResult = await simulateColumnFailure(building, simOptions, removedColumnId);
        sendJson(response, 200, simResult);
      } catch (err) {
        reply(404, 'COLUMN_NOT_FOUND', err instanceof Error ? err.message : 'Selected column was not found.');
      }
      return true;
    }

    if (action === 'least-material' || action === 'upgrade-zone') {
      const existing = reports.get(cacheKey);
      const baseOptions = extractWorkbenchOptions(payload, existing?.options, requested);
      const p2opts = part2Options(payload, baseOptions);
      let opt: LeastMaterialResult;
      let recommendation: string | undefined;
      if (action === 'upgrade-zone') {
        const scenario: SeismicScenario = p2opts.scenario ?? { zone: 'V', magnitude: 7.5, direction: 'EQX+0.3EQY' };
        const up = await upgradeStructureForScenario(building, { ...baseOptions, sbcKnM2: p2opts.sbcKnM2 }, scenario);
        opt = up.optimizer;
        recommendation = up.recommendation;
        p2opts.scenario = scenario;
      } else {
        opt = await optimizeLeastMaterialStructure(building, { baseOptions: { ...baseOptions, sbcKnM2: p2opts.sbcKnM2 ?? baseOptions.sbcKnM2 }, verifyBackend: requested === 'auto' ? 'builtin-fea' : requested });
      }
      const { derived: od, analysis: oa, evaluation: oe, rating: orating, options: oOptions, ...summary } = opt;
      const { result, jointBbsCsv } = workbenchFromParts(building, revision, od, oa, oe, orating, p2opts);
      const full: WorkbenchResult & { recommendation?: string } = { ...result, leastMaterial: summary, recommendation };
      const withDesign: Building = { ...building, structuralDesign: full.part2!.canonical };
      const latestDurable = await repository.getProjectSnapshot(projectId, undefined, true);
      if (!latestDurable || architectureGeometryHash(latestDurable.building) === architectureGeometryHash(withDesign)) {
        registerProjectBuilding(projectId, withDesign);
      }
      setCache(cacheKey, {
        result: full,
        frame: od.frame,
        shearWallSegments: od.shearWalls,
        building: withDesign,
        buildingName: building.name,
        options: { ...oOptions, solverBackend: requested },
        upsizedMembers: { ...(oOptions.upsizedMembers ?? {}) },
        derived: od,
        analysis: oa,
        jointBbsCsv,
      });
      sendJson(response, 200, full);
      return true;
    }

    if (action === 'seismic-simulate') {
      let record = reports.get(cacheKey);
      if (!record || record.result.revision !== revision || !record.derived) record = await ensureCachedWorkbench();
      const scenario: SeismicScenario = parseScenario(payload) ?? { zone: 'III', magnitude: 6.5, direction: 'EQX+0.3EQY' };
      const wb = record.result as WorkbenchResult;
      const sim = simulateSeismicScenario(record.derived!, record.analysis!, wb, scenario);
      sendJson(response, 200, sim);
      return true;
    }

    // A diagnostic can be returned for a failed frame, but neither structural
    // write path may replace a project with a disconnected candidate.
    const rejectBrokenFrame = (audit: StructuralEvaluationResult['connectivityAudit']) => {
      if (audit.connected) return false;
      sendJson(response, 422, {
        error: {
          code: 'UNRESOLVED_SUPPORT_PATH',
          message: audit.unresolvedLoadPath ?? 'Resolve the structural support path before saving this revision.',
        },
        connectivityAudit: audit,
      });
      return true;
    };
    const verticalIssues = (candidate:Building) => {
      try { return auditStiltVertical(candidate,building).issues; }
      catch { return ['Cannot verify stairs, lifts or levels.']; }
    };
    const rejectSource = (audit: StructuralEvaluationResult['connectivityAudit']) => {
      if (rejectBrokenFrame(audit)) return true;
      if (!isCoordinatedStilt(building)) return false;
      const issues = [...checkStiltFit(building),...verticalIssues(building)];
      if (audit.supportPaths.crossingsWithoutNode.length) issues.push('Resolve beam crossings before saving.');
      if (!issues.length) return false;
      sendJson(response,422,{error:{code:'STILT_COORDINATION_FAILED',message:issues[0]},issues,connectivityAudit:audit});
      return true;
    };
    const rejectUncoordinated = (candidate: Building, ev: StructuralEvaluationResult) => {
      const req = building.metadata.generationBrief?.areaRequirements;
      if (!req || !isCoordinatedStilt(building)) return false;
      const issues = stiltTrialIssues(candidate, assessAreas(building,req), assessAreas(candidate,req));
      issues.push(...verticalIssues(candidate));
      if (ev.overallStatus !== 'PASS' || ev.connectivityAudit.supportPaths.crossingsWithoutNode.length ||
          scoreStructuralDesign(ev,candidate).vetoFailureCount) issues.push('Structural review is unresolved.');
      if (!issues.length) return false;
      sendJson(response,422,{error:{code:'STILT_COORDINATION_FAILED',message:issues[0]},issues});
      return true;
    };
    if (action === 'generate-best') {
      if (fallback) {
        if (expectedBaseRevision === undefined) {
          replyConflict(
            new RevisionConflictError({
              projectId,
              expectedBaseRevision: -1,
              currentRevision: fallback.versionNumber,
              currentHash: fallback.canonicalHash,
              currentBuilding: fallback.building,
              code: 'MISSING_BASE_REVISION',
              message: `Project ${projectId} already exists at revision ${fallback.versionNumber}; expectedBaseRevision is required for structural optimization.`,
            }),
          );
          return true;
        }
        if (expectedBaseRevision !== fallback.versionNumber) {
          replyConflict(
            new RevisionConflictError({
              projectId,
              expectedBaseRevision,
              currentRevision: fallback.versionNumber,
              currentHash: fallback.canonicalHash,
              currentBuilding: fallback.building,
              code: 'REVISION_CONFLICT',
              message: `Project ${projectId} is at revision ${fallback.versionNumber}; cannot write from base revision ${expectedBaseRevision}.`,
            }),
          );
          return true;
        }
      }
      const existing = reports.get(cacheKey);
      const baseOptions = extractWorkbenchOptions(payload, existing?.options, requested);
      if (rejectSource(evaluateFrameConnectivity(buildingToFrame(building, baseOptions)))) return true;
      const best = await generateBestStructure(building, baseOptions);
      const candidateBuilding = markComplianceStaleIfAssessed({ ...best.updatedBuilding, projectId });
      if (rejectBrokenFrame(best.evaluation.connectivityAudit) ||
          rejectBrokenFrame(evaluateFrameConnectivity(buildingToFrame(candidateBuilding, baseOptions)))) return true;
      if (rejectUncoordinated(candidateBuilding,best.evaluation)) return true;
      let commitRes;
      try {
        commitRes = await repository.commitProjectRevision(projectId, {
          building: candidateBuilding,
          expectedBaseRevision: expectedBaseRevision ?? 0,
          source: 'structural',
          idempotencyKey,
        });
      } catch (err) {
        if (err instanceof RevisionConflictError) {
          replyConflict(err);
          return true;
        }
        throw err;
      }
      registerProjectBuilding(projectId, commitRes.building);
      const newRevision = canonicalRevisionHash(commitRes.building);
      const result: WorkbenchResult & {
        projectRevision?: number;
        canonicalHash?: string;
        geometryHash?: string;
        projectStatus?: ReturnType<typeof extractTruthfulProjectStatus>;
      } = {
        ...best.analysis,
        ...best.evaluation,
        revision: newRevision,
        columnsAnalyzed: best.evaluation.columns.length,
        beamsAnalyzed: best.evaluation.beams.length,
        shearWallsAnalyzed: best.evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        structuralRating: best.afterRating,
        beforeRating: best.beforeRating,
        selectedCandidate: best.selectedCandidate,
        candidatesEvaluated: best.candidatesEvaluated,
        concreteDeltaM3: best.concreteDeltaM3,
        steelDeltaMt: best.steelDeltaMt,
        optimizationDelta: best.optimizationDelta,
        optimizedCount: best.optimizedCount,
        previousMaxDc: best.beforeEvaluation.maxDcRatio,
        updatedBuilding: commitRes.building,
        projectRevision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        geometryHash: canonicalGeometryHash(commitRes.building),
        projectStatus: extractTruthfulProjectStatus(commitRes.building),
      };
      const updatedCacheKey = session.token + ':' + projectId + ':' + architectureGeometryHash(commitRes.building);
      setCache(updatedCacheKey, {
        result,
        frame: best.derived.frame,
        shearWallSegments: best.derived.shearWalls,
        building: commitRes.building,
        buildingName: commitRes.building.name,
        options: baseOptions,
        upsizedMembers: {},
      });
      sendJson(response, 200, result);
      return true;
    }

    if (action === 'optimize-floors') {
      if (fallback) {
        if (expectedBaseRevision === undefined) {
          replyConflict(
            new RevisionConflictError({
              projectId,
              expectedBaseRevision: -1,
              currentRevision: fallback.versionNumber,
              currentHash: fallback.canonicalHash,
              currentBuilding: fallback.building,
              code: 'MISSING_BASE_REVISION',
              message: `Project ${projectId} already exists at revision ${fallback.versionNumber}; expectedBaseRevision is required for optimize-floors.`,
            }),
          );
          return true;
        }
        if (expectedBaseRevision !== fallback.versionNumber) {
          replyConflict(
            new RevisionConflictError({
              projectId,
              expectedBaseRevision,
              currentRevision: fallback.versionNumber,
              currentHash: fallback.canonicalHash,
              currentBuilding: fallback.building,
              code: 'REVISION_CONFLICT',
              message: `Project ${projectId} is at revision ${fallback.versionNumber}; cannot write from base revision ${expectedBaseRevision}.`,
            }),
          );
          return true;
        }
      }
      const targetFloorCount = Number((parsedPayload as Record<string, unknown> | null)?.targetFloorCount ?? 4);
      if (rejectSource(evaluateFrameConnectivity(buildingToFrame(building)))) return true;
      const optFloors = await optimizeBuildingForFloorCount(building, {
        targetFloorCount,
        archetypeId: (parsedPayload as Record<string, unknown> | null)?.archetypeId as BuildingArchetypeId | undefined,
        staircaseStyleId: (parsedPayload as Record<string, unknown> | null)?.staircaseStyleId as StaircaseStyleId | undefined,
        seismicZone: typeof parsedPayload?.seismicZone === 'string' ? parsedPayload.seismicZone : undefined,
        soilType: typeof parsedPayload?.soilType === 'string' ? parsedPayload.soilType : undefined,
        sbcKnM2: typeof parsedPayload?.sbcKnM2 === 'number' ? parsedPayload.sbcKnM2 : undefined,
        basicWindSpeedMs: typeof parsedPayload?.basicWindSpeedMs === 'number' ? parsedPayload.basicWindSpeedMs : undefined,
        columnType: (parsedPayload as Record<string, unknown> | null)?.columnType as ColumnSectionType | undefined,
        concreteGrade: typeof parsedPayload?.concreteGrade === 'string' ? parsedPayload.concreteGrade : undefined,
        steelGrade: typeof parsedPayload?.steelGrade === 'string' ? parsedPayload.steelGrade : undefined,
        solverBackend: requested,
      });
      const candidateBuilding = markComplianceStaleIfAssessed({ ...optFloors.updatedBuilding, projectId });
      if (rejectBrokenFrame(optFloors.evaluation.connectivityAudit) ||
          rejectBrokenFrame(evaluateFrameConnectivity(buildingToFrame(candidateBuilding)))) return true;
      if (rejectUncoordinated(candidateBuilding,optFloors.evaluation)) return true;
      let commitRes;
      try {
        commitRes = await repository.commitProjectRevision(projectId, {
          building: candidateBuilding,
          expectedBaseRevision: expectedBaseRevision ?? 0,
          source: 'floor_optimizer',
          idempotencyKey,
        });
      } catch (err) {
        if (err instanceof RevisionConflictError) {
          replyConflict(err);
          return true;
        }
        throw err;
      }
      registerProjectBuilding(projectId, commitRes.building);
      const structuralRating = scoreStructuralDesign(optFloors.evaluation, commitRes.building);
      const result: WorkbenchResult = {
        backend: requested === 'pynite' ? 'pynite' : 'builtin-fea',
        cases: [],
        pDeltaApplied: false,
        ...optFloors.evaluation,
        revision,
        columnsAnalyzed: optFloors.evaluation.columns.length,
        beamsAnalyzed: optFloors.evaluation.beams.length,
        shearWallsAnalyzed: optFloors.evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        structuralRating,
        updatedBuilding: commitRes.building,
      };
      sendJson(response, 200, {
        ...result,
        projectRevision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        geometryHash: canonicalGeometryHash(commitRes.building),
        projectStatus: extractTruthfulProjectStatus(commitRes.building),
        targetFloorCount: optFloors.targetFloorCount,
        previousFloorCount: optFloors.previousFloorCount,
        totalHeightM: optFloors.totalHeightM,
        insertedRefugeFloors: optFloors.insertedRefugeFloors,
        liftCountRecommended: optFloors.liftCountRecommended,
        recommendedColumnType: optFloors.recommendedColumnType,
        recommendedFramingSystem: optFloors.recommendedFramingSystem,
        recommendedFoundation: optFloors.recommendedFoundation,
        changes: optFloors.changes,
        summary: optFloors.summary,
      });
      return true;
    }

    if (action === 'optimize') {
      const existing = reports.get(cacheKey);
      const baseOptions: BuildingToFrameOptions & { solverBackend?: SolverBackend } = {
        ...extractWorkbenchOptions(payload, existing?.options, requested),
        upsizedMembers: existing && existing.result.revision === revision ? (existing.upsizedMembers ?? {}) : {},
      };
      const opt = await optimizeSectionSizes(building, baseOptions);
      const structuralRating = scoreStructuralDesign(opt.evaluation, building);
      const result: WorkbenchResult = {
        ...opt.analysis,
        ...opt.evaluation,
        revision,
        columnsAnalyzed: opt.evaluation.columns.length,
        beamsAnalyzed: opt.evaluation.beams.length,
        shearWallsAnalyzed: opt.evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
        structuralRating,
        optimizedCount: opt.optimizedCount,
        previousMaxDc: opt.previousMaxDc,
      };
      setCache(cacheKey, {
        result,
        frame: opt.derived.frame,
        shearWallSegments: opt.derived.shearWalls,
        building,
        buildingName: building.name,
        options: baseOptions,
        upsizedMembers: opt.upsizedMembers,
      });
      sendJson(response, 200, result);
      return true;
    }

    // action === 'analyze'
    if (payload?.structuralProject) {
      try {
        const project = parseStructuralProjectForExport(payload.structuralProject);
        const reviewHash = createHash('sha256').update(structuralProjectReviewJson(project)).digest('hex');
        if (
          project.architecturalBuildingId !== building.id ||
          project.sourceArchitecturalRevisionId !== revision ||
          reviewHash !== project.exportReview?.inputSha256
        ) {
          reply(409, 'STALE_REVIEW', 'Use a reviewed structural project tied to the current architectural revision and input hash.');
          return true;
        }

        const frame = reviewedProjectToFrame(project);
        const analysis = await analyzeFrame(frame, requested);
        const result: ReviewedResult = {
          ...analysis,
          revision,
          designStatus: 'NOT_VERIFIED',
          columnsAnalyzed: project.columns.length,
          beamsAnalyzed: project.beams.length,
        };
        setCache(cacheKey, {
          result,
          frame,
          shearWallSegments: [],
          building,
          buildingName: building.name,
        });
        sendJson(response, 200, result);
      } catch (error) {
        reply(422, 'FRAME_ANALYSIS_BLOCKED', error instanceof Error ? error.message : 'The reviewed frame could not be analyzed.');
      }
      return true;
    }

    const workbenchOptions = extractWorkbenchOptions(payload, undefined, requested);
    const activeBuilding: Building =
      workbenchOptions.columnType ||
      workbenchOptions.framingSystem ||
      workbenchOptions.foundationPreference ||
      workbenchOptions.footingProfile
        ? {
            ...building,
            metadata: {
              ...building.metadata,
              ...(workbenchOptions.archetypeId ? { archetypeId: workbenchOptions.archetypeId } : {}),
              ...(workbenchOptions.staircaseStyleId ? { staircaseStyleId: workbenchOptions.staircaseStyleId } : {}),
              structuralPreferences: {
                ...building.metadata?.structuralPreferences,
                ...(workbenchOptions.columnType ? { columnType: workbenchOptions.columnType } : {}),
                ...(workbenchOptions.framingSystem ? { framingSystem: workbenchOptions.framingSystem } : {}),
                ...(workbenchOptions.foundationPreference ? { foundationPreference: workbenchOptions.foundationPreference } : {}),
                ...(workbenchOptions.footingProfile ? { footingProfile: workbenchOptions.footingProfile } : {}),
                ...(workbenchOptions.seismicZone ? { seismicZone: workbenchOptions.seismicZone as 'II' | 'III' | 'IV' | 'V' } : {}),
                ...(workbenchOptions.soilType ? { soilType: workbenchOptions.soilType as 'I' | 'II' | 'III' } : {}),
                ...(typeof workbenchOptions.sbcKnM2 === 'number' ? { sbcKnM2: workbenchOptions.sbcKnM2 } : {}),
                ...(typeof workbenchOptions.waterTableDepthM === 'number' ? { waterTableDepthM: workbenchOptions.waterTableDepthM } : {}),
                ...(typeof workbenchOptions.basicWindSpeedMs === 'number' ? { basicWindSpeedMs: workbenchOptions.basicWindSpeedMs } : {}),
                ...(workbenchOptions.concreteGrade ? { concreteGrade: workbenchOptions.concreteGrade } : {}),
                ...(workbenchOptions.steelGrade ? { steelGrade: workbenchOptions.steelGrade } : {}),
              },
            },
          }
        : building;
    const computed = await runWorkbenchAnalysis(activeBuilding, revision, workbenchOptions, part2Options(payload, workbenchOptions));
    const syncedBuilding: Building = {
      ...activeBuilding,
      metadata: {
        ...activeBuilding.metadata,
        structuralPreferences: {
          ...activeBuilding.metadata?.structuralPreferences,
          ...(computed.result.concreteGrade ? { concreteGrade: computed.result.concreteGrade as any } : {}),
          ...(computed.result.steelGrade ? { steelGrade: computed.result.steelGrade as any } : {}),
          ...(computed.result.seismicZone ? { seismicZone: computed.result.seismicZone as any } : {}),
        },
      },
      structuralDesign: computed.result.part2!.canonical,
    };
    const latestDurableAnalyze = await repository.getProjectSnapshot(projectId, undefined, true);
    // Analysis is read-only for the architectural revision. Trial grades and
    // seismic options belong to this session's report, not to the saved brief.
    const source = latestDurableAnalyze?.building ?? getProjectBuilding(projectId, false);
    if (source && architectureRevision(source) === revision) {
      registerProjectBuilding(projectId, { ...source, structuralDesign: syncedBuilding.structuralDesign });
    }
    const syncedResult: WorkbenchResult = { ...computed.result, revision };
    const cacheEntry: CachedReportRecord = {
      result: syncedResult,
      frame: computed.frame,
      shearWallSegments: computed.shearWallSegments,
      building: syncedBuilding,
      buildingName: activeBuilding.name,
      options: computed.options,
      upsizedMembers: computed.options.upsizedMembers ?? {},
      derived: computed.derived,
      analysis: computed.analysis,
      jointBbsCsv: computed.jointBbsCsv,
    };
    setCache(cacheKey, cacheEntry);
    sendJson(response, 200, syncedResult);
    return true;
  }

  // An otherwise valid source may also clash after a proposed section or
  // storey change. Only translate this explicit modelling error.
  return async (...args: Parameters<typeof handleStructuralAnalysisRoute>) => {
    try {
      return await handleStructuralAnalysisRoute(...args);
    } catch (err) {
      const [, response, , , sendJson] = args;
      if (response.headersSent || !(err instanceof Error) || !('code' in err) ||
          err.code !== 'STILT_COORDINATION_FAILED') throw err;
      sendJson(response,422,{error:{code:err.code,message:err.message},issues:[err.message]});
      return true;
    }
  };
}
