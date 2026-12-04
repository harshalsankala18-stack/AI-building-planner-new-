import clip, { type Ring } from "polygon-clipping";
import {
  DoorType,
  RoomType,
  createColumn,
  indianFloorPlate,
  rectToPolygon,
  type Floor,
  type MultiSheetApartmentConfig,
  type Room,
  type Polygon,
  type WingEnvelope,
} from "@ai-floor-planner/core";
import {
  polygonArea,
  polygonBoundingBox,
} from "@ai-floor-planner/geometry-engine";
import { frameApartment, wingRoom } from "./wing-frame-floor";
import { frameWallsAndDoors, type FrameLink } from "./frame-openings";

const ring = (p: Polygon): Ring => p.points.map((v) => [v.x, v.y]);
const rectangle = (x: number, y: number, w: number, h: number) =>
  ring(rectToPolygon(x, y, w, h));

/** Two opposing pairs of rectangular apartments follow the lobes of the S.
 * The sinusoidal fringe outside each daylight bay forms the curved terraces. */
export function solveSerpentineFloor(
  floor: Floor,
  box: WingEnvelope,
  config: MultiSheetApartmentConfig,
) {
  const { outline } = indianFloorPlate("s_shape_serpentine", box),
    perimeter = ring(outline);
  const width = box.w,
    height = box.h,
    cx = box.x + width / 2,
    cy = box.y + height / 2;
  const coreWidth = 6500,
    gallery = 1400,
    left = cx - coreWidth / 2,
    right = cx + coreWidth / 2;
  const rooms: Room[] = [],
    units: NonNullable<Floor["apartmentUnits"]>[number][] = [],
    links: FrameLink[] = [];
  const add = (id: string, type: RoomType, name: string, boundary: Polygon) => {
    const room = wingRoom(floor, "wing-" + id, type, name, boundary);
    rooms.push(room);
    return room;
  };
  const cut = (mask: Ring) =>
    clip
      .intersection([perimeter], [mask])
      .map((p) => ({ points: p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })) }));
  const link = (
    a: string,
    b: string,
    type: DoorType,
    width: number,
    id = a + "--" + b,
  ) => links.push({ a, b, type, width, id });
  const allX = (x: number, w: number) => rectangle(x, box.y, w, height);
  const centralLeft = left + gallery,
    centralRight = right - gallery;
  const sides = [
    cut(allX(left, gallery))[0]!,
    cut(allX(centralRight, gallery))[0]!,
  ].map((p, i) => {
    const room = add(
      "gallery-" + i,
      RoomType.Corridor,
      "Open Entrance Gallery",
      p,
    );
    return Object.assign(room, {
      architecturalRole: "OPEN_CIRCULATION" as const,
      tags: ["circulation:open-gallery"],
    });
  });
  const spine = (y: number, h: number) =>
    cut(rectangle(centralLeft, y, centralRight - centralLeft, h))[0]!;
  const stair = add(
    "stair",
    RoomType.Staircase,
    "Fire Stair",
    spine(cy - 1250, 2500),
  );
  const lift = add(
    "lift",
    RoomType.Lift,
    "Passenger Lift",
    spine(cy + 1250, 1800),
  );
  const lower = add(
    "cross-gallery",
    RoomType.Corridor,
    "Entrance Lobby",
    spine(box.y, cy - 1250 - box.y),
  );
  const upper = add(
    "upper-gallery",
    RoomType.Corridor,
    "Lift Lobby",
    spine(cy + 3050, box.y + height - cy - 3050),
  );
  for (const crossing of [lower, upper]) {
    Object.assign(crossing, {
      tags: ["circulation:open-gallery"],
      architecturalRole: "OPEN_CIRCULATION",
    });
    for (const side of sides)
      link(side.id, crossing.id, DoorType.OpenPassage, 1800);
  }
  link(stair.id, sides[0]!.id, DoorType.Single, 1000);
  link(lift.id, sides[1]!.id, DoorType.Sliding, 950);
  for (let wing = 0; wing < 2; wing++) {
    const lo = wing === 0 ? box.x : right,
      hi = wing === 0 ? left : box.x + width;
    const strip = cut(allX(lo, hi - lo))[0]!;
    const halfHeight = (height * 0.68) / 2;
    const lowerYs = strip.points
      .filter((p) => p.y < cy + 1 && p.y < box.y + 0.49 * height)
      .map((p) => p.y);
    const upperYs = strip.points
      .filter((p) => p.y > box.y + 0.51 * height)
      .map((p) => p.y);
    const bottom = Math.max(...lowerYs),
      top = Math.min(...upperYs);
    const span = (top - bottom) / 2,
      depth = hi - lo;
    if (span < 6000 || span > halfHeight || depth < 9500)
      throw new RangeError("Serpentine housing bays do not fit the program.");
    for (let side = 0; side < 2; side++) {
      const index = wing * 2 + side,
        near = side === 0 ? bottom : top;
      const map = (u: number, v: number) => ({
        x: wing === 0 ? lo + u : hi - u,
        y: near + (side === 0 ? v : -v),
      });
      const bay = frameApartment(floor, config, index, depth, span, map, true);
      rooms.push(...bay.rooms);
      units.push(bay.unit);
      for (const d of bay.doors)
        link(d.connectsRooms[0], d.connectsRooms[1], d.type, d.width, d.id);
      link(
        bay.livingId,
        sides[wing]!.id,
        DoorType.Single,
        1000,
        "entry_" + bay.unit.id,
      );
      const y = side === 0 ? box.y : top,
        h = side === 0 ? bottom - box.y : box.y + height - top;
      // Keep habitable rooms square. Extend each exterior deck to the sampled
      // curve and leave planted, open-to-sky pockets beside the other rooms.
      let allotment = [ring(bay.unit.boundary)];
      for (const room of bay.rooms) {
        const b = polygonBoundingBox(room.boundary);
        if (Math.abs((side === 0 ? b.y : b.y + b.height) - near) > 1) continue;
        for (const [i, p] of cut(rectangle(b.x, y, b.width, h)).entries()) {
          if (polygonArea(p) < 1) continue;
          if (room.spaceUse === "OUTDOOR") {
            const extended = clip.union([ring(room.boundary)], [ring(p)]);
            if (extended.length === 1 && extended[0]!.length === 1) {
              const boundary = {
                points: extended[0]![0]!
                  .slice(0, -1)
                  .map(([x, y]) => ({ x, y })),
              };
              Object.assign(room, {
                ...polygonBoundingBox(boundary),
                boundary,
                area: polygonArea(boundary),
              });
              const joined = clip.union(allotment, [ring(p)]);
              if (joined.length === 1) allotment = joined[0]!;
              continue;
            }
          }
          const garden = add(
            "garden-" + index + "-" + room.id + "-" + i,
            RoomType.Garden,
            "Open Sky Garden",
            p,
          );
          Object.assign(garden, {
            spaceUse: "VOID",
            architecturalRole: "OPEN_TO_SKY_VOID",
            openToSky: true,
            tags: ["courtyard:wing"],
          });
        }
      }
      units[units.length - 1] = {
        ...bay.unit,
        boundary: {
          points: allotment[0]!.slice(0, -1).map(([x, y]) => ({ x, y })),
        },
      };
    }
  }
  const { walls, doors } = frameWallsAndDoors(floor, outline, rooms, links);
  const columns = units.flatMap((u, i) =>
    u.boundary.points.map((p, j) => {
      const xs = u.boundary.points.map((q) => q.x),
        ys = u.boundary.points.map((q) => q.y);
      const x = p.x + (p.x === Math.min(...xs) ? 250 : -250),
        y = p.y + (p.y === Math.min(...ys) ? 250 : -250);
      return createColumn({
        floorId: floor.id,
        position: { x, y },
        width: 350,
        depth: 350,
        gridReference: "S" + (i + 1) + "-" + (j + 1),
      });
    }),
  );
  return {
    floor: {
      ...floor,
      rooms,
      walls,
      doors,
      windows: [],
      columns,
      apartmentUnits: units,
      boundary: outline,
      voidBoundaries: [],
    },
    center: { x: cx, y: cy },
  };
}
