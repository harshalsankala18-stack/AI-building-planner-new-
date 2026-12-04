import {
  isIndianFloorPlate,
  type BuildingShape,
  type Floor,
  type Point,
  type Polygon,
  type Wall,
} from '@ai-floor-planner/core';
import {
  createWingMap,
  polygonArea,
  polygonBoundingBox,
} from '@ai-floor-planner/geometry-engine';

export function mapWingFloor(
  floor: Floor,
  shape: BuildingShape,
  box: { x: number; y: number; w: number; h: number },
  core?: { x: number; y: number; w: number; h: number },
  targetOutline?: Polygon,
  alignedCoreCenter?: Point,
): Floor {
  if (
    !isIndianFloorPlate(shape) ||
    shape === 'o_shape_donut' ||
    shape === 'c_shape_courtyard'
  )
    return floor;
  const mesh = createWingMap(
    shape,
    box,
    core,
    targetOutline,
    alignedCoreCenter,
  );
  type Host = { wall: Wall; start: number; end: number };
  const segments = new Map<string, Host[]>();
  const walls = floor.walls.flatMap((w) => {
    const divided = mesh.line(w.startPoint, w.endPoint, true);
    const chain = divided.filter((q, i) => {
      if (!i || i === divided.length - 1) return true;
      const a = divided[i - 1]!.point,
        b = divided[i + 1]!.point;
      return (
        Math.abs(
          (q.point.x - a.x) * (b.y - q.point.y) -
            (q.point.y - a.y) * (b.x - q.point.x),
        ) > 0.01
      );
    });
    const hosts = chain.slice(1).map((b, i) => ({
      start: chain[i]!.t,
      end: b.t,
      wall: {
        ...w,
        id: i ? w.id + '-wing-' + i : w.id,
        startPoint: chain[i]!.point,
        endPoint: b.point,
      },
    }));
    segments.set(w.id, hosts);
    return hosts.map((h) => h.wall);
  });
  function opening<
    T extends { wallId: string; position: Point; width: number },
  >(o: T) {
    const w = floor.walls.find((w) => w.id === o.wallId);
    if (!w) return { ...o, position: mesh.map(o.position) };
    const dx = w.endPoint.x - w.startPoint.x,
      dy = w.endPoint.y - w.startPoint.y;
    // Parking openings can be offset from the source wall centerline. Their
    // station along the wall is authoritative, including on a diagonal wing.
    const station = Math.max(
      0,
      Math.min(
        1,
        ((o.position.x - w.startPoint.x) * dx +
          (o.position.y - w.startPoint.y) * dy) /
          (dx * dx + dy * dy),
      ),
    );
    const hosts = segments.get(w.id)!;
    const length = (h: Host) =>
      Math.hypot(
        h.wall.endPoint.x - h.wall.startPoint.x,
        h.wall.endPoint.y - h.wall.startPoint.y,
      );
    const distance = (h: Host) =>
      Math.max(0, h.start - station, station - h.end);
    const suitable = hosts.filter((h) => length(h) >= o.width + 200);
    const host = suitable.length
      ? suitable.sort((a, b) => distance(a) - distance(b))[0]!
      : hosts.slice().sort((a, b) => length(b) - length(a))[0]!;
    const a = host.wall.startPoint,
      b = host.wall.endPoint,
      len = length(host);
    const width = Math.min(o.width, Math.max(0, len - 200));
    const inset = Math.min(len / 2, width / 2 + 100) / len;
    const along = (station - host.start) / (host.end - host.start);
    const f = Math.max(inset, Math.min(1 - inset, along));
    return {
      ...o,
      wallId: host.wall.id,
      width,
      widthMm: width,
      position: { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f },
    };
  }
  const rooms = floor.rooms.map((r) => {
    const boundary = mesh.polygon(r.boundary);
    return {
      ...r,
      boundary,
      ...polygonBoundingBox(boundary),
      area: polygonArea(boundary),
    };
  });
  return {
    ...floor,
    buildingShape: shape,
    boundary: mesh.polygon(floor.boundary),
    rooms,
    walls,
    doors: floor.doors.map(opening),
    windows: floor.windows.map(opening),
    apartmentUnits: floor.apartmentUnits?.map((u) => ({
      ...u,
      boundary: mesh.polygon(u.boundary),
    })),
    voidBoundaries: floor.voidBoundaries?.map(mesh.polygon),
    columns: floor.columns.map((c) => ({
      ...c,
      position: mesh.map({
        x: Math.max(box.x, Math.min(box.x + box.w, c.position.x)),
        y: Math.max(box.y, Math.min(box.y + box.h, c.position.y)),
      }),
    })),
  };
}
