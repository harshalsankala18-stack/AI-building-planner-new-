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
  isSpaceStrategyQuotaCoolingDown,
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

function withHardTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  if (timeoutMs <= 0) {
    return Promise.reject(new Error(message));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function handleProjectGeneration(
  body: unknown,
  deps: GenerationRouteDeps,
): Promise<RouteResponse> {
  const requestStartMs = Date.now();
  const SERVER_DEADLINE_MS = 20_000;
  const trace = (step: string, extra?: string) =>
    console.log('[generate:trace]', step, Date.now() - requestStartMs, ...(extra ? [extra] : []));
  trace('start');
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
        ...(aiFallbackReason ? { aiFallbackReason, ...(aiFallbackReason === 'quota_exhausted' ? {aiFallback: 'quota_exhausted'} : {}) } : {}),
        ...(extra ?? {}),
      }),
    );
  };

  trace('before:parseGenerationRequest');
  const parsed = parseGenerationRequest(body);
  trace('after:parseGenerationRequest', parsed ? `${parsed.config.buildingShape ?? 'auto'}/${parsed.config.flatsPerFloor}` : 'invalid');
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
  trace('before:evaluatePlotShapeFeasibility');
  try {
    feasibility = evaluatePlotShapeFeasibility(parsed.config);
  } catch {
    feasibilityMs = Date.now() - feasStartMs;
    trace('after:evaluatePlotShapeFeasibility:error');
    logTimings(400);
    return { status: 400, json: { error: { code: 'INVALID_REQUEST', message: 'Check the building shape, unit mix and setback dimensions.' } } };
  }
  feasibilityMs = Date.now() - feasStartMs;
  trace('after:evaluatePlotShapeFeasibility', `feasible=${feasibility.feasible}`);
  if (!feasibility.feasible) {
    const { code, reason, mathBreakdown, suggestedFixes } = feasibility;
    logTimings(422, { code });
    return { status: 422, json: { error: { code: 'FEASIBILITY_ERROR', message: reason, cause: code, mathBreakdown, suggestedFixes } } };
  }

  const AI_STRATEGIST_BUDGET_MS = 15_000;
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
  if (deps.gemini && !isSpaceStrategyQuotaCoolingDown(deps.gemini)) {
    const sharedAiController = new AbortController();
    const sharedAiTimer = setTimeout(() => sharedAiController.abort(), AI_STRATEGIST_BUDGET_MS);
    try {
      if (needsProposalAi) {
        try {
          trace('before:generateArchitecturalProposal(ai)');
          proposalResult = await withHardTimeout(
            generateArchitecturalProposal(deps.gemini, {
              ...proposalParams,
              timeoutMs: AI_STRATEGIST_BUDGET_MS,
              signal: sharedAiController.signal,
            }),
            AI_STRATEGIST_BUDGET_MS,
            'GEMINI_HARD_TIMEOUT',
          );
          trace('after:generateArchitecturalProposal(ai)');
          if (proposalResult.telemetry.fallbackTriggered && proposalResult.telemetry.fallbackReason) {
            aiFallbackReason = proposalResult.telemetry.fallbackReason;
          }
        } catch (err) {
          trace('after:generateArchitecturalProposal(ai):catch');
          aiFallbackReason = err instanceof Error ? err.message : 'Proposal AI call failed; deterministic proposal used.';
          proposalResult = await generateArchitecturalProposal(null, proposalParams);
        }
        const remainingMs = AI_STRATEGIST_BUDGET_MS - (Date.now() - aiStartMs);
        if (!aiFallbackReason && remainingMs >= 2000) {
          try {
            trace('before:planSpaceStrategy(afterProposal)');
            strategy = await withHardTimeout(
              planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig, [], {
                timeoutMs: remainingMs,
                signal: sharedAiController.signal,
              }),
              remainingMs,
              'GEMINI_HARD_TIMEOUT',
            );
            trace('after:planSpaceStrategy(afterProposal)');
          } catch (err) {
            trace('after:planSpaceStrategy(afterProposal):catch');
            const stratReason = err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.';
            aiFallbackReason = stratReason;
            console.warn('[generate] AI strategist fallback triggered:', stratReason);
          }
        }
      } else {
        // Explicit building shape without reference sketch: run a single fast LOW-thinking space strategist
        // call with a bounded deadline and fallback to deterministic Wing-Frame blueprint.
        trace('before:generateArchitecturalProposal(null)');
        proposalResult = await generateArchitecturalProposal(null, proposalParams);
        trace('after:generateArchitecturalProposal(null)');
        try {
          trace('before:planSpaceStrategy');
          strategy = await withHardTimeout(
            planSpaceStrategy(deps.gemini, proposalResult.enrichedConfig, [], {
              timeoutMs: AI_STRATEGIST_BUDGET_MS,
              signal: sharedAiController.signal,
            }),
            AI_STRATEGIST_BUDGET_MS,
            'GEMINI_HARD_TIMEOUT',
          );
          trace('after:planSpaceStrategy');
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
          trace('after:planSpaceStrategy:catch');
          aiFallbackReason = err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.';
          console.warn('[generate] AI strategist fallback triggered:', aiFallbackReason);
        }
      }
    } finally {
      clearTimeout(sharedAiTimer);
      sharedAiController.abort();
    }
  } else {
    aiFallbackReason = deps.gemini ? 'quota_exhausted' : 'Gemini provider not configured; deterministic blueprint used.';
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

    const runSolveAndAudit = async (): Promise<RouteResponse> => {
    const solverStartMs = Date.now();
    trace('before:executeAuditedPlanningPipeline(1)');
    let pipelineResult = await executeAuditedPlanningPipeline(proposalResult.enrichedConfig);
    trace('after:executeAuditedPlanningPipeline(1)');
    trace('before:evaluateArchitecturalComplianceScore(1)');
    let complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {
      config: proposalResult.enrichedConfig,
    });
    trace('after:evaluateArchitecturalComplianceScore(1)', `passed=${complianceReport.passed} score=${complianceReport.score} reds=${complianceReport.redConflictCount}`);

    const initialTelemetry = {
      ...proposalResult.telemetry,
      ...(aiFallbackReason ? { aiFallbackReason, ...(aiFallbackReason === 'quota_exhausted' ? {aiFallback: 'quota_exhausted'} : {}) } : {}),
    };
    const isRadialWingShape =
      parsed.config.buildingShape === 'y_shape_triwing' ||
      parsed.config.buildingShape === 'triangle_wedge';
    const fixedCruciform = pipelineResult.building.metadata.generationReport?.selectedVariant === CRUCIFORM_VARIANT;
    // Escalate deterministically at most once: on radial wing-frame shapes only if an AI spaceBlueprint
    // caused compliance failures (so dropping spaceBlueprint immediately recovers to deterministic geometry).
    const shouldRetryCompliance =
      !fixedCruciform &&
      !complianceReport.passed &&
      (!isRadialWingShape || Boolean(strategy));
    for (let retryIdx = 1; shouldRetryCompliance && retryIdx <= 1 && Date.now() - requestStartMs < 2500; retryIdx++) {
      const priorHash = (pipelineResult.building.metadata as unknown as Record<string, unknown>)?.topologyHash;
      const updatedRejected = typeof priorHash === 'string' && priorHash.length > 0
        ? [...new Set([...parsed.rejectedTopologyHashes, priorHash])]
        : [...parsed.rejectedTopologyHashes];
      const correctiveHint = complianceReport.violations.slice(0, 3).join(' ');
      trace(`before:retryLoop(retryIdx=${retryIdx})`);
      const retryProposal = await generateArchitecturalProposal(null, {
        config: {
          ...proposalResult.enrichedConfig,
          spaceBlueprint: isRadialWingShape ? undefined : proposalResult.enrichedConfig.spaceBlueprint,
          aiPrompt: `${parsed.config.aiPrompt ?? ''} [COMPLIANCE CORRECTION ${retryIdx}: ${correctiveHint}]`.trim(),
        },
        seed: parsed.seed + retryIdx * 12,
        rejectedTopologyHashes: updatedRejected,
      });
      const retryPipeline = await executeAuditedPlanningPipeline(retryProposal.enrichedConfig);
      const retryCompliance = evaluateArchitecturalComplianceScore(retryPipeline.building, {
        config: retryProposal.enrichedConfig,
      });
      trace(`after:retryLoop(retryIdx=${retryIdx})`, `passed=${retryCompliance.passed} score=${retryCompliance.score}`);
      const retryIsBetter =
        retryCompliance.redConflictCount < complianceReport.redConflictCount ||
        (retryCompliance.redConflictCount === complianceReport.redConflictCount &&
          retryCompliance.score >= complianceReport.score);
      if (retryIsBetter) {
        if (isRadialWingShape && strategy) {
          strategy = undefined;
          aiFallbackReason = 'AI space blueprint fell back to deterministic Wing-Frame layout.';
        }
        proposalResult = { ...retryProposal, telemetry: initialTelemetry };
        pipelineResult = retryPipeline;
        complianceReport = retryCompliance;
      }
    }
    solverMs = Date.now() - solverStartMs;

    const auditStartMs = Date.now();
    trace('before:aiLayoutAuditRepair');
    const repairResult = await aiLayoutAuditRepair(
      pipelineResult.building,
      proposalResult.enrichedConfig,
      null,
    );
    trace('after:aiLayoutAuditRepair', `repaired=${repairResult.repaired}`);
    if (repairResult.repaired) {
      pipelineResult = {
        ...pipelineResult,
        building: repairResult.building,
      };
      complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, {
        config: proposalResult.enrichedConfig,
      });
    }

    trace('before:synthesizeCanonicalBuilding(1)');
    let synthesizedBase = synthesizeCanonicalBuilding(pipelineResult.building);
    trace('after:synthesizeCanonicalBuilding(1)');
    trace('before:scoreArchitecturalPlan(1)');
    let qualityScore = scoreArchitecturalPlan(synthesizedBase);
    trace('after:scoreArchitecturalPlan(1)', `score=${qualityScore.totalScore}`);
    trace('before:auditWingPlan(1)');
    let audit = auditWingPlan(synthesizedBase, qualityScore.totalScore, complianceReport.redConflictCount);
    trace('after:auditWingPlan(1)', `blocking=${audit.blocking.length} msgs=${audit.blocking.join(' | ')}`);
    let repairPasses = 0;
    const maxRepairPasses = 1;
    const canRepairDeterministically = !isRadialWingShape || Boolean(strategy);
    if (audit.blocking.length && repairPasses < maxRepairPasses && canRepairDeterministically && Date.now() - requestStartMs < SERVER_DEADLINE_MS - 3000) {
      repairPasses += 1;
      trace('before:repairPass(1)');
      const repairedConfig = {
        ...proposalResult.enrichedConfig,
        generationSeed: parsed.seed + 1,
        spaceBlueprint: undefined,
      };
      pipelineResult = await executeAuditedPlanningPipeline(repairedConfig);
      complianceReport = evaluateArchitecturalComplianceScore(pipelineResult.building, { config: repairedConfig });
      synthesizedBase = synthesizeCanonicalBuilding(pipelineResult.building);
      qualityScore = scoreArchitecturalPlan(synthesizedBase);
      audit = auditWingPlan(synthesizedBase, qualityScore.totalScore, complianceReport.redConflictCount);
      trace('after:repairPass(1)', `blocking=${audit.blocking.length} msgs=${audit.blocking.join(' | ')}`);
    }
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
    auditAndRepairMs = Date.now() - auditStartMs;
    const totalMs = Date.now() - requestStartMs;
    logTimings(200, { repairPasses, buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor });

    const warnings = [...feasibility.advisories, ...audit.warnings];
    const fallback = aiFallbackReason ?? '';
    const reason = strategy ? undefined : !deps.gemini ? 'no_key'
      : /429|quota_exhausted|RESOURCE_EXHAUSTED/i.test(fallback) ? 'quota_429'
      : /timeout|timed out|exceeded .*budget|abort/i.test(fallback) || !fallback ? 'timeout'
      : /blueprint|assignment|budget outside|invalid|JSON|schema|wing dimensions|room budget|orientation/i.test(fallback) ? 'schema_invalid'
      : /network|fetch failed|ECONN/i.test(fallback) ? 'network_error' : 'provider_error';
    const aiStatus = { aiGuided: Boolean(strategy), aiModel: DEFAULT_GEMINI_MODEL,
      aiLatencyMs: strategy?.latencyMs ?? aiStrategistMs, aiFallbackReason: reason };
    const synthesizedBuilding = {
      ...synthesizedBase,
      qualityScore,
      metadata: {
        ...synthesizedBase.metadata,
        spaceStrategy: {
          audit,
          model: strategy?.model,
          latencyMs: strategy?.latencyMs ?? aiStrategistMs,
          repairPasses,
          ...(aiFallbackReason ? { aiFallbackReason, ...(aiFallbackReason === 'quota_exhausted' ? {aiFallback: 'quota_exhausted'} : {}) } : {}),
          timings: { feasibilityMs, aiStrategistMs, solverMs, auditAndRepairMs, structuralPreSolveMs, totalMs },
          ...aiStatus,
          strategySummary: strategy?.blueprint.designNotes ?? 'Deterministic Wing-Frame blueprint.',
          blueprint: strategy?.blueprint,
        },
      },
    };
    return {
      status: 200,
      json: {
        ...pipelineResult,
        ...aiStatus,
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
    };

    const remainingServerMs = Math.max(2_000, SERVER_DEADLINE_MS - (Date.now() - requestStartMs));
    return await withHardTimeout(runSolveAndAudit(), remainingServerMs, 'SERVER_GENERATION_TIMEOUT');
  } catch (error) {
    if (error instanceof Error && error.message === 'SERVER_GENERATION_TIMEOUT') {
      logTimings(504, { code: 'GENERATION_TIMEOUT', buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor });
      return {
        status: 504,
        json: {
          error: {
            code: 'GENERATION_TIMEOUT',
            message: 'Project generation exceeded the 20s server deadline. Try adjusting plot size or flat mix.',
          },
        },
      };
    }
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

