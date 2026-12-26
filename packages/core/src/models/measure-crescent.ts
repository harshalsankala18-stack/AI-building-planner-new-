import type { Floor } from '../types/building';
import type { Point } from '../types/geometry';

// Reconstruct the version-one design frame from apartment extremes, without
// using cached CAD curves, the perimeter outline, shape labels or world axes.
export function measureCrescentBays(floor: Floor) {
  const units = floor.apartmentUnits ?? [];
  const vertices = units.flatMap((u) => u.boundary.points);
  if (units.length < 2 || vertices.length < 6 || vertices.length > 2048) return null;
  // On a shallow band the longest diagonal exceeds the outer chord.
  // Both ends of a rear chord touch a radial divider. Exclude only
  // these endpoints from the chord search and still verify every corner.
  const outer=units.flatMap(u=>{
    const ps=u.boundary.points;
    const radial=ps.map((p,i)=>{
      const q=ps[(i+1)%ps.length]!;
      return Math.abs(Math.hypot(p.x-q.x,p.y-q.y)-13200)<0.01;
    });
    const rear=new Set<Point>();
    for(let i=0;i<ps.length;i++){
      if(radial[(i+ps.length-1)%ps.length]&&radial[(i+1)%ps.length]){
        rear.add(ps[i]!);rear.add(ps[(i+1)%ps.length]!);
      }
    }
    return ps.filter(p=>!rear.has(p));
  });
  let width = 0,
    a = vertices[0]!,
    b = a;
  for (let i = 0; i < outer.length; i++)
    for (let j = 0; j < i; j++) {
      const p = outer[i]!,
        q = outer[j]!;
      const length = Math.hypot(p.x - q.x, p.y - q.y);
      if (length > width) {
        width = length;
        a = p;
        b = q;
      }
    }
  if (!(width > 0)) return null;
  const dx = (b.x - a.x) / width,
    dy = (b.y - a.y) / width;
  for (const sign of [-1, 1]) {
    const nx = -sign * dy,
      ny = sign * dx;
    // Recover the perpendicular bisector offset from a third outer-rim
    // vertex. It need not lie halfway along the chord (central OTS).
    const midX = (a.x + b.x) / 2,
      midY = (a.y + b.y) / 2;
    const rise = (p: Point) => (midX - p.x) * nx + (midY - p.y) * ny;
    const apex = vertices.reduce((l, r) => (rise(l) > rise(r) ? l : r));
    const h = rise(apex);
    if (h <= 0) continue;
    const tangent = (apex.x - midX) * dx + (apex.y - midY) * dy;
    const offset = ((width * width) / 4 - tangent * tangent - h * h) / (2 * h);
    const radius = Math.hypot(width / 2, offset);
    const halfAngle = Math.atan2(width / 2, offset);
    const inner = radius - 13200;
    if (
      !Number.isFinite(radius) ||
      inner <= 2400 ||
      halfAngle < Math.PI / 72 - 1e-9 ||
      halfAngle > (Math.PI * 4) / 9 + 1e-9
    )
      continue;
    const cx = midX + nx * offset,
      cy = midY + ny * offset;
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
        2 * inner * Math.sin((hi - lo) / 2) < 7600 ||
        2400 - inner * (1 - Math.cos((hi - lo) / 2)) < 1500 ||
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
      sweepDeg: (halfAngle * 360) / Math.PI,
      radiusMm: radius,
      maxChordErrorMm: errors[errors.length - 1]!,
      p95ChordErrorMm: errors[Math.ceil(errors.length * 0.95) - 1]!,
      gaps,
      bays,
    };
  }
  return null;
}
