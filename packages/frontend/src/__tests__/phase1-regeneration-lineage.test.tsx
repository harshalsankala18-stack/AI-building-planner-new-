// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalBuildingHash, createBuilding, createRoom, Direction, RoomType, type Building } from '@ai-floor-planner/core';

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
import { projectStorage, hydrateProjectStorage } from '../services/storage';
import { projectStore, setIdbFactoryForTests } from '../services/durable-project-store';
import { FakeIdb } from './helpers/fake-indexeddb';

function installIsolatedLocalStorage(): Record<string, string> {
  const store: Record<string, string> = {};
  globalThis.localStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    key: (i: number) => Object.keys(store)[i] ?? null,
    length: 0,
  } as unknown as Storage;
  Object.defineProperty(globalThis.localStorage, 'length', {
    get: () => Object.keys(store).length,
    configurable: true,
  });
  return store;
}

function makeProjectBuilding(
  projectId: string,
  name: string,
  options: {
    seed?: number;
    hasWizardBrief?: boolean;
    parentProjectId?: string;
    legacy?: boolean;
  } = {},
): Building {
  const shell = createBuilding({
    projectId,
    name,
    site: { plotWidth: 48000, plotDepth: 54000, roadFacing: Direction.North },
    floors: [
      {
        buildingId: projectId,
        level: 0,
        floorHeight: 3000,
        name: 'STILT_PARKING_PLAN',
        floorUse: 'STILT_PARKING',
        boundary: { points: [{ x: 0, y: 0 }, { x: 24000, y: 0 }, { x: 24000, y: 28000 }, { x: 0, y: 28000 }] },
      },
      {
        buildingId: projectId,
        level: 1,
        floorHeight: 3000,
        name: '1ST_FLOOR_PLAN',
        floorUse: 'RESIDENTIAL',
        boundary: { points: [{ x: 0, y: 0 }, { x: 24000, y: 0 }, { x: 24000, y: 28000 }, { x: 0, y: 28000 }] },
      },
    ],
  });
  const base: Building = {
    ...shell,
    floors: shell.floors.map(floor => {
      if (floor.floorUse !== 'RESIDENTIAL') return floor;
      const living = createRoom({
        floorId: floor.id, type: RoomType.Living, name: 'Flat 101 Living Hall',
        x: 0, y: 0, width: 6000, height: 5000,
      });
      return {
        ...floor,
        rooms: [{ ...living, id: `${projectId}__liv`, spaceUse: 'UNIT', unitId: 'flat_01' }],
        apartmentUnits: [{ id: 'flat_01', boundary: living.boundary, unitType: '2BHK' }],
      };
    }),
  };

  if (options.legacy) {
    return base;
  }

  return {
    ...base,
    metadata: {
      ...base.metadata,
      generationBrief: {
        source: 'DETERMINISTIC',
        aiPrompt: '48x54 test brief',
        units: [
          { unitIndex: 1, bhkType: '2BHK' },
          { unitIndex: 2, bhkType: '2BHK' },
          { unitIndex: 3, bhkType: '3BHK' },
          { unitIndex: 4, bhkType: '3BHK' },
        ],
        generationSeed: options.seed ?? 1,
        buildingShape: 'rectangular',
        requestedBuildingShape: 'rectangular',
        effectiveBuildingShape: 'rectangular',
        ...(options.hasWizardBrief
          ? {
              wizardBrief: {
                projectName: name,
                plotWidthM: 48,
                plotDepthM: 54,
                roadWidthM: 12,
                roadFacing: 'North',
                frontSetbackM: 3,
                rearSetbackM: 2,
                sideSetbackM: 2,
                floorsCount: 4,
                hasStiltParking: true,
                flatsPerFloor: 4,
                buildingShape: 'rectangular',
                bhkMix: [
                  { unitType: '2BHK', carpetAreaSqFt: 850, count: 2 },
                  { unitType: '3BHK', carpetAreaSqFt: 1250, count: 2 },
                ],
                aiPrompt: '48x54 test brief',
              },
            }
          : {}),
        ...(options.parentProjectId
          ? {
              variantLineage: {
                branchKind: 'branch',
                parentProjectId: options.parentProjectId,
                parentRevision: 1,
                parentSeed: 1,
                rootProjectId: options.parentProjectId,
              },
              variantDiff: {
                summary: '+2 rooms · +3 walls · +12.4 m²',
                deltaRooms: 2,
                deltaWalls: 3,
                deltaEnclosedAreaM2: 12.4,
                outlineChanged: true,
              },
            }
          : {}),
      },
    },
  };
}

describe('Phase 1 — Regeneration brief, seed hydration & lineage across reload', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(async () => {
    installIsolatedLocalStorage();
    projectStore.reset();
    setIdbFactoryForTests(new FakeIdb() as unknown as IDBFactory);
    await hydrateProjectStorage();
    authService.setSession({
      token: 'demo_token',
      user: {
        id: 'demo-user',
        email: 'demo@argon4.studio',
        name: 'Demo User',
        role: 'ADMIN',
      } as any,
    });
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => { root!.unmount(); });
    }
    host?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setIdbFactoryForTests(undefined);
    projectStore.reset();
  });

  it('restores brief, Seed #2, lineage & diff and keeps regeneration enabled after reload', async () => {
    const p1 = makeProjectBuilding('seed1-proj', 'Compact Seed 1', { seed: 1, hasWizardBrief: true });
    const p2 = makeProjectBuilding('seed2-proj', 'Compact Seed 2', {
      seed: 2,
      hasWizardBrief: true,
      parentProjectId: 'seed1-proj',
    });
    const legacy = makeProjectBuilding('legacy-proj', 'Legacy Pre-Brief', { legacy: true });

    await projectStorage.save({
      schemaVersion: 3,
      projectId: 'seed1-proj',
      name: 'Compact Seed 1',
      createdAt: p1.createdAt,
      updatedAt: '2026-12-01T10:00:00.000Z',
      building: p1,
      category: 'residential',
      status: 'CONCEPT',
      serverRevision: 1,
      serverCanonicalHash: canonicalBuildingHash(p1),
      syncState: 'synced',
    }).durable;
    await projectStorage.save({
      schemaVersion: 3,
      projectId: 'seed2-proj',
      name: 'Compact Seed 2',
      createdAt: p2.createdAt,
      updatedAt: '2026-12-01T10:05:00.000Z',
      building: p2,
      category: 'residential',
      status: 'CONCEPT',
      serverRevision: 1,
      serverCanonicalHash: canonicalBuildingHash(p2),
      syncState: 'synced',
    }).durable;
    await projectStorage.save({
      schemaVersion: 3,
      projectId: 'legacy-proj',
      name: 'Legacy Pre-Brief',
      createdAt: legacy.createdAt,
      updatedAt: '2026-12-01T09:00:00.000Z',
      building: legacy,
      category: 'residential',
      status: 'CONCEPT',
      serverRevision: 1,
      serverCanonicalHash: canonicalBuildingHash(legacy),
      syncState: 'synced',
    }).durable;

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('/api/projects/seed2-proj/canonical')) {
        return new Response(JSON.stringify({ projectId: 'seed2-proj', revision: 1, building: p2 }), { status: 200 });
      }
      if (u.includes('/api/projects/seed1-proj/canonical')) {
        return new Response(JSON.stringify({ projectId: 'seed1-proj', revision: 1, building: p1 }), { status: 200 });
      }
      if (u.includes('/api/projects/legacy-proj/canonical')) {
        return new Response(JSON.stringify({ projectId: 'legacy-proj', revision: 1, building: legacy }), { status: 200 });
      }
      if (u.includes('/api/projects')) {
        return new Response(JSON.stringify({ projects: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }));

    window.history.replaceState(null, '', '/studio?project=seed2-proj&tab=2d-plan');
    await act(async () => { root!.render(<App />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });

    const regenBtn = Array.from(host!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Regen Seed #'),
    ) as HTMLButtonElement | undefined;
    expect(regenBtn).toBeDefined();
    expect(regenBtn!.textContent).toContain('Regen Seed #2');
    expect(regenBtn!.disabled).toBe(false);
    expect(host!.textContent).toContain('From seed1-proj');
    expect(host!.textContent).toContain('+2 rooms');
    expect(host!.textContent).toContain('Regen -> New Rev');
    expect(host!.textContent).toContain('Same Seed #2');
    // Reload should land on first residential floor, not stilt parking
    const floorPills = Array.from(host!.querySelectorAll('[data-testid^="floor-pill-"]')) as HTMLButtonElement[];
    const activeFloorPill = floorPills.find((btn) => btn.className.includes('bg-[#B45309]'));
    expect(activeFloorPill).toBeTruthy();
    expect(activeFloorPill!.textContent).toContain('1ST FLOOR');

    // Click lineage badge to jump back to parent seed1-proj and verify isolated state
    const lineageBtn = host!.querySelector('[data-testid="context-variant-lineage-badge"]') as HTMLButtonElement | null;
    expect(lineageBtn).toBeTruthy();
    await act(async () => {
      lineageBtn!.click();
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const seed1Btn = host!.querySelector('[data-testid="context-regen-seed-btn"]') as HTMLButtonElement | null;
    expect(seed1Btn?.textContent).toContain('Regen Seed #1');
    expect(seed1Btn?.disabled).toBe(false);
    expect(host!.textContent).not.toContain('From seed1-proj');
  });

  it('safely reconstructs brief for legacy pre-brief projects without crashing or resetting to demo', async () => {
    const legacy = makeProjectBuilding('legacy-proj', 'Legacy Pre-Brief', { legacy: true });
    await projectStorage.save({
      schemaVersion: 3,
      projectId: 'legacy-proj',
      name: 'Legacy Pre-Brief',
      createdAt: legacy.createdAt,
      updatedAt: '2026-12-01T09:00:00.000Z',
      building: legacy,
      category: 'residential',
      status: 'CONCEPT',
      serverRevision: 1,
      serverCanonicalHash: canonicalBuildingHash(legacy),
      syncState: 'synced',
    }).durable;

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('/api/projects/legacy-proj/canonical')) {
        return new Response(JSON.stringify({ projectId: 'legacy-proj', revision: 1, building: legacy }), { status: 200 });
      }
      if (u.includes('/api/projects')) {
        return new Response(JSON.stringify({ projects: [] }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }));

    window.history.replaceState(null, '', '/studio?project=legacy-proj&tab=2d-plan');
    await act(async () => { root!.render(<App />); });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });

    const regenBtn = host!.querySelector('[data-testid="context-regen-seed-btn"]') as HTMLButtonElement | null;
    expect(regenBtn).toBeTruthy();
    expect(regenBtn!.disabled).toBe(false);
    expect(host!.textContent).toContain('Legacy brief reconstructed');
  });
});
