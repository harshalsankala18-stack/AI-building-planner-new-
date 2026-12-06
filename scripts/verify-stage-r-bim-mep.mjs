/**
 * STAGE R PRODUCTION VERIFICATION:
 * OpenBIM IFC4 & 3D MEP Coordination Studio (IfcOpenShell + @ifc-lite/sdk + @ifc-lite/lists),
 * Dedicated 8th `BIM & MEP` Tab (52px Single Row), 1-Click Auto-Reroute (0 Hard Clashes),
 * IDS 5-Pillar Compliance Score (>= 85 Emerald), 6-Discipline 5D BOQ,
 * Exports (IFC4 / BCF 2.1 / 5D CSV / Consulting PDF > 25 KB), & External .IFC Round-Trip.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyIfcWithIfcLite } from '../packages/bim-engine/dist/ifc-verify.js';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';
const SHOTS_DIR = path.resolve('docs/screenshots/stage-r-verified');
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
const externalUrls = [];
let lastBimBuild = null;
let lastBimReroute = null;
let lastBimImport = null;

page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
page.on('console', msg => {
  if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
});
page.on('request', req => {
  const u = req.url();
  if (!u.startsWith('http://127.0.0.1') && !u.startsWith('http://localhost') && !u.startsWith('data:') && !u.startsWith('blob:')) {
    externalUrls.push(u);
  }
});
page.on('response', async res => {
  const url = res.url();
  if (url.includes('/bim/build') && res.status() === 200) {
    lastBimBuild = await res.json().catch(() => null);
  }
  if (url.includes('/bim/auto-reroute') && res.status() === 200) {
    lastBimReroute = await res.json().catch(() => null);
  }
  if (url.includes('/bim/import-ifc') && res.status() === 200) {
    lastBimImport = await res.json().catch(() => null);
  }
});

try {
  // 1. Authenticate & Generate Multi-Story Tower
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects', { timeout: 25_000 });

  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected valid demo session token');
  const authHeaders = { Authorization: `Bearer ${token}` };

  const projectId = `stage-r-${Date.now()}`;
  const genRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId,
      projectName: 'Stage R OpenBIM Coordinated Tower',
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

  // Verify 8 top-bar tabs fit strictly in single 52px row
  const tabMetrics = await page.locator('.studio-top-bar').evaluate(bar => {
    const tabs = [...bar.querySelectorAll('[data-tab]')];
    const rects = tabs.map(t => t.getBoundingClientRect());
    return {
      order: tabs.map(t => t.dataset.tab).join(','),
      height: bar.getBoundingClientRect().height,
      singleRow: rects.every(r => Math.abs(r.top - rects[0].top) <= 1),
      overflow: bar.scrollWidth > bar.clientWidth || document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  assert.equal(
    tabMetrics.order,
    '2d-plan,cad-editor,2d-sheet,3d-studio,3d-building,split-view,structural,bim-mep,export',
    `Unexpected tab order: ${tabMetrics.order}`,
  );
  assert.equal(tabMetrics.height, 52, `Top bar must remain 52px, got ${tabMetrics.height}`);
  assert.equal(tabMetrics.singleRow, true, 'All 8 tabs must stay on one horizontal row');
  assert.equal(tabMetrics.overflow, false, 'Top bar must have 0px horizontal overflow');

  // 2. Open BIM & MEP Studio
  await page.getByTestId('tab-bim-mep').click();
  await page.getByTestId('bim-mep-workspace').waitFor({ timeout: 25_000 });
  await page.getByTestId('bim-3d-canvas').waitFor({ timeout: 25_000 });
  await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="bim-score-pill"]')), { timeout: 30_000 });
  await page.waitForTimeout(1400);

  assert.ok(lastBimBuild, 'Expected initial POST /bim/build 200 response');
  assert.equal(lastBimBuild.ifcVerification.completeness, 'complete', 'Expected @ifc-lite completeness === complete');
  assert.equal(lastBimBuild.boq5d.subtotals.length, 6, 'Expected 6 disciplines in 5D BOQ');

  await page.screenshot({ path: shot('01-bim-3d-federated-before-reroute.png'), animations: 'disabled' });

  // 3. Open Clash Matrix -> Click Focus in 3D -> Verify BimElementInspector
  await page.getByTestId('bim-subview-clashes').click();
  await page.waitForTimeout(450);
  const firstFocusBtn = page.locator('[data-testid^="focus-clash-"]').first();
  if ((await firstFocusBtn.count()) > 0) {
    await firstFocusBtn.click();
    await page.getByTestId('bim-element-inspector').waitFor({ timeout: 8_000 });
    await page.waitForTimeout(600);
  }
  await page.screenshot({ path: shot('02-bim-clash-matrix-and-3d-focus.png'), animations: 'disabled' });

  // Close inspector before auto-reroute
  const inspectorClose = page.locator('[data-testid="bim-element-inspector"] button[title="Close Inspector"]');
  if (await inspectorClose.isVisible().catch(() => false)) {
    await inspectorClose.click();
  }

  // 4. 1-Click Auto-Reroute Clashes -> Assert 0 Hard Clashes & >= 85 Emerald BIM Score
  const [rrHttpRes] = await Promise.all([
    page.waitForResponse(r => r.url().includes('/bim/auto-reroute'), { timeout: 35_000 }),
    page.getByTestId('bim-auto-reroute-btn').click(),
  ]);
  assert.equal(rrHttpRes.status(), 200, 'Expected /bim/auto-reroute HTTP 200');
  if (!lastBimReroute) {
    lastBimReroute = await rrHttpRes.json().catch(() => null);
  }
  await page.waitForTimeout(400);

  assert.ok(lastBimReroute, 'Expected /bim/auto-reroute 200 response');
  if (lastBimReroute.rerouteSummary.hardClashesAfter !== 0) {
    console.error(
      'HARD_CLASHES_DEBUG:',
      JSON.stringify(
        lastBimReroute.clashes
          .filter(c => c.severity === 'HARD')
          .map(c => ({ code: c.code, kind: c.pairKind, a: c.elementAId, b: c.elementBId, ctr: c.centerMm, clr: c.clearanceMm })),
      ),
    );
  }
  assert.equal(lastBimReroute.rerouteSummary.hardClashesAfter, 0, 'Expected 0 hard clashes after Auto-Reroute');
  assert.ok(lastBimReroute.rerouteSummary.minClearHeadroomMm >= 2400, 'Expected >= 2400mm clear headroom');
  assert.ok(lastBimReroute.idsAudit.bimScore >= 85, `Expected Emerald bimScore >= 85, got ${lastBimReroute.idsAudit.bimScore}`);
  assert.equal(lastBimReroute.idsAudit.badgeColor, 'emerald', 'Expected emerald badge color after coordination');

  // Test horizontal clipping section slider
  await page.getByTestId('bim-section-slider').fill('65');
  await page.getByTestId('bim-section-slider').dispatchEvent('change');
  await page.waitForTimeout(400);
  await page.getByTestId('bim-section-slider').fill('100');
  await page.getByTestId('bim-section-slider').dispatchEvent('change');
  await page.waitForTimeout(350);

  await page.screenshot({ path: shot('03-bim-after-auto-reroute-zero-clashes.png'), animations: 'disabled' });

  // 5. Verify MEP Schedules & IDS Compliance Sub-Views
  await page.getByTestId('bim-subview-schedules').click();
  await page.waitForTimeout(500);
  await page.getByTestId('bim-subview-ids').click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: shot('04-bim-mep-schedules-and-ids.png'), animations: 'disabled' });

  // 6. Verify 5D Cost BOQ (6 Disciplines)
  await page.getByTestId('bim-subview-boq').click();
  await page.waitForTimeout(500);
  const boqText = await page.getByTestId('bim-mep-workspace').innerText();
  for (const d of ['Architecture', 'Structure', 'Plumbing', 'Electrical', 'HVAC', 'Fire']) {
    assert.ok(boqText.includes(d), `5D BOQ view missing discipline: ${d}`);
  }
  await page.screenshot({ path: shot('05-bim-5d-cost-boq.png'), animations: 'disabled' });

  // Return to 3D Canvas for downloads & round-trip import
  await page.getByTestId('bim-subview-3d').click();
  await page.waitForTimeout(400);

  // 7. Trigger & Verify All 4 Downloads (.ifc, .bcfzip, .csv, .pdf)
  const dlDir = await mkdtemp(path.join(tmpdir(), 'stage-r-downloads-'));

  const [ifcDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 25_000 }),
    page.getByTestId('bim-export-ifc-btn').click(),
  ]);
  const ifcPath = path.join(dlDir, 'federated.ifc');
  await ifcDl.saveAs(ifcPath);
  const ifcText = await readFile(ifcPath, 'utf8');
  assert.ok(ifcText.startsWith('ISO-10303-21;'), 'Downloaded .ifc must start with ISO-10303-21;');
  const liteCheck = await verifyIfcWithIfcLite(ifcText, 4, {});
  assert.equal(liteCheck.verified, true, 'Downloaded .ifc must parse with @ifc-lite/sdk/headless');
  assert.equal(liteCheck.completeness, 'complete', 'Downloaded .ifc must pass @ifc-lite completeness check');

  const [bcfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 25_000 }),
    page.getByTestId('bim-export-bcf-btn').click(),
  ]);
  const bcfPath = path.join(dlDir, 'clashes.bcfzip');
  await bcfDl.saveAs(bcfPath);
  const bcfBytes = await readFile(bcfPath);
  assert.equal(bcfBytes.subarray(0, 2).toString('utf8'), 'PK', 'Downloaded .bcfzip must be valid ZIP archive');
  assert.ok(bcfBytes.toString('utf8').includes('bcf.version'), 'BCF archive missing bcf.version');

  const [csvDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 25_000 }),
    page.getByTestId('bim-export-boq-btn').click(),
  ]);
  const csvPath = path.join(dlDir, 'boq-5d.csv');
  await csvDl.saveAs(csvPath);
  const csvText = await readFile(csvPath, 'utf8');
  for (const d of ['Architecture', 'Structure', 'Plumbing', 'Electrical', 'HVAC', 'Fire']) {
    assert.ok(csvText.includes(d), `5D CSV missing discipline: ${d}`);
  }

  const [pdfDl] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    page.getByTestId('bim-export-pdf-btn').click(),
  ]);
  const pdfPath = path.join(dlDir, 'bim-report.pdf');
  await pdfDl.saveAs(pdfPath);
  const pdfBytes = await readFile(pdfPath);
  assert.equal(pdfBytes.subarray(0, 5).toString('utf8'), '%PDF-', 'BIM PDF must have %PDF- header');
  assert.ok(pdfBytes.length > 25 * 1024, `BIM PDF must exceed 25 KB, got ${pdfBytes.length} bytes`);

  // 8. External .IFC Re-Import Round-Trip Verification
  const uploadIfcPath = path.join(dlDir, 'roundtrip-reimport.ifc');
  await writeFile(uploadIfcPath, ifcText, 'utf8');
  await page.getByTestId('bim-import-ifc-input').setInputFiles(uploadIfcPath);
  await page.getByTestId('bim-imported-banner').waitFor({ timeout: 25_000 });
  await page.waitForTimeout(900);

  assert.ok(lastBimImport, 'Expected POST /bim/import-ifc 200 response');
  assert.equal(lastBimImport.schema, 'IFC4', 'Imported schema must report IFC4');
  assert.ok(lastBimImport.entityCount > 20, 'Imported IFC entity count must exceed 20');
  await page.screenshot({ path: shot('06-bim-imported-ifc-roundtrip.png'), animations: 'disabled' });

  // Clean assertion check
  assert.deepEqual(errors, [], `Expected 0 browser console/page errors, got: ${errors.join(' | ')}`);
  assert.deepEqual(externalUrls, [], `Expected 0 external CDN requests, got: ${externalUrls.join(' | ')}`);

  console.log(
    JSON.stringify({
      status: 'STAGE_R_VERIFIED_PASS',
      bimScoreBefore: lastBimBuild.idsAudit.bimScore,
      bimScoreAfter: lastBimReroute.idsAudit.bimScore,
      hardClashesAfter: lastBimReroute.rerouteSummary.hardClashesAfter,
      minHeadroomMm: lastBimReroute.rerouteSummary.minClearHeadroomMm,
      ifcBytes: ifcText.length,
      ifcEngine: lastBimBuild.ifcVerification.compilerEngine,
      pdfBytes: pdfBytes.length,
      importedEntities: lastBimImport.entityCount,
      screenshotsSaved: 6,
    }),
  );
} finally {
  await context.close();
  await browser.close();
}
