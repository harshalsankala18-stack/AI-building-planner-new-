import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackendServer } from '../server.js';
import { resolveServiceConfig } from '../env.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

describe('AI Edit HTTP Routes (Phase 4 2D & 3D AI Editing)', () => {
  let server: Server;
  let baseUrl = '';
  let tempDir = '';
  let repository: LocalProjectRepository;
  const testProjectId = 'test-proj-ai-edit-phase4';
  const canonicalBuilding = createMockCanonicalBuilding();

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-edit-routes-test-'));
    repository = new LocalProjectRepository(tempDir);
    const config = resolveServiceConfig();
    server = createBackendServer({ gemini: null, briefInterpreterKind: 'local-stub', config, repository });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (tempDir) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('POST /api/projects/:projectId/ai-edit/2d executes 2D edit and returns updated DSL and SVG', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/ai-edit/2d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        building: canonicalBuilding,
        floorId: 'floor-0',
        prompt: 'Enlarge the living room and add a study nook',
        lockedRoomIds: [],
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.status).toBe('applied');
    expect(data.dslSource).toContain('Study Nook');
    expect(data.svg).toContain('<svg');
    expect(data.attempts).toBe(1);
    const saved = await repository.getProjectSnapshot(testProjectId);
    expect(saved?.versionNumber).toBe(1);
    expect(saved?.building.floors[0]?.rooms.some(r => r.name === 'Study Nook')).toBe(true);
    expect(data.building).toEqual(saved?.building);
    expect(data.revision).toBe(saved?.versionNumber);
    expect(data.canonicalHash).toBe(saved?.canonicalHash);
    expect(data.sceneBaseRevision).toBe(data.revision);
    expect((await repository.getPascalScene(testProjectId))?.scene).toEqual(data.pascalScene);
  });

  it('POST /api/projects/:projectId/ai-edit/2d enforces room locks and self-heals', async () => {
    const floor = canonicalBuilding.floors[0]!;
    const livingRoom = floor.rooms.find((r) => r.type === 'living') || floor.rooms[0]!;

    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}-locked/ai-edit/2d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        building: canonicalBuilding,
        floorId: floor.id,
        prompt: 'Enlarge the living room and add a study nook',
        lockedRoomIds: [livingRoom.id],
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.status).toBe('applied');
    expect(data.attempts).toBeGreaterThanOrEqual(2); // Self-healed after lock check
    expect(data.lockReport?.lock?.ok).toBe(true);
    expect(data.building.floors[0].rooms.find((r: { id: string }) => r.id === livingRoom.id).width).toBe(livingRoom.width);
  });

  it('keeps a saved revision intact on preview, rejection, stale base and failed persistence', async () => {
    const id = testProjectId + '-revision';
    const edit = (options: Record<string, unknown>) => fetch(`${baseUrl}/api/projects/${id}/ai-edit/2d`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: canonicalBuilding, floorId: 'floor-0', prompt: 'Enlarge the living room', ...options }),
    });
    expect((await edit({})).status).toBe(200);
    const head = await repository.getProjectSnapshot(id);
    expect(head?.versionNumber).toBe(1);
    const preview = await edit({ previewOnly: true });
    expect(await preview.json()).toMatchObject({ status: 'applied' });
    expect((await edit({})).status).toBe(409);
    expect((await edit({ expectedBaseRevision: 0 })).status).toBe(409);
    expect((await edit({ expectedBaseRevision: 1, floorId: 'absent' })).status).toBe(404);
    const lockedRoomIds = canonicalBuilding.floors[0]!.rooms.map(r => r.id);
    const rejected = await edit({ expectedBaseRevision: 1, lockedRoomIds, maxRetries: 1 });
    expect(await rejected.json()).toMatchObject({ status: 'rejected' });
    const failure = vi.spyOn(repository, 'commitProjectRevision').mockRejectedValueOnce(new Error('write failed'));
    try {
      expect((await edit({ expectedBaseRevision: 1 })).status).toBe(500);
      expect(failure).toHaveBeenCalledOnce();
    } finally {
      failure.mockRestore();
    }
    const after = await repository.getProjectSnapshot(id);
    expect(after?.versionNumber).toBe(head?.versionNumber);
    expect(after?.canonicalHash).toBe(head?.canonicalHash);
  });

  it('POST /api/projects/:projectId/ai-edit/3d furnishes room and persists 3D scene', async () => {
    const testProjectId = 'test-proj-ai-edit-3d';
    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/ai-edit/3d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: 'Furnish the living room with a sofa and dining table',
      }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as any;
    expect(data.status).toBe('applied');
    expect(data.appliedOperations.length).toBeGreaterThanOrEqual(2);
    expect(data.scene).toBeDefined();

    // Verify item nodes in returned scene
    const items = Object.values(data.scene.nodes).filter((n: any) => n.type === 'item');
    expect(items.length).toBeGreaterThanOrEqual(2);

    // Verify scene file was persisted to disk inside the isolated repository
    const sceneFile = path.join(tempDir, 'pascal-scenes', `${testProjectId}.json`);
    expect(fs.existsSync(sceneFile)).toBe(true);
    const saved = JSON.parse(fs.readFileSync(sceneFile, 'utf8'));
    expect(saved.projectId).toBe(testProjectId);
    expect(saved.lastModifiedBy).toBe('ai-editor');
    const persisted = await repository.getPascalScene(testProjectId);
    expect(persisted?.scene).toBeDefined();
  });

  it.each(['2d', '3d'])('accepts a normal large %s payload and still validates its prompt', async (dimension) => {
    const response = await fetch(`${baseUrl}/api/projects/${testProjectId}/ai-edit/${dimension}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: canonicalBuilding, notes: 'x'.repeat(1024 * 1024) }),
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/prompt/i);
  });

  it('returns 400 when prompt is missing', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/ai-edit/2d`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as any;
    expect(data.error?.code).toBe('MISSING_PROMPT');
  });
});
