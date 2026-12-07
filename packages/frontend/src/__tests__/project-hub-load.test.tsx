// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addRoom,
  createBuilding,
  Direction,
  RoomType,
  serializeBuilding,
  type Building,
} from '@ai-floor-planner/core';
import { ProjectHubPage } from '../pages/ProjectHubPage';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  createCanonical30x50_2BHK,
  hydrateProjectStorage,
  projectStorage,
  type ProjectEnvelope,
} from '../services/storage';
import { projectStore, setIdbFactoryForTests } from '../services/durable-project-store';
import { FakeIdb } from './helpers/fake-indexeddb';

interface RecordedFetch {
  readonly url: string;
  readonly method: string;
}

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

function setControlledInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeBuildingAlpha(projectId: string, name: string): Building {
  return createCanonical30x50_2BHK(name, projectId);
}

function makeBuildingBeta(projectId: string, name: string): Building {
  let b = createBuilding({
    projectId,
    name,
    site: {
      plotWidth: 14000,
      plotDepth: 22000,
      plannedFloorCount: 2,
      roadFacing: Direction.East,
      setbacks: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    },
    floors: [
      {
        buildingId: '',
        level: 0,
        name: 'Ground Podium',
        boundary: {
          points: [
            { x: 2000, y: 3000 },
            { x: 12000, y: 3000 },
            { x: 12000, y: 20000 },
            { x: 2000, y: 20000 },
          ],
        },
      },
      {
        buildingId: '',
        level: 1,
        name: 'First Level',
        boundary: {
          points: [
            { x: 2000, y: 3000 },
            { x: 12000, y: 3000 },
            { x: 12000, y: 20000 },
            { x: 2000, y: 20000 },
          ],
        },
      },
    ],
  });

  const floor0Id = b.floors[0]!.id;
  const floor1Id = b.floors[1]!.id;
  b = addRoom(b, floor0Id, {
    floorId: floor0Id,
    type: RoomType.Living,
    name: 'Beta Podium Hall',
    x: 2000,
    y: 3000,
    width: 6000,
    height: 7000,
  });
  b = addRoom(b, floor1Id, {
    floorId: floor1Id,
    type: RoomType.Bedroom,
    name: 'Beta Upper Suite',
    x: 2000,
    y: 3000,
    width: 5500,
    height: 6000,
  });
  return b;
}

async function seedProject(
  projectId: string,
  name: string,
  building: Building,
  updatedAt: string,
): Promise<ProjectEnvelope> {
  const envelope: ProjectEnvelope = {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    projectId,
    name,
    createdAt: building.createdAt,
    updatedAt,
    building,
    category: 'residential',
    status: 'CONCEPT',
  };
  const outcome = projectStorage.save(envelope);
  const durableResult = await outcome.durable;
  expect(durableResult.state).toBe('SAVED');
  return envelope;
}

async function flushUi(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.resolve();
  });
}

describe('ProjectHubPage loadProjects & project preservation (Phase 1)', () => {
  let host: HTMLDivElement;
  let root: Root;
  let fakeIdb: FakeIdb;
  let fetchCalls: RecordedFetch[];
  let backendProjects: Array<Record<string, unknown>>;
  let failBackend: boolean;

  beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    installIsolatedLocalStorage();
    projectStore.reset();
    fakeIdb = new FakeIdb();
    setIdbFactoryForTests(fakeIdb);
    await hydrateProjectStorage();

    fetchCalls = [];
    backendProjects = [];
    failBackend = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = (init?.method ?? 'GET').toUpperCase();
        fetchCalls.push({ url, method });

        if (failBackend) {
          throw new Error('Backend unreachable');
        }

        if (url === '/api/projects' && method === 'GET') {
          return {
            ok: true,
            json: async () => ({ projects: backendProjects }),
          } as Response;
        }

        if (url.startsWith('/api/projects/') && method === 'DELETE') {
          return {
            ok: true,
            json: async () => ({ ok: true }),
          } as Response;
        }

        if (url === '/api/health/capabilities' && method === 'GET') {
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

        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }),
    );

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

  async function mountHub(
    onOpenProject = vi.fn(),
    onNewProject = vi.fn(),
    onSignOut = vi.fn(),
  ) {
    await act(async () => {
      root.render(
        <ProjectHubPage
          onOpenProject={onOpenProject}
          onNewProject={onNewProject}
          onSignOut={onSignOut}
        />,
      );
    });
    await flushUi();
    return { onOpenProject, onNewProject, onSignOut };
  }

  function getCard(projectId: string): HTMLElement | null {
    return host.querySelector(`[data-testid="project-card-${projectId}"]`);
  }

  it('keeps both distinct proj_ IDs with identical titles and preserves both geometries across 2 refreshes, reload hydration, and reopen by ID', async () => {
    const alphaBuilding = makeBuildingAlpha('proj_villa_alpha', 'Corner Villa');
    const betaBuilding = makeBuildingBeta('proj_villa_beta', 'Corner Villa');
    const alphaSerialized = serializeBuilding(alphaBuilding);
    const betaSerialized = serializeBuilding(betaBuilding);

    await seedProject('proj_villa_alpha', 'Corner Villa', alphaBuilding, '2026-09-01T10:00:00.000Z');
    await seedProject('proj_villa_beta', 'Corner Villa', betaBuilding, '2026-09-02T10:00:00.000Z');

    const { onOpenProject } = await mountHub();

    expect(getCard('proj_villa_alpha')).not.toBeNull();
    expect(getCard('proj_villa_beta')).not.toBeNull();

    // Refresh twice
    const refreshBtn = host.querySelector<HTMLButtonElement>('[data-testid="hub-refresh-btn"]')!;
    expect(refreshBtn).not.toBeNull();
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();

    expect(getCard('proj_villa_alpha')).not.toBeNull();
    expect(getCard('proj_villa_beta')).not.toBeNull();

    // Simulate full browser reload through normal IndexedDB hydration path
    await act(async () => {
      root.unmount();
    });
    projectStore.reset();
    await hydrateProjectStorage();
    root = createRoot(host);

    await mountHub(onOpenProject);
    expect(getCard('proj_villa_alpha')).not.toBeNull();
    expect(getCard('proj_villa_beta')).not.toBeNull();

    // Reopen each project by stable ID
    host.querySelector<HTMLButtonElement>('[data-testid="open-studio-btn-proj_villa_alpha"]')?.click();
    expect(onOpenProject).toHaveBeenCalledWith('proj_villa_alpha');
    expect(projectStorage.getActiveProjectId()).toBe('proj_villa_alpha');

    host.querySelector<HTMLButtonElement>('[data-testid="open-studio-btn-proj_villa_beta"]')?.click();
    expect(onOpenProject).toHaveBeenCalledWith('proj_villa_beta');
    expect(projectStorage.getActiveProjectId()).toBe('proj_villa_beta');

    // Verify both canonical geometries survived verbatim
    const reloadedAlpha = projectStorage.load('proj_villa_alpha');
    const reloadedBeta = projectStorage.load('proj_villa_beta');
    expect(reloadedAlpha).not.toBeNull();
    expect(reloadedBeta).not.toBeNull();
    expect(serializeBuilding(reloadedAlpha!.building)).toBe(alphaSerialized);
    expect(serializeBuilding(reloadedBeta!.building)).toBe(betaSerialized);
    expect(reloadedAlpha!.building.site.plotWidth).toBe(9144);
    expect(reloadedAlpha!.building.floors[0]!.rooms).toHaveLength(6);
    expect(reloadedBeta!.building.site.plotWidth).toBe(14000);
    expect(reloadedBeta!.building.floors).toHaveLength(2);
    expect(reloadedBeta!.building.floors[0]!.rooms[0]!.name).toBe('Beta Podium Hall');
  });

  it('keeps projects whose titles differ only in case or surrounding whitespace', async () => {
    const a = makeBuildingAlpha('proj_case_upper', '  Sunset Residency  ');
    const b = makeBuildingBeta('proj_case_lower', 'sunset residency');

    await seedProject('proj_case_upper', '  Sunset Residency  ', a, '2026-09-01T10:00:00.000Z');
    await seedProject('proj_case_lower', 'sunset residency', b, '2026-09-02T10:00:00.000Z');

    await mountHub();
    const refreshBtn = host.querySelector<HTMLButtonElement>('[data-testid="hub-refresh-btn"]')!;
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();

    expect(getCard('proj_case_upper')).not.toBeNull();
    expect(getCard('proj_case_lower')).not.toBeNull();
    expect(projectStorage.load('proj_case_upper')?.building.site.plotWidth).toBe(9144);
    expect(projectStorage.load('proj_case_lower')?.building.site.plotWidth).toBe(14000);
  });

  it('merges same ID across local and backend into 1 card while keeping distinct IDs with shared title as 2 cards', async () => {
    const sharedIdLocal = makeBuildingAlpha('proj_shared_id', 'Local Tower');
    const localOnly = makeBuildingBeta('proj_local_only', 'Shared Villa');

    await seedProject('proj_shared_id', 'Local Tower', sharedIdLocal, '2026-09-02T10:00:00.000Z');
    await seedProject('proj_local_only', 'Shared Villa', localOnly, '2026-09-01T10:00:00.000Z');

    backendProjects = [
      {
        id: 'proj_shared_id',
        name: 'Backend Tower',
        updatedAt: '2026-09-01T00:00:00.000Z',
        roomCount: 2,
        floorCount: 1,
        plotWidth: 10,
        plotDepth: 10,
        complianceScore: 88,
        category: 'residential',
        flatCount: 4,
      },
      {
        id: 'proj_backend_only',
        name: 'Shared Villa',
        updatedAt: '2026-09-03T10:00:00.000Z',
        roomCount: 4,
        floorCount: 2,
        plotWidth: 12,
        plotDepth: 20,
        complianceScore: 91,
        category: 'residential',
        flatCount: 2,
      },
    ];

    await mountHub();

    const sharedCards = host.querySelectorAll('[data-testid="project-card-proj_shared_id"]');
    expect(sharedCards).toHaveLength(1);
    // Preserve same-ID metadata precedence: local name/geometry + backend complianceScore/flatCount
    expect(sharedCards[0]!.textContent).toContain('Local Tower');
    expect(sharedCards[0]!.textContent).toContain('88/100');
    expect(sharedCards[0]!.textContent).toContain('Flats: 4');

    expect(getCard('proj_local_only')).not.toBeNull();
    expect(getCard('proj_backend_only')).not.toBeNull();
    expect(projectStorage.load('proj_local_only')).not.toBeNull();

    // Sorted newest first by updatedAt
    const cardIds = Array.from(host.querySelectorAll<HTMLElement>('[data-testid^="project-card-"]')).map(
      (el) => el.dataset.testid?.replace('project-card-', ''),
    );
    expect(cardIds).toEqual(['proj_backend_only', 'proj_shared_id', 'proj_local_only']);
  });

  it('keeps both local projects visible when the backend is unavailable', async () => {
    const a = makeBuildingAlpha('proj_offline_a', 'Offline Twins');
    const b = makeBuildingBeta('proj_offline_b', 'Offline Twins');
    await seedProject('proj_offline_a', 'Offline Twins', a, '2026-09-01T10:00:00.000Z');
    await seedProject('proj_offline_b', 'Offline Twins', b, '2026-09-02T10:00:00.000Z');

    failBackend = true;
    await mountHub();

    const refreshBtn = host.querySelector<HTMLButtonElement>('[data-testid="hub-refresh-btn"]')!;
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();

    expect(getCard('proj_offline_a')).not.toBeNull();
    expect(getCard('proj_offline_b')).not.toBeNull();
    expect(projectStorage.load('proj_offline_a')).not.toBeNull();
    expect(projectStorage.load('proj_offline_b')).not.toBeNull();
  });

  it('performs no save, delete, remote DELETE, or active-project mutation during Hub open or refresh', async () => {
    const older = makeBuildingAlpha('proj_ro_older', 'Duplicate Name');
    const newer = makeBuildingBeta('proj_ro_newer', 'Duplicate Name');
    await seedProject('proj_ro_older', 'Duplicate Name', older, '2026-09-01T08:00:00.000Z');
    await seedProject('proj_ro_newer', 'Duplicate Name', newer, '2026-09-02T08:00:00.000Z');
    expect(projectStorage.setActiveProjectId('proj_ro_older')).toBe(true);

    const writesBefore = fakeIdb.writeCount;
    const saveSpy = vi.spyOn(projectStorage, 'save');
    const deleteSpy = vi.spyOn(projectStorage, 'delete');
    const setActiveSpy = vi.spyOn(projectStorage, 'setActiveProjectId');

    await mountHub();

    const refreshBtn = host.querySelector<HTMLButtonElement>('[data-testid="hub-refresh-btn"]')!;
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();
    await act(async () => {
      refreshBtn.click();
    });
    await flushUi();

    expect(saveSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(setActiveSpy).not.toHaveBeenCalled();
    expect(fakeIdb.writeCount).toBe(writesBefore);
    expect(fetchCalls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(projectStorage.getActiveProjectId()).toBe('proj_ro_older');
    expect(getCard('proj_ro_older')).not.toBeNull();
    expect(getCard('proj_ro_newer')).not.toBeNull();
    expect(projectStorage.list().map((p) => p.id).sort()).toEqual(['proj_ro_newer', 'proj_ro_older']);
  });

  it('preserves both IDs on rename collision and cancel delete, and deletes only selected ID when confirmed', async () => {
    const a = makeBuildingAlpha('proj_act_a', 'Villa Alpha');
    const b = makeBuildingBeta('proj_act_b', 'Villa Beta');
    const aSerialized = serializeBuilding(a);
    const bSerialized = serializeBuilding(b);

    await seedProject('proj_act_a', 'Villa Alpha', a, '2026-09-01T10:00:00.000Z');
    await seedProject('proj_act_b', 'Villa Beta', b, '2026-09-02T10:00:00.000Z');

    await mountHub();

    // 1. Rename proj_act_b to match proj_act_a ("Villa Alpha")
    const renameBtn = getCard('proj_act_b')!.querySelector<HTMLButtonElement>('button[title="Rename Project"]')!;
    await act(async () => {
      renameBtn.click();
    });
    const renameDialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(renameDialog).not.toBeNull();
    const renameInput = renameDialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    await act(async () => {
      setControlledInputValue(renameInput, 'Villa Alpha');
    });
    const saveRenameBtn = Array.from(renameDialog.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Save',
    )!;
    await act(async () => {
      saveRenameBtn.click();
    });
    await flushUi();

    expect(getCard('proj_act_a')).not.toBeNull();
    expect(getCard('proj_act_b')).not.toBeNull();
    expect(getCard('proj_act_a')!.textContent).toContain('Villa Alpha');
    expect(getCard('proj_act_b')!.textContent).toContain('Villa Alpha');
    expect(serializeBuilding(projectStorage.load('proj_act_a')!.building)).toBe(aSerialized);
    expect(projectStorage.load('proj_act_b')!.name).toBe('Villa Alpha');
    expect(projectStorage.load('proj_act_b')!.building.floors).toHaveLength(2);
    expect(projectStorage.load('proj_act_b')!.building.site.plotWidth).toBe(14000);
    // Keep renamed building snapshot comparison with updated name
    expect({ ...projectStorage.load('proj_act_b')!.building, name: 'Villa Beta' }).toEqual(
      JSON.parse(bSerialized),
    );

    // 2. Start delete on proj_act_b and cancel
    const deleteBtnFirst = getCard('proj_act_b')!.querySelector<HTMLButtonElement>('button[title="Delete Project"]')!;
    await act(async () => {
      deleteBtnFirst.click();
    });
    const cancelDialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(cancelDialog).not.toBeNull();
    const cancelBtn = Array.from(cancelDialog.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Cancel',
    )!;
    await act(async () => {
      cancelBtn.click();
    });
    await flushUi();

    expect(getCard('proj_act_a')).not.toBeNull();
    expect(getCard('proj_act_b')).not.toBeNull();
    expect(projectStorage.load('proj_act_a')).not.toBeNull();
    expect(projectStorage.load('proj_act_b')).not.toBeNull();
    expect(fetchCalls.filter((c) => c.method === 'DELETE')).toEqual([]);

    // 3. Delete proj_act_b and confirm
    const deleteBtnSecond = getCard('proj_act_b')!.querySelector<HTMLButtonElement>('button[title="Delete Project"]')!;
    await act(async () => {
      deleteBtnSecond.click();
    });
    const confirmDialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    const confirmBtn = Array.from(confirmDialog.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Delete Project',
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    await flushUi();

    expect(fetchCalls.filter((c) => c.method === 'DELETE')).toEqual([
      { url: '/api/projects/proj_act_b', method: 'DELETE' },
    ]);
    expect(getCard('proj_act_b')).toBeNull();
    expect(projectStorage.load('proj_act_b')).toBeNull();
    expect(getCard('proj_act_a')).not.toBeNull();
    expect(serializeBuilding(projectStorage.load('proj_act_a')!.building)).toBe(aSerialized);
  });
});
