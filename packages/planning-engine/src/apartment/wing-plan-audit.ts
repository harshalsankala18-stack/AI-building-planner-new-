import { RoomType, type Building, type Point } from "@ai-floor-planner/core";
import {
  polygonArea,
  orientedDimensions,
} from "@ai-floor-planner/geometry-engine";

export function auditWingPlan(
  building: Building,
  qualityScore: number,
  redValidationCount: number,
) {
  const violations: string[] = [];
  let maxLivingRoomSqm = 0,
    maxLivingAspectRatio = 0,
    overlappingEntryBadges = 0,
    floatingWindowTagCount = 0;
  for (const floor of building.floors.filter(
    (f) => f.floorUse === "RESIDENTIAL",
  )) {
    const rooms = new Map(floor.rooms.map((r) => [r.id, r]));
    const walls = new Map(floor.walls.map((w) => [w.id, w]));
    const entries: Point[] = [];
    for (const door of floor.doors) {
      const [a, b] = door.connectsRooms.map((id) => rooms.get(id));
      if (
        !a ||
        !b ||
        Boolean(a.unitId) === Boolean(b.unitId) ||
        ![RoomType.Foyer, RoomType.Corridor].includes((a.unitId ? b : a).type)
      )
        continue;
      overlappingEntryBadges += entries.filter(
        (p) => Math.hypot(p.x - door.position.x, p.y - door.position.y) < 1400,
      ).length;
      entries.push(door.position);
    }
    for (const room of floor.rooms.filter(
      (r) => r.unitId && r.type === RoomType.Living,
    )) {
      const { shortDim, longDim } = orientedDimensions(room.boundary);
      const sqm = polygonArea(room.boundary) / 1e6,
        aspect = longDim / shortDim;
      maxLivingRoomSqm = Math.max(maxLivingRoomSqm, sqm);
      maxLivingAspectRatio = Math.max(maxLivingAspectRatio, aspect);
      const limit =
        floor.apartmentUnits?.find((u) => u.id === room.unitId)?.unitType ===
        "4BHK"
          ? 62
          : 48;
      if (sqm > limit + 0.01 || sqm < 15.99 || aspect > 2.201)
        violations.push(
          `${floor.id}/${room.id}: living ${sqm.toFixed(2)} m², aspect ${aspect.toFixed(2)}; required 16–${limit} m² and ≤2.2.`,
        );
    }
    for (const w of floor.windows) {
      const host = walls.get(w.wallId);
      if (!host) {
        floatingWindowTagCount++;
        continue;
      }
      const a = host.startPoint,
        b = host.endPoint,
        len = Math.hypot(b.x - a.x, b.y - a.y);
      const dx = w.position.x - a.x,
        dy = w.position.y - a.y,
        ux = (b.x - a.x) / len,
        uy = (b.y - a.y) / len;
      if (
        !len ||
        Math.abs(dx * uy - dy * ux) > 1 ||
        dx * ux + dy * uy < -1 ||
        dx * ux + dy * uy > len + 1
      ) {
        floatingWindowTagCount++;
      }
    }
  }
  if (qualityScore < 88)
    violations.push(`Quality ${qualityScore}/100; minimum 88.`);
  if (redValidationCount)
    violations.push(`${redValidationCount} validation conflicts.`);
  if (overlappingEntryBadges)
    violations.push(
      `${overlappingEntryBadges} entry pairs closer than 1,400 mm.`,
    );
  if (floatingWindowTagCount)
    violations.push(
      `${floatingWindowTagCount} windows outside their host wall.`,
    );
  return {
    qualityScore,
    maxLivingRoomSqm,
    maxLivingAspectRatio,
    overlappingEntryBadges,
    floatingWindowTagCount,
    redValidationCount,
    violations,
  };
}
