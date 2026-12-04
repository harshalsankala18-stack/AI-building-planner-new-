import {
  type BuildingShape,
  DoorType,
  RoomType,
  SwingDirection,
  createRoom,
  indianFloorPlate,
  type Door,
  type Floor,
  type MultiSheetApartmentConfig,
  type Point,
  type Polygon,
  type Room,
} from '@ai-floor-planner/core';
import {
  generateApartmentWalls,
  isValidPolygon,
  pointInPolygon,
  polygonArea,
  polygonBoundingBox,
  polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';
import clip, { type Ring } from 'polygon-clipping';

type Box = { x: number; y: number; w: number; h: number };
type Shape = Extract<BuildingShape, 'triangle_wedge' | 'y_shape_triwing'>;
type Parcel = { polygon: Polygon; exterior: boolean[] };
type BayKind =
  | 'suite'
  | 'bedroom'
  | 'bathroom'
  | 'kitchen_dining'
  | 'kitchen'
  | 'balcony'
  | 'study'
  | 'dining';
type Bay = {
  kind: BayKind;
  edge: number;
  start: number;
  width: number;
  depth: number;
};
const ring = (p: Polygon): Ring => p.points.map((a) => [a.x, a.y]);
const rectangle = (x: number, y: number, w: number, h: number): Polygon => ({
  points: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});
const length = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function frame(a: Point, b: Point) {
  const len = length(a, b),
    ux = (b.x - a.x) / len,
    uy = (b.y - a.y) / len;
  return {
    len,
    at: (s: number, n: number): Point => ({
      x: a.x + ux * s - uy * n,
      y: a.y + uy * s + ux * n,
    }),
    station: (p: Point) => (p.x - a.x) * ux + (p.y - a.y) * uy,
    normal: (p: Point) => (p.y - a.y) * ux - (p.x - a.x) * uy,
  };
}
const frames = (p: Polygon) =>
  p.points.map((a, i) => frame(a, p.points[(i + 1) % p.points.length]!));
function polygon(r: Ring): Polygon {
  const points = r.slice(0, -1).map(([x, y]) => ({ x, y }));
  const clean = points.filter(
    (p, i) => length(p, points[(i + 1) % points.length]!) > 0.01,
  );
  const result = { points: clean };
  return polygonSignedArea(result) < 0 ? { points: clean.reverse() } : result;
}

// Insert both owners' T-junctions before the wall builder snaps endpoints to
// millimetres. Otherwise adjoining parts of one inclined wall can round onto
// different lines and lose their shared opening host.
export function wallOwners(rooms: Room[]): Room[] {
  const points = rooms.flatMap((r) => r.boundary.points);
  return rooms.map((r) => ({
    ...r,
    boundary: {
      points: r.boundary.points.flatMap((a, i) => {
        const axis = frame(
          a,
          r.boundary.points[(i + 1) % r.boundary.points.length]!,
        );
        const inside = points
          .filter(
            (p) =>
              Math.abs(axis.normal(p)) < 0.015 &&
              axis.station(p) > 0.02 &&
              axis.station(p) < axis.len - 0.02,
          )
          .sort((p, q) => axis.station(p) - axis.station(q));
        return [
          a,
          ...inside.filter(
            (p, j) => j === 0 || length(p, inside[j - 1]!) > 0.02,
          ),
        ];
      }),
    },
  }));
}
/** Locate a ring gallery entirely within the footprint, then divide the usable
 * plate among flats entering from its north, east, south and west sides. */
function parcelOptions(
  outline: Polygon,
  core: Box,
  mirror: boolean,
  compact: boolean,
) {
  const { x: X, y: Y, width: W, height: H } = polygonBoundingBox(outline);
  const R = X + W,
    B = Y + H,
    w = core.w,
    h = core.h;
  const outer = ring(outline),
    facades = frames(outline);
  const options: Array<{ center: Point; parcels: Parcel[]; score: number }> =
    [];
  const divisions = compact ? 48 : 24;
  const first = compact ? 9 : 5,
    last = compact ? 27 : 14;
  for (let i = first; i <= last; i++)
    for (let j = first; j <= last; j++) {
      const center = {
        x: Math.round(X + (W * i) / divisions),
        y: Math.round(Y + (H * j) / divisions),
      };
      const x = center.x - w / 2,
        y = center.y - h / 2,
        r = x + w,
        t = y + h;
      if (x <= X || y <= Y || r >= R || t >= B) continue;
      const gallery = rectangle(x, y, w, h);
      if (
        !gallery.points.every((p) => pointInPolygon(p, outline)) ||
        clip.difference([ring(gallery)], [outer]).length
      )
        continue;
      const bounds = mirror
        ? [
            [x, Y, R, y],
            [r, y, R, B],
            [X, t, r, B],
            [X, Y, x, t],
          ]
        : [
            [X, Y, r, y],
            [r, Y, R, t],
            [x, t, R, B],
            [X, y, x, B],
          ];
      const parcels: Parcel[] = [];
      for (const [x0, y0, x1, y1] of bounds) {
        const region = clip.intersection(
          [outer],
          [ring(rectangle(x0!, y0!, x1! - x0!, y1! - y0!))],
        );
        if (region.length !== 1 || region[0]!.length !== 1) break;
        const p = polygon(region[0]![0]!);
        parcels.push({
          polygon: p,
          exterior: p.points.map((a, k) =>
            facades.some(
              (f) =>
                Math.abs(f.normal(a)) < 0.01 &&
                Math.abs(f.normal(p.points[(k + 1) % p.points.length]!)) < 0.01,
            ),
          ),
        });
      }
      if (parcels.length === 4)
        options.push({
          center,
          parcels,
          score: Math.min(...parcels.map((p) => polygonArea(p.polygon))),
        });
    }
  return options.sort((a, b) => b.score - a.score);
}
const sizes: Record<BayKind, readonly [number, number]> = {
  suite: [4850, 3250],
  bedroom: [3100, 3250],
  kitchen: [3950, 3250],
  kitchen_dining: [6450, 3250],
  balcony: [2700, 1550],
  bathroom: [1550, 2250],
  study: [2450, 2700],
  dining: [3200, 3100],
};

/** Pack rectangular, facade-facing rooms and retain the connected middle of
 * the parcel as the living hall. Every bay has an unobstructed rear approach. */
function arrange(
  parcel: Parcel,
  kinds: BayKind[],
  compactPlate: boolean,
  accept: (bays: Bay[]) => boolean,
) {
  const sides = frames(parcel.polygon);
  const taken: Bay[] = [];
  const outlines: Polygon[] = [];
  let attempts = 0;
  const limit = compactPlate ? 90 : 500;
  function place(index: number): boolean {
    if (++attempts > limit) return false;
    if (index === kinds.length) return accept(taken);
    const kind = kinds[index]!;
    const compact = compactPlate && polygonArea(parcel.polygon) < 155e6;
    const dimensions: readonly (readonly [number, number])[] =
      kind === 'kitchen_dining'
        ? [
            [6450, 3250],
            [5250, 3600],
            [5650, 3250],
            [3850, 5250],
            [3100, 5800],
          ]
        : kind === 'kitchen'
          ? [sizes.kitchen, [2350, 4400]]
          : kind === 'balcony'
            ? compactPlate
              ? [
                  [2000, 1500],
                  [1700, 1800],
                ]
              : [sizes.balcony, [2200, 1650]]
            : compact && kind === 'suite'
              ? [[4450, 3200]]
              : compact && kind === 'bedroom'
                ? [[2900, 3200]]
                : [sizes[kind]];
    const choices: Array<{ bay: Bay; p: Polygon; score: number }> = [];
    for (const [w, h] of dimensions)
      for (const [edge, side] of sides.entries()) {
        const internal = !parcel.exterior[edge];
        if (internal && kind !== 'bathroom' && kind !== 'dining') continue;
        const slotWidth = w + (internal && kind === 'bathroom' ? 700 : 0);
        const onEdge = taken.filter((b) => b.edge === edge);
        const starts = new Set([
          0,
          side.len - slotWidth,
          ...onEdge.flatMap((b) => [b.start - slotWidth, b.start + b.width]),
        ]);
        for (let s = 0; s <= side.len - slotWidth; s += 450) starts.add(s);
        for (const start of starts) {
          if (
            start < -0.001 ||
            start + slotWidth > side.len + 0.001 ||
            onEdge.some(
              (b) =>
                start < b.start + b.width - 0.001 &&
                start + slotWidth > b.start + 0.001,
            )
          )
            continue;
          const a = Math.max(0, start);
          const p = {
            points: [
              side.at(a, 0),
              side.at(a + slotWidth, 0),
              side.at(a + slotWidth, h),
              side.at(a, h),
            ],
          };
          // Preserve at least a metre of maneuvering space behind each new opening.
          if (
            ![
              side.at(a + (compactPlate ? slotWidth / 2 - 450 : 5), h + 1020),
              side.at(
                a + (compactPlate ? slotWidth / 2 + 450 : slotWidth - 5),
                h + 1020,
              ),
              ...p.points.slice(2),
            ].every((v) => pointInPolygon(v, parcel.polygon))
          )
            continue;
          const blocked = outlines.some((other, n) => {
            if (taken[n]!.edge === edge) return false;
            const clearance = {
              points: [
                side.at(a, 0),
                side.at(a + slotWidth, 0),
                side.at(a + slotWidth, h + 1000),
                side.at(a, h + 1000),
              ],
            };
            // Both footprints are convex rectangles. Project onto each pair of
            // face normals to distinguish a shared jamb from an actual overlap.
            return [
              ...frames(clearance).slice(0, 2),
              ...frames(other).slice(0, 2),
            ].every((axis) => {
              const a = clearance.points.map(axis.normal),
                b = other.points.map(axis.normal);
              return (
                Math.min(Math.max(...a), Math.max(...b)) -
                  Math.max(Math.min(...a), Math.min(...b)) >
                0.001
              );
            });
          });
          if (blocked) continue;
          const gap = Math.min(
            a,
            side.len - slotWidth - a,
            ...onEdge.flatMap((b) => [
              Math.abs(b.start - a - slotWidth),
              Math.abs(b.start + b.width - a),
            ]),
          );
          choices.push({
            bay: { kind, edge, start: a, width: slotWidth, depth: h },
            p,
            score:
              gap + edge * 0.01 + (kind === 'bathroom' && !internal ? 2000 : 0),
          });
        }
      }
    choices.sort((a, b) => a.score - b.score);
    for (const c of choices.slice(0, 16)) {
      taken.push(c.bay);
      outlines.push(c.p);
      if (place(index + 1)) return true;
      taken.pop();
      outlines.pop();
      if (attempts >= limit) break;
    }
    return false;
  }
  return place(0) ? taken : undefined;
}

function sharedLength(a: Polygon, b: Polygon) {
  let best = 0;
  for (const edge of frames(a))
    for (const [i, p] of b.points.entries()) {
      const q = b.points[(i + 1) % b.points.length]!;
      if (Math.abs(edge.normal(p)) > 0.02 || Math.abs(edge.normal(q)) > 0.02)
        continue;
      const u = edge.station(p),
        v = edge.station(q);
      best = Math.max(
        best,
        Math.min(edge.len, Math.max(u, v)) - Math.max(0, Math.min(u, v)),
      );
    }
  return best;
}

/** Divide the social space at the kitchen threshold. Taking the dining room
 * from the hall lets a narrow corner flat retain its full bedroom frontage. */
function diningBesideKitchen(
  hall: Polygon,
  kitchen: Room,
  rooms: Room[],
  living: string,
  links: Array<[string, string, DoorType, number]>,
  compactPlate: boolean,
) {
  for (const axis of frames(kitchen.boundary)) {
    if (axis.len < 2050) continue;
    const frontage = hall.points.flatMap((p, i) => {
      const q = hall.points[(i + 1) % hall.points.length]!;
      if (Math.abs(axis.normal(p)) > 0.02 || Math.abs(axis.normal(q)) > 0.02)
        return [];
      return [
        [
          Math.min(axis.station(p), axis.station(q)),
          Math.max(axis.station(p), axis.station(q)),
        ] as const,
      ];
    });
    if (!frontage.length) continue;
    for (const [span, depth] of (compactPlate
      ? [
          [3200, 3000],
          [2400, 3400],
          [4000, 2050],
          [2000, 4050],
          [3400, 2500],
          [4500, 1850],
          [3000, 3600],
        ]
      : [
          [3200, 3000],
          [3200, 3600],
          [3200, 4000],
        ]) as [number, number][])
      for (const offset of [
        0,
        axis.len - span,
        (axis.len - span) / 2,
        ...(compactPlate ? [-span + 2000, axis.len - 2000] : []),
      ]) {
        const lo = offset,
          hi = lo + span;
        if (
          !frontage.some(
            ([start, end]) =>
              Math.min(hi, end, axis.len) - Math.max(lo, start, 0) >= 2000,
          )
        )
          continue;
        const cutter = [
          ring({
            points: [
              axis.at(lo, 0),
              axis.at(hi, 0),
              axis.at(hi, -depth),
              axis.at(lo, -depth),
            ],
          }),
        ];
        let zone, remaining;
        try {
          zone = clip.intersection([ring(hall)], cutter);
          remaining = clip.difference([ring(hall)], cutter);
        } catch {
          continue;
        }
        if (
          zone.length !== 1 ||
          zone[0]!.length !== 1 ||
          remaining.length !== 1 ||
          remaining[0]!.length !== 1
        )
          continue;
        const dining = polygon(zone[0]![0]!),
          rest = polygon(remaining[0]![0]!);
        if (
          !isValidPolygon(dining) ||
          !isValidPolygon(rest) ||
          polygonArea(dining) < (compactPlate ? 7.5e6 : 8e6) ||
          polygonArea(rest) < (compactPlate ? 12e6 : 14e6) ||
          sharedLength(dining, kitchen.boundary) < 2000 ||
          sharedLength(dining, rest) < 2000
        )
          continue;
        // Keep every private entrance and the sliding balcony opening in the hall.
        if (
          links.some(
            ([a, b, _, width]) =>
              a === living &&
              b !== kitchen.id &&
              sharedLength(rest, rooms.find((r) => r.id === b)!.boundary) <
                width + 200,
          )
        )
          continue;
        return { dining, rest };
      }
  }
}

function fitRoomBays(
  floor: Floor,
  parcel: Parcel,
  bays: Bay[],
  unitId: string,
  number: number,
  separateDining: boolean,
  compactPlate: boolean,
) {
  const sides = frames(parcel.polygon),
    rooms: Room[] = [],
    links: Array<[string, string, DoorType, number]> = [];
  const living = 'apt-room:' + unitId + '__living';
  let bedroom = 1;
  for (const b of bays) {
    const side = sides[b.edge]!;
    const p = (s: number, n: number) => side.at(b.start + s, n);
    const add = (
      suffix: string,
      label: string,
      type: RoomType,
      points: Point[],
    ) => {
      const boundary = { points },
        bounds = polygonBoundingBox(boundary);
      const outdoor = type === RoomType.Balcony || type === RoomType.Utility;
      const r: Room = {
        ...createRoom({ floorId: floor.id, type, ...bounds }),
        id: 'apt-room:' + unitId + '__' + suffix,
        name: 'Flat ' + number + ' ' + label,
        unitId,
        boundary,
        area: polygonArea(boundary),
        architecturalRole: outdoor ? 'BALCONY_SLAB' : 'ENCLOSED_HABITABLE',
        spaceUse: outdoor ? 'OUTDOOR' : 'UNIT',
        planningZone: outdoor
          ? 'OUTDOOR'
          : type === RoomType.Kitchen || type === RoomType.Bathroom
            ? 'SERVICE'
            : type === RoomType.Dining
              ? 'PUBLIC'
              : 'PRIVATE',
      };
      rooms.push(r);
      return r.id;
    };
    const rect = (x: number, y: number, w: number, h: number) => [
      p(x, y),
      p(x + w, y),
      p(x + w, y + h),
      p(x, y + h),
    ];
    const diningWidth =
      b.kind === 'kitchen_dining' && separateDining && b.width >= 5000
        ? Math.ceil(8e6 / b.depth)
        : 0;
    const w = b.width - diningWidth,
      diningDepth =
        b.kind === 'kitchen_dining' && separateDining && !diningWidth
          ? Math.ceil(8e6 / w)
          : 0,
      h = b.depth - diningDepth;
    if (b.kind === 'suite') {
      const bathW = 1550,
        bathH = 2250;
      const bed = add('master_bed', 'Master Bedroom', RoomType.Bedroom, [
        p(0, 0),
        p(w - bathW, 0),
        p(w - bathW, bathH),
        p(w, bathH),
        p(w, h),
        p(0, h),
      ]);
      const bath = add(
        'master_bath',
        'Master Toilet',
        RoomType.Bathroom,
        rect(w - bathW, 0, bathW, bathH),
      );
      rooms[rooms.length - 1] = {
        ...rooms[rooms.length - 1]!,
        bathroomAccessClass: 'ATTACHED',
        bathroomOwnerRoomId: bed,
      };
      links.push(
        [living, bed, DoorType.Single, 900],
        [bed, bath, DoorType.Single, 750],
      );
    } else if (b.kind === 'kitchen' || b.kind === 'kitchen_dining') {
      const narrow = w < 3000;
      const utility = add(
        'utility',
        'Utility Balcony',
        RoomType.Utility,
        narrow ? rect(0, 0, w, 1500) : rect(0, 0, 1450, 2300),
      );
      const kitchen = add(
        'kitchen',
        'Open Kitchen',
        RoomType.Kitchen,
        narrow
          ? rect(0, 1500, w, h - 1500)
          : [p(1450, 0), p(w, 0), p(w, h), p(0, h), p(0, 2300), p(1450, 2300)],
      );
      const dining =
        diningWidth || diningDepth
          ? add(
              'dining',
              'Dining & Family Hall',
              RoomType.Dining,
              diningWidth
                ? rect(w, 0, diningWidth, h)
                : rect(0, h, w, diningDepth),
            )
          : living;
      if (diningWidth || diningDepth)
        links.push([living, dining, DoorType.OpenPassage, 1800]);
      links.push(
        [dining, kitchen, DoorType.OpenPassage, 1800],
        [kitchen, utility, DoorType.Sliding, 900],
      );
    } else if (b.kind === 'bathroom' && !parcel.exterior[b.edge]) {
      const bath = add(
        'common_bath',
        'Common Bathroom',
        RoomType.Bathroom,
        rect(0, 0, w - 700, h),
      );
      const boundary = { points: rect(w - 700, 0, 700, h) };
      const shaft: Room = {
        ...createRoom({
          floorId: floor.id,
          type: RoomType.ServiceShaft,
          ...polygonBoundingBox(boundary),
        }),
        id: 'apt-room:' + unitId + '__bath_duct',
        name: 'Plumbing and ventilation shaft',
        boundary,
        area: polygonArea(boundary),
        spaceUse: 'SERVICE',
        architecturalRole: 'SERVICE_SHAFT',
        tags: ['shaft:plumbing'],
      };
      rooms.push(shaft);
      links.push([living, bath, DoorType.Single, 750]);
    } else {
      const [suffix, label, type] =
        b.kind === 'bedroom'
          ? ([
              'bed_' + ++bedroom,
              'Bedroom 0' + bedroom,
              RoomType.Bedroom,
            ] as const)
          : b.kind === 'bathroom'
            ? (['common_bath', 'Common Bathroom', RoomType.Bathroom] as const)
            : b.kind === 'dining'
              ? (['dining', 'Dining & Family Hall', RoomType.Dining] as const)
              : b.kind === 'study'
                ? (['study', 'Study / Home Office', RoomType.Study] as const)
                : (['balcony', 'Sit-out Balcony', RoomType.Balcony] as const);
      const id = add(suffix, label, type, rect(0, 0, w, h));
      links.push([
        living,
        id,
        b.kind === 'balcony'
          ? DoorType.Sliding
          : b.kind === 'dining'
            ? DoorType.OpenPassage
            : DoorType.Single,
        b.kind === 'dining'
          ? 1800
          : b.kind === 'balcony'
            ? 1500
            : b.kind === 'bathroom'
              ? 750
              : 900,
      ]);
    }
  }
  // Extend each clip beyond the facade, ensuring the hall has one continuous
  // perimeter even when consecutive rooms share the same facade station.
  const cutters = bays.map((b) => {
    const f = sides[b.edge]!,
      lo = b.start,
      hi = lo + b.width;
    return [
      ring({
        points: [
          f.at(lo, -20),
          f.at(hi, -20),
          f.at(hi, b.depth),
          f.at(lo, b.depth),
        ],
      }),
    ];
  });
  let remainder;
  try {
    remainder = clip.difference([ring(parcel.polygon)], ...cutters);
  } catch {
    return;
  }
  if (remainder.length !== 1 || remainder[0]!.length !== 1) return;
  let boundary = polygon(remainder[0]![0]!);
  if (
    !isValidPolygon(boundary) ||
    Math.abs(
      rooms.reduce((n, r) => n + r.area, polygonArea(boundary)) -
        polygonArea(parcel.polygon),
    ) > 1
  )
    return;
  if (separateDining && !rooms.some((r) => r.type === RoomType.Dining)) {
    const kitchen = rooms.find((r) => r.type === RoomType.Kitchen)!;
    const split = diningBesideKitchen(
      boundary,
      kitchen,
      rooms,
      living,
      links,
      compactPlate,
    );
    if (!split) return;
    const id = 'apt-room:' + unitId + '__dining';
    rooms.push({
      ...createRoom({
        floorId: floor.id,
        type: RoomType.Dining,
        ...polygonBoundingBox(split.dining),
      }),
      id,
      name: 'Flat ' + number + ' Dining & Family Hall',
      unitId,
      boundary: split.dining,
      area: polygonArea(split.dining),
      spaceUse: 'UNIT',
      architecturalRole: 'ENCLOSED_HABITABLE',
      planningZone: 'PUBLIC',
    });
    boundary = split.rest;
    const kitchenLink = links.find(
      (l) => l[0] === living && l[1] === kitchen.id,
    )!;
    kitchenLink[0] = id;
    links.push([living, id, DoorType.OpenPassage, 1800]);
  }
  rooms.push({
    ...createRoom({
      floorId: floor.id,
      type: RoomType.Living,
      ...polygonBoundingBox(boundary),
    }),
    id: living,
    name:
      'Flat ' +
      number +
      (separateDining ? ' Living Room' : ' Living & Dining Hall'),
    unitId,
    boundary,
    area: polygonArea(boundary),
    architecturalRole: 'ENCLOSED_HABITABLE',
    spaceUse: 'UNIT',
    planningZone: 'PUBLIC',
  });
  return { rooms, links, living };
}

/** Place rooms against the actual wing facades, keeping their private walls
 * square. The angular remainder belongs to the living hall and its entrance. */
export function fitRadialApartments(
  floor: Floor,
  shape: Shape,
  box: Box,
  core: Box,
  config: MultiSheetApartmentConfig,
) {
  const units = floor.apartmentUnits;
  if (units?.length !== 4) return;
  const outline = indianFloorPlate(shape, box).outline;
  const mirror = config.flatOrientationMode === 'anticlockwise_rotation';
  const coreRooms = floor.rooms.filter(
    (r) =>
      !r.unitId &&
      r.x >= core.x - 0.01 &&
      r.x + r.width <= core.x + core.w + 0.01 &&
      r.y >= core.y - 0.01 &&
      r.y + r.height <= core.y + core.h + 0.01,
  );
  const corridors = coreRooms.filter((r) => r.type === RoomType.Corridor);
  // Use the lift landings themselves as the shared access gallery. Add a strip
  // only on a side without a landing, so the service core stays compact.
  const left = corridors.some((r) => r.x === core.x && r.height >= 1600)
    ? 0
    : 1500;
  const right = corridors.some(
    (r) => r.x + r.width === core.x + core.w && r.height >= 1600,
  )
    ? 0
    : 1500;
  const top = corridors.some((r) => r.y === core.y && r.width >= 1600)
    ? 0
    : 1500;
  const bottom = corridors.some(
    (r) => r.y + r.height === core.y + core.h && r.width >= 1600,
  )
    ? 0
    : 1500;
  const gallery = {
    x: core.x - left,
    y: core.y - top,
    w: core.w + left + right,
    h: core.h + top + bottom,
  };
  for (const [i, b] of [
    [gallery.x, core.y, left, core.h],
    [core.x + core.w, core.y, right, core.h],
    [gallery.x, gallery.y, gallery.w, top],
    [gallery.x, core.y + core.h, gallery.w, bottom],
  ].entries()) {
    const [x, y, w, h] = b as [number, number, number, number];
    if (w && h)
      coreRooms.push({
        ...createRoom({
          floorId: floor.id,
          type: RoomType.Corridor,
          x,
          y,
          width: w,
          height: h,
        }),
        id: 'apt-room:wing-gallery-' + i,
        name: 'Entrance gallery',
        spaceUse: 'COMMON',
        planningZone: 'PUBLIC',
      });
  }
  const compactPlate = box.w * box.h < 1000e6;
  const plans = parcelOptions(outline, gallery, mirror, compactPlate);
  const layouts = new Map<string, ReturnType<typeof fitRoomBays>>();
  // A cyclic permutation preserves the requested winding and lets the larger
  // apartments take the longer facades on an asymmetric lot.
  const alternatives = plans
    .flatMap((plan) =>
      units.map((_, turn) => {
        const parcels = units.map((_, i) => plan.parcels[(i + turn) % 4]!);
        const perBedroom = parcels.map(
          (p, i) =>
            polygonArea(p.polygon) /
            Math.max(1, parseInt(units[i]!.unitType, 10)),
        );
        return { ...plan, parcels, score: Math.min(...perBedroom) };
      }),
    )
    .sort((a, b) => b.score - a.score);
  for (const plan of compactPlate ? alternatives : alternatives.slice(0, 32)) {
    const members: Room[] = [],
      links: Array<[string, string, DoorType, number]> = [],
      livingIds: string[] = [];
    let fits = true;
    for (const [i, u] of units.entries()) {
      const beds = Math.max(1, Number.parseInt(u.unitType, 10));
      const kinds: BayKind[] = [
        'suite',
        ...Array.from({ length: beds - 1 }, (): BayKind => 'bedroom'),
        'kitchen',
        ...(compactPlate
          ? (['balcony', 'bathroom'] as const)
          : (['bathroom', 'balcony'] as const)),
      ];
      if (config.includeStudyRoom) kinds.push('study');
      const separateDining = config.includeSeparateDining ?? beds >= 3;
      const parcel = plan.parcels[i]!;
      const minimumBayArea = kinds.reduce((sum, kind) => {
        const area =
          kind === 'kitchen'
            ? 2350 * 4400
            : kind === 'balcony'
              ? 2200 * 1650
              : sizes[kind][0] * sizes[kind][1];
        return sum + area;
      }, 0);
      if (
        separateDining &&
        polygonArea(parcel.polygon) < minimumBayArea + 22e6
      ) {
        fits = false;
        break;
      }
      const key = u.id + ':' + JSON.stringify(parcel.polygon.points);
      if (!layouts.has(key)) {
        let fitted: ReturnType<typeof fitRoomBays>;
        const programs: BayKind[][] = [kinds];
        if (compactPlate && separateDining) {
          programs.push(
            kinds.map((k) => (k === 'kitchen' ? 'kitchen_dining' : k)),
            ['kitchen_dining', ...kinds.filter((k) => k !== 'kitchen')],
          );
        }
        for (const program of programs) {
          arrange(parcel, program, compactPlate, (bays) => {
            fitted = fitRoomBays(
              floor,
              parcel,
              bays,
              u.id,
              floor.level * 100 + i + 1,
              separateDining,
              compactPlate,
            );
            return Boolean(fitted);
          });
          if (fitted) break;
        }
        layouts.set(key, fitted);
      }
      const layout = layouts.get(key);
      if (!layout) {
        fits = false;
        break;
      }
      members.push(...layout.rooms);
      links.push(...layout.links);
      livingIds.push(layout.living);
    }
    if (!fits) continue;
    const dx = plan.center.x - gallery.x - gallery.w / 2,
      dy = plan.center.y - gallery.y - gallery.h / 2;
    const shift = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
    const shared = coreRooms.map((r) => ({
      ...r,
      x: r.x + dx,
      y: r.y + dy,
      boundary: { points: r.boundary.points.map(shift) },
    }));
    const rooms = [...members, ...shared];
    const walls = generateApartmentWalls(
      wallOwners(rooms),
      floor.id,
      outline,
      true,
      config.architectureOptions?.guardHeightMm,
    );
    const doors: Door[] = [];
    function link(
      a: string,
      b: string,
      type: DoorType,
      width: number,
      id?: string,
    ) {
      const options = walls
        .filter((w) => w.roomIds.includes(a) && w.roomIds.includes(b))
        .sort(
          (p, q) =>
            length(q.startPoint, q.endPoint) - length(p.startPoint, p.endPoint),
        );
      const host = options.find(
        (w) => length(w.startPoint, w.endPoint) >= width + 200,
      );
      if (!host) return false;
      const run = length(host.startPoint, host.endPoint);
      const position = frame(host.startPoint, host.endPoint).at(
        type === DoorType.Sliding ? 150 + width / 2 : run / 2,
        0,
      );
      doors.push({
        id: id ?? a + '--' + b,
        wallId: host.id,
        floorId: floor.id,
        type,
        width,
        height: 2100,
        position,
        connectsRooms: [a, b],
        swingDirection: SwingDirection.Inward,
        positionReference: 'CENTER',
        openingGeometryVersion: 1,
      });
      return true;
    }
    if (!links.every((args) => link(...args))) continue;
    for (const door of floor.doors) {
      const [a, b] = door.connectsRooms;
      if (shared.some((r) => r.id === a) && shared.some((r) => r.id === b))
        link(a, b, door.type, door.width, door.id);
    }
    for (const [i, id] of livingIds.entries()) {
      if (
        !shared.some(
          (r) =>
            r.type === RoomType.Corridor &&
            link(id, r.id, DoorType.Single, 1000, 'entry_' + units[i]!.id),
        )
      ) {
        fits = false;
        break;
      }
    }
    if (!fits) continue;
    const result: Floor = {
      ...floor,
      boundary: outline,
      rooms,
      walls,
      doors,
      windows: [],
      voidBoundaries: [],
      columns: floor.columns
        .map((c) => ({ ...c, position: shift(c.position) }))
        .filter((c) => pointInPolygon(c.position, outline)),
      apartmentUnits: units.map((u, i) => ({
        ...u,
        boundary: plan.parcels[i]!.polygon,
      })),
    };
    return {
      floor: result,
      center: { x: core.x + core.w / 2 + dx, y: core.y + core.h / 2 + dy },
    };
  }
}
