import { it, expect } from 'vitest';
import { subtractProjectionCutouts } from '../building-scene-projector';
import { readFileSync } from 'node:fs';
const coordinates: number[][][] = JSON.parse(
  readFileSync(new URL('./arc-slab.json', import.meta.url), 'utf8'),
);

// Full-precision slab of applied option C. Three of its 24 openings suffice
// to reproduce the ring recursion before any vertex reaches Three.js.
it('keeps every opening in a radial slab when the combined sweep recurses', () => {
  const [outer, ...holes] = coordinates.map((row) => ({
    points: row.map((pair) => ({ x: pair[0]!, y: pair[1]! })),
  }));
  const before = JSON.stringify(coordinates);
  const polygons = subtractProjectionCutouts(outer!, holes);
  const area = polygons
    .flat()
    .reduce(
      (sum, ring) =>
        sum + ring.slice(1).reduce((a, [x, y], i) => a + (ring[i]![0] * y - ring[i]![1] * x) / 2, 0),
      0,
    );
  expect(polygons).toHaveLength(1);
  expect(Math.abs(area - 801061707.4621489)).toBeLessThan(0.001);
  expect(JSON.stringify(coordinates)).toBe(before);
});
