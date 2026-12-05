import type { Building } from '@ai-floor-planner/core';
import { buildingToFrame, type BuildingToFrameOptions, type ConcreteGrade, type DerivedBuildingFrame, type SteelGrade } from '../building-to-frame.js';
import { analyzeFrame, type AnalyzedFrameResult, type SolverBackend } from '../analyze-frame.js';
import { evaluateStructuralDesign, type StructuralEvaluationResult } from '../code-checks.js';
import { scoreStructuralDesign, type StructuralRatingScorecard } from '../structural-scorer.js';

/**
 * Part 2 least-material optimiser. Iterates member sizes (column dimensions,
 * orientation and taper, beam depth, wall thickness 230→300→350, slab depth)
 * and material grades (M25–M50, Fe500D/Fe550D) to minimise concrete, steel,
 * cost and embodied carbon while every member stays within D/C 0.92, drift
 * within IS 1893 Cl. 7.11.1, strong-column/weak-beam at every joint and the
 * soft-storey check satisfied. Preliminary design — professional review required.
 */
export interface OptimizerContext {
  readonly derived: DerivedBuildingFrame;
  readonly analysis: AnalyzedFrameResult;
  readonly evaluation: StructuralEvaluationResult;
}

export interface LeastMaterialOptions {
  readonly baseOptions?: BuildingToFrameOptions;
  /** Backend for the sizing iterations (builtin-fea is deterministic and fast). */
  readonly iterationBackend?: SolverBackend;
  /** Backend for the final verification analysis. */
  readonly verifyBackend?: SolverBackend;
  readonly concreteGrades?: readonly ConcreteGrade[];
  readonly steelGrades?: readonly SteelGrade[];
  readonly maxIterations?: number;
  readonly minimumScore?: number;
  readonly preserveExplicitThickness?: boolean;
  readonly maxMemberDc?: number;
  readonly minMemberDc?: number;
  /** Extra demand check (e.g. a seismic scenario); returned member ids are upsized like D/C > limit. */
  readonly extraCheck?: (ctx: OptimizerContext) => {
    readonly failingIds: readonly string[];
    readonly failingWallIds?: readonly string[];
    /** Scenario demand/capacity ratios (> 0.85) used to size members for the extra check. */
    readonly ratios?: Readonly<Record<string, number>>;
  };
}

export interface MaterialTotals {
  readonly concreteM3: number;
  readonly steelMt: number;
  readonly costInr: number;
  readonly carbonTCo2e: number;
}

export interface LeastMaterialCandidate {
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
  readonly feasible: boolean;
  readonly iterations: number;
  readonly score: number;
  readonly maxMemberDc: number;
  readonly maxDriftRatio: number;
  readonly totals: MaterialTotals;
}

export interface LeastMaterialResult {
  readonly baseline: { readonly totals: MaterialTotals; readonly score: number; readonly maxMemberDc: number; readonly maxDriftRatio: number; readonly failingMembers: number };
  readonly optimized: {
    readonly totals: MaterialTotals;
    readonly score: number;
    readonly maxMemberDc: number;
    readonly minMemberDc: number;
    readonly membersBelowMinDc: number;
    readonly membersAtPrescriptiveMinimum: number;
    readonly maxDriftRatio: number;
    readonly scwbPassPct: number;
    readonly softStoreyChecked: boolean;
    readonly failingMembers: number;
    readonly concreteGrade: ConcreteGrade;
    readonly steelGrade: SteelGrade;
    readonly shearWallThicknessMm: number;
    readonly slabThicknessMm: number;
  };
  readonly deltas: { readonly concretePct: number; readonly steelPct: number; readonly costPct: number; readonly carbonPct: number };
  readonly feasible: boolean;
  readonly comparisonPill: string;
  readonly candidates: readonly LeastMaterialCandidate[];
  readonly options: BuildingToFrameOptions;
  readonly derived: DerivedBuildingFrame;
  readonly analysis: AnalyzedFrameResult;
  readonly evaluation: StructuralEvaluationResult;
  readonly rating: StructuralRatingScorecard;
  readonly professionalReviewRequired: true;
}

/** Indicative Maharashtra RMC / TMT rates (₹, 2026) used to rank alternatives. */
export const CONCRETE_RATE_INR: Record<ConcreteGrade, number> = {
  M20: 5300, M25: 5600, M30: 6000, M35: 6400, M40: 6900, M45: 7400, M50: 7900, M55: 8500, M60: 9100,
};
export const STEEL_RATE_INR: Record<SteelGrade, number> = { Fe415: 66000, Fe500: 68000, Fe550: 71500 };
const FCK: Record<ConcreteGrade, number> = { M20: 20, M25: 25, M30: 30, M35: 35, M40: 40, M45: 45, M50: 50, M55: 55, M60: 60 };

export function materialTotals(evaluation: StructuralEvaluationResult, grade: ConcreteGrade, steel: SteelGrade): MaterialTotals {
  const c = evaluation.concreteM3, s = evaluation.steelMt;
  const carbon = (c * (260 + (FCK[grade] - 20) * 5.2)) / 1000 + s * 1.85;
  return {
    concreteM3: Math.round(c * 10) / 10,
    steelMt: Math.round(s * 100) / 100,
    costInr: Math.round(c * CONCRETE_RATE_INR[grade] + s * STEEL_RATE_INR[steel]),
    carbonTCo2e: Math.round(carbon * 10) / 10,
  };
}

const WALL_STEPS = [230, 300, 350] as const;
const MIN_COL = 300; // IS 13920:2016 Cl. 7.1.2
const up50 = (v: number) => Math.ceil(v / 50) * 50;
const down50 = (v: number) => Math.floor(v / 50) * 50;

interface SizingState {
  cols: Record<string, { widthMm: number; depthMm: number }>;
  beams: Record<string, { widthMm: number; depthMm: number }>;
  wallT: number;
  slabT: number;
  /** Columns already re-oriented once (prevents flip-flopping between passes). */
  oriented: Set<string>;
  /** Members enlarged for joint capacity design; never shrunk afterwards. */
  locked: Set<string>;
}

function memberDcList(e: StructuralEvaluationResult) {
  return [
    ...e.columns.map(c => ({ id: c.id, dc: c.dcRatio })),
    ...e.beams.map(b => ({ id: b.id, dc: b.dcRatio })),
    ...e.shearWalls.map(w => ({ id: w.id, dc: w.dcRatio })),
  ];
}

export function failingMemberCount(e: StructuralEvaluationResult): number {
  return memberDcList(e).filter(m => m.dc > 1).length;
}

async function run(building: Building, options: BuildingToFrameOptions, backend: SolverBackend): Promise<OptimizerContext & { rating: StructuralRatingScorecard }> {
  const derived = buildingToFrame(building, options);
  const analysis = await analyzeFrame(derived.frame, backend);
  const evaluation = evaluateStructuralDesign(derived, analysis);
  return { derived, analysis, evaluation, rating: scoreStructuralDesign(evaluation, building) };
}

function stateOptions(base: BuildingToFrameOptions, grade: ConcreteGrade, steel: SteelGrade, st: SizingState): BuildingToFrameOptions {
  return {
    ...base,
    concreteGrade: grade,
    steelGrade: steel,
    concreteRatePerM3: CONCRETE_RATE_INR[grade],
    steelRatePerMt: STEEL_RATE_INR[steel],
    shearWallThicknessMm: st.wallT,
    slabThicknessMm: st.slabT,
    upsizedMembers: { ...st.cols, ...st.beams },
  };
}

function isFeasible(ctx: OptimizerContext & { rating: StructuralRatingScorecard }, maxDc: number, extraFails: number, minimumScore: number): boolean {
  const e = ctx.evaluation;
  const mx = Math.max(0, ...memberDcList(e).map(m => m.dc), ...e.slabs.map(s => s.dcRatio));
  return (
    mx <= maxDc &&
    e.maxDriftRatio <= 0.004 &&
    e.ductileAudit.strongColumnWeakBeamPassPct === 100 &&
    e.softStoreyAudit.status !== 'FAIL' &&
    ctx.rating.totalScore >= minimumScore &&
    extraFails === 0
  );
}

/** One resizing pass; returns true when any member changed. */
function resize(
  st: SizingState,
  ctx: OptimizerContext,
  limits: { target: number; maxDc: number; minDc: number },
  extra: { failingIds: ReadonlySet<string>; wallFail: boolean; ratios: Readonly<Record<string, number>> },
): boolean {
  const { derived, evaluation: e } = ctx;
  let changed = false;
  const set = (rec: Record<string, { widthMm: number; depthMm: number }>, id: string, w: number, d: number) => {
    const prev = rec[id];
    if (!prev || prev.widthMm !== w || prev.depthMm !== d) {
      rec[id] = { widthMm: w, depthMm: d };
      changed = true;
    }
  };
  const failingJoints = new Set(e.ductileAudit.failingJointNodeIds ?? []);
  const metaById = new Map(derived.columns.map(c => [c.id, c]));
  const driftFail = e.maxDriftRatio > 0.004;

  for (const col of e.columns) {
    const meta = metaById.get(col.id);
    if (!meta) continue;
    let w = col.widthMm, d = col.depthMm;
    const dc = Math.max(col.dcRatio, extra.ratios[col.id] ?? 0, extra.failingIds.has(col.id) ? limits.maxDc + 0.1 : 0);
    if (dc > limits.target) {
      const f = Math.sqrt(dc / (limits.target - 0.05));
      w = Math.min(1200, up50(w * f));
      d = Math.min(1500, up50(d * f));
    } else if (dc < limits.minDc && !st.locked.has(col.id) && !failingJoints.has(meta.endNodeId) && !failingJoints.has(meta.startNodeId) && !driftFail) {
      const f = Math.sqrt(dc / (limits.minDc + 0.2));
      w = Math.max(MIN_COL, down50(w * f));
      d = Math.max(MIN_COL, down50(d * f));
    }
    // Orientation: put the deeper dimension against the governing moment axis.
    const rx = col.muxKnM / Math.max(1, col.mux1KnM ?? 1), ry = col.muyKnM / Math.max(1, col.muy1KnM ?? 1);
    if (!st.oriented.has(col.id) && ((ry > 1.5 * rx && d > w) || (rx > 1.5 * ry && w > d))) {
      [w, d] = [d, w];
      st.oriented.add(col.id);
    }
    if (failingJoints.has(meta.endNodeId) || failingJoints.has(meta.startNodeId)) {
      st.locked.add(col.id);
      w = Math.min(1200, w + 100);
      d = Math.min(1500, d + 100);
    }
    if (driftFail) {
      w = Math.min(1200, w + 50);
      d = Math.min(1500, d + 50);
    }
    set(st.cols, col.id, w, d);
  }
  // Taper: a column never grows going up the stack and tapers at most 100 mm per floor (IS 13920 load path continuity).
  const stacks = new Map<number, string[]>();
  for (const c of derived.columns) stacks.set(c.columnGridIndex, [...(stacks.get(c.columnGridIndex) ?? []), c.id]);
  for (const ids of stacks.values()) {
    const ordered = ids.sort((a, b) => metaById.get(b)!.floorIndex - metaById.get(a)!.floorIndex); // top → bottom
    for (let i = 1; i < ordered.length; i++) {
      const upper = st.cols[ordered[i - 1]!]!, lower = st.cols[ordered[i]!]!;
      if (!upper || !lower) continue;
      const w = Math.max(lower.widthMm, upper.widthMm), d = Math.max(lower.depthMm, upper.depthMm);
      if (w !== lower.widthMm || d !== lower.depthMm) set(st.cols, ordered[i]!, w, d);
    }
    // Second pass bottom -> top: clamp any step > 100 mm
    for (let i = ordered.length - 2; i >= 0; i--) {
      const upper = st.cols[ordered[i]!]!, lower = st.cols[ordered[i + 1]!]!;
      if (!upper || !lower) continue;
      const uw = Math.max(upper.widthMm, lower.widthMm - 100);
      const ud = Math.max(upper.depthMm, lower.depthMm - 100);
      if (uw !== upper.widthMm || ud !== upper.depthMm) set(st.cols, ordered[i]!, uw, ud);
    }
  }

  for (const beam of e.beams) {
    let w = beam.widthMm, d = beam.depthMm;
    const isSecondaryPlinth = beam.beamRole === 'SECONDARY_PARTITION_PLINTH';
    const dc = Math.max(beam.dcRatio, extra.ratios[beam.id] ?? 0, extra.failingIds.has(beam.id) ? limits.maxDc + 0.1 : 0);
    if (dc > limits.target) {
      if (beam.shearDc > beam.flexureDc && beam.shearDc > limits.target) w = Math.min(450, w + 50);
      else if (d >= 900) w = Math.min(450, w + 50);
      else d = Math.min(900, Math.max(d + 50, up50(d * Math.sqrt(dc / (limits.target - 0.05)))));
    } else if (dc < limits.minDc && beam.deflectionDc < 0.6 && !isSecondaryPlinth) {
      d = Math.max(350, Math.ceil((beam.spanM * 1000) / 15 / 50) * 50, d - 50);
    }
    if (!isSecondaryPlinth || dc > limits.target) {
      w = Math.max(200, w, Math.ceil((0.3 * d) / 10) * 10); // IS 13920 Cl. 6.1: b >= 200, b/D >= 0.3
    }
    set(st.beams, beam.id, w, d);
  }

  const wallMax = Math.max(0, ...e.shearWalls.map(w => w.dcRatio));
  const wi = WALL_STEPS.indexOf(st.wallT as (typeof WALL_STEPS)[number]);
  if ((wallMax > limits.target || extra.wallFail) && wi >= 0 && wi < WALL_STEPS.length - 1) {
    st.wallT = WALL_STEPS[wi + 1]!;
    changed = true;
  } else if (extra.wallFail && st.wallT >= 350 && st.wallT < 450) {
    // Beyond the 230→300→350 economy range only when a seismic scenario demands it.
    st.wallT += 50;
    changed = true;
  } else if (wallMax < 0.35 && wi > 0 && !extra.wallFail) {
    st.wallT = WALL_STEPS[wi - 1]!;
    changed = true;
  }
  // Slab steel is chosen to match demand, so its flexural utilisation is not a
  // thickness signal; depth follows the IS 456 Cl. 24.1 span/depth check.
  const slabDefl = Math.max(0, ...e.slabs.map(s => s.deflectionRatioLd / Math.max(1, s.allowableLd)));
  const slabUtil = Math.max(0, ...e.slabs.map(s => s.dcRatio));
  if ((slabDefl > limits.maxDc || slabUtil > limits.maxDc) && st.slabT < 300) {
    st.slabT += 25;
    changed = true;
  } else if (slabDefl < 0.7 && slabUtil < 0.6 && st.slabT > 125) {
    st.slabT -= 25;
    changed = true;
  }
  return changed;
}

function summarize(ctx: OptimizerContext & { rating: StructuralRatingScorecard }, minDc: number) {
  const e = ctx.evaluation;
  const all = memberDcList(e);
  const minAt = e.columns.filter(c => c.widthMm <= MIN_COL && c.depthMm <= MIN_COL && c.dcRatio < minDc).length +
    e.beams.filter(b => b.dcRatio < minDc && b.depthMm <= Math.max(350, Math.ceil((b.spanM * 1000) / 15 / 50) * 50)).length +
    e.shearWalls.filter(w => w.dcRatio < minDc && w.thicknessMm <= 230).length;
  return {
    maxMemberDc: Math.round(Math.max(0, ...all.map(m => m.dc)) * 1000) / 1000,
    minMemberDc: Math.round(Math.min(...all.map(m => m.dc)) * 1000) / 1000,
    membersBelowMinDc: all.filter(m => m.dc < minDc).length,
    membersAtPrescriptiveMinimum: minAt,
    failingMembers: all.filter(m => m.dc > 1).length,
  };
}

const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : 0);
const signed = (v: number) => (v > 0 ? '+' : '') + v.toFixed(1) + '%';

/** Run the least-material search and return the cheapest feasible design. */
export async function optimizeLeastMaterialStructure(building: Building, options: LeastMaterialOptions = {}): Promise<LeastMaterialResult> {
  const base: BuildingToFrameOptions = { designCode: 'IS_456_2000', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500', ...options.baseOptions };
  const iterBackend = options.iterationBackend ?? 'builtin-fea';
  const minimumScore = options.minimumScore ?? 80;
  const maxDc = options.maxMemberDc ?? 0.92;
  const minDc = options.minMemberDc ?? 0.35;
  const limits = { target: maxDc - 0.04, maxDc, minDc };
  const maxIter = options.maxIterations ?? 10;
  const grades = options.concreteGrades ?? (['M25', 'M30', 'M35', 'M40', 'M50'] as const);
  const steels = options.steelGrades ?? (['Fe500', 'Fe550'] as const);

  const baseGrade = (base.concreteGrade ?? 'M30') as ConcreteGrade;
  const baseSteel = (base.steelGrade ?? 'Fe500').replace(/D$/i, '') as SteelGrade;
  const baselineCtx = await run(building, { ...base, concreteRatePerM3: CONCRETE_RATE_INR[baseGrade], steelRatePerMt: STEEL_RATE_INR[baseSteel] }, iterBackend);
  const baseline = {
    totals: materialTotals(baselineCtx.evaluation, baseGrade, baseSteel),
    score: baselineCtx.rating.totalScore,
    maxMemberDc: baselineCtx.evaluation.maxDcRatio,
    maxDriftRatio: baselineCtx.evaluation.maxDriftRatio,
    failingMembers: failingMemberCount(baselineCtx.evaluation),
  };

  const initial: SizingState = {
    cols: Object.fromEntries(baselineCtx.derived.columns.map(c => [c.id, { widthMm: c.widthMm, depthMm: c.depthMm }])),
    beams: Object.fromEntries(baselineCtx.derived.beams.map(b => [b.id, { widthMm: b.widthMm, depthMm: b.depthMm }])),
    wallT: options.preserveExplicitThickness && base.shearWallThicknessMm !== undefined ? base.shearWallThicknessMm : WALL_STEPS.reduce((best, t) => (Math.abs(t - baselineCtx.derived.shearWallThicknessMm) < Math.abs(best - baselineCtx.derived.shearWallThicknessMm) ? t : best), 230 as number),
    slabT: baselineCtx.derived.slabThicknessMm,
    oriented: new Set(),
    locked: new Set(),
  };
  const clone = (s: SizingState): SizingState => ({ cols: { ...s.cols }, beams: { ...s.beams }, wallT: s.wallT, slabT: s.slabT, oriented: new Set(s.oriented), locked: new Set(s.locked) });

  type Best = { ctx: OptimizerContext & { rating: StructuralRatingScorecard }; st: SizingState; grade: ConcreteGrade; steel: SteelGrade; totals: MaterialTotals; feasible: boolean };
  let best: Best | undefined;
  const candidates: LeastMaterialCandidate[] = [];

  const sizeFor = async (grade: ConcreteGrade, steel: SteelGrade, start: SizingState, iterations: number) => {
    const st = clone(start);
    let ctx = await run(building, stateOptions(base, grade, steel, st), iterBackend);
    let lastFeasible: { ctx: typeof ctx; st: SizingState } | undefined;
    let used = 1;
    for (let i = 0; i < iterations; i++) {
      const extra = options.extraCheck?.(ctx);
      const extraIds = new Set(extra?.failingIds ?? []);
      const feasible = isFeasible(ctx, maxDc, extraIds.size + (extra?.failingWallIds?.length ?? 0), minimumScore);
      if (feasible) lastFeasible = { ctx, st: clone(st) };
      const changed = resize(st, ctx, limits, { failingIds: extraIds, wallFail: Boolean(extra?.failingWallIds?.length), ratios: extra?.ratios ?? {} });
      if (options.preserveExplicitThickness) {
        st.slabT = base.slabThicknessMm ?? st.slabT;
        st.wallT = base.shearWallThicknessMm ?? st.wallT;
      }
      if (!changed) break;
      ctx = await run(building, stateOptions(base, grade, steel, st), iterBackend);
      used++;
    }
    const extra = options.extraCheck?.(ctx);
    if (isFeasible(ctx, maxDc, (extra?.failingIds.length ?? 0) + (extra?.failingWallIds?.length ?? 0), minimumScore)) lastFeasible = { ctx, st: clone(st) };
    const chosen = lastFeasible ?? { ctx, st };
    const totals = materialTotals(chosen.ctx.evaluation, grade, steel);
    const sum = summarize(chosen.ctx, minDc);
    candidates.push({ concreteGrade: grade, steelGrade: steel, feasible: Boolean(lastFeasible), iterations: used, score: chosen.ctx.rating.totalScore, maxMemberDc: sum.maxMemberDc, maxDriftRatio: chosen.ctx.evaluation.maxDriftRatio, totals });
    const cand: Best = { ...chosen, grade, steel, totals, feasible: Boolean(lastFeasible) };
    const better = !best
      || (cand.feasible && !best.feasible)
      || (cand.feasible === best.feasible && cand.feasible && cand.totals.costInr < best.totals.costInr)
      || (!cand.feasible && !best.feasible && cand.ctx.rating.totalScore > best.ctx.rating.totalScore);
    if (better) best = cand;
    return chosen.st;
  };

  // Full sizing at the base grade, then warm-started passes for the other grades
  // (a scenario check gets the full iteration budget on every candidate).
  const warmIter = options.extraCheck ? maxIter : Math.min(5, maxIter);
  const firstSteel = steels.includes(baseSteel) ? baseSteel : steels[0]!;
  const seed = await sizeFor(baseGrade, firstSteel, initial, maxIter);
  for (const g of grades) if (g !== baseGrade) await sizeFor(g, firstSteel, seed, warmIter);
  for (const steel of steels) if (steel !== firstSteel) await sizeFor(best!.grade, steel, best!.st, warmIter);

  const winner = best!;
  const verifyBackend = options.verifyBackend ?? iterBackend;
  let final = verifyBackend === iterBackend
    ? winner.ctx
    : await run(building, stateOptions(base, winner.grade, winner.steel, winner.st), verifyBackend);
  if (verifyBackend !== iterBackend) {
    for (let p = 0; p < 5; p++) {
      const pExtra = options.extraCheck?.(final);
      const pFails = (pExtra?.failingIds.length ?? 0) + (pExtra?.failingWallIds?.length ?? 0);
      if (isFeasible(final, maxDc, pFails, minimumScore)) break;
      const pChanged = resize(winner.st, final, limits, {
        failingIds: new Set(pExtra?.failingIds ?? []),
        wallFail: Boolean(pExtra?.failingWallIds?.length),
        ratios: pExtra?.ratios ?? {},
      });
      if (options.preserveExplicitThickness) {
        winner.st.slabT = base.slabThicknessMm ?? winner.st.slabT;
        winner.st.wallT = base.shearWallThicknessMm ?? winner.st.wallT;
      }
      if (!pChanged) break;
      final = await run(building, stateOptions(base, winner.grade, winner.steel, winner.st), verifyBackend);
    }
  }
  const finalOptions = stateOptions(base, winner.grade, winner.steel, winner.st);
  const totals = materialTotals(final.evaluation, winner.grade, winner.steel);
  const sum = summarize(final, minDc);
  const finalExtra = options.extraCheck?.(final);
  const feasible = isFeasible(final, maxDc, (finalExtra?.failingIds.length ?? 0) + (finalExtra?.failingWallIds?.length ?? 0), minimumScore);
  const deltas = {
    concretePct: pct(totals.concreteM3, baseline.totals.concreteM3),
    steelPct: pct(totals.steelMt, baseline.totals.steelMt),
    costPct: pct(totals.costInr, baseline.totals.costInr),
    carbonPct: pct(totals.carbonTCo2e, baseline.totals.carbonTCo2e),
  };
  const drift = final.evaluation.maxDriftRatio;
  return {
    baseline,
    optimized: {
      totals,
      score: final.rating.totalScore,
      ...sum,
      maxDriftRatio: drift,
      scwbPassPct: final.evaluation.ductileAudit.strongColumnWeakBeamPassPct,
      softStoreyChecked: final.evaluation.softStoreyAudit.status !== 'FAIL',
      concreteGrade: winner.grade,
      steelGrade: winner.steel,
      shearWallThicknessMm: winner.st.wallT,
      slabThicknessMm: winner.st.slabT,
    },
    deltas,
    feasible,
    comparisonPill: `${signed(deltas.concretePct)} Concrete · ${signed(deltas.steelPct)} Steel · Score ${final.rating.totalScore}/100 · Drift ${drift.toFixed(4)} ${drift <= 0.004 ? 'PASS' : 'FAIL'}`,
    candidates,
    options: finalOptions,
    derived: final.derived,
    analysis: final.analysis,
    evaluation: final.evaluation,
    rating: final.rating,
    professionalReviewRequired: true,
  };
}
