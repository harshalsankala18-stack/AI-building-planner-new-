import { describe, expect, it } from 'vitest';
import { areaRequirements, AreaInputError, type UnitAreaInput } from '../area-requirements';
import { AreaFraction, signedAreaDifference, SQUARE_FOOT } from '../area-arithmetic';
import { checkApartmentFeasibility, type AreaSite } from '../area-feasibility';

const site: AreaSite = { plotWidthMm: 30480, plotDepthMm: 30480, lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  setbacksMm: { front: 3048, left: 3048, right: 3048, rear: 3048 } }; // 80 ft × 80 ft
const pair = (carpet: number, built: number, gross: number) => ({
  targetCarpetSqFt: carpet, targetBuiltUpSqFt: built, targetSuperBuiltUpSqFt: gross,
});
const check = (units: UnitAreaInput[], patch?: Partial<AreaSite>) => {
  const requirements = areaRequirements({areaMode: 'specified_unit_areas', areaContractVersion: 1,
    numTypicalFloors: 4, flatsPerFloor: units.length as 1 | 2 | 3,
    units: units.map((u,i) => ({ areaId: 'U' + i, unitIndex: i+1, bhkType: '2BHK', hasUtilityBalcony: true, ...u }))})!;
  return checkApartmentFeasibility({ ...site, ...patch }, requirements);
};

describe('EA.1 exact decimal comparison', () => {
  it('does not round recurring common shares back into equality', () => {
    const ratio = AreaFraction.of(100).div(AreaFraction.of(3));
    expect(ratio.fraction()).toBe('100/3');
    expect(signedAreaDifference(ratio.mul(SQUARE_FOOT), 33.333333333333336)).toBeLessThan(0);
    expect(ratio.mul(AreaFraction.of(3)).fraction()).toBe('100');
  });
  it('supports leading fractional zeroes and exponent notation', () => {
    expect(AreaFraction.of(0.1).add(AreaFraction.of(0.2)).fraction()).toBe('3/10');
    expect(AreaFraction.of(1e-8).fraction()).toBe('1/100000000');
    expect(AreaFraction.of(1e22).fraction()).toBe('10000000000000000000000');
    expect(signedAreaDifference(91_974_009.6, 990)).toBe(0);
  });
});

describe('EA.2 necessary conditions', () => {
  it('never discards a built-up or super target through the unversioned automatic path', () => {
    for (const target of [{targetBuiltUpSqFt:1000},{targetSuperBuiltUpSqFt:1200}]) {
      expect(() => areaRequirements({areaMode:'auto_built_up',numTypicalFloors:1,flatsPerFloor:1,
        units:[{unitIndex:1,bhkType:'2BHK',hasUtilityBalcony:true,...target}]})).toThrow(AreaInputError);
    }
  });
  it('compares proportional shares as exact fractions', () => {
    expect(check([pair(850, 990, 1250), pair(1700, 1980, 2500)])).toMatchObject({
      status: 'NO_CONFLICT_FOUND', lockedSuperToBuiltRatio: '125/99',
    });
    const mismatch = check([pair(850, 990, 1250), pair(1700, 1980, 2500.000000001)]);
    expect(mismatch.conflicts[0]).toMatchObject({ code: 'AREA_LOADING_CONFLICT', areaIds: ['U0','U1'] });
  });
  it('rejects incompatible gross targets even without a second built-up value', () => {
    const result = check([pair(850, 1000, 1250), { targetCarpetSqFt: 900, targetSuperBuiltUpSqFt: 1100 }]);
    expect(result.conflicts[0]?.code).toBe('AREA_IMPLIED_BUILT_UP');
    expect(check([pair(850,1000,1250), {targetCarpetSqFt:900,targetSuperBuiltUpSqFt:1125}]).status).toBe('NO_CONFLICT_FOUND');
  });
  it('uses all implied shares and does not multiply a floor by the storey count', () => {
    const fit = check([pair(850, 1000, 1250), {targetCarpetSqFt: 4120}]);
    expect(fit.minimumNonVoidMm2).toBe(24_384 ** 2);
    expect(fit.status).toBe('NO_CONFLICT_FOUND');
    expect(check([pair(850,1000,1250), {targetCarpetSqFt: 4120.000001}]).conflicts[0]?.code).toBe('AREA_EXCEEDS_ENVELOPE');
  });
  it('uses locked super targets when no pair is specified', () => {
    expect(check([{targetCarpetSqFt:850,targetSuperBuiltUpSqFt:6500}]).conflicts[0]?.code).toBe('AREA_EXCEEDS_ENVELOPE');
    expect(check([{targetCarpetSqFt:11000}]).conflicts[0]?.code).toBe('AREA_EXCEEDS_PLOT');
  });
  it.each(['preferred','flexible'] as const)('does not turn %s into a mandatory constraint', priority => {
    expect(check([pair(900,1000,1250), {...pair(880,1000,11000),priority}]).status).toBe('NO_CONFLICT_FOUND');
  });
  it('respects full-lot mode, defaults and explicit custom setbacks', () => {
    const target = [{targetCarpetSqFt: 7200}];
    expect(check(target, {lotAllotmentMode:'FULL_LOT_100_PERCENT'}).status).toBe('NO_CONFLICT_FOUND');
    expect(check(target, {setbacksMm:undefined}).status).toBe('INFEASIBLE');
    expect(check(target,{areaMode:'custom_rera',customAreaConfig:{
      targetCarpetAreaSqft:7200, loadingFactorPct:10, setbacksMm:{left:0},
    }}).status).toBe('NO_CONFLICT_FOUND');
  });
  it('blocks collapsed, negative and non-finite envelopes', () => {
    const target = [{targetCarpetSqFt: 100}];
    expect(check(target, {plotWidthMm: 6000, plotDepthMm: 6000}).status).toBe('INFEASIBLE');
    expect(() => check(target, {plotDepthMm: NaN})).toThrow(AreaInputError);
    expect(() => check(target, {setbacksMm:{left:-1,right:0,front:0,rear:0}})).toThrow(AreaInputError);
  });
});
