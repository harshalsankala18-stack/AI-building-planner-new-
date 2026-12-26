// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { areaInputIssue } from '../services/flat-areas';
import type { WizardState } from '../stores/useStudioStore';

const wizard = {
  plotWidthM:30.48,plotDepthM:30.48,frontSetbackM:3.048,rearSetbackM:3.048,sideSetbackM:3.048,
  areaMode:'specified_unit_areas',flatsPerFloor:2,floorsCount:4,
  bhkCounts:{'1BHK':0,'2BHK':2,'3BHK':0,'4BHK':0}, bhkCarpetAreas:{'2BHK':850},
  targetsByFlat:{
    '2BHK-1':{targetBuiltUpSqFt:1000,targetSuperBuiltUpSqFt:1250},
    '2BHK-2':{targetBuiltUpSqFt:1000,targetSuperBuiltUpSqFt:1400},
  },
} as unknown as WizardState;

it('names both apartments when loading conflicts and clears when corrected', () => {
  expect(areaInputIssue(wizard)).toContain('2BHK-1 and 2BHK-2');
  expect(areaInputIssue({...wizard,targetsByFlat:{...wizard.targetsByFlat,'2BHK-2':{
    targetBuiltUpSqFt:1200,targetSuperBuiltUpSqFt:1500}}})).toBeUndefined();
  expect(areaInputIssue({...wizard,areaMode:'auto_built_up'})).toBeUndefined();
});

it('checks the per-floor setback capacity for common targets too', () => {
  const common = {...wizard,areaMode:'custom_rera' as const,customAreaConfig:{targetCarpetAreaSqft:3400,loadingFactorPct:28}};
  expect(areaInputIssue(common)).toContain('6,400');
  expect(areaInputIssue({...common,plotDepthM:54})).toBeUndefined();
});

it('identifies invalid individual values by flat and field', () => {
  const issue = areaInputIssue({...wizard,targetsByFlat:{'2BHK-1':{targetBuiltUpSqFt:500}}});
  expect(issue).toContain('2BHK-1.targetBuiltUpSqFt');
});

it('explains unrepresentable mandatory targets before solving and leaves the request intact', () => {
  const exact = { ...wizard, targetsByFlat: { '2BHK-1': { targetCarpetSqFt: 932 } } };
  expect(areaInputIssue(exact)).toMatch(/2BHK-1.*932.*925 or 950/);
  expect(exact.targetsByFlat['2BHK-1'].targetCarpetSqFt).toBe(932);
  expect(areaInputIssue({ ...exact, sizingStrategy: 'optimized_range', sizingTolerancePct: 5 })).toBeUndefined();
  expect(areaInputIssue({ ...exact, targetsByFlat: {} })).toBeUndefined();
  expect(areaInputIssue({ ...exact, areaMode: 'auto_built_up' })).toBeUndefined();
});
