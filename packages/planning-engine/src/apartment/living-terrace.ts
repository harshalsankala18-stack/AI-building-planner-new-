import clip, { type Ring } from "polygon-clipping";
import {
  RoomType,
  type Point,
  type Polygon,
  type Room,
} from "@ai-floor-planner/core";
import {
  polygonArea,
  polygonBoundingBox,
} from "@ai-floor-planner/geometry-engine";

const ring = (polygon: Polygon): Ring => polygon.points.map((p) => [p.x, p.y]);
const polygon = (r: Ring): Polygon => ({
  points: r.slice(0, -1).map(([x, y]) => ({ x, y })),
});
function update(room: Room, boundary: Polygon): Room {
  return {
    ...room,
    boundary,
    ...polygonBoundingBox(boundary),
    area: polygonArea(boundary),
  };
}
/** Length of the longest common straight wall, excluding point contacts. */
export function frontage(a: Polygon, b: Polygon) {
  let length = 0;
  for (const [i, p] of a.points.entries()) {
    const q = a.points[(i + 1) % a.points.length]!,
      dx = q.x - p.x,
      dy = q.y - p.y,
      len = Math.hypot(dx, dy);
    if (len < 1) continue;
    const station = (v: Point) => ((v.x - p.x) * dx + (v.y - p.y) * dy) / len;
    const distance = (v: Point) =>
      Math.abs((v.x - p.x) * dy - (v.y - p.y) * dx) / len;
    for (const [j, r] of b.points.entries()) {
      const s = b.points[(j + 1) % b.points.length]!;
      if (distance(r) > 1 || distance(s) > 1) continue;
      const lo = station(r),
        hi = station(s);
      length = Math.max(
        length,
        Math.min(len, Math.max(lo, hi)) - Math.max(0, Math.min(lo, hi)),
      );
    }
  }
  return length;
}

/** Extend an adjoining sit-out into the surplus end of a living hall. Keep
 * every required door frontage and the entire partition inside the unit. */
export function extendLivingTerrace(
  hall: Room,
  decks: Room[],
  neighbours: { room: Room; width: number }[],
  limit: number,
) {
  const { x, y, width, height } = polygonBoundingBox(hall.boundary);
  const alongX = width > height,
    span = Math.max(width, height),
    across = Math.min(width, height);
  if (span <= 1.85 * across && polygonArea(hall.boundary) <= limit * 1e6)
    return;
  const low = alongX ? x : y;
  for (const deck of decks.filter(
    (r) =>
      r.type === RoomType.Balcony && frontage(r.boundary, hall.boundary) > 900,
  )) {
    const deckLow = alongX ? deck.x : deck.y;
    const fromStart =
      deckLow + (alongX ? deck.width : deck.height) / 2 < low + span / 2;
    const edges = hall.boundary.points.map((p) => (alongX ? p.x : p.y));
    const keep = Math.min(across * 1.8, (limit * 1e6) / across);
    edges.push(low + (fromStart ? span - keep : keep));
    const cuts = [...new Set(edges)]
      .filter((v) => v > low + 300 && v < low + span - 300)
      .sort((a, b) => (fromStart ? a - b : b - a));
    for (const cut of cuts) {
      const xmin = alongX && !fromStart ? cut : x - 1,
        ymin = !alongX && !fromStart ? cut : y - 1;
      const xmax = alongX && fromStart ? cut : x + width + 1,
        ymax = !alongX && fromStart ? cut : y + height + 1;
      const mask: Ring = [
        [xmin, ymin],
        [xmax, ymin],
        [xmax, ymax],
        [xmin, ymax],
        [xmin, ymin],
      ];
      const kept = clip.difference([ring(hall.boundary)], [mask]),
        strip = clip.intersection([ring(hall.boundary)], [mask]);
      if (
        kept.length !== 1 ||
        kept[0]!.length !== 1 ||
        strip.length !== 1 ||
        strip[0]!.length !== 1
      )
        continue;
      const rest = polygon(kept[0]![0]!),
        area = polygonArea(rest) / 1e6,
        box = polygonBoundingBox(rest);
      if (
        area < 16 ||
        area > limit ||
        Math.max(box.width, box.height) > 1.85 * Math.min(box.width, box.height)
      )
        continue;
      const joined = clip.union([ring(deck.boundary)], strip);
      if (joined.length !== 1 || joined[0]!.length !== 1) continue;
      const terrace = polygon(joined[0]![0]!);
      // Never inflate an existing balcony beyond a credible residential sit-out
      // (fixes seed2-auto-t_shape 7170x9690 = 748 sq ft balcony / 174% loading).
      if (
        polygonArea(terrace) >
        Math.max(polygonArea(deck.boundary), polygonArea(rest) * 0.65, 22e6)
      )
        continue;
      if (
        neighbours.some(
          ({ room, width: w }) =>
            frontage(rest, room.id === deck.id ? terrace : room.boundary) <
            w + 200,
        )
      )
        continue;
      return [update(hall, rest), update(deck, terrace)] as const;
    }
  }
}
