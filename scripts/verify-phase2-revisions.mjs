import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

const { chromium } = require(path.join(ROOT_DIR, 'packages/frontend/node_modules/playwright'));

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Could not determine ephemeral port')));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServerReady(baseUrl, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}`);
}

function parseCliArgs(argv) {
  let externalBaseUrl = '';
  let screenshotsDir = '';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base-url' && argv[i + 1]) {
      externalBaseUrl = argv[++i].replace(/\/+$/, '');
    } else if (arg.startsWith('--base-url=')) {
      externalBaseUrl = arg.slice('--base-url='.length).replace(/\/+$/, '');
    } else if (arg === '--screenshots-dir' && argv[i + 1]) {
      screenshotsDir = argv[++i];
    } else if (arg.startsWith('--screenshots-dir=')) {
      screenshotsDir = arg.slice('--screenshots-dir='.length);
    }
  }
  return { externalBaseUrl, screenshotsDir };
}

function buildTestBuilding(projectId, name, opts = {}) {
  const now = '2026-09-01T00:00:00.000Z';
  const buildingId = `bldg_${projectId}`;
  const floorId = `floor_gf_${projectId}`;
  const targetWallId = `wall_target_${projectId}`;
  const lockedWallId = `wall_locked_${projectId}`;
  const lockedRoomId = `room_bed_${projectId}`;
  const livingRoomId = `room_living_${projectId}`;

  const walls = [
    {
      id: targetWallId,
      floorId,
      startPoint: { x: 2500, y: 1000 },
      endPoint: { x: 2500, y: 5000 },
      thickness: 115,
      heightMm: 3000,
      type: 'internal',
      wallUse: 'INTERNAL_PARTITION',
      hasOpening: true,
      loadBearing: false,
      roomIds: [livingRoomId],
    },
    {
      id: `wall_west_${projectId}`,
      floorId,
      startPoint: { x: 1000, y: 1000 },
      endPoint: { x: 1000, y: 5000 },
      thickness: 230,
      heightMm: 3000,
      type: 'external',
      wallUse: 'EXTERIOR_WALL',
      hasOpening: false,
      loadBearing: true,
      roomIds: [livingRoomId],
    },
    {
      id: lockedWallId,
      floorId,
      startPoint: { x: 5000, y: 1000 },
      endPoint: { x: 9000, y: 1000 },
      thickness: 230,
      heightMm: 3000,
      type: 'external',
      wallUse: 'EXTERIOR_WALL',
      hasOpening: false,
      loadBearing: true,
      roomIds: [lockedRoomId],
    },
    {
      id: `wall_north_living_${projectId}`,
      floorId,
      startPoint: { x: 1000, y: 1000 },
      endPoint: { x: 5000, y: 1000 },
      thickness: 230,
      heightMm: 3000,
      type: 'external',
      wallUse: 'EXTERIOR_WALL',
      hasOpening: false,
      loadBearing: true,
      roomIds: [livingRoomId],
    },
    {
      id: `wall_south_${projectId}`,
      floorId,
      startPoint: { x: 1000, y: 5000 },
      endPoint: { x: 9000, y: 5000 },
      thickness: 230,
      heightMm: 3000,
      type: 'external',
      wallUse: 'EXTERIOR_WALL',
      hasOpening: false,
      loadBearing: true,
      roomIds: [livingRoomId, lockedRoomId],
    },
    {
      id: `wall_east_${projectId}`,
      floorId,
      startPoint: { x: 9000, y: 1000 },
      endPoint: { x: 9000, y: 5000 },
      thickness: 230,
      heightMm: 3000,
      type: 'external',
      wallUse: 'EXTERIOR_WALL',
      hasOpening: false,
      loadBearing: true,
      roomIds: [lockedRoomId],
    },
  ];

  const b = {
    id: buildingId,
    projectId,
    name,
    version: 1,
    createdAt: now,
    updatedAt: now,
    site: {
      id: `site_${projectId}`,
      plotBoundary: {
        points: [
          { x: 0, y: 0 },
          { x: 10000, y: 0 },
          { x: 10000, y: 8000 },
          { x: 0, y: 8000 },
        ],
      },
      plotWidth: 10000,
      plotDepth: 8000,
      plotArea: 80000000,
      plotShape: 'rectangular',
      orientation: 0,
      roadFacing: 'north',
      accessPoints: [],
      cornerPlot: false,
      unitSystem: 'metric',
      setbacks: { front: 1000, rear: 1000, left: 1000, right: 1000 },
    },
    floors: [
      {
        id: floorId,
        buildingId,
        name: 'Ground Floor',
        level: 0,
        floorHeight: 3000,
        slabThickness: 150,
        boundary: {
          points: [
            { x: 1000, y: 1000 },
            { x: 9000, y: 1000 },
            { x: 9000, y: 5000 },
            { x: 1000, y: 5000 },
          ],
        },
        rooms: [
          {
            id: livingRoomId,
            floorId,
            name: 'Living Room',
            type: 'living',
            x: 1000,
            y: 1000,
            width: 4000,
            height: 4000,
            rotation: 0,
            area: 16000000,
            priority: 5,
            tags: [],
            adjacencyRequirements: [],
            daylightRequirement: 'medium',
            privacyRequirement: 'none',
            ventilationRequired: false,
            isFixed: false,
            boundary: {
              points: [
                { x: 1000, y: 1000 },
                { x: 5000, y: 1000 },
                { x: 5000, y: 5000 },
                { x: 1000, y: 5000 },
              ],
            },
          },
          {
            id: lockedRoomId,
            floorId,
            name: 'Bedroom 2',
            type: 'bedroom',
            x: 5000,
            y: 1000,
            width: 4000,
            height: 4000,
            rotation: 0,
            area: 16000000,
            priority: 5,
            tags: [],
            adjacencyRequirements: [],
            daylightRequirement: 'medium',
            privacyRequirement: 'none',
            ventilationRequired: false,
            isFixed: false,
            boundary: {
              points: [
                { x: 5000, y: 1000 },
                { x: 9000, y: 1000 },
                { x: 9000, y: 5000 },
                { x: 5000, y: 5000 },
              ],
            },
          },
        ],
        walls,
        doors: [
          {
            id: `door_target_${projectId}`,
            floorId,
            wallId: targetWallId,
            type: 'single',
            position: { x: 2500, y: 3000 },
            width: 1000,
            height: 2100,
            swingDirection: 'inward',
            connectsRooms: [livingRoomId, livingRoomId],
          },
        ],
        windows: [],
        stairs: [],
        columns: [],
        furniture: [],
      },
    ],
    metadata: {
      projectId,
      unitSystem: 'metric',
      author: 'test',
      ...(opts.complianceReport && opts.complianceReport !== null
        ? { complianceReport: opts.complianceReport }
        : {}),
    },
  };

  return { building: b, targetWallId, lockedWallId, lockedRoomId };
}

async function apiJson(baseUrl, pathname, opts = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers ?? {}),
    },
  });
  let body = {};
  try {
    body = await res.json();
  } catch {
    body = {};
  }
  return { status: res.status, ok: res.ok, body };
}

async function loginContext(context, baseUrl) {
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message || String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('status of 409 (Conflict)')) {
        pageErrors.push(txt);
      }
    }
  });

  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 25000 });
  const emailInput = page.locator('input[type="email"]');
  await emailInput.waitFor({ state: 'visible', timeout: 15000 });
  await emailInput.fill('demo@argon4.studio');
  await page.locator('input[type="password"]').fill('ArgonDemo#2026');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((u) => u.pathname.includes('/projects'), { timeout: 15000 });
  return { page, pageErrors };
}

async function selectWallIn2D(page, wallId) {
  const tab2d = page.locator('[data-testid="tab-2d-plan"]');
  await tab2d.waitFor({ state: 'visible', timeout: 20000 });
  await tab2d.click();
  const wallLocator = page.locator(`[data-entity-type="wall"][data-entity-id="${wallId}"]`).first();
  await wallLocator.waitFor({ state: 'attached', timeout: 15000 });
  await wallLocator.dispatchEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  await page.locator('[data-testid="wall-coords-readout"]').waitFor({ state: 'visible', timeout: 10000 });
  const text = await page.locator('[data-testid="wall-coords-readout"]').textContent();
  assert.ok(text && text.includes(wallId), `Expected selected wall readout to include ${wallId}, got: ${text}`);
}

async function applyWallDxIn2D(page, wallId, dxMm) {
  await selectWallIn2D(page, wallId);
  await page.locator('[data-testid="wall-dx-input"]').fill(String(dxMm));
  await page.locator('[data-testid="wall-move-apply-btn"]').click();
}

async function readWallCoordsText(page, wallId) {
  await selectWallIn2D(page, wallId);
  return (await page.locator('[data-testid="wall-coords-readout"]').textContent()) ?? '';
}

async function ensure3dCustomizerOpen(page) {
  const panel = page.locator('[data-testid="3d-customizer-panel"]');
  if (!(await panel.isVisible().catch(() => false))) {
    await page.locator('[data-testid="3d-customize-btn"]').click();
    await panel.waitFor({ state: 'visible', timeout: 10000 });
  }
}

async function selectAndMoveWallIn3D(page, wallId, dxMm, opts = {}) {
  await ensure3dCustomizerOpen(page);
  const backBtn = page.locator('[data-testid="3d-wall-back-btn"]');
  if (await backBtn.isVisible().catch(() => false)) {
    await backBtn.click();
  }
  const wallBtn = page.locator(`[data-testid="3d-select-wall-${wallId}"]`);
  await wallBtn.waitFor({ state: 'visible', timeout: 10000 });
  await wallBtn.click();
  const readout = page.locator('[data-testid="3d-wall-coords-readout"]');
  await readout.waitFor({ state: 'visible', timeout: 10000 });
  if (opts.onSelectedScreenshot) {
    await page.waitForTimeout(300);
    await opts.onSelectedScreenshot();
  }
  await page.locator('[data-testid="3d-wall-dx-input"]').fill(String(dxMm));
  await page.locator('[data-testid="3d-wall-dy-input"]').fill('0');
  await page.locator('[data-testid="3d-wall-move-apply-btn"]').click();
  await page.waitForTimeout(250);
  return (await readout.textContent()) ?? '';
}

async function main() {
  const { externalBaseUrl, screenshotsDir } = parseCliArgs(process.argv.slice(2));
  const useExternal = Boolean(externalBaseUrl);
  const port = useExternal ? null : await findFreePort();
  const baseUrl = useExternal ? externalBaseUrl : `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vanto-phase2-e2e-'));
  const runSuffix = useExternal ? `_${Date.now().toString(36)}` : '';
  let serverProc = null;
  let browser = null;
  const ledger = [];
  const seededProjectIds = [];

  if (screenshotsDir) {
    fs.mkdirSync(screenshotsDir, { recursive: true });
  }
  const saveShot = async (page, filename) => {
    if (!screenshotsDir) return;
    await page.screenshot({ path: path.join(screenshotsDir, filename), fullPage: false });
  };

  const startServer = async () => {
    if (useExternal) return;
    const serverScript = path.join(ROOT_DIR, 'packages/backend/dist-server/server.cjs');
    const proc = spawn(process.execPath, [serverScript], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        PORT: String(port),
        NODE_ENV: 'production',
        DATABASE_PROVIDER: 'local',
        LOCAL_OUTPUT_DIR: tmpDir,
        SUPABASE_URL: '',
        SUPABASE_SERVICE_ROLE_KEY: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    proc.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    serverProc = proc;
    try {
      await waitForServerReady(baseUrl, 25000);
    } catch (err) {
      throw new Error(`${err.message}\nServer stderr:\n${stderr}`);
    }
  };

  const stopServer = async () => {
    if (!serverProc) return;
    const proc = serverProc;
    serverProc = null;
    if (proc.exitCode !== null) return;
    proc.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve();
      }, 4000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  };

  try {
    console.log(`\n=== Phase 2 Real-Browser Playwright Acceptance Verification ===`);
    console.log(`Mode: ${useExternal ? 'External Live Server' : 'Disposable Server'} | Server: ${baseUrl}`);
    await startServer();

    // Seed disposable fixtures
    const fxA = buildTestBuilding(`proj_phase2_a${runSuffix}`, `Phase2 Alpha Residence${runSuffix}`, { complianceReport: null });
    seededProjectIds.push(fxA.building.projectId);
    const seedA = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: fxA.building, source: 'seed' }),
    });
    assert.equal(seedA.status, 200, `Seed A failed: ${JSON.stringify(seedA.body)}`);
    const sceneA1 = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/pascal-scene`);
    ledger.push({
      label: 'A (Rev 1 Seed)',
      baseRevision: null,
      committedRevision: seedA.body.revision,
      canonicalHash: seedA.body.canonicalHash,
      geometryHash: seedA.body.geometryHash,
      sceneBaseRevision: sceneA1.body?.baseRevision ?? null,
      wallStartX: seedA.body.building.floors[0].walls[0].startPoint.x,
      wallEndX: seedA.body.building.floors[0].walls[0].endPoint.x,
    });

    const fxB = buildTestBuilding(`proj_phase2_b${runSuffix}`, `Phase2 Race Residence${runSuffix}`, { complianceReport: null });
    seededProjectIds.push(fxB.building.projectId);
    const seedB = await apiJson(baseUrl, `/api/projects/${fxB.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: fxB.building, source: 'seed' }),
    });
    assert.equal(seedB.status, 200);

    const fxIso = buildTestBuilding(`proj_phase2_iso${runSuffix}`, `Phase2 Isolation Villa${runSuffix}`, { complianceReport: null });
    seededProjectIds.push(fxIso.building.projectId);
    await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: fxIso.building, source: 'seed' }),
    });

    const fxZero = buildTestBuilding(`proj_phase2_zero${runSuffix}`, `Zero Score Residence${runSuffix}`, {
      complianceReport: { score: 0, status: 'FAILED', issues: ['Critical violation'] },
    });
    seededProjectIds.push(fxZero.building.projectId);
    await apiJson(baseUrl, `/api/projects/${fxZero.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: fxZero.building, source: 'seed' }),
    });

    const fxUnassessed = buildTestBuilding(`proj_phase2_unassessed${runSuffix}`, `Unassessed Residence${runSuffix}`, {
      complianceReport: null,
    });
    seededProjectIds.push(fxUnassessed.building.projectId);
    await apiJson(baseUrl, `/api/projects/${fxUnassessed.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: fxUnassessed.building, source: 'seed' }),
    });

    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-gl=angle', '--use-angle=gl'],
    });

    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const { page: page1, pageErrors: err1 } = await loginContext(ctx1, baseUrl);
    const { page: page2, pageErrors: err2 } = await loginContext(ctx2, baseUrl);

    // -----------------------------------------------------------------
    // TEST D (Hub portion first): Truthful Project Hub Scores & Status
    // -----------------------------------------------------------------
    console.log('\n--- TEST D1: Truthful Project Hub Status & Score ---');
    await page1.goto(`${baseUrl}/projects`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.locator(`[data-testid="project-card-${fxZero.building.projectId}"]`).waitFor({ timeout: 30000 });
    const zeroText = await page1.locator(`[data-testid="project-card-${fxZero.building.projectId}"]`).textContent();
    const unassessedText = await page1.locator(`[data-testid="project-card-${fxUnassessed.building.projectId}"]`).textContent();
    assert.ok(zeroText.includes('0/100') && !zeroText.includes('94/100'), `Expected 0/100 in card, got: ${zeroText}`);
    assert.ok(unassessedText.includes('Unassessed') && !unassessedText.includes('94/100'), `Expected Unassessed in card, got: ${unassessedText}`);
    console.log('  [PASS] Project Hub preserves 0/100 and renders Unassessed instead of 94/100');

    // -----------------------------------------------------------------
    // TEST A: 2D -> 3D -> SceneSettings -> Undo/Redo -> Save D -> Restart
    // -----------------------------------------------------------------
    console.log('\n--- TEST A: 2D -> 3D -> Undo/Redo -> Immutable Reopen Across Restart ---');
    await page1.goto(`${baseUrl}/projects/${fxA.building.projectId}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.locator('[data-testid="tab-2d-plan"]').waitFor({ timeout: 20000 });
    await page1.waitForFunction(
      () => document.querySelector('[data-testid="topbar-sync-status"]')?.textContent?.includes('Rev #1'),
      undefined,
      { timeout: 15000 },
    );

    // Lock unrelated room Bedroom 2 in UI
    await page1.locator('[data-testid="tab-2d-plan"]').click();
    await page1.waitForTimeout(300);
    const hasRefinement = await page1.locator('[aria-label="Room refinement selection"]').count();
    if (hasRefinement === 0) {
      const bodySnap = await page1.evaluate(() => document.body.innerText.slice(0, 1200));
      throw new Error(`RefinementPanel missing after tab-2d-plan click. PageErrors=${JSON.stringify(err1)} Body=${bodySnap}`);
    }
    await page1.locator('[aria-label="Room refinement selection"]').waitFor({ state: 'attached', timeout: 10000 });
    const roomBtns = await page1.locator('[aria-label="Room refinement selection"] button').allTextContents();
    console.log('  Room refinement buttons:', roomBtns);
    const bedBtn = page1.locator('[aria-label="Room refinement selection"] button', { hasText: /Bedroom 2/i });
    await bedBtn.waitFor({ timeout: 10000 });
    await bedBtn.click();
    await page1.getByRole('button', { name: 'Lock Selected', exact: true }).click();
    await bedBtn.locator('svg').waitFor({ timeout: 5000 });

    // Edit wall in 2D via PropertyInspector -> Local Draft -> Save Revision -> Rev 2 (B)
    await applyWallDxIn2D(page1, fxA.targetWallId, 300);
    const bCoords = await readWallCoordsText(page1, fxA.targetWallId);
    assert.ok(bCoords.includes('(2800, 1000)'), `Expected (2800, 1000) after +300mm 2D move, got: ${bCoords}`);
    const draftLabel = await page1.locator('[data-testid="topbar-sync-status"]').textContent();
    assert.ok(draftLabel && draftLabel.includes('Local Draft'), `Expected Local Draft badge, got: ${draftLabel}`);

    const rev2Promise = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxA.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="studio-save-btn"]').click();
    const rev2Res = await rev2Promise;
    assert.equal(rev2Res.status(), 200);
    const rev2Json = await rev2Res.json();
    assert.equal(rev2Json.revision, 2);
    const sceneA2 = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/pascal-scene`);
    ledger.push({
      label: 'B (Rev 2 2D Move)',
      baseRevision: 1,
      committedRevision: rev2Json.revision,
      canonicalHash: rev2Json.canonicalHash,
      geometryHash: rev2Json.geometryHash,
      sceneBaseRevision: sceneA2.body?.baseRevision ?? null,
      wallStartX: rev2Json.building.floors[0].walls[0].startPoint.x,
      wallEndX: rev2Json.building.floors[0].walls[0].endPoint.x,
    });
    console.log(`  [PASS] 2D Edit committed as Rev #2 (startX=${ledger.at(-1).wallStartX})`);

    // Switch to 3D Studio, wait for Pascal Studio ready, apply 3D wall edit via visible UI controls, save -> Rev 3 (C)
    await page1.locator('[data-testid="tab-3d-studio"]').click();
    await page1.locator('[data-testid="3d-save-edits-btn"]:not([disabled])').waitFor({ timeout: 25000 });
    await page1.waitForTimeout(700);

    // Confirm locked wall warning is displayed visibly when selecting a perimeter/locked wall
    await ensure3dCustomizerOpen(page1);
    await page1.locator(`[data-testid="3d-select-wall-${fxA.lockedWallId}"]`).click();
    await page1.locator('[data-testid="3d-wall-lock-warning"]').waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page1.locator('[data-testid="3d-wall-move-apply-btn"]').isDisabled(), true);

    const afterApplyReadout = await selectAndMoveWallIn3D(page1, fxA.targetWallId, 250, {
      onSelectedScreenshot: () => saveShot(page1, '01-selected-3d-wall.png'),
    });
    assert.ok(afterApplyReadout.includes('(3050, 1000)'), `Expected (3050, 1000) in 3D readout after +250mm, got: ${afterApplyReadout}`);
    await page1.waitForTimeout(700);
    const beforeExplicitSave = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/canonical`);
    assert.equal(beforeExplicitSave.body.revision, 2, '3D UI Apply must stay local draft until Save 3D Edits is clicked');

    const rev3Promise = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxA.building.projectId}/pascal-scene`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="3d-save-edits-btn"]').click();
    const rev3Res = await rev3Promise;
    assert.equal(rev3Res.status(), 200);
    const rev3Json = await rev3Res.json();
    assert.equal(rev3Json.revision, 3);
    const sceneA3 = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/pascal-scene`);
    ledger.push({
      label: 'C (Rev 3 3D Edit)',
      baseRevision: 2,
      committedRevision: rev3Json.revision,
      canonicalHash: rev3Json.canonicalHash,
      geometryHash: rev3Json.geometryHash,
      sceneBaseRevision: sceneA3.body?.baseRevision ?? rev3Json.revision,
      wallStartX: rev3Json.building.floors[0].walls[0].startPoint.x,
      wallEndX: rev3Json.building.floors[0].walls[0].endPoint.x,
    });
    assert.equal(ledger.at(-1).wallStartX, 3050);
    await page1.waitForTimeout(400);
    await saveShot(page1, '02-saved-3d-result.png');
    console.log(`  [PASS] 3D Pascal edit committed via visible UI as Rev #3 (startX=${ledger.at(-1).wallStartX})`);

    // Close the slide-over customizer panel before clicking lighting preset controls underneath
    const closeCustomizer = page1.locator('[data-testid="3d-customizer-close"]');
    if (await closeCustomizer.isVisible().catch(() => false)) {
      await closeCustomizer.click();
      await page1.locator('[data-testid="3d-customizer-panel"]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    }

    // Allow any trailing debounced SCENE_MUTATED to settle cleanly
    await page1.waitForTimeout(700);
    // Save scene-settings ONLY (should NOT bump canonical revision or change geometry)
    await page1.locator('[data-testid="lighting-preset-evening"]').click();
    const settingsPromise = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxA.building.projectId}/pascal-scene`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="3d-save-scene-settings-btn"]').click();
    const settingsRes = await settingsPromise;
    assert.equal(settingsRes.status(), 200);
    const settingsJson = await settingsRes.json();
    assert.equal(settingsJson.kind, 'scene_settings');
    assert.equal(settingsJson.sceneBaseRevision, 3);
    assert.equal(settingsJson.revision, 3);
    const checkAfterSettings = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/canonical`);
    assert.equal(checkAfterSettings.body.revision, 3);
    assert.equal(checkAfterSettings.body.geometryHash, rev3Json.geometryHash);
    console.log(`  [PASS] Scene-only settings saved bound to Rev #3 without altering canonical geometry`);

    // Verify 2D reflects 3D coordinate change C (3050)
    const cCoords2d = await readWallCoordsText(page1, fxA.targetWallId);
    assert.ok(cCoords2d.includes('(3050, 1000)'), `Expected 2D synced to 3D (3050, 1000), got: ${cCoords2d}`);

    // Undo 3D -> B (2800) -> Undo 2D -> A (2500) -> Redo 2D -> B (2800) -> Redo 3D -> C (3050) -> Undo 3D -> B (2800)
    await page1.locator('[data-testid="studio-undo-btn"]').click();
    assert.ok((await readWallCoordsText(page1, fxA.targetWallId)).includes('(2800, 1000)'), 'Undo 3D failed to return to B (2800)');
    await page1.locator('[data-testid="studio-undo-btn"]').click();
    assert.ok((await readWallCoordsText(page1, fxA.targetWallId)).includes('(2500, 1000)'), 'Undo 2D failed to return to A (2500)');
    await page1.locator('[data-testid="studio-redo-btn"]').click();
    assert.ok((await readWallCoordsText(page1, fxA.targetWallId)).includes('(2800, 1000)'), 'Redo 2D failed to return to B (2800)');
    await page1.locator('[data-testid="studio-redo-btn"]').click();
    assert.ok((await readWallCoordsText(page1, fxA.targetWallId)).includes('(3050, 1000)'), 'Redo 3D failed to return to C (3050)');
    await page1.locator('[data-testid="studio-undo-btn"]').click();
    assert.ok((await readWallCoordsText(page1, fxA.targetWallId)).includes('(2800, 1000)'), 'Final Undo 3D failed to return to B (2800)');

    // Confirm unrelated Bedroom 2 lock survived across all undo/redo transitions
    await page1.locator('[aria-label="Room refinement selection"] button:has-text("Bedroom 2") svg').waitFor({ timeout: 5000 });

    // Save undone state as Revision 4 (D)
    const rev4Promise = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxA.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="studio-save-btn"]').click();
    const rev4Res = await rev4Promise;
    assert.equal(rev4Res.status(), 200);
    const rev4Json = await rev4Res.json();
    assert.equal(rev4Json.revision, 4);
    assert.equal(rev4Json.geometryHash, rev2Json.geometryHash, 'Rev 4 (D) must match Rev 2 (B) geometry hash');
    const sceneA4 = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/pascal-scene`);
    ledger.push({
      label: 'D (Rev 4 Undone Save)',
      baseRevision: 3,
      committedRevision: rev4Json.revision,
      canonicalHash: rev4Json.canonicalHash,
      geometryHash: rev4Json.geometryHash,
      sceneBaseRevision: sceneA4.body?.baseRevision ?? null,
      wallStartX: rev4Json.building.floors[0].walls[0].startPoint.x,
      wallEndX: rev4Json.building.floors[0].walls[0].endPoint.x,
    });
    console.log(`  [PASS] Undo/Redo chain & room lock preserved; saved Rev #4 matching B (geometryHash=${rev4Json.geometryHash})`);

    if (!useExternal) {
      // RESTART DISPOSABLE BACKEND SERVER
      console.log('  Restarting disposable backend server...');
      await stopServer();
      await startServer();
    }

    // Verify immutable reopen of Rev 1, 2, 3, 4 & latest after restart, plus explicit 404 on missing
    for (const [revNum, expectedX] of [[1, 2500], [2, 2800], [3, 3050], [4, 2800]]) {
      await page1.goto(`${baseUrl}/projects/${fxA.building.projectId}?revision=${revNum}`, {
        waitUntil: 'domcontentloaded',
        timeout: 25000,
      });
      const coords = await readWallCoordsText(page1, fxA.targetWallId);
      assert.ok(coords.includes(`(${expectedX}, 1000)`), `Post-restart ?revision=${revNum} expected (${expectedX}, 1000), got: ${coords}`);
    }
    const missingProj = await apiJson(baseUrl, '/api/projects/nonexistent_proj_999/canonical');
    assert.equal(missingProj.status, 404);
    const missingRev = await apiJson(baseUrl, `/api/projects/${fxA.building.projectId}/canonical?revision=999`);
    assert.equal(missingRev.status, 404);
    console.log('  [PASS] Revisions 1..4 immutable across server restart; missing project/revision return 404');

    // -----------------------------------------------------------------
    // TEST B: Two-Client Concurrent Race & Offline Conflict Recovery
    // -----------------------------------------------------------------
    console.log('\n--- TEST B: Two-Client Concurrent Race & Offline Conflict ---');
    await page1.goto(`${baseUrl}/projects/${fxB.building.projectId}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page2.goto(`${baseUrl}/projects/${fxB.building.projectId}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.locator('[data-testid="tab-2d-plan"]').waitFor({ timeout: 20000 });
    await page2.locator('[data-testid="tab-3d-studio"]').waitFor({ timeout: 20000 });

    // B1: Context 1 (2D) wins Rev 1 -> 2; Context 2 (3D) stale at Rev 1 -> 409 & retains dirty draft
    await applyWallDxIn2D(page1, fxB.targetWallId, 200);
    const bWin1 = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="studio-save-btn"]').click();
    assert.equal((await bWin1).status(), 200);

    await page2.locator('[data-testid="tab-3d-studio"]').click();
    await page2.locator('[data-testid="3d-save-edits-btn"]:not([disabled])').waitFor({ timeout: 25000 });
    await page2.waitForTimeout(700);
    const bScene2 = await apiJson(baseUrl, `/api/projects/${fxB.building.projectId}/pascal-scene`);
    await selectAndMoveWallIn3D(page2, fxB.targetWallId, 400);
    const bLose3d = page2.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/pascal-scene`) && res.request().method() === 'PUT',
    );
    await page2.locator('[data-testid="3d-save-edits-btn"]').click();
    assert.equal((await bLose3d).status(), 409);
    await page2.locator('[data-testid="revision-conflict-banner"]').waitFor({ timeout: 5000 });
    await saveShot(page2, '03-conflict-state.png');

    // B2: Context 2 reloads latest (Rev 2, 2700), edits 3D + saves -> Rev 3 (3000); Context 1 stale at Rev 2 edits & hits 409, then reapplies -> Rev 4
    await page2.locator('[data-testid="conflict-reload-btn"]').click();
    await page2.locator('[data-testid="revision-conflict-banner"]').waitFor({ state: 'detached', timeout: 10000 });
    await page2.locator('[data-testid="tab-3d-studio"]').click();
    await page2.waitForTimeout(700);
    await selectAndMoveWallIn3D(page2, fxB.targetWallId, 300);
    const bWin3d = page2.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/pascal-scene`) && res.request().method() === 'PUT',
    );
    await page2.locator('[data-testid="3d-save-edits-btn"]').click();
    assert.equal((await bWin3d).status(), 200);

    // Context 1 still at Rev 2 moves wall +350 (2700 -> 3050) and clicks Save -> 409 Conflict Banner
    await applyWallDxIn2D(page1, fxB.targetWallId, 350);
    const bLose2d = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="studio-save-btn"]').click();
    assert.equal((await bLose2d).status(), 409);
    await page1.locator('[data-testid="revision-conflict-banner"]').waitFor({ timeout: 5000 });
    // Draft (3050) is preserved
    assert.ok((await readWallCoordsText(page1, fxB.targetWallId)).includes('(3050, 1000)'));
    // Explicit Reapply resolves onto Rev 3 -> Rev 4
    const bReapply = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="conflict-reapply-btn"]').click();
    assert.equal((await bReapply).status(), 200);
    await page1.locator('[data-testid="revision-conflict-banner"]').waitFor({ state: 'detached', timeout: 10000 });

    // B3: Stale autosave rejected with 409 without overwriting server head
    const staleAuto = await apiJson(baseUrl, `/api/projects/${fxB.building.projectId}/pascal-scene`, {
      method: 'PUT',
      body: JSON.stringify({
        scene: bScene2.body.scene,
        expectedBaseRevision: 1,
        saveMode: 'autosave',
      }),
    });
    assert.equal(staleAuto.status, 409);

    // B4: Offline draft -> peer advances head -> reconnect -> 409 retains offline draft
    await page2.locator('[data-testid="conflict-reload-btn"]').click().catch(() => {});
    await ctx1.setOffline(true);
    await applyWallDxIn2D(page1, fxB.targetWallId, 100); // offline draft -> 3150
    // Server advances via API / Context 2 from Rev 4 -> Rev 5
    const bHead4 = await apiJson(baseUrl, `/api/projects/${fxB.building.projectId}/canonical`);
    const advancedB = structuredClone(bHead4.body.building);
    advancedB.floors[0].walls[0].startPoint.x += 50;
    advancedB.floors[0].walls[0].endPoint.x += 50;
    const advRes = await apiJson(baseUrl, `/api/projects/${fxB.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({ building: advancedB, expectedBaseRevision: bHead4.body.revision, source: 'peer_edit' }),
    });
    assert.equal(advRes.status, 200);

    await ctx1.setOffline(false);
    const offlineSaveRes = page1.waitForResponse(
      (res) => res.url().includes(`/api/projects/${fxB.building.projectId}/canonical`) && res.request().method() === 'PUT',
    );
    await page1.locator('[data-testid="studio-save-btn"]').click();
    assert.equal((await offlineSaveRes).status(), 409);
    await page1.locator('[data-testid="revision-conflict-banner"]').waitFor({ timeout: 5000 });
    assert.ok((await readWallCoordsText(page1, fxB.targetWallId)).includes('(3150, 1000)'), 'Offline draft was lost on 409 conflict');
    console.log('  [PASS] Two-client 2D/3D races, stale autosave 409, and offline conflict recovery verified');

    // -----------------------------------------------------------------
    // TEST C: Partial Failure / Lost Response Idempotency & 422 Lock Guard
    // -----------------------------------------------------------------
    console.log('\n--- TEST C: Idempotent Retry & Invalid/Locked 3D Rejection ---');
    const cHead = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/canonical`);
    const nextIso = structuredClone(cHead.body.building);
    nextIso.floors[0].walls[0].startPoint.x += 180;
    nextIso.floors[0].walls[0].endPoint.x += 180;

    const rIdem1 = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({
        building: nextIso,
        expectedBaseRevision: cHead.body.revision,
        idempotencyKey: 'idem_test_c_lost_resp',
        source: 'manual_save',
      }),
    });
    const rIdem2 = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/canonical`, {
      method: 'PUT',
      body: JSON.stringify({
        building: nextIso,
        expectedBaseRevision: cHead.body.revision,
        idempotencyKey: 'idem_test_c_lost_resp',
        source: 'manual_save',
      }),
    });
    assert.equal(rIdem1.status, 200);
    assert.equal(rIdem2.status, 200);
    assert.equal(rIdem2.body.revision, rIdem1.body.revision, 'Duplicate revision created on idempotent retry');

    const isoScene = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/pascal-scene`);
    const lockedScene = structuredClone(isoScene.body.scene);
    const lockedNode = Object.values(lockedScene.nodes).find((n) => n && n.type === 'wall' && n.id.includes(fxIso.lockedWallId));
    lockedNode.start = [lockedNode.start[0] + 0.5, lockedNode.start[1]];
    lockedNode.end = [lockedNode.end[0] + 0.5, lockedNode.end[1]];
    const reject422 = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/pascal-scene`, {
      method: 'PUT',
      body: JSON.stringify({
        scene: lockedScene,
        expectedBaseRevision: rIdem1.body.revision,
        lockedRoomIds: [fxIso.lockedRoomId],
        saveMode: 'manual',
      }),
    });
    assert.equal(reject422.status, 422);
    const isoAfter422 = await apiJson(baseUrl, `/api/projects/${fxIso.building.projectId}/canonical`);
    assert.equal(isoAfter422.body.revision, rIdem1.body.revision);
    console.log('  [PASS] Lost-response idempotency deduplicated and 422 locked 3D edit preserved clean head');

    // -----------------------------------------------------------------
    // TEST D2: Cross-Project Undo Isolation & TopBar Truthful Status
    // -----------------------------------------------------------------
    console.log('\n--- TEST D2: Cross-Project Isolation & TopBar Status ---');
    await page1.goto(`${baseUrl}/projects/${fxIso.building.projectId}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.locator('[data-testid="tab-2d-plan"]').waitFor({ timeout: 20000 });
    await page1.goto(`${baseUrl}/projects/${fxZero.building.projectId}`, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.locator('[data-testid="topbar-compliance-pill"]').waitFor({ timeout: 20000 });
    const zeroPillText = await page1.locator('[data-testid="topbar-compliance-pill"]').textContent();
    assert.ok(zeroPillText && zeroPillText.includes('0/100') && !zeroPillText.includes('75/100'), `Expected 0/100 in TopBar, got: ${zeroPillText}`);
    await applyWallDxIn2D(page1, fxZero.targetWallId, 120);
    assert.equal(await page1.locator('[data-testid="studio-undo-btn"]').isDisabled(), false);

    // Switch in-app via TopBar project switcher to fxIso -> undo history MUST be empty
    await page1.locator('[data-testid="project-switcher-btn"]').click();
    await page1.locator(`button:has-text("Phase2 Isolation Villa${runSuffix}")`).click();
    await page1.waitForTimeout(200);
    assert.equal(await page1.locator('[data-testid="studio-undo-btn"]').isDisabled(), true, 'Undo leaked across SPA project switch');
    console.log('  [PASS] Cross-project undo isolation & TopBar truthful score/sync verified');

    assert.equal(err1.length, 0, `Browser 1 page errors: ${err1.join('; ')}`);
    assert.equal(err2.length, 0, `Browser 2 page errors: ${err2.join('; ')}`);

    console.log('\n=== A-D Revision Ledger ===');
    console.table(ledger);
    console.log(
      `\nSUMMARY: TEST_A=PASS | TEST_B=PASS | TEST_C=PASS | TEST_D=PASS | RESTART_RECOVERY=${useExternal ? 'SKIPPED_EXTERNAL' : 'PASS'}`,
    );
  } finally {
    await browser?.close().catch(() => {});
    if (useExternal) {
      for (const pid of seededProjectIds) {
        await apiJson(baseUrl, `/api/projects/${encodeURIComponent(pid)}`, { method: 'DELETE' }).catch(() => {});
      }
    }
    await stopServer().catch(() => {});
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error('\n[PHASE 2 VERIFICATION FAILED]', err);
  process.exit(1);
});
