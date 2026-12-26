import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES, Direction,
  type Building, type BuildingShape, type MultiSheetApartmentConfig, type GeometryValidationReport,
} from '@ai-floor-planner/core';
import { occupiedFloorPlate, rotatePoint, rotatePolygon } from '@ai-floor-planner/geometry-engine';
import { executeAuditedPlanningPipeline } from '@ai-floor-planner/planning-engine';
import {
  analyzeFrame, buildingToFrame, buildPart2Outputs, evaluateFrameConnectivity,
  evaluateStructuralDesign, scoreStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { handleProjectGeneration } from '../api/generation-routes.js';

// Synthetic comparison inputs only. A successful run measures repeatability, never design approval.
const options = { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500', sbcKnM2: 320 } as const;
const cases = [
  ['R01', 'rectangular'], ['R02', 'rectangular'], ['R03', 'h_shape'], ['R04', 's_shape_serpentine'],
  ['R05', 'triangle_wedge'], ['R06', 'triangle_wedge'], ['R07', 'o_shape_donut'], ['R08', 'rectangular'],
  ['R09', 'rectangular'], ['R10', 'h_shape'], ['R11', 'h_shape'], ['R12', 'rectangular'],
] as const;

const additionalShapes = [
  ['S01', 'u_shape'], ['S02', 't_shape'], ['S03', 'l_shape'], ['S04', 'cruciform_plus'],
  ['S05', 'curved_arc'], ['S06', 'y_shape_triwing'], ['S07', 'c_shape_courtyard'],
  ['S08', 'butterfly_pinwheel'],
] as const;

function config(id: string, buildingShape: BuildingShape): MultiSheetApartmentConfig {
  const small = id === 'R01';
  const tight = id === 'R06';
  const mixed = id === 'R09';
  return {
    projectName: 'M1 ' + buildingShape,
    plotWidthMm: small ? 24000 : tight ? 30000 : 48000,
    plotDepthMm: small ? 20000 : tight ? 40000 : 54000,
    roadWidthMm: 12000, roadAccessSides: [Direction.North],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    numTypicalFloors: 4, verticalStackType: 'STILT_PLUS_N', parkingMode: 'STILT_ONLY',
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', jurisdiction: 'generic_maharashtra',
    flatsPerFloor: small ? 2 : 4, buildingShape, areaMode: 'auto_built_up',
    units: [
      { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 },
      ...(small ? [] : [
        { unitIndex: 3, bhkType: '3BHK' as const, hasUtilityBalcony: true, targetCarpetSqFt: 1250 },
        { unitIndex: 4, bhkType: mixed ? '4BHK' as const : '3BHK' as const, hasUtilityBalcony: true, targetCarpetSqFt: mixed ? 1600 : 1250 },
      ]),
    ],
    siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES, includeStudyRoom: false, includeSeparateDining: false,
    interFlatOtsMode: tight ? 'none' : 'compact_ots', flatOrientationMode: 'opposite_mirror', balconyGeometry: buildingShape === 'curved_arc' ? 'curved_arc' : 'straight',
  };
}

// A framing-only stress case. Transform the plate and wall inputs, then derive fresh members.
function rotateFrameInput(building: Building): Building {
  const turn = 28;
  // rotatePolygon otherwise turns each room around its own centroid.
  const origin = { x: 0, y: 0 };
  return { ...building, floors: building.floors.map(f => ({
    ...f, columns: [], beams: [],
    boundary: rotatePolygon(f.boundary, turn, origin),
    envelopeBoundary: f.envelopeBoundary && rotatePolygon(f.envelopeBoundary, turn, origin),
    voidBoundaries: f.voidBoundaries?.map(v => rotatePolygon(v, turn, origin)),
    walls: f.walls.map(w => ({ ...w, startPoint: rotatePoint(w.startPoint, turn, origin), endPoint: rotatePoint(w.endPoint, turn, origin) })),
    rooms: f.rooms.map(r => {
      const boundary = rotatePolygon(r.boundary, turn, origin);
      const xs = boundary.points.map(p => p.x);
      const ys = boundary.points.map(p => p.y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { ...r, boundary, x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }),
  })) };
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// Ignore run-specific IDs, timestamps and provider timings. Include actual positions, not just totals.
function geometry(building: Building) {
  return building.floors.map(f => ({
    level: f.level, boundary: f.boundary.points, voids: f.voidBoundaries?.map(v => v.points),
    occupied: occupiedFloorPlate(f),
    apartments: f.apartmentUnits?.map(u => [u.unitType, u.boundary.points]),
    rooms: f.rooms.map(r => [
      r.type, r.boundary.points, r.unitId ? f.apartmentUnits?.findIndex(u => u.id === r.unitId) ?? -1 : null,
    ]),
    walls: f.walls.map(w => [w.startPoint, w.endPoint, w.thickness]),
    doors: f.doors.map(d => [d.position, d.width, d.height]),
    windows: f.windows.map(w => [w.position, w.width, w.height]),
    columns: f.columns.map(c => [c.position, c.width, c.depth, c.orientationDeg]),
    beams: f.beams?.map(b => [b.startPoint, b.endPoint, b.widthMm, b.depthMm]),
  }));
}

async function inspect(id: string, shape: BuildingShape) {
  const request = config(id, shape);
  const { status, json } = await handleProjectGeneration({ config: request, seed: 1 }, { gemini: null });
  if (id === 'R06') {
    expect(status).toBe(422);
    expect(json).toMatchObject({ error: { code: 'FEASIBILITY_ERROR', cause: 'TRIANGLE_ATRIUM_CLEARANCE' } });
    expect(json).not.toHaveProperty('building');
    return { id, shape, status, cause: 'TRIANGLE_ATRIUM_CLEARANCE' };
  }
  expect(status, id).toBe(200);
  const { building, validationReport } = json as { building: Building; validationReport: GeometryValidationReport };
  const fresh = (await executeAuditedPlanningPipeline(building)).validationReport;
  const input = id === 'R08' ? rotateFrameInput(building) : building;
  const derived = buildingToFrame(input, {
    ...options,
    ...(id === 'R10' ? { waterTableDepthM: 1 } : {}),
    ...(id === 'R11' ? { foundationPreference: 'piled_raft_cprf' as const } : {}),
  });
  const index = building.floors.findIndex(f => f.floorUse === 'RESIDENTIAL');
  expect(index).toBeGreaterThanOrEqual(0);
  const floor = building.floors[index]!;
  const remove = new Set(id === 'R12' ? derived.beams.filter(b => b.floorIndex === index).map(b => b.id) : []);
  const frame = {
    ...derived, beams: derived.beams.filter(b => !remove.has(b.id)),
    frame: { ...derived.frame, elements: derived.frame.elements.filter(e => !remove.has(e.id)) },
  };
  const connectivity = evaluateFrameConnectivity(frame);
  if (id === 'R12') {
    expect(remove.size).toBeGreaterThan(0);
    expect(connectivity.connected).toBe(false);
    expect(connectivity.affectedFloors).toContain(index);
  }
  const nodeIndex = new Map(frame.frame.nodes.map((n, i) => [n.id, i]));
  const result = {
    id, shape, status,
    requestSha256: digest(request),
    inputs: {
      designCode: derived.designCode, zone: derived.seismicZone, concrete: derived.concreteGrade, steel: derived.steelGrade,
      soilType: derived.soilType, settlementProfileSupplied: !!derived.settlementProfile,
      waterTableDepthM: derived.waterTableDepthM, sbcKnM2: derived.sbcKnM2, framingSystem: derived.framingSystem,
      foundationPreference: derived.foundationPreference, seismicWeightKn: derived.seismicWeightKn,
    },
    geometrySha256: digest(geometry(building)),
    frameSha256: digest([
      frame.frame.nodes.map(n => [n.positionMm, n.restraints]),
      frame.frame.elements.map(e => [nodeIndex.get(e.start), nodeIndex.get(e.end), e.widthMm, e.depthMm, e.elasticModulusMpa]),
      frame.frame.loadCases.map(c => c.nodalLoads.map(l => [nodeIndex.get(l.nodeId), l.components])),
      frame.columns.map(c => [c.floorIndex, c.xMm, c.yMm, c.widthMm, c.depthMm]),
      frame.beams.map(b => [b.floorIndex, b.startMm, b.endMm, b.widthMm, b.depthMm]),
    ]),
    reportedValid: validationReport.isValid, freshValid: fresh.isValid, planarDeltaMm2: fresh.planarDeltaMm2,
    violations: [...new Set(fresh.errors.map(v => v.code))].sort(),
    connected: connectivity.connected, affectedFloors: connectivity.affectedFloors,
    components: connectivity.floors[index]?.componentSizes,
    isolated: connectivity.floors[index]?.isolatedColumnTags,
    firstResidential: {
      rooms: floor.rooms.length, windows: floor.windows.length, columns: floor.columns.length, beams: floor.beams?.length,
      frameColumns: frame.columns.filter(c => c.floorIndex === index).length,
      frameBeams: frame.beams.filter(b => b.floorIndex === index).length,
    },
  };
  if (id !== 'R10' && id !== 'R11') return result;
  const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
  const evaluation = evaluateStructuralDesign(derived, analysis);
  const summary = evaluation.foundationSummary;
  if (!evaluation.part2Foundation) throw new Error(id + ' missing foundation quantities');
  const part2 = buildPart2Outputs(building, derived, analysis, evaluation, scoreStructuralDesign(evaluation, building), {
    sbcKnM2: options.sbcKnM2, foundationType: id === 'R10' ? 'auto' : 'piled_raft_cprf',
    footingProfile: derived.footingProfile, installedCostRateInput: derived.costScheduleInput,
  });
  return {
    ...result,
    foundation: {
      selected: summary.selectedType, settlementVerified: summary.settlementVerified,
      settlementMm: summary.estimatedSettlementMm, status: summary.status,
      sbcKnM2: [summary.sbcKnM2, part2.foundation.sbcKnM2],
      concreteM3: [evaluation.part2Foundation.concreteM3, part2.foundation.concreteM3],
      installedCostInr: [evaluation.part2Foundation.economics.installedCostInr, part2.foundation.economics.installedCostInr],
    },
  };
}

describe('Milestone 1 diagnostic baseline', () => {
  it('replays twelve cases and rejects both negative controls', async () => {
    const report = [];
    const output = process.env.M1_BASELINE_REPORT;
    const repetitions = output ? 3 : 1;
    const selected = output ? [...cases, ...additionalShapes] : cases;
    for (const [id, shape] of selected) {
      const sample = await inspect(id, shape);
      for (let i = 1; i < repetitions; i++) expect(await inspect(id, shape), id).toEqual(sample);
      report.push(sample);
    }
    if (output) {
      const coverage = new Set(report.map(c => c.shape));
      expect(coverage.size).toBe(13);
      const direct = [];
      for (const shape of coverage) {
        const result = await executeAuditedPlanningPipeline(config('standard', shape));
        const frame = buildingToFrame(result.building, options);
        direct.push({ shape, valid: result.validationReport.isValid, connected: evaluateFrameConnectivity(frame).connected });
      }
      writeFileSync(resolve(output), JSON.stringify({ seed: 1, repetitions, cases: report, direct }, null, 2) + '\n');
    }
  }, 600_000);
});
