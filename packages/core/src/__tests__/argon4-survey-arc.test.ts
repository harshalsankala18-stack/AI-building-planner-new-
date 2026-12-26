import { describe, expect, it } from 'vitest';
import {
  fitCrescent,
  feasibilityFootprint,
  importSurveyCsv,
  importGeoJsonParcel,
  validateAndNormalizeParcel,
} from '../index';

const title = {
  type: 'Polygon',
  coordinates: [
    [
      [73.85, 18.52],
      [73.8506, 18.52],
      [73.8506, 18.5205],
      [73.85, 18.5205],
      [73.85, 18.52],
    ],
    [
      [73.8501, 18.5201],
      [73.8501, 18.5202],
      [73.8502, 18.5202],
      [73.8502, 18.5201],
      [73.8501, 18.5201],
    ],
  ],
};
describe('ARGON4 survey controls', () => {
  it('preserves geographic provenance separately from metric origin through normalisation', () => {
    const p = importGeoJsonParcel(JSON.stringify(title)).parcel!;
    expect(p.netParcelAreaM2).toBeCloseTo(3407.61, 1);
    expect(p.originMm).toEqual({ x: 0, y: 0 });
    const roundTrip = validateAndNormalizeParcel(JSON.parse(JSON.stringify(p))).parcel!;
    expect(roundTrip.holeRingsMm).toHaveLength(1);
    expect(roundTrip.surveyCoordinates?.rings).toEqual(title.coordinates);
    expect(roundTrip.surveyCoordinates?.originLonLat).toEqual([73.85, 18.52]);
  });
  it('rejects intersecting titles, unclosed and ambiguous inputs', () => {
    for (const coordinates of [
      [...title.coordinates, title.coordinates[1]],
      [title.coordinates[0]!.slice(1)],
      [
        [
          [900, 500],
          [910, 510],
          [900, 510],
          [900, 500],
        ],
      ],
    ])
      expect(importGeoJsonParcel(JSON.stringify({ ...title, coordinates })).ok).toBe(false);
    expect(
      importGeoJsonParcel(JSON.stringify({ type: 'FeatureCollection', features: [title, title] })).ok,
    ).toBe(false);
    expect(importGeoJsonParcel(JSON.stringify(title), 5).ok).toBe(false);
  });
  it.each(['m', 'ft', 'mm'] as const)('keeps the notch in %s with numeric row IDs and no header', (unit) => {
    const s = unit === 'mm' ? 1000 : unit === 'ft' ? 1000 / 304.8 : 1;
    const csv = [
      [0, 0],
      [60, 0],
      [60, 30],
      [40, 30],
      [40, 50],
      [0, 50],
    ]
      .map(([x, y], i) => [i, x! * s, y! * s].join(','))
      .join('\n');
    expect(importSurveyCsv(csv, unit).parcel?.netParcelAreaM2).toBeCloseTo(2600, 6);
    expect(importSurveyCsv('P0,0,0\nP1,60,50\nP2,0,50\nP3,60,0', unit).ok).toBe(false);
    expect(importSurveyCsv('id,x,y\n0,,1\n1,60,0\n2,60,50\n3,0,50', unit).ok).toBe(false);
  });
});
it('fits both analytic edges with bounded error and rejects collapsed offsets', () => {
  const box = { x: 2000, y: 3000, w: 56000, h: 45000 };
  const arc = fitCrescent(box, 15600);
  expect(arc.chordErrorMm).toBeLessThanOrEqual(10);
  expect(arc.outline).toEqual(feasibilityFootprint('curved_arc', box).outline);
  for (const [i, p] of arc.outline.points.entries()) {
    expect(Math.hypot(p.x - arc.center.x, p.y - arc.center.y)).toBeCloseTo(
      i <= arc.segments ? arc.outerRadiusMm : arc.innerRadiusMm,
      6,
    );
    expect(p.x).toBeGreaterThanOrEqual(box.x - 0.001);
    expect(p.y).toBeLessThanOrEqual(box.y + box.h + 0.001);
  }
  expect(() => fitCrescent(box, 60000)).toThrow(/inner radius/);
});
