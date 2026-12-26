import { describe, expect, it } from 'vitest';
import {
  importBearingTraverse,
  importDxfParcel,
  importGeoJsonParcel,
  importSurveyCsv,
} from '../site-importers';

describe('Batch 01.14.10 — Offline survey, bearing, GeoJSON & DXF parcel importers', () => {
  it('imports CSV coordinates in metres and converts accurately to mm', () => {
    const csv = 'id,x,y\nP1,0,0\nP2,48,0\nP3,30,54\nP4,0,54';
    const res = importSurveyCsv(csv, 'm');
    expect(res.ok).toBe(true);
    expect(res.parcel!.netParcelAreaM2).toBeCloseTo(2106, 4);
  });

  it('traverses closed bearing/distance legs and rejects open traverses without inventing missing legs', () => {
    const closed = importBearingTraverse([
      { length: 48, bearingDeg: 90 },
      { length: 54, bearingDeg: 0 },
      { length: 48, bearingDeg: 270 },
      { length: 54, bearingDeg: 180 },
    ], 'm');
    expect(closed.ok).toBe(true);
    expect(closed.closureErrorMm!).toBeLessThan(1e-3);
    expect(closed.parcel!.netParcelAreaM2).toBeCloseTo(2592, 3);

    const open = importBearingTraverse([
      { length: 48, bearingDeg: 90 },
      { length: 54, bearingDeg: 0 },
      { length: 40, bearingDeg: 270 },
    ], 'm');
    expect(open.ok).toBe(false);
    expect(open.closureErrorMm!).toBeGreaterThan(5000);
  });

  it('imports RFC 7946 GeoJSON Polygon with hole and warns on multiple titles without merging', () => {
    const fc = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'plot-a',
          properties: { name: 'Title A' },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [[72.8, 19.0], [72.8005, 19.0], [72.8005, 19.0005], [72.8, 19.0005], [72.8, 19.0]],
              [[72.8002, 19.0002], [72.8003, 19.0002], [72.8003, 19.0003], [72.8002, 19.0003], [72.8002, 19.0002]],
            ],
          },
        },
        {
          type: 'Feature',
          id: 'plot-b',
          geometry: {
            type: 'Polygon',
            coordinates: [[[72.81, 19.0], [72.8104, 19.0], [72.8104, 19.0004], [72.81, 19.0]]],
          },
        },
      ],
    });
    const res = importGeoJsonParcel(fc, 0);
    expect(res.ok).toBe(true);
    expect(res.holeRingsMm).toHaveLength(1);
    expect(res.candidateBoundaries).toHaveLength(2);
    expect(res.warnings.some((w) => w.includes('Never auto-merged'))).toBe(true);
    expect(res.parcel!.netParcelAreaM2).toBeLessThan(res.parcel!.outerAreaM2);
  });

  it('imports closed DXF LWPOLYLINE with $INSUNITS and rejects missing units, open polylines, and bulges', () => {
    const validDxf = [
      '9', '$INSUNITS', '70', '6',
      '0', 'LWPOLYLINE', '8', 'PLOT', '70', '1',
      '10', '0', '20', '0',
      '10', '48', '20', '0',
      '10', '48', '20', '54',
      '10', '0', '20', '54',
      '0', 'ENDSEC',
    ].join('\n');
    const ok = importDxfParcel(validDxf);
    expect(ok.ok).toBe(true);
    expect(ok.parcel!.netParcelAreaM2).toBeCloseTo(2592, 4);

    const noUnits = validDxf.replace('9\n$INSUNITS\n70\n6\n', '');
    expect(importDxfParcel(noUnits).ok).toBe(false);

    const openDxf = validDxf.replace('70\n1\n', '70\n0\n');
    expect(importDxfParcel(openDxf).ok).toBe(false);

    const bulgeDxf = validDxf.replace('10\n48\n20\n0\n', '10\n48\n20\n0\n42\n0.5\n');
    expect(importDxfParcel(bulgeDxf).ok).toBe(false);
  });
});
