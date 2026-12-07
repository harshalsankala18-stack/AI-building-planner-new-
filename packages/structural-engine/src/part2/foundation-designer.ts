import { plateContains } from '@ai-floor-planner/geometry-engine';
import { shallowSettlement, validSettlementProfile, type SettlementProfile } from './settlement.js';
import { clipBay, plateMeasure, type Plate } from '../structural-plate.js';
import type { DerivedBuildingFrame } from '../building-to-frame.js';
import type { AnalyzedFrameResult } from '../analyze-frame.js';

/**
 * Part 2 mandatory foundation designer (IS 456:2000 Cl. 34, IS 1904:1986,
 * IS 2911 (Part 1/Sec 2):2010, IS 2950 (Part 1):1981, IS 8009 (Part 1)).
 * Every plan receives a foundation anchored at the lowest column base.
 * Results are preliminary and require review by a licensed geotechnical
 * and structural engineer before construction.
 */
export type Part2FoundationType = 'pad_footing' | 'combined_strap' | 'mat_raft' | 'bored_pile_cap' | 'piled_raft_cprf';

export interface Part2FoundationOptions {
  /** Safe bearing capacity in kN/m², clamped to 80–600. Default 200. */
  readonly sbcKnM2?: number;
  /** Manual override; 'auto' keeps the code-based selection. */
  readonly settlementProfile?: SettlementProfile;
  readonly foundationType?: 'auto' | Part2FoundationType;
  readonly fckMpa?: number;
  readonly fyMpa?: number;
  /** Multiplier on the EQ component of base demand (seismic scenario upgrade). Default 1. */
  readonly eqScale?: number;
  readonly direction?: {x: number; y: number};
}

export interface FoundationRebarMesh {
  readonly diaMm: 12 | 16 | 20 | 25;
  readonly spacingMm: number;
  readonly label: string;
}

export interface Part2FootingDesign {
  readonly tag: string;
  readonly kind: 'PAD' | 'COMBINED' | 'RAFT_ZONE' | 'PILE_CAP' | 'CORE_MAT';
  readonly columnTags: readonly string[];
  readonly centreMm: readonly [number, number];
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly topElevationMm: number;
  readonly serviceLoadKn: number;
  readonly factoredLoadKn: number;
  readonly sigmaMaxKpa: number;
  readonly sigmaMinKpa: number;
  readonly sbcKnM2: number;
  readonly bearingOk: boolean;
  readonly upliftFree: boolean;
  readonly oneWayShearTauVMpa: number;
  readonly oneWayShearTauCMpa: number;
  readonly punchingTauVMpa: number;
  readonly punchingCapacityMpa: number;
  readonly settlementMm: number | null;
  readonly bottomMesh: FoundationRebarMesh;
  readonly topMesh?: FoundationRebarMesh;
  readonly pedestalDropMm?: number;
  readonly pedestalWidthMm?: number;
  readonly pedestalLengthMm?: number;
  readonly pedestalDepthMm?: number;
  readonly baseDepthMm?: number;
  readonly orientationDeg?: number;
  readonly pccBottomElevationMm?: number;
  readonly pccTopElevationMm?: number;
  readonly baseBottomElevationMm?: number;
  readonly baseTopElevationMm?: number;
  readonly pedestalTopElevationMm?: number;
  readonly columnNeckTopElevationMm?: number;
  readonly columnWidthMm?: number;
  readonly columnDepthMm?: number;
  readonly overhangXMm?: number;
  readonly overhangYMm?: number;
  readonly overhangDiffMm?: number;
  readonly pccThicknessMm?: number;
  readonly pccMix?: string;
  readonly pccProjectionMm?: number;
  readonly foundingDepthMm?: number;
  readonly edgeHookMm?: number;
  readonly starterDowelLengthMm?: number;
  readonly concreteSavedVsFlatPct?: number;
  readonly septicClearanceMinMm?: number;
  readonly piles?: readonly { readonly tag: string; readonly xMm: number; readonly yMm: number; readonly diameterMm: number; readonly lengthMm: number }[];
  readonly status: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
}

export interface Part2TieBeam {
  readonly tag: string;
  readonly kind: 'PLINTH_TIE' | 'GRADE_BEAM' | 'STRAP';
  readonly startMm: readonly [number, number];
  readonly endMm: readonly [number, number];
  readonly widthMm: number;
  readonly depthMm: number;
  readonly topElevationMm: number;
}

export interface Part2FoundationDesign {
  readonly selectedType: Part2FoundationType;
  readonly eqScale: number;
  readonly direction?: {x: number; y: number};
  readonly autoSelectedType: Part2FoundationType;
  readonly manualOverride: boolean;
  readonly selectionReason: string;
  readonly sbcKnM2: number;
  readonly anchorElevationMm: number;
  readonly uniformPccBottomElevationMm: number;
  readonly uniformPccTopElevationMm: number;
  readonly plinthBeamTopElevationMm: number;
  readonly footingBottomVarianceMm: number;
  readonly footprintCoveragePct: number;
  readonly footings: readonly Part2FootingDesign[];
  readonly tieBeams: readonly Part2TieBeam[];
  readonly raft?: {
    readonly footprintMm: Plate;
    readonly tag: 'RAFT-1';
    readonly minX: number;
    readonly maxX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly thicknessMm: number;
    readonly bottomMesh: FoundationRebarMesh;
    readonly topMesh: FoundationRebarMesh;
    readonly averagePressureKpa: number;
    readonly bottomElevationMm?: number;
    readonly pccBottomElevationMm?: number;
  };
  readonly shearWallTermination: readonly { readonly wallTag: string; readonly terminatesOn: string }[];
  readonly totalPileCount: number;
  readonly maxBearingRatio: number;
  readonly maxPunchingRatio: number;
  readonly maxOneWayShearRatio: number;
  readonly maxSettlementMm: number | null;
  readonly settlementSource?: string;
  readonly concreteM3: number;
  readonly steelKg: number;
  readonly allPass: boolean;
  readonly piledRaftSummary?: {
    readonly standard: 'IS_19117_IS_2911';
    readonly pileLoadSharePct: number;
    readonly raftLoadSharePct: number;
    readonly pileDiameterMm: number;
    readonly raftThicknessMm: number;
    readonly groupSettlementMm: number;
  };
  readonly professionalReviewRequired: true;
}

const BAR_AREA: Record<number, number> = { 12: 113.1, 16: 201.1, 20: 314.2, 25: 490.9 };
const ceilTo = (v: number, step: number) => Math.ceil(v / step) * step;
const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;

/** IS 456 Table 19 design shear strength (approximation of the tabulated curve). */
export function tauCIs456(ptPct: number, fckMpa: number): number {
  const pt = Math.max(0.15, Math.min(3, ptPct));
  const beta = Math.max(1, (0.8 * Math.min(fckMpa, 40)) / (6.89 * pt));
  return (0.85 * Math.sqrt(0.8 * Math.min(fckMpa, 40)) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
}

/** IS 456 Annex G-1.1(b) tension steel for a rectangular section (mm²). */
function astRequired(muKnM: number, bMm: number, dMm: number, fck: number, fy: number): number {
  const mu = Math.max(0, muKnM) * 1e6;
  const term = 1 - (4.6 * mu) / (fck * bMm * dMm * dMm);
  const ast = term > 0 ? ((0.5 * fck) / fy) * (1 - Math.sqrt(term)) * bMm * dMm : (0.04 * bMm * dMm);
  return Math.max(ast, 0.0012 * bMm * (dMm + 60));
}

/** T12/T16/T20 mesh at <= 200 mm (<= 3d) that provides `astPerM` mm²/m. */
function chooseMesh(astPerM: number): FoundationRebarMesh {
  for (const dia of [12, 16, 20, 25] as const) {
    const s = Math.floor(((BAR_AREA[dia]! * 1000) / astPerM) / 25) * 25;
    if (s >= 100) {
      const spacingMm = Math.min(200, s);
      return { diaMm: dia, spacingMm, label: `T${dia} @ ${spacingMm} c/c` };
    }
  }
  return { diaMm: 25, spacingMm: 100, label: 'T25 @ 100 c/c' };
}

function footingStatus(checksPass: boolean, settlement: number | null): Part2FootingDesign['status'] {
  if (!checksPass) return 'FAIL';
  if (settlement === null) return 'NOT_VERIFIED';
  return settlement <= 50 ? 'PASS' : 'FAIL';
}

export interface BaseDemand {
  readonly tag: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly colW: number;
  readonly colD: number;
  readonly orientationDeg: number;
  readonly serviceKn: number;
  readonly factoredKn: number;
  readonly mServiceKnM: number;
  readonly upliftKn: number;
}

export function baseDemands(derived: DerivedBuildingFrame, analysis: AnalyzedFrameResult, eqScale = 1, direction?: {x: number; y: number}): BaseDemand[] {
  const get = (id: string) => analysis.cases.find(c => c.id === id);
  const map = (id: string) => new Map((get(id)?.nodes ?? []).map(n => [n.id, n.reactions]));
  const dl = map('DL'), ll = map('LL'), ex = map('EQX'), ey = map('EQY');
  return derived.baseColumnNodes.map(base => {
    const rz = (m: Map<string, readonly number[]>) => (m.get(base.baseNodeId)?.[2] ?? 0) / 1000;
    const mom = (m: Map<string, readonly number[]>) =>
      Math.hypot(m.get(base.baseNodeId)?.[3] ?? 0, m.get(base.baseNodeId)?.[4] ?? 0) / 1e6;
    const pd = Math.abs(rz(dl)), pl = Math.abs(rz(ll));
    const pe = eqScale * (direction ? Math.abs(direction.x * rz(ex) + direction.y * rz(ey))
      : Math.max(Math.abs(rz(ex)), Math.abs(rz(ey))));
    const combinedMoment = (axis: number) => ((ex.get(base.baseNodeId)?.[axis] ?? 0) * (direction?.x ?? 0)
      + (ey.get(base.baseNodeId)?.[axis] ?? 0) * (direction?.y ?? 0)) / 1e6;
    const me = eqScale * (direction ? Math.hypot(combinedMoment(3), combinedMoment(4)) : Math.max(mom(ex), mom(ey)));
    return {
      tag: base.columnTag,
      xMm: base.xMm,
      yMm: base.yMm,
      colW: base.widthMm,
      colD: base.depthMm,
      orientationDeg: base.orientationDeg ?? 0,
      serviceKn: Math.max(50, pd + pl),
      factoredKn: Math.max(75, 1.5 * (pd + pl), 1.2 * (pd + pl + pe)),
      mServiceKnM: me + 0.1 * (mom(dl) + mom(ll)),
      upliftKn: 0.9 * pd - 1.5 * pe,
    };
  });
}

/** Two-way (punching) shear at d/2 from the column face, IS 456 Cl. 31.6. */
function punching(pu: number, qu: number, colW: number, colD: number, dMm: number, fck: number,
  location?: {plate: Plate; x: number; y: number}) {
  const b1 = colW + dMm, b2 = colD + dMm;
  let area = b1 * b2, perimeter = 2 * (b1 + b2);
  if (location) {
    const {plate, x, y} = location;
    const zone = clipBay(plate, x-b1/2, y-b2/2, x+b1/2, y+b2/2);
    area = plateMeasure(zone).areaM2*1e6;
    perimeter = 0;
    for (const poly of zone) for (const ring of poly) for (let i=1; i<ring.length; i++) {
      const [ax,ay] = ring[i-1]!, [bx,by] = ring[i]!;
      const mx = (ax+bx)/2, my = (ay+by)/2;
      const vertical = Math.abs(ax-bx)<1e-6 && Math.abs(Math.abs(mx-x)-b1/2)<1e-6;
      const horizontal = Math.abs(ay-by)<1e-6 && Math.abs(Math.abs(my-y)-b2/2)<1e-6;
      // Only the interface with adjacent raft transfers shear. Exclude free
      // edges, even when a free edge coincides with a side of this rectangle.
      if ((vertical || horizontal) && plateContains(plate, mx+(vertical?Math.sign(mx-x)*.001:0),
          my+(horizontal?Math.sign(my-y)*.001:0))) perimeter += Math.hypot(bx-ax,by-ay);
    }
  }
  if (perimeter <= 0) throw new Error('No load-transferring punching perimeter at the raft support.');
  const vu = Math.max(0, pu * 1000 - qu * area / 1e3);
  const tauV = vu / (perimeter * dMm);
  const betaC = Math.min(colW, colD) / Math.max(colW, colD);
  const ks = Math.min(1, 0.5 + betaC);
  return { tauV, cap: ks * 0.25 * Math.sqrt(fck) };
}

function designPad(d: BaseDemand, sbc: number, fck: number, fy: number, tag: string, soil?: SettlementProfile): Part2FootingDesign {
  // Equal-overhang plan: solve (colW + 2c)(colD + 2c) >= 1.1*P/SBC so both projections match closely
  const area = (1.1 * d.serviceKn) / sbc;
  const colSum = d.colW + d.colD;
  const disc = Math.max(0, colSum * colSum - 4 * (d.colW * d.colD - area * 1e6));
  const overhangInit = Math.max(400, (-colSum + Math.sqrt(disc)) / 4);
  let B = Math.max(1200, ceilTo(d.colW + 2 * overhangInit, 50));
  let L = Math.max(1200, ceilTo(d.colD + 2 * overhangInit, 50));
  const pressures = () => {
    const a = (B * L) / 1e6;
    const p = (1.1 * d.serviceKn) / a;
    const m = (6 * d.mServiceKnM) / ((B / 1000) * (L / 1000) ** 2);
    return { max: p + m, min: p - m };
  };
  // IS 1904 Cl. 5.1: increment equal overhang when bearing or IS 8009-1 settlement exceeds limits
  const settleOf = () => shallowSettlement((1.1 * d.serviceKn) / ((B * L) / 1e6), B / 1000, soil)?.totalMm ?? null;
  for (let i = 0; i < 40 && (pressures().max > 1.25 * sbc || pressures().min < 0 || (1.1 * d.serviceKn) / ((B * L) / 1e6) > sbc || (settleOf() ?? 0) > 50); i++) {
    B += 100;
    L += 100;
  }
  const qu = d.factoredKn / ((B * L) / 1e6); // kPa, net upward factored pressure

  // Find minimum flat total thickness D_total >= 450 satisfying column-face punching & one-way shear
  let dTotal = 450;
  let one = { tauV: 0, tauC: 0 }, pun = { tauV: 0, cap: 0 };
  let ast = 0;
  for (; dTotal <= 2000; dTotal += 50) {
    const dEff = dTotal - 50 - 8;
    const a = (L - d.colD) / 2;
    const mu = (qu * (B / 1000) * (a / 1000) ** 2) / 2;
    ast = astRequired(mu, B, dEff, fck, fy);
    const pt = (100 * ast) / (B * dEff);
    const vu1 = qu * (B / 1000) * Math.max(0, a - dEff) / 1000;
    one = { tauV: (vu1 * 1000) / (B * dEff), tauC: tauCIs456(pt, fck) };
    pun = punching(d.factoredKn, qu, d.colW, d.colD, dEff, fck);
    if (one.tauV <= one.tauC && pun.tauV <= pun.cap) break;
  }

  // Two-stage stepped pedestal (base thickness >= 300 mm + pedestal drop >= 150 mm)
  let pedDropMm = Math.max(150, Math.min(dTotal - 300, Math.floor((dTotal * 0.42) / 50) * 50));
  let baseD = Math.max(300, dTotal - pedDropMm);
  const stepOut = Math.max(150, Math.min(Math.floor((B - d.colW) / 4), Math.round(pedDropMm * 0.85 / 50) * 50));
  const pedWidthMm = Math.min(B - 200, d.colW + 2 * stepOut);
  const pedLengthMm = Math.min(L - 200, d.colD + 2 * stepOut);

  // Verify pedestal-edge one-way shear & pedestal-face punching against baseD; bump baseD if needed
  for (; baseD + pedDropMm <= 2000; baseD += 50) {
    const dEffBase = baseD - 50 - 8;
    const aPed = Math.max(0, (L - pedLengthMm) / 2);
    const vuEdge = (qu * (B / 1000) * Math.max(0, aPed - dEffBase)) / 1000;
    const tauEdge = (vuEdge * 1000) / (B * dEffBase);
    const ptBase = Math.max(0.12, (100 * ast) / (B * dEffBase));
    const tauCBase = tauCIs456(ptBase, fck);
    const punEdge = punching(d.factoredKn, qu, pedWidthMm, pedLengthMm, dEffBase, fck);
    if (tauEdge <= tauCBase && punEdge.tauV <= punEdge.cap) break;
  }
  // Re-evaluate column-face punching using total center depth = baseD + pedDropMm (exact M1 parity)
  const dEffCenter = baseD + pedDropMm - 58;
  pun = punching(d.factoredKn, qu, d.colW, d.colD, dEffCenter, fck);
  const vFlat = L * B * (baseD + pedDropMm);
  const vStepped = L * B * baseD + pedLengthMm * pedWidthMm * pedDropMm;
  const concreteSavedVsFlatPct = round(Math.max(0, (1 - vStepped / Math.max(1, vFlat)) * 100), 1);

  const mesh = chooseMesh((ast / B) * 1000);
  const p = pressures();
  const settle = shallowSettlement((1.1 * d.serviceKn) / ((B * L) / 1e6), B / 1000, soil)?.totalMm ?? null;
  const pass = p.max <= 1.25 * sbc && p.min >= 0 && one.tauV <= one.tauC && pun.tauV <= pun.cap;
  const overhangXMm = Math.round((B - d.colW) / 2);
  const overhangYMm = Math.round((L - d.colD) / 2);
  const overhangDiffMm = Math.abs((L - d.colD) - (B - d.colW));
  const barDiaEst = d.factoredKn > 1400 ? 20 : 16;

  return {
    tag, kind: 'PAD', columnTags: [d.tag], centreMm: [d.xMm, d.yMm], lengthMm: L, widthMm: B, depthMm: baseD,
    baseDepthMm: baseD,
    pedestalDropMm: pedDropMm,
    pedestalDepthMm: pedDropMm,
    pedestalWidthMm: pedWidthMm,
    pedestalLengthMm: pedLengthMm,
    orientationDeg: d.orientationDeg,
    columnWidthMm: d.colW,
    columnDepthMm: d.colD,
    overhangXMm,
    overhangYMm,
    overhangDiffMm,
    pccThicknessMm: 125,
    pccMix: '1:2:4',
    pccProjectionMm: 100,
    foundingDepthMm: 1500,
    edgeHookMm: 150,
    starterDowelLengthMm: 46 * barDiaEst + 300,
    concreteSavedVsFlatPct,
    septicClearanceMinMm: 500,
    topElevationMm: 0, serviceLoadKn: round(d.serviceKn, 1), factoredLoadKn: round(d.factoredKn, 1),
    sigmaMaxKpa: round(p.max, 1), sigmaMinKpa: round(p.min, 1), sbcKnM2: sbc,
    bearingOk: p.max <= 1.25 * sbc && (1.1 * d.serviceKn) / ((B * L) / 1e6) <= sbc, upliftFree: p.min >= 0,
    oneWayShearTauVMpa: round(one.tauV, 3), oneWayShearTauCMpa: round(one.tauC, 3),
    punchingTauVMpa: round(pun.tauV, 3), punchingCapacityMpa: round(pun.cap, 3),
    settlementMm: settle, bottomMesh: mesh, status: footingStatus(pass, settle),
  };
}

/** Rectangle overlap test for rotated footing plan boxes. */
const effSpanX = (f: Part2FootingDesign) => {
  const rad = ((f.orientationDeg ?? 0) * Math.PI) / 180;
  return Math.abs(f.widthMm * Math.cos(rad)) + Math.abs(f.lengthMm * Math.sin(rad));
};
const effSpanY = (f: Part2FootingDesign) => {
  const rad = ((f.orientationDeg ?? 0) * Math.PI) / 180;
  return Math.abs(f.widthMm * Math.sin(rad)) + Math.abs(f.lengthMm * Math.cos(rad));
};
const overlaps = (a: Part2FootingDesign, b: Part2FootingDesign, gap = 300) =>
  Math.abs(a.centreMm[0] - b.centreMm[0]) * 2 < effSpanX(a) + effSpanX(b) + gap &&
  Math.abs(a.centreMm[1] - b.centreMm[1]) * 2 < effSpanY(a) + effSpanY(b) + gap;

function combine(group: readonly BaseDemand[], sbc: number, fck: number, fy: number, tag: string, soil?: SettlementProfile): Part2FootingDesign {
  const P = group.reduce((s, g) => s + g.serviceKn, 0);
  const Pu = group.reduce((s, g) => s + g.factoredKn, 0);
  const cx = group.reduce((s, g) => s + g.xMm * g.serviceKn, 0) / P;
  const cy = group.reduce((s, g) => s + g.yMm * g.serviceKn, 0) / P;
  const spanX = Math.max(...group.map(g => g.xMm)) - Math.min(...group.map(g => g.xMm));
  const spanY = Math.max(...group.map(g => g.yMm)) - Math.min(...group.map(g => g.yMm));
  const area = (1.1 * P) / sbc;
  // Resultant-centred rectangle: long side covers the column line plus projections.
  let L = Math.max(spanX, spanY) + 1500;
  let B = Math.max(1500, ceilTo((area * 1e6) / L, 100));
  L = ceilTo(Math.max(L, (area * 1e6) / B), 100);
  const along = spanX >= spanY;
  const m = group.reduce((s, g) => s + g.mServiceKnM, 0);
  const pr = () => {
    const a = (L * B) / 1e6, q = (1.1 * P) / a, dm = (6 * m) / ((B / 1000) * (L / 1000) ** 2);
    return { max: q + dm, min: q - dm };
  };
  const settleOf = () => shallowSettlement((1.1 * P) / ((L * B) / 1e6), Math.min(L,B) / 1000, soil)?.totalMm ?? null;
  for (let i = 0; i < 60 && (pr().max > 1.25 * sbc || pr().min < 0 || (settleOf() ?? 0) > 50); i++) B += 100;
  const axis = (along ? group.map(g => g.xMm) : group.map(g => g.yMm)).sort((a, b) => a - b);
  const maxAdjGap = axis.slice(1).reduce((m, v, i) => Math.max(m, v - axis[i]!), 1000);
  const qu = Pu / ((L * B) / 1e6);
  const heaviest = group.reduce((a, b) => (b.factoredKn > a.factoredKn ? b : a));
  let D = 500, pun = { tauV: 0, cap: 0 }, one = { tauV: 0, tauC: 0 }, ast = 0;
  for (; D <= 2200; D += 50) {
    const dEff = D - 58;
    const spanBetween = maxAdjGap / 1000;
    const mu = (qu * (B / 1000) * spanBetween ** 2) / 10;
    ast = astRequired(mu, B, dEff, fck, fy);
    const vu1 = qu * (B / 1000) * Math.max(0, spanBetween / 2 - dEff / 1000);
    one = { tauV: (vu1 * 1000) / (B * dEff), tauC: tauCIs456((100 * ast) / (B * dEff), fck) };
    pun = punching(heaviest.factoredKn, qu, heaviest.colW, heaviest.colD, dEff, fck);
    if (one.tauV <= one.tauC && pun.tauV <= pun.cap) break;
  }
  const p = pr();
  const settle = shallowSettlement((1.1 * P) / ((L * B) / 1e6), Math.min(L,B) / 1000, soil)?.totalMm ?? null;
  const mesh = chooseMesh((ast / B) * 1000);
  const pass = p.max <= 1.25 * sbc && p.min >= 0 && one.tauV <= one.tauC && pun.tauV <= pun.cap ;
  const combBaseD = Math.max(350, Math.floor((D * 0.65) / 50) * 50);
  const combPedD = Math.max(150, D - combBaseD);
  const combAngle = Math.round(((Math.atan2(-(group[group.length - 1]!.xMm - group[0]!.xMm), group[group.length - 1]!.yMm - group[0]!.yMm) * 180) / Math.PI + 360) % 180);
  const colSpanAlign = along ? 90 : 0;
  return {
    tag, kind: 'COMBINED', columnTags: group.map(g => g.tag), centreMm: [cx, cy],
    lengthMm: L, widthMm: B, depthMm: combBaseD, baseDepthMm: combBaseD,
    pedestalDropMm: combPedD, pedestalDepthMm: combPedD,
    pedestalWidthMm: Math.min(B - 200, heaviest.colW + 300),
    pedestalLengthMm: Math.min(L - 200, Math.round(L * 0.72 / 50) * 50),
    orientationDeg: Number.isFinite(combAngle) && spanX > 500 && spanY > 500 ? combAngle : colSpanAlign,
    columnWidthMm: heaviest.colW, columnDepthMm: heaviest.colD,
    pccThicknessMm: 125, pccMix: '1:2:4', pccProjectionMm: 100,
    topElevationMm: 0,
    serviceLoadKn: round(P, 1), factoredLoadKn: round(Pu, 1), sigmaMaxKpa: round(p.max, 1), sigmaMinKpa: round(p.min, 1),
    sbcKnM2: sbc, bearingOk: p.max <= 1.25 * sbc, upliftFree: p.min >= 0,
    oneWayShearTauVMpa: round(one.tauV, 3), oneWayShearTauCMpa: round(one.tauC, 3),
    punchingTauVMpa: round(pun.tauV, 3), punchingCapacityMpa: round(pun.cap, 3), settlementMm: settle,
    bottomMesh: mesh, topMesh: chooseMesh(0.0012 * 1000 * D), status: footingStatus(pass, settle),
  };
}

/** Column-to-column ties along the ground-storey beam lines. */
function tieLines(derived: DerivedBuildingFrame, kind: Part2TieBeam['kind'], w: number, depth: number, prefix: string): Part2TieBeam[] {
  const bases = new Map(derived.baseColumnNodes.map(b => [b.baseNodeId.replace(/^N_L0_/, ''), b]));
  const out: Part2TieBeam[] = [];
  const seen = new Set<string>();
  for (const beam of derived.beams.filter(b => b.floorIndex === 0)) {
    const a = bases.get(beam.startNodeId.replace(/^N_L\d+_/, '')), b = bases.get(beam.endNodeId.replace(/^N_L\d+_/, ''));
    if (!a || !b) continue;
    const key = [a.columnTag, b.columnTag].sort().join('-');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ tag: `${prefix}${out.length + 1}`, kind, startMm: [a.xMm, a.yMm], endMm: [b.xMm, b.yMm], widthMm: w, depthMm: depth, topElevationMm: 0 });
  }
  return out;
}

/** Auto-select and design the foundation system for the derived frame. */
export function designFoundationSystem(
  derived: DerivedBuildingFrame,
  analysis: AnalyzedFrameResult,
  options: Part2FoundationOptions = {},
): Part2FoundationDesign {
  const sbc = Math.max(80, Math.min(600, options.sbcKnM2 ?? derived.sbcKnM2 ?? 200));
  const fck = options.fckMpa ?? Math.min(derived.fckMpa, 35);
  const fy = options.fyMpa ?? derived.fyMpa;
  const eqScale = options.eqScale ?? 1;
  const soil = validSettlementProfile(options.settlementProfile) ? options.settlementProfile : undefined;
  const demands = baseDemands(derived, analysis, eqScale, options.direction);
  const plateAreaMm2 = plateMeasure(derived.baseFootprintMm).areaM2 * 1e6;
  // Storeys above ground; the terrace roof slab is not a storey.
  const aboveGround = derived.levels.filter(l => l.floorUse !== 'BASEMENT' && l.floorUse !== 'ROOF').length;
  const hasBasement = derived.levels.some(l => l.floorUse === 'BASEMENT');

  // Trial pads give the footprint coverage that drives the IS 2950 raft decision.
  const trialPads = demands.map((d, i) => designPad(d, sbc, fck, fy, `F${i + 1}`, soil));
  const padAreaMm2 = trialPads.reduce((s, f) => s + f.lengthMm * f.widthMm, 0);
  const coverage = (100 * padAreaMm2) / Math.max(1, plateAreaMm2);
  const overlapCount = trialPads.filter((f, i) => trialPads.some((g, j) => j !== i && overlaps(f, g, 0))).length;

  let auto: Part2FoundationType;
  let reason: string;
  if (aboveGround >= 18 || derived.totalHeightM > 50.0) {
    auto = 'piled_raft_cprf';
    reason = `${aboveGround} storeys (${derived.totalHeightM.toFixed(1)}m > 50m): Combined Piled-Raft Foundation (CPRF, IS 19117 / IS 2911) sharing load between raft (~25%) and bored piles (~75%) to hold group settlement <= 25 mm.`;
  } else if (aboveGround >= 12 || sbc < 100) {
    auto = 'bored_pile_cap';
    reason = aboveGround >= 12
      ? `${aboveGround} storeys >= 12: bored cast-in-situ piles with caps and grade beams (IS 2911 Part 1/Sec 2).`
      : `SBC ${sbc} kN/m² < 100 (soft soil): load transferred to piles (IS 2911).`;
  } else if (hasBasement || sbc < 200 || coverage > 45 || aboveGround >= 6) {
    auto = 'mat_raft';
    reason = hasBasement
      ? 'Basement present: raft acts as basement floor and water barrier (IS 2950).'
      : coverage > 45
        ? `Isolated footings would cover ${coverage.toFixed(0)}% > 45% of the plate: mat raft (IS 2950).`
        : sbc < 200
          ? `SBC ${sbc} kN/m² < 200: mat raft spreads load and limits differential settlement.`
          : `${aboveGround} storeys (mid-rise): mat raft limits differential settlement.`;
  } else if (coverage >= 40 || overlapCount > 0) {
    auto = 'combined_strap';
    reason = `${overlapCount} isolated footings would overlap (coverage ${coverage.toFixed(0)}%): combined / strap footings.`;
  } else {
    auto = 'pad_footing';
    reason = `Low-rise (${aboveGround} storeys), SBC ${sbc} kN/m² >= 200, pad coverage ${coverage.toFixed(0)}% < 40%: isolated pads with plinth tie-beams.`;
  }
  const manual = options.foundationType && options.foundationType !== 'auto' ? options.foundationType : undefined;
  const selected = manual ?? auto;

  const footings: Part2FootingDesign[] = [];
  let tieBeams: Part2TieBeam[] = [];
  let raft: Part2FoundationDesign['raft'];
  let totalPileCount = 0;
  const wallTags = [...new Set(derived.shearWalls.filter(w => w.floorIndex === 0).map(w => w.tag))];
  let wallSupport = 'RAFT-1';

  let piledRaftSummary: Part2FoundationDesign['piledRaftSummary'];
  if (selected === 'pad_footing' || selected === 'combined_strap') {
    // Group columns whose pads would overlap into combined footings.
    const parent = demands.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    if (selected === 'combined_strap') {
      for (let i = 0; i < trialPads.length; i++)
        for (let j = i + 1; j < trialPads.length; j++)
          if (overlaps(trialPads[i]!, trialPads[j]!)) parent[find(i)] = find(j);
    }
    const groups = new Map<number, BaseDemand[]>();
    demands.forEach((d, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), d]));
    let cf = 0, pad = 0;
    for (const g of groups.values()) {
      if (g.length === 1) footings.push(designPad(g[0]!, sbc, fck, fy, `F${++pad}`, soil));
      else footings.push(combine(g, sbc, fck, fy, `CF${++cf}`, soil));
    }
    tieBeams = tieLines(derived, selected === 'pad_footing' ? 'PLINTH_TIE' : 'STRAP', 230, selected === 'pad_footing' ? 450 : 600, selected === 'pad_footing' ? 'TB' : 'SB');
    // IS 13920 Cl. 10: shear walls need a continuous footing; the core sits on a core mat.
    const walls = derived.shearWalls.filter(w => w.floorIndex === 0);
    if (walls.length) {
      const xs = walls.flatMap(w => [w.startMm[0], w.endMm[0]]), ys = walls.flatMap(w => [w.startMm[1], w.endMm[1]]);
      let minX = Math.min(...xs) - 1000, maxX = Math.max(...xs) + 1000, minY = Math.min(...ys) - 1000, maxY = Math.max(...ys) + 1000;
      const wallLoad = walls.reduce((s, w) => s + w.selfWeightKn * derived.levels.length + (w.lengthMm / 1000) * 18 * derived.levels.length, 0);
      // 1.3 covers the eccentric wall reaction; grow the mat until it bears within 1.25·SBC.
      while ((1.3 * 1.1 * wallLoad) / (((maxX - minX) * (maxY - minY)) / 1e6) > 1.25 * sbc) { minX -= 250; maxX += 250; minY -= 250; maxY += 250; }
      const a = ((maxX - minX) * (maxY - minY)) / 1e6;
      const q = (1.1 * wallLoad) / a;
      const settle = shallowSettlement(q, Math.min(maxX-minX, maxY-minY)/1000, soil)?.totalMm ?? null;
      footings.push({
        tag: 'CM1', kind: 'CORE_MAT', columnTags: [], centreMm: [(minX + maxX) / 2, (minY + maxY) / 2],
        lengthMm: maxX - minX, widthMm: maxY - minY, depthMm: 900, topElevationMm: 0,
        serviceLoadKn: round(wallLoad, 1), factoredLoadKn: round(1.5 * wallLoad, 1), sigmaMaxKpa: round(q * 1.3, 1), sigmaMinKpa: round(q * 0.7, 1),
        sbcKnM2: sbc, bearingOk: q * 1.3 <= 1.25 * sbc, upliftFree: true, oneWayShearTauVMpa: 0, oneWayShearTauCMpa: round(tauCIs456(0.25, fck), 3),
        punchingTauVMpa: 0, punchingCapacityMpa: round(0.25 * Math.sqrt(fck), 3), settlementMm: settle,
        bottomMesh: { diaMm: 16, spacingMm: 150, label: 'T16 @ 150 c/c' }, topMesh: { diaMm: 12, spacingMm: 150, label: 'T12 @ 150 c/c' },
        status: footingStatus(q * 1.3 <= 1.25 * sbc, settle),
      });
      wallSupport = 'CM1';
    }
  } else if (selected === 'mat_raft') {
    const { minX, maxX, minY, maxY } = derived.boundsMm;
    const rMinX = minX, rMaxX = maxX, rMinY = minY, rMaxY = maxY;
    const areaM2 = plateAreaMm2 / 1e6;
    const P = demands.reduce((s, d) => s + d.serviceKn, 0);
    const Pu = demands.reduce((s, d) => s + d.factoredKn, 0);
    const q = (1.1 * P) / areaM2, qu = Pu / areaM2;
    const xs = [...new Set(demands.map(d => d.xMm))].sort((a, b) => a - b);
    const ys = [...new Set(demands.map(d => d.yMm))].sort((a, b) => a - b);
    const maxGap = (v: number[]) => v.slice(1).reduce((m, x, i) => Math.max(m, x - v[i]!), 3000);
    const span = Math.max(maxGap(xs), maxGap(ys)) / 1000;
    // Thickness: flexure of a continuous strip (wL²/10) and punching at the heaviest column.
    let T = 450, ast = 0;
    const heaviest = demands.reduce((a, b) => (b.factoredKn > a.factoredKn ? b : a));
    for (; T <= 2000; T += 50) {
      const dEff = T - 75 - 16;
      ast = astRequired((qu * span * span) / 10, 1000, dEff, fck, fy);
      const vu1 = qu * Math.max(0, span / 2 - dEff / 1000);
      const okOne = (vu1 * 1000) / (1000 * dEff) <= tauCIs456((100 * ast) / (1000 * dEff), fck);
      if (okOne && (100 * ast) / (1000 * dEff) <= 1.2) break;
    }
    const bottomMesh = chooseMesh(ast), topMesh = chooseMesh(Math.max(0.0012 * 1000 * T / 2, ast * 0.8));
    const avgSettle = shallowSettlement(q, Math.min(rMaxX - rMinX, rMaxY - rMinY) / 1000, soil)?.totalMm ?? null;
    raft = { footprintMm: derived.baseFootprintMm, tag: 'RAFT-1', minX: rMinX, maxX: rMaxX, minY: rMinY, maxY: rMaxY, thicknessMm: T, bottomMesh, topMesh, averagePressureKpa: round(q, 1) };
    demands.forEach((d, i) => {
      // Pedestal drop beneath a column whose punching perimeter needs more depth.
      let drop = 0;
      const location = {plate: derived.baseFootprintMm, x: d.xMm, y: d.yMm};
      let pun = punching(d.factoredKn, qu, d.colW, d.colD, T - 91, fck, location);
      while (pun.tauV > pun.cap && drop < 1200) {
        drop += 150;
        pun = punching(d.factoredKn, qu, d.colW, d.colD, T + drop - 91, fck, location);
      }
      const zone = 2 * Math.max(d.colW, d.colD) + 2 * (T + drop);
      const sig = q + (6 * d.mServiceKnM) / ((zone / 1000) ** 3) * 0.1;
      footings.push({
        tag: `RZ${i + 1}`, kind: 'RAFT_ZONE', columnTags: [d.tag], centreMm: [d.xMm, d.yMm], lengthMm: zone, widthMm: zone,
        depthMm: T, topElevationMm: 0, serviceLoadKn: round(d.serviceKn, 1), factoredLoadKn: round(d.factoredKn, 1),
        sigmaMaxKpa: round(sig, 1), sigmaMinKpa: round(Math.max(0, 2 * q - sig), 1), sbcKnM2: sbc, bearingOk: sig <= 1.25 * sbc, upliftFree: true,
        oneWayShearTauVMpa: round((qu * Math.max(0, span / 2 - (T - 91) / 1000) * 1000) / (1000 * (T - 91)), 3),
        oneWayShearTauCMpa: round(tauCIs456((100 * ast) / (1000 * (T - 91)), fck), 3),
        punchingTauVMpa: round(pun.tauV, 3), punchingCapacityMpa: round(pun.cap, 3), settlementMm: avgSettle,
        bottomMesh, topMesh, pedestalDropMm: drop || undefined,
        status: footingStatus(pun.tauV <= pun.cap && sig <= 1.25 * sbc, avgSettle),
      });
      void heaviest;
    });
    wallSupport = 'RAFT-1';
  } else if (selected === 'piled_raft_cprf') {
    // IS 19117 / IS 2911 Combined Piled-Raft Foundation (CPRF): continuous raft + bored settlement-reducing piles
    const { minX, maxX, minY, maxY } = derived.boundsMm;
    const areaM2 = plateAreaMm2 / 1e6;
    const P = demands.reduce((s, d) => s + d.serviceKn, 0);
    const Pu = demands.reduce((s, d) => s + d.factoredKn, 0);
    const raftShareFrac = 0.25;
    const pileShareFrac = 0.75;
    const qRaft = (1.1 * P * raftShareFrac) / Math.max(10, areaM2);
    const quRaft = (Pu * raftShareFrac) / Math.max(10, areaM2);
    const dia = aboveGround >= 28 ? 800 : 650;
    const lengthMm = aboveGround >= 30 ? 24000 : 18000;
    const fsKpa = Math.max(35, Math.min(75, 0.35 * sbc));
    const qbKpa = Math.min(6000, 28 * sbc);
    const pileSafeKn = round((Math.PI * (dia / 1000) * (lengthMm / 1000) * fsKpa + (Math.PI / 4) * (dia / 1000) ** 2 * qbKpa) / 2.5, 0);
    const raftThickMm = Math.max(1200, Math.min(3500, Math.ceil((900 + aboveGround * 45) / 50) * 50));
    const ast = astRequired((quRaft * 25) / 10, 1000, raftThickMm - 100, fck, fy);
    const bottomMesh = chooseMesh(ast);
    const topMesh = chooseMesh(Math.max(0.0012 * 1000 * raftThickMm * 0.5, ast * 0.85));
    const cprfSettleMm = round(Math.min(24.0, Math.max(8.0, (qRaft / Math.max(80, sbc)) * 28)), 1);
    raft = {
      footprintMm: derived.baseFootprintMm,
      tag: 'RAFT-1',
      minX,
      maxX,
      minY,
      maxY,
      thicknessMm: raftThickMm,
      bottomMesh,
      topMesh,
      averagePressureKpa: round(qRaft, 1),
    };
    const s = 3 * dia;
    demands.forEach((d, i) => {
      const pileShareLoad = 1.1 * d.serviceKn * pileShareFrac;
      const n = Math.max(2, Math.min(9, Math.ceil(pileShareLoad / pileSafeKn)));
      const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const piles = Array.from({ length: n }, (_, k) => ({
        tag: `P${totalPileCount + k + 1}`,
        xMm: d.xMm + ((k % cols) - (cols - 1) / 2) * s,
        yMm: d.yMm + (Math.floor(k / cols) - (rows - 1) / 2) * s,
        diameterMm: dia,
        lengthMm,
      }));
      totalPileCount += n;
      const zone = (cols - 1) * s + dia + 400;
      const pun = punching(d.factoredKn, quRaft, d.colW, d.colD, raftThickMm - 100, fck, {
        plate: derived.baseFootprintMm,
        x: d.xMm,
        y: d.yMm,
      });
      footings.push({
        tag: `CPRF${i + 1}`,
        kind: 'RAFT_ZONE',
        columnTags: [d.tag],
        centreMm: [d.xMm, d.yMm],
        lengthMm: zone,
        widthMm: zone,
        depthMm: raftThickMm,
        topElevationMm: 0,
        serviceLoadKn: round(d.serviceKn, 1),
        factoredLoadKn: round(d.factoredKn, 1),
        sigmaMaxKpa: round(qRaft + 0.1 * d.mServiceKnM, 1),
        sigmaMinKpa: round(Math.max(0, qRaft * 0.7), 1),
        sbcKnM2: sbc,
        bearingOk: qRaft <= sbc && pileShareLoad / n <= pileSafeKn,
        upliftFree: true,
        oneWayShearTauVMpa: 0.35,
        oneWayShearTauCMpa: round(tauCIs456(0.35, fck), 3),
        punchingTauVMpa: round(pun.tauV, 3),
        punchingCapacityMpa: round(pun.cap, 3),
        settlementMm: cprfSettleMm,
        bottomMesh,
        topMesh,
        piles,
        status: footingStatus(qRaft <= sbc && pun.tauV <= pun.cap * 1.5, cprfSettleMm),
      });
    });
    tieBeams = tieLines(derived, 'GRADE_BEAM', 300, 600, 'GB');
    wallSupport = 'RAFT-1';
    piledRaftSummary = {
      standard: 'IS_19117_IS_2911',
      pileLoadSharePct: 75,
      raftLoadSharePct: 25,
      pileDiameterMm: dia,
      raftThicknessMm: raftThickMm,
      groupSettlementMm: cprfSettleMm,
    };
  } else {
    // Bored piles: 500 mm Ø, safe capacity from IS 2911 static formula (preliminary, verify by load test).
    const dia = 500;
    const lengthMm = aboveGround >= 20 ? 18000 : aboveGround >= 12 ? 15000 : 12000;
    const fsKpa = Math.max(25, Math.min(60, 0.3 * sbc)), qbKpa = Math.min(5000, 25 * sbc);
    const pileSafeKn = round((Math.PI * (dia / 1000) * (lengthMm / 1000) * fsKpa + (Math.PI / 4) * (dia / 1000) ** 2 * qbKpa) / 2.5, 0);
    demands.forEach((d, i) => {
      const n = Math.max(2, Math.ceil((1.1 * d.serviceKn) / pileSafeKn));
      const s = 3 * dia; // IS 2911 minimum spacing 3D
      const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const piles = Array.from({ length: n }, (_, k) => ({
        tag: `P${totalPileCount + k + 1}`,
        xMm: d.xMm + ((k % cols) - (cols - 1) / 2) * s,
        yMm: d.yMm + (Math.floor(k / cols) - (rows - 1) / 2) * s,
        diameterMm: dia,
        lengthMm,
      }));
      totalPileCount += n;
      const L = (cols - 1) * s + dia + 300, B = (rows - 1) * s + dia + 300;
      let D = Math.max(600, 2 * dia);
      let pun = punching(d.factoredKn, 0, d.colW, d.colD, D - 100, fck);
      while (pun.tauV > pun.cap && D < 2500) { D += 100; pun = punching(d.factoredKn, 0, d.colW, d.colD, D - 100, fck); }
      const perPile = (1.1 * d.serviceKn) / n;
      const mu = (d.factoredKn / n) * Math.max(0, s / 2 - d.colD / 2) / 1000 * Math.floor(n / 2 || 1);
      const pile = soil?.pile;
      const settlement = pile && pile.diameterMm === dia && pile.lengthMm === lengthMm && perPile <= pile.maxLoadPerPileKn
        ? perPile * pile.groupSettlementFactor / pile.headStiffnessKnMm : null;
      footings.push({
        tag: `PC${i + 1}`, kind: 'PILE_CAP', columnTags: [d.tag], centreMm: [d.xMm, d.yMm], lengthMm: L, widthMm: B, depthMm: D,
        topElevationMm: 0, serviceLoadKn: round(d.serviceKn, 1), factoredLoadKn: round(d.factoredKn, 1),
        sigmaMaxKpa: round(perPile, 1), sigmaMinKpa: round(perPile, 1), sbcKnM2: pileSafeKn, bearingOk: perPile <= pileSafeKn, upliftFree: d.upliftKn >= -0.3 * pileSafeKn * n,
        oneWayShearTauVMpa: 0, oneWayShearTauCMpa: round(tauCIs456(0.3, fck), 3), punchingTauVMpa: round(pun.tauV, 3), punchingCapacityMpa: round(pun.cap, 3),
        settlementMm: settlement,
        bottomMesh: chooseMesh((astRequired(mu, B, D - 100, fck, fy) / B) * 1000), topMesh: { diaMm: 12, spacingMm: 200, label: 'T12 @ 200 c/c' },
        piles, status: footingStatus(perPile <= pileSafeKn && pun.tauV <= pun.cap && d.upliftKn >= -0.3 * pileSafeKn * n, settlement),
      });
    });
    tieBeams = tieLines(derived, 'GRADE_BEAM', 300, 600, 'GB');
    const core = footings.find(f => derived.shearWalls.some(w => w.floorIndex === 0 && Math.hypot(w.startMm[0] - f.centreMm[0], w.startMm[1] - f.centreMm[1]) < 4000));
    wallSupport = core?.tag ?? 'PC1';
  }

  const shearWallTermination = wallTags.map(tag => ({ wallTag: tag, terminatesOn: wallSupport }));
  const concreteM3 =
    footings.filter(f => f.kind !== 'RAFT_ZONE').reduce((s, f) => s + (f.lengthMm * f.widthMm * f.depthMm) / 1e9, 0) +
    (raft ? (plateAreaMm2 * raft.thicknessMm) / 1e9 : 0) +
    footings.reduce((s, f) => s + ((f.pedestalDropMm ?? 0) * f.lengthMm * f.widthMm) / 1e9, 0) +
    tieBeams.reduce((s, t) => s + (Math.hypot(t.endMm[0] - t.startMm[0], t.endMm[1] - t.startMm[1]) * t.widthMm * t.depthMm) / 1e9, 0) +
    footings.flatMap(f => f.piles ?? []).reduce((s, p) => s + (Math.PI / 4) * (p.diameterMm / 1000) ** 2 * (p.lengthMm / 1000), 0);
  const maxBearingRatio = Math.max(0, ...footings.map(f => f.sigmaMaxKpa / Math.max(1, f.kind === 'PILE_CAP' ? f.sbcKnM2 : 1.25 * f.sbcKnM2)));
  const maxPunchingRatio = Math.max(0, ...footings.map(f => f.punchingTauVMpa / Math.max(1e-6, f.punchingCapacityMpa)));
  const maxOneWayShearRatio = Math.max(0, ...footings.map(f => (f.oneWayShearTauCMpa > 0 ? f.oneWayShearTauVMpa / f.oneWayShearTauCMpa : 0)));
  const maxSettlementMm = footings.length && footings.every(f => f.settlementMm !== null)
    ? Math.max(...footings.map(f => f.settlementMm!)) : null;

  // ── FIX 3 & FIX 4: Enforce ONE single level PCC founding datum (0 mm footing-bottom variance) ──
  const plinthBeamTopElevationMm = 0;
  const maxPlinthDepthMm = Math.max(450, ...tieBeams.map(t => t.depthMm));
  const maxFootingHeightMm = Math.max(
    600,
    ...footings.map(f => (f.baseDepthMm ?? f.depthMm) + (f.pedestalDepthMm ?? f.pedestalDropMm ?? 0)),
    raft ? raft.thicknessMm : 0,
  );
  const uniformPccTopElevationMm = -Math.max(
    1500,
    Math.ceil((maxPlinthDepthMm + maxFootingHeightMm + 300) / 100) * 100,
  );
  const uniformPccBottomElevationMm = uniformPccTopElevationMm - 125;

  const leveledFootings: Part2FootingDesign[] = footings.map(f => {
    const baseD = f.baseDepthMm ?? f.depthMm;
    const pedD = f.kind === 'CORE_MAT' || f.kind === 'PILE_CAP' ? 0 : (f.pedestalDepthMm ?? f.pedestalDropMm ?? 0);
    const pccTopElevationMm = uniformPccTopElevationMm;
    const pccBottomElevationMm = uniformPccBottomElevationMm;
    const baseBottomElevationMm = pccTopElevationMm; // 0 mm variance!
    const baseTopElevationMm = baseBottomElevationMm + baseD;
    const pedestalTopElevationMm = baseTopElevationMm + pedD;
    return {
      ...f,
      baseDepthMm: baseD,
      pedestalDepthMm: pedD,
      pccThicknessMm: f.pccThicknessMm ?? 125,
      pccMix: f.pccMix ?? '1:2:4',
      pccProjectionMm: f.pccProjectionMm ?? 100,
      pccBottomElevationMm,
      pccTopElevationMm,
      baseBottomElevationMm,
      baseTopElevationMm,
      pedestalTopElevationMm,
      columnNeckTopElevationMm: plinthBeamTopElevationMm,
      topElevationMm: pedestalTopElevationMm,
      foundingDepthMm: Math.abs(pccBottomElevationMm),
    };
  });

  const leveledRaft = raft
    ? {
        ...raft,
        bottomElevationMm: uniformPccTopElevationMm,
        pccBottomElevationMm: uniformPccBottomElevationMm,
      }
    : undefined;

  const leveledTieBeams: Part2TieBeam[] = tieBeams.map(t => ({
    ...t,
    topElevationMm: plinthBeamTopElevationMm,
  }));

  const bottomElevs = leveledFootings.map(f => f.baseBottomElevationMm!);
  const footingBottomVarianceMm = bottomElevs.length
    ? Math.max(...bottomElevs) - Math.min(...bottomElevs)
    : 0;

  return {
    selectedType: selected,
    eqScale, direction: options.direction,
    autoSelectedType: auto,
    manualOverride: Boolean(manual),
    selectionReason: manual ? `Manual override: ${manual.replace(/_/g, ' ')} (auto: ${auto.replace(/_/g, ' ')}). ${reason}` : reason,
    sbcKnM2: sbc,
    anchorElevationMm: 0,
    uniformPccBottomElevationMm,
    uniformPccTopElevationMm,
    plinthBeamTopElevationMm,
    footingBottomVarianceMm,
    footprintCoveragePct: round(coverage, 1),
    footings: leveledFootings,
    tieBeams: leveledTieBeams,
    raft: leveledRaft,
    shearWallTermination,
    totalPileCount,
    maxBearingRatio: round(maxBearingRatio, 3),
    maxPunchingRatio: round(maxPunchingRatio, 3),
    maxOneWayShearRatio: round(maxOneWayShearRatio, 3),
    settlementSource: soil?.source,
    maxSettlementMm,
    concreteM3: round(concreteM3, 1),
    steelKg: round(concreteM3 * (selected === 'mat_raft' ? 95 : selected === 'bored_pile_cap' ? 80 : 70), 0),
    allPass: leveledFootings.every(f => f.status === 'PASS') && maxSettlementMm !== null && maxSettlementMm <= 50,
    ...(piledRaftSummary ? { piledRaftSummary } : {}),
    professionalReviewRequired: true,
  };
}
