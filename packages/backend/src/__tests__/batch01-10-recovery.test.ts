import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  auditBuildingServiceRoutes,
  diagnoseExactTargetPrecision,
} from '@ai-floor-planner/planning-engine';
import { handleProjectGeneration } from '../api/generation-routes';
import {
  applyVerifiedFix,
  computeRequestFingerprint,
  findVerifiedFixes,
} from '../services/verified-fix-service';
import { generateUtilizationRecommendations } from '../services/utilization-recommendation-service';

const REQ_DIR =
  'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch019-Check-20261224-1542/requests';
const loadReq = (name: string) =>
  JSON.parse(fs.readFileSync(`${REQ_DIR}/${name}.json`, 'utf8'));

describe('Batch 01.10 Recovery — Authoritative 2D Eligibility, Endpoints, Regen & Precision', () => {
  it('Phase 1: Cross correction with unresolved/conflicting services is never falsely verified', async () => {
    const req = loadReq('seed1-auto-cruciform_plus');
    const fixRes = await findVerifiedFixes(
      { config: req.config, seed: req.seed ?? 1, maxCandidates: 6, deadlineMs: 45_000 },
      { gemini: null },
    );
    expect(fixRes.status).toBe(200);
    for (const alt of fixRes.json.alternatives ?? []) {
      if (alt.verifiedPass) {
        const audit = auditBuildingServiceRoutes(alt.building);
        expect(audit.unresolvedBaths, `${alt.label} unresolvedBaths`).toBe(0);
        expect(audit.endpointMismatches, `${alt.label} endpointMismatches`).toBe(0);
        expect(audit.conflictingPipes, `${alt.label} conflictingPipes`).toBe(0);
      }
    }
    // Forged Apply negative control: unverified/tampered candidate must be rejected
    const baseFp = computeRequestFingerprint(req.config, req.seed ?? 1);
    const badApply = await applyVerifiedFix(
      {
        baseConfig: req.config,
        baseSeed: req.seed ?? 1,
        candidateConfig: req.config,
        candidateSeed: req.seed ?? 1,
        expectedRequestFingerprint: baseFp,
        expectedGeometryHash: 'forged-hash',
      },
      { gemini: null },
    );
    expect([409, 422]).toContain(badApply.status);
  }, 120_000);

  it('Phase 1: Utilization recommendations enforce auditBuildingServiceRoutes (not just stack.unresolvedShaft)', async () => {
    const req = loadReq('seed1-auto-u_shape');
    const rec = await generateUtilizationRecommendations({
      baseConfig: req.config,
      seed: 1,
      candidateFlatCounts: [4],
      deadlineMs: 45_000,
    });
    const item = rec.recommendations[0]!;
    // u_shape plumbing conflicts (48 -> 0), geometry errors (4 -> 0), and room
    // ventilation failures were resolved in Batch 01.11 / B3, so serviceContinuityOk
    // is now true while overallEligible MUST remain false without verified statutory evidence.
    expect(item.serviceContinuityOk).toBe(true);
    expect(item.overallEligible).toBe(false);
    expect(item.eligibilityStatus).not.toBe('ELIGIBLE');

    // Synthetic negative control: deleting a bathroom's plumbing duct must
    // cause auditBuildingServiceRoutes to report FAIL with unresolvedBaths > 0.
    const gen = await handleProjectGeneration(req, { seed: 1, gemini: null });
    const b = structuredClone(gen.json.building ?? gen.json.diagnosticCandidate);
    expect(b).toBeTruthy();
    for (const fl of b.floors ?? []) {
      fl.rooms = (fl.rooms ?? []).filter(
        (r: { architecturalRole?: string }) => r.architecturalRole !== 'SERVICE_SHAFT',
      );
    }
    const brokenAudit = auditBuildingServiceRoutes(b);
    expect(brokenAudit.status).toBe('FAIL');
    expect(brokenAudit.unresolvedBaths).toBeGreaterThan(0);
  }, 120_000);

  it('Phase 2: Exact stack endpoint coincidence (0 misses) across H, Y, Butterfly, U, L', async () => {
    for (const name of [
      'seed2-auto-h_shape',
      'seed2-auto-y_shape_triwing',
      'seed1-auto-butterfly_pinwheel',
      'seed1-auto-u_shape',
      'seed1-auto-l_shape',
    ]) {
      const req = loadReq(name);
      const res = await handleProjectGeneration(req, { seed: req.seed ?? 1, gemini: null });
      const b = res.json.building ?? res.json.diagnosticCandidate;
      expect(b, name).toBeTruthy();
      const audit = auditBuildingServiceRoutes(b);
      expect(audit.endpointMismatches, `${name} endpointMismatches`).toBe(0);
      if (name === 'seed2-auto-h_shape' || name === 'seed1-auto-butterfly_pinwheel') {
        expect(audit.unresolvedBaths, `${name} unresolvedBaths`).toBe(0);
        expect(audit.conflictingPipes, `${name} conflictingPipes`).toBe(0);
      }
    }
  }, 180_000);

  it('Phase 3: Alternative-layout exact regeneration preserves clean services on O, Cross, S, Y', async () => {
    for (const shape of ['y_shape_triwing', 'o_shape_donut', 'cruciform_plus', 's_shape_serpentine']) {
      const req = loadReq(`branch-exact-${shape}`);
      const res = await handleProjectGeneration(req, { seed: req.seed ?? 2, gemini: null });
      expect(res.status, `${shape} HTTP`).toBe(200);
      const b = res.json.building;
      expect(b.metadata?.generationBrief?.topologyHash).not.toBe(req.rejectedTopologyHashes[0]);
      const audit = auditBuildingServiceRoutes(b);
      expect(audit.unresolvedBaths, `${shape} unresolvedBaths`).toBe(0);
      expect(audit.endpointMismatches, `${shape} endpointMismatches`).toBe(0);
      expect(audit.conflictingPipes, `${shape} conflictingPipes`).toBe(0);
    }
  }, 240_000);

  it('Phase 4: Exact target precision diagnostic explains non-integer mm² targets honestly without rounding', async () => {
    for (const sqft of [849, 851, 931, 932, 933]) {
      const diag = diagnoseExactTargetPrecision(sqft);
      expect(diag.exactIntegerMm2).toBe(false);
      expect(diag.fractionalMm2).toBeGreaterThan(0);
      expect(diag.exampleSubMmFactorPair?.precisionMm).toBe(0.01);
    }
    for (const sqft of [850, 875, 900, 925, 950, 1000, 1250]) {
      const diag = diagnoseExactTargetPrecision(sqft);
      expect(diag.exactIntegerMm2).toBe(true);
      expect(diag.fractionalMm2).toBe(0);
    }
    const req = loadReq('edit-exact-t_shape');
    const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('AREA_REQUIREMENTS_UNMET');
    expect(res.json.error?.cause).toBe('EXACT_PRECISION_UNSUPPORTED');
    expect(res.json.error?.message).toMatch(/932 sq ft/);
    expect(res.json.error?.message).toMatch(/86585633\.28 mm²/);
  }, 60_000);
});
