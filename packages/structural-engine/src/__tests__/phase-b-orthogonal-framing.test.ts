import { describe, expect, it } from 'vitest';
import {
  ColumnShape,
  Direction,
  RoomType,
  createBuilding,
  createRoom,
  type Building,
  type Point,
} from '@ai-floor-planner/core';
import {
  deriveUnifiedStructuralFrame,
  detectOrthogonalFrameAxes,
} from '@ai-floor-planner/geometry-engine';
import { analyzeFrame, buildingToFrame, evaluateStructuralDesign } from '../index.js';

function rotatePoint(p: Point, angleDeg: number): Point {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Math.round(p.x * c - p.y * s),
    y: Math.round(p.x * s + p.y * c),
  };
}

function beamLocalDeltas(
  start: readonly [number, number],
  end: readonly [number, number],
  basisU: Point,
  basisV: Point,
) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const du = Math.abs(dx * basisU.x + dy * basisU.y);
  const dv = Math.abs(dx * basisV.x + dy * basisV.y);
  return { du, dv, minOffAxisMm: Math.min(du, dv) };
}

function makeRectilinearWithKeepOutAndSlightOffsets(): Building {
  const base = createBuilding({
    projectId: 'phase-b-rectilinear-c24',
    name: 'Rectilinear KeepOut Frame',
    site: { plotWidth: 26_000, plotDepth: 28_000, roadFacing: Direction.South },
    floors: [0, 1, 2].map((level) => ({
      buildingId: 'phase-b-rectilinear-c24',
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Stilt' : `Floor ${level}`,
      floorUse: level === 0 ? ('STILT_PARKING' as const) : ('RESIDENTIAL' as const),
      boundary: {
        points: [
          { x: 2000, y: 5500 },
          { x: 28_000, y: 5500 },
          { x: 28_000, y: 33_500 },
          { x: 2000, y: 33_500 },
        ],
      },
    })),
  });

  // Include columns matching the C24 (23500, 26300) neighborhood plus keep-out corridor & offset bay lines
  const gridXs = [2000, 5200, 11_800, 15_900, 19_700, 23_500, 28_000];
  const gridYs = [5500, 13_100, 19_200, 23_800, 26_300, 29_100, 33_500];

  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms: [
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.LivingRoom,
            name: 'South Living Bay',
            x: 2000,
            y: 5500,
            width: 26_000,
            height: 9280,
          }),
        },
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.Corridor,
            name: 'Central Lift Lobby',
            x: 15_200,
            y: 16_580,
            width: 11_000,
            height: 2600,
          }),
          architecturalRole: 'LIFT_LOBBY' as const,
        },
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.LivingRoom,
            name: 'North Dwelling Bay',
            x: 2000,
            y: 19_180,
            width: 26_000,
            height: 14_320,
          }),
        },
      ],
      columns: gridXs.flatMap((x, ix) =>
        gridYs.map((y, iy) => ({
          id: `col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 350,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
      // Deliberately inject legacy diagonal beam candidates touching (23500, 26300)
      beams: [
        {
          id: `diag_b41_${fl.level}`,
          floorId: fl.id,
          startPoint: { x: 28_000, y: 23_800 },
          endPoint: { x: 23_500, y: 26_300 },
          width: 300,
          depth: 450,
        },
        {
          id: `diag_b44_${fl.level}`,
          floorId: fl.id,
          startPoint: { x: 23_500, y: 26_300 },
          endPoint: { x: 28_000, y: 29_100 },
          width: 300,
          depth: 450,
        },
        {
          id: `diag_b46_${fl.level}`,
          floorId: fl.id,
          startPoint: { x: 28_000, y: 19_200 },
          endPoint: { x: 23_500, y: 26_300 },
          width: 300,
          depth: 450,
        },
      ],
    })),
  };
}

function makeRotatedRectangularBuilding(angleDeg = 28): Building {
  const localBoundary: Point[] = [
    { x: 0, y: 0 },
    { x: 16_000, y: 0 },
    { x: 16_000, y: 12_000 },
    { x: 0, y: 12_000 },
  ];
  const worldBoundary = localBoundary.map((p) => rotatePoint(p, angleDeg));
  const uStations = [0, 4000, 8000, 12_000, 16_000];
  const vStations = [0, 4000, 8000, 12_000];

  const base = createBuilding({
    projectId: 'phase-b-rotated-28',
    name: 'Rotated 28deg Rectangular Tower',
    site: {
      plotWidth: 24_000,
      plotDepth: 24_000,
      roadFacing: Direction.South,
      plotBoundary: { points: worldBoundary },
    },
    floors: [0, 1].map((level) => ({
      buildingId: 'phase-b-rotated-28',
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Ground' : 'First',
      floorUse: 'RESIDENTIAL' as const,
      boundary: { points: worldBoundary },
    })),
  });

  const rectPoly = (x0: number, y0: number, x1: number, y1: number) => ({
    points: [
      rotatePoint({ x: x0, y: y0 }, angleDeg),
      rotatePoint({ x: x1, y: y0 }, angleDeg),
      rotatePoint({ x: x1, y: y1 }, angleDeg),
      rotatePoint({ x: x0, y: y1 }, angleDeg),
    ],
  });

  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms: [
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.LivingRoom,
            name: 'West Hall',
            x: 0,
            y: 0,
            width: 8000,
            height: 12_000,
          }),
          boundary: rectPoly(0, 0, 8000, 12_000),
        },
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.Bedroom,
            name: 'East Suite',
            x: 8000,
            y: 0,
            width: 8000,
            height: 12_000,
          }),
          boundary: rectPoly(8000, 0, 16_000, 12_000),
        },
      ],
      columns: vStations.flatMap((v, iy) =>
        uStations.map((u, ix) => ({
          id: `rot_col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: rotatePoint({ x: u, y: v }, angleDeg),
          width: 300,
          depth: 450,
          orientationDeg: angleDeg,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
      beams: [],
    })),
  };
}

describe('Phase B — Orthogonal framing enforcement across regular & rotated rectangular plots', () => {
  it('eliminates diagonal beams including legacy diagonals at (23500, 26300) and keeps orthogonal connectivity', () => {
    const building = makeRectilinearWithKeepOutAndSlightOffsets();
    const unified = deriveUnifiedStructuralFrame(building);
    expect(unified.axes.isOrthogonalPlot).toBe(true);
    expect(Math.abs(unified.axes.angleDeg)).toBeLessThan(0.5);

    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const beams = derived.beams;
    expect(beams.length).toBeGreaterThan(20);

    for (const bm of beams) {
      const { minOffAxisMm } = beamLocalDeltas(bm.startMm, bm.endMm, unified.axes.basisU, unified.axes.basisV);
      expect(minOffAxisMm).toBeLessThanOrEqual(unified.axes.toleranceMm);
    }

    const beamsTouchingC24 = beams.filter(
      (bm) =>
        (Math.abs(bm.startMm[0] - 23_500) <= 5 && Math.abs(bm.startMm[1] - 26_300) <= 5) ||
        (Math.abs(bm.endMm[0] - 23_500) <= 5 && Math.abs(bm.endMm[1] - 26_300) <= 5),
    );
    expect(beamsTouchingC24.length).toBeGreaterThanOrEqual(2);
    for (const bm of beamsTouchingC24) {
      const { minOffAxisMm } = beamLocalDeltas(bm.startMm, bm.endMm, unified.axes.basisU, unified.axes.basisV);
      expect(minOffAxisMm).toBeLessThanOrEqual(5);
    }
  });

  it('detects rotated rectangular local (u, v) axes (~28 deg), produces 0 off-axis diagonals, and solves equilibrium', async () => {
    const building = makeRotatedRectangularBuilding(28);
    const axes = detectOrthogonalFrameAxes(building.floors);
    expect(axes.isOrthogonalPlot).toBe(true);
    expect(Math.abs(axes.angleDeg - 28)).toBeLessThan(0.6);

    const unified = deriveUnifiedStructuralFrame(building);
    expect(unified.axes.isOrthogonalPlot).toBe(true);
    expect(unified.floors[0]!.columns.length).toBe(20);
    expect(unified.floors[0]!.beams.length).toBe(31);

    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    expect(derived.beams.length).toBe(62);
    for (const bm of derived.beams) {
      const { minOffAxisMm } = beamLocalDeltas(bm.startMm, bm.endMm, unified.axes.basisU, unified.axes.basisV);
      expect(minOffAxisMm).toBeLessThanOrEqual(unified.axes.toleranceMm);
    }

    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    expect(analysis.cases.length).toBeGreaterThan(0);
    for (const c of analysis.cases) {
      expect(c.normalizedFreeResidual).toBeLessThan(1e-8);
    }
    expect(evaluation.verticalEquilibriumErrorPct).toBeLessThan(1);
  });

  it('preserves non-orthogonal irregular angular plots such as y_shape_triwing', () => {
    const irregular = createBuilding({
      projectId: 'phase-b-y-shape',
      name: 'Tri-Wing Irregular',
      site: { plotWidth: 30_000, plotDepth: 30_000, roadFacing: Direction.South },
      floors: [
        {
          buildingId: 'phase-b-y-shape',
          level: 0,
          floorHeight: 3000,
          name: 'Ground',
          floorUse: 'RESIDENTIAL' as const,
          buildingShape: 'y_shape_triwing',
          boundary: {
            points: [
              { x: 0, y: 0 },
              { x: 10_000, y: 0 },
              { x: 16_000, y: 9000 },
              { x: 12_000, y: 15_000 },
              { x: 5000, y: 11_000 },
              { x: -3000, y: 15_000 },
              { x: -6000, y: 9000 },
            ],
          },
        },
      ],
    });
    const axes = detectOrthogonalFrameAxes(irregular.floors);
    expect(axes.isOrthogonalPlot).toBe(false);
  });
});
