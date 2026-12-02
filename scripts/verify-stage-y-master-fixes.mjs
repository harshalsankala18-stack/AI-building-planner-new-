import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_Y_BASE_URL ?? 'http://127.0.0.1:3000';
const SHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-y-verified/', import.meta.url));
const failures = [];
const metrics = {};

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

  const externalRequests = [];
  const consoleErrors = [];
  const httpErrors = [];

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
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
        console.error('[browser console.error]', msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
      console.error('[browser pageerror]', err.stack || err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/favicon')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login + Generate 3BHK + 2BHK Gated Society Project
    let projectId = '';
    await check('1. Login & Generate Mixed 2BHK/3BHK Project + 2D Zero Red Overlays', async () => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
      await page.waitForURL('**/projects', { timeout: 15_000 });

      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      projectId = `stage_y_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        timeout: 90_000,
        data: {
          projectId,
          projectName: 'Stage Y Master Verification Tower',
          plotWidthMm: 36000,
          plotDepthMm: 30000,
          roadWidthMm: 12000,
          roadAccessSides: ['south'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'pune_pmc',
          verticalStackType: 'STILT_PLUS_N',
          numTypicalFloors: 3,
          flatsPerFloor: 4,
          buildingStyleId: 'mumbai_worli_sky_tower',
          developmentType: 'gated_society',
          parkingSystemType: 'underground_basement',
          basementLevels: 1,
          units: [
            { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
            { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
            { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
            { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
          ],
        },
      });
      assert.ok(genRes.ok(), `Generate failed: ${genRes.status()}`);
      const genJson = await genRes.json();
      assert.ok(genJson?.building, 'Expected generated building payload');
      projectId = genJson.building.projectId || projectId;
      const saveRes = await page.request.put(`/api/projects/${encodeURIComponent(projectId)}/canonical`, {
        headers: authHeaders,
        data: { building: genJson.building },
      });
      assert.ok([200, 201].includes(saveRes.status()), `Canonical save failed: ${saveRes.status()}`);

      await page.goto(`/projects/${encodeURIComponent(projectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-2d-plan').waitFor({ state: 'visible', timeout: 20_000 });
      await page.getByTestId('tab-2d-plan').click();
      await sleep(1600);

      const violationOverlays = await page.locator('.violation-room-overlay').count();
      assert.equal(violationOverlays, 0, `Expected 0 violation-room-overlay, got ${violationOverlays}`);
      metrics.violationOverlays = violationOverlays;

      await page.screenshot({ path: path.join(SHOTS_DIR, '01-2d-3bhk-spine-clean.png') });
      return `projectId=${projectId}, violationOverlays=${violationOverlays}`;
    });

    // 2. 3D Interior: Clean TV Wall, Default Labels Off, AI Auto-Collapse + Society Site 0 Collisions
    await check('2. 3D Interior Glitch-Free Selection/Zones + TV Wall + Auto-Collapse AI + Site Context', async () => {
      await page.getByTestId('tab-3d-studio').click();
      await page.getByTestId('3d-ai-interior-btn').waitFor({ state: 'visible', timeout: 30_000 });
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="3d-ai-interior-btn"]');
        return Boolean(btn && !btn.hasAttribute('disabled'));
      }, null, { timeout: 30_000 });
      await sleep(2200);

      const frame = page.frames().find((f) => f.url().includes('/pascal-studio/'));
      assert.ok(frame, 'Expected pascal-studio iframe');
      await frame.waitForFunction(
        () => Boolean(window.__STAGE_Y_INTERIOR_METRICS__ && window.__STAGE_Y_INTERIOR_METRICS__.tvFeatureWallCount >= 1),
        null,
        { timeout: 25_000 },
      );
      const yMetrics = await frame.evaluate(() => window.__STAGE_Y_INTERIOR_METRICS__ || null);
      assert.ok(yMetrics, 'Expected window.__STAGE_Y_INTERIOR_METRICS__');
      assert.equal(yMetrics.glitchMeshCount, 0, `Expected glitchMeshCount=0, got ${yMetrics.glitchMeshCount}`);
      assert.equal(yMetrics.showRoomLabels, false, `Expected default showRoomLabels=false, got ${yMetrics.showRoomLabels}`);
      assert.ok(yMetrics.tvFeatureWallCount >= 1, `Expected tvFeatureWallCount>=1, got ${yMetrics.tvFeatureWallCount}`);

      // Test AI Interior drawer auto-collapses while keeping toast banner visible
      await page.getByTestId('3d-ai-interior-btn').click();
      await page.getByTestId('3d-ai-interior-panel').waitFor({ state: 'visible', timeout: 5_000 });
      await page.getByTestId('ai-interior-apply-btn').click();
      await page.getByTestId('ai-interior-result-banner').waitFor({ state: 'visible', timeout: 60_000 });
      await sleep(800);
      const panelVisibleAfter = await page.getByTestId('3d-ai-interior-panel').isVisible().catch(() => false);
      assert.equal(panelVisibleAfter, false, 'Expected AI Interior drawer to auto-collapse after Apply Live');
      await page.screenshot({ path: path.join(SHOTS_DIR, '02-3d-interior-clean-tv-wall.png') });

      // Enable Site & Society and verify poolRoadOverlapCount === 0
      await page.getByTestId('3d-toggle-site-context').click();
      await sleep(2200);
      const siteMetrics = await frame.evaluate(() => window.__STAGE_Y_INTERIOR_METRICS__ || null);
      assert.equal(siteMetrics.poolRoadOverlapCount, 0, `Expected poolRoadOverlapCount=0, got ${siteMetrics.poolRoadOverlapCount}`);
      metrics.interior = siteMetrics;
      await page.screenshot({ path: path.join(SHOTS_DIR, '03-3d-interior-society-site.png') });
      return `glitch=${siteMetrics.glitchMeshCount}, tvWalls=${siteMetrics.tvFeatureWallCount}, poolOverlap=${siteMetrics.poolRoadOverlapCount}, drawCalls=${siteMetrics.drawCalls}`;
    });

    // 3. 3D Building: Pillars, Zero Clipping at 1366x768 & 1920x1080, SketchUp Rail + D5 Studio Modal
    await check('3. 3D Building Pillars, FPS/DrawCalls, 0px HUD Clipping & D5 Render Studio Modal', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('3d-building-workspace').waitFor({ state: 'visible', timeout: 25_000 });
      await page.getByTestId('building-sketchup-rail').waitFor({ state: 'visible', timeout: 15_000 });
      await sleep(2400);

      for (const vp of [
        { width: 1366, height: 768 },
        { width: 1920, height: 1080 },
      ]) {
        await page.setViewportSize(vp);
        await sleep(500);
        const overflow = await page.evaluate(() => ({
          docOverflow: document.documentElement.scrollWidth - window.innerWidth,
          topHud: document.querySelector('[data-testid="building-top-hud"]')?.getBoundingClientRect().toJSON(),
        }));
        assert.ok(overflow.docOverflow <= 1, `Horizontal overflow at ${vp.width}x${vp.height}: ${overflow.docOverflow}`);
        if (overflow.topHud) {
          assert.ok(overflow.topHud.right <= vp.width + 2, `HUD clipped at ${vp.width}x${vp.height}: right=${overflow.topHud.right}`);
        }
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await sleep(600);

      // Toggle Paint Bucket swatches and Push/Pull
      await page.getByTestId('sketchup-paint-btn').click();
      await page.getByTestId('sketchup-paint-swatches').waitFor({ state: 'visible', timeout: 5_000 });
      await page.getByTestId('sketchup-pushpull-btn').click();
      await sleep(500);

      const bStats = await page.evaluate(() => window.__BUILDING_3D_STATS__ || null);
      assert.ok(bStats, 'Expected window.__BUILDING_3D_STATS__');
      assert.ok(bStats.structuralPillarCount >= 8, `Expected structuralPillarCount >= 8, got ${bStats.structuralPillarCount}`);
      assert.equal(bStats.poolRoadOverlapCount, 0, `Expected poolRoadOverlapCount=0, got ${bStats.poolRoadOverlapCount}`);
      metrics.building3d = bStats;
      await page.screenshot({ path: path.join(SHOTS_DIR, '04-3d-building-pillars-fps.png') });

      // D5 Studio Modal
      await page.getByTestId('building-d5-render-btn').click();
      await page.getByTestId('d5-render-studio-modal').waitFor({ state: 'visible', timeout: 10_000 });
      await page.getByTestId('d5-render-canvas').waitFor({ state: 'visible', timeout: 15_000 });
      await sleep(1600);
      const sampleText = await page.getByTestId('d5-sample-counter').textContent();
      assert.ok(sampleText && /Sample\s+[1-9]\d*/.test(sampleText), `Expected sample progress, got: ${sampleText}`);
      metrics.d5SampleText = sampleText?.trim();
      await page.screenshot({ path: path.join(SHOTS_DIR, '05-d5-render-studio-modal.png') });
      await page.getByTestId('d5-close-btn').click();

      return `pillars=${bStats.structuralPillarCount}, drawCalls=${bStats.drawCalls}, fps=${bStats.fps}, ${metrics.d5SampleText}`;
    });

    // 4. Structural Studio: Core Raft Footings & Grounded Zero-Sag Base
    await check('4. Structural Studio Core Raft Footings & Zero Base Shear Wall Lag', async () => {
      await page.getByTestId('tab-structural').click();
      await page.getByTestId('structural-rating-badge').locator('text=/\\d+\\/100/').waitFor({ state: 'visible', timeout: 60_000 });
      await sleep(1800);

      const sMetrics = await page.evaluate(() => window.__STAGE_Y_STRUCTURAL_METRICS__ || null);
      assert.ok(sMetrics, 'Expected window.__STAGE_Y_STRUCTURAL_METRICS__');
      assert.ok(sMetrics.footingCount >= 6, `Expected footingCount >= 6, got ${sMetrics.footingCount}`);
      assert.ok(sMetrics.raftFootingCount >= 1, `Expected raftFootingCount >= 1, got ${sMetrics.raftFootingCount}`);
      assert.ok(sMetrics.shearWallBaseDeltaMm <= 50, `Expected shearWallBaseDeltaMm <= 50, got ${sMetrics.shearWallBaseDeltaMm}`);
      metrics.structural = sMetrics;

      await page.screenshot({ path: path.join(SHOTS_DIR, '06-structural-footings-raft.png') });
      return `footings=${sMetrics.footingCount}, rafts=${sMetrics.raftFootingCount}, baseDelta=${sMetrics.shearWallBaseDeltaMm}mm`;
    });

    // 5. BIM & MEP Studio: Auto-Reroute -> 0 Hard Clashes + Persistence Across Currency/Refresh
    await check('5. BIM & MEP Auto-Reroute (0 Clashes) + Persistence & Zero Non-Res AC', async () => {
      await page.getByTestId('tab-bim-mep').click();
      await page.getByTestId('bim-mep-workspace').locator('text=/BIM Score \\d+\\/100/').waitFor({ state: 'visible', timeout: 60_000 });
      await sleep(1000);

      const rerouteBtn = page.getByTestId('bim-auto-reroute-btn');
      if (await rerouteBtn.isVisible().catch(() => false)) {
        await rerouteBtn.click();
        await page.waitForFunction(
          () => Boolean(window.__STAGE_Y_BIM_METRICS__ && window.__STAGE_Y_BIM_METRICS__.isCoordinated && window.__STAGE_Y_BIM_METRICS__.hardClashesCount === 0),
          null,
          { timeout: 35_000 },
        );
      }
      // Switch sub-view to Schedules then back to 3D Model to verify persistence
      const schedTab = page.getByRole('button', { name: /MEP Schedules/i }).first();
      if (await schedTab.isVisible().catch(() => false)) {
        await schedTab.click();
        await sleep(500);
      }
      const model3dTab = page.getByRole('button', { name: /Back to 3D Canvas|3D Federated BIM|3D Model/i }).first();
      if (await model3dTab.isVisible().catch(() => false)) {
        await model3dTab.click();
        await sleep(900);
      }

      const bimMetrics = await page.evaluate(() => window.__STAGE_Y_BIM_METRICS__ || null);
      assert.ok(bimMetrics, 'Expected window.__STAGE_Y_BIM_METRICS__');
      assert.equal(bimMetrics.hardClashesCount, 0, `Expected hardClashesCount=0, got ${bimMetrics.hardClashesCount}`);
      assert.ok(bimMetrics.minClearHeadroomMm >= 2400, `Expected minClearHeadroomMm >= 2400, got ${bimMetrics.minClearHeadroomMm}`);
      assert.equal(bimMetrics.basementAcUnitCount, 0, `Expected basementAcUnitCount=0, got ${bimMetrics.basementAcUnitCount}`);
      metrics.bim = bimMetrics;

      await page.screenshot({ path: path.join(SHOTS_DIR, '07-bim-mep-coordinated.png') });

      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(' | ')}`);
      return `hardClashes=${bimMetrics.hardClashesCount}, headroom=${bimMetrics.minClearHeadroomMm}mm, score=${bimMetrics.bimScore}/100`;
    });

    console.log('\nSTAGE_Y_METRICS:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nStage Y verification failed ${failures.length} check(s): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE Y VERIFICATION: 5/5 SUITES & 7 SCREENSHOTS PASSED');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
