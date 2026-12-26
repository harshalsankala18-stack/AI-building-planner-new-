import type {
  CanonicalStaircase,
  Polygon,
  Point,
  Floor,
  Room,
  Wall,
} from "@ai-floor-planner/core";
export interface ArchitecturalSolid {
  readonly sourceId: string;
  readonly kind: "stair-tread" | "stair-landing" | "mumty-cover";
  readonly boundary: Polygon;
  readonly bottom: number;
  readonly top: number;
}
/** Shared source-polygon stair projection, local Z in mm. No guessed flight bounding boxes. */
export function canonicalStairSolids(
  s: CanonicalStaircase,
  rise: number,
  thickness = 150,
): ArchitecturalSolid[] {
  const counts = s.flightRiserCounts ?? [
    Math.ceil(s.riserCount / 2),
    Math.floor(s.riserCount / 2),
  ];
  if (
    !Number.isFinite(rise) ||
    rise <= 0 ||
    !counts.every((n) => Number.isInteger(n) && n >= 2) ||
    counts[0] + counts[1] !== s.riserCount
  )
    throw new Error(`Invalid stair rise/counts: ${s.id}`);
  const solids: ArchitecturalSolid[] = [];
  if (s.floorLanding)
    solids.push({
      sourceId: s.id,
      kind: "stair-landing",
      boundary: s.floorLanding,
      bottom: -thickness,
      top: 0,
    });
  const step = rise / s.riserCount;
  solids.push({
    sourceId: s.id,
    kind: "stair-landing",
    boundary: s.midLanding,
    bottom: counts[0] * step - thickness,
    top: counts[0] * step,
  });
  const segDist = (pt: Point, u: Point, v: Point): number => {
    const dx = v.x - u.x,
      dy = v.y - u.y,
      len2 = dx * dx + dy * dy;
    const t =
      len2 > 0
        ? Math.max(
            0,
            Math.min(1, ((pt.x - u.x) * dx + (pt.y - u.y) * dy) / len2),
          )
        : 0;
    return Math.hypot(pt.x - (u.x + t * dx), pt.y - (u.y + t * dy));
  };
  for (const [flight, n, base, up] of [
    [s.flight1, counts[0], 0, true],
    [s.flight2, counts[1], counts[0], false],
  ] as const) {
    if (flight.points.length !== 4)
      throw new Error(`Unsupported flight polygon: ${s.id}`);
    const p = flight.points;
    let edge = 0,
      best = Infinity;
    for (let j = 0; j < 4; j++) {
      const a = p[j]!,
        b = p[(j + 1) % 4]!,
        mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        d = Math.min(
          ...s.midLanding.points.map((m1, idx) =>
            segDist(
              mid,
              m1,
              s.midLanding.points[(idx + 1) % s.midLanding.points.length]!,
            ),
          ),
        );
      if (d < best) {
        best = d;
        edge = j;
      }
    }
    let a = p[(edge + 3) % 4]!,
      b = p[(edge + 2) % 4]!,
      c = p[edge]!,
      d = p[(edge + 1) % 4]!;
    if (!up) {
      [a, c] = [c, a];
      [b, d] = [d, b];
    }
    const lerp = (u: Point, v: Point, t: number): Point => ({
      x: u.x + (v.x - u.x) * t,
      y: u.y + (v.y - u.y) * t,
    });
    for (let k = 0; k < n - 1; k++) {
      const t = k / (n - 1),
        u = (k + 1) / (n - 1);
      solids.push({
        sourceId: s.id,
        kind: "stair-tread",
        boundary: {
          points: [lerp(a, c, t), lerp(b, d, t), lerp(b, d, u), lerp(a, c, u)],
        },
        bottom: (base + k) * step - thickness,
        top: (base + k + 1) * step,
      });
    }
  }
  return solids;
}
export function mumtyCoverSolids(f: Floor): ArchitecturalSolid[] {
  if (f.floorUse !== "ROOF") return [];
  return f.rooms
    .filter((r) => {
      if (r.openToSky === true) return false;
      return (
        r.architecturalRole === "STAIR_MUMTY" ||
        r.architecturalRole === "ROOF_EQUIPMENT_ZONE" ||
        r.architecturalRole === "SERVICE_SHAFT"
      );
    })
    .map((r) => ({
      sourceId: r.id,
      kind: "mumty-cover",
      boundary: r.boundary,
      bottom: f.floorHeight - (f.slabThicknessMm ?? 150),
      top: f.floorHeight,
    }));
}

/** New architectural proposal from a rectangular enclosure and an actual access host.
 * 1200mm flight and 175mm riser targets are design inputs, never a compliance result. */
export function proposeArchitecturalStair(
  room: Room,
  host: Wall,
  rise: number,
  id: string,
  targetFlightWidth = 1200,
  targetRiser = 175,
  accessCenter?: Point,
): CanonicalStaircase {
  const points = room.boundary.points;
  const x = Math.min(...points.map((p) => p.x)),
    y = Math.min(...points.map((p) => p.y));
  const w = Math.max(...points.map((p) => p.x)) - x,
    h = Math.max(...points.map((p) => p.y)) - y;
  const inset = host.thickness / 2;
  let width: number, depth: number, point: (u:number,v:number)=>Point;
  if (points.length === 4 && points.every(p =>
    Math.min(Math.abs(p.x-x),Math.abs(p.x-x-w)) < 1e-6 && Math.min(Math.abs(p.y-y),Math.abs(p.y-y-h)) < 1e-6)) {
    const horizontal = Math.abs(host.startPoint.y - host.endPoint.y) < 0.001;
    width = (horizontal ? w : h) - 2*inset;
    depth = (horizontal ? h : w) - 2*inset;
    const far = horizontal ? Math.abs(host.startPoint.y-y-h)<1 : Math.abs(host.startPoint.x-x-w)<1;
    point = (u,v) => horizontal
      ? {x:x+inset+u,y:far?y+h-inset-v:y+inset+v}
      : {x:far?x+w-inset-v:x+inset+v,y:y+inset+u};
  } else {
    const i=points.findIndex((p,i)=>{
      const q=points[(i+1)%points.length]!;
      const len=Math.hypot(q.x-p.x,q.y-p.y);
      return len>1 && [host.startPoint,host.endPoint].every(a=>
        Math.abs((a.x-p.x)*(q.y-p.y)-(a.y-p.y)*(q.x-p.x))/len<1);
    });
    if(points.length!==4 || i<0)throw new Error(`Unsupported stair enclosure: ${room.id}`);
    const a=points[i]!, b=points[(i+1)%4]!, c=points[(i+2)%4]!, d=points[(i+3)%4]!;
    const along=Math.hypot(b.x-a.x,b.y-a.y), inward=Math.hypot(d.x-a.x,d.y-a.y);
    const ux=(b.x-a.x)/along, uy=(b.y-a.y)/along, vx=(d.x-a.x)/inward,vy=(d.y-a.y)/inward;
    if(Math.abs(ux*vx+uy*vy)>1e-5 || Math.hypot(c.x-b.x-d.x+a.x,c.y-b.y-d.y+a.y)>1)
      throw new Error(`Unsupported stair enclosure: ${room.id}`);
    width=along-2*inset; depth=inward-2*inset;
    point=(u,v)=>({x:a.x+ux*(u+inset)+vx*(v+inset),y:a.y+uy*(u+inset)+vy*(v+inset)});
  }
  const poly = (u: number, v: number, a: number, b: number): Polygon => ({
    points: [
      point(u, v),
      point(u + a, v),
      point(u + a, v + b),
      point(u, v + b),
    ],
  });
  const riserCount = 2 * Math.ceil(rise / (2 * targetRiser)),
    count = riserCount / 2;
  const endFlightWidth = Math.min(
    width / 2,
    Math.max(targetFlightWidth, Math.floor((width - 200) / 2)),
  );
  const endNominalLanding = endFlightWidth;
  const endLanding =
    depth - 2 * endNominalLanding >= (count - 1) * 250
      ? endNominalLanding
      : depth - 2 * Math.min(targetFlightWidth, endFlightWidth) >= (count - 1) * 200
        ? Math.min(targetFlightWidth, endFlightWidth)
        : Math.max(600, Math.floor(depth * 0.23));
  const endRun = depth - 2 * endLanding;
  const endTread = count >= 2 ? endRun / (count - 1) : 0;

  // When a lobby door sits on the LONG side of a rectangular stair shaft, the
  // two flights should still run along the shaft's LONG axis (side-entry
  // dog-leg) rather than crushing treads and landings across the short span.
  const sideFlightWidth = Math.min(
    depth / 2,
    Math.max(targetFlightWidth, Math.floor((depth - 200) / 2)),
  );
  const sideLanding = sideFlightWidth;
  const sideRun = width - 2 * sideLanding;
  const sideTread = count >= 2 ? sideRun / (count - 1) : 0;
  const useSideEntry =
    width > depth * 1.15 &&
    endTread < 250 &&
    sideFlightWidth >= Math.min(targetFlightWidth, 1200) &&
    sideTread >= 250 &&
    sideRun > 0;

  const flightWidth = useSideEntry ? sideFlightWidth : endFlightWidth;
  const landing = useSideEntry ? sideLanding : endLanding;
  const run = useSideEntry ? sideRun : endRun;
  if (!(run > 0 && count >= 2 && flightWidth > 0))
    throw new Error(`Stair flights and landings do not fit: ${room.id}`);
  const center = accessCenter ?? {
    x: (host.startPoint.x + host.endPoint.x) / 2,
    y: (host.startPoint.y + host.endPoint.y) / 2,
  };
  const len = Math.hypot(
      host.endPoint.x - host.startPoint.x,
      host.endPoint.y - host.startPoint.y,
    ),
    ux = (host.endPoint.x - host.startPoint.x) / len,
    uy = (host.endPoint.y - host.startPoint.y) / len;
  return {
    id,
    floorId: room.floorId,
    polygon: room.boundary,
    flight1: useSideEntry
      ? poly(landing, 0, run, flightWidth)
      : poly(0, landing, flightWidth, run),
    flight2: useSideEntry
      ? poly(landing, depth - flightWidth, run, flightWidth)
      : poly(width - flightWidth, landing, flightWidth, run),
    midLanding: useSideEntry
      ? poly(width - landing, 0, landing, depth)
      : poly(0, depth - landing, width, landing),
    floorLanding: useSideEntry
      ? poly(0, -inset, landing, depth + inset)
      : poly(0, -inset, width, landing + inset),
    riserCount,
    flightRiserCounts: [count, count],
    treadWidthMm: run / (count - 1),
    clearWidthMm: flightWidth,
    accessEdge: {
      type: "OPEN_PASSAGE",
      startPoint: { x: center.x - ux * 600, y: center.y - uy * 600 },
      endPoint: { x: center.x + ux * 600, y: center.y + uy * 600 },
    },
  };
}
/** Same canonical holes for interactive and export 3D consumers. */
export function architecturalSlabCutouts(f: Floor): Polygon[] {
  const polygons = [
    ...(f.voidBoundaries ?? []),
    ...f.rooms
      .filter(
        (r) =>
          r.openToSky ||
          [
            "LIFT_SHAFT",
            "SERVICE_SHAFT",
            "OPEN_TO_SKY_VOID",
            "STAIR_ENCLOSURE",
            "PROTECTED_STAIR_ENCLOSURE",
            "STAIR_MUMTY",
          ].includes(r.architecturalRole ?? ""),
      )
      .map((r) => r.boundary),
  ];
  return [
    ...new Map(
      polygons.map((p) => [
        p.points
          .map((q) => `${q.x},${q.y}`)
          .sort()
          .join(";"),
        p,
      ]),
    ).values(),
  ];
}
