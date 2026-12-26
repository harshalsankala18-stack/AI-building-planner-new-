import type { Setbacks } from './types/building';
import { Direction } from './types/enums';
import type { Point, Polygon } from './types/geometry';

export type ParcelEdgeRole = 'primaryRoad' | 'secondaryRoad' | 'other' | 'shared' | 'easement';
export type ParcelExclusionType = 'noBuild' | 'easement' | 'retainedStructure';
export type ParcelUnit = 'mm' | 'm' | 'ft';

export interface CanonicalParcelEdgeInput {
  readonly id?: string;
  readonly start: number;
  readonly end: number;
  readonly role?: ParcelEdgeRole;
  readonly roadWidthMm?: number | null;
  readonly testSetbackMm?: number;
  readonly setbackMm?: number;
}

export interface CanonicalParcelEdge {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly role: ParcelEdgeRole;
  readonly roadWidthMm: number | null;
  readonly setbackMm: number;
}

export interface CanonicalParcelExclusionInput {
  readonly id?: string;
  readonly ringMm: readonly ([number, number] | Point)[];
  readonly type?: ParcelExclusionType;
  readonly bufferMm?: number;
}

export interface CanonicalParcelExclusion {
  readonly id: string;
  readonly ringMm: readonly Point[];
  readonly type: ParcelExclusionType;
  readonly bufferMm: number;
}

export interface SurveyCoordinates {
  readonly mode: 'geographic' | 'local' | 'projected';
  readonly units: ParcelUnit | 'degrees';
  readonly rings: readonly (readonly (readonly number[])[])[];
  readonly originLonLat?: readonly [number, number];
  readonly transformation: string;
}

export interface CanonicalParcelInput {
  readonly surveyCoordinates?: SurveyCoordinates;
  readonly version?: string;
  readonly plotId?: string;
  readonly name?: string;
  readonly outerMm: readonly ([number, number] | Point)[];
  readonly holeRingsMm?: readonly (readonly ([number, number] | Point)[])[];
  readonly holeSetbackMm?: number;
  readonly northVectorXY?: readonly [number, number] | Point;
  readonly edges?: readonly CanonicalParcelEdgeInput[];
  readonly exclusions?: readonly CanonicalParcelExclusionInput[];
  readonly units?: ParcelUnit;
  readonly source?: string;
  readonly originMm?: Point;
  readonly siteRevision?: number;
  readonly crs?: string;
  readonly jurisdictionMeta?: {
    readonly country?: string;
    readonly state?: string;
    readonly city?: string;
    readonly authority?: string;
    readonly edition?: string;
    readonly effectiveDate?: string;
    readonly evidenceStatus?: 'NOT_VERIFIED' | 'VERIFIED' | 'BLOCKED';
  };
}

export interface SiteValidationIssue {
  readonly code:
    | 'INVALID_COORDINATE'
    | 'TOO_FEW_VERTICES'
    | 'DUPLICATE_VERTEX'
    | 'COLLAPSED_EDGE'
    | 'SELF_INTERSECTION'
    | 'ZERO_AREA'
    | 'INVALID_HOLE'
    | 'INVALID_EXCLUSION'
    | 'INVALID_EDGE'
    | 'INVALID_SETBACK'
    | 'INVALID_NORTH'
    | 'DECLARED_AREA_MISMATCH'
    | 'DIMENSION_CONFLICT'
    | 'COORDINATE_OVERFLOW';
  readonly severity: 'error' | 'warning';
  readonly message: string;
  readonly edgeId?: string;
  readonly vertexIndex?: number;
}

export interface ParcelBuildableRegion {
  readonly id: string;
  readonly outerMm: readonly Point[];
  readonly holeRingsMm: readonly (readonly Point[])[];
  readonly areaMm2: number;
  readonly areaM2: number;
  readonly bboxMm: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly hasRoadAccess: boolean;
  readonly accessEdgeIds: readonly string[];
  readonly minDistanceToPrimaryRoadMm: number | null;
}

export interface NormalizedParcel {
  readonly version: string;
  readonly plotId?: string;
  readonly name?: string;
  readonly vertexIds: readonly string[];
  readonly outerMm: readonly Point[];
  readonly holeRingsMm: readonly (readonly Point[])[];
  readonly holeSetbackMm: number;
  readonly northVectorXY: { readonly x: number; readonly y: number };
  readonly northAngleDeg: number;
  readonly edges: readonly CanonicalParcelEdge[];
  readonly exclusions: readonly CanonicalParcelExclusion[];
  readonly outerAreaMm2: number;
  readonly holeAreaMm2: number;
  readonly netParcelAreaMm2: number;
  readonly exclusionAreaMm2: number;
  readonly outerAreaM2: number;
  readonly holeAreaM2: number;
  readonly netParcelAreaM2: number;
  readonly exclusionAreaM2: number;
  readonly perimeterMm: number;
  readonly bboxMm: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly isAxisAlignedRectangle: boolean;
  readonly wasReversedFromCw: boolean;
  readonly primaryRoadDirection: Direction;
  readonly siteGeometryHash: string;
  readonly siteRevision: number;
  readonly source: string;
  readonly units: ParcelUnit;
  readonly surveyCoordinates?: SurveyCoordinates;
  readonly originMm: Point;
  readonly crs?: string;
  readonly jurisdictionMeta?: CanonicalParcelInput['jurisdictionMeta'];
}

export interface ParcelValidationResult {
  readonly valid: boolean;
  readonly parcel?: NormalizedParcel;
  readonly issues: readonly SiteValidationIssue[];
}

const MAX_COORD_MM = 1e8; // 100 km guard against coordinate overflow
const EPS_MM = 1e-3;

function toPoint(raw: readonly [number, number] | Point): Point | null {
  if (Array.isArray(raw)) {
    if (raw.length < 2) return null;
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
  }
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Point;
  const x = Number(p.x);
  const y = Number(p.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function signedArea(pts: readonly Point[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

function orient(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point, b: Point, p: Point, tol = EPS_MM): boolean {
  return (
    Math.min(a.x, b.x) - tol <= p.x &&
    p.x <= Math.max(a.x, b.x) + tol &&
    Math.min(a.y, b.y) - tol <= p.y &&
    p.y <= Math.max(a.y, b.y) + tol &&
    Math.abs(orient(a, b, p)) <= tol * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y))
  );
}

function segmentsProperlyIntersectOrTouch(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  if (onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b)) {
    return true;
  }
  return false;
}

function ringSelfIntersects(pts: readonly Point[]): { intersects: boolean; edgeA?: number; edgeB?: number } {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = pts[j]!;
      const d = pts[(j + 1) % n]!;
      if (segmentsProperlyIntersectOrTouch(a, b, c, d)) {
        return { intersects: true, edgeA: i, edgeB: j };
      }
    }
  }
  return { intersects: false };
}

function pointInRingSimple(p: Point, ring: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!;
    const b = ring[j]!;
    if ((a.y > p.y) !== (b.y > p.y)) {
      const xCross = a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y);
      if (p.x < xCross) inside = !inside;
    }
  }
  return inside;
}

function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function directionFromNormal(nx: number, ny: number): Direction {
  if (Math.abs(ny) >= Math.abs(nx)) {
    return ny >= 0 ? Direction.North : Direction.South;
  }
  return nx >= 0 ? Direction.East : Direction.West;
}

function validateSimpleRing(
  raw: readonly ([number, number] | Point)[],
  label: string,
  code: 'INVALID_HOLE' | 'INVALID_EXCLUSION' | 'TOO_FEW_VERTICES',
  issues: SiteValidationIssue[],
): { pts: Point[]; originalLen: number; closedStripped: boolean } | null {
  if (!Array.isArray(raw) || raw.length < 3) {
    issues.push({
      code: code === 'TOO_FEW_VERTICES' ? 'TOO_FEW_VERTICES' : code,
      severity: 'error',
      message: `${label} must have at least 3 vertices.`,
    });
    return null;
  }
  const pts: Point[] = [];
  for (let i = 0; i < raw.length; i++) {
    const pt = toPoint(raw[i]!);
    if (!pt) {
      issues.push({
        code: 'INVALID_COORDINATE',
        severity: 'error',
        vertexIndex: i,
        message: `${label} vertex ${i} contains non-finite or missing coordinates.`,
      });
      return null;
    }
    if (Math.abs(pt.x) > MAX_COORD_MM || Math.abs(pt.y) > MAX_COORD_MM) {
      issues.push({
        code: 'COORDINATE_OVERFLOW',
        severity: 'error',
        vertexIndex: i,
        message: `${label} vertex ${i} exceeds local metric coordinate limit (+/-${MAX_COORD_MM} mm).`,
      });
      return null;
    }
    pts.push(pt);
  }
  let closedStripped = false;
  if (
    pts.length > 3 &&
    Math.hypot(pts[0]!.x - pts[pts.length - 1]!.x, pts[0]!.y - pts[pts.length - 1]!.y) < EPS_MM
  ) {
    pts.pop();
    closedStripped = true;
  }
  if (pts.length < 3) {
    issues.push({
      code: code === 'TOO_FEW_VERTICES' ? 'TOO_FEW_VERTICES' : code,
      severity: 'error',
      message: `${label} has fewer than 3 distinct vertices after removing closing point.`,
    });
    return null;
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) {
      issues.push({
        code: len < EPS_MM ? 'DUPLICATE_VERTEX' : 'COLLAPSED_EDGE',
        severity: 'error',
        edgeId: `E${i}`,
        vertexIndex: i,
        message: `${label} edge ${i} is collapsed/duplicate (${len.toFixed(4)} mm).`,
      });
    }
  }
  const self = ringSelfIntersects(pts);
  if (self.intersects) {
    issues.push({
      code: 'SELF_INTERSECTION',
      severity: 'error',
      edgeId: `E${self.edgeA}`,
      message: `${label} self-intersects between edges ${self.edgeA} and ${self.edgeB}.`,
    });
  }
  const sa = signedArea(pts);
  if (Math.abs(sa) < 100) {
    issues.push({
      code: 'ZERO_AREA',
      severity: 'error',
      message: `${label} has near-zero area (${Math.abs(sa).toFixed(2)} mm^2).`,
    });
  }
  return { pts, originalLen: pts.length, closedStripped };
}

/**
 * Pure, deterministic validator and normalizer for canonical irregular parcel inputs.
 * Never silently modifies a bad survey or substitutes a bounding rectangle.
 * Preserves physical edge tags across CW <-> CCW normalization.
 */
export function validateAndNormalizeParcel(
  input: CanonicalParcelInput,
  options?: {
    readonly declaredPlotAreaSqm?: number;
    readonly declaredPlotWidthMm?: number;
    readonly declaredPlotDepthMm?: number;
    readonly defaultSetbacks?: Setbacks;
    readonly defaultRoadFacing?: Direction;
    readonly defaultRoadWidthMm?: number;
  },
): ParcelValidationResult {
  const issues: SiteValidationIssue[] = [];
  const outerRes = validateSimpleRing(input.outerMm, 'Outer parcel boundary', 'TOO_FEW_VERTICES', issues);
  if (!outerRes || issues.some((i) => i.severity === 'error')) {
    return { valid: false, issues };
  }

  let outer = outerRes.pts;
  const n = outer.length;
  const rawSigned = signedArea(outer);
  const wasReversedFromCw = rawSigned < 0;
  // Remap vertex index i -> reversed index when normalizing CW -> CCW so
  // physical edge metadata (road tags, widths, setbacks) stays attached to
  // the exact same physical segment.
  const remapIdx = (idx: number) => (wasReversedFromCw ? n - 1 - idx : idx);
  if (wasReversedFromCw) {
    outer = [...outer].reverse();
  }

  // Validate north vector
  let nx = 0;
  let ny = 1;
  if (input.northVectorXY !== undefined) {
    const np = toPoint(input.northVectorXY);
    const nLen = np ? Math.hypot(np.x, np.y) : 0;
    if (!np || !Number.isFinite(nLen) || nLen < 1e-6) {
      issues.push({
        code: 'INVALID_NORTH',
        severity: 'error',
        message: 'northVectorXY must be a finite non-zero 2D vector.',
      });
    } else {
      nx = np.x / nLen;
      ny = np.y / nLen;
    }
  }

  // Normalize edges with exact physical association
  const edges: CanonicalParcelEdge[] = [];
  if (input.edges && input.edges.length > 0) {
    const seen = new Set<string>();
    for (let i = 0; i < input.edges.length; i++) {
      const e = input.edges[i]!;
      if (!Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < 0 || e.end < 0 || e.start >= n || e.end >= n) {
        issues.push({
          code: 'INVALID_EDGE',
          severity: 'error',
          edgeId: e.id ?? `E${i}`,
          message: `Edge ${e.id ?? i} references out-of-range vertex indices (${e.start} -> ${e.end}).`,
        });
        continue;
      }
      const rStart = remapIdx(e.start);
      const rEnd = remapIdx(e.end);
      const diff = (rEnd - rStart + n) % n;
      if (diff !== 1 && diff !== n - 1) {
        issues.push({
          code: 'INVALID_EDGE',
          severity: 'error',
          edgeId: e.id ?? `E${i}`,
          message: `Edge ${e.id ?? i} (${e.start} -> ${e.end}) is not a perimeter segment.`,
        });
        continue;
      }
      const canonicalStart = diff === 1 ? rStart : rEnd;
      const canonicalEnd = diff === 1 ? rEnd : rStart;
      const segKey = `${canonicalStart}->${canonicalEnd}`;
      if (seen.has(segKey)) {
        issues.push({
          code: 'INVALID_EDGE',
          severity: 'error',
          edgeId: e.id ?? `E${i}`,
          message: `Duplicate edge definition for segment ${segKey}.`,
        });
        continue;
      }
      seen.add(segKey);
      const sb = e.setbackMm ?? e.testSetbackMm ?? 0;
      if (!Number.isFinite(sb) || sb < 0) {
        issues.push({
          code: 'INVALID_SETBACK',
          severity: 'error',
          edgeId: e.id ?? `E${i}`,
          message: `Edge ${e.id ?? i} has invalid negative/non-finite setback (${sb} mm).`,
        });
        continue;
      }
      const rw = e.roadWidthMm === null || e.roadWidthMm === undefined ? null : Number(e.roadWidthMm);
      if (rw !== null && (!Number.isFinite(rw) || rw < 0)) {
        issues.push({
          code: 'INVALID_EDGE',
          severity: 'error',
          edgeId: e.id ?? `E${i}`,
          message: `Edge ${e.id ?? i} has invalid roadWidthMm (${String(e.roadWidthMm)}).`,
        });
        continue;
      }
      edges.push({
        id: e.id ?? `E${i}`,
        start: canonicalStart,
        end: canonicalEnd,
        role: e.role ?? 'other',
        roadWidthMm: rw,
        setbackMm: sb,
      });
    }
    edges.sort((a, b) => a.start - b.start);
  } else {
    // Derive edge setbacks from cardinal defaults relative to northVectorXY + roadFacing
    const defSb = options?.defaultSetbacks ?? { front: 3000, rear: 2000, left: 2000, right: 2000 };
    const roadDir = options?.defaultRoadFacing ?? Direction.North;
    for (let i = 0; i < n; i++) {
      const a = outer[i]!;
      const b = outer[(i + 1) % n]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      // Outward normal for CCW polygon is (dy/len, -dx/len)
      const ox = dy / len;
      const oy = -dx / len;
      // Rotate into north-up frame: north = (nx, ny), east = (ny, -nx)
      const ex = ox * ny + oy * (-nx);
      const ey = ox * nx + oy * ny;
      const edgeDir = directionFromNormal(ex, ey);
      const opp: Record<Direction, Direction> = { [Direction.North]: Direction.South, [Direction.South]: Direction.North, [Direction.East]: Direction.West, [Direction.West]: Direction.East };
      const isPrimary = edgeDir === roadDir;
      const isRear = edgeDir === opp[roadDir];
      const setbackMm = isPrimary
        ? defSb.front
        : isRear
          ? defSb.rear
          : edgeDir === 'west' || edgeDir === 'north'
            ? defSb.left
            : defSb.right;
      edges.push({
        id: `E${i}`,
        start: i,
        end: (i + 1) % n,
        role: isPrimary ? 'primaryRoad' : 'other',
        roadWidthMm: isPrimary ? (options?.defaultRoadWidthMm ?? 12000) : null,
        setbackMm,
      });
    }
  }

  // Validate holes (excluded from netParcelArea)
  const holeRingsMm: Point[][] = [];
  let holeAreaMm2 = 0;
  for (let h = 0; h < (input.holeRingsMm ?? []).length; h++) {
    const hRes = validateSimpleRing(input.holeRingsMm![h]!, `Title hole ${h}`, 'INVALID_HOLE', issues);
    if (!hRes) continue;
    let hr = hRes.pts;
    if (signedArea(hr) > 0) hr = [...hr].reverse(); // Holes CW
    // Every hole vertex must lie strictly inside outer ring and no hole edge may cross outer
    const allIn = hr.every((pt) => pointInRingSimple(pt, outer));
    let crossesOuter = false;
    for (let i = 0; i < hr.length && !crossesOuter; i++) {
      const a = hr[i]!;
      const b = hr[(i + 1) % hr.length]!;
      for (let j = 0; j < outer.length; j++) {
        if (segmentsProperlyIntersectOrTouch(a, b, outer[j]!, outer[(j + 1) % outer.length]!)) {
          crossesOuter = true;
          break;
        }
      }
    }
    if (!allIn || crossesOuter) {
      issues.push({
        code: 'INVALID_HOLE',
        severity: 'error',
        message: `Title hole ${h} must lie strictly inside the outer parcel boundary without touching or crossing it.`,
      });
      continue;
    }
    const overlaps = holeRingsMm.some(prev =>
      pointInRingSimple(hr[0]!, prev) || pointInRingSimple(prev[0]!, hr) ||
      hr.some((a,i) => prev.some((b,j) =>
        segmentsProperlyIntersectOrTouch(a, hr[(i+1)%hr.length]!, b, prev[(j+1)%prev.length]!))));
    if (overlaps) {
      issues.push({ code:'INVALID_HOLE', severity:'error', message: 'Title hole '+h+' overlaps, touches or nests another hole.' });
      continue;
    }
    holeAreaMm2 += Math.abs(signedArea(hr));
    holeRingsMm.push(hr);
  }

  const holeSetbackMm = Number(input.holeSetbackMm ?? 0);
  if (!Number.isFinite(holeSetbackMm) || holeSetbackMm < 0) {
    issues.push({
      code: 'INVALID_SETBACK',
      severity: 'error',
      message: `holeSetbackMm must be >= 0 (got ${String(input.holeSetbackMm)}).`,
    });
  }

  // Validate no-build exclusions (restrict placement, NOT deducted from netParcelArea)
  const exclusions: CanonicalParcelExclusion[] = [];
  let exclusionAreaMm2 = 0;
  for (let z = 0; z < (input.exclusions ?? []).length; z++) {
    const ex = input.exclusions![z]!;
    const eRes = validateSimpleRing(ex.ringMm, `Exclusion zone ${ex.id ?? z}`, 'INVALID_EXCLUSION', issues);
    if (!eRes) continue;
    let er = eRes.pts;
    if (signedArea(er) < 0) er = [...er].reverse();
    const buf = Number(ex.bufferMm ?? 0);
    if (!Number.isFinite(buf) || buf < 0) {
      issues.push({
        code: 'INVALID_SETBACK',
        severity: 'error',
        message: `Exclusion ${ex.id ?? z} bufferMm must be >= 0.`,
      });
      continue;
    }
    exclusionAreaMm2 += Math.abs(signedArea(er));
    exclusions.push({
      id: ex.id ?? `Z${z}`,
      ringMm: er,
      type: ex.type ?? 'noBuild',
      bufferMm: buf,
    });
  }

  const outerAreaMm2 = Math.abs(signedArea(outer));
  const netParcelAreaMm2 = Math.max(0, outerAreaMm2 - holeAreaMm2);
  const outerAreaM2 = outerAreaMm2 / 1e6;
  const holeAreaM2 = holeAreaMm2 / 1e6;
  const netParcelAreaM2 = netParcelAreaMm2 / 1e6;
  const exclusionAreaM2 = exclusionAreaMm2 / 1e6;

  // Check contradictory declared area
  if (options?.declaredPlotAreaSqm !== undefined && Number.isFinite(options.declaredPlotAreaSqm) && options.declaredPlotAreaSqm > 0) {
    const diff = Math.abs(options.declaredPlotAreaSqm - netParcelAreaM2);
    if (diff > Math.max(1.0, netParcelAreaM2 * 0.005)) {
      issues.push({
        code: 'DECLARED_AREA_MISMATCH',
        severity: 'error',
        message: `Declared plot area (${options.declaredPlotAreaSqm.toFixed(2)} m²) conflicts with computed parcel area (${netParcelAreaM2.toFixed(2)} m²). Delta: ${diff.toFixed(2)} m².`,
      });
    }
  }

  const minX = Math.min(...outer.map((p) => p.x));
  const maxX = Math.max(...outer.map((p) => p.x));
  const minY = Math.min(...outer.map((p) => p.y));
  const maxY = Math.max(...outer.map((p) => p.y));
  const bboxMm = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };

  if (options?.declaredPlotWidthMm !== undefined && Number.isFinite(options.declaredPlotWidthMm) && options.declaredPlotWidthMm > 0) {
    const dw = Math.abs(options.declaredPlotWidthMm - bboxMm.width);
    if (dw > 50) {
      issues.push({
        code: 'DIMENSION_CONFLICT',
        severity: 'error',
        message: `Declared plotWidthMm (${options.declaredPlotWidthMm}) conflicts with parcel bbox width (${bboxMm.width.toFixed(1)} mm).`,
      });
    }
  }
  if (options?.declaredPlotDepthMm !== undefined && Number.isFinite(options.declaredPlotDepthMm) && options.declaredPlotDepthMm > 0) {
    const dd = Math.abs(options.declaredPlotDepthMm - bboxMm.height);
    if (dd > 50) {
      issues.push({
        code: 'DIMENSION_CONFLICT',
        severity: 'error',
        message: `Declared plotDepthMm (${options.declaredPlotDepthMm}) conflicts with parcel bbox depth (${bboxMm.height.toFixed(1)} mm).`,
      });
    }
  }

  if (issues.some((i) => i.severity === 'error')) {
    return { valid: false, issues };
  }

  let perimeterMm = 0;
  for (let i = 0; i < n; i++) {
    const a = outer[i]!;
    const b = outer[(i + 1) % n]!;
    perimeterMm += Math.hypot(b.x - a.x, b.y - a.y);
  }

  const isAxisAlignedRectangle =
    n === 4 &&
    holeRingsMm.length === 0 &&
    exclusions.length === 0 &&
    Math.abs(outerAreaMm2 - bboxMm.width * bboxMm.height) < 1;

  // Derive primary road direction in north-up frame
  const primaryEdge = edges.find((e) => e.role === 'primaryRoad') ?? edges[0]!;
  const pa = outer[primaryEdge.start]!;
  const pb = outer[primaryEdge.end]!;
  const pdx = pb.x - pa.x;
  const pdy = pb.y - pa.y;
  const plen = Math.hypot(pdx, pdy) || 1;
  const pox = pdy / plen;
  const poy = -pdx / plen;
  const primaryRoadDirection = directionFromNormal(pox * ny - poy * nx, pox * nx + poy * ny);

  const northAngleDeg = ((Math.atan2(nx, ny) * 180) / Math.PI + 360) % 360;
  const vertexIds = outer.map((_, i) => `V${i}`);
  const hashPayload = JSON.stringify({
    outer: outer.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000]),
    holes: holeRingsMm.map((h) => h.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000])),
    holeSetbackMm,
    edges: edges.map((e) => [e.id, e.start, e.end, e.role, e.roadWidthMm, e.setbackMm]),
    exclusions: exclusions.map((z) => [z.id, z.type, z.bufferMm, z.ringMm.map((p) => [Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000])]),
    north: [Math.round(nx * 1e6) / 1e6, Math.round(ny * 1e6) / 1e6],
  });

  const parcel: NormalizedParcel = {
    version: input.version ?? 'B14-1',
    ...(input.plotId ? { plotId: input.plotId } : {}),
    ...(input.name ? { name: input.name } : {}),
    vertexIds,
    outerMm: outer,
    holeRingsMm,
    holeSetbackMm,
    northVectorXY: { x: nx, y: ny },
    northAngleDeg,
    edges,
    exclusions,
    outerAreaMm2,
    holeAreaMm2,
    netParcelAreaMm2,
    exclusionAreaMm2,
    outerAreaM2,
    holeAreaM2,
    netParcelAreaM2,
    exclusionAreaM2,
    perimeterMm,
    bboxMm,
    isAxisAlignedRectangle,
    wasReversedFromCw,
    primaryRoadDirection,
    siteGeometryHash: `parcel_${fnv1aHex(hashPayload)}`,
    siteRevision: input.siteRevision ?? 1,
    source: input.source ?? 'user_polygon',
    units: input.units ?? 'mm',
    originMm: input.originMm ?? { x: minX, y: minY },
    ...(input.surveyCoordinates ? {surveyCoordinates: input.surveyCoordinates} : {}),
    ...(input.crs ? { crs: input.crs } : {}),
    ...(input.jurisdictionMeta ? { jurisdictionMeta: input.jurisdictionMeta } : {}),
  };

  return { valid: true, parcel, issues };
}

/** Convenience helper converting a NormalizedParcel's outer ring to a Polygon. */
export function parcelOuterPolygon(parcel: NormalizedParcel): Polygon {
  return { points: parcel.outerMm.map((p) => ({ x: p.x, y: p.y })) };
}

/** Merge stricter surveyed rectangular edges before either local or server sizing. */
export function effectiveParcelSetbacks(parcel: NormalizedParcel | undefined, base?: Setbacks): Setbacks | undefined {
  if (!parcel?.isAxisAlignedRectangle) return base;
  const baseSb: Partial<Setbacks> = base ?? {};
  const bb = parcel.bboxMm;
  const edgeSb = { front: 0, rear: 0, left: 0, right: 0 };
  for (const e of parcel.edges) {
    const a = parcel.outerMm[e.start]!;
    const b = parcel.outerMm[e.end]!;
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    if (Math.abs(midY - (bb.y + bb.height)) < 2) edgeSb.front = Math.max(edgeSb.front, e.setbackMm);
    else if (Math.abs(midY - bb.y) < 2) edgeSb.rear = Math.max(edgeSb.rear, e.setbackMm);
    else if (Math.abs(midX - bb.x) < 2) edgeSb.left = Math.max(edgeSb.left, e.setbackMm);
    else if (Math.abs(midX - (bb.x + bb.width)) < 2) edgeSb.right = Math.max(edgeSb.right, e.setbackMm);
  }
  return {
    front: Math.max(baseSb.front ?? 0, edgeSb.front),
    rear: Math.max(baseSb.rear ?? 0, edgeSb.rear),
    left: Math.max(baseSb.left ?? 0, edgeSb.left),
    right: Math.max(baseSb.right ?? 0, edgeSb.right),
  };
}
