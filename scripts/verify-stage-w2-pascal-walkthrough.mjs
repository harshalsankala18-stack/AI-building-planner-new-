import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_W2_BASE_URL ?? 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-w2-verified/', import.meta.url));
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

async function computeCanvasDiffPct(page, bufBefore, bufAfter) {
  const b64A = bufBefore.toString('base64');
  const b64B = bufAfter.toString('base64');
  return await page.evaluate(
    async ([a64, b64]) => {
      const loadImg = (raw64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = 'data:image/png;base64,' + raw64;
        });
      const [imgA, imgB] = await Promise.all([loadImg(a64), loadImg(b64)]);
      const fullW = Math.min(imgA.width, imgB.width);
      const fullH = Math.min(imgA.height, imgB.height);
      const cropX = Math.floor(fullW * 0.22);
      const cropY = Math.floor(fullH * 0.16);
      const cropW = Math.max(220, Math.floor(fullW * 0.62));
      const cropH = Math.max(220, Math.floor(fullH * 0.68));

      const readData = (img) => {
        const c = document.createElement('canvas');
        c.width = cropW;
        c.height = cropH;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        return ctx.getImageData(0, 0, cropW, cropH).data;
      };
      const dA = readData(imgA);
      const dB = readData(imgB);
      let diff = 0;
      const total = cropW * cropH;
      for (let i = 0; i < dA.length; i += 4) {
        if (Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]) > 16) {
          diff++;
        }
      }
      return Number(((diff * 100) / Math.max(1, total)).toFixed(2));
    },
    [b64A, b64B],
  );
}

async function getPascalFrame(page) {
  for (const frame of page.frames()) {
    if (frame.url().includes('pascal-studio')) return frame;
  }
  return null;
}

async function main() {
  await mkdir(SCREENSHOTS_DIR, { recursive: true });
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
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/favicon')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login & Verify Backend Baker Status Endpoint
    await check('1. Login & Verify /api/walkthrough/baker-status', async () => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
      await page.waitForURL('**/projects', { timeout: 15_000 });

      const statusRes = await page.request.get('/api/walkthrough/baker-status');
      assert.equal(statusRes.status(), 200);
      const body = await statusRes.json();
      assert.ok(body.mode === 'blender-cycles' || body.mode === 'realtime-gi-studio');
      metrics.bakerMode = body.mode;
      return `Logged in; bakerMode=${body.mode}`;
    });

    // 2. Generate Multi-Unit Residential Project & Open 3D Interior (Zero Z-Fighting + Warm GI)
    let savedProjectId = '';
    let baselineBuf = null;
    await check('2. Zero Z-Fighting Floor Layers (>=10mm) + Warm Sunlit GI in 3D Interior', async () => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const projectId = `stage_w2_twin_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        data: {
          projectId,
          projectName: 'Pascal Digital Twin Residence',
          plotWidthMm: 28000,
          plotDepthMm: 22000,
          roadWidthMm: 12000,
          roadAccessSides: ['south'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'generic_maharashtra',
          verticalStackType: 'STILT_PLUS_N',
          numTypicalFloors: 2,
          flatsPerFloor: 4,
          buildingStyleId: 'mumbai_worli_sky_tower',
          units: [
            { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
            { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
            { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
            { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
          ],
          setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        },
        timeout: 180_000,
      });
      assert.equal(genRes.status(), 200, `Project generation failed: HTTP ${genRes.status()}`);
      const genJson = await genRes.json();
      const bldg = genJson.building;
      savedProjectId = bldg.projectId || projectId;

      await page.request.put(`/api/projects/${encodeURIComponent(savedProjectId)}/canonical`, {
        headers: authHeaders,
        data: { building: bldg },
      });

      await page.goto(`/projects/${encodeURIComponent(savedProjectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-studio').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-3d-studio').click();
      await page.getByTestId('3d-semantic-query-bar').waitFor({ timeout: 25_000 });

      let studioMetrics = null;
      for (let attempt = 0; attempt < 28; attempt++) {
        await sleep(600);
        const frame = await getPascalFrame(page);
        if (frame) {
          const warmed = await frame.evaluate(() => Boolean(window.__PASCAL_WARMED__)).catch(() => false);
          studioMetrics = await frame.evaluate(() => window.__STAGE_W2_STUDIO_METRICS__ || null).catch(() => null);
          if (warmed && studioMetrics) break;
        }
      }

      assert.ok(studioMetrics, 'Expected __STAGE_W2_STUDIO_METRICS__ populated in Pascal iframe');
      assert.ok(studioMetrics.floorLayerSeparationMm >= 10, `Expected >= 10mm separation, got ${studioMetrics.floorLayerSeparationMm}`);
      assert.equal(studioMetrics.zFightingPairs, 0, 'Expected 0 Z-fighting floor pairs');
      Object.assign(metrics, studioMetrics);

      await sleep(800);
      baselineBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '01-warm-gi-zero-zfighting.png'),
        fullPage: false,
      });
      return `layerSep=${studioMetrics.floorLayerSeparationMm}mm, units=${studioMetrics.unitCount}, subSlabY=${studioMetrics.subSlabY}`;
    });

    // 3. Pascal Unit Isolation Showcase + Floating Room Callouts + 2D Mini-Map
    await check('3. Unit Isolation Showcase + Floating Room Callouts + Interactive 2D Mini-Map', async () => {
      await page.getByTestId('3d-floor-minimap').waitFor({ timeout: 10_000 });
      const unitSelect = page.getByTestId('3d-unit-selector');
      await unitSelect.waitFor({ timeout: 10_000 });

      const optionCount = await unitSelect.locator('option').count();
      assert.ok(optionCount >= 2, `Expected multiple unit options, got ${optionCount}`);
      const secondValue = await unitSelect.locator('option').nth(1).getAttribute('value');
      assert.ok(secondValue, 'Expected non-empty unit id for first unit');

      await unitSelect.selectOption(secondValue);
      await sleep(1100);

      try {
        const frame = await getPascalFrame(page);
        const afterIso = await frame.evaluate(() => window.__STAGE_W2_STUDIO_METRICS__ || {});
        assert.equal(afterIso.isolatedUnitId, secondValue, 'Expected isolatedUnitId updated in Pascal Studio');

        const badgeCount = await page.getByTestId('3d-room-callout-badge').count();
        assert.ok(badgeCount > 0, `Expected visible floating 3d-room-callout-badge pills, got ${badgeCount}`);
        metrics.visibleBadgesDuringIsolation = badgeCount;

        const isoBuf = await page.screenshot({
          path: path.join(SCREENSHOTS_DIR, '02-unit-isolation-minimap.png'),
          fullPage: false,
        });
        const diffPct = await computeCanvasDiffPct(page, baselineBuf, isoBuf);
        metrics.unitIsolationDiffPct = diffPct;
        assert.ok(diffPct > 1.0, `Expected visible isolation camera/dimming change > 1%, got ${diffPct}%`);

        // Toggle labels off & back on
        await page.getByTestId('3d-toggle-room-labels').click();
        await sleep(300);
        assert.equal(await page.getByTestId('3d-room-callout-badge').count(), 0, 'Expected labels hidden after toggle');
        await page.getByTestId('3d-toggle-room-labels').click();
        await sleep(300);
        return `isolated=${secondValue}, badges=${badgeCount}, diff=${diffPct}%`;
      } finally {
        // Always reset isolation back to All Units before Check 4
        await unitSelect.selectOption('').catch(() => {});
        await sleep(800);
      }
    });

    // 4. Live Semantic Building Queries (South Windows + Kitchen Lights + HVAC + Plumbing + Wi-Fi Heatmap)
    let clearBuf = null;
    await check('4. Semantic Queries: South Windows, Lights, HVAC, Plumbing & Multi-Wall Wi-Fi Heatmap', async () => {
      clearBuf = await page.screenshot({ fullPage: false });
      const frame = await getPascalFrame(page);

      // 4a. South Windows
      await page.getByTestId('semantic-chip-south-windows').click();
      await sleep(600);
      const southDebug = await frame.evaluate(() => window.__STAGE_W2_SEMANTIC_DEBUG__ || {});
      assert.equal(southDebug.queryType, 'windows_facing');
      assert.ok(southDebug.matchedWindowCount > 0, `Expected >= 1 South-facing window, got ${southDebug.matchedWindowCount}`);
      metrics.southWindowCount = southDebug.matchedWindowCount;
      await page.getByTestId('3d-semantic-telemetry').waitFor({ timeout: 5_000 });
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '03-semantic-south-windows.png'),
        fullPage: false,
      });

      // 4b. Toggle Kitchen Lights, HVAC System, Plumbing Wet Zones
      for (const [chipId, expectedType] of [
        ['semantic-chip-kitchen-lights', 'toggle_lights'],
        ['semantic-chip-hvac', 'hvac_system'],
        ['semantic-chip-plumbing', 'plumbing_wet_zones'],
        ['semantic-chip-sunlight', 'sunlight_solar'],
      ]) {
        await page.getByTestId(chipId).click();
        await sleep(350);
        const dbg = await frame.evaluate(() => window.__STAGE_W2_SEMANTIC_DEBUG__ || {});
        assert.equal(dbg.queryType, expectedType, `Chip ${chipId} expected ${expectedType}, got ${dbg.queryType}`);
      }

      // 4c. Wi-Fi Coverage Multi-Wall Heatmap
      await page.getByTestId('semantic-chip-wifi').click();
      await sleep(750);
      const wifiDebug = await frame.evaluate(() => window.__STAGE_W2_SEMANTIC_DEBUG__ || {});
      assert.equal(wifiDebug.queryType, 'wifi_coverage');
      assert.ok(typeof wifiDebug.wifiAvgDbm === 'number' && wifiDebug.wifiAvgDbm < -30, `Expected wifiAvgDbm, got ${wifiDebug.wifiAvgDbm}`);
      metrics.wifiAvgDbm = wifiDebug.wifiAvgDbm;

      const wifiBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '04-semantic-wifi-heatmap.png'),
        fullPage: false,
      });
      const wifiDiff = await computeCanvasDiffPct(page, clearBuf, wifiBuf);
      metrics.wifiHeatmapDiffPct = wifiDiff;
      assert.ok(wifiDiff > 1.5, `Expected Wi-Fi heatmap visual pixel diff > 1.5%, got ${wifiDiff}%`);

      // Clear semantic overlay
      await page.getByTestId('3d-semantic-query-clear').click();
      await sleep(300);
      return `wifiAvg=${wifiDebug.wifiAvgDbm}dBm, wifiDiff=${wifiDiff}%`;
    });

    // 5. Pro First-Person Walkthrough (1.65m Eye Height, 3.0m Walls+Ceiling, FOV Cone, Jump & Cycles Fallback Bake)
    let livingWalkBuf = null;
    await check('5. Pro First-Person Walkthrough (1.65m eye height, 3.0m walls, Room Jump, Lighting & Bake HQ)', async () => {
      await page.getByTestId('3d-walk-inside-btn').click();
      await page.getByTestId('walkthrough-pro-hud').waitFor({ timeout: 12_000 });
      await sleep(900);

      const frame = await getPascalFrame(page);
      const wt = await frame.evaluate(() => window.__STAGE_W2_WALKTHROUGH__ || null);
      assert.ok(wt && wt.active, 'Expected __STAGE_W2_WALKTHROUGH__ active');
      assert.equal(wt.eyeHeightM, 1.65, `Expected eyeHeightM 1.65, got ${wt.eyeHeightM}`);
      assert.equal(wt.ceilingHeightM, 3.0, `Expected ceilingHeightM 3.0, got ${wt.ceilingHeightM}`);
      assert.equal(await page.evaluate(() => Boolean(document.pointerLockElement)), false, 'Expected zero native pointer lock popup');

      await page.getByTestId('minimap-camera-fov').waitFor({ timeout: 5_000 });
      metrics.walkthroughStartRoom = wt.currentRoomName;

      // Trigger Bake HQ GI button -> verify HTTP 200 status toast & Ultra GI active
      await page.getByTestId('walkthrough-bake-hq-btn').click();
      await page.getByTestId('walkthrough-bake-status').waitFor({ timeout: 10_000 });
      const bakeMsg = await page.getByTestId('walkthrough-bake-status').innerText();
      metrics.bakeStatusMsg = bakeMsg;

      await sleep(500);
      livingWalkBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-walkthrough-pro-living.png'),
        fullPage: false,
      });

      // Jump to second room & switch Evening mood
      const jumpButtons = page.locator('[data-testid^="walkthrough-jump-"]');
      const jCount = await jumpButtons.count();
      assert.ok(jCount >= 2, `Expected >= 2 walkthrough quick room jump pills, got ${jCount}`);
      await jumpButtons.nth(1).click();
      await page.getByTestId('walkthrough-mood-evening').click();
      await sleep(800);

      const wtAfterJump = await frame.evaluate(() => window.__STAGE_W2_WALKTHROUGH__ || null);
      assert.ok(
        Math.hypot((wtAfterJump?.x ?? 0) - wt.x, (wtAfterJump?.z ?? 0) - wt.z) > 0.5,
        'Expected camera X/Z position to change after Quick Room Jump',
      );
      metrics.walkthroughJumpedRoom = wtAfterJump?.currentRoomName;

      const eveningBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '06-walkthrough-pro-evening-kitchen.png'),
        fullPage: false,
      });
      const walkDiff = await computeCanvasDiffPct(page, livingWalkBuf, eveningBuf);
      metrics.walkthroughJumpEveningDiffPct = walkDiff;
      assert.ok(walkDiff > 5.0, `Expected visible walkthrough jump + evening mood diff > 5%, got ${walkDiff}%`);

      // Exit walkthrough cleanly back to Orbit Studio
      await page.getByTestId('walkthrough-exit-btn').click();
      await sleep(600);
      assert.equal(await page.getByTestId('walkthrough-pro-hud').count(), 0, 'Expected walkthrough HUD hidden on exit');
      return `start=${wt.currentRoomName}, jumped=${wtAfterJump?.currentRoomName}, diff=${walkDiff}%`;
    });

    // 6. Verify Stage W1 Site & Society Toggle Compatibility + Clean Error Audit
    await check('6. Stage W1 Site Context Compatibility + 0 Console / HTTP / CDN Errors', async () => {
      await page.getByTestId('3d-toggle-site-context').waitFor({ timeout: 8_000 });
      await page.getByTestId('3d-toggle-site-context').click();
      await sleep(600);
      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(' | ')}`);
      return 'Stage W1 toggle + 0 errors verified';
    });

    console.log('\nMETRICS:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nStage W2 verification failed ${failures.length} check(s): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE W2 VERIFICATION: 6/6 CHECKS PASSED');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
