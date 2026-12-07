import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3005').replace(/\/$/, '');
const SOLVER_URL = (process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');
const SCREENSHOT_DIR = 'docs/screenshots/indian-structural-master-verified';

const enabled = keys => Object.fromEntries(keys.split(' ').map(k => [k, true]));
const DEFAULT_SITE_AMENITIES = enabled(
  'securityCabin landscapeGardenRos childrenPlayTotLot seniorCitizenSitout transformerDgYard ugwtPumpRoom stpPlant owcWasteYard rainwaterHarvestingPits evChargingBays',
);
const DEFAULT_STILT_AMENITIES = enabled(
  'grandEntranceLobby societyOffice fitnessGymnasium multipurposeHall meterBmsRoom driverStaffToilet',
);
const DEFAULT_TERRACE_AMENITIES = enabled(
  'stairMumtyHeadroom liftMachineRoom overheadWaterTank solarPvArray terraceYogaDeck',
);

async function apiJson(path, token, method = 'GET', body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(240_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

async function apiText(path, token) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, text: await res.text() };
}

function auditDxfWithPython(dxfText) {
  const pyExe = join(process.cwd(), 'packages', 'structural-engine', 'python-solver', '.venv', 'Scripts', 'python.exe');
  const script = [
    'import io, json, sys, ezdxf',
    'text = sys.stdin.read()',
    'doc = ezdxf.read(io.StringIO(text))',
    'aud = doc.audit()',
    'layers = [l.dxf.name for l in doc.layers]',
    'print(json.dumps({"dxfversion": doc.dxfversion, "auditErrors": len(aud.errors), "layers": layers}))',
  ].join('\n');
  const out = execFileSync(pyExe, ['-c', script], { input: dxfText, encoding: 'utf8' });
  return JSON.parse(out.trim());
}

function assertZeroOpenSeesOrForbiddenLicenses() {
  const scanRoots = [
    join(process.cwd(), 'packages', 'structural-engine', 'src'),
    join(process.cwd(), 'packages', 'structural-engine', 'python-solver'),
    join(process.cwd(), 'packages', 'backend', 'src'),
    join(process.cwd(), 'packages', 'frontend', 'src'),
  ];
  const forbidden = /\b(openseespy|opensees|ifcsverchok|xeokit-sdk|bimserver|osdagbridge)\b/i;
  const hits = [];
  const walk = dir => {
    for (const entry of readdirSync(dir)) {
      if (entry === '.venv' || entry === 'node_modules' || entry === 'dist' || entry === '__pycache__') continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.(ts|tsx|py|mjs|js)$/.test(entry) && !/^test_/.test(entry) && !/\.test\./.test(entry)) {
        const txt = readFileSync(full, 'utf8');
        if (forbidden.test(txt)) hits.push(full);
      }
    }
  };
  for (const r of scanRoots) walk(r);
  assert.equal(hits.length, 0, `Forbidden license / OpenSeesPy references found: ${hits.join(', ')}`);
}

const MASTER_CASES = [
  {
    name: '01_Mumbai_4F_Rect',
    cityCode: 'mumbai',
    codeRegime: 'STATE_BYELAW_NBC_2016',
    buildingShape: 'rectangular',
    numTypicalFloors: 3,
    flatsPerFloor: 4,
    plotWidthMm: 36_000,
    plotDepthMm: 30_000,
    seismicZone: 'III',
    framingSystem: 'smrf',
    occupancyType: 'residential',
  },
  {
    name: '02_Mumbai_22F_H_Shape',
    cityCode: 'mumbai',
    codeRegime: 'NBCS_2026_SP7',
    buildingShape: 'h_shape',
    numTypicalFloors: 21,
    flatsPerFloor: 4,
    plotWidthMm: 46_000,
    plotDepthMm: 40_000,
    plotAreaM2: 2600,
    seismicZone: 'III',
    framingSystem: 'dual_shear_core',
    occupancyType: 'residential',
  },
  {
    name: '03_Mumbai_38F_Tall_Core',
    cityCode: 'mumbai',
    codeRegime: 'NBCS_2026_SP7',
    buildingShape: 'rectangular',
    numTypicalFloors: 37,
    flatsPerFloor: 4,
    plotWidthMm: 44_000,
    plotDepthMm: 38_000,
    plotAreaM2: 3200,
    seismicZone: 'III',
    framingSystem: 'dual_shear_core',
    occupancyType: 'residential',
  },
  {
    name: '04_Delhi_14F_L_ZoneIV',
    cityCode: 'delhi',
    codeRegime: 'STATE_BYELAW_NBC_2016',
    buildingShape: 'l_shape',
    numTypicalFloors: 13,
    flatsPerFloor: 4,
    plotWidthMm: 42_000,
    plotDepthMm: 38_000,
    seismicZone: 'IV',
    hasBasement: true,
    framingSystem: 'dual_shear_core',
    occupancyType: 'residential',
  },
  {
    name: '05_Chennai_18F_Y_Cyclonic',
    cityCode: 'chennai',
    codeRegime: 'STATE_BYELAW_NBC_2016',
    buildingShape: 'y_shape_triwing',
    numTypicalFloors: 17,
    flatsPerFloor: 3,
    plotWidthMm: 48_000,
    plotDepthMm: 42_000,
    seismicZone: 'III',
    basicWindSpeedMs: 50,
    framingSystem: 'dual_shear_core',
    occupancyType: 'residential',
  },
  {
    name: '06_Pune_8F_PT_Commercial',
    cityCode: 'pune',
    codeRegime: 'NBCS_2026_SP7',
    buildingShape: 'rectangular',
    numTypicalFloors: 7,
    flatsPerFloor: 4,
    plotWidthMm: 40_000,
    plotDepthMm: 32_000,
    seismicZone: 'III',
    framingSystem: 'pt_long_span',
    occupancyType: 'business',
  },
  {
    name: '07_FlatSlab_Punching_Shear',
    cityCode: 'india_nbc',
    codeRegime: 'STATE_BYELAW_NBC_2016',
    buildingShape: 'rectangular',
    numTypicalFloors: 5,
    flatsPerFloor: 4,
    plotWidthMm: 36_000,
    plotDepthMm: 30_000,
    seismicZone: 'III',
    framingSystem: 'flat_slab_drop',
    occupancyType: 'business',
  },
  {
    name: '08_Triangle_6F_MixedBHK',
    cityCode: 'pune',
    codeRegime: 'STATE_BYELAW_NBC_2016',
    buildingShape: 'triangle_wedge',
    numTypicalFloors: 5,
    flatsPerFloor: 4,
    plotWidthMm: 53_000,
    plotDepthMm: 48_000,
    seismicZone: 'III',
    framingSystem: 'smrf',
    occupancyType: 'mixed_use',
  },
];

async function verifyServerHealth() {
  const pyHealthRes = await fetch(`${SOLVER_URL}/health`, { signal: AbortSignal.timeout(5000) });
  assert.equal(pyHealthRes.status, 200, 'Python :8100 /health must respond 200');
  const pyHealth = await pyHealthRes.json();
  assert.equal(pyHealth.status, 'ok');
  assert.equal(pyHealth.engines.pynitefea, '3.2.1');
  assert.equal(pyHealth.engines.structural_lib_is456, '0.31.1');
  assert.ok(String(pyHealth.engines.concreteproperties).startsWith('0.8'));
  assert.ok(pyHealth.engines.sectionproperties);
  assert.ok(!JSON.stringify(pyHealth).toLowerCase().includes('opensees'));

  const nodeHealthRes = await fetch(`${BASE_URL}/api/health`, { signal: AbortSignal.timeout(5000) });
  assert.equal(nodeHealthRes.status, 200, 'Node :3005 /api/health must respond 200');
  console.log(`[Health] :8100=${pyHealth.engines.pynitefea}, :3005=OK`);
}

async function runMasterMatrix() {
  assertZeroOpenSeesOrForbiddenLicenses();
  await verifyServerHealth();

  const login = await apiJson('/api/auth/login', '', 'POST', {
    email: process.env.DEMO_EMAIL || 'demo@argon4.studio',
    password: process.env.DEMO_PASSWORD || 'ArgonDemo#2026',
  });
  assert.equal(login.status, 200, `Login failed: ${login.text}`);
  const token = login.json.token;

  const summaryRows = [];
  let showcaseProjectId = null;

  for (const mc of MASTER_CASES) {
    const config = {
      projectName: `Master_${mc.name}`,
      plotWidthMm: mc.plotWidthMm,
      plotDepthMm: mc.plotDepthMm,
      setbacksMm: { left: 2000, right: 2000, front: 1500, rear: 1500 },
      roadWidthMm: 12_000,
      roadAccessSides: ['north'],
      flatsPerFloor: mc.flatsPerFloor,
      numTypicalFloors: mc.numTypicalFloors,
      areaMode: 'auto_built_up',
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'generic_maharashtra',
      verticalStackType: 'STILT_PLUS_N',
      parkingMode: 'STILT_ONLY',
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      buildingShape: mc.buildingShape,
      includeStudyRoom: false,
      includeSeparateDining: false,
      interFlatOtsMode: 'compact_ots',
      balconyGeometry: mc.buildingShape === 'y_shape_triwing' ? 'curved_arc' : 'straight',
      units: Array.from({ length: mc.flatsPerFloor }, (_, i) => ({
        unitIndex: i + 1,
        bhkType: i % 2 === 0 ? '2BHK' : '3BHK',
        hasUtilityBalcony: true,
      })),
    };

    const gen = await apiJson('/api/projects/generate', token, 'POST', { config });
    assert.equal(gen.status, 200, `${mc.name}: generate failed (${gen.status}): ${gen.text}`);
    const projectId = gen.json.project?.id || gen.json.building?.projectId;
    const building = gen.json.building;
    assert.ok(projectId && building, `${mc.name}: missing generated project/building`);

    const analyzeRes = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', {
      building,
      cityCode: mc.cityCode,
      codeRegime: mc.codeRegime,
      plotAreaM2: mc.plotAreaM2,
      occupancyType: mc.occupancyType,
      hasBasement: mc.hasBasement,
      seismicZone: mc.seismicZone,
      framingSystem: mc.framingSystem,
      floorBeamSystem: mc.framingSystem === 'pt_long_span' ? 'post_tensioned_is1343' : 'conventional_rcc',
      basicWindSpeedMs: mc.basicWindSpeedMs ?? 39,
      solverBackend: 'auto',
    });
    assert.equal(analyzeRes.status, 200, `${mc.name}: structural analyze failed (${analyzeRes.status}): ${analyzeRes.text}`);
    const ev = analyzeRes.json;
    const rating = ev.structuralRating;

    const dxfRes = await apiText(`/api/projects/${encodeURIComponent(projectId)}/structural/detailing.dxf`, token);
    assert.equal(dxfRes.status, 200, `${mc.name}: detailing.dxf failed (${dxfRes.status})`);
    const dxfAudit = auditDxfWithPython(dxfRes.text);
    assert.equal(dxfAudit.dxfversion, 'AC1032', `${mc.name}: expected R2018 (AC1032), got ${dxfAudit.dxfversion}`);
    assert.equal(dxfAudit.auditErrors, 0, `${mc.name}: expected 0 DXF audit errors`);
    assert.ok(dxfAudit.layers.includes('S-PT-TENDON'), `${mc.name}: expected S-PT-TENDON layer`);

    // Check stepped footing orientation 1:1 match against column orientationDeg
    const fdnItems = ev.part2?.canonical?.foundations?.items ?? [];
    const baseColsMap = new Map((ev.columns ?? []).filter(c => c.floorIndex === 0).map(c => [c.tag, c]));
    let oriMatches = 0;
    for (const ftg of fdnItems) {
      const col = baseColsMap.get(ftg.columnTag);
      const diff = col ? Math.abs(((ftg.orientationDeg ?? 0) - (col.orientationDeg ?? 0)) % 180) : 0;
      if (diff <= 1) oriMatches++;
    }
    const steppedFootingOriMatchPct = fdnItems.length > 0 ? Math.round((oriMatches / fdnItems.length) * 100) : 100;

    // Assertions matching master specification
    assert.ok(rating, `${mc.name}: missing structuralRating`);
    if (rating.vetoFailureCount !== 0 || rating.totalScore < 85) {
      console.error(`[FAIL-DIAG ${mc.name}]`, JSON.stringify({
        score: rating.totalScore,
        grade: rating.grade,
        vetoGates: rating.vetoGates.filter(v => !v.passed),
        pillars: rating.pillars.map(p => `${p.id}=${p.score}/${p.maxScore}`),
        sws: ev.shearWalls?.length ?? 0,
        backend: ev.backend,
        maxDc: ev.maxDcRatio,
        eqDrift: ev.maxDriftRatio,
        wlDrift: ev.windGlobalDriftRatio,
        optAudit: ev.optimizerAudit,
      }));
    }
    assert.equal(rating.vetoFailureCount, 0, `${mc.name}: veto failure(s): ${JSON.stringify(rating.vetoGates.filter(v => !v.passed))}`);
    assert.ok(rating.totalScore >= 85, `${mc.name}: structuralScore ${rating.totalScore} < 85 (${rating.summary})`);
    assert.notEqual(rating.grade, 'F', `${mc.name}: Grade F`);
    assert.equal(ev.geometryAudit?.columnsIntrudingLifts ?? 0, 0, `${mc.name}: columnsIntrudingLifts != 0`);
    assert.equal(ev.geometryAudit?.columnsIntrudingStairs ?? 0, 0, `${mc.name}: columnsIntrudingStairs != 0`);
    assert.equal(ev.geometryAudit?.columnsInCourtyard ?? 0, 0, `${mc.name}: columnsInCourtyard != 0`);
    assert.equal(ev.footingBottomVarianceMm ?? 0, 0, `${mc.name}: footingBottomVarianceMm != 0`);
    assert.equal(steppedFootingOriMatchPct, 100, `${mc.name}: steppedFootingOriMatchPct != 100`);
    assert.equal(ev.ductileAudit?.strongColumnWeakBeamPassPct, 100, `${mc.name}: SCWB != 100%`);
    assert.ok(ev.maxDriftRatio <= 0.0040, `${mc.name}: EQ drift ${ev.maxDriftRatio} > 0.0040`);

    if (mc.name === '01_Mumbai_4F_Rect') showcaseProjectId = projectId;

    const row = {
      case: mc.name,
      heightM: ev.totalHeightM,
      score: rating.totalScore,
      grade: rating.grade,
      vetoFailures: rating.vetoFailureCount,
      maxDc: ev.maxDcRatio,
      eqDrift: ev.maxDriftRatio,
      wlDrift: ev.windGlobalDriftRatio,
      scwbPct: ev.ductileAudit.strongColumnWeakBeamPassPct,
      foundation: ev.foundationSummary.selectedType,
      pccVarMm: ev.footingBottomVarianceMm,
      dxfErrors: dxfAudit.auditErrors,
    };
    summaryRows.push(row);
    console.log(`[PASS] ${JSON.stringify(row)}`);
  }

  mkdirSync('docs/verification', { recursive: true });
  writeFileSync('docs/verification/indian-structural-master-matrix.json', JSON.stringify(summaryRows, null, 2) + '\n');
  console.log(`\n=== 8/8 MASTER MATRIX BENCHMARKS PASSED ===`);
  return showcaseProjectId;
}

async function captureBrowserScreenshots() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const { chromium } = require('../packages/frontend/node_modules/playwright');
  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-gpu', '--use-gl=angle', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])],
  });
  const errors = [];
  const external = [];
  try {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    page.on('console', m => {
      if (m.type() === 'error') errors.push(`console.error: ${m.text()}`);
    });
    page.on('request', r => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(BASE_URL).origin) {
        external.push(r.url());
      }
    });

    await page.goto('/login');
    await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
    await page.waitForURL('**/projects');
    await page.evaluate(() => localStorage.removeItem('argon_studio_store_wizard_v1'));
    await page.goto('/projects/new');

    await page.getByTestId('shape-option-l_shape').click();
    await page.getByRole('button', { name: /Continue to Step 02/i }).click();
    await page.getByTestId('wizard-floor-count-input').fill('4');
    await page.getByRole('button', { name: /Continue to Step 03/i }).click();
    await page.getByRole('button', { name: /Continue to Step 04/i }).click();
    const generated = context.waitForEvent('response', {
      predicate: r => r.request().method() === 'POST' && /\/api\/(?:v1\/)?projects\/generate$/.test(new URL(r.url()).pathname),
      timeout: 45_000,
    });
    await page.getByRole('button', { name: /Generate Architectural Project/i }).click();
    const genResp = await generated;
    assert.equal(genResp.status(), 200);
    await page.getByTestId('tab-structural').waitFor({ timeout: 30_000 });

    const analyzeWait = page.waitForResponse(
      r => new URL(r.url()).pathname.endsWith('/structural/analyze'),
      { timeout: 120_000 },
    );
    await page.getByTestId('tab-structural').click();
    const analyzeRes = await analyzeWait;
    assert.equal(analyzeRes.status(), 200);
    await page.waitForFunction(() => window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount > 0, null, { timeout: 90_000 });
    await page.waitForTimeout(600);

    // 1. 2D Wall-Flush Bidirectional Columns & Zero Core Intrusion (Heatmap / Framing Plan)
    await page.getByTestId('structural-subview-heatmap').click();
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '01-2d-wall-flush-bidirectional-columns-zero-core-intrusion.png') });

    // 2. 3D Underside Level PCC & Stepped Footings
    await page.getByTestId('structural-3d-mode-concrete').click();
    await page.waitForTimeout(350);
    await page.getByTestId('structural-view-footings').click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '02-3d-underside-level-pcc-and-stepped-footings.png') });

    // 3. 3D Vivid X-Ray Rebar & PT Tendons
    const ptAnalyzeWait = page.waitForResponse(
      r => new URL(r.url()).pathname.endsWith('/structural/analyze'),
      { timeout: 120_000 },
    );
    await page.getByTestId('structural-pt-toggle-btn').click();
    await ptAnalyzeWait;
    await page.waitForTimeout(500);
    await page.getByTestId('structural-3d-mode-xray-rebar').click();
    await page.waitForTimeout(350);
    const barBtn = page.getByTestId('structural-bar-colors');
    if (await barBtn.isVisible() && (await barBtn.getAttribute('aria-pressed')) !== 'true') {
      await barBtn.click();
    }
    await page.getByTestId('structural-view-iso').click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '03-3d-vivid-xray-rebar-and-pt-tendons.png') });

    // 4. Dual X-X / Y-Y 45-Deg Cranked Slab + Confined Column Cross-Ties Inspector
    await page.getByTestId('structural-subview-bbs').click();
    await page.waitForTimeout(350);
    await page.getByTestId('slab-schedule-table').locator('tbody tr').first().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '04-slab-dual-xx-yy-45deg-crank-and-column-crossties.png') });

    // Close inspector & open 6-Pillar Scorecard + 8 Veto Gates + Regional Envelope
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.getByTestId('structural-rating-badge').click();
    await page.getByTestId('structural-scorecard-popover').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '05-scorecard-85plus-and-regional-envelopes.png') });
    await page.getByTestId('structural-rating-badge').click();

    // 6. Open Audited ezdxf Structural CAD Preview
    const openCadWait = page.waitForResponse(
      r => new URL(r.url()).pathname.endsWith('/structural/open-in-cad'),
      { timeout: 45_000 },
    );
    const cadDxfWait = page.waitForResponse(
      r => new URL(r.url()).pathname.includes('/cad-dxf/STRUCTURAL_DETAILING'),
      { timeout: 45_000 },
    ).catch(() => null);
    await page.getByTestId('structural-open-cad-btn').click();
    await openCadWait;
    await cadDxfWait;
    await page.waitForTimeout(1200);
    const cadFrame = page.frameLocator('iframe');
    await cadFrame.locator('text=Loading drawing...').waitFor({ state: 'hidden', timeout: 45_000 }).catch(() => {});
    await cadFrame.locator('text=/Parsing file/i').waitFor({ state: 'hidden', timeout: 45_000 }).catch(() => {});
    await page.locator('text=Loading drawing...').waitFor({ state: 'hidden', timeout: 45_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await page.screenshot({ path: join(SCREENSHOT_DIR, '06-ezdxf-structural-cad-preview.png') });

    assert.deepEqual(errors, [], `Console/Page errors observed: ${errors.join(' | ')}`);
    assert.deepEqual(external, [], `External CDN requests observed: ${external.join(' | ')}`);
    console.log(`[Browser] 6/6 screenshots saved to ${SCREENSHOT_DIR} with 0 console/WebGL errors.`);
  } finally {
    await browser.close();
  }
}

if (process.env.ONLY_SCREENSHOTS !== '1') {
  await runMasterMatrix();
}
await captureBrowserScreenshots();
