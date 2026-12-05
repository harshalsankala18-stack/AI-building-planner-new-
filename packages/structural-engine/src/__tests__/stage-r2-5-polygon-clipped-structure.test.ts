import { describe, it, expect } from 'vitest';
import { ColumnShape, Direction, RoomType, createBuilding, createRoom, rectToPolygon } from '@ai-floor-planner/core';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';
import { buildingToFrame } from '../building-to-frame.js';
import { plateMeasure } from '../structural-plate.js';

const outlines: Record<string, Ring> = {
  L: [[0,0],[36,0],[36,12],[16,12],[16,32],[0,32]],
  U: [[0,0],[36,0],[36,32],[24,32],[24,10],[12,10],[12,32],[0,32]],
  H: [[0,0],[10,0],[10,10],[26,10],[26,0],[36,0],[36,32],[26,32],[26,20],[10,20],[10,32],[0,32]],
  Y: [[15,0],[21,0],[21,11],[34,23],[29,29],[18,19],[7,29],[2,23],[15,11]],
  Triangle: [[0,0],[36,0],[0,32]],
};

describe('architectural footprint to frame', () => {
  it.each(Object.entries(outlines))('clips every storey, slab and foundation support to the %s plate', (shape, ring) => {
    const points = ring.map(([x,y]) => ({ x:x*1000, y:y*1000 }));
    const site = { plotWidth:52000, plotDepth:64000, roadFacing:Direction.North, plannedFloorCount:7,
      setbacks:{front:3000,rear:3000,left:2000,right:2000} };
    const box = rectToPolygon(0,0,36000,32000);
    const names = ['B1','STILT','1F','2F','3F','4F','TERRACE'];
    const building = createBuilding({ projectId:'test', name:'Clipped frame', site,
      floors:names.map((name,level) => ({buildingId:'test',name,level,floorHeight:3000,boundary:box})) });
    const occupied = [ring.map(([x,y]): [number,number] => [x*1000,y*1000])];
    const shaftX = shape === 'Y' ? 16500 : 4000;
    const shaft = rectToPolygon(shaftX,2000,1500,2000);
    const plate: MultiPolygon = clip.difference(occupied, [shaft.points.map(p=>[p.x,p.y])]);
    const floors = building.floors.map((f,i) => {
      const residential = i >= 2 && i <= 5;
      const rooms = residential ? [{...createRoom({floorId:f.id, type:RoomType.Living,name:'Flat',x:0,y:0,width:36000,height:32000}),
        unitId:'flat-1',boundary:{points}},
        {...createRoom({floorId:f.id,type:RoomType.Lift,name:'Lift',x:shaftX,y:2000,width:1500,height:2000}),boundary:shaft}] : [];
      return {...f, floorUse: residential ? 'RESIDENTIAL' as const : i===0 ? 'BASEMENT' as const : i===1 ? 'STILT_PARKING' as const : 'ROOF' as const,
        rooms, apartmentUnits: residential ? [{id:'flat-1',unitIndex:1,unitType:'2BHK' as const,boundary:{points}}] : [],
        columns:Array.from({length:90},(_,j)=>({id:'col-'+j,floorId:f.id,shape:ColumnShape.Rectangular,
          position:{x:j%10*4000,y:Math.floor(j/10)*4000},width:350,depth:500,isStructural:true})) };
    });
    const frame = buildingToFrame({...building,floors});
    expect(frame.levels.map(l=>l.storyName)).toEqual(names);
    expect(frame.baseColumnNodes.length).toBeGreaterThan(2);
    // Independent point/segment checks include the boundary and sample
    // the entire segment, including slender notches between quarter points.
    const inside = (x:number,y:number) => {
      let hit=false;
      for(let i=0,j=points.length-1;i<points.length;j=i++) {
        const a=points[i]!, b=points[j]!, dx=b.x-a.x, dy=b.y-a.y;
        if (Math.abs((x-a.x)*dy-(y-a.y)*dx)<0.01 && (x-a.x)*(x-b.x)+(y-a.y)*(y-b.y)<=0.01) return true;
        if((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) hit=!hit;
      }
      return hit;
    };
    expect(frame.columns.every(c=>inside(c.xMm,c.yMm))).toBe(true);
    expect(frame.baseColumnNodes.every(c=>inside(c.xMm,c.yMm))).toBe(true);
    for(const beam of frame.beams) {
      const [a,b]=[beam.startMm,beam.endMm];
      for(let t=0;t<=1;t+=0.0625) expect(inside(a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]))).toBe(true);
    }
    const panels = frame.slabs.filter(s=>s.floorIndex===2);
    const union = clip.union(panels[0]!.footprintMm!, ...panels.slice(1).map(s=>s.footprintMm!));
    expect(plateMeasure(clip.xor(union,plate)).areaM2).toBeLessThan(0.00001);
    expect(panels.reduce((sum,s)=>sum+s.areaM2,0)).toBeCloseTo(plateMeasure(plate).areaM2,5);
  });
});
