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
  GeminiProvider, type BaseAIProvider,
  synthesizeCanonicalBuilding,
} from '@ai-floor-planner/ai-orchestration';
import {
  AreaInputError, areaRequirements, canonicalGeometryHash, computeUnitAllowedRange, evaluateOptimizedSizing,
  getBuildingArchetype, normalizeAreaConfig, checkApartmentFeasibility,
  evaluatePlotShapeFeasibility,
  validateAndNormalizeParcel, effectiveParcelSetbacks,
  DEFAULT_GEMINI_MODEL,
  isMatchingMassing,
  mapBuildingShapeToMassingShape,
  mapMassingShapeToBuildingShape,
  type BuildingMassingShape,
  type BuildingShape,
  type CanonicalParcelInput,
  type MultiSheetApartmentConfig,
  type NormalizedParcel,
  type UnitSizingBoundInput,
} from '@ai-floor-planner/core';
import {
  computeParcelBuildableRegions,
  findRigidPlacementForPolygonsInParcel,
  type ParcelBuildableResult,
} from '@ai-floor-planner/geometry-engine';
import {
  applyRigidTransformToBuilding,
  floorFootprintPolygons,
  rankedAdaptiveSpansForParcel,
  verifyApartmentOwnershipConsistency,
  verifyBuildingInParcel,
  auditWingPlan, apartmentBudgetFailure, withAreaAssessment, evaluateDesign, evaluateUDCPRCompliance, isMeasuredFamily,
  diagnoseExactTargetPrecision,
  CRUCIFORM_VARIANT,
  evaluateArchitecturalComplianceScore,
  executeAuditedPlanningPipeline,
  generateApartmentOutcome,
  scoreArchitecturalPlan,
} from '@ai-floor-planner/planning-engine';
import type { RouteResponse } from './evaluation-routes.js';
import { extractTruthfulProjectStatus } from '../services/project-status.js';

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
  parcel?: NormalizedParcel;
  buildable?: ParcelBuildableResult;
  parcelIssues?: readonly unknown[];
} | null {
  if (!isRecord(body)) return null;

  const rawConfig = isRecord(body.config) ? body.config : body;
  if (rawConfig !== body && ['areaMode','areaContractVersion','units','areaTargetScope','targetAreaSqFt','customAreaConfig','efficiency','visitorParkingPercent','parkingMode']
    .some(key => key in body)) throw new AreaInputError('config', 'Provide area settings in one place.');
  if (rawConfig.areaMode === null || (rawConfig.areaContractVersion !== undefined && !rawConfig.areaMode)) {
    throw new AreaInputError('areaMode', 'Choose an explicit generation mode.');
  }
  if ((rawConfig.finishedGroundElevationMm !== undefined && !Number.isFinite(rawConfig.finishedGroundElevationMm)) ||
      (rawConfig.plinthFloorLevel !== undefined && !Number.isSafeInteger(rawConfig.plinthFloorLevel))) return null;
  const rawParcelObj = isRecord(rawConfig.parcel)
    ? (rawConfig.parcel as unknown as CanonicalParcelInput)
    : isRecord(rawConfig.siteParcel)
      ? (rawConfig.siteParcel as unknown as CanonicalParcelInput)
      : isRecord(rawConfig.plotBoundary) && Array.isArray((rawConfig.plotBoundary as { points?: unknown }).points)
        ? ({
            outerMm: (rawConfig.plotBoundary as { points: Array<{ x: number; y: number }> }).points,
            ...(rawConfig.northVectorXY ? { northVectorXY: rawConfig.northVectorXY as [number, number] } : {}),
          } satisfies CanonicalParcelInput)
        : undefined;

  let parcel: NormalizedParcel | undefined;
  let buildable: ParcelBuildableResult | undefined;
  let parcelIssues: readonly unknown[] = [];

  if (rawParcelObj) {
    const regArea = isRecord(rawConfig.regulatoryContext) && typeof rawConfig.regulatoryContext.plotAreaSqm === 'number'
      ? rawConfig.regulatoryContext.plotAreaSqm
      : undefined;
    const rawW = rawConfig.plotWidthMm !== undefined ? Number(rawConfig.plotWidthMm) : undefined;
    const rawD = rawConfig.plotDepthMm !== undefined ? Number(rawConfig.plotDepthMm) : undefined;
    const vRes = validateAndNormalizeParcel(rawParcelObj, {
      ...(regArea !== undefined ? { declaredPlotAreaSqm: regArea } : {}),
      // Enforce declared dimension conflict checks whenever explicit width/depth are supplied alongside a parcel.
      ...(rawW !== undefined && Number.isFinite(rawW) && rawW > 0 ? { declaredPlotWidthMm: rawW } : {}),
      ...(rawD !== undefined && Number.isFinite(rawD) && rawD > 0 ? { declaredPlotDepthMm: rawD } : {}),
      ...(rawConfig.setbacksMm ? { defaultSetbacks: rawConfig.setbacksMm as any } : {}),
      ...(Array.isArray(rawConfig.roadAccessSides) && rawConfig.roadAccessSides.length > 0
        ? { defaultRoadFacing: rawConfig.roadAccessSides[0] as any }
        : {}),
      ...(Number.isFinite(Number(rawConfig.roadWidthMm)) ? { defaultRoadWidthMm: Number(rawConfig.roadWidthMm) } : {}),
    });
    if (!vRes.valid || !vRes.parcel) {
      parcelIssues = vRes.issues;
      return {
        config: null as unknown as MultiSheetApartmentConfig,
        seed: 1,
        rejectedTopologyHashes: [],
        parcelIssues,
      };
    }
    parcel = vRes.parcel;
    buildable = computeParcelBuildableRegions(parcel);
  }

  const plotWidthMm = parcel ? parcel.bboxMm.width : Number(rawConfig.plotWidthMm);
  const plotDepthMm = parcel ? parcel.bboxMm.height : Number(rawConfig.plotDepthMm);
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

  // For axis-aligned rectangular parcels, reconcile per-edge parcel setbacks into
  // config.setbacksMm using the stricter of legacy and edge-specific setbacks so
  // deep edge setbacks (e.g. P01deep / deepReal) are never silently bypassed.
  const effectiveSetbacksMm = effectiveParcelSetbacks(parcel, rawConfig.setbacksMm as MultiSheetApartmentConfig['setbacksMm']);

  const config: MultiSheetApartmentConfig = {
    ...(rawConfig as unknown as MultiSheetApartmentConfig),
    plotWidthMm,
    plotDepthMm,
    ...(effectiveSetbacksMm ? { setbacksMm: effectiveSetbacksMm } : {}),
    spaceBlueprint: undefined,
    areaMode: (rawConfig.areaMode ?? (rawConfig.targetAreaSqFt ? undefined : 'auto_built_up')) as MultiSheetApartmentConfig['areaMode'],
    includeStudyRoom: rawConfig.includeStudyRoom === true,
    interFlatOtsMode: rawConfig.interFlatOtsMode === 'none' || (rawConfig.interFlatOtsMode===undefined && /\bno\s+ots\b/i.test(String(rawConfig.aiPrompt??''))) ? 'none' : 'compact_ots',
    ...(resolvedBuildingShape ? { buildingShape: resolvedBuildingShape } : {}),
    ...(resolvedMassingShape ? { buildingMassingShape: resolvedMassingShape } : {}),
  };
  const seedRaw = body.seed ?? config.generationSeed ?? 1;
  if (config.areaContractVersion && (!Number.isSafeInteger(seedRaw) || Number(seedRaw) < 1 ||
      (body.seed !== undefined && config.generationSeed !== undefined && body.seed !== config.generationSeed))) {
    throw new AreaInputError('seed', 'Provide one consistent positive integer seed.');
  }
  const seed = Number.isFinite(Number(seedRaw)) ? Math.max(1, Math.floor(Number(seedRaw))) : 1;

  const rejectedRaw = body.rejectedTopologyHashes ?? config.rejectedTopologyHashes ?? [];
  const rejectedTopologyHashes = Array.isArray(rejectedRaw)
    ? rejectedRaw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const normalized = normalizeAreaConfig(config);
  return {
    config: normalized.areaContractVersion ? { ...normalized, generationSeed: seed, rejectedTopologyHashes } : normalized,
    seed,
    rejectedTopologyHashes,
    ...(parcel ? { parcel } : {}),
    ...(buildable ? { buildable } : {}),
  };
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
  if (isRecord(body) && body.deterministicOnly === true) deps = {...deps,gemini:null};
  const requestStartMs = Date.now();
  // Reserve time for the exact floor integration and final regulatory
  // report before the browser's 180 s deadline. This does not extend
  // the AI request budget or the opportunity to try a different layout.
  const SERVER_DEADLINE_MS = 150_000;
  const REPAIR_WINDOW_MS = 17_000;
  const remainingServerMs = () => SERVER_DEADLINE_MS - (Date.now() - requestStartMs);
  // A timer cannot interrupt synchronous geometry. Check elapsed time
  // between heavy stages as well as racing asynchronous work below.
  const checkDeadline = () => {
    if (remainingServerMs() <= 0) throw new Error('SERVER_GENERATION_TIMEOUT');
  };
  const trace = (step: string, extra?: string) =>
    console.log('[generate:trace]', step, Date.now() - requestStartMs, ...(extra ? [extra] : []));
  trace('start');
  const structuralPreSolveMs = 0;
  let feasibilityMs = 0;
  let aiStrategistMs = 0;
  let solverMs = 0;
  let auditAndRepairMs = 0;
  let finalAssessmentMs = 0;
  let aiFallbackReason: string | undefined;
  const sanitizeSecretText = (raw: string) =>
    raw
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
      .replace(/AQ\.[0-9A-Za-z_.-]{20,}/g, '[REDACTED_GEMINI_KEY]')
      .replace(/([?&]key=)[^&\s"'`]+/gi, '$1[REDACTED]');

  const logTimings = (outcomeStatus: number, extra?: Record<string, unknown>) => {
    const totalMs = Date.now() - requestStartMs;
    const safeReason = aiFallbackReason ? sanitizeSecretText(aiFallbackReason) : undefined;
    console.log(
      '[generate]',
      JSON.stringify({
        status: outcomeStatus,
        feasibilityMs,
        aiStrategistMs,
        solverMs,
        auditAndRepairMs,
        finalAssessmentMs,
        structuralPreSolveMs,
        totalMs,
        ...(safeReason ? { aiFallbackReason: safeReason, ...(safeReason === 'quota_exhausted' ? {aiFallback: 'quota_exhausted'} : {}) } : {}),
        ...(extra ?? {}),
      }),
    );
  };

  if (isRecord(body)) {
    const config = isRecord(body.config) ? body.config : body;
    const values = (field:string) => [body[field],config[field]].filter((v):v is string=>typeof v==='string' && !!v.trim()).map(v=>v.trim());
    const shapes=values('buildingShape').map(s=>s.toLowerCase());
    const masses=values('buildingMassingShape');
    if (new Set(shapes).size>1 || new Set(masses).size>1 ||
      !isMatchingMassing(shapes[0], masses[0]) ||
      [body, config].some(record => ['buildingShape','buildingMassingShape'].some(key =>
        record[key] != null && typeof record[key] !== 'string'))) {
      return {status:400,json:{error:{code:'CONFLICTING_SHAPE',message:'Reselect a single building shape and matching massing. No plan was substituted.'}}};
    }
  }
  trace('before:parseGenerationRequest');
  let parsed;
  try {
    parsed = parseGenerationRequest(body);
  } catch (error) {
    if (!(error instanceof AreaInputError)) throw error;
    return { status: 400, json: { error: { code: 'INVALID_AREA_INPUT', field: error.field, message: error.message } } };
  }
  if (parsed && parsed.parcelIssues && parsed.parcelIssues.length > 0) {
    return {
      status: 400,
      json: {
        error: {
          code: 'INVALID_SITE_BOUNDARY',
          state: 'INVALID_INPUT',
          message: 'Submitted plot boundary failed geometric or area validation. No rectangle was substituted.',
          issues: parsed.parcelIssues,
        },
        issues: parsed.parcelIssues,
      },
    };
  }
  if (parsed?.parcel && parsed.buildable?.empty) {
    const deficit = parsed.buildable.minDeficitMm;
    logTimings(422, { code: 'EMPTY_BUILDABLE_ENVELOPE' });
    return {
      status: 422,
      json: {
        error: {
          code: 'EMPTY_BUILDABLE_ENVELOPE',
          state: 'PROVEN_INFEASIBLE',
          message: deficit > 0
            ? `Plot setbacks consume the entire parcel (deficit: ${deficit.toFixed(0)} mm between edges ${parsed.buildable.limitingEdgeIds.join(' and ')}). No buildable envelope exists.`
            : 'Plot setbacks and exclusions consume the entire parcel. No buildable envelope exists.',
          deficitMm: deficit,
          limitingEdgeIds: parsed.buildable.limitingEdgeIds,
        },
        siteAnalysis: {
          outerAreaM2: parsed.parcel.outerAreaM2,
          netParcelAreaM2: parsed.parcel.netParcelAreaM2,
          buildableAreaM2: 0,
          regions: [],
          siteGeometryHash: parsed.parcel.siteGeometryHash,
        },
      },
    };
  }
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

  const requirements = areaRequirements(parsed.config);
  const rawPrompt = String(parsed.config.aiPrompt ?? '');
  if (
    parsed.config.sizingStrategy === 'exact_carpet' &&
    parsed.config.areaMode === 'auto_built_up'
  ) {
    logTimings(422, { code: 'AREA_INTENT_CONFLICT' });
    return {
      status: 422,
      json: {
        error: {
          code: 'AREA_INTENT_CONFLICT',
          message:
            'sizingStrategy "exact_carpet" requires explicit apartment targets (areaMode "specified_unit_areas"), not automatic sizing ("auto_built_up").',
          suggestedModes: ['specified_unit_areas'],
        },
      },
    };
  }
  if (parsed.config.sizingStrategy === 'optimized_range') {
    const rawTol = parsed.config.sizingTolerancePct;
    if (rawTol !== undefined && (!Number.isFinite(rawTol) || rawTol < 0 || rawTol > 50)) {
      logTimings(422, { code: 'INVALID_SIZING_INPUT' });
      return {
        status: 422,
        json: {
          error: {
            code: 'INVALID_SIZING_INPUT',
            message: `Invalid sizingTolerancePct (${String(rawTol)}): must be between 0 and 50.`,
          },
        },
      };
    }
    const tolPct = rawTol ?? 5;
    const units = parsed.config.units ?? [];
    if (units.length === 0) {
      logTimings(422, { code: 'INVALID_SIZING_INPUT' });
      return {
        status: 422,
        json: {
          error: {
            code: 'INVALID_SIZING_INPUT',
            message: 'sizingStrategy "optimized_range" requires per-apartment unit specifications.',
          },
        },
      };
    }
    const seenAreaIds = new Set<string>();
    for (let idx = 0; idx < units.length; idx++) {
      const u = units[idx] as {
        areaId?: string;
        bhkType: string;
        targetCarpetSqFt?: number;
        sizingHintSqFt?: number;
        customMinSqFt?: number;
        customMaxSqFt?: number;
      };
      const areaId = u.areaId ?? `flat_${String(idx + 1).padStart(2, '0')}`;
      if (seenAreaIds.has(areaId)) {
        logTimings(422, { code: 'INVALID_SIZING_INPUT' });
        return {
          status: 422,
          json: {
            error: {
              code: 'INVALID_SIZING_INPUT',
              message: `Duplicate apartment areaId "${areaId}". Each apartment must have a unique areaId.`,
            },
          },
        };
      }
      seenAreaIds.add(areaId);
      const hasMin = u.customMinSqFt !== undefined;
      const hasMax = u.customMaxSqFt !== undefined;
      if (hasMin !== hasMax) {
        logTimings(422, { code: 'INVALID_SIZING_INPUT' });
        return {
          status: 422,
          json: {
            error: {
              code: 'INVALID_SIZING_INPUT',
              message: `Specify both customMinSqFt and customMaxSqFt for apartment "${areaId}".`,
            },
          },
        };
      }
      const preferred = u.targetCarpetSqFt ?? u.sizingHintSqFt ?? parsed.config.targetAreaSqFt ?? 0;
      try {
        computeUnitAllowedRange({
          areaId,
          bhkType: u.bhkType,
          preferredCarpetSqFt: preferred,
          ...(hasMin && hasMax
            ? { customMinSqFt: u.customMinSqFt, customMaxSqFt: u.customMaxSqFt }
            : { tolerancePct: tolPct }),
        });
      } catch (err) {
        logTimings(422, { code: 'INVALID_SIZING_INPUT' });
        return {
          status: 422,
          json: {
            error: {
              code: 'INVALID_SIZING_INPUT',
              message: err instanceof Error ? err.message : `Invalid sizing bounds for apartment "${areaId}".`,
            },
          },
        };
      }
    }
  }
  if (
    parsed.config.areaMode === 'auto_built_up' &&
    /\b\d+(?:\.\d+)?\s*(?:ft²|ft2|sq\.?\s*ft\.?)\s*carpet\b/i.test(rawPrompt) &&
    /\buse\s+9\d%\s+of\s+the\s+available\s+span\b|\b(?:utili[sz]e\s+(?:the\s+)?(?:full|entire|maximum)\s+(?:plot|floor|setback|envelope))\b/i.test(rawPrompt)
  ) {
    logTimings(422, { code: 'AREA_INTENT_CONFLICT' });
    return {
      status: 422,
      json: {
        error: {
          code: 'AREA_INTENT_CONFLICT',
          message:
            'The brief mixes explicit per-apartment carpet areas with a full-span utilization instruction while automatic sizing mode is selected. Choose specified_unit_areas for exact targets or remove the exact carpet wording for automatic estimates.',
          suggestedModes: ['specified_unit_areas', 'auto_built_up'],
        },
      },
    };
  }
  let areaFeasibility: ReturnType<typeof checkApartmentFeasibility> | undefined;
  if (requirements && requirements.mode !== 'auto_built_up') {
    const carpetOnly = requirements.units.every(
      u => u.targetBuiltUpSqFt === undefined && u.targetSuperBuiltUpSqFt === undefined,
    );
    const rectangularExact = !parsed.config.buildingShape || parsed.config.buildingShape === 'rectangular';
    const curvedExactSupported =
      parsed.config.balconyGeometry === 'curved_arc' && rectangularExact && carpetOnly;
    if (
      requirements.mode === 'specified_unit_areas' &&
      parsed.config.balconyGeometry &&
      parsed.config.balconyGeometry !== 'straight' &&
      !curvedExactSupported
    ) {
      logTimings(422, { code: 'UNSUPPORTED_COMBINATION' });
      return {
        status: 422,
        json: {
          error: {
            code: 'UNSUPPORTED_COMBINATION',
            cause: 'CURVED_BALCONY_EXACT_UNSUPPORTED',
            message: `Exact per-apartment verification supports straight balconies, or curved_arc outdoor balconies on rectangular carpet-only briefs (received balconyGeometry="${parsed.config.balconyGeometry}", buildingShape="${parsed.config.buildingShape ?? 'rectangular'}", carpetOnly=${carpetOnly}).`,
            supportedBalconyGeometry: rectangularExact && carpetOnly ? ['straight', 'curved_arc'] : ['straight'],
          },
        },
      };
    }
    try {
      areaFeasibility = checkApartmentFeasibility(parsed.config, requirements);
    } catch (error) {
      if (!(error instanceof AreaInputError)) throw error;
      return { status: 400, json: { error: { code: 'INVALID_AREA_INPUT', field: error.field, message: error.message } } };
    }
    const conflict = areaFeasibility.conflicts[0];
    if (conflict) {
      logTimings(422, { code: conflict.code });
      return { status: 422, json: { areaFeasibility, error: {
        ...conflict, requiredMm2: areaFeasibility.minimumNonVoidMm2, availableMm2: areaFeasibility.availableMm2,
      } } };
    }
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
  const providerModel = deps.gemini?.getModelInfo?.().model ?? DEFAULT_GEMINI_MODEL;
  const proposalParams = {
    model: providerModel,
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
            const stratReason = sanitizeSecretText(
              err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.',
            );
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
          aiFallbackReason = sanitizeSecretText(
            err instanceof Error ? err.message : 'AI space strategist fell back to deterministic Wing-Frame blueprint.',
          );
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

    // Suggestions and repair retries cannot replace the user's recorded area brief.
    const preserveBrief = (candidate: MultiSheetApartmentConfig): MultiSheetApartmentConfig => {
      if (parsed.config.buildingShape) candidate={...candidate,buildingShape:parsed.config.buildingShape,
        buildingMassingShape:parsed.config.buildingMassingShape,crescentVersion:parsed.config.crescentVersion};
      return requirements ? { ...candidate, areaMode: parsed.config.areaMode, areaContractVersion: parsed.config.areaContractVersion,
        areaTargetScope: parsed.config.areaTargetScope, efficiency:parsed.config.efficiency,
        parkingMode:parsed.config.parkingMode, visitorParkingPercent:parsed.config.visitorParkingPercent,
        regulatoryContext:parsed.config.regulatoryContext, customAreaConfig: parsed.config.customAreaConfig,
        targetAreaSqFt: parsed.config.targetAreaSqFt, units: parsed.config.units, flatsPerFloor: parsed.config.flatsPerFloor } : candidate;
    };
    proposalResult = { ...proposalResult, enrichedConfig: preserveBrief(proposalResult.enrichedConfig) };
    let rejectedStrategy = false;
    const runSolveAndAudit = async (): Promise<RouteResponse> => {
    const solverStartMs = Date.now();
    trace('before:executeAuditedPlanningPipeline(1)');
    let pipelineResult = await executeAuditedPlanningPipeline(proposalResult.enrichedConfig);
    checkDeadline();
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
      (parsed.config.buildingShape === 'curved_arc' && parsed.config.crescentVersion === 1) ||
      parsed.config.buildingShape === 'y_shape_triwing' ||
      parsed.config.buildingShape === 'triangle_wedge';
    const fixedCruciform = pipelineResult.building.metadata.generationReport?.selectedVariant === CRUCIFORM_VARIANT;
    // Escalate deterministically at most once using remaining server budget rather
    // than an elapsed threshold that expires during normal AI strategy calls.
    const shouldRetryCompliance =
      !fixedCruciform &&
      !complianceReport.passed &&
      (!isRadialWingShape || Boolean(strategy));
    for (let retryIdx = 1; shouldRetryCompliance && retryIdx <= 1 && remainingServerMs() > 35_000; retryIdx++) {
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
      const retryPipeline = await executeAuditedPlanningPipeline(preserveBrief(retryProposal.enrichedConfig));
      checkDeadline();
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
          aiFallbackReason = 'deterministic_repair';
        }
        proposalResult = { ...retryProposal, enrichedConfig: preserveBrief(retryProposal.enrichedConfig), telemetry: initialTelemetry };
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
    checkDeadline();
    if (audit.blocking.length && repairPasses < maxRepairPasses && canRepairDeterministically && remainingServerMs() > REPAIR_WINDOW_MS) {
      repairPasses += 1;
      trace('before:repairPass(1)');
      const repairedConfig = preserveBrief({
        ...proposalResult.enrichedConfig,
        generationSeed: parsed.seed + 1,
        spaceBlueprint: undefined,
        // For explicit shapes the strategy can be the only AI input. The discarded
        // strategy must not mark the repaired solver output as a hybrid brief.
        aiTelemetryOverride: strategy && !needsProposalAi ? undefined : proposalResult.enrichedConfig.aiTelemetryOverride,
      });
      pipelineResult = await executeAuditedPlanningPipeline(repairedConfig);
      checkDeadline();
      if (strategy) {
        strategy = undefined;
        aiFallbackReason = 'deterministic_repair';
      }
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


    const warnings = [...feasibility.advisories, ...audit.warnings];
    if (rejectedStrategy) warnings.push('The proposed layout failed mandatory checks. The original brief was regenerated deterministically and rechecked.');
    const fallback = aiFallbackReason ?? '';
    const reason = strategy ? undefined : !deps.gemini ? 'no_key'
      : fallback === 'deterministic_repair' ? 'deterministic_repair'
      : (deps.gemini instanceof GeminiProvider && deps.gemini.getGenerationHealth()?.status === 'AUTH_FAILED') ||
        /401|403|PERMISSION_DENIED|UNAUTHENTICATED/i.test(fallback) ? 'permission_denied'
      : /429|quota_exhausted|RESOURCE_EXHAUSTED/i.test(fallback) ? 'quota_429'
      : /timeout|timed out|exceeded .*budget|abort/i.test(fallback) || !fallback ? 'timeout'
      : /blueprint|assignment|budget outside|invalid|JSON|schema|wing dimensions|room budget|orientation/i.test(fallback) ? 'schema_invalid'
      : /network|fetch failed|ECONN/i.test(fallback) ? 'network_error' : 'provider_error';
    const sanitizeProvText = (raw: string) =>
      raw
        .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
        .replace(/AQ\.[0-9A-Za-z_.-]{20,}/g, '[REDACTED_GEMINI_KEY]')
        .replace(/([?&]key=)[^&\s"'`]+/gi, '$1[REDACTED]');

    const aiStatus = { aiGuided: Boolean(strategy), aiModel: providerModel,
      aiLatencyMs: strategy?.latencyMs ?? aiStrategistMs, aiFallbackReason: reason };
    const generationProvenance = {
      revision: synthesizedBase.version ?? 1,
      outcome: (strategy ? 'ai_guided' : 'deterministic_fallback') as 'ai_guided' | 'deterministic_fallback',
      providerAttempted: Boolean(deps.gemini && !isSpaceStrategyQuotaCoolingDown(deps.gemini)),
      providerModel,
      ...(strategy ? {} : { fallbackReason: reason, fallbackDetail: sanitizeProvText(aiFallbackReason || reason || 'deterministic') }),
      recordedAt: new Date().toISOString(),
      note: strategy
        ? 'AI spatial guidance applied when generating this revision; geometry synthesized deterministically.'
        : 'Deterministic synthesis generated this revision (independent of current /api/health availability).',
    };
    const archSpec = getBuildingArchetype(parsed.config.archetypeId);
    const defaultStructuralPrefs = {
      columnType: archSpec.defaultColumnType,
      framingSystem: archSpec.recommendedFraming,
      concreteGrade: archSpec.defaultConcreteGrade,
      steelGrade: archSpec.defaultSteelGrade,
      importanceFactor: archSpec.defaultImportanceFactor,
      ...(parsed.config.structuralPreferences ?? {}),
    };
    const finalCandidate = {
      ...synthesizedBase,
      qualityScore,
      metadata: {
        ...synthesizedBase.metadata,
        archetypeId: synthesizedBase.metadata?.archetypeId ?? parsed.config.archetypeId ?? archSpec.id,
        staircaseStyleId: synthesizedBase.metadata?.staircaseStyleId ?? parsed.config.staircaseStyleId ?? archSpec.defaultStaircaseStyle,
        exteriorEditSpec: synthesizedBase.metadata?.exteriorEditSpec ?? archSpec.exteriorPreset,
        structuralPreferences: synthesizedBase.metadata?.structuralPreferences ?? defaultStructuralPrefs,
        qualityScore,
        scoreProvenance: {
          buildingScoreStage: 'POST_SYNTHESIS',
          metadataScoreStage: 'POST_SYNTHESIS',
          ruleVersion: 1,
          revision: synthesizedBase.version ?? 1,
          synced: true,
        },
        generationBrief: {
          ...synthesizedBase.metadata?.generationBrief,
          source: strategy ? 'HYBRID' as const : 'DETERMINISTIC' as const,
          units: requirements ? parsed.config.units! : synthesizedBase.metadata?.generationBrief?.units ?? parsed.config.units ?? [],
          generationSeed: parsed.seed,
          ...(requirements ? { rejectedTopologyHashes: parsed.rejectedTopologyHashes } : {}),
          requestedBuildingShape:
            parsed.config.buildingShape ??
            synthesizedBase.metadata?.generationBrief?.requestedBuildingShape ??
            synthesizedBase.metadata?.generationBrief?.buildingShape,
          effectiveBuildingShape:
            synthesizedBase.metadata?.generationBrief?.effectiveBuildingShape ??
            synthesizedBase.metadata?.generationBrief?.buildingShape,
        },
        generationProvenance,
        spaceStrategy: {
          audit,
          model: strategy?.model,
          latencyMs: strategy?.latencyMs ?? aiStrategistMs,
          repairPasses,
          ...(aiFallbackReason ? { aiFallbackReason: sanitizeProvText(aiFallbackReason), ...(aiFallbackReason === 'quota_exhausted' ? {aiFallback: 'quota_exhausted'} : {}) } : {}),
          timings: { feasibilityMs, aiStrategistMs, solverMs, auditAndRepairMs, structuralPreSolveMs, totalMs },
          ...aiStatus,
          strategySummary: strategy?.blueprint.designNotes ?? 'Deterministic Wing-Frame blueprint.',
          blueprint: strategy?.blueprint,
        },
      },
    };
    const finalAssessmentStartMs = Date.now();
    trace('before:withAreaAssessment');
    const synthesizedBuilding = withAreaAssessment(finalCandidate, requirements);
    trace('after:withAreaAssessment');
    checkDeadline();
    let assessment = synthesizedBuilding.metadata.areaAssessment;
    const measuredPlate = isMeasuredFamily(synthesizedBuilding.metadata.generationReport?.selectedFamily);
    // Evaluate design & score first so finalReturnedBuilding carries the final
    // metadata before evaluateUDCPRCompliance computes canonicalBuildingHash
    // (guaranteeing isUDCPRReportCurrent(udcprReport, building) === true).
    trace('before:evaluateUDCPRCompliance');
    const finalDesignEval = evaluateDesign(synthesizedBuilding);
    const finalGeoHash = canonicalGeometryHash(synthesizedBuilding);
    qualityScore = scoreArchitecturalPlan(synthesizedBuilding);
    const finalScoreProvenance = {
      buildingScoreStage: 'FINAL_ASSESSED',
      metadataScoreStage: 'FINAL_ASSESSED',
      ruleVersion: qualityScore.breakdown?.ruleVersion ?? 1,
      revision: synthesizedBuilding.version ?? 1,
      geometryHash: finalGeoHash,
      stale: false,
      synced: true,
    };
    let finalReturnedBuilding = {
      ...synthesizedBuilding,
      qualityScore,
      metadata: {
        ...synthesizedBuilding.metadata,
        qualityScore,
        scoreProvenance: finalScoreProvenance,
      },
    } as typeof synthesizedBuilding;
    let udcprReport = evaluateUDCPRCompliance(finalReturnedBuilding);
    const pipelineIsValid = pipelineResult.validationReport.isValid;
    let finalValidationReport = {
      ...pipelineResult.validationReport,
      ...finalDesignEval,
      issues: finalDesignEval.warnings,
      // Keep hard HTTP 422 gate bound to the pipeline residential/structural validator,
      // while reporting full-building evaluateDesign health identically to PUT /canonical
      // inside validationReport.geometryHealthy and projectStatus.assessments.geometryValidation.
      isValid: finalDesignEval.geometryHealthy && pipelineIsValid,
      geometryHash: finalGeoHash,
    };
    finalAssessmentMs = Date.now() - finalAssessmentStartMs;
    trace('after:evaluateUDCPRCompliance', udcprReport.status);
    checkDeadline();
    pipelineResult = { ...pipelineResult, udcprReport, regulatoryStatus: udcprReport.status, validationReport: finalValidationReport };
    // Compute truthful multi-domain status from a shallow view so we never mutate
    // synthesizedBuilding after evaluateUDCPRCompliance (preserving its report hash).
    let projectStatus = extractTruthfulProjectStatus({
      ...finalReturnedBuilding,
      metadata: {
        ...finalReturnedBuilding.metadata,
        complianceReport,
        validationReport: finalValidationReport,
        udcprReport,
        regulatoryStatus: udcprReport.status,
      },
    } as typeof synthesizedBuilding);
    if (measuredPlate && udcprReport.status === 'NOT_VERIFIED') {
      warnings.push('Regulatory checks are incomplete. This apartment is a draft for professional review.');
    }
    if (assessment?.status === 'BLOCKED' && requirements?.mode !== 'auto_built_up') {
      const precisionIssues =
        requirements?.mode === 'specified_unit_areas'
          ? (requirements.units ?? [])
              .filter(u => typeof u.targetCarpetSqFt === 'number' && u.targetCarpetSqFt > 0)
              .map(u => ({ areaId: u.areaId, targetCarpetSqFt: u.targetCarpetSqFt!, ...diagnoseExactTargetPrecision(u.targetCarpetSqFt!) }))
              .filter(d => !d.exactIntegerMm2)
          : [];
      const firstPrec = precisionIssues[0];
      logTimings(422, { code: firstPrec ? 'EXACT_PRECISION_UNSUPPORTED' : 'AREA_REQUIREMENTS_UNMET' });
      return { status: 422, json: {
        error: {
          code: 'AREA_REQUIREMENTS_UNMET',
          ...(firstPrec ? { cause: 'EXACT_PRECISION_UNSUPPORTED' } : {}),
          message: firstPrec
            ? firstPrec.message
            : assessment.outcome === 'NOT_VERIFIED'
              ? 'Area measurements could not be verified. Inspect the draft and review the listed issues.'
              : 'No verified exact fit was found. Inspect the draft and review the apartment sizes or layout.',
          ...(precisionIssues.length ? { precisionDiagnostics: precisionIssues } : {}),
        },
        diagnosticCandidate: finalReturnedBuilding, areaAssessment: assessment, areaFeasibility, warnings,
        validationReport: pipelineResult.validationReport, regulatoryStatus: pipelineResult.regulatoryStatus,
        udcprReport: pipelineResult.udcprReport, qualityScore, projectStatus, ...aiStatus,
      } };
    }
    const budgetFailure = apartmentBudgetFailure(assessment,requirements);
    if (budgetFailure) {
      logTimings(422, {code:'PROJECT_BUDGET_UNMET'});
      return { status:422, json: { error:{code:'PROJECT_BUDGET_UNMET', message:budgetFailure},
        diagnosticCandidate:finalReturnedBuilding, areaAssessment:assessment, areaFeasibility, warnings,
        regulatoryStatus:pipelineResult.regulatoryStatus, udcprReport:pipelineResult.udcprReport, qualityScore, projectStatus, ...aiStatus } };
    }
    if (parsed.config.sizingStrategy === 'optimized_range' && assessment?.rows?.length) {
      const tolPct = parsed.config.sizingTolerancePct ?? 5;
      const specs: UnitSizingBoundInput[] = (parsed.config.units ?? []).map((u, idx) => {
        const areaId = (u as { areaId?: string }).areaId ?? `flat_${String(idx + 1).padStart(2, '0')}`;
        const preferred =
          (u as { targetCarpetSqFt?: number; sizingHintSqFt?: number }).targetCarpetSqFt ??
          (u as { sizingHintSqFt?: number }).sizingHintSqFt ??
          parsed.config.targetAreaSqFt ??
          0;
        const customMin = (u as { customMinSqFt?: number }).customMinSqFt;
        const customMax = (u as { customMaxSqFt?: number }).customMaxSqFt;
        return {
          areaId,
          bhkType: u.bhkType,
          preferredCarpetSqFt: preferred,
          ...(customMin !== undefined && customMax !== undefined
            ? { customMinSqFt: customMin, customMaxSqFt: customMax }
            : { tolerancePct: tolPct }),
        };
      });
      const measured = assessment.rows
        .filter((r) => typeof r.measuredMm2?.targetCarpetSqFt === 'number')
        .map((r) => ({
          floorId: r.floorId,
          level: r.level,
          unitId: r.unitId,
          areaId: r.request?.areaId ?? r.unitId,
          measuredCarpetMm2: r.measuredMm2.targetCarpetSqFt as number,
        }));
      const optimizedEval = evaluateOptimizedSizing(measured, specs);
      if (!optimizedEval.passed) {
        logTimings(422, { code: 'OPTIMIZED_SIZING_OUT_OF_RANGE' });
        const sample = optimizedEval.violations[0];
        return {
          status: 422,
          json: {
            error: {
              code: 'OPTIMIZED_SIZING_OUT_OF_RANGE',
              message: sample
                ? `Apartment ${sample.areaId} on floor ${sample.level} measured ${sample.measuredSqFt.toFixed(2)} sq ft, outside allowed [${sample.minSqFt.toFixed(2)}, ${sample.maxSqFt.toFixed(2)}] sq ft.`
                : 'One or more apartments fell outside the selected optimized sizing range.',
            },
            optimizedSizing: optimizedEval,
            diagnosticCandidate: finalReturnedBuilding,
            areaAssessment: assessment,
            areaFeasibility,
            warnings,
            validationReport: pipelineResult.validationReport,
            regulatoryStatus: pipelineResult.regulatoryStatus,
            udcprReport: pipelineResult.udcprReport,
            qualityScore,
            projectStatus,
            ...aiStatus,
          },
        };
      }
      warnings.push(`Optimized sizing verified: ${optimizedEval.passedCount}/${optimizedEval.checkedCount} apartments within requested range.`);
    }
    if (assessment?.floorBudgets?.some(b=>b.status==='OVER_LIMIT')) warnings.push('The preferred loading limit was exceeded.');
    if (assessment?.parking) warnings.push('Marked parking is provisional. Vehicle access and structural clearance need review.');
    const heights = finalReturnedBuilding.metadata.heightAudit;
    if (measuredPlate && heights) warnings.push(...heights.review);
    if (heights?.errors.length || pipelineResult.regulatoryStatus === 'VIOLATION' ||
        !pipelineIsValid || complianceReport.redConflictCount > 0) {
      logTimings(422, { code: 'PLAN_QUALITY_ERROR' });
      return { status: 422, json: {
        error: { code: 'PLAN_QUALITY_ERROR', message: heights?.errors[0] ??
          pipelineResult.udcprReport.rulesChecked.find(r => r.status === 'VIOLATION')?.description ??
          'The layout failed mandatory building checks. Review the reported conflicts.' },
        diagnosticCandidate: finalReturnedBuilding, areaAssessment: assessment, areaFeasibility, warnings,
        validationReport: pipelineResult.validationReport, regulatoryStatus: pipelineResult.regulatoryStatus,
        udcprReport: pipelineResult.udcprReport, complianceReport, qualityScore, projectStatus, ...aiStatus,
      } };
    }
    // Batch 01.14 Recovery (R1-R6): Whenever a canonical parcel is present (including
    // axis-aligned rectangles with edge-specific setbacks), enforce full parcel
    // containment, canonical ownership/furniture parity, and fresh post-placement
    // revalidation on the exact returned building.
    let parcelPlacement: Record<string, unknown> | undefined;
    if (parsed.parcel && parsed.buildable) {
      const parcel = parsed.parcel;
      const buildable = parsed.buildable;
      const isNonOriginOrIrregular =
        !parcel.isAxisAlignedRectangle ||
        parcel.bboxMm.x !== 0 ||
        parcel.bboxMm.y !== 0 ||
        Math.abs(parcel.northAngleDeg) > 0.01;

      const revalidateAndCommitPlaced = (
        placed: typeof synthesizedBuilding,
        pipeRef: typeof pipelineResult,
        meta: Record<string, unknown>,
      ): boolean => {
        const tag = String(meta.mode ?? 'unknown');
        const vChk = verifyBuildingInParcel(placed, parcel);
        if (!vChk.allInside) {
          trace(`revalidate:reject:${tag}:parcel`, `out=${vChk.worstOutsideAreaMm2.toFixed(1)} surp=${vChk.minEdgeMarginSurplusMm.toFixed(1)} edges=${vChk.violatingEdgeIds.join(',')}`);
          return false;
        }
        const ownChk = verifyApartmentOwnershipConsistency(placed);
        if (!ownChk.consistent) {
          trace(`revalidate:reject:${tag}:ownership`, ownChk.issues.slice(0, 3).join(' | '));
          return false;
        }
        const placedWithArea = withAreaAssessment(placed, requirements);
        const placedArea = placedWithArea.metadata.areaAssessment;
        if (placedArea?.status === 'BLOCKED' && requirements?.mode !== 'auto_built_up') {
          trace(`revalidate:reject:${tag}:area`, `${placedArea.status}/${placedArea.outcome} issues=${JSON.stringify((placedArea.issues ?? []).slice(0, 3))}`);
          return false;
        }
        const placedEval = evaluateDesign(placedWithArea);
        if (!placedEval.geometryHealthy || !pipeRef.validationReport.isValid) {
          trace(`revalidate:reject:${tag}:eval`, `geo=${placedEval.geometryHealthy} pipe=${pipeRef.validationReport.isValid} errs=${JSON.stringify((placedEval as any).errors?.slice?.(0,2) ?? (placedEval.warnings ?? []).slice(0,2))}`);
          return false;
        }
        const placedGeoHash = canonicalGeometryHash(placedWithArea);
        const placedScore = scoreArchitecturalPlan(placedWithArea);
        const placedFinal = {
          ...placedWithArea,
          qualityScore: placedScore,
          metadata: {
            ...placedWithArea.metadata,
            qualityScore: placedScore,
            scoreProvenance: {
              buildingScoreStage: 'FINAL_ASSESSED',
              metadataScoreStage: 'FINAL_ASSESSED',
              ruleVersion: placedScore.breakdown?.ruleVersion ?? 1,
              revision: placedWithArea.version ?? 1,
              geometryHash: placedGeoHash,
              stale: false,
              synced: true,
            },
          },
        } as typeof synthesizedBuilding;
        const placedUdcpr = evaluateUDCPRCompliance(placedFinal);
        if (placedUdcpr.status === 'VIOLATION') {
          trace(`revalidate:reject:${tag}:udcpr`, placedUdcpr.rulesChecked.find((r) => r.status === 'VIOLATION')?.description ?? 'VIOLATION');
          return false;
        }
        const placedValidation = {
          ...pipeRef.validationReport,
          ...placedEval,
          issues: placedEval.warnings,
          isValid: placedEval.geometryHealthy && pipeRef.validationReport.isValid,
          geometryHash: placedGeoHash,
        };
        finalReturnedBuilding = placedFinal;
        assessment = placedArea;
        qualityScore = placedScore;
        udcprReport = placedUdcpr;
        finalValidationReport = placedValidation;
        pipelineResult = {
          ...pipeRef,
          building: placedFinal,
          udcprReport: placedUdcpr,
          regulatoryStatus: placedUdcpr.status,
          validationReport: placedValidation,
        };
        projectStatus = extractTruthfulProjectStatus({
          ...placedFinal,
          metadata: {
            ...placedFinal.metadata,
            complianceReport,
            validationReport: placedValidation,
            udcprReport: placedUdcpr,
            regulatoryStatus: placedUdcpr.status,
          },
        } as typeof synthesizedBuilding);
        parcelPlacement = {
          ...meta,
          minEdgeMarginSurplusMm: vChk.minEdgeMarginSurplusMm,
          verified: true,
          ownershipConsistent: true,
          siteGeometryHash: parcel.siteGeometryHash,
        };
        return true;
      };

      if (!isNonOriginOrIrregular) {
        // Attach authoritative parcel/site metadata & re-anchor access points (identity transform).
        const attached = applyRigidTransformToBuilding(
          finalReturnedBuilding,
          parcel,
          buildable.regions,
          { x: 0, y: 0 },
          0,
          { x: 0, y: 0 },
        );
        revalidateAndCommitPlaced(attached, pipelineResult, {
          mode: 'LEGACY_RECT_VERIFIED',
          regionId: buildable.regions[0]?.id ?? 'R0',
          angleDeg: 0,
        });
      }

      if (!parcelPlacement) {
        // Test the actual non-rectangular building room/floor polygons (e.g. T-shape,
        // L-shape, triangle wedge, courtyard wings) instead of inflating concave
        // buildings into an axis-aligned bounding box.
        const fpPolys = finalReturnedBuilding.floors.flatMap((fl) => floorFootprintPolygons(fl));
        const rigidSol = findRigidPlacementForPolygonsInParcel(fpPolys, parcel, buildable.regions, {
          allowRotation: true,
          requireRoadAccess: true,
        });
        if (rigidSol) {
          const placed = applyRigidTransformToBuilding(
            finalReturnedBuilding,
            parcel,
            buildable.regions,
            rigidSol.pivotMm,
            rigidSol.angleRad,
            rigidSol.translateMm,
          );
          revalidateAndCommitPlaced(placed, pipelineResult, {
            mode: 'RIGID_PLACEMENT',
            regionId: rigidSol.regionId,
            angleDeg: Math.round(((rigidSol.angleRad * 180) / Math.PI) * 100) / 100,
          });
        }
      }

      if (!parcelPlacement) {
        // Phase 01.14.6: Adaptive re-solve inside ranked inscribed buildable spans.
        const spans = rankedAdaptiveSpansForParcel(parcel, buildable.regions).slice(0, 2);
        for (const span of spans) {
          if (remainingServerMs() < 10_000) break;
          try {
            const adaptedCfg: MultiSheetApartmentConfig = {
              ...proposalResult.enrichedConfig,
              parcel: undefined,
              siteParcel: undefined,
              plotBoundary: undefined,
              plotWidthMm: Math.floor(span.width),
              plotDepthMm: Math.floor(span.height),
              setbacksMm: { front: 0, rear: 0, left: 0, right: 0 },
              lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
            };
            const adaptedPipe = await executeAuditedPlanningPipeline(adaptedCfg);
            const adaptedSynth = synthesizeCanonicalBuilding(adaptedPipe.building);
            const aPts = adaptedSynth.floors.flatMap((fl) => floorFootprintPolygons(fl)).flatMap((p) => p.points);
            if (!aPts.length) continue;
            const aMinX = Math.min(...aPts.map((p) => p.x));
            const aMaxX = Math.max(...aPts.map((p) => p.x));
            const aMinY = Math.min(...aPts.map((p) => p.y));
            const aMaxY = Math.max(...aPts.map((p) => p.y));
            const aPivot = { x: (aMinX + aMaxX) / 2, y: (aMinY + aMaxY) / 2 };
            const spanWorldCenter = {
              x: span.worldPoly.points.reduce((s, p) => s + p.x, 0) / span.worldPoly.points.length,
              y: span.worldPoly.points.reduce((s, p) => s + p.y, 0) / span.worldPoly.points.length,
            };
            const placed = applyRigidTransformToBuilding(
              adaptedSynth,
              parcel,
              buildable.regions,
              aPivot,
              span.angleRad,
              { x: spanWorldCenter.x - aPivot.x, y: spanWorldCenter.y - aPivot.y },
            );
            if (
              revalidateAndCommitPlaced(placed, adaptedPipe, {
                mode: 'ADAPTIVE_INSCRIBED_SPAN',
                regionId: span.regionId,
                spanMm: [Math.round(span.width), Math.round(span.height)],
                angleDeg: Math.round(((span.angleRad * 180) / Math.PI) * 100) / 100,
              })
            ) {
              break;
            }
          } catch {
            // Try next span cleanly
          }
        }
      }

      if (!parcelPlacement) {
        logTimings(422, { code: 'NO_VERIFIED_PARCEL_FIT' });
        return {
          status: 422,
          json: {
            error: {
              code: 'NO_VERIFIED_SOLUTION_FOUND',
              state: 'NO_VERIFIED_SOLUTION_FOUND',
              message: `Could not fit the requested building inside parcel (${parcel.netParcelAreaM2.toFixed(1)} m² net, ${buildable.totalBuildableAreaM2.toFixed(1)} m² buildable) while honoring all setbacks and programme requirements.`,
            },
            siteAnalysis: {
              outerAreaM2: parcel.outerAreaM2,
              netParcelAreaM2: parcel.netParcelAreaM2,
              buildableAreaM2: buildable.totalBuildableAreaM2,
              regions: buildable.regions,
              siteGeometryHash: parcel.siteGeometryHash,
            },
            // Keep failed candidate assessment separate from accepted final areaAssessment (R6).
            diagnosticCandidateAssessment: assessment ? { accepted: false, status: assessment.status, outcome: assessment.outcome, rowCount: assessment.rows?.length ?? 0 } : undefined,
          },
        };
      }
    }

    logTimings(200, { repairPasses, buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor, ...(parcelPlacement ? { parcelMode: parcelPlacement.mode } : {}) });
    return {
      status: 200,
      json: {
        ...pipelineResult,
        areaAssessment: assessment, areaFeasibility,
        ...(parcelPlacement ? { parcelPlacement } : {}),
        ...(parsed.parcel && parsed.buildable ? {
          siteAnalysis: {
            outerAreaM2: parsed.parcel.outerAreaM2,
            netParcelAreaM2: parsed.parcel.netParcelAreaM2,
            holeAreaM2: parsed.parcel.holeAreaM2,
            exclusionAreaM2: parsed.parcel.exclusionAreaM2,
            buildableAreaM2: parsed.buildable.totalBuildableAreaM2,
            regionCount: parsed.buildable.regions.length,
            siteGeometryHash: parsed.parcel.siteGeometryHash,
          },
        } : {}),
        ...aiStatus,
        building: finalReturnedBuilding,
        complianceReport,
        qualityScore,
        projectStatus,
        proposal: proposalResult.proposal,
        telemetry: {
          ...initialTelemetry,
          // Include the final measurements in request telemetry only.
          // Writing back into the building would invalidate the report hash.
          timings: { feasibilityMs, aiStrategistMs, solverMs, auditAndRepairMs, structuralPreSolveMs,
            finalAssessmentMs, totalMs: Date.now() - requestStartMs },
        },
        warnings,
      },
    };
    };

    checkDeadline();
    const evaluate = () => withHardTimeout(Promise.resolve().then(runSolveAndAudit), remainingServerMs(), 'SERVER_GENERATION_TIMEOUT');
    const initial = await evaluate();
    const problem = isRecord(initial.json) ? initial.json.error : undefined;
    // A guided proposal can pass the architectural score and fail the
    // final measured stairs or section. Discard only provider suggestions.
    // Never drop a reference, alter the seed, retry an invalid brief, or
    // bypass any gates on the replacement. No second provider invocation.
    if (initial.status !== 422 || !strategy || needsProposalAi || !isRecord(problem) ||
        problem.code !== 'PLAN_QUALITY_ERROR' || remainingServerMs() <= REPAIR_WINDOW_MS) return initial;
    const retry = await generateArchitecturalProposal(null, proposalParams);
    proposalResult = {
      ...retry,
      enrichedConfig: preserveBrief({ ...retry.enrichedConfig, spaceBlueprint: undefined, aiTelemetryOverride: undefined }),
      telemetry: { ...proposalResult.telemetry, fallbackTriggered: true, fallbackReason: 'deterministic_repair' },
    };
    strategy = undefined;
    rejectedStrategy = true;
    aiFallbackReason = 'deterministic_repair';
    checkDeadline();
    const replacement = await evaluate();
    checkDeadline();
    return replacement.status === 200 ? replacement : initial;
  } catch (error) {
    if (error instanceof Error && error.message === 'SERVER_GENERATION_TIMEOUT') {
      logTimings(504, { code: 'GENERATION_TIMEOUT', buildingShape: parsed.config.buildingShape, flatsPerFloor: parsed.config.flatsPerFloor });
      return {
        status: 504,
        json: {
          error: {
            code: 'GENERATION_TIMEOUT',
            message: `Project generation exceeded the ${SERVER_DEADLINE_MS / 1000}s server deadline. No verified plan was returned. Retry generation.`,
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

