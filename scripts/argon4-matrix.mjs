// From workspace root, after building dependencies. Pass --full to run all batches.
// Each row represents a user brief, with up to six actual generation-handler calls.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const esbuild = require('../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild');
const base = JSON.parse(
  fs.readFileSync('docs/architecture/arc-v1.json', 'utf8').replace(/^\uFEFF/, ''),
).config;
const interior = process.argv.includes('--interior');
const familiesOnly = process.argv.includes('--families');
if (familiesOnly && (process.argv.includes('--full') || process.argv.includes('--quick')))
  throw Error('Use a single mode.');
const out = path.resolve(process.env.ARGON_RESULTS ?? '../outputs/argon4-matrix');
fs.mkdirSync(out, { recursive: true });
const bundle = esbuild.buildSync({
  stdin: {
    contents: `
  export {handleProjectGeneration} from './src/api/generation-routes';
  export {designSignature,compareDesigns,layoutStrategies,accessDecision,changed,qualifyLayouts,previewRejection,mapBuildingShapeToMassingShape} from '@ai-floor-planner/core';
  export {evaluateVerticalOpeningContinuity} from '@ai-floor-planner/geometry-engine';
  export {GeminiProvider} from '@ai-floor-planner/ai-orchestration';
`,
    resolveDir: path.resolve('packages/backend'),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  external: ['*?url', 'esbuild-wasm', '@resvg/resvg-js'],
  logLevel: 'error',
}).outputFiles[0].contents;
const hash = createHash('sha256')
  .update(interior ? 'interior-v2' : 'legacy')
  .update(bundle)
  .update(fs.readFileSync(import.meta.filename))
  .update(JSON.stringify(base))
  .digest('hex');
const filename = path.join(
  out,
  (familiesOnly ? 'families-' : process.argv.includes('--quick') ? 'quick-' : 'matrix-') +
    hash.slice(0, 16) +
    '.jsonl',
);
const localRequire = createRequire(path.resolve('packages/backend/package.json'));
const mod = { exports: {} };
new Function('module', 'exports', 'require', '__filename', '__dirname', Buffer.from(bundle).toString('utf8'))(
  mod,
  mod.exports,
  localRequire,
  import.meta.filename,
  import.meta.dirname,
);
const {
  evaluateVerticalOpeningContinuity,
  handleProjectGeneration,
  designSignature,
  compareDesigns,
  layoutStrategies,
  accessDecision,
  changed,
  qualifyLayouts,
  previewRejection,
  mapBuildingShapeToMassingShape,
  GeminiProvider,
} = mod.exports;
const families = [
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
];
const sites = {
  rectangle: [
    [0, 0],
    [60000, 0],
    [60000, 50000],
    [0, 50000],
  ],
  skew: [
    [0, 0],
    [57000, 0],
    [60000, 50000],
    [3000, 50000],
  ],
  concave: [
    [0, 0],
    [60000, 0],
    [60000, 30000],
    [40000, 30000],
    [40000, 50000],
    [0, 50000],
  ],
};
const cases = [];
for (const site of Object.keys(sites))
  for (const n of [4, 3, 6])
    for (const seed of [1, 2, 3])
      for (const shape of families)
        for (const guided of [false, true])
          cases.push({
            id: [shape, site, n, guided ? 'controlled' : 'offline', seed].join('-'),
            shape,
            site,
            n,
            seed,
            guided,
          });
if (new Set(cases.map((r) => r.id)).size !== 702) throw Error('Matrix incomplete');
const done = new Set(
  fs.existsSync(filename)
    ? fs
        .readFileSync(filename, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line).id)
    : [],
);
const target = familiesOnly
  ? cases.filter((r) => r.site === 'rectangle' && r.n === 4 && r.seed === 1 && !r.guided)
  : process.argv.includes('--full')
    ? cases
    : cases.slice(0, 4);
const captures = path.join(out, 'models-' + hash.slice(0, 16));
if (familiesOnly) {
  fs.mkdirSync(captures, { recursive: true });
  console.log('Captures', captures);
}
const checkpoint = () =>
  fs.writeFileSync(
    filename + '.remaining.json',
    JSON.stringify(
      (familiesOnly ? target : cases).filter((c) => !done.has(c.id)).map((c) => c.id),
      null,
      2,
    ),
  );
checkpoint();
// Always execute every primary request. Reuse only successful, deterministic
// secondary evaluations of the same brief, path and candidate seed within
// this run. Keep signatures only, never entire building payloads.
const memo = new Map();
for (const row of target) {
  if (done.has(row.id)) continue;
  const { shape, site, n, seed, guided } = row;
  const start = performance.now(),
    signatures = [],
    trials = [],
    strict = [],
    legacy = [];
  const outerMm = sites[site];
  const units = Array.from({ length: n }, (_, i) => ({
    ...base.units[i < Math.ceil(n / 2) ? 0 : 2],
    unitIndex: i + 1,
  }));
  const config = {
    ...base,
    buildingShape: shape,
    buildingMassingShape: mapBuildingShapeToMassingShape(shape),
    ...(shape === 'curved_arc' ? { crescentVersion: 1 } : {}),
    flatsPerFloor: n,
    units,
    aiPrompt: 'Balanced residential plan. Keep the selected shape, flat mix, setbacks and parking.',
    parcel: {
      outerMm,
      units: 'mm',
      edges: outerMm.map((_, i) => ({
        start: i,
        end: (i + 1) % outerMm.length,
        role: i === 0 ? 'primaryRoad' : 'other',
        roadWidthMm: i === 0 ? 12000 : null,
        setbackMm: i === 0 ? 3000 : 2000,
      })),
    },
    regulatoryContext: {
      ...base.regulatoryContext,
      plotAreaSqm: { rectangle: 3000, skew: 2850, concave: 2600 }[site],
    },
  };
  const strategies = layoutStrategies({ ...config, generationSeed: seed });
  function evaluate(sig, quality) {
    const strictPairs = strict.map((previous) => changed(previous.dwellings, sig.dwellings));
    const qualifies =
      strict.length < 4 &&
      qualifyLayouts(
        sig.dwellings,
        strict.map((s) => s.dwellings),
        shape,
        quality,
      );
    const passesLegacy =
      legacy.length < 4 && legacy.every((previous) => compareDesigns(previous, sig).distinct);
    if (qualifies) strict.push(sig);
    if (passesLegacy) legacy.push(sig);
    const pairs = signatures.map((previous) => {
      const metrics = compareDesigns(previous, sig);
      const homesChanged = changed(previous.dwellings, sig.dwellings);
      return {
        ...metrics,
        legacyDistinct: metrics.distinct,
        homesChanged,
        distinct: interior ? homesChanged >= Math.min(2, n) : metrics.distinct,
      };
    });
    return { pairs, strictPairs, qualifies, passesLegacy };
  }
  let calls = 0,
    firstMs = null;
  const gemini = guided ? new GeminiProvider({ apiKey: 'offline-test', model: 'controlled' }) : null;
  if (gemini)
    gemini.complete = async (req) => {
      calls++;
      const { programs, suggestedFlatsPerWing } = JSON.parse(req.userPrompt);
      return {
        content: '',
        model: 'controlled',
        latencyMs: 0,
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        parsed: {
          wingLayoutStrategy: {
            depthM: 12,
            lengthM: 15,
            courtClearanceM: 3,
            flatsPerWing: suggestedFlatsPerWing,
          },
          unitRoomBudgets: programs.map(() => ({
            living: 25,
            masterBedroom: 16,
            bedroom: 13,
            kitchen: 10,
            utility: 4,
            bathroom: 4,
            balcony: 6,
          })),
          ventilationAndOrientationPlan: {
            livingAspect: 'dual_aspect',
            ots: 'compact_ots',
            balcony: 'straight',
          },
          designNotes: 'Use two exterior aspects.',
        },
      };
    };
  for (
    let i = 0;
    i < (familiesOnly || process.argv.includes('--quick') ? 1 : 6) && signatures.length < 4;
    i++
  ) {
    const strategy = interior ? strategies[i] : undefined;
    if (interior && !strategy) break;
    const decisions = strategy ? { interiorAccess: accessDecision(strategy.proposal) } : {};
    const s = strategy?.proposal.seed ?? seed + i,
      t = performance.now();
    try {
      const key = JSON.stringify([shape, site, n, guided, s, decisions]);
      const hit = i > 0 ? memo.get(key) : null;
      if (hit) {
        const evaluated = evaluate(hit.sig, hit.trial.quality);
        const different = interior ? evaluated.qualifies : evaluated.passesLegacy;
        if (different) {
          signatures.push(hit.sig);
          firstMs ??= performance.now() - start;
        }
        trials.push({
          ...hit.trial,
          ...evaluated,
          reason: different ? null : 'DUPLICATE',
          cacheHit: true,
          ms: performance.now() - t,
        });
        continue;
      }
      const { status, json: j } = await handleProjectGeneration(
        { config: { ...config, ...decisions, generationSeed: s }, seed: s },
        { gemini },
      );
      const b = j.building;
      if (familiesOnly)
        fs.writeFileSync(
          path.join(captures, shape + '-' + seed + '.json'),
          JSON.stringify({
            shape,
            model: b,
            quality: j.qualityScore,
            err: j.error,
            area: j.areaAssessment?.status,
            reg: j.regulatoryStatus,
          }),
        );
      let reason =
        status === 200 && b
          ? previewRejection(
              config,
              b,
              j.validationReport?.isValid === true &&
                j.validationReport?.geometryHealthy === true &&
                j.regulatoryStatus !== 'VIOLATION',
            )
          : (j.error?.code ?? 'INVALID_RESPONSE');
      const vertical = b ? evaluateVerticalOpeningContinuity(b) : null;
      if (!reason && !vertical?.verified) reason = 'VERTICAL_' + vertical?.status;
      let evaluated = { pairs: [] };
      if (!reason) {
        const sig = designSignature(b);
        evaluated = evaluate(sig, b.qualityScore?.totalScore ?? 0);
        if (interior ? evaluated.qualifies : evaluated.passesLegacy) {
          signatures.push(sig);
          firstMs ??= performance.now() - start;
        } else reason = 'DUPLICATE';
      }
      trials.push({
        seed: s,
        status,
        reason,
        strategy: strategy?.key,
        ...evaluated,
        vertical: vertical?.status,
        warnings: j.validationReport?.warnings?.length,
        providerUsed: j.aiGuided,
        actualShapes: b
          ? [...new Set(b.floors.filter((f) => f.apartmentUnits?.length).map((f) => f.buildingShape))]
          : [],
        quality: j.qualityScore?.totalScore,
        geometryHash: j.validationReport?.geometryHash,
        area: j.areaAssessment?.status,
        regulatory: j.regulatoryStatus,
        ms: performance.now() - t,
      });
      if (i > 0 && (!reason || reason === 'DUPLICATE'))
        memo.set(key, { sig: designSignature(b), trial: trials.at(-1) });
      if (status === 400 || j.error?.state === 'PROVEN_INFEASIBLE') break;
    } catch (error) {
      trials.push({ seed: s, reason: 'EXCEPTION', message: error.message });
    }
  }
  const result = {
    ...row,
    hash,
    trials,
    calls,
    firstMs,
    totalMs: performance.now() - start,
    qualified: signatures.length,
    interior,
    strictQualified: strict.length,
    legacyQualified: legacy.length,
    peakRssKiB: process.resourceUsage().maxRSS,
  };
  fs.appendFileSync(filename, JSON.stringify(result) + '\n');
  done.add(row.id);
  checkpoint();
  console.log(
    'FINISHED',
    row.id,
    signatures.length,
    trials.map((t) => t.reason ?? 'candidate'),
  );
}
