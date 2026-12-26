import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const FRONTEND_DIST = path.join(REPO_ROOT, 'packages/frontend/dist');
const BACKEND_ENTRY = path.join(REPO_ROOT, 'packages/backend/dist-server/server.cjs');
const OUT_DIR = path.resolve(process.env.PLANCRAFT_PLAYWRIGHT_OUT_DIR || path.join(REPO_ROOT, '../outputs/master-of-matter-20261221/playwright'));
const { chromium } = require(path.join(REPO_ROOT, 'packages/frontend/node_modules/playwright'));

fs.mkdirSync(OUT_DIR, { recursive: true });

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}
function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      s.close(() => resolve(addr.port));
    });
    s.on('error', reject);
  });
}
async function waitForHealth(baseUrl, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${baseUrl}/api/v1/health`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}
function geometryDigest(building) {
  return sha256Text(JSON.stringify(
    building.floors.map((f) => ({
      id: f.id,
      level: f.level,
      rooms: f.rooms.map((r) => [r.id, r.type, r.boundary.points]),
      walls: f.walls.map((w) => [w.id, w.startPoint, w.endPoint, w.thickness]),
      doors: f.doors.map((d) => [d.id, d.position, d.width]),
      windows: f.windows.map((w) => [w.id, w.position, w.width, w.height]),
    })),
  ));
}

function makeExact4FConfig(projectId, projectName) {
  return {
    projectId,
    projectName,
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: ['north'],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    numTypicalFloors: 4,
    verticalStackType: 'STILT_PLUS_N',
    parkingMode: 'STILT_ONLY',
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'pune_pmc',
    flatsPerFloor: 4,
    buildingShape: 'rectangular',
    areaMode: 'specified_unit_areas',
    structuralLayoutMode: 'DEFERRED',
    units: [
      { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
      { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
    ],
    siteAmenities: { securityCabin: true, compoundWall: true, entranceGate: true, rainwaterHarvesting: true, stp: false, dgSet: false, owc: false, evCharging: false, societyGarden: true, childrensPlayArea: false },
    stiltAmenities: { societyOffice: true, watchmanRoom: true, meterRoom: true, pumpRoom: true, commonToilet: true, fitnessGymnasium: false, multipurposeHall: false, indoorGames: false, entranceLobby: true },
    terraceAmenities: { overheadWaterTank: true, solarPanels: true, liftMachineRoom: false, parapetWall: true, rainwaterPipes: true, fireTank: true },
    includeStudyRoom: false,
    includeSeparateDining: false,
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror',
    balconyGeometry: 'straight',
  };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

function areaDigest(building) {
  const rows = building.metadata?.areaAssessment?.rows ?? [];
  return sha256Text(JSON.stringify(
    rows.map((r) => [r.floorId, r.unitId, r.level, r.status, r.measuredMm2]),
  ));
}

function assertExactRows(building, expectedCount) {
  const rows = building.metadata?.areaAssessment?.rows;
  assert(Array.isArray(rows) && rows.length === expectedCount, `Expected ${expectedCount} areaAssessment.rows, got ${rows?.length ?? 0}`);
  const keys = new Set();
  for (const r of rows) {
    const key = `${r.floorId}::${r.unitId}`;
    assert(!keys.has(key), `Duplicate areaAssessment row identity: ${key}`);
    keys.add(key);
    assert(r.status === 'EXACT', `Non-EXACT area row ${key}: ${r.status}`);
    const expectedMm2 = r.request?.bhkType === '2BHK' ? 78967584 : 116128800;
    assert(r.measuredMm2?.targetCarpetSqFt === expectedMm2, `Carpet mismatch on ${key}: ${r.measuredMm2?.targetCarpetSqFt} != ${expectedMm2}`);
  }
  return rows;
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-e2e-'));
const isoCwd = path.join(tmpRoot, 'cwd');
const isoLocalOut = path.join(tmpRoot, 'local-output');
const isoEvid = path.join(tmpRoot, 'evidence');
fs.mkdirSync(isoCwd, { recursive: true });
fs.mkdirSync(isoLocalOut, { recursive: true });
fs.mkdirSync(isoEvid, { recursive: true });

let serverProc = null;
let browser = null;
const report = {
  startedAt: new Date().toISOString(),
  isolatedRoot: tmpRoot,
  bundleIdentity: {},
  checks: [],
  requests: [],
  consoleErrors: [],
  pageErrors: [],
  screenshots: {},
};

const pass = (name, detail) => {
  report.checks.push({ name, status: 'PASS', detail });
  console.log(`[PASS] ${name}`, detail ? JSON.stringify(detail) : '');
};

try {
  assert(fs.existsSync(FRONTEND_DIST), `Missing frontend dist: ${FRONTEND_DIST}`);
  assert(fs.existsSync(BACKEND_ENTRY), `Missing backend dist-server/server.cjs: ${BACKEND_ENTRY}`);

  const distAssets = fs.readdirSync(path.join(FRONTEND_DIST, 'assets'));
  const mainAsset = distAssets.find((f) => /^index-.*\.js$/.test(f));
  const workerAsset = distAssets.find((f) => /^argon-planning\.worker-.*\.js$/.test(f));
  assert(mainAsset && workerAsset, `Missing built index/worker assets in ${FRONTEND_DIST}/assets`);
  const diskMainSha = sha256File(path.join(FRONTEND_DIST, 'assets', mainAsset));
  const diskWorkerSha = sha256File(path.join(FRONTEND_DIST, 'assets', workerAsset));

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  serverProc = spawn(process.execPath, [BACKEND_ENTRY], {
    cwd: isoCwd,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      LOCAL_OUTPUT_DIR: isoLocalOut,
      PLANCRAFT_EVIDENCE_OUT_DIR: isoEvid,
      STATIC_DIR: FRONTEND_DIST,
      GEMINI_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  serverProc.stdout.on('data', (d) => { serverLog += d.toString(); });
  serverProc.stderr.on('data', (d) => { serverLog += d.toString(); });

  await waitForHealth(baseUrl);
  pass('isolated_server_health', { port, cwd: isoCwd });

  // 1. Verify served bundle & worker SHA-256 match dist
  const servedMainRes = await fetch(`${baseUrl}/assets/${mainAsset}`);
  const servedWorkerRes = await fetch(`${baseUrl}/assets/${workerAsset}`);
  assert(servedMainRes.ok && servedWorkerRes.ok, 'Failed to fetch served frontend assets');
  const servedMainSha = sha256Text(await servedMainRes.text());
  const servedWorkerSha = sha256Text(await servedWorkerRes.text());
  report.bundleIdentity = { mainAsset, diskMainSha, servedMainSha, workerAsset, diskWorkerSha, servedWorkerSha };
  assert(diskMainSha === servedMainSha, 'Served main bundle SHA mismatch');
  assert(diskWorkerSha === servedWorkerSha, 'Served worker bundle SHA mismatch');
  pass('bundle_identity', { mainAsset, workerAsset, matched: true });

  // 2. Failed generation negative check (infeasible 2,000 sq ft)
  const failGenRes = await fetch(`${baseUrl}/api/v1/projects/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      config: { ...makeExact4FConfig('syn-fail', 'Infeasible Test'), areaMode: undefined, areaTargetScope: 'FLOOR_TOTAL_CARPET', targetAreaSqFt: 2000 },
      seed: 1,
    }),
  });
  const failGenBody = await failGenRes.json();
  assert(failGenRes.status === 422 && failGenBody?.error?.code === 'FEASIBILITY_ERROR' && !failGenBody.building, `Expected 422 FEASIBILITY_ERROR without building, got ${failGenRes.status}`);
  pass('failed_generation_rejected', { status: failGenRes.status, cause: failGenBody.error.cause });

  // 3. Unknown ID check
  const unkRes = await fetch(`${baseUrl}/api/projects/does-not-exist-e2e-999/canonical`);
  assert(unkRes.status === 404, `Expected 404 for unknown project ID, got ${unkRes.status}`);
  pass('unknown_id_404', { status: unkRes.status });

  // 4. Generate feasible 4F exact project A & second project B
  const runId = Date.now().toString(36);
  const idA = `syn-e2e-a-${runId}`;
  const idB = `syn-e2e-b-${runId}`;
  const nameA = `E2E Exact Tower A ${runId}`;
  const nameB = `E2E Exact Tower B ${runId}`;

  const genARes = await fetch(`${baseUrl}/api/v1/projects/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: makeExact4FConfig(idA, nameA), seed: 1 }),
  });
  const genABody = await genARes.json();
  assert(genARes.status === 200 && genABody.building, `Generate A failed: ${genARes.status} ${JSON.stringify(genABody.error)}`);
  const resFloorsA = genABody.building.floors.filter((f) => f.floorUse === 'RESIDENTIAL');
  assert(resFloorsA.length === 4, `Expected 4 residential floors on A, got ${resFloorsA.length}`);
  const exactRowsA = assertExactRows(genABody.building, 16);
  const digestA = geometryDigest(genABody.building);
  const areaDigestA = areaDigest(genABody.building);
  pass('generate_project_a', { idA, totalFloors: genABody.building.floors.length, residentialFloors: resFloorsA.length, exactRows: exactRowsA.length, digestA, areaDigestA });

  // 5. PUT canonical rev 1 for A
  const idemA1 = `idem-a1-${runId}`;
  const putA1Payload = {
    building: { ...genABody.building, projectId: idA, name: nameA },
    expectedBaseRevision: 0,
    idempotencyKey: idemA1,
    source: 'playwright_e2e',
    lockedRoomIds: [],
    sceneSettings: { view: '2d' },
  };
  const putA1Res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(putA1Payload),
  });
  const putA1 = await putA1Res.json();
  assert(putA1Res.status === 200 && putA1.revision === 1 && putA1.canonicalHash, `PUT A rev 1 failed: ${putA1Res.status} ${JSON.stringify(putA1.error)}`);
  pass('put_canonical_rev1', { idA, revision: putA1.revision, canonicalHash: putA1.canonicalHash });

  // 6. Duplicate idempotent retry -> MUST stay rev 1
  const dupRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(putA1Payload),
  });
  const dupBody = await dupRes.json();
  assert(dupRes.status === 200 && dupBody.revision === 1 && dupBody.idempotentReplay === true, `Expected idempotent replay rev 1, got ${dupRes.status} rev=${dupBody.revision} replay=${dupBody.idempotentReplay}`);
  pass('idempotent_retry', { revision: dupBody.revision, idempotentReplay: dupBody.idempotentReplay });

  // 7. Conflicting stale save (expectedBaseRevision: 0 with new key & changed name) -> MUST return 409
  const staleRes = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...putA1Payload,
      idempotencyKey: `idem-stale-${runId}`,
      building: { ...putA1Payload.building, name: `${nameA} STALE` },
    }),
  });
  assert(staleRes.status === 409, `Expected 409 stale save conflict, got ${staleRes.status}`);
  pass('stale_save_conflict_409', { status: staleRes.status });

  // 8. Second project B isolation
  const genBRes = await fetch(`${baseUrl}/api/v1/projects/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config: { ...makeExact4FConfig(idB, nameB), numTypicalFloors: 4, balconyGeometry: 'curved_arc' }, seed: 2 }),
  });
  const genBBody = await genBRes.json();
  assert(genBRes.status === 200 && genBBody.building, `Generate B failed: ${genBRes.status}`);
  const putB1Res = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idB)}/canonical`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      building: { ...genBBody.building, projectId: idB, name: nameB },
      expectedBaseRevision: 0,
      idempotencyKey: `idem-b1-${runId}`,
      source: 'playwright_e2e',
      lockedRoomIds: [],
      sceneSettings: { view: '2d' },
    }),
  });
  const putB1 = await putB1Res.json();
  assert(putB1Res.status === 200 && putB1.revision === 1 && putB1.canonicalHash !== putA1.canonicalHash, 'Project B isolation failed');
  pass('second_project_isolated', { idB, hashDiffers: true });

  // 9. Open Hub & Studio in fresh Chromium context (no storage)
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx1.newPage();
  page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => report.pageErrors.push(e.message || String(e)));
  page.on('response', (res) => {
    const u = res.url();
    if (u.includes('/api/')) report.requests.push({ method: res.request().method(), status: res.status(), path: new URL(u).pathname });
  });

  await page.goto(`${baseUrl}/projects`, { waitUntil: 'networkidle', timeout: 30000 });
  const demoBtn = page.locator('[data-testid="use-demo-creds-btn"]');
  if (await demoBtn.count()) {
    await demoBtn.click();
    await page.waitForURL(/\/projects/, { timeout: 10000 });
  }
  const cardA = page.locator(`[data-testid="project-card-${idA}"]`);
  const cardB = page.locator(`[data-testid="project-card-${idB}"]`);
  await cardA.waitFor({ state: 'visible', timeout: 15000 });
  await cardB.waitFor({ state: 'visible', timeout: 15000 });

  // Verify Project Hub card contrast against painted background (WCAG relative luminance)
  const contrast = await page.evaluate((cardSel) => {
    const parseRgba = (str) => {
      const m = str && str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (!m) return null;
      return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
    };
    const lum = ({ r, g, b }) => {
      const ch = [r, g, b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (c1, c2) => {
      const l1 = lum(c1), l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const card = document.querySelector(cardSel);
    const cardCs = getComputedStyle(card);
    const bgColor = parseRgba(cardCs.backgroundColor);
    const bgImage = cardCs.backgroundImage;
    const h3 = card.querySelector('h3');
    const h3Color = parseRgba(getComputedStyle(h3).color);
    const flatSpan = card.querySelector('[data-testid="hub-flat-count"]');
    const flatColor = parseRgba(getComputedStyle(flatSpan).color);
    return {
      className: card.className,
      bgColor,
      bgImage,
      h3Color,
      h3Contrast: bgColor && h3Color && bgColor.a > 0.5 ? +ratio(h3Color, bgColor).toFixed(2) : null,
      flatContrast: bgColor && flatColor && bgColor.a > 0.5 ? +ratio(flatColor, bgColor).toFixed(2) : null,
    };
  }, `[data-testid="project-card-${idA}"]`);
  const hubShot = path.join(OUT_DIR, 'hub-after-contrast.png');
  await page.screenshot({ path: hubShot, fullPage: true });
  report.screenshots.hub = hubShot;
  assert(!contrast.className.split(/\s+/).includes('project-card'), `Hub card still has conflicting global .project-card class: ${contrast.className}`);
  assert(contrast.bgImage === 'none', `Hub card should not inherit dark gradient backgroundImage: ${contrast.bgImage}`);
  assert(contrast.h3Contrast !== null && contrast.h3Contrast >= 4.5, `Hub card h3 contrast too low: ${JSON.stringify(contrast)}`);
  assert(contrast.flatContrast !== null && contrast.flatContrast >= 4.5, `Hub card metric contrast too low: ${JSON.stringify(contrast)}`);
  // Verify P0.8 Hub badge parity: must show authoritative architectural quality + truthful delivery/verification state, matching API assessment exactly.
  const hubBadgeText = (await cardA.locator('[data-testid="hub-compliance-badge"]').innerText()).trim();
  const apiStatusA = await (await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical`)).json();
  const apiDelivA = apiStatusA?.assessments?.deliveryEligibility?.status ?? apiStatusA?.deliveryEligibility;
  const expectedSuffixA = apiDelivA === 'BLOCKED' ? 'Blocked' : apiDelivA === 'NOT_VERIFIED' ? 'Unverified' : '';
  const expectedBadgeA = expectedSuffixA ? `96/100 · ${expectedSuffixA}` : '96/100';
  assert(hubBadgeText === expectedBadgeA, `Expected Hub badge "${expectedBadgeA}" (API deliveryEligibility=${apiDelivA}), got "${hubBadgeText}"`);
  assert(!/^100\/100$/i.test(hubBadgeText), `Hub badge falsely masked 96 with 100: "${hubBadgeText}"`);
  const hubNoteLoc = cardA.locator('[data-testid="hub-internal-compliance-note"]');
  const hubNoteText = (await hubNoteLoc.count()) ? (await hubNoteLoc.first().innerText()).trim() : '';
  assert(/Internal compliance:\s*100\/100/i.test(hubNoteText), `Expected separate internal compliance note "Internal compliance: 100/100", got "${hubNoteText}"`);
  pass('hub_card_contrast', { ...contrast, hubBadgeText, expectedBadgeA, apiDelivA, hubNoteText });

  // 10. Open Project A into Studio, switch to 1st Floor, verify populated 2D drawing
  await cardA.getByRole('button', { name: /open/i }).first().click();
  await page.waitForURL(/\/studio|\/editor/, { timeout: 15000 });
  await page.waitForFunction(
    (projName) => !document.body.innerText.includes('Loading Project') && document.body.innerText.includes(projName),
    nameA,
    { timeout: 25000 },
  );
  const plan2dBtn = page.getByRole('button', { name: /^2D Plan$/i }).first();
  if (await plan2dBtn.count()) {
    await plan2dBtn.click();
  }
  const firstFloorBtn = page.getByRole('button', { name: /1ST FLOOR/i }).first();
  if (await firstFloorBtn.count()) {
    await firstFloorBtn.click();
  }
  await page.waitForFunction(() => {
    const txt = `${document.body.innerText}\n${document.body.textContent ?? ''}`;
    const svgs = [...document.querySelectorAll('svg')];
    const populatedSvg = svgs.some((s) => s.querySelectorAll('path,rect,line,polygon,polyline').length > 50);
    return populatedSvg && /LIVING/i.test(txt) && /MASTER BEDROOM/i.test(txt);
  }, undefined, { timeout: 20000 }).catch(async (err) => {
    await page.screenshot({ path: path.join(OUT_DIR, 'studio-debug-timeout.png') }).catch(() => {});
    const diag = await page.evaluate(() => ({
      url: location.href,
      svgs: [...document.querySelectorAll('svg')].map((s) => s.querySelectorAll('path,rect,line,polygon,polyline').length).filter((n) => n > 10),
      textHead: document.body.innerText.slice(0, 600),
    }));
    throw new Error(`${err.message} DIAG=${JSON.stringify(diag)}`);
  });
  const studioShot = path.join(OUT_DIR, 'studio-floor-01-rev1.png');
  await page.screenshot({ path: studioShot });
  report.screenshots.studioRev1 = studioShot;
  const studioText1 = await page.locator('body').innerText();
  const studioBadgeText1 = (await page.locator('[data-testid="topbar-compliance-pill"]').innerText()).trim().replace(/\s+/g, ' ');
  assert(!studioText1.includes('Loading Project'), 'Studio remained stuck on Loading Project');
  assert(studioText1.includes(nameA), 'Studio did not display project A title');
  assert(studioBadgeText1 === hubBadgeText, `Hub/Studio badge mismatch: Hub="${hubBadgeText}" vs Studio="${studioBadgeText1}"`);
  pass('hub_open_studio', { url: page.url(), projectTitleVisible: true, populatedDrawing: true, hubBadgeText, studioBadgeText1, parity: true });

  // 11. Click the visible Save Revision button (no-edit save -> rev 2 must NOT become Stale or Blocked!)
  const saveBtn = page.getByRole('button', { name: /^Save Revision$/i }).first();
  await saveBtn.waitFor({ state: 'visible', timeout: 10000 });
  const [saveRev2Res] = await Promise.all([
    page.waitForResponse((res) => res.url().includes(`/api/projects/${encodeURIComponent(idA)}/canonical`) && res.request().method() === 'PUT', { timeout: 25000 }),
    saveBtn.click(),
  ]);
  const putA2 = await saveRev2Res.json();
  assert(saveRev2Res.status() === 200 && putA2.revision === 2, `Save Revision button expected rev 2, got ${saveRev2Res.status()} rev=${putA2.revision}`);
  assert(geometryDigest(putA2.building) === digestA, 'Geometry digest drifted on no-edit Save Revision');
  assertExactRows(putA2.building, 16);
  assert(areaDigest(putA2.building) === areaDigestA, 'Area ledger digest drifted on no-edit Save Revision');
  await page.waitForFunction(() => /Rev\s*#?2/i.test(document.body.innerText), undefined, { timeout: 15000 });
  const studioBadgeText2 = (await page.locator('[data-testid="topbar-compliance-pill"]').innerText()).trim().replace(/\s+/g, ' ');
  assert(studioBadgeText2 === studioBadgeText1, `No-edit Save Revision changed Studio top bar badge: "${studioBadgeText1}" -> "${studioBadgeText2}"`);
  pass('save_revision_button_no_edit_rev2', { revision: putA2.revision, canonicalHash: putA2.canonicalHash, geometryPreserved: true, areaPreserved: true, studioBadgeText2 });

  // 11b. Hard reload same Studio page
  await page.reload({ waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction((projName) => !document.body.innerText.includes('Loading Project') && document.body.innerText.includes(projName), nameA, { timeout: 25000 });
  const plan2dReload = page.getByRole('button', { name: /^2D Plan$/i }).first();
  if (await plan2dReload.count()) await plan2dReload.click();
  if (await firstFloorBtn.count()) await firstFloorBtn.click();
  await page.waitForFunction(() => {
    const txt = `${document.body.innerText}\n${document.body.textContent ?? ''}`;
    const svgs = [...document.querySelectorAll('svg')];
    return svgs.some((s) => s.querySelectorAll('path,rect,line,polygon,polyline').length > 100) && /MASTER BEDROOM/i.test(txt);
  }, undefined, { timeout: 20000 });
  const hardReloadShot = path.join(OUT_DIR, 'studio-rev2-hard-reload.png');
  await page.screenshot({ path: hardReloadShot });
  report.screenshots.studioHardReload = hardReloadShot;
  pass('studio_hard_reload_rev2', { url: page.url(), populatedDrawing: true });

  await ctx1.close();

  // 12. Cold reopen from fresh empty browser context (zero localStorage/sessionStorage)
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page2 = await ctx2.newPage();
  page2.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()); });
  page2.on('pageerror', (e) => report.pageErrors.push(e.message || String(e)));
  await page2.goto(`${baseUrl}/projects`, { waitUntil: 'networkidle', timeout: 30000 });
  const demoBtn2 = page2.locator('[data-testid="use-demo-creds-btn"]');
  if (await demoBtn2.count()) {
    await demoBtn2.click();
    await page2.waitForURL(/\/projects/, { timeout: 10000 });
  }
  const cardA2 = page2.locator(`[data-testid="project-card-${idA}"]`);
  await cardA2.waitFor({ state: 'visible', timeout: 15000 });
  const cardA2Text = await cardA2.innerText();
  assert(cardA2Text.includes('REV #2'), `Expected REV #2 on cold reload Hub card, got: ${cardA2Text}`);
  assert(cardA2Text.includes(nameA), `Expected project A title on cold reload Hub card, got: ${cardA2Text}`);
  assert(!/\(Stale\)/i.test(cardA2Text), `No-edit Save Revision falsely marked Hub card Stale: ${cardA2Text}`);
  await cardA2.getByRole('button', { name: /open/i }).first().click();
  await page2.waitForURL(/\/studio|\/editor/, { timeout: 15000 });
  await page2.waitForFunction((projName) => !document.body.innerText.includes('Loading Project') && document.body.innerText.includes(projName), nameA, { timeout: 25000 });
  const plan2dFresh = page2.getByRole('button', { name: /^2D Plan$/i }).first();
  if (await plan2dFresh.count()) await plan2dFresh.click();
  const ff2 = page2.getByRole('button', { name: /1ST FLOOR/i }).first();
  if (await ff2.count()) await ff2.click();
  await page2.waitForFunction(() => {
    const txt = `${document.body.innerText}\n${document.body.textContent ?? ''}`;
    const svgs = [...document.querySelectorAll('svg')];
    return svgs.some((s) => s.querySelectorAll('path,rect,line,polygon,polyline').length > 100) && /MASTER BEDROOM/i.test(txt);
  }, undefined, { timeout: 20000 });
  const freshShot = path.join(OUT_DIR, 'studio-rev2-fresh-context.png');
  await page2.screenshot({ path: freshShot });
  report.screenshots.studioFreshContext = freshShot;
  await ctx2.close();
  pass('cold_reload_hub_and_studio_rev2', { hubNotStale: true, studioReopened: true, cardTextPreview: cardA2Text.slice(0, 140) });

  // 13. Prior revision recovery (?revision=1) without overwriting head
  const getRev1 = await (await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical?revision=1`)).json();
  const getHead = await (await fetch(`${baseUrl}/api/projects/${encodeURIComponent(idA)}/canonical`)).json();
  assert(getRev1.revision === 1 && getRev1.building.name === nameA, 'Prior ?revision=1 recovery failed');
  assert(getHead.revision === 2 && getHead.canonicalHash === putA2.canonicalHash, 'Head was overwritten by ?revision=1 read');
  assert(geometryDigest(getRev1.building) === digestA && geometryDigest(getHead.building) === digestA, 'Geometry digest mismatch on reload');
  assertExactRows(getRev1.building, 16);
  assertExactRows(getHead.building, 16);
  assert(areaDigest(getRev1.building) === areaDigestA && areaDigest(getHead.building) === areaDigestA, 'Area ledger digest mismatch on reload');
  pass('prior_revision_recovery', { rev1Name: getRev1.building.name, headRevision: getHead.revision, geometryDigest: digestA, areaDigest: areaDigestA });

  report.finishedAt = new Date().toISOString();
  report.status = 'PASS';
  fs.writeFileSync(path.join(OUT_DIR, 'canonical-studio-reload-report.json'), JSON.stringify(report, null, 2));
  console.log('ALL CHECKS PASSED ->', path.join(OUT_DIR, 'canonical-studio-reload-report.json'));
} catch (err) {
  report.status = 'FAIL';
  report.error = err instanceof Error ? err.message : String(err);
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(OUT_DIR, 'canonical-studio-reload-report.json'), JSON.stringify(report, null, 2));
  console.error('FAILED:', report.error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (serverProc && !serverProc.killed) {
    serverProc.kill();
    await new Promise((resolve) => serverProc.once('exit', () => resolve()));
  }
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    // Windows may briefly hold cwd handle after process kill
  }
}
