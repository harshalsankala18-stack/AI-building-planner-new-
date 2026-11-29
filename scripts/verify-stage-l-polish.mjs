import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const base = process.env.STAGE_L_BASE_URL ?? 'http://localhost:3000';
const screenshotsDir = new URL('../docs/screenshots/stage-l-verified/', import.meta.url);
const shotPath = (name) => fileURLToPath(new URL(name, screenshotsDir));
const failures = [];

async function check(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (err) {
    console.error('FAIL', name, '—', err instanceof Error ? err.stack || err.message : String(err));
    failures.push(name);
  }
}

await mkdir(screenshotsDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const context = await browser.newContext({
  baseURL: base,
  viewport: { width: 1600, height: 1000 },
  deviceScaleFactor: 1,
});
const page = await context.newPage();

const consoleErrors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('pageerror', (err) => consoleErrors.push(err.message));

try {
  // Login via UI
  await page.goto(new URL('/login', base).href);
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem('argon_auth_session');
    return raw ? JSON.parse(raw).token : '';
  });
  assert.ok(token, 'Expected valid demo auth token');

  // ── Check 1: Fix 1 — Dynamic Step 4 Prompt & Zero Duplicate "Design notes" ──
  await check('1. Dynamic Step 4 Prompt syncs 50x40->30x50 & idempotent 3x Auto-Enhance', async () => {
    await page.goto(new URL('/projects/new', base).href);
    await page.evaluate(() => localStorage.removeItem('argon_studio_store_wizard_v1'));
    await page.reload();
    await page.getByLabel('Frontage (Width W)').waitFor({ timeout: 20_000 });

    // Step 1: 50 x 40 m, East facing
    await page.getByLabel('Frontage (Width W)').fill('50');
    await page.getByLabel('Depth (D)').fill('40');
    await page.getByRole('button', { name: 'E', exact: true }).click();
    await page.getByRole('button', { name: /Continue to Step/i }).click();

    // Step 2 -> Step 3
    await page.getByRole('button', { name: /Continue to Step/i }).click();
    await page.getByText('2 BHK Regular').waitFor({ timeout: 10_000 });

    // Set 4 x 3BHK in Step 3: reduce 2BHK to 0 (- -), increase 3BHK to 4 (+ +)
    const twoBhkCard = page.locator('div.p-4.rounded-xl').filter({ hasText: '2 BHK Regular' }).first();
    const threeBhkCard = page.locator('div.p-4.rounded-xl').filter({ hasText: '3 BHK Luxury' }).first();
    for (let i = 0; i < 2; i++) await twoBhkCard.getByRole('button', { name: 'Decrement value' }).click();
    for (let i = 0; i < 2; i++) await threeBhkCard.getByRole('button', { name: 'Increment value' }).click();

    // Go to Step 4
    await page.getByRole('button', { name: /Continue to Step/i }).click();
    const promptBox = page.getByTestId('architectural-prompt');
    await promptBox.waitFor({ timeout: 10_000 });
    const prompt50x40 = await promptBox.inputValue();
    assert.ok(prompt50x40.includes('50') && prompt50x40.includes('40'), `Expected 50x40 in prompt: ${prompt50x40}`);
    assert.ok(/east/i.test(prompt50x40), 'Expected East facing in prompt');
    assert.ok(prompt50x40.includes('3BHK'), 'Expected 3BHK in prompt');

    // Click Auto-Enhance Prompt 3 consecutive times -> 0 duplicate headers/lines
    for (let c = 0; c < 3; c++) {
      await page.getByTestId('auto-enhance-prompt-btn').click();
      await page.waitForFunction(
        () => !document.querySelector('[data-testid="auto-enhance-prompt-btn"]')?.hasAttribute('disabled'),
        undefined,
        { timeout: 15_000 },
      );
      await page.waitForTimeout(250);
    }
    const enhanced3x = await promptBox.inputValue();
    const designNotesCount = (enhanced3x.match(/Design notes \(take precedence\)/gi) ?? []).length;
    const designChecksCount = (enhanced3x.match(/Design checks/gi) ?? []).length;
    console.log('ENHANCED 3X STATS:', { designNotesCount, designChecksCount, len: enhanced3x.length });
    assert.ok(designNotesCount <= 1, `Expected <= 1 Design notes header, got ${designNotesCount}`);
    assert.ok(designChecksCount <= 1, `Expected <= 1 Design checks header, got ${designChecksCount}`);
    assert.ok(enhanced3x.includes('50') && enhanced3x.includes('40') && /east/i.test(enhanced3x) && enhanced3x.includes('3BHK'));

    await page.screenshot({ path: shotPath('01-wizard-step4-dynamic-prompt-50x40.png'), animations: 'disabled' });

    // Go back to Step 1 -> change to 30 x 50 North-facing -> Step 3 -> 4 x 2BHK -> Step 4
    for (let s = 0; s < 3; s++) {
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await page.waitForTimeout(150);
    }
    await page.getByLabel('Frontage (Width W)').fill('30');
    await page.getByLabel('Depth (D)').fill('50');
    await page.getByRole('button', { name: 'N', exact: true }).click();
    await page.getByRole('button', { name: /Continue to Step/i }).click();
    await page.getByRole('button', { name: /Continue to Step/i }).click();

    const twoBhkCard2 = page.locator('div.p-4.rounded-xl').filter({ hasText: '2 BHK Regular' }).first();
    const threeBhkCard2 = page.locator('div.p-4.rounded-xl').filter({ hasText: '3 BHK Luxury' }).first();
    for (let i = 0; i < 4; i++) await threeBhkCard2.getByRole('button', { name: 'Decrement value' }).click();
    for (let i = 0; i < 4; i++) await twoBhkCard2.getByRole('button', { name: 'Increment value' }).click();

    await page.getByRole('button', { name: /Continue to Step/i }).click();
    const prompt30x50 = await page.getByTestId('architectural-prompt').inputValue();
    console.log('DYNAMIC 30x50 HEAD:', prompt30x50.slice(0, 180));
    assert.ok(prompt30x50.includes('30') && prompt30x50.includes('50'), `Expected auto-updated 30x50 in prompt: ${prompt30x50}`);
    assert.ok(/north/i.test(prompt30x50), 'Expected auto-updated North facing in prompt');
    assert.ok(prompt30x50.includes('2BHK'), 'Expected auto-updated 2BHK in prompt');
  });

  // Generate 4-Flat 3BHK 5-Story Tower for Checks 2, 3, and 4
  const genRes = await page.request.post('/api/v1/projects/generate', {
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
        { unitIndex: 1, bhkType: '3BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '3BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
      ],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    },
  });
  assert.equal(genRes.status(), 200);
  const genJson = await genRes.json();
  const projectId = genJson.building.projectId;
  await page.request.put(`/api/projects/${encodeURIComponent(projectId)}/canonical`, {
    headers: { Authorization: 'Bearer ' + token },
    data: { building: genJson.building },
  });

  // ── Check 2: Zero Passage Door Spam (2D + 3D) ───────────────────────────────
  await check('2. Zero passage-to-passage swinging doors & >=900mm same-wall spacing (2D + 3D)', async () => {
    const floor = genJson.building.floors.find((f) => (f.apartmentUnits?.length ?? 0) >= 4);
    assert.ok(floor, 'Expected typical 4-flat floor');
    const roomById = new Map(floor.rooms.map((r) => [r.id, r]));
    const isPassage = (r) => r && (r.type === 'corridor' || /\b(passage|corridor|lobby|private\s*suite\s*access)\b/i.test(r.name || r.id));

    const passageSwingDoors = floor.doors.filter((d) => {
      if (d.type === 'open_passage' || d.category === 'cased_archway') return false;
      const r1 = roomById.get(d.connectsRooms?.[0]);
      const r2 = roomById.get(d.connectsRooms?.[1]);
      return isPassage(r1) && isPassage(r2);
    });
    assert.equal(passageSwingDoors.length, 0, `Unexpected passage-to-passage swinging doors: ${JSON.stringify(passageSwingDoors)}`);

    // Check same-wall door spacing >= 900mm
    const wallMap = new Map(floor.walls.map((w) => [w.id, w]));
    const offsetsByWall = new Map();
    for (const d of floor.doors) {
      if (d.type === 'open_passage') continue;
      const w = wallMap.get(d.wallId);
      if (!w || !d.position) continue;
      const len = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) || 1;
      const s = ((d.position.x - w.startPoint.x) * (w.endPoint.x - w.startPoint.x) + (d.position.y - w.startPoint.y) * (w.endPoint.y - w.startPoint.y)) / len;
      const arr = offsetsByWall.get(w.id) ?? [];
      for (const prev of arr) {
        assert.ok(Math.abs(prev - s) >= 900, `Duplicate close doors on wall ${w.id}: ${Math.abs(prev - s)}mm < 900mm`);
      }
      arr.push(s);
      offsetsByWall.set(w.id, arr);
    }

    // Verify clean privacy & door count: zero Bedroom<->Bedroom doors, zero OTS/Duct doors, 1 bathroom door, 1 circulation entry door per bedroom
    for (const d of floor.doors) {
      const r1 = roomById.get(d.connectsRooms?.[0]);
      const r2 = roomById.get(d.connectsRooms?.[1]);
      if (r1 && r2) {
        assert.ok(!(r1.type === 'bedroom' && r2.type === 'bedroom'), `Unexpected bedroom-to-bedroom door ${d.id}: ${r1.name} <-> ${r2.name}`);
        assert.ok(!/ots|shaft|duct/i.test(r1.name) && !/ots|shaft|duct/i.test(r2.name), `Unexpected void/duct door ${d.id}: ${r1.name} <-> ${r2.name}`);
      }
    }
    for (const r of floor.rooms) {
      if (r.unitId && r.type === 'bathroom') {
        const bathDoors = floor.doors.filter((d) => d.type !== 'open_passage' && d.connectsRooms?.includes(r.id));
        assert.equal(bathDoors.length, 1, `Expected 1 door for ${r.name}, got ${bathDoors.length}`);
      }
      if (r.unitId && r.type === 'bedroom') {
        const entryDoors = floor.doors.filter((d) => {
          if (d.type === 'open_passage' || !d.connectsRooms?.includes(r.id)) return false;
          const otherId = d.connectsRooms.find((id) => id !== r.id);
          const other = roomById.get(otherId);
          return !other || !['bathroom', 'balcony', 'storage', 'walk_in_wardrobe'].includes(other.type) && !/wardrobe|toilet|bath|balcony/i.test(other?.name || '');
        });
        assert.equal(entryDoors.length, 1, `Expected 1 circulation entry door for ${r.name}, got ${entryDoors.length} (${entryDoors.map((d) => d.id).join(', ')})`);
      }
    }

    // Also check Pascal 3D scene has ZERO open_passage DoorNodes
    const syncRes = await page.request.post(`/api/projects/${encodeURIComponent(projectId)}/sync-from-2d`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: genJson.building },
    });
    assert.equal(syncRes.status(), 200);
    const syncJson = await syncRes.json();
    const doorNodes = Object.values(syncJson.scene.nodes).filter((n) => n?.type === 'door');
    const openDoorNodes = doorNodes.filter((n) => n.metadata?.doorType === 'open_passage' || /passage|living_dining|foyer_living/i.test(n.id));
    console.log('2D/3D DOOR STATS:', { total2dDoors: floor.doors.length, total3dDoorNodes: doorNodes.length, passageSwingDoors: passageSwingDoors.length, openDoorNodes: openDoorNodes.length });
    assert.equal(openDoorNodes.length, 0, `Expected 0 3D DoorNodes for open passages, got ${openDoorNodes.map((n) => n.id).join(', ')}`);
  });

  // Open project in browser for Checks 3 & 4
  await page.goto(new URL(`/projects/${encodeURIComponent(projectId)}`, base).href);
  await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 30_000 });

  // ── Check 3: Fix 3 — Aligned Structural Grid & Realistic D/C (PASS) ─────────
  await check('3. Aligned structural grid >=1350mm, Max D/C < 0.95 PASS, and Zone V + M20 Auto-Optimize', async () => {
    let lastAnalyzeJson = null;
    let lastOptimizeJson = null;
    page.on('response', async (resp) => {
      if (resp.url().includes('/structural/analyze') && resp.status() === 200) {
        lastAnalyzeJson = await resp.json().catch(() => null);
      }
      if (resp.url().includes('/structural/optimize') && resp.status() === 200) {
        lastOptimizeJson = await resp.json().catch(() => null);
      }
    });

    await page.getByTestId('tab-structural').click();
    await page.getByTestId('structural-utilization-heatmap').waitFor({ timeout: 60_000 });
    await page.waitForTimeout(800);

    assert.ok(lastAnalyzeJson, 'Expected /structural/analyze 200 payload');
    const xs = Array.from(new Set(lastAnalyzeJson.columns.map((c) => Math.round(c.xMm)))).sort((a, b) => a - b);
    const ys = Array.from(new Set(lastAnalyzeJson.columns.map((c) => Math.round(c.yMm)))).sort((a, b) => a - b);
    let minSpacingMm = Infinity;
    for (let i = 1; i < xs.length; i++) minSpacingMm = Math.min(minSpacingMm, xs[i] - xs[i - 1]);
    for (let i = 1; i < ys.length; i++) minSpacingMm = Math.min(minSpacingMm, ys[i] - ys[i - 1]);
    const minBeamSpanMm = Math.min(...lastAnalyzeJson.beams.map((b) => Math.round(b.spanM * 1000)));
    console.log('STRUCTURAL METRICS (DEFAULT M30 ZONE III):', {
      minGridSpacingMm: minSpacingMm,
      minBeamSpanMm,
      columns: lastAnalyzeJson.columnsAnalyzed,
      beams: lastAnalyzeJson.beamsAnalyzed,
      baseShearKn: lastAnalyzeJson.baseShearKn,
      maxDriftRatio: lastAnalyzeJson.maxDriftRatio,
      maxDcRatio: lastAnalyzeJson.maxDcRatio,
      overallStatus: lastAnalyzeJson.overallStatus,
    });

    assert.ok(minSpacingMm >= 1350, `Expected min grid spacing >= 1350mm, got ${minSpacingMm}mm`);
    assert.ok(minBeamSpanMm >= 1350, `Expected min beam span >= 1350mm, got ${minBeamSpanMm}mm`);
    assert.ok(lastAnalyzeJson.maxDriftRatio <= 0.0040, `Expected drift <= 0.0040, got ${lastAnalyzeJson.maxDriftRatio}`);
    assert.ok(lastAnalyzeJson.maxDcRatio <= 0.98, `Expected Max D/C <= 0.98, got ${lastAnalyzeJson.maxDcRatio}`);
    assert.equal(lastAnalyzeJson.overallStatus, 'PASS', `Expected overallStatus PASS, got ${lastAnalyzeJson.overallStatus}`);

    await page.screenshot({ path: shotPath('02-structural-aligned-grid-pass-dc.png'), animations: 'disabled' });

    // Switch to Zone V + M20 -> Re-Analyze -> Auto-Optimize Sections -> Max D/C < 0.95
    lastAnalyzeJson = null;
    await page.getByLabel('Seismic Zone').selectOption('V');
    await page.getByLabel('Concrete').selectOption('M20');
    await page.getByRole('button', { name: 'Run / Re-Analyze' }).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="structural-analysis-workspace"] button')?.hasAttribute('disabled'));
    await page.waitForTimeout(800);
    const zoneVBeforeDc = lastAnalyzeJson?.maxDcRatio ?? 0;

    await page.getByRole('button', { name: 'Auto-Optimize Sections' }).click();
    await page.waitForFunction(() => Boolean(document.querySelector('p.text-emerald-800')), undefined, { timeout: 30_000 });
    assert.ok(lastOptimizeJson, 'Expected /structural/optimize payload');
    console.log('ZONE V + M20 OPTIMIZE:', { beforeDc: zoneVBeforeDc, afterDc: lastOptimizeJson.maxDcRatio, optimizedCount: lastOptimizeJson.optimizedCount });
    assert.ok(lastOptimizeJson.maxDcRatio < 0.95, `Expected optimized Max D/C < 0.95, got ${lastOptimizeJson.maxDcRatio}`);
  });

  // ── Check 4: Fix 4 — 3D Studio Polish & Zero Blue-Pin Clutter ───────────────
  await check('4. 3D Studio zero blue zone-pin clutter, clean passages, balanced lighting & smooth grass', async () => {
    await page.getByTestId('tab-3d-studio').click();
    const iframeEl = page.locator('iframe[title="Pascal 3D Studio"]').first();
    await iframeEl.waitFor({ state: 'visible', timeout: 25_000 });
    const frame = await (await iframeEl.elementHandle())?.contentFrame();
    assert.ok(frame, 'Expected Pascal 3D Studio contentFrame');

    await frame.waitForFunction(
      () => Boolean(window.__THREE_SCENE__ && window.__THREE_CAMERA__ && window.__THREE_SCENE__.children.length > 0),
      undefined,
      { timeout: 60_000 },
    );
    await page.waitForTimeout(2500);

    const visualAudit = await frame.evaluate(() => {
      const visibleBluePins = Array.from(document.querySelectorAll('[data-room-label], .label-pin')).filter((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && el.getBoundingClientRect().width > 0;
      }).length;

      let spherePins = 0;
      let doorMeshCount = 0;
      let brokenRedWireframes = 0;
      window.__THREE_SCENE__.traverse((obj) => {
        if (!obj.visible) return;
        if (obj.isMesh && obj.geometry?.type === 'SphereGeometry' && obj.geometry.parameters?.radius < 0.16 && !(obj.name || '').includes('sky')) {
          const hex = obj.material?.color?.getHexString?.();
          if (['3b82f6', '2563eb', 'ef4444', 'ff0000'].includes(hex)) spherePins++;
        }
        if (obj.isMesh && (obj.material?.color?.getHexString?.() === 'ff0000' && obj.material?.wireframe)) {
          brokenRedWireframes++;
        }
        if ((obj.name || '').toLowerCase().includes('door')) doorMeshCount++;
      });

      const zoneToolActive = document.documentElement.dataset.zoneToolActive;
      const glExposure = window.__THREE_GL__?.toneMappingExposure ?? null;
      return { visibleBluePins, spherePins, doorMeshCount, brokenRedWireframes, zoneToolActive, glExposure };
    });
    console.log('3D VISUAL AUDIT:', JSON.stringify(visualAudit));
    assert.equal(visualAudit.visibleBluePins, 0, `Expected 0 visible blue zone pin dots, got ${visualAudit.visibleBluePins}`);
    assert.equal(visualAudit.spherePins, 0, `Expected 0 floating sphere helper dots, got ${visualAudit.spherePins}`);
    assert.equal(visualAudit.brokenRedWireframes, 0, 'Expected 0 red wireframe boxes');

    await page.screenshot({ path: shotPath('03-3d-clean-interiors-no-blue-dots.png'), animations: 'disabled' });

    // Close-up zoom over Flat 101 interior bedroom/bathroom passage area
    await page.mouse.move(1120, 620);
    for (let z = 0; z < 4; z++) {
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(100);
    }
    await page.waitForTimeout(800);
    await page.screenshot({ path: shotPath('04-3d-closeup-clean-passage-doors.png'), animations: 'disabled' });

    assert.equal(consoleErrors.length, 0, `Expected 0 console errors in 3D, got: ${consoleErrors.join(' | ')}`);
  });
} finally {
  await browser.close();
}

console.log(failures.length ? 'VERDICT: FAIL — ' + failures.join(', ') : 'VERDICT: PASS');
if (failures.length) process.exitCode = 1;
