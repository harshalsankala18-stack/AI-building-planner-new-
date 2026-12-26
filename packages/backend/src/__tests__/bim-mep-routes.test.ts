import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { ColumnShape, createBuilding, createRoom, Direction, RoomType } from '@ai-floor-planner/core';
import { verifyIfcWithIfcLite } from '@ai-floor-planner/bim-engine';
import { createBimMepRoutes } from '../api/bim-mep-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';

function makeTower(projectId = 'proj-stage-r-http') {
  const b = createBuilding({
    projectId,
    name: 'OpenBIM Stage R Tower',
    site: { plotWidth: 20_000, plotDepth: 16_000, roadFacing: Direction.South },
    floors: [0, 1, 2].map(level => ({
      buildingId: projectId,
      level,
      floorHeight: 3200,
      name: level === 0 ? 'Ground Level' : `Level ${level + 1}`,
      floorUse: level === 0 ? 'STILT_PARKING' : 'RESIDENTIAL',
      boundary: { points: [{ x: 0, y: 0 }, { x: 14_000, y: 0 }, { x: 14_000, y: 11_000 }, { x: 0, y: 11_000 }] },
    })),
  });
  return {
    ...b,
    floors: b.floors.map(fl => ({
      ...fl,
      rooms: [
        { ...createRoom({ floorId: fl.id, type: RoomType.Living, name: 'Living Room', x: 0, y: 0, width: 7000, height: 5500 }) },
        { ...createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'Master Bedroom', x: 7000, y: 0, width: 7000, height: 5500 }) },
        { ...createRoom({ floorId: fl.id, type: RoomType.Kitchen, name: 'Kitchen', x: 0, y: 5500, width: 4500, height: 5500 }) },
        { ...createRoom({ floorId: fl.id, type: RoomType.Bathroom, name: 'Bath 1', x: 9500, y: 5500, width: 4500, height: 5500 }) },
        { ...createRoom({ floorId: fl.id, type: RoomType.Lift, name: 'Lift Core', x: 5500, y: 6000, width: 2200, height: 2200 }), architecturalRole: 'LIFT_SHAFT' as const },
      ],
      columns: [0, 7000, 14_000].flatMap((x, ix) =>
        [0, 11_000].map((y, iy) => ({
          id: `c_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 350,
          depth: 350,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Stage R OpenBIM IFC4 & 3D MEP backend routes', () => {
  const storage = {
    async putObject() {},
    async getObject() { return null; },
    async deleteObject() {},
    async exists() { return false; },
  } as unknown as ObjectStorageAdapter;
  const repository = { async getProjectSnapshot() { return null; } } as unknown as ProjectRepository;
  const bimRoute = createBimMepRoutes();

  let server: Server | undefined;
  let baseUrl = '';
  let token = '';
  const building = makeTower();

  beforeAll(async () => {
    registerProjectBuilding(building.projectId, building);
    token = createDemoSession().token;

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const readBody = (r: typeof req) =>
        new Promise<string>((resolve) => {
          const chunks: Buffer[] = [];
          r.on('data', c => chunks.push(c));
          r.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        });
      const send = (r: typeof res, status: number, json: unknown) => {
        const body = JSON.stringify(json);
        r.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
        r.end(body);
      };
      if (await bimRoute(req, res, url, readBody, send, {}, repository, storage)) return;
      send(res, 404, { error: 'Not found' });
    });

    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  });

  const authHeaders = () => ({ 'Content-Type': 'application/json', Cookie: `argon_session=${token}` });

  it('rejects unauthenticated requests cleanly with 401 SESSION_REQUIRED', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/build`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
  });

  it('executes full OpenBIM build -> auto-reroute -> IFC4 / BCFzip / 5D CSV / PDF (>25KB) -> import-ifc roundtrip', async () => {
    // 1. Initial Build
    const buildRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/build`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ currency: 'INR', useIfcOpenShell: true }),
    });
    expect(buildRes.status).toBe(200);
    const built = (await buildRes.json()) as {
      ifcVerification: { completeness: string; schema: string; entityCount: number };
      mep: { segments: unknown[]; equipment: unknown[] };
      boq5d: { subtotals: unknown[] };
      ifcByteLength: number;
    };
    expect(built.ifcVerification.completeness).toBe('complete');
    expect(built.ifcVerification.schema).toBe('IFC4');
    expect(built.mep.segments.length).toBeGreaterThan(15);
    expect(built.boq5d.subtotals).toHaveLength(6);
    expect(built.ifcByteLength).toBeGreaterThan(2000);

    // 2. 1-Click Auto-Reroute
    const rrRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/auto-reroute`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ currency: 'INR', useIfcOpenShell: true }),
    });
    expect(rrRes.status).toBe(200);
    const rerouted = (await rrRes.json()) as {
      clashes: Array<{ severity: string; pairKind: string; elementAId: string; elementBId: string; centerMm: number[] }>;
      rerouteSummary: { hardClashesAfter: number; minClearHeadroomMm: number };
      idsAudit: { bimScore: number; badgeColor: string };
    };
    expect(rerouted.clashes.filter(c => c.severity === 'HARD').map(c => `${c.pairKind}:${c.elementAId}->${c.elementBId}@${c.centerMm.join(',')}`)).toEqual([]);
    expect(rerouted.rerouteSummary.hardClashesAfter).toBe(0);
    expect(rerouted).toMatchObject({
      reviewOnly: false,
      metrics: { routingIntegrity: { lostConnectionIds: [], gravitySlopeDeficitIds: [] } },
    });
    expect(rerouted.rerouteSummary.minClearHeadroomMm).toBeGreaterThanOrEqual(2400);
    expect(rerouted.idsAudit.bimScore).toBeGreaterThanOrEqual(85);
    expect(rerouted.idsAudit.badgeColor).toBe('emerald');

    // 2b. Stage Y Persistence: subsequent POST /bim/build without forceRebuild preserves rerouted=true (0 hard clashes)
    const rebuildRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/build`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ building, currency: 'INR', rerouteClashes: false }),
    });
    expect(rebuildRes.status).toBe(200);
    const rebuiltAfterReroute = (await rebuildRes.json()) as {
      rerouteSummary: { hardClashesAfter: number };
      clashes: Array<{ severity: string }>;
    };
    expect(rebuiltAfterReroute.rerouteSummary.hardClashesAfter).toBe(0);
    expect(rebuiltAfterReroute.clashes.filter(c => c.severity === 'HARD')).toHaveLength(0);

    // 3. GET /export.ifc + verify with @ifc-lite/sdk/headless via bim-engine
    const ifcRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/export.ifc`, {
      headers: { Cookie: `argon_session=${token}` },
    });
    expect(ifcRes.status).toBe(200);
    const ifcText = await ifcRes.text();
    expect(ifcText.startsWith('ISO-10303-21;')).toBe(true);
    const verified = await verifyIfcWithIfcLite(ifcText, 3, {});
    expect(verified.verified).toBe(true);
    expect(verified.completeness).toBe('complete');

    // 4. GET /clashes.bcfzip
    const bcfRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/clashes.bcfzip`, {
      headers: { Cookie: `argon_session=${token}` },
    });
    expect(bcfRes.status).toBe(200);
    const bcfBuf = Buffer.from(await bcfRes.arrayBuffer());
    expect(bcfBuf.subarray(0, 2).toString('utf8')).toBe('PK');

    // 5. GET /boq-5d.csv
    const csvRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/boq-5d.csv`, {
      headers: { Cookie: `argon_session=${token}` },
    });
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    for (const disc of ['Architecture', 'Structure', 'Plumbing', 'Electrical', 'HVAC', 'Fire']) {
      expect(csvText).toContain(disc);
    }

    // 6. GET /report.pdf (> 25 KB)
    const pdfRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/report.pdf`, {
      headers: { Cookie: `argon_session=${token}` },
    });
    expect(pdfRes.status).toBe(200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBuf.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfBuf.length).toBeGreaterThan(25 * 1024);

    // 7. POST /import-ifc round-trip
    const impRes = await fetch(`${baseUrl}/api/projects/${building.projectId}/bim/import-ifc`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ fileName: 'exported.ifc', ifcText }),
    });
    expect(impRes.status).toBe(200);
    const imported = (await impRes.json()) as {
      schema: string;
      entityCount: number;
      storeys: string[];
      elements: unknown[];
    };
    expect(imported.schema).toBe('IFC4');
    expect(imported.entityCount).toBeGreaterThan(20);
    expect(imported.storeys.length).toBeGreaterThanOrEqual(3);
    expect(imported.elements.length).toBeGreaterThan(10);
  }, 15_000);
});
