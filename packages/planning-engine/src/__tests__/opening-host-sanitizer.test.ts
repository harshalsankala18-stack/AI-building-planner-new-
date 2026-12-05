import { describe, expect, it } from 'vitest';
import { createFloor, createWall, rectToPolygon, WindowType, WallType, DoorType, SwingDirection, type Floor } from '@ai-floor-planner/core';
import { sanitizeAndClampOpeningsToHostWalls } from '../apartment/residential-openings';

function fixture(angle: number): Floor {
  const floor = createFloor({ buildingId: 'test', level: 1, boundary: rectToPolygon(0,0,8000,8000) });
  const wall = { ...createWall({ floorId: floor.id, startPoint: {x:0,y:0},
    endPoint: {x:2000*Math.cos(angle),y:2000*Math.sin(angle)}, thickness:230, type:WallType.External }), roomIds:['room'] };
  return { ...floor, walls:[wall], windows:[{ id:'win', floorId:floor.id, wallId:wall.id, roomId:'room',
    position:{x:3000,y:3000}, width:5000, height:1500, sillHeight:900, type:WindowType.Casement }],
    doors:[{ id:'door',floorId:floor.id,wallId:wall.id,position:{x:-500,y:80},width:800,height:2100,
      type:DoorType.Single,swingDirection:SwingDirection.Inward,connectsRooms:['room','__outside'] }] };
}

describe('final host-wall sanitation', () => {
  it.each([0, Math.PI/3, -Math.PI/3, Math.PI/2, Math.PI])('contains both endpoints at angle %s', angle => {
    const original=fixture(angle), floor=sanitizeAndClampOpeningsToHostWalls(original);
    expect(floor.windows).toHaveLength(1);
    expect(floor.doors).toHaveLength(1);
    for(const opening of [...floor.windows,...floor.doors]) {
      const station=opening.position.x*Math.cos(angle)+opening.position.y*Math.sin(angle);
      expect(Math.abs(opening.position.x*Math.sin(angle)-opening.position.y*Math.cos(angle))).toBeLessThan(1e-8);
      expect(station-opening.width/2).toBeGreaterThanOrEqual(150-1e-8);
      expect(station+opening.width/2).toBeLessThanOrEqual(1850+1e-8);
    }
    expect(original.windows[0]!.width).toBe(5000);
    expect(sanitizeAndClampOpeningsToHostWalls(floor)).toEqual(floor);
  });
  it('rebinds a replaced host only to a nearby wall belonging to the room',()=>{
    const f=fixture(0), window={...f.windows[0]!,wallId:'removed',width:800,position:{x:1000,y:200}};
    const out=sanitizeAndClampOpeningsToHostWalls({...f,windows:[window]});
    expect(out.windows[0]!.wallId).toBe(f.walls[0]!.id);
    expect(sanitizeAndClampOpeningsToHostWalls({...f,windows:[{...window,roomId:'unrelated'}]}).windows).toHaveLength(0);
    expect(sanitizeAndClampOpeningsToHostWalls({...f,windows:[{...window,position:{x:1000,y:251}}]}).windows).toHaveLength(0);
  });
  it('drops invalid widths and unhostable slivers',()=>{
    const f=fixture(0);
    expect(sanitizeAndClampOpeningsToHostWalls({...f,windows:[{...f.windows[0]!,width:NaN}]}).windows).toHaveLength(0);
    const small={...f,walls:[{...f.walls[0]!,endPoint:{x:749,y:0}}]};
    const out=sanitizeAndClampOpeningsToHostWalls(small);
    expect(out.windows).toHaveLength(0);
    expect(out.doors).toHaveLength(0);
  });
});
