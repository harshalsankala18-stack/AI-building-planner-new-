import { expect, it } from 'vitest';
import { localFurnitureSize } from '../models/furniture-plan';

it.each([90, 270, -90, 450])('restores local axes only at quarter turns, %i°', (rotationDeg) => {
  const size = { widthMm: 850, depthMm: 2100, rotationDeg };
  expect(localFurnitureSize(size)).toEqual({ width: 2100, depth: 850 });
  for (const angle of [rotationDeg + 0.01, 42, 158, 180, 275, 300, 0])
    expect(localFurnitureSize({ ...size, rotationDeg: angle })).toEqual({ width: 850, depth: 2100 });
});
