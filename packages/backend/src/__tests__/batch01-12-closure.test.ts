import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import {
  auditBuildingServiceRoutes,
  evaluateDesign,
  validateFloorFurnitureContainment,
} from '@ai-floor-planner/planning-engine';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { measureFlatAreaComponents } from '@ai-floor-planner/geometry-engine';
import { handleProjectGeneration } from '../api/generation-routes';

const REQ_DIR =
  'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Batch019-Check-20261224-1542/requests';
const HR_REQ =
  'D:/AI-FLOOR-PLANNER-SAAS-main/outputs/Generation-Fix-20261224-1708/requests/wizard16final.json';
const loadReq = (name: string) =>
  JSON.parse(fs.readFileSync(`${REQ_DIR}/${name}.json`, 'utf8'));

describe('Batch 01.12 — Physical Architectural Correctness, Void Exclusion, Furniture Containment & Curved Balconies', () => {
  it('Wave 1: Zero OTS/shaft/outside furniture collisions on curved_arc, l_shape, u_shape + evaluateDesign negative control', async () => {
    for (const name of ['seed1-auto-curved_arc', 'seed1-auto-l_shape', 'seed1-auto-u_shape']) {
      const req = loadReq(name);
      const res = await handleProjectGeneration(req, { seed: req.seed ?? 1, gemini: null });
      expect(res.status, name).toBe(200);
      const b = res.json.building;
      expect(b, name).toBeTruthy();

      const f1 = b.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
      expect(f1.furniture.length, `${name} kept furniture`).toBeGreaterThan(20);
      expect(
        f1.furniture.some((i: { type: string }) => i.type.includes('bed')),
        `${name} kept beds`,
      ).toBe(true);

      for (const fl of b.floors) {
        const fi = validateFloorFurnitureContainment(fl);
        expect(fi, `${name} ${fl.id}`).toEqual([]);
      }
      const ev = evaluateDesign(b);
      expect(ev.warnings.filter((w: { code: string }) => w.code.startsWith('FURNITURE_')), name).toEqual([]);
    }

    // Synthetic negative control: inject a bed overlapping interflat-ots-1 and a
    // rotated chair sticking out of its room; BOTH validators must fail honestly.
    const curved = await handleProjectGeneration(loadReq('seed1-auto-curved_arc'), { seed: 1, gemini: null });
    const mutated = structuredClone(curved.json.building);
    const f1 = mutated.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
    const ots = f1.rooms.find((r: { openToSky?: boolean; tags?: string[] }) => r.openToSky && r.tags?.includes('shaft:interflat'));
    const bedRoom = f1.rooms.find((r: { type: string; unitId?: string }) => r.type === 'bedroom' && r.unitId);
    expect(ots && bedRoom).toBeTruthy();
    f1.furniture.push({
      id: 'synthetic-bad-bed',
      roomId: bedRoom.id,
      type: 'queen_bed',
      name: 'Bad Bed',
      xMm: ots.x + 100,
      yMm: ots.y + 100,
      widthMm: 1600,
      depthMm: 2000,
      rotationDeg: 0,
      layer: 'A-FURN',
    });
    f1.furniture.push({
      id: 'synthetic-rotated-out',
      roomId: bedRoom.id,
      type: 'chair',
      name: 'Bad Rotated Chair',
      xMm: bedRoom.x - 400,
      yMm: bedRoom.y - 400,
      widthMm: 600,
      depthMm: 600,
      rotationDeg: 45,
      layer: 'A-FURN',
    });
    const badIssues = validateFloorFurnitureContainment(f1);
    expect(badIssues.some(i => i.code === 'FURNITURE_INTERSECTS_VOID' || i.code === 'FURNITURE_INTERSECTS_SHAFT')).toBe(true);
    expect(badIssues.some(i => i.code === 'FURNITURE_OUTSIDE_USABLE_ROOM')).toBe(true);
    const badEval = evaluateDesign(mutated);
    expect(badEval.geometryHealthy).toBe(false);
    expect(badEval.warnings.some((w: { code: string }) => w.code.startsWith('FURNITURE_'))).toBe(true);
  }, 180_000);

  it('Wave 2: Dual-purpose open-to-sky interflat court is excluded from built-up while keeping plumbing continuity PASS', async () => {
    const hrReq = JSON.parse(fs.readFileSync(HR_REQ, 'utf8'));
    const res = await handleProjectGeneration(hrReq, { seed: 1, gemini: null });
    expect(res.status).toBe(200);
    const b = res.json.building;
    const f1 = b.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
    const comp = measureFlatAreaComponents(f1);
    const flat1 = comp.components.get('flat_01')!;
    const flat2 = comp.components.get('flat_02')!;
    // interflat-ots-1 (7,037,200 mm² clear) lies inside flat_01; it MUST register
    // as voidInside and MUST NOT leak into usable or built-up area.
    expect(flat1.voidInside.value()).toBeCloseTo(7_037_200, -2);
    expect(flat2.voidInside.value()).toBeCloseTo(0, -1);
    const audit = auditBuildingServiceRoutes(b);
    expect(audit.status).toBe('PASS');
    expect(audit.unresolvedBaths).toBe(0);
    expect(audit.conflictingPipes).toBe(0);
  }, 120_000);

  it('Wave 3: Y-shape & Triangle stilt geometry errors resolved without weakening 1 mm wall ownership check', async () => {
    for (const name of ['seed1-auto-y_shape_triwing', 'seed1-auto-triangle_wedge']) {
      const req = loadReq(name);
      const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
      expect(res.status, name).toBe(200);
      const errs = (res.json.validationReport?.issues ?? []).filter((i: { severity?: string }) =>
        /err|crit/i.test(i.severity ?? ''),
      );
      expect(errs, `${name} validation errors`).toEqual([]);
      expect(res.json.validationReport.geometryHealthy, name).toBe(true);
    }

    // Negative control: moving a wall endpoint 2 mm off its room edge MUST still fail
    const yRes = await handleProjectGeneration(loadReq('seed1-auto-y_shape_triwing'), { seed: 1, gemini: null });
    const broken = structuredClone(yRes.json.building);
    const st = broken.floors.find((f: { id: string }) => /stilt/i.test(f.id));
    const wall = st.walls.find((w: { wallCurve?: string; roomIds?: string[] }) => w.wallCurve !== 'arc_chord' && (w.roomIds?.length ?? 0) > 0);
    wall.startPoint = { x: wall.startPoint.x + 2, y: wall.startPoint.y + 2 };
    const closure = validateApartmentClosure(broken);
    expect(closure.issues.some((i: { code: string }) => i.code === 'WALL_ROOM_BOUNDARY_MISMATCH')).toBe(true);
  }, 180_000);

  it('Wave 4: 16F Cruciform curved_arc and wave_ribbon produce genuine outward curved balconies with 0 overlaps', async () => {
    const base = JSON.parse(fs.readFileSync(HR_REQ, 'utf8'));
    for (const style of ['curved_arc', 'wave_ribbon'] as const) {
      const req = structuredClone(base);
      req.config.balconyGeometry = style;
      const res = await handleProjectGeneration(req, { seed: 1, gemini: null });
      expect(res.status, style).toBe(200);
      const f1 = res.json.building.floors.find((f: { floorUse?: string }) => f.floorUse === 'RESIDENTIAL');
      const balcs = f1.rooms.filter((r: { type: string }) => r.type === 'balcony');
      expect(balcs.length, style).toBeGreaterThan(0);
      const curved = balcs.filter((r: { balconyCurve?: { arcs?: unknown[]; arcBulgeMm?: number } }) =>
        (r.balconyCurve?.arcs?.length ?? 0) > 0 && (r.balconyCurve?.arcBulgeMm ?? 0) >= 150,
      );
      expect(curved.length, `${style} curved balconies`).toBeGreaterThan(0);
      const errs = (res.json.validationReport?.issues ?? []).filter((i: { severity?: string }) =>
        /err|crit/i.test(i.severity ?? ''),
      );
      expect(errs, `${style} errors`).toEqual([]);
    }
  }, 180_000);
});
