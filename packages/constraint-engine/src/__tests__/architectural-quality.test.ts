import { describe, it, expect } from 'vitest';
import {
  RoomType,
  ColumnShape,
  createBuilding,
  createFloor,
  createRoom,
  createDoor,
  createWall,
  createWindow,
  Direction,
  DoorType,
  WallType,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import { scoreArchitecturalPlan as scoreFromConstraintEngine } from '../architectural-quality';

type FloorFurniture = NonNullable<Floor['furniture']>[number];

function rect(x: number, y: number, width: number, height: number) {
  return {
    points: [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ],
  };
}

function makeRoom(
  id: string,
  floorId: string,
  type: RoomType,
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  unitId?: string,
) {
  return {
    ...createRoom({ floorId, type, name, x, y, width, height }),
    id,
    unitId,
  };
}

function makeBrokenBuilding(): Building {
  const bld = createBuilding({
    projectId: 'proj-broken',
    name: 'Broken Layout',
    site: {
      plotWidth: 14000,
      plotDepth: 12000,
      setbacks: { front: 0, rear: 0, left: 0, right: 0 },
      roadFacing: Direction.South,
    },
  });

  const baseFloor = createFloor({
    buildingId: bld.id,
    level: 1,
    name: '1st Floor',
    boundary: rect(0, 0, 14000, 12000),
  });
  const fId = baseFloor.id;

  const coreLobby = makeRoom('r-core', fId, RoomType.Corridor, 'Core Lobby', 0, 0, 2400, 4000);
  // Broken room 1: entry into Bedroom
  const entryBed = makeRoom('r-bed1', fId, RoomType.Bedroom, 'Master Bedroom', 2400, 0, 4000, 4000, 'unit-101');
  // Broken room 2: Cross Hall junk filler
  const crossHall = makeRoom('r-cross', fId, RoomType.Corridor, 'Cross Hall', 2400, 4000, 5000, 3500, 'unit-101');
  // Unventilated interior bath surrounded on all sides
  const trappedBath = makeRoom('r-bath', fId, RoomType.Bathroom, 'Bath 1', 4000, 4500, 2000, 2200, 'unit-101');
  const kitchen = makeRoom('r-kit', fId, RoomType.Kitchen, 'Kitchen', 6400, 0, 3000, 4000, 'unit-101');
  const living = makeRoom('r-liv', fId, RoomType.Living, 'Living Room', 7400, 4000, 4600, 4000, 'unit-101');

  const floor: Floor = {
    ...baseFloor,
    floorUse: 'RESIDENTIAL' as const,
    apartmentUnits: [{ id: 'unit-101', unitType: '2BHK', boundary: rect(2400, 0, 9600, 8000) }],
    rooms: [coreLobby, entryBed, crossHall, trappedBath, kitchen, living],
    doors: [
      createDoor({ floorId: fId, wallId: 'w1', position: { x: 2400, y: 1500 }, width: 1000, connectsRooms: ['r-core', 'r-bed1'] }),
      createDoor({ floorId: fId, wallId: 'w2', position: { x: 4000, y: 5000 }, width: 750, connectsRooms: ['r-cross', 'r-bath'] }),
      createDoor({ floorId: fId, wallId: 'w3', position: { x: 6400, y: 1500 }, width: 900, connectsRooms: ['r-bed1', 'r-kit'] }),
    ],
    windows: [],
    furniture: [] as FloorFurniture[],
  };

  return { ...bld, floors: [floor] };
}

function makeClean2BhkBuilding(): Building {
  const bld = createBuilding({
    projectId: 'proj-clean',
    name: 'Clean Entry-First 2BHK',
    site: {
      plotWidth: 14000,
      plotDepth: 10000,
      setbacks: { front: 0, rear: 0, left: 0, right: 0 },
      roadFacing: Direction.South,
    },
  });

  const baseFloor = createFloor({
    buildingId: bld.id,
    level: 1,
    name: '1st Floor',
    boundary: rect(0, 0, 14000, 10000),
  });
  const fId = baseFloor.id;

  const stair = makeRoom('r-stair', fId, RoomType.Staircase, 'Staircase', 0, 0, 2600, 4000);
  const core = makeRoom('r-core', fId, RoomType.Corridor, 'Core Lobby', 0, 4000, 2600, 6000);
  const living = makeRoom('r-liv', fId, RoomType.Living, 'Living Room', 2600, 5200, 4200, 4800, 'unit-101');
  const balcony = makeRoom('r-balc', fId, RoomType.Balcony, 'Balcony', 2600, 0, 4200, 1800, 'unit-101');
  const dining = makeRoom('r-din', fId, RoomType.Dining, 'Dining', 2600, 1800, 4200, 3400, 'unit-101');
  const kitchen = makeRoom('r-kit', fId, RoomType.Kitchen, 'Kitchen', 6800, 0, 3400, 3400, 'unit-101');
  const corridor = makeRoom('r-corr', fId, RoomType.Corridor, 'Private Corridor', 6800, 3400, 1250, 4600, 'unit-101');
  const utility = makeRoom('r-util', fId, RoomType.Utility, 'Washyard', 6800, 8000, 3400, 2000, 'unit-101');
  const masterBed = makeRoom('r-bed1', fId, RoomType.Bedroom, 'Master Bedroom', 10200, 0, 3800, 4600, 'unit-101');
  const bath1 = makeRoom('r-bath1', fId, RoomType.Bathroom, 'Master Bath', 8050, 3400, 2150, 2200, 'unit-101');
  const duct = makeRoom('r-duct', fId, RoomType.ServiceShaft, 'DUCT', 8050, 5600, 2150, 1200);
  const bath2 = makeRoom('r-bath2', fId, RoomType.Bathroom, 'Common Bath', 8050, 6800, 2150, 1200, 'unit-101');
  const bed2 = makeRoom('r-bed2', fId, RoomType.Bedroom, 'Bedroom 2', 10200, 4600, 3800, 5400, 'unit-101');

  const rooms = [stair, core, living, balcony, dining, kitchen, corridor, utility, masterBed, bath1, duct, bath2, bed2];
  const furn: FloorFurniture[] = [
    { id: 'f-liv', type: 'sofa', layer: 'A-FURN', kind: 'sofa_3seater', xMm: 3000, yMm: 6000, widthMm: 2200, depthMm: 900, rotationDeg: 0, roomId: 'r-liv' },
    { id: 'f-din', type: 'table', layer: 'A-FURN', kind: 'dining_table_4', xMm: 3200, yMm: 2400, widthMm: 1400, depthMm: 900, rotationDeg: 0, roomId: 'r-din' },
    { id: 'f-kit', type: 'counter', layer: 'A-FURN', kind: 'kitchen_counter', xMm: 7000, yMm: 200, widthMm: 2400, depthMm: 650, rotationDeg: 0, roomId: 'r-kit' },
    { id: 'f-b1', type: 'bed', layer: 'A-FURN', kind: 'bed_queen', xMm: 10600, yMm: 500, widthMm: 1800, depthMm: 2100, rotationDeg: 0, roomId: 'r-bed1' },
    { id: 'f-b2', type: 'bed', layer: 'A-FURN', kind: 'bed_queen', xMm: 10600, yMm: 5100, widthMm: 1800, depthMm: 2100, rotationDeg: 0, roomId: 'r-bed2' },
    { id: 'f-wc1', type: 'toilet', layer: 'A-FURN', kind: 'wc_toilet', xMm: 8200, yMm: 3600, widthMm: 550, depthMm: 700, rotationDeg: 0, roomId: 'r-bath1' },
    { id: 'f-wc2', type: 'toilet', layer: 'A-FURN', kind: 'wc_toilet', xMm: 8200, yMm: 7000, widthMm: 550, depthMm: 700, rotationDeg: 0, roomId: 'r-bath2' },
    { id: 'f-balc', type: 'table', layer: 'A-FURN', kind: 'bistro_table', xMm: 3200, yMm: 400, widthMm: 700, depthMm: 700, rotationDeg: 0, roomId: 'r-balc' },
  ];

  const floor: Floor = {
    ...baseFloor,
    floorUse: 'RESIDENTIAL' as const,
    apartmentUnits: [{ id: 'unit-101', unitType: '2BHK', boundary: rect(2600, 0, 11400, 10000) }],
    rooms,
    doors: [
      createDoor({ floorId: fId, wallId: 'w1', position: { x: 2600, y: 7000 }, width: 1050, type: DoorType.Double, connectsRooms: ['r-core', 'r-liv'] }),
      createDoor({ floorId: fId, wallId: 'w2', position: { x: 4000, y: 5200 }, width: 1000, connectsRooms: ['r-liv', 'r-din'] }),
      createDoor({ floorId: fId, wallId: 'w3', position: { x: 4000, y: 1800 }, width: 1500, type: DoorType.Sliding, connectsRooms: ['r-din', 'r-balc'] }),
      createDoor({ floorId: fId, wallId: 'w4', position: { x: 6800, y: 2400 }, width: 900, connectsRooms: ['r-din', 'r-kit'] }),
      createDoor({ floorId: fId, wallId: 'w5', position: { x: 6800, y: 5500 }, width: 950, connectsRooms: ['r-liv', 'r-corr'] }),
      createDoor({ floorId: fId, wallId: 'w6', position: { x: 7400, y: 8000 }, width: 850, connectsRooms: ['r-corr', 'r-util'] }),
      createDoor({ floorId: fId, wallId: 'w7', position: { x: 10200, y: 2000 }, width: 900, connectsRooms: ['r-corr', 'r-bed1'] }),
      createDoor({ floorId: fId, wallId: 'w8', position: { x: 8050, y: 4200 }, width: 750, connectsRooms: ['r-corr', 'r-bath1'] }),
      createDoor({ floorId: fId, wallId: 'w9', position: { x: 8050, y: 7200 }, width: 750, connectsRooms: ['r-corr', 'r-bath2'] }),
      createDoor({ floorId: fId, wallId: 'w10', position: { x: 10200, y: 6000 }, width: 900, connectsRooms: ['r-corr', 'r-bed2'] }),
      createDoor({ floorId: fId, wallId: 'w11', position: { x: 1200, y: 4000 }, width: 1000, connectsRooms: ['r-stair', 'r-core'] }),
    ],
    windows: [
      createWindow({ floorId: fId, wallId: 'we1', roomId: 'r-liv', position: { x: 4200, y: 10000 }, width: 1800 }),
      createWindow({ floorId: fId, wallId: 'we2', roomId: 'r-din', position: { x: 2600, y: 3000 }, width: 1200 }),
      createWindow({ floorId: fId, wallId: 'we3', roomId: 'r-kit', position: { x: 8400, y: 0 }, width: 1200 }),
      createWindow({ floorId: fId, wallId: 'we4', roomId: 'r-bed1', position: { x: 14000, y: 2200 }, width: 1500 }),
      createWindow({ floorId: fId, wallId: 'we5', roomId: 'r-bed2', position: { x: 14000, y: 7000 }, width: 1500 }),
      createWindow({ floorId: fId, wallId: 'we6', roomId: 'r-bath1', position: { x: 9000, y: 5600 }, width: 600 }),
      createWindow({ floorId: fId, wallId: 'we7', roomId: 'r-bath2', position: { x: 9000, y: 6800 }, width: 600 }),
    ],
    furniture: furn,
    columns: [{ id: 'c1', floorId: fId, position: { x: 0, y: 0 }, width: 300, depth: 300, shape: ColumnShape.Rectangular, isStructural: true }],
    beams: [{ id: 'bm1', floorId: fId, startPoint: { x: 0, y: 0 }, endPoint: { x: 14000, y: 0 }, widthMm: 230, depthMm: 450, type: 'PRIMARY' }],
  };

  return { ...bld, floors: [floor] };
}

describe('scoreArchitecturalPlan — Honest 5-Pillar Architectural Quality Rating', () => {
  it('re-exports scoreArchitecturalPlan identically from constraint-engine', () => {
    expect(scoreFromConstraintEngine).toBeTypeOf('function');
  });

  it('scores a broken layout with Cross Hall, bedroom entry, unventilated bath, and no furniture < 50 (Grade F)', () => {
    const scorecard = scoreFromConstraintEngine(makeBrokenBuilding());
    expect(scorecard.totalScore).toBeLessThan(50);
    expect(scorecard.grade).toBe('F');
    expect(scorecard.pillars).toHaveLength(5);
    const issueText = scorecard.issues.join(' | ');
    expect(issueText).toMatch(/cross\s*hall/i);
    expect(issueText).toMatch(/bedroom/i);
    expect(issueText).toMatch(/unventilated/i);
    expect(issueText).toMatch(/furniture/i);
  });

  it('scores a clean Entry-First 2BHK layout with DUCT shafts, structural frame, and complete fixtures >= 85 (Grade A/A+)', () => {
    const scorecard = scoreFromConstraintEngine(makeClean2BhkBuilding());
    expect(scorecard.totalScore).toBeGreaterThanOrEqual(85);
    expect(['A', 'A+']).toContain(scorecard.grade);
    expect(scorecard.issues).toHaveLength(0);
    expect(scorecard.strengths.length).toBeGreaterThan(0);
  });

  it('deducts points and blocks 90+ score if even a single bathroom has aspectRatio > 1.9 or maxDim > 3200mm', () => {
    const bld = makeClean2BhkBuilding();
    const fl = bld.floors[0]!;
    const mutatedBuilding = {
      ...bld,
      floors: [
        {
          ...fl,
          rooms: fl.rooms.map((r) =>
            r.id === 'r-bath1'
              ? { ...r, width: 4800, height: 1400 } // aspectRatio 3.43 > 1.9 and maxDim 4800 > 3200
              : r
          ),
        },
        ...bld.floors.slice(1),
      ],
    };
    const scorecard = scoreFromConstraintEngine(mutatedBuilding);
    expect(scorecard.totalScore).toBeLessThan(90);
    expect(scorecard.issues.some(i => i.includes('Bathroom proportion violation'))).toBe(true);
  });

  it('caps score below 85 when residential balcony gallery depths vary by > 50 mm', () => {
    const bld = makeClean2BhkBuilding();
    const fl = bld.floors[0]!;
    const balcony1 = {
      ...makeRoom('r-bal1', fl.id, RoomType.Balcony, 'Balcony 1', 2600, 10000, 2000, 1500, 'unit-101'),
      spaceUse: 'OUTDOOR' as const,
      isExterior: true,
    };
    const balcony2 = {
      ...makeRoom('r-bal2', fl.id, RoomType.Balcony, 'Balcony 2', 4600, 10000, 2200, 3600, 'unit-101'),
      spaceUse: 'OUTDOOR' as const,
      isExterior: true,
    };
    const facadeWall = createWall({
      floorId: fl.id,
      type: WallType.External,
      startPoint: { x: 2600, y: 10000 },
      endPoint: { x: 6800, y: 10000 },
      roomIds: ['r-liv', 'r-bal1', 'r-bal2'],
    });
    const mutatedBuilding: Building = {
      ...bld,
      floors: [
        {
          ...fl,
          rooms: [
            ...fl.rooms.map(r => (r.id === 'r-liv' ? { ...r, spaceUse: 'UNIT' as const } : r)),
            balcony1,
            balcony2,
          ],
          walls: [...fl.walls, facadeWall],
          doors: [
            ...fl.doors,
            createDoor({ floorId: fl.id, wallId: facadeWall.id, position: { x: 3500, y: 10000 }, width: 900, connectsRooms: ['r-liv', 'r-bal1'] }),
            createDoor({ floorId: fl.id, wallId: facadeWall.id, position: { x: 5500, y: 10000 }, width: 900, connectsRooms: ['r-liv', 'r-bal2'] }),
          ],
        },
        ...bld.floors.slice(1),
      ],
    };
    const scorecard = scoreFromConstraintEngine(mutatedBuilding);
    expect(scorecard.totalScore).toBeLessThan(85);
    expect(scorecard.issues.some(i => i.includes('Facade gallery depths vary'))).toBe(true);
  });
});
