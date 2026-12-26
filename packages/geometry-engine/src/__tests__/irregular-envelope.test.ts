import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateAndNormalizeParcel, type CanonicalParcelInput } from '@ai-floor-planner/core';
import {
  computeParcelBuildableRegions,
  largestInscribedRectInRegion,
  verifyPolygonInParcel,
} from '../irregular-envelope';

const PLOTS_FILE = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch-01-14-Execution-Pack/plots-15.json';
const pack = JSON.parse(fs.readFileSync(PLOTS_FILE, 'utf8')) as {
  plots: Array<CanonicalParcelInput & { plotId: string; outerAreaM2: number; netParcelAreaM2: number; testClass: string }>;
};
const byId = Object.fromEntries(pack.plots.map((p) => [p.plotId, p]));

describe('Batch 01.14 — Canonical irregular parcel & buildable envelope engine', () => {
  it('validates all 15 fixture plots with exact areas matching Shapely reference', () => {
    for (const raw of pack.plots) {
      const res = validateAndNormalizeParcel(raw);
      expect(res.valid, `${raw.plotId}: ${JSON.stringify(res.issues)}`).toBe(true);
      expect(res.parcel!.outerAreaM2).toBeCloseTo(raw.outerAreaM2, 4);
      expect(res.parcel!.netParcelAreaM2).toBeCloseTo(raw.netParcelAreaM2, 4);
      // Verify deterministic hash stability
      const res2 = validateAndNormalizeParcel(raw);
      expect(res2.parcel!.siteGeometryHash).toBe(res.parcel!.siteGeometryHash);
    }
  });

  it('preserves physical road tags and setbacks when winding is reversed CW <-> CCW', () => {
    const p04 = byId.P04!;
    const ccw = validateAndNormalizeParcel(p04);
    expect(ccw.valid).toBe(true);
    const n = p04.outerMm.length;
    const cwOuter = [...p04.outerMm].reverse();
    const cwEdges = (p04.edges ?? []).map((e) => ({
      ...e,
      start: n - 1 - e.start,
      end: n - 1 - e.end,
    }));
    const cw = validateAndNormalizeParcel({ ...p04, outerMm: cwOuter, edges: cwEdges });
    expect(cw.valid).toBe(true);
    expect(cw.parcel!.wasReversedFromCw).toBe(true);
    const primaryCcw = ccw.parcel!.edges.find((e) => e.role === 'primaryRoad')!;
    const primaryCw = cw.parcel!.edges.find((e) => e.role === 'primaryRoad')!;
    expect(primaryCw.id).toBe(primaryCcw.id);
    expect(primaryCw.setbackMm).toBe(primaryCcw.setbackMm);
    expect(cw.parcel!.siteGeometryHash).toBe(ccw.parcel!.siteGeometryHash);
  });

  it('rejects bow-tie self-intersection, duplicate vertices, zero area, and declared area conflict', () => {
    const bowtie = validateAndNormalizeParcel({
      outerMm: [[0, 0], [48000, 54000], [48000, 0], [0, 54000]],
    });
    expect(bowtie.valid).toBe(false);
    expect(bowtie.issues.some((i) => i.code === 'SELF_INTERSECTION')).toBe(true);

    const dup = validateAndNormalizeParcel({
      outerMm: [[0, 0], [10000, 0], [10000, 0], [10000, 10000], [0, 10000]],
    });
    expect(dup.valid).toBe(false);
    expect(dup.issues.some((i) => i.code === 'DUPLICATE_VERTEX')).toBe(true);

    const mismatch = validateAndNormalizeParcel(byId.P01!, { declaredPlotAreaSqm: 1200 });
    expect(mismatch.valid).toBe(false);
    expect(mismatch.issues.some((i) => i.code === 'DECLARED_AREA_MISMATCH')).toBe(true);

    const dimConflict = validateAndNormalizeParcel(byId.P04!, { declaredPlotWidthMm: 30000 });
    expect(dimConflict.valid).toBe(false);
    expect(dimConflict.issues.some((i) => i.code === 'DIMENSION_CONFLICT')).toBe(true);

    const badHole = validateAndNormalizeParcel({
      outerMm: [[0, 0], [20000, 0], [20000, 20000], [0, 20000]],
      holeRingsMm: [[[15000, 5000], [25000, 5000], [25000, 15000], [15000, 15000]]],
    });
    expect(badHole.valid).toBe(false);
    expect(badHole.issues.some((i) => i.code === 'INVALID_HOLE')).toBe(true);
  });

  it('handles P10 split neck, P11 hole, P12 easement, P14 rigid twin, and P15 empty envelope', () => {
    const p10 = validateAndNormalizeParcel(byId.P10!).parcel!;
    const r10 = computeParcelBuildableRegions(p10);
    expect(r10.regions.length).toBeGreaterThanOrEqual(2);
    // Only the east component meets E6 (primaryRoad); the west component is isolated by the 3 m neck!
    expect(r10.regions.filter((r) => r.hasRoadAccess)).toHaveLength(1);
    expect(r10.regions.some((r) => !r.hasRoadAccess)).toBe(true);

    const p11 = validateAndNormalizeParcel(byId.P11!).parcel!;
    const r11 = computeParcelBuildableRegions(p11);
    expect(r11.regions.length).toBeGreaterThanOrEqual(1);
    expect(r11.regions[0]!.holeRingsMm.length).toBe(1);
    expect(p11.netParcelAreaM2).toBeCloseTo(4360, 4);

    const p12 = validateAndNormalizeParcel(byId.P12!).parcel!;
    const r12 = computeParcelBuildableRegions(p12);
    expect(r12.regions.length).toBeGreaterThanOrEqual(1);
    expect(r12.regions[0]!.holeRingsMm.length).toBe(1); // diagonal easement punches internal hole
    expect(p12.netParcelAreaM2).toBeCloseTo(4608, 4); // no-build NOT deducted from net area

    const p01 = validateAndNormalizeParcel(byId.P01!).parcel!;
    const p14 = validateAndNormalizeParcel(byId.P14!).parcel!;
    const r01 = computeParcelBuildableRegions(p01);
    const r14 = computeParcelBuildableRegions(p14);
    expect(r14.totalBuildableAreaM2).toBeCloseTo(r01.totalBuildableAreaM2, 2);

    const p15 = validateAndNormalizeParcel(byId.P15!).parcel!;
    const r15 = computeParcelBuildableRegions(p15);
    expect(r15.empty).toBe(true);
    expect(r15.regions).toHaveLength(0);
    expect(r15.minDeficitMm).toBeCloseTo(500, 1);
  });

  it('catches a building edge crossing a concave L notch even when all corners lie inside', () => {
    const p05 = validateAndNormalizeParcel(byId.P05!).parcel!;
    // All 4 corners inside P05, yet top-right edge bridges straight across the concave notch (22000,24000)!
    const bridging = {
      points: [
        { x: 5000, y: 5000 },
        { x: 40000, y: 5000 },
        { x: 40000, y: 20000 },
        { x: 18000, y: 40000 },
        { x: 5000, y: 40000 },
      ],
    };
    const chk = verifyPolygonInParcel(bridging, p05);
    expect(chk.inside).toBe(false);
    expect(chk.notchCrossed).toBe(true);
    expect(chk.outsideAreaMm2).toBeGreaterThan(1000);
  });

  it('computes usable inscribed rectangles inside P04, P05, and P06 buildable envelopes', () => {
    for (const id of ['P04', 'P05', 'P06'] as const) {
      const p = validateAndNormalizeParcel(byId[id]!).parcel!;
      const res = computeParcelBuildableRegions(p);
      expect(res.regions.length).toBeGreaterThanOrEqual(1);
      const rect = largestInscribedRectInRegion(res.regions[0]!, 0);
      expect(rect).not.toBeNull();
      expect(rect!.width).toBeGreaterThan(8000);
      expect(rect!.height).toBeGreaterThan(8000);
      const chk = verifyPolygonInParcel(rect!.worldPoly, p);
      expect(chk.inside, `${id}: ${JSON.stringify(chk)}`).toBe(true);
    }
  });
});
