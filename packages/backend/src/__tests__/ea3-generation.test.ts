import { expect, it } from 'vitest';
import type { Building, UDCPRComplianceReport } from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes';

const unit = { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true, targetCarpetSqFt: 850 };
const input = {
  buildingShape: 'rectangular', plotWidthMm: 48000, plotDepthMm: 54000, roadWidthMm: 12000,
  roadAccessSides: ['north'], lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  jurisdiction: 'generic_maharashtra', verticalStackType: 'STILT_PLUS_N', numTypicalFloors: 4,
  parkingMode: 'STILT_ONLY', areaMode: 'specified_unit_areas', areaContractVersion: 1, flatsPerFloor: 1,
  units: [unit], setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
  interFlatOtsMode: 'compact_ots', flatOrientationMode: 'opposite_mirror', balconyGeometry: 'straight',
};
const generate = (patch: object = {}) =>
  handleProjectGeneration({ config: { ...input, ...patch }, seed: 1 }, { gemini: null });

it('reconciles the final dwelling, area schedule and parking report on all four levels', async () => {
  const result = await generate({ finishedGroundElevationMm: -460, plinthFloorLevel: 0 });
  expect(result.status).toBe(200);
  const { building, udcprReport } = result.json as { building: Building; udcprReport: UDCPRComplianceReport };
  const a = building.metadata.areaAssessment!;
  expect(building.metadata.heightAudit).toMatchObject({ plinthHeightMm: 460, errors: [] });
  expect(a.status).toBe('EXACT');
  expect(a.rows).toHaveLength(4);
  expect(building.metadata.reraAreaStatement!.flats.map(f => f.reraCarpetSqft)).toEqual([850, 850, 850, 850]);
  for (const row of a.rows) {
    const parking = udcprReport.rulesChecked.find(r => r.id === 'parking.carpet.' + row.floorId)!;
    expect(JSON.parse(String(parking.actual))).toMatchObject([{
      areaMm2: 78967584, usableAreaMm2: row.breakdown!.usableInteriorMm2,
      internalWallAreaMm2: row.breakdown!.internalPartitionsMm2, supported: true,
    }]);
  }
  expect(udcprReport.status).toBe('NOT_VERIFIED');
});

it.each([{ targetCarpetSqFt: 851 }, { targetBuiltUpSqFt: 1010, targetSuperBuiltUpSqFt: 1250 }])(
  'blocks unmet mandatory targets %j', async changes => {
    const result = await generate({ units: [{ ...unit, ...changes }] });
    expect(result.status).toBe(422);
    expect(result.json).toMatchObject({ error: { code: 'AREA_REQUIREMENTS_UNMET' } });
    expect(result.json).not.toHaveProperty('building');
  },
);

it('keeps a known parking violation out of the successful plan response', async () => {
  const result = await generate({ verticalStackType: 'G_PLUS_N', numTypicalFloors: 2 });
  expect(result.status).toBe(422);
  expect(result.json).toMatchObject({ error: { code: 'PLAN_QUALITY_ERROR' }, regulatoryStatus: 'VIOLATION' });
  expect(result.json).not.toHaveProperty('building');
});
