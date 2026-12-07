import { describe, expect, it } from 'vitest';
import {
  ColumnShape,
  DaylightLevel,
  Direction,
  DoorType,
  PlotShape,
  PrivacyLevel,
  RoomType,
  StairType,
  SwingDirection,
  WallType,
  WindowType,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import { analyzeFrame, buildingToFrame, evaluateStructuralDesign } from '@ai-floor-planner/structural-engine';
import { autoRerouteClashes, buildFederatedBimModel } from '../index.js';

function rectPoly(x: number, y: number, w: number, h: number) {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function makeStory(
  level: number,
  floorHeight: number,
  floorUse: Floor['floorUse'],
  name: string,
): Floor {
  const floorId = `floor_${level}`;
  return {
    id: floorId,
    buildingId: 'bldg_stage_y_bsmt',
    level,
    name,
    floorHeight,
    floorUse,
    boundary: rectPoly(0, 0, 14000, 11000),
    rooms: [
      {
        id: `living_${level}`,
        floorId,
        type: floorUse === 'BASEMENT' || floorUse === 'STILT_PARKING' ? RoomType.Parking : RoomType.Living,
        name: floorUse === 'BASEMENT' ? 'Basement Parking' : 'Living Room',
        boundary: rectPoly(0, 0, 7000, 5500),
        x: 0,
        y: 0,
        width: 7000,
        height: 5500,
        rotation: 0,
        area: 38.5,
        priority: 1,
        tags: [],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        unitId: floorUse === 'RESIDENTIAL' ? 'UNIT-A' : undefined,
      },
      {
        id: `bed_${level}`,
        floorId,
        type: floorUse === 'BASEMENT' || floorUse === 'STILT_PARKING' ? RoomType.ServiceShaft : RoomType.Bedroom,
        name: floorUse === 'BASEMENT' ? 'Basement Pump Room' : 'Master Bedroom',
        boundary: rectPoly(7000, 0, 7000, 5500),
        x: 7000,
        y: 0,
        width: 7000,
        height: 5500,
        rotation: 0,
        area: 38.5,
        priority: 2,
        tags: [],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.High,
        ventilationRequired: true,
        isFixed: false,
        unitId: floorUse === 'RESIDENTIAL' ? 'UNIT-A' : undefined,
      },
      {
        id: `corridor_${level}`,
        floorId,
        type: RoomType.Corridor,
        name: 'Lift & Stair Lobby',
        boundary: rectPoly(4500, 5500, 5000, 5500),
        x: 4500,
        y: 5500,
        width: 5000,
        height: 5500,
        rotation: 0,
        area: 27.5,
        priority: 5,
        tags: ['core'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Low,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        spaceUse: 'COMMON',
      },
    ],
    walls: [
      {
        id: `w_s_${level}`,
        floorId,
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 14000, y: 0 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`living_${level}`, `bed_${level}`],
        hasOpening: true,
        loadBearing: true,
      },
      {
        id: `w_n_${level}`,
        floorId,
        startPoint: { x: 14000, y: 11000 },
        endPoint: { x: 0, y: 11000 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`corridor_${level}`],
        hasOpening: true,
        loadBearing: true,
      },
    ],
    doors: [
      {
        id: `d_${level}`,
        floorId,
        wallId: `w_s_${level}`,
        position: { x: 3500, y: 0 },
        width: 1050,
        height: 2100,
        type: DoorType.Double,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [`living_${level}`, `corridor_${level}`],
        placement: 'exterior',
      },
    ],
    windows: [
      {
        id: `win_${level}`,
        floorId,
        wallId: `w_s_${level}`,
        position: { x: 10500, y: 0 },
        width: 1800,
        height: 1350,
        sillHeight: 900,
        type: WindowType.Sliding,
        roomId: `bed_${level}`,
        placement: 'exterior',
      },
    ],
    stairs: [
      {
        id: `stair_${level}`,
        floorId,
        type: StairType.UShaped,
        boundary: rectPoly(5000, 6200, 2600, 3800),
        x: 5000,
        y: 6200,
        width: 2600,
        length: 3800,
        direction: Direction.North,
        riserCount: 18,
        riserHeight: Math.round(floorHeight / 18),
        treadDepth: 280,
        landingWidth: 1200,
        connectsFloors: [level, level + 1],
      },
    ],
    columns: [
      { id: `c1_${level}`, floorId, position: { x: 0, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c2_${level}`, floorId, position: { x: 7000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c3_${level}`, floorId, position: { x: 14000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c4_${level}`, floorId, position: { x: 0, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c5_${level}`, floorId, position: { x: 7000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c6_${level}`, floorId, position: { x: 14000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
    ],
  };
}

describe('Stage Y: Basement Split-AC Suppression, Footings & Fast 0-Clash Reroute', () => {
  it('omits Split-AC on BASEMENT/STILT/ROOF stories and achieves 0 hard clashes with >= 2400mm headroom in < 2000ms', async () => {
    const building: Building = {
      id: 'bldg_stage_y_bsmt',
      projectId: 'proj_stage_y_bsmt',
      name: 'Stage Y Basement + Stilt + Residential + Roof Tower',
      site: {
        id: 'site_1',
        plotBoundary: rectPoly(-1500, -1500, 17000, 14000),
        plotWidth: 17000,
        plotDepth: 14000,
        plotArea: 238,
        plotShape: PlotShape.Rectangular,
        orientation: 0,
        setbacks: { front: 1500, rear: 1500, left: 1500, right: 1500 },
        accessPoints: [],
        roadFacing: Direction.South,
        plannedFloorCount: 4,
      },
      floors: [
        makeStory(-1, 3300, 'BASEMENT', 'Basement Level -1'),
        makeStory(0, 3200, 'STILT_PARKING', 'Stilt Parking Level'),
        makeStory(1, 3050, 'RESIDENTIAL', 'Typical Floor 01'),
        makeStory(2, 3000, 'ROOF', 'Terrace Roof'),
      ],
      metadata: {},
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const derived = buildingToFrame(building, {});
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const structural = evaluateStructuralDesign(derived, analyzed);

    // Core shear-wall raft/strip footings & column footings must anchor at or below story 0 frameBaseZ
    const raftFootings = structural.structural3dModel.concreteElements.filter(
      (e) => e.memberType === 'FOOTING' && e.id.startsWith('RAFT_'),
    );
    expect(raftFootings.length).toBeGreaterThanOrEqual(1);
    const col0MinZ = Math.min(
      ...structural.structural3dModel.concreteElements
        .filter((e) => e.memberType === 'COLUMN' && e.storyIndex === 0)
        .map((e) => e.minMm[2]),
    );
    for (const r of raftFootings) {
      expect(r.maxMm[2]).toBeLessThanOrEqual(col0MinZ + 5);
    }

    const model = await buildFederatedBimModel({ building, currency: 'INR', rerouteClashes: false });
    const nonCondHvac = [
      ...model.mep.equipment.filter(
        (e) =>
          (e.kind === 'HVAC_IDU' || e.kind === 'HVAC_ODU') &&
          /basement|stilt|roof/i.test(e.storyName || ''),
      ),
      ...model.mep.segments.filter(
        (s) => s.kind === 'HVAC_REFRIGERANT' && /basement|stilt|roof/i.test(s.storyName || ''),
      ),
    ];
    expect(nonCondHvac).toHaveLength(0);

    const tReroute = performance.now();
    const rerouted = autoRerouteClashes(model.mep.segments, structural);
    const elapsedMs = performance.now() - tReroute;

    expect(rerouted.summary.hardClashesAfter).toBe(0);
    expect(rerouted.summary.minClearHeadroomMm).toBeGreaterThanOrEqual(2400);
    expect(elapsedMs).toBeLessThan(2000);
  }, 15_000);
});
