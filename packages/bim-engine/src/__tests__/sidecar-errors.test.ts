import { afterEach, describe, expect, it, vi } from 'vitest';
import { runIfcTesterIds, validateIfc4Layers } from '../phase2-sidecar.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('native IFC validation boundary', () => {
  it('distinguishes unavailable service from an invalid or failed upstream result', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('diagnostic details', { status: 503 }))
      .mockResolvedValueOnce(new Response('diagnostic details', { status: 500 }))
      .mockResolvedValueOnce(new Response('bad json'))
      .mockResolvedValueOnce(Response.json({ passed: true }))
      .mockResolvedValueOnce(Response.json({ overallPassed: true, layer1StepSyntax: false })));
    await expect(validateIfc4Layers('ifc')).rejects.toMatchObject({ status: 503, code: 'BIM_SERVICE_UNAVAILABLE' });
    await expect(runIfcTesterIds('ifc')).rejects.toMatchObject({ status: 503 });
    await expect(runIfcTesterIds('ifc')).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining('diagnostic details') });
    await expect(validateIfc4Layers('ifc')).rejects.toMatchObject({ status: 502 });
    await expect(runIfcTesterIds('ifc')).rejects.toMatchObject({ status: 502 });
    await expect(validateIfc4Layers('ifc')).rejects.toMatchObject({ status: 502 });
  });

  it('allows large models more time but still aborts at the three-minute cap', async () => {
    vi.useFakeTimers();
    let validationSignal: AbortSignal | null = null;
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      validationSignal = init.signal ?? null;
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const result = expect(validateIfc4Layers('x'.repeat(5_000_000))).rejects.toMatchObject({
      status: 504, code: 'BIM_SERVICE_TIMEOUT',
    });
    await vi.advanceTimersByTimeAsync(120_001);
    expect(validationSignal).toMatchObject({ aborted: false });
    await vi.advanceTimersByTimeAsync(60_000);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('aborts stuck calls without claiming a successful validation', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    const result = expect(validateIfc4Layers('ifc')).rejects.toMatchObject({ status: 504, code: 'BIM_SERVICE_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(30_001);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves completed negative checks and rejects inconsistent passes', async () => {
    const ids = {
      codeRegime: 'NBC_2016', totalSpecifications: 1, passedSpecifications: 0, failedSpecifications: 1,
      specifications: [{ status: false }], passed: false, idsXml: '<ids/>',
    };
    const validation = {
      layer1StepSyntax: true, layer2ExpressErrorCount: 1,
      layer3GherkinPassed: true, layer4IdsPassed: false, overallPassed: false,
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json(ids))
      .mockResolvedValueOnce(Response.json(validation))
      .mockResolvedValueOnce(Response.json({ ...ids, passed: true }))
      .mockResolvedValueOnce(Response.json({ ...validation, overallPassed: true })));
    await expect(runIfcTesterIds('ifc')).resolves.toEqual(ids);
    await expect(validateIfc4Layers('ifc')).resolves.toEqual(validation);
    await expect(runIfcTesterIds('ifc')).rejects.toMatchObject({ status: 502 });
    await expect(validateIfc4Layers('ifc')).rejects.toMatchObject({ status: 502 });
  });
});
