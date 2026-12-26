// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addRoom,
  canonicalBuildingHash,
  createBuilding,
  Direction,
  RoomType,
  type Building,
} from '@ai-floor-planner/core';

vi.hoisted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  }
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

vi.mock('../components/model-3d/PascalStudioFrame', () => ({
  PascalStudioFrame: ({ projectId, activeFloorId }: { projectId: string; activeFloorId: string }) => (
    <div data-testid="mock-pascal-frame">{`${projectId}:${activeFloorId}`}</div>
  ),
}));

import { App } from '../App';
import { authService } from '../services/auth-service';
import { hydrateProjectStorage, projectStorage } from '../services/storage';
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

function makeServerBuilding(
  projectId: string,
  name: string,
  floorNames: [string, string],
  plotWidth: number,
): Building {
  let b = createBuilding({
    projectId,
    name,
    site: {
      plotWidth,
      plotDepth: 15000,
      plannedFloorCount: 2,
      roadFacing: Direction.North,
    },
    floors: [
      { buildingId: '', level: 0, name: floorNames[0], floorHeight: 3000 },
      { buildingId: '', level: 1, name: floorNames[1], floorHeight: 3000 },
    ],
  });
  b = addRoom(b, b.floors[0]!.id, {
    floorId: b.floors[0]!.id,
    type: RoomType.Living,
    name: `${floorNames[0]} Hall`,
    x: 0,
    y: 0,
    width: 6000,
    height: 6000,
  });
  return b;
}

async function flushUi(ms = 10): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, ms));
    await Promise.resolve();
  });
}

describe('Work Package 1: Project Hub -> Studio identity', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    installIsolatedLocalStorage();
    projectStore.reset();
    setIdbFactoryForTests(new FakeIdb());
    await hydrateProjectStorage();
    authService.setSession({
      token: 'test-token',
      user: { id: 'u1', email: 'demo@argon4.studio', name: 'Demo', role: 'architect' },
    });
    window.history.replaceState({}, '', '/projects');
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

  it('opens second same-title server project from Hub card click without keeping active Project A or demo fallback', async () => {
    const sharedTitle = 'Shared Identity Tower';
    const bA = makeServerBuilding('proj-twin-a', sharedTitle, ['Alpha Ground', 'Alpha Loft'], 10000);
    const bB = makeServerBuilding('proj-twin-b', sharedTitle, ['Beta Podium', 'Beta Mezzanine'], 14000);

    // Project A is cached and active locally, whereas Project B exists only on backend
    await projectStorage.save({
      schemaVersion: 3,
      projectId: bA.projectId,
      name: bA.name,
      createdAt: bA.createdAt,
      updatedAt: '2026-12-01T10:00:00.000Z',
      building: bA,
      category: 'residential',
      status: 'CONCEPT',
      serverRevision: 1,
      serverCanonicalHash: canonicalBuildingHash(bA),
      syncState: 'synced',
    }).durable;
    projectStorage.setActiveProjectId(bA.projectId);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === '/api/projects') {
          return new Response(
            JSON.stringify({
              projects: [
                {
                  id: bA.projectId,
                  name: sharedTitle,
                  updatedAt: '2026-12-01T10:00:00.000Z',
                  plotWidth: 10000,
                  plotDepth: 15000,
                  floorCount: 2,
                  roomCount: 1,
                  flatCount: 1,
                  complianceScore: null,
                  complianceStatus: 'UNASSESSED',
                  revision: 1,
                },
                {
                  id: bB.projectId,
                  name: sharedTitle,
                  updatedAt: '2026-12-02T10:00:00.000Z',
                  plotWidth: 14000,
                  plotDepth: 15000,
                  floorCount: 2,
                  roomCount: 1,
                  flatCount: 1,
                  complianceScore: null,
                  complianceStatus: 'UNASSESSED',
                  revision: 2,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === `/api/projects/${bB.projectId}/canonical`) {
          return new Response(
            JSON.stringify({
              projectId: bB.projectId,
              revision: 2,
              canonicalHash: canonicalBuildingHash(bB),
              building: { ...bB, version: 2 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === `/api/projects/${bA.projectId}/canonical`) {
          return new Response(
            JSON.stringify({
              projectId: bA.projectId,
              revision: 1,
              canonicalHash: canonicalBuildingHash(bA),
              building: bA,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    await act(async () => {
      root.render(<App />);
    });
    await flushUi(20);

    const openB = host.querySelector<HTMLButtonElement>(`[data-testid="open-studio-btn-${bB.projectId}"]`);
    expect(openB).not.toBeNull();

    await act(async () => {
      openB!.click();
    });
    await flushUi(30);

    expect(window.location.pathname).toBe('/studio');
    expect(window.location.search).toBe(`?project=${bB.projectId}`);
    expect(projectStorage.getActiveProjectId()).toBe(bB.projectId);
    expect(host.textContent).toContain('Beta Podium');
    expect(host.textContent).not.toContain('Alpha Ground');

    // Switch to Export Center and confirm B's identity and floors
    const exportTab = host.querySelector<HTMLButtonElement>('[data-testid="tab-export"]')!;
    await act(async () => {
      exportTab.click();
    });
    await flushUi();
    expect(host.textContent).toContain('Beta Podium');
    expect(host.textContent).toContain('Beta Mezzanine');
    expect(host.textContent).toContain('revision 2');

    // Simulate Back -> /studio?project=A and Forward -> /studio?project=B via popstate
    window.history.pushState({}, '', `/studio?project=${bA.projectId}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flushUi(30);
    expect(host.textContent).toContain('Alpha Ground');

    window.history.pushState({}, '', `/studio?project=${bB.projectId}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flushUi(30);
    expect(host.textContent).toContain('Beta Podium');
  });

  it('ignores delayed Project A canonical response after switching rapidly from A to B', async () => {
    const bA = makeServerBuilding('proj-race-a', 'Twin', ['Alpha Ground', 'Alpha Loft'], 10000);
    const bB = makeServerBuilding('proj-race-b', 'Twin', ['Beta Podium', 'Beta Mezzanine'], 14000);

    let resolveA!: (res: Response) => void;
    const delayedA = new Promise<Response>((resolve) => {
      resolveA = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === `/api/projects/${bA.projectId}/canonical`) {
          return delayedA;
        }
        if (url === `/api/projects/${bB.projectId}/canonical`) {
          return new Response(
            JSON.stringify({
              projectId: bB.projectId,
              revision: 1,
              canonicalHash: canonicalBuildingHash(bB),
              building: bB,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 404 });
      }),
    );

    window.history.replaceState({}, '', `/studio?project=${bA.projectId}`);
    await act(async () => {
      root.render(<App />);
    });
    await flushUi();
    // While A is pending, loading gate protects Studio/Export Center
    expect(host.querySelector('[data-testid="project-loading-panel"]')).not.toBeNull();

    // Switch rapidly to B before A resolves
    window.history.pushState({}, '', `/studio?project=${bB.projectId}`);
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flushUi(20);
    expect(host.textContent).toContain('Beta Podium');

    // Now delayed response for A resolves late -> MUST NOT overwrite B
    await act(async () => {
      resolveA(
        new Response(
          JSON.stringify({
            projectId: bA.projectId,
            revision: 1,
            canonicalHash: canonicalBuildingHash(bA),
            building: bA,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });
    await flushUi(20);

    expect(projectStorage.getActiveProjectId()).toBe(bB.projectId);
    expect(host.textContent).toContain('Beta Podium');
    expect(host.textContent).not.toContain('Alpha Ground');
  });

  it('shows recovery panel instead of silently opening demo when explicitly requested project fails to load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 })),
    );
    window.history.replaceState({}, '', '/studio?project=missing-project-404');

    await act(async () => {
      root.render(<App />);
    });
    await flushUi(20);

    const panel = host.querySelector('[data-testid="project-recovery-panel"]');
    expect(panel).not.toBeNull();
    expect(panel!.textContent).toContain('missing-project-404');
    expect(host.textContent).not.toContain('Canonical 30');
  });

  it('still opens an offline locally saved project when backend is unreachable', async () => {
    const localOffline = makeServerBuilding('proj-offline-only', 'Offline Project', ['Local Ground', 'Local Loft'], 11000);
    await projectStorage.save({
      schemaVersion: 3,
      projectId: localOffline.projectId,
      name: localOffline.name,
      createdAt: localOffline.createdAt,
      updatedAt: '2026-12-02T10:00:00.000Z',
      building: localOffline,
      category: 'residential',
      status: 'CONCEPT',
      syncState: 'local_draft',
    }).durable;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Backend offline');
      }),
    );

    window.history.replaceState({}, '', `/studio?project=${localOffline.projectId}`);
    await act(async () => {
      root.render(<App />);
    });
    await flushUi(30);

    expect(host.querySelector('[data-testid="project-recovery-panel"]')).toBeNull();
    expect(host.textContent).toContain('Local Ground');
    expect(projectStorage.getActiveProjectId()).toBe(localOffline.projectId);
  });
});
