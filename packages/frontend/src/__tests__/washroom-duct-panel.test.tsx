// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createBuilding, createGenerationControlState, createRoom, RoomType, type Building } from '@ai-floor-planner/core';
import { ArchitecturalCanvas } from '../components/canvas/ArchitecturalCanvas';
import { ArchitecturalCADWorkspace } from '../components/argon/ArchitecturalCADWorkspace';
import type { EditorContextValue } from '../stores/editor-store';

function fixture(): Building {
  const building = createBuilding({ projectId: 'duct-checks', name: 'Duct checks',
    site: { plotWidth: 12000, plotDepth: 8000 }, floors: [{ buildingId: '', level: 0, name: 'Ground' }] });
  const floor = building.floors[0]!, floorId = floor.id;
  const bath = createRoom({ floorId, type: RoomType.Bathroom, name: 'Flat A Toilet',
    x: 0, y: 0, width: 1800, height: 2400 });
  const duct = createRoom({ floorId, type: RoomType.ServiceShaft, name: 'Duct A',
    x: 1800, y: 0, width: 600, height: 900 });
  const second = createRoom({ floorId, type: RoomType.Bathroom, name: 'Flat B Toilet',
    x: 4200, y: 0, width: 1800, height: 2400 });
  const position = { x: 2100, y: 450 };
  return {
    ...building, floors: [{ ...floor, rooms: [bath, duct, second], floorUse: 'RESIDENTIAL' }],
    mepEngineering: {
      schemaVersion: 'RH-MEP-3.0', status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED', summary: {},
      floors: [{ floorId, floorLevel: 0, symbols: [], ceilings: [], cantileverBeams: [],
        runs: [{ id: 'sp', roomId: bath.id, kind: 'SP', discipline: 'PLUMBING', layer: 'M-PLUMB-PIPE',
          points: [{x: 500, y: 450}, position] }] }],
      verticalStacks: [{ id: 'stack', position, widthMm: 600, depthMm: 900, floorIds: [floorId],
        terminatesAtStiltCollector: false }],
    },
  };
}

it('opens the duct view with the production toolbar hidden and keeps the active edit tool off the plan', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const building = fixture(), floor = building.floors[0]!;
  const next = { ...floor, id: 'second', level: 1, rooms: [], name: 'Second floor' };
  const editor = {
    building: { ...building, floors: [floor, next] }, activeFloor: floor, selection: null, selections: [],
    diagnostics: { warnings: [], errors: [], infos: [] }, generationControl: createGenerationControlState(),
    activeTool: 'add_room', executeCommand: vi.fn(), switchFloor: vi.fn(),
  } as unknown as EditorContextValue;
  try {
    await act(async () => root.render(<ArchitecturalCADWorkspace editor={editor} mode="engineering"
      hideToolbars showInspector={false} />));
    const tab = host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!;
    await act(async () => {
      tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(document.activeElement?.textContent).toBe('Washroom ducts');
    const plan = host.querySelector('[data-bath-id]')!;
    await act(async () => {
      plan.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 30, clientY: 40 }));
    });
    expect(editor.executeCommand).not.toHaveBeenCalled();
    const selector = host.querySelector<HTMLSelectElement>('[aria-label="Duct plan floor"]')!;
    await act(async () => {
      selector.value = next.id;
      selector.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(editor.switchFloor).toHaveBeenCalledWith(next.id);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it.each([true, false])('inspects the saved washroom geometry and invalidates stale connections (modelOnly=%s)', async modelOnly => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (building: Building) => act(async () => {
    root.render(<ArchitecturalCanvas building={building} modelOnly={modelOnly} disciplines={{ PLUMBING: true }} />);
  });
  const status = () => host.querySelector('[data-duct-status]')?.getAttribute('data-duct-status');
  const click = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  try {
    const original = fixture();
    const saved = JSON.stringify(original);
    await render(original);
    expect(host.querySelectorAll('[role="tab"]')[1]?.textContent).toBe('Washroom ducts');
    await click('[role="tab"]:nth-child(2)');
    expect(status()).toBe('adjacent');
    expect(host.querySelector('[data-stack-id="stack"]')).toBeTruthy();
    expect(host.querySelector('[data-soil-pipe-id="sp"]')).toBeTruthy();
    await click('[aria-label="Next washroom"]');
    expect(status()).toBe('unresolved');
    expect(host.querySelector('[data-stack-id]')).toBeNull();
    await click('[aria-label="Previous washroom"]');
    const floor = original.floors[0]!;
    const remote = { ...floor.rooms[2]!, id: floor.rooms[0]!.id };
    const mep = original.mepEngineering!, plan = mep.floors[0]!;
    const remotePipe = { ...plan.runs[0]!, points: [{ x: 4800, y: 450 }, { x: 2100, y: 450 }] };
    await render({ ...original, floors: [{ ...floor, rooms: [remote, floor.rooms[1]!] }],
      mepEngineering: { ...mep, floors: [{ ...plan, runs: [remotePipe] }] } });
    expect(status()).toBe('remote');
    expect(host.querySelector('[data-stack-id="stack"]')).toBeTruthy();
    const stale = { ...plan.runs[0]!, points: [{ x: 500, y: 450 }, { x: 2101, y: 450 }] };
    await render({ ...original, mepEngineering: { ...mep, floors: [{ ...plan, runs: [stale] }] } });
    expect(status()).toBe('unresolved');
    expect(host.querySelector('[data-duct-id]')).toBeTruthy();
    expect(host.querySelector('[data-soil-pipe-id]')).toBeNull();
    await render({ ...original, mepEngineering: undefined });
    expect(status()).toBe('unresolved');
    expect(host.querySelector('[data-stack-id]')).toBeNull();
    await click('[role="tab"]:first-child');
    expect(host.textContent).toContain('No plumbing routes saved');
    expect(host.innerHTML).not.toContain('M-PLUMB-PIPE');
    await click('[role="tab"]:nth-child(2)');
    await render({ ...original, floors: [{ ...floor, rooms: [floor.rooms[0]!,
      { ...floor.rooms[1]!, architecturalRole: 'OPEN_TO_SKY_VOID' }] }] });
    expect(status()).toBe('unresolved');
    expect(host.querySelector('[data-duct-id]')).toBeNull();
    await render({ ...original, floors: [{ ...floor, rooms: [] }] });
    expect(host.textContent).toContain('No washrooms found');
    await click('[role="tab"]:first-child');
    expect(host.querySelector('[aria-label="Washroom duct details"]')).toBeNull();
    expect(host.querySelector('.interaction-overlay')).toBeTruthy();
    expect(JSON.stringify(original)).toBe(saved);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
