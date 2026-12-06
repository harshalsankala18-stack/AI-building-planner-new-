import {
  RoomType,
  type BalconyGeometry,
  type Floor,
  type Point,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import {
  polygonArea,
  polygonSignedArea,
  isValidPolygon,
  containsPolygon,
  polygonBoundingBox,
} from '@ai-floor-planner/geometry-engine';

type Arc = NonNullable<Room['balconyCurve']>['arcs'][number];
function threePointArc(start: Point, mid: Point, end: Point): Arc {
  const x = mid.x - start.x,
    y = mid.y - start.y,
    u = end.x - start.x,
    v = end.y - start.y;
  const den = 2 * (x * v - y * u);
  const cx = ((x * x + y * y) * v - (u * u + v * v) * y) / den;
  const cy = (x * (u * u + v * v) - u * (x * x + y * y)) / den;
  return {
    start,
    mid,
    end,
    center: { x: start.x + cx, y: start.y + cy },
    radius: Math.hypot(cx, cy),
  };
}
function arcPoints(arc: Arc) {
  const angle = (p: Point) =>
    Math.atan2(p.y - arc.center.y, p.x - arc.center.x);
  const tau = 2 * Math.PI,
    start = angle(arc.start),
    pos = (a: number) => (a - start + tau) % tau;
  const sweep =
    pos(angle(arc.mid)) <= pos(angle(arc.end))
      ? pos(angle(arc.end))
      : pos(angle(arc.end)) - tau;
  const count = Math.max(4, Math.ceil((Math.abs(sweep) * arc.radius) / 250));
  return Array.from({ length: count + 1 }, (_, i) => {
    if (i === 0) return arc.start;
    if (i === count) return arc.end;
    return {
      x: arc.center.x + arc.radius * Math.cos(start + (sweep * i) / count),
      y: arc.center.y + arc.radius * Math.sin(start + (sweep * i) / count),
    };
  });
}
export function curveBalconies(
  floor: Floor,
  geometry?: BalconyGeometry,
): Floor {
  if (!geometry || geometry === 'straight') return floor;
  const changed = new Map<string, Wall[]>();
  const holes = [...(floor.voidBoundaries ?? [])];
  const openings = new Set(
    [...floor.doors, ...floor.windows].map((o) => o.wallId),
  );
  const rooms = floor.rooms.map((r) => {
    if (r.type !== RoomType.Balcony) return r;
    const points = r.boundary.points;
    const choices = points
      .flatMap((a, i) => {
        const b = points[(i + 1) % points.length]!,
          len = Math.hypot(b.x - a.x, b.y - a.y);
        const coincides = (p: Point, q: Point) =>
          Math.hypot(p.x - q.x, p.y - q.y) < 1;
        const wall = floor.walls.find(
          (w) =>
            w.roomIds.length === 1 &&
            w.roomIds[0] === r.id &&
            !openings.has(w.id) &&
            ((coincides(a, w.startPoint) && coincides(b, w.endPoint)) ||
              (coincides(b, w.startPoint) && coincides(a, w.endPoint))),
        );
        return wall && len >= 1500 ? [{ a, b, i, len, wall }] : [];
      })
      .sort((a, b) => b.len - a.len);
    const edge = choices[0];
    if (!edge) {
      // A serpentine balcony can have its only exterior edge occupied by its
      // access door. Preserve the requested geometry intent until the CAD
      // editor can split that hosted opening and redraw the parapet safely.
      return { ...r, balconyCurve: { geometry, arcBulgeMm: 0, arcs: [] } };
    }
    const { a, b, i, len, wall } = edge,
      ux = (b.x - a.x) / len,
      uy = (b.y - a.y) / len;
    const sign = polygonSignedArea(r.boundary) > 0 ? 1 : -1;
    const bulge = 600;
    // Recess the glass edge into the slab so the curved balcony stays inside the plot.
    const at = (t: number, n: number) => ({
      x: a.x + (b.x - a.x) * t - sign * uy * n,
      y: a.y + (b.y - a.y) * t + sign * ux * n,
    });
    const arcs: Arc[] = [];
    if (geometry === 'curved_arc')
      arcs.push(threePointArc(a, at(0.5, bulge), b));
    else {
      const profile = (t: number) =>
        at(t, (bulge * (1 - Math.cos(2 * Math.PI * t))) / 2);
      for (let n = 0; n < 4; n++)
        arcs.push(
          threePointArc(
            profile(n / 4),
            profile((n + 0.5) / 4),
            profile((n + 1) / 4),
          ),
        );
    }
    const chain = arcs.flatMap((arc) => arcPoints(arc).slice(0, -1)).concat(b);
    const boundary = {
      points: [
        ...points.slice(0, i),
        ...chain.slice(0, -1),
        ...points.slice(i + 1),
      ],
    };
    if (
      !isValidPolygon(boundary) ||
      !containsPolygon(r.boundary, { points: chain })
    )
      return r;
    const arcGroupId = r.id + '-balcony-rail';
    changed.set(
      wall.id,
      chain
        .slice(1)
        .map((end, j) => ({
          ...wall,
          startPoint: chain[j]!,
          endPoint: end,
          id: arcGroupId + '-' + j,
          wallCurve: 'arc_chord',
          arcGroupId,
          boundaryRole: 'PARAPET',
          wallUse: 'BALCONY',
          heightMm: 1100,
        })),
    );
    holes.push({ points: chain });
    return {
      ...r,
      boundary,
      ...polygonBoundingBox(boundary),
      area: polygonArea(boundary),
      balconyCurve: { geometry, arcBulgeMm: bulge, arcs },
    };
  });
  return {
    ...floor,
    rooms,
    voidBoundaries: holes,
    walls: floor.walls.flatMap((w) => changed.get(w.id) ?? [w]),
  };
}
