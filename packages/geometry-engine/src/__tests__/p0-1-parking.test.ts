import { describe, expect, it } from 'vitest';
import { Direction, RoomType, type Building, type Floor, type Point, type Polygon } from '@ai-floor-planner/core';
import { classifyParkingRoom, measureMarkedParking, orientedRectangle } from '../regulatory-measurements';

function rotRect(cx: number, cy: number, w: number, h: number, deg: number): Polygon {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  const local: Point[] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: x!, y: y! }));
  return {
    points: local.map((p) => ({ x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c })),
  };
}

function box(x: number, y: number, w: number, h: number): Polygon {
  return { points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

function makeBuilding(overrides?: Partial<Building>): Building {
  const stilt: Floor = {
    id: 'floor_stilt_00',
    buildingId: 'b1',
    level: 0,
    floorUse: 'STILT_PARKING',
    name: 'STILT_PARKING_PLAN',
    floorHeight: 3000,
    boundary: box(0, 0, 20000, 20000),
    rooms: [
      {
        id: 'stilt__bike_rot',
        name: 'B-01 Two-Wheeler',
        type: RoomType.Parking,
        floorId: 'floor_stilt_00',
        boundary: rotRect(10000, 10000, 1000, 2000, 35),
        x: 8500, y: 8500, width: 3000, height: 3000, rotation: 35, area: 2e6,
        priority: 1, tags: ['parking:B-01', 'parking:kind:BIKE_STALL'],
        adjacencyRequirements: [], daylightRequirement: 'low' as never, privacyRequirement: 'low' as never,
        ventilationRequired: false, isFixed: true, architecturalRole: 'PARKING_BAY',
      },
    ],
    walls: [],
    doors: [],
    windows: [],
    stairs: [],
    columns: [],
  };
  return {
    id: 'b1',
    projectId: 'p1',
    name: 'Parking Test',
    version: 1,
    createdAt: '',
    updatedAt: '',
    site: {
      id: 's1',
      plotBoundary: box(0, 0, 20000, 20000),
      plotWidth: 20000,
      plotDepth: 20000,
      plotArea: 4e8,
      plotShape: 'rectangular' as never,
      orientation: 0,
      setbacks: { front: 0, rear: 0, left: 0, right: 0 },
      roadFacing: Direction.North,
      roadWidth: 12000,
      accessPoints: [{ id: 'gate_n', position: { x: 10000, y: 0 }, width: 4500, direction: Direction.North }],
      siteZones: [
        {
          id: 'drive_n',
          kind: 'vehicle_circulation',
          regulatoryUse: 'DRIVEWAY',
          name: 'North Drive',
          boundary: box(7000, 0, 6000, 8000),
          area: 4.8e7,
          accessLinks: [],
          source: 'GENERATED',
          reviewStatus: 'REVIEWED',
        },
        {
          id: 'surface_car_1',
          kind: 'parking',
          regulatoryUse: 'CAR_STALL',
          name: 'Surface C1',
          boundary: box(1000, 1000, 2500, 5000),
          area: 1.25e7,
          accessLinks: [],
          source: 'GENERATED',
          reviewStatus: 'REVIEWED',
        },
      ],
    },
    floors: [stilt],
    metadata: {},
    ...overrides,
  } as unknown as Building;
}

describe('P0.1 oriented parking validation, access, and accounting', () => {
  it('accepts valid rotated rectangle bike bay and rejects triangle/trapezoid fragments', () => {
    const validRot = rotRect(5000, 5000, 1000, 2000, 27);
    const rect = orientedRectangle(validRot);
    expect(rect).not.toBeNull();
    expect(rect!.rotated).toBe(true);
    expect(rect!.small).toBeCloseTo(1000, 4);
    expect(rect!.large).toBeCloseTo(2000, 4);

    // Clipped triangle
    expect(orientedRectangle({ points: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 0, y: 1000 }] })).toBeNull();
    // Trapezoid
    expect(orientedRectangle({ points: [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 1600, y: 1000 }, { x: 0, y: 1000 }] })).toBeNull();

    const p = measureMarkedParking(makeBuilding(), 'STILT_ONLY');
    expect(p.bikes).toBe(1);
    expect(p.invalid).toHaveLength(0);
    expect(p.excludedIds).toContain('surface_car_1');
  });

  it('connects gates on non-south edges (y === 0) and disconnects when accessPoints removed', () => {
    const b = makeBuilding();
    const stilt = b.floors[0]!;
    const withCar: Building = {
      ...b,
      floors: [
        {
          ...stilt,
          rooms: [
            {
              ...stilt.rooms[0]!,
              id: 'stilt__car_1',
              name: 'C-01 Car Bay',
              boundary: box(8000, 8000, 2500, 5000),
              tags: ['parking:C-01', 'parking:kind:CAR_STALL'],
            },
          ],
        },
      ],
    };
    expect(measureMarkedParking(withCar, 'STILT_ONLY').connectedIds).toEqual(['stilt__car_1']);
    expect(measureMarkedParking({ ...withCar, site: { ...withCar.site, accessPoints: [] } }, 'STILT_ONLY').connectedIds).toEqual([]);
  });

  it('excludes B1 basement bays from credited supply under STILT_ONLY', () => {
    const b = makeBuilding();
    const basement: Floor = {
      ...b.floors[0]!,
      id: 'floor_basement_b1',
      level: -1,
      floorUse: 'BASEMENT',
      rooms: [
        {
          ...b.floors[0]!.rooms[0]!,
          id: 'b1__car_1',
          name: 'C-01 Basement Car',
          boundary: box(2000, 2000, 2500, 5000),
          tags: ['parking:C-01', 'parking:kind:CAR_STALL'],
        },
      ],
    };
    const withB1 = { ...b, floors: [basement, ...b.floors] };
    const p = measureMarkedParking(withB1, 'STILT_ONLY');
    expect(p.cars).toBe(0);
    expect(p.basementExcludedCount).toBe(1);
    expect(p.excludedIds).toContain('b1__car_1');
  });

  it('reports typed COLUMN conflict diagnostics when a column overlaps a bay', () => {
    const b = makeBuilding();
    const stilt = b.floors[0]!;
    const withCol: Building = {
      ...b,
      floors: [
        {
          ...stilt,
          columns: [{ id: 'col_1', floorId: stilt.id, position: { x: 10000, y: 10000 }, width: 300, depth: 300, orientationDeg: 0, shape: 'rectangular' as never, isStructural: true }],
        },
      ],
    };
    const p = measureMarkedParking(withCol, 'STILT_ONLY');
    expect(p.bikes).toBe(0);
    expect(p.invalid).toEqual(['stilt__bike_rot']);
    expect(p.diagnostics[0]?.conflicts.some((c) => c.type === 'COLUMN' && c.otherId === 'col_1')).toBe(true);
  });

  it('classifies basement B1 car bays accurately and rejects conflicting parking tags', () => {
    const mk = (id: string, name: string, tags: string[]) => ({
      id, name, type: RoomType.Parking, floorId: 'floor_basement_b1',
      boundary: box(0, 0, 2500, 5000), x: 0, y: 0, width: 2500, height: 5000, rotation: 0, area: 12.5e6,
      priority: 1, tags, adjacencyRequirements: [], daylightRequirement: 'low' as never,
      privacyRequirement: 'low' as never, ventilationRequired: false, isFixed: true, architecturalRole: 'PARKING_BAY' as const,
    });
    expect(classifyParkingRoom(mk('b1_1', 'Basement Bay', ['parking:B1-P01']))).toBe('UNKNOWN');
    expect(classifyParkingRoom(mk('b1_2', 'Basement Bay', ['parking:B1-P01', 'parking:kind:CAR_STALL']))).toBe('CAR_STALL');
    expect(classifyParkingRoom(mk('b1_3', 'Basement Bay', ['basement:B1', 'parking:B2-P04']))).toBe('UNKNOWN');
    expect(classifyParkingRoom(mk('b1_4', 'Basement Car', ['parking:B1-P01', 'parking:kind:BIKE_STALL']))).toBe('BIKE_STALL');
    expect(classifyParkingRoom(mk('b1_5', 'Bike Bay', ['parking:B01']))).toBe('BIKE_STALL');
    expect(classifyParkingRoom(mk('b1_6', 'Bike Bay', ['parking:B-01']))).toBe('BIKE_STALL');
    expect(classifyParkingRoom(mk('b1_7', 'Car Bay', ['parking:C01']))).toBe('CAR_STALL');
    expect(classifyParkingRoom(mk('b1_8', 'Car Bay', ['parking:C-01']))).toBe('CAR_STALL');
    expect(classifyParkingRoom(mk('b1_9', 'Conflict Bay', ['parking:kind:CAR_STALL', 'parking:kind:BIKE_STALL']))).toBe('UNKNOWN');
    expect(classifyParkingRoom(mk('b1_10', 'Legacy Conflict', ['parking:C01', 'parking:B01']))).toBe('UNKNOWN');
  });
});
