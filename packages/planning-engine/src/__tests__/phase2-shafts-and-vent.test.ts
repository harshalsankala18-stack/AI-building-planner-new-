import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  WindowType,
  type Building,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { evaluateVerticalOpeningContinuity, evaluateVerticalContinuityGate } from '@ai-floor-planner/geometry-engine';
import { scoreArchitecturalPlan } from '@ai-floor-planner/constraint-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';
import { evaluateArchitecturalComplianceScore } from '../compliance/architectural-compliance-score';

function makeCfg(
  bhkTypes: Array<'2BHK' | '3BHK' | '4BHK'>,
  plotWidthMm = 40000,
  plotDepthMm = 50000,
  numTypicalFloors = 3,
): MultiSheetApartmentConfig {
  return {
    projectId: `p2_probe_${bhkTypes.join('_')}`,
    projectName: `Probe ${bhkTypes.join('+')}`,
    structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
    plotWidthMm,
    plotDepthMm,
    roadWidthMm: 12000,
    roadAccessSides: [Direction.North],
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'pune_pmc',
    verticalStackType: 'STILT_PLUS_N',
    numTypicalFloors,
    floorToFloorHeightMm: 3000,
    stiltHeightMm: 3000,
    flatsPerFloor: bhkTypes.length as 1 | 2 | 3 | 4 | 5 | 6,
    units: bhkTypes.map((bhkType, idx) => ({
      unitIndex: idx + 1,
      bhkType,
      hasUtilityBalcony: true,
    })),
    siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    parkingMode: 'STILT_AND_SURFACE',
    visitorParkingPercent: 10,
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    aiPrompt: 'Design a multi-storey residential apartment with stilt parking and terrace.',
  };
}

function makeTinyFixedBuilding(b: Building): Building {
  return {
    ...b,
    floors: b.floors.map((fl) => ({
      ...fl,
      windows: fl.windows.map((w) => ({
        ...w,
        width: 1,
        height: 1,
        type: WindowType.Fixed,
        fixedOnly: true,
      })),
      doors: fl.doors.map((d) =>
        d.type === 'sliding' || /balcony_sliding|french_double/.test(d.category ?? '')
          ? { ...d, type: 'single' as typeof d.type, category: 'solid_flush' }
          : d,
      ),
    })),
  };
}

function makeNoUpperWindowsBuilding(b: Building): Building {
  return {
    ...b,
    floors: b.floors.map((fl) =>
      fl.level >= 2
        ? {
            ...fl,
            windows: [],
            doors: fl.doors.map((d) =>
              d.type === 'sliding' || /balcony_sliding|french_double/.test(d.category ?? '')
                ? { ...d, type: 'single' as typeof d.type, category: 'solid_flush' }
                : d,
            ),
          }
        : fl,
    ),
  };
}

describe('Phase 2 — Upstream Shaft Openings & Operable Ventilation Sensitivity', () => {
  it('generates zero obstructed or missing shaft crossings across 2BHK, 3BHK, 4BHK, and mixed multi-storey apartments', () => {
    const cases: Array<[string, MultiSheetApartmentConfig]> = [
      ['40x50-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 40000, 50000, 6)],
      ['30x40-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 30000, 40000, 2)],
      ['30x50-2BHK', makeCfg(['2BHK', '2BHK', '2BHK', '2BHK'], 30000, 50000, 3)],
      ['44x36-4BHK', makeCfg(['4BHK', '4BHK', '4BHK', '4BHK'], 44000, 36000, 3)],
      ['34x40-4BHK', makeCfg(['4BHK', '4BHK', '4BHK', '4BHK'], 34000, 40000, 2)],
    ];

    for (const [label, cfg] of cases) {
      const res = solveMultiSheetApartmentProject(cfg);
      const b = res.building;
      const cont = evaluateVerticalOpeningContinuity(b);
      const gate = evaluateVerticalContinuityGate(b);
      console.log(`[${label}] status=${cont.status} total=${cont.checkedCrossingCount} obs=${cont.obstructedCount} miss=${cont.missingOpeningCount}`);
      expect(cont.obstructedCount, `${label} obstructed shafts`).toBe(0);
      expect(cont.missingOpeningCount, `${label} missing openings`).toBe(0);
      expect(cont.status).toBe('VERIFIED_CLEAR');
      expect(gate.overallStatus).toBe('PASSED');
    }
  });

  it('penalizes 1mm x 1mm Fixed glazing and stripped upper-floor windows in both architectural quality and compliance scores', () => {
    const res = solveMultiSheetApartmentProject(makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 40000, 50000, 3));
    const base = res.building;
    const tinyFixed = makeTinyFixedBuilding(base);
    const noUpper = makeNoUpperWindowsBuilding(base);

    const qBase = scoreArchitecturalPlan(base);
    const qTiny = scoreArchitecturalPlan(tinyFixed);
    const qNoUpper = scoreArchitecturalPlan(noUpper);

    const vBase = qBase.pillars.find((p) => p.id === 'ventilation_ducts')!.score;
    const vTiny = qTiny.pillars.find((p) => p.id === 'ventilation_ducts')!.score;
    const vNoUpper = qNoUpper.pillars.find((p) => p.id === 'ventilation_ducts')!.score;

    const cBase = evaluateArchitecturalComplianceScore(base);
    const cTiny = evaluateArchitecturalComplianceScore(tinyFixed);
    const cNoUpper = evaluateArchitecturalComplianceScore(noUpper);

    console.log('Vent sensitivity:', {
      qBase: qBase.totalScore, vBase,
      qTiny: qTiny.totalScore, vTiny,
      qNoUpper: qNoUpper.totalScore, vNoUpper,
      cBase: cBase.score, cTiny: cTiny.score, cNoUpper: cNoUpper.score,
    });

    expect(vTiny).toBeLessThan(vBase - 10);
    expect(qTiny.totalScore).toBeLessThan(qBase.totalScore - 10);
    expect(vNoUpper).toBeLessThan(vBase - 5);
    expect(qNoUpper.totalScore).toBeLessThan(qBase.totalScore - 5);
    expect(cTiny.passed).toBe(false);
    expect(cTiny.score).toBeLessThan(cBase.score);
    expect(cNoUpper.passed).toBe(false);
    expect(cNoUpper.score).toBeLessThan(cBase.score);
  });
});
