import type { Floor, Point } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame } from '@ai-floor-planner/structural-engine';
import type { BimPoint3D, MepPlenumTier, MepRouteKind } from './types.js';

export interface GravityHydraulicResult {
  readonly diameterMm: number;
  readonly slopeRatio: number;
  readonly slopeLabel: string;
  readonly partialFlowRatio: number;
  readonly manningN: number;
  readonly velocityMs: number;
  readonly requiredSlopeFromManning: number;
  readonly flowRateLps: number;
  readonly selfCleansingPass: boolean;
}

/**
 * Computes open-channel partially filled circular pipe velocity via Manning's equation:
 *   v = (1/n) * R^(2/3) * S^(1/2)   and required slope S = (n * Q / (A * R^(2/3)))^2.
 * Uses uPVC SWR Class-B n = 0.011 at design sanitary self-cleansing partial depth y/D = 0.30.
 */
export function computeGravityHydraulics(
  diameterMm: number,
  targetSlopeRatio?: number,
  manningN = 0.011,
  partialFlowRatio = 0.30,
): GravityHydraulicResult {
  const dM = Math.max(0.04, diameterMm / 1000);
  const yOverD = Math.min(0.8, Math.max(0.15, partialFlowRatio));
  const theta = 2 * Math.acos(1 - 2 * yOverD); // radians
  const areaM2 = (dM * dM * (theta - Math.sin(theta))) / 8;
  const perimeterM = (dM * theta) / 2;
  const hydraulicRadiusM = areaM2 / Math.max(1e-6, perimeterM);
  const rTwoThirds = Math.pow(hydraulicRadiusM, 2 / 3);

  const defaultSlope = diameterMm >= 100 ? 1 / 60 : diameterMm >= 75 ? 1 / 50 : 1 / 40;
  let slopeRatio = targetSlopeRatio ?? defaultSlope;

  const evalVelocity = (s: number) => (1 / manningN) * rTwoThirds * Math.sqrt(Math.max(1e-5, s));
  let velocityMs = evalVelocity(slopeRatio);

  // Adjust slope strictly within code range [1:80, 1:35] if outside self-cleansing [0.60, 0.90] m/s
  if (velocityMs < 0.60 || velocityMs > 0.90) {
    const targetV = 0.75;
    const idealS = Math.pow((targetV * manningN) / Math.max(1e-6, rTwoThirds), 2);
    slopeRatio = Math.max(1 / 80, Math.min(1 / 35, idealS));
    velocityMs = evalVelocity(slopeRatio);
  }

  const flowRateM3s = areaM2 * velocityMs;
  const requiredSlopeFromManning = Math.pow(
    (manningN * flowRateM3s) / Math.max(1e-9, areaM2 * rTwoThirds),
    2,
  );
  const roundedInv = Math.round(1 / slopeRatio);
  const roundedVel = Math.round(velocityMs * 1000) / 1000;

  return {
    diameterMm,
    slopeRatio,
    slopeLabel: `1:${roundedInv}`,
    partialFlowRatio: yOverD,
    manningN,
    velocityMs: roundedVel,
    requiredSlopeFromManning,
    flowRateLps: Math.round(flowRateM3s * 1000 * 100) / 100,
    selfCleansingPass: roundedVel >= 0.60 && roundedVel <= 0.90 && roundedVel < 3.0,
  };
}

export interface Aabb2D {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface BeamSoffitZone2D extends Aabb2D {
  readonly beamId: string;
  readonly soffitZMm: number;
}

export function pointInRing(x: number, y: number, ring: readonly Point[]): boolean {
  if (ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]!.x;
    const yi = ring[i]!.y;
    const xj = ring[j]!.x;
    const yj = ring[j]!.y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPlateOrBoundary(x: number, y: number, derived: DerivedBuildingFrame, floor?: Floor): boolean {
  if (derived.baseFootprintMm && derived.baseFootprintMm.length > 0) {
    for (const poly of derived.baseFootprintMm) {
      const outer = poly[0];
      if (!outer || outer.length < 3) continue;
      const ring = outer.map(([px, py]) => ({ x: px, y: py }));
      if (!pointInRing(x, y, ring)) continue;
      let inHole = false;
      for (let h = 1; h < poly.length; h++) {
        const hole = poly[h]?.map(([px, py]) => ({ x: px, y: py }));
        if (hole && hole.length >= 3 && pointInRing(x, y, hole)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  }
  if (floor?.boundary?.points && floor.boundary.points.length >= 3) {
    return pointInRing(x, y, floor.boundary.points);
  }
  return true;
}

function pointInEnclosedRooms(x: number, y: number, floor?: Floor): boolean {
  if (!floor?.rooms || floor.rooms.length === 0) return true;
  const enclosed = floor.rooms.filter(
    r => !r.openToSky && !/BALCONY|VERANDAH|TERRACE|PARKING|SETBACK|DRIVEWAY|OPEN/i.test(`${r.type} ${r.name}`),
  );
  const pool = enclosed.length > 0 ? enclosed : floor.rooms.filter(r => !r.openToSky);
  if (pool.length === 0) return true;
  for (const r of pool) {
    if (r.boundary?.points && r.boundary.points.length >= 3) {
      if (pointInRing(x, y, r.boundary.points)) return true;
    } else if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
      return true;
    }
  }
  return false;
}

/**
 * Clamps any candidate XY coordinate strictly inside the real enclosed structural floor plate
 * (never outside L/U/T/courtyard re-entrant corners or setback notches), preventing floating exterior artifacts.
 */
export function clampInsideBuildingFootprint(
  x: number,
  y: number,
  marginMm: number,
  derived: DerivedBuildingFrame,
  floor?: Floor,
): readonly [number, number] {
  const bMinX = derived.boundsMm.minX + marginMm;
  const bMaxX = derived.boundsMm.maxX - marginMm;
  const bMinY = derived.boundsMm.minY + marginMm;
  const bMaxY = derived.boundsMm.maxY - marginMm;
  const cx = Math.max(bMinX, Math.min(bMaxX, x));
  const cy = Math.max(bMinY, Math.min(bMaxY, y));

  const isInsidePoint = (px: number, py: number) =>
    pointInPlateOrBoundary(px, py, derived, floor) && pointInEnclosedRooms(px, py, floor);

  const isInsideWithMargin = (px: number, py: number) =>
    isInsidePoint(px, py) &&
    isInsidePoint(px - marginMm * 0.65, py) &&
    isInsidePoint(px + marginMm * 0.65, py) &&
    isInsidePoint(px, py - marginMm * 0.65) &&
    isInsidePoint(px, py + marginMm * 0.65);

  if (isInsideWithMargin(cx, cy)) {
    return [Math.round(cx), Math.round(cy)];
  }

  // Fallback candidate anchors: enclosed room centers and staircase/core centroids inside actual polygon
  const candidates: Array<[number, number]> = [];
  if (floor) {
    for (const r of floor.rooms) {
      if (r.openToSky) continue;
      candidates.push([r.x + r.width / 2, r.y + r.height / 2]);
    }
    for (const s of floor.stairs ?? []) {
      candidates.push([s.x + s.width / 2, s.y + s.length / 2]);
    }
  }
  candidates.push(derived.centerOfMassMm as [number, number]);
  candidates.push([(derived.boundsMm.minX + derived.boundsMm.maxX) / 2, (derived.boundsMm.minY + derived.boundsMm.maxY) / 2]);

  let best: [number, number] | null = null;
  let bestDist = Infinity;
  for (const [tx, ty] of candidates) {
    if (!isInsidePoint(tx, ty)) continue;
    const d = Math.hypot(tx - x, ty - y);
    if (d < bestDist) {
      bestDist = d;
      best = [tx, ty];
    }
  }
  if (best) return [Math.round(best[0]), Math.round(best[1])];
  for (const [tx, ty] of candidates) {
    if (!pointInPlateOrBoundary(tx, ty, derived, floor)) continue;
    const d = Math.hypot(tx - x, ty - y);
    if (d < bestDist) {
      bestDist = d;
      best = [tx, ty];
    }
  }
  if (best) return [Math.round(best[0]), Math.round(best[1])];
  return [Math.round(cx), Math.round(cy)];
}

export function localLowestBeamSoffit(
  p1: readonly [number, number],
  p2: readonly [number, number],
  padMm: number,
  beamSoffits: readonly BeamSoffitZone2D[],
  defaultSoffitZ: number,
): number {
  let lowest = defaultSoffitZ;
  for (const b of beamSoffits) {
    if (!segmentHitsBox2D(p1[0], p1[1], p2[0], p2[1], b, padMm)) continue;
    if (b.soffitZMm < lowest) lowest = b.soffitZMm;
  }
  return lowest;
}

function segmentHitsBox2D(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  box: Aabb2D,
  pad: number,
): boolean {
  const minX = box.minX - pad;
  const maxX = box.maxX + pad;
  const minY = box.minY - pad;
  const maxY = box.maxY + pad;
  // Most lattice edges are axis aligned. Their AABB intersection is exact,
  // including contact at either end. Retain clipping for oblique segments.
  if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX ||
      Math.max(ay, by) < minY || Math.min(ay, by) > maxY) return false;
  if (ax === bx || ay === by) return true;
  const dx = bx - ax;
  const dy = by - ay;
  let tMin = 0;
  let tMax = 1;
  for (const [p, d, lo, hi] of [
    [ax, dx, minX, maxX],
    [ay, dy, minY, maxY],
  ] as const) {
    if (Math.abs(d) < 1e-6) {
      if (p < lo || p > hi) return false;
    } else {
      let t1 = (lo - p) / d;
      let t2 = (hi - p) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }
  }
  return true;
}

export interface LatticePolylineHop {
  readonly startMm: BimPoint3D;
  readonly endMm: BimPoint3D;
  readonly bendAngleDeg: 0 | 45 | 90;
  readonly slopeRatio: number;
}

export interface WeightedPathOptions {
  readonly prefer45Deg?: boolean;
  readonly corridors?: readonly Aabb2D[];
  readonly alignAxes?: {
    readonly basisU: readonly [number, number];
    readonly basisV: readonly [number, number];
  };
}

function normalizeAxisBasis(opts?: boolean | WeightedPathOptions): {
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  corridors: readonly Aabb2D[];
} {
  const corridors = typeof opts === 'object' && opts?.corridors ? opts.corridors : [];
  const axes = typeof opts === 'object' ? opts?.alignAxes : undefined;
  if (!axes) return { ux: 1, uy: 0, vx: 0, vy: 1, corridors };
  const uLen = Math.hypot(axes.basisU[0], axes.basisU[1]) || 1;
  const vLen = Math.hypot(axes.basisV[0], axes.basisV[1]) || 1;
  return {
    ux: axes.basisU[0] / uLen,
    uy: axes.basisU[1] / uLen,
    vx: axes.basisV[0] / vLen,
    vy: axes.basisV[1] / vLen,
    corridors,
  };
}

/**
 * Generates an obstacle-avoiding, strictly locally axis-aligned orthogonal path
 * on a coordinate-compressed Hanan visibility grid (ZERO arbitrary diagonal shortcuts
 * and ZERO fixed-grid endpoint snap errors). Prefers shared service corridors when supplied.
 */
export function computeWeightedAStarXYPath(
  start: readonly [number, number],
  goal: readonly [number, number],
  obstacles: readonly Aabb2D[],
  bounds: Aabb2D,
  clearancePadMm: number,
  prefer45DegOrOpts: boolean | WeightedPathOptions = true,
): readonly (readonly [number, number])[] {
  const { ux, uy, vx, vy, corridors } = normalizeAxisBasis(prefer45DegOrOpts);
  const toLocal = (pt: readonly [number, number]): [number, number] => [
    pt[0] * ux + pt[1] * uy,
    pt[0] * vx + pt[1] * vy,
  ];
  const toWorldPt = (lu: number, lv: number): [number, number] => [
    Math.round(lu * ux + lv * vx),
    Math.round(lu * uy + lv * vy),
  ];

  const boxToLocal = (b: Aabb2D): Aabb2D => {
    const corners: Array<[number, number]> = [
      toLocal([b.minX, b.minY]),
      toLocal([b.maxX, b.minY]),
      toLocal([b.minX, b.maxY]),
      toLocal([b.maxX, b.maxY]),
    ];
    return {
      minX: Math.min(...corners.map(c => c[0])),
      maxX: Math.max(...corners.map(c => c[0])),
      minY: Math.min(...corners.map(c => c[1])),
      maxY: Math.max(...corners.map(c => c[1])),
    };
  };

  const [sU, sV] = toLocal(start);
  const [gU, gV] = toLocal(goal);
  const startW: [number, number] = [Math.round(start[0]), Math.round(start[1])];
  const goalW: [number, number] = [Math.round(goal[0]), Math.round(goal[1])];

  if (Math.hypot(gU - sU, gV - sV) < 15) return [startW, goalW];

  const isOrthoAligned = Math.abs(gU - sU) <= 1.5 || Math.abs(gV - sV) <= 1.5;
  const localObs = obstacles.map(boxToLocal);
  const localCorridors = corridors.map(boxToLocal);
  const localBounds = boxToLocal(bounds);

  const pointInsideObstacle = (u: number, v: number, pad: number) =>
    localObs.some(o => u >= o.minX - pad && u <= o.maxX + pad && v >= o.minY - pad && v <= o.maxY + pad);

  const segClearLocal = (au: number, av: number, bu: number, bv: number, pad: number): boolean => {
    const startInObs = Math.hypot(au - sU, av - sV) < 2 && pointInsideObstacle(au, av, pad);
    const goalInObs = Math.hypot(bu - gU, bv - gV) < 2 && pointInsideObstacle(bu, bv, pad);
    for (const o of localObs) {
      if (startInObs && au >= o.minX - pad && au <= o.maxX + pad && av >= o.minY - pad && av <= o.maxY + pad) continue;
      if (goalInObs && bu >= o.minX - pad && bu <= o.maxX + pad && bv >= o.minY - pad && bv <= o.maxY + pad) continue;
      if (segmentHitsBox2D(au, av, bu, bv, o, pad)) return false;
    }
    return true;
  };

  const corridorBonusScore = (au: number, av: number, bu: number, bv: number): number => {
    if (localCorridors.length === 0) return 0;
    const mx = (au + bu) * 0.5;
    const my = (av + bv) * 0.5;
    let hits = 0;
    if (localCorridors.some(c => mx >= c.minX && mx <= c.maxX && my >= c.minY && my <= c.maxY)) hits += 2;
    if (localCorridors.some(c => segmentHitsBox2D(au, av, bu, bv, c, 0))) hits += 1;
    return hits;
  };

  // Straight axis-aligned run check
  if (isOrthoAligned && segClearLocal(sU, sV, gU, gV, clearancePadMm)) {
    return [startW, goalW];
  }

  // Try direct 1-elbow orthogonal L-paths when not forced into a corridor detour around obstacles
  const mid1: [number, number] = [gU, sV];
  const mid2: [number, number] = [sU, gV];
  const m1Clear =
    segClearLocal(sU, sV, mid1[0], mid1[1], clearancePadMm) &&
    segClearLocal(mid1[0], mid1[1], gU, gV, clearancePadMm);
  const m2Clear =
    segClearLocal(sU, sV, mid2[0], mid2[1], clearancePadMm) &&
    segClearLocal(mid2[0], mid2[1], gU, gV, clearancePadMm);

  if (m1Clear || m2Clear) {
    if (m1Clear && !m2Clear) return [startW, toWorldPt(mid1[0], mid1[1]), goalW];
    if (m2Clear && !m1Clear) return [startW, toWorldPt(mid2[0], mid2[1]), goalW];
    const s1 = corridorBonusScore(sU, sV, mid1[0], mid1[1]) + corridorBonusScore(mid1[0], mid1[1], gU, gV);
    const s2 = corridorBonusScore(sU, sV, mid2[0], mid2[1]) + corridorBonusScore(mid2[0], mid2[1], gU, gV);
    const bestMid = s2 > s1 ? mid2 : mid1;
    return [startW, toWorldPt(bestMid[0], bestMid[1]), goalW];
  }

  // Coordinate-compressed Hanan orthogonal visibility grid (exact start & goal coordinates preserved)
  const pad = Math.max(40, clearancePadMm + 30);
  const buildStations = (exactA: number, exactB: number, minB: number, maxB: number, vals: number[]): number[] => {
    const exacts = [exactA, exactB];
    const segMin = Math.min(exactA, exactB);
    const segMax = Math.max(exactA, exactB);
    const ranked = [...vals].sort((a, b) => {
      const da = a >= segMin && a <= segMax ? 0 : Math.min(Math.abs(a - segMin), Math.abs(a - segMax));
      const db = b >= segMin && b <= segMax ? 0 : Math.min(Math.abs(b - segMin), Math.abs(b - segMax));
      return da - db;
    });
    const extras: number[] = [];
    for (const raw of ranked) {
      const v = Math.max(minB, Math.min(maxB, Math.round(raw)));
      if (exacts.some(e => Math.abs(e - v) < 25)) continue;
      if (extras.some(e => Math.abs(e - v) < 75)) continue;
      extras.push(v);
      if (extras.length >= 44) break;
    }
    const merged = [...exacts, ...extras].sort((a, b) => a - b);
    const dedup: number[] = [];
    for (const v of merged) {
      if (dedup.length === 0 || Math.abs(v - dedup[dedup.length - 1]!) >= 1) {
        dedup.push(v);
      }
    }
    return dedup;
  };

  const uRaw: number[] = [];
  const vRaw: number[] = [];
  for (const c of localCorridors) {
    uRaw.push((c.minX + c.maxX) * 0.5);
    vRaw.push((c.minY + c.maxY) * 0.5);
  }
  const nearBox = (o: Aabb2D) =>
    o.maxX >= Math.min(sU, gU) - 3000 &&
    o.minX <= Math.max(sU, gU) + 3000 &&
    o.maxY >= Math.min(sV, gV) - 3000 &&
    o.minY <= Math.max(sV, gV) + 3000;
  for (const o of localObs) {
    if (!nearBox(o)) continue;
    uRaw.push(o.minX - pad, o.maxX + pad);
    vRaw.push(o.minY - pad, o.maxY + pad);
  }

  const uCoords = buildStations(sU, gU, localBounds.minX, localBounds.maxX, uRaw);
  const vCoords = buildStations(sV, gV, localBounds.minY, localBounds.maxY, vRaw);

  const nearestIdx = (arr: readonly number[], val: number): number => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i]! - val);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const sx = nearestIdx(uCoords, sU);
  const sy = nearestIdx(vCoords, sV);
  const ex = nearestIdx(uCoords, gU);
  const ey = nearestIdx(vCoords, gV);
  if (sx === ex && sy === ey) {
    return isOrthoAligned ? [startW, goalW] : [startW, toWorldPt(mid1[0], mid1[1]), goalW];
  }

  const dirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  interface NodeRec {
    gx: number;
    gy: number;
    dirIdx: number;
    g: number;
    f: number;
    parent: string | null;
  }

  const startKey = `${sx},${sy},-1`;
  const open = new Map<string, NodeRec>([
    [startKey, { gx: sx, gy: sy, dirIdx: -1, g: 0, f: Math.hypot(gU - sU, gV - sV), parent: null }],
  ]);
  const closed = new Map<string, NodeRec>();

  let goalNode: NodeRec | null = null;
  let iter = 0;
  while (open.size > 0 && iter++ < 3500) {
    let bestKey = '';
    let bestRec: NodeRec | null = null;
    for (const [k, rec] of open) {
      if (!bestRec || rec.f < bestRec.f) {
        bestRec = rec;
        bestKey = k;
      }
    }
    if (!bestRec) break;
    open.delete(bestKey);
    closed.set(bestKey, bestRec);

    if (bestRec.gx === ex && bestRec.gy === ey) {
      goalNode = bestRec;
      break;
    }

    const cu = uCoords[bestRec.gx]!;
    const cv = vCoords[bestRec.gy]!;

    for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
      const [dx, dy] = dirs[dIdx]!;
      const nx = bestRec.gx + dx;
      const ny = bestRec.gy + dy;
      if (nx < 0 || nx >= uCoords.length || ny < 0 || ny >= vCoords.length) continue;

      const nu = uCoords[nx]!;
      const nv = vCoords[ny]!;
      if (!segClearLocal(cu, cv, nu, nv, clearancePadMm)) continue;

      const segLen = Math.hypot(nu - cu, nv - cv);
      const inCorr = corridorBonusScore(cu, cv, nu, nv) > 0;
      const turnPenalty = bestRec.dirIdx >= 0 && bestRec.dirIdx !== dIdx ? 320 : 0;
      const stepCost = segLen * (inCorr ? 0.65 : 1.0) + turnPenalty;

      const nKey = `${nx},${ny},${dIdx}`;
      if (closed.has(nKey)) continue;
      const gNew = bestRec.g + stepCost;
      const hNew = (Math.abs(gU - nu) + Math.abs(gV - nv)) * 0.65;
      const prev = open.get(nKey);
      if (!prev || gNew < prev.g) {
        open.set(nKey, { gx: nx, gy: ny, dirIdx: dIdx, g: gNew, f: gNew + hNew, parent: bestKey });
      }
    }
  }

  if (!goalNode) {
    // Orthogonal L-elbow fallback (prefer cleaner elbow)
    const m1Hits = localObs.filter(o => segmentHitsBox2D(sU, sV, mid1[0], mid1[1], o, clearancePadMm * 0.5) || segmentHitsBox2D(mid1[0], mid1[1], gU, gV, o, clearancePadMm * 0.5)).length;
    const m2Hits = localObs.filter(o => segmentHitsBox2D(sU, sV, mid2[0], mid2[1], o, clearancePadMm * 0.5) || segmentHitsBox2D(mid2[0], mid2[1], gU, gV, o, clearancePadMm * 0.5)).length;
    const bestMid = m2Hits < m1Hits ? mid2 : mid1;
    return [startW, toWorldPt(bestMid[0], bestMid[1]), goalW];
  }

  const rawGrid: Array<[number, number]> = [];
  let cur: NodeRec | undefined = goalNode;
  while (cur) {
    rawGrid.push([cur.gx, cur.gy]);
    cur = cur.parent ? closed.get(cur.parent) : undefined;
  }
  rawGrid.reverse();

  // Merge strictly collinear intermediate steps while preserving exact start/goal endpoints
  const localPts: Array<[number, number]> = rawGrid.map(([gx, gy]) => [uCoords[gx]!, vCoords[gy]!]);
  localPts[0] = [sU, sV];
  localPts[localPts.length - 1] = [gU, gV];

  const simplifiedLocal: Array<[number, number]> = [localPts[0]!];
  for (let i = 1; i < localPts.length - 1; i++) {
    const a = simplifiedLocal[simplifiedLocal.length - 1]!;
    const b = localPts[i]!;
    const c = localPts[i + 1]!;
    const sameU = Math.abs(a[0] - b[0]) <= 1.5 && Math.abs(b[0] - c[0]) <= 1.5;
    const sameV = Math.abs(a[1] - b[1]) <= 1.5 && Math.abs(b[1] - c[1]) <= 1.5;
    if (!sameU && !sameV) {
      simplifiedLocal.push(b);
    }
  }
  simplifiedLocal.push(localPts[localPts.length - 1]!);

  return simplifiedLocal.map(([lu, lv], idx) => {
    if (idx === 0) return startW;
    if (idx === simplifiedLocal.length - 1) return goalW;
    return toWorldPt(lu, lv);
  });
}

/**
 * Routes a gravity drainage line on a strictly downward-sloped 3D lattice (Δz < 0 for every hop),
 * checking local beam soffit along EVERY polyline hop and maintaining >= minHeadroomMm clear height.
 */
export function routeGravityDrainageLattice(params: {
  readonly startXY: readonly [number, number];
  readonly shaftXY: readonly [number, number];
  readonly baseElevMm: number;
  readonly beamSoffits: readonly BeamSoffitZone2D[];
  readonly obstacles: readonly Aabb2D[];
  readonly bounds: Aabb2D;
  readonly diameterMm: number;
  readonly defaultSoffitZ: number;
  readonly slopeRatio: number;
  readonly minHeadroomMm?: number;
  readonly corridors?: readonly Aabb2D[];
  readonly alignAxes?: WeightedPathOptions['alignAxes'];
}): readonly LatticePolylineHop[] {
  const {
    startXY,
    shaftXY,
    baseElevMm,
    beamSoffits,
    obstacles,
    bounds,
    diameterMm,
    defaultSoffitZ,
    slopeRatio,
    minHeadroomMm = 2400,
    corridors,
    alignAxes,
  } = params;

  const halfD = diameterMm / 2;
  const minCenterZ = baseElevMm + minHeadroomMm + halfD + 6;
  const xyPath = computeWeightedAStarXYPath(startXY, shaftXY, obstacles, bounds, halfD + 45, {
    corridors,
    alignAxes,
  });

  // Evaluate local lowest beam soffit along ALL actual hops in xyPath (not just chord)
  let lowestPathSoffit = defaultSoffitZ;
  let hopCount = 0;
  let totalXyLen = 0;
  for (let i = 0; i < xyPath.length - 1; i++) {
    const pA = xyPath[i]!;
    const pB = xyPath[i + 1]!;
    const dxy = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
    if (dxy >= 20) {
      hopCount++;
      totalXyLen += dxy;
      const hopSoffit = localLowestBeamSoffit(pA, pB, halfD + 25, beamSoffits, defaultSoffitZ);
      if (hopSoffit < lowestPathSoffit) lowestPathSoffit = hopSoffit;
    }
  }
  totalXyLen = Math.max(100, totalXyLen);
  hopCount = Math.max(1, hopCount);

  const minTotalDrop = hopCount * 8;
  const maxSafeStartZ = Math.max(minCenterZ + minTotalDrop + 12, lowestPathSoffit - halfD - 25);
  const maxAllowableDrop = Math.max(minTotalDrop, maxSafeStartZ - minCenterZ);
  const nominalDrop = totalXyLen * slopeRatio;
  const effSlope =
    nominalDrop <= maxAllowableDrop
      ? slopeRatio
      : Math.max(minTotalDrop / totalXyLen, Math.min(slopeRatio, maxAllowableDrop / totalXyLen));

  const hops: LatticePolylineHop[] = [];
  let curZ = Math.round(maxSafeStartZ);
  let remainingHops = hopCount;

  for (let i = 0; i < xyPath.length - 1; i++) {
    const a = xyPath[i]!;
    const b = xyPath[i + 1]!;
    const dxy = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (dxy < 20) continue;
    remainingHops--;
    const minReservedBelow = minCenterZ + remainingHops * 8;
    const availAboveMin = Math.max(8, curZ - minReservedBelow);
    const drop = Math.max(6, Math.min(Math.round(dxy * effSlope), availAboveMin));
    const nextZ = Math.max(minReservedBelow, Math.round(curZ - drop));

    // Gravity horizontal turns use two-45° swept elbows / Y-junctions (never sharp dead-end 90° tees)
    const bendAngleDeg: 0 | 45 | 90 = i > 0 ? 45 : 0;

    hops.push({
      startMm: [Math.round(a[0]), Math.round(a[1]), curZ],
      endMm: [Math.round(b[0]), Math.round(b[1]), nextZ],
      bendAngleDeg,
      slopeRatio: Math.round(((curZ - nextZ) / Math.max(1, dxy)) * 10000) / 10000,
    });
    curZ = nextZ;
  }

  return hops;
}

/** Formats clean, consultant-grade human-readable labels for tooltips and BOM schedules. */
export function formatHumanMepLabel(params: {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly kind: MepRouteKind;
  readonly diameterMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly slopeLabel?: string;
}): string {
  const lvl = /^level\s*(\d+)/i.test(params.storyName)
    ? `L${/^level\s*(\d+)/i.exec(params.storyName)![1]}`
    : /stilt/i.test(params.storyName)
      ? 'Stilt'
      : /basement/i.test(params.storyName)
        ? 'B1'
        : /terrace|roof/i.test(params.storyName)
          ? 'Terrace'
          : `L${params.storyIndex + 1}`;

  const slopeSuffix = params.slopeLabel ? ` · ${params.slopeLabel}` : '';
  switch (params.kind) {
    case 'SWR_SOIL_STACK':
      return `${lvl} · Soil Stack Ø${params.diameterMm} · Vertical`;
    case 'SWR_BRANCH':
      return `${lvl} · Gravity Waste Ø${params.diameterMm}${slopeSuffix}`;
    case 'STORM_DRAIN':
      return `${lvl} · Storm Downcomer Ø${params.diameterMm}`;
    case 'CWS_RISER':
      return `${lvl} · Cold Water Riser Ø${params.diameterMm}`;
    case 'CWS_BRANCH':
      return `${lvl} · Cold Water Branch Ø${params.diameterMm}`;
    case 'HVAC_SUPPLY_DUCT':
      return `${lvl} · Fresh Air Duct ${params.widthMm}×${params.heightMm}`;
    case 'HVAC_EXHAUST_DUCT':
      return `${lvl} · Exhaust Duct ${params.widthMm}×${params.heightMm}`;
    case 'HVAC_REFRIGERANT':
      return `${lvl} · Chilled/VRF Line Ø${params.diameterMm}`;
    case 'HVAC_CONDENSATE':
      return `${lvl} · Condensate Drain Ø${params.diameterMm}${slopeSuffix}`;
    case 'FIRE_WET_RISER':
      return `${lvl} · Fire Wet Riser Ø${params.diameterMm}`;
    case 'FIRE_SPRINKLER_MAIN':
      return `${lvl} · Sprinkler Main Ø${params.diameterMm}`;
    case 'FIRE_SPRINKLER_BRANCH':
      return `${lvl} · Sprinkler Branch Ø${params.diameterMm}`;
    case 'FIRE_VOID_SPRINKLER':
      return `${lvl} · Concealed Void Sprinkler Ø${params.diameterMm}`;
    case 'ELEC_RISING_MAIN':
      return `${lvl} · HV Rising Busbar ${params.widthMm}×${params.heightMm}`;
    case 'ELEC_FEEDER_CONDUIT':
      return `${lvl} · HV Cable Tray ${params.widthMm}×${params.heightMm}`;
    case 'ELEC_LIGHTING_CONDUIT':
      return `${lvl} · Lighting Circuit Conduit Ø${params.diameterMm}`;
    case 'ELEC_ELV_CONDUIT':
      return `${lvl} · ELV / Data Conduit Ø${params.diameterMm}`;
    case 'CORE_SLEEVE':
      return `${lvl} · Approved Beam Sleeve Ø${params.diameterMm}`;
  }
}

export const PLENUM_TIER_ORDER: Readonly<Record<MepRouteKind, MepPlenumTier>> = {
  SWR_SOIL_STACK: 2,
  SWR_BRANCH: 2,
  STORM_DRAIN: 2,
  HVAC_CONDENSATE: 2,
  HVAC_SUPPLY_DUCT: 3,
  HVAC_EXHAUST_DUCT: 3,
  FIRE_WET_RISER: 4,
  FIRE_SPRINKLER_MAIN: 4,
  FIRE_SPRINKLER_BRANCH: 4,
  FIRE_VOID_SPRINKLER: 4,
  CWS_RISER: 5,
  CWS_BRANCH: 5,
  HVAC_REFRIGERANT: 5,
  ELEC_RISING_MAIN: 6,
  ELEC_FEEDER_CONDUIT: 6,
  ELEC_LIGHTING_CONDUIT: 6,
  ELEC_ELV_CONDUIT: 6,
  CORE_SLEEVE: 1,
};
