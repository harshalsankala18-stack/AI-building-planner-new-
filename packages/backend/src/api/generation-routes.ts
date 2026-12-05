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
  const requestStartMs = Date.now();
  const structuralPreSolveMs = 0;
  let feasibilityMs = 0;
  let aiStrategistMs = 0;
  let solverMs = 0;
  let auditAndRepairMs = 0;
  let aiFallbackReason: string | undefined;

  const logTimings = (outcomeStatus: number, extra?: Record<string, unknown>) => {
    const totalMs = Date.now() - requestStartMs;
    console.log(
      '[generate]',
      JSON.stringify({
        status: outcomeStatus,
        feasibilityMs,
        aiStrategistMs,
        solverMs,
        auditAndRepairMs,
        structuralPreSolveMs,
        totalMs,
        ...(aiFallbackReason ? { aiFallbackReason } : {}),
        ...(extra ?? {}),
      }),
    );
  };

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

  const feasStartMs = Date.now();
  let feasibility;
  try {
    feasibility = evaluatePlotShapeFeasibility(parsed.config);
  } catch {
    feasibilityMs = Date.now() - feasStartMs;
    logTimings(400);
    return { status: 400, json: { error: { code: 'INVALID_REQUEST', message: 'Check the building shape, unit mix and setback dimensions.' } } };
  }
  feasibilityMs = Date.now() - feasStartMs;
  if (!feasibility.feasible) {
    const { code, reason, mathBreakdown, suggestedFixes } = feasibility;
    logTimings(422, { code });
    return { status: 422, json: { error: { code: 'FEASIBILITY_ERROR', message: reason, cause: code, mathBreakdown, suggestedFixes } } };
  }

  const AI_STRATEGIST_BUDGET_MS = 10_000;
  const aiStartMs = Date.now();
  const proposalParams = {
    model: DEFAULT_GEMINI_MODEL,
    config: parsed.config,
    seed: parsed.seed,
    rejectedTopologyHashes: parsed.rejectedTopologyHashes,
  };
  let proposalResult: Awaited<ReturnType<typeof generateArchitecturalProposal>>;
  let strategy: Awaited<ReturnType<typeof planSpaceStrategy>> | undefined;

  const needsProposalAi = Boolean(parsed.config.referenceImage) || !parsed.config.buildingShape;
  if (deps.gemini) {
    const sharedAiController = new AbortController();
    const sharedAiTimer = setTimeout(() => sharedAiController.abort(), AI_STRATEGIST_BUDGET_MS);
    try {
      if (needsProposalAi) {
        try {
          proposalResult = await generateArchitecturalProposal(deps.gemini, {
            ...proposalParams,
            timeoutMs: AI_STRATEGIST_BUDGET_MS,
            signal: sharedAiController.signal,
          });
          if (proposalResult.telemetry.fallbackTriggered && proposalResult.telemetry.fallbackReason) {
            aiFallbackReason = proposalResult.telemetry.fallbackReason;
          }
        } catch (err) {
          aiFallbackReason = err instanceof Error ? err.message : 'Proposal AI call failed; deterministic proposal used.';
          proposalResult = await generateArchitecturalProposal(null, proposalParams);
        }
        const remainingMs = AI_STRATEGIST_BUDGET_MS - (Date.now() - aiStartMs);
        if (!aiFallbackReason && remainingMs >= 2000) {
          try {
            strategy = await planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig, [], {
              timeoutMs: remainingMs,
              signal: sharedAiController.signal,
            });
          } catch (err) {
            const stratReason = err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.';
            aiFallbackReason = stratReason;
            console.warn('[generate] AI strategist fallback triggered:', stratReason);
          }
        }
      } else {
        // Explicit building shape without reference sketch: run a single fast LOW-thinking space strategist
        // call within the 10s AbortController budget to avoid competing concurrent Gemini requests.
        proposalResult = await generateArchitecturalProposal(null, proposalParams);
        try {
          strategy = await planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig, [], {
            timeoutMs: AI_STRATEGIST_BUDGET_MS,
            signal: sharedAiController.signal,
          });
          proposalResult = {
            ...proposalResult,
            telemetry: {
              ...proposalResult.telemetry,
              geminiInvoked: true,
              provider: 'google-genai',
              modelUsed: strategy.model,
              latencyMs: strategy.latencyMs,
              fallbackTriggered: false,
              fallbackReason: undefined,
            },
            enrichedConfig: {
              ...proposalResult.enrichedConfig,
              aiTelemetryOverride: {
                geminiInvoked: true,
                provider: 'google-genai',
                modelUsed: strategy.model,
                referenceImageUsedForGeometry: false,
              },
            },
          };
        } catch (err) {
          aiFallbackReason = err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.';
          console.warn('[generate] AI strategist fallback triggered:', aiFallbackReason);
        }
      }
    } finally {
      clearTimeout(sharedAiTimer);
      sharedAiController.abort();
    }
  } else {
    aiFallbackReason = 'Gemini provider not configured; deterministic blueprint used.';
    proposalResult = await generateArchitecturalProposal(null, proposalParams);
  }
  aiStrategistMs = Date.now() - aiStartMs;

  try {
    if (strategy) {
      proposalResult = {
        ...proposalResult,
        enrichedConfig: { ...proposalResult.enrichedConfig, spaceBlueprint: strategy.blueprint },
      };
    }

    const solverStartMs = Date.now();
    let pipelineResult = await executeAuditedPlanningPipeline(proposalResult.enrichedConfig);
    let complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {
      config: proposalResult.enrichedConfig,
    });

    const initialTelemetry = {
      ...proposalResult.telemetry,
      ...(aiFallbackReason ? { aiFallbackReason } : {}),
    };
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
    solverMs = Date.now() - solverStartMs;

    const auditStartMs = Date.now();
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
    const maxRepairPasses = 1;
    if (audit.blocking.length && repairPasses < maxRepairPasses) {
      repairPasses += 1;
      const repairedConfig = { ...proposalResult.enrichedConfig, generationSeed: parsed.seed + 1, spaceBlueprint: strategy?.blueprint };
      pipelineResult = await executeAuditedPlanningPipeline(repairedConfig);
      complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, { config: repairedConfig });
      synthesizedBase = synthesizeCanonicalBuilding(pipelineResult.building);
      qualityScore = scoreArchitecturalPlan(synthesizedBase);
      audit = auditWingPlan(synthesizedBase, qualityScore.totalScore, complianceReport.redConflictCount);
      // Only plans that are not buildable as drawn are rejected; proportion
      // and quality advisories are returned with the plan as warnings.
      if (audit.blocking.length) {
        auditAndRepairMs = Date.now() - auditStartMs;
        logTimings(422, { code: 'PLAN_QUALITY_ERROR', repairPasses, buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor });
        return {
          status: 422,
          json: {
            error: {
              code: 'PLAN_QUALITY_ERROR',
              message: audit.blocking.join(' '),
              audit,
              conflicts: complianceReport.violations.filter(v => v.hardReject),
              repairPasses,
            },
          },
        };
      }
    }
    auditAndRepairMs = Date.now() - auditStartMs;
    const totalMs = Date.now() - requestStartMs;
    logTimings(200, { repairPasses, buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor });

    const warnings = [...feasibility.advisories, ...audit.warnings];
    const synthesizedBuilding = {
      ...synthesizedBase,
      qualityScore,
      metadata: {
        ...synthesizedBase.metadata,
        spaceStrategy: {
          audit,
          aiGuided: Boolean(strategy),
          model: strategy?.model,
          latencyMs: strategy?.latencyMs ?? aiStrategistMs,
          repairPasses,
          ...(aiFallbackReason ? { aiFallbackReason } : {}),
          timings: { feasibilityMs, aiStrategistMs, solverMs, auditAndRepairMs, structuralPreSolveMs, totalMs },
          strategySummary: strategy?.blueprint.designNotes ?? 'Deterministic Wing-Frame blueprint.',
          blueprint: strategy?.blueprint,
        },
      },
    };
    return {
      status: 200,
      json: {
        ...pipelineResult,
        building: synthesizedBuilding,
        complianceReport,
        qualityScore,
        proposal: proposalResult.proposal,
        telemetry: {
          ...initialTelemetry,
          timings: { feasibilityMs, aiStrategistMs, solverMs, auditAndRepairMs, structuralPreSolveMs, totalMs },
        },
        warnings,
      },
    };
  } catch (error) {
    const outcome = generateApartmentOutcome(proposalResult.enrichedConfig);
    const reason =
      outcome.status === 'PLAN'
        ? (error instanceof Error ? error.message : 'Pipeline verification failed.')
        : outcome.reason;
    logTimings(422, { code: outcome.status === 'PLAN' ? 'PIPELINE_FAILED' : outcome.status });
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

