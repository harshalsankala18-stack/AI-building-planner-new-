import {
  createFurnitureItem,
  inscribedFurnishingBox,
  INTERIOR_CATALOG,
  RoomType,
  type CanonicalFurnitureItem,
  type Floor,
  type Room,
  type InteriorItemKind,
  type PlancraftFurnitureElementType,
} from '@ai-floor-planner/core';
import { computeDoorSwingPolygon, measureClearRoom } from '@ai-floor-planner/geometry-engine';

type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };
type Piece = Box & {
  kind: InteriorItemKind;
  type: PlancraftFurnitureElementType;
  side: number;
  showerEntry?: CanonicalFurnitureItem['showerEntry'];
};
const sides = [0, 1, 2, 3] as const;
const right = (b: Box) => b.x + b.w;
const top = (b: Box) => b.y + b.h;
const hit = (a: Box, b: Box, gap = 0) =>
  a.x < right(b) + gap && right(a) + gap > b.x && a.y < top(b) + gap && top(a) + gap > b.y;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
const span = (b: Box, side: number) => (side % 2 ? b.h : b.w);
const expand = (b: Box, n: number): Box => ({
  x: b.x - n,
  y: b.y - n,
  w: b.w + 2 * n,
  h: b.h + 2 * n,
});

// Local coordinates along one wall and inward. Dimensions on canonical
// furniture records are the rotated footprint, not the catalogue dimensions.
function along(b: Box, side: number, u: number, v: number, w: number, d: number): Box {
  if (side % 2)
    return {
      x: side === 1 ? right(b) - v - d : b.x + v,
      y: b.y + u,
      w: d,
      h: w,
    };
  return { x: b.x + u, y: side === 0 ? top(b) - v - d : b.y + v, w, h: d };
}

function offsets(length: number, width: number, margin: number) {
  const end = length - width - margin;
  if (end < margin) return [];
  return [
    ...new Set([(length - width) / 2, margin, end, margin + 150, end - 150, margin + 300, end - 300]),
  ].filter((t) => t >= margin && t <= end);
}

// Configuration-space test for a square walking lane. Partition the clear
// rectangle at expanded obstacle edges. Within each resulting interval a
// horizontal or vertical segment is either entirely open or entirely closed.
function linked(b: Box, obstacles: Box[], points: Point[], lane: number, inset = 115): boolean {
  const r = lane / 2;
  const loX = b.x + inset + r,
    hiX = right(b) - inset - r,
    loY = b.y + inset + r,
    hiY = top(b) - inset - r;
  if (hiX <= loX || hiY <= loY || !points.length) return false;
  const boxes = obstacles.map((o) => expand(o, r));
  const ports = points.map((p) => ({
    x: clamp(p.x, loX, hiX),
    y: clamp(p.y, loY, hiY),
  }));
  const values = (all: number[], lo: number, hi: number) =>
    [...new Set([lo, hi, ...all.filter((v) => v >= lo && v <= hi)])].sort((a, b) => a - b);
  const xs = values([...ports.map((p) => p.x), ...boxes.flatMap((o) => [o.x, right(o)])], loX, hiX);
  const ys = values([...ports.map((p) => p.y), ...boxes.flatMap((o) => [o.y, top(o)])], loY, hiY);
  const open = (x: number, y: number) => !boxes.some((o) => x > o.x && x < right(o) && y > o.y && y < top(o));
  const index = (p: Point) => xs.indexOf(p.x) + ys.indexOf(p.y) * xs.length;
  if (ports.some((p) => !open(p.x, p.y))) return false;
  const queue = [index(ports[0]!)],
    seen = new Set(queue);
  for (const k of queue) {
    const i = k % xs.length,
      j = Math.floor(k / xs.length);
    for (const [a, c] of [
      [i - 1, j],
      [i + 1, j],
      [i, j - 1],
      [i, j + 1],
    ] as const) {
      const x = xs[a],
        y = ys[c],
        key = a + c * xs.length;
      if (
        x === undefined ||
        y === undefined ||
        seen.has(key) ||
        !open(x, y) ||
        !open((xs[i]! + x) / 2, (ys[j]! + y) / 2)
      )
        continue;
      seen.add(key);
      queue.push(key);
    }
  }
  return ports.every((p) => seen.has(index(p)));
}

const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// Measure between the front edges of the workstations. The centres on
// the integrated counter are at 600 and 2290 along its 3000-unit face.
// A half turn reverses the order of the hob and sink in plan coordinates.
function kitchenSet(b: Box, ports: Point[], clear: Box[]): Piece[] {
  const fits = (p: Box) => !clear.some((o) => hit(p, o));
  const distance = (a: Point, c: Point) => Math.hypot(a.x - c.x, a.y - c.y);
  const runs = sides.slice().sort((a, c) => span(b, c) - span(b, a));
  for (const side of runs) {
    const width = Math.floor((span(b, side) - 30) / 50) * 50;
    if (width < 2200 || span(b, side + 1) < 2350) continue;
    const offset = (span(b, side) - width) / 2;
    const run = along(b, side, offset, 15, width, 600);
    if (!fits(run)) continue;
    const front = along(b, side, offset, 615, width, 1000);
    const station = (x: number, depth: number) =>
      along(b, side, offset + width * (side === 1 || side === 2 ? 1 - x : x), depth, 0, 0);
    const hob = 600 / 3000,
      sink = 2290 / 3000;
    // Face the counter so all three standing points lie in the same
    // unobstructed aisle. A perpendicular fridge can shorten the triangle
    // on paper but lengthen the walk around the corner of the appliance.
    const wall = (side + 2) % 4;
    const end = span(b, wall) - 715;
    const alongWall = (p: Point) => (wall % 2 ? p.y - b.y : p.x - b.x);
    const cook = station(hob, 1115),
      wash = station(sink, 1115);
    const middle = (alongWall(cook) + alongWall(wash)) / 2;
    const offsets = new Set([15, end, (end + 15) / 2, middle - 350]);
    for (const q of clear) {
      offsets.add(alongWall(q) - 715);
      offsets.add(alongWall(q) + span(q, wall) + 15);
    }
    const choices: { item: Piece; triangle: number; walk: number }[] = [];
    for (const u of offsets) {
      if (u < 15 || u > end) continue;
      const fridge = along(b, wall, u, 15, 700, 700);
      const landing = along(b, wall, u, 715, 700, 1000);
      if (!fits(fridge) || hit(front, fridge) || hit(run, landing)) continue;
      // A 1000 mm walking square may stand slightly off the fridge centre
      // at a corner. Use its actual centre inside the clear room.
      const stand = along(b, wall, clamp(u + 350, 500, span(b, wall) - 500), 1215, 0, 0);
      if (!linked(b, [run, fridge], [...ports, cook, wash, stand], 1000, 0)) continue;
      const edge = along(b, wall, u + 350, 715, 0, 0);
      choices.push({
        item: { ...fridge, side: wall, kind: 'refrigerator', type: 'fridge' },
        triangle: distance(edge, station(hob, 615)) + distance(edge, station(sink, 615)),
        walk: distance(stand, cook) + distance(stand, wash),
      });
    }
    // The first valid corner is the former layout. The sink-to-hob leg
    // is constant, so compare just the other two legs in both measures.
    const prior = choices[0];
    const best =
      prior &&
      choices
        .filter((q) => q.walk <= prior.walk && q.triangle <= prior.triangle)
        .sort((a, c) => a.walk - c.walk || a.triangle - c.triangle)[0]?.item;
    if (best) return [{ ...run, side, kind: 'kitchen_counter', type: 'counter' }, best];
  }
  return [];
}

type Fixture = { item: Piece; front: Box };
// Test a complete set before committing any piece. The clear standing
// spaces can overlap each other with the door closed, never a fixture.
// Fixture envelopes stay out of the entire door sweep, including the arc.
function bathroomSet(b: Box, ports: Point[], fits: (piece: Piece) => boolean, retry?: Piece[]): Piece[] {
  function options(kind: InteriorItemKind, type: Piece['type'], sizes: [number, number][], frontage: number) {
    const result: Fixture[] = [];
    for (const [w, d] of sizes) {
      for (const side of sides) {
        const len = span(b, side);
        if (span(b, side + 1) < d + 520) continue;
        const margin = Math.max(15, (frontage - w) / 2);
        const mid = (len - w) / 2;
        const positions =
          kind === 'shower_tray'
            ? [margin, len - w - margin]
            : [...offsets(len, w, margin), mid - 150, mid + 150, margin + 75, len - w - margin - 75];
        for (const u of positions) {
          if (u < margin || u + w > len - margin) continue;
          const item = { ...along(b, side, u, 15, w, d), side, kind, type };
          if (!fits(item)) continue;
          const front = along(b, side, u + (w - frontage) / 2, d + 15, frontage, 500);
          result.push({ item, front });
        }
      }
    }
    return result;
  }
  const compatible = (a: Fixture, c: Fixture) =>
    !hit(a.item, c.item, 35) && !hit(a.front, c.item) && !hit(a.item, c.front);
  const showers = options(
    'shower_tray',
    'shower',
    [
      [900, 900],
      [850, 850],
      [800, 800],
      [750, 750],
      [800, 700],
      [700, 700],
    ],
    550,
  );
  const toilets = options(
    'wc_toilet',
    'toilet',
    [
      [400, 680],
      [380, 600],
      [360, 550],
    ],
    700,
  );
  const basins = retry
    ? options('wash_basin', 'sink', [[600, 350]], 550)
    : options(
        'wash_basin',
        'sink',
        [
          [600, 460],
          [500, 380],
          [450, 350],
          [400, 300],
        ],
        550,
      );
  // Keep the first feasible set as a size floor. Search for a shower
  // opening facing away from the dry approach to the basin and WC.
  const area = (q: Fixture) => q.item.w * q.item.h;
  const distance = (a: Point, c: Point) => Math.hypot(a.x - c.x, a.y - c.y);
  let baseline: Fixture[] | undefined;
  let best: Piece[] = [],
    score = -Infinity,
    hasDryRoute = false;
  const entries = [true, false].flatMap((centered) =>
    showers.flatMap(({ item }) => {
      const width = span(item, item.side);
      return (centered ? [(width - 550) / 2] : [0, width - 550]).map((offsetMm) => {
        const u = item.side === 1 || item.side === 2 ? width - 550 - offsetMm : offsetMm;
        return {
          item: { ...item, showerEntry: { offsetMm, widthMm: 550 } },
          front: along(item, item.side, u, span(item, item.side + 1), 550, 500),
        };
      });
    }),
  );
  for (const shower of entries) {
    if (
      retry?.length &&
      (span(shower.item, shower.item.side) !== span(retry[0]!, retry[0]!.side) ||
        span(shower.item, shower.item.side + 1) !== span(retry[0]!, retry[0]!.side + 1))
    )
      continue;
    if (baseline && area(shower) < area(baseline[0]!)) continue;
    const wet = shower.front;
    const side = shower.item.side;
    // The shower opening is a 550 mm portion of its inward-facing edge.
    // Keep up to 300 mm immediately beyond it for stepping out.
    const apron = along(wet, side, 0, 0, 550, 300);
    for (const wc of toilets) {
      if (retry?.length && area(wc) !== retry[1]!.w * retry[1]!.h) continue;
      if (baseline && area(wc) < area(baseline[1]!)) continue;
      if (!compatible(wc, shower)) continue;
      for (const basin of basins) {
        if (baseline && area(basin) < area(baseline[2]!)) continue;
        if (!compatible(basin, wc) || !compatible(basin, shower)) continue;
        const layout = [shower, wc, basin];
        const items = layout.map((f) => f.item);
        const dry = [...ports, center(wc.front), center(basin.front)];
        const separate = !hit(apron, wc.front) && !hit(apron, basin.front);
        const entry = ports[0]!;
        const preference = distance(entry, center(shower.item)) - distance(entry, center(basin.front));
        if (hasDryRoute && (!separate || preference <= score)) continue;
        if (!linked(b, items, [...dry, center(wet)], 500, 0)) continue;
        baseline ??= layout;
        // The dry route must be possible without stepping through the
        // shower or its apron, even if the closed door landing is shared.
        const separated = separate && linked(b, [...items, apron], dry, 500, 0);
        if (separated !== hasDryRoute ? separated : preference > score) {
          best = items;
          score = preference;
          hasDryRoute = separated;
        }
      }
    }
  }
  // Only retry a shared exit. Keep the basin frontage and retain the WC
  // and tray dimensions. A shallow basin must actually free the dry route.
  if (!hasDryRoute) {
    if (retry) return [];
    const basin = best[2];
    if (basin && span(basin, basin.side) === 600 && span(basin, basin.side + 1) > 350) {
      const revised = bathroomSet(b, ports, fits, best);
      if (revised.length) return revised;
    }
  }
  return best;
}

export function fitCompactRoom(room: Room, floor: Floor): CanonicalFurnitureItem[] {
  const core = inscribedFurnishingBox(room.boundary);
  if (!core) return [];
  const b: Box = {
    x: core.minX,
    y: core.minY,
    w: core.maxX - core.minX,
    h: core.maxY - core.minY,
  };
  const walls = floor.walls.filter((w) => w.roomIds.includes(room.id));
  const doors = floor.doors.filter((d) => d.connectsRooms.includes(room.id));
  const windows = floor.windows.filter((w) => w.roomId === room.id);
  const clear: (Box & { sill?: number; swing?: { hinge: Point; radius: number } })[] = [];
  const bathroom = room.type === RoomType.Bathroom;
  for (const opening of [...doors, ...windows]) {
    const wall = walls.find((w) => w.id === opening.wallId);
    if (!wall) return [];
    if (bathroom && 'connectsRooms' in opening && opening.type === 'single') {
      const { points } = computeDoorSwingPolygon(opening, wall);
      const xs = points.map((p) => p.x),
        ys = points.map((p) => p.y);
      const x = Math.min(...xs),
        y = Math.min(...ys);
      clear.push({
        ...expand({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, 20),
        swing: { hinge: points[0]!, radius: opening.width + 20 },
      });
      continue;
    }
    const vertical = wall.startPoint.x === wall.endPoint.x;
    const depth =
      'connectsRooms' in opening ? (opening.type === 'single' ? Math.max(950, opening.width + 40) : 950) : 500;
    const half = opening.width / 2 + 60;
    const x = vertical ? depth : half,
      y = vertical ? half : depth;
    clear.push({
      x: opening.position.x - x,
      y: opening.position.y - y,
      w: x * 2,
      h: y * 2,
      ...('sillHeight' in opening ? { sill: opening.sillHeight } : {}),
    });
  }
  const fits = (p: Box) => !clear.some((o) => hit(p, o));
  const ports = doors.map((d) => d.position);
  const catalogue = (kind: InteriorItemKind) => INTERIOR_CATALOG.find((k) => k.kind === kind)!;
  const items: Piece[] = [];
  const add = (box: Box, side: number, kind: InteriorItemKind, type: PlancraftFurnitureElementType) =>
    items.push({ ...box, side, kind, type });

  // A recess may have multiple wall segments along its back, e.g. where
  // two other rooms meet it. Measure the unbroken edge of the polygon.
  function recess() {
    const pts = room.boundary.points;
    for (const [index, a] of pts.entries()) {
      const c = pts[(index + 1) % pts.length]!;
      const side =
        a.y === c.y ? (a.y > top(b) ? 0 : a.y < b.y ? 2 : -1) : a.x > right(b) ? 1 : a.x < b.x ? 3 : -1;
      if (side < 0) continue;
      const len = Math.hypot(a.x - c.x, a.y - c.y);
      const depth = side % 2 ? Math.max(b.x - a.x, a.x - right(b)) : Math.max(b.y - a.y, a.y - top(b));
      const start = side % 2 ? Math.min(a.y, c.y) - b.y : Math.min(a.x, c.x) - b.x;
      if (len >= 1200 && depth >= 1450) return { side, start, len, depth };
    }
  }

  function storage() {
    for (const side of sides) {
      const width = Math.min(1500, Math.floor((span(b, side) - 150) / 50) * 50);
      if (width < 900 || span(b, side + 1) < 1500) continue;
      const box = along(b, side, (span(b, side) - width) / 2, 90, width, 600);
      if (fits(box)) {
        add(box, side, 'wardrobe', 'wardrobe');
        return;
      }
    }
  }
  function bedsideGap(p: Box, side: number, obstacles: Box[]) {
    const start = (q: Box) => (side % 2 ? q.y : q.x);
    let lo = start(b) + 115,
      hi = start(b) + span(b, side) - 115;
    for (const q of obstacles) {
      if (side % 2 ? right(q) <= p.x || q.x >= right(p) : top(q) <= p.y || q.y >= top(p)) continue;
      if (start(q) < start(p)) lo = Math.max(lo, start(q) + span(q, side));
      else hi = Math.min(hi, start(q));
    }
    return Math.min(start(p) - lo, hi - start(p) - span(p, side));
  }

  function bedroom() {
    const bay = recess();
    const closet = doors.some((d) =>
      floor.rooms.some((r) => r.type === RoomType.Storage && d.connectsRooms.includes(r.id)),
    );
    const beds = Math.min(b.w, b.h) >= 3500 ? (['bed_king', 'bed_queen'] as const) : (['bed_queen'] as const);
    const keepKingFallback = floor.rooms.filter((r) => r.unitId === room.unitId && r.type === RoomType.Bedroom).length >= 3;
    const { defaultWidthMm: catDeskW, defaultDepthMm: catDeskD } = catalogue('study_desk');
    const attempt = (withBayPocket: boolean): boolean => {
      const savedLen = items.length;
      if (withBayPocket && bay) {
        const width = Math.min(1500, Math.floor((bay.len - 150) / 50) * 50);
        const back = along(b, bay.side, bay.start + (bay.len - width) / 2, 90 - bay.depth, width, 600);
        if (fits(back)) add(back, bay.side, 'wardrobe', 'wardrobe');
      }
      const needsWardrobe = !closet && !(withBayPocket && items.length > savedLen);
      const wardrobes: { box: Box; face: Box; side: number }[] = [];
      if (needsWardrobe) {
        for (const width of [2400, 2250, 2100, 1950, 1800, 1650, 1500, 1400, 1300, 1200, 1100, 1000])
          for (const side of sides) {
            if (side === bay?.side) continue;
            for (const u of offsets(span(b, side), width, 140)) {
              const box = along(b, side, u, 140, width, 600);
              if (fits(box))
                wardrobes.push({
                  box,
                  face: along(b, side, u, 740, width, 800),
                  side,
                });
            }
          }
      }
      let fallback: Piece[] | undefined;
      let fallbackWidth = 0,
        fallbackGap = -Infinity;
      const passes: (readonly [number, readonly ('bed_king' | 'bed_queen')[]])[] = keepKingFallback
        ? [
            ...(Math.min(b.w, b.h) >= 3500 ? [[955, ['bed_king'] as const] as const, [895, ['bed_king'] as const] as const] : []),
            [955, ['bed_queen'] as const],
            [895, beds],
            [775, beds],
            [765, beds],
          ]
        : [
            [955, beds],
            [775, beds],
            [765, beds],
          ];
      for (const [minMargin, passBeds] of passes) {
      for (const kind of passBeds) {
        const bedLayouts: {
          bed: Box;
          space: Box;
          foot: Box;
          target: Point;
          side: number;
        }[] = [];
        for (const sideClear of [650, 540]) {
        for (const side of sides) {
          if (bay?.side === side) continue;
          const { defaultWidthMm: w, defaultDepthMm: d } = catalogue(kind);
          if (span(b, side + 1) < 140 + d + 800 + 115) continue;
          for (const margin of [minMargin]) {
            for (const u of offsets(span(b, side), w, margin)) {
              const bed = along(b, side, u, 140, w, d);
              if (!fits(bed) || bedLayouts.some((l) => l.side === side && l.bed.x === bed.x && l.bed.y === bed.y && Math.round(span(l.space, side) - w) === 2 * sideClear)) continue;
              const space = along(b, side, u - sideClear, 140, w + 2 * sideClear, d);
              const foot = along(b, side, u, d + 140, w, 800);
              const target = along(b, side, u + w / 2, d + 140 + 400, 0, 0);
              bedLayouts.push({ bed, space, foot, target, side });
            }
          }
        }
        }
        for (const match of needsWardrobe ? wardrobes : [undefined]) {
          for (const { bed, space, foot, target, side } of bedLayouts) {
            if (match && (hit(match.box, space) || hit(match.box, foot) || hit(match.face, bed))) continue;
            const stops = [...ports, target];
            const fixed = [bed];
            const plan: Piece[] = [{ ...bed, side, kind, type: 'bed' }];
            if (match) {
              fixed.push(match.box);
              stops.push({
                x: match.face.x + match.face.w / 2,
                y: match.face.y + match.face.h / 2,
              });
              plan.push({
                ...match.box,
                side: match.side,
                kind: 'wardrobe',
                type: 'wardrobe',
              });
            }
            if (!linked(b, fixed, stops, 750)) continue;
            const width = match ? span(match.box, match.side) : 0;
            const clearance = bedsideGap(bed, side, match ? [match.box] : []);
            if (!fallback || (width === fallbackWidth && clearance > fallbackGap)) {
              fallback = plan;
              fallbackWidth = width;
              fallbackGap = clearance;
            }
            for (const [deskW, deskD] of [[catDeskW, catDeskD], [1000, 500]] as const) {
              for (const wall of sides) {
                if (bay?.side === wall) continue;
                for (const pos of offsets(span(b, wall), deskW, 140)) {
                  const desk = along(b, wall, pos, 140, deskW, deskD);
                  const seated = along(b, wall, pos + (deskW - 650) / 2, 140 + deskD, 650, 600);
                  if (
                    !fits(desk) ||
                    !fits(seated) ||
                    hit(desk, space) ||
                    hit(desk, foot) ||
                    hit(seated, bed) ||
                    (match &&
                      (hit(desk, match.face) ||
                        hit(seated, match.face) ||
                        hit(seated, match.box) ||
                        hit(desk, match.box, 80)))
                  )
                    continue;
                  if (!linked(b, [...fixed, desk, seated], stops, 750)) continue;
                  items.push(...plan);
                  add(desk, wall, 'study_desk', 'desk');
                  return true;
                }
              }
            }
          }
        }
        if (keepKingFallback && fallback && (minMargin === 955 || minMargin === 895)) {
          items.push(...fallback);
          return true;
        }
      }
      }
      if (fallback) {
        items.push(...fallback);
        return true;
      }
      items.length = savedLen;
      return false;
    };
    if (bay) attempt(true);
    if (!items.length) attempt(false);
  }

  // Retain the selected mattress and full wardrobe. Slide the bed along
  // its head wall to improve the narrower long side. Include the occupied
  // chair when evaluating the routes to doors and cabinet fronts.
  function refineBedroom() {
    const bed = items.find((p) => p.type === 'bed');
    if (!bed) return;
    const side = bed.side,
      w = span(bed, side),
      d = span(bed, side + 1);
    const start = (p: Box) => (side % 2 ? p.y : p.x);
    const origin = start(b);
    const initial = start(bed) - origin;
    const length = span(b, side);
    const fixed = items.filter((p) => p !== bed);
    const wardrobe = fixed.find((p) => p.type === 'wardrobe');
    const gap = (p: Box, obstacles: Box[]) => bedsideGap(p, side, obstacles);
    const face = (p: Piece, width: number, depth: number) =>
      along(p, p.side, (span(p, p.side) - width) / 2, span(p, p.side + 1), width, depth);
    const cabinet = wardrobe && face(wardrobe, span(wardrobe, wardrobe.side), 800);
    const desk = fixed.find((p) => p.type === 'desk');
    const seats = desk ? [face(desk, 650, 600)] : [];
    const stops = cabinet && wardrobe && hit(wardrobe, b) ? [...ports, center(cabinet)] : ports;
    const baseline = gap(bed, fixed);
    const baseChair = gap(bed, [...fixed, ...seats]);
    let best = baseline,
      next: Box | undefined;
    const positions = new Set([initial, (length - w) / 2]);
    for (let u = 765; u <= length - w - 765; u += 25) {
      positions.add(u);
      positions.add(length - w - u);
    }
    for (const u of positions) {
      const p = along(b, side, u, 140, w, d);
      if (!fits(p)) continue;
      const margin = gap(p, fixed);
      if (margin <= best || gap(p, [...fixed, ...seats]) < baseChair) continue;
      const foot = along(b, side, u, 140 + d, w, 800);
      if (
        fixed.some((q) => hit(q, p) || hit(q, foot)) ||
        seats.some((q) => hit(q, p)) ||
        (cabinet && hit(p, cabinet))
      )
        continue;
      if (!linked(b, [p, ...fixed, ...seats], [...stops, center(foot)], 650)) continue;
      best = margin;
      next = p;
    }
    if (next) Object.assign(bed, next);
    // A desk can back onto the headboard in a deep bedroom. Keep the
    // original mattress, desk and dressing bay. The desk faces away from
    // the bed and leaves a separate seated space against the former wall.
    const bay = recess();
    if (!bay || !desk || !wardrobe || hit(wardrobe, b) || best >= 650) return;
    const surface = span(desk, desk.side),
      depth = span(desk, desk.side + 1);
    // Reserve 800 at the foot, plus the wall allowance. Leave at least
    // 650 at the chair, in addition to the wall allowance on that side.
    const minFoot = 800 + 115;
    const maxFoot = span(b, side + 1) - d - depth - 650 - 115;
    if (maxFoot < minFoot || surface > w) return;
    const walk = along(b, bay.side, bay.start + bay.len / 2, 500, 0, 0);
    const centered = (length - w) / 2;
    for (const shift of [0, 25, 50, 75, 100]) {
      for (const u of new Set([centered - shift, centered + shift])) {
        for (const head of [side, (side + 2) % 4]) {
          const chairSide = (head + 2) % 4;
          for (const footSpace of new Set([minFoot, minFoot + 45, maxFoot])) {
            if (footSpace > maxFoot) continue;
            const setback = span(b, side + 1) - d - footSpace;
            const across = span(b, side + 1) - setback;
            const p = along(b, head, u, setback, w, d);
            const table = along(b, chairSide, u + (w - surface) / 2, across, surface, depth);
            const chair = along(b, chairSide, u + (w - 650) / 2, across + depth, 650, 600);
            if (!fits(p) || !fits(table) || !fits(chair) || gap(p, [wardrobe, table, chair]) <= best) continue;
            if (cabinet && [p, table, chair].some((q) => hit(q, cabinet) || hit(q, wardrobe))) continue;
            const foot = along(b, head, u, setback + d, w, 800);
            const plan = [p, table, chair, wardrobe];
            const targets = [...stops, center(foot), walk];
            // Reach the seated position and at least one side of the desk
            // without closing off the route from entry to bath or wardrobe.
            if (!linked(b, plan, targets, 750)) continue;
            const seat = along(b, chairSide, u + w / 2, across + depth + 325, 0, 0);
            if (!linked(b, [p, table, wardrobe], [...targets, seat], 650)) continue;
            Object.assign(bed, p, { side: head });
            Object.assign(desk, table, { side: chairSide });
            return;
          }
        }
      }
    }
  }

  function living() {
    const bay = recess();
    const large = room.area >= 30e6;
    // A shallow, unoccupied living alcove can take a shared study desk.
    // Its seat stays in the recess and is excluded from the walking lane.
    function study(viewing: Box, front: Point) {
      if (!bay || !large || bay.len < 1800 || bay.depth < 1450 || bay.depth >= 1650) return;
      if (floor.rooms.filter((r) => r.unitId === room.unitId && r.type === RoomType.Bedroom).length !== 3)
        return;
      const u = bay.start + bay.len / 2;
      const work = along(b, bay.side, u - 700, 140 - bay.depth, 1400, 600);
      const chair = along(b, bay.side, u - 325, 740 - bay.depth, 650, 600);
      const approach = along(b, bay.side, u, 540, 0, 0);
      if (!fits(work) || !fits(chair) || hit(viewing, work) || hit(viewing, chair)) return;
      if (items.some((p) => hit(p, work, 80) || hit(p, chair, 80))) return;
      if (!linked(b, [...items, work, chair], [...ports, front, approach], 850)) return;
      add(work, bay.side, 'study_desk', 'desk');
    }
    const kitchen = doors.find((d) =>
      floor.rooms.some((r) => r.type === RoomType.Kitchen && d.connectsRooms.includes(r.id)),
    );
    // Table sizes include the chairs drawn by the canonical dining symbol.
    const dining = (six: boolean) => {
      const sets: { box: Box; side: number; distance: number }[] = [];
      if (six && bay && bay.len >= 2770 && bay.depth >= 1650) {
        // Turn the table into the bay so that all six chairs face open
        // space. Keep the end chair clear of the wall behind it.
        const box = along(b, bay.side, bay.start + (bay.len - 1870) / 2, 500 - bay.depth, 1870, 2720);
        if (fits(box)) sets.push({ box, side: (bay.side + 1) % 4, distance: 0 });
      }
      for (const side of [0, 1]) {
        const w = six ? 2720 : 1200,
          d = six ? 1870 : 1750;
        for (const u of offsets(span(b, side), w, 1050)) {
          for (const v of offsets(span(b, side + 1), d, 575)) {
            const box = along(b, side, u, v, w, d);
            if (!fits(box)) continue;
            const distance = kitchen
              ? Math.hypot(box.x + box.w / 2 - kitchen.position.x, box.y + box.h / 2 - kitchen.position.y)
              : 0;
            sets.push({ box, side, distance });
          }
        }
      }
      return sets.sort((a, c) => a.distance - c.distance);
    };
    for (const six of large ? [true, false] : [false]) {
      const sets = dining(six);
      const screens = [0, -350, 350, -700, 700, -950, 950].flatMap((shift) =>
        [1600, 1200].map((tvWidth) => ({ shift, tvWidth })),
      );
      for (const width of [2100, 1550])
        for (const { shift, tvWidth } of screens)
          for (const side of sides) {
            for (const u of [...offsets(span(b, side), width, 180), ...offsets(span(b, side), width, 850)]) {
              const start = u + (width - tvWidth) / 2 + shift;
              if (start < 140 || start + tvWidth > span(b, side) - 140) continue;
              if (side === bay?.side && bay.start < start + tvWidth + 100 && bay.start + bay.len > start - 100)
                continue;
              const tv = along(b, side, start, 140, tvWidth, 420);
              if (!fits(tv)) continue;
              for (const v of [2450, 2250, 2050, 1850]) {
                if (v + 850 + 140 > span(b, side + 1)) continue;
                const sofa = along(b, side, u, v, width, 850);
                const viewing = along(b, side, u, 140, width, v + 850 - 140);
                if (!fits(sofa)) continue;
                const front = along(b, side, u + width / 2, v - 450, 0, 0);
                for (const table of sets) {
                  if (hit(viewing, table.box, 400) || hit(tv, table.box, 400)) continue;
                  if (!linked(b, [sofa, tv, table.box], [...ports, front], 850)) continue;
                  add(sofa, (side + 2) % 4, width === 2100 ? 'sofa_3seater' : 'sofa_2seater', 'sofa');
                  add(tv, side, 'tv_console', 'tv_console');
                  add(table.box, table.side, six ? 'dining_table_6' : 'dining_table_4', 'table');
                  study(viewing, front);
                  return;
                }
              }
            }
          }
    }
  }

  if (room.type === RoomType.Living) living();
  if (room.type === RoomType.Kitchen || bathroom) {
    const bounds = measureClearRoom(floor, room);
    if (!bounds || !ports.length) return [];
    const interior = {
      x: bounds.minX,
      y: bounds.minY,
      w: bounds.width,
      h: bounds.height,
    };
    if (bathroom) {
      for (const useArc of [false, true]) {
        const set = bathroomSet(
          interior,
          ports,
          (p) =>
            !clear.some((zone) => {
              if (!hit(p, zone) || catalogue(p.kind).defaultHeightMm + 50 <= (zone.sill ?? 0)) return false;
              if (!useArc || !zone.swing) return true;
              const { hinge, radius } = zone.swing;
              const dx = hinge.x - clamp(hinge.x, p.x, right(p));
              const dy = hinge.y - clamp(hinge.y, p.y, top(p));
              return Math.hypot(dx, dy) < radius;
            }),
        );
        if (set.length) {
          items.push(...set);
          break;
        }
      }
    } else items.push(...kitchenSet(interior, ports, clear));
  }
  if (room.type === RoomType.Bedroom) {
    bedroom();
    refineBedroom();
  }
  if (room.type === RoomType.Storage) storage();
  if (room.type === RoomType.Bedroom && !items.some((item) => item.type === 'bed')) return [];
  return items.map((p) => {
    const spec = catalogue(p.kind);
    const item = createFurnitureItem({
      id: room.id + '__fit_' + p.kind,
      roomId: room.id,
      flatId: room.unitId,
      floorId: floor.id,
      kind: p.kind,
      type: p.type,
      label: spec.label,
      category: spec.category,
      xMm: p.x,
      yMm: p.y,
      widthMm: p.w,
      depthMm: p.h,
      heightMm: spec.defaultHeightMm,
      rotationDeg: 90 * p.side,
    });
    return p.showerEntry ? { ...item, showerEntry: p.showerEntry } : item;
  });
}
