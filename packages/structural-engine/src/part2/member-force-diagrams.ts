import type { DerivedBuildingFrame, FrameBeamMeta } from '../building-to-frame.js';
import type { AnalyzedFrameResult } from '../analyze-frame.js';
import type { BeamDesignResult, ColumnDesignResult, StructuralEvaluationResult } from '../code-checks.js';

/**
 * Part 2 SFD / BMD / AFD engine. The frame FEA carries gravity as nodal
 * loads, so each beam's span response is rebuilt by superposing the FEA end
 * actions (sway + frame action, linear) with the fixed-end UDL solution of
 * its factored line load (IS 456 Cl. 22 analysis of continuous members):
 *   M(x) = M_fea(x) − wL²/12 + w·x·(L − x)/2,  V(x) = V_fea + w(L/2 − x).
 * Combinations follow IS 456 Table 18 / IS 1893 Cl. 6.3.4.
 */
export const PART2_DESIGN_COMBOS = [
  { id: '1.5(DL+LL)', dl: 1.5, ll: 1.5 },
  { id: '1.2(DL+LL+EQX)', dl: 1.2, ll: 1.2 },
  { id: '1.2(DL+LL-EQX)', dl: 1.2, ll: 1.2 },
  { id: '1.2(DL+LL+EQY)', dl: 1.2, ll: 1.2 },
  { id: '1.2(DL+LL-EQY)', dl: 1.2, ll: 1.2 },
  { id: '0.9DL+1.5EQX', dl: 0.9, ll: 0 },
  { id: '0.9DL-1.5EQX', dl: 0.9, ll: 0 },
  { id: '0.9DL+1.5EQY', dl: 0.9, ll: 0 },
  { id: '0.9DL-1.5EQY', dl: 0.9, ll: 0 },
] as const;

export interface DiagramStation {
  readonly xM: number;
  readonly shearKn: number;
  readonly momentKnM: number;
  readonly deflectionMm: number;
}

export interface BeamForceDiagram {
  readonly memberId: string;
  readonly combo: string;
  readonly spanM: number;
  readonly wuKnPerM: number;
  readonly vuLeftKn: number;
  readonly vuRightKn: number;
  readonly zeroShearXM: number | null;
  readonly maxSaggingKnM: number;
  readonly maxSaggingXM: number;
  readonly maxHoggingLeftKnM: number;
  readonly maxHoggingRightKnM: number;
  /** |(VuL − VuR) − w·L| / w·L in % (vertical equilibrium of the span). */
  readonly equilibriumErrorPct: number;
  readonly maxDeflectionMm: number;
  readonly deflectionLimitMm: number;
  readonly crackWidthMm: number;
  readonly crackWidthLimitMm: 0.3;
  readonly stations: readonly DiagramStation[];
}

export interface CantileverForceDiagram {
  readonly memberId: string;
  readonly lengthM: number;
  readonly wuKnPerM: number;
  readonly tipLoadKn: number;
  readonly supportMomentKnM: number;
  readonly supportShearKn: number;
  readonly anchorageLengthMm: number;
  readonly stations: readonly DiagramStation[];
}

export interface ColumnAxialDiagram {
  readonly gridTag: string;
  readonly combo: string;
  readonly levels: readonly { readonly storyName: string; readonly elevationM: number; readonly puKn: number; readonly muxKnM: number; readonly muyKnM: number }[];
}

export interface BiaxialInteraction {
  readonly memberId: string;
  readonly puKn: number;
  readonly mux1KnM: number;
  readonly muy1KnM: number;
  readonly alphaN: number;
  readonly demand: { readonly muxKnM: number; readonly muyKnM: number };
  readonly breslerSum: number;
  readonly contour: readonly { readonly muxKnM: number; readonly muyKnM: number }[];
  readonly pmCurve: readonly { readonly pKn: number; readonly mKnM: number }[];
}

const r = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;

/** IS 456 Annex F crack width at the soffit for service moment Ms. */
export function crackWidthIs456(msKnM: number, bMm: number, hMm: number, astMm2: number, coverMm: number, barDiaMm: number, fck: number): number {
  const es = 200000, ec = 5000 * Math.sqrt(fck) / 2; // long-term Ec (creep)
  const m = es / ec;
  const d = hMm - coverMm - barDiaMm / 2;
  const rho = astMm2 / (bMm * d);
  const k = Math.sqrt(2 * m * rho + (m * rho) ** 2) - m * rho;
  const x = k * d;
  const z = d - x / 3;
  const fs = (Math.abs(msKnM) * 1e6) / Math.max(1, astMm2 * z);
  const eps1 = (fs / es) * ((hMm - x) / Math.max(1, d - x));
  const epsM = Math.max(0, eps1 - (bMm * (hMm - x) * (hMm - x)) / (3 * es * astMm2 * Math.max(1, d - x)));
  const spacing = bMm / 3;
  const acr = Math.hypot(spacing / 2, coverMm + barDiaMm / 2) - barDiaMm / 2;
  return (3 * acr * epsM) / (1 + (2 * (acr - coverMm)) / Math.max(1, hMm - x));
}

function beamCase(analysis: AnalyzedFrameResult, combo: string, id: string) {
  return analysis.cases.find(c => c.id === combo)?.members.find(m => m.id === id);
}

/** SFD / BMD / deflection of one beam under one combination. */
export function beamForceDiagram(
  derived: DerivedBuildingFrame,
  analysis: AnalyzedFrameResult,
  beam: FrameBeamMeta,
  combo: string,
  design?: BeamDesignResult,
): BeamForceDiagram | undefined {
  const spec = PART2_DESIGN_COMBOS.find(c => c.id === combo) ?? PART2_DESIGN_COMBOS[0];
  const res = beamCase(analysis, spec.id, beam.id);
  if (!res) return undefined;
  const L = beam.lengthMm / 1000;
  const w = spec.dl * beam.serviceDlKnPerM + spec.ll * beam.serviceLlKnPerM;
  // FEA end moments in the vertical plane (local My, kN·m) and sway shear (kN).
  const mA = -res.startForces[4]! / 1e6;
  const mB = res.endForces[4]! / 1e6;
  const vSway = L > 0 ? -(mA + mB) / L : 0; // shear from end-moment gradient
  const E = 5000 * Math.sqrt(derived.fckMpa);
  const b = beam.widthMm, h = beam.depthMm;
  const ieff = 0.5 * (b * h ** 3) / 12; // IS 456 Annex C: cracked section ~0.5 Ig
  const n = 40;
  const stations: DiagramStation[] = [];
  for (let i = 0; i <= n; i++) {
    const x = (L * i) / n;
    const t = x / Math.max(1e-9, L);
    const mFea = (1 - t) * mA - t * mB;
    const mGrav = -(w * L * L) / 12 + (w * x * (L - x)) / 2;
    const v = vSway + w * (L / 2 - x);
    // Fixed-end UDL deflection w x²(L−x)²/(24 E I) (kN/m, m → mm).
    const defl = ((w * x * x * (L - x) ** 2) / (24 * E * 1e3 * ieff * 1e-12)) * 1000;
    stations.push({ xM: r(x, 3), shearKn: r(v), momentKnM: r(mFea + mGrav), deflectionMm: r(defl, 3) });
  }
  const vuL = stations[0]!.shearKn, vuR = stations[n]!.shearKn;
  let zero: number | null = null;
  for (let i = 1; i <= n; i++) {
    const a = stations[i - 1]!, c = stations[i]!;
    if (a.shearKn === 0) { zero = a.xM; break; }
    if (a.shearKn * c.shearKn < 0) { zero = r(a.xM + (c.xM - a.xM) * (a.shearKn / (a.shearKn - c.shearKn)), 3); break; }
  }
  const sag = stations.reduce((best, s) => (s.momentKnM > best.momentKnM ? s : best), stations[0]!);
  const wl = w * L;
  // Vertical equilibrium: VuL − VuR = w·L (equals |VuL| + |VuR| when the shear changes sign in the span).
  const eq = wl > 0 ? (Math.abs(vuL - vuR - wl) / wl) * 100 : 0;
  const maxDefl = Math.max(...stations.map(s => s.deflectionMm)) * 2.0; // + long-term creep & shrinkage (IS 456 Cl. 23.2)
  const astBottom = Math.max(design?.steelAreaMm2 ? design.steelAreaMm2 * 0.5 : 0, 0.0085 * b * (h - 50));
  const crack = crackWidthIs456(Math.max(0, sag.momentKnM) / 1.5, b, h, astBottom, 25, 16, derived.fckMpa);
  return {
    memberId: beam.id,
    combo: spec.id,
    spanM: r(L, 3),
    wuKnPerM: r(w, 3),
    vuLeftKn: vuL,
    vuRightKn: vuR,
    zeroShearXM: zero,
    maxSaggingKnM: r(Math.max(0, sag.momentKnM)),
    maxSaggingXM: sag.xM,
    maxHoggingLeftKnM: r(Math.min(0, stations[0]!.momentKnM)),
    maxHoggingRightKnM: r(Math.min(0, stations[n]!.momentKnM)),
    equilibriumErrorPct: r(eq, 3),
    maxDeflectionMm: r(maxDefl, 2),
    deflectionLimitMm: r((L * 1000) / 250, 1),
    crackWidthMm: r(crack, 3),
    crackWidthLimitMm: 0.3,
    stations,
  };
}

/** Parabolic cantilever BMD/SFD: M(x) = −w(L−x)²/2 − P(L−x). */
export function cantileverForceDiagram(memberId: string, lengthM: number, wuKnPerM: number, tipLoadKn = 0, ldMm = 0): CantileverForceDiagram {
  const n = 20;
  const stations = Array.from({ length: n + 1 }, (_, i) => {
    const x = (lengthM * i) / n;
    const a = lengthM - x;
    return { xM: r(x, 3), shearKn: r(wuKnPerM * a + tipLoadKn), momentKnM: r(-(wuKnPerM * a * a) / 2 - tipLoadKn * a), deflectionMm: 0 };
  });
  return {
    memberId,
    lengthM: r(lengthM, 3),
    wuKnPerM: r(wuKnPerM, 3),
    tipLoadKn,
    supportMomentKnM: stations[0]!.momentKnM,
    supportShearKn: stations[0]!.shearKn,
    // Top bars run back into the back-span >= 1.5 x cantilever length and >= Ld.
    anchorageLengthMm: Math.ceil(Math.max(1.5 * lengthM * 1000, ldMm) / 50) * 50,
    stations,
  };
}

/** Axial force diagram of one column stack under a combination (top → bottom accumulation from FEA). */
export function columnAxialDiagram(derived: DerivedBuildingFrame, analysis: AnalyzedFrameResult, gridIndex: number, combo = '1.5(DL+LL)'): ColumnAxialDiagram {
  const cs = analysis.cases.find(c => c.id === combo);
  const members = new Map((cs?.members ?? []).map(m => [m.id, m]));
  const stack = derived.columns.filter(c => c.columnGridIndex === gridIndex).sort((a, b) => a.floorIndex - b.floorIndex);
  return {
    gridTag: stack[0]?.tag ?? `C${gridIndex + 1}`,
    combo,
    levels: stack.map(c => {
      const m = members.get(c.id);
      return {
        storyName: c.floorName,
        elevationM: r(c.levelElevationMm / 1000, 2),
        puKn: r(Math.abs(m?.startForces[0] ?? 0) / 1000, 1),
        muxKnM: r(Math.max(Math.abs(m?.startForces[4] ?? 0), Math.abs(m?.endForces[4] ?? 0)) / 1e6, 1),
        muyKnM: r(Math.max(Math.abs(m?.startForces[5] ?? 0), Math.abs(m?.endForces[5] ?? 0)) / 1e6, 1),
      };
    }),
  };
}

/** Bresler load contour (Mux/Mux1)^αn + (Muy/Muy1)^αn = 1 at the design axial load (IS 456 Cl. 39.6). */
export function biaxialInteraction(col: ColumnDesignResult): BiaxialInteraction {
  const mx1 = Math.max(1, col.mux1KnM ?? col.muxKnM / Math.max(0.1, col.dcRatio));
  const my1 = Math.max(1, col.muy1KnM ?? col.muyKnM / Math.max(0.1, col.dcRatio));
  const a = col.breslerAlphaN;
  const contour = Array.from({ length: 25 }, (_, i) => {
    const th = (Math.PI / 2) * (i / 24);
    const c = Math.cos(th), s = Math.sin(th);
    const k = 1 / Math.pow(Math.pow(c, a) + Math.pow(s, a), 1 / a);
    return { muxKnM: r(mx1 * c * k, 1), muyKnM: r(my1 * s * k, 1) };
  });
  return {
    memberId: col.id,
    puKn: col.puKn,
    mux1KnM: r(mx1, 1),
    muy1KnM: r(my1, 1),
    alphaN: a,
    demand: { muxKnM: col.muxKnM, muyKnM: col.muyKnM },
    breslerSum: r(Math.pow(col.muxKnM / mx1, a) + Math.pow(col.muyKnM / my1, a), 3),
    contour,
    pmCurve: col.pmCurve.map(p => ({ pKn: p.pKn, mKnM: p.mKnM })),
  };
}

/** Diagrams for the governing (highest D/C) beam, column stack and every combination. */
export function governingMemberDiagrams(derived: DerivedBuildingFrame, analysis: AnalyzedFrameResult, evaluation: StructuralEvaluationResult, beamId?: string) {
  const beamDesign = beamId
    ? evaluation.beams.find(b => b.id === beamId)
    : [...evaluation.beams].sort((a, b) => b.dcRatio - a.dcRatio)[0];
  const beamMeta = derived.beams.find(b => b.id === beamDesign?.id);
  const beamDiagrams = beamMeta
    ? PART2_DESIGN_COMBOS.map(c => beamForceDiagram(derived, analysis, beamMeta, c.id, beamDesign)).filter((d): d is BeamForceDiagram => Boolean(d))
    : [];
  const col = [...evaluation.columns].sort((a, b) => b.dcRatio - a.dcRatio)[0];
  const colMeta = derived.columns.find(c => c.id === col?.id);
  return {
    beamId: beamMeta?.id,
    beamDiagrams,
    columnId: col?.id,
    axial: colMeta ? columnAxialDiagram(derived, analysis, colMeta.columnGridIndex) : undefined,
    biaxial: col ? biaxialInteraction(col) : undefined,
  };
}
