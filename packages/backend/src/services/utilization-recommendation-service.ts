import {
  MM2_PER_SQ_FT,
  evaluateOptimizedSizing,
  rankUtilizationRecommendations,
  type MultiSheetApartmentConfig,
  type Building,
  type AreaAssessment,
  type SpaceUsePreference,
  type UnitSizingBoundInput,
  type UtilizationCandidateSummary,
} from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes.js';
import { auditBuildingServiceRoutes } from '@ai-floor-planner/planning-engine';

export interface UtilizationRecommendationRequest {
  readonly baseConfig: MultiSheetApartmentConfig;
  readonly seed?: number;
  readonly spaceUsePreference?: SpaceUsePreference;
  readonly candidateFlatCounts?: readonly number[];
  readonly deadlineMs?: number;
}

export interface UtilizationRecommendationResult {
  readonly requestedFlatsPerFloor: number;
  readonly spaceUsePreference: SpaceUsePreference;
  readonly recommendations: readonly UtilizationCandidateSummary[];
  readonly screenedOut: ReadonlyArray<{ flatsPerFloor: number; reason: string }>;
  readonly autoApplied: false;
}

/**
 * Generates and independently validates real apartment-count alternatives
 * (requested, lower-density, higher-density where buildable envelope permits).
 * Area arithmetic is used only for coarse candidate screening; every returned
 * recommendation comes from an actual `handleProjectGeneration` evaluation.
 * Never mutates or auto-applies a change to the user's project.
 */
export async function generateUtilizationRecommendations(
  req: UtilizationRecommendationRequest,
): Promise<UtilizationRecommendationResult> {
  const base = req.baseConfig;
  const seed = req.seed ?? base.generationSeed ?? 1;
  const preference = req.spaceUsePreference ?? base.spaceUsePreference ?? 'balanced';
  const requestedFlats = base.flatsPerFloor;
  const deadlineMs = Math.min(90_000, Math.max(5_000, req.deadlineMs ?? 45_000));
  const startedAt = Date.now();

  const rawCounts = req.candidateFlatCounts?.length
    ? [...new Set(req.candidateFlatCounts)]
    : [Math.max(1, requestedFlats - 1), requestedFlats, Math.min(6, requestedFlats + 1)];
  const uniqueCounts = [...new Set(rawCounts)]
    .filter((n): n is MultiSheetApartmentConfig['flatsPerFloor'] => Number.isInteger(n) && n >= 1 && n <= 6)
    .sort((a, b) => a - b);

  const setbackW = (base.setbacksMm?.left ?? 2000) + (base.setbacksMm?.right ?? 2000);
  const setbackD = (base.setbacksMm?.front ?? 3000) + (base.setbacksMm?.rear ?? 2000);
  const buildableSqFt =
    (Math.max(0, base.plotWidthMm - setbackW) * Math.max(0, base.plotDepthMm - setbackD)) / MM2_PER_SQ_FT;

  const baseUnits = base.units ?? [];
  const baseTemplateUnit = baseUnits[0] ?? { unitIndex: 1, bhkType: '2BHK' as const, targetCarpetSqFt: 850, hasUtilityBalcony: true };

  const recommendations: UtilizationCandidateSummary[] = [];
  const screenedOut: Array<{ flatsPerFloor: number; reason: string }> = [];

  for (const flatsPerFloor of uniqueCounts) {
    if (Date.now() - startedAt > deadlineMs) {
      screenedOut.push({ flatsPerFloor, reason: 'Search budget exceeded before candidate evaluation.' });
      continue;
    }

    const units = Array.from({ length: flatsPerFloor }, (_, idx) => {
      const existing = baseUnits[idx];
      if (existing) return { ...existing, unitIndex: idx + 1 };
      return {
        ...baseTemplateUnit,
        unitIndex: idx + 1,
        areaId: `flat_${String(idx + 1).padStart(2, '0')}`,
      };
    });

    const estCarpetSqFt = units.reduce(
      (s, u) => s + ((u as { targetCarpetSqFt?: number; sizingHintSqFt?: number }).targetCarpetSqFt ?? (u as { sizingHintSqFt?: number }).sizingHintSqFt ?? 850),
      0,
    );
    // Coarse geometric pre-screen only (1.35x minimum wall/core envelope multiplier)
    if (estCarpetSqFt * 1.35 > buildableSqFt) {
      screenedOut.push({
        flatsPerFloor,
        reason: `Screened out before solving: estimated gross floor requirement (${Math.round(estCarpetSqFt * 1.35)} sq ft) exceeds buildable plate (${Math.round(buildableSqFt)} sq ft).`,
      });
      continue;
    }

    const candConfig: MultiSheetApartmentConfig = {
      ...base,
      flatsPerFloor,
      units,
      generationSeed: seed,
    };
    const response = await handleProjectGeneration({ config: candConfig, seed }, { gemini: null });
    const res = { status: response.status, json: response.json as {
      building?: Building; diagnosticCandidate?: Building; areaAssessment?: AreaAssessment;
      projectStatus?: { assessments?: { geometryValidation?: { issueCount?: number }; ventilationAndDaylight?: { status?: string } } };
      validationReport?: { isValid?: boolean; issues?: Array<{ severity?: string }> };
      error?: { code?: string; message?: string };
    } };
    const b = res.json?.building ?? res.json?.diagnosticCandidate;
    const assessment = res.json?.areaAssessment ?? b?.metadata?.areaAssessment;
    const f1Budget = assessment?.floorBudgets?.[0];
    const rows = (assessment?.rows ?? []).filter((r: { level: number }) => r.level === 1);
    const totalCarpetSqFt = f1Budget?.carpetSqFt ?? rows.reduce((s, r) => s + ((r.measuredMm2?.targetCarpetSqFt ?? 0) / MM2_PER_SQ_FT), 0);
    const ledgerMeasured = (
      f1Budget !== undefined &&
      typeof f1Budget.builtUpSqFt === 'number' &&
      typeof f1Budget.superBuiltUpSqFt === 'number'
    );
    // Never fabricate built-up or super built-up figures using assumed multipliers.
    const totalBuiltUpSqFt = ledgerMeasured ? Number(f1Budget.builtUpSqFt.toFixed(2)) : null;
    const totalSuperBuiltUpSqFt = ledgerMeasured ? Number(f1Budget.superBuiltUpSqFt.toFixed(2)) : null;
    const loadingPct = ledgerMeasured && typeof f1Budget.loadingPct === 'number'
      ? Number(f1Budget.loadingPct.toFixed(2))
      : ledgerMeasured && totalCarpetSqFt > 0 && totalSuperBuiltUpSqFt !== null
        ? Number((((totalSuperBuiltUpSqFt - totalCarpetSqFt) / totalCarpetSqFt) * 100).toFixed(2))
        : null;
    const carpetEfficiencyPct = ledgerMeasured && typeof f1Budget.efficiencyPct === 'number'
      ? Number(f1Budget.efficiencyPct.toFixed(2))
      : ledgerMeasured && totalSuperBuiltUpSqFt !== null && totalSuperBuiltUpSqFt > 0
        ? Number(((totalCarpetSqFt / totalSuperBuiltUpSqFt) * 100).toFixed(2))
        : null;

    const serviceAudit = auditBuildingServiceRoutes(b);
    const stacks = b?.mepEngineering?.verticalStacks ?? [];
    const unresolvedStacks = Math.max(
      stacks.filter((s: { unresolvedShaft?: boolean }) => s.unresolvedShaft).length,
      serviceAudit.unresolvedBaths,
    );
    const serviceContinuityOk = serviceAudit.status === 'PASS' && unresolvedStacks === 0;
    const geometryIssueCount = Number(
      res.json?.projectStatus?.assessments?.geometryValidation?.issueCount ??
      (res.json?.validationReport?.issues ?? []).filter((i: { severity?: string }) => i.severity === 'error').length,
    );
    const ventRaw = res.json?.projectStatus?.assessments?.ventilationAndDaylight?.status;
    const ventilationStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' =
      ventRaw === 'PASS' ? 'PASS' : ventRaw === 'FAIL' ? 'FAIL' : 'NOT_VERIFIED';

    const generationSucceeded = res.status === 200;
    const geometryPassed =
      geometryIssueCount === 0 && res.json?.validationReport?.isValid !== false;
    const baseEligible =
      generationSucceeded &&
      geometryPassed &&
      assessment?.status !== 'BLOCKED' &&
      f1Budget?.status !== 'OVER_LIMIT' &&
      ledgerMeasured;
    let rangeCheckPassed = true;
    if (base.sizingStrategy === 'optimized_range') {
      if (!assessment?.rows?.length) {
        rangeCheckPassed = false;
      } else {
        const specs: UnitSizingBoundInput[] = units.map((u, idx) => ({
          areaId: (u as { areaId?: string }).areaId ?? `flat_${String(idx + 1).padStart(2, '0')}`,
          bhkType: u.bhkType,
          preferredCarpetSqFt: (u as { targetCarpetSqFt?: number; sizingHintSqFt?: number }).targetCarpetSqFt ?? (u as { sizingHintSqFt?: number }).sizingHintSqFt ?? 850,
          tolerancePct: base.sizingTolerancePct ?? 5,
        }));
        const measured = assessment.rows
          .filter(r => typeof r.measuredMm2?.targetCarpetSqFt === 'number')
          .map(r => ({
            floorId: r.floorId,
            level: r.level,
            unitId: r.unitId,
            areaId: r.request?.areaId ?? r.unitId,
            measuredCarpetMm2: r.measuredMm2!.targetCarpetSqFt!,
          }));
        rangeCheckPassed = evaluateOptimizedSizing(measured, specs).passed;
      }
    }
    // Never let a range check override a failed HTTP solve, geometry error, or blocked ledger.
    const sizingPassed = baseEligible && rangeCheckPassed;
    const overallEligible =
      sizingPassed && serviceContinuityOk && ventilationStatus === 'PASS';
    const eligibilityStatus: 'ELIGIBLE' | 'CONDITIONAL_UNVERIFIED' | 'BLOCKED' = overallEligible
      ? 'ELIGIBLE'
      : sizingPassed && serviceContinuityOk && ventilationStatus === 'NOT_VERIFIED'
        ? 'CONDITIONAL_UNVERIFIED'
        : 'BLOCKED';

    const changedFromRequested = flatsPerFloor === requestedFlats
      ? []
      : [`flatsPerFloor: ${requestedFlats} -> ${flatsPerFloor}`];

    recommendations.push({
      id: `util-${flatsPerFloor}-flats`,
      label: `${flatsPerFloor} flats/floor (${flatsPerFloor * base.numTypicalFloors} units)`,
      buildingShape: String(base.buildingShape ?? 'rectangular'),
      flatsPerFloor,
      totalResidentialUnits: flatsPerFloor * base.numTypicalFloors,
      bhkMix: units.map((u) => u.bhkType),
      totalCarpetSqFt: Number(totalCarpetSqFt.toFixed(2)),
      totalBuiltUpSqFt,
      totalSuperBuiltUpSqFt,
      loadingPct,
      carpetEfficiencyPct,
      ledgerMeasured,
      ventilationStatus,
      serviceContinuityOk,
      parkingEvidenceStatus: assessment?.parking?.status === 'SHORTFALL' ? 'SHORTFALL' : 'NOT_VERIFIED',
      geometryIssueCount,
      sizingPassed,
      generationSucceeded,
      generationHttpStatus: res.status,
      geometryPassed,
      rangeCheckPassed,
      overallEligible,
      eligibilityStatus,
      changedFromRequested,
      requiresApproval: changedFromRequested.length > 0,
      explanation:
        res.status === 200 && serviceContinuityOk && sizingPassed
          ? `${flatsPerFloor} apartments per floor generated with verified plumbing/washroom continuity (ventilation: ${ventilationStatus}, parking: provisional/review required).`
          : `${flatsPerFloor} apartments per floor returned HTTP ${res.status} (${res.json?.error?.message ?? `unresolved baths=${serviceAudit.unresolvedBaths}, endpoint misses=${serviceAudit.endpointMismatches}, route conflicts=${serviceAudit.conflictingPipes}, geometry errors=${geometryIssueCount}`}).`,
    });
  }

  return {
    requestedFlatsPerFloor: requestedFlats,
    spaceUsePreference: preference,
    recommendations: rankUtilizationRecommendations(recommendations, preference),
    screenedOut,
    autoApplied: false,
  };
}
