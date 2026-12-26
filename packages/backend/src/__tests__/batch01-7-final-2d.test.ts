import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { handleProjectGeneration } from '../api/generation-routes';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { evaluateVerticalOpeningContinuity } from '@ai-floor-planner/geometry-engine';
import type { Floor, Point } from '@ai-floor-planner/core';

const REQ_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch015-Independent-1797956083820/requests';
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

function pointInModeledUnion(p: Point, floor: Floor): boolean {
  if (floor.boundary?.points?.length >= 3 && pointInOrOnPoly(p, floor.boundary.points)) return true;
  for (const r of floor.rooms) {
    if (r.boundary?.points?.length >= 3 && pointInOrOnPoly(p, r.boundary.points)) return true;
  }
  return false;
}

function outsideLengthMm(pts: readonly Point[], floor: Floor): number {
  let out = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(4, Math.ceil(len / 50));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const m = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (!pointInModeledUnion(m, floor)) out += len / n;
    }
  }
  return out;
}

describe('Batch 01.7 Architectural Geometry, Service Coordination & Closure', () => {
  for (const id of ['auto-u_shape', 'exact-t_shape', 'auto-y_shape_triwing', 'exact-y_shape_triwing'] as const) {
    it(`${id}: zero unresolved stacks, zero obstructed crossings, zero escaped SP/WP routes`, async () => {
      const res = await handleProjectGeneration(loadReq(id), { seed: 1, gemini: null });
      expect(res.status, `${id} HTTP`).toBe(200);
      const b = res.json.building;
      const unres = (b.mepEngineering?.verticalStacks ?? []).filter((s: { unresolvedShaft?: boolean }) => s.unresolvedShaft);
      const cont = evaluateVerticalOpeningContinuity(b);
      const obstr = cont.crossings.filter((c) => c.kind === 'SHAFT' && c.status !== 'VERIFIED_CLEAR');
      const escapes: Array<{ level: number; kind: string; room?: string; outMm: number }> = [];
      for (const fl of b.floors.filter((f: Floor) => f.level >= 1 && f.floorUse === 'RESIDENTIAL')) {
        const mep = b.mepEngineering?.floors?.find((m: { floorLevel: number }) => m.floorLevel === fl.level);
        for (const run of (mep?.runs ?? [])) {
          if (run.kind !== 'WP' && run.kind !== 'SP') continue;
          const out = outsideLengthMm(run.points, fl);
          if (out > 1) escapes.push({ level: fl.level, kind: run.kind, room: run.roomId, outMm: Math.round(out) });
        }
      }
      if (unres.length > 0) {
        const f1 = b.floors.find((f: Floor) => f.level === 1)!;
        const ducts = f1.rooms.filter((r: { type: string; id: string; unitId?: string }) => r.unitId === 'flat_04' || r.id.includes('flat_04') || r.id.includes('bath_duct_8'));
        console.log(`[B17-DIAG] ${id} flat04=`, ducts.map((d: { id: string; type: string; x: number; y: number; width: number; height: number }) => ({ id: d.id, type: d.type, x: d.x, y: d.y, w: d.width, h: d.height })));
        console.log(`[B17-DIAG] ${id} obstr=`, obstr.slice(0, 4).map((o) => ({ status: o.status, reason: o.reason })));
      }
      console.log(`[B17-PLUMB] ${id}: unres=${unres.length} obstr=${obstr.length} escapes=${escapes.length}`, escapes.slice(0, 4));
      expect(unres.length, `${id} unresolved stacks`).toBe(0);
      expect(obstr.length, `${id} obstructed shaft crossings`).toBe(0);
      expect(escapes.length, `${id} escaped SP/WP routes`).toBe(0);
    }, 120_000);
  }

  it('eliminates s_shape_serpentine stilt residual sliver access errors without losing car bays', async () => {
    const res = await handleProjectGeneration(loadReq('auto-s_shape_serpentine'), { seed: 1, gemini: null });
    expect(res.status).toBe(200);
    const closure = validateApartmentClosure(res.json.building);
    const accessErrs = closure.issues.filter(
      (i) => i.severity === 'error' && (i.code === 'COMMON_CORE_ACCESS_DISCONNECTED' || i.code === 'WALL_ROOM_BOUNDARY_MISMATCH'),
    );
    expect(accessErrs.length).toBe(0);
  }, 120_000);

  it('enforces optimized_range per-apartment sizing bounds and rejects out-of-range auto layouts', async () => {
    const exactPass = loadReq('exact-rectangular');
    exactPass.config.sizingStrategy = 'optimized_range';
    exactPass.config.sizingTolerancePct = 5;
    const passRes = await handleProjectGeneration(exactPass, { seed: 1, gemini: null });
    expect(passRes.status).toBe(200);

    const autoFail = loadReq('auto-t_shape');
    autoFail.config.sizingStrategy = 'optimized_range';
    autoFail.config.sizingTolerancePct = 5;
    const failRes = await handleProjectGeneration(autoFail, { seed: 1, gemini: null });
    expect(failRes.status).toBe(422);
    expect(failRes.json.error?.code).toBe('OPTIMIZED_SIZING_OUT_OF_RANGE');
    expect(failRes.json.optimizedSizing?.passed).toBe(false);
    expect((failRes.json.optimizedSizing?.violations ?? []).length).toBeGreaterThan(0);
  }, 120_000);
});
