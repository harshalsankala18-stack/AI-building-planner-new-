import { readFileSync } from 'node:fs';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { it, expect, vi } from 'vitest';
import { mapBuildingShapeToMassingShape, previewRejection, type Building } from '@ai-floor-planner/core';
import {
  polygonArea,
  polygonIntersectionArea,
  evaluateVerticalOpeningContinuity,
} from '@ai-floor-planner/geometry-engine';
import { handleProjectGeneration } from '../api/generation-routes';

const fixture = () =>
  JSON.parse(
    readFileSync(new URL('../../../../docs/architecture/arc-v1.json', import.meta.url), 'utf8').replace(
      /^\uFEFF/,
      '',
    ),
  ).config;
it.each(
  (
    [
      'rectangular',
      't_shape',
      'l_shape',
      'c_shape_courtyard',
      'triangle_wedge',
      'y_shape_triwing',
      'butterfly_pinwheel',
    ] as const
  ).flatMap((shape) =>
    (['triangle_wedge', 'y_shape_triwing', 'butterfly_pinwheel'].includes(shape) ? [1] : [1, 2, 3]).map(
      (seed) => ({ shape, seed }),
    ),
  ),
)(
  'keeps the six-floor mixed programme and measured openings for $shape seed $seed',
  async ({ shape, seed }) => {
    const source = fixture();
    const outerMm = [
      [0, 0],
      [60000, 0],
      [60000, 50000],
      [0, 50000],
    ];
    const config = {
      ...source,
      buildingShape: shape,
      buildingMassingShape: mapBuildingShapeToMassingShape(shape),
      generationSeed: seed,
      aiPrompt: 'Balanced residential plan. Keep the selected shape, flat mix, setbacks and parking.',
      parcel: {
        outerMm,
        units: 'mm',
        edges: outerMm.map((_, i) => ({
          start: i,
          end: (i + 1) % 4,
          role: i === 0 ? 'primaryRoad' : 'other',
          roadWidthMm: i === 0 ? 12000 : null,
          setbackMm: i === 0 ? 3000 : 2000,
        })),
      },
      regulatoryContext: { ...source.regulatoryContext, plotAreaSqm: 3000 },
    };
    const res = await handleProjectGeneration({ config, seed }, { gemini: null });
    const value = res.json as any;
    expect(res.status, JSON.stringify(value.error)).toBe(200);
    const b: Building = value.building;
    const index = (b.furniture ?? []).filter((i) => !i.siteZoneId);
    const floorItems = b.floors.flatMap((f) => f.furniture ?? []).filter((i) => !i.siteZoneId);
    expect(floorItems.length).toBeGreaterThan(0);
    expect(index).toEqual(floorItems);
    if (shape === 'y_shape_triwing' || shape === 'triangle_wedge') {
      const aisles = b.floors[0]!.rooms.filter((r) => /driveway/i.test(r.name));
      expect(aisles.length).toBeGreaterThan(0);
      for (const r of aisles) expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(900);
    }
    expect(b.metadata.tags).toContain('STRUCTURAL_DESIGN_DEFERRED');
    expect(b.metadata.tags).not.toContain('PROVISIONAL_SYNTHESIZED_GRID');
    expect(b.floors.every((f) => !f.columns?.length && !f.beams?.length)).toBe(true);
    expect(
      b.floors
        .filter((f) => f.apartmentUnits?.length)
        .every((f) => f.stairs?.length && f.canonicalStaircases?.length),
    ).toBe(true);
    expect(
      previewRejection(config, b, value.validationReport.isValid && value.validationReport.geometryHealthy),
    ).toBeNull();
    expect(value.regulatoryStatus).not.toBe('VIOLATION');
    expect(b.metadata.areaAssessment?.rows).toHaveLength(24);
    expect(evaluateVerticalOpeningContinuity(b).verified).toBe(true);
    const floors = b.floors.filter((f) => f.apartmentUnits?.length);
    const roof = b.floors.find((f) => f.floorUse === 'ROOF')!;
    for (const floor of floors) {
      expect(floor.apartmentUnits!.map((u) => u.unitType).sort()).toEqual(['2BHK', '2BHK', '3BHK', '3BHK']);
      if (shape === 'y_shape_triwing') {
        const utilities = floor.rooms.filter((r) => r.type === 'utility' && r.unitId);
        expect(utilities).toHaveLength(4);
        for (const r of utilities) expect(polygonArea(r.boundary)).toBeGreaterThanOrEqual(3e6);
      }
      if (shape === 'triangle_wedge') {
        const stilt = b.floors[0]!;
        const gallery = stilt.rooms.filter((r) => r.id.includes('triangle-gallery-'));
        expect(gallery.length).toBeGreaterThan(0);
        expect(gallery.every((r) => !r.id.includes('__p'))).toBe(true);
        for (const bay of stilt.rooms.filter((r) => r.type === 'parking'))
          for (const g of gallery)
            expect(polygonIntersectionArea(g.boundary, bay.boundary)).toBeLessThan(0.001);
      }
      if (shape === 't_shape') {
        const outline = floor.boundary.points;
        const arm = Math.max(...outline.map((p) => p.x)) - Math.min(...outline.map((p) => p.x));
        const end = outline.filter((p) => p.y === Math.max(...outline.map((q) => q.y)));
        const stem = Math.max(...end.map((p) => p.x)) - Math.min(...end.map((p) => p.x));
        expect(stem / arm).toBeGreaterThan(0.35);
        expect(stem / arm).toBeLessThan(0.46);
        const courts = floor.rooms.filter((r) => r.tags.includes('shaft:bedroom-daylight'));
        expect(courts).toHaveLength(2);
        for (const court of courts) {
          expect(court.openToSky).toBe(true);
          expect(
            roof.voidBoundaries?.some(
              (v) =>
                Math.abs(polygonIntersectionArea(v, court.boundary) - polygonArea(court.boundary)) < 0.001,
            ),
          ).toBe(true);
          for (const room of roof.rooms.filter((r) => !r.openToSky))
            expect(polygonIntersectionArea(room.boundary, court.boundary)).toBeLessThan(0.001);
          const bed = floor.rooms.find((r) => r.id + '-lightwell' === court.id)!;
          expect(bed.type).toBe('bedroom');
          expect(
            floor.windows.some(
              (w) =>
                w.roomId === bed.id &&
                w.type !== 'fixed' &&
                floor.walls.some((host) => host.id === w.wallId && host.roomIds.includes(court.id)),
            ),
          ).toBe(true);
        }
        const dining = floor.rooms.filter((r) => r.type === 'dining');
        expect(dining).toHaveLength(2);
        for (const r of dining)
          expect(Math.max(r.width, r.height) / Math.min(r.width, r.height)).toBeLessThanOrEqual(1.85);
      }
      if (shape !== 'l_shape') continue;
      const court = floor.rooms.find((r) => r.tags.includes('shaft:bedroom-daylight'))!;
      expect(court.openToSky).toBe(true);
      expect(polygonArea(court.boundary)).toBeGreaterThanOrEqual(10.8e6);
      for (const rr of roof.rooms.filter((r) => !r.openToSky))
        expect(polygonIntersectionArea(rr.boundary, court.boundary)).toBeLessThan(0.001);
      expect(
        roof.voidBoundaries?.some(
          (v) => Math.abs(polygonIntersectionArea(v, court.boundary) - polygonArea(court.boundary)) < 0.001,
        ),
      ).toBe(true);
      const bed = floor.rooms.find((r) => r.id.endsWith('flat_04__bed_2'))!;
      expect(
        floor.windows.some(
          (w) =>
            w.roomId === bed.id &&
            w.type !== 'fixed' &&
            floor.walls.some((h) => h.id === w.wallId && h.roomIds.includes(court.id)),
        ),
      ).toBe(true);
    }
  },
  180000,
);

it('rechecks Y when the controlled blueprint produces a short stair, without invoking a second provider', async () => {
  const base = fixture();
  const config = {
    ...base,
    buildingShape: 'y_shape_triwing',
    buildingMassingShape: mapBuildingShapeToMassingShape('y_shape_triwing'),
    generationSeed: 1,
    aiPrompt: 'Balanced residential plan. Keep the selected shape, flat mix, setbacks and parking.',
    units: [0, 0, 2, 2].map((j, i) => ({ ...base.units[j], unitIndex: i + 1 })),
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
  const provider = new GeminiProvider({ apiKey: 'offline-test', model: 'controlled' });
  const call = vi.spyOn(provider, 'complete').mockImplementation(async (req) => {
    const { programs, suggestedFlatsPerWing } = JSON.parse(req.userPrompt);
    return {
      content: '',
      model: 'controlled',
      latencyMs: 0,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      parsed: {
        wingLayoutStrategy: {
          depthM: 12,
          lengthM: 15,
          courtClearanceM: 3,
          flatsPerWing: suggestedFlatsPerWing,
        },
        unitRoomBudgets: programs.map(() => ({
          living: 25,
          masterBedroom: 16,
          bedroom: 13,
          kitchen: 10,
          utility: 4,
          bathroom: 4,
          balcony: 6,
        })),
        ventilationAndOrientationPlan: {
          livingAspect: 'dual_aspect',
          ots: 'compact_ots',
          balcony: 'straight',
        },
        designNotes: 'Use two exterior aspects.',
      },
    };
  });
  const res = await handleProjectGeneration({ config, seed: 1 }, { gemini: provider });
  const value = res.json as any;
  expect(res.status, JSON.stringify(value.error)).toBe(200);
  expect(call).toHaveBeenCalledTimes(1);
  expect(value.aiGuided).toBe(false);
  expect(value.aiFallbackReason).toBe('deterministic_repair');
  expect(value.validationReport.geometryHealthy).toBe(true);
  expect(value.regulatoryStatus).not.toBe('VIOLATION');
  expect(value.areaAssessment.rows).toHaveLength(24);
  const treads = value.udcprReport.rulesChecked.filter((r: { id: string }) => r.id.endsWith('.tread'));
  expect(treads.length).toBeGreaterThan(0);
  for (const r of treads) expect(r.actual).toBeGreaterThanOrEqual(250);
  expect(previewRejection(config, value.building, value.validationReport.isValid)).toBeNull();
}, 180000);
