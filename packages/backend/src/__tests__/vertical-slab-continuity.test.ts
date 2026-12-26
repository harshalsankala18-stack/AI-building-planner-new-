import type { IncomingMessage, ServerResponse } from 'node:http';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  Direction,
  RoomType,
  StairType,
  architectureHash,
  createBuilding,
  createRoom,
  createStair,
  rectToPolygon,
  validateBuildingSchema,
  type Building,
  type Floor,
  type Polygon,
} from '@ai-floor-planner/core';
import {
  ALL_HARD_CONSTRAINTS,
  buildEvaluationContext,
  resolveConfig,
} from '@ai-floor-planner/constraint-engine';
import { handleExportRoute } from '../api/export-routes.js';
import { canonicalRevisionHash, geometryReport } from '../services/geometry-report.js';

interface SlabZoneSpec {
  readonly id?: string;
  readonly type?: RoomType;
  readonly name?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface StairSpec {
  readonly id?: string;
  readonly verticalCoreId?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly length: number;
  readonly connectsFloors: readonly [number, number];
  readonly boundary?: Polygon;
}

interface ContinuityFixtureFloorSpec {
  readonly id?: string;
  readonly level: number;
  readonly name: string;
  readonly elevationMm?: number;
  readonly floorHeight?: number;
  readonly slabThicknessMm?: number;
  readonly floorUse?: Floor['floorUse'];
  readonly voidBoundaries?: readonly Polygon[];
  readonly customRooms?: readonly SlabZoneSpec[];
  readonly wellFillerRooms?: readonly SlabZoneSpec[];
  readonly stairs?: readonly StairSpec[];
}

function makeContinuityBuilding(
  floorSpecs: readonly ContinuityFixtureFloorSpec[],
  overrides: Partial<Building> = {},
): Building {
  const base = createBuilding({
    projectId: overrides.projectId ?? 'proj-vertical-continuity',
    name: overrides.name ?? 'Vertical Continuity Test Building',
    site: {
      plotWidth: 20000,
      plotDepth: 20000,
      plotBoundary: rectToPolygon(0, 0, 20000, 20000),
    },
    floors: floorSpecs.map((spec) => ({
      id: spec.id,
      buildingId: '',
      level: spec.level,
      name: spec.name,
      floorHeight: spec.floorHeight ?? 3000,
      boundary: rectToPolygon(0, 0, 12000, 10000),
    })),
  });

  const maxLevel = Math.max(...floorSpecs.map((s) => s.level));

  const floors: Floor[] = base.floors.map((floor, idx) => {
    const spec = floorSpecs[idx]!;
    const stairsToAdd = spec.stairs ?? [
      {
        id: `stair-${floor.id}`,
        verticalCoreId: 'core-main',
        x: 1000,
        y: 1000,
        width: 2400,
        length: 4000,
        connectsFloors:
          spec.level === maxLevel && floorSpecs.length > 1
            ? ([spec.level - 1, spec.level] as const)
            : ([spec.level, spec.level + 1] as const),
      },
    ];

    const rooms = (
      spec.customRooms ?? [
        {
          id: `living-${floor.id}`,
          type: RoomType.Living,
          name: `Living ${spec.level}`,
          x: 5000,
          y: 0,
          width: 7000,
          height: 10000,
        },
        {
          id: `corridor-bot-${floor.id}`,
          type: RoomType.Corridor,
          name: `Bottom Corridor ${spec.level}`,
          x: 0,
          y: 0,
          width: 5000,
          height: 1000,
        },
        {
          id: `bedroom-top-${floor.id}`,
          type: RoomType.Bedroom,
          name: `Top Bedroom ${spec.level}`,
          x: 0,
          y: 5000,
          width: 5000,
          height: 5000,
        },
        {
          id: `foyer-west-${floor.id}`,
          type: RoomType.Foyer,
          name: `West Foyer ${spec.level}`,
          x: 0,
          y: 1000,
          width: 1000,
          height: 4000,
        },
        {
          id: `stair-room-${floor.id}`,
          type: RoomType.Staircase,
          name: 'Staircase Landing',
          x: 3400,
          y: 1000,
          width: 1600,
          height: 4000,
        },
        ...(spec.wellFillerRooms ?? []),
      ]
    ).map((r, rIdx) =>
      createRoom({
        id: r.id ?? `room-${floor.id}-${rIdx}`,
        floorId: floor.id,
        type: r.type ?? RoomType.Corridor,
        name: r.name ?? `Zone ${spec.level}-${rIdx}`,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      }),
    );

    const stairs = stairsToAdd.map((s, sIdx) => ({
      ...createStair({
        id: s.id ?? `stair-${floor.id}-${sIdx}`,
        floorId: floor.id,
        type: StairType.UShaped,
        x: s.x,
        y: s.y,
        width: s.width,
        length: s.length,
        direction: Direction.North,
        riserCount: 16,
        riserHeight: 187.5,
        treadDepth: 250,
        landingWidth: 1200,
        connectsFloors: s.connectsFloors,
        verticalCoreId: s.verticalCoreId,
      }),
      ...(s.boundary ? { boundary: s.boundary } : {}),
    }));

    return {
      ...floor,
      rooms,
      floorUse: spec.floorUse ?? 'RESIDENTIAL',
      elevationMm: spec.elevationMm ?? spec.level * 3000,
      slabThicknessMm: spec.slabThicknessMm ?? 150,
      ...(spec.voidBoundaries !== undefined ? { voidBoundaries: spec.voidBoundaries } : {}),
      stairs,
    };
  });

  return {
    ...base,
    ...overrides,
    floors,
  };
}

/** Partition `[0..12000, 0..10000]` leaving `[500..3500, 500..4500]` free for the concave opening and notch filler. */
function makeConcaveSlabRooms(notchFilled: boolean): SlabZoneSpec[] {
  const base: SlabZoneSpec[] = [
    { type: RoomType.Living, name: 'Living East', x: 5000, y: 0, width: 7000, height: 10000 },
    { type: RoomType.Corridor, name: 'South Band', x: 0, y: 0, width: 5000, height: 500 },
    { type: RoomType.Bedroom, name: 'North Band', x: 0, y: 4500, width: 5000, height: 5500 },
    { type: RoomType.Foyer, name: 'West Band', x: 0, y: 500, width: 500, height: 4000 },
    { type: RoomType.Staircase, name: 'Staircase Landing', x: 3500, y: 500, width: 1500, height: 4000 },
  ];
  if (notchFilled) {
    base.push({
      type: RoomType.Corridor,
      name: 'Concave Slab Notch',
      x: 2200,
      y: 2000,
      width: 1300,
      height: 1000,
    });
  }
  return base;
}

/** Partition `[0..12000, 0..10000]` leaving two stair wells clear at `[1000..2600, 1000..4000]` and `[8000..9600, 1000..4000]`. */
function makeTwoCoreRooms(fillWells: boolean): SlabZoneSpec[] {
  const zones: SlabZoneSpec[] = [
    { type: RoomType.Corridor, name: 'South Band', x: 0, y: 0, width: 12000, height: 1000 },
    { type: RoomType.Bedroom, name: 'North Band', x: 0, y: 4000, width: 12000, height: 6000 },
    { type: RoomType.Foyer, name: 'West Strip', x: 0, y: 1000, width: 1000, height: 3000 },
    { type: RoomType.Staircase, name: 'West Staircase Landing', x: 2600, y: 1000, width: 1400, height: 3000 },
    { type: RoomType.Living, name: 'Center Hall', x: 4000, y: 1000, width: 4000, height: 3000 },
    { type: RoomType.Staircase, name: 'East Staircase Landing', x: 9600, y: 1000, width: 1400, height: 3000 },
    { type: RoomType.Foyer, name: 'East Strip', x: 11000, y: 1000, width: 1000, height: 3000 },
  ];
  if (fillWells) {
    zones.push(
      { type: RoomType.Corridor, name: 'West Approach', x: 1000, y: 1000, width: 1600, height: 3000 },
      { type: RoomType.Corridor, name: 'East Approach', x: 8000, y: 1000, width: 1600, height: 3000 },
    );
  }
  return zones;
}

async function postExportViaHttp(
  pathName: string,
  body: Record<string, unknown>,
): Promise<{ status: number; buffer: Buffer; json: () => any }> {
  let status = 0;
  let raw: unknown;
  const response = {
    writeHead: (code: number) => {
      status = code;
    },
    end: (chunk: unknown) => {
      raw = chunk;
    },
  } as unknown as ServerResponse;
  const sendJson = (_res: ServerResponse, code: number, payload: unknown) => {
    status = code;
    raw = Buffer.from(JSON.stringify(payload));
  };

  const handled = await handleExportRoute(
    { method: 'POST' } as IncomingMessage,
    response,
    new URL(`http://localhost${pathName}`),
    async () => JSON.stringify(body),
    sendJson,
    {},
  );
  expect(handled).toBe(true);
  const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
  return {
    status,
    buffer,
    json: () => JSON.parse(buffer.toString('utf8')),
  };
}

describe('Phase 3 Task 2.2 — Multi-Level Stair & Shaft Slab Continuity', () => {
  it('1. passes an aligned two-floor stair with adequate upper slab opening even when building.floors is unsorted', async () => {
    const valid = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Stair Approach', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [rectToPolygon(1000, 1000, 2400, 4000)],
      },
    ]);
    const reversedFloors: Building = {
      ...valid,
      floors: [valid.floors[1]!, valid.floors[0]!],
    };
    expect(validateBuildingSchema(reversedFloors)).toEqual([]);

    const res = await postExportViaHttp('/api/v1/export/geometry-json', { building: reversedFloors });
    expect(res.status).toBe(200);
    const body = res.json() as ReturnType<typeof geometryReport>;
    expect(body.status).toBe('INTERNAL ENGINEERING GATE PASSED');
    expect(body.audit.isValid).toBe(true);
    expect(body.audit.errors).toEqual([]);
    expect(body.verticalContinuity).toMatchObject({
      status: 'VERIFIED_CLEAR',
      verified: true,
      floorOrderLevels: [0, 1],
      checkedCrossingCount: 1,
      obstructedCount: 0,
      unavailableCount: 0,
    });
    expect(body.verticalContinuity.crossings[0]).toMatchObject({
      kind: 'STAIR_CORE',
      id: 'core-main',
      floorPair: [0, 1],
      slabFloorId: valid.floors[1]!.id,
      status: 'VERIFIED_CLEAR',
      obstructedAreaMm2: 0,
    });
  });

  it('2. catches undersized, shifted, and empty-array upper slab openings while HC-031 falsely passes', async () => {
    const undersized = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Stair Approach', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [rectToPolygon(1000, 1000, 2400, 2500)],
        wellFillerRooms: [
          { type: RoomType.Corridor, name: 'Slab Encroachment', x: 1000, y: 3500, width: 2400, height: 1500 },
        ],
      },
    ]);

    const shifted = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Stair Approach', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        // Shifted 600mm left (only x=400..2800 overlaps x=1000..3400, leaving x=2800..3400 solid slab!)
        voidBoundaries: [rectToPolygon(400, 1000, 2400, 4000)],
      },
    ]);

    const explicitEmpty = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Stair Approach', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [],
        wellFillerRooms: [
          { type: RoomType.Corridor, name: 'Solid Over Stair', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
    ]);

    const hc031 = ALL_HARD_CONSTRAINTS.find((c) => c.id === 'HC-031')!;
    for (const candidate of [undersized, shifted, explicitEmpty]) {
      expect(
        hc031.evaluate(buildEvaluationContext(candidate, resolveConfig({}, candidate))).every((r) => r.passed),
      ).toBe(true);
    }

    const underRes = (await postExportViaHttp('/api/v1/export/geometry-json', { building: undersized })).json() as ReturnType<typeof geometryReport>;
    expect(underRes.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(underRes.audit.isValid).toBe(false);
    expect(underRes.verticalContinuity.status).toBe('OBSTRUCTED');
    expect(underRes.verticalContinuity.crossings[0]).toMatchObject({
      kind: 'STAIR_CORE',
      id: 'core-main',
      floorPair: [0, 1],
      status: 'OBSTRUCTED',
      obstructedAreaMm2: 2400 * 1500,
    });

    const shiftRes = (await postExportViaHttp('/api/v1/export/geometry-json', { building: shifted })).json() as ReturnType<typeof geometryReport>;
    expect(shiftRes.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(shiftRes.verticalContinuity.crossings[0]).toMatchObject({
      status: 'OBSTRUCTED',
      obstructedAreaMm2: 600 * 4000,
    });

    const emptyRes = (await postExportViaHttp('/api/v1/export/geometry-json', { building: explicitEmpty })).json() as ReturnType<typeof geometryReport>;
    expect(emptyRes.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(emptyRes.verticalContinuity.status).toBe('MISSING_OPENING');
    expect(emptyRes.verticalContinuity.crossings[0]?.status).toBe('MISSING_OPENING');
  });

  it('3. fails a concave opening whose bounding box contains the stair but whose edge cuts into clearance', async () => {
    // Stair clearance [1000..3000, 1000..4000].
    // Concave C-opening bounding box [500..3500, 500..4500] strictly contains stair bbox AND all 4 corners,
    // while right-side notch [2200..3500, 2000..3000] cuts 800 * 1000 = 800,000 mm2 into the stair.
    const concaveOpening: Polygon = {
      points: [
        { x: 500, y: 500 },
        { x: 3500, y: 500 },
        { x: 3500, y: 2000 },
        { x: 2200, y: 2000 },
        { x: 2200, y: 3000 },
        { x: 3500, y: 3000 },
        { x: 3500, y: 4500 },
        { x: 500, y: 4500 },
      ],
    };

    const building = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        stairs: [
          {
            id: 'stair-0',
            verticalCoreId: 'core-concave',
            x: 1000,
            y: 1000,
            width: 2000,
            length: 3000,
            connectsFloors: [0, 1],
          },
        ],
        customRooms: [
          ...makeConcaveSlabRooms(false),
          { type: RoomType.Foyer, name: 'Stair Approach', x: 500, y: 500, width: 3000, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [concaveOpening],
        stairs: [
          {
            id: 'stair-1',
            verticalCoreId: 'core-concave',
            x: 1000,
            y: 1000,
            width: 2000,
            length: 3000,
            connectsFloors: [0, 1],
          },
        ],
        customRooms: makeConcaveSlabRooms(true),
      },
    ]);

    const res = (await postExportViaHttp('/api/v1/export/geometry-json', { building })).json() as ReturnType<typeof geometryReport>;
    expect(res.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(res.audit.isValid).toBe(false);
    expect(res.verticalContinuity.status).toBe('OBSTRUCTED');
    expect(res.verticalContinuity.crossings[0]).toMatchObject({
      kind: 'STAIR_CORE',
      id: 'core-concave',
      floorPair: [0, 1],
      status: 'OBSTRUCTED',
      requiredAreaMm2: 2000 * 3000,
      obstructedAreaMm2: 800 * 1000,
    });
  });

  it('4. identifies the exact affected floor pair on a three-floor core with one obstructed slab', async () => {
    const building = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        stairs: [{ id: 's0', verticalCoreId: 'core-3f', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [0, 1] }],
        wellFillerRooms: [{ type: RoomType.Foyer, name: 'Approach 0', x: 1000, y: 1000, width: 2400, height: 4000 }],
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [rectToPolygon(1000, 1000, 2400, 4000)],
        stairs: [{ id: 's1', verticalCoreId: 'core-3f', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [1, 2] }],
      },
      {
        level: 2,
        name: 'Second Floor',
        // Obstructed slab between Level 1 and Level 2
        voidBoundaries: [rectToPolygon(1000, 1000, 2400, 3000)],
        stairs: [{ id: 's2', verticalCoreId: 'core-3f', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [1, 2] }],
        wellFillerRooms: [{ type: RoomType.Corridor, name: 'Slab 2 Projection', x: 1000, y: 4000, width: 2400, height: 1000 }],
      },
    ]);

    const res = (await postExportViaHttp('/api/v1/export/geometry-json', { building })).json() as ReturnType<typeof geometryReport>;
    expect(res.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(res.verticalContinuity.checkedCrossingCount).toBe(2);
    expect(res.verticalContinuity.obstructedCount).toBe(1);

    const pair01 = res.verticalContinuity.crossings.find((c) => c.lowerLevel === 0 && c.upperLevel === 1);
    const pair12 = res.verticalContinuity.crossings.find((c) => c.lowerLevel === 1 && c.upperLevel === 2);
    expect(pair01?.status).toBe('VERIFIED_CLEAR');
    expect(pair12).toMatchObject({
      status: 'OBSTRUCTED',
      id: 'core-3f',
      floorPair: [1, 2],
      slabFloorId: building.floors[2]!.id,
      obstructedAreaMm2: 2400 * 1000,
    });
    expect(res.floors[1]!.errors).toEqual([]);
    expect(res.floors[2]!.errors.some((e) => e.code === 'STAIRCASE_OBSTRUCTION')).toBe(true);
  });

  it('5. passes two independent valid stair cores on the same floors at different positions', async () => {
    const twoStairsFloor0: StairSpec[] = [
      { id: 's0-west', verticalCoreId: 'core-west', x: 1000, y: 1000, width: 1600, length: 3000, connectsFloors: [0, 1] },
      { id: 's0-east', verticalCoreId: 'core-east', x: 8000, y: 1000, width: 1600, length: 3000, connectsFloors: [0, 1] },
    ];
    const twoStairsFloor1: StairSpec[] = [
      { id: 's1-west', verticalCoreId: 'core-west', x: 1000, y: 1000, width: 1600, length: 3000, connectsFloors: [0, 1] },
      { id: 's1-east', verticalCoreId: 'core-east', x: 8000, y: 1000, width: 1600, length: 3000, connectsFloors: [0, 1] },
    ];

    const building = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        customRooms: makeTwoCoreRooms(true),
        stairs: twoStairsFloor0,
      },
      {
        level: 1,
        name: 'First Floor',
        voidBoundaries: [
          rectToPolygon(1000, 1000, 1600, 3000),
          rectToPolygon(8000, 1000, 1600, 3000),
        ],
        customRooms: makeTwoCoreRooms(false),
        stairs: twoStairsFloor1,
      },
    ]);

    const res = (await postExportViaHttp('/api/v1/export/geometry-json', { building })).json() as ReturnType<typeof geometryReport>;
    expect(res.status).toBe('INTERNAL ENGINEERING GATE PASSED');
    expect(res.audit.isValid).toBe(true);
    expect(res.verticalContinuity.status).toBe('VERIFIED_CLEAR');
    expect(res.verticalContinuity.checkedCrossingCount).toBe(2);
    expect(res.verticalContinuity.crossings.map((c) => c.id).sort()).toEqual(['core-east', 'core-west']);
    expect(res.verticalContinuity.crossings.every((c) => c.status === 'VERIFIED_CLEAR')).toBe(true);
  });

  it('6. flags a continuing shaft with a blocked opening while respecting a shaft that terminates on a floor', async () => {
    const base = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        voidBoundaries: [],
        stairs: [{ id: 's0', verticalCoreId: 'core-main', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [0, 1] }],
        wellFillerRooms: [{ type: RoomType.Foyer, name: 'Approach 0', x: 1000, y: 1000, width: 2400, height: 4000 }],
      },
      {
        level: 1,
        name: 'First Floor',
        // Slab 1 opens stair + both continuing and terminating shafts
        voidBoundaries: [
          rectToPolygon(1000, 1000, 2400, 4000),
          rectToPolygon(5500, 1000, 1000, 1000),
          rectToPolygon(7500, 1000, 1000, 1000),
        ],
        stairs: [{ id: 's1', verticalCoreId: 'core-main', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [1, 2] }],
      },
      {
        level: 2,
        name: 'Second Floor',
        // Slab 2 keeps stair clear, omits terminating shaft (valid), and blocks continuing shaft (missing/blocked!)
        voidBoundaries: [rectToPolygon(1000, 1000, 2400, 4000)],
        stairs: [{ id: 's2', verticalCoreId: 'core-main', x: 1000, y: 1000, width: 2400, length: 4000, connectsFloors: [1, 2] }],
      },
    ]);

    const [f0, f1, f2] = base.floors;
    const continuingPoly = rectToPolygon(5500, 1000, 1000, 1000);
    const terminatingPoly = rectToPolygon(7500, 1000, 1000, 1000);

    const buildingWithShafts: Building = {
      ...base,
      mep: {
        sourceRevision: base.version,
        sourceArchitectureHash: architectureHash(base),
        status: 'PROPOSED_REQUIRES_REVIEW',
        fixtures: [],
        shafts: [
          {
            id: 'shaft-continuing',
            type: 'PLUMBING_CHASE',
            enclosureWallThicknessMm: 100,
            floors: [
              { floorId: f0!.id, boundary: continuingPoly },
              { floorId: f1!.id, boundary: continuingPoly },
              { floorId: f2!.id, boundary: continuingPoly },
            ],
          },
          {
            id: 'shaft-terminating-l1',
            type: 'FIRE_RISER',
            enclosureWallThicknessMm: 100,
            floors: [
              { floorId: f0!.id, boundary: terminatingPoly },
              { floorId: f1!.id, boundary: terminatingPoly },
            ],
          },
        ],
        stacks: [],
        issues: [],
        hydraulicDesign: 'NOT_VERIFIED',
        electricalDesign: 'NOT_VERIFIED',
        fireCoverage: 'NOT_VERIFIED',
      },
    };

    const res = (await postExportViaHttp('/api/v1/export/geometry-json', { building: buildingWithShafts })).json() as ReturnType<typeof geometryReport>;
    expect(res.status).toBe('INTERNAL ENGINEERING GATE FAILED');
    expect(res.audit.isValid).toBe(false);

    const shaftCrossings = res.verticalContinuity.crossings.filter((c) => c.kind === 'SHAFT');
    expect(
      shaftCrossings.find((c) => c.id === 'shaft-continuing' && c.lowerLevel === 0 && c.upperLevel === 1)?.status,
    ).toBe('VERIFIED_CLEAR');
    expect(
      shaftCrossings.find((c) => c.id === 'shaft-continuing' && c.lowerLevel === 1 && c.upperLevel === 2),
    ).toMatchObject({
      status: 'OBSTRUCTED',
      slabFloorId: f2!.id,
      floorPair: [1, 2],
      obstructedAreaMm2: 1000 * 1000,
    });
    expect(
      shaftCrossings.find((c) => c.id === 'shaft-terminating-l1' && c.lowerLevel === 0 && c.upperLevel === 1)?.status,
    ).toBe('VERIFIED_CLEAR');
    // Terminating shaft must NOT expect an opening through Floor 2's slab.
    expect(
      shaftCrossings.some((c) => c.id === 'shaft-terminating-l1' && c.upperLevel === 2),
    ).toBe(false);
    expect(
      res.audit.errors.some((e) => e.code === 'SHAFT_OBSTRUCTION' && e.elementIds.includes('shaft-continuing')),
    ).toBe(true);
  });

  it('7. handles a single-floor project cleanly and never gives a legacy project with unavailable opening data a verified pass', async () => {
    const singleFloor = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor Only',
        // Legacy omission of voidBoundaries on a single-floor plan
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Stair Base', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
    ]);

    const singleRes = (await postExportViaHttp('/api/v1/export/geometry-json', { building: singleFloor })).json() as ReturnType<typeof geometryReport>;
    expect(singleRes.status).toBe('INTERNAL ENGINEERING GATE PASSED');
    expect(singleRes.audit.isValid).toBe(true);
    expect(singleRes.verticalContinuity.status).toBe('NOT_APPLICABLE');
    expect(singleRes.verticalContinuity.checkedCrossingCount).toBe(0);

    // Multi-floor legacy fixture: aligned stairs/rooms, voidBoundaries omitted (undefined = unavailable, not []).
    const legacyUnavailable = makeContinuityBuilding([
      {
        level: 0,
        name: 'Ground Floor',
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Approach 0', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
      {
        level: 1,
        name: 'First Floor',
        wellFillerRooms: [
          { type: RoomType.Foyer, name: 'Landing 1', x: 1000, y: 1000, width: 2400, height: 4000 },
        ],
      },
    ]);

    const legacyHttp = await postExportViaHttp('/api/v1/export/geometry-json', { building: legacyUnavailable });
    expect(legacyHttp.status).toBe(200);
    const legacyRes = legacyHttp.json() as ReturnType<typeof geometryReport>;
    expect(legacyRes.status).toBe('INTERNAL ENGINEERING GATE NOT VERIFIED');
    expect(legacyRes.audit.isValid).toBe(false);
    expect(legacyRes.verticalContinuity.status).toBe('UNAVAILABLE_OPENING_DATA');
    expect(legacyRes.verticalContinuity.verified).toBe(false);
    expect(legacyRes.verticalContinuity.unavailableCount).toBe(1);
    expect(legacyRes.verticalContinuity.crossings[0]).toMatchObject({
      kind: 'STAIR_CORE',
      id: 'core-main',
      floorPair: [0, 1],
      status: 'UNAVAILABLE_OPENING_DATA',
      openingSource: 'unavailable',
      requiredAreaMm2: null,
      coveredAreaMm2: null,
      obstructedAreaMm2: null,
    });
    expect(
      legacyRes.audit.errors.some((e) => e.code === 'STAIRCASE_OPENING_UNAVAILABLE' && e.severity === 'WARNING'),
    ).toBe(true);
  });

  it('8. is deterministic across repeated validations, works via geometry-pdf, and leaves building geometry & revision unchanged', async () => {
    const obstructed = makeContinuityBuilding(
      [
        {
          level: 0,
          name: 'Ground Floor',
          voidBoundaries: [],
          wellFillerRooms: [
            { type: RoomType.Foyer, name: 'Stair Approach', x: 1000, y: 1000, width: 2400, height: 4000 },
          ],
        },
        {
          level: 1,
          name: 'First Floor',
          voidBoundaries: [rectToPolygon(1000, 1000, 2400, 2500)],
          wellFillerRooms: [
            { type: RoomType.Corridor, name: 'Slab Encroachment', x: 1000, y: 3500, width: 2400, height: 1500 },
          ],
        },
      ],
      { version: 7 },
    );

    const beforeJson = JSON.stringify(obstructed);
    const beforeHash = canonicalRevisionHash(obstructed);

    const first = (await postExportViaHttp('/api/v1/export/geometry-json', { building: obstructed })).json();
    const second = (await postExportViaHttp('/api/v1/export/geometry-json', { building: obstructed })).json();
    const pdfRes = await postExportViaHttp('/api/v1/export/geometry-pdf', { building: obstructed });

    expect(second).toEqual(first);
    expect(pdfRes.status).toBe(200);
    expect((await PDFDocument.load(pdfRes.buffer)).getPageCount()).toBeGreaterThan(0);
    expect(Buffer.from(pdfRes.buffer).toString('latin1')).toContain('VERTICAL CONTINUITY');
    expect(JSON.stringify(obstructed)).toBe(beforeJson);
    expect(obstructed.version).toBe(7);
    expect(canonicalRevisionHash(obstructed)).toBe(beforeHash);
  });
});
