import type { Floor, Point, Room, Wall } from '@ai-floor-planner/core';
import {
  containsPolygon,
  isValidPolygon,
  polygonArea,
  polygonBoundingBox,
  polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';

/** Move a rectangle across a common partition. Both owners receive the same
 * polyline, in opposite directions. Distances are along the original wall. */
export function partitionFrame(wall: Wall) {
  const a = wall.startPoint,
    b = wall.endPoint;
  const length = Math.hypot(b.x - a.x, b.y - a.y),
    ux = (b.x - a.x) / length,
    uy = (b.y - a.y) / length;
  return {
    length,
    at: (s: number, n: number): Point => ({
      x: a.x + s * ux - n * uy,
      y: a.y + s * uy + n * ux,
    }),
    station: (p: Point) => (p.x - a.x) * ux + (p.y - a.y) * uy,
    normal: (p: Point) => (p.y - a.y) * ux - (p.x - a.x) * uy,
  };
}

export function partitionRecess(
  floor: Floor,
  wall: Wall,
  donor: Room,
  receiver: Room,
  lo: number,
  hi: number,
  depth: number,
  movable: string,
) {
  const { at, station, normal, length } = partitionFrame(wall);
  if (lo < 1 || hi > length - 1 || hi <= lo || depth <= 0) return;
  const locate = (r: Room) =>
    r.boundary.points.findIndex((p, i, pts) => {
      const q = pts[(i + 1) % pts.length]!;
      return (
        Math.abs(normal(p)) < 0.1 &&
        Math.abs(normal(q)) < 0.1 &&
        Math.min(station(p), station(q)) <= lo &&
        Math.max(station(p), station(q)) >= hi
      );
    });
  const di = locate(donor),
    ri = locate(receiver);
  if (di < 0 || ri < 0) return;
  const forward = (r: Room, i: number) =>
    station(r.boundary.points[(i + 1) % r.boundary.points.length]!) >
    station(r.boundary.points[i]!);
  const sign =
    Math.sign(polygonSignedArea(donor.boundary)) *
    (forward(donor, di) ? 1 : -1);
  const inset = depth * sign,
    chain = [at(lo, 0), at(lo, inset), at(hi, inset), at(hi, 0)];
  if (!containsPolygon(donor.boundary, { points: chain })) return;
  for (const o of [...floor.doors, ...floor.windows]) {
    if (o.id === movable) continue;
    const s = station(o.position),
      n = normal(o.position) * sign;
    if (
      o.wallId === wall.id
        ? s + o.width / 2 > lo - 100 && s - o.width / 2 < hi + 100
        : s >= lo - 150 && s <= hi + 150 && n >= 0 && n <= depth + 200
    )
      return;
  }
  const splice = (r: Room, i: number) => {
    const path = forward(r, i) ? chain : [...chain].reverse();
    const pts = r.boundary.points;
    const points = [
      ...pts.slice(0, i + 1),
      ...path,
      ...pts.slice(i + 1),
    ].filter((p, i, all) => {
      const q = all[(i + 1) % all.length]!;
      return Math.hypot(p.x - q.x, p.y - q.y) > 0.01;
    });
    const boundary = { points };
    return {
      ...r,
      boundary,
      ...polygonBoundingBox(boundary),
      area: polygonArea(boundary),
    };
  };
  const given = splice(donor, di),
    received = splice(receiver, ri);
  const area = (hi - lo) * depth;
  if (
    !isValidPolygon(given.boundary) ||
    !isValidPolygon(received.boundary) ||
    Math.abs(polygonArea(donor.boundary) - given.area - area) > 1 ||
    Math.abs(received.area - polygonArea(receiver.boundary) - area) > 1
  )
    return;
  const line = [wall.startPoint, ...chain, wall.endPoint];
  const walls = line
    .slice(1)
    .map((q, i) => ({
      ...wall,
      id: wall.id + '-return-' + i,
      startPoint: line[i]!,
      endPoint: q,
    }));
  const rehost = <T extends { wallId: string; position: Point }>(o: T): T =>
    o.wallId === wall.id
      ? {
          ...o,
          wallId:
            walls[
              station(o.position) < lo ? 0 : station(o.position) > hi ? 4 : 2
            ]!.id,
        }
      : o;
  return {
    floor: {
      ...floor,
      rooms: floor.rooms.map((r) =>
        r.id === donor.id ? given : r.id === receiver.id ? received : r,
      ),
      walls: floor.walls.flatMap((w) => (w.id === wall.id ? walls : [w])),
      doors: floor.doors.map(rehost),
      windows: floor.windows.map(rehost),
    },
    given,
    walls,
    inset,
  };
}
