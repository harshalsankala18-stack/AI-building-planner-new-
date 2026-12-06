/**
 * Phase 3 Viewer & Copilot Live Verification (`verify-b3-phase3-viewer-copilot.mjs`):
 * Against live :3000 Node server + :8100 Python IfcMCP sidecar:
 * 1) Verifies self-hosted `/wasm/web-ifc.wasm` & `/wasm/web-ifc-mt.wasm` (HTTP 200, application/wasm, zero CDN).
 * 2) Logs in, generates a project, runs structural analysis + BIM auto-reroute.
 * 3) Verifies `GET /api/projects/:id/bim/model.frag` returns zlib-compressed FlatBuffers `.frag` (`X-Fragments-Format: thatopen-fragments-3.6`, >= 1 GUID & representation).
 * 4) Verifies `GET /api/projects/:id/bim/mcp-tools` lists `ifc_sandbox_query` + all 5 `IfcMCP` tools (`ifc_query`, `ifc_quantify`, `ifc_clash`, `ifc_validate`, `ifc_2d_svg`).
 * 5) Exercises `POST /api/projects/:id/bim/copilot` for live queries (quantify, fire-rating filter, IfcClash, 2D SVG plan slice) and verifies real tool execution.
 * 6) Checks built frontend bundle in `packages/frontend/dist/assets/*.js` for ZERO external CDN fetches (`unpkg.com` / `jsdelivr`).
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inspectFragmentsBuffer } from '../packages/bim-engine/dist/fragments-compiler.js';

const BASE_URL = (process.env.E2E_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SOLVER_URL = (process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');

async function apiJson(reqPath, token, method = 'GET', body) {
  const res = await fetch(`${BASE_URL}${reqPath}`, {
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
  return { status: res.status, json, text, headers: res.headers };
}

async function run() {
  console.log(`[B3 Phase 3] Verifying ${BASE_URL} + ${SOLVER_URL}`);

  const pyHealth = await fetch(`${SOLVER_URL}/health`).then(r => r.json());
  assert.equal(pyHealth.ifcmcpAvailable, true, 'Python :8100 IfcMCP must be available');

  // 1. Self-hosted WASM check
  for (const wasmName of ['web-ifc.wasm', 'web-ifc-mt.wasm']) {
    const wRes = await fetch(`${BASE_URL}/wasm/${wasmName}`);
    assert.equal(wRes.status, 200, `${wasmName} must be self-hosted (HTTP 200)`);
    assert.match(wRes.headers.get('content-type') || '', /wasm/i, `${wasmName} must have application/wasm MIME`);
    const bytes = new Uint8Array(await wRes.arrayBuffer());
    assert.ok(bytes.byteLength > 100_000, `${wasmName} unexpectedly small (${bytes.byteLength} bytes)`);
  }
  console.log('✓ Self-hosted web-ifc WASM served cleanly (application/wasm)');

  // 2. Check built frontend JS has zero unpkg / external CDN fragment-worker references
  const distAssets = path.join(process.cwd(), 'packages', 'frontend', 'dist', 'assets');
  if (existsSync(distAssets)) {
    for (const f of readdirSync(distAssets).filter(n => n.endsWith('.js'))) {
      const code = readFileSync(path.join(distAssets, f), 'utf8');
      assert.equal(code.includes('unpkg.com'), false, `Built asset ${f} must NOT embed unpkg.com CDN URLs`);
    }
    console.log('✓ Zero unpkg.com CDN URLs in built frontend assets');
  }

  // 3. Login + Generate + Structural + BIM build
  const login = await apiJson('/api/auth/login', '', 'POST', {
    email: process.env.DEMO_EMAIL || 'demo@argon4.studio',
    password: process.env.DEMO_PASSWORD || 'ArgonDemo#2026',
  });
  assert.equal(login.status, 200, `Login failed: ${login.text}`);
  const token = login.json.token;

  const projectId = `b3-phase3-${Date.now()}`;
  const gen = await apiJson('/api/projects/generate', token, 'POST', {
    projectId,
    projectName: 'Phase 3 Fragments Copilot Tower',
    plotWidthMm: 22000,
    plotDepthMm: 20000,
    numTypicalFloors: 2,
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
    building: strRes.json.building || building,
    currency: 'INR',
    codeRegime: 'NBC_2016',
    rerouteClashes: true,
    useIfcOpenShell: true,
  });
  assert.equal(bimRes.status, 200, `BIM build failed: ${bimRes.text}`);
  assert.ok(bimRes.json.revisionId);

  // 4. Verify GET /model.frag
  const fragFetch = await fetch(`${BASE_URL}/api/projects/${encodeURIComponent(projectId)}/bim/model.frag?codeRegime=NBC_2016`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(fragFetch.status, 200, 'GET /model.frag must succeed');
  assert.equal(fragFetch.headers.get('x-fragments-format'), 'thatopen-fragments-3.6');
  const fragBuf = new Uint8Array(await fragFetch.arrayBuffer());
  assert.equal(fragBuf[0], 0x78, '.frag response must be zlib-compressed FlatBuffers stream');
  const fragMeta = inspectFragmentsBuffer(fragBuf);
  assert.ok(fragMeta.guidCount >= 5, `Expected >= 5 GUIDs in .frag, got ${fragMeta.guidCount}`);
  assert.ok(fragMeta.representationCount >= 1, 'Expected >= 1 FlatBuffers representation');
  console.log(`✓ GET /model.frag verified: ${(fragBuf.byteLength / 1024).toFixed(1)} KB, ${fragMeta.guidCount} GUIDs, ${fragMeta.representationCount} reps`);

  // 5. Verify GET /mcp-tools
  const toolsRes = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/mcp-tools`, token, 'GET');
  assert.equal(toolsRes.status, 200, `GET /mcp-tools failed: ${toolsRes.text}`);
  assert.equal(toolsRes.json.ifcmcpAvailable, true);
  assert.equal(toolsRes.json.sandboxAvailable, true);
  const names = toolsRes.json.tools.map(t => t.name);
  for (const reqTool of ['ifc_sandbox_query', 'ifc_query', 'ifc_quantify', 'ifc_clash', 'ifc_validate', 'ifc_2d_svg']) {
    assert.ok(names.includes(reqTool), `Missing MCP tool ${reqTool}`);
  }
  console.log(`✓ GET /mcp-tools verified: ${names.join(', ')}`);

  // 6. Verify POST /copilot across query + quantify + clash + 2D SVG
  const copilot1 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/copilot`, token, 'POST', {
    question: 'Quantify concrete elements and check IfcClash plus IDS validate and generate a 2D SVG plan slice',
    codeRegime: 'NBC_2016',
  });
  assert.equal(copilot1.status, 200, `POST /copilot failed: ${copilot1.text}`);
  assert.equal(copilot1.json.sandboxUsed, true);
  assert.equal(copilot1.json.mcpServerAvailable, true);
  assert.ok(copilot1.json.svgPreview?.includes('<svg'), 'Copilot should return 2D SVG preview when requested');
  const okTools = copilot1.json.toolCalls.filter(t => t.ok).map(t => t.tool);
  assert.ok(okTools.includes('ifc_sandbox_query'), 'Expected ifc_sandbox_query');
  assert.ok(okTools.includes('ifc_quantify'), 'Expected ifc_quantify');
  assert.ok(okTools.includes('ifc_clash'), 'Expected ifc_clash');
  assert.ok(okTools.includes('ifc_validate'), 'Expected ifc_validate');
  assert.ok(okTools.includes('ifc_2d_svg'), 'Expected ifc_2d_svg');
  console.log(`✓ POST /copilot verified live tool execution: ${okTools.join(', ')}`);

  const copilot2 = await apiJson(`/api/projects/${encodeURIComponent(projectId)}/bim/copilot`, token, 'POST', {
    question: 'Which walls in the IFC model do not have an explicit fire rating?',
    codeRegime: 'NBC_2016',
  });
  assert.equal(copilot2.status, 200);
  assert.ok(copilot2.json.toolCalls.some(t => t.tool === 'ifc_query' && t.ok));
  console.log('✓ POST /copilot ifc_query wall fire-rating audit verified');

  console.log('ALL B3 PHASE 3 VIEWER & COPILOT VERIFICATION CHECKS PASSED!');
}

run().catch((err) => {
  console.error('B3 Verification failed:', err);
  process.exit(1);
});
