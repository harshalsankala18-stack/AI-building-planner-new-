/** Exact arithmetic on the decimal representation of canonical model numbers.
 * Fractions remain local to measurement and feasibility. Never put bigint on the wire.
 */
function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
}

export class AreaFraction {
  private constructor(private readonly n: bigint, private readonly d: bigint) {}

  static of(value: number): AreaFraction {
    if (!Number.isFinite(value)) throw new RangeError('Expected a finite area or dimension.');
    const [mantissa, exp] = String(value).split('e');
    const places = (mantissa!.split('.')[1]?.length ?? 0) - Number(exp ?? 0);
    const digits = BigInt(mantissa!.replace('.', ''));
    return places < 0 ? new AreaFraction(digits * 10n ** BigInt(-places), 1n)
      : AreaFraction.reduce(digits, 10n ** BigInt(places));
  }

  private static reduce(n: bigint, d: bigint) {
    if (d === 0n) throw new RangeError('Cannot divide by zero area.');
    const scale = gcd(n, d) * (d < 0n ? -1n : 1n);
    return new AreaFraction(n / scale, d / scale);
  }

  add(b: AreaFraction) { return AreaFraction.reduce(this.n * b.d + b.n * this.d, this.d * b.d); }
  sub(b: AreaFraction) { return AreaFraction.reduce(this.n * b.d - b.n * this.d, this.d * b.d); }
  mul(b: AreaFraction) { return AreaFraction.reduce(this.n * b.n, this.d * b.d); }
  div(b: AreaFraction) { return AreaFraction.reduce(this.n * b.d, this.d * b.n); }

  compare(b: AreaFraction): -1 | 0 | 1 {
    const delta = this.n * b.d - b.n * this.d;
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  }

  /** For display only. Compare before conversion, especially for recurring shares. */
  value(): number {
    if (this.n === 0n) return 0;
    const approximate = Number(this.n) / Number(this.d);
    if (Number.isFinite(approximate) && approximate !== 0) return approximate;
    const sign = this.n < 0n ? -1 : 1;
    const num = String(this.n < 0n ? -this.n : this.n);
    const den = String(this.d);
    const a = num.slice(0, 16), b = den.slice(0, 16);
    const scale = (num.length - a.length) - (den.length - b.length);
    return sign * (Number(String(Number(a) / Number(b)) + 'e' + scale) || Number.MIN_VALUE);
  }

  fraction(): string { return this.d === 1n ? String(this.n) : this.n + '/' + this.d; }
}

export const MM2_PER_SQ_FT = 92903.04;
export const SQUARE_FOOT = AreaFraction.of(MM2_PER_SQ_FT);

export function signedAreaDifference(measuredMm2: number | AreaFraction, targetSqFt: number): number {
  const area = typeof measuredMm2 === 'number' ? AreaFraction.of(measuredMm2) : measuredMm2;
  return area.div(SQUARE_FOOT).sub(AreaFraction.of(targetSqFt)).value();
}
