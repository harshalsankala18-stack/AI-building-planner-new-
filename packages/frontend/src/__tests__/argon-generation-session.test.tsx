// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PipelineProgressEmitter, type PipelineStageProgressEvent } from '@ai-floor-planner/planning-engine';
import { ArgonStudioShell } from '../components/argon/ArgonStudioShell';
import { GenerationProgressModal } from '../components/argon/GenerationProgressModal';

vi.hoisted(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
});
vi.mock('../components/argon/ArchitecturalCADWorkspace', () => ({ ArchitecturalCADWorkspace: () => null }));

class TestWorker {
  static instances: TestWorker[] = [];
  constructor() { TestWorker.instances.push(this); }
  onmessage?: (event: { data: unknown }) => void;
  onerror?: (event: { message: string }) => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  send(data: unknown) { this.onmessage?.({ data }); }
}

describe('generation progress and retry', () => {
  let host: HTMLElement;
  let root: Root;
  const modal = () => host.querySelector('[data-testid="generation-progress-modal"]');
  const button = (label: string) => Array.from(modal()!.querySelectorAll('button')).find(el => el.textContent === label)!;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('Worker', TestWorker);
    TestWorker.instances = [];
    window.history.replaceState(null, '', '/studio?tab=2d-plan');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('retries the same revision, resets elapsed time and ignores stale worker messages after retry or cancel', async () => {
    await act(async () => root.render(<ArgonStudioShell />));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
    const revision = host.querySelector<HTMLButtonElement>('[data-testid="context-regen-revision-btn"]')!;
    const sameSeed = host.querySelector<HTMLButtonElement>('[data-testid="context-rerun-same-seed-btn"]')!;
    const seedBefore = sameSeed.textContent;

    await act(async () => revision.click());
    const original = TestWorker.instances[0]!;
    const request = original.postMessage.mock.calls[0]![0];
    expect(request.generationSeed).toBeGreaterThan(1);
    act(() => original.send({ type: 'request', timeoutMs: 180_000 }));
    act(() => { vi.advanceTimersByTime(53_000); });
    expect(modal()?.textContent).toContain('53.0s');
    expect(modal()?.textContent).toContain('Waiting for the project generation service');
    expect(modal()?.textContent).not.toMatch(/UDCPR|COMPLETED|FAILED/);

    act(() => original.send({ type: 'error', message: 'Server request timed out' }));
    expect(original.terminate).toHaveBeenCalledTimes(1);
    expect(modal()?.textContent).toContain('Project generation request failed');
    expect(modal()?.textContent).not.toMatch(/UDCPR|NBC/);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(modal()?.textContent).toContain('53.0s');
    expect(TestWorker.instances).toHaveLength(1);

    act(() => button('Retry Generation').click());
    const retry = TestWorker.instances[1]!;
    expect(retry.postMessage).toHaveBeenCalledWith(request);
    expect(modal()?.textContent).toContain('0.0s');
    act(() => original.onerror?.({ message: 'Stale error' }));
    act(() => original.send({ type: 'error', message: 'Stale error' }));
    expect(modal()?.textContent).not.toContain('Stale error');
    act(() => button('Cancel').click());
    expect(retry.terminate).toHaveBeenCalledTimes(1);
    expect(sameSeed.textContent).toBe(seedBefore);

    act(() => sameSeed.click());
    const rerun = TestWorker.instances[2]!;
    expect(rerun.postMessage.mock.calls[0]![0]).toMatchObject({
      projectId: request.projectId, generationSeed: request.generationSeed - 1,
    });
    act(() => retry.send({ type: 'complete', result: {} }));
    expect(modal()?.querySelector('[role="alert"]')).toBeNull();
    act(() => button('Cancel').click());
    expect(modal()).toBeNull();

    const branch = host.querySelector<HTMLButtonElement>('[data-testid="context-regen-seed-btn"]')!;
    act(() => branch.click());
    const branched = TestWorker.instances[3]!;
    const branchRequest = branched.postMessage.mock.calls[0]![0];
    expect(branchRequest.projectId).not.toBe(request.projectId);
    act(() => branched.send({ type: 'error', message: 'Network error' }));
    act(() => button('Retry Generation').click());
    expect(TestWorker.instances[4]!.postMessage).toHaveBeenCalledWith(branchRequest);
  });

  it('shows an actual local pipeline failure only when the engine reports one', () => {
    const emitter = new PipelineProgressEmitter();
    let progress: PipelineStageProgressEvent | undefined;
    emitter.subscribe(event => { progress = event; });
    emitter.startStage('UDCPR_CHECK');
    emitter.failStage('UDCPR_CHECK', new Error('Measured check failed'));
    act(() => root.render(<GenerationProgressModal isOpen progress={progress} />));
    const alert = modal()?.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Failed at Measured UDCPR / NBC Assessment');
    expect(alert?.textContent).toContain('Measured check failed');
    expect(modal()?.textContent).not.toContain('COMPLETED');
  });
});
