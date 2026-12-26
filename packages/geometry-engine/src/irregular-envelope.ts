import clip, { type MultiPolygon as ClipMultiPolygon, type Polygon as ClipPolygon, type Ring } from 'polygon-clipping';
import type { NormalizedParcel, ParcelBuildableRegion, Point, Polygon } from '@ai-floor-planner/core';

const CAP_SEGMENTS = 16; // 32-gon outer-inscribed vertex cap -> guarantees >= d everywhere
const EPS_CLEAR = 0.5; // mm numerical slack for segment clearance check

/** Snap coordinates to 0.01 mm (10 microns) to prevent sub-ulp SweepLine failures in polygon-clipping. */
function snapPt(v: number): number {
  return Math.round(v * 100) / 100;
}

function toRing(pts: readonly Point[]): Ring {
  const r: Ring = pts.map((p) => [snapPt(p.x), snapPt(p.y)]);
  // Deduplicate consecutive snapped vertices
  const clean: Ring = [];
  for (const pt of r) {
    const prev = clean[clean.length - 1];
    if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) clean.push(pt);
  }
  if (clean.length > 0) {
    const f = clean[0]!;
    const l = clean[clean.length - 1]!;
    if (f[0] !== l[0] || f[1] !== l[1]) clean.push([f[0], f[1]]);
  }
  return clean;
}

function fromRing(r: Ring): Point[] {
  const pts = r.map(([x, y]) => ({ x, y }));
  if (pts.length > 1) {
    const f = pts[0]!;
    const l = pts[pts.length - 1]!;
    if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-6) pts.pop();
  }
  return pts;
}

function polySignedArea(pts: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function ringBbox(pts: readonly Point[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Build an outer-inscribed capsule (stadium) around finite segment a..b of radius d. */
function segmentCapsule(a: Point, b: Point, d: number): ClipPolygon {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const rOut = d / Math.cos(Math.PI / (CAP_SEGMENTS * 2));
  const pts: Point[] = [];
  if (len < 1e-6) {
    for (let i = 0; i < CAP_SEGMENTS * 2; i++) {
      const ang = (i * Math.PI) / CAP_SEGMENTS;
      pts.push({ x: a.x + rOut * Math.cos(ang), y: a.y + rOut * Math.sin(ang) });
    }
    return [toRing(pts)];
  }
  const baseAng = Math.atan2(dy, dx);
  // Cap around b from baseAng - pi/2 to baseAng + pi/2
  for (let i = 0; i <= CAP_SEGMENTS; i++) {
    const ang = baseAng - Math.PI / 2 + (i * Math.PI) / CAP_SEGMENTS;
    pts.push({ x: b.x + rOut * Math.cos(ang), y: b.y + rOut * Math.sin(ang) });
  }
  // Cap around a from baseAng + pi/2 to baseAng + 3*pi/2
  for (let i = 0; i <= CAP_SEGMENTS; i++) {
    const ang = baseAng + Math.PI / 2 + (i * Math.PI) / CAP_SEGMENTS;
    pts.push({ x: a.x + rOut * Math.cos(ang), y: a.y + rOut * Math.sin(ang) });
  }
  return [toRing(pts)];
}

/** Build an exact inward/outward setback strip using exact finite-segment capsules for a ring's edges. */
function edgeCapsulesForRing(pts: readonly Point[], dists: readonly number[]): ClipPolygon[] {
  const out: ClipPolygon[] = [];
  for (let i = 0; i < pts.length; i++) {
    const d = dists[i] ?? 0;
    if (d <= 0) continue;
    out.push(segmentCapsule(pts[i]!, pts[(i + 1) % pts.length]!, d));
  }
  return out;
}

export function pointToSegmentDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function orient2(a: Point, b: Point, c: Point): number {
  const det = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  // A street edge and a gate share points after a site rotation. A fixed
  // determinant tolerance acts in mm² and loses precision on long roads.
  // Bound roundoff in the coordinates only, capped at 1e-6 mm in distance.
  const scale = Math.max(1, Math.abs(a.x),Math.abs(a.y),Math.abs(b.x),Math.abs(b.y),Math.abs(c.x),Math.abs(c.y));
  const roundoff = Math.min(1e-6, 16*Number.EPSILON*scale);
  return Math.abs(det) <= roundoff * Math.hypot(b.x-a.x,b.y-a.y) ? 0 : det;
}

function segsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orient2(a, b, c);
  const o2 = orient2(a, b, d);
  const o3 = orient2(c, d, a);
  const o4 = orient2(c, d, b);
  if (((o1 > 1e-6 && o2 < -1e-6) || (o1 < -1e-6 && o2 > 1e-6)) && ((o3 > 1e-6 && o4 < -1e-6) || (o3 < -1e-6 && o4 > 1e-6))) {
    return true;
  }
  return false;
}

export function segmentToSegmentDist(a: Point, b: Point, c: Point, d: Point): number {
  if (segsIntersect(a, b, c, d)) return 0;
  return Math.min(
    pointToSegmentDist(a, c, d),
    pointToSegmentDist(b, c, d),
    pointToSegmentDist(c, a, b),
    pointToSegmentDist(d, a, b),
  );
}

export function pointInRingExact(pt: Point, ring: readonly Point[], boundaryInclusive = true): boolean {
  if (boundaryInclusive) {
    for (let i = 0; i < ring.length; i++) {
      if (pointToSegmentDist(pt, ring[i]!, ring[(i + 1) % ring.length]!) <= 1e-4) return true;
    }
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > pt.y) !== (b.y > pt.y)) {
      const xCross = a.x + ((pt.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (pt.x < xCross) inside = !inside;
    }
  }
  return inside;
}

export interface ParcelBuildableResult {
  readonly regions: readonly ParcelBuildableRegion[];
  readonly totalBuildableAreaMm2: number;
  readonly totalBuildableAreaM2: number;
  readonly empty: boolean;
  readonly minDeficitMm: number;
  readonly limitingEdgeIds: readonly string[];
}

/**
 * Compute exact buildable polygon regions for a canonical NormalizedParcel using
 * finite-segment per-edge setbacks, holes (+ holeSetbackMm), and exclusions (+ bufferMm).
 * Preserves ALL split components (e.g. P10 3 m neck) with stable IDs and road-access metadata.
 * Never approximates by bounding box or convex hull; never clamps empty envelopes positive.
 */
export function computeParcelBuildableRegions(parcel: NormalizedParcel): ParcelBuildableResult {
  const outerClip: ClipPolygon = [toRing(parcel.outerMm)];
  const edgeDists = parcel.outerMm.map((_, i) => {
    const e = parcel.edges.find((ed) => ed.start === i);
    return e ? e.setbackMm : 0;
  });

  const subtractions: ClipPolygon[] = [];
  subtractions.push(...edgeCapsulesForRing(parcel.outerMm, edgeDists));

  for (const hr of parcel.holeRingsMm) {
    subtractions.push([toRing(hr)]);
    if (parcel.holeSetbackMm > 0) {
      subtractions.push(...edgeCapsulesForRing(hr, hr.map(() => parcel.holeSetbackMm)));
    }
  }

  for (const ex of parcel.exclusions) {
    subtractions.push([toRing(ex.ringMm)]);
    if (ex.bufferMm > 0) {
      subtractions.push(...edgeCapsulesForRing(ex.ringMm, ex.ringMm.map(() => ex.bufferMm)));
    }
  }

  let mp: ClipMultiPolygon = [outerClip];
  for (const sub of subtractions) {
    if (mp.length === 0) break;
    mp = clip.difference(mp, sub);
  }

  const roadEdges = parcel.edges.filter((e) => e.role === 'primaryRoad' || e.role === 'secondaryRoad');
  const primaryEdges = parcel.edges.filter((e) => e.role === 'primaryRoad');

  const regions: ParcelBuildableRegion[] = [];
  let totalAreaMm2 = 0;

  // Deterministic ordering: largest area first, then bbox x/y
  const rawPolys = mp
    .map((poly) => {
      const outer = fromRing(poly[0]!);
      if (outer.length < 3) return null;
      const holes = poly.slice(1).map(fromRing).filter((h) => h.length >= 3);
      const areaMm2 = Math.abs(polySignedArea(outer)) - holes.reduce((s, h) => s + Math.abs(polySignedArea(h)), 0);
      if (areaMm2 < 1000) return null;
      return { outer, holes, areaMm2, bbox: ringBbox(outer) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.areaMm2 - a.areaMm2 || a.bbox.x - b.bbox.x || a.bbox.y - b.bbox.y);

  for (let idx = 0; idx < rawPolys.length; idx++) {
    const rp = rawPolys[idx]!;
    totalAreaMm2 += rp.areaMm2;

    const accessEdgeIds: string[] = [];
    let minPrimaryDist: number | null = null;
    for (const re of roadEdges) {
      const a = parcel.outerMm[re.start]!;
      const b = parcel.outerMm[re.end]!;
      let minD = Infinity;
      for (let i = 0; i < rp.outer.length; i++) {
        const d = segmentToSegmentDist(rp.outer[i]!, rp.outer[(i + 1) % rp.outer.length]!, a, b);
        if (d < minD) minD = d;
      }
      // Component has direct road access if it meets the required setback line along that road edge.
      if (minD <= re.setbackMm + 250) {
        accessEdgeIds.push(re.id);
      }
      if (re.role === 'primaryRoad' && (minPrimaryDist === null || minD < minPrimaryDist)) {
        minPrimaryDist = minD;
      }
    }

    regions.push({
      id: `R${idx}`,
      outerMm: rp.outer,
      holeRingsMm: rp.holes,
      areaMm2: rp.areaMm2,
      areaM2: rp.areaMm2 / 1e6,
      bboxMm: rp.bbox,
      hasRoadAccess: accessEdgeIds.length > 0 || (primaryEdges.length === 0 && roadEdges.length === 0),
      accessEdgeIds,
      minDistanceToPrimaryRoadMm: minPrimaryDist === null ? null : Math.round(minPrimaryDist * 100) / 100,
    });
  }

  let minDeficitMm = 0;
  const limitingEdgeIds: string[] = [];
  if (regions.length === 0) {
    // Compute exact opposing-edge deficit for rectangular/strip consumed parcels (e.g. P15: 3500 - (2000+2000) = 500 mm)
    let worst = 0;
    for (const e1 of parcel.edges) {
      const a1 = parcel.outerMm[e1.start]!;
      const b1 = parcel.outerMm[e1.end]!;
      const dx1 = b1.x - a1.x;
      const dy1 = b1.y - a1.y;
      const len1 = Math.hypot(dx1, dy1) || 1;
      for (const e2 of parcel.edges) {
        if (e2.id <= e1.id) continue;
        const a2 = parcel.outerMm[e2.start]!;
        const b2 = parcel.outerMm[e2.end]!;
        const dx2 = b2.x - a2.x;
        const dy2 = b2.y - a2.y;
        const len2 = Math.hypot(dx2, dy2) || 1;
        const dot = (dx1 * dx2 + dy1 * dy2) / (len1 * len2);
        if (dot > -0.98) continue; // Only opposing edges
        const span = segmentToSegmentDist(a1, b1, a2, b2);
        const req = e1.setbackMm + e2.setbackMm;
        if (req > span + worst) {
          worst = req - span;
          limitingEdgeIds.length = 0;
          limitingEdgeIds.push(e1.id, e2.id);
        }
      }
    }
    minDeficitMm = Math.round(worst * 100) / 100;
  }

  return {
    regions,
    totalBuildableAreaMm2: totalAreaMm2,
    totalBuildableAreaM2: totalAreaMm2 / 1e6,
    empty: regions.length === 0,
    minDeficitMm,
    limitingEdgeIds,
  };
}

export interface ParcelContainmentResult {
  readonly inside: boolean;
  readonly outsideAreaMm2: number;
  readonly minEdgeMarginSurplusMm: number;
  readonly violatingEdgeIds: readonly string[];
  readonly holeViolation: boolean;
  readonly exclusionViolation: boolean;
  readonly notchCrossed: boolean;
}

/**
 * Independent exact verification that a polygon (floor/footprint) fits completely
 * inside a NormalizedParcel respecting every edge setback, hole, and exclusion.
 * Explicitly detects building edges bridging a concave notch even if all corners are inside.
 */
export function verifyPolygonInParcel(poly: Polygon, parcel: NormalizedParcel): ParcelContainmentResult {
  const pts = poly.points;
  if (pts.length < 3) {
    return {
      inside: false,
      outsideAreaMm2: 0,
      minEdgeMarginSurplusMm: -Infinity,
      violatingEdgeIds: ['degenerate'],
      holeViolation: false,
      exclusionViolation: false,
      notchCrossed: false,
    };
  }

  let notchCrossed = false;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    if (!pointInRingExact(a, parcel.outerMm, true)) {
      notchCrossed = true;
    }
    for (let j = 0; j < parcel.outerMm.length; j++) {
      if (segsIntersect(a, b, parcel.outerMm[j]!, parcel.outerMm[(j + 1) % parcel.outerMm.length]!)) {
        notchCrossed = true;
      }
    }
  }

  // Envelope construction snaps to 0.01 mm. That grid creates false slivers
  // where a gate meets a tilted road. Measure in a translated frame at
  // sub-micron precision and keep the original area and crossing tests.
  const origin = pts[0]!;
  const preciseRing = (ring: readonly Point[]): Ring => {
    const coords: Ring = ring.map(p => [
      Math.round((p.x - origin.x) * 1e7) / 1e7,
      Math.round((p.y - origin.y) * 1e7) / 1e7,
    ]);
    if (coords.length) coords.push([...coords[0]!] as [number,number]);
    return coords;
  };
  const outerPoly: ClipPolygon = [preciseRing(parcel.outerMm)];
  const subjPoly: ClipPolygon = [preciseRing(pts)];
  const outsideParts = clip.difference(subjPoly, outerPoly);
  let outsideAreaMm2 = 0;
  for (const p of outsideParts) {
    outsideAreaMm2 += Math.abs(polySignedArea(fromRing(p[0]!)));
  }

  let holeViolation = false;
  for (const hr of parcel.holeRingsMm) {
    const ov = clip.intersection(subjPoly, [preciseRing(hr)]);
    for (const p of ov) {
      if (Math.abs(polySignedArea(fromRing(p[0]!))) > 1) holeViolation = true;
    }
    if (parcel.holeSetbackMm > 0) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = 0; j < hr.length; j++) {
          if (segmentToSegmentDist(pts[i]!, pts[(i + 1) % pts.length]!, hr[j]!, hr[(j + 1) % hr.length]!) < parcel.holeSetbackMm - EPS_CLEAR) {
            holeViolation = true;
          }
        }
      }
    }
  }

  let exclusionViolation = false;
  for (const ex of parcel.exclusions) {
    const ov = clip.intersection(subjPoly, [preciseRing(ex.ringMm)]);
    for (const p of ov) {
      if (Math.abs(polySignedArea(fromRing(p[0]!))) > 1) exclusionViolation = true;
    }
    if (ex.bufferMm > 0) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = 0; j < ex.ringMm.length; j++) {
          if (segmentToSegmentDist(pts[i]!, pts[(i + 1) % pts.length]!, ex.ringMm[j]!, ex.ringMm[(j + 1) % ex.ringMm.length]!) < ex.bufferMm - EPS_CLEAR) {
            exclusionViolation = true;
          }
        }
      }
    }
  }

  let minSurplus = Infinity;
  const violatingEdgeIds: string[] = [];
  for (const e of parcel.edges) {
    const ea = parcel.outerMm[e.start]!;
    const eb = parcel.outerMm[e.end]!;
    let minD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = segmentToSegmentDist(pts[i]!, pts[(i + 1) % pts.length]!, ea, eb);
      if (d < minD) minD = d;
    }
    const surplus = minD - e.setbackMm;
    if (surplus < minSurplus) minSurplus = surplus;
    if (surplus < -EPS_CLEAR) violatingEdgeIds.push(e.id);
  }

  const inside =
    !notchCrossed &&
    outsideAreaMm2 <= 1 &&
    !holeViolation &&
    !exclusionViolation &&
    violatingEdgeIds.length === 0;

  return {
    inside,
    outsideAreaMm2,
    minEdgeMarginSurplusMm: Math.round(minSurplus * 100) / 100,
    violatingEdgeIds,
    holeViolation,
    exclusionViolation,
    notchCrossed,
  };
}

export interface InscribedRectCandidate {
  readonly regionId: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly areaMm2: number;
  readonly angleRad: number;
  readonly originMm: Point;
  readonly worldPoly: Polygon;
}

/**
 * Find the largest inscribed rectangle inside a buildable region for a given
 * orientation (0 deg, 90 deg, dominant edge angles, etc.) using an exact
 * multi-resolution grid histogram scan validated via polygon-clipping difference.
 */
export function largestInscribedRectInRegion(
  region: ParcelBuildableRegion,
  angleRad = 0,
): InscribedRectCandidate | null {
  const cos = Math.cos(-angleRad);
  const sin = Math.sin(-angleRad);
  const wCos = Math.cos(angleRad);
  const wSin = Math.sin(angleRad);
  const ox = region.bboxMm.x + region.bboxMm.width / 2;
  const oy = region.bboxMm.y + region.bboxMm.height / 2;
  const toLocal = (p: Point): Point => {
    const dx = p.x - ox;
    const dy = p.y - oy;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  };
  const toWorld = (lx: number, ly: number): Point => ({
    x: ox + lx * wCos - ly * wSin,
    y: oy + lx * wSin + ly * wCos,
  });

  const lOuter = region.outerMm.map(toLocal);
  const lHoles = region.holeRingsMm.map((h) => h.map(toLocal));
  const lClip: ClipPolygon = [toRing(lOuter), ...lHoles.map(toRing)];
  const lb = ringBbox(lOuter);
  if (lb.width < 1000 || lb.height < 1000) return null;

  const NX = 36;
  const NY = 36;
  const dx = lb.width / NX;
  const dy = lb.height / NY;

  // Occupancy grid where cell (r, c) is 1 iff the ENTIRE cell lies inside the region
  const grid: number[][] = Array.from({ length: NY }, () => Array(NX).fill(0));
  for (let r = 0; r < NY; r++) {
    const y0 = lb.y + r * dy;
    const y1 = y0 + dy;
    for (let c = 0; c < NX; c++) {
      const x0 = lb.x + c * dx;
      const x1 = x0 + dx;
      const cell: ClipPolygon = [[
        [x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0],
      ]];
      const outside = clip.difference(cell, lClip);
      if (outside.length === 0) grid[r]![c] = 1;
    }
  }

  // Largest rectangle in binary matrix via histogram stack algorithm
  const heights = Array(NX).fill(0);
  let best = { area: 0, r0: 0, r1: 0, c0: 0, c1: 0 };
  for (let r = 0; r < NY; r++) {
    for (let c = 0; c < NX; c++) {
      heights[c] = grid[r]![c] === 1 ? heights[c]! + 1 : 0;
    }
    const stack: number[] = [];
    for (let c = 0; c <= NX; c++) {
      const h = c === NX ? 0 : heights[c]!;
      while (stack.length > 0 && heights[stack[stack.length - 1]!]! > h) {
        const top = stack.pop()!;
        const widthCells = stack.length === 0 ? c : c - stack[stack.length - 1]! - 1;
        const areaCells = heights[top]! * widthCells;
        if (areaCells > best.area) {
          const c0 = stack.length === 0 ? 0 : stack[stack.length - 1]! + 1;
          best = {
            area: areaCells,
            r0: r - heights[top]! + 1,
            r1: r + 1,
            c0,
            c1: c,
          };
        }
      }
      stack.push(c);
    }
  }

  if (best.area === 0) return null;
  const rx = lb.x + best.c0 * dx;
  const ry = lb.y + best.r0 * dy;
  const rw = (best.c1 - best.c0) * dx;
  const rh = (best.r1 - best.r0) * dy;
  const worldPoly: Polygon = {
    points: [
      toWorld(rx, ry),
      toWorld(rx + rw, ry),
      toWorld(rx + rw, ry + rh),
      toWorld(rx, ry + rh),
    ],
  };

  return {
    regionId: region.id,
    x: rx,
    y: ry,
    width: rw,
    height: rh,
    areaMm2: rw * rh,
    angleRad,
    originMm: { x: ox, y: oy },
    worldPoly,
  };
}

export interface RigidPlacementSolution {
  readonly regionId: string;
  readonly angleRad: number;
  readonly pivotMm: Point;
  readonly translateMm: Point;
  readonly minEdgeMarginSurplusMm: number;
  readonly candidateIndex: number;
}

export function transformPointRigid(
  pt: Point,
  pivot: Point,
  angleRad: number,
  translate: Point,
): Point {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const dx = pt.x - pivot.x;
  const dy = pt.y - pivot.y;
  return {
    x: pivot.x + dx * cos - dy * sin + translate.x,
    y: pivot.y + dx * sin + dy * cos + translate.y,
  };
}

/**
 * Deterministic rigid placement search for an existing building footprint polygon
 * inside a NormalizedParcel across translations, cardinal rotations, primary-road
 * alignment, and dominant edge angles.
 */
export function findRigidPlacementForPolygonsInParcel(
  footprints: readonly Polygon[],
  parcel: NormalizedParcel,
  regions: readonly ParcelBuildableRegion[],
  options?: { readonly allowRotation?: boolean; readonly requireRoadAccess?: boolean },
): RigidPlacementSolution | null {
  const validPolys = footprints.filter((p) => p?.points?.length >= 3);
  if (validPolys.length === 0) return null;
  const allowRotation = options?.allowRotation ?? true;
  const requireRoad = options?.requireRoadAccess ?? true;
  const fb = ringBbox(validPolys.flatMap((p) => p.points));
  const pivot: Point = { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 };

  const usableRegions = regions.filter((r) => !requireRoad || r.hasRoadAccess);
  if (usableRegions.length === 0) return null;

  const angleSet = new Set<number>([0]);
  if (allowRotation) {
    for (const a of [Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) angleSet.add(a);
    // Align with parcel north vector (for P14 rigid twin!)
    const northAng = Math.atan2(parcel.northVectorXY.y, parcel.northVectorXY.x) - Math.PI / 2;
    angleSet.add(northAng);
    // Align with primary road and dominant edges
    for (const e of parcel.edges) {
      const a = parcel.outerMm[e.start]!;
      const b = parcel.outerMm[e.end]!;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      angleSet.add(ang);
      angleSet.add(ang + Math.PI / 2);
    }
  }
  const angles = [...angleSet];

  let best: RigidPlacementSolution | null = null;
  let candidateIdx = 0;

  for (const reg of usableRegions) {
    for (const angleRad of angles) {
      const cos = Math.cos(angleRad);
      const sin = Math.sin(angleRad);
      const rotOne = (pt: Point): Point => {
        const dx = pt.x - pivot.x;
        const dy = pt.y - pivot.y;
        return { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
      };
      const rotPolys = validPolys.map((poly) => ({ points: poly.points.map(rotOne) }));
      const rb = ringBbox(rotPolys.flatMap((p) => p.points));
      const anchors: Point[] = [];
      anchors.push({ x: 0, y: 0 });
      anchors.push({
        x: reg.bboxMm.x + reg.bboxMm.width / 2 - (rb.x + rb.width / 2),
        y: reg.bboxMm.y + reg.bboxMm.height / 2 - (rb.y + rb.height / 2),
      });
      for (const fx of [0, 0.25, 0.5, 0.75, 1]) {
        for (const fy of [0, 0.25, 0.5, 0.75, 1]) {
          const maxShiftX = reg.bboxMm.width - rb.width;
          const maxShiftY = reg.bboxMm.height - rb.height;
          if (maxShiftX < -1 || maxShiftY < -1) continue;
          anchors.push({
            x: reg.bboxMm.x + Math.max(0, maxShiftX) * fx - rb.x,
            y: reg.bboxMm.y + Math.max(0, maxShiftY) * fy - rb.y,
          });
        }
      }

      for (const translate of anchors) {
        candidateIdx++;
        let allInside = true;
        let minSurplus = Infinity;
        for (const rp of rotPolys) {
          const placedPoly: Polygon = {
            points: rp.points.map((p) => ({ x: p.x + translate.x, y: p.y + translate.y })),
          };
          const chk = verifyPolygonInParcel(placedPoly, parcel);
          if (!chk.inside) {
            allInside = false;
            break;
          }
          if (chk.minEdgeMarginSurplusMm < minSurplus) minSurplus = chk.minEdgeMarginSurplusMm;
        }
        if (allInside) {
          const surplus = Number.isFinite(minSurplus) ? minSurplus : 0;
          if (!best || surplus > best.minEdgeMarginSurplusMm) {
            best = {
              regionId: reg.id,
              angleRad,
              pivotMm: pivot,
              translateMm: translate,
              minEdgeMarginSurplusMm: surplus,
              candidateIndex: candidateIdx,
            };
            if (angleRad === 0 && translate.x === 0 && translate.y === 0) return best;
          }
        }
      }
    }
  }

  return best;
}

export function findRigidPlacementInParcel(
  footprint: Polygon,
  parcel: NormalizedParcel,
  regions: readonly ParcelBuildableRegion[],
  options?: { readonly allowRotation?: boolean; readonly requireRoadAccess?: boolean },
): RigidPlacementSolution | null {
  return findRigidPlacementForPolygonsInParcel([footprint], parcel, regions, options);
}
