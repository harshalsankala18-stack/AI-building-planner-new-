import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, createBuilding, type Building, type Floor, type Point } from '@ai-floor-planner/core';
import { analyzeFrame } from '../analyze-frame.js';
import { buildingToFrame } from '../building-to-frame.js';
import { evaluateStructuralDesign } from '../code-checks.js';
import { scoreStructuralDesign } from '../structural-scorer.js';
import {
  architectureGeometryHash,
  architectureSyncReport,
  beamForceDiagram,
  buildPart2Outputs,
  buildStoreyRebarCage,
  cantileverForceDiagram,
  designFoundationSystem,
  developmentLengthDb,
  jointBbsCsv,
  jointCatalogue,
  optimizeLeastMaterialStructure,
  simulateSeismicScenario,
  shallowSettlement,
  stirrupSpacings,
  upgradeStructureForScenario,
} from '../part2/index.js';

type Use = NonNullable<Floor['floorUse']>;

function inside(p: Point, poly: readonly Point[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Synthetic tower: columns on a grid inside the plate polygon, one floor per entry of `stack`. */
function tower(id: string, plate: Point[], stack: ReadonlyArray<{ use: Use; name: string; h?: number }>, grid = 5000, columnType?: string): Building {
  const xs = plate.map(p => p.x), ys = plate.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pts: Point[] = [];
  for (let x = minX + 500; x <= maxX - 500 + 1; x += grid)
    for (let y = minY + 500; y <= maxY - 500 + 1; y += grid) if (inside({ x, y }, plate)) pts.push({ x, y });
  const b = createBuilding({
    projectId: id,
    name: id,
    site: { plotWidth: maxX + 6000, plotDepth: maxY + 6000, roadFacing: Direction.North, plannedFloorCount: stack.length, setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 } },
    floors: stack.map((f, level) => ({ buildingId: id, level: level - stack.filter(s => s.use === 'BASEMENT').length, floorHeight: f.h ?? 3150, name: f.name, boundary: { points: plate } })),
  });
  return {
    ...b,
    metadata: { ...b.metadata, ...(columnType ? { structuralPreferences: { columnType } } : {}) } as Building['metadata'],
    floors: b.floors.map((fl, i) => ({
      ...fl,
      floorUse: stack[i]!.use,
      columns: pts.map((p, k) => ({ id: `c_${i}_${k}`, floorId: fl.id, position: p, width: 300, depth: 450, shape: ColumnShape.Rectangular, isStructural: true })),
    })),
  } as Building;
}

const stack = (n: number, opts: { basement?: number; stilt?: boolean; refugeAt?: number } = {}) => [
  ...Array.from({ length: opts.basement ?? 0 }, (_, i) => ({ use: 'BASEMENT' as Use, name: `BASEMENT_B${i + 1}_PLAN`, h: 3300 })),
  ...(opts.stilt ? [{ use: 'STILT_PARKING' as Use, name: 'STILT_PARKING_PLAN' }] : []),
  ...Array.from({ length: n }, (_, i) => ({ use: 'RESIDENTIAL' as Use, name: i + 1 === opts.refugeAt ? 'REFUGE_FLOOR_PLAN' : `${i + 1}F_PLAN` })),
  { use: 'ROOF' as Use, name: 'TERRACE_PLAN', h: 3000 },
];

const rect = (w: number, d: number): Point[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }];
const H_PLATE: Point[] = [
  { x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 12000 }, { x: 20000, y: 12000 }, { x: 20000, y: 0 }, { x: 30000, y: 0 },
  { x: 30000, y: 30000 }, { x: 20000, y: 30000 }, { x: 20000, y: 18000 }, { x: 10000, y: 18000 }, { x: 10000, y: 30000 }, { x: 0, y: 30000 },
];
const Y_PLATE: Point[] = [
  { x: 12000, y: 0 }, { x: 18000, y: 0 }, { x: 18000, y: 14000 }, { x: 30000, y: 24000 }, { x: 26000, y: 29000 },
  { x: 15000, y: 20000 }, { x: 4000, y: 29000 }, { x: 0, y: 24000 }, { x: 12000, y: 14000 },
];
const TRI_PLATE: Point[] = [{ x: 0, y: 0 }, { x: 32000, y: 0 }, { x: 16000, y: 28000 }];

const CASES: Record<string, Building> = {
  '4F': tower('p2-4f', rect(20000, 15000), stack(4, { stilt: true })),
  '8F+B1': tower('p2-8fb1', rect(30000, 20000), stack(8, { basement: 1, stilt: true, refugeAt: 7 })),
  H: tower('p2-h', H_PLATE, stack(6, { stilt: true })),
  Y: tower('p2-y', Y_PLATE, stack(5, { stilt: true })),
  Triangle: tower('p2-tri', TRI_PLATE, stack(4, { stilt: true })),
};

// Synthetic benchmark only: a site-assessed compressible layer, plus the
// working-load range of the 500 mm by 12 m pile used by the low-rise fixture.
const benchmarkSoil = {
  source: 'Synthetic M1 low-rise geotechnical benchmark',
  elasticModulusKpa: 80000, poissonsRatio: .3, elasticInfluenceFactor: 1, removedOverburdenKpa: 0,
  layers: [{thicknessM: 1, initialVoidRatio: .8, effectiveStressKpa: 150, preconsolidationKpa: 220,
    compressionIndex: .12, recompressionIndex: .02, stressInfluenceFactor: .25, settlementCorrection: 1}],
  pile: {diameterMm: 500, lengthMm: 12000, maxLoadPerPileKn: 1500, headStiffnessKnMm: 120, groupSettlementFactor: 1.3},
};

async function solve(b: Building, opts = {}) {
  const derived = buildingToFrame(b, opts);
  const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
  const evaluation = evaluateStructuralDesign(derived, analysis);
  return { derived, analysis, evaluation, rating: scoreStructuralDesign(evaluation, b) };
}

describe('Part 2 D1 — 1:1 architecture ↔ structure sync', () => {
  for (const [name, b] of Object.entries(CASES)) {
    it(`${name}: structural storeys equal architectural levels with matching elevations`, async () => {
      const { derived } = await solve(b);
      const sync = architectureSyncReport(b, derived);
      expect(sync.storyCountDelta).toBe(0);
      expect(sync.structuralStoryCount).toBe(sync.activeBuildingStructuralLevelCount);
      expect(sync.synced).toBe(true);
      expect(sync.architectureGeometryHash).toMatch(/^[0-9a-f]{16}$/);
    });
  }

  it('8F+B1 reports basement, stilt, refuge and terrace roles', async () => {
    const { derived } = await solve(CASES['8F+B1']!);
    const sync = architectureSyncReport(CASES['8F+B1']!, derived);
    expect([sync.basementCount, sync.stiltCount, sync.refugeCount, sync.terraceCount]).toEqual([1, 1, 1, 1]);
    expect(sync.typicalCount).toBe(7);
  });

  it('geometry hash is deterministic and changes when a column or a storey changes', () => {
    const b = CASES['4F']!;
    expect(architectureGeometryHash(b)).toBe(architectureGeometryHash(structuredClone(b)));
    const moved = { ...b, floors: b.floors.map((f, i) => (i === 2 ? { ...f, columns: f.columns.map((c, k) => (k === 0 ? { ...c, position: { x: c.position.x + 300, y: c.position.y } } : c)) } : f)) };
    expect(architectureGeometryHash(moved)).not.toBe(architectureGeometryHash(b));
    const taller = { ...b, floors: b.floors.map((f, i) => (i === 1 ? { ...f, floorHeight: 3600 } : f)) };
    expect(architectureGeometryHash(taller)).not.toBe(architectureGeometryHash(b));
    // Unrelated metadata does not invalidate the structural cache.
    expect(architectureGeometryHash({ ...b, name: 'Renamed' })).toBe(architectureGeometryHash(b));
  });
});

describe('Part 2 D2 — mandatory foundations', () => {
  it('selects pads with plinth ties for a low-rise on SBC >= 200, mat for basements, piles for soft soil', async () => {
    const low = await solve(CASES.Triangle!);
    const pad = designFoundationSystem(low.derived, low.analysis, { sbcKnM2: 400 });
    expect(pad.selectedType).toBe('pad_footing');
    expect(pad.tieBeams.length).toBeGreaterThan(0);
    expect(pad.tieBeams.every(t => t.kind === 'PLINTH_TIE')).toBe(true);
    expect(pad.footings.every(f => /^F\d+$/.test(f.tag))).toBe(true);

    const deep = await solve(CASES['8F+B1']!);
    const raft = designFoundationSystem(deep.derived, deep.analysis, { sbcKnM2: 200 });
    expect(raft.selectedType).toBe('mat_raft');
    expect(raft.raft?.tag).toBe('RAFT-1');
    expect(raft.raft!.thicknessMm).toBeGreaterThanOrEqual(450);

    const soft = designFoundationSystem(low.derived, low.analysis, { sbcKnM2: 90 });
    expect(soft.selectedType).toBe('bored_pile_cap');
    expect(soft.totalPileCount).toBeGreaterThan(0);
    expect(soft.footings.every(f => /^PC\d+$/.test(f.tag) && (f.piles?.length ?? 0) >= 2)).toBe(true);
    expect(soft.tieBeams.every(t => t.kind === 'GRADE_BEAM')).toBe(true);
  });

  for (const type of ['pad_footing', 'combined_strap', 'mat_raft', 'bored_pile_cap'] as const) {
    it(`${type}: every footing passes bearing (no uplift), one-way shear, punching and settlement`, async () => {
      const { derived, analysis } = await solve(CASES['4F']!);
      const f = designFoundationSystem(derived, analysis, { sbcKnM2: 200, foundationType: type, settlementProfile: benchmarkSoil });
      expect(f.selectedType).toBe(type);
      expect(f.manualOverride).toBe(true);
      expect(f.allPass).toBe(true);
      for (const ft of f.footings) {
        expect(ft.upliftFree).toBe(true);
        expect(ft.punchingTauVMpa).toBeLessThanOrEqual(ft.punchingCapacityMpa);
        if (ft.kind !== 'PILE_CAP' && ft.kind !== 'CORE_MAT') expect(ft.oneWayShearTauVMpa).toBeLessThanOrEqual(ft.oneWayShearTauCMpa);
        expect(ft.settlementMm).toBeLessThanOrEqual(50);
        expect([12, 16, 20, 25]).toContain(ft.bottomMesh.diaMm);
      }
      expect(f.anchorElevationMm).toBe(0);
    });
  }

  it('keeps settlement unverified when bearing capacity is the only soil input', async () => {
    const {derived,analysis} = await solve(CASES['4F']!);
    const result = designFoundationSystem(derived,analysis,{sbcKnM2:200,foundationType:'pad_footing'});
    expect(result.allPass).toBe(false);
    expect(result.maxSettlementMm).toBeNull();
    expect(result.footings.some(f=>f.status==='NOT_VERIFIED')).toBe(true);
  });

  it('adds recompression and virgin compression when loading crosses preconsolidation', () => {
    const value = shallowSettlement(400,2,benchmarkSoil)!;
    expect(value.immediateMm).toBeCloseTo(9.1,9);
    const layerMm = 1000/1.8 * (.02*Math.log10(220/150)+.12*Math.log10(250/220));
    expect(value.primaryMm).toBeCloseTo(layerMm,9);
    expect(value.totalMm).toBeCloseTo(9.1+layerMm,9);
  });

  it('clamps SBC to 80–600 kN/m²', async () => {
    const { derived, analysis } = await solve(CASES['4F']!);
    expect(designFoundationSystem(derived, analysis, { sbcKnM2: 20 }).sbcKnM2).toBe(80);
    expect(designFoundationSystem(derived, analysis, { sbcKnM2: 900 }).sbcKnM2).toBe(600);
  });
});

describe('Part 2 D3 — least-material optimiser', () => {
  it('4F: reaches score >= 80, D/C <= 0.92, drift <= 0.004, SCWB 100 %, soft storey checked', async () => {
    const r = await optimizeLeastMaterialStructure(CASES['4F']!);
    expect(r.feasible).toBe(true);
    expect(r.optimized.score).toBeGreaterThanOrEqual(80);
    expect(r.optimized.maxMemberDc).toBeLessThanOrEqual(0.92);
    expect(r.optimized.failingMembers).toBe(0);
    expect(r.optimized.maxDriftRatio).toBeLessThanOrEqual(0.004);
    expect(r.optimized.scwbPassPct).toBe(100);
    expect(r.optimized.softStoreyChecked).toBe(true);
    expect(r.comparisonPill).toMatch(/Concrete · .* Steel · Score \d+\/100 · Drift 0\.\d{4} PASS/);
    expect(r.candidates.length).toBeGreaterThanOrEqual(5);
    // The chosen candidate is the cheapest feasible one.
    const feasibleCosts = r.candidates.filter(c => c.feasible).map(c => c.totals.costInr);
    expect(r.optimized.totals.costInr).toBe(Math.min(...feasibleCosts));
  }, 60_000);
});

describe('Part 2 D4 — SFD / BMD / AFD, rebar and joints', () => {
  it('beam SFD satisfies vertical equilibrium VuL − VuR = wL within 2 % for every gravity diagram', async () => {
    const { derived, analysis } = await solve(CASES['4F']!);
    for (const beam of derived.beams) {
      const d = beamForceDiagram(derived, analysis, beam, '1.5(DL+LL)')!;
      expect(d.equilibriumErrorPct).toBeLessThan(2);
      expect(Math.abs(Math.abs(d.vuLeftKn) + Math.abs(d.vuRightKn) - d.wuKnPerM * d.spanM) / (d.wuKnPerM * d.spanM)).toBeLessThan(0.02 + Math.abs(d.vuLeftKn + d.vuRightKn) / (d.wuKnPerM * d.spanM));
      expect(d.maxHoggingLeftKnM).toBeLessThanOrEqual(0);
      expect(d.crackWidthMm).toBeLessThanOrEqual(0.3);
    }
  });

  it('cantilever BMD is parabolic with the peak hogging at the support', () => {
    const c = cantileverForceDiagram('CB1', 1.5, 12, 0, 600);
    expect(c.supportMomentKnM).toBeCloseTo(-(12 * 1.5 * 1.5) / 2, 1);
    expect(c.stations[c.stations.length - 1]!.momentKnM).toBeCloseTo(0, 3);
    const mid = c.stations[10]!;
    expect(mid.momentKnM).toBeCloseTo(-(12 * 0.75 ** 2) / 2, 1);
    expect(c.anchorageLengthMm).toBeGreaterThanOrEqual(2250);
  });

  it('builds a storey cage with top/bottom bars, cantilever top bars, 135° stirrups, ties and spirals', async () => {
    const rect = await solve(CASES['8F+B1']!);
    const cage = buildStoreyRebarCage(rect.derived, rect.evaluation, 2);
    for (const k of ['beam_top', 'beam_bottom', 'stirrup', 'column_long', 'column_tie', 'slab_bottom', 'slab_top', 'cantilever_top'] as const) expect(cage.counts[k]).toBeGreaterThan(0);
    expect(cage.curtailmentFraction).toBe(0.3);
    expect(cage.stirrupSpacing.hingeZoneMm).toBeGreaterThanOrEqual(75);
    expect(cage.stirrupSpacing.hingeZoneMm).toBeLessThanOrEqual(100);
    expect(cage.stirrupSpacing.midspanMm).toBeGreaterThanOrEqual(150);
    expect(cage.stirrupSpacing.midspanMm).toBeLessThanOrEqual(200);
    const spiral = await solve(tower('p2-spiral', rect20(), stack(3, { stilt: true }), 5000, 'circular_spiral_rcc'), { columnType: 'circular_spiral_rcc' });
    const sc = buildStoreyRebarCage(spiral.derived, spiral.evaluation, 1);
    expect(sc.counts.spiral).toBeGreaterThan(0);
    const ground = buildStoreyRebarCage(rect.derived, rect.evaluation, 0);
    expect(ground.counts.dowel).toBeGreaterThan(0);
  });

  it('catalogues every joint type with IS 13920 bend rules and an IS 2502 BBS', async () => {
    const { derived, evaluation } = await solve(CASES['8F+B1']!);
    const joints = jointCatalogue(derived, evaluation);
    const types = new Set(joints.map(j => j.type));
    for (const t of ['EXTERIOR', 'INTERIOR', 'CORNER_ROOF', 'CANTILEVER', 'COLUMN_FOUNDATION', 'SLAB_BEAM']) expect(types.has(t as never)).toBe(true);
    const ld = developmentLengthDb(30, 500);
    expect(ld).toBe(46); // 0.87·500/(4·1.5·1.6) = 45.3 → 46φ
    const ext = joints.find(j => j.type === 'EXTERIOR')!;
    const anchor = ext.bars.find(b => b.mark === 'J-T')!;
    expect(anchor.bendAngleDeg).toBe(90);
    expect(anchor.straightMm + anchor.tailMm).toBeGreaterThanOrEqual(ext.ldMm - 1);
    const hoop = ext.bars.find(b => b.mark === 'J-H')!;
    expect(hoop.bendAngleDeg).toBe(135);
    expect(hoop.tailMm).toBeGreaterThanOrEqual(Math.max(10 * hoop.diaMm, 75));
    const dowel = joints.find(j => j.type === 'COLUMN_FOUNDATION')!.bars[0]!;
    expect(dowel.bendAngleDeg).toBe(90);
    expect(dowel.tailMm).toBeGreaterThanOrEqual(300);
    expect(joints.find(j => j.type === 'SLAB_BEAM')!.bars[0]!.bendAngleDeg).toBe(45);
    expect(joints.find(j => j.type === 'CANTILEVER')!.bars[0]!.shapeCode).toMatch(/U/);
    const csv = jointBbsCsv(joints);
    expect(csv.split('\n')[0]).toContain('ShapeCode');
    expect(csv).toContain('IS2502-B');
    expect(stirrupSpacings(500, 16).hinge).toBeLessThanOrEqual(100);
  });
});

describe('Part 2 D5 — Maharashtra seismic simulator', () => {
  it('Zone III design-basis event: 0 failing members; Zone V M8.0: failures; upgrade restores 0', async () => {
    const b = CASES['4F']!;
    const opt = await optimizeLeastMaterialStructure(b);
    const z3 = simulateSeismicScenario(opt.derived, opt.analysis, opt.evaluation, { zone: 'III', magnitude: 6.5, direction: 'EQX+0.3EQY' });
    expect(z3.failingMemberCount).toBe(0);
    expect(z3.feasible).toBe(true);
    expect(z3.verdict).toMatch(/^FEASIBLE FOR MAHARASHTRA ZONE III/);

    const z5 = simulateSeismicScenario(opt.derived, opt.analysis, opt.evaluation, { zone: 'V', magnitude: 8.0, direction: 'EQX+0.3EQY' });
    expect(z5.failingMemberCount).toBeGreaterThan(0);
    expect(z5.feasible).toBe(false);
    expect(z5.verdict).toMatch(/^NOT FEASIBLE FOR ZONE V \(M 8\.0\)/);
    expect(z5.members.some(m => m.state === 'FAILED')).toBe(true);
    expect(z5.storeys.length).toBe(opt.derived.levels.length);

    const up = await upgradeStructureForScenario(b, {}, { zone: 'V', magnitude: 8.0, direction: 'EQX+0.3EQY' });
    expect(up.simulation.failingMemberCount, JSON.stringify(up.simulation.members.filter(m => m.state === 'FAILED'))).toBe(0);
    expect(up.simulation.feasible).toBe(true);
    expect(up.optimizer.rating.totalScore).toBeGreaterThanOrEqual(80);
  }, 120_000);

  it('assembles the canonical structuralDesign output for downstream consumers', async () => {
    const b = CASES.H!;
    const { derived, analysis, evaluation, rating } = await solve(b);
    const p2 = buildPart2Outputs(b, derived, analysis, evaluation, rating);
    expect(p2.canonical.storyCountDelta).toBe(0);
    expect(p2.canonical.foundations.items.length).toBeGreaterThan(0);
    expect(p2.canonical.columns.length).toBe(derived.columns.length);
    expect(p2.canonical.professionalReviewRequired).toBe(true);
    expect(p2.zonePresets.map(z => z.z)).toEqual([0.1, 0.16, 0.24, 0.36]);
  });
});

function rect20() {
  return rect(20000, 15000);
}
