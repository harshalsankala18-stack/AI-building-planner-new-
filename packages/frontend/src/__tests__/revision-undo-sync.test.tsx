// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateWallGeometryCommand, canonicalGeometryHash } from '@ai-floor-planner/core';
import { StudioTopBar } from '../components/argon/StudioTopBar';
import { PascalStudioFrame } from '../components/model-3d/PascalStudioFrame';
import { ProjectHubPage } from '../pages/ProjectHubPage';
import { useEditorStore } from '../stores/editor-store';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  createCanonical30x50_2BHK,
  hydrateProjectStorage,
  projectStorage,
} from '../services/storage';
import { projectStore, setIdbFactoryForTests } from '../services/durable-project-store';
import { FakeIdb } from './helpers/fake-indexeddb';

function installIsolatedLocalStorage(): Record<string, string> {
  const store: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
    key: (i: number) => Object.keys(store)[i] ?? null,
    length: 0,
  } as unknown as Storage;
  Object.defineProperty(globalThis.localStorage, 'length', {
    get: () => Object.keys(store).length,
    configurable: true,
  });
  return store;
}

describe('Phase 2 Frontend Revision, Undo/Redo, & Truthful Status', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    installIsolatedLocalStorage();
    projectStore.reset();
    setIdbFactoryForTests(new FakeIdb());
    await hydrateProjectStorage();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setIdbFactoryForTests(undefined);
    projectStore.reset();
  });

  it('preserves genuine 0/100 and displays Unassessed instead of fabricated 94/100 in ProjectHubPage', async () => {
    const bZero = createCanonical30x50_2BHK('Zero Score Villa', 'proj_zero_hub');
    (bZero.metadata as any).complianceReport.score = 0;

    const bNone = createCanonical30x50_2BHK('Unassessed Villa', 'proj_none_hub');
    delete (bNone.metadata as any).complianceReport;

    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: 'proj_zero_hub',
      name: 'Zero Score Villa',
      createdAt: bZero.createdAt,
      updatedAt: '2026-09-02T00:00:00.000Z',
      building: bZero,
    }).durable;
    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: 'proj_none_hub',
      name: 'Unassessed Villa',
      createdAt: bNone.createdAt,
      updatedAt: '2026-09-01T00:00:00.000Z',
      building: bNone,
    }).durable;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/projects') {
          return {
            ok: true,
            json: async () => ({
              projects: [
                { id: 'proj_zero_hub', name: 'Zero Score Villa', updatedAt: '2026-09-02T00:00:00.000Z', complianceScore: 0, status: 'CONCEPT', category: 'residential', roomCount: 6, floorCount: 1, plotWidth: 9144, plotDepth: 15240, flatCount: 1 },
                { id: 'proj_none_hub', name: 'Unassessed Villa', updatedAt: '2026-09-01T00:00:00.000Z', complianceScore: null, status: 'CONCEPT', category: 'residential', roomCount: 6, floorCount: 1, plotWidth: 9144, plotDepth: 15240, flatCount: 1 },
              ],
            }),
          } as Response;
        }
        if (url === '/api/health/capabilities') {
          return {
            ok: true,
            json: async () => ({
              status: 'ok',
              storageProvider: 'local',
              databaseProvider: 'local',
              queueMode: 'in-process',
              workerRole: 'all',
              capabilities: {
                windowsCadRunner: 'unavailable',
                etabsRunner: 'unavailable',
                blenderRunner: 'unavailable',
                linuxAiWorker: 'ready',
              },
            }),
          } as Response;
        }
        return { ok: true, json: async () => ({}) } as Response;
      }),
    );

    await act(async () => {
      root.render(<ProjectHubPage onOpenProject={vi.fn()} onNewProject={vi.fn()} onSignOut={vi.fn()} />);
    });
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });

    const zeroCard = host.querySelector('[data-testid="project-card-proj_zero_hub"]');
    const noneCard = host.querySelector('[data-testid="project-card-proj_none_hub"]');
    expect(zeroCard?.textContent).toContain('0/100');
    expect(zeroCard?.textContent).not.toContain('94/100');
    expect(noneCard?.textContent).not.toContain('94/100');
    expect(noneCard?.textContent).toContain('Unassessed');
  });

  it('keeps prior 2D undo commands when applying a 3D callback change and preserves room locks across undo/redo', async () => {
    const b1 = createCanonical30x50_2BHK('Undo Chain', 'proj_undo_chain');
    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: b1.projectId,
      name: b1.name,
      createdAt: b1.createdAt,
      updatedAt: b1.updatedAt,
      building: b1,
    }).durable;
    projectStorage.setActiveProjectId(b1.projectId);

    let api: ReturnType<typeof useEditorStore> | null = null;
    function Harness() {
      api = useEditorStore();
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    const unrelatedRoomId = api!.building.floors[0]!.rooms[1]!.id;
    act(() => {
      api!.setRoomLocks([unrelatedRoomId], true);
    });
    expect(api!.generationControl.lockedEntityIds).toContain(unrelatedRoomId);

    // 1. Apply 2D edit B through store
    const buildingB: any = JSON.parse(JSON.stringify(api!.building));
    buildingB.floors[0]!.walls[0]!.startPoint.x += 400;
    buildingB.version = (api!.building.version ?? 1) + 1;
    act(() => {
      api!.applyRefinement(buildingB, '2D wall edit B');
    });
    expect(api!.canUndo).toBe(true);

    // 2. Apply external 3D callback C (must NOT wipe earlier 2D command history!)
    const buildingC: any = JSON.parse(JSON.stringify(api!.building));
    buildingC.floors[0]!.walls[0]!.startPoint.x += 300;
    buildingC.version = (api!.building.version ?? 1) + 1;
    act(() => {
      // Simulate what ArgonStudioShell should invoke on 3D update
      api!.applyExternalBuildingChange(buildingC, { source: '3d_edit', description: '3D wall edit' });
    });

    // Undo 3D -> should return to B, NOT empty history!
    act(() => {
      api!.undo();
    });
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(buildingB.floors[0]!.walls[0]!.startPoint.x);
    expect(api!.generationControl.lockedEntityIds).toContain(unrelatedRoomId);

    // Undo 2D -> should return to A!
    act(() => {
      api!.undo();
    });
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(b1.floors[0]!.walls[0]!.startPoint.x);
    expect(api!.generationControl.lockedEntityIds).toContain(unrelatedRoomId);

    // Redo twice -> B then C
    act(() => {
      api!.redo();
    });
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(buildingB.floors[0]!.walls[0]!.startPoint.x);
    act(() => {
      api!.redo();
    });
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(buildingC.floors[0]!.walls[0]!.startPoint.x);
  });

  it('StudioTopBar displays genuine 0/100 and Unassessed when complianceScore is null', async () => {
    await act(async () => {
      root.render(
        <StudioTopBar
          projectName="Truthful Score"
          projectId="proj_truth"
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={null as any}
          onRefresh={vi.fn()}
          onOpenCommandPalette={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenSettings={vi.fn()}
          user={null}
          onSignOut={vi.fn()}
        />,
      );
    });
    const pill = host.querySelector('[data-testid="topbar-compliance-pill"]');
    expect(pill?.textContent).toContain('Unassessed');
    expect(pill?.textContent).not.toContain('75/100');
    expect(pill?.textContent).not.toContain('94/100');

    // Also test 0/100 and Stale + sync status labels
    await act(async () => {
      root.render(
        <StudioTopBar
          projectName="Stale Zero"
          projectId="proj_truth"
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={0}
          complianceStatus="STALE"
          syncStatus="local_draft"
          serverRevision={3}
          onRefresh={vi.fn()}
          onOpenCommandPalette={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenSettings={vi.fn()}
          user={null}
          onSignOut={vi.fn()}
        />,
      );
    });
    const stalePill = host.querySelector('[data-testid="topbar-compliance-pill"]');
    const syncPill = host.querySelector('[data-testid="topbar-sync-status"]');
    expect(stalePill?.textContent).toContain('0/100');
    expect(stalePill?.textContent).toContain('Stale');
    expect(syncPill?.textContent).toContain('Local Draft');
  });

  it('UpdateWallGeometryCommand moves wall + hosted doors cleanly, undoes back, commits as D, and clears history on project switch', async () => {
    const b1 = createCanonical30x50_2BHK('Project Alpha', 'proj_alpha_seq');
    const b2 = createCanonical30x50_2BHK('Project Beta', 'proj_beta_seq');
    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: b1.projectId,
      name: b1.name,
      createdAt: b1.createdAt,
      updatedAt: b1.updatedAt,
      building: b1,
      serverRevision: 1,
      serverCanonicalHash: canonicalGeometryHash(b1),
      syncState: 'synced',
    }).durable;
    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: b2.projectId,
      name: b2.name,
      createdAt: b2.createdAt,
      updatedAt: b2.updatedAt,
      building: b2,
      serverRevision: 1,
      serverCanonicalHash: canonicalGeometryHash(b2),
      syncState: 'synced',
    }).durable;
    projectStorage.setActiveProjectId(b1.projectId);

    const commits: any[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        commits.push(body);
        const rev = (body.expectedBaseRevision ?? 1) + 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            revision: rev,
            canonicalHash: canonicalGeometryHash(body.building),
            building: { ...body.building, version: rev },
          }),
        } as Response;
      }),
    );

    let api: ReturnType<typeof useEditorStore> | null = null;
    function Harness() {
      api = useEditorStore();
      return null;
    }

    await act(async () => {
      root.render(<Harness />);
    });

    const wallWithDoor = api!.building.floors[0]!.walls.find(w =>
      api!.building.floors[0]!.doors.some(d => d.wallId === w.id),
    ) ?? api!.building.floors[0]!.walls[0]!;
    const hostedDoor = api!.building.floors[0]!.doors.find(d => d.wallId === wallWithDoor.id);
    const origWallX = wallWithDoor.startPoint.x;
    const origDoorX = hostedDoor?.position.x;

    // 2D edit B via UpdateWallGeometryCommand
    act(() => {
      api!.executeCommand(
        new UpdateWallGeometryCommand(wallWithDoor.id, {
          startPoint: { x: wallWithDoor.startPoint.x + 250, y: wallWithDoor.startPoint.y },
          endPoint: { x: wallWithDoor.endPoint.x + 250, y: wallWithDoor.endPoint.y },
        }),
      );
    });
    expect(api!.syncState).toBe('local_draft');
    const updatedWallB = api!.building.floors[0]!.walls.find(w => w.id === wallWithDoor.id)!;
    expect(updatedWallB.startPoint.x).toBe(origWallX + 250);
    if (hostedDoor && origDoorX !== undefined) {
      const movedDoor = api!.building.floors[0]!.doors.find(d => d.id === hostedDoor.id)!;
      expect(movedDoor.position.x).toBe(origDoorX + 250);
    }

    // 3D external update C (syncState synced -> rev 3)
    const buildingC: any = JSON.parse(JSON.stringify(api!.building));
    const wallC: any = buildingC.floors[0]!.walls.find((w: any) => w.id === wallWithDoor.id)!;
    wallC.startPoint.x += 150;
    wallC.endPoint.x += 150;
    act(() => {
      api!.applyExternalBuildingChange(buildingC, {
        source: '3d',
        description: '3D Pascal move',
        serverRevision: 3,
        canonicalHash: canonicalGeometryHash(buildingC),
        syncState: 'synced',
      });
    });
    expect(api!.syncState).toBe('synced');
    expect(api!.serverRevision).toBe(3);

    // Undo 3D -> Undo 2D -> Redo 2D -> Redo 3D -> Undo 3D (back to B, now local_draft relative to rev 3)
    act(() => {
      api!.undo();
    });
    expect(api!.syncState).toBe('local_draft');
    act(() => {
      api!.undo();
    });
    expect(api!.building.floors[0]!.walls.find(w => w.id === wallWithDoor.id)!.startPoint.x).toBe(origWallX);
    act(() => {
      api!.redo();
    });
    act(() => {
      api!.redo();
    });
    act(() => {
      api!.undo();
    });
    expect(api!.building.floors[0]!.walls.find(w => w.id === wallWithDoor.id)!.startPoint.x).toBe(origWallX + 250);

    // Commit undone state as revision D (4)
    await act(async () => {
      const res = await api!.commitToServer({ source: 'manual_save' });
      expect(res.ok).toBe(true);
      expect(res.revision).toBe(4);
    });
    expect(api!.syncState).toBe('synced');
    expect(api!.serverRevision).toBe(4);
    expect(api!.building.version).toBe(4);
    expect(api!.canUndo).toBe(true);
    expect(projectStorage.load(b1.projectId)?.building.version).toBe(4);
    expect(commits.at(-1)?.expectedBaseRevision).toBe(3);

    // Switching projects MUST clear command history so Alpha commands never apply to Beta
    act(() => {
      api!.loadProject(b2.projectId);
    });
    expect(api!.projectId).toBe(b2.projectId);
    expect(api!.canUndo).toBe(false);
    expect(api!.canRedo).toBe(false);
  });

  it('adopts same-geometry revisions and preserves edits made during a save', async () => {
    let api: ReturnType<typeof useEditorStore> | null = null;
    function Harness() {
      api = useEditorStore();
      return null;
    }
    await act(async () => { root.render(<Harness />); });
    const saved = { ...api!.building, version: 8 };
    act(() => {
      api!.applyExternalBuildingChange(saved, { serverRevision: 8, syncState: 'synced' });
    });
    expect(api!.building.version).toBe(8);
    expect(api!.canUndo).toBe(false);
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { finish = resolve; })));
    let request!: ReturnType<NonNullable<ReturnType<typeof useEditorStore>['commitToServer']>>;
    act(() => { request = api!.commitToServer(); });
    const wall = saved.floors[0]!.walls[0]!;
    act(() => {
      api!.executeCommand(new UpdateWallGeometryCommand(wall.id, {
        startPoint: { ...wall.startPoint, x: wall.startPoint.x + 10 },
        endPoint: { ...wall.endPoint, x: wall.endPoint.x + 10 },
      }));
    });
    const edited = api!.building;
    await act(async () => {
      finish({ ok: true, status: 200, json: async () => ({
        building: { ...saved, version: 9 }, revision: 9,
      }) } as Response);
      expect((await request).ok).toBe(true);
    });
    expect(api!.building).toBe(edited);
    expect(api!.syncState).toBe('local_draft');
    expect(api!.serverRevision).toBe(9);
    expect(projectStorage.load(saved.projectId)?.building.floors[0]!.walls[0]!.startPoint.x).toBe(wall.startPoint.x + 10);
  });

  it('retains draft and identical idempotencyKey across lost-response failure and offline 409 conflict', async () => {
    const b1 = createCanonical30x50_2BHK('Retry & Conflict', 'proj_retry_conflict');
    await projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: b1.projectId,
      name: b1.name,
      createdAt: b1.createdAt,
      updatedAt: b1.updatedAt,
      building: b1,
      serverRevision: 1,
      serverCanonicalHash: canonicalGeometryHash(b1),
      syncState: 'synced',
    }).durable;
    projectStorage.setActiveProjectId(b1.projectId);

    const seenKeys: string[] = [];
    let mode: 'fail_once' | 'succeed' | 'conflict' = 'fail_once';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (body.idempotencyKey) seenKeys.push(body.idempotencyKey);
        if (mode === 'fail_once') {
          mode = 'succeed';
          throw new Error('Network dropped before response arrived');
        }
        if (mode === 'conflict') {
          return {
            ok: false,
            status: 409,
            json: async () => ({
              error: 'Revision conflict',
              expectedBaseRevision: body.expectedBaseRevision,
              currentRevision: 5,
              currentHash: canonicalGeometryHash(b1),
              currentBuilding: { ...b1, version: 5 },
            }),
          } as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            revision: (body.expectedBaseRevision ?? 1) + 1,
            canonicalHash: canonicalGeometryHash(body.building),
            building: { ...body.building, version: (body.expectedBaseRevision ?? 1) + 1 },
          }),
        } as Response;
      }),
    );

    let api: ReturnType<typeof useEditorStore> | null = null;
    function Harness() {
      api = useEditorStore();
      return null;
    }
    await act(async () => {
      root.render(<Harness />);
    });

    const wall = api!.building.floors[0]!.walls[0]!;
    const movedX = wall.startPoint.x + 300;
    act(() => {
      api!.executeCommand(
        new UpdateWallGeometryCommand(wall.id, {
          startPoint: { x: movedX, y: wall.startPoint.y },
          endPoint: { x: wall.endPoint.x + 300, y: wall.endPoint.y },
        }),
      );
    });
    const draftKey = api!.pendingIdempotencyKey;
    expect(draftKey).toBeTruthy();

    // Attempt 1 fails -> syncState error, draft preserved, key preserved
    await act(async () => {
      const r1 = await api!.commitToServer({ source: 'manual_save' });
      expect(r1.ok).toBe(false);
    });
    expect(api!.syncState).toBe('error');
    expect(api!.pendingIdempotencyKey).toBe(draftKey);
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(movedX);

    // Retry reuses the EXACT same idempotencyKey
    await act(async () => {
      const r2 = await api!.commitToServer({ source: 'manual_save' });
      expect(r2.ok).toBe(true);
      expect(r2.revision).toBe(2);
    });
    expect(seenKeys[0]).toBe(seenKeys[1]);

    // Edit again offline, then reconnect to 409 conflict
    const furtherX = movedX + 120;
    act(() => {
      api!.executeCommand(
        new UpdateWallGeometryCommand(wall.id, {
          startPoint: { x: furtherX, y: wall.startPoint.y },
          endPoint: { x: api!.building.floors[0]!.walls[0]!.endPoint.x + 120, y: wall.endPoint.y },
        }),
      );
    });
    mode = 'conflict';
    await act(async () => {
      const r3 = await api!.commitToServer({ source: 'manual_save' });
      expect(r3.ok).toBe(false);
      expect(r3.status).toBe(409);
    });
    expect(api!.syncState).toBe('conflict');
    expect(api!.conflict?.currentRevision).toBe(5);
    // Losing client preserves unaccepted draft geometry
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(furtherX);

    // Reapply onto latest server rev (5) -> commits as rev 6 cleanly
    mode = 'succeed';
    act(() => {
      api!.reapplyDraftOnLatest();
    });
    expect(api!.conflict).toBeNull();
    expect(api!.serverRevision).toBe(5);
    await act(async () => {
      const r4 = await api!.commitToServer({ source: 'conflict_reapply' });
      expect(r4.ok).toBe(true);
      expect(r4.revision).toBe(6);
    });
    expect(api!.building.floors[0]!.walls[0]!.startPoint.x).toBe(furtherX);
  });

  it('PascalStudioFrame surfaces 409/422 errors without overwriting 2D and saves scene settings separately', async () => {
    const b1 = createCanonical30x50_2BHK('Pascal Sync Guard', 'proj_pascal_guard');
    const onBuildingUpdate = vi.fn();
    const onRevisionConflict = vi.fn();
    const onSceneSettingsSaved = vi.fn();
    const onSyncStatusChange = vi.fn();

    let nextResponse: { status: number; body: any } = {
      status: 409,
      body: { error: 'Revision conflict', expectedBaseRevision: 1, currentRevision: 2 },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/pascal-scene') && !url.includes('/reset')) {
          return {
            ok: nextResponse.status >= 200 && nextResponse.status < 300,
            status: nextResponse.status,
            json: async () => nextResponse.body,
          } as Response;
        }
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }),
    );

    await act(async () => {
      root.render(
        <PascalStudioFrame
          projectId={b1.projectId}
          building={b1}
          expectedBaseRevision={1}
          onBuildingUpdate={onBuildingUpdate}
          onRevisionConflict={onRevisionConflict}
          onSceneSettingsSaved={onSceneSettingsSaved}
          onSyncStatusChange={onSyncStatusChange}
        />,
      );
    });

    // Trigger 409 conflict from SCENE_SAVED_PAYLOAD
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          type: 'SCENE_SAVED_PAYLOAD',
          requestId: 'req_1',
          scene: { rootNodeIds: [], nodes: {} },
        },
      }));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(onRevisionConflict).toHaveBeenCalledTimes(1);
    expect(onBuildingUpdate).not.toHaveBeenCalled();

    // Trigger 422 invalid/locked edit from SCENE_MUTATED
    nextResponse = { status: 422, body: { error: 'Locked room cannot be moved' } };
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          type: 'SCENE_MUTATED',
          syncOrigin: 'pascal-studio',
          scene: { rootNodeIds: [], nodes: {} },
        },
      }));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(onSyncStatusChange).toHaveBeenCalledWith('error');
    expect(onBuildingUpdate).not.toHaveBeenCalled();

    // Trigger scene_settings save -> calls onSceneSettingsSaved without replacing building
    nextResponse = {
      status: 200,
      body: { ok: true, kind: 'scene_settings', baseRevision: 1, sceneSettings: { lightingPreset: 'dusk' } },
    };
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: window.location.origin,
        data: {
          type: 'SCENE_MUTATED',
          syncOrigin: 'pascal-studio',
          scene: { rootNodeIds: [], nodes: {} },
        },
      }));
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(onSceneSettingsSaved).toHaveBeenCalledWith({ lightingPreset: 'dusk' });
    expect(onBuildingUpdate).not.toHaveBeenCalled();
  });
});
