import { describe, expect, it } from 'vitest';
import { arcPoint, fitCrescent } from '../models/crescent';

describe('cross-runtime crescent sampling', () => {
  it('preserves the analytic circle over the full supported sweep range', () => {
    for (const degrees of [5, 56, 90, 160]) {
      const band = fitCrescent({ x: -530, y: 152, w: 60000, h: 50000 }, 14000, degrees);
      expect(band.chordErrorMm).toBeLessThanOrEqual(8);
      for (const radius of [band.innerRadiusMm, band.outerRadiusMm]) {
        for (let i = 0; i <= 128; ++i) {
          const t = i / 128;
          const angle = ((t - 0.5) * degrees * Math.PI) / 180;
          const point = arcPoint(band, t, radius);
          expect(point.x).toBeCloseTo(band.center.x + Math.sin(angle) * radius, 8);
          expect(point.y).toBeCloseTo(band.center.y - Math.cos(angle) * radius, 8);
        }
      }
    }
  });
});
