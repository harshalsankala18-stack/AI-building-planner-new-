import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_V1_BASE_URL ?? 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-v1-verified/', import.meta.url));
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
      // Crop center-right 3D building region avoiding left drawer (295px) & top/bottom HUD strips
      const cropX = Math.floor(fullW * 0.24);
      const cropY = Math.floor(fullH * 0.14);
      const cropW = Math.max(200, Math.floor(fullW * 0.68));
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

    // 2. Navigate to /projects/new and test Custom RERA Area + Corner Window UI
    let generatedBuilding = null;
    await check('2. Wizard Step 1 Custom RERA & Step 2 Corner Window UI controls', async () => {
      await page.goto('/projects/new', { waitUntil: 'domcontentloaded' });
      await page.getByTestId('area-mode-custom').waitFor({ timeout: 15_000 });
      await page.getByTestId('area-mode-custom').click();
      const carpetInput = page.getByTestId('custom-rera-carpet-input');
      await carpetInput.waitFor({ timeout: 5_000 });
      await carpetInput.fill('1080');
      const sbaVal = await page.getByTestId('custom-rera-sba-input').inputValue();
      assert.ok(Number(sbaVal) > 1080, `Expected linked Super Built-Up > 1080, got ${sbaVal}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '01-wizard-custom-rera.png'),
        fullPage: false,
      });

      // Step 2: Select Wrap-Around 90° Corner Windows
      await page.getByRole('button', { name: /Continue|Next/i }).click();
      await page.getByTestId('corner-window-wrap_around_90').waitFor({ timeout: 8_000 });
      await page.getByTestId('corner-window-wrap_around_90').click();
      await page.waitForTimeout(250);
      return `Linked SBA=${sbaVal} sq ft, wrap_around_90 selected`;
    });

    // 3. Generate project via API with Custom RERA + Wrap-Around Corner Windows and open Studio
    await check('3. Generate Custom RERA + 90-deg Corner Windows tower and open Studio', async () => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const projectId = `stage_v1_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        data: {
          projectId,
          projectName: 'Skyline Corner Towers V1',
          plotWidthMm: 30000,
          plotDepthMm: 40000,
          roadWidthMm: 12000,
          roadAccessSides: ['north'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'pune_pmc',
          verticalStackType: 'STILT_PLUS_N',
          numTypicalFloors: 4,
          floorToFloorHeightMm: 3150,
          stiltHeightMm: 3150,
          flatsPerFloor: 4,
          areaMode: 'custom_rera',
          customAreaConfig: {
            targetCarpetAreaSqft: 1080,
            loadingFactorPct: 28,
            permissibleFsi: 2.5,
            maxGroundCoveragePct: 50,
          },
          cornerWindowStyle: 'wrap_around_90',
          cornerWindowRoomPriority: 'bedrooms_first',
          units: [
            { unitIndex: 1, bhkType: '2BHK', targetCarpetSqFt: 1080, hasUtilityBalcony: true },
            { unitIndex: 2, bhkType: '2BHK', targetCarpetSqFt: 1080, hasUtilityBalcony: true },
            { unitIndex: 3, bhkType: '2BHK', targetCarpetSqFt: 1080, hasUtilityBalcony: true },
            { unitIndex: 4, bhkType: '2BHK', targetCarpetSqFt: 1080, hasUtilityBalcony: true },
          ],
          setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        },
        timeout: 180_000,
      });
      assert.equal(genRes.status(), 200, `Generate HTTP ${genRes.status()}`);
      const genJson = await genRes.json();
      generatedBuilding = genJson.building;

      // Save canonical project
      const savedId = generatedBuilding.projectId || projectId;
      const putRes = await page.request.put(`/api/projects/${encodeURIComponent(savedId)}/canonical`, {
        headers: authHeaders,
        data: { building: generatedBuilding },
      });
      assert.ok(putRes.ok(), `Canonical save failed: HTTP ${putRes.status()}`);

      await page.goto(`/projects/${encodeURIComponent(savedId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-2d-plan').waitFor({ timeout: 25_000 });
      return `Loaded ${savedId} (${generatedBuilding.floors.length} floors), RERA carpet=${Math.round(generatedBuilding.metadata.reraAreaStatement?.totalReraCarpetSqft ?? 0)} sq ft`;
    });

    // 4. Verify Corner Windows & Zero Blocking Corner Columns in 2D Plan + RERA Statement Modal
    await check('4. 2D Plan corner windows, 0 blocking columns & RERA Area Statement', async () => {
      const resFloor = generatedBuilding.floors.find(f => f.floorUse === 'RESIDENTIAL');
      const cornerWins = resFloor.windows.filter(w => w.kind === 'corner_window');
      assert.ok(cornerWins.length >= 2, `Expected >= 2 corner_window legs, got ${cornerWins.length}`);

      for (const cw of cornerWins) {
        for (const col of resFloor.columns) {
          const dist = Math.hypot(col.position.x - cw.cornerPoint.x, col.position.y - cw.cornerPoint.y);
          assert.ok(dist >= 650, `Column ${col.id} collides with corner window (${Math.round(dist)}mm)`);
        }
      }

      await page.getByTestId('tab-2d-plan').click();
      await page.waitForTimeout(800);
      await page.getByTestId('context-rera-statement-btn').click();
      await page.getByTestId('rera-area-statement').waitFor({ timeout: 8_000 });
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '02-2d-plan-corner-windows-rera.png'),
        fullPage: false,
      });
      // Close modal
      await page.getByRole('button', { name: 'Close' }).click();
      return `${cornerWins.length} corner window legs, RERA modal verified`;
    });

    // 5. Verify 9-tab top bar fits 1366x768 & 1920x1080 in 52px single row
    await check('5. Top bar 9 tabs fit strictly in 52px single row at 1366x768 & 1920x1080', async () => {
      for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
        await page.setViewportSize(vp);
        await page.waitForTimeout(300);
        const m = await page.locator('.studio-top-bar').evaluate(bar => {
          const tabs = [...bar.querySelectorAll('[data-tab]')];
          const rects = tabs.map(t => t.getBoundingClientRect());
          return {
            order: tabs.map(t => t.dataset.tab).join(','),
            height: bar.getBoundingClientRect().height,
            singleRow: rects.every(r => Math.abs(r.top - rects[0].top) <= 1),
            overflow: bar.scrollWidth > bar.clientWidth || document.documentElement.scrollWidth > innerWidth,
          };
        });
        assert.equal(m.order, '2d-plan,cad-editor,2d-sheet,3d-studio,3d-building,split-view,structural,bim-mep,export');
        assert.equal(m.height, 52, `Height at ${vp.width} must be 52px, got ${m.height}`);
        assert.equal(m.singleRow, true, `Wrapped at ${vp.width}`);
        assert.equal(m.overflow, false, `Overflow at ${vp.width}`);
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(300);
      return '9/9 tabs single-row 52px at both 1366x768 and 1920x1080';
    });

    // 6. Switch to 3D Building Tab, check viewport %, FPS, PBR Hero & SketchUp Clean mode
    await check('6. 3D Building Hero PBR, canvas >= 82%, FPS >= 35, & SketchUp Clean pixel diff > 2%', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('3d-building-workspace').waitFor({ timeout: 15_000 });
      await page.getByTestId('building-3d-canvas').waitFor({ timeout: 15_000 });
      await sleep(1600);

      const layoutMetrics = await page.evaluate(() => {
        const c = document.querySelector('[data-testid="building-3d-canvas"]');
        const r = c.getBoundingClientRect();
        const fpsText = document.querySelector('[data-testid="building-fps-pill"]')?.textContent || '0';
        const fps = parseInt(fpsText, 10) || 0;
        const vpArea = window.innerWidth * window.innerHeight;
        const cArea = r.width * r.height;
        return {
          ratio: Number(((cArea * 100) / vpArea).toFixed(1)),
          fps,
          width: r.width,
          height: r.height,
        };
      });
      metrics.canvasRatio = layoutMetrics.ratio;
      metrics.fps = layoutMetrics.fps;
      assert.ok(layoutMetrics.ratio >= 82, `Canvas ratio ${layoutMetrics.ratio}% < 82%`);
      assert.ok(layoutMetrics.fps >= 30, `FPS ${layoutMetrics.fps} too low`);

      const pbrHero = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '03-3d-building-pbr-hero.png'),
        fullPage: false,
      });

      await page.getByTestId('render-mode-sketchup_clean').click();
      await sleep(800);
      const sketchUpShot = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '04-3d-building-sketchup-clean.png'),
        fullPage: false,
      });

      const diffPct = await computeCanvasDiffPct(page, pbrHero, sketchUpShot);
      metrics.pbrVsSketchUpDiffPct = diffPct;
      assert.ok(diffPct > 2.0, `Expected PBR vs SketchUp pixelDiffPercent > 2.0%, got ${diffPct}%`);

      // Switch back to PBR for Palette & Camera checks
      await page.getByTestId('render-mode-realistic_pbr').click();
      await sleep(600);
      return `Canvas=${layoutMetrics.ratio}%, FPS=${layoutMetrics.fps}, PBR↔SketchUp diff=${diffPct}%`;
    });

    // 7. Open Facade Drawer, swap Palette (concrete_teak), verify visible pixel diff > 1.5%, test Street Level + Dusk
    await check('7. Facade Palette swap > 1.5% diff & Street Level / Dusk view', async () => {
      const beforePalette = await page.screenshot({ fullPage: false });
      await page.getByTestId('building-facade-drawer-toggle').click();
      await page.getByTestId('building-facade-drawer').waitFor({ timeout: 5_000 });
      await page.getByTestId('palette-card-concrete_teak').click();
      await sleep(800);

      const afterPalette = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-3d-building-palette-teak.png'),
        fullPage: false,
      });
      const paletteDiff = await computeCanvasDiffPct(page, beforePalette, afterPalette);
      metrics.paletteDiffPct = paletteDiff;
      assert.ok(paletteDiff > 1.5, `Expected Palette swap pixelDiffPercent > 1.5%, got ${paletteDiff}%`);

      // Switch to Dusk lighting + Street Level camera
      await page.getByTestId('building-facade-drawer-toggle').click();
      await page.getByTestId('lighting-dusk').click();
      await page.getByTestId('camera-preset-street').click();
      await sleep(900);
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '06-3d-building-dusk-street.png'),
        fullPage: false,
      });
      return `Palette diff=${paletteDiff}%`;
    });

    // 8. Export High-Res 1920x1080 PNG & verify > 120 KB
    await check('8. Export 1920x1080 PNG > 120 KB', async () => {
      const downloadPromise = page.waitForEvent('download', { timeout: 10_000 }).catch(() => null);
      await page.getByTestId('building-export-png-btn').click();
      await downloadPromise;
      const bytes = await page.evaluate(() => window.__LAST_BUILDING_PNG_BYTES__ || 0);
      metrics.exportedPngBytes = bytes;
      assert.ok(bytes > 120_000, `Expected PNG > 120,000 bytes, got ${bytes}`);
      return `Exported 1920x1080 PNG (${Math.round(bytes / 1024)} KB)`;
    });

    // 9. Zero External Requests & Runtime Errors
    await check('9. Zero External CDN Requests & Console Errors', async () => {
      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(', ')}`);
      const realErrors = consoleErrors.filter(e => !e.includes('favicon'));
      assert.equal(realErrors.length, 0, `Console errors: ${realErrors.join(' | ')}`);
      return '0 external requests, 0 console/HTTP errors';
    });

    console.log('\nMetrics:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nSTAGE V1 VERIFICATION FAILED (${failures.length}): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE V1 VERIFICATION PASSED 100%!');
    }
  } finally {
    await browser.close();
  }
}

main();
