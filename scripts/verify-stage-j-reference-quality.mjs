import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');

const base = process.env.STAGE_J_BASE_URL ?? 'http://localhost:3000';
const screenshotsDir = new URL('../docs/screenshots/stage-j-verified/', import.meta.url);
const shotPath = (name) => fileURLToPath(new URL(name, screenshotsDir));
const failures = [];

async function check(name, run) {
  try {
    await run();
    console.log('PASS ' + name);
    return true;
  } catch (error) {
    failures.push(name);
    console.error('FAIL ' + name + ' — ' + (error instanceof Error ? error.stack || error.message : String(error)));
    return false;
  }
}

function measureFloorArchitecture(floor, roomsLabel) {
  const rooms = floor.rooms ?? [];
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const junkHalls = rooms.filter((r) => {
    const areaSqM = (r.width * r.height) / 1e6;
    return /\b(cross\s*hall|bedroom\s*hall)\b/i.test(r.name) || (/\bentrance\s*hall\b/i.test(r.name) && areaSqM > 4.0);
  });
  const wideCorridors = rooms.filter(
    (r) =>
      r.unitId &&
      r.type === 'corridor' &&
      Math.min(r.width, r.height) > 1360 &&
      (r.width * r.height) / 1e6 > 5.0,
  );
  const furnByUnit = {};
  for (const u of floor.apartmentUnits ?? []) {
    furnByUnit[u.id] = (floor.furniture ?? []).filter(
      (item) => item.mountType !== 'ceiling' && roomById.get(item.roomId)?.unitId === u.id,
    ).length;
  }
  const items = (floor.furniture ?? []).filter((f) => roomById.get(f.roomId)?.unitId && f.mountType !== 'ceiling' && f.kind !== 'area_rug');
  const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const bounds = (i) => [i.xMm, i.yMm, i.xMm + i.widthMm, i.yMm + i.depthMm];
  let itemOverlaps = 0;
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i].roomId !== items[j].roomId) continue;
      if (overlap(bounds(items[i]), bounds(items[j]))) itemOverlaps++;
    }
  }
  console.log(
    JSON.stringify({
      scenario: roomsLabel,
      junkHalls: junkHalls.map((r) => r.name),
      wideCorridors: wideCorridors.map((r) => ({ name: r.name, w: r.width, h: r.height })),
      furnByUnit,
      itemOverlaps,
    }),
  );
  assert.equal(junkHalls.length, 0, `${roomsLabel} must have 0 junk halls`);
  assert.equal(wideCorridors.length, 0, `${roomsLabel} must have 0 oversized (>1.36m) internal passages`);
  assert.equal(itemOverlaps, 0, `${roomsLabel} must have 0 furniture overlaps`);
  return { furnByUnit };
}

await mkdir(screenshotsDir, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

try {
  const page = await browser.newPage({ baseURL: base, viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  await page.goto(new URL('/login', base).href);
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session')).token);

  // ── 1. Generate 4-Flat 2BHK Apartment & verify Brochure 2D + Scorecard ───────
  let project2Bhk;
  await check('1. Generate 4-Flat 2BHK with 0 junk halls, >= 18 items/flat & >= 85 score', async () => {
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
          { unitIndex: 3, bhkType: '2BHK', hasUtilityBalcony: true },
          { unitIndex: 4, bhkType: '2BHK', hasUtilityBalcony: true },
        ],
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        aiPrompt: 'Design a G+4 4-flat 2BHK residential apartment building with 5 ft inter-flat OTS gaps, Entry -> Living -> Balcony -> Dining -> Kitchen zoning and complete furnishings.',
      },
    });
    assert.equal(res.status(), 200);
    const json = await res.json();
    project2Bhk = json;
    const floor = json.building.floors.find((f) => f.apartmentUnits?.length === 4);
    assert.ok(floor, 'Typical 4-flat floor exists');
    const { furnByUnit } = measureFloorArchitecture(floor, '4-Flat 2BHK');
    for (const [uid, count] of Object.entries(furnByUnit)) {
      assert.ok(count >= 18, `2BHK ${uid} must have >= 18 furniture items (got ${count})`);
    }
    const scorecard = json.qualityScore;
    console.log('4-Flat 2BHK qualityScore =', scorecard?.totalScore, scorecard?.grade);
    assert.ok(scorecard && scorecard.totalScore >= 85, `Expected qualityScore >= 85, got ${scorecard?.totalScore}`);

    // Persist to canonical route just as ProjectSetupWizard does, then open Studio
    const saveRes = await page.request.put(`/api/projects/${encodeURIComponent(json.building.projectId)}/canonical`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: json.building },
    });
    assert.ok([200, 201].includes(saveRes.status()), 'Persist 2BHK canonical status ' + saveRes.status());
    await page.goto(new URL(`/studio?project=${encodeURIComponent(json.building.projectId)}`, base).href);
    await page.waitForFunction(
      (expectedId) => {
        const heading = document.querySelector('[data-testid="studio-topbar"]')?.textContent ?? '';
        return heading.includes(expectedId) || document.body.innerText.includes('flat_01') || document.querySelector('[data-testid="topbar-compliance-pill"]')?.getAttribute('data-score-tier') === 'emerald';
      },
      json.building.name ?? '4-Flat',
      { timeout: 30_000 },
    );
    await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 30_000 });
    await page.getByTestId('tab-2d-plan').click();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: shotPath('01-4flat-2bhk-brochure-2d.png'), timeout: 30_000 });
  });

  // ── 2. Click Topbar Score Pill & Verify Scorecard Popover + Crimson Broken Check ─
  await check('2. Honest Score Pill & Scorecard Popover (Emerald >= 85 vs Broken < 50 Crimson)', async () => {
    const pill = page.getByTestId('topbar-compliance-pill');
    await pill.waitFor({ timeout: 10_000 });
    assert.equal(await pill.getAttribute('data-score-tier'), 'emerald');
    await pill.click();
    const pop = page.getByTestId('scorecard-popover');
    await pop.waitFor({ timeout: 5_000 });
    const text = await pop.innerText();
    assert.match(text, /Spatial Logic/);
    assert.match(text, /Proportions/);
    assert.match(text, /Daylight/);
    assert.match(text, /Code, Circulation/);
    assert.match(text, /Furnishing/);
    await page.screenshot({ path: shotPath('05-scorecard-popover-emerald.png'), timeout: 25_000 });
    await pop.getByRole('button', { name: 'Close Scorecard' }).click();

    // Direct verification of broken layout UI pill (< 65 Crimson, never green) via canonical PUT + studio reload
    const brokenBuilding = structuredClone(project2Bhk.building);
    delete brokenBuilding.qualityScore;
    if (brokenBuilding.metadata) {
      delete brokenBuilding.metadata.qualityScore;
      delete brokenBuilding.metadata.complianceScore;
      delete brokenBuilding.metadata.complianceReport;
    }
    brokenBuilding.floors = brokenBuilding.floors.map((fl) => ({
      ...fl,
      furniture: [],
      windows: [],
      columns: [],
      beams: [],
      rooms: (fl.rooms ?? []).map((r, idx) =>
        idx === 0 || (r.unitId && r.type === 'corridor') ? { ...r, name: 'Cross Hall', width: 5000, height: 4000 } : r,
      ),
      doors: (fl.doors ?? []).map((d) => ({ ...d, connectsRooms: ['__none__', '__none__'] })),
    }));
    const putRes = await page.request.put(`/api/projects/${encodeURIComponent(brokenBuilding.projectId)}/canonical`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: brokenBuilding },
    });
    assert.ok([200, 201].includes(putRes.status()), 'Save broken plan status ' + putRes.status());
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) {
        if (k.includes('project') || k.includes('building')) localStorage.removeItem(k);
      }
    });
    await page.goto(new URL(`/studio?project=${encodeURIComponent(brokenBuilding.projectId)}`, base).href);
    const brokenPill = page.getByTestId('topbar-compliance-pill');
    await brokenPill.waitFor({ timeout: 20_000 });
    const brokenText = await brokenPill.innerText();
    const brokenTier = await brokenPill.getAttribute('data-score-tier');
    console.log('Broken layout UI pill =', brokenText, 'tier =', brokenTier);
    const brokenNum = Number((/\d+/.exec(brokenText) ?? ['100'])[0]);
    assert.ok(brokenNum < 50, `Expected broken UI score < 50, got ${brokenNum}`);
    assert.equal(brokenTier, 'crimson', 'Broken layout MUST render crimson pill, NEVER emerald!');
  });

  // ── 3. Generate 4-Flat 3BHK on 50x65.5m (Plus OTS) & Verify Brochure + 3D + FEA ─
  await check('3. Generate 4-Flat 3BHK Plus OTS (>= 26 items/flat, >= 85 score, 3D + Live FEA)', async () => {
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
          { unitIndex: 1, bhkType: '3BHK', hasUtilityBalcony: true },
          { unitIndex: 2, bhkType: '3BHK', hasUtilityBalcony: true },
          { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
          { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
        ],
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        aiPrompt: 'Make a 5 ft gap between flats in + shape for a 50m x 65.5m G+4 4-flat 3BHK building.',
      },
    });
    assert.equal(res.status(), 200);
    const json = await res.json();
    const floor = json.building.floors.find((f) => f.apartmentUnits?.length === 4);
    assert.ok(floor);
    const { furnByUnit } = measureFloorArchitecture(floor, '4-Flat 3BHK Cruciform');
    for (const [uid, count] of Object.entries(furnByUnit)) {
      assert.ok(count >= 26, `3BHK ${uid} must have >= 26 furniture items (got ${count})`);
    }
    const scorecard = json.qualityScore;
    console.log('4-Flat 3BHK qualityScore =', scorecard?.totalScore, scorecard?.grade);
    assert.ok(scorecard && scorecard.totalScore >= 85);

    const pid = json.building.projectId;
    await page.request.put(`/api/projects/${encodeURIComponent(pid)}/canonical`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: json.building },
    });
    await page.goto(new URL(`/studio?project=${encodeURIComponent(pid)}`, base).href);
    await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.getByTestId('tab-2d-plan').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: shotPath('02-4flat-3bhk-plus-ots-2d.png'), timeout: 30_000 });

    // Live FEA Structural endpoints + Structural Analysis Tab Heatmap screenshot
    const feares = await page.request.post(`/api/projects/${encodeURIComponent(pid)}/structural/analyze`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { designCode: 'IS 456:2000 + IS 1893:2016', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500' },
    });
    assert.equal(feares.status(), 200);
    const optRes = await page.request.post(`/api/projects/${encodeURIComponent(pid)}/structural/optimize`, {
      headers: { Authorization: 'Bearer ' + token },
      data: {},
    });
    assert.equal(optRes.status(), 200);
    const pdfRes = await page.request.get(`/api/projects/${encodeURIComponent(pid)}/structural/report.pdf`, {
      headers: { Authorization: 'Bearer ' + token },
    });
    assert.equal(pdfRes.status(), 200);
    const pdfBytes = await pdfRes.body();
    assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');

    await page.getByTestId('tab-structural').click();
    await page.getByTestId('structural-utilization-heatmap').waitFor({ timeout: 25_000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: shotPath('06-structural-fea-live-heatmap.png'), timeout: 30_000 });

    // 3D Studio check (0 red wireframes)
    await page.getByTestId('tab-3d-studio').click();
    const isPascal = (f) => new URL(f.url(), base).pathname.startsWith('/pascal-studio/');
    const frame = page.frames().find(isPascal) ?? await page.waitForEvent('framenavigated', { predicate: isPascal, timeout: 30_000 });
    await frame.waitForFunction(() => Boolean(window.__THREE_SCENE__) && window.__THREE_SCENE__.children.length > 0, undefined, { timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: shotPath('04-3d-pascal-synced-tower.png'), timeout: 30_000 });
  });

  // ── 4. Single-Family 3BHK Independent House (G+1, 12m x 18m) ─────────────────
  await check('4. Generate Single-Family 3BHK Independent House with 0 junk halls & clean 2D CAD', async () => {
    const res = await page.request.post('/api/v1/projects/generate', {
      timeout: 180_000,
      headers: { Authorization: 'Bearer ' + token },
      data: {
        plotWidthMm: 12000,
        plotDepthMm: 18000,
        roadWidthMm: 9000,
        roadAccessSides: ['south'],
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        jurisdiction: 'pune_pmc',
        verticalStackType: 'G_PLUS_N',
        numTypicalFloors: 2,
        floorToFloorHeightMm: 3000,
        flatsPerFloor: 1,
        units: [{ unitIndex: 1, bhkType: '3BHK', hasUtilityBalcony: true }],
        setbacksMm: { front: 1500, rear: 1500, left: 1200, right: 1200 },
        aiPrompt: 'Design a G+1 single-family independent 3BHK house on a 12m x 18m south-facing plot with verandah, living, dining, kitchen, 3 bedrooms, toilets and complete interior furniture.',
      },
    });
    assert.equal(res.status(), 200);
    const json = await res.json();
    const floor = json.building.floors.find((f) => (f.rooms ?? []).some((r) => r.type === 'living')) ?? json.building.floors[0];
    assert.ok(floor);
    measureFloorArchitecture(floor, 'Single-Family 3BHK House');
    const scorecard = json.qualityScore;
    console.log('Single-Family 3BHK qualityScore =', scorecard?.totalScore, scorecard?.grade);
    assert.ok(scorecard && scorecard.totalScore >= 82, `House score ${scorecard?.totalScore} should be >= 82`);

    await page.request.put(`/api/projects/${encodeURIComponent(json.building.projectId)}/canonical`, {
      headers: { Authorization: 'Bearer ' + token },
      data: { building: json.building },
    });
    await page.goto(new URL(`/studio?project=${encodeURIComponent(json.building.projectId)}`, base).href);
    await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 30_000 });
    await page.waitForTimeout(1000);
    await page.getByTestId('tab-2d-plan').click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: shotPath('03-single-family-3bhk-house-2d.png'), timeout: 30_000 });
  });
} finally {
  await browser.close();
}

console.log(failures.length ? 'VERDICT: FAIL — ' + failures.join(', ') : 'VERDICT: PASS');
if (failures.length) process.exitCode = 1;
