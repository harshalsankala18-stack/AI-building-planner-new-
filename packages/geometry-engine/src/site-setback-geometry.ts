import type { Direction, Point, Polygon, Setbacks } from '@ai-floor-planner/core';
import {
  polygonArea,
  polygonBoundingBox,
  polygonSignedArea,
} from './polygon';
import { residentialRoadFrame } from './residential-envelope';

const EPS_COORD = 1e-4;
const EPS_LINE = 1e-9;
const MIN_REGION_AREA_MM2 = 1.0;

interface Seg {
  readonly a: Point;
  readonly b: Point;
}

interface HalfEdge {
  readonly id: number;
  readonly u: number;
  readonly v: number;
  readonly angle: number;
  twin: number;
  face: number;
}

/** Normalize a polygon ring by dropping invalid/duplicate/closing points and orienting CCW in +Y-up signed area. */
function normalizeRing(points: readonly Point[]): Point[] {
  const cleaned: Point[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt?.x) || !Number.isFinite(pt?.y)) continue;
    if (cleaned.length > 0) {
      const prev = cleaned[cleaned.length - 1]!;
      if (Math.hypot(pt.x - prev.x, pt.y - prev.y) < EPS_COORD) continue;
    }
    cleaned.push({ x: pt.x, y: pt.y });
  }
  if (cleaned.length > 2) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < EPS_COORD) {
      cleaned.pop();
    }
  }
  if (cleaned.length < 3 || polygonArea({ points: cleaned }) < MIN_REGION_AREA_MM2) {
    return [];
  }
  return polygonSignedArea({ points: cleaned }) < 0 ? [...cleaned].reverse() : cleaned;
}

/** Monotone-chain 2D convex hull returning CCW points without closing duplicate. */
function convexHull(pts: readonly Point[]): Point[] {
  const sorted = [...pts].sort((p, q) => (p.x !== q.x ? p.x - q.x : p.y - q.y));
  const unique: Point[] = [];
  for (const p of sorted) {
    const prev = unique[unique.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > EPS_COORD) {
      unique.push(p);
    }
  }
  if (unique.length < 3) return [];
  const cross = (o: Point, a: Point, b: Point) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point[] = [];
  for (const p of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= EPS_COORD) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = unique.length - 1; i >= 0; i--) {
    const p = unique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= EPS_COORD) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  return hull.length >= 3 && polygonArea({ points: hull }) >= MIN_REGION_AREA_MM2 ? hull : [];
}

/** Construct Minkowski sweep obstacles e (+) (-B) for every parcel edge e in the local road frame. */
function buildEdgeSweepObstacles(
  ring: readonly Point[],
  left: number,
  right: number,
  front: number,
  rear: number,
): Point[][] {
  const negKernelCorners: Point[] = [
    { x: -right, y: -rear },
    { x: left, y: -rear },
    { x: left, y: front },
    { x: -right, y: front },
  ];
  const obstacles: Point[][] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const pts: Point[] = [];
    for (const c of negKernelCorners) {
      pts.push({ x: a.x + c.x, y: a.y + c.y });
      pts.push({ x: b.x + c.x, y: b.y + c.y });
    }
    const hull = convexHull(pts);
    if (hull.length >= 3) {
      obstacles.push(hull);
    }
  }
  return obstacles;
}

/** Strict ray-cast test guaranteeing interior classification along horizontal midlines. */
function pointStrictlyInRing(pt: Point, ring: readonly Point[]): boolean {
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

/** Pick a point guaranteed to lie strictly inside an arbitrary simple ring. */
function interiorPointForRing(ring: readonly Point[]): Point | null {
  const uniqueY: number[] = [];
  for (const y of ring.map((p) => p.y).sort((a, b) => a - b)) {
    if (uniqueY.length === 0 || y - uniqueY[uniqueY.length - 1]! > EPS_COORD) {
      uniqueY.push(y);
    }
  }
  if (uniqueY.length < 2) return null;

  // Test the widest horizontal slab first so crossings lie far from any vertex.
  const slabs: Array<{ yMid: number; dy: number }> = [];
  for (let i = 0; i + 1 < uniqueY.length; i++) {
    const y0 = uniqueY[i]!;
    const y1 = uniqueY[i + 1]!;
    slabs.push({ yMid: (y0 + y1) / 2, dy: y1 - y0 });
  }
  slabs.sort((a, b) => b.dy - a.dy);

  for (const slab of slabs) {
    const xs: number[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if ((a.y <= slab.yMid && b.y > slab.yMid) || (b.y <= slab.yMid && a.y > slab.yMid)) {
        xs.push(a.x + ((slab.yMid - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
    }
    xs.sort((a, b) => a - b);
    let bestSpan = 0;
    let bestX = 0;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const span = xs[k + 1]! - xs[k]!;
      if (span > bestSpan) {
        bestSpan = span;
        bestX = (xs[k]! + xs[k + 1]!) / 2;
      }
    }
    if (bestSpan > EPS_COORD) {
      return { x: bestX, y: slab.yMid };
    }
  }
  return null;
}

/** Remove intermediate collinear vertices from a closed ring. */
function simplifyRing(ring: readonly Point[]): Point[] {
  let pts = [...ring];
  let changed = true;
  while (changed && pts.length >= 3) {
    changed = false;
    const nextPts: Point[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]!;
      const curr = pts[i]!;
      const next = pts[(i + 1) % n]!;
      const dx1 = curr.x - prev.x;
      const dy1 = curr.y - prev.y;
      const dx2 = next.x - curr.x;
      const dy2 = next.y - curr.y;
      const len1 = Math.hypot(dx1, dy1);
      const len2 = Math.hypot(dx2, dy2);
      if (len1 < EPS_COORD || len2 < EPS_COORD) {
        changed = true;
        continue;
      }
      const sinTheta = Math.abs(dx1 * dy2 - dy1 * dx2) / (len1 * len2);
      const dot = dx1 * dx2 + dy1 * dy2;
      if (sinTheta < 1e-6 && dot > 0) {
        changed = true;
        continue;
      }
      nextPts.push(curr);
    }
    pts = nextPts;
  }
  return pts;
}

/** Compute exact outer polygons for subject \ union(obstacles) via planar DCEL face extraction. */
function subtractObstacles(subject: readonly Point[], obstacles: readonly Point[][]): Point[][] {
  const segments: Seg[] = [];
  const pushPolygonSegs = (ring: readonly Point[]) => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      if (Math.hypot(b.x - a.x, b.y - a.y) >= EPS_COORD) {
        segments.push({ a, b });
      }
    }
  };
  pushPolygonSegs(subject);
  for (const obs of obstacles) {
    pushPolygonSegs(obs);
  }
  if (segments.length < 3) return [];

  const splits: number[][] = segments.map(() => [0, 1]);
  const projParamOn = (p: Point, s: Seg): { t: number; dist: number } | null => {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < EPS_COORD * EPS_COORD) return null;
    const t = ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / lenSq;
    const px = s.a.x + t * dx;
    const py = s.a.y + t * dy;
    return { t, dist: Math.hypot(p.x - px, p.y - py) };
  };

  for (let i = 0; i < segments.length; i++) {
    const s1 = segments[i]!;
    const min1X = Math.min(s1.a.x, s1.b.x) - EPS_COORD;
    const max1X = Math.max(s1.a.x, s1.b.x) + EPS_COORD;
    const min1Y = Math.min(s1.a.y, s1.b.y) - EPS_COORD;
    const max1Y = Math.max(s1.a.y, s1.b.y) + EPS_COORD;

    const dx1 = s1.b.x - s1.a.x;
    const dy1 = s1.b.y - s1.a.y;
    const len1 = Math.hypot(dx1, dy1);

    for (let j = i + 1; j < segments.length; j++) {
      const s2 = segments[j]!;
      if (
        Math.max(s2.a.x, s2.b.x) < min1X ||
        Math.min(s2.a.x, s2.b.x) > max1X ||
        Math.max(s2.a.y, s2.b.y) < min1Y ||
        Math.min(s2.a.y, s2.b.y) > max1Y
      ) {
        continue;
      }

      const dx2 = s2.b.x - s2.a.x;
      const dy2 = s2.b.y - s2.a.y;
      const len2 = Math.hypot(dx2, dy2);
      const denom = dx1 * dy2 - dy1 * dx2;

      if (Math.abs(denom) > EPS_LINE * len1 * len2) {
        const t = ((s2.a.x - s1.a.x) * dy2 - (s2.a.y - s1.a.y) * dx2) / denom;
        const u = ((s2.a.x - s1.a.x) * dy1 - (s2.a.y - s1.a.y) * dx1) / denom;
        const tol1 = EPS_COORD / Math.max(1, len1);
        const tol2 = EPS_COORD / Math.max(1, len2);
        if (t >= -tol1 && t <= 1 + tol1 && u >= -tol2 && u <= 1 + tol2) {
          const ct = Math.max(0, Math.min(1, t));
          const cu = Math.max(0, Math.min(1, u));
          if (ct > tol1 && ct < 1 - tol1) splits[i]!.push(ct);
          if (cu > tol2 && cu < 1 - tol2) splits[j]!.push(cu);
        }
      } else {
        // Collinear or near-collinear segments: split at touching endpoints within tolerance
        for (const p of [s2.a, s2.b]) {
          const pr = projParamOn(p, s1);
          const tol1 = EPS_COORD / Math.max(1, len1);
          if (pr && pr.dist <= EPS_COORD && pr.t > tol1 && pr.t < 1 - tol1) {
            splits[i]!.push(pr.t);
          }
        }
        for (const p of [s1.a, s1.b]) {
          const pr = projParamOn(p, s2);
          const tol2 = EPS_COORD / Math.max(1, len2);
          if (pr && pr.dist <= EPS_COORD && pr.t > tol2 && pr.t < 1 - tol2) {
            splits[j]!.push(pr.t);
          }
        }
      }
    }
  }

  // Weld vertices within EPS_COORD and build deduplicated undirected edge graph
  const vertices: Point[] = [];
  const internVertex = (pt: Point): number => {
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i]!;
      if (Math.hypot(pt.x - v.x, pt.y - v.y) <= EPS_COORD) return i;
    }
    vertices.push({ x: Math.round(pt.x * 1e6) / 1e6, y: Math.round(pt.y * 1e6) / 1e6 });
    return vertices.length - 1;
  };

  const undirectedSet = new Set<string>();
  const undirectedEdges: Array<[number, number]> = [];
  const adj = new Map<number, Set<number>>();

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i]!;
    const ts = [...splits[i]!].sort((a, b) => a - b);
    let prevVid = internVertex(s.a);
    for (let k = 1; k < ts.length; k++) {
      const t = ts[k]!;
      const p =
        t >= 1 - 1e-12
          ? s.b
          : { x: s.a.x + t * (s.b.x - s.a.x), y: s.a.y + t * (s.b.y - s.a.y) };
      const vid = internVertex(p);
      if (vid !== prevVid) {
        const u = Math.min(prevVid, vid);
        const v = Math.max(prevVid, vid);
        const key = `${u}:${v}`;
        if (!undirectedSet.has(key)) {
          undirectedSet.add(key);
          undirectedEdges.push([u, v]);
          if (!adj.has(u)) adj.set(u, new Set());
          if (!adj.has(v)) adj.set(v, new Set());
          adj.get(u)!.add(v);
          adj.get(v)!.add(u);
        }
        prevVid = vid;
      }
    }
  }

  // Iteratively prune degree <= 1 vertices (dangling spikes cannot enclose a polygon)
  const queue: number[] = [];
  for (const [v, nbrs] of adj.entries()) {
    if (nbrs.size <= 1) queue.push(v);
  }
  while (queue.length > 0) {
    const v = queue.pop()!;
    const nbrs = adj.get(v);
    if (!nbrs) continue;
    for (const u of nbrs) {
      const uNbrs = adj.get(u);
      if (uNbrs) {
        uNbrs.delete(v);
        if (uNbrs.size === 1) queue.push(u);
      }
    }
    adj.delete(v);
  }

  // Build DCEL half-edges on surviving graph
  const halfEdges: HalfEdge[] = [];
  const outgoing = new Map<number, HalfEdge[]>();
  const addOutgoing = (he: HalfEdge) => {
    let list = outgoing.get(he.u);
    if (!list) {
      list = [];
      outgoing.set(he.u, list);
    }
    list.push(he);
  };

  for (const [u, v] of undirectedEdges) {
    if (!adj.has(u) || !adj.has(v)) continue;
    const id1 = halfEdges.length;
    const id2 = id1 + 1;
    const vu = vertices[u]!;
    const vv = vertices[v]!;
    const h1: HalfEdge = {
      id: id1,
      u,
      v,
      angle: Math.atan2(vv.y - vu.y, vv.x - vu.x),
      twin: id2,
      face: -1,
    };
    const h2: HalfEdge = {
      id: id2,
      u: v,
      v: u,
      angle: Math.atan2(vu.y - vv.y, vu.x - vv.x),
      twin: id1,
      face: -1,
    };
    halfEdges.push(h1, h2);
    addOutgoing(h1);
    addOutgoing(h2);
  }

  if (halfEdges.length === 0) return [];

  for (const list of outgoing.values()) {
    list.sort((a, b) => a.angle - b.angle);
  }

  // Next half-edge around face keeping region to the left: previous in CCW outgoing order around twin.
  const nextInFace = (he: HalfEdge): HalfEdge | null => {
    const twin = halfEdges[he.twin]!;
    const list = outgoing.get(he.v);
    if (!list || list.length === 0) return null;
    const idx = list.indexOf(twin);
    if (idx < 0) return null;
    return list[(idx - 1 + list.length) % list.length]!;
  };

  // Extract all faces and classify bounded positive-area faces as inside/outside buildable region
  const faceBuildable: boolean[] = [];
  for (const startHe of halfEdges) {
    if (startHe.face !== -1) continue;
    const cycle: HalfEdge[] = [];
    let cur: HalfEdge | null = startHe;
    let guard = 0;
    while (cur && cur.face === -1 && guard <= halfEdges.length) {
      cur.face = faceBuildable.length;
      cycle.push(cur);
      cur = nextInFace(cur);
      guard++;
      if (cur === startHe) break;
    }
    const faceRing = cycle.map((he) => vertices[he.u]!);
    const signed = faceRing.length >= 3 ? polygonSignedArea({ points: faceRing }) : 0;
    if (signed < MIN_REGION_AREA_MM2) {
      faceBuildable.push(false);
      continue;
    }
    const sample = interiorPointForRing(faceRing);
    const buildable =
      sample !== null &&
      pointStrictlyInRing(sample, subject) &&
      !obstacles.some((obs) => pointStrictlyInRing(sample, obs));
    faceBuildable.push(buildable);
  }

  // Collect boundary half-edges where left face is buildable and right face is not buildable
  const boundarySet = new Set<number>();
  const boundaryOutgoing = new Map<number, HalfEdge[]>();
  for (const he of halfEdges) {
    const leftOk = he.face >= 0 && faceBuildable[he.face];
    const twin = halfEdges[he.twin]!;
    const rightOk = twin.face >= 0 && faceBuildable[twin.face];
    if (leftOk && !rightOk) {
      boundarySet.add(he.id);
      let list = boundaryOutgoing.get(he.u);
      if (!list) {
        list = [];
        boundaryOutgoing.set(he.u, list);
      }
      list.push(he);
    }
  }
  for (const list of boundaryOutgoing.values()) {
    list.sort((a, b) => a.angle - b.angle);
  }

  // Stitch outer boundary cycles (turning sharpest clockwise at pinch vertices to prevent self-crossing)
  const visitedBoundary = new Set<number>();
  const regions: Point[][] = [];
  for (const he of halfEdges) {
    if (!boundarySet.has(he.id) || visitedBoundary.has(he.id)) continue;
    const loop: Point[] = [];
    let cur: HalfEdge | undefined = he;
    let guard = 0;
    while (cur && !visitedBoundary.has(cur.id) && guard <= halfEdges.length) {
      visitedBoundary.add(cur.id);
      loop.push(vertices[cur.u]!);
      const candidates: HalfEdge[] = (boundaryOutgoing.get(cur.v) ?? []).filter(
        (c) => !visitedBoundary.has(c.id),
      );
      if (candidates.length === 0) break;
      if (candidates.length === 1) {
        cur = candidates[0]!;
      } else {
        const revAngle = halfEdges[cur.twin]!.angle;
        let best = candidates[0]!;
        let bestCwDelta = Infinity;
        for (const c of candidates) {
          let cwDelta = revAngle - c.angle;
          if (cwDelta <= 0) cwDelta += Math.PI * 2;
          if (cwDelta < bestCwDelta) {
            bestCwDelta = cwDelta;
            best = c;
          }
        }
        cur = best;
      }
      guard++;
    }
    const simplified = simplifyRing(loop);
    if (simplified.length >= 3 && polygonSignedArea({ points: simplified }) >= MIN_REGION_AREA_MM2) {
      regions.push(simplified);
    }
  }

  return regions;
}

/**
 * Compute buildable setback polygon rings from canonical parcel vertices and road-relative margins in mm.
 * Handles concave L/U parcels, arbitrary edge orientations, translated parcels, split narrow necks, and full consumption.
 */
export function computeSiteSetbackPolygons(
  plotBoundary: Polygon,
  setbacks: Setbacks,
  roadFacing: Direction,
): Point[][] {
  const canonicalRing = normalizeRing(plotBoundary?.points ?? []);
  if (canonicalRing.length < 3) return [];

  const left = Number.isFinite(setbacks.left) ? Math.max(0, setbacks.left) : 0;
  const right = Number.isFinite(setbacks.right) ? Math.max(0, setbacks.right) : 0;
  const front = Number.isFinite(setbacks.front) ? Math.max(0, setbacks.front) : 0;
  const rear = Number.isFinite(setbacks.rear) ? Math.max(0, setbacks.rear) : 0;

  if (left === 0 && right === 0 && front === 0 && rear === 0) {
    return [canonicalRing];
  }

  const frame = residentialRoadFrame({ points: canonicalRing }, roadFacing);
  const localRing = normalizeRing(canonicalRing.map(frame.toLocal));
  if (localRing.length < 3) return [];

  const localBbox = polygonBoundingBox({ points: localRing });
  if (left + right >= localBbox.width || front + rear >= localBbox.height) {
    return [];
  }

  const obstacles = buildEdgeSweepObstacles(localRing, left, right, front, rear);
  const localRegions = subtractObstacles(localRing, obstacles);

  return localRegions
    .map((region) => simplifyRing(region.map(frame.fromLocal)))
    .filter((region) => region.length >= 3 && polygonArea({ points: region }) >= MIN_REGION_AREA_MM2);
}
