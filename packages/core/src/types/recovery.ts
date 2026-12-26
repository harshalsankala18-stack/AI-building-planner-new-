import type { Building } from './building';
import type { MultiSheetApartmentConfig } from './multi-sheet-apartment';

export type RecoveryIssueCode =
  | 'OPENING_DEFICIT'
  | 'LANDLOCKED_ROOM'
  | 'STAIR_CLEARANCE'
  | 'PARKING_SHORTFALL'
  | 'PARKING_APPROACH_UNVERIFIED'
  | 'HEIGHT_AUDIT_ERROR'
  | 'OPEN_BOUNDARY_DOOR'
  | 'GEOMETRY_VALIDATION_FAIL'
  | 'AREA_TARGET_UNMET'
  | 'BUDGET_UNMET'
  | 'REFUGE_DEFICIT'
  | 'PLOT_ENVELOPE_EXHAUSTED'
  | 'INFEASIBLE_BRIEF'
  | 'UNKNOWN_BLOCKER';

export type RecoveryIssueSeverity = 'BLOCKING' | 'WARNING' | 'INFO';

export interface RecoveryIssueSummary {
  readonly code: RecoveryIssueCode;
  readonly severity: RecoveryIssueSeverity;
  readonly builderMessage: string;
  readonly technicalDetail: string;
  readonly floorId?: string;
  readonly unitId?: string;
  readonly roomId?: string;
  readonly measured?: number;
  readonly required?: number;
  readonly unit?: string;
  readonly elementIds?: readonly string[];
}

export interface RecoveryLockOptions {
  readonly lockShape: boolean;
  readonly lockPlotSize: boolean;
  readonly lockFlatsPerFloor: boolean;
  readonly lockBhkMix: boolean;
  readonly lockExactAreas: boolean;
  readonly lockUtilityBalconies: boolean;
  readonly lockSeparateDining: boolean;
  readonly lockBalconyGeometry: boolean;
  readonly lockParkingMode: boolean;
  readonly allowSeedRetry: boolean;
  readonly allowOrientationVariants: boolean;
}

export const DEFAULT_RECOVERY_LOCKS: RecoveryLockOptions = {
  lockShape: true,
  lockPlotSize: true,
  lockFlatsPerFloor: true,
  lockBhkMix: true,
  lockExactAreas: true,
  lockUtilityBalconies: true,
  lockSeparateDining: true,
  lockBalconyGeometry: true,
  lockParkingMode: true,
  allowSeedRetry: true,
  allowOrientationVariants: true,
};

export type RecoverySearchStage =
  | 'STAGE_A_SEED_RETRY'
  | 'STAGE_B_ORIENTATION'
  | 'STAGE_C_OTS_EXPANSION'
  | 'STAGE_D_BALCONY_STRAIGHT'
  | 'STAGE_E_COMBINED_DINING'
  | 'STAGE_F_PARKING_MODE'
  | 'STAGE_G_PLOT_EXPANSION';

export type RecoveryClassification =
  | 'VERIFIED_ARCHITECTURAL_CORRECTION'
  | 'PARTIAL_IMPROVEMENT'
  | 'DIAGNOSTIC_CANDIDATE'
  | 'UNCHANGED_RESULT'
  | 'DUPLICATE_CANDIDATE'
  | 'INFEASIBLE_REQUIREMENTS'
  | 'INCOMPLETE_VERIFICATION'
  | 'ENGINEERING_REVIEW_REQUIRED'
  | 'REGULATORY_REVIEW_REQUIRED'
  | 'DELIVERY_BLOCKED';

export interface RecoveryAlternative {
  readonly id: string;
  readonly stage: RecoverySearchStage;
  readonly label: string;
  readonly summary: string;
  readonly changedParameters: ReadonlyArray<{
    readonly field: string;
    readonly from: string;
    readonly to: string;
  }>;
  readonly config: MultiSheetApartmentConfig;
  readonly building: Building;
  readonly projectStatus?: unknown;
  readonly validationReport?: unknown;
  readonly udcprReport?: unknown;
  readonly areaAssessment?: unknown;
  readonly qualityScore: number | null;
  readonly geometryIssueCount: number;
  readonly regulatoryViolationCount: number;
  readonly heightErrorCount: number;
  readonly hardFailuresRemaining: number;
  readonly verifiedPass: boolean;
  readonly classification: RecoveryClassification;
  readonly gateFailures: readonly string[];
  readonly incompleteChecks: readonly string[];
  readonly ventilationStatus: string;
  readonly geometryValidationStatus: string;
  readonly verticalContinuityStatus: string;
  readonly verticalFailingCrossings: number;
  readonly validationIsValid: boolean | null;
  readonly areaStatus: string;
  readonly deliveryStatus: string;
  readonly locksPreserved: boolean;
  readonly changedRequirementsDisclosed: boolean;
  readonly sourceProjectId?: string;
  readonly sourceRevision?: number;
  readonly sourceRequestFingerprint?: string;
  readonly geometryHash: string;
  readonly physicalDigest?: string;
  readonly rank: number;
}

export type RecoverySearchStatus =
  | 'FOUND_VERIFIED_FIXES'
  | 'PARTIAL_IMPROVEMENTS'
  | 'NO_VERIFIED_FIX_FOUND'
  | 'CANCELLED'
  | 'TIMED_OUT';

export interface RecoverySearchRequest {
  readonly config: MultiSheetApartmentConfig;
  readonly seed?: number;
  readonly sourceProjectId?: string;
  readonly sourceRevision?: number;
  readonly sourceRequestFingerprint?: string;
  readonly sourceGeometryHash?: string;
  readonly sourcePhysicalDigest?: string;
  readonly rejectedTopologyHashes?: readonly string[];
  readonly locks?: Partial<RecoveryLockOptions>;
  readonly maxCandidates?: number;
  readonly deadlineMs?: number;
  readonly failedContext?: {
    readonly errorCode?: string;
    readonly errorMessage?: string;
    readonly geometryIssueCount?: number;
    readonly regulatoryViolationCount?: number;
    readonly heightErrorCount?: number;
  };
}

export interface RecoverySearchResult {
  readonly status: RecoverySearchStatus;
  readonly issues: readonly RecoveryIssueSummary[];
  readonly locked: RecoveryLockOptions;
  readonly sourceProjectId?: string;
  readonly sourceRevision?: number;
  readonly sourceRequestFingerprint: string;
  readonly searchedCandidates: number;
  readonly duplicateTopologiesSkipped: number;
  readonly elapsedMs: number;
  readonly stopReason: string;
  readonly alternatives: readonly RecoveryAlternative[];
  readonly disclaimer: string;
}

export interface RecoveryApplyRequest {
  readonly baseConfig: MultiSheetApartmentConfig;
  readonly baseSeed?: number;
  readonly candidateConfig: MultiSheetApartmentConfig;
  readonly candidateSeed?: number;
  readonly sourceProjectId?: string;
  readonly sourceRevision?: number;
  readonly expectedRequestFingerprint: string;
  readonly expectedGeometryHash?: string;
  readonly locks?: Partial<RecoveryLockOptions>;
  readonly idempotencyKey?: string;
  readonly acknowledgeChangedRequirements?: boolean;
}

export interface RecoveryApplyResult {
  readonly applied: true;
  readonly idempotentReplay?: boolean;
  readonly building: Building;
  readonly projectStatus: unknown;
  readonly validationReport: unknown;
  readonly udcprReport: unknown;
  readonly areaAssessment: unknown;
  readonly classification: RecoveryClassification;
  readonly gateFailures: readonly string[];
  readonly incompleteChecks: readonly string[];
  readonly geometryHash: string;
  readonly requestFingerprint: string;
  readonly changedParameters: ReadonlyArray<{
    readonly field: string;
    readonly from: string;
    readonly to: string;
  }>;
  readonly disclaimer: string;
}
