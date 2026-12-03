import type { Floor, Point, Polygon, Room } from '@ai-floor-planner/core';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';

export function isOpenVoid(room: Room): boolean {
  return (
    room.type === 'ots' ||
    (room.openToSky === true && room.type !== 'balcony' && room.type !== 'terrace') ||
    room.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    room.spaceUse === 'VOID' ||
    room.tags?.includes('recess:perimeter') ||
    /courtyard|setback.recess/i.test(room.type)
  );
}
const ring = (p: Polygon): Ring => p.points.map(({ x, y }) => [x, y]);
export function occupiedFloorPlate(floor: Floor, support?: MultiPolygon): MultiPolygon {
  const rooms = floor.rooms.filter(
    (r) => !isOpenVoid(r) && r.boundary.points.length >= 3,
  );
  const outline =
    floor.boundary.points.length >= 3 ? [ring(floor.boundary)] : [];
  const cells = rooms.map((r) => [ring(r.boundary)]);
  let plate: MultiPolygon = cells.length
    ? clip.union(cells[0]!, ...cells.slice(1))
    : [];
  if (outline.length)
    plate = !floor.rooms.length ? [outline] : clip.intersection(plate, outline);
  if (support) plate = clip.intersection(plate, support);
  const holes = [
    ...(floor.voidBoundaries ?? []),
    ...floor.rooms.filter(isOpenVoid).map((r) => r.boundary),
  ]
    .filter((p) => p.points.length >= 3)
    .map((p) => [ring(p)]);
  return holes.length ? clip.difference(plate, ...holes) : plate;
}
export function plateContains(
  plate: MultiPolygon,
  x: number,
  y: number,
): boolean {
  function inside(points: Ring) {
    let hit = false;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1]!,
        [bx, by] = points[i]!;
      if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
        hit = !hit;
    }
    return hit;
  }
  return plate.some(
    ([outer, ...holes]) => outer && inside(outer) && !holes.some(inside),
  );
}
export function plateRings(plate: MultiPolygon): Point[][] {
  return plate.flatMap((poly) =>
    poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))),
  );
}

// Split a canonical centreline wherever it enters or leaves a wing. Sample both
// sides at 0.01 mm so coincident facade lines belong to the adjacent built space.
export function clipPlateSegment(
  plate: MultiPolygon,
  a: Point,
  b: Point,
): Array<{ startPoint: Point; endPoint: Point }> {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  if (!length) return [];
  const ts = new Set([0, 1]);
  const add = (t: number) => {
    if (t > 0 && t < 1) ts.add(t);
  };
  for (const polygon of plate)
    for (const ring of polygon)
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = ring[i - 1]!,
          [xx, yy] = ring[i]!;
        const ex = xx - x,
          ey = yy - y,
          den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-7) {
          if (Math.abs((x - a.x) * dy - (y - a.y) * dx) < 1e-6) {
            add(((x - a.x) * dx + (y - a.y) * dy) / (length * length));
            add(((xx - a.x) * dx + (yy - a.y) * dy) / (length * length));
          }
        } else {
          const u = ((x - a.x) * dy - (y - a.y) * dx) / den;
          if (u >= 0 && u <= 1) add(((x - a.x) * ey - (y - a.y) * ex) / den);
        }
      }
  const sorted = [...ts].sort((x, y) => x - y),
    result = [];
  const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted[i - 1]!,
      hi = sorted[i]!,
      mid = at((lo + hi) / 2),
      nx = (dy / length) * 0.01,
      ny = (-dx / length) * 0.01;
    if (
      (hi - lo) * length > 0.001 &&
      (plateContains(plate, mid.x + nx, mid.y + ny) ||
        plateContains(plate, mid.x - nx, mid.y - ny))
    )
      result.push({ startPoint: at(lo), endPoint: at(hi) });
  }
  return result;
}
