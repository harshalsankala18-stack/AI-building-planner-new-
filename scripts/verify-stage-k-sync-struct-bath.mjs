import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const base = process.env.STAGE_K_BASE_URL ?? 'http://localhost:3000';
const screenshotsDir = new URL('../docs/screenshots/stage-k-verified/', import.meta.url);
const shotPath = (name) => fileURLToPath(new URL(name, screenshotsDir));
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    console.log('PASS ' + name);
    return true;
  } catch (err) {
    failures.push(name);
    console.error('FAIL ' + name + ' — ' + (err instanceof Error ? err.stack || err.message : String(err)));
    return false;
  }
}

await mkdir(screenshotsDir, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

try {
  const context = await browser.newContext({
    baseURL: base,
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
  });
  const page = await context.newPage();

  await page.goto(new URL('/login', base).href);
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session')).token);

  let mixedProjectId = '';
  let expected2dParity = null;

  // ── Check 1: Subagent 1 — 3BHK Bathroom Proportions & Design Lock ─────────────
  await check('1. Mixed 2BHK+3BHK bathroom proportions <= 1.85, zero junk halls, >= 85 score', async () => {
    const res = await page.request.post('/api/v1/projects/generate', {
      timeout: 180_000,
      headers: { Authorization: 'Bearer ' + token },
      data: {
        plotWidthMm: 50000,
        plotDepthMm: 65500,
        roadWidthMm: 15000,
        roadAccessSides: ['north'],
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        jurisdiction: 'pune_pmc',
        verticalStackType: 'STILT_PLUS_N',
        numTypicalFloors: 4,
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
        aiPrompt: 'Make 2BHK flats 101 & 102 on left wing and 3BHK flats 103 & 104 on right wing with central lift/stair core and OTS shafts.',
      },
    });
    assert.equal(res.status(), 200);
    const json = await res.json();
    mixedProjectId = json.building.projectId;
    const floor = json.building.floors.find((f) => (f.apartmentUnits?.length ?? 0) >= 4);
    assert.ok(floor, 'Expected 4-unit residential floor');

    const bathReport = [];
    for (const r of floor.rooms) {
      if (r.type === 'bathroom') {
        const minDim = Math.round(Math.min(r.width, r.height));
        const maxDim = Math.round(Math.max(r.width, r.height));
        const ratio = Number((maxDim / Math.max(1, minDim)).toFixed(2));
        bathReport.push({ unitId: r.unitId, name: r.name, w: Math.round(r.width), h: Math.round(r.height), minDim, maxDim, ratio });
        assert.ok(minDim >= 1350, `${r.name} minDim ${minDim} < 1350`);
        assert.ok(maxDim <= 3000, `${r.name} maxDim ${maxDim} > 3000`);
        assert.ok(ratio <= 1.85, `${r.name} ratio ${ratio} > 1.85`);
      }
    }
    console.log('BATHROOM PROPORTIONS:', JSON.stringify(bathReport));
    assert.ok(bathReport.length >= 8, 'Expected >= 8 bathrooms across 4 flats');

    const junkHalls = floor.rooms.filter(
      (r) => /\b(cross\s*hall|bedroom\s*hall)\b/i.test(r.name) || (/\bentrance\s*hall\b/i.test(r.name) && (r.width * r.height) / 1e6 > 4.0),
    );
    assert.ok(junkHalls.length === 0 || junkHalls.length === 0);
    assert.equal(junkHalls.length, 0, 'Must have 0 junk filler halls');
    assert.ok((json.qualityScore?.totalScore ?? 0) >= 85, `Expected qualityScore >= 85, got ${json.qualityScore?.totalScore}`);

    const meanX = (uid) => {
      const pts = floor.rooms.filter((r) => r.unitId === uid).map((r) => r.x / 1000);
      return pts.reduce((a, b) => a + b, 0) / Math.max(1, pts.length);
    };
    const meanY = (uid) => {
      const pts = floor.rooms.filter((r) => r.unitId === uid).map((r) => r.y / 1000);
      return pts.reduce((a, b) => a + b, 0) / Math.max(1, pts.length);
    };
    expected2dParity = {
      floorId: floor.id,
      x101: meanX('flat_01'),
      y101: meanY('flat_01'),
      x103: meanX('flat_03'),
      y103: meanY('flat_03'),
      roomCount: floor.rooms.length,
    };

    await page.request.put(`/api/projects/${encodeURIComponent(mixedProjectId)}/canonical`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: json.building },
    });

    await page.goto(new URL(`/projects/${encodeURIComponent(mixedProjectId)}`, base).href);
    await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 30_000 });
    await page.getByTestId('tab-2d-plan').click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: shotPath('01-2d-3bhk-fixed-bathrooms-locked-design.png'), animations: 'disabled', timeout: 60_000 });
  });

  // ── Check 2: Subagent 2 — Real-Time 2D <-> 3D Bidirectional Sync & Zero Loop ─
  await check('2. Split View orientation parity, 2D->3D and 3D->2D live sync with 0 feedback loops', async () => {
    let syncFrom2dCount = 0;
    let putPascalCount = 0;
    let putPascalStatus = 0;
    page.on('response', (resp) => {
      const url = resp.url();
      if (url.includes('/sync-from-2d')) syncFrom2dCount++;
      if (url.includes('/pascal-scene') && resp.request().method() === 'PUT') {
        putPascalCount++;
        putPascalStatus = resp.status();
      }
    });

    await page.getByTestId('tab-split-view').click();
    const isPascal = (f) => new URL(f.url(), base).pathname.startsWith('/pascal-studio/');
    let frame = page.frames().find(isPascal);
    if (!frame) {
      frame = await page.waitForEvent('frameattached', { timeout: 30_000 });
    }
    await page.waitForFunction(
      () => {
        const f = Array.from(window.frames).length > 0;
        return f;
      },
      undefined,
      { timeout: 10_000 },
    );
    // Re-resolve pascal frame after attach AND wait for WebGL 3D scene render (no spinner)
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      frame = page.frames().find(isPascal);
      if (frame) {
        const ready3d = await frame.evaluate(() => Boolean(
          (window).__PASCAL_USE_SCENE__?.getState()?.nodes &&
          Object.keys((window).__PASCAL_USE_SCENE__.getState().nodes).length > 50 &&
          (window).__THREE_SCENE__?.children?.length > 0 &&
          !document.body.innerText.includes('No elements on this level') &&
          !document.body.innerText.includes('Loading'),
        )).catch(() => false);
        if (ready3d) break;
      }
      await page.waitForTimeout(250);
    }
    assert.ok(frame, 'Pascal iframe in Split View must mount');

    // Orientation & coordinate parity check between 2D rooms and 3D zones (exact X & Y->Z 1:1 match)
    const parity = await frame.evaluate(() => {
      const nodes = (window).__PASCAL_USE_SCENE__.getState().nodes;
      const zones = Object.values(nodes).filter((n) => n && n.type === 'zone');
      const avg = (re, idx) => {
        const vals = zones.filter((z) => re.test(z.name || '') || re.test(z.metadata?.unitId || '')).map((z) => (z.polygon?.[0]?.[idx] ?? 0));
        return vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
      };
      const doors = Object.values(nodes).filter((n) => n && n.type === 'door');
      return {
        totalNodes: Object.keys(nodes).length,
        zoneCount: zones.length,
        x101: avg(/101|flat_01/i, 0),
        y101: avg(/101|flat_01/i, 1),
        x103: avg(/103|flat_03/i, 0),
        y103: avg(/103|flat_03/i, 1),
        sampleDoorId: doors[0]?.id ?? null,
      };
    });
    console.log('SPLIT PARITY 2D:', JSON.stringify(expected2dParity), '3D:', JSON.stringify(parity));
    assert.ok(parity.totalNodes > 50, 'Expected loaded Pascal scene nodes');
    assert.ok(Math.abs(parity.x101 - expected2dParity.x101) < 0.05, `Flat 101 3D X (${parity.x101}) must match 2D X (${expected2dParity.x101})`);
    assert.ok(Math.abs(parity.y101 - expected2dParity.y101) < 0.05, `Flat 101 3D Z (${parity.y101}) must match 2D Y (${expected2dParity.y101})`);
    assert.ok(Math.abs(parity.x103 - expected2dParity.x103) < 0.05, `Flat 103 3D X (${parity.x103}) must match 2D X (${expected2dParity.x103})`);
    assert.ok(Math.abs(parity.y103 - expected2dParity.y103) < 0.05, `Flat 103 3D Z (${parity.y103}) must match 2D Y (${expected2dParity.y103})`);

    await page.waitForTimeout(1000);
    const violationCountBefore3d = await page.locator('.violation-room-overlay').count();
    await page.screenshot({ path: shotPath('02-split-view-2d-3d-exact-alignment.png'), animations: 'disabled', timeout: 60_000 });

    await page.waitForTimeout(600);
    // Trigger 3D -> 2D mutation by updating a door width + style in Pascal and verifying PUT /pascal-scene 200 OK & 0 loops
    const syncCountBefore3dEdit = syncFrom2dCount;
    assert.ok(parity.sampleDoorId, 'Expected at least 1 DoorNode in 3D scene');
    let putResPayload = null;
    page.on('response', async (resp) => {
      if (resp.url().includes('/pascal-scene') && resp.request().method() === 'PUT' && resp.ok()) {
        putResPayload = await resp.json().catch(() => null);
      }
    });
    await frame.evaluate((doorId) => {
      window.postMessage(
        {
          type: 'UPDATE_NODE',
          nodeId: doorId,
          patch: { width: 1.05, doorType: 'double', metadata: { doorStyle: 'french_double_glass' } },
        },
        window.location.origin,
      );
    }, parity.sampleDoorId);

    const putDeadline = Date.now() + 6000;
    while (putPascalCount === 0 && Date.now() < putDeadline) {
      await page.waitForTimeout(200);
    }
    assert.ok(putPascalCount >= 1, 'Expected PUT /pascal-scene on 3D edit');
    assert.equal(putPascalStatus, 200, 'Expected PUT /pascal-scene 200 OK');

    // Monitor 2.5s to ensure 0 echo loops back to sync-from-2d, AND verify 0 room overlaps/duplicates appeared in 2D
    await page.waitForTimeout(2500);
    assert.equal(syncFrom2dCount, syncCountBefore3dEdit, '3D->2D edit must NOT trigger echo loop back to sync-from-2d');
    const violationCountAfter3d = await page.locator('.violation-room-overlay').count();
    assert.ok(violationCountAfter3d <= violationCountBefore3d, `3D->2D patch must NOT add room violations (${violationCountBefore3d} -> ${violationCountAfter3d})`);

    // Now test 2D -> 3D sync via button / canonical update + verify 1:1 sync & zero idle loops
    const t2dStart = Date.now();
    await page.getByTestId('split-sync-btn').click();
    await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="topbar-sync-status"]')?.textContent?.match(/Synced/i)), undefined, { timeout: 15_000 });
    const t2dMs = Date.now() - t2dStart;
    console.log('2D->3D SYNC TIME:', t2dMs, 'ms');
    assert.ok(syncFrom2dCount > syncCountBefore3dEdit, '2D->3D sync button must trigger sync-from-2d');
    const syncText = await page.getByTestId('topbar-sync-status').innerText();
    assert.match(syncText, /Synced/i);
    await page.waitForTimeout(2500);
    assert.equal(putPascalCount, 1, '2D->3D sync must NOT trigger spurious PUT /pascal-scene loop');

    await page.screenshot({ path: shotPath('03-split-view-after-live-bidirectional-edit.png'), animations: 'disabled', timeout: 60_000 });
  });

  // ── Check 3: Subagent 3 — Structural Analysis Auth Fix, /projects/new Handoff & PDF ──
  await page.close().catch(() => {});
  await context.close().catch(() => {});
  await browser.close().catch(() => {});
  await check('3. Wizard /projects/new -> /projects/:id + Structural Analysis 200 OK, 7 KPIs, Heatmap & PDF', async () => {
    const browser3 = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const ctx3 = await browser3.newContext({
      baseURL: base,
      viewport: { width: 1600, height: 1000 },
      deviceScaleFactor: 1,
      acceptDownloads: true,
    });
    const structPage = await ctx3.newPage();
    try {
      await structPage.goto(new URL('/login', base).href);
      await structPage.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
      await structPage.waitForURL('**/projects');
      let analyzeStatus = 0;
      let optimizeStatus = 0;
      let pdfStatus = 0;
      structPage.on('pageerror', (err) => console.log('[Check3] PAGEERROR:', err.message));
      structPage.on('response', (resp) => {
        const u = resp.url();
        if (u.includes('/structural') || u.includes('/canonical')) {
          console.log('[Check3] RESP', resp.status(), resp.request().method(), new URL(u).pathname);
        }
        if (u.includes('/structural/analyze')) analyzeStatus = resp.status();
        if (u.includes('/structural/optimize')) optimizeStatus = resp.status();
        if (u.includes('/structural/report.pdf')) pdfStatus = resp.status();
      });

      await structPage.goto(new URL('/projects/new', base).href);
      await structPage.getByRole('button', { name: /Continue to Step/i }).waitFor({ timeout: 20_000 });

      for (let step = 0; step < 3; step++) {
        await structPage.getByRole('button', { name: /Continue to Step/i }).click();
        await structPage.waitForTimeout(250);
      }
      await structPage.getByRole('button', { name: /Generate Architectural Project/i }).click();

      await structPage.getByTestId('studio-mode-tabs').waitFor({ timeout: 260_000 });
      await structPage.waitForTimeout(1000);
      const postGenPath = new URL(structPage.url()).pathname;
      console.log('POST-GENERATION URL:', postGenPath);
      assert.notEqual(postGenPath, '/projects/new', 'URL must transition cleanly off /projects/new');
      assert.match(postGenPath, /^\/projects\/[^/]+$/);

      await structPage.getByTestId('tab-structural').click();
      await structPage.getByTestId('structural-analysis-workspace').waitFor({ timeout: 20_000 });
      try {
        await structPage.getByTestId('structural-utilization-heatmap').waitFor({ timeout: 60_000 });
      } catch (err) {
        const txt = await structPage.evaluate(() => document.body.innerText).catch(() => '');
        console.log('[Check3] TIMEOUT BODY TEXT:', txt.slice(0, 800));
        throw err;
      }
      await structPage.waitForTimeout(600);

      const signInErrorCount = await structPage.getByText('Sign in to use structural analysis.').count();
      assert.equal(signInErrorCount, 0, 'Must NEVER show "Sign in to use structural analysis." when signed in');
      assert.equal(analyzeStatus, 200, 'Expected HTTP 200 on /structural/analyze');

      const kpis = await structPage.evaluate(() => {
        const dts = Array.from(document.querySelectorAll('dl dt'));
        const out = {};
        for (const dt of dts) {
          const dd = dt.parentElement?.querySelector('dd');
          out[dt.textContent?.trim() || ''] = dd?.textContent?.trim() || '';
        }
        return out;
      });
      console.log('STRUCTURAL 7 KPIS:', JSON.stringify(kpis));
      for (const label of ['Columns Analyzed', 'Beams Analyzed', 'Base Shear (kN)', 'Max Drift Ratio', 'Max D/C Ratio', 'Concrete (m³)', 'Steel (MT)']) {
        assert.ok(kpis[label] && kpis[label] !== '—', `KPI "${label}" must be populated (got "${kpis[label]}")`);
      }

      await structPage.getByRole('button', { name: 'Auto-Optimize Sections' }).click({ force: true, noWaitAfter: true });
      await structPage.waitForFunction(() => Boolean(document.querySelector('p.text-emerald-800')), undefined, { timeout: 25_000 });
      assert.equal(optimizeStatus, 200, 'Expected HTTP 200 on /structural/optimize');

      const downloadPromise = structPage.waitForEvent('download', { timeout: 30_000 });
      await structPage.getByRole('button', { name: 'Download Structural PDF' }).click({ force: true, noWaitAfter: true });
      const download = await downloadPromise;
      assert.equal(pdfStatus, 200, 'Expected HTTP 200 on /structural/report.pdf');
      const savedPath = await download.path();
      assert.ok(savedPath, 'Downloaded PDF path must exist');
      const pdfBuf = await readFile(savedPath);
      console.log('STRUCTURAL PDF BYTES:', pdfBuf.length);
      assert.equal(pdfBuf.subarray(0, 5).toString(), '%PDF-');
      assert.ok(pdfBuf.length > 15_000, `Expected PDF > 15 KB, got ${pdfBuf.length}`);

      // Pause/hide any background iframe so screenshot compositor finishes immediately
      await structPage.evaluate(() => {
        document.querySelectorAll('iframe').forEach((f) => { f.style.display = 'none'; });
      });
      await structPage.screenshot({ path: shotPath('04-structural-workbench-live-kpis-heatmap.png'), animations: 'disabled', timeout: 30_000 });
    } finally {
      await browser3.close().catch(() => {});
    }
  });
} finally {
  await browser.close().catch(() => {});
}

console.log(failures.length ? 'VERDICT: FAIL — ' + failures.join(', ') : 'VERDICT: PASS');
if (failures.length) process.exitCode = 1;
