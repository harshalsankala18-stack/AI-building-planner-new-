import {
  createRoom, MINIMUM_ROOM_AREAS, RoomType, type Floor, type Point, type Polygon, type Room, type Wall,
} from '@ai-floor-planner/core';
import {
  clipResidentialHalfPlane, generateApartmentWalls, isValidPolygon, openingFitsApartmentWall,
  orientedDimensions, polygonArea, polygonBoundingBox, polygonIntersectionArea, polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';
import clip, { type Ring } from 'polygon-clipping';

const ring = (p: Polygon): Ring => p.points.map(v => [v.x,v.y]);
const length = (wall: Wall) => Math.hypot(wall.endPoint.x - wall.startPoint.x, wall.endPoint.y - wall.startPoint.y);
const wet = (r: Room) => [RoomType.Kitchen,RoomType.Bathroom,RoomType.Utility,RoomType.Balcony].includes(r.type);
const frontage = (r: Room) => wet(r) || r.type === RoomType.Living;
const reshape = (room: Room, boundary: Polygon): Room => ({
  ...room, ...polygonBoundingBox(boundary), boundary, area:polygonArea(boundary),
});
function cleanRingPts(raw: readonly Point[]): Point[] {
  const deduped: Point[] = [];
  for (const p of raw) {
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
      deduped.push({ x: p.x, y: p.y });
    }
  }
  if (deduped.length > 1 && Math.hypot(deduped[0]!.x - deduped[deduped.length - 1]!.x, deduped[0]!.y - deduped[deduped.length - 1]!.y) <= 0.05) {
    deduped.pop();
  }
  const out: Point[] = [];
  for (let i = 0; i < deduped.length; i++) {
    const a = deduped[(i + deduped.length - 1) % deduped.length]!;
    const b = deduped[i]!;
    const c = deduped[(i + 1) % deduped.length]!;
    const ac = Math.hypot(c.x - a.x, c.y - a.y);
    const cross = Math.abs((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x));
    if (ac > 0.05 && cross / ac > 0.05) out.push(b);
  }
  return out.length >= 3 ? out : deduped;
}

function difference(room: Room, cut: Polygon) {
  const result = clip.difference([ring(room.boundary)], [ring(cut)]);
  if (result.length !== 1 || result[0]!.length !== 1) return;
  const pts = cleanRingPts(result[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
  if (pts.length < 3) return;
  const poly = { points: pts };
  if (!isValidPolygon(poly)) return;
  return reshape(room, poly);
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
  const needsLivingLightwell = (r: Room) => {
    if (r.type !== RoomType.Living) return false;
    return !floor.walls.some(w => {
      if (!w.roomIds.includes(r.id)) return false;
      const len = length(w);
      if (w.wallUse === 'EXTERNAL' && len >= 900) return true;
      if (w.wallUse === 'SHAFT' && len >= 900 && w.roomIds.some(id => {
        const o = rooms.get(id);
        return Boolean(o && (o.openToSky || o.tags?.includes('shaft:interflat')));
      })) return true;
      if (w.wallUse === 'BALCONY' && len >= 2400 && w.roomIds.some(id => rooms.get(id)?.type === RoomType.Balcony)) return true;
      return false;
    });
  };
  const extraLivingOnly = courts.length > 0;
  if (extraLivingOnly && ![...rooms.values()].some(needsLivingLightwell)) return floor;
  // A mirrored pair can share an open lightwell behind its bathrooms. Two
  // adjacent 900-mm service reservations provide the court without moving a
  // habitable partition or occupying any part of the living hall.
  if (!extraLivingOnly) for (const wall of floor.walls) {
    if (wall.roomIds.length !== 2) continue;
    const [a,b] = wall.roomIds.map(id => rooms.get(id));
    if (!a || !b || ![a,b].every(r => r.type === RoomType.ServiceShaft && r.tags.includes('shaft:plumbing'))) continue;
    const merged = clip.union([ring(a.boundary)], [ring(b.boundary)]);
    if (merged.length !== 1 || merged[0]!.length !== 1) continue;
    const boundary = {points:merged[0]![0]!.slice(0,-1).map(([x,y]) => ({x,y}))};
    const { shortDim } = orientedDimensions(boundary);
    if (shortDim < 1799 || shortDim > 2600) continue;
    const court = placeCourt(floor,[],boundary,new Set([a.id,b.id]));
    if (court) {
      // Keep the merged court open to sky AND preserve its SERVICE_SHAFT identity
      // so bathrooms bordering the twin 900 mm bath ducts do not lose their only
      // dedicated plumbing stack and route across neighboring apartments.
      const nextCourtId = floor.id + '::interflat-ots-' + (courts.length + 1);
      return {
        ...court,
        rooms: court.rooms.map(r =>
          r.id === nextCourtId
            ? {
                ...r,
                type: RoomType.ServiceShaft,
                spaceUse: 'SERVICE' as const,
                architecturalRole: 'SERVICE_SHAFT' as const,
                openToSky: true,
                tags: [...new Set([...r.tags, 'shaft:plumbing'])],
              }
            : r,
        ),
      };
    }
  }
  const seams = floor.walls.filter(w=>w.roomIds.length===2 && w.unitIds?.length===2 && length(w)>=1800)
    .filter(w=>extraLivingOnly
      ? w.roomIds.every(id=>rooms.get(id)?.type===RoomType.Living) && w.roomIds.some(id=>needsLivingLightwell(rooms.get(id)!))
      : w.roomIds.every(id=>frontage(rooms.get(id)!)))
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
          r!.type===RoomType.Kitchen && (r!.area<5e6 || dims.shortDim<2100) ||
          wet(r!) && r!.type!==RoomType.Kitchen && (r!.area<2.55e6 || dims.shortDim<1200) ||
          r!.type===RoomType.Living && dims.longDim > 1.85*dims.shortDim;
      })) continue;
      const result=placeCourt(floor,changes.map(r=>r!),boundary);
      if (result) return result;
    }
  }
  // A perimeter recess may already separate the wings. Dedicate only the
  // 1.8-m-deep strip beside a wet-room or living facade to the lightwell.
  if (!extraLivingOnly) for (const v of floor.rooms.filter(r=>r.openToSky || r.spaceUse==='VOID')) {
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

function shaftEdgeIsExterior(
  floor: Floor,
  edge: 'left' | 'right' | 'top' | 'bottom',
  rect: { x: number; y: number; w: number; h: number },
): boolean {
  const pts = floor.boundary.points;
  const x1 = rect.x, y1 = rect.y, x2 = rect.x + rect.w, y2 = rect.y + rect.h;
  const midX = (x1 + x2) / 2, midY = (y1 + y2) / 2;
  const px = edge === 'left' ? x1 : edge === 'right' ? x2 : midX;
  const py = edge === 'top' ? y1 : edge === 'bottom' ? y2 : midY;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    if (l2 < 1) continue;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l2));
    if (Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy)) <= 12) return true;
  }
  return false;
}

function shaftWallPads(floor: Floor, rect: { x: number; y: number; w: number; h: number }) {
  // Real walls are 230 mm exterior (115 mm half-wall inward -> 120 mm reserve)
  // and 115 mm interior (57.5 mm half-wall inward -> 60 mm reserve).
  return {
    left: shaftEdgeIsExterior(floor, 'left', rect) ? 120 : 60,
    right: shaftEdgeIsExterior(floor, 'right', rect) ? 120 : 60,
    top: shaftEdgeIsExterior(floor, 'top', rect) ? 120 : 60,
    bottom: shaftEdgeIsExterior(floor, 'bottom', rect) ? 120 : 60,
  };
}

function shaftClearSlots(r: Room, reserveWall: boolean): number {
  const pad = reserveWall ? 100 : 0;
  const dims = orientedDimensions(r.boundary);
  const cw = dims.shortDim - pad;
  const ch = dims.longDim - pad;
  if (cw <= 0 || ch <= 0) return 0;
  const a = Math.floor(cw / 600) * Math.floor(ch / 900);
  const b = Math.floor(cw / 900) * Math.floor(ch / 600);
  return Math.max(a, b);
}

function hasValidAdjacentPlumbingShaft(
  floor: Floor,
  bath: Room,
  allowWallReserve = false,
  claimedSlots?: Map<string, number>,
): boolean {
  const bx1 = bath.x;
  const by1 = bath.y;
  const bx2 = bath.x + bath.width;
  const by2 = bath.y + bath.height;
  for (const r of floor.rooms) {
    if (r.id === bath.id) continue;
    if (r.tags?.includes('recess:perimeter')) continue;
    const isServiceShaft = r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT';
    const isCutout =
      isServiceShaft ||
      (!allowWallReserve && (r.type === RoomType.OTS || r.architecturalRole === 'OPEN_TO_SKY_VOID'));
    if (!isCutout) continue;
    const rw = r.width;
    const rh = r.height;
    if (allowWallReserve && (r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT')) {
      const cap = shaftClearSlots(r, true);
      if (cap <= 0) continue;
      if (claimedSlots && (claimedSlots.get(r.id) ?? 0) >= cap) continue;
    } else if (!((rw >= 900 && rh >= 600) || (rw >= 600 && rh >= 900))) {
      continue;
    }
    const dx1 = r.x;
    const dy1 = r.y;
    const dx2 = r.x + rw;
    const dy2 = r.y + rh;
    const xOv = Math.min(bx2, dx2) - Math.max(bx1, dx1);
    const yOv = Math.min(by2, dy2) - Math.max(by1, dy1);
    const horiz = xOv >= 200 && (Math.abs(dy2 - by1) <= 25 || Math.abs(by2 - dy1) <= 25);
    const vert = yOv >= 200 && (Math.abs(dx2 - bx1) <= 25 || Math.abs(bx2 - dx1) <= 25);
    const ov = xOv >= 200 && yOv >= 200;
    if (horiz || vert || ov) {
      if (claimedSlots && (r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT')) {
        claimedSlots.set(r.id, (claimedSlots.get(r.id) ?? 0) + 1);
      }
      return true;
    }
  }
  return false;
}

function rectPoly(x: number, y: number, w: number, h: number): Polygon {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function carveShaftForTargets(
  floor: Floor,
  targets: readonly Room[],
  rect: { x: number; y: number; w: number; h: number },
  idx: number,
  unitIdHint?: string,
): Floor | undefined {
  const shaftPoly = rectPoly(rect.x, rect.y, rect.w, rect.h);
  const shaftArea = rect.w * rect.h;

  // Ensure the cutout is contained completely inside the union of target rooms so no sliver falls outside
  for (const r of floor.rooms) {
    if (targets.some(t => t.id === r.id)) continue;
    const ix1 = Math.max(r.x, rect.x);
    const iy1 = Math.max(r.y, rect.y);
    const ix2 = Math.min(r.x + r.width, rect.x + rect.w);
    const iy2 = Math.min(r.y + r.height, rect.y + rect.h);
    if (ix2 - ix1 > 0.001 && iy2 - iy1 > 0.001) {
      if (polygonIntersectionArea(r.boundary, shaftPoly) >= 0.001) return undefined;
    }
  }

  const changed: Room[] = [];
  let taken = 0;
  for (const t of targets) {
    const reshaped = difference(t, shaftPoly);
    if (!reshaped) return undefined;
    const origArea = polygonArea(t.boundary);
    const typeStr = String(t.type);
    const isBath = t.type === RoomType.Bathroom || typeStr === 'common_toilet';
    const isStorage = t.type === RoomType.Storage;
    const isCorridor = t.type === RoomType.Corridor;
    const isUtility = t.type === RoomType.Utility;
    const isKitchen = t.type === RoomType.Kitchen;
    const isBalcony = t.type === RoomType.Balcony;
    const isLiving = t.type === RoomType.Living;
    const isDining = t.type === RoomType.Dining;
    const isBed = t.type === RoomType.Bedroom;
    const minRemainArea = isBath
      ? origArea >= 2_600_000
        ? 2_450_000
        : origArea >= 2_300_000
          ? 1_800_000
          : 1_050_000
      : isStorage
        ? 700_000
        : isUtility
          ? 1_400_000
          : isCorridor
            ? 1_200_000
            : isKitchen
              ? 4_500_000
              : isBalcony
                ? 2_000_000
                : isLiving
                  ? 16_000_000
                  : isDining
                    ? 6_000_000
                    : isBed
                      ? 8_800_000
                      : 1_800_000;
    const minimum = MINIMUM_ROOM_AREAS[isBath ? RoomType.Bathroom : t.type] ?? 0;
    if (reshaped.area < Math.max(minRemainArea, minimum)) return undefined;
    const origShort = orientedDimensions(t.boundary).shortDim;
    const dims = orientedDimensions(reshaped.boundary);
    const minShort = isBath
      ? origArea >= 2_300_000
        ? Math.min(1200, origShort - 1)
        : Math.min(950, origShort - 1)
      : isStorage
        ? 650
        : isKitchen
          ? 1800
          : isBalcony
            ? 1200
            : isLiving || isBed
              ? 2400
              : 750;
    if (dims.shortDim < minShort) return undefined;
    taken += origArea - reshaped.area;
    changed.push(reshaped);
  }
  if (Math.abs(taken - shaftArea) > 25) return undefined;

  const base = createRoom({
    floorId: floor.id,
    type: RoomType.ServiceShaft,
    name: `${unitIdHint ?? targets[0]!.unitId ?? 'Unit'} Plumbing DUCT ${idx}`,
    x: rect.x,
    y: rect.y,
    width: rect.w,
    height: rect.h,
  });
  const sharedUnitId = unitIdHint ?? (targets.length > 0 && targets.every(t => t.unitId && t.unitId === targets[0]!.unitId) ? targets[0]!.unitId : undefined);
  const shaftRoom: Room = {
    ...base,
    id: `${unitIdHint ?? targets[0]!.unitId ?? 'unit'}__auto_bath_duct_${idx}`,
    spaceUse: 'SERVICE',
    architecturalRole: 'SERVICE_SHAFT',
    tags: [
      'core:shaft',
      'shaft:plumbing',
      ...(sharedUnitId ? [`shaft:serves:${sharedUnitId}`] : []),
    ],
  };
  const changedMap = new Map(changed.map(r => [r.id, r]));
  const nextRooms = floor.rooms.map(r => changedMap.get(r.id) ?? r).concat(shaftRoom);
  return refitRoomBoundaries(floor, nextRooms);
}

/**
 * Try to reserve a local service room. Clearance, structure, collector and
 * slab continuity still have to be checked on the completed building.
 */
export function ensureBathroomPlumbingShafts(floor: Floor, preferVentilator = false, allowWallReserve = false): Floor {
  let current = floor;
  let nextIdx =
    floor.rooms.filter(r => r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT').length + 1;

  const floorMinX = Math.min(...floor.boundary.points.map(p => p.x));
  const floorMaxX = Math.max(...floor.boundary.points.map(p => p.x));
  const floorMinY = Math.min(...floor.boundary.points.map(p => p.y));
  const floorMaxY = Math.max(...floor.boundary.points.map(p => p.y));

  // The minimum stack dimensions are clear dimensions. For automatically
  // sized layouts reserve real wall half-thicknesses (60 mm interior / 120 mm
  // exterior) before fixing the room boundaries, keeping any edge anchored
  // to its original donor edge so clear openings stay >= 600x900 mm.
  const reserve = (targets: Room[], rect: {x:number; y:number; w:number; h:number}, unit?: string, onlyLarger = false) => {
    if (allowWallReserve) {
      const pads = shaftWallPads(current, rect);
      const padW = pads.left + pads.right;
      const padH = pads.top + pads.bottom;
      const start = (axis: 'x'|'y', size: 'width'|'height', span: number, pad: number) => {
        const lo = Math.min(...targets.map(r => r[axis]));
        const hi = Math.max(...targets.map(r => r[axis]+r[size]));
        return rect[axis] === lo ? lo : rect[axis] + span === hi ? rect[axis] - pad : rect[axis] - Math.floor(pad / 2);
      };
      const larger = {
        x: start('x', 'width', rect.w, padW),
        y: start('y', 'height', rect.h, padH),
        w: rect.w + padW,
        h: rect.h + padH,
      };
      const candidate = carveShaftForTargets(current, targets, larger, nextIdx, unit);
      if (candidate) return candidate;
      if (onlyLarger) return undefined;
    }
    return carveShaftForTargets(current,targets,rect,nextIdx,unit);
  };

  const cornerClearScore = (cx: number, cy: number, targetIds: Set<string>): number => {
    const doors = current.doors.filter(d => d.connectsRooms.some(id => targetIds.has(id)));
    const doorMinDist = doors.length
      ? Math.min(...doors.map(d => Math.hypot(d.position.x - cx, d.position.y - cy)))
      : 3000;
    const onExt =
      Math.abs(cx - floorMinX) <= 450 ||
      Math.abs(cx - floorMaxX) <= 450 ||
      Math.abs(cy - floorMinY) <= 450 ||
      Math.abs(cy - floorMaxY) <= 450;
    return doorMinDist + (onExt ? 1500 : 0);
  };

  // First (and once again after carving new auto_bath_duct chases), when
  // allowWallReserve is enabled, widen any narrow shared SERVICE_SHAFT whose
  // clear width after real wall half-thicknesses drops below 600 mm into
  // adjacent service/bath rooms so it provides full clear 600x900 stack slots
  // without punching extra holes through stilt parking bays and driveways below.
  const widenNarrowShafts = () => {
    if (!allowWallReserve) return;
    const narrowShafts = current.rooms.filter(r => {
      if (!(r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT')) return false;
      if (Math.abs(r.width * r.height - polygonArea(r.boundary)) >= 1) return false;
      // Only widen genuinely sub-700 mm chases (e.g. 650x2880); guard by 1 mm
      // against IEEE-754 699.9999999999999 perimeter shafts on rotated plates.
      return (r.width >= 550 && r.width < 699 && r.height >= 1000) ||
        (r.height >= 550 && r.height < 699 && r.width >= 1000);
    });
    for (const shaft of narrowShafts) {
      const pads = shaftWallPads(current, { x: shaft.x, y: shaft.y, w: shaft.width, h: shaft.height });
      const targetW = 600 + pads.left + pads.right;
      const targetH = 600 + pads.top + pads.bottom;
      const needW = shaft.width < targetW ? targetW - shaft.width : 0;
      const needH = shaft.height < targetH ? targetH - shaft.height : 0;
      const extL = pads.left === 120, extR = pads.right === 120;
      const extT = pads.top === 120, extB = pads.bottom === 120;
      const shifts: Array<{ x: number; y: number; w: number; h: number }> = [
        {
          x: shaft.x - (extL ? 0 : extR ? needW : Math.ceil(needW / 2)),
          y: shaft.y - (extT ? 0 : extB ? needH : Math.ceil(needH / 2)),
          w: shaft.width + needW,
          h: shaft.height + needH,
        },
      ];
      if (needW > 0 && !extL) shifts.push({ x: shaft.x - needW, y: shaft.y, w: shaft.width + needW, h: shaft.height + needH });
      if (needW > 0 && !extR) shifts.push({ x: shaft.x, y: shaft.y, w: shaft.width + needW, h: shaft.height + needH });
      if (needH > 0 && !extT) shifts.push({ x: shaft.x, y: shaft.y - needH, w: shaft.width + needW, h: shaft.height + needH });
      if (needH > 0 && !extB) shifts.push({ x: shaft.x, y: shaft.y, w: shaft.width + needW, h: shaft.height + needH });
      let widened = false;
      for (const expanded of shifts) {
        if (widened) break;
        const expPoly = rectPoly(expanded.x, expanded.y, expanded.w, expanded.h);
        const okNeighbors = current.rooms.filter(r =>
          r.id !== shaft.id &&
          (r.type === RoomType.Bathroom || r.type === RoomType.Storage || r.type === RoomType.Utility || r.type === RoomType.Corridor) &&
          polygonIntersectionArea(r.boundary, expPoly) > 1,
        );
        if (okNeighbors.length === 0) continue;
        const blockedByOther = current.rooms.some(r =>
          r.id !== shaft.id &&
          !okNeighbors.some(n => n.id === r.id) &&
          polygonIntersectionArea(r.boundary, expPoly) > 1,
        );
        if (blockedByOther) continue;
        let valid = true;
        const nextNeighbors: Room[] = [];
        for (const n of okNeighbors) {
          const res = difference(n, expPoly);
          const minRemain = n.type === RoomType.Bathroom ? Math.max(2_500_000, MINIMUM_ROOM_AREAS[RoomType.Bathroom] ?? 0) : 1_000_000;
          const minShort = n.type === RoomType.Bathroom ? 1200 : n.type === RoomType.Corridor ? 950 : 650;
          if (!res || res.area < minRemain || orientedDimensions(res.boundary).shortDim < minShort) {
            valid = false;
            break;
          }
          nextNeighbors.push(res);
        }
        if (!valid) continue;
        const nMap = new Map(nextNeighbors.map(r => [r.id, r]));
        const nextShaft: Room = {
          ...shaft,
          x: expanded.x,
          y: expanded.y,
          width: expanded.w,
          height: expanded.h,
          area: expanded.w * expanded.h,
          boundary: expPoly,
        };
        const nextRooms = current.rooms.map(r => r.id === shaft.id ? nextShaft : (nMap.get(r.id) ?? r));
        const rebuilt = refitRoomBoundaries(current, nextRooms);
        if (rebuilt) {
          current = rebuilt;
          widened = true;
        }
      }
    }
  };
  widenNarrowShafts();

  for (let pass = 0; pass < 16; pass++) {
    const baths = current.rooms.filter(r => r.type === RoomType.Bathroom);
    const claimedSlots = allowWallReserve ? new Map<string, number>() : undefined;
    const missing = baths.filter(b => !hasValidAdjacentPlumbingShaft(current, b, allowWallReserve, claimedSlots));
    if (missing.length === 0) break;

    let applied = false;

    // 1. Prefer a shared 600x900 / 900x600 chase straddling two adjacent ductless baths
    for (let i = 0; i < missing.length && !applied; i++) {
      const a = missing[i]!;
      for (let j = i + 1; j < missing.length && !applied; j++) {
        const b = missing[j]!;
        if (a.unitId && b.unitId && a.unitId !== b.unitId) continue;
        const ax1 = a.x;
        const ay1 = a.y;
        const ax2 = a.x + a.width;
        const ay2 = a.y + a.height;
        const bx1 = b.x;
        const by1 = b.y;
        const bx2 = b.x + b.width;
        const by2 = b.y + b.height;
        const candidates: Array<{ rect: { x: number; y: number; w: number; h: number }; score: number }> = [];
        const ids = new Set([a.id, b.id]);

        if (Math.abs(ax2 - bx1) <= 10 || Math.abs(bx2 - ax1) <= 10) {
          const seamX = Math.abs(ax2 - bx1) <= 10 ? ax2 : bx2;
          const yLo = Math.max(ay1, by1);
          const yHi = Math.min(ay2, by2);
          if (yHi - yLo >= 900) {
            for (const yStart of [yLo, yHi - 900]) {
              const r = { x: Math.round(seamX - 300), y: Math.round(yStart), w: 600, h: 900 };
              candidates.push({ rect: r, score: cornerClearScore(r.x + 300, r.y + 450, ids) });
            }
          }
          if (yHi - yLo >= 600) {
            for (const yStart of [yLo, yHi - 600]) {
              const r = { x: Math.round(seamX - 450), y: Math.round(yStart), w: 900, h: 600 };
              candidates.push({ rect: r, score: cornerClearScore(r.x + 450, r.y + 300, ids) - 50 });
            }
          }
        }
        if (Math.abs(ay2 - by1) <= 10 || Math.abs(by2 - ay1) <= 10) {
          const seamY = Math.abs(ay2 - by1) <= 10 ? ay2 : by2;
          const xLo = Math.max(ax1, bx1);
          const xHi = Math.min(ax2, bx2);
          if (xHi - xLo >= 600) {
            for (const xStart of [xHi - 600, xLo]) {
              const r = { x: Math.round(xStart), y: Math.round(seamY - 450), w: 600, h: 900 };
              candidates.push({ rect: r, score: cornerClearScore(r.x + 300, r.y + 450, ids) });
            }
          }
          if (xHi - xLo >= 900) {
            for (const xStart of [xHi - 900, xLo]) {
              const r = { x: Math.round(xStart), y: Math.round(seamY - 300), w: 900, h: 600 };
              candidates.push({ rect: r, score: cornerClearScore(r.x + 450, r.y + 300, ids) - 50 });
            }
          }
        }

        candidates.sort((c1, c2) => c2.score - c1.score);
        // When reserving a shared chase for TWO adjacent baths with wall reserve,
        // try a 2-slot chase (1200x900 / 900x1200 clear -> 1300x1000 / 1000x1300) first
        // so both bathrooms get their own dedicated vertical stack without spilling
        // into another apartment's shaft or across a lift core.
        if (allowWallReserve) {
          let placedTwoSlot = false;
          for (const c of candidates) {
            const twoRects = c.rect.w === 600
              ? [
                  { x: c.rect.x - 600, y: c.rect.y, w: 1200, h: 900 },
                  { x: c.rect.x, y: c.rect.y, w: 1200, h: 900 },
                  { x: c.rect.x - 300, y: c.rect.y, w: 1200, h: 900 },
                  { x: c.rect.x, y: c.rect.y, w: 600, h: 1800 },
                ]
              : [
                  { x: c.rect.x, y: c.rect.y - 600, w: 900, h: 1200 },
                  { x: c.rect.x, y: c.rect.y, w: 900, h: 1200 },
                  { x: c.rect.x, y: c.rect.y - 300, w: 900, h: 1200 },
                  { x: c.rect.x, y: c.rect.y, w: 1800, h: 600 },
                ];
            for (const tr of twoRects) {
              const next = reserve([a, b], tr, a.unitId && a.unitId === b.unitId ? a.unitId : undefined, true);
              if (next) {
                current = next;
                nextIdx++;
                applied = true;
                placedTwoSlot = true;
                break;
              }
            }
            if (placedTwoSlot) break;
          }
          if (placedTwoSlot) continue;
        }
        // Require wall-reserved (700x1000 / 1000x700) shared chases first so Step 2
        // donor shafts can reserve full clear thickness before any tight 600x900 fallback.
        for (const c of candidates) {
          const next = reserve([a, b], c.rect, a.unitId && a.unitId === b.unitId ? a.unitId : undefined, allowWallReserve);
          if (next) {
            current = next;
            nextIdx++;
            applied = true;
            break;
          }
        }
      }
    }

    // 2. Non-intrusive carve in an adjacent utility / storage / corridor / kitchen / balcony room
    if (!applied) {
      const donorTypes = new Set<string>([
        RoomType.Storage,
        RoomType.Utility,
        RoomType.Corridor,
        RoomType.Kitchen,
        RoomType.Balcony,
        RoomType.Dining,
        RoomType.Living,
        RoomType.Bedroom,
      ]);
      const candidates: Array<{
        donor: Room;
        rect: { x: number; y: number; w: number; h: number };
        score: number;
        unitId?: string;
      }> = [];
      for (const target of missing) {
        const bx1 = target.x;
        const by1 = target.y;
        const bx2 = target.x + target.width;
        const by2 = target.y + target.height;
        for (const donor of current.rooms) {
          if (!donorTypes.has(String(donor.type))) continue;
          if (target.unitId && donor.unitId && donor.unitId !== target.unitId) continue;
          const dx1 = donor.x;
          const dy1 = donor.y;
          const dx2 = donor.x + donor.width;
          const dy2 = donor.y + donor.height;
          const typeBonus =
            donor.type === RoomType.Storage
              ? 1200
              : donor.type === RoomType.Utility
                ? 800
                : donor.type === RoomType.Corridor
                  ? 200
                  : donor.type === RoomType.Balcony
                    ? 100
                    : donor.type === RoomType.Kitchen
                      ? 50
                      : donor.type === RoomType.Dining
                        ? 20
                        : donor.type === RoomType.Living
                          ? 10
                          : 5;
          // The long face of the same chase can host a 600 mm louver
          // between two 150 mm jambs. Prefer that orientation in storage.
          const ventBonus = (span: number) =>
            preferVentilator && donor.type === RoomType.Storage && span >= 900 ? 500 : 0;
          const multiBathBonus = (r: { x: number; y: number; w: number; h: number }) =>
            missing.filter(m => {
              const mx1 = m.x, my1 = m.y, mx2 = m.x + m.width, my2 = m.y + m.height;
              const xOv = Math.min(mx2, r.x + r.w) - Math.max(mx1, r.x);
              const yOv = Math.min(my2, r.y + r.h) - Math.max(my1, r.y);
              return (
                (xOv >= 200 && (Math.abs(r.y + r.h - my1) <= 25 || Math.abs(my2 - r.y) <= 25)) ||
                (yOv >= 200 && (Math.abs(r.x + r.w - mx1) <= 25 || Math.abs(mx2 - r.x) <= 25))
              );
            }).length * 2500;

          if (Math.abs(by2 - dy1) <= 10 || Math.abs(dy2 - by1) <= 10) {
            const adjTop = Math.abs(by2 - dy1) <= 10;
            const xLo = Math.max(bx1, dx1);
            const xHi = Math.min(bx2, dx2);
            if (xHi - xLo >= 300) {
              for (const [w, h] of [[900, 600], [600, 900]] as const) {
                if (donor.height < h || donor.width < w) continue;
                const y = Math.round(adjTop ? dy1 : dy2 - h);
                for (const rawX of [dx1, xLo, Math.round(xHi - w / 2), Math.round(xLo - w / 2), xHi - w, dx2 - w]) {
                  const x = Math.round(Math.max(dx1, Math.min(dx2 - w, rawX)));
                  if (Math.min(bx2, x + w) - Math.max(bx1, x) < 200) continue;
                  const rect = { x, y, w, h };
                  candidates.push({
                    donor,
                    rect,
                    unitId: target.unitId,
                    score:
                      typeBonus + ventBonus(Math.min(bx2, x + w) - Math.max(bx1, x)) +
                      multiBathBonus(rect) +
                      cornerClearScore(x + w / 2, y + h / 2, new Set([donor.id, target.id])),
                  });
                }
              }
            }
          }
          if (Math.abs(bx2 - dx1) <= 10 || Math.abs(dx2 - bx1) <= 10) {
            const adjLeft = Math.abs(bx2 - dx1) <= 10;
            const yLo = Math.max(by1, dy1);
            const yHi = Math.min(by2, dy2);
            if (yHi - yLo >= 300) {
              for (const [w, h] of [[600, 900], [900, 600]] as const) {
                if (donor.width < w || donor.height < h) continue;
                const x = Math.round(adjLeft ? dx1 : dx2 - w);
                for (const rawY of [dy1, yLo, Math.round(yHi - h / 2), Math.round(yLo - h / 2), yHi - h, dy2 - h]) {
                  const y = Math.round(Math.max(dy1, Math.min(dy2 - h, rawY)));
                  if (Math.min(by2, y + h) - Math.max(by1, y) < 200) continue;
                  const rect = { x, y, w, h };
                  candidates.push({
                    donor,
                    rect,
                    unitId: target.unitId,
                    score:
                      typeBonus + ventBonus(Math.min(by2, y + h) - Math.max(by1, y)) +
                      multiBathBonus(rect) +
                      cornerClearScore(x + w / 2, y + h / 2, new Set([donor.id, target.id])),
                  });
                }
              }
            }
          }
        }
      }
      candidates.sort((c1, c2) => c2.score - c1.score);
      // Prefer candidates that can reserve full clear wall thickness (700x1000)
      // before falling back to tight 600x900 ducts whose 50 mm wall offsets
      // shrink the net vertical chase below PLUMB_SHAFT_MIN.
      const tryReserve = (c: (typeof candidates)[number], onlyLarger: boolean) => {
        if (allowWallReserve) {
          const targets = [c.donor];
          const start = (axis: 'x' | 'y', size: 'width' | 'height', span: number) => {
            const lo = Math.min(...targets.map(r => r[axis]));
            const hi = Math.max(...targets.map(r => r[axis] + r[size]));
            return c.rect[axis] === lo ? lo : c.rect[axis] + span === hi ? c.rect[axis] - 100 : c.rect[axis] - 50;
          };
          const larger = { x: start('x', 'width', c.rect.w), y: start('y', 'height', c.rect.h), w: c.rect.w + 100, h: c.rect.h + 100 };
          const res = carveShaftForTargets(current, targets, larger, nextIdx, c.unitId);
          if (res) return res;
          if (onlyLarger) return undefined;
        }
        return carveShaftForTargets(current, [c.donor], c.rect, nextIdx, c.unitId);
      };
      for (const onlyLarger of allowWallReserve ? [true, false] : [false]) {
        for (const c of candidates) {
          const next = tryReserve(c, onlyLarger);
          if (next) {
            current = next;
            nextIdx++;
            applied = true;
            break;
          }
        }
        if (applied) break;
      }
    }

    // 3. Lone ductless bathroom corner shaft (try every missing bathroom in case one is undersized)
    // Reserve full clear wall thickness (700x1000 / 1000x700) first so inward 50 mm
    // shaft wall offsets never shrink the net clear vertical chase below PLUMB_SHAFT_MIN.
    if (!applied) {
      for (const target of missing) {
        const ids = new Set([target.id]);
        const sizes: ReadonlyArray<[number, number]> = allowWallReserve
          ? [[700, 1000], [1000, 700], [600, 900], [900, 600]]
          : [[600, 900], [900, 600]];
        let placed = false;
        for (const [w, h] of sizes) {
          const corners = [
            { x: target.x, y: target.y, w, h },
            { x: target.x + target.width - w, y: target.y, w, h },
            { x: target.x, y: target.y + target.height - h, w, h },
            { x: target.x + target.width - w, y: target.y + target.height - h, w, h },
          ]
            .filter(r => r.x >= target.x - 0.5 && r.y >= target.y - 0.5 && r.x + r.w <= target.x + target.width + 0.5 && r.y + r.h <= target.y + target.height + 0.5)
            .map(r => ({ rect: { x: Math.round(r.x), y: Math.round(r.y), w: r.w, h: r.h }, score: cornerClearScore(r.x + r.w / 2, r.y + r.h / 2, ids) }))
            .sort((c1, c2) => c2.score - c1.score);

          for (const c of corners) {
            const next = reserve([target], c.rect);
            if (next) {
              current = next;
              nextIdx++;
              applied = true;
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
        if (applied) break;
      }
    }

    if (!applied) break;
  }

  widenNarrowShafts();
  return current;
}
