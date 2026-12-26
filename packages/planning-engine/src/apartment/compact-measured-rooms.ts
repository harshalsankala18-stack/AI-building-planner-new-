import { DoorType, RoomType, type AreaRequirements, type Floor } from '@ai-floor-planner/core';
import { computeDoorSwingPolygon, containsPolygon } from '@ai-floor-planner/geometry-engine';
import type { ApartmentPlanFlat, ApartmentPlanOpening, ApartmentPlanRoom, ApartmentRectMm } from '../interpretation/apartment-plan';
import { createConnectingDoor } from '../interpretation/space-filling-snapper';
import type { ExactPlate } from './exact-apartment';

type Rect = ApartmentRectMm;
type Point = { x: number; y: number };
const end = (r: Rect) => r.x + r.width;
const top = (r: Rect) => r.y + r.height;
const jamb = 150;
const bedContact = 900 + 2*jamb;
const livingContact = 1100 + 2*jamb;

// Work in the local frame from the master bath to the common bath. All
// rotations and reflections keep the original wall axes and integer millimetres.
function localFrame(first: Rect, last: Rect, living: Rect) {
  const vertical = first.x === last.x;
  const u = vertical ? Math.sign(last.y-first.y) : Math.sign(last.x-first.x);
  const v = vertical ? Math.sign(living.x-first.x) : Math.sign(living.y-first.y);
  const point = (x:number, y:number):Point => vertical ? {x:v*y,y:u*x} : {x:u*x,y:v*y};
  const toLocal = (r:Rect):Rect => {
    const a = (vertical ? r.y : r.x)*u, b = (vertical ? r.x : r.y)*v;
    const width = vertical ? r.height : r.width, height = vertical ? r.width : r.height;
    return {x: u<0 ? a-width : a, y:v<0 ? b-height : b, width,height};
  };
  const box = (points: Point[]):Rect => {
    const xs=points.map(p=>p.x), ys=points.map(p=>p.y);
    const x=Math.min(...xs), y=Math.min(...ys);
    return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
  };
  const rect = (r:Rect) => box([point(r.x,r.y),point(end(r),top(r))]);
  function enlarge(room:ApartmentPlanRoom, left:number, right:number, towardsDay:boolean, depth:number) {
    const r=toLocal(room.rect);
    const y=towardsDay ? top(r) : r.y, opposite=towardsDay ? r.y : top(r);
    const far=y+(towardsDay?depth:-depth);
    const boundary = [point(r.x,opposite), point(end(r),opposite),
      ...(right < end(r) ? [point(end(r),y),point(right,y)] : []),
      point(right,far), point(left,far),
      ...(left > r.x ? [point(left,y),point(r.x,y)] : [])];
    if ((vertical ? -u*v : u*v)*(towardsDay?1:-1)<0) boundary.reverse();
    return {...room, boundary, rect:box(boundary)};
  }
  return {toLocal,rect,enlarge};
}

function compactFlat(flat:ApartmentPlanFlat, openings:ApartmentPlanOpening[]) {
  const prefix=flat.rooms.some(r=>r.id==='living')?'':flat.id+'__';
  const get=(key:string)=>flat.rooms.find(r=>r.id===prefix+key);
  const hall=get('passage'), living=get('living'), master=get('bed_0'), second=get('bed_1');
  const bath=get('master_bath'), common=get('common_bath'), third=get('bed_2'), fourth=get('bed_3');
  if (!hall || !living || !master || !second || !bath || !common || get('study') || (!fourth && get('dining')) ||
      (third && (!get('bath_1') || !get('wardrobe_1'))) ||
      (fourth && (!get('bath_2') || !get('wardrobe_2')))) return;
  const {toLocal,rect,enlarge}=localFrame(bath.rect,common.rect,living.rect);
  const h=toLocal(hall.rect), a=toLocal(bath.rect), b=toLocal(common.rect);
  const day=toLocal(living.rect), main=toLocal(master.rect), mid=toLocal(second.rect);
  if (h.height<1500 || h.height>1800 || a.y!==h.y || b.y!==h.y || top(h)!==day.y ||
      end(a)!==h.x || end(h)!==b.x || top(main)!==h.y || top(mid)!==h.y) return;
  const strip=(r:ApartmentPlanRoom, x:number, stop:number) =>
    ({...r,rect:rect({...h,x,width:stop-x})});
  const changed = new Map<string,ApartmentPlanRoom>();
  const replace=(room:ApartmentPlanRoom)=>changed.set(room.id,room);
  let first:ApartmentPlanRoom, last:ApartmentPlanRoom;
  let entryWidth=1100;
  let lastEntryWidth=1100;
  let bedroomWidth=900;
  const maxBathW = Math.min(2650, Math.floor((h.height * 1.75) / 10) * 10);
  if (!third) {
    // Return the blind end to the master as a dressing recess. Its only
    // opening is the full width into the bedroom, with no through route.
    const start=Math.min(end(main)-bedContact,h.x+1400);
    const stop=Math.max(mid.x+bedContact,end(b)-2400);
    if (start-h.x<1100 || stop-start<2400 || stop>=b.x || stop-day.x<1500+2*jamb) return;
    replace(enlarge(master,h.x,start,true,h.height));
    first=last=strip(hall,start,stop);
    // A broad opening lets the two bedroom doors share the approach
    // without making the bathroom door the focal point of the living room.
    entryWidth=Math.min(2400,stop-Math.max(day.x,start)-2*jamb);
    replace(strip(common,stop,end(b)));
  } else if (fourth && third) {
    // 4BHK: keep first landing serving Master + Bed 2, give middle strip to Open Dining (or Living),
    // and second landing serving Bed 3 + Bed 4 + Common Bath.
    const far3 = toLocal(third.rect);
    const far4 = toLocal(fourth.rect);
    const diningRm = get('dining');
    const hostRm = diningRm ?? living;
    const hostBox = toLocal(hostRm.rect);
    const start = Math.max(a.x + a.width, Math.min(end(main) - bedContact, a.x + maxBathW));
    const stop = Math.min(b.x, Math.max(far4.x + bedContact, end(b) - Math.min(2650, maxBathW)));
    const left = Math.max(hostBox.x + livingContact, mid.x + bedContact);
    const right = Math.min(end(far3) - bedContact, end(hostBox));
    if (start < a.x + a.width || stop > b.x || top(far3) !== h.y || top(far4) !== h.y ||
        left > end(mid) || right - left < 2000 || left - start < livingContact ||
        stop - far4.x < bedContact || hostBox.width * hostBox.height + (right - left) * h.height > 62e6) return;
    const lastHostBox = toLocal((diningRm ? living : hostRm).rect);
    lastEntryWidth = Math.min(1100, Math.floor((Math.min(end(lastHostBox), stop) - Math.max(lastHostBox.x, right) - 2 * jamb) / 50) * 50);
    if (lastEntryWidth < 900) return;
    first = strip(hall, start, left);
    last = { ...strip(hall, right, stop), id: prefix + 'bath_landing', name: hall.name.replace('Private Passage', 'Bedroom Lobby') };
    replace(strip(bath, a.x, start));
    replace(strip(common, stop, end(b)));
    replace(enlarge(hostRm, left, right, false, h.height));
  } else {
    // The centre of a long passage need not carry traffic. Keep two
    // independent landings and open the full space between them to the
    // living room. Recess the door swings into the private entrance of
    // each bedroom without moving its sleeping area or the wet walls.
    const far=toLocal(third.rect);
    const start=Math.min(end(main)-bedContact,a.x+2100);
    const stop=Math.max(far.x+livingContact,end(b)-2000);
    const left=Math.max(day.x+livingContact,mid.x+bedContact);
    const right=far.x;
    if (start<a.x+a.width || stop>b.x || top(far)!==h.y || left>end(mid) ||
        right-left<2200 || right-left>3500 || left-start<livingContact ||
        right>=end(day) || (day.width*day.height+(right-left)*h.height)>48e6) return;
    first=strip(hall,start,left);
    last={...strip(hall,right,stop),id:prefix+'bath_landing',name:hall.name.replace('Private Passage','Bedroom Lobby')};
    replace(strip(bath,a.x,start));
    replace(strip(common,stop,end(b)));
    replace(enlarge(living,left,right,false,h.height));
    const inset=h.height-1500;
    if (inset>0 && start>=main.x && end(main)===mid.x && stop<=end(far) &&
        Math.min(left-mid.x,stop-right)>=1000+2*jamb) {
      bedroomWidth=1000;
      const landing=(room:ApartmentPlanRoom,x:number,width:number) =>
        ({...room,rect:rect({x,width,y:h.y+inset,height:h.height-inset})});
      first=landing(first,start,left-start);
      last=landing(last,right,stop-right);
      replace(enlarge(master,start,end(main),true,inset));
      replace(enlarge(second,mid.x,left,true,inset));
      replace(enlarge(third,right,stop,true,inset));
    }
  }
  replace(first);
  // Use the original room fronts for the doorway intersections. The
  // bounding rectangle of a recessed room includes space outside the room.
  const doors:ApartmentPlanOpening[]=[];
  function join(room:ApartmentPlanRoom, other:ApartmentPlanRoom, width:number, open=false) {
    const d=createConnectingDoor('door_'+room.id+'_'+other.id,room,other,width,
      {doorType:open?'open_passage':'single'});
    if (!d || Math.max(d.rect.width,d.rect.height)!==width) return false;
    doors.push(d);
    return true;
  }
  const front=(room:ApartmentPlanRoom)=>third ? changed.get(room.id)??room : room;
  if (fourth && get('dining')) {
    const dyn = get('dining')!;
    if (!join(dyn, first, entryWidth, true) || !join(first, front(master), 900) ||
        !join(first, front(second), bedroomWidth) || !join(last, changed.get(common.id)!, 750) ||
        !join(living, last, lastEntryWidth, true) || !join(last, front(third!), bedroomWidth) ||
        !join(master, changed.get(bath.id)!, 750) || !join(last, front(fourth), bedroomWidth)) return;
  } else if (!join(third?living:(changed.get(living.id)??living),first,entryWidth,true) || !join(first,front(master),900) || !join(first,front(second),bedroomWidth) ||
      !join(last,changed.get(common.id)!,750) ||
      (third && (!join(living,last,lastEntryWidth,true) || !join(last,front(third),bedroomWidth) ||
        !join(master,changed.get(bath.id)!,750))) ||
      (fourth && !join(last,front(fourth),bedroomWidth))) return;
  const rooms=flat.rooms.map(r=>changed.get(r.id)??r);
  if (third) rooms.push(last);
  const keep=openings.filter(o=>!o.connects?.includes(hall.id) && !(third && o.connects?.includes(bath.id)));
  return {flat:{...flat,rooms},openings:[...keep,...doors]};
}

/** Re-partition only a solved private band. Core, outside faces and outdoor
 * areas are immutable. Retain the original candidate for fallback. */
export function compactMeasuredRooms(plate:ExactPlate, _brief:AreaRequirements):ExactPlate | undefined {
  if (plate.compactAccess) return;
  let openings=[...plate.structure.openings];
  const compactAccess:string[]=[];
  const flats=plate.structure.flats.map((flat)=>{
    if (!flat.rooms.some(r => r.type === RoomType.Utility)) return flat;
    if (flat.unitType !== '2BHK' && flat.unitType !== '3BHK' && flat.unitType !== '4BHK') return flat;
    const proposal=compactFlat(flat,openings);
    if (!proposal) return flat;
    compactAccess.push(flat.id);
    openings=proposal.openings;
    return proposal.flat;
  });
  if (!compactAccess.length) return;
  return {...plate,compactAccess,variant:plate.variant+'-short-access',structure:{...plate.structure,flats,openings}};
}

// Check the resulting wall graph, including the actual swing on a mirrored
// plan. A rejected trial leaves the original measured partition available.
export function hasCompactAccess(plate: ExactPlate, floor: Floor): boolean {
  const units = plate.compactAccess;
  if (!units) return true;
  const installed = new Set(floor.doors.map(d=>d.id));
  const missingDoor = plate.structure.openings.find(o=>o.kind==='door' && !installed.has(o.id));
  if (missingDoor) { console.log('[hasCompactAccess fail missingDoor]', missingDoor.id); return false; }
  for (const room of floor.rooms) {
    if (!room.unitId || !units.includes(room.unitId)) continue;
    if (room.ventilation?.meetsOpeningTargets===false) { console.log('[hasCompactAccess fail vent]', room.id, room.ventilation); return false; }
    if (room.type!==RoomType.Bedroom && room.type!==RoomType.Bathroom) continue;
    const door = floor.doors.find(d=>d.type===DoorType.Single && d.connectsRooms.includes(room.id) &&
      (room.type===RoomType.Bathroom || floor.rooms.some(h=>h.unitId===room.unitId &&
        h.type===RoomType.Corridor && d.connectsRooms.includes(h.id))));
    const wall = door && floor.walls.find(w=>w.id===door.wallId);
    if (!door || !wall || !containsPolygon(room.boundary,computeDoorSwingPolygon(door,wall))) return false;
  }
  return true;
}
