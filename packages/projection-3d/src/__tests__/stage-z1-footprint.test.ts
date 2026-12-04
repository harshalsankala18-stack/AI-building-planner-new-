import { describe, expect, it } from 'vitest';
import {
  canonicalParkingBays,
  type Floor,
  type Building,
} from '@ai-floor-planner/core';
import {
  clipPlateSegment,
  occupiedFloorPlate,
  plateContains,
} from '../exterior-footprint';

const rect = (x: number, y: number, w: number, h: number) => ({
  points: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});
const room = (x: number, y: number, w: number, h: number, type = 'living') => ({
  type,
  x,
  y,
  width: w,
  height: h,
  boundary: rect(x, y, w, h),
  tags: [],
});
describe('canonical massing', () => {
  it('keeps two oblique wings that share a computed vertex renderable', () => {
    // The same junction was interpolated from opposing ends of adjoining walls.
    const vertices = [
      [[30040.212079537196,11282.407994986776],[30711.67363154135,12685.890026860281],[12814.82863769471,13023.052811052272]],
      [[30040.212079537192,11282.40799498678],[30925.979381443296,5212.261832329916],[37090,13283.297987236132]],
    ];
    const floor = {buildingShape:'y_shape_triwing', boundary:rect(0,0,40000,20000),
      rooms:vertices.map(v=>({...room(0,0,40000,20000),boundary:{points:v.map(([x,y])=>({x,y}))}}))} as unknown as Floor;
    const plate=occupiedFloorPlate(floor);
    for(const v of vertices) {
      expect(plateContains(plate,v.reduce((s,p)=>s+p[0]!,0)/3,v.reduce((s,p)=>s+p[1]!,0)/3)).toBe(true);
    }
    expect(plateContains(plate,25000,8000)).toBe(false);
  });
  it.each(['u', 'h'])(
    '%s courtyards remain open under a crossing beam or facade',
    (shape) => {
      const f = {
        boundary: rect(0, 0, 20000, 20000),
        rooms: [
          room(0, 0, 6000, 20000),
          room(14000, 0, 6000, 20000),
          room(6000, shape === 'u' ? 0 : 7000, 8000, 6000),
        ],
      } as unknown as Floor;
      const plate = occupiedFloorPlate(f);
      for (const y of shape === 'u' ? [18000] : [2000, 18000]) {
        expect(plateContains(plate, 10000, y)).toBe(false);
        expect(clipPlateSegment(plate, { x: 0, y }, { x: 20000, y })).toEqual([
          { startPoint: { x: 0, y }, endPoint: { x: 6000, y } },
          { startPoint: { x: 14000, y }, endPoint: { x: 20000, y } },
        ]);
        expect(
          clipPlateSegment(plate, { x: 6000, y }, { x: 14000, y }),
        ).toHaveLength(0);
      }
    },
  );
  it('places only cars whose entire rack fits a parking bay and clears every column by 400 mm', () => {
    const f = {
      id: 'stilt',
      floorUse: 'STILT_PARKING',
      floorHeight: 4200,
      level: 0,
      boundary: rect(0, 0, 10000, 5000),
      rooms: [
        room(0, 0, 5000, 2500, 'parking'),
        room(5000, 0, 5000, 2500, 'parking'),
        room(8000, 2500, 5000, 2500, 'parking'),
      ],
      columns: [{ position: { x: 4900, y: 1250 }, width: 200, depth: 200 }],
    };
    const bays = canonicalParkingBays({ floors: [f] } as unknown as Building);
    expect(bays).toHaveLength(0);
    f.columns = [];
    expect(
      canonicalParkingBays({ floors: [f] } as unknown as Building).map(
        (b) => b.x,
      ),
    ).toEqual([2.5, 7.5]);
  });
});
