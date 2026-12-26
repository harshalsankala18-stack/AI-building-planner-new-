
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { inflateSync } from 'node:zlib';
import { afterEach, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { structuralProjectReviewJson, type StructuralProject } from '@ai-floor-planner/core';
import { createBackendServer } from '../server.js';
import { createDemoSession } from '../api/auth-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { canonicalRevisionHash } from '../services/geometry-report.js';
import { structuralExportProjects } from './fixtures/structural-export-projects.js';

let server: Server | undefined;
let output: string | undefined;
afterEach(async () => {
  const current = server;
  if (current) await new Promise<void>(resolve => current.close(() => resolve()));
  if (output) rmSync(output, { recursive: true, force: true });
});

it('binds frame forces and a calculation PDF to the approved input, session, and canonical revision', async () => {
  const building = createMockCanonicalBuilding();
  registerProjectBuilding(building.projectId, building);
  const revision = canonicalRevisionHash(building);
  const fixture = structuralExportProjects()[0];
  const stamp = <T extends { sourceArchitecturalRevisionId: string }>(values: readonly T[]) =>
    values.map(item => ({ ...item, sourceArchitecturalRevisionId: revision }));
  const source = 'Synthetic software verification';
  // Exercise the same serialized review contract as production with a local
  // synthetic benchmark. The identity below is a test label.
  const project: StructuralProject = {
    ...fixture,
    architecturalBuildingId: building.id,
    sourceArchitecturalRevisionId: revision,
    levels: stamp(fixture.levels),
    nodes: stamp(fixture.nodes),
    columns: stamp(fixture.columns),
    beams: stamp(fixture.beams),
    materials: stamp(fixture.materials).map(item => ({ ...item, provenance: 'ENGINEER_INPUT' })),
    slabs: [],
    loadCases: [{
      id: 'DL', name: 'Applied benchmark forces', sourceArchitecturalRevisionId: revision,
      analysisType: 'LINEAR_STATIC', patternType: 'DEAD', selfWeightMultiplier: 0,
      nodalLoads: [{ nodeId: fixture.nodes.at(-1)!.id, forceN: [1000, 2000, -5000], momentNmm: [0, 0, 0] }],
    }],
    loadCombinations: [{
      id: 'LC1', name: 'Linear combination benchmark', sourceArchitecturalRevisionId: revision,
      method: 'LINEAR_ADDITIVE', terms: [{ loadCaseId: 'DL', factor: 1.5 }],
    }],
    reviewStatus: 'ENGINEER_APPROVED_FOR_ANALYSIS',
    engineeringInputs: {
      geometryReviewReference: source, materialReviewReference: source, supportReviewReference: source,
      deadLive: { occupancyCategories: ['Synthetic frame'], loadSourceReference: source, selfWeightReviewed: true },
      wind: { applicability: 'NOT_APPLICABLE', basisReference: source },
      seismic: { applicability: 'NOT_APPLICABLE', basisReference: source },
      foundation: { geotechnicalReportReference: source, supportAssumptions: 'Fixed synthetic supports', allowableBearingPressureKPa: 1 },
      standards: [{ standard: 'Analytical test', edition: '1', sourceReference: source }],
    },
    exportReview: { status: 'ENGINEER_REVIEWED', reviewerId: 'SOFTWARE-TEST-ONLY', reviewedAt: '2026-11-29T00:00:00Z' },
  };
  const reviewed: StructuralProject = {
    ...project, exportReview: {
      ...project.exportReview!, inputSha256: createHash('sha256').update(structuralProjectReviewJson(project)).digest('hex'),
    },
  };

  output = mkdtempSync(join(tmpdir(), 'vanto-structural-route-'));
  const current = createBackendServer({ gemini: null, repository: new LocalProjectRepository(output) });
  server = current;
  await new Promise<void>(resolve => current.listen(0, '127.0.0.1', resolve));
  const address = current.address();
  if (!address || typeof address === 'string') throw new Error('Expected an HTTP listener.');
  const endpoint = 'http://127.0.0.1:' + address.port + '/api/projects/' + building.projectId + '/structural/';
  const headers = { Authorization: 'Bearer ' + createDemoSession().token, 'Content-Type': 'application/json' };
  const run = (body: unknown) => fetch(endpoint + 'analyze', { method: 'POST', headers, body: JSON.stringify(body) });

  expect((await fetch(endpoint + 'report.pdf')).status).toBe(401);

  // Interactive Architectural Workbench mode: auto-derived 3D RCC frame + code checks
  const autoAnalyzed = await run({ seismicZone: 'III', concreteGrade: 'M30' });
  const autoResult = await autoAnalyzed.json();
  expect(autoAnalyzed.status, JSON.stringify(autoResult)).toBe(200);
  expect(autoResult.revision).toBe(revision);
  expect(autoResult.columnsAnalyzed).toBeGreaterThanOrEqual(20);
  expect(autoResult.beamsAnalyzed).toBeGreaterThanOrEqual(30);
  expect(autoResult.baseShearKn).toBeGreaterThan(0);
  expect(autoResult.maxDriftRatio).toBeGreaterThan(0);
  expect(autoResult.maxDcRatio).toBeGreaterThan(0);
  expect(autoResult.concreteM3).toBeGreaterThan(0);
  expect(autoResult.steelMt).toBeGreaterThan(0);
  expect(autoResult.stories.length).toBeGreaterThanOrEqual(1);
  expect(autoResult.footings.length).toBeGreaterThanOrEqual(4);
  expect(JSON.stringify(autoResult)).not.toMatch(/[\u4e00-\u9fff]|StructureClaw|PKPM|YJK/);

  // Auto-optimize sections endpoint
  const optimized = await fetch(endpoint + 'optimize', {
    method: 'POST',
    headers,
    body: JSON.stringify({ seismicZone: 'V', concreteGrade: 'M25', steelGrade: 'Fe415' }),
  });
  const optResult = await optimized.json();
  expect(optimized.status, JSON.stringify(optResult)).toBe(200);
  expect(typeof optResult.optimizedCount).toBe('number');
  expect(optResult.previousMaxDc).toBeGreaterThan(0);
  expect(optResult.maxDcRatio).toBeGreaterThan(0);

  // Uncached GET /report.pdf with a brand-new session token auto-runs workbench & streams multi-page English PDF
  const freshReport = await fetch(endpoint + 'report.pdf', {
    headers: { Authorization: 'Bearer ' + createDemoSession().token },
  });
  const freshBytes = Buffer.from(await freshReport.arrayBuffer());
  expect(freshReport.status, freshBytes.toString('utf8')).toBe(200);
  expect(freshBytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(freshBytes.length).toBeGreaterThan(15_000);
  // Inflate FlateDecode streams & verify all uncompressed PDF text is 100% English & white-labeled
  const rawPdf = freshBytes.toString('latin1');
  let searchableText = rawPdf.replace(/stream[\r\n]+[\s\S]*?[\r\n]+endstream/g, '');
  for (const mStream of rawPdf.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      searchableText += '\n' + inflateSync(Buffer.from(mStream[1]!, 'latin1')).toString('utf8');
    } catch { /* non-zlib binary stream (e.g. PNG XObject) */ }
  }
  expect(searchableText).not.toMatch(/[\u4e00-\u9fff]|StructureClaw|PKPM|YJK/);

  // Explicit reviewed structuralProject JSON mode remains intact
  const solved = await run({ structuralProject: reviewed, solverBackend: 'builtin-fea' });
  const result = await solved.json();
  expect(solved.status, JSON.stringify(result)).toBe(200);
  expect(result).toMatchObject({ backend: 'builtin-fea', revision, columnsAnalyzed: 4, beamsAnalyzed: 4, designStatus: 'NOT_VERIFIED' });
  expect(result.cases[0].normalizedFreeResidual).toBeLessThan(1e-8);
  expect(result.cases[1].members[0].startForces[1]).toBeCloseTo(result.cases[0].members[0].startForces[1] * 1.5, 7);
  expect(JSON.stringify(result)).not.toMatch(/[\u4e00-\u9fff]|StructureClaw|PKPM|YJK/);

  const query = new URLSearchParams({ case: 'DL', member: reviewed.beams[0]!.id });
  const diagram = await fetch(endpoint + 'member-diagram?' + query, { headers });
  expect(diagram.status).toBe(200);
  const response = await diagram.json();
  expect(response).toMatchObject({ basis: 'ELASTIC_NODAL_LOAD_CASE', plane: 'LOCAL_XZ' });
  expect(response.points).toHaveLength(11);
  expect(response.points[0].stationM).toBe(0);
  const report = await fetch(endpoint + 'report.pdf', { headers });
  const bytes = Buffer.from(await report.arrayBuffer());
  expect(report.status).toBe(200);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.toString('latin1')).not.toMatch(/StructureClaw|PKPM|YJK/);
  console.log('Workbench PDF bytes = ' + freshBytes.length + ', Synthetic frame report bytes = ' + bytes.length);
}, 15000);

