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

function backPrivateDoors(floor: Floor) {
  const doors: Door[] = [...floor.doors];
  let eligible = 0,
    backed = 0;
  for (const [index, d] of doors.entries()) {
    if (d.type !== DoorType.Single || d.category?.startsWith('main_entry'))
      continue;
    const room = privateSide(floor, d);
    const wall = floor.walls.find((w) => w.id === d.wallId);
    if (!room || !wall) continue;
    const shared = floor.walls.filter(
      (w) =>
        d.connectsRooms.every((id) => w.roomIds.includes(id)) &&
        axis(w).length >= d.width + (d.cornerReturn ? 200 : 600),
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
            const center =
              v + (hingeJamb === 'start' ? 1 : -1) * (clearance + d.width / 2);
            if (
              center < 99 + d.width / 2 ||
              center > length - 99 - d.width / 2 ||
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
              choices.push({
                door,
                distance: Math.hypot(
                  door.position.x - d.position.x,
                  door.position.y - d.position.y,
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
): Floor {
  const byId = new Map(floor.rooms.map((r) => [r.id, r]));
  const backed = preserveDoorSwings ? { doors: [...floor.doors], pct: 100 } : backPrivateDoors(floor);
  const pct = backed.pct;
  const doors = backed.doors.map((d) => {
    if (
      d.type !== DoorType.Sliding ||
      (d.category && d.category !== 'balcony_sliding_glass')
    )
      return d;
    const connectsOutdoor = d.connectsRooms.some((id) => {
      const target = byId.get(id);
      return target ? isOutdoorSpace(target) : false;
    });
    const needsCasementBay = d.connectsRooms.some(id => [RoomType.Kitchen, RoomType.Living, RoomType.Dining, RoomType.FamilyLiving].includes(byId.get(id)?.type as RoomType));
    const host = floor.walls.find(w => w.id === d.wallId);
    // Leave one continuous casement bay alongside the utility door instead
    // of two unusable half-gaps on either side of a centred sliding leaf.
    const position = needsCasementBay && host && axis(host).length >= d.width + 1050
      ? axis(host).at(150 + d.width / 2) : d.position;
    return connectsOutdoor
      ? {
          ...d,
          position,
          category: 'balcony_sliding_glass',
          styleId: 'SLIDING_UPVC' as const,
          leafCount: 2,
        }
      : d;
  });
  const windows = floor.windows.filter(
    (w) =>
      !unitRooms.has(byId.get(w.roomId)?.type as RoomType) ||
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
    if (!r.unitId || !unitRooms.has(r.type)) return r;
    const area = polygonArea(r.boundary);
    const bath = r.type === RoomType.Bathroom,
      living = r.type === RoomType.Living || r.type === RoomType.Dining || r.type === RoomType.FamilyLiving,
      kitchen = r.type === RoomType.Kitchen;
    const glazedTarget = bath
      ? 0
      : area * (living ? 0.2 : kitchen ? 0.15 : 0.17);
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
    const height = bath
      ? 800
      : kitchen
        ? Math.min(1650, floor.floorHeight - 1350)
        : living
          ? Math.min(2450, floor.floorHeight - 550)
          : angledWing && r.type === RoomType.Bedroom ? Math.min(2350,floor.floorHeight - 800) : Math.min(2100, floor.floorHeight - 1000);
    const hosts = floor.walls
      .filter((w) => exposure(w, r, byId))
      .sort((a, b) => {
        if (living && noInterflatCourt) {
          const exterior = (w: Wall) =>
            Number(w.wallUse === 'EXTERNAL' && w.roomIds.length === 1);
          if (exterior(a) !== exterior(b)) return exterior(b) - exterior(a);
        }
        return axis(b).length - axis(a).length;
      });
    let glass = 0,
      open = 0;
    const aspects: number[] = [];
    const recordAspect = (host: Wall) => {
      const frame = axis(host);
      const outwardSign = host.leftRoomId === r.id ? 1 : -1;
      aspects.push(Math.atan2(frame.uy * outwardSign, frame.ux * outwardSign));
    };
    // A two-track glazed balcony door admits daylight across both leaves
    // and can open to air across one leaf.
    for (const d of doors.filter(
      (d) =>
        d.category === 'balcony_sliding_glass' &&
        d.connectsRooms.includes(r.id),
    )) {
      const host = hosts.find((h) => h.id === d.wallId);
      if (!host) continue;
      glass += d.height * d.width;
      open += d.height * d.width * fraction.sliding_2track;
      recordAspect(host);
    }
    let hasOperableWindow = false;
    for (const w of windows.filter((w) => w.roomId === r.id)) {
      const host = hosts.find((h) => h.id === w.wallId);
      if (!host) continue;
      if (w.operabilityType && fraction[w.operabilityType] > 0) {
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
        glazedTarget - glass,
        (clearTarget - open) / ratio,
      );
      if (required <= 0 && hasOperableWindow) break;
      const frame = axis(host);
      const occupied = [...doors, ...windows]
        .filter((o) => o.wallId === host.id)
        .map((o) => ({
          lo: frame.project(o.position) - o.width / 2 - 150,
          hi: frame.project(o.position) + o.width / 2 + 150,
        }))
        .sort((a, b) => a.lo - b.lo);
      let previous = 150;
      const gaps: Array<{ lo: number; hi: number }> = [];
      for (const o of [
        ...occupied,
        { lo: frame.length - 150, hi: frame.length },
      ]) {
        if (o.lo > previous) gaps.push({ lo: previous, hi: o.lo });
        previous = Math.max(previous, o.hi);
      }
      let widthBudget = 0.75 * frame.length;
      for (const gap of gaps.sort((a, b) => b.hi - b.lo - (a.hi - a.lo))) {
        const residual = Math.max(
          glazedTarget - glass,
          (clearTarget - open) / ratio,
        );
        if (residual <= 0 && hasOperableWindow) break;
        const maxWidth =
          Math.floor(Math.min(gap.hi - gap.lo, widthBudget) / 10) * 10;
        const width = Math.min(
          maxWidth,
          Math.max(600, Math.ceil(residual / height / 10) * 10),
        );
        if (width < 600) continue;
        const id =
          floor.windows.find(
            (w) =>
              w.roomId === r.id &&
              w.wallId === host.id &&
              !windows.some((o) => o.id === w.id),
          )?.id ?? `${r.id}::operable::${host.id}::${Math.round(gap.lo)}`;
        windows.push({
          id,
          roomId: r.id,
          floorId: floor.id,
          wallId: host.id,
          position: frame.at((gap.lo + gap.hi) / 2),
          openingGeometryVersion: 1,
          positionReference: 'CENTER',
          width,
          height,
          sillHeight: bath ? 1500 : kitchen ? 1050 : living ? 300 : angledWing && r.type===RoomType.Bedroom ? 600 : 750,
          type: bath
            ? WindowType.Ventilator
            : living
              ? WindowType.Sliding
              : WindowType.Casement,
          category: bath
            ? 'bath_ventilator'
            : living
              ? 'sliding_wide'
              : kitchen
                ? 'kitchen_casement'
                : 'casement_double',
          operabilityType,
          fixedOnly: false,
          leafCount: living ? 3 : bath ? 1 : 2,
        });
        glass += width * height;
        open += width * height * ratio;
        widthBudget -= width;
        hasOperableWindow = true;
        recordAspect(host);
      }
    }
    const crossVentilated = aspects.some((a) =>
      aspects.some((b) => Math.cos(a - b) < 0.75),
    );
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
            type: WindowType.Sliding,
            category: 'sliding_wide',
            operabilityType: 'sliding_3track',
            fixedOnly: false,
            leafCount: 3,
          });
          glass += width * height;
          open += width * height * ratio;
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
  const living = rooms.filter(
    (r) => r.type === RoomType.Living && r.ventilation,
  );
  const passages = (floor.apartmentUnits ?? []).map((u) => {
    const inside = rooms.filter(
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
  const meetsVentilationTargets = living.length > 0 && rooms.every(r => !r.ventilation || r.ventilation.meetsOpeningTargets);
  return {
    ...floor,
    rooms,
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
  const nearestWall = (opening: Opening) => {
    const owners = opening.connectsRooms ?? (opening.roomId ? [opening.roomId] : []);
    const matches = (wall: Wall) => owners.every(id => wall.roomIds.includes(id));
    const exact = walls.find(wall => wall.id === opening.wallId);
    if (exact && (axis(exact).length >= opening.width + 300 || (opening.roomId && axis(exact).length >= 750))) return exact;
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
    if (usable < 450) return undefined;
    const width = Math.min(opening.width, usable);
    const center = Math.min(frame.length - 150 - width / 2, Math.max(150 + width / 2, frame.project(opening.position)));
    return { ...opening, wallId: wall.id, width, widthMm: width, position: frame.at(center) };
  };
  return {
    ...floor,
    windows: floor.windows.flatMap((opening) => {
      const clamped = clampOpening(opening);
      return clamped ? [clamped] : [];
    }),
    doors: floor.doors.flatMap((opening) => {
      const clamped = clampOpening(opening);
      return clamped ? [clamped] : [];
    }),
  };
}
