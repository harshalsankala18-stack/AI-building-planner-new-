import { expect, it, vi } from 'vitest';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleProjectListRoute } from '../api/project-routes';

it('reuses card summaries, invalidates changed or corrupt files, and removes deleted projects', async () => {
  const filename = 'summary-cache-regression.json';
  let files = [filename], version = 1;
  let raw = JSON.stringify({ projectId: 'summary-cache-regression', name: 'Original', floors: [] });
  vi.spyOn(fs, 'existsSync').mockReturnValue(true);
  vi.spyOn(fs.promises, 'readdir').mockImplementation(async () => files as never);
  vi.spyOn(fs.promises, 'stat').mockImplementation(async () => ({ mtimeMs: version, ctimeMs: version, size: raw.length }) as never);
  const read = vi.spyOn(fs.promises, 'readFile').mockImplementation(async () => raw as never);
  const list = async () => {
    let payload: {projects: {id: string; name: string}[]} | undefined;
    await handleProjectListRoute({method: 'GET'} as IncomingMessage, {} as ServerResponse,
      new URL('http://localhost/api/projects'), async () => '', (_res, status, json) => {
        expect(status).toBe(200); payload = json as typeof payload;
      }, {});
    return payload!.projects.find(p => p.id === 'summary-cache-regression');
  };
  try {
    expect((await list())?.name).toBe('Original');
    expect((await list())?.name).toBe('Original');
    expect(read).toHaveBeenCalledTimes(1);
    raw = raw.replace('Original', 'Updated'); version++;
    expect((await list())?.name).toBe('Updated');
    expect(read).toHaveBeenCalledTimes(2);
    raw = '{invalid'; version++;
    expect(await list()).toBeUndefined();
    files = [];
    expect(await list()).toBeUndefined();
  } finally { vi.restoreAllMocks(); }
});
