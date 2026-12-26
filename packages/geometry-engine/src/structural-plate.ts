import type { Building, Column, ColumnShape, Floor, Point, Polygon } from '@ai-floor-planner/core';
type FloorBeam = NonNullable<Floor['beams']>[number];
import { occupiedFloorPlate, clipPlateSegment, plateContains } from './occupied-floor-plate';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';

export const ORTHOGONAL_PLOT_ANGLE_TOL_DEG = 2.0;
export const ORTHOGONAL_ALIGN_TOL_MM = 5.0;

export interface OrthogonalFrameAxes {
  readonly isOrthogonalPlot: boolean;
  readonly angleRad: number;
  readonly angleDeg: number;
  readonly basisU: { readonly x: number; readonly y: number };
  readonly basisV: { readonly x: number; readonly y: number };
  readonly toleranceMm: number;
}

export type Plate = MultiPolygon;
// Snap repeated overlay operands to one micron to preserve common vertices.
const snap = (v: number) => Math.round(v * 1000) / 1000;
const ring = (points: readonly Point[]): Ring => points.map(p => [snap(p.x), snap(p.y)]);
const snapPlate = (plate: Plate): Plate => plate.map(p => p.map(r => r.map(([x,y]) => [snap(x),snap(y)])));

const snapPlateToGrid = (plate: Plate, gridMm: number): Plate => {
  const out: Plate = [];
  for (const poly of plate) {
    const newPoly: Ring[] = [];
    for (const r of poly) {
      const cleaned: Ring = [];
      for (const [x, y] of r) {
        const pt: [number, number] = [Math.round(x / gridMm) * gridMm, Math.round(y / gridMm) * gridMm];
        const prev = cleaned[cleaned.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) cleaned.push(pt);
      }
      if (cleaned.length >= 3) newPoly.push(cleaned);
    }
    if (newPoly.length > 0) out.push(newPoly);
  }
  return out;
};

function safeClipOp(
  op: 'union' | 'intersection' | 'difference',
  a: Plate,
  operands: readonly Plate[],
): Plate {
  if (!a.length) return op === 'union' && operands.length ? operands[0]! : [];
  const call = (lhs: Plate, rhsList: readonly Plate[]): Plate => {
    if (op === 'union') return clip.union(lhs, ...rhsList);
    if (op === 'intersection') return rhsList.reduce((acc, r) => (acc.length ? clip.intersection(acc, r) : []), lhs);
    return rhsList.length ? clip.difference(lhs, ...rhsList) : lhs;
  };
  try {
    return call(a, operands);
  } catch {
    for (const gridMm of [1, 5, 10]) {
      try {
        return call(snapPlateToGrid(a, gridMm), operands.map(o => snapPlateToGrid(o, gridMm)).filter(o => o.length > 0));
      } catch {
        // retry on coarser integer grid
      }
    }
    return op === 'difference' || op === 'union' ? a : [];
  }
}

function padPolygonOutwardMm(points: readonly Point[], padMm: number): Ring {
  if (points.length < 3 || padMm <= 0) return ring(points);
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  return ring(
    points.map(p => {
      const dx = p.x - cx;
      const dy = p.y - cy;
      return {
        x: Math.round(p.x + (Math.abs(dx) > 1e-3 ? Math.sign(dx) * padMm : 0)),
        y: Math.round(p.y + (Math.abs(dy) > 1e-3 ? Math.sign(dy) * padMm : 0)),
      };
    }),
  );
}

function isExplicitTerraceRoof(floor: Floor): boolean {
  if (floor.floorUse !== 'ROOF') return false;
  return (
    (floor.rooms ?? []).some(
      r => r.architecturalRole === 'OPEN_TERRACE' || r.type === 'terrace' || r.openToSky === true,
    ) ||
    (floor.walls ?? []).some(w => w.wallUse === 'PARAPET' || (w as { heightClass?: string }).heightClass === 'PARAPET') ||
    (floor.rooms ?? []).some(r => /mumty|ohwt|headroom|water tank|terrace/i.test(r.name ?? ''))
  );
}

function enclosedRooftopRooms(floor: Floor) {
  return (floor.rooms ?? []).filter(r => {
    if (!r.boundary?.points || r.boundary.points.length < 3) return false;
    if (r.openToSky === true) return false;
    const isRoofCoreVestibule =
      ((floor.columns?.length ?? 0) === 0 && /terrace__corridor_vestibule/i.test(r.id)) ||
      /terrace__stair_access/i.test(r.id);
    if (
      r.architecturalRole === 'OPEN_TERRACE' ||
      (r.architecturalRole === 'OPEN_CIRCULATION' && !isRoofCoreVestibule) ||
      r.architecturalRole === 'OPEN_TO_SKY_VOID'
    ) {
      return false;
    }
    if (
      ['terrace', 'balcony', 'garden', 'ots', 'foyer'].includes(r.type) ||
      (r.type === 'corridor' && !isRoofCoreVestibule && /vestibule|open|terrace/i.test(r.name ?? ''))
    ) {
      return false;
    }
    return true;
  });
}

// Service plans describe equipment and parking bays. Their occupied extent is
// the deck supported by the residential plate, bounded by that level's outline.
export function structuralPlates(floors: readonly Floor[], fallback: readonly Point[]) {
  const residential = floors.find(f => f.floorUse === 'RESIDENTIAL' && f.apartmentUnits?.length);
  const reference = residential && occupiedFloorPlate(residential);
  const anyFloorHasExplicitCols = floors.some(f => (f.columns?.length ?? 0) > 0);
  return floors.map(floor => {
    if (floor.isUnframedLevel === true) {
      return { frame: [] as Plate, slab: [] as Plate };
    }
    const noElements =
      (floor.rooms?.length ?? 0) === 0 &&
      (floor.walls?.length ?? 0) === 0 &&
      (floor.columns?.length ?? 0) === 0 &&
      (floor.beams?.length ?? 0) === 0;
    const missingReqCols =
      anyFloorHasExplicitCols &&
      floor.floorUse !== 'ROOF' &&
      (floor.columns?.length ?? 0) === 0 &&
      (floor.beams?.length ?? 0) === 0 &&
      !floor.apartmentUnits?.length &&
      (floor.rooms?.length ?? 0) === 0;
    const anyOtherFloorPopulated = floors.some(
      o =>
        o !== floor &&
        ((o.columns?.length ?? 0) > 0 ||
          (o.rooms?.length ?? 0) > 0 ||
          (o.walls?.length ?? 0) > 0 ||
          (o.beams?.length ?? 0) > 0),
    );
    if (
      floor.floorUse !== 'ROOF' &&
      ((noElements && (anyOtherFloorPopulated || floor.isUnframedLevel === false)) || missingReqCols)
    ) {
      return { frame: [] as Plate, slab: [] as Plate };
    }
    const outline = [[ring(floor.boundary?.points?.length >= 3 ? floor.boundary.points : fallback)]];

    // On architectural terrace roofs (ROOF + terrace rooms / parapet walls), only enclosed rooftop
    // structures (mumty, lift machine headroom, duct vent heads, OHWT) extend upward above the roof deck.
    if (isExplicitTerraceRoof(floor)) {
      const coveredRooms = enclosedRooftopRooms(floor);
      if (coveredRooms.length === 0) {
        return { frame: [] as Plate, slab: [] as Plate };
      }
      const slabPolys: Plate[] = coveredRooms.map(r => [[ring(r.boundary!.points)]]);
      // Allow perimeter structural columns positioned flush outside the clear stair/lift/OHWT shaft walls (up to 400mm center offset) to support the rooftop mumty/OHWT ring frame without inflating slab area.
      const framePolys: Plate[] = coveredRooms.map(r => [[padPolygonOutwardMm(r.boundary!.points, 400)]]);
      const rawSlab = slabPolys.length > 1 ? safeClipOp('union', slabPolys[0]!, slabPolys.slice(1)) : slabPolys[0]!;
      const rawFrame = framePolys.length > 1 ? safeClipOp('union', framePolys[0]!, framePolys.slice(1)) : framePolys[0]!;
      const baseClip = reference ? safeClipOp('intersection', reference, [outline]) : safeClipOp('union', outline, []);
      const frame = baseClip.length > 0 ? safeClipOp('intersection', rawFrame, [baseClip]) : rawFrame;
      const slab = baseClip.length > 0 ? safeClipOp('intersection', rawSlab, [baseClip]) : rawSlab;
      return { frame, slab };
    }

    const structuralFloor = {
      ...floor,
      rooms: (floor.rooms ?? []).filter(
        r => !(r.architecturalRole === 'OPEN_TO_SKY_VOID' && /open-setback/i.test(r.id) && Math.min(r.width, r.height) <= 450),
      ),
    };
    const occupied = structuralFloor.floorUse === 'RESIDENTIAL' && structuralFloor.apartmentUnits?.length
      ? occupiedFloorPlate(structuralFloor)
      : structuralFloor.floorUse === 'RESIDENTIAL' && (structuralFloor.rooms?.length ?? 0) > 0 && (structuralFloor.columns?.length ?? 0) === 0
        ? occupiedFloorPlate(structuralFloor)
        : reference
          ? safeClipOp('intersection', reference, [outline])
          : safeClipOp('union', outline, []);
    const holes = [...(floor.voidBoundaries ?? []), ...(floor.rooms ?? []).filter(r =>
      (r.type === 'ots' || r.spaceUse === 'VOID' || r.architecturalRole === 'OPEN_TO_SKY_VOID') &&
      !(r.architecturalRole === 'OPEN_TO_SKY_VOID' && /open-setback/i.test(r.id) && Math.min(r.width, r.height) <= 450)
    ).map(r => r.boundary)].filter(p => p?.points?.length >= 3).map(p => [[ring(p.points)]]);
    const frame = holes.length ? safeClipOp('difference', snapPlate(occupied), holes) : occupied;
    const shafts = (floor.rooms ?? []).filter(r => ['staircase','lift','service_shaft'].includes(r.type) && r.boundary?.points.length >= 3)
      .map(r => [[ring(r.boundary.points)]]);
    return { frame, slab: shafts.length ? safeClipOp('difference', snapPlate(frame), shafts) : frame };
  });
}

export function plateMeasure(plate: Plate) {
  let twiceArea = 0, mx = 0, my = 0;
  for (const polygon of plate) for (const contour of polygon) {
    for (let i = 1; i < contour.length; i++) {
      const [x,y] = contour[i-1]!, [u,v] = contour[i]!;
      const cross = x*v-u*y;
      twiceArea += cross;
      mx += (x+u)*cross;
      my += (y+v)*cross;
    }
  }
  return { areaM2: Math.abs(twiceArea)/2e6, x: mx/(3*twiceArea), y: my/(3*twiceArea) };
}

export function supportsColumn(plate: Plate, p: Point) {
  if (plateContains(plate, p.x, p.y)) return true;
  for (const polygon of plate) for (const path of polygon) for (let i=1; i<path.length; i++) {
    const [ax,ay]=path[i-1]!, [bx,by]=path[i]!, dx=bx-ax, dy=by-ay;
    const denom = dx*dx+dy*dy;
    const t=denom > 0 ? Math.max(0,Math.min(1,((p.x-ax)*dx+(p.y-ay)*dy)/denom)) : 0;
    if (Math.hypot(p.x-ax-t*dx,p.y-ay-t*dy)<2.0) return true;
  }
  return false;
}

export function supportsBeam(plate: Plate, a: Point, b: Point) {
  const length = Math.hypot(b.x-a.x,b.y-a.y);
  if (length < 1e-3) return false;
  const clipLen = (p0: Point, p1: Point) =>
    clipPlateSegment(plate, p0, p1).reduce((sum,{startPoint:p,endPoint:q}) =>
      sum+Math.hypot(q.x-p.x,q.y-p.y),0);
  if (clipLen(a, b) >= length - 0.5) return true;
  // Accommodate ±2mm integer-coordinate rounding on rotated perimeter boundaries without crossing voids/setbacks.
  const nx = (-(b.y - a.y) / length) * 2.0;
  const ny = ((b.x - a.x) / length) * 2.0;
  return clipLen({ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }) >= length - 2.0
    || clipLen({ x: a.x - nx, y: a.y - ny }, { x: b.x - nx, y: b.y - ny }) >= length - 2.0;
}

export function clipBay(plate: Plate, x: number, y: number, u: number, v: number) {
  const boxPlate: Plate = [[[[x,y],[u,y],[u,v],[x,v],[x,y]]]];
  return safeClipOp('intersection', plate, [boxPlate]);
}

export interface GridColumnPoint {
  x: number;
  y: number;
  widthMm: number;
  depthMm: number;
  orientationDeg?: number;
  flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
}

export type KeepOutCategory = 'LIFT' | 'STAIR' | 'DUCT_OTS' | 'CORRIDOR_CLEAR';

export interface KeepOutZone {
  readonly category: KeepOutCategory;
  readonly id: string;
  readonly name: string;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly outerMinX: number;
  readonly outerMaxX: number;
  readonly outerMinY: number;
  readonly outerMaxY: number;
  readonly polygon?: readonly Point[];
}

export interface ColumnGeometryAudit {
  readonly totalColumns: number;
  readonly columnsIntrudingLifts: number;
  readonly columnsIntrudingStairs: number;
  readonly columnsIntrudingDucts: number;
  readonly columnsInCourtyard: number;
  readonly columnsBlockingCorridor: number;
  readonly xOrientedCols: number;
  readonly yOrientedCols: number;
  readonly angledCols: number;
  readonly wallFlushAlignedPct: number;
}

/** Rotate a local point (dx along width/X, dy along depth/Y) around (0,0) by orientationDeg [0,180). */
export function rotateColumnOffset(dx: number, dy: number, orientationDeg = 0): { x: number; y: number } {
  // Avoid sub-millimetre sliver polygons on orthogonal wall faces.
  if (orientationDeg === 90) return { x:-dy, y:dx };
  if (orientationDeg === 0) return { x:dx, y:dy };
  const rad = (orientationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: dx * c - dy * s, y: dx * s + dy * c };
}

/** Four corners of a possibly rotated rectangular column centered at (x, y). */
export function orientedColumnCorners(
  x: number,
  y: number,
  widthMm: number,
  depthMm: number,
  orientationDeg = 0,
): readonly Point[] {
  const hw = widthMm / 2;
  const hd = depthMm / 2;
  const raw: readonly [number, number][] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return raw.map(([dx, dy]) => {
    const rot = rotateColumnOffset(dx, dy, orientationDeg);
    return { x: x + rot.x, y: y + rot.y };
  });
}

export function columnFootprint(c: Column): Polygon {
  return { points: orientedColumnCorners(c.position.x,c.position.y,c.width,c.depth,c.orientationDeg) };
}

function aabbOfPoints(pts: readonly Point[]): { minX: number; maxX: number; minY: number; maxY: number } {
  const xs = pts.map(p => p.x);
  const ys = pts.map(p => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

/** Extract lift wells, staircases (rooms + stairs), ducts/OTS/courtyards and clear corridor interiors across all floors. */
export function buildFloorKeepOutZones(floors: readonly Floor[]): KeepOutZone[] {
  const zones: KeepOutZone[] = [];
  const seen = new Set<string>();
  const pushZone = (z: KeepOutZone) => {
    if (z.maxX - z.minX < 120 || z.maxY - z.minY < 120) return;
    const key = `${z.category}:${Math.round(z.minX / 50)}:${Math.round(z.maxX / 50)}:${Math.round(z.minY / 50)}:${Math.round(z.maxY / 50)}`;
    if (seen.has(key)) return;
    seen.add(key);
    zones.push(z);
  };

  for (const floor of floors) {
    for (const r of floor.rooms ?? []) {
      const box = r.boundary?.points?.length >= 3
        ? aabbOfPoints(r.boundary.points)
        : { minX: r.x, maxX: r.x + r.width, minY: r.y, maxY: r.y + r.height };
      const name = r.name ?? '';
      const role = r.architecturalRole ?? '';
      const isExplicitCorridorOrLobby =
        r.type === 'corridor' ||
        role === 'LIFT_LOBBY' ||
        role === 'OPEN_CIRCULATION' ||
        /\blift\s+lobby\b/i.test(name);
      const isLift =
        !isExplicitCorridorOrLobby &&
        (r.type === 'lift' || role === 'LIFT_SHAFT' || /\blift\b|elevator/i.test(name));
      const isStair = !isExplicitCorridorOrLobby && !isLift && (
        r.type === 'staircase' ||
        role === 'STAIR_ENCLOSURE' ||
        role === 'PROTECTED_STAIR_ENCLOSURE' ||
        /\bstair\b/i.test(name)
      );
      const isPerimeterRecess = Boolean(
        r.tags?.includes('recess:perimeter') || /open facade setback/i.test(name),
      );
      const isDuctOrOts = !isLift && !isStair && !isPerimeterRecess && (
        r.type === 'service_shaft' ||
        r.type === 'ots' ||
        role === 'SERVICE_SHAFT' ||
        role === 'OPEN_TO_SKY_VOID' ||
        (r.openToSky === true && r.type !== 'balcony' && r.type !== 'terrace') ||
        r.spaceUse === 'VOID' ||
        /\bduct\b|\bots\b|service shaft|ventilation shaft|courtyard|atrium/i.test(name)
      );
      const isOpenParkingOrRoof =
        floor.floorUse === 'BASEMENT' ||
        floor.floorUse === 'STILT_PARKING' ||
        floor.floorUse === 'ROOF';
      const isVehicleAisle = role === 'VEHICLE_AISLE';
      const isCorridor =
        isVehicleAisle ||
        (!isLift && !isStair && !isDuctOrOts && !isOpenParkingOrRoof && (
          r.type === 'corridor' ||
          role === 'LIFT_LOBBY' ||
          role === 'OPEN_CIRCULATION'
        ));

      if (isLift || isStair || isDuctOrOts) {
        const margin = 12;
        pushZone({
          category: isLift ? 'LIFT' : isStair ? 'STAIR' : 'DUCT_OTS',
          id: r.id,
          name,
          minX: box.minX + margin,
          maxX: box.maxX - margin,
          minY: box.minY + margin,
          maxY: box.maxY - margin,
          outerMinX: box.minX,
          outerMaxX: box.maxX,
          outerMinY: box.minY,
          outerMaxY: box.maxY,
          polygon: r.boundary?.points,
        });
      } else if (isCorridor) {
        // Keep interior walkable corridor / drive aisle clear, while allowing columns flush inside perimeter corridor walls
        const inset = isVehicleAisle ? 10 : 280;
        if (box.maxX - box.minX > inset * 2 + 200 && box.maxY - box.minY > inset * 2 + 200) {
          pushZone({
            category: 'CORRIDOR_CLEAR',
            id: r.id,
            name,
            minX: box.minX + inset,
            maxX: box.maxX - inset,
            minY: box.minY + inset,
            maxY: box.maxY - inset,
            outerMinX: box.minX,
            outerMaxX: box.maxX,
            outerMinY: box.minY,
            outerMaxY: box.maxY,
            ...(r.boundary?.points?.length >= 3 ? { polygon: r.boundary.points } : {}),
          });
        }
      }
    }

    for (const st of floor.stairs ?? []) {
      const box = {
        minX: st.x,
        maxX: st.x + Math.max(800, st.width),
        minY: st.y,
        maxY: st.y + Math.max(1200, st.length),
      };
      pushZone({
        category: 'STAIR',
        id: st.id,
        name: 'Stair Flight',
        minX: box.minX + 15,
        maxX: box.maxX - 15,
        minY: box.minY + 15,
        maxY: box.maxY - 15,
        outerMinX: box.minX,
        outerMaxX: box.maxX,
        outerMinY: box.minY,
        outerMaxY: box.maxY,
      });
    }
  }
  return zones;
}

function pointInPoly2D(px: number, py: number, poly: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x, yi = poly[i]!.y;
    const xj = poly[j]!.x, yj = poly[j]!.y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function columnIntrudesZone(col: GridColumnPoint, z: KeepOutZone): boolean {
  const corners = orientedColumnCorners(col.x, col.y, col.widthMm, col.depthMm, col.orientationDeg ?? 0);
  const cb = aabbOfPoints(corners);
  if (cb.maxX <= z.minX || cb.minX >= z.maxX || cb.maxY <= z.minY || cb.minY >= z.maxY) {
    return false;
  }
  if (!z.polygon || z.polygon.length < 3) return true;
  // Check center and sample points inside column box against polygon (shrink tolerance already built into AABB)
  if (pointInPoly2D(col.x, col.y, z.polygon)) return true;
  for (let idx = 0; idx < corners.length; idx++) {
    const pt = corners[idx]!;
    const nxt = corners[(idx + 1) % corners.length]!;
    const mx = (pt.x + nxt.x) * 0.5;
    const my = (pt.y + nxt.y) * 0.5;
    // Move slightly toward center so exact outer wall corner isn't flagged unless interior
    for (const [tx, ty] of [
      [col.x + (pt.x - col.x) * 0.85, col.y + (pt.y - col.y) * 0.85],
      [col.x + (mx - col.x) * 0.85, col.y + (my - col.y) * 0.85],
    ] as const) {
      if (pointInPoly2D(tx, ty, z.polygon)) return true;
    }
  }
  return false;
}

function hostWallAngleCandidates(
  x: number,
  y: number,
  walls: readonly Floor['walls'][number][],
): number[] {
  const angles: number[] = [];
  for (const w of walls) {
    const dx = w.endPoint.x - w.startPoint.x;
    const dy = w.endPoint.y - w.startPoint.y;
    const len = Math.hypot(dx, dy);
    if (len < 350) continue;
    const ux = dx / len;
    const uy = dy / len;
    const proj = (x - w.startPoint.x) * ux + (y - w.startPoint.y) * uy;
    if (proj < -350 || proj > len + 350) continue;
    const perp = Math.abs((x - w.startPoint.x) * uy - (y - w.startPoint.y) * ux);
    if (perp > 320) continue;
    // Canonical orientationDeg: 0 = N-S (dy along Y), 90 = E-W (dx along X)
    let theta = ((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 180;
    if (Math.abs(theta - 180) < 4 || Math.abs(theta) < 4) theta = 0;
    else if (Math.abs(theta - 90) < 4) theta = 90;
    else theta = Math.round(theta / 5) * 5;
    if (!angles.some(a => Math.abs(a - theta) < 8 || Math.abs(Math.abs(a - theta) - 180) < 8)) {
      angles.push(theta);
    }
  }
  return angles;
}

/**
 * Universally eliminate lift/stair/duct/corridor intrusions and assign wall-flush
 * bi-directional orientations (0°, 90°, or wing-angle) with 30%-70% X/Y stiffness balance.
 */
export function resolveKeepOutAndWallFlushColumns(
  cols: GridColumnPoint[],
  floors: readonly Floor[],
  plates: ReturnType<typeof structuralPlates>,
  options?: { readonly skipVehicleAisle?: boolean; readonly axes?: OrthogonalFrameAxes },
): GridColumnPoint[] {
  const rotAxes = options?.axes;
  const useLocalRot = Boolean(rotAxes?.isOrthogonalPlot && Math.abs(rotAxes.angleRad) > 1e-4);
  const toRotUV = (px: number, py: number) =>
    useLocalRot && rotAxes
      ? { u: px * rotAxes.basisU.x + py * rotAxes.basisU.y, v: px * rotAxes.basisV.x + py * rotAxes.basisV.y }
      : { u: px, v: py };
  const fromRotUV = (u: number, v: number): Point =>
    useLocalRot && rotAxes
      ? {
          x: Math.round((u * rotAxes.basisU.x + v * rotAxes.basisV.x) * 100) / 100,
          y: Math.round((u * rotAxes.basisU.y + v * rotAxes.basisV.y) * 100) / 100,
        }
      : { x: u, y: v };
  const snapUV = (val: number) => (useLocalRot ? Math.round(val * 100) / 100 : Math.round(val / 50) * 50);
  const allZones = buildFloorKeepOutZones(floors);
  const zones = options?.skipVehicleAisle
    ? allZones.filter((z) => {
        if (z.category !== 'CORRIDOR_CLEAR') return true;
        return !/driveway|aisle/i.test(`${z.id} ${z.name}`);
      })
    : allZones;
  const resFloor =
    floors.find(f => f.floorUse === 'RESIDENTIAL' && (f.walls?.length ?? 0) > 0) ??
    floors.find(f => (f.walls?.length ?? 0) > 0) ??
    floors[0];
  const walls = resFloor?.walls ?? [];
  const allBounds = cols.length
    ? {
        minX: Math.min(...cols.map(c => c.x)),
        maxX: Math.max(...cols.map(c => c.x)),
        minY: Math.min(...cols.map(c => c.y)),
        maxY: Math.max(...cols.map(c => c.y)),
      }
    : { minX: 0, maxX: 0, minY: 0, maxY: 0 };

  const baseDeg = useLocalRot && rotAxes ? ((Math.round(rotAxes.angleDeg) % 180) + 180) % 180 : 0;
  const perpDeg = (baseDeg + 90) % 180;
  const angleDistDeg = (a: number, b: number) => {
    const d = Math.abs((((a - b) % 180) + 180) % 180);
    return Math.min(d, 180 - d);
  };

  // 1. Assign initial wall-flush angles before keep-out check so footprint corners match final orientation
  const assignWallAngle = (c: GridColumnPoint, idx: number): { deg: number; dualOrtho: boolean } => {
    const cands = hostWallAngleCandidates(c.x, c.y, walls);
    const hasVert = cands.some(a => angleDistDeg(a, baseDeg) <= 12);
    const hasHoriz = cands.some(a => angleDistDeg(a, perpDeg) <= 12);
    const angled = cands.find(a => angleDistDeg(a, baseDeg) > 12 && angleDistDeg(a, perpDeg) > 12);
    if (angled !== undefined && !hasVert && !hasHoriz) {
      return { deg: angled, dualOrtho: false };
    }
    if (hasHoriz && !hasVert) return { deg: perpDeg, dualOrtho: false };
    if (hasVert && !hasHoriz) return { deg: baseDeg, dualOrtho: false };
    if (hasHoriz && hasVert) {
      // Corner / wall-intersection column: alternate cleanly 0° / 90° (or local base/perp) to seed bi-directional balance
      const isLeftOrRightBoundary =
        Math.abs(c.x - allBounds.minX) < 600 || Math.abs(c.x - allBounds.maxX) < 600;
      const isTopOrBottomBoundary =
        Math.abs(c.y - allBounds.minY) < 600 || Math.abs(c.y - allBounds.maxY) < 600;
      if (isLeftOrRightBoundary && !isTopOrBottomBoundary) return { deg: baseDeg, dualOrtho: true };
      if (isTopOrBottomBoundary && !isLeftOrRightBoundary) return { deg: perpDeg, dualOrtho: true };
      return { deg: idx % 2 === 0 ? perpDeg : baseDeg, dualOrtho: true };
    }
    return { deg: idx % 2 === 0 ? perpDeg : baseDeg, dualOrtho: true };
  };

  const snap50 = (v: number) => Math.round(v / 50) * 50;
  const targetW = floors.length >= 26 ? 700 : floors.length >= 16 ? 500 : floors.length >= 6 ? 400 : floors.length >= 4 ? 350 : 300;
  const targetD = floors.length >= 26 ? 1050 : floors.length >= 16 ? 800 : floors.length >= 6 ? 650 : floors.length >= 4 ? 600 : 450;
  const envelopeIntrudesZone = (c: GridColumnPoint, z: KeepOutZone): boolean => {
    if (z.category === 'CORRIDOR_CLEAR') return columnIntrudesZone(c, z);
    return (
      columnIntrudesZone(c, z) ||
      columnIntrudesZone(
        { ...c, widthMm: Math.max(c.widthMm, targetW), depthMm: Math.max(c.depthMm, targetD) },
        z,
      )
    );
  };

  const balconyBoxes = (resFloor?.rooms ?? [])
    .filter((r) => r.type === 'balcony' && r.boundary?.points?.length >= 3)
    .map((r) => {
      const xs = r.boundary.points.map((p) => p.x);
      const ys = r.boundary.points.map((p) => p.y);
      return {
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
        polygon: r.boundary.points,
      };
    });
  const inBalconyInterior = (x: number, y: number): boolean =>
    balconyBoxes.some(
      (b) => x > b.minX + 50 && x < b.maxX - 50 && y > b.minY + 50 && y < b.maxY - 50 && pointInPoly2D(x, y, b.polygon),
    );

  // Precompute architectural door/window openings so keep-out shifts avoid blocking openings
  const allOpenings = floors.flatMap((fl) => {
    const wallMap = new Map((fl.walls ?? []).map((w) => [w.id, w]));
    const items: Array<{ x: number; y: number; width: number; wall?: Floor['walls'][number] }> = [];
    for (const d of fl.doors ?? []) {
      items.push({ x: d.position.x, y: d.position.y, width: d.width || 900, wall: d.wallId ? wallMap.get(d.wallId) : undefined });
    }
    for (const win of fl.windows ?? []) {
      items.push({ x: win.position.x, y: win.position.y, width: win.width || 1000, wall: win.wallId ? wallMap.get(win.wallId) : undefined });
    }
    return items;
  });

  const clashingOpening = (cx: number, cy: number, col: GridColumnPoint) => {
    const rad = ((col.orientationDeg ?? 0) * Math.PI) / 180;
    const hw = Math.max(col.widthMm, targetW, 550) / 2;
    const hd = Math.max(col.depthMm, targetD, 650) / 2;
    for (const op of allOpenings) {
      if (op.wall) {
        const dx = op.wall.endPoint.x - op.wall.startPoint.x;
        const dy = op.wall.endPoint.y - op.wall.startPoint.y;
        const len = Math.hypot(dx, dy);
        if (len > 10) {
          const ux = dx / len;
          const uy = dy / len;
          const vxX = Math.cos(rad), vxY = Math.sin(rad);
          const vyX = -Math.sin(rad), vyY = Math.cos(rad);
          const halfAlong = Math.abs(ux * vxX + uy * vxY) * hw + Math.abs(ux * vyX + uy * vyY) * hd;
          const halfPerp = Math.abs(-uy * vxX + ux * vxY) * hw + Math.abs(-uy * vyX + ux * vyY) * hd;
          const perp = Math.abs((cx - op.wall.startPoint.x) * uy - (cy - op.wall.startPoint.y) * ux);
          const wallHalf = (op.wall.thickness || 230) / 2;
          if (perp <= wallHalf + halfPerp * 0.65 + 40) {
            const alongOp = (op.x - op.wall.startPoint.x) * ux + (op.y - op.wall.startPoint.y) * uy;
            const alongCol = (cx - op.wall.startPoint.x) * ux + (cy - op.wall.startPoint.y) * uy;
            if (Math.abs(alongCol - alongOp) < op.width * 0.40 + halfAlong * 0.50) {
              return op;
            }
          }
          continue;
        }
      }
      const colRad = Math.max(hw, hd);
      if (Math.hypot(cx - op.x, cy - op.y) < op.width * 0.35 + colRad * 0.40) {
        return op;
      }
    }
    return undefined;
  };

  const resolved: GridColumnPoint[] = [];

  for (let i = 0; i < cols.length; i++) {
    const col = { ...cols[i]! };
    const init = assignWallAngle(col, i);
    if (col.orientationDeg === undefined) col.orientationDeg = init.deg;

    const hit = zones.find(z => envelopeIntrudesZone(col, z));
    if (!hit) {
      resolved.push(col);
      continue;
    }
    const isSoftNonAisleCorridor =
      hit.category === 'CORRIDOR_CLEAR' && !/driveway|aisle/i.test(`${hit.id} ${hit.name}`);
    const prevUpperPlates = plates.slice(1).filter((p) => supportsColumn(p.frame, col));
    const keepsUpperPlateSupport = (pt: { x: number; y: number }) =>
      prevUpperPlates.every((p) => supportsColumn(p.frame, pt));

    // Try shifting column safely onto outside core corners / clear wall boundary with graduated pads
    const halfMax = Math.max(Math.max(col.widthMm, targetW), Math.max(col.depthMm, targetD)) / 2;
    let fallbackValid: GridColumnPoint | undefined;
    let placedClean = false;

    for (const padOffset of [50, 150, 300, 500, 750]) {
      const pad = halfMax + padOffset;
      const colUV = toRotUV(col.x, col.y);
      const hitCorners =
        useLocalRot && hit.polygon && hit.polygon.length >= 3
          ? hit.polygon.map(p => toRotUV(p.x, p.y))
          : [
              toRotUV(hit.outerMinX, hit.outerMinY),
              toRotUV(hit.outerMaxX, hit.outerMinY),
              toRotUV(hit.outerMaxX, hit.outerMaxY),
              toRotUV(hit.outerMinX, hit.outerMaxY),
            ];
      const hMinU = Math.min(...hitCorners.map(c => c.u));
      const hMaxU = Math.max(...hitCorners.map(c => c.u));
      const hMinV = Math.min(...hitCorners.map(c => c.v));
      const hMaxV = Math.max(...hitCorners.map(c => c.v));
      const candidateShifts: Array<{ x: number; y: number }> = useLocalRot
        ? [
            fromRotUV(hMinU - pad, colUV.v),
            fromRotUV(hMaxU + pad, colUV.v),
            fromRotUV(colUV.u, hMinV - pad),
            fromRotUV(colUV.u, hMaxV + pad),
          ]
        : [
            { x: snap50(hit.outerMinX - pad), y: col.y },
            { x: snap50(hit.outerMaxX + pad), y: col.y },
            { x: col.x, y: snap50(hit.outerMinY - pad) },
            { x: col.x, y: snap50(hit.outerMaxY + pad) },
            { x: snap50(hit.outerMinX - pad), y: snap50(hit.outerMinY - pad) },
            { x: snap50(hit.outerMaxX + pad), y: snap50(hit.outerMinY - pad) },
            { x: snap50(hit.outerMinX - pad), y: snap50(hit.outerMaxY + pad) },
            { x: snap50(hit.outerMaxX + pad), y: snap50(hit.outerMaxY + pad) },
          ];
      for (const cand of candidateShifts) {
        if (!plates[0] || !supportsColumn(plates[0].frame, cand)) continue;
        if (!keepsUpperPlateSupport(cand)) continue;
        if (inBalconyInterior(cand.x, cand.y)) continue;
        const testCol: GridColumnPoint = { ...col, x: cand.x, y: cand.y };
        testCol.orientationDeg = assignWallAngle(testCol, i).deg;
        if (zones.some(z => envelopeIntrudesZone(testCol, z))) continue;
        if (resolved.some(r => Math.hypot(r.x - testCol.x, r.y - testCol.y) < 1100)) continue;
        if (!fallbackValid) fallbackValid = testCol;
        if (!clashingOpening(testCol.x, testCol.y, testCol)) {
          resolved.push(testCol);
          placedClean = true;
          break;
        }
      }
      if (placedClean) break;
    }
    if (!placedClean) {
      // Check whether aligning the column flush along its host corridor wall (90-degree flip in place) clears the pinch instead of dropping the support.
      const altAngles = Array.from(new Set([perpDeg, baseDeg].filter((d) => d !== col.orientationDeg)));
      for (const deg of altAngles) {
        const flippedCol: GridColumnPoint = { ...col, orientationDeg: deg };
        if (
          plates[0] &&
          supportsColumn(plates[0].frame, flippedCol) &&
          zones.every((z) => !envelopeIntrudesZone(flippedCol, z)) &&
          !resolved.some((r) => Math.hypot(r.x - flippedCol.x, r.y - flippedCol.y) < 1100) &&
          !clashingOpening(flippedCol.x, flippedCol.y, flippedCol)
        ) {
          resolved.push(flippedCol);
          placedClean = true;
          break;
        }
      }
    }
    if (!placedClean && fallbackValid && (zones.every(z => z.category === 'CORRIDOR_CLEAR' || !envelopeIntrudesZone(fallbackValid!, z)) || resolved.length < 4)) {
      resolved.push(fallbackValid);
    } else if (!placedClean && isSoftNonAisleCorridor && !zones.some(z => z.category !== 'CORRIDOR_CLEAR' && envelopeIntrudesZone(col, z))) {
      // Do not drop or evict core/rooftop-supporting grid columns solely because they sit inside an open hallway lobby
      if (!resolved.some(r => Math.hypot(r.x - col.x, r.y - col.y) < 900)) {
        resolved.push(col);
      }
    } else if (!placedClean && cols.length <= 4) {
      if (resolved.length < 4 && zones.every(z => z.category === 'CORRIDOR_CLEAR' || !envelopeIntrudesZone(col, z))) {
        resolved.push(col);
      }
    }
  }

  let finalList = resolved.length >= 4 ? resolved : cols.map((c, idx) => ({
    ...c,
    orientationDeg: c.orientationDeg ?? assignWallAngle(c, idx).deg,
  }));

  // 1B. Clear architectural door/window openings by sliding columns onto solid jamb piers along their host wall
  const dropIndices = new Set<number>();
  for (let i = 0; i < finalList.length; i++) {
    const col = finalList[i]!;
    const hitOp = clashingOpening(col.x, col.y, col);
    if (!hitOp) continue;
    const candidateWalls = [
      ...(hitOp.wall ? [hitOp.wall] : []),
      ...walls.filter((w) => {
        if (w.id === hitOp.wall?.id) return false;
        const dx = w.endPoint.x - w.startPoint.x;
        const dy = w.endPoint.y - w.startPoint.y;
        const len = Math.hypot(dx, dy);
        if (len < 300) return false;
        const ux = dx / len;
        const uy = dy / len;
        const proj = (col.x - w.startPoint.x) * ux + (col.y - w.startPoint.y) * uy;
        const perp = Math.abs((col.x - w.startPoint.x) * uy - (col.y - w.startPoint.y) * ux);
        return proj >= -400 && proj <= len + 400 && perp <= 600;
      }),
    ];
    let moved = false;
    for (const hostWall of candidateWalls) {
      const dx = hostWall.endPoint.x - hostWall.startPoint.x;
      const dy = hostWall.endPoint.y - hostWall.startPoint.y;
      const len = Math.hypot(dx, dy);
      if (len < 300) continue;
      const ux = dx / len;
      const uy = dy / len;
      const colRad = Math.max(targetW, targetD) / 2;
      const opAlong = (hitOp.x - hostWall.startPoint.x) * ux + (hitOp.y - hostWall.startPoint.y) * uy;
      const minJump = Math.ceil((hitOp.width * 0.45 + colRad + 120) / 50) * 50;
      const candidatesAlong: number[] = [0, len, 50, len - 50, 100, len - 100, 150, len - 150];
      for (let step = 0; step <= 2100; step += 150) {
        candidatesAlong.push(opAlong + minJump + step, opAlong - minJump - step);
      }
      const wallU = useLocalRot && rotAxes ? ux * rotAxes.basisU.x + uy * rotAxes.basisU.y : ux;
      const wallV = useLocalRot && rotAxes ? ux * rotAxes.basisV.x + uy * rotAxes.basisV.y : uy;
      const isVWall = Math.abs(wallU) < 0.05;
      const isUWall = Math.abs(wallV) < 0.05;
      for (const targetAlong of candidatesAlong) {
        if (targetAlong < -150 || targetAlong > len + 150) continue;
        // Preserve exact perpendicular local gridline coordinate instead of drifting off-grid
        let nx: number;
        let ny: number;
        if (useLocalRot) {
          const origUV = toRotUV(finalList[i]!.x, finalList[i]!.y);
          const candUV = toRotUV(hostWall.startPoint.x + ux * targetAlong, hostWall.startPoint.y + uy * targetAlong);
          const pt = fromRotUV(isVWall ? origUV.u : candUV.u, isUWall ? origUV.v : candUV.v);
          nx = pt.x;
          ny = pt.y;
        } else {
          nx = isVWall ? finalList[i]!.x : snap50(hostWall.startPoint.x + ux * targetAlong);
          ny = isUWall ? finalList[i]!.y : snap50(hostWall.startPoint.y + uy * targetAlong);
        }
        if (plates[0] && !supportsColumn(plates[0].frame, { x: nx, y: ny })) continue;
        if (finalList.some((other, j) => j !== i && !dropIndices.has(j) && Math.hypot(other.x - nx, other.y - ny) < 850)) continue;
        // Preserve orthogonal frame connectivity: never slide >5mm off all connected U/V gridlines into a zero-neighbor orphan
        const origUV = toRotUV(finalList[i]!.x, finalList[i]!.y);
        const newUV = toRotUV(nx, ny);
        const origHasX = finalList.some((o, j) => {
          if (j === i || dropIndices.has(j)) return false;
          const ouv = toRotUV(o.x, o.y);
          return Math.abs(ouv.u - origUV.u) <= 5 && Math.abs(ouv.v - origUV.v) <= 15000;
        });
        const origHasY = finalList.some((o, j) => {
          if (j === i || dropIndices.has(j)) return false;
          const ouv = toRotUV(o.x, o.y);
          return Math.abs(ouv.v - origUV.v) <= 5 && Math.abs(ouv.u - origUV.u) <= 15000;
        });
        if (origHasX || origHasY) {
          const newHasX = finalList.some((o, j) => {
            if (j === i || dropIndices.has(j)) return false;
            const ouv = toRotUV(o.x, o.y);
            return Math.abs(ouv.u - newUV.u) <= 5 && Math.abs(ouv.v - newUV.v) <= 14500;
          });
          const newHasY = finalList.some((o, j) => {
            if (j === i || dropIndices.has(j)) return false;
            const ouv = toRotUV(o.x, o.y);
            return Math.abs(ouv.v - newUV.v) <= 5 && Math.abs(ouv.u - newUV.u) <= 14500;
          });
          if (!newHasX && !newHasY) continue;
        }
        const preferred = assignWallAngle({ ...col, x: nx, y: ny }, i).deg;
        const angleTries = Array.from(new Set([preferred, 0, 90]));
        for (const deg of angleTries) {
          const candCol: GridColumnPoint = { ...col, x: nx, y: ny, orientationDeg: deg };
          if (zones.some((z) => envelopeIntrudesZone(candCol, z))) continue;
          if (clashingOpening(nx, ny, candCol)) continue;
          finalList[i] = candCol;
          moved = true;
          break;
        }
        if (moved) break;
      }
      if (moved) break;
    }
    if (!moved) {
      const steps = [0, -150, 150, -300, 300, -450, 450, -600, 600, -750, 750, -900, 900, -1050, 1050, -1200, 1200, -1350, 1350, -1500, 1500];
      const offsets: Array<{ dx: number; dy: number; dist: number }> = [];
      for (const dx of steps) {
        for (const dy of steps) {
          if (dx === 0 && dy === 0) continue;
          offsets.push({ dx, dy, dist: Math.hypot(dx, dy) });
        }
      }
      offsets.sort((a, b) => a.dist - b.dist);
      for (const { dx, dy } of offsets) {
        let nx: number;
        let ny: number;
        if (useLocalRot) {
          const origUV = toRotUV(col.x, col.y);
          const pt = fromRotUV(dx === 0 ? origUV.u : snapUV(origUV.u + dx), dy === 0 ? origUV.v : snapUV(origUV.v + dy));
          nx = pt.x;
          ny = pt.y;
        } else {
          nx = dx === 0 ? col.x : snap50(col.x + dx);
          ny = dy === 0 ? col.y : snap50(col.y + dy);
        }
        if (plates[0] && !supportsColumn(plates[0].frame, { x: nx, y: ny })) continue;
        if (finalList.some((other, j) => j !== i && !dropIndices.has(j) && Math.hypot(other.x - nx, other.y - ny) < 850)) continue;
        const origUV = toRotUV(col.x, col.y);
        const newUV = toRotUV(nx, ny);
        const origHasX = finalList.some((o, j) => {
          if (j === i || dropIndices.has(j)) return false;
          const ouv = toRotUV(o.x, o.y);
          return Math.abs(ouv.u - origUV.u) <= 5 && Math.abs(ouv.v - origUV.v) <= 15000;
        });
        const origHasY = finalList.some((o, j) => {
          if (j === i || dropIndices.has(j)) return false;
          const ouv = toRotUV(o.x, o.y);
          return Math.abs(ouv.v - origUV.v) <= 5 && Math.abs(ouv.u - origUV.u) <= 15000;
        });
        if (origHasX || origHasY) {
          const newHasX = finalList.some((o, j) => {
            if (j === i || dropIndices.has(j)) return false;
            const ouv = toRotUV(o.x, o.y);
            return Math.abs(ouv.u - newUV.u) <= 5 && Math.abs(ouv.v - newUV.v) <= 14500;
          });
          const newHasY = finalList.some((o, j) => {
            if (j === i || dropIndices.has(j)) return false;
            const ouv = toRotUV(o.x, o.y);
            return Math.abs(ouv.v - newUV.v) <= 5 && Math.abs(ouv.u - newUV.u) <= 14500;
          });
          if (!newHasX && !newHasY) continue;
        }
        const preferred = assignWallAngle({ ...col, x: nx, y: ny }, i).deg;
        const angleTries = Array.from(new Set([preferred, 0, 90]));
        for (const deg of angleTries) {
          const candCol: GridColumnPoint = { ...col, x: nx, y: ny, orientationDeg: deg };
          if (zones.some((z) => envelopeIntrudesZone(candCol, z))) continue;
          if (clashingOpening(nx, ny, candCol)) continue;
          finalList[i] = candCol;
          moved = true;
          break;
        }
        if (moved) break;
      }
    }
    if (!moved && finalList.length - dropIndices.size > 6) {
      const hasNearbyNonClashingNeighbor = finalList.some(
        (other, j) =>
          j !== i &&
          !dropIndices.has(j) &&
          Math.hypot(other.x - col.x, other.y - col.y) <= 5500,
      );
      if (hasNearbyNonClashingNeighbor) {
        dropIndices.add(i);
      }
    }
  }
  if (dropIndices.size > 0) {
    finalList = finalList.filter((_, idx) => !dropIndices.has(idx));
  }

  // 2. Final Wall-Flush + Bi-Directional X/Y Stiffness Balance (30% - 70%)
  const flexMeta = finalList.map((c, idx) => {
    const info = assignWallAngle(c, idx);
    const prevDeg = c.orientationDeg ?? 0;
    const candidateDeg = c.orientationDeg ?? info.deg;
    c.orientationDeg =
      candidateDeg !== prevDeg &&
      (zones.some(z => envelopeIntrudesZone({ ...c, orientationDeg: candidateDeg }, z)) ||
        clashingOpening(c.x, c.y, { ...c, orientationDeg: candidateDeg }))
        ? prevDeg
        : candidateDeg;
    const isTopBottom = Math.abs(c.y - allBounds.minY) < 600 || Math.abs(c.y - allBounds.maxY) < 600;
    const isLeftRight = Math.abs(c.x - allBounds.minX) < 600 || Math.abs(c.x - allBounds.maxX) < 600;
    c.flushFace = isLeftRight
      ? (Math.abs(c.x - allBounds.minX) <= Math.abs(c.x - allBounds.maxX) ? 'W' : 'E')
      : isTopBottom
        ? (Math.abs(c.y - allBounds.minY) <= Math.abs(c.y - allBounds.maxY) ? 'S' : 'N')
        : 'CENTER';
    return { idx, dualOrtho: info.dualOrtho };
  });

  const rectOrtho = finalList.filter(c => {
    const deg = c.orientationDeg ?? baseDeg;
    return angleDistDeg(deg, baseDeg) <= 12 || angleDistDeg(deg, perpDeg) <= 12;
  });
  const xsDistinct = new Set(finalList.map(c => Math.round(c.x / 1000))).size;
  const ysDistinct = new Set(finalList.map(c => Math.round(c.y / 1000))).size;

  if (rectOrtho.length >= 4 && xsDistinct >= 2 && ysDistinct >= 2) {
    const countX = () => finalList.filter(c => angleDistDeg(c.orientationDeg ?? baseDeg, perpDeg) <= 12).length;
    const targetMin = Math.ceil(rectOrtho.length * 0.32);
    const targetMax = Math.floor(rectOrtho.length * 0.68);
    // Flip dual-intersection columns first (100% wall-flush preserved in both directions)
    const flipCandidates = [
      ...flexMeta.filter(m => m.dualOrtho).map(m => m.idx),
      ...flexMeta.filter(m => !m.dualOrtho).map(m => m.idx),
    ];
    for (const idx of flipCandidates) {
      const xCnt = countX();
      if (xCnt >= targetMin && xCnt <= targetMax) break;
      const col = finalList[idx]!;
      const cur = col.orientationDeg ?? baseDeg;
      const flipped = angleDistDeg(cur, perpDeg) <= 12 ? baseDeg : (angleDistDeg(cur, baseDeg) <= 12 ? perpDeg : cur);
      if (flipped === cur) continue;
      if ((xCnt < targetMin && flipped === perpDeg) || (xCnt > targetMax && flipped === baseDeg)) {
        const test = { ...col, orientationDeg: flipped };
        if (!zones.some(z => envelopeIntrudesZone(test, z)) && !clashingOpening(col.x, col.y, test)) {
          col.orientationDeg = flipped;
        }
      }
    }
  }

  // 3. Final safety guard: drop any residual core/duct/stair/courtyard envelope intruder & near-duplicate columns (< 650mm)
  const deduped: GridColumnPoint[] = [];
  for (const col of finalList) {
    if (zones.some(z => z.category !== 'CORRIDOR_CLEAR' && envelopeIntrudesZone(col, z))) continue;
    if (deduped.some(existing => Math.hypot(existing.x - col.x, existing.y - col.y) < 650)) continue;
    deduped.push(col);
  }
  return deduped.length >= 4 ? deduped : finalList;
}

/** Audit column geometry against keep-out zones and bi-directional orientation requirements. */
export function auditColumnGeometry(
  cols: readonly GridColumnPoint[],
  floors: readonly Floor[],
): ColumnGeometryAudit {
  const zones = buildFloorKeepOutZones(floors);
  const resFloor =
    floors.find(f => f.floorUse === 'RESIDENTIAL' && (f.walls?.length ?? 0) > 0) ??
    floors.find(f => (f.walls?.length ?? 0) > 0) ??
    floors[0];
  const walls = resFloor?.walls ?? [];

  let columnsIntrudingLifts = 0;
  let columnsIntrudingStairs = 0;
  let columnsIntrudingDucts = 0;
  let columnsInCourtyard = 0;
  let columnsBlockingCorridor = 0;
  let xOrientedCols = 0;
  let yOrientedCols = 0;
  let angledCols = 0;
  let wallFlushCount = 0;

  for (const col of cols) {
    const deg = ((col.orientationDeg ?? 0) % 180 + 180) % 180;
    if (Math.abs(deg - 90) <= 12) xOrientedCols++;
    else if (deg <= 12 || deg >= 168) yOrientedCols++;
    else angledCols++;

    const wallAngles = hostWallAngleCandidates(col.x, col.y, walls);
    if (
      wallAngles.length === 0 ||
      wallAngles.some(a => Math.abs(a - deg) <= 12 || Math.abs(Math.abs(a - deg) - 180) <= 12)
    ) {
      wallFlushCount++;
    }

    for (const z of zones) {
      if (!columnIntrudesZone(col, z)) continue;
      if (z.category === 'LIFT') columnsIntrudingLifts++;
      else if (z.category === 'STAIR') columnsIntrudingStairs++;
      else if (z.category === 'DUCT_OTS') {
        if (/courtyard|ots|void|atrium/i.test(z.name)) columnsInCourtyard++;
        else columnsIntrudingDucts++;
      } else if (z.category === 'CORRIDOR_CLEAR') {
        columnsBlockingCorridor++;
      }
    }
  }

  return {
    totalColumns: cols.length,
    columnsIntrudingLifts,
    columnsIntrudingStairs,
    columnsIntrudingDucts,
    columnsInCourtyard,
    columnsBlockingCorridor,
    xOrientedCols,
    yOrientedCols,
    angledCols,
    wallFlushAlignedPct: cols.length ? Math.round((wallFlushCount * 100) / cols.length) : 100,
  };
}

export function consolidateStructuralAxes(coords: readonly number[], minSpacingMm = 1400): number[] {
  if (coords.length <= 1) return [...coords];
  const sorted = [...coords].sort((a, b) => a - b);
  const out: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const c = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (c - prev >= minSpacingMm) {
      out.push(c);
    } else if (i === sorted.length - 1 && out.length > 1 && c - out[out.length - 2]! >= minSpacingMm) {
      out[out.length - 1] = c;
    }
  }
  return out;
}

function extractColumnGrid(
  floors: readonly Floor[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  maxColsPerLevel: number,
  axes?: OrthogonalFrameAxes,
): GridColumnPoint[] {
  const primaryFloor = floors.find(f => f.columns && f.columns.length > 0) ?? floors[0];
  const rawCols: GridColumnPoint[] = [];
  const useLocalAxes = Boolean(axes?.isOrthogonalPlot && Math.abs(axes.angleRad) > 1e-4);
  const ux = useLocalAxes ? axes!.basisU.x : 1;
  const uy = useLocalAxes ? axes!.basisU.y : 0;
  const vx = useLocalAxes ? axes!.basisV.x : 0;
  const vy = useLocalAxes ? axes!.basisV.y : 1;
  const toLocal = (x: number, y: number) => ({ u: x * ux + y * uy, v: x * vx + y * vy });
  const toWorld = (u: number, v: number) => ({
    x: Math.round(u * ux + v * vx),
    y: Math.round(u * uy + v * vy),
  });

  if (primaryFloor?.columns && primaryFloor.columns.length > 0) {
    const structuralOnly = primaryFloor.columns.filter(c => c.isStructural !== false);
    const sourceCols = structuralOnly.length >= 4 ? structuralOnly : primaryFloor.columns;
    for (const col of sourceCols) {
      rawCols.push({
        x: Math.round(col.position.x),
        y: Math.round(col.position.y),
        widthMm: Math.max(230, Math.round(Math.min(col.width || 300, col.depth || 450))),
        depthMm: Math.max(300, Math.round(Math.max(col.width || 300, col.depth || 450))),
        ...(col.orientationDeg !== undefined ? { orientationDeg: col.orientationDeg } : {}),
        ...(col.flushFace !== undefined ? { flushFace: col.flushFace } : {}),
      });
    }
  }

  // Consolidate U & V gridlines strictly >= 1400 mm apart without ever poking mid-grid holes
  const localCols = rawCols.map(c => ({ c, ...toLocal(c.x, c.y) }));
  const rawU = Array.from(new Set(localCols.map(item => Math.round(item.u / 50) * 50))).sort((a, b) => a - b);
  const rawV = Array.from(new Set(localCols.map(item => Math.round(item.v / 50) * 50))).sort((a, b) => a - b);
  const snapAxis = (v: number, axesList: number[]) =>
    axesList.reduce((best, a) => (Math.abs(a - v) < Math.abs(best - v) ? a : best), axesList[0] ?? v);

  let clustered: GridColumnPoint[] = [];
  for (const spacingTol of [25, 1400, 1650, 1900, 2200, 2500, 2900, 3400]) {
    const uAxes = consolidateStructuralAxes(rawU, spacingTol);
    const vAxes = consolidateStructuralAxes(rawV, spacingTol);
    clustered = [];
    for (const item of localCols) {
      const col = item.c;
      const su = uAxes.length > 0 ? snapAxis(item.u, uAxes) : item.u;
      const sv = vAxes.length > 0 ? snapAxis(item.v, vAxes) : item.v;
      const worldPt = useLocalAxes ? toWorld(su, sv) : { x: Math.round(su), y: Math.round(sv) };
      const existing = clustered.find(c => Math.hypot(c.x - worldPt.x, c.y - worldPt.y) < Math.min(1350, spacingTol - 50));
      if (!existing) {
        clustered.push({ ...col, x: worldPt.x, y: worldPt.y });
      } else {
        existing.widthMm = Math.max(existing.widthMm, col.widthMm);
        existing.depthMm = Math.max(existing.depthMm, col.depthMm);
      }
    }
    if (clustered.length <= maxColsPerLevel) break;
  }

  if (clustered.length >= 4) {
    clustered.sort((a, b) => {
      const la = toLocal(a.x, a.y);
      const lb = toLocal(b.x, b.y);
      return Math.abs(la.v - lb.v) > 700 ? la.v - lb.v : la.u - lb.u;
    });
    return clustered.slice(0, maxColsPerLevel);
  }

  // Fallback for older or bare buildings without columns: derive a practical 3.5m - 5.0m orthogonal grid along local (u, v) axes
  const bPts = (primaryFloor?.boundary?.points?.length ?? 0) >= 3
    ? primaryFloor!.boundary.points
    : [
        { x: bounds.minX, y: bounds.minY },
        { x: bounds.maxX, y: bounds.minY },
        { x: bounds.maxX, y: bounds.maxY },
        { x: bounds.minX, y: bounds.maxY },
      ];
  const localBPts = bPts.map(p => toLocal(p.x, p.y));
  const uMin = Math.min(...localBPts.map(p => p.u));
  const uMax = Math.max(...localBPts.map(p => p.u));
  const vMin = Math.min(...localBPts.map(p => p.v));
  const vMax = Math.max(...localBPts.map(p => p.v));
  const spanX = Math.max(4000, uMax - uMin);
  const spanY = Math.max(4000, vMax - vMin);
  let baysX = Math.max(2, Math.min(6, Math.round(spanX / 4000)));
  let baysY = Math.max(2, Math.min(6, Math.round(spanY / 4000)));
  while ((baysX + 1) * (baysY + 1) > maxColsPerLevel && (baysX > 2 || baysY > 2)) {
    if (baysX >= baysY && baysX > 2) baysX--;
    else if (baysY > 2) baysY--;
    else break;
  }
  const dx = spanX / baysX;
  const dy = spanY / baysY;
  const generated: GridColumnPoint[] = [];
  for (let iy = 0; iy <= baysY; iy++) {
    for (let ix = 0; ix <= baysX; ix++) {
      const worldPt = useLocalAxes
        ? toWorld(uMin + ix * dx, vMin + iy * dy)
        : { x: Math.round(uMin + ix * dx), y: Math.round(vMin + iy * dy) };
      generated.push({
        x: worldPt.x,
        y: worldPt.y,
        widthMm: 300,
        depthMm: 450,
        ...(useLocalAxes ? { orientationDeg: Math.round(axes!.angleDeg) } : {}),
      });
    }
  }
  return generated;
}


/** Shift a complete grid line as a unit if it clears an opening on the
 * supported storeys. Keep the column stack, minimum bay spacing and footprint
 * membership identical before and after the shift. */
function clearGridOpenings(grid: GridColumnPoint[], floors: readonly Floor[], plates: ReturnType<typeof structuralPlates>) {
  const blockers = floors.map(f => [...(f.doors ?? []), ...(f.windows ?? [])]);
  for (const axis of ['x', 'y'] as const) {
    const stations = [...new Set(grid.map(c => c[axis]))].sort((a,b) => a-b);
    for (let i=0; i<stations.length; i++) {
      const station = stations[i]!;
      const row = grid.filter(c => c[axis] === station);
      const tops = row.map(c => {
        const end = plates.findIndex(p => !supportsColumn(p.frame,c));
        return end === -1 ? floors.length : end;
      });
      function conflicts(offset: number) {
        let count = 0;
        for (const [j,c] of row.entries()) {
          const x=c.x+(axis==='x'?offset:0), y=c.y+(axis==='y'?offset:0);
          const radius=Math.hypot(c.widthMm,c.depthMm)/2;
          for (let level=0; level<tops[j]!; level++) {
            for (const opening of blockers[level]!) {
              if (Math.abs(x-opening.position.x)>radius+opening.width/2 ||
                  Math.abs(y-opening.position.y)>radius+opening.width/2) continue;
              if (Math.hypot(x-opening.position.x,y-opening.position.y) < radius + opening.width/2) count++;
            }
          }
        }
        return count;
      }
      let best=0, bestCost=conflicts(0);
      if (!bestCost) continue;
      for (const offset of [-150,150,-300,300,-450,450,-600,600,-900,900]) {
        const coordinate=station+offset;
        if (coordinate-(stations[i-1]??-Infinity)<1400 || (stations[i+1]??Infinity)-coordinate<1400) continue;
        const cost=conflicts(offset);
        if (cost>=bestCost || !row.every((c,j)=>plates.every((p,l)=>
          supportsColumn(p.frame,{...c,[axis]:coordinate}) === (l<tops[j]!)))) continue;
        best=offset; bestCost=cost;
        if (!cost) break;
      }
      if (best) {
        stations[i]=station+best;
        for (const c of row) c[axis]=station+best;
      }
    }
  }
}

/** Detect whether the building's floor plates qualify as an orthogonal frame and extract local (u, v) axes. */
export function detectOrthogonalFrameAxes(
  floors: readonly Floor[],
  plates?: readonly { frame: Plate }[],
): OrthogonalFrameAxes {
  const angularShapes = new Set(['triangle_wedge', 'y_shape_triwing']);
  if (floors.some(f => f.buildingShape && angularShapes.has(f.buildingShape))) {
    return {
      isOrthogonalPlot: false,
      angleRad: 0,
      angleDeg: 0,
      basisU: { x: 1, y: 0 },
      basisV: { x: 0, y: 1 },
      toleranceMm: ORTHOGONAL_ALIGN_TOL_MM,
    };
  }

  const edges: Array<{ angleRad: number; length: number }> = [];
  const collectRingEdges = (pts: readonly Point[]) => {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len >= 250) {
        edges.push({ angleRad: Math.atan2(dy, dx), length: len });
      }
    }
  };

  if (plates && plates.length > 0) {
    const resPlates = plates.filter((_, idx) => floors[idx]?.floorUse === 'RESIDENTIAL');
    const sourcePlates = resPlates.length > 0 ? resPlates : plates;
    for (const p of sourcePlates) {
      for (const poly of p.frame) {
        const outer = poly[0];
        if (!outer) continue;
        const pts = outer.slice(0, -1).map(([x, y]) => ({ x, y }));
        if (pts.length >= 3) collectRingEdges(pts);
      }
    }
  }
  if (edges.length === 0) {
    for (const floor of floors) {
      if ((floor.boundary?.points?.length ?? 0) >= 3) collectRingEdges(floor.boundary.points);
    }
  }

  // A serpentine envelope includes the curved edge of the open gallery.
  // Include the actual straight or angled cores, service stacks and party
  // walls of the occupied wings in the same length-weighted axis vote.
  // An outline alone is insufficient evidence to assume a square frame.
  for (const floor of floors) {
    if (floor.floorUse !== 'RESIDENTIAL' || floor.buildingShape !== 's_shape_serpentine') continue;
    for (const wall of floor.walls ?? []) {
      if (wall.wallUse !== 'CORE' && wall.wallUse !== 'UNIT_SEPARATION' && wall.wallUse !== 'SHAFT') continue;
      const dx = wall.endPoint.x - wall.startPoint.x;
      const dy = wall.endPoint.y - wall.startPoint.y;
      const length = Math.hypot(dx, dy);
      if (length >= 250) edges.push({ angleRad: Math.atan2(dy, dx), length });
    }
  }

  if (edges.length < 3) {
    return {
      isOrthogonalPlot: true,
      angleRad: 0,
      angleDeg: 0,
      basisU: { x: 1, y: 0 },
      basisV: { x: 0, y: 1 },
      toleranceMm: ORTHOGONAL_ALIGN_TOL_MM,
    };
  }

  let sumCos4 = 0;
  let sumSin4 = 0;
  for (const e of edges) {
    sumCos4 += e.length * Math.cos(4 * e.angleRad);
    sumSin4 += e.length * Math.sin(4 * e.angleRad);
  }
  let baseAngle = Math.atan2(sumSin4, sumCos4) / 4;
  // Normalize dominant angle into [-pi/4, pi/4] (canonical 0° for global rectilinear plots)
  while (baseAngle > Math.PI / 4) baseAngle -= Math.PI / 2;
  while (baseAngle < -Math.PI / 4) baseAngle += Math.PI / 2;
  if (Math.abs(baseAngle) < (0.05 * Math.PI) / 180) baseAngle = 0;

  const tolRad = (ORTHOGONAL_PLOT_ANGLE_TOL_DEG * Math.PI) / 180;
  let exactCos4 = 0;
  let exactSin4 = 0;
  for (const e of edges) {
    const rel = e.angleRad - baseAngle;
    const mod90 = Math.abs((((rel % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)));
    const dev = Math.min(mod90, Math.PI / 2 - mod90);
    if (dev <= tolRad) {
      exactCos4 += e.length * Math.cos(4 * e.angleRad);
      exactSin4 += e.length * Math.sin(4 * e.angleRad);
    }
  }
  if (exactCos4 !== 0 || exactSin4 !== 0) {
    baseAngle = Math.atan2(exactSin4, exactCos4) / 4;
    while (baseAngle > Math.PI / 4) baseAngle -= Math.PI / 2;
    while (baseAngle < -Math.PI / 4) baseAngle += Math.PI / 2;
    if (Math.abs(baseAngle) < (0.05 * Math.PI) / 180) baseAngle = 0;
  }
  const totalLen = edges.reduce((s, e) => s + e.length, 0);
  const alignedLen = edges.reduce((s, e) => {
    const rel = e.angleRad - baseAngle;
    const mod90 = Math.abs((((rel % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)));
    const dev = Math.min(mod90, Math.PI / 2 - mod90);
    return dev <= tolRad ? s + e.length : s;
  }, 0);
  const allAligned = totalLen > 0 && alignedLen / totalLen >= 0.88;

  const basisU = allAligned ? { x: Math.cos(baseAngle), y: Math.sin(baseAngle) } : { x: 1, y: 0 };
  const basisV = allAligned ? { x: -Math.sin(baseAngle), y: Math.cos(baseAngle) } : { x: 0, y: 1 };
  const resolvedAngleRad = allAligned ? baseAngle : 0;
  return {
    isOrthogonalPlot: allAligned,
    angleRad: resolvedAngleRad,
    angleDeg: (resolvedAngleRad * 180) / Math.PI,
    basisU,
    basisV,
    toleranceMm: ORTHOGONAL_ALIGN_TOL_MM,
  };
}

/** Vertically continuous supports shared by the analysis model and the exterior viewer. */
/**
 * Returns true when an explicitly framed orthogonal model already carries grid-aligned
 * local (u, v) beams anchored to explicit columns within alignment tolerance, so
 * re-evaluating the frame remains strictly idempotent across canonical/solver/drawing passes.
 */
export function isConvergedOrthogonalExplicitFrame(
  floors: readonly Floor[],
  axes: OrthogonalFrameAxes,
): boolean {
  if (!axes.isOrthogonalPlot) return false;
  const hasExplicitColsAndBeams = floors.some(f => (f.columns?.length ?? 0) > 0 && (f.beams?.length ?? 0) > 0);
  if (!hasExplicitColsAndBeams) return false;
  return floors.every(fl => {
    const fCols = fl.columns ?? [];
    const fBeams = fl.beams ?? [];
    if (fBeams.length === 0) return true;
    return fBeams.every(bm => {
      const dx = bm.endPoint.x - bm.startPoint.x;
      const dy = bm.endPoint.y - bm.startPoint.y;
      const du = Math.abs(dx * axes.basisU.x + dy * axes.basisU.y);
      const dv = Math.abs(dx * axes.basisV.x + dy * axes.basisV.y);
      if (Math.min(du, dv) > axes.toleranceMm) return false;
      const hasS = fCols.some(c => Math.hypot(c.position.x - bm.startPoint.x, c.position.y - bm.startPoint.y) <= 5);
      const hasE = fCols.some(c => Math.hypot(c.position.x - bm.endPoint.x, c.position.y - bm.endPoint.y) <= 5);
      return hasS && hasE;
    });
  });
}

export function occupiedColumnGrid(sortedFloors: readonly Floor[], firstBoundary: readonly Point[], fixedGrid = false) {
  const xs = firstBoundary.map(p => p.x), ys = firstBoundary.map(p => p.y);
  const boundsMm = { minX:Math.min(...xs), maxX:Math.max(...xs), minY:Math.min(...ys), maxY:Math.max(...ys) };
  const maxColsPerLevel = Math.max(4, Math.floor(2200 / (sortedFloors.length + 1)));
  const plates = structuralPlates(sortedFloors, firstBoundary);
  const axes = detectOrthogonalFrameAxes(sortedFloors, plates);
  const canonical = sortedFloors[0]?.columns ?? [];
  // A regenerated column grid must not round a coordinated explicit frame
  // onto a different wall, outside the slab, or across a parking approach.
  const preserveStations = canonical.length>=4 && isConvergedOrthogonalExplicitFrame(sortedFloors,axes) &&
    canonical.every((c,i)=>c.id==='C'+(i+1)+'_L1');
  const grid = fixedGrid || preserveStations ? canonical.map(c=>({
    ...c.position, widthMm:c.width, depthMm:c.depth, orientationDeg:c.orientationDeg, flushFace:c.flushFace,
  })) : extractColumnGrid(sortedFloors, boundsMm, maxColsPerLevel, axes);
  // Carry continuous supports to the foundation. Recessed floors cannot
  // receive columns suspended over a void on a preceding level.
  const initialCols = grid.filter(c => supportsColumn(plates[0]!.frame, c));
  if (sortedFloors.some(f=>f.buildingShape && f.buildingShape !== 'rectangular')) clearGridOpenings(initialCols,sortedFloors,plates);
  const hasExplicitColumns = sortedFloors.some(f => (f.columns?.length ?? 0) > 0);
  const hasExplicitFramedModel = sortedFloors.some(f => (f.columns?.length ?? 0) > 0 && (f.beams?.length ?? 0) > 0);
  // The apartment planner can supply a constrained, snapped trial grid.
  // Retest plate support and derive beams, without adding or shifting columns
  // across previously checked stall and approach boundaries.
  const isAlreadyConvergedOrthoFrame = fixedGrid || isConvergedOrthogonalExplicitFrame(sortedFloors, axes);
  const cols = isAlreadyConvergedOrthoFrame
    ? initialCols.map(c => ({ ...c, orientationDeg: c.orientationDeg ?? axes.angleDeg }))
    : resolveKeepOutAndWallFlushColumns(initialCols, sortedFloors, plates, {
        skipVehicleAisle: hasExplicitFramedModel,
        axes,
      });
  const hasArchitecturalWalls = sortedFloors.some(f => (f.walls?.length ?? 0) >= 20);
  // A frame with supplied beams is evidence to evaluate. Adding new
  // supports to bridge disconnected components would evaluate a different
  // building and could hide an unresolved setback. Generate new stations
  // only when deriving a layout from an unframed architectural proposal.
  const hasArchitecturalWallsWithoutBeams = !hasExplicitFramedModel && hasArchitecturalWalls;
  if (!fixedGrid && (!hasExplicitColumns || hasArchitecturalWallsWithoutBeams) && axes.isOrthogonalPlot && cols.length >= 4 && plates.length > 0) {
    const zones = buildFloorKeepOutZones(sortedFloors);
    const resIdx = plates.length > 1 ? 1 : 0;
    const resFloor = sortedFloors[resIdx]!;
    const resPlate = plates[resIdx]!.frame;
    const stiltPlate = plates[0]!.frame;
    const beamPlate = resIdx > 0 ? [...stiltPlate, ...resPlate] : stiltPlate;
    const canPlaceCol = (pt: Point, ignoreIdx = -1): boolean => {
      if (!supportsColumn(stiltPlate, pt) || !supportsColumn(resPlate, pt)) return false;
      const testCol: GridColumnPoint = {
        x: pt.x,
        y: pt.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
      };
      if (
        zones.some(
          (z) =>
            (z.category !== 'CORRIDOR_CLEAR' || /driveway|aisle/i.test(`${z.id} ${z.name}`)) &&
            columnIntrudesZone(testCol, z),
        )
      ) return false;
      if (cols.some((other, j) => j !== ignoreIdx && Math.hypot(other.x - pt.x, other.y - pt.y) < 850)) return false;
      return true;
    };
    const toUV = (p: Point) => ({
      u: p.x * axes.basisU.x + p.y * axes.basisU.y,
      v: p.x * axes.basisV.x + p.y * axes.basisV.y,
    });
    const fromUV = (u: number, v: number): Point => ({
      x: Math.round((u * axes.basisU.x + v * axes.basisV.x) * 100) / 100,
      y: Math.round((u * axes.basisU.y + v * axes.basisV.y) * 100) / 100,
    });
    // 0. Consolidate minor (<= 180mm) perimeter/wall-face column coordinate jitter onto shared local (u, v) gridlines
    const consolidateAxisUV = (axis: 'u' | 'v') => {
      const uvPts = cols.map(toUV);
      const vals = uvPts.map((p) => p[axis]).sort((a, b) => a - b);
      const clusters: number[][] = [];
      for (const v of vals) {
        const last = clusters[clusters.length - 1];
        if (!last || v - last[0]! > 180) {
          clusters.push([v]);
        } else {
          last.push(v);
        }
      }
      for (const cl of clusters) {
        const uniq = Array.from(new Set(cl));
        if (uniq.length <= 1) continue;
        let bestStation: number | undefined;
        let bestScore = -1;
        for (const cand of uniq) {
          let okCount = 0;
          for (let i = 0; i < cols.length; i++) {
            const puv = toUV(cols[i]!);
            if (puv[axis] < cl[0]! - 1 || puv[axis] > cl[cl.length - 1]! + 1) continue;
            const testPt = axis === 'u' ? fromUV(cand, puv.v) : fromUV(puv.u, cand);
            if (canPlaceCol(testPt, i)) okCount++;
          }
          const freq = cl.filter((v) => Math.abs(v - cand) <= 1).length;
          const score = okCount * 10 + freq;
          if (score > bestScore) {
            bestScore = score;
            bestStation = cand;
          }
        }
        if (bestStation === undefined) continue;
        for (let i = 0; i < cols.length; i++) {
          const cur = cols[i]!;
          const puv = toUV(cur);
          if (puv[axis] < cl[0]! - 1 || puv[axis] > cl[cl.length - 1]! + 1 || Math.abs(puv[axis] - bestStation) <= 0.5) continue;
          const testPt = axis === 'u' ? fromUV(bestStation, puv.v) : fromUV(puv.u, bestStation);
          if (canPlaceCol(testPt, i)) {
            cols[i] = { ...cur, ...testPt };
          }
        }
      }
    };
    consolidateAxisUV('u');
    consolidateAxisUV('v');
    // 1. Heal any degree-0 singleton column displaced slightly off orthogonal grid lines
    const buildAdjAndComps = () => {
      const act = cols.map((c) => supportsColumn(resPlate, c) && supportsColumn(stiltPlate, c));
      const pList = deriveConnectedBeamPairs(cols, resFloor, beamPlate, act, axes);
      const adj = Array.from({ length: cols.length }, () => new Set<number>());
      for (const [a, b] of pList) {
        adj[a]!.add(b);
        adj[b]!.add(a);
      }
      const seen = new Set<number>();
      const comps: number[][] = [];
      for (let i = 0; i < cols.length; i++) {
        if (!act[i] || seen.has(i)) continue;
        const comp: number[] = [];
        const q = [i];
        seen.add(i);
        while (q.length > 0) {
          const cur = q.shift()!;
          comp.push(cur);
          for (const nxt of adj[cur]!) {
            if (!seen.has(nxt)) {
              seen.add(nxt);
              q.push(nxt);
            }
          }
        }
        comps.push(comp);
      }
      comps.sort((a, b) => b.length - a.length);
      return { act, adj, comps };
    };
    const state1 = buildAdjAndComps();
    const gridUs = Array.from(new Set(cols.filter((_, i) => (state1.adj[i]?.size ?? 0) > 0).map((c) => toUV(c).u))).sort((a, b) => a - b);
    const gridVs = Array.from(new Set(cols.filter((_, i) => (state1.adj[i]?.size ?? 0) > 0).map((c) => toUV(c).v))).sort((a, b) => a - b);
    for (let i = 0; i < cols.length; i++) {
      if ((state1.adj[i]?.size ?? 0) > 0) continue;
      const c = cols[i]!;
      const cuv = toUV(c);
      const cands: Point[] = [];
      for (const gu of gridUs) {
        if (Math.abs(gu - cuv.u) <= 1650) cands.push(fromUV(gu, cuv.v));
      }
      for (const gv of gridVs) {
        if (Math.abs(gv - cuv.v) <= 1650) cands.push(fromUV(cuv.u, gv));
      }
      cands.sort((p, q) => Math.hypot(p.x - c.x, p.y - c.y) - Math.hypot(q.x - c.x, q.y - c.y));
      for (const pt of cands) {
        if (!canPlaceCol(pt, i)) continue;
        const puv = toUV(pt);
        const hasNeighbor = cols.some(
          (o, j) => {
            if (j === i) return false;
            const ouv = toUV(o);
            return (
              (Math.abs(ouv.u - puv.u) <= axes.toleranceMm || Math.abs(ouv.v - puv.v) <= axes.toleranceMm) &&
              Math.hypot(o.x - pt.x, o.y - pt.y) >= 1350 &&
              Math.hypot(o.x - pt.x, o.y - pt.y) <= 15500 &&
              supportsBeam(beamPlate, pt, o)
            );
          },
        );
        if (hasNeighbor) {
          cols[i] = { ...c, x: pt.x, y: pt.y };
          break;
        }
      }
    }
    // 2. Bridge disconnected orthogonal wings / tip singletons via valid aligned local (u, v) grid-intersection columns
    for (let iter = 0; iter < 12; iter++) {
      const { comps } = buildAdjAndComps();
      if (comps.length <= 1) break;
      const mainSet = comps[0]!;
      let bestBridge: { x: number; y: number; dist: number } | undefined;
      for (let compIdx = 1; compIdx < comps.length; compIdx++) {
        const secondary = comps[compIdx]!;
        for (const si of secondary) {
          const sc = cols[si]!;
          const suv = toUV(sc);
          for (const mi of mainSet) {
            const mc = cols[mi]!;
            const muv = toUV(mc);
            for (const pt of [
              fromUV(suv.u, muv.v),
              fromUV(muv.u, suv.v),
            ]) {
              const dS = Math.hypot(pt.x - sc.x, pt.y - sc.y);
              const dM = Math.hypot(pt.x - mc.x, pt.y - mc.y);
              if (dS < 1350 || dS > 15500 || dM < 1350 || dM > 15500) continue;
              if (!canPlaceCol(pt)) continue;
              if (!supportsBeam(beamPlate, pt, sc) || !supportsBeam(beamPlate, pt, mc)) continue;
              const totalD = dS + dM;
              if (!bestBridge || totalD < bestBridge.dist) {
                bestBridge = { x: pt.x, y: pt.y, dist: totalD };
              }
            }
          }
        }
        if (bestBridge) break;
      }
      if (!bestBridge) break;
      const bridgeCol: { x: number; y: number; dist: number } = bestBridge;
      cols.push({
        x: bridgeCol.x,
        y: bridgeCol.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
        flushFace: 'CENTER',
      });
    }
    // 3. Remove any residual degree-0 corridor/wall stub sitting within 1200mm of an already-connected column
    const postState = buildAdjAndComps();
    for (let i = cols.length - 1; i >= 0; i--) {
      if ((postState.adj[i]?.size ?? 0) > 0) continue;
      const c = cols[i]!;
      const nearConnected = cols.some(
        (o, j) => j !== i && (postState.adj[j]?.size ?? 0) > 0 && Math.hypot(o.x - c.x, o.y - c.y) <= 1200,
      );
      if (nearConnected && cols.length > 4) {
        cols.splice(i, 1);
      }
    }
  } else if (!fixedGrid && !hasExplicitFramedModel && axes.isOrthogonalPlot && cols.length >= 20 && plates.length > 0) {
    // Generated multi-wing profiles (e.g. PROVISIONAL_EXISTING_PROFILE without precomputed beams):
    // When two components on a continuous slab are separated by an orthogonal crossing span without an
    // intersection node, insert that shared local (u, v) intersection column if slab + keep-out permit.
    const zones = buildFloorKeepOutZones(sortedFloors);
    const resIdx = plates.length > 1 ? 1 : 0;
    const resFloor = sortedFloors[resIdx]!;
    const resPlate = plates[resIdx]!.frame;
    const stiltPlate = plates[0]!.frame;
    const beamPlate = resIdx > 0 ? [...stiltPlate, ...resPlate] : stiltPlate;
    const toUV = (p: Point) => ({
      u: p.x * axes.basisU.x + p.y * axes.basisU.y,
      v: p.x * axes.basisV.x + p.y * axes.basisV.y,
    });
    const fromUV = (u: number, v: number): Point => ({
      x: Math.round((u * axes.basisU.x + v * axes.basisV.x) * 100) / 100,
      y: Math.round((u * axes.basisU.y + v * axes.basisV.y) * 100) / 100,
    });
    const canPlaceIntersectionCol = (pt: Point): boolean => {
      if (!supportsColumn(stiltPlate, pt) || !supportsColumn(resPlate, pt)) return false;
      const testCol: GridColumnPoint = {
        x: pt.x,
        y: pt.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
      };
      if (
        zones.some(
          (z) =>
            (z.category !== 'CORRIDOR_CLEAR' || /driveway|aisle/i.test(`${z.id} ${z.name}`)) &&
            columnIntrudesZone(testCol, z),
        )
      ) return false;
      if (cols.some((other) => Math.hypot(other.x - pt.x, other.y - pt.y) < 1200)) return false;
      return true;
    };
    for (let iter = 0; iter < 4; iter++) {
      const act = cols.map((c) => supportsColumn(resPlate, c) && supportsColumn(stiltPlate, c));
      const pairs = deriveConnectedBeamPairs(cols, resFloor, beamPlate, act, axes, false);
      const adj = Array.from({ length: cols.length }, () => new Set<number>());
      for (const [a, b] of pairs) {
        adj[a]!.add(b);
        adj[b]!.add(a);
      }
      const seen = new Set<number>();
      const comps: number[][] = [];
      for (let i = 0; i < cols.length; i++) {
        if (!act[i] || seen.has(i)) continue;
        const comp: number[] = [];
        const q = [i];
        seen.add(i);
        while (q.length > 0) {
          const cur = q.shift()!;
          comp.push(cur);
          for (const nxt of adj[cur]!) {
            if (!seen.has(nxt)) {
              seen.add(nxt);
              q.push(nxt);
            }
          }
        }
        comps.push(comp);
      }
      if (comps.length <= 1) break;
      comps.sort((a, b) => b.length - a.length);
      const mainSet = new Set(comps[0]!);
      let bestInt: { x: number; y: number; dist: number } | undefined;
      for (let ci = 1; ci < comps.length; ci++) {
        for (const si of comps[ci]!) {
          const sc = cols[si]!;
          const suv = toUV(sc);
          for (const mi of comps[0]!) {
            const mc = cols[mi]!;
            const muv = toUV(mc);
            const du = Math.abs(suv.u - muv.u);
            const dv = Math.abs(suv.v - muv.v);
            const dist = Math.hypot(mc.x - sc.x, mc.y - sc.y);
            if (dist < 1350 || dist > 15500) continue;
            if (du > axes.toleranceMm && dv > axes.toleranceMm) continue;
            if (!supportsBeam(beamPlate, sc, mc)) continue;
            // Find any existing beam crossing this orthogonal inter-component bridge
            const alongU = du > dv;
            const loCoord = alongU ? Math.min(suv.u, muv.u) : Math.min(suv.v, muv.v);
            const hiCoord = alongU ? Math.max(suv.u, muv.u) : Math.max(suv.v, muv.v);
            const fixedCoord = alongU ? suv.v : suv.u;
            for (const [pa, pb] of pairs) {
              const puvA = toUV(cols[pa]!);
              const puvB = toUV(cols[pb]!);
              const pIsPerp = alongU
                ? Math.abs(puvA.u - puvB.u) <= axes.toleranceMm
                : Math.abs(puvA.v - puvB.v) <= axes.toleranceMm;
              if (!pIsPerp) continue;
              const pCross = alongU ? (puvA.u + puvB.u) * 0.5 : (puvA.v + puvB.v) * 0.5;
              const pSpanLo = alongU ? Math.min(puvA.v, puvB.v) : Math.min(puvA.u, puvB.u);
              const pSpanHi = alongU ? Math.max(puvA.v, puvB.v) : Math.max(puvA.u, puvB.u);
              if (pCross > loCoord + 1200 && pCross < hiCoord - 1200 && pSpanLo < fixedCoord - 1200 && pSpanHi > fixedCoord + 1200) {
                const pt = alongU ? fromUV(pCross, fixedCoord) : fromUV(fixedCoord, pCross);
                if (!canPlaceIntersectionCol(pt)) continue;
                if (!supportsBeam(beamPlate, pt, cols[pa]!) || !supportsBeam(beamPlate, pt, cols[pb]!)) continue;
                if (!bestInt || dist < bestInt.dist) {
                  bestInt = { x: pt.x, y: pt.y, dist };
                }
              }
            }
          }
        }
        if (bestInt) break;
      }
      if (!bestInt) {
        void mainSet;
        break;
      }
      cols.push({
        x: bestInt.x,
        y: bestInt.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
        flushFace: 'CENTER',
      });
    }
  } else if (!fixedGrid && !hasExplicitColumns && !axes.isOrthogonalPlot && cols.length >= 4 && plates.length > 0) {
    // Non-orthogonal wings (e.g. Y-shape 120° arms, triangle hypotenuse): insert mid-wing supports across long (>15.5m) continuous wing bays
    const zones = buildFloorKeepOutZones(sortedFloors);
    const resIdx = plates.length > 1 ? 1 : 0;
    const resFloor = sortedFloors[resIdx]!;
    const resPlate = plates[resIdx]!.frame;
    const stiltPlate = plates[0]!.frame;
    const beamPlate = resIdx > 0 ? [...stiltPlate, ...resPlate] : stiltPlate;
    const snap50 = (v: number) => Math.round(v / 50) * 50;
    const canPlaceWingCol = (pt: Point): boolean => {
      if (!supportsColumn(stiltPlate, pt) || !supportsColumn(resPlate, pt)) return false;
      const testCol: GridColumnPoint = {
        x: pt.x,
        y: pt.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
      };
      if (
        zones.some(
          (z) =>
            (z.category !== 'CORRIDOR_CLEAR' || /driveway|aisle/i.test(`${z.id} ${z.name}`)) &&
            columnIntrudesZone(testCol, z),
        )
      ) return false;
      if (cols.some((other) => Math.hypot(other.x - pt.x, other.y - pt.y) < 1200)) return false;
      return true;
    };
    for (let iter = 0; iter < 8; iter++) {
      const act = cols.map((c) => supportsColumn(resPlate, c) && supportsColumn(stiltPlate, c));
      const pList = deriveConnectedBeamPairs(cols, resFloor, beamPlate, act, axes, false);
      const adj = Array.from({ length: cols.length }, () => new Set<number>());
      for (const [a, b] of pList) {
        adj[a]!.add(b);
        adj[b]!.add(a);
      }
      const seen = new Set<number>();
      const comps: number[][] = [];
      for (let i = 0; i < cols.length; i++) {
        if (!act[i] || seen.has(i)) continue;
        const comp: number[] = [];
        const q = [i];
        seen.add(i);
        while (q.length > 0) {
          const cur = q.shift()!;
          comp.push(cur);
          for (const nxt of adj[cur]!) {
            if (!seen.has(nxt)) {
              seen.add(nxt);
              q.push(nxt);
            }
          }
        }
        comps.push(comp);
      }
      if (comps.length <= 1) break;
      comps.sort((a, b) => b.length - a.length);
      const mainSet = comps[0]!;
      let bestMid: { x: number; y: number; dist: number } | undefined;
      for (let cIdx = 1; cIdx < comps.length; cIdx++) {
        for (const si of comps[cIdx]!) {
          const sc = cols[si]!;
          for (const mi of mainSet) {
            const mc = cols[mi]!;
            const dist = Math.hypot(mc.x - sc.x, mc.y - sc.y);
            if (dist < 1350 || dist > 28000) continue;
            const cands: Point[] = [];
            for (const frac of [0.5, 0.4, 0.6]) {
              const mx = snap50(sc.x + (mc.x - sc.x) * frac);
              const my = snap50(sc.y + (mc.y - sc.y) * frac);
              for (const [ox, oy] of [[0,0],[400,0],[-400,0],[0,400],[0,-400]] as const) {
                cands.push({ x: mx + ox, y: my + oy });
              }
            }
            for (const pt of cands) {
              if (Math.hypot(pt.x - sc.x, pt.y - sc.y) > 15200 || Math.hypot(pt.x - mc.x, pt.y - mc.y) > 15200) continue;
              if (!canPlaceWingCol(pt)) continue;
              if (!supportsBeam(beamPlate, pt, sc) || !supportsBeam(beamPlate, pt, mc)) continue;
              if (!bestMid || dist < bestMid.dist) {
                bestMid = { x: pt.x, y: pt.y, dist };
              }
            }
          }
        }
        if (bestMid) break;
      }
      if (!bestMid) break;
      cols.push({
        x: bestMid.x,
        y: bestMid.y,
        widthMm: cols[0]?.widthMm ?? 300,
        depthMm: cols[0]?.depthMm ?? 450,
        orientationDeg: axes.angleDeg,
        flushFace: 'CENTER',
      });
    }
  }
  const topStorey = cols.map(c => {
    const firstVoid = plates.findIndex(p => !supportsColumn(p.frame, c));
    return firstVoid < 0 ? plates.length : firstVoid;
  });
  const activeColumns = plates.map((_, story) => topStorey.map(top => top > story));
  return { cols, plates, topStorey, activeColumns, axes };
}

/**
 * Connects columns into framing beams for one floor.
 * On regular/local-rectilinear plots (`axes.isOrthogonalPlot === true`),
 * beams are restricted strictly to orthogonal local (u, v) gridlines within
 * `axes.toleranceMm` (5 mm) — zero diagonal members are ever emitted.
 */
export function deriveConnectedBeamPairs(
  cols: readonly GridColumnPoint[],
  floor: Floor,
  plate: Plate,
  active: readonly boolean[],
  axes: OrthogonalFrameAxes = {
    isOrthogonalPlot: true,
    angleRad: 0,
    angleDeg: 0,
    basisU: { x: 1, y: 0 },
    basisV: { x: 0, y: 1 },
    toleranceMm: ORTHOGONAL_ALIGN_TOL_MM,
  },
  allowDeg0OrthoFallback = false,
  preserveExplicitBeams = false,
): Array<[number, number]> {
  const pairSet = new Set<string>();
  const pairs: Array<[number, number]> = [];
  const ux = axes.basisU.x;
  const uy = axes.basisU.y;
  const vx = axes.basisV.x;
  const vy = axes.basisV.y;
  const localPts = cols.map(c => ({ u: c.x * ux + c.y * uy, v: c.x * vx + c.y * vy }));
  const orthoTol = axes.toleranceMm;

  const isLocalOrthoPair = (a: number, b: number) => {
    const du = Math.abs(localPts[a]!.u - localPts[b]!.u);
    const dv = Math.abs(localPts[a]!.v - localPts[b]!.v);
    return du <= orthoTol || dv <= orthoTol;
  };

  const orient2d = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  const crossesExistingPair = (a: number, b: number): boolean => {
    const ax1 = cols[a]!.x;
    const ay1 = cols[a]!.y;
    const ax2 = cols[b]!.x;
    const ay2 = cols[b]!.y;
    const aMinX = Math.min(ax1, ax2);
    const aMaxX = Math.max(ax1, ax2);
    const aMinY = Math.min(ay1, ay2);
    const aMaxY = Math.max(ay1, ay2);
    for (const [pa, pb] of pairs) {
      if (a === pa || a === pb || b === pa || b === pb) continue;
      const bx1 = cols[pa]!.x;
      const by1 = cols[pa]!.y;
      const bx2 = cols[pb]!.x;
      const by2 = cols[pb]!.y;
      if (
        Math.max(bx1, bx2) < aMinX ||
        Math.min(bx1, bx2) > aMaxX ||
        Math.max(by1, by2) < aMinY ||
        Math.min(by1, by2) > aMaxY
      ) {
        continue;
      }
      const d1 = orient2d(ax1, ay1, ax2, ay2, bx1, by1);
      const d2 = orient2d(ax1, ay1, ax2, ay2, bx2, by2);
      const d3 = orient2d(bx1, by1, bx2, by2, ax1, ay1);
      const d4 = orient2d(bx1, by1, bx2, by2, ax2, ay2);
      if (((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100))) {
        return true;
      }
    }
    return false;
  };

  const addPair = (a: number, b: number, allowCrossing = false): boolean => {
    if (a === b || !active[a] || !active[b]) return false;
    const du = Math.abs(localPts[a]!.u - localPts[b]!.u);
    const dv = Math.abs(localPts[a]!.v - localPts[b]!.v);
    const dist = Math.hypot(du, dv);
    if (axes.isOrthogonalPlot) {
      if (du > orthoTol && dv > orthoTol) return false;
      if (dist < 1350 || dist > 15500) return false;
    } else {
      const isOrtho = du <= 1250 || dv <= 1250;
      const maxSpan = isOrtho ? 15500 : 15500;
      if (dist < 1350 || dist > maxSpan) return false;
    }
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}_${hi}`;
    if (!pairSet.has(key)) {
      if (!allowCrossing && crossesExistingPair(lo, hi)) return false;
      if (!supportsBeam(plate, cols[a]!, cols[b]!)) return false;
      pairSet.add(key);
      pairs.push([lo, hi]);
    }
    return true;
  };

  // Map explicit floor beams if available (only along valid grid spans >= 1350mm)
  if (floor.beams && floor.beams.length > 0) {
    const nearestCol = (pt: Point) => {
      let best = -1;
      let bestDist = 1100;
      for (let i = 0; i < cols.length; i++) {
        const d = Math.hypot(cols[i]!.x - pt.x, cols[i]!.y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      return preserveExplicitBeams && bestDist > axes.toleranceMm ? -1 : best;
    };
    for (const beam of floor.beams) {
      const a = nearestCol(beam.startPoint);
      const b = nearestCol(beam.endPoint);
      if (a >= 0 && b >= 0 && a !== b) {
        if (axes.isOrthogonalPlot ? isLocalOrthoPair(a, b) : (Math.abs(localPts[a]!.u - localPts[b]!.u) <= 700 || Math.abs(localPts[a]!.v - localPts[b]!.v) <= 700)) {
          addPair(a, b, true);
        }
      }
    }
    // Already aligned explicit members define the topology even when
    // disconnected. Filling a gap here would mask a missing beam in audit.
    if (preserveExplicitBeams) return pairs;
  }

  const bandTol = axes.isOrthogonalPlot ? orthoTol : 1200;
  const bandCluster = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const bands: number[] = [];
    for (const v of sorted) {
      if (bands.length === 0 || Math.abs(v - bands[bands.length - 1]!) > bandTol) {
        bands.push(v);
      }
    }
    return bands;
  };

  const activeIdx = cols.map((_, idx) => idx).filter(idx => active[idx]);
  const bandCandidates: Array<{ a: number; b: number; dist: number; order: number }> = [];
  let seq = 0;
  const vBands = bandCluster(activeIdx.map(idx => localPts[idx]!.v));
  for (const vb of vBands) {
    const row = activeIdx
      .map(idx => ({ idx, local: localPts[idx]! }))
      .filter(item => Math.abs(item.local.v - vb) <= bandTol)
      .sort((a, b) => a.local.u - b.local.u);
    for (let i = 0; i < row.length - 1; i++) {
      const a = row[i]!.idx;
      const b = row[i + 1]!.idx;
      bandCandidates.push({
        a,
        b,
        dist: Math.hypot(cols[a]!.x - cols[b]!.x, cols[a]!.y - cols[b]!.y),
        order: seq++,
      });
    }
  }

  const uBands = bandCluster(activeIdx.map(idx => localPts[idx]!.u));
  for (const ub of uBands) {
    const colLine = activeIdx
      .map(idx => ({ idx, local: localPts[idx]! }))
      .filter(item => Math.abs(item.local.u - ub) <= bandTol)
      .sort((a, b) => a.local.v - b.local.v);
    for (let i = 0; i < colLine.length - 1; i++) {
      const a = colLine[i]!.idx;
      const b = colLine[i + 1]!.idx;
      bandCandidates.push({
        a,
        b,
        dist: Math.hypot(cols[a]!.x - cols[b]!.x, cols[a]!.y - cols[b]!.y),
        order: seq++,
      });
    }
  }

  // Prefer shorter adjacent grid spans first so omitted interior intersections frame cleanly without X-crossings.
  if (axes.isOrthogonalPlot) {
    bandCandidates.sort((p, q) => (Math.abs(p.dist - q.dist) > 1 ? p.dist - q.dist : p.order - q.order));
  }
  for (const cand of bandCandidates) {
    addPair(cand.a, cand.b, false);
  }

  // Complete orthogonal framing along collinear lines (never diagonal on regular plots)
  for (const idx of activeIdx) {
    const lp = localPts[idx]!;
    let hasU = false;
    let hasV = false;
    for (const [a, b] of pairs) {
      if (a !== idx && b !== idx) continue;
      const du = Math.abs(localPts[a]!.u - localPts[b]!.u);
      const dv = Math.abs(localPts[a]!.v - localPts[b]!.v);
      if (du >= dv) hasU = true;
      if (dv >= du) hasV = true;
    }
    if (!hasU) {
      const candU = activeIdx
        .filter(j => {
          if (j === idx) return false;
          const lj = localPts[j]!;
          if (axes.isOrthogonalPlot) return Math.abs(lj.v - lp.v) <= orthoTol;
          return Math.abs(lj.u - lp.u) >= Math.abs(lj.v - lp.v);
        })
        .sort((j1, j2) => Math.hypot(cols[j1]!.x - cols[idx]!.x, cols[j1]!.y - cols[idx]!.y) - Math.hypot(cols[j2]!.x - cols[idx]!.x, cols[j2]!.y - cols[idx]!.y));
      for (const j of candU) {
        if (addPair(idx, j)) break;
      }
    }
    if (!hasV) {
      const candV = activeIdx
        .filter(j => {
          if (j === idx) return false;
          const lj = localPts[j]!;
          if (axes.isOrthogonalPlot) return Math.abs(lj.u - lp.u) <= orthoTol;
          return Math.abs(lj.v - lp.v) >= Math.abs(lj.u - lp.u);
        })
        .sort((j1, j2) => Math.hypot(cols[j1]!.x - cols[idx]!.x, cols[j1]!.y - cols[idx]!.y) - Math.hypot(cols[j2]!.x - cols[idx]!.x, cols[j2]!.y - cols[idx]!.y));
      for (const j of candV) {
        if (addPair(idx, j)) break;
      }
    }
  }

  // Ensure connected spanning components (strictly collinear-only on orthogonal plots)
  const parent = cols.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (const [a, b] of pairs) unite(a, b);

  const allEdges: Array<{ a: number; b: number; dist: number }> = [];
  for (let i = 0; i < cols.length; i++) {
    for (let j = i + 1; j < cols.length; j++) {
      if (axes.isOrthogonalPlot && !isLocalOrthoPair(i, j)) continue;
      allEdges.push({ a: i, b: j, dist: Math.hypot(cols[i]!.x - cols[j]!.x, cols[i]!.y - cols[j]!.y) });
    }
  }
  allEdges.sort((u, v) => u.dist - v.dist);
  for (const edge of allEdges) {
    if (find(edge.a) !== find(edge.b)) {
      if (addPair(edge.a, edge.b, false)) unite(edge.a, edge.b);
    }
  }
  // If components remain separated only because an existing redundant intra-component beam
  // crosses an otherwise valid supportsBeam-approved bridge edge, swap out the redundant chord.
  const canSwapBridgeEdge = (a: number, b: number): number[] | null => {
    if (!active[a] || !active[b]) return null;
    if (axes.isOrthogonalPlot && !isLocalOrthoPair(a, b)) return null;
    const du = Math.abs(localPts[a]!.u - localPts[b]!.u);
    const dv = Math.abs(localPts[a]!.v - localPts[b]!.v);
    const dist = Math.hypot(du, dv);
    if (dist < 1350 || dist > 15500) return null;
    if (!supportsBeam(plate, cols[a]!, cols[b]!)) return null;
    const ax1 = cols[a]!.x, ay1 = cols[a]!.y, ax2 = cols[b]!.x, ay2 = cols[b]!.y;
    const aMinX = Math.min(ax1, ax2), aMaxX = Math.max(ax1, ax2);
    const aMinY = Math.min(ay1, ay2), aMaxY = Math.max(ay1, ay2);
    const blockers: number[] = [];
    for (let k = 0; k < pairs.length; k++) {
      const [pa, pb] = pairs[k]!;
      if (a === pa || a === pb || b === pa || b === pb) continue;
      const bx1 = cols[pa]!.x, by1 = cols[pa]!.y, bx2 = cols[pb]!.x, by2 = cols[pb]!.y;
      if (Math.max(bx1, bx2) < aMinX || Math.min(bx1, bx2) > aMaxX || Math.max(by1, by2) < aMinY || Math.min(by1, by2) > aMaxY) continue;
      const d1 = orient2d(ax1, ay1, ax2, ay2, bx1, by1);
      const d2 = orient2d(ax1, ay1, ax2, ay2, bx2, by2);
      const d3 = orient2d(bx1, by1, bx2, by2, ax1, ay1);
      const d4 = orient2d(bx1, by1, bx2, by2, ax2, ay2);
      if (((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100))) {
        blockers.push(k);
      }
    }
    if (blockers.length === 0) return [];
    const blockSet = new Set(blockers);
    const remAdj = Array.from({ length: cols.length }, () => [] as number[]);
    for (let k = 0; k < pairs.length; k++) {
      if (blockSet.has(k)) continue;
      const [u, v] = pairs[k]!;
      remAdj[u]!.push(v);
      remAdj[v]!.push(u);
    }
    const isStillReachable = (src: number, dst: number) => {
      const seen = new Set<number>([src]);
      const q = [src];
      while (q.length > 0) {
        const cur = q.shift()!;
        if (cur === dst) return true;
        for (const nxt of remAdj[cur]!) {
          if (!seen.has(nxt)) {
            seen.add(nxt);
            q.push(nxt);
          }
        }
      }
      return false;
    };
    for (const bk of blockers) {
      const [ba, bb] = pairs[bk]!;
      if (!isStillReachable(ba, bb)) return null;
    }
    return blockers;
  };
  for (const edge of allEdges) {
    if (find(edge.a) === find(edge.b)) continue;
    const blockers = canSwapBridgeEdge(edge.a, edge.b);
    if (blockers && blockers.length > 0) {
      const blockSet = new Set(blockers);
      for (const bk of blockers) {
        const [ba, bb] = pairs[bk]!;
        pairSet.delete(`${Math.min(ba, bb)}_${Math.max(ba, bb)}`);
      }
      const kept = pairs.filter((_, k) => !blockSet.has(k));
      pairs.length = 0;
      pairs.push(...kept);
      if (addPair(edge.a, edge.b, false)) {
        for (let i = 0; i < parent.length; i++) parent[i] = i;
        for (const [u, v] of pairs) unite(u, v);
      }
    }
  }
  if (allowDeg0OrthoFallback && axes.isOrthogonalPlot) {
    const deg = Array.from({ length: cols.length }, () => 0);
    for (const [a, b] of pairs) {
      deg[a]!++;
      deg[b]!++;
    }
    for (const edge of allEdges) {
      if (find(edge.a) !== find(edge.b) && (deg[edge.a] === 0 || deg[edge.b] === 0) && isLocalOrthoPair(edge.a, edge.b)) {
        if (addPair(edge.a, edge.b, true)) {
          unite(edge.a, edge.b);
          deg[edge.a]!++;
          deg[edge.b]!++;
        }
      }
    }
  }

  return pairs;
}

export interface UnifiedFloorStructuralFrame {
  readonly floorId: string;
  readonly floorIndex: number;
  readonly level: number;
  readonly columns: readonly Column[];
  readonly beams: readonly FloorBeam[];
}

export interface UnifiedStructuralFrameResult {
  readonly axes: OrthogonalFrameAxes;
  readonly cols: readonly GridColumnPoint[];
  readonly activeColumns: readonly (readonly boolean[])[];
  readonly beamPairSets: readonly Array<[number, number]>[];
  readonly floors: readonly UnifiedFloorStructuralFrame[];
  readonly byFloorId: ReadonlyMap<string, UnifiedFloorStructuralFrame>;
}

/**
 * Reconciles top-storey ROOF/TERRACE column continuity around enclosed core bays
 * (mumty / LMR / OHWT) so disconnected open-terrace stubs are pruned identically
 * across the unified frame generator and the FEA solver.
 */
export function reconcileRoofCoreFraming(
  rawCols: readonly GridColumnPoint[],
  sortedFloors: readonly Floor[],
  plates: ReturnType<typeof structuralPlates>,
  activeColumns: boolean[][],
  frameAxes: OrthogonalFrameAxes,
  topStorey?: number[],
): Map<number, string> {
  const hasExplicitInputCols = sortedFloors.some(f => (f.columns?.length ?? 0) > 0);
  const isConvergedExplicitOrtho = isConvergedOrthogonalExplicitFrame(sortedFloors, frameAxes);
  const roofUnframedReasonByFloorIdx = new Map<number, string>();
  const connectedComps = (pairs: readonly [number, number][], indices: readonly number[]) => {
    const adj = new Map<number, number[]>();
    for (const ci of indices) adj.set(ci, []);
    for (const [a, b] of pairs) {
      adj.get(a)?.push(b);
      adj.get(b)?.push(a);
    }
    const seen = new Set<number>();
    const comps: number[][] = [];
    for (const ci of indices) {
      if (seen.has(ci)) continue;
      const comp: number[] = [];
      const q = [ci];
      seen.add(ci);
      while (q.length > 0) {
        const cur = q.shift()!;
        comp.push(cur);
        for (const nxt of adj.get(cur) ?? []) {
          if (!seen.has(nxt)) {
            seen.add(nxt);
            q.push(nxt);
          }
        }
      }
      comps.push(comp);
    }
    comps.sort((a, b) => b.length - a.length);
    return comps;
  };

  for (let idx = 0; idx < activeColumns.length; idx++) {
    const fl = sortedFloors[idx];
    const active = activeColumns[idx]!;
    const activeCount = active.filter(Boolean).length;
    if (activeCount > 0 && !fl?.isUnframedLevel) {
      if (fl?.floorUse === 'ROOF' && idx > 0) {
        const roofPairs = activeCount >= 3
          ? deriveConnectedBeamPairs(rawCols, fl, plates[idx]!.frame, active, frameAxes, hasExplicitInputCols, isConvergedExplicitOrtho)
          : [];
        const activeIndices = active.map((v, ci) => (v ? ci : -1)).filter(ci => ci >= 0);
        const roofComps = connectedComps(roofPairs, activeIndices);
        const alreadySingleConnectedRoof = activeCount >= 3 && roofComps.length === 1;
        if (!alreadySingleConnectedRoof) {
          const prevActive = activeColumns[idx - 1]!;
          const enclosedRoofRooms = (fl.rooms ?? []).filter(
            r => !r.openToSky && /STAIR|MUMTY|LIFT|ROOF_EQUIPMENT|OHWT|HEADROOM/i.test(`${r.architecturalRole ?? ''} ${r.type} ${r.name ?? ''} ${r.id}`),
          );
          if (enclosedRoofRooms.length > 0) {
            const minRx = Math.min(...enclosedRoofRooms.map(r => r.x)) - 2200;
            const maxRx = Math.max(...enclosedRoofRooms.map(r => r.x + r.width)) + 2200;
            const minRy = Math.min(...enclosedRoofRooms.map(r => r.y)) - 2200;
            const maxRy = Math.max(...enclosedRoofRooms.map(r => r.y + r.height)) + 2200;
            for (let ci = 0; ci < rawCols.length; ci++) {
              if (!prevActive[ci]) continue;
              const c = rawCols[ci]!;
              const insideCoreBox = c.x >= minRx && c.x <= maxRx && c.y >= minRy && c.y <= maxRy;
              if (insideCoreBox && !active[ci]) {
                active[ci] = true;
                if (topStorey) topStorey[ci] = Math.max(topStorey[ci] ?? idx + 1, idx + 1);
              } else if (!insideCoreBox && active[ci]) {
                active[ci] = false;
                if (topStorey) topStorey[ci] = Math.min(topStorey[ci] ?? idx, idx);
              }
            }
            const nextPairs = active.filter(Boolean).length >= 3
              ? deriveConnectedBeamPairs(rawCols, fl, plates[idx]!.frame, active, frameAxes, hasExplicitInputCols, isConvergedExplicitOrtho)
              : [];
            const nextIdx = active.map((v, ci) => (v ? ci : -1)).filter(ci => ci >= 0);
            const nextComps = connectedComps(nextPairs, nextIdx);
            if ((nextComps[0]?.length ?? 0) >= 3) {
              const keepCore = new Set(nextComps[0]!);
              for (const ci of nextIdx) {
                if (!keepCore.has(ci)) {
                  active[ci] = false;
                  if (topStorey) topStorey[ci] = Math.min(topStorey[ci] ?? idx, idx);
                }
              }
              continue;
            }
          }
          for (let ci = 0; ci < active.length; ci++) {
            if (active[ci]) {
              active[ci] = false;
              if (topStorey) topStorey[ci] = Math.min(topStorey[ci] ?? idx, idx);
            }
          }
          roofUnframedReasonByFloorIdx.set(
            idx,
            fl.unframedReason ?? 'Open terrace slab / localized masonry headroom carried by framed top storey below.',
          );
        }
      } else if (activeCount < 3) {
        throw new Error('Occupied floor plate has fewer than three continuous column supports.');
      }
    }
  }
  return roofUnframedReasonByFloorIdx;
}

/**
 * Shared single-source structural frame resolution consumed across the FEA solver,
 * structural plan exports, and direct GLB projection so every surface depicts the exact same grid.
 */
export function deriveUnifiedStructuralFrame(building: Building, options?: { fixedGrid?: boolean }): UnifiedStructuralFrameResult {
  const sortedFloors: readonly Floor[] = building.floors.length > 0
    ? [...building.floors].sort((a, b) => a.level - b.level)
    : [];
  if (sortedFloors.length === 0) {
    const axes: OrthogonalFrameAxes = {
      isOrthogonalPlot: true,
      angleRad: 0,
      angleDeg: 0,
      basisU: { x: 1, y: 0 },
      basisV: { x: 0, y: 1 },
      toleranceMm: ORTHOGONAL_ALIGN_TOL_MM,
    };
    return { axes, cols: [], activeColumns: [], beamPairSets: [], floors: [], byFloorId: new Map() };
  }

  const firstBoundary = sortedFloors[0]?.boundary?.points?.length
    ? sortedFloors[0].boundary.points
    : (building.site?.plotBoundary?.points?.length
      ? building.site.plotBoundary.points
      : [{ x: 0, y: 0 }, { x: 14000, y: 0 }, { x: 14000, y: 16000 }, { x: 0, y: 16000 }]);

  const { cols, plates, activeColumns: rawActiveColumns, axes } = occupiedColumnGrid(sortedFloors, firstBoundary, options?.fixedGrid);
  const activeColumns = rawActiveColumns.map(a => [...a]);
  reconcileRoofCoreFraming(cols, sortedFloors, plates, activeColumns, axes);
  const hasExplicitInputCols = sortedFloors.some(f => (f.columns?.length ?? 0) > 0);
  const isConvergedExplicitOrtho = isConvergedOrthogonalExplicitFrame(sortedFloors, axes);
  const beamPairSets = sortedFloors.map((floor, i) => {
    const beamPlate =
      i === 0 && floor.floorUse === 'STILT_PARKING' && plates[1]
        ? [...plates[0]!.frame, ...plates[1]!.frame]
        : plates[i]!.frame;
    return deriveConnectedBeamPairs(cols, floor, beamPlate, activeColumns[i]!, axes, hasExplicitInputCols, isConvergedExplicitOrtho);
  });

  const floors: UnifiedFloorStructuralFrame[] = sortedFloors.map((floor, s) => {
    const l = s + 1;
    const activeCols = activeColumns[s]!;
    const floorColumns: Column[] = [];
    for (let c = 0; c < cols.length; c++) {
      if (!activeCols[c]) continue;
      const col = cols[c]!;
      floorColumns.push({
        id: `C${c + 1}_L${l}`,
        floorId: floor.id,
        position: { x: col.x, y: col.y },
        width: floor.columnWidthMm ?? col.widthMm,
        depth: floor.columnDepthMm ?? col.depthMm,
        shape: 'rectangular' as ColumnShape,
        isStructural: true,
        orientationDeg: col.orientationDeg ?? (axes.isOrthogonalPlot ? axes.angleDeg : 0),
        flushFace: col.flushFace,
      });
    }
    const pairs = beamPairSets[s]!;
    const floorBeams: FloorBeam[] = pairs.map(([c1, c2], b) => {
      const p1 = cols[c1]!;
      const p2 = cols[c2]!;
      const spanMm = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const widthMm = floor.beamWidthMm ?? (sortedFloors.length >= 16 ? 350 : sortedFloors.length >= 4 && spanMm >= 4800 ? 300 : 230);
      const depthMm = floor.beamDepthMm ?? (sortedFloors.length >= 4 ? (spanMm >= 7500 ? 650 : spanMm >= 4800 ? 550 : 500) : (spanMm >= 7500 ? 550 : spanMm >= 4500 ? 450 : 400));
      return {
        id: `B${b + 1}_L${l}`,
        floorId: floor.id,
        tag: `B${b + 1}`,
        spanMm: Math.round(spanMm),
        startColumnId: `C${c1 + 1}_L${l}`,
        endColumnId: `C${c2 + 1}_L${l}`,
        startPoint: { x: p1.x, y: p1.y },
        endPoint: { x: p2.x, y: p2.y },
        widthMm,
        depthMm,
        type: s === 0 ? 'PLINTH' : 'PRIMARY',
      };
    });
    return {
      floorId: floor.id,
      floorIndex: s,
      level: floor.level,
      columns: floorColumns,
      beams: floorBeams,
    };
  });

  const byFloorId = new Map(floors.map(fl => [fl.floorId, fl] as const));
  return { axes, cols, activeColumns, beamPairSets, floors, byFloorId };
}
