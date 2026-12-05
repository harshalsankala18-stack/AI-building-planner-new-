import {
  createRoom, RoomType, type Floor, type Point, type Polygon, type Room, type Wall,
} from '@ai-floor-planner/core';
import {
  clipResidentialHalfPlane, generateApartmentWalls, openingFitsApartmentWall,
  orientedDimensions, polygonArea, polygonBoundingBox, polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';
import clip, { type Ring } from 'polygon-clipping';

const ring = (p: Polygon): Ring => p.points.map(v => [v.x,v.y]);
const length = (wall: Wall) => Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y);
const wet = (r: Room) => [RoomType.Kitchen,RoomType.Bathroom,RoomType.Utility,RoomType.Balcony].includes(r.type);
const frontage = (r: Room) => wet(r) || r.type === RoomType.Living;
const reshape = (room: Room, boundary: Polygon): Room => ({
  ...room, ...polygonBoundingBox(boundary), boundary, area:polygonArea(boundary),
});
function difference(room: Room, cut: Polygon) {
  const result = clip.difference([ring(room.boundary)], [ring(cut)]);
  if (result.length !== 1 || result[0]!.length !== 1) return;
  return reshape(room, {points:result[0]![0]!.slice(0,-1).map(([x,y])=>({x,y}))});
}

/** Reconstruct the cut boundary, preserving entrances and open-gallery exterior semantics. */
function placeCourt(floor: Floor, changes: Room[], boundary: Polygon, removed = new Set<string>()): Floor | undefined {
  const area = polygonArea(boundary);
  const courts = floor.rooms.filter(r=>r.openToSky && r.tags.includes('shaft:interflat'));
  if (area < 3.23e6 || area + courts.reduce((n,r)=>n+r.area,0) > polygonArea(floor.boundary)*0.09) return;
  const changed = new Map(changes.map(r => [r.id,r]));
  const delta = floor.rooms.reduce((n,r) => n + (removed.has(r.id) ? polygonArea(r.boundary) : changed.has(r.id) ? polygonArea(r.boundary)-polygonArea(changed.get(r.id)!.boundary) : 0),0);
  if (Math.abs(delta-area)>10) return;
  const room = createRoom({floorId:floor.id,type:RoomType.OTS,name:'Inter-flat ventilation court',...polygonBoundingBox(boundary)});
  const court:Room = {...room,id:floor.id+'::interflat-ots-'+(courts.length+1),area,boundary,openToSky:true,
    spaceUse:'VOID',architecturalRole:'OPEN_TO_SKY_VOID',tags:['shaft:ots','shaft:interflat']};
  const rooms = floor.rooms.filter(r=>!removed.has(r.id)).map(r=>changed.get(r.id)??r).concat(court);
  return refitRoomBoundaries(floor, rooms);
}

export function refitRoomBoundaries(floor: Floor, rooms: Room[]): Floor | undefined {
  const previous = new Map(floor.walls.map(w=>[w.id,w]));
  const walls = generateApartmentWalls(rooms,floor.id,floor.boundary,true).map(w=>{
    const old = previous.get(w.id);
    if (old && old.roomIds.join()===w.roomIds.join() && Math.hypot(old.startPoint.x-w.startPoint.x,old.startPoint.y-w.startPoint.y,old.endPoint.x-w.endPoint.x,old.endPoint.y-w.endPoint.y)<0.1) return old;
    const owners = rooms.filter(r=>w.roomIds.includes(r.id));
    if (owners.some(r=>r.tags.includes('circulation:open-gallery')) && owners.some(r=>r.spaceUse==='UNIT'))
      return {...w,wallUse:'EXTERNAL' as const,boundaryRole:'FULL_HEIGHT_WALL' as const};
    return w;
  });
  if (walls.some(w=>w.roomIds.length>2)) return;
  const doors = [];
  for (const d of floor.doors) {
    const owners = d.connectsRooms.filter(id=>rooms.some(r=>r.id===id));
    const candidates = walls.filter(w=>owners.length && owners.every(id=>w.roomIds.includes(id)));
    const current = candidates.find(w=>openingFitsApartmentWall(w,d.position,d.width));
    if (current) {doors.push({...d,wallId:current.id}); continue;}
    const host = candidates.filter(w=>owners.length===2 && length(w)>=d.width+299).sort((a,b)=>length(b)-length(a))[0];
    if (!host) return;
    doors.push({...d,wallId:host.id,position:{x:(host.startPoint.x+host.endPoint.x)/2,y:(host.startPoint.y+host.endPoint.y)/2}});
  }
  const windows = floor.windows.flatMap(o=>{
    const validWall = (w: Wall) => w.wallUse === 'EXTERNAL' || w.wallUse === 'SHAFT' ||
      w.wallUse === 'BALCONY' && w.boundaryRole === 'FULL_HEIGHT_WALL' &&
        w.roomIds.some(id => rooms.some(r => r.id === id && r.spaceUse === 'OUTDOOR' && r.unitId === rooms.find(owner => owner.id === o.roomId)?.unitId));
    const host=walls.find(w=>validWall(w) && w.roomIds.includes(o.roomId) && openingFitsApartmentWall(w,o.position,o.width));
    return host?[{...o,wallId:host.id}]:[];
  });
  return {...floor,rooms,walls,doors,windows};
}

// Reserve a 1.8 m strip along the entire shared face. Both living rooms retain
// a continuous facade. Never punch a shaft through the middle of a public room.
export function insertInterflatCourt(floor: Floor): Floor {
  const rooms = new Map(floor.rooms.map(r=>[r.id,r]));
  const courts = floor.rooms.filter(r=>r.openToSky && r.tags.includes('shaft:interflat'));
  if (courts.length) return floor;
  // A mirrored pair can share an open lightwell behind its bathrooms. Two
  // adjacent 900-mm service reservations provide the court without moving a
  // habitable partition or occupying any part of the living hall.
  for (const wall of floor.walls) {
    if (wall.roomIds.length !== 2) continue;
    const [a,b] = wall.roomIds.map(id => rooms.get(id));
    if (!a || !b || ![a,b].every(r => r.type === RoomType.ServiceShaft && r.tags.includes('shaft:plumbing'))) continue;
    const merged = clip.union([ring(a.boundary)], [ring(b.boundary)]);
    if (merged.length !== 1 || merged[0]!.length !== 1) continue;
    const boundary = {points:merged[0]![0]!.slice(0,-1).map(([x,y]) => ({x,y}))};
    const { shortDim } = orientedDimensions(boundary);
    if (shortDim < 1799 || shortDim > 2600) continue;
    const court = placeCourt(floor,[],boundary,new Set([a.id,b.id]));
    if (court) return court;
  }
  const seams = floor.walls.filter(w=>w.roomIds.length===2 && w.unitIds?.length===2 && length(w)>=1800)
    .filter(w=>w.roomIds.every(id=>frontage(rooms.get(id)!)))
    .sort((a,b)=>b.roomIds.filter(id=>wet(rooms.get(id)!)).length-a.roomIds.filter(id=>wet(rooms.get(id)!)).length);
  for (const seam of seams) {
    const [a,b]=seam.roomIds.map(id=>rooms.get(id)!);
    // Wall generation snaps joints to millimetres. Cut the original room
    // vertices to avoid creating a second wall around a sub-millimetre sliver.
    const vertices = [...a!.boundary.points,...b!.boundary.points];
    const exactJoint = (v:Point) => vertices.find(p=>Math.hypot(p.x-v.x,p.y-v.y)<1) ?? v;
    const p=exactJoint(seam.startPoint),q=exactJoint(seam.endPoint),l=Math.hypot(q.x-p.x,q.y-p.y),dx=(q.x-p.x)/l,dy=(q.y-p.y)/l;
    const at=(t:number,n:number)=>({x:p.x+dx*t-dy*n,y:p.y+dy*t+dx*n});
    const normal=(v:Point)=>(v.y-p.y)*dx-(v.x-p.x)*dy;
    // Check that both owners terminate on this plane; the cut can then only
    // take area from an exterior face and cannot split a living space.
    if ([a!,b!].some(r=>r.boundary.points.some(v=>normal(v)>1) && r.boundary.points.some(v=>normal(v)<-1))) continue;
    for (const [left,right] of [[900,900],[1800,0],[0,1800]] as const) {
      const boundary = {points:[at(0,-left),at(l,-left),at(l,right),at(0,right)]};
      const changes=[a!,b!].map(r=>difference(r,boundary));
      if (changes.some(r=>!r)) continue;
      if (changes.some(r=>{
        const dims=orientedDimensions(r!.boundary);
        return r!.type===RoomType.Living && (r!.area<16e6 || dims.shortDim<2800) ||
          wet(r!) && (r!.area<2.55e6 || dims.shortDim<1200) ||
          r!.type===RoomType.Living && dims.longDim > 1.85*dims.shortDim;
      })) continue;
      const result=placeCourt(floor,changes.map(r=>r!),boundary);
      if (result) return result;
    }
  }
  // A perimeter recess may already separate the wings. Dedicate only the
  // 1.8-m-deep strip beside a wet-room or living facade to the lightwell.
  for (const v of floor.rooms.filter(r=>r.openToSky || r.spaceUse==='VOID')) {
    for (const w of floor.walls.filter(w=>w.roomIds.includes(v.id) && length(w)>=1800)) {
      if (!w.roomIds.some(id=>{const r=rooms.get(id);return r?.unitId && frontage(r);})) continue;
      const edge=v.boundary.points.findIndex((p,i)=>{
        const q=v.boundary.points[(i+1)%v.boundary.points.length]!, l=Math.hypot(q.x-p.x,q.y-p.y);
        return l>0 && [w.startPoint,w.endPoint].every(s=>Math.abs((q.x-p.x)*(s.y-p.y)-(q.y-p.y)*(s.x-p.x))<l);
      });
      if (edge<0) continue;
      const p=v.boundary.points[edge]!,q=v.boundary.points[(edge+1)%v.boundary.points.length]!;
      const sign=Math.sign(polygonSignedArea(v.boundary)), l=Math.hypot(q.x-p.x,q.y-p.y);
      const n=(s:Point)=>sign*((q.x-p.x)*(s.y-p.y)-(q.y-p.y)*(s.x-p.x))/l;
      if (v.boundary.points.some(s=>n(s)<-1)) continue;
      const court=clipResidentialHalfPlane(v.boundary,s=>1800-n(s));
      const remainder=clipResidentialHalfPlane(v.boundary,s=>n(s)-1800);
      if (polygonArea(remainder)<1e6 || court.points.length<3 || remainder.points.length<3) continue;
      const result=placeCourt(floor,[reshape(v,remainder)],court);
      if (result) return result;
    }
  }
  return floor;
}
