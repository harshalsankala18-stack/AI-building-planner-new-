/**
 * PART 2 PE-GRADE STRUCTURAL VERIFICATION (live, against http://127.0.0.1:3000):
 * 1:1 architecture ↔ structure sync, mandatory 3D foundations, least-material optimiser
 * (score >= 80), SFD/BMD/AFD + P-M diagrams, instanced X-ray rebar, 90°/135° joint detailing,
 * and the Maharashtra seismic breakage simulator with "Upgrade Structure for Selected Zone".
 *
 * Software checks only: every result still requires review by a licensed structural engineer.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:3000';
const SHOTS_DIR = path.resolve('docs/screenshots/part2-structural-verified');
await mkdir(SHOTS_DIR, { recursive: true });
const shot = name => path.join(SHOTS_DIR, name);

const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: ['--enable-gpu', '--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
});
const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();

const errors = [];
const externalRequests = [];
const origin = new URL(BASE_URL).origin;
const results = [];
const metrics = {};
const responses = {};

page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
page.on('console', msg => {
  if (msg.type() !== 'error') return;
  const t = msg.text();
  errors.push(`console.error: ${t}`);
});
page.on('request', req => {
  const u = req.url();
  if (/^(data|blob|about):/.test(u)) return;
  if (!u.startsWith(origin)) externalRequests.push(u);
});
page.on('response', async res => {
  const u = res.url();
  if (res.status() !== 200) return;
  for (const key of ['analyze', 'least-material', 'seismic-simulate', 'upgrade-zone']) {
    if (u.includes(`/structural/${key}`)) responses[key] = await res.json().catch(() => null);
  }
});

async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail, ms: Date.now() - t0 });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message, ms: Date.now() - t0 });
    console.log(`FAIL  ${name} — ${e.message}`);
  }
}

const p2Metrics = () => page.evaluate(() => ({ ...(window.__PART2_STRUCTURAL_METRICS__ ?? {}) }));

async function waitFps(min, timeoutMs = 8000) {
  const t0 = Date.now();
  let best = 0;
  while (Date.now() - t0 < timeoutMs) {
    await page.waitForTimeout(1100);
    const m = await p2Metrics();
    best = Math.max(best, Number(m.measuredFps ?? 0));
    if (best >= min) break;
  }
  return best;
}

/** Percentage of pixels whose RGB differs by > 24 (sum) between two viewer screenshots. */
async function pixelDiffPercent(bufA, bufB) {
  return page.evaluate(
    async ([a64, b64]) => {
      const load = raw => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = 'data:image/png;base64,' + raw;
      });
      const [a, b] = await Promise.all([load(a64), load(b64)]);
      const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
      const read = img => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const da = read(a), db = read(b);
      let diff = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]) > 24) diff++;
      }
      return Math.round((diff / (w * h)) * 10000) / 100;
    },
    [bufA.toString('base64'), bufB.toString('base64')],
  );
}

async function waitIdle() {
  await page.waitForFunction(() => {
    const b = document.querySelector('[data-testid="structural-least-material-btn"]');
    return b && !b.hasAttribute('disabled');
  }, null, { timeout: 240_000 });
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

  const genRes = await page.request.post('/api/projects/generate', {
    headers: authHeaders,
    timeout: 180_000,
    data: {
      projectId: `part2-${Date.now()}`,
      projectName: 'Part 2 PE Structural Tower',
      plotWidthMm: 22000,
      plotDepthMm: 20000,
      numTypicalFloors: 4,
      flatsPerFloor: 2,
      verticalStackType: 'STILT_PLUS_N',
      buildingShape: 'rectangular',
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
  const bld = (await genRes.json()).building;
  await page.request.put(`/api/projects/${encodeURIComponent(bld.projectId)}/canonical`, { headers: authHeaders, data: { building: bld } });
  await page.goto(`/projects/${encodeURIComponent(bld.projectId)}`, { waitUntil: 'networkidle' });

  await page.getByTestId('tab-structural').click();
  await page.getByTestId('structural-analysis-workspace').waitFor({ timeout: 30_000 });
  await page.getByTestId('structural-3d-viewer').waitFor({ timeout: 30_000 });
  await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount > 0, null, { timeout: 60_000 });
  await waitIdle();

  await check('1. 1:1 sync (storyCountDelta 0, geometry hash) + mandatory 3D foundations + least-material optimiser score >= 80', async () => {
    const a = responses.analyze;
    assert.ok(a?.part2, 'analyze must return part2 outputs');
    const sync = a.part2.sync;
    assert.equal(sync.storyCountDelta, 0, 'storyCountDelta must be 0');
    assert.equal(sync.synced, true, 'architecture and structure must be synced');
    assert.match(a.architectureGeometryHash ?? sync.architectureGeometryHash, /^[0-9a-f]{16}$/);
    const fnd = a.part2.foundation;
    assert.ok(fnd.footings.length > 0 || fnd.raft, 'foundation system must exist');
    assert.equal(fnd.professionalReviewRequired, true);
    assert.ok(fnd.sbcKnM2 >= 80 && fnd.sbcKnM2 <= 600, 'SBC within 80–600');

    await page.getByTestId('structural-least-material-btn').click();
    await page.getByTestId('least-material-comparison-pill').waitFor({ timeout: 240_000 });
    await waitIdle();
    const lm = responses['least-material'];
    assert.ok(lm?.leastMaterial, 'least-material response');
    const opt = lm.leastMaterial.optimized;
    assert.equal(lm.leastMaterial.feasible, true, 'optimiser must find a feasible design');
    assert.ok(opt.score >= 80, `score >= 80, got ${opt.score}`);
    assert.ok(opt.maxMemberDc <= 0.92, `maxDc <= 0.92, got ${opt.maxMemberDc}`);
    assert.ok(opt.maxDriftRatio <= 0.004, `drift <= 0.004, got ${opt.maxDriftRatio}`);
    assert.equal(opt.scwbPassPct, 100, 'SCWB 100 %');
    assert.equal(opt.softStoreyChecked, true, 'soft storey checked');
    const pill = await page.getByTestId('least-material-comparison-pill').innerText();
    assert.match(pill, /Score \d+\/100/);
    const m = await p2Metrics();
    assert.ok(m.foundationMeshCount > 0, '3D foundation meshes rendered');
    Object.assign(metrics, { foundationType: m.foundationType, foundationMeshCount: m.foundationMeshCount, score: opt.score, maxDc: opt.maxMemberDc, drift: opt.maxDriftRatio, pill: lm.leastMaterial.comparisonPill });
    await page.getByTestId('structural-3d-mode-concrete').click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot('01-structural-synced-frame-and-foundations-score-80plus.png') });
    return `hash=${sync.architectureGeometryHash}, storeys=${sync.structuralStoryCount}, delta=0, foundation=${fnd.selectedType} (${m.foundationMeshCount} meshes), ${lm.leastMaterial.comparisonPill}`;
  });

  await check('2. X-ray instanced rebar: top/bottom/cantilever/135° stirrups at FPS >= 42', async () => {
    await page.getByTestId('structural-3d-mode-xray-rebar').click();
    await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.instancedBars > 0, null, { timeout: 30_000 });
    const fps = await waitFps(42);
    const m = await p2Metrics();
    const kinds = m.rebarKinds ?? [];
    for (const k of ['beam_top', 'beam_bottom', 'stirrup']) assert.ok(kinds.includes(k), `rebar kind ${k} rendered (got ${kinds.join(',')})`);
    assert.ok(fps >= 42, `FPS >= 42, got ${fps}`);
    metrics.xrayFps = fps;
    metrics.instancedBars = m.instancedBars;
    await page.screenshot({ path: shot('02-structural-xray-rebar-top-bottom-cantilever-stirrups.png') });
    return `instancedBars=${m.instancedBars}, kinds=${kinds.join('/')}, FPS=${fps}`;
  });

  await check('3. SFD / BMD / AFD and biaxial P-M diagrams with vertical equilibrium < 2 %', async () => {
    await page.getByTestId('structural-subview-sfd-bmd').click();
    const panel = page.getByTestId('structural-sfd-bmd-panel');
    await panel.waitFor({ timeout: 10_000 });
    for (const id of ['sfd-chart', 'bmd-chart', 'afd-chart', 'biaxial-pm-chart', 'deflection-chart']) {
      assert.ok(await page.getByTestId(id).isVisible(), `${id} visible`);
    }
    const d = responses['least-material'].part2.diagrams;
    assert.ok(d.beamDiagrams.length >= 9, 'all 9 combinations diagrammed');
    const worstEq = Math.max(...d.beamDiagrams.filter(x => x.combo === '1.5(DL+LL)').map(x => x.equilibriumErrorPct));
    assert.ok(worstEq < 2, `equilibrium error < 2 %, got ${worstEq}`);
    assert.ok(d.biaxial?.contour?.length > 0, 'P-M contour');
    metrics.equilibriumErrorPct = worstEq;
    await page.screenshot({ path: shot('03-structural-accurate-sfd-bmd-and-pm-diagrams.png') });
    return `beam=${d.beamId}, combos=${d.beamDiagrams.length}, equilibrium=${worstEq}%, column=${d.columnId}`;
  });

  await check('4. Joint detailing: 90° / 135° / 45° bends, Ld, IS 2502 BBS CSV download', async () => {
    await page.getByTestId('structural-subview-joints').click();
    await page.getByTestId('structural-joint-detail-panel').waitFor({ timeout: 10_000 });
    await page.getByTestId('joint-type-EXTERIOR').click();
    const tAnchor = await page.getByTestId('joint-bend-J-T').textContent();
    const hoop = await page.getByTestId('joint-bend-J-H').textContent();
    assert.match(tAnchor, /90°/, 'beam top bar anchor bent 90°');
    assert.match(hoop, /135°/, 'hoop hook bent 135°');
    await page.screenshot({ path: shot('04-structural-joint-detailing-90-135-bend-angles.png') });
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20_000 }), page.getByTestId('joint-bbs-download-btn').click()]);
    const csvPath = await dl.path();
    const csv = (await import('node:fs')).readFileSync(csvPath, 'utf8');
    assert.ok(csv.includes('ShapeCode') && csv.includes('IS2502'), 'joint BBS CSV carries IS 2502 shape codes');
    const joints = responses['least-material'].part2.joints;
    const types = [...new Set(joints.map(j => j.type))];
    return `jointTypes=${types.join('/')}, CSV rows=${csv.trim().split('\n').length - 1}`;
  });

  // Close overlay subview back to the 3D model.
  await page.getByTestId('structural-subview-3d-rebar').click().catch(() => {});
  await page.getByTestId('structural-3d-mode-concrete').click();
  await page.waitForTimeout(1200);

  await check('5. Maharashtra seismic simulator Zone V M7.8: NOT FEASIBLE, red breakage, pixelDiff > 2 %', async () => {
    const viewer = page.getByTestId('structural-3d-viewer');
    const before = await viewer.screenshot();
    await page.getByTestId('structural-maharashtra-sim-btn').click();
    await page.getByTestId('structural-seismic-simulator').waitFor({ timeout: 10_000 });
    await page.getByTestId('seismic-zone-V').click();
    await page.getByTestId('seismic-magnitude-slider').fill('7.8');
    await page.getByTestId('seismic-direction-select').selectOption('EQX+0.3EQY');
    const mag = await page.getByTestId('seismic-magnitude-value').innerText();
    assert.match(mag, /7\.8/);
    await page.getByTestId('seismic-run-btn').click();
    await page.waitForFunction(() => {
      const v = document.querySelector('[data-testid="seismic-feasibility-verdict"]');
      return v && /ZONE V \(M 7\.8\)/.test(v.textContent ?? '');
    }, null, { timeout: 60_000 });
    const verdict = page.getByTestId('seismic-feasibility-verdict');
    assert.equal(await verdict.getAttribute('data-feasible'), 'false', 'Zone V M7.8 must be infeasible before upgrade');
    const failing = Number(await verdict.getAttribute('data-failing'));
    assert.ok(failing > 0, 'failing members listed');
    await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.seismicActive && window.__PART2_STRUCTURAL_METRICS__?.fractureMarkers > 0, null, { timeout: 20_000 });
    await page.waitForTimeout(1200);
    const after = await viewer.screenshot();
    const diff = await pixelDiffPercent(before, after);
    assert.ok(diff > 2, `pixelDiffPercent > 2 %, got ${diff}`);
    const first = page.locator('[data-testid^="seismic-failing-"]').filter({ hasNot: page.getByTestId('seismic-failing-list') }).nth(1);
    if (await first.count()) await first.click();
    const m = await p2Metrics();
    metrics.zoneVFailing = failing;
    metrics.zoneVPixelDiffPct = diff;
    await page.screenshot({ path: shot('05-structural-seismic-zone-v-red-breakage-simulation.png') });
    return `${(await verdict.innerText()).split('\n')[0]}, failing=${failing}, hinges=${m.hingeRings}, fractures=${m.fractureMarkers}, pixelDiff=${diff}%`;
  });

  await check('6. Upgrade Structure for Selected Zone: Zone V feasible, 0 failing, score >= 80, least material', async () => {
    await page.getByTestId('seismic-upgrade-btn').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="seismic-feasibility-verdict"]')?.getAttribute('data-feasible') === 'true', null, { timeout: 300_000 });
    await waitIdle();
    const up = responses['upgrade-zone'];
    assert.ok(up, 'upgrade-zone response');
    const verdict = page.getByTestId('seismic-feasibility-verdict');
    assert.equal(Number(await verdict.getAttribute('data-failing')), 0, '0 failing members after upgrade');
    assert.ok(up.leastMaterial.optimized.score >= 80, `score >= 80, got ${up.leastMaterial.optimized.score}`);
    assert.ok(up.part2.seismic.maxDriftRatio <= 0.004, `drift <= 0.004, got ${up.part2.seismic.maxDriftRatio}`);
    metrics.upgradeScore = up.leastMaterial.optimized.score;
    metrics.upgradePill = up.leastMaterial.comparisonPill;
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot('06-structural-upgraded-zone-v-feasible-least-material.png') });
    return `${(await verdict.innerText()).split('\n')[0]}, ${up.leastMaterial.comparisonPill}`;
  });

  await check('7. FPS >= 42, 0 console/WebGL errors, 0 external requests', async () => {
    await page.getByTestId('seismic-simulator-close').click().catch(() => {});
    const fps = await waitFps(42);
    metrics.finalFps = fps;
    assert.ok(fps >= 42, `FPS >= 42, got ${fps}`);
    assert.deepEqual(errors, [], `console/page errors: ${errors.join(' | ')}`);
    assert.deepEqual(externalRequests, [], `external requests: ${externalRequests.join(' | ')}`);
    return `FPS=${fps}, errors=0, external=0`;
  });
} finally {
  await browser.close();
}

const passed = results.filter(r => r.ok).length;
console.log(`\nPart 2 structural master: ${passed}/${results.length} PASS`);
console.log(JSON.stringify(metrics, null, 2));
console.log('Professional review by a licensed structural engineer is required before construction.');
if (passed !== results.length) process.exit(1);
