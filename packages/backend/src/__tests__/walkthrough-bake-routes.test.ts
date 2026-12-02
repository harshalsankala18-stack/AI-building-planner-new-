import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { createBuilding, createRoom, Direction, RoomType } from '@ai-floor-planner/core';
import { createWalkthroughBakeRoutes } from '../api/walkthrough-bake-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';

function makeSampleBuilding(projectId = 'proj-stage-w2-bake') {
  const b = createBuilding({
    projectId,
    name: 'Stage W2 Walkthrough Villa',
    site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
    floors: [
      {
        buildingId: projectId,
        level: 0,
        floorHeight: 3000,
        name: 'Ground Floor',
        floorUse: 'RESIDENTIAL',
        boundary: {
          points: [
            { x: 0, y: 0 },
            { x: 12_000, y: 0 },
            { x: 12_000, y: 10_000 },
            { x: 0, y: 10_000 },
          ],
        },
      },
    ],
  });
  return {
    ...b,
    floors: b.floors.map((fl) => ({
      ...fl,
      rooms: [
        createRoom({ floorId: fl.id, type: RoomType.Living, name: 'Living Room', x: 0, y: 0, width: 6500, height: 5500 }),
        createRoom({ floorId: fl.id, type: RoomType.Kitchen, name: 'Open Kitchen', x: 6500, y: 0, width: 5500, height: 5500 }),
      ],
    })),
  };
}

describe('Stage W2 Walkthrough Blender Cycles / Real-Time GI Bake Routes', () => {
  const repository = { async getProjectSnapshot() { return null; } } as unknown as ProjectRepository;
  const routeHandler = createWalkthroughBakeRoutes({
    probeBlender: () => ({ installed: false, version: null }),
  });

  let server: Server | undefined;
  let baseUrl = '';
  let token = '';
  const building = makeSampleBuilding();

  beforeAll(async () => {
    registerProjectBuilding(building.projectId, building);
    token = createDemoSession().token;

    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const readBody = (r: typeof req) =>
        new Promise<string>((resolve) => {
          const chunks: Buffer[] = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        });
      const sendJson = (r: typeof res, status: number, payload: unknown) => {
        r.writeHead(status, { 'Content-Type': 'application/json' });
        r.end(JSON.stringify(payload));
      };
      if (await routeHandler(req, res, url, readBody, sendJson, {}, repository)) {
        return;
      }
      sendJson(res, 404, { error: 'Not found' });
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });

  it('returns baker status cleanly on GET /api/walkthrough/baker-status', async () => {
    const res = await fetch(`${baseUrl}/api/walkthrough/baker-status`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.blenderInstalled).toBe(false);
    expect(body.mode).toBe('realtime-gi-studio');
    expect(body.engine).toBe('cycles');
  });

  it('rejects unauthenticated POST /api/projects/:id/walkthrough/bake-hq with 401', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${building.projectId}/walkthrough/bake-hq`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ samples: 64 }),
    });
    expect(res.status).toBe(401);
  });

  it('returns 404 when project building is not found', async () => {
    const res = await fetch(`${baseUrl}/api/projects/non-existent-project/walkthrough/bake-hq`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ samples: 64 }),
    });
    expect(res.status).toBe(404);
  });

  it('activates realtime-gi-studio fallback gracefully (HTTP 200) when Blender is absent', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${building.projectId}/walkthrough/bake-hq`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ samples: 64 }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.status).toBe('fallback');
    expect(body.mode).toBe('realtime-gi-studio');
    expect(body.ultraGiEnabled).toBe(true);
    expect(body.projectId).toBe(building.projectId);
  });
});
