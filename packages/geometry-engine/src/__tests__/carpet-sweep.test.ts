import { describe, expect, it } from 'vitest';
import { createFloor, createRoom, createWall, rectToPolygon, RoomType } from '@ai-floor-planner/core';
import { measureUnitCarpetAreas } from '../regulatory-measurements';
import { measureApartmentAreaLedger } from '../apartment-ledger';

function fixture(angle: number) {
  const point=({x,y}:{x:number;y:number})=>({x:20000+x*Math.cos(angle)-y*Math.sin(angle),y:20000+x*Math.sin(angle)+y*Math.cos(angle)});
  const polygon=(x:number,y:number,w:number,h:number)=>({points:rectToPolygon(x,y,w,h).points.map(point)});
  const floor=createFloor({buildingId:'test',level:1,boundary:polygon(0,0,10000,10000)});
  const rooms=[0,5000].map((x,i)=>({...createRoom({floorId:floor.id,type:i?RoomType.Bedroom:RoomType.Living,x,y:0,width:5000,height:10000}),id:'room'+i,unitId:'unit',boundary:polygon(x,0,5000,10000)}));
  const wall={...createWall({floorId:floor.id,startPoint:point({x:5000,y:0}),endPoint:point({x:5000,y:10000}),thickness:115,roomIds:rooms.map(r=>r.id)}),wallUse:'INTERNAL_PARTITION' as const};
  return {...floor,rooms,walls:[wall],apartmentUnits:[{id:'unit',unitType:'2BHK',unitIndex:1,boundary:floor.boundary}]};
}
describe('exact carpet wall integration',()=>{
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
