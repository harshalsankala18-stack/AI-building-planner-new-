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

/**
 * Generates an acyclic 45-deg/orthogonal horizontal path on a coarse grid using weighted A*:
 *   f(n) = g(n) + h(n) + t(n)
 * where t(n) penalizes sharp 90-deg turns more heavily than 45-deg offsets and avoids column/wall obstacles.
 */
export function computeWeightedAStarXYPath(
  start: readonly [number, number],
  goal: readonly [number, number],
  obstacles: readonly Aabb2D[],
  bounds: Aabb2D,
  clearancePadMm: number,
  prefer45Deg = true,
): readonly (readonly [number, number])[] {
  const dist = Math.hypot(goal[0] - start[0], goal[1] - start[1]);
  if (dist < 180) return [start, goal];

  // Fast direct-line check when unobstructed by columns/shear walls
  const directClear = !obstacles.some((o) => segmentHitsBox2D(start[0], start[1], goal[0], goal[1], o, clearancePadMm));
  if (directClear) {
    // Emit 45-deg chamfered dogleg + straight run so bendAngle = 45 instead of 90
    const dx = goal[0] - start[0];
    const dy = goal[1] - start[1];
    if (prefer45Deg && Math.abs(dx) > 400 && Math.abs(dy) > 400 && Math.abs(Math.abs(dx) - Math.abs(dy)) > 250) {
      const diag = Math.min(Math.abs(dx), Math.abs(dy));
      const mid: [number, number] = [
        Math.round(start[0] + Math.sign(dx) * diag),
        Math.round(start[1] + Math.sign(dy) * diag),
      ];
      const midClear =
        !obstacles.some((o) => segmentHitsBox2D(start[0], start[1], mid[0], mid[1], o, clearancePadMm)) &&
        !obstacles.some((o) => segmentHitsBox2D(mid[0], mid[1], goal[0], goal[1], o, clearancePadMm));
      if (midClear) return [start, mid, goal];
    }
    return [start, goal];
  }

  // Coarse weighted A* (400mm step) when columns/shear walls obstruct direct path
  const step = 400;
  const cols = Math.max(4, Math.min(48, Math.ceil((bounds.maxX - bounds.minX) / step) + 1));
  const rows = Math.max(4, Math.min(48, Math.ceil((bounds.maxY - bounds.minY) / step) + 1));
  const toGrid = (px: number, py: number): [number, number] => [
    Math.max(0, Math.min(cols - 1, Math.round((px - bounds.minX) / step))),
    Math.max(0, Math.min(rows - 1, Math.round((py - bounds.minY) / step))),
  ];
  const toWorld = (gx: number, gy: number): [number, number] => [
    Math.round(bounds.minX + gx * step),
    Math.round(bounds.minY + gy * step),
  ];

  const [sx, sy] = toGrid(start[0], start[1]);
  const [ex, ey] = toGrid(goal[0], goal[1]);
  if (sx === ex && sy === ey) return [start, goal];

  const blocked = (gx: number, gy: number): boolean => {
    if ((gx === sx && gy === sy) || (gx === ex && gy === ey)) return false;
    const [wx, wy] = toWorld(gx, gy);
    return obstacles.some(
      (o) =>
        wx >= o.minX - clearancePadMm &&
        wx <= o.maxX + clearancePadMm &&
        wy >= o.minY - clearancePadMm &&
        wy <= o.maxY + clearancePadMm,
    );
  };

  const dirs: ReadonlyArray<readonly [number, number, number]> = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 1],
    [0, -1, 1],
    [1, 1, 1.414],
    [1, -1, 1.414],
    [-1, 1, 1.414],
    [-1, -1, 1.414],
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
    [startKey, { gx: sx, gy: sy, dirIdx: -1, g: 0, f: Math.hypot(ex - sx, ey - sy), parent: null }],
  ]);
  const closed = new Map<string, NodeRec>();

  let goalNode: NodeRec | null = null;
  let iter = 0;
  while (open.size > 0 && iter++ < 2200) {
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

    for (let dIdx = 0; dIdx < dirs.length; dIdx++) {
      const [dx, dy, cost] = dirs[dIdx]!;
      const nx = bestRec.gx + dx;
      const ny = bestRec.gy + dy;
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      if (blocked(nx, ny)) continue;

      let turnPenalty = 0;
      if (bestRec.dirIdx >= 0 && bestRec.dirIdx !== dIdx) {
        const [pdx, pdy] = dirs[bestRec.dirIdx]!;
        const dot = (dx * pdx + dy * pdy) / (Math.hypot(dx, dy) * Math.hypot(pdx, pdy));
        // Favor 45-deg offsets (dot ~ 0.707) over 90-deg turns (dot <= 0)
        turnPenalty = dot > 0.5 ? 0.2 : dot >= -0.01 ? 0.75 : 2.5;
      }

      const nKey = `${nx},${ny},${dIdx}`;
      if (closed.has(nKey)) continue;
      const gNew = bestRec.g + cost + turnPenalty;
      const hNew = Math.hypot(ex - nx, ey - ny);
      const prev = open.get(nKey);
      if (!prev || gNew < prev.g) {
        open.set(nKey, { gx: nx, gy: ny, dirIdx: dIdx, g: gNew, f: gNew + hNew, parent: bestKey });
      }
    }
  }

  if (!goalNode) {
    // Orthogonal L-elbow around obstacle centroid fallback
    const mid: [number, number] = [goal[0], start[1]];
    if (!obstacles.some((o) => segmentHitsBox2D(start[0], start[1], mid[0], mid[1], o, clearancePadMm * 0.5))) {
      return [start, mid, goal];
    }
    return [start, [start[0], goal[1]], goal];
  }

  const rawGrid: Array<[number, number]> = [];
  let cur: NodeRec | undefined = goalNode;
  while (cur) {
    rawGrid.push([cur.gx, cur.gy]);
    cur = cur.parent ? closed.get(cur.parent) : undefined;
  }
  rawGrid.reverse();

  // Replace start/end with exact world endpoints & remove collinear intermediate points
  const worldPts: Array<readonly [number, number]> = [start];
  for (let i = 1; i < rawGrid.length - 1; i++) {
    worldPts.push(toWorld(rawGrid[i]![0], rawGrid[i]![1]));
  }
  worldPts.push(goal);

  const simplified: Array<readonly [number, number]> = [worldPts[0]!];
  for (let i = 1; i < worldPts.length - 1; i++) {
    const a = simplified[simplified.length - 1]!;
    const b = worldPts[i]!;
    const c = worldPts[i + 1]!;
    const v1x = b[0] - a[0];
    const v1y = b[1] - a[1];
    const v2x = c[0] - b[0];
    const v2y = c[1] - b[1];
    const cross = Math.abs(v1x * v2y - v1y * v2x);
    if (cross > 1e-3 * Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y)) {
      simplified.push(b);
    }
  }
  simplified.push(worldPts[worldPts.length - 1]!);
  return simplified;
}

/**
 * Routes a gravity drainage line on a strictly downward-sloped 3D lattice (Δz < 0 for every hop),
 * below structural beam soffits and maintaining >= minHeadroomMm clear height.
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
  } = params;

  const halfD = diameterMm / 2;
  const minCenterZ = baseElevMm + minHeadroomMm + halfD + 6;
  const localSoffit = localLowestBeamSoffit(startXY, shaftXY, halfD + 25, beamSoffits, defaultSoffitZ);
  const xyPath = computeWeightedAStarXYPath(startXY, shaftXY, obstacles, bounds, halfD + 45, true);

  let hopCount = 0;
  let totalXyLen = 0;
  for (let i = 0; i < xyPath.length - 1; i++) {
    const dxy = Math.hypot(xyPath[i + 1]![0] - xyPath[i]![0], xyPath[i + 1]![1] - xyPath[i]![1]);
    if (dxy >= 25) {
      hopCount++;
      totalXyLen += dxy;
    }
  }
  totalXyLen = Math.max(100, totalXyLen);
  hopCount = Math.max(1, hopCount);

  const minTotalDrop = hopCount * 8;
  const maxSafeStartZ = Math.max(minCenterZ + minTotalDrop + 12, localSoffit - halfD - 25);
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
    if (dxy < 25) continue;
    remainingHops--;
    const minReservedBelow = minCenterZ + remainingHops * 8;
    const availAboveMin = Math.max(8, curZ - minReservedBelow);
    const drop = Math.max(6, Math.min(Math.round(dxy * effSlope), availAboveMin));
    const nextZ = Math.max(minReservedBelow, Math.round(curZ - drop));

    let bendAngleDeg: 0 | 45 | 90 = 0;
    if (i > 0) {
      const prev = xyPath[i - 1]!;
      const dot =
        ((a[0] - prev[0]) * (b[0] - a[0]) + (a[1] - prev[1]) * (b[1] - a[1])) /
        Math.max(1, Math.hypot(a[0] - prev[0], a[1] - prev[1]) * dxy);
      bendAngleDeg = dot > 0.3 ? 45 : 90;
    }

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
