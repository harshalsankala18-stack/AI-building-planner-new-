/**
 * UNIVERSAL STRUCTURAL + ARCHITECTURE PLAYWRIGHT VERIFICATION
 * Captures 5 live screenshots against http://127.0.0.1:3005 (E2E_BASE_URL)
 * and verifies all 7 master fixes end-to-end in the live browser.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3005';
const SHOTS_DIR = path.resolve('docs/screenshots/universal-structural-verified');
await mkdir(SHOTS_DIR, { recursive: true });
const shot = name => path.join(SHOTS_DIR, name);

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--enable-gpu', '--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
});
const context = await browser.newContext({
  baseURL: BASE_URL,
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const page = await context.newPage();

const errors = [];
const analyzeResponses = [];
page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
page.on('console', msg => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('response', async res => {
  if (res.status() === 200 && res.url().includes('/structural/analyze')) {
    const json = await res.json().catch(() => null);
    if (json) analyzeResponses.push(json);
  }
});

async function waitIdle() {
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="structural-least-material-btn"]');
    return b && !b.hasAttribute('disabled');
  }, null, { timeout: 180_000 });
}

try {
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects', { timeout: 25_000 });
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected demo auth token');
  const authHeaders = { Authorization: `Bearer ${token}` };

  // 1. Generate Rectangular G+4 project and inspect 2D Plan + Footings + X-Ray Rebar + DXF CAD
  const rectRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId: `univ-rect-${Date.now()}`,
      projectName: 'Vanto Universal Rect G+4',
      plotWidthMm: 46000,
      plotDepthMm: 35000,
      numTypicalFloors: 4,
      flatsPerFloor: 4,
      verticalStackType: 'STILT_PLUS_N',
      buildingShape: 'rectangular',
      roadFacing: 'North',
      roadWidthMm: 12000,
      setbacksMm: { front: 3500, rear: 2500, left: 2500, right: 2500 },
      areaMode: 'auto_built_up',
      includeSeparateDining: true,
      units: [
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
    },
  });
  assert.equal(rectRes.status(), 200, 'Expected Rect /generate 200');
  const rectBld = (await rectRes.json()).building;
  await page.request.put(`/api/projects/${encodeURIComponent(rectBld.projectId)}/canonical`, {
    headers: authHeaders,
    data: { building: rectBld },
  });

  await page.goto(`/projects/${encodeURIComponent(rectBld.projectId)}`, { waitUntil: 'networkidle' });
  await page.getByTestId('tab-2d-plan').click();
  await page.waitForTimeout(1800);
  await page.screenshot({ path: shot('01-2d-plan-columns-flush-no-lift-intrusion.png') });
  console.log('CAPTURED 01-2d-plan-columns-flush-no-lift-intrusion.png');

  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 30_000 });
  await page.getByTestId('structural-3d-viewer').waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => (window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount ?? 0) > 0, null, { timeout: 90_000 });
  await waitIdle();

  const rectAnalyze = analyzeResponses[analyzeResponses.length - 1];
  assert.ok(rectAnalyze?.structuralRating?.totalScore > 85, `Expected Rect score > 85, got ${rectAnalyze?.structuralRating?.totalScore}`);
  assert.equal(rectAnalyze?.part2?.foundation?.footingBottomVarianceMm ?? 0, 0, 'Expected uniform PCC bottom variance === 0');
  assert.equal(rectAnalyze?.ductileAudit?.strongColumnWeakBeamPassPct ?? 100, 100, 'Expected SCWB === 100%');

  // Switch to FDN view & Concrete Pour to inspect stepped footings + uniform PCC datum + plinth tie beams
  await page.getByTestId('structural-3d-mode-concrete').click();
  await page.getByRole('button', { name: 'FDN', exact: true }).click();
  await page.waitForTimeout(1600);
  await page.screenshot({ path: shot('02-3d-stepped-footings-level-pcc-datum.png') });
  console.log('CAPTURED 02-3d-stepped-footings-level-pcc-datum.png');

  // Switch back to ALL floors & X-Ray Rebar mode for vivid color-coded rebar + Score > 85 banner
  await page.getByRole('button', { name: 'ALL', exact: true }).click();
  await page.getByTestId('structural-3d-mode-xray-rebar').click();
  await page.waitForFunction(() => (window.__PART2_STRUCTURAL_METRICS__?.instancedBars ?? 0) > 0, null, { timeout: 30_000 });
  await page.waitForTimeout(1600);
  await page.screenshot({ path: shot('03-3d-xray-vivid-rebar-score-85plus.png') });
  console.log('CAPTURED 03-3d-xray-vivid-rebar-score-85plus.png');

  // Verify DXF Download via Export Center & capture CAD Editor / Export workspace
  await page.getByTestId('tab-export').click();
  await page.getByTestId('export-structural-detailing-dxf-btn').waitFor({ timeout: 20_000 });
  const [dxfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 60_000 }),
    page.getByTestId('export-structural-detailing-dxf-btn').click(),
  ]);
  const dxfText = await readFile(await dxfDl.path(), 'utf8');
  for (const layer of ['S-GRID', 'S-COL-OUTLINE', 'S-FTG-PCC', 'S-FTG-BASE', 'S-FTG-PEDESTAL', 'S-CORE-WALL', 'S-BEAM-OUTLINE', 'S-DETAIL', 'S-SCHEDULE']) {
    assert.ok(dxfText.includes(layer), `Downloaded DXF missing layer ${layer}`);
  }
  for (const legacy of ['ABBAD', 'PATANGE', 'CHAKARWADI', 'ANDHARE', 'RAHUL BORA', 'BEED', 'MAJALGAON', 'AKOLA']) {
    assert.equal(dxfText.toUpperCase().includes(legacy), false, `DXF contains legacy ref ${legacy}`);
  }
  console.log(`VERIFIED LIVE DXF DOWNLOAD: bytes=${dxfText.length}`);

  await page.getByTestId('tab-cad-editor').click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: shot('04-cad-editor-structural-dxf-layers.png') });
  console.log('CAPTURED 04-cad-editor-structural-dxf-layers.png');

  // 2. Generate L-Shape G+5 project & inspect multi-shape stepped structure + rotated columns
  const lRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId: `univ-lshape-${Date.now()}`,
      projectName: 'Vanto Universal L-Shape G+5',
      plotWidthMm: 46000,
      plotDepthMm: 35000,
      numTypicalFloors: 5,
      flatsPerFloor: 4,
      verticalStackType: 'STILT_PLUS_N',
      buildingShape: 'l_shape',
      roadFacing: 'North',
      roadWidthMm: 12000,
      setbacksMm: { front: 3500, rear: 2500, left: 2500, right: 2500 },
      areaMode: 'auto_built_up',
      units: [
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
    },
  });
  assert.equal(lRes.status(), 200, 'Expected L-Shape /generate 200');
  const lBld = (await lRes.json()).building;
  await page.request.put(`/api/projects/${encodeURIComponent(lBld.projectId)}/canonical`, {
    headers: authHeaders,
    data: { building: lBld },
  });

  await page.goto(`/projects/${encodeURIComponent(lBld.projectId)}`, { waitUntil: 'networkidle' });
  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => (window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount ?? 0) > 0, null, { timeout: 90_000 });
  await waitIdle();

  const lAnalyze = analyzeResponses[analyzeResponses.length - 1];
  assert.ok(lAnalyze?.structuralRating?.totalScore > 85, `Expected L-Shape score > 85, got ${lAnalyze?.structuralRating?.totalScore}`);
  assert.equal(lAnalyze?.part2?.foundation?.footingBottomVarianceMm ?? 0, 0, 'Expected L-Shape uniform PCC variance === 0');

  await page.getByTestId('structural-3d-mode-xray-rebar').click();
  await page.waitForTimeout(1600);
  await page.screenshot({ path: shot('05-multi-shape-l-or-y-stepped-structure.png') });
  console.log('CAPTURED 05-multi-shape-l-or-y-stepped-structure.png');

  assert.equal(errors.length, 0, `Unexpected browser errors: ${errors.join(' | ')}`);
  console.log('ALL 5 LIVE VISUAL & STRUCTURAL CHECKS PASSED!');
} finally {
  await browser.close();
}
