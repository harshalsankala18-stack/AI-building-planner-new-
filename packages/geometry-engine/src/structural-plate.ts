import type { Floor, Point } from '@ai-floor-planner/core';
import { occupiedFloorPlate, clipPlateSegment, plateContains } from './occupied-floor-plate';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';

export type Plate = MultiPolygon;
// Snap repeated overlay operands to one micron to preserve common vertices.
const snap = (v: number) => Math.round(v * 1000) / 1000;
const ring = (points: readonly Point[]): Ring => points.map(p => [snap(p.x), snap(p.y)]);
const snapPlate = (plate: Plate): Plate => plate.map(p => p.map(r => r.map(([x,y]) => [snap(x),snap(y)])));

// Service plans describe equipment and parking bays. Their occupied extent is
// the deck supported by the residential plate, bounded by that level's outline.
export function structuralPlates(floors: readonly Floor[], fallback: readonly Point[]) {
  const residential = floors.find(f => f.floorUse === 'RESIDENTIAL' && f.apartmentUnits?.length);
  const reference = residential && occupiedFloorPlate(residential);
  return floors.map(floor => {
    const outline = [ring(floor.boundary?.points?.length >= 3 ? floor.boundary.points : fallback)];
    const occupied = floor.floorUse === 'RESIDENTIAL' && floor.apartmentUnits?.length
      ? occupiedFloorPlate(floor) : reference ? clip.intersection(reference, outline) : clip.union(outline);
    const holes = [...(floor.voidBoundaries ?? []), ...(floor.rooms ?? []).filter(r =>
      r.type === 'ots' || r.spaceUse === 'VOID' || r.architecturalRole === 'OPEN_TO_SKY_VOID'
    ).map(r => r.boundary)].filter(p => p?.points?.length >= 3).map(p => [ring(p.points)]);
    const frame = holes.length ? clip.difference(snapPlate(occupied), ...holes) : occupied;
    const shafts = (floor.rooms ?? []).filter(r => ['staircase','lift','service_shaft'].includes(r.type) && r.boundary?.points.length >= 3)
      .map(r => [ring(r.boundary.points)]);
    return { frame, slab: shafts.length ? clip.difference(snapPlate(frame), ...shafts) : frame };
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
  return clip.intersection(plate, [[[x,y],[u,y],[u,v],[x,v],[x,y]]]);
}

export interface GridColumnPoint {
  x: number;
  y: number;
  widthMm: number;
  depthMm: number;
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
        widthMm: Math.max(230, Math.round(col.width || 300)),
        depthMm: Math.max(300, Math.round(col.depth || 450)),
      });
    }
  }

  // Consolidate X & Y gridlines strictly >= 1400 mm apart without ever poking mid-grid holes
  const rawX = Array.from(new Set(rawCols.map(c => Math.round(c.x / 50) * 50))).sort((a, b) => a - b);
  const rawY = Array.from(new Set(rawCols.map(c => Math.round(c.y / 50) * 50))).sort((a, b) => a - b);
  const snapAxis = (v: number, axes: number[]) =>
    axes.reduce((best, a) => (Math.abs(a - v) < Math.abs(best - v) ? a : best), axes[0] ?? v);

  let clustered: GridColumnPoint[] = [];
  for (const spacingTol of [1400, 1750, 2100, 2500, 3000, 3500]) {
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
  const maxColsPerLevel = Math.max(4, Math.floor(680 / (sortedFloors.length + 1)));
  const plates = structuralPlates(sortedFloors, firstBoundary);
  const grid = extractColumnGrid(sortedFloors, boundsMm, maxColsPerLevel);
  // Carry continuous supports to the foundation. Recessed floors cannot
  // receive columns suspended over a void on a preceding level.
  const cols = grid.filter(c => supportsColumn(plates[0]!.frame, c));
  if (sortedFloors.some(f=>f.buildingShape && f.buildingShape !== 'rectangular')) clearGridOpenings(cols,sortedFloors,plates);
  const topStorey = cols.map(c => {
    const firstVoid = plates.findIndex(p => !supportsColumn(p.frame, c));
    return firstVoid < 0 ? plates.length : firstVoid;
  });
  const activeColumns = plates.map((_, story) => topStorey.map(top => top > story));
  return { cols, plates, topStorey, activeColumns };
}
