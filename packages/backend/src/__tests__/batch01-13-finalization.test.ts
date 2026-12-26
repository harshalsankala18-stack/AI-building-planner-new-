import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { evaluateDesign } from '@ai-floor-planner/planning-engine';
import { measureFlatAreaComponents } from '@ai-floor-planner/geometry-engine';
import { handleProjectGeneration } from '../api/generation-routes';

const REQ_DIR = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch019-Check-20261224-1542/requests';
const HR_REQ = 'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Generation-Fix-20261224-1708/requests/wizard16final.json';
const loadReq = (name: string) => JSON.parse(fs.readFileSync(`${REQ_DIR}/${name}.json`, 'utf8'));

function ptSegDist(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  if (l2 <= 1e-12) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

describe('Batch 01.13 — Final 2D Architectural Engine Verification', () => {
  it('Phase A: 16F Cruciform furnishes ALL residential floors 1–16 + lights-only negative control', async () => {
    const req = JSON.parse(fs.readFileSync(HR_REQ, 'utf8'));
    const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
    expect(res.status).toBe(200);
    const b = res.json.building;
    const resFloors = b.floors.filter((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
    expect(resFloors.length).toBe(16);
    for (const fl of resFloors) {
      const furn = fl.furniture ?? [];
      expect(furn.filter((i: { type: string }) => i.type === 'bed').length, `F${fl.level} beds`).toBeGreaterThanOrEqual(8);
      expect(furn.filter((i: { type: string }) => i.type === 'toilet').length, `F${fl.level} WCs`).toBeGreaterThanOrEqual(8);
      expect(furn.filter((i: { type: string }) => i.type === 'sofa').length, `F${fl.level} sofas`).toBeGreaterThanOrEqual(4);
      expect(furn.filter((i: { type: string }) => i.type === 'counter').length, `F${fl.level} counters`).toBeGreaterThanOrEqual(4);
      expect(furn.filter((i: { type: string }) => i.type === 'wardrobe').length, `F${fl.level} wardrobes`).toBeGreaterThanOrEqual(8);
    }

    // Negative control: residential floor with only lights must fail evaluateDesign
    const broken = structuredClone(b);
    const f10 = broken.floors.find((f: { level: number; floorUse?: string }) => f.level === 10 && f.floorUse === 'RESIDENTIAL');
    f10.furniture = (f10.furniture ?? []).filter((i: { mountType?: string; type: string }) => i.mountType === 'ceiling' || i.type === 'floor_lamp');
    const ev = evaluateDesign(broken);
    expect(ev.geometryHealthy).toBe(false);
    expect(ev.warnings.some((w: { code: string }) => w.code === 'RESIDENTIAL_FURNITURE_LIGHTS_ONLY')).toBe(true);
  }, 120_000);

  it('Phase B: Triangle & Y-shape auto area assessments are no longer BLOCKED + real encroachment negative control', async () => {
    for (const name of ['seed1-auto-triangle_wedge', 'seed1-auto-y_shape_triwing']) {
      const res = await handleProjectGeneration(loadReq(name), { seed: 1, gemini: null });
      expect(res.status, name).toBe(200);
      expect(res.json.areaAssessment.status, name).toBe('AUTOMATIC');
      expect(res.json.validationReport.geometryHealthy, name).toBe(true);
    }

    // Negative control: genuine 50 mm room encroachment outside its unit MUST still fail
    const tri = await handleProjectGeneration(loadReq('seed1-auto-triangle_wedge'), { seed: 1, gemini: null });
    const f1 = structuredClone(tri.json.building.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL'));
    const unit = f1.apartmentUnits[0];
    const room = f1.rooms.find((r: { unitId?: string; type: string }) => r.unitId === unit.id && r.type === 'bedroom');
    room.boundary = {
      points: room.boundary.points.map((p: { x: number; y: number }) => ({ x: p.x + 50, y: p.y + 50 })),
    };
    const comp = measureFlatAreaComponents(f1);
    expect(comp.issues.some((m: string) => /ownership conflicts/i.test(m))).toBe(true);
  }, 180_000);

  it('Phase C/G: Zero missing bathroom WCs on L, O, S and zero missing living sofas on L, U, T', async () => {
    for (const name of ['seed1-auto-l_shape', 'seed1-auto-o_shape_donut', 'seed1-auto-s_shape_serpentine', 'seed1-auto-u_shape', 'seed1-auto-t_shape']) {
      const res = await handleProjectGeneration(loadReq(name), { seed: 1, gemini: null });
      expect(res.status, name).toBe(200);
      const f1 = res.json.building.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
      for (const rm of f1.rooms.filter((r: { unitId?: string; type: string }) => r.unitId && r.type === 'bathroom')) {
        expect(f1.furniture.some((i: { roomId: string; type: string }) => i.roomId === rm.id && i.type === 'toilet'), `${name} ${rm.id}`).toBe(true);
      }
      for (const rm of f1.rooms.filter((r: { unitId?: string; type: string }) => r.unitId && r.type === 'living')) {
        expect(f1.furniture.some((i: { roomId: string; type: string }) => i.roomId === rm.id && i.type === 'sofa'), `${name} ${rm.id}`).toBe(true);
      }
    }
  }, 240_000);

  it('Phase E: Butterfly & O-shape plumbing centerlines keep >= 55 mm core clearance', async () => {
    for (const name of ['seed1-auto-butterfly_pinwheel', 'seed1-auto-o_shape_donut']) {
      const res = await handleProjectGeneration(loadReq(name), { seed: 1, gemini: null });
      expect(res.status, name).toBe(200);
      const b = res.json.building;
      const f1 = b.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
      const mp = (b.mepEngineering?.plans ?? b.mepEngineering?.floors ?? []).find((p: { floorId: string }) => p.floorId === f1.id);
      const cores = f1.rooms.filter((r: { type: string; architecturalRole?: string }) =>
        ['lift', 'staircase'].includes(r.type) || ['LIFT_SHAFT', 'STAIR_ENCLOSURE', 'STAIR_MUMTY'].includes(r.architecturalRole ?? ''),
      );
      const runs = (mp?.runs ?? []).filter((r: { system?: string; id: string }) => r.system === 'soil_pipe' || r.system === 'waste_pipe' || /_sp_|_wp_/.test(r.id));
      expect(runs.length, `${name} must inspect non-zero pipe runs`).toBeGreaterThan(0);
      let grazes = 0;
      for (const run of runs) {
        const pts = run.path ?? run.points ?? [];
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], c = pts[i];
          const sl = Math.hypot(c.x - a.x, c.y - a.y);
          const steps = Math.max(2, Math.ceil(sl / 100));
          for (let s = 0; s <= steps; s++) {
            const pt = { x: a.x + ((c.x - a.x) * s) / steps, y: a.y + ((c.y - a.y) * s) / steps };
            for (const cr of cores) {
              const cp = cr.boundary?.points ?? [];
              for (let j = 0, k = cp.length - 1; j < cp.length; k = j++) {
                if (ptSegDist(pt, cp[k], cp[j]) < 55) grazes++;
              }
            }
          }
        }
      }
      expect(grazes, `${name} core grazes <55mm`).toBe(0);
    }
  }, 180_000);

  it('Phase F: Parking validity returns honest NOT_VERIFIED when demand/schedule is unknown', async () => {
    for (const name of ['seed1-auto-rectangular', 'seed1-auto-cruciform_plus', 'seed1-auto-s_shape_serpentine']) {
      const res = await handleProjectGeneration(loadReq(name), { seed: 1, gemini: null });
      expect(res.status, name).toBe(200);
      expect(res.json.projectStatus.assessments.parkingValidity.status, name).toBe('NOT_VERIFIED');
    }
  }, 180_000);
});
