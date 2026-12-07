import type { Floor, Point } from '@ai-floor-planner/core';
import { occupiedFloorPlate, clipPlateSegment, plateContains } from './occupied-floor-plate';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';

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

// Service plans describe equipment and parking bays. Their occupied extent is
// the deck supported by the residential plate, bounded by that level's outline.
export function structuralPlates(floors: readonly Floor[], fallback: readonly Point[]) {
  const residential = floors.find(f => f.floorUse === 'RESIDENTIAL' && f.apartmentUnits?.length);
  const reference = residential && occupiedFloorPlate(residential);
  return floors.map(floor => {
    const outline = [[ring(floor.boundary?.points?.length >= 3 ? floor.boundary.points : fallback)]];
    const occupied = floor.floorUse === 'RESIDENTIAL' && floor.apartmentUnits?.length
      ? occupiedFloorPlate(floor)
      : reference
        ? safeClipOp('intersection', reference, [outline])
        : safeClipOp('union', outline, []);
    const holes = [...(floor.voidBoundaries ?? []), ...(floor.rooms ?? []).filter(r =>
      r.type === 'ots' || r.spaceUse === 'VOID' || r.architecturalRole === 'OPEN_TO_SKY_VOID'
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
    const t=Math.max(0,Math.min(1,((p.x-ax)*dx+(p.y-ay)*dy)/(dx*dx+dy*dy)));
    if (Math.hypot(p.x-ax-t*dx,p.y-ay-t*dy)<0.5) return true;
  }
  return false;
}

export function supportsBeam(plate: Plate, a: Point, b: Point) {
  const length = Math.hypot(b.x-a.x,b.y-a.y);
  const inside = clipPlateSegment(plate,a,b).reduce((sum,{startPoint:p,endPoint:q}) =>
    sum+Math.hypot(q.x-p.x,q.y-p.y),0);
  return inside >= length - 0.5;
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
      const isLift = r.type === 'lift' || role === 'LIFT_SHAFT' || /\blift\b|elevator/i.test(name);
      const isStair = !isLift && (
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
      const isCorridor = !isLift && !isStair && !isDuctOrOts && !isOpenParkingOrRoof && (
        r.type === 'corridor' ||
        role === 'LIFT_LOBBY' ||
        role === 'OPEN_CIRCULATION'
      );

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
        const inset = role === 'VEHICLE_AISLE' ? 50 : 280;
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
): GridColumnPoint[] {
  const zones = buildFloorKeepOutZones(floors);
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

  // 1. Assign initial wall-flush angles before keep-out check so footprint corners match final orientation
  const assignWallAngle = (c: GridColumnPoint, idx: number): { deg: number; dualOrtho: boolean } => {
    const cands = hostWallAngleCandidates(c.x, c.y, walls);
    const hasVert = cands.some(a => a <= 12 || a >= 168);
    const hasHoriz = cands.some(a => Math.abs(a - 90) <= 12);
    const angled = cands.find(a => a > 12 && a < 168 && Math.abs(a - 90) > 12);
    if (angled !== undefined && !hasVert && !hasHoriz) {
      return { deg: angled, dualOrtho: false };
    }
    if (hasHoriz && !hasVert) return { deg: 90, dualOrtho: false };
    if (hasVert && !hasHoriz) return { deg: 0, dualOrtho: false };
    if (hasHoriz && hasVert) {
      // Corner / wall-intersection column: alternate cleanly 0° / 90° to seed bi-directional balance
      const isLeftOrRightBoundary =
        Math.abs(c.x - allBounds.minX) < 600 || Math.abs(c.x - allBounds.maxX) < 600;
      const isTopOrBottomBoundary =
        Math.abs(c.y - allBounds.minY) < 600 || Math.abs(c.y - allBounds.maxY) < 600;
      if (isLeftOrRightBoundary && !isTopOrBottomBoundary) return { deg: 0, dualOrtho: true };
      if (isTopOrBottomBoundary && !isLeftOrRightBoundary) return { deg: 90, dualOrtho: true };
      return { deg: idx % 2 === 0 ? 90 : 0, dualOrtho: true };
    }
    return { deg: idx % 2 === 0 ? 90 : 0, dualOrtho: true };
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

    // Try shifting column safely onto outside core corners / clear wall boundary with graduated pads
    const halfMax = Math.max(Math.max(col.widthMm, targetW), Math.max(col.depthMm, targetD)) / 2;
    let fallbackValid: GridColumnPoint | undefined;
    let placedClean = false;

    for (const padOffset of [50, 150, 300, 500, 750]) {
      const pad = halfMax + padOffset;
      const candidateShifts: Array<{ x: number; y: number }> = [
        { x: snap50(hit.outerMinX - pad), y: snap50(col.y) },
        { x: snap50(hit.outerMaxX + pad), y: snap50(col.y) },
        { x: snap50(col.x), y: snap50(hit.outerMinY - pad) },
        { x: snap50(col.x), y: snap50(hit.outerMaxY + pad) },
        { x: snap50(hit.outerMinX - pad), y: snap50(hit.outerMinY - pad) },
        { x: snap50(hit.outerMaxX + pad), y: snap50(hit.outerMinY - pad) },
        { x: snap50(hit.outerMinX - pad), y: snap50(hit.outerMaxY + pad) },
        { x: snap50(hit.outerMaxX + pad), y: snap50(hit.outerMaxY + pad) },
      ];
      for (const cand of candidateShifts) {
        if (!plates[0] || !supportsColumn(plates[0].frame, cand)) continue;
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
    if (!placedClean && fallbackValid && (zones.every(z => z.category === 'CORRIDOR_CLEAR' || !envelopeIntrudesZone(fallbackValid!, z)) || resolved.length < 4)) {
      resolved.push(fallbackValid);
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
      for (const targetAlong of candidatesAlong) {
        if (targetAlong < -150 || targetAlong > len + 150) continue;
        const nx = snap50(hostWall.startPoint.x + ux * targetAlong);
        const ny = snap50(hostWall.startPoint.y + uy * targetAlong);
        if (plates[0] && !supportsColumn(plates[0].frame, { x: nx, y: ny })) continue;
        if (finalList.some((other, j) => j !== i && !dropIndices.has(j) && Math.hypot(other.x - nx, other.y - ny) < 850)) continue;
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
        const nx = snap50(col.x + dx);
        const ny = snap50(col.y + dy);
        if (plates[0] && !supportsColumn(plates[0].frame, { x: nx, y: ny })) continue;
        if (finalList.some((other, j) => j !== i && !dropIndices.has(j) && Math.hypot(other.x - nx, other.y - ny) < 850)) continue;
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
    c.orientationDeg = c.orientationDeg ?? info.deg;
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
    const deg = c.orientationDeg ?? 0;
    return deg <= 12 || deg >= 168 || Math.abs(deg - 90) <= 12;
  });
  const xsDistinct = new Set(finalList.map(c => Math.round(c.x / 1000))).size;
  const ysDistinct = new Set(finalList.map(c => Math.round(c.y / 1000))).size;

  if (rectOrtho.length >= 4 && xsDistinct >= 2 && ysDistinct >= 2) {
    const countX = () => finalList.filter(c => Math.abs((c.orientationDeg ?? 0) - 90) <= 12).length;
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
      const cur = col.orientationDeg ?? 0;
      const flipped = Math.abs(cur - 90) <= 12 ? 0 : (cur <= 12 || cur >= 168 ? 90 : cur);
      if (flipped === cur) continue;
      if ((xCnt < targetMin && flipped === 90) || (xCnt > targetMax && flipped === 0)) {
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
): GridColumnPoint[] {
  const primaryFloor = floors.find(f => f.columns && f.columns.length > 0) ?? floors[0];
  const rawCols: GridColumnPoint[] = [];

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

  // Consolidate X & Y gridlines strictly >= 1400 mm apart without ever poking mid-grid holes
  const rawX = Array.from(new Set(rawCols.map(c => Math.round(c.x / 50) * 50))).sort((a, b) => a - b);
  const rawY = Array.from(new Set(rawCols.map(c => Math.round(c.y / 50) * 50))).sort((a, b) => a - b);
  const snapAxis = (v: number, axes: number[]) =>
    axes.reduce((best, a) => (Math.abs(a - v) < Math.abs(best - v) ? a : best), axes[0] ?? v);

  let clustered: GridColumnPoint[] = [];
  for (const spacingTol of [1400, 1650, 1900, 2200, 2500, 2900, 3400]) {
    const xAxes = consolidateStructuralAxes(rawX, spacingTol);
    const yAxes = consolidateStructuralAxes(rawY, spacingTol);
    clustered = [];
    for (const col of rawCols) {
      const sx = xAxes.length > 0 ? snapAxis(col.x, xAxes) : col.x;
      const sy = yAxes.length > 0 ? snapAxis(col.y, yAxes) : col.y;
      const existing = clustered.find(c => Math.hypot(c.x - sx, c.y - sy) < Math.min(1350, spacingTol - 50));
      if (!existing) {
        clustered.push({ ...col, x: sx, y: sy });
      } else {
        existing.widthMm = Math.max(existing.widthMm, col.widthMm);
        existing.depthMm = Math.max(existing.depthMm, col.depthMm);
      }
    }
    if (clustered.length <= maxColsPerLevel) break;
  }

  if (clustered.length >= 4) {
    clustered.sort((a, b) => (Math.abs(a.y - b.y) > 700 ? a.y - b.y : a.x - b.x));
    return clustered.slice(0, maxColsPerLevel);
  }

  // Fallback for older buildings without columns: derive a practical 3.5m - 5.0m rectangular RCC grid
  const spanX = Math.max(4000, bounds.maxX - bounds.minX);
  const spanY = Math.max(4000, bounds.maxY - bounds.minY);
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
      generated.push({
        x: Math.round(bounds.minX + ix * dx),
        y: Math.round(bounds.minY + iy * dy),
        widthMm: 300,
        depthMm: 450,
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

/** Vertically continuous supports shared by the analysis model and the exterior viewer. */
export function occupiedColumnGrid(sortedFloors: readonly Floor[], firstBoundary: readonly Point[]) {
  const xs = firstBoundary.map(p => p.x), ys = firstBoundary.map(p => p.y);
  const boundsMm = { minX:Math.min(...xs), maxX:Math.max(...xs), minY:Math.min(...ys), maxY:Math.max(...ys) };
  const maxColsPerLevel = Math.max(4, Math.floor(2200 / (sortedFloors.length + 1)));
  const plates = structuralPlates(sortedFloors, firstBoundary);
  const grid = extractColumnGrid(sortedFloors, boundsMm, maxColsPerLevel);
  // Carry continuous supports to the foundation. Recessed floors cannot
  // receive columns suspended over a void on a preceding level.
  const initialCols = grid.filter(c => supportsColumn(plates[0]!.frame, c));
  if (sortedFloors.some(f=>f.buildingShape && f.buildingShape !== 'rectangular')) clearGridOpenings(initialCols,sortedFloors,plates);
  const cols = resolveKeepOutAndWallFlushColumns(initialCols, sortedFloors, plates);
  const topStorey = cols.map(c => {
    const firstVoid = plates.findIndex(p => !supportsColumn(p.frame, c));
    return firstVoid < 0 ? plates.length : firstVoid;
  });
  const activeColumns = plates.map((_, story) => topStorey.map(top => top > story));
  return { cols, plates, topStorey, activeColumns };
}
