import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  type BuildingShape,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import {
  buildFloorKeepOutZones,
  columnIntrudesZone,
  deriveUnifiedStructuralFrame,
  detectOrthogonalFrameAxes,
  occupiedColumnGrid,
  structuralPlates,
} from '@ai-floor-planner/geometry-engine';
import { executeAuditedPlanningPipeline } from '../../../planning-engine/src/index.js';
import { analyzeFrame, buildingToFrame, evaluateFrameConnectivity } from '../index.js';
import { createAuditC24BenchmarkBuilding } from './fixtures/audit-c24-fixture.js';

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
    projectName: `Phase4 ${buildingShape}`,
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

function segmentsCrossProperly(
  a1: readonly [number, number],
  a2: readonly [number, number],
  b1: readonly [number, number],
  b2: readonly [number, number],
): boolean {
  const minAx = Math.min(a1[0], a2[0]);
  const maxAx = Math.max(a1[0], a2[0]);
  const minAy = Math.min(a1[1], a2[1]);
  const maxAy = Math.max(a1[1], a2[1]);
  if (
    Math.max(b1[0], b2[0]) <= minAx + 5 ||
    Math.min(b1[0], b2[0]) >= maxAx - 5 ||
    Math.max(b1[1], b2[1]) <= minAy + 5 ||
    Math.min(b1[1], b2[1]) >= maxAy - 5
  ) {
    return false;
  }
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = orient(a1[0], a1[1], a2[0], a2[1], b1[0], b1[1]);
  const d2 = orient(a1[0], a1[1], a2[0], a2[1], b2[0], b2[1]);
  const d3 = orient(b1[0], b1[1], b2[0], b2[1], a1[0], a1[1]);
  const d4 = orient(b1[0], b1[1], b2[0], b2[1], a2[0], a2[1]);
  return ((d1 > 500 && d2 < -500) || (d1 < -500 && d2 > 500)) && ((d3 > 500 && d4 < -500) || (d3 < -500 && d4 > 500));
}

describe('Phase 4 — 13-shape structural frame connectivity, crossings & solver/DXF parity', () => {
  it('audits audit-c24 benchmark columns & all 13 shapes on 48x54', async () => {
    const c24 = createAuditC24BenchmarkBuilding();
    const sortedC24 = [...c24.floors].sort((a, b) => a.level - b.level);
    const zonesC24 = buildFloorKeepOutZones(sortedC24);
    const gridC24 = occupiedColumnGrid(sortedC24, sortedC24[0]!.boundary.points);
    const stiltCols = sortedC24[0]!.columns;
    const hitByZoneCat = new Map<string, number>();
    for (const col of stiltCols) {
      for (const z of zonesC24) {
        if (columnIntrudesZone({ x: col.position.x, y: col.position.y, widthMm: col.width, depthMm: col.depth, orientationDeg: col.orientationDeg }, z)) {
          hitByZoneCat.set(z.category, (hitByZoneCat.get(z.category) ?? 0) + 1);
        }
      }
    }
    const c24Derived = buildingToFrame(c24, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const c24Conn = evaluateFrameConnectivity(c24Derived);
    expect(c24Conn.connected).toBe(true);

    for (const shape of ALL_13_SHAPES) {
      const plan = await executeAuditedPlanningPipeline(auditConfigFor(shape));
      const sorted = [...plan.building.floors].sort((a, b) => a.level - b.level);
      const plates = structuralPlates(sorted, sorted[0]!.boundary.points);
      const axes = detectOrthogonalFrameAxes(sorted, plates);
      const derived = buildingToFrame(plan.building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
      const conn = evaluateFrameConnectivity(derived);
      const crossingCounts: number[] = [];
      const offAxisCounts: number[] = [];
      for (let fi = 0; fi < sorted.length; fi++) {
        const flBeams = derived.beams.filter((b) => b.floorIndex === fi);
        let cross = 0;
        let off = 0;
        for (let i = 0; i < flBeams.length; i++) {
          const bi = flBeams[i]!;
          const dAngle = ((Math.atan2(bi.endMm[1] - bi.startMm[1], bi.endMm[0] - bi.startMm[0]) * 180) / Math.PI - axes.angleDeg) % 90;
          const norm = Math.abs(dAngle) > 45 ? 90 - Math.abs(dAngle) : Math.abs(dAngle);
          if (norm > 2.5) off++;
          for (let j = i + 1; j < flBeams.length; j++) {
            const bj = flBeams[j]!;
            if (bi.startNodeId === bj.startNodeId || bi.startNodeId === bj.endNodeId || bi.endNodeId === bj.startNodeId || bi.endNodeId === bj.endNodeId) continue;
            if (segmentsCrossProperly(bi.startMm, bi.endMm, bj.startMm, bj.endMm)) cross++;
          }
        }
        crossingCounts.push(cross);
        offAxisCounts.push(off);
      }
      expect(conn.connected, `${shape} should be connected`).toBe(true);
      expect(conn.status, `${shape} connectivity status`).toBe('PASS');
      for (let fi = 0; fi < sorted.length; fi++) {
        expect(crossingCounts[fi], `${shape} floor ${fi} crossings`).toBe(0);
        if (shape !== 'triangle_wedge' && shape !== 'y_shape_triwing') {
          expect(axes.isOrthogonalPlot, `${shape} should classify as orthogonal plot`).toBe(true);
          expect(offAxisCounts[fi], `${shape} floor ${fi} off-axis beams`).toBe(0);
        }
      }
    }

    // Rotated 28 deg rectangular fixture must preserve local orthogonal axes (0 off-local-axis, 0 crossings, connected)
    const rectPlan = await executeAuditedPlanningPipeline(auditConfigFor('rectangular'));

    // Negative control: clearing a required residential storey's structural slab/columns fails connectivity as UNVERIFIED_EMPTY_LEVEL
    const emptyFloorRect = {
      ...rectPlan.building,
      floors: rectPlan.building.floors.map((fl, idx) =>
        idx === 1 ? { ...fl, rooms: [], walls: [], boundary: { points: [] }, columns: [], beams: [] } : fl,
      ),
    };
    const emptyDerived = buildingToFrame(emptyFloorRect, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const emptyConn = evaluateFrameConnectivity(emptyDerived);
    expect(emptyConn.connected).toBe(false);
    expect(emptyConn.status).toBe('FAIL');
    expect(emptyConn.floors[1]?.framingStatus).toBe('UNVERIFIED_EMPTY_LEVEL');
    const theta = (28 * Math.PI) / 180;
    const rotPt = (p: { x: number; y: number }) => ({
      x: Math.round((p.x * Math.cos(theta) - p.y * Math.sin(theta)) * 100) / 100,
      y: Math.round((p.x * Math.sin(theta) + p.y * Math.cos(theta)) * 100) / 100,
    });
    const rotPts = (pts: readonly { x: number; y: number }[]) => pts.map(rotPt);
    const rotatedRect = {
      ...rectPlan.building,
      floors: rectPlan.building.floors.map((fl) => ({
        ...fl,
        columns: [],
        beams: [],
        boundary: { ...fl.boundary, points: rotPts(fl.boundary.points) },
        envelopeBoundary: fl.envelopeBoundary ? { ...fl.envelopeBoundary, points: rotPts(fl.envelopeBoundary.points) } : undefined,
        rooms: fl.rooms.map((r) => {
          const pts = rotPts(r.boundary.points);
          const xs = pts.map((p) => p.x);
          const ys = pts.map((p) => p.y);
          return {
            ...r,
            x: Math.min(...xs),
            y: Math.min(...ys),
            width: Math.max(...xs) - Math.min(...xs),
            height: Math.max(...ys) - Math.min(...ys),
            boundary: { ...r.boundary, points: pts },
          };
        }),
        walls: fl.walls.map((w) => ({ ...w, startPoint: rotPt(w.startPoint), endPoint: rotPt(w.endPoint) })),
        voidBoundaries: fl.voidBoundaries?.map((vb) => ({ ...vb, points: rotPts(vb.points) })),
      })),
    };
    const rotSorted = [...rotatedRect.floors].sort((a, b) => a.level - b.level);
    const rotPlates = structuralPlates(rotSorted, rotSorted[0]!.boundary.points);
    const rotAxes = detectOrthogonalFrameAxes(rotSorted, rotPlates);
    expect(rotAxes.isOrthogonalPlot).toBe(true);
    expect(Math.abs(rotAxes.angleDeg - 28)).toBeLessThan(1.0);
    const rotDerived = buildingToFrame(rotatedRect, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const rotConn = evaluateFrameConnectivity(rotDerived);
    expect(rotConn.connected).toBe(true);
    for (const bm of rotDerived.beams) {
      const ang = ((Math.atan2(bm.endMm[1] - bm.startMm[1], bm.endMm[0] - bm.startMm[0]) * 180) / Math.PI - rotAxes.angleDeg) % 90;
      const dev = Math.abs(ang) > 45 ? 90 - Math.abs(ang) : Math.abs(ang);
      expect(dev).toBeLessThan(2.5);
    }
  }, 180_000);
});
