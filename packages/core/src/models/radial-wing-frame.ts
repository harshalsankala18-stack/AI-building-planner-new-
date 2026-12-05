import type { Point, Polygon } from "../types/geometry";

export interface WingEnvelope {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface WingFrame {
  origin: Point;
  axis: Point;
  width: number;
  length: number;
}

/** Coordinates start on the face of the core, with v measured from the wing centreline. */
export function wingPoint(frame: WingFrame, u: number, v: number): Point {
  const { origin, axis } = frame;
  return {
    x: origin.x + axis.x * u - axis.y * v,
    y: origin.y + axis.y * u + axis.x * v,
  };
}

export function triwingFrame(
  box: WingEnvelope,
  heading = 0,
  strategy?: { depthM: number; lengthM: number },
) {
  const width = Math.min(
    15000,
    Math.max(
      10500,
      strategy ? strategy.depthM * 1000 : Math.min(box.w, box.h) * 0.48,
    ),
  );
  const apothem = width / (2 * Math.sqrt(3));
  const axes = [-60, 60, 180].map((deg) => {
    const a = ((deg + heading) * Math.PI) / 180;
    return { x: Math.cos(a), y: Math.sin(a) };
  });
  function make(lengths: number[]) {
    const wings = axes.map((axis, i) => ({
      axis,
      origin: { x: axis.x * apothem, y: axis.y * apothem },
      width,
      length: lengths[i]!,
    }));
    const points = wings.flatMap((f) => [
      wingPoint(f, 0, -width / 2),
      wingPoint(f, f.length, -width / 2),
      wingPoint(f, f.length, width / 2),
    ]);
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    const x = Math.min(...xs),
      y = Math.min(...ys);
    return {
      wings,
      points,
      x,
      y,
      w: Math.max(...xs) - x,
      h: Math.max(...ys) - y,
    };
  }
  const maxLength = Math.min(22000, (strategy?.lengthM ?? 22) * 1000);
  const minLength = Math.min(10500, maxLength);
  // The two oblique wings set the lateral span. The third can shorten
  // independently to fit a shallow lot without shortening the frontage.
  const fits = (s: number, t: number) => {
    const p = make([s, s, t]);
    return p.w <= box.w + 0.001 && p.h <= box.h + 0.001;
  };
  const fitLength = (test: (length: number) => boolean, lower: number) => {
    let lo = lower,
      hi = maxLength;
    for (let k = 0; k < 32; k++) {
      const mid = (lo + hi) / 2;
      if (test(mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const minimum = fits(minLength, minLength) ? minLength : 0;
  const side = fitLength((s) => fits(s, minimum), minimum);
  const stem = fitLength((t) => fits(side, t), minimum);
  const raw = make([side, side, stem]);
  const center = {
    x: box.x + (box.w - raw.w) / 2 - raw.x,
    y: box.y + (box.h - raw.h) / 2 - raw.y,
  };
  const shift = (p: Point) => ({ x: p.x + center.x, y: p.y + center.y });
  const outline: Polygon = { points: raw.points.map(shift) };
  return {
    center,
    outline,
    wings: raw.wings.map((f) => ({ ...f, origin: shift(f.origin) })),
    core: { points: raw.wings.map((f) => shift(wingPoint(f, 0, -width / 2))) },
  };
}

/** The transverse Y orientation leaves the two oblique frontages free to grow
 * independently of the back wing on wide street-facing plots. */
export function planningTriwingFrame(
  box: WingEnvelope,
  heading: number,
  flats: number,
  strategy?: { depthM: number; lengthM: number },
  mixedLargeUnits = false,
) {
  if (flats === 4 && !mixedLargeUnits) {
    const d4 = Math.min(13.8, Math.max(12.8, Math.ceil(Math.min(box.w, box.h) * 0.0038) / 10));
    return triwingFrame(box, heading + 90, { depthM: d4, lengthM: 22 });
  }
  // Fit the range of dimensions that can actually host the requested local room bays.
  // An AI room budget remains a target within that feasible range.
  const minimumDepth = flats === 6 ? 14.5 : flats >= 4 ? (mixedLargeUnits ? 12.6 : 12.2) : 10.5;
  const maximumDepth = flats === 6 ? 15 : flats === 3 ? 11.4 : 14.5;
  const depthM = Math.min(
    maximumDepth,
    Math.max(
      minimumDepth,
      strategy?.depthM ??
        (flats === 6
          ? 14.8
          : flats === 3
            ? 11.2
            : Math.min(box.w, box.h) * 0.00043),
    ),
  );
  const lengthM =
    flats === 3
      ? Math.max(14, Math.min(14.7, strategy?.lengthM ?? 14.7))
      : flats === 6
        ? Math.max(18.5, strategy?.lengthM ?? 22)
        : mixedLargeUnits
          ? Math.max(15.5, strategy?.lengthM ?? 22)
          : 22;
  return triwingFrame(box, heading + 90, { depthM, lengthM });
}
