import { describe, expect, it } from 'vitest';
import { Direction, type Point } from '@ai-floor-planner/core';
import {
  extractUniqueParcelCorners,
  resolveEditablePointSnap,
  resolveProjectedPointSnap,
  SNAP_TOLERANCE_PX_2D,
  SNAP_TOLERANCE_PX_3D,
} from '../snapping';
import { computeSiteSetbackPolygons } from '../site-setback-geometry';

function stripClosing(pts: readonly Point[]): Point[] {
  if (pts.length > 2) {
    const a = pts[0]!;
    const b = pts[pts.length - 1]!;
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-3) return pts.slice(0, -1);
  }
  return [...pts];
}

function sameRingUpToCycleAndWinding(a: readonly Point[], b: readonly Point[], tol = 1e-2): boolean {
  const ra = stripClosing(a);
  const rb = stripClosing(b);
  if (ra.length !== rb.length || ra.length < 3) return false;
  const n = ra.length;
  for (const cand of [rb, [...rb].reverse()]) {
    for (let shift = 0; shift < n; shift++) {
      let ok = true;
      for (let i = 0; i < n; i++) {
        const pa = ra[i]!;
        const pb = cand[(i + shift) % n]!;
        if (Math.hypot(pa.x - pb.x, pa.y - pb.y) > tol) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
  }
  return false;
}

describe('parcel vertex extraction & editable point snapping', () => {
  it('extracts unique corners from a concave L-parcel and deduplicates repeated closing vertex', () => {
    const lWithClosingDuplicate = [
      { x: 0, y: 0 },
      { x: 30000, y: 0 },
      { x: 30000, y: 15000 },
      { x: 16000, y: 15000 },
      { x: 16000, y: 25000 },
      { x: 0, y: 25000 },
      { x: 0, y: 0 },
    ];

    const corners = extractUniqueParcelCorners({ points: lWithClosingDuplicate });
    expect(corners).toHaveLength(6);
    expect(corners.filter((c) => c.x === 0 && c.y === 0)).toHaveLength(1);

    const concave = corners.find((c) => c.x === 16000 && c.y === 15000);
    expect(concave).toBeDefined();
    expect(concave!.isConcave).toBe(true);
    expect(corners.filter((c) => c.isConcave)).toHaveLength(1);
  });

  it('returns empty targets cleanly when plotBoundary is missing or degenerate', () => {
    expect(extractUniqueParcelCorners(null)).toEqual([]);
    expect(extractUniqueParcelCorners({ points: [] })).toEqual([]);
    expect(extractUniqueParcelCorners({ points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }] })).toEqual([]);
  });

  it('snaps inside tolerance, preserves raw/grid outside tolerance, and handles competing targets', () => {
    const parcelCorners = extractUniqueParcelCorners({
      points: [
        { x: 50000, y: 40000 },
        { x: 80000, y: 40000 },
        { x: 80000, y: 55125 },
        { x: 66125, y: 55125 },
        { x: 66125, y: 65000 },
        { x: 50000, y: 65000 },
      ],
    });

    // Zoom scale 0.05 px/mm -> 14 px tolerance = 280 mm
    const tolMm = SNAP_TOLERANCE_PX_2D / 0.05;
    expect(tolMm).toBe(280);

    // Just inside tolerance (200 mm from non-grid inside corner 66125, 55125)
    const insideSnap = resolveEditablePointSnap({
      rawPointMm: { x: 66300, y: 55220 },
      parcelCorners,
      wallEndpoints: [],
      snapToleranceMm: tolMm,
      gridStepMm: 100,
      snapEnabled: true,
    });
    expect(insideSnap.snapKind).toBe('parcel-corner');
    expect(insideSnap.point).toEqual({ x: 66125, y: 55125 });
    expect(insideSnap.targetCorner?.isConcave).toBe(true);

    // Just outside tolerance (310 mm away) falls back to 100mm grid without snapping to parcel corner
    const outsideSnap = resolveEditablePointSnap({
      rawPointMm: { x: 66435, y: 55125 },
      parcelCorners,
      wallEndpoints: [],
      snapToleranceMm: tolMm,
      gridStepMm: 100,
      snapEnabled: true,
    });
    expect(outsideSnap.snapKind).toBe('grid');
    expect(outsideSnap.targetCorner).toBeNull();
    expect(outsideSnap.point).toEqual({ x: 66400, y: 55100 });

    // Competing wall endpoint closer than parcel corner wins cleanly
    const wallWins = resolveEditablePointSnap({
      rawPointMm: { x: 66300, y: 55125 },
      parcelCorners,
      wallEndpoints: [{ x: 66330, y: 55125 }],
      snapToleranceMm: tolMm,
      gridStepMm: 100,
      snapEnabled: true,
    });
    expect(wallWins.snapKind).toBe('wall-endpoint');
    expect(wallWins.point).toEqual({ x: 66330, y: 55125 });

    // Coincident wall endpoint + parcel corner snaps cleanly to parcel corner target
    const coincidentWins = resolveEditablePointSnap({
      rawPointMm: { x: 66200, y: 55150 },
      parcelCorners,
      wallEndpoints: [{ x: 66125, y: 55125 }],
      snapToleranceMm: tolMm,
      gridStepMm: 100,
      snapEnabled: true,
    });
    expect(coincidentWins.snapKind).toBe('parcel-corner');
    expect(coincidentWins.point).toEqual({ x: 66125, y: 55125 });
  });

  it('selects 15px projected target over 17px target even when 17px target is closer in model space across two oblique zooms', () => {
    const concaveCorner = extractUniqueParcelCorners({
      points: [
        { x: 0, y: 0 },
        { x: 30000, y: 0 },
        { x: 30000, y: 25000 },
        { x: 16000, y: 25000 },
        { x: 16000, y: 15000 },
        { x: 0, y: 15000 },
      ],
    });
    expect(SNAP_TOLERANCE_PX_3D).toBe(16);

    // Zoom 1: oblique foreshortening (X un-foreshortened: 0.05 px/mm, Y depth-compressed: 0.015 px/mm)
    const projectZoom1 = (pt: Point): Point => ({
      x: 400 + (pt.x - 16000) * 0.05,
      y: 300 + (pt.y - 14000) * 0.015,
    });
    // Pointer hits floor plane at raw (16000, 14000) -> client (400, 300)
    // Concave parcel corner (16000, 15000): world dist = 1000 mm, screen dist = 15 px (eligible <= 16 px)
    // Competing wall endpoint (16340, 14000): world dist = 340 mm (closer in model!), screen dist = 17 px (ineligible > 16 px)
    const snapZoom1 = resolveProjectedPointSnap({
      pointerScreenPx: { x: 400, y: 300 },
      rawPointMm: { x: 16000, y: 14000 },
      parcelCorners: concaveCorner,
      wallEndpoints: [{ x: 16340, y: 14000 }],
      projectPointMmToScreen: projectZoom1,
      snapTolerancePx: SNAP_TOLERANCE_PX_3D,
      gridStepMm: 500,
      snapEnabled: true,
    });
    expect(snapZoom1.snapKind).toBe('parcel-corner');
    expect(snapZoom1.point).toEqual({ x: 16000, y: 15000 });
    expect(snapZoom1.screenDistancePx).toBeCloseTo(15, 5);

    // Reverse case at Zoom 1: wall endpoint at 15 px (800 mm) beats parcel corner at 17 px
    const snapReverseZoom1 = resolveProjectedPointSnap({
      pointerScreenPx: { x: 400 + 17, y: 300 },
      rawPointMm: { x: 16340, y: 14000 },
      parcelCorners: concaveCorner,
      wallEndpoints: [{ x: 16340, y: 15000 }],
      projectPointMmToScreen: projectZoom1,
      snapTolerancePx: SNAP_TOLERANCE_PX_3D,
      gridStepMm: 500,
      snapEnabled: true,
    });
    expect(snapReverseZoom1.snapKind).toBe('wall-endpoint');
    expect(snapReverseZoom1.point).toEqual({ x: 16340, y: 15000 });
    expect(snapReverseZoom1.screenDistancePx).toBeCloseTo(15, 5);

    // Zoom 2: zoomed in (X: 0.08 px/mm, Y: 0.025 px/mm)
    const projectZoom2 = (pt: Point): Point => ({
      x: 400 + (pt.x - 16000) * 0.08,
      y: 300 + (pt.y - 14400) * 0.025,
    });
    // Pointer hits floor at (16000, 14400) -> client (400, 300)
    // Concave corner (16000, 15000): world dist = 600 mm, screen dist = 15 px (eligible)
    // Competing wall endpoint (16212.5, 14400): world dist = 212.5 mm (closer in model!), screen dist = 17 px (ineligible)
    const snapZoom2 = resolveProjectedPointSnap({
      pointerScreenPx: { x: 400, y: 300 },
      rawPointMm: { x: 16000, y: 14400 },
      parcelCorners: concaveCorner,
      wallEndpoints: [{ x: 16212.5, y: 14400 }],
      projectPointMmToScreen: projectZoom2,
      snapTolerancePx: SNAP_TOLERANCE_PX_3D,
      gridStepMm: 500,
      snapEnabled: true,
    });
    expect(snapZoom2.snapKind).toBe('parcel-corner');
    expect(snapZoom2.point).toEqual({ x: 16000, y: 15000 });
    expect(snapZoom2.screenDistancePx).toBeCloseTo(15, 5);

    // Preserves coincident parcel-corner/wall-endpoint priority
    const coincident3d = resolveProjectedPointSnap({
      pointerScreenPx: projectZoom2({ x: 16000, y: 15000 }),
      rawPointMm: { x: 16000, y: 15000 },
      parcelCorners: concaveCorner,
      wallEndpoints: [{ x: 16000, y: 15000 }],
      projectPointMmToScreen: projectZoom2,
      snapTolerancePx: SNAP_TOLERANCE_PX_3D,
      gridStepMm: 500,
      snapEnabled: true,
    });
    expect(coincident3d.snapKind).toBe('parcel-corner');

    // Preserves grid fallback when all candidates exceed 16 px
    const fallbackGrid = resolveProjectedPointSnap({
      pointerScreenPx: { x: 400 - 20, y: 300 },
      rawPointMm: { x: 15750, y: 14400 },
      parcelCorners: concaveCorner,
      wallEndpoints: [{ x: 16212.5, y: 14400 }],
      projectPointMmToScreen: projectZoom2,
      snapTolerancePx: SNAP_TOLERANCE_PX_3D,
      gridStepMm: 500,
      snapEnabled: true,
    });
    expect(fallbackGrid.snapKind).toBe('grid');
    expect(fallbackGrid.point).toEqual({ x: 16000, y: 14500 });
  });

  it('computes multi-ring parcel-relative declared setbacks matching CAD SITE outlines without polluting snap targets', () => {
    // 1. East-facing L-shaped parcel acceptance fixture from statutory-setback-service.test.ts
    const eastLParcel: Point[] = [
      { x: 0, y: 0 },
      { x: 30000, y: 0 },
      { x: 30000, y: 25000 },
      { x: 16000, y: 25000 },
      { x: 16000, y: 15000 },
      { x: 0, y: 15000 },
    ];
    const rings = computeSiteSetbackPolygons(
      { points: eastLParcel },
      { front: 3000, rear: 2000, left: 1500, right: 2000 },
      Direction.East,
    );
    expect(rings).toHaveLength(1);
    expect(
      sameRingUpToCycleAndWinding(rings[0]!, [
        { x: 2000, y: 1500 },
        { x: 27000, y: 1500 },
        { x: 27000, y: 23000 },
        { x: 18000, y: 23000 },
        { x: 18000, y: 13000 },
        { x: 2000, y: 13000 },
      ]),
    ).toBe(true);

    // Keep setback vertices out of parcel snap targets
    const parcelTargets = extractUniqueParcelCorners({ points: eastLParcel });
    for (const setbackPt of rings[0]!) {
      expect(
        parcelTargets.some((t) => Math.hypot(t.x - setbackPt.x, t.y - setbackPt.y) < 1),
      ).toBe(false);
    }

    // 2. Narrow neck disappears -> two separate buildable regions rendered independently
    const dumbbellParcel: Point[] = [
      { x: 0, y: 0 },
      { x: 10000, y: 0 },
      { x: 10000, y: 8000 },
      { x: 14000, y: 8000 },
      { x: 14000, y: 0 },
      { x: 24000, y: 0 },
      { x: 24000, y: 10000 },
      { x: 0, y: 10000 },
    ];
    const splitRings = computeSiteSetbackPolygons(
      { points: dumbbellParcel },
      { front: 1500, rear: 1500, left: 1500, right: 1500 },
      Direction.North,
    );
    expect(splitRings).toHaveLength(2);

    // 3. Setbacks consume parcel -> 0 setback rings while parcel corners remain intact
    const smallParcel: Point[] = [
      { x: 0, y: 0 },
      { x: 6000, y: 0 },
      { x: 6000, y: 6000 },
      { x: 0, y: 6000 },
    ];
    const consumedRings = computeSiteSetbackPolygons(
      { points: smallParcel },
      { front: 3500, rear: 3500, left: 1000, right: 1000 },
      Direction.North,
    );
    expect(consumedRings).toEqual([]);
    expect(extractUniqueParcelCorners({ points: smallParcel })).toHaveLength(4);
  });
});
