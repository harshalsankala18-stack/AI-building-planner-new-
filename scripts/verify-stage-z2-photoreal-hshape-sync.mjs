import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_Z2_BASE_URL ?? 'http://localhost:3000';
const SHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-z2-verified/', import.meta.url));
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
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text().slice(0, 220));
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/favicon')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // Clear persisted wizard localStorage to validate cold-start collapsed state cleanly
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => localStorage.removeItem('argon_studio_store_wizard_v1'));
    await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
    await page.waitForURL('**/projects', { timeout: 15_000 });

    const authHeaders = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('argon_auth_session') || '{}');
      return s?.token ? { Authorization: `Bearer ${s.token}` } : {};
    });

    let generatedProjectId = '';

    // 1. Optional 24-style Gallery Collapsed by Default, Photoreal WebPs & Authoritative H-Shape Selection
    await check('1. Step 1 Optional Photoreal Style Gallery + Authoritative H-Shape Preservation', async () => {
      await page.goto('/projects/new', { waitUntil: 'domcontentloaded' });
      const toggleBtn = page.getByTestId('toggle-regional-style-gallery');
      await toggleBtn.waitFor({ state: 'visible', timeout: 15_000 });

      const expandedInitially = await toggleBtn.getAttribute('aria-checked');
      assert.equal(expandedInitially, 'false', 'Expected 24-style gallery to be collapsed (aria-checked=false) by default');
      assert.equal(await page.getByTestId('building-style-gallery').count(), 0, 'Gallery DOM must not be expanded initially');

      // Select H-Shape explicitly FIRST
      await page.getByTestId('shape-option-h_shape').click();
      await sleep(150);

      // Now expand optional regional style gallery and confirm 24 photoreal WebP cards load
      await toggleBtn.click();
      const gallery = page.getByTestId('building-style-gallery');
      await gallery.waitFor({ state: 'visible', timeout: 10_000 });

      const cardsCount = await gallery.locator('[data-testid^="style-card-"]').count();
      assert.equal(cardsCount, 24, `Expected 24 style cards inside expanded gallery, got ${cardsCount}`);

      // Scroll gallery images into view so lazy-loaded WebP thumbnails load cleanly
      await page.evaluate(async () => {
        const imgs = Array.from(document.querySelectorAll('[data-testid="building-style-gallery"] img'));
        for (const img of imgs) {
          img.loading = 'eager';
          img.scrollIntoView({ block: 'nearest' });
        }
      });
      await page.waitForFunction(() => {
        const imgs = Array.from(document.querySelectorAll('[data-testid="building-style-gallery"] img'));
        return imgs.length === 24 && imgs.every((img) => img.complete && img.naturalWidth >= 100 && img.src.includes('.webp'));
      }, null, { timeout: 20_000 });

      // Pick a style whose recommended shape is NOT h_shape, and verify H-Shape is NOT overwritten!
      await page.getByTestId('style-card-mumbai_worli_sky_tower').click();
      await sleep(200);
      assert.equal(await page.getByTestId('shape-option-h_shape').getAttribute('aria-pressed'), 'true', 'Selecting a style must NEVER overwrite explicit H-Shape selection');

      await gallery.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SHOTS_DIR, '01-step1-optional-gallery-and-hshape.png') });

      // Configure a 60m x 50m estate (Stage R1.5 bounded wing refit keeps H wings human-scaled) & navigate to Step 4
      const numInputs = page.locator('input[type="number"]');
      await numInputs.nth(0).fill('60');
      await numInputs.nth(1).fill('50');

      await page.getByRole('button', { name: /Continue to Step 02/i }).click();
      await page.getByRole('button', { name: /Continue to Step 03/i }).click();
      await page.getByRole('button', { name: /Continue to Step 04/i }).click();

      const summary = await page.getByTestId('step4-shape-summary').innerText();
      assert.match(summary, /Shape:\s*H-Shape/i, `Expected Step 4 summary to show Shape: H-Shape, got: ${summary}`);
      assert.ok(!/Shape:\s*Cruciform/i.test(summary), `Step 4 must NOT say Shape: Cruciform: ${summary}`);

      const promptVal = await page.getByTestId('architectural-prompt').inputValue();
      assert.match(promptVal, /H-Shape/i, 'Expected Step 4 prompt to include H-Shape massing line');

      await page.getByRole('button', { name: /Generate Architectural Project/i }).click();
      await page.waitForURL('**/projects/*', { timeout: 120_000 });
      await page.getByTestId('tab-2d-plan').waitFor({ state: 'visible', timeout: 60_000 });
      generatedProjectId = page.url().split('/projects/')[1]?.split('?')[0] ?? '';
      return `projectId=${generatedProjectId}, step4=${summary.replace(/\s+/g, ' ').trim()}`;
    });

    // 2. True H-Shape 2D Plan, Auto-Solve Structure & 1:1 CAD Editor Sync
    await check('2. True H-Shape Twin Wings + Auto-Solve Structure + 1:1 CAD Editor Sync', async () => {
      await page.getByTestId('tab-2d-plan').click();
      await page.locator('svg.floor-plan:visible').first().waitFor({ state: 'visible', timeout: 25_000 });

      const canonRes = await page.request.get(`/api/projects/${encodeURIComponent(generatedProjectId)}/canonical`, { headers: authHeaders });
      assert.equal(canonRes.status(), 200, 'Canonical building should be synced on backend');
      const canonJson = await canonRes.json();
      const bldg = canonJson.building;
      const resFloor = bldg.floors.find((f) => f.floorUse === 'RESIDENTIAL' || (f.apartmentUnits?.length ?? 0) > 0);
      assert.ok(resFloor, 'Residential floor missing');
      assert.equal(resFloor.buildingShape, 'h_shape', `Expected floor buildingShape h_shape, got ${resFloor.buildingShape}`);
      assert.equal(bldg.metadata?.generationBrief?.buildingMassingShape, 'H_SHAPE_WING');
      const courts = resFloor.rooms.filter((r) => Array.isArray(r.tags) && r.tags.includes('recess:perimeter'));
      assert.ok(courts.length >= 2, `Expected >= 2 H-shape perimeter courtyards (front & rear), got ${courts.length}`);
      await page.screenshot({ path: path.join(SHOTS_DIR, '02-2d-hshape-plan.png') });

      // Run Auto-Solve Structure
      const solveResPromise = page.waitForResponse((r) => r.url().includes('/auto-solve-structure') && r.request().method() === 'POST', { timeout: 20_000 });
      await page.getByTestId('toggle-auto-solve-structure-btn').click();
      const solveRes = await solveResPromise;
      assert.equal(solveRes.status(), 200, `Auto-Solve endpoint failed: ${solveRes.status()}`);
      const solveJson = await solveRes.json();
      assert.ok(solveJson.columnCount > 0 && solveJson.beamCount > 0, 'Expected aligned columns & beams');

      const toastText = await page.getByTestId('studio-toast').innerText();
      assert.match(toastText, /Structure aligned: \d+ columns, \d+ beams · 0 clashes/, `Unexpected toast: ${toastText}`);
      await sleep(350);
      await page.screenshot({ path: path.join(SHOTS_DIR, '03-2d-auto-solve-structure.png') });

      // Switch to CAD Editor and verify synced DXF layers & H-Shape courtyard annotations
      await page.getByTestId('tab-cad-editor').click();
      await page.locator('iframe[title="CAD Studio"]').waitFor({ state: 'visible', timeout: 20_000 });
      const dxfRes = await page.request.get(`/api/projects/${encodeURIComponent(generatedProjectId)}/cad-dxf/${encodeURIComponent(resFloor.id)}`, { headers: authHeaders });
      assert.equal(dxfRes.status(), 200);
      const dxfDoc = await dxfRes.json();
      assert.ok(dxfDoc.dxfText.includes('S-COLS') && dxfDoc.dxfText.includes('S-BEAM') && dxfDoc.dxfText.includes('A-WALL-EXT'), 'Missing synced CAD layers');
      assert.ok(dxfDoc.dxfText.includes('OPEN COURTYARD'), 'Expected H-Shape OPEN COURTYARD label synced into CAD DXF');
      await sleep(2200);
      await page.screenshot({ path: path.join(SHOTS_DIR, '04-cad-hshape-synced.png') });

      return `courts=${courts.length}, ${toastText}`;
    });

    // 3. 3D Interior Zero "Not joined" Badges
    await check('3. 3D Interior Zero "Not joined" Debug Badges', async () => {
      await page.getByTestId('tab-3d-studio').click();
      const iframeEl = page.locator('iframe[title="Pascal 3D Studio"]').first();
      await iframeEl.waitFor({ state: 'visible', timeout: 25_000 });
      const frame = await (await iframeEl.elementHandle())?.contentFrame();
      assert.ok(frame, 'Pascal 3D Studio frame missing');
      await frame.waitForFunction(
        () => Boolean(window.pascalSyncStatus?.synced && window.__THREE_SCENE__ && window.__PASCAL_WARMED__ && typeof window.__STAGE_Z2_INTERIOR_CLEAN__ === 'function'),
        null,
        { timeout: 60_000 },
      );
      await sleep(600);
      const cleanAudit = await frame.evaluate(() => window.__STAGE_Z2_INTERIOR_CLEAN__());
      assert.equal(cleanAudit.visibleOpenEndEls, 0, `Expected 0 visible open-wall-end DOM elements, got ${cleanAudit.visibleOpenEndEls}`);
      assert.equal(cleanAudit.visibleNotJoinedBadges, 0, `Expected 0 visible "Not joined" badges, got ${cleanAudit.visibleNotJoinedBadges}`);
      await page.screenshot({ path: path.join(SHOTS_DIR, '05-3d-interior-zero-not-joined.png') });
      return `openEndEls=${cleanAudit.visibleOpenEndEls}, notJoined=${cleanAudit.visibleNotJoinedBadges}`;
    });

    // 4. Photoreal 3D Building H-Shape + Golden/Dusk Illumination + >= 45 FPS
    await check('4. Photoreal 3D Building H-Shape (Golden + Dusk) & >= 45 FPS', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('building-3d-canvas').waitFor({ state: 'visible', timeout: 25_000 });
      await page.waitForFunction(
        () => typeof window.__STAGE_V2_BUILDING_METRICS__?.inspectCourtyards === 'function',
        null,
        { timeout: 20_000 },
      );

      const rays = await page.evaluate(() => window.__STAGE_V2_BUILDING_METRICS__.inspectCourtyards());
      assert.ok(rays.probes >= 18, `Expected >= 18 H-shape courtyard probes, got ${rays.probes}`);
      assert.equal(rays.blocked, 0, `Expected 0 blocked courtyard probes, got ${rays.blocked}`);

      const fpsSamples = [];
      for (let i = 0; i < 7; i++) {
        await sleep(450);
        fpsSamples.push(await page.evaluate(() => window.__STAGE_V2_BUILDING_METRICS__?.measuredFps ?? 0));
      }
      const medianFps = fpsSamples.sort((a, b) => a - b)[3];
      assert.ok(medianFps >= 45, `Expected median FPS >= 45, got ${medianFps} (samples: ${fpsSamples.join(',')})`);

      // Frame 3/4 architectural hero shot showing twin wings, open courtyards, balconies & glazed core bridge
      const isoBtn = page.getByRole('button', { name: 'Iso 3/4', exact: true });
      if (await isoBtn.isVisible().catch(() => false)) {
        await isoBtn.click();
        await sleep(550);
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, '06-3d-building-photoreal-hshape-golden.png') });

      // Open Sun & Shadows popover and switch lighting preset to Dusk for illuminated interiors & glass reflections
      const sunToggle = page.getByTestId('sketchup-shadows-toggle');
      if (await sunToggle.isVisible().catch(() => false)) {
        await sunToggle.click();
        await sleep(250);
      }
      const duskBtn = page.getByTestId('lighting-dusk');
      if (await duskBtn.isVisible().catch(() => false)) {
        await duskBtn.click();
        await sleep(800);
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, '07-3d-building-photoreal-hshape-dusk.png') });

      assert.equal(externalRequests.length, 0, `External requests detected: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(' | ')}`);

      return `probes=${rays.probes}, blocked=${rays.blocked}, medianFps=${medianFps}`;
    });

    if (failures.length > 0) {
      console.error(`Stage Z2 failed ${failures.length} check(s): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('STAGE Z2 VERIFICATION: 4/4 SUITES & 7 SCREENSHOTS PASSED');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
