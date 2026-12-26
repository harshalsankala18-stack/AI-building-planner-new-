import clip, { type Ring } from 'polygon-clipping';
import { RoomType, type Floor, type Point, type Room, type Polygon } from '@ai-floor-planner/core';
import { clipResidentialHalfPlane, polygonArea, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { refitRoomBoundaries } from './interflat-court';

/** Keep a balcony slab on its facade datum. Beyond the railing the setback is
 * open air, so the same recess must participate in CAD, 3D and frame clipping. */
export function alignGalleryProjections(floor: Floor, utilityLimitMm = 1440): Floor {
  const ring = (p: Polygon): Ring => p.points.map(v => [v.x,v.y]);
  const fromRing = (r: Ring): Polygon => ({points:r.slice(0,-1).map(([x,y])=>({x,y}))});
  const cutsByUnit = new Map<string, Polygon[]>();
  const byId = new Map(floor.rooms.map(r => [r.id,r]));
  const walls = new Map(floor.walls.map(w => [w.id,w]));
  const rooms: Room[] = [];
  const recesses: Room[] = [];
  for (const room of floor.rooms) {
    rooms.push(room);
    if (room.spaceUse !== 'OUTDOOR' || !room.unitId ||
        (room.type !== RoomType.Balcony && room.type !== RoomType.Utility)) continue;
    const doors = floor.doors.filter(d => d.connectsRooms.includes(room.id) &&
      d.connectsRooms.some(id => byId.get(id)?.unitId === room.unitId && byId.get(id)?.spaceUse === 'UNIT'));
    const host = walls.get(doors[0]?.wallId ?? '');
    if (!host) continue;
    const a = host.startPoint, dx = host.endPoint.x - a.x, dy = host.endPoint.y - a.y;
    const length = Math.hypot(dx,dy);
    const offset = (p: Point) => ((p.y-a.y)*dx-(p.x-a.x)*dy)/length;
    const projection = room.type === RoomType.Utility ? utilityLimitMm : 1500;
    const offsets = room.boundary.points.map(offset);
    const doorOffset = offset(doors[0]!.position);
    const lo = Math.min(...offsets), hi = Math.max(...offsets);
    if (hi - lo <= projection + 1) continue;
    const keepFromLow = Math.abs(doorOffset - lo) <= Math.abs(hi - doorOffset);
    const target = keepFromLow ? lo + projection : hi - projection;
    // Keep the strip containing the entrance. The clipping API retains
    // positive offsets, so the far side of the railing must be negative.
    const cut = (p: Point) => keepFromLow ? target - offset(p) : offset(p) - target;

    const {x,y,width,height} = polygonBoundingBox(room.boundary);
    const box = {points:[{x:x-1,y:y-1},{x:x+width+1,y:y-1},{x:x+width+1,y:y+height+1},{x:x-1,y:y+height+1}]};
    const mask = [ring(clipResidentialHalfPlane(box, cut))];
    const inside = clip.intersection([ring(room.boundary)], mask);
    const outside = clip.difference([ring(room.boundary)], mask);
    if (inside.length !== 1 || inside[0]!.length !== 1 || outside.some(p=>p.length!==1)) continue;
    const slab = fromRing(inside[0]![0]!);
    const cutouts = outside.map(p => fromRing(p[0]!)).filter(p => polygonArea(p)>0.01);
    const slabArea = polygonArea(slab), openArea = cutouts.reduce((sum,p)=>sum+polygonArea(p),0);
    if (Math.abs(slabArea + openArea - polygonArea(room.boundary)) > 1 || openArea < 1) continue;
    rooms[rooms.length-1] = {...room, boundary:slab, area:slabArea, ...polygonBoundingBox(slab)};
    cutsByUnit.set(room.unitId,[...(cutsByUnit.get(room.unitId) ?? []),...cutouts]);
    for (const [index, empty] of cutouts.entries()) recesses.push({...room, id:room.id + '-open-setback-' + index, name:'Open facade setback',
      type:RoomType.Garden, unitId:undefined, boundary:empty, area:polygonArea(empty), ...polygonBoundingBox(empty),
      spaceUse:'VOID', architecturalRole:'OPEN_TO_SKY_VOID', openToSky:true, tags:['recess:perimeter']});
  }
  if (!recesses.length) return floor;
  const units = [];
  for (const unit of floor.apartmentUnits ?? []) {
    const cuts = cutsByUnit.get(unit.id) ?? [];
    if (!cuts.length) { units.push(unit); continue; }
    const clipped = clip.difference([ring(unit.boundary)], ...cuts.map(p => [ring(p)]));
    if (clipped.length !== 1 || clipped[0]!.length !== 1) return floor;
    units.push({...unit, boundary:{points:clipped[0]![0]!.slice(0,-1).map(([x,y])=>({x,y}))}});
  }
  const alignedRooms = [...rooms, ...recesses];
  const rebuilt = refitRoomBoundaries({...floor, apartmentUnits:units}, alignedRooms);
  // A diagonal wing may intentionally have a three-way balcony junction. Keep
  // the clipped surveyed rooms when wall regeneration cannot represent that
  // junction without reintroducing a non-architectural sliver.
  return rebuilt ?? {...floor, rooms:alignedRooms, apartmentUnits:units};
}
