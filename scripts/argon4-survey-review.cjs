const { chromium } = require('../packages/frontend/node_modules/playwright');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const [origin, dir, mode = 'before'] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('isolated loopback only');
fs.mkdirSync(dir, { recursive: true });
const wide = process.env.TEST_WIDE === '1';
if (wide && mode !== 'apply') throw Error('wide fixture only supports apply');
const road = wide ? 0 : 2;
const points = wide ? [[0,0], [60000,0], [60000,50000], [0,50000]] : [
  [0, 0],
  [40000, 0],
  [40000, 40000],
  [0, 40000],
  [-9500, 38500],
  [-7000, -500],
];
const parcel = {
  version: 'B14-1',
  units: 'mm',
  source: 'manual',
  northVectorXY: { x: 0, y: 1 },
  outerMm: points.map(([x, y]) => ({ x, y })),
  edges: points.map((_, i) => ({
    id: 'E' + i,
    start: i,
    end: (i + 1) % points.length,
    role: i === road ? 'primaryRoad' : 'other',
    roadWidthMm: i === road ? 12000 : null,
    setbackMm: i === road ? 3000 : 2000,
  })),
};
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const shape of mode === 'plot'
      ? ['curved_arc']
      : (process.env.ARGON_SHAPES || 'curved_arc,rectangular').split(',')) {
      const [width, height, deviceScaleFactor] = (process.env.DISPLAY_TEST || '1440,900,1')
        .split(',')
        .map(Number);
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor });
      const page = await context.newPage();
      const prefix = path.join(dir, shape);
      const wizard = {
        projectName: 'Survey V review',
        plotWidthM: wide ? 60 : 49.5,
        plotDepthM: wide ? 50 : 40.5,
        parcel,
        buildingShape: shape,
        buildingShapeExplicit: true,
        floorsCount: 6,
        flatsPerFloor: 4,
        parkingConfig: { systemType: 'standard_stilt', includeRotaryTower: true, basementLevels: 0 },
      };
      await page.addInitScript((data) => {
        if (!localStorage.getItem('seeded')) {
          localStorage.setItem('argon_studio_store_wizard_v1', JSON.stringify(data));
          localStorage.setItem('seeded', 'true');
        }
      }, wizard);
      let count = 0,
        attempts = 0,
        start = 0;
      let droppedHash, recovered = false;
      if (process.env.DROP_FIRST === shape) {
        await page.route('**/generation-batches/*/next', async (route) => {
          const response = await route.fetch({ timeout: 180000 });
          const payload = await response.json();
          if (!droppedHash && payload.candidate) {
            droppedHash = payload.candidate.hash;
            await route.abort('connectionreset');
            return;
          }
          if (!recovered && droppedHash) {
            recovered = payload.replay === true && payload.attempts === 1 &&
              droppedHash === payload.candidate?.hash;
            console.log('idempotent recovery', shape, recovered);
          }
          await route.fulfill({ response });
        });
      }
      page.on('requestfailed', (req) => {
        if (req.url().includes('/generation-batches'))
          console.log('batch request failed', shape, req.failure()?.errorText, Date.now() - start);
      });
      page.on('pageerror', (e) => console.log('error', String(e).slice(0, 150)));
      page.on('response', async (r) => {
        if (r.url().includes('/generation-batches')) {
          try {
            const j = await r.json();
            if (r.url().endsWith('batches')) {
              const c = r.request().postDataJSON().config;
              fs.writeFileSync(prefix + '-request.json', JSON.stringify({ config: c }));
              console.log(
                'brief',
                shape,
                c.buildingShape,
                c.parcel?.outerMm?.length,
                c.regulatoryContext?.plotAreaSqm,
                c.flatsPerFloor,
                c.numTypicalFloors,
              );
            }
            if (r.url().endsWith('/next')) {
              attempts++;
              console.log(
                'attempt',
                shape,
                attempts,
                r.status(),
                j.options?.length,
                j.reason || j.error?.message,
                Date.now() - start,
              );
              if (j.candidate) {
                count++;
                const receipts = prefix + '-receipts';
                fs.mkdirSync(receipts, {recursive:true});
                fs.writeFileSync(path.join(receipts, 'web-POST-' + count + '.json'), JSON.stringify(j));
                fs.writeFileSync(prefix + '-' + count + '.json', JSON.stringify(j.candidate));
              }
            }
          } catch {}
        }
      });
      try {
        await page.goto(origin + '/projects/new');
        await page
          .getByText(/Use Demo Credentials/)
          .first()
          .click({ timeout: 15000 });
        await page.waitForTimeout(1700);
        await page.goto(origin + '/projects/new');
        const review = async () => {
          const dirOut = prefix + '-plot';
          await page.getByTestId('open-plot-editor').click();
          const dlg = page.getByTestId('plot-editor-modal'),
            svg = page.getByTestId('plot-editor-svg');
          await svg.waitFor();
          await page.screenshot({ path: dirOut + '.png' });
          const number = async (i, k) =>
            Number(
              await dlg.getByLabel('V' + i + ' ' + k + ' mm', { exact: true }).inputValue({ timeout: 3500 }),
            );
          const view = () => svg.getAttribute('viewBox');
          const original = await view();
          const [v0, v1] = await Promise.all(
            [0, 1].map((i) => svg.locator('[data-vertex="' + i + '"]').boundingBox()),
          );
          const px = v0.x + v0.width / 2,
            py = v0.y + v0.height / 2,
            s = (v1.x + v1.width / 2 - px) / 40000;
          await page.mouse.move(px, py);
          await page.mouse.down();
          await page.mouse.move(px + 35, py - 10, { steps: 6 });
          await page.mouse.up();
          assert.equal(await view(), original);
          assert.ok(Math.hypot((await number(0, 'x')) * s - 35, (await number(0, 'y')) * s - 10) < 1.05);
          await dlg.getByTitle('Undo', { exact: true }).click();
          assert.equal(await number(0, 'x'), 0);
          await dlg.getByTitle('Redo', { exact: true }).click();
          assert.notEqual(await number(0, 'x'), 0);
          await dlg.getByTitle('Undo', { exact: true }).click();
          await dlg.getByText('New outline', { exact: true }).click();
          const target = { x: px + 12347 * s, y: py - 8219 * s };
          let rows = [];
          for (const grid of [false, true]) {
            if (grid) await dlg.getByLabel('Grid 500 mm').check();
            await page.mouse.click(target.x, target.y);
            const x = await number(0, 'x'),
              y = await number(0, 'y');
            const residual = Math.hypot(x - 12347, y - 8219) * s;
            console.log('point', grid, x, y, residual);
            rows.push({ grid, x, y, residual });
            if (grid) assert.deepEqual([x, y], [12500, 8000]);
            else assert.ok(residual < 1.01);
            assert.equal(await view(), original);
            if (!grid) await dlg.getByTitle('Undo', { exact: true }).click();
          }
          await dlg.getByLabel('Grid 500 mm').uncheck();
          const click = async (name) => dlg.getByRole('button', { name, exact: true }).click();
          for (const z of [0.5, 1, 2, 4]) {
            await click('Fit');
            if (z === 0.5) await click('Zoom out');
            if (z >= 2) await click('Zoom in');
            if (z === 4) await click('Zoom in');
            const rect = await svg.boundingBox();
            const center = { x: rect.x + rect.width / 2 + 11, y: rect.y + rect.height / 2 - 8 };
            const idx = await svg.locator('[data-vertex]').count();
            await page.mouse.click(center.x, center.y);
            const placed = await svg.locator('[data-vertex="' + idx + '"]').boundingBox({ timeout: 3000 });
            const residual = Math.hypot(
              placed.x + placed.width / 2 - center.x,
              placed.y + placed.height / 2 - center.y,
            );
            rows.push({ z, width, height, deviceScaleFactor, residual });
            console.log('zoom', z, residual);
            assert.ok(residual <= 1.02);
            await dlg.getByTitle('Undo', { exact: true }).click();
          }
          fs.writeFileSync(dirOut + '.json', JSON.stringify(rows));
          if (process.env.ARGON_KIT) {
            const AxeBuilder = require(
              path.resolve(process.env.ARGON_KIT, 'node_modules/@axe-core/playwright'),
            ).default;
            const axe = await new AxeBuilder({ page }).include('[data-testid="plot-editor-modal"]').analyze();
            fs.writeFileSync(
              dirOut + '-axe.json',
              JSON.stringify(
                axe.violations.map((v) => ({
                  id: v.id,
                  impact: v.impact,
                  targets: v.nodes.map((n) => n.target),
                })),
              ),
            );
          }
        };
        if (mode === 'plot') {
          await review();
          await context.close();
          continue;
        }
        for (let i = 1; i <= 3; i++) {
          await page
            .getByText(/Continue to Step/i)
            .first()
            .waitFor();
          fs.writeFileSync(prefix + '-step' + i + '.txt', await page.locator('body').innerText());
          await page
            .getByText(/Continue to Step/i)
            .first()
            .click();
        }
        const btn = page.getByText(/Generate Architectural Project/i).last();
        await btn.waitFor();
        if(mode==='conflict'){
          const field=page.getByTestId('architectural-prompt');
          const original=await field.inputValue();
          let requests=0;
          page.on('request', r=>{if(r.url().includes('generation-batches')||r.url().includes('/generate'))requests++;});
          await field.fill(original+'\nNo open kitchens, prefer morning sun. Keep Curved / Arc. Five flats per floor.');
          const interpreted=page.getByRole('button',{name:/Required.*Enclosed kitchen.*No open kitchens/i});
          await interpreted.click();
          const selected=await field.evaluate(e=>e.value.substring(e.selectionStart,e.selectionEnd));
          assert.equal(selected,'No open kitchens');
          await page.getByText(/Preference.*Morning light/).first().waitFor();
          await btn.click();
          await page.getByText(/requested flats per floor differ/i).first().waitFor({timeout:10000});
          assert.equal(requests,0);
          await page.screenshot({path:prefix+'-conflict.png'});
          console.log('source phrase selected, negation and preference distinct, conflicting count blocked before solve');
          await context.close();
          continue;
        }
        await page.screenshot({ path: prefix + '-brief.png' });
        const pending = mode === 'cancel' ? page.waitForRequest((r) => r.url().endsWith('/next')) : null;
        start = Date.now();
        await btn.click({ timeout: 6500 });
        const dialog = page.getByRole('dialog', { name: 'Compare designs' });
        await dialog.waitFor({ timeout: 8000 });
        const slots = await dialog.locator('[data-plan-slot]').count();
        console.log('initial slots', shape, slots);
        await page.screenshot({ path: prefix + '-start.png' });
        if (pending) {
          const request = await pending;
          const attempt = page.waitForResponse((r) => r.request() === request);
          await page.waitForTimeout(2200);
          const navStart = Date.now();
          const check = await page.request.get(origin + '/projects/new', { timeout: 10000 });
          assert.equal(check.status(), 200);
          console.log('wizard response during solve ms', Date.now() - navStart);
          const cancel = page.waitForResponse((r) => r.url().endsWith('/cancel'));
          const t = Date.now();
          await dialog.getByText('Cancel search', { exact: true }).click();
          assert.equal((await cancel).status(), 200);
          assert.equal((await attempt).status(), 410);
          await dialog.waitFor({ state: 'hidden' });
          console.log('cancel confirmed ms', Date.now() - t);
          assert.equal(count, 0);
          await context.close();
          continue;
        }
        await page
          .waitForFunction(
            () => {
              const d = document.querySelector('[aria-label="Compare designs"]');
              return (
                d &&
                [...d.querySelectorAll('button')].some(
                  (b) =>
                    /Replace unpinned|Continue search|Retry within brief/.test(b.textContent) && !b.disabled,
                )
              );
            },
            {},
            { timeout: 300000 },
          )
          .catch(() => {});
        await page.waitForTimeout(500);
        await page.screenshot({ path: prefix + '-end.png' });
        console.log('final', shape, attempts, count, (await dialog.innerText()).slice(0, 380));
        fs.writeFileSync(prefix + '-result.txt', await dialog.innerText());
        if (mode !== 'before') {
          assert.equal(slots, 4);
          assert.equal(count, 4);
          if (process.env.DROP_FIRST === shape) assert.ok(recovered, 'Lost preview was not recovered');
        }
        if (mode === 'apply') {
          const choice = JSON.parse(fs.readFileSync(prefix + '-3.json'));
          const base = origin + '/api/projects/' + choice.building.projectId + '/canonical';
          assert.equal((await page.request.get(base)).status(), 404);
          await dialog.getByText('Compare apartment access').click();
          await page.screenshot({ path: prefix + '-pairs.png' });
          await dialog.getByText('Use this plan', { exact: true }).nth(2).click();
          await page.waitForURL('**/studio?**', { timeout: 60000 });
          const stored = await (await page.request.get(base)).json();
          fs.writeFileSync(path.join(prefix+'-receipts','reopened.json'), JSON.stringify(stored));
          assert.equal(stored.geometryHash, choice.hash);
          assert.deepEqual(stored.building.floors, choice.building.floors);
          assert.equal(stored.building.site.parcel.outerMm.length, points.length);
          assert.equal(stored.building.site.parcel.edges.find((e) => e.role === 'primaryRoad').id, 'E' + road);
          await page.reload();
          await page.waitForTimeout(3500);
          await page.screenshot({ path: prefix + '-reopened.png' });
          console.log('saved and reloaded', stored.revision, stored.geometryHash);
        }
        await dialog
          .getByText('Back to brief', { exact: true })
          .click({ timeout: 4000 })
          .catch(() => {});
      } catch (e) {
        console.log(String(e).slice(0, 440));
        await page.screenshot({ path: prefix + '-failure.png' });
        process.exitCode = 1;
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
})();
