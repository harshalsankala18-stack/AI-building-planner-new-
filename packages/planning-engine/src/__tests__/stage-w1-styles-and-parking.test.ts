import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SOCIETY_AMENITIES,
  INDIAN_BUILDING_STYLES,
  getIndianBuildingStyleById,
  indianStyleToFacadeConfig,
} from '@ai-floor-planner/core';
import {
  computeParkingEngineeringSummary,
  solveMultiSheetApartmentProject,
} from '../index';

describe('Stage W1: 24 Indian Metro Styles, Society Amenities & Parking Engineering', () => {
  it('provides 24 distinct building styles across Mumbai, Pune, Delhi NCR & Bengaluru', () => {
    expect(INDIAN_BUILDING_STYLES).toHaveLength(24);
    const ids = new Set(INDIAN_BUILDING_STYLES.map((s) => s.id));
    expect(ids.size).toBe(24);

    for (const city of ['mumbai', 'pune', 'delhi', 'bengaluru'] as const) {
      const cityStyles = INDIAN_BUILDING_STYLES.filter((s) => s.city === city);
      expect(cityStyles).toHaveLength(6);
    }

    const worli = getIndianBuildingStyleById('mumbai_worli_sky_tower')!;
    const facade = indianStyleToFacadeConfig(worli);
    expect(facade.buildingStyleId).toBe('mumbai_worli_sky_tower');
    expect(facade.primaryWallColor).toBe(worli.primaryColor);
    expect(facade.showFacadeLouvers).toBe(true);
  });

  it('computes statutory parking heights, 1:8 ramp run, hydraulic ECS & rotary setback', () => {
    const hydraulic = computeParkingEngineeringSummary({
      systemType: 'hydraulic_stack',
      parkingConfig: { stackLevels: 2 },
      totalResidentialUnits: 16,
    });
    expect(hydraulic.clearParkingHeightMm).toBeGreaterThanOrEqual(4500);
    expect(hydraulic.ecsMultiplier).toBe(2);

    const hydraulic3 = computeParkingEngineeringSummary({
      systemType: 'hydraulic_stack',
      parkingConfig: { stackLevels: 3 },
      totalResidentialUnits: 24,
    });
    expect(hydraulic3.clearParkingHeightMm).toBeGreaterThanOrEqual(5800);
    expect(hydraulic3.ecsMultiplier).toBe(3);

    const basement = computeParkingEngineeringSummary({
      systemType: 'underground_basement',
      parkingConfig: { basementLevels: 2 },
      totalResidentialUnits: 24,
      basementHeightMm: 3300,
    });
    expect(basement.basementLevels).toBe(2);
    expect(basement.rampSlopeRatio).toBe(8);
    expect(basement.rampRunLengthMm).toBe(3300 * 8);

    const rotary = computeParkingEngineeringSummary({
      systemType: 'rotary_tower',
      parkingConfig: { includeRotaryTower: true },
      totalResidentialUnits: 16,
    });
    expect(rotary.rotarySetbackMm).toBeGreaterThanOrEqual(1500);
    expect(rotary.rotaryBonusEcs).toBe(12);
  });

  it('synthesizes B1 & B2 negative-elevation BASEMENT floors with 1:8 ramp and zero planar delta', () => {
    const res = solveMultiSheetApartmentProject({
      projectName: 'W1 Basement Verification',
      plotWidthMm: 30000,
      plotDepthMm: 38000,
      roadWidthMm: 12000,
      roadAccessSides: ['north' as any],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'BASEMENT_STILT_PLUS_N',
      numTypicalFloors: 3,
      flatsPerFloor: 4,
      buildingStyleId: 'mumbai_worli_sky_tower',
      siteConfig: {
        buildingStyleId: 'mumbai_worli_sky_tower',
        developmentType: 'gated_society',
        societyAmenities: DEFAULT_SOCIETY_AMENITIES,
        parkingConfig: {
          systemType: 'underground_basement',
          basementLevels: 2,
          rampSlopeRatio: 8,
          clearParkingHeightMm: 3300,
        },
      },
      siteAmenities: {
        securityCabin: true,
        landscapeGardenRos: true,
        childrenPlayTotLot: true,
        seniorCitizenSitout: true,
        transformerDgYard: true,
        ugwtPumpRoom: true,
        stpPlant: true,
        owcWasteYard: true,
        rainwaterHarvestingPits: true,
        evChargingBays: true,
      },
      stiltAmenities: {
        grandEntranceLobby: true,
        societyOffice: true,
        fitnessGymnasium: true,
        multipurposeHall: true,
        meterBmsRoom: true,
        driverStaffToilet: true,
      },
      terraceAmenities: {
        stairMumtyHeadroom: true,
        liftMachineRoom: true,
        overheadWaterTank: true,
        solarPvArray: true,
        terraceYogaDeck: true,
      },
      parkingMode: 'STILT_ONLY',
    });

    const basements = res.building.floors.filter((f) => f.floorUse === 'BASEMENT');
    expect(basements).toHaveLength(2);
    const b1 = basements.find((f) => f.level === -1)!;
    const b2 = basements.find((f) => f.level === -2)!;
    expect(b1.elevationMm).toBeLessThan(0);
    expect(b2.elevationMm).toBeLessThan(b1.elevationMm!);
    expect(b1.rooms.some((r) => r.tags?.includes('ramp:1_in_8'))).toBe(true);

    const resFloor1 = res.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' && f.level === 1)!;
    expect(resFloor1.elevationMm).toBeGreaterThanOrEqual(3000);

    expect(res.building.metadata?.buildingStyleId).toBe('mumbai_worli_sky_tower');
    expect(res.building.metadata?.siteConfig?.developmentType).toBe('gated_society');
    expect(res.building.metadata?.exteriorFacadeConfig?.buildingStyleId).toBe('mumbai_worli_sky_tower');
    expect(res.schedule.overallDeltaMm2).toBeLessThan(0.01);
  });

  it('applies hydraulic stack >=4500mm clear stilt height and style biases cleanly', () => {
    const res = solveMultiSheetApartmentProject({
      projectName: 'W1 Pune Hydraulic Verification',
      plotWidthMm: 28000,
      plotDepthMm: 36000,
      roadWidthMm: 12000,
      roadAccessSides: ['north' as any],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 3,
      flatsPerFloor: 4,
      buildingStyleId: 'pune_baner_rotated_trays',
      parkingConfig: {
        systemType: 'hydraulic_stack',
        basementLevels: 0,
        stackLevels: 2,
      },
      siteAmenities: {
        securityCabin: true,
        landscapeGardenRos: true,
        childrenPlayTotLot: true,
        seniorCitizenSitout: true,
        transformerDgYard: true,
        ugwtPumpRoom: true,
        stpPlant: true,
        owcWasteYard: true,
        rainwaterHarvestingPits: true,
        evChargingBays: true,
      },
      stiltAmenities: {
        grandEntranceLobby: true,
        societyOffice: false,
        fitnessGymnasium: false,
        multipurposeHall: false,
        meterBmsRoom: true,
        driverStaffToilet: true,
      },
      terraceAmenities: {
        stairMumtyHeadroom: true,
        liftMachineRoom: true,
        overheadWaterTank: true,
        solarPvArray: true,
        terraceYogaDeck: true,
      },
      parkingMode: 'MECHANICAL_STACK',
    });

    const stilt = res.building.floors.find((f) => f.floorUse === 'STILT_PARKING')!;
    expect(stilt.floorHeight).toBeGreaterThanOrEqual(4500);
    expect(res.building.metadata?.buildingStyleId).toBe('pune_baner_rotated_trays');
  });
});
