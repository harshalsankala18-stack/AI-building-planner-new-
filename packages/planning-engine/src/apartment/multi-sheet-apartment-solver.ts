import { coordinateOutdoorEdges, coordinateStiltFrame, crossingEnds } from './coordinated-frame';
import { parkingGoals, rearServices, stiltRows, perimeterParking, stiltOnlySite } from './stilt-layout';
import { measuredSchedule } from './efficiency';
import { apartmentBudgetFailure, withAreaAssessment } from '../area-assessment';
import { exactFamily, isMeasuredFamily, multiExactFamily, sideCoreWalls, singleApartmentOptions, type ExactPlate } from './exact-apartment';
import { multiApartmentOptions, matchesAllBays, sharedCoreWalls } from './exact-multi-apartment';
import { exactFlexibleWingShape, exactWingShape, reserveWingDucts, steppedProfile } from './exact-wing-plate';
import { compactMeasuredRooms, hasCompactAccess } from './compact-measured-rooms';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { AreaFraction, SQUARE_FOOT, areaRequirements, normalizeAreaConfig, MM2_PER_SQ_FT } from '@ai-floor-planner/core';
import polygonClipping from 'polygon-clipping';
import { solveSerpentineFloor } from './serpentine-wing-floor';
import { refitRectangularWingBays } from './rectangular-wing-bays';
import { evaluateUDCPRCompliance } from '../validator/udcpr-engine';
import { auditWingPlan } from './wing-plan-audit';
import { solveTriangleFloor } from './triangle-wing-floor';
import { planInteriorAccess } from './interior-access';
import { solveCrescentFloor } from './crescent-floor';
import { solveTriwingFloor, alignWingServiceLevel } from './wing-frame-floor';
import { fitRadialApartments } from './radial-apartment-floor';
import { alignGalleryProjections } from './aligned-galleries';
import { exposePublicZoneForSeparateDining } from './bedroom-frontage';
import { recessLivingBalconies } from './recess-living-balcony';
import {
  widenNarrowDiningBalconyForExposure,
  repairSubMinimumUnitRooms,
  relocateOversizedExteriorPoojaToAlcove,
  widenSharedLightwell,
  carveLivingOtsCourtFromOversizedBedroom,
  carveCourtyardIntoOversizedLiving,
  lightSingleStemBedrooms,
} from './room-minimum-repair';
import { insertInterflatCourt, ensureBathroomPlumbingShafts, refitRoomBoundaries } from './interflat-court';
import { curveBalconies } from './balcony-curves';
import { mapWingFloor } from './map-wing-floor';
import { sizeResidentialOpenings, squarePrivateEntrances, sanitizeAndClampOpeningsToHostWalls } from './residential-openings';
import { applyRoomProgram } from './room-program';
import { interpretArchitecturalPlacement } from '../interpretation/architectural-placement.js';
import { coordinateArchitecturalStairs } from '../pipeline/architectural-connections.js';
import { withMepEngineering } from '../mep/mep-synthesizer.js';
import { auditBuildingServiceRoutes } from '../mep/washroom-ducts';
import { bedroomBalconySchedule } from './bedroom-balcony-audit.js';
import { createGenerationReport } from './generation-report';
import type { GenerateConceptsResult } from '../topology/generative-topology-engine';
import {
  architecturalSpaceRole,
  withArchitecturalElements,
  parseMixedUnitProgram,
  mixedUnitSpecs,
  apartmentEnvelope,
  requireAreaFeasibility,
  butterflyWingPlate,
} from '@ai-floor-planner/core';
import {
  isValidPolygon,
  occupiedFloorPlate,
  orientedDimensions,
  resolveKeepOutAndWallFlushColumns,
  structuralPlates,
} from '@ai-floor-planner/geometry-engine';
import { scoreArchitecturalPlan } from '@ai-floor-planner/constraint-engine';
/**
 * Multi-Sheet Apartment Project Engine (Phase 1C).
 *
 * Generates all 6 coordinated 2D Architectural Plan Sheets for an Indian Residential
 * Apartment project (G+N, S+N, B+S+N):
 * - Sheet 1: SITE_PLAN (100% Plot Allotment with Site Amenities, Delta = 0.000 mm²)
 * - Sheet 2: STILT_PARKING_PLAN (Stilt Parking, Locked Core & Amenities, Delta = 0.000 mm²)
 * - Sheet 3: TYPICAL_FLOOR_PLAN (space-filling-snapper.ts, Delta = 0.000 mm²)
 * - Sheet 4: REFUGE_FLOOR_PLAN (Statutory Fire Refuge Terrace when height > 24m, Delta = 0.000 mm²)
 * - Sheet 5: TERRACE_PLAN (100% Rooftop Services & Amenity Allotment, Delta = 0.000 mm²)
 * - Sheet 6: AREA_SCHEDULE_SHEET (UDCPR / NBC FSI, RERA Carpet & Parking Schedule)
 *
 * Core Invariant: Every geometric sheet satisfies Planar Conservation:
 *   Delta = |Gross Envelope/Plot Area - Sum(Accounted Component Polygons)| = 0.000 mm²
 */

import { interpretArchitecturalIntent } from '../topology/architectural-intent';
import { computeReraAreaStatement } from '../rera-area-engine';
import { computeParkingEngineeringSummary } from './parking-engineering';
import {
  type MultiSheetApartmentConfig,
  type MultiSheetApartmentResult,
  type CoordinatedApartmentSheet,
  type ApartmentProjectSchedule,
  type AreaTargetDiagnostic,
  type AreaTargetScope,
  type SheetLedgerAudit,
  type FlatScheduleItem,
  type ParkingSchedule,
  type Building,
  type Floor,
  type Room,
  type Wall,
  type Door,
  type Window,
  type Column,
  type Site,
  type SiteZone,
  type Point,
  type Polygon,
  type ApartmentBhkType,
  type BuildingShape,
  type BuildingMassingShape,
  type BuildingSiteConfig,
  isMatchingMassing,
  mapBuildingShapeToMassingShape,
  mapMassingShapeToBuildingShape,
  RoomType,
  DoorType,
  SwingDirection,
  WindowType,
  ColumnShape,
  Direction,
  PlotShape,
  createDynamicApartmentManifest,
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  DEFAULT_SOCIETY_AMENITIES,
  DEFAULT_PARKING_CONFIG,
  getIndianBuildingStyleById,
  indianStyleToFacadeConfig,
  isPhysicalBoundary,
} from '@ai-floor-planner/core';
import { repairApartmentPlan, healFloorGeometryForCompliance } from '../repair/apartment-error-repair';
import { populateCanonicalFurniture } from '../plancraft/auto-furnish-apartment.js';
import {
  generateApartmentWalls,
  openingFitsApartmentWall,
  measureApartmentAreaLedger, measureOccupiedFootprint,
  polygonArea,
  polygonBoundingBox,
  polygonIntersectionArea,
  polygonSignedArea,
  orientedRectangle,
  hardeningOverlapArea,
  columnFootprint,
  wallToPolygon,
  uncoveredResidentialOverlap,
  deriveUnifiedStructuralFrame,
  supportsColumn,
  supportsBeam,
  buildFloorKeepOutZones,
  columnIntrudesZone,
} from '@ai-floor-planner/geometry-engine';
import {
  solveOrthogonalSpaceFillingApartment,
  partitionMacroFootprint,
  createConnectingDoor,
  snap10,
  macroCorridorBoxes,
  macroLobbyBoxes,
  type Box2D,
  type MacroPartition,
  ROOM_SLICING_ARCHETYPES,
  type RoomSlicingArchetypeId,
} from '../interpretation/space-filling-snapper';
import { selectProductionTopology, type SelectedTopology } from '../topology/production-bridge';
import { BUILDING_MASSING_SHAPES, BHK_BAY_WEIGHTS, FLAT_BOUNDS, requiredCoreBandWidth } from '../topology/topology-families';
import { allowsCruciformArms, sizeCruciformPlate } from '../topology/cruciform-partition';
import { assembleStructureFromPartition } from '../topology/plan-assembler';
import type { ApartmentPlanStructure } from '../interpretation/apartment-plan';
import { validateAndRepairBuildingGeometry } from '../validator/geometry-validator';
import {
  evaluateArchitecturalComplianceScore,
  type ArchitecturalComplianceReport,
} from '../compliance/architectural-compliance-score';

// ─── Stack Parameters & Height Solver ────────────────────────────────────────

export interface BuildingStackParameters {
  readonly floorToFloorHeightMm: number;
  readonly stiltHeightMm: number;
  readonly basementHeightMm: number;
  readonly totalBuildingHeightMm: number;
  readonly hasStilt: boolean;
  readonly hasBasement: boolean;
  readonly minStaircases: number;
  readonly minLifts: number;
  readonly isHighRiseFireRegulated: boolean; // > 15m (NBC / Fire Act)
  readonly requiresRefugeFloor: boolean; // > 24m (NBC 2016 Part 4 / UDCPR)
  readonly refugeFloorLevels: readonly number[];
}

export function computeBuildingStackParameters(config: MultiSheetApartmentConfig): BuildingStackParameters {
  const selectedStyle = getIndianBuildingStyleById(config.buildingStyleId ?? config.siteConfig?.buildingStyleId);
  const floorToFloorHeightMm = config.floorToFloorHeightMm ?? selectedStyle?.floorToFloorMm ?? 3000;
  const parkingCfg = config.parkingConfig ?? config.siteConfig?.parkingConfig;
  const isStack =
    config.parkingMode === 'MECHANICAL_STACK' ||
    parkingCfg?.systemType === 'hydraulic_stack' ||
    parkingCfg?.systemType === 'puzzle_lift_slide';
  const stackMinHeight =
    parkingCfg?.systemType === 'puzzle_lift_slide'
      ? parkingCfg?.stackLevels === 3
        ? 6200
        : 4800
      : parkingCfg?.systemType === 'hydraulic_stack'
        ? parkingCfg?.stackLevels === 3
          ? 5800
          : 4500
        : isStack
          ? 4500
          : 3000;
  // The parking wizard carries a legacy height estimate. When the user
  // specifies a conventional stilt storey, test that actual rise. Raising it
  // here could conceal a failed soffit check and change the whole building.
  const useRequestedRise = config.structuralLayoutMode === 'PROVISIONAL_EXISTING_PROFILE' &&
    config.parkingMode === 'STILT_ONLY' && config.verticalStackType === 'STILT_PLUS_N' &&
    (!parkingCfg || parkingCfg.systemType === 'standard_stilt') && config.stiltHeightMm != null;
  const stiltHeightMm = useRequestedRise ? config.stiltHeightMm! :
    Math.max(config.stiltHeightMm ?? 0, parkingCfg?.clearParkingHeightMm ?? 0, stackMinHeight);
  const basementHeightMm = config.basementHeightMm ?? 3300;

  const hasStilt = config.verticalStackType === 'STILT_PLUS_N' || config.verticalStackType === 'BASEMENT_STILT_PLUS_N';
  const hasBasement =
    config.verticalStackType === 'BASEMENT_STILT_PLUS_N' ||
    (parkingCfg?.basementLevels ?? 0) > 0 ||
    parkingCfg?.systemType === 'underground_basement';

  const baseHeight = hasStilt ? stiltHeightMm : 0;
  const totalBuildingHeightMm = baseHeight + config.numTypicalFloors * floorToFloorHeightMm;

  // Height-based NBC & Fire Rules:
  // <= 15m: min 1 stair (1000-1200mm flight) + 1 lift
  // > 15m: mandatory 2 stairs (Main + Fire Escape) + 2 lifts (Passenger + Fire/Stretcher)
  // > 24m: mandatory Refuge Floor at first floor above 24m and every 7th floor thereafter
  const isHighRiseFireRegulated = totalBuildingHeightMm > 15000;
  const minStaircases = isHighRiseFireRegulated ? 2 : 1;
  const minLifts = isHighRiseFireRegulated ? 2 : 1;

  const requiresRefugeFloor = totalBuildingHeightMm > 24000;
  const refugeFloorLevels: number[] = [];
  if (requiresRefugeFloor) {
    // Find first typical floor slab above 24000 mm
    for (let fl = 1; fl <= config.numTypicalFloors; fl++) {
      const slabHeight = baseHeight + fl * floorToFloorHeightMm;
      if (slabHeight > 24000) {
        if (refugeFloorLevels.length === 0) {
          refugeFloorLevels.push(fl);
        } else {
          const last = refugeFloorLevels[refugeFloorLevels.length - 1]!;
          if (fl - last === 7) {
            refugeFloorLevels.push(fl);
          }
        }
      }
    }
  }

  return {
    floorToFloorHeightMm,
    stiltHeightMm,
    basementHeightMm,
    totalBuildingHeightMm,
    hasStilt,
    hasBasement,
    minStaircases,
    minLifts,
    isHighRiseFireRegulated,
    requiresRefugeFloor,
    refugeFloorLevels,
  };
}

// ─── Helper: Create Canonical Room from Rectangular Box ──────────────────────

function createBoxRoom(params: {
  id: string;
  name: string;
  type: RoomType;
  box: Box2D;
  floorId: string;
  spaceUse?: 'UNIT' | 'COMMON' | 'CORE' | 'SERVICE' | 'OUTDOOR' | 'VOID';
  planningZone?: 'PUBLIC' | 'PRIVATE' | 'SERVICE' | 'OUTDOOR';
  unitId?: string;
  tags?: string[];
  architecturalRole?: Room['architecturalRole'];
}): Room {
  const boundary: Polygon = {
    points: [
      { x: params.box.x, y: params.box.y },
      { x: params.box.x + params.box.w, y: params.box.y },
      { x: params.box.x + params.box.w, y: params.box.y + params.box.h },
      { x: params.box.x, y: params.box.y + params.box.h },
    ],
  };

  const result: Room = {
    id: params.id,
    name: params.name,
    type: params.type,
    floorId: params.floorId,
    boundary,
    x: params.box.x,
    y: params.box.y,
    width: params.box.w,
    height: params.box.h,
    rotation: 0,
    area: params.box.w * params.box.h,
    priority: 1,
    tags: params.tags ?? [],
    adjacencyRequirements: [],
    daylightRequirement: 'medium' as never,
    privacyRequirement: 'medium' as never,
    ventilationRequired: true,
    isFixed: !params.unitId,
    spaceUse: params.spaceUse,
    planningZone: params.planningZone,
    unitId: params.unitId,
  };
  const role = params.architecturalRole ?? architecturalSpaceRole(result);
  return { ...result, architecturalRole: role, ...(role === 'OPEN_TO_SKY_VOID' ? { openToSky: true, spaceUse: 'VOID' as const } : {}) };
}

const roomToBox = (r: Room) => ({ id: r.id, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });

function rectPolygon(x: number, y: number, w: number, h: number): Polygon {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

// ─── Sheet 1 Solver: SITE_PLAN (100% Plot Allotment) ─────────────────────────

export interface SitePlanSheetResult {
  readonly site: Site;
  readonly siteZones: readonly SiteZone[];
  readonly audit: SheetLedgerAudit;
}

export function solveSitePlanSheet(
  config: MultiSheetApartmentConfig,
  envelope: Box2D,
  measuredFootprint?: Polygon,
  entranceAxis?: number,
): SitePlanSheetResult {
  const plotW = config.plotWidthMm;
  const plotD = config.plotDepthMm;
  const plotArea = plotW * plotD;

  const siteZones: SiteZone[] = [];

  if (config.lotAllotmentMode === 'FULL_LOT_100_PERCENT') {
    // 100% Full Lot Mode: Building plinth occupies the entire plot
    siteZones.push({
      id: 'site_zone_bldg_plinth',
      kind: 'future_expansion',
      name: 'Building Plinth Footprint (100% Lot)',
      boundary: rectPolygon(0, 0, plotW, plotD),
      area: plotArea,
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
  } else {
    // STATUTORY_SETBACK_100_PERCENT Mode:
    // Partition plot into Plinth + 4 marginal setback bands that sum identically to plotArea:
    // 1. Rear Yard: [0, 0, plotW, envelope.y]
    // 2. Front Yard: [0, envelope.y + envelope.h, plotW, plotD - (envelope.y + envelope.h)]
    // 3. Left Side Yard: [0, envelope.y, envelope.x, envelope.h]
    // 4. Right Side Yard: [envelope.x + envelope.w, envelope.y, plotW - (envelope.x + envelope.w), envelope.h]
    // 5. Plinth: [envelope.x, envelope.y, envelope.w, envelope.h]

    const bldgX = envelope.x;
    const bldgY = envelope.y;
    const bldgW = envelope.w;
    const bldgH = envelope.h;

    const rearH = bldgY;
    const frontH = plotD - (bldgY + bldgH);
    const leftW = bldgX;
    const rightW = plotW - (bldgX + bldgW);

    // 1. Building Plinth
    siteZones.push({
      id: 'site_zone_bldg_plinth',
      kind: 'future_expansion',
      name: 'Residential Apartment Tower Footprint',
      boundary: rectPolygon(bldgX, bldgY, bldgW, bldgH),
      area: bldgW * bldgH,
      accessLinks: ['driveway_fire_tender'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });

    // 2. Front Yard Band: [0, bldgY + bldgH, plotW, frontH]
    // Vehicular Roadway Network:
    // Security Cabin (2400 x 2400 mm) + MAIN ENTRY GATE (IN - 4500 mm) + Continuous 6000mm Driveway
    // Surface Visitor Parking & EV Charging + MAIN EXIT GATE (OUT - 4500 mm)
    const frontY = bldgY + bldgH;
    let curX = 0;

    // Security Cabin (2400 x 2400 mm) at road entrance edge
    const secW = 2400;
    const secH = Math.min(2400, frontH);
    siteZones.push({
      id: 'site_zone_sec_cabin',
      kind: 'service',
      name: 'SECURITY CABIN (2400 x 2400 mm)',
      boundary: rectPolygon(curX, frontY, secW, secH),
      area: secW * secH,
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    if (frontH > secH) {
      siteZones.push({
        id: 'site_zone_sec_apron',
        kind: 'pedestrian_circulation',
        name: 'Security Gate Paved Apron',
        boundary: rectPolygon(curX, frontY + secH, secW, frontH - secH),
        area: secW * (frontH - secH),
        accessLinks: ['road_main'],
        source: 'GENERATED',
        reviewStatus: 'REVIEWED',
      });
    }
    curX += secW;

    // MAIN ENTRY GATE (IN - 4500 mm)
    const entryGateW = 4500;
    siteZones.push({
      id: 'site_zone_main_entry_gate',
      kind: 'vehicle_circulation',
      ...(Math.min(entryGateW, frontH) >= 3000 ? { regulatoryUse: 'DRIVEWAY' as const } : {}),
      name: 'MAIN ENTRY GATE (IN - 4500 mm)',
      boundary: rectPolygon(curX, frontY, entryGateW, frontH),
      area: entryGateW * frontH,
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    curX += entryGateW;

    // Ingress Driveway Paved Apron to complete 6000mm Ingress Corridor
    const ingressApronW = 1500;
    siteZones.push({
      id: 'site_zone_ingress_driveway',
      kind: 'vehicle_circulation',
      name: '6000mm Two-Way Paved Ingress Driveway to Stilt Parking',
      boundary: rectPolygon(curX, frontY, ingressApronW, frontH),
      area: ingressApronW * frontH,
      accessLinks: ['driveway_fire_tender'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    curX += ingressApronW;

    // Egress corridor total width: 1500mm transition + 4500mm exit gate = 6000mm
    const exitGateW = 4500;
    const egressApronW = 1500;
    const egressTotalW = exitGateW + egressApronW;
    const remainingMiddleW = Math.max(0, plotW - curX - egressTotalW);

    // Surface Visitor Parking in middle
    if (remainingMiddleW > 0) {
      const markSurfaceStalls = config.parkingMode !== 'STILT_ONLY' && config.verticalStackType === 'G_PLUS_N';
      if (frontH >= 5000) {
        const carBayW = 2500;
        const carBayD = 5000;
        const carBayCount = Math.min(4, Math.floor(remainingMiddleW / carBayW));
        const totalCarW = carBayCount * carBayW;
        for (let c = 0; c < carBayCount; c++) {
          siteZones.push({
            id: `site_zone_vis_car_${c + 1}`,
            kind: 'parking',
            ...(markSurfaceStalls ? { regulatoryUse: 'CAR_STALL' as const } : {}),
            name: `${markSurfaceStalls ? `C-0${c + 1} ` : ''}Surface Visitor Car Bay V-0${c + 1} (2.5x5.0m)`,
            boundary: rectPolygon(curX + c * carBayW, frontY, carBayW, carBayD),
            area: carBayW * carBayD,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
        if (totalCarW > 0 && frontH > carBayD) {
          siteZones.push({
            id: 'site_zone_vis_car_apron',
            kind: 'vehicle_circulation',
            name: 'Surface Parking Paved Apron',
            boundary: rectPolygon(curX, frontY + carBayD, totalCarW, frontH - carBayD),
            area: totalCarW * (frontH - carBayD),
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
        const remAfterCars = remainingMiddleW - totalCarW;
        if (remAfterCars > 0) {
          siteZones.push({
            id: 'site_zone_ev_charging',
            kind: 'parking',
            name: 'Dedicated EV Charging Bay & Paved Forecourt',
            boundary: rectPolygon(curX + totalCarW, frontY, remAfterCars, frontH),
            area: remAfterCars * frontH,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
      } else if (markSurfaceStalls && frontH >= 2500 && remainingMiddleW >= 5000) {
        const carBayW = 5000;
        const carBayD = 2500;
        const carBayCount = Math.min(4, Math.floor(remainingMiddleW / carBayW));
        const totalCarW = carBayCount * carBayW;
        for (let c = 0; c < carBayCount; c++) {
          siteZones.push({
            id: `site_zone_vis_car_${c + 1}`,
            kind: 'parking',
            regulatoryUse: 'CAR_STALL',
            name: `C-0${c + 1} Surface Parallel Car Bay (5.0x2.5m)`,
            boundary: rectPolygon(curX + c * carBayW, frontY, carBayW, carBayD),
            area: carBayW * carBayD,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
        if (totalCarW > 0 && frontH > carBayD) {
          siteZones.push({
            id: 'site_zone_vis_car_apron',
            kind: 'vehicle_circulation',
            name: 'Surface Parallel Parking Paved Apron',
            boundary: rectPolygon(curX, frontY + carBayD, totalCarW, frontH - carBayD),
            area: totalCarW * (frontH - carBayD),
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
        const remAfterCars = remainingMiddleW - totalCarW;
        if (remAfterCars > 0) {
          siteZones.push({
            id: 'site_zone_ev_charging',
            kind: 'parking',
            name: 'Dedicated EV Charging Bay & Paved Forecourt',
            boundary: rectPolygon(curX + totalCarW, frontY, remAfterCars, frontH),
            area: remAfterCars * frontH,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
      } else {
        const carBayW = 2500;
        const carBayCount = Math.min(3, Math.floor(remainingMiddleW / carBayW));
        const totalCarW = carBayCount * carBayW;
        for (let c = 0; c < carBayCount; c++) {
          siteZones.push({
            id: `site_zone_vis_car_${c + 1}`,
            kind: 'parking',
            name: `Surface Visitor Car Bay V-0${c + 1} (2.5x5.0m)`,
            boundary: rectPolygon(curX + c * carBayW, frontY, carBayW, frontH),
            area: carBayW * frontH,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
        const remAfterCars = remainingMiddleW - totalCarW;
        if (remAfterCars > 0) {
          siteZones.push({
            id: 'site_zone_ev_charging',
            kind: 'parking',
            name: 'Dedicated EV Charging Bay & Paved Forecourt',
            boundary: rectPolygon(curX + totalCarW, frontY, remAfterCars, frontH),
            area: remAfterCars * frontH,
            accessLinks: ['driveway_fire_tender'],
            source: 'GENERATED',
            reviewStatus: 'REVIEWED',
          });
        }
      }
      curX += remainingMiddleW;
    }

    // Egress Driveway Paved Apron
    siteZones.push({
      id: 'site_zone_egress_driveway',
      kind: 'vehicle_circulation',
      name: '6000mm Two-Way Paved Egress Driveway from Stilt Parking',
      boundary: rectPolygon(curX, frontY, egressApronW, frontH),
      area: egressApronW * frontH,
      accessLinks: ['driveway_fire_tender'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    curX += egressApronW;

    // MAIN EXIT GATE (OUT - 4500 mm)
    const finalExitW = plotW - curX;
    siteZones.push({
      id: 'site_zone_main_exit_gate',
      kind: 'vehicle_circulation',
      ...(Math.min(finalExitW, frontH) >= 3000 ? { regulatoryUse: 'DRIVEWAY' as const } : {}),
      name: 'MAIN EXIT GATE (OUT - 4500 mm)',
      boundary: rectPolygon(curX, frontY, finalExitW, frontH),
      area: finalExitW * frontH,
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });

    // 3. Rear Yard Band: [0, 0, plotW, rearH]
    // Sliced orthogonally into Site MEP Services & Continuous Rear Driveway Loop
    let rearX = 0;
    const { dgW, ugwtW, stpW, owcW, rwhW } = rearServices;
    siteZones.push({
      id: 'site_zone_dg_yard',
      kind: 'service',
      name: 'Acoustic Transformer & DG Yard (5x3m)',
      boundary: rectPolygon(rearX, 0, dgW, rearH),
      area: dgW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    rearX += dgW;

    siteZones.push({
      id: 'site_zone_ugwt_pump',
      kind: 'service',
      name: 'Underground Water Tank & Pump Room (UGWT)',
      boundary: rectPolygon(rearX, 0, ugwtW, rearH),
      area: ugwtW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    rearX += ugwtW;

    siteZones.push({
      id: 'site_zone_stp_plant',
      kind: 'service',
      name: 'Sewage Treatment Plant (STP)',
      boundary: rectPolygon(rearX, 0, stpW, rearH),
      area: stpW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    rearX += stpW;

    siteZones.push({
      id: 'site_zone_owc_waste',
      kind: 'service',
      name: 'Organic Waste Composter Yard (OWC)',
      boundary: rectPolygon(rearX, 0, owcW, rearH),
      area: owcW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    rearX += owcW;

    siteZones.push({
      id: 'site_zone_rwh_pits',
      kind: 'service',
      name: 'Rainwater Harvesting Recharge Pits',
      boundary: rectPolygon(rearX, 0, rwhW, rearH),
      area: rwhW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
    rearX += rwhW;

    const remRearW = plotW - rearX;
    siteZones.push({
      id: 'site_zone_rear_service_road',
      kind: 'vehicle_circulation',
      ...(Math.min(remRearW, rearH) >= 3000 ? { regulatoryUse: 'DRIVEWAY' as const } : {}),
      name: 'Rear Service Driveway & Manifold Access Loop',
      boundary: rectPolygon(rearX, 0, remRearW, rearH),
      area: remRearW * rearH,
      accessLinks: ['driveway_service'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });

    // 4. Right Side Yard Band: [bldgX + bldgW, bldgY, rightW, bldgH]
    // 10% Statutory ROS Landscaped Garden as a single consolidated park zone on ONE side (East side)
    const rightX = bldgX + bldgW;
    siteZones.push({
      id: 'site_zone_statutory_ros_garden',
      kind: 'garden',
      name: '10% Statutory ROS Landscaped Garden & Central Park (A-SITE-LAND)',
      boundary: rectPolygon(rightX, bldgY, rightW, bldgH),
      area: rightW * bldgH,
      accessLinks: ['walkway_pedestrian'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });

    // 5. Left Side Yard Band: [0, bldgY, leftW, bldgH]
    // Continuous 6000mm Two-Way Paved Vehicular Driveway Loop into Under-Building Ground Stilt Parking
    siteZones.push({
      id: 'site_zone_west_fire_driveway',
      kind: 'vehicle_circulation',
      ...(Math.min(leftW, bldgH) >= 3000 ? { regulatoryUse: 'DRIVEWAY' as const } : {}),
      name: 'Continuous 6000mm Two-Way Paved Vehicular Driveway Loop into Ground Stilt Parking',
      boundary: rectPolygon(0, bldgY, leftW, bldgH),
      area: leftW * bldgH,
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
  }

  if (measuredFootprint) {
    const withAisles = perimeterParking(config,envelope);
    stiltOnlySite(siteZones,config,envelope,rectPolygon,withAisles,entranceAxis);
    const index = siteZones.findIndex(z=>z.id==='site_zone_bldg_plinth');
    const old = siteZones[index]!;
    const ring = (polygon:Polygon) => polygon.points.map(({x,y}):[number,number]=>[x,y]);
    const courts = polygonClipping.difference([ring(old.boundary)],[ring(measuredFootprint)]);
    siteZones[index] = { ...old,boundary:measuredFootprint,area:polygonArea(measuredFootprint),reviewStatus:'UNREVIEWED' };
    for (const [i,rings] of courts.entries()) {
      const boundary:Polygon = {points:rings[0]!.slice(0,-1).map(([x,y])=>({x,y}))};
      const apron = withAisles && boundary.points.some(p=>p.x===envelope.x || p.x===envelope.x+envelope.w);
      siteZones.push({ id:'site_zone_recess_'+i, boundary,area:polygonArea(boundary),
        name:apron?'Open side apron':'Exterior court', kind:apron?'vehicle_circulation':'setback',
        accessLinks:[],source:'GENERATED',reviewStatus:'UNREVIEWED' });
    }
  }
  // Exact Planar Conservation Ledger Check for Site Plan
  const accountedArea = siteZones.reduce((sum, z) => sum + z.area, 0);
  const delta = plotArea - accountedArea;

  const audit: SheetLedgerAudit = {
    sheetId: 'sheet_01_site_plan',
    sheetName: 'Sheet 01: Site Layout & Landscape Plan',
    grossAreaMm2: plotArea,
    accountedAreaMm2: accountedArea,
    deltaMm2: delta,
    unassignedMm2: 0,
    isPlanarConserved: Math.abs(delta) < 0.001,
  };

  const roadFacingSide = config.roadAccessSides?.[0] ?? Direction.South;
  const alignedGates=entranceAxis!==undefined && perimeterParking(config,envelope);
  const site: Site = {
    id: 'project_site',
    plotBoundary: rectPolygon(0, 0, plotW, plotD),
    plotWidth: plotW,
    plotDepth: plotD,
    plotArea,
    plotShape: PlotShape.Rectangular,
    orientation: 0,
    setbacks:
      config.lotAllotmentMode === 'FULL_LOT_100_PERCENT'
        ? { front: 0, rear: 0, left: 0, right: 0 }
        : (config.setbacksMm ?? {
            front: plotD - (envelope.y + envelope.h),
            rear: envelope.y,
            left: envelope.x,
            right: plotW - (envelope.x + envelope.w),
          }),
    accessPoints: [
      ...(entranceAxis!==undefined && perimeterParking(config,envelope) ? [{
        id:'acc_walk_entry',position:{x:entranceAxis,y:plotD},width:1800,direction:roadFacingSide,
      }] : []),
      {
        id: 'acc_main_entry_gate',
        position: { x: alignedGates ? Math.max(5400,envelope.x-3000) : 2400+2250, y: plotD },
        width: alignedGates ? 6000 : 4500,
        direction: roadFacingSide,
      },
      {
        id: 'acc_main_exit_gate',
        position: { x: alignedGates ? envelope.x+envelope.w+3000 : plotW-2250, y: plotD },
        width: alignedGates ? 6000 : 4500,
        direction: roadFacingSide,
      },
      {
        id: 'acc_sec_cabin',
        position: { x: 1200, y: plotD - 1200 },
        width: 2400,
        direction: roadFacingSide,
      },
    ],
    roadFacing: roadFacingSide,
    roadWidth: config.roadWidthMm,
    siteZones,
  };

  return { site, siteZones, audit };
}

// ─── Canonical Structural Column Solver ──────────────────────────────────────

/**
 * Derives canonical structural columns on the load-bearing grid, strictly
 * excluding any outer corners of cantilevered balconies, deduplicating
 * centers closer than 500 mm, and sequentially numbering C1..CN.
 */
export function deriveCleanStructuralColumns(
  floor: Floor,
  envelope: Box2D,
): Column[] {
  const indoorRooms = floor.rooms.filter(
    r => r.type !== RoomType.Balcony && !/BALCONY|SIT-OUT|UTILITY/i.test(r.name),
  );
  const balconyRooms = floor.rooms.filter(
    r => r.type === RoomType.Balcony || /BALCONY|SIT-OUT|UTILITY/i.test(r.name),
  );

  const isPointNearIndoorRoom = (pt: { x: number; y: number }): boolean => {
    return indoorRooms.some(r => {
      const minX = r.x - 50;
      const maxX = r.x + r.width + 50;
      const minY = r.y - 50;
      const maxY = r.y + r.height + 50;
      return pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
    });
  };

  const isOuterBalconyCorner = (pt: { x: number; y: number }): boolean => {
    for (const b of balconyRooms) {
      const corners = [
        { x: b.x, y: b.y },
        { x: b.x + b.width, y: b.y },
        { x: b.x, y: b.y + b.height },
        { x: b.x + b.width, y: b.y + b.height },
      ];
      for (const c of corners) {
        if (Math.hypot(pt.x - c.x, pt.y - c.y) < 300) {
          if (!isPointNearIndoorRoom(c)) {
            return true;
          }
        }
      }
    }
    return false;
  };

  const snap = (v: number) => Math.round(v / 50) * 50;
  const fallbackPts = floor.boundary?.points?.length >= 3
    ? floor.boundary.points
    : [
        { x: envelope.x, y: envelope.y },
        { x: envelope.x + envelope.w, y: envelope.y },
        { x: envelope.x + envelope.w, y: envelope.y + envelope.h },
        { x: envelope.x, y: envelope.y + envelope.h },
      ];
  const plates = structuralPlates([floor], fallbackPts);
  const supportPlate = plates[0]?.frame;

  // Build weighted orthogonal grid stations anchored on structural/external walls
  type Station = { coord: number; weight: number; pinned?: boolean };
  const rawX: Station[] = [
    { coord: snap(envelope.x), weight: 200_000, pinned: true },
    { coord: snap(envelope.x + envelope.w), weight: 200_000, pinned: true },
  ];
  const rawY: Station[] = [
    { coord: snap(envelope.y), weight: 200_000, pinned: true },
    { coord: snap(envelope.y + envelope.h), weight: 200_000, pinned: true },
  ];
  const internalXWallStations: number[] = [];
  const internalYWallStations: number[] = [];

  for (const r of floor.rooms) {
    if (
      r.type === RoomType.Staircase ||
      /lift|stair/i.test(r.name) ||
      /STAIR|LIFT|CORE|CIRCULATION/i.test(String(r.architecturalRole ?? ''))
    ) {
      const rx1 = snap(r.x);
      const rx2 = snap(r.x + r.width);
      const ry1 = snap(r.y);
      const ry2 = snap(r.y + r.height);
      rawX.push({ coord: rx1, weight: 250_000, pinned: true }, { coord: rx2, weight: 250_000, pinned: true });
      rawY.push({ coord: ry1, weight: 250_000, pinned: true }, { coord: ry2, weight: 250_000, pinned: true });
    } else if (r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.tags?.includes('recess:perimeter')) {
      rawX.push({ coord: snap(r.x), weight: 150_000 }, { coord: snap(r.x + r.width), weight: 150_000 });
      rawY.push({ coord: snap(r.y), weight: 150_000 }, { coord: snap(r.y + r.height), weight: 150_000 });
    }
  }

  for (const w of floor.walls) {
    const dx = Math.abs(w.endPoint.x - w.startPoint.x);
    const dy = Math.abs(w.endPoint.y - w.startPoint.y);
    const len = Math.hypot(dx, dy);
    if (len < 450) continue;
    const isStructuralWall =
      w.wallUse === 'EXTERNAL' ||
      w.wallUse === 'UNIT_SEPARATION' ||
      w.wallUse === 'CORE' ||
      w.type === 'external';
    if (dx <= 50) {
      const c = snap((w.startPoint.x + w.endPoint.x) / 2);
      if (isStructuralWall) {
        rawX.push({ coord: c, weight: len * 4 + (w.wallUse === 'EXTERNAL' ? 20_000 : w.wallUse === 'CORE' ? 40_000 : 8_000) });
      } else {
        internalXWallStations.push(c);
      }
    } else if (dy <= 50) {
      const c = snap((w.startPoint.y + w.endPoint.y) / 2);
      if (isStructuralWall) {
        rawY.push({ coord: c, weight: len * 4 + (w.wallUse === 'EXTERNAL' ? 20_000 : w.wallUse === 'CORE' ? 40_000 : 8_000) });
      } else {
        internalYWallStations.push(c);
      }
    }
  }

  const buildAxes = (
    raw: readonly Station[],
    internalWalls: readonly number[],
    minSpanBound: number,
    maxSpanBound: number,
  ): number[] => {
    // Cluster structural stations keeping minimum spacing >= 1350mm (matching clearGridOpenings & footing clearances)
    const buckets = new Map<number, { coord: number; weight: number; pinned: boolean }>();
    for (const s of raw) {
      const c = Math.max(minSpanBound, Math.min(maxSpanBound, snap(s.coord)));
      const prev = buckets.get(c);
      if (!prev) {
        buckets.set(c, { coord: c, weight: s.weight, pinned: Boolean(s.pinned) });
      } else {
        prev.weight += s.weight;
        prev.pinned = prev.pinned || Boolean(s.pinned);
      }
    }
    const sortedByWeight = [...buckets.values()].sort(
      (a, b) => Number(b.pinned) - Number(a.pinned) || b.weight - a.weight || a.coord - b.coord,
    );
    const kept: Array<{ coord: number; pinned: boolean }> = [];
    for (const st of sortedByWeight) {
      const conflict = kept.some(k => Math.abs(k.coord - st.coord) < 1350);
      if (!conflict) kept.push({ coord: st.coord, pinned: st.pinned });
    }
    const axes = kept.map(k => k.coord).sort((a, b) => a - b);
    if (!axes.includes(minSpanBound)) axes.unshift(minSpanBound);
    if (!axes.includes(maxSpanBound)) axes.push(maxSpanBound);

    // Subdivide any bay > 6000mm cleanly so every bay sits in [1350, 6200]
    const subdivided: number[] = [axes[0]!];
    for (let i = 0; i < axes.length - 1; i++) {
      const a = subdivided[subdivided.length - 1]!;
      const b = axes[i + 1]!;
      const gap = b - a;
      if (gap > 6000) {
        const count = Math.ceil(gap / 5500);
        for (let step = 1; step < count; step++) {
          const ideal = snap(a + (gap * step) / count);
          const wallSnap = internalWalls.find(
            wc =>
              Math.abs(wc - ideal) <= 1100 &&
              wc - subdivided[subdivided.length - 1]! >= 1350 &&
              b - wc >= 1350 &&
              (b - wc) <= 6200 * (count - step),
          );
          const chosen = wallSnap ?? ideal;
          if (chosen - subdivided[subdivided.length - 1]! >= 1350 && b - chosen >= 1350) {
            subdivided.push(chosen);
          }
        }
      }
      if (b - subdivided[subdivided.length - 1]! >= 1150) {
        subdivided.push(b);
      }
    }
    return [...new Set(subdivided)].sort((a, b) => a - b);
  };

  const xAxes = buildAxes(rawX, internalXWallStations, snap(envelope.x), snap(envelope.x + envelope.w));
  const yAxes = buildAxes(rawY, internalYWallStations, snap(envelope.y), snap(envelope.y + envelope.h));

  // 3. Filter out points on outer balcony corners (cantilevered slab) or strictly inside/only-touching OPEN_TO_SKY_VOID cutouts
  const roomToBox = (r: Room) =>
    r.boundary?.points?.length
      ? {
          x: Math.min(...r.boundary.points.map(pt => pt.x)),
          y: Math.min(...r.boundary.points.map(pt => pt.y)),
          w: Math.max(...r.boundary.points.map(pt => pt.x)) - Math.min(...r.boundary.points.map(pt => pt.x)),
          h: Math.max(...r.boundary.points.map(pt => pt.y)) - Math.min(...r.boundary.points.map(pt => pt.y)),
        }
      : { x: r.x, y: r.y, w: r.width, h: r.height };
  const voidBoxes = floor.rooms
    .filter(r => r.architecturalRole === 'OPEN_TO_SKY_VOID' && r.tags?.includes('recess:perimeter'))
    .map(roomToBox);
  const builtBoxes = floor.rooms
    .filter(r => r.architecturalRole !== 'OPEN_TO_SKY_VOID')
    .map(roomToBox);
  const inVoidOnly = (pt: { x: number; y: number }): boolean => {
    if (!voidBoxes.length) return false;
    if (voidBoxes.some(b => pt.x > b.x + 150 && pt.x < b.x + b.w - 150 && pt.y > b.y + 150 && pt.y < b.y + b.h - 150)) {
      return true;
    }
    if (!builtBoxes.length) return false;
    return !builtBoxes.some(
      b => pt.x >= b.x - 150 && pt.x <= b.x + b.w + 150 && pt.y >= b.y - 150 && pt.y <= b.y + b.h + 150,
    );
  };
  const aisleBoxes = floor.rooms.filter(r => r.architecturalRole === 'VEHICLE_AISLE').map(roomToBox);
  const bayBoxes = floor.rooms.filter(r => r.architecturalRole === 'PARKING_BAY' || r.type === RoomType.Parking).map(roomToBox);
  const hasAdjacentBayOnEdge = (b: Box2D, side: 'N' | 'S' | 'W' | 'E'): boolean =>
    bayBoxes.some(bay => {
      const ovX = Math.min(bay.x + bay.w, b.x + b.w) - Math.max(bay.x, b.x) > 300;
      const ovY = Math.min(bay.y + bay.h, b.y + b.h) - Math.max(bay.y, b.y) > 300;
      if (side === 'N') return ovX && Math.abs((bay.y + bay.h) - b.y) <= 150;
      if (side === 'S') return ovX && Math.abs(bay.y - (b.y + b.h)) <= 150;
      if (side === 'W') return ovY && Math.abs((bay.x + bay.w) - b.x) <= 150;
      return ovY && Math.abs(bay.x - (b.x + b.w)) <= 150;
    });
  const blocksDriveAisle = (pt: { x: number; y: number }): boolean =>
    aisleBoxes.some(b => pt.x > b.x + 10 && pt.x < b.x + b.w - 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10)
    || aisleBoxes.some(b => {
      const onNorthBayEdge = hasAdjacentBayOnEdge(b, 'N') && Math.abs(pt.y - b.y) <= 10 && pt.x > b.x + 10 && pt.x < b.x + b.w - 10;
      const onSouthBayEdge = hasAdjacentBayOnEdge(b, 'S') && Math.abs(pt.y - (b.y + b.h)) <= 10 && pt.x > b.x + 10 && pt.x < b.x + b.w - 10;
      const onWestBayEdge = hasAdjacentBayOnEdge(b, 'W') && Math.abs(pt.x - b.x) <= 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10;
      const onEastBayEdge = hasAdjacentBayOnEdge(b, 'E') && Math.abs(pt.x - (b.x + b.w)) <= 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10;
      return onNorthBayEdge || onSouthBayEdge || onWestBayEdge || onEastBayEdge;
    });

  const latticePoints: Array<{ x: number; y: number }> = [];
  for (const gx of xAxes) {
    for (const gy of yAxes) {
      const pt = { x: gx, y: gy };
      if (isOuterBalconyCorner(pt) || inVoidOnly(pt) || blocksDriveAisle(pt)) continue;
      if (supportPlate && !supportsColumn(supportPlate, pt)) continue;
      latticePoints.push(pt);
    }
  }

  // Fallback if support plate was overly narrow
  const baseLattice = latticePoints.length >= 4
    ? latticePoints
    : xAxes.flatMap(gx => yAxes.map(gy => ({ x: gx, y: gy }))).filter(pt => !isOuterBalconyCorner(pt) && !inVoidOnly(pt) && !blocksDriveAisle(pt));

  // 4. Omit strictly interior floating columns ONLY where bridging X and Y spans remain <= 7500mm and degree >= 2
  const habitableTypes = new Set<RoomType>([
    RoomType.Living, RoomType.Bedroom, RoomType.Kitchen, RoomType.Dining, RoomType.Bathroom, RoomType.Pooja, RoomType.Study,
  ]);
  const distToAnyWall = (pt: { x: number; y: number }): number => {
    let minD = Number.POSITIVE_INFINITY;
    for (const w of floor.walls) {
      const dx = w.endPoint.x - w.startPoint.x;
      const dy = w.endPoint.y - w.startPoint.y;
      const l2 = dx * dx + dy * dy;
      const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((pt.x - w.startPoint.x) * dx + (pt.y - w.startPoint.y) * dy) / l2));
      const d = Math.hypot(pt.x - (w.startPoint.x + t * dx), pt.y - (w.startPoint.y + t * dy));
      if (d < minD) minD = d;
    }
    return minD;
  };
  const insideHabitableInterior = (pt: { x: number; y: number }): boolean =>
    distToAnyWall(pt) > 220 &&
    floor.rooms.some(r =>
      habitableTypes.has(r.type) &&
      pt.x > r.x + 150 &&
      pt.x < r.x + r.width - 150 &&
      pt.y > r.y + 150 &&
      pt.y < r.y + r.height - 150,
    );

  const isPlanarOrthoConnected = (pts: ReadonlyArray<{ x: number; y: number }>): boolean => {
    if (pts.length <= 1) return true;
    const segments: Array<[number, number, number, number, number, number]> = [];
    const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
      (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const cands: Array<{ a: number; b: number; d: number }> = [];
    const seen = new Set<string>();
    const pushCollinearCands = (vertical: boolean) => {
      const bands: number[] = [];
      const vals = pts.map(p => (vertical ? p.x : p.y)).sort((a, b) => a - b);
      for (const v of vals) {
        if (bands.length === 0 || Math.abs(v - bands[bands.length - 1]!) > 5) bands.push(v);
      }
      for (const bv of bands) {
        const line = pts
          .map((p, i) => ({ p, i }))
          .filter(item => Math.abs((vertical ? item.p.x : item.p.y) - bv) <= 5)
          .sort((a, b) => (vertical ? a.p.y - b.p.y : a.p.x - b.p.x));
        for (let k = 0; k < line.length - 1; k++) {
          const a = line[k]!.i;
          const b = line[k + 1]!.i;
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          const key = `${lo}_${hi}`;
          if (seen.has(key)) continue;
          const pa = pts[lo]!;
          const pb = pts[hi]!;
          const d = Math.hypot(pb.x - pa.x, pb.y - pa.y);
          if (d < 1350 || d > 15500) continue;
          if (supportPlate && !supportsBeam(supportPlate, pa, pb)) continue;
          seen.add(key);
          cands.push({ a: lo, b: hi, d });
        }
      }
    };
    pushCollinearCands(false);
    pushCollinearCands(true);
    cands.sort((p, q) => p.d - q.d);
    const adj = pts.map(() => new Set<number>());
    for (const c of cands) {
      const p1 = pts[c.a]!;
      const p2 = pts[c.b]!;
      let crosses = false;
      for (const [sa, sb, x1, y1, x2, y2] of segments) {
        if (sa === c.a || sa === c.b || sb === c.a || sb === c.b) continue;
        const d1 = orient(p1.x, p1.y, p2.x, p2.y, x1, y1);
        const d2 = orient(p1.x, p1.y, p2.x, p2.y, x2, y2);
        const d3 = orient(x1, y1, x2, y2, p1.x, p1.y);
        const d4 = orient(x1, y1, x2, y2, p2.x, p2.y);
        if (((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100))) {
          crosses = true;
          break;
        }
      }
      if (!crosses) {
        segments.push([c.a, c.b, p1.x, p1.y, p2.x, p2.y]);
        adj[c.a]!.add(c.b);
        adj[c.b]!.add(c.a);
      }
    }
    const vis = new Set<number>([0]);
    const q = [0];
    while (q.length > 0) {
      const u = q.shift()!;
      for (const v of adj[u]!) {
        if (!vis.has(v)) {
          vis.add(v);
          q.push(v);
        }
      }
    }
    return vis.size === pts.length;
  };

  const retained = [...baseLattice];
  for (let pass = retained.length - 1; pass >= 0; pass--) {
    const candidate = retained[pass]!;
    if (!insideHabitableInterior(candidate)) continue;
    const sameX = retained.filter((o, idx) => idx !== pass && Math.abs(o.x - candidate.x) <= 5).sort((a, b) => a.y - b.y);
    const sameY = retained.filter((o, idx) => idx !== pass && Math.abs(o.y - candidate.y) <= 5).sort((a, b) => a.x - b.x);
    const belowY = [...sameX].reverse().find(o => o.y < candidate.y);
    const aboveY = sameX.find(o => o.y > candidate.y);
    const leftX = [...sameY].reverse().find(o => o.x < candidate.x);
    const rightX = sameY.find(o => o.x > candidate.x);
    const spanY = belowY && aboveY ? aboveY.y - belowY.y : Number.POSITIVE_INFINITY;
    const spanX = leftX && rightX ? rightX.x - leftX.x : Number.POSITIVE_INFINITY;
    const canBridgeY = spanY <= 7500 && (!supportPlate || supportsBeam(supportPlate, belowY!, aboveY!));
    const canBridgeX = spanX <= 7500 && (!supportPlate || supportsBeam(supportPlate, leftX!, rightX!));
    if (canBridgeY && canBridgeX && sameX.length >= 2 && sameY.length >= 2) {
      const trial = retained.filter((_, idx) => idx !== pass);
      if (isPlanarOrthoConnected(trial)) {
        retained.splice(pass, 1);
      }
    }
  }

  // Deduplicate cleanly within 500mm
  const deduplicated: Array<{ x: number; y: number; cantileveredFromCorner?: boolean }> = [];
  for (const p of retained) {
    if (!deduplicated.some(d => Math.hypot(d.x - p.x, d.y - p.y) < 500)) {
      deduplicated.push({ ...p });
    }
  }

  // 5. Filter keep-out zones (lifts, stairs, ducts, OTS, clear corridors) & wall-flush orientation while preserving ortho gridlines
  const preCols = deduplicated.map(p => ({
    x: p.x,
    y: p.y,
    widthMm: 300,
    depthMm: 450,
  }));
  const orientedRaw = resolveKeepOutAndWallFlushColumns(preCols, [floor], plates);

  // Restore any column nudged off-grid (>5mm) if that nudge breaks its shared orthogonal gridline without leaving another valid ortho neighbor
  const oriented = orientedRaw.map(col => {
    const hasX = orientedRaw.some(
      o => o !== col && Math.abs(o.x - col.x) <= 5 && Math.hypot(o.x - col.x, o.y - col.y) <= 14500 && (!supportPlate || supportsBeam(supportPlate, col, o)),
    );
    const hasY = orientedRaw.some(
      o => o !== col && Math.abs(o.y - col.y) <= 5 && Math.hypot(o.x - col.x, o.y - col.y) <= 14500 && (!supportPlate || supportsBeam(supportPlate, col, o)),
    );
    if (hasX && hasY) return col;
    const orig = deduplicated.reduce((best, p) =>
      Math.hypot(p.x - col.x, p.y - col.y) < Math.hypot(best.x - col.x, best.y - col.y) ? p : best,
    );
    if (Math.hypot(orig.x - col.x, orig.y - col.y) > 5 && Math.hypot(orig.x - col.x, orig.y - col.y) <= 950) {
      return { ...col, x: orig.x, y: orig.y };
    }
    return col;
  });

  // Prune any orphan/small-island column whose neighbors aren't reachable on the main connected orthogonal frame
  const buildOrthoComponents = (cols: typeof oriented) => {
    const parent = cols.map((_, idx) => idx);
    const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
    const union = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };
    for (let i = 0; i < cols.length; i++) {
      for (let j = i + 1; j < cols.length; j++) {
        const a = cols[i]!;
        const b = cols[j]!;
        const sameX = Math.abs(a.x - b.x) <= 5;
        const sameY = Math.abs(a.y - b.y) <= 5;
        if (!sameX && !sameY) continue;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 500 || d > 15500) continue;
        if (supportPlate && !supportsBeam(supportPlate, a, b)) continue;
        const hasBetween = cols.some((mid, k) => {
          if (k === i || k === j) return false;
          if (sameX && Math.abs(mid.x - a.x) <= 5) {
            return mid.y > Math.min(a.y, b.y) + 5 && mid.y < Math.max(a.y, b.y) - 5;
          }
          if (sameY && Math.abs(mid.y - a.y) <= 5) {
            return mid.x > Math.min(a.x, b.x) + 5 && mid.x < Math.max(a.x, b.x) - 5;
          }
          return false;
        });
        if (!hasBetween) union(i, j);
      }
    }
    const groups = new Map<number, number[]>();
    cols.forEach((_, idx) => {
      const r = find(idx);
      const list = groups.get(r) ?? [];
      list.push(idx);
      groups.set(r, list);
    });
    return [...groups.values()].sort((a, b) => b.length - a.length);
  };
  let connectedOriented = oriented;
  const comps = buildOrthoComponents(connectedOriented);
  if (comps.length > 1 && comps[0] && comps[0].length >= 4) {
    const mainIdx = new Set(comps[0]);
    connectedOriented = connectedOriented.filter((_, idx) => mainIdx.has(idx));
  }

  // 6. Sort top-to-bottom (row Y within 300 mm tolerance), then left-to-right (X)
  connectedOriented.sort((a, b) => {
    if (Math.abs(a.y - b.y) > 300) {
      return a.y - b.y;
    }
    return a.x - b.x;
  });

  return connectedOriented.map((p, idx) => {
    const matchOrig = deduplicated.find(d => Math.hypot(d.x - p.x, d.y - p.y) < 50);
    return {
      id: `col_${idx + 1}`,
      floorId: floor.id,
      position: { x: p.x, y: p.y },
      width: p.widthMm,
      depth: p.depthMm,
      orientationDeg: p.orientationDeg ?? 0,
      ...(p.flushFace ? { flushFace: p.flushFace } : {}),
      shape: ColumnShape.Rectangular,
      isStructural: true,
      gridReference: `C${idx + 1}`,
      ...(matchOrig?.cantileveredFromCorner ? { cantileveredFromCorner: true } : {}),
    };
  });
}

/**
 * The parts of `box` not covered by any of `blockers`, as axis-aligned pieces.
 *
 * Used where a region offered for packing may already be partly built on. Only
 * whole free rectangles are returned, so a caller can place content in them
 * without re-checking for overlap. The decomposition is not minimal; it is
 * exact, which is what matters for an area ledger.
 */
function subtractBoxes(box: Box2D, blockers: readonly Box2D[]): Box2D[] {
  let pieces: Box2D[] = [box];
  for (const blocker of blockers) {
    const next: Box2D[] = [];
    for (const piece of pieces) {
      const overlapsX = piece.x < blocker.x + blocker.w && blocker.x < piece.x + piece.w;
      const overlapsY = piece.y < blocker.y + blocker.h && blocker.y < piece.y + piece.h;
      if (!overlapsX || !overlapsY) {
        next.push(piece);
        continue;
      }
      // Up to four slabs around the blocker's intersection with this piece.
      const loX = Math.max(piece.x, blocker.x);
      const hiX = Math.min(piece.x + piece.w, blocker.x + blocker.w);
      const loY = Math.max(piece.y, blocker.y);
      const hiY = Math.min(piece.y + piece.h, blocker.y + blocker.h);

      if (loY > piece.y) next.push({ x: piece.x, y: piece.y, w: piece.w, h: loY - piece.y });
      if (hiY < piece.y + piece.h) next.push({ x: piece.x, y: hiY, w: piece.w, h: piece.y + piece.h - hiY });
      if (loX > piece.x) next.push({ x: piece.x, y: loY, w: loX - piece.x, h: hiY - loY });
      if (hiX < piece.x + piece.w) next.push({ x: hiX, y: loY, w: piece.x + piece.w - hiX, h: hiY - loY });
    }
    pieces = next.filter(p => p.w > 0 && p.h > 0);
  }
  return pieces;
}

/**
 * Reclassifies any automatic-mode parking bay that is clipped, rotated out of
 * rectangle tolerance, undersized, outside the floor polygon, or physically
 * obstructed by a wall solid, structural column, void, or enclosed room into
 * explicit OPEN_CIRCULATION so the canonical model never claims an invalid bay.
 * Preserves polygon geometry and exact floor-area conservation.
 */
function rebuildServiceFloorWallsAndDoors(
  floor: Floor,
  nextRooms: Room[],
  guardHeightMm?: number,
): { walls: Wall[]; doors: Door[] } {
  const walls = generateApartmentWalls(nextRooms, floor.id, floor.boundary, true, guardHeightMm);
  const validRoomIds = new Set(nextRooms.map(r => r.id));
  const resolveRoomCandidates = (origId: string): string[] => {
    if (validRoomIds.has(origId)) return [origId];
    const base = origId.split('__part_')[0]!.split('__p')[0]!;
    return nextRooms
      .filter(r => r.id === base || r.id.startsWith(`${origId}__p`) || r.id.startsWith(`${origId}__part_`))
      .map(r => r.id);
  };
  const isExtToken = (id: string) =>
    id === 'EXTERIOR' || id === '__outside__' || id === 'outside' || id.endsWith('::EXTERIOR');
  const doors: Door[] = [];
  for (const d of floor.doors) {
    const [rawA, rawB] = d.connectsRooms;
    const extA = isExtToken(rawA);
    const extB = isExtToken(rawB);
    const candsA = extA ? [rawA] : resolveRoomCandidates(rawA);
    const candsB = extB ? [rawB] : resolveRoomCandidates(rawB);
    let matched: { wall: Wall; a: string; b: string } | undefined;
    for (const a of candsA) {
      for (const b of candsB) {
        if (a === b) continue;
        const wall = walls.find(w =>
          extA
            ? w.roomIds.length === 1 && w.roomIds.includes(b) && openingFitsApartmentWall(w, d.position, d.width)
            : extB
              ? w.roomIds.length === 1 && w.roomIds.includes(a) && openingFitsApartmentWall(w, d.position, d.width)
              : w.roomIds.includes(a) && w.roomIds.includes(b) && openingFitsApartmentWall(w, d.position, d.width),
        );
        if (wall) {
          matched = { wall, a, b };
          break;
        }
      }
      if (matched) break;
    }
    if (matched) {
      doors.push({ ...d, wallId: matched.wall.id, connectsRooms: [matched.a, matched.b] });
      (matched.wall as { hasOpening: boolean }).hasOpening = true;
    } else if (floor.walls.some(w => w.id === d.wallId)) {
      // Fall back to midpoint host only if exact original rooms remain on a shared wall
      const pair = walls.find(w => !extA && !extB && candsA.some(a => w.roomIds.includes(a)) && candsB.some(b => w.roomIds.includes(b)));
      if (pair) {
        const len = Math.hypot(pair.endPoint.x - pair.startPoint.x, pair.endPoint.y - pair.startPoint.y);
        const pos = { x: (pair.startPoint.x + pair.endPoint.x) / 2, y: (pair.startPoint.y + pair.endPoint.y) / 2 };
        const w = Math.min(d.width, Math.floor((len - 200) / 50) * 50);
        if (w >= 900 && openingFitsApartmentWall(pair, pos, w)) {
          const a = candsA.find(id => pair.roomIds.includes(id))!;
          const b = candsB.find(id => pair.roomIds.includes(id) && id !== a)!;
          doors.push({ ...d, wallId: pair.id, position: pos, width: w, connectsRooms: [a, b] });
          (pair as { hasOpening: boolean }).hasOpening = true;
        }
      }
    }
  }
  // Ensure enclosed stilt amenity rooms split by shaft carving (e.g. __part_1,
  // gymnasium) keep real >= 900 mm access doors to the main common component.
  const ensureCommonComponentDoors = () => {
    const isCommonCore = (r: Room) => r.spaceUse === 'COMMON' || r.spaceUse === 'CORE';
    const eligible = nextRooms.filter(isCommonCore);
    if (eligible.length <= 1) return;
    const isWalkableEdge = (w: Wall, a: Room, b: Room) =>
      w.boundaryRole === 'OPEN_BOUNDARY' &&
      Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) >= 900 &&
      a.type !== RoomType.Staircase && b.type !== RoomType.Staircase &&
      a.type !== RoomType.Lift && b.type !== RoomType.Lift;
    const reachFrom = (seedId: string) => {
      const adj = new Map<string, Set<string>>();
      for (const r of eligible) adj.set(r.id, new Set());
      for (const d of doors) {
        if (d.connectsRooms.length === 2 && adj.has(d.connectsRooms[0]) && adj.has(d.connectsRooms[1])) {
          adj.get(d.connectsRooms[0])!.add(d.connectsRooms[1]);
          adj.get(d.connectsRooms[1])!.add(d.connectsRooms[0]);
        }
      }
      for (const w of walls) {
        if (w.roomIds.length !== 2) continue;
        const rA = nextRooms.find(r => r.id === w.roomIds[0]);
        const rB = nextRooms.find(r => r.id === w.roomIds[1]);
        if (rA && rB && adj.has(rA.id) && adj.has(rB.id) && isWalkableEdge(w, rA, rB)) {
          adj.get(rA.id)!.add(rB.id);
          adj.get(rB.id)!.add(rA.id);
        }
      }
      const seen = new Set<string>([seedId]);
      const q = [seedId];
      for (let i = 0; i < q.length; i++) {
        for (const n of adj.get(q[i]!) ?? []) {
          if (!seen.has(n)) { seen.add(n); q.push(n); }
        }
      }
      return seen;
    };
    const rootId = eligible[0]!.id;
    for (let iter = 0; iter < 8; iter++) {
      const reached = reachFrom(rootId);
      const missing = eligible.filter(r => !reached.has(r.id));
      if (missing.length === 0) break;
      const cand = walls
        .filter(w => {
          if (w.roomIds.length !== 2 || w.hasOpening) return false;
          const [a, b] = w.roomIds;
          const inA = reached.has(a!), inB = reached.has(b!);
          if (inA === inB) return false;
          const rA = nextRooms.find(r => r.id === a), rB = nextRooms.find(r => r.id === b);
          if (!rA || !rB || !isCommonCore(rA) || !isCommonCore(rB)) return false;
          if (rA.type === RoomType.Lift || rB.type === RoomType.Lift || rA.type === RoomType.Staircase || rB.type === RoomType.Staircase) return false;
          return Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) >= 1050;
        })
        .sort((a, b) => Math.hypot(b.endPoint.x - b.startPoint.x, b.endPoint.y - b.startPoint.y) - Math.hypot(a.endPoint.x - a.startPoint.x, a.endPoint.y - a.startPoint.y))[0];
      if (!cand) break;
      const len = Math.hypot(cand.endPoint.x - cand.startPoint.x, cand.endPoint.y - cand.startPoint.y);
      const dw = Math.min(1200, Math.floor((len - 200) / 50) * 50);
      const pos = { x: (cand.startPoint.x + cand.endPoint.x) / 2, y: (cand.startPoint.y + cand.endPoint.y) / 2 };
      if (dw < 850 || !openingFitsApartmentWall(cand, pos, dw)) break;
      doors.push({
        id: `door_stilt_sync_link_${iter + 1}`,
        floorId: floor.id,
        wallId: cand.id,
        position: pos,
        width: dw,
        height: 2100,
        type: DoorType.OpenPassage,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [cand.roomIds[0]!, cand.roomIds[1]!],
      });
      (cand as { hasOpening: boolean }).hasOpening = true;
    }
  };
  if (floor.floorUse === 'STILT_PARKING' || floor.name === 'STILT_PARKING_PLAN' || /stilt/i.test(floor.id)) {
    ensureCommonComponentDoors();
  }
  return { walls, doors };
}

export function sanitizeParkingBaysForPhysicalClearance(floor: Floor): Floor {
  const ensureCCW = (poly: Polygon): Polygon =>
    polygonSignedArea(poly) < 0 ? { points: [...poly.points].reverse() } : poly;
  const wallSolids = floor.walls
    .filter((w) => isPhysicalBoundary(w))
    .map((w) => ensureCCW(wallToPolygon(w)));
  const colSolids = floor.columns.map((c) => ensureCCW(columnFootprint(c)));
  const voids = (floor.voidBoundaries ?? []).map((v) => ensureCCW(v));
  const nonParkingRooms = floor.rooms.filter(
    (r) => r.type !== RoomType.Parking && r.spaceUse !== 'VOID',
  );
  let changed = false;
  const rooms = floor.rooms.map((r) => {
    if (r.type !== RoomType.Parking || r.tags?.includes('STILT_CIRCULATION')) return r;
    const isCar = r.tags?.includes('parking:kind:CAR_STALL') || /^C[- ]?\d+/i.test(r.name);
    const isBike = r.tags?.includes('parking:kind:BIKE_STALL') || /^B[- ]?\d+/i.test(r.name);
    const rect = orientedRectangle(r.boundary);
    const bayCCW = ensureCCW(r.boundary);
    const bayArea = polygonArea(r.boundary);
    const sizeOk =
      !!rect &&
      (isCar
        ? rect.small >= 2500 - 1e-4 && rect.large >= 5000 - 1e-4
        : isBike
          ? rect.small >= 1000 - 1e-4 && rect.large >= 2000 - 1e-4
          : false);
    const insideFloor =
      !!rect &&
      polygonIntersectionArea(floor.boundary, bayCCW) >= bayArea - 0.001;
    const hitsVoid = voids.some((v) => polygonIntersectionArea(v, bayCCW) >= 0.001);
    const hitsWall = wallSolids.some((ws) => polygonIntersectionArea(r.boundary, ws) >= 0.001);
    const hitsCol = colSolids.some((cs) => polygonIntersectionArea(r.boundary, cs) >= 0.001);
    const hitsRoom = nonParkingRooms.some(
      (o) => polygonIntersectionArea(r.boundary, o.boundary) >= 0.001,
    );
    if (sizeOk && insideFloor && !hitsVoid && !hitsWall && !hitsCol && !hitsRoom) {
      return {
        ...r,
        tags: [
          ...(r.tags ?? []),
          ...(isCar && !r.tags?.includes('parking:kind:CAR_STALL') ? ['parking:kind:CAR_STALL'] : []),
          ...(isBike && !r.tags?.includes('parking:kind:BIKE_STALL') ? ['parking:kind:BIKE_STALL'] : []),
        ],
      };
    }
    changed = true;
    const reason = !rect
      ? 'non-rectangular'
      : !sizeOk
        ? 'undersized'
        : !insideFloor
          ? 'outside floor'
          : hitsCol
            ? 'column clearance'
            : hitsWall
              ? 'wall clearance'
              : hitsVoid
                ? 'void clearance'
                : 'room clearance';
    return {
      ...r,
      name: `Open stilt circulation (${reason} — not a vehicle bay)`,
      type: RoomType.Corridor,
      architecturalRole: 'OPEN_CIRCULATION' as const,
      tags: [
        ...(r.tags ?? []).filter((t) => !t.startsWith('parking:')),
        'STILT_CIRCULATION',
      ],
    };
  });
  const finalRooms = rooms.map((r) => {
    if (
      floor.floorUse !== 'STILT_PARKING' &&
      floor.name !== 'STILT_PARKING_PLAN' &&
      !/stilt/i.test(floor.id)
    ) {
      return r;
    }
    if (r.tags?.includes('STILT_CIRCULATION') || r.architecturalRole === 'OPEN_CIRCULATION') return r;
    const dims = orientedDimensions(r.boundary);
    if (r.type === RoomType.Corridor && r.architecturalRole === 'VEHICLE_AISLE' && dims.shortDim < 900) {
      changed = true;
      return {
        ...r,
        name: 'Stilt shaft clearance strip',
        type: RoomType.Corridor,
        architecturalRole: 'OPEN_CIRCULATION' as const,
        tags: [...new Set([...(r.tags ?? []).filter((t) => !t.startsWith('driveway:')), 'STILT_CIRCULATION'])],
      };
    }
    if (r.type !== RoomType.Foyer && r.type !== RoomType.Bathroom) return r;
    const area = polygonArea(r.boundary);
    const invalidFoyer = r.type === RoomType.Foyer && (dims.shortDim < 1500 || area < 3_500_000);
    const invalidBath = r.type === RoomType.Bathroom && (dims.shortDim < 1200 || area < 2_500_000);
    if (!invalidFoyer && !invalidBath) return r;
    changed = true;
    return {
      ...r,
      name: 'Stilt shaft clearance strip',
      type: RoomType.Corridor,
      architecturalRole: 'OPEN_CIRCULATION' as const,
      tags: [...new Set([...(r.tags ?? []), 'STILT_CIRCULATION'])],
    };
  });
  return changed ? { ...floor, rooms: finalRooms } : floor;
}

/**
 * When a non-orthogonal wing projection (e.g. triangle_wedge) warps every pre-placed
 * rectangular stilt bay into a trapezoid, re-pack genuine orthogonal bays inside the
 * eligible open stilt circulation space, preserving physical wall/column/void clearances
 * and exact floor area conservation by subtracting placed bays from overlapping open rooms.
 */
function repackOrthogonalStiltBays(floor: Floor, maxCars = 24, maxBikes = 40, drives: readonly Polygon[] = []): Floor {
  const ccw = (poly: Polygon): Polygon =>
    polygonSignedArea(poly) < 0 ? { points: [...poly.points].reverse() } : poly;
  const toRing = (poly: Polygon): [number, number][] => {
    const p = ccw(poly).points.map((pt): [number, number] => [pt.x, pt.y]);
    return [...p, p[0]!];
  };
  const eligible = (r: Room) =>
    (r.architecturalRole === 'OPEN_CIRCULATION' || r.architecturalRole === 'VEHICLE_AISLE') &&
    // The entrance gallery is a pedestrian route. Carving stalls out
    // of it can leave disconnected landing fragments on oblique wings.
    !/gallery|lobby|stair|lift|shaft|amenity|gym|office|hall|custom|bath|ots|garden/i.test(r.id);

  const wallSolids = floor.walls.filter(isPhysicalBoundary).map((w) => ccw(wallToPolygon(w)));
  const colSolids = floor.columns.map((c) => ccw(columnFootprint(c)));
  const voids = (floor.voidBoundaries ?? []).map(ccw);
  const forbidden = [
    ...drives,
    ...wallSolids,
    ...colSolids,
    ...voids,
    ...floor.rooms.filter((r) => !eligible(r)).map((r) => ccw(r.boundary)),
  ];
  const obstacles = forbidden.map(poly => ({poly, ...polygonBoundingBox(poly)}));
  const fb = floor.boundary.points;
  const minX = Math.min(...fb.map((p) => p.x));
  const maxX = Math.max(...fb.map((p) => p.x));
  const minY = Math.min(...fb.map((p) => p.y));
  const maxY = Math.max(...fb.map((p) => p.y));

  const placed: Array<{ poly: Polygon; w: number; h: number; x: number; y: number; kind: 'CAR_STALL' | 'BIKE_STALL' }> = [];
  const exactOverlapArea = (a: Polygon, b: Polygon): number => {
    const res = polygonClipping.intersection([[toRing(a)]], [[toRing(b)]]);
    let total = 0;
    for (const part of res) {
      if (!part.length || !part[0] || part[0].length < 4) continue;
      total += polygonArea({ points: part[0].slice(0, -1).map(([x, y]) => ({ x, y })) });
      for (let h = 1; h < part.length; h++) {
        if (part[h] && part[h]!.length >= 4) {
          total -= polygonArea({ points: part[h]!.slice(0, -1).map(([x, y]) => ({ x, y })) });
        }
      }
    }
    return total;
  };
  // Check the actual remainder before accepting a stall. The previous
  // bounding-box test admitted cuts leaving detached sub-900 mm pieces of
  // a mapped aisle. Clearance strips have no vehicle access function.
  const aisles = floor.rooms.filter(r => eligible(r) &&
    (r.architecturalRole === 'VEHICLE_AISLE' || /driveway/i.test(r.name)))
    .map(r => ({ poly:r.boundary, ...polygonBoundingBox(r.boundary) }));
  const fits = (x: number, y: number, w: number, h: number): boolean => {
    const p = ccw(rectPolygon(x, y, w, h));
    const overlaps = (a: number, b: number, width: number, height: number) =>
      x + w > a && x < a + width && y + h > b && y < b + height;
    // All previously packed stalls are axis-aligned. Skip disjoint wall
    // solids before doing the exact polygon test on possible intersections.
    if (placed.some(o => overlaps(o.x,o.y,o.w,o.h) && exactOverlapArea(p,o.poly) >= 0.001)) return false;
    if (obstacles.some(o => overlaps(o.x,o.y,o.width,o.height) && exactOverlapArea(p,o.poly) >= 0.001)) return false;
    if (exactOverlapArea(floor.boundary, p) < w * h - 0.001) return false;
    for (const aisle of aisles) {
      if (!overlaps(aisle.x,aisle.y,aisle.width,aisle.height) || exactOverlapArea(aisle.poly,p) < 0.001) continue;
      const cuts = placed.filter(b => b.x + b.w > aisle.x && b.y + b.h > aisle.y &&
        b.x < aisle.x + aisle.width && b.y < aisle.y + aisle.height).map(b => [toRing(b.poly)]);
      const rest = polygonClipping.difference([[toRing(aisle.poly)]], ...cuts, [toRing(p)]);
      // The final room format cannot represent an interior hole. Require
      // one connected residual polygon, and never consume the whole aisle.
      if (rest.length !== 1 || rest[0]!.length !== 1) return false;
      const rem = { points:rest[0]![0]!.slice(0,-1).map(([x,y])=>({x,y})) };
      const bounds = polygonBoundingBox(rem);
      if (!isValidPolygon(rem) || Math.min(bounds.width,bounds.height) < 900) return false;
    }
    return true;
  };

  let cars = 0;
  for (let y = minY; y <= maxY - 2500 && cars < maxCars; y += 500) {
    for (let x = minX; x <= maxX - 2500 && cars < maxCars; x += 500) {
      if (fits(x, y, 2500, 5000)) {
        placed.push({ poly: ccw(rectPolygon(x, y, 2500, 5000)), x, y, w: 2500, h: 5000, kind: 'CAR_STALL' });
        cars++;
      } else if (fits(x, y, 5000, 2500)) {
        placed.push({ poly: ccw(rectPolygon(x, y, 5000, 2500)), x, y, w: 5000, h: 2500, kind: 'CAR_STALL' });
        cars++;
      }
    }
  }
  let bikes = 0;
  for (let y = minY; y <= maxY - 1000 && bikes < maxBikes; y += 500) {
    for (let x = minX; x <= maxX - 1000 && bikes < maxBikes; x += 500) {
      if (fits(x, y, 1000, 2000)) {
        placed.push({ poly: ccw(rectPolygon(x, y, 1000, 2000)), x, y, w: 1000, h: 2000, kind: 'BIKE_STALL' });
        bikes++;
      } else if (fits(x, y, 2000, 1000)) {
        placed.push({ poly: ccw(rectPolygon(x, y, 2000, 1000)), x, y, w: 2000, h: 1000, kind: 'BIKE_STALL' });
        bikes++;
      }
    }
  }
  if (!placed.length) return floor;

  const bayMulti = placed.map((b) => [toRing(b.poly)]);
  const splitHoleFree = (poly: [number, number][][][]): Polygon[] => {
    const out: Polygon[] = [];
    for (const part of poly) {
      if (!part.length || !part[0] || part[0].length < 4) continue;
      if (part.length === 1) {
        const pts = part[0].slice(0, -1).map(([x, y]) => ({ x, y }));
        const candidate = ccw({ points: pts });
        if (polygonArea(candidate) >= 1) out.push(candidate);
        continue;
      }
      const xs = [...new Set(part.flatMap((ring) => ring.map(([x]) => x)))].sort((a, b) => a - b);
      const ys = part[0].map(([, y]) => y);
      const lo = Math.min(...ys) - 1;
      const hi = Math.max(...ys) + 1;
      for (let i = 1; i < xs.length; i++) {
        const left = xs[i - 1]!;
        const right = xs[i]!;
        if (right - left < 1e-4) continue;
        const mask: [number, number][] = [[left, lo], [right, lo], [right, hi], [left, hi], [left, lo]];
        const slice = polygonClipping.intersection([part], [[mask]]);
        out.push(...splitHoleFree(slice));
      }
    }
    return out;
  };

  const nextRooms: Room[] = [];
  for (const r of floor.rooms) {
    if (!eligible(r)) {
      nextRooms.push(r);
      continue;
    }
    const hits = placed.some((b) => exactOverlapArea(r.boundary, b.poly) >= 0.001);
    if (!hits) {
      nextRooms.push(r);
      continue;
    }
    const rem = polygonClipping.difference([[toRing(r.boundary)]], ...bayMulti);
    const pieces = splitHoleFree(rem);
    pieces.forEach((boundary, idx) => {
      const xs = boundary.points.map((p) => p.x);
      const ys = boundary.points.map((p) => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      nextRooms.push({
        ...r,
        id: pieces.length === 1 ? r.id : `${r.id}__p${idx}`,
        boundary,
        x,
        y,
        width: Math.max(...xs) - x,
        height: Math.max(...ys) - y,
        area: polygonArea(boundary),
      });
    });
  }

  let carIdx = 0;
  let bikeIdx = 0;
  for (const b of placed) {
    const isCar = b.kind === 'CAR_STALL';
    const num = String(isCar ? ++carIdx : ++bikeIdx).padStart(2, '0');
    const tag = `${isCar ? 'C' : 'B'}-${num}`;
    nextRooms.push(
      createBoxRoom({
        id: isCar ? `stilt__car_bay_p${num}` : `stilt__bike_bay_b${num}`,
        architecturalRole: 'PARKING_BAY',
        name: isCar ? `${tag} Covered Car Bay (2.5x5.0m)` : `${tag} Two-Wheeler Bay (1.0x2.0m)`,
        type: RoomType.Parking,
        spaceUse: 'COMMON',
        box: { x: b.x, y: b.y, w: b.w, h: b.h },
        floorId: floor.id,
        tags: [`parking:${tag}`, `parking:kind:${b.kind}`],
      }),
    );
  }
  // Merge tiny clipped open-circulation / gallery / clearance remnants created by
  // stilt bay carving into an adjacent open common space using exact polygon union
  // (area-conserving within 5 mm²) so no disconnected micro-sliver or phantom
  // sub-900 mm "Open Entrance Gallery" fragment remains after bay repacking.
  const isMergeableCarvedSliver = (r: Room): boolean => {
    if (r.openToSky || r.spaceUse !== 'COMMON') return false;
    if (
      r.type === RoomType.Parking ||
      r.type === RoomType.Staircase ||
      r.type === RoomType.Lift ||
      r.type === RoomType.ServiceShaft ||
      r.type === RoomType.Bathroom
    ) return false;
    if (/grand_lobby|staff_toilet|society_office|gymnasium|meter_bms|core_lobby/i.test(r.id)) return false;
    const isSliverCandidate =
      r.id.startsWith('stilt__') ||
      r.id.includes('__p') && (r.architecturalRole === 'OPEN_CIRCULATION' || r.tags?.includes('circulation:open-gallery'));
    if (!isSliverCandidate) return false;
    const bb = polygonBoundingBox(r.boundary);
    return r.area < 150_000 || (r.id.includes('__p') && r.area < 250_000 && Math.min(bb.width, bb.height) < 500);
  };
  const isOpenCarveHost = (r: Room): boolean =>
    !r.openToSky &&
    r.spaceUse === 'COMMON' &&
    r.type !== RoomType.Parking &&
    r.type !== RoomType.Staircase &&
    r.type !== RoomType.Lift &&
    r.type !== RoomType.ServiceShaft &&
    r.type !== RoomType.Bathroom &&
    r.architecturalRole !== 'STAIR_ENCLOSURE' &&
    r.architecturalRole !== 'STAIR_MUMTY' &&
    r.architecturalRole !== 'LIFT_SHAFT' &&
    r.architecturalRole !== 'SERVICE_SHAFT';
  for (let pass = 0; pass < 4; pass++) {
    let mergedAny = false;
    for (let si = nextRooms.length - 1; si >= 0; si--) {
      const sliver = nextRooms[si]!;
      if (!isMergeableCarvedSliver(sliver)) continue;
      const sBb = polygonBoundingBox(sliver.boundary);
      const sRing = toRing(sliver.boundary);
      const hosts = nextRooms
        .map((cand, idx) => ({ cand, idx }))
        .filter(({ cand, idx }) => {
          if (idx === si || !isOpenCarveHost(cand)) return false;
          const hBb = polygonBoundingBox(cand.boundary);
          return !(
            hBb.x + hBb.width < sBb.x - 5 ||
            sBb.x + sBb.width < hBb.x - 5 ||
            hBb.y + hBb.height < sBb.y - 5 ||
            sBb.y + sBb.height < hBb.y - 5
          );
        })
        .sort((a, b) => b.cand.area - a.cand.area);
      for (const { cand, idx } of hosts) {
        try {
          const u = polygonClipping.union([[toRing(cand.boundary)]], [[sRing]]);
          if (u.length !== 1 || u[0]!.length !== 1) continue;
          const mergedPoly: Polygon = { points: u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
          const mergedArea = polygonArea(mergedPoly);
          if (!isValidPolygon(mergedPoly) || Math.abs(mergedArea - (cand.area + sliver.area)) > 5) continue;
          const mb = polygonBoundingBox(mergedPoly);
          nextRooms[idx] = { ...cand, ...mb, boundary: mergedPoly, area: mergedArea };
          nextRooms.splice(si, 1);
          mergedAny = true;
          break;
        } catch {
          // leave unmerged if polygon-clipping rejects a degenerate vertex
        }
      }
    }
    if (!mergedAny) break;
  }
  // Clipping a parking bay can calculate the same oblique junction from
  // opposite edges. Reuse clearance-strip vertices on the cut aisle, never
  // move surveyed geometry, parking corners, or a measurable crossing.
  const junctions = nextRooms.filter(r => r.id.startsWith('stilt__clear_')).flatMap(r => r.boundary.points);
  for (const [i,r] of nextRooms.entries()) {
    if (!r.id.startsWith('stilt__driveway_') || !r.id.includes('__p')) continue;
    const points = r.boundary.points.map(p => junctions.find(q => Math.hypot(p.x-q.x,p.y-q.y) <= 1e-6) ?? p);
    const boundary = {points};
    if (points.every((p,j) => p === r.boundary.points[j]) || !isValidPolygon(boundary)) continue;
    nextRooms[i] = { ...r, ...polygonBoundingBox(boundary), boundary, area: polygonArea(boundary) };
  }
  const { walls: nextWalls, doors: nextDoors } = rebuildServiceFloorWallsAndDoors(floor, nextRooms);
  return { ...floor, rooms: nextRooms, walls: nextWalls, doors: nextDoors };
}

// ─── Sheet 2 Solver: STILT_PARKING_PLAN (Delta = 0.000 mm²) ──────────────────

export interface StiltParkingSheetResult {
  readonly floor: Floor;
  readonly carBaysCount: number;
  readonly bikeBaysCount: number;
  readonly audit: SheetLedgerAudit;
}

export function solveStiltParkingSheet(
  config: MultiSheetApartmentConfig,
  envelope: Box2D,
  macro: MacroPartition,
  stackParams: BuildingStackParameters,
  measuredPlate = false,
  plateBoundary?: Polygon,
  wing?: ExactPlate['wing'],
): StiltParkingSheetResult {
  const floorId = 'floor_stilt_00';
  const rooms: Room[] = [];
  const doors: Door[] = [];
  const columns: Column[] = [];

  // 1. Locked Vertical Core (Staircases, Lifts, Lobby, Shafts)
  // Must match typical floor coordinates exactly to the millimeter, and must
  // place EVERY element: a split-core organization has more than two stairs or
  // lifts, and a shaft that exists above but not here would have stilt slab
  // driven through it.
  const stair1 = createBoxRoom({
    id: 'stilt__stair_1',
    name: 'Staircase 01 (Main)',
    type: RoomType.Staircase,
    spaceUse: 'CORE',
    box: macro.stairBoxes[0]!,
    floorId,
    tags: ['core:stair'],
  });
  rooms.push(stair1);

  for (let i = 1; i < macro.stairBoxes.length; i++) {
    rooms.push(createBoxRoom({
      id: `stilt__stair_${i + 1}`,
      name: i === 1 ? 'Staircase 02 (Fire Escape)' : `Staircase 0${i + 1}`,
      type: RoomType.Staircase,
      spaceUse: 'CORE',
      box: macro.stairBoxes[i]!,
      floorId,
      tags: ['core:stair'],
    }));
  }

  const lift1 = createBoxRoom({
    id: 'stilt__lift_1',
    name: 'Passenger Lift 01',
    type: RoomType.Lift,
    spaceUse: 'CORE',
    box: macro.liftBoxes[0]!,
    floorId,
    tags: ['core:lift'],
  });
  rooms.push(lift1);

  for (let i = 1; i < macro.liftBoxes.length; i++) {
    rooms.push(createBoxRoom({
      id: `stilt__lift_${i + 1}`,
      name: i === 1 ? 'Stretcher / Fire Lift 02' : `Passenger Lift 0${i + 1}`,
      type: RoomType.Lift,
      spaceUse: 'CORE',
      box: macro.liftBoxes[i]!,
      floorId,
      tags: ['core:lift'],
    }));
  }

  // Every lobby and corridor of the chosen organization is repeated at stilt
  // level. Placing only the primary pair would leave the secondary circulation
  // of a courtyard or split-core plan as unassigned area, which fails the
  // planar area ledger, and would put stilt slab where a corridor runs above.
  // An organization may have no separate lift lobby, where the cars open
  // straight onto the corridor. Place a lobby room only for a real one.
  const stiltLobbyBoxes = macroLobbyBoxes(macro);
  const entry = config.structuralLayoutMode==='PROVISIONAL_EXISTING_PROFILE' &&
    !!plateBoundary && measuredPlate && perimeterParking(config,envelope) &&
    macroCorridorBoxes(macro).length>0;
  const paired = stiltLobbyBoxes.length>1;
  // The west duct already separates the entrance from the second lobby.
  // Reuse its landing once, without carving another strip out of the lobby.
  const landing = entry && paired && macro.shaftTags?.some(tags => tags.includes('shaft:west-landing'))
    ? stiltLobbyBoxes[2] : undefined;
  const arrival = entry ? (paired ? landing ?? {...stiltLobbyBoxes[1]!,w:1800} : macroCorridorBoxes(macro)[0]!) : undefined;
  for (let i = 0; i < stiltLobbyBoxes.length; i++) {
    if (landing && i === 2) continue;
    rooms.push(createBoxRoom({
      id: i === 0 ? 'stilt__core_lobby' : `stilt__core_lobby_${i + 1}`,
      architecturalRole: 'LIFT_LOBBY',
      name: stiltLobbyBoxes.length > 1 ? `Stilt Lift Lobby 0${i + 1}` : 'Stilt Central Lift Lobby',
      type: RoomType.Corridor,
      spaceUse: 'CORE',
      box: entry && !landing && i===1 ? {...stiltLobbyBoxes[i]!,x:stiltLobbyBoxes[i]!.x+1800,w:stiltLobbyBoxes[i]!.w-1800} : stiltLobbyBoxes[i]!,
      floorId,
      tags: ['core:lobby'],
    }));
  }

  const stiltCorridorBoxes = macroCorridorBoxes(macro);
  for (let i = 0; i < stiltCorridorBoxes.length; i++) {
    if(entry && !paired) continue;
    rooms.push(createBoxRoom({
      id: i === 0 ? 'stilt__corridor_spine' : `stilt__corridor_spine_${i + 1}`,
      name: stiltCorridorBoxes.length > 1 ? `Stilt Circulation Spine 0${i + 1}` : 'Stilt Central Circulation Spine',
      type: RoomType.Corridor,
      spaceUse: 'CORE',
      box: stiltCorridorBoxes[i]!,
      floorId,
      tags: ['core:corridor'],
    }));
  }
  const stiltCorridor = rooms.find(r => r.id === 'stilt__corridor_spine')!;
  const stiltLobby = rooms.find(r => r.id === 'stilt__core_lobby') ?? stiltCorridor;

  for (let s = 0; s < macro.shaftBoxes.length; s++) {
    const shaft = createBoxRoom({
      id: `stilt__shaft_${s + 1}`,
      architecturalRole: macro.shaftRoles?.[s],
      name: macro.shaftRoles?.[s] === 'OPEN_TO_SKY_VOID' ? 'Open-to-sky courtyard at stilt' : `MEP Service Shaft 0${s + 1}`,
      type: RoomType.ServiceShaft,
      spaceUse: 'SERVICE',
      box: macro.shaftBoxes[s]!,
      floorId,
      tags: ['core:shaft', ...(macro.shaftTags?.[s] ?? [])],
    });
    rooms.push(shaft);
  }

  // 2. West Wing: Indoor Amenities + Parking Zone A
  // Sliced completely across macro.flatBoxes[0]
  const westBox = macro.flatBoxes[0]!;
  const amenityH = measuredPlate ? Math.min(4200, westBox.h - 5750) : snap10(westBox.h * 0.42);
  const westParkH = westBox.h - amenityH;

  // Stilt Indoor Amenities: Grand Lobby, Society Office, Gym, Multipurpose Hall, Meter Room, Toilet
  const amenityBox: Box2D = { x: westBox.x, y: westBox.y, w: westBox.w, h: amenityH };
  const amLobbyW = snap10(amenityBox.w * 0.40);
  const amOfficeW = snap10(amenityBox.w * 0.25);
  const amGymW = amenityBox.w - (amLobbyW + amOfficeW);

  const grandLobby = createBoxRoom({
    id: 'stilt__grand_lobby',
    architecturalRole: 'ENCLOSED_HABITABLE',
    name: arrival ? 'North entrance foyer' : wing ? 'Amenity foyer' : 'Grand Entrance Double-Height Lobby',
    type: RoomType.Foyer,
    spaceUse: 'COMMON',
    box: arrival ?? { x: amenityBox.x, y: amenityBox.y, w: amLobbyW, h: amenityBox.h },
    floorId,
  });
  rooms.push(grandLobby);
  if(arrival) rooms.push(createBoxRoom({id:'stilt__amenity_apron',floorId,
    architecturalRole:'OPEN_CIRCULATION',name:'Open amenity apron',type:RoomType.Corridor,spaceUse:'COMMON',
    box:{x:amenityBox.x,y:amenityBox.y,w:amLobbyW,h:amenityBox.h}}));

  const rawOfficeH = snap10(amenityBox.h * 0.65);
  const officeH = config.stiltAmenities.driverStaffToilet && amenityBox.h >= 2400
    ? Math.min(rawOfficeH, amenityBox.h - 1200)
    : rawOfficeH;
  const toiletH = amenityBox.h - officeH;

  const office = createBoxRoom({
    id: 'stilt__society_office',
    architecturalRole: config.stiltAmenities.societyOffice ? 'ENCLOSED_SERVICE' : 'OPEN_CIRCULATION',
    name: config.stiltAmenities.societyOffice ? 'Society Administrative Office' : 'Open stilt circulation',
    type: RoomType.Custom,
    spaceUse: 'COMMON',
    box: { x: amenityBox.x + amLobbyW, y: amenityBox.y, w: amOfficeW, h: officeH },
    floorId,
  });
  rooms.push(office);

  const staffToilet = createBoxRoom({
    id: 'stilt__staff_toilet',
    architecturalRole: config.stiltAmenities.driverStaffToilet ? 'ENCLOSED_SERVICE' : 'OPEN_CIRCULATION',
    name: config.stiltAmenities.driverStaffToilet ? 'Driver & Maintenance Staff Toilet' : 'Open stilt circulation',
    type: RoomType.Bathroom,
    spaceUse: 'SERVICE',
    box: { x: amenityBox.x + amLobbyW, y: amenityBox.y + officeH, w: amOfficeW, h: toiletH },
    floorId,
  });
  rooms.push(staffToilet);

  const gymH = snap10(amenityBox.h * 0.70);
  const meterH = amenityBox.h - gymH;

  const gym = createBoxRoom({
    id: 'stilt__gymnasium',
    architecturalRole: config.stiltAmenities.fitnessGymnasium ? 'ENCLOSED_SERVICE' : 'OPEN_CIRCULATION',
    name: config.stiltAmenities.fitnessGymnasium ? 'Fitness Center & Health Gymnasium' : 'Open stilt circulation',
    type: RoomType.Custom,
    spaceUse: 'COMMON',
    box: { x: amenityBox.x + amLobbyW + amOfficeW, y: amenityBox.y, w: amGymW, h: gymH },
    floorId,
  });
  rooms.push(gym);

  const meterRoom = createBoxRoom({
    id: 'stilt__meter_bms_room',
    architecturalRole: config.stiltAmenities.meterBmsRoom ? 'ENCLOSED_SERVICE' : 'OPEN_CIRCULATION',
    name: config.stiltAmenities.meterBmsRoom ? 'Electric Meter & BMS Control Room' : 'Open stilt circulation',
    type: RoomType.Custom,
    spaceUse: 'SERVICE',
    box: { x: amenityBox.x + amLobbyW + amOfficeW, y: amenityBox.y + gymH, w: amGymW, h: meterH },
    floorId,
  });
  rooms.push(meterRoom);

  // Stilt Parking Zone A (West South) & Zone B (East Wing): Car bays + 2W bays + Driveway
  let carBaysCount = 0;
  let bikeBaysCount = 0;

  const packParkingBox = (box: Box2D, zoneKey: string) => {
    // Standard Indian car stall is 2,500 x 5,000 mm abutting a clear driveway aisle
    // (>= 3,600 mm one-way or >= 6,000 mm two-way). Never create an aisle narrower than 3,600 mm.
    const stallWidth = 2500;
    const stallDepth = 5000;
    const minOneWayAisle = 3600;
    const minTwoWayAisle = 6000;

    const horizFit = box.w >= stallWidth && box.h >= stallDepth + minOneWayAisle;
    const horizDouble = horizFit && box.h >= 2 * stallDepth + minTwoWayAisle;
    const horizCount = horizFit ? Math.floor(box.w / stallWidth) * (horizDouble ? 2 : 1) : 0;

    const vertFit = box.h >= stallWidth && box.w >= stallDepth + minOneWayAisle;
    const vertDouble = vertFit && box.w >= 2 * stallDepth + minTwoWayAisle;
    const vertCount = vertFit ? Math.floor(box.h / stallWidth) * (vertDouble ? 2 : 1) : 0;

    if (horizCount === 0 && vertCount === 0) {
      rooms.push(
        createBoxRoom({
          id: `stilt__driveway_${zoneKey}`,
          architecturalRole: Math.min(box.w, box.h) >= minOneWayAisle ? 'VEHICLE_AISLE' : 'OPEN_CIRCULATION',
          name: Math.min(box.w, box.h) >= minOneWayAisle
            ? `Stilt Vehicular Driveway & Maneuvering Aisle (${zoneKey})`
            : `Stilt Circulation Apron (${zoneKey})`,
          type: RoomType.Corridor,
          spaceUse: 'COMMON',
          box,
          floorId,
        }),
      );
      return;
    }

    const emitBikeOrRemainder = (rx: number, ry: number, rw: number, rh: number) => {
      // Subdivide remainder strips into real 1,000 × 2,000 mm two-wheeler bays
      // so every marked parking room has valid stall geometry and B-XX naming.
      const alongX = rw >= 1000 && rh >= 2000;
      const alongY = rw >= 2000 && rh >= 1000;
      const countX = alongX ? Math.floor(rw / 1000) * Math.floor(rh / 2000) : 0;
      const countY = alongY ? Math.floor(rh / 1000) * Math.floor(rw / 2000) : 0;
      if (countX === 0 && countY === 0) {
        rooms.push(createBoxRoom({
          id: `stilt__open_remainder_${zoneKey}_${rooms.length}`,
          name: 'Open parking remainder (not a vehicle bay)',
          type: RoomType.Foyer, spaceUse: 'COMMON',
          box: { x: rx, y: ry, w: rw, h: rh }, floorId,
        }));
        return;
      }
      const bikeW = countX >= countY ? 1000 : 2000;
      const bikeH = countX >= countY ? 2000 : 1000;
      const cols = Math.floor(rw / bikeW);
      const rows = Math.floor(rh / bikeH);
      for (let rr = 0; rr < rows; rr++) {
        for (let cc = 0; cc < cols; cc++) {
          bikeBaysCount++;
          const tag = `B-${String(bikeBaysCount).padStart(2, '0')}`;
          rooms.push(createBoxRoom({
            id: `stilt__bike_bay_b${String(bikeBaysCount).padStart(2, '0')}`,
            architecturalRole: 'PARKING_BAY',
            name: `${tag} Two-Wheeler Bay (1.0x2.0m)`,
            type: RoomType.Parking, spaceUse: 'COMMON',
            box: { x: rx + cc * bikeW, y: ry + rr * bikeH, w: bikeW, h: bikeH },
            floorId, tags: [`parking:${tag}`],
          }));
        }
      }
      const usedW = cols * bikeW, usedH = rows * bikeH;
      if (rw > usedW) {
        rooms.push(createBoxRoom({
          id: `stilt__open_remainder_${zoneKey}_${rooms.length}`,
          name: 'Open parking remainder (not a vehicle bay)',
          type: RoomType.Foyer, spaceUse: 'COMMON',
          box: { x: rx + usedW, y: ry, w: rw - usedW, h: usedH }, floorId,
        }));
      }
      if (rh > usedH) {
        rooms.push(createBoxRoom({
          id: `stilt__open_remainder_${zoneKey}_${rooms.length}`,
          name: 'Open parking remainder (not a vehicle bay)',
          type: RoomType.Foyer, spaceUse: 'COMMON',
          box: { x: rx, y: ry + usedH, w: rw, h: rh - usedH }, floorId,
        }));
      }
    };

    if (vertCount > horizCount) {
      // Rotated layout: 5,000 mm deep (X) x 2,500 mm wide (Y) stalls abutting a clear vertical aisle.
      const numRows = Math.floor(box.h / stallWidth);
      const stallsH = numRows * stallWidth;
      const remH = box.h - stallsH;

      // West Column of Car Bays (5,000 x 2,500 mm, C-01..)
      for (let r = 0; r < numRows; r++) {
        carBaysCount++;
        const num = String(carBaysCount).padStart(2, '0');
        const tag = `C-${num}`;
        const bayId = `stilt__car_bay_p${num}`;
        rooms.push(
          createBoxRoom({
            id: bayId,
            architecturalRole: 'PARKING_BAY',
            name: `${tag} Covered Car Bay (2.5x5.0m)`,
            type: RoomType.Parking,
            spaceUse: 'COMMON',
            box: { x: box.x, y: box.y + r * stallWidth, w: stallDepth, h: stallWidth },
            floorId,
            tags: [`parking:${tag}`],
          }),
        );
      }

      if (remH > 0) emitBikeOrRemainder(box.x, box.y + stallsH, stallDepth, remH);

      if (vertDouble) {
        const eastX = box.x + box.w - stallDepth;
        for (let r = 0; r < numRows; r++) {
          carBaysCount++;
          const num = String(carBaysCount).padStart(2, '0');
          const tag = `C-${num}`;
          const bayId = `stilt__car_bay_p${num}`;
          rooms.push(
            createBoxRoom({
              id: bayId,
              architecturalRole: 'PARKING_BAY',
              name: `${tag} Covered Car Bay (2.5x5.0m)`,
              type: RoomType.Parking,
              spaceUse: 'COMMON',
              box: { x: eastX, y: box.y + r * stallWidth, w: stallDepth, h: stallWidth },
              floorId,
              tags: [`parking:${tag}`],
            }),
          );
        }

        if (remH > 0) emitBikeOrRemainder(eastX, box.y + stallsH, stallDepth, remH);

        const driveW = box.w - 2 * stallDepth;
        rooms.push(
          createBoxRoom({
            id: `stilt__driveway_${zoneKey}`,
            architecturalRole: 'VEHICLE_AISLE',
            name: `Two-Way Vehicular Driveway (${(driveW / 1000).toFixed(1)}m Clear)`,
            type: RoomType.Corridor,
            spaceUse: 'COMMON',
            box: { x: box.x + stallDepth, y: box.y, w: driveW, h: box.h },
            floorId,
            tags: ['driveway:two_way'],
          }),
        );
      } else {
        const driveW = box.w - stallDepth;
        rooms.push(
          createBoxRoom({
            id: `stilt__driveway_${zoneKey}`,
            architecturalRole: 'VEHICLE_AISLE',
            name: `${driveW >= minTwoWayAisle ? 'Two-Way' : 'One-Way'} Vehicular Driveway (${(driveW / 1000).toFixed(1)}m Clear)`,
            type: RoomType.Corridor,
            spaceUse: 'COMMON',
            box: { x: box.x + stallDepth, y: box.y, w: driveW, h: box.h },
            floorId,
            tags: [driveW >= minTwoWayAisle ? 'driveway:two_way' : 'driveway:one_way'],
          }),
        );
      }
      return;
    }

    const numStalls = Math.floor(box.w / stallWidth);
    const stallsW = numStalls * stallWidth;
    const remW = box.w - stallsW;
    // Double-loaded only when the remaining central driveway is >= 6,000 mm (two-way).
    const isDoubleLoaded = box.h >= 2 * stallDepth + minTwoWayAisle;

    // North Row of Car Bays (2,500 x 5,000 mm, C-01..)
    for (let s = 0; s < numStalls; s++) {
      carBaysCount++;
      const num = String(carBaysCount).padStart(2, '0');
      const tag = `C-${num}`;
      const bayId = `stilt__car_bay_p${num}`;
      rooms.push(
        createBoxRoom({
          id: bayId,
          architecturalRole: 'PARKING_BAY',
          name: `${tag} Covered Car Bay (2.5x5.0m)`,
          type: RoomType.Parking,
          spaceUse: 'COMMON',
          box: { x: box.x + s * stallWidth, y: box.y, w: stallWidth, h: stallDepth },
          floorId,
          tags: [`parking:${tag}`],
        }),
      );
    }

    // North Remainder Two-Wheeler Bays
    if (remW > 0) emitBikeOrRemainder(box.x + stallsW, box.y, remW, stallDepth);

    if (isDoubleLoaded) {
      // South Row of Car Bays (2,500 x 5,000 mm, C-01..)
      const southY = box.y + box.h - stallDepth;
      for (let s = 0; s < numStalls; s++) {
        carBaysCount++;
        const num = String(carBaysCount).padStart(2, '0');
        const tag = `C-${num}`;
        const bayId = `stilt__car_bay_p${num}`;
        rooms.push(
          createBoxRoom({
            id: bayId,
            architecturalRole: 'PARKING_BAY',
            name: `${tag} Covered Car Bay (2.5x5.0m)`,
            type: RoomType.Parking,
            spaceUse: 'COMMON',
            box: { x: box.x + s * stallWidth, y: southY, w: stallWidth, h: stallDepth },
            floorId,
            tags: [`parking:${tag}`],
          }),
        );
      }

      // South Remainder Two-Wheeler Bays
      if (remW > 0) emitBikeOrRemainder(box.x + stallsW, southY, remW, stallDepth);

      // Central Two-Way Driveway Aisle (>= 6,000 mm)
      const driveH = box.h - 2 * stallDepth;
      rooms.push(
        createBoxRoom({
          id: `stilt__driveway_${zoneKey}`,
          architecturalRole: 'VEHICLE_AISLE',
          name: `Two-Way Vehicular Driveway (${(driveH / 1000).toFixed(1)}m Clear)`,
          type: RoomType.Corridor,
          spaceUse: 'COMMON',
          box: { x: box.x, y: box.y + stallDepth, w: box.w, h: driveH },
          floorId,
          tags: ['driveway:two_way'],
        }),
      );
    } else {
      // Single Row + One-Way Driveway Aisle (>= 3,600 mm)
      const driveH = box.h - stallDepth;
      rooms.push(
        createBoxRoom({
          id: `stilt__driveway_${zoneKey}`,
          architecturalRole: 'VEHICLE_AISLE',
          name: `${driveH >= minTwoWayAisle ? 'Two-Way' : 'One-Way'} Vehicular Driveway (${(driveH / 1000).toFixed(1)}m Clear)`,
          type: RoomType.Corridor,
          spaceUse: 'COMMON',
          box: { x: box.x, y: box.y + stallDepth, w: box.w, h: driveH },
          floorId,
          tags: [driveH >= minTwoWayAisle ? 'driveway:two_way' : 'driveway:one_way'],
        }),
      );
    }
  };

  // Parking is packed into the parts of each flat footprint that are genuinely
  // free. The core is placed first, and in some organizations a corridor runs
  // the full length of the plot and crosses the flat footprints above; packing
  // a footprint wholesale would then drive parking stalls through that
  // corridor. So every zone is clipped against what has already been placed.
  const occupied = rooms.map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height }));

  const packFree = (rawBox: Box2D, zoneKey: string) => {
    // Keep stalls clear of 115–230 mm adjacent wall half-thicknesses (150 mm buffer strips,
    // emitted explicitly as OPEN_CIRCULATION so floor area conservation stays 0.000 mm²).
    const pad = 150;
    for (const free of subtractBoxes(rawBox, occupied)) {
      if (free.w < 2500 || free.h < 2500) continue;
      const canInset = free.w - 2 * pad >= 2500 && free.h - 2 * pad >= 5000 + 3600;
      const canInsetVert = free.h - 2 * pad >= 2500 && free.w - 2 * pad >= 5000 + 3600;
      if (canInset || canInsetVert) {
        const inner: Box2D = { x: free.x + pad, y: free.y + pad, w: free.w - 2 * pad, h: free.h - 2 * pad };
        const emitStrip = (suffix: string, sbox: Box2D) => {
          rooms.push(createBoxRoom({
            id: `stilt__clear_${zoneKey}_${rooms.length}_${suffix}`,
            architecturalRole: 'OPEN_CIRCULATION',
            name: 'Stilt wall clearance strip',
            type: RoomType.Corridor,
            spaceUse: 'COMMON',
            box: sbox,
            floorId,
            tags: ['STILT_CIRCULATION'],
          }));
        };
        emitStrip('n', { x: free.x, y: free.y, w: free.w, h: pad });
        emitStrip('s', { x: free.x, y: free.y + free.h - pad, w: free.w, h: pad });
        emitStrip('w', { x: free.x, y: free.y + pad, w: pad, h: free.h - 2 * pad });
        emitStrip('e', { x: free.x + free.w - pad, y: free.y + pad, w: pad, h: free.h - 2 * pad });
        packParkingBox(inner, zoneKey);
      } else {
        packParkingBox(free, zoneKey);
      }
      occupied.push(free);
    }
  };

  // Repeat the measured stall pattern under each actual dwelling. Never
  // fill the bounding rectangle across a facade recess or count an apron.
  function markStiltBay(bay: Box2D, index: number) {
    if (bay.h < 5750) {
      rooms.push(createBoxRoom({ id: 'stilt__access_balcony_' + index, name: 'Open stilt circulation',
        type: RoomType.Corridor, spaceUse: 'COMMON', architecturalRole: 'OPEN_CIRCULATION', box: bay, floorId }));
      return;
    }
    const start = bay.y + (index === 0 ? amenityH : 0);
    const top = start + 5350;
    const space = bay.w - 700;
    const bikes = Math.min(config.numTypicalFloors + 1, Math.floor((space-2500)/1000));
    const cars = Math.floor((space - bikes * 1000)/2500);
    const strip = (id: string, box: Box2D) => rooms.push(createBoxRoom({
      id:'stilt__access_'+(index ? index + '_' : '')+id, name:'Stilt circulation', type:RoomType.Corridor, spaceUse:'COMMON',
      architecturalRole:'OPEN_CIRCULATION', box, floorId,
    }));
    const mark = (name: string, box: Box2D) => rooms.push(createBoxRoom({
      id:'stilt__stall_'+name, name, type:RoomType.Parking, spaceUse:'COMMON',
      architecturalRole:'PARKING_BAY', tags:['parking:'+name], box, floorId,
    }));
    let cursor = bay.x + 350;
    strip('west',{x:bay.x,y:start,w:350,h:5350});
    strip('rear',{x:cursor,y:start,w:cars*2500,h:350});
    for (let i=0;i<cars;i++,cursor+=2500) {
      mark('C-'+(++carBaysCount),{x:cursor,y:top-5000,w:2500,h:5000});
    }
    strip('approach',{x:cursor,y:start,w:bikes*1000,h:3350});
    for (let i=0;i<bikes;i++,cursor+=1000) {
      mark('B-'+(++bikeBaysCount),{x:cursor,y:top-2000,w:1000,h:2000});
    }
    strip('east',{x:cursor,y:start,w:bay.x+bay.w-cursor,h:5350});
    strip('apron',{x:bay.x,y:top,w:bay.w,h:bay.y+bay.h-top});
  }
  if (measuredPlate && plateBoundary && perimeterParking(config,envelope)) {
    const rows = stiltRows(macro.flatBoxes,macro.coreBox,parkingGoals(config),entry,!!wing);
    for (const [index, bay] of macro.flatBoxes.entries()) {
      const cells = rows[index]!;
      if (!cells.length) { markStiltBay(bay,index); continue; }
      for (const [i,cell] of cells.entries()) {
        const { kind,...box } = cell;
        const id = 'stilt__frontage_' + index + '_' + i;
        if (kind === 'access') {
          rooms.push(createBoxRoom({ id, name:'Stilt circulation', type:RoomType.Corridor, spaceUse:'COMMON',
            architecturalRole:'OPEN_CIRCULATION',box,floorId }));
        } else {
          const name = kind === 'car' ? 'C-'+(++carBaysCount) : 'B-'+(++bikeBaysCount);
          rooms.push(createBoxRoom({ id, name, type:RoomType.Parking, spaceUse:'COMMON',
            architecturalRole:'PARKING_BAY', tags:['parking:'+name],box,floorId }));
        }
      }
    }
  } else if (measuredPlate) {
    macro.flatBoxes.forEach(markStiltBay);
  } else {
    packFree({ x: westBox.x, y: westBox.y + amenityH, w: westBox.w, h: westParkH }, 'west');
    for (let fb = 1; fb < macro.flatBoxes.length; fb++) {
      packFree(macro.flatBoxes[fb]!, `east_0${fb}`);
    }
  }

  // Zone C: the open strips an organization leaves between its flats and the
  // plot edge become surface parking at stilt level. Earlier partitions had the
  // flats tile everything but the core, so this was empty; a topology that sets
  // its building in leaves real area here, and packing it is what keeps the
  // stilt floor's area ledger exact.
  //
  // Each strip is clipped against everything already placed, so a strip that
  // is partly occupied contributes only its free remainder and parking can
  // never land on a corridor, stair or shaft.
  const freeStrips = macro.shaftBoxes.filter((box, i) =>
    macro.shaftRoles?.[i] === 'OPEN_TO_SKY_VOID' && box.w >= 2500 && box.h >= 2500,
  );
  let openZone = 0;
  if (!measuredPlate) for (const strip of freeStrips) packFree(strip, `open_0${++openZone}`);

  // 4. Generate Stilt Floor Walls
  const stiltBoundary = plateBoundary ?? rectPolygon(envelope.x, envelope.y, envelope.w, envelope.h);
  const walls = generateApartmentWalls(rooms, floorId, stiltBoundary, true, config.architectureOptions?.guardHeightMm);

  // Main Ground / Stilt Entrance Door on Grand Entrance Lobby exterior facade
  const lobbyExtWalls = walls
    .filter(w => w.roomIds.length === 1 && w.roomIds.includes(grandLobby.id) && w.boundaryRole === 'FULL_HEIGHT_WALL')
    .sort((a, b) => Math.hypot(b.endPoint.x - b.startPoint.x, b.endPoint.y - b.startPoint.y) - Math.hypot(a.endPoint.x - a.startPoint.x, a.endPoint.y - a.startPoint.y));
  const mainEntryWall = arrival ? lobbyExtWalls.find(w=>w.startPoint.y===arrival.y+arrival.h &&
    w.endPoint.y===w.startPoint.y) : lobbyExtWalls[0];
  if (mainEntryWall) {
    const wallLen = Math.hypot(mainEntryWall.endPoint.x - mainEntryWall.startPoint.x, mainEntryWall.endPoint.y - mainEntryWall.startPoint.y);
    const entryDoorW = arrival ? 1200 : wallLen >= 1800 ? 1500 : wallLen >= 1300 ? 1050 : 0;
    const entryPos = {
      x: arrival ? arrival.x+arrival.w/2 : snap10((mainEntryWall.startPoint.x + mainEntryWall.endPoint.x) / 2),
      y: arrival ? arrival.y+arrival.h : snap10((mainEntryWall.startPoint.y + mainEntryWall.endPoint.y) / 2),
    };
    if (entryDoorW > 0 && openingFitsApartmentWall(mainEntryWall, entryPos, entryDoorW)) {
      doors.push({
        id: 'door_stilt_grand_lobby_main_entrance',
        floorId,
        wallId: mainEntryWall.id,
        position: entryPos,
        width: entryDoorW,
        height: 2100,
        type: entryDoorW >= 1500 ? DoorType.Double : DoorType.Single,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [grandLobby.id, 'EXTERIOR'],
      });
      (mainEntryWall as { hasOpening: boolean }).hasOpening = true;
    }
  }
  // Ensure Grand Entrance Lobby also opens inward onto stilt circulation (not a closed box).
  if (!doors.some(d => d.connectsRooms.includes(grandLobby.id) && !d.connectsRooms.some(id => id === 'EXTERIOR' || id.endsWith('::EXTERIOR')))) {
    const interiorLobbyWalls = walls
      .filter(w => w.roomIds.length === 2 && w.roomIds.includes(grandLobby.id))
      .map(w => {
        const otherId = w.roomIds.find(id => id !== grandLobby.id)!;
        const other = rooms.find(r => r.id === otherId);
        const len = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
        const prio = !other ? 99 : other.tags?.includes('core:lobby') ? 0 : other.tags?.includes('core:corridor') ? 1 : other.architecturalRole === 'OPEN_CIRCULATION' || other.type === RoomType.Parking || other.type === RoomType.Corridor ? 2 : other.type === RoomType.Foyer ? 3 : 9;
        return { w, otherId, len, prio };
      })
      .filter(c => c.prio < 9 && c.len >= 1200)
      .sort((a, b) => a.prio - b.prio || b.len - a.len);
    const chosen = arrival ? undefined : interiorLobbyWalls[0];
    if (chosen) {
      const dw = Math.min(1500, Math.floor((chosen.len - 200) / 50) * 50);
      const pos = { x: (chosen.w.startPoint.x + chosen.w.endPoint.x) / 2, y: (chosen.w.startPoint.y + chosen.w.endPoint.y) / 2 };
      if (dw >= 1000 && openingFitsApartmentWall(chosen.w, pos, dw)) {
        doors.push({
          id: 'door_stilt_grand_lobby_circulation',
          floorId,
          wallId: chosen.w.id,
          position: pos,
          width: dw,
          height: 2100,
          type: DoorType.OpenPassage,
          swingDirection: SwingDirection.Inward,
          connectsRooms: [grandLobby.id, chosen.otherId],
        });
        (chosen.w as { hasOpening: boolean }).hasOpening = true;
      }
    }
  }

  // 5. Host-fitting Open Passage Walkthrough for Staircase 01 (Clean 1200mm, Zero Swinging Door)
  const dStair1 = createConnectingDoor('door_stilt_stair1', roomToBox(stiltLobby), roomToBox(stair1), 1200, { doorType: 'open_passage' });
  if (dStair1) {
    const hostWall = walls.find(w => w.roomIds.includes(stiltLobby.id) && w.roomIds.includes(stair1.id))
      ?? walls.find(w => openingFitsApartmentWall(w, { x: snap10(dStair1.rect.x + dStair1.rect.width / 2), y: snap10(dStair1.rect.y + dStair1.rect.height / 2) }, 1200));
    if (hostWall) {
      doors.push({
        id: dStair1.id,
        floorId,
        wallId: hostWall.id,
        position: { x: snap10(dStair1.rect.x + dStair1.rect.width / 2), y: snap10(dStair1.rect.y + dStair1.rect.height / 2) },
        width: 1200,
        height: 2100,
        type: DoorType.OpenPassage,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [stiltLobby.id, stair1.id],
      });
      (hostWall as { hasOpening: boolean }).hasOpening = true;
    }
  }

  const dLobbyCorr = stiltCorridor && stiltCorridor.id !== stiltLobby.id
    ? createConnectingDoor('door_stilt_lobby_corr', roomToBox(stiltLobby), roomToBox(stiltCorridor), 1500, { doorType: 'open_passage' })
    : null;
  if (dLobbyCorr) {
    const hostWall = walls.find(w => w.roomIds.includes(stiltLobby.id) && w.roomIds.includes(stiltCorridor.id))
      ?? walls.find(w => openingFitsApartmentWall(w, { x: snap10(dLobbyCorr.rect.x + dLobbyCorr.rect.width / 2), y: snap10(dLobbyCorr.rect.y + dLobbyCorr.rect.height / 2) }, 1500));
    if (hostWall) {
      doors.push({
        id: dLobbyCorr.id,
        floorId,
        wallId: hostWall.id,
        position: { x: snap10(dLobbyCorr.rect.x + dLobbyCorr.rect.width / 2), y: snap10(dLobbyCorr.rect.y + dLobbyCorr.rect.height / 2) },
        width: 1500,
        height: 2100,
        type: DoorType.OpenPassage,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [stiltLobby.id, stiltCorridor.id],
      });
      (hostWall as { hasOpening: boolean }).hasOpening = true;
    }
  }

  if (arrival || wing) {
    const linkWalk=(a:Room,b:Room,id:string)=>{
      const wall=walls.find(w=>w.roomIds.includes(a.id)&&w.roomIds.includes(b.id));
      if(!wall) throw new Error('Missing arrival connection '+id);
      const position={x:(wall.startPoint.x+wall.endPoint.x)/2,y:(wall.startPoint.y+wall.endPoint.y)/2};
      if(!openingFitsApartmentWall(wall,position,1500)) throw new Error('Insufficient passage on '+id);
      doors.push({id,floorId,wallId:wall.id,position,width:1500,height:2100,
        type:DoorType.OpenPassage,swingDirection:SwingDirection.Inward,connectsRooms:[a.id,b.id]});
      (wall as {hasOpening:boolean}).hasOpening=true;
    };
    if (arrival) {
      const north=rooms.find(r=>r.id==='stilt__core_lobby_2')??stiltLobby;
      if (landing && stiltLobbyBoxes[3]) {
        linkWalk(rooms.find(r=>r.id==='stilt__core_lobby_4')!,north,'door_stilt_alcove_lobby');
      }
      linkWalk(grandLobby,north,'door_stilt_foyer_lobby');
      if(paired) linkWalk(north,stiltCorridor,'door_stilt_spine_north');
    } else {
      const galleries = rooms.filter(r => r.tags.includes('core:corridor'));
      const halls = rooms.filter(r => r.tags.includes('core:lobby'));
      for (const hall of halls) for (const gallery of galleries) {
        if (hall !== stiltLobby || gallery !== stiltCorridor) {
          linkWalk(hall, gallery, 'door_' + hall.id + '_' + gallery.id);
        }
      }
      // A pinwheel can reach the perimeter through an open stilt apron.
      // A court or a stepped bridge can have its own exposed wall instead.
      const midpoint = (w: Wall) => ({ x:(w.startPoint.x+w.endPoint.x)/2, y:(w.startPoint.y+w.endPoint.y)/2 });
      const exits = walls.filter(w => w.roomIds.length === 1 && openingFitsApartmentWall(w, midpoint(w), 1500));
      const aprons = rooms.filter(r => r.architecturalRole === 'OPEN_CIRCULATION');
      const approach = [...galleries, ...aprons].find(r =>
        exits.some(w => w.roomIds.includes(r.id)) && (galleries.includes(r) ||
          walls.some(w => w.roomIds.includes(r.id) && galleries.some(g => w.roomIds.includes(g.id)) &&
            openingFitsApartmentWall(w,midpoint(w),1500))));
      if (approach) {
        if (!galleries.includes(approach)) {
          const gallery = galleries.find(g => walls.some(w => w.roomIds.includes(g.id) &&
            w.roomIds.includes(approach.id) && openingFitsApartmentWall(w,midpoint(w),1500)))!;
          linkWalk(gallery, approach, 'door_stilt_wing_apron');
        }
        const exit = exits.find(w => w.roomIds.includes(approach.id))!;
        doors.push({ id:'door_stilt_wing_entry', floorId, wallId:exit.id, position:midpoint(exit),
          width:1500, height:2100, type:DoorType.OpenPassage, swingDirection:SwingDirection.Inward,
          connectsRooms:[approach.id, 'EXTERIOR'] });
        (exit as {hasOpening:boolean}).hasOpening = true;
      }
    }
  }

  // Match the residential bank. A parking sheet with lift rectangles
  // but no openings to their respective lobbies strands the shafts.
  if (measuredPlate && plateBoundary) {
    const lobbies = rooms.filter(r=>r.architecturalRole==='LIFT_LOBBY');
    const lifts = rooms.filter(r=>r.type===RoomType.Lift);
    for (const [i,lift] of lifts.entries()) {
      const lobby = lobbies[i] ?? lobbies[0]!;
      const wall = walls.find(w=>w.roomIds.includes(lift.id) && w.roomIds.includes(lobby.id));
      if (!wall) throw new Error('Missing stilt lift landing wall.');
      const position = { x:(wall.startPoint.x+wall.endPoint.x)/2, y:(wall.startPoint.y+wall.endPoint.y)/2 };
      if (!openingFitsApartmentWall(wall,position,1050)) throw new Error('Insufficient stilt lift landing width.');
      doors.push({id:'door_stilt_lift_'+(i+1),floorId,wallId:wall.id,position,
        width:1050,height:2100,type:DoorType.Sliding,swingDirection:SwingDirection.Inward,
        connectsRooms:[lobby.id,lift.id]});
      (wall as {hasOpening:boolean}).hasOpening=true;
    }
  } else {
    const lifts = rooms.filter(r => r.type === RoomType.Lift);
    for (const [i, lift] of lifts.entries()) {
      if (doors.some(d => d.connectsRooms.includes(lift.id))) continue;
      const liftWall = walls
        .filter(w => w.roomIds.length === 2 && w.roomIds.includes(lift.id))
        .map(w => {
          const otherId = w.roomIds.find(id => id !== lift.id)!;
          const other = rooms.find(r => r.id === otherId);
          const len = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
          const prio = !other ? 99 : other.architecturalRole === 'LIFT_LOBBY' ? 0 : other.type === RoomType.Corridor ? 1 : other.spaceUse === 'COMMON' ? 2 : 9;
          return { w, otherId, len, prio };
        })
        .filter(c => c.prio < 9 && c.len >= 1100)
        .sort((a, b) => a.prio - b.prio || b.len - a.len)[0];
      if (!liftWall) continue;
      const dw = Math.min(1050, Math.floor((liftWall.len - 200) / 50) * 50);
      const pos = { x: (liftWall.w.startPoint.x + liftWall.w.endPoint.x) / 2, y: (liftWall.w.startPoint.y + liftWall.w.endPoint.y) / 2 };
      if (dw >= 900 && openingFitsApartmentWall(liftWall.w, pos, dw)) {
        doors.push({
          id: `door_stilt_lift_${i + 1}`,
          floorId,
          wallId: liftWall.w.id,
          position: pos,
          width: dw,
          height: 2100,
          type: DoorType.Sliding,
          swingDirection: SwingDirection.Inward,
          connectsRooms: [liftWall.otherId, lift.id],
        });
        (liftWall.w as { hasOpening: boolean }).hasOpening = true;
      }
    }
  }

  // Ensure enclosed stilt amenity rooms (Society Office, Gymnasium) have real doors.
  for (const amenity of [office, gym]) {
    if (!amenity || amenity.architecturalRole !== 'ENCLOSED_SERVICE') continue;
    if (doors.some(d => d.connectsRooms.includes(amenity.id))) continue;
    const hostCand = walls
      .filter(w => w.roomIds.length === 2 && w.roomIds.includes(amenity.id))
      .map(w => {
        const otherId = w.roomIds.find(id => id !== amenity.id)!;
        const other = rooms.find(r => r.id === otherId);
        const len = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
        const prio = !other ? 99
          : other.id === grandLobby.id ? 0
          : other.architecturalRole === 'OPEN_CIRCULATION' || other.type === RoomType.Corridor ? 1
          : other.spaceUse === 'COMMON' && other.architecturalRole !== 'ENCLOSED_SERVICE' ? 2
          : amenity.id === gym.id && other.id === office.id ? 3
          : 9;
        return { w, otherId, len, prio };
      })
      .filter(c => c.prio < 9 && c.len >= 1100)
      .sort((a, b) => a.prio - b.prio || b.len - a.len)[0];
    if (!hostCand) continue;
    const dw = Math.min(1000, Math.floor((hostCand.len - 200) / 50) * 50);
    const pos = { x: (hostCand.w.startPoint.x + hostCand.w.endPoint.x) / 2, y: (hostCand.w.startPoint.y + hostCand.w.endPoint.y) / 2 };
    if (dw >= 900 && openingFitsApartmentWall(hostCand.w, pos, dw)) {
      doors.push({
        id: `door_${amenity.id}_entry`,
        floorId,
        wallId: hostCand.w.id,
        position: pos,
        width: dw,
        height: 2100,
        type: DoorType.Single,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [amenity.id, hostCand.otherId],
      });
      (hostCand.w as { hasOpening: boolean }).hasOpening = true;
    }
  }

  // Ensure the stilt entrance lobby/amenity component connects through to the
  // vertical core lobby/corridor component (e.g. exact L-shape where society_office
  // separates grand_lobby from core_lobby_2) using real >= 1000 mm openings.
  {
    const isCommonCore = (r: Room) => r.spaceUse === 'COMMON' || r.spaceUse === 'CORE';
    const eligible = rooms.filter(isCommonCore);
    const computeReached = (seedId: string) => {
      const adj = new Map<string, Set<string>>();
      for (const r of eligible) adj.set(r.id, new Set());
      for (const d of doors) {
        if (d.connectsRooms.length === 2 && adj.has(d.connectsRooms[0]) && adj.has(d.connectsRooms[1])) {
          adj.get(d.connectsRooms[0])!.add(d.connectsRooms[1]);
          adj.get(d.connectsRooms[1])!.add(d.connectsRooms[0]);
        }
      }
      for (const w of walls) {
        if (w.boundaryRole !== 'OPEN_BOUNDARY' || w.roomIds.length !== 2) continue;
        if (Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) < 900) continue;
        const rA = rooms.find(r => r.id === w.roomIds[0]);
        const rB = rooms.find(r => r.id === w.roomIds[1]);
        if (rA && rB && adj.has(rA.id) && adj.has(rB.id) &&
            rA.type !== RoomType.Staircase && rB.type !== RoomType.Staircase &&
            rA.type !== RoomType.Lift && rB.type !== RoomType.Lift) {
          adj.get(rA.id)!.add(rB.id);
          adj.get(rB.id)!.add(rA.id);
        }
      }
      const seen = new Set<string>([seedId]);
      const q = [seedId];
      for (let i = 0; i < q.length; i++) {
        for (const n of adj.get(q[i]!) ?? []) {
          if (!seen.has(n)) { seen.add(n); q.push(n); }
        }
      }
      return seen;
    };
    const rootId = grandLobby.id;
    for (let iter = 0; iter < 6; iter++) {
      const reached = computeReached(rootId);
      if (reached.has(stiltLobby.id) && eligible.every(r => reached.has(r.id))) break;
      const cands = walls
        .filter(w => {
          if (w.roomIds.length !== 2 || w.hasOpening) return false;
          const [a, b] = w.roomIds;
          const inA = reached.has(a!), inB = reached.has(b!);
          if (inA === inB) return false;
          const rA = rooms.find(r => r.id === a), rB = rooms.find(r => r.id === b);
          if (!rA || !rB || !isCommonCore(rA) || !isCommonCore(rB)) return false;
          if (rA.type === RoomType.Lift || rB.type === RoomType.Lift || rA.type === RoomType.Staircase || rB.type === RoomType.Staircase) return false;
          return Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) >= 1200;
        })
        .sort((a, b) => {
          const score = (w: Wall) => {
            const rOther = rooms.find(r => !reached.has(r.id) && w.roomIds.includes(r.id));
            return (rOther?.tags?.includes('core:lobby') ? 0 : rOther?.tags?.includes('core:corridor') ? 1 : rOther?.architecturalRole === 'OPEN_CIRCULATION' ? 2 : 3);
          };
          return score(a) - score(b) || Math.hypot(b.endPoint.x - b.startPoint.x, b.endPoint.y - b.startPoint.y) - Math.hypot(a.endPoint.x - a.startPoint.x, a.endPoint.y - a.startPoint.y);
        });
      const chosen = cands[0];
      if (!chosen) break;
      const len = Math.hypot(chosen.endPoint.x - chosen.startPoint.x, chosen.endPoint.y - chosen.startPoint.y);
      const dw = Math.min(1200, Math.floor((len - 200) / 50) * 50);
      const pos = { x: (chosen.startPoint.x + chosen.endPoint.x) / 2, y: (chosen.startPoint.y + chosen.endPoint.y) / 2 };
      if (dw < 900 || !openingFitsApartmentWall(chosen, pos, dw)) break;
      doors.push({
        id: `door_stilt_component_link_${iter + 1}`,
        floorId,
        wallId: chosen.id,
        position: pos,
        width: dw,
        height: 2100,
        type: DoorType.OpenPassage,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [chosen.roomIds[0]!, chosen.roomIds[1]!],
      });
      (chosen as { hasOpening: boolean }).hasOpening = true;
    }
  }

  // 6. Structural RCC Columns (S-COLS): Deduplicated, sequentially numbered C1..CN, zero balcony outer corners
  const tempFloor: Floor = {
    id: floorId,
    buildingId: 'apartment_building',
    level: 0,
    name: 'STILT_PARKING_PLAN',
    floorHeight: stackParams.stiltHeightMm,
    boundary: stiltBoundary,
    rooms,
    walls,
    doors,
    windows: [],
    stairs: [],
    columns: [],
  };
  if (config.structuralLayoutMode === 'PROVISIONAL_EXISTING_PROFILE') columns.push(...deriveCleanStructuralColumns(tempFloor, envelope));

  const rawStiltFloor: Floor = {
    id: floorId,
    buildingId: 'apartment_building',
    level: 0,
    name: 'STILT_PARKING_PLAN',
    floorHeight: stackParams.stiltHeightMm,
    boundary: stiltBoundary,
    rooms,
    walls,
    doors,
    windows: [],
    stairs: [],
    columns,
  };
  const floor: Floor = measuredPlate ? rawStiltFloor : sanitizeParkingBaysForPhysicalClearance(rawStiltFloor);
  if (!measuredPlate) {
    carBaysCount = floor.rooms.filter(r => r.type === RoomType.Parking && !r.tags.includes('STILT_CIRCULATION') && (r.tags.includes('parking:kind:CAR_STALL') || /^C[- ]?\d+/i.test(r.name))).length;
    bikeBaysCount = floor.rooms.filter(r => r.type === RoomType.Parking && !r.tags.includes('STILT_CIRCULATION') && (r.tags.includes('parking:kind:BIKE_STALL') || /^B[- ]?\d+/i.test(r.name))).length;
  }

  const ledger = measureApartmentAreaLedger(floor);
  const audit: SheetLedgerAudit = {
    sheetId: 'sheet_02_stilt_plan',
    sheetName: 'Sheet 02: Stilt Floor Parking & Amenities Plan',
    grossAreaMm2: ledger.gross,
    accountedAreaMm2: ledger.accounted,
    deltaMm2: ledger.delta,
    unassignedMm2: ledger.unassigned,
    isPlanarConserved: Math.abs(ledger.delta) < 0.001 && ledger.unassigned === 0,
  };

  return { floor, carBaysCount, bikeBaysCount, audit };
}

export interface BasementParkingSheetResult {
  readonly floor: Floor;
  readonly carBaysCount: number;
  readonly bikeBaysCount: number;
  readonly audit: SheetLedgerAudit;
}

/**
 * Generates an underground Basement Parking Sheet (B1 / B2, level -1 / -2, negative elevationMm)
 * with locked vertical core continuation, 1:8 vehicular ramp, and packed 2.5×5.0m ECS bays.
 */
export function solveBasementParkingSheet(
  config: MultiSheetApartmentConfig,
  envelope: Box2D,
  macro: MacroPartition,
  stackParams: BuildingStackParameters,
  basementIndex: 1 | 2 = 1,
): BasementParkingSheetResult {
  const floorId = `floor_basement_b${basementIndex}`;
  const prefix = `b${basementIndex}`;
  const rooms: Room[] = [];
  const doors: Door[] = [];

  for (let i = 0; i < macro.stairBoxes.length; i++) {
    rooms.push(
      createBoxRoom({
        id: `${prefix}__stair_${i + 1}`,
        name: `Basement B${basementIndex} Staircase 0${i + 1}`,
        type: RoomType.Staircase,
        spaceUse: 'CORE',
        box: macro.stairBoxes[i]!,
        floorId,
        tags: ['core:stair', `basement:B${basementIndex}`],
      }),
    );
  }

  for (let i = 0; i < macro.liftBoxes.length; i++) {
    rooms.push(
      createBoxRoom({
        id: `${prefix}__lift_${i + 1}`,
        name: `Basement B${basementIndex} Lift 0${i + 1}`,
        type: RoomType.Lift,
        spaceUse: 'CORE',
        box: macro.liftBoxes[i]!,
        floorId,
        tags: ['core:lift', `basement:B${basementIndex}`],
      }),
    );
  }

  const lobbyBoxes = macroLobbyBoxes(macro);
  for (let i = 0; i < lobbyBoxes.length; i++) {
    rooms.push(
      createBoxRoom({
        id: i === 0 ? `${prefix}__core_lobby` : `${prefix}__core_lobby_${i + 1}`,
        architecturalRole: 'LIFT_LOBBY',
        name: `Basement B${basementIndex} Lift Lobby`,
        type: RoomType.Corridor,
        spaceUse: 'CORE',
        box: lobbyBoxes[i]!,
        floorId,
        tags: ['core:lobby', `basement:B${basementIndex}`],
      }),
    );
  }

  const corrBoxes = macroCorridorBoxes(macro);
  for (let i = 0; i < corrBoxes.length; i++) {
    rooms.push(
      createBoxRoom({
        id: i === 0 ? `${prefix}__corridor_spine` : `${prefix}__corridor_spine_${i + 1}`,
        name: `Basement B${basementIndex} Circulation Corridor`,
        type: RoomType.Corridor,
        spaceUse: 'CORE',
        box: corrBoxes[i]!,
        floorId,
        tags: ['core:corridor', `basement:B${basementIndex}`],
      }),
    );
  }

  for (let s = 0; s < macro.shaftBoxes.length; s++) {
    rooms.push(
      createBoxRoom({
        id: `${prefix}__shaft_${s + 1}`,
        architecturalRole: macro.shaftRoles?.[s],
        name: `Basement B${basementIndex} MEP Ventilation Shaft 0${s + 1}`,
        type: RoomType.ServiceShaft,
        spaceUse: 'SERVICE',
        box: macro.shaftBoxes[s]!,
        floorId,
        tags: ['core:shaft', `basement:B${basementIndex}`],
      }),
    );
  }

  const occupied: Box2D[] = rooms.map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height }));

  // Carve dedicated 1:8 vehicular ramp zone from the largest perimeter free strip
  const rampMinW = 3600;
  const rampTargetLen = Math.min(18000, Math.max(8000, Math.round(envelope.w * 0.42)));
  let rampPlaced = false;
  const initialFree = subtractBoxes(envelope, occupied).sort((a, b) => b.w * b.h - a.w * a.h);
  for (const free of initialFree) {
    if (rampPlaced) break;
    if (free.w >= 6500 && free.h >= rampMinW) {
      const rw = Math.min(free.w, rampTargetLen);
      const rh = Math.min(free.h, 4000);
      const rampBox: Box2D = { x: free.x, y: free.y, w: rw, h: rh };
      rooms.push(
        createBoxRoom({
          id: `${prefix}__vehicular_ramp`,
          architecturalRole: 'VEHICLE_AISLE',
          name: `Basement B${basementIndex} 1:8 Vehicular Access Ramp`,
          type: RoomType.Corridor,
          spaceUse: 'COMMON',
          box: rampBox,
          floorId,
          tags: ['ramp:1_in_8', `basement:B${basementIndex}`],
        }),
      );
      occupied.push(rampBox);
      rampPlaced = true;
    }
  }
  if (!rampPlaced && initialFree[0]) {
    const f = initialFree[0];
    rooms.push(
      createBoxRoom({
        id: `${prefix}__vehicular_ramp`,
        architecturalRole: 'VEHICLE_AISLE',
        name: `Basement B${basementIndex} 1:8 Vehicular Access Ramp`,
        type: RoomType.Corridor,
        spaceUse: 'COMMON',
        box: f,
        floorId,
        tags: ['ramp:1_in_8', `basement:B${basementIndex}`],
      }),
    );
    occupied.push(f);
  }

  let carBaysCount = 0;
  let bikeBaysCount = 0;

  const packBasementBox = (box: Box2D, zoneKey: string) => {
    const stallW = 2500;
    const stallD = 5000;
    const minAisle = 3600;
    const canHoriz = box.w >= stallW && box.h >= stallD + minAisle;
    if (canHoriz) {
      const numStalls = Math.floor(box.w / stallW);
      const stallsW = numStalls * stallW;
      const remW = box.w - stallsW;
      const doubleRow = box.h >= 2 * stallD + 6000;
      for (let s = 0; s < numStalls; s++) {
        carBaysCount++;
        const tag = `B${basementIndex}-P${String(carBaysCount).padStart(2, '0')}`;
        rooms.push(
          createBoxRoom({
            id: `${prefix}__car_bay_p${String(carBaysCount).padStart(2, '0')}`,
            architecturalRole: 'PARKING_BAY',
            name: `Basement B${basementIndex} Car Bay ${tag}`,
            type: RoomType.Parking,
            spaceUse: 'COMMON',
            box: { x: box.x + s * stallW, y: box.y, w: stallW, h: stallD },
            floorId,
            tags: [`parking:${tag}`, 'parking:kind:CAR_STALL', `basement:B${basementIndex}`],
          }),
        );
      }
      if (remW > 0) {
        bikeBaysCount += remW >= 1000 ? 2 : 0;
        rooms.push(
          createBoxRoom({
            id: `${prefix}__bike_rem_n_${zoneKey}_${rooms.length}`,
            name: remW >= 1000 ? `Basement B${basementIndex} 2-Wheeler Bay` : `Basement B${basementIndex} Utility Bay`,
            type: RoomType.Parking,
            spaceUse: 'COMMON',
            box: { x: box.x + stallsW, y: box.y, w: remW, h: stallD },
            floorId,
          }),
        );
      }
      if (doubleRow) {
        const southY = box.y + box.h - stallD;
        for (let s = 0; s < numStalls; s++) {
          carBaysCount++;
          const tag = `B${basementIndex}-P${String(carBaysCount).padStart(2, '0')}`;
          rooms.push(
            createBoxRoom({
              id: `${prefix}__car_bay_p${String(carBaysCount).padStart(2, '0')}`,
              architecturalRole: 'PARKING_BAY',
              name: `Basement B${basementIndex} Car Bay ${tag}`,
              type: RoomType.Parking,
              spaceUse: 'COMMON',
              box: { x: box.x + s * stallW, y: southY, w: stallW, h: stallD },
              floorId,
              tags: [`parking:${tag}`, 'parking:kind:CAR_STALL', `basement:B${basementIndex}`],
            }),
          );
        }
        if (remW > 0) {
          rooms.push(
            createBoxRoom({
              id: `${prefix}__bike_rem_s_${zoneKey}_${rooms.length}`,
              name: `Basement B${basementIndex} Utility Bay`,
              type: RoomType.Parking,
              spaceUse: 'COMMON',
              box: { x: box.x + stallsW, y: southY, w: remW, h: stallD },
              floorId,
            }),
          );
        }
        rooms.push(
          createBoxRoom({
            id: `${prefix}__driveway_${zoneKey}_${rooms.length}`,
            architecturalRole: 'VEHICLE_AISLE',
            name: `Basement B${basementIndex} Two-Way Driveway`,
            type: RoomType.Corridor,
            spaceUse: 'COMMON',
            box: { x: box.x, y: box.y + stallD, w: box.w, h: box.h - 2 * stallD },
            floorId,
            tags: ['driveway:two_way'],
          }),
        );
      } else {
        rooms.push(
          createBoxRoom({
            id: `${prefix}__driveway_${zoneKey}_${rooms.length}`,
            architecturalRole: 'VEHICLE_AISLE',
            name: `Basement B${basementIndex} Driveway Aisle`,
            type: RoomType.Corridor,
            spaceUse: 'COMMON',
            box: { x: box.x, y: box.y + stallD, w: box.w, h: box.h - stallD },
            floorId,
            tags: ['driveway:one_way'],
          }),
        );
      }
      return;
    }

    rooms.push(
      createBoxRoom({
        id: `${prefix}__circulation_${zoneKey}_${rooms.length}`,
        architecturalRole: Math.min(box.w, box.h) >= 3600 ? 'VEHICLE_AISLE' : 'OPEN_CIRCULATION',
        name: `Basement B${basementIndex} Circulation & Services`,
        type: RoomType.Corridor,
        spaceUse: 'COMMON',
        box,
        floorId,
      }),
    );
  };

  let zoneIdx = 0;
  // Treat the central core as one rectangular block while discovering parking slabs
  // so west/east basement bays are not diced into narrow <=5.8m strips by individual
  // lobby/stair/shaft Y-bands. Any remaining spaces inside that core block are filled
  // afterward with circulation so floor area stays 100% conserved.
  const coreOnlyBoxes = occupied.filter((_, idx) => idx < rooms.length && rooms[idx]?.spaceUse !== 'COMMON');
  const coreBBox: Box2D | undefined = coreOnlyBoxes.length
    ? {
        x: Math.min(...coreOnlyBoxes.map(b => b.x)),
        y: Math.min(...coreOnlyBoxes.map(b => b.y)),
        w: Math.max(...coreOnlyBoxes.map(b => b.x + b.w)) - Math.min(...coreOnlyBoxes.map(b => b.x)),
        h: Math.max(...coreOnlyBoxes.map(b => b.y + b.h)) - Math.min(...coreOnlyBoxes.map(b => b.y)),
      }
    : undefined;
  const parkingObstacles: Box2D[] = coreBBox ? [coreBBox, ...occupied.filter((_, idx) => rooms[idx]?.spaceUse === 'COMMON')] : [...occupied];
  if (coreBBox) {
    // Reserve north/south/west/east strips outside the central core bounding box first.
    const wingFree = subtractBoxes(envelope, parkingObstacles).sort((a, b) => b.w * b.h - a.w * a.h);
    for (const free of wingFree) {
      zoneIdx++;
      packBasementBox(free, `z${zoneIdx}`);
      occupied.push(free);
    }
  }
  for (const free of subtractBoxes(envelope, occupied)) {
    zoneIdx++;
    packBasementBox(free, `z${zoneIdx}`);
    occupied.push(free);
  }

  const boundary = rectPolygon(envelope.x, envelope.y, envelope.w, envelope.h);
  const walls = generateApartmentWalls(rooms, floorId, boundary, true, config.architectureOptions?.guardHeightMm);
  const elevationMm = -basementIndex * stackParams.basementHeightMm;
  const floor: Floor = {
    id: floorId,
    buildingId: 'apartment_building',
    level: -basementIndex,
    elevationMm,
    floorUse: 'BASEMENT',
    parkingClearHeightMm: stackParams.basementHeightMm,
    name: `BASEMENT_B${basementIndex}_PLAN`,
    floorHeight: stackParams.basementHeightMm,
    boundary,
    rooms,
    walls,
    doors,
    windows: [],
    stairs: [],
    columns: [],
  };

  const ledger = measureApartmentAreaLedger(floor);
  const audit: SheetLedgerAudit = {
    sheetId: `sheet_00_basement_b${basementIndex}`,
    sheetName: `Sheet B${basementIndex}: Underground Basement Parking Plan`,
    grossAreaMm2: ledger.gross,
    accountedAreaMm2: ledger.accounted,
    deltaMm2: ledger.delta,
    unassignedMm2: ledger.unassigned,
    isPlanarConserved: Math.abs(ledger.delta) < 0.001 && ledger.unassigned === 0,
  };

  return { floor, carBaysCount, bikeBaysCount, audit };
}

// ─── Sheet 3 Solver: TYPICAL_FLOOR_PLAN (Delta = 0.000 mm²) ──────────────────

function applyCurvedArcPerimeter(floor: Floor, envelope: Box2D): Floor {
  const segCount = 15;
  const minX = envelope.x;
  const maxX = envelope.x + envelope.w;
  const minY = envelope.y;
  const span = Math.max(6000, maxX - minX);
  const bulgeMm = Math.min(2200, Math.max(1400, Math.round(span * 0.075)));
  const curveRadiusMm = Math.round((span * span) / (8 * bulgeMm) + bulgeMm / 2);
  const arcGroupId = `${floor.id}::arc_crescent_north`;
  const clearanceY = 120; // Keeps 150mm parapet chord polygons cleanly outside floor.boundary for exact 0.000 mm² ledger

  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= segCount; i++) {
    const u = i / segCount; // 0 .. 1
    const x = Math.round(minX + u * span);
    const norm = 2 * u - 1; // -1 .. 1
    const yOffset = Math.round(bulgeMm * (1 - norm * norm));
    pts.push({ x, y: Math.round(minY - clearanceY - yOffset) });
  }

  const arcWalls: Wall[] = [];
  for (let i = 0; i < segCount; i++) {
    arcWalls.push({
      id: `${floor.id}::arc-wall-${i + 1}`,
      floorId: floor.id,
      startPoint: pts[i]!,
      endPoint: pts[i + 1]!,
      thickness: 150,
      type: 'external' as Wall['type'],
      roomIds: [],
      unitIds: [],
      wallUse: 'PARAPET',
      boundaryRole: 'PARAPET',
      heightMm: 1100,
      hasOpening: true,
      loadBearing: false,
      wallCurve: 'arc_chord',
      arcGroupId,
      curveRadiusMm,
      provenance: 'PROVISIONAL_HEURISTIC',
    });
  }

  const wallMap = new Map(floor.walls.map(w => [w.id, w]));
  // The panoramic facade sits behind the outer glass balcony guard. Both
  // follow the same canonical chord chain used by the SVG and slab contour.
  const facadePoint = (p: Point): Point => ({ x: p.x, y: Math.round((p.y + minY - clearanceY) / 2) });
  const facadeWalls: Wall[] = arcWalls.map(wall => ({
    ...wall,
    id: wall.id + '-facade',
    arcGroupId: arcGroupId + '-facade',
    startPoint: facadePoint(wall.startPoint),
    endPoint: facadePoint(wall.endPoint),
    wallUse: 'EXTERNAL',
    boundaryRole: 'FULL_HEIGHT_WALL',
    heightMm: floor.floorHeight,
    hasOpening: false,
  }));
  const glazedChords = new Set<string>();
  const facadeWindows: Window[] = [];
  for (const win of floor.windows) {
    const host = wallMap.get(win.wallId);
    if (
      win.type !== WindowType.Ventilator &&
      host &&
      (host.wallUse === 'EXTERNAL' || host.wallUse === 'BALCONY') &&
      Math.abs(win.position.y - minY) <= 450
    ) {
      const index = Math.max(0, Math.min(segCount - 1, Math.floor((win.position.x - minX) / span * segCount)));
      const wall = facadeWalls[index]!;
      if (glazedChords.has(wall.id)) continue;
      glazedChords.add(wall.id);
      facadeWalls[index] = { ...wall, hasOpening: true, roomIds: [win.roomId] };
      const chordLen = Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y);
      const width = Math.max(400, snap10(chordLen - 240));
      facadeWindows.push({
        ...win, id: win.id + '-panorama', wallId: wall.id, type: WindowType.Fixed,
        position: { x: (wall.startPoint.x + wall.endPoint.x) / 2, y: (wall.startPoint.y + wall.endPoint.y) / 2 },
        category: 'curved_panoramic_glazing', curveGroupId: wall.arcGroupId,
        width, widthMm: width, height: 2250, heightMm: 2250, sillHeight: 120, sillHeightMm: 120,
      });
    }
  }

  return {
    ...floor,
    walls: [...floor.walls, ...arcWalls, ...facadeWalls],
    windows: [...floor.windows, ...facadeWindows],
  };
}

export interface TypicalFloorSheetResult {
  readonly alignedCoreCenter?: {x:number;y:number};
  readonly floor: Floor;
  readonly structure: ApartmentPlanStructure;
  readonly audit: SheetLedgerAudit;
}

export function solveTypicalFloorSheet(
  config: MultiSheetApartmentConfig,
  envelope: Box2D,
  floorLevel: number = 1,
  /**
   * The organization chosen by the generative topology engine. Supplied by
   * `solveMultiSheetApartmentProject` so every level of the stack repeats the
   * same core, corridors and shafts. Omitted only by legacy direct callers,
   * which then get the historical single central-core partition.
   */
  topology?: SelectedTopology,
  options?: { floorVariant?: 'ODD' | 'EVEN'; permissibleEnvelope?: Box2D; macro?: MacroPartition; exact?: ExactPlate },
): TypicalFloorSheetResult {
  const floorId = floorLevel === 1 ? 'floor_typical_01' : `floor_level_${String(floorLevel).padStart(2, '0')}`;
  const floorName = floorLevel === 0 ? 'GROUND_FLOOR_PLAN' : floorLevel === 1 ? '1ST_FLOOR_PLAN'
    : floorLevel === 2 ? '2ND_FLOOR_PLAN'
    : floorLevel === 3 ? '3RD_FLOOR_PLAN'
    : `${floorLevel}TH_FLOOR_PLAN`;

  const manifest = createDynamicApartmentManifest({
    plotWidthMm: config.plotWidthMm,
    plotDepthMm: config.plotDepthMm,
    flatsPerFloor: config.flatsPerFloor,
    units: config.units,
    jurisdiction: config.jurisdiction,
    lotAllotmentMode: config.lotAllotmentMode,
  });

  // The generative engine owns topology selection and room placement when a
  // concept was chosen. Without one, fall back to the historical partition so
  // a brief the previous engine could build does not start failing.
  const exact = options?.exact;
  const structure = exact?.structure ?? (topology
    ? assembleStructureFromPartition({
        partition: topology.chosen.partition,
        program: topology.result.program,
        compactPrivateZone: !exact && config.buildingShape === 'rectangular' &&
          config.areaMode === 'auto_built_up' && config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE' &&
          config.includeSeparateDining === false && config.includeStudyRoom === false,
        manifest,
        unitTypes: (config.units ?? []).map(u => u.bhkType),
        archetype: topology.result.archetype ?? (config.preferredArchetype as RoomSlicingArchetypeId | undefined),
        staggeredBalconies: config.staggeredBalconies,
        floorVariant: options?.floorVariant,
      }).structure
    : solveOrthogonalSpaceFillingApartment({
        macro: options?.macro,
        aiPrompt: config.aiPrompt,
        plan: { flats: [], rooms: [] } as never,
        site: {
          plotWidth: config.plotWidthMm,
          plotDepth: config.plotDepthMm,
          lotAllotmentMode: config.lotAllotmentMode,
          setbacks: {
            front: config.plotDepthMm - (envelope.y + envelope.h),
            rear: envelope.y,
            left: envelope.x,
            right: config.plotWidthMm - (envelope.x + envelope.w),
          },
        },
        frame: { width: 1000, height: 1000 },
        manifest,
        lotAllotmentMode: config.lotAllotmentMode,
      }));

  const rooms: Room[] = [];
  const addRoom = (
    r: { id: string; name: string; architecturalRole?: Room['architecturalRole']; type?: string; rect: { x: number; y: number; width: number; height: number }; planningZone?: 'PUBLIC' | 'PRIVATE' | 'SERVICE' | 'OUTDOOR'; bathroomOwnerRoomId?: string; tags?: readonly string[] },
    defaultType: RoomType,
    unitId?: string,
  ) => {
    const rType = (r.type === 'common_toilet' ? RoomType.Bathroom : r.type ?? defaultType) as RoomType;
    const isServiceShaft = rType === RoomType.ServiceShaft;
    const outdoorUtility = (config.areaMode || config.areaTargetScope === 'FLOOR_TOTAL_CARPET') && rType === RoomType.Utility && r.planningZone === 'OUTDOOR';
    const resolvedUnitId = isServiceShaft ? undefined : unitId;
    const extraTags = isServiceShaft && unitId ? ['shaft:plumbing', 'shaft:interflat'] : [];
    rooms.push({
      ...createBoxRoom({
        id: `apt-room:${r.id}`,
        architecturalRole: outdoorUtility ? 'BALCONY_SLAB' : r.architecturalRole ?? (isServiceShaft ? 'SERVICE_SHAFT' : undefined),
        name: r.name,
        type: rType,
        spaceUse: isServiceShaft ? 'SERVICE' : outdoorUtility || rType === RoomType.Balcony ? 'OUTDOOR' : resolvedUnitId ? 'UNIT' : (rType === RoomType.Lift || rType === RoomType.Staircase) ? 'CORE' : 'COMMON',
        planningZone: r.planningZone,
        box: { x: r.rect.x, y: r.rect.y, w: r.rect.width, h: r.rect.height },
        floorId,
        unitId: resolvedUnitId,
        tags: [`apt-room:${r.id}`, ...extraTags, ...(r.tags ?? [])],
      }),
      ...(exact && rType === RoomType.Bathroom ? r.bathroomOwnerRoomId
        ? { bathroomOwnerRoomId: 'apt-room:' + r.bathroomOwnerRoomId, bathroomAccessClass: 'ATTACHED' as const }
        : { bathroomAccessClass: 'COMMON' as const } : {}),
    });
  };

  for (let fIdx = 0; fIdx < structure.flats.length; fIdx++) {
    const flat = structure.flats[fIdx]!;
    const flatNum = floorLevel * 100 + (fIdx + 1);
    for (const r of flat.rooms) {
      const renamed = {
        ...r,
        name: r.name.replace(/Flat\s*0?(\d+)/i, `Flat ${flatNum}`),
      };
      addRoom(renamed, RoomType.Custom, flat.id);
      if (exact && r.boundary) {
        const polygon = {points:r.boundary};
        rooms[rooms.length-1] = {...rooms[rooms.length-1]!,boundary:polygon,area:polygonArea(polygon)};
      }
    }
  }
  for (const el of structure.lifts) addRoom(el, RoomType.Lift);
  for (const el of structure.stairs) addRoom(el, RoomType.Staircase);
  for (const el of structure.lobbies) addRoom({ ...el, tags: [...(el.tags ?? []), 'core:lobby'] }, RoomType.Corridor);
  for (const el of structure.corridors) addRoom({ ...el, tags: [...(el.tags ?? []), 'core:corridor'] }, RoomType.Corridor);
  for (const el of structure.shafts) addRoom(el, RoomType.ServiceShaft);

  const mixed = exact && exact.structure.flats.length > 1;
  const boundary = mixed ? { points: exact.structure.boundary } : rectPolygon(envelope.x, envelope.y, envelope.w, envelope.h);
  const generatedWalls = generateApartmentWalls(rooms, floorId, boundary, true, config.architectureOptions?.guardHeightMm);
  const walls = mixed ? sharedCoreWalls(generatedWalls, exact) :
    exact ? sideCoreWalls(generatedWalls, exact.macro.flatBoxes[0]!) : generatedWalls;
  const doors: Door[] = [];
  const windows: Window[] = [];

  for (const op of structure.openings) {
    const hostWall = walls.find(w =>
      (!op.connects || op.connects.every(id => w.roomIds.includes(`apt-room:${id}`))) && openingFitsApartmentWall(
        w,
        { x: op.rect.x + op.rect.width / 2, y: op.rect.y + op.rect.height / 2 },
        Math.max(op.rect.width, op.rect.height),
      ),
    );
    if (hostWall) {
      doors.push({
        id: op.id,
        floorId,
        wallId: hostWall.id,
        ...(exact && op.isFlatEntrance ? { category: 'main_entry_single' as const } : {}),
        position: { x: op.rect.x + op.rect.width / 2, y: op.rect.y + op.rect.height / 2 },
        width: Math.max(op.rect.width, op.rect.height),
        height: 2100,
        type: op.doorType === 'sliding' ? DoorType.Sliding : op.doorType === 'open_passage' ? DoorType.OpenPassage : DoorType.Single,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [op.connects?.[0] ? `apt-room:${op.connects[0]}` : '', op.connects?.[1] ? `apt-room:${op.connects[1]}` : ''] as never,
      });
      (hostWall as { hasOpening: boolean }).hasOpening = true;
    }
  }

  // Windows along exterior envelope walls and shafts (strictly no door overlap)
  for (const r of rooms) {
    if (r.spaceUse === 'OUTDOOR' || r.type === RoomType.ServiceShaft) continue;
    const isBath = r.type === RoomType.Bathroom;
    const hasOtsShaftWall = (w: Wall) =>
      w.wallUse === 'SHAFT' &&
      w.roomIds.some(id => {
        const owner = rooms.find(room => room.id === id);
        return owner?.architecturalRole === 'OPEN_TO_SKY_VOID';
      });
    const extWalls = walls.filter(w =>
      !w.roomIds.some(id => rooms.find(other => other.id === id)?.tags.includes('shaft:weather-wall')) &&
      (w.wallUse === 'EXTERNAL' || (isBath && w.wallUse === 'SHAFT') || hasOtsShaftWall(w) ||
        (exact && r.type === RoomType.Dining && w.wallUse === 'BALCONY')) &&
      w.boundaryRole !== 'OPEN_BOUNDARY' &&
      w.boundaryRole !== 'PARAPET' &&
      w.roomIds.includes(r.id),
    );
    for (const hw of extWalls) {
      // Check if wall segment already has a door opening (e.g. balcony door)
      const hasDoor = doors.some(d => d.wallId === hw.id);
      if (hasDoor) {
        // Balcony or exterior door already exists on this wall; never overlap door and window!
        continue;
      }
      const len = Math.hypot(hw.endPoint.x - hw.startPoint.x, hw.endPoint.y - hw.startPoint.y);
      const winW = isBath ? (len >= 800 ? 600 : Math.max(350, Math.round(len - 200))) : (len >= 1400 ? 1200 : Math.max(600, Math.round(len - 200)));
      const winH = isBath ? 650 : 1200;
      const sillH = isBath ? 1500 : 900;
      const winPos = {
        x: snap10((hw.startPoint.x + hw.endPoint.x) / 2),
        y: snap10((hw.startPoint.y + hw.endPoint.y) / 2),
      };
      if (winW > 0 && openingFitsApartmentWall(hw, winPos, winW)) {
        windows.push({
          id: `win_${r.id}_${hw.id}`,
          floorId,
          wallId: hw.id,
          position: winPos,
          width: winW,
          height: winH,
          sillHeight: sillH,
          type: isBath ? WindowType.Ventilator : WindowType.Sliding,
          roomId: r.id,
        });
        (hw as { hasOpening: boolean }).hasOpening = true;
        if (isBath) break;
      }
    }
  }

  const floor: Floor = {
    id: floorId,
    buildingId: 'apartment_building',
    level: floorLevel,
    name: floorName,
    floorHeight: config.floorToFloorHeightMm ?? 3000,
    boundary,
    rooms,
    walls,
    doors,
    windows,
    stairs: [],
    columns: deriveCleanStructuralColumns(
      {
        id: floorId,
        buildingId: 'apartment_building',
        level: floorLevel,
        name: floorName,
        floorHeight: config.floorToFloorHeightMm ?? 3000,
        boundary,
        rooms,
        walls,
        doors,
        windows,
        stairs: [],
        columns: [],
      },
      envelope,
    ),
    apartmentUnits: structure.flats.map((f, idx) => ({
      id: f.id,
      ...(exact ? { areaId: config.units?.[idx]?.areaId ?? f.id } : {}),
      boundary: f.boundary ? { points: f.boundary } : rectPolygon(f.rect.x, f.rect.y, f.rect.width, f.rect.height),
      unitType: f.unitType,
      unitIndex: idx + 1,
    })),
  };

  const flOrdinal = floorLevel === 1 ? '1st' : floorLevel === 2 ? '2nd' : floorLevel === 3 ? '3rd' : `${floorLevel}th`;
  if (exact) {
    // The plate already tiles at millimetre resolution. Snapping to the
    // legacy 10 mm repair grid would destroy the dimensional contract.
    // Keep the original window policy in mixed buildings with unaffected
    // apartments. Use two-face bedroom sizing on fully re-planned floors.
    const daylight = !!exact.wing || exact.compactAccess?.length===structure.flats.length;
    const sized = sizeResidentialOpenings(floor, true, false, true, daylight, daylight, exact.compactAccess);
    const rooms = exact.compactAccess ? sized.rooms.map(room =>
      room.unitId && exact.compactAccess!.includes(room.unitId) &&
        [RoomType.Bedroom, RoomType.Living, RoomType.Storage, RoomType.Kitchen, RoomType.Bathroom].includes(room.type)
        ? { ...room, tags: [...room.tags, 'apartment:compact-access'] } : room
    ) : sized.rooms;
    const baseFinished: Floor = { ...sized, rooms, buildingShape: exact.wing ?? 'rectangular' as const, envelopeBoundary: boundary };
    const curved = config.balconyGeometry === 'curved_arc' && !exact.wing
      ? curveBalconies(baseFinished, config.balconyGeometry, options?.permissibleEnvelope ?? envelope)
      : baseFinished;
    const finished: Floor = {
      ...curved,
      footprintMetrics: measureOccupiedFootprint(curved, options?.permissibleEnvelope ?? envelope),
    };
    const ledger = measureApartmentAreaLedger(finished);
    return { floor: finished, structure, audit: {
      sheetId: floorLevel === 1 ? 'sheet_03_typical_plan' : 'sheet_03_level_' + floorLevel + '_plan',
      sheetName: 'Sheet 03: ' + flOrdinal + ' Residential Floor Plan',
      grossAreaMm2: ledger.gross, accountedAreaMm2: ledger.accounted, deltaMm2: ledger.delta,
      unassignedMm2: ledger.unassigned, isPlanarConserved: Math.abs(ledger.delta) < 0.001 &&
        ledger.unassigned === 0 && ledger.overlap === 0 && ledger.roomVoidOverlap === 0,
    } };
  }
  const repairManifest = topology
    ? createDynamicApartmentManifest({
        plotWidthMm: config.plotWidthMm,
        plotDepthMm: config.plotDepthMm,
        flatsPerFloor: config.flatsPerFloor,
        units: structure.flats.map((f, idx) => ({
          ...(config.units?.[idx] ?? { hasUtilityBalcony: true }),
          unitIndex: idx + 1,
          bhkType: f.unitType as ApartmentBhkType,
        })),
        jurisdiction: config.jurisdiction,
        lotAllotmentMode: config.lotAllotmentMode,
      })
    : manifest;
  const baseRepairedFloor = repairApartmentPlan({ id: 'typical', projectId: 'typical', name: floorName, site: { plotWidth: config.plotWidthMm, plotDepth: config.plotDepthMm } as Site, floors: [floor], metadata: { projectId: 'typical' }, version: 1, createdAt: '', updatedAt: '' }, repairManifest).building.floors[0]!;
  let repairedFloor = applyRoomProgram(healFloorGeometryForCompliance(baseRepairedFloor).floor, config);

  const resolvedMassing =
    topology?.chosen.partition.massingShape ??
    topology?.result.massingShape ??
    config.buildingMassingShape ??
    (config.buildingShape ? mapBuildingShapeToMassingShape(config.buildingShape) : 'COMPACT_DOUBLE_LOADED');
  const resolvedBuildingShape: BuildingShape =
    config.buildingShape ?? mapMassingShapeToBuildingShape(resolvedMassing);

  // Keep repairedFloor.boundary planar-conserved (`delta === 0`, `ROOM_OUTSIDE_FLOOR === 0`);
  // concave/curved 3D slabs and 2D courtyard rendering derive perimeter contours directly from built rooms.
  // The bounded wing refit rebuilds walls from rectangular bays. Curved arcs
  // keep their panoramic crescent facade, so they are not refitted.
  const refitsWingBays = config.areaMode==='auto_built_up' && (Math.max(config.plotWidthMm,config.plotDepthMm)>50000 || resolvedBuildingShape==='c_shape_courtyard' && config.includeSeparateDining === false || ['butterfly_pinwheel','t_shape','l_shape'].includes(resolvedBuildingShape) && repairedFloor.rooms.some(r=>r.type===RoomType.Living && r.area>55e6) || options?.permissibleEnvelope && envelope.w * envelope.h < 0.85 * options.permissibleEnvelope.w * options.permissibleEnvelope.h && repairedFloor.rooms.some(r=>r.type===RoomType.Living && (r.area>48e6 || Math.max(r.width,r.height)>1.85*Math.min(r.width,r.height)))) &&
    ['h_shape','u_shape','t_shape','l_shape','cruciform_plus','c_shape_courtyard','o_shape_donut','butterfly_pinwheel'].includes(resolvedBuildingShape);
  const radial = resolvedBuildingShape === 'curved_arc' && config.crescentVersion === 1;
  if (resolvedBuildingShape === 'curved_arc' && !radial) {
    repairedFloor = applyCurvedArcPerimeter(repairedFloor, envelope);
  }
  const sparseSerpentine = resolvedBuildingShape === 's_shape_serpentine' && config.flatsPerFloor===4 &&
    config.areaMode==='auto_built_up' && (Math.max(config.plotWidthMm,config.plotDepthMm)>50000 || envelope.w >= 32000 && envelope.h >= 27900);
  const nativeWing = radial ? solveCrescentFloor(repairedFloor,options?.permissibleEnvelope ?? envelope,config) : sparseSerpentine ? solveSerpentineFloor(repairedFloor,envelope,config) : resolvedBuildingShape === 'triangle_wedge' ? solveTriangleFloor(repairedFloor,envelope,config) : resolvedBuildingShape === 'y_shape_triwing' && config.flatsPerFloor >= 2
    ? solveTriwingFloor(repairedFloor, envelope, config)
    : topology && resolvedBuildingShape === 'y_shape_triwing'
    ? fitRadialApartments(repairedFloor,resolvedBuildingShape,envelope,topology.macro.coreBox,config) : undefined;
  if (nativeWing) repairedFloor = nativeWing.floor;
  else if (!(resolvedBuildingShape === 'butterfly_pinwheel' && topology?.result.program.steppedButterflyWings && config.flatsPerFloor===4)) {
    repairedFloor = mapWingFloor(repairedFloor, resolvedBuildingShape, envelope, topology?.macro.coreBox);
  }
  // With an odd count the single apartment on one flank spans two
  // frontages. Fit that long bay from its real entry and exterior edges
  // instead of stretching the paired template across the whole flank.
  const asymmetricThree = resolvedBuildingShape === 'rectangular' &&
    config.areaMode === 'auto_built_up' && config.flatsPerFloor === 3 &&
    config.units?.filter(u=>u.bhkType==='2BHK').length === 2 &&
    config.units.some(u=>u.bhkType==='3BHK') && !config.includeStudyRoom &&
    config.includeSeparateDining !== false && config.units.every(u=>u.hasUtilityBalcony);
  if (refitsWingBays || asymmetricThree) {
    repairedFloor=refitRectangularWingBays(repairedFloor,config);
  }
  // When a wing unit still has a landlocked Living Room behind Dining+Kitchen+Balcony+Utility
  // (e.g. l_shape where 2BHK bay < 9500 mm caused refitRectangularWingBays to skip the floor),
  // apply exposePublicZoneForSeparateDining per-unit in the unit's local frame while conserving
  // exact room area and preserving separate dining and utility balconies.
  if (
    config.areaMode === 'auto_built_up' &&
    config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE' &&
    ['l_shape', 'u_shape', 'c_shape_courtyard', 'curved_arc'].includes(resolvedBuildingShape)
  ) {
    const unitList = repairedFloor.apartmentUnits ?? [];
    for (const unit of unitList) {
      const uRooms = repairedFloor.rooms.filter(r => r.unitId === unit.id);
      const liv = uRooms.find(r => r.type === RoomType.Living);
      const din = uRooms.find(r => r.type === RoomType.Dining);
      const bal =
        uRooms.find(r => r.type === RoomType.Balcony && r.id.endsWith('__balcony')) ??
        uRooms.find(r => r.type === RoomType.Balcony && !r.id.includes('__bed_') && !r.id.includes('__master_bed'));
      const utl = uRooms.find(r => r.type === RoomType.Utility);
      if (!liv || !din || !bal || !utl) continue;
      // Only skip when living already has genuine external/living-balcony/OTS frontage
      // (a short wall touching a bedroom balcony does not provide valid living frontage).
      const hasExposure = repairedFloor.walls.some(w => {
        if (!w.roomIds.includes(liv.id)) return false;
        const wLen = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
        if (wLen < 1200) return false;
        if (w.wallUse === 'EXTERNAL' || w.roomIds.length === 1) return true;
        return w.roomIds.some(id => {
          const other = repairedFloor.rooms.find(rm => rm.id === id);
          if (!other) return false;
          if (other.openToSky) return true;
          return other.type === RoomType.Balcony && !other.id.includes('__bed_') && !other.id.includes('__master_bed') && wLen >= 1800;
        });
      });
      if (hasExposure) continue;
      const ub = polygonBoundingBox(unit.boundary);
      if (Math.abs(ub.width * ub.height - polygonArea(unit.boundary)) > 10) continue;
      const uIds = new Set(uRooms.map(r => r.id));
      const uDoors = repairedFloor.doors.filter(d => d.connectsRooms.some(id => uIds.has(id)));
      const localShift = (r: Room, sx: number, sy: number): Room => ({
        ...r,
        x: r.x + sx,
        y: r.y + sy,
        boundary: { points: r.boundary.points.map(p => ({ x: p.x + sx, y: p.y + sy })) },
      });
      // Try identity and X/Y mirrored local frames so east/south-facing strips are handled.
      let appliedLocal: { rooms: readonly Room[]; doors: readonly Door[]; mirrorX: boolean; mirrorY: boolean } | undefined;
      for (const [mirrorX, mirrorY] of [[false, false], [true, false], [false, true], [true, true]] as const) {
        const toLocal = (r: Room): Room => {
          if (!mirrorX && !mirrorY) return localShift(r, -ub.x, -ub.y);
          const pts = r.boundary.points.map(p => ({
            x: mirrorX ? ub.x + ub.width - p.x : p.x - ub.x,
            y: mirrorY ? ub.y + ub.height - p.y : p.y - ub.y,
          }));
          const poly = { points: polygonSignedArea({ points: pts }) < 0 ? [...pts].reverse() : pts };
          return { ...r, ...polygonBoundingBox(poly), boundary: poly };
        };
        const res = exposePublicZoneForSeparateDining(uRooms.map(toLocal), uDoors, ub.width, ub.height);
        if (res.changed) {
          appliedLocal = { rooms: res.rooms, doors: res.doors, mirrorX, mirrorY };
          break;
        }
      }
      if (!appliedLocal) continue;
      const fromLocal = (r: Room): Room => {
        if (!appliedLocal!.mirrorX && !appliedLocal!.mirrorY) return localShift(r, ub.x, ub.y);
        const pts = r.boundary.points.map(p => ({
          x: appliedLocal!.mirrorX ? ub.x + ub.width - p.x : p.x + ub.x,
          y: appliedLocal!.mirrorY ? ub.y + ub.height - p.y : p.y + ub.y,
        }));
        const poly = { points: polygonSignedArea({ points: pts }) < 0 ? [...pts].reverse() : pts };
        return { ...r, ...polygonBoundingBox(poly), boundary: poly, area: polygonArea(poly) };
      };
      const updatedMap = new Map(appliedLocal.rooms.map(r => [r.id, fromLocal(r)]));
      const nextRooms = repairedFloor.rooms.map(r => updatedMap.get(r.id) ?? r);
      const nextDoorsMap = new Map(appliedLocal.doors.map(d => [d.id, d]));
      const nextDoors = repairedFloor.doors.map(d => nextDoorsMap.get(d.id) ?? d);
      const refitted = refitRoomBoundaries({ ...repairedFloor, doors: nextDoors }, nextRooms);
      if (refitted) repairedFloor = refitted;
    }
  }
  if (config.interFlatOtsMode === 'compact_ots') {
    for (let pass = 0; pass < 3; pass++) {
      const next = insertInterflatCourt(repairedFloor);
      if (next === repairedFloor) break;
      repairedFloor = next;
    }
  }
  const optimizeOpenings = config.areaMode === 'auto_built_up' && config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE';
  if (optimizeOpenings) {
    repairedFloor = widenNarrowDiningBalconyForExposure(repairedFloor);
    repairedFloor = repairSubMinimumUnitRooms(repairedFloor);
  }
  repairedFloor = ensureBathroomPlumbingShafts(repairedFloor,
    optimizeOpenings && resolvedBuildingShape === 'butterfly_pinwheel', config.areaMode === 'auto_built_up');
  const modernOpeningMode = Boolean(
    config.areaMode || config.includeStudyRoom !== undefined || config.includeSeparateDining !== undefined,
  );
  const sizeOpenings = (sheet: Floor, final = false) => sizeResidentialOpenings(
    sheet, config.interFlatOtsMode === 'none', !modernOpeningMode, false, final && optimizeOpenings,
    final && optimizeOpenings && (resolvedBuildingShape === 's_shape_serpentine' || resolvedBuildingShape === 'o_shape_donut'),
  );
  if (modernOpeningMode || !repairedFloor.openingAudit) {
    if (modernOpeningMode && ['triangle_wedge','y_shape_triwing','butterfly_pinwheel','s_shape_serpentine'].includes(resolvedBuildingShape)) {
      repairedFloor = squarePrivateEntrances(repairedFloor);
    }
    repairedFloor = sizeOpenings(repairedFloor);
    const daylightFloor = radial ? repairedFloor : recessLivingBalconies(repairedFloor);
    if (daylightFloor !== repairedFloor) repairedFloor = sizeOpenings(daylightFloor);
  }
  // Large explicit footprint plates and tall mixed-unit plates need their
  // facade galleries normalized before the scorecard measures depth variance.
  if (!radial && (config.buildingShape || (config.flatsPerFloor === 4 && (config.plotDepthMm ?? 0) > 50_000))) {
    // The compact rectangular split reserves up to 1.50 m inside the
    // existing envelope to make up for a narrower utility frontage.
    const preserveUtility = optimizeOpenings && resolvedBuildingShape === 'rectangular' &&
      config.includeStudyRoom === false && config.includeSeparateDining === false;
    const aligned = alignGalleryProjections(repairedFloor, preserveUtility ? 1500 : 1440);
    if (aligned !== repairedFloor) repairedFloor = optimizeOpenings ? aligned : sizeOpenings(aligned);
  }
  if (optimizeOpenings) {
    repairedFloor = widenNarrowDiningBalconyForExposure(repairedFloor);
    repairedFloor = repairSubMinimumUnitRooms(repairedFloor);
  }
  // Let the normal daylight pass form any balcony returns first. Their
  // short side walls can carry windows without reducing the slider.
  if (optimizeOpenings) {
    repairedFloor = sizeOpenings(repairedFloor, true);
    // Second daylight rescue pass: if any auto-sized Living Room still lacks
    // adequate exterior/OTS exposure, relocate an oversized (>= 8 m²) exterior
    // Pooja room to an interior alcove and/or carve a 1.8 x 2.4 m open-to-sky
    // lightwell from an oversized (>= 20 m²) adjacent Bedroom, then re-size openings.
    if (topology?.result.program.singleLoadedStem && resolvedBuildingShape === 't_shape') {
      const trial = lightSingleStemBedrooms(repairedFloor);
      if (trial !== repairedFloor) repairedFloor = sizeOpenings(trial, true);
    }
    const afterPooja = relocateOversizedExteriorPoojaToAlcove(repairedFloor);
    const afterCourt = carveLivingOtsCourtFromOversizedBedroom(afterPooja);
    const afterAtrium = carveCourtyardIntoOversizedLiving(afterCourt);
    if (afterAtrium !== repairedFloor) {
      repairedFloor = sizeOpenings(afterAtrium, true);
    }
    if (config.interFlatOtsMode === 'compact_ots' && resolvedBuildingShape === 'l_shape') {
      const trial = carveLivingOtsCourtFromOversizedBedroom(repairedFloor, true);
      if (trial !== repairedFloor) {
        const sized = sizeOpenings(widenSharedLightwell(trial), true);
        // The opposite exterior wall may be identical after the lightwell
        // cut. Preserve the original, larger opening there if it remains
        // the sole opening on that unchanged wall.
        const opened: Floor = { ...sized, windows: sized.windows.map(win => {
          const host = sized.walls.find(w => w.id === win.wallId);
          if (!host || host.wallUse !== 'EXTERNAL' ||
              sized.doors.some(d => d.wallId === host.id) ||
              sized.windows.some(w => w.id !== win.id && w.wallId === host.id)) return win;
          const prior = repairedFloor.walls.find(w => w.wallUse === host.wallUse &&
            w.startPoint.x === host.startPoint.x && w.startPoint.y === host.startPoint.y &&
            w.endPoint.x === host.endPoint.x && w.endPoint.y === host.endPoint.y);
          if (!prior) return win;
          const originals = repairedFloor.windows.filter(w => w.wallId === prior.id);
          const original = originals[0];
          if (originals.length !== 1 || !original || original.roomId !== win.roomId ||
              original.type !== win.type || original.height !== win.height ||
              original.sillHeight !== win.sillHeight || original.width <= win.width) return win;
          return { ...original, id: win.id, wallId: win.wallId };
        }) };
        const glass = (f: Floor, id: string) => f.windows.filter(w => w.roomId === id && w.type !== 'fixed')
          .reduce((sum,w) => sum + w.height * w.width,0);
        const keepsLight = repairedFloor.rooms.every(r => glass(opened,r.id) >= glass(repairedFloor,r.id));
        const lit = opened.rooms.some(r => r.type === RoomType.Bedroom &&
          !glass(repairedFloor,r.id) && glass(opened,r.id) >= r.area * 0.1);
        if (keepsLight && lit) repairedFloor = opened;
      }
    }
  }
  else if (modernOpeningMode || config.areaTargetScope === 'FLOOR_TOTAL_CARPET') {
    const needsWindowOnly = repairedFloor.rooms.some(r => r.type === RoomType.Living && r.unitId &&
      repairedFloor.windows.filter(w => w.roomId === r.id && w.type !== 'fixed').reduce((s, w) => s + w.width * w.height, 0) < polygonArea(r.boundary) * 0.10);
    if (needsWindowOnly) repairedFloor = sizeResidentialOpenings(repairedFloor, config.interFlatOtsMode === 'none', !modernOpeningMode, true, true, false);
  }
  if(config.areaMode==='auto_built_up') repairedFloor=planInteriorAccess(repairedFloor,config);
  repairedFloor = curveBalconies(repairedFloor, config.balconyGeometry, options?.permissibleEnvelope ?? envelope);
  const envelopeBoundaryRect = repairedFloor.envelopeBoundary ?? rectPolygon(envelope.x, envelope.y, envelope.w, envelope.h);
  let finalFloorBoundary = repairedFloor.boundary;
  let finalApartmentUnits = repairedFloor.apartmentUnits;
  const finalVoidBoundaries = [...(repairedFloor.voidBoundaries ?? [])];
  if (!radial && !['triangle_wedge', 'y_shape_triwing', 's_shape_serpentine'].includes(resolvedBuildingShape)) {
    try {
      const toRing = (poly: Polygon): [number, number][] => {
        const pts: [number, number][] = poly.points.map((p) => [p.x, p.y]);
        if (pts.length >= 3 && (pts[0]![0] !== pts[pts.length - 1]![0] || pts[0]![1] !== pts[pts.length - 1]![1])) {
          pts.push([pts[0]![0], pts[0]![1]]);
        }
        return pts;
      };
      const occ = occupiedFloorPlate(repairedFloor);
      if (occ.length === 1 && occ[0]![0]!.length >= 5) {
        const candidateOuter: Polygon = {
          points: occ[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })),
        };
        if (isValidPolygon(candidateOuter) && polygonArea(candidateOuter) >= polygonArea(repairedFloor.boundary) * 0.4) {
          finalFloorBoundary = candidateOuter;
          if (repairedFloor.apartmentUnits?.length) {
            const boundRing = toRing(candidateOuter);
            finalApartmentUnits = repairedFloor.apartmentUnits.map((unit) => {
              if (!unit.boundary?.points?.length) return unit;
              try {
                const clipped = polygonClipping.intersection([toRing(unit.boundary)], [boundRing]);
                let bestPoly: Polygon | null = null;
                let bestArea = 0;
                for (const polyCoords of clipped) {
                  const outer = polyCoords[0];
                  if (!outer || outer.length < 4) continue;
                  const poly: Polygon = { points: outer.slice(0, -1).map(([x, y]) => ({ x, y })) };
                  if (isValidPolygon(poly)) {
                    const a = polygonArea(poly);
                    if (a > bestArea) {
                      bestArea = a;
                      bestPoly = poly;
                    }
                  }
                }
                if (bestPoly && bestArea >= polygonArea(unit.boundary) * 0.5) {
                  return { ...unit, boundary: bestPoly };
                }
              } catch {
                // retain unit boundary if clip throws
              }
              return unit;
            });
          }
        }
        if (resolvedBuildingShape === 'o_shape_donut') {
          const seenHoleKeys = new Set(
            finalVoidBoundaries.map((v) => v.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';')),
          );
          for (const holeRing of occ[0]!.slice(1)) {
            if (holeRing.length < 4) continue;
            const holePoly: Polygon = { points: holeRing.slice(0, -1).map(([x, y]) => ({ x, y })) };
            if (isValidPolygon(holePoly) && polygonArea(holePoly) >= 1_000_000) {
              const hk = holePoly.points.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';');
              if (!seenHoleKeys.has(hk)) {
                seenHoleKeys.add(hk);
                finalVoidBoundaries.push(holePoly);
              }
            }
          }
        }
      }
    } catch {
      // keep existing boundary on degenerate clip edge cases
    }
  }
  repairedFloor = {
    ...repairedFloor,
    envelopeBoundary: envelopeBoundaryRect,
    boundary: finalFloorBoundary,
    apartmentUnits: finalApartmentUnits,
    voidBoundaries: finalVoidBoundaries,
    buildingShape: resolvedBuildingShape,
    ...(config.areaMode && options?.permissibleEnvelope ? { footprintMetrics: measureOccupiedFootprint(repairedFloor, options.permissibleEnvelope) } : {}),
  };

  const ledger = measureApartmentAreaLedger(repairedFloor);
  const audit: SheetLedgerAudit = {
    sheetId: floorLevel === 1 ? 'sheet_03_typical_plan' : `sheet_03_level_${floorLevel}_plan`,
    sheetName: `Sheet 03: ${flOrdinal} Residential Floor Plan`,
    grossAreaMm2: ledger.gross,
    accountedAreaMm2: ledger.accounted,
    deltaMm2: ledger.delta,
    unassignedMm2: ledger.unassigned,
    isPlanarConserved: Math.abs(ledger.delta) < 0.001 && ledger.unassigned === 0,
  };

  return { floor: repairedFloor, structure, audit, alignedCoreCenter:nativeWing?.center };
}

// ─── Sheet 4 Solver: COLUMN_SCHEDULE_PLAN (Structural Grid & Schedule) ───────

export interface StructuralColumnScheduleResult {
  readonly floor: Floor;
  readonly columns: readonly Column[];
  readonly scheduleRows: ReadonlyArray<{
    columnNo: string;
    gridRef: string;
    sizeMm: string;
    orientation: string;
    loadLevel: string;
  }>;
  readonly audit: SheetLedgerAudit;
}

export function solveStructuralColumnScheduleSheet(
  typicalResult: TypicalFloorSheetResult,
  _envelope: Box2D,
): StructuralColumnScheduleResult {
  const columns = typicalResult.floor.columns;
  const scheduleRows = columns.map(c => ({
    columnNo: c.gridReference || c.id,
    gridRef: `Grid (${(c.position.x / 1000).toFixed(1)}m, ${(c.position.y / 1000).toFixed(1)}m)`,
    sizeMm: `${c.width} x ${c.depth} mm`,
    orientation: 'Vertical RCC Column',
    loadLevel: 'Ground / Stilt to Terrace Slab (All Levels)',
  }));

  const floor: Floor = {
    ...typicalResult.floor,
    id: 'floor_col_schedule_04',
    name: 'STRUCTURAL_COLUMN_SCHEDULE_PLAN',
    level: 1,
    rooms: [], // Pure structural sheet: no room fills cluttering the structural grid
    doors: [],
    windows: [],
    columns: [...columns],
  };

  const audit: SheetLedgerAudit = {
    sheetId: 'sheet_04_column_schedule',
    sheetName: 'Sheet 04: Structural Column Layout & Schedule Plan',
    grossAreaMm2: typicalResult.audit.grossAreaMm2,
    accountedAreaMm2: typicalResult.audit.accountedAreaMm2,
    deltaMm2: typicalResult.audit.deltaMm2,
    unassignedMm2: 0,
    isPlanarConserved: typicalResult.audit.isPlanarConserved,
  };

  return { floor, columns, scheduleRows, audit };
}

// ─── Sheet 4 Solver: REFUGE_FLOOR_PLAN (Delta = 0.000 mm²) ───────────────────

export interface RefugeFloorSheetResult {
  readonly floor: Floor;
  readonly refugeAreaM2: number;
  readonly audit: SheetLedgerAudit;
}

export function solveRefugeFloorSheet(
  typicalResult: TypicalFloorSheetResult,
  refugeLevel: number,
  preserveExactAreas = false,
  permissibleEnvelope?: Box2D,
  minRefugeAreaM2 = 15,
): RefugeFloorSheetResult {
  const floorId = `floor_refuge_${String(refugeLevel).padStart(2, '0')}`;
  const baseFloor = typicalResult.floor;
  const refugeId = `${floorId}::refuge_terrace_${refugeLevel}`;
  const minGrossMm2 = minRefugeAreaM2 * 1e6 + 600_000; // allow parapet wall half-thicknesses so clear area >= minRefugeAreaM2
  const remapFloorPrefix = (id: string) =>
    id.startsWith(`${baseFloor.id}::`) ? `${floorId}::${id.slice(baseFloor.id.length + 2)}` : id;

  const toRing = (poly: Polygon): [number, number][] => {
    const ring: [number, number][] = poly.points.map(p => [p.x, p.y]);
    if (ring.length && (ring[0]![0] !== ring[ring.length - 1]![0] || ring[0]![1] !== ring[ring.length - 1]![1])) {
      ring.push([ring[0]![0], ring[0]![1]]);
    }
    return ring;
  };
  const ensureCCW = (poly: Polygon): Polygon =>
    polygonSignedArea(poly) < 0 ? { points: [...poly.points].reverse() } : poly;
  const insideEnv = (poly: Polygon): boolean => {
    if (!permissibleEnvelope) return true;
    const { x, y, w, h } = permissibleEnvelope;
    return poly.points.every(
      p => p.x >= x - 0.5 && p.x <= x + w + 0.5 && p.y >= y - 0.5 && p.y <= y + h + 0.5,
    );
  };

  // Remap typical floor entities onto refuge floor IDs while preserving EVERY
  // private apartment room, dining room, balcony, utility, and exact carpet area.
  const wallIdMap = new Map<string, string>();
  const walls: Wall[] = baseFloor.walls.map(w => {
    const nextId = remapFloorPrefix(w.id);
    wallIdMap.set(w.id, nextId);
    return { ...w, id: nextId, floorId, roomIds: [...w.roomIds] };
  });
  const remapWallRef = (wallId: string) => {
    const mapped = wallIdMap.get(wallId);
    if (mapped) return mapped;
    const renamed = remapFloorPrefix(wallId);
    return walls.some(w => w.id === renamed) ? renamed : wallId;
  };
  const rooms: Room[] = baseFloor.rooms.map(r => ({
    ...r,
    id: r.id.startsWith(`${baseFloor.id}::`) ? remapFloorPrefix(r.id) : r.id,
    floorId,
    tags: [...(r.tags ?? [])],
  }));
  const roomIdMap = new Map<string, string>();
  baseFloor.rooms.forEach((r, idx) => roomIdMap.set(r.id, rooms[idx]!.id));
  for (const w of walls) {
    (w as unknown as { roomIds: string[] }).roomIds = w.roomIds.map(id => roomIdMap.get(id) ?? id);
  }
  const doors: Door[] = baseFloor.doors.map(d => ({
    ...d,
    id: remapFloorPrefix(d.id),
    floorId,
    wallId: remapWallRef(d.wallId),
    connectsRooms: [
      roomIdMap.get(d.connectsRooms[0]) ?? d.connectsRooms[0],
      roomIdMap.get(d.connectsRooms[1]) ?? d.connectsRooms[1],
    ] as [string, string],
  }));
  const windows: Window[] = baseFloor.windows.map(w => ({
    ...w,
    id: remapFloorPrefix(w.id),
    floorId,
    wallId: remapWallRef(w.wallId),
    roomId: w.roomId ? (roomIdMap.get(w.roomId) ?? w.roomId) : w.roomId,
  }));

  // ── Dedicated Common Fire Refuge Placement ─────────────────────────────────
  // Attach directly to an exterior edge of common circulation (corridor / lift
  // lobby / protected staircase landing) WITHOUT renaming any private balcony or stealing any apartment area.
  const commonCircRooms = rooms.filter(
    r =>
      !r.unitId &&
      (r.type === RoomType.Corridor ||
        r.type === RoomType.Foyer ||
        r.architecturalRole === 'LIFT_LOBBY' ||
        r.type === RoomType.Staircase),
  );
  const commonCircIds = new Set(commonCircRooms.map(r => r.id));
  const baseBoundaryCCW = ensureCCW(baseFloor.boundary);
  const existingRoomPolys = rooms.map(r => ensureCCW(r.boundary));
  const existingVoids = (baseFloor.voidBoundaries ?? []).map(ensureCCW);
  const existingDoorWalls = new Set(doors.map(d => d.wallId));
  const existingWindowWalls = new Set(windows.map(w => w.wallId));

  type CandidateDeck = {
    hostWall: Wall;
    commonRoom: Room;
    poly: Polygon;
    a: Point;
    b: Point;
    outA: Point;
    outB: Point;
    area: number;
    doorWidth: number;
    score: number;
  };
  const candidates: CandidateDeck[] = [];
  for (const w of walls) {
    if (w.roomIds.length !== 1) continue;
    const ownerId = w.roomIds[0]!;
    if (!commonCircIds.has(ownerId)) continue;
    if (w.wallCurve === 'arc_chord') continue;
    const dx = w.endPoint.x - w.startPoint.x;
    const dy = w.endPoint.y - w.startPoint.y;
    const len = Math.hypot(dx, dy);
    if (len < 1300) continue;
    const commonRoom = commonCircRooms.find(r => r.id === ownerId)!;
    const ux = dx / len;
    const uy = dy / len;
    // Choose outward normal pointing away from commonRoom centroid.
    const mid = { x: (w.startPoint.x + w.endPoint.x) / 2, y: (w.startPoint.y + w.endPoint.y) / 2 };
    const rc = polygonBoundingBox(commonRoom.boundary);
    const rcx = rc.x + rc.width / 2;
    const rcy = rc.y + rc.height / 2;
    let nx = -uy;
    let ny = ux;
    if ((mid.x - rcx) * nx + (mid.y - rcy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const depth = Math.max(2500, Math.ceil(minGrossMm2 / len / 50) * 50);
    const outA = { x: w.startPoint.x + nx * depth, y: w.startPoint.y + ny * depth };
    const outB = { x: w.endPoint.x + nx * depth, y: w.endPoint.y + ny * depth };
    const deckPoly = ensureCCW({ points: [w.startPoint, w.endPoint, outB, outA] });
    const deckArea = polygonArea(deckPoly);
    if (deckArea < minRefugeAreaM2 * 1e6) continue;
    if (!insideEnv(deckPoly)) continue;
    // Must lie outside the existing floor plate and all rooms/voids (zero overlap / zero stolen area).
    if (polygonIntersectionArea(deckPoly, baseBoundaryCCW) >= 1) continue;
    if (existingRoomPolys.some(rp => polygonIntersectionArea(deckPoly, rp) >= 1)) continue;
    if (existingVoids.some(vp => polygonIntersectionArea(deckPoly, vp) >= 1)) continue;
    // Prefer unobstructed wall with no existing window and wider access (>= 1200 mm door).
    const doorWidth = len >= 1450 ? 1200 : 1050;
    const penalty =
      (commonRoom.type === RoomType.Staircase ? 200 : 0) +
      (existingWindowWalls.has(w.id) ? 500 : 0) +
      (existingDoorWalls.has(w.id) ? 500 : 0) +
      (depth / 100);
    candidates.push({
      hostWall: w,
      commonRoom,
      poly: deckPoly,
      a: w.startPoint,
      b: w.endPoint,
      outA,
      outB,
      area: deckArea,
      doorWidth,
      score: len - penalty,
    });
  }

  candidates.sort((c1, c2) => c2.score - c1.score);
  const chosen = candidates[0];
  let nextBoundary = baseFloor.boundary;
  let nextEnvelopeBoundary = baseFloor.envelopeBoundary;
  let refugeRoom: Room | undefined;

  if (chosen) {
    // Union deck into floor boundary (and envelopeBoundary if present).
    // IMPORTANT: Sutherland–Hodgman requires a convex clip polygon, so pass the
    // rectangular deck (chosen.poly) as the clip polygon (2nd argument).
    let candidateBoundary = baseFloor.boundary;
    let candidateEnvBoundary = baseFloor.envelopeBoundary;
    try {
      const merged = polygonClipping.union([toRing(baseFloor.boundary)], [toRing(chosen.poly)]);
      if (merged.length === 1 && merged[0]![0]!.length >= 4) {
        const nextPoly: Polygon = { points: merged[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
        if (isValidPolygon(nextPoly)) candidateBoundary = nextPoly;
      }
      if (baseFloor.envelopeBoundary) {
        const mergedEnv = polygonClipping.union([toRing(baseFloor.envelopeBoundary)], [toRing(chosen.poly)]);
        if (mergedEnv.length === 1 && mergedEnv[0]![0]!.length >= 4) {
          const nextEnvPoly: Polygon = { points: mergedEnv[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
          if (isValidPolygon(nextEnvPoly)) candidateEnvBoundary = nextEnvPoly;
        }
      }
    } catch {
      // Keep original boundary if union fails; do not emit an uncontained refuge room.
    }
    const bb = polygonBoundingBox(chosen.poly);
    const containedInNext = polygonIntersectionArea(ensureCCW(candidateBoundary), ensureCCW(chosen.poly)) >= chosen.area - 1;
    if (containedInNext) {
      nextBoundary = candidateBoundary;
      nextEnvelopeBoundary = candidateEnvBoundary;
      refugeRoom = {
        id: refugeId,
        name: 'Dedicated Common Fire Refuge Terrace',
        type: RoomType.Terrace,
        floorId,
        boundary: chosen.poly,
        x: bb.x,
        y: bb.y,
        width: bb.width,
        height: bb.height,
        rotation: 0,
        area: chosen.area,
        priority: 1,
        tags: ['refuge:terrace', 'fire_safety', 'common:refuge'],
        adjacencyRequirements: [],
        daylightRequirement: 'high' as never,
        privacyRequirement: 'low' as never,
        ventilationRequired: true,
        isFixed: true,
        spaceUse: 'OUTDOOR',
        planningZone: 'OUTDOOR',
        unitId: undefined,
      };
      rooms.push(refugeRoom);

      // Derive the shared host wall & 3 perimeter refuge parapet walls directly from
      // generateApartmentWalls so wallUse/boundaryRole/thickness match the canonical
      // exact wall graph (area-assessment.ts) while leaving all apartment & curved
      // balcony walls untouched.
      const canonicalRefugeWalls = generateApartmentWalls(rooms, floorId, nextBoundary, true)
        .filter(w => w.roomIds.includes(refugeId));
      const sharedCanonical = canonicalRefugeWalls.find(w => w.roomIds.includes(chosen.commonRoom.id));
      const outerCanonical = canonicalRefugeWalls.filter(w => !w.roomIds.includes(chosen.commonRoom.id));

      const hw = chosen.hostWall;
      (hw as unknown as { roomIds: string[] }).roomIds = [chosen.commonRoom.id, refugeId];
      if (sharedCanonical) {
        // Preserve the original host ID and direction. Clear any old guard
        // height and orient the canonical owners relative to the actual wall.
        const sameDirection =
          (hw.endPoint.x - hw.startPoint.x) * (sharedCanonical.endPoint.x - sharedCanonical.startPoint.x) +
          (hw.endPoint.y - hw.startPoint.y) * (sharedCanonical.endPoint.y - sharedCanonical.startPoint.y) > 0;
        Object.assign(hw, {
          type: sharedCanonical.type,
          wallUse: sharedCanonical.wallUse,
          boundaryRole: sharedCanonical.boundaryRole,
          thickness: sharedCanonical.thickness,
          heightMm: sharedCanonical.heightMm,
          leftRoomId: sameDirection ? sharedCanonical.leftRoomId : sharedCanonical.rightRoomId,
          rightRoomId: sameDirection ? sharedCanonical.rightRoomId : sharedCanonical.leftRoomId,
        });
      } else {
        (hw as unknown as { type: Wall['type'] }).type = 'internal' as Wall['type'];
        (hw as unknown as { wallUse: Wall['wallUse'] }).wallUse = 'CORE';
      }
      if (outerCanonical.length > 0) {
        outerCanonical.forEach((ow, idx) => {
          walls.push({
            ...ow,
            id: `${floorId}::refuge_parapet_${refugeLevel}_s${idx + 1}`,
            floorId,
            roomIds: [refugeId],
            boundaryRole: 'PARAPET',
            wallUse: ow.wallUse,
            heightMm: 1200,
          });
        });
      } else {
        const makeParapet = (suffix: string, startPoint: Point, endPoint: Point): Wall => ({
          id: `${floorId}::refuge_parapet_${refugeLevel}_${suffix}`,
          floorId,
          startPoint,
          endPoint,
          thickness: 115,
          heightMm: 1200,
          type: 'external' as Wall['type'],
          wallUse: 'PARAPET',
          boundaryRole: 'PARAPET',
          roomIds: [refugeId],
          loadBearing: false,
          hasOpening: false,
        });
        walls.push(
          makeParapet('s1', chosen.a, chosen.outA),
          makeParapet('s2', chosen.outA, chosen.outB),
          makeParapet('s3', chosen.outB, chosen.b),
        );
      }
      // Cut common fire exit door directly from common corridor/lobby/staircase to refuge deck.
      const doorPos = {
        x: snap10((chosen.a.x + chosen.b.x) / 2),
        y: snap10((chosen.a.y + chosen.b.y) / 2),
      };
      if (openingFitsApartmentWall(hw, doorPos, chosen.doorWidth)) {
        doors.push({
          id: `${floorId}::door_refuge_${refugeLevel}`,
          floorId,
          wallId: hw.id,
          position: doorPos,
          width: chosen.doorWidth,
          height: 2100,
          type: DoorType.Single,
          swingDirection: SwingDirection.Outward,
          connectsRooms: [chosen.commonRoom.id, refugeId],
        });
        (hw as { hasOpening: boolean }).hasOpening = true;
      }
    }
  }

  // Never fall back to renaming flat_01's private balcony or merging dining area.
  // If no dedicated common exterior deck fits inside permissibleEnvelope, leave
  // refugeRoom undefined (refugeAreaM2 = 0) so downstream fire-safety checks block delivery honestly.
  void preserveExactAreas;

  const floor: Floor = {
    ...baseFloor,
    id: floorId,
    level: refugeLevel,
    name: 'REFUGE_FLOOR_PLAN',
    boundary: nextBoundary,
    ...(nextEnvelopeBoundary ? { envelopeBoundary: nextEnvelopeBoundary } : {}),
    rooms,
    walls,
    doors,
    windows,
  };

  const ledger = measureApartmentAreaLedger(floor);
  const refugeAreaM2 = (refugeRoom?.area ?? 0) / 1e6;

  const audit: SheetLedgerAudit = {
    sheetId: 'sheet_04_refuge_plan',
    sheetName: `Sheet 04: Fire Refuge Floor Plan (Level ${refugeLevel})`,
    grossAreaMm2: ledger.gross,
    accountedAreaMm2: ledger.accounted,
    deltaMm2: ledger.delta,
    unassignedMm2: ledger.unassigned,
    isPlanarConserved: Math.abs(ledger.delta) < 0.001 && ledger.unassigned === 0,
  };

  return { floor, refugeAreaM2, audit };
}

// ─── Sheet 5 Solver: TERRACE_PLAN (Delta = 0.000 mm²) ────────────────────────

export interface TerraceSheetResult {
  readonly floor: Floor;
  readonly audit: SheetLedgerAudit;
}

export function solveTerraceSheet(
  config: MultiSheetApartmentConfig,
  envelope: Box2D,
  macro: MacroPartition,
  terraceLevel: number,
  plateBoundary?: Polygon,
): TerraceSheetResult {
  const floorId = `floor_terrace_${String(terraceLevel).padStart(2, '0')}`;
  const rooms: Room[] = [];
  const doors: Door[] = [];

  // 1. Locked Vertical Core Headroom Extrusions
  // Mumty Headroom over Staircase 1 & Staircase 2
  const mumty1 = createBoxRoom({
    id: 'terrace__stair_mumty_1',
    name: 'Staircase 01 Mumty & Headroom',
    architecturalRole: 'STAIR_MUMTY',
    type: RoomType.Staircase,
    spaceUse: 'CORE',
    box: macro.stairBoxes[0]!,
    floorId,
    tags: ['terrace:core'],
  });
  rooms.push(mumty1);

  // A mumty over EVERY stair, not only the first two: a split-core
  // organization has more, and a stair without roof headroom would terminate
  // into slab.
  for (let i = 1; i < macro.stairBoxes.length; i++) {
    rooms.push(createBoxRoom({
      id: `terrace__stair_mumty_${i + 1}`,
      name: i === 1 ? 'Staircase 02 Mumty & Fire Escape Headroom' : `Staircase 0${i + 1} Mumty & Headroom`,
      architecturalRole: 'STAIR_MUMTY',
      type: RoomType.Staircase,
      spaceUse: 'CORE',
      box: macro.stairBoxes[i]!,
      floorId,
      tags: ['terrace:core'],
    }));
  }

  // Lift Machine Room (LMR) over Lifts
  const lmr1 = createBoxRoom({
    id: 'terrace__lift_machine_room_1',
    name: config.architectureOptions?.liftSystem === 'MACHINE_ROOM_REQUIRED' ? 'Lift equipment room 01' : 'Lift headroom reservation 01',
    architecturalRole: config.architectureOptions?.liftSystem === 'MACHINE_ROOM_REQUIRED' ? 'LIFT_EQUIPMENT' : 'ROOF_EQUIPMENT_ZONE',
    type: RoomType.Custom,
    spaceUse: 'SERVICE',
    box: macro.liftBoxes[0]!,
    floorId,
    tags: ['terrace:core'],
  });
  rooms.push(lmr1);

  for (let i = 1; i < macro.liftBoxes.length; i++) {
    const machineRoom = config.architectureOptions?.liftSystem === 'MACHINE_ROOM_REQUIRED';
    rooms.push(createBoxRoom({
      id: `terrace__lift_machine_room_${i + 1}`,
      name: machineRoom ? `Lift equipment room 0${i + 1}` : `Lift headroom reservation 0${i + 1}`,
      architecturalRole: machineRoom ? 'LIFT_EQUIPMENT' : 'ROOF_EQUIPMENT_ZONE',
      type: RoomType.Custom,
      spaceUse: 'SERVICE',
      box: macro.liftBoxes[i]!,
      floorId,
      tags: ['terrace:core'],
    }));
  }

  // Overhead Water Tank (OHWT) over the primary lobby; any further lobby of the
  // chosen organization becomes roof plant area, so the terrace tiles exactly.
  // The overhead water tank sits over a real lift lobby where the organization
  // has one; any further lobby becomes roof plant area. Where the lifts open
  // straight onto the corridor there is no lobby rectangle to build on, and
  // the tank goes over the first circulation run instead.
  const terraceLobbyBoxes = macroLobbyBoxes(macro);
  const terraceCorridorBoxes = macroCorridorBoxes(macro);
  const tankBox = terraceLobbyBoxes[0] ?? terraceCorridorBoxes[0]!;
  const tankTookCorridor = !terraceLobbyBoxes.length;
  // Mutable copy of remaining circulation runs so a small lobby completely
  // spanned by a stair mumty can swap its equipment zone to an unused wing
  // end of a wide terrace vestibule (preserving exact tiling and tank area).
  const remainingVestibules: Box2D[] = terraceCorridorBoxes
    .slice(tankTookCorridor ? 1 : 0)
    .map(b => ({ ...b }));

  // Reserve a clear OPEN_CIRCULATION roof access landing along every side of
  // an equipment/tank zone that abuts a stair mumty so residents never exit a
  // staircase directly into an OHWT water tank or roof plant room. Exact
  // complementary slicing preserves 0.000 mm² planar conservation.
  const pushEquipmentWithMumtyAccess = (
    equipBox: Box2D,
    id: string,
    name: string,
    accessPrefix: string,
  ) => {
    const overlap1D = (a0: number, a1: number, b0: number, b1: number) =>
      Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
    const MIN_CORR = 1500;
    const TARGET_CORR = 1600;
    const MIN_EQUIP = 1800;
    let rem: Box2D = { ...equipBox };
    let stripIdx = 0;
    const touchesSide = (side: 'top' | 'bottom' | 'left' | 'right') =>
      macro.stairBoxes.some(m => {
        if (side === 'top') return Math.abs(m.y + m.h - rem.y) < 2 && overlap1D(m.x, m.x + m.w, rem.x, rem.x + rem.w) >= 1050;
        if (side === 'bottom') return Math.abs(m.y - (rem.y + rem.h)) < 2 && overlap1D(m.x, m.x + m.w, rem.x, rem.x + rem.w) >= 1050;
        if (side === 'left') return Math.abs(m.x + m.w - rem.x) < 2 && overlap1D(m.y, m.y + m.h, rem.y, rem.y + rem.h) >= 1050;
        return Math.abs(m.x - (rem.x + rem.w)) < 2 && overlap1D(m.y, m.y + m.h, rem.y, rem.y + rem.h) >= 1050;
      });
    const emitStrip = (box: Box2D) => {
      stripIdx += 1;
      rooms.push(createBoxRoom({
        id: stripIdx === 1 ? accessPrefix : `${accessPrefix}_${stripIdx}`,
        architecturalRole: 'OPEN_CIRCULATION',
        name: `Terrace Stair Access Landing (${name})`,
        type: RoomType.Corridor,
        spaceUse: 'COMMON',
        box,
        floorId,
        tags: ['terrace:core', 'terrace:stair-access'],
      }));
    };
    const sides: Array<'top' | 'bottom' | 'left' | 'right'> = ['top', 'bottom', 'left', 'right'];
    let sliced = false;
    for (const side of sides) {
      if (!touchesSide(side)) continue;
      const isVert = side === 'top' || side === 'bottom';
      const span = isVert ? rem.w : rem.h;
      const depthAvail = isVert ? rem.h : rem.w;
      const depth = depthAvail >= TARGET_CORR + MIN_EQUIP
        ? TARGET_CORR
        : depthAvail >= MIN_CORR + MIN_EQUIP
          ? MIN_CORR
          : 0;
      if (depth <= 0 || span < 1200) continue;
      sliced = true;
      if (side === 'top') {
        emitStrip({ x: rem.x, y: rem.y, w: rem.w, h: depth });
        rem = { x: rem.x, y: rem.y + depth, w: rem.w, h: rem.h - depth };
      } else if (side === 'bottom') {
        const eh = rem.h - depth;
        emitStrip({ x: rem.x, y: rem.y + eh, w: rem.w, h: depth });
        rem = { x: rem.x, y: rem.y, w: rem.w, h: eh };
      } else if (side === 'left') {
        emitStrip({ x: rem.x, y: rem.y, w: depth, h: rem.h });
        rem = { x: rem.x + depth, y: rem.y, w: rem.w - depth, h: rem.h };
      } else {
        const ew = rem.w - depth;
        emitStrip({ x: rem.x + ew, y: rem.y, w: depth, h: rem.h });
        rem = { x: rem.x, y: rem.y, w: ew, h: rem.h };
      }
    }
    // Corridor-shaped equipment strips (e.g. 1800 mm wide) cannot be split
    // across their thickness. Carve the exact mumty-facing landing segment(s)
    // along their long axis instead, keeping the remaining spans as equipment.
    if (!sliced) {
      const horiz = rem.w >= rem.h;
      const start = horiz ? rem.x : rem.y;
      const end = horiz ? rem.x + rem.w : rem.y + rem.h;
      const intervals: Array<[number, number]> = [];
      for (const m of macro.stairBoxes) {
        const abuts = horiz
          ? (Math.abs(m.y + m.h - rem.y) < 2 || Math.abs(m.y - (rem.y + rem.h)) < 2)
          : (Math.abs(m.x + m.w - rem.x) < 2 || Math.abs(m.x - (rem.x + rem.w)) < 2);
        if (!abuts) continue;
        const a0 = Math.max(start, horiz ? m.x : m.y);
        const a1 = Math.min(end, horiz ? m.x + m.w : m.y + m.h);
        if (a1 - a0 >= 1200) intervals.push([a0, a1]);
      }
      if (intervals.length > 0) {
        intervals.sort((a, b) => a[0] - b[0]);
        const merged: Array<[number, number]> = [];
        for (const iv of intervals) {
          const prev = merged[merged.length - 1];
          if (prev && iv[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], iv[1]);
          else merged.push([...iv]);
        }
        const segs: Array<{ lo: number; hi: number; isAccess: boolean }> = [];
        let cursor = start;
        for (const [lo, hi] of merged) {
          if (lo - cursor >= 1) segs.push({ lo: cursor, hi: lo, isAccess: false });
          segs.push({ lo, hi, isAccess: true });
          cursor = hi;
        }
        if (end - cursor >= 1) segs.push({ lo: cursor, hi: end, isAccess: false });
        const equipSegs = segs.filter(s => !s.isAccess && s.hi - s.lo >= 1200);
        if (equipSegs.length > 0) {
          let eqIdx = 0;
          for (const seg of segs) {
            const box: Box2D = horiz
              ? { x: seg.lo, y: rem.y, w: seg.hi - seg.lo, h: rem.h }
              : { x: rem.x, y: seg.lo, w: rem.w, h: seg.hi - seg.lo };
            if (seg.isAccess) {
              emitStrip(box);
            } else {
              eqIdx += 1;
              rooms.push(createBoxRoom({
                id: eqIdx === 1 ? id : `${id}_${eqIdx}`,
                architecturalRole: 'ROOF_EQUIPMENT_ZONE',
                name: eqIdx === 1 ? name : `${name} (${eqIdx})`,
                type: RoomType.Custom,
                spaceUse: 'SERVICE',
                box,
                floorId,
                tags: ['terrace:core'],
              }));
            }
          }
          return;
        }
        // Equipment box is entirely spanned by a stair mumty (e.g. narrow
        // lobby between lift and stair). Swap it into an end bay of a wide
        // terrace vestibule so the stair always exits into OPEN_CIRCULATION.
        const wideIdx = remainingVestibules.findIndex(v => v.w >= 6500 && v.h >= 2400);
        if (wideIdx >= 0) {
          const v = remainingVestibules[wideIdx]!;
          const eqW = Math.min(Math.max(1800, rem.w), Math.floor((v.w - 2200) / 10) * 10);
          if (eqW >= 1800) {
            const onRight = rem.x + rem.w / 2 > v.x + v.w / 2;
            const eqBox: Box2D = onRight
              ? { x: v.x + v.w - eqW, y: v.y, w: eqW, h: v.h }
              : { x: v.x, y: v.y, w: eqW, h: v.h };
            remainingVestibules[wideIdx] = onRight
              ? { x: v.x, y: v.y, w: v.w - eqW, h: v.h }
              : { x: v.x + eqW, y: v.y, w: v.w - eqW, h: v.h };
            emitStrip(rem);
            rooms.push(createBoxRoom({
              id,
              architecturalRole: 'ROOF_EQUIPMENT_ZONE',
              name,
              type: RoomType.Custom,
              spaceUse: 'SERVICE',
              box: eqBox,
              floorId,
              tags: ['terrace:core'],
            }));
            return;
          }
        }
      }
    }
    rooms.push(createBoxRoom({
      id,
      architecturalRole: 'ROOF_EQUIPMENT_ZONE',
      name,
      type: RoomType.Custom,
      spaceUse: 'SERVICE',
      box: rem,
      floorId,
      tags: ['terrace:core'],
    }));
  };

  pushEquipmentWithMumtyAccess(
    tankBox,
    'terrace__ohwt_tank',
    'Overhead Water Tank (OHWT — Domestic & Fire Reserve)',
    'terrace__stair_access_1',
  );

  for (let i = 1; i < terraceLobbyBoxes.length; i++) {
    pushEquipmentWithMumtyAccess(
      terraceLobbyBoxes[i]!,
      `terrace__roof_plant_${i + 1}`,
      `Roof Services Plant Zone 0${i + 1}`,
      `terrace__stair_access_${i + 1}`,
    );
  }

  // Terrace access vestibule over each remaining circulation run above, so the
  // roof tiles the same envelope exactly without doubling up on the tank.
  for (let i = 0; i < remainingVestibules.length; i++) {
    rooms.push(createBoxRoom({
      id: i === 0 && !tankTookCorridor ? 'terrace__corridor_vestibule' : `terrace__corridor_vestibule_${i + 1 + (tankTookCorridor ? 1 : 0)}`,
      architecturalRole: 'OPEN_CIRCULATION',
      name: remainingVestibules.length > 1 ? `Terrace Access Vestibule 0${i + 1}` : 'Terrace Access Vestibule',
      type: RoomType.Corridor,
      spaceUse: 'COMMON',
      box: remainingVestibules[i]!,
      floorId,
      tags: ['terrace:core'],
    }));
  }

  // Covered Weatherproof MEP Skylights over shafts; only explicit unroofed
  // OPEN_TO_SKY_VOID courtyards carry openToSky: true.
  for (let s = 0; s < macro.shaftBoxes.length; s++) {
    const isOtsVoid = macro.shaftRoles?.[s] === 'OPEN_TO_SKY_VOID';
    rooms.push(
      createBoxRoom({
        id: `terrace__shaft_head_${s + 1}`,
        architecturalRole: isOtsVoid ? 'OPEN_TO_SKY_VOID' : 'SERVICE_SHAFT',
        name: isOtsVoid ? 'Open-to-sky courtyard (no roof)' : `Service duct vent head 0${s + 1}`,
        type: RoomType.ServiceShaft,
        spaceUse: 'SERVICE',
        box: macro.shaftBoxes[s]!,
        floorId,
        tags: ['terrace:core', ...(macro.shaftTags?.[s] ?? [])],
        ...(isOtsVoid ? { openToSky: true } : {}),
      }),
    );
  }

  // 2. West Rooftop: Solar PV Array Zone
  const westBox = macro.flatBoxes[0]!;
  rooms.push(
    createBoxRoom({
      id: 'terrace__solar_pv_array',
      name: 'Rooftop Solar PV Array & Inverter Deck',
      type: RoomType.Terrace,
      spaceUse: 'OUTDOOR',
      box: westBox,
      floorId,
      tags: ['terrace:solar'],
    }),
  );

  // 3. East Rooftop: Terrace Yoga Sitout Deck & Open Waterproofed Terrace
  for (let fb = 1; fb < macro.flatBoxes.length; fb++) {
    const eastBox = macro.flatBoxes[fb]!;
    const yogaH = snap10(eastBox.h * 0.45);
    const openH = eastBox.h - yogaH;

    rooms.push(
      createBoxRoom({
        id: `terrace__yoga_deck_${fb}`,
        name: 'Terrace Gazebo, Yoga & Landscaped Sitout Deck',
        type: RoomType.Terrace,
        spaceUse: 'OUTDOOR',
        box: { x: eastBox.x, y: eastBox.y, w: eastBox.w, h: yogaH },
        floorId,
        tags: ['terrace:amenity'],
      }),
    );

    rooms.push(
      createBoxRoom({
        id: `terrace__open_waterproof_${fb}`,
        name: 'Open Waterproofed Rooftop Terrace',
        type: RoomType.Terrace,
        spaceUse: 'OUTDOOR',
        box: { x: eastBox.x, y: eastBox.y + yogaH, w: eastBox.w, h: openH },
        floorId,
        tags: ['terrace:open'],
      }),
    );
  }

  // 3b. Guarantee continuous OPEN_CIRCULATION connectivity from every stair
  // access / terrace vestibule to the other common circulation rooms and to at
  // least one OPEN_TERRACE deck without stepping through ROOF_EQUIPMENT_ZONE.
  // Exact rectangular complementary slicing preserves 0.000 mm² conservation.
  {
    const boxOf = (r: Room): Box2D => {
      const xs = r.boundary.points.map(p => p.x);
      const ys = r.boundary.points.map(p => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    };
    const sharedSpan = (a: Box2D, b: Box2D): { len: number; axis: 'h' | 'v'; lo: number; hi: number } | null => {
      if (Math.abs(a.x + a.w - b.x) < 2 || Math.abs(b.x + b.w - a.x) < 2) {
        const lo = Math.max(a.y, b.y);
        const hi = Math.min(a.y + a.h, b.y + b.h);
        if (hi - lo > 0) return { len: hi - lo, axis: 'v', lo, hi };
      }
      if (Math.abs(a.y + a.h - b.y) < 2 || Math.abs(b.y + b.h - a.y) < 2) {
        const lo = Math.max(a.x, b.x);
        const hi = Math.min(a.x + a.w, b.x + b.w);
        if (hi - lo > 0) return { len: hi - lo, axis: 'h', lo, hi };
      }
      return null;
    };
    const isCirc = (r: Room) => r.spaceUse === 'COMMON' && r.architecturalRole === 'OPEN_CIRCULATION';
    const isOpenDeck = (r: Room) => r.type === RoomType.Terrace && !r.unitId && r.spaceUse === 'OUTDOOR';
    const isCarvableEquip = (r: Room) =>
      r.spaceUse === 'SERVICE' &&
      r.architecturalRole === 'ROOF_EQUIPMENT_ZONE' &&
      !/lift_machine_room|shaft_head/i.test(r.id);

    const MIN_PASS = 1200;
    const minPassBetween = (a: Room, b: Room) => (sharedSpan(boxOf(a), boxOf(b))?.len ?? 0) >= MIN_PASS;

    const getComponents = () => {
      const walkable = rooms.filter(r => isCirc(r) || isOpenDeck(r));
      const compOf = new Map<string, number>();
      const comps: Room[][] = [];
      for (const r of walkable) {
        if (compOf.has(r.id)) continue;
        const cid = comps.length;
        const list: Room[] = [];
        const q = [r];
        compOf.set(r.id, cid);
        for (let i = 0; i < q.length; i++) {
          const cur = q[i]!;
          list.push(cur);
          for (const nxt of walkable) {
            if (compOf.has(nxt.id)) continue;
            if (minPassBetween(cur, nxt)) {
              compOf.set(nxt.id, cid);
              q.push(nxt);
            }
          }
        }
        comps.push(list);
      }
      return { compOf, comps };
    };

    const needsLink = () => {
      const { compOf, comps } = getComponents();
      const circRooms = rooms.filter(isCirc);
      if (circRooms.length === 0) return false;
      const firstCid = compOf.get(circRooms[0]!.id);
      if (firstCid === undefined) return true;
      // All OPEN_CIRCULATION rooms must share one component AND that component
      // must contain at least one OPEN_TERRACE room.
      if (!circRooms.every(r => compOf.get(r.id) === firstCid)) return true;
      return !comps[firstCid]!.some(isOpenDeck);
    };

    let linkCounter = 0;
    const makeLinkRoom = (box: Box2D, srcEquipName: string): Room => {
      linkCounter += 1;
      return createBoxRoom({
        id: `terrace__stair_access_link_${linkCounter}`,
        architecturalRole: 'OPEN_CIRCULATION',
        name: `Terrace Circulation Link (${srcEquipName})`,
        type: RoomType.Corridor,
        spaceUse: 'COMMON',
        box,
        floorId,
        tags: ['terrace:core', 'terrace:stair-access'],
      });
    };

    const carveEquipBetween = (eqIdx: number, a: Room, b: Room): boolean => {
      const eq = rooms[eqIdx]!;
      const eb = boxOf(eq);
      const sa = sharedSpan(eb, boxOf(a));
      const sb = sharedSpan(eb, boxOf(b));
      if (!sa || !sb || sa.len < MIN_PASS || sb.len < MIN_PASS) return false;

      // Choose the minimal exact sub-rectangle inside eb spanning [sa, sb].
      let cutLoX = eb.x;
      let cutHiX = eb.x + eb.w;
      let cutLoY = eb.y;
      let cutHiY = eb.y + eb.h;

      if (sa.axis === sb.axis) {
        // Opposite or same side along the same orientation.
        if (sa.axis === 'h') {
          const lo = Math.min(sa.lo, sb.lo);
          const hi = Math.max(sa.hi, sb.hi);
          cutLoX = Math.max(eb.x, lo);
          cutHiX = Math.min(eb.x + eb.w, hi);
        } else {
          const lo = Math.min(sa.lo, sb.lo);
          const hi = Math.max(sa.hi, sb.hi);
          cutLoY = Math.max(eb.y, lo);
          cutHiY = Math.min(eb.y + eb.h, hi);
        }
      } else {
        // Perpendicular L-junction corner!
        const sh = sa.axis === 'h' ? sa : sb;
        const sv = sa.axis === 'v' ? sa : sb;
        cutLoX = Math.max(eb.x, sh.lo);
        cutHiX = Math.min(eb.x + eb.w, sh.hi);
        cutLoY = Math.max(eb.y, sv.lo);
        cutHiY = Math.min(eb.y + eb.h, sv.hi);
      }

      // Snap to avoid sliver remainders (< 1 mm) and keep pure 1D slices when
      // a single axis covers the full equipment thickness.
      if (cutHiX - cutLoX < MIN_PASS || cutHiY - cutLoY < MIN_PASS) return false;
      const fullX = cutLoX - eb.x < 1 && eb.x + eb.w - cutHiX < 1;
      const fullY = cutLoY - eb.y < 1 && eb.y + eb.h - cutHiY < 1;

      const replacements: Room[] = [];
      let eqSubIdx = 0;
      const pushEqSub = (box: Box2D) => {
        if (box.w < 1 || box.h < 1) return;
        eqSubIdx += 1;
        replacements.push(createBoxRoom({
          id: eqSubIdx === 1 ? eq.id : `${eq.id}_part_${eqSubIdx}`,
          architecturalRole: 'ROOF_EQUIPMENT_ZONE',
          name: eq.name,
          type: RoomType.Custom,
          spaceUse: 'SERVICE',
          box,
          floorId,
          tags: [...eq.tags],
        }));
      };

      if (fullX && fullY) {
        replacements.push(makeLinkRoom(eb, eq.name));
      } else if (fullX) {
        if (cutLoY - eb.y >= 1) pushEqSub({ x: eb.x, y: eb.y, w: eb.w, h: cutLoY - eb.y });
        replacements.push(makeLinkRoom({ x: eb.x, y: cutLoY, w: eb.w, h: cutHiY - cutLoY }, eq.name));
        if (eb.y + eb.h - cutHiY >= 1) pushEqSub({ x: eb.x, y: cutHiY, w: eb.w, h: eb.y + eb.h - cutHiY });
      } else if (fullY) {
        if (cutLoX - eb.x >= 1) pushEqSub({ x: eb.x, y: eb.y, w: cutLoX - eb.x, h: eb.h });
        replacements.push(makeLinkRoom({ x: cutLoX, y: eb.y, w: cutHiX - cutLoX, h: eb.h }, eq.name));
        if (eb.x + eb.w - cutHiX >= 1) pushEqSub({ x: cutHiX, y: eb.y, w: eb.x + eb.w - cutHiX, h: eb.h });
      } else {
        // 2D corner slice: keep exact tiling via non-overlapping horizontal band
        // plus side strip along the carved band.
        if (cutLoY - eb.y >= 1) pushEqSub({ x: eb.x, y: eb.y, w: eb.w, h: cutLoY - eb.y });
        if (cutLoX - eb.x >= 1) pushEqSub({ x: eb.x, y: cutLoY, w: cutLoX - eb.x, h: cutHiY - cutLoY });
        replacements.push(makeLinkRoom({ x: cutLoX, y: cutLoY, w: cutHiX - cutLoX, h: cutHiY - cutLoY }, eq.name));
        if (eb.x + eb.w - cutHiX >= 1) pushEqSub({ x: cutHiX, y: cutLoY, w: eb.x + eb.w - cutHiX, h: cutHiY - cutLoY });
        if (eb.y + eb.h - cutHiY >= 1) pushEqSub({ x: eb.x, y: cutHiY, w: eb.w, h: eb.y + eb.h - cutHiY });
      }

      rooms.splice(eqIdx, 1, ...replacements);
      return true;
    };

    for (let iter = 0; iter < 16 && needsLink(); iter++) {
      const { compOf, comps } = getComponents();
      const circRooms = rooms.filter(isCirc);
      const circCompIds = [...new Set(circRooms.map(r => compOf.get(r.id)!))];
      const hasDeck = (cid: number) => comps[cid]!.some(isOpenDeck);

      // Prefer a single carvable equipment room bridging:
      //   1. two distinct circulation components (connects stairs + vestibules)
      //   2. a circulation component with no OPEN_TERRACE to any OPEN_TERRACE deck
      let best: { eqIdx: number; a: Room; b: Room; cost: number } | null = null;
      const evalCandidate = (eqIdx: number, a: Room, b: Room, prio: number) => {
        const eq = rooms[eqIdx]!;
        const eb = boxOf(eq);
        const sa = sharedSpan(eb, boxOf(a));
        const sb = sharedSpan(eb, boxOf(b));
        if (!sa || !sb || sa.len < MIN_PASS || sb.len < MIN_PASS) return;
        const cutW = sa.axis === 'h' ? (Math.max(sa.hi, sb.axis === 'h' ? sb.hi : eb.x + eb.w) - Math.min(sa.lo, sb.axis === 'h' ? sb.lo : eb.x)) : eb.w;
        const cutH = sa.axis === 'v' ? (Math.max(sa.hi, sb.axis === 'v' ? sb.hi : eb.y + eb.h) - Math.min(sa.lo, sb.axis === 'v' ? sb.lo : eb.y)) : eb.h;
        const isOhwt = /ohwt_tank/i.test(eq.id) && !rooms.some(o => o.id !== eq.id && /ohwt_tank/i.test(o.id));
        const cost = prio * 1e12 + (isOhwt ? 1e10 : 0) + cutW * cutH;
        if (!best || cost < best.cost) best = { eqIdx, a, b, cost };
      };

      for (let i = 0; i < rooms.length; i++) {
        const eq = rooms[i]!;
        if (!isCarvableEquip(eq)) continue;
        const adj = rooms.filter(r => (isCirc(r) || isOpenDeck(r)) && minPassBetween(eq, r));
        for (let ai = 0; ai < adj.length; ai++) {
          for (let bi = ai + 1; bi < adj.length; bi++) {
            const ra = adj[ai]!;
            const rb = adj[bi]!;
            const ca = compOf.get(ra.id)!;
            const cb = compOf.get(rb.id)!;
            if (ca === cb) continue;
            const aCirc = circCompIds.includes(ca);
            const bCirc = circCompIds.includes(cb);
            if (aCirc && bCirc) {
              evalCandidate(i, ra, rb, 0);
            } else if ((aCirc && !hasDeck(ca) && isOpenDeck(rb)) || (bCirc && !hasDeck(cb) && isOpenDeck(ra))) {
              evalCandidate(i, ra, rb, 1);
            } else if (aCirc && isOpenDeck(rb) || bCirc && isOpenDeck(ra)) {
              evalCandidate(i, ra, rb, 2);
            }
          }
        }
      }

      if (!best) break;
      const chosen = best as { eqIdx: number; a: Room; b: Room; cost: number };
      if (!carveEquipBetween(chosen.eqIdx, chosen.a, chosen.b)) break;
    }
  }

  // 4. Parapet Walls & Perimeter
  const terraceBoundary = plateBoundary ?? rectPolygon(envelope.x, envelope.y, envelope.w, envelope.h);
  const walls = generateApartmentWalls(rooms, floorId, terraceBoundary, true, config.architectureOptions?.guardHeightMm);

  // Explicit roof access: host every mumty exit on its real shared boundary,
  // preferring common circulation / open terrace before equipment zones (e.g. OHWT).
  const roleRank = (role?: string) =>
    role === 'OPEN_CIRCULATION' ? 0 : role === 'OPEN_TERRACE' ? 1 : role === 'ROOF_EQUIPMENT_ZONE' ? 2 : 9;
  for (const mumty of rooms.filter(r => r.architecturalRole === 'STAIR_MUMTY')) {
    const hosts = walls
      .filter(w => w.roomIds.includes(mumty.id) && w.roomIds.some(id => rooms.some(r => r.id === id && roleRank(r.architecturalRole) < 9)))
      .sort((a, b) => {
        const ra = roleRank(rooms.find(r => r.id === a.roomIds.find(id => id !== mumty.id))?.architecturalRole);
        const rb = roleRank(rooms.find(r => r.id === b.roomIds.find(id => id !== mumty.id))?.architecturalRole);
        const la = Math.hypot(a.endPoint.x - a.startPoint.x, a.endPoint.y - a.startPoint.y);
        const lb = Math.hypot(b.endPoint.x - b.startPoint.x, b.endPoint.y - b.startPoint.y);
        return ra - rb || lb - la;
      });
    const host = hosts.find(w => openingFitsApartmentWall(w, { x: (w.startPoint.x + w.endPoint.x) / 2, y: (w.startPoint.y + w.endPoint.y) / 2 }, 1050));
    if (!host) throw new Error(`ROOF_STAIR_ACCESS_UNAVAILABLE: ${mumty.id}`);
    const other = host.roomIds.find(id => id !== mumty.id)!;
    doors.push({ id: `${mumty.id}:roof-access`, floorId, wallId: host.id,
      position: { x: (host.startPoint.x + host.endPoint.x) / 2, y: (host.startPoint.y + host.endPoint.y) / 2 },
      width: 1050, height: 2100, type: DoorType.Single, swingDirection: SwingDirection.Outward, connectsRooms: [mumty.id, other] });
  }

  const floor: Floor = {
    id: floorId,
    buildingId: 'apartment_building',
    level: terraceLevel,
    name: 'TERRACE_PLAN',
    floorHeight: 3000,
    boundary: terraceBoundary,
    rooms,
    walls,
    doors,
    windows: [],
    stairs: [],
    columns: [],
  };

  const ledger = measureApartmentAreaLedger(floor);
  const audit: SheetLedgerAudit = {
    sheetId: 'sheet_05_terrace_plan',
    sheetName: 'Sheet 05: Rooftop Services & Terrace Plan',
    grossAreaMm2: ledger.gross,
    accountedAreaMm2: ledger.accounted,
    deltaMm2: ledger.delta,
    unassignedMm2: ledger.unassigned,
    isPlanarConserved: Math.abs(ledger.delta) < 0.001 && ledger.unassigned === 0,
  };

  return { floor, audit };
}

// ─── Sheet 6 Solver: AREA_SCHEDULE_SHEET (UDCPR / NBC Statements) ─────────────

export function generateApartmentProjectSchedule(params: {
  config: MultiSheetApartmentConfig;
  siteSheet: SitePlanSheetResult;
  stiltSheet: StiltParkingSheetResult;
  typicalSheet: TypicalFloorSheetResult;
  refugeSheet?: RefugeFloorSheetResult;
  terraceSheet: TerraceSheetResult;
  stackParams: BuildingStackParameters;
}): ApartmentProjectSchedule {
  const { config, siteSheet, stiltSheet, typicalSheet, refugeSheet, terraceSheet } = params;

  const plotAreaM2 = (config.plotWidthMm * config.plotDepthMm) / 1e6;
  const plotAreaSqFt = plotAreaM2 * 10.7639;

  const typicalFloor = typicalSheet.floor;
  const groundCoverageM2 = typicalFloor.footprintMetrics?.occupiedAreaM2 ?? polygonArea(typicalFloor.boundary) / 1e6;
  const groundCoveragePercent = (groundCoverageM2 / plotAreaM2) * 100;
  const setbackAreaM2 = Math.max(0, plotAreaM2 - groundCoverageM2);

  // ROS Landscape Garden area
  const rosZones = siteSheet.siteZones.filter(z => z.kind === 'garden');
  const rosLandscapeAreaM2 = rosZones.reduce((sum, z) => sum + z.area, 0) / 1e6;
  const rosLandscapePercent = (rosLandscapeAreaM2 / plotAreaM2) * 100;

  // Permissible FSI under UDCPR 2020 / Pune PMC rules based on road width
  const roadW = config.roadWidthMm;
  const permissibleFsi =
    roadW >= 24000 ? 3.0 :
    roadW >= 18000 ? 2.5 :
    roadW >= 12000 ? 2.0 :
    roadW >= 9000 ? 1.5 : 1.2;

  const floorBuiltUpM2 = groundCoverageM2;
  const totalBuiltUpAreaM2 = floorBuiltUpM2 * config.numTypicalFloors;
  const consumedFsi = totalBuiltUpAreaM2 / plotAreaM2;

  // Measure typical floor usable carpet per flat
  const typicalLedger = measureApartmentAreaLedger(typicalFloor);
  const flatSchedule: FlatScheduleItem[] = [];
  let totalTypicalCarpetM2 = 0;

  for (const flat of typicalSheet.structure.flats) {
    const flatRooms = typicalFloor.rooms.filter(r => r.unitId === flat.id);
    const carpetMm2 = flatRooms
      .filter(r => r.spaceUse === 'UNIT' && r.type !== RoomType.Balcony)
      .reduce((sum, r) => sum + (typicalLedger.roomUsable[r.id] ?? r.area), 0);
    const balconyMm2 = flatRooms
      .filter(r => r.spaceUse === 'OUTDOOR' || r.type === RoomType.Balcony)
      .reduce((sum, r) => sum + (typicalLedger.roomUsable[r.id] ?? r.area), 0);

    const carpetM2 = carpetMm2 / 1e6;
    const balconyM2 = balconyMm2 / 1e6;
    const totalUnitBuiltUpM2 = carpetM2 + balconyM2 + (carpetM2 + balconyM2) * 0.15; // +15% wall & pro-rata core

    totalTypicalCarpetM2 += carpetM2;

    flatSchedule.push({
      flatId: flat.id,
      flatNumber: flat.label,
      bhkType: flat.unitType as ApartmentBhkType,
      reraCarpetAreaM2: Math.round(carpetM2 * 100) / 100,
      reraCarpetAreaSqFt: Math.round(carpetM2 * 10.7639),
      balconyAreaM2: Math.round(balconyM2 * 100) / 100,
      balconyAreaSqFt: Math.round(balconyM2 * 10.7639),
      totalBuiltUpAreaM2: Math.round(totalUnitBuiltUpM2 * 100) / 100,
      totalBuiltUpAreaSqFt: Math.round(totalUnitBuiltUpM2 * 10.7639),
    });
  }

  const totalReraCarpetAreaM2 = totalTypicalCarpetM2 * config.numTypicalFloors;
  const floorPlateEfficiencyPercent = (totalTypicalCarpetM2 / floorBuiltUpM2) * 100;

  // Parking Ledger under UDCPR Table 13.1 / NBC 2016
  let reqCarStalls = 0;
  let req2WStalls = 0;
  for (const flat of typicalSheet.structure.flats) {
    if (flat.unitType === '2BHK') {
      reqCarStalls += 1;
      req2WStalls += 2;
    } else if (flat.unitType === '3BHK') {
      reqCarStalls += 1.5;
      req2WStalls += 2;
    } else if (flat.unitType === '4BHK') {
      reqCarStalls += 2;
      req2WStalls += 4;
    } else {
      reqCarStalls += 1;
      req2WStalls += 1;
    }
  }

  const visitorFactor = 1 + (config.visitorParkingPercent ?? 10) / 100;
  const totalReqCar = Math.ceil(reqCarStalls * config.numTypicalFloors * visitorFactor);
  const totalReq2W = Math.ceil(req2WStalls * config.numTypicalFloors * visitorFactor);

  const stackMult = config.parkingMode === 'MECHANICAL_STACK' ? 2 : 1;
  const stiltCar = stiltSheet.carBaysCount * stackMult;
  const surfaceCar = siteSheet.siteZones.filter(z => z.kind === 'parking' && z.name.includes('Car')).length;
  const providedCar = stiltCar + surfaceCar;

  const stilt2W = stiltSheet.bikeBaysCount;
  const surface2W = siteSheet.siteZones.filter(z => z.kind === 'parking' && z.name.includes('2-Wheeler')).length * 4;
  const provided2W = stilt2W + surface2W;

  const parking: ParkingSchedule = {
    requiredCarStalls: totalReqCar,
    providedCarStalls: providedCar,
    stiltCarStalls: stiltCar,
    surfaceCarStalls: surfaceCar,
    stackParkingMultiplier: stackMult,
    visitorCarStalls: Math.ceil(totalReqCar * 0.10),
    requiredTwoWheelerStalls: totalReq2W,
    providedTwoWheelerStalls: provided2W,
    visitorTwoWheelerStalls: Math.ceil(totalReq2W * 0.10),
  };

  const sheetAudits: SheetLedgerAudit[] = [
    siteSheet.audit,
    stiltSheet.audit,
    typicalSheet.audit,
    ...(refugeSheet ? [refugeSheet.audit] : []),
    terraceSheet.audit,
  ];

  const overallDeltaMm2 = sheetAudits.reduce((sum, a) => sum + Math.abs(a.deltaMm2), 0);

  let areaTargetDiagnostic: AreaTargetDiagnostic | undefined;
  const promptIntentForDiag = (() => {
    try {
      return interpretArchitecturalIntent({
        flatsPerFloor: config.flatsPerFloor,
        unitTypes: (config.units ?? []).map(u => u.bhkType),
        aiPrompt: config.aiPrompt,
        buildingShape: config.buildingShape,
        buildingMassingShape: config.buildingMassingShape,
      });
    } catch {
      return undefined;
    }
  })();
  // Per-apartment contracts are evaluated on every unit of the final building.
  // A legacy floor-average diagnostic must never override an individual miss.
  const targetSqFt = config.areaMode === 'auto_built_up' || areaRequirements(config) ? undefined : config.targetAreaSqFt ?? promptIntentForDiag?.mandatory.targetAreaSqFt;
  if (targetSqFt !== undefined && targetSqFt > 0) {
    const scope: AreaTargetScope =
      config.areaTargetScope ?? promptIntentForDiag?.mandatory.areaTargetScope ?? 'PER_APARTMENT_CARPET';
    const requestedM2 = Math.round((targetSqFt / 10.7639) * 100) / 100;
    const achievedM2 =
      scope === 'GROSS_FLOOR_AREA'
        ? Math.round(groundCoverageM2 * 100) / 100
        : scope === 'FLOOR_TOTAL_CARPET'
          ? Math.round(totalTypicalCarpetM2 * 100) / 100
          : Math.round((totalTypicalCarpetM2 / Math.max(1, flatSchedule.length)) * 100) / 100;
    const achievedSqFt = Math.round(achievedM2 * 10.7639 * 10) / 10;
    const minHabitableGrossM2 = 310.08; // 20,400 x 15,200 mm minimum for 4 x 2BHK + 2 stairs + central lift
    const relErr = Math.abs(achievedM2 - requestedM2) / Math.max(1, requestedM2);
    let status: AreaTargetDiagnostic['status'];
    let explanation: string;
    if (scope === 'GROSS_FLOOR_AREA' && requestedM2 < minHabitableGrossM2) {
      status = 'INFEASIBLE_BELOW_MINIMUM_HABITABLE_FLOOR_PLATE';
      explanation =
        `Requested ${targetSqFt} sq. ft. (${requestedM2} m²) gross floor area is below the ${minHabitableGrossM2} m² ` +
        `(${Math.round(minHabitableGrossM2 * 10.7639)} sq. ft.) minimum habitable floor plate required for ${config.flatsPerFloor} ` +
        `units + 2 staircases + central lift under NBC 2016 / UDCPR minimums; clamped to minimum habitable floor plate.`;
    } else if (relErr <= 0.15) {
      status = 'ACHIEVED';
      explanation = `Achieved ${achievedSqFt} sq. ft. (${achievedM2} m²) for ${scope} against ${targetSqFt} sq. ft. (${requestedM2} m²) target.`;
    } else {
      status = 'CLAMPED_TO_ENVELOPE_MAX';
      explanation = `Target ${targetSqFt} sq. ft. (${requestedM2} m²) for ${scope} was bounded by the permissible plot envelope (${achievedSqFt} sq. ft. / ${achievedM2} m² achieved).`;
    }
    areaTargetDiagnostic = {
      scope,
      requestedAreaSqFt: targetSqFt,
      requestedAreaM2: requestedM2,
      achievedAreaSqFt: achievedSqFt,
      achievedAreaM2: achievedM2,
      minFeasibleGrossAreaM2: minHabitableGrossM2,
      minFeasibleGrossAreaSqFt: Math.round(minHabitableGrossM2 * 10.7639),
      requestedSqFt: targetSqFt,
      requestedM2,
      achievedSqFt,
      achievedM2,
      minimumFeasibleGrossM2: minHabitableGrossM2,
      status,
      explanation,
    };
  }

  return {
    plotAreaM2: Math.round(plotAreaM2 * 100) / 100,
    plotAreaSqFt: Math.round(plotAreaSqFt),
    setbackAreaM2: Math.round(setbackAreaM2 * 100) / 100,
    groundCoverageM2: Math.round(groundCoverageM2 * 100) / 100,
    groundCoveragePercent: Math.round(groundCoveragePercent * 10) / 10,
    rosLandscapeAreaM2: Math.round(rosLandscapeAreaM2 * 100) / 100,
    rosLandscapePercent: Math.round(rosLandscapePercent * 10) / 10,
    permissibleFsi,
    consumedFsi: Math.round(consumedFsi * 100) / 100,
    totalBuiltUpAreaM2: Math.round(totalBuiltUpAreaM2 * 100) / 100,
    totalReraCarpetAreaM2: Math.round(totalReraCarpetAreaM2 * 100) / 100,
    floorPlateEfficiencyPercent: Math.round(floorPlateEfficiencyPercent * 10) / 10,
    flatSchedule,
    parking,
    sheetAudits,
    overallDeltaMm2,
    ...(areaTargetDiagnostic ? { areaTargetDiagnostic } : {}),
  };
}

/** Global entity identity is floor-scoped; all local references move together. */
function namespaceFloorEntities(floor: Floor): Floor {
  const id = (value: string): string => value.startsWith(`${floor.id}::`) ? value : `${floor.id}::${value}`;
  const reference = (value: string | undefined): string | undefined => value ? id(value) : undefined;
  return { ...floor,
    rooms: floor.rooms.map(room => ({ ...room, id: id(room.id), floorId: floor.id, bathroomOwnerRoomId: reference(room.bathroomOwnerRoomId) })),
    walls: floor.walls.map(wall => ({ ...wall, id: id(wall.id), floorId: floor.id, roomIds: wall.roomIds.map(id), leftRoomId: reference(wall.leftRoomId), rightRoomId: reference(wall.rightRoomId) })),
    doors: floor.doors.map(door => ({ ...door, id: id(door.id), floorId: floor.id, wallId: id(door.wallId), connectsRooms: [id(door.connectsRooms[0]), door.connectsRooms[1].startsWith('__') ? door.connectsRooms[1] : id(door.connectsRooms[1])] as const })),
    windows: floor.windows.map(window => ({ ...window, id: id(window.id), floorId: floor.id, wallId: id(window.wallId), roomId: id(window.roomId) })),
    stairs: floor.stairs.map(stair => ({ ...stair, id: id(stair.id), floorId: floor.id })),
    columns: floor.columns.map(column => ({ ...column, id: id(column.id), floorId: floor.id })),
    beams: floor.beams?.map(beam => ({ ...beam, id: id(beam.id), floorId: floor.id, startColumnId: reference(beam.startColumnId), endColumnId: reference(beam.endColumnId) })),
    canonicalStaircases: floor.canonicalStaircases?.map(stair => ({ ...stair, id: id(stair.id), floorId: floor.id })),
    furniture: floor.furniture?.map(item => ({ ...item, id: id(item.id), roomId: id(item.roomId) })),
  };
}

const FLAT_BUILT_UP_LIMITS_SQM = {
  '1BHK': [50, 68],
  '2BHK': [85, 118],
  '3BHK': [125, 170],
  '4BHK': [175, 235],
} as const;



function sizeOversizedApartmentEnvelope(
  envelope: Box2D,
  config: MultiSheetApartmentConfig,
  massingShape: BuildingMassingShape,
): Box2D {
  const unitTypes = config.units?.length
    ? config.units.map(u => u.bhkType)
    : Array.from({ length: config.flatsPerFloor }, () => '2BHK' as ApartmentBhkType);

  // Compact single-family house footprint (1 unit/floor)
  if (config.flatsPerFloor === 1) {
    const bhk = unitTypes[0] ?? '3BHK';
    const [targetW, targetH] =
      bhk === '1BHK' ? [7800, 10600] :
      bhk === '2BHK' ? [8000, 11600] :
      bhk === '4BHK' ? [10200, 13400] :
      [8200, 12800];
    const builtW = Math.min(envelope.w, targetW);
    const builtH = Math.min(envelope.h, targetH);
    if (builtW >= envelope.w - 100 && builtH >= envelope.h - 100) return envelope;
    const xMargin = snap10((envelope.w - builtW) / 2);
    const yMargin = snap10((envelope.h - builtH) / 2);
    return {
      x: envelope.x + xMargin,
      y: envelope.y + yMargin,
      w: envelope.w - 2 * xMargin,
      h: envelope.h - 2 * yMargin,
    };
  }

  // Multi-flat module-up footprint: compute realistic human-scale building area for (flatsPerFloor, bhkMix, buildingShape)
  const apartmentArea = unitTypes.reduce((area, bhkType, idx) => {
    const [min, max] = FLAT_BUILT_UP_LIMITS_SQM[bhkType];
    const carpetSqFt = config.units?.[idx]?.targetCarpetSqFt ?? config.units?.[idx]?.sizingHintSqFt;
    const target = carpetSqFt && carpetSqFt > 0 ? carpetSqFt * 0.09290304 / 0.76 : (min + max) / 2;
    return area + Math.min(max, Math.max(min, target));
  }, 0);
  const sharedCoreAndCorridorArea = 42 + config.flatsPerFloor * 5;
  const courtyardMultiplier =
    massingShape === 'U_SHAPE_COURTYARD' || massingShape === 'L_SHAPE_CORNER' ? 1.24 :
    massingShape === 'T_SHAPE_WING' || massingShape === 'CURVED_ARC' ? 1.22 :
    massingShape === 'H_SHAPE_WING' ? 1.18 :
    massingShape === 'PINWHEEL_CLUSTER' || massingShape === 'STEPPED_OFFSET_BLOCK' ? 1.14 :
    1.0;

  const targetArea = (apartmentArea + sharedCoreAndCorridorArea) * courtyardMultiplier * 1_000_000;
  const aspectHint =
    massingShape === 'H_SHAPE_WING' || massingShape === 'CURVED_ARC' || massingShape === 'T_SHAPE_WING' ? 1.14 :
    massingShape === 'U_SHAPE_COURTYARD' ? 1.10 :
    1.06;
  const maxWidthCap = config.flatsPerFloor >= 5 ? 36000 : massingShape !== 'COMPACT_DOUBLE_LOADED' ? 35000 : 32000;
  const maxDepthCap = config.flatsPerFloor >= 5 ? 33000 : massingShape !== 'COMPACT_DOUBLE_LOADED' ? 31000 : 28500;
  const hasLargeUnit = unitTypes.some(t => t === '3BHK' || t === '4BHK');
  // Four-flat T plans place two dwellings beside the core in the stem.
  const fourFlatT = massingShape === 'T_SHAPE_WING' && config.flatsPerFloor === 4;
  // Two two-bedroom flats beside a shared core need two public zones wide
  // enough to accommodate kitchen worktops, the dining portal and the sit-out.
  const pairedTwoBedroom = config.flatsPerFloor === 4 && unitTypes.every(t => t === '2BHK');
  const needsDeepWingFor3Bhk =
    hasLargeUnit &&
    ['o_shape_donut', 's_shape_serpentine', 'butterfly_pinwheel', 'c_shape_courtyard'].includes(
      config.buildingShape ?? '',
    );
  const minShapeW =
    fourFlatT ? 34000 :
    needsDeepWingFor3Bhk && config.buildingShape === 's_shape_serpentine' ? 40000 :
    needsDeepWingFor3Bhk && (config.buildingShape === 'o_shape_donut' || config.buildingShape === 'c_shape_courtyard') ? 36000 :
    needsDeepWingFor3Bhk ? 34000 :
    massingShape === 'T_SHAPE_WING' || massingShape === 'L_SHAPE_CORNER' ? 29000 :
    massingShape !== 'COMPACT_DOUBLE_LOADED' ? 25500 :
    hasLargeUnit && config.flatsPerFloor >= 4 ? 29000 :
    pairedTwoBedroom ? 28500 : 18500;
  const minShapeH =
    fourFlatT ? 28500 :
    needsDeepWingFor3Bhk && (config.buildingShape === 'o_shape_donut' || config.buildingShape === 'c_shape_courtyard') ? 31000 :
    needsDeepWingFor3Bhk && config.buildingShape === 's_shape_serpentine' ? 30000 :
    massingShape === 'T_SHAPE_WING' || massingShape === 'L_SHAPE_CORNER' ? 25000 :
    massingShape !== 'COMPACT_DOUBLE_LOADED' ? 23500 :
    hasLargeUnit && config.flatsPerFloor >= 4 ? 23500 :
    pairedTwoBedroom ? 23800 : 15500;

  const westCount=Math.floor(config.flatsPerFloor/2);
  const wingWeight=(types:readonly string[])=>types.reduce((sum,t)=>sum+(BHK_BAY_WEIGHTS[t]??1),0);
  const west=wingWeight(unitTypes.slice(0,westCount)),east=wingWeight(unitTypes.slice(westCount));
  const mixedSpan = config.flatsPerFloor === 5 && new Set(unitTypes).size>1 && west>0 && east>0 && massingShape==='COMPACT_DOUBLE_LOADED'
    ? requiredCoreBandWidth({compact:false,corridorSides:'BOTH'}) + FLAT_BOUNDS.balconySpanMm*(west+east)/Math.min(west,east)
    : 0;
  let targetWidth = Math.min(envelope.w, maxWidthCap, Math.max(Math.min(envelope.w, Math.max(minShapeW,snap10(mixedSpan))), snap10(Math.sqrt(targetArea * aspectHint))));
  let targetDepth = Math.min(envelope.h, maxDepthCap, Math.max(Math.min(envelope.h, Math.max(minShapeH, snap10(mixedSpan))), snap10(targetArea / Math.max(1, targetWidth))));

  // Preserve residential plots up to 46m x 35m (42m x 30m envelope) at 88-98% utilization;
  // compact oversized estates (including 50m x 40m plots whose 46m x 35m envelope is inset by 1.5%
  // to 44.62m x 33.95m) so rooms remain proportional.
  const wSurplus = envelope.w / Math.max(1, targetWidth);
  const hSurplus = envelope.h / Math.max(1, targetDepth);
  const isEstateOversized =
    config.flatsPerFloor >= 5
      ? (envelope.w >= 44000 || envelope.h >= 33500)
      : (envelope.w >= 44500 || envelope.h >= 33800);
  if (!isEstateOversized || (mixedSpan > 0 && Math.min(envelope.w,envelope.h) <= mixedSpan)) {
    return envelope;
  }
  if (
    massingShape === 'COMPACT_DOUBLE_LOADED' &&
    !isEstateOversized &&
    (Math.min(wSurplus, hSurplus) < 1.65 || Math.max(wSurplus, hSurplus) < 2.5)
  ) {
    return envelope;
  }
  if (envelope.w <= targetWidth * 1.15 && envelope.h <= targetDepth * 1.15) {
    return envelope;
  }

  targetWidth = Math.min(envelope.w, targetWidth);
  targetDepth = Math.min(envelope.h, targetDepth);
  const xMargin = snap10((envelope.w - targetWidth) / 2);
  const yMargin = snap10((envelope.h - targetDepth) / 2);
  return {
    x: envelope.x + xMargin,
    y: envelope.y + yMargin,
    w: envelope.w - 2 * xMargin,
    h: envelope.h - 2 * yMargin,
  };
}

// ─── Master Engine: solveMultiSheetApartmentProject ──────────────────────────

export function solveMultiSheetApartmentProject(
  rawConfig: MultiSheetApartmentConfig,
  onStage?: (stage: 'UNIT_SPATIAL_SLICING' | 'WALL_AND_OPENING_TOPOLOGY' | 'COLUMN_AND_BEAM_GRID') => void,
  recovery?: {
    readonly legacyOnly?: boolean;
    readonly skipComplianceGate?: boolean;
    readonly complianceAttempt?: number;
    readonly deadlineMs?: number;
    readonly wingEnvelopeMm?: readonly [number, number];
    readonly topologyTrial?: number;
    readonly parkingFrontage?: boolean;
  },
): MultiSheetApartmentResult {
  if (!isMatchingMassing(rawConfig.buildingShape, rawConfig.buildingMassingShape)) {
    throw new Error('Conflicting building shape and massing. Reselect the requested family.');
  }
  if (rawConfig.crescentVersion===1 && rawConfig.areaMode!=='auto_built_up')
    throw new Error('Native crescent exact sizing is unsupported. Area locks were retained.');
  rawConfig = normalizeAreaConfig(rawConfig);
  const areaBrief = areaRequirements(rawConfig);
  requireAreaFeasibility(rawConfig, areaBrief);
  const deadlineMs = recovery?.deadlineMs ?? Date.now() + 18000;
  const plotWidthMm = rawConfig.plotWidthMm ?? (rawConfig as any).siteWidthMm ?? 50000;
  const plotDepthMm = rawConfig.plotDepthMm ?? (rawConfig as any).siteDepthMm ?? 50000;
  const numTypicalFloors = rawConfig.numTypicalFloors ?? (rawConfig as any).floorCount ?? 4;
  const roadWidthMm = rawConfig.roadWidthMm ?? 12000;
  const roadAccessSides = rawConfig.roadAccessSides ?? [(rawConfig as any).roadFacing ?? Direction.South];
  const lotAllotmentMode = rawConfig.lotAllotmentMode ?? 'STATUTORY_SETBACK_100_PERCENT';
  const jurisdiction = rawConfig.jurisdiction ?? 'pune_pmc';
  const verticalStackType = rawConfig.verticalStackType ?? 'STILT_PLUS_N';
  const parsedMixed = areaBrief ? undefined : parseMixedUnitProgram(rawConfig.aiPrompt);
  const existingTypes = (rawConfig.units ?? []).map(u => u.bhkType);
  const applyMixed = Boolean(
    parsedMixed &&
    parsedMixed.length >= 2 &&
    parsedMixed.length <= 6 &&
    (existingTypes.length !== parsedMixed.length || new Set(existingTypes).size <= 1),
  );
  const flatsPerFloor = (applyMixed ? parsedMixed!.length : rawConfig.flatsPerFloor ?? 4) as 1 | 2 | 3 | 4 | 5 | 6;
  const resolvedUnits = applyMixed ? mixedUnitSpecs(parsedMixed!) : rawConfig.units;
  const selectedStyle = getIndianBuildingStyleById(
    rawConfig.buildingStyleId ?? rawConfig.siteConfig?.buildingStyleId,
  );
  const resolvedParkingInput = rawConfig.parkingConfig ?? rawConfig.siteConfig?.parkingConfig;
  const resolvedDevelopmentType = rawConfig.siteConfig?.developmentType ?? 'standalone';
  const resolvedAmenities = rawConfig.siteConfig?.societyAmenities ?? DEFAULT_SOCIETY_AMENITIES;

  const siteAmenities = rawConfig.siteAmenities ?? DEFAULT_SITE_AMENITIES;
  const stiltAmenities = rawConfig.stiltAmenities ?? DEFAULT_STILT_AMENITIES;
  const terraceAmenities = rawConfig.terraceAmenities ?? DEFAULT_TERRACE_AMENITIES;
  const parkingMode =
    rawConfig.parkingMode ??
    (resolvedParkingInput?.systemType === 'hydraulic_stack' ||
    resolvedParkingInput?.systemType === 'puzzle_lift_slide'
      ? 'MECHANICAL_STACK'
      : 'STILT_AND_SURFACE');
  const requestedBuildingShape: BuildingShape | undefined =
    rawConfig.buildingShape ??
    (rawConfig.buildingMassingShape ? mapMassingShapeToBuildingShape(rawConfig.buildingMassingShape) : undefined) ??
    selectedStyle?.recommendedMassingShape;
  const requestedMassingShape: BuildingMassingShape | undefined =
    rawConfig.buildingMassingShape ??
    (requestedBuildingShape ? mapBuildingShapeToMassingShape(requestedBuildingShape) : undefined);

  const parkingSummary = computeParkingEngineeringSummary({
    systemType: resolvedParkingInput?.systemType ?? (parkingMode === 'MECHANICAL_STACK' ? 'hydraulic_stack' : DEFAULT_PARKING_CONFIG.systemType),
    parkingConfig: resolvedParkingInput,
    totalResidentialUnits: flatsPerFloor * numTypicalFloors,
    plotWidthMm,
    plotDepthMm,
    basementHeightMm: rawConfig.basementHeightMm ?? 3300,
  });

  const resolvedSiteConfig: BuildingSiteConfig | undefined =
    rawConfig.siteConfig || rawConfig.parkingConfig || selectedStyle
      ? {
          ...(selectedStyle ? { buildingStyleId: selectedStyle.id } : {}),
          developmentType: resolvedDevelopmentType,
          societyAmenities: resolvedAmenities,
          parkingConfig: parkingSummary.resolvedConfig,
        }
      : undefined;

  // A compact rectangular area estimate can leave the native wing solver
  // with less usable depth than its rooms require. For unsized four-flat
  // briefs use the same setback-aware envelope as the automatic wizard.
  const unsizedWing = flatsPerFloor === 4
    && ['triangle_wedge', 'y_shape_triwing', 's_shape_serpentine'].includes(requestedBuildingShape ?? '')
    && !rawConfig.areaMode && !rawConfig.aiPrompt && !rawConfig.customAreaConfig
    && !rawConfig.areaTargetScope && !rawConfig.structuralLayoutMode
    && rawConfig.targetAreaSqFt === undefined && !rawConfig.areaContractVersion
    && !resolvedUnits?.some(u => u.targetCarpetSqFt !== undefined || u.targetBuiltUpSqFt !== undefined || u.targetSuperBuiltUpSqFt !== undefined);
  const config: MultiSheetApartmentConfig = {
    ...rawConfig,
    ...(unsizedWing ? { areaMode: 'auto_built_up' as const } : {}),
    plotWidthMm,
    plotDepthMm,
    numTypicalFloors,
    roadWidthMm,
    roadAccessSides,
    lotAllotmentMode,
    jurisdiction,
    verticalStackType,
    flatsPerFloor,
    ...(selectedStyle ? { buildingStyleId: selectedStyle.id } : {}),
    ...(resolvedSiteConfig ? { siteConfig: resolvedSiteConfig, parkingConfig: parkingSummary.resolvedConfig } : {}),
    ...(rawConfig.floorToFloorHeightMm !== undefined
      ? { floorToFloorHeightMm: rawConfig.floorToFloorHeightMm }
      : selectedStyle
        ? { floorToFloorHeightMm: selectedStyle.floorToFloorMm }
        : {}),
    ...(rawConfig.cornerWindowStyle !== undefined
      ? { cornerWindowStyle: rawConfig.cornerWindowStyle }
      : selectedStyle
        ? { cornerWindowStyle: selectedStyle.cornerWindowDefault }
        : {}),
    ...(rawConfig.staggeredBalconies !== undefined
      ? { staggeredBalconies: rawConfig.staggeredBalconies }
      : selectedStyle?.planningBiases.staggeredBalconies !== undefined
        ? { staggeredBalconies: selectedStyle.planningBiases.staggeredBalconies }
        : {}),
    ...(requestedBuildingShape ? { buildingShape: requestedBuildingShape } : {}),
    ...(requestedMassingShape ? { buildingMassingShape: requestedMassingShape } : {}),
    ...(resolvedUnits ? { units: resolvedUnits } : {}),
    siteAmenities,
    stiltAmenities,
    terraceAmenities,
    parkingMode,
  };

  const stackParams = computeBuildingStackParameters(config);

  // 1. Calculate Plinth Envelope
  const permissibleEnvelope: Box2D = apartmentEnvelope(config);

  let envelope: Box2D = permissibleEnvelope;
  const promptIntent = (() => {
    try {
      return interpretArchitecturalIntent({
        flatsPerFloor: config.flatsPerFloor,
        unitTypes: (config.units ?? []).map(u => u.bhkType),
        aiPrompt: config.aiPrompt,
        buildingShape: requestedBuildingShape,
        buildingMassingShape: requestedMassingShape,
      });
    } catch {
      return undefined;
    }
  })();

  const effectiveMassingShape: BuildingMassingShape =
    requestedMassingShape ??
    promptIntent?.preferences.preferredMassingShape ??
    (promptIntent?.mandatory.ventilationStrategy === 'CENTRAL_COURTYARD'
      ? 'U_SHAPE_COURTYARD'
      : undefined) ??
    (promptIntent?.preferences.requestsDifferentShape
      ? BUILDING_MASSING_SHAPES[(config.generationSeed ?? 1) % BUILDING_MASSING_SHAPES.length]!
      : 'COMPACT_DOUBLE_LOADED');

  const explicitInterFlatGaps = /\binter[ -]flat\b[^.\n]*\bgaps?\b/i.test(config.aiPrompt ?? '');
  const requestedCruciform = effectiveMassingShape === 'CRUCIFORM_PLUS'
    || explicitInterFlatGaps;
  const cruciformPlate = requestedCruciform && config.flatsPerFloor === 4 && !recovery?.legacyOnly
    && config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT'
    && (explicitInterFlatGaps || permissibleEnvelope.w <= 36_000)
    && (config.units?.length === 4 && config.units.every(unit => unit.bhkType === '2BHK' || unit.bhkType === '3BHK'))
    && promptIntent?.mandatory.ventilationStrategy !== 'PERIMETER_ONLY'
    && allowsCruciformArms(config.aiPrompt)
    ? sizeCruciformPlate(permissibleEnvelope)
    : undefined;
  const customReraCarpetTarget =
    config.areaMode === 'custom_rera' && config.customAreaConfig?.targetCarpetAreaSqft
      ? config.customAreaConfig.targetCarpetAreaSqft
      : undefined;
  const effectiveTargetSqFt =
    config.areaMode === 'auto_built_up' ? undefined :
    areaBrief?.mode === 'specified_unit_areas' ? areaBrief.units.reduce((sum, unit) => sum + unit.targetCarpetSqFt!, 0) :
    config.targetAreaSqFt ?? customReraCarpetTarget ?? promptIntent?.mandatory.targetAreaSqFt;
  const effectiveAreaScope: AreaTargetScope | undefined =
    areaBrief?.mode === 'specified_unit_areas' ? 'FLOOR_TOTAL_CARPET' :
    config.areaTargetScope ??
    (customReraCarpetTarget !== undefined ? 'PER_APARTMENT_CARPET' : undefined) ??
    promptIntent?.mandatory.areaTargetScope ??
    (effectiveTargetSqFt !== undefined ? 'PER_APARTMENT_CARPET' : undefined);
  const shouldCenterBuilding = Boolean(
    config.centerBuildingInEnvelope ||
    promptIntent?.mandatory.centerBuilding ||
    effectiveTargetSqFt !== undefined,
  );
  const explicitFullPlotRequested =
    /\b(?:utili[sz]e\s+(?:the\s+)?(?:full|entire|maximum)\s+(?:plot|floor|setback|envelope)|full\s+plot\s+(?:within|utili[sz]ation))\b/i.test(
      config.aiPrompt ?? '',
    ) && effectiveMassingShape === 'COMPACT_DOUBLE_LOADED';

  if (config.areaMode === 'auto_built_up' && !effectiveTargetSqFt && config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT') {
    const insetX = Math.round(permissibleEnvelope.w * 0.015);
    const insetY = Math.round(permissibleEnvelope.h * 0.015);
    envelope = {
      x: permissibleEnvelope.x + insetX, y: permissibleEnvelope.y + insetY,
      w: permissibleEnvelope.w - 2 * insetX, h: permissibleEnvelope.h - 2 * insetY,
    };
  } else if (cruciformPlate) {
    envelope = cruciformPlate;
  } else if (effectiveTargetSqFt !== undefined && effectiveTargetSqFt > 0 && effectiveAreaScope) {
    const coreW = 7800;
    const minHabitableW = 20400;
    const minHabitableH = 15200;
    const targetM2 = areaBrief ? effectiveTargetSqFt * MM2_PER_SQ_FT / 1e6 : effectiveTargetSqFt / 10.7639;
    let builtW = permissibleEnvelope.w;
    let builtH = permissibleEnvelope.h;

    if (effectiveAreaScope === 'GROSS_FLOOR_AREA') {
      const targetGrossMm2 = targetM2 * 1e6;
      if (targetGrossMm2 <= minHabitableW * minHabitableH) {
        builtW = Math.min(permissibleEnvelope.w, minHabitableW);
        builtH = Math.min(permissibleEnvelope.h, minHabitableH);
      } else {
        const aspect = permissibleEnvelope.w / Math.max(1, permissibleEnvelope.h);
        builtW = Math.min(permissibleEnvelope.w, Math.max(minHabitableW, snap10(Math.sqrt(targetGrossMm2 * aspect))));
        builtH = Math.min(permissibleEnvelope.h, Math.max(minHabitableH, snap10(targetGrossMm2 / Math.max(1, builtW))));
      }
    } else if (effectiveAreaScope === 'FLOOR_TOTAL_CARPET') {
      const targetCarpetPerFlatM2 = targetM2 / Math.max(1, config.flatsPerFloor);
      const wantsBedBalcs = Boolean(
        promptIntent?.preferences.bedroomBalconies && promptIntent.preferences.bedroomBalconies !== 'NONE_REQUESTED',
      );
      const netToGrossFloorRatio = wantsBedBalcs ? 0.69 : 0.80;
      const targetGrossPerFlatMm2 = (targetCarpetPerFlatM2 / netToGrossFloorRatio) * 1e6;
      const minWingW = wantsBedBalcs ? 7800 : 7200;
      const minFlatH = wantsBedBalcs ? 8550 : 7600;
      // Square two-bedroom bays keep the joined living/dining frontage wide enough.
      const defaultAspect=config.includeStudyRoom!==undefined && config.units?.every(u=>u.bhkType==='2BHK') ? 1 : .91;
      const strategy=config.spaceBlueprint?.wingLayoutStrategy;
      const bayAspect=strategy ? Math.max(.72,Math.min(1.25,strategy.lengthM/strategy.depthM)) : defaultAspect;
      const wingW = Math.max(minWingW, snap10(Math.sqrt(targetGrossPerFlatMm2*bayAspect)));
      const flatH = Math.max(minFlatH, snap10(targetGrossPerFlatMm2 / Math.max(1, wingW)));
      const flatsPerWing = Math.max(1, Math.ceil(config.flatsPerFloor / 2));
      builtW = Math.min(permissibleEnvelope.w, Math.max(minHabitableW, 2 * wingW + coreW));
      builtH = Math.min(permissibleEnvelope.h, Math.max(minHabitableH, flatsPerWing * flatH));
    } else {
      // PER_APARTMENT_CARPET
      const targetCarpetPerFlatM2 = targetM2;
      const netToGrossRatio = targetCarpetPerFlatM2 >= 120 ? 0.78 : 0.73;
      const targetGrossPerFlatMm2 = (targetCarpetPerFlatM2 / netToGrossRatio) * 1e6;
      const wingW = Math.max(7600, snap10(Math.sqrt(targetGrossPerFlatMm2)));
      const flatH = Math.max(6800, snap10(targetGrossPerFlatMm2 / Math.max(1, wingW)));
      const flatsPerWing = Math.max(1, Math.ceil(config.flatsPerFloor / 2));
      builtW = Math.min(permissibleEnvelope.w, Math.max(minHabitableW, 2 * wingW + coreW));
      builtH = Math.min(permissibleEnvelope.h, Math.max(minHabitableH, flatsPerWing * flatH));
    }

    if (shouldCenterBuilding) {
      envelope = {
        x: permissibleEnvelope.x + snap10((permissibleEnvelope.w - builtW) / 2),
        y: permissibleEnvelope.y + snap10((permissibleEnvelope.h - builtH) / 2),
        w: builtW,
        h: builtH,
      };
    } else {
      envelope = { ...permissibleEnvelope, w: builtW, h: builtH };
    }
  } else if (config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' && !explicitFullPlotRequested) {
    const sizingShape: BuildingMassingShape =
      promptIntent?.preferences.requestsDifferentShape && !requestedMassingShape
        ? 'T_SHAPE_WING'
        : effectiveMassingShape;
    envelope = sizeOversizedApartmentEnvelope(permissibleEnvelope, config, sizingShape);
    const coreSide=promptIntent?.mandatory.corePlacement;
    if(coreSide==='EAST' || coreSide==='WEST' || coreSide==='NORTH' || coreSide==='SOUTH') {
      // A side core serves one row of flats. Reserve the whole run needed by
      // that row, even when the compact double-loaded footprint would be shorter.
      const vertical=coreSide==='EAST' || coreSide==='WEST';
      const run=Math.min(vertical?permissibleEnvelope.h:permissibleEnvelope.w,config.flatsPerFloor*8000);
      if(vertical && run>envelope.h) envelope={...envelope,h:run,y:permissibleEnvelope.y+Math.round((permissibleEnvelope.h-run)/2)};
      if(!vertical && run>envelope.w) envelope={...envelope,w:run,x:permissibleEnvelope.x+Math.round((permissibleEnvelope.w-run)/2)};
    }
  }

  if(config.areaMode === 'auto_built_up' &&
    !['triangle_wedge','y_shape_triwing'].includes(requestedBuildingShape??'')){
    envelope=sizeOversizedApartmentEnvelope(envelope,config,effectiveMassingShape);
  }
  // Keep the two single-occupancy wings in the three-bedroom slicer's
  // range. Beyond it the generic fallback spends the excess depth in baths.
  // The paired triangle apartments also need a short side that keeps
  // separate living and dining within the available frontage.
  const mixedRadial = requestedBuildingShape === 'y_shape_triwing' || requestedBuildingShape === 'triangle_wedge';
  const targetDepth = requestedBuildingShape === 'y_shape_triwing' ? 40000 : 39000;
  if (mixedRadial && config.areaMode === 'auto_built_up' &&
      config.flatsPerFloor === 4 && config.units?.filter(u=>u.bhkType==='3BHK').length===2 &&
      config.units.filter(u=>u.bhkType==='2BHK').length===2 && !explicitFullPlotRequested &&
      config.lotAllotmentMode!=='FULL_LOT_100_PERCENT' && !config.includeStudyRoom &&
      config.includeSeparateDining !== false &&
      permissibleEnvelope.w>=46000 && permissibleEnvelope.h>=targetDepth) {
    envelope={x:permissibleEnvelope.x+(permissibleEnvelope.w-46000)/2,
      y:permissibleEnvelope.y+(permissibleEnvelope.h-targetDepth)/2,w:46000,h:targetDepth};
  }
  // A single-loaded stem needs a full stair/lift run plus gallery.
  // Keep explicit area, full-lot, room and no-court requests on their own paths.
  const armBay = 11000, stemRun = 15200, galleryDepth = 1800;
  const armWidth = armBay * 3, tDepth = armBay + galleryDepth + stemRun;
  const singleLoadedStem = requestedBuildingShape === 't_shape' && !recovery?.wingEnvelopeMm &&
    !/dressing|walk[ -]?in|closet/i.test(config.aiPrompt ?? '') &&
    !recovery?.legacyOnly && config.areaMode === 'auto_built_up' && config.flatsPerFloor === 4 &&
    config.units?.map(u => u.bhkType).join(',') === '2BHK,2BHK,3BHK,3BHK' &&
    config.interFlatOtsMode === 'compact_ots' && !config.includeStudyRoom &&
    config.includeSeparateDining !== false && !explicitFullPlotRequested &&
    config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
    config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE' &&
    permissibleEnvelope.w >= armWidth && permissibleEnvelope.h >= tDepth;
  if (singleLoadedStem) {
    envelope = {x:permissibleEnvelope.x + (permissibleEnvelope.w-armWidth)/2,
      y:permissibleEnvelope.y + (permissibleEnvelope.h-tDepth)/2,w:armWidth,h:tDepth};
  }
  if (recovery?.wingEnvelopeMm) {
    const w = Math.min(permissibleEnvelope.w, recovery.wingEnvelopeMm[0]);
    const h = Math.min(permissibleEnvelope.h, recovery.wingEnvelopeMm[1]);
    envelope = { x: permissibleEnvelope.x + snap10((permissibleEnvelope.w - w) / 2),
      y: permissibleEnvelope.y + snap10((permissibleEnvelope.h - h) / 2), w, h };
  }
  const exactTarget = areaBrief?.units[0]?.targetCarpetSqFt;
  let selected: { plate: ExactPlate; sheet: TypicalFloorSheetResult; stilt?: StiltParkingSheetResult } | undefined;
  const carpetOnlyTargets = Boolean(
    areaBrief?.units.length &&
    areaBrief.units.every(u => u.targetBuiltUpSqFt === undefined && u.targetSuperBuiltUpSqFt === undefined),
  );
  const rectangularExactPlate =
    effectiveMassingShape === 'COMPACT_DOUBLE_LOADED' &&
    (!requestedBuildingShape || requestedBuildingShape === 'rectangular') &&
    !exactWingShape(config);
  const curvedExactBalconyAllowed =
    config.balconyGeometry === 'curved_arc' && rectangularExactPlate && carpetOnlyTargets;
  if (areaBrief && exactTarget && !config.staggeredBalconies &&
      !recovery?.legacyOnly && !recovery?.wingEnvelopeMm && !explicitFullPlotRequested &&
      config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
      ((effectiveMassingShape === 'COMPACT_DOUBLE_LOADED' && (!requestedBuildingShape || requestedBuildingShape === 'rectangular')) ||
        exactWingShape(config) || exactFlexibleWingShape(config)) &&
      (!config.balconyGeometry || config.balconyGeometry === 'straight' || curvedExactBalconyAllowed) &&
      (config.areaMode === 'specified_unit_areas' ||
        !/\b(core|stairs?|staircases?|lifts?|elevators?|courtyard|ots|atrium|balconies)\b/i.test(config.aiPrompt ?? ''))) {
    const level = config.verticalStackType === 'G_PLUS_N' ? 0 : 1;
    const twin = stackParams.minStaircases === 2;
    const plates = areaBrief.units.length === 1
      ? singleApartmentOptions(config, permissibleEnvelope, exactTarget, twin)
      : multiApartmentOptions(config, permissibleEnvelope, areaBrief, twin, recovery?.parkingFrontage);
    const trials = plates.slice(0,24).flatMap(plate=>{
      if (config.areaMode !== 'specified_unit_areas' || config.structuralLayoutMode !== 'DEFERRED') return [plate];
      const shorter = compactMeasuredRooms(plate,areaBrief);
      return shorter && !config.rejectedTopologyHashes?.includes(shorter.variant) ? [shorter,plate] : [plate];
    });
    const ductCapacity = (candidate: ExactPlate): number => {
      const { widthMm: sw, depthMm: sd } = { widthMm: 600, depthMm: 900 };
      let cap = 0;
      for (const s of candidate.structure.shafts) {
        if (s.architecturalRole === 'OPEN_TO_SKY_VOID') continue;
        if (!s.tags?.includes('shaft:plumbing') && s.architecturalRole !== 'SERVICE_SHAFT') continue;
        const cw = Math.max(0, s.rect.width - 100);
        const ch = Math.max(0, s.rect.height - 100);
        const upright = Math.floor(cw / sw) * Math.floor(ch / sd);
        const rotated = Math.floor(cw / sd) * Math.floor(ch / sw);
        cap += Math.max(upright, rotated);
      }
      return cap;
    };
    const countBaths = (candidate: ExactPlate): number =>
      candidate.structure.flats.reduce(
        (n, fl) => n + fl.rooms.filter(r => r.type === 'bathroom' || r.type === 'common_toilet').length,
        0,
      );
    const rejectedSet = new Set(config.rejectedTopologyHashes ?? []);
    const hasRejections = rejectedSet.size > 0;
    let firstValidFallback: { plate: ExactPlate; sheet: TypicalFloorSheetResult; stilt?: StiltParkingSheetResult } | undefined;
    const evaluatePlate = (plate: ExactPlate): boolean => {
      if (rejectedSet.has(plate.variant)) return false;
      const sheet = solveTypicalFloorSheet(config, plate.envelope, level, undefined, { exact: plate, permissibleEnvelope });
      const f = sheet.floor;
      if (!sheet.audit.isPlanarConserved || !matchesAllBays(f, areaBrief)) return false;
      if (!hasCompactAccess(plate, f)) return false;
      const trial: Building = {
        id: 'trial', projectId: 'trial', name: 'Apartment trial',
        site: { plotWidth: config.plotWidthMm, plotDepth: config.plotDepthMm } as Site,
        floors: [{ ...f, floorUse: 'RESIDENTIAL' }], metadata: { projectId: 'trial' }, version: 1, createdAt: '', updatedAt: '',
      };
      const closure = validateApartmentClosure(trial);
      if (closure.hardErrors || f.rooms.some(r => r.unitId &&
          [RoomType.Bedroom, RoomType.Living, RoomType.Bathroom, RoomType.Kitchen, RoomType.Study, RoomType.Dining].includes(r.type) &&
          !f.windows.some(w => w.roomId === r.id && !w.fixedOnly))) return false;
      let stilt: StiltParkingSheetResult | undefined;
      if (plate.wing) {
        // A shaft or a gallery is not evidence of outdoor exposure. The
        // living room can use its own balcony. Bedrooms, kitchens and baths
        // in these wings must have an operable window on an exposed wall.
        const external = new Set(f.walls.filter(w => w.roomIds.length === 1).map(w => w.id));
        const outside = new Set(f.windows.filter(w => !w.fixedOnly && external.has(w.wallId)).map(w => w.roomId));
        if (f.rooms.some(r => r.unitId && [RoomType.Bedroom, RoomType.Kitchen, RoomType.Bathroom].includes(r.type)
          && !outside.has(r.id))) return false;
        const service = plate.serviceBoxes ? { ...plate.macro, flatBoxes: plate.serviceBoxes } : plate.macro;
        stilt = solveStiltParkingSheet(config, plate.envelope, service, stackParams, true, f.boundary, plate.wing);
        if (!stilt.audit.isPlanarConserved || !stilt.floor.doors.some(d => d.id === 'door_stilt_wing_entry')) return false;
        if (hasRejections) {
          // On alternative-layout regeneration, require verified stack continuity
          // and zero conflicting SP/WP runs before accepting a candidate.
          if (!firstValidFallback) firstValidFallback = { plate, sheet, stilt };
          const stackTrial: Building = {
            id: 'trial-stack', projectId: 'trial', name: 'Apartment stack trial',
            site: { plotWidth: config.plotWidthMm, plotDepth: config.plotDepthMm } as Site,
            floors: [{ ...stilt.floor, floorUse: 'STILT_PARKING' }, { ...f, floorUse: 'RESIDENTIAL' }],
            metadata: { projectId: 'trial' }, version: 1, createdAt: '', updatedAt: '',
          };
          const trialWithMep = withMepEngineering(withArchitecturalElements(stackTrial));
          const unresStacks = (trialWithMep.mepEngineering?.verticalStacks ?? []).some(s => s.unresolvedShaft);
          const serviceCheck = !unresStacks ? auditBuildingServiceRoutes(trialWithMep) : undefined;
          if (unresStacks || !serviceCheck?.ok) return false;
        }
      }
      selected = { plate, sheet, stilt };
      envelope = plate.envelope;
      return true;
    };

    // Fast lazy path: try each trial's full-duct local/ducted variants first,
    // deferring partial and unducted plates until ALL trials' full-duct options
    // have been evaluated. Keeps initial solves fast and prevents branch regen
    // from prematurely falling back to unducted layouts.
    const deferredPartial: ExactPlate[] = [];
    const deferredOriginal: ExactPlate[] = [];
    for (const original of trials) {
      const needBaths = countBaths(original);
      // A pre-served grouped wing plate (e.g. t_shape/o_shape_donut) already carries
      // `shaft:plumbing` with full capacity and preserves parking + per-home ownership.
      // Evaluate it in-place instead of deferring it behind ungrouped trials.
      const preServedFull =
        original.structure.shafts.some(s => s.tags?.includes('shaft:plumbing')) &&
        ductCapacity(original) >= needBaths;
      if (preServedFull) {
        if (evaluatePlate(original)) break;
        continue;
      }
      const ducted = reserveWingDucts(original, areaBrief, config);
      const local = ducted && reserveWingDucts(original, areaBrief, config, false, true);
      const baseFull = Boolean(
        (local && ductCapacity(local) >= needBaths) ||
        (ducted && ductCapacity(ducted) >= needBaths),
      );
      const serviceDucted = !baseFull
        ? reserveWingDucts(original, areaBrief, config, false, false, true, permissibleEnvelope)
        : undefined;
      const serviceLocal = serviceDucted
        ? reserveWingDucts(original, areaBrief, config, false, true, true, permissibleEnvelope)
        : undefined;
      const serviceGrouped = !baseFull && (!serviceDucted || ductCapacity(serviceDucted) < needBaths)
        ? reserveWingDucts(original, areaBrief, config, true, false, true, permissibleEnvelope)
        : undefined;
      const raw = [
        ...local ? [local] : [],
        ...ducted ? [ducted] : [],
        ...serviceLocal ? [serviceLocal] : [],
        ...serviceDucted ? [serviceDucted] : [],
        ...serviceGrouped ? [serviceGrouped] : [],
      ];
      let matched = false;
      for (const c of raw) {
        if (ductCapacity(c) >= needBaths) {
          if (evaluatePlate(c)) { matched = true; break; }
        } else {
          deferredPartial.push(c);
        }
      }
      if (matched) break;
      deferredOriginal.push(original);
    }
    if (!selected) {
      for (const plate of [...deferredPartial, ...deferredOriginal]) {
        if (evaluatePlate(plate)) break;
      }
    }
    if (!selected && firstValidFallback) {
      selected = firstValidFallback;
      envelope = firstValidFallback.plate.envelope;
    }
  }
  const minSpanReq = (config.flatsPerFloor as number) === 1 ? 7000 : 8500;
  const minRunReq = (config.flatsPerFloor as number) === 1 ? 7000 : 8500;
  if (envelope.w < minSpanReq || envelope.h < minRunReq) throw new Error('The requested setbacks leave too little buildable space for this apartment topology. Increase the plot or reduce the program.');

  onStage?.('UNIT_SPATIAL_SLICING');

  // 2. Select the architectural organization.
  //
  // The generative topology engine interprets the brief, builds every viable
  // organization for this envelope, validates each against mandatory access,
  // facade and ventilation requirements, scores them and returns the ranked
  // distinct concepts. The top-ranked concept drives the whole stack, so the
  // stilt, typical, refuge and terrace sheets all repeat one coherent core.
  //
  // If no organization is feasible, fall back to the historical central-core
  // partition rather than failing a brief the previous engine could build.
  const effectiveAiPrompt = (() => {
    let base = config.aiPrompt ?? '';
    if (effectiveTargetSqFt && !/\b\d+\s*(?:sq\.?\s*ft\.?|sqft)\b/i.test(base)) {
      const scopePhrase =
        effectiveAreaScope === 'GROSS_FLOOR_AREA'
          ? 'gross floor area'
          : effectiveAreaScope === 'FLOOR_TOTAL_CARPET'
            ? 'total carpet area per floor'
            : 'carpet area per apartment';
      base = `${base} ${effectiveTargetSqFt} sq. ft. ${scopePhrase}`.trim();
    }
    return base || undefined;
  })();

  const usesNativeWingSolver =
    requestedBuildingShape === 'triangle_wedge' ||
    (requestedBuildingShape === 'y_shape_triwing' && config.flatsPerFloor >= 2);
  let topologyEvidence: GenerateConceptsResult | undefined;
  const solverStartTimeMs = Date.now();
  const topology = (selected || recovery?.legacyOnly || usesNativeWingSolver) ? undefined : selectProductionTopology({
    singleLoadedStem,
    fillSetbackEnvelope: config.areaMode === 'auto_built_up',
    targetWeights: areaBrief && areaBrief.mode !== 'auto_built_up'
      ? areaBrief.units.map(u => u.targetBuiltUpSqFt ?? u.targetCarpetSqFt!) : undefined,
    allowBestEffort: !recovery?.legacyOnly,
    onEvaluated: result => { topologyEvidence = result; },
    envelope,
    flatsPerFloor: config.flatsPerFloor,
    unitTypes: (config.units ?? []).map(unit => unit.bhkType),
    aiPrompt: effectiveAiPrompt,
    seed: recovery?.topologyTrial ?? config.generationSeed,
    includeStudyRoom: config.includeStudyRoom ?? (config.areaMode ? false : undefined),
    flatOrientationMode: config.flatOrientationMode, interFlatOtsMode: config.interFlatOtsMode,
    preferredArchetype: config.preferredArchetype as RoomSlicingArchetypeId | undefined,
    buildingShape: requestedBuildingShape,
    preferredMassingShape: cruciformPlate
      ? 'CRUCIFORM_PLUS'
      : (requestedMassingShape ?? promptIntent?.preferences.preferredMassingShape ?? (promptIntent?.preferences.requestsDifferentShape ? effectiveMassingShape : undefined)),
    rejectedTopologyHashes: cruciformPlate ? [] : config.rejectedTopologyHashes,
  });

  const safePlacement = (() => {
    try {
      return interpretArchitecturalPlacement(config.aiPrompt);
    } catch {
      return interpretArchitecturalPlacement('');
    }
  })();

  const corePlacement = promptIntent?.preferences.corePreference;
  const macro = selected?.plate.macro ?? topology?.macro ??
    partitionMacroFootprint(envelope, config.flatsPerFloor, safePlacement,
        corePlacement === 'EAST' || corePlacement === 'WEST' ? corePlacement : undefined,
        requestedBuildingShape === 'o_shape_donut' ? 1350 : 0);

  let wingOutline: Polygon | undefined = requestedBuildingShape === 'butterfly_pinwheel' && topology?.result.program.steppedButterflyWings && config.flatsPerFloor === 4
    ? butterflyWingPlate(envelope,macro.coreBox,config.flatOrientationMode === 'anticlockwise_rotation').outline
    : undefined;
  onStage?.('WALL_AND_OPENING_TOPOLOGY');
  // 3. Solve Sheet 1: SITE_PLAN
  const arrivalLanding=macro.corridorBoxes?.[0];
  const entranceAxis=selected && config.flatsPerFloor>1 && arrivalLanding &&
    config.structuralLayoutMode==='PROVISIONAL_EXISTING_PROFILE' && perimeterParking(config,envelope)
    ? config.flatsPerFloor>2 ? macro.coreBox.x+900 : arrivalLanding.x+arrivalLanding.w/2 : undefined;
  const siteSheet = solveSitePlanSheet(config, envelope,
    selected && config.flatsPerFloor > 1 ? selected.sheet.floor.boundary : undefined,entranceAxis);

  // 5. Solve Residential Floor Sheets (1st Floor to Nth Floor)
  const numFloors = Math.max(1, config.numTypicalFloors ?? 4);
  const residentialSheets: TypicalFloorSheetResult[] = [];
  const typicalByVariant = new Map<string, TypicalFloorSheetResult>();
  for (let fl = 1; fl <= numFloors; fl++) {
    const level = config.verticalStackType === 'G_PLUS_N' ? fl - 1 : fl;
    const variant = config.staggeredBalconies && fl % 2 === 0 ? 'EVEN' : 'ODD';
    const cached = typicalByVariant.get(variant);
    if (!cached) {
      const sheet = selected?.sheet ?? solveTypicalFloorSheet(config,envelope,level,topology,
        {floorVariant:variant,permissibleEnvelope,macro});
      typicalByVariant.set(variant,sheet);
      residentialSheets.push(sheet);
      continue;
    }
    const floorId = level===1 ? 'floor_typical_01' : 'floor_level_'+String(level).padStart(2,'0');
    // Clone before namespacing. Every embedded floor reference and entity ID
    // moves with the plate, while local apartment IDs keep their stable identity.
    const copy = JSON.parse(JSON.stringify(cached).split(cached.floor.id).join(floorId)) as TypicalFloorSheetResult;
    const ordinal = level===1 ? '1ST' : level===2 ? '2ND' : level===3 ? '3RD' : level+'TH';
    residentialSheets.push({...copy, floor:{...copy.floor,id:floorId,level,
      name:level===0?'GROUND_FLOOR_PLAN':ordinal+'_FLOOR_PLAN',
      rooms:copy.floor.rooms.map(room=>({...room,name:room.name.replace(/Flat\s+(\d+)/gi,(_match,n)=>'Flat '+(level*100+Number(n)%100))}))},
      audit:{...copy.audit,sheetId:level===1?'sheet_03_typical_plan':'sheet_03_level_'+level+'_plan',sheetName:'Sheet 03: '+ordinal+' Residential Floor Plan'}});
  }
  const typicalSheet = residentialSheets[0]!;
  if(requestedBuildingShape === 'y_shape_triwing') wingOutline = typicalSheet.floor.boundary;

  const syncServiceLevelShafts = (serviceFloor: Floor, typFloor: Floor): Floor => {
    const isStiltLevel = serviceFloor.floorUse === 'STILT_PARKING' || serviceFloor.id.includes('stilt');
    const typVoidRooms = typFloor.rooms.filter(
      (r) =>
        (r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
          r.type === RoomType.OTS ||
          (r.openToSky && !r.tags?.includes('recess:perimeter'))) &&
        !r.tags?.includes('recess:perimeter') &&
        r.boundary?.points?.length >= 3,
    );
    const typShaftRooms = typFloor.rooms.filter(
      (r) =>
        (r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT') &&
        r.boundary?.points?.length >= 3,
    );
    const keepVoid = new Set(typVoidRooms.map((r) => `${Math.round(r.x)}:${Math.round(r.y)}:${Math.round(r.width)}:${Math.round(r.height)}`));
    const reclaimedRooms = serviceFloor.rooms.map((r) => {
      if (
        (r.id.startsWith('stilt__shaft_') || r.id.startsWith('terrace__shaft_head_')) &&
        r.architecturalRole === 'OPEN_TO_SKY_VOID'
      ) {
        const key = `${Math.round(r.x)}:${Math.round(r.y)}:${Math.round(r.width)}:${Math.round(r.height)}`;
        if (!keepVoid.has(key)) {
          return {
            ...r,
            name: isStiltLevel ? 'Stilt Circulation' : 'Open Terrace',
            type: isStiltLevel ? RoomType.Corridor : RoomType.Terrace,
            architecturalRole: undefined,
            openToSky: false,
            tags: ['reclaimed_unused_shaft'],
          };
        }
      }
      return r;
    });
    const serviceExistingShaftsAndVoids = reclaimedRooms.filter(
      (r) =>
        r.boundary?.points?.length >= 3 &&
        (r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
          r.architecturalRole === 'SERVICE_SHAFT' ||
          r.type === RoomType.OTS ||
          r.type === RoomType.ServiceShaft ||
          (r.openToSky && !r.tags?.includes('recess:perimeter'))),
    );
    const extraCutouts: Polygon[] = [
      ...typShaftRooms.map((r) => r.boundary),
      ...typVoidRooms.map((r) => r.boundary),
    ].filter((poly) => {
      const area = polygonArea(poly);
      if (area < 10_000) return false;
      const covered = serviceExistingShaftsAndVoids.reduce(
        (sum, sr) => sum + polygonIntersectionArea(sr.boundary, poly),
        0,
      );
      return covered < area * 0.9;
    });
    const existingVoids = [...(serviceFloor.voidBoundaries ?? [])];
    const seenKeys = new Set(
      existingVoids.map((p) => p.points.map((pt) => `${Math.round(pt.x)},${Math.round(pt.y)}`).join(';')),
    );
    for (const poly of extraCutouts) {
      const k = poly.points.map((pt) => `${Math.round(pt.x)},${Math.round(pt.y)}`).join(';');
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        existingVoids.push(poly);
      }
    }
    const toCleanRing = (poly: Polygon): [number, number][] => {
      const pts: [number, number][] = [];
      for (const p of poly.points) {
        const x = p.x;
        const y = p.y;
        const prev = pts[pts.length - 1];
        if (!prev || Math.abs(prev[0] - x) > 1e-6 || Math.abs(prev[1] - y) > 1e-6) {
          pts.push([x, y]);
        }
      }
      while (pts.length >= 2 && Math.abs(pts[0]![0] - pts[pts.length - 1]![0]) <= 1e-6 && Math.abs(pts[0]![1] - pts[pts.length - 1]![1]) <= 1e-6) {
        pts.pop();
      }
      if (pts.length >= 3) {
        pts.push([pts[0]![0], pts[0]![1]]);
      }
      return pts;
    };
    const bboxOfRing = (ring: [number, number][]) => {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      return { minX, minY, maxX, maxY };
    };
    const cutEntries = existingVoids
      .filter((p) => p.points?.length >= 3 && polygonArea(p) >= 10_000)
      .map((p) => {
        const ring = toCleanRing(p);
        return { ring, box: bboxOfRing(ring) };
      })
      .filter((c) => c.ring.length >= 4);
    const carvedRooms: Room[] = [];
    for (const r of reclaimedRooms) {
      const isProtectedCoreOrVoid =
        r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
        r.architecturalRole === 'SERVICE_SHAFT' ||
        r.type === RoomType.OTS ||
        r.type === RoomType.ServiceShaft ||
        r.type === RoomType.Staircase ||
        r.type === RoomType.Lift ||
        (r.openToSky && !r.tags?.includes('recess:perimeter'));
      if (isProtectedCoreOrVoid || cutEntries.length === 0 || !r.boundary?.points?.length) {
        carvedRooms.push(r);
        continue;
      }
      const baseRing = toCleanRing(r.boundary);
      if (baseRing.length < 4) {
        carvedRooms.push(r);
        continue;
      }
      const rBox = bboxOfRing(baseRing);
      let currentMulti: [number, number][][][] = [[baseRing]];
      for (const cut of cutEntries) {
        if (cut.box.maxX <= rBox.minX + 1 || cut.box.minX >= rBox.maxX - 1 || cut.box.maxY <= rBox.minY + 1 || cut.box.minY >= rBox.maxY - 1) {
          continue;
        }
        try {
          currentMulti = polygonClipping.difference(currentMulti, [cut.ring]);
          if (currentMulti.length === 0) break;
        } catch {
          // retry per single polygon if a piece is degenerate
          const nextMulti: [number, number][][][] = [];
          for (const poly of currentMulti) {
            try {
              nextMulti.push(...polygonClipping.difference([poly], [cut.ring]));
            } catch {
              nextMulti.push(poly);
            }
          }
          currentMulti = nextMulti;
        }
      }
      // Convert any polygon-with-holes (polyCoords.length > 1) into hole-free simple
      // Polygons by slicing across the interior hole's midpoint so Polygon[] covers
      // 100% of solid area and 0% of interior shaft cutouts.
      const holeFreeQueue: Array<[number, number][][][]> = currentMulti.length > 0 ? [currentMulti] : [];
      const simpleOuters: [number, number][][] = [];
      let safety = 0;
      while (holeFreeQueue.length > 0 && safety++ < 64) {
        const nextMulti = holeFreeQueue.shift()!;
        for (const polyCoords of nextMulti) {
          if (polyCoords.length <= 1) {
            if (polyCoords[0] && polyCoords[0].length >= 4) {
              simpleOuters.push(polyCoords[0]);
            }
            continue;
          }
          const hole = polyCoords[1]!;
          const hBox = bboxOfRing(hole);
          const oBox = bboxOfRing(polyCoords[0]!);
          const spanX = hBox.maxX - hBox.minX;
          const spanY = hBox.maxY - hBox.minY;
          const pad = 100;
          const cutVertical = spanX >= 2 || spanX >= spanY;
          let halfA: [number, number][];
          let halfB: [number, number][];
          if (cutVertical) {
            const splitX = Math.round((hBox.minX + hBox.maxX) / 2);
            halfA = [
              [oBox.minX - pad, oBox.minY - pad],
              [splitX, oBox.minY - pad],
              [splitX, oBox.maxY + pad],
              [oBox.minX - pad, oBox.maxY + pad],
              [oBox.minX - pad, oBox.minY - pad],
            ];
            halfB = [
              [splitX, oBox.minY - pad],
              [oBox.maxX + pad, oBox.minY - pad],
              [oBox.maxX + pad, oBox.maxY + pad],
              [splitX, oBox.maxY + pad],
              [splitX, oBox.minY - pad],
            ];
          } else {
            const splitY = Math.round((hBox.minY + hBox.maxY) / 2);
            halfA = [
              [oBox.minX - pad, oBox.minY - pad],
              [oBox.maxX + pad, oBox.minY - pad],
              [oBox.maxX + pad, splitY],
              [oBox.minX - pad, splitY],
              [oBox.minX - pad, oBox.minY - pad],
            ];
            halfB = [
              [oBox.minX - pad, splitY],
              [oBox.maxX + pad, splitY],
              [oBox.maxX + pad, oBox.maxY + pad],
              [oBox.minX - pad, oBox.maxY + pad],
              [oBox.minX - pad, splitY],
            ];
          }
          try {
            const a = polygonClipping.intersection([polyCoords], [halfA]);
            const b = polygonClipping.intersection([polyCoords], [halfB]);
            if (a.length > 0) holeFreeQueue.push(a);
            if (b.length > 0) holeFreeQueue.push(b);
          } catch {
            if (polyCoords[0] && polyCoords[0].length >= 4) {
              simpleOuters.push(polyCoords[0]);
            }
          }
        }
      }
      const cleanSimplePts = (raw: [number, number][]): Point[] => {
        const dedup: Point[] = [];
        for (const [x, y] of raw) {
          const prev = dedup[dedup.length - 1];
          if (!prev || Math.hypot(x - prev.x, y - prev.y) > 0.05) dedup.push({ x, y });
        }
        if (dedup.length >= 2 && Math.hypot(dedup[0]!.x - dedup[dedup.length - 1]!.x, dedup[0]!.y - dedup[dedup.length - 1]!.y) <= 0.05) {
          dedup.pop();
        }
        const out: Point[] = [];
        for (let i = 0; i < dedup.length; i++) {
          const a = dedup[(i + dedup.length - 1) % dedup.length]!;
          const b = dedup[i]!;
          const c = dedup[(i + 1) % dedup.length]!;
          const ac = Math.hypot(c.x - a.x, c.y - a.y);
          const cross = Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x));
          if (ac > 0.05 && cross / ac > 0.01) out.push(b);
        }
        return out.length >= 3 ? out : dedup;
      };
      const bisectInvalidOuter = (outer: [number, number][], depth = 0): Polygon[] => {
        const pts = cleanSimplePts(outer.slice(0, -1));
        if (pts.length < 3) return [];
        const poly: Polygon = { points: pts };
        const area = polygonArea(poly);
        if (area < 1) return [];
        if (isValidPolygon(poly)) return [poly];
        if (depth >= 4) return [];
        const box = bboxOfRing(outer);
        const pad = 10;
        const cutVertical = box.maxX - box.minX >= box.maxY - box.minY;
        const mid = cutVertical ? (box.minX + box.maxX) / 2 : (box.minY + box.maxY) / 2;
        const halfA: [number, number][] = cutVertical
          ? [[box.minX - pad, box.minY - pad], [mid, box.minY - pad], [mid, box.maxY + pad], [box.minX - pad, box.maxY + pad], [box.minX - pad, box.minY - pad]]
          : [[box.minX - pad, box.minY - pad], [box.maxX + pad, box.minY - pad], [box.maxX + pad, mid], [box.minX - pad, mid], [box.minX - pad, box.minY - pad]];
        const halfB: [number, number][] = cutVertical
          ? [[mid, box.minY - pad], [box.maxX + pad, box.minY - pad], [box.maxX + pad, box.maxY + pad], [mid, box.maxY + pad], [mid, box.minY - pad]]
          : [[box.minX - pad, mid], [box.maxX + pad, mid], [box.maxX + pad, box.maxY + pad], [box.minX - pad, box.maxY + pad], [box.minX - pad, mid]];
        const out: Polygon[] = [];
        for (const half of [halfA, halfB]) {
          try {
            const parts = polygonClipping.intersection([[outer]], [[half]]);
            for (const p of parts) {
              if (p[0] && p[0].length >= 4) out.push(...bisectInvalidOuter(p[0], depth + 1));
            }
          } catch {
            // ignore degenerate sub-split
          }
        }
        return out;
      };
      const validPieces = simpleOuters.flatMap((outer) => (outer && outer.length >= 4 ? bisectInvalidOuter(outer) : []));
      if (validPieces.length === 0) {
        continue;
      }
      validPieces.forEach((piecePoly, idx) => {
        const xs = piecePoly.points.map((p) => p.x);
        const ys = piecePoly.points.map((p) => p.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);
        const pieceW = Math.max(1, maxX - minX);
        const pieceH = Math.max(1, maxY - minY);
        const pieceArea = polygonArea(piecePoly);
        const isCar = /^C[- ]?\d+/i.test(r.name);
        const isBike = /^B[- ]?\d+/i.test(r.name);
        const clippedParking =
          r.type === RoomType.Parking &&
          !r.tags?.includes('STILT_CIRCULATION') &&
          (Math.abs(pieceArea - pieceW * pieceH) >= 1 ||
            (isCar && (Math.min(pieceW, pieceH) < 2500 || Math.max(pieceW, pieceH) < 5000)) ||
            (isBike && (Math.min(pieceW, pieceH) < 1000 || Math.max(pieceW, pieceH) < 2000)));
        const clippedDriveway =
          isStiltLevel &&
          r.type === RoomType.Corridor &&
          r.architecturalRole === 'VEHICLE_AISLE' &&
          Math.min(pieceW, pieceH) < 900;
        const clippedRemainder =
          isStiltLevel &&
          (r.id.startsWith('stilt__open_remainder_') || r.id.startsWith('stilt__shaft_') || r.id.startsWith('stilt__clear_')) &&
          Math.min(pieceW, pieceH) < 900;
        const clippedAmenity =
          isStiltLevel &&
          !r.tags?.includes('STILT_CIRCULATION') &&
          ((r.type === RoomType.Foyer && (Math.min(pieceW, pieceH) < 1500 || pieceArea < 3_500_000)) ||
            (r.type === RoomType.Bathroom && (Math.min(pieceW, pieceH) < 1200 || pieceArea < 2_500_000)));
        carvedRooms.push({
          ...r,
          ...(clippedParking
            ? {
                name: 'Open parking remainder (shaft-clipped, not a vehicle bay)',
                type: RoomType.Corridor,
                architecturalRole: 'OPEN_CIRCULATION' as const,
                tags: [...new Set([...(r.tags ?? []).filter(t => !t.startsWith('parking:')), 'STILT_CIRCULATION'])],
              }
            : clippedDriveway || clippedRemainder || clippedAmenity
              ? {
                  name: 'Stilt shaft clearance strip',
                  type: RoomType.Corridor,
                  architecturalRole: 'OPEN_CIRCULATION' as const,
                  tags: [...new Set([...(r.tags ?? []).filter(t => !t.startsWith('driveway:')), 'STILT_CIRCULATION'])],
                }
              : {}),
          id: idx === 0 ? r.id : `${r.id}__part_${idx}`,
          x: minX,
          y: minY,
          width: pieceW,
          height: pieceH,
          area: pieceArea,
          boundary: piecePoly,
        });
      });
    }
    // Plumbing cutouts already subtracted above must retain their service
    // identity down to the collector. Never promote an OTS or a bare hole,
    // or cover a solid room when clipping failed. Keep a single authority
    // for each opening (room OR explicit void) for the area ledger.
    const reserved = new Set<Polygon>();
    for (const shaft of typShaftRooms) {
      if (shaft.unitId || shaft.architecturalRole !== 'SERVICE_SHAFT' ||
          !extraCutouts.includes(shaft.boundary) || !existingVoids.includes(shaft.boundary)) continue;
      const poly = shaft.boundary;
      if (polygonArea(poly) - hardeningOverlapArea(serviceFloor.boundary,poly) >= 0.001 ||
          carvedRooms.some(r => hardeningOverlapArea(r.boundary,poly) >= 0.001)) continue;
      carvedRooms.push({ ...shaft, floorId: serviceFloor.id, id: 'service__' + shaft.id,
        name: isStiltLevel ? 'Plumbing duct collector' : 'Plumbing duct vent head' });
      reserved.add(poly);
    }
    const { walls: syncedWalls, doors: syncedDoors } = rebuildServiceFloorWallsAndDoors(
      serviceFloor,
      carvedRooms,
      config.architectureOptions?.guardHeightMm,
    );
    return {
      ...serviceFloor,
      rooms: carvedRooms,
      walls: syncedWalls,
      doors: syncedDoors,
      voidBoundaries: existingVoids.filter(poly => !reserved.has(poly)),
    };
  };

  const mapServiceLevel=(level:Floor)=>{
    // The exact plate was assembled in final coordinates on every level.
    if (selected?.plate.wing) return level;
    if (requestedBuildingShape==='curved_arc' && config.crescentVersion===1) return alignWingServiceLevel(level,typicalSheet.floor);
    if (requestedBuildingShape==='s_shape_serpentine' && typicalSheet.alignedCoreCenter)
      return alignWingServiceLevel(level,typicalSheet.floor);
    const mapped=mapWingFloor(level,requestedBuildingShape??'rectangular',envelope,macro.coreBox,wingOutline,typicalSheet.alignedCoreCenter);
    if (requestedBuildingShape==='triangle_wedge' || requestedBuildingShape==='y_shape_triwing' && config.flatsPerFloor>=3) {
      return alignWingServiceLevel(mapped,typicalSheet.floor);
    }
    return syncServiceLevelShafts(mapped, typicalSheet.floor);
  };
  // 4. Solve Sheet 2: STILT_PARKING_PLAN (+ optional Underground Basement B1/B2 Sheets)
  const measuredOutline = selected && config.flatsPerFloor > 1
    ? (config.balconyGeometry === 'curved_arc' && typicalSheet.floor.envelopeBoundary
        ? typicalSheet.floor.envelopeBoundary
        : typicalSheet.floor.boundary)
    : undefined;
  const serviceMacro = selected?.plate.serviceBoxes ? { ...macro, flatBoxes: selected.plate.serviceBoxes } : macro;
  const stilt = selected?.stilt ?? solveStiltParkingSheet(config, envelope, serviceMacro, stackParams, !!selected, measuredOutline);
  const mappedStiltFloor = mapServiceLevel(stilt.floor);
  const sanitizedStiltFloor = selected ? mappedStiltFloor : sanitizeParkingBaysForPhysicalClearance(mappedStiltFloor);
  const finalStiltFloor =
    !selected &&
    (requestedBuildingShape === 'triangle_wedge' || requestedBuildingShape === 'y_shape_triwing' ||
      (requestedBuildingShape === 'curved_arc' && config.crescentVersion === 1)) &&
    !sanitizedStiltFloor.rooms.some((r) => r.type === RoomType.Parking && !r.tags?.includes('STILT_CIRCULATION'))
      ? sanitizeParkingBaysForPhysicalClearance(repackOrthogonalStiltBays(sanitizedStiltFloor,config.crescentVersion===1?8:24,config.crescentVersion===1?8:40,siteSheet.siteZones.filter(z=>z.regulatoryUse==='DRIVEWAY').map(z=>z.boundary)))
      : sanitizedStiltFloor;
  const stiltSheet = {
    ...stilt,
    floor: finalStiltFloor,
    ...(!selected
      ? {
          carBaysCount: finalStiltFloor.rooms.filter(r => r.type === RoomType.Parking && !r.tags.includes('STILT_CIRCULATION') && (r.tags.includes('parking:kind:CAR_STALL') || /^C[- ]?\d+/i.test(r.name))).length,
          bikeBaysCount: finalStiltFloor.rooms.filter(r => r.type === RoomType.Parking && !r.tags.includes('STILT_CIRCULATION') && (r.tags.includes('parking:kind:BIKE_STALL') || /^B[- ]?\d+/i.test(r.name))).length,
        }
      : {}),
  };
  const basementCount = stackParams.hasBasement
    ? Math.max(1, Math.min(2, config.parkingConfig?.basementLevels ?? (config.verticalStackType === 'BASEMENT_STILT_PLUS_N' ? 1 : 0)))
    : 0;
  const basementSheets: BasementParkingSheetResult[] = [];
  for (let b = 1; b <= basementCount; b++) {
    const basement = solveBasementParkingSheet(config, envelope, macro, stackParams, b as 1 | 2);
    basementSheets.push({ ...basement, floor: mapServiceLevel(basement.floor) });
  }

  onStage?.('COLUMN_AND_BEAM_GRID');
  // 6. Solve Sheet 4: COLUMN_SCHEDULE_PLAN
  const columnScheduleSheet = solveStructuralColumnScheduleSheet(typicalSheet, envelope);

  // 7. Solve Sheet 5: REFUGE_FLOOR_PLAN (mandatory when height > 24m)
  const refugeSheets = stackParams.requiresRefugeFloor
    ? stackParams.refugeFloorLevels.map(level => solveRefugeFloorSheet(typicalSheet, level, Boolean(selected), permissibleEnvelope)) : [];
  const refugeSheet = refugeSheets[0];
  const refugeByLevel = new Map(refugeSheets.map(sheet => [sheet.floor.level, sheet]));

  // 8. Solve Sheet 6: TERRACE_PLAN
  const terraceLevel = config.numTypicalFloors + (config.verticalStackType === 'G_PLUS_N' ? 0 : 1);
  const terrace = solveTerraceSheet(config, envelope, serviceMacro, terraceLevel, measuredOutline);
  const terraceSheet = { ...terrace, floor: mapServiceLevel(terrace.floor) };

  // 9. Solve Sheet 7: AREA_SCHEDULE_SHEET
  const schedule = generateApartmentProjectSchedule({
    config,
    siteSheet,
    stiltSheet,
    typicalSheet,
    refugeSheet,
    terraceSheet,
    stackParams,
  });

  // 10. Assemble Coordinated Sheets Package
  const profile = steppedProfile(selected?.plate.wing);
  const sheetOffset = 103;
  const resSheetItems: CoordinatedApartmentSheet[] = residentialSheets.map((rs, idx) => {
    const fl = idx + 1;
    const flOrdinal = fl === 1 ? '1st' : fl === 2 ? '2nd' : fl === 3 ? '3rd' : `${fl}th`;
    const startFlat = fl * 100 + 1;
    const endFlat = fl * 100 + config.flatsPerFloor;
    return {
      sheetType: 'TYPICAL_FLOOR_PLAN' as const,
      sheetNumber: `A-${sheetOffset + idx}`,
      title: `Drawing 0${fl} — ${flOrdinal} Floor Plan (Flats ${startFlat} to ${endFlat})` + (profile ? ' — '+profile : ''),
      floor: rs.floor,
      audit: rs.audit,
    };
  });

  const nextSheetNum = sheetOffset + residentialSheets.length;

  const sheets: CoordinatedApartmentSheet[] = [
    {
      sheetType: 'SITE_PLAN',
      sheetNumber: 'A-101',
      title: 'Overall Site Layout & Landscape Master Plan',
      site: siteSheet.site,
      audit: siteSheet.audit,
    },
    ...basementSheets.map((bs, idx) => ({
      sheetType: 'STILT_PARKING_PLAN' as const,
      sheetNumber: `A-102B${idx + 1}`,
      title: `Basement B${idx + 1} Underground Parking & Ramp Plan`,
      floor: bs.floor,
      audit: bs.audit,
    })),
    {
      sheetType: 'STILT_PARKING_PLAN',
      sheetNumber: 'A-102',
      title: 'Stilt Floor Parking & Indoor Amenities Plan',
      floor: stiltSheet.floor,
      audit: stiltSheet.audit,
    },
    ...resSheetItems,
    {
      sheetType: 'COLUMN_SCHEDULE_PLAN',
      sheetNumber: `A-${nextSheetNum}`,
      title: 'Structural Column Grid Layout & Schedule Sheet',
      floor: columnScheduleSheet.floor,
      audit: columnScheduleSheet.audit,
    },
    ...refugeSheets.map((sheet, index) => ({
      sheetType: 'REFUGE_FLOOR_PLAN' as const,
      sheetNumber: `A-${nextSheetNum + index + 1}`,
      title: `Fire Refuge Floor Plan (Level ${sheet.floor.level})`,
      floor: sheet.floor,
      audit: sheet.audit,
    })),
    {
      sheetType: 'TERRACE_PLAN',
      sheetNumber: `A-${nextSheetNum + refugeSheets.length + 1}`,
      title: 'Rooftop Services, Solar PV & Terrace Plan',
      floor: terraceSheet.floor,
      audit: terraceSheet.audit,
    },
    {
      sheetType: 'AREA_SCHEDULE_SHEET',
      sheetNumber: `A-${nextSheetNum + refugeSheets.length + 2}`,
      title: 'UDCPR / NBC FSI, RERA Carpet & Parking Statement',
      schedule,
      audit: {
        sheetId: 'sheet_06_schedule',
        sheetName: 'Sheet 06: Statutory Area Schedule',
        grossAreaMm2: schedule.sheetAudits.reduce((sum, a) => sum + a.grossAreaMm2, 0),
        accountedAreaMm2: schedule.sheetAudits.reduce((sum, a) => sum + a.accountedAreaMm2, 0),
        deltaMm2: schedule.overallDeltaMm2,
        unassignedMm2: 0,
        isPlanarConserved: schedule.overallDeltaMm2 < 0.001,
      },
    },
  ];

  // 11. Assemble Complete Multi-Floor Canonical Building
  const orderedBasements = [...basementSheets]
    .map(b => b.floor)
    .sort((a, b) => a.level - b.level);
  const buildingFloors: Floor[] = [
    ...orderedBasements,
    ...(config.verticalStackType === 'G_PLUS_N' ? [] : [stiltSheet.floor]),
    ...residentialSheets.map(s => refugeByLevel.get(s.floor.level)?.floor ?? s.floor),
    terraceSheet.floor,
  ];

  const resolvedFinalMassing: BuildingMassingShape =
    topology?.chosen.partition.massingShape ??
    topology?.result.massingShape ??
    config.buildingMassingShape ??
    effectiveMassingShape;
  const resolvedFinalBuildingShape: BuildingShape =
    config.buildingShape ?? mapMassingShapeToBuildingShape(resolvedFinalMassing);

  const notices = [...(promptIntent?.advisoryNotices ?? [])];
  if (recovery?.parkingFrontage) notices.push(
    'Continuous living balconies cover the parking frontage. Outdoor slab, built-up and super built-up areas are remeasured. Review the provisional frame and parking before use.');
  if (profile) notices.push(profile + ' uses right-angled setbacks for exact carpet areas. The outline has no curved or diagonal edges.');
  const rawBuilding: Building = {
    regulatoryContext: config.regulatoryContext,
    id: config.projectId ? `building:${config.projectId}` : 'multi_sheet_apartment_building',
    projectId: config.projectId ?? 'apartment_project',
    name: config.projectName ?? 'Coordinated Multi-Sheet Indian Residential Apartment',
    site: { ...siteSheet.site, roadFacing: config.roadAccessSides[0] ?? Direction.North, roadWidth: config.roadWidthMm },
    floors: buildingFloors.map(floor => ({
      ...floor,
      buildingShape: floor.buildingShape ?? resolvedFinalBuildingShape,
      floorUse:
        floor.floorUse === 'BASEMENT' || floor.level < 0
          ? ('BASEMENT' as const)
          : floor.id === terraceSheet.floor.id
            ? ('ROOF' as const)
            : floor.id === stiltSheet.floor.id
              ? ('STILT_PARKING' as const)
              : ('RESIDENTIAL' as const),
      elevationMm:
        floor.level < 0
          ? (floor.elevationMm ?? floor.level * floor.floorHeight)
          : floor.id === stiltSheet.floor.id
            ? 0
            : buildingFloors
                .filter(other => other.level >= 0 && other.level < floor.level && other.id !== terraceSheet.floor.id)
                .reduce((sum, other) => sum + other.floorHeight, 0),
      buildingId: config.projectId ? `building:${config.projectId}` : 'multi_sheet_apartment_building',
    })),
    metadata: {
      projectId: config.projectId ?? 'apartment_project',
      ...(config.finishedGroundElevationMm !== undefined || config.plinthFloorLevel !== undefined
        ? { siteLevels: { finishedGroundElevationMm: config.finishedGroundElevationMm, plinthFloorLevel: config.plinthFloorLevel } }
        : {}),
      ...(selectedStyle ? { buildingStyleId: selectedStyle.id } : {}),
      ...(resolvedSiteConfig ? { siteConfig: resolvedSiteConfig } : {}),
      ...(selectedStyle || rawConfig.exteriorFacadeConfig
        ? {
            exteriorFacadeConfig: {
              ...(selectedStyle ? indianStyleToFacadeConfig(selectedStyle) : {}),
              ...(rawConfig.exteriorFacadeConfig ?? {}),
            } as Building['metadata']['exteriorFacadeConfig'],
          }
        : {}),
      ...(rawConfig.interiorTheme ?? selectedStyle?.interiorThemeDefault
        ? { interiorTheme: rawConfig.interiorTheme ?? selectedStyle?.interiorThemeDefault }
        : {}),
      generationBrief: {
        source: config.aiTelemetryOverride?.geminiInvoked ? 'HYBRID' : 'DETERMINISTIC',
        aiPrompt: config.aiPrompt,
        referenceImage: config.referenceImage ? { name: config.referenceImage.name, mimeType: config.referenceImage.mimeType } : undefined,
        units: config.units ?? [],
        ...(areaBrief ? { areaRequirements: areaBrief } : {}),
        includeWindowChajjas: config.includeWindowChajjas ?? true,
        staggeredBalconies: config.staggeredBalconies ?? false,
        ...(config.interiorAccess ? {interiorAccess:config.interiorAccess}:{}),
        ...(config.generationSeed !== undefined ? { generationSeed: config.generationSeed } : {}),
        ...(selected ? { topologyHash: selected.plate.variant } :
          topology?.chosen.fingerprint.digests.canonical ? { topologyHash: topology.chosen.fingerprint.digests.canonical } : {}),
        ...(topology?.result.archetype
          ? { archetype: topology.result.archetype }
          : config.preferredArchetype
            ? { archetype: config.preferredArchetype }
            : {}),
        buildingShape: resolvedFinalBuildingShape,
        requestedBuildingShape: config.buildingShape ?? resolvedFinalBuildingShape,
        effectiveBuildingShape: resolvedFinalBuildingShape,
        buildingMassingShape: resolvedFinalMassing,
        ...(notices.length ? { advisoryNotices: notices } : {}),
        ...(config.aiProposal ? { aiProposal: config.aiProposal } : {}),
        aiTelemetry: config.aiTelemetryOverride ?? {
          geminiInvoked: false,
          provider: 'deterministic-rule-engine',
          referenceImageUsedForGeometry: false,
        },
      },
      description: `Coordinated 6-Sheet Apartment Project (${config.flatsPerFloor} Flats/Floor, ${config.numTypicalFloors} Floors)`,
      tags: ['apartment', 'multi_sheet', 'udcpr', 'rera', 'canonical_model'],
      ...(config.customAreaConfig ? { customAreaConfig: config.customAreaConfig } : {}),
      ...(config.cornerWindowStyle && config.cornerWindowStyle !== 'none'
        ? {
            cornerWindowConfig: {
              style: config.cornerWindowStyle,
              roomPriority: config.cornerWindowRoomPriority ?? 'bedrooms_first',
              legAMm: 1500,
              legBMm: 1500,
              sillHeightMm: 450,
              lintelHeightMm: 2450,
              curveRadiusMm: config.cornerWindowStyle === 'curved_corner' ? 950 : undefined,
            },
          }
        : {}),
    },
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const buildingWithFurniture = populateCanonicalFurniture(rawBuilding);

  // Architectural generation defers structure. Only an explicit provisional structural
  // workflow may place the existing column/beam profile; neither profile is certified.
  const deferredStructure = config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE';
  const architecturalBuilding = deferredStructure ? { ...buildingWithFurniture, floors: buildingWithFurniture.floors.map(f => ({ ...f, columns: [], beams: [] })), beams: [], metadata: { ...buildingWithFurniture.metadata, tags: [...(buildingWithFurniture.metadata.tags ?? []), 'STRUCTURAL_DESIGN_DEFERRED'] } } :
    { ...buildingWithFurniture,metadata:{...buildingWithFurniture.metadata,tags:[...(buildingWithFurniture.metadata.tags??[]),'PROVISIONAL_EXISTING_PROFILE']} };
  // Preserve grid-aligned orthogonal columns computed by deriveCleanStructuralColumns rather than breaking X/Y gridlines
  let placedStructure = architecturalBuilding;
  const coordinateParking = !deferredStructure && !!measuredOutline && perimeterParking(config,envelope);
  if (!deferredStructure && !coordinateParking) {
    // Phase 3 structural continuity: derive one deduplicated column grid from typical
    // residential walls, exclude stilt VEHICLE_AISLE drive lanes & bay entries as well as
    // cantilevered balcony corners, and project it identically down through Stilt + Typicals.
    const refRes = placedStructure.floors.find(f => f.floorUse === 'RESIDENTIAL');
    const stiltFl = placedStructure.floors.find(f => f.floorUse === 'STILT_PARKING');
    const stiltRoomBox = (r: Room): Box2D =>
      r.boundary?.points?.length
        ? {
            x: Math.min(...r.boundary.points.map(p => p.x)),
            y: Math.min(...r.boundary.points.map(p => p.y)),
            w: Math.max(...r.boundary.points.map(p => p.x)) - Math.min(...r.boundary.points.map(p => p.x)),
            h: Math.max(...r.boundary.points.map(p => p.y)) - Math.min(...r.boundary.points.map(p => p.y)),
          }
        : { x: r.x, y: r.y, w: r.width, h: r.height };
    const aisleBoxes = (stiltFl?.rooms ?? []).filter(r => r.architecturalRole === 'VEHICLE_AISLE').map(stiltRoomBox);
    const stiltBayBoxes = (stiltFl?.rooms ?? []).filter(r => r.architecturalRole === 'PARKING_BAY' || r.type === RoomType.Parking).map(stiltRoomBox);
    const hasStiltBayOnEdge = (b: Box2D, side: 'N' | 'S' | 'W' | 'E'): boolean =>
      stiltBayBoxes.some(bay => {
        const ovX = Math.min(bay.x + bay.w, b.x + b.w) - Math.max(bay.x, b.x) > 300;
        const ovY = Math.min(bay.y + bay.h, b.y + b.h) - Math.max(bay.y, b.y) > 300;
        if (side === 'N') return ovX && Math.abs((bay.y + bay.h) - b.y) <= 150;
        if (side === 'S') return ovX && Math.abs(bay.y - (b.y + b.h)) <= 150;
        if (side === 'W') return ovY && Math.abs((bay.x + bay.w) - b.x) <= 150;
        return ovY && Math.abs(bay.x - (b.x + b.w)) <= 150;
      });
    const blocksAisle = (pt: { x: number; y: number }) =>
      aisleBoxes.some(b => pt.x > b.x + 10 && pt.x < b.x + b.w - 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10)
      || aisleBoxes.some(b =>
        (hasStiltBayOnEdge(b, 'N') && Math.abs(pt.y - b.y) <= 10 && pt.x > b.x + 10 && pt.x < b.x + b.w - 10)
        || (hasStiltBayOnEdge(b, 'S') && Math.abs(pt.y - (b.y + b.h)) <= 10 && pt.x > b.x + 10 && pt.x < b.x + b.w - 10)
        || (hasStiltBayOnEdge(b, 'W') && Math.abs(pt.x - b.x) <= 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10)
        || (hasStiltBayOnEdge(b, 'E') && Math.abs(pt.x - (b.x + b.w)) <= 10 && pt.y > b.y + 10 && pt.y < b.y + b.h - 10));
    if (refRes) {
      const refWallPolys = refRes.walls.map(wallToPolygon);
      const refOutdoorRooms = refRes.rooms.filter(r => ['balcony', 'utility'].includes(r.type));
      const continuous: Column[] = [];
      for (const col of refRes.columns) {
        if (blocksAisle(col.position)) continue;
        if (continuous.some(d => Math.hypot(d.position.x - col.position.x, d.position.y - col.position.y) < 500)) continue;
        let resolvedCol = col;
        const intrudes = (c: Column) =>
          refOutdoorRooms.some(r => uncoveredResidentialOverlap(columnFootprint(c), r.boundary, refWallPolys) >= 0.001);
        if (intrudes(resolvedCol)) {
          const flushCol: Column = { ...col, width: 200, depth: 200 };
          if (intrudes(flushCol)) continue;
          resolvedCol = flushCol;
        }
        const footingOverlaps = continuous.some(
          d =>
            Math.abs(d.position.x - resolvedCol.position.x) < (d.width + resolvedCol.width) * 1.5 + 10
            && Math.abs(d.position.y - resolvedCol.position.y) < (d.depth + resolvedCol.depth) * 1.5 + 10,
        );
        if (footingOverlaps) continue;
        continuous.push(resolvedCol);
      }

      // Bridge or prune any orthogonal frame disconnection across ALL structural floors (Stilt, Typicals, Terrace)
      // using deriveUnifiedStructuralFrame itself as the exact ground-truth connectivity oracle.
      const refBoundary =
        refRes.boundary?.points?.length >= 3
          ? refRes.boundary.points
          : placedStructure.site.plotBoundary.points;
      const refPlates = structuralPlates([refRes], refBoundary);
      const refPlate = refPlates[0]?.frame;
      const keepOuts = buildFloorKeepOutZones(placedStructure.floors);
      const snap50 = (v: number) => Math.round(v / 50) * 50;

      const evalUnifiedComps = (list: readonly Column[]) => {
        const probeBuilding: Building = {
          ...placedStructure,
          floors: placedStructure.floors.map(f => ({
            ...f,
            columns: list.map((c, idx) => ({
              ...c,
              id: `probe_${idx + 1}`,
              floorId: f.id,
              gridReference: `C${idx + 1}`,
            })),
          })),
        };
        const unified = deriveUnifiedStructuralFrame(probeBuilding);
        const orient2d = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
          (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        const floorComps = unified.floors.map((uf, fi) => {
          const cols = uf.columns;
          const parent = cols.map((_, idx) => idx);
          const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
          const union = (a: number, b: number) => {
            const ra = find(a);
            const rb = find(b);
            if (ra !== rb) parent[ra] = rb;
          };
          const colIdxAt = (pt: { x: number; y: number }) =>
            cols.findIndex(c => Math.hypot(c.position.x - pt.x, c.position.y - pt.y) <= 10);
          const planarBeams: Array<{ x1: number; y1: number; x2: number; y2: number; ai: number; bi: number }> = [];
          for (const bm of uf.beams) {
            const ai = colIdxAt(bm.startPoint);
            const bi = colIdxAt(bm.endPoint);
            if (ai < 0 || bi < 0 || ai === bi) continue;
            const x1 = bm.startPoint.x;
            const y1 = bm.startPoint.y;
            const x2 = bm.endPoint.x;
            const y2 = bm.endPoint.y;
            const crossesEarlier = planarBeams.some(prev => {
              if (prev.ai === ai || prev.ai === bi || prev.bi === ai || prev.bi === bi) return false;
              const d1 = orient2d(x1, y1, x2, y2, prev.x1, prev.y1);
              const d2 = orient2d(x1, y1, x2, y2, prev.x2, prev.y2);
              const d3 = orient2d(prev.x1, prev.y1, prev.x2, prev.y2, x1, y1);
              const d4 = orient2d(prev.x1, prev.y1, prev.x2, prev.y2, x2, y2);
              return ((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100));
            });
            if (crossesEarlier) continue;
            planarBeams.push({ x1, y1, x2, y2, ai, bi });
            union(ai, bi);
          }
          const groupsMap = new Map<number, number[]>();
          cols.forEach((_, idx) => {
            const r = find(idx);
            const arr = groupsMap.get(r) ?? [];
            arr.push(idx);
            groupsMap.set(r, arr);
          });
          const groups = [...groupsMap.values()].sort((a, b) => b.length - a.length);
          return { fi, cols, find, groups };
        });
        return { unified, floorComps };
      };

      const isValidBridgePoint = (pt: { x: number; y: number }, list: readonly Column[], extraXs: readonly number[] = [], extraYs: readonly number[] = []): boolean => {
        if (blocksAisle(pt)) return false;
        if (refPlate && !supportsColumn(refPlate, pt)) return false;
        if (list.some(d => Math.hypot(d.position.x - pt.x, d.position.y - pt.y) < 1050)) return false;
        const onExistingX = list.some(d => Math.abs(d.position.x - pt.x) <= 5) || extraXs.some(ax => Math.abs(ax - pt.x) <= 5);
        const onExistingY = list.some(d => Math.abs(d.position.y - pt.y) <= 5) || extraYs.some(ay => Math.abs(ay - pt.y) <= 5);
        // Enforce >=1000mm axis separation only when introducing a brand-new axis line
        if (!onExistingX && list.some(d => Math.abs(d.position.x - pt.x) > 5 && Math.abs(d.position.x - pt.x) < 1000)) return false;
        if (!onExistingY && list.some(d => Math.abs(d.position.y - pt.y) > 5 && Math.abs(d.position.y - pt.y) < 1000)) return false;
        const testCols: Column[] = [
          {
            id: 'bridge_probe',
            floorId: refRes.id,
            position: pt,
            width: 300,
            depth: 450,
            orientationDeg: 0,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          },
          {
            id: 'bridge_probe_90',
            floorId: refRes.id,
            position: pt,
            width: 300,
            depth: 450,
            orientationDeg: 90,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          },
          {
            id: 'bridge_probe_flush',
            floorId: refRes.id,
            position: pt,
            width: 200,
            depth: 200,
            orientationDeg: 0,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          },
        ];
        const fitsCleanCol = testCols.some(tc =>
          !refOutdoorRooms.some(r => uncoveredResidentialOverlap(columnFootprint(tc), r.boundary, refWallPolys) >= 0.001) &&
          !keepOuts.some(z => columnIntrudesZone({ x: pt.x, y: pt.y, widthMm: tc.width, depthMm: tc.depth, orientationDeg: tc.orientationDeg }, z)),
        );
        if (!fitsCleanCol) return false;
        return true;
      };

      const filterStationsFarFrom = (existing: readonly number[], rawCandidates: readonly number[]): number[] => {
        const out: number[] = [...existing];
        for (const raw of rawCandidates) {
          const v = snap50(raw);
          if (out.some(e => Math.abs(e - v) <= 5)) continue;
          if (out.some(e => Math.abs(e - v) < 1000)) continue;
          out.push(v);
        }
        return out.sort((a, b) => a - b);
      };
      const voidBoxesAll = refRes.rooms
        .filter(r => r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.tags?.includes('recess:perimeter'))
        .map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height }));
      const roofCoreRooms = (placedStructure.floors.find(f => f.floorUse === 'ROOF')?.rooms ?? [])
        .filter(r => r.spaceUse !== 'OUTDOOR' && r.type !== RoomType.Terrace);

      for (let iter = 0; iter < 32; iter++) {
        const { floorComps } = evalUnifiedComps(continuous);
        const worst = floorComps.find(fc => fc.groups.length > 1);
        if (!worst) break;

        const curAxisX = [...new Set([...continuous.map(c => snap50(c.position.x)), ...worst.cols.map(c => snap50(c.position.x))])].sort((a, b) => a - b);
        const curAxisY = [...new Set([...continuous.map(c => snap50(c.position.y)), ...worst.cols.map(c => snap50(c.position.y))])].sort((a, b) => a - b);
        const aisleVoidMidY = [...aisleBoxes, ...voidBoxesAll].flatMap(b => [b.y, b.y + b.h]).sort((a, b) => a - b);
        const gapMidYs: number[] = [];
        for (let gi = 0; gi < aisleVoidMidY.length - 1; gi++) {
          const g = aisleVoidMidY[gi + 1]! - aisleVoidMidY[gi]!;
          if (g >= 2000 && g <= 4500) gapMidYs.push(snap50((aisleVoidMidY[gi]! + aisleVoidMidY[gi + 1]!) / 2));
        }
        const aisleVoidMidX = [...aisleBoxes, ...voidBoxesAll].flatMap(b => [b.x, b.x + b.w]).sort((a, b) => a - b);
        const gapMidXs: number[] = [];
        for (let gi = 0; gi < aisleVoidMidX.length - 1; gi++) {
          const g = aisleVoidMidX[gi + 1]! - aisleVoidMidX[gi]!;
          if (g >= 2000 && g <= 4500) gapMidXs.push(snap50((aisleVoidMidX[gi]! + aisleVoidMidX[gi + 1]!) / 2));
        }
        const wallStationsX = filterStationsFarFrom(curAxisX, [
          ...refRes.walls.filter(w => Math.abs(w.endPoint.x - w.startPoint.x) <= 50).map(w => (w.startPoint.x + w.endPoint.x) / 2),
          ...voidBoxesAll.flatMap(r => [r.x, r.x + r.w, r.x - 250, r.x + r.w + 250]),
          ...aisleBoxes.flatMap(b => [b.x - 250, b.x + b.w + 250]),
          ...roofCoreRooms.flatMap(r => [r.x, r.x + r.width, r.x - 350, r.x + r.width + 350]),
          ...gapMidXs,
        ]);
        const wallStationsY = filterStationsFarFrom(curAxisY, [
          ...refRes.walls.filter(w => Math.abs(w.endPoint.y - w.startPoint.y) <= 50).map(w => (w.startPoint.y + w.endPoint.y) / 2),
          ...voidBoxesAll.flatMap(r => [r.y, r.y + r.h, r.y - 250, r.y + r.h + 250]),
          ...aisleBoxes.flatMap(b => [b.y - 250, b.y + b.h + 250]),
          ...roofCoreRooms.flatMap(r => [r.y, r.y + r.height, r.y - 350, r.y + r.height + 350]),
          ...gapMidYs,
        ]);

        const candCoords: Array<{ x: number; y: number }> = [];
        for (const cx of curAxisX) {
          for (const cy of [...curAxisY, ...wallStationsY]) {
            candCoords.push({ x: cx, y: cy });
          }
        }
        for (const cy of curAxisY) {
          for (const cx of wallStationsX) {
            candCoords.push({ x: cx, y: cy });
          }
        }
        for (let i = 0; i < continuous.length; i++) {
          for (let j = i + 1; j < continuous.length; j++) {
            const a = continuous[i]!.position;
            const b = continuous[j]!.position;
            if (Math.abs(a.x - b.x) <= 5 && Math.abs(a.y - b.y) > 14000) {
              const midY = snap50((a.y + b.y) / 2);
              const nearWallY = wallStationsY.find(y => Math.abs(y - midY) <= 1800 && y > Math.min(a.y, b.y) + 1400 && y < Math.max(a.y, b.y) - 1400);
              candCoords.push({ x: snap50(a.x), y: nearWallY ?? midY });
            }
            if (Math.abs(a.y - b.y) <= 5 && Math.abs(a.x - b.x) > 14000) {
              const midX = snap50((a.x + b.x) / 2);
              const nearWallX = wallStationsX.find(x => Math.abs(x - midX) <= 1800 && x > Math.min(a.x, b.x) + 1400 && x < Math.max(a.x, b.x) - 1400);
              candCoords.push({ x: nearWallX ?? midX, y: snap50(a.y) });
            }
          }
        }

        // Prioritize adding a bridge on the disconnected floor's non-main components
        const targetFloorPlate = structuralPlates(placedStructure.floors, refBoundary)[worst.fi]?.frame ?? refPlate;
        let bestCand: { x: number; y: number; score: number } | null = null;
        const seenCand = new Set<string>();
        for (const pt of candCoords) {
          const key = `${pt.x},${pt.y}`;
          if (seenCand.has(key)) continue;
          seenCand.add(key);
          if (!isValidBridgePoint(pt, continuous, curAxisX, curAxisY)) continue;
          if (targetFloorPlate && !supportsColumn(targetFloorPlate, pt)) continue;

          const touchedWorstComps = new Set<number>();
          let neighborCount = 0;
          for (let k = 0; k < worst.cols.length; k++) {
            const o = worst.cols[k]!.position;
            if (Math.abs(o.x - pt.x) > 5 && Math.abs(o.y - pt.y) > 5) continue;
            const d = Math.hypot(o.x - pt.x, o.y - pt.y);
            if (d < 500 || d > 15200) continue;
            if (targetFloorPlate && !supportsBeam(targetFloorPlate, pt, o)) continue;
            touchedWorstComps.add(worst.find(k));
            neighborCount++;
          }
          if (touchedWorstComps.size >= 2) {
            const onExistingAxis =
              curAxisX.some(x => Math.abs(x - pt.x) <= 5) && curAxisY.some(y => Math.abs(y - pt.y) <= 5);
            const score = touchedWorstComps.size * 100 + neighborCount * 10 + (onExistingAxis ? 15 : 0);
            if (!bestCand || score > bestCand.score) {
              bestCand = { x: pt.x, y: pt.y, score };
            }
          }
        }

        if (bestCand) {
          continuous.push({
            id: `col_bridge_${continuous.length + 1}`,
            floorId: refRes.id,
            position: { x: bestCand.x, y: bestCand.y },
            width: 300,
            depth: 450,
            orientationDeg: 0,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          });
          continue;
        }

        // Secondary bridge: step toward mainComp on worst floor
        const mainSet = new Set(worst.groups[0]!);
        let stepCand: { x: number; y: number; dist: number } | null = null;
        for (const grp of worst.groups.slice(1)) {
          for (const ci of grp) {
            const cp = worst.cols[ci]!.position;
            for (const pt of candCoords) {
              if (Math.abs(pt.x - cp.x) > 5 && Math.abs(pt.y - cp.y) > 5) continue;
              const dSelf = Math.hypot(pt.x - cp.x, pt.y - cp.y);
              if (dSelf < 1100 || dSelf > 15200) continue;
              if (!isValidBridgePoint(pt, continuous, curAxisX, curAxisY)) continue;
              if (targetFloorPlate && (!supportsColumn(targetFloorPlate, pt) || !supportsBeam(targetFloorPlate, cp, pt))) continue;
              const minD = Math.min(...[...mainSet].map(mi => Math.hypot(worst.cols[mi]!.position.x - pt.x, worst.cols[mi]!.position.y - pt.y)));
              if (!stepCand || minD < stepCand.dist) {
                stepCand = { x: pt.x, y: pt.y, dist: minD };
              }
            }
          }
        }
        if (stepCand) {
          continuous.push({
            id: `col_step_${continuous.length + 1}`,
            floorId: refRes.id,
            position: { x: stepCand.x, y: stepCand.y },
            width: 300,
            depth: 450,
            orientationDeg: 0,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          });
          continue;
        }

        // Reconcile keep-out axis step-jogs (e.g. a stair keep-out nudging one column 350mm in X/Y while a neighbor on the same wall line stays unshifted)
        const nonMainWorstPts = worst.groups.slice(1).flatMap(g => g.map(idx => worst.cols[idx]!.position));
        let reconciled = false;
        const curDisconnCount = floorComps.reduce((s, fc) => s + Math.max(0, fc.groups.length - 1), 0);
        for (const targetPt of nonMainWorstPts) {
          for (let ci = 0; ci < continuous.length; ci++) {
            const c = continuous[ci]!;
            const dx = Math.abs(c.position.x - targetPt.x);
            const dy = Math.abs(c.position.y - targetPt.y);
            const candidates: Array<{ x: number; y: number }> = [];
            if (dx >= 100 && dx <= 550 && dy >= 1400 && dy <= 15200) {
              candidates.push({ x: snap50(targetPt.x), y: c.position.y });
            }
            if (dy >= 100 && dy <= 550 && dx >= 1400 && dx <= 15200) {
              candidates.push({ x: c.position.x, y: snap50(targetPt.y) });
            }
            for (const moved of candidates) {
              const others = continuous.filter((_, j) => j !== ci);
              if (!isValidBridgePoint(moved, others)) continue;
              const trial = continuous.map((col, j) => (j === ci ? { ...col, position: moved } : col));
              const trialComps = evalUnifiedComps(trial).floorComps;
              const trialDisconn = trialComps.reduce((s, fc) => s + Math.max(0, fc.groups.length - 1), 0);
              if (trialDisconn < curDisconnCount) {
                continuous.splice(0, continuous.length, ...trial);
                reconciled = true;
                break;
              }
            }
            if (reconciled) break;
          }
          if (reconciled) break;
        }
        if (reconciled) continue;

        // If a tiny isolated/2-node stub on a floor remains unbridgeable across perimeter voids, prune only those stub columns directly from resolved cols
        const baseComps = floorComps[0]!;
        const tinyStubPositions = worst.groups
          .slice(1)
          .filter(g => g.length <= 2)
          .flatMap(g => g.map(idx => worst.cols[idx]!.position));
        if (tinyStubPositions.length > 0 && baseComps.groups[0]!.length >= 12) {
          const remaining = baseComps.cols.filter(
            c => !tinyStubPositions.some(tp => Math.hypot(c.position.x - tp.x, c.position.y - tp.y) <= 15),
          );
          if (remaining.length >= 12 && remaining.length < baseComps.cols.length) {
            continuous.splice(0, continuous.length, ...remaining);
            continue;
          }
        }
        break;
      }

      // Final post-bridge cleanup: prune any residual 1- or 2-column unbridgeable stubs across any floor
      for (let pass = 0; pass < 4; pass++) {
        const { floorComps } = evalUnifiedComps(continuous);
        const worst = floorComps.find(fc => fc.groups.length > 1);
        const baseComps = floorComps[0]!;
        if (!worst || baseComps.groups[0]!.length < 12) break;
        const stubs = worst.groups
          .slice(1)
          .filter(g => g.length <= 2)
          .flatMap(g => g.map(idx => worst.cols[idx]!.position));
        if (!stubs.length) break;
        const remaining = baseComps.cols.filter(
          c => !stubs.some(tp => Math.hypot(c.position.x - tp.x, c.position.y - tp.y) <= 15),
        );
        if (remaining.length < 12 || remaining.length === baseComps.cols.length) break;
        continuous.splice(0, continuous.length, ...remaining);
      }

      continuous.sort((a, b) => (Math.abs(a.position.y - b.position.y) > 300 ? a.position.y - b.position.y : a.position.x - b.position.x));
      placedStructure = {
        ...placedStructure,
        floors: placedStructure.floors.map(f => ({
          ...f,
          columns: continuous.map((c, idx) => ({
            ...c,
            id: `col_${idx + 1}`,
            floorId: f.id,
            gridReference: `C${idx + 1}`,
          })),
        })),
      };
    }
  }
  placedStructure = { ...placedStructure, floors: placedStructure.floors.map(sanitizeAndClampOpeningsToHostWalls) };
  const audit = validateAndRepairBuildingGeometry(placedStructure, { autoCorrect: false });
  const finalFloors = audit.building.floors.map(namespaceFloorEntities);
  const stairInfeasibilityErrors: Array<{
    code: string;
    severity: 'CRITICAL';
    description: string;
    elementIds: string[];
    floorId: string;
    locationMm: { x: number; y: number };
    autoCorrected: boolean;
  }> = [];
  let stairCoordinatedBuilding: Building;
  const preStairBuilding: Building = {
    ...audit.building,
    floors: finalFloors,
    furniture: [...finalFloors.flatMap(floor => floor.furniture ?? []), ...(audit.building.furniture ?? []).filter(item => item.siteZoneId)],
  };
  try {
    stairCoordinatedBuilding = coordinateArchitecturalStairs(preStairBuilding, selected ? 1500 : 1200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/Unsupported stair enclosure|STAIR_ACCESS_|STAIR_DOOR_|STAIR_ARRIVAL_/i.test(msg)) {
      throw err;
    }
    const idMatch = msg.match(/([a-zA-Z0-9_]+::[^\s]+|floor_[a-zA-Z0-9_]+)/);
    const elemId = idMatch?.[1] ?? 'stair_enclosure';
    const floorId = elemId.includes('::') ? elemId.split('::')[0]! : (finalFloors.find(f => f.floorUse === 'RESIDENTIAL')?.id ?? finalFloors[0]?.id ?? 'unknown');
    stairInfeasibilityErrors.push({
      code: 'STAIR_ENCLOSURE_INFEASIBLE',
      severity: 'CRITICAL',
      description: `Staircase enclosure cannot accommodate a valid orthogonal flight geometry on this tight/warped plot: ${msg}`,
      elementIds: [elemId],
      floorId,
      locationMm: { x: 0, y: 0 },
      autoCorrected: false,
    });
    stairCoordinatedBuilding = preStairBuilding;
  }
  const rawValidatedWithFrame = withArchitecturalElements(stairCoordinatedBuilding);
  // Synchronize canonical floor.beams and building.beams with deriveUnifiedStructuralFrame so
  // CAD, PDF, 3D, BIM and FEA structural solver inspect identical orthogonal connected framing.
  const rawValidatedBuilding: Building = !deferredStructure
    ? (() => {
        const unified = coordinateParking ? coordinateStiltFrame(rawValidatedWithFrame, recovery?.parkingFrontage) : coordinateOutdoorEdges(rawValidatedWithFrame);
        const syncedFloors = rawValidatedWithFrame.floors.map(fl => {
          const rf = unified.byFloorId.get(fl.id);
          if (!rf) return fl;
          const syncedCols = rf.columns.map((c, idx) => ({
            ...c,
            gridReference: c.gridReference ?? `C${idx + 1}`,
          }));
          const colAt = (pt: { x: number; y: number }) =>
            syncedCols.find(c => Math.hypot(c.position.x - pt.x, c.position.y - pt.y) <= 15)?.id;
          const syncedBeams = rf.beams.map((b, bIdx) => ({
            ...b,
            id: b.id || `${fl.id}::beam_${bIdx + 1}`,
            floorId: fl.id,
            startColumnId: b.startColumnId ?? colAt(b.startPoint),
            endColumnId: b.endColumnId ?? colAt(b.endPoint),
          }));
          return { ...fl, columns: syncedCols, beams: syncedBeams };
        });
        return {
          ...rawValidatedWithFrame,
          floors: syncedFloors,
          beams: syncedFloors.flatMap(f => f.beams ?? []),
        };
      })()
    : rawValidatedWithFrame;
  const filterFloorBeams = (fl: Floor, beams: Floor['beams']): NonNullable<Floor['beams']> => {
    if (!beams?.length) return [];
    const builtBoxes = fl.rooms
      .filter(r => !r.tags?.includes('recess:perimeter') && architecturalSpaceRole(r) !== 'OPEN_TO_SKY_VOID')
      .map(roomToBox);
    if (!builtBoxes.length) return [];
    const nearBuilt = (pt: { x: number; y: number }) =>
      builtBoxes.some(
        bx =>
          pt.x >= bx.rect.x - 160 &&
          pt.x <= bx.rect.x + bx.rect.width + 160 &&
          pt.y >= bx.rect.y - 160 &&
          pt.y <= bx.rect.y + bx.rect.height + 160,
      );
    return beams.filter(bm => {
      const mid = { x: (bm.startPoint.x + bm.endPoint.x) / 2, y: (bm.startPoint.y + bm.endPoint.y) / 2 };
      return nearBuilt(bm.startPoint) && nearBuilt(bm.endPoint) && nearBuilt(mid);
    });
  };
  const filteredFloors = rawValidatedBuilding.floors.map(f => {
    const withBeams = f.beams?.length ? { ...f, beams: filterFloorBeams(f, f.beams) } : f;
    // After final unified structural columns are stamped, ensure automatic-mode stilt/basement
    // floors never claim a bay that collides with final columns, walls, voids, or floor edges.
    if (!selected && (withBeams.floorUse === 'STILT_PARKING' || withBeams.floorUse === 'BASEMENT' || withBeams.level < 0)) {
      return sanitizeParkingBaysForPhysicalClearance(withBeams);
    }
    return withBeams;
  });
  const filteredFloorMap = new Map(filteredFloors.map(f => [f.id, f]));
  const validatedBuilding: Building = {
    ...rawValidatedBuilding,
    floors: filteredFloors,
    ...(rawValidatedBuilding.beams?.length
      ? {
          beams: rawValidatedBuilding.beams.filter(bm => {
            const fl = filteredFloorMap.get(bm.floorId);
            return !fl || filterFloorBeams(fl, [bm]).length > 0;
          }),
        }
      : {}),
  };
  const finalAudit = validateAndRepairBuildingGeometry(validatedBuilding, { autoCorrect: false });
  const mappedErrors = [
    ...finalAudit.report.errors.map(error => ({ ...error,
      elementIds: error.elementIds.map(value => value === error.floorId || value.startsWith(`${error.floorId}::`) ? value : `${error.floorId}::${value}`),
    })),
    ...stairInfeasibilityErrors,
  ];
  const validationReport = {
    ...finalAudit.report,
    isValid: finalAudit.report.isValid && stairInfeasibilityErrors.length === 0,
    errors: mappedErrors,
  };
  const validatedFloorsById = new Map(validatedBuilding.floors.map(f => [f.id, f]));
  const updatedSheets = sheets.map(s => {
    if (s.floor) {
      const updatedFloor = validatedFloorsById.get(s.floor.id);
      return { ...s, floor: updatedFloor ?? namespaceFloorEntities(s.floor) };
    }
    return s;
  });

  const generationReport = createGenerationReport(validatedBuilding, validationReport, {
    strategy: selected ? 'VALIDATED_TOPOLOGY' : !topology ? 'LEGACY_FALLBACK' : topology.chosen.score.feasible ? 'VALIDATED_TOPOLOGY' : 'BEST_EFFORT_TOPOLOGY',
    selectedFamily: selected ? measuredOutline ? multiExactFamily : exactFamily : topology?.chosen.familyId,
    selectedVariant: selected?.plate.variant ?? topology?.chosen.variantId,
    rejectedCandidates: topologyEvidence?.rejected ?? [],
  }, selected ? [] : !topology ? [{ code: 'LEGACY_FALLBACK_USED', severity: 'WARNING', source: 'GENERATION', elementIds: [],
    description: recovery?.legacyOnly
      ? 'The legacy partition was evaluated as a bounded recovery option and requires review.'
      : 'No assembled topology candidate was available. The legacy partition was used and requires review.' }]
    : topology.chosen.score.hardConstraints.filter(c => !c.satisfied).map(c => ({
      code: c.id, severity: 'WARNING' as const, source: 'TOPOLOGY' as const, elementIds: [],
      description: `Pre-repair candidate finding: ${c.detail}. Final geometry and closure findings are reported separately.`,
    })));
  const result: MultiSheetApartmentResult = {
    generationReport,
    config,
    building: { ...validatedBuilding, metadata: { ...validatedBuilding.metadata,
      generationReport,
      ...(recovery?.topologyTrial !== undefined ? { tags: [
        ...(validatedBuilding.metadata.tags ?? []), 'alternate-topology-seed:' + recovery.topologyTrial,
      ] } : {}),
      bedroomBalconySchedule: bedroomBalconySchedule(validatedBuilding) } },
    sheets: updatedSheets,
    schedule,
    validationReport,
    totalBuildingHeightMm: stackParams.totalBuildingHeightMm,
    hasRefugeFloor: stackParams.requiresRefugeFloor,
    refugeFloorLevels: stackParams.refugeFloorLevels,
  };
  const attachCompliance = (
    res: MultiSheetApartmentResult,
    attemptNum: number,
  ): { result: MultiSheetApartmentResult; compliance: ArchitecturalComplianceReport } => {
    const compliance = evaluateArchitecturalComplianceScore(res.building, {
      config,
      permissibleEnvelopeMm: permissibleEnvelope,
      attemptCount: attemptNum,
    });
    const qualityScore = scoreArchitecturalPlan(res.building);
    const nextBuilding: Building = {
      ...res.building,
      qualityScore,
      complianceRating: compliance,
      metadata: {
        ...res.building.metadata,
        complianceScore: compliance.score,
        complianceReport: compliance,
        complianceRating: compliance,
        qualityScore,
      } as Building['metadata'],
    } as Building;
    return {
      result: { ...res, building: nextBuilding },
      compliance,
    };
  };

  let { result: finalResult, compliance: finalCompliance } = attachCompliance(
    result,
    (recovery?.complianceAttempt ?? 0) + 1,
  );

  const finalizeWithMep = (res: MultiSheetApartmentResult): MultiSheetApartmentResult => {
    const withMep = res.building.mepEngineering ? res.building : withMepEngineering(res.building);
    if (areaBrief) {
      const building = withAreaAssessment(withMep, areaBrief);
      if (!isMeasuredFamily(building.metadata.generationReport?.selectedFamily)) return { ...res, building };
      // A typical schedule has one row per contract. The statement has one
      // row per physical apartment. Join by floor and local identity.
      const assessment = building.metadata.areaAssessment!;
      const rows = assessment.rows;
      const typical = assessment.floors?.find(f => f.floorId === typicalSheet.floor.id);
      const byUnit = new Map(rows.filter(row => row.floorId === typical?.floorId).map(row => [row.unitId, row]));
      const toFt = (mm2: number) => AreaFraction.of(mm2).div(SQUARE_FOOT).value();
      const flatSchedule = res.schedule.flatSchedule.map(flat => {
        const row = byUnit.get(flat.flatId);
        const m = row?.measuredMm2;
        if (!row || !m?.targetCarpetSqFt || !m.targetBuiltUpSqFt || !m.targetSuperBuiltUpSqFt) {
          throw new Error('Unmeasured schedule entry ' + flat.flatId);
        }
        return { ...flat, areaId: row.request.areaId,
          apartmentKeys: rows.filter(r => r.unitId === flat.flatId).map(r => r.apartmentKey!),
          reraCarpetAreaM2: m.targetCarpetSqFt / 1e6, reraCarpetAreaSqFt: toFt(m.targetCarpetSqFt),
          totalBuiltUpAreaM2: m.targetBuiltUpSqFt / 1e6, totalBuiltUpAreaSqFt: m.targetBuiltUpSqFt / MM2_PER_SQ_FT,
          balconyAreaM2: row.exclusiveOutdoorMm2 / 1e6, balconyAreaSqFt: row.exclusiveOutdoorMm2 / MM2_PER_SQ_FT,
          commonAreaShareSqFt: row.breakdown!.allocatedCommonMm2! / MM2_PER_SQ_FT,
          superBuiltUpAreaSqFt: m.targetSuperBuiltUpSqFt / MM2_PER_SQ_FT,
        };
      });
      const total = rows.reduce((sum, row) => sum + (row.measuredMm2.targetCarpetSqFt ?? 0), 0);
      const typicalCarpet = [...byUnit.values()].reduce((sum, row) => sum + row.measuredMm2.targetCarpetSqFt!, 0);
      const schedule = { ...res.schedule, flatSchedule, totalReraCarpetAreaM2: total / 1e6,
        floorBudgets:assessment.floorBudgets,
        ...(assessment.parking ? {parking:measuredSchedule(assessment.parking)} : {}),
        floorPlateEfficiencyPercent: 100 * typicalCarpet / typical!.grossMm2 };
      return { ...res, building, schedule, sheets:res.sheets.map(sheet =>
        sheet.sheetType === 'AREA_SCHEDULE_SHEET' ? { ...sheet, schedule } : sheet) };
    }
    const reraAreaStatement = computeReraAreaStatement(withMep);
    return {
      ...res,
      building: {
        ...withMep,
        metadata: {
          ...withMep.metadata,
          reraAreaStatement,
        },
      },
    };
  };

  // Bounded Auto-Regeneration Quality Gate Loop (up to 12 total attempts):
  // If complianceScore < 85 or redConflictCount > 0, automatically reject the candidate,
  // append its topology hash to rejectedTopologyHashes, mutate the seed, and regenerate.
  // Pre-synthesis check: furnishable coverage is finalized downstream by `synthesizeCanonicalBuilding`;
  // require architectural spatial+proportion+daylight+code score >= 70/85 (>= 82%) when furniture isn't full yet.
  const scoreWithoutFurn = (q?: { totalScore: number; pillars: readonly { id: string; score: number }[] }) => {
    if (!q) return 100;
    const furnP = q.pillars.find(p => p.id === 'furnishing_alignment')?.score ?? 0;
    const archOnly = q.totalScore - furnP;
    return furnP >= 12 ? q.totalScore : Math.round((archOnly / 85) * 100);
  };
  const hasRequired3BhkBalconies = (item: MultiSheetApartmentResult) =>
    item.schedule.flatSchedule.every(flat => flat.bhkType !== '3BHK' || flat.balconyAreaM2 > 3.5);
  // On a sparse estate, compare smaller occupied plates before varying room
  // programs. Each trial keeps the identical plot, shape, setbacks and BHK mix.
  if (!recovery?.skipComplianceGate && !recovery?.legacyOnly && config.areaMode==='auto_built_up' &&
      (permissibleEnvelope.h > 34000 || permissibleEnvelope.w > 46000) &&
      !['triangle_wedge','y_shape_triwing'].includes(requestedBuildingShape??'')) {
    const acceptable = (item:MultiSheetApartmentResult) => item.building.qualityScore!.totalScore >= 88 && !auditWingPlan(item.building,
      item.building.qualityScore!.totalScore,item.building.complianceRating!.redConflictCount).violations.length;
    // A high aggregate score can conceal a shortfall at one measured
    // living window. Confirm that shortfall against the real regulation
    // evaluator before exploring a different plan on the same envelope.
    const failsVentilation = (item: MultiSheetApartmentResult) =>
      evaluateUDCPRCompliance(item.building, config.regulatoryContext).rulesChecked
        .some(r => r.sourceId === 'ventilation' && r.status === 'VIOLATION');
    const retryWindow = requestedBuildingShape === 'rectangular' && !explicitFullPlotRequested &&
      config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
      finalResult.building.floors.some(f => f.rooms.some(r => r.unitId && r.type === RoomType.Living &&
        f.windows.filter(w => w.roomId === r.id).reduce((sum,w)=>sum+w.width*w.height,0)<r.area/10)) &&
      failsVentilation(finalResult);
    if (!acceptable(finalResult) || retryWindow) {
      const unitPitch=7000;
      const depth=Math.min(15500,unitPitch*2);
      // A stepped butterfly loses frontage at both free ends. Try two full
      // private wings plus the wider core and gallery before compact plates.
      const pinwheel: (readonly [number,number])[] =
        requestedBuildingShape==='butterfly_pinwheel' && config.flatsPerFloor===4 &&
        !explicitFullPlotRequested ? [[2*depth+12000,2*depth+unitPitch/2]] : [];
      // Try a shallower pair of public bays before growing the whole wing.
      // The T uses a stem beside the core. The C returns around an open court.
      // Only consider a new module if the original failed and its programme
      // can be retained, including direct daylight and private balconies.
      const mixedFour = config.flatsPerFloor === 4 &&
        config.units?.filter(u => u.bhkType === '2BHK').length === 2 &&
        config.units?.filter(u => u.bhkType === '3BHK').length === 2;
      const compact: readonly [number,number] | undefined =
        requestedBuildingShape === 'l_shape' ? [2*depth + 5000, 2*depth] :
        requestedBuildingShape === 't_shape' ? [2*depth + 2500, 2*depth] :
        requestedBuildingShape === 'rectangular' ? [2*depth, 2*depth - 3000] :
        requestedBuildingShape === 'c_shape_courtyard' ? [2*depth - 1000, 2*depth + 2000] : undefined;
      if (compact && mixedFour && !explicitFullPlotRequested &&
          (retryWindow || finalResult.building.qualityScore?.issues.some(issue => /aspect ratio violation/i.test(issue))) &&
          config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
          compact[0] <= permissibleEnvelope.w && compact[1] <= permissibleEnvelope.h &&
          Date.now() < deadlineMs) {
        // A seed determines the search order. Keep the brief and its seed
        // intact, record any alternate topology and deduplicate downstream.
        const nextSeed = (config.generationSeed ?? 1) + 1;
        const order = retryWindow ? [nextSeed] : [undefined, nextSeed];
        for (const topologyTrial of order) try {
          if (Date.now() >= deadlineMs) break;
          const trialConfig = topologyTrial !== undefined && rawConfig.aiProposal?.archetypeFromSeed === true
            ? { ...rawConfig, preferredArchetype: retryWindow ? 'CENTRAL_LIVING_SPLIT_BEDROOMS' : ROOM_SLICING_ARCHETYPES[(topologyTrial - 1) % ROOM_SLICING_ARCHETYPES.length] }
            : rawConfig;
          const trial = solveMultiSheetApartmentProject(trialConfig, undefined, {
            skipComplianceGate: true, wingEnvelopeMm: compact, deadlineMs, topologyTrial,
          });
          if (trial.validationReport?.isValid && trial.building.complianceRating?.redConflictCount === 0 &&
              trial.building.qualityScore?.issues.length === 0 && hasRequired3BhkBalconies(trial) &&
              acceptable(trial) && !failsVentilation(trial)) return finalizeWithMep(trial);
        } catch (error) {
          if (!(error instanceof Error)) throw error;
          // A failed fit is discarded. Continue the previous bounded search.
        }
      }
      const plates:readonly (readonly [number,number])[]=[
        ...pinwheel,
        [2*depth+4000,2*depth],[2*depth+6000,2*depth+2000],[2*depth,2*depth-4000],[2*depth-8000,2*depth],
        [2*depth+2000,2*depth-4000],[2*depth+2000,2*depth-2000],[2*depth-2000,2*depth+2000]
      ];
      for(const wingEnvelopeMm of acceptable(finalResult) ? [] : plates){
        if (Date.now() >= deadlineMs) break;
        try {
          const alternate=solveMultiSheetApartmentProject(rawConfig,undefined,{skipComplianceGate:true,wingEnvelopeMm,deadlineMs});
          if(acceptable(alternate)) return finalizeWithMep(alternate);
        } catch(error) {
          if(!(error instanceof Error))throw error;
          // Insufficient frontage or a disconnected stair rules out this plate.
        }
      }
    }
  }
  const isRadialWingShape =
    requestedBuildingShape === 'y_shape_triwing' || requestedBuildingShape === 'triangle_wedge';
  const qualityMeetsGate =
    scoreWithoutFurn(finalResult.building.qualityScore) >= 82 ||
    (isRadialWingShape && finalCompliance.passed);
  if (
    (!finalCompliance.passed || !qualityMeetsGate) && !selected &&
    !usesNativeWingSolver &&
    !topology?.chosen.partition.cruciformDwellings &&
    !recovery?.legacyOnly &&
    !recovery?.skipComplianceGate &&
    (recovery?.complianceAttempt ?? 0) === 0
  ) {
    const baseSeed = Math.max(1, Math.floor(Number(rawConfig.generationSeed ?? 1)));
    const rejectedHashes = new Set<string>(rawConfig.rejectedTopologyHashes ?? []);
    const initialHash = (finalResult.building.metadata as unknown as Record<string, unknown>)?.topologyHash;
    if (typeof initialHash === 'string' && initialHash.length > 0) {
      rejectedHashes.add(initialHash);
    }
    const lockedMassingShape =
      config.buildingMassingShape ??
      (promptIntent?.mandatory.ventilationStrategy === 'CENTRAL_COURTYARD' ||
        promptIntent?.preferences.requestsDifferentShape ? effectiveMassingShape : 'COMPACT_DOUBLE_LOADED');
    // Only filter out identical structural fingerprints, NOT the coarse variantId when preserving a chosen shape
    if (!lockedMassingShape || lockedMassingShape === 'COMPACT_DOUBLE_LOADED') {
      const initialVariant = finalResult.generationReport?.selectedVariant;
      if (typeof initialVariant === 'string' && initialVariant.length > 0) {
        rejectedHashes.add(initialVariant);
      }
    }
    const requestedArchetype = rawConfig.preferredArchetype as RoomSlicingArchetypeId | undefined;
    const seedArchetype = ROOM_SLICING_ARCHETYPES[(baseSeed - 1) % ROOM_SLICING_ARCHETYPES.length]!;
    const exploreAlternatives = scoreWithoutFurn(finalResult.building.qualityScore) < 80;
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (Date.now() >= deadlineMs) break;
      if (Date.now() - solverStartTimeMs > 2_500) break;
      try {
        const alternateIndex = (baseSeed + attempt) % ROOM_SLICING_ARCHETYPES.length;
        const altArchetype = requestedArchetype ?? (
          exploreAlternatives && attempt >= 4 ? ROOM_SLICING_ARCHETYPES[alternateIndex]! : seedArchetype
        );
        const nextRaw = solveMultiSheetApartmentProject(
          {
            ...rawConfig,
            generationSeed: baseSeed + attempt * 5,
            ...(lockedMassingShape ? { buildingMassingShape: lockedMassingShape } : {}),
            ...(altArchetype ? { preferredArchetype: altArchetype } : {}),
            rejectedTopologyHashes: [...rejectedHashes],
          },
          undefined,
          {
            legacyOnly: false,
            skipComplianceGate: true,
            complianceAttempt: attempt,
            deadlineMs,
          },
        );
        if (
          lockedMassingShape &&
          nextRaw.building.metadata.generationBrief?.buildingMassingShape &&
          nextRaw.building.metadata.generationBrief.buildingMassingShape !== lockedMassingShape
        ) {
          continue;
        }
        const { result: nextEvaluated, compliance: nextCompliance } = attachCompliance(nextRaw, attempt + 1);
        const nextHash = (nextEvaluated.building.metadata as unknown as Record<string, unknown>)?.topologyHash;
        if (typeof nextHash === 'string' && nextHash.length > 0) {
          rejectedHashes.add(nextHash);
        }
        if (!lockedMassingShape || lockedMassingShape === 'COMPACT_DOUBLE_LOADED') {
          const nextVariant = nextEvaluated.generationReport?.selectedVariant;
          if (typeof nextVariant === 'string' && nextVariant.length > 0) {
            rejectedHashes.add(nextVariant);
          }
        }

        const nextQuality = scoreWithoutFurn(nextEvaluated.building.qualityScore);
        const curQuality = scoreWithoutFurn(finalResult.building.qualityScore);
        const nextHasBalconies = hasRequired3BhkBalconies(nextEvaluated);
        const currentHasBalconies = hasRequired3BhkBalconies(finalResult);
        const isBetter =
          (nextHasBalconies && !currentHasBalconies) ||
          (nextHasBalconies === currentHasBalconies && nextCompliance.score > finalCompliance.score) ||
          (nextHasBalconies === currentHasBalconies && nextCompliance.score === finalCompliance.score &&
            (
              nextQuality > curQuality ||
              nextCompliance.redConflictCount < finalCompliance.redConflictCount
            ));
        if (isBetter) {
          finalResult = nextEvaluated;
          finalCompliance = nextCompliance;
        }
        if (nextCompliance.passed && nextQuality >= 82 && nextHasBalconies) {
          return finalizeWithMep(nextEvaluated);
        }
      } catch {
        // Continue trying remaining seeds
      }
    }
  }

  const preserveRequestedFootprint = config.areaMode && requestedBuildingShape && requestedBuildingShape !== 'rectangular';
  if (topology && !topology.chosen.score.feasible && !recovery?.legacyOnly && !preserveRequestedFootprint) {
    // One bounded comparison after repair. Never replace a previously conserved
    // solution with an unassigned/overlapping candidate solely to avoid fallback.
    try {
      const legacy = solveMultiSheetApartmentProject(rawConfig, undefined, { legacyOnly: true, skipComplianceGate: true });
      const quality = (r: MultiSheetApartmentResult) => [
        r.sheets.filter(s => !s.audit.isPlanarConserved).length,
        r.generationReport?.violations.filter(v => v.severity === 'CRITICAL').length ?? 0,
        r.generationReport?.violations.filter(v => v.source !== 'TOPOLOGY' && v.source !== 'GENERATION').length ?? 0,
      ];
      const candidateQuality = quality(finalResult), legacyQuality = quality(legacy);
      const differing = candidateQuality.findIndex((v, i) => v !== legacyQuality[i]);
      // The brief requests a usable utility balcony per flat. Extra outdoor
      // square metres in a different plan do not compensate for losing its requested core location.
      const balconyRegression = finalResult.schedule.flatSchedule.some((flat, i) =>
        config.units?.[i]?.hasUtilityBalcony && flat.balconyAreaM2 === 0 && (legacy.schedule.flatSchedule[i]?.balconyAreaM2 ?? 0)>0);
      const legacyCompliance = evaluateArchitecturalComplianceScore(legacy.building, { config: rawConfig });
      const legacyMeetsComplianceFloor =
        legacyCompliance.score >= 85 &&
        legacyCompliance.redConflictCount === 0 &&
        legacyCompliance.score >= finalCompliance.score &&
        legacyCompliance.redConflictCount <= finalCompliance.redConflictCount;
      if (legacyMeetsComplianceFloor && (balconyRegression || (differing >= 0 && legacyQuality[differing]! < candidateQuality[differing]!))) {
        const report = legacy.generationReport!;
        const updated = { ...report, violations: [...report.violations, {
          code: 'REPAIRED_CANDIDATE_OUTRANKED', severity: 'WARNING' as const, source: 'GENERATION' as const,
          description: `Repaired ${topology.chosen.familyId}/${topology.chosen.variantId} scored ${candidateQuality.join('/')} versus legacy ${legacyQuality.join('/')} (failed sheet ledgers / critical findings / final findings); requested balcony area regression=${balconyRegression}. Legacy retained.`,
          elementIds: [], rank: report.violations.length + 1,
        }] };
        const { result: legacyWithCompliance } = attachCompliance(
          { ...legacy, generationReport: updated, building: { ...legacy.building, metadata: { ...legacy.building.metadata, generationReport: updated } } },
          finalCompliance.attemptCount ?? 1,
        );
        return finalizeWithMep(legacyWithCompliance);
      }
    } catch { /* Keep the reviewable repaired candidate if the legacy attempt fails. */ }
  }
  if (recovery?.skipComplianceGate) return finalResult;
  const measured = finalizeWithMep(finalResult);
  const original = measured.building.metadata.areaAssessment;
  const inventory = original?.parking;
  // Only a newly generated, blocked stilt brief is eligible. Never repair an
  // existing project, switch to utility balconies, or relax a budget.
  if (!recovery?.parkingFrontage && selected && coordinateParking && areaBrief &&
      config.areaMode === 'specified_unit_areas' && config.buildingShape === 'rectangular' &&
      config.structuralLayoutMode === 'PROVISIONAL_EXISTING_PROFILE' &&
      config.units && config.units.length >= 2 && config.units.every(u => u.hasUtilityBalcony === false) &&
      original?.outcome === 'EXACT' && inventory?.cars.required != null && inventory.twoWheelers.required != null &&
      (inventory.cars.shortfall || inventory.twoWheelers.shortfall || inventory.coordination?.status === 'BLOCKED')) {
    const retry = solveMultiSheetApartmentProject(rawConfig, undefined, { ...recovery, parkingFrontage: true, deadlineMs });
    const report = retry.building.metadata.areaAssessment;
    if (report?.outcome === 'EXACT' && report.floors?.length === original.floors?.length &&
        report.floors?.every(f => f.verified) && report.rows.length === original.rows.length &&
        report.parking?.coordination?.status === 'REVIEW_REQUIRED' &&
        // A review status alone can include incomplete manoeuvre trials.
        report.parking.coordination.bays.filter(b => b.gateTrial &&
          (b.reverseEntry === 'LEFT' || b.reverseEntry === 'RIGHT')).length === report.parking.cars.marked &&
        report.parking.cars.required === inventory.cars.required &&
        report.parking.twoWheelers.required === inventory.twoWheelers.required &&
        !crossingEnds(retry.building).size && !apartmentBudgetFailure(report, areaBrief)) return retry;
  }
  return measured;
}
