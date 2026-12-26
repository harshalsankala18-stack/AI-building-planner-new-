import { describe, expect, it } from 'vitest';
import { DoorType, RoomType, type Floor, type Room } from '@ai-floor-planner/core';
import { measureUnitLivabilityMetrics } from '../apartment-livability';

const rect = (x: number, y: number, w: number, h: number) => ({
  points: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});

function makeBaseFloor(bedDoorWidth: number | null, bedFurniture: any[], livingExtraFurniture: any[] = []): Floor {
  const rooms: Room[] = [
    {
      id: 'f1::living',
      floorId: 'f1',
      unitId: 'u1',
      name: 'Living',
      type: RoomType.Living,
      boundary: rect(0, 0, 4000, 4000),
      x: 0, y: 0, width: 4000, height: 4000, area: 16_000_000,
    } as unknown as Room,
    {
      id: 'f1::bed',
      floorId: 'f1',
      unitId: 'u1',
      name: 'Master Bedroom',
      type: RoomType.Bedroom,
      boundary: rect(4000, 0, 3600, 4000),
      x: 4000, y: 0, width: 3600, height: 4000, area: 14_400_000,
    } as unknown as Room,
    {
      id: 'f1::lobby',
      floorId: 'f1',
      name: 'Common Lobby',
      type: RoomType.Corridor,
      boundary: rect(-2000, 0, 2000, 4000),
      x: -2000, y: 0, width: 2000, height: 4000, area: 8_000_000,
    } as unknown as Room,
  ];
  const walls = [
    {
      id: 'w_entry',
      floorId: 'f1',
      startPoint: { x: 0, y: 0 },
      endPoint: { x: 0, y: 4000 },
      thickness: 150,
      roomIds: ['f1::lobby', 'f1::living'],
    },
    {
      id: 'w_bed',
      floorId: 'f1',
      startPoint: { x: 4000, y: 0 },
      endPoint: { x: 4000, y: 4000 },
      thickness: 115,
      roomIds: ['f1::living', 'f1::bed'],
    },
  ];
  const doors: any[] = [
    {
      id: 'd_entry',
      floorId: 'f1',
      wallId: 'w_entry',
      position: { x: 0, y: 2000 },
      width: 900,
      height: 2100,
      type: DoorType.Single,
      connectsRooms: ['f1::lobby', 'f1::living'],
    },
  ];
  if (bedDoorWidth !== null) {
    doors.push({
      id: 'd_bed',
      floorId: 'f1',
      wallId: 'w_bed',
      position: { x: 4000, y: 2000 },
      width: bedDoorWidth,
      height: 2100,
      type: DoorType.Single,
      connectsRooms: ['f1::living', 'f1::bed'],
    });
  }
  return {
    id: 'f1',
    buildingId: 'b1',
    level: 1,
    name: 'Floor 1',
    floorHeight: 3000,
    boundary: rect(-2000, 0, 9600, 4000),
    rooms,
    walls,
    doors,
    windows: [],
    stairs: [],
    columns: [],
    apartmentUnits: [{ id: 'u1', name: 'Flat 1', unitType: '1BHK', boundary: rect(0, 0, 7600, 4000) }],
    furniture: [...bedFurniture, ...livingExtraFurniture],
  } as unknown as Floor;
}

describe('apartment livability measurement honesty', () => {
  it('never counts a ceiling fan (even if erroneously typed as desk) as a study desk', () => {
    const fan = {
      id: 'fan1', type: 'desk', category: 'lighting', kind: 'ceiling_fan', mountType: 'ceiling',
      roomId: 'f1::bed', xMm: 5200, yMm: 1400, widthMm: 1200, depthMm: 1200, heightMm: 300,
    };
    const desk = {
      id: 'desk1', type: 'desk', category: 'furniture', kind: 'study_desk', mountType: 'floor',
      roomId: 'f1::bed', xMm: 6200, yMm: 3000, widthMm: 1200, depthMm: 600, heightMm: 750,
    };
    const rotatedDesk = {
      id: 'desk2', type: 'desk', category: 'furniture', kind: 'study_desk', mountType: 'floor',
      roomId: 'f1::bed', xMm: 6800, yMm: 2200, widthMm: 600, depthMm: 1200, heightMm: 750, rotationDeg: 90,
    };

    const fanOnly = measureUnitLivabilityMetrics(makeBaseFloor(900, [fan]), 'u1');
    expect(fanOnly.bedrooms[0]!.deskWidthMm).toBeNull();
    expect(fanOnly.bedrooms[0]!.deskDepthMm).toBeNull();

    const fanThenDesk = measureUnitLivabilityMetrics(makeBaseFloor(900, [fan, desk]), 'u1');
    expect(fanThenDesk.bedrooms[0]!.deskWidthMm).toBe(1200);
    expect(fanThenDesk.bedrooms[0]!.deskDepthMm).toBe(600);

    const deskThenFan = measureUnitLivabilityMetrics(makeBaseFloor(900, [desk, fan]), 'u1');
    expect(deskThenFan.bedrooms[0]!.deskWidthMm).toBe(1200);
    expect(deskThenFan.bedrooms[0]!.deskDepthMm).toBe(600);

    const rot = measureUnitLivabilityMetrics(makeBaseFloor(900, [fan, rotatedDesk]), 'u1');
    expect(rot.bedrooms[0]!.deskWidthMm).toBe(1200);
    expect(rot.bedrooms[0]!.deskDepthMm).toBe(600);
  });

  it('enforces actual door clear aperture width (900 passes, 100/1/removed fail)', () => {
    const m900 = measureUnitLivabilityMetrics(makeBaseFloor(900, []), 'u1');
    const r900 = m900.routes.find((r) => r.id === 'u1:living->f1::bed')!;
    expect(r900.connected).toBe(true);
    expect(r900.worstPinchMm).toBeLessThanOrEqual(900);

    const m100 = measureUnitLivabilityMetrics(makeBaseFloor(100, []), 'u1');
    const r100 = m100.routes.find((r) => r.id === 'u1:living->f1::bed')!;
    expect(r100.connected).toBe(false);
    expect(r100.worstPinchMm).toBe(100);

    const m1 = measureUnitLivabilityMetrics(makeBaseFloor(1, []), 'u1');
    const r1 = m1.routes.find((r) => r.id === 'u1:living->f1::bed')!;
    expect(r1.connected).toBe(false);
    expect(r1.worstPinchMm).toBe(1);

    const mNone = measureUnitLivabilityMetrics(makeBaseFloor(null, []), 'u1');
    const rNone = mNone.routes.find((r) => r.id === 'u1:living->f1::bed')!;
    expect(rNone.connected).toBe(false);
  });

  it('measures non-zero entry->living path from physical door threshold and catches blocked doorway', () => {
    const ok = measureUnitLivabilityMetrics(makeBaseFloor(900, []), 'u1');
    const eOk = ok.routes.find((r) => r.id === 'u1:entry->living')!;
    expect(eOk.connected).toBe(true);
    expect(eOk.lengthMm).toBeGreaterThanOrEqual(600);

    const blocker = {
      id: 'sofa_block', type: 'sofa', category: 'furniture', kind: 'sofa_3seater', mountType: 'floor',
      roomId: 'f1::living', xMm: 0, yMm: 1000, widthMm: 1200, depthMm: 2000, heightMm: 850,
    };
    const blocked = measureUnitLivabilityMetrics(makeBaseFloor(900, [], [blocker]), 'u1');
    const eBlocked = blocked.routes.find((r) => r.id === 'u1:entry->living')!;
    expect(eBlocked.connected).toBe(false);
    expect(eBlocked.blockedByFurnitureOrSwing).toBe(true);
  });

  function transformPoint(pt: { x: number; y: number }, mode: string): { x: number; y: number } {
    if (mode === 'upright') return { x: pt.x, y: pt.y };
    if (mode === 'mirrorX') return { x: 10000 - pt.x, y: pt.y };
    const degMatch = mode.match(/^rot(\d+)(_shift)?$/);
    if (degMatch) {
      const deg = Number(degMatch[1]);
      const rad = (deg * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const sx = degMatch[2] ? 13.37 : 0;
      const sy = degMatch[2] ? 17.71 : 0;
      return { x: pt.x * c - pt.y * s + sx, y: pt.x * s + pt.y * c + sy };
    }
    return { x: pt.x, y: pt.y };
  }

  function makeCorridorNeckFloor(clearGapMm: number, mode = 'upright'): Floor {
    const t = 100;
    const yNorthWall = 2000 - clearGapMm / 2 - t / 2;
    const ySouthWall = 2000 + clearGapMm / 2 + t / 2;
    const tp = (x: number, y: number) => transformPoint({ x, y }, mode);
    const poly = (pts: Array<[number, number]>) => ({ points: pts.map(([x, y]) => tp(x, y)) });
    const roomBbox = (pts: Array<{ x: number; y: number }>) => {
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.min(...xs), minY = Math.min(...ys);
      return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
    };
    const mkRoom = (id: string, name: string, type: RoomType, unitId: string | undefined, pts: Array<[number, number]>) => {
      const boundary = poly(pts);
      const bb = roomBbox(boundary.points);
      return { id, floorId: 'f1', ...(unitId ? { unitId } : {}), name, type, boundary, ...bb, area: 1_000_000 } as unknown as Room;
    };
    const mkWall = (id: string, a: [number, number], b: [number, number], thickness: number, roomIds: string[]) => ({
      id, floorId: 'f1', startPoint: tp(a[0], a[1]), endPoint: tp(b[0], b[1]), thickness, roomIds,
    });
    const rooms: Room[] = [
      mkRoom('f1::living', 'Living', RoomType.Living, 'u1', [[0, 0], [4000, 0], [4000, 4000], [0, 4000]]),
      mkRoom('f1::bed', 'Master Bedroom', RoomType.Bedroom, 'u1', [[6400, 0], [10000, 0], [10000, 4000], [6400, 4000]]),
      mkRoom('f1::lobby', 'Common Lobby', RoomType.Corridor, undefined, [[-2000, 0], [0, 0], [0, 4000], [-2000, 4000]]),
      mkRoom('hallway', 'hallway', RoomType.Corridor, 'u1', [
        [4000, 1250], [4650, 1250], [4650, yNorthWall], [5750, yNorthWall], [5750, 1250], [6400, 1250],
        [6400, 2750], [5750, 2750], [5750, ySouthWall], [4650, ySouthWall], [4650, 2750], [4000, 2750],
      ]),
      mkRoom('north', 'north', RoomType.Storage, 'u1', [
        [4000, 0], [6400, 0], [6400, 1250], [5750, 1250], [5750, yNorthWall], [4650, yNorthWall], [4650, 1250], [4000, 1250],
      ]),
      mkRoom('south', 'south', RoomType.Storage, 'u1', [
        [4000, 4000], [6400, 4000], [6400, 2750], [5750, 2750], [5750, ySouthWall], [4650, ySouthWall], [4650, 2750], [4000, 2750],
      ]),
    ];
    const walls = [
      mkWall('w_entry', [0, 0], [0, 4000], 150, ['f1::lobby', 'f1::living']),
      mkWall('wh0', [4000, 1250], [4650, 1250], t, ['hallway', 'north']),
      mkWall('wh1', [4650, 1250], [4650, yNorthWall], t, ['hallway', 'north']),
      mkWall('wh2', [4650, yNorthWall], [5750, yNorthWall], t, ['hallway', 'north']),
      mkWall('wh3', [5750, yNorthWall], [5750, 1250], t, ['hallway', 'north']),
      mkWall('wh4', [5750, 1250], [6400, 1250], t, ['hallway', 'north']),
      mkWall('wh6', [6400, 2750], [5750, 2750], t, ['hallway', 'south']),
      mkWall('wh7', [5750, 2750], [5750, ySouthWall], t, ['hallway', 'south']),
      mkWall('wh8', [5750, ySouthWall], [4650, ySouthWall], t, ['hallway', 'south']),
      mkWall('wh9', [4650, ySouthWall], [4650, 2750], t, ['hallway', 'south']),
      mkWall('wh10', [4650, 2750], [4000, 2750], t, ['hallway', 'south']),
      mkWall('wa4000', [4000, 0], [4000, 1250], t, ['f1::living', 'north']),
      mkWall('wb4000', [4000, 2750], [4000, 4000], t, ['f1::living', 'south']),
      mkWall('wd4000', [4000, 1250], [4000, 2750], t, ['f1::living', 'hallway']),
      mkWall('wa6400', [6400, 0], [6400, 1250], t, ['f1::bed', 'north']),
      mkWall('wb6400', [6400, 2750], [6400, 4000], t, ['f1::bed', 'south']),
      mkWall('wd6400', [6400, 1250], [6400, 2750], t, ['f1::bed', 'hallway']),
    ];
    const doors = [
      { id: 'd_entry', floorId: 'f1', wallId: 'w_entry', position: tp(0, 1550), width: 900, height: 2100, type: DoorType.Single, connectsRooms: ['f1::lobby', 'f1::living'] },
      { id: 'd4000', floorId: 'f1', wallId: 'wd4000', position: tp(4000, 1550), width: 900, height: 2100, type: DoorType.Single, connectsRooms: ['f1::living', 'hallway'] },
      { id: 'd6400', floorId: 'f1', wallId: 'wd6400', position: tp(6400, 1550), width: 900, height: 2100, type: DoorType.Single, connectsRooms: ['f1::bed', 'hallway'] },
    ];
    return {
      id: 'f1',
      buildingId: 'b1',
      level: 1,
      name: 'Floor 1',
      floorHeight: 3000,
      boundary: poly([[-2000, 0], [10000, 0], [10000, 4000], [-2000, 4000]]),
      rooms,
      walls,
      doors,
      windows: [],
      stairs: [],
      columns: [],
      apartmentUnits: [{ id: 'u1', name: 'Flat 1', unitType: '1BHK', boundary: poly([[0, 0], [10000, 0], [10000, 4000], [0, 4000]]) }],
      furniture: [],
    } as unknown as Floor;
  }

  it('enforces full lane width through narrow corridor necks (upright, mirrored, and rotated)', () => {
    for (const gap of [1100, 750, 650]) {
      const m = measureUnitLivabilityMetrics(makeCorridorNeckFloor(gap, 'upright'), 'u1');
      const r = m.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
      expect(r.connected, `upright gap ${gap}`).toBe(true);
      expect(r.worstPinchMm, `upright pinch ${gap}`).toBeGreaterThanOrEqual(650);
      expect(r.worstPinchMm, `upright pinch cap ${gap}`).toBeLessThanOrEqual(Math.min(900, gap));
      const e = m.routes.find((rt) => rt.id === 'u1:entry->living')!;
      expect(e.connected, `upright entry ${gap}`).toBe(true);
      expect(e.worstPinchMm, `upright entry pinch ${gap}`).toBeGreaterThanOrEqual(750);
    }
    for (const gap of [649, 500, 300, 200, 150, 100]) {
      const m = measureUnitLivabilityMetrics(makeCorridorNeckFloor(gap, 'upright'), 'u1');
      const r = m.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
      expect(r.connected, `upright narrow gap ${gap}`).toBe(false);
      expect(m.issues.some((i) => i.includes('u1:living->f1::bed'))).toBe(true);
      if (gap >= 100) {
        expect(r.worstPinchMm, `upright narrow pinch ${gap}`).toBeLessThanOrEqual(gap + 25);
      }
    }
    // Rigid-transform invariance across angles, mirror, and fractional translation
    for (const mode of ['mirrorX', 'rot15', 'rot35', 'rot35_shift', 'rot45', 'rot89', 'rot90']) {
      for (const gap of [1100, 900, 800, 750, 700, 675, 660, 651, 650]) {
        const ok = measureUnitLivabilityMetrics(makeCorridorNeckFloor(gap, mode), 'u1');
        const r = ok.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
        expect(r.connected, `${mode} gap ${gap}`).toBe(true);
        expect(r.worstPinchMm, `${mode} pinch ${gap}`).toBeGreaterThanOrEqual(650);
        expect(r.worstPinchMm, `${mode} pinch cap ${gap}`).toBeLessThanOrEqual(Math.min(900, gap + 1));
      }
      for (const gap of [649, 500, 300, 200, 150, 100]) {
        const bad = measureUnitLivabilityMetrics(makeCorridorNeckFloor(gap, mode), 'u1');
        const r = bad.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
        expect(r.connected, `${mode} narrow ${gap}`).toBe(false);
        expect(r.worstPinchMm, `${mode} narrow pinch ${gap}`).toBeLessThanOrEqual(gap + 2);
      }
    }
  });

  it('rejects narrow doorless wall-end gaps (< 650 mm) and accepts >= 650 mm gaps', () => {
    const makeGapFloor = (gapMm: number): Floor => {
      const base = makeBaseFloor(null, []);
      return {
        ...base,
        walls: [
          base.walls[0]!,
          {
            id: 'w_bed',
            floorId: 'f1',
            startPoint: { x: 4000, y: 0 },
            endPoint: { x: 4000, y: 4000 - gapMm },
            thickness: 115,
            roomIds: ['f1::living', 'f1::bed'],
          },
        ],
      } as unknown as Floor;
    };
    for (const gap of [1200, 700]) {
      const m = measureUnitLivabilityMetrics(makeGapFloor(gap), 'u1');
      const r = m.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
      expect(r.connected, `wall gap ${gap}`).toBe(true);
      expect(r.worstPinchMm, `wall gap pinch ${gap}`).toBeGreaterThanOrEqual(650);
    }
    for (const gap of [500, 300, 200, 100, 0]) {
      const m = measureUnitLivabilityMetrics(makeGapFloor(gap), 'u1');
      const r = m.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
      expect(r.connected, `narrow wall gap ${gap}`).toBe(false);
    }
  });

  it('emits an explicit missing-entry diagnostic when a flat has no entrance door', () => {
    const base = makeBaseFloor(900, []);
    const noEntry: Floor = { ...base, doors: base.doors.filter((d) => d.id !== 'd_entry') };
    const m = measureUnitLivabilityMetrics(noEntry, 'u1');
    const e = m.routes.find((rt) => rt.id === 'u1:entry->living');
    expect(e).toBeDefined();
    expect(e!.connected).toBe(false);
    expect(e!.conflictReason).toMatch(/missing.*entrance/i);
    expect(m.issues.some((i) => i.includes('u1:entry->living'))).toBe(true);
  });

  it('measures inward entry depth perpendicular to the door threshold, rejecting parallel-only slide', () => {
    const base = makeBaseFloor(900, []);
    // A thin barrier at x=300 running full width forces parallel motion near x=0..300 only.
    const shallowWall = {
      id: 'w_baffle',
      floorId: 'f1',
      startPoint: { x: 350, y: 0 },
      endPoint: { x: 350, y: 4000 },
      thickness: 100,
      roomIds: ['f1::living'],
    };
    const m = measureUnitLivabilityMetrics({ ...base, walls: [...base.walls, shallowWall] } as unknown as Floor, 'u1');
    const e = m.routes.find((rt) => rt.id === 'u1:entry->living')!;
    expect(e.connected).toBe(false);
  });

  it('handles door-width threshold precisely (650 passes, 649 fails)', () => {
    const m650 = measureUnitLivabilityMetrics(makeBaseFloor(650, []), 'u1');
    const r650 = m650.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
    expect(r650.connected).toBe(true);
    expect(r650.worstPinchMm).toBe(650);

    const m649 = measureUnitLivabilityMetrics(makeBaseFloor(649, []), 'u1');
    const r649 = m649.routes.find((rt) => rt.id === 'u1:living->f1::bed')!;
    expect(r649.connected).toBe(false);
    expect(r649.worstPinchMm).toBe(649);
  });
});
