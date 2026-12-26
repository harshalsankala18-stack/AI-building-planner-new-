import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { evaluateDesign } from '@ai-floor-planner/planning-engine';
import { handleProjectGeneration } from '../api/generation-routes';
import { findVerifiedFixes } from '../services/verified-fix-service';
import { generateUtilizationRecommendations } from '../services/utilization-recommendation-service';
import { canonicalGeometryHash, type Floor, type Point, type Room } from '@ai-floor-planner/core';

const REQ_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch018-Independent-20261224-0135/requests';
const loadReq = (id: string) => JSON.parse(fs.readFileSync(`${REQ_DIR}/${id}.json`, 'utf8'));

function pointInOrOnPoly(p: Point, pts: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (
      len > 0 &&
      Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / len <= 2 &&
      p.x >= Math.min(a.x, b.x) - 2 && p.x <= Math.max(a.x, b.x) + 2 &&
      p.y >= Math.min(a.y, b.y) - 2 && p.y <= Math.max(a.y, b.y) + 2
    ) {
      return true;
    }
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y + 1e-12) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

function isVoidRoom(r: Room): boolean {
  if (r.architecturalRole === 'SERVICE_SHAFT' && r.spaceUse !== 'VOID' && !r.tags?.includes('recess:perimeter')) {
    return false;
  }
  return Boolean(
    r.openToSky ||
    r.spaceUse === 'VOID' ||
    r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    r.tags?.includes('recess:perimeter'),
  );
}

function courtyardCrossingMm(pts: readonly Point[], floor: Floor): number {
  let cross = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(4, Math.ceil(len / 50));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const inSolid = floor.rooms.some((r) => !isVoidRoom(r) && r.boundary?.points?.length >= 3 && pointInOrOnPoly(m, r.boundary.points));
      const inVoid = floor.rooms.some((r) => isVoidRoom(r) && r.boundary?.points?.length >= 3 && pointInOrOnPoly(m, r.boundary.points));
      if (!inSolid && inVoid) cross += len / n;
    }
  }
  return cross;
}

describe('Batch 01.8 Recovery Regressions (R3, R5, R9, R10, R11)', () => {
  it('R3: accepts exact 0% tolerance for 850 and 1250 sq ft flats without float drift', async () => {
    for (const id of ['exact-rectangular', 'exact-t_shape', 'exact-y_shape_triwing']) {
      const req = loadReq(id);
      req.config.sizingStrategy = 'optimized_range';
      req.config.sizingTolerancePct = 0;
      const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
      expect(res.status, `${id} at 0% tolerance`).toBe(200);
    }
  }, 120_000);

  it('R3: rejects one-sided custom bounds, inverted bounds, duplicate areaIds, and exact_carpet + auto_built_up', async () => {
    const exactT = loadReq('exact-t_shape');
    const minOnly = structuredClone(exactT);
    minOnly.config.sizingStrategy = 'optimized_range';
    minOnly.config.units[0].customMinSqFt = 1700;
    const minRes = await handleProjectGeneration(minOnly, { seed: 1, gemini: null });
    expect(minRes.status).toBe(422);
    expect(minRes.json.error?.code).toBe('INVALID_SIZING_INPUT');

    const maxOnly = structuredClone(exactT);
    maxOnly.config.sizingStrategy = 'optimized_range';
    maxOnly.config.units[0].customMaxSqFt = 800;
    const maxRes = await handleProjectGeneration(maxOnly, { seed: 1, gemini: null });
    expect(maxRes.status).toBe(422);
    expect(maxRes.json.error?.code).toBe('INVALID_SIZING_INPUT');

    const inverted = structuredClone(exactT);
    inverted.config.sizingStrategy = 'optimized_range';
    inverted.config.units[0].customMinSqFt = 900;
    inverted.config.units[0].customMaxSqFt = 810;
    const invRes = await handleProjectGeneration(inverted, { seed: 1, gemini: null });
    expect(invRes.status).toBe(422);
    expect(invRes.json.error?.code).toBe('INVALID_SIZING_INPUT');

    const dup = structuredClone(exactT);
    dup.config.sizingStrategy = 'optimized_range';
    dup.config.units[1].areaId = dup.config.units[0].areaId;
    const dupRes = await handleProjectGeneration(dup, { seed: 1, gemini: null });
    expect(dupRes.status).toBe(400);
    expect(dupRes.json.error?.code).toBe('INVALID_AREA_INPUT');

    const autoConflict = loadReq('auto-t_shape');
    autoConflict.config.sizingStrategy = 'exact_carpet';
    const conflictRes = await handleProjectGeneration(autoConflict, { seed: 1, gemini: null });
    expect(conflictRes.status).toBe(422);
    expect(conflictRes.json.error?.code).toBe('AREA_INTENT_CONFLICT');
  }, 60_000);

  it('R5: eliminates open-to-sky courtyard crossings on c_shape_courtyard s3 and butterfly_pinwheel s2', async () => {
    for (const { id, seed } of [
      { id: 'auto-c_shape_courtyard', seed: 3 },
      { id: 'auto-butterfly_pinwheel', seed: 2 },
      { id: 'auto-butterfly_pinwheel', seed: 3 },
    ]) {
      const req = loadReq(id);
      req.seed = seed;
      req.config.generationSeed = seed;
      const res = await handleProjectGeneration(req, { seed, gemini: null });
      const b = res.json.building ?? res.json.diagnosticCandidate;
      expect(b, `${id} s${seed} building`).toBeTruthy();
      const crossings: Array<{ level: number; kind: string; room?: string; mm: number }> = [];
      for (const fl of b.floors.filter((f: Floor) => f.level >= 1 && f.floorUse === 'RESIDENTIAL')) {
        const mep = b.mepEngineering?.floors?.find((m: { floorLevel: number }) => m.floorLevel === fl.level);
        for (const run of mep?.runs ?? []) {
          if (run.kind !== 'SP' && run.kind !== 'WP') continue;
          const mm = courtyardCrossingMm(run.points, fl);
          if (mm > 1) crossings.push({ level: fl.level, kind: run.kind, room: run.roomId, mm: Math.round(mm) });
        }
      }
      console.log(`[B18-R5] ${id} s${seed}: crossings=${crossings.length}`, crossings.slice(0, 4));
      expect(crossings.length, `${id} s${seed} courtyard crossings`).toBe(0);
    }
  }, 180_000);

  it('R9: populates archetype/staircase/exterior/structural defaults during generation and preserves hash invalidation on change', async () => {
    const req = loadReq('exact-rectangular');
    const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
    expect(res.status).toBe(200);
    const b = res.json.building;
    expect(b.metadata?.archetypeId).toBeTruthy();
    expect(b.metadata?.staircaseStyleId).toBeTruthy();
    expect(b.metadata?.exteriorEditSpec).toBeTruthy();
    expect(b.metadata?.structuralPreferences).toBeTruthy();
    const genHash = canonicalGeometryHash(b);
    expect(res.json.validationReport?.geometryHash).toBe(genHash);
    // Changing staircaseStyleId must STILL invalidate the hash
    const modified = structuredClone(b);
    modified.metadata.staircaseStyleId = 'spiral_steel';
    expect(canonicalGeometryHash(modified)).not.toBe(genHash);
  }, 60_000);

  it('R10: locked exact recovery skips unchanged physical floor geometry instead of claiming VERIFIED_ARCHITECTURAL_CORRECTION', async () => {
    const req = loadReq('exact-rectangular');
    const rec = await findVerifiedFixes(
      {
        config: req.config,
        seed: 1,
        maxCandidates: 3,
        deadlineMs: 30_000,
      },
      { gemini: null },
    );
    expect(rec.status).toBe(200);
    expect(rec.json.duplicateTopologiesSkipped).toBeGreaterThan(0);
    expect(rec.json.alternatives.length).toBe(0);
  }, 60_000);

  it('R11: utilization recommendations report honest ledger values and preserve eligibility blocks after y_shape stilt fix', async () => {
    const yReq = loadReq('auto-y_shape_triwing');
    const out = await generateUtilizationRecommendations({
      baseConfig: yReq.config,
      seed: 1,
      candidateFlatCounts: [4],
      deadlineMs: 45_000,
    });
    expect(out.autoApplied).toBe(false);
    expect(out.recommendations.length).toBe(1);
    const rec = out.recommendations[0]!;
    // Batch 01.12 fixed the 2/seed rotated stilt wall-endpoint mismatches and
    // rotated furnishing double-swap on y_shape_triwing, so geometry is now 0
    // issues while overallEligible MUST remain false without statutory evidence.
    expect(rec.geometryIssueCount).toBe(0);
    expect(rec.overallEligible).toBe(false);
    expect(rec.eligibilityStatus).not.toBe('ELIGIBLE');
    if (!rec.ledgerMeasured) {
      expect(rec.totalBuiltUpSqFt).toBeNull();
      expect(rec.totalSuperBuiltUpSqFt).toBeNull();
    }
    // Negative control: shifting a wall endpoint 2 mm off its room edge must
    // still fail evaluateDesign (keeping the 1 mm ownership check strict).
    const gen = await handleProjectGeneration(yReq, { seed: 1, gemini: null });
    const mutated = structuredClone(gen.json.building);
    const st = mutated.floors.find((f: { id: string }) => /stilt/i.test(f.id));
    const wall = st.walls.find((w: { wallCurve?: string; roomIds?: string[] }) => w.wallCurve !== 'arc_chord' && (w.roomIds?.length ?? 0) > 0);
    wall.startPoint = { x: wall.startPoint.x + 2, y: wall.startPoint.y + 2 };
    const ev = evaluateDesign(mutated);
    expect(ev.geometryHealthy).toBe(false);
    expect(ev.warnings.some((w: { code: string }) => w.code === 'WALL_ROOM_BOUNDARY_MISMATCH')).toBe(true);
  }, 150_000);
});
