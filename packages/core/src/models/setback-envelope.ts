import type { Setbacks } from '../types/building';

export function setbackEnvelope(
  plotWidthMm: number,
  plotDepthMm: number,
  setbacks: Setbacks,
) {
  if (
    ![plotWidthMm, plotDepthMm, ...Object.values(setbacks)].every(
      (n) => Number.isFinite(n) && n >= 0,
    )
  ) {
    throw new RangeError(
      'Plot dimensions and setbacks must be finite, non-negative lengths in millimetres.',
    );
  }
  return {
    x: setbacks.left,
    y: setbacks.rear,
    w: plotWidthMm - setbacks.left - setbacks.right,
    h: plotDepthMm - setbacks.front - setbacks.rear,
  };
}
