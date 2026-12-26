import {
  Direction,
  DoorType,
  StairType,
  SwingDirection,
  type Building,
  type CanonicalStaircase,
  type Floor,
  type Room,
  type Wall,
} from "@ai-floor-planner/core";
import {
  proposeArchitecturalStair,
  projectOnSegment,
  computeDoorSwingPolygon,
  containsPolygon,
} from "@ai-floor-planner/geometry-engine";
const stairRoom = (r: Room) =>
  ["STAIR_ENCLOSURE", "PROTECTED_STAIR_ENCLOSURE", "STAIR_MUMTY"].includes(
    r.architecturalRole ?? "",
  );
const coreKey = (r: Room) =>
  r.boundary.points
    .map((p) => `${p.x},${p.y}`)
    .sort()
    .join(";");
const accessRoleRank = (role?: string) => {
  switch (role) {
    case "OPEN_CIRCULATION": return 0;
    case "LIFT_LOBBY": return 1;
    case "OPEN_TERRACE": return 2;
    case "VEHICLE_AISLE": return 3;
    case "PARKING_AREA": return 4;
    case "ROOF_EQUIPMENT_ZONE": return 5;
    default: return 9;
  }
};
const accessHosts = (f: Floor, r: Room, minLen = 1200) =>
  f.walls
    .filter(
      (w) =>
        w.roomIds.includes(r.id) &&
        Math.hypot(
          w.endPoint.x - w.startPoint.x,
          w.endPoint.y - w.startPoint.y,
        ) >= minLen &&
        w.roomIds.some((id) =>
          f.rooms.some(
            (q) =>
              q.id === id && accessRoleRank(q.architecturalRole) < 9,
          ),
        ),
    )
    .sort((a, b) => {
      const ra = accessRoleRank(f.rooms.find((q) => q.id !== r.id && a.roomIds.includes(q.id))?.architecturalRole);
      const rb = accessRoleRank(f.rooms.find((q) => q.id !== r.id && b.roomIds.includes(q.id))?.architecturalRole);
      return ra - rb;
    });
const hostFits = (w: Wall, p: { x: number; y: number }, minMargin = 600) => {
  const hit = projectOnSegment(p, w.startPoint, w.endPoint);
  const effMargin = Math.min(minMargin, hit ? hit.length * 0.45 : minMargin);
  return (
    !!hit &&
    hit.distance < 0.001 &&
    hit.along >= effMargin - 0.001 &&
    hit.along <= hit.length - effMargin + 0.001
  );
};
/** New-generation finalization only. Loading historical projects never invokes this. */
export function coordinateArchitecturalStairs(building: Building, targetFlightWidth = 1200): Building {
  const ordered = [...building.floors].sort((a, b) => a.level - b.level);
  const elevations = new Map<string, number>();
  let z = 0;
  for (const f of ordered) {
    const at = f.elevationMm ?? z;
    elevations.set(f.id, at);
    z = at + f.floorHeight;
  }
  const templates = new Map<string, { x: number; y: number }>();
  // Solve a common access interval across every level before choosing any floor host.
  const groups = new Map<string, { room: Room; hosts: Wall[] }[]>();
  for (const f of ordered)
    for (const r of f.rooms.filter(stairRoom)) {
      const key = coreKey(r);
      groups.set(key, [
        ...(groups.get(key) ?? []),
        { room: r, hosts: accessHosts(f, r) },
      ]);
    }
  for (const [key, group] of groups) {
    const room = group[0]!.room,
      preferredHorizontal = room.width <= room.height;
    const solveForMinLen = (minLen: number, minMargin: number) => {
      const lenGroups = group.map((g) => ({
        room: g.room,
        hosts: minLen === 1200 ? g.hosts : accessHosts(ordered.find((f) => f.id === g.room.floorId)!, g.room, minLen),
      }));
      const seeds = lenGroups
        .flatMap((g) => g.hosts)
        .sort(
          (a, b) =>
            Number(
              Math.abs(b.startPoint.y - b.endPoint.y) < 0.001 ===
                preferredHorizontal,
            ) -
            Number(
              Math.abs(a.startPoint.y - a.endPoint.y) < 0.001 ===
                preferredHorizontal,
            ),
        );
      const candidates = seeds.flatMap((w) => {
        const hit = projectOnSegment(w.startPoint, w.startPoint, w.endPoint)!;
        const inset = w.thickness / 2;
        const endOffset = Math.min(hit.length / 2, Math.max(minMargin, Math.max(inset, 100) + minMargin));
        const alongRoom = Math.hypot(
          w.endPoint.x - w.startPoint.x,
          w.endPoint.y - w.startPoint.y,
        );
        const otherDim =
          Math.abs(w.startPoint.y - w.endPoint.y) < 0.001
            ? room.height
            : room.width;
        const preferLandingEnd = alongRoom > otherDim * 1.15;
        const ends =
          hit.length >= minMargin * 2
            ? [hit.pointAt(endOffset), hit.pointAt(hit.length - endOffset)]
            : [];
        return preferLandingEnd
          ? [...ends, hit.pointAt(hit.length / 2)]
          : [hit.pointAt(hit.length / 2), ...ends];
      });
      return candidates.find((p) =>
        lenGroups.every((g) => g.hosts.some((w) => hostFits(w, p, minMargin))),
      );
    };
    const point = solveForMinLen(1200, 600) ?? solveForMinLen(900, 450);
    if (!point) throw new Error(`STAIR_ACCESS_NOT_ALIGNED: ${room.id}`);
    templates.set(key, point);
  }
  const incoming = new Map<string, CanonicalStaircase>();
  const floors = ordered.map((f, i) => {
    const lower = ordered[i - 1],
      upper = ordered[i + 1];
    const rise = upper
      ? elevations.get(upper.id)! - elevations.get(f.id)!
      : lower
        ? elevations.get(f.id)! - elevations.get(lower.id)!
        : f.floorHeight;
    let doors = [...f.doors];
    const canonicalStaircases: CanonicalStaircase[] = [];
    const openStairHostWallIds = new Set<string>();
    const stairs = f.rooms.filter(stairRoom).map((r, index) => {
      const key = coreKey(r),
        position = templates.get(key)!;
      const host =
        accessHosts(f, r, 1200).find((w) => hostFits(w, position, 600)) ??
        accessHosts(f, r, 900).find((w) => hostFits(w, position, 450));
      if (!host) throw new Error(`STAIR_ACCESS_HOST_MISSING: ${r.id}`);
      const role = r.architecturalRole;
      const existing = doors.find((d) => d.connectsRooms.includes(r.id));
      const hostHasPhysicalDoor = doors.some(
        (d) => d.wallId === host.id && d.type !== DoorType.OpenPassage,
      );
      if (
        f.floorUse !== 'ROOF' &&
        (role === 'STAIR_ENCLOSURE' || !role) &&
        host.roomIds.length === 2 &&
        !hostHasPhysicalDoor &&
        (!existing || existing.type === DoorType.OpenPassage)
      ) {
        openStairHostWallIds.add(host.id);
      }
      const hostLen = Math.hypot(
        host.endPoint.x - host.startPoint.x,
        host.endPoint.y - host.startPoint.y,
      );
      const maxFitWidth = Math.max(750, Math.floor((hostLen - 200) / 50) * 50);
      let door = {
        ...(existing ?? {}),
        id: existing?.id ?? `${r.id}:access`,
        floorId: f.id,
        wallId: host.id,
        position,
        openingGeometryVersion: 1 as const,
        positionReference: "CENTER" as const,
        width: Math.min(existing?.width ?? 1200, maxFitWidth),
        height: existing?.height ?? 2100,
        type: existing?.type ?? DoorType.OpenPassage,
        swingDirection: existing?.swingDirection ?? SwingDirection.Inward,
        connectsRooms: [
          r.id,
          host.roomIds.find((id) => id !== r.id)!,
        ] as readonly [string, string],
      };
      if (
        ![DoorType.OpenPassage, DoorType.Sliding, DoorType.Folding].includes(
          door.type,
        )
      ) {
        const destination = f.rooms.find(
          (q) => q.id === door.connectsRooms[1],
        )!;
        const chosen = [SwingDirection.Inward, SwingDirection.Outward]
          .map((swingDirection) => ({ ...door, swingDirection }))
          .find((candidate) =>
            containsPolygon(
              destination.boundary,
              computeDoorSwingPolygon(candidate, host),
            ),
          );
        if (!chosen)
          throw new Error(`STAIR_DOOR_CLEARANCE_UNAVAILABLE: ${door.id}`);
        door = chosen;
      }
      doors = existing
        ? doors.map((d) => (d.id === existing.id ? door : d))
        : [...doors, door];
      const old = f.canonicalStaircases?.[index];
      const id = old?.id ?? `${r.id}:stair`;
      // The roof record depicts the flight arriving from below. A thinner
      // mumty wall must not independently resize its treads or landings.
      const arrival = !upper && lower && f.floorUse === 'ROOF' ? incoming.get(key) : undefined;
      if (!upper && lower && f.floorUse === 'ROOF' && arrival?.floorId !== lower.id) {
        throw new Error(`STAIR_ARRIVAL_NOT_ALIGNED: ${r.id}`);
      }
      const canonical = arrival
        ? { ...structuredClone(arrival), id, floorId: f.id, polygon: r.boundary }
        : proposeArchitecturalStair(r, host, rise, id, targetFlightWidth, 175, position);
      incoming.set(key, canonical);
      canonicalStaircases.push(canonical);
      const horizontal = Math.abs(host.startPoint.y - host.endPoint.y) < 0.001;
      return {
        id,
        floorId: f.id,
        type: StairType.UShaped,
        boundary: r.boundary,
        x: r.x,
        y: r.y,
        width: r.width,
        length: r.height,
        direction: horizontal ? Direction.North : Direction.East,
        riserCount: canonical.riserCount,
        riserHeight: rise / canonical.riserCount,
        treadDepth: canonical.treadWidthMm,
        landingWidth: canonical.clearWidthMm,
        connectsFloors: (upper
          ? [f.level, upper.level]
          : lower
            ? [lower.level, f.level]
            : [f.level, f.level + 1]) as readonly [number, number],
        verticalCoreId: `architectural-stair:${key}`,
      };
    });
    return {
      ...f,
      walls: openStairHostWallIds.size
        ? f.walls.map(w =>
            openStairHostWallIds.has(w.id)
              ? { ...w, boundaryRole: 'OPEN_BOUNDARY' as const, heightMm: 0 }
              : w,
          )
        : f.walls,
      elevationMm: elevations.get(f.id),
      // Both generation producers and their bounded repair routines emit centres.
      // This annotation applies only to fresh generation, never saved-project loading.
      doors: doors.map(o => {
        const wall = f.walls.find(w => w.id === o.wallId);
        if (!wall) return o;
        return { ...o, openingGeometryVersion: 1 as const, positionReference: 'CENTER' as const };
      }),
      windows: f.windows.map(o => {
        const wall = f.walls.find(w => w.id === o.wallId);
        if (!wall) return o;
        return { ...o, openingGeometryVersion: 1 as const, positionReference: 'CENTER' as const };
      }),
      stairs,
      canonicalStaircases,
    };
  });
  return {
    ...building,
    floors,
    canonicalStaircases: floors.flatMap((f) => f.canonicalStaircases),
  };
}
