import type { Floor, Point, Polygon, Room } from '@ai-floor-planner/core';
import clip, { type MultiPolygon, type Ring } from 'polygon-clipping';

export function isOpenVoid(room: Room): boolean {
  return (
    room.type === 'ots' ||
    (room.openToSky === true && room.type !== 'balcony' && room.type !== 'terrace') ||
    room.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    room.spaceUse === 'VOID' ||
    room.tags?.includes('recess:perimeter') ||
    /courtyard|setback.recess/i.test(room.type)
  );
}
const ring = (p: Polygon): Ring => p.points.map(({x,y})=>[x,y]);

/** Register the same vertex on both sides of a T-junction. Independently
 * intersected diagonal polygons can otherwise differ by floating-point noise. */
function alignWingRings(rings:Ring[]):Ring[] {
  const vertices=new Map<string,[number,number]>();
  const rounded=rings.map(r=>r.map(([x,y])=>{
    const point:[number,number]=[Math.round(x*100)/100,Math.round(y*100)/100];
    vertices.set(point.join(','),point);
    return point;
  }));
  const sorted=[...vertices.values()].sort((a,b)=>a[0]-b[0]);
  return rounded.map(r=>r.flatMap(([x,y],i)=>{
    const [x1,y1]=r[(i+1)%r.length]!;
    const dx=x1-x, dy=y1-y, len=Math.hypot(dx,dy);
    if(len<.001) return [];
    const minX=Math.min(x,x1)-.02, maxX=Math.max(x,x1)+.02;
    const joints:Array<{t:number;p:[number,number]}>=[];
    for(const p of sorted){
      if(p[0]<minX) continue;
      if(p[0]>maxX) break;
      const ax=p[0]-x, ay=p[1]-y, t=(ax*dx+ay*dy)/(len*len);
      if(t*len>.02 && (1-t)*len>.02 && Math.abs(ax*dy-ay*dx)/len<=.015) joints.push({t,p});
    }
    return [[x,y] as [number,number],...joints.sort((a,b)=>a.t-b.t).map(j=>j.p)];
  }));
}
export function occupiedFloorPlate(floor: Floor, support?: MultiPolygon): MultiPolygon {
  const rooms = floor.rooms.filter(
    (r) => !isOpenVoid(r) && r.boundary.points.length >= 3,
  );
  const cutouts=[...(floor.voidBoundaries??[]),...floor.rooms.filter(isOpenVoid).map(r=>r.boundary)].filter(p=>p.points.length>=3);
  const source=[floor.boundary,...rooms.map(r=>r.boundary),...cutouts].map(ring);
  const angular = ['triangle_wedge','y_shape_triwing','butterfly_pinwheel','s_shape_serpentine'].includes(floor.buildingShape??'');
  function combine(rings: Ring[]): MultiPolygon {
  const outline = rings[0]!.length>=3 ? [rings[0]!] : [];
  const cells = rings.slice(1,1+rooms.length).map(r=>[r]);
  const holes = rings.slice(1+rooms.length).map(r=>[r]);
  let plate: MultiPolygon = cells.length ? clip.union(cells[0]!,...cells.slice(1)) : [];
  if (outline.length) plate = !floor.rooms.length ? [outline] : clip.intersection(plate,outline);
  if (support) plate=clip.intersection(plate,support);
  return holes.length ? clip.difference(plate, ...holes) : plate;
  }
  const roundRings = (rings: Ring[], stepMm: number): Ring[] =>
    rings.map((r) => {
      const cleaned: Ring = [];
      for (const [x, y] of r) {
        const pt: [number, number] = [Math.round(x / stepMm) * stepMm, Math.round(y / stepMm) * stepMm];
        const prev = cleaned[cleaned.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) cleaned.push(pt);
      }
      return cleaned;
    });
  // Preserve exact canonical coordinates, including the outermost edge of an
  // angled slab. Snap coincident intersections only for ill-conditioned unions.
  try {
    return combine(angular ? source : source);
  } catch {
    for (const candidate of [alignWingRings(source), roundRings(source, 1), roundRings(source, 5)]) {
      try {
        return combine(candidate);
      } catch {
        // try coarser grid snap
      }
    }
    return source[0]!.length >= 3 ? [[source[0]!]] : [];
  }
}
export function plateContains(
  plate: MultiPolygon,
  x: number,
  y: number,
): boolean {
  function inside(points: Ring) {
    let hit = false;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1]!,
        [bx, by] = points[i]!;
      if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay))
        hit = !hit;
    }
    return hit;
  }
  return plate.some(
    ([outer, ...holes]) => outer && inside(outer) && !holes.some(inside),
  );
}
export function plateRings(plate: MultiPolygon): Point[][] {
  return plate.flatMap((poly) =>
    poly.map((r, index) => {
      const pts = r.slice(0, -1).map(([x,y]) => ({x,y}));
      const signed = pts.reduce((sum,p,i) => {
        const q=pts[(i+1)%pts.length]!;
        return sum+p.x*q.y-p.y*q.x;
      },0);
      return (index===0 ? signed<0 : signed>0) ? pts.reverse() : pts;
    }),
  );
}

/** Canonical wall endpoints snap independently to millimetres. Restore a wall
 * to its unsnapped perimeter line before clipping, including at angled corners.
 * Both endpoints must fit the same finite edge, so this cannot bridge a court. */
export function alignFacadeSegment(plate: MultiPolygon, startPoint: Point, endPoint: Point) {
  const tolerance = 1;
  let best = { startPoint, endPoint };
  let error = tolerance;
  for (const polygon of plate) for (const ring of polygon) for (let i=1; i<ring.length; i++) {
    const [x,y] = ring[i-1]!, [x1,y1] = ring[i]!;
    const length = Math.hypot(x1-x,y1-y);
    if (length < 1) continue;
    const ux=(x1-x)/length, uy=(y1-y)/length;
    const project = (p: Point) => {
      const t=Math.max(0,Math.min(length,(p.x-x)*ux+(p.y-y)*uy));
      return {x:x+t*ux,y:y+t*uy};
    };
    const a=project(startPoint), b=project(endPoint);
    const residual=Math.max(Math.hypot(a.x-startPoint.x,a.y-startPoint.y),Math.hypot(b.x-endPoint.x,b.y-endPoint.y));
    if (residual < error) { best={startPoint:a,endPoint:b}; error=residual; }
  }
  return best;
}

// Split a canonical centreline wherever it enters or leaves a wing. Sample both
// sides at 0.01 mm so coincident facade lines belong to the adjacent built space.
export function clipPlateSegment(
  plate: MultiPolygon,
  a: Point,
  b: Point,
): Array<{ startPoint: Point; endPoint: Point }> {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  if (!length) return [];
  const ts = new Set([0, 1]);
  const add = (t: number) => {
    if (t > 0 && t < 1) ts.add(t);
  };
  for (const polygon of plate)
    for (const ring of polygon)
      for (let i = 1; i < ring.length; i++) {
        const [x, y] = ring[i - 1]!,
          [xx, yy] = ring[i]!;
        const ex = xx - x,
          ey = yy - y,
          den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-7) {
          if (Math.abs((x - a.x) * dy - (y - a.y) * dx) < 1e-6) {
            add(((x - a.x) * dx + (y - a.y) * dy) / (length * length));
            add(((xx - a.x) * dx + (yy - a.y) * dy) / (length * length));
          }
        } else {
          const u = ((x - a.x) * dy - (y - a.y) * dx) / den;
          if (u >= 0 && u <= 1) add(((x - a.x) * ey - (y - a.y) * ex) / den);
        }
      }
  const sorted = [...ts].sort((x, y) => x - y),
    result = [];
  const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
  for (let i = 1; i < sorted.length; i++) {
    const lo = sorted[i - 1]!,
      hi = sorted[i]!,
      mid = at((lo + hi) / 2),
      nx = (dy / length) * 0.01,
      ny = (-dx / length) * 0.01;
    if (
      (hi - lo) * length > 0.001 &&
      (plateContains(plate, mid.x + nx, mid.y + ny) ||
        plateContains(plate, mid.x - nx, mid.y - ny))
    )
      result.push({ startPoint: at(lo), endPoint: at(hi) });
  }
  return result;
}
