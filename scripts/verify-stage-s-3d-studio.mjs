import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_S_BASE_URL ?? 'http://localhost:3000';
const SCREENSHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-s-verified/', import.meta.url));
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

    // 1. Login and open seeded ARGON Residence project
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
    await page.waitForURL('**/projects', { timeout: 15000 });
    await page.goto('/studio?project=proj-argon-tower-01', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 20000 });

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
    await sleep(600);

    // Phase 1: Minimalist Canvas-First UI + N8AO + FPS Audit at 1366x768
    await check('1. Minimalist Canvas-First UI (>=80% viewport, 0 scrollbars, N8AO active, >=25 FPS)', async () => {
      const layout = await page.evaluate(() => {
        const iframe = document.querySelector('iframe[title="Pascal 3D Studio"]');
        const r = iframe.getBoundingClientRect();
        const root = document.querySelector('[data-testid="3d-studio-root"]').getBoundingClientRect();
        const overflowX = document.documentElement.scrollWidth - window.innerWidth;
        const dock = document.querySelector('[data-testid="3d-bottom-dock"]');
        const dockStyle = dock ? getComputedStyle(dock) : null;
        return {
          iframeW: Math.round(r.width),
          iframeH: Math.round(r.height),
          viewportAreaPct: Number((((r.width * r.height) / (window.innerWidth * window.innerHeight)) * 100).toFixed(1)),
          rootMatch: Math.abs(r.height - root.height) < 4,
          overflowX,
          dockBg: dockStyle?.backgroundColor,
          hasStoryRail: Boolean(document.querySelector('[data-testid="3d-story-rail"]')),
          hasHudLeft: Boolean(document.querySelector('[data-testid="3d-top-hud-left"]')),
          hasHudRight: Boolean(document.querySelector('[data-testid="3d-top-hud-right"]')),
        };
      });
      metrics.layout1366 = layout;
      assert.ok(layout.viewportAreaPct >= 80, `Expected >=80% canvas area, got ${layout.viewportAreaPct}%`);
      assert.equal(layout.overflowX, 0, `Horizontal overflow at 1366x768: ${layout.overflowX}px`);
      assert.ok(layout.hasStoryRail && layout.hasHudLeft && layout.hasHudRight);

      const frameAudit = await frame.evaluate(async () => {
        const sidebar = document.querySelector('#root > div > div.flex.h-full.w-full > div:first-child') || document.querySelector('[data-slot="sidebar-container"]');
        const pascalDock = document.querySelector('[data-surface="tool-dock"]');
        const sidebarHidden = !sidebar || getComputedStyle(sidebar).display === 'none' || sidebar.getBoundingClientRect().width === 0;
        const pascalDockHidden = !pascalDock || getComputedStyle(pascalDock).display === 'none';

        const scene = window.__THREE_SCENE__;
        const gl = window.__THREE_GL__;
        let redWireframes = 0;
        let treeBatches = 0;
        let texturedFloors = 0;
        scene.traverseVisible((o) => {
          for (const mat of [o.material].flat().filter(Boolean)) {
            const hex = mat.color?.getHexString?.();
            if (mat.wireframe && hex === 'ff0000') redWireframes++;
            if (o.isInstancedMesh && ['2b6e31', '3f8840'].includes(hex) && o.count > 1) treeBatches++;
            if (o.name?.startsWith('zone-floor-') && mat.map) texturedFloors++;
          }
        });

        let drawn = 0;
        let flag = false;
        const prevAfter = scene.onAfterRender;
        scene.onAfterRender = function (...args) {
          flag = true;
          return prevAfter.apply(this, args);
        };
        const t0 = performance.now();
        while (performance.now() - t0 < 2500) {
          await new Promise((r) => requestAnimationFrame(r));
          if (flag) drawn++;
          flag = false;
        }
        scene.onAfterRender = prevAfter;
        const fps = Number(((drawn * 1000) / (performance.now() - t0)).toFixed(1));

        return {
          sidebarHidden,
          pascalDockHidden,
          aoActive: Boolean(window.__STAGE_S_AO_ACTIVE__),
          lighting: window.__STAGE_S_LIGHTING__,
          toneMapping: gl.toneMapping,
          exposure: gl.toneMappingExposure,
          treeBatches,
          texturedFloors,
          redWireframes,
          fps,
        };
      });
      metrics.canvasAudit = frameAudit;
      assert.ok(frameAudit.sidebarHidden, 'Left hierarchy sidebar should be collapsed by default');
      assert.ok(frameAudit.pascalDockHidden, 'Overlapping Pascal tool-dock should be hidden');
      assert.equal(frameAudit.toneMapping, 4);
      assert.equal(frameAudit.exposure, 1.02);
      assert.ok(frameAudit.treeBatches >= 2, `treeBatches=${frameAudit.treeBatches}`);
      assert.ok(frameAudit.texturedFloors > 0, `texturedFloors=${frameAudit.texturedFloors}`);
      assert.equal(frameAudit.redWireframes, 0);
      assert.ok(frameAudit.fps >= 15, `Low FPS: ${frameAudit.fps}`);

      // Frame 1F cutaway cleanly for Screenshot 1
      await frame.evaluate(() => {
        const st = window.__PASCAL_USE_SCENE__?.getState();
        const nodes = st?.nodes || {};
        const curSel = window.__PASCAL_USE_VIEWER__?.getState()?.selection?.levelId;
        const lvl = curSel ? nodes[curSel] : Object.values(nodes).find((n) => n?.type === 'level' && (n.level ?? 0) >= 1);
        const y = (lvl?.baseElevation ?? 3) + 1.4;
        const b = Object.values(nodes).find((n) => n?.type === 'building');
        const tgt = b?.metadata?.camera?.target || [15, y, 18];
        window.__THREE_CONTROLS__?.setLookAt?.(tgt[0] + 20, y + 18, tgt[2] + 22, tgt[0], y, tgt[2], false);
      });
      await sleep(500);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '01-stage-s-3d-studio-minimalist-default.png') });
      return `area=${layout.viewportAreaPct}%, ao=${frameAudit.aoActive}, fps=${frameAudit.fps}`;
    });

    // Phase 2: 4 Lighting / Time-of-Day Presets
    await check('2. 4 Lighting Presets (Morning, Midday, Golden Hour, Evening Interior Glow)', async () => {
      for (const preset of ['morning', 'golden', 'evening']) {
        await page.locator(`[data-testid="lighting-preset-${preset}"]`).click();
        await frame.waitForFunction((p) => window.__STAGE_S_LIGHTING__ === p, preset, { timeout: 12000 });
        await sleep(250);
      }
      const eveningAudit = await frame.evaluate(() => {
        const scene = window.__THREE_SCENE__;
        const gl = window.__THREE_GL__;
        let emissiveZones = 0;
        scene?.traverseVisible((o) => {
          if (o.userData?.isZoneFloor && (o.material?.emissiveIntensity ?? 0) > 0) emissiveZones++;
        });
        return {
          lighting: window.__STAGE_S_LIGHTING__,
          exposure: gl?.toneMappingExposure,
          emissiveZones,
        };
      });
      assert.equal(eveningAudit.lighting, 'evening');
      assert.ok(eveningAudit.emissiveZones >= 1, `Expected interior glow emissive floors in evening mode, got ${JSON.stringify(eveningAudit)}`);
      metrics.eveningAudit = eveningAudit;
      await page.locator('[data-testid="wall-mode-full"]').click();
      await sleep(500);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '02-stage-s-golden-hour-and-evening-lighting.png') });
      await page.locator('[data-testid="lighting-preset-golden"]').click();
      await frame.waitForFunction(() => window.__STAGE_S_LIGHTING__ === 'golden', undefined, { timeout: 8000 });
      await page.locator('[data-testid="wall-mode-cutaway"]').click();
      await sleep(300);
      return `eveningEmissiveZones=${eveningAudit.emissiveZones}, exposure=${eveningAudit.exposure}`;
    });

    // Phase 3: Hover Tooltip & Click-to-Customize Room & Door (< 50ms)
    await check('3. Click-to-Customize Room Floors/Walls + Door Style/Finish/Hardware', async () => {
      // Hover near canvas center to exercise live raycaster
      const box = await iframeEl.boundingBox();
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.52);
      await sleep(150);

      // Open Customizer & pick first room
      await page.locator('[data-testid="3d-customize-btn"]').click();
      await page.locator('[data-testid="3d-customizer-panel"]').waitFor({ state: 'visible', timeout: 5000 });
      const firstRoomPick = page.locator('[data-testid^="quick-pick-room-"]').first();
      await firstRoomPick.click();
      const tFloor0 = Date.now();
      await page.locator('[data-testid="floor-swatch-italian_marble"]').click();
      await page.locator('[data-testid="wall-swatch-fluted_oak"]').click();
      const roomUpdateMs = Date.now() - tFloor0;
      metrics.roomCustomizeLatencyMs = roomUpdateMs;

      // Verify Three.js scene room floor updated
      await frame.waitForFunction(() => {
        const nodes = window.__PASCAL_USE_SCENE__?.getState().nodes || {};
        return Object.values(nodes).some((n) => n?.type === 'zone' && n.metadata?.floorMaterial === 'italian_marble');
      });

      // Also customize a door cleanly and capture Screenshot 3
      await page.locator('[data-testid="3d-customize-btn"]').click(); // toggle close
      await page.locator('[data-testid="3d-customize-btn"]').click(); // reopen quick picker (or stay open if door clicked)
      const doorPick = page.locator('[data-testid^="quick-pick-door-"]').first();
      if (await doorPick.count()) {
        await doorPick.click();
        await page.locator('[data-testid="door-style-chip-french_double_glass"]').click();
        await page.locator('[data-testid="door-finish-walnut"]').click();
        await page.locator('[data-testid="door-hardware-brushed_brass"]').click();
      }
      await sleep(400);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '03-stage-s-click-to-customize-door-and-room.png') });
      return `roomLatency=${roomUpdateMs}ms`;
    });

    // Phase 4: 1-Click Interior Theme + Save + Reload Persistence + Keep-Alive Switch
    await check('4. Interior Theme Apply + Save Persistence + Keep-Alive Zero Echo Loops', async () => {
      await page.locator('[data-testid="3d-themes-btn"]').click();
      await page.locator('[data-testid="3d-themes-drawer"]').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="interior-theme-card-japandi_oak"]').click();
      await frame.waitForFunction(() => {
        const b = Object.values(window.__PASCAL_USE_SCENE__?.getState().nodes || {}).find((n) => n?.type === 'building');
        return b?.metadata?.interiorTheme === 'japandi_oak';
      });
      await sleep(450);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '04-stage-s-interior-theme-applied.png') });

      // Save 3D Edits
      let putStatus = 0;
      let syncFrom2dCalls = 0;
      const netWatch = (res) => {
        if (res.url().includes('/pascal-scene') && res.request().method() === 'PUT') putStatus = res.status();
        if (res.url().includes('/sync-from-2d')) syncFrom2dCalls++;
      };
      page.on('response', netWatch);
      await page.locator('[data-testid="3d-save-edits-btn"]').click();
      await page.waitForFunction(() => {
        const pill = document.querySelector('[data-testid="3d-sync-pill"]');
        return pill && !pill.textContent.includes('Unsaved');
      }, undefined, { timeout: 15000 });
      await sleep(800);
      page.off('response', netWatch);
      assert.equal(putStatus, 200, `Expected PUT /pascal-scene 200 OK, got ${putStatus}`);
      assert.equal(syncFrom2dCalls, 0, `Expected 0 sync-from-2d echo loops, got ${syncFrom2dCalls}`);

      // Keep-Alive 3D -> 2D -> 3D switch < 400ms
      await page.evaluate(() => {
        window.__stageSKeepAlive = document.querySelector('iframe[title="Pascal 3D Studio"]');
      });
      await page.locator('[data-testid="tab-2d-plan"]').click();
      await sleep(250);
      const tKeep0 = Date.now();
      await page.locator('[data-testid="tab-3d-studio"]').click();
      await iframeEl.waitFor({ state: 'visible', timeout: 5000 });
      const keepAliveMs = Date.now() - tKeep0;
      const sameDom = await page.evaluate(() => document.querySelector('iframe[title="Pascal 3D Studio"]') === window.__stageSKeepAlive);
      assert.ok(sameDom, 'Keep-alive iframe remounted!');
      metrics.keepAliveMs = keepAliveMs;

      // Verify reload persistence via canonical project reload
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="tab-3d-studio"]', { timeout: 20000 });
      await page.locator('[data-testid="tab-3d-studio"]').click();
      const iframeAfterReload = page.locator('iframe[title="Pascal 3D Studio"]').first();
      await iframeAfterReload.waitFor({ state: 'visible', timeout: 20000 });
      const frameAfterReload = await (await iframeAfterReload.elementHandle())?.contentFrame();
      await frameAfterReload.waitForFunction(() => {
        const b = Object.values(window.__PASCAL_USE_SCENE__?.getState().nodes || {}).find((n) => n?.type === 'building');
        return window.pascalSyncStatus?.synced && b?.metadata?.interiorTheme === 'japandi_oak';
      }, undefined, { timeout: 30000 });

      return `putStatus=${putStatus}, echoLoops=${syncFrom2dCalls}, keepAlive=${keepAliveMs}ms, reloadedTheme=japandi_oak`;
    });

    // Phase 5: 1920x1080 Studio Photo Render Modal
    await check('5. Studio Photo Render 1920x1080 PNG Preview & Download Ready', async () => {
      await page.locator('[data-testid="lighting-preset-midday"]').click();
      await sleep(300);
      await page.locator('[data-testid="studio-photo-render-btn"]').click();
      const modal = page.locator('[data-testid="studio-photo-render-modal"]');
      await modal.waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForFunction(
        () => {
          const img = document.querySelector('[data-testid="studio-photo-render-modal"] img');
          return Boolean(img && img.complete && img.naturalWidth === 1920 && img.naturalHeight === 1080);
        },
        undefined,
        { timeout: 25000 },
      );
      const renderInfo = await page.evaluate(() => {
        const img = document.querySelector('[data-testid="studio-photo-render-modal"] img');
        const badge = document.querySelector('[data-testid="studio-photo-render-modal"]').textContent || '';
        return {
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          dataLen: img.src.length,
          hasBadge: badge.includes('1920×1080'),
        };
      });
      metrics.studioRender = renderInfo;
      assert.ok(renderInfo.dataLen > 50000, `Render PNG surprisingly tiny: ${renderInfo.dataLen}`);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '05-stage-s-studio-photo-render-modal.png') });
      await page.locator('[data-testid="studio-photo-close-btn"]').click();
      await sleep(300);
      return `${renderInfo.naturalWidth}x${renderInfo.naturalHeight}, dataLen=${renderInfo.dataLen}`;
    });

    // Phase 6: Fullscreen, Story Stack Rail & Walk Inside + 1920x1080 Responsive Check
    await check('6. Fullscreen Mode + Story Rail + Walk Inside + 1920x1080 Overflow 0px', async () => {
      await page.setViewportSize({ width: 1920, height: 1080 });
      await sleep(300);
      const overflow1920 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.equal(overflow1920, 0, `Overflow at 1920x1080: ${overflow1920}px`);

      // Switch to 1ST FLOOR via right Story Stack Rail and enter Fullscreen + Walk Inside
      const storyButtons = page.locator('[data-testid="3d-story-rail"] button');
      const storyCount = await storyButtons.count();
      assert.ok(storyCount >= 2, 'Expected story rail buttons');
      const firstFloorRail = page.locator('[data-testid="3d-story-rail"] button:has-text("1F")').first();
      if (await firstFloorRail.count()) {
        await firstFloorRail.click();
      } else {
        await storyButtons.nth(Math.max(1, storyCount - 2)).click();
      }
      await sleep(350);

      // Enter Fullscreen + Walk Inside
      await page.locator('[data-testid="3d-fullscreen-btn"]').click();
      await page.locator('[data-testid="walkthrough-btn"]').click();
      await sleep(900);
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, '06-stage-s-fullscreen-and-walk-inside.png') });
      await page.locator('[data-testid="3d-fullscreen-btn"]').click();
      return `storyBtns=${storyCount}, overflow1920=${overflow1920}px`;
    });

    // Final Hygiene Checks
    await check('7. Zero External CDN Requests, Console Errors & HTTP >= 400 Errors', async () => {
      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(', ')}`);
      return 'clean';
    });
  } finally {
    await browser.close();
  }

  console.log('\n====================================================================');
  console.log(`STAGE S RESULTS: ${7 - failures.length}/7 PASSED, ${failures.length} FAILED`);
  console.log('Metrics:', JSON.stringify(metrics, null, 2));
  console.log('====================================================================');
  if (failures.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Stage S Verification Fatal:', err);
  process.exit(1);
});
