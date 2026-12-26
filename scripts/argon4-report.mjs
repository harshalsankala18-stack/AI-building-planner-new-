import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.env.ARGON_RESULTS ?? '../outputs/argon4-matrix');
const [file] = fs
  .readdirSync(root)
  .filter((f) => /^matrix-[0-9a-f]+\.jsonl$/.test(f))
  .filter((f) => !process.argv[2] || f.includes(process.argv[2]))
  .sort((a, b) => fs.statSync(path.join(root, b)).mtimeMs - fs.statSync(path.join(root, a)).mtimeMs);
if (!file) throw Error('No matrix rows yet');
const filename = path.join(root, file);
const rows = fs
  .readFileSync(filename, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((s) => JSON.parse(s));
const ids = new Set(rows.map((r) => r.id)),
  remaining = JSON.parse(fs.readFileSync(filename + '.remaining.json', 'utf8')).filter((id) => !ids.has(id));
if (
  ids.size !== rows.length ||
  rows.some((r) => r.hash !== rows[0].hash) ||
  new Set([...ids, ...remaining]).size !== 702
)
  throw Error('Incomplete checkpoint, repeated ID or mixed builds');
// Fail closed on an incomplete receipt. A digest match alone does not prove
// that there were six comparisons or even a measured residential floor.
const expected = new Set();
for (const shape of [
  'rectangular',
  'curved_arc',
  'cruciform_plus',
  't_shape',
  'u_shape',
  'h_shape',
  'l_shape',
  'c_shape_courtyard',
  'o_shape_donut',
  'triangle_wedge',
  'y_shape_triwing',
  'butterfly_pinwheel',
  's_shape_serpentine',
])
  for (const site of ['rectangle', 'skew', 'concave'])
    for (const n of [3, 4, 6])
      for (const provider of ['controlled', 'offline'])
        for (const seed of [1, 2, 3]) expected.add([shape, site, n, provider, seed].join('-'));
if (remaining.length + ids.size !== expected.size || [...ids, ...remaining].some((id) => !expected.has(id)))
  throw Error('Unexpected matrix ID or repeated backlog row');
for (const row of rows) {
  const id = [row.shape, row.site, row.n, row.guided ? 'controlled' : 'offline', row.seed].join('-');
  const accepted = row.trials.filter((t) => !t.reason);
  if (
    id !== row.id ||
    !file.includes(row.hash.slice(0, 16)) ||
    !row.trials.length ||
    accepted.length > 4 ||
    accepted.length !== row.qualified ||
    accepted.some(
      (trial, i) =>
        trial.status !== 200 ||
        trial.pairs?.length !== i ||
        trial.pairs.some((pair) => pair.distinct !== true),
    )
  )
    throw Error('Invalid matrix or comparison receipt for ' + row.id);
}
const distribution = (arr) => {
  const a = arr.filter(Number.isFinite).sort((a, b) => a - b);
  return {
    n: a.length,
    p50: a[Math.ceil(a.length * 0.5) - 1] ?? null,
    p95: a[Math.ceil(a.length * 0.95) - 1] ?? null,
  };
};
function summarize(data) {
  const results = data.flatMap((r) => r.trials),
    reasons = {};
  for (const t of results) {
    const key = t.reason ?? 'preview';
    reasons[key] = (reasons[key] ?? 0) + 1;
  }
  return {
    requests: data.length,
    attempts: results.length,
    handlerCalls: results.filter((v) => !v.cacheHit).length,
    cacheHits: results.filter((v) => v.cacheHit).length,
    strictCounts0to4: data.every((r) => Number.isInteger(r.strictQualified))
      ? [0, 1, 2, 3, 4].map((n) => data.filter((r) => r.strictQualified === n).length)
      : null,
    legacyCounts0to4: data.every((r) => Number.isInteger(r.legacyQualified))
      ? [0, 1, 2, 3, 4].map((n) => data.filter((r) => r.legacyQualified === n).length)
      : null,
    qualifiedCounts0to4: [0, 1, 2, 3, 4].map((n) => data.filter((r) => r.qualified === n).length),
    fourOptionRate: data.length ? data.filter((r) => r.qualified === 4).length / data.length : null,
    shortfalls: data
      .filter((r) => r.qualified < 4)
      .map((r) => ({
        id: r.id,
        count: r.qualified,
        reasons: [...new Set(r.trials.map((t) => t.reason).filter(Boolean))],
      })),
    coreOnlyFour: data
      .filter(
        (r) =>
          r.qualified === 4 &&
          r.trials
            .filter((t) => !t.reason)
            .flatMap((t) => t.pairs)
            .every((p) => p.adjacency === 0 && p.zoning === 0),
      )
      .map((r) => r.id),
    providerFixtureCalls: data.reduce((n, r) => n + r.calls, 0),
    firstMs: distribution(data.map((r) => r.firstMs)),
    fullMs: distribution(data.map((r) => r.totalMs)),
    peakRssKiB: Math.max(0, ...data.map((r) => r.peakRssKiB)),
    acceptedLabelMismatches: data
      .filter((r) =>
        r.trials.some((t) => !t.reason && (t.actualShapes?.length !== 1 || t.actualShapes[0] !== r.shape)),
      )
      .map((r) => r.id),
    reasons,
  };
}
const families = [...new Set([...ids, ...remaining].map((id) => id.split('-')[0]))];
const result = {
  file,
  hash: rows[0].hash,
  status: remaining.length ? 'IN_PROGRESS' : 'EXECUTED_REVIEW_REQUIRED',
  remaining: remaining.length,
  summary: summarize(rows),
  // Same 13 predeclared primary controls used by --families. The qualifier
  // means a positive generation control, not that four options must fit.
  controls: {
    expected: 13,
    ...summarize(rows.filter((r) => r.site === 'rectangle' && r.n === 4 && r.seed === 1 && !r.guided)),
  },
  sites: Object.fromEntries(
    ['rectangle', 'skew', 'concave'].map((s) => [s, summarize(rows.filter((r) => r.site === s))]),
  ),
  mixes: Object.fromEntries([3, 4, 6].map((n) => [n, summarize(rows.filter((r) => r.n === n))])),

  families: Object.fromEntries(
    families.map((f) => [
      f,
      Object.fromEntries(
        [false, true].map((g) => [
          g ? 'controlled' : 'offline',
          summarize(rows.filter((r) => r.shape === f && r.guided === g)),
        ]),
      ),
    ]),
  ),
};
fs.writeFileSync(filename + '.summary.json', JSON.stringify(result, null, 2));
console.log(
  file,
  result.remaining,
  JSON.stringify({ ...result.summary, shortfalls: result.summary.shortfalls.length }),
);
