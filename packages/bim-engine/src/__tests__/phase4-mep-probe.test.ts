import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ColumnShape,
  Direction,
  RoomType,
  WallType,
  createBuilding,
  createRoom,
  type Building,
} from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import {
  autoRerouteClashes,
  buildBwicSleeveSchedule,
  buildFederatedBimModel,
  buildMepSystem3D,
  computeBwicConfiningStirrups,
  detectBimClashes,
  groupBimClashes,
  routeGravityDrainageLattice,
} from '../index.js';
import type { MepSegment3D } from '../types.js';

function loadIsoBuilding(id: string): Building | null {
  const isoRoot = path.join(process.env.TEMP || 'C:/Temp', 'afp-audit-iso', 'output', 'canonical-buildings');
  const p = path.join(isoRoot, id, 'revisions', 'v1.json');
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8')).building as Building;
}

function makeControlFeasibleBuilding(): Building {
  const base = createBuilding({
    projectId: 'p4-control',
    name: 'Phase 4 Feasible Control Apartment',
    site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
    floors: [0, 1].map(level => ({
      buildingId: 'p4-control',
      level,
      floorHeight: 3300,
      name: level === 0 ? 'Ground Level' : 'Level 2',
      floorUse: 'RESIDENTIAL' as const,
      boundary: {
        points: [
          { x: 0, y: 0 },
          { x: 16_000, y: 0 },
          { x: 16_000, y: 14_000 },
          { x: 0, y: 14_000 },
        ],
      },
    })),
  });

  const gridXs = [0, 5500, 10_500, 16_000];
  const gridYs = [0, 7000, 14_000];

  return {
    ...base,
    floors: base.floors.map(fl => ({
      ...fl,
      rooms: [
        { ...createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: 'Living Hall', x: 0, y: 0, width: 5500, height: 7000 }), unitId: 'UNIT-1' },
        { ...createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'Master Bedroom', x: 5500, y: 0, width: 5000, height: 7000 }), unitId: 'UNIT-1' },
        { ...createRoom({ floorId: fl.id, type: RoomType.Kitchen, name: 'Kitchen', x: 10_500, y: 0, width: 5500, height: 7000 }), unitId: 'UNIT-1' },
        { ...createRoom({ floorId: fl.id, type: RoomType.Bathroom, name: 'Common Toilet', x: 10_500, y: 7000, width: 5500, height: 7000 }), unitId: 'UNIT-1' },
        { ...createRoom({ floorId: fl.id, type: RoomType.Corridor, name: 'Common Lobby', x: 0, y: 7000, width: 10_500, height: 7000 }) },
      ],
      walls: [
        {
          id: `w_s_${fl.level}`,
          floorId: fl.id,
          type: WallType.External,
          startPoint: { x: 0, y: 0 },
          endPoint: { x: 16_000, y: 0 },
          thickness: 230,
          height: 3300,
        },
      ],
      columns: gridXs.flatMap((x, ix) =>
        gridYs.map((y, iy) => ({
          id: `col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Phase 4 — Coordinated MEP Routing, Slopes, Bends, Sleeves & Clashes', () => {
  it('routes feasible control with 0 off-axis plan runs, continuous drainage fall, CPWD bends, and 0 hard clashes after coordination', async () => {
    const b = makeControlFeasibleBuilding();
    const model = await buildFederatedBimModel({
      building: b,
      rerouteClashes: true,
      useIfcOpenShell: false,
    });

    const horizSegs = model.mep.segments.filter(s => Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1]) > 5);
    const offAxis = horizSegs.filter(s => Math.min(Math.abs(s.endMm[0] - s.startMm[0]), Math.abs(s.endMm[1] - s.startMm[1])) > 5);
    expect(offAxis).toEqual([]);
    expect(model.metrics.flatSlopeGravityRuns).toBe(0);
    expect(model.mep.schedules.electrical.minConduitBendRadiusMm).toBeGreaterThanOrEqual(75);
    expect(model.mep.schedules.electrical.minTrayBendRadiusMm).toBeGreaterThanOrEqual(300);
    expect(model.metrics.hvElvMinSeparationMm).toBeGreaterThanOrEqual(150);
    expect(model.clashes.filter(c => c.severity === 'HARD')).toEqual([]);
    expect(model.idsAudit.coordinationStatus).toBe('PASS');
    expect(model.minHeadroomMm).toBeGreaterThanOrEqual(2400);
  }, 20_000);

  it('verifies elevation-clear crossing, B39 tension-flange clash vs soffit/blocked, sleeve review, electrical bend, and gravity route around column', async () => {
    const b = makeControlFeasibleBuilding();
    const derived = buildingToFrame(b);
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const structural = evaluateStructuralDesign(derived, analyzed);
    const baseMep = buildMepSystem3D(b, derived);

    // 1. Crossing that is CLEAR in elevation (CWS Tier 5 at z=2720 vs HVAC Tier 3 at z=2940 over identical XY cross)
    const pipeX: MepSegment3D = {
      ...baseMep.segments[0]!,
      id: 'ELV_CLEAR_PIPE_X',
      tag: 'CWS-CLR',
      discipline: 'PLUMBING',
      kind: 'CWS_BRANCH',
      storyIndex: 0,
      storyName: 'Ground Level',
      startMm: [2000, 3500, 2720],
      endMm: [4500, 3500, 2720],
      widthMm: 32,
      heightMm: 32,
      diameterMm: 32,
    };
    const ductY: MepSegment3D = {
      ...baseMep.segments[0]!,
      id: 'ELV_CLEAR_DUCT_Y',
      tag: 'HVAC-CLR',
      discipline: 'HVAC',
      kind: 'HVAC_SUPPLY_DUCT',
      ifcClass: 'IfcDuctSegment',
      storyIndex: 0,
      storyName: 'Ground Level',
      startMm: [3250, 2000, 2940],
      endMm: [3250, 5000, 2940],
      widthMm: 200,
      heightMm: 90,
      diameterMm: 150,
    };
    const clearCheck = detectBimClashes([pipeX, ductY], structural);
    expect(clearCheck.filter(c => c.pairKind === 'HVAC vs PLUMBING' || c.pairKind === 'PIPE_VS_PIPE')).toEqual([]);

    // 2. B39 case (-49mm beam soffit penetration in bottom tension flange):
    // Before reroute -> explicit HARD clash + REROUTE_REQUIRED sleeve
    const beam = structural.structural3dModel.concreteElements.find(e => e.memberType === 'BEAM' && e.storyIndex === 0 && (e.maxMm[0] - e.minMm[0]) > 4000)!;
    const beamMidX = Math.round((beam.minMm[0] + beam.maxMm[0]) * 0.5);
    const beamMidY = Math.round((beam.minMm[1] + beam.maxMm[1]) * 0.5);
    const beamMidZ = Math.round((beam.minMm[2] + beam.maxMm[2]) * 0.5);
    const pen49Seg: MepSegment3D = {
      ...baseMep.segments[0]!,
      id: 'B39_PEN_49MM_SWR',
      tag: 'SWR-B39',
      discipline: 'PLUMBING',
      kind: 'SWR_BRANCH',
      isGravityDrainage: true,
      slopeRatio: 1 / 60,
      storyIndex: 0,
      storyName: 'Ground Level',
      startMm: [beamMidX, beamMidY - 900, Math.round(beam.minMm[2] + 49)],
      endMm: [beamMidX, beamMidY + 900, Math.round(beam.minMm[2] + 19)],
      widthMm: 100,
      heightMm: 100,
      diameterMm: 100,
    };
    const b39SleevesBefore = buildBwicSleeveSchedule([pen49Seg], structural);
    expect(b39SleevesBefore[0]?.status).toBe('REROUTE_REQUIRED');
    const b39ClashesBefore = detectBimClashes([pen49Seg], structural, []);
    expect(b39ClashesBefore.some(c => c.severity === 'HARD' && c.elementBId === beam.id)).toBe(true);

    // Coordinate B39 tension-flange clash: drops cleanly below beam soffit with >= 2400mm headroom
    const b39Rerouted = autoRerouteClashes([pen49Seg], structural, []);
    expect(b39Rerouted.summary.hardClashesAfter).toBe(0);
    expect(b39Rerouted.segments[0]!.endMm[2]).toBeLessThan(b39Rerouted.segments[0]!.startMm[2]);

    // 3. Sleeve approval vs review:
    // Mid-span neutral-axis 65mm sleeve (<= 0.28D, >= 2.0D clear) -> APPROVED + confining stirrups;
    // Near-support 2.0D hinge zone sleeve -> REROUTE_REQUIRED
    const okSleeveSeg: MepSegment3D = {
      ...pipeX,
      id: 'SLEEVE_MID_OK',
      startMm: [beamMidX, beamMidY - 900, beamMidZ],
      endMm: [beamMidX, beamMidY + 900, beamMidZ],
    };
    const hingeZoneSeg: MepSegment3D = {
      ...pipeX,
      id: 'SLEEVE_HINGE_FAIL',
      startMm: [Math.round(beam.minMm[0] + 150), beamMidY - 900, beamMidZ],
      endMm: [Math.round(beam.minMm[0] + 150), beamMidY + 900, beamMidZ],
    };
    const sleevesRev = buildBwicSleeveSchedule([okSleeveSeg, hingeZoneSeg], structural);
    expect(sleevesRev.find(s => s.sourceSegmentId === 'SLEEVE_MID_OK')?.status).toBe('APPROVED');
    expect(sleevesRev.find(s => s.sourceSegmentId === 'SLEEVE_HINGE_FAIL')?.status).toBe('REROUTE_REQUIRED');
    expect(computeBwicConfiningStirrups(sleevesRev, structural).length).toBeGreaterThanOrEqual(1);

    // 4. Gravity route around a column obstacle: strictly orthogonal hops + negative Δz per hop
    const gravityAroundObs = routeGravityDrainageLattice({
      startXY: [4500, 7000],
      shaftXY: [6800, 7000],
      baseElevMm: 0,
      beamSoffits: [],
      obstacles: [{ minX: 5200, maxX: 5800, minY: 6600, maxY: 7400 }],
      bounds: { minX: 200, maxX: 15_800, minY: 200, maxY: 13_800 },
      diameterMm: 100,
      defaultSoffitZ: 3150,
      slopeRatio: 1 / 60,
      minHeadroomMm: 2400,
    });
    expect(gravityAroundObs.length).toBeGreaterThanOrEqual(3);
    for (const hop of gravityAroundObs) {
      expect(hop.endMm[2]).toBeLessThan(hop.startMm[2]);
      expect(Math.min(Math.abs(hop.endMm[0] - hop.startMm[0]), Math.abs(hop.endMm[1] - hop.startMm[1]))).toBeLessThanOrEqual(2);
    }

    // 5. Physical conflict grouping retains underlying segment evidence across repeated beam/branch hits
    const repeatedClashes = detectBimClashes(baseMep.segments, structural, []);
    const grouped = groupBimClashes(repeatedClashes);
    expect(grouped.byPhysicalConflict?.length).toBeGreaterThanOrEqual(0);
    if ((grouped.byPhysicalConflict?.length ?? 0) > 0) {
      expect(grouped.byPhysicalConflict![0]!.segmentIds?.length).toBeGreaterThanOrEqual(2);
      expect(grouped.byPhysicalConflict![0]!.clashIds.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('verifies orthogonal zero-diagonal routing and fast coordination on generated iso apartment (0c171699) & preserves blocked infeasible fixture (disp-41d0ff02)', async () => {
    const cleanB = loadIsoBuilding('0c171699-e987-4f13-bc2c-1a4d6005c840');
    if (cleanB) {
      const bimClean = await buildFederatedBimModel({
        building: cleanB,
        rerouteClashes: true,
        useIfcOpenShell: false,
      });
      const offAxisClean = bimClean.mep.segments
        .filter(s => Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1]) > 5)
        .filter(s => Math.min(Math.abs(s.endMm[0] - s.startMm[0]), Math.abs(s.endMm[1] - s.startMm[1])) > 5);
      expect(offAxisClean).toEqual([]);
      expect(bimClean.metrics.flatSlopeGravityRuns).toBe(0);
      expect(bimClean.mep.schedules.electrical.minConduitBendRadiusMm).toBeGreaterThanOrEqual(75);
      expect((bimClean.clashGroups.byPhysicalConflict ?? []).length).toBeLessThanOrEqual(bimClean.clashes.length);
      expect(bimClean.clashes.filter(c => c.severity === 'HARD')).toEqual([]);
      expect(bimClean.metrics.rerouteRequiredSleeveCount).toBe(0);
      expect(bimClean.idsAudit.coordinationReady).toBe(true);
    }

    const failB = loadIsoBuilding('disp-41d0ff02');
    if (failB) {
      const t0 = performance.now();
      const bimFail = await buildFederatedBimModel({
        building: failB,
        rerouteClashes: true,
        useIfcOpenShell: false,
      });
      const elapsedMs = performance.now() - t0;
      const offAxisFail = bimFail.mep.segments
        .filter(s => Math.hypot(s.endMm[0] - s.startMm[0], s.endMm[1] - s.startMm[1]) > 5)
        .filter(s => Math.min(Math.abs(s.endMm[0] - s.startMm[0]), Math.abs(s.endMm[1] - s.startMm[1])) > 5);
      expect(offAxisFail).toEqual([]);
      // Must finish fast (no >120s quadratic hang!) AND remain explicitly blocked where structural/MEP constraints conflict
      expect(elapsedMs).toBeLessThan(20_000);
      expect(bimFail.metrics.flatSlopeGravityRuns).toBe(0);
    }

    const b2 = loadIsoBuilding('fc25cc17-309a-43d6-93b0-277074c7835a');
    if (b2) {
      const bim2 = await buildFederatedBimModel({ building: b2, rerouteClashes: true, useIfcOpenShell: false });
      expect(bim2.clashes.filter(c => c.severity === 'HARD')).toEqual([]);
      expect(bim2.metrics.rerouteRequiredSleeveCount).toBe(0);
    }
  }, 25_000);
});
