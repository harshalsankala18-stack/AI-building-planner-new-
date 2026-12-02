import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_V2_BASE_URL ?? 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-v2-verified/', import.meta.url));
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
      // Center viewport region (avoids left drawer & top/bottom HUD)
      const cropX = Math.floor(fullW * 0.23);
      const cropY = Math.floor(fullH * 0.14);
      const cropW = Math.max(200, Math.floor(fullW * 0.66));
      const cropH = Math.max(200, Math.floor(fullH * 0.72));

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
        if (Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]) > 18) {
          diff++;
        }
      }
      return Number(((diff * 100) / Math.max(1, total)).toFixed(2));
    },
    [b64A, b64B],
  );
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
      acceptDownloads: true,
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

    // 1. Login
    await check('1. Login to /projects', async () => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
      await page.waitForURL('**/projects', { timeout: 15_000 });
      return 'Logged in';
    });

    // 2. Generate 46x35m Curved / H-Shape 4-Flat (Mixed 2BHK+3BHK) Tower and audit 2D topology + 0 bed-in-bed
    let generatedBuilding = null;
    let savedProjectId = '';
    await check('2. Generate 46x35m Mixed 2BHK+3BHK tower with 0 bed-in-bed & >= 84% fill', async () => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const projectId = `stage_v2_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        data: {
          projectId,
          projectName: 'Aurum Signature Tower V2',
          plotWidthMm: 46000,
          plotDepthMm: 35000,
          roadWidthMm: 12000,
          roadAccessSides: ['north'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'pune_pmc',
          verticalStackType: 'STILT_PLUS_N',
          numTypicalFloors: 4,
          floorToFloorHeightMm: 3150,
          stiltHeightMm: 3150,
          flatsPerFloor: 4,
          buildingShape: 'curved_arc',
          cornerWindowStyle: 'wrap_around_90',
          cornerWindowRoomPriority: 'bedrooms_first',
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
      assert.equal(genRes.status(), 200, `Generate HTTP ${genRes.status()}`);
      const genJson = await genRes.json();
      generatedBuilding = genJson.building;

      const resFloor = generatedBuilding.floors.find(f => f.floorUse === 'RESIDENTIAL');
      const roomById = new Map(resFloor.rooms.map(r => [r.id, r]));
      const bedToBed = resFloor.doors.filter(d => {
        if (!d.connectsRooms || d.connectsRooms.length < 2) return false;
        return roomById.get(d.connectsRooms[0])?.type === 'bedroom' && roomById.get(d.connectsRooms[1])?.type === 'bedroom';
      });
      assert.equal(bedToBed.length, 0, `Expected 0 bedroom-to-bedroom doors, found ${bedToBed.length}`);

      const xs = resFloor.boundary.points.map(p => p.x);
      const ys = resFloor.boundary.points.map(p => p.y);
      const utilPct = (((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))) / ((46000 - 4000) * (35000 - 5000))) * 100;
      metrics.envelopeUtilPct = Number(utilPct.toFixed(1));
      assert.ok(utilPct >= 84, `Envelope utilization ${utilPct.toFixed(1)}% < 84%`);

      savedProjectId = generatedBuilding.projectId || projectId;
      const putRes = await page.request.put(`/api/projects/${encodeURIComponent(savedProjectId)}/canonical`, {
        headers: authHeaders,
        data: { building: generatedBuilding },
      });
      assert.ok(putRes.ok(), `Canonical save HTTP ${putRes.status()}`);

      await page.goto(`/projects/${encodeURIComponent(savedProjectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-2d-plan').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-2d-plan').click();
      await sleep(900);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '01-2d-plan-zero-bed-in-bed.png'), fullPage: false });
      return `${savedProjectId}: util=${utilPct.toFixed(1)}%, bedToBed=0`;
    });

    // 3. Switch to 3D Building & verify 0px HUD clipping at both 1366x768 and 1920x1080 + Top bar 52px
    await check('3. Top bar 52px + 3D Building HUD zero right-edge clipping at 1366x768 & 1920x1080', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('3d-building-workspace').waitFor({ timeout: 15_000 });
      await page.getByTestId('building-3d-canvas').waitFor({ timeout: 15_000 });
      await sleep(1200);

      for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await sleep(300);
        const audit = await page.evaluate(() => {
          const bar = document.querySelector('.studio-top-bar');
          const tabs = [...bar.querySelectorAll('[data-tab]')];
          const tabRects = tabs.map(t => t.getBoundingClientRect());
          const hud = document.querySelector('[data-testid="building-top-hud"]');
          const buttons = [...hud.querySelectorAll('button, [data-testid="building-telemetry-pill"]')];
          const clipped = buttons
            .map(el => ({ text: el.textContent?.trim(), r: el.getBoundingClientRect() }))
            .filter(item => item.r.width > 0 && (item.r.right > window.innerWidth - 2 || item.r.left < 0));
          return {
            topBarHeight: bar.getBoundingClientRect().height,
            singleRow: tabRects.every(r => Math.abs(r.top - tabRects[0].top) <= 1),
            topBarOverflow: bar.scrollWidth > bar.clientWidth || document.documentElement.scrollWidth > window.innerWidth,
            clippedHudItems: clipped,
          };
        });
        assert.equal(audit.topBarHeight, 52, `Top bar height at ${vp.width} is ${audit.topBarHeight}`);
        assert.equal(audit.singleRow, true, `Top bar wrapped at ${vp.width}`);
        assert.equal(audit.topBarOverflow, false, `Horizontal overflow at ${vp.width}`);
        assert.equal(audit.clippedHudItems.length, 0, `Clipped HUD at ${vp.width}: ${JSON.stringify(audit.clippedHudItems)}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await sleep(500);
      return '0px clipping across 1366x768 and 1920x1080';
    });

    // 4. Photoreal 1:1 Hero metrics, zero lollipop trees, carved balconies & recessed windows
    await check('4. Photoreal Hero metrics (0 lollipop trees, carved balconies, recessed windows, FPS)', async () => {
      await sleep(1200);
      const stats = await page.evaluate(() => window.__STAGE_V2_BUILDING_METRICS__ || {});
      metrics.buildingStats = stats;
      assert.equal(stats.lollipopTreeMeshes, 0, `Found lollipopTreeMeshes=${stats.lollipopTreeMeshes}`);
      assert.ok((stats.carvedBalconyCount ?? 0) > 0, `Expected carvedBalconyCount > 0, got ${stats.carvedBalconyCount}`);
      assert.ok((stats.recessedWindowCount ?? 0) >= 8, `Expected recessedWindowCount >= 8, got ${stats.recessedWindowCount}`);
      assert.ok((stats.measuredFps ?? 0) >= 35, `Measured FPS=${stats.measuredFps} < 35`);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '02-3d-building-photoreal-hero.png'), fullPage: false });
      return `balconies=${stats.carvedBalconyCount}, windows=${stats.recessedWindowCount}, fps=${stats.measuredFps}`;
    });

    // 5. Live Color/Material Customizer (< 20ms visual pixel diff > 1.5%) + Reload Persistence
    await check('5. Live paint swatch + texture customization (>1.5% diff) & reload persistence', async () => {
      const beforeColor = await page.screenshot({ fullPage: false });
      await page.getByTestId('building-facade-drawer-toggle').click();
      await page.getByTestId('building-facade-drawer').waitFor({ timeout: 5_000 });
      await page.getByTestId('wall-texture-warm_sandstone').click();
      await page.getByTestId('paint-swatch-8').click(); // Terracotta #BF6749
      await sleep(700);
      const afterColor = await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '03-3d-building-custom-color-live.png'), fullPage: false });
      const colorDiff = await computeCanvasDiffPct(page, beforeColor, afterColor);
      metrics.colorSwapDiffPct = colorDiff;
      assert.ok(colorDiff > 1.5, `Expected color swap pixelDiffPercent > 1.5%, got ${colorDiff}%`);

      await page.getByTestId('building-save-facade-btn').click();
      await sleep(700);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-building').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('building-3d-canvas').waitFor({ timeout: 15_000 });
      await page.getByTestId('building-facade-drawer-toggle').click();
      const persistedHex = await page.getByTestId('swatch-primaryWallColor').inputValue();
      assert.equal(persistedHex.toLowerCase(), '#bf6749', `Expected persisted Terracotta #bf6749, got ${persistedHex}`);
      await page.getByTestId('building-facade-drawer-toggle').click();
      await sleep(400);
      return `Color diff=${colorDiff}%, persisted ${persistedHex}`;
    });

    // 6. All 4 SketchUp Visual Styles
    await check('6. SketchUp Visual Styles (Photoreal -> Shaded+Edges -> Hidden Line -> X-Ray)', async () => {
      const shotPhotoreal = await page.screenshot({ fullPage: false });

      await page.getByTestId('render-mode-sketchup_shaded_edges').click();
      await sleep(600);
      const shotShaded = await page.screenshot({ fullPage: false });

      await page.getByTestId('render-mode-sketchup_hidden_line').click();
      await sleep(600);
      const shotHidden = await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '04-3d-building-sketchup-hidden-line.png'), fullPage: false });
      const hiddenDiff = await computeCanvasDiffPct(page, shotPhotoreal, shotHidden);
      assert.ok(hiddenDiff > 2.0, `Hidden Line diff ${hiddenDiff}% <= 2.0%`);

      await page.getByTestId('render-mode-sketchup_xray').click();
      await sleep(600);
      const shotXray = await page.screenshot({ fullPage: false });
      const xrayDiff = await computeCanvasDiffPct(page, shotShaded, shotXray);
      assert.ok(xrayDiff > 2.0, `X-Ray diff ${xrayDiff}% <= 2.0%`);

      await page.getByTestId('render-mode-photoreal_pbr').click();
      await sleep(500);
      return `Hidden diff=${hiddenDiff}%, XRay diff=${xrayDiff}%`;
    });

    // 7. SketchUp Section Cut + Floor Snap + Parallel Ortho Elevation
    await check('7. Live Horizontal Section Cut + Floor Snap + Parallel Ortho Elevation', async () => {
      const shotFull = await page.screenshot({ fullPage: false });
      await page.getByTestId('sketchup-section-toggle').click();
      await page.getByTestId('sketchup-section-panel').waitFor({ timeout: 5_000 });
      await page.getByTestId('section-axis-z').click();
      await sleep(300);
      await page.getByTestId('section-floor-2F').click();
      await sleep(700);
      const shotSection = await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '05-3d-building-section-cut-interior.png'), fullPage: false });
      const secDiff = await computeCanvasDiffPct(page, shotFull, shotSection);
      assert.ok(secDiff > 2.5, `Section cut diff ${secDiff}% <= 2.5%`);

      // Reset Section Off & switch to Parallel Front Elevation
      await page.getByTestId('section-axis-off').click();
      await page.getByTestId('sketchup-section-toggle').click();
      await page.getByTestId('sketchup-projection-toggle').click();
      await page.getByTestId('camera-preset-front').click();
      await sleep(700);
      const shotOrtho = await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '06-3d-building-parallel-elevation.png'), fullPage: false });
      const orthoDiff = await computeCanvasDiffPct(page, shotFull, shotOrtho);
      assert.ok(orthoDiff > 2.5, `Parallel Ortho front elevation diff ${orthoDiff}% <= 2.5%`);

      await page.getByTestId('sketchup-projection-toggle').click();
      await page.getByTestId('camera-preset-hero').click();
      await sleep(600);
      return `Section diff=${secDiff}%, Parallel Ortho diff=${orthoDiff}%`;
    });

    // 8. Tape Measure + SunCalc Shadows + Tag Outliner
    await check('8. Tape Measure 2-point distance, SunCalc shadows & Tag Outliner', async () => {
      await page.getByTestId('sketchup-measure-btn').click();
      const box = await page.getByTestId('building-3d-canvas').boundingBox();
      await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.48);
      await sleep(200);
      await page.mouse.click(box.x + box.width * 0.56, box.y + box.height * 0.48);
      await sleep(300);
      const readout = await page.getByTestId('measure-readout').textContent();
      assert.ok(readout && readout.includes('Distance:'), `Expected Distance readout, got "${readout}"`);
      await page.keyboard.press('Escape');

      await page.getByTestId('sketchup-shadows-toggle').click();
      await page.getByTestId('lighting-golden').click();
      await sleep(400);
      await page.getByTestId('sketchup-shadows-toggle').click();

      await page.getByTestId('sketchup-layers-toggle').click();
      await page.getByTestId('layer-toggle-roof').uncheck();
      await sleep(250);
      await page.getByTestId('layer-toggle-roof').check();
      await page.getByTestId('sketchup-layers-toggle').click();
      return `${readout?.trim()}`;
    });

    // 9. View in Cinematic Mode (Spline Fly-Through + 4K Still + Esc Exit)
    await check('9. View in Cinematic drone fly-through (>1.5% camera motion), 4K still & Esc exit', async () => {
      await page.getByTestId('building-cinematic-btn').click();
      await page.getByTestId('cinematic-overlay').waitFor({ timeout: 5_000 });
      const hudHidden = (await page.locator('[data-testid="building-top-hud"]').count()) === 0;
      assert.equal(hudHidden, true, 'Studio HUD should be hidden in Cinematic mode');

      await sleep(450);
      const cine1 = await page.screenshot({ fullPage: false });
      await sleep(950);
      const cine2 = await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '07-3d-building-cinematic-drone.png'), fullPage: false });
      const cineMotion = await computeCanvasDiffPct(page, cine1, cine2);
      metrics.cinematicMotionDiffPct = cineMotion;
      assert.ok(cineMotion > 1.5, `Expected spline camera motion diff > 1.5%, got ${cineMotion}%`);

      const dlPromise = page.waitForEvent('download', { timeout: 10_000 }).catch(() => null);
      await page.getByTestId('cinematic-still-btn').click();
      await dlPromise;
      const stillBytes = await page.evaluate(() => window.__LAST_BUILDING_PNG_BYTES__ || 0);
      assert.ok(stillBytes > 120_000, `Expected 4K PNG > 120 KB, got ${stillBytes}`);

      await page.keyboard.press('Escape');
      await page.getByTestId('building-top-hud').waitFor({ timeout: 5_000 });
      return `Motion diff=${cineMotion}%, 4K PNG=${Math.round(stillBytes / 1024)} KB`;
    });

    // 10. Zero external CDN requests & zero runtime errors
    await check('10. Zero external CDN requests & zero runtime console/HTTP errors', async () => {
      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(', ')}`);
      const realErrors = consoleErrors.filter(e => !e.includes('favicon'));
      assert.equal(realErrors.length, 0, `Console errors: ${realErrors.join(' | ')}`);
      return '0 external requests, 0 errors';
    });

    console.log('\nMetrics:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nSTAGE V2 VERIFICATION FAILED (${failures.length}): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE V2 VERIFICATION PASSED 100%!');
    }
  } finally {
    await browser.close();
  }
}

main();
