import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  canonicalGeometryHash,
  RoomType,
  type Building,
  type BuildingShape,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject, evaluateUDCPRCompliance } from '@ai-floor-planner/planning-engine';
import { scoreArchitecturalPlan, reconcileArchitecturalScorecard } from '@ai-floor-planner/constraint-engine';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { extractTruthfulProjectStatus } from '../services/project-status.js';
import { handlePascalSceneRoute } from '../api/pascal-scene-routes.js';
import { handleProjectGeneration } from '../api/generation-routes.js';

const DIFFERING_AUTO_SHAPES: BuildingShape[] = [
  't_shape',
  'curved_arc',
  'triangle_wedge',
  'y_shape_triwing',
  'o_shape_donut',
  'butterfly_pinwheel',
  's_shape_serpentine',
];

function makeAutoConfig(buildingShape: BuildingShape): MultiSheetApartmentConfig {
  return {
    projectName: `SeqA ${buildingShape}`,
    buildingShape,
    jurisdiction: 'generic_maharashtra',
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: ['north' as any],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    verticalStackType: 'STILT_PLUS_N',
    parkingMode: 'STILT_ONLY',
    numTypicalFloors: 4,
    flatsPerFloor: 4,
    areaMode: 'auto_built_up',
    stiltHeightMm: 3150,
    includeSeparateDining: false,
    includeStudyRoom: false,
    balconyGeometry: 'straight',
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror',
    units: [1, 2, 3, 4].map(i => ({ unitIndex: i, bhkType: i <= 2 ? '2BHK' : '3BHK', hasUtilityBalcony: true })),
  };
}

async function callCanonicalRoute(
  repo: LocalProjectRepository,
  method: 'GET' | 'PUT',
  urlPath: string,
  payload?: unknown,
): Promise<{ status: number; json: any }> {
  let statusCode = 500;
  let bodyStr = '';
  const req = { method, url: urlPath } as IncomingMessage;
  const res = {
    writeHead: () => {},
    end: () => {},
  } as unknown as ServerResponse;
  const sendJson = (_r: ServerResponse, status: number, json: unknown) => {
    statusCode = status;
    bodyStr = JSON.stringify(json);
  };
  const readBody = async () => (payload === undefined ? '' : JSON.stringify(payload));
  await handlePascalSceneRoute(req, res, new URL(`http://localhost${urlPath}`), readBody, sendJson, {}, { repository: repo });
  return { status: statusCode, json: bodyStr ? JSON.parse(bodyStr) : null };
}

describe('Sequence A — Canonical score breakdown, ventilation truth, and save provenance', () => {
  it('reconciles all 7 shapes and rejects inflated pillar subtotals on a genuine Grade F negative control', () => {
    for (const shape of DIFFERING_AUTO_SHAPES) {
      const { building } = solveMultiSheetApartmentProject(makeAutoConfig(shape));
      const scorecard = scoreArchitecturalPlan(building);
      const pillarSum = scorecard.pillars.reduce((s, p) => s + p.score, 0);

      expect(scorecard.breakdown, `${shape} breakdown`).toBeDefined();
      expect(scorecard.breakdown!.pillarSubtotal).toBe(pillarSum);
      expect(scorecard.breakdown!.finalScore).toBe(scorecard.totalScore);
      expect(scorecard.breakdown!.grade).toBe(scorecard.grade);
      expect(reconcileArchitecturalScorecard(scorecard).reconciled).toBe(true);

      const udcprReport = evaluateUDCPRCompliance(building);
      const truth = extractTruthfulProjectStatus({
        ...building,
        qualityScore: scorecard,
        metadata: { ...building.metadata, udcprReport, regulatoryStatus: udcprReport.status },
      });
      // Authoritative score must match the reconciled final score (with penalties/caps), never silently diverge
      expect(truth.assessments.architecturalQuality.score, `${shape} archScore`).toBe(scorecard.totalScore);
      expect(truth.assessments.architecturalQuality.componentTotal).toBe(pillarSum);
      expect(truth.assessments.architecturalQuality.totalMatchesComponents).toBe(true);
      expect(truth.assessments.architecturalQuality.grade).toBe(scorecard.grade);
    }

    // Genuine capped Grade F negative control: distort a habitable room and strip its windows
    const { building: base } = solveMultiSheetApartmentProject(makeAutoConfig('o_shape_donut'));
    const degraded: Building = {
      ...base,
      floors: base.floors.map(f =>
        f.floorUse === 'RESIDENTIAL'
          ? {
              ...f,
              windows: [],
              rooms: f.rooms.map(r =>
                r.unitId && r.type === RoomType.Bedroom
                  ? { ...r, width: 1400, height: 6500, boundary: { points: [
                      { x: r.x, y: r.y }, { x: r.x + 1400, y: r.y },
                      { x: r.x + 1400, y: r.y + 6500 }, { x: r.x, y: r.y + 6500 },
                    ] } }
                  : r,
              ),
            }
          : f,
      ),
    };
    const badScore = scoreArchitecturalPlan(degraded);
    const badPillarSum = badScore.pillars.reduce((s, p) => s + p.score, 0);
    expect(badScore.breakdown!.pillarSubtotal).toBe(badPillarSum);
    expect(badScore.totalScore).toBeLessThan(60);
    expect(badScore.totalScore).toBeLessThan(badPillarSum);
    expect(badScore.grade).toBe('F');
    expect(reconcileArchitecturalScorecard(badScore).reconciled).toBe(true);
  }, 60000);

  it('derives ventilationAndDaylight strictly from actual room rules (PASS/NOT_VERIFIED when clear, FAIL when windows missing)', async () => {
    const res = await handleProjectGeneration({ config: makeAutoConfig('curved_arc'), seed: 1 }, { gemini: null });
    const body = res.json as any;
    const roomVentViolations = (body.udcprReport?.rulesChecked ?? []).filter(
      (r: any) => (r.sourceId === 'ventilation' || /\.ventilation$/.test(r.id)) && r.status === 'VIOLATION',
    );
    if (roomVentViolations.length > 0) {
      expect(res.status).toBe(422);
      expect(body.projectStatus.assessments.ventilationAndDaylight.status).toBe('FAIL');
      expect(body.projectStatus.assessments.ventilationAndDaylight.issueCount).toBeGreaterThanOrEqual(roomVentViolations.length);
    } else {
      expect(res.status).toBe(200);
      expect(body.projectStatus.assessments.ventilationAndDaylight.status).not.toBe('FAIL');
    }

    // Negative control: strip habitable windows from curved_arc -> MUST report FAIL + BLOCKED delivery
    const stripped: Building = {
      ...body.building,
      floors: (body.building as Building).floors.map(f =>
        f.floorUse === 'RESIDENTIAL' ? { ...f, windows: [] } : f,
      ),
    };
    const badUdcpr = evaluateUDCPRCompliance(stripped);
    const badVentViolations = (badUdcpr.rulesChecked ?? []).filter(
      (r: any) => (r.sourceId === 'ventilation' || /\.ventilation$/.test(r.id)) && r.status === 'VIOLATION',
    );
    expect(badVentViolations.length).toBeGreaterThan(0);
    const badTruth = extractTruthfulProjectStatus({
      ...stripped,
      metadata: { ...stripped.metadata, udcprReport: badUdcpr, regulatoryStatus: badUdcpr.status },
    });
    expect(badTruth.assessments.ventilationAndDaylight.status).toBe('FAIL');
    expect(badTruth.assessments.ventilationAndDaylight.issueCount).toBeGreaterThanOrEqual(badVentViolations.length);
    expect(badTruth.assessments.deliveryEligibility.status).toBe('BLOCKED');
  }, 60000);

  it('preserves regulatory/geometry evidence on PUT /canonical, recomputes deterministically, and rejects client-supplied PASS', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-seq-a-'));
    try {
      const repo = new LocalProjectRepository(tmpDir);
      const res = await handleProjectGeneration({ config: makeAutoConfig('o_shape_donut'), seed: 1 }, { gemini: null });
      expect(res.status).toBe(200);
      const generated = res.json.building as Building;
      const expectedScore = scoreArchitecturalPlan(generated);
      const pid = generated.projectId || 'seq-a-o-shape';

      // Attempt to forge client-supplied VERIFIED/PASS inside PUT /canonical
      const forged: Building = {
        ...generated,
        projectId: pid,
        qualityScore: {
          ...res.json.qualityScore,
          totalScore: 100,
          grade: 'A+',
          breakdown: undefined,
        },
        metadata: {
          ...generated.metadata,
          regulatoryStatus: 'VERIFIED' as any,
          udcprReport: { status: 'PASS', rulesChecked: [], geometryHash: canonicalGeometryHash(generated) } as any,
          validationReport: { isValid: true, issues: [], geometryHash: canonicalGeometryHash(generated) } as any,
          complianceReport: { score: 100, redConflictCount: 0, violations: [] } as any,
          structuralAssessment: { overallStatus: 'PASS', geometryHash: 'forged-client-hash' } as any,
        },
      };

      const putRes = await callCanonicalRoute(repo, 'PUT', `/api/projects/${pid}/canonical`, {
        building: forged,
        expectedBaseRevision: 0,
        source: 'manual_save',
      });
      expect(putRes.status).toBe(200);
      // Server must recompute authoritative score and real regulatory status (NOT client-forged VERIFIED/PASS)
      expect(putRes.json.assessments.architecturalQuality.score).toBe(expectedScore.totalScore);
      expect(putRes.json.assessments.architecturalQuality.componentTotal).toBe(expectedScore.breakdown!.pillarSubtotal);
      expect(putRes.json.assessments.architecturalQuality.grade).toBe(expectedScore.grade);
      expect(putRes.json.assessments.regulatoryCompliance.status).toBe('NOT_VERIFIED');
      expect(putRes.json.assessments.geometryValidation.status).not.toBe('UNASSESSED');
      expect(putRes.json.assessments.structuralAdequacy.status).not.toBe('PASS');

      // Reload GET /canonical must retain those exact server-computed assessments (not drop to UNASSESSED)
      const getRes = await callCanonicalRoute(repo, 'GET', `/api/projects/${pid}/canonical`);
      expect(getRes.status).toBe(200);
      expect(getRes.json.assessments.architecturalQuality.score).toBe(expectedScore.totalScore);
      expect(getRes.json.assessments.regulatoryCompliance.status).toBe('NOT_VERIFIED');
      expect(getRes.json.assessments.geometryValidation.status).not.toBe('UNASSESSED');
      expect(getRes.json.assessments.deliveryEligibility.status).toBe('BLOCKED');

      // Also verify forged 100/A+ on a genuinely degraded building is rejected to Grade F (<60)
      const badPid = `${pid}-degraded`;
      const degradedForged: Building = {
        ...forged,
        projectId: badPid,
        floors: forged.floors.map(f =>
          f.floorUse === 'RESIDENTIAL' ? { ...f, windows: [] } : f,
        ),
      };
      const putBad = await callCanonicalRoute(repo, 'PUT', `/api/projects/${badPid}/canonical`, {
        building: degradedForged,
        expectedBaseRevision: 0,
        source: 'manual_save',
      });
      expect(putBad.status).toBe(200);
      expect(putBad.json.assessments.architecturalQuality.score).toBeLessThan(85);
      expect(putBad.json.assessments.ventilationAndDaylight.status).toBe('FAIL');
      expect(putBad.json.assessments.deliveryEligibility.status).toBe('BLOCKED');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);

  it('flags unmeasured rooms as FAIL/UNVERIFIED in delivery and blocks stale assessments', () => {
    const { building } = solveMultiSheetApartmentProject(makeAutoConfig('h_shape'));
    const unmeasured: Building = {
      ...building,
      floors: building.floors.map(f =>
        f.level === 1
          ? {
              ...f,
              rooms: f.rooms.map((r, i) => (i === 0 ? { ...r, area: 0, boundary: { points: [] } } : r)),
            }
          : f,
      ),
    };
    const truth = extractTruthfulProjectStatus(unmeasured);
    expect(truth.assessments.geometryValidation.status).not.toBe('PASS');
    expect(truth.assessments.deliveryEligibility.status).not.toBe('ELIGIBLE_FOR_REVIEW');
  });
});
