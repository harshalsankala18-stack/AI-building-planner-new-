import { describe, it, expect } from 'vitest';
import { DxfReader } from '@node-projects/acad-ts';
import { canonicalToDxf, inspectDxf } from '../dxf/canonical-to-dxf.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

describe('floor CAD drawing', () => {
  const building = createMockCanonicalBuilding();
  it('round-trips R2018 editable entities, millimetres and discipline visibility', () => {
    const result = canonicalToDxf(building, 'floor-0');
    const doc = DxfReader.readFromStream(
      new TextEncoder().encode(result.dxfText),
    );
    expect(doc.header!.insUnits).toBe(4);
    expect(result.dxfText).toContain('AC1032');
    expect(inspectDxf(result.dxfText)).toEqual({
      layerNames: result.layerNames,
      layerCount: result.layerCount,
      entityCount: result.entityCount,
    });
    expect([...doc.entities!]).toHaveLength(result.entityCount);
    expect(doc.layers!.get('A-WALL-EXT').isOn).toBe(true);
    expect(doc.layers!.get('S-COLS').isOn).toBe(true);
    // Group 62 encodes the off flag as a negative ACI on the layer record.
    expect(result.dxfText).toMatch(/\bS-BEAM\s+70\s+0\s+62\s+-3\s+6\s+DASHED/);
    expect(doc.layers!.get('S-BEAM').lineType?.name).toBe('DASHED');
    expect(doc.layers!.get('A-WALL-EXT').lineWeight).toBe(50);
    expect(
      [...doc.entities!].some(
        (e) => e.objectName === 'ARC' && e.layer.name === 'A-DOOR',
      ),
    ).toBe(true);
  });
  it('exports editable arc glazing at the specified radius for a curved balcony', () => {
    const floor=building.floors[0]!;
    const room=floor.rooms[0]!;
    const r=1500, center={x:5000,y:4800};
    const arc={center,radius:r,start:{x:center.x+r,y:center.y},end:{x:center.x,y:center.y+r},
      mid:{x:center.x+r/Math.sqrt(2),y:center.y+r/Math.sqrt(2)}};
    const curved={...room,balconyCurve:{geometry:'curved_arc' as const,arcBulgeMm:450,arcs:[arc]}};
    const altered={...building,floors:[{...floor,rooms:[curved,...floor.rooms.slice(1)]}]};
    const dxf=canonicalToDxf(altered,floor.id);
    const parsed=DxfReader.readFromStream(new TextEncoder().encode(dxf.dxfText));
    const entities=[...parsed.entities!];
    const glass=entities.filter(e=>e.objectName==='ARC' && e.layer.name==='A-GLAZ');
    expect(glass.some(e=>'radius' in e && e.radius===r)).toBe(true);
    expect(inspectDxf(dxf.dxfText).entityCount).toBe(entities.length);
  });
  it('rejects missing floors, malformed sections, truncated and appended drawings', () => {
    expect(() => canonicalToDxf(building, 'missing')).toThrow();
    for (const text of [
      'SECTION\nENTITIES\nEOF',
      '0\nSECTION\n2\nHEADER\n0\nEOF',
      '0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n0\nLINE',
    ]) {
      expect(() => inspectDxf(text)).toThrow();
    }
  });
});
