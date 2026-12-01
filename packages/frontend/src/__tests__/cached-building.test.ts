import { describe, expect, it } from 'vitest';
import {
  createBuilding,
  createDoor,
  createRoom,
  createWall,
  createWindow,
  DoorType,
  RoomType,
  WallType,
  WindowType,
  withArchitecturalElements,
  architecturalModelErrors,
} from '@ai-floor-planner/core';
import { readCachedBuilding } from '../services/cached-building';

describe('terrace local-cache reload recovery', () => {
  it('strips invalid roof OPEN_BOUNDARY door leaves and PARAPET windows while keeping mumty doors intact', () => {
    const base = createBuilding({
      projectId: 'terrace-cache-test',
      name: 'Terrace Cache Building',
      site: { plotWidth: 15_000, plotDepth: 15_000 },
      floors: [{ buildingId: 'terrace-cache-test', level: 2, name: 'TERRACE_PLAN', floorHeight: 3000 }],
    });
    const fl = base.floors[0]!;
    const mumty = createRoom({ floorId: fl.id, type: RoomType.Staircase, name: 'Mumty', x: 0, y: 0, width: 3000, height: 3000 });
    const deck = createRoom({ floorId: fl.id, type: RoomType.Terrace, name: 'Open Terrace', x: 3000, y: 0, width: 6000, height: 6000 });
    const fullWall = {
      ...createWall({ floorId: fl.id, startPoint: { x: 3000, y: 0 }, endPoint: { x: 3000, y: 3000 }, type: WallType.Internal, thickness: 230 }),
      boundaryRole: 'FULL_HEIGHT_WALL' as const,
    };
    const openWall = {
      ...createWall({ floorId: fl.id, startPoint: { x: 3000, y: 3000 }, endPoint: { x: 9000, y: 3000 }, type: WallType.Internal, thickness: 115 }),
      boundaryRole: 'OPEN_BOUNDARY' as const,
      heightMm: 0,
    };
    const parapetWall = {
      ...createWall({ floorId: fl.id, startPoint: { x: 9000, y: 0 }, endPoint: { x: 9000, y: 6000 }, type: WallType.External, thickness: 115 }),
      boundaryRole: 'PARAPET' as const,
      heightMm: 1100,
    };

    const mumtyDoor = createDoor({
      floorId: fl.id,
      wallId: fullWall.id,
      position: { x: 3000, y: 1500 },
      width: 1050,
      height: 2100,
      type: DoorType.Single,
      connectsRooms: [mumty.id, deck.id],
    });
    const invalidOpenDoor = createDoor({
      floorId: fl.id,
      wallId: openWall.id,
      position: { x: 5000, y: 3000 },
      width: 900,
      height: 2100,
      type: DoorType.Single,
      connectsRooms: [deck.id, mumty.id],
    });
    const invalidParapetWindow = createWindow({
      floorId: fl.id,
      wallId: parapetWall.id,
      position: { x: 9000, y: 2500 },
      width: 1200,
      height: 1200,
      sillHeight: 900,
      type: WindowType.Casement,
      roomId: deck.id,
    });

    const broken = withArchitecturalElements({
      ...base,
      floors: [{
        ...fl,
        floorUse: 'ROOF',
        rooms: [mumty, deck],
        walls: [fullWall, openWall, parapetWall],
        doors: [mumtyDoor, invalidOpenDoor],
        windows: [invalidParapetWindow],
      }],
    });

    expect(architecturalModelErrors(broken).length).toBeGreaterThan(0);

    const repaired = readCachedBuilding(broken);
    expect(architecturalModelErrors(repaired)).toEqual([]);
    expect(repaired.floors[0]!.doors).toHaveLength(1);
    expect(repaired.floors[0]!.doors[0]!.id).toBe(mumtyDoor.id);
    expect(repaired.floors[0]!.windows).toHaveLength(0);
  });
});
