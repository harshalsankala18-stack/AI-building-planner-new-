export type BimDiscipline = 'ARCH' | 'STRUCT' | 'PLUMBING' | 'ELECTRICAL' | 'HVAC' | 'FIRE';
export type BimPoint3D = readonly [number, number, number];
export type IndianCodeRegime = 'NBC_2016' | 'NBCS_2026';
export type BimSectionAxis = 'y' | 'x' | 'z';

export interface BimLayerVisibility {
  readonly ARCH: boolean;
  readonly STRUCT: boolean;
  readonly PLUMBING: boolean;
  readonly ELECTRICAL_HV: boolean;
  readonly ELECTRICAL_ELV: boolean;
  readonly HVAC: boolean;
  readonly FIRE: boolean;
  readonly BWIC_SLEEVES: boolean;
  readonly CLEARANCE_ZONES: boolean;
  readonly BCF_ISSUES: boolean;
}

export interface BimViewerTelemetry {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly instancedMeshes: number;
  readonly batchedMeshes: number;
  readonly bvhGeometries: number;
  readonly sectionActive: boolean;
  readonly sectionAxis: BimSectionAxis;
}

export interface FragStreamStatusUi {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly compressedByteLength: number;
  readonly rawByteLength: number;
  readonly guidCount: number;
  readonly categoryCount: number;
  readonly representationCount: number;
  readonly elapsedMs: number;
  readonly error?: string;
}

export interface BimMcpToolCallUi {
  readonly tool: string;
  readonly engine: 'ifcopenshell-mcp' | 'ifc-lite-sandbox';
  readonly ok: boolean;
  readonly resultSummary: string;
}

export interface BimCopilotResponseUi {
  readonly revisionId?: string;
  readonly summary: string;
  readonly answer: string;
  readonly costSavingOpportunities: readonly string[];
  readonly mepOptimizations: readonly string[];
  readonly toolCalls?: readonly BimMcpToolCallUi[];
  readonly svgPreview?: string;
  readonly sandboxUsed?: boolean;
  readonly mcpServerAvailable?: boolean;
  readonly model: string;
}

export interface BimSegment3D {
  readonly id: string;
  readonly tag: string;
  readonly humanLabel?: string;
  readonly discipline: Exclude<BimDiscipline, 'ARCH' | 'STRUCT'>;
  readonly kind: string;
  readonly ifcClass: string;
  readonly systemName: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly startMm: BimPoint3D;
  readonly endMm: BimPoint3D;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly diameterMm: number;
  readonly slopeRatio?: number;
  readonly isGravityDrainage?: boolean;
  readonly manningVelocityMs?: number;
  readonly bendAngleDeg?: 0 | 45 | 90;
  readonly bendRadiusMm?: number;
  readonly bandClassification?: 'HV_BAND_II' | 'ELV_BAND_I';
  readonly flowLabel?: string;
  readonly rerouted?: boolean;
  readonly rerouteReason?: string;
  readonly clearanceToSlabMm?: number;
}

export interface BimEquipmentNode3D {
  readonly id: string;
  readonly tag: string;
  readonly humanLabel?: string;
  readonly discipline: Exclude<BimDiscipline, 'ARCH' | 'STRUCT'>;
  readonly kind: string;
  readonly ifcClass: string;
  readonly name: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly minMm: BimPoint3D;
  readonly maxMm: BimPoint3D;
  readonly capacityLabel: string;
  readonly loadLabel: string;
}

export interface BimElementMeta {
  readonly id: string;
  readonly globalId: string;
  readonly ifcClass: string;
  readonly predefinedType?: string;
  readonly discipline: BimDiscipline;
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

export interface BimClashItem {
  readonly id: string;
  readonly code: string;
  readonly severity: 'HARD' | 'CLEARANCE';
  readonly phase?: 'CORE_AND_SHELL' | 'INTERIOR_FIT_OUT' | 'MAINTENANCE';
  readonly pairKind: string;
  readonly storyIndex: number;
  readonly storyName: string;
  readonly runKey?: string;
  readonly levelGridKey?: string;
  readonly zoneKey?: string;
  readonly elementAId: string;
  readonly elementAName: string;
  readonly elementADiscipline: BimDiscipline;
  readonly elementBId: string;
  readonly elementBName: string;
  readonly elementBDiscipline: BimDiscipline;
  readonly overlapMm: readonly [number, number, number];
  readonly centerMm: BimPoint3D;
  readonly clearanceMm: number;
  readonly requiredClearanceMm: number;
  readonly description: string;
  readonly suggestedFix: string;
}

export interface BimClashGroupSummaryUi {
  readonly key: string;
  readonly total: number;
  readonly hard: number;
  readonly clearance: number;
  readonly clashIds: readonly string[];
  readonly segmentIds?: readonly string[];
  readonly sampleDescription?: string;
  readonly maxPenetrationMm?: number;
}

export interface BimClashGroupsUi {
  readonly byRun: readonly BimClashGroupSummaryUi[];
  readonly byLevelGrid: readonly BimClashGroupSummaryUi[];
  readonly byZone: readonly BimClashGroupSummaryUi[];
  readonly byPhysicalConflict?: readonly BimClashGroupSummaryUi[];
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

export interface IdsCheckItem {
  readonly id: string;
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
  readonly currency: 'INR' | 'USD';
}

export interface Boq5dSummary {
  readonly revisionId?: string;
  readonly architectureGeometryHash?: string;
  readonly currency: 'INR' | 'USD';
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
  readonly subtotals: readonly {
    readonly discipline: Boq5dLineItem['discipline'];
    readonly itemCount: number;
    readonly totalCost: number;
    readonly materialCost?: number;
    readonly labourCost?: number;
    readonly sharePct: number;
  }[];
  readonly items: readonly Boq5dLineItem[];
  readonly csvContent: string;
}

export interface BwicSleeveItemUi {
  readonly sleeveId: string;
  readonly globalId?: string;
  readonly storyName: string;
  readonly hostMemberId: string;
  readonly hostMemberType: 'BEAM' | 'SHEAR_WALL';
  readonly discipline: Exclude<BimDiscipline, 'ARCH' | 'STRUCT'>;
  readonly systemName: string;
  readonly diameterMm?: number;
  readonly actualDepthRatio?: number;
  readonly openingMm: string;
  readonly distanceFromSupportMm: number;
  readonly minRequiredMm: number;
  readonly status: 'APPROVED' | 'REROUTE_REQUIRED' | 'REROUTE';
  readonly note: string;
}

export interface BwicConfiningStirrupUi {
  readonly barMark: string;
  readonly sleeveId: string;
  readonly hostMemberId: string;
  readonly story: string;
  readonly description: string;
  readonly shapeCode: string;
  readonly diameterMm: number;
  readonly legs: number;
  readonly spacingMm: number;
  readonly zoneLengthEachSideMm: number;
  readonly barCount: number;
  readonly cutLengthMm: number;
  readonly totalLengthM: number;
  readonly totalWeightKg: number;
  readonly amplifiedShearKn: number;
  readonly fyCappedMpa: number;
}

export interface EmbodiedCarbonSummaryUi {
  readonly totalKgCo2e: number;
  readonly kgCo2ePerSqM: number;
  readonly breakdown: readonly {
    readonly category: string;
    readonly kgCo2e: number;
    readonly sharePct: number;
  }[];
}

export interface BimApiResponse {
  readonly sourceRevisionHash: string;
  readonly reviewOnly?: boolean;
  readonly schemaVersion: string;
  readonly projectId: string;
  readonly buildingId: string;
  readonly buildingName: string;
  readonly revisionId?: string;
  readonly architectureGeometryHash?: string;
  readonly canonicalRevisionHash: string;
  readonly codeRegime?: IndianCodeRegime;
  readonly codeRegimeMeta?: {
    readonly regime: IndianCodeRegime;
    readonly label: string;
    readonly residentialHighRiseThresholdM: 15 | 24;
    readonly standardRef: string;
  };
  readonly generatedAt: string;
  readonly structuralSyncInfo?: {
    readonly columnType: string;
    readonly framingSystem: string;
    readonly foundationType: string;
    readonly concreteGrade: string;
    readonly steelGrade: string;
    readonly staircaseStyleId: string;
    readonly archetypeId: string;
    readonly floorCount: number;
  };
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly maxZ: number };
  readonly storeys: readonly { readonly storyIndex: number; readonly storyName: string; readonly elevationMm: number; readonly heightMm: number }[];
  readonly elements: readonly BimElementMeta[];
  readonly mep: {
    readonly segments: readonly BimSegment3D[];
    readonly equipment: readonly BimEquipmentNode3D[];
    readonly schedules: {
      readonly plumbing: {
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
        readonly flatSlopeGravityRuns?: number;
        readonly minManningVelocityMs?: number;
        readonly maxManningVelocityMs?: number;
        readonly rows: readonly {
          readonly unitId: string;
          readonly storyName: string;
          readonly fixturesCount: number;
          readonly totalDfu: number;
          readonly totalWsfu: number;
          readonly peakDemandLpm: number;
          readonly cwsRiserDiaMm: number;
          readonly swrSoilStackDiaMm: number;
          readonly branchSlope: string;
        }[];
      };
      readonly electrical: {
        readonly totalConnectedLoadKw: number;
        readonly commonAreaLoadKw: number;
        readonly liftAndPumpLoadKw: number;
        readonly diversifiedMaxDemandKw: number;
        readonly apparentPowerKva: number;
        readonly recommendedTransformerKva: number;
        readonly recommendedDgSetKva: number;
        readonly risingMainBusbarRatingA: number;
        readonly hvElvSeparationMm?: number;
        readonly minTrayBendRadiusMm?: number;
        readonly rows: readonly {
          readonly unitId: string;
          readonly storyName: string;
          readonly areaSqFt: number;
          readonly connectedLoadKw: number;
          readonly demandFactor: number;
          readonly maximumDemandKw: number;
          readonly mcbRatingA: number;
          readonly phaseType: 'SINGLE_PHASE' | 'THREE_PHASE';
        }[];
      };
      readonly hvac: {
        readonly totalCoolingLoadTr: number;
        readonly totalCoolingLoadBtuHr: number;
        readonly totalSupplyAirCfm: number;
        readonly totalExhaustCfm: number;
        readonly freshAirAch: number;
        readonly iduCount: number;
        readonly oduCount: number;
        readonly rows: readonly {
          readonly roomId: string;
          readonly roomName: string;
          readonly storyName: string;
          readonly areaM2: number;
          readonly coolingLoadTr: number;
          readonly coolingLoadBtuHr: number;
          readonly equipmentType: string;
          readonly outdoorCfm: number;
        }[];
      };
      readonly fire: {
        readonly buildingHeightM: number;
        readonly codeRegime?: IndianCodeRegime;
        readonly highRiseThresholdM?: 15 | 24;
        readonly isHighRise?: boolean;
        readonly codeReference?: string;
        readonly voidSprinklersEnabled?: boolean;
        readonly hazardClass: string;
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
      };
    };
  };
  readonly clashes: readonly BimClashItem[];
  readonly clashGroups?: BimClashGroupsUi;
  readonly bwicSleeves?: readonly BwicSleeveItemUi[];
  readonly bwicConfiningStirrups?: readonly BwicConfiningStirrupUi[];
  readonly embodiedCarbon?: EmbodiedCarbonSummaryUi;
  readonly rerouteSummary: BimAutoRerouteResult;
  readonly idsAudit: BimScorecard;
  readonly boq5d: Boq5dSummary;
  readonly metrics?: {
    readonly routingIntegrity?: {
      readonly originalConnectionCount: number;
      readonly lostConnectionIds: readonly string[];
      readonly gravitySlopeDeficitIds: readonly string[];
      readonly affectedDisciplines: readonly string[];
    };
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
  };
  readonly ifcVerification: {
    readonly compilerEngine: string;
    readonly schema: string;
    readonly mvd?: string;
    readonly geometryKernel?: string;
    readonly originCenteredMaxM?: number;
    readonly ifcLiteVerified: boolean;
    readonly completeness: string;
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
  };
  readonly phase2?: {
    readonly mvd: string;
    readonly bcfVersion: '3.0';
    readonly cobieSheetCount: 19;
    readonly ifcTesterAvailable: boolean;
    readonly exactCostDecimal34?: string;
    readonly exactCostMatchesBoq?: boolean;
    readonly georeferenceCrs?: string;
  };
  readonly ifcByteLength: number;
  readonly minHeadroomMm: number;
}

export interface ImportedIfcModel {
  readonly fileName: string;
  readonly buildingName: string;
  readonly schema: string;
  readonly engine: string;
  readonly entityCount: number;
  readonly storeys: readonly string[];
  readonly classCounts: Readonly<Record<string, number>>;
  readonly elements: readonly {
    readonly id: string;
    readonly expressId: number;
    readonly ifcClass: string;
    readonly name: string;
    readonly storeyName: string;
    readonly minMm: BimPoint3D;
    readonly maxMm: BimPoint3D;
    readonly psets: Readonly<Record<string, Readonly<Record<string, string | number | boolean>>>>;
  }[];
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly maxZ: number };
}
