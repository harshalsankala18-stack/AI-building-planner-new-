import { resolveIntakePlot } from './intake-plot';
import {
  Direction, DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES,
  mapBuildingShapeToMassingShape,
  type BuildingShape,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import type { ProjectSetupWizardData } from '../components/argon/ProjectSetupWizard';

/** One conversion at the UI boundary; the solver contract is always millimetres. */
export function createArgonRequest(data: ProjectSetupWizardData): MultiSheetApartmentConfig {
  const mm = (value: number) => Math.round(value * 1000);
  if (![1, 2, 3, 4, 5, 6].includes(data.flatsPerFloor)) throw new Error('Choose between 1 and 6 flats per floor.');
  const site = resolveIntakePlot(data);
  if (site.envelope.w <= 0 || site.envelope.h <= 0) throw new Error('Setbacks leave no buildable footprint.');
  const units = data.bhkMix.flatMap(group => Array.from({ length: group.count }, () => ({
    unitIndex: 0, bhkType: group.unitType, targetCarpetSqFt: group.carpetAreaSqFt, hasUtilityBalcony: true,
  }))).map((unit, index) => ({ ...unit, unitIndex: index + 1 }));
  if (units.length !== data.flatsPerFloor) throw new Error('The BHK mix must equal the selected flats per floor.');
  const facing = { North: Direction.North, East: Direction.East, South: Direction.South, West: Direction.West };
  const buildingShape: BuildingShape = data.buildingShape ?? 'rectangular';
  const buildingMassingShape = mapBuildingShapeToMassingShape(buildingShape);
  const parkingConfig = data.parkingConfig ?? data.siteConfig?.parkingConfig;
  const hasBasement = (parkingConfig?.basementLevels ?? 0) > 0 || parkingConfig?.systemType === 'underground_basement';
  const verticalStackType = hasBasement
    ? 'BASEMENT_STILT_PLUS_N'
    : data.hasStiltParking
      ? 'STILT_PLUS_N'
      : 'G_PLUS_N';
  const parkingMode =
    parkingConfig?.systemType === 'hydraulic_stack' || parkingConfig?.systemType === 'puzzle_lift_slide'
      ? 'MECHANICAL_STACK'
      : data.hasStiltParking
        ? 'STILT_ONLY'
        : 'STILT_AND_SURFACE';
  const stiltHeightMm =
    parkingConfig?.clearParkingHeightMm ?? (parkingMode === 'MECHANICAL_STACK' ? 4500 : 3150);

  return {
    structuralLayoutMode: 'DEFERRED',
    architectureOptions: { liftSystem: 'UNSPECIFIED' },
    regulatoryContext: { authorityType: data.authorityType, congestionZone: data.congestionZone, roadWidthM: data.roadWidthM, plotAreaSqm: data.plotWidthM * data.plotDepthM, numFloors: data.floorsCount + (data.hasStiltParking ? 1 : 0), stiltParkingEnabled: data.hasStiltParking, buildingUsage: 'RESIDENTIAL_APARTMENT' },
    projectId: crypto.randomUUID(), projectName: data.projectName.trim(), aiPrompt: data.aiPrompt, referenceImage: data.referenceImage,
    buildingShape,
    buildingMassingShape,
    plotWidthMm: site.plotWidthMm, plotDepthMm: site.plotDepthMm, roadWidthMm: mm(data.roadWidthM),
    roadAccessSides: [facing[data.roadFacing]],
    setbacksMm: site.setbacksMm,
    flatsPerFloor: data.flatsPerFloor as 1 | 2 | 3 | 4 | 5 | 6, units, numTypicalFloors: data.floorsCount,
    floorToFloorHeightMm: 3150, stiltHeightMm, basementHeightMm: 3300,
    verticalStackType,
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', jurisdiction: 'generic_maharashtra',
    siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: { ...DEFAULT_STILT_AMENITIES, societyOffice: false, fitnessGymnasium: false, multipurposeHall: false },
    terraceAmenities: DEFAULT_TERRACE_AMENITIES, parkingMode,
    ...(data.buildingStyleId ? { buildingStyleId: data.buildingStyleId } : {}),
    ...(data.siteConfig ? { siteConfig: data.siteConfig } : {}),
    ...(parkingConfig ? { parkingConfig } : {}),
    interFlatOtsMode: data.interFlatOtsMode ?? 'compact_ots',
    flatOrientationMode: data.flatOrientationMode ?? 'opposite_mirror',
    balconyGeometry: data.balconyGeometry ?? 'straight',
    includeStudyRoom: data.includeStudyRoom ?? false,
    includeSeparateDining: data.includeSeparateDining,
    includeWindowChajjas: data.includeWindowChajjas ?? true,
    staggeredBalconies: data.staggeredBalconies ?? false,
    areaMode: data.areaMode ?? 'auto_built_up',
    ...(data.customAreaConfig ? { customAreaConfig: data.customAreaConfig } : {}),
    ...(data.areaMode === 'custom_rera' && data.customAreaConfig?.targetCarpetAreaSqft
      ? { targetAreaSqFt: data.customAreaConfig.targetCarpetAreaSqft, areaTargetScope: 'PER_APARTMENT_CARPET' as const }
      : {}),
    cornerWindowStyle: data.cornerWindowStyle ?? 'none',
    cornerWindowRoomPriority: data.cornerWindowRoomPriority ?? 'bedrooms_first',
    ...(data.archetypeId ? { archetypeId: data.archetypeId } : {}),
    ...(data.staircaseStyleId ? { staircaseStyleId: data.staircaseStyleId } : {}),
  };
}
