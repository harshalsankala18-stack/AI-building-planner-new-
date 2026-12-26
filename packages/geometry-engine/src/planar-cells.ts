import { TOLERANCES, type Point, type Polygon } from "@ai-floor-planner/core";
import { isValidPolygon } from "./polygon";

export interface PlanarCell {
  readonly point: Point;
  readonly area: number;
}

interface CrossingEdge {
  readonly lo: Point;
  readonly hi: Point;
  readonly slope: number;
  readonly polygon: number;
}

// A split wall can contribute a 1 mm strip even on a skewed plate.
// The general intersection test treats parallel sides within the drawing
// tolerance as coincident. Prove a rectangle from its ordered corners
// instead, so its full area participates in the disjoint integration.
function exactRectangle({ points }: Polygon): boolean {
  if (points.length !== 4) return false;
  const a = points[0]!, b = points[1]!, c = points[2]!, d = points[3]!;
  const area = Math.abs((c.x - a.x) * (c.y - a.y));
  if (!Number.isFinite(area) || area <= TOLERANCES.AREA) return false;
  return (a.x === b.x && b.y === c.y && c.x === d.x && d.y === a.y)
    || (a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x);
}

/** Integrate a straight-edge arrangement one vertical slab at a time. Polygon
 * membership toggles when a ray crosses a boundary. This avoids an independent
 * all-rooms/all-walls point-in-polygon search for every cell in a floor. */
export function visitPlanarCells(
  polygons: readonly Polygon[],
  visit: (x: number, y: number, area: number, inside: ReadonlySet<number>, left: number, right: number, bottom: number, top: number) => void,
  orthogonal = false,
): boolean {
  const events = new Set<number>();
  const edges: CrossingEdge[] = [];
  for (const [index, polygon] of polygons.entries()) {
    if (!orthogonal && (polygon.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))
      || (!exactRectangle(polygon) && !isValidPolygon(polygon)))) return false;
    polygon.points.forEach((a,i) => {
      const b = polygon.points[(i+1)%polygon.points.length]!;
      events.add(a.x);
      if (a.x === b.x) return;
      const [lo,hi] = a.x < b.x ? [a,b] : [b,a];
      edges.push({lo,hi,polygon:index,slope:(hi.y-lo.y)/(hi.x-lo.x)});
    });
  }
  edges.sort((a,b) => a.lo.x-b.lo.x);
  const yAt = (e: CrossingEdge, x: number) => e.lo.y+(x-e.lo.x)*e.slope;
  if (!orthogonal) {
    let comparisons = 0;
    for (const [i,a] of edges.entries()) {
      for (let j=i+1;j<edges.length;j++) {
        const b=edges[j]!;
        if (b.lo.x >= a.hi.x) break;
        if (++comparisons > 4000000) return false;
        // Both segments are active from b.lo.x to the earlier right endpoint.
        const width = Math.min(a.hi.x,b.hi.x)-b.lo.x;
        const offset = (b.lo.y-yAt(a,b.lo.x))/(a.slope-b.slope);
        if (offset > 0 && offset < width) events.add(b.lo.x+offset);
      }
    }
    if (events.size>20000) return false;
  }
  const xs=[...events].sort((a,b)=>a-b);
  let cursor=0, active: CrossingEdge[]=[];
  for (let i=1;i<xs.length;i++) {
    const left=xs[i-1]!, right=xs[i]!, mid=left+(right-left)/2;
    active=active.filter(e=>e.hi.x>left);
    while (cursor<edges.length && edges[cursor]!.lo.x<=left) {
      active.push(edges[cursor++]!);
    }
    const crossing=active.map(e=>({polygon:e.polygon,y:yAt(e,mid)})).sort((a,b)=>a.y-b.y);
    const inside=new Set<number>();
    for (let j=0;j+1<crossing.length;j++) {
      const edge=crossing[j]!;
      if (inside.has(edge.polygon)) inside.delete(edge.polygon);
      else inside.add(edge.polygon);
      const height=crossing[j+1]!.y-edge.y;
      if (height>0) visit(mid,edge.y+height/2,(right-left)*height,inside,left,right,edge.y,crossing[j+1]!.y);
    }
  }
  return true;
}

export function partitionPlanarCells(polygons: readonly Polygon[]): {supported:boolean;cells:PlanarCell[]} {
  const cells:PlanarCell[]=[];
  const supported=visitPlanarCells(polygons,(x,y,area)=>{
    if (cells.length<=200000) cells.push({point:{x,y},area});
  });
  return supported && cells.length<=200000 ? {supported,cells} : {supported:false,cells:[]};
}
