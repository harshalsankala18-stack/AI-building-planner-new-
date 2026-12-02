import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
} from '@ai-floor-planner/core';
import {
  clampLoadingPct,
  computeReraAreaStatement,
  convertReraMetricsFromBuiltUp,
  convertReraMetricsFromCarpet,
  convertReraMetricsFromSuperBuiltUp,
  deriveCustomAreaProgram,
} from '../rera-area-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

describe('Stage V1: RERA Custom Area Engine & Statement', () => {
  it('performs bidirectional Carpet <-> Built-Up <-> Super Built-Up conversion with clamped loading %', () => {
    expect(clampLoadingPct(12)).toBe(18);
    expect(clampLoadingPct(60)).toBe(45);
    expect(clampLoadingPct(28)).toBe(28);

    const fromCarpet = convertReraMetricsFromCarpet(1000, 28);
    expect(fromCarpet.targetCarpetAreaSqft).toBe(1000);
    expect(fromCarpet.targetBuiltUpSqft).toBe(1120);
    expect(fromCarpet.targetSuperBuiltUpSqft).toBe(1280);

    const fromBuiltUp = convertReraMetricsFromBuiltUp(1120, 28);
    expect(fromBuiltUp.targetCarpetAreaSqft).toBe(1000);

    const fromSba = convertReraMetricsFromSuperBuiltUp(1280, 28);
    expect(fromSba.targetCarpetAreaSqft).toBe(1000);
  });

  it('flags oversized FSI and setback envelope violations in deriveCustomAreaProgram', () => {
    const feasible = deriveCustomAreaProgram({
      plotWidthMm: 30000,
      plotDepthMm: 40000,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      flatsPerFloor: 4,
      numTypicalFloors: 4,
      customAreaConfig: {
        targetCarpetAreaSqft: 900,
        loadingFactorPct: 28,
        permissibleFsi: 2.5,
        maxGroundCoveragePct: 50,
      },
    });
    expect(feasible.fitsFsi).toBe(true);
    expect(feasible.withinPermissibleEnvelope).toBe(true);
    expect(feasible.warnings.length).toBe(0);

    const oversized = deriveCustomAreaProgram({
      plotWidthMm: 18000,
      plotDepthMm: 22000,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      flatsPerFloor: 4,
      numTypicalFloors: 8,
      customAreaConfig: {
        targetCarpetAreaSqft: 1400,
        loadingFactorPct: 30,
        permissibleFsi: 1.5,
        maxGroundCoveragePct: 40,
      },
    });
    expect(oversized.fitsFsi).toBe(false);
    expect(oversized.warnings.length).toBeGreaterThan(0);
  });

  it('embeds accurate RERA Area Statement into custom_rera apartment generation', () => {
    const res = solveMultiSheetApartmentProject({
      projectId: 'stage_v1_rera_test',
      projectName: 'RERA Custom Test',
      plotWidthMm: 30000,
      plotDepthMm: 40000,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.North],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 4,
      flatsPerFloor: 4,
      units: [
        { unitIndex: 1, bhkType: '2BHK', targetCarpetSqFt: 1050, hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', targetCarpetSqFt: 1050, hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', targetCarpetSqFt: 1050, hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', targetCarpetSqFt: 1050, hasUtilityBalcony: true },
      ],
      areaMode: 'custom_rera',
      customAreaConfig: {
        targetCarpetAreaSqft: 1050,
        loadingFactorPct: 28,
        permissibleFsi: 2.5,
        maxGroundCoveragePct: 50,
      },
      cornerWindowStyle: 'wrap_around_90',
      cornerWindowRoomPriority: 'bedrooms_first',
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      parkingMode: 'STILT_ONLY',
    });

    const stmt = res.building.metadata.reraAreaStatement ?? computeReraAreaStatement(res.building);
    expect(stmt.flats.length).toBeGreaterThanOrEqual(4);
    expect(stmt.totalReraCarpetSqft).toBeGreaterThan(0);
    expect(stmt.totalBuiltUpSqft).toBeGreaterThan(stmt.totalReraCarpetSqft);
    expect(stmt.totalSuperBuiltUpSqft).toBeGreaterThan(stmt.totalBuiltUpSqft);
    for (const flat of stmt.flats) {
      expect(flat.reraCarpetSqft).toBeLessThan(flat.builtUpSqft);
      expect(flat.builtUpSqft).toBeLessThan(flat.superBuiltUpSqft);
    }
    expect(res.building.metadata.cornerWindowConfig?.style).toBe('wrap_around_90');
  });
});
