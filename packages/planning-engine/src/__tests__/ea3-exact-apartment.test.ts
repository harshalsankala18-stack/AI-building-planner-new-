import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES,
  auditPlanHeights, Direction, type ApartmentBhkType, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { assessAreas } from '../area-assessment';
import { solveMultiSheetApartmentProject as solve } from '../apartment/multi-sheet-apartment-solver';
import { exactBays, exactFamily } from '../apartment/exact-apartment';
import { generateApartmentOutcome } from '../apartment/generation-outcome';
import { evaluateUDCPRCompliance } from '../validator/udcpr-engine';

function request(target: number, bhkType: ApartmentBhkType = '2BHK', numTypicalFloors = 1): MultiSheetApartmentConfig {
  return {
    areaMode: 'specified_unit_areas', areaContractVersion: 1, projectName: 'EA3 demo', projectId: 'test',
    buildingShape: 'rectangular', plotWidthMm: 48000, plotDepthMm: 54000, roadWidthMm: 12000,
    roadAccessSides: [Direction.North], lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'generic_maharashtra', verticalStackType: 'STILT_PLUS_N', numTypicalFloors,
    parkingMode: 'STILT_ONLY', flatsPerFloor: 1,
    units: [{ unitIndex: 1, bhkType, hasUtilityBalcony: true, targetCarpetSqFt: target }],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 }, interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror', balconyGeometry: 'straight', siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES, terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  };
}

describe('EA.3 measured single apartment', () => {
  const cases: [ApartmentBhkType, number][] = [
    ['1BHK', 450], ['1BHK', 550], ['2BHK', 750], ['2BHK', 800], ['2BHK', 850], ['2BHK', 900],
    ['2BHK', 950], ['3BHK', 1050], ['3BHK', 1250], ['4BHK', 1600], ['4BHK', 1800],
  ];
  it.each(cases)('constructs %s with %i sq ft from the actual boundary', (bhk, target) => {
    const { building, generationReport, schedule, validationReport } = solve(request(target, bhk));
    expect(generationReport?.selectedFamily).toBe(exactFamily);
    expect(validationReport?.isValid).toBe(true);
    expect(building.metadata.heightAudit?.errors).toEqual([]);
    expect(generationReport?.violations.filter(v => v.code === 'BALCONY_TOO_SMALL')).toEqual([]);
    const report = evaluateUDCPRCompliance(building);
    expect(report.rulesChecked.filter(r => r.status === 'VIOLATION').map(r => r.id)).toEqual([]);
    const floor = building.floors.find(f => f.apartmentUnits?.length)!;
    const pts = floor.apartmentUnits![0]!.boundary.points;
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
    // Independent integer calculation from the physical profile. Keep the
    // private partitions, subtract the outdoor strip and half-wall faces.
    const carpet = (w - 115 - 75) * (h - 1800 - 230);
    expect(carpet * 100).toBe(target * 9290304);
    expect(floor.rooms.filter(r => r.type === 'bedroom')).toHaveLength(Number(bhk[0]));
    const assessment = building.metadata.areaAssessment!;
    expect(assessment.status).toBe('EXACT');
    const row = assessment.rows[0]!;
    expect(row.measuredMm2.targetCarpetSqFt).toBe(carpet);
    expect(row.measuredMm2.targetBuiltUpSqFt).toBe(w * h);
    expect(row.breakdown!.usableInteriorMm2! + row.breakdown!.internalPartitionsMm2!).toBe(carpet);
    expect(row.breakdown!.internalPartitionsMm2).toBeGreaterThan(0);
    expect(row.exclusiveOutdoorMm2).toBeGreaterThan(0);
    expect(schedule.flatSchedule[0]!.reraCarpetAreaSqFt).toBe(target);
  });

  it('measures every level, reconciles the common core and repeats deterministically', () => {
    const cfg = request(850, '2BHK', 4);
    const { building, schedule } = solve(cfg);
    const rows = building.metadata.areaAssessment!.rows;
    expect(rows.map(r => r.level)).toEqual([1, 2, 3, 4]);
    for (const row of rows) {
      expect(row.measuredMm2).toEqual({
        targetCarpetSqFt: 78967584, targetBuiltUpSqFt: 98621724, targetSuperBuiltUpSqFt: 147228624,
      });
      expect(row.differencesSqFt.targetCarpetSqFt).toBe(0);
      expect(row.breakdown!.allocatedCommonMm2).toBe(4350 * 11174);
    }
    expect(schedule.totalReraCarpetAreaM2).toBe(315.870336);
    expect(solve(cfg).building.metadata.areaAssessment!.rows).toEqual(rows);
  });

  it('rejects a one-millimetre change to an exterior wall face on only one level', () => {
    const { building } = solve(request(850, '2BHK', 2));
    const floor = building.floors.find(f => f.level === 2)!;
    const wall = floor.walls.find(w => w.wallUse === 'EXTERNAL' && w.unitIds?.length)!;
    Object.assign(wall, { thickness: wall.thickness + 2 });
    const result = assessAreas(building, building.metadata.generationBrief!.areaRequirements!);
    expect(result.status).toBe('BLOCKED');
    expect(result.rows[0]!.status).toBe('EXACT');
    expect(result.rows[1]!.measuredMm2.targetCarpetSqFt).toBeLessThan(78967584);
  });

  it.each(['wall', 'window'])('blocks a missing %s even if the target is unchanged', kind => {
    const { building } = solve(request(850));
    const floor = building.floors.find(f => f.apartmentUnits?.length)!;
    if (kind === 'wall') {
      Object.assign(floor, { walls: floor.walls.filter(w => w.wallUse !== 'INTERNAL_PARTITION') });
    } else {
      const room = floor.rooms.find(r => r.type === 'bedroom')!;
      Object.assign(floor, { windows: floor.windows.filter(w => w.roomId !== room.id) });
    }
    expect(assessAreas(building, building.metadata.generationBrief!.areaRequirements!)).toMatchObject({
      status: 'BLOCKED', outcome: 'NOT_VERIFIED',
    });
  });

  it('keeps door thresholds usable without losing or double-counting carpet', () => {
    const { building } = solve(request(850));
    const floor = building.floors.find(f => f.apartmentUnits?.length)!;
    const wall = floor.walls.find(w => w.wallUse === 'INTERNAL_PARTITION' && w.hasOpening)!;
    Object.assign(wall, { thickness: wall.thickness + 10 });
    const result = assessAreas(building, building.metadata.generationBrief!.areaRequirements!);
    const row = result.rows[0]!;
    expect(row.measuredMm2.targetCarpetSqFt).toBe(78967584);
    expect(row.breakdown!.internalPartitionsMm2).toBeGreaterThan(
      building.metadata.areaAssessment!.rows[0]!.breakdown!.internalPartitionsMm2!);
  });

  it('measures the selected plinth and opening heads relative to each floor, including the roof', () => {
    const cfg = request(850, '2BHK', 2);
    const { building } = solve({ ...cfg, stiltHeightMm: 3000, floorToFloorHeightMm: 3150,
      finishedGroundElevationMm: -475, plinthFloorLevel: 0 });
    const report = building.metadata.heightAudit!;
    expect(report.errors).toEqual([]);
    expect(report.plinthHeightMm).toBe(475);
    expect(report.floors.map(f => f.elevationMm)).toEqual([0, 3000, 6150, 9300]);
    const upper = report.floors[2]!;
    expect(upper.windows.some(w => w.bottomMm === 750 && w.heightMm === 2100 && w.headElevationMm === 9000)).toBe(true);
    expect(upper.doors.every(d => d.heightMm === 2100)).toBe(true);
    expect(report.floors[3]!.parapets.some(p => p.topElevationMm === 10400)).toBe(true);
    expect(report.floors[1]!.parapets.some(p => p.heightMm === 1100)).toBe(true);
  });

  it('does not substitute a site datum or hide conflicting heights', () => {
    const { building } = solve(request(850));
    expect(building.metadata.heightAudit!.plinthHeightMm).toBeNull();
    const floor = building.floors[1]!;
    const window = floor.windows[0]!, door = floor.doors[0]!;
    const guard = floor.walls.find(w => w.boundaryRole === 'PARAPET')!;
    Object.assign(window, { sillHeight: -50 });
    Object.assign(door, { height: 2900 });
    Object.assign(guard, { heightMm: 0 });
    const result = auditPlanHeights(building);
    for (const item of [window, door, guard]) expect(result.errors.some(e => e.includes(item.id))).toBe(true);
  });

  it('does not round fractional square millimetres or label a bounded miss impossible', () => {
    expect(exactBays(850.000001, { x: 0, y: 0, w: 50000, h: 50000 })).toHaveLength(0);
    expect(generateApartmentOutcome(request(851))).toMatchObject({
      status: 'SEARCH_EXHAUSTED', alternativeSearch: 'NOT_RUN',
    });
    expect(generateApartmentOutcome(request(40000))).toMatchObject({ status: 'INFEASIBLE' });
  });
});
