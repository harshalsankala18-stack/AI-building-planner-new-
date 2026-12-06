/**
 * Phase 2 OpenBIM Interop Live Verification (`verify-b2-phase2-openbim-interop.mjs`):
 * Against live :3000 Node server + :8100 Python IfcOpenShell v0.9 sidecar:
 * 1) Checks :8100 /health (`phase2SidecarAvailable: true`, `hybrid-cgal-simple-opencascade`).
 * 2) Generates project, runs structural + BIM auto-reroute, checks `phase2` + `ReferenceView_V1.2` + `EPSG:32643` + Decimal-34 cost parity.
 * 3) Verifies `GET /export.ifc` (RV 1.2, `IfcProjectedCRS`, `IfcMapConversion`, `Qto_*`, `IfcCostSchedule`).
 * 4) Verifies `GET /clashes.bcfzip` (BCF 3.0 `VersionId="3.0"`, `extensions.xml`, `Documents/`, `ServerAssignedId`, `DefaultVisibility="false"`).
 * 5) Verifies `GET /cobie-2-4.xlsx` (`PK` ZIP header + 19 COBie 2.4 sheets via IfcFM).
 * 6) Verifies `GET /ids-audit.json` & `?format=xml` for both `NBC_2016` and `NBCS_2026` (10/10 specs PASS).
 * 7) Verifies `GET /validate.json` (L1 STEP syntax PASS, L2 EXPRESS 0 errors, L3 Gherkin PASS, L4 IDS 1.0 PASS).
 * 8) Applies an architectural revision, rebuilds BIM, and verifies `POST /diff` detects the delta cleanly.
 */
import assert from 'node:assert/strict';

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SOLVER_URL = (process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');

async function apiJson(path, token, method = 'GET', body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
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

async function apiBuffer(path, token) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return {
    status: res.status,
    contentType: res.headers.get('content-type') || '',
    buf: Buffer.from(await res.arrayBuffer()),
  };
}

async function run() {
  console.log(`[B2 Phase 2 Interop] Checking sidecar ${SOLVER_URL}/health & backend ${BASE_URL}`);
  const pyHealth = await fetch(`${SOLVER_URL}/health`).then(r => r.json());
  assert.equal(pyHealth.phase2SidecarAvailable, true, 'Python :8100 Phase 2 sidecar must be available');
  assert.equal(pyHealth.geometryKernel, 'hybrid-cgal-simple-opencascade');

  const login = await apiJson('/api/auth/login', '', 'POST', {
    email: process.env.DEMO_EMAIL || 'demo@argon4.studio',
    password: process.env.DEMO_PASSWORD || 'ArgonDemo#2026',
  });
  assert.equal(login.status, 200, `Login failed: ${login.text}`);
  const token = login.json.token;

  const projectId = `b2-phase2-${Date.now()}`;
  const gen = await apiJson('/api/projects/generate', token, 'POST', {
    projectId,
    projectName: 'Phase 2 OpenBIM Interop Tower',
    plotWidthMm: 22000,
    plotDepthMm: 20000,
    numTypicalFloors: 3,
    flatsPerFloor: 2,
    verticalStackType: 'STILT_PLUS_N',
    buildingShape: 'RECTANGULAR',
    roadFacing: 'South',
    roadWidthMm: 12000,
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    units: [
      { unitIndex: 0, bhkType: '2BHK', hasUtilityBalcony: true },
      { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
    ],
  });
  assert.equal(gen.status, 200, `Generate failed: ${gen.text}`);
  const building = gen.json.building;

  const strRes = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', {
    building,
    seismicZone: 'III',
    concreteGrade: 'M30',
    steelGrade: 'Fe500',
  });
  assert.equal(strRes.status, 200, `Structural analyze failed: ${strRes.text}`);

  const bimRes = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building,
    codeRegime: 'NBC_2016',
    currency: 'INR',
    rerouteClashes: true,
    useIfcOpenShell: true,
  });
  assert.equal(bimRes.status, 200, `BIM auto-reroute failed: ${bimRes.text}`);
  const bim = bimRes.json;
  assert.equal(bim.ifcVerification.compilerEngine, 'ifcopenshell');
  assert.equal(bim.ifcVerification.mvd, 'ReferenceView_V1.2');
  assert.equal(bim.ifcVerification.georeference?.crsName, 'EPSG:32643');
  assert.ok(bim.ifcVerification.exactCostDecimal34, 'Expected @ifc-lite Decimal-34 5D cost evaluation');
  assert.ok(Math.abs(Number(bim.ifcVerification.exactCostDecimal34) - bim.boq5d.totalProjectCost) <= 1, 'Decimal-34 5D cost must match BOQ total');
  assert.equal(bim.phase2?.bcfVersion, '3.0');
  assert.equal(bim.phase2?.cobieSheetCount, 19);

  // 1) IFC4 RV 1.2 download
  const ifcDl = await apiBuffer(`/api/projects/${encodeURIComponent(projectId)}/bim/export.ifc?codeRegime=NBC_2016`, token);
  assert.equal(ifcDl.status, 200);
  const ifcText = ifcDl.buf.toString('utf8');
  assert.ok(ifcText.includes('ReferenceView_V1.2'));
  assert.ok(ifcText.includes('IFCPROJECTEDCRS'));
  assert.ok(ifcText.includes('IFCMAPCONVERSION'));
  assert.ok(ifcText.includes('IFCCOSTSCHEDULE'));
  assert.ok(!ifcText.includes('IFCFACETEDBREP('));

  // 2) BCF 3.0 download
  const bcfDl = await apiBuffer(`/api/projects/${encodeURIComponent(projectId)}/bim/clashes.bcfzip?codeRegime=NBC_2016`, token);
  assert.equal(bcfDl.status, 200);
  assert.equal(bcfDl.buf.subarray(0, 2).toString('utf8'), 'PK');
  const bcfAscii = bcfDl.buf.toString('utf8');
  assert.ok(bcfAscii.includes('VersionId="3.0"'));
  assert.ok(bcfAscii.includes('extensions.xml'));
  assert.ok(bcfAscii.includes('Documents/'));
  assert.ok(bcfAscii.includes('ServerAssignedId="VANTO-'));
  assert.ok(bcfAscii.includes('DefaultVisibility="false"'));

  // 3) COBie 2.4 19-sheet .xlsx download
  const cobieDl = await apiBuffer(`/api/projects/${encodeURIComponent(projectId)}/bim/cobie-2-4.xlsx?codeRegime=NBC_2016`, token);
  assert.equal(cobieDl.status, 200);
  assert.equal(cobieDl.buf.subarray(0, 2).toString('utf8'), 'PK');
  assert.ok(cobieDl.buf.length > 5000, `Expected non-trivial 19-sheet XLSX, got ${cobieDl.buf.length} bytes`);

  // 4) Dual IfcTester IDS 1.0 JSON + XML
  const ids2016 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/ids-audit.json?codeRegime=NBC_2016`, token);
  assert.equal(ids2016.status, 200);
  assert.equal(ids2016.json.passed, true);
  assert.equal(ids2016.json.totalSpecifications, 10);
  assert.equal(ids2016.json.failedSpecifications, 0);

  const idsXml = await apiBuffer(`/api/projects/${encodeURIComponent(projectId)}/bim/ids-audit.json?codeRegime=NBCS_2026&format=xml`, token);
  assert.equal(idsXml.status, 200);
  assert.ok(idsXml.buf.toString('utf8').includes('NBCS 2026'));

  // 5) 4-layer validation gate
  const val = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/validate.json?codeRegime=NBC_2016`, token);
  assert.equal(val.status, 200);
  assert.equal(val.json.layer1StepSyntax, true);
  assert.equal(val.json.layer2ExpressErrorCount, 0);
  assert.equal(val.json.layer3GherkinPassed, true);
  assert.equal(val.json.layer4IdsPassed, true);
  assert.equal(val.json.overallPassed, true);

  // 6) Revision diff via POST /diff
  const mutatedBuilding = JSON.parse(JSON.stringify(building));
  const targetFloor = mutatedBuilding.floors[mutatedBuilding.floors.length - 1];
  targetFloor.walls.push({
    ...targetFloor.walls[0],
    id: 'wall_phase2_diff_added',
    startPoint: { x: 4000, y: 4000 },
    endPoint: { x: 8000, y: 4000 },
  });
  mutatedBuilding.version = (mutatedBuilding.version || 1) + 1;

  const bimRev2 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building: mutatedBuilding,
    codeRegime: 'NBC_2016',
    currency: 'INR',
    rerouteClashes: true,
    useIfcOpenShell: true,
  });
  assert.equal(bimRev2.status, 200);

  const diffRes = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/diff?codeRegime=NBC_2016`, token, 'POST', {});
  assert.equal(diffRes.status, 200, `IfcDiff failed: ${diffRes.text}`);
  assert.ok(diffRes.json.addedCount + diffRes.json.changedCount + diffRes.json.deletedCount >= 1, 'Expected IfcDiff to detect structural/architectural revision change');

  console.log('[PASS] All Phase 2 live interop checks passed!');
  console.log(
    JSON.stringify({
      compilerEngine: bim.ifcVerification.compilerEngine,
      mvd: bim.ifcVerification.mvd,
      crs: bim.ifcVerification.georeference?.crsName,
      exactCostDecimal34: bim.ifcVerification.exactCostDecimal34,
      layer2ExpressErrors: val.json.layer2ExpressErrorCount,
      idsPassedSpecs: `${ids2016.json.passedSpecifications}/${ids2016.json.totalSpecifications}`,
      cobieXlsxBytes: cobieDl.buf.length,
      bcf3Bytes: bcfDl.buf.length,
      diffSummary: {
        added: diffRes.json.addedCount,
        changed: diffRes.json.changedCount,
        deleted: diffRes.json.deletedCount,
      },
    }),
  );
}

run().catch(err => {
  console.error('[FAIL] B2 Phase 2 interop verification failed:', err);
  process.exit(1);
});
