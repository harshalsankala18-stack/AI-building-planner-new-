import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, RoomType, createBuilding, createRoom, type Building } from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateFrameConnectivity,
  evaluateStructuralDesign,
  optimizeLeastMaterialStructure,
  scoreStructuralDesign,
} from '../index.js';
import { createAuditC24BenchmarkBuilding } from './fixtures/audit-c24-fixture.js';

function makeDisconnectedSplitBuilding(): Building {
  const projectId = 'phase-b-disconnected-split';
  const base = createBuilding({
    projectId,
    name: 'Split Courtyard Disconnected Frame',
    site: { plotWidth: 20_000, plotDepth: 20_000, roadFacing: Direction.South },
    floors: [0, 1].map((level) => ({
      buildingId: projectId,
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Ground' : 'First',
      floorUse: 'RESIDENTIAL' as const,
      boundary: { points: [{ x: 0, y: 0 }, { x: 16_000, y: 0 }, { x: 16_000, y: 18_000 }, { x: 0, y: 18_000 }] },
    })),
  });

  // Two inhabited strips (y=0..4000 and y=12000..16000) separated by a full-width open courtyard/setback (y=4000..12000)
  // Plus a detached pier column at (16000, 8000) inside an isolated balcony pad so orthogonal beams cannot bridge the wings.
  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms: [
        createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: 'South Wing', x: 0, y: 0, width: 12_000, height: 4000 }),
        {
          ...createRoom({ floorId: fl.id, type: RoomType.Garden, name: 'Open Courtyard Void', x: 0, y: 4000, width: 14_000, height: 8000 }),
          openToSky: true,
        },
        createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'North Wing', x: 0, y: 12_000, width: 12_000, height: 4000 }),
        createRoom({ floorId: fl.id, type: RoomType.Balcony, name: 'Isolated Porch', x: 15_000, y: 7000, width: 1000, height: 2000 }),
      ],
      columns: [
        // South wing (6 cols)
        ...[0, 6000, 12_000].flatMap((x) => [0, 4000].map((y, iy) => ({
          id: `sw_${fl.level}_${x}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        }))),
        // North wing (6 cols)
        ...[0, 6000, 12_000].flatMap((x) => [12_000, 16_000].map((y, iy) => ({
          id: `nw_${fl.level}_${x}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        }))),
        // Isolated wing pier
        {
          id: `iso_${fl.level}`,
          floorId: fl.id,
          position: { x: 15_500, y: 8000 },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        },
      ],
    })),
  };
}

describe('Phase B — Audit project af4f8c38 connectivity & infeasibility gating', () => {
  it('resolves af4f8c38 rev 1 into a single orthogonal connected component per floor with 0 isolated nodes and preserves (23500,26300) beams', async () => {
    const building = createAuditC24BenchmarkBuilding();
    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const connectivity = evaluateFrameConnectivity(derived);

    expect(connectivity.connected).toBe(true);
    expect(connectivity.status).toBe('PASS');
    expect(connectivity.affectedFloors).toEqual([]);
    expect(connectivity.isolatedColumns).toEqual([]);

    for (let flIdx = 0; flIdx < building.floors.length; flIdx++) {
      const flConn = connectivity.floors[flIdx]!;
      const expectedCols = flIdx < 3 ? 39 : 7;
      const expectedBeams = flIdx < 3 ? 45 : 8;
      expect(flConn.columnCount).toBe(expectedCols);
      expect(flConn.beamCount).toBe(expectedBeams);
      expect(flConn.componentSizes).toEqual([expectedCols]);
      expect(flConn.isolatedColumnTags).toEqual([]);
      expect(flConn.framingStatus).toBe('CONNECTED');

      const floorBeams = derived.beams.filter((b) => b.floorIndex === flIdx);
      for (const bm of floorBeams) {
        expect(Math.min(Math.abs(bm.startMm[0] - bm.endMm[0]), Math.abs(bm.startMm[1] - bm.endMm[1]))).toBeLessThanOrEqual(5);
      }

      if (flIdx < 3) {
        const c24Beams = floorBeams.filter(
          (bm) =>
            (Math.abs(bm.startMm[0] - 23_500) <= 5 && Math.abs(bm.startMm[1] - 26_300) <= 5) ||
            (Math.abs(bm.endMm[0] - 23_500) <= 5 && Math.abs(bm.endMm[1] - 26_300) <= 5),
        );
        expect(c24Beams).toHaveLength(3);
        const coordPairs = c24Beams.map((bm) => [bm.startMm, bm.endMm].map((p) => `${p[0]},${p[1]}`).sort().join('->')).sort();
        expect(coordPairs).toEqual([
          '19700,26300->23500,26300',
          '23500,26300->23500,33500',
          '23500,26300->28000,26300',
        ]);
      }
    }

    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    expect(evaluation.connectivityAudit.connected).toBe(true);
    expect(evaluation.overallStatus).toBe('PASS');
    expect(evaluation.geometryAudit?.columnsIntrudingLifts ?? 0).toBe(0);
    expect(evaluation.geometryAudit?.columnsIntrudingStairs ?? 0).toBe(0);
    expect(evaluation.geometryAudit?.columnsIntrudingDucts ?? 0).toBe(0);

    // Reconciled terrace (floorIndex 3) covers ONLY enclosed OHWT + Mumty structures (62.92 m2 slab, 7 OHWT cols, 8 beams, 12 core shear walls)
    const terraceSlabs = evaluation.slabs.filter((s) => s.floorIndex === 3);
    const terraceSlabAreaM2 = terraceSlabs.reduce((sum, s) => sum + s.areaM2, 0);
    expect(terraceSlabAreaM2).toBeCloseTo(62.92, 1);
    expect(evaluation.shearWalls.filter((sw) => sw.floorIndex === 3)).toHaveLength(12);
    // Superstructure stays identical (72.12 cols + 100.03 beams + 90.49 shearWalls + 309 slabs = 571.64 m3)
    // and foundation volume reconciles 1:1 with unified Part 2 combined_strap + core mat model (144.3 m3).
    expect(
      evaluation.boq.columnsConcreteM3 +
        evaluation.boq.beamsConcreteM3 +
        evaluation.boq.shearWallsConcreteM3 +
        evaluation.boq.slabsConcreteM3,
    ).toBeCloseTo(571.64, 1);
    expect(evaluation.boq.footingsConcreteM3).toBeCloseTo(evaluation.part2Foundation?.concreteM3 ?? 0, 2);
    expect(evaluation.concreteM3).toBeCloseTo(715.94, 1);
    expect(evaluation.costAndCarbon?.installedCostInr).toBeCloseTo(13_000_637, -2);
  });

  it('prevents overall PASS, grades F, and excludes disconnected frames from feasible cost ranking unless an explicit wall/slab transfer bridges components', async () => {
    const splitBuilding = makeDisconnectedSplitBuilding();
    const derived = buildingToFrame(splitBuilding, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const scorecard = scoreStructuralDesign(evaluation, splitBuilding);

    expect(evaluation.connectivityAudit.connected).toBe(false);
    expect(evaluation.connectivityAudit.status).toBe('FAIL');
    expect(evaluation.connectivityAudit.affectedFloors).toEqual([0, 1]);
    expect(evaluation.connectivityAudit.floors[0]!.componentSizes.length).toBeGreaterThan(1);
    expect(evaluation.connectivityAudit.isolatedColumns.length).toBeGreaterThan(0);
    expect(evaluation.connectivityAudit.unresolvedLoadPath).toContain('Disconnected structural frame');
    expect(evaluation.overallStatus).toBe('FAIL');
    expect(scorecard.grade).toBe('F');

    const opt = await optimizeLeastMaterialStructure(splitBuilding, {
      concreteGrades: ['M25', 'M30'],
      steelGrades: ['Fe500'],
      maxIterations: 2,
    });
    expect(opt.feasible).toBe(false);
    expect(opt.candidates.every((c) => c.feasible === false)).toBe(true);

    // If an explicit WALL or SLAB transfer system is modeled in frame.elements linking the components, recognize it cleanly
    const floor0 = evaluation.connectivityAudit.floors[0]!;
    const firstRoot = floor0.components[0]!.nodeIds[0]!;
    const transferDerived = {
      ...derived,
      frame: {
        ...derived.frame,
        elements: [
          ...derived.frame.elements,
          ...floor0.components.slice(1).map((comp, idx) => ({
            id: `TX_WALL_${idx}`,
            start: firstRoot,
            end: comp.nodeIds[0]!,
            widthMm: 230,
            depthMm: 3000,
            elasticModulusMpa: 27386,
            poissonRatio: 0.2,
            memberRole: 'WALL' as const,
          })),
        ],
      },
    };
    const transferConn = evaluateFrameConnectivity(transferDerived);
    expect(transferConn.floors[0]!.connected).toBe(true);
    expect(transferConn.floors[0]!.alternativeModeledElements.map((e) => e.id)).toContain('TX_WALL_0');
    expect(transferConn.alternativeSystemsModeled).toContain('WALL');
  }, 60_000);

  it('marks an empty required structural level (0 cols, 0 beams) as UNVERIFIED_EMPTY_LEVEL and fails overallStatus and Grade F', async () => {
    const projectId = 'phase-b-empty-required-level';
    const base = createBuilding({
      projectId,
      name: 'Empty Required Floor 1',
      site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
      floors: [0, 1].map((level) => ({
        buildingId: projectId,
        level,
        floorHeight: 3000,
        name: level === 0 ? 'Stilt Parking' : 'Typical Floor 1',
        floorUse: (level === 0 ? 'STILT_PARKING' : 'RESIDENTIAL') as 'STILT_PARKING' | 'RESIDENTIAL',
        boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
      })),
    });

    const building: Building = {
      ...base,
      floors: [
        {
          ...base.floors[0]!,
          rooms: [createRoom({ floorId: base.floors[0]!.id, type: RoomType.Parking, name: 'Stilt Bay', x: 0, y: 0, width: 12_000, height: 10_000 })],
          columns: [0, 6000, 12_000].flatMap((x) =>
            [0, 5000, 10_000].map((y, iy) => ({
              id: `c_0_${x}_${iy}`,
              floorId: base.floors[0]!.id,
              position: { x, y },
              width: 300,
              depth: 450,
              shape: ColumnShape.Rectangle,
              isStructural: true,
            })),
          ),
        },
        {
          // Required residential floor accidentally left completely unframed and empty
          ...base.floors[1]!,
          rooms: [],
          walls: [],
          columns: [],
          beams: [],
        },
      ],
    };

    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const scorecard = scoreStructuralDesign(evaluation, building);

    expect(evaluation.connectivityAudit.connected).toBe(false);
    expect(evaluation.connectivityAudit.status).toBe('FAIL');
    expect(evaluation.connectivityAudit.affectedFloors).toEqual([1]);
    expect(evaluation.connectivityAudit.floors[0]!.framingStatus).toBe('CONNECTED');
    expect(evaluation.connectivityAudit.floors[1]!.framingStatus).toBe('UNVERIFIED_EMPTY_LEVEL');
    expect(evaluation.connectivityAudit.floors[1]!.verified).toBe(false);
    expect(evaluation.connectivityAudit.floors[1]!.connected).toBe(false);
    expect(evaluation.connectivityAudit.floors[1]!.framingReason).toContain('0 active columns and 0 framing beams');
    expect(evaluation.connectivityAudit.unresolvedLoadPath).toContain('Unverified empty structural level');
    expect(evaluation.overallStatus).toBe('FAIL');
    expect(scorecard.grade).toBe('F');
    expect(scorecard.vetoPassed).toBe(false);
  });

  it('gives an intentionally unframed level explicit INTENTIONALLY_UNFRAMED status and reason without breaking overall pass', async () => {
    const projectId = 'phase-b-intentionally-unframed-level';
    const base = createBuilding({
      projectId,
      name: 'Unframed Bare Roof Terrace',
      site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
      floors: [0, 1, 2].map((level) => ({
        buildingId: projectId,
        level,
        floorHeight: 3000,
        name: level === 0 ? 'Stilt' : level === 1 ? 'First' : 'Open Terrace Datum',
        floorUse: (level === 0 ? 'STILT_PARKING' : level === 2 ? 'ROOF' : 'RESIDENTIAL') as
          | 'STILT_PARKING'
          | 'RESIDENTIAL'
          | 'ROOF',
        isUnframedLevel: level === 2 ? true : undefined,
        unframedReason:
          level === 2
            ? 'Bare open-to-sky terrace datum; roof deck slab carried by First floor framing below.'
            : undefined,
        boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
      })),
    });

    const building: Building = {
      ...base,
      floors: base.floors.map((fl) => ({
        ...fl,
        rooms:
          fl.level === 2
            ? []
            : [createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: `Hall ${fl.level}`, x: 0, y: 0, width: 12_000, height: 10_000 })],
        columns:
          fl.level === 2
            ? []
            : [0, 6000, 12_000].flatMap((x, ix) =>
                [0, 5000, 10_000].map((y, iy) => ({
                  id: `c_${fl.level}_${x}_${iy}`,
                  floorId: fl.id,
                  position: { x, y },
                  width: 450,
                  depth: 450,
                  shape: ColumnShape.Rectangle,
                  isStructural: true,
                })),
              ),
      })),
    };

    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const scorecard = scoreStructuralDesign(evaluation, building);

    expect(evaluation.connectivityAudit.connected).toBe(true);
    expect(evaluation.connectivityAudit.status).toBe('PASS');
    expect(evaluation.connectivityAudit.affectedFloors).toEqual([]);
    expect(evaluation.connectivityAudit.floors[0]!.framingStatus).toBe('CONNECTED');
    expect(evaluation.connectivityAudit.floors[1]!.framingStatus).toBe('CONNECTED');
    expect(evaluation.connectivityAudit.floors[2]!.framingStatus).toBe('INTENTIONALLY_UNFRAMED');
    expect(evaluation.connectivityAudit.floors[2]!.verified).toBe(true);
    expect(evaluation.connectivityAudit.floors[2]!.connected).toBe(true);
    expect(evaluation.connectivityAudit.floors[2]!.framingReason).toBe(
      'Bare open-to-sky terrace datum; roof deck slab carried by First floor framing below.',
    );
    expect(evaluation.overallStatus).toBe('PASS');
    expect(scorecard.vetoGates.filter((v) => !v.passed)).toEqual([]);
    expect(scorecard.grade).not.toBe('F');
  });
});
