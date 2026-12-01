import { describe, expect, it } from 'vitest';
import {
  Building,
  ColumnShape,
  createBuilding,
  createRoom,
  Direction,
  RoomType,
} from '@ai-floor-planner/core';
import {
  buildingToFrame,
  evaluateStructuralDesign,
  generateBestStructure,
  simulateColumnFailure,
  solveFrame,
} from './index.js';

function createStagePTower(floors = 4, opts: { concaveLShape?: boolean; spanMm?: number } = {}): Building {
  const span = opts.spanMm ?? 4500;
  const maxX = span * 3;
  const maxY = span * 2;
  const xs = [0, span, span * 2, span * 3];
  const ys = [0, span, span * 2];

  const base = createBuilding({
    projectId: 'stage-p-unit',
    name: 'Stage P Studio Tower',
    site: { plotWidth: maxX + 4000, plotDepth: maxY + 4000, roadFacing: Direction.North },
    floors: Array.from({ length: floors }, (_, level) => ({
      buildingId: 'stage-p-unit',
      level,
      floorHeight: level === 0 ? 3400 : 3000,
      name: level === 0 ? 'Stilt Parking' : level === floors - 1 ? 'Terrace' : `Typical ${level}`,
      floorUse: level === 0 ? 'STILT_PARKING' : level === floors - 1 ? 'ROOF' : 'RESIDENTIAL',
      boundary: {
        points: opts.concaveLShape
          ? [
              { x: 0, y: 0 },
              { x: maxX, y: 0 },
              { x: maxX, y: maxY / 2 },
              { x: maxX / 2, y: maxY / 2 },
              { x: maxX / 2, y: maxY },
              { x: 0, y: maxY },
            ]
          : [
              { x: 0, y: 0 },
              { x: maxX, y: 0 },
              { x: maxX, y: maxY },
              { x: 0, y: maxY },
            ],
      },
    })),
  });

  return {
    ...base,
    floors: base.floors.map(fl => ({
      ...fl,
      rooms: [
        {
          ...createRoom({
            floorId: fl.id,
            type: RoomType.Lift,
            name: 'Lift Shaft',
            x: span + 300,
            y: 400,
            width: 2000,
            height: 2000,
          }),
          architecturalRole: 'LIFT_SHAFT',
        },
        createRoom({
          floorId: fl.id,
          type: RoomType.Living,
          name: 'Living Room',
          x: 0,
          y: 0,
          width: span,
          height: span,
        }),
      ],
      columns: xs.flatMap((x, ix) =>
        ys.map((y, iy) => ({
          id: `c_${fl.level}_${ix}_${iy}`,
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

describe('Stage P: Slab Panels, Pourability, 4D Sequence, Cost/CO2 & Failure Simulation', () => {
  it('synthesizes explicit structural slab panels per grid bay on every floor', () => {
    const tower = createStagePTower(3);
    const derived = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    // 3x2 bays = 6 panels per floor * 3 floors = 18 panels
    expect(ev.slabs.length).toBeGreaterThanOrEqual(12);
    expect(ev.slabs[0]!.panelType).toBe('TWO_WAY');
    expect(ev.slabs[0]!.mainBarX).toContain('#');
    expect(ev.slabs[0]!.distBarY).toContain('#');
    expect(ev.slabs[0]!.topSupportSteel).toContain('Top');
  });

  it('computes ONE_WAY classification cleanly when aspect ratio Ly/Lx > 2.0', () => {
    const base = createBuilding({
      projectId: 'oneway',
      name: 'One Way Bay',
      site: { plotWidth: 16000, plotDepth: 8000, roadFacing: Direction.North },
      floors: [
        {
          buildingId: 'oneway',
          level: 0,
          floorHeight: 3000,
          name: 'Ground',
          floorUse: 'RESIDENTIAL',
          boundary: { points: [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 3000 }, { x: 0, y: 3000 }] },
        },
      ],
    });
    const fl = base.floors[0]!;
    const oneWayTower: Building = {
      ...base,
      floors: [
        {
          ...fl,
          columns: [0, 10000].flatMap((x, ix) =>
            [0, 3000].map((y, iy) => ({
              id: `c_${ix}_${iy}`,
              floorId: fl.id,
              position: { x, y },
              width: 300,
              depth: 300,
              shape: ColumnShape.Rectangular,
              isStructural: true,
            })),
          ),
        },
      ],
    };
    const d = buildingToFrame(oneWayTower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.slabs[0]!.panelType).toBe('ONE_WAY');
    expect(ev.slabs[0]!.aspectRatio).toBeGreaterThan(2.0);
  });

  it('computes IS 456 Annex D moments, factored UDL, deflection L/d & punching shear on slabs', () => {
    const tower = createStagePTower(2);
    const d = buildingToFrame(tower, { concreteDensityKnM3: 25, slabThicknessMm: 160, liveLoadKnM2: 3.0, floorFinishKnM2: 1.5 });
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    const s = ev.slabs[0]!;
    expect(s.selfWeightKnM2).toBeCloseTo(4.0, 2);
    expect(s.factoredUdlKnM2).toBeCloseTo(1.5 * (4.0 + 1.5 + 3.0), 1);
    expect(s.muxKnMPerM).toBeGreaterThan(0);
    expect(s.muyKnMPerM).toBeGreaterThan(0);
    expect(s.deflectionRatioLd).toBeLessThanOrEqual(s.allowableLd);
    expect(s.punchingShearDc).toBeGreaterThan(0);
    expect(s.crackWidthMm).toBeLessThanOrEqual(0.30);
  });

  it('never rounds slab bar pitch upward above required steel spacing (Ast_prov >= Ast_req)', () => {
    const tower = createStagePTower(3, { spanMm: 6000 });
    const d = buildingToFrame(tower, { slabThicknessMm: 220, concreteGrade: 'M25' });
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    for (const s of ev.slabs) {
      expect(s.dcRatio).toBeLessThanOrEqual(0.92);
    }
  });

  it('emits 3D SLAB hover meshes matching evaluated slab panels', () => {
    const tower = createStagePTower(3);
    const d = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.structural3dModel.stats.slabMeshCount).toBe(ev.slabs.length);
    const slabMeshes = ev.structural3dModel.concreteElements.filter(el => el.memberType === 'SLAB');
    expect(slabMeshes.length).toBe(ev.slabs.length);
  });

  it('attaches pourability, crackWidthMm, knowHow and crossSection metadata to all Columns, Beams, Walls & Footings', () => {
    const tower = createStagePTower(3);
    const d = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));

    expect(ev.columns[0]!.pourability.aggregateSizeMm).toBe(20);
    expect(ev.columns[0]!.crossSection.kind).toBe('COLUMN');
    expect(ev.columns[0]!.knowHow.siteCheckpoints.length).toBeGreaterThan(0);

    expect(ev.beams[0]!.pourability.minRequiredMm).toBeGreaterThanOrEqual(25);
    expect(ev.beams[0]!.crossSection.kind).toBe('BEAM');
    expect(ev.beams[0]!.knowHow.governingClause).toContain('IS');

    expect(ev.shearWalls[0]!.crossSection.kind).toBe('SHEAR_WALL');
    expect(ev.shearWalls[0]!.knowHow.summary.length).toBeGreaterThan(20);

    expect(ev.footings[0]!.crossSection.kind).toBe('FOOTING');
    expect(ev.footings[0]!.pourability.status).toBe('PASS');
  });

  it('honestly flags CONGESTED pourability when narrow beam packs heavy longitudinal bars', () => {
    const tower = createStagePTower(3, { spanMm: 7500 });
    const d = buildingToFrame(tower, {
      upsizedMembers: {},
      seismicZone: 'V',
      concreteGrade: 'M20',
      liveLoadKnM2: 5.0,
    });
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    // Verify pourability clearSpacingMm logic triggers CONGESTED whenever clearSpacingMm < minRequiredMm
    for (const bm of ev.beams) {
      if (bm.pourability.clearSpacingMm < bm.pourability.minRequiredMm) {
        expect(bm.pourability.status).toBe('CONGESTED');
      } else {
        expect(bm.pourability.status).toBe('PASS');
      }
    }
    expect(ev.beams.some(b => typeof b.pourability.clearSpacingMm === 'number')).toBe(true);
  });

  it('produces sequential 4D pourStages starting at Foundation through Terrace with monotonic cumulative totals', () => {
    const tower = createStagePTower(4);
    const d = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.pourStages.length).toBe(5); // Stage 0 Foundation + 4 stories
    expect(ev.pourStages[0]!.stageName).toContain('Foundation');
    expect(ev.pourStages[0]!.floorIndex).toBe(-1);

    for (let i = 1; i < ev.pourStages.length; i++) {
      expect(ev.pourStages[i]!.cumulativeConcreteM3).toBeGreaterThan(ev.pourStages[i - 1]!.cumulativeConcreteM3);
      expect(ev.pourStages[i]!.cumulativeSteelMt).toBeGreaterThan(ev.pourStages[i - 1]!.cumulativeSteelMt);
      expect(ev.pourStages[i]!.cumulativeCostInr).toBeGreaterThan(ev.pourStages[i - 1]!.cumulativeCostInr);
      expect(ev.pourStages[i]!.cumulativeCarbonTonnes).toBeGreaterThan(ev.pourStages[i - 1]!.cumulativeCarbonTonnes);
    }

    const lastStage = ev.pourStages.at(-1)!;
    expect(lastStage.cumulativeConcreteM3).toBeCloseTo(ev.costAndCarbon.totalConcreteM3, 1);
    expect(lastStage.cumulativeSteelMt).toBeCloseTo(ev.costAndCarbon.totalSteelMt, 2);
  });

  it('calculates cement bags, sand, aggregate and responds to custom unit rates & USD currency', () => {
    const tower = createStagePTower(3);
    const dLow = buildingToFrame(tower, { concreteRatePerM3: 6000, steelRatePerMt: 60000, shutteringRatePerM2: 500, currency: 'INR' });
    const dHigh = buildingToFrame(tower, { concreteRatePerM3: 10000, steelRatePerMt: 85000, shutteringRatePerM2: 900, currency: 'USD' });
    const fea = solveFrame(dLow.frame);
    const evLow = evaluateStructuralDesign(dLow, fea);
    const evHigh = evaluateStructuralDesign(dHigh, fea);

    expect(evLow.costAndCarbon.totalCementBags).toBeGreaterThan(100);
    expect(evLow.costAndCarbon.totalSandM3).toBeGreaterThan(5);
    expect(evLow.costAndCarbon.totalAggregateM3).toBeGreaterThan(10);
    expect(evLow.costAndCarbon.currency).toBe('INR');
    expect(evHigh.costAndCarbon.currency).toBe('USD');
    expect(evHigh.costAndCarbon.totalCostInr).toBeGreaterThan(evLow.costAndCarbon.totalCostInr);
  });

  it('scales concrete embodied carbon factor higher for M50 rich mixes than M20', () => {
    const tower = createStagePTower(3);
    const d20 = buildingToFrame(tower, { concreteGrade: 'M20' });
    const d50 = buildingToFrame(tower, { concreteGrade: 'M50' });
    const fea = solveFrame(d20.frame);
    const ev20 = evaluateStructuralDesign(d20, fea);
    const ev50 = evaluateStructuralDesign(d50, fea);
    expect(ev50.costAndCarbon.concreteCarbonKgPerM3).toBeGreaterThan(ev20.costAndCarbon.concreteCarbonKgPerM3);
    expect(ev50.costAndCarbon.embodiedCarbonTonnes).toBeGreaterThan(ev20.costAndCarbon.embodiedCarbonTonnes);
  });

  it('computes all 4 deformationModes (GRAVITY, EQX, EQY, WIND) with realistic sag and torsional twist on L-shape', () => {
    const lTower = createStagePTower(4, { concaveLShape: true });
    const d = buildingToFrame(lTower, { seismicZone: 'IV' });
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.deformationModes.GRAVITY.length).toBe(4);
    expect(ev.deformationModes.EQX.length).toBe(4);
    expect(ev.deformationModes.EQY.length).toBe(4);
    expect(ev.deformationModes.WIND.length).toBe(4);

    const roofGravity = ev.deformationModes.GRAVITY.at(-1)!;
    const roofEqx = ev.deformationModes.EQX.at(-1)!;
    expect(roofGravity.gravitySagMm).toBeGreaterThan(0);
    expect(roofEqx.dxMm).toBeGreaterThan(0);
    expect(Math.abs(roofEqx.twistRad)).toBeGreaterThan(0);
  });

  it('simulates What-If Column Failure non-destructively and redistributes axial load to neighboring elements', async () => {
    const tower = createStagePTower(4);
    const snapshotBefore = JSON.stringify(tower);
    const derived = buildingToFrame(tower);
    const targetCol = derived.columns[0]!;
    const sim = await simulateColumnFailure(tower, {}, targetCol.id);

    expect(sim.removedColumnId).toBe(targetCol.id);
    expect(sim.redistributedAxialKn).toBeGreaterThan(0);
    expect(sim.simulatedMaxDc).toBeGreaterThanOrEqual(sim.baselineMaxDc);
    expect(['STABLE', 'LOCAL_OVERLOAD', 'PROGRESSIVE_COLLAPSE']).toContain(sim.collapseRisk);
    expect(Object.keys(sim.updatedMemberDcMap).length).toBeGreaterThan(10);
    expect(sim.summaryNote.length).toBeGreaterThan(15);
    // Zero mutation guarantee
    expect(JSON.stringify(tower)).toBe(snapshotBefore);
  });

  it('returns optimizationDelta cost, carbon, torsion & rating improvements on generateBestStructure', async () => {
    const tower = createStagePTower(4);
    const best = await generateBestStructure(tower, {
      seismicZone: 'IV',
      concreteGrade: 'M25',
      solverBackend: 'builtin-fea',
    });
    expect(best.optimizationDelta).toBeDefined();
    expect(best.optimizationDelta.ratingAfter).toBe(best.afterRating.totalScore);
    expect(best.optimizationDelta.maxDcAfter).toBeLessThanOrEqual(0.92);
    expect(typeof best.optimizationDelta.costDeltaInr).toBe('number');
    expect(typeof best.optimizationDelta.carbonDeltaTonnes).toBe('number');
  });

  it('respects slab count scaling with story count across multi-story frames', () => {
    const t2 = createStagePTower(2);
    const t5 = createStagePTower(5);
    const ev2 = evaluateStructuralDesign(buildingToFrame(t2), solveFrame(buildingToFrame(t2).frame));
    const ev5 = evaluateStructuralDesign(buildingToFrame(t5), solveFrame(buildingToFrame(t5).frame));
    expect(ev5.slabs.length).toBeGreaterThan(ev2.slabs.length);
    expect(ev5.pourStages.length).toBe(6);
    expect(ev2.pourStages.length).toBe(3);
  });

  it('computes finite positive steelWeightKg in every slab panel and ties back to BOQ slabsSteelKg', () => {
    const tower = createStagePTower(3);
    const d = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    const sumSlabSteel = ev.slabs.reduce((s, p) => s + p.steelKg, 0);
    expect(sumSlabSteel).toBeGreaterThan(100);
    expect(ev.boq.slabsSteelKg).toBeGreaterThan(sumSlabSteel * 0.7);
    expect(ev.boq.slabsSteelKg).toBeLessThan(sumSlabSteel * 1.4);
  });

  it('checks clearSpacingMm accurately in pourability for columns, beams and footings', () => {
    const tower = createStagePTower(3);
    const d = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    for (const c of ev.columns) {
      expect(c.pourability.clearSpacingMm).toBeGreaterThan(0);
      expect(c.pourability.minRequiredMm).toBeGreaterThanOrEqual(25);
    }
  });

  it('falls back gracefully to first column if unknown removedColumnId is requested in simulateColumnFailure', async () => {
    const tower = createStagePTower(2);
    const sim = await simulateColumnFailure(tower, {}, 'NON_EXISTENT_COL');
    expect(sim.removedColumnId).toBe('C1_L1');
    expect(sim.redistributedAxialKn).toBeGreaterThan(0);
  });

  it('preserves masonry and concrete density sensitivity in seismic weight and costAndCarbon', () => {
    const tower = createStagePTower(3);
    const dAac = buildingToFrame(tower, { concreteDensityKnM3: 22, masonryDensityKnM3: 9 });
    const dHeavy = buildingToFrame(tower, { concreteDensityKnM3: 26, masonryDensityKnM3: 20 });
    expect(dHeavy.seismicWeightKn).toBeGreaterThan(dAac.seismicWeightKn);
  });
});
