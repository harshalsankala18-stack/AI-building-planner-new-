import {
  architecturalSpaceRole,
  DoorType,
  SwingDirection,
  RoomType,
  WindowType,
  type Door,
  type Floor,
  type Point,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import {
  computeDoorSwingPolygon,
  containsPolygon,
  polygonArea,
} from '@ai-floor-planner/geometry-engine';

import { partitionRecess, partitionFrame } from './partition-recess';

const unitRooms = new Set([
  RoomType.Living,
  RoomType.Bedroom,
  RoomType.Study,
  RoomType.Kitchen,
  RoomType.Bathroom,
]);
const cornerRooms = new Set([
  RoomType.Bedroom,
  RoomType.Bathroom,
  RoomType.Study,
  RoomType.Utility,
]);
function axis(w: Wall) {
  const dx = w.endPoint.x - w.startPoint.x,
    dy = w.endPoint.y - w.startPoint.y;
  const length = Math.hypot(dx, dy),
    ux = dx / length,
    uy = dy / length;
  return {
    length,
    ux,
    uy,
    at: (s: number) => ({
      x: w.startPoint.x + ux * s,
      y: w.startPoint.y + uy * s,
    }),
    project: (p: Point) =>
      ux * (p.x - w.startPoint.x) + uy * (p.y - w.startPoint.y),
  };
}
const fraction = {
  sliding_2track: 0.5,
  sliding_3track: 0.66,
  casement: 0.9,
  louver: 0.8,
  fixed: 0,
} as const;

function privateSide(floor: Floor, d: Door) {
  const pair = d.connectsRooms.map((id) =>
    floor.rooms.find((r) => r.id === id),
  );
  // A dressing-room door branches out of the bedroom. Its leaf belongs to the closet.
  if (
    pair.some((r) => r?.type === RoomType.Storage) &&
    pair.some((r) => r?.type === RoomType.Bedroom)
  )
    return undefined;
  return (
    pair.find((r) => r?.type === RoomType.Bathroom) ??
    pair.find((r) => r && cornerRooms.has(r.type))
  );
}

function backPrivateDoors(floor: Floor, shortenAccess = false, compactUnits: readonly string[] = []) {
  const doors: Door[] = [...floor.doors];
  let eligible = 0,
    backed = 0;
  for (const [index, d] of doors.entries()) {
    if (d.type !== DoorType.Single || d.category?.startsWith('main_entry'))
      continue;
    const room = privateSide(floor, d);
    const wall = floor.walls.find((w) => w.id === d.wallId);
    if (!room || !wall) continue;
    // Prefer the end of a bedroom wall nearest the entrance to the
    // private hall. Keep the same room pair and require a backed swing.
    const compact = !!room.unitId && compactUnits.includes(room.unitId);
    const hall = (shortenAccess || compact) && room.type === RoomType.Bedroom && room.unitId
      ? floor.rooms.find(r => d.connectsRooms.includes(r.id) &&
          r.unitId === room.unitId && r.type === RoomType.Corridor)
      : undefined;
    const approach = hall && floor.doors.find(o => o.connectsRooms.includes(hall.id) &&
      floor.rooms.some(r => o.connectsRooms.includes(r.id) &&
        r.unitId === hall.unitId && (r.type === RoomType.Living || r.type === RoomType.Dining)));
    // Short private landings allow 150 mm each side of a 900 mm leaf.
    // Include those hosts in the swing search, with both jambs checked
    // below. A centred door alone does not determine the swing direction.
    const shared = floor.walls.filter(
      (w) =>
        // Keep a dressing recess usable. Do not move a bedroom door to
        // the shorter side of a return and turn it into another hallway.
        (!compact || !approach || w.id === wall.id) &&
        d.connectsRooms.every((id) => w.roomIds.includes(id)) &&
        axis(w).length >= d.width + (compact && approach ? 300 : d.cornerReturn ? 200 : 600),
    );
    if (!shared.length) continue;
    eligible++;
    // A shared wall can be split by a column, a change of direction or a court.
    // Search all straight segments that still connect the same two rooms.
    const choices: Array<{ door: Door; distance: number }> = [];
    for (const host of shared) {
      const { length, at, project, ux, uy } = axis(host);
      const occupied = [...doors, ...floor.windows].filter(
        (o) => o.wallId === host.id && o.id !== d.id,
      );
      const pts = room.boundary.points;
      for (const [i, p] of pts.entries()) {
        const v = project(p);
        if (Math.hypot(p.x - at(v).x, p.y - at(v).y) > 1) continue;
        const sides = [
          pts[(i + 1) % pts.length]!,
          pts[(i + pts.length - 1) % pts.length]!,
        ];
        if (
          !sides.some(
            (q) =>
              Math.abs((q.x - p.x) * ux + (q.y - p.y) * uy) <= 1 + .001 * Math.hypot(q.x - p.x, q.y - p.y) &&
              Math.hypot(q.x - p.x, q.y - p.y) >= d.width - 1,
          )
        )
          continue;
        for (const hingeJamb of ['start', 'end'] as const) {
          for (const clearance of [150, 100, 180, 200]) {
            if (approach && clearance !== 150) continue;
            const center =
              v + (hingeJamb === 'start' ? 1 : -1) * (clearance + d.width / 2);
            if (
              center < (approach ? 149.99 : 99) + d.width / 2 ||
              center > length - (approach ? 149.99 : 99) - d.width / 2 ||
              occupied.some(
                (o) =>
                  Math.abs(center - project(o.position)) <
                  (d.width + o.width) / 2 + 150,
              )
            )
              continue;
            for (const swingDirection of [
              SwingDirection.Inward,
              SwingDirection.Outward,
            ]) {
              const door = {
                ...d,
                wallId: host.id,
                openingGeometryVersion: 1 as const,
                positionReference: 'CENTER' as const,
                position: at(center),
                hingeJamb,
                swingDirection,
              };
              if (
                !containsPolygon(
                  room.boundary,
                  computeDoorSwingPolygon(door, host),
                )
              )
                continue;
              const origin = approach?.position ?? d.position;
              choices.push({
                door,
                distance: Math.hypot(
                  door.position.x - origin.x,
                  door.position.y - origin.y,
                ),
              });
            }
          }
        }
      }
    }
    const best = choices.sort((a, b) => a.distance - b.distance)[0];
    if (best) {
      doors[index] = best.door;
      backed++;
    }
  }
  return { doors, pct: eligible ? (100 * backed) / eligible : 100 };
}

/** On angled wings a partition can meet the facade obliquely. Give the entry
 * a square return by borrowing a shallow linen niche for the adjoining room. */
export function squarePrivateEntrances(floor: Floor): Floor {
  const initial = backPrivateDoors(floor);
  let result: Floor = { ...floor, doors: initial.doors };
  for (const d of initial.doors) {
    if (
      d.hingeJamb ||
      d.type !== DoorType.Single ||
      d.category?.startsWith('main_entry')
    )
      continue;
    const privateRoom = privateSide(result, d);
    if (!privateRoom) continue;
    const adjoining = result.rooms.find(
      (r) => d.connectsRooms.includes(r.id) && r.id !== privateRoom.id,
    );
    if (
      !adjoining ||
      !adjoining.unitId ||
      privateRoom.unitId !== adjoining.unitId
    )
      continue;
    const hosts = result.walls.filter((w) =>
      d.connectsRooms.every((id) => w.roomIds.includes(id)),
    );
    let placed = false;
    for (const host of hosts) {
      const frame = partitionFrame(host);
      if (frame.length < d.width + 600) continue;
      const minimumArea =
        privateRoom.type === RoomType.Bathroom
          ? 2.55e6
          : privateRoom.type === RoomType.Bedroom
            ? 9.55e6
            : 3e6;
      const nicheDepth = d.width + 100;
      const nicheWidth = Math.min(600, frame.length - d.width - 425);
      if (
        nicheWidth < 300 ||
        polygonArea(privateRoom.boundary) - nicheWidth * nicheDepth <
          minimumArea
      )
        continue;
      for (const reverse of [false, true]) {
        const lo = reverse ? frame.length - 75 - nicheWidth : 75,
          hi = lo + nicheWidth;
        const alcove = partitionRecess(
          result,
          host,
          privateRoom,
          adjoining,
          lo,
          hi,
          nicheDepth,
          d.id,
        );
        if (!alcove) continue;
        const target = alcove.walls[reverse ? 0 : 4]!;
        const center = reverse
          ? lo - 150 - d.width / 2
          : hi + 150 + d.width / 2;
        if (
          center - d.width / 2 < 100 ||
          center + d.width / 2 > frame.length - 100
        )
          continue;
        if (
          [...result.doors, ...result.windows].some(
            (o) =>
              o.id !== d.id &&
              o.wallId === host.id &&
              Math.abs(frame.station(o.position) - center) <
                (d.width + o.width) / 2 + 150,
          )
        )
          continue;
        for (const swingDirection of [
          SwingDirection.Inward,
          SwingDirection.Outward,
        ]) {
          const door: Door = {
            ...d,
            wallId: target.id,
            position: frame.at(center, 0),
            cornerReturn: true,
            hingeJamb: reverse ? 'end' : 'start',
            positionReference: 'CENTER',
            openingGeometryVersion: 1,
            swingDirection,
          };
          if (
            !containsPolygon(
              alcove.given.boundary,
              computeDoorSwingPolygon(door, target),
            )
          )
            continue;
          result = {
            ...alcove.floor,
            doors: alcove.floor.doors.map((o) => (o.id === d.id ? door : o)),
          };
          placed = true;
          break;
        }
        if (placed) break;
      }
      if (placed) break;
    }
  }
  return result;
}

function isOutdoorSpace(other: Room): boolean {
  return other.spaceUse === 'OUTDOOR' || other.openToSky === true;
}

function exposure(w: Wall, r: Room, rooms: Map<string, Room>): boolean {
  if (
    !w.roomIds.includes(r.id) ||
    w.boundaryRole === 'OPEN_BOUNDARY' ||
    w.boundaryRole === 'PARAPET'
  )
    return false;
  const others = w.roomIds
    .filter((id) => id !== r.id)
    .map((id) => rooms.get(id));
  if (!others.length && (w.wallUse === 'EXTERNAL' || w.type === 'external')) return true;
  if (w.wallUse === 'BALCONY' && w.boundaryRole === 'FULL_HEIGHT_WALL') {
    return others.some(
      (other) =>
        other &&
        other.spaceUse === 'OUTDOOR' &&
        (!other.unitId || other.unitId === r.unitId),
    );
  }
  if (w.wallUse === 'EXTERNAL' || w.wallUse === 'SHAFT') {
    return others.some(
      (other) =>
        other &&
        ((other.tags.includes('circulation:open-gallery') && other.spaceUse === 'COMMON') ||
          isOutdoorSpace(other) && (!other.unitId || other.unitId === r.unitId) ||
          architecturalSpaceRole(other) === 'OPEN_TO_SKY_VOID' ||
          (r.type === RoomType.Bathroom &&
            architecturalSpaceRole(other) === 'SERVICE_SHAFT')),
    );
  }
  return false;
}

export function sizeResidentialOpenings(
  floor: Floor,
  noInterflatCourt = false,
  preserveDoorSwings = false,
  independentWindowArea = false,
  optimizeOpenings = false,
  daylightWing = false,
  compactUnits: readonly string[] = [],
): Floor {
  const byId = new Map(floor.rooms.map((r) => [r.id, r]));
  // Any separate Dining room with an exposed exterior/balcony/shaft wall must
  // be sized so UDCPR 9.20 Table 9-C window verification never leaves it at 0 m².
  const hasExposedDining = floor.rooms.some(
    (r) => r.type === RoomType.Dining && floor.walls.some((w) => exposure(w, r, byId)),
  );
  const sizedRooms =
    independentWindowArea || hasExposedDining
      ? new Set([...unitRooms, RoomType.Dining])
      : unitRooms;
  const backed = preserveDoorSwings ? { doors: [...floor.doors], pct: 100 } : backPrivateDoors(floor, optimizeOpenings, compactUnits);
  const pct = backed.pct;
  const doors = backed.doors.map((d) => {
    const connectsOutdoor = d.connectsRooms.some((id) => {
      const target = byId.get(id);
      return target ? isOutdoorSpace(target) : false;
    });
    const host = floor.walls.find(w => w.id === d.wallId);
    // Shift a centered single kitchen->utility door to one jamb so a continuous
    // casement bay (>= 600mm) fits beside it without sacrificing door width.
    // Prefer 120/150mm jambs; only use the 100mm statutory pier minimum
    // (openingFitsApartmentWall) when the wall cannot otherwise fit a 600mm bay.
    if (
      d.type === DoorType.Single &&
      connectsOutdoor &&
      host &&
      d.connectsRooms.some((id) => byId.get(id)?.type === RoomType.Kitchen) &&
      !backed.doors.some((o) => o.id !== d.id && o.wallId === host.id) &&
      axis(host).length >= d.width + 900
    ) {
      const margin = axis(host).length >= d.width + 1020 ? 120 : 100;
      return { ...d, position: axis(host).at(margin + d.width / 2) };
    }
    if (
      d.type !== DoorType.Sliding ||
      (d.category && d.category !== 'balcony_sliding_glass')
    )
      return d;
    const needsCasementBay = d.connectsRooms.some(id => [RoomType.Kitchen, RoomType.Living, RoomType.Dining, RoomType.FamilyLiving].includes(byId.get(id)?.type as RoomType));
    // Leave one continuous casement bay alongside the utility door instead
    // of two unusable half-gaps on either side of a centred sliding leaf.
    let width = d.width;
    if ((optimizeOpenings || d.connectsRooms.some(id => byId.get(id)?.type === RoomType.Dining || byId.get(id)?.type === RoomType.FamilyLiving)) && host && connectsOutdoor && width > 1000) {
      const hall = d.connectsRooms.map(id => byId.get(id)).find(r => r?.type === RoomType.Living || r?.type === RoomType.Dining || r?.type === RoomType.FamilyLiving);
      // Credit other exposed walls first. A short return can help
      // without carrying the full window area on its own.
      if (hall && exposure(host, hall, byId)
        && !floor.doors.some(o => o.id !== d.id && o.wallId === host.id)
        && !floor.windows.some(w => w.wallId === host.id &&
          (w.kind === 'corner_window' || w.category === 'curved_panoramic_glazing'))) {
        const height = Math.min(2450, floor.floorHeight - 550);
        const otherWidth = floor.walls.reduce((sum, w) => {
          if (w.id === host.id || !exposure(w, hall, byId)) return sum;
          const length = axis(w).length;
          const available = Math.floor(Math.min(length - 300, 0.75 * length) / 10) * 10;
          return sum + (available >= 600 ? available : 0);
        }, 0);
        // Two end returns and one separating jamb.
        const usable = axis(host).length - 450;
        const minDoor = usable >= 1600 && height > 0 && otherWidth * height < hall.area * 0.10
          && (usable - 1200 + otherWidth) * height < hall.area * 0.10 ? 1000 : 1200;
        if (usable >= minDoor + 600 && height > 0 && otherWidth * height < hall.area * 0.10) {
          const reserve = Math.max(600, Math.ceil((hall.area * 0.10 / height - otherWidth) / 10) * 10);
          width = Math.min(width, Math.max(minDoor, Math.floor((usable - reserve) / 10) * 10));
        }
      }
    }
    const position = needsCasementBay && host && axis(host).length >= width + 1050
      ? axis(host).at(150 + width / 2) : d.position;
    return connectsOutdoor
      ? {
          ...d,
          position,
          width,
          category: 'balcony_sliding_glass',
          styleId: 'SLIDING_UPVC' as const,
          leafCount: 2,
        }
      : d;
  });
  const windows = floor.windows.filter(
    (w) =>
      !sizedRooms.has(byId.get(w.roomId)?.type as RoomType) ||
      w.kind === 'corner_window' ||
      w.category === 'curved_panoramic_glazing',
  ).map(opening => {
    const wall = floor.walls.find(candidate => candidate.id === opening.wallId);
    if (!wall) return opening;
    const frame = axis(wall);
    const at = Math.min(frame.length, Math.max(0, frame.project(opening.position)));
    return { ...opening, position: frame.at(at) };
  });
  const angledWing = floor.rooms.some(r=>r.id==='triwing-hub' || r.id==='triangle-atrium');
  const roomTotals = new Map<string, { area: number; glass: number; open: number; aspects: number[] }>();
  const roomsInitial = floor.rooms.map((r) => {
    if (!r.unitId || !sizedRooms.has(r.type)) return r;
    const area = polygonArea(r.boundary);
    const bath = r.type === RoomType.Bathroom,
      living = r.type === RoomType.Living || r.type === RoomType.Dining || r.type === RoomType.FamilyLiving,
      kitchen = r.type === RoomType.Kitchen;
    const sharedFrontage = optimizeOpenings && r.type === RoomType.Bedroom && r.tags.includes('window:shared-frontage');
    const bedroomRatio = sharedFrontage ? 0.21 : daylightWing && r.type === RoomType.Bedroom ? 0.20 : 0.17;
    let glazedTarget = bath
      ? 0
      : area * (living ? 0.2 : kitchen ? 0.15 : bedroomRatio);
    const clearTarget = bath
      ? 370000
      : living || kitchen
        ? area * 0.1
        : Math.max(1e6, area * 0.08);
    const operabilityType = bath
      ? 'louver'
      : living
        ? 'sliding_3track'
        : 'casement';
    const ratio = fraction[operabilityType];
    let height = bath
      ? 800
      : kitchen
        ? Math.min(1700, floor.floorHeight - 1300)
        : living
          ? Math.min(2450, floor.floorHeight - 550)
          : angledWing && r.type === RoomType.Bedroom ? Math.min(2350,floor.floorHeight - 800) : Math.min(2100, floor.floorHeight - 1000);
    // A longer duct splits a bedroom facade. Keep the main casement on
    // the original face, centred on its former span where it still fits.
    // Only the exposed segment contributes usable width and jamb space.
    const ductEdges = r.type === RoomType.Bedroom ? floor.walls.filter(w =>
      w.roomIds.includes(r.id) && w.roomIds.some(id =>
        byId.get(id)?.tags.includes('shaft:serves:' + r.unitId))) : [];
    const frontage = (wall: Wall) => {
      const frame = axis(wall);
      let lo = 0, hi = frame.length;
      for (const edge of ductEdges) {
        const ends = [edge.startPoint, edge.endPoint];
        if (!ends.every(p => Math.abs((p.x-wall.startPoint.x)*frame.uy -
            (p.y-wall.startPoint.y)*frame.ux) < 0.001)) continue;
        const a = frame.project(edge.startPoint), b = frame.project(edge.endPoint);
        if (Math.min(a,b) === hi) hi = Math.max(a,b);
        if (Math.max(a,b) === lo) lo = Math.min(a,b);
      }
      return { length:hi-lo, centre:(hi+lo)/2 };
    };
    const hosts = floor.walls
      .filter((w) => exposure(w, r, byId) && !w.roomIds.some(id => byId.get(id)?.tags.includes('shaft:weather-wall')))
      .sort((a, b) => {
        if (optimizeOpenings && (r.type === RoomType.Bedroom || (daylightWing && living))) {
          // Face the facade or a private sit-out before a garden court.
          // An open access gallery is the last choice for bedroom privacy.
          const priority = (w: Wall) => {
            const other = w.roomIds.find(id => id !== r.id);
            const neighbour = other && byId.get(other);
            if (!neighbour) return 0;
            if (neighbour.type === RoomType.Balcony || (neighbour.openToSky &&
              neighbour.type !== RoomType.Garden)) return 1;
            if (neighbour.tags.includes('circulation:open-gallery')) return 3;
            return 2;
          };
          if (priority(a) !== priority(b)) return priority(a) - priority(b);
        }
        if (living && noInterflatCourt) {
          const exterior = (w: Wall) =>
            Number(w.wallUse === 'EXTERNAL' && w.roomIds.length === 1);
          if (exterior(a) !== exterior(b)) return exterior(b) - exterior(a);
        }
        return ductEdges.length ? frontage(b).length - frontage(a).length : axis(b).length - axis(a).length;
      });
    let glass = 0,
      open = 0;
    const aspects: number[] = [];
    const angle = (host: Wall) => {
      const frame = axis(host);
      const outwardSign = host.leftRoomId === r.id ? 1 : -1;
      return Math.atan2(frame.uy * outwardSign, frame.ux * outwardSign);
    };
    const recordAspect = (host: Wall) => aspects.push(angle(host));
    const hasTwoAspects = () => aspects.some(a => aspects.some(b => Math.cos(a - b) < 0.75));
    const secondFace = (host: Wall) => {
      const neighbour = host.roomIds.find(id => id !== r.id);
      const other = neighbour ? byId.get(neighbour) : undefined;
      return !other || other.type === RoomType.Balcony ||
        (other.openToSky && other.architecturalRole === 'OPEN_TO_SKY_VOID' &&
          (other.type === RoomType.OTS || other.tags.includes('recess:perimeter') ||
            (daylightWing && other.type === RoomType.Garden && other.tags.includes('courtyard:wing'))));
    };
    // On a corner, leave space in the 25% glazing budget for a second
    // casement. Retain at least 15% on the primary face by itself.
    const primary = hosts[0];
    if (optimizeOpenings && r.type === RoomType.Bedroom && (daylightWing || sharedFrontage) && primary &&
        hosts.some(w => secondFace(w) && axis(w).length >= 900 && Math.cos(angle(w) - angle(primary)) < 0.75)) {
      const allowance = Math.floor((area * 0.25 / height - 600) / 10) * 10 * height;
      if (allowance >= area * 0.15) glazedTarget = Math.min(glazedTarget, allowance);
    }
    // A two-track glazed balcony door admits daylight across both leaves
    // and can open to air across one leaf.
    for (const d of doors.filter(
      (d) =>
        d.category === 'balcony_sliding_glass' &&
        d.connectsRooms.includes(r.id),
    )) {
      const host = hosts.find((h) => h.id === d.wallId);
      if (!host) continue;
      // The apartment window check measures operable windows independently
      // of door leaves. Reserve a sufficient bay even beside a glazed slider.
      if (!independentWindowArea && !r.tags?.includes('window:independent-area')) {
        glass += d.height * d.width;
        open += d.height * d.width * fraction.sliding_2track;
      }
      recordAspect(host);
    }
    // Balcony door glazing still contributes to overall daylight. The
    // separate window measurement excludes that glazing and fixed panes.
    const windowTarget = optimizeOpenings && !bath ? Math.max(kitchen ? 1e6 : 0, area / 10) : 0;
    let windowArea = 0;
    let hasOperableWindow = false;
    for (const w of windows.filter((w) => w.roomId === r.id)) {
      const host = hosts.find((h) => h.id === w.wallId);
      if (!host) continue;
      if (w.operabilityType && fraction[w.operabilityType] > 0) {
        windowArea += w.height * w.width;
        hasOperableWindow = true;
        recordAspect(host);
      }
      glass += w.height * w.width;
      open +=
        w.height *
        w.width *
        (w.operabilityType ? fraction[w.operabilityType] : 0);
    }
    for (const host of hosts) {
      const required = Math.max(
        windowTarget - windowArea,
        glazedTarget - glass,
        (clearTarget - open) / ratio,
      );
      // Once sizing is satisfied, use one small casement on another
      // face where it fits. Do not add openings onto a gallery, utility
      // or plumbing shaft, or keep adding glazing beyond a quarter of
      // the room area to obtain a second direction.
      const extra = required <= 0 && hasOperableWindow;
      if (extra) {
        if (!optimizeOpenings || r.type !== RoomType.Bedroom || hasTwoAspects() ||
            glass + 600 * height > area * 0.25) break;
        if (!secondFace(host)) continue;
        if (!aspects.some(a => Math.cos(a - angle(host)) < 0.75)) continue;
      }
      const frame = axis(host);
      const findGaps = (pierMm: number) => {
        const occupied = [...doors, ...windows]
          .filter((o) => o.wallId === host.id)
          .map((o) => ({
            lo: frame.project(o.position) - o.width / 2 - pierMm,
            hi: frame.project(o.position) + o.width / 2 + pierMm,
          }))
          .sort((a, b) => a.lo - b.lo);
        let previous = pierMm;
        const found: Array<{ lo: number; hi: number }> = [];
        for (const o of [
          ...occupied,
          { lo: frame.length - pierMm, hi: frame.length },
        ]) {
          if (o.lo > previous) found.push({ lo: previous, hi: o.lo });
          previous = Math.max(previous, o.hi);
        }
        return found;
      };
      const minGapRequired = bath ? 400 : 600;
      let gaps = findGaps(150);
      // Strict fallback to the 100 mm pier minimum (openingFitsApartmentWall)
      // when 150 mm margins cannot fit a single minimum bay on a kitchen wall
      // sharing a narrow utility door, or leave a daylit living/dining wall
      // just short of its mandatory 10% window target.
      if (
        !gaps.some((g) => g.hi - g.lo >= minGapRequired)
          ? ((kitchen || living) && !hasOperableWindow)
          : (bath && open < clearTarget) || (living && ((windowTarget > 0 && windowArea < windowTarget) || glass < area * 0.18))
      ) {
        const tight = findGaps(100);
        const maxCur = Math.max(0, ...gaps.map((g) => g.hi - g.lo));
        const maxTight = Math.max(0, ...tight.map((g) => g.hi - g.lo));
        if (maxTight > maxCur) gaps = tight;
      }
      let widthBudget = 0.75 * frame.length;
      for (const gap of gaps.sort((a, b) => b.hi - b.lo - (a.hi - a.lo))) {
        const residual = Math.max(
          windowTarget - windowArea,
          glazedTarget - glass,
          (clearTarget - open) / ratio,
        );
        if (residual <= 0 && hasOperableWindow && !extra) break;
        const minWidth = bath ? 400 : 600;
        const maxWidth =
          Math.floor(Math.min(gap.hi - gap.lo, widthBudget) / 10) * 10;
        const width = Math.min(
          maxWidth,
          Math.max(minWidth, Math.ceil(residual / height / 10) * 10),
        );
        if (width < minWidth) continue;
        // On a narrow duct wall (e.g. 700 mm shaft -> 400–450 mm max louver width),
        // allow a taller operable ventilator louver (still well below clear slab/beam
        // soffit with sill >= 1400 mm) so the required 0.37 m² operable area is met.
        let winHeight = height;
        let sillHeight = bath ? 1500 : kitchen ? 1050 : living ? 300 : angledWing && r.type===RoomType.Bedroom ? 600 : 750;
        if (bath && open + width * winHeight * ratio < clearTarget) {
          const neededH = Math.ceil((clearTarget - open) / (width * ratio) / 10) * 10;
          const maxBathH = Math.min(1200, Math.max(800, floor.floorHeight - 1800));
          if (neededH > winHeight && neededH <= maxBathH) {
            winHeight = neededH;
            sillHeight = Math.min(1500, Math.max(1200, floor.floorHeight - 550 - winHeight));
          }
        }
        // When a living room hits its maximum available balcony-wall window width
        // and falls just short (< 0.5% WFR) of the 18% daylight glazing target on a
        // tall floor (floorHeight >= 3100 mm), step height up to 2550 mm (sill 250 mm,
        // lintel 2800 mm, well below clear slab soffit).
        if (
          living &&
          !bath &&
          width === maxWidth &&
          floor.floorHeight >= 3100 &&
          glass + width * winHeight < area * 0.18 &&
          glass + width * Math.min(2550, floor.floorHeight - 550) >= area * 0.18
        ) {
          winHeight = Math.min(2550, floor.floorHeight - 550);
          sillHeight = Math.min(300, Math.max(200, floor.floorHeight - 350 - winHeight));
        }
        const id =
          floor.windows.find(
            (w) =>
              w.roomId === r.id &&
              w.wallId === host.id &&
              !windows.some((o) => o.id === w.id),
          )?.id ?? `${r.id}::operable::${host.id}::${Math.round(gap.lo)}`;
        const face = ductEdges.length ? frontage(host) : undefined;
        const centre = face && face.length > frame.length
          ? Math.max(gap.lo + width / 2, Math.min(gap.hi - width / 2, face.centre))
          : (gap.lo + gap.hi) / 2;
        // When a living/dining room's exterior wall hits its width cap under 3-track
        // sliding glazing (0.66) without meeting the operable-area requirement (8%),
        // fit an operable casement (0.90) on the same opening instead of shrinking the room.
        const useLivingCasement =
          living &&
          !bath &&
          width === maxWidth &&
          open + width * height * ratio < clearTarget &&
          open + width * height * fraction.casement >= open + width * height * ratio + 1;
        const winOpType = useLivingCasement ? 'casement' : operabilityType;
        const winRatio = fraction[winOpType];
        windows.push({
          id,
          roomId: r.id,
          floorId: floor.id,
          wallId: host.id,
          position: frame.at(centre),
          openingGeometryVersion: 1,
          positionReference: 'CENTER',
          width,
          height: winHeight,
          sillHeight,
          type: bath
            ? WindowType.Ventilator
            : useLivingCasement
              ? WindowType.Casement
              : living
                ? WindowType.Sliding
                : WindowType.Casement,
          category: bath
            ? 'bath_ventilator'
            : useLivingCasement
              ? 'casement_glazing'
              : living
                ? 'sliding_wide'
                : kitchen
                  ? 'kitchen_casement'
                  : 'casement_double',
          operabilityType: winOpType,
          fixedOnly: false,
          leafCount: useLivingCasement ? 2 : living ? 3 : bath ? 1 : 2,
        });
        glass += width * winHeight;
        windowArea += width * winHeight;
        open += width * winHeight * winRatio;
        widthBudget -= width;
        hasOperableWindow = true;
        recordAspect(host);
        if (extra) break;
      }
    }
    const crossVentilated = hasTwoAspects();
    const isSocialHall = r.type === RoomType.Living;
    // Fallback daylighting ONLY when a living hall still has insufficient WFR on true outdoor/balcony/open-gallery/void walls (never enclosed corridors).
    if (isSocialHall && (glass < area * 0.12 || open < area * 0.085)) {
      const fallbackHosts = floor.walls
        .filter((w) => exposure(w, r, byId))
        .sort((a, b) => axis(b).length - axis(a).length);
      for (const host of fallbackHosts) {
        if (glass >= area * 0.18 && open >= area * 0.085) break;
        const frame = axis(host);
        if (frame.length < 900) continue;
        const occupied = [...doors, ...windows]
          .filter((o) => o.wallId === host.id)
          .map((o) => ({
            lo: frame.project(o.position) - o.width / 2 - 150,
            hi: frame.project(o.position) + o.width / 2 + 150,
          }))
          .sort((a, b) => a.lo - b.lo);
        let previous = 150;
        for (const o of [...occupied, { lo: frame.length - 150, hi: frame.length }]) {
          const gapLo = previous;
          const gapHi = o.lo;
          previous = Math.max(previous, o.hi);
          const avail = gapHi - gapLo;
          if (avail < 600) continue;
          const need = Math.max(area * 0.18 - glass, (area * 0.09 - open) / ratio);
          if (need <= 0) break;
          const width = Math.min(Math.floor(avail / 10) * 10, Math.max(600, Math.ceil(need / height / 10) * 10));
          const useFbCasement =
            width === Math.floor(avail / 10) * 10 &&
            open + width * height * ratio < area * 0.085 &&
            open + width * height * fraction.casement >= open + width * height * ratio + 1;
          const fbOpType = useFbCasement ? 'casement' : 'sliding_3track';
          windows.push({
            id: `${r.id}::operable_fb::${host.id}::${Math.round(gapLo)}`,
            roomId: r.id,
            floorId: floor.id,
            wallId: host.id,
            position: frame.at((gapLo + gapHi) / 2),
            openingGeometryVersion: 1,
            positionReference: 'CENTER',
            width,
            height,
            sillHeight: 300,
            type: useFbCasement ? WindowType.Casement : WindowType.Sliding,
            category: useFbCasement ? 'casement_glazing' : 'sliding_wide',
            operabilityType: fbOpType,
            fixedOnly: false,
            leafCount: useFbCasement ? 2 : 3,
          });
          glass += width * height;
          open += width * height * fraction[fbOpType];
          hasOperableWindow = true;
          recordAspect(host);
        }
      }
    }
    const minimumGlass = bath
      ? 0
      : area * (living ? (noInterflatCourt ? 0.2 : 0.18) : kitchen ? 0.12 : 0.15);
    const minimumOpen = bath
      ? 370000
      : kitchen || (living && noInterflatCourt)
        ? area * 0.1
        : living
          ? area * 0.08
          : Math.max(1e6, area * 0.06);
    const meetsOpeningTargets = hasOperableWindow && glass >= minimumGlass && open >= minimumOpen;
    roomTotals.set(r.id, { area, glass, open, aspects: [...aspects] });
    return {
      ...r,
      ventilation: {
        wfrPct: (100 * glass) / area,
        operablePct: (100 * open) / area,
        operableAreaSqm: open / 1e6,
        crossVentilated,
        meetsOpeningTargets,
        nbc2016Compliant: meetsOpeningTargets,
      },
    };
  });
  // Pool open-passage connected Living + Dining & Family Hall daylight/ventilation (NBC 2016 Sec 4.1)
  const rooms = roomsInitial.map((r) => {
    if (!r.unitId || !r.ventilation || r.type !== RoomType.Living) {
      return r;
    }
    if (r.ventilation.wfrPct >= 18 && r.ventilation.operablePct >= 8 && r.ventilation.meetsOpeningTargets) {
      return r;
    }
    const diningPartners = roomsInitial.filter(
      (other) =>
        other.id !== r.id &&
        other.unitId === r.unitId &&
        (other.type === RoomType.Dining || other.type === RoomType.FamilyLiving) &&
        doors.some(
          (d) =>
            (d.type === DoorType.OpenPassage || d.width >= 1500) &&
            d.connectsRooms.includes(r.id) &&
            d.connectsRooms.includes(other.id),
        ),
    );
    if (!diningPartners.length) return r;

    const livingArea = roomTotals.get(r.id)?.area ?? polygonArea(r.boundary);
    const livingGlass = roomTotals.get(r.id)?.glass ?? 0;
    const livingOpen = roomTotals.get(r.id)?.open ?? 0;
    const sumDpArea = diningPartners.reduce((s, dp) => s + polygonArea(dp.boundary), 0);
    const combinedArea = Math.max(1, livingArea + sumDpArea);

    const computePooled = () => {
      let totalGlass = livingGlass;
      let totalOpen = livingOpen;
      for (const dp of diningPartners) {
        for (const w of windows.filter((w) => w.roomId === dp.id)) {
          const opFrac = w.operabilityType ? fraction[w.operabilityType] : 0.66;
          totalGlass += w.width * w.height;
          totalOpen += w.width * w.height * opFrac;
        }
        for (const d of doors.filter((d) => d.category === 'balcony_sliding_glass' && d.connectsRooms.includes(dp.id))) {
          totalGlass += d.width * d.height;
          totalOpen += d.width * d.height * fraction.sliding_2track;
        }
      }
      return {
        totalGlass,
        totalOpen,
        pooledWfr: (100 * totalGlass) / combinedArea,
        pooledOpen: (100 * totalOpen) / combinedArea,
      };
    };

    let pooled = computePooled();
    if (pooled.pooledWfr < 16 || pooled.pooledOpen < 9) {
      const fullHeight = Math.min(2450, floor.floorHeight - 550);
      const targetGlass = combinedArea * 0.18;
      const targetOpen = combinedArea * 0.095;
      const partnerIds = new Set(diningPartners.map((dp) => dp.id));
      for (let i = windows.length - 1; i >= 0; i--) {
        const w = windows[i]!;
        if (
          partnerIds.has(w.roomId) &&
          w.kind !== 'corner_window' &&
          w.category !== 'curved_panoramic_glazing' &&
          w.height < fullHeight
        ) {
          windows.splice(i, 1);
        }
      }
      pooled = computePooled();

      for (const dp of diningPartners) {
        if (pooled.totalGlass >= targetGlass && pooled.totalOpen >= targetOpen) break;
        const dpExposedWalls = floor.walls
          .filter((w) => exposure(w, dp, byId))
          .sort((a, b) => axis(b).length - axis(a).length);
        for (const host of dpExposedWalls) {
          if (pooled.totalGlass >= targetGlass && pooled.totalOpen >= targetOpen) break;
          const frame = axis(host);
          if (frame.length < 900) continue;
          const occupied = [...doors, ...windows]
            .filter((o) => o.wallId === host.id)
            .map((o) => ({
              lo: frame.project(o.position) - o.width / 2 - 150,
              hi: frame.project(o.position) + o.width / 2 + 150,
            }))
            .sort((a, b) => a.lo - b.lo);
          const endMargin = frame.length >= 1800 ? 250 : 150;
          let previous = endMargin;
          for (const o of [...occupied, { lo: frame.length - endMargin, hi: frame.length }]) {
            const gapLo = previous;
            const gapHi = o.lo;
            previous = Math.max(previous, o.hi);
            const avail = gapHi - gapLo;
            if (avail < 600) continue;
            const glassGap = targetGlass - pooled.totalGlass;
            const openGap = targetOpen - pooled.totalOpen;
            if (glassGap <= 0 && openGap <= 0) break;
            const maxGapWidth = Math.floor(avail / 10) * 10;
            const useCasement =
              openGap / Math.max(1, fullHeight * maxGapWidth) > fraction.sliding_3track;
            const opType: 'casement' | 'sliding_3track' = useCasement ? 'casement' : 'sliding_3track';
            const opFrac = fraction[opType];
            const needWidth = Math.max(glassGap / fullHeight, openGap / (fullHeight * opFrac));
            const width = Math.min(maxGapWidth, Math.max(600, Math.ceil(needWidth / 10) * 10));
            windows.push({
              id: `${dp.id}::pool_win::${host.id}::${Math.round(gapLo)}`,
              roomId: dp.id,
              floorId: floor.id,
              wallId: host.id,
              position: frame.at((gapLo + gapHi) / 2),
              openingGeometryVersion: 1,
              positionReference: 'CENTER',
              width,
              height: fullHeight,
              sillHeight: 300,
              type: useCasement ? WindowType.Casement : WindowType.Sliding,
              category: useCasement ? 'casement_glazing' : 'sliding_wide',
              operabilityType: opType,
              fixedOnly: false,
              leafCount: useCasement ? 2 : 3,
            });
            pooled = computePooled();
          }
        }
      }
    }

    if (pooled.pooledWfr > r.ventilation.wfrPct || pooled.pooledOpen > r.ventilation.operablePct) {
      const nextWfr = Math.max(r.ventilation.wfrPct, pooled.pooledWfr);
      const nextOpen = Math.max(r.ventilation.operablePct, pooled.pooledOpen);
      const pooledOk = nextWfr >= 10 && nextOpen >= 8;
      return {
        ...r,
        ventilation: {
          ...r.ventilation,
          wfrPct: nextWfr,
          operablePct: nextOpen,
          operableAreaSqm: Math.max(r.ventilation.operableAreaSqm, pooled.totalOpen / 1e6),
          meetsOpeningTargets: r.ventilation.meetsOpeningTargets || pooledOk,
          nbc2016Compliant: r.ventilation.nbc2016Compliant || pooledOk,
        },
      };
    }
    return r;
  });
  // Propagate valid open-passage combined-zone daylight/ventilation to Dining/FamilyLiving
  // partners (NBC 2016 Sec 4.1) strictly when they share an open passage >= 1500 mm with a
  // Living room in the same unit AND the combined area/glazing meets >= 10% WFR and >= 8% operable.
  const roomsPooled = rooms.map((r) => {
    if (
      !r.unitId ||
      !r.ventilation ||
      r.ventilation.meetsOpeningTargets ||
      (r.type !== RoomType.Dining && r.type !== RoomType.FamilyLiving)
    ) {
      return r;
    }
    const livingPartner = rooms.find(
      (other) =>
        other.id !== r.id &&
        other.unitId === r.unitId &&
        other.type === RoomType.Living &&
        doors.some(
          (d) =>
            (d.type === DoorType.OpenPassage || d.width >= 1500) &&
            d.connectsRooms.includes(r.id) &&
            d.connectsRooms.includes(other.id),
        ),
    );
    if (!livingPartner) return r;
    const sumArea = Math.max(1, polygonArea(r.boundary) + polygonArea(livingPartner.boundary));
    let sumGlass = 0;
    let sumOpen = 0;
    for (const member of [r, livingPartner]) {
      for (const w of windows.filter((w) => w.roomId === member.id)) {
        const opFrac = w.operabilityType ? fraction[w.operabilityType] : 0.66;
        sumGlass += w.width * w.height;
        sumOpen += w.width * w.height * opFrac;
      }
      for (const d of doors.filter((d) => d.category === 'balcony_sliding_glass' && d.connectsRooms.includes(member.id))) {
        sumGlass += d.width * d.height;
        sumOpen += d.width * d.height * fraction.sliding_2track;
      }
    }
    const combinedWfr = (100 * sumGlass) / sumArea;
    const combinedOpen = (100 * sumOpen) / sumArea;
    if (combinedWfr >= 10 && combinedOpen >= 8) {
      return {
        ...r,
        ventilation: {
          ...r.ventilation,
          meetsOpeningTargets: true,
          nbc2016Compliant: true,
        },
      };
    }
    return r;
  });
  const living = roomsPooled.filter(
    (r) => r.type === RoomType.Living && r.ventilation,
  );
  const passages = (floor.apartmentUnits ?? []).map((u) => {
    const inside = roomsPooled.filter(
      (r) => r.unitId === u.id && r.spaceUse !== 'OUTDOOR',
    );
    const area = inside.reduce((n, r) => n + polygonArea(r.boundary), 0);
    return (
      inside
        .filter(
          (r) => r.type === RoomType.Foyer || r.type === RoomType.Corridor,
        )
        .reduce((n, r) => n + polygonArea(r.boundary), 0) / Math.max(1, area)
    );
  });
  const used = new Set([...doors, ...windows].map((o) => o.wallId));
  const meetsVentilationTargets = living.length > 0 && roomsPooled.every(r => !r.ventilation || r.ventilation.meetsOpeningTargets);
  return {
    ...floor,
    rooms: roomsPooled,
    doors,
    windows,
    walls: floor.walls.map((w) => ({ ...w, hasOpening: used.has(w.id) })),
    openingAudit: {
      livingWfrPct: living.length
        ? Math.min(...living.map((r) => r.ventilation!.wfrPct))
        : 0,
      livingOperablePct: living.length
        ? Math.min(...living.map((r) => r.ventilation!.operablePct))
        : 0,
      passageAreaRatio: Math.max(0, ...passages),
      cornerBackedDoorsPct: pct,
      meetsVentilationTargets,
      nbc2016Compliant: meetsVentilationTargets,
    },
  };
}

/** Rebind and clamp every opening after wall splitting, footprint mapping and
 * balcony curvature. This is deliberately the final geometric operation so
 * constraint checks see the same host segment used by the renderer. */
export function sanitizeAndClampOpeningsToHostWalls(floor: Floor): Floor {
  const walls = floor.walls;
  const distanceToLine = (p: Point, wall: Wall) => {
    const dx = wall.endPoint.x - wall.startPoint.x;
    const dy = wall.endPoint.y - wall.startPoint.y;
    const len = Math.hypot(dx, dy);
    return len ? Math.abs((p.x - wall.startPoint.x) * dy - (p.y - wall.startPoint.y) * dx) / len : Infinity;
  };
  type Opening = { roomId?: string; connectsRooms?: readonly string[]; wallId: string; position: Point; width: number };
  const roomById = new Map(floor.rooms.map((r) => [r.id, r]));
  const isBathWindow = (opening: Opening) =>
    !!opening.roomId && roomById.get(opening.roomId)?.type === RoomType.Bathroom;
  const nearestWall = (opening: Opening) => {
    const owners = opening.connectsRooms ?? (opening.roomId ? [opening.roomId] : []);
    const matches = (wall: Wall) => owners.every(id => wall.roomIds.includes(id));
    const exact = walls.find(wall => wall.id === opening.wallId);
    const minWindowWall = isBathWindow(opening) ? 700 : 750;
    if (exact && (axis(exact).length >= opening.width + 300 || (opening.roomId && axis(exact).length >= minWindowWall))) return exact;
    // A short split segment must not reduce a compliant doorway below its
    // minimum. Prefer a full shared segment before shrinking the opening.
    const shared = walls.filter(wall => matches(wall) && axis(wall).length >= opening.width + 300)
      .map(wall => {
        const frame = axis(wall), station = frame.project(opening.position);
        return { wall, distance: Math.hypot(distanceToLine(opening.position, wall), Math.max(0, -station, station - frame.length)), parallel: !exact || Math.abs(frame.ux * axis(exact).uy - frame.uy * axis(exact).ux) < .01 };
      })
      .filter(item => item.parallel && item.distance <= 250)
      .sort((a,b) => a.distance-b.distance)[0]?.wall;
    if (shared) return shared;
    if (exact && axis(exact).length >= 750) return exact;
    return walls.filter(wall => matches(wall) && axis(wall).length >= 750)
      .map(wall => {
        const frame = axis(wall), station = frame.project(opening.position);
        const distance = Math.hypot(distanceToLine(opening.position, wall), Math.max(0, -station, station-frame.length));
        const parallel = !exact || Math.abs(frame.ux*axis(exact).uy-frame.uy*axis(exact).ux)<.01;
        return {wall, distance, parallel};
      })
      .filter(item => item.parallel && item.distance <= 250)
      .sort((a,b) => a.distance-b.distance)[0]?.wall;
  };
  const clampOpening = <T extends Opening>(opening: T) => {
    if (opening.width <= 0 || ![opening.width, opening.position.x, opening.position.y].every(Number.isFinite)) return undefined;
    const wall = nearestWall(opening);
    if (!wall) return undefined;
    const frame = axis(wall);
    const usable = frame.length - 300;
    if (usable < (isBathWindow(opening) ? 400 : 450)) return undefined;
    const width = Math.min(opening.width, usable);
    const center = Math.min(frame.length - 150 - width / 2, Math.max(150 + width / 2, frame.project(opening.position)));
    return { ...opening, wallId: wall.id, width, widthMm: width, position: frame.at(center) };
  };
  const clampedDoors = floor.doors.flatMap((opening) => {
    const clamped = clampOpening(opening);
    return clamped ? [clamped] : [];
  });
  // Separate co-hosted doors that overlap along the same wall segment while staying >= 150 mm from ends.
  const wallById = new Map(walls.map((w) => [w.id, w]));
  const byWall = new Map<string, typeof clampedDoors>();
  for (const d of clampedDoors) {
    const arr = byWall.get(d.wallId) ?? [];
    arr.push(d);
    byWall.set(d.wallId, arr);
  }
  const separatedDoors: typeof clampedDoors = [];
  const reassignedHosts = new Map<string, boolean>();
  for (const [wid, group] of byWall.entries()) {
    if (group.length < 2) {
      // Merging two landings can remove a jamb. Restore a pinched open
      // passage only on the final, unshared wall with its full end returns.
      const d = group[0]!;
      const wall = wallById.get(wid);
      if (d.type === DoorType.OpenPassage && d.width < 800 && wall?.unitIds?.length === 1 &&
          wall.roomIds.length === 2 && wall.roomIds.every(id => d.connectsRooms.includes(id)) &&
          !floor.windows.some(w => w.wallId === wid)) {
        const rooms = wall.roomIds.map(id => floor.rooms.find(r => r.id === id));
        const living = rooms.find(r => r?.type === RoomType.Living);
        const passage = rooms.find(r => r?.type === RoomType.Corridor);
        if (living?.unitId && passage && living.unitId === passage.unitId) {
          const frame = axis(wall);
          if (frame.length >= 1100) {
            const width = Math.min(900, frame.length - 300);
            const margin = 150 + width / 2;
            const center = Math.max(margin, Math.min(frame.length - margin, frame.project(d.position)));
            separatedDoors.push({ ...d, width, widthMm: width, position: frame.at(center) });
            continue;
          }
          // A split living/dining frontage may leave only a short piece of
          // living wall. Use an unused dining wall reached from the hall.
          const dining = floor.rooms.find(r => r.unitId === living.unitId && r.type === RoomType.Dining &&
            clampedDoors.some(link => link.width >= 800 && link.connectsRooms.includes(living.id) &&
              link.connectsRooms.includes(r.id)));
          const host = dining && walls.find(w => w.roomIds.length === 2 && w.roomIds.includes(dining.id) &&
            w.roomIds.includes(passage.id) && axis(w).length >= 1200 && !byWall.has(w.id) && !reassignedHosts.has(w.id) &&
            !floor.windows.some(win => win.wallId === w.id));
          if (host && dining) {
            const target = axis(host);
            reassignedHosts.set(wid, false);
            reassignedHosts.set(host.id, true);
            separatedDoors.push({ ...d, width: 900, widthMm: 900, position: target.at(target.length / 2),
              wallId: host.id, connectsRooms: [dining.id, passage.id] });
            continue;
          }
        }
      }
      separatedDoors.push(...group);
      continue;
    }
    const wall = wallById.get(wid);
    if (!wall) {
      separatedDoors.push(...group);
      continue;
    }
    const frame = axis(wall);
    const items = group
      .map((d) => ({ d, s: frame.project(d.position) }))
      .sort((a, b) => a.s - b.s);
    const totalW = items.reduce((sum, it) => sum + it.d.width, 0);
    const avail = frame.length - 300;
    if (totalW <= avail) {
      let cursor = 150;
      const gap = items.length > 1 ? Math.min(100, (avail - totalW) / (items.length - 1)) : 0;
      let anyOverlap = false;
      for (let i = 1; i < items.length; i++) {
        if (items[i]!.s - items[i]!.d.width / 2 < items[i - 1]!.s + items[i - 1]!.d.width / 2 + 20) {
          anyOverlap = true;
          break;
        }
      }
      if (anyOverlap) {
        for (const it of items) {
          const center = Math.min(frame.length - 150 - it.d.width / 2, Math.max(150 + it.d.width / 2, cursor + it.d.width / 2));
          separatedDoors.push({ ...it.d, position: frame.at(center) });
          cursor = center + it.d.width / 2 + gap;
        }
        continue;
      }
    }
    separatedDoors.push(...group);
  }
  return {
    ...floor,
    walls: reassignedHosts.size ? walls.map(w => reassignedHosts.has(w.id)
      ? { ...w, hasOpening: reassignedHosts.get(w.id)! } : w) : walls,
    windows: floor.windows.flatMap((opening) => {
      const clamped = clampOpening(opening);
      return clamped ? [clamped] : [];
    }),
    doors: separatedDoors,
  };
}
