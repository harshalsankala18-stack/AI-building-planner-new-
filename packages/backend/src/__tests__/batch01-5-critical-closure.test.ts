import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  applyVerifiedFix,
  computeRequestFingerprint,
  findVerifiedFixes,
} from '../services/verified-fix-service';
import { handleProjectGeneration } from '../api/generation-routes';
import { evaluateUDCPRCompliance } from '@ai-floor-planner/planning-engine';
import { measureConservativeRoomDepthMm } from '@ai-floor-planner/geometry-engine';
import { RoomType } from '@ai-floor-planner/core';

const AUDIT_REQ =
  'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch01-Independent-1797945040746/requests';
const loadReq = (name: string) =>
  JSON.parse(fs.readFileSync(`${AUDIT_REQ}/${name}`, 'utf8'));

const ALL_13_SHAPES = [
  'rectangular',
  'h_shape',
  'u_shape',
  'c_shape_courtyard',
  't_shape',
  'l_shape',
  'cruciform_plus',
  'o_shape_donut',
  'butterfly_pinwheel',
  's_shape_serpentine',
  'curved_arc',
  'y_shape_triwing',
  'triangle_wedge',
] as const;

const EXACT_850_MM2 = 78_967_584;
const EXACT_1250_MM2 = 116_128_800;

describe('Batch 01.5 Critical Closure regressions (B01.5.1, B01.5.2, B01.5.3, B01.5.5)', () => {
  it('B01.5.1: rejects false-positive recovery cards on failing geometry/ventilation and enforces applyVerifiedFix guards', async () => {
    const tReq = loadReq('auto-t_shape.json');
    const lReq = loadReq('auto-l_shape.json');
    const cReq = loadReq('auto-curved_arc.json');

    // t_shape unlocked should return an honest verified correction when all gates pass
    const tRec = await findVerifiedFixes(
      {
        config: tReq.config,
        seed: 1,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        maxCandidates: 3,
        deadlineMs: 30_000,
        failedContext: { errorCode: 'PLAN_QUALITY_ERROR', errorMessage: 'test' },
      },
      { gemini: null },
    );
    expect(tRec.status).toBe(200);
    expect(tRec.json.disclaimer).toBe(
      'Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.',
    );
    const tVerified = tRec.json.alternatives.find((a) => a.verifiedPass);
    expect(tVerified).toBeTruthy();
    expect(tVerified!.classification).toBe('VERIFIED_ARCHITECTURAL_CORRECTION');
    expect(tVerified!.geometryValidationStatus).toBe('PASS');
    expect(tVerified!.geometryIssueCount).toBe(0);
    expect(['PASS', 'NOT_VERIFIED']).toContain(tVerified!.ventilationStatus);
    expect(tVerified!.ventilationStatus).not.toBe('FAIL');
    expect(tVerified!.ventilationStatus).not.toBe('STALE');
    expect(tVerified!.validationIsValid).toBe(true);
    expect(tVerified!.gateFailures).toEqual([]);

    // l_shape unlocked has geometry/ventilation failures — MUST NOT be marked verifiedPass
    const lRec = await findVerifiedFixes(
      {
        config: lReq.config,
        seed: 1,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        maxCandidates: 3,
        deadlineMs: 30_000,
        failedContext: { errorCode: 'PLAN_QUALITY_ERROR', errorMessage: 'test' },
      },
      { gemini: null },
    );
    expect(lRec.status).toBe(200);
    for (const alt of lRec.json.alternatives) {
      if ((alt.geometryIssueCount ?? 0) > 0 || alt.ventilationStatus === 'FAIL' || alt.validationIsValid === false) {
        expect(alt.verifiedPass).toBe(false);
        expect(alt.classification).not.toBe('VERIFIED_ARCHITECTURAL_CORRECTION');
        expect((alt.gateFailures ?? []).length).toBeGreaterThan(0);
      }
    }

    // curved_arc unlocked has geometry/validation failures — MUST NOT be marked verifiedPass
    const cRec = await findVerifiedFixes(
      {
        config: cReq.config,
        seed: 1,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        maxCandidates: 3,
        deadlineMs: 30_000,
        failedContext: { errorCode: 'PLAN_QUALITY_ERROR', errorMessage: 'test' },
      },
      { gemini: null },
    );
    expect(cRec.status).toBe(200);
    for (const alt of cRec.json.alternatives) {
      if ((alt.geometryIssueCount ?? 0) > 0 || alt.validationIsValid === false) {
        expect(alt.verifiedPass).toBe(false);
        expect(alt.classification).not.toBe('VERIFIED_ARCHITECTURAL_CORRECTION');
      }
    }

    // Server-side applyVerifiedFix negative controls
    const origFp = computeRequestFingerprint(tReq.config, 1);
    const staleRes = await applyVerifiedFix(
      {
        sourceProjectId: tReq.config.projectId,
        expectedRequestFingerprint: 'stale-fingerprint',
        candidateId: tVerified!.id,
        baseConfig: tReq.config,
        candidateConfig: tVerified!.config,
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
      },
      { gemini: null },
    );
    expect(staleRes.status).toBe(409);

    const mismatchRes = await applyVerifiedFix(
      {
        sourceProjectId: 'different-project-id',
        expectedRequestFingerprint: origFp,
        candidateId: tVerified!.id,
        baseConfig: tReq.config,
        candidateConfig: tVerified!.config,
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
      },
      { gemini: null },
    );
    expect(mismatchRes.status).toBe(409);

    const lockBaseCfg = { ...tReq.config, includeSeparateDining: true };
    const lockViolationRes = await applyVerifiedFix(
      {
        sourceProjectId: tReq.config.projectId,
        expectedRequestFingerprint: computeRequestFingerprint(lockBaseCfg, 1),
        candidateId: tVerified!.id,
        baseConfig: lockBaseCfg,
        candidateConfig: { ...tVerified!.config, includeSeparateDining: false },
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: true, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
      },
      { gemini: null },
    );
    expect(lockViolationRes.status).toBe(422);

    const tamperRes = await applyVerifiedFix(
      {
        sourceProjectId: tReq.config.projectId,
        expectedRequestFingerprint: origFp,
        expectedGeometryHash: 'tampered-hash',
        candidateId: tVerified!.id,
        baseConfig: tReq.config,
        candidateConfig: tVerified!.config,
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
      },
      { gemini: null },
    );
    expect(tamperRes.status).toBe(409);

    // Valid apply + idempotency
    const idemKey = `b15-test-${Date.now()}`;
    const ok1 = await applyVerifiedFix(
      {
        sourceProjectId: tReq.config.projectId,
        expectedRequestFingerprint: origFp,
        candidateId: tVerified!.id,
        baseConfig: tReq.config,
        candidateConfig: tVerified!.config,
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
        idempotencyKey: idemKey,
      },
      { gemini: null },
    );
    expect(ok1.status).toBe(200);
    expect(ok1.json.applied).toBe(true);
    expect(ok1.json.idempotentReplay).not.toBe(true);
    const ok2 = await applyVerifiedFix(
      {
        sourceProjectId: tReq.config.projectId,
        expectedRequestFingerprint: origFp,
        candidateId: tVerified!.id,
        baseConfig: tReq.config,
        candidateConfig: tVerified!.config,
        baseSeed: 1,
        candidateSeed: tVerified!.seed,
        locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
        acknowledgeChangedRequirements: true,
        idempotencyKey: idemKey,
      },
      { gemini: null },
    );
    expect(ok2.status).toBe(200);
    expect(ok2.json.idempotentReplay).toBe(true);
  }, 180_000);

  it('B01.5.2: exposes separate-dining public zone on t_shape and c_shape_courtyard without dropping dining', async () => {
    for (const shape of ['t_shape', 'c_shape_courtyard'] as const) {
      const req = loadReq(`auto-${shape}.json`);
      const res = await handleProjectGeneration(req, { gemini: null });
      expect(res.status, `${shape} HTTP`).toBe(200);
      const j = res.json as any;
      expect(j.projectStatus.assessments.geometryValidation.issueCount, `${shape} geo`).toBe(0);
      const viols = (j.udcprReport?.rulesChecked ?? []).filter((r: any) => r.status === 'VIOLATION');
      expect(viols.length, `${shape} UDCPR violations`).toBe(0);
      const f1 = j.building.floors.find((f: any) => f.floorUse === 'RESIDENTIAL' || f.level === 1);
      expect(
        f1.rooms.some((r: any) => r.unitId === 'flat_03' && r.type === RoomType.Dining),
        `${shape} must preserve separate dining in flat_03`,
      ).toBe(true);
    }
  }, 120_000);

  it('B01.5.3 & B01.5.5: all 13 exact-area shapes keep 208 exact carpets, 0 unresolved washrooms, and 1560/1560 PASS room ventilation', async () => {
    let totalRooms = 0;
    let totalPass = 0;
    let totalUnv = 0;
    let totalFail = 0;
    let totalFlats = 0;
    let totalUnresBaths = 0;

    for (const shape of ALL_13_SHAPES) {
      const req = loadReq(`exact-${shape}.json`);
      const res = await handleProjectGeneration(req, { gemini: null });
      expect(res.status, `exact ${shape} HTTP`).toBe(200);
      const j = res.json as any;
      const b = j.building;

      // Exact carpet target check (all 16 apartments on 4 floors)
      const areaRows = j.areaAssessment?.rows ?? j.building?.metadata?.areaAssessment?.rows ?? [];
      expect(areaRows.length, `${shape} areaAssessment.rows`).toBe(16);
      for (const row of areaRows) {
        totalFlats++;
        const expected =
          row.request?.bhkType === '2BHK' || row.request?.targetCarpetSqFt === 850
            ? EXACT_850_MM2
            : EXACT_1250_MM2;
        const measured = row.measuredMm2?.targetCarpetSqFt;
        expect(measured, `${shape} ${row.floorId} ${row.unitId} carpet`).toBe(expected);
        expect(row.status, `${shape} ${row.floorId} ${row.unitId} status`).toBe('EXACT');
      }

      // Per-floor conservation check
      for (const f of b.floors) {
        if (f.floorUse === 'RESIDENTIAL') {
          const audit = f.metadata?.areaAudit;
          if (audit && typeof audit.deltaMm2 === 'number') {
            expect(Math.abs(audit.deltaMm2), `${shape} ${f.id} delta`).toBeLessThan(0.001);
          }
        }
      }

      // Washroom duct / shaft resolution check
      const f1 = b.floors.find((f: any) => f.floorUse === 'RESIDENTIAL' || f.level === 1);
      const baths = f1.rooms.filter((r: any) => r.unitId && r.type === RoomType.Bathroom);
      const shafts = f1.rooms.filter(
        (r: any) => r.type === RoomType.ServiceShaft || r.architecturalRole === 'SERVICE_SHAFT' || r.openToSky,
      );
      for (const bath of baths) {
        const hasShaftOrExt =
          f1.walls.some(
            (w: any) =>
              w.roomIds?.includes(bath.id) &&
              (w.roomIds.length === 1 ||
                w.wallUse === 'EXTERNAL' ||
                w.roomIds.some((id: string) => shafts.some((s: any) => s.id === id))),
          ) ||
          f1.windows.some((win: any) => win.roomId === bath.id);
        if (!hasShaftOrExt) totalUnresBaths++;
      }

      // Room-level ventilation rules
      const udcpr = j.udcprReport ?? evaluateUDCPRCompliance(b);
      for (const rule of udcpr.rulesChecked ?? []) {
        if (String(rule.id).startsWith('room.') && String(rule.id).endsWith('.ventilation')) {
          totalRooms++;
          if (rule.status === 'PASS') totalPass++;
          else if (rule.status === 'NOT_VERIFIED') totalUnv++;
          else totalFail++;
        }
      }
      // Verify conservative depth helper returns finite values on orthogonal residential rooms
      const liv = f1.rooms.find((r: any) => r.unitId === 'flat_01' && r.type === RoomType.Living);
      if (liv) {
        const d = measureConservativeRoomDepthMm(f1, liv);
        if (d !== null) {
          expect(d.clearDepthMm).toBeGreaterThan(0);
          expect(Number.isFinite(d.clearDepthMm)).toBe(true);
        }
      }
    }

    expect(totalUnresBaths, 'unresolved washroom ducts across 13 exact shapes').toBe(0);
    expect(totalRooms, 'room ventilation rule count').toBeGreaterThanOrEqual(1560);
    expect(totalPass, 'room ventilation PASS count').toBe(totalRooms);
    expect(totalUnv, 'room ventilation NOT_VERIFIED count').toBe(0);
    expect(totalFail, 'room ventilation FAIL count').toBe(0);
    expect(totalFlats, 'total exact flat rows audited').toBe(208);
  }, 240_000);
});
