import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  hasDeferredApartmentFrame,
  measureCrescentBays,
  compareDesigns,
  designSignature,
  previewRejection,
  type Building,
  type DesignSignature,
} from '@ai-floor-planner/core';
import { evaluateVerticalOpeningContinuity } from '@ai-floor-planner/geometry-engine';
import { handleProjectGeneration } from '../api/generation-routes';

const fixture = () =>
  JSON.parse(
    readFileSync(new URL('../../../../docs/architecture/arc-v1.json', import.meta.url), 'utf8').replace(
      /^\uFEFF/,
      '',
    ),
  );
describe('ARGON4 curved apartment regression', () => {
  it.each(['COMPACT_DOUBLE_LOADED', 'PINWHEEL_CLUSTER', 'STEPPED_OFFSET_BLOCK', 'NONEXISTENT'])(
    'rejects conflicting massing %s before invoking a provider',
    async (massing) => {
      const req = fixture();
      req.config.buildingMassingShape = massing;
      const result = await handleProjectGeneration(req, { gemini: null });
      expect(result.status).toBe(400);
      expect(result.json).toMatchObject({ error: { code: 'CONFLICTING_SHAPE' } });
    },
  );
  it('reserves two jambs and the master door in a three-bay crescent', async () => {
    const req = fixture();
    const units = [0, 0, 2].map((j, i) => ({ ...req.config.units[j], unitIndex: i + 1 }));
    const config = {
      ...req.config,
      crescentVersion: 1,
      units,
      flatsPerFloor: 3,
      architectureOptions: { ...req.config.architectureOptions, guardHeightMm: 1200 },
      generationSeed: 1,
      aiPrompt: 'Balanced residential plan. Keep the selected shape, flat mix, setbacks and parking.',
      parcel: {
        outerMm: [
          [0, 0],
          [60000, 0],
          [60000, 50000],
          [0, 50000],
        ],
        units: 'mm',
        edges: [0, 1, 2, 3].map((i) => ({
          start: i,
          end: (i + 1) % 4,
          role: i === 0 ? 'primaryRoad' : 'other',
          roadWidthMm: i === 0 ? 12000 : null,
          setbackMm: i === 0 ? 3000 : 2000,
        })),
      },
    };
    const res = await handleProjectGeneration({ config, seed: 1 }, { gemini: null });
    const value = res.json as any;
    expect(res.status, JSON.stringify(value.error)).toBe(200);
    const b: Building = value.building;
    expect(value.validationReport.geometryHealthy).toBe(true);
    expect(value.regulatoryStatus).not.toBe('VIOLATION');
    expect(value.areaAssessment.rows).toHaveLength(18);
    expect(evaluateVerticalOpeningContinuity(b).verified).toBe(true);
    expect(previewRejection(config, b, value.validationReport.isValid)).toBeNull();
    const typical = b.floors.filter((f) => f.apartmentUnits?.length);
    expect(typical).toHaveLength(6);
    for (const f of typical) {
      expect(f.apartmentUnits).toHaveLength(3);
      const galleryId = f.rooms.find((r) => r.tags.includes('circulation:open-gallery'))!.id;
      const edges = f.walls.filter((w) => w.roomIds.length === 1 && w.roomIds[0] === galleryId);
      expect(edges.length).toBeGreaterThan(0);
      expect(edges.every((w) => w.boundaryRole === 'PARAPET' && w.heightMm === 1200)).toBe(true);
      const door = f.doors.find((d) => d.id.endsWith('flat_03__door_master_bed'))!;
      expect(door.width).toBeGreaterThanOrEqual(900);
      const wall = f.walls.find((w) => w.id === door.wallId)!;
      for (const p of [wall.startPoint, wall.endPoint]) {
        expect(
          Math.hypot(p.x - door.position.x, p.y - door.position.y) - door.width / 2,
        ).toBeGreaterThanOrEqual(150 - 1e-6);
      }
    }
  }, 180000);
  it('keeps real radial bays, functional openings and separate cores on the recorded six-storey brief', async () => {
    const signatures: DesignSignature[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const req = fixture();
      Object.assign(req.config, { crescentVersion: 1, generationSeed: seed });
      const res = await handleProjectGeneration({ ...req, seed, deterministicOnly: true }, { gemini: null });
      const result = res.json as any;
      expect(res.status, JSON.stringify(result.error)).toBe(200);
      const b: Building = result.building;
      const vertical = evaluateVerticalOpeningContinuity(b);
      console.log(
        'Arc',
        seed,
        result.qualityScore.totalScore,
        vertical.status,
        vertical.checkedCrossingCount,
        result.validationReport.warnings.length,
      );
      expect(vertical.verified).toBe(true);
      expect(result.validationReport.geometryHealthy).toBe(true);
      expect(result.qualityScore.totalScore).toBeGreaterThanOrEqual(85);
      expect(
        result.validationReport.warnings.filter((w: any) =>
          /BEDROOM_DOOR_WIDTH|BATHROOM_WC|BALCONY_TOO_SMALL/.test(w.code),
        ),
      ).toEqual([]);
      expect(b.mepEngineering?.verticalStacks.length).toBeGreaterThan(0);
      expect(b.mepEngineering?.verticalStacks.some((s) => s.unresolvedShaft)).toBe(false);
      expect(b.metadata.tags).toContain('STRUCTURAL_DESIGN_DEFERRED');
      expect(hasDeferredApartmentFrame(b)).toBe(true);
      expect(b.floors.every((f) => !f.columns.length)).toBe(true);
      expect(previewRejection(req.config, b, true)).toBeNull();
      const floors = b.floors.filter((f) => f.apartmentUnits?.length);
      expect(floors.length).toBe(6);
      for (const f of floors) {
        expect(f.stairs.length).toBe(2);
        const gallery = f.rooms.find((r) => r.tags.includes('circulation:open-gallery'))!;
        const rim = f.walls.filter((w) => w.roomIds.length === 1 && w.roomIds[0] === gallery.id);
        expect(rim.length).toBeGreaterThan(0);
        for (const wall of rim) {
          expect(wall.boundaryRole).toBe('PARAPET');
          expect(wall.heightMm).toBe(1100);
          expect(wall.hasOpening).toBe(false);
        }
        const fit = measureCrescentBays(f)!;
        expect(fit.maxChordErrorMm).toBeLessThanOrEqual(10);
        expect(fit.gaps).toHaveLength(3);
        for (const gap of fit.gaps) expect(gap).toBeCloseTo(1800, 4);
        expect(
          measureCrescentBays({
            ...f,
            rooms: f.rooms.filter((r) => !['bedroom', 'living'].includes(r.type)),
          }),
        ).toBeNull();
        const detached = structuredClone(f);
        const p = detached.apartmentUnits![0]!.boundary.points[1]!;
        expect(
          measureCrescentBays({
            ...detached,
            apartmentUnits: detached.apartmentUnits!.map((u, i) =>
              i
                ? u
                : {
                    ...u,
                    boundary: { points: u.boundary.points.map((v) => (p === v ? { ...v, y: v.y + 5 } : v)) },
                  },
            ),
          }),
        ).toBeNull();
        expect(
          f.furniture?.filter(
            (item) =>
              item.positionMm?.x !== item.xMm ||
              item.positionMm?.y !== item.yMm ||
              item.dimensionsMm?.width !== item.widthMm ||
              item.dimensionsMm?.depth !== item.depthMm,
          ),
        ).toEqual([]);
        const living = f.rooms.filter((r) => r.type === 'living');
        expect(living.length).toBe(4);
        for (const r of living) {
          expect(r.ventilation?.wfrPct).toBeGreaterThanOrEqual(16);
          expect(r.ventilation?.operablePct).toBeGreaterThanOrEqual(8);
        }
        for (const unit of f.apartmentUnits!) {
          expect(unit.boundary.points.length).toBeGreaterThan(5);
        }
      }
      const sig = designSignature(b);
      expect(compareDesigns(sig, designSignature(structuredClone(b))).distinct).toBe(false);
      for (const prev of signatures) expect(compareDesigns(prev, sig).distinct).toBe(true);
      signatures.push(sig);
      const imposter = {
        ...b,
        floors: b.floors.map((f) => ({ ...f, boundary: { points: f.boundary.points.slice(0, 4) } })),
      };
      expect(previewRejection(req.config, imposter, true)).toMatch(/curved/);
    }
  }, 360000);
});
