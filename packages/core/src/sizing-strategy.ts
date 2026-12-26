import { AreaFraction, SQUARE_FOOT } from './area-arithmetic';

/**
 * Controlled apartment sizing strategies (additive & versioned; preserves
 * backward compatibility with legacy `specified_unit_areas` and `auto_built_up`).
 */
export type SizingStrategy =
  | 'exact_carpet'
  | 'optimized_range'
  | 'max_utilization';

export type SpaceUsePreference =
  | 'max_usable'
  | 'balanced'
  | 'courtyard_daylight'
  | 'architectural_massing';

export const PRESET_SIZING_TOLERANCES_PCT = [0, 2, 5, 10] as const;

export interface UnitSizingBoundInput {
  readonly areaId: string;
  readonly bhkType: string;
  readonly preferredCarpetSqFt: number;
  readonly tolerancePct?: number;
  readonly customMinSqFt?: number;
  readonly customMaxSqFt?: number;
}

export interface UnitSizingRange {
  readonly areaId: string;
  readonly bhkType: string;
  readonly preferredCarpetSqFt: number;
  readonly minSqFt: number;
  readonly maxSqFt: number;
  readonly minMm2: number;
  readonly maxMm2: number;
  readonly tolerancePct: number | null;
}

export interface MeasuredUnitCarpet {
  readonly floorId: string;
  readonly level: number;
  readonly unitId: string;
  readonly areaId?: string;
  readonly measuredCarpetMm2: number;
}

export interface OptimizedSizingViolation {
  readonly floorId: string;
  readonly level: number;
  readonly unitId: string;
  readonly areaId: string;
  readonly measuredSqFt: number;
  readonly minSqFt: number;
  readonly maxSqFt: number;
  readonly deltaSqFt: number;
  readonly reason: 'BELOW_MIN' | 'ABOVE_MAX' | 'MISSING_SPEC';
}

export interface OptimizedSizingEvaluation {
  readonly strategy: 'optimized_range';
  readonly passed: boolean;
  readonly checkedCount: number;
  readonly passedCount: number;
  readonly averageCarpetSqFt: number | null;
  readonly averageWithinRange: boolean;
  readonly violations: readonly OptimizedSizingViolation[];
}

export interface UtilizationCandidateSummary {
  readonly id: string;
  readonly label: string;
  readonly buildingShape: string;
  readonly flatsPerFloor: number;
  readonly totalResidentialUnits: number;
  readonly bhkMix: readonly string[];
  readonly totalCarpetSqFt: number;
  readonly totalBuiltUpSqFt: number | null;
  readonly totalSuperBuiltUpSqFt: number | null;
  readonly loadingPct: number | null;
  readonly carpetEfficiencyPct: number | null;
  readonly ledgerMeasured: boolean;
  readonly ventilationStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
  readonly serviceContinuityOk: boolean;
  readonly parkingEvidenceStatus: 'VERIFIED' | 'SHORTFALL' | 'NOT_VERIFIED';
  readonly geometryIssueCount: number;
  readonly sizingPassed: boolean;
  readonly generationSucceeded?: boolean;
  readonly generationHttpStatus?: number;
  readonly geometryPassed?: boolean;
  readonly rangeCheckPassed?: boolean;
  readonly overallEligible?: boolean;
  readonly eligibilityStatus?: 'ELIGIBLE' | 'CONDITIONAL_UNVERIFIED' | 'BLOCKED';
  readonly changedFromRequested: readonly string[];
  readonly requiresApproval: boolean;
  readonly explanation: string;
}

function computeExactRange(input: UnitSizingBoundInput): {
  range: UnitSizingRange;
  minExactMm2: AreaFraction;
  maxExactMm2: AreaFraction;
} {
  const { areaId, bhkType, preferredCarpetSqFt, tolerancePct, customMinSqFt, customMaxSqFt } = input;
  if (!Number.isFinite(preferredCarpetSqFt) || preferredCarpetSqFt <= 0) {
    throw new Error(`Invalid preferredCarpetSqFt for ${areaId}: must be finite and positive.`);
  }
  const hasCustomMin = customMinSqFt !== undefined;
  const hasCustomMax = customMaxSqFt !== undefined;
  if (hasCustomMin !== hasCustomMax) {
    throw new Error(`Specify both customMinSqFt and customMaxSqFt for ${areaId}.`);
  }
  let minSqFtFrac: AreaFraction;
  let maxSqFtFrac: AreaFraction;
  let resolvedTol: number | null;
  if (hasCustomMin && hasCustomMax) {
    if (!Number.isFinite(customMinSqFt) || !Number.isFinite(customMaxSqFt) || customMinSqFt! <= 0 || customMaxSqFt! <= 0) {
      throw new Error(`Custom sizing bounds for ${areaId} must be finite positive values.`);
    }
    minSqFtFrac = AreaFraction.of(customMinSqFt!);
    maxSqFtFrac = AreaFraction.of(customMaxSqFt!);
    if (minSqFtFrac.compare(maxSqFtFrac) > 0) {
      throw new Error(`Custom min (${customMinSqFt}) cannot exceed max (${customMaxSqFt}) for ${areaId}.`);
    }
    resolvedTol = null;
  } else {
    const tol = tolerancePct ?? 0;
    if (!Number.isFinite(tol) || tol < 0 || tol > 50) {
      throw new Error(`Invalid tolerancePct (${tol}) for ${areaId}: must be between 0 and 50.`);
    }
    const pref = AreaFraction.of(preferredCarpetSqFt);
    const hundred = AreaFraction.of(100);
    const tolFrac = AreaFraction.of(tol);
    minSqFtFrac = pref.mul(hundred.sub(tolFrac).div(hundred));
    maxSqFtFrac = pref.mul(hundred.add(tolFrac).div(hundred));
    resolvedTol = tol;
  }
  const minExactMm2 = minSqFtFrac.mul(SQUARE_FOOT);
  const maxExactMm2 = maxSqFtFrac.mul(SQUARE_FOOT);
  return {
    range: {
      areaId,
      bhkType,
      preferredCarpetSqFt,
      minSqFt: minSqFtFrac.value(),
      maxSqFt: maxSqFtFrac.value(),
      minMm2: minExactMm2.value(),
      maxMm2: maxExactMm2.value(),
      tolerancePct: resolvedTol,
    },
    minExactMm2,
    maxExactMm2,
  };
}

export function computeUnitAllowedRange(input: UnitSizingBoundInput): UnitSizingRange {
  return computeExactRange(input).range;
}

/**
 * Validates EVERY individual apartment independently against its allowed carpet
 * range using exact rational arithmetic (AreaFraction). A matching average never
 * excuses an individual apartment outlier, and exact 0% tolerances never fail
 * due to IEEE-754 floating-point multiplication rounding.
 */
export function evaluateOptimizedSizing(
  measuredUnits: readonly MeasuredUnitCarpet[],
  specs: readonly UnitSizingBoundInput[],
): OptimizedSizingEvaluation {
  const ranges = new Map<string, { range: UnitSizingRange; minExactMm2: AreaFraction; maxExactMm2: AreaFraction }>();
  for (const s of specs) {
    if (ranges.has(s.areaId)) {
      throw new Error(`Duplicate sizing areaId "${s.areaId}". Each apartment must have a unique areaId.`);
    }
    ranges.set(s.areaId, computeExactRange(s));
  }
  const violations: OptimizedSizingViolation[] = [];
  let sumMeasuredMm2 = AreaFraction.of(0);
  let sumMinMm2 = AreaFraction.of(0);
  let sumMaxMm2 = AreaFraction.of(0);
  let passedCount = 0;

  for (const u of measuredUnits) {
    const key = u.areaId ?? u.unitId;
    const entry = ranges.get(key);
    const measuredExactMm2 = AreaFraction.of(u.measuredCarpetMm2);
    const measuredSqFt = measuredExactMm2.div(SQUARE_FOOT).value();
    sumMeasuredMm2 = sumMeasuredMm2.add(measuredExactMm2);
    if (!entry) {
      violations.push({
        floorId: u.floorId,
        level: u.level,
        unitId: u.unitId,
        areaId: key,
        measuredSqFt,
        minSqFt: 0,
        maxSqFt: 0,
        deltaSqFt: 0,
        reason: 'MISSING_SPEC',
      });
      continue;
    }
    const { range, minExactMm2, maxExactMm2 } = entry;
    sumMinMm2 = sumMinMm2.add(minExactMm2);
    sumMaxMm2 = sumMaxMm2.add(maxExactMm2);
    if (measuredExactMm2.compare(minExactMm2) < 0) {
      violations.push({
        floorId: u.floorId,
        level: u.level,
        unitId: u.unitId,
        areaId: range.areaId,
        measuredSqFt,
        minSqFt: range.minSqFt,
        maxSqFt: range.maxSqFt,
        deltaSqFt: measuredSqFt - range.minSqFt,
        reason: 'BELOW_MIN',
      });
    } else if (measuredExactMm2.compare(maxExactMm2) > 0) {
      violations.push({
        floorId: u.floorId,
        level: u.level,
        unitId: u.unitId,
        areaId: range.areaId,
        measuredSqFt,
        minSqFt: range.minSqFt,
        maxSqFt: range.maxSqFt,
        deltaSqFt: measuredSqFt - range.maxSqFt,
        reason: 'ABOVE_MAX',
      });
    } else {
      passedCount++;
    }
  }

  const averageCarpetSqFt =
    measuredUnits.length > 0
      ? sumMeasuredMm2.div(AreaFraction.of(measuredUnits.length)).div(SQUARE_FOOT).value()
      : null;
  const averageWithinRange =
    measuredUnits.length > 0 && sumMinMm2.compare(AreaFraction.of(0)) > 0
      ? sumMeasuredMm2.compare(sumMinMm2) >= 0 && sumMeasuredMm2.compare(sumMaxMm2) <= 0
      : false;

  return {
    strategy: 'optimized_range',
    passed: measuredUnits.length > 0 && violations.length === 0,
    checkedCount: measuredUnits.length,
    passedCount,
    averageCarpetSqFt,
    averageWithinRange,
    violations,
  };
}

/**
 * Ranks only actually generated & measured utilization candidates.
 * Never alters the requested apartment count without explicit user approval.
 */
export function rankUtilizationRecommendations(
  candidates: readonly UtilizationCandidateSummary[],
  preference: SpaceUsePreference = 'balanced',
): readonly UtilizationCandidateSummary[] {
  const score = (c: UtilizationCandidateSummary): number => {
    let s = 0;
    if (c.eligibilityStatus === 'ELIGIBLE' || c.overallEligible) s += 3000;
    else if (c.eligibilityStatus === 'CONDITIONAL_UNVERIFIED') s += 1500;
    if (c.generationSucceeded !== false) s += 800;
    if (c.geometryIssueCount === 0 && c.geometryPassed !== false) s += 1000;
    if (c.serviceContinuityOk) s += 500;
    if (c.sizingPassed) s += 400;
    if (c.ventilationStatus === 'PASS') s += 300;
    else if (c.ventilationStatus === 'NOT_VERIFIED') s += 100;
    if (c.parkingEvidenceStatus === 'VERIFIED') s += 150;
    if (!c.requiresApproval) s += 20;
    const eff = c.carpetEfficiencyPct ?? 0;
    const load = c.loadingPct ?? 100;
    if (preference === 'max_usable') {
      s += c.totalCarpetSqFt * 0.05 + eff;
    } else if (preference === 'courtyard_daylight') {
      s += (c.ventilationStatus === 'PASS' ? 150 : 0) + (100 - load);
    } else {
      s += eff - load * 0.5;
    }
    return s;
  };
  return [...candidates].sort((a, b) => score(b) - score(a));
}
