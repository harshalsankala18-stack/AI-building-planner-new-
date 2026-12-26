import type {
  AccessPoint,
  Building,
  CanonicalFurnitureItem,
  CanonicalStaircase,
  Floor,
  NormalizedParcel,
  ParcelBuildableRegion,
  Point,
  Polygon,
} from '@ai-floor-planner/core';
import {
  largestInscribedRectInRegion,
  transformPointRigid,
  verifyPolygonInParcel,
  type ParcelContainmentResult,
} from '@ai-floor-planner/geometry-engine';

function bboxOfPts(pts: readonly Point[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function closestPointOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { x: a.x + t * dx, y: a.y + t * dy };
}

export interface AccessAllocationSummary {
  readonly mode: 'SEPARATE_GATES' | 'SHARED_BIDIRECTIONAL_GATE' | 'INFEASIBLE_SEPARATE_GATES';
  readonly frontageWidthMm: number;
  readonly requiredSeparateWidthMm: number;
  readonly sharedGateWidthMm?: number;
  readonly separateEntryExitFeasible: boolean;
  readonly securityCabinPlacement?: 'ROAD_EDGE' | 'INTERIOR_STEM_OFFSET';
  readonly reason: string;
}

interface PlacedAccessEdge {
  readonly edgeId: string;
  readonly a: Point;
  readonly b: Point;
  readonly ux: number;
  readonly uy: number;
  readonly len: number;
  readonly s: number;
  readonly width: number;
}

function projectAccessPointsToRoad(
  accessPoints: readonly AccessPoint[],
  parcel: NormalizedParcel,
  xPt: (p: Point) => Point,
  separateEntryExitLocked = false,
): { accessPoints: AccessPoint[]; allocation: AccessAllocationSummary; gateEdges: PlacedAccessEdge[] } {
  const primary = parcel.edges.filter((e) => e.role === 'primaryRoad');
  const secondary = parcel.edges.filter((e) => e.role === 'secondaryRoad');
  const roadEdges = [...primary, ...secondary];
  if (roadEdges.length === 0) {
    return {
      accessPoints: accessPoints.map((ap) => ({ ...ap, position: xPt(ap.position) })),
      allocation: {
        mode: 'SEPARATE_GATES',
        frontageWidthMm: 0,
        requiredSeparateWidthMm: 0,
        separateEntryExitFeasible: false,
        reason: 'No road edges defined on parcel.',
      },
      gateEdges: [],
    };
  }

  // Build usable road-edge descriptors (longest primary edges preferred first).
  const edgesInfo = roadEdges
    .map((e) => {
      const a = parcel.outerMm[e.start]!;
      const b = parcel.outerMm[e.end]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      return { e, a, b, dx, dy, len, ux: len > 1e-9 ? dx / len : 1, uy: len > 1e-9 ? dy / len : 0 };
    })
    .filter((ei) => ei.len > 1)
    .sort((p, q) => {
      const pr = p.e.role === 'primaryRoad' ? 0 : 1;
      const qr = q.e.role === 'primaryRoad' ? 0 : 1;
      return pr - qr || q.len - p.len;
    });

  const cornerPad = 300;
  const minGateGap = 500;
  const vehicleGates = accessPoints.filter((ap) => ap.id.includes('entry') || ap.id.includes('exit'));
  const totalVehicleNeed =
    vehicleGates.reduce((s, ap) => s + Math.max(0, ap.width || 0), 0) +
    2 * cornerPad +
    Math.max(0, vehicleGates.length - 1) * minGateGap;
  const maxPrimaryLen = edgesInfo[0]!.len;
  const totalRoadLen = edgesInfo.reduce((s, ei) => s + ei.len, 0);

  // If frontage cannot fit separate entry & exit vehicle gates simultaneously
  // (e.g. narrow flag-plot stem like P13 at 7,000 mm < 10,100 mm), emit one
  // explicit SHARED_BIDIRECTIONAL_GATE without overlapping/overflowing spans.
  const canFitSeparateOnSingleOrSplit =
    vehicleGates.length <= 1 ||
    maxPrimaryLen >= totalVehicleNeed - 1e-6 ||
    (edgesInfo.length >= 2 &&
      edgesInfo[0]!.len >= 4500 + 2 * cornerPad &&
      edgesInfo[1]!.len >= 4500 + 2 * cornerPad &&
      totalRoadLen >= totalVehicleNeed);

  if (!canFitSeparateOnSingleOrSplit && vehicleGates.length >= 2) {
    const ei = edgesInfo[0]!;
    if (separateEntryExitLocked) {
      return {
        accessPoints: [],
        allocation: {
          mode: 'INFEASIBLE_SEPARATE_GATES',
          frontageWidthMm: Math.round(maxPrimaryLen),
          requiredSeparateWidthMm: Math.round(totalVehicleNeed),
          separateEntryExitFeasible: false,
          reason: `Primary road frontage (${Math.round(maxPrimaryLen)} mm) is narrower than locked separate entry/exit gates plus clearances (${Math.round(totalVehicleNeed)} mm).`,
        },
        gateEdges: [],
      };
    }
    const maxSharedW = Math.max(3000, Math.floor((ei.len - 2 * cornerPad) / 100) * 100);
    const sharedW = Math.min(5000, maxSharedW);
    const s = ei.len / 2;
    const pos = { x: ei.a.x + s * ei.ux, y: ei.a.y + s * ei.uy };
    const sharedGate: AccessPoint = {
      id: 'acc_main_shared_gate',
      position: pos,
      width: sharedW,
      direction: parcel.primaryRoadDirection,
    };
    const cabin = accessPoints.find((ap) => ap.id.includes('cabin'));
    const cabinFits = cabin && ei.len >= sharedW + 2 * cornerPad + minGateGap + cabin.width;
    const out: AccessPoint[] = [sharedGate];
    if (cabin && cabinFits) {
      const cs = cornerPad + cabin.width / 2;
      out.push({
        ...cabin,
        position: { x: ei.a.x + cs * ei.ux, y: ei.a.y + cs * ei.uy },
        direction: parcel.primaryRoadDirection,
      });
    }
    return {
      accessPoints: out,
      allocation: {
        mode: 'SHARED_BIDIRECTIONAL_GATE',
        frontageWidthMm: Math.round(ei.len),
        requiredSeparateWidthMm: Math.round(totalVehicleNeed),
        sharedGateWidthMm: sharedW,
        separateEntryExitFeasible: false,
        ...(cabin ? { securityCabinPlacement: cabinFits ? 'ROAD_EDGE' : 'INTERIOR_STEM_OFFSET' } : {}),
        reason: `Primary road frontage (${Math.round(ei.len)} mm) is narrower than separate entry/exit gates plus clearances (${Math.round(totalVehicleNeed)} mm); allocated a single ${sharedW} mm shared bidirectional gate.`,
      },
      gateEdges: [{ edgeId: ei.e.id, a: ei.a, b: ei.b, ux: ei.ux, uy: ei.uy, len: ei.len, s, width: sharedW }],
    };
  }

  // Track occupied intervals [start, end] along each edge (in mm from edge start a).
  const occupied = new Map<string, Array<[number, number]>>();
  for (const ei of edgesInfo) occupied.set(ei.e.id, []);

  const fits = (intervals: Array<[number, number]>, s: number, hw: number, len: number) => {
    const lo = s - hw;
    const hi = s + hw;
    if (lo < cornerPad - 1e-6 || hi > len - cornerPad + 1e-6) return false;
    return intervals.every(([a, b]) => hi + minGateGap <= a || lo >= b + minGateGap);
  };

  // Prioritize main entry and exit vehicle gates before secondary/cabin gates.
  const order = accessPoints.map((ap, idx) => ({ ap, idx })).sort((p, q) => {
    const rank = (id: string) => (id.includes('entry') ? 0 : id.includes('exit') ? 1 : 2);
    return rank(p.ap.id) - rank(q.ap.id) || q.ap.width - p.ap.width;
  });

  const placed: AccessPoint[] = [];
  const gateEdges: PlacedAccessEdge[] = [];
  let cabinOffset = false;

  for (const { ap } of order) {
    const moved = xPt(ap.position);
    const hw = Math.max(0, (ap.width || 0) / 2);
    let chosen: { ei: (typeof edgesInfo)[number]; s: number; score: number } | null = null;

    for (const ei of edgesInfo) {
      const intervals = occupied.get(ei.e.id)!;
      const minS = cornerPad + hw;
      const maxS = ei.len - cornerPad - hw;
      if (maxS < minS) continue;

      const rawS = (moved.x - ei.a.x) * ei.ux + (moved.y - ei.a.y) * ei.uy;
      const targetS = Math.max(minS, Math.min(maxS, rawS));

      const cands = [targetS, minS, maxS];
      for (const [ia, ib] of intervals) {
        cands.push(ia - minGateGap - hw, ib + minGateGap + hw);
      }
      const best = cands
        .filter((s) => fits(intervals, s, hw, ei.len))
        .map((s) => ({
          s,
          dist: Math.abs(s - rawS) + (ei.e.role === 'primaryRoad' ? 0 : 1_000_000),
        }))
        .sort((u, v) => u.dist - v.dist)[0];

      if (best && (!chosen || best.dist < chosen.score)) {
        chosen = { ei, s: best.s, score: best.dist };
      }
    }

    if (chosen) {
      const intervals = occupied.get(chosen.ei.e.id)!;
      intervals.push([chosen.s - hw, chosen.s + hw]);
      intervals.sort((u, v) => u[0] - v[0]);
      placed.push({
        ...ap,
        position: {
          x: chosen.ei.a.x + chosen.s * chosen.ei.ux,
          y: chosen.ei.a.y + chosen.s * chosen.ei.uy,
        },
        direction: parcel.primaryRoadDirection,
      });
      if (ap.width >= 3000) {
        gateEdges.push({
          edgeId: chosen.ei.e.id,
          a: chosen.ei.a,
          b: chosen.ei.b,
          ux: chosen.ei.ux,
          uy: chosen.ei.uy,
          len: chosen.ei.len,
          s: chosen.s,
          width: ap.width,
        });
      }
    } else if (ap.id.includes('cabin')) {
      // Never force security cabin to overlap a road vehicle gate.
      cabinOffset = true;
    }
  }

  return {
    accessPoints: placed,
    allocation: {
      mode: 'SEPARATE_GATES',
      frontageWidthMm: Math.round(maxPrimaryLen),
      requiredSeparateWidthMm: Math.round(totalVehicleNeed),
      separateEntryExitFeasible: true,
      securityCabinPlacement: cabinOffset ? 'INTERIOR_STEM_OFFSET' : 'ROAD_EDGE',
      reason: 'Separate entry and exit gates placed without overlap inside usable road frontage.',
    },
    gateEdges,
  };
}

function makeRectPoly(x0: number, y0: number, x1: number, y1: number): Polygon {
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1), maxY = Math.max(y0, y1);
  return {
    points: [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ],
  };
}

function polyAreaAbs(pts: readonly Point[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/**
 * Synthesize parcel-contained, non-overlapping DRIVEWAY site zones connecting
 * the placed road vehicle gates directly to the stilt floor's usable perimeter
 * aprons. Every emitted rectangle strictly passes `verifyPolygonInParcel()`.
 */
function buildParcelDrivewayZones(
  stiltFloor: Floor | undefined,
  parcel: NormalizedParcel,
  xPoly: (p: Polygon) => Polygon,
  invPt: (p: Point) => Point,
  gateEdges: readonly PlacedAccessEdge[],
  accessPoints: readonly AccessPoint[],
): { zones: NonNullable<Building['site']['siteZones']>; accessPoints: AccessPoint[] } {
  if (!stiltFloor || gateEdges.length === 0) return { zones: [], accessPoints: [...accessPoints] };
  const hasBays = stiltFloor.rooms.some((r) => r.type === 'parking' && !(r.tags ?? []).includes('STILT_CIRCULATION'));
  if (!hasBays) return { zones: [], accessPoints: [...accessPoints] };

  const localStiltPts = stiltFloor.boundary.points.map(invPt);
  const sb = bboxOfPts(localStiltPts);
  const sx0 = sb.x, sy0 = sb.y, sx1 = sb.x + sb.width, sy1 = sb.y + sb.height;

  const insideParcel = (worldPoly: Polygon): boolean => {
    const chk = verifyPolygonInParcel(worldPoly, parcel);
    return chk.outsideAreaMm2 <= 0.5 && !chk.holeViolation && !chk.exclusionViolation && !chk.notchCrossed;
  };

  // Pick widest apron width in [3000..6000] mm (or up to maxW) strictly inside parcel.
  const fitStrip = (mkLocal: (w: number) => Polygon, maxW = 6000): { w: number; world: Polygon } | null => {
    const tryW = (w: number) => {
      const lp = mkLocal(w);
      const wp = xPoly(lp);
      return insideParcel(wp) ? wp : null;
    };
    const hiWorld = tryW(maxW);
    if (hiWorld) return { w: maxW, world: hiWorld };
    if (!tryW(3000)) return null;
    let lo = 3000, hi = maxW, best: { w: number; world: Polygon } = { w: 3000, world: tryW(3000)! };
    for (let i = 0; i < 10; i++) {
      const mid = Math.floor((lo + hi) / 2);
      const wp = tryW(mid);
      if (wp) {
        best = { w: mid, world: wp };
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return best;
  };

  const west = fitStrip((w) => makeRectPoly(sx0 - w, sy0, sx0, sy1));
  const east = fitStrip((w) => makeRectPoly(sx1, sy0, sx1 + w, sy1));
  const lw = west?.w ?? 0;
  const rw = east?.w ?? 0;

  const northFull = fitStrip((w) => makeRectPoly(sx0 - lw, sy0 - w, sx1 + rw, sy0));
  const north =
    northFull ??
    fitStrip((w) => makeRectPoly(sx0 - lw, sy0 - w, sx1, sy0)) ??
    fitStrip((w) => makeRectPoly(sx0, sy0 - w, sx1 + rw, sy0)) ??
    fitStrip((w) => makeRectPoly(sx0, sy0 - w, sx1, sy0));
  const southFull = fitStrip((w) => makeRectPoly(sx0 - lw, sy1, sx1 + rw, sy1 + w));
  const south =
    southFull ??
    fitStrip((w) => makeRectPoly(sx0 - lw, sy1, sx1, sy1 + w)) ??
    fitStrip((w) => makeRectPoly(sx0, sy1, sx1 + rw, sy1 + w)) ??
    fitStrip((w) => makeRectPoly(sx0, sy1, sx1, sy1 + w));
  // If south_drive still couldn't reach either side apron full-width (e.g. slanted
  // trapezoid corner on P04), also try adding a 3000 mm+ corner connector pocket
  // bridging south_drive into west_drive or east_drive inside the parcel.
  let southCornerBridge: Polygon | null = null;
  if (!southFull && south) {
    const eastCorner = rw >= 3000 ? xPoly(makeRectPoly(sx1, sy1, sx1 + Math.min(rw, south.w), sy1 + south.w)) : null;
    const westCorner = lw >= 3000 ? xPoly(makeRectPoly(sx0 - Math.min(lw, south.w), sy1, sx0, sy1 + south.w)) : null;
    if (eastCorner && insideParcel(eastCorner)) southCornerBridge = eastCorner;
    else if (westCorner && insideParcel(westCorner)) southCornerBridge = westCorner;
  }

  const zones: Array<NonNullable<Building['site']['siteZones']>[number]> = [];
  const pushZone = (id: string, name: string, world: Polygon) => {
    zones.push({
      id,
      kind: 'vehicle_circulation',
      regulatoryUse: 'DRIVEWAY',
      name,
      boundary: world,
      area: polyAreaAbs(world.points),
      accessLinks: ['road_main'],
      source: 'GENERATED',
      reviewStatus: 'REVIEWED',
    });
  };

  if (west) pushZone('site_zone_parcel_west_drive', 'Parcel West Driveway Apron', west.world);
  if (east) pushZone('site_zone_parcel_east_drive', 'Parcel East Driveway Apron', east.world);
  if (north) pushZone('site_zone_parcel_north_drive', 'Parcel North Cross Aisle', north.world);
  if (south) pushZone('site_zone_parcel_south_drive', 'Parcel South Cross Aisle', south.world);
  if (southCornerBridge) pushZone('site_zone_parcel_south_corner', 'Parcel South Corner Bridge', southCornerBridge);

  // Connect each placed road vehicle gate straight inward to the nearest valid apron.
  const apronLocalBoxes: Array<{ x0: number; y0: number; x1: number; y1: number; side: 'W' | 'E' | 'N' | 'S' }> = [];
  if (west) apronLocalBoxes.push({ x0: sx0 - west.w, y0: sy0, x1: sx0, y1: sy1, side: 'W' });
  if (east) apronLocalBoxes.push({ x0: sx1, y0: sy0, x1: sx1 + east.w, y1: sy1, side: 'E' });
  if (north) {
    const nx0 = northFull ? sx0 - lw : sx0;
    const nx1 = northFull ? sx1 + rw : sx1;
    apronLocalBoxes.push({ x0: nx0, y0: sy0 - north.w, x1: nx1, y1: sy0, side: 'N' });
  }
  if (south) {
    const bx0 = southFull ? sx0 - lw : sx0;
    const bx1 = southFull ? sx1 + rw : sx1;
    apronLocalBoxes.push({ x0: bx0, y0: sy1, x1: bx1, y1: sy1 + south.w, side: 'S' });
  }

  // Test inward normal orientation using parcel centroid.
  const pc = polyCentroid(parcel.outerMm);
  const updatedAps = accessPoints.map((ap) => ({ ...ap, position: { ...ap.position } }));
  const apronWorldPolys = apronLocalBoxes.map((b) => xPoly(makeRectPoly(b.x0, b.y0, b.x1, b.y1)));
  // Find the closest road-facing apron polygon so vehicle gates align squarely
  // with that apron instead of overlapping an unrelated rear/side apron.
  const findBestGateShift = (ge: PlacedAccessEdge, nx: number, ny: number): number | null => {
    const cornerPad = 300;
    const hw = ge.width / 2;
    let bestApron: Polygon | null = null;
    let bestDist = Infinity;
    for (const poly of apronWorldPolys) {
      let minD = Infinity;
      let maxD = -Infinity;
      for (const p of poly.points) {
        const d = (p.x - ge.a.x) * nx + (p.y - ge.a.y) * ny;
        if (d < minD) minD = d;
        if (d > maxD) maxD = d;
      }
      if (maxD > 0 && minD < bestDist) {
        bestDist = minD;
        bestApron = poly;
      }
    }
    if (!bestApron) return null;
    let minS = Infinity, maxS = -Infinity;
    for (const p of bestApron.points) {
      const s = (p.x - ge.a.x) * ge.ux + (p.y - ge.a.y) * ge.uy;
      if (s < minS) minS = s;
      if (s > maxS) maxS = s;
    }
    const lo = Math.max(cornerPad + hw, minS + hw);
    const hi = Math.min(ge.len - cornerPad - hw, maxS - hw);
    if (hi < lo) return null;
    return Math.max(lo, Math.min(hi, ge.s));
  };

  // Pre-seed ALL vehicle gate intervals per road edge so sliding one gate
  // never collides with another gate that has not yet been visited.
  const alignedGateEdges: PlacedAccessEdge[] = gateEdges.map((ge) => ({ ...ge }));
  const origGatePos = (ge: PlacedAccessEdge) => ({ x: ge.a.x + ge.s * ge.ux, y: ge.a.y + ge.s * ge.uy });
  const tryMoveAp = (oldP: Point, ge: PlacedAccessEdge, newS: number) => {
    const idx = updatedAps.findIndex(
      (ap) => ap.width >= 3000 && Math.hypot(ap.position.x - oldP.x, ap.position.y - oldP.y) < 1,
    );
    if (idx >= 0) {
      updatedAps[idx] = {
        ...updatedAps[idx]!,
        position: { x: ge.a.x + newS * ge.ux, y: ge.a.y + newS * ge.uy },
      };
    }
  };
  for (let gi = 0; gi < alignedGateEdges.length; gi++) {
    const ge = alignedGateEdges[gi]!;
    const gp = origGatePos(ge);
    let nx = -ge.uy, ny = ge.ux;
    if ((pc.x - gp.x) * nx + (pc.y - gp.y) * ny < 0) { nx = -nx; ny = -ny; }
    const desired = findBestGateShift(ge, nx, ny);
    const hw = ge.width / 2;
    const cornerPad = 300, minGap = 500;
    const otherVehicles: Array<[number, number]> = alignedGateEdges
      .filter((o, oi) => oi !== gi && o.edgeId === ge.edgeId)
      .map((o) => [o.s - o.width / 2, o.s + o.width / 2]);
    const cabinSpans: Array<[number, number]> = updatedAps
      .filter((ap) => ap.width < 3000)
      .map((ap) => {
        const s = (ap.position.x - ge.a.x) * ge.ux + (ap.position.y - ge.a.y) * ge.uy;
        const d = Math.abs((ap.position.x - ge.a.x) * nx + (ap.position.y - ge.a.y) * ny);
        return d < 2 ? ([s - ap.width / 2, s + ap.width / 2] as [number, number]) : null;
      })
      .filter((v): v is [number, number] => v !== null);
    const fitsAt = (s: number) => {
      if (s - hw < cornerPad - 1e-6 || s + hw > ge.len - cornerPad + 1e-6) return false;
      return [...otherVehicles, ...cabinSpans].every(([a, b]) => s + hw + minGap <= a || s - hw >= b + minGap);
    };
    if (desired !== null && Math.abs(desired - ge.s) > 100) {
      const cands = [desired];
      for (const step of [500, 1000, 2000, 4000, 5000, 6000, 8000, 12000]) {
        cands.push(desired + step, desired - step);
      }
      const picked = cands.find(fitsAt);
      if (picked !== undefined) {
        tryMoveAp(gp, ge, picked);
        alignedGateEdges[gi] = { ...ge, s: picked };
      }
    }
  }

  const stiltWorld = stiltFloor.boundary.points;
  const pointInAnyApron = (pt: Point) => apronWorldPolys.some((poly) => pointInPolyInclusive(pt, poly.points));

  alignedGateEdges.forEach((ge, idx) => {
    const gp = { x: ge.a.x + ge.s * ge.ux, y: ge.a.y + ge.s * ge.uy };
    const lgp = invPt(gp);
    let nx = -ge.uy, ny = ge.ux;
    if ((pc.x - gp.x) * nx + (pc.y - gp.y) * ny < 0) { nx = -nx; ny = -ny; }
    const lEndA = invPt({ x: ge.a.x, y: ge.a.y });
    const lEndB = invPt({ x: ge.b.x, y: ge.b.y });
    const lEdgeHorizontal = Math.abs(lEndB.y - lEndA.y) <= Math.abs(lEndB.x - lEndA.x);
    const hw = Math.min(3000, Math.max(1500, ge.width / 2));

    let connected = false;
    // Prefer exact orthogonal connector in the building's local frame (touches gate edge flush).
    if (lEdgeHorizontal && Math.abs(lEndB.y - lEndA.y) < 5) {
      const roadY = (lEndA.y + lEndB.y) / 2;
      const fromBottom = roadY >= sy1;
      const fromTop = roadY <= sy0;
      if (fromBottom || fromTop) {
        const yEdge = fromBottom ? sy1 + (south?.w ?? 0) : sy0 - (north?.w ?? 0);
        const cx = Math.max(Math.min(lEndA.x, lEndB.x) + hw, Math.min(Math.max(lEndA.x, lEndB.x) - hw, lgp.x));
        const corr = xPoly(makeRectPoly(cx - hw, roadY, cx + hw, yEdge));
        if (insideParcel(corr)) {
          pushZone(`site_zone_parcel_gate_conn_${idx}`, `Road Gate Connector ${idx + 1}`, corr);
          connected = true;
          const minX = Math.min(cx - hw, sx0 - lw);
          const maxX = Math.max(cx + hw, sx1 + rw);
          if (fromBottom && south) {
            const bridge = xPoly(makeRectPoly(minX, sy1, maxX, sy1 + south.w));
            if (insideParcel(bridge)) {
              const si = zones.findIndex((z) => z.id === 'site_zone_parcel_south_drive');
              if (si >= 0) zones[si] = { ...zones[si]!, boundary: bridge, area: polyAreaAbs(bridge.points) };
            }
          } else if (fromTop && north) {
            const bridge = xPoly(makeRectPoly(minX, sy0 - north.w, maxX, sy0));
            if (insideParcel(bridge)) {
              const ni = zones.findIndex((z) => z.id === 'site_zone_parcel_north_drive');
              if (ni >= 0) zones[ni] = { ...zones[ni]!, boundary: bridge, area: polyAreaAbs(bridge.points) };
            }
          }
        }
      }
    } else if (!lEdgeHorizontal && Math.abs(lEndB.x - lEndA.x) < 5) {
      const roadX = (lEndA.x + lEndB.x) / 2;
      const fromRight = roadX >= sx1;
      const fromLeft = roadX <= sx0;
      if (fromRight || fromLeft) {
        const xEdge = fromRight ? sx1 + (east?.w ?? 0) : sx0 - (west?.w ?? 0);
        const cy = Math.max(Math.min(lEndA.y, lEndB.y) + hw, Math.min(Math.max(lEndA.y, lEndB.y) - hw, lgp.y));
        const corr = xPoly(makeRectPoly(roadX, cy - hw, xEdge, cy + hw));
        if (insideParcel(corr)) {
          pushZone(`site_zone_parcel_gate_conn_${idx}`, `Road Gate Connector ${idx + 1}`, corr);
          connected = true;
          const minY = Math.min(cy - hw, sy0 - (northFull ? north!.w : 0));
          const maxY = Math.max(cy + hw, sy1 + (southFull ? south!.w : 0));
          if (fromRight && east) {
            const bridge = xPoly(makeRectPoly(sx1, minY, sx1 + east.w, maxY));
            if (insideParcel(bridge)) {
              const ei = zones.findIndex((z) => z.id === 'site_zone_parcel_east_drive');
              if (ei >= 0) zones[ei] = { ...zones[ei]!, boundary: bridge, area: polyAreaAbs(bridge.points) };
            }
          } else if (fromLeft && west) {
            const bridge = xPoly(makeRectPoly(sx0 - west.w, minY, sx0, maxY));
            if (insideParcel(bridge)) {
              const wi = zones.findIndex((z) => z.id === 'site_zone_parcel_west_drive');
              if (wi >= 0) zones[wi] = { ...zones[wi]!, boundary: bridge, area: polyAreaAbs(bridge.points) };
            }
          }
        }
      }
    }

    // Skewed road edges (e.g. P04): ray-march along the road edge's inward
    // normal until the corridor reaches an apron polygon cleanly while staying
    // strictly inside the parcel and clear of the stilt floor body.
    if (!connected && apronWorldPolys.length > 0) {
      let maxDepth = 0;
      for (const poly of apronWorldPolys) {
        for (const p of poly.points) {
          const proj = (p.x - gp.x) * nx + (p.y - gp.y) * ny;
          if (proj > maxDepth) maxDepth = proj;
        }
      }
      for (let depth = 3000; depth <= Math.min(maxDepth + 2000, 40000); depth += 250) {
        const probe = { x: gp.x + nx * depth, y: gp.y + ny * depth };
        if (!pointInAnyApron(probe)) continue;
        const p0 = { x: gp.x - ge.ux * hw, y: gp.y - ge.uy * hw };
        const p1 = { x: gp.x + ge.ux * hw, y: gp.y + ge.uy * hw };
        const p2 = { x: p1.x + nx * depth, y: p1.y + ny * depth };
        const p3 = { x: p0.x + nx * depth, y: p0.y + ny * depth };
        const corr: Polygon = { points: [p0, p1, p2, p3] };
        if (!insideParcel(corr)) continue;
        if (
          pointInPolyInclusive(p2, stiltWorld) ||
          pointInPolyInclusive(p3, stiltWorld) ||
          pointInPolyInclusive(probe, stiltWorld)
        ) {
          continue;
        }
        pushZone(`site_zone_parcel_gate_conn_${idx}`, `Road Gate Connector ${idx + 1}`, corr);
        connected = true;
        break;
      }
    }
  });

  return { zones, accessPoints: updatedAps };
}

export interface RigidPlacementMatrices {
  readonly isIdentity: boolean;
  readonly isOrthogonalOrIdentity: boolean;
  readonly angleRad: number;
  readonly angleDeg: number;
  readonly cardinalQuarterTurn: boolean;
  readonly forwardPt: (p: Point) => Point;
  readonly inversePt: (p: Point) => Point;
  readonly forwardPoly: (poly: Polygon) => Polygon;
  readonly inversePoly: (poly: Polygon) => Polygon;
}

/**
 * Exact forward & inverse rigid-transform helpers for buildings carrying
 * `metadata.placementTransform`. Cardinal angles (0/90/180/270) use exact
 * integer trig; inverse only snaps < 1e-3 mm IEEE-754 noise so real >= 1 mm
 * displacements remain un-snapped and fail validation.
 */
export function getRigidPlacementTransform(building: Building): RigidPlacementMatrices | null {
  const ptMeta = (
    building.metadata as
      | { placementTransform?: { pivotMm: Point; angleRad: number; translateMm: Point } }
      | undefined
  )?.placementTransform;
  if (!ptMeta) return null;
  const { pivotMm, angleRad, translateMm } = ptMeta;
  const eps = 1e-9;
  const normFwd = ((angleRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const isZero = Math.abs(normFwd) < eps || Math.abs(normFwd - 2 * Math.PI) < eps;
  const is90 = Math.abs(normFwd - Math.PI / 2) < eps;
  const is180 = Math.abs(normFwd - Math.PI) < eps;
  const is270 = Math.abs(normFwd - (3 * Math.PI) / 2) < eps;
  const isOrthogonalOrIdentity = isZero || is90 || is180 || is270;
  const isIdentity =
    isZero && Math.abs(translateMm.x) < 1e-6 && Math.abs(translateMm.y) < 1e-6;
  const [cf, sf] = isZero ? [1, 0] : is90 ? [0, 1] : is180 ? [-1, 0] : is270 ? [0, -1] : [Math.cos(angleRad), Math.sin(angleRad)];
  // Inverse rotation matrix of R(angle) is R(-angle): [cf, -sf]
  const ci = cf;
  const si = -sf;
  // Curved bay vertices can legitimately be within 0.001 mm of
  // integers. Rounding those points shears the adjoining long edges.
  const snap = (v: number) => (Math.abs(v - Math.round(v)) < 1e-7 ? Math.round(v) : v);
  const forwardPt = (p: Point): Point => {
    if (isIdentity) return p;
    const dx = p.x - pivotMm.x;
    const dy = p.y - pivotMm.y;
    return {
      x: pivotMm.x + dx * cf - dy * sf + translateMm.x,
      y: pivotMm.y + dx * sf + dy * cf + translateMm.y,
    };
  };
  const inversePt = (p: Point): Point => {
    if (isIdentity) return p;
    const dx = p.x - translateMm.x - pivotMm.x;
    const dy = p.y - translateMm.y - pivotMm.y;
    return {
      x: snap(pivotMm.x + dx * ci - dy * si),
      y: snap(pivotMm.y + dx * si + dy * ci),
    };
  };
  const forwardPoly = (poly: Polygon): Polygon => (isIdentity ? poly : { points: poly.points.map(forwardPt) });
  const inversePoly = (poly: Polygon): Polygon => (isIdentity ? poly : { points: poly.points.map(inversePt) });
  return {
    isIdentity,
    isOrthogonalOrIdentity,
    angleRad,
    angleDeg: (angleRad * 180) / Math.PI,
    cardinalQuarterTurn: is90 || is270,
    forwardPt,
    inversePt,
    forwardPoly,
    inversePoly,
  };
}

/**
 * Shared exact inverse rigid transform for pulling a rigidly placed floor back
 * into its canonical orthogonal local frame during Euclidean-invariant audits
 * (area ledger, window adjacency, room depth, service stack site matching).
 * Only snaps < 1e-7 mm float noise; any real 1+ mm world edit passes through
 * un-snapped and fails validation.
 */
export function unplaceFloorIfRigid(floor: Floor, building: Building): Floor {
  const pt = getRigidPlacementTransform(building);
  if (!pt || pt.isIdentity) return floor;
  const inv = pt.inversePt;
  const invPoly = pt.inversePoly;
  return {
    ...floor,
    boundary: invPoly(floor.boundary),
    ...(floor.envelopeBoundary ? { envelopeBoundary: invPoly(floor.envelopeBoundary) } : {}),
    ...(floor.voidBoundaries ? { voidBoundaries: floor.voidBoundaries.map(invPoly) } : {}),
    ...(floor.apartmentUnits
      ? { apartmentUnits: floor.apartmentUnits.map((u) => ({ ...u, boundary: invPoly(u.boundary) })) }
      : {}),
    rooms: floor.rooms.map((r) => {
      const boundary = invPoly(r.boundary);
      const bb = bboxOfPts(boundary.points);
      return { ...r, boundary, x: bb.x, y: bb.y, width: bb.width, height: bb.height };
    }),
    walls: floor.walls.map((w) => ({ ...w, startPoint: inv(w.startPoint), endPoint: inv(w.endPoint) })),
    doors: floor.doors.map((d) => ({ ...d, position: inv(d.position) })),
    windows: floor.windows.map((w) => ({ ...w, position: inv(w.position) })),
    columns: floor.columns.map((c) => ({
      ...c,
      position: inv(c.position),
      ...(c.orientationDeg !== undefined
        ? { orientationDeg: ((c.orientationDeg - pt.angleDeg) % 180 + 180) % 180 }
        : {}),
    })),
    ...(floor.beams
      ? {
          beams: floor.beams.map((b) => ({
            ...b,
            startPoint: inv(b.startPoint),
            endPoint: inv(b.endPoint),
          })),
        }
      : {}),
    stairs: floor.stairs.map((st) => {
      const boundary = invPoly(st.boundary);
      const bb = bboxOfPts(boundary.points);
      return { ...st, x: bb.x, y: bb.y, boundary };
    }),
  };
}

function pointInPolyInclusive(pt: Point, poly: readonly Point[]): boolean {
  // Edge proximity check (<= 2 mm tolerance counts as inside boundary)
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = closestPointOnSegment(pt, a, b);
    if (Math.hypot(c.x - pt.x, c.y - pt.y) <= 2.0) return true;
  }
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x, yi = poly[i]!.y;
    const xj = poly[j]!.x, yj = poly[j]!.y;
    const intersect = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / ((yj - yi) || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polyCentroid(pts: readonly Point[]): Point {
  let sx = 0, sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  const n = pts.length || 1;
  return { x: sx / n, y: sy / n };
}

/**
 * Union/envelope polygons covering a floor's occupied building footprint:
 * floor boundary, envelopeBoundary, apartmentUnits, and every non-recess room boundary.
 */
export function floorFootprintPolygons(floor: Floor): Polygon[] {
  const polys: Polygon[] = [];
  if (floor.boundary?.points?.length >= 3) polys.push(floor.boundary);
  for (const rm of floor.rooms || []) {
    if (rm.tags?.includes('recess:perimeter')) continue;
    if (rm.boundary?.points?.length >= 3) polys.push(rm.boundary);
  }
  return polys;
}

/** Apply an exact rigid 2D transformation (rotation about pivot + translation) to a Polygon. */
export function transformPolygonRigid(
  poly: Polygon,
  pivot: Point,
  angleRad: number,
  translate: Point,
): Polygon {
  return { points: poly.points.map((p) => transformPointRigid(p, pivot, angleRad, translate)) };
}

function transformFurnitureItem(
  it: CanonicalFurnitureItem,
  xPt: (p: Point) => Point,
  angleDeg: number,
): CanonicalFurnitureItem {
  const c = xPt({ x: it.xMm + it.widthMm / 2, y: it.yMm + it.depthMm / 2 });
  const localRot = ((it.rotationDeg ?? 0) % 360 + 360) % 360;
  // Match auto-furnish-apartment.ts furnitureFootprintPolygon contract:
  // cardinal rotations (0/90/180/270) store pre-swapped widthMm/depthMm;
  // non-orthogonal rotations store unswapped dimensions and rotate around center.
  const wasCardinal =
    Math.abs(localRot) < 1e-6 ||
    Math.abs(localRot - 90) < 1e-6 ||
    Math.abs(localRot - 180) < 1e-6 ||
    Math.abs(localRot - 270) < 1e-6 ||
    Math.abs(localRot - 360) < 1e-6;
  const wasSwapped = wasCardinal && (Math.abs(localRot - 90) < 1e-6 || Math.abs(localRot - 270) < 1e-6);
  const baseW = wasSwapped ? it.depthMm : it.widthMm;
  const baseD = wasSwapped ? it.widthMm : it.depthMm;

  const rawNewRot = ((localRot + angleDeg) % 360 + 360) % 360;
  const epsDeg = 1e-4;
  const snappedCardinal =
    Math.abs(rawNewRot) < epsDeg || Math.abs(rawNewRot - 360) < epsDeg
      ? 0
      : Math.abs(rawNewRot - 90) < epsDeg
        ? 90
        : Math.abs(rawNewRot - 180) < epsDeg
          ? 180
          : Math.abs(rawNewRot - 270) < epsDeg
            ? 270
            : null;
  const newRot = snappedCardinal !== null ? snappedCardinal : rawNewRot;
  const swapOut = snappedCardinal === 90 || snappedCardinal === 270;
  const outW = swapOut ? baseD : baseW;
  const outD = swapOut ? baseW : baseD;
  const nx = c.x - outW / 2;
  const ny = c.y - outD / 2;

  return {
    ...it,
    xMm: nx,
    yMm: ny,
    widthMm: outW,
    depthMm: outD,
    ...(it.positionMm ? { positionMm: { x: nx, y: ny, z: it.positionMm.z } } : {}),
    ...(it.dimensionsMm
      ? { dimensionsMm: { width: outW, depth: outD, height: it.dimensionsMm.height } }
      : {}),
    rotationDeg: newRot,
  };
}

function transformCanonicalStaircase(
  cs: CanonicalStaircase,
  xPt: (p: Point) => Point,
  xPoly: (poly: Polygon) => Polygon,
): CanonicalStaircase {
  return {
    ...cs,
    polygon: xPoly(cs.polygon),
    ...(cs.flight1 ? { flight1: xPoly(cs.flight1) } : {}),
    ...(cs.flight2 ? { flight2: xPoly(cs.flight2) } : {}),
    ...(cs.midLanding ? { midLanding: xPoly(cs.midLanding) } : {}),
    ...(cs.floorLanding ? { floorLanding: xPoly(cs.floorLanding) } : {}),
    ...(cs.accessEdge
      ? {
          accessEdge: {
            ...cs.accessEdge,
            startPoint: xPt(cs.accessEdge.startPoint),
            endPoint: xPt(cs.accessEdge.endPoint),
          },
        }
      : {}),
  };
}

/**
 * Rigidly translate + rotate EVERY canonical geometric entity of a Building
 * (floors, envelopeBoundary, apartmentUnits, voidBoundaries, rooms + balconyCurve,
 * walls, doors, windows + corner endpoints, columns + orientationDeg, beams,
 * stairs, canonicalStaircases, floor & top-level furniture including positionMm,
 * MEP engineering, and site accessPoints) into a target parcel's world frame.
 */
export function applyRigidTransformToBuilding(
  building: Building,
  parcel: NormalizedParcel,
  regions: readonly ParcelBuildableRegion[],
  pivot: Point,
  angleRad: number,
  translate: Point,
): Building {
  const isIdentity =
    Math.abs(angleRad) < 1e-9 &&
    Math.abs(translate.x) < 1e-6 &&
    Math.abs(translate.y) < 1e-6;
  // Exact cardinal trig eliminates 6.12e-17 drift on 90/180/270-degree placements.
  const normAng = ((angleRad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const eps = 1e-9;
  const [cosA, sinA] =
    Math.abs(normAng) < eps || Math.abs(normAng - 2 * Math.PI) < eps
      ? [1, 0]
      : Math.abs(normAng - Math.PI / 2) < eps
        ? [0, 1]
        : Math.abs(normAng - Math.PI) < eps
          ? [-1, 0]
          : Math.abs(normAng - (3 * Math.PI) / 2) < eps
            ? [0, -1]
            : [Math.cos(angleRad), Math.sin(angleRad)];
  const xPt = (p: Point): Point => {
    if (isIdentity) return p;
    const dx = p.x - pivot.x;
    const dy = p.y - pivot.y;
    return {
      x: pivot.x + dx * cosA - dy * sinA + translate.x,
      y: pivot.y + dx * sinA + dy * cosA + translate.y,
    };
  };
  const xPoly = (poly: Polygon): Polygon => (isIdentity ? poly : { points: poly.points.map(xPt) });
  const angleDeg = (angleRad * 180) / Math.PI;

  const floors: Floor[] = building.floors.map((fl) => {
    if (isIdentity) return fl;
    return {
      ...fl,
      boundary: xPoly(fl.boundary),
      ...(fl.envelopeBoundary ? { envelopeBoundary: xPoly(fl.envelopeBoundary) } : {}),
      ...(fl.voidBoundaries ? { voidBoundaries: fl.voidBoundaries.map(xPoly) } : {}),
      ...(fl.apartmentUnits
        ? {
            apartmentUnits: fl.apartmentUnits.map((u) => ({
              ...u,
              boundary: xPoly(u.boundary),
            })),
          }
        : {}),
      rooms: fl.rooms.map((rm) => {
        const boundary = xPoly(rm.boundary);
        const bb = bboxOfPts(boundary.points);
        return {
          ...rm,
          x: bb.x,
          y: bb.y,
          width: bb.width,
          height: bb.height,
          rotation: ((rm.rotation ?? 0) + angleDeg + 360) % 360,
          boundary,
          ...(rm.balconyCurve
            ? {
                balconyCurve: {
                  ...rm.balconyCurve,
                  arcs: rm.balconyCurve.arcs.map((arc) => ({
                    ...arc,
                    start: xPt(arc.start),
                    end: xPt(arc.end),
                    center: xPt(arc.center),
                    mid: xPt(arc.mid),
                  })),
                },
              }
            : {}),
        };
      }),
      walls: fl.walls.map((w) => ({
        ...w,
        startPoint: xPt(w.startPoint),
        endPoint: xPt(w.endPoint),
      })),
      doors: fl.doors.map((d) => ({
        ...d,
        position: xPt(d.position),
      })),
      windows: fl.windows.map((w) => ({
        ...w,
        position: xPt(w.position),
        ...(w.cornerPoint ? { cornerPoint: xPt(w.cornerPoint) } : {}),
        ...(w.legAEnd ? { legAEnd: xPt(w.legAEnd) } : {}),
        ...(w.legBEnd ? { legBEnd: xPt(w.legBEnd) } : {}),
      })),
      columns: fl.columns.map((c) => ({
        ...c,
        position: xPt(c.position),
        ...(c.orientationDeg !== undefined
          ? { orientationDeg: ((c.orientationDeg + angleDeg) % 180 + 180) % 180 }
          : {}),
      })),
      ...(fl.beams
        ? {
            beams: fl.beams.map((b) => ({
              ...b,
              startPoint: xPt(b.startPoint),
              endPoint: xPt(b.endPoint),
            })),
          }
        : {}),
      stairs: fl.stairs.map((st) => {
        const boundary = xPoly(st.boundary);
        const bb = bboxOfPts(boundary.points);
        return {
          ...st,
          x: bb.x,
          y: bb.y,
          boundary,
        };
      }),
      ...(fl.canonicalStaircases
        ? {
            canonicalStaircases: fl.canonicalStaircases.map((cs) => transformCanonicalStaircase(cs, xPt, xPoly)),
          }
        : {}),
      ...(fl.furniture
        ? {
            furniture: fl.furniture.map((it) => transformFurnitureItem(it, xPt, angleDeg)),
          }
        : {}),
    };
  });

  // Transform top-level duplicated collections identically (canonical parity).
  const topFurniture =
    !isIdentity && building.furniture
      ? building.furniture.map((it) => transformFurnitureItem(it, xPt, angleDeg))
      : building.furniture;
  const topBeams =
    !isIdentity && building.beams
      ? building.beams.map((b) => ({
          ...b,
          startPoint: xPt(b.startPoint),
          endPoint: xPt(b.endPoint),
        }))
      : building.beams;
  const topCanonicalStaircases =
    !isIdentity && building.canonicalStaircases
      ? building.canonicalStaircases.map((cs) => transformCanonicalStaircase(cs, xPt, xPoly))
      : building.canonicalStaircases;

  const cardinalQuarterTurn = Math.abs(cosA) < eps && Math.abs(Math.abs(sinA) - 1) < eps;
  const mep = building.mepEngineering
    ? {
        ...building.mepEngineering,
        verticalStacks: isIdentity
          ? building.mepEngineering.verticalStacks
          : (building.mepEngineering.verticalStacks ?? []).map((st) => {
              const hw = st.widthMm / 2;
              const hd = st.depthMm / 2;
              const localBoundary = st.boundary ?? {
                points: [
                  { x: st.position.x - hw, y: st.position.y - hd },
                  { x: st.position.x + hw, y: st.position.y - hd },
                  { x: st.position.x + hw, y: st.position.y + hd },
                  { x: st.position.x - hw, y: st.position.y + hd },
                ],
              };
              const worldBoundary = xPoly(localBoundary);
              return {
                ...st,
                position: xPt(st.position),
                widthMm: cardinalQuarterTurn ? st.depthMm : st.widthMm,
                depthMm: cardinalQuarterTurn ? st.widthMm : st.depthMm,
                boundary: worldBoundary,
              };
            }),
        floors: building.mepEngineering.floors.map((mf) =>
          isIdentity
            ? mf
            : {
                ...mf,
                symbols: mf.symbols.map((s) => ({
                  ...s,
                  position: xPt(s.position),
                  ...(cardinalQuarterTurn && s.widthMm !== undefined && s.depthMm !== undefined
                    ? { widthMm: s.depthMm, depthMm: s.widthMm }
                    : {}),
                })),
                runs: mf.runs.map((r) => ({ ...r, points: r.points.map(xPt) })),
                ceilings: mf.ceilings.map((c) => ({
                  ...c,
                  outline: c.outline.map(xPt),
                  ...(c.gridLines
                    ? { gridLines: c.gridLines.map(([a, b]) => [xPt(a), xPt(b)] as const) }
                    : {}),
                })),
                cantileverBeams: mf.cantileverBeams.map((b) => ({
                  ...b,
                  start: xPt(b.start),
                  end: xPt(b.end),
                })),
              },
        ),
      }
    : building.mepEngineering;

  const invPt = (p: Point): Point => {
    if (isIdentity) return p;
    const dx = p.x - translate.x - pivot.x;
    const dy = p.y - translate.y - pivot.y;
    return {
      x: pivot.x + dx * cosA + dy * sinA,
      y: pivot.y - dx * sinA + dy * cosA,
    };
  };

  const separateEntryExitLocked = Boolean(
    (building.metadata as { generationBrief?: { separateEntryExitLocked?: boolean } } | undefined)
      ?.generationBrief?.separateEntryExitLocked,
  );
  const {
    accessPoints: projectedAccessPoints,
    allocation: accessAllocation,
    gateEdges,
  } = projectAccessPointsToRoad(building.site.accessPoints ?? [], parcel, xPt, separateEntryExitLocked);

  // Transform real parking/amenity zones (never synthetic rectangle 'setback' zones)
  // and retain those whose polygon stays inside the outer parcel boundary.
  const retainedZones = (building.site.siteZones ?? [])
    .filter((z) => parcel.isAxisAlignedRectangle || z.kind !== 'setback')
    .map((z) => (isIdentity ? z : { ...z, boundary: xPoly(z.boundary) }))
    .filter((z) => {
      if (parcel.isAxisAlignedRectangle) return true;
      return z.boundary?.points?.every((p) => pointInPolyInclusive(p, parcel.outerMm)) ?? false;
    });

  // For non-rectangular parcels, replace partial clipped legacy DRIVEWAY zones
  // with a parcel-contained perimeter driveway loop connected directly to the
  // placed road gates.
  const stiltFloor = floors.find((f) => f.floorUse === 'STILT_PARKING' || (f.level === 0 && f.floorUse !== 'BASEMENT'));
  const driveResult = !parcel.isAxisAlignedRectangle
    ? buildParcelDrivewayZones(stiltFloor, parcel, xPoly, invPt, gateEdges, projectedAccessPoints)
    : { zones: [], accessPoints: projectedAccessPoints };
  const siteZones = driveResult.zones.length > 0
    ? [...retainedZones.filter((z) => z.regulatoryUse !== 'DRIVEWAY'), ...driveResult.zones]
    : retainedZones;
  const finalAccessPoints = driveResult.accessPoints;

  return {
    ...building,
    metadata: {
      ...building.metadata,
      accessAllocation,
      ...(isIdentity
        ? {}
        : {
            placementTransform: {
              pivotMm: { x: pivot.x, y: pivot.y },
              angleRad,
              translateMm: { x: translate.x, y: translate.y },
              siteGeometryHash: parcel.siteGeometryHash,
            },
          }),
    } as Building['metadata'],
    site: {
      ...building.site,
      plotWidth: parcel.bboxMm.width,
      plotDepth: parcel.bboxMm.height,
      plotArea: parcel.netParcelAreaMm2,
      plotBoundary: { points: parcel.outerMm.map((p) => ({ x: p.x, y: p.y })) },
      orientation: parcel.northAngleDeg,
      roadFacing: parcel.primaryRoadDirection,
      plotShape: parcel.isAxisAlignedRectangle ? building.site.plotShape : ('irregular' as any),
      accessPoints: finalAccessPoints,
      siteZones,
      parcel,
      siteRevision: parcel.siteRevision,
      siteGeometryHash: parcel.siteGeometryHash,
      buildableRegions: regions,
    },
    floors,
    ...(topFurniture ? { furniture: topFurniture } : {}),
    ...(topBeams ? { beams: topBeams } : {}),
    ...(topCanonicalStaircases ? { canonicalStaircases: topCanonicalStaircases } : {}),
    ...(mep ? { mepEngineering: mep } : {}),
  };
}

export interface ApartmentOwnershipCheckResult {
  readonly consistent: boolean;
  readonly unitBoundariesOutsideFloor: number;
  readonly disjointAssignedKitchens: number;
  readonly positionVsXYOver1mm: number;
  readonly positionMmOutsideRoomOver1mm: number;
  readonly issues: readonly string[];
}

/**
 * Independent check of canonical hierarchical ownership consistency:
 *  - Every apartmentUnit boundary lies within its host floor boundary (vertices inside <= 2 mm).
 *  - Every assigned kitchen centroid lies within its owning apartmentUnit boundary.
 *  - Every furniture item's duplicated positionMm matches (xMm, yMm) within 1 mm.
 *  - Every floor-level furniture positionMm centre stays inside its host room bbox (or polygon) within 1 mm tolerance.
 */
export function verifyApartmentOwnershipConsistency(building: Building): ApartmentOwnershipCheckResult {
  let unitBoundariesOutsideFloor = 0;
  let disjointAssignedKitchens = 0;
  let positionVsXYOver1mm = 0;
  let positionMmOutsideRoomOver1mm = 0;
  const issues: string[] = [];

  for (const fl of building.floors) {
    const floorPts = fl.boundary?.points ?? [];
    const unitMap = new Map<string, Polygon>();
    for (const u of fl.apartmentUnits ?? []) {
      unitMap.set(u.id, u.boundary);
      if (floorPts.length >= 3 && u.boundary?.points?.length >= 3) {
        const outside = u.boundary.points.some((p) => !pointInPolyInclusive(p, floorPts));
        if (outside) {
          unitBoundariesOutsideFloor++;
          issues.push(`${fl.id}: apartmentUnit ${u.id} extends outside floor boundary`);
        }
      }
    }

    const roomMap = new Map<string, (typeof fl.rooms)[number]>();
    for (const rm of fl.rooms ?? []) {
      roomMap.set(rm.id, rm);
      if (rm.type === 'kitchen' && rm.unitId && unitMap.has(rm.unitId)) {
        const uPts = unitMap.get(rm.unitId)!.points;
        const c = polyCentroid(rm.boundary?.points ?? []);
        if (uPts.length >= 3 && !pointInPolyInclusive(c, uPts)) {
          disjointAssignedKitchens++;
          issues.push(`${fl.id}: kitchen ${rm.id} centroid disjoint from apartmentUnit ${rm.unitId}`);
        }
      }
    }

    for (const it of fl.furniture ?? []) {
      if (it.positionMm) {
        if (Math.abs(it.positionMm.x - it.xMm) > 1.0 || Math.abs(it.positionMm.y - it.yMm) > 1.0) {
          positionVsXYOver1mm++;
        }
        const rm = roomMap.get(it.roomId);
        if (rm && rm.boundary?.points?.length >= 3) {
          const cx = it.positionMm.x + it.widthMm / 2;
          const cy = it.positionMm.y + it.depthMm / 2;
          if (!pointInPolyInclusive({ x: cx, y: cy }, rm.boundary.points)) {
            positionMmOutsideRoomOver1mm++;
          }
        }
      }
    }
  }

  // Also check top-level duplicated furniture list for positionMm parity
  for (const it of building.furniture ?? []) {
    if (it.positionMm) {
      if (Math.abs(it.positionMm.x - it.xMm) > 1.0 || Math.abs(it.positionMm.y - it.yMm) > 1.0) {
        positionVsXYOver1mm++;
      }
    }
  }

  if (positionVsXYOver1mm > 0) issues.push(`${positionVsXYOver1mm} furniture items have positionMm != (xMm, yMm)`);
  if (positionMmOutsideRoomOver1mm > 0) issues.push(`${positionMmOutsideRoomOver1mm} furniture positionMm centres fall outside host room`);

  return {
    consistent:
      unitBoundariesOutsideFloor === 0 &&
      disjointAssignedKitchens === 0 &&
      positionVsXYOver1mm === 0 &&
      positionMmOutsideRoomOver1mm === 0,
    unitBoundariesOutsideFloor,
    disjointAssignedKitchens,
    positionVsXYOver1mm,
    positionMmOutsideRoomOver1mm,
    issues,
  };
}

/**
 * Verify EVERY floor, apartmentUnit, non-recess room, and stair of a building
 * fits strictly inside the authoritative parcel.
 * Accumulates ALL violations — a later polygon with lower setback surplus NEVER
 * overwrites an earlier polygon's outside area, hole, exclusion, or notch violation.
 */
export function verifyBuildingInParcel(
  building: Building,
  parcel: NormalizedParcel,
): {
  allInside: boolean;
  worstOutsideAreaMm2: number;
  minEdgeMarginSurplusMm: number;
  violatingFloorIds: string[];
  violatingEdgeIds: string[];
  floorChecks: Record<string, ParcelContainmentResult>;
} {
  let allInside = true;
  let worstOutsideAreaMm2 = 0;
  let minEdgeMarginSurplusMm = Infinity;
  const violatingFloorIds: string[] = [];
  const edgeSet = new Set<string>();
  const floorChecks: Record<string, ParcelContainmentResult> = {};

  for (const fl of building.floors) {
    const polys: Polygon[] = [...floorFootprintPolygons(fl)];
    for (const u of fl.apartmentUnits ?? []) {
      if (u.boundary?.points?.length >= 3) polys.push(u.boundary);
    }
    for (const st of fl.stairs ?? []) {
      if (st.boundary?.points?.length >= 3) polys.push(st.boundary);
    }
    if (polys.length === 0) continue;

    let floorInside = true;
    let floorMaxOutside = 0;
    let floorMinSurplus = Infinity;
    let floorHoleViolation = false;
    let floorExclusionViolation = false;
    let floorNotchCrossed = false;
    const floorEdgeSet = new Set<string>();

    for (const poly of polys) {
      const chk = verifyPolygonInParcel(poly, parcel);
      if (!chk.inside) floorInside = false;
      if (chk.outsideAreaMm2 > floorMaxOutside) floorMaxOutside = chk.outsideAreaMm2;
      if (chk.minEdgeMarginSurplusMm < floorMinSurplus) floorMinSurplus = chk.minEdgeMarginSurplusMm;
      if (chk.holeViolation) floorHoleViolation = true;
      if (chk.exclusionViolation) floorExclusionViolation = true;
      if (chk.notchCrossed) floorNotchCrossed = true;
      chk.violatingEdgeIds.forEach((e) => floorEdgeSet.add(e));
    }

    const agg: ParcelContainmentResult = {
      inside: floorInside,
      outsideAreaMm2: floorMaxOutside,
      minEdgeMarginSurplusMm: Number.isFinite(floorMinSurplus) ? floorMinSurplus : 0,
      violatingEdgeIds: [...floorEdgeSet],
      holeViolation: floorHoleViolation,
      exclusionViolation: floorExclusionViolation,
      notchCrossed: floorNotchCrossed,
    };
    floorChecks[fl.id] = agg;

    if (!agg.inside) {
      allInside = false;
      violatingFloorIds.push(fl.id);
      agg.violatingEdgeIds.forEach((e) => edgeSet.add(e));
    }
    if (agg.outsideAreaMm2 > worstOutsideAreaMm2) worstOutsideAreaMm2 = agg.outsideAreaMm2;
    if (agg.minEdgeMarginSurplusMm < minEdgeMarginSurplusMm) minEdgeMarginSurplusMm = agg.minEdgeMarginSurplusMm;
  }

  return {
    allInside,
    worstOutsideAreaMm2,
    minEdgeMarginSurplusMm: Number.isFinite(minEdgeMarginSurplusMm) ? minEdgeMarginSurplusMm : 0,
    violatingFloorIds,
    violatingEdgeIds: [...edgeSet],
    floorChecks,
  };
}

/**
 * Find ranked adaptive rectangular buildable spans inside all road-accessible
 * buildable components of a parcel (0°, 90°, north-aligned, dominant edge angles).
 */
export function rankedAdaptiveSpansForParcel(
  parcel: NormalizedParcel,
  regions: readonly ParcelBuildableRegion[],
) {
  const usable = regions.filter((r) => r.hasRoadAccess);
  const angleSet = new Set<number>([0]);
  const northAng = Math.atan2(parcel.northVectorXY.y, parcel.northVectorXY.x) - Math.PI / 2;
  angleSet.add(northAng);
  for (const e of parcel.edges) {
    const a = parcel.outerMm[e.start]!;
    const b = parcel.outerMm[e.end]!;
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    angleSet.add(ang);
  }
  const candidates = [];
  for (const reg of usable) {
    for (const ang of angleSet) {
      const rect = largestInscribedRectInRegion(reg, ang);
      if (rect && rect.width >= 10_000 && rect.height >= 10_000) {
        candidates.push(rect);
      }
    }
  }
  candidates.sort((a, b) => b.areaMm2 - a.areaMm2);
  return candidates;
}

type AdaptiveSpan=ReturnType<typeof rankedAdaptiveSpansForParcel>[number];
type ApartmentConfig=import('@ai-floor-planner/core').MultiSheetApartmentConfig;

/** Produce the same bounded programme in browser and API. Outer land remains
 * authoritative and must be rechecked after moving the candidate. */
export function configForInscribedSpan(source:ApartmentConfig,span:AdaptiveSpan) {
  const adaptedCfg: ApartmentConfig = {
    ...source,
    parcel: undefined,
    siteParcel: undefined,
    plotBoundary: undefined,
    plotWidthMm: Math.floor(span.width),
    plotDepthMm: Math.floor(span.height),
    setbacksMm: { front: 0, rear: 0, left: 0, right: 0 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  };
  return adaptedCfg;
}

export function placeInInscribedSpan(adaptedSynth:Building,parcel:NormalizedParcel,regions:readonly ParcelBuildableRegion[],span:AdaptiveSpan) {
  const aPts = adaptedSynth.floors.flatMap((fl) => floorFootprintPolygons(fl)).flatMap((p) => p.points);
  if (!aPts.length) return undefined;
  const aMinX = Math.min(...aPts.map((p) => p.x));
  const aMaxX = Math.max(...aPts.map((p) => p.x));
  const aMinY = Math.min(...aPts.map((p) => p.y));
  const aMaxY = Math.max(...aPts.map((p) => p.y));
  const aPivot = { x: (aMinX + aMaxX) / 2, y: (aMinY + aMaxY) / 2 };
  const spanWorldCenter = {
    x: span.worldPoly.points.reduce((s, p) => s + p.x, 0) / span.worldPoly.points.length,
    y: span.worldPoly.points.reduce((s, p) => s + p.y, 0) / span.worldPoly.points.length,
  };
  const placed = applyRigidTransformToBuilding(
    adaptedSynth,
    parcel,
    regions,
    aPivot,
    span.angleRad,
    { x: spanWorldCenter.x - aPivot.x, y: spanWorldCenter.y - aPivot.y },
  );
  return placed;
}
