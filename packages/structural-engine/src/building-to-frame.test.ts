import { describe, expect, it } from 'vitest';
import { createBuilding, Direction, ColumnShape } from '@ai-floor-planner/core';
import { analyzeFrame } from './analyze-frame.js';
import { buildingToFrame } from './building-to-frame.js';
import { evaluateStructuralDesign, optimizeSectionSizes } from './code-checks.js';
import { solveFrame } from './ts-fea-solver.js';

function createFourFlatTower(floorsCount = 5) {
  const boundary = {
    points: [
      { x: 0, y: 0 },
      { x: 24_000, y: 0 },
      { x: 24_000, y: 20_000 },
      { x: 0, y: 20_000 },
    ],
  };

  const xs = [0, 4800, 9600, 14400, 19200, 24000];
  const ys = [0, 4000, 8000, 12000, 16000, 20000]; // 6x6 = 36 columns per floor

  const building = createBuilding({
    projectId: 'proj-tower',
    name: '4-Flat Residential Tower',
    site: {
      plotWidth: 30_000,
      plotDepth: 26_000,
      roadFacing: Direction.North,
      plannedFloorCount: floorsCount,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: Array.from({ length: floorsCount }, (_, level) => ({
      buildingId: 'proj-tower',
      level,
      floorHeight: 3050,
      name: level === 0 ? 'Stilt Floor' : `Floor ${level}`,
      boundary,
    })),
  });

  return {
    ...building,
    floors: building.floors.map(fl => ({
      ...fl,
      columns: xs.flatMap((x, ix) =>
        ys.map((y, iy) => ({
          id: `col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('buildingToFrame and RCC code checks', () => {
  it('derives and solves a 5-story 36-column 4-flat tower in < 500ms', async () => {
    const tower = createFourFlatTower(5);
    const t0 = performance.now();
    const derived = buildingToFrame(tower, {
      designCode: 'IS 456:2000 + IS 1893:2016',
      seismicZone: 'IV',
      concreteGrade: 'M30',
      steelGrade: 'Fe500',
    });
    const fea = solveFrame(derived.frame);
    const evalResult = evaluateStructuralDesign(derived, fea);
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(500);
    expect(derived.columns.length).toBe(180);
    expect(derived.beams.length).toBeGreaterThanOrEqual(30);
    expect(evalResult.baseShearKn).toBeGreaterThan(0);
    expect(evalResult.maxDriftRatio).toBeGreaterThan(0);
    expect(evalResult.maxDcRatio).toBeGreaterThan(0);
    expect(evalResult.concreteM3).toBeGreaterThan(0);
    expect(evalResult.steelMt).toBeGreaterThan(0);
    expect(evalResult.stories).toHaveLength(5);
    expect(evalResult.footings).toHaveLength(36);
    for (const c of fea.cases) {
      expect(c.normalizedFreeResidual).toBeLessThan(1e-8);
    }
  });

  it('auto-generates a connected grid when floors have no columns or beams', async () => {
    const bare = createBuilding({
      projectId: 'proj-bare',
      name: 'Bare Architectural Building',
      site: {
        plotWidth: 20_000,
        plotDepth: 16_000,
        roadFacing: Direction.North,
        plannedFloorCount: 2,
        setbacks: { front: 2000, rear: 2000, left: 2000, right: 2000 },
      },
      floors: [
        {
          buildingId: 'proj-bare',
          level: 0,
          floorHeight: 3100,
          name: 'Ground Floor',
          boundary: { points: [{ x: 2000, y: 2000 }, { x: 18000, y: 2000 }, { x: 18000, y: 14000 }, { x: 2000, y: 14000 }] },
        },
        {
          buildingId: 'proj-bare',
          level: 1,
          floorHeight: 3100,
          name: 'First Floor',
          boundary: { points: [{ x: 2000, y: 2000 }, { x: 18000, y: 2000 }, { x: 18000, y: 14000 }, { x: 2000, y: 14000 }] },
        },
      ],
    });

    const derived = buildingToFrame(bare, { designCode: 'ACI 318', seismicZone: 'III', concreteGrade: 'M25' });
    const fea = await analyzeFrame(derived.frame, 'builtin-fea');
    const evalResult = evaluateStructuralDesign(derived, fea);

    expect(derived.columns.length).toBeGreaterThanOrEqual(20);
    expect(derived.beams.length).toBeGreaterThanOrEqual(30);
    expect(evalResult.designCode).toBe('ACI_318');
    expect(evalResult.baseShearKn).toBeGreaterThan(0);
    expect(evalResult.boq.concreteM3).toBeGreaterThan(0);
  });

  it('optimizes failing sections when column sizes are undersized under severe seismic load', async () => {
    const tower = createFourFlatTower(8);
    // Force slender columns so some exceed D/C > 0.95 or drift > 0.0040
    const slender = {
      ...tower,
      floors: tower.floors.map(f => ({
        ...f,
        columnWidthMm: 230,
        columnDepthMm: 300,
        columns: f.columns.map(c => ({ ...c, width: 230, depth: 300 })),
      })),
    };

    const opt = await optimizeSectionSizes(slender, {
      designCode: 'Eurocode 2',
      seismicZone: 'V',
      concreteGrade: 'M25',
      steelGrade: 'Fe415',
      solverBackend: 'builtin-fea',
    });

    expect(opt.optimizedCount).toBeGreaterThan(0);
    expect(opt.evaluation.maxDcRatio).toBeLessThanOrEqual(opt.previousMaxDc);
  });
});
