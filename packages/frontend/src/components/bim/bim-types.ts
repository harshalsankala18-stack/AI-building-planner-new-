export type BimDiscipline = 'ARCH' | 'STRUCT' | 'PLUMBING' | 'ELECTRICAL' | 'HVAC' | 'FIRE';
export type BimPoint3D = readonly [number, number, number];

export interface BimSegment3D {
  readonly id: string;
  readonly tag: string;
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
  readonly flowLabel?: string;
  readonly rerouted?: boolean;
  readonly rerouteReason?: string;
  readonly clearanceToSlabMm?: number;
}

export interface BimEquipmentNode3D {
  readonly id: string;
  readonly tag: string;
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
  readonly pairKind: string;
  readonly storyIndex: number;
  readonly storyName: string;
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
  readonly currency: 'INR' | 'USD';
}

export interface Boq5dSummary {
  readonly currency: 'INR' | 'USD';
  readonly totalProjectCost: number;
  readonly builtUpAreaSqM: number;
  readonly costPerSqM: number;
  readonly subtotals: readonly {
    readonly discipline: Boq5dLineItem['discipline'];
    readonly itemCount: number;
    readonly totalCost: number;
    readonly sharePct: number;
  }[];
  readonly items: readonly Boq5dLineItem[];
  readonly csvContent: string;
}

export interface BwicSleeveItemUi {
  readonly sleeveId: string;
  readonly storyName: string;
  readonly hostMemberId: string;
  readonly hostMemberType: 'BEAM' | 'SHEAR_WALL';
  readonly discipline: Exclude<BimDiscipline, 'ARCH' | 'STRUCT'>;
  readonly systemName: string;
  readonly openingMm: string;
  readonly distanceFromSupportMm: number;
  readonly minRequiredMm: number;
  readonly status: 'APPROVED' | 'REROUTE';
  readonly note: string;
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
  readonly schemaVersion: string;
  readonly projectId: string;
  readonly buildingId: string;
  readonly buildingName: string;
  readonly canonicalRevisionHash: string;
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
  readonly bwicSleeves?: readonly BwicSleeveItemUi[];
  readonly embodiedCarbon?: EmbodiedCarbonSummaryUi;
  readonly rerouteSummary: BimAutoRerouteResult;
  readonly idsAudit: BimScorecard;
  readonly boq5d: Boq5dSummary;
  readonly ifcVerification: {
    readonly compilerEngine: string;
    readonly schema: string;
    readonly ifcLiteVerified: boolean;
    readonly completeness: string;
    readonly entityCount: number;
    readonly storeyCount: number;
    readonly elementCount: number;
    readonly classCounts: Readonly<Record<string, number>>;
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
