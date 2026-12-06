import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, RoomType, createBuilding, type Building } from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  buildPart2Outputs,
  convergeStructuralDesignTo85Plus,
  evaluateStructuralDesign,
  scoreStructuralDesign,
  type FrameModel,
} from '../index.js';

function makeOrientedColumnCantilever(orientationDeg: number): FrameModel {
  return {
    nodes: [
      { id: 'N0', positionMm: [0, 0, 0], restraints: [true, true, true, true, true, true] },
      { id: 'N1', positionMm: [0, 0, 3000], restraints: [false, false, false, false, false, false] },
    ],
    elements: [
      {
        id: 'C1',
        start: 'N0',
        end: 'N1',
        widthMm: 300,
        depthMm: 600,
        localAxisAngleDeg: orientationDeg,
        elasticModulusMpa: 27386,
        poissonRatio: 0.2,
        memberRole: 'COLUMN',
      },
    ],
    loadCases: [
      { id: 'FX', nodalLoads: [{ nodeId: 'N1', components: [10000, 0, 0, 0, 0, 0] }] },
      { id: 'FY', nodalLoads: [{ nodeId: 'N1', components: [0, 10000, 0, 0, 0, 0] }] },
    ],
  };
}

function makeCoreBuilding(opts: {
  readonly name: string;
  readonly stories: number;
  readonly nx?: number;
  readonly ny?: number;
  readonly bx?: number;
  readonly by?: number;
  readonly sbcKnM2?: number;
}): Building {
  const nx = opts.nx ?? 4;
  const ny = opts.ny ?? 3;
  const bx = opts.bx ?? 4200;
  const by = opts.by ?? 3800;
  const w = (nx - 1) * bx;
  const d = (ny - 1) * by;
  const boundary = {
    points: [
      { x: 0, y: 0 },
      { x: w, y: 0 },
      { x: w, y: d },
      { x: 0, y: d },
    ],
  };
  const bld = createBuilding({
    name: opts.name,
    projectId: opts.name.toLowerCase().replace(/[^a-z0-9]/g, '-'),
    site: {
      plotWidth: w,
      plotDepth: d,
      plannedFloorCount: opts.stories,
      roadFacing: Direction.North,
      setbacks: { front: 0, rear: 0, left: 0, right: 0 },
    },
    floors: Array.from({ length: opts.stories }, (_, level) => ({
      buildingId: 'univ-bld',
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Stilt / Ground' : level === opts.stories - 1 ? 'Terrace' : `Level ${level + 1}`,
      floorUse: level === opts.stories - 1 ? ('ROOF' as const) : level === 0 && opts.stories >= 5 ? ('STILT_PARKING' as const) : ('RESIDENTIAL' as const),
      boundary,
      rooms: [
        {
          id: `lift_${level}`,
          floorId: `fl_${level}`,
          name: 'Passenger Lift 01',
          type: RoomType.Lift,
          architecturalRole: 'LIFT_SHAFT',
          spaceUse: 'CORE',
          x: bx * 1.1,
          y: by * 0.85,
          width: 1800,
          height: 1800,
          area: 1800 * 1800,
          boundary: {
            points: [
              { x: bx * 1.1, y: by * 0.85 },
              { x: bx * 1.1 + 1800, y: by * 0.85 },
              { x: bx * 1.1 + 1800, y: by * 0.85 + 1800 },
              { x: bx * 1.1, y: by * 0.85 + 1800 },
            ],
          },
          tags: [],
        },
        {
          id: `stair_${level}`,
          floorId: `fl_${level}`,
          name: 'Fire Staircase 01',
          type: RoomType.Staircase,
          architecturalRole: 'STAIR_ENCLOSURE',
          spaceUse: 'CORE',
          x: bx * 1.6,
          y: by * 0.85,
          width: 2400,
          height: 2100,
          area: 2400 * 2100,
          boundary: {
            points: [
              { x: bx * 1.6, y: by * 0.85 },
              { x: bx * 1.6 + 2400, y: by * 0.85 },
              { x: bx * 1.6 + 2400, y: by * 0.85 + 2100 },
              { x: bx * 1.6, y: by * 0.85 + 2100 },
            ],
          },
          tags: [],
        },
      ],
      walls: [
        { id: `w_t_${level}`, floorId: `fl_${level}`, startPoint: { x: 0, y: 0 }, endPoint: { x: w, y: 0 }, thickness: 230, type: 'external', wallUse: 'EXTERNAL', roomIds: [], hasOpening: false } as never,
        { id: `w_b_${level}`, floorId: `fl_${level}`, startPoint: { x: 0, y: d }, endPoint: { x: w, y: d }, thickness: 230, type: 'external', wallUse: 'EXTERNAL', roomIds: [], hasOpening: false } as never,
        { id: `w_l_${level}`, floorId: `fl_${level}`, startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: d }, thickness: 230, type: 'external', wallUse: 'EXTERNAL', roomIds: [], hasOpening: false } as never,
        { id: `w_r_${level}`, floorId: `fl_${level}`, startPoint: { x: w, y: 0 }, endPoint: { x: w, y: d }, thickness: 230, type: 'external', wallUse: 'EXTERNAL', roomIds: [], hasOpening: false } as never,
      ],
    })),
  });

  // Intentionally include columns intruding inside the lift & stair to verify keep-out clearance
  return {
    ...bld,
    floors: bld.floors.map(f => ({
      ...f,
      columns: [
        ...Array.from({ length: nx }, (_, ix) => ix).flatMap(ix =>
          Array.from({ length: ny }, (_, iy) => ({
            id: `${f.id}-C-${ix}-${iy}`,
            floorId: f.id,
            position: { x: ix * bx, y: iy * by },
            width: 300,
            depth: 450,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          })),
        ),
        {
          id: `${f.id}-INTRUDE-LIFT`,
          floorId: f.id,
          position: { x: bx * 1.1 + 900, y: by * 0.85 + 900 },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        },
        {
          id: `${f.id}-INTRUDE-STAIR`,
          floorId: f.id,
          position: { x: bx * 1.6 + 1200, y: by * 0.85 + 1000 },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        },
      ],
    })),
  };
}

describe('Universal Geometry, Wall-Flush Orientation, Level-PCC Stepped Footings & 85+ Convergence', () => {
  it('aligns strong bending axis identically in TS FEA and PyNiteFEA across 0° and 90°', async () => {
    const res0Ts = await analyzeFrame(makeOrientedColumnCantilever(0), 'builtin-fea');
    const fx0 = res0Ts.cases.find(c => c.id === 'FX')!.nodes.find(n => n.id === 'N1')!.displacement[0]!;
    const fy0 = res0Ts.cases.find(c => c.id === 'FY')!.nodes.find(n => n.id === 'N1')!.displacement[1]!;
    expect(Math.abs(fx0)).toBeGreaterThan(Math.abs(fy0) * 3); // 0° = depth along Y => stiffer along Y

    const res90Ts = await analyzeFrame(makeOrientedColumnCantilever(90), 'builtin-fea');
    const fx90 = res90Ts.cases.find(c => c.id === 'FX')!.nodes.find(n => n.id === 'N1')!.displacement[0]!;
    const fy90 = res90Ts.cases.find(c => c.id === 'FY')!.nodes.find(n => n.id === 'N1')!.displacement[1]!;
    expect(Math.abs(fy90)).toBeGreaterThan(Math.abs(fx90) * 3); // 90° = depth along X => stiffer along X

    // Verify PyNite sidecar if online on 8100
    const solverUrl = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';
    let online = false;
    try {
      const h = await fetch(`${solverUrl}/health`, { signal: AbortSignal.timeout(1500) });
      online = h.ok;
    } catch {
      online = false;
    }
    if (online) {
      const res0Py = await analyzeFrame(makeOrientedColumnCantilever(0), 'pynite', solverUrl);
      const px0 = res0Py.cases.find(c => c.id === 'FX')!.nodes.find(n => n.id === 'N1')!.displacement[0]!;
      const py0 = res0Py.cases.find(c => c.id === 'FY')!.nodes.find(n => n.id === 'N1')!.displacement[1]!;
      expect(Math.abs(px0)).toBeGreaterThan(Math.abs(py0) * 3);

      const res90Py = await analyzeFrame(makeOrientedColumnCantilever(90), 'pynite', solverUrl);
      const px90 = res90Py.cases.find(c => c.id === 'FX')!.nodes.find(n => n.id === 'N1')!.displacement[0]!;
      const py90 = res90Py.cases.find(c => c.id === 'FY')!.nodes.find(n => n.id === 'N1')!.displacement[1]!;
      expect(Math.abs(py90)).toBeGreaterThan(Math.abs(px90) * 3);
    }
  });

  it('clears intruding core columns, enforces bi-directional balance, levels PCC datum (0 mm variance), and converges > 85 on Rectangular G+4', async () => {
    const bld = makeCoreBuilding({ name: 'Universal Rect G+4', stories: 5, nx: 4, ny: 3, bx: 4200, by: 3600 });
    const derived0 = buildingToFrame(bld, { designCode: 'IS_456_1893', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500', sbcKnM2: 200 });

    expect(derived0.geometryAudit.columnsIntrudingLifts).toBe(0);
    expect(derived0.geometryAudit.columnsIntrudingStairs).toBe(0);
    expect(derived0.geometryAudit.columnsIntrudingDucts).toBe(0);
    expect(derived0.geometryAudit.xOrientedCols).toBeGreaterThan(0);
    expect(derived0.geometryAudit.yOrientedCols).toBeGreaterThan(0);

    const a0 = await analyzeFrame(derived0.frame, 'builtin-fea');
    const e0 = evaluateStructuralDesign(derived0, a0);
    const r0 = scoreStructuralDesign(e0, bld);
    const conv = await convergeStructuralDesignTo85Plus(bld, {
      options: { designCode: 'IS_456_1893', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500', sbcKnM2: 200 },
      derived: derived0,
      analysis: a0,
      evaluation: e0,
      rating: r0,
    }, { verifyBackend: 'builtin-fea' });

    expect(conv.rating.totalScore).toBeGreaterThan(85);
    expect(conv.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.004);
    expect(conv.evaluation.ductileAudit.strongColumnWeakBeamPassPct).toBe(100);

    const p2 = buildPart2Outputs(bld, conv.derived, conv.analysis, conv.evaluation, conv.rating, { sbcKnM2: 200 });
    expect(p2.foundation.footingBottomVarianceMm).toBe(0);
    const pads = p2.foundation.footings.filter(f => f.kind === 'PAD');
    for (const pad of pads) {
      expect(pad.pccTopElevationMm).toBe(p2.foundation.uniformPccTopElevationMm);
      expect(pad.baseBottomElevationMm).toBe(p2.foundation.uniformPccTopElevationMm);
      expect(pad.baseDepthMm).toBeGreaterThanOrEqual(300);
      expect(pad.pedestalDepthMm).toBeGreaterThanOrEqual(150);
    }
    for (const tb of p2.foundation.tieBeams) {
      expect(tb.topElevationMm).toBe(0);
      const tbBottom = tb.topElevationMm - tb.depthMm;
      for (const ftg of p2.foundation.footings) {
        expect(tbBottom).toBeGreaterThanOrEqual(ftg.pedestalTopElevationMm ?? -9999);
      }
    }
  });
});
