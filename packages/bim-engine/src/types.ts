import type { Building } from '@ai-floor-planner/core';
import type { BuildingToFrameOptions, StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';

export type BimCurrencyCode = 'INR' | 'USD';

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
  | 'HVAC_REFRIGERANT'
  | 'HVAC_CONDENSATE'
  | 'HVAC_SUPPLY_DUCT'
  | 'HVAC_EXHAUST_DUCT'
  | 'FIRE_WET_RISER'
  | 'FIRE_SPRINKLER_MAIN'
  | 'FIRE_SPRINKLER_BRANCH'
  | 'CORE_SLEEVE';

export interface MepSegment3D {
  readonly id: string;
  readonly tag: string;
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
  readonly slopeRatio?: number;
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
  readonly schedules: MepEngineeringSchedules;
  readonly coreShaftCenterMm: readonly [number, number];
}

export interface BimElementMeta {
  readonly id: string;
  readonly globalId: string;
  readonly ifcClass: string;
  readonly discipline: MepDiscipline;
  readonly name: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly volumeM3: number;
  readonly areaM2: number;
  readonly lengthM: number;
  readonly material: string;
  readonly psets: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
}

export type BimClashSeverity = 'HARD' | 'CLEARANCE';

export type BimClashPairKind =
  | 'MEP_VS_BEAM'
  | 'MEP_VS_COLUMN'
  | 'MEP_VS_SLAB'
  | 'MEP_VS_SHEAR_WALL'
  | 'PIPE_VS_PIPE'
  | 'ELEC_VS_PLUMBING'
  | 'HVAC_VS_FIRE';

export interface BimClashItem {
  readonly id: string;
  readonly code: string;
  readonly severity: BimClashSeverity;
  readonly pairKind: BimClashPairKind;
  readonly storyIndex: number;
  readonly storyName: string;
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
  readonly currency: BimCurrencyCode;
}

export interface Boq5dDisciplineSubtotal {
  readonly discipline: Boq5dLineItem['discipline'];
  readonly itemCount: number;
  readonly totalCost: number;
  readonly sharePct: number;
}

export interface Boq5dSummary {
  readonly currency: BimCurrencyCode;
  readonly totalProjectCost: number;
  readonly builtUpAreaSqM: number;
  readonly costPerSqM: number;
  readonly subtotals: readonly Boq5dDisciplineSubtotal[];
  readonly items: readonly Boq5dLineItem[];
  readonly csvContent: string;
}

export interface IfcVerificationReport {
  readonly compilerEngine: 'ifcopenshell' | 'typescript-ifc4-fallback';
  readonly schema: string;
  readonly ifcLiteVerified: boolean;
  readonly completeness: 'complete' | 'partial' | 'failed';
  readonly entityCount: number;
  readonly storeyCount: number;
  readonly elementCount: number;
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
  readonly storyName: string;
  readonly hostMemberId: string;
  readonly hostMemberType: 'BEAM' | 'SHEAR_WALL';
  readonly discipline: Exclude<MepDiscipline, 'ARCH' | 'STRUCT'>;
  readonly systemName: string;
  readonly openingMm: string;
  readonly distanceFromSupportMm: number;
  readonly minRequiredMm: number;
  readonly status: 'APPROVED' | 'REROUTE';
  readonly note: string;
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

export interface BimBuildInput {
  readonly building: Building;
  readonly structuralInput?: Partial<BuildingToFrameOptions>;
  readonly currency?: BimCurrencyCode;
  readonly rerouteClashes?: boolean;
  readonly useIfcOpenShell?: boolean;
  readonly structuralEvaluation?: StructuralEvaluationResult;
}

export interface BimFederatedModel {
  readonly schemaVersion: '1.0.0';
  readonly projectId: string;
  readonly buildingId: string;
  readonly buildingName: string;
  readonly canonicalRevisionHash: string;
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
  readonly bwicSleeves: readonly BwicSleeveItem[];
  readonly embodiedCarbon: EmbodiedCarbonSummary;
  readonly cobieCsv: string;
  readonly rerouteSummary: BimAutoRerouteResult;
  readonly idsAudit: BimScorecard;
  readonly boq5d: Boq5dSummary;
  readonly ifcVerification: IfcVerificationReport;
  readonly ifcStepContent: string;
  readonly minHeadroomMm: number;
  /** Internal reuse path for coordinated server-side rebuilds. Omitted from API responses. */
  readonly structuralEvaluation?: StructuralEvaluationResult;
}
