// Verify the production structural viewer with a real captured M1 project.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');
const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(baseURL).hostname), 'Local verification only');
assert.ok(process.argv[2], 'Pass the canonical l_shape-4.json from the M1 footprint audit');
const out = path.resolve('docs/verification/m1/recheck');
fs.mkdirSync(out, { recursive: true });
const building = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
building.projectId = 'm1-material-review-' + Date.now();
building.name = building.projectName = 'Material study · ' + building.projectId.slice(-6);
const browser = await chromium.launch({
  headless: true, args: ['--enable-gpu', '--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
});
const page = await browser.newPage({ baseURL, viewport: { width: 1366, height: 768 } });
const test = id => page.getByTestId(id);
const errors = [], external = [], maps = [], screenshots = [];
const shot = async name => {
  await page.mouse.move(1, 1);
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
  });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 0, name + ' horizontal overflow ' + overflow);
  await page.screenshot({ path: path.join(out, name + '.png') });
  screenshots.push(name);
  console.log('Captured', name);
};
try {
  page.setDefaultTimeout(45000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('request', r => {
    if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(baseURL).origin) external.push(new URL(r.url()).origin);
  });
  page.on('response', r => { if (r.url().endsWith('/cast-concrete.webp')) maps.push(r.status()); });
  // Observe real texture submissions. Forward all WebGL calls and their results unchanged.
  await page.addInitScript(() => {
    const trace = window.m1Textures = { concrete: 0, steel: 0, ribShaders: 0 };
    const gl = WebGL2RenderingContext.prototype;
    for (const name of ['texImage2D', 'texSubImage2D', 'shaderSource']) {
      const fn = gl[name];
      gl[name] = function (...args) {
        const result = Reflect.apply(fn, this, args);
        if (this.canvas.dataset?.testid === 'structural-3d-canvas') {
          if (args.some(a => a?.src?.endsWith('/cast-concrete.webp'))) trace.concrete++;
          if (args.includes(this.RED) && args.some(a => a instanceof Uint8Array && a.length === 4096)) trace.steel++;
          if (name === 'shaderSource' && args[1].includes('vBumpMapUv.y *= length(instanceMatrix')) trace.ribShaders++;
        }
        return result;
      };
    }
  });
  await page.goto('/login');
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session')).token);
  const res = await page.request.put('/api/projects/' + building.projectId + '/canonical', {
    headers: { Authorization: 'Bearer ' + token }, data: { building },
  });
  assert.ok(res.ok(), 'save ' + res.status());
  await page.goto('/projects/' + building.projectId);
  const analysis = page.waitForResponse(r => r.url().includes('/structural/analyze') && r.request().method() === 'POST', { timeout: 180000 });
  await test('tab-structural').click();
  const response = await analysis;
  console.log('Analysis HTTP', response.status());
  if (!response.ok()) throw new Error((await response.text()).slice(0, 400));
  await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount > 0, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.viewMode === 'concrete' && window.m1Textures.concrete > 0);
  const key = test('structural-material-key');
  await key.locator('summary').click();
  const legend = await key.innerText();
  for (const item of ['Trowelled concrete', 'Form-cast concrete', 'Ribbed mill steel', '#BDBBB3', '#B1AFA7', '#A9A69E', '#71777B']) {
    assert.ok(legend.includes(item), item + ' missing from key');
  }
  await shot('material-concrete-laptop');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await test('structural-fullscreen-btn').click();
  await shot('material-concrete-desktop');
  await test('structural-3d-mode-xray-rebar').click();
  await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.instancedBars > 0, null, { timeout: 180000 });
  const bars = await page.evaluate(() => window.__PART2_STRUCTURAL_METRICS__.instancedBars);
  assert.equal(await test('structural-bar-colors').getAttribute('aria-pressed'), 'true');
  await test('structural-bar-steel').click();
  await page.waitForFunction(() => window.m1Textures.steel > 0 && window.m1Textures.ribShaders > 0);
  assert.equal(await test('structural-bar-colors').getAttribute('aria-pressed'), 'false');
  await shot('material-reinforcement');
  await page.getByRole('button', { name: 'P-M Chart', exact: true }).click();
  await test('inspector-isolate-cage-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="structural-3d-viewer"]')?.dataset.isolated === 'true' && window.__PART2_STRUCTURAL_METRICS__?.instancedBars > 0);
  await test('structural-bar-steel').click();
  await shot('material-cage');
  const canvas = await test('structural-3d-canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.wheel(0, -1900);
  await shot('material-steel-detail');
  await test('inspector-isolate-cage-btn').click();
  await test('structural-inspector-close-btn').click();
  await page.waitForFunction(n => window.__PART2_STRUCTURAL_METRICS__?.instancedBars === n, bars);
  await test('structural-bar-colors').click();
  assert.equal(await test('structural-bar-colors').getAttribute('aria-pressed'), 'true');
  await page.getByText('Bar family legend', { exact: true }).click();
  await shot('material-rebar-families');
  await test('structural-3d-mode-utilization').click();
  await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.viewMode === 'utilization');
  await page.getByText('Demand / capacity', { exact: true }).click();
  await shot('material-utilization');
  const metrics = await page.evaluate(() => window.__PART2_STRUCTURAL_METRICS__);
  const textures = await page.evaluate(() => window.m1Textures);
  const result = { browser: browser.version(), bars, maps, textures, external, errors, legend, screenshots,
    frameStatus: await test('frame-connectivity-pill').innerText(),
    structuralStatus: await test('structural-rating-badge').innerText(),
    foundationMeshes: metrics.foundationMeshCount, safeWalls: metrics.verifiedWallMeshes, redSafeWalls: metrics.redVerifiedWallMeshes };
  console.log(JSON.stringify(result));
  assert.ok(maps.length && maps.every(s => s === 200 || s === 304));
  assert.equal(external.length, 0);
  assert.deepEqual(errors, []);
  assert.ok(metrics.verifiedWallMeshes > 0);
  assert.equal(metrics.redVerifiedWallMeshes, 0);
  fs.writeFileSync(path.join(out, 'materials.json'), JSON.stringify(result, null, 2) + '\n');
} catch (error) {
  console.error(await page.evaluate(() => window.m1Textures).catch(() => null), errors, external);
  await page.screenshot({ path: path.join(process.env.TEMP || out, 'm1-viewer-diagnostic.png') }).catch(() => {});
  throw error;
} finally {
  await browser.close();
}
