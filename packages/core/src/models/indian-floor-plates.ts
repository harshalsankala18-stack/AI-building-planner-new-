import type { Point, Polygon } from '../types/geometry';

export const INDIAN_FLOOR_PLATES = {
  triangle_wedge: 'Triangular / Corner-Plot Wedge',
  y_shape_triwing: 'Y-Shape Tri-Wing',
  c_shape_courtyard: 'C-Shape Plaza',
  o_shape_donut: 'O-Shape Courtyard',
  butterfly_pinwheel: 'Butterfly Pinwheel',
  s_shape_serpentine: 'S-Shape Serpentine',
} as const;
export type IndianFloorPlate = keyof typeof INDIAN_FLOOR_PLATES;

export function isIndianFloorPlate(shape: unknown): shape is IndianFloorPlate {
  return (
    typeof shape === 'string' &&
    Object.prototype.hasOwnProperty.call(INDIAN_FLOOR_PLATES, shape)
  );
}

type Envelope = { x: number; y: number; w: number; h: number };
/** Trim the free end of each apartment wing, keeping its central gallery frontage intact. */
export function butterflyWingPlate(
  box: Envelope,
  core: Envelope,
  mirror = false,
) {
  const gallery = 1500;
  const left = core.x - gallery,
    right = core.x + core.w + gallery;
  const top = core.y - gallery,
    bottom = core.y + core.h + gallery;
  const x1 = box.x + box.w,
    y1 = box.y + box.h;
  const dx = Math.min(
    Math.round(box.w * 0.15),
    Math.max(0, left - box.x - 2000),
  );
  const dy = Math.min(
    Math.round(box.h * 0.15),
    Math.max(0, top - box.y - 2000),
  );
  const rect = (x: number, y: number, w: number, h: number) => ({
    x: mirror ? box.x + x1 - x - w : x,
    y,
    w,
    h,
  });
  const flats = [
    rect(box.x + dx, box.y, right - box.x - dx, top - box.y),
    rect(right, box.y + dy, x1 - right, bottom - box.y - dy),
    rect(left, bottom, x1 - left - dx, y1 - bottom),
    rect(box.x, top, left - box.x, y1 - top - dy),
  ];
  const recesses = [
    rect(box.x, box.y, dx, top - box.y),
    rect(right, box.y, x1 - right, dy),
    rect(x1 - dx, bottom, dx, y1 - bottom),
    rect(box.x, y1 - dy, left - box.x, dy),
  ];
  const points = [
    [box.x + dx, box.y],
    [right, box.y],
    [right, box.y + dy],
    [x1, box.y + dy],
    [x1, bottom],
    [x1 - dx, bottom],
    [x1 - dx, y1],
    [left, y1],
    [left, y1 - dy],
    [box.x, y1 - dy],
    [box.x, top],
    [box.x + dx, top],
  ].map(([x, y]) => ({ x: mirror ? box.x + x1 - x! : x!, y: y! }));
  return {
    flats,
    recesses,
    outline: { points: mirror ? points.reverse() : points },
  };
}
export function indianFloorPlate(
  shape: IndianFloorPlate,
  box: Envelope,
): { outline: Polygon; courts: Polygon[] } {
  const local = (x: number, y: number): Point => ({
    x: Math.round(box.x + x),
    y: Math.round(box.y + y),
  });
  const scaled = (pairs: number[][]): Polygon => ({
    points: pairs.map(([x, y]) => local(x! * box.w, y! * box.h)),
  });
  const courts: Polygon[] = [];
  let outline: Polygon;
  switch (shape) {
    case 'triangle_wedge':
      outline = scaled([
        [0, 0],
        [1, 0],
        [0, 1],
      ]);
      break;
    case 'y_shape_triwing': {
      // Size the oblique arms in world millimetres so rectangular plots retain 120-degree axes.
      const half = Math.min(box.w, box.h) * 0.18;
      const slant = (box.w / 2 - half / 2) / Math.cos(Math.PI / 6);
      const top = slant / 2 + half * Math.sin(Math.PI / 3);
      const points: Point[] = [];
      for (const deg of [-150, -30, 90]) {
        const angle = (deg * Math.PI) / 180,
          dx = Math.cos(angle),
          dy = Math.sin(angle);
        const length = deg === 90 ? box.h - top : slant;
        if (length <= half)
          throw new RangeError('Plot is too shallow for a three-wing plan.');
        for (const side of [-1, 1])
          points.push(
            local(
              box.w / 2 + length * dx - side * half * dy,
              top + length * dy + side * half * dx,
            ),
          );
        const bisector = angle + Math.PI / 3;
        const shoulder = Math.max(
          half / Math.sin(Math.PI / 3),
          Math.min(box.w, box.h) * 0.405,
        );
        points.push(
          local(
            box.w / 2 + shoulder * Math.cos(bisector),
            top + shoulder * Math.sin(bisector),
          ),
        );
      }
      outline = { points };
      break;
    }
    case 'c_shape_courtyard':
      outline = scaled([
        [0, 0],
        [1, 0],
        [1, 0.28],
        [0.35, 0.28],
        [0.35, 0.72],
        [1, 0.72],
        [1, 1],
        [0, 1],
      ]);
      break;
    case 'o_shape_donut': {
      const w = Math.max(4500, box.w * 0.3),
        h = Math.max(4500, box.h * 0.3);
      if (w >= box.w || h >= box.h)
        throw new RangeError(
          'A central courtyard requires at least 4.5 m of clearance on both axes.',
        );
      const x = (box.w - w) / 2,
        y = (box.h - h) / 2;
      outline = scaled([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]);
      courts.push({
        points: [
          local(x, y),
          local(x, y + h),
          local(x + w, y + h),
          local(x + w, y),
        ],
      });
      break;
    }
    case 'butterfly_pinwheel':
      outline = scaled([
        [0.18, 0],
        [0.52, 0],
        [0.52, 0.18],
        [1, 0.18],
        [1, 0.52],
        [0.82, 0.52],
        [0.82, 1],
        [0.48, 1],
        [0.48, 0.82],
        [0, 0.82],
        [0, 0.48],
        [0.18, 0.48],
      ]);
      break;
    case 's_shape_serpentine': {
      const curve = Array.from({ length: 25 }, (_, i) => [
        i / 24,
        0.16 + 0.16 * Math.sin((i * Math.PI) / 12),
      ]);
      outline = scaled([
        ...curve,
        ...curve
          .slice()
          .reverse()
          .map(([x, y]) => [x!, y! + 0.68]),
      ]);
      break;
    }
  }
  return { outline, courts };
}

/** Find a clear axis-aligned furnishing area wholly inside a simple room polygon.
 * Between consecutive vertex heights each boundary intersection is linear, so
 * intersecting the two end widths certifies the whole strip, including recesses.
 */
export function inscribedFurnishingBox(boundary: Polygon) {
  const points = boundary.points;
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs);
  const minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const full = { minX, maxX, minY, maxY };
  if (
    points.length === 4 &&
    points.every(
      (p) => (p.x === minX || p.x === maxX) && (p.y === minY || p.y === maxY),
    )
  )
    return full;
  const levels = [
    ...new Set([
      ...ys,
      ...Array.from(
        { length: 15 },
        (_, i) => minY + ((i + 1) * (maxY - minY)) / 16,
      ),
    ]),
  ].sort((a, b) => a - b);
  type Span = readonly [number, number];
  const strips = levels.slice(1).map((bottom, index) => {
    const top = levels[index]!,
      mid = (top + bottom) / 2;
    const edges = points
      .flatMap((a, i) => {
        const b = points[(i + 1) % points.length]!;
        if (mid <= Math.min(a.y, b.y) || mid >= Math.max(a.y, b.y)) return [];
        const x = (y: number) => a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
        return [
          {
            mid: x(mid),
            lo: Math.min(x(top), x(bottom)),
            hi: Math.max(x(top), x(bottom)),
          },
        ];
      })
      .sort((a, b) => a.mid - b.mid);
    const spans: Span[] = [];
    for (let i = 0; i + 1 < edges.length; i += 2) {
      const left = edges[i]!.hi,
        right = edges[i + 1]!.lo;
      if (left < right) spans.push([left, right]);
    }
    return spans;
  });
  let best: typeof full | undefined,
    area = 0;
  for (let i = 0; i < strips.length; i++) {
    let spans = strips[i]!;
    for (let j = i; j < strips.length && spans.length; j++) {
      if (j > i)
        spans = spans.flatMap(([lo, hi]) =>
          strips[j]!.flatMap(([a, b]): Span[] => {
            const left = Math.max(lo, a),
              right = Math.min(hi, b);
            return right > left ? [[left, right]] : [];
          }),
        );
      for (const [left, right] of spans) {
        const size = (levels[j + 1]! - levels[i]!) * (right - left);
        if (size > area) {
          area = size;
          best = {
            minX: left,
            maxX: right,
            minY: levels[i]!,
            maxY: levels[j + 1]!,
          };
        }
      }
    }
  }
  return best;
}
