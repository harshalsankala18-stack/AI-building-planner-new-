import type { Point, Polygon } from '../types/geometry';
import type { WingEnvelope } from './radial-wing-frame';

export interface CrescentBand {
  readonly version: 1;
  readonly center: Point;
  readonly innerRadiusMm: number;
  readonly outerRadiusMm: number;
  readonly sweepRad: number;
  readonly chordErrorMm: number;
  readonly segments: number;
  readonly outline: Polygon;
}

// Chromium and Node can round libm differently, producing different canonical
// vertices for the same band. Evaluate sin/cos with identical IEEE arithmetic
// on the supported half-sweep (<= 80 degrees). At |a| <= pi/2 the first
// omitted cosine term is bounded by (pi/2)^26 / 26! < 4e-22.
function bandTrig(a: number) {
  if (Math.abs(a) > Math.PI / 2) return { sin: Math.sin(a), cos: Math.cos(a) };
  const square = a * a;
  let sin = 1;
  let cos = 1;
  for (let i = 24; i >= 2; i -= 2) {
    sin = 1 - (sin * square) / (i * (i + 1));
    cos = 1 - (cos * square) / (i * (i - 1));
  }
  return { sin: a * sin, cos };
}

/** Local +y goes down the sheet. t=0 is the left end. */
export function arcPoint(band: Pick<CrescentBand, 'center' | 'sweepRad'>, t: number, radius: number): Point {
  const a = (t - 0.5) * band.sweepRad;
  const { sin, cos } = bandTrig(a);
  return { x: band.center.x + radius * sin, y: band.center.y - radius * cos };
}

export function fitCrescent(box: WingEnvelope, depthMm: number, sweepDeg = 56, errorMm = 8): CrescentBand {
  if (
    ![box.x, box.y, box.w, box.h, depthMm, sweepDeg, errorMm].every(Number.isFinite) ||
    Math.min(box.w, box.h, depthMm, errorMm) <= 0 ||
    sweepDeg < 5 ||
    sweepDeg > 160 ||
    errorMm > 10
  )
    throw new RangeError('Invalid crescent dimensions, sweep or sampling error');
  const sweepRad = (sweepDeg * Math.PI) / 180;
  const { sin, cos } = bandTrig(sweepRad / 2);
  const outerRadiusMm = Math.min(box.w / (2 * sin), (box.h - depthMm * cos) / (1 - cos));
  const innerRadiusMm = outerRadiusMm - depthMm;
  if (!(innerRadiusMm > 0))
    throw new RangeError(
      'Crescent depth consumes the inner radius. Increase the envelope or reduce the depth.',
    );
  const rise = outerRadiusMm - innerRadiusMm * cos;
  const center = { x: box.x + box.w / 2, y: box.y + (box.h - rise) / 2 + outerRadiusMm };
  const segments = 2 * Math.ceil(sweepRad / (4 * Math.acos(1 - errorMm / outerRadiusMm)));
  if (!Number.isSafeInteger(segments) || segments < 2 || segments > 4096)
    throw new RangeError('Crescent sampling budget exceeded');
  const run = (r: number) =>
    Array.from({ length: segments + 1 }, (_, i) => arcPoint({ center, sweepRad }, i / segments, r));
  return {
    version: 1,
    center,
    sweepRad,
    outerRadiusMm,
    innerRadiusMm,
    segments,
    chordErrorMm: outerRadiusMm * (1 - bandTrig(sweepRad / (2 * segments)).cos),
    outline: { points: [...run(outerRadiusMm), ...run(innerRadiusMm).reverse()] },
  };
}
