import { isPhysicalBoundary } from "@ai-floor-planner/core";
import { verifyPolygonInParcel } from "./irregular-envelope";
import type {
  Building,
  Floor,
  Point,
  Polygon,
  Room,
} from "@ai-floor-planner/core";
import {
  polygonArea,
  polygonBoundingBox,
  polygonIntersectionArea,
  polygonSignedArea,
  isConvex,
  isValidPolygon,
} from "./polygon";
import { wallToPolygon } from "./walls";
import { columnFootprint } from "./structural-plate";
import { measureApartmentAreaLedger } from "./apartment-ledger";
import { visitPlanarCells } from "./planar-cells";

export function rectangularBounds(p: Polygon) {
  if (
    p.points.length !== 4 ||
    p.points.some(
      (v, i) =>
        !Number.isFinite(v.x) ||
        !Number.isFinite(v.y) ||
        (v.x !== p.points[(i + 1) % 4]!.x && v.y !== p.points[(i + 1) % 4]!.y),
    )
  )
    return null;
  const b = polygonBoundingBox(p);
  return b.width > 0 &&
    b.height > 0 &&
    Math.abs(polygonArea(p) - b.width * b.height) < 0.001
    ? { ...b, minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height }
    : null;
}
/** Axis-aligned canonical plots only. Unsupported layouts never become bbox passes. */
export function measurePlotMargins(building: Building) {
  const plot = rectangularBounds(building.site.plotBoundary);
  if (
    !plot ||
    building.site.orientation !== 0 ||
    building.site.cornerPlot ||
    !building.floors.length
  )
    return null;
  const envelopes = building.floors.flatMap((f) => [
    f.boundary,
    ...f.walls
      .filter((w) => w.type === "external" || w.wallUse === "EXTERNAL")
      .map(wallToPolygon),
  ]);
  if (envelopes.some((p) => !rectangularBounds(p))) return null;
  const pts = envelopes.flatMap((p) => p.points),
    minX = Math.min(...pts.map((p) => p.x)),
    maxX = Math.max(...pts.map((p) => p.x)),
    minY = Math.min(...pts.map((p) => p.y)),
    maxY = Math.max(...pts.map((p) => p.y));
  const n = minY - plot.minY,
    s = plot.maxY - maxY,
    w = minX - plot.minX,
    e = plot.maxX - maxX;
  switch (building.site.roadFacing) {
    case "north":
      return { front: n, rear: s, left: w, right: e };
    case "south":
      return { front: s, rear: n, left: e, right: w };
    case "east":
      return { front: e, rear: w, left: n, right: s };
    case "west":
      return { front: w, rear: e, left: s, right: n };
    default:
      return null;
  }
}
// A T-junction on the opposite side can split a straight wall into
// several hosts. Require continuous coverage and the identical pair of
// faces. A gap or a change of thickness is not a rectangular subtraction.
type WallBox = NonNullable<ReturnType<typeof rectangularBounds>>;
function continuousFace(
  walls: WallBox[], part: WallBox, room: WallBox, vertical: boolean,
) {
  const [lo, hi, start, end] = vertical
    ? (["minX", "maxX", "minY", "maxY"] as const)
    : (["minY", "maxY", "minX", "maxX"] as const);
  const pieces = walls
    .filter(w => w[lo] === part[lo] && w[hi] === part[hi])
    .sort((a, b) => a[start] - b[start]);
  let covered = room[start];
  for (const w of pieces) {
    if (w[start] > covered) return false;
    covered = Math.max(covered, w[end]);
    if (covered >= room[end]) return true;
  }
  return false;
}

/** Rectangular clear interior after actual adjacent wall solids, never nominal room.width. */
export function measureClearRoom(floor: Floor, room: Room) {
  return clearRoomMeasurer(floor)(room);
}

/** Wall solids are identical for all rooms in this measurement pass.
 * Keep their ordered bounds local and lazy so an unsupported polygon
 * still stops the scan at exactly the same wall. */
function clearRoomMeasurer(floor: Floor) {
  const bounds: (WallBox | null)[] = [];
  return (room: Room) => clearRoomWithBounds(floor, room, bounds);
}

function clearRoomWithBounds(floor: Floor, room: Room, bounds: (WallBox | null)[]) {
  const b = rectangularBounds(room.boundary);
  if (!b) return null;
  let x0 = b.minX,
    y0 = b.minY,
    x1 = b.maxX,
    y1 = b.maxY;
  const walls: WallBox[] = [];
  for (let i = 0; i < floor.walls.length; i++) {
    if (i === bounds.length) bounds.push(rectangularBounds(wallToPolygon(floor.walls[i]!)));
    const wb = bounds[i];
    if (!wb) return null;
    if (
      wb.maxX <= b.minX ||
      wb.minX >= b.maxX ||
      wb.maxY <= b.minY ||
      wb.minY >= b.maxY
    )
      continue;
    walls.push(wb);
  }
  for (const wb of walls) {
    if (wb.minX <= b.minX && wb.maxY >= b.maxY && wb.minY <= b.minY)
      x0 = Math.max(x0, wb.maxX);
    else if (wb.maxX >= b.maxX && wb.maxY >= b.maxY && wb.minY <= b.minY)
      x1 = Math.min(x1, wb.minX);
    else if (wb.minY <= b.minY && wb.maxX >= b.maxX && wb.minX <= b.minX)
      y0 = Math.max(y0, wb.maxY);
    else if (wb.maxY >= b.maxY && wb.maxX >= b.maxX && wb.minX <= b.minX)
      y1 = Math.min(y1, wb.minY);
    else if ((wb.minX <= b.minX || wb.maxX >= b.maxX) && continuousFace(walls, wb, b, true)) {
      if (wb.minX <= b.minX) x0 = Math.max(x0, wb.maxX);
      else x1 = Math.min(x1, wb.minX);
    } else if ((wb.minY <= b.minY || wb.maxY >= b.maxY) && continuousFace(walls, wb, b, false)) {
      if (wb.minY <= b.minY) y0 = Math.max(y0, wb.maxY);
      else y1 = Math.min(y1, wb.minY);
    } else return null; // non-rectangular subtraction
  }
  if (x1 <= x0 || y1 <= y0) return null;
  return {
    x: x0,
    y: y0,
    minX: x0,
    minY: y0,
    maxX: x1,
    maxY: y1,
    width: x1 - x0,
    height: y1 - y0,
  };
}

/**
 * Conservative clear depth assessment for orthogonal (including L-shaped /
 * recessed) habitable rooms whose `measureClearRoom` returns null due to
 * irregular perimeter or internal wall nibs. Never uses a loose bounding box
 * without checking every room point lies inside the orthogonal polygon and
 * never guesses depth for angled/diagonal or degenerate rooms.
 */
export function measureConservativeRoomDepthMm(floor: Floor, room: Room): {
  readonly clearDepthMm: number;
  readonly method: 'ORTHOGONAL_WINDOW_NORMAL' | 'ORTHOGONAL_MAX_SPAN';
} | null {
  const pts = room.boundary?.points ?? [];
  if (pts.length < 4) return null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) return null;
    if (Math.abs(a.x - b.x) > 0.05 && Math.abs(a.y - b.y) > 0.05) return null;
  }
  const wins = (floor.windows ?? []).filter((w) => w.roomId === room.id && !w.fixedOnly);
  if (wins.length > 0) {
    // Measure max perpendicular distance from every room vertex to the nearest
    // operable window face — strictly >= true room depth from its window wall.
    const wallMap = new Map(floor.walls.map((w) => [w.id, w]));
    let maxDistToNearestWin = 0;
    let validWinCount = 0;
    for (const p of pts) {
      let best = Infinity;
      for (const win of wins) {
        const wall = wallMap.get(win.wallId);
        if (!wall) continue;
        const dx = wall.endPoint.x - wall.startPoint.x;
        const dy = wall.endPoint.y - wall.startPoint.y;
        const len = Math.hypot(dx, dy);
        if (len < 1) continue;
        validWinCount += 1;
        // Perpendicular distance to the infinite host wall line (exact along axis)
        const perp = Math.abs((p.x - wall.startPoint.x) * dy - (p.y - wall.startPoint.y) * dx) / len;
        if (perp < best) best = perp;
      }
      if (Number.isFinite(best) && best > maxDistToNearestWin) maxDistToNearestWin = best;
    }
    if (validWinCount > 0 && Number.isFinite(maxDistToNearestWin) && maxDistToNearestWin > 0) {
      return { clearDepthMm: Math.round(maxDistToNearestWin), method: 'ORTHOGONAL_WINDOW_NORMAL' };
    }
  }
  return null;
}
export interface OrientedRectangle {
  readonly corners: readonly Point[];
  readonly center: Point;
  readonly width: number;
  readonly height: number;
  readonly small: number;
  readonly large: number;
  readonly u: Point;
  readonly v: Point;
  readonly rotated: boolean;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/**
 * Orientation-independent rectangle test for parking stalls.
 * Accepts rotated 4-corner rectangles with perpendicular equal opposite sides
 * while strictly rejecting clipped triangles, trapezoids, and slivers.
 */
export function orientedRectangle(
  p: Polygon,
  lenTol = 0.05,
  cosTol = 1e-4,
): OrientedRectangle | null {
  if (!p?.points || p.points.length !== 4) return null;
  if (p.points.some((v) => !Number.isFinite(v.x) || !Number.isFinite(v.y))) return null;
  if (!isValidPolygon(p)) return null;
  const pts = p.points;
  const edges = [0, 1, 2, 3].map((i) => {
    const a = pts[i]!;
    const b = pts[(i + 1) % 4]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    return { dx, dy, len: Math.hypot(dx, dy) };
  });
  if (edges.some((e) => e.len <= 1e-3)) return null;
  if (Math.abs(edges[0]!.len - edges[2]!.len) > lenTol) return null;
  if (Math.abs(edges[1]!.len - edges[3]!.len) > lenTol) return null;
  for (let i = 0; i < 4; i++) {
    const a = edges[i]!;
    const b = edges[(i + 1) % 4]!;
    const cos = Math.abs((a.dx * b.dx + a.dy * b.dy) / (a.len * b.len));
    if (cos > cosTol) return null;
  }
  const width = (edges[0]!.len + edges[2]!.len) / 2;
  const height = (edges[1]!.len + edges[3]!.len) / 2;
  const area = Math.abs(polygonArea(p));
  if (Math.abs(area - width * height) > Math.max(1, width * height * 1e-4)) return null;
  const u = { x: edges[0]!.dx / edges[0]!.len, y: edges[0]!.dy / edges[0]!.len };
  const v = { x: edges[1]!.dx / edges[1]!.len, y: edges[1]!.dy / edges[1]!.len };
  const rotated = Math.abs(u.x) > 1e-4 && Math.abs(u.y) > 1e-4;
  const b = polygonBoundingBox(p);
  return {
    corners: pts,
    center: {
      x: (pts[0]!.x + pts[1]!.x + pts[2]!.x + pts[3]!.x) / 4,
      y: (pts[0]!.y + pts[1]!.y + pts[2]!.y + pts[3]!.y) / 4,
    },
    width,
    height,
    small: Math.min(width, height),
    large: Math.max(width, height),
    u,
    v,
    rotated,
    minX: b.x,
    minY: b.y,
    maxX: b.x + b.width,
    maxY: b.y + b.height,
  };
}

export interface ParkingBayConflict {
  readonly type:
    | "NOT_RECTANGLE"
    | "DUPLICATE_ID"
    | "UNKNOWN_KIND"
    | "UNDERSIZED"
    | "OUTSIDE_PLOT"
    | "OUTSIDE_FLOOR"
    | "VOID_OVERLAP"
    | "BAY_OVERLAP"
    | "DRIVEWAY_OVERLAP"
    | "WALL"
    | "COLUMN"
    | "ROOM_OCCUPIED";
  readonly otherId?: string;
  readonly intersectionMm2?: number;
}

export interface ParkingBayDiagnostic {
  readonly id: string;
  readonly floorId: string;
  readonly kind: "CAR_STALL" | "BIKE_STALL" | "UNKNOWN";
  readonly widthMm: number | null;
  readonly depthMm: number | null;
  readonly rotated: boolean;
  readonly valid: boolean;
  readonly connected: boolean;
  readonly conflicts: readonly ParkingBayConflict[];
}

export function classifyParkingRoom(r: Room): "CAR_STALL" | "BIKE_STALL" | "UNKNOWN" {
  const tags = r.tags ?? [];
  const hasExplicitCar = tags.includes("parking:kind:CAR_STALL");
  const hasExplicitBike = tags.includes("parking:kind:BIKE_STALL");
  // Conflicting explicit vehicle-kind tags are ambiguous and must stay UNKNOWN.
  if (hasExplicitCar && hasExplicitBike) return "UNKNOWN";
  if (hasExplicitCar) return "CAR_STALL";
  if (hasExplicitBike) return "BIKE_STALL";

  const hasLegacyCarTag = tags.some((t) => /^parking:C[- ]?\d+$/i.test(t));
  // Never treat basement level identifiers (e.g. parking:B1-P01, parking:B2-P03)
  // as legacy bike-stall prefixes. Only unambiguous B<digits> / B-<digits> tags match.
  const isBasementTag = tags.some((t) => /^parking:B\d+[- ]P\d+/i.test(t) || /^basement:B\d+/i.test(t));
  const hasLegacyBikeTag = !isBasementTag && tags.some((t) => /^parking:B[- ]?\d+$/i.test(t));
  if (hasLegacyCarTag && hasLegacyBikeTag) return "UNKNOWN";
  if (hasLegacyCarTag) return "CAR_STALL";
  if (hasLegacyBikeTag) return "BIKE_STALL";

  // Legacy name prefix fallback only (never match substring "Car Bay" or basement IDs like "B1-P01" / "B2").
  if (/^C[- ]?\d+(?!\w)/i.test(r.name)) return "CAR_STALL";
  if (/^B[- ]?\d+(?!\w)/i.test(r.name) && !/^B\d+[- ]P\d+/i.test(r.name) && !isBasementTag) return "BIKE_STALL";
  return "UNKNOWN";
}

function ensureCCW(poly: Polygon): Polygon {
  return polygonSignedArea(poly) < 0
    ? { points: [...poly.points].reverse() }
    : poly;
}

export function measureMarkedParking(
  building: Building,
  mode = building.metadata?.generationBrief?.areaRequirements?.parkingMode,
) {
  const modeStr = String(mode ?? "");
  const includeBasement =
    modeStr === "BASEMENT_ONLY" ||
    modeStr === "STILT_AND_BASEMENT" ||
    modeStr === "BASEMENT_AND_STILT" ||
    modeStr === "BASEMENT_STILT";
  const includeStilt = modeStr !== "BASEMENT_ONLY";
  const surface = (building.site.siteZones ?? []).filter(
    (z): z is typeof z & { regulatoryUse: "CAR_STALL" | "BIKE_STALL" } =>
      z.regulatoryUse === "CAR_STALL" || z.regulatoryUse === "BIKE_STALL",
  );
  const toFloorBays = (f: Floor) =>
    f.rooms
      .filter((r) => r.type === "parking" && !r.tags.includes("STILT_CIRCULATION"))
      .map((r) => ({
        id: r.id,
        name: r.name,
        boundary: r.boundary,
        kind: classifyParkingRoom(r),
        floorId: f.id,
        levelKind:
          f.floorUse === "BASEMENT" || f.level < 0
            ? ("BASEMENT" as const)
            : ("STILT" as const),
      }));
  const stiltFloors = building.floors.filter(
    (f) => f.floorUse === "STILT_PARKING" || (f.level === 0 && f.floorUse !== "BASEMENT"),
  );
  const basementFloors = building.floors.filter(
    (f) => f.floorUse === "BASEMENT" || f.level < 0,
  );
  const basementBaysAll = basementFloors.flatMap(toFloorBays);
  const bays = [
    ...(includeStilt ? stiltFloors.flatMap(toFloorBays) : []),
    ...(includeBasement ? basementBaysAll : []),
    ...(modeStr === "STILT_ONLY" || modeStr === "BASEMENT_ONLY" ? [] : surface).map((z) => ({
      id: z.id,
      name: z.name,
      boundary: z.boundary,
      kind: z.regulatoryUse,
      floorId: "site",
      levelKind: "SURFACE" as const,
    })),
  ];
  const invalid: string[] = [];
  const diagnostics: ParkingBayDiagnostic[] = [];
  const drives = (building.site.siteZones ?? []).filter((z) => z.regulatoryUse === "DRIVEWAY");
  const plotCCW = isValidPolygon(building.site.plotBoundary)
    ? ensureCCW(building.site.plotBoundary)
    : null;
  const plotIsConvex = plotCCW ? isConvex(plotCCW) : false;

  const valid = bays.filter((b, i) => {
    const conflicts: ParkingBayConflict[] = [];
    const rect = orientedRectangle(b.boundary);
    const small = rect ? rect.small : 0;
    const large = rect ? rect.large : 0;
    if (!rect) conflicts.push({ type: "NOT_RECTANGLE" });
    if (!b.id || bays.some((o, j) => i !== j && b.id === o.id)) {
      conflicts.push({ type: "DUPLICATE_ID" });
    }
    if (b.kind === "UNKNOWN") {
      conflicts.push({ type: "UNKNOWN_KIND" });
    } else if (rect) {
      const okSize =
        b.kind === "CAR_STALL"
          ? small >= 2500 - 1e-4 && large >= 5000 - 1e-4
          : small >= 1000 - 1e-4 && large >= 2000 - 1e-4;
      if (!okSize) conflicts.push({ type: "UNDERSIZED" });
    }

    const bayCCW = ensureCCW(b.boundary);
    const bayArea = polygonArea(b.boundary);
    if (plotCCW && plotIsConvex) {
      const inPlot = polygonIntersectionArea(bayCCW, plotCCW);
      if (inPlot < bayArea - 0.001) {
        conflicts.push({ type: "OUTSIDE_PLOT", intersectionMm2: Math.max(0, bayArea - inPlot) });
      }
    } else if (building.site.parcel) {
      const pChk = verifyPolygonInParcel(bayCCW, building.site.parcel);
      if (pChk.outsideAreaMm2 > 1.0 || pChk.holeViolation || pChk.exclusionViolation || pChk.notchCrossed) {
        conflicts.push({ type: "OUTSIDE_PLOT", intersectionMm2: Math.max(0, pChk.outsideAreaMm2) });
      }
    } else {
      conflicts.push({ type: "OUTSIDE_PLOT" });
    }

    for (let j = 0; j < bays.length; j++) {
      if (j === i) continue;
      const o = bays[j]!;
      if (o.floorId !== b.floorId && o.floorId !== "site" && b.floorId !== "site") continue;
      const ov = polygonIntersectionArea(b.boundary, o.boundary);
      if (ov >= 0.001) conflicts.push({ type: "BAY_OVERLAP", otherId: o.id, intersectionMm2: ov });
    }
    for (const d of drives) {
      const ov = polygonIntersectionArea(d.boundary, b.boundary);
      if (ov >= 0.001) conflicts.push({ type: "DRIVEWAY_OVERLAP", otherId: d.id, intersectionMm2: ov });
    }

    const physicalFloor = building.floors.find((f) => f.id === b.floorId);
    if (physicalFloor) {
      if (rect) {
        const inFloor = polygonIntersectionArea(physicalFloor.boundary, bayCCW);
        if (inFloor < bayArea - 0.001) {
          conflicts.push({
            type: "OUTSIDE_FLOOR",
            otherId: physicalFloor.id,
            intersectionMm2: Math.max(0, bayArea - inFloor),
          });
        }
      }
      for (const v of physicalFloor.voidBoundaries ?? []) {
        const ov = polygonIntersectionArea(v, bayCCW);
        if (ov >= 0.001) conflicts.push({ type: "VOID_OVERLAP", intersectionMm2: ov });
      }
      for (const w of physicalFloor.walls) {
        if (!isPhysicalBoundary(w)) continue;
        const ov = polygonIntersectionArea(b.boundary, ensureCCW(wallToPolygon(w)));
        if (ov >= 0.001) conflicts.push({ type: "WALL", otherId: w.id, intersectionMm2: ov });
      }
      for (const c of physicalFloor.columns) {
        const ov = polygonIntersectionArea(b.boundary, ensureCCW(columnFootprint(c)));
        if (ov >= 0.001) conflicts.push({ type: "COLUMN", otherId: c.id, intersectionMm2: ov });
      }
      for (const r of physicalFloor.rooms) {
        if (r.type === "parking" || r.spaceUse === "VOID") continue;
        const ov = polygonIntersectionArea(b.boundary, r.boundary);
        if (ov >= 0.001) conflicts.push({ type: "ROOM_OCCUPIED", otherId: r.id, intersectionMm2: ov });
      }
    }

    const okay = conflicts.length === 0;
    if (!okay) invalid.push(b.id);
    diagnostics.push({
      id: b.id,
      floorId: b.floorId,
      kind: b.kind,
      widthMm: rect ? rect.small : null,
      depthMm: rect ? rect.large : null,
      rotated: rect?.rotated ?? false,
      valid: okay,
      connected: false,
      conflicts,
    });
    return okay;
  });

  const widths = drives.map((z) => {
    const r = orientedRectangle(z.boundary);
    return r ? r.small : null;
  });
  const driveConflicts = drives.some((d) =>
    bays.some((b) => polygonIntersectionArea(d.boundary, b.boundary) >= 0.001),
  );
  // A straight bay approach to a gate-connected aisle is necessary but
  // cannot verify turning radii, headroom or a vehicle swept path.
  const plot = rectangularBounds(building.site.plotBoundary);
  const parcel = building.site.parcel;
  const polyInsidePlot = (poly: Polygon) => {
    const ccw = ensureCCW(poly);
    if (plot) {
      const bb = polygonBoundingBox(ccw);
      return bb.x >= plot.x - 1 && bb.y >= plot.y - 1 && bb.x + bb.width <= plot.maxX + 1 && bb.y + bb.height <= plot.maxY + 1;
    }
    if (parcel) {
      const chk = verifyPolygonInParcel(ccw, parcel);
      return chk.outsideAreaMm2 <= 1.0 && !chk.holeViolation && !chk.exclusionViolation && !chk.notchCrossed;
    }
    if (plotCCW && plotIsConvex) {
      return polygonIntersectionArea(ccw, plotCCW) >= polygonArea(ccw) - 1.0;
    }
    return false;
  };
  const pointOnSeg = (pt: Point, a: Point, b: Point): { dist: number; along: number; len: number } => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return { dist: Math.hypot(pt.x - a.x, pt.y - a.y), along: 0, len: 0 };
    const along = ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / len;
    const clamped = Math.max(0, Math.min(len, along));
    return { dist: Math.hypot(pt.x - (a.x + (dx * clamped) / len), pt.y - (a.y + (dy * clamped) / len)), along, len };
  };
  const plotOuterPts = parcel ? parcel.outerMm : building.site.plotBoundary.points;
  const pointOnPlotEdge = (pt: Point, tol = 2) => {
    for (let i = 0; i < plotOuterPts.length; i++) {
      const s = pointOnSeg(pt, plotOuterPts[i]!, plotOuterPts[(i + 1) % plotOuterPts.length]!);
      if (s.dist <= tol) return true;
    }
    return false;
  };
  interface OrientedLane {
    readonly rect: OrientedRectangle;
    readonly poly: Polygon;
  }
  const lanes: OrientedLane[] = drives.flatMap((d) => {
    const r = orientedRectangle(d.boundary);
    if (!r || r.small < 3000 - 1e-4 || r.large < 3000 - 1e-4) return [];
    const poly = ensureCCW(d.boundary);
    return polyInsidePlot(poly) ? [{ rect: r, poly }] : [];
  });
  const gateConnectsLane = (lane: OrientedLane) =>
    (building.site.accessPoints ?? []).some((g) => {
      if (g.width < 3000) return false;
      if (!pointOnPlotEdge(g.position, 2)) return false;
      const pts = lane.rect.corners;
      for (let i = 0; i < 4; i++) {
        const s = pointOnSeg(g.position, pts[i]!, pts[(i + 1) % 4]!);
        if (s.dist <= 2 && s.along >= 1500 - 2 && s.along <= s.len - 1500 + 2) return true;
      }
      return false;
    });
  const sharedEdgeOverlapMm = (a: Polygon, b: Polygon): number => {
    let best = 0;
    const pa = a.points, pb = b.points;
    for (let i = 0; i < pa.length; i++) {
      const a0 = pa[i]!, a1 = pa[(i + 1) % pa.length]!;
      const dx = a1.x - a0.x, dy = a1.y - a0.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const ux = dx / len, uy = dy / len;
      for (let j = 0; j < pb.length; j++) {
        const b0 = pb[j]!, b1 = pb[(j + 1) % pb.length]!;
        const d0 = Math.abs((b0.x - a0.x) * uy - (b0.y - a0.y) * ux);
        const d1 = Math.abs((b1.x - a0.x) * uy - (b1.y - a0.y) * ux);
        if (d0 > 2 || d1 > 2) continue;
        const t0 = (b0.x - a0.x) * ux + (b0.y - a0.y) * uy;
        const t1 = (b1.x - a0.x) * ux + (b1.y - a0.y) * uy;
        const ov = Math.min(len, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
        if (ov > best) best = ov;
      }
    }
    return best;
  };
  const lanesTouchOrOverlap = (a: OrientedLane, b: OrientedLane): boolean => {
    if (!a.rect.rotated && !b.rect.rotated) {
      const x = Math.min(a.rect.maxX, b.rect.maxX) - Math.max(a.rect.minX, b.rect.minX);
      const y = Math.min(a.rect.maxY, b.rect.maxY) - Math.max(a.rect.minY, b.rect.minY);
      if (Math.min(x, y) >= -1 && Math.max(x, y) >= 3000 - 1) return true;
    }
    if (polygonIntersectionArea(a.poly, b.poly) >= 1) return true;
    return sharedEdgeOverlapMm(a.poly, b.poly) >= 3000 - 2;
  };
  const reachable = new Set(lanes.filter(gateConnectsLane));
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of [...reachable]) {
      for (const b of lanes) {
        if (!reachable.has(b) && lanesTouchOrOverlap(a, b)) {
          reachable.add(b);
          grew = true;
        }
      }
    }
  }
  const approaches: {
    id: string;
    path: Polygon;
    lane: WallBox;
  }[] = [];
  const laneToWallBox = (lane: OrientedLane): WallBox => ({
    x: lane.rect.minX,
    y: lane.rect.minY,
    minX: lane.rect.minX,
    minY: lane.rect.minY,
    maxX: lane.rect.maxX,
    maxY: lane.rect.maxY,
    width: lane.rect.maxX - lane.rect.minX,
    height: lane.rect.maxY - lane.rect.minY,
  });
  const connects = (b: (typeof bays)[number]) => {
    const r = orientedRectangle(b.boundary);
    if (!r) return false;
    const f = building.floors.find((v) => v.id === b.floorId);
    if (!f) return false;
    const pathClear = (path: Polygon) => {
      const pathCCW = ensureCCW(path);
      const hit = (p: Polygon) => polygonIntersectionArea(ensureCCW(p), pathCCW) >= 0.001;
      return !(
        f.columns.some((c) => hit(columnFootprint(c))) ||
        f.walls.some((w) => isPhysicalBoundary(w) && hit(wallToPolygon(w))) ||
        f.rooms.some(
          (o) =>
            o.id !== b.id &&
            o.architecturalRole !== "OPEN_CIRCULATION" &&
            o.architecturalRole !== "VEHICLE_AISLE" &&
            hit(o.boundary),
        ) ||
        (building.site.siteZones ?? []).some(
          (z) =>
            z.kind !== "vehicle_circulation" &&
            z.kind !== "future_expansion" &&
            hit(z.boundary),
        )
      );
    };
    if (!r.rotated) {
      for (const lane of reachable) {
        if (!lane.rect.rotated) {
          const lr = laneToWallBox(lane);
          const across = r.maxX - r.minX > r.maxY - r.minY;
          if (across ? r.minY < lr.y - 2 || r.maxY > lr.maxY + 2 : r.minX < lr.x - 2 || r.maxX > lr.maxX + 2)
            continue;
          const start = across ? Math.min(r.maxX, lr.maxX) : Math.min(r.maxY, lr.maxY);
          const end = across ? Math.max(r.minX, lr.x) : Math.max(r.minY, lr.y);
          if (end < start) continue;
          const x = across ? start : r.minX,
            y = across ? r.minY : start,
            x2 = across ? end : r.maxX,
            y2 = across ? r.maxY : end;
          const path = { points: [{ x, y }, { x: x2, y }, { x: x2, y: y2 }, { x, y: y2 }] };
          if (!pathClear(path)) continue;
          approaches.push({ id: b.id, path, lane: lr });
          return true;
        }
      }
    }
    // General oriented bay → oriented lane straight-corridor approach along bay's long axis.
    const longVec = r.width >= r.height ? r.u : r.v;
    const shortVec = r.width >= r.height ? r.v : r.u;
    const halfLong = r.large / 2;
    const halfShort = r.small / 2;
    for (const sign of [-1, 1]) {
      const endCenter = {
        x: r.center.x + sign * halfLong * longVec.x,
        y: r.center.y + sign * halfLong * longVec.y,
      };
      const dir = { x: sign * longVec.x, y: sign * longVec.y };
      for (const lane of reachable) {
        const lpts = lane.rect.corners;
        // Project ray from endCenter along bay's outward long axis onto lane's edges.
        let hitT = Infinity;
        let hitPt: Point | null = null;
        for (let i = 0; i < 4; i++) {
          const a = lpts[i]!, c = lpts[(i + 1) % 4]!;
          const ex = c.x - a.x, ey = c.y - a.y;
          const denom = dir.x * ey - dir.y * ex;
          if (Math.abs(denom) < 1e-9) continue;
          const t = ((a.x - endCenter.x) * ey - (a.y - endCenter.y) * ex) / denom;
          const u = ((a.x - endCenter.x) * dir.y - (a.y - endCenter.y) * dir.x) / denom;
          if (t >= -2 && u >= -1e-4 && u <= 1 + 1e-4 && t < hitT) {
            hitT = Math.max(0, t);
            hitPt = { x: endCenter.x + hitT * dir.x, y: endCenter.y + hitT * dir.y };
          }
        }
        // Fallback: closest point on lane edges for slightly skewed lanes.
        if (!hitPt) {
          let bestDist = Infinity;
          for (let i = 0; i < 4; i++) {
            const a = lpts[i]!, c = lpts[(i + 1) % 4]!;
            const dx = c.x - a.x, dy = c.y - a.y, l2 = dx * dx + dy * dy || 1;
            const t = Math.max(0, Math.min(1, ((endCenter.x - a.x) * dx + (endCenter.y - a.y) * dy) / l2));
            const q = { x: a.x + t * dx, y: a.y + t * dy };
            const d = Math.hypot(q.x - endCenter.x, q.y - endCenter.y);
            if (d < bestDist) { bestDist = d; hitPt = q; }
          }
        }
        if (!hitPt) continue;
        const dx = hitPt.x - endCenter.x;
        const dy = hitPt.y - endCenter.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 2) {
          approaches.push({ id: b.id, path: b.boundary, lane: laneToWallBox(lane) });
          return true;
        }
        const nx = -dy / dist;
        const ny = dx / dist;
        const hw = Math.min(halfShort, 1250);
        const path: Polygon = {
          points: [
            { x: endCenter.x + nx * hw, y: endCenter.y + ny * hw },
            { x: hitPt.x + nx * hw, y: hitPt.y + ny * hw },
            { x: hitPt.x - nx * hw, y: hitPt.y - ny * hw },
            { x: endCenter.x - nx * hw, y: endCenter.y - ny * hw },
          ],
        };
        if (Math.abs(shortVec.x * nx + shortVec.y * ny) > 0.2 && pathClear(path)) {
          approaches.push({ id: b.id, path, lane: laneToWallBox(lane) });
          return true;
        }
      }
    }
    return false;
  };
  const connectedIds = valid.filter(connects).map((b) => b.id);
  const connectedSet = new Set(connectedIds);
  const finalDiagnostics = diagnostics.map((d) => ({ ...d, connected: connectedSet.has(d.id) }));
  return {
    connectedIds,
    approaches,
    approachVerification: "STRAIGHT_LINE_TO_AISLE_ONLY" as const,
    excludedIds: [
      ...(modeStr === "STILT_ONLY" || modeStr === "BASEMENT_ONLY" ? surface.map((z) => z.id) : []),
      ...(!includeBasement ? basementBaysAll.map((b) => b.id) : []),
    ],
    markedIds: valid.map((b) => b.id),
    surfaceCars: valid.filter((b) => b.levelKind === "SURFACE" && b.kind === "CAR_STALL").length,
    stiltCars: valid.filter((b) => b.levelKind === "STILT" && b.kind === "CAR_STALL").length,
    stiltBikes: valid.filter((b) => b.levelKind === "STILT" && b.kind === "BIKE_STALL").length,
    basementCars: valid.filter((b) => b.levelKind === "BASEMENT" && b.kind === "CAR_STALL").length,
    basementBikes: valid.filter((b) => b.levelKind === "BASEMENT" && b.kind === "BIKE_STALL").length,
    basementExcludedCount: !includeBasement ? basementBaysAll.length : 0,
    cars: valid.filter((b) => b.kind === "CAR_STALL").length,
    bikes: valid.filter((b) => b.kind === "BIKE_STALL").length,
    invalid,
    diagnostics: finalDiagnostics,
    bayIds: bays.map((b) => b.id),
    driveIds: drives.map((d) => d.id),
    driveConflicts,
    drivewayWidthMm:
      widths.length && widths.every((v) => v !== null)
        ? Math.min(...(widths as number[]))
        : null,
  };
}
export function measureRecreationalSpace(building: Building) {
  const zones = (building.site.siteZones ?? []).filter(
    (z) => z.regulatoryUse === "ROS",
  );
  const reasons: string[] = [];
  const valid = zones.filter((z, i) => {
    const b = rectangularBounds(z.boundary);
    const ok =
      b &&
      Math.min(b.width, b.height) >= 10000 &&
      (Math.min(b.width, b.height) >= 20000 ||
        Math.max(b.width, b.height) <= 2.5 * Math.min(b.width, b.height)) &&
      polygonIntersectionArea(z.boundary, building.site.plotBoundary) >=
        polygonArea(z.boundary) - 0.001 &&
      !zones.some(
        (o, j) =>
          j !== i && polygonIntersectionArea(z.boundary, o.boundary) >= 0.001,
      ) &&
      !building.floors.some(
        (f) => polygonIntersectionArea(z.boundary, f.boundary) >= 0.001,
      ) &&
      !(building.site.siteZones ?? []).some(
        (o) =>
          o.id !== z.id &&
          o.regulatoryUse !== "ROS" &&
          polygonIntersectionArea(z.boundary, o.boundary) >= 0.001,
      );
    if (!ok) reasons.push(z.id);
    return !!ok;
  });
  const siteZones = building.site.siteZones ?? [];
  const edgePoint = (p: Point, poly: Polygon) => {
    const b = rectangularBounds(poly);
    return (
      !!b &&
      (((Math.abs(p.x - b.minX) < 0.001 || Math.abs(p.x - b.maxX) < 0.001) &&
        p.y >= b.minY &&
        p.y <= b.maxY) ||
        ((Math.abs(p.y - b.minY) < 0.001 || Math.abs(p.y - b.maxY) < 0.001) &&
          p.x >= b.minX &&
          p.x <= b.maxX))
    );
  };
  const touches = (a: Polygon, b: Polygon) => {
    const x = rectangularBounds(a),
      y = rectangularBounds(b);
    if (!x || !y) return false;
    return (
      ((Math.abs(x.maxX - y.minX) < 0.001 ||
        Math.abs(y.maxX - x.minX) < 0.001) &&
        Math.min(x.maxY, y.maxY) - Math.max(x.minY, y.minY) > 0) ||
      ((Math.abs(x.maxY - y.minY) < 0.001 ||
        Math.abs(y.maxY - x.minY) < 0.001) &&
        Math.min(x.maxX, y.maxX) - Math.max(x.minX, y.minX) > 0)
    );
  };
  const accessible = (id: string, seen: Set<string>): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    const zone = siteZones.find((z) => z.id === id);
    if (!zone) return false;
    return zone.accessLinks.some((link) => {
      const access = building.site.accessPoints.find((a) => a.id === link);
      if (access)
        return (
          access.width > 0 &&
          edgePoint(access.position, zone.boundary) &&
          edgePoint(access.position, building.site.plotBoundary)
        );
      const next = siteZones.find((z) => z.id === link);
      return (
        !!next &&
        ["pedestrian_circulation", "vehicle_circulation"].includes(next.kind) &&
        touches(zone.boundary, next.boundary) &&
        accessible(next.id, new Set(seen))
      );
    });
  };
  return {
    areaMm2: valid.reduce((s, z) => s + polygonArea(z.boundary), 0),
    ids: zones.map((z) => z.id),
    invalidIds: reasons,
    reviewed:
      zones.length > 0 && zones.every((z) => z.reviewStatus !== "UNREVIEWED"),
    accessVerified:
      zones.length > 0 && zones.every((z) => accessible(z.id, new Set())),
  };
}
/** Measured clear room dimensions plus exact centreline-cell area ledger. */
export function measureRegulatoryFloors(building: Building) {
  return building.floors.map((floor) => {
    const clear = clearRoomMeasurer(floor);
    return {
      floor,
      ledger: measureApartmentAreaLedger(floor),
      rooms: floor.rooms.map((room) => ({ room, clear: clear(room) })),
    };
  });
}

/** Visibility graph within rectangular clear rooms, actual door portals and OPEN_PASSAGE.
 * Foreign units, shafts and balconies cannot be circulation shortcuts. Unsupported clear
 * interiors/obstructions return NOT_VERIFIED, rather than a straight-line estimate.
 */
export function measureEgressTravel(floor: Floor): {
  distanceMm: number | null;
  status: "MEASURED" | "DISCONNECTED" | "NOT_VERIFIED";
  paths: Point[][];
  reason: string;
} {
  const stairs = floor.canonicalStaircases ?? [];
  if (!stairs.length)
    return {
      distanceMm: null,
      status: "DISCONNECTED",
      paths: [],
      reason: "No canonical staircase.",
    };
  const rooms = floor.rooms
    .filter(
      (r) => r.unitId || ["corridor", "foyer", "staircase"].includes(r.type),
    )
    .filter(
      (r) =>
        ![
          "balcony",
          "utility",
          "service_shaft",
          "ots",
          "lift",
          "parking",
        ].includes(r.type),
    );
  const rects = rooms.map(clearRoomMeasurer(floor));
  if (
    !rooms.length ||
    rects.some((r) => !r) ||
    (floor.furniture ?? []).some((item) =>
      rooms.some((r) => r.id === item.roomId),
    ) ||
    floor.columns.some((c) =>
      rects.some(
        (b) =>
          b &&
          c.position.x + c.width / 2 > b.minX &&
          c.position.x - c.width / 2 < b.maxX &&
          c.position.y + c.depth / 2 > b.minY &&
          c.position.y - c.depth / 2 < b.maxY,
      ),
    )
  )
    return {
      distanceMm: null,
      status: "NOT_VERIFIED",
      paths: [],
      reason:
        "Clear interior is unsupported or contains column/furniture obstacles; constrained navigation must be reviewed.",
    };
  type Node = { p: Point; room: number; target?: boolean };
  const nodes: Node[] = [],
    edges: Map<number, number>[] = [];
  const add = (p: Point, room: number, target = false) => {
    nodes.push({ p, room, target });
    edges.push(new Map());
    return nodes.length - 1;
  };
  const link = (a: number, b: number) => {
    const d = Math.hypot(
      nodes[a]!.p.x - nodes[b]!.p.x,
      nodes[a]!.p.y - nodes[b]!.p.y,
    );
    edges[a]!.set(b, d);
    edges[b]!.set(a, d);
  };
  const clamp = (p: Point, i: number) => {
    const b = rects[i]!;
    return {
      x: Math.max(b.minX, Math.min(b.maxX, p.x)),
      y: Math.max(b.minY, Math.min(b.maxY, p.y)),
    };
  };
  const corners: number[] = [];
  rooms.forEach((r, i) => {
    if (r.unitId) {
      const b = rects[i]!;
      for (const p of [
        { x: b.minX, y: b.minY },
        { x: b.maxX, y: b.minY },
        { x: b.maxX, y: b.maxY },
        { x: b.minX, y: b.maxY },
      ])
        corners.push(add(p, i));
    }
  });
  for (const d of floor.doors) {
    const a = rooms.findIndex((r) => r.id === d.connectsRooms[0]),
      b = rooms.findIndex((r) => r.id === d.connectsRooms[1]);
    const wall = floor.walls.find((w) => w.id === d.wallId);
    if (
      a < 0 ||
      b < 0 ||
      !wall ||
      d.width <= 0 ||
      !wall.roomIds.includes(rooms[a]!.id) ||
      !wall.roomIds.includes(rooms[b]!.id)
    )
      continue;
    const pa = clamp(d.position, a),
      pb = clamp(d.position, b);
    if (
      Math.hypot(pa.x - d.position.x, pa.y - d.position.y) >
        wall.thickness + 1 ||
      Math.hypot(pb.x - d.position.x, pb.y - d.position.y) > wall.thickness + 1
    )
      continue;
    link(add(pa, a), add(pb, b));
  }
  for (const s of stairs) {
    if (s.accessEdge.type !== "OPEN_PASSAGE") continue;
    const p = {
      x: (s.accessEdge.startPoint.x + s.accessEdge.endPoint.x) / 2,
      y: (s.accessEdge.startPoint.y + s.accessEdge.endPoint.y) / 2,
    };
    rooms.forEach((r, i) => {
      if (!r.unitId && ["corridor", "foyer"].includes(r.type)) {
        const q = clamp(p, i);
        if (Math.hypot(p.x - q.x, p.y - q.y) <= 300) add(q, i, true);
      }
    });
  }
  if (!corners.length || !nodes.some((n) => n.target))
    return {
      distanceMm: null,
      status: "NOT_VERIFIED",
      paths: [],
      reason:
        "No measured unit corners or common circulation touching OPEN_PASSAGE.",
    };
  nodes.forEach((a, i) =>
    nodes.forEach((b, j) => {
      if (i < j && a.room === b.room) link(i, j);
    }),
  );
  const paths: Point[][] = [];
  let max = 0;
  for (const start of corners) {
    const uid = rooms[nodes[start]!.room]!.unitId,
      dist = nodes.map(() => Infinity),
      prev = nodes.map(() => -1),
      done = new Set<number>();
    dist[start] = 0;
    let end = -1;
    while (done.size < nodes.length) {
      let u = -1;
      for (let i = 0; i < nodes.length; i++)
        if (
          !done.has(i) &&
          Number.isFinite(dist[i]) &&
          (u < 0 || dist[i]! < dist[u]!)
        )
          u = i;
      if (u < 0) break;
      if (nodes[u]!.target) {
        end = u;
        break;
      }
      done.add(u);
      for (const [v, d] of edges[u]!) {
        const foreign = rooms[nodes[v]!.room]!.unitId;
        if (foreign && foreign !== uid) continue;
        if (dist[u]! + d < dist[v]!) {
          dist[v] = dist[u]! + d;
          prev[v] = u;
        }
      }
    }
    if (end < 0)
      return {
        distanceMm: null,
        status: "DISCONNECTED",
        paths,
        reason: "A unit corner has no door/corridor route to OPEN_PASSAGE.",
      };
    max = Math.max(max, dist[end]!);
    const path: Point[] = [];
    for (let n = end; n >= 0; n = prev[n]!) path.unshift(nodes[n]!.p);
    paths.push(path);
  }
  return {
    distanceMm: max,
    status: "MEASURED",
    paths,
    reason:
      "Longest of shortest visible routes from every clear unit-room corner through actual door portals to common OPEN_PASSAGE; furniture clearance/enclosure review remains separate.",
  };
}

export function measureWindowAdjacency(floor: Floor, room: Room) {
  const inside = (p: Point, poly: Polygon) => {
    let b = false;
    const v = poly.points;
    for (let i = 0, j = v.length - 1; i < v.length; j = i++)
      if (
        v[i]!.y > p.y !== v[j]!.y > p.y &&
        p.x <
          ((v[j]!.x - v[i]!.x) * (p.y - v[i]!.y)) / (v[j]!.y - v[i]!.y) +
            v[i]!.x
      )
        b = !b;
    return b;
  };
  let areaMm2 = 0;
  const invalid: string[] = [],
    shaftIds = new Set<string>();
  const windows = floor.windows.filter((w) => w.roomId === room.id);
  for (const w of windows) {
    const wall = floor.walls.find((v) => v.id === w.wallId);
    if (
      w.type === "fixed" ||
      !wall ||
      !wall.roomIds.includes(room.id) ||
      !Number.isFinite(w.width) ||
      !Number.isFinite(w.height) ||
      w.width <= 0 ||
      w.height <= 0
    ) {
      invalid.push(w.id);
      continue;
    }
    const a = wall.startPoint,
      b = wall.endPoint,
      dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    if (!len) {
      invalid.push(w.id);
      continue;
    }
    const t =
      ((w.position.x - a.x) * dx + (w.position.y - a.y) * dy) / (len * len);
    const offset =
      Math.abs((w.position.x - a.x) * dy - (w.position.y - a.y) * dx) / len;
    if (t < 0 || t > 1 || offset > wall.thickness / 2 + 1 || w.width > len) {
      invalid.push(w.id);
      continue;
    }
    const d = wall.thickness / 2 + 1,
      samples = [1, -1].map((k) => ({
        x: w.position.x - ((k * dy) / len) * d,
        y: w.position.y + ((k * dx) / len) * d,
      }));
    const outdoor = samples.some((p) => !inside(p, floor.boundary));
    const adjacent = floor.rooms.filter(
      (r) =>
        r.id !== room.id &&
        (r.type === "balcony" ||
          (r.type === "utility" && r.spaceUse === "OUTDOOR") ||
          r.type === "ots" ||
          r.type === "service_shaft" ||
          r.openToSky === true ||
          r.architecturalRole === "OPEN_TO_SKY_VOID" ||
          (r.type === "corridor" &&
            r.architecturalRole === "OPEN_CIRCULATION" &&
            (r.tags ?? []).includes("circulation:open-gallery"))) &&
        samples.some((p) => inside(p, r.boundary)),
    );
    if (outdoor || adjacent.length) {
      areaMm2 += w.width * w.height;
      adjacent
        .filter(
          (r) =>
            r.type === "service_shaft" ||
            r.type === "ots" ||
            r.architecturalRole === "OPEN_TO_SKY_VOID",
        )
        .forEach((r) => shaftIds.add(r.id));
    } else invalid.push(w.id);
  }
  return {
    areaMm2,
    windowIds: windows.map((w) => w.id),
    invalid,
    shaftIds: [...shaftIds],
  };
}

/** RERA 2(k) convention: usable interiors plus clipped internal partition union;
 * external/party/core/shaft wall solids and outdoor/service rooms are excluded.
 * Unknown wall classification blocks the parking-band conclusion.
 */
export function measureUnitCarpetAreas(
  floor: Floor,
  ledger = measureApartmentAreaLedger(floor),
) {
  const walls = floor.walls.map((w) => ({
    wall: w,
    polygon: wallToPolygon(w),
  }));
  const supported = ledger.supported && walls.every((w) => !!w.wall.wallUse);
  const units = (floor.apartmentUnits ?? []).map((u) => {
    const rooms = floor.rooms.filter(
      (r) =>
        r.unitId === u.id &&
        ![
          "balcony",
          "utility",
          "terrace",
          "ots",
          "service_shaft",
          "lift",
          "staircase",
        ].includes(r.type) &&
        r.spaceUse !== "OUTDOOR" &&
        r.spaceUse !== "SERVICE" &&
        r.spaceUse !== "VOID",
    );
    const usable = rooms.reduce(
      (sum, r) => sum + (ledger.roomUsable[r.id] ?? 0),
      0,
    );
    const owned = new Set(rooms.map((r) => r.id));
    const partitions = walls.filter(
      (w) =>
        w.wall.wallUse === "INTERNAL_PARTITION" &&
        w.wall.roomIds.length >= 2 &&
        w.wall.roomIds.every((id) => owned.has(id)),
    );
    let internalWallAreaMm2 = 0;
    const unitRect = rectangularBounds(u.boundary);
    const partitionRects = partitions.map((w) => rectangularBounds(w.polygon));
    let integrated = true;
    if (unitRect && partitionRects.every((rect): rect is NonNullable<typeof rect> => rect !== null)) {
      // Canonical apartment walls are axis-aligned rectangles. A small
      // interval sweep computes their exact clipped union without constructing
      // the full arrangement of every wall on every repeated floor.
      const clipped = partitionRects
        .map((rect) => ({
          minX: Math.max(unitRect.minX, rect.minX),
          maxX: Math.min(unitRect.maxX, rect.maxX),
          minY: Math.max(unitRect.minY, rect.minY),
          maxY: Math.min(unitRect.maxY, rect.maxY),
        }))
        .filter((rect) => rect.maxX > rect.minX && rect.maxY > rect.minY);
      const xs = [...new Set(clipped.flatMap((rect) => [rect.minX, rect.maxX]))].sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        const left = xs[i - 1]!;
        const right = xs[i]!;
        if (right <= left) continue;
        const intervals = clipped
          .filter((rect) => rect.minX < right && rect.maxX > left)
          .map((rect) => [rect.minY, rect.maxY] as const)
          .sort((a, b) => a[0] - b[0]);
        let covered = 0;
        let start: number | undefined;
        let end: number | undefined;
        for (const [minY, maxY] of intervals) {
          if (start === undefined) {
            start = minY;
            end = maxY;
          } else if (minY > end!) {
            covered += end! - start;
            start = minY;
            end = maxY;
          } else {
            end = Math.max(end!, maxY);
          }
        }
        if (start !== undefined) covered += end! - start;
        internalWallAreaMm2 += (right - left) * covered;
      }
    } else {
      const polys = [u.boundary, ...walls.map((w) => w.polygon)];
      const partitionIndices = new Set(partitions.map(w => walls.indexOf(w) + 1));
      // Integrate the clipped union, subtracting non-partition walls once.
      // The former Cartesian vertex grid was quadratic in both axes, and
      // midpoint sampling was not exact for angled wall strips.
      integrated = visitPlanarCells(polys, (_x, _y, area, inside) => {
        if (!inside.has(0)) return;
        let hasPartition = false;
        for (const index of inside) {
          if (index === 0) continue;
          if (!partitionIndices.has(index)) return;
          hasPartition = true;
        }
        if (hasPartition) internalWallAreaMm2 += area;
      });
    }
    return {
      unitId: u.id,
      areaMm2: usable + internalWallAreaMm2,
      usableAreaMm2: usable,
      internalWallAreaMm2,
      supported: supported && integrated && rooms.length > 0,
    };
  });
  return units;
}
