import {
  feasibilityFootprint,
  validateAndNormalizeParcel,
  type BuildingShape,
  type NormalizedParcel,
  type Point,
  type Polygon,
} from '@ai-floor-planner/core';
import {
  polygonArea,
  polygonIntersectionArea,
  verifyPolygonInParcel,
} from '@ai-floor-planner/geometry-engine';

export interface TowerBrief {
  id: string;
  shape: BuildingShape;
  offsetXmm?: number;
  offsetYmm?: number;
  locked?: boolean;
  storeys: number;
  homesPerFloor: number;
  widthMm: number;
  depthMm: number;
}
export interface TowerStudy extends TowerBrief {
  origin: Point;
  rotationDeg: number;
  center: Point;
  footprint: Polygon;
  courts: Polygon[];
  entrance: Point;
}
export interface GroundLink {
  from: string;
  to: string;
  mode: 'pedestrian' | 'driveway';
  path: Point[];
  facadeAnchor: Point;
  arrival: Polygon[];
  widthMm: number;
  lengthMm: number;
  levelMm: 0;
  status: 'NOT_VERIFIED';
}
export interface SiteStudy {
  version: 1;
  pattern: string;
  towers: TowerStudy[];
  routes: GroundLink[];
  reasons: string[];
  homes: number;
  coverageM2: number;
  walkingMm: number;
  status: 'BLOCKED' | 'NOT_VERIFIED';
}
function rect(x: number, y: number, w: number, h: number): Polygon {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}
function strip(a: Point, b: Point, width: number) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    len = Math.hypot(dx, dy);
  if (!len) return undefined;
  const x = (-dy * width) / (2 * len),
    y = (dx * width) / (2 * len);
  return {
    points: [
      { x: a.x + x, y: a.y + y },
      { x: a.x - x, y: a.y - y },
      { x: b.x - x, y: b.y - y },
      { x: b.x + x, y: b.y + y },
    ],
  };
}
function reservations(t: TowerStudy) {
  const a = (t.rotationDeg * Math.PI) / 180;
  return {
    points: rect(0, 0, t.widthMm, t.depthMm).points.map((p) => ({
      x: t.origin.x + p.x * Math.cos(a) - p.y * Math.sin(a),
      y: t.origin.y + p.x * Math.sin(a) + p.y * Math.cos(a),
    })),
  };
}
function contact(a: Polygon, b: Polygon) {
  return polygonIntersectionArea(a, b) > 0.001;
}
// Sweep across the width of the last approach. The first exterior face is
// piecewise linear between projected footprint vertices. A step within the
// approach (e.g. a notch) needs a different arrival location.
function facadeArrival(start: Point, axis: Point, width: number, target: Polygon) {
  const normal = { x: -axis.y, y: axis.x };
  const project = (p: Point) => ({
    x: (p.x - start.x) * normal.x + (p.y - start.y) * normal.y,
    y: (p.x - start.x) * axis.x + (p.y - start.y) * axis.y,
  });
  const world = (x: number, y: number) => ({
    x: start.x + normal.x * x + axis.x * y,
    y: start.y + normal.y * x + axis.y * y,
  });
  const pts = target.points.map(project);
  const xs = [-width / 2, 0, width / 2, ...pts.map((p) => p.x).filter((x) => Math.abs(x) < width / 2)]
    .sort((a, b) => a - b)
    .filter((x, i, a) => !i || x - a[i - 1]! > 1e-6);
  const profile: Point[] = [];
  let center: Point | undefined;
  for (let i = 1; i < xs.length; i++) {
    const l = xs[i - 1]!,
      r = xs[i]!,
      mid = (l + r) / 2;
    let best = Infinity,
      left = 0,
      right = 0;
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j]!,
        b = pts[(j + 1) % pts.length]!;
      if (mid <= Math.min(a.x, b.x) || mid >= Math.max(a.x, b.x)) continue;
      const y = (x: number) => a.y + ((x - a.x) * (b.y - a.y)) / (b.x - a.x);
      if (y(mid) < best) {
        best = y(mid);
        left = y(l);
        right = y(r);
      }
    }
    if (!Number.isFinite(best) || Math.min(left, right) < -1e-5) return;
    const prev = profile.at(-1);
    if (prev && Math.abs(prev.y - left) > 1e-5) return;
    if (!prev) profile.push({ x: l, y: Math.max(0, left) });
    profile.push({ x: r, y: Math.max(0, right) });
    if (Math.abs(r) < 1e-5) center = world(0, Math.max(0, right));
  }
  if (!center) return;
  const areas: Polygon[] = [];
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1]!,
      b = profile[i]!;
    if (Math.max(a.y, b.y) < 1e-5) continue;
    const points = [world(a.x, 0), world(b.x, 0)];
    if (b.y > 1e-6) points.push(world(b.x, b.y));
    if (a.y > 1e-6) points.push(world(a.x, a.y));
    areas.push({ points });
  }
  return { center, areas, extra: Math.hypot(center.x - start.x, center.y - start.y) };
}

function nearEdge(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    den = dx * dx + dy * dy;
  if (!den) return false;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / den));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 1e-5;
}
export function checkGroundLink(link: GroundLink, parcel: NormalizedParcel, towers: TowerStudy[]) {
  if (
    !Number.isFinite(link.widthMm) ||
    !Number.isFinite(link.lengthMm) ||
    link.levelMm !== 0 ||
    !['pedestrian', 'driveway'].includes(link.mode) ||
    link.from !== 'gate-' + link.mode ||
    link.widthMm < (link.mode === 'driveway' ? 5500 : 1800) ||
    link.path.length < 2
  )
    return false;
  const tower = towers.find((t) => t.id === link.to);
  const road = parcel.edges.find((e) => e.role === 'primaryRoad');
  if (!tower || !road || !link.path.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return false;
  const start = link.path[0]!,
    end = link.path.at(-1)!,
    before = link.path.at(-2)!;
  const gate = strip(start, link.path[1]!, link.widthMm);
  const front = reservations(tower).points;
  if (
    !gate ||
    !gate.points
      .slice(0, 2)
      .every((p) => nearEdge(p, parcel.outerMm[road.start]!, parcel.outerMm[road.end]!)) ||
    !nearEdge(end, front[0]!, front[1]!)
  )
    return false;
  const angle = (tower.rotationDeg * Math.PI) / 180;
  const axis = { x: -Math.sin(angle), y: Math.cos(angle) };
  if (
    (end.x - before.x) * axis.x + (end.y - before.y) * axis.y <= 0 ||
    Math.abs((end.x - before.x) * axis.y - (end.y - before.y) * axis.x) > 1e-5
  )
    return false;
  const arrival = facadeArrival(end, axis, link.widthMm, tower.footprint);
  const close = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-5;
  if (
    !arrival ||
    Math.abs(
      link.lengthMm -
        arrival.extra -
        link.path
          .slice(1)
          .reduce((sum, p, i) => sum + Math.hypot(p.x - link.path[i]!.x, p.y - link.path[i]!.y), 0),
    ) > 1e-5 ||
    !close(arrival.center, link.facadeAnchor) ||
    link.arrival.length !== arrival.areas.length ||
    link.arrival.some(
      (a, i) =>
        a.points.length !== arrival.areas[i]!.points.length ||
        a.points.some((p, j) => !close(p, arrival.areas[i]!.points[j]!)),
    )
  )
    return false;
  const land = { ...parcel, edges: parcel.edges.map((e) => ({ ...e, setbackMm: 0 })) };
  if (
    link.arrival.some(
      (p) =>
        !verifyPolygonInParcel(p, land).inside ||
        towers.some((t) => contact(p, t === tower ? t.footprint : reservations(t))),
    )
  )
    return false;
  for (let i = 1; i < link.path.length; i++) {
    const footprint = strip(link.path[i - 1]!, link.path[i]!, link.widthMm);
    if (
      !footprint ||
      !verifyPolygonInParcel(footprint, land).inside ||
      towers.some((t) => contact(footprint, reservations(t)))
    )
      return false;
  }
  return true;
}

/** Conservative massing study. Whole tower reservations protect future detailed
 * floor solving. Paths end at the facade and cannot certify a lobby or fire route. */
export function studySociety(
  parcel: NormalizedParcel,
  program: readonly TowerBrief[],
  pattern: 'spine' | 'stagger' | 'pairs' | 'court',
): SiteStudy {
  const reasons: string[] = [];
  const towers: TowerStudy[] = [],
    routes: GroundLink[] = [];
  const result = (): SiteStudy => ({
    version: 1,
    pattern,
    towers,
    routes,
    reasons,
    homes: towers.reduce((n, t) => n + t.storeys * t.homesPerFloor, 0),
    coverageM2:
      towers.reduce(
        (n, t) => n + polygonArea(t.footprint) - t.courts.reduce((a, c) => a + polygonArea(c), 0),
        0,
      ) / 1e6,
    walkingMm: routes.filter((r) => r.mode === 'pedestrian').reduce((n, r) => n + r.lengthMm, 0),
    status: reasons.length ? 'BLOCKED' : 'NOT_VERIFIED',
  });
  if (
    !program.length ||
    program.length > 64 ||
    new Set(program.map((t) => t.id)).size !== program.length ||
    program.some(
      (t) =>
        !t.id ||
        !Number.isFinite(t.offsetXmm ?? 0) ||
        !Number.isFinite(t.offsetYmm ?? 0) ||
        ![t.storeys, t.homesPerFloor, t.widthMm, t.depthMm].every((x) => Number.isSafeInteger(x) && x > 0),
    )
  ) {
    reasons.push('Supply 1–64 uniquely identified buildings with positive dimensions and home counts.');
    return result();
  }
  const road = parcel.edges.find((e) => e.role === 'primaryRoad');
  if (!road || !road.roadWidthMm) {
    reasons.push('Confirm a primary road with a width.');
    return result();
  }
  const a = parcel.outerMm[road.start]!,
    b = parcel.outerMm[road.end]!;
  const box = parcel.bboxMm;
  const north = Math.abs(a.y - box.y) < 1e-5 && Math.abs(b.y - box.y) < 1e-5;
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (length < 11000) {
    reasons.push('The two study gate intervals do not fit on this road edge.');
    return result();
  }
  if (!north) {
    // Normalized exterior rings run in positive signed-area order. The left
    // normal of the physical road points into the parcel, even after rotation.
    const c = (b.x - a.x) / length,
      s = (b.y - a.y) / length;
    const local = (p: Point) => ({
      x: (p.x - a.x) * c + (p.y - a.y) * s,
      y: (p.y - a.y) * c - (p.x - a.x) * s,
    });
    const world = (p: Point) => ({ x: a.x + c * p.x - s * p.y, y: a.y + s * p.x + c * p.y });
    const outerMm = parcel.outerMm.map(local);
    if (outerMm.some((p) => p.y < -1e-5)) {
      reasons.push('The entrance is recessed. A separate access stem is required for the study grid.');
      return result();
    }
    const rotated = validateAndNormalizeParcel({
      outerMm,
      edges: parcel.edges,
      holeSetbackMm: parcel.holeSetbackMm,
      holeRingsMm: parcel.holeRingsMm.map((r) => r.map(local)),
      exclusions: parcel.exclusions.map((ex) => ({ ...ex, ringMm: ex.ringMm.map(local) })),
    }).parcel;
    if (
      !rotated ||
      Math.abs(rotated.outerMm[road.start]!.y - rotated.bboxMm.y) >= 1e-5 ||
      Math.abs(rotated.outerMm[road.end]!.y - rotated.bboxMm.y) >= 1e-5 ||
      rotated.edges.find((e) => e.role === 'primaryRoad')?.start !== road.start ||
      Math.abs(rotated.bboxMm.y) > 1e-5
    ) {
      reasons.push('Could not preserve the surveyed frontage in local coordinates.');
      return result();
    }
    const trial = studySociety(rotated, program, pattern);
    const polygon = (p: Polygon) => ({ points: p.points.map(world) });
    for (const t of trial.towers) {
      const tower = {
        ...t,
        origin: world(t.origin),
        entrance: world(t.entrance),
        center: world(t.center),
        rotationDeg: (Math.atan2(s, c) * 180) / Math.PI,
        footprint: polygon(t.footprint),
        courts: t.courts.map(polygon),
      };
      if (
        !verifyPolygonInParcel(reservations(tower), parcel).inside ||
        !verifyPolygonInParcel(tower.footprint, parcel).inside
      )
        reasons.push(t.id + ' failed survey-coordinate containment.');
      towers.push(tower);
    }
    reasons.push(...trial.reasons);
    for (const route of trial.routes) {
      const link = {
        ...route,
        path: route.path.map(world),
        facadeAnchor: world(route.facadeAnchor),
        arrival: route.arrival.map(polygon),
      };
      if (!checkGroundLink(link, parcel, towers))
        reasons.push(link.to + ' failed the world-space ' + link.mode + ' check.');
      else routes.push(link);
    }
    return result();
  }
  const dir = 1;
  const gate = { x: (a.x + b.x) / 2, y: a.y };
  const maxW = Math.max(...program.map((t) => t.widthMm)),
    maxD = Math.max(...program.map((t) => t.depthMm));
  const cols =
    pattern === 'spine' ? program.length : pattern === 'pairs' ? 2 : Math.ceil(Math.sqrt(program.length));
  const rows = Math.ceil(program.length / cols);
  const dx = box.width / cols,
    dy = box.height / rows;
  for (const [i, p] of program.entries()) {
    const row = Math.floor(i / cols),
      col = i % cols;
    const along = (row + 0.5) * dy + (pattern === 'stagger' ? (col % 2 === 0 ? -0.11 : 0.11) * dy : 0);
    const x =
      (p.offsetXmm ?? 0) +
      box.x +
      (col + 0.5) * dx -
      p.widthMm / 2 +
      (pattern === 'court' ? (col === 0 ? -1 : 1) * dx * 0.12 : 0);
    const y = (p.offsetYmm ?? 0) + a.y + dir * along - p.depthMm / 2;
    let fit: ReturnType<typeof feasibilityFootprint>;
    try {
      fit = feasibilityFootprint(p.shape, { x, y, w: p.widthMm, h: p.depthMm }, 0, p.homesPerFloor);
    } catch {
      reasons.push(p.id + ' cannot fit the selected shape in its envelope.');
      return result();
    }
    const { outline, courts } = fit;
    const entrance = { x: x + p.widthMm / 2, y: north ? y : y + p.depthMm };
    const tower = {
      ...p,
      rotationDeg: 0,
      center: { x: x + p.widthMm / 2, y: y + p.depthMm / 2 },
      origin: { x, y },
      entrance,
      footprint: outline,
      courts,
    };
    const reserve = reservations(tower);
    if (
      outline.points.length < 3 ||
      !verifyPolygonInParcel(reserve, parcel).inside ||
      !verifyPolygonInParcel(outline, parcel).inside
    )
      reasons.push(p.id + ' crosses a setback, hole or exclusion, or cannot fit its envelope.');
    const buffer = rect(x - 6000, y - 6000, p.widthMm + 12000, p.depthMm + 12000);
    for (const prev of towers)
      if (contact(reservations(prev), buffer))
        reasons.push(prev.id + ' and ' + p.id + ' overlap or lack the 6 m study clearance.');
    towers.push(tower);
  }
  if (maxW > dx || maxD > dy) reasons.push('Tower allocation exceeds the site grid.');
  if (reasons.length) return result();
  for (const tower of towers) {
    for (const mode of ['pedestrian', 'driveway'] as const) {
      const drive = mode === 'driveway',
        widthMm = drive ? 5500 : 1800;
      // Try full-width mouths inside the same frontage. Keep the walk and
      // driveway disjoint, even when the H-shaped notch constrains the drive.
      const offsets = drive ? [3200, 2200, 4200, 6200, 8200, 11200] : [-2000, -3000, -5000, -8000];
      const fit = offsets
        .map((offset) => {
          const end = { x: tower.entrance.x + offset, y: tower.entrance.y };
          if (Math.abs(offset) + widthMm / 2 > tower.widthMm / 2) return;
          const arrival = facadeArrival(end, { x: 0, y: 1 }, widthMm, tower.footprint);
          return arrival ? { arrival, end } : undefined;
        })
        .find((x) => x !== undefined);
      if (!fit) {
        reasons.push(tower.id + ' needs a clear facade for the ' + mode + ' approach.');
        continue;
      }
      const { arrival, end } = fit;
      const start = { x: gate.x + (drive ? 2400 : -2300), y: gate.y };
      const y = end.y - dir * (drive ? 7900 : 3200);
      let found = false;
      for (const via of [
        start.x,
        box.x + widthMm,
        box.x + box.width - widthMm,
        ...towers.map((t) => t.origin.x - widthMm),
      ]) {
        const lead = gate.y + dir * (drive ? 5200 : 1600);
        const points = [
          start,
          { x: start.x, y: lead },
          { x: via, y: lead },
          { x: via, y },
          { x: end.x, y },
          end,
        ];
        const path = points.filter((p, i) => !i || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
        const link: GroundLink = {
          from: 'gate-' + mode,
          to: tower.id,
          mode,
          path,
          widthMm,
          levelMm: 0,
          status: 'NOT_VERIFIED',
          facadeAnchor: arrival.center,
          arrival: arrival.areas,
          lengthMm:
            arrival.extra +
            path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y), 0),
        };
        if (checkGroundLink(link, parcel, towers)) {
          routes.push(link);
          found = true;
          break;
        }
      }
      if (!found) reasons.push(tower.id + ' has no clear ' + mode + ' approach in the bounded search.');
    }
  }
  return result();
}

export function societyOptions(parcel: NormalizedParcel, program: readonly TowerBrief[]) {
  const seen = new Set<string>();
  return (['spine', 'court', 'pairs', 'stagger'] as const)
    .map((pattern) => studySociety(parcel, program, pattern))
    .filter((s) => {
      const key = JSON.stringify(s.towers.map((t) => [t.origin.x, t.origin.y, t.widthMm, t.depthMm]).sort());
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.reasons.length - b.reasons.length || a.walkingMm - b.walkingMm);
}

export interface SurfaceParkingStudy {
  requested: number;
  bays: { id: string; drivewayTo: string; segment: number; boundary: Polygon }[];
  shortfall: number;
  status: 'NOT_VERIFIED' | 'BLOCKED';
  searchLimited: boolean;
}

// A frontage reservation is not a vehicle swept-path check. Keep the complete
// rectangular tower pads, route envelopes, bends and survey exclusions clear.
// Pack once per site, even where many towers share the same driveway.
export function studySurfaceParking(
  parcel: NormalizedParcel,
  plan: SiteStudy,
  requested: number,
): SurfaceParkingStudy {
  if (!Number.isSafeInteger(requested) || requested < 0 || requested > 500)
    throw new RangeError('Enter a site target of 0–500 cars.');
  const bays: SurfaceParkingStudy['bays'] = [];
  let attempts = 0;
  const result = (searchLimited = false): SurfaceParkingStudy => ({
    requested,
    bays,
    shortfall: requested - bays.length,
    searchLimited,
    status: plan.status === 'BLOCKED' || requested > bays.length ? 'BLOCKED' : 'NOT_VERIFIED',
  });
  if (!requested || plan.status === 'BLOCKED') return result();
  const occupied: Polygon[] = plan.towers.map(reservations);
  const junctions: { p: Point; r: number }[] = [];
  for (const route of plan.routes) {
    occupied.push(...route.arrival);
    for (const [i, p] of route.path.entries()) {
      junctions.push({ p, r: route.widthMm / 2 });
      if (i) occupied.push(strip(route.path[i - 1]!, p, route.widthMm)!);
    }
  }
  const seen = new Set<string>();
  for (const drive of plan.routes) {
    if (drive.mode !== 'driveway') continue;
    for (let i = 1; i < drive.path.length; ++i) {
      const a = drive.path[i - 1]!,
        b = drive.path[i]!;
      const key = JSON.stringify([a, b].sort((p, q) => p.x - q.x || p.y - q.y));
      if (seen.has(key)) continue;
      seen.add(key);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const dx = (b.x - a.x) / length,
        dy = (b.y - a.y) / length;
      const pt = (along: number, off: number) => ({
        x: a.x + dx * along - dy * off,
        y: a.y + dy * along + dx * off,
      });
      // Leave a 5 m buffer at each segment end and 100 mm between bays.
      for (let d = 5000; d + 2500 <= length - 5000; d += 2600) {
        for (const side of [-1, 1]) {
          if (++attempts > 2000) return result(true);
          const near = (side * drive.widthMm) / 2,
            far = near + side * 5000;
          const points = [pt(d, near), pt(d + 2500, near), pt(d + 2500, far), pt(d, far)];
          const bay = { points: side === 1 ? points : points.reverse() };
          if (
            junctions.some(({ p, r }) => {
              const u = (p.x - a.x) * dx + (p.y - a.y) * dy;
              const v = side * ((p.y - a.y) * dx - (p.x - a.x) * dy);
              return (
                u > d - r && u < d + 2500 + r && v > drive.widthMm / 2 - r && v < drive.widthMm / 2 + 5000 + r
              );
            })
          )
            continue;
          if (!verifyPolygonInParcel(bay, parcel).inside || occupied.some((o) => contact(o, bay))) continue;
          occupied.push(bay);
          bays.push({ id: 'P' + (bays.length + 1), drivewayTo: drive.to, segment: i - 1, boundary: bay });
          if (bays.length === requested) return result();
        }
      }
    }
  }
  return result();
}

// Only count complete route pairs. An interrupted or stale draft is never
// a source of approved quantities or a substitute for a coordinated site.
export function freezeSocietyStudy(
  parcel: NormalizedParcel,
  programme: readonly TowerBrief[],
  selected: SiteStudy,
  cars = 0,
) {
  const pattern = selected.pattern;
  if (pattern !== 'spine' && pattern !== 'stagger' && pattern !== 'court' && pattern !== 'pairs') return;
  const fresh = studySociety(parcel, programme, pattern);
  if (
    fresh.status === 'BLOCKED' ||
    fresh.towers.length !== programme.length ||
    fresh.routes.length !== programme.length * 2 ||
    JSON.stringify(fresh) !== JSON.stringify(selected)
  )
    return;
  return structuredClone({
    format: 'argon4/society-study/v1' as const,
    parcel,
    programme: [...programme],
    plan: fresh,
    ...(cars ? { surfaceParking: studySurfaceParking(parcel, fresh, cars) } : {}),
  });
}
export type SocietyCheckpoint = NonNullable<ReturnType<typeof freezeSocietyStudy>>;
export function verifySocietyStudy(parcel: NormalizedParcel, saved: SocietyCheckpoint) {
  if (
    saved?.format !== 'argon4/society-study/v1' ||
    !Array.isArray(saved.programme) ||
    !saved.plan ||
    JSON.stringify(saved.parcel) !== JSON.stringify(parcel)
  )
    return false;
  const target = saved.surfaceParking?.requested ?? 0;
  if (!Number.isInteger(target) || target < 0 || target > 500) return false;
  const fresh = freezeSocietyStudy(parcel, saved.programme, saved.plan, target);
  return !!fresh && JSON.stringify(fresh.surfaceParking) === JSON.stringify(saved.surfaceParking);
}

// Report only a demonstrated count. A smaller count may fail a different
// grid on a concave site. Do not infer a theoretical maximum or edit a brief.
export function estimateSocietyCapacity(parcel: NormalizedParcel, prototype: TowerBrief, limit = 12) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 12)
    throw new RangeError('Study capacity range is 1–12');
  for (let count = limit; count > 0; count--) {
    const programme = Array.from({ length: count }, (_, i) => ({
      ...prototype,
      id: String.fromCharCode(65 + i),
      locked: false,
      offsetXmm: 0,
      offsetYmm: 0,
    }));
    const feasible = societyOptions(parcel, programme).find(
      (s) => s.status !== 'BLOCKED' && s.towers.length === count && s.routes.length === count * 2,
    );
    if (feasible) return { count, programme, plan: feasible };
  }
  return null;
}
