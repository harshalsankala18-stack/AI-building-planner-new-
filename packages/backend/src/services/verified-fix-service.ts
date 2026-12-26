import crypto from 'node:crypto';
import {
  DEFAULT_RECOVERY_LOCKS,
  canonicalGeometryHash,
  type Building,
  type MultiSheetApartmentConfig,
  type RecoveryAlternative,
  type RecoveryApplyRequest,
  type RecoveryApplyResult,
  type RecoveryClassification,
  type RecoveryIssueCode,
  type RecoveryIssueSummary,
  type RecoveryLockOptions,
  type RecoverySearchRequest,
  type RecoverySearchResult,
  type RecoverySearchStage,
} from '@ai-floor-planner/core';
import {
  handleProjectGeneration,
  type GenerationRouteDeps,
} from '../api/generation-routes.js';
import type { RouteResponse } from '../api/evaluation-routes.js';
import { STATUTORY_DISCLAIMER } from './project-status.js';
import { auditBuildingServiceRoutes } from '@ai-floor-planner/planning-engine';

const DEFAULT_MAX_CANDIDATES = 6;
const DEFAULT_DEADLINE_MS = 45_000;
const MAX_ALTERNATIVES = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function classifyRuleCode(ruleId: string, description: string): RecoveryIssueCode {
  const hay = `${ruleId} ${description}`;
  if (/window|ventilation|opening|daylight/i.test(hay)) return 'OPENING_DEFICIT';
  if (/stair|tread|riser|headroom|landing/i.test(hay)) return 'STAIR_CLEARANCE';
  if (/parking|stall|approach/i.test(hay)) return 'PARKING_SHORTFALL';
  if (/refuge/i.test(hay)) return 'REFUGE_DEFICIT';
  if (/height|parapet|slab clearance/i.test(hay)) return 'HEIGHT_AUDIT_ERROR';
  return 'UNKNOWN_BLOCKER';
}

export function diagnoseGenerationFailure(input: {
  readonly building?: Building | null;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly udcprReport?: unknown;
  readonly validationReport?: unknown;
  readonly projectStatus?: unknown;
}): RecoveryIssueSummary[] {
  const issues: RecoveryIssueSummary[] = [];
  const seen = new Set<string>();
  const push = (item: RecoveryIssueSummary) => {
    const key = `${item.code}|${item.floorId ?? ''}|${item.roomId ?? ''}|${item.builderMessage}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push(item);
  };

  const heightErrors = input.building?.metadata?.heightAudit?.errors ?? [];
  for (const err of heightErrors) {
    const openHost = /has inconsistent dimensions or exceeds its host/i.test(err);
    push({
      code: openHost ? 'OPEN_BOUNDARY_DOOR' : 'HEIGHT_AUDIT_ERROR',
      severity: 'BLOCKING',
      builderMessage: openHost
        ? 'A door or opening does not fit cleanly inside its host wall or floor clear height.'
        : 'A floor-to-floor height, slab thickness, or parapet check failed.',
      technicalDetail: err,
    });
  }

  const udcpr = isRecord(input.udcprReport) ? input.udcprReport : undefined;
  const rules = Array.isArray(udcpr?.rulesChecked) ? udcpr.rulesChecked : [];
  for (const raw of rules) {
    if (!isRecord(raw) || raw.status !== 'VIOLATION') continue;
    const ruleId = String(raw.id ?? '');
    const desc = String(raw.description ?? 'Regulatory rule violated');
    const actual = typeof raw.actual === 'number' ? raw.actual : undefined;
    const required = typeof raw.required === 'number' ? raw.required : undefined;
    const zeroWindow = actual === 0 && /window|opening|ventilation/i.test(desc);
    const code: RecoveryIssueCode = zeroWindow ? 'LANDLOCKED_ROOM' : classifyRuleCode(ruleId, desc);
    push({
      code,
      severity: 'BLOCKING',
      builderMessage: zeroWindow
        ? `${desc.replace(/^Actual exterior\/balcony\/shaft window openings:\s*/i, '')} has no exterior, balcony, or shaft window opening.`
        : code === 'OPENING_DEFICIT'
          ? `${desc.replace(/^Actual exterior\/balcony\/shaft window openings:\s*/i, '')} does not meet the minimum natural ventilation opening area.`
          : desc,
      technicalDetail: `${ruleId}${actual !== undefined && required !== undefined ? ` (measured ${actual.toFixed(2)} vs required ${required.toFixed(2)} ${String(raw.unit ?? '')})` : ''}`,
      floorId: typeof raw.floorId === 'string' ? raw.floorId : undefined,
      roomId: Array.isArray(raw.elementIds) && typeof raw.elementIds[0] === 'string' ? raw.elementIds[0] : undefined,
      measured: actual,
      required,
      unit: typeof raw.unit === 'string' ? raw.unit : undefined,
      elementIds: Array.isArray(raw.elementIds) ? raw.elementIds.filter((e): e is string => typeof e === 'string') : undefined,
    });
  }

  const val = isRecord(input.validationReport) ? input.validationReport : undefined;
  const errors = Array.isArray(val?.errors) ? val.errors : [];
  const grouped = new Map<string, { count: number; sample: string }>();
  for (const raw of errors) {
    if (!isRecord(raw)) continue;
    const c = String(raw.code ?? 'GEOMETRY_ERROR');
    const msg = String(raw.message ?? raw.description ?? c);
    const prev = grouped.get(c) ?? { count: 0, sample: msg };
    prev.count += 1;
    grouped.set(c, prev);
  }
  for (const [code, info] of grouped) {
    push({
      code: code === 'STAIR_WIDTH' ? 'STAIR_CLEARANCE' : 'GEOMETRY_VALIDATION_FAIL',
      severity: 'BLOCKING',
      builderMessage: `${info.count} geometry check issue(s) detected (${code.replaceAll('_', ' ').toLowerCase()}).`,
      technicalDetail: `${code} (${info.count}x): ${info.sample}`,
    });
  }

  if (issues.length === 0 && (input.errorCode || input.errorMessage)) {
    const code: RecoveryIssueCode =
      input.errorCode === 'AREA_REQUIREMENTS_UNMET' ? 'AREA_TARGET_UNMET' :
      input.errorCode === 'PROJECT_BUDGET_UNMET' ? 'BUDGET_UNMET' :
      input.errorCode === 'FEASIBILITY_ERROR' ? 'INFEASIBLE_BRIEF' :
      'UNKNOWN_BLOCKER';
    push({
      code,
      severity: 'BLOCKING',
      builderMessage: input.errorMessage || 'This draft failed one or more mandatory checks.',
      technicalDetail: `${input.errorCode ?? 'PLAN_QUALITY_ERROR'}: ${input.errorMessage ?? 'No additional detail recorded.'}`,
    });
  }

  return issues;
}

interface CandidateSpec {
  readonly stage: RecoverySearchStage;
  readonly label: string;
  readonly summary: string;
  readonly config: MultiSheetApartmentConfig;
  readonly seed: number;
  readonly changedParameters: ReadonlyArray<{ field: string; from: string; to: string }>;
}

function buildCandidates(
  baseConfig: MultiSheetApartmentConfig,
  baseSeed: number,
  locks: RecoveryLockOptions,
  maxCandidates: number,
): CandidateSpec[] {
  const candidates: CandidateSpec[] = [];
  const push = (c: CandidateSpec) => {
    if (candidates.length < maxCandidates) candidates.push(c);
  };

  // Stage A — deterministic seed variations (preserves ALL locked requirements)
  if (locks.allowSeedRetry) {
    for (const delta of [1, 2]) {
      const nextSeed = baseSeed + delta;
      push({
        stage: 'STAGE_A_SEED_RETRY',
        label: `Alternative layout (seed #${nextSeed})`,
        summary: 'Re-runs the same brief with a new deterministic seed while keeping every locked setting.',
        config: { ...baseConfig, generationSeed: nextSeed },
        seed: nextSeed,
        changedParameters: [{ field: 'generationSeed', from: String(baseSeed), to: String(nextSeed) }],
      });
    }
  }

  // Stage B — flat orientation variant (preserves shape, plot, mix, areas, utilities, dining, parking)
  if (locks.allowOrientationVariants) {
    const cur = baseConfig.flatOrientationMode ?? 'opposite_mirror';
    const next = cur === 'opposite_mirror' ? 'anticlockwise_rotation' : 'opposite_mirror';
    push({
      stage: 'STAGE_B_ORIENTATION',
      label: next === 'anticlockwise_rotation' ? 'Anticlockwise flat rotation' : 'Mirrored flat orientation',
      summary: `Switches apartment mirroring from ${cur} to ${next} to test better window and entry alignment.`,
      config: { ...baseConfig, flatOrientationMode: next },
      seed: baseSeed,
      changedParameters: [{ field: 'flatOrientationMode', from: cur, to: next }],
    });
  }

  // Stage C — add inter-flat compact OTS court when the brief had none (never drops an existing OTS)
  if (baseConfig.interFlatOtsMode === 'none') {
    push({
      stage: 'STAGE_C_OTS_EXPANSION',
      label: 'Add inter-flat ventilation court (compact OTS)',
      summary: 'Enables a compact inter-flat open-to-sky court to provide natural ventilation while keeping locked settings.',
      config: { ...baseConfig, interFlatOtsMode: 'compact_ots' },
      seed: baseSeed,
      changedParameters: [{ field: 'interFlatOtsMode', from: 'none', to: 'compact_ots' }],
    });
  }

  // Stage D — straight balcony fallback (only when user unlocked balcony geometry)
  if (!locks.lockBalconyGeometry && baseConfig.balconyGeometry && baseConfig.balconyGeometry !== 'straight') {
    push({
      stage: 'STAGE_D_BALCONY_STRAIGHT',
      label: 'Straight balconies (simplified perimeter)',
      summary: 'Replaces curved balconies with straight balconies to resolve envelope or opening conflicts.',
      config: { ...baseConfig, balconyGeometry: 'straight' },
      seed: baseSeed,
      changedParameters: [{ field: 'balconyGeometry', from: baseConfig.balconyGeometry, to: 'straight' }],
    });
  }

  // Stage E — combined living & dining (only when user explicitly unlocked separate dining)
  if (!locks.lockSeparateDining && baseConfig.includeSeparateDining !== false) {
    push({
      stage: 'STAGE_E_COMBINED_DINING',
      label: 'Combined living & dining hall',
      summary: 'Combines living and dining into one daylit hall so 3BHK units retain direct exterior windows.',
      config: { ...baseConfig, includeSeparateDining: false },
      seed: baseSeed,
      changedParameters: [
        {
          field: 'includeSeparateDining',
          from: baseConfig.includeSeparateDining === undefined ? 'auto (dedicated for 3BHK+)' : 'true',
          to: 'false',
        },
      ],
    });
  }

  // Stage F — parking mode alternative (only when user explicitly unlocked parking mode)
  if (!locks.lockParkingMode && baseConfig.parkingMode === 'STILT_ONLY') {
    push({
      stage: 'STAGE_F_PARKING_MODE',
      label: 'Stilt + surface parking',
      summary: 'Allows surface parking overflow in addition to stilt parking without reducing flats.',
      config: { ...baseConfig, parkingMode: 'STILT_AND_SURFACE' },
      seed: baseSeed,
      changedParameters: [{ field: 'parkingMode', from: 'STILT_ONLY', to: 'STILT_AND_SURFACE' }],
    });
  }

  // Stage G — modest plot expansion suggestion (only when user explicitly unlocked plot size)
  if (!locks.lockPlotSize) {
    const nextW = baseConfig.plotWidthMm + 4000;
    const nextD = baseConfig.plotDepthMm + 4000;
    push({
      stage: 'STAGE_G_PLOT_EXPANSION',
      label: `Expanded plot (+4 m × +4 m)`,
      summary: `Tests a ${(nextW / 1000).toFixed(0)} × ${(nextD / 1000).toFixed(0)} m site as a read-only feasibility comparison.`,
      config: {
        ...baseConfig,
        plotWidthMm: nextW,
        plotDepthMm: nextD,
        regulatoryContext: baseConfig.regulatoryContext
          ? { ...baseConfig.regulatoryContext, plotAreaSqm: (nextW / 1000) * (nextD / 1000) }
          : undefined,
      },
      seed: baseSeed,
      changedParameters: [
        {
          field: 'plotDimensions',
          from: `${(baseConfig.plotWidthMm / 1000).toFixed(0)}×${(baseConfig.plotDepthMm / 1000).toFixed(0)} m`,
          to: `${(nextW / 1000).toFixed(0)}×${(nextD / 1000).toFixed(0)} m`,
        },
      ],
    });
  }

  return candidates;
}

function stableSerialize(value: unknown): string {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableSerialize).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableSerialize(obj[k])}`).join(',')}}`;
}

export function computeRequestFingerprint(
  config: MultiSheetApartmentConfig,
  seed: number,
): string {
  const normalized = {
    seed,
    buildingShape: config.buildingShape,
    plotWidthMm: config.plotWidthMm,
    plotDepthMm: config.plotDepthMm,
    roadWidthMm: config.roadWidthMm,
    roadAccessSides: config.roadAccessSides,
    setbacksMm: config.setbacksMm,
    flatsPerFloor: config.flatsPerFloor,
    units: config.units,
    numTypicalFloors: config.numTypicalFloors,
    floorToFloorHeightMm: config.floorToFloorHeightMm,
    stiltHeightMm: config.stiltHeightMm,
    basementHeightMm: config.basementHeightMm,
    verticalStackType: config.verticalStackType,
    areaMode: config.areaMode,
    areaContractVersion: config.areaContractVersion,
    structuralLayoutMode: config.structuralLayoutMode,
    parkingMode: config.parkingMode,
    interFlatOtsMode: config.interFlatOtsMode,
    flatOrientationMode: config.flatOrientationMode,
    balconyGeometry: config.balconyGeometry,
    includeStudyRoom: config.includeStudyRoom,
    includeSeparateDining: config.includeSeparateDining,
    jurisdiction: config.jurisdiction,
    lotAllotmentMode: config.lotAllotmentMode,
  };
  return crypto.createHash('sha256').update(stableSerialize(normalized)).digest('hex');
}

function diffConfigs(
  baseConfig: MultiSheetApartmentConfig,
  baseSeed: number,
  candConfig: MultiSheetApartmentConfig,
  candSeed: number,
): Array<{ field: string; from: string; to: string }> {
  const diffs: Array<{ field: string; from: string; to: string }> = [];
  const check = (field: string, a: unknown, b: unknown) => {
    if (stableSerialize(a) !== stableSerialize(b)) {
      diffs.push({ field, from: String(a ?? 'default'), to: String(b ?? 'default') });
    }
  };
  check('generationSeed', baseSeed, candSeed);
  check('buildingShape', baseConfig.buildingShape, candConfig.buildingShape);
  check('plotDimensions', `${baseConfig.plotWidthMm}×${baseConfig.plotDepthMm}`, `${candConfig.plotWidthMm}×${candConfig.plotDepthMm}`);
  check('flatsPerFloor', baseConfig.flatsPerFloor, candConfig.flatsPerFloor);
  check('flatOrientationMode', baseConfig.flatOrientationMode ?? 'opposite_mirror', candConfig.flatOrientationMode ?? 'opposite_mirror');
  check('interFlatOtsMode', baseConfig.interFlatOtsMode ?? 'default', candConfig.interFlatOtsMode ?? 'default');
  check('balconyGeometry', baseConfig.balconyGeometry ?? 'straight', candConfig.balconyGeometry ?? 'straight');
  check('includeSeparateDining', baseConfig.includeSeparateDining === undefined ? 'auto (dedicated for 3BHK+)' : baseConfig.includeSeparateDining, candConfig.includeSeparateDining === undefined ? 'auto (dedicated for 3BHK+)' : candConfig.includeSeparateDining);
  check('parkingMode', baseConfig.parkingMode ?? 'default', candConfig.parkingMode ?? 'default');
  return diffs;
}

export function checkLocksPreserved(
  baseConfig: MultiSheetApartmentConfig,
  candConfig: MultiSheetApartmentConfig,
  locks: RecoveryLockOptions,
): { ok: boolean; violations: string[] } {
  const violations: string[] = [];
  if (locks.lockShape && baseConfig.buildingShape !== candConfig.buildingShape) {
    violations.push(`Locked buildingShape changed (${baseConfig.buildingShape} → ${candConfig.buildingShape}).`);
  }
  if (
    locks.lockPlotSize &&
    (baseConfig.plotWidthMm !== candConfig.plotWidthMm || baseConfig.plotDepthMm !== candConfig.plotDepthMm)
  ) {
    violations.push(`Locked plot dimensions changed (${baseConfig.plotWidthMm}×${baseConfig.plotDepthMm} → ${candConfig.plotWidthMm}×${candConfig.plotDepthMm}).`);
  }
  if (locks.lockFlatsPerFloor && baseConfig.flatsPerFloor !== candConfig.flatsPerFloor) {
    violations.push(`Locked flatsPerFloor changed (${baseConfig.flatsPerFloor} → ${candConfig.flatsPerFloor}).`);
  }
  if (locks.lockBhkMix) {
    const bMix = (baseConfig.units ?? []).map((u) => u.bhkType).join(',');
    const cMix = (candConfig.units ?? []).map((u) => u.bhkType).join(',');
    if (bMix !== cMix) violations.push(`Locked BHK mix changed (${bMix} → ${cMix}).`);
  }
  if (locks.lockExactAreas) {
    if (baseConfig.areaMode === 'specified_unit_areas' && candConfig.areaMode !== 'specified_unit_areas') {
      violations.push('Locked exact areaMode changed away from specified_unit_areas.');
    }
    const bUnits = baseConfig.units ?? [];
    const cUnits = candConfig.units ?? [];
    if (bUnits.length !== cUnits.length) {
      violations.push('Locked unit count changed.');
    } else {
      for (let i = 0; i < bUnits.length; i++) {
        if (
          bUnits[i]!.targetCarpetSqFt !== cUnits[i]!.targetCarpetSqFt ||
          bUnits[i]!.targetBuiltUpSqFt !== cUnits[i]!.targetBuiltUpSqFt ||
          bUnits[i]!.targetSuperBuiltUpSqFt !== cUnits[i]!.targetSuperBuiltUpSqFt
        ) {
          violations.push(`Locked area target changed for unit ${i + 1}.`);
        }
      }
    }
  }
  if (locks.lockUtilityBalconies) {
    const bUtil = (baseConfig.units ?? []).map((u) => Boolean(u.hasUtilityBalcony)).join(',');
    const cUtil = (candConfig.units ?? []).map((u) => Boolean(u.hasUtilityBalcony)).join(',');
    if (bUtil !== cUtil) violations.push('Locked utility balcony configuration changed.');
  }
  if (locks.lockSeparateDining && baseConfig.includeSeparateDining !== candConfig.includeSeparateDining) {
    violations.push(`Locked includeSeparateDining changed (${String(baseConfig.includeSeparateDining)} → ${String(candConfig.includeSeparateDining)}).`);
  }
  if (locks.lockBalconyGeometry && (baseConfig.balconyGeometry ?? 'straight') !== (candConfig.balconyGeometry ?? 'straight')) {
    violations.push(`Locked balconyGeometry changed (${baseConfig.balconyGeometry ?? 'straight'} → ${candConfig.balconyGeometry ?? 'straight'}).`);
  }
  if (locks.lockParkingMode && baseConfig.parkingMode !== candConfig.parkingMode) {
    violations.push(`Locked parkingMode changed (${baseConfig.parkingMode} → ${candConfig.parkingMode}).`);
  }
  return { ok: violations.length === 0, violations };
}

export interface RecoveryCandidateAssessment {
  readonly verifiedPass: boolean;
  readonly classification: RecoveryClassification;
  readonly gateFailures: string[];
  readonly incompleteChecks: string[];
  readonly qualityScore: number | null;
  readonly geometryIssueCount: number;
  readonly regulatoryViolationCount: number;
  readonly heightErrorCount: number;
  readonly hardFailuresRemaining: number;
  readonly ventilationStatus: string;
  readonly geometryValidationStatus: string;
  readonly verticalContinuityStatus: string;
  readonly verticalFailingCrossings: number;
  readonly validationIsValid: boolean | null;
  readonly areaStatus: string;
  readonly deliveryStatus: string;
  readonly locksPreserved: boolean;
}

export function assessRecoveryCandidate(params: {
  readonly httpStatus: number;
  readonly json: Record<string, any>;
  readonly building: Building;
  readonly baseConfig: MultiSheetApartmentConfig;
  readonly candConfig: MultiSheetApartmentConfig;
  readonly locks: RecoveryLockOptions;
}): RecoveryCandidateAssessment {
  const { httpStatus, json, building, baseConfig, candConfig, locks } = params;
  const ps = json?.projectStatus as any;
  const assessments = ps?.assessments ?? {};
  const gateFailures: string[] = [];
  const incompleteChecks: string[] = [];

  if (httpStatus !== 200) {
    gateFailures.push(`Generation returned HTTP ${httpStatus} (${String(json?.error?.code ?? 'PLAN_QUALITY_ERROR')}).`);
  }

  const lockCheck = checkLocksPreserved(baseConfig, candConfig, locks);
  if (!lockCheck.ok) {
    gateFailures.push(...lockCheck.violations);
  }

  const qualityScore = typeof assessments.architecturalQuality?.score === 'number'
    ? assessments.architecturalQuality.score
    : null;
  const archStatus = String(assessments.architecturalQuality?.status ?? 'UNASSESSED');
  if (archStatus === 'STALE') {
    gateFailures.push('Architectural quality assessment is stale.');
  } else if (archStatus !== 'ASSESSED') {
    incompleteChecks.push(`Architectural quality status: ${archStatus}.`);
  }

  // Geometry validation — missing/stale/FAIL must NEVER silently pass as 0 issues.
  const geoRaw = assessments.geometryValidation;
  const geometryValidationStatus = String(geoRaw?.status ?? 'UNASSESSED');
  const geometryIssueCount = typeof geoRaw?.issueCount === 'number' && Number.isFinite(geoRaw.issueCount)
    ? geoRaw.issueCount
    : 0;
  if (geometryValidationStatus === 'FAIL' || geometryIssueCount > 0) {
    gateFailures.push(`Geometry validation failed (${Math.max(1, geometryIssueCount)} issue(s)).`);
  } else if (geometryValidationStatus === 'STALE') {
    gateFailures.push('Geometry validation is stale.');
  } else if (geometryValidationStatus !== 'PASS') {
    incompleteChecks.push(`Geometry validation status: ${geometryValidationStatus}.`);
  }

  const valReport = json?.validationReport as Record<string, any> | undefined;
  const validationIsValid = typeof valReport?.isValid === 'boolean' ? valReport.isValid : null;
  if (validationIsValid === false) {
    gateFailures.push('Authoritative validationReport.isValid is false.');
  } else if (validationIsValid === null) {
    incompleteChecks.push('validationReport.isValid is missing.');
  }
  if (valReport?.geometryHealthy === false && geometryIssueCount === 0) {
    gateFailures.push('validationReport.geometryHealthy is false.');
  }

  // Height audit
  const heightErrorCount = Number(building.metadata?.heightAudit?.errors?.length ?? 0);
  if (heightErrorCount > 0) {
    gateFailures.push(`Height / host-wall audit failed (${heightErrorCount} error(s)).`);
  }

  // Regulatory compliance (keep NOT_VERIFIED honest — only VIOLATION / STALE hard-fail architectural recovery)
  const regRaw = assessments.regulatoryCompliance;
  const regStatus = String(regRaw?.status ?? 'UNASSESSED');
  const regulatoryViolationCount = typeof regRaw?.violationCount === 'number' && Number.isFinite(regRaw.violationCount)
    ? regRaw.violationCount
    : 0;
  if (regStatus === 'VIOLATION' || regulatoryViolationCount > 0) {
    gateFailures.push(`Mandatory regulatory/opening violation (${Math.max(1, regulatoryViolationCount)} rule(s)).`);
  } else if (regStatus === 'STALE') {
    gateFailures.push('Regulatory assessment is stale.');
  } else if (regStatus === 'NOT_VERIFIED' || regStatus === 'UNASSESSED') {
    incompleteChecks.push(`Regulatory compliance: ${regStatus} (site/authority review required).`);
  }

  // Ventilation & daylight
  const ventRaw = assessments.ventilationAndDaylight;
  const ventilationStatus = String(ventRaw?.status ?? 'UNASSESSED');
  if (ventilationStatus === 'FAIL') {
    const vCount = Number(ventRaw?.issueCount ?? 1);
    gateFailures.push(`Ventilation / daylight check failed (${vCount} issue(s)).`);
  } else if (ventilationStatus === 'STALE') {
    gateFailures.push('Ventilation / daylight check is stale.');
  } else if (ventilationStatus !== 'PASS') {
    const vCount = Number(ventRaw?.issueCount ?? 0);
    incompleteChecks.push(
      vCount > 0
        ? `Ventilation / daylight NOT_VERIFIED (${vCount} room check(s) require manual depth/exposure review).`
        : `Ventilation / daylight status: ${ventilationStatus}.`,
    );
  }

  // Vertical opening continuity (shafts / stairs)
  const vertRaw = assessments.verticalContinuity;
  const verticalContinuityStatus = String(vertRaw?.status ?? 'UNVERIFIED');
  const verticalFailingCrossings = typeof vertRaw?.failingCrossings === 'number' && Number.isFinite(vertRaw.failingCrossings)
    ? vertRaw.failingCrossings
    : 0;
  if (verticalContinuityStatus === 'FAILED' || verticalFailingCrossings > 0) {
    gateFailures.push(`Vertical shaft/stair continuity failed (${Math.max(1, verticalFailingCrossings)} crossing(s)).`);
  } else if (verticalContinuityStatus === 'UNVERIFIED') {
    incompleteChecks.push('Vertical opening continuity unverified.');
  }

  // Area requirements (exact carpet check when specified)
  const areaAssess = (json?.areaAssessment ?? building.metadata?.areaAssessment) as any;
  const areaStatus = String(areaAssess?.status ?? 'UNASSESSED');
  if (areaStatus === 'BLOCKED') {
    gateFailures.push('Area requirements assessment is BLOCKED.');
  } else if (candConfig.areaMode === 'specified_unit_areas') {
    const rows: any[] = Array.isArray(areaAssess?.rows) ? areaAssess.rows : [];
    const nonExact = rows.filter((r) => r?.status !== 'EXACT').length;
    if (areaAssess?.outcome !== 'EXACT' || rows.length === 0 || nonExact > 0) {
      gateFailures.push(`Exact carpet area requirement not satisfied (${nonExact} non-exact / ${rows.length} rows).`);
    }
  }

  // Plumbing, washroom ducts, exact stack endpoints & route containment
  const serviceAudit = auditBuildingServiceRoutes(building);
  if (serviceAudit.status === 'FAIL') {
    if (serviceAudit.unresolvedBaths > 0) {
      gateFailures.push(`Washroom duct/stack continuity failed (${serviceAudit.unresolvedBaths}/${serviceAudit.totalBaths} unresolved washroom(s)).`);
    }
    if (serviceAudit.endpointMismatches > 0) {
      gateFailures.push(`Plumbing endpoint coincidence failed (${serviceAudit.endpointMismatches} pipe endpoint(s) miss stack centre).`);
    }
    if (serviceAudit.conflictingPipes > 0) {
      gateFailures.push(
        `Plumbing route conflict(s) detected (${serviceAudit.conflictingPipes} run(s): void=${serviceAudit.voidRuns}, stair=${serviceAudit.stairRuns}, lift=${serviceAudit.liftRuns}, otherUnit=${serviceAudit.otherUnitRuns}, uncovered=${serviceAudit.uncoveredRuns}).`,
      );
    }
  } else if (serviceAudit.status === 'NOT_VERIFIED') {
    incompleteChecks.push('Plumbing & washroom continuity not verified (missing MEP plan or residential floors).');
  }

  // Fire safety / refuge & parking hard failures
  const fireStatus = String(assessments.fireSafetyAndRefuge?.status ?? 'NOT_VERIFIED');
  if (fireStatus === 'FAIL') {
    gateFailures.push('Fire safety / refuge check failed.');
  } else if (fireStatus === 'NOT_VERIFIED') {
    incompleteChecks.push('Fire safety / refuge requires verification.');
  }

  const parkingStatus = String(assessments.parkingValidity?.status ?? 'NOT_VERIFIED');
  if (parkingStatus === 'FAIL') {
    gateFailures.push('Parking validity failed (invalid stalls or shortfall).');
  } else if (parkingStatus === 'NOT_VERIFIED') {
    incompleteChecks.push('Parking validity requires verification.');
  }

  // Shape / apartment-count fidelity
  const resFloors = (building.floors ?? []).filter(
    (f) => f.floorUse === 'RESIDENTIAL' || (f.apartmentUnits?.length ?? 0) > 0,
  );
  if (resFloors.length === 0) {
    gateFailures.push('No residential floor generated.');
  } else if (resFloors[0]!.apartmentUnits && resFloors[0]!.apartmentUnits.length !== candConfig.flatsPerFloor) {
    gateFailures.push(`Expected ${candConfig.flatsPerFloor} flat(s) per floor, got ${resFloors[0]!.apartmentUnits.length}.`);
  }

  const deliveryStatus = String(assessments.deliveryEligibility?.status ?? 'NOT_VERIFIED');
  if (deliveryStatus === 'BLOCKED' || deliveryStatus === 'NOT_VERIFIED') {
    incompleteChecks.push(`Delivery eligibility: ${deliveryStatus}.`);
  }

  const structuralStatus = String(assessments.structuralAdequacy?.status ?? 'NOT_VERIFIED');
  if (structuralStatus === 'NOT_VERIFIED') {
    incompleteChecks.push('Structural engineering adequacy NOT_VERIFIED (deferred or uncalculated).');
  }

  const hardFailuresRemaining =
    geometryIssueCount +
    regulatoryViolationCount +
    heightErrorCount +
    verticalFailingCrossings +
    (ventilationStatus === 'FAIL' && regulatoryViolationCount === 0 ? Math.max(1, Number(ventRaw?.issueCount ?? 1)) : 0);

  const verifiedPass = gateFailures.length === 0;
  const classification: RecoveryClassification = verifiedPass
    ? 'VERIFIED_ARCHITECTURAL_CORRECTION'
    : httpStatus !== 200
      ? 'DIAGNOSTIC_CANDIDATE'
      : 'PARTIAL_IMPROVEMENT';

  return {
    verifiedPass,
    classification,
    gateFailures,
    incompleteChecks,
    qualityScore,
    geometryIssueCount,
    regulatoryViolationCount,
    heightErrorCount,
    hardFailuresRemaining,
    ventilationStatus,
    geometryValidationStatus,
    verticalContinuityStatus,
    verticalFailingCrossings,
    validationIsValid,
    areaStatus,
    deliveryStatus,
    locksPreserved: lockCheck.ok,
  };
}

const applyIdempotencyCache = new Map<string, { fingerprint: string; response: RouteResponse }>();
const MAX_IDEMPOTENCY_ENTRIES = 64;

export function computePhysicalFloorDigest(building: Building): string {
  const normId = (id: string | undefined, floorId: string) =>
    id ? id.replaceAll(floorId, 'F').replaceAll(building.id, 'B').replaceAll(building.projectId ?? '', 'P') : '';
  const floors = [...(building.floors ?? [])]
    .sort((a, b) => a.level - b.level)
    .map((f) => ({
      level: f.level,
      floorUse: f.floorUse,
      boundary: f.boundary?.points ?? [],
      rooms: [...(f.rooms ?? [])]
        .map((r) => ({
          id: normId(r.id, f.id),
          type: r.type,
          unitId: r.unitId ?? '',
          role: r.architecturalRole ?? '',
          openToSky: Boolean(r.openToSky),
          boundary: r.boundary?.points ?? [],
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
      walls: [...(f.walls ?? [])]
        .map((w) => ({
          start: w.startPoint,
          end: w.endPoint,
          thickness: w.thickness,
          wallUse: w.wallUse ?? '',
          roomIds: (w.roomIds ?? []).map((id) => normId(id, f.id)).sort(),
        }))
        .sort((a, b) => a.start.x - b.start.x || a.start.y - b.start.y || a.end.x - b.end.x || a.end.y - b.end.y),
      doors: [...(f.doors ?? [])]
        .map((d) => ({
          pos: d.position,
          width: d.width,
          type: d.type,
          connects: (d.connectsRooms ?? []).map((id) => normId(id, f.id)).sort(),
        }))
        .sort((a, b) => a.pos.x - b.pos.x || a.pos.y - b.pos.y),
      windows: [...(f.windows ?? [])]
        .map((w) => ({
          pos: w.position,
          width: w.width,
          height: w.height,
          type: w.type,
        }))
        .sort((a, b) => a.pos.x - b.pos.x || a.pos.y - b.pos.y),
    }));
  return crypto.createHash('sha256').update(stableSerialize(floors)).digest('hex');
}

export async function findVerifiedFixes(
  body: unknown,
  deps: GenerationRouteDeps,
  signal?: AbortSignal,
): Promise<RouteResponse> {
  if (!isRecord(body) || !isRecord(body.config)) {
    return {
      status: 400,
      json: { error: { code: 'INVALID_REQUEST', message: 'Provide { config, locks?, seed? }.' } },
    };
  }
  const req = body as unknown as RecoverySearchRequest;
  const locks: RecoveryLockOptions = { ...DEFAULT_RECOVERY_LOCKS, ...(req.locks ?? {}) };
  const baseConfig = req.config;
  const baseSeed = Number.isSafeInteger(req.seed) && (req.seed ?? 0) >= 1 ? req.seed! : (baseConfig.generationSeed ?? 1);
  const sourceRequestFingerprint = req.sourceRequestFingerprint ?? computeRequestFingerprint(baseConfig, baseSeed);
  const sourceProjectId = req.sourceProjectId ?? baseConfig.projectId;
  const sourceRevision = req.sourceRevision;
  const maxCandidates = Math.max(1, Math.min(10, req.maxCandidates ?? DEFAULT_MAX_CANDIDATES));
  const deadlineMs = Math.max(5_000, Math.min(90_000, req.deadlineMs ?? DEFAULT_DEADLINE_MS));
  const startedAt = Date.now();

  const initialIssues = diagnoseGenerationFailure({
    errorCode: req.failedContext?.errorCode,
    errorMessage: req.failedContext?.errorMessage,
  });

  const candidates = buildCandidates(baseConfig, baseSeed, locks, maxCandidates);
  const seenHashes = new Set<string>(req.rejectedTopologyHashes ?? []);
  const seenPhysicalDigests = new Set<string>();
  const sourcePhysicalDigest = req.sourcePhysicalDigest;
  if (sourcePhysicalDigest) seenPhysicalDigests.add(sourcePhysicalDigest);
  const evaluated: Array<Omit<RecoveryAlternative, 'rank'>> = [];
  let searchedCandidates = 0;
  let duplicateTopologiesSkipped = 0;
  let maxCandidateMs = 0;
  let unchangedCandidatesSkipped = 0;
  let stopReason = 'All bounded candidates evaluated.';
  let status: RecoverySearchResult['status'] = 'NO_VERIFIED_FIX_FOUND';

  // Always establish a baseline physical comparison when neither digest nor hash
  // is supplied — never certify an unchanged retry at short deadlines (<15s).
  let baselinePhysicalDigest = sourcePhysicalDigest;
  if (!baselinePhysicalDigest && !req.sourceGeometryHash) {
    if (Date.now() - startedAt >= deadlineMs) {
      return {
        status: 200,
        json: {
          status: 'TIMED_OUT',
          issues: initialIssues,
          locked: locks,
          sourceProjectId,
          sourceRevision,
          sourceRequestFingerprint,
          searchedCandidates: 0,
          duplicateTopologiesSkipped: 0,
          elapsedMs: Date.now() - startedAt,
          stopReason: 'Baseline physical comparison could not be established within the search budget; unchanged candidates cannot be certified as verified fixes.',
          alternatives: [],
          disclaimer: STATUTORY_DISCLAIMER,
        } satisfies RecoverySearchResult as unknown as Record<string, unknown>,
      };
    }
    try {
      const baselineStarted = Date.now();
      const baseRes = await handleProjectGeneration(
        { config: baseConfig, seed: baseSeed, rejectedTopologyHashes: req.rejectedTopologyHashes ?? [] },
        { gemini: null },
      );
      maxCandidateMs = Date.now() - baselineStarted;
      const source = baseRes.json as { building?: Building; diagnosticCandidate?: Building } | undefined;
      const baseBuilding = source?.building ?? source?.diagnosticCandidate;
      if (baseBuilding) {
        baselinePhysicalDigest = computePhysicalFloorDigest(baseBuilding);
        seenPhysicalDigests.add(baselinePhysicalDigest);
      }
    } catch {
      baselinePhysicalDigest = undefined;
    }
    if (!baselinePhysicalDigest) {
      const timedOut = Date.now() - startedAt >= deadlineMs;
      return {
        status: 200,
        json: {
          status: timedOut ? 'TIMED_OUT' : 'NO_VERIFIED_FIX_FOUND',
          issues: initialIssues,
          locked: locks,
          sourceProjectId,
          sourceRevision,
          sourceRequestFingerprint,
          searchedCandidates: 0,
          duplicateTopologiesSkipped: 0,
          elapsedMs: Date.now() - startedAt,
          stopReason: 'Baseline physical comparison could not be established; unchanged candidates cannot be certified as verified fixes.',
          alternatives: [],
          disclaimer: STATUTORY_DISCLAIMER,
        } satisfies RecoverySearchResult as unknown as Record<string, unknown>,
      };
    }
  }

  for (const cand of candidates) {
    if (signal?.aborted) {
      status = 'CANCELLED';
      stopReason = 'Search cancelled by caller.';
      break;
    }
    const elapsedBefore = Date.now() - startedAt;
    if (elapsedBefore >= deadlineMs || elapsedBefore + maxCandidateMs > deadlineMs) {
      status = 'TIMED_OUT';
      stopReason = `Search budget of ${Math.round(deadlineMs / 1000)}s reached after ${searchedCandidates} candidate(s).`;
      break;
    }
    searchedCandidates += 1;
    const candStartedAt = Date.now();
    // Use deterministic verification (no AI provider calls during candidate search).
    const res = await handleProjectGeneration(
      {
        config: cand.config,
        seed: cand.seed,
        rejectedTopologyHashes: req.rejectedTopologyHashes ?? [],
      },
      { gemini: null },
    );
    // Failed and identical layouts still consumed a full solver run. Include
    // that time before any early continue so the next run fits the budget.
    maxCandidateMs = Math.max(maxCandidateMs, Date.now() - candStartedAt);
    const json = res.json as Record<string, any>;
    const building = (json?.building ?? json?.diagnosticCandidate) as Building | undefined;
    if (!building) continue;

    let geoHash = '';
    try {
      geoHash = canonicalGeometryHash(building);
    } catch {
      geoHash = `${cand.stage}:${cand.seed}`;
    }
    const physicalDigest = computePhysicalFloorDigest(building);
    const isUnchangedFromSource =
      Boolean(baselinePhysicalDigest && physicalDigest === baselinePhysicalDigest) ||
      Boolean(req.sourceGeometryHash && geoHash === req.sourceGeometryHash);
    const isDuplicate = seenHashes.has(geoHash) || seenPhysicalDigests.has(physicalDigest);
    if (isUnchangedFromSource) {
      unchangedCandidatesSkipped += 1;
      duplicateTopologiesSkipped += 1;
      seenHashes.add(geoHash);
      seenPhysicalDigests.add(physicalDigest);
      continue;
    }
    if (isDuplicate) {
      duplicateTopologiesSkipped += 1;
      continue;
    }
    seenHashes.add(geoHash);
    seenPhysicalDigests.add(physicalDigest);

    const assessed = assessRecoveryCandidate({
      httpStatus: res.status,
      json,
      building,
      baseConfig,
      candConfig: cand.config,
      locks,
    });

    evaluated.push({
      id: `${cand.stage}:${cand.seed}`,
      stage: cand.stage,
      label: cand.label,
      summary: cand.summary,
      changedParameters: cand.changedParameters,
      config: cand.config,
      building,
      projectStatus: json?.projectStatus,
      validationReport: json?.validationReport,
      udcprReport: json?.udcprReport,
      areaAssessment: json?.areaAssessment,
      qualityScore: assessed.qualityScore,
      geometryIssueCount: assessed.geometryIssueCount,
      regulatoryViolationCount: assessed.regulatoryViolationCount,
      heightErrorCount: assessed.heightErrorCount,
      hardFailuresRemaining: assessed.hardFailuresRemaining,
      verifiedPass: assessed.verifiedPass,
      classification: assessed.classification,
      gateFailures: assessed.gateFailures,
      incompleteChecks: assessed.incompleteChecks,
      ventilationStatus: assessed.ventilationStatus,
      geometryValidationStatus: assessed.geometryValidationStatus,
      verticalContinuityStatus: assessed.verticalContinuityStatus,
      verticalFailingCrossings: assessed.verticalFailingCrossings,
      validationIsValid: assessed.validationIsValid,
      areaStatus: assessed.areaStatus,
      deliveryStatus: assessed.deliveryStatus,
      locksPreserved: assessed.locksPreserved,
      changedRequirementsDisclosed: cand.changedParameters.length > 0,
      sourceProjectId,
      sourceRevision,
      sourceRequestFingerprint,
      geometryHash: geoHash,
      physicalDigest,
    });
    const candElapsed = Date.now() - candStartedAt;
    if (candElapsed > maxCandidateMs) maxCandidateMs = candElapsed;
    if (Date.now() - startedAt >= deadlineMs) {
      status = 'TIMED_OUT';
      stopReason = `Search budget of ${Math.round(deadlineMs / 1000)}s reached after ${searchedCandidates} candidate(s).`;
      break;
    }
  }

  // Hard-constraint-first ranking: verified pass across ALL mandatory gates,
  // then fewest gate failures + hard failures, then highest architectural score.
  evaluated.sort((a, b) =>
    Number(b.verifiedPass) - Number(a.verifiedPass) ||
    a.gateFailures.length - b.gateFailures.length ||
    a.regulatoryViolationCount - b.regulatoryViolationCount ||
    a.heightErrorCount - b.heightErrorCount ||
    a.geometryIssueCount - b.geometryIssueCount ||
    a.verticalFailingCrossings - b.verticalFailingCrossings ||
    (b.qualityScore ?? -1) - (a.qualityScore ?? -1),
  );

  const alternatives: RecoveryAlternative[] = evaluated
    .slice(0, MAX_ALTERNATIVES)
    .map((item, idx) => ({ ...item, rank: idx + 1 }));

  if (status !== 'CANCELLED' && status !== 'TIMED_OUT') {
    if (alternatives.some((a) => a.verifiedPass)) {
      status = 'FOUND_VERIFIED_FIXES';
      stopReason = `Found ${alternatives.filter((a) => a.verifiedPass).length} verified architectural correction(s). Engineering and regulatory review still required.`;
    } else if (alternatives.length > 0) {
      status = 'PARTIAL_IMPROVEMENTS';
      stopReason = 'No candidate passed every mandatory architectural, geometry, ventilation, and continuity gate; Apply is disabled.';
    } else if (unchangedCandidatesSkipped > 0) {
      stopReason = `All ${unchangedCandidatesSkipped} candidate(s) reproduced the identical physical floor geometry (UNCHANGED_RESULT). Relax a lock or adjust the brief to explore distinct layouts.`;
    }
  }

  void deps;

  const result: RecoverySearchResult = {
    status,
    issues: initialIssues,
    locked: locks,
    sourceProjectId,
    sourceRevision,
    sourceRequestFingerprint,
    searchedCandidates,
    duplicateTopologiesSkipped,
    elapsedMs: Date.now() - startedAt,
    stopReason,
    alternatives,
    disclaimer: STATUTORY_DISCLAIMER,
  };

  return { status: 200, json: result as unknown as Record<string, unknown> };
}

/**
 * Authoritative server-side revalidation before applying any recovery alternative.
 * Never trusts client-supplied verifiedPass, building geometry, or scores.
 */
export async function applyVerifiedFix(
  body: unknown,
  deps: GenerationRouteDeps,
  signal?: AbortSignal,
): Promise<RouteResponse> {
  if (!isRecord(body) || !isRecord(body.baseConfig) || !isRecord(body.candidateConfig)) {
    return {
      status: 400,
      json: { error: { code: 'INVALID_REQUEST', message: 'Provide { baseConfig, candidateConfig, expectedRequestFingerprint }.' } },
    };
  }
  const req = body as unknown as RecoveryApplyRequest;
  const baseSeed = Number.isSafeInteger(req.baseSeed) && (req.baseSeed ?? 0) >= 1 ? req.baseSeed! : (req.baseConfig.generationSeed ?? 1);
  const candSeed = Number.isSafeInteger(req.candidateSeed) && (req.candidateSeed ?? 0) >= 1 ? req.candidateSeed! : (req.candidateConfig.generationSeed ?? baseSeed);
  const locks: RecoveryLockOptions = { ...DEFAULT_RECOVERY_LOCKS, ...(req.locks ?? {}) };

  const currentFingerprint = computeRequestFingerprint(req.baseConfig, baseSeed);
  if (req.expectedRequestFingerprint !== currentFingerprint) {
    return {
      status: 409,
      json: {
        error: {
          code: 'STALE_RECOVERY_CANDIDATE',
          message: 'Original project requirements changed since recovery search. Run Find Verified Fixes again.',
        },
      },
    };
  }

  if (
    req.sourceProjectId &&
    req.candidateConfig.projectId &&
    req.sourceProjectId !== req.candidateConfig.projectId
  ) {
    return {
      status: 409,
      json: {
        error: {
          code: 'PROJECT_MISMATCH',
          message: 'Candidate belongs to a different project and cannot be applied here.',
        },
      },
    };
  }

  const lockCheck = checkLocksPreserved(req.baseConfig, req.candidateConfig, locks);
  if (!lockCheck.ok) {
    return {
      status: 422,
      json: {
        error: {
          code: 'LOCK_VIOLATION',
          message: lockCheck.violations.join(' '),
        },
        violations: lockCheck.violations,
      },
    };
  }

  const changedParameters = diffConfigs(req.baseConfig, baseSeed, req.candidateConfig, candSeed);
  const hasNonSeedChange = changedParameters.some((c) => c.field !== 'generationSeed');
  if (hasNonSeedChange && req.acknowledgeChangedRequirements !== true) {
    return {
      status: 422,
      json: {
        error: {
          code: 'APPROVAL_REQUIRED',
          message: 'Explicit user acknowledgment is required before applying changed requirements.',
        },
        changedParameters,
      },
    };
  }

  const idempotencyKey = typeof req.idempotencyKey === 'string' && req.idempotencyKey.trim().length > 0
    ? req.idempotencyKey.trim()
    : undefined;
  if (idempotencyKey) {
    const cached = applyIdempotencyCache.get(idempotencyKey);
    if (cached) {
      if (cached.fingerprint !== `${currentFingerprint}|${req.expectedGeometryHash ?? ''}`) {
        return {
          status: 409,
          json: {
            error: {
              code: 'IDEMPOTENCY_CONFLICT',
              message: 'Idempotency key already used for a different recovery request.',
            },
          },
        };
      }
      return {
        status: cached.response.status,
        json: { ...(cached.response.json as Record<string, unknown>), idempotentReplay: true },
      };
    }
  }

  if (signal?.aborted) {
    return {
      status: 499,
      json: { error: { code: 'CANCELLED', message: 'Apply request cancelled.' } },
    };
  }

  // Re-run deterministic generation server-side; never trust client geometry.
  const res = await handleProjectGeneration(
    {
      config: req.candidateConfig,
      seed: candSeed,
    },
    { gemini: null },
  );
  const json = res.json as Record<string, any>;
  const building = (json?.building ?? json?.diagnosticCandidate) as Building | undefined;
  if (!building) {
    return {
      status: 422,
      json: {
        error: {
          code: 'RECOVERY_NOT_VERIFIED',
          message: 'Server could not reconstruct a valid building for this recovery candidate.',
        },
      },
    };
  }

  const geoHash = canonicalGeometryHash(building);
  if (req.expectedGeometryHash && req.expectedGeometryHash !== geoHash) {
    return {
      status: 409,
      json: {
        error: {
          code: 'CANDIDATE_TAMPERED',
          message: 'Revalidated candidate geometry does not match the selected preview hash.',
        },
        expectedGeometryHash: req.expectedGeometryHash,
        actualGeometryHash: geoHash,
      },
    };
  }

  const assessed = assessRecoveryCandidate({
    httpStatus: res.status,
    json,
    building,
    baseConfig: req.baseConfig,
    candConfig: req.candidateConfig,
    locks,
  });

  if (!assessed.verifiedPass) {
    return {
      status: 422,
      json: {
        error: {
          code: 'RECOVERY_NOT_VERIFIED',
          message: `Candidate failed authoritative revalidation: ${assessed.gateFailures.join(' ')}`,
        },
        classification: assessed.classification,
        gateFailures: assessed.gateFailures,
        incompleteChecks: assessed.incompleteChecks,
      },
    };
  }

  void deps;

  const payload: RecoveryApplyResult = {
    applied: true,
    building,
    projectStatus: json?.projectStatus,
    validationReport: json?.validationReport,
    udcprReport: json?.udcprReport,
    areaAssessment: json?.areaAssessment,
    classification: assessed.classification,
    gateFailures: assessed.gateFailures,
    incompleteChecks: assessed.incompleteChecks,
    geometryHash: geoHash,
    requestFingerprint: currentFingerprint,
    changedParameters,
    disclaimer: STATUTORY_DISCLAIMER,
  };
  const response: RouteResponse = { status: 200, json: payload as unknown as Record<string, unknown> };
  if (idempotencyKey) {
    if (applyIdempotencyCache.size >= MAX_IDEMPOTENCY_ENTRIES) {
      const firstKey = applyIdempotencyCache.keys().next().value;
      if (firstKey) applyIdempotencyCache.delete(firstKey);
    }
    applyIdempotencyCache.set(idempotencyKey, {
      fingerprint: `${currentFingerprint}|${req.expectedGeometryHash ?? ''}`,
      response,
    });
  }
  return response;
}
