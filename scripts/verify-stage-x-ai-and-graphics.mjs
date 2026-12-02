import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.STAGE_X_BASE_URL ?? 'http://127.0.0.1:3000';
const SHOTS_DIR = fileURLToPath(new URL('../docs/screenshots/stage-x-verified/', import.meta.url));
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

async function computeCanvasDiffPct(page, bufA, bufB) {
  return await page.evaluate(
    async ([a64, b64]) => {
      const load = (raw) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = 'data:image/png;base64,' + raw;
        });
      const [imgA, imgB] = await Promise.all([load(a64), load(b64)]);
      const w = Math.min(imgA.width, imgB.width);
      const h = Math.min(imgA.height, imgB.height);
      const cx = Math.floor(w * 0.18);
      const cy = Math.floor(h * 0.15);
      const cw = Math.max(240, Math.floor(w * 0.64));
      const ch = Math.max(240, Math.floor(h * 0.68));
      const read = (img) => {
        const c = document.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, cx, cy, cw, ch, 0, 0, cw, ch);
        return ctx.getImageData(0, 0, cw, ch).data;
      };
      const dA = read(imgA);
      const dB = read(imgB);
      let diff = 0;
      for (let i = 0; i < dA.length; i += 4) {
        if (Math.abs(dA[i] - dB[i]) + Math.abs(dA[i + 1] - dB[i + 1]) + Math.abs(dA[i + 2] - dB[i + 2]) > 16) {
          diff++;
        }
      }
      return Number(((diff * 100) / Math.max(1, cw * ch)).toFixed(2));
    },
    [bufA.toString('base64'), bufB.toString('base64')],
  );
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
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/favicon')) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    // 1. Login + Live /api/ai/status Check
    let projectId = '';
    await check('1. Login & Verify /api/ai/status (gemini-4-hydrogen + gemini-nano-banana-2.1)', async () => {
      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
      await page.waitForURL('**/projects', { timeout: 15_000 });

      const statusRes = await page.request.get('/api/ai/status?probe=1');
      assert.equal(statusRes.status(), 200);
      const status = await statusRes.json();
      assert.equal(status.textModel, 'gemini-4-hydrogen');
      assert.equal(status.imageModel, 'gemini-nano-banana-2.1');
      metrics.aiStatus = status;

      const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '');
      const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
      projectId = `stage_x_${Date.now()}`;
      const genRes = await page.request.post('/api/v1/projects/generate', {
        headers: authHeaders,
        timeout: 90_000,
        data: {
          projectId,
          projectName: 'Stage X ArchViz Showcase',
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
      return `projectId=${projectId}, textModel=${status.textModel}, imageModel=${status.imageModel}, configured=${status.configured}`;
    });

    // 2. Open 3D Interior -> Game-Engine Cutaway + Walkthrough Closeup
    let beforeDesignBuf = null;
    await check('2. Game-Engine 3D Interior Cutaway & Pro Walkthrough Closeup', async () => {
      await page.goto(`/projects/${encodeURIComponent(projectId)}`, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('tab-3d-studio').waitFor({ state: 'visible', timeout: 20_000 });
      await page.getByTestId('tab-3d-studio').click();
      await page.getByTestId('3d-ai-interior-btn').waitFor({ state: 'visible', timeout: 30_000 });
      await sleep(3200);

      const badgeText = await page.getByTestId('3d-gemini-status-badge').textContent().catch(() => '');
      metrics.studioAiBadge = badgeText?.trim();
      beforeDesignBuf = await page.screenshot({ path: path.join(SHOTS_DIR, '01-3d-interior-game-graphics-cutaway.png') });

      await page.getByTestId('3d-walk-inside-btn').click();
      await page.getByTestId('walkthrough-pro-hud').waitFor({ state: 'visible', timeout: 15_000 });
      await sleep(2200);
      await page.screenshot({ path: path.join(SHOTS_DIR, '02-3d-walkthrough-game-graphics-closeup.png') });

      return `badge="${metrics.studioAiBadge}"`;
    });

    // 3. Walkthrough -> 1-Click AI Photoreal Render (Nano Banana 2.1 Before/After Slider)
    await check('3. 1-Click AI Photoreal Render (gemini-nano-banana-2.1 Before/After Slider)', async () => {
      await page.getByTestId('walkthrough-ai-photoreal-btn').click();
      await page.getByTestId('ai-photoreal-modal').waitFor({ state: 'visible', timeout: 10_000 });
      await page.getByTestId('ai-photoreal-compare-slider').waitFor({ state: 'visible', timeout: 90_000 });
      await sleep(800);

      const imgs = await page.getByTestId('ai-photoreal-modal').locator('img').evaluateAll((els) =>
        els.map((el) => ({ alt: el.alt, w: el.naturalWidth, h: el.naturalHeight, len: el.src.length })),
      );
      assert.ok(imgs.length >= 2, 'Expected Before & After images');
      assert.ok(imgs.every((i) => i.w > 100 && i.len > 1000), `Invalid image dimensions: ${JSON.stringify(imgs)}`);
      metrics.photorealImages = imgs;
      await page.screenshot({ path: path.join(SHOTS_DIR, '04-ai-photoreal-render-before-after-slider.png') });

      await page.getByTestId('ai-photoreal-close-btn').click();
      await page.getByTestId('walkthrough-exit-btn').click();
      await page.getByTestId('3d-ai-interior-btn').waitFor({ state: 'visible', timeout: 10_000 });
      return `beforeBytes=${imgs[0].len}, afterBytes=${imgs[1].len}`;
    });

    // 4. AI Design Interior Copilot (Gemini 4 Hydrogen live apply > 0.25% diff)
    await check('4. AI Design Interior Copilot Live 3D Transformation (gemini-4-hydrogen)', async () => {
      await sleep(900);
      await page.getByTestId('3d-ai-interior-btn').click();
      await page.getByTestId('3d-ai-interior-panel').waitFor({ state: 'visible', timeout: 5_000 });
      await page.getByTestId('ai-interior-preset-modern-dark-marble-brass').click();
      await page.getByTestId('ai-interior-result-banner').waitFor({ state: 'visible', timeout: 60_000 });
      await sleep(1600);

      const summary = await page.getByTestId('ai-interior-result-banner').textContent();
      assert.ok(summary && !/error|unavailable|required/i.test(summary), `AI Design error: ${summary}`);
      const afterBuf = await page.screenshot({ path: path.join(SHOTS_DIR, '03-3d-interior-ai-designer-applied.png') });
      const diffPct = await computeCanvasDiffPct(page, beforeDesignBuf, afterBuf);
      metrics.aiInteriorDiffPct = diffPct;
      assert.ok(diffPct > 0.25, `Expected visual diff > 0.25%, got ${diffPct}%`);
      return `diffPct=${diffPct}%`;
    });

    // 5. 3D Building: Dusk Glow + AI Style Facade Architect (gemini-4-hydrogen)
    await check('5. 3D Building Realism + AI Style Facade Live Transformation', async () => {
      await page.getByTestId('tab-3d-building').click();
      await page.getByTestId('3d-building-workspace').waitFor({ state: 'visible', timeout: 20_000 });
      await sleep(2200);
      const beforeExtBuf = await page.screenshot();

      await page.getByTestId('building-ai-style-btn').click();
      await page.getByTestId('building-ai-facade-panel').waitFor({ state: 'visible', timeout: 5_000 });
      await page.getByTestId('building-ai-facade-apply-btn').click();
      await page.getByTestId('building-ai-facade-notes').waitFor({ state: 'visible', timeout: 60_000 });
      await sleep(1800);

      const notes = await page.getByTestId('building-ai-facade-notes').textContent();
      assert.ok(notes && notes.trim().length > 5);
      const afterExtBuf = await page.screenshot({ path: path.join(SHOTS_DIR, '05-3d-building-game-graphics-dusk-and-ai-facade.png') });
      const extDiff = await computeCanvasDiffPct(page, beforeExtBuf, afterExtBuf);
      metrics.aiExteriorDiffPct = extDiff;
      assert.ok(extDiff > 0.5, `Expected exterior visual diff > 0.5%, got ${extDiff}%`);
      return `extDiffPct=${extDiff}%`;
    });

    // 6. Structural AI Engineer Advisor (grounded in real FEA metrics + Re-Run FEA)
    await check('6. Structural Studio AI Engineer Review + Real FEA Re-Run', async () => {
      await page.getByTestId('tab-structural').click();
      await page.getByTestId('structural-rating-badge').locator('text=/\\d+\\/100/').waitFor({ state: 'visible', timeout: 60_000 });
      await page.getByTestId('structural-ai-advisor-btn').waitFor({ state: 'visible', timeout: 10_000 });
      await sleep(800);

      await page.getByTestId('structural-ai-advisor-btn').click();
      await page.getByTestId('structural-ai-advisor-summary').waitFor({ state: 'visible', timeout: 60_000 });
      const summary = await page.getByTestId('structural-ai-advisor-summary').textContent();
      assert.ok(summary && summary.trim().length > 15);
      metrics.structuralAdviceLen = summary.trim().length;

      const applyBtn = page.getByTestId('structural-ai-advisor-apply-fea-btn').first();
      if (await applyBtn.isVisible().catch(() => false)) {
        await applyBtn.click();
        await sleep(1500);
      }
      await page.screenshot({ path: path.join(SHOTS_DIR, '06-structural-ai-engineer-advisor.png') });
      return `adviceChars=${metrics.structuralAdviceLen}`;
    });

    // 7. BIM & MEP AI Coordination Advisor (grounded in real IFC4 + 5D BOQ)
    await check('7. BIM & MEP AI Coordination Advisor + Zero Runtime/CDN Errors', async () => {
      await page.getByTestId('tab-bim-mep').click();
      await page.getByTestId('bim-mep-workspace').locator('text=/BIM Score \\d+\\/100/').waitFor({ state: 'visible', timeout: 60_000 });
      await page.getByTestId('bim-ai-advisor-btn').waitFor({ state: 'visible', timeout: 10_000 });
      await sleep(800);

      await page.getByTestId('bim-ai-advisor-btn').click();
      await page.getByTestId('bim-ai-advisor-summary').waitFor({ state: 'visible', timeout: 60_000 });
      const summary = await page.getByTestId('bim-ai-advisor-summary').textContent();
      assert.ok(summary && summary.trim().length > 15);
      metrics.bimAdviceLen = summary.trim().length;
      await page.screenshot({ path: path.join(SHOTS_DIR, '07-bim-mep-ai-coordination-advisor.png') });

      assert.equal(externalRequests.length, 0, `External requests: ${externalRequests.join(', ')}`);
      assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
      assert.equal(httpErrors.length, 0, `HTTP errors: ${httpErrors.join(' | ')}`);
      return `bimAdviceChars=${metrics.bimAdviceLen}, external=0, errors=0`;
    });

    console.log('\nSTAGE_X_METRICS:', JSON.stringify(metrics, null, 2));
    if (failures.length > 0) {
      console.error(`\nStage X verification failed ${failures.length} check(s): ${failures.join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('\nSTAGE X VERIFICATION: 7/7 CHECKS PASSED');
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
