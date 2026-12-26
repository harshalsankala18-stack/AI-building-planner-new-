import { describe, expect, it, vi } from 'vitest';
import { IncomingMessage, ServerResponse } from 'node:http';
import {
  ColumnShape,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  createBuilding,
  createRoom,
  RoomType,
} from '@ai-floor-planner/core';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { buildFederatedBimModel } from '@ai-floor-planner/bim-engine';
import { countBuildingDwellingUnits, summarizeCommonServiceFloors } from '../services/project-status.js';
import { handleProjectListRoute } from '../api/project-routes.js';
import { handleProjectGeneration } from '../api/generation-routes.js';
import { checkProviderHealth } from '../server.js';
import { resolveServiceConfig } from '../env.js';
import { summarizeBuildingForList, type ProjectRepository } from '../persistence/project-repository.js';

function makeMixedApartmentBuilding(projectId = 'phase5-reconcile-apt') {
  const b = createBuilding({
    projectId,
    name: 'Phase 5 Mixed Apartment Reconciliation',
    site: { plotWidth: 40_000, plotDepth: 50_000, roadFacing: Direction.North },
    floors: [
      { buildingId: projectId, level: 0, floorHeight: 3150, name: 'STILT_PARKING_PLAN', floorUse: 'STILT_PARKING' },
      ...[1, 2, 3, 4, 5, 6].map((level) => ({
        buildingId: projectId,
        level,
        floorHeight: 3150,
        name: `FLOOR_${level}_PLAN`,
        floorUse: 'RESIDENTIAL' as const,
        apartmentUnits: ['flat_01', 'flat_02', 'flat_03', 'flat_04'].map((id) => ({
          id,
          name: id.toUpperCase(),
          bhkType: '2BHK',
          rooms: [],
          entranceDoorId: '',
        })),
      })),
      { buildingId: projectId, level: 7, floorHeight: 3000, name: 'TERRACE_PLAN', floorUse: 'ROOF' },
    ],
  });
  return {
    ...b,
    metadata: {
      ...b.metadata,
      structuralPreferences: {
        columnType: 'rectangular_rcc' as const,
        framingSystem: 'smrf' as const,
        concreteGrade: 'M40' as const,
        steelGrade: 'Fe500' as const,
      },
    },
    floors: b.floors.map((fl) => ({
      ...fl,
      apartmentUnits:
        fl.floorUse === 'RESIDENTIAL'
          ? ['flat_01', 'flat_02', 'flat_03', 'flat_04'].map((id) => ({
              id,
              name: id.toUpperCase(),
              bhkType: '2BHK' as const,
              roomIds: [],
            }))
          : undefined,
      boundary: { points: [{ x: 0, y: 0 }, { x: 24_000, y: 0 }, { x: 24_000, y: 18_000 }, { x: 0, y: 18_000 }] },
      rooms:
        fl.floorUse === 'RESIDENTIAL'
          ? [
              createRoom({ floorId: fl.id, type: RoomType.Living, name: 'Living Room', x: 0, y: 0, width: 6000, height: 5000 }),
              createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'Master Bedroom', x: 6000, y: 0, width: 5000, height: 5000 }),
              createRoom({ floorId: fl.id, type: RoomType.Kitchen, name: 'Kitchen', x: 0, y: 5000, width: 4000, height: 4000 }),
              createRoom({ floorId: fl.id, type: RoomType.Bathroom, name: 'Common Bath', x: 4000, y: 5000, width: 3000, height: 3000 }),
              createRoom({ floorId: fl.id, type: RoomType.Lift, name: 'Lift Shaft', x: 11_000, y: 6000, width: 2200, height: 2200 }),
            ]
          : [],
      columns: [0, 8000, 16_000, 24_000].flatMap((x, ix) =>
        [0, 9000, 18_000].map((y, iy) => ({
          id: `col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 400,
          depth: 400,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Phase 5 — Reconcile Units, Dwelling Counts, Concrete Grade, AI Provenance & Material/Labour BOQ', () => {
  it('counts 24 residential dwellings (excluding Stilt and Terrace) and reports 40m x 50m without mm-as-m inflation', async () => {
    const b = makeMixedApartmentBuilding();
    expect(countBuildingDwellingUnits(b)).toBe(24);
    expect(summarizeCommonServiceFloors(b)).toBe(2);

    const expectedSummary = summarizeBuildingForList(b.projectId, b, 1, 'hash-v1');
    const mockRepo = {
      async listProjects() {
        return [expectedSummary];
      },
    } as unknown as ProjectRepository;

    let statusCode = 0;
    let payload: any;
    const req = { method: 'GET', url: '/api/projects' } as IncomingMessage;
    const res = {} as ServerResponse;
    const handled = await handleProjectListRoute(
      req,
      res,
      new URL('http://127.0.0.1/api/projects'),
      async () => '',
      (_r, s, json) => {
        statusCode = s;
        payload = json;
      },
      {},
      { repository: mockRepo },
    );

    expect(handled).toBe(true);
    expect(statusCode).toBe(200);
    const card = payload.projects.find((p: any) => p.id === b.projectId);
    expect(card).toBeDefined();
    expect(card.flatCount).toBe(24);
    expect(card.commonServiceFloorCount).toBe(2);
    expect(card.plotWidthM).toBe(40);
    expect(card.plotDepthM).toBe(50);
  });

  it('records controlled AI success vs deterministic provider_error provenance separately from /api/health and redacts leaked secrets', async () => {
    const baseBody = {
      config: {
        projectId: 'phase5-prov-test',
        projectName: 'Phase 5 Provenance Test',
        buildingShape: 'rectangular' as const,
        plotWidthMm: 40_000,
        plotDepthMm: 50_000,
        roadWidthMm: 12_000,
        roadAccessSides: [Direction.North],
        setbacksMm: { front: 4500, rear: 3000, left: 3000, right: 3000 },
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT' as const,
        jurisdiction: 'generic_maharashtra' as const,
        verticalStackType: 'G_PLUS_N' as const,
        numTypicalFloors: 1,
        flatsPerFloor: 2,
        units: [1, 2].map((unitIndex) => ({ unitIndex, bhkType: '2BHK' as const, hasUtilityBalcony: true })),
        floorToFloorHeightMm: 3150,
        stiltHeightMm: 3150,
        parkingMode: 'STILT_AND_SURFACE' as const,
        siteAmenities: DEFAULT_SITE_AMENITIES,
        stiltAmenities: DEFAULT_STILT_AMENITIES,
        terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      },
      seed: 17,
    };

    const successProvider = new GeminiProvider({ apiKey: 'test-only', model: DEFAULT_GEMINI_MODEL });
    vi.spyOn(successProvider, 'complete').mockResolvedValue({
      content: '{}',
      parsed: {
        wingLayoutStrategy: { depthM: 12, lengthM: 15, courtClearanceM: 3, flatsPerWing: [2] },
        unitRoomBudgets: [{ living: 25, masterBedroom: 16, bedroom: 13, kitchen: 10, utility: 4, bathroom: 4, balcony: 6 }],
        ventilationAndOrientationPlan: { livingAspect: 'dual_aspect', ots: 'compact_ots', balcony: 'straight' },
        designNotes: 'Use two exterior aspects.',
      },
      usage: { promptTokens: 40, completionTokens: 20, totalTokens: 60 },
      model: DEFAULT_GEMINI_MODEL,
      latencyMs: 55,
    });

    const okRes = await handleProjectGeneration(baseBody, { gemini: successProvider });
    expect(okRes.status).toBe(200);
    const okMeta = (okRes.json as any).building.metadata;
    expect(okMeta.generationProvenance.outcome).toBe('ai_guided');
    expect(okMeta.generationProvenance.fallbackReason).toBeUndefined();

    const failingProvider = new GeminiProvider({ apiKey: 'test-only', model: DEFAULT_GEMINI_MODEL });
    vi.spyOn(failingProvider, 'complete').mockRejectedValue(
      new Error('Upstream provider error with leaked key AIzaSyDummySecret1234567890123456789'),
    );

    const logSpy = vi.spyOn(console, 'log');
    const warnSpy = vi.spyOn(console, 'warn');
    const failRes = await handleProjectGeneration(baseBody, { gemini: failingProvider });
    expect(failRes.status).toBe(200);
    const failMeta = (failRes.json as any).building.metadata;
    expect(failMeta.generationProvenance.outcome).toBe('deterministic_fallback');
    expect(failMeta.generationProvenance.fallbackReason).toBe('provider_error');
    expect(failMeta.generationProvenance.fallbackDetail).toContain('[REDACTED_GEMINI_KEY]');
    expect(JSON.stringify(failMeta)).not.toContain('AIzaSyDummySecret');
    expect(logSpy.mock.calls.flat().join(' ')).not.toContain('AIzaSyDummySecret');
    expect(warnSpy.mock.calls.flat().join(' ')).not.toContain('AIzaSyDummySecret');
    logSpy.mockRestore();
    warnSpy.mockRestore();

    const health = await checkProviderHealth(resolveServiceConfig({ BRIEF_INTERPRETER: 'local-stub' }), {
      gemini: failingProvider,
      briefInterpreterKind: 'local-stub',
    });
    expect(health.briefInterpreter).toMatchObject({ reachable: true, model: 'local-stub' });
    expect(health.gemini).toMatchObject({ reachable: false, status: 'NOT_CONFIGURED' });
    expect(failMeta.generationProvenance.outcome).toBe('deterministic_fallback');
  });

  it('synchronizes M40 structural grade to BIM/Carbon/5D BOQ, splits Material vs Labour cleanly, and flags incomplete rates & failed gates', async () => {
    const b = makeMixedApartmentBuilding('phase5-m40-boq');
    // Build only 3 floors for fast FEA execution in unit test
    const trimmed = { ...b, floors: b.floors.slice(0, 3) };

    const bim = await buildFederatedBimModel({
      building: trimmed,
      rerouteClashes: true,
      useIfcOpenShell: false,
    });

    expect(bim.structuralSyncInfo.concreteGrade).toBe('M40');
    expect(bim.boq5d.structuralConcreteGrade).toBe('M40');
    expect(bim.embodiedCarbon?.breakdown[0]?.category).toContain('M40');
    expect(bim.boq5d.totalMaterialCost).toBeGreaterThan(0);
    expect(bim.boq5d.totalLabourCost).toBeGreaterThan(0);
    expect(bim.boq5d.totalMaterialCost! + bim.boq5d.totalLabourCost!).toBeCloseTo(bim.boq5d.totalProjectCost, 1);
    expect(bim.boq5d.rateLocality).toContain('India');
    expect(bim.boq5d.rateEffectiveDate).toBe('2026-10-01');
    expect(bim.boq5d.rateCompletenessStatus).toBe('REFERENCE_SCHEDULE');

    // Negative control: missing/invalid explicit labour rate with strictRates=true flags INCOMPLETE_MISSING_RATES without inventing a labour rate
    const incomplete = await buildFederatedBimModel({
      building: trimmed,
      rerouteClashes: false,
      useIfcOpenShell: false,
      boqRateInput: {
        strictRates: true,
        itemRatesInr: {
          'STR-01': { materialRateInr: 7100, labourRateInr: null },
        },
      },
    });
    expect(incomplete.boq5d.rateCompletenessStatus).toBe('INCOMPLETE_MISSING_RATES');
    expect(incomplete.boq5d.missingRateFields).toContain('STR-01.labourRateInr (m3)');
    const str01 = incomplete.boq5d.items.find((i) => i.itemCode === 'STR-01')!;
    expect(str01.labourRate).toBe(0);
    expect(incomplete.boq5d.preliminaryOnlyReason).toMatch(/Preliminary estimate only/i);
  }, 20000);
});
