/**
 * Architectural generation route (`POST /api/projects/generate` and `/api/v1/projects/generate`).
 *
 * Orchestrates live Gemini architectural proposal synthesis (schema-locked + optional
 * multimodal reference-image spatial graph) followed by exact deterministic geometry
 * synthesis and compliance validation in `@ai-floor-planner/planning-engine`.
 */

import {
  aiLayoutAuditRepair,
  planSpaceStrategy,
  generateArchitecturalProposal,
  type BaseAIProvider,
  synthesizeCanonicalBuilding,
} from '@ai-floor-planner/ai-orchestration';
import {
  evaluatePlotShapeFeasibility,
  DEFAULT_GEMINI_MODEL,
  mapBuildingShapeToMassingShape,
  mapMassingShapeToBuildingShape,
  type BuildingMassingShape,
  type BuildingShape,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import {
  auditWingPlan,
  CRUCIFORM_VARIANT,
  evaluateArchitecturalComplianceScore,
  executeAuditedPlanningPipeline,
  generateApartmentOutcome,
  scoreArchitecturalPlan,
} from '@ai-floor-planner/planning-engine';
import type { RouteResponse } from './evaluation-routes.js';

export interface GenerationRouteDeps {
  readonly gemini: BaseAIProvider | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseGenerationRequest(body: unknown): {
  config: MultiSheetApartmentConfig;
  seed: number;
  rejectedTopologyHashes: readonly string[];
} | null {
  if (!isRecord(body)) return null;

  const rawConfig = isRecord(body.config) ? body.config : body;
  const plotWidthMm = Number(rawConfig.plotWidthMm);
  const plotDepthMm = Number(rawConfig.plotDepthMm);
  const flatsPerFloor = Number(rawConfig.flatsPerFloor);

  if (
    !Number.isFinite(plotWidthMm) ||
    plotWidthMm <= 0 ||
    !Number.isFinite(plotDepthMm) ||
    plotDepthMm <= 0 ||
    !Number.isFinite(flatsPerFloor) ||
    !Number.isInteger(flatsPerFloor) || flatsPerFloor > 6 || flatsPerFloor < 1
  ) {
    return null;
  }

  const rawShape =
    typeof body.buildingShape === 'string' && body.buildingShape.trim().length > 0
      ? body.buildingShape.trim().toLowerCase()
      : typeof rawConfig.buildingShape === 'string' && rawConfig.buildingShape.trim().length > 0
        ? rawConfig.buildingShape.trim().toLowerCase()
        : undefined;
  const rawMassing =
    typeof body.buildingMassingShape === 'string' && body.buildingMassingShape.trim().length > 0
      ? body.buildingMassingShape.trim()
      : typeof rawConfig.buildingMassingShape === 'string' && rawConfig.buildingMassingShape.trim().length > 0
        ? rawConfig.buildingMassingShape.trim()
        : undefined;
  const resolvedBuildingShape: BuildingShape | undefined = rawShape
    ? (rawShape as BuildingShape)
    : rawMassing
      ? mapMassingShapeToBuildingShape(rawMassing)
      : undefined;
  const resolvedMassingShape: BuildingMassingShape | undefined = rawMassing
    ? (rawMassing as BuildingMassingShape)
    : rawShape
      ? mapBuildingShapeToMassingShape(rawShape)
      : undefined;

  const config: MultiSheetApartmentConfig = {
    ...(rawConfig as unknown as MultiSheetApartmentConfig),
    spaceBlueprint: undefined,
    areaMode: (rawConfig.areaMode ?? (rawConfig.targetAreaSqFt ? undefined : 'auto_built_up')) as MultiSheetApartmentConfig['areaMode'],
    includeStudyRoom: rawConfig.includeStudyRoom === true,
    interFlatOtsMode: rawConfig.interFlatOtsMode === 'none' || (rawConfig.interFlatOtsMode===undefined && /\bno\s+ots\b/i.test(String(rawConfig.aiPrompt??''))) ? 'none' : 'compact_ots',
    ...(resolvedBuildingShape ? { buildingShape: resolvedBuildingShape } : {}),
    ...(resolvedMassingShape ? { buildingMassingShape: resolvedMassingShape } : {}),
  };
  const seedRaw = body.seed ?? config.generationSeed ?? 1;
  const seed = Number.isFinite(Number(seedRaw)) ? Math.max(1, Math.floor(Number(seedRaw))) : 1;

  const rejectedRaw = body.rejectedTopologyHashes ?? config.rejectedTopologyHashes ?? [];
  const rejectedTopologyHashes = Array.isArray(rejectedRaw)
    ? rejectedRaw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  return { config, seed, rejectedTopologyHashes };
}

export async function handleProjectGeneration(
  body: unknown,
  deps: GenerationRouteDeps,
): Promise<RouteResponse> {
  const parsed = parseGenerationRequest(body);
  if (!parsed) {
    return {
      status: 400,
      json: {
        error: {
          code: 'INVALID_REQUEST',
          message: 'plotWidthMm > 0, plotDepthMm > 0, and flatsPerFloor >= 1 are required.',
        },
      },
    };
  }

  let feasibility;
  try {
    feasibility = evaluatePlotShapeFeasibility(parsed.config);
  } catch {
    return { status: 400, json: { error: { code: 'INVALID_REQUEST', message: 'Check the building shape, unit mix and setback dimensions.' } } };
  }
  if (!feasibility.feasible) {
    const { code, reason, mathBreakdown, suggestedFixes } = feasibility;
    return { status: 422, json: { error: { code: 'FEASIBILITY_ERROR', message: reason, cause: code, mathBreakdown, suggestedFixes } } };
  }

  const proposalParams = {
    model: DEFAULT_GEMINI_MODEL,
    config: parsed.config,
    seed: parsed.seed,
    rejectedTopologyHashes: parsed.rejectedTopologyHashes,
  };
  let routeTimeoutId: ReturnType<typeof setTimeout> | undefined;
  let proposalResult = deps.gemini
    ? await Promise.race([
        generateArchitecturalProposal(deps.gemini, proposalParams),
        new Promise<Awaited<ReturnType<typeof generateArchitecturalProposal>>>((resolve) => {
          routeTimeoutId = setTimeout(() => {
            void generateArchitecturalProposal(null, proposalParams).then(resolve);
          }, 8_000);
        }),
      ]).finally(() => {
        if (routeTimeoutId) clearTimeout(routeTimeoutId);
      })
    : await generateArchitecturalProposal(null, proposalParams);

  let allocatingSpace = true;
  try {
    let strategy = deps.gemini ? await planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig) : undefined;
    allocatingSpace = false;
    if (strategy) proposalResult = { ...proposalResult, enrichedConfig: {...proposalResult.enrichedConfig, spaceBlueprint: strategy.blueprint} };
    let pipelineResult = await executeAuditedPlanningPipeline(proposalResult.enrichedConfig);
    let complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {
      config: proposalResult.enrichedConfig,
    });

    const initialTelemetry = proposalResult.telemetry;
    // If compliance < 85 after deterministic solver loop, escalate deterministically without extra Gemini calls (1-call rule)
    const fixedCruciform = pipelineResult.building.metadata.generationReport?.selectedVariant === CRUCIFORM_VARIANT;
    for (let retryIdx = 1; !fixedCruciform && !complianceReport.passed && retryIdx <= 1; retryIdx++) {
      const priorHash = (pipelineResult.building.metadata as unknown as Record<string, unknown>)?.topologyHash;
      const updatedRejected = typeof priorHash === 'string' && priorHash.length > 0
        ? [...new Set([...parsed.rejectedTopologyHashes, priorHash])]
        : [...parsed.rejectedTopologyHashes];
      const correctiveHint = complianceReport.violations.slice(0, 3).join(' ');
      const retryProposal = await generateArchitecturalProposal(null, {
        config: {
          ...proposalResult.enrichedConfig,
          aiPrompt: `${parsed.config.aiPrompt ?? ''} [COMPLIANCE CORRECTION ${retryIdx}: ${correctiveHint}]`.trim(),
        },
        seed: parsed.seed + retryIdx * 12,
        rejectedTopologyHashes: updatedRejected,
      });
      const retryPipeline = await executeAuditedPlanningPipeline(retryProposal.enrichedConfig);
      const retryCompliance = evaluateArchitecturalComplianceScore(retryPipeline.building, {
        config: retryProposal.enrichedConfig,
      });
      const retryIsBetter =
        retryCompliance.redConflictCount < complianceReport.redConflictCount ||
        (retryCompliance.redConflictCount === complianceReport.redConflictCount &&
          retryCompliance.score >= complianceReport.score);
      if (retryIsBetter) {
        proposalResult = { ...retryProposal, telemetry: initialTelemetry };
        pipelineResult = retryPipeline;
        complianceReport = retryCompliance;
      }
    }

    const repairResult = await aiLayoutAuditRepair(
      pipelineResult.building,
      proposalResult.enrichedConfig,
      null,
    );
    if (repairResult.repaired) {
      pipelineResult = {
        ...pipelineResult,
        building: repairResult.building,
      };
      complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {
        config: proposalResult.enrichedConfig,
      });
    }

    let synthesizedBase = synthesizeCanonicalBuilding(pipelineResult.building);
    let qualityScore = scoreArchitecturalPlan(synthesizedBase);
    let audit = auditWingPlan(synthesizedBase, qualityScore.totalScore, complianceReport.redConflictCount);
    let repairPasses = 0;
    if (audit.violations.length) {
      repairPasses++;
      if (deps.gemini) {
        allocatingSpace = true;
        strategy = await planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig, audit.violations);
        allocatingSpace = false;
      }
      const repairedConfig = { ...proposalResult.enrichedConfig, generationSeed: parsed.seed + 1, spaceBlueprint: strategy?.blueprint };
      pipelineResult = await executeAuditedPlanningPipeline(repairedConfig);
      complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {config: repairedConfig});
      synthesizedBase = synthesizeCanonicalBuilding(pipelineResult.building);
      qualityScore = scoreArchitecturalPlan(synthesizedBase);
      audit = auditWingPlan(synthesizedBase, qualityScore.totalScore, complianceReport.redConflictCount);
      // Only plans that are not buildable as drawn are rejected; proportion
      // and quality advisories are returned with the plan as warnings.
      if (audit.blocking.length) return {status:422,json:{error:{code:'PLAN_QUALITY_ERROR',message:audit.blocking.join(' '),audit,conflicts:complianceReport.violations.filter(v=>v.hardReject),repairPasses}}};
    }
    const warnings = [...feasibility.advisories, ...audit.warnings];
    const synthesizedBuilding = {
      ...synthesizedBase, qualityScore, metadata:{...synthesizedBase.metadata,spaceStrategy:{
        audit,aiGuided:Boolean(strategy),model:strategy?.model,latencyMs:strategy?.latencyMs,repairPasses,
        strategySummary:strategy?.blueprint.designNotes ?? 'Deterministic room allocation.',blueprint:strategy?.blueprint,
      }},
    };
    return {
      status: 200,
      json: {
        ...pipelineResult,
        building: synthesizedBuilding,
        complianceReport,
        qualityScore,
        proposal: proposalResult.proposal,
        telemetry: initialTelemetry,
        warnings,
      },
    };
  } catch (error) {
    if (allocatingSpace) {
      return { status: 503, json: { error: { code: 'SPACE_STRATEGY_UNAVAILABLE',
        message: 'The planning provider could not return a valid space allocation. Retry generation.' } } };
    }
    const outcome = generateApartmentOutcome(proposalResult.enrichedConfig);
    const reason =
      outcome.status === 'PLAN'
        ? (error instanceof Error ? error.message : 'Pipeline verification failed.')
        : outcome.reason;
    return {
      status: 422,
      json: {
        error: {
          code: outcome.status === 'PLAN' ? 'PIPELINE_FAILED' : outcome.status,
          message: reason,
        },
        outcome,
        proposal: proposalResult.proposal,
        telemetry: proposalResult.telemetry,
      },
    };
  }
}

