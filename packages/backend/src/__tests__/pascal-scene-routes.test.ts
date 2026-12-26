import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBackendServer } from '../server.js';
import { resolveServiceConfig } from '../env.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

describe('Pascal Scene HTTP Routes', () => {
  let server: Server;
  let baseUrl = '';
  let tempDir: string;
  let repository: LocalProjectRepository;
  const testProjectId = 'test-proj-phase2-http';

  beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pascal-routes-test-'));
    repository = new LocalProjectRepository(tempDir);
    const config = resolveServiceConfig();
    server = createBackendServer({ gemini: null, briefInterpreterKind: 'local-stub', config, repository });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('GET /api/projects/:projectId/pascal-scene returns 404 when project has not been seeded yet', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`);
    expect(res.status).toBe(404);
  });

  it('PUT /canonical seeds project and GET /pascal-scene generates scene without saved override', async () => {
    const canonical = createMockCanonicalBuilding();
    const putCanonical = await fetch(`${baseUrl}/api/projects/${testProjectId}/canonical`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: { ...canonical, projectId: testProjectId }, expectedBaseRevision: 0 }),
    });
    expect(putCanonical.status).toBe(200);

    // Clear saved scene so GET compiles fresh from canonical snapshot
    await repository.deletePascalScene(testProjectId);

    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`);
    expect(res.status).toBe(200);

    const data = (await res.json()) as any;
    expect(data.source).toBe('generated');
    expect(data.scene).toBeDefined();
    expect(Array.isArray(data.scene.rootNodeIds)).toBe(true);
    expect(data.scene.rootNodeIds.length).toBeGreaterThan(0);

    const rootId = data.scene.rootNodeIds[0];
    const rootNode = data.scene.nodes[rootId];
    expect(rootNode).toBeDefined();
    expect(rootNode.type).toBe('site');
    expect(Array.isArray(data.warnings)).toBe(true);
  });

  it('PUT /api/projects/:projectId/pascal-scene saves scene settings without altering canonical geometry and reloads via GET', async () => {
    const currentSceneRes = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`);
    const currentSceneData = (await currentSceneRes.json()) as any;
    const customScene = structuredClone(currentSceneData.scene);
    const customPayload = {
      scene: customScene,
      expectedBaseRevision: currentSceneData.revision,
      saveMode: 'scene_settings',
      sceneSettings: { lightingPreset: 'golden', wallMode: 'up' },
    };

    const putRes = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(customPayload),
    });
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as any;
    expect(putData.success).toBe(true);
    expect(putData.source).toBe('saved');
    expect(putData.kind).toBe('scene_settings');
    expect(putData.revision).toBe(currentSceneData.revision);
    expect(putData.sceneBaseRevision).toBe(currentSceneData.revision);

    const getRes = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`);
    expect(getRes.status).toBe(200);
    const getData = (await getRes.json()) as any;
    expect(getData.source).toBe('saved');
    expect(getData.sceneSettings?.lightingPreset).toBe('golden');
  });

  it('POST /api/projects/:projectId/pascal-scene/reset clears saved scene and regenerates', async () => {
    const resetRes = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedBaseRevision: 1 }),
    });
    expect(resetRes.status).toBe(200);
    const resetData = (await resetRes.json()) as any;
    expect(resetData.source).toBe('generated');
    expect(resetData.scene).toBeDefined();

    const getRes = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`);
    const getData = (await getRes.json()) as any;
    expect(getData.source).toBe('generated');
  });

  it('PUT returns 400 for invalid payload', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${testProjectId}/pascal-scene`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invalid: true }),
    });
    expect(res.status).toBe(400);
    const data = (await res.json()) as any;
    expect(data.error?.code).toBe('INVALID_PAYLOAD');
  });
});
