import { normalizeAreaConfig, validateAndNormalizeParcel } from '@ai-floor-planner/core';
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
  const floorToFloorHeightMm = data.typicalFloorHeightMm ?? 3150;
  if (!Number.isSafeInteger(floorToFloorHeightMm) || floorToFloorHeightMm <= 0) throw new Error('Enter a positive residential storey height in millimetres.');
  const individual = data.areaMode === 'specified_unit_areas';
  if (individual && data.apartmentTargets?.length !== data.flatsPerFloor) throw new Error('Enter targets for every apartment.');
  const units = data.bhkMix.flatMap(group => Array.from({ length: group.count }, () => ({
    unitIndex: 0, bhkType: group.unitType, targetCarpetSqFt: group.carpetAreaSqFt, hasUtilityBalcony: data.includeUtilityBalcony ?? true,
  }))).map((unit, index) => ({
    ...unit,
    ...(individual ? { targetCarpetSqFt: undefined, ...data.apartmentTargets![index] } :
      data.areaMode === 'custom_rera' ? { targetCarpetSqFt: data.customAreaConfig?.targetCarpetAreaSqft } :
      data.areaContractVersion ? { sizingHintSqFt: unit.targetCarpetSqFt, targetCarpetSqFt: undefined } : {}),
    unitIndex: index + 1,
  }));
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
  const coordinateStilt = data.coordinateStilt && (individual || data.areaMode==='custom_rera') &&
    data.flatsPerFloor>=2 && data.flatsPerFloor<=4 && buildingShape==='rectangular' &&
    data.roadFacing==='North' && verticalStackType==='STILT_PLUS_N' && parkingMode==='STILT_ONLY' &&
    (!parkingConfig || (parkingConfig.systemType==='standard_stilt' && !parkingConfig.includeRotaryTower));
  if (data.coordinateStilt && !coordinateStilt) {
    throw new Error('Stilt coordination requires 2–4 flats with carpet targets, a rectangular north-access plot and conventional stilt-only parking.');
  }
  const stiltHeightMm = coordinateStilt ? data.structuralStiltHeightMm ?? 3150 :
    parkingConfig?.clearParkingHeightMm ?? (parkingMode === 'MECHANICAL_STACK' ? 4500 : 3150);
  if(coordinateStilt && (!Number.isSafeInteger(stiltHeightMm)||stiltHeightMm<=0)) {
    throw new Error('Enter a positive stilt floor-to-floor height in millimetres.');
  }

  // The wizard summary itself mentions lifts, OTS and balconies. Replaying
  // that text as custom placement instructions disables measured plates.
  // Keep appended clauses, manual edits and imported briefs intact.
  const aiPrompt = (individual || data.areaMode === 'custom_rera') &&
    data.generatedSummary && data.aiPrompt.startsWith(data.generatedSummary)
    ? data.aiPrompt.slice(data.generatedSummary.length).trim() : data.aiPrompt;
  const validatedParcel = data.parcel ? validateAndNormalizeParcel(data.parcel) : undefined;
  if (validatedParcel && !validatedParcel.valid) {
    throw new Error(validatedParcel.issues[0]?.message ?? 'The submitted plot boundary is invalid.');
  }
  const plotAreaSqm = validatedParcel?.parcel?.netParcelAreaM2 ?? data.plotWidthM * data.plotDepthM;
  return normalizeAreaConfig({
    areaContractVersion: data.areaContractVersion,
    efficiency: data.areaMode === 'custom_rera' || individual ? data.efficiency : undefined,
    structuralLayoutMode: coordinateStilt ? 'PROVISIONAL_EXISTING_PROFILE' : 'DEFERRED',
    architectureOptions: { liftSystem: 'UNSPECIFIED' },
    regulatoryContext: { parkingFactorCategory:data.parkingFactorCategory, authorityType: data.authorityType, congestionZone: data.congestionZone, roadWidthM: data.roadWidthM, plotAreaSqm, numFloors: data.floorsCount + (data.hasStiltParking ? 1 : 0) + (hasBasement ? Math.max(1, Math.min(2, parkingConfig?.basementLevels ?? 1)) : 0), stiltParkingEnabled: data.hasStiltParking, buildingUsage: 'RESIDENTIAL_APARTMENT' },
    ...(data.parcel ? { parcel: data.parcel } : {}),
    projectId: crypto.randomUUID(), projectName: data.projectName.trim(), aiPrompt, referenceImage: data.referenceImage,
    buildingShape,
    buildingMassingShape,
    ...(buildingShape==='curved_arc' && (data.areaMode ?? 'auto_built_up')==='auto_built_up' && import.meta.env.VITE_NATIVE_CRESCENT==='1'
      ? {crescentVersion:1 as const} : {}),
    plotWidthMm: site.plotWidthMm, plotDepthMm: site.plotDepthMm, roadWidthMm: mm(data.roadWidthM),
    roadAccessSides: [facing[data.roadFacing]],
    setbacksMm: site.setbacksMm,
    flatsPerFloor: data.flatsPerFloor as 1 | 2 | 3 | 4 | 5 | 6, units, numTypicalFloors: data.floorsCount,
    floorToFloorHeightMm, stiltHeightMm, basementHeightMm: 3300,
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
    ...(data.sizingStrategy ? { sizingStrategy: data.sizingStrategy } : {}),
    ...(data.sizingTolerancePct !== undefined ? { sizingTolerancePct: data.sizingTolerancePct } : {}),
    ...(data.spaceUsePreference ? { spaceUsePreference: data.spaceUsePreference } : {}),
    ...(data.areaMode === 'custom_rera' && data.customAreaConfig ? { customAreaConfig: data.customAreaConfig } : {}),
    ...(data.areaMode === 'custom_rera' && data.customAreaConfig?.targetCarpetAreaSqft
      ? { targetAreaSqFt: data.customAreaConfig.targetCarpetAreaSqft, areaTargetScope: 'PER_APARTMENT_CARPET' as const }
      : {}),
    cornerWindowStyle: data.cornerWindowStyle ?? 'none',
    cornerWindowRoomPriority: data.cornerWindowRoomPriority ?? 'bedrooms_first',
    ...(data.archetypeId ? { archetypeId: data.archetypeId } : {}),
    ...(data.staircaseStyleId ? { staircaseStyleId: data.staircaseStyleId } : {}),
    ...(data.structuralPreferences ? { structuralPreferences: data.structuralPreferences } : {}),
  });
}
