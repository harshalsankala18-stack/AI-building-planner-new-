// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  Direction,
  RoomType,
  WallType,
  createBuilding,
  createFloor,
  createRoom,
  createWall,
  type Building,
} from '@ai-floor-planner/core';
import { ArchitecturalCanvas } from '../components/canvas/ArchitecturalCanvas';
import { useEditorStore } from '../stores/editor-store';
import { CURRENT_PROJECT_SCHEMA_VERSION, projectStorage } from '../services/storage';
import { setIdbFactoryForTests } from '../services/durable-project-store';
import { FakeIdb } from './helpers/fake-indexeddb';

function installIsolatedLocalStorage(): void {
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
    get length() {
      return Object.keys(store).length;
    },
  } as unknown as Storage;
}

function makeLParcelBuilding(offsetX = 0, offsetY = 0, includePlotBoundary = true): Building {
  const plotBoundary = includePlotBoundary
    ? {
        points: [
          { x: offsetX, y: offsetY },
          { x: offsetX + 30000, y: offsetY },
          { x: offsetX + 30000, y: offsetY + 15000 },
          { x: offsetX + 16000, y: offsetY + 15000 },
          { x: offsetX + 16000, y: offsetY + 25000 },
          { x: offsetX, y: offsetY + 25000 },
          // Explicit repeated closing vertex must collapse to a single snap target
          { x: offsetX, y: offsetY },
        ],
      }
    : { points: [] };

  const b = createBuilding({
    projectId: 'proj-parcel-snap-2d',
    name: 'Parcel Snap 2D Test',
    site: {
      plotWidth: 30000,
      plotDepth: 25000,
      roadFacing: Direction.North,
      setbacks: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    },
  });

  const floor = createFloor({
    buildingId: b.id,
    level: 0,
    name: 'Ground Floor',
    floorHeight: 3000,
    boundary: {
      points: [
        { x: offsetX + 2000, y: offsetY + 3000 },
        { x: offsetX + 14000, y: offsetY + 3000 },
        { x: offsetX + 14000, y: offsetY + 13000 },
        { x: offsetX + 2000, y: offsetY + 13000 },
      ],
    },
  });

  const room = createRoom({
    floorId: floor.id,
    type: RoomType.Living,
    name: 'Living',
    x: offsetX + 2000,
    y: offsetY + 3000,
    width: 12000,
    height: 10000,
  });

  const wall = {
    ...createWall({
      floorId: floor.id,
      startPoint: { x: offsetX + 2000, y: offsetY + 13000 },
      endPoint: { x: offsetX + 14000, y: offsetY + 13000 },
      type: WallType.External,
      thickness: 230,
    }),
    id: 'wall-snap-test',
  };

  return {
    ...b,
    site: {
      ...b.site,
      plotBoundary,
    },
    floors: [{ ...floor, rooms: [room], walls: [wall] }],
  };
}

function seedStorageWithBuilding(building: Building): void {
  projectStorage.save({
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    projectId: building.projectId,
    name: building.name,
    createdAt: building.createdAt,
    updatedAt: building.updatedAt,
    building,
    requiredRoomCounts: {},
    category: 'residential',
    status: 'CONCEPT',
  });
  projectStorage.setActiveProjectId(building.projectId);
}

function CanvasHarness({ building, initialWallId }: { building: Building; initialWallId: string }) {
  const editor = useEditorStore();
  useEffect(() => {
    if (editor.building.id !== building.id) {
      editor.setBuilding(building, building.name);
    }
  }, [building]);
  return (
    <div>
      <button
        type="button"
        data-testid="select-wall-btn"
        onClick={() => editor.selectEntity('wall', initialWallId, editor.activeFloor.id)}
      >
        Select Wall
      </button>
      <button type="button" data-testid="undo-btn" onClick={() => editor.undo()}>
        Undo
      </button>
      <button type="button" data-testid="redo-btn" onClick={() => editor.redo()}>
        Redo
      </button>
      <button type="button" data-testid="save-btn" onClick={() => editor.saveProject()}>
        Save
      </button>
      <output data-testid="wall-coords">
        {JSON.stringify(editor.activeFloor.walls.find((w) => w.id === initialWallId)?.endPoint)}
      </output>
      <output data-testid="version">{editor.building.version}</output>
      <div style={{ width: '900px', height: '700px' }}>
        <ArchitecturalCanvas modelOnly editor={editor} snapEnabled />
      </div>
    </div>
  );
}

describe('2D ArchitecturalCanvas parcel vertex snapping', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    installIsolatedLocalStorage();
    setIdbFactoryForTests(new FakeIdb() as unknown as IDBFactory);
    (globalThis as any).PointerEvent ??= window.MouseEvent;
    (globalThis as any).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    HTMLElement.prototype.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 900, height: 700, right: 900, bottom: 700, x: 0, y: 0, toJSON: () => {} }) as DOMRect;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('snaps wall endpoint handle to concave L-parcel inside corner, cancels on Escape, undoes/redoes in 1 step, and saves/reloads', async () => {
    const building = makeLParcelBuilding(0, 0, true);
    seedStorageWithBuilding(building);
    await act(async () => {
      root.render(<CanvasHarness building={building} initialWallId="wall-snap-test" />);
    });

    // Unique 6 targets (closing vertex deduplicated), inside corner at (16000, 15000) tagged concave
    const targets = host.querySelectorAll('[data-testid^="parcel-corner-target-"]');
    expect(targets).toHaveLength(6);
    const concaveTarget = [...targets].find(
      (el) => el.getAttribute('data-concave') === 'true',
    ) as SVGGElement;
    expect(concaveTarget).toBeDefined();
    expect(concaveTarget.getAttribute('data-parcel-corner-x')).toBe('16000');
    expect(concaveTarget.getAttribute('data-parcel-corner-y')).toBe('15000');

    // Select wall and verify endpoint handle
    await act(async () => {
      (host.querySelector('[data-testid="select-wall-btn"]') as HTMLButtonElement).click();
    });

    const startVersion = Number(host.querySelector('[data-testid="version"]')!.textContent);
    const endHandle = host.querySelector('[data-testid="wall-endpoint-handle-end"]') as SVGCircleElement;
    expect(endHandle).not.toBeNull();
    const startHandle = host.querySelector('[data-testid="wall-endpoint-handle-start"]') as SVGCircleElement;

    // Extract current screen coords of concave corner (16000, 15000) from rendered diamond polygon
    const polyPts = concaveTarget.querySelector('polygon')!.getAttribute('points')!.split(' ')[0]!.split(',');
    const cornerClientX = Number(polyPts[0]);
    const cornerClientY = Number(polyPts[1]) + 5;

    // 1. Hover/drag near concave corner then cancel with Escape -> model & version remain unchanged
    await act(async () => {
      endHandle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: Number(endHandle.getAttribute('cx')), clientY: Number(endHandle.getAttribute('cy')) }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cornerClientX + 5, clientY: cornerClientY + 4 }));
    });
    expect(host.querySelector('[data-testid="parcel-snap-indicator"]')?.textContent).toContain('16000, 15000 mm');
    expect(Number(host.querySelector('[data-testid="version"]')!.textContent)).toBe(startVersion);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(JSON.parse(host.querySelector('[data-testid="wall-coords"]')!.textContent!)).toEqual({ x: 14000, y: 13000 });
    expect(Number(host.querySelector('[data-testid="version"]')!.textContent)).toBe(startVersion);

    // 2. Drag within 14px tolerance & release -> commits exact (16000, 15000) in ONE undoable command
    await act(async () => {
      endHandle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: Number(endHandle.getAttribute('cx')), clientY: Number(endHandle.getAttribute('cy')) }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cornerClientX + 6, clientY: cornerClientY - 5 }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    expect(JSON.parse(host.querySelector('[data-testid="wall-coords"]')!.textContent!)).toEqual({ x: 16000, y: 15000 });
    expect(Number(host.querySelector('[data-testid="version"]')!.textContent)).toBe(startVersion + 1);

    // 3. Single undo restores (14000, 13000), redo reapplies (16000, 15000)
    await act(async () => {
      (host.querySelector('[data-testid="undo-btn"]') as HTMLButtonElement).click();
    });
    expect(JSON.parse(host.querySelector('[data-testid="wall-coords"]')!.textContent!)).toEqual({ x: 14000, y: 13000 });

    await act(async () => {
      (host.querySelector('[data-testid="redo-btn"]') as HTMLButtonElement).click();
    });
    expect(JSON.parse(host.querySelector('[data-testid="wall-coords"]')!.textContent!)).toEqual({ x: 16000, y: 15000 });

    // 4. Drag outside tolerance (> 14 px away) -> does NOT snap to corner
    await act(async () => {
      endHandle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: cornerClientX, clientY: cornerClientY }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cornerClientX - 24, clientY: cornerClientY }));
    });
    expect(host.querySelector('[data-testid="parcel-snap-indicator"]')?.textContent).not.toContain('SNAP: Parcel');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    // 5. Save and reload from storage -> persisted wall endPoint stays { x: 16000, y: 15000 }
    await act(async () => {
      (host.querySelector('[data-testid="save-btn"]') as HTMLButtonElement).click();
    });
    const reloaded = projectStorage.load(building.projectId);
    expect(reloaded?.building.floors[0]!.walls.find((w) => w.id === 'wall-snap-test')?.endPoint).toEqual({
      x: 16000,
      y: 15000,
    });
    expect(startHandle).not.toBeNull();
  });

  it('works identically on a translated parcel (+50000, +40000) and edits normally when plotBoundary is empty', async () => {
    const translated = makeLParcelBuilding(50000, 40000, true);
    seedStorageWithBuilding(translated);
    await act(async () => {
      root.render(<CanvasHarness building={translated} initialWallId="wall-snap-test" />);
    });
    await act(async () => {
      (host.querySelector('[data-testid="select-wall-btn"]') as HTMLButtonElement).click();
    });

    const concaveTarget = [...host.querySelectorAll('[data-testid^="parcel-corner-target-"]')].find(
      (el) => el.getAttribute('data-concave') === 'true',
    ) as SVGGElement;
    expect(concaveTarget.getAttribute('data-parcel-corner-x')).toBe('66000');
    expect(concaveTarget.getAttribute('data-parcel-corner-y')).toBe('55000');

    const polyPts = concaveTarget.querySelector('polygon')!.getAttribute('points')!.split(' ')[0]!.split(',');
    const cx = Number(polyPts[0]);
    const cy = Number(polyPts[1]) + 5;
    const endHandle = host.querySelector('[data-testid="wall-endpoint-handle-end"]') as SVGCircleElement;

    await act(async () => {
      endHandle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: Number(endHandle.getAttribute('cx')), clientY: Number(endHandle.getAttribute('cy')) }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: cx + 4, clientY: cy - 3 }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    expect(JSON.parse(host.querySelector('[data-testid="wall-coords"]')!.textContent!)).toEqual({
      x: 66000,
      y: 55000,
    });

    // Legacy project with no usable plotBoundary opens and edits walls normally on grid
    const legacy = makeLParcelBuilding(0, 0, false);
    await act(async () => {
      root.render(<CanvasHarness building={legacy} initialWallId="wall-snap-test" />);
    });
    expect(host.querySelectorAll('[data-testid^="parcel-corner-target-"]')).toHaveLength(0);
    await act(async () => {
      (host.querySelector('[data-testid="select-wall-btn"]') as HTMLButtonElement).click();
    });
    const legacyHandle = host.querySelector('[data-testid="wall-endpoint-handle-end"]') as SVGCircleElement;
    expect(legacyHandle).not.toBeNull();
  });
});
