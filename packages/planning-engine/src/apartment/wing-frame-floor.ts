import {
  pairedThreeBedroomWingBay,
  pairedWingBay,
  shallowThreeBedroomBay,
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
import { applyRoomProgram, usesExtendedLivingTerrace } from "./room-program";
import type { FrameLink } from "./frame-openings";
import { shareBedroomFrontage, shareLivingFrontage, exposePublicZoneForSeparateDining } from "./bedroom-frontage";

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

// A rotated three-bedroom bay can lose the prayer room that fits in
// the end strip of a deep bay. Use the unused inside corner of the
// combined hall. The gallery entrance is on the opposite (east) edge.
function fitWingPooja(floor: Floor, hall: Room, span: number) {
  const depth = 1800;
  if (hall.area < 36e6 || hall.width < 2 * depth || hall.height < 3 * depth ||
      hall.y + hall.height !== span ||
      floor.rooms.some(r => r.type === RoomType.Pooja)) return;
  const x = hall.x, y = span - depth;
  if (floor.doors.some(d => d.connectsRooms.includes(hall.id) &&
      d.position.x - d.width / 2 < x + depth + 150 &&
      d.position.y + d.width / 2 > y - 150)) return;
  const corner = rect((x, y) => ({ x, y }), x, y, depth, depth);
  const ring = (p: Polygon): Ring => p.points.map(v => [v.x, v.y]);
  const remaining = clip.difference([ring(hall.boundary)], [ring(corner)]);
  if (remaining.length !== 1 || remaining[0]!.length !== 1) return;
  const boundary = { points: remaining[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
  const area = polygonArea(boundary);
  if (!isValidPolygon(boundary) || Math.abs(hall.area - area - depth * depth) >= 0.001) return;
  const pooja = wingRoom(floor, hall.id.replace(/__living$/, "__pooja"),
    RoomType.Pooja, hall.name.replace(/Living.*/, "Pooja Room"), corner, hall.unitId);
  if (pooja.id === hall.id) return;
  const link: FrameLink = { a: hall.id, b: pooja.id, type: DoorType.Single,
    id: pooja.id + "-door", width: 850 };
  return { hall: { ...hall, boundary, area, ...polygonBoundingBox(boundary) }, pooja, link };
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
  const compactWing = config.buildingShape === "t_shape" &&
    config.areaMode === "auto_built_up" && config.structuralLayoutMode !== "PROVISIONAL_EXISTING_PROFILE" &&
    config.includeSeparateDining === false && config.includeStudyRoom === false;
  const shallow = config.buildingShape === "s_shape_serpentine" && unitType === "3BHK"
    && !config.includeSeparateDining && !config.includeStudyRoom
    && depth >= 12500 && depth <= 14400 && width >= 7300 && width <= 8200;
  const sliced = shallow
    ? shallowThreeBedroomBay(unitId, "Flat " + (100 * Math.max(1, floor.level) + index + 1), depth, width)
    :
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
          config.buildingShape !== "y_shape_triwing" &&
          depth >= 14600 &&
          width >= 5800 &&
          !config.includeStudyRoom
        ? threeBedroomEdgeBay(
            unitId,
            "Flat " + (100 * Math.max(1, floor.level) + index + 1),
            depth,
            width,
            config.buildingShape === 'butterfly_pinwheel' && config.areaMode === 'auto_built_up' &&
              config.includeSeparateDining !== false,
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
                3,
                config.areaMode === 'auto_built_up' && unitType === '3BHK' && config.flatsPerFloor === 4,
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
              compactWing,
              config.buildingShape === 'y_shape_triwing' && config.areaMode === 'auto_built_up' &&
                config.flatsPerFloor === 4 && width >= 7000 ? 1220 : 1105,
            )
          : sliceFlatRooms({
              compactPrivateZone: compactWing
                ? (usesExtendedLivingTerrace(config) ? "terracedWing" : "wing")
                : undefined,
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
      ...(type === RoomType.OTS
        ? { openToSky: true, spaceUse: "VOID" as const, architecturalRole: "OPEN_TO_SKY_VOID" as const }
        : type === RoomType.ServiceShaft && r.id.endsWith("__bath_duct") && Math.min(w, h) >= 1500 && w * h >= 4e6
          ? { openToSky: true }
          : {}),
      // The utility slider does not replace the kitchen casement. Reserve
      // the entire window target on the remaining wall alongside the door.
      ...(compactWing && type === RoomType.Kitchen
        ? { tags: ["window:independent-area"] } : {}),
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
  const living = program.rooms.find((r) => r.type === RoomType.Living)!;
  const prayer = compactWing && unitType === "3BHK" && depth > width
    && program.rooms.some(r => r.type === RoomType.Storage && r.planningZone === "PRIVATE")
    ? fitWingPooja(program, living, width) : undefined;
  // Share the straight street edge before rotating the triangular wing.
  // The opposite edge faces the common gallery, not a private facade.
  const street = config.buildingShape === "triangle_wedge" && paired && unitType === "2BHK" &&
    config.areaMode === "auto_built_up" && config.structuralLayoutMode !== "PROVISIONAL_EXISTING_PROFILE";
  const butterfly = config.buildingShape === "butterfly_pinwheel" && config.areaMode === "auto_built_up" &&
    config.structuralLayoutMode !== "PROVISIONAL_EXISTING_PROFILE" && paired && !config.includeSeparateDining && unitType === "3BHK";
  const sepDayZone =
    !prayer && !street && !butterfly &&
    config.areaMode === "auto_built_up" &&
    config.structuralLayoutMode !== "PROVISIONAL_EXISTING_PROFILE" &&
    (config.includeSeparateDining ?? parseInt(unitType) >= 3)
      ? exposePublicZoneForSeparateDining(program.rooms, program.doors, depth, width)
      : undefined;
  const fitted = prayer
    ? [...program.rooms.map(r => r.id === living.id ? prayer.hall : r), prayer.pooja]
    : street ? shareBedroomFrontage(program.rooms, program.doors, [
        { points: [{ x: 0, y: 0 }, { x: depth, y: 0 }] },
      ])
    : butterfly ? shareLivingFrontage(program.rooms)
    : sepDayZone?.changed ? sepDayZone.rooms
    : program.rooms;
  const effectiveDoors = sepDayZone?.changed ? sepDayZone.doors : program.doors;
  const rooms: Room[] = [];
  for (const r of fitted) {
    const boundary = { points: r.boundary.points.map((p) => map(p.x, p.y)) };
    if (polygonSignedArea(boundary) < 0) boundary.points.reverse();
    rooms.push({
      ...r,
      ...polygonBoundingBox(boundary),
      boundary,
      area: polygonArea(boundary),
    });
  }

  return {
    rooms,
    prayerLink: prayer?.link,
    balconyFront: butterfly && fitted !== program.rooms
      ? fitted.find(r => r.type === RoomType.Balcony)?.width : undefined,
    doors: effectiveDoors,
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
    const canFullStair = wing.length >= 15500 && wing.width >= 12000;
    const pocket = canFullStair ? 3350 : 2200,
      gallery = 1200,
      stairWidth = canFullStair ? 5350 : 4100,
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
    // A kitchen doorway sized on the original short frontage can move
    // onto a longer wall after the foyer joins the living room. Recheck
    // against that final shared wall, keeping both 150 mm returns.
    if (type === DoorType.OpenPassage && host.run >= 2100 && width < 1800) {
      const pair = [a, b].map(key => rooms.find(r => r.id === key)?.type);
      if (pair.includes(RoomType.Kitchen) && (pair.includes(RoomType.Living) || pair.includes(RoomType.Dining))) {
        width = 1800;
      }
    }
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
        // A 1e-6 mm step over a long skew edge left measurable slivers
        // in the stilt ledger. Retain eight decimals in the local frame.
        const sa = snapMulti(a, 1e8);
        const sb = snapMulti(b, 1e8);
        return cleanMultiPolygon(op === 'intersection' ? clip.intersection(sa, sb) : clip.difference(sa, sb));
      } catch {
        // Retry the former precision before failing the candidate. Never
        // silently keep an uncut shaft or discard an occupied intersection.
        const sa = snapMulti(a, 1e6);
        const sb = snapMulti(b, 1e6);
        return cleanMultiPolygon(op === 'intersection' ? clip.intersection(sa, sb) : clip.difference(sa, sb));
      }
    }
  };
  const common = typical.rooms.filter(
    (r) =>
      r.type === RoomType.ServiceShaft ||
      r.architecturalRole === "SERVICE_SHAFT" ||
      r.architecturalRole === "LIFT_SHAFT" ||
      r.architecturalRole === "STAIR_ENCLOSURE" ||
      (r.openToSky &&
        (r.tags.includes("shaft:interflat") ||
          r.tags.includes("recess:perimeter") ||
          r.tags.includes("courtyard:wing") ||
          r.architecturalRole === "OPEN_TO_SKY_VOID")) ||
      r.id === "arc-gallery" ||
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
  const radialGallery=common.some(r=>r.id==='arc-gallery');
  const rooms: Room[] = [...cores];
  for (const unit of typical.apartmentUnits ?? []) {
    // Clip in the wing's own frame. Rounding world-space vertices made shared
    // gallery edges diverge after rotation and created slivers on service floors.
    const origin = unit.boundary.points[0]!, end = unit.boundary.points[1]!;
    const length = Math.hypot(end.x-origin.x,end.y-origin.y);
    const ux=(end.x-origin.x)/length, uy=(end.y-origin.y)/length;
    const local = (p:Point): [number,number] => {
      if(radialGallery) return [p.x,p.y];
      const x=(p.x-origin.x)*ux+(p.y-origin.y)*uy;
      const y=-(p.x-origin.x)*uy+(p.y-origin.y)*ux;
      return [Math.abs(x)<1e-7?0:Math.abs(x-length)<1e-7?length:x,Math.abs(y)<1e-7?0:y];
    };
    const ring = (boundary:Polygon):Ring => boundary.points.map(local);
    const world = ([x,y]:number[]):Point => {
      const p=radialGallery ? {x:x!,y:y!} : {x:origin.x+x!*ux-y!*uy,y:origin.y+x!*uy+y!*ux};
      // The fallback clipper quantises to 1e-8 mm. Restore existing shared
      // vertices instead of creating a microscopic overlap with the open court.
      return unit.boundary.points.find(v=>Math.hypot(p.x-v.x,p.y-v.y)<1e-6) ?? p;
    };
    const worldBoundaries = (parts: MultiPolygon): Polygon[] => cleanMultiPolygon(parts.map(poly =>
      poly.map(contour => contour.map(v => { const p = world(v); return [p.x,p.y] as [number,number]; }))
    )).map(poly => ({points:poly[0]!.slice(0,-1).map(([x,y])=>({x,y}))}));
    let free: MultiPolygon = [[ring(unit.boundary)]];
    // A party-wall court or service shaft can span inside a unit boundary. Carry
    // every cutout through parking and terrace decks before slicing access bays.
    for (const hole of cores.filter(
      (r) =>
        r.type === RoomType.ServiceShaft ||
        r.architecturalRole === "SERVICE_SHAFT" ||
        (r.openToSky &&
          (r.tags.includes("shaft:interflat") || r.tags.includes("courtyard:wing"))),
    )) {
      // Fan courts are explicit gaps between the radial bays, with a shared
      // edge but no interior in the unit. Avoid clipping coincident rays twice.
      if(radialGallery && hole.id.startsWith('arc-court-')) continue;
      free = safeClip("difference", free, [[ring(hole.boundary)]]);
    }
    for (const source of mapped.rooms) {
      // Unrequested rooms represent open floor. Leave them in the common
      // remainder instead of slicing detached wedges at the curved facade.
      if (radialGallery && !roof && source.architecturalRole === 'OPEN_CIRCULATION' &&
          /^stilt__(gymnasium|society_office|staff_toilet|meter_bms_room)$/.test(source.id)) continue;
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
  // Merge clipped non-functional stilt fragments (sub-0.5 m² or sub-900 mm wide
  // parking/driveway/clearance slices left by wing polygon cuts) into an adjacent
  // open service bay via exact polygon union when the result stays a single simple
  // polygon. Preserves exact area conservation while eliminating fake micro-stalls
  // and sub-900 mm OPEN_BOUNDARY disconnects.
  const isMergeableStiltSliver = (r: Room): boolean => {
    // Only the clipped legacy template, never the actual stair from
    // the aligned typical floor. Reclaim unusable off-core strips.
    if (roof && radialGallery && r.id.startsWith('wing-access-') &&
        r.architecturalRole === 'OPEN_CIRCULATION' && !r.openToSky)
      return Math.min(r.width,r.height)<900;
    if (roof && /^terrace__stair_(access|mumty)_.*-flat_/.test(r.id) &&
        r.architecturalRole === 'OPEN_CIRCULATION' && !r.openToSky)
      return Math.min(r.width,r.height)<900;
    if (roof || r.openToSky || r.spaceUse !== "COMMON") return false;
    if (
      r.type === RoomType.Staircase ||
      r.type === RoomType.Lift ||
      r.type === RoomType.ServiceShaft ||
      r.type === RoomType.Bathroom
    ) return false;
    if (/grand_lobby|staff_toilet|society_office|gymnasium|meter_bms|core_lobby/i.test(r.id)) return false;
    if (!r.id.startsWith("stilt__") && !(radialGallery && r.id.startsWith('wing-access-'))) return false;
    const bb = polygonBoundingBox(r.boundary);
    return r.area < 500_000 || Math.min(bb.width, bb.height) < 900;
  };
  const isOpenMergeHost = (r: Room): boolean =>
    !r.openToSky &&
    r.spaceUse === "COMMON" &&
    r.type !== RoomType.Parking &&
    r.type !== RoomType.Staircase &&
    r.type !== RoomType.Lift &&
    r.type !== RoomType.ServiceShaft &&
    r.type !== RoomType.Bathroom &&
    r.architecturalRole !== "STAIR_ENCLOSURE" &&
    r.architecturalRole !== "STAIR_MUMTY" &&
    r.architecturalRole !== "LIFT_SHAFT" &&
    r.architecturalRole !== "SERVICE_SHAFT";
  const toRing = (poly: Polygon): Ring => {
    const pts = poly.points.map((p): [number, number] => [p.x, p.y]);
    return [...pts, pts[0]!];
  };
  for (let pass = 0; pass < 3; pass++) {
    let mergedAny = false;
    for (let si = rooms.length - 1; si >= 0; si--) {
      const sliver = rooms[si]!;
      if (!isMergeableStiltSliver(sliver)) continue;
      const sBb = polygonBoundingBox(sliver.boundary);
      const sMulti: MultiPolygon = [[toRing(sliver.boundary)]];
      const hostIndices = rooms
        .map((cand, idx) => ({ cand, idx }))
        .filter(({ cand, idx }) => {
          const openRoof = roof && !cand.openToSky && cand.architecturalRole==='OPEN_TERRACE' && cand.spaceUse==='OUTDOOR';
          const serviceMargin = roof && sliver.area < 500_000 && !cand.openToSky &&
            cand.spaceUse === 'SERVICE' && cand.architecturalRole === 'ROOF_EQUIPMENT_ZONE';
          if (idx === si || (!openRoof && !serviceMargin && !isOpenMergeHost(cand))) return false;
          if (roof && !serviceMargin && cand.architecturalRole!=='OPEN_CIRCULATION' &&
              cand.architecturalRole!=='OPEN_TERRACE') return false;
          const hBb = polygonBoundingBox(cand.boundary);
          return !(
            hBb.x + hBb.width < sBb.x - 5 ||
            sBb.x + sBb.width < hBb.x - 5 ||
            hBb.y + hBb.height < sBb.y - 5 ||
            sBb.y + sBb.height < hBb.y - 5
          );
        })
        .sort((a, b) => b.cand.area - a.cand.area);
      for (const { cand, idx } of hostIndices) {
        try {
          const u = clip.union([[toRing(cand.boundary)]], sMulti);
          if (u.length !== 1 || u[0]!.length !== 1) continue;
          const mergedPoly: Polygon = {
            points: u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })),
          };
          const mergedArea = polygonArea(mergedPoly);
          if (!isValidPolygon(mergedPoly)) continue;
          if (Math.abs(mergedArea - (cand.area + sliver.area)) > (roof ? 0.001 : 5)) continue;
          rooms[idx] = {
            ...cand,
            ...polygonBoundingBox(mergedPoly),
            boundary: mergedPoly,
            area: mergedArea,
          };
          rooms.splice(si, 1);
          mergedAny = true;
          break;
        } catch {
          // leave unmerged if polygon-clipping rejects a degenerate vertex
        }
      }
    }
    if (!mergedAny) break;
  }
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const isOpenServiceBay = (r: Room | undefined): boolean =>
    Boolean(
      r &&
        !r.openToSky &&
        r.spaceUse === "COMMON" &&
        r.type !== RoomType.Staircase &&
        r.type !== RoomType.Lift &&
        r.type !== RoomType.ServiceShaft &&
        r.type !== RoomType.Bathroom &&
        r.architecturalRole !== "STAIR_ENCLOSURE" &&
        r.architecturalRole !== "STAIR_MUMTY" &&
        r.architecturalRole !== "LIFT_SHAFT" &&
        r.architecturalRole !== "SERVICE_SHAFT",
    );
  const walls = generateApartmentWalls(
    wallOwners(rooms),
    mapped.id,
    typical.boundary,
    true,
  ).map((w) =>
    w.roomIds.length === 2 &&
    w.boundaryRole !== "PARAPET" &&
    w.boundaryRole !== "GUARDRAIL" &&
    isOpenServiceBay(roomById.get(w.roomIds[0]!)) &&
    isOpenServiceBay(roomById.get(w.roomIds[1]!))
      ? { ...w, boundaryRole: "OPEN_BOUNDARY" as const }
      : w,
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
      w.boundaryRole === "PARAPET" ||
      w.boundaryRole === "GUARDRAIL" ||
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
