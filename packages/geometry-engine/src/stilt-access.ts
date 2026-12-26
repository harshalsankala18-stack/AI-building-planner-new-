import { isPhysicalBoundary, type Building, type Floor, type Point, type Room, type StiltCoordination } from '@ai-floor-planner/core';
import { polygonBoundingBox } from './polygon';
import { columnFootprint } from './structural-plate';
import { rectangularBounds } from './regulatory-measurements';

type Box={x:number;y:number;width:number;height:number};
const overlaps=(a:Box,b:Box)=>a.x<b.x+b.width && b.x<a.x+a.width && a.y<b.y+b.height && b.y<a.y+a.height;
const segments=(path:readonly Point[],half:number)=>path.slice(1).map((p,i)=>{
  const q=path[i]!;
  return {x:Math.min(p.x,q.x)-half,y:Math.min(p.y,q.y)-half,
    width:Math.abs(p.x-q.x)+2*half,height:Math.abs(p.y-q.y)+2*half};
});
const centre=(b:Box)=>({x:b.x+b.width/2,y:b.y+b.height/2});
const gates=(b:Building)=>(b.site.accessPoints??[]).filter(g=>g.id.startsWith('acc_main_') &&
  g.position.y===b.site.plotDepth && g.width>0);

function coveredByDrives(b:Building,strip:Box) {
  const zones=b.site.siteZones??[];
  if(strip.height<=0 || strip.y<0 || strip.x<0 || strip.x+strip.width>b.site.plotWidth ||
    strip.y+strip.height>b.site.plotDepth)return false;
  const lanes=zones.filter(z=>z.regulatoryUse==='DRIVEWAY')
    .map(z=>rectangularBounds(z.boundary)).filter(r=>r && r.x<=strip.x && r.maxX>=strip.x+strip.width)
    .sort((r,t)=>r!.y-t!.y);
  let end=strip.y;
  for(const lane of lanes)if(lane!.y<=end)end=Math.max(end,lane!.maxY);
  return end>=strip.y+strip.height && !zones.some(z=>z.regulatoryUse!=='DRIVEWAY' &&
    overlaps(strip,polygonBoundingBox(z.boundary)) && (z.kind==='service'||z.kind==='garden'));
}

// Split finished wall strips at hosted physical openings. A semantic room
// connection cannot cut a different wall or a mislocated threshold.
function wallStrips(f:Floor) {
  return f.walls.filter(isPhysicalBoundary).flatMap(w=>{
    const a=w.startPoint,d=w.endPoint,vertical=a.x===d.x;
    const axis=vertical?'y':'x',normal=vertical?'x':'y';
    const lo=Math.min(a[axis],d[axis]),hi=Math.max(a[axis],d[axis]);
    const openings=f.doors.filter(o=>o.wallId===w.id && Math.abs(o.position[normal]-a[normal])<=5 &&
      o.width>0 && o.position[axis]-o.width/2>=lo && o.position[axis]+o.width/2<=hi)
      .map(o=>({left:o.position[axis]-o.width/2,right:o.position[axis]+o.width/2})).sort((u,v)=>u.left-v.left);
    const solids:Box[]=[];
    let cursor=lo;
    for(const gap of [...openings,{left:hi,right:hi}]){
      if(gap.left>cursor)solids.push(vertical?
        {x:a.x-w.thickness/2,y:cursor,width:w.thickness,height:gap.left-cursor}:
        {x:cursor,y:a.y-w.thickness/2,width:gap.left-cursor,height:w.thickness});
      cursor=Math.max(gap.right,cursor);
    }
    return solids;
  });
}

/** Geometric screening for the north-entry family. The width here is a
 * synthetic envelope, never an accessibility standard or clear door rating. */
export function measureStiltAccess(b:Building,f:Floor):NonNullable<StiltCoordination['access']>{
  const walkWidthMm=900,half=walkWidthMm/2;
  const zones=b.site.siteZones??[];
  const gate=b.site.accessPoints?.find(g=>g.id==='acc_walk_entry');
  const walk=zones.find(z=>z.id==='site_zone_north_walk');
  const path=walk && rectangularBounds(walk.boundary);
  const cross=zones.find(z=>z.id==='site_zone_cross_aisle');
  const drive=cross && rectangularBounds(cross.boundary);
  const foyer=f.rooms.find(r=>r.type==='foyer');
  const entry=f.doors.find(d=>foyer && d.connectsRooms.includes(foyer.id) && d.connectsRooms.some(id=>id.endsWith('EXTERIOR')));
  const columns=f.columns.map(c=>polygonBoundingBox(columnFootprint(c)));
  const siteObstacles=zones.filter(z=>z.kind==='service'||z.kind==='garden').map(z=>polygonBoundingBox(z.boundary));
  const solids=[...columns,...wallStrips(f),...siteObstacles,
    ...f.rooms.filter(r=>r.type==='parking'||r.type==='service_shaft'||r.type==='bathroom'||r.type==='custom')];
  const hosted=(d:Floor['doors'][number])=>f.walls.find(w=>{
    const horizontal=w.startPoint.y===w.endPoint.y,axis=horizontal?'x':'y',normal=horizontal?'y':'x';
    // A lobby can lead directly through an open threshold to the stairs.
    return w.id===d.wallId && (isPhysicalBoundary(w)||w.boundaryRole==='OPEN_BOUNDARY') &&
      Math.abs(d.position[normal]-w.startPoint[normal])<=5 &&
      d.position[axis]-d.width/2>=Math.min(w.startPoint[axis],w.endPoint[axis]) &&
      d.position[axis]+d.width/2<=Math.max(w.startPoint[axis],w.endPoint[axis]);
  });
  const walkOK=!!(entry && foyer && hosted(entry)?.roomIds.includes(foyer.id) &&
    gate && path && drive && gate.width>=walkWidthMm &&
    gate.position.y===b.site.plotDepth && entry.position.x===gate.position.x && entry.width>=walkWidthMm &&
    path.x<=gate.position.x-half && path.maxX>=gate.position.x+half && path.maxY===gate.position.y &&
    drive.x<=gate.position.x-half && drive.maxX>=gate.position.x+half && drive.maxY===path.y &&
    drive.y>=entry.position.y);
  const crossing=walkOK?[{x:gate!.position.x,y:drive!.maxY},{x:gate!.position.x,y:drive!.y}]:[];
  const routes=new Map<string,Point[]>();
  if(foyer && walkOK) routes.set(foyer.id,[gate!.position,entry!.position,centre(foyer)]);
  const destination=(r:Room)=>r.type==='staircase'||r.type==='lift';
  for(const [id,points] of routes){
    const from=f.rooms.find(r=>r.id===id)!;
    if(destination(from))continue;
    const last=points[points.length-1]!;
    for(const d of f.doors){
      if(d.width<walkWidthMm||!d.connectsRooms.includes(id))continue;
      const to=f.rooms.find(t=>t.id!==id&&d.connectsRooms.includes(t.id));
      const wall=hosted(d);
      if(!to || routes.has(to.id) || !(destination(to)||to.type==='corridor') ||
         !wall || !wall.roomIds.includes(id) || !wall.roomIds.includes(to.id))continue;
      const across=wall.startPoint.x===wall.endPoint.x;
      const approach=(q:Point)=>across?{x:q.x,y:d.position.y}:{x:d.position.x,y:q.y};
      const target=centre(to);
      const route=[...points,approach(last),d.position,...(destination(to)?[]:[approach(target),target])];
      routes.set(to.id,route.filter((v,i)=>!i || v.x!==route[i-1]!.x || v.y!==route[i-1]!.y));
    }
  }
  const walks=f.rooms.filter(destination).map(r=>{
    const points=routes.get(r.id)??[];
    const clear=points.length>1 && segments(points,half).every(s=>!solids.some(o=>overlaps(o,s)));
    return {destination:r.id,points,clear};
  });
  // Test an actual clear square centred on a visited point. A large lobby
  // can still have a post in the middle. Door swings need separate review.
  const sideMm=1500;
  const spaces=f.rooms.filter(r=>r.type==='foyer'||r.architecturalRole==='LIFT_LOBBY').map(r=>{
    const center=centre(r),box=rectangularBounds(r.boundary);
    const square={x:center.x-sideMm/2,y:center.y-sideMm/2,width:sideMm,height:sideMm};
    const clear=!!box && box.width>=sideMm && box.height>=sideMm &&
      walks.some(w=>w.clear && w.points.some(p=>p.x===center.x && p.y===center.y)) &&
      !solids.some(o=>overlaps(square,o));
    return {roomId:r.id,center,clear};
  });
  // The site ground datum is not a survey at the gate. Never assert that
  // a ramp or a level crossing exists from these two elevations alone.
  const ground=b.metadata.siteLevels?.finishedGroundElevationMm;
  const approach=walkOK?{runMm:gate!.position.y-entry!.position.y,
    groundToStiltMm:Number.isFinite(ground)&&Number.isFinite(f.elevationMm)?f.elevationMm!-ground!:null,
    grade:'NOT_VERIFIED' as const}:undefined;
  // A straight emergency-vehicle trial ends fully inside a side drive.
  // No street turn, full circuit, pavement capacity or appliance approval.
  const widthMm=2500,lengthMm=8000;
  const approaches=gates(b).map(g=>{
    const x=g.position.x;
    const side=zones.find(z=>z.id===(g.id.includes('entry')?'site_zone_west_drive':'site_zone_east_drive'));
    const lane=side && rectangularBounds(side.boundary);
    const y=lane?lane.y+lane.height/2:g.position.y;
    const swept={x:x-widthMm/2,y:y-lengthMm/2,width:widthMm,height:g.position.y-y+lengthMm/2};
    const clear=!!lane && g.width>=widthMm && coveredByDrives(b,swept) && swept.x>=lane.x && swept.x+widthMm<=lane.maxX &&
      swept.y>=lane.y && y+lengthMm/2<=lane.maxY && ![...solids,...f.rooms].some(o=>overlaps(o,swept));
    return {gateId:g.id,points:[g.position,{x,y}],clear};
  });
  return {walkWidthMm,crossing,walks,turning:{sideMm,spaces},approach,emergency:{lengthMm,widthMm,approaches}};
}

/** Extend a recorded turn to a north gate. The same track in reverse is
 * the return path. A continuous straight sweep must fit the actual drive. */
export function straightGateTrial(b:Building,f:Floor,p:readonly Point[],width:number) {
  const a=p[0],q=p[1];
  if(!a || !q || Math.abs(q.x-a.x)>Math.abs(q.y-a.y))return;
  const gate=gates(b).find(g=>Math.abs(g.position.x-a.x)+width/2<=g.width/2);
  if(!gate)return;
  const strip={x:a.x-width/2,y:a.y,width,height:gate.position.y-a.y};
  if(!coveredByDrives(b,strip) || f.columns.some(c=>overlaps(strip,polygonBoundingBox(columnFootprint(c)))) ||
    f.rooms.some(o=>o.architecturalRole!=='OPEN_CIRCULATION' && overlaps(strip,o)) ||
    f.walls.some(w=>isPhysicalBoundary(w) && overlaps(strip,{x:Math.min(w.startPoint.x,w.endPoint.x)-w.thickness/2,
      y:Math.min(w.startPoint.y,w.endPoint.y)-w.thickness/2,width:Math.abs(w.endPoint.x-w.startPoint.x)+w.thickness,
      height:Math.abs(w.endPoint.y-w.startPoint.y)+w.thickness})))return;
  return {gateId:gate.id,entry:q.y>a.y?'FORWARD' as const:'REVERSE' as const,path:[{x:a.x,y:gate.position.y},...p]};
}
