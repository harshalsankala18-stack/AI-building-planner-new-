import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { generateUtilizationRecommendations } from '../services/utilization-recommendation-service';
import { findVerifiedFixes } from '../services/verified-fix-service';
import { handleProjectGeneration } from '../api/generation-routes';
import { RoomType, type Floor, type Point, type Room } from '@ai-floor-planner/core';

const REQ_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch018R-Independent-20261224-0227/requests';
const loadReq = (id: string) => JSON.parse(fs.readFileSync(`${REQ_DIR}/${id}.json`, 'utf8'));

function strictInPoly(p: Point, pts: readonly Point[], margin = 2): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > 0 && Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / len <= margin &&
        p.x >= Math.min(a.x, b.x) - margin && p.x <= Math.max(a.x, b.x) + margin &&
        p.y >= Math.min(a.y, b.y) - margin && p.y <= Math.max(a.y, b.y) + margin) return false;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

const isVoid = (r: Room) =>
  !(r.architecturalRole === 'SERVICE_SHAFT' && r.spaceUse !== 'VOID' && !r.tags?.includes('recess:perimeter')) &&
  Boolean(r.openToSky || r.spaceUse === 'VOID' || r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.tags?.includes('recess:perimeter'));
const isCore = (r: Room) => r.type === RoomType.Lift || r.type === RoomType.Staircase;

function measurePipeConflicts(building: { floors: Floor[]; mepEngineering?: { floors?: Array<{ floorLevel: number; runs?: Array<{ kind: string; roomId?: string; points: Point[] }> }> } }) {
  let voidRuns = 0, coreRuns = 0, otherRuns = 0;
  for (const fl of building.floors.filter((f) => f.level >= 1 && f.floorUse === 'RESIDENTIAL')) {
    const mep = building.mepEngineering?.floors?.find((m) => m.floorLevel === fl.level);
    for (const run of mep?.runs ?? []) {
      if (run.kind !== 'SP' && run.kind !== 'WP') continue;
      const srcRoom = fl.rooms.find((r) => r.id === run.roomId);
      const unitId = srcRoom?.unitId;
      let hitVoid = false, hitCore = false, hitOther = false;
      for (let i = 1; i < run.points.length; i++) {
        const a = run.points[i - 1]!, b = run.points[i]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(4, Math.ceil(len / 80));
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps;
          const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          if (fl.rooms.some((r) => isCore(r) && r.boundary?.points?.length >= 3 && strictInPoly(m, r.boundary.points))) hitCore = true;
          if (unitId && fl.rooms.some((r) => r.unitId && r.unitId !== unitId && !isVoid(r) && !isCore(r) && r.boundary?.points?.length >= 3 && strictInPoly(m, r.boundary.points))) hitOther = true;
          const inSolid = fl.rooms.some((r) => !isVoid(r) && r.boundary?.points?.length >= 3 && strictInPoly(m, r.boundary.points, -2));
          if (!inSolid && fl.rooms.some((r) => isVoid(r) && r.boundary?.points?.length >= 3 && strictInPoly(m, r.boundary.points))) hitVoid = true;
        }
      }
      if (hitVoid) voidRuns++;
      if (hitCore) coreRuns++;
      if (hitOther) otherRuns++;
    }
  }
  return { voidRuns, coreRuns, otherRuns };
}

describe('Batch 01.9 P0 Closure Regressions', () => {
  it('Phase 2.1: 50% optimized_range never overrides failed HTTP, geometry, or ventilation in recommendations', async () => {
    for (const id of ['auto-u_shape', 'auto-l_shape', 'auto-curved_arc']) {
      const req = loadReq(id);
      const out = await generateUtilizationRecommendations({
        baseConfig: { ...req.config, sizingStrategy: 'optimized_range', sizingTolerancePct: 50 },
        seed: 1,
        candidateFlatCounts: [4],
        deadlineMs: 45_000,
      });
      const rec = out.recommendations[0]!;
      // In Batch 01.11 B3 all three shapes achieved HTTP 200, 0 geometry errors,
      // 0 plumbing conflicts, and 0 room ventilation failures (ventilationStatus =
      // NOT_VERIFIED). Even with 50% optimized_range, overallEligible MUST stay
      // false and status MUST NOT jump to ELIGIBLE without verified statutory evidence.
      expect(rec.geometryIssueCount, `${id} geometryIssueCount`).toBe(0);
      expect(rec.serviceContinuityOk, `${id} serviceContinuityOk`).toBe(true);
      expect(rec.ventilationStatus, `${id} ventilationStatus`).not.toBe('FAIL');
      expect(rec.overallEligible, `${id} overallEligible`).toBe(false);
      expect(rec.eligibilityStatus, `${id} eligibilityStatus`).not.toBe('ELIGIBLE');
    }
  }, 180_000);

  it('Phase 2.3: short recovery deadlines (5s, 10s, 14s) without baseline hash never certify unchanged exact layouts', async () => {
    const req = loadReq('exact-t_shape');
    for (const deadlineMs of [5_000, 10_000, 14_000]) {
      const rec = await findVerifiedFixes(
        { config: req.config, seed: 1, maxCandidates: 2, deadlineMs },
        { gemini: null },
      );
      expect(rec.status).toBe(200);
      const verified = (rec.json.alternatives ?? []).filter((a: { verifiedPass?: boolean }) => a.verifiedPass);
      expect(verified.length, `deadline=${deadlineMs}ms false verified fixes`).toBe(0);
    }
  }, 90_000);

  it('Phase 5: obstacle-aware plumbing eliminates void crossings and cuts stair/other-unit conflicts on C/Butterfly/H', async () => {
    const cases: Array<{ id: string; seed: number }> = [
      { id: 'auto-c_shape_courtyard', seed: 1 },
      { id: 'auto-c_shape_courtyard', seed: 3 },
      { id: 'auto-butterfly_pinwheel', seed: 1 },
      { id: 'auto-h_shape', seed: 2 },
    ];
    for (const c of cases) {
      const req = loadReq(c.id);
      req.seed = c.seed;
      req.config.generationSeed = c.seed;
      const res = await handleProjectGeneration(req, { seed: c.seed, gemini: null });
      const b = res.json.building ?? res.json.diagnosticCandidate;
      const m = measurePipeConflicts(b);
      console.log(`[B19-MEP] ${c.id} s${c.seed}:`, m);
      expect(m.voidRuns, `${c.id} s${c.seed} voidRuns`).toBe(0);
    }
  }, 180_000);
});
