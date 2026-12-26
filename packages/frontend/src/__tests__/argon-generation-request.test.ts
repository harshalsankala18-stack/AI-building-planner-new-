import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const localSolve = vi.hoisted(() => vi.fn());
vi.mock('@ai-floor-planner/core', () => ({
  normalizeAreaConfig: (config: unknown) => config,
  evaluatePlotShapeFeasibility: () => ({ feasible: true }),
  requireAreaFeasibility: vi.fn(),
}));
vi.mock('@ai-floor-planner/ai-orchestration/dist/apartment/canonical-synthesizer', () => ({}));
vi.mock('@ai-floor-planner/planning-engine', () => ({
  executeAuditedPlanningPipeline: localSolve,
  generateApartmentOutcome: localSolve,
}));

const request = {
  projectId: 'project',
  generationSeed: 17,
  rejectedTopologyHashes: ['prior-hash'],
  units: [{ targetCarpetSqFt: 850 }, { targetCarpetSqFt: 1250 }],
};
const building = { id: 'building', projectId: 'project', floors: [{ id: 'floor' }], metadata: {} };
const worker = {
  location: { protocol: 'http:' },
  postMessage: vi.fn(),
  onmessage: undefined as unknown as (event: { data: typeof request }) => Promise<void>,
};
const fetchMock = vi.fn<typeof fetch>();
const generate = () => worker.onmessage({ data: request });
const events = () => worker.postMessage.mock.calls.map(([event]) => event);

describe('served project generation worker', () => {
  beforeAll(async () => {
    vi.stubGlobal('self', worker);
    vi.stubGlobal('fetch', fetchMock);
    await import('../services/argon-planning.worker');
  });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    expect(localSolve).not.toHaveBeenCalled();
    expect(events().map(event => event.type)).not.toContain('progress');
  });
  afterAll(() => { vi.unstubAllGlobals(); });

  it('keeps a slow API response beyond the old cutoff, with the original seed, sizes and exclusions', async () => {
    fetchMock.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 50_426));
      return Response.json({ building, warnings: ['Review required'] });
    });
    const pending = generate();
    await vi.advanceTimersByTimeAsync(45_001);
    expect(events()).toEqual([{ type: 'request', timeoutMs: 180_000 }]);
    const [url, options] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/v1/projects/generate');
    expect(JSON.parse(String(options?.body))).toEqual({
      config: request, seed: 17, rejectedTopologyHashes: ['prior-hash'],
    });
    await vi.advanceTimersByTimeAsync(5_425);
    await pending;
    expect(events().at(-1)).toMatchObject({ type: 'complete', result: { building, warnings: ['Review required'] } });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(options?.signal?.aborted).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['headers', 'body', 'error body'])('bounds a stalled response while waiting for %s', async stage => {
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const stall = () => new Promise<never>((_, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });
      if (stage === 'headers') return stall();
      return Object.assign(new Response(null, { status: stage === 'body' ? 200 : 422 }), { json: stall });
    });
    const pending = generate();
    await vi.advanceTimersByTimeAsync(179_999);
    expect(events()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(events().at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('timed out after 180s') });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [404, 'Missing service', /HTTP 404/],
    [504, '{"error":{"message":"Server budget exceeded"}}', /HTTP 504.*Server budget exceeded/],
    [200, 'not JSON', /invalid JSON/],
    [200, '{"building":{"floors":[]}}', /valid building/],
    [200, JSON.stringify({ building: { ...building, projectId: 'unrelated' } }), /different project/],
  ] as const)('does not accept HTTP %s with body %s', async (status, body, message) => {
    fetchMock.mockResolvedValueOnce(new Response(body, { status }));
    await generate();
    expect(events().at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(message) });
  });

  it.each([
    [new DOMException('Aborted', 'AbortError'), /canceled/],
    [new TypeError('Failed to fetch'), /Network error/],
  ] as const)('distinguishes transport failure %s from a timeout', async (failure, message) => {
    fetchMock.mockRejectedValueOnce(failure);
    await generate();
    expect(events().at(-1)).toMatchObject({ type: 'error', message: expect.stringMatching(message) });
  });

  it('keeps a 422 diagnostic read-only without returning a completed plan', async () => {
    const diagnosticCandidate = { ...building, metadata: { areaAssessment: { status: 'BLOCKED' } } };
    fetchMock.mockResolvedValueOnce(Response.json({
      error: { code: 'AREA_REQUIREMENTS_UNMET', message: 'No exact fit' },
      diagnosticCandidate,
    }, { status: 422 }));
    await generate();
    expect(events().at(-1)).toEqual({ type: 'error', diagnostic: diagnosticCandidate, message: 'No exact fit' });
    expect(events().some(event => event.type === 'complete')).toBe(false);
  });
});
