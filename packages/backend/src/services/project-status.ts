import {
  canonicalGeometryHash,
  type ArchitecturalScoreBreakdown,
  type Building,
} from '@ai-floor-planner/core';
import { polygonArea } from '@ai-floor-planner/geometry-engine';
import { auditBuildingServiceRoutes, reconcileArchitecturalScorecard, type ServiceRouteAudit } from '@ai-floor-planner/planning-engine';
import {
  evaluateVerticalContinuityGate,
  type EngineeringGateAssessment,
  type EngineeringGateOverallStatus,
} from './vertical-continuity-check.js';

export type ComplianceStatus = 'ASSESSED' | 'STALE' | 'UNASSESSED';
export type DomainCheckStatus = 'PASS' | 'FAIL' | 'NOT_VERIFIED' | 'STALE' | 'UNASSESSED';
export type DeliveryEligibilityStatus = 'ELIGIBLE_FOR_REVIEW' | 'BLOCKED' | 'NOT_VERIFIED';

export const STATUTORY_DISCLAIMER =
  'Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.';

export interface DomainAssessments {
  readonly architecturalQuality: {
    readonly score: number | null;
    readonly maxScore: 100;
    readonly componentTotal: number | null;
    readonly grade?: string;
    readonly totalMatchesComponents: boolean;
    readonly formulaAdjusted?: boolean;
    readonly breakdown?: ArchitecturalScoreBreakdown;
    readonly status: ComplianceStatus;
  };
  readonly geometryValidation: {
    readonly status: DomainCheckStatus;
    readonly issueCount: number;
  };
  readonly verticalContinuity: {
    readonly status: EngineeringGateOverallStatus;
    readonly failingCrossings: number;
    readonly scope: 'SLAB_OPENING_CONTINUITY_ONLY';
  };
  readonly regulatoryCompliance: {
    readonly status: 'VERIFIED' | 'VIOLATION' | 'NOT_VERIFIED' | 'STALE' | 'UNASSESSED';
    readonly violationCount: number;
  };
  readonly structuralAdequacy: {
    readonly status: DomainCheckStatus;
    readonly note: string;
  };
  readonly ventilationAndDaylight: {
    readonly status: DomainCheckStatus;
    readonly issueCount: number;
  };
  readonly parkingValidity: {
    readonly status: DomainCheckStatus;
    readonly shortfallCars: number | null;
    readonly shortfallBikes: number | null;
    readonly invalidCount: number;
    readonly disconnectedCount: number;
  };
  readonly fireSafetyAndRefuge: {
    readonly status: DomainCheckStatus;
    readonly privateBalconyRefugeIds: string[];
    readonly note?: string;
  };
  readonly plumbingAndServices?: ServiceRouteAudit;
  readonly professionalReview: {
    readonly status: 'PROFESSIONAL_REVIEW_REQUIRED' | 'REVIEWED';
    readonly disclaimer: string;
  };
  readonly deliveryEligibility: {
    readonly status: DeliveryEligibilityStatus;
    readonly blockers: string[];
  };
}

export interface TruthfulProjectStatus {
  readonly complianceScore: number | null;
  readonly complianceStatus: ComplianceStatus;
  readonly status: string;
  readonly engineeringStatus: EngineeringGateOverallStatus;
  readonly verticalContinuityStatus: EngineeringGateOverallStatus;
  readonly engineeringGate?: EngineeringGateAssessment;
  readonly assessments: DomainAssessments;
}

const VALID_LIFECYCLE_STATUSES = new Set([
  'CONCEPT',
  'DESIGNING',
  'ANALYZING',
  'GENERATED',
  'REVIEW_REQUIRED',
  'REVIEWED',
  'RELEASED',
  'LOCAL_DRAFT',
  'SYNCED',
  'ENGINEERING_GATE_FAILED',
  'ENGINEERING_GATE_UNVERIFIED',
]);

export interface GenerationProvenanceSummary {
  readonly outcome: 'ai_guided' | 'deterministic_fallback' | 'unknown';
  readonly providerAttempted?: boolean;
  readonly model?: string;
  readonly fallbackReason?: string;
  readonly recordedAt?: string;
  readonly note: string;
}

export function normalizePlotDimensionM(rawMmOrM: number | undefined | null): number {
  const n = typeof rawMmOrM === 'number' && Number.isFinite(rawMmOrM) ? rawMmOrM : 0;
  if (n <= 0) return 0;
  const meters = n > 200 ? n / 1000 : n;
  return Math.round(meters * 100) / 100;
}

export function summarizeCommonServiceFloors(building: Building | null | undefined): number {
  const floors = building?.floors ?? [];
  return floors.filter(f =>
    f.floorUse === 'STILT_PARKING' ||
    f.floorUse === 'ROOF' ||
    f.floorUse === 'BASEMENT' ||
    f.level < 0 ||
    /STILT|TERRACE|ROOF|BASEMENT|PARKING/i.test(f.name ?? ''),
  ).length;
}

export function countBuildingDwellingUnits(building: Building | null | undefined): number {
  const floors = building?.floors ?? [];
  let total = 0;
  for (const f of floors) {
    const isNonDwelling =
      f.floorUse === 'STILT_PARKING' ||
      f.floorUse === 'ROOF' ||
      f.floorUse === 'BASEMENT' ||
      f.level < 0 ||
      /STILT|TERRACE|ROOF|BASEMENT|PARKING/i.test(f.name ?? '');
    if (isNonDwelling) continue;
    const units = f.apartmentUnits;
    if (Array.isArray(units) && units.length > 0) {
      total += units.filter(
        u =>
          !/^(COMMON|STILT|PARKING|TERRACE|SERVICE|CORE)/i.test(u.id ?? '') &&
          !/COMMON\s*AREA|STILT\s*PARKING|TERRACE\s*FLOOR/i.test(u.name ?? ''),
      ).length;
    } else if ((f.rooms ?? []).some(r => /LIVING|BED|MASTER|KITCHEN/i.test(`${r.type} ${r.name ?? ''}`))) {
      total += 1;
    }
  }
  return total;
}

export function extractGenerationProvenance(building: Building | null | undefined): GenerationProvenanceSummary | undefined {
  const meta = (building?.metadata ?? {}) as Record<string, any>;
  const prov = meta.generationProvenance;
  if (prov && typeof prov === 'object' && (prov.outcome === 'ai_guided' || prov.outcome === 'deterministic_fallback')) {
    return {
      outcome: prov.outcome,
      providerAttempted: typeof prov.providerAttempted === 'boolean' ? prov.providerAttempted : undefined,
      model: typeof prov.providerModel === 'string' ? prov.providerModel : (typeof prov.model === 'string' ? prov.model : undefined),
      fallbackReason: typeof prov.fallbackReason === 'string' ? prov.fallbackReason : undefined,
      recordedAt: typeof prov.recordedAt === 'string' ? prov.recordedAt : undefined,
      note: typeof prov.note === 'string' ? prov.note : 'Saved revision provenance.',
    };
  }
  const strat = meta.spaceStrategy;
  if (!strat || typeof strat !== 'object') return undefined;
  const outcome = strat.aiGuided === true ? 'ai_guided' : 'deterministic_fallback';
  const reason = typeof strat.aiFallbackReason === 'string' ? strat.aiFallbackReason : undefined;
  return {
    outcome,
    providerAttempted: Boolean(strat.aiModel || reason),
    model: typeof strat.model === 'string' ? strat.model : (typeof strat.aiModel === 'string' ? strat.aiModel : undefined),
    fallbackReason: outcome === 'deterministic_fallback' ? (reason ?? 'deterministic') : undefined,
    recordedAt: typeof building?.updatedAt === 'string' ? building.updatedAt : undefined,
    note:
      outcome === 'ai_guided'
        ? 'AI spatial guidance applied when generating this revision.'
        : 'Generated via deterministic engine fallback (independent of live health status).',
  };
}

/**
 * Extracts truthful compliance score and project status without inventing 94/100
 * or defaulting unreviewed projects to APPROVED. Preserves genuine zero scores.
 */
export function extractTruthfulProjectStatus(
  building: Building | null | undefined,
  persistedStatus?: string | null,
): TruthfulProjectStatus {
  const metadata = (building?.metadata ?? {}) as unknown as Record<string, any>;
  const report = metadata?.complianceReport;

  const rawScore = report && typeof report.score === 'number' && Number.isFinite(report.score)
    ? report.score
    : null;

  const assessedHash =
    typeof report?.assessedCanonicalHash === 'string'
      ? report.assessedCanonicalHash
      : typeof report?.canonicalHash === 'string'
        ? report.canonicalHash
        : undefined;

  const currentGeometryHash = building ? canonicalGeometryHash(building) : undefined;
  const isStale =
    rawScore !== null &&
    (report?.stale === true ||
      (Boolean(assessedHash && currentGeometryHash) && assessedHash !== currentGeometryHash));

  const complianceStatus: ComplianceStatus =
    rawScore === null ? 'UNASSESSED' : isStale ? 'STALE' : 'ASSESSED';

  const engineeringGate = building ? evaluateVerticalContinuityGate(building) : undefined;
  const engineeringStatus: EngineeringGateOverallStatus = engineeringGate?.overallStatus ?? 'UNVERIFIED';

  // A. Architectural Quality — reconcile pillar subtotal, formula deductions/caps, totalScore, and grade
  const qScore = building?.qualityScore ?? metadata?.qualityScore;
  const qPillars: Array<{ score?: number }> = Array.isArray(qScore?.pillars) ? qScore.pillars : [];
  const componentTotal = qPillars.length > 0 && qPillars.every(p => typeof p.score === 'number' && Number.isFinite(p.score))
    ? qPillars.reduce((sum, p) => sum + Number(p.score), 0)
    : null;
  const reportedArchTotal = qScore && typeof qScore.totalScore === 'number' && Number.isFinite(qScore.totalScore)
    ? qScore.totalScore
    : null;
  const archHash = typeof metadata?.scoreProvenance?.geometryHash === 'string'
    ? metadata.scoreProvenance.geometryHash
    : typeof qScore?.breakdown?.geometryHash === 'string'
      ? qScore.breakdown.geometryHash
      : undefined;
  const archStale = Boolean(
    qScore?.stale === true ||
    metadata?.scoreProvenance?.stale === true ||
    (archHash && currentGeometryHash && archHash !== currentGeometryHash),
  );
  const reconciliation = qScore && Array.isArray(qScore.pillars) && qScore.pillars.length > 0 && typeof qScore.totalScore === 'number'
    ? reconcileArchitecturalScorecard(qScore)
    : null;
  const resolvedArchScore = reconciliation ? reconciliation.authoritativeScore : (componentTotal ?? reportedArchTotal);
  const resolvedGrade = reconciliation ? reconciliation.grade : (typeof qScore?.grade === 'string' ? qScore.grade : undefined);
  const archQuality: DomainAssessments['architecturalQuality'] = {
    score: resolvedArchScore,
    maxScore: 100,
    componentTotal,
    grade: resolvedGrade,
    totalMatchesComponents: reconciliation ? reconciliation.reconciled : (componentTotal === null || reportedArchTotal === null || componentTotal === reportedArchTotal),
    ...(reconciliation?.formulaAdjusted ? { formulaAdjusted: true } : {}),
    ...(qScore?.breakdown ? { breakdown: qScore.breakdown } : {}),
    status: resolvedArchScore === null ? 'UNASSESSED' : archStale ? 'STALE' : 'ASSESSED',
  };

  // B. Geometry Validation — catch unmeasured or degenerate rooms even if no validationReport was attached
  const unmeasuredRooms = (building?.floors ?? []).flatMap(f =>
    (f.rooms ?? []).filter(r => {
      if (r.openToSky || r.type === 'ots' || r.type === 'service_shaft' || r.spaceUse === 'VOID') return false;
      const pts = r.boundary?.points ?? [];
      if (pts.length < 3 || pts.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) return true;
      const polyA = polygonArea(r.boundary);
      return !(polyA > 0) || !(Number(r.area) > 0);
    }),
  );
  const valReport = metadata?.validationReport;
  const valHash = typeof valReport?.geometryHash === 'string' ? valReport.geometryHash : undefined;
  const valIssues: Array<{ severity?: string }> = Array.isArray(valReport?.issues)
    ? valReport.issues
    : Array.isArray(valReport?.errors)
      ? valReport.errors
      : [];
  const valFailCount = valIssues.filter(i => !i?.severity || /CRITICAL|ERROR|FAIL/i.test(String(i.severity))).length;
  const totalGeoFails = valFailCount + unmeasuredRooms.length;
  const geometryValidation: DomainAssessments['geometryValidation'] = unmeasuredRooms.length > 0
    ? { status: 'FAIL', issueCount: Math.max(1, totalGeoFails) }
    : !valReport
      ? { status: 'UNASSESSED', issueCount: 0 }
      : valReport.stale === true || (valHash && currentGeometryHash && valHash !== currentGeometryHash)
        ? { status: 'STALE', issueCount: valFailCount }
        : valReport.isValid === false || valFailCount > 0
          ? { status: 'FAIL', issueCount: Math.max(1, valFailCount) }
          : { status: 'PASS', issueCount: 0 };

  // D. Measured Regulatory Compliance (never inferred from complianceScore!)
  const regReport = metadata?.udcprReport;
  const regStatusRaw = typeof metadata?.regulatoryStatus === 'string'
    ? metadata.regulatoryStatus
    : typeof regReport?.status === 'string'
      ? regReport.status
      : undefined;
  const regHash = typeof regReport?.geometryHash === 'string'
    ? regReport.geometryHash
    : typeof regReport?.canonicalGeometryHash === 'string'
      ? regReport.canonicalGeometryHash
      : undefined;
  const regRules: Array<{ status?: string }> = Array.isArray(regReport?.rulesChecked) ? regReport.rulesChecked : [];
  const regViolations = regRules.filter(r => r?.status === 'VIOLATION').length;
  const regStale = Boolean(
    regReport?.stale === true || (regHash && currentGeometryHash && regHash !== currentGeometryHash),
  );
  const regulatoryCompliance: DomainAssessments['regulatoryCompliance'] =
    regStatusRaw === undefined
      ? { status: 'UNASSESSED', violationCount: 0 }
      : regStale
        ? { status: 'STALE', violationCount: regViolations }
        : regStatusRaw === 'VIOLATION' || regViolations > 0
          ? { status: 'VIOLATION', violationCount: Math.max(1, regViolations) }
          : regStatusRaw === 'COMPLIANT' || regStatusRaw === 'VERIFIED' || regStatusRaw === 'PASS'
            ? { status: 'VERIFIED', violationCount: 0 }
            : { status: 'NOT_VERIFIED', violationCount: 0 };

  // E. Structural Engineering Adequacy — NEVER inferred from vertical continuity!
  const structReport = metadata?.structuralAssessment ?? metadata?.structuralReport;
  const structHash = typeof structReport?.geometryHash === 'string' ? structReport.geometryHash : undefined;
  const structuralAdequacy: DomainAssessments['structuralAdequacy'] = !structReport
    ? {
        status: 'NOT_VERIFIED',
        note: 'No structural solver calculation attached; vertical continuity does not imply structural adequacy.',
      }
    : structReport.stale === true || (structHash && currentGeometryHash && structHash !== currentGeometryHash)
      ? { status: 'STALE', note: 'Structural assessment predates current geometry revision.' }
      : structReport.overallStatus === 'PASS' || structReport.status === 'PASS'
        ? { status: 'PASS', note: 'Structural calculation attached for review (requires licensed engineer sign-off).' }
        : structReport.overallStatus === 'FAIL' || structReport.status === 'FAIL'
          ? { status: 'FAIL', note: 'Structural engineering check reported failures.' }
          : { status: 'NOT_VERIFIED', note: 'Structural engineering verification incomplete.' };

  // F. Ventilation and Daylight — derive from actual rules, compliance violations, openingAudit, and zero-credit rooms
  const qIssues: string[] = Array.isArray(qScore?.issues) ? qScore.issues : [];
  const qVentIssues = qIssues.filter(i => /unventilated|daylight|window|vent/i.test(i)).length;
  const regVentViolations = regRules.filter(
    r => (r?.status === 'VIOLATION') && ((r as any)?.sourceId === 'ventilation' || /\.ventilation$/i.test(String((r as any)?.id ?? ''))),
  ).length;
  const compViolations: Array<{ ruleId?: string; category?: string; description?: string; rule?: string }> =
    Array.isArray(report?.violations) ? report.violations : [];
  const compVentViolations = compViolations.filter(v =>
    /vent|window|daylight|opening/i.test(`${v?.ruleId ?? ''} ${v?.category ?? ''} ${v?.rule ?? ''} ${v?.description ?? ''}`),
  ).length;
  const resFloors = (building?.floors ?? []).filter(f =>
    f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'BASEMENT' && f.floorUse !== 'ROOF' &&
    (f.apartmentUnits?.length ?? 0) > 0,
  );
  const floorAuditFailCount = resFloors.filter(f => {
    const a = (f as { openingAudit?: { meetsVentilationTargets?: boolean; nbc2016Compliant?: boolean } }).openingAudit;
    return a && (a.meetsVentilationTargets === false || a.nbc2016Compliant === false);
  }).length;
  const uncreditedHabitableCount = resFloors.reduce((sum, f) => {
    const winByRoom = new Map<string, number>();
    for (const w of f.windows ?? []) {
      if ((w as { fixedOnly?: boolean }).fixedOnly === true) continue;
      winByRoom.set(w.roomId, (winByRoom.get(w.roomId) ?? 0) + 1);
    }
    const doorsByRoom = new Set<string>();
    for (const d of f.doors ?? []) {
      const rA = f.rooms.find(rm => rm.id === d.connectsRooms[0]);
      const rB = f.rooms.find(rm => rm.id === d.connectsRooms[1]);
      if (rA && rB && (rA.spaceUse === 'OUTDOOR' || rA.type === 'balcony' || rA.type === 'utility')) doorsByRoom.add(rB.id);
      if (rA && rB && (rB.spaceUse === 'OUTDOOR' || rB.type === 'balcony' || rB.type === 'utility')) doorsByRoom.add(rA.id);
    }
    return sum + f.rooms.filter(r => {
      if (!r.unitId) return false;
      const ventMeta = (r as { ventilation?: { meetsOpeningTargets?: boolean }; meetsOpeningTargets?: boolean }).ventilation;
      if (ventMeta?.meetsOpeningTargets === false) return true;
      const meta = (r as { meetsOpeningTargets?: boolean }).meetsOpeningTargets;
      if (meta === false) return true;
      if (['living', 'bedroom', 'kitchen', 'study'].includes(String(r.type))) {
        return (winByRoom.get(r.id) ?? 0) === 0 && !doorsByRoom.has(r.id);
      }
      return false;
    }).length;
  }, 0);
  const regVentUnverified = regRules.filter(
    r => (r?.status === 'NOT_VERIFIED') && ((r as any)?.sourceId === 'ventilation' || /\.ventilation$/i.test(String((r as any)?.id ?? ''))),
  ).length;
  const totalVentIssues = Math.max(qVentIssues, regVentViolations, compVentViolations, floorAuditFailCount, uncreditedHabitableCount);
  const ventilationAndDaylight: DomainAssessments['ventilationAndDaylight'] =
    totalVentIssues > 0
      ? { status: 'FAIL', issueCount: totalVentIssues }
      : regVentUnverified > 0
        ? { status: 'NOT_VERIFIED', issueCount: regVentUnverified }
        : resolvedArchScore === null && regRules.length === 0 && !report && resFloors.length === 0
          ? { status: 'NOT_VERIFIED', issueCount: 0 }
          : { status: 'PASS', issueCount: 0 };

  // G. Parking Validity
  const areaParking = metadata?.areaAssessment?.parking;
  const invalidParkingCount = Array.isArray(areaParking?.invalidIds) ? areaParking.invalidIds.length : 0;
  const markedParkingCount = Array.isArray(areaParking?.markedIds) ? areaParking.markedIds.length : 0;
  const connectedParkingCount = Array.isArray(areaParking?.connectedIds) ? areaParking.connectedIds.length : 0;
  const disconnectedParkingCount = Math.max(0, markedParkingCount - connectedParkingCount);
  const shortfallCars = typeof areaParking?.cars?.shortfall === 'number' ? areaParking.cars.shortfall : null;
  const shortfallBikes = typeof areaParking?.twoWheelers?.shortfall === 'number' ? areaParking.twoWheelers.shortfall : null;
  const hasVerifiedDemand = shortfallCars !== null || shortfallBikes !== null;
  const regParkingViolation = regRules.some(r => String((r as any)?.id ?? '').startsWith('parking.') && r?.status === 'VIOLATION');
  const parkingValidity: DomainAssessments['parkingValidity'] = !areaParking && !regParkingViolation
    ? { status: 'NOT_VERIFIED', shortfallCars: null, shortfallBikes: null, invalidCount: 0, disconnectedCount: 0 }
    : invalidParkingCount > 0 || regParkingViolation || (shortfallCars ?? 0) > 0 || (shortfallBikes ?? 0) > 0
      ? {
          status: 'FAIL',
          shortfallCars,
          shortfallBikes,
          invalidCount: invalidParkingCount,
          disconnectedCount: disconnectedParkingCount,
        }
      : areaParking && markedParkingCount > 0 && disconnectedParkingCount > 0
        ? {
            status: 'NOT_VERIFIED',
            shortfallCars,
            shortfallBikes,
            invalidCount: 0,
            disconnectedCount: disconnectedParkingCount,
          }
        : {
            status: areaParking && hasVerifiedDemand && markedParkingCount > 0 ? 'PASS' : 'NOT_VERIFIED',
            shortfallCars,
            shortfallBikes,
            invalidCount: 0,
            disconnectedCount: 0,
          };

  // H. Fire Safety & Refuge
  const refugeFloors = (building?.floors ?? []).filter(
    f => String(f.floorUse) === 'REFUGE' || f.name === 'REFUGE_FLOOR_PLAN' || /refuge/i.test(f.id ?? ''),
  );
  const refugeRoomsWithFloor = (building?.floors ?? []).flatMap(f =>
    (f.rooms ?? [])
      .filter(
        r =>
          r.tags?.includes('refuge:terrace') ||
          r.tags?.includes('refuge:requires_dedicated_common_access') ||
          /refuge/i.test(r.name ?? ''),
      )
      .map(r => ({ room: r, floor: f })),
  );
  const privateBalconyRefugeIds = refugeRoomsWithFloor
    .filter(({ room: r }) => Boolean(r.unitId) || r.tags?.includes('refuge:requires_dedicated_common_access'))
    .map(({ room: r }) => r.id);
  const inaccessibleRefugeIds = refugeRoomsWithFloor
    .filter(({ room: r, floor: f }) => {
      if (r.unitId) return false;
      const commonIds = new Set(
        (f.rooms ?? [])
          .filter(o => !o.unitId && ['corridor', 'foyer', 'staircase'].includes(String(o.type)))
          .map(o => o.id),
      );
      return !(f.doors ?? []).some(
        d => d.connectsRooms.includes(r.id) && d.connectsRooms.some(cid => commonIds.has(cid)),
      );
    })
    .map(({ room: r }) => r.id);
  const undersizedRefugeIds = refugeRoomsWithFloor
    .filter(({ room: r }) => (r.area ?? 0) < 15_000_000)
    .map(({ room: r }) => r.id);
  const staleWallRefuge = refugeFloors.some(f =>
    (f.walls ?? []).some(w => w.id.startsWith('floor_typical_')) ||
    (f.doors ?? []).some(d => d.wallId.startsWith('floor_typical_')),
  );
  const fireSafetyAndRefuge: DomainAssessments['fireSafetyAndRefuge'] =
    privateBalconyRefugeIds.length > 0
      ? {
          status: 'FAIL',
          privateBalconyRefugeIds,
          note: 'Refuge area reuses a private apartment balcony instead of a dedicated common refuge.',
        }
      : refugeFloors.length > 0 && refugeRoomsWithFloor.length === 0
        ? { status: 'FAIL', privateBalconyRefugeIds: [], note: 'Refuge floor lacks a designated common refuge space.' }
        : inaccessibleRefugeIds.length > 0
          ? { status: 'FAIL', privateBalconyRefugeIds: [], note: `Common refuge lacks direct common-circulation door: ${inaccessibleRefugeIds.join(', ')}` }
          : undersizedRefugeIds.length > 0
            ? { status: 'FAIL', privateBalconyRefugeIds: [], note: `Refuge area below 15 m² fixture minimum: ${undersizedRefugeIds.join(', ')}` }
            : staleWallRefuge
              ? { status: 'FAIL', privateBalconyRefugeIds: [], note: 'Refuge floor contains stale typical-floor wall references.' }
              : refugeRoomsWithFloor.length > 0
                ? { status: 'NOT_VERIFIED', privateBalconyRefugeIds: [], note: 'Dedicated common refuge present with direct common access; jurisdiction-specific statutory verification required.' }
                : { status: 'NOT_VERIFIED', privateBalconyRefugeIds: [], note: 'Fire egress and refuge applicability require verification.' };

  // H2. Plumbing & Washroom Continuity (authoritative exact endpoint + route containment audit)
  const plumbingAndServices = auditBuildingServiceRoutes(building);

  // J. Delivery Eligibility — NEVER pass over failed/stale/missing mandatory checks!
  const blockers: string[] = [];
  if (geometryValidation.status === 'FAIL') blockers.push(`Geometry validation failed (${geometryValidation.issueCount} issue(s))`);
  if (geometryValidation.status === 'STALE') blockers.push('Geometry validation is stale');
  if (engineeringStatus === 'FAILED') blockers.push(`Vertical continuity failed (${engineeringGate?.failingCrossings.length ?? 0} crossing(s))`);
  if (plumbingAndServices.status === 'FAIL') {
    blockers.push(
      `Plumbing / washroom continuity failed (unresolved=${plumbingAndServices.unresolvedBaths}, endpoints=${plumbingAndServices.endpointMismatches}, conflicts=${plumbingAndServices.conflictingPipes})`,
    );
  }
  if (regulatoryCompliance.status === 'VIOLATION') blockers.push(`Regulatory violation (${regulatoryCompliance.violationCount} rule(s))`);
  if (regulatoryCompliance.status === 'STALE') blockers.push('Regulatory assessment is stale');
  if (structuralAdequacy.status === 'FAIL') blockers.push('Structural adequacy failed');
  if (structuralAdequacy.status === 'STALE') blockers.push('Structural assessment is stale');
  if (ventilationAndDaylight.status === 'FAIL') blockers.push(`Ventilation / daylight check failed (${ventilationAndDaylight.issueCount} issue(s))`);
  if (parkingValidity.status === 'FAIL') blockers.push('Parking validity failed (invalid stalls or shortfall)');
  if (fireSafetyAndRefuge.status === 'FAIL') blockers.push('Fire safety / refuge failed (dedicated common refuge required)');
  if (complianceStatus === 'STALE') blockers.push('Compliance report is stale');
  if (archQuality.status === 'STALE') blockers.push('Architectural quality assessment is stale');
  if (!archQuality.totalMatchesComponents) blockers.push('Architectural score total does not match component sum');
  if (metadata?.areaAssessment?.status === 'BLOCKED') blockers.push('Area requirements unmet or unverified');

  const hasMissingRequired =
    regulatoryCompliance.status === 'NOT_VERIFIED' ||
    regulatoryCompliance.status === 'UNASSESSED' ||
    structuralAdequacy.status === 'NOT_VERIFIED' ||
    geometryValidation.status === 'UNASSESSED' ||
    engineeringStatus === 'UNVERIFIED';

  const deliveryEligibility: DomainAssessments['deliveryEligibility'] = {
    status: blockers.length > 0 ? 'BLOCKED' : hasMissingRequired ? 'NOT_VERIFIED' : 'ELIGIBLE_FOR_REVIEW',
    blockers,
  };

  // I. Professional Review — never show REVIEWED when active blockers exist
  const professionalReview: DomainAssessments['professionalReview'] = {
    status:
      (persistedStatus === 'RELEASED' || persistedStatus === 'REVIEWED') && deliveryEligibility.status === 'ELIGIBLE_FOR_REVIEW'
        ? 'REVIEWED'
        : 'PROFESSIONAL_REVIEW_REQUIRED',
    disclaimer: STATUTORY_DISCLAIMER,
  };

  let candidateStatus =
    typeof persistedStatus === 'string' && VALID_LIFECYCLE_STATUSES.has(persistedStatus)
      ? persistedStatus
      : typeof metadata?.projectStatus === 'string' && VALID_LIFECYCLE_STATUSES.has(metadata.projectStatus)
        ? metadata.projectStatus
        : complianceStatus === 'STALE'
          ? 'REVIEW_REQUIRED'
          : 'CONCEPT';

  if (engineeringStatus === 'FAILED') {
    candidateStatus = 'ENGINEERING_GATE_FAILED';
  } else if (engineeringStatus === 'UNVERIFIED' && ['REVIEWED', 'RELEASED', 'COMPLIANT', 'VERIFIED'].includes(candidateStatus)) {
    candidateStatus = 'ENGINEERING_GATE_UNVERIFIED';
  } else if (deliveryEligibility.status !== 'ELIGIBLE_FOR_REVIEW' && ['REVIEWED', 'RELEASED', 'COMPLIANT', 'VERIFIED'].includes(candidateStatus)) {
    candidateStatus = 'REVIEW_REQUIRED';
  } else if (engineeringStatus === 'PASSED' && ['ENGINEERING_GATE_FAILED', 'ENGINEERING_GATE_UNVERIFIED'].includes(candidateStatus)) {
    candidateStatus = complianceStatus === 'STALE' ? 'REVIEW_REQUIRED' : 'CONCEPT';
  }

  return {
    complianceScore: rawScore,
    complianceStatus,
    status: candidateStatus,
    engineeringStatus,
    verticalContinuityStatus: engineeringStatus,
    ...(engineeringGate ? { engineeringGate } : {}),
    assessments: {
      architecturalQuality: archQuality,
      geometryValidation,
      verticalContinuity: {
        status: engineeringStatus,
        failingCrossings: engineeringGate?.failingCrossings.length ?? 0,
        scope: 'SLAB_OPENING_CONTINUITY_ONLY',
      },
      regulatoryCompliance,
      structuralAdequacy,
      ventilationAndDaylight,
      parkingValidity,
      fireSafetyAndRefuge,
      plumbingAndServices,
      professionalReview,
      deliveryEligibility,
    },
  };
}

/**
 * Marks any existing compliance report stale when geometry changes so an old score
 * is never presented as freshly verified for the new revision.
 */
export function markComplianceStaleIfAssessed(building: Building): Building {
  const metadata = (building.metadata ?? {}) as unknown as Record<string, any>;
  const report = metadata?.complianceReport;
  const hasContinuityCheck = Boolean(metadata?.verticalContinuityCheck && typeof metadata.verticalContinuityCheck === 'object');
  if ((!report || typeof report !== 'object') && !hasContinuityCheck) {
    return building;
  }
  return {
    ...building,
    metadata: {
      ...metadata,
      ...(report && typeof report === 'object'
        ? {
            complianceReport: {
              ...report,
              stale: true,
            },
          }
        : {}),
      ...(hasContinuityCheck
        ? {
            verticalContinuityCheck: {
              ...metadata.verticalContinuityCheck,
              stale: true,
            },
          }
        : {}),
    } as any,
  };
}
