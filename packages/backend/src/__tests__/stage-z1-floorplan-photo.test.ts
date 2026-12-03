import { it, expect } from 'vitest';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { createBackendServer } from '../server.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
it('authenticates and validates whole-floor and single-flat image requests against stored geometry', async () => {
  const building = createMockCanonicalBuilding(),
    base = building.floors[0]!,
    first = base.rooms[0]!;
  const floor = {
    ...base,
    rooms: [
      { ...first, unitId: 'flat_01', name: 'RoomOne' },
      { ...first, id: 'other', unitId: 'flat_02', name: 'RoomTwo' },
    ],
  };
  registerProjectBuilding('z1-scope-test', { ...building, floors: [floor] });
  let prompt = '';
  // Valid 1-bit PNG fixtures at the two supported crop sizes.
  const images = [
    'iVBORw0KGgoAAAANSUhEUgAABkAAAASwAQAAAACLers6AAADwUlEQVR42u3PAQ0AAAwCIPuX1gQv8EED0iciIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIiIichsPBA071ZLHWAAAAABJRU5ErkJggg==',
    'iVBORw0KGgoAAAANSUhEUgAABXgAAASwAQAAAABpvB/3AAADTElEQVR42u3OAQ0AAAwCIPuX1hzfIQHpLfH19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fX19fV99R1HVkuQKuEj0gAAAABJRU5ErkJggg==',
  ];
  const provider = new GeminiProvider({
    apiKey: 'unit-test',
    fetchImplementation: async (url, init) => {
      expect(String(url)).toContain('gemini-nano-banana-2.1');
      const body = JSON.parse(String(init?.body));
      prompt = body.contents[0].parts.find(
        (p: { text?: string }) => p.text,
      ).text;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { inlineData: { mimeType: 'image/png', data: images[0] } },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    },
  });
  const server = createBackendServer({ gemini: provider });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const url =
      'http://127.0.0.1:' +
      (server.address() as { port: number }).port +
      '/api/projects/z1-scope-test/ai/floorplan-to-3d-photo';
    const token = createDemoSession().token;
    const post = (data: object, auth = true) =>
      fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(auth ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(data),
      });
    const data = {
      floorId: floor.id,
      renderScope: 'whole_floor',
      anglePreset: 'isometric_45_front',
      backdrop: 'dark_obsidian',
      interiorStyle: 'warm_editorial_glow',
      croppedPlanPngBase64: images[0],
    };
    expect((await post(data, false)).status).toBe(401);
    expect((await post(data)).status).toBe(200);
    expect(prompt).toContain('RoomTwo');
    const flat = {
      ...data,
      renderScope: 'single_flat',
      unitId: 'flat_01',
      croppedPlanPngBase64: images[1],
    };
    expect((await post(flat)).status).toBe(200);
    expect(prompt).toContain('RoomOne');
    expect(prompt).not.toContain('RoomTwo');
    expect((await post({ ...flat, unitId: 'unknown' })).status).toBe(404);
    expect(
      (await post({ ...flat, croppedPlanPngBase64: images[0] })).status,
    ).toBe(400);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
