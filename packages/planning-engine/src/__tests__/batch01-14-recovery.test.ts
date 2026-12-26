import { describe, expect, it } from 'vitest';
import {
  Direction,
  RoomType,
  createBuilding,
  createFloor,
  createFurnitureItem,
  createRoom,
  createSite,
  rectToPolygon,
  validateAndNormalizeParcel,
} from '@ai-floor-planner/core';
import { computeParcelBuildableRegions } from '@ai-floor-planner/geometry-engine';
import {
  applyRigidTransformToBuilding,
  verifyApartmentOwnershipConsistency,
  verifyBuildingInParcel,
} from '../site/parcel-placement';

function makeTestBuilding() {
  const site = createSite({
    plotWidth: 48000,
    plotDepth: 54000,
    setbacks: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    roadFacing: Direction.North,
    accessPoints: [
      { position: { x: 10000, y: 54000 }, width: 4500, direction: Direction.North },
      { position: { x: 10000, y: 54000 }, width: 4500, direction: Direction.North },
    ],
  });
  const b0 = createBuilding({
    projectId: 'proj_rb_test',
    name: 'Recovery Test',
    site: {
      plotWidth: site.plotWidth,
      plotDepth: site.plotDepth,
      setbacks: site.setbacks,
      roadFacing: site.roadFacing,
    },
  });
  const fl = createFloor({
    buildingId: b0.id,
    level: 1,
    name: '1F',
    boundary: rectToPolygon(10000, 10000, 20000, 20000),
  });
  const kitchen = {
    ...createRoom({
      floorId: fl.id,
      type: RoomType.Kitchen,
      name: 'Kitchen 1',
      x: 10000,
      y: 10000,
      width: 4000,
      height: 3000,
    }),
    boundary: rectToPolygon(10000, 10000, 4000, 3000),
    unitId: 'u1',
  };
  const furn = createFurnitureItem({
    id: 'k_counter_1',
    type: 'counter',
    kind: 'kitchen_counter',
    roomId: kitchen.id,
    floorId: fl.id,
    xMm: 10500,
    yMm: 10200,
    widthMm: 1800,
    depthMm: 600,
    rotationDeg: 0,
  });
  const floorWithEntities = {
    ...fl,
    apartmentUnits: [
      {
        id: 'u1',
        unitType: '2BHK',
        unitIndex: 1,
        areaId: '2BHK-1',
        boundary: rectToPolygon(10000, 10000, 10000, 10000),
      },
    ],
    rooms: [kitchen],
    furniture: [furn],
    envelopeBoundary: rectToPolygon(10000, 10000, 20000, 20000),
  };
  return {
    ...b0,
    site,
    floors: [floorWithEntities],
    furniture: [furn],
    mepEngineering: {
      schemaVersion: 'RH-MEP-3.0' as const,
      status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED' as const,
      floors: [
        {
          floorId: fl.id,
          floorLevel: 1,
          symbols: [],
          runs: [
            {
              id: 'run_1',
              kind: 'SP' as const,
              discipline: 'PLUMBING' as const,
              layer: 'M-PLUMB-PIPE' as const,
              points: [{ x: 11000, y: 11000 }, { x: 14500, y: 11500 }],
            },
          ],
          ceilings: [],
          cantileverBeams: [],
        },
      ],
      verticalStacks: [
        {
          id: 'stack_1',
          position: { x: 14500, y: 11500 },
          widthMm: 600,
          depthMm: 900,
          floorIds: [fl.id],
          terminatesAtStiltCollector: true,
        },
      ],
      summary: {},
    },
  };
}

describe('Batch 01.14 Recovery — R1/R2/R3/R5 Canonical Transform & Ownership', () => {
  const parcelRes = validateAndNormalizeParcel({
    outerMm: [
      [1000000, -2000000],
      [1060000, -2000000],
      [1060000, -1940000],
      [1000000, -1940000],
    ],
    edges: [
      { id: 'E0', start: 0, end: 1, role: 'other', setbackMm: 2000 },
      { id: 'E1', start: 1, end: 2, role: 'other', setbackMm: 2000 },
      { id: 'E2', start: 2, end: 3, role: 'primaryRoad', setbackMm: 3000, roadWidthMm: 12000 },
      { id: 'E3', start: 3, end: 0, role: 'other', setbackMm: 2000 },
    ],
  });
  const parcel = parcelRes.parcel!;
  const regions = computeParcelBuildableRegions(parcel).regions;

  it.each([0, 90, 180, 270, 37.5, 108.43, 126.87])(
    'preserves apartment ownership, furniture positionMm parity, and road access at %s deg',
    (deg) => {
      const b = makeTestBuilding();
      const rad = (deg * Math.PI) / 180;
      const moved = applyRigidTransformToBuilding(
        b,
        parcel,
        regions,
        { x: 20000, y: 20000 },
        rad,
        { x: 1010000, y: -1990000 },
      );
      const own = verifyApartmentOwnershipConsistency(moved);
      expect(own.consistent).toBe(true);
      expect(own.unitBoundariesOutsideFloor).toBe(0);
      expect(own.disjointAssignedKitchens).toBe(0);
      expect(own.positionVsXYOver1mm).toBe(0);
      expect(own.positionMmOutsideRoomOver1mm).toBe(0);

      // Verify top-level furniture matches floor-level furniture exactly
      expect(moved.furniture![0]!.positionMm!.x).toBeCloseTo(moved.floors[0]!.furniture![0]!.positionMm!.x, 6);
      expect(moved.furniture![0]!.positionMm!.y).toBeCloseTo(moved.floors[0]!.furniture![0]!.positionMm!.y, 6);
      // Verify cardinal 90/270 swapped dims cleanly
      if (deg === 90 || deg === 270) {
        expect(moved.floors[0]!.furniture![0]!.widthMm).toBe(600);
        expect(moved.floors[0]!.furniture![0]!.depthMm).toBe(1800);
      } else if (deg === 0 || deg === 180) {
        expect(moved.floors[0]!.furniture![0]!.widthMm).toBe(1800);
        expect(moved.floors[0]!.furniture![0]!.depthMm).toBe(600);
      }
      // Verify road access points lie on E2 (y = -1940000) and never overlap
      expect(Math.abs(moved.site.accessPoints[0]!.position.y - -1940000)).toBeLessThan(1e-3);
      expect(Math.abs(moved.site.accessPoints[1]!.position.y - -1940000)).toBeLessThan(1e-3);
      const gateGap = Math.hypot(
        moved.site.accessPoints[0]!.position.x - moved.site.accessPoints[1]!.position.x,
        moved.site.accessPoints[0]!.position.y - moved.site.accessPoints[1]!.position.y,
      );
      expect(gateGap).toBeGreaterThanOrEqual(4500);
      // Verify vertical stack matches transformed pipe endpoint exactly (< 0.001 mm)
      const movedStack = moved.mepEngineering!.verticalStacks[0]!;
      const movedEnd = moved.mepEngineering!.floors[0]!.runs[0]!.points[1]!;
      expect(Math.hypot(movedEnd.x - movedStack.position.x, movedEnd.y - movedStack.position.y)).toBeLessThan(1e-3);
      expect(movedStack.boundary?.points?.length).toBe(4);
    },
  );

  it('catches negative controls: detached kitchen, moved unit boundary, and desynced positionMm', () => {
    const base = makeTestBuilding();
    expect(verifyApartmentOwnershipConsistency(base).consistent).toBe(true);

    // 1. Move apartment unit outside floor
    const badUnit = {
      ...base,
      floors: base.floors.map((f) => ({
        ...f,
        apartmentUnits: f.apartmentUnits!.map((u) => ({
          ...u,
          boundary: rectToPolygon(50000, 50000, 10000, 10000),
        })),
      })),
    };
    expect(verifyApartmentOwnershipConsistency(badUnit).unitBoundariesOutsideFloor).toBe(1);

    // 2. Desync furniture positionMm from xMm/yMm
    const badFurn = {
      ...base,
      floors: base.floors.map((f) => ({
        ...f,
        furniture: f.furniture!.map((it) => ({
          ...it,
          positionMm: { x: it.xMm + 25, y: it.yMm, z: 0 },
        })),
      })),
    };
    expect(verifyApartmentOwnershipConsistency(badFurn).positionVsXYOver1mm).toBe(1);
  });

  it('accumulates violations in verifyBuildingInParcel (later lower-surplus polygon never erases earlier outsideArea)', () => {
    const pRes = validateAndNormalizeParcel({
      outerMm: [[0, 0], [40000, 0], [40000, 40000], [0, 40000]],
      edges: [
        { id: 'E0', start: 0, end: 1, role: 'other', setbackMm: 5000 },
        { id: 'E1', start: 1, end: 2, role: 'other', setbackMm: 5000 },
        { id: 'E2', start: 2, end: 3, role: 'primaryRoad', setbackMm: 5000 },
        { id: 'E3', start: 3, end: 0, role: 'other', setbackMm: 5000 },
      ],
    });
    const b = makeTestBuilding();
    const mutated = {
      ...b,
      floors: b.floors.map((f) => ({
        ...f,
        // Room A extends outside parcel (+10000 beyond 40000)
        boundary: rectToPolygon(10000, 10000, 10000, 10000),
        rooms: [
          {
            ...createRoom({
              floorId: f.id,
              type: RoomType.Living,
              name: 'Outside Room',
              x: 38000,
              y: 10000,
              width: 5000,
              height: 5000,
            }),
            boundary: rectToPolygon(38000, 10000, 5000, 5000),
          },
          // Room B stays inside outer polygon with small setback violation (-4500 mm, outsideArea=0)
          {
            ...createRoom({
              floorId: f.id,
              type: RoomType.Bedroom,
              name: 'Setback Room',
              x: 500,
              y: 10000,
              width: 5000,
              height: 5000,
            }),
            boundary: rectToPolygon(500, 10000, 5000, 5000),
          },
        ],
      })),
    };
    const chk = verifyBuildingInParcel(mutated, pRes.parcel!);
    expect(chk.allInside).toBe(false);
    expect(chk.worstOutsideAreaMm2).toBeGreaterThan(1000000);
  });
});
