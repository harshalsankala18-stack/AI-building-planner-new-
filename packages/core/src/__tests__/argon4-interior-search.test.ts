import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  readIntent,
  intentProblem,
  layoutStrategies,
  accessDecision,
  changed,
  qualifyLayouts,
  selectPlans,
  type MultiSheetApartmentConfig,
  type Dwelling,
} from '../index';
const source: MultiSheetApartmentConfig = JSON.parse(
  readFileSync(new URL('../../../../docs/architecture/arc-v1.json', import.meta.url), 'utf8').replace(
    /^\uFEFF/,
    '',
  ),
).config;
const brief: MultiSheetApartmentConfig = {
  ...source,
  buildingShape: 'rectangular',
  crescentVersion: undefined,
};
const units = (a: string, b: string): Dwelling[] =>
  ['2', '2', '3', '3'].map((bhk) => ({
    role: 'typical',
    bhk,
    entry: 'living',
    adjacency: bhk === '2' ? a : b,
    zoning: 'wet',
  }));
describe('V2 dwelling search', () => {
  it('marks unsupported text for review and fails conflicting required clauses', () => {
    const text =
      'All kitchens must be enclosed and connect directly to a utility. Open kitchens. Prefer morning light. Painted timber.';
    expect(readIntent(text).map((x) => x.key)).toEqual(['enclosed', 'utility', 'open', 'sun', 'unknown']);
    expect(intentProblem({ ...brief, aiPrompt: text })).toMatch(/either/);
    expect(intentProblem({ ...brief, aiPrompt: 'Keep Curved / Arc' })).toMatch(/conflicts/);
    expect(intentProblem({ ...brief, aiPrompt: 'Prefer morning light.' })).toBeUndefined();
  });
  it('keeps prohibitions, mandatory clauses and preferences separate', () => {
    const parsed = readIntent('No open kitchens, prefer morning sun. Kitchens must not be closed.');
    expect(parsed.map((row) => [row.key, row.hard])).toEqual([
      ['enclosed', true],
      ['sun', false],
      ['open', true],
    ]);
    expect(intentProblem({ ...brief, aiPrompt: 'No open kitchens. Open kitchens.' })).toMatch(/either/);
  });
  it('checks both English and numeric dwelling counts', () => {
    const aiPrompt = 'Four flats per floor, two 2 BHK and two 3 BHK.';
    const units = ['2BHK', '2BHK', '3BHK', '3BHK'].map((bhkType, i) => ({
      ...brief.units![0]!,
      bhkType: bhkType as '2BHK' | '3BHK',
      unitIndex: i + 1,
    }));
    expect(intentProblem({ ...brief, units, aiPrompt })).toBeUndefined();
    expect(intentProblem({ ...brief, units, aiPrompt: '5 flats per floor' })).toMatch(/flats per floor/);
    expect(intentProblem({ ...brief, units, aiPrompt: 'Three 3 BHK' })).toMatch(/3BHK count/);
  });
  it('does not confuse core differences or permutations with interior variation', () => {
    const a = units('private', 'dining'),
      b = units('split', 'dining');
    expect(changed(a, [...a].reverse())).toBe(0);
    expect(changed(a, b)).toBe(2);
    expect(qualifyLayouts(a, [a], 'curved_arc', 100)).toBe(false);
    expect(qualifyLayouts(b, [a], 'rectangular', 84)).toBe(false);
    expect(qualifyLayouts(b, [a], 'rectangular', 85)).toBe(true);
  });
  it('selects a mutually compatible set and records all pair distances', () => {
    const pool = ['00', '01', '10', '11', '00'].map(([a, b], i) => ({
      units: units(a!, b!),
      family: 'rectangular',
      briefId: 'scope',
      validated: true,
      id: String(i),
      checks: { fit: true },
      quality: 0.96,
      metrics: {},
    }));
    const result = selectPlans({
      brief: { family: 'rectangular', id: 'scope', program: pool[0]!.units, must: ['fit'] },
      pool,
      minQuality: 0.85,
    });
    expect(result.selected).toHaveLength(4);
    expect(result.pairs).toHaveLength(6);
    expect(result.pairs.every((p) => p.changed >= 2)).toBe(true);
  });
  it('pairs the first four Arc interior decisions with distinct arrival layouts', () => {
    const plans = layoutStrategies({
      ...brief,
      buildingShape: 'curved_arc',
      crescentVersion: 1,
      generationSeed: 1,
    })
      .slice(0, 4)
      .map((x) => x.proposal);
    expect(plans.map((x) => x.seed)).toEqual([1, 2, 3, 4]);
    expect(new Set(plans.map((x) => x.core)).size).toBe(4);
    expect(new Set(plans.map((x) => JSON.stringify(accessDecision(x)))).size).toBe(4);
  });
  it('schedules supported access decisions only on auto and never repeats semantic keys', () => {
    const pool = layoutStrategies(brief);
    expect(new Set(pool.map((p) => p.key)).size).toBe(pool.length);
    expect(new Set(pool.map((p) => JSON.stringify(accessDecision(p.proposal)))).size).toBe(4);
    expect(
      layoutStrategies({ ...brief, areaMode: 'specified_unit_areas' }).every(
        (x) => !accessDecision(x.proposal).split && !accessDecision(x.proposal).livingKitchen,
      ),
    ).toBe(true);
  });
});
