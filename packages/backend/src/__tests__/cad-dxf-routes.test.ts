import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackendServer } from '../server.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { LocalDiskStorageAdapter } from '../storage/object-storage.js';
import { createDemoSession } from '../api/auth-routes.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

describe('authenticated floor CAD storage', () => {
  it('saves, reloads, recompiles, resets and rejects stale and malformed drawings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'floor-dxf-'));
    const projectId = 'cad-persistence-example';
    const building = { ...createMockCanonicalBuilding(), projectId };
    const repository = new LocalProjectRepository(dir);
    await repository.saveProjectSnapshot(projectId, { building });
    const server = createBackendServer({
      repository,
      storage: new LocalDiskStorageAdapter(join(dir, 'objects')),
      gemini: null,
    });
    try {
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const addr = server.address();
      if (!addr || typeof addr === 'string')
        throw new Error('Expected HTTP port');
      const url =
        'http://127.0.0.1:' +
        addr.port +
        '/api/projects/' +
        projectId +
        '/cad-dxf/' +
        building.floors[0]!.id;
      const headers = {
        Authorization: 'Bearer ' + createDemoSession().token,
        'Content-Type': 'application/json',
      };
      const stale = await fetch(url + '?expectedVersion=999', { headers });
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ error: { code: 'STALE_REVISION' } });
      const get = (suffix = '') =>
        fetch(url + suffix, { headers }).then((r) => r.json());
      const put = (dxfText: string, baseRevision: string) =>
        fetch(url, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ dxfText, baseRevision }),
        });
      expect((await fetch(url)).status).toBe(401);
      const first = await get();
      expect(first.source).toBe('generated-from-2d');
      expect((await put('broken', first.revision)).status).toBe(400);
      expect((await put(first.dxfText, 'old')).status).toBe(409);
      const edited = first.dxfText.replace(
        /(ENTITIES\r?\n)/,
        '$1  0\nLINE\n  8\nA-FURN\n 10\n100\n 20\n100\n 11\n200\n 21\n200\n',
      );
      const save = await put(edited, first.revision);
      expect(save.status).toBe(200);
      expect((await save.json()).entityCount).toBe(first.entityCount + 1);
      expect((await get()).dxfText).toBe(edited);
      expect((await get('?fresh=true')).dxfText).toBe(first.dxfText);
      expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(
        200,
      );
      expect((await get()).source).toBe('generated-from-2d');
      await put(edited, first.revision);
      await repository.saveProjectSnapshot(projectId, {
        building: { ...building, version: building.version + 1 },
        expectedBaseRevision: 1,
      });
      expect((await get()).source).toBe('generated-from-2d');
      expect((await put(edited, first.revision)).status).toBe(409);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
