import { describe, expect, it, vi } from 'vitest';
import { createFloor, createRoom, createWall, rectToPolygon, RoomType } from '@ai-floor-planner/core';
import { measureUnitCarpetAreas } from '../regulatory-measurements';
import { measureApartmentAreaLedger } from '../apartment-ledger';
import { visitPlanarCells } from '../planar-cells';
import * as planar from '../planar-cells';
import { createFlatAreaMeasurer, measureFlatAreaComponents } from '../flat-area-components';

it('integrates a split parapet strip on a skew plate and rejects crossing corners', () => {
  const plate = { points: [{x:0,y:0},{x:1200,y:100},{x:1100,y:1000},{x:0,y:1000}] };
  const strip = { points: [{x:100,y:500},{x:330,y:500},{x:330,y:501},{x:100,y:501}] };
  let area = 0;
  expect(visitPlanarCells([plate, strip], (_x, _y, a, inside) => {
    if (inside.has(0) && inside.has(1)) area += a;
  })).toBe(true);
  expect(area).toBeCloseTo(230, 6);
  const crossed = { points: [0,2,1,3].map(i => strip.points[i]!) };
  expect(visitPlanarCells([plate, crossed], () => {})).toBe(false);
});

function fixture(angle: number) {
  const point=({x,y}:{x:number;y:number})=>({x:20000+x*Math.cos(angle)-y*Math.sin(angle),y:20000+x*Math.sin(angle)+y*Math.cos(angle)});
  const polygon=(x:number,y:number,w:number,h:number)=>({points:rectToPolygon(x,y,w,h).points.map(point)});
  const floor=createFloor({buildingId:'test',level:1,boundary:polygon(0,0,10000,10000)});
  const rooms=[0,5000].map((x,i)=>({...createRoom({floorId:floor.id,type:i?RoomType.Bedroom:RoomType.Living,x,y:0,width:5000,height:10000}),id:'room'+i,unitId:'unit',boundary:polygon(x,0,5000,10000)}));
  const wall={...createWall({floorId:floor.id,startPoint:point({x:5000,y:0}),endPoint:point({x:5000,y:10000}),thickness:115,roomIds:rooms.map(r=>r.id)}),wallUse:'INTERNAL_PARTITION' as const};
  return {...floor,rooms,walls:[wall],apartmentUnits:[{id:'unit',unitType:'2BHK',unitIndex:1,boundary:floor.boundary}]};
}
describe('exact carpet wall integration',()=>{
  it('reuses only identical angled sweeps and rechecks ownership, roles, wall solids and IDs', () => {
    const base = fixture(Math.PI / 6);
    const repeated = { ...base, id: 'second', level: 2,
      rooms: base.rooms.map(r => ({ ...r, id: 'second:' + r.id })),
      walls: base.walls.map(w => ({ ...w, id: 'second:' + w.id, roomIds: w.roomIds.map(id => 'second:' + id) })),
    };
    const measure = createFlatAreaMeasurer();
    const reference = measureFlatAreaComponents(base);
    expect(reference.issues).toEqual([]);
    const sweep = vi.spyOn(planar, 'visitPlanarCells');
    try {
      const initial = measure(base);
      initial.components.clear();
      expect(measure(repeated)).toEqual(reference);
      expect(sweep).toHaveBeenCalledTimes(1);
      expect(createFlatAreaMeasurer()(base)).toEqual(reference);
      expect(sweep).toHaveBeenCalledTimes(2);
    } finally { sweep.mockRestore(); }
    const changedFloors = [
      { ...repeated, walls: repeated.walls.map(w => ({ ...w, thickness: 116 })) },
      { ...repeated, walls: repeated.walls.map(w => ({ ...w, wallUse: 'EXTERNAL' as const })) },
      { ...repeated, walls: repeated.walls.map(w => ({ ...w, roomIds: ['missing', w.roomIds[1]!] })) },
      { ...repeated, rooms: repeated.rooms.map(r => ({ ...r, type: RoomType.Balcony })) },
      { ...repeated, rooms: repeated.rooms.map(r => ({ ...r, unitId: 'missing' })) },
      { ...repeated, rooms: repeated.rooms.map(r => ({ ...r, id: 'duplicate' })) },
      { ...repeated, apartmentUnits: repeated.apartmentUnits.map(u => ({ ...u, id: 'new' })) },
      { ...repeated, voidBoundaries: [rectToPolygon(21000, 22000, 200, 200)] },
    ];
    for (const floor of changedFloors) {
      const fresh = measureFlatAreaComponents(floor);
      expect(fresh).not.toEqual(reference);
      expect(measure(floor)).toEqual(fresh);
    }
    expect(measure(repeated)).toEqual(reference);
  });
  it.each([0,Math.PI/6,Math.PI/3,-Math.PI/4])('preserves carpet area after rotation %s',angle=>{
    const f=fixture(angle),m=measureUnitCarpetAreas(f)[0]!;
    expect(m.supported).toBe(true);
    expect(m.internalWallAreaMm2).toBeCloseTo(1150000,2);
    expect(m.usableAreaMm2).toBeCloseTo(98850000,2);
    expect(m.areaMm2).toBeCloseTo(100000000,2);
  });
  it('rekeys repeated-storey measurements and invalidates edits',()=>{
    const f=fixture(Math.PI/3),first=measureApartmentAreaLedger(f);
    const changed={...f,id:'second-floor',rooms:f.rooms.map(r=>({...r,id:'second:'+r.id})),walls:f.walls.map(w=>({...w,roomIds:w.roomIds.map(id=>'second:'+id)}))};
    const next=measureApartmentAreaLedger(changed);
    expect(next.roomUsable['second:room0']).toBeCloseTo(first.roomUsable.room0!,4);
    expect(next.roomUsable.room0).toBeUndefined();
    const wider={...changed,walls:changed.walls.map(w=>({...w,thickness:230}))};
    expect(measureApartmentAreaLedger(wider).wall).toBeGreaterThan(next.wall);
  });
});
