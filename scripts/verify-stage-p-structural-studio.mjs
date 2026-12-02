/**
 * STAGE P PRODUCTION VERIFICATION:
 * Flagship Full-Screen Structural Studio, Live 3D Hover + Deep X-Ray Inspector,
 * Slab Panel Engineering, Seismic Shake & 4D Pour Simulators, What-If Column Failure,
 * Pourability & Cost/CO2 Optimizer, and Consulting-Grade DBR PDF against http://127.0.0.1:3000.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';
const SHOTS_DIR = path.resolve('docs/screenshots/stage-p-verified');
await mkdir(SHOTS_DIR, { recursive: true });
const shot = name => path.join(SHOTS_DIR, name);

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: [
    '--enable-gpu',
    '--enable-unsafe-webgpu',
    '--use-gl=angle',
    ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
  ],
});
const context = await browser.newContext({
  baseURL: BASE_URL,
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();

const errors = [];
let lastAnalyze = null;
let lastGenerateBest = null;
let lastSimulateFailure = null;

page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
page.on('console', msg => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('response', async res => {
  const url = res.url();
  if (url.includes('/structural/analyze') && res.status() === 200) {
    lastAnalyze = await res.json().catch(() => null);
  }
  if (url.includes('/structural/generate-best') && res.status() === 200) {
    lastGenerateBest = await res.json().catch(() => null);
  }
  if (url.includes('/structural/simulate-column-failure') && res.status() === 200) {
    lastSimulateFailure = await res.json().catch(() => null);
  }
});

try {
  // 1. Login + Generate L-Shape Multi-Story Lift-Core Tower
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects', { timeout: 25_000 });
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected valid demo auth token');
  const authHeaders = { Authorization: `Bearer ${token}` };

  const projectId = `stage-p-${Date.now()}`;
  const genRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId,
      projectName: 'Stage P Flagship Structural Tower',
      plotWidthMm: 22000,
      plotDepthMm: 20000,
      numTypicalFloors: 4,
      flatsPerFloor: 2,
      verticalStackType: 'STILT_PLUS_N',
      buildingShape: 'L_SHAPE',
      roadFacing: 'North',
      roadWidthMm: 12000,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      units: [
        { unitIndex: 0, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
    },
  });
  assert.equal(genRes.status(), 200, 'Expected /api/projects/generate 200');
  const genJson = await genRes.json();
  const bld = genJson.building;
  await page.request.put(`/api/projects/${encodeURIComponent(bld.projectId)}/canonical`, {
    headers: authHeaders,
    data: { building: bld },
  });
  await page.goto(`/projects/${encodeURIComponent(bld.projectId)}`, { waitUntil: 'networkidle' });

  // Hard Lock: 8 top-bar tabs (with BIM & MEP beside Structural Analysis) in 52px single row
  const tabCount = await page.locator('[data-testid="studio-mode-tabs"] button').count();
  assert.equal(tabCount, 9, `Top bar must remain 9 tabs, got ${tabCount}`);

  // 2. Open Structural Analysis -> Full-bleed viewport >= 75%, drawer default closed, 0 overflow
  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 25_000 });
  await page.getByTestId('structural-3d-viewer').waitFor({ timeout: 25_000 });
  await page.waitForTimeout(1400);

  assert.ok(lastAnalyze, 'Expected /structural/analyze response on load');
  assert.ok((lastAnalyze.slabs?.length ?? 0) > 0, 'Expected explicit evaluated slabs[]');
  assert.ok((lastAnalyze.pourStages?.length ?? 0) >= 4, 'Expected 4D pourStages[]');
  assert.ok(lastAnalyze.costAndCarbon?.totalCostInr > 0, 'Expected costAndCarbon summary');
  assert.ok(lastAnalyze.deformationModes?.EQX?.length > 0, 'Expected deformationModes vectors');

  const layoutMetrics = await page.evaluate(() => {
    const ws = document.querySelector('[data-testid="structural-analysis-workspace"]')?.getBoundingClientRect();
    const viewer = document.querySelector('[data-testid="structural-3d-viewer"]')?.getBoundingClientRect();
    const drawerOpen = Boolean(document.querySelector('[data-testid="structural-inputs-drawer"]'));
    const overflowX = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    return {
      wsArea: ws ? ws.width * ws.height : 0,
      viewerArea: viewer ? viewer.width * viewer.height : 0,
      drawerOpen,
      overflowX,
    };
  });
  assert.equal(layoutMetrics.drawerOpen, false, 'Design Inputs drawer must start collapsed by default');
  assert.equal(layoutMetrics.overflowX, 0, 'Zero horizontal overflow required');
  assert.ok(layoutMetrics.viewerArea / Math.max(1, layoutMetrics.wsArea) >= 0.75, '3D viewport must occupy >= 75% area');

  // Test Design Inputs drawer open/close toggle & Fullscreen toggle
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.getByTestId('structural-inputs-drawer').waitFor({ timeout: 5_000 });
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="structural-inputs-drawer"]'));

  await page.getByTestId('structural-fullscreen-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="structural-analysis-workspace"]')?.getAttribute('data-fullscreen') === 'true');
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot('01-fullscreen-studio-viewport.png'), animations: 'disabled' });
  await page.getByTestId('structural-fullscreen-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="structural-analysis-workspace"]')?.getAttribute('data-fullscreen') === 'false');

  // Test Vertical Story Slice Slider
  await page.getByTestId('structural-story-rail').waitFor({ timeout: 5_000 });
  const initialMeshes = Number(await page.getByTestId('structural-3d-viewer').getAttribute('data-concrete-meshes'));
  await page.getByTestId('structural-floor-slice-slider').fill('1');
  await page.getByTestId('structural-floor-slice-slider').dispatchEvent('change');
  await page.waitForTimeout(350);
  const slicedMeshes = Number(await page.getByTestId('structural-3d-viewer').getAttribute('data-concrete-meshes'));
  assert.ok(slicedMeshes > 0 && slicedMeshes < initialMeshes, `Expected floor slice to reduce visible meshes (${slicedMeshes} < ${initialMeshes})`);
  await page.getByTestId('structural-story-rail').getByRole('button', { name: 'ALL' }).click();
  await page.waitForTimeout(350);

  // 3. Hover Tooltip & Deep X-Ray Member Inspector (scan grid over 3D canvas)
  const canvasBox = await page.getByTestId('structural-3d-canvas').boundingBox();
  assert.ok(canvasBox && canvasBox.width > 400, 'Expected WebGL canvas bounding box');
  let hitPoint = null;
  for (let row = 0; row < 5 && !hitPoint; row++) {
    for (let col = 0; col < 7 && !hitPoint; col++) {
      const px = canvasBox.x + canvasBox.width * (0.28 + col * 0.075);
      const py = canvasBox.y + canvasBox.height * (0.28 + row * 0.1);
      await page.mouse.move(px, py);
      await page.waitForTimeout(45);
      if (await page.getByTestId('structural-hover-tooltip').isVisible()) {
        hitPoint = { px, py };
      }
    }
  }
  assert.ok(hitPoint, 'Expected hover over 3D member to reveal live hover tooltip');

  await page.mouse.click(hitPoint.px, hitPoint.py);
  await page.getByTestId('structural-member-inspector').waitFor({ timeout: 8_000 });
  await page.getByTestId('inspector-pourability-card').waitFor({ timeout: 5_000 });

  await page.getByTestId('inspector-tab-section').click();
  await page.getByTestId('inspector-cross-section-svg').waitFor({ timeout: 5_000 });
  await page.screenshot({ path: shot('02-slab-beam-hover-and-deep-inspector.png'), animations: 'disabled' });

  await page.getByTestId('inspector-tab-forces').click();
  await page.getByTestId('inspector-tab-knowhow').click();
  await page.getByTestId('inspector-knowhow-panel').waitFor({ timeout: 5_000 });
  await page.getByTestId('structural-inspector-close-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="structural-member-inspector"]'));

  // 4. What-If Column Failure Stress Test (click a Column in 2D Heatmap -> open Inspector -> Simulate Failure)
  await page.getByTestId('structural-subview-heatmap').click();
  await page.getByTestId('structural-utilization-heatmap').waitFor({ timeout: 8_000 });
  await page.locator('[data-testid="structural-utilization-heatmap"] rect').first().click();
  await page.getByTestId('structural-member-inspector').waitFor({ timeout: 8_000 });
  await page.getByTestId('simulate-column-failure-btn').click();
  await page.getByTestId('column-failure-impact-banner').waitFor({ timeout: 25_000 });
  assert.ok(lastSimulateFailure?.redistributedAxialKn > 0, 'Expected positive redistributed axial load');
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot('03-whatif-column-failure-redistribution.png'), animations: 'disabled' });
  await page.getByTestId('reset-column-failure-banner-btn').click();
  await page.getByTestId('structural-inspector-close-btn').click();

  // 5. Seismic Shake Mode Simulator (EQX -> EQY -> GRAVITY -> Exaggeration -> Clean Reset)
  await page.getByTestId('structural-seismic-sim-btn').click();
  await page.getByTestId('seismic-shake-bar').waitFor({ timeout: 5_000 });
  await page.getByTestId('seismic-mode-EQX').click();
  await page.getByTestId('seismic-exaggeration-slider').fill('75');
  await page.getByTestId('seismic-exaggeration-slider').dispatchEvent('change');
  await page.waitForTimeout(500);
  await page.getByTestId('seismic-mode-EQY').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot('04-seismic-shake-mode-simulation.png'), animations: 'disabled' });
  await page.getByTestId('seismic-mode-GRAVITY').click();
  await page.waitForTimeout(250);
  await page.getByTestId('seismic-stop-btn').click();
  assert.equal(await page.getByTestId('structural-3d-viewer').getAttribute('data-seismic-mode'), 'NONE');

  // 6. 4D Construction Pour Sequence & Live Cost / Carbon Counters
  await page.getByTestId('structural-4d-pour-btn').click();
  await page.getByTestId('pour-4d-bar').waitFor({ timeout: 5_000 });
  const stage0Text = await page.getByTestId('pour-cumulative-readout').innerText();
  await page.getByTestId('pour-stage-slider').fill('3');
  await page.getByTestId('pour-stage-slider').dispatchEvent('change');
  await page.getByTestId('pour-phase-SHUTTERING').click();
  await page.waitForTimeout(450);
  const stage3Text = await page.getByTestId('pour-cumulative-readout').innerText();
  assert.notEqual(stage0Text, stage3Text, 'Expected cumulative readout to advance monotonically with 4D pour stage');
  await page.screenshot({ path: shot('05-4d-pour-timeline-cost-carbon.png'), animations: 'disabled' });
  await page.getByTestId('structural-4d-pour-btn').click(); // close 4D Pour

  // 7. Generate Best Structure Savings Card + Multi-Page Consulting DBR PDF
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.getByTestId('structural-inputs-drawer').waitFor({ timeout: 5_000 });
  await page.getByLabel('Concrete').selectOption('M20');
  await page.getByLabel('Seismic Zone').selectOption('V');
  lastGenerateBest = null;
  await page.getByTestId('structural-generate-best-btn').click();
  await page.getByTestId('best-structure-savings-card').waitFor({ timeout: 35_000 });
  assert.ok(lastGenerateBest?.maxDcRatio <= 0.92, `Expected optimal maxDcRatio <= 0.92, got ${lastGenerateBest?.maxDcRatio}`);
  assert.ok(lastGenerateBest?.optimizationDelta, 'Expected optimizationDelta comparison');

  const pdfDownloadP = page.waitForEvent('download');
  await page.getByTestId('structural-download-pdf-btn').click();
  const pdfFile = await (await pdfDownloadP).path();
  const pdfBuf = await readFile(pdfFile);
  assert.equal(pdfBuf.subarray(0, 5).toString(), '%PDF-', 'Expected valid PDF header');
  assert.ok(pdfBuf.length > 35_000, `Expected consulting DBR PDF > 35 KB, got ${pdfBuf.length} bytes`);
  const rawPdfStr = pdfBuf.toString('latin1');
  let pdfSearchText = rawPdfStr.replace(/stream[\r\n]+[\s\S]*?[\r\n]+endstream/g, '');
  for (const ms of rawPdfStr.matchAll(/<<([\s\S]*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const dict = ms[1] || '';
    if (dict.includes('/Subtype /Image')) continue; // skip raster RGB pixel XObjects
    try {
      const dec = inflateSync(Buffer.from(ms[2], 'latin1')).toString('utf8');
      if (/\bBT\b/.test(dec)) pdfSearchText += '\n' + dec;
    } catch {}
  }
  assert.ok(!/[\u4e00-\u9fff]|StructureClaw|PKPM|YJK/.test(pdfSearchText), 'Zero Chinese or legacy names allowed in DBR PDF text');
  await page.screenshot({ path: shot('06-generate-best-savings-and-dbr-pdf.png'), animations: 'disabled' });

  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join(' | ')}`);
  console.log('STAGE P VERIFICATION PASSED ALL CHECKS:', {
    bestScore: lastGenerateBest.structuralRating?.totalScore,
    maxDc: lastGenerateBest.maxDcRatio,
    slabsCount: lastAnalyze.slabs.length,
    pourStages: lastAnalyze.pourStages.length,
    dbrPdfBytes: pdfBuf.length,
  });
} finally {
  await browser.close();
}
