import { describe, expect, it } from 'vitest';
import {
  ColumnShape,
  Direction,
  RoomType,
  createBuilding,
  createRoom,
  type Building,
  type Floor,
  type Point,
} from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  buildPart2Outputs,
  evaluateStructuralDesign,
  scoreStructuralDesign,
  solveFrame,
  type SettlementProfile,
} from '../index.js';

function insidePoly(p: Point, poly: readonly Point[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      c = !c;
    }
  }
  return c;
}

function makeFeasibleIsolatedPadBuilding(projectId = 'phase5-isolated-pad'): Building {
  const plate: Point[] = [
    { x: 0, y: 0 },
    { x: 18_000, y: 0 },
    { x: 18_000, y: 14_000 },
    { x: 0, y: 14_000 },
  ];
  const base = createBuilding({
    projectId,
    name: 'Phase 5 Feasible Isolated Pad Apartment',
    site: {
      plotWidth: 24_000,
      plotDepth: 20_000,
      roadFacing: Direction.North,
      plannedFloorCount: 3,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: [0, 1, 2].map((level) => ({
      buildingId: projectId,
      level,
      floorHeight: 3100,
      name: level === 2 ? 'TERRACE_PLAN' : `${level + 1}F_PLAN`,
      floorUse: (level === 2 ? 'ROOF' : 'RESIDENTIAL') as NonNullable<Floor['floorUse']>,
      boundary: { points: plate },
    })),
  });

  const xs = [1000, 6500, 11_500, 17_000];
  const ys = [1000, 7000, 13_000];
  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms:
        fl.floorUse === 'ROOF'
          ? []
          : [
              createRoom({
                floorId: fl.id,
                type: RoomType.LivingRoom,
                name: 'Living',
                x: 0,
                y: 0,
                width: 18_000,
                height: 7000,
              }),
              createRoom({
                floorId: fl.id,
                type: RoomType.Bedroom,
                name: 'Bedroom',
                x: 0,
                y: 7000,
                width: 18_000,
                height: 7000,
              }),
            ],
      columns: ys.flatMap((y, iy) =>
        xs.map((x, ix) => ({
          id: `c5_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 350,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
    })),
  };
}

function makeTriangleTower(): Building {
  const plate: Point[] = [
    { x: 0, y: 0 },
    { x: 32_000, y: 0 },
    { x: 16_000, y: 28_000 },
  ];
  const xs: Point[] = [];
  for (let x = 500; x <= 31_501; x += 5000) {
    for (let y = 500; y <= 27_501; y += 5000) {
      if (insidePoly({ x, y }, plate)) xs.push({ x, y });
    }
  }
  const stack: ReadonlyArray<{ use: NonNullable<Floor['floorUse']>; name: string }> = [
    { use: 'STILT_PARKING', name: 'STILT_PARKING_PLAN' },
    { use: 'RESIDENTIAL', name: '1F_PLAN' },
    { use: 'RESIDENTIAL', name: '2F_PLAN' },
    { use: 'RESIDENTIAL', name: '3F_PLAN' },
    { use: 'RESIDENTIAL', name: '4F_PLAN' },
    { use: 'ROOF', name: 'TERRACE_PLAN' },
  ];
  const base = createBuilding({
    projectId: 'phase5-triangle',
    name: 'Phase 5 Triangle Wedge Apartment',
    site: {
      plotWidth: 38_000,
      plotDepth: 34_000,
      roadFacing: Direction.North,
      plannedFloorCount: stack.length,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: stack.map((f, level) => ({
      buildingId: 'phase5-triangle',
      level,
      floorHeight: 3150,
      name: f.name,
      floorUse: f.use,
      boundary: { points: plate },
    })),
  });
  return {
    ...base,
    floors: base.floors.map((fl, i) => ({
      ...fl,
      columns: xs.map((p, k) => ({
        id: `tri_${i}_${k}`,
        floorId: fl.id,
        position: p,
        width: 300,
        depth: 450,
        shape: ColumnShape.Rectangle,
        isStructural: true,
      })),
    })),
  };
}

const VALID_SOIL_PROFILE: SettlementProfile = {
  source: 'Phase 5 Triaxial + Oedometer Geotechnical Investigation',
  elasticModulusKpa: 75_000,
  poissonsRatio: 0.3,
  elasticInfluenceFactor: 1.0,
  removedOverburdenKpa: 0,
  layers: [
    {
      thicknessM: 1.5,
      initialVoidRatio: 0.78,
      effectiveStressKpa: 140,
      preconsolidationKpa: 210,
      compressionIndex: 0.11,
      recompressionIndex: 0.02,
      stressInfluenceFactor: 0.25,
      settlementCorrection: 1.0,
    },
  ],
};

describe('Phase 5 — Foundations, Stepped Profile & Labour-Inclusive Economics', () => {
  it('defaults to stepped profile when isolated pads are feasible, models punching at step transition, anchorage & boundary, and compares uniform vs stepped vs sloped on identical demands', async () => {
    const b = makeFeasibleIsolatedPadBuilding();
    const derivedStepped = buildingToFrame(b, { sbcKnM2: 360 });
    expect(derivedStepped.footingProfile).toBe('stepped');

    const analysis = await analyzeFrame(derivedStepped.frame, 'builtin-fea');
    const evalStepped = evaluateStructuralDesign(derivedStepped, analysis);
    const ratingStepped = scoreStructuralDesign(evalStepped, b);
    const part2Stepped = buildPart2Outputs(b, derivedStepped, analysis, evalStepped, ratingStepped);

    expect(part2Stepped.foundation.selectedType).toBe('pad_footing');
    expect(evalStepped.foundationSummary.selectedType).toBe('isolated_pad');
    expect(evalStepped.foundationSummary.footingProfile).toBe('stepped');
    expect(part2Stepped.foundation.footingProfile).toBe('stepped');
    expect(part2Stepped.foundation.footings.length).toBeGreaterThan(0);

    const firstPad = part2Stepped.foundation.footings[0]!;
    expect(firstPad.kind).toBe('PAD');
    expect(firstPad.pedestalDropMm).toBeGreaterThan(0);
    expect(firstPad.stepTransitionPunchingTauVMpa).toBeDefined();
    expect(firstPad.stepTransitionPunchingCapMpa).toBeDefined();
    expect(firstPad.stepTransitionPunchingTauVMpa!).toBeLessThanOrEqual(firstPad.stepTransitionPunchingCapMpa!);
    expect(firstPad.anchorageLdMm).toBeGreaterThan(0);
    expect(firstPad.anchorageOk).toBe(true);
    expect(firstPad.boundaryOk).toBe(true);

    // 3-profile comparison under identical demands, loads & rates
    const cmp = part2Stepped.foundation.isolatedProfileComparison;
    expect(cmp.map((c) => c.profile)).toEqual(['stepped', 'uniform', 'sloped']);
    const steppedRow = cmp.find((c) => c.profile === 'stepped')!;
    const uniformRow = cmp.find((c) => c.profile === 'uniform')!;
    const slopedRow = cmp.find((c) => c.profile === 'sloped')!;
    expect(steppedRow.feasible).toBe(true);
    expect(uniformRow.feasible).toBe(true);
    expect(slopedRow.feasible).toBe(true);
    expect(steppedRow.concreteM3).toBeLessThan(uniformRow.concreteM3);
    expect(slopedRow.concreteM3).toBeLessThan(uniformRow.concreteM3);
    expect(steppedRow.concreteSavedVsUniformPct).toBeGreaterThan(0);
    // Stepped and sloped shuttering takes more crew-hours per m² than uniform flat formwork.
    expect(slopedRow.formworkCrewHours).toBeGreaterThanOrEqual(uniformRow.formworkCrewHours);
    expect(steppedRow.installedCostInr).toBeCloseTo(steppedRow.materialCostInr + steppedRow.labourCostInr, 1);

    // Reconcile Stage 0 pour, BOQ, evaluation footings, part2 footings & S-01 pack identically
    expect(evalStepped.boq.footingsConcreteM3).toBeCloseTo(part2Stepped.foundation.concreteM3, 3);
    expect(evalStepped.pourStages[0]!.concreteM3).toBeCloseTo(part2Stepped.foundation.concreteM3, 3);
    expect(evalStepped.footings.map((f) => f.footingId)).toEqual(part2Stepped.foundation.footings.map((f) => f.tag));
    expect(part2Stepped.canonical.foundations.items.map((f) => f.tag)).toEqual(
      part2Stepped.foundation.footings.map((f) => f.tag),
    );
    expect(evalStepped.consultantDrawingPack.centerlineAndFootingSheet.rows.map((r) => r.footingId)).toEqual(
      part2Stepped.foundation.footings.map((f) => f.tag),
    );
  });

  it('reconciles the Triangle fixture so main summary and Part 2 card agree on escalated type and unverified settlement until a soil profile is supplied', async () => {
    const tri = makeTriangleTower();
    const derived = buildingToFrame(tri, { sbcKnM2: 200 });
    const analysis = solveFrame(derived.frame);
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const rating = scoreStructuralDesign(evaluation, tri);
    const part2 = buildPart2Outputs(tri, derived, analysis, evaluation, rating);

    const mapToCodeCheckType = (t: string) => (t === 'pad_footing' ? 'isolated_pad' : t);
    expect(evaluation.foundationSummary.selectedType).toBe(mapToCodeCheckType(part2.foundation.selectedType));
    // Never fabricate settlement (like 8.2 mm) without a geotechnical SettlementProfile.
    expect(evaluation.foundationSummary.estimatedSettlementMm).toBeNull();
    expect(part2.foundation.maxSettlementMm).toBeNull();
    expect(evaluation.foundationSummary.settlementVerified).toBe(false);
    expect(evaluation.foundationSummary.status).toBe('WARN');
    expect(evaluation.foundationSummary.padOverlapCount).toBe(part2.foundation.padOverlapCount);

    // Supplying a real geotechnical soil profile computes verified settlement across both paths identically.
    const derivedWithSoil = buildingToFrame(tri, { sbcKnM2: 200, settlementProfile: VALID_SOIL_PROFILE });
    const evWithSoil = evaluateStructuralDesign(derivedWithSoil, analysis);
    const p2WithSoil = buildPart2Outputs(tri, derivedWithSoil, analysis, evWithSoil, scoreStructuralDesign(evWithSoil, tri));
    expect(evWithSoil.foundationSummary.estimatedSettlementMm).not.toBeNull();
    expect(evWithSoil.foundationSummary.estimatedSettlementMm).toBe(p2WithSoil.foundation.maxSettlementMm);
    expect(evWithSoil.foundationSummary.settlementVerified).toBe(true);
  });

  it('marks foundation economics incomplete and lists missing inputs instead of fabricating savings when labour rates are omitted under strict mode', async () => {
    const b = makeFeasibleIsolatedPadBuilding('phase5-strict-missing');
    const derived = buildingToFrame(b, {
      sbcKnM2: 360,
      strictNoCostFallback: true,
      shutteringLabourPerM2: null,
    });
    const analysis = solveFrame(derived.frame);
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const part2 = buildPart2Outputs(b, derived, analysis, evaluation, scoreStructuralDesign(evaluation, b));

    expect(part2.foundation.economics.costComplete).toBe(false);
    expect(part2.foundation.economics.missingInputs.some((m) => m.field === 'shutteringLabourPerM2')).toBe(true);
    for (const row of part2.foundation.isolatedProfileComparison) {
      expect(row.costComplete).toBe(false);
    }
  });

  it('shifts labour and installed INR costs when labour rates change without altering concrete quantities or structural pass/fail', async () => {
    const b = makeFeasibleIsolatedPadBuilding('phase5-labour-sensitivity');
    const baseOpts = {
      sbcKnM2: 360,
      concreteRatePerM3: 7000,
      steelRatePerMt: 70_000,
      shutteringRatePerM2: 500,
      pccMaterialPerM3: 4800,
      concretePlacementLabourPerM3: 1100,
      rebarFixingLabourPerMt: 13_000,
      pccPlacementLabourPerM3: 900,
    };
    const dLow = buildingToFrame(b, {
      ...baseOpts,
      shutteringLabourPerM2: 250,
      excavationLabourPerM3: 320,
    });
    const dHigh = buildingToFrame(b, {
      ...baseOpts,
      shutteringLabourPerM2: 1800,
      excavationLabourPerM3: 640,
    });
    const aLow = solveFrame(dLow.frame);
    const aHigh = solveFrame(dHigh.frame);
    const eLow = evaluateStructuralDesign(dLow, aLow);
    const eHigh = evaluateStructuralDesign(dHigh, aHigh);

    const pLow = buildPart2Outputs(b, dLow, aLow, eLow, scoreStructuralDesign(eLow, b)).foundation;
    const pHigh = buildPart2Outputs(b, dHigh, aHigh, eHigh, scoreStructuralDesign(eHigh, b)).foundation;

    // Structural status and material costs must remain identical.
    expect(eLow.foundationSummary.status).toBe(eHigh.foundationSummary.status);
    expect(pLow.concreteM3).toBeCloseTo(pHigh.concreteM3, 3);
    expect(pLow.economics.materialCostInr).toBeCloseTo(pHigh.economics.materialCostInr, 1);
    // Higher labour rates strictly increase labourCostInr and installedCostInr.
    expect(pHigh.economics.labourCostInr).toBeGreaterThan(pLow.economics.labourCostInr);
    expect(pHigh.economics.installedCostInr).toBeGreaterThan(pLow.economics.installedCostInr);

    // At very high complex-shuttering labour, check uniform vs sloped cost ranking sensitivity explicitly.
    const uniformHigh = pHigh.isolatedProfileComparison.find((c) => c.profile === 'uniform')!;
    const slopedHigh = pHigh.isolatedProfileComparison.find((c) => c.profile === 'sloped')!;
    expect(slopedHigh.formworkM2).toBeGreaterThan(uniformHigh.formworkM2);
    expect(slopedHigh.labourCostInr).toBeGreaterThan(uniformHigh.labourCostInr);
  });
});
