import type { ArchitecturalSpaceRole, ArchitecturalBoundaryRole, ArchitecturalFloorModel } from './architectural-elements';
import type { RegulatoryContextInput } from './udcpr';
import type { CanonicalMepSystems } from '../mep/mep-contracts';
import type { BuildingShape } from './multi-sheet-apartment';
/**
 * Core Building Model interfaces.
 * The Building Model is the canonical source of truth for all floor plan data.
 * Every entity has a stable UUID. The rendered SVG is a projection of this model.
 */

import type { Point, Polygon } from './geometry';
import type {
  AdjacencyStrength,
  ChangeSource,
  ColumnShape,
  DaylightLevel,
  Direction,
  DoorType,
  PlotShape,
  PrivacyLevel,
  ProjectStatus,
  RoomType,
  StairType,
  SwingDirection,
  WallType,
  WindowType,
} from './enums';
import type { CanonicalFurnitureItem, PlancraftDslOutput } from './furniture';
import type { OpeningStyleId, DoorCategory, WindowCategory } from './customizable';
import type { StructuralBeam, StructuralGrid, CanonicalStaircase } from './structural';

// ─── Site & Plot ────────────────────────────────────────────────────────────

/** Setback distances from plot boundaries (mm). */
export interface Setbacks {
  readonly front: number;
  readonly rear: number;
  readonly left: number;
  readonly right: number;
}

/** An access point (entry/exit from road) on the plot boundary. */
export interface AccessPoint {
  readonly id: string;
  readonly position: Point;
  readonly width: number;
  readonly direction: Direction;
}

export type SiteInputProvenance = 'USER_PROVIDED' | 'NOT_CONFIGURED';
export type SiteUnitSystem = 'metric' | 'imperial';

export interface SitePlanningValue {
  readonly value?: number;
  readonly provenance: SiteInputProvenance;
}

export interface SiteDevelopmentControls {
  readonly permissibleFsi: SitePlanningValue;
  readonly maxCoveragePercent: SitePlanningValue;
  readonly maxHeight: SitePlanningValue;
}

export type SiteZoneKind =
  | 'setback'
  | 'parking'
  | 'garden'
  | 'pedestrian_circulation'
  | 'vehicle_circulation'
  | 'service'
  | 'future_expansion';

/** A classified, non-overlapping functional zone within the site/plot. */
export interface SiteZone {
  readonly regulatoryUse?: 'ROS' | 'CAR_STALL' | 'BIKE_STALL' | 'DRIVEWAY';
  readonly id: string;
  readonly kind: SiteZoneKind;
  readonly name: string;
  readonly boundary: Polygon;
  readonly area: number;
  readonly accessLinks: readonly string[];
  readonly source: 'RULE_BASED' | 'USER_DEFINED' | 'GENERATED';
  readonly reviewStatus: 'UNREVIEWED' | 'REVIEWED' | 'LOCKED';
  readonly description?: string;
  readonly rationale?: string;
}

/** Site/plot information for a building project. */
export interface Site {
  readonly id: string;
  readonly plotBoundary: Polygon;
  readonly plotWidth: number;
  readonly plotDepth: number;
  readonly plotArea: number;
  readonly plotShape: PlotShape;
  readonly orientation: number; // degrees, 0-360 (north direction)
  readonly setbacks: Setbacks;
  readonly accessPoints: readonly AccessPoint[];
  readonly roadFacing: Direction;
  /** Expected levels from the brief. This never creates or deletes floor geometry. */
  readonly plannedFloorCount?: number;
  readonly roadWidth?: number;
  readonly cornerPlot?: boolean;
  readonly secondaryRoadFacing?: Direction;
  readonly developmentControls?: SiteDevelopmentControls;
  readonly unitSystem?: SiteUnitSystem;
  /** Classified non-overlapping site zones accounting for 100% of the plot area. */
  readonly siteZones?: readonly SiteZone[];
  /** Batch 01.14: Canonical versioned irregular parcel definition, revision & buildable regions. */
  readonly parcel?: import('../site-parcel').NormalizedParcel;
  readonly siteRevision?: number;
  readonly siteGeometryHash?: string;
  readonly buildableRegions?: readonly import('../site-parcel').ParcelBuildableRegion[];
}

// ─── Stage S Interior Customization Types ───────────────────────────────────

export type InteriorThemeId =
  | 'warm_minimalist'
  | 'italian_marble_luxury'
  | 'japandi_oak'
  | 'modern_dark_accent';

export type FloorMaterialId =
  | 'italian_marble'
  | 'herringbone_oak'
  | 'walnut_plank'
  | 'warm_travertine'
  | 'slate_ceramic'
  | 'terrazzo_lobby'
  | 'teak_deck';

export type WallMaterialId =
  | 'warm_plaster'
  | 'linen_greige'
  | 'sage_accent'
  | 'terracotta_warm'
  | 'fluted_oak'
  | 'charcoal_modern';

export type DoorFinishId =
  | 'teak'
  | 'walnut'
  | 'natural_oak'
  | 'matte_white'
  | 'charcoal_matte';

export type DoorHardwareId = 'brushed_brass' | 'matte_black' | 'satin_chrome';

export type WindowFrameFinishId =
  | 'anodized_black'
  | 'champagne_bronze'
  | 'white_upvc'
  | 'warm_timber';

export type WindowGlassTintId = 'clear' | 'solar_grey' | 'blue_green';

export type FurnitureFinishId =
  | 'warm_linen'
  | 'cognac_leather'
  | 'charcoal_boucle'
  | 'sage_velvet'
  | 'natural_oak'
  | 'walnut_espresso';

export type LightingPresetId = 'morning' | 'midday' | 'golden' | 'evening';

// ─── Room ───────────────────────────────────────────────────────────────────

/** Adjacency requirement for a room. */
export interface AdjacencyRequirement {
  readonly targetRoomType: RoomType;
  readonly strength: AdjacencyStrength;
}

/** A room within a floor. */
export interface RoomVentilation {
  readonly wfrPct: number;
  readonly operablePct: number;
  readonly operableAreaSqm: number;
  readonly crossVentilated: boolean;
  /** Result for the room opening targets specified for this project. */
  /** Compliance with the configured natural-ventilation opening criteria. */
  readonly nbc2016Compliant?: boolean;
  readonly meetsOpeningTargets: boolean;
}
export interface Room {
  readonly ventilation?: RoomVentilation;
  readonly balconyCurve?: {
    readonly geometry: 'curved_arc' | 'wave_ribbon';
    readonly arcBulgeMm: number;
    readonly arcs: readonly { start: Point; end: Point; center: Point; mid: Point; radius: number }[];
  };
  readonly architecturalRole?: ArchitecturalSpaceRole;
  readonly wetRoomType?: 'BATH_ONLY' | 'WC_ONLY' | 'COMBINED';
  readonly clearHeightMm?: number;
  readonly openToSky?: boolean;
  readonly unitId?: string;
  readonly spaceUse?: 'UNIT' | 'COMMON' | 'CORE' | 'SERVICE' | 'OUTDOOR' | 'VOID';
  readonly planningZone?: 'PUBLIC' | 'PRIVATE' | 'SERVICE' | 'OUTDOOR';
  readonly bathroomOwnerRoomId?: string;
  readonly bathroomAccessClass?: 'COMMON' | 'ATTACHED' | 'UNKNOWN';
  readonly id: string;
  readonly floorId: string;
  readonly type: RoomType;
  readonly name: string;
  readonly boundary: Polygon;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly area: number;
  readonly minArea?: number;
  readonly maxArea?: number;
  readonly priority: number;
  readonly tags: readonly string[];
  readonly adjacencyRequirements: readonly AdjacencyRequirement[];
  readonly daylightRequirement: DaylightLevel;
  readonly privacyRequirement: PrivacyLevel;
  readonly ventilationRequired: boolean;
  readonly isFixed: boolean;
  readonly locked?: boolean;
  readonly floorMaterial?: FloorMaterialId | string;
  readonly wallMaterial?: WallMaterialId | string;
}

// ─── Wall ───────────────────────────────────────────────────────────────────

/** A wall segment on a floor. */
export interface Wall {
  readonly boundaryRole?: ArchitecturalBoundaryRole;
  readonly heightMm?: number;
  readonly wallUse?: 'EXTERNAL' | 'INTERNAL_PARTITION' | 'UNIT_SEPARATION' | 'COMMON_CORRIDOR' | 'CORE' | 'SHAFT' | 'BALCONY' | 'PARAPET';
  readonly leftRoomId?: string;
  readonly rightRoomId?: string;
  readonly unitIds?: readonly string[];
  readonly provenance?: 'PROVISIONAL_HEURISTIC' | 'USER_PROVIDED';
  readonly id: string;
  readonly floorId: string;
  readonly startPoint: Point;
  readonly endPoint: Point;
  readonly thickness: number;
  readonly type: WallType;
  readonly material?: string;
  readonly roomIds: readonly string[];
  readonly hasOpening: boolean;
  readonly loadBearing: boolean;
  readonly wallCurve?: 'straight' | 'arc_chord';
  readonly arcGroupId?: string;
  readonly curveRadiusMm?: number;
}

// ─── Door ───────────────────────────────────────────────────────────────────

/** A door placed on a wall. */
/** V1 positions are world-space centers; direction is host start -> end. */
export interface Door {
  readonly hingeJamb?: 'start' | 'end';
  /** The original shared partition had room for a full corner-backed entrance before adding a return. */
  readonly cornerReturn?: boolean;
  readonly openingGeometryVersion?: 1;
  readonly positionReference?: 'CENTER';
  readonly id: string;
  readonly floorId: string;
  readonly wallId: string;
  readonly position: Point;
  readonly width: number;
  readonly height: number;
  readonly type: DoorType;
  readonly swingDirection: SwingDirection;
  readonly connectsRooms: readonly [string, string];
  readonly styleId?: OpeningStyleId;
  readonly category?: DoorCategory | string;
  readonly placement?: 'exterior' | 'interior';
  readonly style?: string;
  readonly leafCount?: number;
  readonly materialId?: string;
  readonly doorFinish?: DoorFinishId | string;
  readonly doorHardware?: DoorHardwareId | string;
  readonly openAngleDeg?: number;
  readonly flipSwing?: boolean;
  readonly colorHex?: string;
  readonly widthMm?: number;
  readonly heightMm?: number;
  readonly sillHeightMm?: number;
  readonly curveGroupId?: string;
}

// ─── Stage V1: Corner Windows, RERA Custom Area & 3D Exterior Contracts ───────

export type CornerWindowStyle = 'none' | 'wrap_around_90' | 'curved_corner' | 'projecting_bay';

export interface CornerWindowConfig {
  readonly style: CornerWindowStyle;
  readonly roomPriority: 'bedrooms_first' | 'all_corners';
  readonly legAMm?: number;
  readonly legBMm?: number;
  readonly sillHeightMm?: number;
  readonly lintelHeightMm?: number;
  readonly curveRadiusMm?: number;
}

export type ReraAreaMode = 'auto_built_up' | 'custom_rera' | 'specified_unit_areas';

export interface CustomReraAreaConfig {
  readonly targetCarpetAreaSqft: number;
  readonly loadingFactorPct: number; // e.g., 28 => builtUp = carpet * 1.12, superBuiltUp = carpet * (1 + loading/100)
  readonly permissibleFsi?: number;
  readonly maxGroundCoveragePct?: number;
  readonly setbacksMm?: {
    readonly front?: number;
    readonly rear?: number;
    readonly left?: number;
    readonly right?: number;
  };
}

export interface ReraFlatAreaEntry {
  readonly areaId?: string;
  readonly floorId?: string;
  readonly unitId?: string;
  readonly apartmentKey?: string;
  readonly flatNumber: string;
  readonly floorLabel: string;
  readonly bhkType: string;
  readonly reraCarpetSqft: number;
  readonly reraCarpetSqm: number;
  readonly exclusiveBalconySqft: number;
  readonly externalWallAllowanceSqft: number;
  readonly builtUpSqft: number;
  readonly commonAreaShareSqft: number;
  readonly superBuiltUpSqft: number;
  readonly loadingPct: number;
  readonly carpetEfficiencyPct: number;
}

export interface ReraAreaStatement {
  readonly plotAreaSqft: number;
  readonly plotAreaSqm: number;
  readonly permissibleFsi: number;
  readonly consumedFsi: number;
  readonly groundCoveragePct: number;
  readonly maxGroundCoveragePct: number;
  readonly totalReraCarpetSqft: number;
  readonly totalBuiltUpSqft: number;
  readonly totalSuperBuiltUpSqft: number;
  readonly averageLoadingPct: number;
  readonly flats: readonly ReraFlatAreaEntry[];
}

export type ExteriorPaletteId =
  | 'travertine_bronze'
  | 'concrete_teak'
  | 'ivory_charcoal'
  | 'terracotta_slate'
  | 'nordic_white'
  | 'mediterranean_limestone';

export type ExteriorWallTextureStyle =
  | 'limestone_ashlar'
  | 'smooth_stucco'
  | 'arch_concrete'
  | 'warm_sandstone'
  | 'exposed_brick';

export type ExteriorRenderMode =
  | 'realistic_pbr'
  | 'sketchup_clean'
  | 'photoreal_pbr'
  | 'sketchup_shaded_edges'
  | 'sketchup_hidden_line'
  | 'sketchup_xray';
export type ExteriorLightingPreset = 'morning' | 'midday' | 'golden' | 'dusk';

export interface ExteriorFacadeConfig {
  readonly buildingStyleId?: import('../indian-building-styles').IndianBuildingStyleId;
  readonly paletteId: ExteriorPaletteId;
  readonly wallTextureStyle?: ExteriorWallTextureStyle;
  readonly primaryWallColor: string;
  readonly accentBandColor: string;
  readonly slabTrimColor: string;
  readonly mullionColor: string;
  readonly glassTint: string;
  readonly roofParapetColor: string;
  readonly renderMode: ExteriorRenderMode;
  readonly lightingPreset: ExteriorLightingPreset;
  readonly showTerraceFeatures: boolean;
  readonly showGroundLandscaping: boolean;
  readonly showChajjas: boolean;
  readonly showFacadeLouvers: boolean;
}

// ─── Stage W1: Standalone vs. Gated Society & Parking Engineering ───────────

export type DevelopmentType = 'standalone' | 'gated_society';

export interface SocietyAmenitiesConfig {
  readonly causticSwimmingPool: boolean;
  readonly kidsSplashPool: boolean;
  readonly poolsideDeckCabanas: boolean;
  readonly glassClubhouseGym: boolean;
  readonly landscapedGardenJogging: boolean;
  readonly childrensPlayArea: boolean;
  readonly multiSportsCourt: boolean;
  readonly seniorSitoutAmphitheatre: boolean;
  readonly evChargingBays: boolean;
  readonly rooftopSolarPv: boolean;
  readonly rooftopInfinityPool: boolean;
}

export const DEFAULT_SOCIETY_AMENITIES: SocietyAmenitiesConfig = {
  causticSwimmingPool: true,
  kidsSplashPool: true,
  poolsideDeckCabanas: true,
  glassClubhouseGym: true,
  landscapedGardenJogging: true,
  childrensPlayArea: true,
  multiSportsCourt: true,
  seniorSitoutAmphitheatre: true,
  evChargingBays: true,
  rooftopSolarPv: true,
  rooftopInfinityPool: false,
};

export type ParkingSystemType =
  | 'surface_open'
  | 'standard_stilt'
  | 'underground_basement'
  | 'hydraulic_stack'
  | 'puzzle_lift_slide'
  | 'rotary_tower';

export interface ParkingEngineeringConfig {
  readonly systemType: ParkingSystemType;
  readonly basementLevels: 0 | 1 | 2;
  readonly stackLevels?: 2 | 3;
  readonly includeRotaryTower?: boolean;
  readonly hasBasementRamp?: boolean;
  readonly rampSlopeRatio?: number;
  readonly estimatedEcsCapacity?: number;
  readonly clearParkingHeightMm?: number;
  readonly rotarySetbackMm?: number;
}

export const DEFAULT_PARKING_CONFIG: ParkingEngineeringConfig = {
  systemType: 'standard_stilt',
  basementLevels: 0,
  stackLevels: 2,
  includeRotaryTower: false,
  hasBasementRamp: false,
  rampSlopeRatio: 8,
  clearParkingHeightMm: 3150,
};

export interface BuildingSiteConfig {
  readonly buildingStyleId?: import('../indian-building-styles').IndianBuildingStyleId;
  readonly developmentType: DevelopmentType;
  readonly societyAmenities: SocietyAmenitiesConfig;
  readonly parkingConfig: ParkingEngineeringConfig;
}

// ─── Window ─────────────────────────────────────────────────────────────────

/** A window placed on a wall. */
export interface Window {
  readonly operabilityType?: 'sliding_2track' | 'sliding_3track' | 'casement' | 'louver' | 'fixed';
  readonly fixedOnly?: boolean;
  readonly openingGeometryVersion?: 1;
  readonly positionReference?: 'CENTER';
  readonly id: string;
  readonly floorId: string;
  readonly wallId: string;
  readonly position: Point;
  readonly width: number;
  readonly height: number;
  readonly sillHeight: number;
  readonly type: WindowType;
  readonly roomId: string;
  readonly styleId?: OpeningStyleId;
  readonly category?: WindowCategory | string;
  readonly placement?: 'exterior' | 'interior';
  readonly style?: string;
  readonly leafCount?: number;
  readonly materialId?: string;
  readonly windowFrameFinish?: WindowFrameFinishId | string;
  readonly windowGlassTint?: WindowGlassTintId | string;
  readonly windowMullions?: boolean;
  readonly colorHex?: string;
  readonly widthMm?: number;
  readonly heightMm?: number;
  readonly sillHeightMm?: number;
  readonly curveGroupId?: string;
  readonly kind?: 'standard' | 'corner_window';
  readonly cornerStyle?: CornerWindowStyle;
  readonly cornerPoint?: Point;
  readonly legAEnd?: Point;
  readonly legBEnd?: Point;
  readonly legAMm?: number;
  readonly legBMm?: number;
  readonly mullionCount?: number;
  readonly curveRadiusMm?: number;
}

// ─── Stair ──────────────────────────────────────────────────────────────────

/** A staircase connecting floors. */
export interface Stair {
  readonly headroomMm?: number;
  readonly id: string;
  readonly floorId: string;
  readonly type: StairType;
  readonly boundary: Polygon;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly length: number;
  readonly direction: Direction;
  readonly riserCount: number;
  readonly riserHeight: number;
  readonly treadDepth: number;
  readonly landingWidth: number;
  readonly connectsFloors: readonly [number, number];
  /** Stable identity shared by every representation of one vertical stair core. */
  readonly verticalCoreId?: string;
  readonly totalRiseMm?: number;
  readonly handrail?: boolean;
}

// ─── Column ─────────────────────────────────────────────────────────────────

/** A structural column. */
export interface Column {
  readonly id: string;
  readonly floorId: string;
  readonly tag?: string;
  readonly position: Point;
  readonly width: number;
  readonly depth: number;
  /** Orientation angle in degrees [0, 180): 0 = depth along Y (vertical wall), 90 = depth along X (horizontal wall). */
  readonly orientationDeg?: number;
  readonly flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  readonly shape: ColumnShape;
  readonly isStructural: boolean;
  readonly gridReference?: string;
  readonly cantileveredFromCorner?: boolean;
}

// ─── Floor ──────────────────────────────────────────────────────────────────

/** A single floor/level in the building. */
export interface Floor {
  readonly footprintMetrics?: {
    readonly spanWidthPct: number;
    readonly spanDepthPct: number;
    readonly occupiedAreaM2: number;
    readonly occupiedAreaPct: number;
  };
  readonly openingAudit?: {
    readonly livingWfrPct: number;
    readonly livingOperablePct: number;
    readonly cornerBackedDoorsPct: number;
    readonly passageAreaRatio: number;
    readonly nbc2016Compliant?: boolean;
    readonly meetsVentilationTargets: boolean;
  };
  readonly architecture?: ArchitecturalFloorModel;
  readonly parkingClearHeightMm?: number;
  readonly elevationMm?: number;
  readonly floorUse?: 'BASEMENT' | 'RESIDENTIAL' | 'STILT_PARKING' | 'ROOF';
  /** Explicit framing intent when a datum/terrace level has no structural frame above it. */
  readonly isUnframedLevel?: boolean;
  readonly unframedReason?: string;
  readonly slabThicknessMm?: number;
  readonly buildingShape?: BuildingShape;
  /** Column dimensions (mm) — used for P-M interaction checks in ETABS */
  readonly columnWidthMm?: number;
  readonly columnDepthMm?: number;
  /** Beam dimensions (mm) — used for flexural & shear design in ETABS */
  readonly beamWidthMm?: number;
  readonly beamDepthMm?: number;
  readonly voidBoundaries?: readonly Polygon[];
  /** Rectangular buildable envelope box distinct from the occupied perimeter polygon (`boundary`). */
  readonly envelopeBoundary?: Polygon;
  readonly apartmentUnits?: readonly {
    id: string; boundary: Polygon; unitType: string; unitIndex?: number; areaId?: string;
  }[];
  readonly id: string;
  readonly buildingId: string;
  readonly level: number;
  readonly name: string;
  readonly floorHeight: number;
  readonly boundary: Polygon;
  readonly rooms: readonly Room[];
  readonly walls: readonly Wall[];
  readonly doors: readonly Door[];
  readonly windows: readonly Window[];
  readonly stairs: readonly Stair[];
  readonly columns: readonly Column[];
  readonly beams?: readonly StructuralBeam[];
  readonly structuralGrid?: StructuralGrid;
  readonly canonicalStaircases?: readonly CanonicalStaircase[];
  readonly furniture?: readonly CanonicalFurnitureItem[];
  readonly plancraftDsl?: PlancraftDslOutput;
}

// ─── Building ───────────────────────────────────────────────────────────────

/** Metadata associated with a building. */
export interface BuildingVariantLineage {
  readonly branchKind: 'initial' | 'branch' | 'revision_regen';
  readonly parentProjectId?: string;
  readonly parentRevision?: number;
  readonly parentSeed?: number;
  readonly rootProjectId?: string;
}

export interface BuildingVariantDiff {
  readonly summary: string;
  readonly deltaRooms: number;
  readonly deltaWalls: number;
  readonly deltaEnclosedAreaM2: number;
  readonly outlineChanged: boolean;
}

export interface BuildingGenerationBrief {
  readonly areaRequirements?: import('../area-requirements').AreaRequirements;
  readonly source: 'DETERMINISTIC' | 'HYBRID' | 'AI_ASSISTED';
  readonly aiPrompt?: string;
  readonly referenceImage?: { readonly name: string; readonly mimeType: string };
  readonly units: readonly { readonly unitIndex: number; readonly bhkType: string; readonly targetCarpetSqFt?: number }[];
  readonly generationSeed?: number;
  readonly interiorAccess?: { readonly split:boolean;readonly livingKitchen:boolean };
  readonly topologyHash?: string;
  readonly archetype?: string;
  readonly buildingShape?: BuildingShape;
  readonly requestedBuildingShape?: BuildingShape;
  readonly effectiveBuildingShape?: BuildingShape;
  readonly buildingMassingShape?: string;
  readonly includeWindowChajjas?: boolean;
  readonly staggeredBalconies?: boolean;
  readonly wizardBrief?: Record<string, unknown>;
  readonly rejectedTopologyHashes?: readonly string[];
  readonly variantLineage?: BuildingVariantLineage;
  readonly variantDiff?: BuildingVariantDiff;
  readonly aiProposal?: Record<string, unknown>;
  readonly aiTelemetry?: {
    readonly geminiInvoked: boolean;
    readonly provider: string;
    readonly modelUsed?: string;
    readonly fallbackReason?: string;
    readonly referenceImageUsedForGeometry: boolean;
  };
}

export interface BuildingMetadata {
  readonly heightAudit?: ReturnType<typeof import('../models/plan-heights').auditPlanHeights>;
  readonly siteLevels?: { readonly finishedGroundElevationMm?: number; readonly plinthFloorLevel?: number };
  readonly areaAssessment?: import('../area-requirements').AreaAssessment;
  readonly spaceStrategy?: { readonly audit?: { readonly qualityScore:number; readonly maxLivingRoomSqm:number; readonly maxLivingAspectRatio:number; readonly overlappingEntryBadges:number; readonly floatingWindowTagCount:number; readonly redValidationCount:number; readonly violations:readonly string[] }; readonly aiGuided: boolean; readonly aiModel?: string; readonly aiLatencyMs?: number; readonly aiFallbackReason?: string; readonly model?: string; readonly latencyMs?: number; readonly repairPasses: number; readonly strategySummary: string; readonly blueprint?: import('./space-strategy').AiArchitecturalBlueprint };
  readonly generationReport?: import('./multi-sheet-apartment').ApartmentGenerationReport;
  readonly bedroomBalconySchedule?: readonly {
    flatId: string | null; floorId: string; bedroomId: string; balconyId: string | null;
    accessDoorId: string | null; dimensionsMm: { width: number; depth: number } | null; areaM2: number | null;
    externalExposure: 'NOT_VERIFIED'; udcprStatus: 'NOT_VERIFIED'; geometryStatus: 'NOT_VERIFIED' | 'FAILED';
    feasibilityReason: string; alternatives: string[];
  }[];
  readonly projectId: string;
  readonly clientName?: string;
  readonly generationBrief?: BuildingGenerationBrief;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly interiorTheme?: InteriorThemeId | string;
  readonly reraAreaStatement?: ReraAreaStatement;
  readonly customAreaConfig?: CustomReraAreaConfig;
  readonly cornerWindowConfig?: CornerWindowConfig;
  readonly exteriorFacadeConfig?: ExteriorFacadeConfig;
  readonly buildingStyleId?: import('../indian-building-styles').IndianBuildingStyleId;
  readonly siteConfig?: BuildingSiteConfig;
  readonly archetypeId?: import('./stage-z3').BuildingArchetypeId;
  readonly staircaseStyleId?: import('./stage-z3').StaircaseStyleId;
  readonly structuralPreferences?: import('./stage-z3').BuildingStructuralPreferences;
  readonly exteriorEditSpec?: import('./stage-z3').ExteriorInstructionSpec;
}

export interface ArchitecturalScoreDeduction {
  readonly id: string;
  readonly label: string;
  readonly points: number;
}

export interface ArchitecturalScoreCap {
  readonly id: string;
  readonly label: string;
  readonly maxScore: number;
  readonly applied: boolean;
  readonly beforeScore: number;
  readonly afterScore: number;
}

export interface ArchitecturalScoreBreakdown {
  readonly pillarSubtotal: number;
  readonly deductions: readonly ArchitecturalScoreDeduction[];
  readonly capsApplied: readonly ArchitecturalScoreCap[];
  readonly finalScore: number;
  readonly grade: 'A+' | 'A' | 'B' | 'C' | 'F';
  readonly ruleVersion: number;
  readonly assessmentRevision?: number;
  readonly geometryHash?: string;
}

export interface ArchitecturalQualityPillar {
  readonly id: 'spatial_logic' | 'proportions' | 'ventilation_ducts' | 'code_structure_egress' | 'furnishing_alignment';
  readonly label: string;
  readonly score: number;
  readonly maxScore: number;
  readonly details: readonly string[];
}

export interface ArchitecturalQualityScorecard {
  readonly totalScore: number;
  readonly grade: 'A+' | 'A' | 'B' | 'C' | 'F';
  readonly pillars: readonly ArchitecturalQualityPillar[];
  readonly issues: readonly string[];
  readonly strengths: readonly string[];
  readonly breakdown?: ArchitecturalScoreBreakdown;
}

/** The root building entity — source of truth for all plan data. */
export interface CanonicalConsultantDrawingPack {
  readonly schemaVersion: '1.0';
  readonly generatedStandard: 'IS_456_2000_IS_13920_2016_IS_1893_2016';
  readonly seismicSummary: {
    readonly seismicZone: string;
    readonly minConcreteGrade: string;
    readonly ductileSteelGrade: string;
    readonly minStirrupDiaMm: number;
    readonly hookAngleDeg: 135;
  };
  readonly centerlineAndFootingSheet: {
    readonly xGridMm: readonly number[];
    readonly yGridMm: readonly number[];
    readonly sbcKnM2: number;
    readonly septicOrWaterTankMinClearanceMm: 500;
    readonly rows: readonly Record<string, unknown>[];
  };
  readonly plinthAndFloorBeamSheet: {
    readonly totalBeams: number;
    readonly secondaryPlinthCount: number;
    readonly ptBeamCount: number;
    readonly ptSummary?: Record<string, unknown>;
    readonly rows: readonly Record<string, unknown>[];
  };
  readonly slabAndStaircaseSheet: {
    readonly totalPanels: number;
    readonly staircaseZBeam: Record<string, unknown>;
    readonly foldedStaircase: Record<string, unknown>;
    readonly floatingColumns: readonly Record<string, unknown>[];
    readonly rows: readonly Record<string, unknown>[];
  };
  readonly jointsAndGeneralNotesSheet: {
    readonly coverTable: readonly Record<string, unknown>[];
    readonly deshutteringSchedule: readonly Record<string, unknown>[];
    readonly lapAndDevelopmentLengths: Record<string, unknown>;
    readonly generalNotes: readonly string[];
  };
}

/**
 * Structural design synced 1:1 to the architecture (Part 2). Exposed for BIM,
 * MEP and visualisation consumers; regenerated whenever
 * `architectureGeometryHash` changes. Preliminary — professional review required.
 */
export interface CanonicalStructuralDesign {
  readonly architectureGeometryHash: string;
  readonly revisionId?: string;
  readonly structuralStoryCount: number;
  readonly activeBuildingStructuralLevelCount: number;
  readonly storyCountDelta: number;
  readonly concreteGrade: string;
  readonly steelGrade: string;
  readonly seismicZone: string;
  readonly score: number;
  readonly maxMemberDc: number;
  readonly maxDriftRatio: number;
  readonly columns: readonly { readonly id: string; readonly tag: string; readonly storyIndex: number; readonly xMm: number; readonly yMm: number; readonly widthMm: number; readonly depthMm: number; readonly orientationDeg?: number; readonly topElevationMm: number; readonly heightMm: number }[];
  readonly beams: readonly { readonly id: string; readonly storyIndex: number; readonly startMm: readonly [number, number]; readonly endMm: readonly [number, number]; readonly widthMm: number; readonly depthMm: number; readonly topElevationMm: number }[];
  readonly shearWalls: readonly { readonly id: string; readonly storyIndex: number; readonly startMm: readonly [number, number]; readonly endMm: readonly [number, number]; readonly thicknessMm: number; readonly baseElevationMm: number; readonly heightMm: number }[];
  readonly foundations: {
    readonly type: 'pad_footing' | 'combined_strap' | 'mat_raft' | 'bored_pile_cap' | 'piled_raft_cprf';
    readonly footingProfile?: 'stepped' | 'uniform' | 'sloped';
    readonly sbcKnM2: number;
    readonly anchorElevationMm: number;
    readonly uniformPccBottomElevationMm?: number;
    readonly uniformPccTopElevationMm?: number;
    readonly plinthBeamTopElevationMm?: number;
    readonly footingBottomVarianceMm?: number;
    readonly items: readonly {
      readonly tag: string;
      readonly kind: string;
      readonly footingProfile?: 'stepped' | 'uniform' | 'sloped';
      readonly centreMm: readonly [number, number];
      readonly lengthMm: number;
      readonly widthMm: number;
      readonly depthMm: number;
      readonly orientationDeg?: number;
      readonly pccBottomElevationMm?: number;
      readonly pccTopElevationMm?: number;
      readonly baseBottomElevationMm?: number;
      readonly baseTopElevationMm?: number;
      readonly baseDepthMm?: number;
      readonly pedestalLengthMm?: number;
      readonly pedestalWidthMm?: number;
      readonly pedestalDepthMm?: number;
      readonly pedestalTopElevationMm?: number;
      readonly columnWidthMm?: number;
      readonly columnDepthMm?: number;
      readonly status: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
    }[];
    readonly raft?: { readonly footprintMm?: [number, number][][][]; readonly tag: string; readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly thicknessMm: number; readonly bottomElevationMm?: number; readonly pccBottomElevationMm?: number };
    readonly piles: readonly { readonly tag: string; readonly xMm: number; readonly yMm: number; readonly diameterMm: number; readonly lengthMm: number }[];
    readonly tieBeams: readonly { readonly tag: string; readonly kind?: 'PLINTH_TIE' | 'GRADE_BEAM' | 'STRAP'; readonly startMm: readonly [number, number]; readonly endMm: readonly [number, number]; readonly widthMm: number; readonly depthMm: number; readonly topElevationMm?: number }[];
  };
  readonly bwicSleeves?: readonly {
    readonly sleeveId: string;
    readonly storyName: string;
    readonly hostMemberId: string;
    readonly sourceSegmentId: string;
    readonly discipline: string;
    readonly diameterMm: number;
    readonly distanceFromSupportMm: number;
    readonly minRequiredMm: number;
    readonly status: 'APPROVED' | 'REROUTE_REQUIRED';
    readonly openingGlobalId?: string;
  }[];
  readonly bwicConfiningStirrups?: readonly {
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
  }[];
  readonly consultantDrawingPack?: CanonicalConsultantDrawingPack;
  readonly professionalReviewRequired: true;
}

export interface Building {
  /** Part 2 structural frame, foundations and design summary synced to this building. */
  readonly structuralDesign?: CanonicalStructuralDesign;
  readonly mep?: CanonicalMepSystems;
  /** Phase 3 coordinated electrical / plumbing / ceiling / fire / cantilever plan. */
  readonly mepEngineering?: import('../mep/mep-engineering-plan').CoordinatedMepEngineeringPlan;
  readonly complianceRating?: {
    readonly score: number;
    readonly passed: boolean;
    readonly redConflictCount: number;
    readonly hardRejected?: boolean;
    readonly attemptCount?: number;
  };
  readonly qualityScore?: ArchitecturalQualityScorecard;
  readonly regulatoryContext?: RegulatoryContextInput;
  readonly id: string;
  readonly projectId: string;
  readonly name: string;
  readonly site: Site;
  readonly floors: readonly Floor[];
  readonly metadata: BuildingMetadata;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly beams?: readonly StructuralBeam[];
  readonly canonicalStaircases?: readonly CanonicalStaircase[];
  readonly furniture?: readonly CanonicalFurnitureItem[];
  readonly plancraftDsl?: PlancraftDslOutput;
}

// ─── Project ────────────────────────────────────────────────────────────────

/** A user project containing one or more buildings. */
export interface Project {
  readonly id: string;
  readonly userId: string;
  readonly organizationId?: string;
  readonly name: string;
  readonly description?: string;
  readonly clientName?: string;
  readonly generationBrief?: BuildingGenerationBrief;
  readonly status: ProjectStatus;
  readonly buildings: readonly Building[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─── Versioning ─────────────────────────────────────────────────────────────

/** A snapshot of a building at a point in time. */
export interface PlanVersion {
  readonly id: string;
  readonly buildingId: string;
  readonly versionNumber: number;
  readonly snapshot: Building;
  readonly changeDescription: string;
  readonly changeSource: ChangeSource;
  readonly createdAt: string;
  readonly createdBy: string;
}
