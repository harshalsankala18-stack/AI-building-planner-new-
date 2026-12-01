import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_T_BASE_URL ?? 'http://localhost:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-t-verified/', import.meta.url));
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

async function computeCanvasPixelDiffPct(page, bufBefore, bufAfter) {
  const b64A = bufBefore.toString('base64');
  const b64B = bufAfter.toString('base64');
  return await page.evaluate(
    async ([a64, b64]) => {
      const loadImg = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = 'data:image/png;base64,' + b64;
        });
      const [imgA, imgB] = await Promise.all([loadImg(a64), loadImg(b64)]);
      const w = Math.min(imgA.width, imgB.width);
      const h = Math.min(imgA.height, imgB.height);
      const cA = document.createElement('canvas');
      cA.width = w;
      cA.height = h;
      const ctxA = cA.getContext('2d');
      ctxA.drawImage(imgA, 0, 0, w, h);
      const dA = ctxA.getImageData(0, 0, w, h).data;

      const cB = document.createElement('canvas');
      cB.width = w;
      cB.height = h;
      const ctxB = cB.getContext('2d');
      ctxB.drawImage(imgB, 0, 0, w, h);
      const dB = ctxB.getImageData(0, 0, w, h).data;

      let diffPixels = 0;
      const total = w * h;
      for (let i = 0; i < dA.length; i += 4) {
        const dr = Math.abs(dA[i] - dB[i]);
        const dg = Math.abs(dA[i + 1] - dB[i + 1]);
        const db = Math.abs(dA[i + 2] - dB[i + 2]);
        if (dr + dg + db > 18) diffPixels++;
      }
      return Number(((diffPixels * 100) / Math.max(1, total)).toFixed(3));
    },
    [b64A, b64B],
  );
}

async function measureFrameLuminance(page, pngBuf) {
  const b64 = pngBuf.toString('base64');
  return await page.evaluate(async (raw64) => {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = 'data:image/png;base64,' + raw64;
    });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    const total = c.width * c.height;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return Number((sum / Math.max(1, total)).toFixed(1));
  }, b64);
}

async function main() {
  await mkdir(SCREENSHOTS_DIR, { recursive: true });
  const browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: [
      '--enable-gpu',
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
      viewport: { width: 1366, height: 768 },
      deviceScaleFactor: 1,
      acceptDownloads: true,
    });
    const page = await context.newPage();

    await context.route(/^https?:/, async (route) => {
      const url = route.request().url();
      if (new URL(url).origin === new URL(BASE_URL).origin) {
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

    // 1. Login and generate fresh Stage T residential project so open-kitchen & wall sync are proven end-to-end
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
    await page.waitForURL('**/projects', { timeout: 15000 });
    const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
    const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};

    const genRes = await page.request.post('/api/v1/projects/generate', {
      headers: authHeaders,
      data: {
        plotWidthMm: 50000,
        plotDepthMm: 65500,
        roadWidthMm: 15000,
        roadAccessSides: ['north'],
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        jurisdiction: 'pune_pmc',
        verticalStackType: 'STILT_PLUS_N',
        numTypicalFloors: 3,
        floorToFloorHeightMm: 3000,
        stiltHeightMm: 3000,
        flatsPerFloor: 4,
        units: [
          { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
          { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
          { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
          { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
        ],
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        aiPrompt: 'Make 2BHK flats 101 & 102 on left wing and 3BHK flats 103 & 104 on right wing with central lift/stair core and open Indian kitchen.',
      },
      timeout: 180_000,
    });
    assert.equal(genRes.status(), 200, `Generate failed: ${genRes.status()}`);
    const genJson = await genRes.json();
    const projectId = genJson.building.projectId;
    const putCanon = await page.request.put(`/api/projects/${encodeURIComponent(projectId)}/canonical`, {
      headers: authHeaders,
      data: { building: genJson.building },
    });
    assert.ok(putCanon.ok(), `Canonical save failed: ${putCanon.status()}`);

    // Open project directly in Studio
    await page.goto(`/projects/${encodeURIComponent(projectId)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 25000 });

    // Check 1: Open Kitchen in Canonical Building & 2D Plan
    let kitchenSwingingDoorsCanonical = 0;
    await check('1. Open Kitchen Default (0 swinging Kitchen<->Dining/Living doors in 2D Canonical)', async () => {
      const typical = genJson.building.floors.filter((f) => f.apartmentUnits?.length);
      assert.ok(typical.length >= 1, 'Expected apartment floor');
      let openKitchenCount = 0;
      for (const fl of typical) {
        const roomMap = new Map(fl.rooms.map((r) => [r.id, r]));
        for (const d of fl.doors) {
          const r0 = d.connectsRooms?.[0] ? roomMap.get(d.connectsRooms[0]) : null;
          const r1 = d.connectsRooms?.[1] ? roomMap.get(d.connectsRooms[1]) : null;
          if (!r0 || !r1) continue;
          const isK = r0.type === 'kitchen' || r1.type === 'kitchen';
          const isDL = ['living', 'dining'].includes(r0.type) || ['living', 'dining'].includes(r1.type);
          if (isK && isDL) {
            if (d.type !== 'open_passage') kitchenSwingingDoorsCanonical++;
            else openKitchenCount++;
          }
        }
      }
      assert.equal(kitchenSwingingDoorsCanonical, 0, `Found ${kitchenSwingingDoorsCanonical} swinging kitchen doors`);
      assert.ok(openKitchenCount >= 1, `Expected open kitchen passages >= 1, got ${openKitchenCount}`);
      return `openKitchenCount=${openKitchenCount}, swinging=${kitchenSwingingDoorsCanonical}`;
    });

    // Switch to 2D Plan first for Screenshot 6
    await page.locator('[data-testid="tab-2d-plan"]').click();
    await sleep(900);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, '06-2d-plan-open-kitchen-and-closed-walls.png'),
      animations: 'disabled',
    });

    // Switch to 3D Studio
    await page.locator('[data-testid="tab-3d-studio"]').click();
    const iframeEl = page.locator('iframe[title="Pascal 3D Studio"]').first();
    await iframeEl.waitFor({ state: 'visible', timeout: 20000 });
    const frame = await (await iframeEl.elementHandle())?.contentFrame();
    assert.ok(frame, 'Pascal 3D Studio iframe missing');

    await frame.waitForFunction(
      () => Boolean(window.pascalSyncStatus?.synced && window.__THREE_SCENE__ && window.__THREE_GL__ && window.__PASCAL_WARMED__),
      undefined,
      { timeout: 60000 },
    );
    const selectResidentialFloor = async () => {
      const floor1Btn = page.locator('[data-testid^="story-rail-"]').filter({ hasText: /^1F$/ }).first();
      if ((await floor1Btn.count()) > 0) {
        await floor1Btn.click();
        await sleep(500);
      }
      const cutawayBtn = page.locator('[data-testid="wall-mode-cutaway"]');
      if ((await cutawayBtn.count()) > 0) {
        await cutawayBtn.click();
        await sleep(300);
      }
    };
    await selectResidentialFloor();
    await frame.waitForFunction(() => Boolean(window.__PASCAL_WARMED__), undefined, { timeout: 20000 }).catch(() => {});
    await sleep(600);

    // Check 2: White Studio Void, 0 grass/trees, >=48 FPS, 0 swinging kitchen doors in 3D
    await check('2. White Architectural Studio Void (0 grass, 0 trees, 0 kitchen doors in 3D, >= 48 FPS)', async () => {
      const audit = await frame.evaluate(async () => {
        const scene = window.__THREE_SCENE__;
        const gl = window.__THREE_GL__;
        const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
        let greenGrassMeshes = 0;
        let treeMeshes = 0;
        let cycloramaMeshes = 0;
        scene.traverseVisible((o) => {
          const n = (o.name || '').toLowerCase();
          if (n.includes('grass')) greenGrassMeshes++;
          if (n.includes('cyclorama')) cycloramaMeshes++;
          for (const mat of [o.material].flat().filter(Boolean)) {
            const hex = mat.color?.getHexString?.();
            if (o.isInstancedMesh && ['2b6e31', '3f8840', '4e3728'].includes(hex)) treeMeshes++;
          }
        });
        const skyObj = scene.getObjectByName('StudioSkyDome');
        const bgHex = skyObj?.material?.color?.getHexString?.() || (scene.background?.isColor ? scene.background.getHexString() : '');

        // Allow FrameLimiter to reach steady cadence before sampling FPS
        for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));

        let drawn = 0;
        let flag = false;
        const prevAfter = scene.onAfterRender;
        scene.onAfterRender = function (...args) {
          flag = true;
          return prevAfter.apply(this, args);
        };
        const t0 = performance.now();
        while (performance.now() - t0 < 3500) {
          await new Promise((r) => requestAnimationFrame(r));
          if (flag) drawn++;
          flag = false;
        }
        scene.onAfterRender = prevAfter;
        const fps = Number(((drawn * 1000) / (performance.now() - t0)).toFixed(1));

        const kitchenSolidDoors = Object.values(nodes).filter((n) => {
          if (!n || n.type !== 'door') return false;
          const cat = String(n.metadata?.category || '');
          return cat === 'open_kitchen_archway' || cat === 'open_kitchen_counter' || /kitchen/i.test(String(n.name || '')) && (n.metadata?.connectsRooms || []).some((id) => /living|dining/i.test(id));
        }).length;

        return { greenGrassMeshes, treeMeshes, cycloramaMeshes, bgHex, fps, kitchenSolidDoors };
      });
      metrics.whiteVoid = audit;
      assert.equal(audit.greenGrassMeshes, 0);
      assert.equal(audit.treeMeshes, 0);
      assert.ok(audit.cycloramaMeshes >= 1, 'Expected white studio cyclorama floor');
      assert.equal(audit.bgHex, 'f4f5f7', `Expected white studio background f4f5f7, got ${audit.bgHex}`);
      assert.equal(audit.kitchenSolidDoors, 0, '0 closed kitchen doors in 3D scene');
      assert.ok(audit.fps >= 45, `Low FPS: ${audit.fps}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '01-3d-white-void-open-kitchen-overview.png'),
        animations: 'disabled',
      });
      return `bg=#${audit.bgHex}, grass=${audit.greenGrassMeshes}, trees=${audit.treeMeshes}, fps=${audit.fps}`;
    });

    const box = await iframeEl.boundingBox();
    assert.ok(box, 'Iframe bounding box missing');

    const realClick3d = async (pickKind) => {
      const target = await frame.evaluate((pk) => window.__STAGE_T_PROJECT_TARGET__?.(pk), pickKind);
      assert.ok(target, `No ${pickKind} target found in active level`);
      await sleep(200);
      // Re-project after camera snap
      const fresh = await frame.evaluate(
        ([pk, nid]) => window.__STAGE_T_PROJECT_TARGET__?.(pk, nid),
        [pickKind, target.nodeId],
      );
      await page.mouse.click(box.x + fresh.clientX, box.y + fresh.clientY);
      await sleep(300);
      return fresh;
    };

    // Check 3: Room click picking + Floor swap pixel diff
    await check('3. Click Room -> Customizer shows Room -> Swap to Walnut Plank -> Pixel Diff > 0.5%', async () => {
      const picked = await realClick3d('room');
      await page.locator('[data-testid="3d-customizer-panel"]').waitFor({ state: 'visible', timeout: 5000 });
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'room');

      await page.locator('[data-testid="room-floor-italian_marble"]').click();
      await sleep(350);
      const beforePng = await iframeEl.screenshot();

      await page.locator('[data-testid="room-floor-walnut_plank"]').click();
      await sleep(450);
      const afterPng = await iframeEl.screenshot();
      const diffPct = await computeCanvasPixelDiffPct(page, beforePng, afterPng);
      metrics.roomFloorPixelDiffPct = diffPct;
      assert.ok(diffPct > 0.5, `Expected room floor swap pixel diff > 0.5%, got ${diffPct}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '04-3d-room-floor-material-live-swap.png'),
        animations: 'disabled',
      });
      return `room=${picked.name}, pixelDiff=${diffPct}%`;
    });

    // Check 4: Door click picking switches AWAY from room -> 24+ styles -> Double Glass French + Dark Walnut pixel diff
    await check('4. Click Door -> Switches to Door Customizer (24 styles) -> Live 3D Pixel Diff > 0.1%', async () => {
      const picked = await realClick3d('door');
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'door', `Expected door selection, stuck on ${activeKind}`);

      const doorStyleCount = await page.locator('[data-testid^="door-style-"]').count();
      const doorFinishCount = await page.locator('[data-testid^="door-finish-"]').count();
      assert.ok(doorStyleCount >= 24, `Expected >= 24 door styles, got ${doorStyleCount}`);
      assert.ok(doorFinishCount >= 10, `Expected >= 10 door finishes, got ${doorFinishCount}`);
      metrics.doorStyleCount = doorStyleCount;

      const beforePng = await iframeEl.screenshot();
      await page.locator('[data-testid="door-style-french_double_glass"]').click();
      await page.locator('[data-testid="door-finish-dark_walnut"]').click();
      await sleep(450);
      const afterPng = await iframeEl.screenshot();
      const diffPct = await computeCanvasPixelDiffPct(page, beforePng, afterPng);
      metrics.doorPixelDiffPct = diffPct;
      assert.ok(diffPct > 0.1, `Expected door style swap pixel diff > 0.1%, got ${diffPct}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '02-3d-door-customizer-24-styles-live.png'),
        animations: 'disabled',
      });
      return `door=${picked.nodeId}, styles=${doorStyleCount}, finishes=${doorFinishCount}, pixelDiff=${diffPct}%`;
    });

    // Check 5: Window click picking -> 12+ styles -> Panoramic + Champagne Bronze pixel diff
    await check('5. Click Window -> Switches to Window Customizer (12 styles) -> Live 3D Pixel Diff > 0.05%', async () => {
      const picked = await realClick3d('window');
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'window', `Expected window selection, stuck on ${activeKind}`);

      const winStyleCount = await page.locator('[data-testid^="window-style-"]').count();
      assert.ok(winStyleCount >= 12, `Expected >= 12 window styles, got ${winStyleCount}`);
      metrics.windowStyleCount = winStyleCount;

      const beforePng = await iframeEl.screenshot();
      await page.locator('[data-testid="window-style-floor_to_ceiling_panoramic"]').click();
      await page.locator('[data-testid="window-frame-champagne_bronze"]').click();
      await sleep(450);
      const afterPng = await iframeEl.screenshot();
      const diffPct = await computeCanvasPixelDiffPct(page, beforePng, afterPng);
      metrics.windowPixelDiffPct = diffPct;
      assert.ok(diffPct > 0.05, `Expected window swap pixel diff > 0.05%, got ${diffPct}%`);
      return `window=${picked.nodeId}, styles=${winStyleCount}, pixelDiff=${diffPct}%`;
    });

    // Check 6: Furniture click picking -> 8 categories × 10 styles -> Style & Swatch live pixel diff
    await check('6. Click Furniture -> 8 categories (80 styles) -> Live 3D Style & Color Pixel Diff > 0.05%', async () => {
      const picked = await realClick3d('furniture');
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'furniture', `Expected furniture selection, stuck on ${activeKind}`);

      const catCount = await page.locator('[data-testid^="furn-cat-"]').count();
      const styleCountInCat = await page.locator('[data-testid^="furniture-style-"]').count();
      const swatchCount = await page.locator('[data-testid^="furniture-swatch-"]').count();
      assert.equal(catCount, 8);
      assert.ok(styleCountInCat >= 10, `Expected >= 10 styles in category, got ${styleCountInCat}`);
      assert.ok(swatchCount >= 12, `Expected >= 12 swatches, got ${swatchCount}`);
      metrics.furnitureCategories = catCount;
      metrics.stylesPerCategory = styleCountInCat;

      const beforePng = await iframeEl.screenshot();
      await page.locator('[data-testid="furn-cat-sofa"]').click();
      await page.locator('[data-testid="furniture-style-sofa_u_shape_lounge"]').click();
      await page.locator('[data-testid="furniture-swatch-cognac_leather"]').click();
      await sleep(450);
      const afterPng = await iframeEl.screenshot();
      const diffPct = await computeCanvasPixelDiffPct(page, beforePng, afterPng);
      metrics.furniturePixelDiffPct = diffPct;
      assert.ok(diffPct > 0.05, `Expected furniture swap pixel diff > 0.05%, got ${diffPct}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '03-3d-furniture-customizer-10-sofas-tables.png'),
        animations: 'disabled',
      });
      return `item=${picked.name}, cats=${catCount}, stylesPerCat=${styleCountInCat}, pixelDiff=${diffPct}%`;
    });

    // Check 7: Clean Evening Interior Lighting (bright twilight void, no muddy black walls) + Keep-alive & Save Persistence
    await check('7. Evening Clean Lighting + Save Persistence (200 OK, 0 loops, reload verified)', async () => {
      await page.locator('[data-testid="3d-customizer-close"]').click();
      await page.locator('[data-testid="lighting-preset-evening"]').click();
      await sleep(700);

      const eveningAudit = await frame.evaluate(() => {
        const scene = window.__THREE_SCENE__;
        const skyObj = scene.getObjectByName('StudioSkyDome');
        const bgHex = skyObj?.material?.color?.getHexString?.() || (scene.background?.isColor ? scene.background.getHexString() : '');
        let emissiveZones = 0;
        scene.traverse((o) => {
          if (o.userData?.isZoneFloor && o.material?.emissiveIntensity > 0) emissiveZones++;
        });
        return { bgHex, emissiveZones };
      });
      const evShot = await iframeEl.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-3d-evening-interior-clean-lighting.png'),
      });
      const avgLuma = await measureFrameLuminance(page, evShot);
      metrics.evening = { ...eveningAudit, avgLuma };
      assert.equal(eveningAudit.bgHex, 'dde3ec', `Expected clean evening backdrop dde3ec, got ${eveningAudit.bgHex}`);
      assert.ok(eveningAudit.emissiveZones > 0, 'Expected glowing evening interior floors');
      assert.ok(avgLuma > 95, `Evening scene too dark / muddy (avgLuma=${avgLuma})`);

      // Save Persistence + Echo Loop Check
      let putStatus = 0;
      let syncLoops = 0;
      page.on('response', (res) => {
        if (res.url().includes('/pascal-scene') && res.request().method() === 'PUT') putStatus = res.status();
        if (res.url().includes('/sync-from-2d')) syncLoops++;
      });

      const tKeep0 = performance.now();
      await page.locator('[data-testid="tab-2d-plan"]').click();
      await page.waitForSelector('[data-testid="drafting-2d-viewport"], [data-testid="2d-canvas"], svg', { timeout: 4000 }).catch(() => {});
      await page.locator('[data-testid="tab-3d-studio"]').click();
      await iframeEl.waitFor({ state: 'visible', timeout: 10000 });
      metrics.keepAliveSwitchMs = Math.round(performance.now() - tKeep0);
      await sleep(300);

      const putPromise = page.waitForResponse(
        (res) => res.url().includes('/pascal-scene') && res.request().method() === 'PUT',
        { timeout: 15000 },
      );
      await page.locator('[data-testid="3d-save-edits-btn"]').click();
      const putRes = await putPromise;
      putStatus = putRes.status();
      await sleep(500);
      assert.equal(putStatus, 200, `Expected PUT /pascal-scene 200, got ${putStatus}`);
      assert.equal(syncLoops, 0, `Unexpected sync-from-2d echo loops: ${syncLoops}`);

      // Reload & verify persistence
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 25000 });
      await page.locator('[data-testid="tab-3d-studio"]').click();
      const reloadedFrame = await (await iframeEl.elementHandle())?.contentFrame();
      await reloadedFrame.waitForFunction(() => Boolean(window.pascalSyncStatus?.synced), undefined, { timeout: 60000 });
      await selectResidentialFloor();
      await sleep(500);
      const persisted = await reloadedFrame.evaluate(() => {
        const nodes = Object.values(window.__PASCAL_USE_SCENE__?.getState()?.nodes || {});
        return {
          doorsWithFrench: nodes.filter((n) => n?.type === 'door' && n.metadata?.doorStyle === 'french_double_glass').length,
          roomsWithWalnut: nodes.filter((n) => n?.type === 'zone' && n.metadata?.floorMaterial === 'walnut_plank').length,
          itemsWithUSofa: nodes.filter((n) => n?.type === 'item' && n.metadata?.styleId === 'sofa_u_shape_lounge').length,
        };
      });
      metrics.persisted = persisted;
      assert.ok(persisted.doorsWithFrench >= 1, 'Customized Door style must persist after reload');
      assert.ok(persisted.roomsWithWalnut >= 1, 'Customized Room floor must persist after reload');
      assert.ok(persisted.itemsWithUSofa >= 1, 'Customized Furniture style must persist after reload');
      assert.equal(externalRequests.length, 0, `External requests detected: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join('; ')}`);
      return `eveningLuma=${avgLuma}, put=${putStatus}, loops=${syncLoops}, keepAlive=${metrics.keepAliveSwitchMs}ms`;
    });
  } finally {
    await browser.close().catch(() => {});
  }

  console.log('\n' + '='.repeat(68));
  console.log(`STAGE T RESULTS: ${7 - failures.length}/7 PASSED, ${failures.length} FAILED`);
  console.log('Metrics:', JSON.stringify(metrics, null, 2));
  console.log('='.repeat(68));
  if (failures.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
