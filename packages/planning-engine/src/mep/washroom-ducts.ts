import { RoomType, type Building, type Floor, type Point, type Room } from '@ai-floor-planner/core';
import { createRect, evaluateVerticalOpeningContinuity, hardeningOverlapArea } from '@ai-floor-planner/geometry-engine';
import { isSharedDuct, serviceStackSites } from './service-stack-placement';

export interface WashroomDuct {
  bathId: string;
  ductId?: string;
  stackId?: string;
  status: 'adjacent' | 'remote' | 'unresolved';
  position?: Point;
  widthMm?: number;
  depthMm?: number;
}

/** Require a real common edge, including on angled or concave footprints. */
export function bordersDuct(bath: Room, duct: Room): boolean {
  const a = bath.boundary.points, b = duct.boundary.points;
  return a.some((p, i) => {
    const q = a[(i + 1) % a.length]!;
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length < 200) return false;
    const dx = (q.x - p.x) / length, dy = (q.y - p.y) / length;
    return b.some((s, j) => {
      const t = b[(j + 1) % b.length]!;
      const along = [s, t].map(v => (v.x - p.x) * dx + (v.y - p.y) * dy);
      return [s, t].every(v => Math.abs((v.x - p.x) * dy - (v.y - p.y) * dx) < 0.001) &&
        Math.min(length, Math.max(...along)) - Math.max(0, Math.min(...along)) >= 200;
    });
  });
}

export function siteDuct(floor: Floor, box: { x: number; y: number; w: number; h: number; boundary?: import('@ai-floor-planner/core').Polygon }) {
  const slot = box.boundary ?? createRect(box.x, box.y, box.w, box.h);
  return floor.rooms.find(r => isSharedDuct(r) &&
    hardeningOverlapArea(r.boundary, slot) >= box.w * box.h - 0.001);
}

/** The duct stays common area. A reservation constrains the serving stack,
 * without making any part of the shaft private carpet. */
export function ductServes(duct: Room, bath: Room): boolean {
  const tag = duct.tags?.find(t => t.startsWith('shaft:serves:'));
  return !tag || (!!bath.unitId && tag === 'shaft:serves:' + bath.unitId);
}

const same = (p?: Point, q?: Point) => !!p && !!q && Math.hypot(p.x - q.x, p.y - q.y) <= 1e-3;

/** Read the stored plan only. A PS symbol or an adjacent window does not
 * prove a soil connection. Reconcile endpoints against the current clear
 * sites, slab checks and collector, including for reopened old projects. */
export function describeWashroomDucts(building: Building, floor: Floor): WashroomDuct[] {
  const baths = floor.rooms.filter(r => r.type === RoomType.Bathroom || String(r.type) === 'common_toilet');
  if (!baths.length) return [];
  const mep = building.mepEngineering;
  const stacks = mep?.verticalStacks ?? [];
  const levels = building.floors.filter(f => f.level >= 0 && f.floorUse !== 'ROOF' &&
    !/TERRACE|ROOF/i.test(f.name)).sort((a,b) => a.level - b.level);
  const sites = serviceStackSites(building, levels, stacks.length);
  const crossings = sites.length ? evaluateVerticalOpeningContinuity(building).crossings : [];
  const runs = mep?.floors.find(f => f.floorId === floor.id)?.runs ?? [];
  const stilt = levels.find(f => f.floorUse === 'STILT_PARKING' || /STILT/i.test(f.name));
  const collectors = mep?.floors.find(f => f.floorId === stilt?.id)?.runs.filter(r => r.kind === 'SP') ?? [];
  return baths.map(bath => {
    const nearby = floor.rooms.find(r => isSharedDuct(r) && bordersDuct(bath, r));
    const missing: WashroomDuct = { bathId: bath.id, status: 'unresolved', ductId: nearby?.id };
    const soil = runs.filter(r => r.kind === 'SP' && r.roomId === bath.id);
    if (soil.length !== 1 || soil[0]!.points.length < 2) return missing;
    const end = soil[0]!.points.at(-1);
    const hits = stacks.filter(s => same(s.position, end));
    if (hits.length !== 1 || runs.some(r => r.kind === 'SP' && r.roomId !== bath.id && same(r.points.at(-1), end))) return missing;
    const stack = hits[0]!;
    if (stack.unresolvedShaft) return missing;
    const site = sites.find(s =>
      Math.hypot(s.x + s.w / 2 - stack.position.x, s.y + s.h / 2 - stack.position.y) <= 1e-3 &&
      Math.abs(s.w - stack.widthMm) <= 1e-3 &&
      Math.abs(s.h - stack.depthMm) <= 1e-3);
    const duct = site && siteDuct(floor, site);
    if (!duct || !ductServes(duct,bath) || !stack.floorIds.includes(floor.id) ||
        levels.some(f => !stack.floorIds.includes(f.id))) return missing;
    if (stilt && (!stack.terminatesAtStiltCollector || !collectors.some(c => c.points.some(p => same(p,end))))) return missing;
    const through = crossings.filter(c => c.id === stack.id && c.kind === 'SHAFT');
    if (through.length !== levels.length - 1 || through.some(c => c.status !== 'VERIFIED_CLEAR')) return missing;
    return { bathId: bath.id, ductId: duct.id, stackId: stack.id, position: stack.position,
      widthMm: stack.widthMm, depthMm: stack.depthMm, status: bordersDuct(bath, duct) ? 'adjacent' : 'remote' };
  });
}

export interface ServiceRouteAudit {
  readonly status: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
  readonly totalBaths: number;
  readonly unresolvedBaths: number;
  readonly pipes: number;
  readonly endpointMismatches: number;
  readonly voidRuns: number;
  readonly stairRuns: number;
  readonly liftRuns: number;
  readonly otherUnitRuns: number;
  readonly uncoveredRuns: number;
  readonly conflictingPipes: number;
  readonly ok: boolean;
}

function isVoidForServiceAudit(r: Room): boolean {
  if (r.architecturalRole === 'SERVICE_SHAFT' && r.spaceUse !== 'VOID' && !r.tags?.includes('recess:perimeter')) {
    return false;
  }
  return Boolean(
    r.openToSky ||
    r.spaceUse === 'VOID' ||
    r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    r.tags?.includes('recess:perimeter'),
  );
}

function isStairForServiceAudit(r: Room): boolean {
  const role = String(r.architecturalRole ?? '');
  return r.type === RoomType.Staircase ||
    role === 'STAIRCASE_CORE' ||
    role === 'STAIR_ENCLOSURE' ||
    role === 'PROTECTED_STAIR_ENCLOSURE';
}

function isLiftForServiceAudit(r: Room): boolean {
  return r.type === RoomType.Lift || r.architecturalRole === 'LIFT_SHAFT';
}

function pointInPolyStrictService(p: Point, pts: readonly Point[], eps = 0.01): boolean {
  if (pts.length < 3) return false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const d = Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / len;
      if (
        d <= eps &&
        p.x >= Math.min(a.x, b.x) - eps && p.x <= Math.max(a.x, b.x) + eps &&
        p.y >= Math.min(a.y, b.y) - eps && p.y <= Math.max(a.y, b.y) + eps
      ) return false;
    }
  }
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-18) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentCrossParamsService(a: Point, b: Point, poly: readonly Point[]): number[] {
  const ts = [0, 1];
  const dx = b.x - a.x, dy = b.y - a.y;
  const segLenSq = dx * dx + dy * dy;
  if (segLenSq < 1e-9) return ts;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const c = poly[j]!, d = poly[i]!;
    const ex = d.x - c.x, ey = d.y - c.y;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) > 1e-12) {
      const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / denom;
      const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denom;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
    } else {
      for (const q of [c, d]) {
        const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / segLenSq;
        if (t > 1e-9 && t < 1 - 1e-9) ts.push(t);
      }
    }
  }
  ts.sort((x, y) => x - y);
  const out = [ts[0]!];
  for (let i = 1; i < ts.length; i++) {
    if (ts[i]! - out[out.length - 1]! > 1e-9) out.push(ts[i]!);
  }
  return out;
}

function exactInteriorLenService(a: Point, b: Point, poly: readonly Point[], eps = 0.01): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len <= 1e-6 || poly.length < 3) return 0;
  const ts = segmentCrossParamsService(a, b, poly);
  let total = 0;
  for (let i = 1; i < ts.length; i++) {
    const t0 = ts[i - 1]!, t1 = ts[i]!;
    const tm = (t0 + t1) / 2;
    const mid = { x: a.x + (b.x - a.x) * tm, y: a.y + (b.y - a.y) * tm };
    if (pointInPolyStrictService(mid, poly, eps)) total += (t1 - t0) * len;
  }
  return total;
}

/**
 * Authoritative 2D plumbing & washroom continuity audit shared across
 * generation status, capacity recommendations, recovery eligibility, and Apply.
 * Uses exact boundary-splitting segment-vs-polygon geometry (no fixed sampling).
 */
export function auditBuildingServiceRoutes(building: Building | null | undefined): ServiceRouteAudit {
  if (!building?.mepEngineering) {
    return {
      status: 'NOT_VERIFIED',
      totalBaths: 0,
      unresolvedBaths: 0,
      pipes: 0,
      endpointMismatches: 0,
      voidRuns: 0,
      stairRuns: 0,
      liftRuns: 0,
      otherUnitRuns: 0,
      uncoveredRuns: 0,
      conflictingPipes: 0,
      ok: false,
    };
  }
  const floors = (building.floors ?? []).filter(f => f.level >= 1 && f.floorUse === 'RESIDENTIAL');
  if (!floors.length) {
    return {
      status: 'NOT_VERIFIED',
      totalBaths: 0,
      unresolvedBaths: 0,
      pipes: 0,
      endpointMismatches: 0,
      voidRuns: 0,
      stairRuns: 0,
      liftRuns: 0,
      otherUnitRuns: 0,
      uncoveredRuns: 0,
      conflictingPipes: 0,
      ok: false,
    };
  }
  const mep = building.mepEngineering;
  const stacks = mep.verticalStacks ?? [];
  let totalBaths = 0, unresolvedBaths = 0;
  let pipes = 0, endpointMismatches = 0;
  let voidRuns = 0, stairRuns = 0, liftRuns = 0, otherUnitRuns = 0, uncoveredRuns = 0, conflictingPipes = 0;

  for (const floor of floors) {
    const ducts = describeWashroomDucts(building, floor);
    totalBaths += ducts.length;
    unresolvedBaths += ducts.filter(d => d.status === 'unresolved').length;

    const mepFl = mep.floors.find(m => m.floorId === floor.id || m.floorLevel === floor.level);
    const runs = mepFl?.runs ?? [];
    const rooms = floor.rooms ?? [];
    const solidPolys = rooms.filter(r => !isVoidForServiceAudit(r) && r.boundary?.points?.length >= 3).map(r => r.boundary.points);
    const floorBoundary = floor.boundary?.points?.length >= 3 ? floor.boundary.points : undefined;
    const voidPolys = rooms.filter(r => isVoidForServiceAudit(r) && r.boundary?.points?.length >= 3).map(r => r.boundary.points);
    const stairPolys = rooms.filter(r => isStairForServiceAudit(r) && r.boundary?.points?.length >= 3).map(r => r.boundary.points);
    const liftPolys = rooms.filter(r => isLiftForServiceAudit(r) && r.boundary?.points?.length >= 3).map(r => r.boundary.points);
    const cutPolys = [...solidPolys, ...voidPolys, ...(floorBoundary ? [floorBoundary] : [])];

    for (const run of runs) {
      if (run.kind !== 'SP' && run.kind !== 'WP') continue;
      pipes++;
      const pts = run.points ?? [];
      if (pts.length >= 2 && stacks.length > 0) {
        const end = pts[pts.length - 1]!;
        if (!stacks.some(s => Math.abs(s.position.x - end.x) < 0.001 && Math.abs(s.position.y - end.y) < 0.001)) {
          endpointMismatches++;
        }
      }
      const srcRoom = rooms.find(r => r.id === run.roomId);
      const unitId = srcRoom?.unitId;
      const otherPolys = unitId
        ? rooms.filter(r => r.unitId && r.unitId !== unitId && !isVoidForServiceAudit(r) && !isStairForServiceAudit(r) && !isLiftForServiceAudit(r) && r.boundary?.points?.length >= 3).map(r => r.boundary.points)
        : [];
      let vLen = 0, sLen = 0, lLen = 0, oLen = 0, uLen = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]!, b = pts[i]!;
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen <= 1e-6) continue;
        for (const p of stairPolys) sLen += exactInteriorLenService(a, b, p, 0.01);
        for (const p of liftPolys) lLen += exactInteriorLenService(a, b, p, 0.01);
        for (const p of otherPolys) oLen += exactInteriorLenService(a, b, p, 0.01);
        const tSet = [0, 1];
        for (const poly of cutPolys) {
          for (const t of segmentCrossParamsService(a, b, poly)) tSet.push(t);
        }
        tSet.sort((x, y) => x - y);
        const ts = [tSet[0]!];
        for (let k = 1; k < tSet.length; k++) if (tSet[k]! - ts[ts.length - 1]! > 1e-9) ts.push(tSet[k]!);
        for (let k = 1; k < ts.length; k++) {
          const t0 = ts[k - 1]!, t1 = ts[k]!;
          const tm = (t0 + t1) / 2;
          const mid = { x: a.x + (b.x - a.x) * tm, y: a.y + (b.y - a.y) * tm };
          const d = (t1 - t0) * segLen;
          const inSolid = solidPolys.some(sp => pointInPolyStrictService(mid, sp, -0.01)) ||
            (floorBoundary !== undefined && pointInPolyStrictService(mid, floorBoundary, -0.01));
          if (!inSolid) {
            if (voidPolys.some(vp => pointInPolyStrictService(mid, vp, 0.01))) vLen += d;
            else uLen += d;
          } else if (voidPolys.some(vp => pointInPolyStrictService(mid, vp, 0.01)) &&
            !solidPolys.some(sp => pointInPolyStrictService(mid, sp, -0.01))) {
            vLen += d;
          }
        }
      }
      if (vLen > 1) voidRuns++;
      if (sLen > 1) stairRuns++;
      if (lLen > 1) liftRuns++;
      if (oLen > 1) otherUnitRuns++;
      if (uLen > 1) uncoveredRuns++;
      if (vLen > 1 || sLen > 1 || lLen > 1 || oLen > 1 || uLen > 1) conflictingPipes++;
    }
  }

  const ok = unresolvedBaths === 0 && endpointMismatches === 0 && conflictingPipes === 0;
  return {
    status: ok ? 'PASS' : 'FAIL',
    totalBaths,
    unresolvedBaths,
    pipes,
    endpointMismatches,
    voidRuns,
    stairRuns,
    liftRuns,
    otherUnitRuns,
    uncoveredRuns,
    conflictingPipes,
    ok,
  };
}
