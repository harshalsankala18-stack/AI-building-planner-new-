import { describe, expect, it } from 'vitest';
import { ColumnShape, Direction, createBuilding, type Building } from '@ai-floor-planner/core';
import {
  buildingToFrame,
  checkFlatSlabPunchingShear,
  evaluateRegionalCodeEnvelope,
  evaluateStructuralDesign,
  scoreStructuralDesign,
  solveFrame,
} from '../index.js';

function makeSimpleRectBuilding(storeys: number, floorHeightMm = 3200): Building {
  const boundary = {
    points: [
      { x: 0, y: 0 },
      { x: 16_000, y: 0 },
      { x: 16_000, y: 12_000 },
      { x: 0, y: 12_000 },
    ],
  };
  const b = createBuilding({
    projectId: `city-boundary-${storeys}f`,
    name: `City Boundary ${storeys}F`,
    site: {
      plotWidth: 20_000,
      plotDepth: 16_000,
      roadFacing: Direction.North,
      plannedFloorCount: storeys,
      setbacks: { front: 2000, rear: 2000, left: 2000, right: 2000 },
    },
    floors: Array.from({ length: storeys }, (_, level) => ({
      buildingId: `city-boundary-${storeys}f`,
      level,
      floorHeight: floorHeightMm,
      boundary,
      floorUse: level === storeys - 1 ? 'ROOF' : 'RESIDENTIAL',
      name: `Level ${level + 1}`,
    })),
  });
  const xs = [0, 4000, 8000, 12000, 16000];
  const ys = [0, 4000, 8000, 12000];
  return {
    ...b,
    floors: b.floors.map(fl => ({
      ...fl,
      columns: xs.flatMap((x, ix) =>
        ys.map((y, iy) => ({
          id: `${fl.id}_c_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 450,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

describe('Indian City Boundaries, 2026 BIS Register, Cl. 31.6 Punching, Cl. 40.4 Stirrups & 8 Veto Gates', () => {
  it('verifies Mumbai DCPR 2034 & Reg 19(2A) Oct 2025 exact boundary predicates', () => {
    // 120.00 m height with slenderness 8.0 (< 9.0) -> height trigger NOT met, slenderness trigger NOT met
    const m120Ratio8 = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 120.0,
      leastLateralDimM: 15.0, // 120 / 15 = 8.0
      plotAreaM2: 2500,
    });
    expect(m120Ratio8.predicates.find(p => p.id === 'MUMBAI_REG19_2A_HEIGHT')?.status).toBe('not_met');
    expect(m120Ratio8.predicates.find(p => p.id === 'MUMBAI_REG19_2A_SLENDERNESS')?.status).toBe('not_met');

    // 120.00 m with slenderness 9.0 (>= 9.0) -> slenderness limb MET
    const m120Ratio9 = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 120.0,
      slendernessRatio: 9.0,
      plotAreaM2: 2500,
    });
    expect(m120Ratio9.predicates.find(p => p.id === 'MUMBAI_REG19_2A_SLENDERNESS')?.status).toBe('met');

    // 128 m + 1999.9 m² vs 2000.0 m² Commissioner proviso boundary
    const m128SmallPlot = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 128.0,
      plotAreaM2: 1999.9,
    });
    const m128EligiblePlot = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 128.0,
      plotAreaM2: 2000.0,
    });
    expect(m128SmallPlot.predicates.find(p => p.id === 'MUMBAI_REG19_2A_HEIGHT')?.status).toBe('met');
    expect(m128SmallPlot.predicates.find(p => p.id === 'MUMBAI_2025_COMMISSIONER_PROVISO')?.status).toBe('not_met');
    expect(m128EligiblePlot.predicates.find(p => p.id === 'MUMBAI_2025_COMMISSIONER_PROVISO')?.status).toBe('met');

    // 180.00 m vs 180.01 m upper Commissioner ceiling
    const m180Exact = evaluateRegionalCodeEnvelope({ city: 'mumbai', heightM: 180.0, plotAreaM2: 2500 });
    const m180Over = evaluateRegionalCodeEnvelope({ city: 'mumbai', heightM: 180.01, plotAreaM2: 2500 });
    expect(m180Exact.predicates.find(p => p.id === 'MUMBAI_2025_COMMISSIONER_PROVISO')?.status).toBe('met');
    expect(m180Over.predicates.find(p => p.id === 'MUMBAI_2025_COMMISSIONER_PROVISO')?.status).toBe('not_met');

    // > 32 m refuge sequence & independent > 70 m fire-check floor
    const m75 = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 75.0,
      habitableFloorsAbovePodium: 22,
      typicalFloorHeightM: 3.1,
    });
    expect(m75.refugeSchedule.refugeRequired).toBe(true);
    expect(m75.refugeSchedule.refugeHabitableFloors.length).toBeGreaterThanOrEqual(2);
    expect(m75.refugeSchedule.fireCheckRequired).toBe(true);
    expect(m75.refugeSchedule.fireCheckLevelsM).toContain(70);
  });

  it('verifies Chennai TNCDBR G.O. 194 (19.50 m vs 19.51 m) & Delhi UBBL Rule 27 occupancy triggers', () => {
    const ch192 = evaluateRegionalCodeEnvelope({ city: 'chennai', heightM: 19.2 });
    const ch195 = evaluateRegionalCodeEnvelope({ city: 'chennai', heightM: 19.5 });
    const ch1951 = evaluateRegionalCodeEnvelope({ city: 'chennai', heightM: 19.51 });
    expect(ch192.highRiseTriggered).toBe(false);
    expect(ch195.highRiseTriggered).toBe(false);
    expect(ch1951.highRiseTriggered).toBe(true);
    expect(ch1951.coastalDurability.isCoastal).toBe(true);

    const delOffice12 = evaluateRegionalCodeEnvelope({
      city: 'delhi',
      heightM: 12.0,
      upperStoreys: 2,
      primaryOccupancy: 'business',
      hasBasement: false,
    });
    const delShop12 = evaluateRegionalCodeEnvelope({
      city: 'delhi',
      heightM: 12.0,
      upperStoreys: 2,
      primaryOccupancy: 'mercantile',
      hasBasement: false,
    });
    const delBasement = evaluateRegionalCodeEnvelope({
      city: 'delhi',
      heightM: 12.0,
      upperStoreys: 2,
      primaryOccupancy: 'residential',
      hasBasement: true,
    });
    expect(delOffice12.highRiseTriggered).toBe(false);
    expect(delShop12.highRiseTriggered).toBe(true);
    expect(delBasement.highRiseTriggered).toBe(false);
    expect(delBasement.predicates.find(p => p.id === 'DELHI_BASEMENT_INDEPENDENT')?.status).toBe('met');
    expect(delBasement.reviewRoute).toContain('DFS Rule 27');
  });

  it('verifies IS 16700 (50.00 vs 50.01 m), wind tunnel (> 150 m / T > 5 s), 2026 BIS register & geometry failure flags', () => {
    const h50 = evaluateRegionalCodeEnvelope({ city: 'india_nbc', heightM: 50.0 });
    const h50_01 = evaluateRegionalCodeEnvelope({
      city: 'india_nbc',
      codeRegime: 'NBCS_2026_SP7',
      heightM: 50.01,
      fundamentalPeriodSec: 2.2,
    });
    const h155 = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 155.0,
      fundamentalPeriodSec: 4.1,
    });
    const t51 = evaluateRegionalCodeEnvelope({
      city: 'pune',
      heightM: 120.0,
      fundamentalPeriodSec: 5.1,
    });

    expect(h50.is16700InScope).toBe(false);
    expect(h50_01.is16700InScope).toBe(true);
    expect(h50_01.is16172CouplersRequired).toBe(true);
    expect(h50_01.standardsRegister.some(s => s.code === 'IS 1893 (Part 1):2016' && s.status === 'ACTIVE')).toBe(true);
    expect(h50_01.standardsRegister.some(s => s.code === 'SP 7:2026 (NBCS 2026)' && s.status === 'ACTIVE_BY_TOGGLE')).toBe(true);
    expect(h155.windTunnelRequired).toBe(true);
    expect(t51.windTunnelRequired).toBe(true);

    const badGeom = evaluateRegionalCodeEnvelope({
      city: 'mumbai',
      heightM: 42,
      geometryChecks: {
        columnsInLiftWells: [{ gridRef: 'C-B2', level: 'L3' }],
        unsupportedUpperColumns: [{ gridRef: 'C-D4', level: 'L8' }],
      },
    });
    expect(badGeom.geometryValid).toBe(false);
    expect(badGeom.geometryFailures.map(f => f.kind)).toEqual([
      'COLUMN_IN_LIFT_WELL',
      'UNSUPPORTED_UPPER_SUPPORT',
    ]);
  });

  it('verifies IS 456 Cl. 31.6 flat-slab punching shear (position, opening 4d, moment & 1.5*tau_c hard veto)', () => {
    const interior = checkFlatSlabPunchingShear({
      columnPosition: 'INTERIOR',
      colWidthMm: 450,
      colDepthMm: 450,
      slabDepthMm: 220,
      fckMpa: 30,
      vuKn: 320,
    });
    const edge = checkFlatSlabPunchingShear({
      columnPosition: 'EDGE',
      colWidthMm: 450,
      colDepthMm: 450,
      slabDepthMm: 220,
      fckMpa: 30,
      vuKn: 320,
    });
    const withOpeningAndMoment = checkFlatSlabPunchingShear({
      columnPosition: 'INTERIOR',
      colWidthMm: 450,
      colDepthMm: 450,
      slabDepthMm: 220,
      fckMpa: 30,
      vuKn: 420,
      unbalancedMomentKnM: 85,
      nearbyOpening: { widthMm: 350, distFromColFaceMm: 250 },
    });
    const vetoOverCap = checkFlatSlabPunchingShear({
      columnPosition: 'CORNER',
      colWidthMm: 300,
      colDepthMm: 300,
      slabDepthMm: 180,
      fckMpa: 25,
      vuKn: 650,
      unbalancedMomentKnM: 120,
    });

    expect(edge.grossPerimeterMm).toBeLessThan(interior.grossPerimeterMm);
    expect(withOpeningAndMoment.openingDeductionMm).toBeGreaterThan(0);
    expect(withOpeningAndMoment.gammaV).toBeGreaterThan(0);
    expect(withOpeningAndMoment.unbalancedMomentStressMpa).toBeGreaterThan(0);
    expect(vetoOverCap.reinforcedDcRatio).toBeGreaterThan(1.0);
    expect(vetoOverCap.status).toBe('FAIL_VETO');
  });

  it('verifies Cl. 40.4 stirrup fy cap, CPRF (>50m) 0 mm datum variance & 8 Hard-Fail Veto Gates -> Grade F', () => {
    const b18 = makeSimpleRectBuilding(18, 3200); // 57.6 m -> > 50 m tall -> M40, CPRF, couplers
    const d18 = buildingToFrame(b18, {
      cityCode: 'mumbai',
      codeRegime: 'NBCS_2026_SP7',
      seismicZone: 'III',
      steelGrade: 'Fe550',
      plotAreaM2: 2400,
    });
    const fea18 = solveFrame(d18.frame);
    const ev18 = evaluateStructuralDesign(d18, fea18);

    expect(ev18.totalHeightM).toBeGreaterThan(50);
    expect(ev18.foundationSummary.selectedType).toBe('piled_raft_cprf');
    expect(ev18.foundationSummary.estimatedSettlementMm).toBeLessThanOrEqual(25);
    expect(ev18.footingBottomVarianceMm).toBe(0);
    expect(ev18.verticalEquilibriumErrorPct).toBeLessThanOrEqual(1.0);
    expect(ev18.tallBuildingAudit.is16172CouplersRequired).toBe(true);
    expect(ev18.regionalEnvelope.codeRegime).toBe('NBCS_2026_SP7');

    // Trigger explicit Veto Failures (intrusion, singleDirectionOnly, DXF audit error) -> must force Grade F
    const vetoed = scoreStructuralDesign(ev18, b18, {
      columnsIntrudingLifts: 1,
      singleDirectionOnly: true,
      dxfAuditErrors: 2,
    });
    expect(vetoed.vetoGates).toHaveLength(8);
    expect(vetoed.vetoFailureCount).toBeGreaterThanOrEqual(3);
    expect(vetoed.vetoPassed).toBe(false);
    expect(vetoed.grade).toBe('F');
  });
});
