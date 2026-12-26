import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  evaluatePlotShapeFeasibility,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { executeAuditedPlanningPipeline } from '../index';

const S_SHAPE_AUDIT_CONFIG: MultiSheetApartmentConfig = {
  projectName: 'S-Shape Serpentine 48x54 Audit',
  plotWidthMm: 48000,
  plotDepthMm: 54000,
  roadWidthMm: 12000,
  roadAccessSides: [Direction.North],
  setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
  numTypicalFloors: 4,
  verticalStackType: 'STILT_PLUS_N',
  parkingMode: 'STILT_ONLY',
  lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  jurisdiction: 'generic_maharashtra',
  flatsPerFloor: 4,
  buildingShape: 's_shape_serpentine',
  areaMode: 'auto_built_up',
  units: [
    { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
    { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
    { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
    { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
  ],
  siteAmenities: DEFAULT_SITE_AMENITIES,
  stiltAmenities: DEFAULT_STILT_AMENITIES,
  terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  includeStudyRoom: false,
  includeSeparateDining: false,
  interFlatOtsMode: 'none',
  flatOrientationMode: 'opposite_mirror',
  balconyGeometry: 'straight',
};

describe('Phase 2 — S-shape mergedRoom feasibility & triangle enlargement', () => {
  it('generates a feasible 48x54 S-shape layout without throwing mergedRoom area invariant error', async () => {
    const feasibility = evaluatePlotShapeFeasibility(S_SHAPE_AUDIT_CONFIG);
    expect(feasibility.feasible).toBe(true);

    const res = await executeAuditedPlanningPipeline(S_SHAPE_AUDIT_CONFIG);
    const residential = res.building.floors.find(
      (f) => f.floorUse === 'RESIDENTIAL' || Boolean(f.apartmentUnits?.length),
    );
    expect(residential).toBeDefined();
    expect(residential!.apartmentUnits?.length).toBe(4);
    expect(residential!.boundary.points.length).toBeGreaterThan(8);
  }, 30_000);

  it('rejects insufficient S-shape site with actionable dimension feedback and suggested fixes', () => {
    const smallS: MultiSheetApartmentConfig = {
      ...S_SHAPE_AUDIT_CONFIG,
      plotWidthMm: 22000,
      plotDepthMm: 26000,
    };
    const res = evaluatePlotShapeFeasibility(smallS);
    expect(res.feasible).toBe(false);
    expect(res.reason.length).toBeGreaterThan(10);
    expect(res.mathBreakdown.requiredWidthM).toBeGreaterThan(0);
    expect(res.suggestedFixes?.length ?? 0).toBeGreaterThan(0);
    for (const fix of res.suggestedFixes ?? []) {
      expect(evaluatePlotShapeFeasibility({ ...smallS, ...fix }).feasible).toBe(true);
    }
  });

  it('rejects small 30x40 triangle and returns enlargement advice that genuinely resolves the inradius constraint through generation', async () => {
    const smallTriangle: MultiSheetApartmentConfig = {
      ...S_SHAPE_AUDIT_CONFIG,
      plotWidthMm: 30000,
      plotDepthMm: 40000,
      buildingShape: 'triangle_wedge',
    };
    const res = evaluatePlotShapeFeasibility(smallTriangle);
    expect(res.feasible).toBe(false);
    expect(res.suggestedFixes?.length ?? 0).toBeGreaterThan(0);
    for (const fix of res.suggestedFixes ?? []) {
      const retried = evaluatePlotShapeFeasibility({
        ...smallTriangle,
        ...fix,
      });
      expect(retried.feasible).toBe(true);
    }
    const enlargeFix = res.suggestedFixes.find((f) => f.buildingShape === 'triangle_wedge') ?? res.suggestedFixes[0]!;
    const enlarged = await executeAuditedPlanningPipeline({
      ...smallTriangle,
      ...enlargeFix,
    });
    const resFloor = enlarged.building.floors.find(
      (f) => f.floorUse === 'RESIDENTIAL' || Boolean(f.apartmentUnits?.length),
    );
    expect(resFloor?.apartmentUnits?.length).toBe(4);
  }, 30_000);
});
