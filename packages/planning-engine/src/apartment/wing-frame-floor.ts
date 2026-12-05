import {
  pairedThreeBedroomWingBay,
  pairedWingBay,
  singleThreeBedroomWingBay,
  threeBedroomEdgeBay,
  twoBedroomEdgeBay,
} from "./paired-wing-bay";
import clip, { type Ring, type MultiPolygon } from "polygon-clipping";
import {
  createColumn,
  createRoom,
  DoorType,
  RoomType,
  SwingDirection,
  planningTriwingFrame,
  wingPoint,
  type Floor,
  type Room,
  type Polygon,
  type Point,
  type Door,
  type MultiSheetApartmentConfig,
  type WingEnvelope,
} from "@ai-floor-planner/core";
import {
  generateApartmentWalls,
  polygonArea,
  polygonBoundingBox,
  isValidPolygon,
  polygonSignedArea,
} from "@ai-floor-planner/geometry-engine";
import { sliceFlatRooms } from "../interpretation/space-filling-snapper";
import { wallOwners } from "./radial-apartment-floor";
import { applyRoomProgram } from "./room-program";

type MapPoint = (x: number, y: number) => Point;
function rect(
  at: MapPoint,
  x: number,
  y: number,
  w: number,
  h: number,
): Polygon {
  const boundary = {
    points: [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)],
  };
  if (polygonSignedArea(boundary) < 0) boundary.points.reverse();
  return boundary;
}
export function wingRoom(
  floor: Floor,
  id: string,
  type: RoomType,
  name: string,
  boundary: Polygon,
  unitId?: string,
): Room {
  const outdoor = type === RoomType.Balcony || type === RoomType.Utility;
  const shaft = type === RoomType.ServiceShaft;
  const common = !unitId && !shaft;
  return {
    ...createRoom({ floorId: floor.id, type, ...polygonBoundingBox(boundary) }),
    id,
    name,
    boundary,
    area: polygonArea(boundary),
    unitId: shaft ? undefined : unitId,
    spaceUse: shaft
      ? "SERVICE"
      : outdoor
        ? "OUTDOOR"
        : common
          ? type === RoomType.Corridor
            ? "COMMON"
            : "CORE"
          : "UNIT",
    architecturalRole: shaft
      ? "SERVICE_SHAFT"
      : outdoor
        ? "BALCONY_SLAB"
        : type === RoomType.Lift
          ? "LIFT_SHAFT"
          : type === RoomType.Staircase
            ? "STAIR_ENCLOSURE"
            : common
              ? "LIFT_LOBBY"
              : "ENCLOSED_HABITABLE",
    tags: shaft ? ["shaft:plumbing"] : common ? ["core:" + type] : [],
  };
}

export function frameApartment(
  floor: Floor,
  config: MultiSheetApartmentConfig,
  index: number,
  depth: number,
  width: number,
  map: MapPoint,
  paired: boolean,
) {
  const unitId = "flat_0" + (index + 1),
    unitType = config.units?.[index]?.bhkType ?? "2BHK";
  const identity: MapPoint = (x, y) => ({ x, y });
  const local = { x: 0, y: 0, w: depth, h: width };
  const sliced =
    config.buildingShape === "triangle_wedge" &&
    unitType === "2BHK" &&
    !config.includeStudyRoom &&
    depth >= 11200 &&
    width >= 6100 &&
    width <= 7100 &&
    depth <= 17600
      ? twoBedroomEdgeBay(
          unitId,
          "Flat " + (100 * Math.max(1, floor.level) + index + 1),
          depth,
          width,
          config.includeSeparateDining ?? false,
        )
      : paired &&
          unitType === "3BHK" &&
          depth >= 14600 &&
          width >= 6200 &&
          !config.includeStudyRoom
        ? threeBedroomEdgeBay(
            unitId,
            "Flat " + (100 * Math.max(1, floor.level) + index + 1),
            depth,
            width,
          )
        : config.buildingShape === "y_shape_triwing" &&
            paired &&
            (unitType === "3BHK" || unitType === "4BHK") &&
            depth >= 10000 &&
            width >= 6000 &&
            !config.includeStudyRoom
          ? pairedThreeBedroomWingBay(
              unitId,
              "Flat " + (100 * Math.max(1, floor.level) + index + 1),
              depth,
              width,
            )
          : config.buildingShape === "y_shape_triwing" &&
              !paired &&
              ((unitType === "3BHK" || unitType === "4BHK") && depth >= 8500) &&
              width >= 9200 &&
              !config.includeStudyRoom
            ? singleThreeBedroomWingBay(
                unitId,
                "Flat " + (100 * Math.max(1, floor.level) + index + 1),
                depth,
                width,
                config.includeSeparateDining ?? (parseInt(unitType) >= 3),
              )
            : paired && unitType === "2BHK" && !config.includeStudyRoom
          ? pairedWingBay(
              unitId,
              "Flat " + (100 * Math.max(1, floor.level) + index + 1),
              depth,
              width,
              Math.max(18, config.spaceBlueprint?.unitRoomBudgets[index]?.living ?? 25),
              config.includeSeparateDining ?? false,
              config.buildingShape === "y_shape_triwing" && config.interFlatOtsMode === "compact_ots",
            )
          : sliceFlatRooms({
              flatId: unitId,
              flatLabel: "Flat " + (100 * Math.max(1, floor.level) + index + 1),
              unitType,
              includeStudyRoom: config.includeStudyRoom ?? false,
              adaptRoomWidths: true,
              minimumKitchenPortalMm: 1800,
              balconyProjectionMm: !config.includeSeparateDining && config.flatsPerFloor !== 3 ? 1500 : undefined,
              box: local,
              corridorIsEast: true,
              rawRooms: [],
              corridorBox: { x: depth, y: 0, w: 1200, h: width },
              envelope: local,
            });
  const localRooms = sliced.rooms.map((r) => {
    const type = (
      r.type === "common_toilet" ? RoomType.Bathroom : r.type
    ) as RoomType;
    const { x, y, width: w, height: h } = r.rect;
    return {
      ...wingRoom(
        floor,
        "apt-room:" + r.id,
        type,
        r.name,
        rect(identity, x, y, w, h),
        unitId,
      ),
      planningZone: r.planningZone,
      bathroomOwnerRoomId: r.bathroomOwnerRoomId
        ? "apt-room:" + r.bathroomOwnerRoomId
        : undefined,
    };
  });
  const unitBoundary = rect(identity, 0, 0, depth, width);
  const apartment = {
    id: unitId,
    unitIndex: index + 1,
    unitType,
    boundary: unitBoundary,
  };
  const localWalls = generateApartmentWalls(
    localRooms,
    floor.id,
    unitBoundary,
    true,
  );
  const localDoors: Door[] = sliced.flatOpenings.flatMap((o) => {
    if (!o.connects || o.isFlatEntrance) return [];
    const pair = o.connects.map((id) => "apt-room:" + id) as [string, string];
    const wall = localWalls.find((h) =>
      pair.every((id) => h.roomIds.includes(id)),
    );
    if (!wall) return [];
    return [
      {
        id: o.id,
        wallId: wall.id,
        floorId: floor.id,
        type:
          o.doorType === "open_passage"
            ? DoorType.OpenPassage
            : o.doorType === "sliding"
              ? DoorType.Sliding
              : DoorType.Single,
        width: Math.max(o.rect.width, o.rect.height),
        height: 2100,
        position: {
          x: o.rect.x + o.rect.width / 2,
          y: o.rect.y + o.rect.height / 2,
        },
        swingDirection: SwingDirection.Inward,
        connectsRooms: pair,
      },
    ];
  });
  const program = applyRoomProgram(
    {
      ...floor,
      boundary: unitBoundary,
      rooms: localRooms,
      walls: localWalls,
      doors: localDoors,
      windows: [],
      apartmentUnits: [apartment],
    },
    config,
  );
  const rooms: Room[] = [];
  for (const r of program.rooms) {
    const boundary = { points: r.boundary.points.map((p) => map(p.x, p.y)) };
    if (polygonSignedArea(boundary) < 0) boundary.points.reverse();
    rooms.push({
      ...r,
      ...polygonBoundingBox(boundary),
      boundary,
      area: polygonArea(boundary),
    });
  }

  const living = program.rooms.find((r) => r.type === RoomType.Living)!;
  return {
    rooms,
    doors: program.doors,
    livingId: living.id,
    unit: { ...apartment, boundary: rect(map, 0, 0, depth, width) },
  };
}

export function solveTriwingFloor(
  floor: Floor,
  box: WingEnvelope,
  config: MultiSheetApartmentConfig,
) {
  const n = config.flatsPerFloor;
  if (n < 2) throw new Error("Three wings require at least two flats.");
  const heading =
    ["north", "east", "south", "west"].indexOf(
      config.roadAccessSides[0] ?? "north",
    ) * 90;
  const layout = planningTriwingFrame(
    box,
    heading,
    n,
    config.spaceBlueprint?.wingLayoutStrategy,
    config.units?.some((u) => parseInt(u.bhkType) >= 3),
  );
  const rooms: Room[] = [
    wingRoom(
      floor,
      "triwing-hub",
      RoomType.Corridor,
      "Central entrance lobby",
      layout.core,
    ),
  ];
  const units: NonNullable<Floor["apartmentUnits"]>[number][] = [];
  const links: {
    a: string;
    b: string;
    type: DoorType;
    width: number;
    id: string;
  }[] = [];
  const assigned = new Set<number>();
  const bySize = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) =>
      parseInt(config.units?.[a]?.bhkType ?? "2BHK") -
      parseInt(config.units?.[b]?.bhkType ?? "2BHK"),
  );

  for (const [w, wing] of layout.wings.entries()) {
    const rank = [...layout.wings]
      .sort((a, b) => b.length - a.length)
      .indexOf(wing);
    const flats = Math.floor(n / 3) + (rank < n % 3 ? 1 : 0),
      half = wing.width / 2;
    const at: MapPoint = (u, v) => wingPoint(wing, u, v - half);
    const add = (
      id: string,
      type: RoomType,
      label: string,
      x: number,
      y: number,
      width: number,
      height: number,
    ) => {
      const key = "wing-" + w + "-" + id;
      rooms.push(
        wingRoom(floor, key, type, label, rect(at, x, y, width, height)),
      );
      return key;
    };
    const pocket = 2200,
      gallery = 1200,
      stairWidth = 4100,
      liftWidth = 2000;
    const stair = add(
      "stair",
      RoomType.Staircase,
      "Fire Stair " + (w + 1),
      0,
      0,
      pocket,
      stairWidth,
    );
    const lift = add(
      "lift",
      RoomType.Lift,
      "Passenger Lift " + (w + 1),
      0,
      wing.width - liftWidth,
      pocket,
      liftWidth,
    );
    const lobby = add(
      "landing",
      RoomType.Corridor,
      "Lift Landing",
      0,
      stairWidth,
      pocket,
      wing.width - liftWidth - stairWidth,
    );
    const passage = add(
      "gallery",
      RoomType.Corridor,
      "Wing Entrance Gallery",
      pocket,
      0,
      gallery,
      wing.width,
    );
    const link = (
      a: string,
      b: string,
      type: DoorType,
      width: number,
      id = a + "--" + b,
    ) => links.push({ a, b, type, width, id });
    link("triwing-hub", lobby, DoorType.OpenPassage, 1800);
    link(lobby, passage, DoorType.OpenPassage, 1800);
    link(lobby, stair, DoorType.Single, 1000);
    link(lobby, lift, DoorType.Sliding, 900);
    if (flats === 0) {
      const loungeId = add(
        "lounge",
        RoomType.Corridor,
        "Residents Sky Lounge",
        pocket + gallery,
        0,
        wing.length - pocket - gallery,
        wing.width,
      );
      link(passage, loungeId, DoorType.OpenPassage, 1800);
      continue;
    }
    for (let s = 0; s < flats; s++) {
      const available = bySize.filter((i) => !assigned.has(i));
      const index =
        flats === 2
          ? available[0]!
          : (available.find(
              (i) =>
                config.units?.[i]?.bhkType ===
                config.units?.[available[available.length - 1]!]?.bhkType,
            ) ?? available[0]!);
      assigned.add(index);
      const unitId = "flat_0" + (index + 1);
      const actualDepth = wing.length - pocket - gallery;
      // The two single-occupancy wings need less residential depth than the
      // paired wing. Recess them symmetrically beyond the common core gallery.
      const singleTwoBedroom = !config.includeSeparateDining && box.h >= 30000 && n === 4 && flats === 1 && wing.width >= 12500 && actualDepth >= 11000 && (config.units?.[index]?.bhkType ?? '2BHK') === '2BHK';
      const actualWidth = singleTwoBedroom ? Math.min(11200, wing.width) : wing.width / flats;
      const sideSetback = singleTwoBedroom ? (wing.width - actualWidth) / 2 : 0;
      if (sideSetback > 0) {
        for (const side of [0, 1]) {
          const key = add('garden-' + side, RoomType.Garden, 'Open wing setback', pocket + gallery,
            side ? wing.width - sideSetback : 0, actualDepth, sideSetback);
          const garden = rooms.find(r => r.id === key)!;
          Object.assign(garden, { spaceUse: 'VOID', openToSky: true, architecturalRole: 'OPEN_TO_SKY_VOID', tags: ['recess:perimeter'] });
        }
      }
      const depth = Math.round(actualDepth / 10) * 10,
        width = Math.round(actualWidth / 10) * 10;
      // The verified slicer enters from local east. Mirror the neighbouring
      // unit and rotate its entire partition and opening hosts together.
      const map: MapPoint = (x, y) =>
        at(
          wing.length - (x * actualDepth) / depth,
          s === 0
            ? sideSetback + (y * actualWidth) / width
            : wing.width - (y * actualWidth) / width,
        );
      const bay = frameApartment(
        floor,
        config,
        index,
        depth,
        width,
        map,
        flats === 2,
      );
      rooms.push(...bay.rooms);
      for (const d of bay.doors)
        link(d.connectsRooms[0], d.connectsRooms[1], d.type, d.width, d.id);
      link(bay.livingId, passage, DoorType.Single, 1000, "entry_" + unitId);
      units.push(bay.unit);
    }
  }
  const walls = generateApartmentWalls(
    wallOwners(rooms),
    floor.id,
    layout.outline,
    true,
  );
  const doors: Door[] = links.flatMap(({ a, b, type, width, id }) => {
    const candidates = walls
      .filter((w) => w.roomIds.includes(a) && w.roomIds.includes(b))
      .map((w) => ({
        w,
        run: Math.hypot(
          w.endPoint.x - w.startPoint.x,
          w.endPoint.y - w.startPoint.y,
        ),
      }))
      .sort((a, b) => b.run - a.run);
    const host = candidates[0];
    if (!host || host.run < 900) return [];
    width = Math.min(width, Math.floor(host.run - 200));
    const { startPoint: p, endPoint: q } = host.w;
    return [
      {
        id,
        floorId: floor.id,
        wallId: host.w.id,
        type,
        width,
        height: 2100,
        connectsRooms: [a, b],
        position: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
        positionReference: "CENTER",
        openingGeometryVersion: 1,
        swingDirection: SwingDirection.Inward,
      },
    ];
  });
  // A pier on either side of each wing spans at most one structural bay.
  const columns = layout.wings.flatMap((wing, wingIndex) => {
    const stations = Math.ceil((wing.length - 700) / 6000);
    return Array.from({ length: stations + 1 }, (_, i) =>
      [1, -1].map((side, j) => {
        const position = wingPoint(
          wing,
          350 + ((wing.length - 700) * i) / stations,
          side * (wing.width / 2 - 350),
        );
        const tag = "W" + (wingIndex + 1) + "-" + (i + 1) + (j ? "B" : "A");
        return {
          ...createColumn({
            floorId: floor.id,
            position,
            width: 400,
            depth: 400,
            gridReference: tag,
          }),
          id: "pier-" + tag,
        };
      }),
    ).flat();
  });
  return {
    floor: {
      ...floor,
      boundary: layout.outline,
      rooms,
      walls,
      doors,
      windows: [],
      columns,
      voidBoundaries: [],
      apartmentUnits: units.sort((a, b) => a.id.localeCompare(b.id)),
    },
    center: layout.center,
  };
}

/** Continue each vertical core to parking and roof. Clip the corresponding site
 * amenities to the residential bays so a stair enclosure cannot share a parking stall. */
export function alignWingServiceLevel(mapped: Floor, typical: Floor): Floor {

  const cleanMultiPolygon = (poly: MultiPolygon): MultiPolygon => {
    const cleaned = poly.flatMap(contours => {
      const rings = contours.map(r => {
        const points = r.slice(0,-1);
        // Coincident cut edges can leave an out-and-back spike at a T joint.
        // Remove only vertices on the same line to numerical precision.
        for (let i=0; points.length>=3 && i<points.length;) {
          const a=points[(i+points.length-1)%points.length]!, b=points[i]!, c=points[(i+1)%points.length]!;
          const dx=c[0]-a[0], dy=c[1]-a[1], run=Math.hypot(dx,dy);
          const lineDistance=Math.abs(dx*(b[1]-a[1])-dy*(b[0]-a[0]))/Math.max(1e-9,run);
          if (run < 1e-7 || lineDistance <= 1e-7) {points.splice(i,1);i=0;} else i++;
        }
        return points.length >= 3 ? [...points,points[0]!] : [];
      });
      if (!rings[0]?.length) return [];
      return [rings.filter(r=>r.length>=4)];
    });
    // Canonical rooms have one exterior ring. Split holed or self-touching
    // fragments into simple strips before converting back to world coordinates.
    return cleaned.flatMap(contours => {
      const outer = {points:contours[0]!.slice(0,-1).map(([x,y])=>({x,y}))};
      if (polygonArea(outer)<1) return [];
      if (contours.length===1 && isValidPolygon(outer)) return [contours];
      const xs=[...new Set(contours.flat().map(v=>v[0]))].sort((a,b)=>a-b);
      const ys=contours.flat().map(v=>v[1]), lo=Math.min(...ys)-1, hi=Math.max(...ys)+1;
      return xs.slice(1).flatMap((right,i)=>{
        const left=xs[i]!;
        if (right-left<1e-7) return [];
        return clip.intersection(contours,[[[left,lo],[right,lo],[right,hi],[left,hi],[left,lo]]]);
      });
    });
  };
  const snapMulti = (poly: MultiPolygon, factor = 1): MultiPolygon =>
    poly.map((p) => p.map((r) => r.map(([x, y]) => [Math.round(x * factor) / factor, Math.round(y * factor) / factor])));
  const safeClip = (op: 'intersection' | 'difference', a: MultiPolygon, b: MultiPolygon): MultiPolygon => {
    try {
      return cleanMultiPolygon(op === 'intersection' ? clip.intersection(a, b) : clip.difference(a, b));
    } catch {
      try {
        const sa = snapMulti(a, 1e6);
        const sb = snapMulti(b, 1e6);
        return cleanMultiPolygon(op === 'intersection' ? clip.intersection(sa, sb) : clip.difference(sa, sb));
      } catch {
        return op === 'intersection' ? [] : a;
      }
    }
  };
  const common = typical.rooms.filter(
    (r) =>
      (r.openToSky && (r.tags.includes("shaft:interflat") || r.tags.includes("recess:perimeter"))) ||
      r.id === "triwing-hub" ||
      r.id.startsWith("wing-") ||
      r.id.startsWith("triangle-"),
  );
  const roof = mapped.floorUse === "ROOF" || mapped.id.includes("terrace");
  const cores = common.map((r) => ({
    ...r,
    floorId: mapped.id,
    ...(roof && r.type === RoomType.Staircase
      ? {
          name: r.name + " Headroom",
          architecturalRole: "STAIR_MUMTY" as const,
        }
      : {}),
  }));
  const rooms: Room[] = [...cores];
  for (const unit of typical.apartmentUnits ?? []) {
    // Clip in the wing's own frame. Rounding world-space vertices made shared
    // gallery edges diverge after rotation and created slivers on service floors.
    const origin = unit.boundary.points[0]!, end = unit.boundary.points[1]!;
    const length = Math.hypot(end.x-origin.x,end.y-origin.y);
    const ux=(end.x-origin.x)/length, uy=(end.y-origin.y)/length;
    const local = (p:Point): [number,number] => {
      const x=(p.x-origin.x)*ux+(p.y-origin.y)*uy;
      const y=-(p.x-origin.x)*uy+(p.y-origin.y)*ux;
      return [Math.abs(x)<1e-7?0:Math.abs(x-length)<1e-7?length:x,Math.abs(y)<1e-7?0:y];
    };
    const ring = (boundary:Polygon):Ring => boundary.points.map(local);
    const world = ([x,y]:number[]):Point => ({x:origin.x+x!*ux-y!*uy,y:origin.y+x!*uy+y!*ux});
    const worldBoundaries = (parts: MultiPolygon): Polygon[] => cleanMultiPolygon(parts.map(poly =>
      poly.map(contour => contour.map(v => { const p = world(v); return [p.x,p.y] as [number,number]; }))
    )).map(poly => ({points:poly[0]!.slice(0,-1).map(([x,y])=>({x,y}))}));
    let free: MultiPolygon = [[ring(unit.boundary)]];
    // A party-wall court can span two unit boundaries. Carry the shaft through
    // parking and terrace decks and remove its intersection from each bay.
    for (const court of cores.filter(r => r.openToSky && r.tags.includes("shaft:interflat"))) {
      free = safeClip("difference", free, [[ring(court.boundary)]]);
    }
    for (const source of mapped.rooms) {
      if (!free.length) break;
      const formerCore =
        source.type === RoomType.Staircase ||
        source.type === RoomType.Lift ||
        source.spaceUse === "CORE";
      const candidate: MultiPolygon = [[ring(source.boundary)]];
      const parts = safeClip('intersection', free, candidate);
      if (!parts.length) continue;
      free = safeClip('difference', free, candidate);
      for (const [i, boundary] of worldBoundaries(parts).entries()) {
        const area = polygonArea(boundary);
        if (area < 1) continue;
        rooms.push({
          ...source,
          ...(formerCore
            ? {
                type: RoomType.Corridor,
                spaceUse: "COMMON" as const,
                architecturalRole: "OPEN_CIRCULATION" as const,
                name: roof ? "Terrace access" : "Parking access",
                tags: [],
              }
            : {}),
          ...polygonBoundingBox(boundary),
          boundary,
          area,
          id: source.id + "-" + unit.id + "-" + i,
        });
      }
    }
    for (const [i, boundary] of worldBoundaries(free).entries()) {
      if (polygonArea(boundary) < 1) continue;
      const access = wingRoom(
        mapped,
        "wing-access-" + unit.id + "-" + i,
        RoomType.Corridor,
        roof ? "Terrace access" : "Parking access",
        boundary,
      );
      rooms.push({
        ...access,
        architecturalRole: "OPEN_CIRCULATION",
        spaceUse: "COMMON",
      });
    }
  }
  const walls = generateApartmentWalls(
    wallOwners(rooms),
    mapped.id,
    typical.boundary,
    true,
  );
  const doors: Door[] = [];
  for (const d of typical.doors) {
    const host = walls.find((w) =>
      d.connectsRooms.every((id) => w.roomIds.includes(id)),
    );
    if (host) doors.push({ ...d, floorId: mapped.id, wallId: host.id });
  }
  for (const w of walls) {
    if (
      w.roomIds.length !== 2 ||
      !w.roomIds.some((id) => id.endsWith("-gallery")) ||
      w.roomIds.every((id) => common.some((r) => r.id === id))
    )
      continue;
    const p = w.startPoint,
      q = w.endPoint;
    if (Math.hypot(p.x - q.x, p.y - q.y) < 1600) continue;
    doors.push({
      id: "access-" + w.id,
      floorId: mapped.id,
      wallId: w.id,
      type: DoorType.OpenPassage,
      width: 1400,
      height: 2100,
      swingDirection: SwingDirection.Inward,
      position: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
      connectsRooms: [w.roomIds[0]!, w.roomIds[1]!],
    });
  }
  return {
    ...mapped,
    rooms,
    walls,
    doors,
    windows: [],
    boundary: typical.boundary,
    voidBoundaries: [],
    columns: typical.columns.map((c) => ({ ...c, floorId: mapped.id })),
    stairs: [],
    canonicalStaircases: [],
  };
}
