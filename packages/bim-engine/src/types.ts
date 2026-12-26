import type { Building } from '@ai-floor-planner/core';
import type { BuildingToFrameOptions, StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';

export type BimCurrencyCode = 'INR' | 'USD';

export type IndianCodeRegime = 'NBC_2016' | 'NBCS_2026';

export interface IndianCodeRegimeMeta {
  readonly regime: IndianCodeRegime;
  readonly label: string;
  readonly residentialHighRiseThresholdM: 15 | 24;
  readonly standardRef: string;
}

export const CODE_REGIME_SPECS: Readonly<Record<IndianCodeRegime, IndianCodeRegimeMeta>> = {
  NBC_2016: {
    regime: 'NBC_2016',
    label: 'State Byelaw / NBC 2016',
    residentialHighRiseThresholdM: 15,
    standardRef: 'NBC 2016 (SP 7:2016 Part IV — 15m residential high-rise threshold)',
  },
  NBCS_2026: {
    regime: 'NBCS_2026',
    label: 'NBCS 2026 (SP 7:2026)',
    residentialHighRiseThresholdM: 24,
    standardRef: 'NBCS 2026 (SP 7:2026 Part F, notified 30 Apr 2026 — 24m residential threshold)',
  },
};

export type MepDiscipline = 'ARCH' | 'STRUCT' | 'PLUMBING' | 'ELECTRICAL' | 'HVAC' | 'FIRE';

export type BimPoint3D = readonly [number, number, number];

export type MepRouteKind =
  | 'CWS_RISER'
  | 'CWS_BRANCH'
  | 'SWR_SOIL_STACK'
  | 'SWR_BRANCH'
  | 'STORM_DRAIN'
  | 'ELEC_RISING_MAIN'
  | 'ELEC_FEEDER_CONDUIT'
  | 'ELEC_LIGHTING_CONDUIT'
  | 'ELEC_ELV_CONDUIT'
  | 'HVAC_REFRIGERANT'
  | 'HVAC_CONDENSATE'
  | 'HVAC_SUPPLY_DUCT'
  | 'HVAC_EXHAUST_DUCT'
  | 'FIRE_WET_RISER'
  | 'FIRE_SPRINKLER_MAIN'
  | 'FIRE_SPRINKLER_BRANCH'
  | 'FIRE_VOID_SPRINKLER'
  | 'CORE_SLEEVE';

export type MepPlenumTier = 1 | 2 | 3 | 4 | 5 | 6;

export interface MepSegment3D {
  readonly id: string;
  readonly tag: string;
  readonly humanLabel: string;
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly kind: MepRouteKind;
  readonly ifcClass: 'IfcPipeSegment' | 'IfcCableCarrierSegment' | 'IfcDuctSegment' | 'IfcBuildingElementProxy';
  readonly systemName: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly startMm: BimPoint3D;
  readonly endMm: BimPoint3D;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly diameterMm: number;
  readonly plenumTier?: MepPlenumTier;
  readonly slopeRatio?: number;
  readonly isGravityDrainage?: boolean;
  readonly manningVelocityMs?: number;
  readonly bendAngleDeg?: 0 | 45 | 90;
  readonly bendRadiusMm?: number;
  readonly fittingType?: '45_DEG_SWEPT_ELBOW' | '45_DEG_WYE' | 'LONG_RADIUS_BEND' | 'STANDARD_90_ELBOW' | 'PULL_BOX_OFFSET';
  readonly cleanoutAccess?: boolean;
  readonly pullingAccessRequired?: boolean;
  readonly quarterBendCount?: number;
  readonly routeRole?: 'SHAFT_RISER' | 'CORRIDOR_TRUNK' | 'WALL_HEADER' | 'BRANCH_DROP';
  readonly bandClassification?: 'HV_BAND_II' | 'ELV_BAND_I';
  readonly shaftId?: 'PHE_WET_SHAFT' | 'ELEC_DRY_SHAFT' | 'FIRE_SHAFT' | 'HVAC_SHAFT';
  readonly shaftFireRatingMin?: 120;
  readonly insulated?: boolean;
  readonly unitId?: string;
  readonly roomId?: string;
  readonly flowLabel?: string;
  readonly rerouted?: boolean;
  readonly rerouteReason?: string;
  readonly clearanceToSlabMm?: number;
}

export type MepEquipmentKind =
  | 'UGWT_TANK'
  | 'OHT_TANK'
  | 'BOOSTER_PUMP'
  | 'RAIN_HARVEST_PIT'
  | 'LT_MAIN_PANEL'
  | 'TRANSFORMER'
  | 'DG_SET'
  | 'FLAT_DB'
  | 'LIFT_POWER_FEEDER'
  | 'EV_CHARGING_BAY'
  | 'HVAC_ODU'
  | 'HVAC_IDU'
  | 'STAIR_PRESSURIZATION_FAN'
  | 'FIRE_PUMP_ROOM'
  | 'HYDRANT_VALVE_CABINET';

export interface MepEquipmentNode3D {
  readonly id: string;
  readonly tag: string;
  readonly humanLabel: string;
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly kind: MepEquipmentKind;
  readonly ifcClass: 'IfcTank' | 'IfcPump' | 'IfcElectricDistributionBoard' | 'IfcUnitaryEquipment' | 'IfcFan' | 'IfcFireSuppressionTerminal';
  readonly name: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly capacityLabel: string;
  readonly loadLabel: string;
  readonly roomId?: string;
  readonly unitId?: string;
}

export type Lod350ClearanceKind = 'VALVE_HANDLE' | 'FIRE_DAMPER_ACCESS' | 'VAV_AHU_FILTER_PULL';

export interface Lod350ClearanceBox {
  readonly id: string;
  readonly globalId: string;
  readonly hostId: string;
  readonly hostName: string;
  readonly kind: Lod350ClearanceKind;
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly requiredClearanceMm: number;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
}

export interface IfcDistributionSystemMeta {
  readonly id: string;
  readonly globalId: string;
  readonly name: string;
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly predefinedType: 'DRAINAGE' | 'DOMESTICCOLDWATER' | 'ELECTRICAL' | 'VENTILATION' | 'AIRCONDITIONING' | 'FIREPROTECTION';
  readonly memberIds: readonly string[];
}

export interface IfcDistributionPortMeta {
  readonly id: string;
  readonly globalId: string;
  readonly ownerElementId: string;
  readonly flowDirection: 'SOURCE' | 'SINK';
  readonly systemType: string;
  readonly positionMm: BimPoint3D;
}

export interface IfcRelConnectsPortsMeta {
  readonly id: string;
  readonly globalId: string;
  readonly sourcePortId: string;
  readonly sinkPortId: string;
  readonly systemId: string;
}

export interface PlumbingUnitScheduleRow {
  readonly unitId: string;
  readonly storyName: string;
  readonly fixturesCount: number;
  readonly totalDfu: number;
  readonly totalWsfu: number;
  readonly peakDemandLpm: number;
  readonly cwsRiserDiaMm: number;
  readonly swrSoilStackDiaMm: number;
  readonly branchSlope: string;
  readonly manningVelocityMs?: number;
}

export interface PlumbingSchedule {
  readonly occupancyCount: number;
  readonly lpcd: number;
  readonly dailyDemandLiters: number;
  readonly ugwtCapacityLiters: number;
  readonly ohtCapacityLiters: number;
  readonly boosterPumpHp: number;
  readonly totalDfu: number;
  readonly totalWsfu: number;
  readonly totalPeakFlowLpm: number;
  readonly riserCount: number;
  readonly flatSlopeGravityRuns: number;
  readonly minManningVelocityMs: number;
  readonly maxManningVelocityMs: number;
  readonly rows: readonly PlumbingUnitScheduleRow[];
}

export interface ElectricalUnitScheduleRow {
  readonly unitId: string;
  readonly storyName: string;
  readonly areaSqFt: number;
  readonly connectedLoadKw: number;
  readonly demandFactor: number;
  readonly maximumDemandKw: number;
  readonly mcbRatingA: number;
  readonly phaseType: 'SINGLE_PHASE' | 'THREE_PHASE';
}

export interface ElectricalSchedule {
  readonly totalConnectedLoadKw: number;
  readonly commonAreaLoadKw: number;
  readonly liftAndPumpLoadKw: number;
  readonly diversifiedMaxDemandKw: number;
  readonly apparentPowerKva: number;
  readonly recommendedTransformerKva: number;
  readonly recommendedDgSetKva: number;
  readonly risingMainBusbarRatingA: number;
  readonly hvElvSeparationMm: number;
  readonly minTrayBendRadiusMm: number;
  readonly minConduitBendRadiusMm?: number;
  readonly cpwdBendRuleRef?: string;
  readonly rows: readonly ElectricalUnitScheduleRow[];
}

export interface HvacRoomScheduleRow {
  readonly roomId: string;
  readonly roomName: string;
  readonly storyName: string;
  readonly areaM2: number;
  readonly coolingLoadTr: number;
  readonly coolingLoadBtuHr: number;
  readonly equipmentType: string;
  readonly outdoorCfm: number;
}

export interface HvacSchedule {
  readonly totalCoolingLoadTr: number;
  readonly totalCoolingLoadBtuHr: number;
  readonly totalSupplyAirCfm: number;
  readonly totalExhaustCfm: number;
  readonly freshAirAch: number;
  readonly iduCount: number;
  readonly oduCount: number;
  readonly rows: readonly HvacRoomScheduleRow[];
}

export interface FireSafetySchedule {
  readonly buildingHeightM: number;
  readonly codeRegime: IndianCodeRegime;
  readonly highRiseThresholdM: 15 | 24;
  readonly isHighRise: boolean;
  readonly codeReference: string;
  readonly voidSprinklersEnabled: boolean;
  readonly hazardClass: 'LIGHT_HAZARD_RESIDENTIAL' | 'ORDINARY_HAZARD_STILT_PARKING';
  readonly wetRiserCount: number;
  readonly wetRiserDiaMm: number;
  readonly hydrantValveCount: number;
  readonly hoseReelCount: number;
  readonly sprinklerHeadCount: number;
  readonly fireReserveOhtLiters: number;
  readonly fireReserveUgwtLiters: number;
  readonly firePumpFlowLpm: number;
  readonly firePumpHeadM: number;
  readonly pressurizationFansCount: number;
}

export interface MepEngineeringSchedules {
  readonly plumbing: PlumbingSchedule;
  readonly electrical: ElectricalSchedule;
  readonly hvac: HvacSchedule;
  readonly fire: FireSafetySchedule;
}

export interface MepSystem3DModel {
  readonly segments: readonly MepSegment3D[];
  readonly equipment: readonly MepEquipmentNode3D[];
  readonly clearanceBoxes: readonly Lod350ClearanceBox[];
  readonly distributionSystems: readonly IfcDistributionSystemMeta[];
  readonly distributionPorts: readonly IfcDistributionPortMeta[];
  readonly portConnections: readonly IfcRelConnectsPortsMeta[];
  readonly schedules: MepEngineeringSchedules;
  readonly coreShaftCenterMm: readonly [number, number];
  readonly electricalShaftCenterMm: readonly [number, number];
  readonly fireShaftCenterMm: readonly [number, number];
}

export interface BimElementMeta {
  readonly id: string;
  readonly globalId: string;
  readonly ifcClass: string;
  readonly predefinedType?: string;
  readonly discipline: MepDiscipline;
  readonly name: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly polygonMm?: readonly (readonly [number, number])[];
  /** Canonical clipped slab components in mm. Each polygon has an outer ring followed by any voids. */
  readonly footprintMm?: StructuralEvaluationResult['structural3dModel']['concreteElements'][number]['footprintMm'];
  readonly segmentAxis?: {
    readonly startMm: BimPoint3D;
    readonly endMm: BimPoint3D;
    readonly widthMm: number;
    readonly heightMm: number;
    readonly diameterMm?: number;
  };
  readonly volumeM3: number;
  readonly areaM2: number;
  readonly lengthM: number;
  readonly material: string;
  readonly psets: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
}

export type BimClashSeverity = 'HARD' | 'CLEARANCE';
export type BimClashPhase = 'CORE_AND_SHELL' | 'INTERIOR_FIT_OUT' | 'MAINTENANCE';

export type BimClashPairKind =
  | 'MEP_VS_BEAM'
  | 'MEP_VS_COLUMN'
  | 'MEP_VS_SLAB'
  | 'MEP_VS_SHEAR_WALL'
  | 'PIPE_VS_PIPE'
  | 'ELEC_VS_PLUMBING'
  | 'HV_VS_ELV'
  | 'HVAC_VS_FIRE'
  | 'MAINTENANCE_CLEARANCE';

export interface BimClashItem {
  readonly id: string;
  readonly code: string;
  readonly severity: BimClashSeverity;
  readonly phase: BimClashPhase;
  readonly pairKind: BimClashPairKind;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly runKey: string;
  readonly levelGridKey: string;
  readonly zoneKey: string;
  readonly elementAId: string;
  readonly elementAName: string;
  readonly elementADiscipline: MepDiscipline;
  readonly elementBId: string;
  readonly elementBName: string;
  readonly elementBDiscipline: MepDiscipline;
  readonly overlapMm: readonly [number, number, number];
  readonly centerMm: BimPoint3D;
  readonly clearanceMm: number;
  readonly requiredClearanceMm: number;
  readonly description: string;
  readonly suggestedFix: string;
  readonly resolved?: boolean;
}

export interface BimClashGroupSummary {
  readonly key: string;
  readonly total: number;
  readonly hard: number;
  readonly clearance: number;
  readonly clashIds: readonly string[];
  readonly segmentIds?: readonly string[];
  readonly sampleDescription?: string;
  readonly maxPenetrationMm?: number;
}

export interface BimClashGroups {
  readonly byRun: readonly BimClashGroupSummary[];
  readonly byLevelGrid: readonly BimClashGroupSummary[];
  readonly byZone: readonly BimClashGroupSummary[];
  readonly byPhysicalConflict?: readonly BimClashGroupSummary[];
}

export interface BimAutoRerouteResult {
  readonly clashesBeforeCount: number;
  readonly hardClashesBefore: number;
  readonly clearanceClashesBefore: number;
  readonly clashesAfterCount: number;
  readonly hardClashesAfter: number;
  readonly clearanceClashesAfter: number;
  readonly segmentsModifiedCount: number;
  readonly sleevesAddedCount: number;
  readonly minClearHeadroomMm: number;
  readonly reroutedLog: readonly string[];
}

export type IdsPillarId =
  | 'spatial_hierarchy'
  | 'ifc_pset_completeness'
  | 'mep_system_coverage'
  | 'clash_free_geometry'
  | 'boq_reconciliation';

export interface IdsCheckItem {
  readonly id: IdsPillarId;
  readonly title: string;
  readonly maxPoints: number;
  readonly earnedPoints: number;
  readonly status: 'PASS' | 'WARN' | 'FAIL';
  readonly metricLabel: string;
  readonly details: string;
}

export interface BimScorecard {
  readonly bimScore: number;
  readonly metadataScore?: number;
  readonly coordinationStatus?: 'PASS' | 'FAIL';
  readonly coordinationReady?: boolean;
  readonly systemsModeledCount?: number;
  readonly systemsCoordinatedCount?: number;
  readonly blockingReasons?: readonly string[];
  readonly revisionId?: string;
  readonly codeRegime?: IndianCodeRegime;
  readonly grade: 'EXCELLENT' | 'GOOD' | 'NEEDS_COORDINATION' | 'CRITICAL';
  readonly badgeColor: 'emerald' | 'amber' | 'rose';
  readonly checks: readonly IdsCheckItem[];
  readonly summary: string;
}

export interface Boq5dLineItem {
  readonly itemCode: string;
  readonly discipline: 'Architecture' | 'Structure' | 'Plumbing' | 'Electrical' | 'HVAC' | 'Fire';
  readonly ifcClass: string;
  readonly description: string;
  readonly storyScope: string;
  readonly quantity: number;
  readonly unit: string;
  readonly unitRate: number;
  readonly totalCost: number;
  readonly materialRate?: number;
  readonly labourRate?: number;
  readonly materialCost?: number;
  readonly labourCost?: number;
  readonly rateBasis?: string;
  readonly currency: BimCurrencyCode;
}

export interface Boq5dDisciplineSubtotal {
  readonly discipline: Boq5dLineItem['discipline'];
  readonly itemCount: number;
  readonly totalCost: number;
  readonly materialCost?: number;
  readonly labourCost?: number;
  readonly sharePct: number;
}

export interface Boq5dRateInput {
  readonly locality?: string;
  readonly effectiveDate?: string;
  readonly source?: string;
  readonly strictRates?: boolean;
  readonly itemRatesInr?: Readonly<
    Record<string, { readonly materialRateInr?: number | null; readonly labourRateInr?: number | null }>
  >;
}

export interface Boq5dSummary {
  readonly revisionId?: string;
  readonly architectureGeometryHash?: string;
  readonly currency: BimCurrencyCode;
  readonly totalProjectCost: number;
  readonly totalMaterialCost?: number;
  readonly totalLabourCost?: number;
  readonly materialSharePct?: number;
  readonly labourSharePct?: number;
  readonly structuralConcreteGrade?: string;
  readonly rateLocality?: string;
  readonly rateEffectiveDate?: string;
  readonly rateSource?: string;
  readonly assumptions?: string;
  readonly rateCompletenessStatus?: 'REFERENCE_SCHEDULE' | 'CUSTOM_COMPLETE' | 'INCOMPLETE_MISSING_RATES';
  readonly missingRateFields?: readonly string[];
  readonly preliminaryOnlyReason?: string;
  readonly builtUpAreaSqM: number;
  readonly costPerSqM: number;
  readonly exactTotalCostDecimal34?: string;
  readonly ifcLiteCostEvaluated?: string;
  readonly subtotals: readonly Boq5dDisciplineSubtotal[];
  readonly items: readonly Boq5dLineItem[];
  readonly csvContent: string;
}

export interface IfcVerificationReport {
  readonly compilerEngine: 'ifcopenshell' | 'typescript-ifc4-fallback';
  readonly schema: string;
  readonly mvd?: string;
  readonly geometryKernel?: string;
  readonly originCenteredMaxM?: number;
  readonly ifcLiteVerified: boolean;
  readonly completeness: 'complete' | 'partial' | 'failed';
  readonly entityCount: number;
  readonly storeyCount: number;
  readonly elementCount: number;
  readonly spaceBoundariesCount?: number;
  readonly georeference?: {
    readonly hasGeoreference: boolean;
    readonly crsName?: string;
    readonly eastings?: number;
    readonly northings?: number;
    readonly orthogonalHeight?: number;
  };
  readonly exactCostDecimal34?: string;
  readonly exactCostCurrency?: string;
  readonly classCounts: Readonly<Record<string, number>>;
  readonly diagnostics: readonly string[];
}

export interface ImportedIfcElement {
  readonly id: string;
  readonly expressId: number;
  readonly ifcClass: string;
  readonly name: string;
  readonly storeyName: string;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly psets: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
}

export interface ImportedIfcModel {
  readonly fileName: string;
  readonly buildingName: string;
  readonly schema: string;
  readonly engine: 'ifcopenshell' | 'ifc-lite-headless';
  readonly entityCount: number;
  readonly storeys: readonly string[];
  readonly classCounts: Readonly<Record<string, number>>;
  readonly elements: readonly ImportedIfcElement[];
  readonly boundsMm: {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly maxZ: number;
  };
}

export interface BwicSleeveItem {
  readonly sleeveId: string;
  readonly globalId: string;
  readonly openingGlobalId?: string;
  readonly relVoidsGlobalId?: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly hostMemberId: string;
  readonly hostMemberType: 'BEAM' | 'SHEAR_WALL';
  readonly sourceSegmentId: string;
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly systemName: string;
  readonly installationMethod: 'CAST_IN_ONLY';
  readonly diameterMm: number;
  readonly hostBeamDepthMm: number;
  readonly maxAllowedDepthRatio: number;
  readonly actualDepthRatio: number;
  readonly openingMm: string;
  readonly centerMm: BimPoint3D;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly neutralAxisOffsetMm: number;
  readonly inCompressionFace: boolean;
  readonly clearGapToAdjacentMm: number;
  readonly distanceFromSupportMm: number;
  readonly minRequiredMm: number;
  readonly status: 'APPROVED' | 'REROUTE_REQUIRED';
  readonly note: string;
}

export interface BwicConfiningStirrupEntry {
  readonly barMark: string;
  readonly sleeveId: string;
  readonly hostMemberId: string;
  readonly story: string;
  readonly description: string;
  readonly shapeCode: 'CLOSED_STIRRUP_135';
  readonly diameterMm: 8 | 10;
  readonly legs: 2 | 4;
  readonly spacingMm: number;
  readonly zoneLengthEachSideMm: number;
  readonly barCount: number;
  readonly cutLengthMm: number;
  readonly totalLengthM: number;
  readonly unitWeightKgM: number;
  readonly totalWeightKg: number;
  readonly designShearKn: number;
  readonly amplifiedShearKn: number;
  readonly fyCappedMpa: number;
}

export interface EmbodiedCarbonSummary {
  readonly totalKgCo2e: number;
  readonly kgCo2ePerSqM: number;
  readonly breakdown: readonly {
    readonly category: string;
    readonly kgCo2e: number;
    readonly sharePct: number;
  }[];
}

export interface MepRoutingIntegrity {
  readonly originalConnectionCount: number;
  readonly lostConnectionIds: readonly string[];
  readonly gravitySlopeDeficitIds: readonly string[];
  readonly affectedDisciplines: readonly MepDiscipline[];
}

export interface BimPhase1Metrics {
  readonly routingIntegrity?: MepRoutingIntegrity;
  readonly verticalRiserContacts?: readonly { segmentId: string; slabId: string; discipline: MepDiscipline }[];
  readonly requiresOpeningReview?: boolean;
  readonly flatSlopeGravityRuns: number;
  readonly fakeSyntheticSleeves: number;
  readonly shaftMixingViolations: number;
  readonly hvElvMinSeparationMm: number;
  readonly minElectricalTrayBendRadiusMm: number;
  readonly voidSprinklerStories: number;
  readonly distributionSystemCount: number;
  readonly distributionPortCount: number;
  readonly portConnectionCount: number;
  readonly approvedSleeveCount: number;
  readonly rerouteRequiredSleeveCount: number;
  readonly floatingExteriorArtifacts: number;
}

export interface BimPhase2ReportMetadata {
  readonly mvd: string;
  readonly bcfVersion: '3.0';
  readonly cobieSheetCount: 19;
  readonly ifcTesterAvailable: boolean;
  readonly idsPackTitle?: string;
  readonly idsTotalSpecs?: number;
  readonly idsPassedSpecs?: number;
  readonly idsPassed?: boolean;
  readonly idsSpecifications?: readonly {
    readonly name: string;
    readonly status: boolean;
    readonly totalApplicable: number;
    readonly totalPassed: number;
  }[];
  readonly nativeClashEngine?: string;
  readonly nativeHardClashCount?: number;
  readonly exactCostDecimal34?: string;
  readonly exactCostMatchesBoq?: boolean;
  readonly georeferenceCrs?: string;
}

export interface BimBuildInput {
  readonly building: Building;
  readonly structuralInput?: Partial<BuildingToFrameOptions>;
  readonly currency?: BimCurrencyCode;
  readonly codeRegime?: IndianCodeRegime;
  readonly rerouteClashes?: boolean;
  readonly useIfcOpenShell?: boolean;
  readonly structuralEvaluation?: StructuralEvaluationResult;
  readonly boqRateInput?: Boq5dRateInput;
}

export interface BimFederatedModel {
  readonly schemaVersion: '1.0.0';
  readonly projectId: string;
  readonly buildingId: string;
  readonly buildingName: string;
  readonly revisionId: string;
  readonly architectureGeometryHash: string;
  readonly canonicalRevisionHash: string;
  readonly codeRegime: IndianCodeRegime;
  readonly codeRegimeMeta: IndianCodeRegimeMeta;
  readonly generatedAt: string;
  readonly structuralSyncInfo: {
    readonly columnType: string;
    readonly framingSystem: string;
    readonly foundationType: string;
    readonly concreteGrade: string;
    readonly steelGrade: string;
    readonly staircaseStyleId: string;
    readonly archetypeId: string;
    readonly floorCount: number;
  };
  readonly boundsMm: {
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly maxZ: number;
  };
  readonly storeys: readonly {
    readonly storyIndex: number;
    readonly storyName: string;
    readonly elevationMm: number;
    readonly heightMm: number;
  }[];
  readonly elements: readonly BimElementMeta[];
  readonly mep: MepSystem3DModel;
  readonly clashes: readonly BimClashItem[];
  readonly clashGroups: BimClashGroups;
  readonly bwicSleeves: readonly BwicSleeveItem[];
  readonly bwicConfiningStirrups: readonly BwicConfiningStirrupEntry[];
  readonly bwicBbsCsv: string;
  readonly embodiedCarbon: EmbodiedCarbonSummary;
  readonly cobieCsv: string;
  readonly rerouteSummary: BimAutoRerouteResult;
  readonly idsAudit: BimScorecard;
  readonly boq5d: Boq5dSummary;
  readonly metrics: BimPhase1Metrics;
  readonly ifcVerification: IfcVerificationReport;
  readonly phase2?: BimPhase2ReportMetadata;
  readonly ifcStepContent: string;
  readonly minHeadroomMm: number;
  /** Internal reuse path for coordinated server-side rebuilds. Omitted from API responses. */
  readonly structuralEvaluation?: StructuralEvaluationResult;
}
