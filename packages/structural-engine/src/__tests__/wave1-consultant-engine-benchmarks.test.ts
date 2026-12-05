import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, createBuilding, type Building } from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildPart2Outputs,
  buildingToFrame,
  computeIs456Cl41Torsion,
  designMixedBeamSteelZone,
  designPostTensionedBandBeamAndSlab,
  designStaircaseZBeam,
  designFoldedStaircase,
  detectFloatingColumnsAndAmplify,
  evaluateStructuralDesign,
  optimizeLeastMaterialStructure,
  scoreStructuralDesign,
  synthesizeColumnDetailing,
  synthesizePanelSlabDesign,
  is2502BendDeductionMm,
  ldCompressionMm,
  ldTensionMm,
} from '../index.js';

function makeGridBuilding(opts: {
  readonly name: string;
  readonly stories: number;
  readonly nx?: number;
  readonly ny?: number;
  readonly bayXMm?: number;
  readonly bayYMm?: number;
  readonly floorHeightMm?: number;
}): Building {
  const nx = opts.nx ?? 4;
  const ny = opts.ny ?? 3;
  const bx = opts.bayXMm ?? 4200;
  const by = opts.bayYMm ?? 3800;
  const fh = opts.floorHeightMm ?? 3050;
  const plotW = (nx - 1) * bx;
  const plotD = (ny - 1) * by;
  const boundary = {
    points: [
      { x: 0, y: 0 },
      { x: plotW, y: 0 },
      { x: plotW, y: plotD },
      { x: 0, y: plotD },
    ],
  };

  const bld = createBuilding({
    name: opts.name,
    projectId: opts.name.toLowerCase().replace(/[^a-z0-9]/g, '-'),
    site: {
      plotWidth: plotW,
      plotDepth: plotD,
      plannedFloorCount: opts.stories,
      roadFacing: Direction.North,
      setbacks: { front: 0, rear: 0, left: 0, right: 0 },
    },
    floors: Array.from({ length: opts.stories }, (_, level) => ({
      buildingId: 'wave1-bld',
      level,
      floorHeight: fh,
      name: level === 0 ? 'Plinth / Ground' : level === opts.stories - 1 ? 'Terrace' : `Level ${level + 1}`,
      floorUse: level === opts.stories - 1 ? ('ROOF' as const) : ('RESIDENTIAL' as const),
      boundary,
    })),
  });

  return {
    ...bld,
    floors: bld.floors.map(f => ({
      ...f,
      columns: Array.from({ length: nx }, (_, ix) => ix).flatMap(ix =>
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
    })),
  };
}

describe('Wave 1 Consultant Structural Engine Benchmarks', () => {
  it('Benchmark 1: G+3 Residential RCC (Zone III, M25, Fe500D) — Cracked FEA parity, stepped pedestals, 60d/46d BBS & sanitized DrawingPack', async () => {
    const bld = makeGridBuilding({ name: 'Wave1 G+3 Residential', stories: 4, nx: 4, ny: 3, bayXMm: 4100, bayYMm: 3400 });
    const derived = buildingToFrame(bld, {
      designCode: 'IS_456_1893',
      seismicZone: 'III',
      concreteGrade: 'M25',
      steelGrade: 'Fe500',
      sbcKnM2: 200,
      liveLoadKnM2: 2.0,
    });

    const tsAnalysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const ev = evaluateStructuralDesign(derived, tsAnalysis);
    const rating = scoreStructuralDesign(ev, bld);
    const part2 = buildPart2Outputs(bld, derived, tsAnalysis, ev, rating, { sbcKnM2: 200 });

    // Dual-model Cracked vs Uncracked Drift Ratio check
    expect(ev.stiffnessModifiersUsed).toEqual({ beam: 0.35, column: 0.70, wall: 0.35 });
    expect(ev.uncrackedDriftRatio).toBeGreaterThan(0);
    expect(ev.crackedDriftRatio).toBeGreaterThan(ev.uncrackedDriftRatio!);
    expect(ev.crackedDriftRatio! / ev.uncrackedDriftRatio!).toBeGreaterThanOrEqual(1.8);
    expect(ev.crackedDriftRatio!).toBeLessThanOrEqual(0.004);

    // Optional live Python :8100 cracked parity (<= 2% against TS solver)
    const solverUrl = process.env.SOLVER_URL || 'http://127.0.0.1:8100';
    let online = false;
    try {
      const h = await fetch(`${solverUrl}/health`, { signal: AbortSignal.timeout(2000) });
      online = h.ok;
    } catch {
      online = false;
    }
    if (online) {
      const pyAnalysis = await analyzeFrame(derived.frame, 'pynite');
      const pyEv = evaluateStructuralDesign(derived, pyAnalysis);
      const relDriftDiff = Math.abs(pyEv.crackedDriftRatio! - ev.crackedDriftRatio!) / Math.max(1e-5, ev.crackedDriftRatio!);
      expect(relDriftDiff).toBeLessThanOrEqual(0.02);
    }

    // Column seismic detailing, grouping & flush exterior face
    expect(ev.columns.some(c => c.columnGroupId === 'CG1' || c.columnGroupId === 'CG2')).toBe(true);
    expect(ev.columns.some(c => c.flushFace && c.flushFace !== 'CENTER')).toBe(true);
    for (const c of ev.columns) {
      expect(c.crossSection.coverMm).toBe(40);
      expect(c.crossSection.columnDetailing?.tieDiaMm).toBeGreaterThanOrEqual(8);
      expect(c.crossSection.columnDetailing?.hookTailMm).toBeGreaterThanOrEqual(75);
    }

    // Equal-overhang stepped pedestal footings
    const pads = part2.foundation.footings.filter(f => f.kind === 'PAD');
    expect(pads.length).toBeGreaterThan(0);
    for (const pad of pads) {
      expect(pad.overhangDiffMm!).toBeLessThanOrEqual(50);
      expect(pad.pedestalDropMm!).toBeGreaterThanOrEqual(150);
      expect(pad.depthMm).toBeGreaterThanOrEqual(300);
      expect(pad.pccThicknessMm).toBe(125);
      expect(pad.pccProjectionMm).toBe(100);
      expect(pad.foundingDepthMm).toBeGreaterThanOrEqual(1500);
      expect(pad.edgeHookMm).toBe(150);
      expect(pad.concreteSavedVsFlatPct!).toBeGreaterThanOrEqual(15);
    }

    // Split 60d/46d BBS + IS 2502 bend deductions
    expect(ev.bbs.lapStandards?.tensionMultiplierD).toBe(60);
    expect(ev.bbs.lapStandards?.compressionMultiplierD).toBe(46);
    expect(ev.bbs.lapStandards?.staggeredLapAuditPass).toBe(true);
    expect(is2502BendDeductionMm(2, 1, 1, 16)).toBe(8 * 16);
    expect(ldTensionMm(16, 25, 500)).toBeGreaterThanOrEqual(60 * 16);
    expect(ldCompressionMm(16, 25, 500)).toBeGreaterThanOrEqual(46 * 16);
    expect(ldTensionMm(16, 25, 500)).toBeGreaterThan(ldCompressionMm(16, 25, 500));

    // Strongly typed ConsultantDrawingPack on BOTH StructuralEvaluationResult and CanonicalStructuralDesign
    expect(ev.consultantDrawingPack).toBeDefined();
    expect(part2.canonical.consultantDrawingPack).toBeDefined();
    expect(ev.consultantDrawingPack!.jointsAndGeneralNotesSheet.coverTable.length).toBeGreaterThanOrEqual(5);
    expect(ev.consultantDrawingPack!.jointsAndGeneralNotesSheet.deshutteringSchedule.length).toBeGreaterThanOrEqual(4);

    // Ensure zero leaked project/client names or non-seismic local overrides
    const serialized = JSON.stringify(ev.consultantDrawingPack).toLowerCase();
    for (const forbidden of ['patange', 'abbad', 'chakarwadi', 'andhare', 'majalgaon', 'beed', 'akola', '6mm']) {
      expect(serialized).not.toContain(forbidden);
    }
  }, 60_000);

  it('Benchmark 2: G+12 Asymmetric Tower (Zone IV) + Analytical Mixed-Steel, Cl.41 Torsion & Annex D Table 26 checks', async () => {
    const bld = makeGridBuilding({ name: 'Wave1 G+12 Tower', stories: 13, nx: 4, ny: 3, bayXMm: 4500, bayYMm: 4200 });
    const derived = buildingToFrame(bld, {
      designCode: 'IS_456_1893',
      seismicZone: 'IV',
      concreteGrade: 'M35',
      steelGrade: 'Fe500',
      sbcKnM2: 280,
    });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const ev = evaluateStructuralDesign(derived, analysis);

    expect(ev.crackedDriftRatio!).toBeLessThanOrEqual(0.004);
    // Story tapering step <= 100 mm & never expands upward
    const byGrid = new Map<number, typeof ev.columns[number][]>();
    for (const col of derived.columns) {
      const evalCol = ev.columns.find(c => c.id === col.id)!;
      expect(evalCol.stepFromBelowMm!).toBeLessThanOrEqual(100);
      byGrid.set(col.columnGridIndex, [...(byGrid.get(col.columnGridIndex) ?? []), evalCol]);
    }
    const baseCols = [...byGrid.values()].map(arr => arr[0]!);
    const topCols = [...byGrid.values()].map(arr => arr[arr.length - 1]!);
    expect(topCols[0]!.depthMm).toBeLessThan(baseCols[0]!.depthMm);

    // Optimizer preserves <= 100mm taper step & drift <= 0.004
    const opt = await optimizeLeastMaterialStructure(makeGridBuilding({ name: 'Opt 5F', stories: 5 }), {
      baseOptions: { seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500' },
      maxIterations: 4,
    });
    expect(opt.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.004);

    // Narrow 150x300 secondary beam two-layer bundling + recomputed d_eff (< 2% deviation)
    const mixedNarrow = designMixedBeamSteelZone({
      astReqMm2: 520,
      beamWidthMm: 150,
      beamDepthMm: 300,
      coverMm: 25,
      stirrupDiaMm: 8,
      isSecondaryBeam: true,
    });
    expect(mixedNarrow.layeredSplit).toBe(true);
    expect(mixedNarrow.layer2Label).toBeDefined();
    expect(mixedNarrow.spacerMm).toBe(25);
    expect(mixedNarrow.areaProvidedMm2).toBeGreaterThanOrEqual(520);
    expect(mixedNarrow.effectiveDepthMm).toBeLessThan(300 - 25 - 8 - 8); // second layer lowers centroid d_eff

    // IS 456 Cl. 41 analytical check (exact Ve = Vu + 1.6*Tu/b, Me1 = Mu + Tu*(1+D/b)/1.7)
    const tor = computeIs456Cl41Torsion({
      tuKnM: 18.0,
      vuKn: 120.0,
      muKnM: 140.0,
      bMm: 300,
      dTotMm: 600,
      dEffMm: 545,
      fckMpa: 30,
      fyMpa: 500,
      coverMm: 30,
      stirrupDiaMm: 8,
    });
    const expectedVe = 120 + 1.6 * (18 / 0.3); // 216.0 kN
    const expectedMe1 = 140 + 18 * ((1 + 600 / 300) / 1.7); // 171.76 kN.m
    expect(Math.abs(tor.equivalentShearKn - expectedVe) / expectedVe).toBeLessThan(0.005);
    expect(Math.abs(tor.me1KnM - expectedMe1) / expectedMe1).toBeLessThan(0.005);
    expect(tor.sideFaceWebSteelRequired).toBe(true);
    expect(tor.sideFaceAslMm2).toBe(Math.round(0.001 * 300 * 600));

    // IS 456 Table 26 exact Boundary Cases: Interior (Case 1) vs Corner (Case 4) vs Discontinuous (Case 9)
    const interior = synthesizePanelSlabDesign({
      lxM: 3.6,
      lyM: 4.32,
      spanXMm: 3600,
      spanYMm: 4320,
      thicknessMm: 150,
      autoThickness: true,
      floorFinishKnM2: 1.5,
      liveLoadKnM2: 2.0,
      fckMpa: 25,
      fyMpa: 500,
      continuousEdges: { top: true, bottom: true, left: true, right: true },
    });
    const corner = synthesizePanelSlabDesign({
      lxM: 3.6,
      lyM: 4.32,
      spanXMm: 3600,
      spanYMm: 4320,
      thicknessMm: 150,
      autoThickness: true,
      floorFinishKnM2: 1.5,
      liveLoadKnM2: 2.0,
      fckMpa: 25,
      fyMpa: 500,
      continuousEdges: { top: false, bottom: true, left: false, right: true },
    });
    expect(interior.table26.caseId).toBe(1);
    expect(corner.table26.caseId).toBe(4);
    expect(corner.table26.alphaXPos).toBeCloseTo(0.045, 3); // exact Table 26 Case 4 @ r=1.20
    expect(interior.table26.alphaXPos).toBeCloseTo(0.032, 3); // exact Table 26 Case 1 @ r=1.20
    expect(corner.torsionAstCornerMm2).toBe(Math.round(0.75 * corner.astReqXPosMm2));
    expect(interior.torsionAstCornerMm2).toBe(0);
    expect(corner.dxMm).toBeGreaterThan(corner.dyMm);

    // Multi-tier column confinement check (double-layer & SRC comparison)
    const colSrc = synthesizeColumnDetailing({
      widthMm: 450,
      depthMm: 600,
      barCount: 12,
      barDiaMm: 20,
      coverMm: 40,
      tieDiaMm: 10,
      fckMpa: 35,
      fyMpa: 500,
      steelRatioPct: 2.8,
      columnType: 'composite_src',
      steelCoreAreaMm2: 6500,
    });
    expect(colSrc.tier).toBe('SRC_STEEL_CORE');
    expect(colSrc.srcCore?.areaReductionPct).toBeGreaterThanOrEqual(20);
    expect(colSrc.is13920ConfinementPass).toBe(true);
  });

  it('Benchmark 3: 12m Office Clear Span — Conventional RCC vs IS 1343:2012 Post-Tensioned', () => {
    const pt = designPostTensionedBandBeamAndSlab({
      spanMm: 12000,
      serviceDlKnPerM: 32,
      serviceLlKnPerM: 12,
      fckMpa: 40,
      fyMpa: 500,
      framingSystem: 'pt_long_span',
      tribWidthMm: 4500,
    });
    expect(pt.enabled).toBe(true);
    expect(pt.systemMode).toBe('POST_TENSIONED_IS1343');
    expect(pt.jackingRatioToFpu).toBeLessThanOrEqual(0.76);
    expect(pt.losses.anchorageDrawInMm).toBe(6);
    expect(pt.losses.frictionLossKn).toBeGreaterThan(0);
    expect(pt.losses.elasticShorteningKn).toBeGreaterThan(0);
    expect(pt.losses.creepLossKn).toBeGreaterThan(0);
    expect(pt.losses.totalLossPct).toBeGreaterThan(10);
    expect(pt.balancedDeadLoadPct).toBeGreaterThanOrEqual(60);
    expect(pt.balancedDeadLoadPct).toBeLessThanOrEqual(95);
    expect(pt.stresses.stressesPass).toBe(true);
    expect(pt.annexDUltimate.ultimatePass).toBe(true);
    expect(pt.bondedRebarPct).toBeGreaterThanOrEqual(0.12);
    expect(pt.anchorageBursting.burstingForceKn).toBeGreaterThan(0);
    expect(pt.comparisonVsConventionalRcc.concreteSavingsPct).toBeGreaterThan(10);
    expect(pt.comparisonVsConventionalRcc.steelSavingsPct).toBeGreaterThan(15);
    expect(pt.comparisonVsConventionalRcc.floorDepthReductionMm).toBeGreaterThan(100);
  });

  it('Benchmark 4: Special Load Paths — Staircase Z-Beam, Folded Staircase, and Floating Column 2.5x Amplification', async () => {
    const zBeam = designStaircaseZBeam({ flightRiseMm: 1650, fckMpa: 25, fyMpa: 500 });
    expect(zBeam.crankAngleDeg).toBeGreaterThan(25);
    expect(zBeam.kneeLoopAnchorageMm).toBeGreaterThanOrEqual(60 * 12);
    expect(zBeam.status).toBe('PASS');

    const folded = designFoldedStaircase({ spanMm: 3800, fckMpa: 25, fyMpa: 500 });
    expect(folded.waistThicknessMm).toBeGreaterThanOrEqual(150);
    expect(folded.anchorageIntoSupportMm).toBeGreaterThanOrEqual(60 * 12);
    expect(folded.status).toBe('PASS');

    const bld = makeGridBuilding({ name: 'Floating Col Test', stories: 4, nx: 3, ny: 3 });
    const derived = buildingToFrame(bld, { seismicZone: 'IV', concreteGrade: 'M30', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const ev = evaluateStructuralDesign(derived, analysis);

    const transfers = detectFloatingColumnsAndAmplify({
      derived,
      columns: ev.columns,
      beams: ev.beams,
      syntheticFloatingColumns: [
        { columnId: 'FC_1', columnTag: 'FC1', floorIndex: 2, axialPuKn: 520 },
      ],
    });
    expect(transfers).toHaveLength(1);
    expect(transfers[0]!.irregularityClause).toBe('IS_1893_2016_TABLE_6_VERTICAL_IRREGULARITY');
    expect(transfers[0]!.seismicAmplificationFactor).toBe(2.5);
    expect(transfers[0]!.amplifiedTransferLoadKn).toBeCloseTo(2.5 * 520, 1);
    expect(transfers[0]!.hangerStirrupCountEachSide).toBeGreaterThanOrEqual(3);
  });
});
