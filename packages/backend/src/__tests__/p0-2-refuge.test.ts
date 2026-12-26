import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  type Building,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '@ai-floor-planner/planning-engine';
import { extractTruthfulProjectStatus } from '../services/project-status.js';
import { LocalProjectRepository } from '../persistence/project-repository.js';
import { handleProjectGeneration } from '../api/generation-routes.js';

function exact8FConfig(balconyGeometry: 'straight' | 'curved_arc') {
  return {
    projectName: `P0.2 8F ${balconyGeometry}`,
    buildingShape: 'rectangular' as const,
    jurisdiction: 'generic_maharashtra',
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: ['north'],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT' as const,
    verticalStackType: 'BASEMENT_STILT_PLUS_N' as const,
    parkingMode: 'STILT_ONLY' as const,
    numTypicalFloors: 8,
    flatsPerFloor: 4,
    floorToFloorHeightMm: 3150,
    stiltHeightMm: 3150,
    basementHeightMm: 3300,
    areaMode: 'specified_unit_areas' as const,
    areaContractVersion: 1,
    structuralLayoutMode: 'DEFERRED' as const,
    includeSeparateDining: false,
    includeStudyRoom: false,
    balconyGeometry,
    interFlatOtsMode: 'compact_ots' as const,
    flatOrientationMode: 'opposite_mirror' as const,
    units: [850, 850, 1250, 1250].map((targetCarpetSqFt, i) => ({
      unitIndex: i + 1,
      areaId: `flat_0${i + 1}`,
      bhkType: (i < 2 ? '2BHK' : '3BHK') as '2BHK' | '3BHK',
      hasUtilityBalcony: true,
      targetCarpetSqFt,
      priority: 'mandatory' as const,
    })),
  };
}

describe('P0.2 dedicated common fire refuge', () => {
  it('1 & 2. 8F straight and curved controls provide dedicated common refuge >= 15 m² with zero private balcony theft and 32/32 exact flats', async () => {
    for (const geo of ['straight', 'curved_arc'] as const) {
      const res = await handleProjectGeneration({ config: exact8FConfig(geo), seed: 1 }, { gemini: null });
      expect(res.status).toBe(200);
      const b = (res.json as { building: Building }).building;
      expect(b.metadata.areaAssessment?.outcome).toBe('EXACT');
      expect(b.metadata.areaAssessment?.rows.filter((r) => r.status === 'EXACT').length).toBe(32);

      const refuge = b.floors.find((f) => f.id === 'floor_refuge_07')!;
      expect(refuge).toBeDefined();
      const refugeRoom = refuge.rooms.find((r) => r.tags?.includes('refuge:terrace'))!;
      expect(refugeRoom).toBeDefined();
      expect(refugeRoom.unitId).toBeUndefined();
      expect(refugeRoom.tags).toContain('common:refuge');
      expect(refugeRoom.tags).not.toContain('refuge:requires_dedicated_common_access');
      expect(refugeRoom.area / 1e6).toBeGreaterThanOrEqual(15);

      // Direct common-circulation door (NOT through a private flat)
      const commonIds = new Set(refuge.rooms.filter((r) => !r.unitId && ['corridor', 'foyer', 'staircase'].includes(String(r.type))).map((r) => r.id));
      const accessDoor = refuge.doors.find((d) => d.connectsRooms.includes(refugeRoom.id));
      expect(accessDoor).toBeDefined();
      expect(accessDoor!.connectsRooms.some((id) => commonIds.has(id))).toBe(true);

      // Zero stale typical-floor wall/door refs
      expect(refuge.walls.filter((w) => w.id.startsWith('floor_typical_'))).toHaveLength(0);
      expect(refuge.doors.filter((d) => d.wallId.startsWith('floor_typical_'))).toHaveLength(0);

      // All 4 private flats retain their living balcony & utility balcony intact
      expect(refuge.rooms.filter((r) => r.unitId && r.type === RoomType.Balcony)).toHaveLength(4);
      expect(refuge.rooms.filter((r) => r.unitId && r.type === RoomType.Utility)).toHaveLength(4);

      const st = extractTruthfulProjectStatus(b);
      expect(st.assessments.fireSafetyAndRefuge.status).not.toBe('FAIL');
    }
  }, 60000);

  it('3. B+S+12 high-rise control yields dedicated common refuge >= 15 m²', () => {
    const config: MultiSheetApartmentConfig = {
      plotWidthMm: 36000,
      plotDepthMm: 42000,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.North],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'BASEMENT_STILT_PLUS_N',
      numTypicalFloors: 12,
      flatsPerFloor: 4,
      units: [1, 2, 3, 4].map((unitIndex) => ({ unitIndex, bhkType: '4BHK', hasUtilityBalcony: true })),
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    };
    const result = solveMultiSheetApartmentProject(config);
    const refugeSheet = result.sheets.find((s) => s.sheetType === 'REFUGE_FLOOR_PLAN')!;
    const refugeRoom = refugeSheet.floor!.rooms.find((r) => r.tags.includes('refuge:terrace'))!;
    expect(refugeRoom).toBeDefined();
    expect(refugeRoom.unitId).toBeUndefined();
    expect(refugeRoom.area / 1e6).toBeGreaterThanOrEqual(15);
  });

  it('4-9. catches inaccessible, private-balcony, undersized, blocked-door, and stale-wall refuge defects', async () => {
    const res = await handleProjectGeneration({ config: exact8FConfig('straight'), seed: 1 }, { gemini: null });
    const b = (res.json as { building: Building }).building;
    const refuge = b.floors.find((f) => f.id === 'floor_refuge_07')!;
    const rRoom = refuge.rooms.find((r) => r.tags?.includes('refuge:terrace'))!;
    const withRefuge = (patch: Partial<typeof refuge>): Building => ({
      ...b,
      floors: b.floors.map((f) => (f.id === refuge.id ? { ...f, ...patch } : f)),
    });

    // 4 & 7. Inaccessible / missing door
    const noDoor = withRefuge({ doors: refuge.doors.filter((d) => !d.connectsRooms.includes(rRoom.id)) });
    expect(extractTruthfulProjectStatus(noDoor).assessments.fireSafetyAndRefuge.status).toBe('FAIL');

    // 5. Private balcony tagged as refuge
    const priv = withRefuge({
      rooms: refuge.rooms.map((r) => (r.id === rRoom.id ? { ...r, unitId: 'flat_01' } : r)),
    });
    expect(extractTruthfulProjectStatus(priv).assessments.fireSafetyAndRefuge.status).toBe('FAIL');

    // 6. Insufficient refuge area
    const small = withRefuge({
      rooms: refuge.rooms.map((r) => (r.id === rRoom.id ? { ...r, area: 12_000_000 } : r)),
    });
    expect(extractTruthfulProjectStatus(small).assessments.fireSafetyAndRefuge.status).toBe('FAIL');

    // 9. Stale typical-floor wall reference
    const stale = withRefuge({
      walls: refuge.walls.map((w, i) => (i === 0 ? { ...w, id: 'floor_typical_01::stale_wall' } : w)),
    });
    expect(extractTruthfulProjectStatus(stale).assessments.fireSafetyAndRefuge.status).toBe('FAIL');

    // 10. Save & reload refuge revision preserves dedicated common refuge
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plancraft-p0-2-'));
    try {
      const repo = new LocalProjectRepository(tmpDir);
      await repo.commitProjectRevision('p0-2-save', { building: b, expectedBaseRevision: 0, source: 'manual_save' });
      const reloaded = await repo.getProjectSnapshot('p0-2-save');
      const r2 = reloaded!.building.floors.find((f) => f.id === 'floor_refuge_07')!.rooms.find((r) => r.tags?.includes('refuge:terrace'))!;
      expect(r2.unitId).toBeUndefined();
      expect(r2.area / 1e6).toBeGreaterThanOrEqual(15);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 60000);
});
