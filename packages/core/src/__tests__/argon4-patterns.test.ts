import { describe, expect, it } from 'vitest';
import {
  isMatchingMassing,
  mapBuildingShapeToMassingShape,
  patternCatalog,
  retrievePatterns,
  importSurveyCsv,
  importGeoJsonParcel,
  compareDesigns,
} from '../index';

describe('ARGON4 retrieval, diversity and survey controls', () => {
  it.each(patternCatalog.filter((p) => p.id.startsWith('study-') || p.id === 'fan-0'))(
    'guards $family against unknown or conflicting strategy and disabled retrieval',
    (p) => {
      const q = { role: 'residential', family: p.family, widthMm: 60000, depthMm: 50000 } as const;
      expect(isMatchingMassing(p.family, mapBuildingShapeToMassingShape(p.family))).toBe(true);
      expect(isMatchingMassing(p.family, 'UNKNOWN')).toBe(false);
      expect(isMatchingMassing(p.family, p.family === 'curved_arc' ? 'H_SHAPE_WING' : 'CURVED_ARC')).toBe(
        false,
      );
      expect(retrievePatterns(q, [p])).toHaveLength(1);
      expect(retrievePatterns(q, [{ ...p, review: 'NEGATIVE' }])).toHaveLength(0);
      expect(retrievePatterns({ ...q, disabled: [p.id] }, [p])).toHaveLength(0);
    },
  );
  it('ranks by aspect, respects permissions and disables without promoting a negative', () => {
    const q = { role: 'residential', family: 'curved_arc', widthMm: 60000, depthMm: 50000 } as const;
    const fan = patternCatalog.find((p) => p.id === 'fan-0')!;
    expect(retrievePatterns(q)[0]?.pattern.id).toBe('fan-0');
    const restricted = [
      { ...fan, rights: 'METADATA_ONLY' as const },
      { ...fan, review: 'NEGATIVE' as const },
    ];
    expect(retrievePatterns(q, restricted)).toEqual([]);
    expect(retrievePatterns({ ...q, disabled: [fan.id] }, [fan])).toEqual([]);
    expect(retrievePatterns({ ...q, widthMm: 7000 }, [fan])).toEqual([]);
    expect(retrievePatterns({ ...q, role: 'site' }, [fan])).toEqual([]);
  });
  it('does not reward list order, seed labels or a one-bin distance change', () => {
    const a = {
      edges: ['living|kitchen', 'living|passage'],
      zones: ['2BHK/private'],
      cores: ['stair/4', 'lift/9'],
      coreGroups: 1,
    };
    const b = { ...a, edges: [...a.edges].reverse(), cores: ['stair/5', 'lift/9'] };
    expect(compareDesigns(a, b).distinct).toBe(false);
  });
  it('preserves equivalent surveyed boundaries in mm and feet regardless of winding', () => {
    const a = importSurveyCsv('0,0,0\n1,100,0\n2,100,100\n3,0,100', 'ft');
    const b = importSurveyCsv('0,0,0\n1,0,30480\n2,30480,30480\n3,30480,0', 'mm');
    expect(a.parcel?.netParcelAreaM2).toBeCloseTo(929.0304, 5);
    expect(b.parcel?.netParcelAreaM2).toBeCloseTo(929.0304, 5);
  });
  it('blocks ambiguous feature selection and self crossing boundaries', () => {
    const feature = {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [73, 18],
            [73.001, 18],
            [73.001, 18.001],
            [73, 18],
          ],
        ],
      },
    };
    const text = JSON.stringify({ type: 'FeatureCollection', features: [feature, feature] });
    expect(importGeoJsonParcel(text).ok).toBe(false);
    expect(importGeoJsonParcel(text, 1).ok).toBe(true);
    expect(importGeoJsonParcel(text, 3).ok).toBe(false);
    expect(importSurveyCsv('0,0,0\n1,60,50\n2,0,50\n3,60,0', 'm').ok).toBe(false);
  });
});
