import {
  createRoom,
  RoomType,
  WallType,
  type Floor,
  type Point,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import {
  containsPolygon,
  polygonArea,
  polygonBoundingBox,
  isValidPolygon,
  polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';

/** Recess both sides of a genuine party wall. The two notches form a single
 * 2.0 m wide court up to 2.4 m long, independent of a building's primary courtyard or setbacks. */
export function insertInterflatCourt(floor: Floor): Floor {
  const unitCount = floor.apartmentUnits?.length ?? 0;
  let next = floor;
  for (let i = 0; i < unitCount; i++) {
    const updated = carveCourt(next);
    if (updated === next) break;
    next = updated;
  }
  return next;
}

function carveCourt(floor: Floor): Floor {
  const byId = new Map(floor.rooms.map((r) => [r.id, r]));
  const courts = floor.rooms.filter(
    (r) => r.openToSky && r.tags.includes('shaft:interflat'),
  );
  const courtIds = new Set(courts.map((r) => r.id));
  const served = new Set(
    floor.walls
      .filter((w) => w.roomIds.some((id) => courtIds.has(id)))
      .flatMap((w) => w.roomIds.map((id) => byId.get(id)))
      .filter((r) => r?.type === RoomType.Living)
      .map((r) => r!.id),
  );
  const areaUsed = courts.reduce((sum, r) => sum + polygonArea(r.boundary), 0);
  const availableArea = polygonArea(floor.boundary) * 0.09 - areaUsed;
  const hosts = floor.walls.filter(
    (w) =>
      w.unitIds?.length === 2 &&
      w.roomIds.length === 2 &&
      (!courts.length ||
        w.roomIds.some(
          (id) => !served.has(id) && byId.get(id)?.type === RoomType.Living,
        )),
  );
  const priority = (r: Room) =>
    r.type === RoomType.Living && !served.has(r.id)
      ? 8
      : r.type === RoomType.Kitchen
        ? 3
        : r.type === RoomType.Bedroom
          ? 2
          : 0;
  const score = (w: Wall) =>
    w.roomIds.reduce((n, id) => n + priority(byId.get(id)!), 0);
  for (const snapped of hosts.sort((a, b) => score(b) - score(a))) {
    // Walls snap their endpoints to millimetres. Cut the notch in the
    // owner's original coordinate frame so oblique parties conserve area.
    const owner=byId.get(snapped.roomIds[0]!);
    const points=owner?.boundary.points??[];
    const length=Math.hypot(snapped.endPoint.x-snapped.startPoint.x,snapped.endPoint.y-snapped.startPoint.y);
    if(length<1)continue;
    let host=snapped;
    for(const [i,p] of points.entries()){
      const q=points[(i+1)%points.length]!,run=Math.hypot(q.x-p.x,q.y-p.y);
      if(run<length-2)continue;
      const ux=(q.x-p.x)/run,uy=(q.y-p.y)/run;
      const t=(v:Point)=>(v.x-p.x)*ux+(v.y-p.y)*uy;
      const normal=(v:Point)=>Math.abs((v.x-p.x)*uy-(v.y-p.y)*ux);
      if([snapped.startPoint,snapped.endPoint].every(v=>t(v)>=-1 && t(v)<=run+1 && normal(v)<1)){
        const project=(v:Point)=>({x:p.x+t(v)*ux,y:p.y+t(v)*uy});
        host={...snapped,startPoint:project(snapped.startPoint),endPoint:project(snapped.endPoint)};
        break;
      }
    }
    const dx = host.endPoint.x - host.startPoint.x,
      dy = host.endPoint.y - host.startPoint.y;
    const len = Math.hypot(dx, dy);
    const halfLength = Math.floor(
      Math.min(1200, (len - 300) / 2, availableArea / 4000),
    );
    if (halfLength < 900) continue;
    const ux = dx / len,
      uy = dy / len;
    const at = (along: number, depth: number): Point => ({
      x: host.startPoint.x + ux * along - uy * depth,
      y: host.startPoint.y + uy * along + ux * depth,
    });
    const project = (p: Point) =>
      (p.x - host.startPoint.x) * ux + (p.y - host.startPoint.y) * uy;
    const side = (p: Point) =>
      (p.y - host.startPoint.y) * ux - (p.x - host.startPoint.x) * uy;
    const edgeInset = halfLength + 150;
    const stations = [len / 2, edgeInset, len - edgeInset];
    for (let s = edgeInset + 400; s < len - edgeInset; s += 400)
      stations.push(s);
    for (const center of new Set(stations)) {
      const start = center - halfLength,
        end = center + halfLength;
      const courtBoundary = {
        points: [
          at(start, -1000),
          at(end, -1000),
          at(end, 1000),
          at(start, 1000),
        ],
      };
      const openings = [...floor.doors, ...floor.windows];
      if (
        openings.some(
          (o) =>
            Math.abs(project(o.position) - center) <
              halfLength + o.width / 2 + 150 &&
            Math.abs(side(o.position)) < 1150,
        )
      )
        continue;
      const id = host.floorId + '::interflat-ots-' + (courts.length + 1);
      const rooms: Room[] = [],
        walls: Wall[] = [];
      for (const roomId of host.roomIds) {
        const r = byId.get(roomId)!;
        if (
          !r.unitId ||
          r.spaceUse !== 'UNIT' ||
          polygonArea(r.boundary) < 12000000
        )
          break;
        const pts = r.boundary.points;
        const i = pts.findIndex((p, i) => {
          const q = pts[(i + 1) % pts.length]!;
          return (
            Math.abs(side(p)) < 1 &&
            Math.abs(side(q)) < 1 &&
            Math.min(project(p), project(q)) <= start &&
            Math.max(project(p), project(q)) >= end
          );
        });
        if (i < 0) break;
        const forward = project(pts[(i + 1) % pts.length]!) > project(pts[i]!);
        const depth =
          (polygonSignedArea(r.boundary) > 0 ? 1 : -1) *
          (forward ? 1000 : -1000);
        const a = forward ? start : end,
          b = forward ? end : start;
        const notch = [at(a, 0), at(a, depth), at(b, depth), at(b, 0)];
        if (!containsPolygon(r.boundary, { points: notch })) break;
        const boundary = {
          points: [...pts.slice(0, i + 1), ...notch, ...pts.slice(i + 1)],
        };
        const area = polygonArea(boundary);
        if (
          !isValidPolygon(boundary) ||
          Math.abs(area + 2000 * halfLength - polygonArea(r.boundary)) > 1
        )
          break;
        rooms.push({ ...r, boundary, ...polygonBoundingBox(boundary), area });
        for (let j = 0; j < 3; j++)
          walls.push({
            ...host,
            id: id + '-' + rooms.length + '-' + j,
            startPoint: notch[j]!,
            endPoint: notch[j + 1]!,
            wallUse: 'SHAFT',
            type: WallType.Internal,
            boundaryRole: 'FULL_HEIGHT_WALL',
            thickness: 115,
            roomIds: [id, r.id],
            unitIds: [r.unitId],
            leftRoomId: polygonSignedArea(r.boundary) > 0 ? r.id : id,
            rightRoomId: polygonSignedArea(r.boundary) > 0 ? id : r.id,
            hasOpening: false,
          });
      }
      if (rooms.length !== 2) continue;
      const bounds = polygonBoundingBox(courtBoundary);
      const court: Room = {
        ...createRoom({
          floorId: floor.id,
          type: RoomType.OTS,
          name: 'Inter-flat ventilation court',
          ...bounds,
        }),
        id,
        area: polygonArea(courtBoundary),
        boundary: courtBoundary,
        openToSky: true,
        spaceUse: 'VOID',
        architecturalRole: 'OPEN_TO_SKY_VOID',
        tags: ['shaft:ots', 'shaft:interflat'],
      };
      return {
        ...floor,
        rooms: [
          ...floor.rooms.map(
            (r) => rooms.find((updated) => updated.id === r.id) ?? r,
          ),
          court,
        ],
        doors: floor.doors.map((d) =>
          d.wallId === host.id && project(d.position) > end
            ? { ...d, wallId: host.id + '-after-court' }
            : d,
        ),
        windows: floor.windows.map((w) =>
          w.wallId === host.id && project(w.position) > end
            ? { ...w, wallId: host.id + '-after-court' }
            : w,
        ),
        walls: floor.walls.flatMap((w) =>
          w.id === host.id
            ? [
                { ...w, endPoint: at(start, 0) },
                { ...w, id: w.id + '-after-court', startPoint: at(end, 0) },
                ...walls,
              ]
            : [w],
        ),
      };
    }
  }
  return floor;
}
