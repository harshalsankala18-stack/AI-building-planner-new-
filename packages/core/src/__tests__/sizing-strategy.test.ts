import { describe, expect, it } from 'vitest';
import {
  MM2_PER_SQ_FT,
  computeUnitAllowedRange,
  evaluateOptimizedSizing,
  rankUtilizationRecommendations,
} from '../index';

describe('Controlled Sizing Strategy & Space Utilization (Batch 01.7)', () => {
  it('computes exact ±5% ranges for 850 and 1250 sq ft apartments', () => {
    const r850 = computeUnitAllowedRange({ areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 5 });
    expect(r850.minSqFt).toBeCloseTo(807.5, 6);
    expect(r850.maxSqFt).toBeCloseTo(892.5, 6);

    const r1250 = computeUnitAllowedRange({ areaId: 'flat_03', bhkType: '3BHK', preferredCarpetSqFt: 1250, tolerancePct: 5 });
    expect(r1250.minSqFt).toBeCloseTo(1187.5, 6);
    expect(r1250.maxSqFt).toBeCloseTo(1312.5, 6);
  });

  it('rejects matching average when an individual apartment is outside its permitted range', () => {
    const specs = [
      { areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 5 },
      { areaId: 'flat_02', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 5 },
    ];
    // Average is exact 850 sq ft, yet flat_01 is below 807.5 and flat_02 is above 892.5!
    const evalRes = evaluateOptimizedSizing(
      [
        { floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 800 * MM2_PER_SQ_FT },
        { floorId: 'f1', level: 1, unitId: 'flat_02', areaId: 'flat_02', measuredCarpetMm2: 900 * MM2_PER_SQ_FT },
      ],
      specs,
    );
    expect(evalRes.averageCarpetSqFt).toBeCloseTo(850, 6);
    expect(evalRes.averageWithinRange).toBe(true);
    expect(evalRes.passed).toBe(false);
    expect(evalRes.violations.map((v) => v.reason)).toEqual(['BELOW_MIN', 'ABOVE_MAX']);
  });

  it('accepts exact lower and upper boundaries and rejects out-of-range tolerances', () => {
    const specs = [{ areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 5 }];
    expect(
      evaluateOptimizedSizing(
        [{ floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 807.5 * MM2_PER_SQ_FT }],
        specs,
      ).passed,
    ).toBe(true);
    expect(
      evaluateOptimizedSizing(
        [{ floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 892.5 * MM2_PER_SQ_FT }],
        specs,
      ).passed,
    ).toBe(true);
    expect(() =>
      computeUnitAllowedRange({ areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: -1 }),
    ).toThrow();
    expect(() =>
      computeUnitAllowedRange({ areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, customMinSqFt: 900, customMaxSqFt: 850 }),
    ).toThrow();
    expect(() =>
      computeUnitAllowedRange({ areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, customMinSqFt: 800 }),
    ).toThrow();
  });

  it('uses exact rational AreaFraction arithmetic so 1250 sq ft passes at 0% tolerance without float drift', () => {
    const specs = [
      { areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 0 },
      { areaId: 'flat_03', bhkType: '3BHK', preferredCarpetSqFt: 1250, tolerancePct: 0 },
    ];
    // 1250 * 92903.04 === 116128800 exactly (IEEE-754 float produces 116128799.99999999)
    const evalRes = evaluateOptimizedSizing(
      [
        { floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 78_967_584 },
        { floorId: 'f1', level: 1, unitId: 'flat_03', areaId: 'flat_03', measuredCarpetMm2: 116_128_800 },
      ],
      specs,
    );
    expect(evalRes.passed).toBe(true);
    expect(evalRes.violations).toEqual([]);
    // Even 1 mm² short must fail at 0% tolerance.
    const shortRes = evaluateOptimizedSizing(
      [
        { floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 78_967_584 },
        { floorId: 'f1', level: 1, unitId: 'flat_03', areaId: 'flat_03', measuredCarpetMm2: 116_128_799 },
      ],
      specs,
    );
    expect(shortRes.passed).toBe(false);
    expect(shortRes.violations[0]?.reason).toBe('BELOW_MIN');
  });

  it('rejects duplicate areaIds in evaluateOptimizedSizing', () => {
    expect(() =>
      evaluateOptimizedSizing(
        [{ floorId: 'f1', level: 1, unitId: 'flat_01', areaId: 'flat_01', measuredCarpetMm2: 78_967_584 }],
        [
          { areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 0 },
          { areaId: 'flat_01', bhkType: '2BHK', preferredCarpetSqFt: 850, tolerancePct: 0 },
        ],
      ),
    ).toThrow(/Duplicate sizing areaId/);
  });

  it('ranks verified valid candidates above higher-density invalid candidates', () => {
    const ranked = rankUtilizationRecommendations([
      {
        id: '5-flat-bad', label: '5 flats', buildingShape: 'rectangular', flatsPerFloor: 5, totalResidentialUnits: 20,
        bhkMix: ['2BHK', '2BHK', '2BHK', '3BHK', '3BHK'], totalCarpetSqFt: 5100, totalBuiltUpSqFt: 6200,
        totalSuperBuiltUpSqFt: 7400, loadingPct: 45, carpetEfficiencyPct: 68.9, ledgerMeasured: true, ventilationStatus: 'FAIL',
        serviceContinuityOk: false, parkingEvidenceStatus: 'SHORTFALL', geometryIssueCount: 3, sizingPassed: false,
        changedFromRequested: ['flatsPerFloor: 4 -> 5'], requiresApproval: true, explanation: 'Blocked',
      },
      {
        id: '4-flat-good', label: '4 flats', buildingShape: 'rectangular', flatsPerFloor: 4, totalResidentialUnits: 16,
        bhkMix: ['2BHK', '2BHK', '3BHK', '3BHK'], totalCarpetSqFt: 4200, totalBuiltUpSqFt: 5243,
        totalSuperBuiltUpSqFt: 6350, loadingPct: 51.2, carpetEfficiencyPct: 66.1, ledgerMeasured: true, ventilationStatus: 'PASS',
        serviceContinuityOk: true, parkingEvidenceStatus: 'VERIFIED', geometryIssueCount: 0, sizingPassed: true,
        changedFromRequested: [], requiresApproval: false, explanation: 'Four exact apartments fit.',
      },
    ]);
    expect(ranked[0]!.id).toBe('4-flat-good');
    expect(ranked[1]!.requiresApproval).toBe(true);
  });
});
