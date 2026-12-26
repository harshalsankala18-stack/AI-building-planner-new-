import { describe, expect, it } from 'vitest';
import { capacityPatch, estimateCapacity } from '../services/floor-capacity';
import { studioStoreActions, type WizardState } from '../stores/useStudioStore';

const site = {
  plotWidthM: 48, plotDepthM: 54, frontSetbackM: 3, rearSetbackM: 2, sideSetbackM: 2,
  floorsCount: 4, roadFacing: 'North', hasStiltParking: true, areaMode: 'specified_unit_areas',
  flatsPerFloor: 4, bhkCounts: { '1BHK': 0, '2BHK': 2, '3BHK': 2, '4BHK': 0 },
  bhkCarpetAreas: { '1BHK': 550, '2BHK': 850, '3BHK': 1250, '4BHK': 1800 },
} as WizardState;

describe('per-floor capacity', () => {
  it('retains the requested mix and subtracts a courtyard', () => {
    const closed = estimateCapacity(site,'rectangular','mix');
    const open = estimateCapacity(site,'o_shape_donut','mix');
    expect(closed.estimate).toMatchObject({count:4,carpet:4200,court:0});
    expect(open.estimate?.court).toBeGreaterThan(0);
    expect(open.estimate!.floorArea + open.estimate!.court).toBeLessThanOrEqual(closed.envelope + 0.01);
    expect(open.checks).toEqual([4]);
  });
  it('limits the estimate to six and only queues supported counts', () => {
    const small = estimateCapacity(site,'rectangular','2BHK');
    expect(small.estimate?.count).toBe(6);
    expect(small.checks).toEqual([4,3,2,1]);
    const lot = {...site,plotWidthM:26,plotDepthM:32};
    expect(estimateCapacity(lot,'rectangular','2BHK').estimate!.count)
      .toBeGreaterThan(estimateCapacity(lot,'rectangular','4BHK').estimate?.count ?? 0);
  });
  it('uses saved individual targets and never changes the live wizard during preview', () => {
    const w = {...site, targetsByFlat:{'2BHK-1':{targetCarpetSqFt:875}}};
    expect(estimateCapacity(w,'rectangular','mix').estimate?.carpet).toBe(4225);
    const before = studioStoreActions.getProjectSetupWizardData();
    const patch = capacityPatch(w,'o_shape_donut','2BHK',4);
    const data = studioStoreActions.getProjectSetupWizardData(patch);
    expect(data.bhkMix).toEqual([{unitType:'2BHK',carpetAreaSqFt:850,count:4}]);
    expect(data.buildingShape).toBe('o_shape_donut');
    expect(studioStoreActions.getProjectSetupWizardData()).toEqual(before);
    expect({...w,...patch}.targetsByFlat).toBe(w.targetsByFlat);
  });
  it('respects coverage and loading and blocks a missing envelope or an incomplete mix', () => {
    const custom = {...site, areaMode:'custom_rera' as const,customAreaConfig:{
      loadingFactorPct:30,targetCarpetAreaSqft:1000,maxGroundCoveragePct:10,permissibleFsi:2,
    }};
    const result = estimateCapacity(custom,'rectangular','mix');
    expect(result.loading).toBe(30);
    expect(result.estimate).toBeUndefined();
    expect(result.footprint?.floorArea).toBeCloseTo(result.site/10);
    expect(estimateCapacity({...site, plotWidthM:3},'rectangular','mix').checks).toEqual([]);
    expect(estimateCapacity({...site, flatsPerFloor:3},'rectangular','mix').checks).toEqual([]);
  });
});
