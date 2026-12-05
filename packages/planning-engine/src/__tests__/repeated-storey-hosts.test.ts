import { expect, it } from 'vitest';
import { DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES, Direction } from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

it('clones sixteen storeys with independent hosts, elevations and every refuge level', () => {
  const result = solveMultiSheetApartmentProject({
    plotWidthMm: 46000, plotDepthMm: 40000, roadWidthMm: 12000, roadAccessSides: [Direction.North],
    setbacksMm: { front: 1000, rear: 1000, left: 2000, right: 2000 },
    buildingShape: 'y_shape_triwing', flatsPerFloor: 6, numTypicalFloors: 16,
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', jurisdiction: 'pune_pmc',
    verticalStackType: 'STILT_PLUS_N', parkingMode: 'STILT_ONLY', areaMode: 'auto_built_up',
    includeStudyRoom: false, includeSeparateDining: false, balconyGeometry: 'wave_ribbon',
    siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES, terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    units: Array.from({ length: 6 }, (_, i) => ({ unitIndex: i + 1, bhkType: '2BHK', hasUtilityBalcony: true })),
  });
  const floors = result.building.floors.filter(f => f.floorUse === 'RESIDENTIAL');
  expect(floors).toHaveLength(16);
  expect(floors.filter(f => f.id.includes('refuge'))).toHaveLength(2);
  const roomIds = floors.flatMap(f => f.rooms.map(r => r.id));
  expect(new Set(roomIds).size).toBe(roomIds.length);
  expect(new Set(floors.map(f => f.elevationMm)).size).toBe(16);
  for (const floor of floors) {
    const walls = new Map(floor.walls.map(w => [w.id, w]));
    for (const opening of [...floor.windows, ...floor.doors]) {
      const host = walls.get(opening.wallId)!;
      expect(host).toBeDefined();
      const dx = host.endPoint.x - host.startPoint.x, dy = host.endPoint.y - host.startPoint.y;
      const length = Math.hypot(dx, dy), x = opening.position.x - host.startPoint.x, y = opening.position.y - host.startPoint.y;
      const station = (x * dx + y * dy) / length;
      expect(Math.abs(x * dy - y * dx) / length).toBeLessThan(1e-5);
      expect(station - opening.width / 2).toBeGreaterThanOrEqual(150 - 1e-5);
      expect(station + opening.width / 2).toBeLessThanOrEqual(length - 150 + 1e-5);
    }
  }
  expect(floors[0]!.rooms).not.toBe(floors[1]!.rooms);
});
