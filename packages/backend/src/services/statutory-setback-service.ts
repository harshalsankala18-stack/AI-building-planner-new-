import type {
  Building,
  Direction,
  Point,
  RegulatoryContextInput,
  RegulatorySource,
  Setbacks,
} from '@ai-floor-planner/core';
import { polygonArea } from '@ai-floor-planner/geometry-engine';
import {
  REGULATORY_SOURCES,
  requiredMargins,
  resolveRegulatoryContext,
} from '@ai-floor-planner/planning-engine';
import { computeSiteSetbackPolygons } from './site-setback-geometry.js';

export type SetbackSide = keyof Setbacks;

export type StatutorySetbackStatus = 'ASSESSED' | 'UNASSESSED';

export type StatutoryRuleRegime =
  | 'REGIONAL_PLAN_UNVERIFIED'
  | 'TABLES_6B_6C_CONGESTED'
  | 'TABLE_6D_AND_6_2_3'
  | 'UNASSESSED';

export interface StatutoryRuleCitation {
  readonly id: RegulatorySource['id'];
  readonly edition: string;
  readonly consolidatedThrough: string | null;
  readonly clause: string;
  readonly url: string;
  readonly pdfPages: readonly number[];
  readonly verification: RegulatorySource['verification'];
  readonly applicability: string;
}

export interface StatutorySetbackSideComparison {
  readonly declaredMm: number | null;
  readonly requiredMm: number | null;
  readonly deficitMm: number | null;
  readonly compliant: boolean | null;
}

export interface StatutorySetbackAssessment {
  readonly schemaVersion: 1;
  readonly status: StatutorySetbackStatus;
  readonly buildingId: string;
  readonly buildingVersion: number;
  readonly units: 'mm';
  readonly ruleSource: StatutoryRuleCitation;
  readonly ruleRegime: StatutoryRuleRegime;
  readonly heightDefinition: string;
  readonly formulaSummary: string;
  readonly reason: string;
  readonly inputs: {
    readonly jurisdiction: {
      readonly authorityType: RegulatoryContextInput['authorityType'] | null;
      readonly congestionZone: RegulatoryContextInput['congestionZone'] | null;
      readonly corporationClass: RegulatoryContextInput['corporationClass'] | null;
      readonly originalHoldingAreaSqm: number | null;
    };
    readonly roadFrontage: {
      readonly roadFacing: Direction | null;
      readonly roadWidthM: number | null;
    };
    readonly height: {
      readonly buildingHeightM: number | null;
      readonly numFloors: number | null;
      readonly stiltParkingEnabled: boolean | null;
      readonly parkingFloorHeightM: number | null;
      readonly effectiveMarginHeightMm: number | null;
    };
    readonly plotAreaSqm: number | null;
    readonly provenance: Readonly<Record<string, string>>;
    readonly missingInputs: readonly string[];
  };
  readonly declaredSetbacksMm: {
    readonly front: number | null;
    readonly rear: number | null;
    readonly left: number | null;
    readonly right: number | null;
  };
  readonly statutorySetbacksMm: {
    readonly front: number | null;
    readonly rear: number | null;
    readonly left: number | null;
    readonly right: number | null;
  };
  readonly comparison: Readonly<Record<SetbackSide, StatutorySetbackSideComparison>>;
  readonly allDeclaredMeetStatutory: boolean | null;
  readonly outlines: {
    readonly parcelPolygon: readonly Point[];
    readonly declaredSetbackPolygons: readonly (readonly Point[])[];
    readonly statutorySetbackPolygons: readonly (readonly Point[])[];
    readonly buildableAreaConsumed: boolean;
  };
}

export interface CadStatutorySetbackSummary {
  readonly status: StatutorySetbackStatus;
  readonly ruleEdition: string;
  readonly consolidatedThrough: string | null;
  readonly ruleClause: string;
  readonly ruleRegime: StatutoryRuleRegime;
  readonly declaredSetbacksMm: StatutorySetbackAssessment['declaredSetbacksMm'];
  readonly statutorySetbacksMm: StatutorySetbackAssessment['statutorySetbacksMm'];
  readonly missingInputs: readonly string[];
  readonly allDeclaredMeetStatutory: boolean | null;
  readonly statutoryOutlineCount: number;
}

const SETBACK_SIDES: readonly SetbackSide[] = ['front', 'rear', 'left', 'right'];

function clonePoints(points: readonly Point[] | undefined): Point[] {
  if (!points) return [];
  return points
    .filter((pt) => Number.isFinite(pt?.x) && Number.isFinite(pt?.y))
    .map((pt) => ({ x: pt.x, y: pt.y }));
}

function readDeclaredSetbacks(setbacks: Setbacks | undefined): {
  readonly front: number | null;
  readonly rear: number | null;
  readonly left: number | null;
  readonly right: number | null;
} {
  const numOrNull = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
  return {
    front: numOrNull(setbacks?.front),
    rear: numOrNull(setbacks?.rear),
    left: numOrNull(setbacks?.left),
    right: numOrNull(setbacks?.right),
  };
}

function pushUnique(list: string[], key: string): void {
  if (!list.includes(key)) list.push(key);
}

function collectSetbackMissingInputs(
  building: Building,
  context: RegulatoryContextInput,
  hasValidParcel: boolean,
): string[] {
  const missing: string[] = [];

  if (!hasValidParcel) pushUnique(missing, 'plotBoundary');
  if (!building.site?.roadFacing) pushUnique(missing, 'roadFacing');
  if (!context.authorityType) pushUnique(missing, 'authorityType');
  if (context.authorityType === 'REGIONAL_PLAN') {
    pushUnique(missing, 'regionalPlanApplicability');
    return missing;
  }
  if (!context.congestionZone) pushUnique(missing, 'congestionZone');
  if (!(typeof context.roadWidthM === 'number' && Number.isFinite(context.roadWidthM) && context.roadWidthM > 0)) {
    pushUnique(missing, 'roadWidthM');
  }
  if (!(typeof context.buildingHeightM === 'number' && Number.isFinite(context.buildingHeightM) && context.buildingHeightM > 0)) {
    pushUnique(missing, 'buildingHeightM');
  }
  if (!(typeof context.plotAreaSqm === 'number' && Number.isFinite(context.plotAreaSqm) && context.plotAreaSqm > 0)) {
    pushUnique(missing, 'plotAreaSqm');
  }

  if (context.congestionZone === 'CONGESTED') {
    if (context.originalHoldingAreaSqm === undefined) {
      pushUnique(missing, 'originalHoldingAreaSqm');
    } else if (
      context.originalHoldingAreaSqm <= 4000 &&
      typeof context.buildingHeightM === 'number' &&
      context.buildingHeightM < 24 &&
      typeof context.roadWidthM === 'number' &&
      context.roadWidthM < 4.5
    ) {
      pushUnique(missing, 'streetCentrelineGeometry');
    }
  }

  const inTable6DRegime =
    context.congestionZone === 'NON_CONGESTED' ||
    (context.congestionZone === 'CONGESTED' &&
      context.originalHoldingAreaSqm !== undefined &&
      (context.originalHoldingAreaSqm > 4000 ||
        (typeof context.buildingHeightM === 'number' && context.buildingHeightM >= 24)));

  if (inTable6DRegime) {
    if (
      typeof context.roadWidthM === 'number' &&
      context.roadWidthM >= 30 &&
      context.authorityType === 'MUNICIPAL_CORPORATION' &&
      !context.corporationClass
    ) {
      pushUnique(missing, 'corporationClass');
    }

    if (context.stiltParkingEnabled === true) {
      const h = context.buildingHeightM;
      const p = context.parkingFloorHeightM;
      if (
        p === undefined ||
        !Number.isFinite(p) ||
        p < 0 ||
        p > 6 ||
        (typeof h === 'number' && Number.isFinite(h) && p >= h)
      ) {
        pushUnique(missing, 'parkingFloorHeightM');
      }
    } else if (
      context.stiltParkingEnabled === undefined &&
      context.parkingFloorHeightM !== undefined
    ) {
      // Floors declare STILT_PARKING but regulatoryContext omits explicit stiltParkingEnabled confirmation.
      pushUnique(missing, 'stiltParkingEnabled');
    }

    if (
      typeof context.roadWidthM === 'number' &&
      context.roadWidthM < 18 &&
      !(typeof context.numFloors === 'number' && Number.isFinite(context.numFloors) && context.numFloors > 0)
    ) {
      pushUnique(missing, 'numFloors');
    }
  }

  return missing;
}

function resolveRuleRegime(context: RegulatoryContextInput): StatutoryRuleRegime {
  if (context.authorityType === 'REGIONAL_PLAN') return 'REGIONAL_PLAN_UNVERIFIED';
  if (
    !context.authorityType ||
    !context.congestionZone ||
    !context.roadWidthM ||
    !context.buildingHeightM ||
    !context.plotAreaSqm
  ) {
    return 'UNASSESSED';
  }
  if (context.congestionZone === 'CONGESTED') {
    if (context.originalHoldingAreaSqm === undefined) return 'UNASSESSED';
    if (context.originalHoldingAreaSqm <= 4000 && context.buildingHeightM < 24) {
      return 'TABLES_6B_6C_CONGESTED';
    }
  }
  return 'TABLE_6D_AND_6_2_3';
}

function buildFormulaSummary(
  regime: StatutoryRuleRegime,
  context: RegulatoryContextInput,
  effectiveMarginHeightMm: number | null,
  frontMm: number | null,
  sideMm: number | null,
): string {
  if (regime === 'REGIONAL_PLAN_UNVERIFIED') {
    return 'Regional Plan authority selected; highway/building-line and planning-authority setbacks require source verification.';
  }
  if (regime === 'UNASSESSED') {
    return 'Insufficient regulatory/project inputs to select an authoritative UDCPR 2020 setback table.';
  }
  if (regime === 'TABLES_6B_6C_CONGESTED') {
    const w = context.roadWidthM!;
    const h = context.buildingHeightM!;
    const a = context.plotAreaSqm!;
    return (
      `UDCPR 2020 Cl. 6.1.1 Tables 6-B/6-C (Congested zone, original holding <= 4000 sqm and H=${h} m < 24 m): ` +
      `roadWidth=${w} m -> front=${frontMm ?? 'UNASSESSED'} mm; ` +
      `plotArea=${a.toFixed(2)} sqm, height=${h} m -> side/rear=${sideMm ?? 'UNASSESSED'} mm.`
    );
  }
  const w = context.roadWidthM!;
  const thresholdDesc =
    w >= 30
      ? 'effective height <= 15,000 mm (road >= 30 m)'
      : w >= 18
        ? 'effective height <= 10,000 mm (18 m <= road < 30 m)'
        : `floors <= ${context.stiltParkingEnabled ? 4 : 3} (road < 18 m)`;
  const tableSide = w >= 30 ? 3000 : w >= 18 ? 2000 : 1500;
  return (
    `UDCPR 2020 Cl. 6.2.1 Table 6-D & Cl. 6.2.3 (rear/side use H/5 capped at 12,000 mm above threshold, never H/4): ` +
    `roadWidth=${w} m -> front=${frontMm ?? 'UNASSESSED'} mm; table side/rear=${tableSide} mm within (${thresholdDesc}); ` +
    `effectiveMarginHeight=${effectiveMarginHeightMm ?? 'UNASSESSED'} mm -> resolved rear/side=${sideMm ?? 'UNASSESSED'} mm.`
  );
}

/**
 * Assesses statutory setback requirements from canonical Building geometry and regulatory context
 * without mutating the source parcel, declared setbacks, or building revision.
 */
export function assessStatutorySetbacks(
  building: Building,
  input?: RegulatoryContextInput,
): StatutorySetbackAssessment {
  const marginSource = REGULATORY_SOURCES.find((s) => s.id === 'margins');
  if (!marginSource) {
    throw new Error('Missing authoritative UDCPR margins citation in REGULATORY_SOURCES');
  }
  const ruleSource: StatutoryRuleCitation = {
    id: marginSource.id,
    edition: marginSource.edition,
    consolidatedThrough: marginSource.consolidatedThrough,
    clause: marginSource.clause,
    url: marginSource.url,
    pdfPages: [...marginSource.pdfPages],
    verification: marginSource.verification,
    applicability: marginSource.applicability,
  };

  const parcelPolygon = clonePoints(building.site?.plotBoundary?.points);
  const hasValidParcel =
    parcelPolygon.length >= 3 && polygonArea({ points: parcelPolygon }) > 0;
  const roadFacing = building.site?.roadFacing ?? null;
  const declaredSetbacksMm = readDeclaredSetbacks(building.site?.setbacks);

  const declaredComplete =
    declaredSetbacksMm.front !== null &&
    declaredSetbacksMm.rear !== null &&
    declaredSetbacksMm.left !== null &&
    declaredSetbacksMm.right !== null;

  const declaredSetbackPolygons =
    hasValidParcel && roadFacing && declaredComplete
      ? computeSiteSetbackPolygons(
          { points: parcelPolygon },
          {
            front: declaredSetbacksMm.front!,
            rear: declaredSetbacksMm.rear!,
            left: declaredSetbacksMm.left!,
            right: declaredSetbacksMm.right!,
          },
          roadFacing,
        )
      : [];

  const resolved = resolveRegulatoryContext(building, input);
  const context = resolved.context;
  const missingInputs = collectSetbackMissingInputs(building, context, hasValidParcel);
  const ruleRegime = resolveRuleRegime(context);
  const computed = requiredMargins(context);

  const stiltParkingEnabled =
    context.stiltParkingEnabled !== undefined ? context.stiltParkingEnabled : null;
  const parkingFloorHeightM =
    context.parkingFloorHeightM !== undefined ? context.parkingFloorHeightM : null;

  const effectiveParkingM = stiltParkingEnabled === true ? parkingFloorHeightM : 0;
  const effectiveMarginHeightMm =
    typeof context.buildingHeightM === 'number' &&
    Number.isFinite(context.buildingHeightM) &&
    context.buildingHeightM > 0 &&
    typeof effectiveParkingM === 'number' &&
    Number.isFinite(effectiveParkingM) &&
    effectiveParkingM >= 0 &&
    effectiveParkingM <= 6 &&
    effectiveParkingM < context.buildingHeightM
      ? context.buildingHeightM * 1000 - effectiveParkingM * 1000
      : null;

  const maskSideUnverified =
    missingInputs.includes('numFloors') ||
    missingInputs.includes('parkingFloorHeightM') ||
    missingInputs.includes('stiltParkingEnabled');
  const maskCoreUnverified =
    missingInputs.includes('authorityType') ||
    missingInputs.includes('congestionZone') ||
    missingInputs.includes('roadWidthM') ||
    missingInputs.includes('buildingHeightM') ||
    missingInputs.includes('plotAreaSqm') ||
    missingInputs.includes('regionalPlanApplicability') ||
    missingInputs.includes('originalHoldingAreaSqm');

  const frontMm = maskCoreUnverified ? null : computed.front;
  const sideMm = maskCoreUnverified || maskSideUnverified ? null : computed.side;

  const isAssessed =
    missingInputs.length === 0 && frontMm !== null && sideMm !== null;

  const statutorySetbacksMm = {
    front: frontMm,
    rear: sideMm,
    left: sideMm,
    right: sideMm,
  };

  const statutorySetbackPolygons =
    isAssessed && hasValidParcel && roadFacing
      ? computeSiteSetbackPolygons(
          { points: parcelPolygon },
          {
            front: frontMm!,
            rear: sideMm!,
            left: sideMm!,
            right: sideMm!,
          },
          roadFacing,
        )
      : [];

  const comparisonRecord = {} as Record<SetbackSide, StatutorySetbackSideComparison>;
  for (const side of SETBACK_SIDES) {
    const declared = declaredSetbacksMm[side];
    const required = statutorySetbacksMm[side];
    if (declared === null || required === null) {
      comparisonRecord[side] = {
        declaredMm: declared,
        requiredMm: required,
        deficitMm: null,
        compliant: null,
      };
    } else {
      comparisonRecord[side] = {
        declaredMm: declared,
        requiredMm: required,
        deficitMm: Math.max(0, required - declared),
        compliant: declared >= required,
      };
    }
  }

  const allDeclaredMeetStatutory = isAssessed
    ? SETBACK_SIDES.every((side) => comparisonRecord[side].compliant === true)
    : null;

  const reason = isAssessed
    ? computed.reason
    : missingInputs.length > 0
      ? `Unassessed statutory setback: missing/unverified ${missingInputs.join(', ')}. (${computed.reason})`
      : computed.reason;

  return {
    schemaVersion: 1,
    status: isAssessed ? 'ASSESSED' : 'UNASSESSED',
    buildingId: building.id,
    buildingVersion: building.version,
    units: 'mm',
    ruleSource,
    ruleRegime,
    heightDefinition:
      'Total building height (m) less verified STILT_PARKING floor height exclusion up to 6.0 m per UDCPR 2020 Cl. 6.2.3.',
    formulaSummary: buildFormulaSummary(
      ruleRegime,
      context,
      effectiveMarginHeightMm,
      frontMm,
      sideMm,
    ),
    reason,
    inputs: {
      jurisdiction: {
        authorityType: context.authorityType ?? null,
        congestionZone: context.congestionZone ?? null,
        corporationClass: context.corporationClass ?? null,
        originalHoldingAreaSqm: context.originalHoldingAreaSqm ?? null,
      },
      roadFrontage: {
        roadFacing,
        roadWidthM: context.roadWidthM ?? null,
      },
      height: {
        buildingHeightM: context.buildingHeightM ?? null,
        numFloors: context.numFloors ?? null,
        stiltParkingEnabled,
        parkingFloorHeightM,
        effectiveMarginHeightMm,
      },
      plotAreaSqm: context.plotAreaSqm ?? null,
      provenance: { ...resolved.provenance },
      missingInputs,
    },
    declaredSetbacksMm,
    statutorySetbacksMm,
    comparison: comparisonRecord,
    allDeclaredMeetStatutory,
    outlines: {
      parcelPolygon,
      declaredSetbackPolygons,
      statutorySetbackPolygons,
      buildableAreaConsumed: isAssessed && statutorySetbackPolygons.length === 0,
    },
  };
}

export function summarizeStatutorySetbacksForCad(
  assessment: StatutorySetbackAssessment,
): CadStatutorySetbackSummary {
  return {
    status: assessment.status,
    ruleEdition: assessment.ruleSource.edition,
    consolidatedThrough: assessment.ruleSource.consolidatedThrough,
    ruleClause: assessment.ruleSource.clause,
    ruleRegime: assessment.ruleRegime,
    declaredSetbacksMm: assessment.declaredSetbacksMm,
    statutorySetbacksMm: assessment.statutorySetbacksMm,
    missingInputs: assessment.inputs.missingInputs,
    allDeclaredMeetStatutory: assessment.allDeclaredMeetStatutory,
    statutoryOutlineCount: assessment.outlines.statutorySetbackPolygons.length,
  };
}
