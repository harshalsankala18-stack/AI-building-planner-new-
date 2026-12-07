import type { FramingSystemId } from '@ai-floor-planner/core';

export interface MixedSteelCombination {
  readonly bars: readonly { readonly count: number; readonly diaMm: number }[];
  readonly label: string;
  readonly totalBars: number;
  readonly areaProvidedMm2: number;
  readonly areaRequiredMm2: number;
  readonly excessPct: number;
  readonly layeredSplit: boolean;
  readonly layer1Label: string;
  readonly layer2Label?: string;
  readonly spacerMm: number;
  readonly effectiveDepthMm: number;
  readonly clearHorizontalGapMm: number;
}

export interface Cl41TorsionResult {
  readonly tuKnM: number;
  readonly equivalentShearKn: number;
  readonly tauVeMpa: number;
  readonly tauCMaxMpa: number;
  readonly mtKnM: number;
  readonly me1KnM: number;
  readonly me2KnM: number;
  readonly closedTorsionStirrupSpec: string;
  readonly sideFaceWebSteelRequired: boolean;
  readonly sideFaceAslMm2: number;
  readonly torsionPass: boolean;
}

export interface PanelContinuityEdges {
  readonly top: boolean;
  readonly bottom: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export interface Table26SlabCoefficients {
  readonly caseId: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  readonly caseDescription: string;
  readonly ratioLyLx: number;
  readonly alphaXPos: number;
  readonly alphaXNeg: number;
  readonly alphaYPos: number;
  readonly alphaYNeg: number;
  readonly discontinuousEdges: number;
}

export interface DetailedSlabPanelResult {
  readonly panelRole: 'ONE_WAY' | 'TWO_WAY' | 'CANTILEVER_AT_BEAM_TOP' | 'CANTILEVER_AT_BEAM_BOTTOM' | 'SUNKEN_DROP';
  readonly table26: Table26SlabCoefficients;
  readonly optimalThicknessMm: number;
  readonly coverMm: number;
  readonly dxMm: number;
  readonly dyMm: number;
  readonly astReqXPosMm2: number;
  readonly astReqXNegMm2: number;
  readonly astReqYPosMm2: number;
  readonly astReqYNegMm2: number;
  readonly crankDiscontRatio: 0.15;
  readonly crankContStartRatio: 0.25;
  readonly crankContExtendRatio: 0.30;
  readonly crankAngleDeg: 45;
  readonly crankDropMm: number;
  readonly edgeHookMm: 150;
  readonly torsionZoneMm: number;
  readonly torsionAstCornerMm2: number;
  readonly chairDiaMm: 10 | 12;
  readonly chairHeightMm: number;
  readonly chairSpacingMm: 1000;
  readonly serviceStressFsMpa: number;
  readonly modificationFactorKt: number;
  readonly allowableLdRatio: number;
  readonly actualLdRatio: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const BAR_AREA = (d: number) => (Math.PI * d * d) / 4;

const PRIMARY_DIAS = [12, 16, 20, 25] as const;
const SECONDARY_DIAS = [10, 12, 16, 20] as const;

interface RawMixedCand {
  readonly bars: readonly { readonly count: number; readonly diaMm: number }[];
  readonly area: number;
  readonly total: number;
  readonly label: string;
  readonly maxDia: number;
}

function buildMixedCatalog(dias: readonly number[]): RawMixedCand[] {
  const out: RawMixedCand[] = [];
  for (const d of dias) {
    for (let n = 2; n <= 6; n++) {
      out.push({ bars: [{ count: n, diaMm: d }], area: n * BAR_AREA(d), total: n, label: `${n}-T${d}`, maxDia: d });
    }
  }
  for (let i = 0; i < dias.length; i++) {
    const d1 = dias[i]!;
    for (let j = i + 1; j < dias.length; j++) {
      const d2 = dias[j]!;
      for (let n1 = 1; n1 <= 4; n1++) {
        for (let n2 = 1; n2 <= 4; n2++) {
          const total = n1 + n2;
          if (total < 2 || total > 7) continue;
          out.push({
            bars: [{ count: n2, diaMm: d2 }, { count: n1, diaMm: d1 }],
            area: n1 * BAR_AREA(d1) + n2 * BAR_AREA(d2),
            total,
            label: `${n2}-T${d2} + ${n1}-T${d1}`,
            maxDia: d2,
          });
        }
      }
    }
  }
  return out.sort((a, c) => (a.area + (a.bars.length > 1 ? 4 : 0)) - (c.area + (c.bars.length > 1 ? 4 : 0)));
}

const PRIMARY_CATALOG = buildMixedCatalog(PRIMARY_DIAS);
const SECONDARY_CATALOG = buildMixedCatalog(SECONDARY_DIAS);

/**
 * Select practical mixed-diameter tension/compression bar combinations (`[10, 12, 16, 20, 25]`)
 * minimizing over-provisioned steel while enforcing IS 456 Cl. 26.3 spacing and automatic
 * two-layer bundling (`25 mm` vertical spacers, recomputed `d_eff`) on narrow beam webs.
 */
export function designMixedBeamSteelZone(input: {
  readonly astReqMm2: number;
  readonly beamWidthMm: number;
  readonly beamDepthMm: number;
  readonly coverMm: number;
  readonly stirrupDiaMm: number;
  readonly isSecondaryBeam?: boolean;
  readonly maxAggregateMm?: number;
}): MixedSteelCombination {
  const { astReqMm2, beamWidthMm: b, beamDepthMm: D, coverMm, stirrupDiaMm } = input;
  const minSpacer = Math.max(input.maxAggregateMm ?? 20, 25);
  const availWidth = Math.max(45, b - 2 * coverMm - 2 * stirrupDiaMm);
  const catalog = input.isSecondaryBeam ? SECONDARY_CATALOG : PRIMARY_CATALOG;

  let best = catalog[0]!;
  let bestScore = Infinity;
  const reqFloor = astReqMm2 * 0.995;
  for (let i = 0; i < catalog.length; i++) {
    const c = catalog[i]!;
    if (c.area < reqFloor) continue;
    const score = (c.area - astReqMm2) + (c.bars.length > 1 ? 8 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = c;
      if (score <= 15) break;
    }
  }

  // Expand ordered list of individual bars (largest outer / Layer 1 first)
  const flatBars: number[] = [];
  for (const g of best.bars) {
    for (let k = 0; k < g.count; k++) flatBars.push(g.diaMm);
  }
  const maxDia = Math.max(...flatBars);
  // How many bars fit cleanly in Layer 1 (<= 150 mm narrow beams capped at 2 bars/layer)
  const maxSingleLayerBars = b <= 165
    ? 2
    : Math.max(2, Math.floor((availWidth + minSpacer) / (maxDia + minSpacer)));

  const layeredSplit = flatBars.length > maxSingleLayerBars;
  const layer1Count = layeredSplit ? Math.min(maxSingleLayerBars, Math.ceil(flatBars.length / 2)) : flatBars.length;
  const layer1Bars = flatBars.slice(0, layer1Count);
  const layer2Bars = flatBars.slice(layer1Count);

  const summarize = (arr: number[]) => {
    const map = new Map<number, number>();
    for (const d of arr) map.set(d, (map.get(d) ?? 0) + 1);
    return [...map.entries()]
      .sort((a, c) => c[0] - a[0])
      .map(([d, n]) => `${n}-T${d}`)
      .join(' + ');
  };

  const layer1Area = layer1Bars.reduce((s, d) => s + BAR_AREA(d), 0);
  const layer2Area = layer2Bars.reduce((s, d) => s + BAR_AREA(d), 0);
  const y1 = coverMm + stirrupDiaMm + Math.max(...layer1Bars) / 2;
  const spacerMm = 25;
  const y2 = y1 + (layer2Bars.length > 0 ? Math.max(...layer1Bars) / 2 + spacerMm + Math.max(...layer2Bars) / 2 : 0);
  const cgOffset = (layer1Area * y1 + layer2Area * y2) / Math.max(1, layer1Area + layer2Area);
  const effectiveDepthMm = Math.round(Math.max(120, D - cgOffset));

  const sumL1Dias = layer1Bars.reduce((s, d) => s + d, 0);
  const clearHorizontalGapMm = Math.round(
    (availWidth - sumL1Dias) / Math.max(1, layer1Bars.length - 1),
  );

  return {
    bars: best.bars,
    label: best.label,
    totalBars: best.total,
    areaProvidedMm2: Math.round(best.area),
    areaRequiredMm2: Math.round(astReqMm2),
    excessPct: r1(((best.area - astReqMm2) / Math.max(1, astReqMm2)) * 100),
    layeredSplit,
    layer1Label: summarize(layer1Bars),
    ...(layer2Bars.length > 0 ? { layer2Label: summarize(layer2Bars) } : {}),
    spacerMm,
    effectiveDepthMm,
    clearHorizontalGapMm,
  };
}

/**
 * IS 456:2000 Cl. 41.1–41.4.3 Combined Shear & Torsion check.
 */
export function computeIs456Cl41Torsion(input: {
  readonly tuKnM: number;
  readonly vuKn: number;
  readonly muKnM: number;
  readonly bMm: number;
  readonly dTotMm: number;
  readonly dEffMm: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly coverMm: number;
  readonly stirrupDiaMm?: number;
}): Cl41TorsionResult {
  const { tuKnM, vuKn, muKnM, bMm: b, dTotMm: D, dEffMm: d, fckMpa, fyMpa, coverMm } = input;
  const stirrupDia = input.stirrupDiaMm ?? 8;
  const equivalentShearKn = r1(vuKn + 1.6 * (Math.abs(tuKnM) / Math.max(0.15, b / 1000)));
  const tauVeMpa = r3((equivalentShearKn * 1000) / Math.max(1, b * d));
  const tauCMaxMpa = r3(0.62 * Math.sqrt(Math.min(40, fckMpa)));

  const mtKnM = r2(Math.abs(tuKnM) * ((1 + D / Math.max(120, b)) / 1.7));
  const me1KnM = r2(muKnM + mtKnM);
  const me2KnM = mtKnM > muKnM ? r2(mtKnM - muKnM) : 0;

  // IS 456 Cl. 41.4.3 closed torsion stirrups: Asv/sv >= Tu / (b1*d1*0.87*fy) + Vu / (2.5*d1*0.87*fy)
  const b1 = Math.max(80, b - 2 * coverMm - stirrupDia);
  const d1 = Math.max(120, D - 2 * coverMm - stirrupDia);
  const fyd = 0.87 * fyMpa;
  const reqAsvOverSv =
    (Math.abs(tuKnM) * 1e6) / (b1 * d1 * fyd) +
    (Math.abs(vuKn) * 1e3) / (2.5 * d1 * fyd);
  const asv2Leg = 2 * BAR_AREA(stirrupDia);
  const maxAllowedSv = Math.min(Math.round(b1), Math.round((b1 + d1) / 4), 300);
  const calcSv = reqAsvOverSv > 1e-4 ? Math.floor(asv2Leg / reqAsvOverSv / 25) * 25 : maxAllowedSv;
  const sv = Math.max(75, Math.min(maxAllowedSv, calcSv));

  const sideFaceWebSteelRequired = D > 750 || (Math.abs(tuKnM) > 0.5 && D > 450) || D >= 600;
  const sideFaceAslMm2 = sideFaceWebSteelRequired ? Math.round(0.001 * b * D) : 0;

  return {
    tuKnM: r2(tuKnM),
    equivalentShearKn,
    tauVeMpa,
    tauCMaxMpa,
    mtKnM,
    me1KnM,
    me2KnM,
    closedTorsionStirrupSpec: `T${stirrupDia} 2L Closed (135° hook) @ ${sv} c/c`,
    sideFaceWebSteelRequired,
    sideFaceAslMm2,
    torsionPass: tauVeMpa <= tauCMaxMpa,
  };
}

// ─── True IS 456:2000 Annex D Table 26 Moments (Cases 1..9 vs r = ly/lx) ─────

const TABLE_26_RATIOS = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0] as const;

interface Table26Entry {
  readonly desc: string;
  readonly axNeg: readonly number[];
  readonly axPos: readonly number[];
  readonly ayNeg: number;
  readonly ayPos: number;
}

const TABLE_26_DATA: Record<1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9, Table26Entry> = {
  1: { desc: 'Interior panel (all 4 edges continuous)', axNeg: [0.032, 0.037, 0.043, 0.047, 0.051, 0.053, 0.060, 0.065], axPos: [0.024, 0.028, 0.032, 0.036, 0.039, 0.041, 0.045, 0.049], ayNeg: 0.032, ayPos: 0.024 },
  2: { desc: 'One short edge discontinuous', axNeg: [0.037, 0.043, 0.048, 0.051, 0.055, 0.057, 0.064, 0.068], axPos: [0.028, 0.032, 0.036, 0.039, 0.041, 0.044, 0.048, 0.052], ayNeg: 0.037, ayPos: 0.028 },
  3: { desc: 'One long edge discontinuous', axNeg: [0.037, 0.044, 0.052, 0.057, 0.063, 0.067, 0.077, 0.085], axPos: [0.028, 0.033, 0.039, 0.044, 0.047, 0.051, 0.059, 0.065], ayNeg: 0.037, ayPos: 0.028 },
  4: { desc: 'Two adjacent edges discontinuous', axNeg: [0.047, 0.053, 0.060, 0.065, 0.071, 0.075, 0.084, 0.091], axPos: [0.035, 0.040, 0.045, 0.049, 0.053, 0.056, 0.063, 0.069], ayNeg: 0.047, ayPos: 0.035 },
  5: { desc: 'Two short edges discontinuous', axNeg: [0.045, 0.049, 0.052, 0.056, 0.059, 0.060, 0.065, 0.069], axPos: [0.035, 0.037, 0.040, 0.043, 0.044, 0.045, 0.049, 0.052], ayNeg: 0.000, ayPos: 0.035 },
  6: { desc: 'Two long edges discontinuous', axNeg: [0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000], axPos: [0.035, 0.043, 0.051, 0.057, 0.063, 0.068, 0.080, 0.088], ayNeg: 0.045, ayPos: 0.035 },
  7: { desc: 'Three edges discontinuous (one long edge continuous)', axNeg: [0.057, 0.064, 0.071, 0.076, 0.080, 0.084, 0.091, 0.097], axPos: [0.043, 0.048, 0.053, 0.057, 0.060, 0.064, 0.069, 0.073], ayNeg: 0.000, ayPos: 0.043 },
  8: { desc: 'Three edges discontinuous (one short edge continuous)', axNeg: [0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000], axPos: [0.043, 0.051, 0.059, 0.065, 0.071, 0.076, 0.087, 0.096], ayNeg: 0.057, ayPos: 0.043 },
  9: { desc: 'Four edges discontinuous (simply supported corner-held)', axNeg: [0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000], axPos: [0.056, 0.064, 0.072, 0.079, 0.085, 0.089, 0.100, 0.107], ayNeg: 0.000, ayPos: 0.056 },
};

function interpTable26(arr: readonly number[], ratio: number): number {
  const r = Math.min(2.0, Math.max(1.0, ratio));
  for (let i = 0; i < TABLE_26_RATIOS.length - 1; i++) {
    const r0 = TABLE_26_RATIOS[i]!;
    const r1v = TABLE_26_RATIOS[i + 1]!;
    if (r >= r0 && r <= r1v) {
      const t = (r - r0) / (r1v - r0);
      return arr[i]! + t * (arr[i + 1]! - arr[i]!);
    }
  }
  return arr[arr.length - 1]!;
}

/**
 * Determine exact IS 456 Table 26 boundary case (`1..9`) from actual panel edge continuity
 * along short (`Lx`) and long (`Ly`) spans.
 */
export function lookupIs456Table26(
  lxM: number,
  lyM: number,
  spanXMm: number,
  spanYMm: number,
  edges?: PanelContinuityEdges,
): Table26SlabCoefficients {
  const ratioLyLx = r2(Math.max(1.0, lyM / Math.max(0.4, lxM)));
  const e = edges ?? { top: true, bottom: true, left: false, right: true };
  // Determine which axis is Lx (short span, spanning across x or y)
  const shortIsX = spanXMm <= spanYMm;
  // Support edges perpendicular to short span carry short-span continuity (2 long edges)
  const longEdge1Cont = shortIsX ? e.left : e.bottom;
  const longEdge2Cont = shortIsX ? e.right : e.top;
  const shortEdge1Cont = shortIsX ? e.bottom : e.left;
  const shortEdge2Cont = shortIsX ? e.top : e.right;

  const discontLong = (longEdge1Cont ? 0 : 1) + (longEdge2Cont ? 0 : 1);
  const discontShort = (shortEdge1Cont ? 0 : 1) + (shortEdge2Cont ? 0 : 1);
  const discontTotal = discontLong + discontShort;

  let caseId: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 = 4;
  if (discontTotal === 0) caseId = 1;
  else if (discontTotal === 1) caseId = discontShort === 1 ? 2 : 3;
  else if (discontTotal === 2) {
    if (discontShort === 1 && discontLong === 1) caseId = 4;
    else if (discontShort === 2) caseId = 5;
    else caseId = 6;
  } else if (discontTotal === 3) {
    caseId = discontShort === 2 ? 7 : 8;
  } else {
    caseId = 9;
  }

  const row = TABLE_26_DATA[caseId];
  return {
    caseId,
    caseDescription: row.desc,
    ratioLyLx,
    alphaXPos: r3(interpTable26(row.axPos, ratioLyLx)),
    alphaXNeg: r3(interpTable26(row.axNeg, ratioLyLx)),
    alphaYPos: row.ayPos,
    alphaYNeg: row.ayNeg,
    discontinuousEdges: discontTotal,
  };
}

/**
 * Full panel-by-panel IS 456 Annex D + SP 34 Ch. 9 slab designer.
 * Automatically picks optimal panel thickness (`[115, 125, 140, 150, 165, 175, 200]`) when `autoThickness`
 * is true, computes exact outer/inner effective depths (`dx`, `dy`), `45°` cranks (`0.15L/0.25L/0.30L`),
 * `Lx/5 × Lx/5` corner torsion steel, and `T10/T12 @ 1000 c/c` chair specs.
 */
export function synthesizePanelSlabDesign(input: {
  readonly lxM: number;
  readonly lyM: number;
  readonly spanXMm: number;
  readonly spanYMm: number;
  readonly thicknessMm: number;
  readonly autoThickness?: boolean;
  readonly floorFinishKnM2: number;
  readonly liveLoadKnM2: number;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly coverMm?: number;
  readonly continuousEdges?: PanelContinuityEdges;
  readonly panelRoleOverride?: DetailedSlabPanelResult['panelRole'];
  readonly framingSystem?: FramingSystemId;
}): DetailedSlabPanelResult {
  const aspect = input.lyM / Math.max(0.4, input.lxM);
  const panelRole: DetailedSlabPanelResult['panelRole'] = input.panelRoleOverride
    ?? (aspect >= 2.0 ? 'ONE_WAY' : 'TWO_WAY');
  const isCantilever = panelRole === 'CANTILEVER_AT_BEAM_TOP' || panelRole === 'CANTILEVER_AT_BEAM_BOTTOM';
  const coverMm = input.coverMm ?? (isCantilever || panelRole === 'SUNKEN_DROP' ? 25 : 20);
  const table26 = lookupIs456Table26(input.lxM, input.lyM, input.spanXMm, input.spanYMm, input.continuousEdges);

  const calcAstStrip = (muKnM: number, dMm: number) => {
    const k = Math.min(0.18, (muKnM * 1_000_000) / Math.max(1, input.fckMpa * 1000 * dMm * dMm));
    const z = dMm * Math.max(0.75, 0.5 + Math.sqrt(Math.max(0.05, 0.25 - k / 1.13)));
    return (muKnM * 1_000_000) / (0.87 * input.fyMpa * z);
  };

  // IS 456 Fig. 4 modification factor kt vs fs & pt
  const calcKt = (ptPct: number, fsMpa: number) => {
    const p = Math.max(0.15, Math.min(1.8, ptPct));
    const den = 0.225 + 0.00322 * fsMpa - 0.625 * Math.log10(1 / p);
    return r2(Math.max(0.85, Math.min(2.0, 1 / Math.max(0.5, den))));
  };

  const candidates = input.autoThickness
    ? [115, 125, 140, 150, 165, 175, 200, 225, 250]
    : [input.thicknessMm];

  let chosenT = candidates[candidates.length - 1]!;
  let finalDx = chosenT - coverMm - 4;
  let finalDy = finalDx - 8;
  let finalAst = { xPos: 0, xNeg: 0, yPos: 0, yNeg: 0 };
  let finalKt = 1.3;
  let finalFs = 0.58 * input.fyMpa;
  let finalAllowLd = 32;
  let finalActualLd = 20;

  for (const t of candidates) {
    const dx = t - coverMm - 4; // assuming 8mm/10mm main bar centroid initially
    const dy = Math.max(60, dx - 9);
    const wu = 1.5 * ((t / 1000) * 25 + input.floorFinishKnM2 + input.liveLoadKnM2);

    let axPos = table26.alphaXPos;
    let axNeg = table26.alphaXNeg;
    let ayPos = table26.alphaYPos;
    let ayNeg = table26.alphaYNeg;
    if (isCantilever) {
      axNeg = 0.50; // w L^2 / 2 cantilever hogging
      axPos = 0.0;
      ayPos = 0.0;
      ayNeg = 0.0;
    } else if (panelRole === 'ONE_WAY') {
      axPos = table26.discontinuousEdges >= 3 ? 0.125 : 0.10;
      axNeg = table26.discontinuousEdges >= 4 ? 0.0 : 0.10;
      ayPos = 0.025;
      ayNeg = 0.025;
    }

    const astMin = 0.0012 * 1000 * t;
    const astXPos = Math.max(astMin, calcAstStrip(axPos * wu * input.lxM * input.lxM, dx));
    const astXNeg = axNeg > 0 ? Math.max(astMin, calcAstStrip(axNeg * wu * input.lxM * input.lxM, dx)) : astMin;
    const astYPos = Math.max(astMin, calcAstStrip(ayPos * wu * input.lxM * input.lxM, dy));
    const astYNeg = ayNeg > 0 ? Math.max(astMin, calcAstStrip(ayNeg * wu * input.lxM * input.lxM, dy)) : astMin;

    const pt = (Math.max(astXPos, astXNeg) / (1000 * dx)) * 100;
    const fs = r1(0.58 * input.fyMpa * 0.90);
    const kt = calcKt(pt, fs);
    const basicLd = isCantilever ? 7 : input.framingSystem === 'pt_long_span' ? 40 : panelRole === 'TWO_WAY' ? (table26.caseId === 9 ? 28 : 35) : 26;
    const allowLd = r1(basicLd * kt);
    const actLd = r1((input.lxM * 1000) / Math.max(60, dx));

    chosenT = t;
    finalDx = dx;
    finalDy = dy;
    finalAst = { xPos: Math.round(astXPos), xNeg: Math.round(astXNeg), yPos: Math.round(astYPos), yNeg: Math.round(astYNeg) };
    finalKt = kt;
    finalFs = fs;
    finalAllowLd = allowLd;
    finalActualLd = actLd;
    if (actLd <= allowLd * 0.95) break;
  }

  const lxMm = Math.round(input.lxM * 1000);
  const torsionZoneMm = Math.round(lxMm / 5);
  const cornerDiscontCount = Math.min(2, table26.discontinuousEdges);
  const torsionMultiplier = panelRole === 'TWO_WAY' ? (cornerDiscontCount >= 2 ? 0.75 : cornerDiscontCount === 1 ? 0.375 : 0) : 0;
  const torsionAstCornerMm2 = Math.round(torsionMultiplier * finalAst.xPos);
  const crankDropMm = Math.max(55, chosenT - 2 * coverMm - 10);
  const chairDiaMm: 10 | 12 = chosenT >= 175 ? 12 : 10;
  const chairHeightMm = Math.max(40, chosenT - 2 * coverMm - 20);

  return {
    panelRole,
    table26,
    optimalThicknessMm: chosenT,
    coverMm,
    dxMm: finalDx,
    dyMm: finalDy,
    astReqXPosMm2: finalAst.xPos,
    astReqXNegMm2: finalAst.xNeg,
    astReqYPosMm2: finalAst.yPos,
    astReqYNegMm2: finalAst.yNeg,
    crankDiscontRatio: 0.15,
    crankContStartRatio: 0.25,
    crankContExtendRatio: 0.30,
    crankAngleDeg: 45,
    crankDropMm,
    edgeHookMm: 150,
    torsionZoneMm,
    torsionAstCornerMm2,
    chairDiaMm,
    chairHeightMm,
    chairSpacingMm: 1000,
    serviceStressFsMpa: finalFs,
    modificationFactorKt: finalKt,
    allowableLdRatio: finalAllowLd,
    actualLdRatio: finalActualLd,
  };
}

// ─── Flat-Slab Punching Shear (IS 456:2000 Cl. 31.6) ─────────────────────────

export type FlatSlabColumnPosition = 'INTERIOR' | 'EDGE' | 'CORNER';

export interface FlatSlabPunchingInput {
  readonly vuKn: number;
  readonly unbalancedMomentKnM?: number;
  readonly colWidthMm: number;
  readonly colDepthMm: number;
  readonly slabDepthMm: number;
  readonly dropPanelDepthMm?: number;
  readonly coverMm?: number;
  readonly fckMpa: number;
  readonly columnPosition?: FlatSlabColumnPosition;
  /** Nearby opening dimensions within 4*d from column face (reduces effective b0 radially). */
  readonly nearbyOpening?: {
    readonly widthMm: number;
    readonly distFromColFaceMm: number;
  };
}

export interface FlatSlabPunchingResult {
  readonly columnPosition: FlatSlabColumnPosition;
  readonly effectiveDepthMm: number;
  readonly grossPerimeterMm: number;
  readonly openingDeductionMm: number;
  readonly effectivePerimeterMm: number;
  readonly directShearMpa: number;
  readonly gammaV: number;
  readonly unbalancedMomentStressMpa: number;
  readonly totalShearStressMpa: number;
  readonly allowableUnreinforcedMpa: number;
  readonly shearReinforcedCapMpa: number;
  readonly unreinforcedDcRatio: number;
  readonly reinforcedDcRatio: number;
  readonly needsShearReinforcement: boolean;
  readonly status: 'PASS' | 'REQUIRES_SHEAR_STUDS_OR_DROP' | 'FAIL_VETO';
  readonly recommendation: string;
}

/**
 * IS 456:2000 Cl. 31.6 two-way punching shear check at d/2 critical perimeter
 * supporting Interior (4-sided), Edge (3-sided), and Corner (2-sided) columns,
 * nearby shaft/duct opening deduction, and unbalanced moment transfer (gamma_v).
 */
export function checkFlatSlabPunchingShear(input: FlatSlabPunchingInput): FlatSlabPunchingResult {
  const pos: FlatSlabColumnPosition = input.columnPosition ?? 'INTERIOR';
  const cover = input.coverMm ?? 25;
  const totalThickness = input.slabDepthMm + (input.dropPanelDepthMm ?? 0);
  const d = Math.max(120, totalThickness - cover - 12);
  const b1 = input.colWidthMm + d;
  const b2 = input.colDepthMm + d;

  const grossPerimeterMm =
    pos === 'INTERIOR'
      ? 2 * (b1 + b2)
      : pos === 'EDGE'
        ? b1 + 2 * b2
        : b1 + b2;

  let openingDeductionMm = 0;
  if (input.nearbyOpening && input.nearbyOpening.distFromColFaceMm <= 4 * d && input.nearbyOpening.widthMm > 0) {
    // Radial shadow on critical perimeter at d/2
    const scale = (0.5 * Math.min(input.colWidthMm, input.colDepthMm) + 0.5 * d) /
      Math.max(1, 0.5 * Math.min(input.colWidthMm, input.colDepthMm) + input.nearbyOpening.distFromColFaceMm);
    openingDeductionMm = Math.min(grossPerimeterMm * 0.35, input.nearbyOpening.widthMm * Math.min(1, scale));
  }
  const effectivePerimeterMm = Math.max(200, grossPerimeterMm - openingDeductionMm);

  const vuN = Math.max(0, input.vuKn) * 1000;
  const directShearMpa = r3(vuN / (effectivePerimeterMm * d));

  // Unbalanced moment fraction transferred by eccentricity of shear
  const gammaV = r3(1 - 1 / (1 + (2 / 3) * Math.sqrt(b1 / Math.max(1, b2))));
  const munbNmm = Math.abs(input.unbalancedMomentKnM ?? 0) * 1_000_000;
  const jc =
    pos === 'INTERIOR'
      ? (d * Math.pow(b1, 3)) / 6 + (b1 * Math.pow(d, 3)) / 6 + (d * b2 * b1 * b1) / 2
      : (d * Math.pow(b1, 3)) / 12 + (b1 * Math.pow(d, 3)) / 12 + (d * b2 * b1 * b1) / 3;
  const cAB = pos === 'INTERIOR' ? b1 / 2 : b1 * 0.65;
  const unbalancedMomentStressMpa = munbNmm > 0 ? r3((gammaV * munbNmm * cAB) / Math.max(1, jc)) : 0;
  const totalShearStressMpa = r3(directShearMpa + unbalancedMomentStressMpa);

  const betaC = Math.min(input.colWidthMm, input.colDepthMm) / Math.max(input.colWidthMm, input.colDepthMm);
  const ks = Math.min(1.0, 0.5 + betaC);
  const allowableUnreinforcedMpa = r3(ks * 0.25 * Math.sqrt(Math.min(40, input.fckMpa)));
  const shearReinforcedCapMpa = r3(1.5 * allowableUnreinforcedMpa);
  const unreinforcedDcRatio = r3(totalShearStressMpa / Math.max(0.05, allowableUnreinforcedMpa));
  const reinforcedDcRatio = r3(totalShearStressMpa / Math.max(0.05, shearReinforcedCapMpa));

  const needsShearReinforcement = unreinforcedDcRatio > 1.0 && reinforcedDcRatio <= 1.0;
  const status: FlatSlabPunchingResult['status'] =
    reinforcedDcRatio > 1.0
      ? 'FAIL_VETO'
      : needsShearReinforcement
        ? 'REQUIRES_SHEAR_STUDS_OR_DROP'
        : 'PASS';

  const recommendation =
    status === 'PASS'
      ? `Concrete punching capacity sufficient (tau_v=${totalShearStressMpa} <= ${allowableUnreinforcedMpa} MPa at d/2).`
      : status === 'REQUIRES_SHEAR_STUDS_OR_DROP'
        ? `Exceeds plain concrete tau_c (${unreinforcedDcRatio.toFixed(2)}x); provide drop panel +250mm or double-headed shear studs (IS 456 Cl. 31.6.3, within 1.5x cap).`
        : `Hard Veto: tau_v=${totalShearStressMpa} > 1.5*ks*0.25*sqrt(fck)=${shearReinforcedCapMpa} MPa — increase column section, drop thickness, or add edge beam.`;

  return {
    columnPosition: pos,
    effectiveDepthMm: d,
    grossPerimeterMm: Math.round(grossPerimeterMm),
    openingDeductionMm: Math.round(openingDeductionMm),
    effectivePerimeterMm: Math.round(effectivePerimeterMm),
    directShearMpa,
    gammaV,
    unbalancedMomentStressMpa,
    totalShearStressMpa,
    allowableUnreinforcedMpa,
    shearReinforcedCapMpa,
    unreinforcedDcRatio,
    reinforcedDcRatio,
    needsShearReinforcement,
    status,
    recommendation,
  };
}
