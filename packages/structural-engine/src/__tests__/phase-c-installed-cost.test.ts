import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, RoomType, createBuilding, createRoom, type Building } from '@ai-floor-planner/core';
import {
  buildingToFrame,
  computeInstalledCostBreakdown,
  evaluateStructuralDesign,
  optimizeLeastMaterialStructure,
  resolveInstalledCostSchedule,
  solveFrame,
} from '../index.js';

function makePhaseCBuilding(projectId = 'phase-c-cost-building'): Building {
  const base = createBuilding({
    projectId,
    name: 'Phase C Costed 4-Storey Building',
    site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
    floors: [0, 1, 2, 3].map((level) => ({
      buildingId: projectId,
      level,
      floorHeight: 3100,
      name: level === 0 ? 'Ground' : `Floor ${level}`,
      floorUse: 'RESIDENTIAL' as const,
      boundary: { points: [{ x: 0, y: 0 }, { x: 14_000, y: 0 }, { x: 14_000, y: 12_000 }, { x: 0, y: 12_000 }] },
    })),
  });

  const xs = [0, 4500, 9500, 14_000];
  const ys = [0, 6000, 12_000];
  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms: [
        createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: 'Living', x: 0, y: 0, width: 14_000, height: 6000 }),
        createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'Bedrooms', x: 0, y: 6000, width: 14_000, height: 6000 }),
      ],
      columns: ys.flatMap((y, iy) =>
        xs.map((x, ix) => ({
          id: `pc_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Phase C — Installed structural cost comparison including site labour (INR)', () => {
  it('breaks down concrete (m3), rebar (kg/MT), and formwork (m2) into supply-only material and labour-only totals with zero double counting and full provenance', () => {
    const schedule = resolveInstalledCostSchedule({
      concreteRatePerM3: 7000,
      steelRatePerMt: 70000,
      shutteringRatePerM2: 500,
      concretePlacementLabourPerM3: 1200,
      rebarFixingLabourPerMt: 14000,
      shutteringLabourPerM2: 350,
      rateLocality: 'Pune / Maharashtra (Test)',
      rateEffectiveDate: '2026-12-01',
    });

    const b = computeInstalledCostBreakdown({
      concreteM3: 100,
      steelMt: 10,
      shutteringM2: 600,
      schedule,
    });

    // Material only: 100*7000 + 10*70000 + 600*500 = 700k + 700k + 300k = 1,700,000
    expect(b.material.concreteInr).toBe(700_000);
    expect(b.material.steelInr).toBe(700_000);
    expect(b.material.shutteringInr).toBe(300_000);
    expect(b.materialCostInr).toBe(1_700_000);

    // Labour only: 100*1200 + 10*14000 + 600*350 = 120k + 140k + 210k = 470,000
    expect(b.labour.concretePlacementInr).toBe(120_000);
    expect(b.labour.rebarFixingInr).toBe(140_000);
    expect(b.labour.shutteringErectionInr).toBe(210_000);
    expect(b.labourCostInr).toBe(470_000);

    expect(b.installedCostInr).toBe(2_170_000);
    expect(b.quantities.steelKg).toBe(10_000);
    expect(b.doubleCountingGuard.noOverlapVerified).toBe(true);
    expect(b.doubleCountingGuard.reconciliationDeltaInr).toBe(0);
    expect(b.schedule.locality).toBe('Pune / Maharashtra (Test)');
    expect(b.schedule.effectiveDate).toBe('2026-12-01');
    expect(b.schedule.provenance).toHaveLength(6);
    expect(b.schedule.provenance.filter((p) => p.basis === 'MATERIAL_SUPPLY_ONLY')).toHaveLength(3);
    expect(b.schedule.provenance.filter((p) => p.basis === 'LABOUR_INSTALLATION_ONLY')).toHaveLength(3);
    expect(b.schedule.missingInputs).toHaveLength(0);
  });

  it('surfaces missing or invalid rate inputs cleanly in both fallback and strict no-fallback modes', () => {
    const building = makePhaseCBuilding('phase-c-missing-inputs');
    const derivedFallback = buildingToFrame(building, {
      shutteringLabourPerM2: null,
      rebarFixingLabourPerMt: 0,
    });
    const evFallback = evaluateStructuralDesign(derivedFallback, solveFrame(derivedFallback.frame));

    expect(evFallback.costAndCarbon.rateStatus).toBe('FALLBACK_ON_MISSING_INPUT');
    expect(evFallback.costAndCarbon.missingInputs.map((m) => m.field)).toEqual([
      'rebarFixingLabourPerMt',
      'shutteringLabourPerM2',
    ]);
    expect(evFallback.costAndCarbon.missingInputs.every((m) => m.fallbackApplied)).toBe(true);
    expect(evFallback.costAndCarbon.installedCostInr).toBe(
      evFallback.costAndCarbon.materialCostInr + evFallback.costAndCarbon.labourCostInr,
    );

    const strictSchedule = resolveInstalledCostSchedule({
      shutteringLabourPerM2: null,
      strictNoFallback: true,
    });
    expect(strictSchedule.status).toBe('INCOMPLETE_INPUTS');
    expect(strictSchedule.shutteringLabourPerM2).toBe(0);
    expect(strictSchedule.missingInputs).toHaveLength(1);
    expect(strictSchedule.missingInputs[0]!.field).toBe('shutteringLabourPerM2');
    expect(strictSchedule.missingInputs[0]!.fallbackApplied).toBe(false);
  });

  it('Comparison A (fixed candidate/quantities): changing only labour rates keeps materialCostInr & structural checks identical while updating labour & installed cost', () => {
    const building = makePhaseCBuilding('phase-c-fixed-candidate');
    const baseMaterialRates = {
      concreteRatePerM3: 7200,
      steelRatePerMt: 68000,
      shutteringRatePerM2: 650,
    };

    const dLow = buildingToFrame(building, {
      ...baseMaterialRates,
      concretePlacementLabourPerM3: 600,
      rebarFixingLabourPerMt: 6000,
      shutteringLabourPerM2: 180,
    });
    const dHigh = buildingToFrame(building, {
      ...baseMaterialRates,
      concretePlacementLabourPerM3: 2800,
      rebarFixingLabourPerMt: 32000,
      shutteringLabourPerM2: 950,
    });

    const fea = solveFrame(dLow.frame);
    const evLow = evaluateStructuralDesign(dLow, fea);
    const evHigh = evaluateStructuralDesign(dHigh, fea);

    // Quantities and structural checks are identical
    expect(evHigh.costAndCarbon.totalConcreteM3).toBe(evLow.costAndCarbon.totalConcreteM3);
    expect(evHigh.costAndCarbon.totalSteelMt).toBe(evLow.costAndCarbon.totalSteelMt);
    expect(evHigh.costAndCarbon.totalShutteringM2).toBe(evLow.costAndCarbon.totalShutteringM2);
    expect(evHigh.overallStatus).toBe(evLow.overallStatus);
    expect(evHigh.maxDcRatio).toBe(evLow.maxDcRatio);
    expect(evHigh.maxDriftRatio).toBe(evLow.maxDriftRatio);

    // Material subtotal is strictly identical when only labour rates change
    expect(evHigh.costAndCarbon.materialCostInr).toBe(evLow.costAndCarbon.materialCostInr);
    expect(evHigh.costAndCarbon.labourCostInr).toBeGreaterThan(evLow.costAndCarbon.labourCostInr * 4);
    expect(evHigh.costAndCarbon.installedCostInr).toBe(
      evHigh.costAndCarbon.materialCostInr + evHigh.costAndCarbon.labourCostInr,
    );
  });

  it('Comparison B (re-optimization on same scope): compares feasible alternatives and changes candidate cost totals when labour rates change without altering pass/fail', async () => {
    const building = makePhaseCBuilding('phase-c-sensitivity');

    const optLowLabour = await optimizeLeastMaterialStructure(building, {
      concreteGrades: ['M25', 'M30', 'M40'],
      steelGrades: ['Fe500'],
      maxIterations: 4,
      baseOptions: {
        seismicZone: 'III',
        concreteGrade: 'M30',
        steelGrade: 'Fe500',
        shutteringLabourPerM2: 180,
        rebarFixingLabourPerMt: 6000,
        concretePlacementLabourPerM3: 600,
      },
    });

    const optHighLabour = await optimizeLeastMaterialStructure(building, {
      concreteGrades: ['M25', 'M30', 'M40'],
      steelGrades: ['Fe500'],
      maxIterations: 4,
      baseOptions: {
        seismicZone: 'III',
        concreteGrade: 'M30',
        steelGrade: 'Fe500',
        shutteringLabourPerM2: 950,
        rebarFixingLabourPerMt: 32000,
        concretePlacementLabourPerM3: 2800,
      },
    });

    // Only feasible alternatives on the identical building scope are ranked/compared
    expect(optLowLabour.feasible).toBe(true);
    expect(optHighLabour.feasible).toBe(true);
    expect(optHighLabour.evaluation.overallStatus).toBe(optLowLabour.evaluation.overallStatus);
    expect(optHighLabour.optimized.maxMemberDc).toBeLessThanOrEqual(0.92);
    expect(optHighLabour.optimized.maxDriftRatio).toBeLessThanOrEqual(0.004);
    expect(optLowLabour.candidates.filter((c) => c.feasible).length).toBeGreaterThanOrEqual(1);
    expect(optHighLabour.candidates.filter((c) => c.feasible).length).toBeGreaterThanOrEqual(1);

    // Labour and installed cost comparisons respond substantially to changed labour rates
    expect(optHighLabour.optimized.totals.labourCostInr).toBeGreaterThan(
      optLowLabour.optimized.totals.labourCostInr * 3,
    );
    expect(optHighLabour.optimized.totals.installedCostInr).toBeGreaterThan(
      optLowLabour.optimized.totals.installedCostInr,
    );
    expect(optHighLabour.optimized.totals.costInr).toBe(optHighLabour.optimized.totals.installedCostInr);
    expect(optHighLabour.baseline.totals.installedCostInr).toBeGreaterThan(
      optLowLabour.baseline.totals.installedCostInr,
    );
    expect(optHighLabour.evaluation.costAndCarbon.materialCostInr).toBe(
      optHighLabour.evaluation.costAndCarbon.concreteMaterialInr +
        optHighLabour.evaluation.costAndCarbon.steelMaterialInr +
        optHighLabour.evaluation.costAndCarbon.shutteringMaterialInr,
    );
    expect(
      optHighLabour.evaluation.costAndCarbon.materialCostInr + optHighLabour.evaluation.costAndCarbon.labourCostInr,
    ).toBe(optHighLabour.evaluation.costAndCarbon.installedCostInr);
  }, 60_000);
});
