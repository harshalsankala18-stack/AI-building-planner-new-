import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { createBackendServer } from '../server.js';
import { createDemoSession } from '../api/auth-routes.js';

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let server: Server | undefined;
afterEach(async () => {
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
});

describe('Stage X AI routes (/api/ai/status & advisor/render routes)', () => {
  it('uses the configured image model, distinguishes a timeout and never retries it as a text request', async () => {
    const { resolveServiceConfig } = await import('../env.js');
    const config = resolveServiceConfig({ GEMINI_IMAGE_MODEL: 'custom-image-test' });
    expect(config.imageTimeoutMs).toBe(180_000);
    expect(config.providerTimeoutMs).toBe(60_000);
    expect(resolveServiceConfig({ GEMINI_IMAGE_TIMEOUT_MS: '900000' }).imageTimeoutMs).toBe(300_000);
    const calls: string[] = [];
    const gemini = new GeminiProvider({
      apiKey: 'synthetic',
      fetchImplementation: async url => {
        calls.push(String(url));
        throw new Error('Provider request timed out.');
      },
    });
    server = createBackendServer({ gemini, config });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
    const res = await fetch(base + '/api/projects/test/ai/photoreal-render', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + createDemoSession().token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: PNG_B64 }),
    });
    expect(res.status).toBe(504);
    expect(await res.json()).toMatchObject({ error: { code: 'AI_PROVIDER_TIMEOUT' } });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/custom-image-test:');
    expect(await (await fetch(base + '/api/ai/status')).json()).toMatchObject({
      imageStatus: 'TIMEOUT', textStatus: 'NOT_VERIFIED',
    });
  });

  it('enforces auth, exposes /api/ai/status, and validates Gemini 4 & Nano Banana 2.1 responses', async () => {
    const mockFetch = (async (url: string, init?: { body?: string }) => {
      const parsedBody = init?.body ? JSON.parse(init.body) : {};
      const genCfg = parsedBody.generationConfig ?? {};
      // Strictly assert Gemini 4 payload hygiene
      expect(genCfg).not.toHaveProperty('temperature');
      expect(genCfg).not.toHaveProperty('topP');
      expect(genCfg).not.toHaveProperty('top_p');
      expect(genCfg).not.toHaveProperty('topK');
      expect(genCfg).not.toHaveProperty('top_k');
      expect(parsedBody).not.toHaveProperty('cachedContent');
      expect(parsedBody).not.toHaveProperty('cached_content');

      if (String(url).includes('gemini-nano-banana-2.1')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { inlineData: { mimeType: 'image/png', data: PNG_B64 } },
                    { text: 'Architectural Digest UE5 daylight render' },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const payloadStr = String(init?.body || '');
      let jsonOut: Record<string, unknown>;
      if (payloadStr.includes('allowedCityStyles')) {
        jsonOut = {
          cityStyleId: 'mumbai_worli_sky_tower',
          facadeMaterial: 'limestone_ashlar',
          primaryColor: '#e5ddd0',
          accentColor: '#7a5c43',
          frameColor: '#2d241c',
          glassTint: 'bronze_tint',
          louverStyle: 'timber',
          lightingPreset: 'golden',
          architecturalNotes: 'Worli limestone & teak dusk elevation.',
        };
      } else if (payloadStr.includes('feaMetrics')) {
        jsonOut = {
          healthSummary: 'Frame passes IS 1893 checks with maxDc 0.855.',
          riskStatus: 'SAFE_OPTIMIZED',
          recommendations: [
            {
              id: 'rec_m30',
              title: 'Optimize upper floors from M35 to M30',
              rationale: 'Lower stories govern seismic shear while upper stories carry <0.55 D/C.',
              impactSummary: '-6.4% embodied CO2',
              suggestedConcreteGrade: 'M30',
            },
          ],
          answer: 'Seismic drift ratios stay within 0.004 limit across all stories.',
        };
      } else if (payloadStr.includes('bimMetrics')) {
        jsonOut = {
          summary: 'Zero hard clashes verified on federated IFC4 model.',
          costSavingOpportunities: ['Cluster wet plumbing risers to reduce copper/CPVC runs by 9%.'],
          mepOptimizations: ['Route main HVAC supply through corridor bulkhead at 2450mm clearance.'],
          answer: 'MEP 5D BOQ totals INR 1.42 Cr with Electrical + HVAC representing 52%.',
        };
      } else {
        jsonOut = {
          summary: 'Warm Indian Luxury Penthouse theme applied.',
          designRationale: 'Pairs travertine living floors with oak doors and brass hardware.',
          interiorTheme: 'warm_minimalist',
          lightingPreset: 'golden',
          roomFinishes: [{ roomTypeMatch: 'living', floorMaterial: 'italian_marble', wallMaterial: 'warm_plaster' }],
          doorOverrides: { styleId: 'door_02_double_french', finishId: 'natural_oak', hardwareId: 'brushed_brass' },
          windowOverrides: { styleId: 'win_01_casement_single', frameFinishId: 'champagne_bronze', glassTintId: 'clear' },
          furnitureUpgrades: { finishId: 'warm_linen' },
        };
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify(jsonOut) }] } }],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 80, totalTokenCount: 180 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const gemini = new GeminiProvider({
      apiKey: 'AIzaSyFakeUnitTestKeyNotARealSecret0000',
      model: 'gemini-4-hydrogen',
      fetchImplementation: mockFetch,
    });

    server = createBackendServer({ gemini });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;
    const headers = {
      Authorization: `Bearer ${createDemoSession().token}`,
      'Content-Type': 'application/json',
    };

    const statusRes = await fetch(`${base}/api/ai/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = await statusRes.json();
    expect(statusJson).toMatchObject({
      configured: true,
      textModel: 'gemini-4-hydrogen',
      imageModel: 'gemini-nano-banana-2.1',
    });

    // Auth guard check
    const unauth = await fetch(`${base}/api/projects/p1/ai/design-interior`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Modern oak' }),
    });
    expect(unauth.status).toBe(401);

    const intRes = await fetch(`${base}/api/projects/p1/ai/design-interior`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt: 'Warm Indian Luxury Penthouse', rooms: [{ id: 'r1', name: 'Living Room', type: 'living' }] }),
    });
    expect(intRes.status).toBe(200);
    const intJson = await intRes.json();
    expect(intJson.interiorTheme).toBe('warm_minimalist');
    expect(intJson.model).toBe('gemini-4-hydrogen');

    const extRes = await fetch(`${base}/api/projects/p1/ai/design-exterior`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prompt: 'South Mumbai limestone tower' }),
    });
    expect(extRes.status).toBe(200);
    expect((await extRes.json()).cityStyleId).toBe('mumbai_worli_sky_tower');

    const renderRes = await fetch(`${base}/api/projects/p1/ai/photoreal-render`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: PNG_B64, viewType: 'interior', mood: 'ue5_ultra' }),
    });
    expect(renderRes.status).toBe(200);
    const renderJson = await renderRes.json();
    expect(renderJson.model).toBe('gemini-nano-banana-2.1');
    expect(renderJson.renderedDataUrl).toContain('data:image/png;base64,');
    expect(await (await fetch(`${base}/api/ai/status`)).json()).toMatchObject({ imageStatus: 'REACHABLE' });

    const structRes = await fetch(`${base}/api/projects/p1/ai/structural-advisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ metrics: { bestScore: 92, maxDc: 0.855, concreteGrade: 'M35' } }),
    });
    expect(structRes.status).toBe(200);
    expect((await structRes.json()).riskStatus).toBe('SAFE_OPTIMIZED');

    const bimRes = await fetch(`${base}/api/projects/p1/ai/bim-advisor`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ metrics: { bimScore: 100, hardClashes: 0 } }),
    });
    expect(bimRes.status).toBe(200);
    expect((await bimRes.json()).costSavingOpportunities.length).toBeGreaterThan(0);
  });
});
