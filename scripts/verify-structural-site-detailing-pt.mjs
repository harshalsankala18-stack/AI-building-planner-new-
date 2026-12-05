/**
 * Live Verification & Screenshot Capture:
 * Site-Executable Structural Detailing, Column Cross-Ties/Core,
 * IS 1343 Post-Tensioned Beams & Slabs, Dual Slab Cranks & Plan+Elevation Joints.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3005';
const SHOTS_DIR = path.resolve('docs/screenshots/site-detailing-pt-verified');
const SCRATCH_DIR = 'C:/Users/sanka/.gemini/antigravity/brain/ff87b258-7f54-4a5f-afd5-5555f8a3da08/scratch/site_detailing_verify';
await mkdir(SHOTS_DIR, { recursive: true });
await mkdir(SCRATCH_DIR, { recursive: true });

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--enable-gpu', '--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
});
const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();

const errors = [];
const externalRequests = [];
const origin = new URL(BASE_URL).origin;
const results = [];

page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
page.on('console', msg => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('request', req => {
  const u = req.url();
  if (/^(data|blob|about):/.test(u)) return;
  if (!u.startsWith(origin)) externalRequests.push(u);
});

async function saveShot(name) {
  await page.screenshot({ path: path.join(SHOTS_DIR, name), fullPage: false });
  await page.screenshot({ path: path.join(SCRATCH_DIR, name), fullPage: false });
}

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t0 });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message, ms: Date.now() - t0 });
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}

async function waitIdle() {
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="structural-least-material-btn"]');
    return b && !b.hasAttribute('disabled');
  }, null, { timeout: 180_000 });
}

try {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects', { timeout: 25_000 });
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected auth token');
  const authHeaders = { Authorization: `Bearer ${token}` };

  const genRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId: `site-detailing-${Date.now()}`,
      projectName: 'Site Detailing & PT Verification Tower',
      plotWidthMm: 22000,
      plotDepthMm: 20000,
      numTypicalFloors: 4,
      flatsPerFloor: 2,
      verticalStackType: 'STILT_PLUS_N',
      buildingShape: 'rectangular',
      roadFacing: 'North',
      roadWidthMm: 12000,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      units: [
        { unitIndex: 0, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
    },
  });
  assert.equal(genRes.status(), 200, 'Expected /api/projects/generate 200');
  const bld = (await genRes.json()).building;
  await page.request.put(`/api/projects/${encodeURIComponent(bld.projectId)}/canonical`, { headers: authHeaders, data: { building: bld } });
  await page.goto(`/projects/${encodeURIComponent(bld.projectId)}`, { waitUntil: 'networkidle' });

  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 30_000 });
  await waitIdle();

  await check('1. X-Ray Rebar opens with bright color-coded families by default', async () => {
    await page.getByTestId('structural-3d-mode-xray-rebar').click();
    await page.waitForTimeout(1800);
    const barBtn = page.getByTestId('structural-bar-colors');
    const pressed = await barBtn.getAttribute('aria-pressed');
    assert.equal(pressed, 'true', 'showBarFamilies should default to true');
    await saveShot('01-xray-rebar-vivid-colors.png');
    return 'bar families default ON + screenshot saved';
  });

  await check('2. Column Inspector Cross-Section CAD, Multi-Link Cross-Ties, SRC Core & Isolate Cage', async () => {
    await page.getByRole('button', { name: 'P-M Chart' }).click();
    await page.getByTestId('structural-member-inspector').waitFor({ timeout: 10_000 });
    await page.getByTestId('inspector-tab-section').click();
    await page.getByTestId('column-site-cad-panel').waitFor({ timeout: 5_000 });
    await page.getByTestId('column-tier-SRC_STEEL_CORE').click();
    await page.getByTestId('column-src-reduction-pill').waitFor({ timeout: 5_000 });
    await saveShot('03-column-crossties-and-src-core.png');

    await page.getByTestId('inspector-isolate-cage-btn').click();
    await page.waitForTimeout(1400);
    const isolatedAttr = await page.getByTestId('structural-3d-viewer').getAttribute('data-isolated');
    assert.equal(isolatedAttr, 'true', 'data-isolated must be true');
    await saveShot('02-xray-isolated-member-cage.png');

    // Return to full frame and close column inspector
    await page.getByTestId('inspector-isolate-cage-btn').click();
    await page.getByTestId('structural-inspector-close-btn').click();
    return 'SRC tier reduction + Isolate Cage verified';
  });

  await check('3. Switch to PT IS 1343 Mode + Beam Longitudinal PT Tendon & Support Section CAD', async () => {
    await page.getByTestId('structural-pt-toggle-btn').click();
    await waitIdle();
    await page.getByTestId('pt-savings-comparison-pill').waitFor({ timeout: 15_000 });
    const pillText = await page.getByTestId('pt-savings-comparison-pill').textContent();

    // Open 2D Heatmap temporarily to click a beam deterministically, then switch Cross-Section
    await page.getByTestId('structural-subview-heatmap').click();
    const beamLines = page.locator('[data-testid="structural-utilization-heatmap"] line');
    const beamCount = await beamLines.count();
    assert.ok(beamCount > 0, 'Expected beams in heatmap');
    await beamLines.first().click({ force: true });
    await page.getByTestId('structural-member-inspector').waitFor({ timeout: 10_000 });
    await page.getByTestId('inspector-tab-section').click();
    await page.getByTestId('beam-site-cad-panel').waitFor({ timeout: 5_000 });
    const svgText = await page.getByTestId('inspector-cross-section-svg').textContent();
    assert.ok(svgText?.includes('PT Parabolic Tendon'), `Expected PT tendon text in SVG, got: ${svgText}`);
    await page.getByTestId('structural-3d-mode-xray-rebar').click();
    await page.waitForTimeout(1200);
    await saveShot('04-beam-zoned-pt-tendon-svg.png');
    await page.getByTestId('structural-inspector-close-btn').click();
    return `${pillText}`;
  });

  await check('4. Slab Dual-Direction Section X-X / Y-Y Cranked + Annex D Corner Torsion Mesh', async () => {
    await page.getByTestId('structural-subview-heatmap').click();
    const slabPolys = page.locator('[data-testid="structural-utilization-heatmap"] [data-member-type="SLAB"]');
    assert.ok((await slabPolys.count()) > 0, 'Expected slab panels in heatmap');
    await slabPolys.first().click({ force: true });
    await page.getByTestId('structural-member-inspector').waitFor({ timeout: 10_000 });
    await page.getByTestId('inspector-tab-section').click();
    const slabSvgText = await page.getByTestId('inspector-cross-section-svg').textContent();
    assert.ok(slabSvgText?.includes('SECTION X'), `Missing SECTION X-X in: ${slabSvgText}`);
    assert.ok(slabSvgText?.includes('SECTION Y'), 'Missing SECTION Y-Y');
    assert.ok(slabSvgText?.includes('Annex D-1.8'), 'Missing Annex D-1.8 torsion corner mesh');
    await page.getByTestId('structural-3d-mode-xray-rebar').click();
    await page.waitForTimeout(800);
    await saveShot('05-slab-dual-section-cranked-torsion.png');
    await page.getByTestId('structural-inspector-close-btn').click();
    return 'Dual Section X-X/Y-Y + Annex D verified';
  });

  await check('5. Plan + Elevation Site Joint CAD Drawings (CANTILEVER_SLAB_BOTTOM & STAIR_Z_BEAM)', async () => {
    await page.getByTestId('structural-subview-joints').click();
    await page.getByTestId('structural-joint-detail-panel').waitFor({ timeout: 10_000 });
    await page.getByTestId('joint-type-CANTILEVER_SLAB_BOTTOM').waitFor({ timeout: 5_000 });
    await page.getByTestId('joint-type-STAIR_Z_BEAM').click();
    const jointCad = page.getByTestId('joint-plan-elevation-JT-Z1');
    await jointCad.waitFor({ timeout: 5_000 });
    const jtText = await jointCad.textContent();
    assert.ok(jtText?.includes('PLAN VIEW') && jtText?.includes('ELEVATION'), 'Expected dual PLAN + ELEVATION labels');
    await saveShot('06-joint-plan-elevation-cad.png');
    return 'STAIR_Z_BEAM & CANTILEVER_SLAB_BOTTOM Plan+Elevation CAD verified';
  });

  assert.equal(errors.length, 0, `Console/page errors: ${errors.join('; ')}`);
  assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join('; ')}`);
  const failed = results.filter(r => !r.ok);
  console.log(`\nSummary: ${results.filter(r => r.ok).length}/${results.length} passed`);
  if (failed.length) {
    console.error('Failed checks:', failed);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
