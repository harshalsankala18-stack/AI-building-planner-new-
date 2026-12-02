import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '@ai-floor-planner/planning-engine';
import { canonicalToDxf } from '@ai-floor-planner/interop/dxf';
import { canonicalToPascal } from '@ai-floor-planner/interop/pascal';
import { synthesizeCanonicalBuilding } from '../apartment/canonical-synthesizer';

describe('Stage V1: Corner Window Synthesis & Structural Column Setback', () => {
  const buildApartment = (style: 'wrap_around_90' | 'curved_corner') => {
    const res = solveMultiSheetApartmentProject({
      projectId: `stage_v1_${style}`,
      projectName: `Stage V1 ${style}`,
      plotWidthMm: 30000,
      plotDepthMm: 40000,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.North],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 4,
      flatsPerFloor: 4,
      units: [
        { unitIndex: 1, bhkType: '2BHK', targetCarpetSqFt: 950, hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', targetCarpetSqFt: 950, hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', targetCarpetSqFt: 950, hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', targetCarpetSqFt: 950, hasUtilityBalcony: true },
      ],
      cornerWindowStyle: style,
      cornerWindowRoomPriority: 'bedrooms_first',
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      parkingMode: 'STILT_ONLY',
    });
    return synthesizeCanonicalBuilding(res.building);
  };

  it('synthesizes wrap_around_90 corner windows in bedrooms with zero blocking corner columns', () => {
    const building = buildApartment('wrap_around_90');
    const resFloor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const cornerWins = resFloor.windows.filter(w => w.kind === 'corner_window');
    expect(cornerWins.length).toBeGreaterThanOrEqual(2);

    for (const cw of cornerWins) {
      expect(cw.cornerStyle).toBe('wrap_around_90');
      expect(cw.cornerPoint).toBeDefined();
      expect(cw.legAMm ?? 0).toBeGreaterThanOrEqual(1200);
      expect(cw.legBMm ?? 0).toBeGreaterThanOrEqual(1200);
      for (const col of resFloor.columns) {
        const dist = Math.hypot(col.position.x - cw.cornerPoint!.x, col.position.y - cw.cornerPoint!.y);
        expect(dist).toBeGreaterThanOrEqual(650);
      }
    }

    const dxf = canonicalToDxf(building, resFloor.id);
    expect(dxf.layerNames).toContain('A-GLAZ');
    expect(dxf.dxfText).toContain('A-GLAZ');

    const pascal = canonicalToPascal(building);
    const pascalWins = Object.values(pascal.scene.nodes).filter((n: any) => n.type === 'window');
    expect(pascalWins.some((n: any) => n.metadata?.kind === 'corner_window')).toBe(true);
  });

  it('synthesizes curved_corner windows with valid arc curveRadiusMm', () => {
    const building = buildApartment('curved_corner');
    const resFloor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const cornerWins = resFloor.windows.filter(w => w.kind === 'corner_window');
    expect(cornerWins.length).toBeGreaterThanOrEqual(2);
    for (const cw of cornerWins) {
      expect(cw.cornerStyle).toBe('curved_corner');
      expect(cw.curveRadiusMm ?? 0).toBeGreaterThanOrEqual(600);
    }
  });
});
