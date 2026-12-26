import { afterEach, describe, expect, it, vi } from 'vitest';
import { GeminiProvider, planSpaceStrategy } from '@ai-floor-planner/ai-orchestration';
import {
  DEFAULT_GEMINI_MODEL, DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES, Direction, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { auditWingPlan } from '@ai-floor-planner/planning-engine';
import { handleProjectGeneration } from '../api/generation-routes.js';

vi.mock('@ai-floor-planner/planning-engine', async (importOriginal) => {
  const original = await importOriginal<typeof import('@ai-floor-planner/planning-engine')>();
  return { ...original, auditWingPlan: vi.fn(original.auditWingPlan) };
});

const config: MultiSheetApartmentConfig = {
  projectId: 'design-intent-test', projectName: 'Design intent test', buildingShape: 'rectangular',
  plotWidthMm: 40000, plotDepthMm: 50000, roadWidthMm: 12000, roadAccessSides: [Direction.North],
  setbacksMm: { front: 4500, rear: 3000, left: 3000, right: 3000 },
  lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', jurisdiction: 'generic_maharashtra',
  verticalStackType: 'G_PLUS_N', numTypicalFloors: 1, flatsPerFloor: 2,
  units: [1, 2].map(unitIndex => ({ unitIndex, bhkType: '2BHK', hasUtilityBalcony: true })),
  floorToFloorHeightMm: 3150, stiltHeightMm: 3150, parkingMode: 'STILT_AND_SURFACE',
  siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES,
  terraceAmenities: DEFAULT_TERRACE_AMENITIES,
};

function respondingProvider() {
  const provider = new GeminiProvider({ apiKey: 'test-only', model: DEFAULT_GEMINI_MODEL });
  vi.spyOn(provider, 'complete').mockResolvedValue({
    content: '', model: DEFAULT_GEMINI_MODEL, latencyMs: 1,
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    parsed: {
      wingLayoutStrategy: { depthM: 12, lengthM: 15, courtClearanceM: 3, flatsPerWing: [2] },
      unitRoomBudgets: [{ living: 25, masterBedroom: 16, bedroom: 13, kitchen: 10, utility: 4, bathroom: 4, balcony: 6 }],
      ventilationAndOrientationPlan: { livingAspect: 'dual_aspect', ots: 'compact_ots', balcony: 'straight' },
      designNotes: 'Use two exterior aspects.',
    },
  });
  return provider;
}

afterEach(() => vi.restoreAllMocks());

describe('apartment generation design intent and accepted candidate provenance', () => {
  it.each([[50_000, 200], [150_000, 504]])('checks elapsed solve time after %i ms of synchronous work', async (elapsed, status) => {
    const { auditWingPlan: original, isUDCPRReportCurrent } =
      await vi.importActual<typeof import('@ai-floor-planner/planning-engine')>('@ai-floor-planner/planning-engine');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.mocked(auditWingPlan).mockImplementationOnce((...args) => {
        vi.setSystemTime(Date.now() + elapsed);
        return original(...args);
      });
      const result = await handleProjectGeneration({ config }, { gemini: null });
      expect(result.status).toBe(status);
      if (status === 504) {
        expect(result.json).toMatchObject({ error: { code: 'GENERATION_TIMEOUT' } });
        expect(result.json).not.toHaveProperty('building');
      } else {
        expect(result.json).toMatchObject({ telemetry: { timings: { totalMs: elapsed, finalAssessmentMs: 0 } } });
        const { building, udcprReport } = result.json as {
          building: Parameters<typeof isUDCPRReportCurrent>[1];
          udcprReport: Parameters<typeof isUDCPRReportCurrent>[0];
        };
        expect(isUDCPRReportCurrent(udcprReport, building)).toBe(true);
      }
    } finally { vi.useRealTimers(); }
  }, 30_000);

  it('includes the bounded original design brief alongside the structured program', async () => {
    const provider = respondingProvider();
    const brief = 'Keep the western bedrooms shaded. ' + 'x'.repeat(12000);
    await planSpaceStrategy(provider, { ...config, aiPrompt: brief });
    const request = vi.mocked(provider.complete).mock.calls[0]![0];
    expect(JSON.parse(request.userPrompt)).toMatchObject({ designBrief: brief.slice(0, 12000), flatsPerFloor: 2 });
  });

  it('reports the accepted no-blueprint repair while preserving the successful provider attempt', async () => {
    const provider = respondingProvider();
    const { auditWingPlan: actualAudit } = await vi.importActual<typeof import('@ai-floor-planner/planning-engine')>('@ai-floor-planner/planning-engine');
    vi.mocked(auditWingPlan).mockImplementationOnce((...args) => ({
      ...actualAudit(...args), blocking: ['Exercise deterministic repair'],
    }));
    const result = await handleProjectGeneration({ config }, { gemini: provider });
    expect(result.status).toBe(200);
    expect(result.json).toMatchObject({
      aiGuided: false, aiFallbackReason: 'deterministic_repair',
      telemetry: { geminiInvoked: true },
      building: { metadata: {
        generationBrief: { source: 'DETERMINISTIC' },
        spaceStrategy: { aiGuided: false, aiFallbackReason: 'deterministic_repair', repairPasses: 1 },
      } },
    });
    expect(result.json).not.toHaveProperty('building.metadata.spaceStrategy.blueprint.wingLayoutStrategy');
  });
});
