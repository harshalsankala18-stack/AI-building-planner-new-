import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_U_BASE_URL ?? 'http://127.0.0.1:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-u-verified/', import.meta.url));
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

/**
 * Compares ONLY the unobstructed 3D viewport crop (excluding right 348px panel and top/bottom HUD strips)
 * so DOM sidebar changes never inflate 3D pixel diff measurements.
 */
async function computeCropped3dDiffPct(page, bufBefore, bufAfter) {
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
      const cropX = 0;
      const cropY = Math.min(68, Math.floor(fullH * 0.1));
      const cropW = Math.max(200, fullW - 348);
      const cropH = Math.max(200, fullH - cropY - 84);

      const cA = document.createElement('canvas');
      cA.width = cropW;
      cA.height = cropH;
      cA.getContext('2d').drawImage(imgA, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
      const dA = cA.getContext('2d').getImageData(0, 0, cropW, cropH).data;

      const cB = document.createElement('canvas');
      cB.width = cropW;
      cB.height = cropH;
      cB.getContext('2d').drawImage(imgB, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
      const dB = cB.getContext('2d').getImageData(0, 0, cropW, cropH).data;

      let diffPixels = 0;
      const total = cropW * cropH;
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

async function measureWhiteVoidPct(page, pngBuf) {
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
    let brightVoid = 0;
    const total = c.width * c.height;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] >= 214 && data[i + 1] >= 216 && data[i + 2] >= 220) brightVoid++;
    }
    return Number(((brightVoid * 100) / Math.max(1, total)).toFixed(1));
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
      viewport: { width: 1440, height: 860 },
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
        console.warn(`[HTTP ${res.status()}] ${res.url()}`);
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login and generate fresh residential project with open Indian kitchen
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
        aiPrompt: 'Make 2BHK flats 101 & 102 on left wing and 3BHK flats 103 & 104 on right wing with central lift/stair core and spacious open Indian kitchen.',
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

    await page.goto(`/projects/${encodeURIComponent(projectId)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 25000 });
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

    const floor1Btn = page.locator('[data-testid^="story-rail-"]').filter({ hasText: /^1F$/ }).first();
    if ((await floor1Btn.count()) > 0) {
      await floor1Btn.click();
      await sleep(600);
    }
    await page.locator('[data-testid="wall-mode-cutaway"]').click();
    await sleep(650);

    // Frame architectural cutaway maquette cleanly inside the white studio void for overview screenshot
    await frame.evaluate(() => {
      const scene = window.__THREE_SCENE__;
      const cam = window.__THREE_CAMERA__;
      if (!scene || !cam) return;
      const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, baseY = 0;
      const lvl1 = Object.values(nodes).find((n) => n && n.type === 'level' && !/stilt|parking/i.test(String(n.name || '')));
      if (lvl1 && typeof lvl1.baseElevation === 'number') baseY = lvl1.baseElevation;
      for (const n of Object.values(nodes)) {
        if (!n || n.type !== 'wall' || !Array.isArray(n.start) || !Array.isArray(n.end)) continue;
        minX = Math.min(minX, n.start[0], n.end[0]);
        maxX = Math.max(maxX, n.start[0], n.end[0]);
        minZ = Math.min(minZ, n.start[1], n.end[1]);
        maxZ = Math.max(maxZ, n.start[1], n.end[1]);
      }
      if (!Number.isFinite(minX)) return;
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const span = Math.max(maxX - minX, maxZ - minZ, 18);
      const dist = span * 1.48;
      const controls = window.__THREE_CONTROLS__;
      if (controls && typeof controls.setLookAt === 'function') {
        controls.setLookAt(cx + dist * 0.56, baseY + dist * 0.58, cz + dist * 0.58, cx, baseY + 1.4, cz, false);
        controls.update?.(0.016);
      } else {
        cam.position.set(cx + dist * 0.56, baseY + dist * 0.58, cz + dist * 0.58);
        cam.lookAt(cx, baseY + 1.4, cz);
        cam.updateMatrixWorld(true);
      }
    });
    await sleep(450);

    // Check 1: Spacious Cutaway Proportions (1.35m interior / 1.55m exterior) & Clean Studio Void
    await check('1. Spacious 1.35m/1.55m Cutaway Walls, Bright Studio Void & Zoned Floors', async () => {
      const audit = await frame.evaluate(() => {
        const scene = window.__THREE_SCENE__;
        const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
        const intHeights = [];
        const extHeights = [];
        const floorMaterials = new Set();
        let closedKitchenDoors = 0;

        const slabElevByLevel = new Map();
        for (const n of Object.values(nodes)) {
          if (n && n.type === 'slab' && typeof n.elevation === 'number' && !n.metadata?.isBalconySlab) {
            const cur = slabElevByLevel.get(n.parentId) ?? 0;
            if (n.elevation < cur) slabElevByLevel.set(n.parentId, n.elevation);
          }
        }
        for (const n of Object.values(nodes)) {
          if (!n || typeof n !== 'object') continue;
          if (n.type === 'wall') {
            if (n.wallType === 'railing' || n.metadata?.wallUse === 'PARAPET') continue;
            const slabOffset = slabElevByLevel.get(n.parentId) ?? 0;
            const topDatumH = Number(n.height ?? 0) + (slabOffset < 0 ? slabOffset : 0);
            const isExt = n.metadata?.wallUse === 'EXTERNAL' || n.wallType === 'external';
            if (isExt) extHeights.push(topDatumH);
            else intHeights.push(topDatumH);
          } else if (n.type === 'zone') {
            if (n.metadata?.floorMaterial) floorMaterials.add(String(n.metadata.floorMaterial));
          } else if (n.type === 'door') {
            const cat = String(n.metadata?.category || '');
            const nm = String(n.name || '').toLowerCase();
            if (cat === 'open_kitchen_archway' || cat === 'open_kitchen_counter' || (nm.includes('kitchen') && nm.includes('dining'))) {
              closedKitchenDoors++;
            }
          }
        }
        const skyObj = scene.getObjectByName('StudioSkyDome');
        const bgHex = skyObj?.material?.color?.getHexString?.() || '';
        return {
          maxIntH: Number(Math.max(0, ...intHeights).toFixed(2)),
          maxExtH: Number(Math.max(0, ...extHeights).toFixed(2)),
          floorMaterials: [...floorMaterials],
          closedKitchenDoors,
          bgHex,
        };
      });

      const overviewBuf = await iframeEl.screenshot();
      const whiteVoidPct = await measureWhiteVoidPct(page, overviewBuf);
      metrics.cutaway = { ...audit, whiteVoidPct };

      assert.ok(audit.maxIntH <= 1.36 && audit.maxIntH >= 1.2, `Expected 1.35m interior cutaway, got ${audit.maxIntH}m`);
      assert.ok(audit.maxExtH <= 1.56 && audit.maxExtH >= 1.4, `Expected 1.55m exterior cutaway, got ${audit.maxExtH}m`);
      assert.equal(audit.bgHex, 'f4f5f7', `Expected white studio void f4f5f7, got ${audit.bgHex}`);
      assert.equal(audit.closedKitchenDoors, 0, 'Expected 0 solid kitchen-to-dining/living doors in 3D');
      assert.ok(whiteVoidPct >= 40, `Expected >=40% bright studio void, got ${whiteVoidPct}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '01-stage-u-spacious-cutaway-overview.png'),
        animations: 'disabled',
      });
      return `intWall=${audit.maxIntH}m, extWall=${audit.maxExtH}m, void=${whiteVoidPct}%, floorMats=${audit.floorMaterials.length}`;
    });

    const iframeBox = await iframeEl.boundingBox();
    assert.ok(iframeBox, 'Iframe bounding box missing');

    const realClick3d = async (pickKind, preferredId) => {
      const first = await frame.evaluate(
        ([pk, pid]) => (window.__STAGE_U_PROJECT_TARGET__ || window.__STAGE_T_PROJECT_TARGET__)?.(pk, pid),
        [pickKind, preferredId],
      );
      assert.ok(first, `No ${pickKind} target found in active level`);
      await sleep(220);
      const fresh = await frame.evaluate(
        ([pk, nid]) => (window.__STAGE_U_PROJECT_TARGET__ || window.__STAGE_T_PROJECT_TARGET__)?.(pk, nid),
        [pickKind, first.nodeId],
      );
      await page.mouse.click(iframeBox.x + fresh.clientX, iframeBox.y + fresh.clientY);
      await sleep(380);
      return fresh;
    };

    const targetIds = await frame.evaluate(() => {
      const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
      let sofaId = null;
      let tableOrWardrobeId = null;
      for (const n of Object.values(nodes)) {
        if (!n || n.type !== 'item') continue;
        const txt = `${n.name || ''} ${n.metadata?.kind || ''} ${n.metadata?.styleId || ''}`.toLowerCase();
        if (!sofaId && /sofa|sectional|couch/.test(txt)) sofaId = n.id;
        else if (!tableOrWardrobeId && /dining|table|wardrobe|closet|console/.test(txt)) tableOrWardrobeId = n.id;
      }
      return { sofaId, tableOrWardrobeId };
    });

    // Check 2: Door Pick -> Visual Photo Cards -> Electric Blue Rig -> Live Geometry Swap (Flush -> French -> 3-Track)
    let doorPickedId = null;
    await check('2. Door Visual Thumbnail Cards, #2563EB Selection Rig & 2x Geometry Swap (>0.25% crop diff)', async () => {
      const picked = await realClick3d('door');
      doorPickedId = picked.nodeId;
      await page.locator('[data-testid="3d-customizer-panel"]').waitFor({ state: 'visible', timeout: 5000 });
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'door', `Expected door, got ${activeKind}`);

      await page.locator('[data-testid="3d-selection-dimension-pill"]').waitFor({ state: 'visible', timeout: 4000 });
      const rigAudit = await frame.evaluate(() => {
        const scene = window.__THREE_SCENE__;
        return {
          hasRig: Boolean(scene.getObjectByName('SelectionHighlightRig')),
          hasHalo: Boolean(scene.getObjectByName('SelectionFloorHalo')),
          hasBrackets: Boolean(scene.getObjectByName('SelectionCornerBrackets')),
          hasOldOrangeBox: Boolean(scene.getObjectByName('SelectionHighlightOverlay')),
        };
      });
      assert.ok(rigAudit.hasRig && rigAudit.hasHalo && rigAudit.hasBrackets, 'Expected 3-part SelectionHighlightRig');
      assert.equal(rigAudit.hasOldOrangeBox, false, 'Old orange wireframe box must be removed');

      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid^="thumb-"]').length >= 10,
        undefined,
        { timeout: 10000 },
      );
      const loadedThumbs = await page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('[data-testid^="thumb-"]'));
        return imgs.filter((img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0).length;
      });
      assert.ok(loadedThumbs >= 10, `Expected >= 10 loaded door thumbnails, got ${loadedThumbs}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '02-stage-u-door-visual-thumbnails-and-blue-highlight.png'),
        animations: 'disabled',
      });

      const shotA = await iframeEl.screenshot();
      await page.locator('[data-testid="door-style-french_double_glass"]').click();
      await page.locator('[data-testid="door-finish-dark_walnut"]').click();
      await sleep(500);
      const shotB = await iframeEl.screenshot();
      const diffFrench = await computeCropped3dDiffPct(page, shotA, shotB);
      assert.ok(diffFrench > 0.25, `Expected Door Flush->French cropped diff > 0.25%, got ${diffFrench}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '03-stage-u-door-swapped-double-french.png'),
        animations: 'disabled',
      });

      await page.locator('[data-testid="door-style-sliding_3_track_panoramic"]').click();
      await sleep(500);
      const shotC = await iframeEl.screenshot();
      const diffTrack = await computeCropped3dDiffPct(page, shotB, shotC);
      assert.ok(diffTrack > 0.25, `Expected Door French->3Track cropped diff > 0.25%, got ${diffTrack}%`);

      metrics.doorThumbCount = loadedThumbs;
      metrics.doorSwapDiffs = { diffFrench, diffTrack };
      return `thumbs=${loadedThumbs}, Flush->French=${diffFrench}%, French->3Track=${diffTrack}%`;
    });

    // Check 3: Direct Door -> Sofa Switch + Furniture Thumbnail Cards + 2x Sofa Silhouette Swap
    let sofaPickedId = null;
    await check('3. Direct Door -> Sofa Pick, Furniture Thumbnails & 3-Seater -> L-Sectional -> Curved Swap (>0.25%)', async () => {
      const picked = await realClick3d('furniture', targetIds.sofaId ?? undefined);
      sofaPickedId = picked.nodeId;
      assert.notEqual(sofaPickedId, doorPickedId, 'Selection must switch away from Door to Sofa');
      const activeKind = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKind.toLowerCase(), 'furniture', `Expected furniture, got ${activeKind}`);

      await page.locator('[data-testid="furn-cat-sofa"]').click();
      await page.waitForFunction(
        () => document.querySelectorAll('[data-testid="3d-customizer-panel"] [data-testid^="thumb-"]').length >= 8,
        undefined,
        { timeout: 10000 },
      );
      const loadedFurnThumbs = await page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll('[data-testid="3d-customizer-panel"] [data-testid^="thumb-"]'));
        return imgs.filter((img) => img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0).length;
      });
      assert.ok(loadedFurnThumbs >= 8, `Expected >= 8 loaded sofa thumbnails, got ${loadedFurnThumbs}`);

      await page.locator('[data-testid="furniture-style-sofa_3seater_tuxedo"]').click();
      await sleep(450);
      const shotBase = await iframeEl.screenshot();

      await page.locator('[data-testid="furniture-style-sofa_l_sectional_modern"]').click();
      await page.locator('[data-testid="furniture-swatch-cognac_leather"]').click();
      await sleep(500);
      const shotL = await iframeEl.screenshot();
      const diffL = await computeCropped3dDiffPct(page, shotBase, shotL);
      assert.ok(diffL > 0.25, `Expected 3-Seater->L-Sectional cropped diff > 0.25%, got ${diffL}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '04-stage-u-sofa-thumbnails-and-l-sectional-swap.png'),
        animations: 'disabled',
      });

      await page.locator('[data-testid="furniture-style-sofa_curved_boucle"]').click();
      await sleep(500);
      const shotCurved = await iframeEl.screenshot();
      const diffCurved = await computeCropped3dDiffPct(page, shotL, shotCurved);
      assert.ok(diffCurved > 0.25, `Expected L-Sectional->Curved cropped diff > 0.25%, got ${diffCurved}%`);

      metrics.sofaThumbCount = loadedFurnThumbs;
      metrics.sofaSwapDiffs = { diffL, diffCurved };
      return `thumbs=${loadedFurnThumbs}, 3Seater->L=${diffL}%, L->Curved=${diffCurved}%`;
    });

    // Check 4: Table / Wardrobe Swap + Room Floor Swap + Escape Deselect
    await check('4. Table/Wardrobe -> Room Selection Switching, Material Swap (>0.25%) & Escape Deselect', async () => {
      if (targetIds.tableOrWardrobeId) {
        const pickedTable = await realClick3d('furniture', targetIds.tableOrWardrobeId);
        assert.notEqual(pickedTable.nodeId, sofaPickedId, 'Must switch away from Sofa to Table/Wardrobe');
        const shotT1 = await iframeEl.screenshot();
        await page.locator('[data-testid="furn-cat-table"]').click();
        await page.locator('[data-testid="furniture-style-table_round_marble_pedestal"]').click();
        await sleep(500);
        const shotT2 = await iframeEl.screenshot();
        const diffTable = await computeCropped3dDiffPct(page, shotT1, shotT2);
        assert.ok(diffTable > 0.25, `Expected table style swap cropped diff > 0.25%, got ${diffTable}%`);
        metrics.tableDiff = diffTable;
      }

      const pickedRoom = await realClick3d('room');
      const activeKindRoom = await page.locator('[data-testid="customizer-active-kind"]').innerText();
      assert.equal(activeKindRoom.toLowerCase(), 'room', `Expected room switch, got ${activeKindRoom}`);

      await page.locator('[data-testid="room-floor-italian_marble"]').click();
      await sleep(350);
      const shotR1 = await iframeEl.screenshot();
      await page.locator('[data-testid="room-floor-walnut_plank"]').click();
      await sleep(450);
      const shotR2 = await iframeEl.screenshot();
      const diffRoom = await computeCropped3dDiffPct(page, shotR1, shotR2);
      assert.ok(diffRoom > 0.25, `Expected room floor swap cropped diff > 0.25%, got ${diffRoom}%`);
      metrics.roomDiff = diffRoom;

      await page.keyboard.press('Escape');
      await sleep(350);
      const pillCount = await page.locator('[data-testid="3d-selection-dimension-pill"]').count();
      const customizerVisible = await page.locator('[data-testid="3d-customizer-panel"]').isVisible().catch(() => false);
      assert.equal(pillCount, 0, 'Floating dimension pill should hide on Escape deselect');
      assert.equal(customizerVisible, false, 'Customizer panel should close on Escape');
      return `tableDiff=${metrics.tableDiff ?? 'n/a'}%, roomDiff=${diffRoom}%, escaped=clean`;
    });

    // Track PUT calls during Auto-Optimize + Save to verify 0 echo loops
    let putSceneCount = 0;
    let putSuccessCount = 0;
    page.on('response', (res) => {
      if (res.request().method() === 'PUT' && res.url().includes('/pascal-scene')) {
        putSceneCount++;
        if (res.status() === 200) putSuccessCount++;
      }
    });

    // Check 5: 1-Click Auto-Optimize Interior Engine, Scorecard, >1.0% Visual Diff & Persistence
    await check('5. Auto-Optimize Interior Engine (Score >= 88, 0 Door Clashes, >1.0% Visual Diff, Save & Reload Persistence)', async () => {
      await frame.evaluate(() => {
        (window.__STAGE_U_PROJECT_TARGET__ || window.__STAGE_T_PROJECT_TARGET__)?.('room');
      });
      await sleep(400);
      const preOptBuf = await iframeEl.screenshot();

      const [optRes] = await Promise.all([
        page.waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().includes('/interior/auto-optimize'),
          { timeout: 30000 },
        ),
        page.locator('[data-testid="3d-auto-optimize-interior-btn"]').click(),
      ]);
      assert.equal(optRes.status(), 200, `Expected POST /interior/auto-optimize 200, got ${optRes.status()}`);
      const optJson = await optRes.json();
      metrics.autoOptimize = optJson.metricsAfter;

      assert.ok(optJson.metricsAfter.score >= 88, `Expected scoreAfter >= 88, got ${optJson.metricsAfter.score}`);
      assert.equal(optJson.metricsAfter.doorClashes, 0, `Expected 0 door clashes, got ${optJson.metricsAfter.doorClashes}`);
      assert.equal(optJson.metricsAfter.furnitureOverlapCount, 0, `Expected 0 overlaps, got ${optJson.metricsAfter.furnitureOverlapCount}`);

      await page.locator('[data-testid="3d-ergonomics-scorecard"]').waitFor({ state: 'visible', timeout: 8000 });
      await sleep(900);
      const postOptBuf = await iframeEl.screenshot();
      const optDiff = await computeCropped3dDiffPct(page, preOptBuf, postOptBuf);
      metrics.autoOptimizeDiffPct = optDiff;
      assert.ok(optDiff > 1.0, `Expected Auto-Optimize cropped diff > 1.0%, got ${optDiff}%`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-stage-u-auto-optimize-scorecard-and-zoning.png'),
        animations: 'disabled',
      });

      // Capture dining + open kitchen peninsula closeup for Screenshot 6
      await page.locator('[data-testid="3d-ergonomics-scorecard"] button[aria-label="Close scorecard"]').click();
      await frame.evaluate(() => {
        const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
        const diningOrKitchen = Object.values(nodes).find(
          (n) => n && n.type === 'item' && /peninsula|dining|kitchen/i.test(`${n.name || ''} ${n.metadata?.styleId || ''}`),
        );
        if (diningOrKitchen) {
          (window.__STAGE_U_PROJECT_TARGET__ || window.__STAGE_T_PROJECT_TARGET__)?.('furniture', diningOrKitchen.id);
        }
      });
      await sleep(500);
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '06-stage-u-dining-kitchen-peninsula-closeup.png'),
        animations: 'disabled',
      });

      const putsBeforeSave = putSceneCount;
      await page.locator('[data-testid="3d-save-edits-btn"]').click();
      await sleep(1600);
      assert.ok(putSuccessCount >= 1, 'Expected PUT /pascal-scene 200 on save');
      assert.equal(putSceneCount - putsBeforeSave, 1, `Expected 1 PUT with 0 echo loops, got ${putSceneCount - putsBeforeSave}`);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 25000 });
      await page.locator('[data-testid="tab-3d-studio"]').click();
      const frameReload = await (await page.locator('iframe[title="Pascal 3D Studio"]').first().elementHandle())?.contentFrame();
      await frameReload.waitForFunction(
        () => Boolean(window.pascalSyncStatus?.synced && window.__PASCAL_WARMED__),
        undefined,
        { timeout: 60000 },
      );
      const persistedTheme = await frameReload.evaluate(() => {
        const nodes = window.__PASCAL_USE_SCENE__?.getState()?.nodes || {};
        const b = Object.values(nodes).find((n) => n && n.type === 'building');
        return b?.metadata?.interiorTheme || null;
      });
      assert.ok(persistedTheme, 'Expected optimized interiorTheme to persist across reload');
      return `score=${optJson.metricsAfter.score}, clashes=0, diff=${optDiff}%, persistedTheme=${persistedTheme}`;
    });

    // Check 6: Zero Errors & Zero External Requests
    await check('6. Security & Runtime Hygiene (0 external CDN requests, 0 console/HTTP errors)', async () => {
      assert.equal(externalRequests.length, 0, `External requests blocked: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP >=400 responses: ${httpErrors.join(' | ')}`);
      return 'external=0, consoleErrors=0, httpErrors=0';
    });

    console.log('\nSTAGE_U_METRICS:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nSTAGE_U_FAILURES (${failures.length}):`, failures);
      process.exitCode = 1;
    } else {
      console.log('\nALL STAGE U PRO CHECKS PASSED.');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
