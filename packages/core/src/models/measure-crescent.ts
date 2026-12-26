import type { Floor } from '../types/building';
import type { Point } from '../types/geometry';

// Reconstruct the version-one design frame from apartment extremes, without
// using cached CAD curves, the perimeter outline, shape labels or world axes.
export function measureCrescentBays(floor: Floor) {
  const units = floor.apartmentUnits ?? [];
  const vertices = units.flatMap((u) => u.boundary.points);
  if (units.length < 2 || vertices.length < 6 || vertices.length > 2048) return null;
  let width = 0,
    a = vertices[0]!,
    b = a;
  for (let i = 0; i < vertices.length; i++)
    for (let j = 0; j < i; j++) {
      const p = vertices[i]!,
        q = vertices[j]!;
      const length = Math.hypot(p.x - q.x, p.y - q.y);
      if (length > width) {
        width = length;
        a = p;
        b = q;
      }
    }
  const halfAngle = (28 * Math.PI) / 180;
  const radius = width / (2 * Math.sin(halfAngle));
  const inner = radius - 13200;
  if (!Number.isFinite(radius) || inner <= 2400) return null;
  const dx = (b.x - a.x) / width,
    dy = (b.y - a.y) / width;
  for (const sign of [-1, 1]) {
    const nx = -sign * dy,
      ny = sign * dx;
    const cx = (a.x + b.x) / 2 + nx * radius * Math.cos(halfAngle);
    const cy = (a.y + b.y) / 2 + ny * radius * Math.cos(halfAngle);
    const dist = (p: Point) => Math.hypot(p.x - cx, p.y - cy);
    const angle = (p: Point) =>
      Math.atan2((p.x - cx) * dx + (p.y - cy) * dy, -(p.x - cx) * nx - (p.y - cy) * ny);
    const onRim = (p: Point) => Math.abs(dist(p) - radius) < 0.01;
    const errors: number[] = [];
    const spans = units.map((u) => {
      const corners = u.boundary.points;
      const rim = corners
        .filter(onRim)
        .map(angle)
        .sort((x, y) => x - y);
      const rear = corners
        .filter((p) => Math.abs(dist(p) - inner) < 0.01)
        .map(angle)
        .sort((x, y) => x - y);
      if (rim.length < 3 || rear.length !== 2 || rim.length + 2 !== corners.length) return null;
      const lo = rim[0]!,
        hi = rim[rim.length - 1]!;
      if (
        (hi - lo) * inner < 7600 ||
        Math.max(Math.abs(rear[0]! - lo), Math.abs(rear[1]! - hi)) * radius > 0.01
      )
        return null;
      // Require the actual room edges, including habitable rooms, to form
      // the whole outer wall. A curved railing on a rectangular flat fails.
      const edges: { from: number; to: number }[] = [];
      let habitableMm = 0;
      for (const r of floor.rooms.filter((r) => r.unitId === u.id && !r.openToSky)) {
        const ps = r.boundary.points;
        for (let i = 0; i < ps.length; i++) {
          const p = ps[i]!,
            q = ps[(i + 1) % ps.length]!;
          if (!onRim(p) || !onRim(q)) continue;
          const from = Math.min(angle(p), angle(q)),
            to = Math.max(angle(p), angle(q));
          edges.push({ from, to });
          if (r.type === 'living' || r.type === 'bedroom') habitableMm += (to - from) * radius;
        }
      }
      if (habitableMm < 1000) return null;
      let at = lo;
      for (const { from, to } of edges.sort((l, r) => l.from - r.from)) {
        if (Math.abs(from - at) * radius > 0.01) return null;
        errors.push(radius * (1 - Math.cos((to - from) / 2)));
        at = to;
      }
      if (Math.abs(at - hi) * radius > 0.01) return null;
      return { lo, hi, habitableMm };
    });
    if (spans.some((s) => !s)) continue;
    const bays = spans.filter((s) => s !== null).sort((x, y) => x.lo - y.lo);
    if (
      Math.max(Math.abs(bays[0]!.lo + halfAngle), Math.abs(bays[bays.length - 1]!.hi - halfAngle)) * radius >
      0.01
    )
      continue;
    const gaps = bays.slice(1).map((s, i) => (s.lo - bays[i]!.hi) * inner);
    if (gaps.some((g) => Math.abs(g - 1800) > 0.01)) continue;
    errors.sort((a, b) => a - b);
    return {
      radiusMm: radius,
      maxChordErrorMm: errors[errors.length - 1]!,
      p95ChordErrorMm: errors[Math.ceil(errors.length * 0.95) - 1]!,
      gaps,
      bays,
    };
  }
  return null;
}
