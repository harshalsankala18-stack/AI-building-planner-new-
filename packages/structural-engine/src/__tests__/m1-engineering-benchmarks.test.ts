import { writeFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { ColumnShape, Direction, createBuilding, type Building } from '@ai-floor-planner/core';
import { evaluateStructuralDesign } from '../code-checks.js';
import { analyzeFrame } from '../analyze-frame.js';
import { buildingToFrame, type BuildingToFrameOptions } from '../building-to-frame.js';
import {
  computeColumnSectionProperties,
  computePebTaperedISectionProperties,
} from '../column-pm-engine.js';
import {
  beamForceDiagram,
  designFoundationSystem,
  shallowSettlement,
  type SettlementProfile,
} from '../part2/index.js';

// Synthetic design briefs. The independent checks integrate the applied loads
// and support reactions directly; they do not read the scorecard's pass flags.
const references = [
  {name: 'G+4 apartment', storeys: 5, pitch: 4500, irregular: false, commercial: false},
  {name: '16-storey L tower', storeys: 16, pitch: 5000, irregular: true, commercial: false},
  {name: '8.4 m bay IT park', storeys: 4, pitch: 8400, irregular: false, commercial: true},
];

function referenceBuilding(ref: typeof references[number]): Building {
  const pitch = ref.pitch;
  const corners = ref.irregular ? [[0,0],[3,0],[3,1],[1,1],[1,3],[0,3]] : [[0,0],[2,0],[2,2],[0,2]];
  const boundary = {points: corners.map(([x,y]) => ({x:x!*pitch, y:y!*pitch}))};
  const building = createBuilding({
    name: ref.name, projectId: ref.name,
    site: {plotWidth: 4*pitch, plotDepth: 4*pitch, plannedFloorCount: ref.storeys, roadFacing: Direction.North,
      setbacks: {front: 0, rear: 0, left: 0, right: 0}},
    floors: Array.from({length: ref.storeys}, (_, level) => ({
      buildingId: ref.name, level, floorHeight: 3200, boundary,
      floorUse: ref.irregular && (level === 7 || level === 14) ? 'REFUGE' : undefined,
      name: ref.irregular && (level === 7 || level === 14) ? 'REFUGE_'+level : 'L'+level,
    })),
  });
  const count = ref.irregular ? 4 : 3;
  return {...building, floors: building.floors.map(floor => ({
    ...floor, columns: Array.from({length: count*count}, (_, n) => {
      const x = n % count, y = Math.floor(n / count);
      return {id: floor.id+'-C'+n, floorId: floor.id, position: {x:pitch*x,y:pitch*y},
        width: 500, depth: 550, shape: ColumnShape.Rectangular, isStructural: true};
    }).filter(c => !ref.irregular || c.position.x <= pitch || c.position.y <= pitch),
  }))};
}

const benchmarkRows: Record<string, unknown>[] = [];
afterAll(() => {
  if (process.env.M1_BENCHMARK_OUTPUT) {
    writeFileSync(process.env.M1_BENCHMARK_OUTPUT, JSON.stringify(benchmarkRows, null, 2)+'\n');
  }
});

function withinOnePercent(actual: number, reference: number, label: string) {
  expect(Number.isFinite(actual), label).toBe(true);
  expect(Math.abs(actual-reference)/Math.abs(reference), label).toBeLessThanOrEqual(.01);
}

describe('M1 reference building equilibrium', () => {
  it.each(references)('$name', async ref => {
    const options: BuildingToFrameOptions = {
      archetypeId: ref.commercial ? 'commercial_it_park' : 'residential_apartment',
      columnType: ref.commercial ? 'composite_src' : 'rectangular_rcc',
      seismicZone: 'III', soilType: 'II', importanceFactor: 1.2, responseReductionFactor: 5,
      liveLoadKnM2: 3, slabThicknessMm: 160,
    };
    const frame = buildingToFrame(referenceBuilding(ref), options);
    const analysis = await analyzeFrame(frame.frame, 'builtin-fea');
    expect(frame.levels.length).toBe(ref.storeys);
    const sumLoad = (id: string, axis: number) => frame.frame.loadCases.find(c=>c.id===id)!
      .nodalLoads.reduce((sum,n)=>sum+n.components[axis]!,0)/1000;
    let verticalErrorPct = 0, beamErrorPct = 0, punchingErrorMpa = 0;
    for (const id of ['DL','LL']) {
      const supports = new Set(frame.baseColumnNodes.map(n=>n.baseNodeId));
      const reactions = analysis.cases.find(c=>c.id===id)!.nodes.filter(n=>supports.has(n.id))
        .reduce((sum,n)=>sum+n.reactions[2]!,0)/1000;
      verticalErrorPct = Math.max(verticalErrorPct,100*Math.abs(reactions/(-sumLoad(id,2))-1));
      withinOnePercent(reactions, -sumLoad(id,2), id+' vertical equilibrium');
    }
    // IS 1893-1:2016 equivalent-static reference with medium soil, 5% damping.
    const period = .075 * (3.2*ref.storeys)**.75;
    const spectral = period <= .55 ? 2.5 : 1.36/period;
    const weight = -(sumLoad('DL',2)+.25*sumLoad('LL',2));
    const vb = .16/2 * 1.2/5 * spectral * weight;
    withinOnePercent(frame.baseShearKn, vb, 'Vb from independent load summation');
    withinOnePercent(sumLoad('EQX',0), vb, 'assembled lateral loads');
    expect(frame.beams.length).toBeGreaterThan(0);
    for (const beam of frame.beams) {
      const diagram = beamForceDiagram(frame,analysis,beam,'1.5(DL+LL)')!;
      const wL = 1.5*(beam.serviceDlKnPerM+beam.serviceLlKnPerM)*beam.lengthMm/1000;
      beamErrorPct = Math.max(beamErrorPct,100*Math.abs((diagram.vuLeftKn-diagram.vuRightKn)/wL-1));
      withinOnePercent(diagram.vuLeftKn-diagram.vuRightKn,wL,'beam '+beam.id);
    }
    const foundation = designFoundationSystem(frame,analysis,{foundationType:ref.irregular?'mat_raft':'pad_footing', sbcKnM2:250});
    expect(foundation.footings.length).toBeGreaterThan(0);
    withinOnePercent(foundation.footings.reduce((s,f)=>s+f.serviceLoadKn,0),
      -(sumLoad('DL',2)+sumLoad('LL',2)), 'loads delivered to foundations');
    // Independently recover pressure from the factored loads and the
    // physical bearing area. Use the actual free-edge perimeter on the raft.
    const raftAreaM2 = ref.irregular ? 5 * (ref.pitch/1000)**2 : 0;
    const raftPressure = ref.irregular
      ? foundation.footings.reduce((sum, f) => sum + f.factoredLoadKn, 0) / raftAreaM2 : 0;
    let punchingChecks = 0;
    for (const f of foundation.footings) {
      const col = frame.baseColumnNodes.find(n => f.columnTags.length===1 && n.columnTag === f.columnTags[0]);
      if (!col || (f.kind !== 'PAD' && f.kind !== 'RAFT_ZONE')) continue;
      const isRaft = f.kind === 'RAFT_ZONE';
      const effectiveDepth = f.depthMm + (f.pedestalDropMm ?? 0) - (isRaft ? 91 : 58);
      const ax = col.widthMm + effectiveDepth, ay = col.depthMm + effectiveDepth;
      // Near each support the axis-aligned L occupies one, two or three
      // quadrants. Each contributes one quarter of the critical rectangle
      // and its corresponding two half-sides to the shear perimeter.
      const quadrants = [-1,1].flatMap(dx => [-1,1].map(dy => {
        const x = col.xMm + dx*ax/4, y = col.yMm + dy*ay/4;
        return x>0 && y>0 && x<3*ref.pitch && y<3*ref.pitch && (x<ref.pitch || y<ref.pitch);
      }));
      const fraction = isRaft ? quadrants.filter(Boolean).length/4 : 1;
      const p = isRaft ? raftPressure : f.factoredLoadKn/(f.lengthMm*f.widthMm/1e6);
      const shearN = 1000 * (f.factoredLoadKn-p*ax*ay*fraction/1e6);
      const stress = Math.max(0, shearN)/(2*(ax+ay)*fraction*effectiveDepth);
      punchingErrorMpa = Math.max(punchingErrorMpa, Math.abs(stress-f.punchingTauVMpa));
      expect(Math.abs(stress-f.punchingTauVMpa)).toBeLessThan(.001);
      expect(f.punchingCapacityMpa).toBeCloseTo(.25*Math.sqrt(Math.min(frame.fckMpa,35)),2);
      punchingChecks++;
    }
    expect(punchingChecks).toBeGreaterThan(0);
    const evaluation = evaluateStructuralDesign(frame,analysis);
    const design = evaluation.columns.find(c => c.floorIndex===0)!;
    const member = frame.frame.elements.find(e=>e.id===design.id)!;
    const count = Math.round(design.longitudinalAreaMm2/(Math.PI*design.longitudinalBarDiameterMm**2/4));
    benchmarkRows.push({project:ref.name, column:{type:design.columnType,widthMm:design.widthMm,depthMm:design.depthMm,
      fck:frame.fckMpa,fy:frame.fyMpa,cover:frame.clearCoverColumnMm,count,barDiaMm:design.longitudinalBarDiameterMm,
      puKn:design.puKn,mux1KnM:design.mux1KnM,muy1KnM:design.muy1KnM,geometry:member.sectionGeometry}, storeys:ref.storeys, solver:analysis.backend, verticalErrorPct,
      beamErrorPct, baseShearKn:frame.baseShearKn, handBaseShearKn:vb, punchingChecks, punchingErrorMpa});
    if (ref.irregular) {
      expect(raftPressure).toBeGreaterThan(0);
      expect(frame.reEntrantRatioX).toBeGreaterThan(.15);
      expect(frame.reEntrantRatioY).toBeGreaterThan(.15);
      expect(evaluation.irregularity.reEntrantIrregular).toBe(true);
      expect(evaluation.irregularity.maxTorsionRatio).toBeGreaterThanOrEqual(1.0);
    }
  }, 60000);

  it('PEB Steel Warehouse (peb_portal_frame): tapered I sections, R=4.0 base shear & equilibrium', async () => {
    const pitchX = 8000;
    const pitchY = 6000;
    const boundary = {
      points: [
        { x: 0, y: 0 },
        { x: 2 * pitchX, y: 0 },
        { x: 2 * pitchX, y: 2 * pitchY },
        { x: 0, y: 2 * pitchY },
      ],
    };
    const bld = createBuilding({
      name: 'PEB Warehouse M1',
      projectId: 'peb-m1',
      site: {
        plotWidth: 3 * pitchX,
        plotDepth: 3 * pitchY,
        plannedFloorCount: 1,
        roadFacing: Direction.North,
        setbacks: { front: 0, rear: 0, left: 0, right: 0 },
      },
      floors: [{ buildingId: 'peb-m1', level: 0, floorHeight: 6000, boundary, name: 'PEB Hall' }],
    });
    const warehouse: Building = {
      ...bld,
      floors: bld.floors.map(f => ({
        ...f,
        columns: [0, 1, 2].flatMap(ix =>
          [0, 1, 2].map(iy => ({
            id: `${f.id}-C-${ix}-${iy}`,
            floorId: f.id,
            position: { x: ix * pitchX, y: iy * pitchY },
            width: 320,
            depth: 500,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          })),
        ),
      })),
    };

    const derived = buildingToFrame(warehouse, {
      archetypeId: 'industrial_peb_warehouse',
      framingSystem: 'peb_portal_frame',
      seismicZone: 'III',
      soilType: 'II',
      importanceFactor: 1.0,
      liveLoadKnM2: 1.5,
      slabThicknessMm: 150,
    });
    expect(derived.responseReductionR).toBe(4.0);
    expect(derived.frame.elements.every(e => e.sectionType === 'peb_tapered_i' && e.sectionGeometry?.kind === 'peb_tapered_i')).toBe(true);
    expect(derived.frame.elements.every(e => e.elasticModulusMpa === 200_000 && e.poissonRatio === 0.3)).toBe(true);

    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const sumLoad = (id: string, axis: number) =>
      derived.frame.loadCases.find(c => c.id === id)!.nodalLoads.reduce((s, n) => s + n.components[axis]!, 0) / 1000;
    const supports = new Set(derived.baseColumnNodes.map(n => n.baseNodeId));
    for (const id of ['DL', 'LL']) {
      const reactions = analysis.cases.find(c => c.id === id)!.nodes
        .filter(n => supports.has(n.id))
        .reduce((s, n) => s + n.reactions[2]!, 0) / 1000;
      withinOnePercent(reactions, -sumLoad(id, 2), `PEB ${id} vertical equilibrium`);
    }
    const period = 0.075 * Math.pow(6.0, 0.75);
    const saG = period <= 0.55 ? 2.5 : 1.36 / period;
    const weight = -(sumLoad('DL', 2) + 0.25 * sumLoad('LL', 2));
    const handVb = (0.16 / 2) * (1.0 / 4.0) * saG * weight;
    withinOnePercent(derived.baseShearKn, handVb, 'PEB IS 1893 base shear (R=4.0)');
    for (const beam of derived.beams) {
      const d = beamForceDiagram(derived, analysis, beam, '1.5(DL+LL)')!;
      const wL = 1.5 * (beam.serviceDlKnPerM + beam.serviceLlKnPerM) * (beam.lengthMm / 1000);
      withinOnePercent(d.vuLeftKn - d.vuRightKn, wL, `PEB rafter ${beam.id} equilibrium`);
    }
  });

  it('derives both l_flush_rc corners and t_flush_rc junctions & verifies IS 8009-1 settlement', async () => {
    const ref = references[0]!;
    const frame = buildingToFrame(referenceBuilding(ref), {
      columnType: 'l_t_flush_rcc',
      seismicZone: 'III',
      soilType: 'II',
      concreteGrade: 'M30',
      steelGrade: 'Fe500',
    });
    const kinds = new Set(frame.frame.elements.map(e => e.sectionGeometry?.kind).filter(Boolean));
    expect(kinds.has('l_flush_rc')).toBe(true);
    expect(kinds.has('t_flush_rc')).toBe(true);

    const analysis = await analyzeFrame(frame.frame, 'builtin-fea');
    const soil: SettlementProfile = {
      source: 'M1 geotechnical borehole BH-1',
      elasticModulusKpa: 18_000,
      poissonsRatio: 0.35,
      elasticInfluenceFactor: 0.91,
      removedOverburdenKpa: 0,
      layers: [
        {
          thicknessM: 2.5,
          initialVoidRatio: 0.75,
          effectiveStressKpa: 130,
          preconsolidationKpa: 190,
          compressionIndex: 0.14,
          recompressionIndex: 0.025,
          stressInfluenceFactor: 0.45,
          settlementCorrection: 1.0,
        },
      ],
    };
    const settle = shallowSettlement(240, 2.0, soil)!;
    expect(settle.immediateMm).toBeGreaterThan(0);
    expect(settle.primaryMm).toBeGreaterThan(0);
    expect(settle.totalMm).toBeCloseTo(settle.immediateMm + settle.primaryMm, 6);

    const foundation = designFoundationSystem(frame, analysis, {
      sbcKnM2: 250,
      foundationType: 'pad_footing',
      settlementProfile: soil,
    });
    expect(foundation.allPass).toBe(true);
    expect(foundation.maxSettlementMm).toBeGreaterThan(0);
    expect(foundation.maxSettlementMm!).toBeLessThanOrEqual(50);
  });

  it('matches :8100 sectionproperties FEM (< 2%) across all 5 section kinds & PyNiteFEA live solve parity', async () => {
    const solverUrl = process.env.SOLVER_URL || 'http://127.0.0.1:8100';
    let online = false;
    try {
      const h = await fetch(`${solverUrl}/health`, { signal: AbortSignal.timeout(2500) });
      online = h.ok;
    } catch {
      online = false;
    }
    if (!online) {
      if (process.env.REQUIRE_SOLVER_8100 === '1') {
        throw new Error(`Python structural sidecar offline at ${solverUrl}`);
      }
      return;
    }

    const src = computeColumnSectionProperties('composite_src', 500, 650, 35);
    const cfst = computeColumnSectionProperties('composite_cfst', 550, 550, 40);
    const lFlush = computeColumnSectionProperties('l_t_flush_rcc', 230, 500, 30, 'l_flush_rc');
    const tFlush = computeColumnSectionProperties('l_t_flush_rcc', 230, 500, 30, 't_flush_rc');
    const peb = computePebTaperedISectionProperties(240, 350, 550, 0.5, 14, 10, 200_000);

    const cases = [
      { name: 'composite_src', spec: src.sectionGeometry!, area: src.transformedAreaMm2!, ixx: src.ixxMm4, iyy: src.iyyMm4 },
      { name: 'composite_cfst', spec: cfst.sectionGeometry!, area: cfst.transformedAreaMm2!, ixx: cfst.ixxMm4, iyy: cfst.iyyMm4 },
      { name: 'l_flush_rc', spec: lFlush.sectionGeometry!, area: lFlush.agMm2, ixx: lFlush.ixxMm4, iyy: lFlush.iyyMm4 },
      { name: 't_flush_rc', spec: tFlush.sectionGeometry!, area: tFlush.agMm2, ixx: tFlush.ixxMm4, iyy: tFlush.iyyMm4 },
      { name: 'peb_tapered_i', spec: peb.sectionGeometry, area: peb.agMm2, ixx: peb.ixxMm4, iyy: peb.iyyMm4 },
    ];

    for (const c of cases) {
      const res = await fetch(`${solverUrl}/structural/section-properties`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(c.spec),
      });
      expect(res.ok, `${c.name} HTTP ${res.status}`).toBe(true);
      const fem = (await res.json()) as { transformedAreaMm2: number; ixxMm4: number; iyyMm4: number; engine: string };
      expect(fem.engine).toBe('sectionproperties');
      expect(Math.abs(fem.transformedAreaMm2 - c.area) / c.area, `${c.name} area parity`).toBeLessThanOrEqual(0.02);
      expect(Math.abs(fem.ixxMm4 - c.ixx) / c.ixx, `${c.name} Ixx parity`).toBeLessThanOrEqual(0.02);
      expect(Math.abs(fem.iyyMm4 - c.iyy) / c.iyy, `${c.name} Iyy parity`).toBeLessThanOrEqual(0.02);
    }

    // Live PyNiteFEA solve parity on composite_src 8.4m bay IT park vs builtin-fea
    const itPark = buildingToFrame(referenceBuilding(references[2]!), {
      archetypeId: 'commercial_it_park',
      columnType: 'composite_src',
      seismicZone: 'III',
      soilType: 'II',
      importanceFactor: 1.2,
      responseReductionFactor: 5,
    });
    const probeSolve = await fetch(`${solverUrl}/solve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(itPark.frame),
    });
    expect(probeSolve.ok, `/solve HTTP ${probeSolve.status}: ${probeSolve.ok ? 'ok' : await probeSolve.text()}`).toBe(true);
    const [pyniteRes, tsRes] = await Promise.all([
      analyzeFrame(itPark.frame, 'pynite'),
      analyzeFrame(itPark.frame, 'builtin-fea'),
    ]);
    expect(pyniteRes.backend).toBe('pynite');
    const supports = new Set(itPark.baseColumnNodes.map(n => n.baseNodeId));
    const pyniteDl = pyniteRes.cases.find(c => c.id === 'DL')!.nodes
      .filter(n => supports.has(n.id))
      .reduce((s, n) => s + n.reactions[2]!, 0);
    const tsDl = tsRes.cases.find(c => c.id === 'DL')!.nodes
      .filter(n => supports.has(n.id))
      .reduce((s, n) => s + n.reactions[2]!, 0);
    withinOnePercent(pyniteDl, tsDl, 'PyNiteFEA vs builtin-fea DL base reaction parity');
  }, 60_000);
});
