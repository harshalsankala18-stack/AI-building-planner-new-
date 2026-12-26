import {
  RoomType,
  type BalconyGeometry,
  type Floor,
  type Point,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import polygonClipping from 'polygon-clipping';
import {
  polygonArea,
  polygonSignedArea,
  isValidPolygon,
  containsPolygon,
  polygonBoundingBox,
} from '@ai-floor-planner/geometry-engine';

type Arc = NonNullable<Room['balconyCurve']>['arcs'][number];
function threePointArc(start: Point, mid: Point, end: Point): Arc {
  const x = mid.x - start.x,
    y = mid.y - start.y,
    u = end.x - start.x,
    v = end.y - start.y;
  const den = 2 * (x * v - y * u);
  const cx = ((x * x + y * y) * v - (u * u + v * v) * y) / den;
  const cy = (x * (u * u + v * v) - u * (x * x + y * y)) / den;
  return {
    start,
    mid,
    end,
    center: { x: start.x + cx, y: start.y + cy },
    radius: Math.hypot(cx, cy),
  };
}
function arcPoints(arc: Arc) {
  const angle = (p: Point) =>
    Math.atan2(p.y - arc.center.y, p.x - arc.center.x);
  const tau = 2 * Math.PI,
    start = angle(arc.start),
    pos = (a: number) => (a - start + tau) % tau;
  const sweep =
    pos(angle(arc.mid)) <= pos(angle(arc.end))
      ? pos(angle(arc.end))
      : pos(angle(arc.end)) - tau;
  const count = Math.max(4, Math.ceil((Math.abs(sweep) * arc.radius) / 250));
  return Array.from({ length: count + 1 }, (_, i) => {
    if (i === 0) return arc.start;
    if (i === count) return arc.end;
    return {
      x: Math.round(arc.center.x + arc.radius * Math.cos(start + (sweep * i) / count)),
      y: Math.round(arc.center.y + arc.radius * Math.sin(start + (sweep * i) / count)),
    };
  });
}
export function curveBalconies(
  floor: Floor,
  geometry?: BalconyGeometry,
  permissibleEnvelope?: { x: number; y: number; w: number; h: number },
): Floor {
  if (!geometry || geometry === 'straight') return floor;
  const toRing = (pts: readonly Point[]): [number, number][] => {
    const ring: [number, number][] = pts.map((p) => [p.x, p.y]);
    if (ring.length && (ring[0]![0] !== ring[ring.length - 1]![0] || ring[0]![1] !== ring[ring.length - 1]![1])) {
      ring.push([ring[0]![0], ring[0]![1]]);
    }
    return ring;
  };
  const unionInto = (base: { points: readonly Point[] }, lobes: { points: readonly Point[] }[]): { points: readonly Point[] } => {
    if (!lobes.length) return base;
    try {
      const merged = polygonClipping.union([toRing(base.points)], ...lobes.map((l) => [toRing(l.points)]));
      if (merged.length === 1 && merged[0]![0]!.length >= 4) {
        const next = { points: merged[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
        if (isValidPolygon(next)) return next;
      }
    } catch {
      // fall through to original polygon if union fails
    }
    return base;
  };
  const isPerimeterRecess = (room: Room | undefined): boolean =>
    Boolean(room && room.architecturalRole === 'OPEN_TO_SKY_VOID' && room.tags?.includes('recess:perimeter'));
  const roomById = new Map(floor.rooms.map((rm) => [rm.id, rm]));
  const changed = new Map<string, Wall[]>();
  const addedLobes: { unitId?: string; poly: { points: Point[] } }[] = [];
  const recessCuts = new Map<string, { points: Point[] }[]>();
  const openings = new Set(
    [...floor.doors, ...floor.windows].map((o) => o.wallId),
  );
  const insideEnvelope = (pts: readonly Point[]) => {
    if (!permissibleEnvelope) return true;
    const { x, y, w, h } = permissibleEnvelope;
    return pts.every(
      (p) => p.x >= x - 0.5 && p.x <= x + w + 0.5 && p.y >= y - 0.5 && p.y <= y + h + 0.5,
    );
  };
  const rooms = floor.rooms.map((r) => {
    if (r.type !== RoomType.Balcony) return r;
    const points = r.boundary.points;
    const choices = points
      .flatMap((a, i) => {
        const b = points[(i + 1) % points.length]!,
          len = Math.hypot(b.x - a.x, b.y - a.y);
        const coincides = (p: Point, q: Point) =>
          Math.hypot(p.x - q.x, p.y - q.y) < 1;
        const wall = floor.walls.find(
          (w) =>
            !openings.has(w.id) &&
            ((w.roomIds.length === 1 && w.roomIds[0] === r.id) ||
              (w.roomIds.length === 2 &&
                w.roomIds.includes(r.id) &&
                w.roomIds.some((id) => id !== r.id && isPerimeterRecess(roomById.get(id))))) &&
            ((coincides(a, w.startPoint) && coincides(b, w.endPoint)) ||
              (coincides(b, w.startPoint) && coincides(a, w.endPoint))),
        );
        const recessRoomId = wall?.roomIds.find((id) => id !== r.id && isPerimeterRecess(roomById.get(id)));
        return wall && len >= 1500 ? [{ a, b, i, len, wall, recessRoomId }] : [];
      })
      .sort((a, b) => b.len - a.len);
    const edge = choices[0];
    if (!edge) {
      // A serpentine balcony can have its only exterior edge occupied by its
      // access door. Preserve the requested geometry intent until the CAD
      // editor can split that hosted opening and redraw the parapet safely.
      return { ...r, balconyCurve: { geometry, arcBulgeMm: 0, arcs: [] } };
    }
    const { a, b, i, len, wall, recessRoomId } = edge,
      ux = (b.x - a.x) / len,
      uy = (b.y - a.y) / len;
    const sign = polygonSignedArea(r.boundary) > 0 ? 1 : -1;
    // Project the convex arc OUTWARD into reserved exterior space so usable
    // balcony depth is preserved (>= nominal depth at every point along the edge).
    const requestedBulge = 600;
    const maxAllowedBulge = permissibleEnvelope
      ? (() => {
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const nx = sign * uy;
          const ny = -sign * ux;
          const { x, y, w, h } = permissibleEnvelope;
          let maxN = requestedBulge;
          if (nx > 1e-6) maxN = Math.min(maxN, (x + w - mid.x) / nx);
          else if (nx < -1e-6) maxN = Math.min(maxN, (mid.x - x) / -nx);
          if (ny > 1e-6) maxN = Math.min(maxN, (y + h - mid.y) / ny);
          else if (ny < -1e-6) maxN = Math.min(maxN, (mid.y - y) / -ny);
          return Math.max(0, Math.floor(maxN));
        })()
      : requestedBulge;
    const bulge = Math.min(requestedBulge, maxAllowedBulge);
    if (bulge < 150) {
      // Reject outward curve cleanly when the permissible envelope leaves no
      // space to project without eating into usable balcony depth.
      return { ...r, balconyCurve: { geometry, arcBulgeMm: 0, arcs: [] } };
    }
    const at = (t: number, n: number) => ({
      x: a.x + (b.x - a.x) * t + sign * uy * n,
      y: a.y + (b.y - a.y) * t - sign * ux * n,
    });
    const arcs: Arc[] = [];
    if (geometry === 'curved_arc')
      arcs.push(threePointArc(a, at(0.5, bulge), b));
    else {
      const profile = (t: number) =>
        at(t, (bulge * (1 - Math.cos(2 * Math.PI * t))) / 2);
      for (let n = 0; n < 4; n++)
        arcs.push(
          threePointArc(
            profile(n / 4),
            profile((n + 0.5) / 4),
            profile((n + 1) / 4),
          ),
        );
    }
    const chain = arcs.flatMap((arc) => arcPoints(arc).slice(0, -1)).concat(b);
    const boundary = {
      points: [
        ...points.slice(0, i),
        ...chain.slice(0, -1),
        ...points.slice(i + 1),
      ],
    };
    const otherRooms = floor.rooms.filter(
      (other) => other.id !== r.id && other.type !== RoomType.OTS && !isPerimeterRecess(other),
    );
    const lobe = { points: chain };
    const lobeBox = polygonBoundingBox(lobe);
    const overlapsOther = otherRooms.some((other) => {
      const oBox = polygonBoundingBox(other.boundary);
      return !(
        lobeBox.x + lobeBox.width <= oBox.x + 1 ||
        oBox.x + oBox.width <= lobeBox.x + 1 ||
        lobeBox.y + lobeBox.height <= oBox.y + 1 ||
        oBox.y + oBox.height <= lobeBox.y + 1
      );
    });
    const recessRoom = recessRoomId ? roomById.get(recessRoomId) : undefined;
    const recessAfterCutOk = (() => {
      if (!recessRoom) return true;
      try {
        const diff = polygonClipping.difference([[toRing(recessRoom.boundary.points)]], [[toRing(lobe.points)]]);
        if (diff.length !== 1 || diff[0]!.length !== 1 || diff[0]![0]!.length < 4) return false;
        const poly = { points: diff[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
        return isValidPolygon(poly) && polygonArea(poly) > 1000;
      } catch {
        return false;
      }
    })();
    const ownerUnit = r.unitId && floor.apartmentUnits?.find((u) => u.id === r.unitId);
    const mergedUnit = ownerUnit ? unionInto(ownerUnit.boundary, [lobe]) : undefined;
    const ownerAbsorbedLobe =
      !ownerUnit ||
      (mergedUnit !== ownerUnit.boundary &&
        polygonArea(mergedUnit!) > polygonArea(ownerUnit.boundary) + 1);
    if (
      !isValidPolygon(boundary) ||
      !isValidPolygon(lobe) ||
      polygonArea(lobe) <= 1 ||
      !insideEnvelope(chain) ||
      overlapsOther ||
      !recessAfterCutOk ||
      !ownerAbsorbedLobe ||
      !containsPolygon(boundary, r.boundary)
    )
      return { ...r, balconyCurve: { geometry, arcBulgeMm: 0, arcs: [] } };
    addedLobes.push({ unitId: r.unitId, poly: lobe });
    if (recessRoomId) {
      const cuts = recessCuts.get(recessRoomId) ?? [];
      cuts.push(lobe);
      recessCuts.set(recessRoomId, cuts);
    }
    const arcGroupId = r.id + '-balcony-rail';
    changed.set(
      wall.id,
      chain
        .slice(1)
        .map((end, j) => ({
          ...wall,
          startPoint: chain[j]!,
          endPoint: end,
          id: arcGroupId + '-' + j,
          wallCurve: 'arc_chord',
          arcGroupId,
          boundaryRole: 'PARAPET',
          wallUse: 'BALCONY',
          heightMm: 1100,
        })),
    );
    return {
      ...r,
      boundary,
      ...polygonBoundingBox(boundary),
      area: polygonArea(boundary),
      balconyCurve: { geometry, arcBulgeMm: bulge, arcs },
    };
  });
  // Trim any perimeter-recess void room that yielded space to an outward curved
  // balcony lobe so ROOM_OVERLAP stays strictly 0.000 mm².
  const finalRooms = recessCuts.size
    ? rooms.map((rm) => {
        const cuts = recessCuts.get(rm.id);
        if (!cuts?.length) return rm;
        try {
          const diff = polygonClipping.difference([[toRing(rm.boundary.points)]], ...cuts.map((c) => [[toRing(c.points)]]));
          if (diff.length === 1 && diff[0]!.length === 1 && diff[0]![0]!.length >= 4) {
            const nextPoly = { points: diff[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
            if (isValidPolygon(nextPoly)) {
              return { ...rm, boundary: nextPoly, ...polygonBoundingBox(nextPoly), area: polygonArea(nextPoly) };
            }
          }
        } catch {
          // leave recess intact if clipping rejects
        }
        return rm;
      })
    : rooms;
  // Expand the floor boundary and owning apartment unit boundaries so outward
  // curved balcony slabs remain strictly inside their parent floor & unit polygons.
  const nextBoundary = addedLobes.length
    ? unionInto(floor.boundary, addedLobes.map((l) => l.poly))
    : floor.boundary;
  const nextUnits = addedLobes.length && floor.apartmentUnits
    ? floor.apartmentUnits.map((unit) => {
        const unitLobes = addedLobes.filter((l) => l.unitId === unit.id).map((l) => l.poly);
        return unitLobes.length ? { ...unit, boundary: unionInto(unit.boundary, unitLobes) } : unit;
      })
    : floor.apartmentUnits;
  return {
    ...floor,
    boundary: nextBoundary,
    ...(nextUnits ? { apartmentUnits: nextUnits } : {}),
    rooms: finalRooms,
    walls: floor.walls.flatMap((w) => changed.get(w.id) ?? [w]),
  };
}
