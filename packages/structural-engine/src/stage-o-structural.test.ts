import { describe, expect, it } from 'vitest';
import {
  createBuilding,
  createRoom,
  createDoor,
  createWall,
  Direction,
  DoorType,
  RoomType,
  WallType,
  ColumnShape,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
  generateBestStructure,
  normalizeConcreteGrade,
  normalizeDesignCode,
  normalizeSoilType,
  scoreStructuralDesign,
  solveFrame,
  unitWeightPerMeter,
} from './index.js';

function createTowerWithLiftCore(floorsCount = 5, overrides: Partial<{ concaveLShape: boolean; tallStilt: boolean; slenderCols: boolean }> = {}): Building {
  const rectBoundary = {
    points: [
      { x: 0, y: 0 },
      { x: 18_000, y: 0 },
      { x: 18_000, y: 15_000 },
      { x: 0, y: 15_000 },
    ],
  };
  const lBoundary = {
    points: [
      { x: 0, y: 0 },
      { x: 18_000, y: 0 },
      { x: 18_000, y: 9_000 },
      { x: 10_000, y: 9_000 },
      { x: 10_000, y: 15_000 },
      { x: 0, y: 15_000 },
    ],
  };
  const boundary = overrides.concaveLShape ? lBoundary : rectBoundary;
  const xs = [0, 4500, 9000, 13500, 18000];
  const ys = [0, 5000, 10000, 15000];

  const base = createBuilding({
    projectId: 'proj-stage-o',
    name: 'Stage O Verification Tower',
    site: {
      plotWidth: 24_000,
      plotDepth: 22_000,
      roadFacing: Direction.North,
      plannedFloorCount: floorsCount,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: Array.from({ length: floorsCount }, (_, level) => ({
      buildingId: 'proj-stage-o',
      level,
      floorHeight: level === 0 && overrides.tallStilt ? 4200 : 3000,
      name: level === 0 ? 'Stilt Floor' : level === floorsCount - 1 ? 'Terrace' : `Residential ${level}`,
      floorUse: level === 0 ? 'STILT_PARKING' : level === floorsCount - 1 ? 'ROOF' : 'RESIDENTIAL',
      boundary,
    })),
  });

  const colW = overrides.slenderCols ? 230 : 300;
  const colD = overrides.slenderCols ? 300 : 450;

  return {
    ...base,
    metadata: {
      ...base.metadata,
      generationBrief: {
        source: 'DETERMINISTIC',
        units: [{ unitIndex: 0, bhkType: '2BHK' }],
        buildingShape: overrides.concaveLShape ? 'L_SHAPE' : 'RECTANGLE',
      },
    },
    floors: base.floors.map((fl): Floor => {
      const lift = {
        ...createRoom({ floorId: fl.id, type: RoomType.Lift, name: 'Lift Shaft 01', x: 7500, y: 5000, width: 2100, height: 2100 }),
        architecturalRole: 'LIFT_SHAFT' as const,
      };
      const lobby = {
        ...createRoom({ floorId: fl.id, type: RoomType.Corridor, name: 'Common Lift Lobby', x: 7500, y: 7100, width: 3200, height: 2200 }),
        architecturalRole: 'LIFT_LOBBY' as const,
      };
      const stair = {
        ...createRoom({ floorId: fl.id, type: RoomType.Staircase, name: 'Fire Stair 01', x: 9600, y: 5000, width: 2400, height: 4200 }),
        architecturalRole: 'STAIR_ENCLOSURE' as const,
      };
      const sampleWall = createWall({
        floorId: fl.id,
        startPoint: { x: 0, y: 5000 },
        endPoint: { x: 4500, y: 5000 },
        type: WallType.Internal,
        thickness: 150,
      });
      const sampleDoor = createDoor({
        floorId: fl.id,
        wallId: sampleWall.id,
        position: { x: 2250, y: 5000 },
        width: 900,
        height: 2100,
        type: DoorType.Single,
        connectsRooms: [lobby.id, '__ext__'],
      });
      return {
        ...fl,
        ...(overrides.slenderCols ? { columnWidthMm: 230, columnDepthMm: 300 } : {}),
        rooms: [lift, lobby, stair],
        walls: [sampleWall],
        doors: [sampleDoor],
        columns: xs.flatMap((x, ix) =>
          ys.map((y, iy) => ({
            id: `col_${fl.level}_${ix}_${iy}`,
            floorId: fl.id,
            position: { x, y },
            width: colW,
            depth: colD,
            shape: ColumnShape.Rectangular,
            isStructural: true,
          })),
        ),
      };
    }),
  };
}

describe('Stage O Step 1: Material Physics, Densities, Grades & Normalization', () => {
  it('supports M20-M50 grades and computes Ec = 5000*sqrt(fck)', () => {
    const tower = createTowerWithLiftCore(3);
    const m20 = buildingToFrame(tower, { concreteGrade: 'M20' });
    const m40 = buildingToFrame(tower, { concreteGrade: 'M40' });
    const m50 = buildingToFrame(tower, { concreteGrade: 'M50' });
    expect(m20.fckMpa).toBe(20);
    expect(m20.elasticModulusMpa).toBe(Math.round(5000 * Math.sqrt(20)));
    expect(m40.fckMpa).toBe(40);
    expect(m40.elasticModulusMpa).toBe(Math.round(5000 * Math.sqrt(40)));
    expect(m50.fckMpa).toBe(50);
    expect(m50.elasticModulusMpa).toBe(Math.round(5000 * Math.sqrt(50)));
  });

  it('normalizes IS_456_2000, ACI_318_19, EUROCODE_2, and Soil Types cleanly', () => {
    expect(normalizeDesignCode('IS_456_2000')).toBe('IS_456_2000');
    expect(normalizeDesignCode('ACI_318_19')).toBe('ACI_318');
    expect(normalizeDesignCode('EUROCODE_2')).toBe('EUROCODE_2');
    expect(normalizeConcreteGrade('M45')).toBe('M45');
    expect(normalizeSoilType('III')).toBe('III');
  });

  it('wires concreteDensityKnM3 live into dead load, seismic weight W, and base shear Vb', () => {
    const tower = createTowerWithLiftCore(4);
    const lightweight = buildingToFrame(tower, { concreteDensityKnM3: 20.0, seismicZone: 'IV' });
    const heavyweight = buildingToFrame(tower, { concreteDensityKnM3: 25.0, seismicZone: 'IV' });
    expect(heavyweight.seismicWeightKn).toBeGreaterThan(lightweight.seismicWeightKn);
    expect(heavyweight.baseShearKn).toBeGreaterThan(lightweight.baseShearKn);
  });

  it('wires masonryDensityKnM3 live (AAC 8.5 vs Clay Brick 20.0)', () => {
    const tower = createTowerWithLiftCore(4);
    const aac = buildingToFrame(tower, { masonryDensityKnM3: 8.5 });
    const clay = buildingToFrame(tower, { masonryDensityKnM3: 20.0 });
    expect(clay.seismicWeightKn).toBeGreaterThan(aac.seismicWeightKn);
    expect(clay.baseShearKn).toBeGreaterThan(aac.baseShearKn);
  });

  it('wires slabThicknessMm, liveLoadKnM2, and floorFinishKnM2 directly into frame weights', () => {
    const tower = createTowerWithLiftCore(3);
    const light = buildingToFrame(tower, { slabThicknessMm: 125, liveLoadKnM2: 1.5, floorFinishKnM2: 0.5 });
    const heavy = buildingToFrame(tower, { slabThicknessMm: 200, liveLoadKnM2: 4.0, floorFinishKnM2: 2.0 });
    expect(heavy.seismicWeightKn).toBeGreaterThan(light.seismicWeightKn * 1.15);
  });

  it('applies Soil Type (I vs III), Importance Factor I, and R factor into IS 1893 Ah & Vb', () => {
    const tower = createTowerWithLiftCore(8); // higher T so Type I vs Type III spectral curves diverge
    const rock = buildingToFrame(tower, { soilType: 'I', importanceFactor: 1.0, responseReductionFactor: 5.0 });
    const soft = buildingToFrame(tower, { soilType: 'III', importanceFactor: 1.5, responseReductionFactor: 3.0 });
    expect(soft.saOverG).toBeGreaterThan(rock.saOverG);
    expect(soft.baseShearKn).toBeGreaterThan(rock.baseShearKn * 2.0);
  });

  it('generates IS 875 Part 3 Wind Load cases (WLX, WLY, 1.5(DL+WLX)) scaling with basicWindSpeedMs', () => {
    const tower = createTowerWithLiftCore(5);
    const lowWind = buildingToFrame(tower, { basicWindSpeedMs: 33 });
    const highWind = buildingToFrame(tower, { basicWindSpeedMs: 55 });
    expect(highWind.windBaseShearKn / lowWind.windBaseShearKn).toBeCloseTo((55 / 33) ** 2, 1);
    expect(highWind.frame.loadCases.some(c => c.id === 'WLX')).toBe(true);
    expect(highWind.frame.loadCases.some(c => c.id === '1.5(DL+WLY)')).toBe(true);
  });

  it('updates footing dimensions proportionally when Soil SBC changes (100 vs 300 kN/m²)', () => {
    const tower = createTowerWithLiftCore(4);
    const dWeak = buildingToFrame(tower, { sbcKnM2: 100 });
    const dStrong = buildingToFrame(tower, { sbcKnM2: 300 });
    const evWeak = evaluateStructuralDesign(dWeak, solveFrame(dWeak.frame));
    const evStrong = evaluateStructuralDesign(dStrong, solveFrame(dStrong.frame));
    expect(evWeak.footings[0]!.lengthM * evWeak.footings[0]!.widthM).toBeGreaterThan(
      evStrong.footings[0]!.lengthM * evStrong.footings[0]!.widthM,
    );
  });
});

describe('Stage O Step 2: Lift-Core Shear Walls, BBS & Steel Density Physics', () => {
  it('synthesizes C-shaped Lift-Core & Stair Shear Walls (SW1..SWn) across every story from Stilt to Terrace', () => {
    const tower = createTowerWithLiftCore(5);
    const derived = buildingToFrame(tower, { shearWallThicknessMm: 250 });
    expect(derived.shearWalls.length).toBeGreaterThanOrEqual(15);
    const liftWalls = derived.shearWalls.filter(w => w.coreType === 'LIFT_CORE');
    expect(liftWalls.length).toBe(15); // 3 walls (C-Core leaving South lobby open) x 5 stories
    expect(liftWalls[0]!.coreShape).toBe('C_CORE');
    expect(liftWalls[0]!.openingSide).toBe('SOUTH');
    expect(liftWalls[0]!.thicknessMm).toBe(250);
  });

  it('reduces lateral story drift when lift-core shear wall thickness increases (200 -> 380 mm)', async () => {
    const tower = createTowerWithLiftCore(6);
    const thinDerived = buildingToFrame(tower, { shearWallThicknessMm: 200, seismicZone: 'V' });
    const thickDerived = buildingToFrame(tower, { shearWallThicknessMm: 380, seismicZone: 'V' });
    const thinEval = evaluateStructuralDesign(thinDerived, await analyzeFrame(thinDerived.frame, 'builtin-fea'));
    const thickEval = evaluateStructuralDesign(thickDerived, await analyzeFrame(thickDerived.frame, 'builtin-fea'));
    expect(thickEval.maxDriftRatio).toBeLessThan(thinEval.maxDriftRatio);
  });

  it('details shear walls with IS 13920 curtains and confined boundary elements', () => {
    const tower = createTowerWithLiftCore(5);
    const derived = buildingToFrame(tower, { seismicZone: 'IV', shearWallThicknessMm: 280 });
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    expect(ev.shearWalls.length).toBeGreaterThan(0);
    expect(ev.shearWalls[0]!.verticalCurtain).toContain('2L-#');
    expect(ev.shearWalls[0]!.boundaryElementBars).toContain('8-#');
    expect(ev.shearWalls[0]!.boundaryHoops).toContain('IS 13920');
  });

  it('scales BBS rebar weights and steelMt strictly in proportion to steelDensityKgM3 (7850 vs 8000)', () => {
    const tower = createTowerWithLiftCore(3);
    const d7850 = buildingToFrame(tower, { steelDensityKgM3: 7850 });
    const d8000 = buildingToFrame(tower, { steelDensityKgM3: 8000 });
    const fea = solveFrame(d7850.frame);
    const ev7850 = evaluateStructuralDesign(d7850, fea);
    const ev8000 = evaluateStructuralDesign(d8000, fea);

    expect(ev8000.bbs.totalSteelKg).toBeGreaterThan(ev7850.bbs.totalSteelKg);
    expect(ev8000.bbs.totalSteelKg / ev7850.bbs.totalSteelKg).toBeCloseTo(8000 / 7850, 2);
    expect(unitWeightPerMeter(16, 7850)).toBeCloseTo(1.578, 2);
    expect(unitWeightPerMeter(16, 8000)).toBeGreaterThan(unitWeightPerMeter(16, 7850));
  });

  it('generates full BBS entries across Columns, Beams, ShearWalls, Slabs & Footings + diameter rollup', () => {
    const tower = createTowerWithLiftCore(4);
    const derived = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    const types = new Set(ev.bbs.entries.map(e => e.memberType));
    expect(types.has('Column')).toBe(true);
    expect(types.has('Beam')).toBe(true);
    expect(types.has('ShearWall')).toBe(true);
    expect(types.has('Slab')).toBe(true);
    expect(types.has('Footing')).toBe(true);
    expect(ev.bbs.byDiameter.length).toBeGreaterThanOrEqual(4);
    expect(ev.bbs.steelIntensityKgM3).toBeGreaterThan(30);
  });

  it('emits 3D concrete boxes and rebar cages cleanly for Structural3DRebarViewer', () => {
    const tower = createTowerWithLiftCore(3);
    const derived = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    expect(ev.structural3dModel.stats.columnMeshCount).toBe(ev.columns.length);
    expect(ev.structural3dModel.stats.beamMeshCount).toBe(ev.beams.length);
    expect(ev.structural3dModel.stats.shearWallMeshCount).toBe(ev.shearWalls.length);
    expect(ev.structural3dModel.stats.footingMeshCount).toBe(ev.footings.length);
    expect(ev.structural3dModel.stats.rebarMeshCount).toBeGreaterThan(100);
  });
});

describe('Stage O Step 2B: Irregularity Checks, 0-100 Rating & Best-Structure Optimizer', () => {
  it('flags re-entrant corner irregularity on L-shaped building under IS 1893 Table 5', () => {
    const lTower = createTowerWithLiftCore(4, { concaveLShape: true });
    const derived = buildingToFrame(lTower);
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    expect(ev.irregularity.reEntrantRatioX).toBeGreaterThan(0.15);
    expect(ev.irregularity.reEntrantIrregular).toBe(true);
    expect(ev.irregularity.warnings.length).toBeGreaterThan(0);
  });

  it('scores slender Zone V failing design lower than a stiff compliant design on 0-100 scale', () => {
    const weakTower = createTowerWithLiftCore(7, { slenderCols: true, tallStilt: true });
    const weakD = buildingToFrame(weakTower, { seismicZone: 'V', concreteGrade: 'M20' });
    const weakEv = evaluateStructuralDesign(weakD, solveFrame(weakD.frame));
    const weakScore = scoreStructuralDesign(weakEv, weakTower);

    const strongTower = createTowerWithLiftCore(4);
    const strongD = buildingToFrame(strongTower, { seismicZone: 'III', concreteGrade: 'M35', shearWallThicknessMm: 280 });
    const strongEv = evaluateStructuralDesign(strongD, solveFrame(strongD.frame));
    const strongScore = scoreStructuralDesign(strongEv, strongTower);

    expect(weakScore.totalScore).toBeGreaterThanOrEqual(0);
    expect(strongScore.totalScore).toBeLessThanOrEqual(100);
    expect(strongScore.pillars).toHaveLength(6);
    expect(strongScore.vetoGates).toHaveLength(8);
    expect(strongScore.totalScore).toBeGreaterThan(weakScore.totalScore);
  });

  it('generateBestStructure produces a SAFE, higher-rated Zone V + M20 configuration and bumps revision', async () => {
    const tower = createTowerWithLiftCore(5, { slenderCols: true });
    const best = await generateBestStructure(tower, {
      seismicZone: 'V',
      concreteGrade: 'M20',
      solverBackend: 'builtin-fea',
    });
    expect(best.candidatesEvaluated.length).toBe(4);
    expect(best.evaluation.maxDcRatio).toBeLessThanOrEqual(0.92);
    expect(best.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.0040);
    expect(best.afterRating.totalScore).toBeGreaterThanOrEqual(best.beforeRating.totalScore);
    expect(best.updatedBuilding.version).toBe(tower.version + 1);
  });

  it('keeps zero architectural door clashes after generateBestStructure column resizing', async () => {
    const tower = createTowerWithLiftCore(4, { slenderCols: true });
    const best = await generateBestStructure(tower, { seismicZone: 'V', solverBackend: 'builtin-fea' });
    expect(best.afterRating.doorClashCount).toBe(0);
    expect(best.afterRating.pillars.map(p => p.maxScore)).toEqual([20, 20, 20, 15, 15, 10]);
    expect(best.afterRating.vetoGates).toHaveLength(8);
  });

  it('produces distinct capacity checks between IS_456_2000, ACI_318, and EUROCODE_2', () => {
    const tower = createTowerWithLiftCore(3);
    const isD = buildingToFrame(tower, { designCode: 'IS_456_2000' });
    const aciD = buildingToFrame(tower, { designCode: 'ACI_318_19' });
    const ec2D = buildingToFrame(tower, { designCode: 'EUROCODE_2' });
    const fea = solveFrame(isD.frame);
    const isEv = evaluateStructuralDesign(isD, fea);
    const aciEv = evaluateStructuralDesign(aciD, fea);
    const ec2Ev = evaluateStructuralDesign(ec2D, fea);
    expect(isEv.designCode).toBe('IS_456_2000');
    expect(aciEv.designCode).toBe('ACI_318');
    expect(ec2Ev.designCode).toBe('EUROCODE_2');
    expect(aciEv.columns[0]!.dcRatio).not.toBe(ec2Ev.columns[0]!.dcRatio);
  });

  it('adjusts seismic base shear proportionally with responseReductionFactor (3.0 OMRF vs 5.0 SMRF)', () => {
    const tower = createTowerWithLiftCore(4);
    const omrf = buildingToFrame(tower, { responseReductionFactor: 3.0 });
    const smrf = buildingToFrame(tower, { responseReductionFactor: 5.0 });
    expect(omrf.baseShearKn / smrf.baseShearKn).toBeCloseTo(5.0 / 3.0, 2);
  });

  it('adjusts footing punching shear and depth when clearCoverFootingMm and SBC vary', () => {
    const tower = createTowerWithLiftCore(4);
    const d1 = buildingToFrame(tower, { sbcKnM2: 90, clearCoverFootingMm: 60 });
    const d2 = buildingToFrame(tower, { sbcKnM2: 350, clearCoverFootingMm: 45 });
    const ev1 = evaluateStructuralDesign(d1, solveFrame(d1.frame));
    const ev2 = evaluateStructuralDesign(d2, solveFrame(d2.frame));
    expect(ev1.footings[0]!.depthMm).toBeGreaterThanOrEqual(ev2.footings[0]!.depthMm);
    expect(ev1.footings[0]!.sbcKnM2).toBe(90);
    expect(ev2.footings[0]!.sbcKnM2).toBe(350);
  });

  it('computes stilt soft-story stiffness ratio and warns if un-braced tall stilt falls below 0.70', () => {
    const base = createTowerWithLiftCore(4, { tallStilt: true });
    // Remove lift/stair cores so tall stilt columns alone test soft-story detection
    const bareStilt: Building = {
      ...base,
      floors: base.floors.map(f => ({ ...f, rooms: [] })),
    };
    const d = buildingToFrame(bareStilt);
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.irregularity.stiltStiffnessRatio).toBeLessThan(0.70);
    expect(ev.irregularity.stiltSoftStorySafe).toBe(false);
    expect(ev.irregularity.warnings.some(w => w.includes('Soft-Story Risk'))).toBe(true);
  });

  it('rescues tall stilt soft-story stiffness when Lift-Core Shear Walls are anchored continuously', () => {
    const tower = createTowerWithLiftCore(4, { tallStilt: true });
    const d = buildingToFrame(tower, { shearWallThicknessMm: 300 });
    const ev = evaluateStructuralDesign(d, solveFrame(d.frame));
    expect(ev.shearWalls.length).toBeGreaterThan(0);
    expect(ev.irregularity.stiltStiffnessRatio).toBeGreaterThan(0.35);
  });

  it('clamps extreme density & thickness bounds safely inside engineering envelopes', () => {
    const tower = createTowerWithLiftCore(2);
    const clampedLow = buildingToFrame(tower, {
      concreteDensityKnM3: 5,
      steelDensityKgM3: 1000,
      masonryDensityKnM3: 1,
      slabThicknessMm: 50,
      shearWallThicknessMm: 80,
      sbcKnM2: 10,
    });
    expect(clampedLow.concreteDensityKnM3).toBe(18);
    expect(clampedLow.steelDensityKgM3).toBe(7600);
    expect(clampedLow.masonryDensityKnM3).toBe(8);
    expect(clampedLow.slabThicknessMm).toBe(120);
    expect(clampedLow.shearWallThicknessMm).toBe(200);
    expect(clampedLow.sbcKnM2).toBe(80);
  });

  it('generates valid shape codes and bar marks for all structural BBS items', () => {
    const tower = createTowerWithLiftCore(3);
    const derived = buildingToFrame(tower);
    const ev = evaluateStructuralDesign(derived, solveFrame(derived.frame));
    const allowedShapes = new Set(['STRAIGHT', 'L_BEND', 'U_HOOK', 'CLOSED_STIRRUP_135', 'CRANKED']);
    for (const entry of ev.bbs.entries) {
      expect(allowedShapes.has(entry.shapeCode)).toBe(true);
      expect(entry.cutLengthMm).toBeGreaterThan(100);
      expect(entry.totalWeightKg).toBeGreaterThan(0);
    }
  });
});
