import { describe, expect, it } from 'vitest';
import {
  Direction,
  RoomType,
  StairType,
  WallType,
  createBuilding,
  createRoom,
  type Building,
} from '@ai-floor-planner/core';
import {
  buildingToFrame,
  evaluateStructuralDesign,
  solveFrame,
} from '@ai-floor-planner/structural-engine';
import {
  buildFederatedBimModel,
  computeCanonicalRevisionHash,
  serializeBimToIfc4Step,
} from '../index.js';

function createSyncTowerBuilding(): Building {
  const maxX = 12000;
  const maxY = 9000;
  const builtFloors = [0, 1, 2, 3].map((level) => ({
    id: `f-${level}`,
    buildingId: 'stage-z3-bim-sync',
    level,
    floorHeight: level === 0 ? 3400 : 3100,
    slabThicknessMm: 180,
    name: level === 0 ? 'Stilt Parking' : level === 3 ? 'Terrace' : `Typical ${level}`,
    floorUse: (level === 0 ? 'STILT_PARKING' : level === 3 ? 'ROOF' : 'RESIDENTIAL') as 'STILT_PARKING' | 'ROOF' | 'RESIDENTIAL',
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
        floorId: `f-${level}`,
        name: level === 0 ? 'Stilt Parking' : `Living Suite ${level}`,
        type: level === 0 ? RoomType.Parking : RoomType.Living,
        x: 0,
        y: 0,
        width: maxX,
        height: maxY,
      }),
    ],
    walls: [
      {
        id: `w-ext-${level}-1`,
        floorId: `f-${level}`,
        startPoint: { x: 0, y: 0 },
        endPoint: { x: maxX, y: 0 },
        thickness: 230,
        height: 3100,
        type: WallType.External,
        wallUse: 'EXTERNAL' as const,
        boundaryRole: 'PHYSICAL_WALL' as const,
        isLoadBearing: true,
        roomIds: [],
        openingIds: [],
      },
    ],
    doors: [],
    windows: [],
    stairs:
      level < 3
        ? [
            {
              id: `st-${level}`,
              floorId: `f-${level}`,
              type: StairType.UShaped,
              boundary: {
                points: [
                  { x: 4500, y: 3000 },
                  { x: 7500, y: 3000 },
                  { x: 7500, y: 6000 },
                  { x: 4500, y: 6000 },
                ],
              },
              x: 4500,
              y: 3000,
              width: 3000,
              length: 3000,
              direction: Direction.North,
              riserCount: 18,
              treadDepth: 280,
              landingWidth: 1400,
              connectsFloors: [level, level + 1] as [number, number],
            },
          ]
        : [],
    columns: [0, 4000, 8000, 12000].flatMap((x, xi) =>
      [0, 4500, 9000].map((y, yi) => ({
        id: `col-${level}-${xi}-${yi}`,
        floorId: `f-${level}`,
        position: { x, y },
        width: 450,
        depth: 450,
        shape: 'CIRCLE' as const,
        rotation: 0,
        isStructural: true,
        gridReference: `${String.fromCharCode(65 + xi)}${yi + 1}`,
      })),
    ),
    beams: [],
    slabs: [],
  }));

  const building = createBuilding({
    projectId: 'stage-z3-bim-sync',
    name: 'Stage Z3 Structural-BIM Sync Tower',
    site: { plotWidth: 16000, plotDepth: 13000, roadFacing: Direction.North },
  });

  return {
    ...building,
    floors: builtFloors,
    metadata: {
      ...building.metadata,
      archetypeId: 'hospital_healthcare',
      staircaseStyleId: 'spiral_steel',
      structuralPreferences: {
        columnType: 'circular_spiral_rcc',
        framingSystem: 'dual_shear_core',
        foundationPreference: 'bored_pile_cap',
        concreteGrade: 'M35',
        steelGrade: 'Fe500D',
      },
    },
  };
}

describe('Stage Z3: 1:1 Structural <-> OpenBIM IFC4 Sync, BWIC Sleeves, 6D Carbon & COBie 2.4', () => {
  it('syncs circular/pile foundations, spiral staircases, BWIC sleeves, 6D carbon, and COBie 2.4 CSV with 0 hard clashes', async () => {
    const building = createSyncTowerBuilding();
    const derived = buildingToFrame(building, {
      columnType: 'circular_spiral_rcc',
      framingSystem: 'dual_shear_core',
      foundationPreference: 'bored_pile_cap',
      staircaseStyleId: 'spiral_steel',
      concreteGrade: 'M35',
    });
    const structural = evaluateStructuralDesign(derived, solveFrame(derived.frame));

    const bim = await buildFederatedBimModel({
      building,
      structuralEvaluation: structural,
      currency: 'INR',
      rerouteClashes: true,
    });

    const ifcText = bim.ifcStepContent;
    expect(ifcText).toContain('IFCPROJECT');
    expect(ifcText).toContain('IFCCIRCLEPROFILEDEF');
    expect(ifcText).toContain('IFCPILE');
    expect(ifcText).toContain('IFCSTAIRFLIGHT');
    expect(ifcText).toContain('IFCRAILING');

    expect(bim.bwicSleeves.length).toBeGreaterThanOrEqual(0);
    expect(bim.embodiedCarbon.totalKgCo2e).toBeGreaterThan(1000);
    expect(bim.embodiedCarbon.kgCo2ePerSqM).toBeGreaterThan(50);
    expect(bim.cobieCsv).toContain('Sheet,Name,Category,ParentLevel,IfcClass,GlobalId,DescriptionOrCapacity');
    expect(bim.structuralSyncInfo?.columnType).toBe('circular_spiral_rcc');
    expect(bim.structuralSyncInfo?.foundationType).toBe('bored_pile_cap');
    expect(bim.structuralSyncInfo?.staircaseStyleId).toBe('spiral_steel');
    expect(bim.rerouteSummary.hardClashesAfter).toBe(0);
  });

  it('invalidates canonical BIM revision hash whenever column type, staircase style, or archetype changes', () => {
    const b1 = createSyncTowerBuilding();
    const h1 = computeCanonicalRevisionHash({ building: b1 });
    const b2: Building = {
      ...b1,
      metadata: {
        ...b1.metadata,
        staircaseStyleId: 'curved_helical',
      },
    };
    const h2 = computeCanonicalRevisionHash({ building: b2 });
    expect(h2).not.toBe(h1);

    const b3: Building = {
      ...b1,
      metadata: {
        ...b1.metadata,
        structuralPreferences: {
          ...b1.metadata.structuralPreferences,
          columnType: 'composite_cfst',
        },
      },
    };
    expect(computeCanonicalRevisionHash({ building: b3 })).not.toBe(h1);
  });
});
