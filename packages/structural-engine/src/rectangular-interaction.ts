/** Strain-compatible IS rectangular section, with optional concentric welded
 * I core. Compression is positive. Dimensions are mm and stress is MPa. */
type InteractionPoint = { p: number; m: number };
type Curve = InteractionPoint[];
type Strip = { top: number; bottom: number; steelWidth: number };

const curves = new Map<string, Curve>();

export function rectangularInteraction(
  b: number,
  d: number,
  fck: number,
  fy: number,
  area: number,
  count: number,
  coverToCentre: number,
  core: readonly [number, number, number, number] | null,
  weakAxis: boolean,
): Curve {
  const key = [b, d, fck, fy, area, count, coverToCentre, core, weakAxis].join('|');
  const cached = curves.get(key);
  if (cached) return cached;

  // Each strip has constant breadth. Core steel replaces concrete within
  // its flanges and web. The strip ordinate is measured from its top face.
  const strips: Strip[] = [];
  if (core) {
    const [bw, h, tf, tw] = core;
    const halfDepth = weakAxis ? bw / 2 : h / 2;
    const inner = weakAxis ? tw / 2 : h / 2 - tf;
    const boundaries = [0, d / 2 - halfDepth, d / 2 - inner, d / 2 + inner, d / 2 + halfDepth, d];
    const breadths = weakAxis ? [0, 2 * tf, h, 2 * tf, 0] : [0, bw, tw, bw, 0];
    for (let i = 0; i < 5; i++) {
      strips.push({ top: boundaries[i]!, bottom: boundaries[i + 1]!, steelWidth: breadths[i]! });
    }
  } else {
    strips.push({ top: 0, bottom: d, steelWidth: 0 });
  }

  const steel = (strain: number, limit: number) => Math.max(-limit, Math.min(limit, 200000 * strain));
  const concrete = (strain: number) => {
    const t = Math.max(0, Math.min(1, strain / 0.002));
    return (0.67 * fck / 1.5) * t * (2 - t);
  };

  const bars: number[] = [];
  const sideCount = count / 4;
  for (let i = 0; i < sideCount; i++) bars.push(coverToCentre);
  for (let i = 0; i < sideCount; i++) {
    bars.push(coverToCentre + (d - 2 * coverToCentre) * i / sideCount);
  }
  for (let i = 0; i < sideCount; i++) bars.push(d - coverToCentre);
  for (let i = 0; i < sideCount; i++) {
    bars.push(d - coverToCentre - (d - 2 * coverToCentre) * i / sideCount);
  }

  const result: Curve = [];
  const intervals = 120;
  for (let j = 0; j <= intervals; j++) {
    // Sample from near-pure tension to nearly uniform axial compression.
    const neutral = d * Math.exp(-6 + 12 * j / intervals);
    const topStrain = neutral <= d ? 0.0035 : 0.002 / (1 - (3 * d) / (7 * neutral));
    const strain = (z: number) => topStrain * (1 - z / neutral);
    let axial = 0;
    let moment = 0;
    for (const strip of strips) {
      const cuts = [strip.top, strip.bottom];
      for (const strainLimit of [0, 0.002, 320 / 200000, -320 / 200000]) {
        const z = neutral * (1 - strainLimit / topStrain);
        if (z > strip.top && z < strip.bottom) cuts.push(z);
      }
      cuts.sort((a, c) => a - c);
      for (let i = 1; i < cuts.length; i++) {
        const half = (cuts[i]! - cuts[i - 1]!) / 2;
        const mid = (cuts[i]! + cuts[i - 1]!) / 2;
        // Two-point Gauss integration is exact on these polynomial segments.
        for (const z of [mid - half / Math.sqrt(3), mid + half / Math.sqrt(3)]) {
          const e = strain(z);
          const force = half * ((b - strip.steelWidth) * concrete(e) + strip.steelWidth * steel(e, 320));
          axial += force;
          moment += force * (d / 2 - z);
        }
      }
    }
    for (const z of bars) {
      const e = strain(z);
      const force = (area / count) * (steel(e, fy / 1.15) - concrete(e));
      axial += force;
      moment += force * (d / 2 - z);
    }
    result.push({ p: axial / 1000, m: Math.abs(moment) / 1e6 });
  }
  result.sort((a, b) => a.p - b.p);
  if (curves.size >= 2048) {
    const firstKey = curves.keys().next().value;
    if (firstKey !== undefined) curves.delete(firstKey);
  }
  curves.set(key, result);
  return result;
}

export function momentAtAxial(curve: Curve, p: number, axisCorrection = 1): number {
  if (p < curve[0]!.p || p > curve[curve.length - 1]!.p) return 0;
  let lo = 0;
  let hi = curve.length - 1;
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1;
    if (curve[mid]!.p < p) lo = mid;
    else hi = mid;
  }
  const a = curve[lo]!;
  const b = curve[hi]!;
  const value = b.p === a.p ? Math.min(a.m, b.m) : a.m + ((b.m - a.m) * (p - a.p)) / (b.p - a.p);
  return value * axisCorrection;
}


