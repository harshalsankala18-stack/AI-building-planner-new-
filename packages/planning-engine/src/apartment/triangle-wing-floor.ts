import {
  createColumn,
  DoorType,
  RoomType,
  type Floor,
  type MultiSheetApartmentConfig,
  type Point,
  type Polygon,
  type Room,
  type WingEnvelope,
} from "@ai-floor-planner/core";
import {
  polygonArea,
  polygonSignedArea,
} from "@ai-floor-planner/geometry-engine";
import { frameApartment, wingRoom } from "./wing-frame-floor";
import { frameWallsAndDoors, type FrameLink } from "./frame-openings";

type Span = { start: number; end: number };
const plus = (a: Point, b: Point, k: number): Point => ({
  x: a.x + b.x * k,
  y: a.y + b.y * k,
});
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const polygon = (points: Point[]): Polygon =>
  polygonSignedArea({ points }) < 0 ? { points: points.reverse() } : { points };

export function triangleWingFrame(box: WingEnvelope, count: number) {
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x, y: box.y + box.h },
  ];
  const edges = corners.map((a, i) => {
    const b = corners[(i + 1) % 3]!,
      len = Math.hypot(b.x - a.x, b.y - a.y);
    const axis = { x: (b.x - a.x) / len, y: (b.y - a.y) / len },
      normal = { x: -axis.y, y: axis.x };
    return {
      len,
      axis,
      normal,
      at: (u: number, v: number) => plus(plus(a, axis, u), normal, v),
    };
  });
  const angles = edges.map((e, i) =>
    Math.acos(-dot(e.axis, edges[(i + 2) % 3]!.axis)),
  );
  const inradius = (box.w + box.h - Math.hypot(box.w, box.h)) / 2;
  const allocations = [0, 0, 0];
  for (let k = 0; k < count; k++) {
    const next = edges
      .map((e, i) => ({ i, frontage: e.len / (allocations[i]! + 1) }))
      .sort((a, b) => b.frontage - a.frontage)[0]!;
    allocations[next.i]!++;
  }
  // At each tip one band runs through and the adjacent one stops at its inner face.
  // All eight joint configurations have disjoint rectangular apartment bays.
  let best: { spans: Span[]; totalDepth: number; score: number } | undefined;
  const gallery = 1250;
  for (
    let totalDepth = 5300;
    totalDepth <= Math.min(15000, inradius - 1750);
    totalDepth += 100
  ) {
    const coreScale = 1 - totalDepth / inradius,
      cw = box.w * coreScale,
      ch = box.h * coreScale;
    if (
      3900 / cw + 2100 / ch >= 0.98 ||
      1650 / cw + 3750 / ch >= 0.98 ||
      cw < 5650
    )
      continue;
    for (let mask = 0; mask < 8; mask++) {
      const setback = (i: number, through: boolean) =>
        totalDepth /
        (through ? Math.tan(angles[i]!) : Math.tan(angles[i]! / 2));
      const spans = edges.map((e, i) => ({
        start: Math.max(0, setback(i, Boolean(mask & (1 << i)))),
        end:
          e.len -
          Math.max(
            0,
            setback((i + 1) % 3, !Boolean(mask & (1 << (i + 1) % 3))),
          ),
      }));
      const lengths = spans.map(
        (s, i) => (s.end - s.start) / Math.max(1, allocations[i]!),
      );
      if (lengths.some((x) => x < 4500)) continue;
      const depth = totalDepth - gallery;
      const score =
        Math.min(
          ...lengths.map((l) => Math.min(l, 17500) * Math.min(depth, 9000)),
        ) -
        Math.max(0, 6700 - depth) * 4200 -
        Math.max(0, 10800 - Math.min(...lengths)) * 3700;
      if (!best || score > best.score) best = { spans, totalDepth, score };
    }
  }
  if (!best)
    throw new RangeError(
      "The triangular plate cannot fit the apartment bands and an open central atrium.",
    );
  const { spans, totalDepth } = best;
  const inner = (offset: number) =>
    edges.map((e, i) => e.at(offset / Math.tan(angles[i]! / 2), offset));
  return {
    corners,
    edges,
    angles,
    allocations,
    spans,
    totalDepth,
    housingDepth: totalDepth - gallery,
    inradius,
    inner,
  };
}

export function solveTriangleFloor(
  floor: Floor,
  box: WingEnvelope,
  config: MultiSheetApartmentConfig,
) {
  const f = triangleWingFrame(box, config.flatsPerFloor);
  const inner = f.inner(f.totalDepth);
  const outline = polygon(f.corners);
  const rooms: Room[] = [],
    units: NonNullable<Floor["apartmentUnits"]>[number][] = [],
    links: FrameLink[] = [];
  const add = (id: string, name: string, type: RoomType, points: Point[]) => {
    const r = wingRoom(floor, id, type, name, polygon(points));
    rooms.push(r);
    return r;
  };
  const link = (
    a: string,
    b: string,
    type: DoorType,
    width: number,
    id = a + "--" + b,
  ) => links.push({ a, b, type, width, id });
  const origin = inner[0]!,
    coreWidth = inner[1]!.x - origin.x,
    coreDepth = inner[2]!.y - origin.y;
  const point = (x: number, y: number) => ({
    x: origin.x + x,
    y: origin.y + y,
  });
  const lift = 1650;
  const fullStairFits =
    5400 / coreWidth + 3350 / coreDepth <= 1 &&
    lift / coreWidth + (3350 + lift) / coreDepth <= 1 &&
    coreWidth >= 5400 + 1100;
  const stairLength = fullStairFits ? 5400 : 3900,
    stairWidth = fullStairFits ? 3350 : 2100;
  const atriumX = Math.max(stairLength + 1100, coreWidth * 0.62);
  const atriumY = coreDepth * (1 - atriumX / coreWidth);
  if (
    stairLength / coreWidth + stairWidth / coreDepth > 1 ||
    lift / coreWidth + (stairWidth + lift) / coreDepth > 1 ||
    atriumY < 400
  )
    throw new RangeError(
      "The triangular core cannot fit a lift, return stair, and open atrium.",
    );
  const coreRect = (x: number, y: number, w: number, h: number) => [
    point(x, y),
    point(x + w, y),
    point(x + w, y + h),
    point(x, y + h),
  ];
  add(
    "triangle-stair",
    "Central Fire Stair",
    RoomType.Staircase,
    coreRect(0, 0, stairLength, stairWidth),
  );
  add(
    "triangle-lift",
    "Passenger Lift",
    RoomType.Lift,
    coreRect(0, stairWidth, lift, lift),
  );
  const voidRoom = add(
    "triangle-atrium",
    "Central Open-to-Sky Atrium",
    RoomType.Garden,
    [point(atriumX, 0), inner[1]!, point(atriumX, atriumY)],
  );
  Object.assign(voidRoom, {
    openToSky: true,
    spaceUse: "VOID",
    architecturalRole: "OPEN_TO_SKY_VOID",
    tags: ["courtyard:central"],
  });
  const walk = add(
    "triangle-lobby",
    "Central Atrium Lobby",
    RoomType.Corridor,
    [
      point(stairLength, 0),
      point(atriumX, 0),
      point(atriumX, atriumY),
      inner[2]!,
      point(0, stairWidth + lift),
      point(lift, stairWidth + lift),
      point(lift, stairWidth),
      point(stairLength, stairWidth),
    ],
  );
  Object.assign(walk, {
    architecturalRole: "OPEN_CIRCULATION",
    tags: ["circulation:open-gallery"],
  });
  link("triangle-stair", "triangle-lobby", DoorType.OpenPassage, 1200);
  link("triangle-lift", "triangle-lobby", DoorType.Sliding, 900);
  const bySize = Array.from({ length: config.flatsPerFloor }, (_, i) => i).sort(
    (a, b) =>
      parseInt(config.units?.[b]?.bhkType ?? "2BHK") -
      parseInt(config.units?.[a]?.bhkType ?? "2BHK"),
  );
  const bays = f.edges
    .flatMap((_, i) =>
      Array.from({ length: f.allocations[i]! }, (_, k) => ({
        i,
        k,
        frontage: (f.spans[i]!.end - f.spans[i]!.start) / f.allocations[i]!,
      })),
    )
    .sort((a, b) => b.frontage - a.frontage);
  const assigned = bays.map((b, index) => ({
    ...b,
    unitIndex: bySize[index]!,
  }));
  for (const [i, e] of f.edges.entries()) {
    const span = f.spans[i]!;
    const rectangle = (u: number, v: number, w: number, h: number) => [
      e.at(u, v),
      e.at(u + w, v),
      e.at(u + w, v + h),
      e.at(u, v + h),
    ];
    const depth = f.housingDepth,
      galleryWidth = f.totalDepth - depth;
    const entry = "triangle-gallery-" + i,
      lobby = "triangle-lobby";
    const space = (name: string, type: RoomType, points: Point[]) =>
      add("triangle-" + name + "-" + i, name, type, points);
    const gallery = add(
      entry,
      "Open Entrance Gallery",
      RoomType.Corridor,
      rectangle(span.start, depth, span.end - span.start, galleryWidth),
    );
    Object.assign(gallery, {
      architecturalRole: "OPEN_CIRCULATION",
      tags: ["circulation:open-gallery"],
    });
    link(lobby, entry, DoorType.OpenPassage, 1500);
    const n = f.allocations[i]!;
    if (n === 0)
      space(
        "communal-terrace",
        RoomType.Terrace,
        rectangle(span.start, 0, span.end - span.start, depth),
      );
    for (let k = 0; k < n; k++) {
      const length = (span.end - span.start) / n,
        station = span.start + k * length;
      const invert = n === 2 ? k === 1 : i % 2 === 1;
      const along = Math.round(length / 10) * 10,
        cross = Math.round(depth / 10) * 10;
      const at = (x: number, y: number) =>
        e.at(
          station +
            (invert ? length - (x * length) / along : (x * length) / along),
          (y * depth) / cross,
        );
      const bay = frameApartment(
        floor,
        config,
        assigned.find((b) => b.i === i && b.k === k)!.unitIndex,
        along,
        cross,
        at,
        true,
      );
      rooms.push(...bay.rooms);
      units.push(bay.unit);
      bay.doors.forEach((d) =>
        link(d.connectsRooms[0], d.connectsRooms[1], d.type, d.width, d.id),
      );
      link(bay.livingId, entry, DoorType.Single, 1000, "entry_" + bay.unit.id);
    }
  }
  // The two rectangular band ends and their common tip bound the residual
  // outdoor polygon. No bedroom or living hall inherits an acute tip.
  for (const [i, e] of f.edges.entries()) {
    const prev = (i + 2) % 3,
      p = f.edges[prev]!,
      end = f.spans[prev]!.end,
      start = f.spans[i]!.start;

    // A through band terminates at the neighbour's OUTER face; its far
    // corner coincides with that face, leaving a triangle at the very tip.
    const s0 = e.at(start, 0),
      p0 = p.at(end, 0);
    const s1 = e.at(start, f.totalDepth),
      p1 = p.at(end, f.totalDepth);
    const endAtInner = (v: Point) =>
      Math.hypot(v.x - inner[i]!.x, v.y - inner[i]!.y) < 0.01;
    const points = endAtInner(s1)
      ? [f.corners[i]!, p0, p1]
      : [f.corners[i]!, s0, s1];
    const wedge = endAtInner(s1) ? [p1, s0, s1] : [s1, p0, p1];
    for (const [part, vertices] of [points, wedge].entries())
      if (polygonArea({ points: vertices }) > 1) {
        const garden = add(
          "triangle-tip-" + i + "-" + part,
          "Panoramic Sky Garden",
          RoomType.Terrace,
          vertices,
        );
        if (part === 0)
          Object.assign(garden, {
            type: RoomType.Garden,
            name: "Panoramic Sky Planter",
            spaceUse: "SERVICE",
            architecturalRole: "OPEN_TERRACE",
            tags: ["landscaping:planter"],
          });
        else
          Object.assign(garden, {
            type: RoomType.Garden,
            spaceUse: "VOID",
            architecturalRole: "OPEN_TO_SKY_VOID",
            openToSky: true,
            tags: ["courtyard:wing"],
          });
      }
  }
  const { walls, doors } = frameWallsAndDoors(
    floor, outline, rooms, links, config.architectureOptions?.guardHeightMm,
  );
  const columns = f.edges.flatMap((e, i) => {
    const { start, end } = f.spans[i]!,
      bays = Math.ceil((end - start) / 5800);
    return Array.from({ length: bays + 1 }, (_, j) =>
      createColumn({
        floorId: floor.id,
        position: e.at(start + 300 + ((end - start - 600) * j) / bays, 350),
        width: 400,
        depth: 400,
        gridReference: "T" + (i + 1) + "-" + (j + 1),
      }),
    );
  });
  return {
    floor: {
      ...floor,
      rooms,
      doors,
      walls,
      columns,
      boundary: outline,
      windows: [],
      voidBoundaries: [],
      apartmentUnits: units.sort((a, b) => a.id.localeCompare(b.id)),
    },
    center: { x: box.x + f.inradius, y: box.y + f.inradius },
  };
}
