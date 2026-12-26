import clip, { type Ring } from "polygon-clipping";
import {
  DoorType,
  RoomType,
  type Floor,
  type Room,
  type MultiSheetApartmentConfig,
  type Polygon,
} from "@ai-floor-planner/core";
import {
  polygonArea,
  polygonBoundingBox,
  polygonIntersectionArea,
  orientedDimensions,
} from "@ai-floor-planner/geometry-engine";
import { frameApartment } from "./wing-frame-floor";
import { frameWallsAndDoors, type FrameLink } from "./frame-openings";
import { frontage } from "./living-terrace";
import { shareBedroomFrontage } from "./bedroom-frontage";

/** Fit apartments within the actual bays of the structural partition. Keep
 * the core, shared galleries and other units in their original positions. */
export function refitRectangularWingBays(
  floor: Floor,
  config: MultiSheetApartmentConfig,
) {
  const units = floor.apartmentUnits;
  if (!units?.length) return floor;
  // Shared shafts inside a unit box are superseded by the refitted bays,
  // which carry their own ducts; insertInterflatCourt re-cuts courts later.
  const common = floor.rooms.filter(
    (r) =>
      !r.unitId &&
      !units.some((u) => r.id.includes(u.id + "__")) &&
      !(
        r.type === RoomType.ServiceShaft &&
        units.some((u) => polygonIntersectionArea(r.boundary, u.boundary) > 1)
      ),
  );
  const commonIds = new Set(common.map((r) => r.id));
  const rooms: Room[] = [...common];
  const links: FrameLink[] = floor.doors
    .filter((d) => d.connectsRooms.every((id) => commonIds.has(id)))
    .map((d) => ({
      a: d.connectsRooms[0],
      b: d.connectsRooms[1],
      type: d.type,
      width: d.width,
      id: d.id,
    }));
  const bayOwners = new Map(floor.rooms.map((r) => [r.id, r]));
  for (const [index, unit] of units.entries()) {
    const box = polygonBoundingBox(unit.boundary),
      { x, y, width: w, height: h } = box;
    if (Math.abs(w * h - polygonArea(unit.boundary)) > 1) return floor;
    const entries = floor.doors.flatMap((d) => {
      const pair = d.connectsRooms.map((id) => bayOwners.get(id));
      const landing = pair.find(
        (r) =>
          r &&
          !r.unitId &&
          (r.type === RoomType.Corridor || r.type === RoomType.Foyer),
      );
      return landing && pair.some((r) => r?.unitId === unit.id)
        ? [landing]
        : [];
    });
    const outside = floor.walls
      .filter(
        (w) =>
          (w.wallUse === "EXTERNAL" ||
            w.roomIds.length === 1 ||
            w.roomIds.some((id) => bayOwners.get(id)?.openToSky)) &&
          w.roomIds.some((id) => bayOwners.get(id)?.unitId === unit.id),
      )
      .map((w) => ({ points: [w.startPoint, w.endPoint] }));
    let best:
      | { bay: ReturnType<typeof frameApartment>; score: number; landing: Room }
      | undefined;
    for (const rotated of [false, true]) {
      const depth = rotated ? h : w,
        span = rotated ? w : h;
      if (depth < 9500 || span < 6000 || depth > 24000 || span > 15500)
        continue;
      for (const flipX of [false, true])
        for (const flipY of [false, true])
          for (const paired of [true, false]) {
            const map = (u: number, v: number) => ({
              x: x + (flipX ? w : 0) + (flipX ? -1 : 1) * (rotated ? v : u),
              y: y + (flipY ? h : 0) + (flipY ? -1 : 1) * (rotated ? u : v),
            });
            let bay: ReturnType<typeof frameApartment>;
            try {
              bay = frameApartment(
              floor,
              config,
              index,
              depth,
              span,
              map,
              paired,
              );
            } catch (error) {
              if (error instanceof Error && /WALL_TOPOLOGY_INVALID|Room merge would change/.test(error.message)) continue;
              throw error;
            }
            // The local slicer has no neighbouring apartments. Restore a bedroom's
            // full area when its optional balcony faces a party wall on this floor.
            for (const deck of [...bay.rooms]) {
              if (
                deck.type !== RoomType.Balcony ||
                outside.some((w) => frontage(w, deck.boundary) > 600)
              )
                continue;
              const access = bay.doors.filter((d) =>
                d.connectsRooms.includes(deck.id),
              );
              if (access.length !== 1) continue;
              const bed = bay.rooms.find(
                (r) =>
                  r.type === RoomType.Bedroom &&
                  access[0]!.connectsRooms.includes(r.id),
              );
              if (!bed) continue;
              const ring = (p: Polygon): Ring =>
                p.points.map((v) => [v.x, v.y]);
              const joined = clip.union(
                [ring(bed.boundary)],
                [ring(deck.boundary)],
              );
              if (joined.length !== 1 || joined[0]!.length !== 1) continue;
              const boundary = {
                points: joined[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })),
              };
              Object.assign(bed, {
                ...polygonBoundingBox(boundary),
                boundary,
                area: polygonArea(boundary),
              });
              bay.rooms.splice(bay.rooms.indexOf(deck), 1);
              bay.doors = bay.doors.filter(
                (d) => !d.connectsRooms.includes(deck.id),
              );
            }
            const living = bay.rooms.find((r) => r.id === bay.livingId)!;
            const landing = entries.find(
              (r) => frontage(r.boundary, living.boundary) >= 1200,
            );
            if (!landing) continue;
            let score = 0;
            for (const r of bay.rooms) {
              const dim = orientedDimensions(r.boundary),
                aspect = dim.longDim / Math.max(1, dim.shortDim);
              if (polygonArea(r.boundary) < 1 || r.width < 1 || r.height < 1) {
                score -= 500;
                continue;
              }
              if (
                r.spaceUse === "OUTDOOR" &&
                !outside.some((w) => frontage(w, r.boundary) >= 600)
              )
                score -= 200;
              if (
                ![
                  RoomType.Living,
                  RoomType.Bedroom,
                  RoomType.Bathroom,
                  RoomType.Kitchen,
                ].includes(r.type)
              )
                continue;
              if (
                r.type === RoomType.Bedroom &&
                dim.shortDim < 2850
              )
                score -= 300;
              score -= Math.max(0, aspect - 1.84) * 20;
              if (
                r.type === RoomType.Living &&
                (r.area < 16e6 || r.area > 48e6)
              )
                score -= 100;
              const open: Polygon[] = [
                ...outside,
                ...bay.rooms
                  .filter(
                    (s) =>
                      s.spaceUse === "OUTDOOR" ||
                      (r.type === RoomType.Bathroom &&
                        s.type === RoomType.ServiceShaft),
                  )
                  .map((s) => s.boundary),
              ];
              // Missing exterior/balcony/shaft frontage on a habitable room is a
              // hard habitability failure, not a soft sizing preference. It must
              // outweigh the soft living-area cap (-100) so a landlocked bedroom
              // never beats a fully daylit alternative.
              if (!open.some((b) => frontage(b, r.boundary) >= 800))
                score -= 250;
            }
            if (!best || score > best.score) best = { bay, score, landing };
          }
    }
    if (!best) return floor;
    if (config.areaMode === "auto_built_up" && config.structuralLayoutMode !== "PROVISIONAL_EXISTING_PROFILE" &&
        (config.buildingShape === "o_shape_donut" || config.buildingShape === "cruciform_plus")) {
      // Refitting removes the old partitions. A continuous exterior edge
      // can span several original walls and the former balcony opening.
      const ring = config.buildingShape === "o_shape_donut";
      best.bay.rooms = [...shareBedroomFrontage(best.bay.rooms, best.bay.doors,
        ring ? [...outside, floor.boundary] : outside, ring)];
    }
    rooms.push(...best.bay.rooms);
    if (best.bay.prayerLink) links.push(best.bay.prayerLink);
    for (const d of best.bay.doors)
      links.push({
        id: d.id,
        a: d.connectsRooms[0],
        b: d.connectsRooms[1],
        preferredRun: d.connectsRooms.some(id => id.endsWith("__balcony")) ? best.bay.balconyFront : undefined,
        width: d.width,
        type: d.type,
      });
    links.push({
      id: "entry_" + unit.id,
      a: best.bay.livingId,
      b: best.landing.id,
      type: DoorType.Single,
      width: 1000,
    });
  }
  const { walls, doors } = frameWallsAndDoors(
    floor,
    floor.boundary,
    rooms,
    links,
  );
  return { ...floor, rooms, walls, doors, windows: [] };
}
