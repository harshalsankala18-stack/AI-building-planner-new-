import { describe, expect, it } from 'vitest';
import {
  BUILDING_ARCHETYPES,
  STAIRCASE_STYLES,
  createBuilding,
  createRoom,
  Direction,
  RoomType,
  StairType,
  type Building,
  type ColumnSectionType,
} from '@ai-floor-planner/core';
import {
  COLUMN_SECTION_CATALOG,
  buildingToFrame,
  computeBiaxialPMCurveAndRatio,
  computeColumnSectionProperties,
  evaluateStructuralDesign,
  optimizeBuildingForFloorCount,
  solveFrame,
} from './index.js';

function createZ3TowerBuilding(floors = 5): Building {
  const span = 4500;
  const maxX = span * 3;
  const maxY = span * 2;
  const xs = [0, span, span * 2, span * 3];
  const ys = [0, span, span * 2];

  return createBuilding({
    projectId: 'stage-z3-pe-test',
    name: 'Stage Z3 PE Structural Tower',
    site: { plotWidth: maxX + 4000, plotDepth: maxY + 4000, roadFacing: Direction.North },
    floors: Array.from({ length: floors }, (_, level) => ({
      buildingId: 'stage-z3-pe-test',
      level,
      floorHeight: level === 0 ? 3400 : 3100,
      name: level === 0 ? 'Stilt Parking' : level === floors - 1 ? 'Terrace' : `Typical ${level}`,
      floorUse: level === 0 ? 'STILT_PARKING' : level === floors - 1 ? 'ROOF' : 'RESIDENTIAL',
      boundary: {
        points: [
          { x: 0, y: 0 },
          { x: maxX, y: 0 },
          { x: maxX, y: maxY },
          { x: 0, y: maxY },
        ],
      },
      rooms: [
        createRoom({
          floorId: `floor-${level}`,
          name: level === 0 ? 'Stilt Bay' : `Living ${level}`,
          type: level === 0 ? RoomType.Parking : RoomType.Living,
          x: 0,
          y: 0,
          width: maxX,
          height: maxY,
        }),
      ],
      walls: [],
      doors: [],
      windows: [],
      stairs:
        level < floors - 1
          ? [
              {
                id: `stair-${level}`,
                floorId: `floor-${level}`,
                type: StairType.UShaped,
                boundary: {
                  points: [
                    { x: 5000, y: 2000 },
                    { x: 8000, y: 2000 },
                    { x: 8000, y: 6000 },
                    { x: 5000, y: 6000 },
                  ],
                },
                x: 5000,
                y: 2000,
                width: 3000,
                length: 4000,
                direction: Direction.North,
                riserCount: 20,
                treadDepth: 280,
                landingWidth: 1500,
                connectsFloors: [level, level + 1],
              },
            ]
          : [],
      columns: xs.flatMap((x, xi) =>
        ys.map((y, yi) => ({
          id: `col-${level}-${xi}-${yi}`,
          floorId: `floor-${level}`,
          position: { x, y },
          width: 450,
          depth: 450,
          shape: 'RECTANGLE' as const,
          rotation: 0,
          isStructural: true,
          gridReference: `${String.fromCharCode(65 + xi)}${yi + 1}`,
        })),
      ),
      beams: [],
      slabs: [],
    })),
  });
}

describe('Stage Z3: PE-Grade Structural Engine (6 Column Types, Audits, Geotech & Floor Optimizer)', () => {
  it('computes section properties & Bresler P-M-M interaction curves for all 6 column types', () => {
    const types: ColumnSectionType[] = [
      'rectangular_rcc',
      'square_rcc',
      'circular_spiral_rcc',
      'l_t_flush_rcc',
      'composite_src',
      'composite_cfst',
    ];
    expect(COLUMN_SECTION_CATALOG).toHaveLength(6);

    for (const type of types) {
      const props = computeColumnSectionProperties(type, 450, 600, 35);
      expect(props.agMm2).toBeGreaterThan(100_000);
      expect(props.ixxMm4).toBeGreaterThan(0);

      const pm = computeBiaxialPMCurveAndRatio({
        sectionType: type,
        puKn: 1450,
        muxKnM: 85,
        muyKnM: 60,
        widthMm: 450,
        depthMm: 600,
        ascMm2: Math.round(props.agMm2 * 0.022),
        fckMpa: 35,
        fyMpa: 500,
        coverMm: 40,
        designCode: 'IS_456',
      });
      expect(pm.pmCurve.length).toBeGreaterThanOrEqual(8);
      expect(pm.puzKn).toBeGreaterThan(1500);
      expect(pm.dcRatio).toBeGreaterThan(0);
      expect(pm.dcRatio).toBeLessThan(1.2);
    }

    const sqProps = computeColumnSectionProperties('square_rcc', 450, 450, 35);
    const cfstProps = computeColumnSectionProperties('composite_cfst', 450, 450, 35);
    expect(cfstProps.axialEnhancementFactor).toBeGreaterThan(sqProps.axialEnhancementFactor);
    expect(cfstProps.steelCoreAreaMm2).toBeGreaterThan(0);
  });

  it('produces IS 13920 SCWB ductile audit, IS 1893 soft-storey audit & stability audit across evaluations', () => {
    const building = createZ3TowerBuilding(6);
    const derived = buildingToFrame(building, {
      columnType: 'circular_spiral_rcc',
      concreteGrade: 'M35',
      seismicZone: 'IV',
    });
    const evalRes = evaluateStructuralDesign(derived, solveFrame(derived.frame));

    expect(evalRes.columns.length).toBeGreaterThan(0);
    expect(evalRes.columns[0]!.pmCurve.length).toBeGreaterThan(6);
    expect(evalRes.columns[0]!.columnType).toBe('circular_spiral_rcc');
    expect(evalRes.ductileAudit.minScwbRatio).toBeGreaterThan(0);
    expect(evalRes.softStoreyAudit).toBeDefined();
    expect(evalRes.stabilityAudit.governingLateralCase).toMatch(/seismic|wind/i);
    expect(evalRes.stabilityAudit.pDeltaThetaMax).toBeGreaterThanOrEqual(0);
  });

  it('selects escalating SBC geotechnical foundation (Isolated -> Combined/Mat -> Bored Pile Cap)', () => {
    const building = createZ3TowerBuilding(5);

    const dGood = buildingToFrame(building, { sbcKnM2: 350, foundationPreference: 'auto' });
    const lowLoadGoodSbc = evaluateStructuralDesign(dGood, solveFrame(dGood.frame));
    expect(['isolated_pad', 'combined_strap', 'mat_raft']).toContain(lowLoadGoodSbc.foundationSummary.selectedType);

    const dPile = buildingToFrame(building, {
      sbcKnM2: 110,
      foundationPreference: 'bored_pile_cap',
      waterTableDepthM: 1.5,
    });
    const forcedPile = evaluateStructuralDesign(dPile, solveFrame(dPile.frame));
    expect(forcedPile.foundationSummary.selectedType).toBe('bored_pile_cap');
    expect(forcedPile.foundationSummary.totalPileCount).toBeGreaterThan(0);
    expect(forcedPile.foundationSummary.pileLengthM).toBeGreaterThanOrEqual(10);
  });

  it('optimizes building seamlessly from 4F to 18F and 30F with NBC Refuge Floors (>24m), lift scaling & drift <= 0.004', async () => {
    const base = createZ3TowerBuilding(4);

    const res18 = await optimizeBuildingForFloorCount(base, {
      targetFloorCount: 18,
      archetypeId: 'residential_apartment',
      seismicZone: 'IV',
      sbcKnM2: 200,
    });
    expect(res18.targetFloorCount).toBe(18);
    expect(res18.totalHeightM).toBeGreaterThan(50);
    expect(res18.insertedRefugeFloors.length).toBeGreaterThanOrEqual(2);
    expect(res18.liftCountRecommended).toBeGreaterThanOrEqual(3);
    expect(res18.recommendedFramingSystem).not.toBe('smrf');
    expect(res18.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.004);

    const res30 = await optimizeBuildingForFloorCount(base, {
      targetFloorCount: 30,
      archetypeId: 'commercial_it_park',
      seismicZone: 'IV',
      sbcKnM2: 180,
    });
    expect(res30.targetFloorCount).toBe(30);
    expect(res30.totalHeightM).toBeGreaterThan(95);
    expect(res30.insertedRefugeFloors.length).toBeGreaterThanOrEqual(3);
    expect(['composite_src', 'composite_cfst']).toContain(res30.recommendedColumnType);
    expect(['mat_raft', 'bored_pile_cap']).toContain(res30.recommendedFoundation);
    expect(res30.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.004);
  });

  it('supports all 8 building archetypes & all 7 staircase styles end-to-end in engineering calculations', () => {
    expect(BUILDING_ARCHETYPES).toHaveLength(8);
    expect(STAIRCASE_STYLES).toHaveLength(7);

    const base = createZ3TowerBuilding(4);
    for (const arch of BUILDING_ARCHETYPES) {
      const derived = buildingToFrame(base, {
        archetypeId: arch.id,
        liveLoadKnM2: arch.liveLoadKnM2,
        columnType: arch.defaultColumnType,
        framingSystem: arch.recommendedFraming,
      });
      const evalRes = evaluateStructuralDesign(derived, solveFrame(derived.frame));
      expect(evalRes.columns.length).toBeGreaterThan(0);
    }

    for (const stair of STAIRCASE_STYLES) {
      const derived = buildingToFrame(base, { staircaseStyleId: stair.id });
      const evalRes = evaluateStructuralDesign(derived, solveFrame(derived.frame));
      expect(evalRes.staircaseDesign?.staircaseStyleId).toBe(stair.id);
      expect(evalRes.staircaseDesign?.mainSteel.length).toBeGreaterThan(4);
    }
  });
});
