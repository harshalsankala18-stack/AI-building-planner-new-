import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  AreaFraction,
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  SQUARE_FOOT,
  type Building,
  type BuildingShape,
} from '@ai-floor-planner/core';
import {
  assessAreas,
  scoreArchitecturalPlan,
} from '@ai-floor-planner/planning-engine';
import { curveBalconies } from '../../../planning-engine/src/apartment/balcony-curves';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { handleProjectGeneration } from '../api/generation-routes';

const E1_PATH = process.env.PLANCRAFT_E1_PATH
  ?? 'D:/AI-FLOOR-PLANNER-SAAS-main/ServiceQA/isolated-copy/canonical-buildings/678604fd-7346-4e93-ac89-0cc7c1fd5b48/revisions/v1.json';
const OUT_DIR = process.env.PLANCRAFT_EVIDENCE_OUT_DIR
  ?? 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/helium4-p0-implementation';
mkdirSync(OUT_DIR, { recursive: true });

const SHAPES_13: BuildingShape[] = [
  't_shape',
  'l_shape',
  'cruciform_plus',
  'rectangular',
  'h_shape',
  'u_shape',
  'curved_arc',
  'triangle_wedge',
  'y_shape_triwing',
  'c_shape_courtyard',
  'o_shape_donut',
  'butterfly_pinwheel',
  's_shape_serpentine',
];

function baseExactConfig(shape: BuildingShape, floors = 4) {
  return {
    projectName: `P0 matrix ${shape}`,
    buildingShape: shape,
    jurisdiction: 'generic_maharashtra',
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: ['north'],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    verticalStackType: 'STILT_PLUS_N',
    parkingMode: 'STILT_ONLY',
    numTypicalFloors: floors,
    flatsPerFloor: 4,
    areaMode: 'specified_unit_areas',
    areaContractVersion: 1,
    structuralLayoutMode: 'DEFERRED',
    stiltHeightMm: 3150,
    includeSeparateDining: false,
    includeStudyRoom: false,
    balconyGeometry: 'straight',
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror',
    units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
      unitIndex: i + 1,
      areaId: `flat_0${i + 1}`,
      bhkType: i < 2 ? '2BHK' : '3BHK',
      hasUtilityBalcony: true,
      targetCarpetSqFt,
      priority: 'mandatory',
    })),
  };
}

describe('P0 acceptance, 13-shape matrix, and negative tests', () => {
  it('runs E1 replay (A), exact curved (B), exact straight 8F refuge + B1 + stilt (B-ctrl), and true auto (C)', async () => {
    const e1 = JSON.parse(readFileSync(E1_PATH, 'utf8'));
    const wb = e1.building.metadata.generationBrief.wizardBrief;
    const baseCfg = {
      projectName: wb.projectName,
      plotWidthMm: wb.plotWidthM * 1000,
      plotDepthMm: wb.plotDepthM * 1000,
      roadWidthMm: wb.roadWidthM * 1000,
      roadAccessSides: [wb.roadFacing.toLowerCase()],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      jurisdiction: 'generic_maharashtra',
      buildingShape: wb.buildingShape,
      buildingMassingShape: 'COMPACT_DOUBLE_LOADED',
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      verticalStackType: 'BASEMENT_STILT_PLUS_N',
      parkingMode: 'STILT_ONLY',
      flatsPerFloor: wb.flatsPerFloor,
      numTypicalFloors: wb.floorsCount,
      floorToFloorHeightMm: 3150,
      stiltHeightMm: 3150,
      basementHeightMm: 3300,
      includeWindowChajjas: wb.includeWindowChajjas,
      staggeredBalconies: wb.staggeredBalconies,
      interFlatOtsMode: wb.interFlatOtsMode,
      flatOrientationMode: wb.flatOrientationMode,
      balconyGeometry: wb.balconyGeometry,
      includeStudyRoom: wb.includeStudyRoom,
      cornerWindowStyle: wb.cornerWindowStyle,
      cornerWindowRoomPriority: wb.cornerWindowRoomPriority,
      archetypeId: wb.archetypeId,
      staircaseStyleId: wb.staircaseStyleId,
      parkingConfig: wb.parkingConfig,
      siteConfig: wb.siteConfig,
      regulatoryContext: { ...e1.building.regulatoryContext, numFloors: 10 },
    };

    // A: Historical automatic replay with conflicting 97% + carpet wording
    const resA = await handleProjectGeneration({
      config: {
        ...baseCfg,
        areaMode: 'auto_built_up',
        areaContractVersion: 1,
        aiPrompt: wb.aiPrompt,
        units: e1.building.metadata.generationBrief.units,
      },
      seed: 1,
    }, { gemini: null });
    expect(resA.status).toBe(422);
    expect((resA.json as any).error.code).toBe('AREA_INTENT_CONFLICT');

    // B: Exact 8F rectangular + curved_arc balconies + refuge + B1 + stilt (carpet-only)
    const resB = await handleProjectGeneration({
      config: {
        ...baseCfg,
        buildingShape: 'rectangular',
        balconyGeometry: 'curved_arc',
        flatOrientationMode: 'opposite_mirror',
        includeSeparateDining: false,
        includeStudyRoom: false,
        areaMode: 'specified_unit_areas',
        areaContractVersion: 1,
        aiPrompt: '',
        units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
          unitIndex: i + 1, areaId: `flat_0${i + 1}`, bhkType: i < 2 ? '2BHK' : '3BHK',
          hasUtilityBalcony: true, targetCarpetSqFt, priority: 'mandatory',
        })),
      },
      seed: 1,
    }, { gemini: null });
    expect(resB.status).toBe(200);
    const bCurved = (resB.json as any).building as Building;
    expect(bCurved.qualityScore?.totalScore).toBe(96);
    expect(bCurved.metadata.qualityScore?.totalScore).toBe(96);
    expect(bCurved.metadata.areaAssessment?.outcome).toBe('EXACT');
    expect(bCurved.metadata.areaAssessment?.rows).toHaveLength(32);
    const bCurvedF1 = bCurved.floors.find(f => f.level === 1)!;
    expect(bCurvedF1.rooms.filter(r => r.type === 'balcony').every(r => r.balconyCurve?.arcBulgeMm === 600)).toBe(true);
    const bCurvedR7 = bCurved.floors.find(f => f.id.includes('refuge'))!;
    expect(bCurvedR7.walls.filter(w => w.id.includes('floor_typical_01')).length).toBe(0);
    const bCurvedB1 = bCurved.floors.find(f => f.id.includes('basement'))!;
    expect(bCurvedB1.rooms.filter(r => r.name.includes('Car Bay')).length).toBeGreaterThanOrEqual(12);

    // B-unsupported: wave_ribbon curved balconies remain explicitly rejected in exact mode
    const resBUnsup = await handleProjectGeneration({
      config: {
        ...baseCfg,
        buildingShape: 'rectangular',
        balconyGeometry: 'wave_ribbon',
        areaMode: 'specified_unit_areas',
        areaContractVersion: 1,
        aiPrompt: '',
        units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
          unitIndex: i + 1, areaId: `flat_0${i + 1}`, bhkType: i < 2 ? '2BHK' : '3BHK',
          hasUtilityBalcony: true, targetCarpetSqFt, priority: 'mandatory',
        })),
      },
      seed: 1,
    }, { gemini: null });
    expect(resBUnsup.status).toBe(422);
    expect((resBUnsup.json as any).error.code).toBe('UNSUPPORTED_COMBINATION');
    expect((resBUnsup.json as any).error.cause).toBe('CURVED_BALCONY_EXACT_UNSUPPORTED');

    // B-straight-8f: Exact 8F + refuge level 7 + B1 + stilt + straight balconies + clockwise_rotation
    const resBClock = await handleProjectGeneration({
      config: {
        ...baseCfg,
        balconyGeometry: 'straight',
        areaMode: 'specified_unit_areas',
        areaContractVersion: 1,
        aiPrompt: '',
        units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
          unitIndex: i + 1, areaId: `flat_0${i + 1}`, bhkType: i < 2 ? '2BHK' : '3BHK',
          hasUtilityBalcony: true, targetCarpetSqFt, priority: 'mandatory',
        })),
      },
      seed: 1,
    }, { gemini: null });
    expect(resBClock.status).toBe(200);
    const b8 = (resBClock.json as any).building as Building;
    expect(b8.qualityScore?.totalScore).toBe(96);
    expect(b8.metadata.qualityScore?.totalScore).toBe(b8.qualityScore?.totalScore);
    expect(b8.metadata.areaAssessment?.outcome).toBe('EXACT');
    expect(b8.metadata.areaAssessment?.rows).toHaveLength(32);
    for (const row of b8.metadata.areaAssessment!.rows) {
      expect(row.status).toBe('EXACT');
      const expectedMm2 = row.request.bhkType === '2BHK' ? 78_967_584 : 116_128_800;
      expect(row.measuredMm2.targetCarpetSqFt).toBe(expectedMm2);
    }
    for (const f of b8.metadata.areaAssessment!.floors!) {
      expect(f.verified).toBe(true);
      expect(Math.abs(f.deltaMm2)).toBeLessThan(0.001);
      expect(f.overlapMm2).toBe(0);
      expect(f.unassignedMm2).toBe(0);
    }

    // Write full 32-row ledger for evidence report
    writeFileSync(`${OUT_DIR}/b-straight-8f-ledger.json`, JSON.stringify({
      revision: b8.version,
      qualityScore: b8.qualityScore,
      metadataQualityScore: b8.metadata.qualityScore,
      scoreProvenance: (b8.metadata as any).scoreProvenance,
      regulatoryStatus: (resBClock.json as any).regulatoryStatus,
      selectedFamily: b8.metadata.generationReport?.selectedFamily,
      floors: b8.metadata.areaAssessment!.floors,
      rows: b8.metadata.areaAssessment!.rows,
    }, null, 2));

    // C: Truly automatic control (no exact carpet wording, no 97% span wording)
    const resC = await handleProjectGeneration({
      config: {
        ...baseCfg,
        areaMode: 'auto_built_up',
        areaContractVersion: 1,
        aiPrompt: 'Provide 8 residential floors above stilt parking with 2 2BHK and 2 3BHK units per floor. Size rooms proportionally.',
        units: e1.building.metadata.generationBrief.units,
      },
      seed: 1,
    }, { gemini: null });
    // Honest gate: returns 422 because CENTRAL_CORE_SPINE still triggers compliance/UDCPR violations
    expect(resC.status).toBe(422);
    const cDiag = (resC.json as any).diagnosticCandidate as Building;
    expect(cDiag.qualityScore?.totalScore).toBe(cDiag.metadata.qualityScore?.totalScore);

    // Negative test 1: Area transfer (+1 sq ft flat_01, -1 sq ft flat_02, floor total unchanged)
    const reqs = b8.metadata.generationBrief!.areaRequirements!;
    const transferReq = {
      ...reqs,
      units: reqs.units.map((u, idx) =>
        idx === 0 ? { ...u, targetCarpetSqFt: 851 } :
        idx === 1 ? { ...u, targetCarpetSqFt: 849 } : u,
      ),
    };
    const transferAssess = assessAreas(b8, transferReq);
    expect(transferAssess.outcome).toBe('SEARCH_EXHAUSTED');
    expect(transferAssess.status).toBe('BLOCKED');
    const f1Transfer = transferAssess.rows.filter(r => r.level === 1);
    expect(f1Transfer[0]!.status).toBe('MISSED');
    expect(f1Transfer[0]!.differencesSqFt.targetCarpetSqFt).toBe(-1);
    expect(f1Transfer[1]!.status).toBe('MISSED');
    expect(f1Transfer[1]!.differencesSqFt.targetCarpetSqFt).toBe(1);
    expect(f1Transfer[2]!.status).toBe('EXACT');
    expect(f1Transfer[3]!.status).toBe('EXACT');

    // Negative test 2: Missing operable window in habitable room
    const missingWin = structuredClone(b8);
    const f1 = missingWin.floors.find(f => f.id === 'floor_typical_01')!;
    const liv = f1.rooms.find(r => r.unitId === 'flat_01' && r.type === 'living')!;
    f1.windows = f1.windows.filter(w => w.roomId !== liv.id);
    const missingWinAssess = assessAreas(missingWin, reqs);
    expect(missingWinAssess.status).toBe('BLOCKED');
    expect(missingWinAssess.issues.some(i => i.includes('Missing operable opening'))).toBe(true);

    // Negative test 3: Blocked / removed entrance door
    const blockedDoor = structuredClone(b8);
    const bf1 = blockedDoor.floors.find(f => f.id === 'floor_typical_01')!;
    const flat1Ids = new Set(bf1.rooms.filter(r => r.unitId === 'flat_01').map(r => r.id));
    const removedBefore = bf1.doors.length;
    bf1.doors = bf1.doors.filter(d => !d.connectsRooms.some(id => flat1Ids.has(id)));
    expect(bf1.doors.length).toBeLessThan(removedBefore);
    const closure = validateApartmentClosure({ ...blockedDoor, floors: [bf1] });
    expect(closure.hardErrors).toBeGreaterThan(0);

    // Negative test 4: Out-of-envelope balcony curve is cleanly rejected (arcBulgeMm = 0, no inward recess)
    const testBalcony = bf1.rooms.find(r => r.type === 'balcony' && r.unitId === 'flat_01')!;
    const tightEnv = {
      x: Math.min(...testBalcony.boundary.points.map(p => p.x)),
      y: Math.min(...testBalcony.boundary.points.map(p => p.y)),
      w: Math.max(...testBalcony.boundary.points.map(p => p.x)) - Math.min(...testBalcony.boundary.points.map(p => p.x)),
      h: Math.max(...testBalcony.boundary.points.map(p => p.y)) - Math.min(...testBalcony.boundary.points.map(p => p.y)),
    };
    const curved = curveBalconies(bf1, 'curved_arc', tightEnv);
    const afterBalc = curved.rooms.find(r => r.id === testBalcony.id)!;
    expect(afterBalc.balconyCurve?.arcBulgeMm ?? 0).toBe(0);
    expect(afterBalc.area).toBe(testBalcony.area);

    // Positive curve test: with exterior reserve available, outward arc increases area (never recesses inward)
    const roomyEnv = { x: tightEnv.x - 1000, y: tightEnv.y - 1000, w: tightEnv.w + 2000, h: tightEnv.h + 2000 };
    const outward = curveBalconies(bf1, 'curved_arc', roomyEnv).rooms.find(r => r.id === testBalcony.id)!;
    expect(outward.balconyCurve?.arcBulgeMm).toBe(600);
    expect(outward.area).toBeGreaterThan(testBalcony.area);

    // Verify score consistency helper on diagnostic vs exact
    expect(scoreArchitecturalPlan(b8).totalScore).toBe(96);

    writeFileSync(`${OUT_DIR}/p0-cases-summary.json`, JSON.stringify({
      A: { http: resA.status, code: (resA.json as any).error?.code, message: (resA.json as any).error?.message },
      B_curved: { http: resB.status, code: (resB.json as any).error?.code, cause: (resB.json as any).error?.cause },
      B_straight_8f_refuge: {
        http: resBClock.status,
        qualityScore: b8.qualityScore?.totalScore,
        metadataQualityScore: b8.metadata.qualityScore?.totalScore,
        areaOutcome: b8.metadata.areaAssessment?.outcome,
        exactRows: b8.metadata.areaAssessment?.rows.filter(r => r.status === 'EXACT').length,
        totalRows: b8.metadata.areaAssessment?.rows.length,
        regulatoryStatus: (resBClock.json as any).regulatoryStatus,
        selectedFamily: b8.metadata.generationReport?.selectedFamily,
      },
      C_auto: {
        http: resC.status,
        code: (resC.json as any).error?.code,
        qualityScore: cDiag.qualityScore?.totalScore,
        metadataQualityScore: cDiag.metadata.qualityScore?.totalScore,
      },
      negative: {
        areaTransfer: { status: transferAssess.status, outcome: transferAssess.outcome, f1Deltas: f1Transfer.map(r => r.differencesSqFt.targetCarpetSqFt) },
        missingOpening: { status: missingWinAssess.status, issuesCount: missingWinAssess.issues.length },
        blockedDoor: { hardErrors: closure.hardErrors },
        outOfEnvelopeCurve: { arcBulgeMm: afterBalc.balconyCurve?.arcBulgeMm ?? 0, areaPreserved: afterBalc.area === testBalcony.area },
      },
    }, null, 2));
  }, 180000);

  it('runs the 13-shape matrix in exact and automatic modes', async () => {
    const matrix: any[] = [];
    for (const shape of SHAPES_13) {
      const exactRes = await handleProjectGeneration({ config: baseExactConfig(shape, 4), seed: 1 }, { gemini: null });
      const ej = exactRes.json as any;
      const eb = (ej.building ?? ej.diagnosticCandidate) as Building | undefined;
      const autoRes = await handleProjectGeneration({
        config: {
          ...baseExactConfig(shape, 4),
          areaMode: 'auto_built_up',
          areaContractVersion: undefined,
          structuralLayoutMode: undefined,
          units: [850, 850, 1250, 1250].map((sizingHintSqFt, i) => ({
            unitIndex: i + 1, bhkType: i < 2 ? '2BHK' : '3BHK', hasUtilityBalcony: true, sizingHintSqFt,
          })),
        },
        seed: 1,
      }, { gemini: null });
      const aj = autoRes.json as any;
      const ab = (aj.building ?? aj.diagnosticCandidate) as Building | undefined;
      matrix.push({
        shape,
        exact: {
          http: exactRes.status,
          code: ej.error?.code ?? null,
          family: eb?.metadata?.generationReport?.selectedFamily ?? null,
          outcome: eb?.metadata?.areaAssessment?.outcome ?? null,
          rows: eb?.metadata?.areaAssessment?.rows?.length ?? 0,
          exactRows: eb?.metadata?.areaAssessment?.rows?.filter(r => r.status === 'EXACT').length ?? 0,
          quality: eb?.qualityScore?.totalScore ?? null,
          metaQuality: eb?.metadata?.qualityScore?.totalScore ?? null,
          reg: aj ? (ej.regulatoryStatus ?? null) : null,
        },
        auto: {
          http: autoRes.status,
          code: aj.error?.code ?? null,
          family: ab?.metadata?.generationReport?.selectedFamily ?? null,
          quality: ab?.qualityScore?.totalScore ?? null,
          metaQuality: ab?.metadata?.qualityScore?.totalScore ?? null,
          reg: aj.regulatoryStatus ?? null,
          errorMessage: aj.error?.message ?? null,
        },
      });
    }
    writeFileSync(`${OUT_DIR}/p0-13-shape-matrix.json`, JSON.stringify(matrix, null, 2));
    console.log(JSON.stringify(matrix, null, 2));
    // All 13 exact controls must succeed with 16/16 exact rows
    for (const row of matrix) {
      expect(row.exact.http, `${row.shape} exact http`).toBe(200);
      expect(row.exact.outcome, `${row.shape} exact outcome`).toBe('EXACT');
      expect(row.exact.exactRows, `${row.shape} exact rows`).toBe(16);
      expect(row.exact.quality, `${row.shape} exact quality parity`).toBe(row.exact.metaQuality);
      // All 13 automatic controls must also succeed honestly (never skipping failures or hiding score drift)
      expect(row.auto.http, `${row.shape} auto http`).toBe(200);
      expect(row.auto.quality, `${row.shape} auto quality parity`).toBe(row.auto.metaQuality);
      expect(row.auto.quality, `${row.shape} auto quality >= 85`).toBeGreaterThanOrEqual(85);
      expect(row.auto.reg, `${row.shape} auto regulatory honesty`).toBe('NOT_VERIFIED');
    }
  }, 300000);
});
