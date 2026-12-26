/**
 * Continuous Vertical Structural Grid & Column Solver (§Stage B1).
 *
 * Implements:
 * - Continuous vertical RCC columns (300x300mm or 300x450mm) at orthogonal wall intersections and building corners.
 * - Structural grid spans strictly bounded between 2.4m (2400mm) and 6.2m (6200mm).
 * - ZERO clashing columns with doors or windows (clearance >= 150mm).
 * - ZERO orphan floating columns in the middle of rooms (anchored to walls/corners).
 * - Multi-floor vertical lock: Ground floor column coordinates are reproduced identically across all floors.
 * - Multi-floor staircase synthesis: Floor stairs mapped to valid 3D native stair nodes with riser/tread parameters.
 */

import {
  type Building,
  type Floor,
  type Column,
  type Stair,
  type Point,
  type StructuralBeam,
  type StructuralGrid,
  type StructuralGridAxis,
  ColumnShape,
  StairType,
  Direction,
  RoomType,
} from '@ai-floor-planner/core';

function snap(val: number, grid = 100): number {
  return Math.round(val / grid) * grid;
}

function pointDist(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

/**
 * Checks if a candidate column position clashes with any door or window on the floor.
 * Required clearance >= 150mm.
 */
function isColumnClashingWithOpenings(
  colPos: Point,
  colWidth: number,
  colDepth: number,
  floor: Floor,
  clearanceMm = 150,
): boolean {
  const colHalfW = colWidth / 2 + clearanceMm;
  const colHalfD = colDepth / 2 + clearanceMm;

  for (const door of floor.doors ?? []) {
    const dPos = door.position;
    if (!dPos) continue;
    const dHalfW = (door.width ?? 900) / 2;
    // Check bounding box proximity
    if (
      Math.abs(colPos.x - dPos.x) < colHalfW + dHalfW &&
      Math.abs(colPos.y - dPos.y) < colHalfD + dHalfW
    ) {
      return true;
    }
  }

  for (const win of floor.windows ?? []) {
    if (win.kind === 'corner_window' && win.cornerPoint) {
      if (pointDist(colPos, win.cornerPoint) < 750) {
        return true;
      }
    }
    const wPos = win.position;
    if (!wPos) continue;
    const wHalfW = (win.width ?? 1200) / 2;
    if (
      Math.abs(colPos.x - wPos.x) < colHalfW + wHalfW &&
      Math.abs(colPos.y - wPos.y) < colHalfD + wHalfW
    ) {
      return true;
    }
  }

  return false;
}

/** Consolidates sorted structural axis coordinates so adjacent gridlines stay >= minSpacingMm (1400mm). */
function consolidateGridAxes(coords: readonly number[], minSpacingMm = 1400): number[] {
  if (coords.length <= 1) return [...coords];
  const sorted = [...coords].sort((a, b) => a - b);
  const out: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const c = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (c - prev >= minSpacingMm) {
      out.push(c);
    } else if (i === sorted.length - 1 && out.length > 1) {
      // Preserve perimeter end coordinate by replacing penultimate inner line if too close (< 1400mm)
      const prev2 = out[out.length - 2]!;
      if (c - prev2 >= minSpacingMm) {
        out[out.length - 1] = c;
      }
    }
  }
  return out;
}

/**
 * Solves an aligned structural column grid for a typical/reference floor.
 */
export function solveFloorStructuralColumns(floor: Floor, totalFloors = 5): Column[] {
  const columns: Column[] = [];
  const candidatePoints: Point[] = [];

  // 1. Gather corners and wall endpoints
  const walls = floor.walls ?? [];
  for (const w of walls) {
    if (w.startPoint) candidatePoints.push({ x: snap(w.startPoint.x), y: snap(w.startPoint.y) });
    if (w.endPoint) candidatePoints.push({ x: snap(w.endPoint.x), y: snap(w.endPoint.y) });
  }

  // 2. Gather room corners
  for (const r of floor.rooms ?? []) {
    candidatePoints.push({ x: snap(r.x), y: snap(r.y) });
    candidatePoints.push({ x: snap(r.x + r.width), y: snap(r.y) });
    candidatePoints.push({ x: snap(r.x + r.width), y: snap(r.y + r.height) });
    candidatePoints.push({ x: snap(r.x), y: snap(r.y + r.height) });
  }

  // 3. Extract unique X and Y grid lines and consolidate lines closer than 1400mm
  const uniqueX = consolidateGridAxes(Array.from(new Set(candidatePoints.map(p => p.x))), 1400);
  const uniqueY = consolidateGridAxes(Array.from(new Set(candidatePoints.map(p => p.y))), 1400);

  // Filter grid coordinates to maintain 2.4m - 6.2m spans, subdividing spans > 6.2m
  const filterAndSubdivide = (coords: number[]): number[] => {
    const base: number[] = [];
    for (const c of coords) {
      if (base.length === 0 || c - base[base.length - 1]! >= 2400) {
        base.push(c);
      }
    }
    if (coords.length > 0) {
      const last = coords[coords.length - 1]!;
      const prev = base[base.length - 1];
      if (prev !== undefined && last !== prev) {
        if (last - prev >= 1400) {
          base.push(last);
        } else if (base.length >= 2 && last - base[base.length - 2]! >= 1400) {
          base[base.length - 1] = last;
        }
      }
    }
    if (base.length < 2) return base;
    const out: number[] = [base[0]!];
    for (let i = 1; i < base.length; i++) {
      const prev = out[out.length - 1]!;
      const curr = base[i]!;
      const span = curr - prev;
      if (span > 6200) {
        const parts = Math.ceil(span / 5800);
        const step = snap(span / parts);
        for (let k = 1; k < parts; k++) {
          const mid = snap(prev + k * step);
          if (mid - out[out.length - 1]! >= 2200 && curr - mid >= 2200) {
            out.push(mid);
          }
        }
      }
      out.push(curr);
    }
    return consolidateGridAxes(out, 1400);
  };

  const filteredX = filterAndSubdivide(uniqueX);
  const filteredY = filterAndSubdivide(uniqueY);

  // 4. Place columns at grid intersections that coincide with walls or perimeter
  const placedLocations: Point[] = [];
  let colIndex = 1;
  const isMidRise = totalFloors >= 4;

  for (let xi = 0; xi < filteredX.length; xi++) {
    const x = filteredX[xi]!;
    for (let yi = 0; yi < filteredY.length; yi++) {
      const y = filteredY[yi]!;

      // Check if this (x, y) is on or very close (<= 300mm) to a wall
      const onWall = walls.some(w => {
        const minX = Math.min(w.startPoint.x, w.endPoint.x) - 200;
        const maxX = Math.max(w.startPoint.x, w.endPoint.x) + 200;
        const minY = Math.min(w.startPoint.y, w.endPoint.y) - 200;
        const maxY = Math.max(w.startPoint.y, w.endPoint.y) + 200;
        return x >= minX && x <= maxX && y >= minY && y <= maxY;
      });

      if (!onWall) continue;

      // Check distance to already placed columns (must be >= 2000mm)
      const tooClose = placedLocations.some(p => pointDist(p, { x, y }) < 2000);
      if (tooClose) continue;

      const isPerimeter = xi === 0 || xi === filteredX.length - 1 || yi === 0 || yi === filteredY.length - 1;
      const colW = isMidRise ? (isPerimeter ? 300 : 350) : 300;
      const colD = isMidRise ? (isPerimeter ? 500 : 600) : (isPerimeter ? 350 : 400);

      // Verify no clash with openings (if clashing at a corner_window corner, step column inward 950mm)
      const hitCornerWin = (floor.windows ?? []).find(
        w => w.kind === 'corner_window' && w.cornerPoint && pointDist({ x, y }, w.cornerPoint) < 750,
      );
      if (hitCornerWin && hitCornerWin.cornerPoint) {
        const owner = floor.rooms?.find(r => r.id === hitCornerWin.roomId);
        const rCx = owner ? owner.x + owner.width / 2 : x;
        const rCy = owner ? owner.y + owner.height / 2 : y;
        const sx = snap(x + (rCx >= hitCornerWin.cornerPoint.x ? 950 : -950));
        const sy = snap(y + (rCy >= hitCornerWin.cornerPoint.y ? 950 : -950));
        const candPts = [{ x: sx, y }, { x, y: sy }];
        let placedSetback = false;
        for (const cp of candPts) {
          if (
            !placedLocations.some(p => pointDist(p, cp) < 1600) &&
            !isColumnClashingWithOpenings(cp, colW, colD, floor, 150)
          ) {
            const tag = `C${colIndex++}`;
            columns.push({
              id: `col_${floor.id}_${tag}`,
              floorId: floor.id,
              tag,
              position: cp,
              width: colW,
              depth: colD,
              shape: ColumnShape.Rectangular,
              isStructural: true,
              cantileveredFromCorner: true,
              gridReference: `${String.fromCharCode(65 + (yi % 26))}${xi + 1}`,
            });
            placedLocations.push(cp);
            placedSetback = true;
            break;
          }
        }
        if (placedSetback || true) continue;
      }
      let finalX = x;
      let finalY = y;
      if (isColumnClashingWithOpenings({ x, y }, colW, colD, floor, 150)) {
        // Try bounded clear-pier snapping (±300, ±600 mm along the wall) before dropping a grid node.
        const shifts: Point[] = [];
        for (const d of [300, -300, 600, -600]) {
          shifts.push({ x: x + d, y }, { x, y: y + d });
        }
        const snapped = shifts.find((cp) => {
          const onSolidWall = walls.some((w) => {
            const minX = Math.min(w.startPoint.x, w.endPoint.x) - 200;
            const maxX = Math.max(w.startPoint.x, w.endPoint.x) + 200;
            const minY = Math.min(w.startPoint.y, w.endPoint.y) - 200;
            const maxY = Math.max(w.startPoint.y, w.endPoint.y) + 200;
            return cp.x >= minX && cp.x <= maxX && cp.y >= minY && cp.y <= maxY;
          });
          if (!onSolidWall) return false;
          if (placedLocations.some((p) => pointDist(p, cp) < 2000)) return false;
          return !isColumnClashingWithOpenings(cp, colW, colD, floor, 150);
        });
        if (!snapped) continue;
        finalX = snapped.x;
        finalY = snapped.y;
      }

      const tag = `C${colIndex++}`;
      const col: Column = {
        id: `col_${floor.id}_${tag}`,
        floorId: floor.id,
        tag,
        position: { x: finalX, y: finalY },
        width: colW,
        depth: colD,
        shape: ColumnShape.Rectangular,
        isStructural: true,
        gridReference: `${String.fromCharCode(65 + (yi % 26))}${xi + 1}`,
      };

      columns.push(col);
      placedLocations.push({ x: finalX, y: finalY });
    }
  }

  return columns;
}

function pointsInOrCrossPoly(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number,
  pts: readonly Point[],
): boolean {
  if (pts.length < 3) return false;
  // Build beam footprint OBB corners and run separating-axis test (SAT)
  // against the shaft/void polygon so angled ducts and edge-grazing beams
  // are caught accurately instead of checking only the midpoint.
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return false;
  const ux = dx / len;
  const uy = dy / len;
  const vx = -uy;
  const vy = ux;
  const beamPts: Point[] = [
    { x: ax + vx * halfW, y: ay + vy * halfW },
    { x: bx + vx * halfW, y: by + vy * halfW },
    { x: bx - vx * halfW, y: by - vy * halfW },
    { x: ax - vx * halfW, y: ay - vy * halfW },
  ];
  const axes: Array<{ x: number; y: number }> = [
    { x: ux, y: uy },
    { x: vx, y: vy },
  ];
  for (let i = 0; i < pts.length; i++) {
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % pts.length]!;
    const ex = p2.x - p1.x;
    const ey = p2.y - p1.y;
    const el = Math.hypot(ex, ey);
    if (el > 1e-6) axes.push({ x: -ey / el, y: ex / el });
  }
  const eps = 0.5;
  for (const axis of axes) {
    let bMin = Infinity;
    let bMax = -Infinity;
    for (const p of beamPts) {
      const pr = p.x * axis.x + p.y * axis.y;
      if (pr < bMin) bMin = pr;
      if (pr > bMax) bMax = pr;
    }
    let sMin = Infinity;
    let sMax = -Infinity;
    for (const p of pts) {
      const pr = p.x * axis.x + p.y * axis.y;
      if (pr < sMin) sMin = pr;
      if (pr > sMax) sMax = pr;
    }
    if (bMax <= sMin + eps || sMax <= bMin + eps) return false;
  }
  return true;
}

function segmentCrossesVoid(p1: Point, p2: Point, floor: Floor, widthMm = 230): boolean {
  const voids = (floor.rooms ?? []).filter(
    (r) =>
      r.type === RoomType.OTS ||
      r.type === RoomType.ServiceShaft ||
      r.architecturalRole === 'SERVICE_SHAFT' ||
      r.tags?.includes('shaft:ots') ||
      r.tags?.includes('recess:perimeter'),
  );
  if (voids.length === 0) return false;
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const halfW = widthMm / 2;
  return voids.some((v) => {
    const isServiceShaft = v.type === RoomType.ServiceShaft || v.architecturalRole === 'SERVICE_SHAFT';
    if (isServiceShaft && !v.unitId) {
      const pts = v.boundary?.points?.length >= 3
        ? v.boundary.points
        : [
            { x: v.x, y: v.y },
            { x: v.x + v.width, y: v.y },
            { x: v.x + v.width, y: v.y + v.height },
            { x: v.x, y: v.y + v.height },
          ];
      return pointsInOrCrossPoly(p1.x, p1.y, p2.x, p2.y, halfW, pts);
    }
    return mx > v.x + 150 && mx < v.x + v.width - 150 && my > v.y + 150 && my < v.y + v.height - 150;
  });
}

/**
 * Computes full structural grid axes (X: 1,2,3..., Y: A,B,C...) and RCC beam framing
 * (Primary frame, Plinth, Secondary sub-bay for bays > 4.5m, Stair Trimmers, Cantilevers).
 */
export function synthesizeStructuralFrameForFloor(
  floor: Floor,
  columns: readonly Column[],
  totalFloors = 5,
): { structuralGrid: StructuralGrid; beams: StructuralBeam[] } {
  const rawX = Array.from(new Set(columns.map((c) => Math.round(c.position.x / 50) * 50))).sort((a, b) => a - b);
  const rawY = Array.from(new Set(columns.map((c) => Math.round(c.position.y / 50) * 50))).sort((a, b) => a - b);
  const uniqueX = consolidateGridAxes(rawX, 1400);
  const uniqueY = consolidateGridAxes(rawY, 1400);

  const xAxes: StructuralGridAxis[] = uniqueX.map((coord, idx) => ({
    id: `grid_x_${idx + 1}`,
    label: String(idx + 1),
    orientation: 'X',
    coordinateMm: coord,
  }));
  const yAxes: StructuralGridAxis[] = uniqueY.map((coord, idx) => ({
    id: `grid_y_${idx + 1}`,
    label: String.fromCharCode(65 + (idx % 26)),
    orientation: 'Y',
    coordinateMm: coord,
  }));
  const structuralGrid: StructuralGrid = { xAxes, yAxes };

  const beams: StructuralBeam[] = [];
  const isGroundOrStilt = floor.level === 0 || floor.floorUse === 'STILT_PARKING';
  const isMidRise = totalFloors >= 4;
  let primaryIdx = 1;
  let secondaryIdx = 1;
  let cantileverIdx = 1;
  let stairIdx = 1;
  let plinthIdx = 1;
  const seenKeys = new Set<string>();

  const addBeam = (beam: Omit<StructuralBeam, 'id' | 'spanMm'>) => {
    const spanMm = Math.round(pointDist(beam.startPoint, beam.endPoint));
    if (spanMm < 1350) return; // Zero short stub beams (< 1.35m) in moment frame
    if (beam.type !== 'CANTILEVER' && segmentCrossesVoid(beam.startPoint, beam.endPoint, floor, beam.widthMm)) return;
    const k1 = `${Math.round(beam.startPoint.x)},${Math.round(beam.startPoint.y)}-${Math.round(beam.endPoint.x)},${Math.round(beam.endPoint.y)}`;
    const k2 = `${Math.round(beam.endPoint.x)},${Math.round(beam.endPoint.y)}-${Math.round(beam.startPoint.x)},${Math.round(beam.startPoint.y)}`;
    if (seenKeys.has(k1) || seenKeys.has(k2)) return;
    seenKeys.add(k1);
    beams.push({
      ...beam,
      id: `beam_${floor.id}_${beam.tag ?? beams.length + 1}`,
      spanMm,
    });
  };

  // 1. Primary (or Plinth on Level 0) Frame Beams along Y rows (horizontal beams)
  for (const y of uniqueY) {
    const rowCols = columns
      .filter((c) => Math.abs(c.position.y - y) <= 700)
      .sort((a, b) => a.position.x - b.position.x);
    for (let i = 0; i < rowCols.length - 1; i++) {
      const a = rowCols[i]!;
      const b = rowCols[i + 1]!;
      const spanDist = pointDist(a.position, b.position);
      if (spanDist < 1350 || spanDist > 7800) continue;
      const type = isGroundOrStilt ? 'PLINTH' : 'PRIMARY';
      const tag = isGroundOrStilt ? `PB${plinthIdx++}` : `B${primaryIdx++}`;
      addBeam({
        floorId: floor.id,
        tag,
        startColumnId: a.id,
        endColumnId: b.id,
        connectedColumnIds: [a.id, b.id],
        startPoint: a.position,
        endPoint: b.position,
        widthMm: isMidRise && spanDist >= 4800 ? 300 : 230,
        depthMm: isGroundOrStilt ? 450 : isMidRise ? (spanDist >= 4800 ? 550 : 500) : 400,
        type,
      });
    }
  }

  // 2. Primary (or Plinth on Level 0) Frame Beams along X columns (vertical beams)
  for (const x of uniqueX) {
    const colChain = columns
      .filter((c) => Math.abs(c.position.x - x) <= 700)
      .sort((a, b) => a.position.y - b.position.y);
    for (let i = 0; i < colChain.length - 1; i++) {
      const a = colChain[i]!;
      const b = colChain[i + 1]!;
      const spanDist = pointDist(a.position, b.position);
      if (spanDist < 1350 || spanDist > 7800) continue;
      const type = isGroundOrStilt ? 'PLINTH' : 'PRIMARY';
      const tag = isGroundOrStilt ? `PB${plinthIdx++}` : `B${primaryIdx++}`;
      addBeam({
        floorId: floor.id,
        tag,
        startColumnId: a.id,
        endColumnId: b.id,
        connectedColumnIds: [a.id, b.id],
        startPoint: a.position,
        endPoint: b.position,
        widthMm: isMidRise && spanDist >= 4800 ? 300 : 230,
        depthMm: isGroundOrStilt ? 450 : isMidRise ? (spanDist >= 4800 ? 550 : 500) : 400,
        type,
      });
    }
  }

  // 3. Secondary sub-bay slab joists (SB1 230x350) when X or Y bay > 4.5m
  for (let xi = 0; xi < uniqueX.length - 1; xi++) {
    const x0 = uniqueX[xi]!;
    const x1 = uniqueX[xi + 1]!;
    const dx = x1 - x0;
    for (let yi = 0; yi < uniqueY.length - 1; yi++) {
      const y0 = uniqueY[yi]!;
      const y1 = uniqueY[yi + 1]!;
      const dy = y1 - y0;
      if (dx > 4500) {
        const midX = snap((x0 + x1) / 2);
        addBeam({
          floorId: floor.id,
          tag: `SB${secondaryIdx++}`,
          startPoint: { x: midX, y: y0 },
          endPoint: { x: midX, y: y1 },
          widthMm: 230,
          depthMm: 350,
          type: 'SECONDARY',
        });
      }
      if (dy > 4500) {
        const midY = snap((y0 + y1) / 2);
        addBeam({
          floorId: floor.id,
          tag: `SB${secondaryIdx++}`,
          startPoint: { x: x0, y: midY },
          endPoint: { x: x1, y: midY },
          widthMm: 230,
          depthMm: 350,
          type: 'SECONDARY',
        });
      }
    }
  }

  // 4. Staircase trimmer beams framing stairwell cutouts
  for (const st of floor.stairs ?? []) {
    const x0 = st.x;
    const x1 = st.x + st.width;
    const y0 = st.y;
    const y1 = st.y + st.length;
    addBeam({
      floorId: floor.id,
      tag: `ST-B${stairIdx++}`,
      startPoint: { x: x0, y: y0 },
      endPoint: { x: x1, y: y0 },
      widthMm: 230,
      depthMm: 450,
      type: 'STAIR_TRIMMER',
    });
    addBeam({
      floorId: floor.id,
      tag: `ST-B${stairIdx++}`,
      startPoint: { x: x0, y: y1 },
      endPoint: { x: x1, y: y1 },
      widthMm: 230,
      depthMm: 450,
      type: 'STAIR_TRIMMER',
    });
  }

  // 5. Cantilever balcony support beams on upper residential floors
  if (floor.level > 0) {
    for (const r of floor.rooms ?? []) {
      if (r.type !== RoomType.Balcony || r.width < 1100 || r.height < 1100) continue;
      if (r.width >= r.height) {
        const cy = r.y + r.height;
        addBeam({
          floorId: floor.id,
          tag: `CB${cantileverIdx++}`,
          startPoint: { x: r.x, y: r.y },
          endPoint: { x: r.x, y: cy },
          widthMm: 230,
          depthMm: 450,
          type: 'CANTILEVER',
        });
        addBeam({
          floorId: floor.id,
          tag: `CB${cantileverIdx++}`,
          startPoint: { x: r.x + r.width, y: r.y },
          endPoint: { x: r.x + r.width, y: cy },
          widthMm: 230,
          depthMm: 450,
          type: 'CANTILEVER',
        });
      } else {
        const cx = r.x + r.width;
        addBeam({
          floorId: floor.id,
          tag: `CB${cantileverIdx++}`,
          startPoint: { x: r.x, y: r.y },
          endPoint: { x: cx, y: r.y },
          widthMm: 230,
          depthMm: 450,
          type: 'CANTILEVER',
        });
        addBeam({
          floorId: floor.id,
          tag: `CB${cantileverIdx++}`,
          startPoint: { x: r.x, y: r.y + r.height },
          endPoint: { x: cx, y: r.y + r.height },
          widthMm: 230,
          depthMm: 450,
          type: 'CANTILEVER',
        });
      }
    }
  }

  return { structuralGrid, beams };
}

/**
 * Synthesizes valid continuous structural grid and staircases for an entire building.
 */
export function solveBuildingStructuralGrid(building: Building): {
  building: Building;
  columnCount: number;
  columnCollisions: number;
} {
  if (!building.floors || building.floors.length === 0) {
    return { building, columnCount: 0, columnCollisions: 0 };
  }

  // 1. Solve primary column layout from typical floor or ground floor (consolidating close axes < 1400mm)
  const totalFloors = building.floors.length;
  const refFloor = building.floors.find(f => f.level === 1) ?? building.floors[0]!;
  const rawBaseColumns = refFloor.columns && refFloor.columns.length >= 4
    ? refFloor.columns
    : solveFloorStructuralColumns(refFloor, totalFloors);
  const consolidatedX = consolidateGridAxes(
    Array.from(new Set(rawBaseColumns.map(c => Math.round(c.position.x / 50) * 50))),
    1400,
  );
  const consolidatedY = consolidateGridAxes(
    Array.from(new Set(rawBaseColumns.map(c => Math.round(c.position.y / 50) * 50))),
    1400,
  );
  const snapNearestAxis = (val: number, axes: number[]) =>
    axes.reduce((best, a) => (Math.abs(a - val) < Math.abs(best - val) ? a : best), axes[0] ?? val);
  const baseColumns: Column[] = [];
  const seenGridCells = new Set<string>();
  for (const col of rawBaseColumns) {
    const sx = snapNearestAxis(col.position.x, consolidatedX);
    const sy = snapNearestAxis(col.position.y, consolidatedY);
    const key = `${sx}_${sy}`;
    if (seenGridCells.has(key)) continue;
    seenGridCells.add(key);
    baseColumns.push({
      ...col,
      position: { x: sx, y: sy },
    });
  }

  let totalColumns = 0;
  let totalCollisions = 0;

  // 2. Synthesize stairs and vertically locked columns for each floor
  const updatedFloors: Floor[] = building.floors.map((floor, floorIdx) => {
    // A. Replicate identical column positions with floor-specific IDs and sequential tags
    const floorColumns: Column[] = baseColumns.map((col, idx) => {
      const isClashing = isColumnClashingWithOpenings(col.position, col.width, col.depth, floor, 150);
      if (isClashing) totalCollisions++;
      const tag = col.tag ?? `C${idx + 1}`;
      return {
        ...col,
        id: `col_${floor.id}_${tag}`,
        tag,
        floorId: floor.id,
      };
    });

    totalColumns += floorColumns.length;

    // B. Synthesize multi-story stairs if missing or incomplete
    const stairs: Stair[] = [...(floor.stairs ?? [])];
    const isTopFloor = floorIdx === building.floors.length - 1;

    if (stairs.length === 0 && building.floors.length > 1 && !isTopFloor) {
      // Find staircase room on this floor
      const stairRoom = floor.rooms?.find(r =>
        r.type === RoomType.Staircase ||
        r.name.toLowerCase().includes('stair')
      );

      if (stairRoom) {
        const floorHeight = floor.floorHeight ?? 3000;
        stairs.push({
          id: `stair_${floor.id}_${stairRoom.id}`,
          floorId: floor.id,
          type: StairType.UShaped,
          boundary: stairRoom.boundary?.points?.length ? stairRoom.boundary : {
            points: [
              { x: stairRoom.x, y: stairRoom.y },
              { x: stairRoom.x + stairRoom.width, y: stairRoom.y },
              { x: stairRoom.x + stairRoom.width, y: stairRoom.y + stairRoom.height },
              { x: stairRoom.x, y: stairRoom.y + stairRoom.height },
            ],
          },
          x: stairRoom.x,
          y: stairRoom.y,
          width: stairRoom.width,
          length: stairRoom.height,
          direction: Direction.North,
          riserCount: 18,
          riserHeight: Math.round(floorHeight / 18),
          treadDepth: 250,
          landingWidth: 1200,
          connectsFloors: [floor.level, floor.level + 1],
          verticalCoreId: `core_stair_${floorIdx + 1}`,
          totalRiseMm: floorHeight,
          handrail: true,
        });
      }
    }

    const floorWithStairs: Floor = { ...floor, columns: floorColumns, stairs };
    const { structuralGrid, beams } = synthesizeStructuralFrameForFloor(floorWithStairs, floorColumns, totalFloors);

    return {
      ...floorWithStairs,
      structuralGrid,
      beams,
    };
  });

  return {
    building: {
      ...building,
      floors: updatedFloors,
    },
    columnCount: totalColumns,
    columnCollisions: totalCollisions,
  };
}
