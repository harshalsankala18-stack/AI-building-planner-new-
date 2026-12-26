import clip from 'polygon-clipping';
import {
  DoorType,
  RoomType,
  inscribedFurnishingBox,
  type CanonicalFurnitureItem,
  type Floor,
  type Point,
  type Polygon,
  type Room,
} from '@ai-floor-planner/core';
import { containsPolygon, polygonArea, polygonIntersectionArea } from './polygon';
import { orientedDimensions } from './oriented-bounds';
import { wallToPolygon } from './walls';
import { computeDoorOpeningSegment, computeDoorSwingPolygon } from './doors';
import { measureWindowAdjacency } from './regulatory-measurements';

const SQ_FT_MM2 = 92_903.04;

export interface GeometricRouteMeasurement {
  readonly id: string;
  readonly fromRoomId: string;
  readonly toRoomId: string;
  readonly connected: boolean;
  readonly lengthMm: number | null;
  readonly turns: number | null;
  readonly worstPinchMm: number | null;
  readonly crossesForbiddenRoom: boolean;
  readonly blockedByFurnitureOrSwing: boolean;
  readonly conflictReason?: string;
}

export interface BedroomLivabilityMetrics {
  readonly roomId: string;
  readonly name: string;
  readonly isMaster: boolean;
  readonly boundarySqFt: number;
  readonly afterWallSqFt: number;
  readonly separateClosetSqFt: number;
  readonly orientedClearShortMm: number;
  readonly orientedClearLongMm: number;
  readonly inscribedClearWidthMm: number;
  readonly inscribedClearHeightMm: number;
  readonly bedKind: string | null;
  readonly bedsideLeftClearMm: number | null;
  readonly bedsideRightClearMm: number | null;
  readonly bedsideMinClearMm: number | null;
  readonly footClearMm: number | null;
  readonly accessibleWardrobeFrontageMm: number;
  readonly wardrobeClearApproachOk: boolean;
  readonly attachedBathSqFt: number | null;
  readonly attachedBathShortMm: number | null;
  readonly attachedBathLongMm: number | null;
  readonly deskWidthMm: number | null;
  readonly deskDepthMm: number | null;
}

export interface FlatLivabilityMetrics {
  readonly floorId: string;
  readonly unitId: string;
  readonly bhkType: string;
  readonly targetCarpetSqFt: number | null;
  readonly foyerAfterWallSqFt: number;
  readonly passageAfterWallSqFt: number;
  readonly lobbyAfterWallSqFt: number;
  readonly dedicatedCirculationAfterWallSqFt: number;
  readonly dedicatedCirculationPct: number;
  readonly livingDiningAfterWallSqFt: number;
  readonly kitchenAfterWallSqFt: number;
  readonly kitchenHasCounter: boolean;
  readonly kitchenHasFridge: boolean;
  readonly kitchenRouteCrossesHob: boolean;
  readonly balconyAfterWallSqFt: number;
  readonly balconyMinClearDepthMm: number | null;
  readonly utilityAfterWallSqFt: number;
  readonly livingDiningSeatCheckOk: boolean;
  readonly bedrooms: readonly BedroomLivabilityMetrics[];
  readonly routes: readonly GeometricRouteMeasurement[];
  readonly windowExposureIssues: readonly string[];
  readonly doorSwingConflicts: readonly string[];
  readonly issues: readonly string[];
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

const toRing = (p: Polygon): clip.Ring => p.points.map((pt): [number, number] => [pt.x, pt.y]);

function multiPolyAreaMm2(mp: clip.MultiPolygon): number {
  let sum = 0;
  for (const poly of mp) {
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r]!;
      const pts = ring.map(([x, y]) => ({ x: x!, y: y! }));
      const a = polygonArea({ points: pts });
      sum += r === 0 ? a : -a;
    }
  }
  return sum;
}

function wallsUnionForFloor(floor: Floor): clip.MultiPolygon {
  const polys: clip.Polygon[] = floor.walls.map((w) => [toRing(wallToPolygon(w))]);
  if (!polys.length) return [];
  try {
    return clip.union(polys[0]!, ...polys.slice(1));
  } catch {
    let acc: clip.MultiPolygon = [polys[0]!];
    for (let i = 1; i < polys.length; i++) {
      try {
        acc = clip.union(acc, polys[i]!);
      } catch {
        const snapped: clip.Polygon = [polys[i]![0]!.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])];
        try {
          acc = clip.union(acc, snapped);
        } catch {
          // Leave wall out of cached union only if polygon-clipping rejects micro-sliver
        }
      }
    }
    return acc;
  }
}

export function measureWallSubtractedRoomEnvelope(
  room: Room,
  wallsUnion: clip.MultiPolygon,
): {
  afterWallMm2: number;
  orientedShortMm: number;
  orientedLongMm: number;
  inscribedWidthMm: number;
  inscribedHeightMm: number;
  clearBox: Box;
} {
  const diff = wallsUnion.length
    ? clip.difference([toRing(room.boundary)], wallsUnion)
    : [[toRing(room.boundary)]];
  const afterWallMm2 = multiPolyAreaMm2(diff);
  let largestOuter: Polygon = room.boundary;
  let largestArea = -1;
  for (const poly of diff) {
    const outerPts = (poly[0] ?? []).map(([x, y]) => ({ x: x!, y: y! }));
    if (outerPts.length < 3) continue;
    const p = { points: outerPts };
    const a = polygonArea(p);
    if (a > largestArea) {
      largestArea = a;
      largestOuter = p;
    }
  }
  const od = orientedDimensions(largestOuter);
  const ins = inscribedFurnishingBox(largestOuter);
  const clearBox: Box = ins ?? {
    minX: Math.min(...largestOuter.points.map((p) => p.x)),
    minY: Math.min(...largestOuter.points.map((p) => p.y)),
    maxX: Math.max(...largestOuter.points.map((p) => p.x)),
    maxY: Math.max(...largestOuter.points.map((p) => p.y)),
  };
  return {
    afterWallMm2,
    orientedShortMm: od.shortDim,
    orientedLongMm: od.longDim,
    inscribedWidthMm: ins ? ins.maxX - ins.minX : od.shortDim,
    inscribedHeightMm: ins ? ins.maxY - ins.minY : od.longDim,
    clearBox,
  };
}

function itemBox(item: CanonicalFurnitureItem): Box {
  return {
    minX: item.xMm,
    minY: item.yMm,
    maxX: item.xMm + item.widthMm,
    maxY: item.yMm + item.depthMm,
  };
}

function expandedItemObstacles(item: CanonicalFurnitureItem): Box[] {
  const b = itemBox(item);
  // Bare catalog dining tables (<= 1050 mm short side, e.g. 1200x850 or 1800x950) need
  // a 450 mm seated-chair apron; pre-expanded dining sets (e.g. 1200x1750 or 1870x2720
  // from fit-compact-room.ts) already include chairs inside their stored footprint.
  if (item.kind === 'dining_table_4' || item.kind === 'dining_table_6' || item.type === 'table') {
    const shortSide = Math.min(item.widthMm, item.depthMm);
    if (shortSide <= 1050) {
      return [{ minX: b.minX - 450, minY: b.minY - 450, maxX: b.maxX + 450, maxY: b.maxY + 450 }];
    }
  }
  return [b];
}

function boxesOverlap(a: Box, b: Box, tol = 1): boolean {
  return a.minX < b.maxX - tol && a.maxX > b.minX + tol && a.minY < b.maxY - tol && a.maxY > b.minY + tol;
}

function pointInPoly(pt: Point, pts: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x, yi = pts[i]!.y;
    const xj = pts[j]!.x, yj = pts[j]!.y;
    if ((yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

interface SolidBar {
  ax: number;
  ay: number;
  ux: number;
  uy: number;
  len: number;
  halfT: number;
}

function subtractIntervals(len: number, cutouts: Array<[number, number]>): Array<[number, number]> {
  if (!cutouts.length) return [[0, len]];
  const sorted = cutouts
    .map(([a, b]): [number, number] => [Math.max(0, Math.min(a, b)), Math.min(len, Math.max(a, b))])
    .filter(([a, b]) => b - a > 0.5)
    .sort((x, y) => x[0] - y[0]);
  const merged: Array<[number, number]> = [];
  for (const cur of sorted) {
    const last = merged[merged.length - 1];
    if (last && cur[0] <= last[1] + 0.5) {
      last[1] = Math.max(last[1], cur[1]);
    } else {
      merged.push([cur[0], cur[1]]);
    }
  }
  const solid: Array<[number, number]> = [];
  let cursor = 0;
  for (const [lo, hi] of merged) {
    if (lo - cursor > 0.5) solid.push([cursor, lo]);
    cursor = Math.max(cursor, hi);
  }
  if (len - cursor > 0.5) solid.push([cursor, len]);
  return solid;
}

function buildSolidBar(ax: number, ay: number, bx: number, by: number, halfT: number, cutouts: Array<[number, number]> = []): SolidBar[] {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return [];
  const ux = dx / len;
  const uy = dy / len;
  return subtractIntervals(len, cutouts).map(([t0, t1]) => ({
    ax: ax + ux * t0,
    ay: ay + uy * t0,
    ux,
    uy,
    len: t1 - t0,
    halfT,
  }));
}

function distPointToBar(x: number, y: number, bar: SolidBar): number {
  const rx = x - bar.ax;
  const ry = y - bar.ay;
  const along = rx * bar.ux + ry * bar.uy;
  const perp = Math.abs(-rx * bar.uy + ry * bar.ux);
  const da = along < 0 ? -along : along > bar.len ? along - bar.len : 0;
  const dp = perp > bar.halfT ? perp - bar.halfT : 0;
  return da === 0 && dp === 0 ? 0 : Math.hypot(da, dp);
}

function distPointToBox(x: number, y: number, b: Box): number {
  const dx = x < b.minX ? b.minX - x : x > b.maxX ? x - b.maxX : 0;
  const dy = y < b.minY ? b.minY - y : y > b.maxY ? y - b.maxY : 0;
  return dx === 0 && dy === 0 ? 0 : Math.hypot(dx, dy);
}

function traceGeometricPath(
  floor: Floor,
  unitRooms: readonly Room[],
  allowedIds: ReadonlySet<string>,
  startRoomId: string,
  endRoomId: string,
  obstacles: readonly Box[],
  laneMm = 650,
  options?: { startPoint?: Point; minEndEntryDepthMm?: number; entryDoorWidthMm?: number; startDoorId?: string },
): {
  connected: boolean;
  lengthMm: number | null;
  turns: number | null;
  worstPinchMm: number | null;
  blockedByObstacles: boolean;
  conflictReason?: string;
} {
  const allowedRooms = unitRooms.filter((r) => allowedIds.has(r.id));
  const startRoom = allowedRooms.find((r) => r.id === startRoomId);
  const endRoom = allowedRooms.find((r) => r.id === endRoomId);
  if (!allowedRooms.length || !startRoom || !endRoom) {
    return { connected: false, lengthMm: null, turns: null, worstPinchMm: null, blockedByObstacles: false };
  }
  if (options?.entryDoorWidthMm !== undefined && options.entryDoorWidthMm < laneMm) {
    return {
      connected: false,
      lengthMm: null,
      turns: null,
      worstPinchMm: Math.round(options.entryDoorWidthMm),
      blockedByObstacles: true,
      conflictReason: `Entry door clear width ${Math.round(options.entryDoorWidthMm)} mm is narrower than required ${laneMm} mm`,
    };
  }
  const centerOfRoom = (r: Room): Point => {
    const pts = r.boundary.points;
    if (!pts.length) return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    return {
      x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
      y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
    };
  };
  const startPt = options?.startPoint ?? centerOfRoom(startRoom);
  const minEndDist = options?.minEndEntryDepthMm ?? 0;
  const half = laneMm / 2;

  // Build oriented solid wall bars by subtracting ONLY actual passable door apertures
  // hosted on THAT specific wall (never letting a door punch holes in neighboring walls).
  const isDoorPassable = (d: Floor['doors'][number]): boolean =>
    (options?.startDoorId !== undefined && d.id === options.startDoorId) ||
    d.connectsRooms.every((id) => allowedIds.has(id));

  const passableDoors = floor.doors.filter(isDoorPassable);
  const startDoor = options?.startDoorId ? floor.doors.find((d) => d.id === options.startDoorId) : undefined;
  const startDoorWall = startDoor ? floor.walls.find((w) => w.id === startDoor.wallId) : undefined;
  const effectiveStartPt: Point = (() => {
    if (startDoor && startDoorWall) {
      const seg = computeDoorOpeningSegment(startDoor, startDoorWall);
      return { x: (seg.start.x + seg.end.x) / 2, y: (seg.start.y + seg.end.y) / 2 };
    }
    return startPt;
  })();

  // Determine dominant room orientation (mod 90 deg) using length-weighted 4*alpha circular mean.
  // Aligning the BFS lattice to the corridor's own frame eliminates rotated-grid aliasing so
  // rigid transforms (rotations, reflections, translations) yield consistent clearance decisions.
  let sumCos4 = 0;
  let sumSin4 = 0;
  for (const r of allowedRooms) {
    const pts = r.boundary.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      const ang4 = Math.atan2(dy, dx) * 4;
      sumCos4 += Math.cos(ang4) * len;
      sumSin4 += Math.sin(ang4) * len;
    }
  }
  const thetaRaw = (sumCos4 !== 0 || sumSin4 !== 0) ? Math.atan2(sumSin4, sumCos4) / 4 : 0;
  const theta = Math.abs(thetaRaw) < 1e-4 ? 0 : thetaRaw;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  const ox = effectiveStartPt.x;
  const oy = effectiveStartPt.y;
  const toLocal = (p: Point): { u: number; v: number } => {
    const dx = p.x - ox;
    const dy = p.y - oy;
    return { u: dx * cosT + dy * sinT, v: -dx * sinT + dy * cosT };
  };
  const toWorld = (u: number, v: number): Point => ({
    x: ox + u * cosT - v * sinT,
    y: oy + u * sinT + v * cosT,
  });

  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
  for (const r of allowedRooms) {
    for (const p of r.boundary.points) {
      const lp = toLocal(p);
      minU = Math.min(minU, lp.u);
      minV = Math.min(minV, lp.v);
      maxU = Math.max(maxU, lp.u);
      maxV = Math.max(maxV, lp.v);
    }
  }
  const areaMm2 = Math.max(0, (maxU - minU) * (maxV - minV));
  const step = areaMm2 <= 45_000_000 ? 25 : 50;
  // Snap local lattice origin so effectiveStartPt (u=0, v=0) sits on a grid node.
  const originU = -Math.ceil(Math.max(0, -minU) / step) * step;
  const originV = -Math.ceil(Math.max(0, -minV) / step) * step;
  const cols = Math.max(2, Math.ceil((maxU - originU) / step) + 1);
  const rows = Math.max(2, Math.ceil((maxV - originV) / step) + 1);
  if (cols * rows > 320_000) {
    return {
      connected: false,
      lengthMm: null,
      turns: null,
      worstPinchMm: null,
      blockedByObstacles: false,
      conflictReason: 'Clear width unknown: search grid exceeded safety limit',
    };
  }

  // Compute inward perpendicular unit normal for entry depth checking (excludes threshold slide).
  let entryInwardNormal: Point | null = null;
  if (minEndDist > 0 && effectiveStartPt) {
    if (startDoorWall) {
      const dx = startDoorWall.endPoint.x - startDoorWall.startPoint.x;
      const dy = startDoorWall.endPoint.y - startDoorWall.startPoint.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        const n1 = { x: -dy / len, y: dx / len };
        const n2 = { x: dy / len, y: -dx / len };
        const p1 = { x: effectiveStartPt.x + n1.x * 120, y: effectiveStartPt.y + n1.y * 120 };
        const p2 = { x: effectiveStartPt.x + n2.x * 120, y: effectiveStartPt.y + n2.y * 120 };
        const in1 = allowedRooms.some((r) => pointInPoly(p1, r.boundary.points));
        const in2 = allowedRooms.some((r) => pointInPoly(p2, r.boundary.points));
        if (in1 && !in2) entryInwardNormal = n1;
        else if (in2 && !in1) entryInwardNormal = n2;
      }
    }
    if (!entryInwardNormal) {
      const ec = centerOfRoom(endRoom);
      const dx = ec.x - effectiveStartPt.x;
      const dy = ec.y - effectiveStartPt.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) entryInwardNormal = { x: dx / len, y: dy / len };
    }
  }

  const relevantWalls = floor.walls.filter(
    (w) => w.roomIds.some((id) => allowedIds.has(id)) || (startDoorWall && w.id === startDoorWall.id),
  );

  // Collect exact door aperture zones for width reporting (when passing through a doorway).
  const doorApertures: Array<{ id: string; widthMm: number; cx: number; cy: number; ux: number; uy: number; halfLen: number; halfThick: number }> = [];
  for (const d of passableDoors) {
    const hw = floor.walls.find((w) => w.id === d.wallId);
    if (!hw) continue;
    const seg = computeDoorOpeningSegment(d, hw);
    const dx = seg.end.x - seg.start.x;
    const dy = seg.end.y - seg.start.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) continue;
    doorApertures.push({
      id: d.id,
      widthMm: d.width,
      cx: (seg.start.x + seg.end.x) / 2,
      cy: (seg.start.y + seg.end.y) / 2,
      ux: dx / len,
      uy: dy / len,
      halfLen: len / 2,
      halfThick: Math.max(75, hw.thickness / 2 + 25),
    });
  }

  const matchingDoor = (x: number, y: number): (typeof doorApertures)[number] | undefined =>
    doorApertures.find((da) => {
      const rx = x - da.cx;
      const ry = y - da.cy;
      return Math.abs(rx * da.ux + ry * da.uy) <= da.halfLen + 1 && Math.abs(-rx * da.uy + ry * da.ux) <= da.halfThick;
    });

  // Unshared outer boundary edges of the allowed room set act as zero-thickness barriers
  // so unwalled room edges (e.g. wall-end gap tests) still bound the true clear lane width.
  const allAllowedEdges: Array<{ ax: number; ay: number; bx: number; by: number; roomId: string }> = [];
  for (const r of allowedRooms) {
    const pts = r.boundary.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) >= 1) {
        allAllowedEdges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, roomId: r.id });
      }
    }
  }
  const buildBoundaryBars = (minDoorWidth: number): SolidBar[] => {
    const bars: SolidBar[] = [];
    for (const e of allAllowedEdges) {
      const dx = e.bx - e.ax;
      const dy = e.by - e.ay;
      const len = Math.hypot(dx, dy);
      const ux = dx / len;
      const uy = dy / len;
      const cutouts: Array<[number, number]> = [];
      // Subtract collinear segments shared with any OTHER allowed room.
      for (const other of allAllowedEdges) {
        if (other.roomId === e.roomId) continue;
        const p1 = -(other.ax - e.ax) * uy + (other.ay - e.ay) * ux;
        const p2 = -(other.bx - e.ax) * uy + (other.by - e.ay) * ux;
        if (Math.abs(p1) <= 2 && Math.abs(p2) <= 2) {
          const t1 = (other.ax - e.ax) * ux + (other.ay - e.ay) * uy;
          const t2 = (other.bx - e.ax) * ux + (other.by - e.ay) * uy;
          const lo = Math.max(0, Math.min(t1, t2));
          const hi = Math.min(len, Math.max(t1, t2));
          if (hi - lo > 0.5) cutouts.push([lo, hi]);
        }
      }
      // Subtract startDoor aperture (connecting outside to startRoom).
      if (startDoor && startDoorWall && startDoor.width >= minDoorWidth) {
        const seg = computeDoorOpeningSegment(startDoor, startDoorWall);
        const p1 = -(seg.start.x - e.ax) * uy + (seg.start.y - e.ay) * ux;
        const p2 = -(seg.end.x - e.ax) * uy + (seg.end.y - e.ay) * ux;
        if (Math.abs(p1) <= startDoorWall.thickness / 2 + 5 && Math.abs(p2) <= startDoorWall.thickness / 2 + 5) {
          const t1 = (seg.start.x - e.ax) * ux + (seg.start.y - e.ay) * uy;
          const t2 = (seg.end.x - e.ax) * ux + (seg.end.y - e.ay) * uy;
          cutouts.push([Math.min(t1, t2), Math.max(t1, t2)]);
        }
      }
      bars.push(...buildSolidBar(e.ax, e.ay, e.bx, e.by, 0, cutouts));
    }
    return bars;
  };

  const buildSolidWallBars = (minDoorWidth: number): SolidBar[] => {
    const bars: SolidBar[] = [];
    for (const w of relevantWalls) {
      const dx = w.endPoint.x - w.startPoint.x;
      const dy = w.endPoint.y - w.startPoint.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const ux = dx / len;
      const uy = dy / len;
      const cutouts: Array<[number, number]> = [];
      for (const d of passableDoors) {
        if (d.wallId !== w.id) continue;
        if (d.width < minDoorWidth) continue;
        const seg = computeDoorOpeningSegment(d, w);
        const t1 = (seg.start.x - w.startPoint.x) * ux + (seg.start.y - w.startPoint.y) * uy;
        const t2 = (seg.end.x - w.startPoint.x) * ux + (seg.end.y - w.startPoint.y) * uy;
        cutouts.push([Math.min(t1, t2), Math.max(t1, t2)]);
      }
      bars.push(...buildSolidBar(w.startPoint.x, w.startPoint.y, w.endPoint.x, w.endPoint.y, w.thickness / 2, cutouts));
    }
    return bars;
  };

  const solidBarsStrict = [...buildSolidWallBars(laneMm), ...buildBoundaryBars(laneMm)];
  const solidBarsRelaxed = [...buildSolidWallBars(0), ...buildBoundaryBars(0)];

  const minHalfClearanceMm = (x: number, y: number, bars: readonly SolidBar[], includeObstacles: boolean): number => {
    let minD = Infinity;
    for (const bar of bars) {
      const d = distPointToBar(x, y, bar);
      if (d < minD) minD = d;
    }
    if (includeObstacles) {
      for (const o of obstacles) {
        const d = distPointToBox(x, y, o);
        if (d < minD) minD = d;
      }
    }
    return minD;
  };

  const isCellOpen = (x: number, y: number, checkObs: boolean): boolean => {
    const dHit = matchingDoor(x, y);
    const insideAllowed =
      allowedRooms.some((r) => pointInPoly({ x, y }, r.boundary.points)) ||
      Boolean(startDoor && dHit?.id === startDoor.id);
    if (!insideAllowed) return false;
    if (checkObs) {
      return minHalfClearanceMm(x, y, solidBarsStrict, true) >= half - 0.05;
    }
    if (dHit && dHit.widthMm > 0) return true;
    return minHalfClearanceMm(x, y, solidBarsRelaxed, false) >= 0.5;
  };

  const segmentOpen = (a: Point, b: Point, checkObs: boolean): boolean => {
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(dist / 25));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (!isCellOpen(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, checkObs)) return false;
    }
    return true;
  };

  const toIdx = (pt: Point) => {
    const lp = toLocal(pt);
    const c = Math.max(0, Math.min(cols - 1, Math.round((lp.u - originU) / step)));
    const r = Math.max(0, Math.min(rows - 1, Math.round((lp.v - originV) / step)));
    return [c, r] as const;
  };
  const nodeWorld = (c: number, r: number): Point => toWorld(originU + c * step, originV + r * step);

  const bfs = (checkObs: boolean): { ok: boolean; distMm: number; turns: number; worstPinchMm: number | null; narrowDoorWidthMm: number | null } => {
    const [sc0, sr0] = toIdx(effectiveStartPt);
    const snapInRoom = (room: Room, c0: number, r0: number, maxRadius: number): [number, number] | null => {
      for (let rad = 0; rad <= maxRadius; rad++) {
        for (let dc = -rad; dc <= rad; dc++) {
          for (let dr = -rad; dr <= rad; dr++) {
            if (Math.abs(dc) !== rad && Math.abs(dr) !== rad) continue;
            const c = c0 + dc, r = r0 + dr;
            if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
            const wp = nodeWorld(c, r);
            if (!pointInPoly(wp, room.boundary.points) && !(startDoor && matchingDoor(wp.x, wp.y)?.id === startDoor.id)) continue;
            if (!isCellOpen(wp.x, wp.y, checkObs)) continue;
            if (options?.startPoint && rad > 1 && !segmentOpen(effectiveStartPt, wp, checkObs)) continue;
            return [c, r];
          }
        }
      }
      return null;
    };
    const maxSnap = options?.startPoint ? Math.ceil(Math.max(150, (startDoorWall?.thickness ?? 150) / 2 + 100) / step) : Math.max(cols, rows);
    const s = snapInRoom(startRoom, sc0, sr0, maxSnap);
    if (!s) return { ok: false, distMm: 0, turns: 0, worstPinchMm: null, narrowDoorWidthMm: null };

    const activeBars = checkObs ? solidBarsStrict : solidBarsRelaxed;
    const visited = new Int8Array(cols * rows);
    const parent = new Int32Array(cols * rows).fill(-1);
    const dirAt = new Int8Array(cols * rows).fill(-1);
    const dist = new Int32Array(cols * rows).fill(0);
    const sKey = s[0] + s[1] * cols;
    const q: number[] = [sKey];
    visited[sKey] = 1;
    const dirs: readonly [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let head = 0;
    while (head < q.length) {
      const cur = q[head++]!;
      const cc = cur % cols;
      const rr = Math.floor(cur / cols);
      const wp = nodeWorld(cc, rr);
      const wx = wp.x;
      const wy = wp.y;
      const inwardOk =
        minEndDist <= 0 ||
        (entryInwardNormal
          ? (wx - effectiveStartPt.x) * entryInwardNormal.x + (wy - effectiveStartPt.y) * entryInwardNormal.y >= minEndDist - 0.5
          : dist[cur]! * step >= minEndDist);
      const reachedEnd = pointInPoly(wp, endRoom.boundary.points) && inwardOk;
      if (reachedEnd) {
        let turns = 0;
        let prevD = -1;
        let p = cur;
        let worstPinch = options?.entryDoorWidthMm ?? Infinity;
        let narrowDoor: number | null = null;
        while (p >= 0) {
          const pc = p % cols;
          const pr = Math.floor(p / cols);
          const pp = nodeWorld(pc, pr);
          const px = pp.x;
          const py = pp.y;
          const dHit = matchingDoor(px, py);
          if (dHit) {
            worstPinch = Math.min(worstPinch, dHit.widthMm);
            if (dHit.widthMm < laneMm) {
              narrowDoor = narrowDoor === null ? dHit.widthMm : Math.min(narrowDoor, dHit.widthMm);
            }
          }
          const clr = minHalfClearanceMm(px, py, activeBars, checkObs) * 2;
          if (Number.isFinite(clr)) worstPinch = Math.min(worstPinch, clr);
          if (p === sKey) break;
          const d = dirAt[p]!;
          if (prevD >= 0 && d >= 0 && d !== prevD) turns++;
          prevD = d;
          p = parent[p]!;
        }
        return {
          ok: true,
          distMm: dist[cur]! * step,
          turns,
          worstPinchMm: Number.isFinite(worstPinch) ? Math.round(worstPinch) : null,
          narrowDoorWidthMm: narrowDoor !== null ? Math.round(narrowDoor) : null,
        };
      }
      for (let di = 0; di < dirs.length; di++) {
        const nc = cc + dirs[di]![0];
        const nr = rr + dirs[di]![1];
        if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
        const nk = nc + nr * cols;
        if (visited[nk]) continue;
        const np = nodeWorld(nc, nr);
        if (!isCellOpen(np.x, np.y, checkObs)) continue;
        visited[nk] = 1;
        parent[nk] = cur;
        dirAt[nk] = di;
        dist[nk] = dist[cur]! + 1;
        q.push(nk);
      }
    }
    return { ok: false, distMm: 0, turns: 0, worstPinchMm: null, narrowDoorWidthMm: null };
  };

  const withObs = bfs(true);
  if (withObs.ok && (withObs.worstPinchMm === null || withObs.worstPinchMm >= laneMm)) {
    return {
      connected: true,
      lengthMm: withObs.distMm,
      turns: withObs.turns,
      worstPinchMm: withObs.worstPinchMm,
      blockedByObstacles: false,
    };
  }
  const geomOnly = bfs(false);
  const measuredPinch = withObs.ok ? withObs.worstPinchMm : (geomOnly.narrowDoorWidthMm ?? geomOnly.worstPinchMm);
  return {
    connected: false,
    lengthMm: geomOnly.ok ? geomOnly.distMm : null,
    turns: geomOnly.ok ? geomOnly.turns : null,
    worstPinchMm: measuredPinch,
    blockedByObstacles: geomOnly.ok,
    ...(geomOnly.ok && geomOnly.narrowDoorWidthMm !== null
      ? { conflictReason: `Door aperture ${geomOnly.narrowDoorWidthMm} mm is narrower than required ${laneMm} mm` }
      : geomOnly.ok && measuredPinch !== null && measuredPinch < laneMm
        ? { conflictReason: `Clear passage width ${measuredPinch} mm is narrower than required ${laneMm} mm` }
        : {}),
  };
}

export function measureUnitLivabilityMetrics(
  floor: Floor,
  unitId: string,
  targetCarpetSqFt: number | null = null,
): FlatLivabilityMetrics {
  const unit = floor.apartmentUnits?.find((u) => u.id === unitId);
  const bhkType = unit?.unitType ?? 'UNKNOWN';
  const unitRooms = floor.rooms.filter((r) => r.unitId === unitId);
  const wallsUnion = wallsUnionForFloor(floor);
  const envCache = new Map<string, ReturnType<typeof measureWallSubtractedRoomEnvelope>>();
  const envOf = (r: Room) => {
    let e = envCache.get(r.id);
    if (!e) {
      e = measureWallSubtractedRoomEnvelope(r, wallsUnion);
      envCache.set(r.id, e);
    }
    return e;
  };

  const circRooms = unitRooms.filter((r) => r.type === RoomType.Corridor || r.type === RoomType.Foyer);
  let foyerMm2 = 0, passageMm2 = 0, lobbyMm2 = 0;
  for (const cr of circRooms) {
    const a = envOf(cr).afterWallMm2;
    if (cr.type === RoomType.Foyer || /foyer/i.test(cr.name)) foyerMm2 += a;
    else if (/lobby/i.test(cr.name)) lobbyMm2 += a;
    else passageMm2 += a;
  }
  const totalCircSqFt = (foyerMm2 + passageMm2 + lobbyMm2) / SQ_FT_MM2;
  const circPct = targetCarpetSqFt && targetCarpetSqFt > 0 ? (totalCircSqFt / targetCarpetSqFt) * 100 : 0;

  const livingDiningRooms = unitRooms.filter(
    (r) => r.type === RoomType.Living || r.type === RoomType.Dining || r.type === RoomType.FamilyLiving,
  );
  const livingDiningSqFt = livingDiningRooms.reduce((s, r) => s + envOf(r).afterWallMm2, 0) / SQ_FT_MM2;
  const kitchenRooms = unitRooms.filter((r) => r.type === RoomType.Kitchen);
  const kitchenSqFt = kitchenRooms.reduce((s, r) => s + envOf(r).afterWallMm2, 0) / SQ_FT_MM2;
  const balconies = unitRooms.filter((r) => r.type === RoomType.Balcony);
  const balconySqFt = balconies.reduce((s, r) => s + envOf(r).afterWallMm2, 0) / SQ_FT_MM2;
  const balconyMinClearDepthMm = balconies.length
    ? Math.min(...balconies.map((b) => envOf(b).orientedShortMm))
    : null;
  const utilities = unitRooms.filter((r) => r.type === RoomType.Utility);
  const utilitySqFt = utilities.reduce((s, r) => s + envOf(r).afterWallMm2, 0) / SQ_FT_MM2;

  const unitFurn = (floor.furniture ?? []).filter((f) => {
    const rm = unitRooms.find((r) => r.id === f.roomId);
    return Boolean(rm);
  });

  // Door swing conflicts against solid interior fixtures (non-rug)
  const doorSwingConflicts: string[] = [];
  for (const door of floor.doors) {
    if (!door.connectsRooms.some((id) => unitRooms.some((r) => r.id === id))) continue;
    if (door.type !== DoorType.Single) continue;
    const wall = floor.walls.find((w) => w.id === door.wallId);
    if (!wall) continue;
    const swing = computeDoorSwingPolygon(door, wall);
    const sPts = swing.points;
    if (sPts.length < 3) continue;
    const sBox: Box = {
      minX: Math.min(...sPts.map((p: Point) => p.x)),
      minY: Math.min(...sPts.map((p: Point) => p.y)),
      maxX: Math.max(...sPts.map((p: Point) => p.x)),
      maxY: Math.max(...sPts.map((p: Point) => p.y)),
    };
    for (const item of unitFurn) {
      if (item.kind === 'area_rug' || item.mountType === 'ceiling' || item.category === 'lighting') continue;
      if (!door.connectsRooms.includes(item.roomId)) continue;
      if (boxesOverlap(sBox, itemBox(item), 35)) {
        const ib = itemBox(item);
        const itemPoly: Polygon = {
          points: [
            { x: ib.minX, y: ib.minY },
            { x: ib.maxX, y: ib.minY },
            { x: ib.maxX, y: ib.maxY },
            { x: ib.minX, y: ib.maxY },
          ],
        };
        if (polygonIntersectionArea(swing, itemPoly) > 1225) {
          doorSwingConflicts.push(`${door.id} swing overlaps ${item.id}`);
        }
      }
    }
  }

  // Kitchen check
  const kItems = kitchenRooms.flatMap((k) => unitFurn.filter((i) => i.roomId === k.id));
  const kitchenHasCounter = kItems.some((i) => i.type === 'counter' || i.kind === 'kitchen_counter');
  const kitchenHasFridge = kItems.some((i) => i.type === 'fridge' || i.kind === 'refrigerator');
  const hob = kItems.find((i) => i.type === 'stove' || i.kind === 'stove_hob');
  // Detect whether entry->utility or living->utility path passes across hob zone
  const kitchenRouteCrossesHob = Boolean(
    hob &&
      utilities.length > 0 &&
      kitchenRooms[0] &&
      !traceGeometricPath(
        floor,
        unitRooms,
        new Set([kitchenRooms[0].id, utilities[0]!.id]),
        kitchenRooms[0].id,
        utilities[0]!.id,
        [itemBox(hob)],
        600,
      ).connected,
  );

  // Living & Dining seating check (chairs unobstructed & not overlapping sofa/TV)
  const ldItems = livingDiningRooms.flatMap((l) => unitFurn.filter((i) => i.roomId === l.id));
  const hasSofa = ldItems.some((i) => i.type === 'sofa' || /sofa/i.test(i.kind ?? ''));
  const hasDining = ldItems.some((i) => i.type === 'table' || /dining_table/i.test(i.kind ?? ''));
  let livingDiningSeatCheckOk = hasSofa && hasDining;
  if (livingDiningSeatCheckOk) {
    for (let i = 0; i < ldItems.length; i++) {
      for (let j = i + 1; j < ldItems.length; j++) {
        const a = ldItems[i]!;
        const b = ldItems[j]!;
        if (a.kind === 'area_rug' || b.kind === 'area_rug') continue;
        if (boxesOverlap(itemBox(a), itemBox(b), 25)) {
          livingDiningSeatCheckOk = false;
        }
      }
    }
  }

  // Bedroom livability & hierarchy
  const bedroomRooms = unitRooms.filter((r) => r.type === RoomType.Bedroom);
  const storageRooms = unitRooms.filter((r) => r.type === RoomType.Storage);
  const bathRooms = unitRooms.filter((r) => r.type === RoomType.Bathroom);

  const bedrooms: BedroomLivabilityMetrics[] = bedroomRooms.map((br) => {
    const env = envOf(br);
    const isMaster = /master/i.test(br.name) || br.id.endsWith('__bed_0');
    const items = unitFurn.filter((i) => i.roomId === br.id);
    const bed = items.find((i) => i.type === 'bed' || /^bed_/.test(i.kind ?? ''));
    let bedsideLeftClearMm: number | null = null;
    let bedsideRightClearMm: number | null = null;
    let footClearMm: number | null = null;
    if (bed) {
      const bBox: Box = env.clearBox;
      const obs = items.filter((i) => i !== bed).map(itemBox);
      const horizontal = bed.widthMm > bed.depthMm || bed.rotationDeg === 90 || bed.rotationDeg === 270;
      // Long edges run along width if horizontal, depth if vertical
      if (horizontal) {
        let lo = bBox.minY, hi = bBox.maxY;
        for (const o of obs) {
          if (o.maxX <= bed.xMm || o.minX >= bed.xMm + bed.widthMm) continue;
          if (o.maxY <= bed.yMm) lo = Math.max(lo, o.maxY);
          else if (o.minY >= bed.yMm + bed.depthMm) hi = Math.min(hi, o.minY);
        }
        bedsideLeftClearMm = Math.round(bed.yMm - lo);
        bedsideRightClearMm = Math.round(hi - (bed.yMm + bed.depthMm));
        const headEast = bed.rotationDeg === 90;
        let fLo = bBox.minX, fHi = bBox.maxX;
        for (const o of obs) {
          if (o.maxY <= bed.yMm || o.minY >= bed.yMm + bed.depthMm) continue;
          if (o.maxX <= bed.xMm) fLo = Math.max(fLo, o.maxX);
          else if (o.minX >= bed.xMm + bed.widthMm) fHi = Math.min(fHi, o.minX);
        }
        footClearMm = Math.round(headEast ? bed.xMm - fLo : fHi - (bed.xMm + bed.widthMm));
      } else {
        let lo = bBox.minX, hi = bBox.maxX;
        for (const o of obs) {
          if (o.maxY <= bed.yMm || o.minY >= bed.yMm + bed.depthMm) continue;
          if (o.maxX <= bed.xMm) lo = Math.max(lo, o.maxX);
          else if (o.minX >= bed.xMm + bed.widthMm) hi = Math.min(hi, o.minX);
        }
        bedsideLeftClearMm = Math.round(bed.xMm - lo);
        bedsideRightClearMm = Math.round(hi - (bed.xMm + bed.widthMm));
        const headSouth = bed.rotationDeg === 0;
        let fLo = bBox.minY, fHi = bBox.maxY;
        for (const o of obs) {
          if (o.maxX <= bed.xMm || o.minX >= bed.xMm + bed.widthMm) continue;
          if (o.maxY <= bed.yMm) fLo = Math.max(fLo, o.maxY);
          else if (o.minY >= bed.yMm + bed.depthMm) fHi = Math.min(fHi, o.minY);
        }
        // rotationDeg 0 places headboard along maxY (south), foot opens toward fLo (north).
        footClearMm = Math.round(headSouth ? bed.yMm - fLo : fHi - (bed.yMm + bed.depthMm));
      }
    }
    const bedsideMinClearMm =
      bedsideLeftClearMm !== null && bedsideRightClearMm !== null
        ? Math.min(bedsideLeftClearMm, bedsideRightClearMm)
        : null;

    // Separate directly connected storage/closet owned by this bedroom only
    const ownedClosets = storageRooms.filter((sr) =>
      floor.doors.some((d) => d.connectsRooms.includes(br.id) && d.connectsRooms.includes(sr.id)),
    );
    const separateClosetSqFt = ownedClosets.reduce((s, c) => s + envOf(c).afterWallMm2, 0) / SQ_FT_MM2;
    const directWardrobes = items.filter((i) => i.type === 'wardrobe' || i.kind === 'wardrobe');
    const closetWardrobes = ownedClosets.flatMap((c) => unitFurn.filter((i) => i.roomId === c.id && (i.type === 'wardrobe' || i.kind === 'wardrobe')));
    const allWardrobes = [...directWardrobes, ...closetWardrobes];
    const accessibleWardrobeFrontageMm = allWardrobes.reduce((sum, w) => sum + Math.max(w.widthMm, w.depthMm), 0);
    const wardrobeClearApproachOk = allWardrobes.length > 0 && allWardrobes.every((w) => {
      const rm = w.roomId === br.id ? br : ownedClosets.find((c) => c.id === w.roomId);
      if (!rm) return false;
      const roomItems = unitFurn.filter((i) => i.roomId === rm.id && i !== w);
      const wb = itemBox(w);
      if (roomItems.some((o) => boxesOverlap(wb, itemBox(o), 15))) return false;
      // Check at least one long-face approach strip (550mm deep) inside room polygon,
      // clear of physical wall footprints and other furniture
      const wideX = w.widthMm >= w.depthMm;
      const strips: Box[] = wideX
        ? [
            { minX: wb.minX, maxX: wb.maxX, minY: wb.minY - 550, maxY: wb.minY },
            { minX: wb.minX, maxX: wb.maxX, minY: wb.maxY, maxY: wb.maxY + 550 },
          ]
        : [
            { minX: wb.minX - 550, maxX: wb.minX, minY: wb.minY, maxY: wb.maxY },
            { minX: wb.maxX, maxX: wb.maxX + 550, minY: wb.minY, maxY: wb.maxY },
          ];
      const rmWallPolys = floor.walls
        .filter((wl) => wl.roomIds.includes(rm.id))
        .map((wl) => wallToPolygon(wl));
      return strips.some((s) => {
        const sPoly: Polygon = {
          points: [
            { x: s.minX, y: s.minY },
            { x: s.maxX, y: s.minY },
            { x: s.maxX, y: s.maxY },
            { x: s.minX, y: s.maxY },
          ],
        };
        if (!containsPolygon(rm.boundary, sPoly)) return false;
        if (rmWallPolys.some((wp) => polygonIntersectionArea(wp, sPoly) > 1)) return false;
        return !roomItems.some((o) => boxesOverlap(s, itemBox(o), 10));
      });
    });

    const attachedBath = bathRooms.find(
      (b) =>
        b.bathroomOwnerRoomId === br.id ||
        floor.doors.some((d) => d.connectsRooms.includes(br.id) && d.connectsRooms.includes(b.id)),
    );
    const bathEnv = attachedBath ? envOf(attachedBath) : undefined;
    const isRealDesk = (i: CanonicalFurnitureItem) =>
      i.mountType !== 'ceiling' &&
      i.category !== 'lighting' &&
      !/fan|light|lamp|sconce|ceiling/i.test(`${i.kind ?? ''} ${i.label ?? ''}`) &&
      (i.kind === 'study_desk' || i.type === 'desk');
    const desk = items.find((i) => i.kind === 'study_desk' && isRealDesk(i)) ?? items.find(isRealDesk);
    return {
      roomId: br.id,
      name: br.name,
      isMaster,
      boundarySqFt: +(polygonArea(br.boundary) / SQ_FT_MM2).toFixed(2),
      afterWallSqFt: +(env.afterWallMm2 / SQ_FT_MM2).toFixed(2),
      separateClosetSqFt: +separateClosetSqFt.toFixed(2),
      orientedClearShortMm: Math.round(env.orientedShortMm),
      orientedClearLongMm: Math.round(env.orientedLongMm),
      inscribedClearWidthMm: Math.round(env.inscribedWidthMm),
      inscribedClearHeightMm: Math.round(env.inscribedHeightMm),
      bedKind: bed?.kind ?? bed?.type ?? null,
      bedsideLeftClearMm,
      bedsideRightClearMm,
      bedsideMinClearMm,
      footClearMm,
      accessibleWardrobeFrontageMm: Math.round(accessibleWardrobeFrontageMm),
      wardrobeClearApproachOk,
      attachedBathSqFt: bathEnv ? +(bathEnv.afterWallMm2 / SQ_FT_MM2).toFixed(2) : null,
      attachedBathShortMm: bathEnv ? Math.round(bathEnv.orientedShortMm) : null,
      attachedBathLongMm: bathEnv ? Math.round(bathEnv.orientedLongMm) : null,
      deskWidthMm: desk ? Math.round(Math.max(desk.widthMm, desk.depthMm)) : null,
      deskDepthMm: desk ? Math.round(Math.min(desk.widthMm, desk.depthMm)) : null,
    };
  });

  // Key everyday geometric routes
  const centerOf = (r: Room): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const living = livingDiningRooms.find((r) => r.type === RoomType.Living) ?? livingDiningRooms[0];
  const dining = unitRooms.find((r) => r.type === RoomType.Dining) ?? living;
  const kitchen = kitchenRooms[0];
  const coreIds = new Set(floor.rooms.filter((r) => !r.unitId).map((r) => r.id));
  const entryDoor = floor.doors.find(
    (d) =>
      d.connectsRooms.some((id) => unitRooms.some((r) => r.id === id)) &&
      d.connectsRooms.some((id) => coreIds.has(id)),
  );
  const isWalkableFloorFixture = (i: CanonicalFurnitureItem): boolean =>
    i.kind === 'area_rug' ||
    i.mountType === 'ceiling' ||
    i.category === 'lighting' ||
    // Flush floor-level wet-zone shower trays are walkable floor surfaces (not solid walls);
    // WC, basin, vanity, sofas, beds, tables, wardrobes, and counters remain strict obstacles.
    i.kind === 'shower_tray' ||
    i.kind === 'shower_enclosure' ||
    i.type === 'shower';
  const allObstacles = unitFurn
    .filter((i) => !isWalkableFloorFixture(i))
    .flatMap(expandedItemObstacles);

  const routes: GeometricRouteMeasurement[] = [];
  const socialAndCircIds = new Set(
    unitRooms
      .filter((r) => [RoomType.Living, RoomType.Dining, RoomType.FamilyLiving, RoomType.Foyer, RoomType.Corridor].includes(r.type))
      .map((r) => r.id),
  );
  const commonBath =
    bathRooms.find(
      (b) => !b.bathroomOwnerRoomId && floor.doors.some((d) => d.connectsRooms.includes(b.id) && d.connectsRooms.some((id) => socialAndCircIds.has(id))),
    ) ??
    bathRooms.find((b) => !b.bathroomOwnerRoomId && /common/i.test(b.name)) ??
    bathRooms.find((b) => !b.bathroomOwnerRoomId);

  if (entryDoor && living) {
    const startCirc = circRooms.find((c) => entryDoor.connectsRooms.includes(c.id)) ?? living;
    const res = traceGeometricPath(
      floor,
      unitRooms,
      new Set([living.id, ...circRooms.map((c) => c.id)]),
      startCirc.id,
      living.id,
      allObstacles,
      750,
      {
        startPoint: entryDoor.position,
        minEndEntryDepthMm: 600,
        entryDoorWidthMm: entryDoor.width,
        startDoorId: entryDoor.id,
      },
    );
    routes.push({
      id: `${unitId}:entry->living`,
      fromRoomId: 'main_entry',
      toRoomId: living.id,
      connected: res.connected,
      lengthMm: res.lengthMm,
      turns: res.turns,
      worstPinchMm: res.worstPinchMm,
      crossesForbiddenRoom: false,
      blockedByFurnitureOrSwing: res.blockedByObstacles,
      ...(res.connected
        ? {}
        : {
            conflictReason:
              res.conflictReason ??
              (res.blockedByObstacles ? 'Path blocked by furniture/obstacles' : 'Disconnected entry to living'),
          }),
    });
  } else if (!entryDoor && living) {
    routes.push({
      id: `${unitId}:entry->living`,
      fromRoomId: 'main_entry',
      toRoomId: living.id,
      connected: false,
      lengthMm: null,
      turns: null,
      worstPinchMm: null,
      crossesForbiddenRoom: false,
      blockedByFurnitureOrSwing: false,
      conflictReason: 'Missing main entrance door connecting common core to apartment unit',
    });
  }
  if (kitchen && dining) {
    const res = traceGeometricPath(floor, unitRooms, new Set([kitchen.id, dining.id, ...socialAndCircIds]), kitchen.id, dining.id, allObstacles, 650);
    routes.push({
      id: `${unitId}:kitchen->dining`,
      fromRoomId: kitchen.id,
      toRoomId: dining.id,
      connected: res.connected,
      lengthMm: res.lengthMm,
      turns: res.turns,
      worstPinchMm: res.worstPinchMm,
      crossesForbiddenRoom: false,
      blockedByFurnitureOrSwing: res.blockedByObstacles,
    });
  }
  if (living && commonBath) {
    const allowed = new Set([...socialAndCircIds, commonBath.id]);
    const res = traceGeometricPath(floor, unitRooms, allowed, living.id, commonBath.id, allObstacles, 550);
    // Double check it didn't require crossing a bedroom, kitchen, utility or balcony
    const directSocial = floor.doors.some(
      (d) => d.connectsRooms.includes(commonBath.id) && d.connectsRooms.some((id) => socialAndCircIds.has(id)),
    );
    routes.push({
      id: `${unitId}:social->common_wc`,
      fromRoomId: living.id,
      toRoomId: commonBath.id,
      connected: res.connected && directSocial,
      lengthMm: res.lengthMm,
      turns: res.turns,
      worstPinchMm: res.worstPinchMm,
      crossesForbiddenRoom: !directSocial,
      blockedByFurnitureOrSwing: res.blockedByObstacles,
      ...(directSocial ? {} : { conflictReason: 'Common WC lacks social/corridor route without crossing bedroom/kitchen' }),
    });
  }
  for (const br of bedroomRooms) {
    if (living) {
      const allowed = new Set([...socialAndCircIds, br.id]);
      const res = traceGeometricPath(floor, unitRooms, allowed, living.id, br.id, allObstacles, 650);
      routes.push({
        id: `${unitId}:living->${br.id}`,
        fromRoomId: living.id,
        toRoomId: br.id,
        connected: res.connected,
        lengthMm: res.lengthMm,
        turns: res.turns,
        worstPinchMm: res.worstPinchMm,
        crossesForbiddenRoom: false,
        blockedByFurnitureOrSwing: res.blockedByObstacles,
      });
    }
    const targetBath = bathRooms.find(
      (b) => b.bathroomOwnerRoomId === br.id || floor.doors.some((d) => d.connectsRooms.includes(br.id) && d.connectsRooms.includes(b.id)),
    ) ?? commonBath;
    if (targetBath) {
      const allowed = new Set([br.id, targetBath.id, ...socialAndCircIds]);
      const res = traceGeometricPath(floor, unitRooms, allowed, br.id, targetBath.id, allObstacles, 550);
      routes.push({
        id: `${unitId}:${br.id}->${targetBath.id}`,
        fromRoomId: br.id,
        toRoomId: targetBath.id,
        connected: res.connected,
        lengthMm: res.lengthMm,
        turns: res.turns,
        worstPinchMm: res.worstPinchMm,
        crossesForbiddenRoom: false,
        blockedByFurnitureOrSwing: res.blockedByObstacles,
      });
    }
  }
  if (kitchen && utilities[0]) {
    const res = traceGeometricPath(floor, unitRooms, new Set([kitchen.id, utilities[0].id]), kitchen.id, utilities[0].id, allObstacles, 600);
    routes.push({
      id: `${unitId}:kitchen->utility`,
      fromRoomId: kitchen.id,
      toRoomId: utilities[0].id,
      connected: res.connected,
      lengthMm: res.lengthMm,
      turns: res.turns,
      worstPinchMm: res.worstPinchMm,
      crossesForbiddenRoom: false,
      blockedByFurnitureOrSwing: res.blockedByObstacles,
    });
  }
  if (living && balconies[0]) {
    const res = traceGeometricPath(floor, unitRooms, new Set([living.id, balconies[0].id]), living.id, balconies[0].id, allObstacles, 600);
    routes.push({
      id: `${unitId}:living->balcony`,
      fromRoomId: living.id,
      toRoomId: balconies[0].id,
      connected: res.connected,
      lengthMm: res.lengthMm,
      turns: res.turns,
      worstPinchMm: res.worstPinchMm,
      crossesForbiddenRoom: false,
      blockedByFurnitureOrSwing: res.blockedByObstacles,
    });
  }
  void centerOf;

  // Exterior window exposure issues
  const windowExposureIssues: string[] = [];
  for (const r of [...livingDiningRooms, ...bedroomRooms, ...kitchenRooms, ...bathRooms]) {
    const adj = measureWindowAdjacency(floor, r);
    if (adj.invalid.length > 0) {
      windowExposureIssues.push(`${r.name}: ${adj.invalid.length} invalid window(s)`);
    }
  }

  const issues: string[] = [];
  if (doorSwingConflicts.length) issues.push(...doorSwingConflicts);
  if (windowExposureIssues.length) issues.push(...windowExposureIssues);
  if (kitchenRouteCrossesHob) issues.push(`${unitId}: kitchen route crosses hob`);
  for (const rt of routes) {
    if (!rt.connected) issues.push(`${rt.id}: route disconnected${rt.conflictReason ? ` (${rt.conflictReason})` : ''}`);
  }

  return {
    floorId: floor.id,
    unitId,
    bhkType,
    targetCarpetSqFt,
    foyerAfterWallSqFt: +(foyerMm2 / SQ_FT_MM2).toFixed(2),
    passageAfterWallSqFt: +(passageMm2 / SQ_FT_MM2).toFixed(2),
    lobbyAfterWallSqFt: +(lobbyMm2 / SQ_FT_MM2).toFixed(2),
    dedicatedCirculationAfterWallSqFt: +totalCircSqFt.toFixed(2),
    dedicatedCirculationPct: +circPct.toFixed(2),
    livingDiningAfterWallSqFt: +livingDiningSqFt.toFixed(2),
    kitchenAfterWallSqFt: +kitchenSqFt.toFixed(2),
    kitchenHasCounter,
    kitchenHasFridge,
    kitchenRouteCrossesHob,
    balconyAfterWallSqFt: +balconySqFt.toFixed(2),
    balconyMinClearDepthMm: balconyMinClearDepthMm !== null ? Math.round(balconyMinClearDepthMm) : null,
    utilityAfterWallSqFt: +utilitySqFt.toFixed(2),
    livingDiningSeatCheckOk,
    bedrooms,
    routes,
    windowExposureIssues,
    doorSwingConflicts,
    issues,
  };
}
