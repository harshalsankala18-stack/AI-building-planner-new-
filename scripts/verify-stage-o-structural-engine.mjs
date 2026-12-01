import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const baseURL = process.env.STAGE_O_BASE_URL || 'http://localhost:3000';
const shotsDir = fileURLToPath(new URL('../docs/screenshots/stage-o-verified/', import.meta.url));
await mkdir(shotsDir, { recursive: true });

const shot = name => path.join(shotsDir, name);

const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--enable-gpu',
    '--enable-unsafe-webgpu',
    '--use-gl=angle',
    ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : []),
  ],
});

const context = await browser.newContext({
  baseURL,
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();
page.setDefaultTimeout(45_000);

const errors = [];
const cadLoaded = [];
let lastAnalyze = null;
let lastGenerateBest = null;

await context.route(/^https?:/, route => {
  if (new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();
  return route.abort();
});

page.on('console', m => {
  if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
});
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('response', async res => {
  const url = res.url();
  if (res.status() >= 400 && !url.includes('favicon.ico')) {
    errors.push(`HTTP ${res.status()} ${url}`);
  }
  if (url.includes('/structural/analyze') && res.status() === 200) {
    lastAnalyze = await res.json().catch(() => null);
  }
  if (url.includes('/structural/generate-best') && res.status() === 200) {
    lastGenerateBest = await res.json().catch(() => null);
  }
});

await page.exposeFunction('recordStageOCadLoaded', data => {
  if (data?.type === 'CAD_LOADED') cadLoaded.push(data);
});
await page.addInitScript(() => {
  window.addEventListener('message', ev => {
    if (ev.origin === location.origin && ev.data?.type === 'CAD_LOADED') {
      window.recordStageOCadLoaded(ev.data);
    }
  });
});

try {
  // 1. Authenticate + Create multi-story L-shaped tower with Lift & Stair Core
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects', { timeout: 25_000 });
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected valid demo auth token');
  const authHeaders = { Authorization: `Bearer ${token}` };

  const projectId = `stage-o-${Date.now()}`;
  const genRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId,
      projectName: 'Stage O Pro Structural Tower',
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
  const canonRes = await page.request.put(`/api/projects/${encodeURIComponent(bld.projectId)}/canonical`, {
    headers: authHeaders,
    data: { building: bld },
  });
  assert.ok(canonRes.ok(), 'Expected /canonical PUT 200');
  await page.goto(`/projects/${encodeURIComponent(bld.projectId)}`, { waitUntil: 'networkidle' });

  // Verify strictly 7 top-bar tabs at 1440px
  const tabCount = await page.locator('[data-testid="studio-mode-tabs"] button').count();
  assert.equal(tabCount, 8, `Top bar must stay strictly 8 tabs, got ${tabCount}`);

  // 2. Open Structural Analysis -> verify full-bleed 3D Concrete & Rebar + Rating + Heatmap
  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 25_000 });
  await page.getByTestId('structural-3d-viewer').waitFor({ timeout: 25_000 });
  await page.waitForTimeout(1200);

  assert.ok(lastAnalyze, 'Expected initial /structural/analyze payload');
  const viewerStats = await page.getByTestId('structural-3d-viewer').evaluate(el => ({
    concrete: Number(el.getAttribute('data-concrete-meshes') || '0'),
    rebar: Number(el.getAttribute('data-rebar-meshes') || '0'),
    mode: el.getAttribute('data-view-mode'),
  }));
  console.log('STAGE O VIEWER STATS:', viewerStats, 'RATING:', lastAnalyze.structuralRating?.totalScore);
  assert.ok(viewerStats.concrete > 10, 'Expected concrete 3D meshes > 10');
  assert.ok(viewerStats.rebar > 30, 'Expected 3D rebar meshes > 30');
  await page.screenshot({ path: shot('01-structural-3d-concrete-and-rebar.png'), animations: 'disabled' });

  // 3. Test Live Material Physics: open Design Inputs drawer, change concreteDensityKnM3 (25->20), then steelDensityKgM3 (7850->8000)
  const baseShearBefore = lastAnalyze.baseShearKn;
  lastAnalyze = null;
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.getByTestId('structural-inputs-drawer').waitFor({ timeout: 5_000 });
  await page.getByTestId('input-concrete-density').fill('20');
  await page.getByTestId('structural-analyze-btn').click();
  await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="structural-3d-viewer"]')) && !document.querySelector('[data-testid="structural-inputs-drawer"]'));
  await page.waitForTimeout(600);
  assert.ok(lastAnalyze, 'Expected re-analyze response after concrete density update');
  assert.ok(lastAnalyze.baseShearKn < baseShearBefore, `Concrete 25->20 must reduce Base Shear (${lastAnalyze.baseShearKn} < ${baseShearBefore})`);
  const baseShearAfter = lastAnalyze.baseShearKn;
  const steelBefore = lastAnalyze.steelMt;

  lastAnalyze = null;
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.getByTestId('structural-inputs-drawer').waitFor({ timeout: 5_000 });
  await page.getByTestId('input-steel-density').fill('8000');
  await page.getByTestId('structural-analyze-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="structural-inputs-drawer"]'));
  await page.waitForTimeout(600);
  assert.ok(lastAnalyze, 'Expected re-analyze response after steel density update');
  assert.ok(lastAnalyze.steelMt > steelBefore, `Steel 7850->8000 must increase BBS Steel MT (${lastAnalyze.steelMt} > ${steelBefore})`);
  console.log('DENSITY PHYSICS DELTA:', { baseShearBefore, baseShearAfter, steelBefore, steelAfter: lastAnalyze.steelMt });

  // 4. Switch to Zone V + M20 -> Generate Best Structure -> Inspect 5-Pillar Scorecard Popover
  await page.getByTestId('structural-inputs-drawer-toggle').click();
  await page.getByTestId('structural-inputs-drawer').waitFor({ timeout: 5_000 });
  await page.getByLabel('Concrete').selectOption('M20');
  await page.getByLabel('Seismic Zone').selectOption('V');
  await page.getByTestId('input-concrete-density').fill('25');
  await page.getByTestId('input-steel-density').fill('7850');
  lastGenerateBest = null;
  await page.getByTestId('structural-generate-best-btn').click();
  await page.getByTestId('best-structure-savings-card').waitFor({ timeout: 35_000 });
  assert.ok(lastGenerateBest, 'Expected /structural/generate-best payload');
  assert.ok(lastGenerateBest.maxDcRatio <= 0.92, `Best structure maxDcRatio must be <= 0.92, got ${lastGenerateBest.maxDcRatio}`);
  assert.ok(lastGenerateBest.maxDriftRatio <= 0.0040, `Best structure drift <= 0.0040, got ${lastGenerateBest.maxDriftRatio}`);

  await page.getByTestId('structural-rating-badge').click();
  await page.getByTestId('structural-scorecard-popover').waitFor({ timeout: 5_000 });
  await page.screenshot({ path: shot('02-structural-best-structure-rating-scorecard.png'), animations: 'disabled' });
  await page.getByTestId('structural-rating-badge').click(); // close popover

  // 5. Sub-views: BMD/SFD & Drift + Rebar & BBS Schedule + Downloads
  await page.getByTestId('structural-subview-diagrams').click();
  await page.getByTestId('structural-drift-profile').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot('03-structural-bmd-sfd-drift-and-shearwalls.png'), animations: 'disabled' });

  await page.getByTestId('structural-subview-bbs').click();
  await page.getByTestId('bbs-schedule-table').waitFor({ timeout: 10_000 });
  await page.screenshot({ path: shot('04-structural-bbs-schedule-and-csv.png'), animations: 'disabled' });

  const bbsDownloadP = page.waitForEvent('download');
  await page.getByTestId('structural-download-bbs-btn').click();
  const bbsFile = await (await bbsDownloadP).path();
  const bbsText = await readFile(bbsFile, 'utf8');
  assert.ok(bbsText.includes('BarMark,MemberType'), 'BBS CSV header missing');

  const dxfDownloadP = page.waitForEvent('download');
  await page.getByTestId('structural-download-dxf-btn').click();
  const dxfFile = await (await dxfDownloadP).path();
  const dxfText = await readFile(dxfFile, 'utf8');
  assert.ok(dxfText.includes('S-REBAR-MAIN') && dxfText.includes('EOF'), 'Detailing DXF invalid');

  // 6. Open Detailing in CAD Editor -> verify STRUCTURAL_DETAILING loads inside AutoCAD UI
  await page.getByTestId('structural-open-cad-btn').click();
  const deadline = Date.now() + 30_000;
  while (!cadLoaded.some(e => e.floorId === 'STRUCTURAL_DETAILING') && Date.now() < deadline) {
    await page.waitForTimeout(150);
  }
  const cadEvt = cadLoaded.find(e => e.floorId === 'STRUCTURAL_DETAILING');
  assert.ok(cadEvt, 'Expected CAD_LOADED for STRUCTURAL_DETAILING sheet');
  assert.ok(cadEvt.entityCount > 40, `Expected > 40 CAD entities, got ${cadEvt.entityCount}`);
  assert.ok(cadEvt.layerNames.includes('S-REBAR-MAIN'), 'Expected S-REBAR-MAIN layer in CAD Editor');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: shot('05-structural-detailing-in-cad-editor.png'), animations: 'disabled' });

  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join(' | ')}`);
  console.log('STAGE O VERIFICATION PASSED ALL CHECKS:', {
    bestScore: lastGenerateBest.structuralRating?.totalScore,
    cadEntities: cadEvt.entityCount,
    cadLayers: cadEvt.layerNames.length,
  });
} finally {
  await browser.close();
}
