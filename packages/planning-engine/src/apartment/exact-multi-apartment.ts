import {
  APARTMENT_METRIC_CLEARANCES as metric, AreaFraction, SQUARE_FOOT,
  type AreaRequirements, type Floor, type MultiSheetApartmentConfig, type Wall,
} from '@ai-floor-planner/core';
import { measureFlatAreaComponents } from '@ai-floor-planner/geometry-engine';
import type {
  ApartmentCoreElement, ApartmentPlanFlat, ApartmentPlanOpening, ApartmentRectMm,
} from '../interpretation/apartment-plan';
import { createConnectingDoor, type Box2D } from '../interpretation/space-filling-snapper';
import { parkingGoals, perimeterParking, stiltRows } from './stilt-layout';
import { singleApartmentOptions, type ExactPlate } from './exact-apartment';
import { assembleWing, exactFlexibleWingShape, exactWingShape, reserveWingDucts } from './exact-wing-plate';
import { PLUMB_SHAFT_MIN } from '../mep/service-stack-placement';

type Bay = { index: number; flat: ApartmentPlanFlat; plate: ExactPlate };
const rect = ({ x, y, w, h }: Box2D) => ({ x, y, width: w, height: h });
const localId = (index: number) => 'flat_' + String(index + 1).padStart(2, '0');
const guardGap = 3600; // open facade recess between opposing balcony bands, in mm

/** Keep the same weather wall and core separation on both mirrored sides.
 * Each shared edge already exists exactly once in the generated wall graph. */
export function sharedCoreWalls(walls: Wall[], plate: ExactPlate): Wall[] {
  const core = plate.macro.coreBox;
  return walls.map(w => {
    if (!w.unitIds?.length) return w;
    const { startPoint: a, endPoint: b } = w;
    if (plate.wing) {
      const edge = plate.macro.flatBoxes.some(r =>
        (a.x === b.x && (a.x === r.x || a.x === r.x+r.w) && Math.min(a.y,b.y) >= r.y && Math.max(a.y,b.y) <= r.y+r.h) ||
        (a.y === b.y && (a.y === r.y || a.y === r.y+r.h) && Math.min(a.x,b.x) >= r.x && Math.max(a.x,b.x) <= r.x+r.w));
      return w.boundaryRole === 'FULL_HEIGHT_WALL' && (edge || w.wallUse === 'BALCONY')
        ? { ...w, thickness: metric.WALL_EXTERNAL_MM } : w;
    }
    if (a.x === b.x && (a.x === core.x || a.x === core.x + core.w)) {
      return { ...w, thickness: plate.court ? metric.WALL_EXTERNAL_MM : metric.WALL_CORRIDOR_MM };
    }
    if (a.y === b.y && w.wallUse === 'BALCONY' && w.boundaryRole === 'FULL_HEIGHT_WALL') {
      return { ...w, thickness: metric.WALL_EXTERNAL_MM };
    }
    return w;
  });
}

export function matchesAllBays(floor: Floor, brief: AreaRequirements): boolean {
  const measured = measureFlatAreaComponents(floor, true);
  const exactOk = measured.orthogonal || (measured.interiorOrthogonal &&
    !brief.units.some(u => u.targetBuiltUpSqFt !== undefined || u.targetSuperBuiltUpSqFt !== undefined) &&
    floor.rooms.some(r => r.type === 'balcony' && (r.balconyCurve?.arcBulgeMm ?? 0) > 0));
  return exactOk && !measured.issues.length && measured.components.size === brief.units.length &&
    brief.units.every(request => {
      const id = localId(request.unitIndex - 1);
      const unit = floor.apartmentUnits?.find(f => f.id === id);
      const c = measured.components.get(id);
      return unit?.unitType === request.bhkType && unit.areaId === request.areaId && c &&
        request.targetCarpetSqFt !== undefined &&
        c.usable.add(c.partitions).compare(AreaFraction.of(request.targetCarpetSqFt).mul(SQUARE_FOOT)) === 0;
    });
}

// Each bay contributes only its private rooms. Discard the provisional
// individual core and build one continuous circulation system for the plate.
// The whole court-side wall uses the weather profile, including the
// part beside the lobby. Grow its centreline offset, preserving the inside face.
function courtBay(bay: Bay): Bay {
  const { flat } = bay;
  const offset = (metric.WALL_EXTERNAL_MM - metric.WALL_CORRIDOR_MM) / 2;
  const widen = (r: ApartmentRectMm) => r.x + r.width === flat.rect.x + flat.rect.width
    ? { ...r, width: r.width + offset } : r;
  return { ...bay, flat: { ...flat, rect: widen(flat.rect),
    rooms: flat.rooms.map(r => ({...r, rect: widen(r.rect)})) } };
}

function assemble(bays: Bay[], site: Box2D, twin: boolean, inset = 0, entry = false, trim=0,
  parkingFrontage = false, reserveWest = true): ExactPlate | undefined {
  if (inset) bays = bays.map(courtBay);
  if(trim){
    // Change only the outside edge. All indoor faces and openings stay put.
    bays=bays.map(b=>({...b,flat:{...b.flat,rect:{...b.flat.rect,height:b.flat.rect.height-trim},
      rooms:b.flat.rooms.map(r=>r.id==='balcony'||r.id==='utility'
        ? {...r,rect:{...r.rect,height:r.rect.height-trim}} : r)}}));
  }
  const paired = bays.length > 2;
  const bankCount = !paired && twin ? 2 : 1;
  const coreW = inset ? bankCount * bays[0]!.plate.macro.stairBoxes[0]!.w + (entry && paired ? 2800 : 3600) : !paired && twin ? 8700 : 6000;
  const west = Math.max(...bays.filter((_, i) => i % 2 === 0).map(b => b.flat.rect.width));
  const east = Math.max(...bays.filter((_, i) => i % 2 === 1).map(b => b.flat.rect.width));
  const lower = Math.max(...bays.slice(0, 2).map(b => b.flat.rect.height));
  const upper = paired ? Math.max(...bays.slice(2).map(b => b.flat.rect.height)) : 0;
  const w = west + coreW + east, h = lower + upper + (paired ? guardGap : 0);
  if (w > site.w || h > site.h) return;
  const x = Math.round(site.x + (site.w - w) / 2), y = Math.round(site.y + (site.h - h) / 2);
  if (x < site.x || y < site.y || x + w > site.x + site.w || y + h > site.y + site.h) return;
  const coreBox = { x: x + west, y, w: coreW, h };
  const cx = coreBox.x, right = cx + coreW;
  const stairs: ApartmentCoreElement[] = [], lifts: ApartmentCoreElement[] = [];
  const shafts: ApartmentCoreElement[] = [], corridors: ApartmentCoreElement[] = [];
  const openings: ApartmentPlanOpening[] = [];
  const core = (id: string, name: string, box: Box2D): ApartmentCoreElement =>
    ({ id, name, rect: rect(box), assignedFlatId: null });
  type Endpoint = Pick<ApartmentCoreElement, 'id' | 'rect'>;
  let connected = true;
  function join(a: Endpoint, b: Endpoint, width: number, doorType: string, isFlatEntrance = false) {
    const door = createConnectingDoor('door_' + a.id + '_' + b.id, a, b, width, { doorType, isFlatEntrance });
    if (!door || Math.max(door.rect.width, door.rect.height) !== width) connected = false;
    else openings.push(door);
  }
  const stairH = bays[0]!.plate.macro.stairBoxes[0]!.h;
  const stairW = bays[0]!.plate.macro.stairBoxes[0]!.w;
  const liftY = paired ? y + lower + (guardGap - 2200) / 2 : y + h - 2200;
  const liftW = 2000;
  const backDepth = y + h - stairH - liftY - 2200 - inset;
  const bathCount = (bay: Bay) => bay.flat.rooms.filter(r => r.type === 'bathroom').length;
  // In a recessed north-entry core the two north risers are east of
  // the stair. Reserve a west branch for a high-demand bay with no
  // utility frontage. Leave a full entrance landing beside the stair.
  const entrance = 1800;
  const { widthMm: short, depthMm: long } = PLUMB_SHAFT_MIN;
  const minChase = 2 * (long + metric.WALL_CORRIDOR_MM);
  const westBay = bays[2];
  const balcony = westBay?.flat.rooms.find(r => r.id === 'balcony');
  const westIndoor = westBay && balcony
    ? y + h - westBay.flat.rect.height + balcony.rect.height - liftY - 2200 : 0;
  const needWest = reserveWest && entry && inset > 0 && westBay && balcony && bathCount(westBay) >= 4 &&
    bays.every(b => !b.flat.rooms.some(r => r.id === 'utility'));
  // In a deep lobby keep a separate accessible space behind the lift.
  // In a shallow lobby extend the chase to meet the indoor wall, leaving
  // space to turn the branch without crossing the balcony.
  const alcove = needWest && backDepth >= entrance + liftW + minChase ? liftW : 0;
  const targetDepth = needWest ? Math.max(minChase, westIndoor + 2 * metric.WALL_CORRIDOR_MM - alcove) : 0;
  const northShift = targetDepth ? Math.ceil(Math.max(0, entrance + alcove + targetDepth - backDepth) / 20) * 20 : 0;
  const chase = northShift ? backDepth + northShift - entrance - alcove : targetDepth;
  const southDuct = (coreW - stairW) / 2;
  const basicDepth = Math.ceil(1800000 / southDuct);
  // Where there is no north-east dwelling, combine the two eastern
  // risers into one and transfer exactly the extra area needed for the
  // landing and a rotated third stack in the south-west riser.
  const required = long + short + metric.WALL_CORRIDOR_MM;
  const extension = chase && bathCount(bays[0]!) > 2
    ? Math.ceil(Math.max(0, required - basicDepth) / 10) * 10 : 0;
  const northWidth = coreW - stairW - entrance;
  const combinedDepth = extension || northShift
    ? 3600 - (northShift * coreW + extension * southDuct) / northWidth : 0;
  if ((extension || northShift) && (bays[3] || !Number.isInteger(combinedDepth) ||
    combinedDepth * northWidth < 1800000)) return;
  const northInset = inset - northShift;
  if (chase && (northInset <= 0 || westIndoor < 0 || liftY - y - stairH - inset < entrance)) return;
  // A 4-flat bank with a recessed court has two 1800 mm shafts, each
  // just short of a third 600 mm stack after the wall deductions. Shift
  // the stair as one rigid element to keep the same total common area.
  const eastHeavy = bays.every((b,i)=>bathCount(b)===(i%2 ? 3 : 2));
  const offset = !entry && inset && bays.length === 4 ? (eastHeavy ? -180 : 180) : 0;
  const bank = (start: number, n: number) => {
    const duct = (coreW - n * stairW) / 2;
    const id = stairs.length + 1;
    // Keep the north risers east of the stair so the entrance reaches the lobby.
    if(entry && paired && id===2){
      for(let k=0;k<(combinedDepth ? 1 : 2);k++) shafts.push(core('duct_n_'+k,'North service riser '+(k+1),
        {x:right-northWidth,y:start+k*1800,w:northWidth,h:combinedDepth || 1800}));
      stairs.push(core('stair_2','Staircase 2',{x:cx+1800,y:start,w:stairW,h:stairH}));
      return;
    }
    const depth = inset ? entry && paired ? basicDepth : 1000 : stairH;
    const sy = id === 1 ? start + stairH - depth : start;
    shafts.push(core('duct_w_' + id, inset ? 'West service riser' : 'West ventilation shaft',
      { x: cx, y: sy - extension, w: duct + offset, h: depth + extension }),
      core('duct_e_' + id, inset ? 'East service riser' : 'East ventilation shaft',
        { x: right - duct + offset, y: sy, w: duct - offset, h: depth }));
    if (offset && eastHeavy) {
      for (const side of [0,1]) {
        const home = bays[2*(id-1)+side]!;
        const index = shafts.length-2+side;
        shafts[index] = {...shafts[index]!, tags:['shaft:local-branches','shaft:serves:'+localId(home.index)]};
      }
    }
    for (let i = 0; i < n; i++) {
      stairs.push(core('stair_' + (id + i), 'Staircase ' + (id + i),
        { x: cx + duct + offset + i * stairW, y: start, w: stairW, h: stairH }));
    }
  };
  bank(y + inset, bankCount);
  if (paired) bank(y + h - stairH - northInset, 1);
  const middle = { x: cx + liftW, y: liftY, w: coreW - 2 * liftW, h: 2200 };
  // Keep the full entrance landing and exchange the east lift and riser
  // when the two-flat bank needs another stack along the east indoor wall.
  const outer = entry && inset && !paired && middle.w>=4200 && bathCount(bays[1]!)>bathCount(bays[0]!)
    ? (middle.w-2200)/2 : 0;
  lifts.push(core('lift_w', 'West passenger lift', { x: cx, y: liftY, w: liftW, h: 2200 }),
    core('lift_e', 'East passenger lift', { x: right - liftW - outer, y: liftY, w: liftW, h: 2200 }));
  const hall = core('hall_1', 'Common lift lobby 1',
    { x: cx, y: y + stairH + inset, w: coreW, h: liftY - y - stairH - inset });
  const halls = [hall];
  let westLanding: ApartmentCoreElement | undefined;
  if (paired) {
    const strip = chase ? entrance : 0;
    const back = core('hall_2', 'Common lift lobby 2',
      { x: cx + strip, y: liftY + 2200, w: coreW - strip, h: backDepth + northShift });
    halls.push(back);
    const link = core('link', 'Lift lobby connection', middle);
    join(hall, link, 1500, 'open_passage');
    join(link, back, 1500, 'open_passage');
    corridors.push(link);
    if (chase && westBay) {
      const base = liftY + 2200;
      westLanding = core('landing', 'Entrance landing', {
        x:cx, y:base + alcove + chase, w:strip, h:back.rect.height - alcove - chase });
      join(westLanding,back,1500,'open_passage');
      halls.push(westLanding);
      if (alcove) {
        const pocket = core('alcove','Lift alcove',{x:cx,y:base,w:strip,h:alcove});
        join(pocket,back,1500,'open_passage');
        halls.push(pocket);
      }
      shafts.push({ ...core('duct_w_n','West service duct',{x:cx,y:base+alcove,w:strip,h:chase}),
        tags:['shaft:west-landing','shaft:serves:'+localId(westBay.index)] });
    }
  } else if (entry && middle.w>=2800) {
    const double=middle.w>=4200;
    const side=double?(middle.w-2200)/2:1000;
    shafts.push(core('riser_w','West service riser',{...middle,w:side}));
    if(double)shafts.push({...core('riser_e','East service riser',
      {...middle,x:outer ? right-side : middle.x+side+2200,w:side}),
      ...(outer ? {tags:['shaft:local-branches','shaft:outer-return','shaft:serves:'+localId(bays[1]!.index)]} : {})});
    const vestibule=core('link','Entrance landing',{...middle,x:middle.x+side,w:double?2200:middle.w-side});
    corridors.push(vestibule);
    join(hall,vestibule,1500,'open_passage');
  } else {
    shafts.push(core('riser', 'Service riser', middle));
  }
  if (halls.some(r => r.rect.height < 1500)) return;
  stairs.forEach((s,i) => join(halls[paired ? i : 0]!, s, 1200, 'open_passage'));
  lifts.forEach((l,i) => join(halls[paired ? i : 0]!, l, 1050, 'sliding'));

  const flats: ApartmentPlanFlat[] = [];
  const positions: Box2D[] = [];
  const slab: Box2D[] = [], balconies: Box2D[] = [];
  const corners: { x: number; y: number }[][] = [];
  const corridorIsEastForFlat: boolean[] = [];
  for (const [slot, bay] of bays.entries()) {
    const { flat, index, plate } = bay;
    const id = localId(index), prefix = id + '__';
    const flipX = slot % 2 === 1, flipY = slot >= 2;
    const tx = (r: ApartmentRectMm) => {
      const dx = r.x - flat.rect.x, dy = r.y - flat.rect.y;
      return { ...r, x: flipX ? right + flat.rect.width - dx - r.width : cx - flat.rect.width + dx,
        y: flipY ? y + h - dy - r.height : y + dy };
    };
    // An omitted utility can terminate the balcony at the kitchen jamb.
    // The kitchen wall becomes an exterior wall with the same inner face.
    const kitchen = flat.rooms.find(r => r.id === 'kitchen')!;
    const balcony = flat.rooms.find(r => r.id === 'balcony')!;
    // A recessed kitchen jamb cuts the parking band below into two strips.
    // On the retry, extend the existing living balcony over the parking
    // frontage. The first bay carries the amenities and retains its recess.
    // No kitchen door, utility, extra carpet or fictitious stall is added.
    const recess = !(parkingFrontage && index !== 0) && !flat.rooms.some(r => r.id === 'utility') && flat.rect.height >= 10000 &&
      flat.rect.width - kitchen.rect.width >= 3050 ? kitchen.rect.width : 0;
    const privateRooms = flat.rooms.map(r => r === balcony && recess ? { ...r, rect: {
      ...r.rect, x: r.rect.x + recess, width: r.rect.width - recess } } : r);
    const rooms = privateRooms.map(r => ({ ...r, id: prefix + r.id, name: 'Flat 0' + (index+1) + ' ' + r.name,
      rect: tx(r.rect), bathroomOwnerRoomId: r.bathroomOwnerRoomId ? prefix + r.bathroomOwnerRoomId : undefined }));
    const ids = new Set(flat.rooms.map(r => r.id));
    for (const op of plate.structure.openings) {
      if (!op.connects?.every(k => ids.has(k))) continue;
      openings.push({ ...op, id: prefix + op.id, adjacentRoomId: prefix + op.adjacentRoomId, rect: tx(op.rect),
        connects: [prefix + op.connects[0], prefix + op.connects[1]] });
    }
    const living = rooms.find(r => r.id === prefix + 'living')!;
    if (inset && (flat.rect.height - balcony.rect.height - stairH - inset < 1900)) return;
    join(slot === 2 && westLanding ? westLanding : halls[flipY ? 1 : 0]!,
      living, metric.DOOR_MAIN_ENTRANCE_WIDTH_MM, 'single', true);
    const b = tx(flat.rect);
    const full = { x: b.x, y: b.y, w: b.width, h: b.height };
    positions[index] = full;
    const end = flipY ? b.y : b.y + b.height, outer = flipX ? b.x + b.width : b.x;
    const inner = flipX ? right : cx, front = flipY ? b.y + b.height : b.y;
    const step = end + (flipY ? 1 : -1) * balcony.rect.height;
    const jamb = outer + (flipX ? -recess : recess);
    const edge = recess ? [{ x: outer, y: step }, { x: jamb, y: step }, { x: jamb, y: end }]
      : [{ x: outer, y: end }];
    const ring = [{x: inner, y: front}, {x: outer, y: front}, ...edge, {x: inner, y: end}];
    corners.push(flipX !== flipY ? edge : [...edge].reverse());
    if (recess) {
      slab[index] = { ...full, y: flipY ? step : full.y, h: full.h - balcony.rect.height };
      balconies.push({ x: Math.min(inner, jamb), y: Math.min(step, end), w: full.w - recess, h: balcony.rect.height });
    } else slab[index] = full;
    flats[index] = { ...flat, rect: b, rooms, id, label: 'Flat 0' + (index + 1),
      boundary: flipX !== flipY ? ring : ring.reverse() };
    corridorIsEastForFlat[index] = !flipX;
  }
  if (!connected) return;

  // Trace the occupied stepped footprint. The open recesses are outside
  // every slab, every dwelling and the common pool, including on the roof.
  const [a,b,c,d] = bays.map(bay => positions[bay.index]!);
  // Walk the real exterior around the stairs and risers. These courts are
  // outside every floor polygon, so no slab, parking or private share fills them.
  function endCourt(start: number, direction: number) {
    if (!inset) return [];
    if(entry && paired) {
      const sy=direction>0 ? start+inset : start-northInset,landing=sy+direction*stairH;
      const a=stairs[direction>0?0:1]!.rect;
      const left=a.x,east=a.x+a.width;
      const leftTip=direction>0?landing-shafts[0]!.rect.height:landing;
      const rightTip=direction>0?landing-shafts[1]!.rect.height:landing+(combinedDepth || 3600);
      const points=[{x:cx,y:start},{x:cx,y:leftTip}];
      points.push({x:left,y:leftTip});
      points.push({x:left,y:sy},{x:east,y:sy},{x:east,y:rightTip},{x:right,y:rightTip});
      if(direction>0 || bays.length===4)points.push({x:right,y:start});
      return direction>0?points:points.reverse();
    }
    const sy = start + direction * inset, tip = sy + direction * (stairH - 1000);
    const path = [{ x: cx, y:start }, { x:cx, y:tip }, { x:cx+1800+offset, y:tip },
      { x:cx+1800+offset, y:sy }, { x:right-1800+offset, y:sy }, { x:right-1800+offset, y:tip }, { x:right,y:tip }];
    if (direction > 0 || bays.length === 4) path.push({ x:right, y:start });
    return direction > 0 ? path : path.reverse();
  }
  const boundary = [{ x: a!.x, y }, ...endCourt(y, 1), { x: b!.x + b!.w, y }, ...corners[1]!];
  if (b!.h < h) boundary.push({ x: right, y: y + b!.h });
  if (d) boundary.push({ x: right, y: d.y }, ...corners[3]!, { x: d.x + d.w, y: y + h });
  else if (b!.h < h && !(paired && inset)) boundary.push({ x: right, y: y + h });
  if (paired) boundary.push(...endCourt(y + h,-1));
  if (c) boundary.push({ x: c.x, y: y + h }, ...corners[2]!, { x: cx, y: c.y });
  else if (a!.h < h) boundary.push({ x: cx, y: y + h });
  if (a!.h < h) boundary.push({ x: cx, y: y + a!.h });
  boundary.push(...corners[0]!);
  const box = ({ rect: r }: ApartmentCoreElement) => ({ x:r.x, y:r.y, w:r.width, h:r.height });
  const variant = (outer ? 'east-return-' : '') + (chase ? 'west-' + [alcove,chase,extension,northShift].join('-') + '-' : '') +
    (offset ? 'offset-' + offset + '-' : '') + (entry ? 'north-' + trim + '-' : '') + (inset ? 'court-' + inset + '-' : 'group-') +
    bays.map((b,i) => b.index + '_' + b.plate.variant + '_' + corners[i]!.length).join('.');
  return { variant, ...(inset ? { court: { inset, coreWidth: coreW } } : {}), envelope: { x, y, w, h }, serviceBoxes: [...slab, ...balconies],
    penalty: bays.reduce((s,b) => s + b.plate.penalty, 0) + (w + h) / 1000,
    structure: { source: 'DETERMINISTIC_SCHEMATIC', boundary, flats, commonRooms: [], ungroupedRooms: [],
      stairs, lifts, lobbies: halls, corridors, shafts, openings },
    macro: { coreBox, flatBoxes: positions, corridorIsEastForFlat,
      lobbyBox: box(hall), lobbyBoxes: halls.map(box), corridorBox: box(corridors[0] ?? hall),
      corridorBoxes: corridors.map(box), stairBoxes: stairs.map(box), liftBoxes: lifts.map(box),
      shaftBoxes: shafts.map(box), shaftRoles: shafts.map(() => 'SERVICE_SHAFT'),
      ...(shafts.some(s=>s.tags?.length) ? {shaftTags:shafts.map(s=>s.tags ?? [])} : {}) } };
}

/** Bounded search over independent dimensions, then compatible adjacencies.
 * Retain different external spans before spending trials on room variants.
 * Failed search only exhausts this family, it cannot prove infeasibility. */
export function multiApartmentOptions(config: MultiSheetApartmentConfig, site: Box2D,
  brief: AreaRequirements, twin: boolean, parkingFrontage = false): ExactPlate[] {
  const n = brief.units.length;
  if (n < 2 || n > 4 ||
      (n > 2 && config.interFlatOtsMode === 'none')) return [];
  const groups = brief.units.map((req,index): Bay[] => {
    const unit = config.units?.[index];
    if (!unit || !req.targetCarpetSqFt) return [];
    const part = { ...config, flatsPerFloor: 1 as const, units: [{ ...unit, unitIndex: 1 }], rejectedTopologyHashes: [] };
    const openDining = unit.bhkType === '4BHK' && config.includeSeparateDining === false && !config.includeStudyRoom;
    const options = singleApartmentOptions(part, site, req.targetCarpetSqFt, false, openDining);
    const spans = new Set<string>();
    const distinct: ExactPlate[] = [], alternate: ExactPlate[] = [];
    for (const p of options) {
      const { width, height } = p.structure.flats[0]!.rect;
      const key = width + 'x' + height;
      (spans.has(key) ? alternate : distinct).push(p);
      spans.add(key);
    }
    return [...distinct, ...alternate].slice(0, 5).map(plate =>
      ({ index, flat: plate.structure.flats[0]!, plate }));
  });
  if (groups.some(g => !g.length)) return [];
  const orders = n === 2 ? [[0,1]] : n === 3 ? [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]
    : [[0,1,2,3],[0,1,3,2],[0,2,1,3],[0,2,3,1],[0,3,1,2],[0,3,2,1]];
  const choices: { bays: Bay[]; score: number }[] = [];
  const enumerate = (picked: Bay[]) => {
    if (picked.length < n) {
      for (const bay of groups[picked.length]!) enumerate([...picked,bay]);
      return;
    }
    for (const order of orders) {
      const bays = order.map(i => picked[i]!);
      const sizes = bays.map(b => b.flat.rect);
      const w = Math.max(sizes[0]!.width, sizes[2]?.width ?? 0) + Math.max(sizes[1]!.width, sizes[3]?.width ?? 0)
        + (n === 2 && twin ? 8700 : 6000);
      const h = Math.max(sizes[0]!.height, sizes[1]!.height) +
        (n === 2 ? 0 : guardGap + Math.max(sizes[2]!.height, sizes[3]?.height ?? 0));
      if (w > site.w || h > site.h) continue;
      const score = bays.reduce((s,b) => s + b.plate.penalty, 0) + (w + h) / 1000;
      choices.push({bays, score});
    }
  };
  enumerate([]);
  const wing = exactWingShape(config) ?? exactFlexibleWingShape(config);
  if (wing) {
    const options: ExactPlate[] = [];
    for (const {bays} of choices.sort((a,b)=>a.score-b.score).slice(0,96)) {
      const wings = bays.map(courtBay);
      // Keep the original plate as a fallback. Only offer the shorter
      // circulation layout when all four private bays can be served.
      if (!options.length && (wing === 't_shape' || wing === 'o_shape_donut') &&
          !brief.units.some(u=>u.targetSuperBuiltUpSqFt !== undefined)) {
        const grouped = assembleWing(wing, wings, site, config, true);
        const served = grouped && reserveWingDucts(grouped, brief, config, true);
        if (served) options.push(served);
      }
      const candidate = assembleWing(wing, wings, site, config);
      if (candidate && !config.rejectedTopologyHashes?.includes(candidate.variant)) options.push(candidate);
      if (options.length === 24) break;
    }
    return options;
  }
  // Rank unlike footprints before spending the trial budget on alternate
  // room partitions. Gross area includes all private outdoor slab and walls.
  const goals = parkingGoals(config);
  const requested = brief.units.reduce((sum,u)=>sum.add(AreaFraction.of(u.targetCarpetSqFt!)),AreaFraction.of(0));
  const limit = brief.efficiency?.maxLoadingPct;
  const cap = limit === undefined ? undefined : requested.mul(SQUARE_FOOT)
    .mul(AreaFraction.of(100).add(AreaFraction.of(limit))).div(AreaFraction.of(100));
  const proposals: {plate:ExactPlate; score:number; misses:number; signature:string}[] = [];
  const tested = new Set<string>();
  const ordered = choices.sort((a,b)=>a.score-b.score);
  for (const {bays} of ordered.slice(0,48)) {
    // Try a shallower recess and a full core for opposite homes to leave
    // bearing positions beside the enclosed stair and lift headrooms.
    const entry=config.structuralLayoutMode==='PROVISIONAL_EXISTING_PROFILE' &&
      config.parkingMode==='STILT_ONLY' && config.verticalStackType==='STILT_PLUS_N' &&
      config.roadAccessSides?.[0]==='north';
    // Keep the original outdoor depth as a candidate, especially for explicit
    // built-up targets. Rank both using measured areas and parking capacity.
    const insets=entry?(n===2?[1250,0]:[2450,2300,2100,1650,800,350]):[2450,2300,2100,1650,0];
    for (const trim of entry&&n>2?[150,0]:[0]) for (const inset of insets) {
      // Preserve the original option when the landing, bank or full-width
      // doors cannot fit. Stack validation still reports any shortfall.
      const plate = assemble(bays,site,twin,inset,entry,trim,parkingFrontage && entry) ??
        (entry && n>2 ? assemble(bays,site,twin,inset,entry,trim,parkingFrontage,false) : undefined);
      if (!plate || config.rejectedTopologyHashes?.includes(plate.variant)) continue;
      const macro = plate.macro;
      const signature = JSON.stringify([macro.coreBox,macro.stairBoxes,plate.serviceBoxes]);
      const duplicate = tested.has(signature);
      tested.add(signature);
      if (duplicate && proposals.length>=48) continue;
      const built = plate.structure.flats.map(f=>Math.abs(f.boundary!.reduce((s,p,i,a)=>{
        const q=a[(i+1)%a.length]!;
        return s + p.x*q.y-p.y*q.x;
      },0))/2);
      const privateTotal = built.reduce((s,v)=>s+v,0);
      const common = [...macro.stairBoxes,...macro.liftBoxes,...macro.shaftBoxes,
        ...macro.lobbyBoxes!,...macro.corridorBoxes!].reduce((s,r)=>s+r.w*r.h,0);
      const gross = common+privateTotal;
      let misses = 0;
      if (cap && cap.compare(AreaFraction.of(gross))<0 && brief.efficiency?.loadingPriority==='mandatory') misses++;
      for (const [i,u] of brief.units.entries()) {
        if (u.priority!=='mandatory') continue;
        const b=AreaFraction.of(built[i]!);
        if (u.targetBuiltUpSqFt && b.compare(AreaFraction.of(u.targetBuiltUpSqFt).mul(SQUARE_FOOT))) misses++;
        if (u.targetSuperBuiltUpSqFt && b.mul(AreaFraction.of(gross)).compare(
          AreaFraction.of(u.targetSuperBuiltUpSqFt).mul(SQUARE_FOOT).mul(AreaFraction.of(privateTotal)))) misses++;
      }
      if (perimeterParking(config,plate.envelope)) {
        const cells = stiltRows(plate.serviceBoxes!,macro.coreBox,goals,entry).flat();
        misses += Math.max(0,goals.cars-cells.filter(c=>c.kind==='car').length) +
          Math.max(0,goals.bikes-cells.filter(c=>c.kind==='bike').length);
      }
      // Penalise high private loading for any one home. This ranking never
      // decides acceptance, which uses remeasured physical geometry below.
      const worst = Math.max(...built.map((b,i)=>b*gross/privateTotal/(brief.units[i]!.targetCarpetSqFt!*92903.04)));
      const score = (gross + 0.25*common)/1e6 + worst*10 + plate.penalty*0.1;
      proposals.push({plate,score,misses,signature});
    }
  }
  proposals.sort((a,b)=>a.misses-b.misses || a.score-b.score);
  const unique = new Set<string>();
  const alternatives: ExactPlate[] = [], variants: ExactPlate[] = [];
  for (const p of proposals) {
    (unique.has(p.signature) ? variants : alternatives).push(p.plate);
    unique.add(p.signature);
  }
  return [...alternatives,...variants].slice(0,24);
}
