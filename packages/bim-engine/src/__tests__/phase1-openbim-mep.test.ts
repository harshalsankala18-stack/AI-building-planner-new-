import { describe, expect, it } from 'vitest';
import {
  ColumnShape,
  DaylightLevel,
  Direction,
  DoorType,
  PlotShape,
  PrivacyLevel,
  RoomType,
  StairType,
  SwingDirection,
  WallType,
  WindowType,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import { analyzeFrame, buildingToFrame, evaluateStructuralDesign } from '@ai-floor-planner/structural-engine';
import {
  autoRerouteClashes,
  buildBwicSleeveSchedule,
  buildFederatedBimModel,
  buildMepSystem3D,
  computeBwicConfiningStirrups,
  computeGravityHydraulics,
  isValidIfcGlobalId,
  serializeBimToIfc4Step,
} from '../index.js';

function rectPoly(x: number, y: number, w: number, h: number) {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function makeFloor(level: number, floorHeight: number, floorUse: Floor['floorUse'] = 'RESIDENTIAL'): Floor {
  const floorId = `floor_${level}`;
  return {
    id: floorId,
    buildingId: 'bldg_phase1_test',
    level,
    name: level === 0 ? 'Ground Floor' : `Level ${level + 1}`,
    floorHeight,
    floorUse,
    boundary: rectPoly(0, 0, 14000, 11000),
    rooms: [
      {
        id: `living_${level}`,
        floorId,
        type: RoomType.Living,
        name: 'Living Room',
        boundary: rectPoly(0, 0, 7000, 5500),
        x: 0,
        y: 0,
        width: 7000,
        height: 5500,
        rotation: 0,
        area: 38.5,
        priority: 1,
        tags: [],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `kitchen_${level}`,
        floorId,
        type: RoomType.Kitchen,
        name: 'Kitchen',
        boundary: rectPoly(0, 5500, 4500, 5500),
        x: 0,
        y: 5500,
        width: 4500,
        height: 5500,
        rotation: 0,
        area: 24.75,
        priority: 2,
        tags: ['wet'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Medium,
        privacyRequirement: PrivacyLevel.Medium,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `bath_${level}`,
        floorId,
        type: RoomType.Bathroom,
        name: 'Master Toilet',
        boundary: rectPoly(9500, 5500, 4500, 5500),
        x: 9500,
        y: 5500,
        width: 4500,
        height: 5500,
        rotation: 0,
        area: 24.75,
        priority: 3,
        tags: ['wet'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Low,
        privacyRequirement: PrivacyLevel.High,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
    ],
    walls: [
      {
        id: `wall_s_${level}`,
        floorId,
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 14000, y: 0 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`living_${level}`],
        hasOpening: true,
        loadBearing: true,
      },
      {
        id: `wall_int_${level}`,
        floorId,
        startPoint: { x: 4500, y: 5500 },
        endPoint: { x: 4500, y: 11000 },
        thickness: 115,
        type: WallType.Internal,
        wallUse: 'INTERNAL_PARTITION',
        roomIds: [`kitchen_${level}`],
        hasOpening: false,
        loadBearing: false,
      },
    ],
    doors: [
      {
        id: `door_${level}`,
        floorId,
        wallId: `wall_s_${level}`,
        position: { x: 3500, y: 0 },
        width: 1000,
        height: 2100,
        type: DoorType.Main,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [`living_${level}`],
        placement: 'exterior',
      },
    ],
    windows: [
      {
        id: `win_${level}`,
        floorId,
        wallId: `wall_s_${level}`,
        position: { x: 9500, y: 0 },
        width: 1500,
        height: 1200,
        sillHeight: 900,
        type: WindowType.Sliding,
        roomId: `living_${level}`,
        placement: 'exterior',
      },
    ],
    stairs: [
      {
        id: `stair_${level}`,
        floorId,
        type: StairType.DogLegged,
        boundary: rectPoly(5000, 6200, 2600, 3800),
        x: 5000,
        y: 6200,
        width: 2600,
        length: 3800,
        direction: Direction.North,
        riserCount: 18,
        riserHeight: Math.round(floorHeight / 18),
        treadDepth: 280,
        landingWidth: 1200,
        connectsFloors: [level, level + 1],
      },
    ],
    columns: [
      { id: `c1_${level}`, floorId, position: { x: 0, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c2_${level}`, floorId, position: { x: 7000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c3_${level}`, floorId, position: { x: 14000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c4_${level}`, floorId, position: { x: 0, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c5_${level}`, floorId, position: { x: 7000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c6_${level}`, floorId, position: { x: 14000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
    ],
  };
}

function makeBuilding(floorCount = 5, floorHeight = 3600): Building {
  return {
    id: 'bldg_phase1_test',
    projectId: 'proj_phase1_test',
    name: 'Phase 1 OpenBIM Tower',
    site: {
      id: 'site_1',
      plotBoundary: rectPoly(-1500, -1500, 17000, 14000),
      plotWidth: 17000,
      plotDepth: 14000,
      plotArea: 238,
      plotShape: PlotShape.Rectangular,
      orientation: 0,
      setbacks: { front: 1500, rear: 1500, left: 1500, right: 1500 },
      accessPoints: [],
      roadFacing: Direction.South,
      plannedFloorCount: floorCount,
    },
    floors: Array.from({ length: floorCount }, (_, i) => makeFloor(i, floorHeight, i === 0 ? 'STILT_PARKING' : 'RESIDENTIAL')),
    metadata: {},
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('Phase 1: Single-Revision GlobalId, Two-Physics MEP & Honest IS 456 BWIC', () => {
  it('1.1 Deterministic UUIDv5 22-char IFC4 GlobalId survives wall moves, column edits & floor additions', async () => {
    const base = makeBuilding(4, 3200);
    const mBase = await buildFederatedBimModel({ building: base, rerouteClashes: true, useIfcOpenShell: false });

    expect(mBase.elements.length).toBeGreaterThan(20);
    expect(mBase.elements.every(e => isValidIfcGlobalId(e.globalId))).toBe(true);
    expect(mBase.revisionId).toContain('REV-1-');

    // Mutate: move 1 interior wall, widen 1 column, add a 5th floor -> bump version
    const movedWall = {
      ...base.floors[1]!.walls[1]!,
      startPoint: { x: 4800, y: 5500 },
      endPoint: { x: 4800, y: 11000 },
    };
    const mutated: Building = {
      ...base,
      version: 2,
      floors: [
        base.floors[0]!,
        {
          ...base.floors[1]!,
          walls: [base.floors[1]!.walls[0]!, movedWall],
          columns: base.floors[1]!.columns.map((c, idx) => (idx === 0 ? { ...c, width: 450, depth: 450 } : c)),
        },
        base.floors[2]!,
        base.floors[3]!,
        makeFloor(4, 3200, 'RESIDENTIAL'),
      ],
    };

    const mMutated = await buildFederatedBimModel({ building: mutated, rerouteClashes: true, useIfcOpenShell: false });
    expect(mMutated.revisionId).not.toBe(mBase.revisionId);
    expect(mMutated.architectureGeometryHash).not.toBe(mBase.architectureGeometryHash);
    expect(mMutated.boq5d.revisionId).toBe(mMutated.revisionId);
    expect(mMutated.idsAudit.revisionId).toBe(mMutated.revisionId);
    expect(mMutated.boq5d.csvContent).toContain(mMutated.revisionId);

    // Unchanged entities on levels 0..3 preserve identical 22-char GlobalIds
    const baseByKey = new Map(mBase.elements.map(e => [`${e.ifcClass}:${e.id}`, e.globalId]));
    for (const key of [
      'IfcWall:wall_s_0',
      'IfcWall:wall_int_1',
      'IfcDoor:door_2',
      'IfcSpace:living_2',
      'IfcColumn:c2_0_L1',
    ]) {
      const prev = baseByKey.get(key);
      const curr = mMutated.elements.find(e => `${e.ifcClass}:${e.id}` === key)?.globalId;
      if (prev && curr) expect(curr).toBe(prev);
    }
  });

  it('1.1b Indian Code Regime Toggle flips 15m (NBC 2016) vs 24m (NBCS 2026) high-rise status on 18m tower', async () => {
    const b18m = makeBuilding(5, 3600); // 18.0m total height
    const mNbc2016 = await buildFederatedBimModel({
      building: b18m,
      codeRegime: 'NBC_2016',
      rerouteClashes: true,
      useIfcOpenShell: false,
    });
    const mNbcs2026 = await buildFederatedBimModel({
      building: b18m,
      codeRegime: 'NBCS_2026',
      rerouteClashes: true,
      useIfcOpenShell: false,
    });

    expect(mNbc2016.mep.schedules.fire.buildingHeightM).toBe(18);
    expect(mNbc2016.mep.schedules.fire.highRiseThresholdM).toBe(15);
    expect(mNbc2016.mep.schedules.fire.isHighRise).toBe(true);
    expect(mNbc2016.mep.schedules.fire.firePumpFlowLpm).toBe(1620);

    expect(mNbcs2026.mep.schedules.fire.highRiseThresholdM).toBe(24);
    expect(mNbcs2026.mep.schedules.fire.isHighRise).toBe(false);
    expect(mNbcs2026.mep.schedules.fire.firePumpFlowLpm).toBe(900);
  });

  it('1.2 Directed-slope gravity drainage enforces 0 flat-Z runs & 0.6-0.9 m/s Manning velocity even after reroute', async () => {
    const hyd110 = computeGravityHydraulics(110, 1 / 60);
    expect(hyd110.selfCleansingPass).toBe(true);
    expect(hyd110.velocityMs).toBeGreaterThanOrEqual(0.6);
    expect(hyd110.velocityMs).toBeLessThanOrEqual(0.9);

    const b = makeBuilding(4, 3400);
    const m = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    const gravitySegs = m.mep.segments.filter(s => s.isGravityDrainage);
    expect(gravitySegs.length).toBeGreaterThan(0);
    const flatList = m.mep.segments.filter(s => (s.isGravityDrainage || s.kind === 'SWR_BRANCH') && s.endMm[2] >= s.startMm[2]);
    expect(flatList.map(s => `${s.id}:${s.startMm[2]}->${s.endMm[2]}`)).toEqual([]);
    expect(m.metrics.flatSlopeGravityRuns).toBe(0);
    expect(m.mep.schedules.plumbing.flatSlopeGravityRuns).toBe(0);
    for (const g of gravitySegs) {
      expect(g.endMm[2]).toBeLessThan(g.startMm[2]);
      expect(g.manningVelocityMs!).toBeGreaterThanOrEqual(0.6);
      expect(g.manningVelocityMs!).toBeLessThanOrEqual(0.9);
    }
  });

  it('1.3 Stratified 6-tier A* enables void sprinklers (>800mm plenum), segregates shafts & HV/ELV, emits Ports/Systems', async () => {
    const b = makeBuilding(4, 3500); // slab soffit ~3350mm - 2400mm ceiling = ~950mm > 800mm void plenum
    const m = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });

    expect(m.metrics.voidSprinklerStories).toBeGreaterThanOrEqual(1);
    expect(m.mep.schedules.fire.voidSprinklersEnabled).toBe(true);
    expect(m.metrics.shaftMixingViolations).toBe(0);
    expect(m.metrics.hvElvMinSeparationMm).toBeGreaterThanOrEqual(150);
    expect(m.metrics.minElectricalTrayBendRadiusMm).toBeGreaterThanOrEqual(300);
    expect(m.metrics.floatingExteriorArtifacts).toBe(0);
    expect(m.mep.clearanceBoxes.length).toBeGreaterThanOrEqual(6);
    expect(m.mep.distributionSystems.length).toBeGreaterThanOrEqual(4);
    expect(m.mep.portConnections.length).toBeGreaterThanOrEqual(10);

    // IFC4 STEP contains real DistributionSystem, DistributionPort & PortConnections
    expect(m.ifcStepContent).toContain('IFCDISTRIBUTIONSYSTEM');
    expect(m.ifcStepContent).toContain('IFCDISTRIBUTIONPORT');
    expect(m.ifcStepContent).toContain('IFCRELCONNECTSPORTS');

    // Clean human-readable names (no raw MEP_ internal IDs in display names)
    const pipeEl = m.elements.find(e => e.ifcClass === 'IfcPipeSegment');
    expect(pipeEl?.name).toContain('Ø');
    expect(pipeEl?.name).not.toMatch(/^MEP_/);
  });

  it('1.4 Deletes synthetic BWIC fallbacks, enforces IS 456 2.0D/0.28D neutral-axis sleeves & generates confining stirrups BBS', async () => {
    const b = makeBuilding(3, 3200);
    const derived = buildingToFrame(b, {});
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const structural = evaluateStructuralDesign(derived, analyzed);
    const mep = buildMepSystem3D(b, derived);

    // Build cleanly with no forced crossings -> 0 synthetic sleeves!
    const cleanModel = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    expect(cleanModel.metrics.fakeSyntheticSleeves).toBe(0);
    expect(cleanModel.bwicSleeves.length).toBe(0);

    // Now test genuine mid-span neutral-axis small sleeve (APPROVED) vs support-zone violation (REROUTE_REQUIRED)
    const targetBeam = structural.structural3dModel.concreteElements.find(
      e => e.memberType === 'BEAM' && Math.hypot(e.maxMm[0] - e.minMm[0], e.maxMm[1] - e.minMm[1]) >= 3500,
    )!;
    const beamDepth = targetBeam.maxMm[2] - targetBeam.minMm[2];
    const midX = (targetBeam.minMm[0] + targetBeam.maxMm[0]) * 0.5;
    const midY = (targetBeam.minMm[1] + targetBeam.maxMm[1]) * 0.5;
    const midZ = (targetBeam.minMm[2] + targetBeam.maxMm[2]) * 0.5;
    const alongX = targetBeam.maxMm[0] - targetBeam.minMm[0] >= targetBeam.maxMm[1] - targetBeam.minMm[1];
    const validDia = Math.max(80, Math.floor(beamDepth * 0.22)); // <= 0.28D

    const compliantCrossing = {
      ...mep.segments[0]!,
      id: 'SEG_COMPLIANT_SLEEVE',
      tag: 'CWS-OK',
      humanLabel: 'L1 · Compliant Mid-Span Pipe',
      discipline: 'PLUMBING' as const,
      kind: 'CWS_BRANCH' as const,
      ifcClass: 'IfcPipeSegment' as const,
      storyIndex: targetBeam.storyIndex,
      storyName: targetBeam.storyName,
      startMm: (alongX ? [midX, targetBeam.minMm[1] - 300, midZ] : [targetBeam.minMm[0] - 300, midY, midZ]) as readonly [number, number, number],
      endMm: (alongX ? [midX, targetBeam.maxMm[1] + 300, midZ] : [targetBeam.maxMm[0] + 300, midY, midZ]) as readonly [number, number, number],
      widthMm: validDia - 20,
      heightMm: validDia - 20,
      diameterMm: validDia - 20,
    };

    const hingeZoneCrossing = {
      ...compliantCrossing,
      id: 'SEG_HINGE_VIOLATION',
      tag: 'CWS-HINGE',
      startMm: (alongX
        ? [targetBeam.minMm[0] + 150, targetBeam.minMm[1] - 300, midZ]
        : [targetBeam.minMm[0] - 300, targetBeam.minMm[1] + 150, midZ]) as readonly [number, number, number],
      endMm: (alongX
        ? [targetBeam.minMm[0] + 150, targetBeam.maxMm[1] + 300, midZ]
        : [targetBeam.maxMm[0] + 300, targetBeam.minMm[1] + 150, midZ]) as readonly [number, number, number],
    };

    const sleeves = buildBwicSleeveSchedule([compliantCrossing, hingeZoneCrossing], structural, b.id);
    const okSlv = sleeves.find(s => s.sourceSegmentId === 'SEG_COMPLIANT_SLEEVE');
    const badSlv = sleeves.find(s => s.sourceSegmentId === 'SEG_HINGE_VIOLATION');

    expect(okSlv?.status).toBe('APPROVED');
    expect(badSlv?.status).toBe('REROUTE_REQUIRED');

    const stirrups = computeBwicConfiningStirrups(sleeves, structural);
    expect(stirrups).toHaveLength(1);
    expect(stirrups[0]!.fyCappedMpa).toBeLessThanOrEqual(415);
    expect(stirrups[0]!.amplifiedShearKn).toBeGreaterThan(stirrups[0]!.designShearKn * 1.9);

    const stepWithOpening = serializeBimToIfc4Step(
      b.name,
      b.name,
      b.floors.map((f, i) => ({ storyIndex: i, storyName: f.name, elevationMm: i * 3200 })),
      cleanModel.elements,
      {
        projectKey: b.id,
        approvedSleeves: sleeves.filter(s => s.status === 'APPROVED'),
      },
    );
    expect(stepWithOpening.ifcStepContent).toContain('IFCOPENINGELEMENT');
    expect(stepWithOpening.ifcStepContent).toContain('IFCRELVOIDSELEMENT');

    // Non-compliant hinge crossing gets auto-rerouted cleanly clear
    const rerouted = autoRerouteClashes([compliantCrossing, hingeZoneCrossing], structural, [okSlv!]);
    expect(rerouted.summary.hardClashesAfter).toBe(0);
  });

  it('1.5 Achieves 0 hard clashes, >= 2400mm headroom, grouped clashes & honest bimScore >= 85', async () => {
    const b = makeBuilding(4, 3200);
    const m = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    expect(m.clashes.filter(c => c.severity === 'HARD').map(c => `${c.pairKind}:${c.elementAId}->${c.elementBId}@z${c.centerMm[2]}`)).toEqual([]);
    expect(m.rerouteSummary.hardClashesAfter).toBe(0);
    expect(m.minHeadroomMm).toBeGreaterThanOrEqual(2400);
    expect(m.idsAudit.bimScore).toBeGreaterThanOrEqual(85);
    expect(m.clashGroups).toHaveProperty('byRun');
    expect(m.clashGroups).toHaveProperty('byLevelGrid');
    expect(m.clashGroups).toHaveProperty('byZone');
  });
});
