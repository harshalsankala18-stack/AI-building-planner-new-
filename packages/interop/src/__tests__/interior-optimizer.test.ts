import { describe, expect, it } from 'vitest';
import { RoomType, type Building } from '@ai-floor-planner/core';
import { evaluateInteriorErgonomics, optimizeInteriorLayout } from '../pascal/interior-optimizer';

function createClashedBuildingFixture(): Building {
  return {
    id: 'bldg_opt_test',
    projectId: 'proj_opt_test',
    name: 'Stage U Optimizer Fixture',
    floors: [
      {
        id: 'floor_1',
        buildingId: 'bldg_opt_test',
        level: 0,
        name: '1st Floor',
        type: 'typical',
        elevationMm: 0,
        floorToFloorHeightMm: 3000,
        slabThicknessMm: 200,
        walls: [
          {
            id: 'w_living_entry',
            floorId: 'floor_1',
            startPoint: { x: 0, y: 0 },
            endPoint: { x: 4600, y: 0 },
            thickness: 200,
            type: 'exterior' as any,
            roomIds: ['r_living'],
            hasOpening: true,
            loadBearing: true,
            wallUse: 'EXTERNAL',
          },
          {
            id: 'w_kitchen_div',
            floorId: 'floor_1',
            startPoint: { x: 4600, y: 4000 },
            endPoint: { x: 8200, y: 4000 },
            thickness: 150,
            type: 'interior' as any,
            roomIds: ['r_dining', 'r_kitchen'],
            hasOpening: true,
            loadBearing: false,
            wallUse: 'INTERNAL_PARTITION',
          },
          {
            id: 'w_bed_door',
            floorId: 'floor_1',
            startPoint: { x: 0, y: 4000 },
            endPoint: { x: 4600, y: 4000 },
            thickness: 150,
            type: 'interior' as any,
            roomIds: ['r_living', 'r_master'],
            hasOpening: true,
            loadBearing: false,
            wallUse: 'INTERNAL_PARTITION',
          },
        ],
        rooms: [
          {
            id: 'r_living',
            floorId: 'floor_1',
            name: 'Living Room',
            type: RoomType.Living,
            x: 0,
            y: 0,
            width: 4600,
            height: 4000,
            areaSqMm: 18400000,
            color: '#fff',
          },
          {
            id: 'r_dining',
            floorId: 'floor_1',
            name: 'Dining & Family Hall',
            type: RoomType.Dining,
            x: 4600,
            y: 0,
            width: 3600,
            height: 4000,
            areaSqMm: 14400000,
            color: '#fff',
          },
          {
            id: 'r_kitchen',
            floorId: 'floor_1',
            name: 'Open Kitchen',
            type: RoomType.Kitchen,
            x: 4600,
            y: 4000,
            width: 3600,
            height: 3600,
            areaSqMm: 12960000,
            color: '#fff',
          },
          {
            id: 'r_master',
            floorId: 'floor_1',
            name: 'Master Bedroom',
            type: RoomType.Bedroom,
            x: 0,
            y: 4000,
            width: 4600,
            height: 3600,
            areaSqMm: 16560000,
            color: '#fff',
          },
        ],
        doors: [
          {
            id: 'd_main',
            floorId: 'floor_1',
            wallId: 'w_living_entry',
            type: 'single_swing' as any,
            category: 'main_entry_single',
            position: { x: 1150, y: 0 },
            width: 1000,
            height: 2150,
            swingDirection: 'inward_left' as any,
            connectsRooms: ['r_living', 'r_living'],
          },
          {
            id: 'd_bed',
            floorId: 'floor_1',
            wallId: 'w_bed_door',
            type: 'single_swing' as any,
            category: 'interior_single',
            position: { x: 1150, y: 4000 },
            width: 900,
            height: 2100,
            swingDirection: 'inward_left' as any,
            connectsRooms: ['r_living', 'r_master'],
          },
        ],
        windows: [],
        furniture: [
          {
            id: 'f_bad_sofa',
            type: 'sofa',
            roomId: 'r_living',
            floorId: 'floor_1',
            category: 'furniture',
            kind: 'sofa_3seater',
            label: 'Door-blocking Sofa',
            mountType: 'floor',
            positionMm: { x: 500, y: 150, z: 0 },
            dimensionsMm: { width: 2200, depth: 920, height: 780 },
            xMm: 500,
            yMm: 150,
            widthMm: 2200,
            depthMm: 920,
            heightMm: 780,
            elevationMm: 0,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
          {
            id: 'f_overlap_table',
            type: 'coffee_table',
            roomId: 'r_living',
            floorId: 'floor_1',
            category: 'furniture',
            kind: 'coffee_table',
            label: 'Overlapping Coffee Table',
            mountType: 'floor',
            positionMm: { x: 700, y: 250, z: 0 },
            dimensionsMm: { width: 1000, depth: 800, height: 420 },
            xMm: 700,
            yMm: 250,
            widthMm: 1000,
            depthMm: 800,
            heightMm: 420,
            elevationMm: 0,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
        ],
      },
    ],
    totalAreaSqMm: 62360000,
    totalHeightMm: 3000,
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as Building;
}

describe('Stage U Parametric Auto-Optimize Interior Engine', () => {
  it('resolves door/overlap clashes, harmonizes zones, stages open kitchen peninsula, and boosts ergonomics score >= 88', () => {
    const fixture = createClashedBuildingFixture();
    const before = evaluateInteriorErgonomics(fixture.floors[0]!);
    expect(before.doorClashes).toBeGreaterThan(0);
    expect(before.furnitureOverlapCount).toBeGreaterThan(0);

    const res = optimizeInteriorLayout(fixture, { harmonizeMaterials: true });
    expect(res.metricsAfter.doorClashes).toBe(0);
    expect(res.metricsAfter.furnitureOverlapCount).toBe(0);
    expect(res.metricsAfter.score).toBeGreaterThanOrEqual(88);
    expect(res.metricsAfter.score).toBeGreaterThanOrEqual(res.metricsBefore.score);
    expect(res.roomsOptimized).toBe(4);
    expect(res.itemsAligned).toBeGreaterThanOrEqual(6);

    const optFloor = res.building.floors[0]!;
    const roomById = new Map(optFloor.rooms.map((r) => [r.id, r]));
    expect(roomById.get('r_living')?.floorMaterial).toBe('warm_travertine');
    expect(roomById.get('r_dining')?.floorMaterial).toBe('italian_marble');
    expect(roomById.get('r_kitchen')?.floorMaterial).toBe('slate_ceramic');
    expect(roomById.get('r_master')?.floorMaterial).toBe('herringbone_oak');

    const peninsula = optFloor.furniture?.find((f) => f.kind === 'kitchen_breakfast_peninsula');
    expect(peninsula).toBeDefined();
    expect(peninsula?.heightMm).toBe(950);
  });
});
