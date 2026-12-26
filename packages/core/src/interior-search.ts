export interface Dwelling {
  role: string;
  bhk: string;
  adjacency: string;
  entry: string;
  zoning: string;
}
type Program = Pick<Dwelling, 'role' | 'bhk'>[];
export interface LayoutCandidate {
  id: string;
  family: string;
  briefId: string;
  validated: boolean;
  quality: number;
  checks: Record<string, boolean>;
  metrics: Record<string, number>;
  units: Dwelling[];
}
type Policy = {
  brief: {
    family: string;
    id: string;
    program: Program;
    must: string[];
    preferences?: Record<string, number>;
  };
  pool: LayoutCandidate[];
  history?: { units: Dwelling[] }[];
  pins?: LayoutCandidate[];
  count?: number;
  minChanged?: number;
  minQuality: number;
  compare?: typeof changed;
};
type Choice = { selected: LayoutCandidate[]; pairs: { a: string; b: string; changed: number }[] };
// Candidate selector for a single project, family, parcel, programme and comparison scope.
// Supply canonical dwelling tokens derived from verified post-repair geometry.
// A token is a MATERIAL layout class, never a seed, unit ID, pixel hash or raw dimension.
// Use a reviewed pair comparator for fuzzy zoning when integrating. No network or storage.
function check(ok: unknown, msg: string) {
  if (!ok) throw new TypeError(msg);
}
const text = (x: unknown) => typeof x === 'string' && x.trim().length > 0;
// Number.isFinite rejects undefined before either numeric comparison.
const score = (x: number | undefined): x is number => Number.isFinite(x) && x! >= 0 && x! <= 1;
const token = (u: Dwelling) => JSON.stringify([u.role, u.bhk, u.adjacency, u.entry, u.zoning]);
const program = (units: Program) => JSON.stringify(units.map((u) => JSON.stringify([u.role, u.bhk])).sort());
function checkUnits(units: Dwelling[]) {
  check(
    Array.isArray(units) &&
      units.length > 0 &&
      units.every((u) => u && [u.role, u.bhk, u.adjacency, u.entry, u.zoning].every(text)),
    'Missing canonical dwelling data',
  );
}
// Minimum changed dwellings over within-role, like-BHK permutations, using multiset intersection.
export function changed(a: Dwelling[], b: Dwelling[]) {
  checkUnits(a);
  checkUnits(b);
  check(program(a) === program(b), 'Different comparison scopes');
  const counts = new Map();
  for (const u of a) counts.set(token(u), (counts.get(token(u)) || 0) + 1);
  let diff = 0;
  for (const u of b) {
    const k = token(u),
      n = counts.get(k) || 0;
    if (n) counts.set(k, n - 1);
    else diff++;
  }
  return diff;
}
export function selectPlans({
  brief,
  pool,
  history = [],
  pins = [],
  count = 4,
  minChanged = 2,
  minQuality,
  compare = changed,
}: Policy) {
  check(
    brief &&
      text(brief.family) &&
      text(brief.id) &&
      Array.isArray(brief.program) &&
      brief.program.length &&
      brief.program.every((u) => text(u.role) && text(u.bhk)),
    'Invalid brief',
  );
  check(
    Number.isInteger(count) &&
      count >= 1 &&
      count <= 4 &&
      Number.isInteger(minChanged) &&
      minChanged >= 1 &&
      minChanged <= brief.program.length &&
      score(minQuality),
    'Invalid selection policy',
  );
  check(
    Array.isArray(pool) && pool.length <= 32 && Array.isArray(pins) && pins.length <= count,
    'Use bounded pools of at most 32',
  );
  const expected = program(brief.program);
  const goals = Object.entries(brief.preferences ?? {});
  check(
    goals.every(([, w]) => Number.isFinite(w) && w > 0),
    'Invalid weight',
  );
  check(Array.isArray(brief.must) && brief.must.every(text), 'Explicit required checks needed');
  const weight = goals.reduce((s, [, w]) => s + w, 0);
  check(Number.isFinite(weight), 'Invalid total weight');
  const ids = new Set(),
    rejected: { id: string; reason: string }[] = [],
    valid: { c: LayoutCandidate; fit: number }[] = [];
  for (const prior of history) {
    checkUnits(prior.units);
    check(program(prior.units) === expected, 'Unscoped history');
  }
  const distance = (a: { units: Dwelling[] }, b: { units: Dwelling[] }) => {
    const d = compare(a.units, b.units);
    check(Number.isInteger(d) && d >= 0 && d <= brief.program.length, 'Invalid dwelling difference');
    return d;
  };
  for (const c of [...pins, ...pool]) {
    check(c && text(c.id) && !ids.has(c.id), 'Missing or duplicate candidate ID');
    ids.add(c.id);
    const reject = (reason: string) => {
      check(!pins.includes(c), 'Invalid pin: ' + reason);
      rejected.push({ id: c.id, reason });
    };
    if (c.family !== brief.family || c.briefId !== brief.id) {
      reject('wrong family or stale brief');
      continue;
    }
    if (c.validated !== true) {
      reject('unverified model');
      continue;
    }
    const missed = brief.must.filter((k) => c.checks?.[k] !== true);
    if (missed.length) {
      reject('missing required evidence: ' + missed.join(', '));
      continue;
    }
    if (!score(c.quality) || c.quality < minQuality) {
      reject('quality floor');
      continue;
    }
    if (goals.some(([k]) => !score(c.metrics?.[k]))) {
      reject('missing preference metric');
      continue;
    }
    checkUnits(c.units);
    if (program(c.units) !== expected) {
      reject('wrong programme');
      continue;
    }
    if (!pins.includes(c) && history.some((old) => distance(c, old) < minChanged)) {
      reject('seen or near duplicate');
      continue;
    }
    const fit = weight ? goals.reduce((s, [k, w]) => s + w * c.metrics[k]!, 0) / weight : c.quality;
    valid.push({ c, fit });
  }
  // Compare all pairs once. A greedy first choice can prevent a feasible four-set.
  const d = valid.map(({ c }, i) => valid.map(({ c: other }, j) => (i > j ? distance(c, other) : 0)));
  const indices = pins.map((_, i) => i);
  check(
    indices.every((i) => indices.every((j) => i <= j || d[i]![j]! >= minChanged)),
    'Conflicting pins',
  );
  let best: Choice = { selected: [], pairs: [] },
    bestRank: number[] | undefined;
  function search(set: number[], start: number) {
    const pairs = set.flatMap((i, r) =>
      set.slice(0, r).map((j) => ({ a: valid[j]!.c.id, b: valid[i]!.c.id, changed: d[i]![j]! })),
    );
    const sum = (fn: (item: { c: LayoutCandidate; fit: number }) => number) =>
      set.reduce((v, i) => v + fn(valid[i]!), 0);
    const rank = [
      set.length,
      Math.min(1, ...set.map((i) => valid[i]!.fit)),
      sum((v) => v.fit),
      sum((v) => v.c.quality),
      Math.min(brief.program.length, ...pairs.map((p) => p.changed)),
    ];
    const diff = bestRank ? rank.findIndex((x, i) => x !== bestRank![i]) : -1;
    if (!bestRank || (diff >= 0 && rank[diff]! > bestRank[diff]!)) {
      bestRank = rank;
      best = { selected: set.map((i) => valid[i]!.c), pairs };
    }
    if (set.length === count || set.length + valid.length - start < bestRank[0]!) return;
    for (let i = start; i < valid.length; i++)
      if (set.every((j) => d[i]![j]! >= minChanged)) search([...set, i], i + 1);
  }
  search(indices, pins.length);
  const unselected = valid.filter((v) => !best.selected.includes(v.c)).map((v) => v.c.id);
  return { ...best, shortfall: count - best.selected.length, rejected, unselected };
}

export interface Strategy {
  unitOrder: string;
  entry: string;
  livingDining: string;
  wetStack: string;
  bedroomAccess: string;
  bayAllocation: string;
  core: string;
  eligible: boolean;
  fit: number;
  seed: number;
}
// Feed bounded, feasible, genuinely supported decisions from the shape-specific solver.
// The caller records keys on dispatch, scoped to the normalized constraints + solver version.
// Only use semantic axes, never include a random seed, cosmetic state or generated ID.
export function nextStrategies({
  proposals,
  attempted = [],
  limit = 6,
}: {
  proposals: Strategy[];
  attempted?: string[];
  limit?: number;
}) {
  if (
    !Array.isArray(proposals) ||
    proposals.length > 512 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 32
  )
    throw Error('Supply at most 512 pre-screened strategies and a budget of 1 to 32');
  const keys = new Set(attempted),
    options: { key: string; proposal: Strategy }[] = [];
  const axes = ['unitOrder', 'entry', 'livingDining', 'wetStack', 'bedroomAccess', 'bayAllocation', 'core'];
  for (const p of proposals) {
    if (!p.eligible) continue;
    if (
      !Number.isFinite(p.fit) ||
      p.fit < 0 ||
      p.fit > 1 ||
      axes.some((k) => typeof p[k as keyof Strategy] !== 'string' || !String(p[k as keyof Strategy]).trim())
    )
      throw Error('Incomplete design strategy');
    const key = JSON.stringify(axes.map((k) => p[k as keyof Strategy]));
    if (keys.has(key)) continue;
    keys.add(key);
    options.push({ key, proposal: p });
  }
  const chosen: typeof options = [];
  // Prefer fresh interiors early, allowing core variants if there are no other strategies.
  while (options.length && chosen.length < limit) {
    let winner = 0,
      high = -Infinity;
    for (const [index, item] of options.entries()) {
      const minDiff = chosen.length
        ? Math.min(
            ...chosen.map(
              (other) =>
                ['entry', 'livingDining', 'wetStack', 'bedroomAccess'].filter(
                  (k) => other.proposal[k as keyof Strategy] !== item.proposal[k as keyof Strategy],
                ).length,
            ),
          )
        : 0;
      const priority = (minDiff > 0 ? 1.01 : 0) + item.proposal.fit * 0.75 + minDiff / 16;
      if (priority > high) {
        high = priority;
        winner = index;
      }
    }
    chosen.push(options.splice(winner, 1)[0]!);
  }
  return chosen;
}
