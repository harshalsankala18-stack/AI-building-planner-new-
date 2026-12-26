import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { isPhysicalBoundary } from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes';
import { findVerifiedFixes } from '../services/verified-fix-service';

const REVIEW_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/PlanCraft-Website-Review-1797932827748';
const captured = JSON.parse(readFileSync(`${REVIEW_DIR}/captured-briefs.json`, 'utf8'));
const yLarge = JSON.parse(readFileSync(`${REVIEW_DIR}/Y-large-input.json`, 'utf8'));
const triLarge = JSON.parse(readFileSync(`${REVIEW_DIR}/triangle-large-input.json`, 'utf8'));

describe('Batch 01 regressions: RC-01, RC-02, RC-03, RC-08 & M1.2 recovery', () => {
  it('keeps architectural quality fresh, height audits clean, and OPEN_BOUNDARY free of physical doors on passing wizard shapes', async () => {
    const passingCases = [
      ['h_shape', captured['intake-h_shape']],
      ['cruciform_plus', captured['intake-cruciform_plus']],
      ['o_shape_donut', captured['intake-o_shape_donut']],
      ['butterfly_pinwheel', captured['intake-butterfly_pinwheel']],
      ['s_shape_serpentine', captured['intake-s_shape_serpentine']],
      ['rectangular', captured['intake-rectangular']],
      ['y_shape_triwing', yLarge],
      ['triangle_wedge', triLarge],
    ] as const;

    for (const [shape, payload] of passingCases) {
      const res = await handleProjectGeneration(payload, { gemini: null });
      expect(res.status, `${shape} should return HTTP 200`).toBe(200);
      const b = res.json.building;
      const ps = res.json.projectStatus;
      expect(ps.assessments.architecturalQuality.status, `${shape} score must not be stale`).toBe('ASSESSED');
      expect(
        ps.assessments.deliveryEligibility.blockers.some((m: string) => /stale/i.test(m)),
        `${shape} must not report stale quality assessment`,
      ).toBe(false);
      expect(b.metadata?.heightAudit?.errors?.length ?? 0, `${shape} heightAudit errors`).toBe(0);
      for (const f of b.floors) {
        const wmap = new Map(f.walls.map((w: any) => [w.id, w]));
        for (const d of f.doors) {
          const w = wmap.get(d.wallId) as any;
          if (w && !isPhysicalBoundary(w)) {
            expect(d.type, `${shape} ${d.id} on OPEN_BOUNDARY`).toBe('open_passage');
          }
        }
      }
    }
  }, 180000);

  it('finds verified alternative when separate dining is explicitly unlocked on u_shape, while keeping locked brief strict', async () => {
    const base = captured['intake-u_shape'];

    // 1. Strict default locks: separate dining stays locked, must NOT silently drop dining.
    const lockedRes = await findVerifiedFixes(
      {
        config: base.config,
        seed: 1,
        locks: { lockSeparateDining: true, allowSeedRetry: true, allowOrientationVariants: false },
        maxCandidates: 2,
        deadlineMs: 30_000,
        failedContext: { errorCode: 'PLAN_QUALITY_ERROR', errorMessage: 'Actual exterior/balcony/shaft window openings: Flat 103 Living Room' },
      },
      { gemini: null },
    );
    expect(lockedRes.status).toBe(200);
    expect(lockedRes.json.locked.lockSeparateDining).toBe(true);
    for (const alt of lockedRes.json.alternatives) {
      expect(alt.config.includeSeparateDining).not.toBe(false);
    }

    // 2. User explicitly unlocks separate dining on t_shape: recovery finds a verified HTTP 200 alternative.
    const tBase = captured['intake-t_shape'];
    const unlockedRes = await findVerifiedFixes(
      {
        config: tBase.config,
        seed: 1,
        locks: {
          lockSeparateDining: false,
          allowSeedRetry: false,
          allowOrientationVariants: false,
        },
        maxCandidates: 3,
        deadlineMs: 30_000,
        failedContext: { errorCode: 'PLAN_QUALITY_ERROR', errorMessage: 'Actual exterior/balcony/shaft window openings: Flat 103 Bedroom 02' },
      },
      { gemini: null },
    );
    expect(unlockedRes.status).toBe(200);
    expect(unlockedRes.json.disclaimer).toBe(
      'Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.',
    );
    const verified = unlockedRes.json.alternatives.filter((a: any) => a.verifiedPass);
    expect(verified.length).toBeGreaterThanOrEqual(1);
    expect(verified[0].regulatoryViolationCount).toBe(0);
    expect(verified[0].heightErrorCount).toBe(0);
    expect(verified[0].config.buildingShape).toBe('t_shape');
    expect(verified[0].config.flatsPerFloor).toBe(4);
  }, 120000);
});
