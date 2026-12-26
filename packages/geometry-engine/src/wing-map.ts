import {
  indianFloorPlate,
  type IndianFloorPlate,
  type Point,
  type Polygon,
} from '@ai-floor-planner/core';

type Box = { x: number; y: number; w: number; h: number };
type Segment = readonly [Point, Point];
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const lerp = (a: Point, b: Point, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const center = (p: Point[]) => ({
  x: p.reduce((n, v) => n + v.x, 0) / p.length,
  y: p.reduce((n, v) => n + v.y, 0) / p.length,
});

/** A continuous, piecewise-affine map shared by rooms, host walls and openings. */
export function createWingMap(
  shape: IndianFloorPlate,
  box: Box,
  core?: Box,
  targetOutline?: Polygon,
  alignedCoreCenter?: Point,
) {
  const outline = targetOutline ?? indianFloorPlate(shape, box).outline;
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
  const srcCenter = core
    ? { x: core.x + core.w / 2, y: core.y + core.h / 2 }
    : center(corners);
  const inner = core
    ? { x: core.x - 1250, y: core.y - 1250, w: core.w + 2500, h: core.h + 2500 }
    : {
        x: srcCenter.x - box.w * 0.08,
        y: srcCenter.y - box.h * 0.13,
        w: box.w * 0.16,
        h: box.h * 0.26,
      };
  const innerCorners = [
    { x: inner.x, y: inner.y },
    { x: inner.x + inner.w, y: inner.y },
    { x: inner.x + inner.w, y: inner.y + inner.h },
    { x: inner.x, y: inner.y + inner.h },
  ];
  let targetCenter = srcCenter;
  const seams: Segment[] = [];
  let map: (p: Point) => Point;
  if (shape === 's_shape_serpentine') {
    const lower = outline.points
      .slice(0, 25)
      .map((p) =>
        p.x >= inner.x - box.w / 24 && p.x <= inner.x + inner.w + box.w / 24
          ? { ...p, y: box.y + box.h * 0.16 }
          : p,
      );
    for (const p of lower.slice(1, -1))
      seams.push([
        { x: p.x, y: box.y },
        { x: p.x, y: box.y + box.h },
      ]);
    map = (p) => {
      const i = Math.min(
        23,
        Math.max(0, Math.floor(((p.x - box.x) / box.w) * 24)),
      );
      const a = lower[i]!,
        b = lower[i + 1]!;
      return {
        x: p.x,
        y:
          a.y +
          ((b.y - a.y) * (p.x - a.x)) / (b.x - a.x) +
          0.68 * (p.y - box.y),
      };
    };
  } else if (shape === 'c_shape_courtyard') {
    // The U donor opens at an end wall. Turn that opening onto the side facade.
    map = (p) => ({
      x: box.x + box.w * (1 - (p.y - box.y) / box.h),
      y: box.y + (box.h * (p.x - box.x)) / box.w,
    });
  } else if (shape === 'o_shape_donut') {
    map = (p) => p; // The ring topology supplies the actual interior courtyard and loop.
  } else {
    if (shape === 'triangle_wedge')
      targetCenter = { x: box.x + box.w * 0.28, y: box.y + box.h * 0.28 };
    if (shape === 'y_shape_triwing')
      targetCenter = center([
        outline.points[2]!,
        outline.points[5]!,
        outline.points[8]!,
      ]);
    targetCenter = alignedCoreCenter ?? {
      x: Math.round(targetCenter.x),
      y: Math.round(targetCenter.y),
    };
    // Keep directions as vectors. Converting to an angle and back gave
    // different last bits in Chromium and Node. That split shared parking
    // edges into different polygons during the later stilt subtraction.
    const ray = (p: Point, c: Point): Point => {
      const { x, y } = sub(p, c);
      const length = Math.sqrt(x*x + y*y);
      if (!length) throw new Error('Wing vertex coincides with the projection centre.');
      return { x: x / length, y: y / length };
    };
    const half = ({x,y}: Point) => y < 0 || (y === 0 && x > 0) ? 0 : 1;
    const order = (a: Point,b: Point) => half(a) - half(b) || cross(b,a);
    const rays = [
      ...outline.points.map((p) => ray(p, targetCenter)),
      ...corners.map((p) => ray(p, srcCenter)),
      ...innerCorners.map((p) => ray(p, srcCenter)),
    ].sort(order)
      .filter((a,i,all) => !i || order(a,all[i-1]!) !== 0);
    function rayHit(c: Point, v: Point, ring: readonly Point[]) {
      let nearest = Infinity;
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!,
          edge = sub(q, p),
          den = cross(v, edge);
        if (Math.abs(den) < 1e-8) return;
        const t = cross(sub(p, c), edge) / den,
          u = cross(sub(p, c), v) / den;
        if (t > 0 && u >= -1e-8 && u <= 1 + 1e-8)
          nearest = Math.min(nearest, t);
      });
      if (!Number.isFinite(nearest))
        throw new Error('Incomplete floor plate boundary.');
      return { x: c.x + nearest * v.x, y: c.y + nearest * v.y };
    }
    const src = rays.map((a) => rayHit(srcCenter, a, corners));
    const dst = rays.map((a) => rayHit(targetCenter, a, outline.points));
    const srcInner = rays.map((a) => rayHit(srcCenter, a, innerCorners));
    const translate = (p: Point) => ({
      x: p.x + targetCenter.x - srcCenter.x,
      y: p.y + targetCenter.y - srcCenter.y,
    });
    const dstInner = srcInner.map(translate);
    const triangles: Array<{ src: Point[]; dst: Point[] }> = [];
    src.forEach((p, i) => {
      const j = (i + 1) % src.length;
      seams.push(
        [srcInner[i]!, p],
        [srcInner[i]!, src[j]!],
        [srcInner[i]!, srcInner[j]!],
      );
      triangles.push(
        {
          src: [srcInner[i]!, p, src[j]!],
          dst: [dstInner[i]!, dst[i]!, dst[j]!],
        },
        {
          src: [srcInner[i]!, src[j]!, srcInner[j]!],
          dst: [dstInner[i]!, dst[j]!, dstInner[j]!],
        },
      );
    });
    map = (p) => {
      if (
        p.x >= inner.x - 1e-7 &&
        p.x <= inner.x + inner.w + 1e-7 &&
        p.y >= inner.y - 1e-7 &&
        p.y <= inner.y + inner.h + 1e-7
      )
        return translate(p);
      for (const tri of triangles) {
        const [a, b, c] = tri.src as [Point, Point, Point],
          [A, B, C] = tri.dst as [Point, Point, Point];
        const u = sub(b, a),
          v = sub(c, a),
          d = sub(p, a),
          det = cross(u, v);
        if (Math.abs(det) < 1e-8) continue;
        const f = cross(d, v) / det,
          g = cross(u, d) / det;
        if (f >= -1e-7 && g >= -1e-7 && f + g <= 1 + 1e-7)
          return {
            x: A.x + (B.x - A.x) * f + (C.x - A.x) * g,
            y: A.y + (B.y - A.y) * f + (C.y - A.y) * g,
          };
      }
      throw new RangeError('Floor vertex falls outside its source envelope.');
    };
  }
  // Split at every crossed affine seam. Shared edges receive identical intermediate vertices.
  function line(a: Point, b: Point, mergeSubmillimetre = false) {
    const v = sub(b, a),
      values = [0, 1];
    for (const [c, d] of seams) {
      const w = sub(d, c),
        den = cross(v, w);
      if (Math.abs(den) < 1e-8) continue;
      const t = cross(sub(c, a), w) / den,
        u = cross(sub(c, a), v) / den;
      if (t > 1e-8 && t < 1 - 1e-8 && u >= -1e-8 && u <= 1 + 1e-8)
        values.push(t);
    }
    const chain = values
      .sort((a, b) => a - b)
      .filter((n, i, s) => i === 0 || n - s[i - 1]! > 1e-8)
      .map((t) => ({ t, point: map(lerp(a, b, t)) }));
    if (!mergeSubmillimetre) return chain;
    // Coalesce subdivisions closer than the canonical millimetre resolution.
    // Traverse from the same world endpoint for reversed room boundaries.
    const reverse = a.x > b.x || (a.x === b.x && a.y > b.y);
    if (reverse) chain.reverse();
    const result = [chain[0]!];
    const last = chain[chain.length - 1]!;
    const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
    for (const v of chain.slice(1, -1)) {
      if (
        dist(result[result.length - 1]!.point, v.point) >= 1 &&
        dist(last.point, v.point) >= 1
      )
        result.push(v);
    }
    result.push(last);
    return reverse ? result.reverse() : result;
  }
  function polygon(p: Polygon): Polygon {
    const points = p.points.flatMap((a, i) =>
      line(a, p.points[(i + 1) % p.points.length]!)
        .slice(0, -1)
        .map((v) => v.point),
    );
    const simplified = points.filter((q, i) => {
      const a = points[(i + points.length - 1) % points.length]!,
        b = points[(i + 1) % points.length]!;
      return Math.abs(cross(sub(q, a), sub(b, q))) > 0.001;
    });
    return { points: simplified.length >= 3 ? simplified : points };
  }
  return { map, line, polygon };
}
