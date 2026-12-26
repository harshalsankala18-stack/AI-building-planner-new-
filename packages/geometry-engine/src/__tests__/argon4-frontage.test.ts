import { expect, it } from 'vitest';
import type { Floor } from '@ai-floor-planner/core';
import { measureFlatAreaComponents } from '../flat-area-components';

function triangle(spill = 0) {
  const a = { x: 33623.062481981484, y: 21928.273113102656 + spill };
  const b = { x: 22972.84694086105, y: 30957.803680574325 + spill };
  const boundary = { points: [a, b, { x: b.x - 5000, y: b.y - 6000 }, { x: a.x - 5000, y: a.y - 6000 }] };
  return {
    boundary: {
      points: [
        { x: 7000, y: 5500 },
        { x: 53000, y: 5500 },
        { x: 7000, y: 44500 },
      ],
    },
    rooms: [],
    walls: [],
    apartmentUnits: [{ id: 'A', boundary }],
  } as unknown as Floor;
}
it('nodes the diagonal at unit frontages without altering the plan or its gross area', () => {
  const floor = triangle(),
    input = JSON.stringify(floor);
  const result = measureFlatAreaComponents(floor, true);
  expect(result.issues).toEqual([]);
  expect(result.gross.value()).toBeCloseTo((46000 * 39000) / 2, 4);
  expect(JSON.stringify(floor)).toBe(input);
});
it.each([1e-5, 0.01, 1])('still rejects a %s mm overhang', (spill) => {
  expect(measureFlatAreaComponents(triangle(spill)).issues).toContain(
    'Unit boundaries overlap or leave the floor.',
  );
});
it('still rejects shared ownership', () => {
  const f = triangle();
  const copy = { ...f, apartmentUnits: [...f.apartmentUnits!, { ...f.apartmentUnits![0]!, id: 'B' }] };
  expect(measureFlatAreaComponents(copy).issues).toContain('Unit boundaries overlap or leave the floor.');
});
