import type { Polygon } from "@ai-floor-planner/core";

/** Minimum-area enclosing rectangle, measured in the plane of the floor. */
export function orientedDimensions(polygon: Polygon) {
  let area = Infinity,
    shortDim = 0,
    longDim = 0;
  const points = polygon.points;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!,
      q = points[(i + 1) % points.length]!,
      len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 0.001) continue;
    const ux = (q.x - p.x) / len,
      uy = (q.y - p.y) / len;
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity;
    for (const v of points) {
      const u = v.x * ux + v.y * uy,
        n = v.y * ux - v.x * uy;
      left = Math.min(left, u);
      right = Math.max(right, u);
      top = Math.min(top, n);
      bottom = Math.max(bottom, n);
    }
    const w = right - left,
      h = bottom - top;
    if (w * h < area) {
      area = w * h;
      shortDim = Math.min(w, h);
      longDim = Math.max(w, h);
    }
  }
  return { shortDim, longDim };
}
