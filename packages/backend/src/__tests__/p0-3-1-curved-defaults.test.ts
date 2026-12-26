import { describe, expect, it } from 'vitest';
import type { Building } from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes';

function makeCfg(
  dining: boolean | undefined,
  orient: 'opposite_mirror' | 'clockwise_rotation',
  balc: 'straight' | 'curved_arc',
) {
  const cfg: Record<string, unknown> = {
    projectName: `P0.3.1 ${String(dining)} ${orient} ${balc}`,
    buildingShape: 'rectangular',
    jurisdiction: 'generic_maharashtra',
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: ['north'],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    verticalStackType: 'BASEMENT_STILT_PLUS_N',
    parkingMode: 'STILT_ONLY',
    numTypicalFloors: 8,
    flatsPerFloor: 4,
    floorToFloorHeightMm: 3150,
    stiltHeightMm: 3150,
    basementHeightMm: 3300,
    areaMode: 'specified_unit_areas',
    areaContractVersion: 1,
    structuralLayoutMode: 'DEFERRED',
    includeStudyRoom: false,
    balconyGeometry: balc,
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: orient,
    units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
      unitIndex: i + 1,
      areaId: `flat_0${i + 1}`,
      bhkType: i < 2 ? '2BHK' : '3BHK',
      hasUtilityBalcony: true,
      targetCarpetSqFt,
      priority: 'mandatory',
    })),
  };
  if (dining !== undefined) cfg.includeSeparateDining = dining;
  return cfg;
}

describe('P0.3.1 curved balcony and includeSeparateDining default contract (8F)', () => {
  for (const dining of [undefined, false, true] as const) {
    for (const orient of ['opposite_mirror', 'clockwise_rotation'] as const) {
      for (const balc of ['straight', 'curved_arc'] as const) {
        it(`dining=${dining === undefined ? 'omitted' : dining} orient=${orient} balc=${balc}`, async () => {
          const r = await handleProjectGeneration(
            { config: makeCfg(dining, orient, balc), seed: 1 },
            { gemini: null },
          );
          if (dining === true) {
            // An 850 sq ft 2BHK cannot fit a separate 2,900 mm dining hall plus 16 m² living
            // room under current exact room minimums; must reject honestly with 422 rather than
            // silently dropping the requested dining room.
            expect(r.status).toBe(422);
            expect((r.json as { error?: { code?: string } }).error?.code).toBe('AREA_REQUIREMENTS_UNMET');
            return;
          }
          expect(r.status).toBe(200);
          const b = (r.json as { building: Building }).building;
          expect(b.metadata.areaAssessment?.outcome).toBe('EXACT');
          const rows = b.metadata.areaAssessment?.rows ?? [];
          expect(rows).toHaveLength(32);
          expect(rows.every((row) => row.status === 'EXACT')).toBe(true);
          if (balc === 'curved_arc') {
            const typ = b.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
            expect(typ.rooms.filter((rm) => (rm.balconyCurve?.arcBulgeMm ?? 0) > 0).length).toBeGreaterThan(0);
          }
          // Verify dining contract: false => combined living/dining (no Dining rooms);
          // true => all 4 flats have Dining; omitted => 3BHKs (2 flats) have separate Dining.
          const typ = b.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
          const diningRooms = typ.rooms.filter((rm) => rm.type === 'dining');
          if (dining === false) expect(diningRooms).toHaveLength(0);
          else if (dining === true) expect(diningRooms).toHaveLength(4);
          else expect(diningRooms).toHaveLength(2);
        }, 45000);
      }
    }
  }
});
