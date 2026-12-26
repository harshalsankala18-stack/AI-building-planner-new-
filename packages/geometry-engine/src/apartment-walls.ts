import { architecturalBoundaryRole, architecturalSpaceRole, WallType, type Room, type Wall, type Polygon, type Point } from '@ai-floor-planner/core';
import { polygonSignedArea, containsPolygon } from './polygon';

/** Millimetres. Numerical coincidence is separate from opening corner clearance. */
export const APARTMENT_GEOMETRY_TOLERANCES = { coincidence: 1, openingHost: 1, openingCorner: 100, areaDelta: 0.001 } as const;
export const ARCHITECTURAL_STANDARDS_PROFILE = {
  provenance: 'PROVISIONAL_HEURISTIC', externalWall: 230, partitionWall: 150,
  separationWall: 230, balconyMinDepth: 1500, balconyMinWidth: 2400,
  balconyMaxUnitRatio: 0.12, fragmentationLimit: 1,
} as const;

/** Room polygons denote wall centreline cells, NOT finished-face carpet polygons.
 * Partition all collinear edges at every endpoint. A shared interval is emitted once.
 * IDs depend on coordinates/owners, not randomness. T/L/X joins share exact endpoints.
 * An inclined edge uses its primitive integer direction and line determinant.
 */
export function generateApartmentWalls(rooms: readonly Room[], floorId: string, _boundary: Polygon, semantic = rooms.some(r => r.architecturalRole !== undefined), guardHeightMm = 1100): Wall[] {
  type Edge = {lo:number; hi:number; room:Room; side:'left'|'right'};
  const endpoints = new Map<string, Map<number, Point>>();
  const groups = new Map<string,Edge[]>();
  for (const room of rooms) {
    const p = room.boundary.points;
    const ccw = polygonSignedArea(room.boundary) > 0;
    for(let i=0;i<p.length;i++) {
      const a=p[i]!, b=p[(i+1)%p.length]!;
      const ax = Math.round(a.x), ay = Math.round(a.y), bx = Math.round(b.x), by = Math.round(b.y);
      const dx = bx - ax, dy = by - ay;
      if (!dx && !dy) continue;
      let key: string, start: number, end: number;
      let startPoint: Point = { x: ax, y: ay }, endPoint: Point = { x: bx, y: by };
      if (Math.abs(b.y - a.y) <= 0.1 && Math.abs(a.y - ay) <= 0.5 && Math.abs(b.y - ay) <= 0.5 && dx) {
        key = `x:${ay}`; start = ax; end = bx; endPoint = { x: bx, y: ay };
      } else if (Math.abs(b.x - a.x) <= 0.1 && Math.abs(a.x - ax) <= 0.5 && Math.abs(b.x - ax) <= 0.5 && dy) {
        key = `y:${ax}`; start = ay; end = by; endPoint = { x: ax, y: by };
      } else {
        // Preserve transformed endpoints: rounding x/y independently rotates an
        // angled partition away from its room and pushes door swings outside it.
        const slope = (b.y - a.y) / (b.x - a.x);
        const intercept = a.y - slope * a.x;
        key = `d:${Math.round(slope * 1e8)}:${Math.round(intercept * 1e4)}`;
        start = Math.round(a.x * 1e6) / 1e6;
        end = Math.round(b.x * 1e6) / 1e6;
        startPoint = { x: a.x, y: a.y };
        endPoint = { x: b.x, y: b.y };
      }
      const points = endpoints.get(key) ?? new Map<number, Point>();
      points.set(start, startPoint);
      points.set(end, endPoint);
      endpoints.set(key, points);
      const side = (end > start) === ccw ? 'left' : 'right';
      const edges = groups.get(key) ?? [];
      edges.push({ lo: Math.min(start, end), hi: Math.max(start, end), room, side });
      groups.set(key, edges);
    }
  }
  const walls:Wall[]=[];
  for(const [key,edges] of [...groups].sort(([a],[b])=>a.localeCompare(b))) {
    const points = endpoints.get(key)!;
    const cuts=[...new Set(edges.flatMap(e=>[e.lo,e.hi]))].sort((a,b)=>a-b);
    for(let i=1;i<cuts.length;i++) {
      const lo=cuts[i-1]!,hi=cuts[i]!;
      const start = points.get(lo)!, end = points.get(hi)!;
      // Rotating shared joints may produce two stations within 0.01 mm.
      if (Math.hypot(end.x-start.x,end.y-start.y)<0.01) continue;
      const owners=edges.filter(e=>e.lo<=lo&&e.hi>=hi);
      if(!owners.length) continue;
      const ids=[...new Set(owners.map(e=>e.room.id))].sort();
      const unitIds=[...new Set(owners.flatMap(e=>e.room.unitId?[e.room.unitId]:[]))].sort();
      const uniqueRooms = [...new Map(owners.map(e => [e.room.id, e.room])).values()];
      const uses=owners.map(e=>e.room.spaceUse);
      const nonVoidOwners = uniqueRooms.filter(r => architecturalSpaceRole(r) !== 'OPEN_TO_SKY_VOID');
      const hasPerimeterRecess = uniqueRooms.some(r => architecturalSpaceRole(r) === 'OPEN_TO_SKY_VOID' && r.tags?.includes('recess:perimeter'));
      const external = ids.length === 1 || (nonVoidOwners.length === 1 && hasPerimeterRecess);
      const isUnitSeparation = unitIds.length > 1;
      // A wall onto an explicit open-to-sky void is a shaft wall, like one onto
      // a service duct: it can carry a bathroom ventilator. Exterior building
      // shape recesses (`recess:perimeter`) behave as exterior facade boundaries.
      const isInternalShaftRoom = (r: Room) => !r.tags?.includes('recess:perimeter') && (r.spaceUse === 'SERVICE' || r.spaceUse === 'VOID' || architecturalSpaceRole(r) === 'OPEN_TO_SKY_VOID' || architecturalSpaceRole(r) === 'SERVICE_SHAFT');
      const ventilates = owners.some(e => isInternalShaftRoom(e.room));
      const effectiveUses = hasPerimeterRecess ? nonVoidOwners.map(r => r.spaceUse) : uses;
      const use:NonNullable<Wall['wallUse']> = isUnitSeparation ? 'UNIT_SEPARATION' : ventilates ? 'SHAFT' : effectiveUses.includes('OUTDOOR') ? 'BALCONY' : effectiveUses.includes('CORE') ? 'CORE' : effectiveUses.includes('COMMON')&&unitIds.length ? 'COMMON_CORRIDOR' : external ? 'EXTERNAL' : 'INTERNAL_PARTITION';
      // A dwelling's private passage can face a recessed court. Its weather
      // edge stays enclosed even though common circulation may be open.
      const privatePassage = external && uniqueRooms.some(r=>r.type==='corridor' && r.unitId && r.spaceUse==='UNIT');
      const boundaryRole = semantic ? privatePassage ? 'FULL_HEIGHT_WALL' : architecturalBoundaryRole(uniqueRooms, external) : undefined;
      const thickness =
        use === 'EXTERNAL' || use === 'UNIT_SEPARATION' ? 230 :
        use === 'COMMON_CORRIDOR' || use === 'CORE' ? 150 :
        use === 'SHAFT' ? 100 :
        use === 'BALCONY' ? (external ? 230 : 115) :
        115;
      walls.push({id:`${floorId}::apt-wall:${key}:${lo}:${hi}`,floorId,startPoint:points.get(lo)!,endPoint:points.get(hi)!,thickness,type:external?WallType.External:WallType.Internal,roomIds:ids,unitIds,wallUse: boundaryRole === 'PARAPET' ? 'PARAPET' : use, boundaryRole, ...(boundaryRole === 'OPEN_BOUNDARY' ? { heightMm: 0 } : boundaryRole === 'PARAPET' ? { heightMm: guardHeightMm } : {}), leftRoomId:owners.find(o=>o.side==='left')?.room.id,rightRoomId:owners.find(o=>o.side==='right')?.room.id,hasOpening:false,loadBearing:false,provenance:'PROVISIONAL_HEURISTIC'});
    }
  }
  return walls;
}

export function openingFitsApartmentWall(wall: Wall, position: { x: number; y: number }, width: number): boolean {
  const dx = wall.endPoint.x - wall.startPoint.x, dy = wall.endPoint.y - wall.startPoint.y;
  const length = Math.hypot(dx, dy);
  if (!length || width <= 0) return false;
  const x = position.x - wall.startPoint.x, y = position.y - wall.startPoint.y;
  const along = (x * dx + y * dy) / length;
  return Math.abs(x * dy - y * dx) / length <= 25
    && along - width / 2 >= 100 - 1e-6 && along + width / 2 <= length - 100 + 1e-6;
}

/** Exterior of an orthogonal, connected partition, retaining actual recesses.
 * A bounding rectangle is not a measured built floor plate. Multiple rings
 * (holes/disconnected components) require an explicit void model, so reject them.
 */
export function apartmentFloorOutline(walls:readonly Wall[]):Polygon {
  return apartmentFloorRegions(walls).boundary;
}

export function apartmentFloorRegions(walls:readonly Wall[]):{boundary:Polygon;voids:Polygon[]} {
  const edges=walls.filter(w=>w.roomIds.length===1).map(w=>({a:w.leftRoomId?w.startPoint:w.endPoint,b:w.leftRoomId?w.endPoint:w.startPoint}));
  if(!edges.length)throw new Error('WALL_TOPOLOGY_INVALID: missing exterior');
  const remaining=[...edges];const rings:Polygon[]=[];
  const equal=(a:{x:number;y:number},b:{x:number;y:number})=>a.x===b.x&&a.y===b.y;
  while(remaining.length) {
  const first=remaining.shift()!;const points=[first.a];let next=first.b;
  while(!equal(next,points[0]!)) {
    points.push(next);const i=remaining.findIndex(e=>equal(e.a,next));
    if(i<0)throw new Error('WALL_TOPOLOGY_INVALID: open exterior ring');
    next=remaining.splice(i,1)[0]!.b;
    if(points.length>edges.length)throw new Error('WALL_TOPOLOGY_INVALID: cyclic exterior');
  }
  rings.push({points});
  }
  rings.sort((a,b)=>Math.abs(polygonSignedArea(b))-Math.abs(polygonSignedArea(a)));
  const boundary=rings[0]!;const voids=rings.slice(1);
  if(voids.some(p=>!containsPolygon(boundary,p)))throw new Error('WALL_TOPOLOGY_INVALID: disconnected floor components');
  return {boundary,voids};
}
