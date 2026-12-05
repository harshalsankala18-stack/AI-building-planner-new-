import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, createBuilding, type Building, type Floor, type Point } from '@ai-floor-planner/core';
import { analyzeFrame } from '../analyze-frame.js';
import { buildingToFrame } from '../building-to-frame.js';
import { evaluateStructuralDesign } from '../code-checks.js';
import { REBAR_COLORS, buildStoreyRebarCage, jointCatalogue } from '../part2/rebar-detailing.js';
import { synthesizeBeamDetailing, synthesizeColumnDetailing, synthesizeSlabDetailing } from '../site-detailing.js';

type Use = NonNullable<Floor['floorUse']>;

function makeTower(framingSystem: 'smrf' | 'pt_long_span' = 'smrf', columnType: 'rectangular_rcc' | 'composite_src' = 'rectangular_rcc'): Building {
  const plate: Point[] = [
    { x: 0, y: 0 },
    { x: 18000, y: 0 },
    { x: 18000, y: 12000 },
    { x: 0, y: 12000 },
  ];
  const pts: Point[] = [];
  for (let x = 500; x <= 17500; x += 5500) {
    for (let y = 500; y <= 11500; y += 5500) {
      pts.push({ x, y });
    }
  }
  const stack: Array<{ use: Use; name: string }> = [
    { use: 'STILT_PARKING', name: 'STILT' },
    { use: 'RESIDENTIAL_TYPICAL', name: '1F' },
    { use: 'RESIDENTIAL_TYPICAL', name: '2F' },
    { use: 'ROOF', name: 'ROOF' },
  ];
  const b = createBuilding({
    projectId: `site-pt-${framingSystem}`,
    name: `site-pt-${framingSystem}`,
    site: {
      plotWidth: 24000,
      plotDepth: 18000,
      roadFacing: Direction.North,
      plannedFloorCount: stack.length,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: stack.map((f, level) => ({
      buildingId: `site-pt-${framingSystem}`,
      level,
      floorHeight: 3150,
      name: f.name,
      boundary: { points: plate },
    })),
  });
  return {
    ...b,
    metadata: {
      ...b.metadata,
      structuralPreferences: { columnType, framingSystem },
    } as Building['metadata'],
    floors: b.floors.map((fl, i) => ({
      ...fl,
      floorUse: stack[i]!.use,
      columns: pts.map((p, k) => ({
        id: `col_${i}_${k}`,
        floorId: fl.id,
        position: p,
        width: 350,
        depth: 500,
        shape: ColumnShape.Rectangular,
        isStructural: true,
      })),
    })),
  } as Building;
}

describe('Site-Executable Detailing, Confinement Cores & IS 1343 PT Engineering', () => {
  it('exposes the high-contrast color palette and emits extra top, cranked slab & cross-tie rebar families', async () => {
    expect(REBAR_COLORS.beam_top).toBe('#FF4D4F');
    expect(REBAR_COLORS.beam_bottom).toBe('#38BDF8');
    expect(REBAR_COLORS.beam_extra_top).toBe('#F59E0B');
    expect(REBAR_COLORS.stirrup).toBe('#10B981');
    expect(REBAR_COLORS.slab_crank).toBe('#22D3EE');
    expect(REBAR_COLORS.pt_tendon).toBe('#C084FC');

    const b = makeTower('smrf', 'rectangular_rcc');
    const derived = buildingToFrame(b, { framingSystem: 'smrf' });
    const fea = await analyzeFrame(derived.frame);
    const evaluation = evaluateStructuralDesign(derived, fea);
    const cage = buildStoreyRebarCage(derived, evaluation, 1);

    expect(cage.counts.column_tie).toBeGreaterThan(0);
    expect(cage.counts.beam_extra_top).toBeGreaterThan(0);
    expect(cage.counts.slab_crank).toBeGreaterThan(0);

    const joints = jointCatalogue(derived, evaluation);
    const types = new Set(joints.map(j => j.type));
    expect(types.has('CANTILEVER_SLAB_BOTTOM')).toBe(true);
    expect(types.has('STAIR_Z_BEAM')).toBe(true);
    expect(types.has('COLUMN_FOUNDATION')).toBe(true);
  }, 30_000);

  it('synthesizes IS 13920 column cross-ties, double-layer core, and SRC steel core reduction', () => {
    const multiLink = synthesizeColumnDetailing({
      widthMm: 350,
      depthMm: 600,
      barCount: 12,
      barDiaMm: 20,
      coverMm: 40,
      tieDiaMm: 8,
      fckMpa: 30,
      fyMpa: 500,
      steelRatioPct: 1.8,
      columnType: 'rectangular_rcc',
      clearHeightMm: 3000,
    });
    expect(multiLink.internalTieCount).toBeGreaterThanOrEqual(2);
    expect(multiLink.links.some(l => l.kind === 'INNER_RECT' || l.kind === 'DIAMOND' || l.kind === 'CROSSTIE_X')).toBe(true);

    const doubleCore = synthesizeColumnDetailing({
      widthMm: 300,
      depthMm: 450,
      barCount: 16,
      barDiaMm: 20,
      coverMm: 40,
      tieDiaMm: 10,
      fckMpa: 35,
      fyMpa: 500,
      steelRatioPct: 3.7,
      columnType: 'rectangular_rcc',
    });
    expect(doubleCore.tier).toBe('DOUBLE_LAYER_CORE');
    expect(doubleCore.doubleLayerCage).toBe(true);
    expect(doubleCore.innerCoreBars?.count).toBeGreaterThan(0);

    const srcCol = synthesizeColumnDetailing({
      widthMm: 350,
      depthMm: 450,
      barCount: 8,
      barDiaMm: 20,
      coverMm: 40,
      tieDiaMm: 8,
      fckMpa: 40,
      fyMpa: 500,
      steelRatioPct: 2.0,
      columnType: 'composite_src',
      steelCoreAreaMm2: 6500,
    });
    expect(srcCol.tier).toBe('SRC_STEEL_CORE');
    expect(srcCol.srcCore?.areaReductionPct).toBeGreaterThanOrEqual(20);
  });

  it('designs IS 1343:2012 post-tensioned beams with parabolic tendons, passing stresses & material savings', async () => {
    const ptBeam = synthesizeBeamDetailing({
      widthMm: 400,
      depthMm: 350,
      spanMm: 6500,
      coverMm: 25,
      fckMpa: 35,
      fyMpa: 500,
      muKnM: 165,
      vuKn: 110,
      serviceDlKnPerM: 22,
      serviceLlKnPerM: 6,
      topBotSpec: '2-#16 + 3-#16',
      stirrupDiaMm: 8,
      midspanStirrupSpacingMm: 150,
      framingSystem: 'pt_long_span',
    });
    expect(ptBeam.framingMode).toBe('POST_TENSIONED_IS1343');
    expect(ptBeam.ptSpec?.enabled).toBe(true);
    expect(ptBeam.ptSpec?.stressesPass).toBe(true);
    expect(ptBeam.ptSpec?.concreteSavedPct).toBeGreaterThan(10);

    const deepRccBeam = synthesizeBeamDetailing({
      widthMm: 300,
      depthMm: 800,
      spanMm: 7000,
      coverMm: 25,
      fckMpa: 30,
      fyMpa: 500,
      muKnM: 260,
      vuKn: 180,
      serviceDlKnPerM: 20,
      serviceLlKnPerM: 5,
      topBotSpec: '4-#20 + 4-#20',
      stirrupDiaMm: 10,
      midspanStirrupSpacingMm: 150,
    });
    expect(deepRccBeam.sideFaceRequired).toBe(true);
    expect(deepRccBeam.sideFaceBarsPerFace).toBeGreaterThanOrEqual(1);

    const b = makeTower('pt_long_span', 'rectangular_rcc');
    const derived = buildingToFrame(b, { framingSystem: 'pt_long_span' });
    const fea = await analyzeFrame(derived.frame);
    const evaluation = evaluateStructuralDesign(derived, fea);
    const cage = buildStoreyRebarCage(derived, evaluation, 1);

    expect(evaluation.concreteGrade).toBe('M35');
    expect(evaluation.ptFramingSummary?.enabled).toBe(true);
    expect(evaluation.ptFramingSummary?.ptBeamCount).toBeGreaterThan(0);
    expect(evaluation.ptFramingSummary?.concreteSavedPct).toBeGreaterThanOrEqual(12);
    expect(cage.counts.pt_tendon).toBeGreaterThan(0);
  }, 30_000);

  it('classifies two-way vs one-way slabs and enforces SP 34 cranks & IS 456 Annex D corner torsion mats', () => {
    const twoWay = synthesizeSlabDetailing({
      lxM: 4.5,
      lyM: 5.5,
      thicknessMm: 150,
      coverMm: 20,
      mainDiaXMm: 8,
      spacingXMm: 150,
      distDiaYMm: 8,
      spacingYMm: 175,
      discontinuousEdges: 2,
    });
    expect(twoWay.classification).toBe('TWO_WAY');
    expect(twoWay.effectiveDepthXMm).toBeGreaterThan(twoWay.effectiveDepthYMm);
    expect(twoWay.torsionZoneMm).toBe(900);
    expect(twoWay.crankAngleDeg).toBe(45);

    const oneWay = synthesizeSlabDetailing({
      lxM: 2.5,
      lyM: 5.5,
      thicknessMm: 140,
      coverMm: 20,
      mainDiaXMm: 10,
      spacingXMm: 150,
      distDiaYMm: 8,
      spacingYMm: 200,
    });
    expect(oneWay.classification).toBe('ONE_WAY');
  });
});
