import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalBuildingHash, createBuilding, type Building } from '@ai-floor-planner/core';
import type { ProjectRepository } from '../persistence/project-repository.js';
import { createDemoSession } from '../api/auth-routes.js';
import { createBimMepRoutes } from '../api/bim-mep-routes.js';
import { clearProjectBuildingRegistry, getProjectBuilding, registerProjectBuilding } from '../api/pascal-scene-routes.js';

const build = vi.hoisted(() => vi.fn(async ({ building }: { building: Building }) => ({
  revisionId: `REV-${building.version}`, architectureGeometryHash: 'geometry',
  ifcStepContent: 'IFC', buildingName: 'Coordination', bwicSleeves: [],
})));
vi.mock('@ai-floor-planner/bim-engine', async () => ({
  ...await import('../../../bim-engine/src/phase2-sidecar.js'),
  buildFederatedBimModel: build,
}));

function fixture() {
  const projectId = 'bim-revision-boundary';
  const initial = createBuilding({ projectId, name: 'Source', site: { plotWidth: 12000, plotDepth: 12000 } });
  const latest = { ...initial, version: 2 };
  const snapshot = vi.fn(async () => ({ building: latest, versionNumber: 2 }));
  const repository = { getProjectSnapshot: snapshot } as unknown as ProjectRepository;
  const handle = createBimMepRoutes();
  const token = createDemoSession().token;
  const invoke = async (action: string, data?: unknown) => {
    const request = { headers: { cookie: `argon_session=${token}` }, method: data ? 'POST' : 'GET' } as IncomingMessage;
    const response = { setHeader: vi.fn(), writeHead: vi.fn(), end: vi.fn() };
    const send = vi.fn();
    await handle(request, response as unknown as ServerResponse, new URL(`http://localhost/api/projects/${projectId}/bim/${action}`),
      async () => JSON.stringify(data), send, {}, repository);
    return { status: send.mock.calls[0]?.[1], json: send.mock.calls[0]?.[2], response };
  };
  return { initial, latest, projectId, snapshot, invoke };
}

afterEach(() => {
  clearProjectBuildingRegistry();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('BIM revision and native validation boundary', () => {
  it('prefers the saved version and rejects older, foreign and same-version altered posts', async () => {
    const { projectId, initial, latest, invoke } = fixture();
    registerProjectBuilding(projectId, initial);
    for (const building of [initial, { ...latest, name: 'unsaved' }, { ...latest, projectId: 'other' }]) {
      expect((await invoke('build', { building })).status).toBe(409);
    }
    expect(build).not.toHaveBeenCalled();
    const result = await invoke('build', {});
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({ revisionId: 'REV-2', sourceRevisionHash: canonicalBuildingHash(latest) });
    expect(getProjectBuilding(projectId)).toEqual(initial);
  });

  it('discards a build when a later save overtakes it and never caches that stale reroute', async () => {
    const { latest, invoke, snapshot } = fixture();
    snapshot.mockResolvedValueOnce({ building: latest, versionNumber: 2 })
      .mockResolvedValueOnce({ building: { ...latest, version: 3 }, versionNumber: 3 });
    const result = await invoke('auto-reroute', { building: latest });
    expect(result.status).toBe(409);
    expect(result.json.error.code).toBe('STALE_BIM_REVISION');
    const file = await invoke('export.ifc');
    expect(file.response.writeHead).toHaveBeenCalledWith(200, expect.anything());
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1]?.[0]).toMatchObject({ rerouteClashes: false });
  });

  it('keeps unverified rerouting proposals out of the export cache', async () => {
    const { latest, invoke } = fixture();
    const proposal = await invoke('auto-reroute', { building: latest });
    expect(proposal.status).toBe(200);
    expect(proposal.json).toMatchObject({ reviewOnly: true });
    await invoke('build', { building: latest });
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1]?.[0]).toMatchObject({ rerouteClashes: false });
  });

  it('does not reuse rerouted quantities with different structural preferences at the same grade', async () => {
    const { invoke } = fixture();
    await invoke('auto-reroute', { structuralInput: { steelGrade: 'Fe500' } });
    await invoke('build', { structuralInput: { steelGrade: 'Fe550' } });
    expect(build).toHaveBeenCalledTimes(2);
    expect(build.mock.calls[1]?.[0]).toMatchObject({ rerouteClashes: false, structuralEvaluation: undefined });
  });

  it.each(['ids-audit.json', 'ids-audit.json?format=xml', 'validate.json', 'cobie-2-4.xlsx'])(
    'returns 503 with a recovery hint when %s cannot reach the native service', async action => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
      const { invoke } = fixture();
      const result = await invoke(action);
      expect(result).toMatchObject({ status: 503, json: { error: {
        code: 'BIM_SERVICE_UNAVAILABLE', message: expect.stringContaining('STRUCTURAL_SOLVER_URL'),
      } } });
      expect(result.response.writeHead).not.toHaveBeenCalled();
    },
  );
});
