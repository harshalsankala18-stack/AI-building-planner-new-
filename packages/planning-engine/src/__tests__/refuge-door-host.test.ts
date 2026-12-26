import { expect, it } from 'vitest';
import {
  auditPlanHeights, DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES, Direction, isPhysicalBoundary,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

it('provides physical door hosts on both refuge levels of a 16-storey Cruciform', () => {
  const { building } = solveMultiSheetApartmentProject({
    plotWidthMm: 71000, plotDepthMm: 80000, roadWidthMm: 12000, roadAccessSides: [Direction.North],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    buildingShape: 'cruciform_plus', flatsPerFloor: 4, numTypicalFloors: 16,
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', jurisdiction: 'generic_maharashtra',
    floorToFloorHeightMm: 3150, stiltHeightMm: 3150, interFlatOtsMode: 'compact_ots',
    verticalStackType: 'STILT_PLUS_N', parkingMode: 'STILT_ONLY', areaMode: 'auto_built_up',
    balconyGeometry: 'curved_arc', includeStudyRoom: false,
    siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    units: Array.from({ length: 4 }, (_, i) => ({
      unitIndex: i + 1, bhkType: i < 2 ? '2BHK' : '3BHK', hasUtilityBalcony: true,
      sizingHintSqFt: i < 2 ? 850 : 1250,
    })),
  });
  const floors = building.floors.filter(f => f.id.includes('refuge'));
  expect(floors.map(f => f.level)).toEqual([7, 14]);
  expect(auditPlanHeights(building).errors).toEqual([]);
  for (const floor of floors) {
    const deck = floor.rooms.find(r => r.tags.includes('common:refuge'))!;
    const door = floor.doors.find(d => d.connectsRooms.includes(deck.id))!;
    const host = floor.walls.find(w => w.id === door.wallId)!;
    expect(isPhysicalBoundary(host)).toBe(true);
    expect(host.boundaryRole).toBe('FULL_HEIGHT_WALL');
    expect(host.roomIds).toEqual(expect.arrayContaining([...door.connectsRooms]));
    expect([host.leftRoomId, host.rightRoomId]).toEqual(expect.arrayContaining([...door.connectsRooms]));
    expect(door.height).toBe(2100);
    expect(floor.walls.filter(w => w.roomIds.includes(deck.id) && w.boundaryRole === 'PARAPET').length).toBeGreaterThanOrEqual(3);
    for (const broken of [{boundaryRole: 'OPEN_BOUNDARY' as const}, {heightMm: door.height - 1}]) {
      const badFloor = { ...floor, walls: floor.walls.map(w => w.id === host.id ? { ...w, ...broken } : w) };
      const errors = auditPlanHeights({ ...building, floors: [badFloor] }).errors;
      expect(errors.some(e => e.includes(door.id))).toBe(true);
    }
  }
}, 90000);
