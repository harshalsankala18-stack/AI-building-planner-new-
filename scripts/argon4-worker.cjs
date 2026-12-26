// Run after the family capture audit. Exercise the built file:// worker with networking off.
// Arguments: model directory, built frontend directory, output directory.
const fs = require('node:fs'),
  p = require('node:path'),
  { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { chromium } = require('../packages/frontend/node_modules/playwright');

const config = JSON.parse(
  fs.readFileSync('docs/architecture/arc-v1.json', 'utf8').replace(/^\uFEFF/, ''),
).config;
const [dir, app, root] = process.argv.slice(2).map((s) => p.resolve(s));
fs.mkdirSync(root, { recursive: true });
const local = fs.mkdtempSync(p.join(root, 'worker-'));
const html = p.join(local, 'test.html');
fs.writeFileSync(html, '<!doctype html><title>Local planning worker replay</title>');
const assets = p.join(app, 'assets');
const workers = fs
  .readdirSync(assets)
  .filter((f) => f.startsWith('argon-planning.worker-') && f.endsWith('.js'));
if (workers.length !== 1) throw Error('Choose a clean production build with exactly one planning worker');
const file = workers[0];
fs.copyFileSync(p.join(assets, file), p.join(local, file));
const esbuild = require('../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild');
esbuild.buildSync({
  entryPoints: ['packages/core/src/index.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile: p.join(local, 'core.cjs'),
  logLevel: 'error',
});
const { mapBuildingShapeToMassingShape } = require(p.join(local, 'core.cjs'));
const data = require(p.join(dir, 'checks.json'));
if (data.summaries.length !== 13) throw Error('Expected 13 family captures');
const sha = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const same = (a, b) => sha(a) === sha(b);
const metrics = (b) => {
  const floors = b.floors.filter((f) => f.apartmentUnits?.length);
  return {
    site: b.site?.parcel?.siteGeometryHash,
    stilt: sha(
      b.floors
        .filter((f) => f.floorUse === 'STILT_PARKING')
        .map((f) => f.rooms.map((r) => [r.id, r.boundary.points])),
    ),
    stairs: sha(b.floors.map((f) => f.canonicalStaircases)),
    doors: sha(
      floors.map((f) => f.doors.map((d) => [d.wallId, d.position, d.width, d.height, d.connectsRooms])),
    ),
    walls: sha(
      floors.map((f) =>
        f.walls.map((w) => [
          w.id,
          w.roomIds,
          w.startPoint,
          w.endPoint,
          w.thickness,
          w.wallUse,
          w.boundaryRole,
          w.heightMm,
        ]),
      ),
    ),
    outline: sha(floors.map((f) => f.boundary.points)),
    family: [...new Set(floors.map((f) => f.buildingShape))],
    rows: b.metadata.areaAssessment.rows.map((r) => r.measuredMm2),
    rooms: sha(floors.map((f) => f.rooms.map((r) => [r.id, r.boundary.points]))),
    items: sha(
      floors.map((f) => f.furniture.map((i) => [i.id, i.xMm, i.yMm, i.widthMm, i.depthMm, i.rotationDeg])),
    ),
    windows: sha(
      floors.map((f) => f.windows.map((w) => [w.id, w.wallId, w.widthMm, w.heightMm, w.offsetMm])),
    ),
    members: floors.reduce((n, f) => n + (f.columns?.length || 0) + (f.beams?.length || 0), 0),
  };
};
(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--allow-file-access-from-files'] });
  try {
    const page = await browser.newPage();
    await page.context().setOffline(true);
    await page.goto(pathToFileURL(html).href);
    const run = (c) =>
      page.evaluate(
        ({ file, c }) =>
          new Promise((resolve) => {
            const w = new Worker(file, { type: 'module' });
            const timer = setTimeout(() => end({ error: 'timeout' }), 140000);
            function end(x) {
              clearTimeout(timer);
              w.terminate();
              resolve(x);
            }
            w.onerror = (e) => end({ error: e.message || 'Worker failed' });
            w.onmessage = ({ data: d }) => {
              if (d.type === 'progress') return;
              if (!d.result?.building) {
                end({
                  error: String(d.message).slice(0, 240),
                  hasPlan: !!(d.outcome?.building || d.diagnostic),
                });
                return;
              }
              end({ model: d.result.building });
            };
            w.postMessage(c);
          }),
        { file, c },
      );
    const summary = [];
    const extra = process.env.ARGON_THREE_MODELS;
    const tests = data.summaries.map(({ shape }) => ({
      shape,
      n: 4,
      source: p.join(dir, shape + '-1.json'),
    }));
    if (extra)
      for (const shape of ['curved_arc', 'rectangular'])
        tests.unshift({ shape, n: 3, source: p.join(extra, shape + '-3-1.json') });
    // Optional separate survey replay, comparing the real browser request
    // and accepted choice with the network-disabled production worker.
    if (process.env.ARGON_SURVEY) {
      for (const shape of ['curved_arc', 'rectangular']) {
        const root = p.join(process.env.ARGON_SURVEY, shape);
        const expected = JSON.parse(fs.readFileSync(root + '-1.json', 'utf8'));
        const { config } = JSON.parse(fs.readFileSync(root + '-request.json', 'utf8'));
        const { model, error } = await run({
          ...config,
          projectId: expected.building.projectId,
          generationSeed: expected.seed,
          interiorAccess: expected.building.metadata.generationBrief.interiorAccess,
        });
        const row = { shape, n: 4, error, survey: true, verified: false };
        if (model) {
          const actual = metrics(model),
            reference = metrics(expected.building);
          for (const key in reference) row[key] = same(reference[key], actual[key]);
          row.verified =
            !!actual.site &&
            actual.rows.length === 24 &&
            same(actual.family, [shape]) &&
            actual.members === 0;
          fs.writeFileSync(
            p.join(local, shape + '-survey.json'),
            JSON.stringify({ actual, expected: reference }),
          );
        }
        if (!model || error || Object.values(row).includes(false)) process.exitCode = 1;
        console.log(JSON.stringify(row));
        summary.push(row);
        fs.writeFileSync(p.join(local, 'summary.json'), JSON.stringify({ file, dir, summary }, null, 2));
      }
    }
    for (const { shape, n, source } of tests) {
      const c = {
        ...config,
        buildingShape: shape,
        buildingMassingShape: mapBuildingShapeToMassingShape(shape),
        generationSeed: 1,
        aiPrompt: 'Balanced residential plan. Keep the selected shape, flat mix, setbacks and parking.',
        ...(shape === 'curved_arc' ? { crescentVersion: 1 } : {}),
      };
      const outerMm = [
        [0, 0],
        [60000, 0],
        [60000, 50000],
        [0, 50000],
      ];
      c.parcel = {
        outerMm,
        units: 'mm',
        edges: outerMm.map((_, i) => ({
          start: i,
          end: (i + 1) % 4,
          role: i === 0 ? 'primaryRoad' : 'other',
          roadWidthMm: i === 0 ? 12000 : null,
          setbackMm: i === 0 ? 3000 : 2000,
        })),
      };
      c.flatsPerFloor = n;
      c.units = (n === 3 ? [0, 0, 2] : [0, 0, 2, 2]).map((j, i) => ({
        ...config.units[j],
        unitIndex: i + 1,
      }));
      if (!summary.some((row) => !row.survey)) {
        const bad = await run({ ...c, plotWidthMm: 70000 });
        if (!bad.error || bad.hasPlan !== false || !/width/i.test(bad.error))
          throw Error('Conflicting survey width was not rejected as expected: ' + bad.error);
        console.log('Survey conflict refused', bad.error);
      }
      const { model, error } = await run(c);
      const f = JSON.parse(fs.readFileSync(source, 'utf8')).model;
      const row = { shape, n, error };
      if (model) {
        const actual = metrics(model),
          expected = metrics(f);
        row.verified =
          !!actual.site &&
          actual.rows.length === 6 * n &&
          same(actual.family, [shape]) &&
          actual.members === 0;
        for (const key in expected) row[key] = same(expected[key], actual[key]);
        fs.writeFileSync(p.join(local, shape + '-' + n + '.json'), JSON.stringify({ actual, expected }));
      }
      if (!model || error || !row.verified || Object.values(row).includes(false)) process.exitCode = 1;
      console.log(JSON.stringify(row));
      summary.push(row);
      fs.writeFileSync(p.join(local, 'summary.json'), JSON.stringify({ file, dir, summary }, null, 2));
    }
  } finally {
    await browser.close();
  }
})();
