/**
 * GOAL 1.6 LIVE SINGLE-REVISION RIPPLE VERIFICATION:
 * Against live server (:3000 / E2E_BASE_URL):
 * 1) Generates a real multi-story L-shape tower, runs Structural Analyze + BIM Auto-Reroute
 * 2) Verifies Indian Code Regime Toggle (NBC 2016 15m vs NBCS 2026 24m)
 * 3) Applies 3 structural/architectural mutations sequentially:
 *    - Mutation 1: Move 1 interior wall
 *    - Mutation 2: Modify 1 column size
 *    - Mutation 3: Change floor count (+1 story)
 * 4) Asserts after every mutation:
 *    - Unchanged entities keep IDENTICAL 22-char UUIDv5 IFC4 GlobalId (^[0-3][0-9A-Za-z_$]{21}$)
 *    - Single (revisionId, architectureGeometryHash) propagates 1:1 across Structural, BIM, 5D BOQ CSV & BBS CSV
 *    - All Goals 1.1-1.5 pass (flatSlopeGravityRuns === 0, fakeSyntheticSleeves === 0, shaftMixing === 0,
 *      hvElvMinSep >= 150mm, trayBendRadius >= 300mm, hardClashes === 0, minHeadroomMm >= 2400, bimScore >= 85)
 */
import assert from 'node:assert/strict';

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const GUID_RE = /^[0-3][0-9A-Za-z_$]{21}$/;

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

async function apiText(path, token) {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, text: await res.text() };
}

function assertPhase1Goals(bim, label) {
  assert.ok(bim, `${label}: expected BIM JSON`);
  assert.ok(bim.revisionId, `${label}: expected revisionId`);
  assert.ok(bim.architectureGeometryHash, `${label}: expected architectureGeometryHash`);
  assert.equal(bim.boq5d.revisionId, bim.revisionId, `${label}: 5D BOQ revisionId mismatch`);
  assert.equal(bim.idsAudit.revisionId, bim.revisionId, `${label}: IDS revisionId mismatch`);
  assert.ok(bim.boq5d.csvContent.includes(bim.revisionId), `${label}: 5D BOQ CSV missing revisionId`);

  const invalidGuids = bim.elements.filter(e => !GUID_RE.test(e.globalId));
  assert.equal(invalidGuids.length, 0, `${label}: found invalid IFC4 GlobalIds: ${invalidGuids.slice(0, 3).map(e => e.globalId)}`);

  assert.equal(bim.metrics.flatSlopeGravityRuns, 0, `${label}: expected 0 flat gravity drainage runs`);
  assert.equal(bim.metrics.fakeSyntheticSleeves, 0, `${label}: expected 0 synthetic BWIC sleeves`);
  assert.equal(bim.metrics.shaftMixingViolations, 0, `${label}: expected 0 shaft mixing violations`);
  assert.ok(bim.metrics.hvElvMinSeparationMm >= 150, `${label}: HV/ELV sep ${bim.metrics.hvElvMinSeparationMm}mm < 150mm`);
  assert.ok(bim.metrics.minElectricalTrayBendRadiusMm >= 300, `${label}: bend radius ${bim.metrics.minElectricalTrayBendRadiusMm}mm < 300mm`);
  assert.equal(bim.metrics.floatingExteriorArtifacts, 0, `${label}: expected 0 floating exterior equipment artifacts`);
  assert.ok(bim.metrics.distributionSystemCount >= 4, `${label}: expected >= 4 IfcDistributionSystem`);
  assert.ok(bim.metrics.portConnectionCount >= 8, `${label}: expected >= 8 IfcRelConnectsPorts`);

  const hardClashes = bim.clashes.filter(c => c.severity === 'HARD');
  assert.equal(hardClashes.length, 0, `${label}: expected 0 hard clashes, got ${hardClashes.length}`);
  assert.equal(bim.rerouteSummary.hardClashesAfter, 0, `${label}: rerouteSummary.hardClashesAfter != 0`);
  assert.ok(bim.minHeadroomMm >= 2400, `${label}: minHeadroomMm=${bim.minHeadroomMm} < 2400mm`);
  assert.ok(bim.idsAudit.bimScore >= 85, `${label}: bimScore=${bim.idsAudit.bimScore} < 85`);
}

function stableEntityGuidMap(bim) {
  const map = new Map();
  for (const el of bim.elements) {
    if (el.ifcClass === 'IfcWall' || el.ifcClass === 'IfcDoor' || el.ifcClass === 'IfcWindow' || el.ifcClass === 'IfcSpace') {
      map.set(`${el.ifcClass}:${el.storyIndex}:${el.id}`, el.globalId);
    }
  }
  return map;
}

function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj));
}

async function run() {
  console.log(`[B1 Ripple] Targeting live server: ${BASE_URL}`);
  const login = await apiJson('/api/auth/login', '', 'POST', {
    email: process.env.DEMO_EMAIL || 'demo@argon4.studio',
    password: process.env.DEMO_PASSWORD || 'ArgonDemo#2026',
  });
  assert.equal(login.status, 200, `Login failed (${login.status}): ${login.text}`);
  const token = login.json.token;
  assert.ok(token, 'Expected bearer session token');

  const projectId = `b1-ripple-${Date.now()}`;
  const gen = await apiJson('/api/projects/generate', token, 'POST', {
    projectId,
    projectName: 'Phase 1 Single-Revision Ripple Tower',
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
  });
  assert.equal(gen.status, 200, `Generate failed: ${gen.text}`);
  let building = gen.json.building;

  // Baseline structural + BIM (NBC_2016 vs NBCS_2026)
  const str0 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', {
    building,
    seismicZone: 'III',
    concreteGrade: 'M30',
    steelGrade: 'Fe500',
  });
  assert.equal(str0.status, 200, `Baseline structural analyze failed: ${str0.text}`);

  const bimNbc2016 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building,
    codeRegime: 'NBC_2016',
    rerouteClashes: true,
    useIfcOpenShell: true,
  });
  assert.equal(bimNbc2016.status, 200, `Baseline BIM build failed: ${bimNbc2016.text}`);
  assertPhase1Goals(bimNbc2016.json, 'Baseline NBC_2016');
  assert.equal(bimNbc2016.json.mep.schedules.fire.highRiseThresholdM, 15, 'NBC_2016 threshold must be 15m');

  const bimNbcs2026 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building,
    codeRegime: 'NBCS_2026',
    rerouteClashes: true,
    useIfcOpenShell: true,
  });
  assert.equal(bimNbcs2026.status, 200, `NBCS_2026 BIM build failed: ${bimNbcs2026.text}`);
  assertPhase1Goals(bimNbcs2026.json, 'Baseline NBCS_2026');
  assert.equal(bimNbcs2026.json.mep.schedules.fire.highRiseThresholdM, 24, 'NBCS_2026 threshold must be 24m');

  const baseBbs = await apiText(`/api/projects/${encodeURIComponent(projectId)}/structural/bbs.csv`, token);
  assert.equal(baseBbs.status, 200, 'Expected baseline bbs.csv 200');
  assert.ok(baseBbs.text.includes(bimNbc2016.json.revisionId), 'Baseline bbs.csv must carry shared revisionId');

  const baseGuids = stableEntityGuidMap(bimNbc2016.json);
  const movedFloorIdx = Math.min(1, building.floors.length - 1);
  const targetWall = building.floors[movedFloorIdx].walls[building.floors[movedFloorIdx].walls.length - 1];

  // MUTATION 1: Move 1 wall
  const b1 = cloneDeep(building);
  b1.version = (b1.version || 1) + 1;
  const mw = b1.floors[movedFloorIdx].walls[b1.floors[movedFloorIdx].walls.length - 1];
  mw.startPoint = { x: mw.startPoint.x + 150, y: mw.startPoint.y + 150 };
  mw.endPoint = { x: mw.endPoint.x + 150, y: mw.endPoint.y + 150 };

  const str1 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', { building: b1 });
  assert.equal(str1.status, 200, 'M1 structural analyze failed');
  const bim1 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building: b1,
    codeRegime: 'NBC_2016',
    forceRebuild: true,
    rerouteClashes: true,
  });
  assert.equal(bim1.status, 200, 'M1 BIM rebuild failed');
  assertPhase1Goals(bim1.json, 'Mutation 1 (Wall Move)');
  assert.notEqual(bim1.json.revisionId, bimNbc2016.json.revisionId, 'M1 must mint new revisionId');
  assert.equal(bim1.json.architectureGeometryHash, str1.json.architectureGeometryHash, 'M1 hash must match structural');

  const bbs1 = await apiText(`/api/projects/${encodeURIComponent(projectId)}/structural/bbs.csv`, token);
  assert.ok(bbs1.text.includes(bim1.json.revisionId), 'M1 bbs.csv must carry updated revisionId');
  const boq1 = await apiText(`/api/projects/${encodeURIComponent(projectId)}/bim/boq-5d.csv?codeRegime=NBC_2016`, token);
  assert.ok(boq1.text.includes(bim1.json.revisionId), 'M1 boq-5d.csv must carry updated revisionId');

  // Assert unchanged GlobalIds survived wall move AND moved wall kept its own deterministic GlobalId!
  const guids1 = stableEntityGuidMap(bim1.json);
  for (const [k, prevGid] of baseGuids.entries()) {
    if (guids1.has(k)) {
      assert.equal(guids1.get(k), prevGid, `M1 GlobalId churned for ${k} (including wall ${targetWall.id})`);
    }
  }

  // MUTATION 2: Modify 1 column
  const b2 = cloneDeep(b1);
  b2.version += 1;
  const colFloor = b2.floors[0];
  if (colFloor.columns.length > 0) {
    colFloor.columns[0].width = (colFloor.columns[0].width || 300) + 100;
  }
  const str2 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', { building: b2 });
  assert.equal(str2.status, 200, 'M2 structural analyze failed');
  const bim2 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building: b2,
    codeRegime: 'NBC_2016',
    forceRebuild: true,
    rerouteClashes: true,
  });
  assert.equal(bim2.status, 200, 'M2 BIM rebuild failed');
  assertPhase1Goals(bim2.json, 'Mutation 2 (Column Edit)');
  assert.notEqual(bim2.json.revisionId, bim1.json.revisionId, 'M2 must mint new revisionId');
  assert.equal(bim2.json.architectureGeometryHash, str2.json.architectureGeometryHash, 'M2 hash must match structural');

  const guids2 = stableEntityGuidMap(bim2.json);
  for (const [k, prevGid] of guids1.entries()) {
    if (guids2.has(k)) {
      assert.equal(guids2.get(k), prevGid, `M2 GlobalId churned for ${k}`);
    }
  }

  // MUTATION 3: Change floor count (+1 typical floor)
  const b3 = cloneDeep(b2);
  b3.version += 1;
  const tmplFloor = cloneDeep(b3.floors[Math.max(0, b3.floors.length - 1)]);
  const nextIdx = b3.floors.length;
  tmplFloor.id = `floor_added_${nextIdx}`;
  tmplFloor.level = nextIdx;
  tmplFloor.name = `Level ${nextIdx + 1}`;
  tmplFloor.rooms = tmplFloor.rooms.map(r => ({ ...r, id: `${r.id}_add`, floorId: tmplFloor.id }));
  tmplFloor.walls = tmplFloor.walls.map(w => ({ ...w, id: `${w.id}_add`, floorId: tmplFloor.id }));
  tmplFloor.doors = tmplFloor.doors.map(d => ({ ...d, id: `${d.id}_add`, floorId: tmplFloor.id, wallId: `${d.wallId}_add` }));
  tmplFloor.windows = tmplFloor.windows.map(w => ({ ...w, id: `${w.id}_add`, floorId: tmplFloor.id, wallId: `${w.wallId}_add` }));
  tmplFloor.columns = tmplFloor.columns.map(c => ({ ...c, id: `${c.id}_add`, floorId: tmplFloor.id }));
  tmplFloor.stairs = (tmplFloor.stairs || []).map(s => ({ ...s, id: `${s.id}_add`, floorId: tmplFloor.id }));
  b3.floors.push(tmplFloor);
  if (b3.site) b3.site.plannedFloorCount = b3.floors.length;

  const str3 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/structural/analyze`, token, 'POST', { building: b3 });
  assert.equal(str3.status, 200, 'M3 structural analyze failed');
  const bim3 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`, token, 'POST', {
    building: b3,
    codeRegime: 'NBC_2016',
    forceRebuild: true,
    rerouteClashes: true,
  });
  assert.equal(bim3.status, 200, 'M3 BIM rebuild failed');
  assertPhase1Goals(bim3.json, 'Mutation 3 (+1 Floor)');
  assert.notEqual(bim3.json.revisionId, bim2.json.revisionId, 'M3 must mint new revisionId');
  assert.equal(bim3.json.storeys.length, b3.floors.length, 'M3 storey count must match updated floor count');
  assert.equal(bim3.json.architectureGeometryHash, str3.json.architectureGeometryHash, 'M3 hash must match structural');

  const bbs3 = await apiText(`/api/projects/${encodeURIComponent(projectId)}/structural/bbs.csv`, token);
  assert.ok(bbs3.text.includes(bim3.json.revisionId), 'M3 bbs.csv must carry updated revisionId');
  const boq3 = await apiText(`/api/projects/${encodeURIComponent(projectId)}/bim/boq-5d.csv?codeRegime=NBC_2016`, token);
  assert.ok(boq3.text.includes(bim3.json.revisionId), 'M3 boq-5d.csv must carry updated revisionId');

  // Unchanged entities on existing floors 0..N-1 keep identical GlobalId
  const guids3 = stableEntityGuidMap(bim3.json);
  let preservedCount = 0;
  for (const [k, prevGid] of guids2.entries()) {
    if (guids3.has(k)) {
      assert.equal(guids3.get(k), prevGid, `M3 GlobalId churned for lower-floor entity ${k}`);
      preservedCount++;
    }
  }
  assert.ok(preservedCount >= 10, `Expected >= 10 preserved GlobalIds across +1 floor mutation, got ${preservedCount}`);

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        projectId,
        baselineRev: bimNbc2016.json.revisionId,
        m1Rev: bim1.json.revisionId,
        m2Rev: bim2.json.revisionId,
        m3Rev: bim3.json.revisionId,
        preservedLowerFloorGuids: preservedCount,
        finalScore: bim3.json.idsAudit.bimScore,
        finalHeadroomMm: bim3.json.minHeadroomMm,
        finalHardClashes: bim3.json.rerouteSummary.hardClashesAfter,
        flatSlopeGravityRuns: bim3.json.metrics.flatSlopeGravityRuns,
        fakeSyntheticSleeves: bim3.json.metrics.fakeSyntheticSleeves,
        hvElvMinSeparationMm: bim3.json.metrics.hvElvMinSeparationMm,
      },
      null,
      2,
    ),
  );
}

run().catch((err) => {
  console.error('[B1 Ripple] FAILED:', err);
  process.exit(1);
});
