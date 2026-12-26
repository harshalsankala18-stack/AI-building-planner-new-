import {
  SwingDirection,
  type DoorType,
  type Door,
  type Floor,
  type Room,
  type Polygon,
} from "@ai-floor-planner/core";
import { generateApartmentWalls } from "@ai-floor-planner/geometry-engine";
import { wallOwners } from "./radial-apartment-floor";

export type FrameLink = {
  a: string;
  b: string;
  type: DoorType;
  width: number;
  id: string;
  preferredRun?: number;
};
export function frameWallsAndDoors(
  floor: Floor,
  outline: Polygon,
  rooms: Room[],
  links: FrameLink[],
  guardHeightMm = 1100,
) {
  const owners = new Map(rooms.map((r) => [r.id, r]));
  const walls = generateApartmentWalls(
    wallOwners(rooms),
    floor.id,
    outline,
    true,
    guardHeightMm,
  ).map((w) => {
    const adjacent = w.roomIds.map((id) => owners.get(id));
    if (!adjacent.some((r) => r?.tags.includes("circulation:open-gallery")))
      return w;
    if (adjacent.some((r) => r?.spaceUse === "UNIT"))
      return {
        ...w,
        wallUse: "EXTERNAL" as const,
        boundaryRole: "FULL_HEIGHT_WALL" as const,
      };
    // An open-air gallery has a physical edge at its exposed perimeter.
    // Only a seam between two gallery cells is open for through circulation.
    // The canonical parapet role carries through to CAD and the scene solid.
    if (adjacent.every((r) => r?.tags.includes("circulation:open-gallery")))
      return adjacent.length === 1
        ? { ...w, boundaryRole: "PARAPET" as const, wallUse: "PARAPET" as const, heightMm: guardHeightMm }
        : { ...w, boundaryRole: "OPEN_BOUNDARY" as const };
    return w;
  });
  // After a room merge two links can share both owners. Each host below
  // receives one centred opening, so retain the wider request for that pair.
  const unique = new Map<string, FrameLink>();
  for (const link of links) {
    const key = JSON.stringify([link.a, link.b].sort());
    if ((unique.get(key)?.width ?? 0) < link.width) unique.set(key, link);
  }
  const doors: Door[] = [...unique.values()].flatMap(({ a, b, type, width, id, preferredRun }) => {
    const host = walls
      .filter((w) => w.roomIds.includes(a) && w.roomIds.includes(b))
      .map((w) => ({
        w,
        length: Math.hypot(
          w.endPoint.x - w.startPoint.x,
          w.endPoint.y - w.startPoint.y,
        ),
      }))
      .sort((a, b) => {
        // Preserve the original slider orientation on a relocated balcony.
        if (preferredRun && preferredRun >= width + 300) {
          const match = Number(b.length === preferredRun) - Number(a.length === preferredRun);
          if (match) return match;
        }
        return b.length - a.length;
      })[0];
    if (!host || host.length < 900) return [];
    const { startPoint: p, endPoint: q } = host.w;
    return [
      {
        id,
        wallId: host.w.id,
        floorId: floor.id,
        type,
        width: Math.min(width, Math.floor(host.length - 200)),
        height: 2100,
        position: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
        positionReference: "CENTER",
        openingGeometryVersion: 1,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [a, b],
      },
    ];
  });
  return { walls, doors };
}
