import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareSilhouettes } from './argon4-silhouette.mjs';
function rect(x, y, w, h) {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}
const outline = rect(0, 0, 6000, 5000);
test('internal seams and duplicate occupancy never increase area', () => {
  const m = compareSilhouettes(
    [rect(0, 0, 3000, 5000), rect(3000, 0, 3000, 5000), rect(100, 100, 800, 800)],
    { outline, courts: [] },
  );
  assert.equal(m.iou, 1);
  assert.equal(m.occupiedM2, 30);
  assert.equal(m.actualToSketch.maxMm, 0);
});
test('a missing court fails even with an identical perimeter', () => {
  const m = compareSilhouettes([outline], { outline, courts: [rect(2000, 1000, 2000, 3000)] });
  assert.equal(m.iou, 0.8);
  assert.ok(m.sketchToActual.p95Mm > 1000);
  assert.equal(m.actualToSketch.maxMm, 0);
});
test('a narrow extension shows up in the reverse measurement', () => {
  const m = compareSilhouettes([outline, rect(6000, 0, 2000, 100)], { outline, courts: [] });
  assert.ok(m.iou > 0.95);
  assert.ok(m.actualToSketch.maxMm >= 2000);
});
