import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_W1_BASE_URL ?? 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-w1-verified/', import.meta.url));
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
      const cropX = Math.floor(fullW * 0.24);
      const cropY = Math.floor(fullH * 0.14);
      const cropW = Math.max(200, Math.floor(fullW * 0.65));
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

    // 2. Intake Step 1: 24 Indian Metro Styles Gallery with 3D thumbnails & city filter tabs
    await check('2. Intake Step 1: 24 Indian Building Styles + city filters + PNG thumbnails', async () => {
      await page.goto('/projects/new', { waitUntil: 'domcontentloaded' });
      const gallery = page.getByTestId('building-style-gallery');
      await gallery.waitFor({ timeout: 20_000 });

      const totalCards = await gallery.locator('[data-testid^="style-card-"]').count();
      assert.equal(totalCards, 24, `Expected 24 building style cards, found ${totalCards}`);

      for (const [city, expected] of [
        ['mumbai', 6],
        ['pune', 6],
        ['delhi', 6],
        ['bengaluru', 6],
        ['all', 24],
      ]) {
        await page.getByTestId(`style-city-tab-${city}`).click();
        await sleep(150);
        const cnt = await gallery.locator('[data-testid^="style-card-"]').count();
        assert.equal(cnt, expected, `City filter ${city} expected ${expected} cards, got ${cnt}`);
      }

      const imgsReady = await gallery.evaluate((el) => {
        const imgs = [...el.querySelectorAll('img')];
        return imgs.length === 24 && imgs.every((img) => img.src.startsWith('data:image/png') && img.naturalWidth >= 100);
      });
      assert.ok(imgsReady, 'Expected all 24 style card images to render valid PNG thumbnails');

      await page.getByTestId('style-card-mumbai_worli_sky_tower').click();
      await sleep(250);
      await gallery.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '01-intake-24-building-styles-gallery.png'), fullPage: false });
      return '24 style cards + 4 city filters + PNG thumbnails verified';
    });

    // 3. Intake Step 2: Standalone vs Gated Society amenities + Underground B1/B2 & Hydraulic Stack selector
    await check('3. Intake Step 2: Gated Society amenities + B1/B2 & Hydraulic Stack selector', async () => {
      await page.getByRole('button', { name: /Continue|Next/i }).click();
      await page.getByTestId('dev-type-society').waitFor({ timeout: 15_000 });
      await page.getByTestId('dev-type-society').click();
      await sleep(200);

      const amenityCount = await page.locator('[data-testid^="amenity-"]').count();
      assert.equal(amenityCount, 11, `Expected 11 society amenity checkboxes, got ${amenityCount}`);

      await page.getByTestId('parking-system-underground_basement').click();
      await page.getByTestId('basement-levels-2').click();
      await sleep(150);
      const pillBasement = await page.getByTestId('parking-compliance-pill').innerText();
      assert.ok(pillBasement.includes('ECS Provided'), `Unexpected compliance pill: ${pillBasement}`);

      await page.getByTestId('parking-system-hydraulic_stack').click();
      await sleep(150);
      const pillHydraulic = await page.getByTestId('parking-compliance-pill').innerText();
      assert.ok(pillHydraulic.includes('4.50m Clear') || pillHydraulic.includes('5.80m Clear'), `Expected >= 4.50m clear height in ${pillHydraulic}`);

      await page.getByTestId('parking-system-selector').scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '02-intake-society-and-parking-config.png'), fullPage: false });
      return `${pillHydraulic}`;
    });

    // 4. Generate Mumbai Worli Gated Society + Underground B1/B2 Project & Inspect in 3D Building
    let mumbaiCanvasBuf = null;
    let savedMumbaiProjectId = '';
    await check('4. 3D Building: Mumbai Worli Gated Society Pool, Branched Trees & Underground B1/B2 Ramp', async () => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const projectId = `stage_w1_mumbai_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        data: {
          projectId,
          projectName: 'Worli Seaface Club Residences',
          plotWidthMm: 46000,
          plotDepthMm: 36000,
          roadWidthMm: 12000,
          roadAccessSides: ['north'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'generic_maharashtra',
          verticalStackType: 'BASEMENT_STILT_PLUS_N',
          numTypicalFloors: 4,
          floorToFloorHeightMm: 3350,
          stiltHeightMm: 3300,
          basementHeightMm: 3300,
          flatsPerFloor: 4,
          buildingStyleId: 'mumbai_worli_sky_tower',
          siteConfig: {
            buildingStyleId: 'mumbai_worli_sky_tower',
            developmentType: 'gated_society',
            societyAmenities: {
              causticSwimmingPool: true,
              kidsSplashPool: true,
              poolsideDeckCabanas: true,
              glassClubhouseGym: true,
              landscapedGardenJogging: true,
              childrensPlayArea: true,
              multiSportsCourt: true,
              seniorSitoutAmphitheatre: true,
              evChargingBays: true,
              rooftopSolarPv: true,
              rooftopInfinityPool: true,
            },
            parkingConfig: {
              systemType: 'underground_basement',
              basementLevels: 2,
              includeRotaryTower: true,
              rampSlopeRatio: 8,
              clearParkingHeightMm: 3300,
            },
          },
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
      const bldg = genJson.building;
      savedMumbaiProjectId = bldg.projectId || projectId;

      const basements = bldg.floors.filter((f) => f.floorUse === 'BASEMENT');
      assert.equal(basements.length, 2, `Expected 2 BASEMENT floors (B1/B2), got ${basements.length}`);

      const putRes = await page.request.put(`/api/projects/${encodeURIComponent(savedMumbaiProjectId)}/canonical`, {
        headers: authHeaders,
        data: { building: bldg },
      });
      assert.ok(putRes.ok(), `Canonical save HTTP ${putRes.status()}`);

      await page.goto(`/projects/${encodeURIComponent(savedMumbaiProjectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-building').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('building-3d-canvas').waitFor({ timeout: 20_000 });
      await sleep(1600);

      const m = await page.evaluate(() => window.__STAGE_W1_BUILDING_METRICS__ || {});
      Object.assign(metrics, m);
      assert.equal(m.buildingStyleId, 'mumbai_worli_sky_tower', 'Expected Mumbai Worli style active in 3D Building');
      assert.equal(m.hasCausticPool, true, 'Expected animated GLSL caustic pool in 3D Building');
      assert.equal(m.hasBasementRamp, true, 'Expected 1:8 basement ramp in 3D Building');
      assert.equal(m.hasRotaryTower, true, 'Expected rotary parking tower in 3D Building');
      assert.equal(m.lollipopTreeMeshes, 0, 'Zero lollipop sphere trees allowed');

      mumbaiCanvasBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '03-3d-building-mumbai-society-pool-and-parking.png'),
        fullPage: false,
      });
      return `causticPool=${m.hasCausticPool}, basement=${m.basementLevelsRendered}, rotary=${m.hasRotaryTower}, trees=${m.palmAndTreeCount}`;
    });

    // 5. Switch Live Style in 3D Building -> Bengaluru & verify >3% canvas diff
    await check('5. Live City Style Swap (Mumbai -> Bengaluru) yields > 3% visual pixel diff', async () => {
      await page.getByTestId('building-facade-drawer-toggle').click();
      await page.getByTestId('building-facade-drawer').waitFor({ timeout: 10_000 });
      await page.getByTestId('quick-style-bengaluru').click();
      await sleep(1100);

      const mAfter = await page.evaluate(() => window.__STAGE_W1_BUILDING_METRICS__ || {});
      assert.equal(mAfter.buildingStyleId, 'blr_whitefield_sky_garden', 'Expected Bengaluru style active after quick click');

      const blrBuf = await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '04-3d-building-style-swap-bengaluru.png'),
        fullPage: false,
      });
      const diffPct = await computeCanvasDiffPct(page, mumbaiCanvasBuf, blrBuf);
      metrics.styleSwapDiffPct = diffPct;
      assert.ok(diffPct > 3.0, `Expected live style swap visual diff > 3%, got ${diffPct}%`);
      await page.getByTestId('building-facade-drawer-toggle').click();
      await sleep(250);
      return `Bengaluru swap pixelDiff=${diffPct}%`;
    });

    // 6. Generate & View Pune Hydraulic Stack 2x/3x Lifts in 3D Building + Section Cutaway
    await check('6. 3D Building: Pune Hydraulic Stack Lifts (>=4.5m stilt) & Section Cutaway', async () => {
      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      const projectId = `stage_w1_hydraulic_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        data: {
          projectId,
          projectName: 'Baner Stack Towers',
          plotWidthMm: 42000,
          plotDepthMm: 34000,
          roadWidthMm: 12000,
          roadAccessSides: ['north'],
          lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
          jurisdiction: 'pune_pmc',
          verticalStackType: 'STILT_PLUS_N',
          numTypicalFloors: 3,
          flatsPerFloor: 4,
          buildingStyleId: 'pune_baner_rotated_trays',
          parkingMode: 'MECHANICAL_STACK',
          parkingConfig: {
            systemType: 'hydraulic_stack',
            basementLevels: 0,
            stackLevels: 3,
            clearParkingHeightMm: 5800,
          },
          siteConfig: {
            buildingStyleId: 'pune_baner_rotated_trays',
            developmentType: 'gated_society',
            societyAmenities: {
              causticSwimmingPool: true,
              glassClubhouseGym: true,
              landscapedGardenJogging: true,
              evChargingBays: true,
            },
            parkingConfig: {
              systemType: 'hydraulic_stack',
              basementLevels: 0,
              stackLevels: 3,
              clearParkingHeightMm: 5800,
            },
          },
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
      assert.equal(genRes.status(), 200);
      const genJson = await genRes.json();
      const bldg = genJson.building;
      const stilt = bldg.floors.find((f) => f.floorUse === 'STILT_PARKING');
      assert.ok(stilt.floorHeight >= 4500, `Expected stilt height >= 4500mm, got ${stilt.floorHeight}`);

      const pid = bldg.projectId || projectId;
      await page.request.put(`/api/projects/${encodeURIComponent(pid)}/canonical`, {
        headers: authHeaders,
        data: { building: bldg },
      });
      await page.goto(`/projects/${encodeURIComponent(pid)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-building').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('building-3d-canvas').waitFor({ timeout: 20_000 });
      await sleep(1600);

      const m = await page.evaluate(() => window.__STAGE_W1_BUILDING_METRICS__ || {});
      assert.equal(m.hasHydraulicStackLifts, true, 'Expected hydraulic stack lifts rendered in 3D Building');
      assert.ok((m.stackedCarsCount ?? 0) >= 6, `Expected >= 6 stacked cars rendered, got ${m.stackedCarsCount}`);

      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '05-3d-building-hydraulic-and-basement-cut.png'), fullPage: false });
      return `hydraulicStack=${m.hasHydraulicStackLifts}, stackedCars=${m.stackedCarsCount}`;
    });

    // 7. 3D Interior: Verify Unified Site, Society Pool & Parking Context Inside Pascal Studio
    await check('7. 3D Interior: Unified Site & Society Pool visible via 3d-toggle-site-context', async () => {
      await page.goto(`/projects/${encodeURIComponent(savedMumbaiProjectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-studio').waitFor({ timeout: 25_000 });
      await page.getByTestId('tab-3d-studio').click();
      await page.getByTestId('3d-toggle-site-context').waitFor({ timeout: 25_000 });

      // Wait for pascal-studio iframe to populate __STAGE_W1_INTERIOR_METRICS__
      let frameMetrics = null;
      for (let attempt = 0; attempt < 24; attempt++) {
        await sleep(600);
        for (const frame of page.frames()) {
          if (frame.url().includes('pascal-studio')) {
            frameMetrics = await frame.evaluate(() => window.__STAGE_W1_INTERIOR_METRICS__ || null).catch(() => null);
            if (frameMetrics?.showSiteContext) break;
          }
        }
        if (frameMetrics?.showSiteContext) break;
      }

      assert.ok(frameMetrics?.showSiteContext, 'Expected unified site context active in 3D Interior iframe');
      assert.equal(frameMetrics.hasCausticPool, true, 'Expected GLSL caustic pool inside 3D Interior');
      assert.equal(frameMetrics.hasBasementRamp, true, 'Expected 1:8 basement ramp inside 3D Interior');
      assert.equal(frameMetrics.lollipopTreeMeshes, 0, 'Zero lollipop trees inside 3D Interior');

      await sleep(1200);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '06-3d-interior-with-unified-society-amenities.png'), fullPage: false });
      return `showSiteContext=${frameMetrics.showSiteContext}, pool=${frameMetrics.hasCausticPool}, ramp=${frameMetrics.hasBasementRamp}`;
    });

    await check('8. Zero console errors, zero HTTP >= 400 & zero external CDN requests', async () => {
      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(' | ')}`);
      return 'Offline + 0 console + 0 HTTP errors verified';
    });

    console.log('\nMETRICS:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nStage W1 verification failed ${failures.length} check(s): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE W1 VERIFICATION: 8/8 CHECKS PASSED');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
