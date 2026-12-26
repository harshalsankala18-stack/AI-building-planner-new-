/**
 * Snapping and alignment operations.
 */

import type { Point, Polygon, Room, Wall, AlignmentGuide } from '@ai-floor-planner/core';

export interface ParcelCornerTarget {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly isConcave: boolean;
}

export type EditableSnapKind = 'parcel-corner' | 'wall-endpoint' | 'grid' | 'none';

export interface EditablePointSnapResult {
  readonly point: Point;
  readonly snapKind: EditableSnapKind;
  readonly targetCorner: ParcelCornerTarget | null;
  readonly distanceMm: number;
}

export interface ProjectedSnapCandidateResult extends EditablePointSnapResult {
  readonly screenDistancePx: number | null;
}

export const SNAP_TOLERANCE_PX_2D = 14;
export const SNAP_TOLERANCE_PX_3D = 16;

/**
 * Extracts unique canonical parcel corner targets in millimetres from site.plotBoundary,
 * collapsing consecutive duplicates and any repeated closing vertex.
 */
export function extractUniqueParcelCorners(
  plotBoundary?: Polygon | readonly Point[] | null,
  epsilonMm = 0.5,
): ParcelCornerTarget[] {
  const rawPoints = Array.isArray(plotBoundary)
    ? plotBoundary
    : plotBoundary && typeof plotBoundary === 'object' && 'points' in plotBoundary
      ? plotBoundary.points
      : undefined;
  if (!Array.isArray(rawPoints) || rawPoints.length < 3) return [];

  const unique: Point[] = [];
  for (const pt of rawPoints) {
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const isDuplicate = unique.some(
      (existing) => Math.hypot(existing.x - pt.x, existing.y - pt.y) <= epsilonMm,
    );
    if (!isDuplicate) {
      unique.push({ x: Math.round(pt.x * 1000) / 1000, y: Math.round(pt.y * 1000) / 1000 });
    }
  }

  if (unique.length < 3) return [];

  let signedArea2 = 0;
  for (let i = 0; i < unique.length; i++) {
    const a = unique[i]!;
    const b = unique[(i + 1) % unique.length]!;
    signedArea2 += a.x * b.y - b.x * a.y;
  }
  const windingSign = signedArea2 >= 0 ? 1 : -1;

  return unique.map((curr, index) => {
    const prev = unique[(index - 1 + unique.length) % unique.length]!;
    const next = unique[(index + 1) % unique.length]!;
    const cross =
      (curr.x - prev.x) * (next.y - curr.y) - (curr.y - prev.y) * (next.x - curr.x);
    return {
      index,
      x: curr.x,
      y: curr.y,
      isConcave: cross * windingSign < -1e-3,
    };
  });
}

/**
 * Resolves a dragged handle or placed point against canonical parcel corners, existing
 * wall endpoints, and grid snap without mutating the source targets.
 */
export function resolveEditablePointSnap(args: {
  readonly rawPointMm: Point;
  readonly parcelCorners: readonly ParcelCornerTarget[];
  readonly wallEndpoints?: readonly Point[];
  readonly snapToleranceMm: number;
  readonly gridStepMm: number;
  readonly snapEnabled: boolean;
}): EditablePointSnapResult {
  const { rawPointMm, parcelCorners, wallEndpoints = [], snapToleranceMm, gridStepMm, snapEnabled } = args;
  if (!snapEnabled) {
    return {
      point: rawPointMm,
      snapKind: 'none',
      targetCorner: null,
      distanceMm: 0,
    };
  }

  const tol = Math.max(0, snapToleranceMm);
  let bestCorner: ParcelCornerTarget | null = null;
  let bestCornerDist = Infinity;
  for (const corner of parcelCorners) {
    const dist = Math.hypot(rawPointMm.x - corner.x, rawPointMm.y - corner.y);
    if (dist <= tol && dist < bestCornerDist) {
      bestCornerDist = dist;
      bestCorner = corner;
    }
  }

  let bestWallPt: Point | null = null;
  let bestWallDist = Infinity;
  for (const wp of wallEndpoints) {
    if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.y)) continue;
    const dist = Math.hypot(rawPointMm.x - wp.x, rawPointMm.y - wp.y);
    if (dist <= tol && dist < bestWallDist) {
      bestWallDist = dist;
      bestWallPt = wp;
    }
  }

  if (bestCorner && bestWallPt) {
    const coincident = Math.hypot(bestCorner.x - bestWallPt.x, bestCorner.y - bestWallPt.y) <= 1.0;
    if (coincident || bestCornerDist + 1.0 < bestWallDist) {
      return {
        point: { x: bestCorner.x, y: bestCorner.y },
        snapKind: 'parcel-corner',
        targetCorner: bestCorner,
        distanceMm: bestCornerDist,
      };
    }
    return {
      point: { x: bestWallPt.x, y: bestWallPt.y },
      snapKind: 'wall-endpoint',
      targetCorner: null,
      distanceMm: bestWallDist,
    };
  }

  if (bestCorner) {
    return {
      point: { x: bestCorner.x, y: bestCorner.y },
      snapKind: 'parcel-corner',
      targetCorner: bestCorner,
      distanceMm: bestCornerDist,
    };
  }

  if (bestWallPt) {
    return {
      point: { x: bestWallPt.x, y: bestWallPt.y },
      snapKind: 'wall-endpoint',
      targetCorner: null,
      distanceMm: bestWallDist,
    };
  }

  if (gridStepMm > 0) {
    const snapped = snapToGrid(rawPointMm, gridStepMm);
    return {
      point: snapped,
      snapKind: 'grid',
      targetCorner: null,
      distanceMm: Math.hypot(rawPointMm.x - snapped.x, rawPointMm.y - snapped.y),
    };
  }

  return {
    point: rawPointMm,
    snapKind: 'none',
    targetCorner: null,
    distanceMm: 0,
  };
}

/**
 * Resolves a pointer coordinate against candidate parcel corners and wall endpoints
 * using each candidate's projected screen-space pixel distance (`<= snapTolerancePx`)
 * before world-space grid fallback. Prevents oblique perspective foreshortening from
 * preferring a model-closer candidate whose projected distance exceeds the pixel radius.
 */
export function resolveProjectedPointSnap(args: {
  readonly pointerScreenPx: Point;
  readonly rawPointMm: Point;
  readonly parcelCorners: readonly ParcelCornerTarget[];
  readonly wallEndpoints?: readonly Point[];
  readonly projectPointMmToScreen: (pointMm: Point) => Point | null;
  readonly snapTolerancePx: number;
  readonly gridStepMm: number;
  readonly snapEnabled: boolean;
}): ProjectedSnapCandidateResult {
  const {
    pointerScreenPx,
    rawPointMm,
    parcelCorners,
    wallEndpoints = [],
    projectPointMmToScreen,
    snapTolerancePx,
    gridStepMm,
    snapEnabled,
  } = args;

  if (!snapEnabled) {
    return {
      point: rawPointMm,
      snapKind: 'none',
      targetCorner: null,
      distanceMm: 0,
      screenDistancePx: null,
    };
  }

  const tolPx = Math.max(0, snapTolerancePx);

  let bestCorner: ParcelCornerTarget | null = null;
  let bestCornerPx = Infinity;
  let bestCornerWorldDist = Infinity;
  for (const corner of parcelCorners) {
    const projected = projectPointMmToScreen({ x: corner.x, y: corner.y });
    if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) continue;
    const screenDist = Math.hypot(projected.x - pointerScreenPx.x, projected.y - pointerScreenPx.y);
    if (screenDist > tolPx) continue;
    const worldDist = Math.hypot(rawPointMm.x - corner.x, rawPointMm.y - corner.y);
    if (
      screenDist < bestCornerPx - 1e-6 ||
      (Math.abs(screenDist - bestCornerPx) <= 1e-6 && worldDist < bestCornerWorldDist)
    ) {
      bestCornerPx = screenDist;
      bestCornerWorldDist = worldDist;
      bestCorner = corner;
    }
  }

  let bestWallPt: Point | null = null;
  let bestWallPx = Infinity;
  let bestWallWorldDist = Infinity;
  for (const wp of wallEndpoints) {
    if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.y)) continue;
    const projected = projectPointMmToScreen(wp);
    if (!projected || !Number.isFinite(projected.x) || !Number.isFinite(projected.y)) continue;
    const screenDist = Math.hypot(projected.x - pointerScreenPx.x, projected.y - pointerScreenPx.y);
    if (screenDist > tolPx) continue;
    const worldDist = Math.hypot(rawPointMm.x - wp.x, rawPointMm.y - wp.y);
    if (
      screenDist < bestWallPx - 1e-6 ||
      (Math.abs(screenDist - bestWallPx) <= 1e-6 && worldDist < bestWallWorldDist)
    ) {
      bestWallPx = screenDist;
      bestWallWorldDist = worldDist;
      bestWallPt = wp;
    }
  }

  if (bestCorner && bestWallPt) {
    const coincident = Math.hypot(bestCorner.x - bestWallPt.x, bestCorner.y - bestWallPt.y) <= 1.0;
    if (coincident || bestCornerPx <= bestWallPx + 0.5) {
      return {
        point: { x: bestCorner.x, y: bestCorner.y },
        snapKind: 'parcel-corner',
        targetCorner: bestCorner,
        distanceMm: bestCornerWorldDist,
        screenDistancePx: bestCornerPx,
      };
    }
    return {
      point: { x: bestWallPt.x, y: bestWallPt.y },
      snapKind: 'wall-endpoint',
      targetCorner: null,
      distanceMm: bestWallWorldDist,
      screenDistancePx: bestWallPx,
    };
  }

  if (bestCorner) {
    return {
      point: { x: bestCorner.x, y: bestCorner.y },
      snapKind: 'parcel-corner',
      targetCorner: bestCorner,
      distanceMm: bestCornerWorldDist,
      screenDistancePx: bestCornerPx,
    };
  }

  if (bestWallPt) {
    return {
      point: { x: bestWallPt.x, y: bestWallPt.y },
      snapKind: 'wall-endpoint',
      targetCorner: null,
      distanceMm: bestWallWorldDist,
      screenDistancePx: bestWallPx,
    };
  }

  if (gridStepMm > 0) {
    const snapped = snapToGrid(rawPointMm, gridStepMm);
    return {
      point: snapped,
      snapKind: 'grid',
      targetCorner: null,
      distanceMm: Math.hypot(rawPointMm.x - snapped.x, rawPointMm.y - snapped.y),
      screenDistancePx: null,
    };
  }

  return {
    point: rawPointMm,
    snapKind: 'none',
    targetCorner: null,
    distanceMm: 0,
    screenDistancePx: null,
  };
}

/** Snap a point to the nearest grid intersection. */
export function snapToGrid(point: Point, gridSize: number): Point {
  return {
    x: Math.round(point.x / gridSize) * gridSize,
    y: Math.round(point.y / gridSize) * gridSize,
  };
}

/** Snap to the nearest wall endpoint within threshold. */
export function snapToWallEndpoint(
  point: Point,
  walls: Wall[],
  threshold: number,
): Point | null {
  let closest: Point | null = null;
  let minDist = threshold;

  for (const wall of walls) {
    for (const wp of [wall.startPoint, wall.endPoint]) {
      const dist = Math.sqrt(
        (point.x - wp.x) ** 2 + (point.y - wp.y) ** 2,
      );
      if (dist < minDist) {
        minDist = dist;
        closest = wp;
      }
    }
  }

  return closest;
}

/** Align a room to the nearest room edge within threshold. Returns the best offset. */
export function alignToNearest(
  room: Room,
  otherRooms: Room[],
  threshold: number,
): Point {
  let bestDx = 0;
  let bestDy = 0;
  let bestDistX = threshold;
  let bestDistY = threshold;

  const roomLeft = room.x;
  const roomRight = room.x + room.width;
  const roomTop = room.y;
  const roomBottom = room.y + room.height;

  for (const other of otherRooms) {
    if (other.id === room.id) continue;

    const otherLeft = other.x;
    const otherRight = other.x + other.width;
    const otherTop = other.y;
    const otherBottom = other.y + other.height;

    // X alignment candidates
    const xCandidates = [
      { diff: otherLeft - roomLeft, dist: Math.abs(otherLeft - roomLeft) },
      { diff: otherRight - roomRight, dist: Math.abs(otherRight - roomRight) },
      { diff: otherLeft - roomRight, dist: Math.abs(otherLeft - roomRight) },
      { diff: otherRight - roomLeft, dist: Math.abs(otherRight - roomLeft) },
    ];

    for (const c of xCandidates) {
      if (c.dist < bestDistX) {
        bestDistX = c.dist;
        bestDx = c.diff;
      }
    }

    // Y alignment candidates
    const yCandidates = [
      { diff: otherTop - roomTop, dist: Math.abs(otherTop - roomTop) },
      { diff: otherBottom - roomBottom, dist: Math.abs(otherBottom - roomBottom) },
      { diff: otherTop - roomBottom, dist: Math.abs(otherTop - roomBottom) },
      { diff: otherBottom - roomTop, dist: Math.abs(otherBottom - roomTop) },
    ];

    for (const c of yCandidates) {
      if (c.dist < bestDistY) {
        bestDistY = c.dist;
        bestDy = c.diff;
      }
    }
  }

  return { x: room.x + bestDx, y: room.y + bestDy };
}

/** Find alignment guides for a room being moved. */
export function findAlignmentGuides(
  room: Room,
  otherRooms: Room[],
  threshold: number = 50,
): AlignmentGuide[] {
  const guides: AlignmentGuide[] = [];
  const roomEdges = {
    left: room.x,
    right: room.x + room.width,
    top: room.y,
    bottom: room.y + room.height,
    centerX: room.x + room.width / 2,
    centerY: room.y + room.height / 2,
  };

  for (const other of otherRooms) {
    if (other.id === room.id) continue;

    const otherEdges = {
      left: other.x,
      right: other.x + other.width,
      top: other.y,
      bottom: other.y + other.height,
      centerX: other.x + other.width / 2,
      centerY: other.y + other.height / 2,
    };

    // Vertical guides (X alignment)
    for (const rx of [roomEdges.left, roomEdges.right, roomEdges.centerX]) {
      for (const ox of [otherEdges.left, otherEdges.right, otherEdges.centerX]) {
        if (Math.abs(rx - ox) < threshold) {
          guides.push({
            type: 'vertical',
            position: ox,
            sourceId: other.id,
          });
        }
      }
    }

    // Horizontal guides (Y alignment)
    for (const ry of [roomEdges.top, roomEdges.bottom, roomEdges.centerY]) {
      for (const oy of [otherEdges.top, otherEdges.bottom, otherEdges.centerY]) {
        if (Math.abs(ry - oy) < threshold) {
          guides.push({
            type: 'horizontal',
            position: oy,
            sourceId: other.id,
          });
        }
      }
    }
  }

  return guides;
}
