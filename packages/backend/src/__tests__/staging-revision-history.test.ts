import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, it } from 'vitest';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { resolveServiceConfig } from '../env.js';
import { createProjectRepositoryFromEnv } from '../persistence/project-repository.js';
import { createBackendServer } from '../server.js';

// Explicit opt-in: this test creates and removes one synthetic project on staging.
it.runIf(process.env.RUN_STAGING_REVISIONS === '1')('preserves both snapshots and rejects a losing HTTP save on staging', async () => {
  expect(process.env.SUPABASE_URL).toBe('https://gmlzhawnucuvomqztpgz.supabase.co');
  const repository = createProjectRepositoryFromEnv();
  expect(repository.providerName).toBe('supabase');
  const server = createBackendServer({
    gemini: null, briefInterpreterKind: 'local-stub', config: resolveServiceConfig(), repository,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const id = 'proj_staging_test_' + randomUUID();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/projects/${id}`;
  const save = (x: number, base: number) => {
    const building = createMockCanonicalBuilding();
    const wall = building.floors[0]!.walls.find(w => w.id === 'wall-int-1')!;
    wall.startPoint = { ...wall.startPoint, x };
    wall.endPoint = { ...wall.endPoint, x };
    return fetch(url + '/canonical', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building: { ...building, projectId: id }, expectedBaseRevision: base, source: '2d_edit' }),
    });
  };
  try {
    expect((await save(10000, 0)).status).toBe(200);
    const sceneResponse = await fetch(url + '/pascal-scene');
    expect(sceneResponse.status).toBe(200);
    const { scene } = await sceneResponse.json();
    const changes = [10400, 10800];
    const responses = await Promise.all(changes.map(x => save(x, 1)));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409]);
    const loser = responses.find(r => r.status === 409)!;
    expect(await loser.json()).toMatchObject({ error: { code: 'REVISION_CONFLICT' }, currentRevision: 2 });
    const staleAutosave = await fetch(url + '/pascal-scene', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene, expectedBaseRevision: 1, saveMode: 'autosave' }),
    });
    expect(staleAutosave.status).toBe(409);
    expect(await staleAutosave.json()).toMatchObject({ error: { code: 'REVISION_CONFLICT' }, currentRevision: 2 });
    const history = await fetch(url + '/revisions');
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({
      headRevision: 2, revisions: [{ revision: 1, baseRevision: 0 }, { revision: 2, baseRevision: 1 }],
    });
    const reader = createProjectRepositoryFromEnv();
    for (const [index, x] of [10000, changes[responses.findIndex(r => r.status === 200)]].entries()) {
      const snap = await reader.getProjectSnapshot(id, index + 1);
      expect(snap?.building.floors[0]?.walls.find(w => w.id === 'wall-int-1')?.startPoint.x).toBe(x);
      const historical = await fetch(url + '/canonical?revision=' + (index + 1));
      expect(historical.status).toBe(200);
      expect(await historical.json()).toMatchObject({ revision: index + 1, building: snap!.building });
    }
    expect(await reader.getProjectSnapshot(id, 3)).toBeNull();
  } finally {
    await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    expect(await repository.deleteProject(id)).toBe(true);
  }
}, 60_000);
