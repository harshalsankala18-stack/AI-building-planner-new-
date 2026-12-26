import { expect } from 'vitest';
import type { Building, Floor } from '@ai-floor-planner/core';
import { columnFootprint, pointInPolygon, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { describeWashroomDucts } from '../mep/washroom-ducts';

// Independently cut each run at every possible boundary of these rectilinear
// rooms. Inspect the actual polygons between cuts, including recessed corners.
export function checkBathRoutes(b: Building, f: Floor, count: number) {
  const plan = b.mepEngineering!.floors.find(p=>p.floorId===f.id)!;
  const rows = describeWashroomDucts(b,f);
  expect(rows).toHaveLength(count);
  expect(new Set(rows.map(row=>row.stackId)).size).toBe(count);
  const posts = f.columns.map(c=>polygonBoundingBox(columnFootprint(c)));
  const wet = f.rooms.filter(r=>r.unitId && (r.type==='utility' || r.type==='kitchen')).map(r=>{
    const position = plan.runs.find(t=>t.roomId===r.id && t.kind==='WP')!.points.at(-1)!;
    const stack = rows.find(row=>row.position?.x===position.x && row.position.y===position.y)!;
    return {...stack, bathId:r.id, status:'remote' as const};
  });
  for (const row of [...rows,...wet]) {
    expect(row.status).not.toBe('unresolved');
    const bath = f.rooms.find(r=>r.id===row.bathId)!;
    const duct = f.rooms.find(r=>r.id===row.ductId)!;
    const spaces = row.status==='adjacent' ? [bath,duct] : [duct,...f.rooms.filter(r=>
      r.unitId===bath.unitId && r.type!=='balcony' && (r.id===bath.id || r.type!=='utility'))];
    const runs = plan.runs.filter(r=>r.roomId===bath.id && ['SP','WP','CWS'].includes(r.kind));
    expect(runs.map(r=>r.kind).sort()).toEqual(bath.type==='bathroom' ? ['CWS','CWS','SP','WP','WP'] : ['CWS','WP']);
    for (const {points,kind} of runs) {
      expect(kind==='CWS' ? points[0] : points.at(-1)).toEqual(row.position);
      for (let i=1; i<points.length; i++) {
        const a=points[i-1]!, z=points[i]!;
        expect(a.x===z.x || a.y===z.y).toBe(true);
        expect(posts.every(c=>Math.max(a.x,z.x)<=c.x-55 || Math.min(a.x,z.x)>=c.x+c.width+55 ||
          Math.max(a.y,z.y)<=c.y-55 || Math.min(a.y,z.y)>=c.y+c.height+55)).toBe(true);
        const axis=a.x===z.x ? 'y' : 'x';
        const lo=Math.min(a[axis],z[axis]), hi=Math.max(a[axis],z[axis]);
        const cuts=spaces.flatMap(r=>r.boundary.points.map(p=>p[axis])).filter(v=>v>lo && v<hi);
        const limits=[lo,...new Set(cuts),hi].sort((x,y)=>x-y);
        for(let k=1;k<limits.length;k++){
          const mid={...a,[axis]:(limits[k]!+limits[k-1]!)/2};
          expect(spaces.some(r=>pointInPolygon(mid,r.boundary)),bath.id+' '+kind+' '+JSON.stringify(mid)).toBe(true);
        }
      }
    }
  }
}
