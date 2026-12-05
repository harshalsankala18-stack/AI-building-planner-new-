import type { Floor, Point, Room } from '@ai-floor-planner/core';

/** Perpendicular slab depth measured from the access wall of each facade gallery. */
export function galleryProjections(floor: Floor) {
  const rooms = new Map(floor.rooms.map(room => [room.id, room]));
  const walls = new Map(floor.walls.map(wall => [wall.id, wall]));
  const result = new Map<string, { group: string; depth: number; offset: (point: Point) => number }>();
  for (const room of floor.rooms) {
    if (!room.unitId || room.spaceUse !== 'OUTDOOR' || !['balcony', 'utility'].includes(room.type)) continue;
    const sameFlat = (other?: Room) => other?.unitId === room.unitId && other?.spaceUse === 'UNIT';
    const wall = floor.doors
      .filter(opening => opening.connectsRooms.includes(room.id) &&
        opening.connectsRooms.some(id => sameFlat(rooms.get(id))))
      .map(opening => walls.get(opening.wallId))
      .find((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
    if (!wall) continue;
    const dx = wall.endPoint.x - wall.startPoint.x, dy = wall.endPoint.y - wall.startPoint.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const distance = (point: Point) =>
      ((point.y - wall.startPoint.y) * dx - (point.x - wall.startPoint.x) * dy) / length;
    const offsets = room.boundary.points.map(distance);
    const sign = -Math.min(...offsets) > Math.max(...offsets) ? -1 : 1;
    const offset = (point: Point) => sign * distance(point);
    const angle = Math.atan2(sign * dx, -sign * dy) * 180 / Math.PI;
    const group = room.type + '-' + ((Math.round(angle / 2) + 180) % 180);
    result.set(room.id, { group, depth: Math.max(...room.boundary.points.map(offset)), offset });
  }
  return result;
}

export function galleryDepthVarianceMm(floor: Floor): number {
  const groups = new Map<string, number[]>();
  for (const { group, depth } of galleryProjections(floor).values()) {
    const depths = groups.get(group) ?? [];
    depths.push(depth);
    groups.set(group, depths);
  }
  return Math.max(0, ...Array.from(groups.values(), depths => Math.max(...depths) - Math.min(...depths)));
}
