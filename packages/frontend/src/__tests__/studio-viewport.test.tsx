// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuilding } from '@ai-floor-planner/core';
import { ReraAreaStatementDialog } from '../components/argon/ReraAreaStatementCard';
import { PascalStudioFrame } from '../components/model-3d/PascalStudioFrame';

const building = createBuilding({ projectId: 'viewport', name: 'Test',
  site: { plotWidth: 20000, plotDepth: 20000 }, floors: [{ buildingId: '', level: 0 }] });

describe('studio viewport', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('dismisses the area report via the close button, backdrop and native Escape event', () => {
    const onClose = vi.fn();
    // jsdom has the dialog element but does not implement top-layer rendering.
    const prototype = HTMLDialogElement.prototype;
    const {showModal, close} = prototype;
    prototype.showModal = vi.fn();
    prototype.close = vi.fn();
    try {
      act(() => root.render(<ReraAreaStatementDialog building={building} onClose={onClose} />));
      const dialog = host.querySelector('dialog')!;
      expect(prototype.showModal).toHaveBeenCalledOnce();
      host.querySelector<HTMLElement>('[data-testid="rera-area-statement"]')!.click();
      expect(onClose).not.toHaveBeenCalled();
      dialog.querySelector('button')!.click();
      dialog.click();
      dialog.dispatchEvent(new Event('cancel', {cancelable: true}));
      expect(onClose).toHaveBeenCalledTimes(3);
      act(() => root.render(null));
      expect(prototype.close).toHaveBeenCalledOnce();
    } finally {
      prototype.showModal = showModal;
      prototype.close = close;
    }
  });

  it('pauses hidden WebGL views without reloading the scene when a tab becomes visible', async () => {
    const hidden = vi.spyOn(Document.prototype, 'hidden', 'get').mockReturnValue(false);
    const fetch = vi.fn(async () => ({ ok: true, json: async () => ({ scene: {} }) }));
    vi.stubGlobal('fetch', fetch);
    const frame = (paused: boolean) => <PascalStudioFrame projectId="viewport" building={building} paused={paused} />;
    await act(async () => root.render(frame(false)));
    const view = host.querySelector('iframe')!.contentWindow!;
    const post = vi.spyOn(view, 'postMessage').mockImplementation(() => {});
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', { data: { type: 'STUDIO_READY' }, origin: window.location.origin, source: view }));
    });
    const paused = () => post.mock.calls.flatMap(([msg]) => msg.type === 'SET_PAUSED' ? [msg.paused] : []);
    expect(paused()).toEqual([false]);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async () => root.render(frame(true)));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(paused()).toEqual([false, true, false, true, true]);
    expect(post.mock.calls.filter(([msg]) => msg.type === 'LOAD_SCENE')).toHaveLength(1);
  });
});
