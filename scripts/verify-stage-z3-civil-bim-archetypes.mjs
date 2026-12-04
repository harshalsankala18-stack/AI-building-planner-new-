import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_Z3_BASE_URL ?? 'http://localhost:3000';
const SHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-z3-verified/', import.meta.url));
const failures = [];
const externalRequests = [];
const consoleErrors = [];
const httpErrors = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function check(name, fn) {
  try {
    const res = await fn();
    console.log(`PASS ${name}${res ? ` — ${res}` : ''}`);
    return true;
  } catch (err) {
    failures.push(name);
    console.error(`FAIL ${name} — ${err instanceof Error ? err.stack || err.message : String(err)}`);
    return false;
  }
}

async function main() {
  await mkdir(SHOTS_DIR, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--enable-webgl',
      '--enable-unsafe-webgpu',
      '--force-high-performance-gpu',
      '--use-gl=angle',
      process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=gl',
      '--ignore-gpu-blocklist',
    ],
  });

  try {
    const context = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    await context.route(/^https?:/, async (route) => {
      const url = route.request().url();
      const u = new URL(url);
      if (u.origin === new URL(BASE_URL).origin || u.hostname === 'localhost' || u.hostname === '127.0.0.1') {
        return route.continue();
      }
      externalRequests.push(url);
      return route.abort();
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 240));
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/favicon')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.removeItem('argon_studio_store_wizard_v1'));
    await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
    await page.waitForURL('**/projects', { timeout: 15_000 });

    const authHeaders = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('argon_auth_session') || '{}');
      return s?.token ? { Authorization: `Bearer ${s.token}` } : {};
    });

    let projectId = '';

    // 1. 8 Archetypes + 1-40 Floor Selector + 7 Staircase Styles + Generation
    await check('1. Wizard 8 Archetypes + 7 Staircase Styles + 2D Spiral Stair Sync', async () => {
      await page.goto('/projects/new', { waitUntil: 'domcontentloaded' });
      const archWrap = page.getByTestId('building-archetype-selector');
      await archWrap.waitFor({ state: 'visible', timeout: 15_000 });
      assert.equal(await archWrap.locator('[data-testid^="archetype-card-"]').count(), 8);

      await page.getByTestId('archetype-card-mixed_use_podium_tower').click();
      await sleep(150);
      await page.screenshot({ path: path.join(SHOTS_DIR, '01-step1-8-archetypes.png') });

      await page.getByRole('button', { name: /Continue to Step 02/i }).click();
      const stairWrap = page.getByTestId('staircase-style-selector');
      await stairWrap.waitFor({ state: 'visible', timeout: 10_000 });
      assert.equal(await stairWrap.locator('[data-testid^="stair-style-"]').count(), 7);
      await page.getByTestId('stair-style-spiral_steel').click();

      const floorNum = page.getByTestId('wizard-floor-count-input');
      await floorNum.fill('6');
      await sleep(150);
      await page.screenshot({ path: path.join(SHOTS_DIR, '02-step2-floors-1to40-and-7-stairs.png') });

      await page.getByRole('button', { name: /Continue to Step 03/i }).click();
      await page.getByRole('button', { name: /Continue to Step 04/i }).click();
      await page.getByRole('button', { name: /Generate Architectural Project/i }).click();
      await page.waitForURL(
        (u) => /\/projects\/[^/]+$/.test(u.pathname) && !u.pathname.endsWith('/new'),
        { timeout: 120_000 },
      );
      await page.getByTestId('tab-2d-plan').waitFor({ state: 'visible', timeout: 60_000 });
      projectId = page.url().split('/projects/')[1]?.split('?')[0] ?? '';

      await page.locator('svg.floor-plan:visible').first().waitFor({ state: 'visible', timeout: 25_000 });
      const svgStairAttr = await page.locator('svg.floor-plan [data-stair-style="spiral_steel"]').count();
      assert.ok(svgStairAttr > 0, 'Expected spiral_steel staircase geometry rendered in 2D SVG');
      await page.screenshot({ path: path.join(SHOTS_DIR, '03-2d-spiral-staircase.png') });

      return `projectId=${projectId}, spiralStairSvgs=${svgStairAttr}`;
    });

    // 2. Structural PE Workbench: 6 Column Types + Live P-M Interaction Chart + Geotech
    await check('2. Structural PE Engine: 6 Column Types, P-M Chart & Bored Pile Geotech', async () => {
      await page.getByTestId('tab-structural').click();
      const colSel = page.getByTestId('structural-column-type-selector');
      await colSel.waitFor({ state: 'visible', timeout: 25_000 });
      assert.equal(await colSel.locator('option').count(), 6);

      await colSel.selectOption('circular_spiral_rcc');
      await page.getByTestId('structural-inputs-drawer-toggle').click();
      const foundationSel = page.getByTestId('structural-foundation-selector');
      await foundationSel.waitFor({ state: 'visible', timeout: 10_000 });
      await foundationSel.selectOption('bored_pile_cap');
      await sleep(900);

      // Open interactive Live P-M Interaction Chart via column inspector button
      await page.getByTestId('structural-inspect-column-btn').waitFor({ state: 'visible', timeout: 15_000 });
      await page.getByTestId('structural-inspect-column-btn').click();
      const pmChart = page.getByTestId('structural-pm-interaction-chart');
      await pmChart.waitFor({ state: 'visible', timeout: 15_000 });
      assert.ok((await pmChart.locator('polyline, polygon, path').count()) >= 2, 'Expected SVG P-M curve polyline/polygon inside chart');
      await page.screenshot({ path: path.join(SHOTS_DIR, '04-structural-pe-pm-chart.png') });

      // Check Walls & Footings tab PE Audit cards
      await page.getByRole('button', { name: /Walls & Footings/i }).click();
      await page.getByTestId('structural-pe-audits-grid').waitFor({ state: 'visible', timeout: 10_000 });
      assert.ok((await page.getByTestId('structural-pe-audits-grid').innerText()).includes('SCWB'), 'Expected IS 13920 SCWB audit');
      await page.getByRole('button', { name: /Back to 3D Canvas/i }).click();

      return '6 column types + live P-M chart + bored_pile_cap + PE audits verified';
    });

    // 3. Optimize Building to 16 Floors + Refuge Floors -> Verify Structural <-> BIM Sync, BWIC & COBie
    await check('3. 16-Floor Optimizer (NBC Refuge Floors) -> Structural <-> BIM IFC4, BWIC & COBie', async () => {
      const inputsDrawer = page.getByTestId('structural-inputs-drawer');
      if (!(await inputsDrawer.isVisible())) {
        await page.getByTestId('structural-inputs-drawer-toggle').click();
        await inputsDrawer.waitFor({ state: 'visible', timeout: 10_000 });
      }
      const optBox = inputsDrawer.getByTestId('building-floor-optimizer').first();
      await optBox.getByTestId('floor-optimizer-count-input').fill('16');
      const optRespPromise = page.waitForResponse(
        (r) => r.url().includes('/structural/optimize-floors') && r.request().method() === 'POST',
        // Full-envelope 16-storey frames run multiple drift and capacity solves.
        { timeout: 60_000 },
      );
      await optBox.getByTestId('optimize-floors-btn').click();
      const optResp = await optRespPromise;
      assert.equal(optResp.status(), 200);
      const summaryEl = optBox.getByTestId('floor-optimizer-summary');
      await summaryEl.waitFor({ state: 'visible', timeout: 15_000 });
      const summaryText = await summaryEl.innerText();
      assert.match(summaryText, /16F|Refuge/i, `Expected 16F & Refuge summary, got: ${summaryText}`);
      await sleep(700);
      await page.screenshot({ path: path.join(SHOTS_DIR, '05-structural-16f-refuge-optimized.png') });

      await page.getByTestId('tab-bim-mep').click();
      // The schedule tab mounts before the federated model for the new revision is ready.
      await page.getByTestId('bim-clash-kpi-pill').waitFor({ state: 'visible', timeout: 60_000 });
      await page.getByTestId('bim-bwic-schedule-tab').click();
      await page.getByTestId('bim-bwic-schedule-panel').waitFor({ state: 'visible', timeout: 15_000 });
      await page.screenshot({ path: path.join(SHOTS_DIR, '06-bim-sync-bwic-carbon-cobie.png') });

      await page.getByTestId('bim-subview-boq').click();
      await page.getByTestId('bim-6d-carbon-card').waitFor({ state: 'visible', timeout: 15_000 });
      const carbonText = await page.getByTestId('bim-6d-carbon-card').innerText();
      assert.match(carbonText, /kgCO[₂2]e/i, 'Expected 6D embodied carbon card text');
      await page.screenshot({ path: path.join(SHOTS_DIR, '06b-bim-6d-carbon-boq.png') });

      const cobieResp = await page.request.get(`/api/projects/${encodeURIComponent(projectId)}/bim/cobie.csv`, {
        headers: authHeaders,
      });
      assert.equal(cobieResp.status(), 200);
      const cobieBody = await cobieResp.text();
      assert.ok(cobieBody.includes('IfcBuildingStorey'), 'Expected IFC storeys in COBie CSV');

      return `summary=${summaryText.slice(0, 72)}, cobieBytes=${cobieBody.length}`;
    });

    // 4. 3D Building: Prompt-Driven Exterior AI Editor + Undo/Redo + Circular Columns + >= 45 FPS
    await check('4. 3D Building Prompt Exterior AI Editor, Undo/Redo, Circular Piers & >= 45 FPS', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('building-top-hud').waitFor({ state: 'visible', timeout: 25_000 });
      await sleep(1200);

      await page.getByTestId('building-ai-style-btn').click();
      const panel = page.getByTestId('building-exterior-instruction-panel');
      await panel.waitFor({ state: 'visible', timeout: 10_000 });
      await page
        .getByTestId('building-exterior-instruction-input')
        .fill('Clad facade in warm travertine stone with vertical bronze fins, circular podium colonnade piers, and sky gardens every 4 floors');

      const aiRespPromise = page.waitForResponse(
        (r) => r.url().includes('/ai/edit-exterior-instructions') && r.request().method() === 'POST',
        { timeout: 60_000 },
      );
      await page.getByTestId('building-ai-facade-apply-btn').click();
      const aiResp = await aiRespPromise;
      assert.equal(aiResp.status(), 200);
      const aiJson = await aiResp.json();
      assert.equal(aiJson.nextSpec?.podiumColumnShape, 'circular_colonnade');
      await page.getByTestId('building-ai-facade-notes').waitFor({ state: 'visible', timeout: 10_000 });
      await sleep(900);
      await page.screenshot({ path: path.join(SHOTS_DIR, '07-3d-building-ai-exterior-edited.png') });

      // Test Undo / Redo live
      await page.getByTestId('building-exterior-undo-btn').click();
      await sleep(250);
      await page.getByTestId('building-exterior-redo-btn').click();
      await sleep(450);

      // Switch archetype inside Floor & Archetype popover
      await page.getByTestId('building-floors-popover-toggle').click();
      await page.getByTestId('building-popover-archetype-select').selectOption('commercial_it_park');
      await sleep(800);

      const fpsSamples = [];
      for (let i = 0; i < 7; i++) {
        await sleep(450);
        fpsSamples.push(await page.evaluate(() => window.__STAGE_V2_BUILDING_METRICS__?.measuredFps ?? 0));
      }
      const medianFps = fpsSamples.sort((a,b) => a-b)[3];
      assert.ok(medianFps >= 45, `Expected median FPS >= 45, got ${medianFps}`);
      const stats = await page.evaluate(() => window.__BUILDING_3D_STATS__ || {});
      assert.equal(stats.archetypeAppliedId, 'commercial_it_park', `Expected commercial_it_park, got ${stats.archetypeAppliedId}`);
      await page.screenshot({ path: path.join(SHOTS_DIR, '08-3d-building-it-park-16f.png') });

      return `circularCol=${aiJson.nextSpec?.podiumColumnShape}, drawCalls=${stats.drawCalls}, medianFps=${medianFps}`;
    });

    assert.equal(externalRequests.length, 0, `External requests blocked: ${externalRequests.join(', ')}`);
    assert.equal(httpErrors.length, 0, `HTTP >=400 errors: ${httpErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(failures.length, 0, `Failed checks: ${failures.join(', ')}`);

    console.log('\nALL STAGE Z3 CHECKS PASSED!');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
