// From the repository root with a built review frontend. No existing server,
// project directory, credentials or external provider are used for this test.
const { chromium } = require('../packages/frontend/node_modules/playwright');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { createHash } = require('node:crypto');
const app = path.resolve(process.argv[2] || 'packages/frontend/dist');
const test = process.argv[3] || 'all';
if (!['all', 'site', 'arc'].includes(test) || !fs.existsSync(path.join(app, 'index.html')))
  throw Error('Pass a review-enabled Vite output directory and optionally site or arc.');
const dir = fs.mkdtempSync(path.resolve('../argon4-test-'));
console.log('Isolated review files', dir);
const checkPage = (page) =>
  page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue();
    return route.abort();
  });
let origin;
async function runSite() {
  const errors = [];
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1512, height: 1000 } });
    const snap = async (name) => {
      await page.screenshot({ path: dir + '/' + name + '.png' });
      console.log(name, (await page.locator('body').innerText()).slice(-700));
    };
    page.on('pageerror', (e) => errors.push(e.message));
    await checkPage(page);
    await page.addInitScript(() => {
      if (!localStorage.getItem('seeded')) {
        localStorage.setItem(
          'argon_studio_store_wizard_v1',
          JSON.stringify({
            projectName: 'Native Arc Test',
            developmentType: 'gated_society',
            plotWidthM: 210,
            plotDepthM: 170,
            buildingShape: 'curved_arc',
            buildingShapeExplicit: true,
            floorsCount: 6,
            parkingConfig: { systemType: 'standard_stilt', includeRotaryTower: true, basementLevels: 0 },
          }),
        );
        localStorage.setItem('seeded', '1');
      }
    });

    await page.goto(origin + '/projects/new');
    await page.waitForTimeout(2000);
    if (await page.getByText(/Use Demo Credentials/).count()) {
      await page
        .getByText(/Use Demo Credentials/)
        .first()
        .click();
      await page.waitForTimeout(2200);
      await page.goto(origin + '/projects/new');
      await page.waitForTimeout(1300);
    }
    await page
      .getByText(/Continue to Step/i)
      .first()
      .click();
    const study = page
      .locator('section')
      .filter({ has: page.getByText('Society massing study', { exact: true }) })
      .last();
    await study.getByLabel('Number of buildings').selectOption('3', { timeout: 7000 });
    for (const [id, shape] of [
      ['A', 'rectangular'],
      ['B', 'h_shape'],
      ['C', 'curved_arc'],
    ])
      await study.getByLabel('Shape ' + id, { exact: true }).selectOption(shape);
    const input = study.getByLabel('B offsetXmm', { exact: true });
    await input.fill('0.5');
    await study.getByText('Undo study').click();
    if ((await input.inputValue()) !== '0') throw Error('undo failed');
    await study.getByText('Redo study').click();
    if ((await input.inputValue()) !== '0.5') throw Error('redo failed');
    const lock = study.getByLabel('Lock building B');
    await lock.check();
    if (!(await input.isDisabled()) || !(await study.getByLabel('Number of buildings').isDisabled()))
      throw Error('unlocked');
    await lock.uncheck();
    const drives = study.getByLabel('Driveways');
    const count = await study.locator('polyline').count();
    await drives.uncheck();
    if (count !== 6 || (await study.locator('polyline').count()) !== 3) throw Error('layer count ' + count);
    await drives.check();
    console.log('edit, undo/redo, lock and layers OK');
    await study.getByText('Estimate with A', { exact: true }).click();
    if ((await study.getByLabel('Number of buildings').inputValue()) !== '3') throw Error('changed count');
    const carCount = study.getByLabel(/Surface car target/);
    await carCount.fill('501');
    if (await study.getByText('Save study locally').isEnabled())
      throw Error('accepted target beyond study limit');
    await carCount.fill('18');
    const bays = study.locator('polygon[data-bay]');
    if ((await bays.count()) !== 18) throw Error('expected 18 on this site, saw ' + (await bays.count()));
    await study.getByText('Save study locally').click();
    await study.getByText(/Saved in this wizard/).waitFor({ timeout: 6000 });
    await input.fill('350');
    await study.getByText(/Unsaved edits/).waitFor({ timeout: 4000 });
    if (await study.getByText('Save study locally').isEnabled()) throw Error('accepted offsite tower');
    await study.getByText('Restore saved study').click();
    if ((await input.inputValue()) !== '0.5') throw Error('lost tower offset');
    await page.reload();
    await page.waitForTimeout(2000);
    if (!(await study.isVisible()))
      await page
        .getByText(/Continue to Step/i)
        .first()
        .click();
    await study.getByText(/Saved in this wizard/).waitFor({ timeout: 7000 });
    const download = page.waitForEvent('download', { timeout: 10000 });
    await study.getByText('Export saved JSON').click();
    const studyPath = dir + '/site-snapshot.json';
    await (await download).saveAs(studyPath);
    const exported = JSON.parse(fs.readFileSync(studyPath));
    if (
      exported.surfaceParking?.bays.length !== 18 ||
      exported.surfaceParking.status !== 'NOT_VERIFIED' ||
      (await bays.count()) !== 18
    )
      throw Error('parking export/reload mismatch');
    console.log(
      'surface bay reload + export',
      exported.surfaceParking.bays.length,
      exported.surfaceParking.status,
    );
    await study
      .locator('svg')
      .last()
      .screenshot({ path: dir + '/site-bays.png' });
    if (
      exported.plan.homes !== 72 ||
      exported.plan.routes.length !== 6 ||
      exported.programme[1].offsetXmm !== 500
    )
      throw Error('study mismatch');
    console.log(
      'SOCIETY edited, blocked, restored, reloaded, exported',
      exported.plan.homes,
      exported.plan.routes.length,
    );
    await study.screenshot({ path: dir + '/society.png' });
    console.log('study', (await study.innerText()).slice(-420));
    await page.getByText('Back', { exact: true }).last().click({ timeout: 7000 });
    await page.getByTestId('open-plot-editor').click({ timeout: 7000 });
    const modal = page.getByTestId('plot-editor-modal');
    await page.getByTestId('plot-tab-import').click();
    await modal.getByText('geojson', { exact: true }).click();
    const ring = [
      [73.85, 18.52],
      [73.852, 18.52],
      [73.852, 18.521],
      [73.851, 18.521],
      [73.851, 18.5216],
      [73.85, 18.5216],
      [73.85, 18.52],
    ];
    const hole = [
      [73.8502, 18.5202],
      [73.8502, 18.5205],
      [73.8504, 18.5205],
      [73.8504, 18.5202],
      [73.8502, 18.5202],
    ];
    await modal.locator('textarea').fill(JSON.stringify({ type: 'Polygon', coordinates: [ring, hole] }));
    await modal.getByText('Parse Offline').click();
    await modal.locator('select:has(option[value="primaryRoad"])').first().selectOption('primaryRoad');
    const check = modal.getByLabel(/confirm the frontage/);
    await check.check();
    const apply = page.getByTestId('plot-editor-apply');
    console.log('ready', await apply.isEnabled(), (await modal.innerText()).slice(-480));
    await snap('survey');
    await modal.locator('textarea').fill('{invalid');
    await modal.getByText('Parse Offline').click();
    await check.uncheck();
    await check.check();
    if (await apply.isEnabled()) throw Error('stale import accepted');
    await modal.getByText('Discard pending import').click({ timeout: 5000 });
    await apply.click({ timeout: 5000 });
    const read = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('argon_studio_store_wizard_v1')).parcel);
    await page.waitForTimeout(600);
    const p = await read();
    await page.reload();
    await page.waitForTimeout(1800);
    assert.equal(p.outerMm.length, 6);
    assert.equal(p.holeRingsMm.length, 1);
    assert.equal(p.surveyCoordinates?.mode, 'geographic');
    assert.deepEqual(await read(), p);
    console.log(
      'import',
      p.outerMm.length,
      p.holeRingsMm.length,
      p.surveyCoordinates?.mode,
      'reloaded',
      JSON.stringify(p) === JSON.stringify(await read()),
    );

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
async function runArc() {
  const errors = [];
  let state;
  const previews = [];
  const browser = await chromium.launch({ headless: true });
  try {
    let page = await browser.newPage({ viewport: { width: 1400, height: 960 } });
    const snap = async (name) => {
      await page.screenshot({ path: dir + '/' + name + '.png' });
      console.log(name, (await page.locator('body').innerText()).slice(-700));
    };
    page.on('pageerror', (e) => errors.push(e.message));
    await checkPage(page);
    // Apply immediately navigates to Studio. Capture the unmodified server
    // response before the browser can discard its body on navigation.
    await page.route(origin + '/api/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (!/canonical|generate|batches/.test(url.pathname)) return route.fallback();
      try {
        const response = await route.fetch({ maxRedirects: 0, timeout: 180000 });
        try {
          const b = await response.json();
          console.log(request.method(), url.pathname, response.status());
          console.log('batch', b.error?.code, b.reason, b.options?.length);
          if (b.candidate) previews.push(b.candidate);
          if (b.inputHash) state = b;
          fs.writeFileSync(dir + '/web-' + request.method() + '-' + Date.now() + '.json', JSON.stringify(b));
        } finally {
          await route.fulfill({ response });
          await response.dispose();
        }
      } catch (error) {
        errors.push(url.pathname + ' ' + error.message);
        await route.abort().catch(() => {});
      }
    });
    await page.addInitScript(() => {
      if (!localStorage.getItem('seeded')) {
        localStorage.setItem(
          'argon_studio_store_wizard_v1',
          JSON.stringify({
            projectName: 'Native Arc Test',
            plotWidthM: 60,
            plotDepthM: 50,
            buildingShape: 'curved_arc',
            buildingShapeExplicit: true,
            floorsCount: 6,
            parkingConfig: { systemType: 'standard_stilt', includeRotaryTower: true, basementLevels: 0 },
          }),
        );
        localStorage.setItem('seeded', '1');
      }
    });

    await page.goto(origin + '/projects/new');
    await page.waitForTimeout(2000);
    if (await page.getByText(/Use Demo Credentials/).count()) {
      await page
        .getByText(/Use Demo Credentials/)
        .first()
        .click();
      await page.waitForTimeout(2200);
      await page.goto(origin + '/projects/new');
      await page.waitForTimeout(1300);
    }
    await snap('step-1');
    for (let i = 2; i <= 4; i++) {
      await page
        .getByText(/Continue to Step/i)
        .first()
        .click({ timeout: 7000 });
      await page.waitForTimeout(350);
    }
    await snap('step-4');
    await page
      .getByText(/Generate Architectural Project/i)
      .last()
      .click({ timeout: 7000 });
    const use = page.getByText('Use this plan', { exact: true });
    await use.nth(3).waitFor({ timeout: 480000 });
    await page.waitForTimeout(500);
    await snap('plans');
    const totals = page.getByText(/Floor total/);
    if ((await totals.count()) !== 4) throw Error('missing floor totals');
    await page.getByText('Room spans', { exact: true }).click();
    await page.getByText('Enlarge', { exact: true }).nth(2).click();
    if ((await use.count()) !== 1) throw Error('focus');
    const zoom = page.getByRole('slider');
    await zoom.focus();
    await zoom.press('End');
    await page.waitForTimeout(250);
    const svg = page.locator('[role=dialog] svg[aria-label]').last();
    const parent = svg.locator('..');
    await parent.scrollIntoViewIfNeeded();
    const rect = await parent.boundingBox();
    await page.mouse.move(rect.x + 500, rect.y + 230);
    await page.mouse.down();
    await page.mouse.move(rect.x + 280, rect.y + 90, { steps: 6 });
    await page.mouse.up();
    const delta = await parent.evaluate((e) => [e.scrollLeft, e.scrollTop]);
    console.log('pan', delta);
    if (!delta.every((x) => x > 10)) throw Error('pan failed');
    await zoom.press('Home');
    await snap('enlarged');
    await page.getByText('Compare all', { exact: true }).click();
    await page.getByText('Room spans', { exact: true }).click();
    await page.getByText('Pin', { exact: true }).nth(2).click();
    if ((await page.getByText('Unpin', { exact: true }).count()) !== 1) throw Error('pin failed');
    await page.getByLabel('Floor', { exact: true }).selectOption('0');
    await snap('stilt');
    await page.getByLabel('Floor', { exact: true }).selectOption('1');
    console.log('totals focus pin floor verified');
    const originalHashes = state.options.map((o) => o.hash);
    const wait = page.waitForResponse((r) => r.url().endsWith('/replace'), { timeout: 20000 });
    await page.getByText('Replace unpinned', { exact: true }).click();
    const replacing = await (await wait).json();
    if (JSON.stringify(originalHashes) !== JSON.stringify(replacing.options.map((o) => o.hash)))
      throw Error('replacement deleted previews');
    await page.waitForFunction(() => document.body.innerText.includes('still selectable'), undefined, {
      timeout: 650000,
    });
    if (
      (await use.count()) !== 4 ||
      JSON.stringify(originalHashes) !== JSON.stringify(state.options.map((o) => o.hash))
    )
      throw Error('duplicate replaced original');
    console.log('retained all originals', state.attempts);
    await snap('retained');
    await page.setViewportSize({ width: 390, height: 850 });
    await page.waitForTimeout(500);
    await snap('mobile');
    await page.setViewportSize({ width: 1400, height: 960 });
    assert.equal(new URL(page.url()).origin, origin);
    const batch = origin + '/api/projects/generation-batches/' + state.id;
    const base = origin + '/api/projects/' + state.projectId;
    const params = {
      candidateId: previews[2].id,
      hash: previews[2].hash,
      projectId: state.projectId,
      inputHash: state.inputHash,
      expectedBaseRevision: 0,
    };
    assert.equal((await page.request.get(base + '/canonical')).status(), 404);
    assert.equal(previews.length, 4);
    console.log(
      'before selection',
      (await page.request.get(base + '/canonical')).status(),
      'preview count',
      previews.length,
    );
    for (const patch of [
      { inputHash: 'stale' },
      { candidateId: 'other' },
      { hash: 'bad' },
      { expectedBaseRevision: 1 },
    ]) {
      const r = await page.request.post(batch + '/apply', { data: { ...params, ...patch } });
      console.log('negative', Object.keys(patch)[0], r.status());
      if (r.status() !== 409) throw Error('invalid apply');
    }
    await use.nth(2).click();
    await page.waitForURL('**/studio?**', { timeout: 80000 });
    await page.waitForTimeout(3500);
    await snap('applied');
    const r = await page.request.get(base + '/canonical');
    const saved = await r.json();
    assert.equal(saved.revision, 1);
    assert.equal(saved.geometryHash, params.hash);
    assert.deepEqual(saved.building.floors, previews[2].building.floors);
    console.log(
      'identity',
      saved.revision,
      saved.geometryHash,
      params.hash === saved.geometryHash,
      JSON.stringify(previews[2].building.floors) === JSON.stringify(saved.building.floors),
      saved.building.metadata.generationBrief.generationSeed,
    );
    const replays = await Promise.all(
      [1, 2].map(() => page.request.post(batch + '/apply', { data: params })),
    );
    for (const x of replays) {
      assert.equal(x.status(), 200);
      assert.equal((await x.json()).idempotentReplay, true);
    }
    console.log(
      'revision after retry',
      (await (await page.request.get(base + '/canonical')).json()).revision,
    );
    const ifc = await page.request.get(base + '/bim/export.ifc', { timeout: 60000 });
    const bytes = await ifc.body();
    console.log(
      'ifc',
      ifc.status(),
      ifc.headers()['content-type'],
      bytes.length,
      bytes.toString('utf8', 0, 60),
    );
    if (bytes.toString('utf8', 0, 9) === 'ISO-10303') fs.writeFileSync(dir + '/arc.ifc', bytes);
    assert.equal(ifc.status(), 422);
    assert.ok(bytes.toString().includes('STRUCTURAL_DESIGN_DEFERRED'));
    console.log(
      'deferred_guard',
      ifc.status() === 422 && bytes.toString().includes('STRUCTURAL_DESIGN_DEFERRED'),
    );
    for (const format of ['dxf', 'pdf']) {
      const res = await page.request.post(origin + '/api/v1/export/' + format, {
        data: { building: saved.building, options: { revision: '01' } },
        timeout: 60000,
      });
      const body = await res.body();
      console.log('export', format, res.status(), body.length, body.toString('ascii', 0, 20));
      assert.ok(res.ok());
      fs.writeFileSync(dir + '/arc.' + format, body);
    }
    const url = page.url();
    await page.close();
    page = await browser.newPage({ viewport: { width: 1400, height: 960 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await checkPage(page);
    await page.goto(origin + '/projects/new');
    await page
      .getByText(/Use Demo Credentials/)
      .first()
      .click({ timeout: 12000 });
    await page.waitForTimeout(1500);
    assert.equal((await page.request.get(batch)).status(), 404);
    const cold = page.waitForResponse(
      (r) => r.url().includes('/canonical') && r.request().method() === 'GET',
      { timeout: 40000 },
    );
    await page.goto(url);
    const reopened = await (await cold).json();
    assert.equal(reopened.revision, 1);
    assert.equal(reopened.geometryHash, params.hash);
    assert.deepEqual(reopened.building.floors, previews[2].building.floors);
    fs.writeFileSync(path.join(dir, 'reopened.json'), JSON.stringify(reopened));
    console.log(
      'cold',
      reopened.revision,
      reopened.geometryHash === params.hash,
      JSON.stringify(reopened.building.floors) === JSON.stringify(previews[2].building.floors),
    );
    await page.waitForTimeout(4000);
    await snap('reload');
    for (const tab of ['CAD', '3D Building']) {
      await page.getByText(tab, { exact: true }).first().click({ timeout: 30000 });
      await page.waitForTimeout(8000);
      await snap(tab);
    }

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
async function checkExports() {
  const file = 'reopened.json';
  const rev = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  console.log('saved', file, rev.revision, rev.geometryHash, rev.building.floors[1].buildingShape);

  for (const format of ['dxf', 'pdf', 'glb']) {
    const r = await fetch(origin + '/api/v1/export/' + format, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        building: rev.building,
        options: {
          revision: '01',
          exportScope: 'complete_project',
          includeSite: true,
          includeTitleBlock: true,
        },
      }),
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    const out = path.join(dir, 'stack.' + format);
    console.log(format, r.status, bytes.length);
    if (!r.ok) {
      console.log(bytes.toString('utf8', 0, 220));
      throw Error('Failed ' + format + ' export');
    }
    if (format === 'pdf') assert.equal(bytes.toString('ascii', 0, 5), '%PDF-');
    fs.writeFileSync(out, bytes);
    if (format === 'glb') {
      const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
      assert.ok(doc.meshes.length > 0);
      assert.ok(!doc.nodes.some((n) => /beam|column/i.test(n.name ?? '')));
      console.log(
        'glb',
        doc.nodes.length,
        doc.meshes.length,
        doc.nodes.filter((n) => /beam|column/i.test(n.name ?? '')).length,
      );
    }
    if (format === 'dxf') {
      const test = spawnSync(process.execPath, ['scripts/argon4-read-dxf.mjs', path.join(dir, file), out], {
        encoding: 'utf8',
      });
      fs.writeFileSync(out + '.log', test.stdout + test.stderr);
      console.log('DXF', test.status, test.stdout.match(/"pass": true/g)?.length);
      if (test.status !== 0 || test.stdout.match(/"pass": true/g)?.length !== rev.building.floors.length)
        process.exitCode = 1;
    }
  }
}
async function run() {
  const r = dir,
    p = path;
  const server = require('node:net').createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  origin = 'http://127.0.0.1:' + port;
  await new Promise((resolve) => server.close(resolve));
  const staticRoot = p.join(r, 'packages/frontend');
  fs.mkdirSync(staticRoot, { recursive: true });
  if (!fs.existsSync(p.join(staticRoot, 'dist'))) fs.symlinkSync(app, p.join(staticRoot, 'dist'), 'junction');
  for (const studio of ['cad-studio', 'pascal-studio']) {
    const dist = p.join(r, 'packages', studio, 'dist');
    fs.mkdirSync(p.dirname(dist), { recursive: true });
    if (!fs.existsSync(dist)) fs.symlinkSync(p.resolve('packages', studio, 'dist'), dist, 'junction');
  }
  require(process.cwd() + '/node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild').buildSync({
    entryPoints: ['packages/backend/src/server.ts'],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node22',
    keepNames: true,
    external: ['*?url', 'esbuild-wasm', '@resvg/resvg-js', '*.node'],
    define: { 'import.meta.url': '__importMetaUrl' },
    banner: { js: "var __importMetaUrl=require('node:url').pathToFileURL(__filename).href;" },
    outfile: p.join(r, 'server.cjs'),
    logLevel: 'error',
  });
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => /^(SystemRoot|PATH|TEMP|TMP|COMSPEC|WINDIR)$/i.test(k)),
  );
  Object.assign(env, {
    PORT: String(port),
    ARGON_PLAN_BATCH: '1',
    BACKEND_HOST: '127.0.0.1',
    DATABASE_PROVIDER: 'local',
    STORAGE_PROVIDER: 'local',
    LOCAL_OUTPUT_DIR: r + '/out',
  });
  const pnpm = p.resolve('node_modules/.pnpm');
  const resvg = fs.readdirSync(pnpm).find((n) => n.startsWith('@resvg+resvg-js@'));
  env.NODE_PATH = [
    p.resolve('packages/backend/node_modules'),
    ...(resvg ? [p.join(pnpm, resvg, 'node_modules')] : []),
  ].join(p.delimiter);
  const child = require('child_process').spawn(process.execPath, ['server.cjs'], {
    cwd: r,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const log = fs.createWriteStream(p.join(dir, 'server.log'));
  let ready = false;
  child.stdout.on('data', (s) => {
    log.write(s);
    if (String(s).includes('listening on port ' + port)) ready = true;
  });
  child.stderr.pipe(log, { end: false });
  try {
    for (let attempt = 0; !ready && child.exitCode === null && attempt < 240; attempt++) await sleep(250);
    if (!ready || child.exitCode !== null) throw Error('Local server startup failed. See server.log');
    const served = await fetch(origin + '/projects/new');
    assert.equal(served.status, 200);
    assert.equal((await served.text()).trim(), fs.readFileSync(p.join(app, 'index.html'), 'utf8').trim());
    const digest = (filename) => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
    console.log('server', digest(p.join(dir, 'server.cjs')), 'frontend', digest(p.join(app, 'index.html')));
    if (test !== 'arc') await runSite();
    if (test !== 'site') {
      await runArc();
      await checkExports();
    }
  } finally {
    if (child.exitCode === null) child.kill();
    log.end();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
