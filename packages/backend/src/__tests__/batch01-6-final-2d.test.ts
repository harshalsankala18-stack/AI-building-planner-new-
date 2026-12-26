import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  applyVerifiedFix,
  computeRequestFingerprint,
  findVerifiedFixes,
} from '../services/verified-fix-service';
import { handleProjectGeneration } from '../api/generation-routes';
import { evaluateVerticalOpeningContinuity, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { canonicalGeometryHash } from '@ai-floor-planner/core';

const REQ_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch015-Independent-1797956083820/requests';
const loadReq = (id: string) => JSON.parse(fs.readFileSync(`${REQ_DIR}/${id}.json`, 'utf8'));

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

describe('Batch 01.6 Final 2D Architecture & Service Coordination', () => {
  it('rejects omitted, undefined, null, false, and non-boolean approval for non-seed recovery changes', async () => {
    const tReq = loadReq('auto-t_shape');
    const cReq = loadReq('auto-c_shape_courtyard');
    const rec = await findVerifiedFixes(
      {
        config: { ...tReq.config, includeSeparateDining: true },
        seed: 1,
        locks: {
          lockSeparateDining: false,
          allowSeedRetry: false,
          allowOrientationVariants: false,
        },
        maxCandidates: 4,
        deadlineMs: 25_000,
      },
      { gemini: null },
    );
    expect(rec.status).toBe(200);
    const nonSeedBase = { ...cReq.config, includeSeparateDining: true };
    const nonSeedCand = { ...cReq.config, includeSeparateDining: false };
    const fp = computeRequestFingerprint(nonSeedBase, 1);

    for (const badAck of [undefined, null, false, 'true', 1] as const) {
      const res = await applyVerifiedFix(
        {
          sourceProjectId: nonSeedBase.projectId,
          expectedRequestFingerprint: fp,
          candidateId: 'test-cand',
          baseConfig: nonSeedBase,
          candidateConfig: nonSeedCand,
          baseSeed: 1,
          candidateSeed: 1,
          locks: { lockSeparateDining: false, allowSeedRetry: false, allowOrientationVariants: false },
          ...(badAck === undefined ? {} : { acknowledgeChangedRequirements: badAck as unknown as boolean }),
        },
        { gemini: null },
      );
      expect(res.status).toBe(422);
      expect(res.json.applied).not.toBe(true);
      expect(res.json.error?.code).toBeTruthy();
    }
  }, 60_000);

  it('keeps exact-y_shape_triwing soil/waste pipes contained and all 13 exact shapes conserved with zero unresolved shafts', async () => {
    for (const shape of ALL_13_SHAPES) {
      const res = await handleProjectGeneration(loadReq(`exact-${shape}`), { seed: 1, gemini: null });
      expect(res.status, `exact-${shape}`).toBe(200);
      const b = res.json.building;
      expect(b.metadata.areaAssessment.outcome, `exact-${shape} area outcome`).toBe('EXACT');
      const unres = (b.mepEngineering?.verticalStacks ?? []).filter((s: { unresolvedShaft?: boolean }) => s.unresolvedShaft);
      expect(unres.length, `exact-${shape} unresolved stacks`).toBe(0);
      const cont = evaluateVerticalOpeningContinuity(b);
      const obstr = cont.crossings.filter((c) => c.kind === 'SHAFT' && c.status !== 'VERIFIED_CLEAR');
      expect(obstr.length, `exact-${shape} obstructed shaft crossings`).toBe(0);

      if (shape === 'y_shape_triwing') {
        const f1 = b.floors.find((f: { level: number }) => f.level === 1);
        const mep1 = b.mepEngineering?.floors?.find((f: { floorLevel: number }) => f.floorLevel === 1);
        const fb = polygonBoundingBox(f1.boundary);
        for (const run of (mep1?.runs ?? []).filter((r: { kind: string; roomId?: string }) =>
          (r.kind === 'SP' || r.kind === 'WP') && r.roomId?.includes('flat_02'),
        )) {
          for (const pt of run.points) {
            expect(pt.x, 'y flat_02 pipe X in envelope').toBeGreaterThanOrEqual(fb.x - 10);
            expect(pt.x, 'y flat_02 pipe X in envelope').toBeLessThanOrEqual(fb.x + fb.width + 10);
            expect(pt.y, 'y flat_02 pipe Y in envelope').toBeGreaterThanOrEqual(fb.y - 10);
            expect(pt.y, 'y flat_02 pipe Y in envelope').toBeLessThanOrEqual(fb.y + fb.height + 10);
          }
          // Ensure flat_02 soil pipes never jump across the courtyard to west wing (x < 22000)
          if (run.kind === 'SP') {
            for (const pt of run.points) {
              expect(pt.x, 'flat_02 soil run stays on east/north wing').toBeGreaterThanOrEqual(22_000);
            }
          }
        }
      }
    }
  }, 180_000);

  it('eliminates beam-through-shaft obstructions across auto h/butterfly/y/tri/t/c/l shapes', async () => {
    for (const shape of [
      'h_shape',
      'butterfly_pinwheel',
      'y_shape_triwing',
      'triangle_wedge',
      't_shape',
      'c_shape_courtyard',
      'l_shape',
    ] as const) {
      const res = await handleProjectGeneration(loadReq(`auto-${shape}`), { seed: 1, gemini: null });
      expect(res.status, `auto-${shape}`).toBe(200);
      const b = res.json.building;
      const unres = (b.mepEngineering?.verticalStacks ?? []).filter((s: { unresolvedShaft?: boolean }) => s.unresolvedShaft);
      expect(unres.length, `auto-${shape} unresolved stacks`).toBe(0);
      const cont = evaluateVerticalOpeningContinuity(b);
      const obstr = cont.crossings.filter((c) => c.kind === 'SHAFT' && c.status !== 'VERIFIED_CLEAR');
      expect(obstr.length, `auto-${shape} obstructed shaft crossings`).toBe(0);
    }
  }, 180_000);

  it('keeps canonicalGeometryHash invariant to saved generationBrief wizard metadata', async () => {
    const res = await handleProjectGeneration(loadReq('exact-rectangular'), { seed: 1, gemini: null });
    expect(res.status).toBe(200);
    const b1 = res.json.building;
    const b2 = structuredClone(b1);
    b2.metadata = {
      ...b2.metadata,
      generationBrief: { wizardBrief: { plotWidthM: 48, plotDepthM: 54, note: 'saved-from-ui' } },
    };
    expect(canonicalGeometryHash(b1)).toBe(canonicalGeometryHash(b2));
  }, 60_000);
});
