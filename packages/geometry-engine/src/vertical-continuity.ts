import {
  TOLERANCES,
  canonicalGeometryHash,
  type Building,
  type Floor,
  type GeometryValidationError,
  type Point,
  type Polygon,
  type Room,
  type Stair,
} from '@ai-floor-planner/core';
import { architecturalSlabCutouts } from './architectural-solids';
import { computeStairClearanceEnvelope } from './stairs';
import { createRect } from './rectangle';
import { isValidPolygon, polygonArea } from './polygon';
import { visitPlanarCells } from './planar-cells';

export type VerticalCrossingKind = 'STAIR_CORE' | 'SHAFT';

export type VerticalCrossingStatus =
  | 'VERIFIED_CLEAR'
  | 'OBSTRUCTED'
  | 'MISSING_OPENING'
  | 'UNAVAILABLE_OPENING_DATA'
  | 'INSUFFICIENT_GEOMETRY';

export type VerticalContinuityOverallStatus =
  | VerticalCrossingStatus
  | 'NOT_APPLICABLE';

export interface VerticalSlabCrossingFinding {
  readonly kind: VerticalCrossingKind;
  readonly id: string;
  readonly lowerFloorId: string;
  readonly upperFloorId: string;
  readonly lowerLevel: number;
  readonly upperLevel: number;
  readonly floorPair: readonly [number, number];
  readonly slabFloorId: string;
  readonly slabLevel: number;
  readonly status: VerticalCrossingStatus;
  readonly openingSource: 'voidBoundaries' | 'architecturalSlabCutouts' | 'unavailable';
  readonly requiredAreaMm2: number | null;
  readonly coveredAreaMm2: number | null;
  readonly obstructedAreaMm2: number | null;
  readonly locationMm: Point;
  readonly reason: string;
}

export interface VerticalContinuityReport {
  readonly status: VerticalContinuityOverallStatus;
  readonly verified: boolean;
  readonly floorOrderLevels: readonly number[];
  readonly checkedCrossingCount: number;
  readonly obstructedCount: number;
  readonly missingOpeningCount: number;
  readonly unavailableCount: number;
  readonly insufficientGeometryCount: number;
  readonly crossings: readonly VerticalSlabCrossingFinding[];
  readonly errors: readonly GeometryValidationError[];
}

interface CrossingCandidate {
  readonly kind: VerticalCrossingKind;
  readonly id: string;
  readonly lowerFloor: Floor;
  readonly upperFloor: Floor;
  readonly slabFloor: Floor;
  readonly requiredPolygons: readonly Polygon[];
  readonly sourceLabel: string;
}

type SlabOpeningExtraction =
  | { readonly available: true; readonly source: 'voidBoundaries' | 'architecturalSlabCutouts'; readonly polygons: readonly Polygon[] }
  | { readonly available: false; readonly source: 'unavailable'; readonly polygons: readonly Polygon[] };

const SHAFT_ROOM_TYPES = new Set<string>(['service_shaft', 'lift']);
const SHAFT_ARCH_ROLES = new Set<string>(['SERVICE_SHAFT', 'LIFT_SHAFT']);

/** Strip duplicate closing/adjacent vertices and verify non-self-intersecting positive-area polygon. */
function normalizeSimplePolygon(polygon: Polygon | undefined): Polygon | null {
  const raw = polygon?.points;
  if (!Array.isArray(raw) || raw.length < 3) return null;

  const cleaned: Point[] = [];
  for (const pt of raw) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1e-6) continue;
    cleaned.push({ x: pt.x, y: pt.y });
  }
  if (cleaned.length > 2) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) cleaned.pop();
  }
  if (cleaned.length < 3) return null;

  const normalized: Polygon = { points: cleaned };
  return isValidPolygon(normalized) ? normalized : null;
}

function polygonCenterOrZero(polygon: Polygon | undefined): Point {
  const pts = polygon?.points ?? [];
  if (!pts.length) return { x: 0, y: 0 };
  const sum = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / pts.length, y: sum.y / pts.length };
}

function resolveOpeningData(slabFloor: Floor): SlabOpeningExtraction {
  // Architecture-model floors explicitly define cutouts via voidBoundaries + role-tagged openings.
  if (slabFloor.architecture) {
    return {
      available: true,
      source: 'architecturalSlabCutouts',
      polygons: architecturalSlabCutouts(slabFloor),
    };
  }
  // Legacy compatibility: undefined voidBoundaries means opening data was never supplied.
  // An explicit empty array [] declares a solid slab with zero void openings.
  if (Array.isArray(slabFloor.voidBoundaries)) {
    return {
      available: true,
      source: 'voidBoundaries',
      polygons: slabFloor.voidBoundaries,
    };
  }
  return { available: false, source: 'unavailable', polygons: [] };
}

function measureRequiredVsOpenings(
  requiredPolygons: readonly Polygon[],
  openingPolygons: readonly Polygon[],
): {
  valid: boolean;
  requiredAreaMm2: number;
  coveredAreaMm2: number;
  obstructedAreaMm2: number;
} {
  const normReq: Polygon[] = [];
  for (const poly of requiredPolygons) {
    const norm = normalizeSimplePolygon(poly);
    if (!norm) return { valid: false, requiredAreaMm2: 0, coveredAreaMm2: 0, obstructedAreaMm2: 0 };
    normReq.push(norm);
  }
  if (normReq.length === 0) {
    return { valid: false, requiredAreaMm2: 0, coveredAreaMm2: 0, obstructedAreaMm2: 0 };
  }

  const normOpen: Polygon[] = [];
  for (const poly of openingPolygons) {
    const norm = normalizeSimplePolygon(poly);
    if (!norm) return { valid: false, requiredAreaMm2: 0, coveredAreaMm2: 0, obstructedAreaMm2: 0 };
    normOpen.push(norm);
  }

  let requiredAreaMm2 = 0;
  let coveredAreaMm2 = 0;
  const reqCount = normReq.length;

  const ok = visitPlanarCells([...normReq, ...normOpen], (_x, _y, cellArea, inside) => {
    let inRequired = false;
    for (let i = 0; i < reqCount; i++) {
      if (inside.has(i)) {
        inRequired = true;
        break;
      }
    }
    if (!inRequired) return;
    requiredAreaMm2 += cellArea;
    for (let j = reqCount; j < reqCount + normOpen.length; j++) {
      if (inside.has(j)) {
        coveredAreaMm2 += cellArea;
        break;
      }
    }
  });

  if (!ok || requiredAreaMm2 <= TOLERANCES.AREA) {
    return { valid: false, requiredAreaMm2: 0, coveredAreaMm2: 0, obstructedAreaMm2: 0 };
  }

  const obstructedAreaMm2 = Math.max(0, requiredAreaMm2 - coveredAreaMm2);
  return { valid: true, requiredAreaMm2, coveredAreaMm2, obstructedAreaMm2 };
}

function fallbackStairCoreKey(stair: Stair): string {
  const env = computeStairClearanceEnvelope(stair);
  const key = env.points.map((p) => `${Math.round(p.x)}:${Math.round(p.y)}`).join(',');
  return `stair-core:${key}`;
}

function collectStairCrossings(orderedFloors: readonly Floor[]): CrossingCandidate[] {
  const floorByLevel = new Map<number, Floor>(orderedFloors.map((f) => [f.level, f]));
  const grouped = new Map<string, {
    id: string;
    lowerFloor: Floor;
    upperFloor: Floor;
    slabFloor: Floor;
    requiredPolygons: Polygon[];
  }>();

  for (const floor of orderedFloors) {
    for (const stair of floor.stairs) {
      const [rawA, rawB] = stair.connectsFloors;
      if (!Number.isFinite(rawA) || !Number.isFinite(rawB) || rawA === rawB) continue;

      const fromLevel = Math.min(rawA, rawB);
      const toLevel = Math.max(rawA, rawB);
      const lowerFloor = floorByLevel.get(fromLevel);
      const upperFloor = floorByLevel.get(toLevel);
      if (!lowerFloor || !upperFloor) continue;

      // Only evaluate floors belonging to the stair's own connected endpoints.
      if (floor.level !== fromLevel && floor.level !== toLevel) continue;

      const coreId = stair.verticalCoreId?.trim() || fallbackStairCoreKey(stair);
      const canonical = floor.canonicalStaircases?.find(
        (c) => c.id === stair.id || (stair.verticalCoreId && c.id === stair.verticalCoreId),
      );
      const envelope = canonical?.polygon ?? computeStairClearanceEnvelope(stair);
      const crossedSlabs = orderedFloors.filter((s) => s.level > fromLevel && s.level <= toLevel);

      for (const slabFloor of crossedSlabs) {
        const key = `${coreId}::${fromLevel}->${toLevel}::${slabFloor.id}`;
        const existing = grouped.get(key);
        if (existing) {
          existing.requiredPolygons.push(envelope);
        } else {
          grouped.set(key, {
            id: coreId,
            lowerFloor,
            upperFloor,
            slabFloor,
            requiredPolygons: [envelope],
          });
        }
      }
    }
  }

  return [...grouped.values()].map((g) => ({
    kind: 'STAIR_CORE' as const,
    id: g.id,
    lowerFloor: g.lowerFloor,
    upperFloor: g.upperFloor,
    slabFloor: g.slabFloor,
    requiredPolygons: g.requiredPolygons,
    sourceLabel: `stair core "${g.id}"`,
  }));
}

function twoPolygonsOverlap(a: Polygon, b: Polygon): boolean {
  const na = normalizeSimplePolygon(a);
  const nb = normalizeSimplePolygon(b);
  if (!na || !nb) return false;
  let overlap = 0;
  const ok = visitPlanarCells([na, nb], (_x, _y, area, inside) => {
    if (inside.has(0) && inside.has(1)) overlap += area;
  });
  return ok && overlap > TOLERANCES.AREA;
}

function collectRoomShaftCandidates(
  orderedFloors: readonly Floor[],
  coveredKeys: Set<string>,
): CrossingCandidate[] {
  const out: CrossingCandidate[] = [];
  const isShaftRoom = (r: Room) =>
    SHAFT_ROOM_TYPES.has(r.type) || SHAFT_ARCH_ROLES.has(r.architecturalRole ?? '');

  for (let i = 0; i + 1 < orderedFloors.length; i++) {
    const lowerFloor = orderedFloors[i]!;
    const upperFloor = orderedFloors[i + 1]!;
    const lowerShafts = lowerFloor.rooms.filter(isShaftRoom);
    const upperShafts = upperFloor.rooms.filter(isShaftRoom);

    for (const lowerRoom of lowerShafts) {
      const matchingUpper = upperShafts.find((ur) => twoPolygonsOverlap(lowerRoom.boundary, ur.boundary));
      if (!matchingUpper) continue;

      const dedupKey = `${upperFloor.id}:${Math.round(lowerRoom.x)}:${Math.round(lowerRoom.y)}`;
      if (coveredKeys.has(dedupKey)) continue;
      coveredKeys.add(dedupKey);

      const shaftLabelId = lowerRoom.name?.trim() || lowerRoom.id;
      out.push({
        kind: 'SHAFT',
        id: shaftLabelId,
        lowerFloor,
        upperFloor,
        slabFloor: upperFloor,
        requiredPolygons: [lowerRoom.boundary, matchingUpper.boundary],
        sourceLabel: `shaft "${shaftLabelId}"`,
      });
    }
  }
  return out;
}

function collectShaftCrossings(
  building: Building,
  orderedFloors: readonly Floor[],
): CrossingCandidate[] {
  const floorById = new Map<string, Floor>(orderedFloors.map((f) => [f.id, f]));
  const results: CrossingCandidate[] = [];
  const coveredKeys = new Set<string>();

  for (const shaft of building.mep?.shafts ?? []) {
    const relatedStacks = (building.mep?.stacks ?? []).filter((st) => st.shaftId === shaft.id);
    const participatingIds = new Set<string>([
      ...shaft.floors.map((entry) => entry.floorId),
      ...relatedStacks.flatMap((st) => st.floorIds),
    ]);
    const participating = orderedFloors.filter((f) => participatingIds.has(f.id));
    if (participating.length < 2) continue;

    const minLevel = participating[0]!.level;
    const maxLevel = participating[participating.length - 1]!.level;
    const floorBoundaryById = new Map<string, Polygon>(
      shaft.floors.map((entry) => [entry.floorId, entry.boundary]),
    );
    let lastKnownBoundary = floorBoundaryById.get(participating[0]!.id);

    for (let i = 0; i + 1 < orderedFloors.length; i++) {
      const lowerFloor = orderedFloors[i]!;
      const upperFloor = orderedFloors[i + 1]!;
      const lowerBoundary = floorBoundaryById.get(lowerFloor.id);
      if (lowerBoundary) lastKnownBoundary = lowerBoundary;
      if (lowerFloor.level < minLevel || upperFloor.level > maxLevel) continue;

      const upperBoundary = floorBoundaryById.get(upperFloor.id);
      const requiredPolygons = [lowerBoundary, upperBoundary].filter((p): p is Polygon => Boolean(p));
      if (requiredPolygons.length === 0 && lastKnownBoundary) {
        requiredPolygons.push(lastKnownBoundary);
      }
      if (requiredPolygons.length === 0) continue;

      const firstPts = requiredPolygons[0]!.points[0];
      if (firstPts) {
        coveredKeys.add(`${upperFloor.id}:${Math.round(firstPts.x)}:${Math.round(firstPts.y)}`);
      }
      results.push({
        kind: 'SHAFT',
        id: shaft.id,
        lowerFloor,
        upperFloor,
        slabFloor: upperFloor,
        requiredPolygons,
        sourceLabel: `MEP shaft "${shaft.id}"`,
      });
    }
  }

  for (const stack of building.mepEngineering?.verticalStacks ?? []) {
    const participating = stack.floorIds
      .map((id) => floorById.get(id))
      .filter((f): f is Floor => Boolean(f))
      .sort((a, b) => a.level - b.level);
    if (participating.length < 2) continue;

    const minLevel = participating[0]!.level;
    const maxLevel = participating[participating.length - 1]!.level;
    const rect = createRect(
      stack.position.x - stack.widthMm / 2,
      stack.position.y - stack.depthMm / 2,
      stack.widthMm,
      stack.depthMm,
    );

    for (let i = 0; i + 1 < orderedFloors.length; i++) {
      const lowerFloor = orderedFloors[i]!;
      const upperFloor = orderedFloors[i + 1]!;
      if (lowerFloor.level < minLevel || upperFloor.level > maxLevel) continue;
      const dedupKey = `${upperFloor.id}:${Math.round(stack.position.x - stack.widthMm / 2)}:${Math.round(stack.position.y - stack.depthMm / 2)}`;
      if (coveredKeys.has(dedupKey)) continue;
      coveredKeys.add(dedupKey);

      results.push({
        kind: 'SHAFT',
        id: stack.id,
        lowerFloor,
        upperFloor,
        slabFloor: upperFloor,
        requiredPolygons: [stack.boundary ?? rect],
        sourceLabel: `vertical shaft stack "${stack.id}"`,
      });
    }
  }

  results.push(...collectRoomShaftCandidates(orderedFloors, coveredKeys));
  return results;
}

function evaluateCrossing(candidate: CrossingCandidate): {
  finding: VerticalSlabCrossingFinding;
  error?: GeometryValidationError;
} {
  const { kind, id, lowerFloor, upperFloor, slabFloor, requiredPolygons, sourceLabel } = candidate;
  const pairLabel = `levels ${lowerFloor.level}->${upperFloor.level} (${lowerFloor.id} -> ${upperFloor.id})`;
  const locationMm = polygonCenterOrZero(requiredPolygons[0]);
  const openingData = resolveOpeningData(slabFloor);

  if (!openingData.available) {
    const reason = `Cannot verify ${sourceLabel} across slab ${slabFloor.id} (level ${slabFloor.level}) for ${pairLabel}: explicit slab opening data is unavailable on ${slabFloor.id}.`;
    return {
      finding: {
        kind,
        id,
        lowerFloorId: lowerFloor.id,
        upperFloorId: upperFloor.id,
        lowerLevel: lowerFloor.level,
        upperLevel: upperFloor.level,
        floorPair: [lowerFloor.level, upperFloor.level],
        slabFloorId: slabFloor.id,
        slabLevel: slabFloor.level,
        status: 'UNAVAILABLE_OPENING_DATA',
        openingSource: 'unavailable',
        requiredAreaMm2: null,
        coveredAreaMm2: null,
        obstructedAreaMm2: null,
        locationMm,
        reason,
      },
      error: {
        code: kind === 'STAIR_CORE' ? 'STAIRCASE_OPENING_UNAVAILABLE' : 'SHAFT_OPENING_UNAVAILABLE',
        severity: 'WARNING',
        elementIds: [id, slabFloor.id],
        floorId: slabFloor.id,
        locationMm,
        description: reason,
        autoCorrected: false,
      },
    };
  }

  if (openingData.polygons.length === 0) {
    const reqArea = requiredPolygons.reduce((sum, p) => {
      const norm = normalizeSimplePolygon(p);
      return norm ? sum + polygonArea(norm) : sum;
    }, 0);
    const reason = `Missing slab opening on ${slabFloor.id} (level ${slabFloor.level}) for ${sourceLabel} crossing ${pairLabel}: slab declares 0 openings.`;
    return {
      finding: {
        kind,
        id,
        lowerFloorId: lowerFloor.id,
        upperFloorId: upperFloor.id,
        lowerLevel: lowerFloor.level,
        upperLevel: upperFloor.level,
        floorPair: [lowerFloor.level, upperFloor.level],
        slabFloorId: slabFloor.id,
        slabLevel: slabFloor.level,
        status: 'MISSING_OPENING',
        openingSource: openingData.source,
        requiredAreaMm2: reqArea > 0 ? reqArea : null,
        coveredAreaMm2: 0,
        obstructedAreaMm2: reqArea > 0 ? reqArea : null,
        locationMm,
        reason,
      },
      error: {
        code: kind === 'STAIR_CORE' ? 'STAIRCASE_OBSTRUCTION' : 'SHAFT_OBSTRUCTION',
        severity: 'CRITICAL',
        elementIds: [id, slabFloor.id],
        floorId: slabFloor.id,
        locationMm,
        description: reason,
        autoCorrected: false,
      },
    };
  }

  const coverage = measureRequiredVsOpenings(requiredPolygons, openingData.polygons);
  if (!coverage.valid) {
    const reason = `Insufficient valid polygon geometry to verify ${sourceLabel} on ${slabFloor.id} (level ${slabFloor.level}) for ${pairLabel}.`;
    return {
      finding: {
        kind,
        id,
        lowerFloorId: lowerFloor.id,
        upperFloorId: upperFloor.id,
        lowerLevel: lowerFloor.level,
        upperLevel: upperFloor.level,
        floorPair: [lowerFloor.level, upperFloor.level],
        slabFloorId: slabFloor.id,
        slabLevel: slabFloor.level,
        status: 'INSUFFICIENT_GEOMETRY',
        openingSource: openingData.source,
        requiredAreaMm2: null,
        coveredAreaMm2: null,
        obstructedAreaMm2: null,
        locationMm,
        reason,
      },
      error: {
        code: kind === 'STAIR_CORE' ? 'STAIRCASE_DISCONTINUITY' : 'SHAFT_OBSTRUCTION',
        severity: 'CRITICAL',
        elementIds: [id, slabFloor.id],
        floorId: slabFloor.id,
        locationMm,
        description: reason,
        autoCorrected: false,
      },
    };
  }

  if (coverage.obstructedAreaMm2 > TOLERANCES.AREA) {
    const reason = `Slab ${slabFloor.id} (level ${slabFloor.level}) obstructs ${coverage.obstructedAreaMm2.toFixed(1)} mm2 of required ${coverage.requiredAreaMm2.toFixed(1)} mm2 opening for ${sourceLabel} crossing ${pairLabel}.`;
    return {
      finding: {
        kind,
        id,
        lowerFloorId: lowerFloor.id,
        upperFloorId: upperFloor.id,
        lowerLevel: lowerFloor.level,
        upperLevel: upperFloor.level,
        floorPair: [lowerFloor.level, upperFloor.level],
        slabFloorId: slabFloor.id,
        slabLevel: slabFloor.level,
        status: 'OBSTRUCTED',
        openingSource: openingData.source,
        requiredAreaMm2: coverage.requiredAreaMm2,
        coveredAreaMm2: coverage.coveredAreaMm2,
        obstructedAreaMm2: coverage.obstructedAreaMm2,
        locationMm,
        reason,
      },
      error: {
        code: kind === 'STAIR_CORE' ? 'STAIRCASE_OBSTRUCTION' : 'SHAFT_OBSTRUCTION',
        severity: 'CRITICAL',
        elementIds: [id, slabFloor.id],
        floorId: slabFloor.id,
        locationMm,
        description: reason,
        autoCorrected: false,
      },
    };
  }

  return {
    finding: {
      kind,
      id,
      lowerFloorId: lowerFloor.id,
      upperFloorId: upperFloor.id,
      lowerLevel: lowerFloor.level,
      upperLevel: upperFloor.level,
      floorPair: [lowerFloor.level, upperFloor.level],
      slabFloorId: slabFloor.id,
      slabLevel: slabFloor.level,
      status: 'VERIFIED_CLEAR',
      openingSource: openingData.source,
      requiredAreaMm2: coverage.requiredAreaMm2,
      coveredAreaMm2: coverage.coveredAreaMm2,
      obstructedAreaMm2: 0,
      locationMm,
      reason: `Slab ${slabFloor.id} (level ${slabFloor.level}) opening clears ${coverage.requiredAreaMm2.toFixed(1)} mm2 required by ${sourceLabel} for ${pairLabel}.`,
    },
  };
}

/**
 * Pure read-only verification of vertical stair-core and shaft continuity across consecutive floor slabs.
 * Never mutates the canonical building or its revision.
 */
export function evaluateVerticalOpeningContinuity(building: Building): VerticalContinuityReport {
  const orderedFloors = [...building.floors].sort((a, b) => a.level - b.level);
  const floorOrderLevels = orderedFloors.map((f) => f.level);

  if (orderedFloors.length < 2) {
    return {
      status: 'NOT_APPLICABLE',
      verified: true,
      floorOrderLevels,
      checkedCrossingCount: 0,
      obstructedCount: 0,
      missingOpeningCount: 0,
      unavailableCount: 0,
      insufficientGeometryCount: 0,
      crossings: [],
      errors: [],
    };
  }

  const candidates = [
    ...collectStairCrossings(orderedFloors),
    ...collectShaftCrossings(building, orderedFloors),
  ];

  if (candidates.length === 0) {
    return {
      status: 'NOT_APPLICABLE',
      verified: true,
      floorOrderLevels,
      checkedCrossingCount: 0,
      obstructedCount: 0,
      missingOpeningCount: 0,
      unavailableCount: 0,
      insufficientGeometryCount: 0,
      crossings: [],
      errors: [],
    };
  }

  const crossings: VerticalSlabCrossingFinding[] = [];
  const errors: GeometryValidationError[] = [];

  for (const candidate of candidates) {
    const outcome = evaluateCrossing(candidate);
    crossings.push(outcome.finding);
    if (outcome.error) errors.push(outcome.error);
  }

  const obstructedCount = crossings.filter((c) => c.status === 'OBSTRUCTED').length;
  const missingOpeningCount = crossings.filter((c) => c.status === 'MISSING_OPENING').length;
  const insufficientGeometryCount = crossings.filter((c) => c.status === 'INSUFFICIENT_GEOMETRY').length;
  const unavailableCount = crossings.filter((c) => c.status === 'UNAVAILABLE_OPENING_DATA').length;

  let status: VerticalContinuityOverallStatus = 'VERIFIED_CLEAR';
  if (obstructedCount > 0) status = 'OBSTRUCTED';
  else if (missingOpeningCount > 0) status = 'MISSING_OPENING';
  else if (insufficientGeometryCount > 0) status = 'INSUFFICIENT_GEOMETRY';
  else if (unavailableCount > 0) status = 'UNAVAILABLE_OPENING_DATA';

  return {
    status,
    verified: status === 'VERIFIED_CLEAR',
    floorOrderLevels,
    checkedCrossingCount: crossings.length,
    obstructedCount,
    missingOpeningCount,
    unavailableCount,
    insufficientGeometryCount,
    crossings,
    errors,
  };
}

export type EngineeringGateOverallStatus = 'PASSED' | 'FAILED' | 'UNVERIFIED';

export interface EngineeringGateCrossingDetail {
  readonly id: string;
  readonly kind: VerticalCrossingKind;
  readonly lowerFloorId: string;
  readonly upperFloorId: string;
  readonly slabFloorId: string;
  readonly lowerLevel: number;
  readonly upperLevel: number;
  readonly floorPair: readonly [number, number];
  readonly status: Exclude<VerticalCrossingStatus, 'VERIFIED_CLEAR'>;
  readonly requiredAreaMm2: number | null;
  readonly providedAreaMm2: number | null;
  readonly obstructedAreaMm2: number | null;
  readonly reason: string;
}

export interface EngineeringGateAssessment {
  readonly projectId: string;
  readonly revision: number;
  readonly revisionHash: string;
  readonly overallStatus: EngineeringGateOverallStatus;
  readonly verified: boolean;
  readonly exportReady: boolean;
  readonly constructionReady: boolean;
  readonly continuityStatus: VerticalContinuityOverallStatus;
  readonly checkedCrossingCount: number;
  readonly obstructedCount: number;
  readonly missingOpeningCount: number;
  readonly unavailableCount: number;
  readonly insufficientGeometryCount: number;
  readonly planarValid: boolean;
  readonly planarDeltaMm2: number | null;
  readonly isStale: boolean;
  readonly staleReason?: string;
  readonly failingCrossings: readonly EngineeringGateCrossingDetail[];
  readonly report: VerticalContinuityReport;
}

export interface EvaluateVerticalContinuityGateOptions {
  readonly planarValid?: boolean;
  readonly planarDeltaMm2?: number | null;
  readonly planarErrorCount?: number;
  readonly checkedProjectId?: string;
  readonly checkedRevisionHash?: string;
  readonly openingDataStale?: boolean;
}

/**
 * Shared overall engineering gate combining vertical continuity (stair/shaft slab
 * openings), optional 2D planar validation, and project/revision-hash binding.
 * Never lets an older green state or score mask a current failure.
 */
export function evaluateVerticalContinuityGate(
  building: Building,
  options: EvaluateVerticalContinuityGateOptions = {},
): EngineeringGateAssessment {
  const report = evaluateVerticalOpeningContinuity(building);
  const revisionHash = canonicalGeometryHash(building);
  const projectId = building.projectId || building.id;
  const metadata = (building.metadata ?? {}) as Record<string, any>;

  const failingCrossings: EngineeringGateCrossingDetail[] = report.crossings
    .filter((c): c is VerticalSlabCrossingFinding & { status: Exclude<VerticalCrossingStatus, 'VERIFIED_CLEAR'> } => c.status !== 'VERIFIED_CLEAR')
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      lowerFloorId: c.lowerFloorId,
      upperFloorId: c.upperFloorId,
      slabFloorId: c.slabFloorId,
      lowerLevel: c.lowerLevel,
      upperLevel: c.upperLevel,
      floorPair: c.floorPair,
      status: c.status,
      requiredAreaMm2: c.requiredAreaMm2,
      providedAreaMm2: c.coveredAreaMm2,
      obstructedAreaMm2: c.obstructedAreaMm2,
      reason: c.reason,
    }));

  const projectMismatch = Boolean(options.checkedProjectId && options.checkedProjectId !== projectId);
  const hashMismatch = Boolean(options.checkedRevisionHash && options.checkedRevisionHash !== revisionHash);
  const metaCheck = metadata?.verticalContinuityCheck as { revisionHash?: string; stale?: boolean } | undefined;
  const metaStale = Boolean(
    options.openingDataStale ||
      metadata?.openingDataStale === true ||
      metaCheck?.stale === true ||
      (metaCheck?.revisionHash && metaCheck.revisionHash !== revisionHash),
  );
  const isStale = projectMismatch || hashMismatch || metaStale;
  const staleReason = projectMismatch
    ? 'Project ID does not match the checked engineering revision'
    : hashMismatch || metaStale
      ? 'Geometry changed after opening check; verification is stale for current revision'
      : undefined;

  const planarValid = options.planarValid !== false && (options.planarErrorCount ?? 0) === 0;
  const hasContinuityFailure =
    report.obstructedCount > 0 || report.missingOpeningCount > 0 || report.insufficientGeometryCount > 0;
  const hasContinuityUnavailable = report.unavailableCount > 0;

  let overallStatus: EngineeringGateOverallStatus;
  if (hasContinuityFailure || !planarValid) {
    overallStatus = 'FAILED';
  } else if (hasContinuityUnavailable || isStale) {
    overallStatus = 'UNVERIFIED';
  } else {
    overallStatus = 'PASSED';
  }

  const verified = overallStatus === 'PASSED';

  return {
    projectId,
    revision: building.version,
    revisionHash,
    overallStatus,
    verified,
    exportReady: verified,
    // This assessment covers openings and optional planar checks only.
    constructionReady: false,
    continuityStatus: report.status,
    checkedCrossingCount: report.checkedCrossingCount,
    obstructedCount: report.obstructedCount,
    missingOpeningCount: report.missingOpeningCount,
    unavailableCount: report.unavailableCount,
    insufficientGeometryCount: report.insufficientGeometryCount,
    planarValid,
    planarDeltaMm2: options.planarDeltaMm2 ?? null,
    isStale,
    ...(staleReason ? { staleReason } : {}),
    failingCrossings,
    report,
  };
}
