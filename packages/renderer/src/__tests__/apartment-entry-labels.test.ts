import { describe, expect, it } from 'vitest';
import {
  addDoor, addWall, createBuilding, createRoom, DoorType, RoomType, WallType,
  type Building, type ReraAreaStatement,
} from '@ai-floor-planner/core';
import { renderFloor } from '../svg-renderer';

function floorWithEntry(level: number): Building {
  let building = createBuilding({ projectId: 'badges', name: 'Test', site: { plotWidth: 10000, plotDepth: 10000 }, floors: [{ buildingId: '', level }] });
  const floorId = building.floors[0]!.id;
  const hall = createRoom({ floorId, type: RoomType.Corridor, x: 0, y: 0, width: 5000, height: 1500 });
  const unitId = 'wing_3_flat_02';
  const entry = { ...createRoom({ floorId, type: RoomType.Foyer, x: 0, y: 1500, width: 5000, height: 3000 }), unitId };
  building = addWall(building, floorId, { floorId, startPoint: { x: 0, y: 1500 }, endPoint: { x: 5000, y: 1500 }, type: WallType.External });
  building = addDoor(building, floorId, { floorId, wallId: building.floors[0]!.walls[0]!.id, position: { x: 1500, y: 1500 }, width: 900, height: 2100,
    type: DoorType.Single, connectsRooms: [hall.id, entry.id] });
  return { ...building, floors: [{ ...building.floors[0]!, rooms: [hall, entry],
    apartmentUnits: [{ id: unitId, unitIndex: 2, unitType: '2BHK', boundary: entry.boundary }] }] };
}

function badge(building: Building) {
  const svg = renderFloor(building.floors[0]!, building, { scale: 0.1, offsetX: 100, offsetY: 100 }, 1000, 800);
  return svg.match(/<g class="flat-entry-badge".*?<text[^>]*>(.*?)<\/text>/)?.[1];
}

describe('entry badges', () => {
  it.each([[0, 'G02'], [1, '102'], [2, '202'], [12, '1202']] as const)('uses index and level %i, not digits in a shared ID', (level, expected) => {
    expect(badge(floorWithEntry(level))).toBe(expected);
  });
  it('uses the scheduled number for this floor and escapes its label', () => {
    const building = floorWithEntry(2);
    const flat = { unitId: 'wing_3_flat_02', floorId: building.floors[0]!.id, flatNumber: 'A&B' };
    const reraAreaStatement = { flats: [{ ...flat, floorId: 'other', flatNumber: '101' }, flat] } as unknown as ReraAreaStatement;
    expect(badge({ ...building, metadata: { ...building.metadata, reraAreaStatement } })).toBe('A&amp;B');
  });
});
