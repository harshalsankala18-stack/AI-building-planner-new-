import { extendLivingTerrace } from './living-terrace';
import {
  rectToPolygon,
  DoorType,
  SwingDirection,
  RoomType,
  type Door,
  type Floor,
  type Room,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import {
  clipResidentialHalfPlane,
  apartmentFloorRegions,
  generateApartmentWalls,
  openingFitsApartmentWall,
  polygonArea,
  polygonBoundingBox,
} from '@ai-floor-planner/geometry-engine';

function mergedRoom(a: Room, b: Room): Room {
  const walls = generateApartmentWalls([a, b], a.floorId, a.boundary);
  const { boundary, voids } = apartmentFloorRegions(walls);
  const areaA = polygonArea(a.boundary);
  const areaB = polygonArea(b.boundary);
  const areaUnion = polygonArea(boundary);
  if (
    voids.length ||
    Math.abs(areaUnion - areaA - areaB) > 1
  ) {
    throw new Error(
      `Room merge would change the occupied area. (${a.id}[${a.x},${a.y},${a.width}x${a.height}=${Math.round(areaA)}] + ${b.id}[${b.x},${b.y},${b.width}x${b.height}=${Math.round(areaB)}] -> union=${Math.round(areaUnion)}, voids=${voids.length})`,
    );
  }
  return {
    ...a,
    ...polygonBoundingBox(boundary),
    boundary,
    area: areaUnion,
  };
}

export function usesExtendedLivingTerrace(config: MultiSheetApartmentConfig): boolean {
  // The local east side of a radial bay is the only entrance off its gallery.
  if (config.crescentVersion===1 && config.buildingShape==='curved_arc') return false;
  return config.areaMode === 'auto_built_up' && Math.max(config.plotWidthMm, config.plotDepthMm) > 50000;
}

export function applyRoomProgram(
  floor: Floor,
  config: MultiSheetApartmentConfig,
): Floor {
  // Saved requests from before program controls retain their selected layout.
  if (
    config.includeStudyRoom === undefined &&
    config.includeSeparateDining === undefined &&
    !config.areaMode
  )
    return floor;
  const rooms = new Map(floor.rooms.map((r) => [r.id, r]));
  const replacement = new Map<string, string>();
  const addedDoors: Door[] = [];
  let changedBoundaries = false;
  // A repaired wet room may have reclaimed an edge strip occupied by its
  // plumbing duct. Restore the shaft before unioning the public rooms.
  const ducts = floor.rooms.filter(
    (r) =>
      r.architecturalRole === 'SERVICE_SHAFT' &&
      Math.abs(r.width * r.height - polygonArea(r.boundary)) < 1,
  );
  for (const original of floor.rooms.filter((r) => r.unitId)) {
    let r = original;
    for (const duct of ducts) {
      if (Math.abs(r.width * r.height - polygonArea(r.boundary)) >= 1) continue;
      const x0 = Math.max(r.x, duct.x),
        y0 = Math.max(r.y, duct.y);
      const x1 = Math.min(r.x + r.width, duct.x + duct.width),
        y1 = Math.min(r.y + r.height, duct.y + duct.height);
      if (x1 <= x0 || y1 <= y0) continue;
      let x = r.x,
        y = r.y,
        w = r.width,
        h = r.height;
      if (x1 - x0 === w && y0 === y) {
        y = y1;
        h -= y1 - y0;
      } else if (x1 - x0 === w && y1 === y + h) h -= y1 - y0;
      else if (y1 - y0 === h && x0 === x) {
        x = x1;
        w -= x1 - x0;
      } else if (y1 - y0 === h && x1 === x + w) w -= x1 - x0;
      else continue;
      if (w <= 0 || h <= 0) continue;
      r = {
        ...r,
        x,
        y,
        width: w,
        height: h,
        area: w * h,
        boundary: rectToPolygon(x, y, w, h),
      };
      rooms.set(r.id, r);
      changedBoundaries = true;
    }
  }
  const resolve = (id: string): string =>
    replacement.has(id) ? resolve(replacement.get(id)!) : id;
  const absorb = (target: Room, source: Room, name = target.name) => {
    rooms.set(target.id, { ...mergedRoom(target, source), name });
    replacement.set(source.id, target.id);
    rooms.delete(source.id);
  };
  for (const unit of floor.apartmentUnits ?? []) {
    const members = () =>
      [...rooms.values()].filter((r) => r.unitId === unit.id);
    const living = members().find((r) => r.type === RoomType.Living);
    const dining = members().find((r) => r.type === RoomType.Dining);
    const separate =
      config.includeSeparateDining ?? ['3BHK', '4BHK'].includes(unit.unitType);
    if (!separate && living && dining) {
      absorb(
        living,
        dining,
        living.name.replace(/Living.*/i, 'Living & Dining Hall'),
      );
    }
    const foyer = members().find((r) => r.type === RoomType.Foyer) ??
      members().find((r) => (r.type === RoomType.Corridor) && living &&
        floor.doors.some(d => d.type === DoorType.OpenPassage && d.connectsRooms.includes(r.id) && d.connectsRooms.includes(living.id)));
    const unitArea = members()
      .filter((r) => r.spaceUse === 'UNIT')
      .reduce((sum, r) => sum + polygonArea(r.boundary), 0);
    const passageArea = members()
      .filter((r) => r.type === RoomType.Corridor || r.type === RoomType.Foyer)
      .reduce((sum, r) => sum + polygonArea(r.boundary), 0);
    if (
      living &&
      foyer &&
      // Keep a real entry foyer separate in the three-bedroom triangle.
      // Joining it through the existing portal wraps the living hall around dining.
      !(config.buildingShape === 'triangle_wedge' && config.areaMode === 'auto_built_up' &&
        separate && unit.unitType==='3BHK' && foyer.id.endsWith('__entry_foyer')) &&
      (passageArea > 0.08 * unitArea || config.interFlatOtsMode === 'none') &&
      floor.walls.some(
        (w) => w.roomIds.includes(foyer.id) && w.roomIds.includes(living.id),
      )
    ) {
      absorb(rooms.get(living.id)!, foyer);
    }
    // A full-width sit-out can screen the entire living hall from the exterior.
    // Enclose one end of the sit-out, keeping a contiguous deck and its entry.
    if (living && config.interFlatOtsMode === 'none') {
      const hall = rooms.get(living.id)!;
      const owners = [...replacement.keys(), hall.id].filter(
        (id) => resolve(id) === hall.id,
      );
      const hasFacade = floor.walls.some(
        (w) =>
          w.wallUse === 'EXTERNAL' &&
          w.roomIds.some((id) => owners.includes(id)) &&
          Math.hypot(
            w.endPoint.x - w.startPoint.x,
            w.endPoint.y - w.startPoint.y,
          ) >= 1200,
      );
      if (!hasFacade) {
        const deck = members().find(
          (r) =>
            r.type === RoomType.Balcony &&
            floor.walls.some(
              (w) =>
                w.roomIds.includes(r.id) &&
                w.roomIds.some((id) => owners.includes(id)),
            ),
        );
        if (
          deck &&
          Math.abs(polygonArea(deck.boundary) - deck.width * deck.height) < 1
        ) {
          for (const edge of floor.walls.filter(
            (w) => w.roomIds.length === 1 && w.roomIds[0] === deck.id,
          )) {
            const horizontal =
              Math.abs(edge.startPoint.y - edge.endPoint.y) < 1;
            const length = horizontal ? deck.width : deck.height;
            if (
              Math.hypot(
                edge.endPoint.x - edge.startPoint.x,
                edge.endPoint.y - edge.startPoint.y,
              ) <
              length - 1
            )
              continue;
            const take = Math.min(2000, length - 2200);
            if (take < 900) continue;
            let done = false;
            for (const high of [true, false]) {
              const ex = deck.x + (high && horizontal ? length - take : 0),
                ey = deck.y + (high && !horizontal ? length - take : 0);
              const ew = horizontal ? take : deck.width,
                eh = horizontal ? deck.height : take;
              const fill = rectToPolygon(ex, ey, ew, eh);
              const adjacency = floor.walls.some((w) => {
                if (
                  !w.roomIds.includes(deck.id) ||
                  !w.roomIds.some((id) => owners.includes(id))
                )
                  return false;
                const overlap = (
                  a: number,
                  b: number,
                  start: number,
                  size: number,
                ) =>
                  Math.min(Math.max(a, b), start + size) -
                  Math.max(Math.min(a, b), start);
                const x = overlap(w.startPoint.x, w.endPoint.x, ex, ew),
                  y = overlap(w.startPoint.y, w.endPoint.y, ey, eh);
                return Math.min(x, y) >= -1 && Math.max(x, y) > 300;
              });
              if (!adjacency) continue;
              const rest = rectToPolygon(
                deck.x + (!high && horizontal ? take : 0),
                deck.y + (!high && !horizontal ? take : 0),
                horizontal ? length - take : deck.width,
                horizontal ? deck.height : length - take,
              );
              rooms.set(
                hall.id,
                mergedRoom(hall, {
                  ...deck,
                  id: deck.id + '-enclosed',
                  boundary: fill,
                }),
              );
              rooms.set(deck.id, {
                ...deck,
                ...polygonBoundingBox(rest),
                boundary: rest,
                area: polygonArea(rest),
              });
              changedBoundaries = true;
              done = true;
              break;
            }
            if (done) break;
          }
        }
      }
    }
    const studies = members().filter((r) => r.type === RoomType.Study);
    if (!config.includeStudyRoom) {
      for (const study of studies) {
        const candidates = floor.walls
          .filter((w) => w.roomIds.includes(study.id))
          .sort(
            (a, b) =>
              Math.hypot(
                b.endPoint.x - b.startPoint.x,
                b.endPoint.y - b.startPoint.y,
              ) -
              Math.hypot(
                a.endPoint.x - a.startPoint.x,
                a.endPoint.y - a.startPoint.y,
              ),
          )
          .flatMap((w) => w.roomIds.map((id) => rooms.get(resolve(id))))
          .filter(
            (r) =>
              r?.unitId === unit.id &&
              (r.type === RoomType.Living || r.type === RoomType.Bedroom),
          );
        const target = candidates[0];
        if (target) {
          absorb(target, study);
          continue;
        }
        // A morning alcove beyond a dedicated dining hall shares no bedroom wall.
        // Extend dining into the alcove and transfer the same area to the adjoining living hall.
        const din = dining && rooms.get(dining.id),
          liv = living && rooms.get(living.id);
        const seam =
          din &&
          liv &&
          floor.walls.find(
            (w) => w.roomIds.includes(din.id) && w.roomIds.includes(liv.id),
          );
        if (!din || !liv || !seam)
          throw new Error(
            `No adjoining public space can absorb the study in ${unit.id}.`,
          );
        const joined = mergedRoom(din, study);
        const alongX = Math.abs(seam.startPoint.x - seam.endPoint.x) < 1;
        const coord = (p: { x: number; y: number }) => (alongX ? p.x : p.y);
        const edge = coord(seam.startPoint);
        const sign =
          (alongX ? din.x + din.width / 2 : din.y + din.height / 2) > edge
            ? 1
            : -1;
        const distance = (p: { x: number; y: number }) =>
          sign * (coord(p) - edge);
        const goal = polygonArea(study.boundary);
        let lo = 0,
          hi = Math.max(...joined.boundary.points.map(distance));
        for (let i = 0; i < 40; i++) {
          const depth = (lo + hi) / 2;
          if (
            polygonArea(
              clipResidentialHalfPlane(
                joined.boundary,
                (p) => depth - distance(p),
              ),
            ) < goal
          )
            lo = depth;
          else hi = depth;
        }
        const depth = Math.round((hi + lo) / 2);
        const strip = clipResidentialHalfPlane(
          joined.boundary,
          (p) => depth - distance(p),
        );
        const rest = clipResidentialHalfPlane(
          joined.boundary,
          (p) => distance(p) - depth,
        );
        const clean = (points: typeof strip.points) =>
          points.filter((p, i) => {
            const a = points[(i + points.length - 1) % points.length]!;
            return Math.hypot(p.x - a.x, p.y - a.y) > 0.01;
          });
        const expanded = mergedRoom(liv, {
          ...study,
          id: study.id + '-strip',
          boundary: { points: clean(strip.points) },
        });
        rooms.set(liv.id, expanded);
        rooms.set(din.id, {
          ...din,
          ...polygonBoundingBox(rest),
          boundary: { points: clean(rest.points) },
          area: polygonArea(rest),
        });
        replacement.set(study.id, din.id);
        rooms.delete(study.id);
      }
    } else if (!studies.length) {
      const lounge = members().find((r) => r.type === RoomType.Living);
      if (!lounge)
        throw new Error('A study requires a flat with a living hall.');
      // Preserve all existing entrances. Slice only an unused end of a rectangular public room.
      const hosts = members().filter((r) =>
        [RoomType.Living, RoomType.Dining, RoomType.FamilyLiving].includes(
          r.type,
        ),
      );
      let created = false;
      for (const host of hosts) {
        if (Math.abs(host.width * host.height - polygonArea(host.boundary)) > 1)
          continue;
        for (const horizontal of [true, false]) {
          const span = horizontal ? host.width : host.height,
            cross = horizontal ? host.height : host.width;
          if (span < 5200 || cross < 2400) continue;
          for (const high of [true, false]) {
            const depth = Math.max(
              2200,
              Math.min(3000, Math.floor(span * 0.4)),
            );
            const start = horizontal ? host.x : host.y;
            const cut = high ? start + span - depth : start + depth;
            const blocked = floor.doors
              .filter((d) =>
                d.connectsRooms.some((id) => resolve(id) === host.id),
              )
              .some((d) => {
                const along = horizontal ? d.position.x : d.position.y;
                return high
                  ? along + d.width / 2 + 150 > cut
                  : along - d.width / 2 - 150 < cut;
              });
            if (blocked) continue;
            const cell = (lo: number, length: number) =>
              horizontal
                ? rectToPolygon(lo, host.y, length, cross)
                : rectToPolygon(host.x, lo, cross, length);
            const boundary = cell(high ? cut : start, depth);
            const rest = cell(high ? start : cut, span - depth);
            const study = {
              ...host,
              ...polygonBoundingBox(boundary),
              id: host.id + '-study',
              name: 'Study / Home Office',
              boundary,
              area: polygonArea(boundary),
              planningZone: 'PRIVATE' as const,
              type: RoomType.Study,
            };
            rooms.set(study.id, study);
            rooms.set(host.id, {
              ...host,
              ...polygonBoundingBox(rest),
              boundary: rest,
              area: polygonArea(rest),
            });
            const pos = horizontal
              ? { x: cut, y: host.y + 600 }
              : { x: host.x + 600, y: cut };
            addedDoors.push({
              id: study.id + '-door',
              wallId: '',
              floorId: floor.id,
              position: pos,
              width: 900,
              height: 2100,
              type: DoorType.Single,
              swingDirection: SwingDirection.Inward,
              connectsRooms: [host.id, study.id],
            });
            created = true;
            break;
          }
          if (created) break;
        }
        if (created) break;
      }
      if (!created)
        throw new Error(
          `No independently accessible study fits in ${unit.id}. Increase the plot or adjust the flat mix.`,
        );
    }
    const circulation = members().filter(r => r.type === RoomType.Corridor || r.type === RoomType.Foyer);
    // Merge touching passage polygons only across an existing open connection.
    // Branches remain part of the same foyer and retain all bedroom entrances.
    for (const passage of circulation) {
      const a = rooms.get(resolve(passage.id));
      if (!a || (a.type !== RoomType.Corridor && a.type !== RoomType.Foyer)) continue;
      for (const link of floor.doors.filter(d=>d.type === DoorType.OpenPassage && d.connectsRooms.includes(passage.id))) {
        const adjacent = link.connectsRooms.find(id=>id!==passage.id);
        const b = adjacent && rooms.get(resolve(adjacent));
        if (!b || a.id===b.id || b.unitId!==unit.id || !circulation.some(r=>r.id===b.id)) continue;
        const current=rooms.get(a.id);
        if (current) absorb(current,b,current.name.replace(/(?:Entrance\s+)?(?:Internal Passage|Bedroom Landing|Bedroom Passage|Passage|Foyer).*$/i, 'Entrance Foyer'));
      }
    }
    if (living && usesExtendedLivingTerrace(config)) {
      const hall = rooms.get(living.id)!;
      const neighbours = floor.doors.flatMap(d => {
        const ids=d.connectsRooms.map(resolve);
        if (!ids.includes(hall.id)) return [];
        const other=ids.find(key=>key!==hall.id);
        const room=other && rooms.get(other);
        return room?[{room,width:d.width}]:[];
      });
      const adjusted=extendLivingTerrace(hall,members(),neighbours,unit.unitType==='4BHK'?62:48);
      if(adjusted){
        for(const r of adjusted) rooms.set(r.id,r);
        changedBoundaries=true;
      }
    }
  }
  if (!replacement.size && !addedDoors.length && !changedBoundaries)
    return floor;
  // A gallery assembled from several rectangles can retain a vertex at
  // an old seam. Do not split a straight bedroom frontage at that seam.
  // The wall generator still splits at real junctions with other rooms.
  const updatedRooms = [...rooms.values()].map(r => {
    if (config.areaMode !== 'auto_built_up' || config.structuralLayoutMode === 'PROVISIONAL_EXISTING_PROFILE' ||
        !r.unitId || r.type !== RoomType.Corridor) return r;
    const points = r.boundary.points.filter((p, i, ring) => {
      const a = ring[(i + ring.length - 1) % ring.length]!;
      const b = ring[(i + 1) % ring.length]!;
      return !(a.x === p.x && b.x === p.x && (p.y - a.y) * (b.y - p.y) > 0 ||
        a.y === p.y && b.y === p.y && (p.x - a.x) * (b.x - p.x) > 0);
    });
    if (points.length === r.boundary.points.length || points.length < 3 ||
        polygonArea({ points }) !== polygonArea(r.boundary)) return r;
    return { ...r, boundary: { points } };
  });
  const walls = generateApartmentWalls(
    updatedRooms,
    floor.id,
    floor.boundary,
    true,
    config.architectureOptions?.guardHeightMm,
  );
  const mappedDoors = [...floor.doors, ...addedDoors].flatMap((d) => {
    const connectsRooms: [string, string] = [
      resolve(d.connectsRooms[0]),
      resolve(d.connectsRooms[1]),
    ];
    if (connectsRooms[0] === connectsRooms[1]) return [];
    const owners = connectsRooms.filter((id) => rooms.has(id));
    const host = walls.find(
      (w) =>
        owners.every((id) => w.roomIds.includes(id)) &&
        openingFitsApartmentWall(w, d.position, d.width),
    );
    if (!host) {
      const alternate = walls
        .filter(
          (w) =>
            owners.length === 2 && owners.every((id) => w.roomIds.includes(id)),
        )
        .sort(
          (a, b) =>
            Math.hypot(
              b.endPoint.x - b.startPoint.x,
              b.endPoint.y - b.startPoint.y,
            ) -
            Math.hypot(
              a.endPoint.x - a.startPoint.x,
              a.endPoint.y - a.startPoint.y,
            ),
        )[0];
      if (!alternate) return [];
      const position = {
        x: (alternate.startPoint.x + alternate.endPoint.x) / 2,
        y: (alternate.startPoint.y + alternate.endPoint.y) / 2,
      };
      const width =
        d.type === DoorType.Sliding
          ? Math.min(
              d.width,
              Math.hypot(
                alternate.endPoint.x - alternate.startPoint.x,
                alternate.endPoint.y - alternate.startPoint.y,
              ) - 200,
            )
          : d.width;
      if (
        (width < 900 && d.type === DoorType.Sliding) ||
        !openingFitsApartmentWall(alternate, position, width)
      )
        return [];
      return [{ ...d, connectsRooms, position, width, wallId: alternate.id }];
    }
    return [{ ...d, connectsRooms, wallId: host.id }];
  });
  // A study absorbed into a bedroom can leave an extra kitchen-to-bedroom
  // door. Retain it only if the bedroom still depends on it for public access.
  const doors = mappedDoors.filter((d) => {
    const [first, second] = d.connectsRooms.map((id) => rooms.get(id));
    const bedroom =
      first?.type === RoomType.Bedroom
        ? first
        : second?.type === RoomType.Bedroom
          ? second
          : undefined;
    if (
      !bedroom ||
      (first?.type !== RoomType.Kitchen && second?.type !== RoomType.Kitchen)
    )
      return true;
    const visited = new Set([bedroom.id]);
    const queue = [bedroom.id];
    while (queue.length) {
      const id = queue.pop()!;
      for (const entry of mappedDoors) {
        if (entry === d || !entry.connectsRooms.includes(id)) continue;
        const neighbour = rooms.get(
          entry.connectsRooms.find((key) => key !== id)!,
        );
        if (
          !neighbour ||
          visited.has(neighbour.id) ||
          neighbour.unitId !== bedroom.unitId
        )
          continue;
        if (
          neighbour.type === RoomType.Living ||
          neighbour.type === RoomType.Dining
        )
          return false;
        if (
          neighbour.type === RoomType.Foyer ||
          neighbour.type === RoomType.Corridor
        ) {
          visited.add(neighbour.id);
          queue.push(neighbour.id);
        }
      }
    }
    return true;
  });
  const windows = floor.windows.flatMap((w) => {
    const host = walls.find(
      (h) =>
        openingFitsApartmentWall(h, w.position, w.width) &&
        (h.roomIds.includes(resolve(w.roomId)) ||
          h.roomIds.includes(resolve(w.roomId) + '-study')),
    );
    if (!host) return [];
    return [
      {
        ...w,
        wallId: host.id,
        roomId: host.roomIds.includes(resolve(w.roomId))
          ? resolve(w.roomId)
          : resolve(w.roomId) + '-study',
      },
    ];
  });
  const used = new Set([...doors, ...windows].map((o) => o.wallId));
  return {
    ...floor,
    rooms: updatedRooms,
    doors,
    windows,
    walls: walls.map((w) => ({ ...w, hasOpening: used.has(w.id) })),
  };
}
