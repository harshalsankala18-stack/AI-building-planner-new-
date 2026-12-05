import { createRequire } from 'node:module';
const require = createRequire(new URL('../packages/geometry-engine/package.json', import.meta.url));
const clip = require('polygon-clipping');
// Canonical wing vertices independently rotate into world coordinates. Use a
// common micron grid for set operations and retain the original surveyed points for beam checks.
const micron = v => Math.round(v * 1000) / 1000;
const ring = p => p.points.map(v => [micron(v.x),micron(v.y)]);
const polygon = r => [ring(r.boundary)];
const isVoid = r => r.spaceUse === 'VOID' || r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.type === 'ots';
function area(multi) {
  return multi.reduce((sum,poly)=>sum+poly.reduce((net,path,i)=>{
    const signed=path.slice(1).reduce((s,[x,y],k)=>s+path[k][0]*y-path[k][1]*x,0);
    return net+(i?-1:1)*Math.abs(signed)/2;
  },0),0);
}
export function auditFloor(floor) {
  const living = floor.rooms.filter(r=>r.type==='living' && r.unitId);
  const courts = floor.rooms.filter(r=>r.tags?.includes('shaft:interflat'));
  const walls = new Map(floor.walls.map(w=>[w.id,w]));
  const rooms = new Map(floor.rooms.map(r=>[r.id,r]));
  const groups = new Map();
  for (const r of floor.rooms.filter(r=>r.unitId && ['utility','balcony'].includes(r.type) && r.spaceUse==='OUTDOOR')) {
    const host = floor.doors.filter(d=>d.connectsRooms.includes(r.id))
      .filter(d=>d.connectsRooms.some(id=>rooms.get(id)?.unitId===r.unitId && rooms.get(id)?.spaceUse==='UNIT'))
      .map(d=>walls.get(d.wallId)).find(Boolean);
    if (!host) continue;
    const p=host.startPoint, q=host.endPoint, dx=q.x-p.x,dy=q.y-p.y, len=Math.hypot(dx,dy);
    const offsets=r.boundary.points.map(v=>((v.y-p.y)*dx-(v.x-p.x)*dy)/len);
    const sign=Math.abs(Math.min(...offsets))>Math.max(...offsets)?-1:1;
    const normal=Math.atan2(sign*dx,-sign*dy)*180/Math.PI;
    const key=r.type+'-'+((Math.round(normal/2)+180)%180);
    const keyDepth=Math.max(...offsets.map(v=>sign*v));
    groups.set(key,[...(groups.get(key)??[]),keyDepth]);
  }
  return {
    otsInsideLivingCount:courts.reduce((n,c)=>n+living.filter(r=>area(clip.intersection(polygon(c),polygon(r)))>1).length,0),
    livingWfrPct:Math.min(...living.map(r=>r.ventilation?.wfrPct??0)),
    livingOperablePct:Math.min(...living.map(r=>r.ventilation?.operablePct??0)),
    galleryDepthVarianceMm:Math.max(0,...Array.from(groups.values(),v=>Math.max(...v)-Math.min(...v))),
  };
}
export function auditFrame(result,building) {
  const canonical=result.part2.canonical;
  const floors=[...building.floors].sort((a,b)=>a.level-b.level);
  const residential=floors.filter(f=>f.floorUse==='RESIDENTIAL' && f.apartmentUnits?.length);
  const reference=residential[0]; if(!reference) throw new Error('Missing residential plan');
  const plates=new Map();
  function plate(f) {
    if(plates.has(f.id))return plates.get(f.id);
    const ref=residential.includes(f)?f:reference;
    const cells=ref.rooms.filter(r=>!isVoid(r)).map(polygon);
    const cutouts=[...ref.rooms.filter(isVoid).map(polygon),...(f.voidBoundaries??[]).map(p=>[ring(p)])];
    const occupied=clip.intersection(clip.union(...cells),[ring(f.boundary)]);
    const trimmed=cutouts.length?clip.difference(occupied,...cutouts):occupied;
    plates.set(f.id,trimmed);return trimmed;
  }
  const within=(poly,x,y)=>poly.some(rings=>{
    let enclosed=false;
    for(const contour of rings)for(let j=1;j<contour.length;j++){
      const [ax,ay]=contour[j-1],[bx,by]=contour[j],dx=bx-ax,dy=by-ay;
      const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy)));
      if(Math.hypot(x-ax-t*dx,y-ay-t*dy)<=1)return true;
      if((ay>y)!==(by>y)&&x<ax+(y-ay)*dx/dy)enclosed=!enclosed;
    }
    return enclosed;
  });
  return {
    columnsInCourtyard:canonical.columns.filter(c=>!within(plate(floors[c.storyIndex]),c.xMm,c.yMm)).length,
    beamsCrossingCourtyard:canonical.beams.filter(b=>{
      const [ax,ay]=b.startMm,[bx,by]=b.endMm,dx=bx-ax,dy=by-ay;
      const region=plate(floors[b.storyIndex]),cuts=[0,1];
      for(const polygon of region)for(const ring of polygon)for(let i=1;i<ring.length;i++){
        const [x,y]=ring[i-1],[u,v]=ring[i],ex=u-x,ey=v-y,det=dx*ey-dy*ex;
        if(Math.abs(det)<1e-9)continue;
        const t=((x-ax)*ey-(y-ay)*ex)/det, s=((x-ax)*dy-(y-ay)*dx)/det;
        if(t>0&&t<1&&s>=0&&s<=1)cuts.push(t);
      }
      cuts.sort((a,b)=>a-b);
      return cuts.some((t,i)=>{
        const m=i?(t+cuts[i-1])/2:t;
        return !within(region,ax+m*dx,ay+m*dy);
      }) || !within(region,bx,by);
    }).length,
    slabsInCourtyard:result.structural3dModel.concreteElements.filter(e=>e.memberType==='SLAB')
      .filter(e=>!e.footprintMm?.length || area(clip.difference(e.footprintMm.map(p=>p.map(r=>r.map(([x,y])=>[micron(x),micron(y)]))),plate(floors[e.storyIndex])))>10).length,
    storyCountDelta:canonical.storyCountDelta,
    structuralScore:canonical.score,
    maxDriftRatio:canonical.maxDriftRatio,
  };
}
