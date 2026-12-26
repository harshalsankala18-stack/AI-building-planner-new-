import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  type BuildingShape,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { occupiedFloorPlate, polygonArea } from '@ai-floor-planner/geometry-engine';
import { evaluateVerticalContinuityGate } from '@ai-floor-planner/geometry-engine';
import { executeAuditedPlanningPipeline } from '../index';

const ALL_13_SHAPES: readonly BuildingShape[] = [
  'rectangular',
  'h_shape',
  'u_shape',
  't_shape',
  'l_shape',
  'cruciform_plus',
  'curved_arc',
  'triangle_wedge',
  'y_shape_triwing',
  'c_shape_courtyard',
  'o_shape_donut',
  'butterfly_pinwheel',
  's_shape_serpentine',
];

function auditConfigFor(buildingShape: BuildingShape): MultiSheetApartmentConfig {
  return {
    projectName: `Audit ${buildingShape}`,
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: [Direction.North],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    numTypicalFloors: 4,
    verticalStackType: 'STILT_PLUS_N',
    parkingMode: 'STILT_ONLY',
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'generic_maharashtra',
    flatsPerFloor: 4,
    buildingShape,
    areaMode: 'auto_built_up',
    units: [
      { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
      { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
    ],
    siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    includeStudyRoom: false,
    includeSeparateDining: false,
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror',
    balconyGeometry: buildingShape === 'curved_arc' ? 'curved_arc' : 'straight',
  };
}

describe('Phase 3 — 13-shape silhouette fidelity, shaft continuity & architectural quality', () => {
  it('verifies distinct floor outlines, holes/courts, clear shafts & quality across all 13 shapes on 48x54', async () => {
    const outlinesByShape = new Map<string, string>();
    const results: Array<Record<string, unknown>> = [];

    for (const shape of ALL_13_SHAPES) {
      const res = await executeAuditedPlanningPipeline(auditConfigFor(shape));
      const f1 = res.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' || Boolean(f.apartmentUnits?.length))!;
      const occupied = occupiedFloorPlate(f1);
      const occupiedOuterRings = occupied.length;
      const occupiedHoleRings = occupied.reduce((n, poly) => n + Math.max(0, poly.length - 1), 0);
      const voidCount = (f1.voidBoundaries?.length ?? 0) + f1.rooms.filter((r) => r.openToSky).length;
      const f2 = res.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' && f.id !== f1.id) ?? f1;
      const stilt = res.building.floors.find((f) => f.floorUse === 'STILT_PARKING');
      const gate = evaluateVerticalContinuityGate(res.building);
      const occupiedSig = JSON.stringify(
        occupied.map((poly) => poly.map((ring) => ring.map(([x, y]) => [Math.round(x), Math.round(y)]))),
      );
      outlinesByShape.set(shape, occupiedSig);

      results.push({
        shape,
        boundaryVertices: f1.boundary.points.length,
        occupiedOuterVertices: occupied[0]?.[0]?.length ? occupied[0][0].length - 1 : 0,
        occupiedOuterRings,
        occupiedHoleRings,
        voidCount,
        f1VoidLen: f1.voidBoundaries?.length ?? 'undef',
        f2VoidLen: f2.voidBoundaries?.length ?? 'undef',
        stiltVoidLen: stilt?.voidBoundaries?.length ?? 'undef',
        gateChecked: gate.checkedCrossingCount,
        gateUnavail: gate.unavailableCount,
        obstructedCrossings: gate.failingCrossings.length,
        failingCrossingsSample: gate.failingCrossings.slice(0, 2).map((fc) => ({
          id: fc.id,
          kind: fc.kind,
          pair: `${fc.lowerLevel}->${fc.upperLevel}`,
          slab: fc.slabFloorId,
          req: fc.requiredAreaMm2,
          prov: fc.providedAreaMm2,
          src: gate.report.crossings.find((c) => c.id === fc.id && c.slabFloorId === fc.slabFloorId)?.openingSource,
        })),
        valErrors: res.validationReport.errors.filter((e) => !e.autoCorrected && e.severity === 'CRITICAL').map((e) => e.description),
        score: res.building.qualityScore?.totalScore ?? null,
        issues: res.building.qualityScore?.issues ?? [],
        boundaryM2: Number((polygonArea(f1.boundary) / 1e6).toFixed(1)),
      });
    }

    console.info('PHASE3_MATRIX=' + JSON.stringify(results));

    const rowsByShape = new Map(results.map((r) => [r.shape as BuildingShape, r]));

    // Check pairwise uniqueness on occupied plate for shapes that used to collide
    expect(outlinesByShape.get('h_shape')).not.toBe(outlinesByShape.get('rectangular'));
    expect(outlinesByShape.get('c_shape_courtyard')).not.toBe(outlinesByShape.get('u_shape'));
    expect(outlinesByShape.get('o_shape_donut')).not.toBe(outlinesByShape.get('butterfly_pinwheel'));

    // Shape-specific geometric signatures on all 13 presets
    expect(rowsByShape.get('h_shape')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(12);
    expect(rowsByShape.get('u_shape')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(12);
    expect(rowsByShape.get('t_shape')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(12);
    expect(rowsByShape.get('l_shape')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(10);
    expect(rowsByShape.get('cruciform_plus')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(12);
    expect(rowsByShape.get('curved_arc')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(24);
    expect(rowsByShape.get('triangle_wedge')!.boundaryVertices).toBe(3);
    expect(rowsByShape.get('y_shape_triwing')!.boundaryVertices as number).toBeGreaterThanOrEqual(9);
    expect(rowsByShape.get('c_shape_courtyard')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(8);
    expect(rowsByShape.get('o_shape_donut')!.occupiedHoleRings as number).toBeGreaterThanOrEqual(1);
    expect(rowsByShape.get('butterfly_pinwheel')!.occupiedOuterVertices as number).toBeGreaterThanOrEqual(16);
    expect(rowsByShape.get('s_shape_serpentine')!.boundaryVertices as number).toBeGreaterThanOrEqual(24);

    for (const row of results) {
      expect(row.obstructedCrossings, `${row.shape} obstructedCrossings`).toBe(0);
    }
  }, 120_000);

  it('rejects infeasible tight plots cleanly with structured stair infeasibility', async () => {
    const tightConfig: MultiSheetApartmentConfig = {
      ...auditConfigFor('s_shape_serpentine'),
      plotWidthMm: 22000,
      plotDepthMm: 24000,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    };
    const tightRes = await executeAuditedPlanningPipeline(tightConfig);
    expect(tightRes.building.floors.length).toBeGreaterThan(0);
    expect(tightRes.validationReport).toBeDefined();
    expect(tightRes.validationReport.isValid).toBe(false);
    expect(
      tightRes.validationReport.errors.some(
        (e) => e.code === 'STAIR_ENCLOSURE_INFEASIBLE' && e.severity === 'CRITICAL',
      ),
    ).toBe(true);
  }, 60_000);

  it('supports multi-road and rotated h_shape orientation variants independently', async () => {
    const multiRoadConfig: MultiSheetApartmentConfig = {
      ...auditConfigFor('h_shape'),
      plotWidthMm: 50000,
      plotDepthMm: 52000,
      roadAccessSides: [Direction.North, Direction.West],
      siteOrientationDeg: 18,
    } as MultiSheetApartmentConfig;
    const rotRes = await executeAuditedPlanningPipeline(multiRoadConfig);
    const gate = evaluateVerticalContinuityGate(rotRes.building);
    expect(gate.failingCrossings).toHaveLength(0);
    const f1 = rotRes.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' || Boolean(f.apartmentUnits?.length))!;
    expect(f1.apartmentUnits?.length).toBe(4);
    expect(occupiedFloorPlate(f1)[0]?.[0]?.length ?? 0).toBeGreaterThanOrEqual(12);
  }, 60_000);
});
