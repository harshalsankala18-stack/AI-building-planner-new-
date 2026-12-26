import { isPhysicalBoundary } from '@ai-floor-planner/core';
import { visitPlanarCells } from "./planar-cells";
import type { Floor, Room } from "@ai-floor-planner/core";
import { polygonArea, polygonBoundingBox } from "./polygon";
import { wallToPolygon } from "./walls";

// Typical stories share coordinates, but not entity IDs. Cache only the
// coordinate integration; rebuild ID-bearing ledgers and balcony access below.
const planarIntegrations = new Map<string, {
  supported: boolean;
  totals: Record<string, number>;
  roomAreas: number[];
}>();

const isPhysicalThroughVoid = (rm: Room): boolean =>
  rm.spaceUse === 'VOID' ||
  rm.architecturalRole === 'OPEN_TO_SKY_VOID' ||
  rm.type === 'ots' ||
  (rm.openToSky === true &&
    Boolean(rm.tags?.includes('shaft:interflat') || rm.tags?.includes('shaft:ots')));

/** Disjoint, clipped planar cells measure the union of walls exactly once.
 * Orthogonal cells retain their historical accounting; skewed simple polygons use an exact straight-edge arrangement.
 * Areas are mm2; boundaries are centreline cells, usable area excludes wall solids.
 */
export function measureApartmentAreaLedger(floor: Floor) {
  const bounds = polygonBoundingBox(floor.boundary);
  // Walls wholly outside the accounting envelope contribute no clipped area.
  // Their skewed edges must not subdivide unrelated orthogonal interior cells.
  const wallPolygons = floor.walls.filter(isPhysicalBoundary).map(wallToPolygon).filter(p => {
    const wall = polygonBoundingBox(p);
    return !(wall.x + wall.width <= bounds.x || wall.x >= bounds.x + bounds.width ||
      wall.y + wall.height <= bounds.y || wall.y >= bounds.y + bounds.height);
  });
  const polys = [
    floor.boundary,
    ...(floor.voidBoundaries ?? []),
    ...floor.rooms.map((r) => r.boundary),
    ...wallPolygons,
  ];
  const orthogonal = polys.every(
    (p) =>
      p.points.length >= 3 &&
      p.points.every((pt, i) => {
        const next = p.points[(i + 1) % p.points.length]!;
        return (
          Number.isFinite(pt.x) &&
          Number.isFinite(pt.y) &&
          (pt.x === next.x || pt.y === next.y)
        );
      }),
  );
  const roomUsable: Record<string, number> = {};
  const totals = {
    unitUsable: 0,
    balcony: 0,
    core: 0,
    common: 0,
    service: 0,
    wall: 0,
    void: 0,
    unassigned: 0,
    overlap: 0,
    roomVoidOverlap: 0,
  };
  const firstRoom = 1 + (floor.voidBoundaries?.length ?? 0);
  const firstWall = firstRoom + floor.rooms.length;
  const integrationKey = JSON.stringify([
    polys,
    floor.rooms.map(r => [isPhysicalThroughVoid(r) ? 'VOID' : (r.spaceUse ?? roomSpaceUse(r)), Boolean(r.unitId)]),
  ]);
  const previous = planarIntegrations.get(integrationKey);
  const supported = previous?.supported ?? visitPlanarCells(polys, (_x, _y, a, inside) => {
    if (!inside.has(0)) return;
    let wall = false, hole = false, ownerCount = 0, hasNonVoidOwner = false, firstOwner = Infinity;
    for (const index of inside) {
      if (index >= firstWall) wall = true;
      else if (index >= firstRoom) {
        const rm = floor.rooms[index - firstRoom]!;
        if (!isPhysicalThroughVoid(rm)) hasNonVoidOwner = true;
        ownerCount++;
        firstOwner = Math.min(firstOwner, index - firstRoom);
      } else if (index !== 0) hole = true;
    }
    if (hasNonVoidOwner && hole) totals.roomVoidOverlap += a;
    if (ownerCount > 1) totals.overlap += a;
    if (wall) {
      totals.wall += a;
      return;
    }
    if (hole) {
      totals.void += a;
      return;
    }
    const r = floor.rooms[firstOwner];
    if (!r) {
      totals.unassigned += a;
      return;
    }
    roomUsable[r.id] = (roomUsable[r.id] ?? 0) + a;
    const use = isPhysicalThroughVoid(r) ? 'VOID' : (r.spaceUse ?? roomSpaceUse(r));
    const category =
      use === "VOID"
        ? "void"
        : use === "OUTDOOR"
        ? "balcony"
        : use === "CORE"
          ? "core"
          : use === "COMMON"
            ? "common"
            : use === "SERVICE"
              ? "service"
              : r.unitId
                ? "unitUsable"
                : "unassigned";
    totals[category] += a;
  }, orthogonal);
  if (previous) {
    Object.assign(totals, previous.totals);
    floor.rooms.forEach((r,i) => { roomUsable[r.id] = previous.roomAreas[i] ?? 0; });
  } else if (supported) {
    if (planarIntegrations.size >= 32) planarIntegrations.delete(planarIntegrations.keys().next().value!);
    planarIntegrations.set(integrationKey, {
      supported, totals: {...totals}, roomAreas: floor.rooms.map(r => roomUsable[r.id] ?? 0),
    });
  }
  const gross = polygonArea(floor.boundary);
  const accounted =
    totals.unitUsable +
    totals.balcony +
    totals.core +
    totals.common +
    totals.service +
    totals.wall +
    totals.void +
    totals.unassigned;
  const unitBuiltUp: Record<string, number> = {};
  for (const u of floor.apartmentUnits ?? [])
    unitBuiltUp[u.id] = polygonArea(u.boundary);
  const balconies = floor.rooms
    .filter((r) => r.spaceUse === "OUTDOOR" || r.type === "balcony")
    .map((r) => ({
      id: r.id,
      unitId: r.unitId,
      boundary: r.boundary,
      area: roomUsable[r.id] ?? 0,
      grossArea: polygonArea(r.boundary),
      usableDepth: Math.min(r.width, r.height) - 230,
      usableWidth: Math.max(r.width, r.height) - 230,
      accessDoorIds: floor.doors
        .filter((d) => d.connectsRooms.includes(r.id))
        .map((d) => d.id),
      adjacentRoomIds: floor.doors
        .filter((d) => d.connectsRooms.includes(r.id))
        .flatMap((d) => d.connectsRooms.filter((id) => id !== r.id)),
    }));
  return {
    supported,
    units: "mm2",
    convention: "CENTRELINE_CELLS_MINUS_CLIPPED_WALL_UNION",
    gross,
    ...totals,
    accounted,
    delta: gross - accounted,
    roomUsable,
    unitBuiltUp,
    balconies,
  };
}

/** Measure projected occupied area once even when invalid input overlaps. */
export function measureOccupiedFootprint(floor: Floor, envelope: {w:number;h:number}): Floor['footprintMetrics'] {
  const polygons = floor.rooms.filter(r=>!r.openToSky && r.spaceUse !== 'VOID' &&
    r.architecturalRole !== 'OPEN_TO_SKY_VOID').map(r=>r.boundary);
  if (!polygons.length || envelope.w<=0 || envelope.h<=0) return undefined;
  let area = 0;
  const supported = visitPlanarCells(polygons,(_x,_y,cell,inside)=>{
    if (inside.size) area+=cell;
  });
  if (!supported) return undefined;
  const box = polygonBoundingBox({points:polygons.flatMap(p=>p.points)});
  return {
    spanWidthPct:100*box.width/envelope.w,
    spanDepthPct:100*box.height/envelope.h,
    occupiedAreaM2:area/1e6,
    occupiedAreaPct:100*area/(envelope.w*envelope.h),
  };
}

export function roomSpaceUse(room: Room): NonNullable<Room["spaceUse"]> {
  if (room.type === "balcony") return "OUTDOOR";
  if (room.unitId) return "UNIT";
  if (room.type === "service_shaft") return "SERVICE";
  if (room.type === "lift" || room.type === "staircase") return "CORE";
  return "COMMON";
}
