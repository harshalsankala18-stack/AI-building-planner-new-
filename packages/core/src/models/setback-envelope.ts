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

export function resolveDefaultSetbacks(plotWidthMm: number, plotDepthMm: number) {
  if (plotWidthMm <= 10500 || plotDepthMm <= 16500) {
    const side = plotWidthMm <= 8000 ? 450 : 600;
    return { left: side, right: side, rear: 1200, front: 1500 };
  }
  if (plotWidthMm <= 15000) {
    return { left: 1000, right: 1000, rear: 2000, front: 3000 };
  }
  return { left: 3000, rear: 3000, right: 3000, front: 4500 };
}
