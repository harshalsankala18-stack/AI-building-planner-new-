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
  auditIdsCompliance,
  autoRerouteClashes,
  build5dBoqSummary,
  buildFederatedBimModel,
  buildMepSystem3D,
  collectFederatedBimElements,
  computeCanonicalRevisionHash,
  detectBimClashes,
  deterministicGlobalId,
  exportClashesToBcfZip,
  parseExternalIfc,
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

function createSampleFloor(
  level: number,
  floorHeight: number,
  floorUse: Floor['floorUse'] = 'RESIDENTIAL',
  curved = false,
): Floor {
  const floorId = `floor_${level}`;
  return {
    id: floorId,
    buildingId: 'bldg_stage_r',
    level,
    name: level === 0 ? 'Ground Level' : `Level ${level + 1}`,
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
        tags: ['habitable'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `bed_${level}`,
        floorId,
        type: RoomType.Bedroom,
        name: 'Master Bedroom',
        boundary: rectPoly(7000, 0, 7000, 5500),
        x: 7000,
        y: 0,
        width: 7000,
        height: 5500,
        rotation: 0,
        area: 38.5,
        priority: 2,
        tags: ['habitable'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.High,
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
        priority: 3,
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
        name: 'Master Bath',
        boundary: rectPoly(9500, 5500, 4500, 5500),
        x: 9500,
        y: 5500,
        width: 4500,
        height: 5500,
        rotation: 0,
        area: 24.75,
        priority: 4,
        tags: ['wet'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Low,
        privacyRequirement: PrivacyLevel.High,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `corridor_${level}`,
        floorId,
        type: RoomType.Corridor,
        name: 'Lift & Stair Lobby',
        boundary: rectPoly(4500, 5500, 5000, 5500),
        x: 4500,
        y: 5500,
        width: 5000,
        height: 5500,
        rotation: 0,
        area: 27.5,
        priority: 5,
        tags: ['core'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Low,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        spaceUse: 'COMMON',
      },
    ],
    walls: [
      {
        id: `w_south_${level}`,
        floorId,
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 14000, y: 0 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`living_${level}`, `bed_${level}`],
        hasOpening: true,
        loadBearing: true,
        wallCurve: curved ? 'arc_chord' : 'straight',
        arcGroupId: curved ? 'curved_front_1' : undefined,
        curveRadiusMm: curved ? 18000 : undefined,
      },
      {
        id: `w_north_${level}`,
        floorId,
        startPoint: { x: 14000, y: 11000 },
        endPoint: { x: 0, y: 11000 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`kitchen_${level}`, `bath_${level}`],
        hasOpening: true,
        loadBearing: true,
      },
      {
        id: `w_int_${level}`,
        floorId,
        startPoint: { x: 7000, y: 0 },
        endPoint: { x: 7000, y: 5500 },
        thickness: 150,
        type: WallType.Internal,
        wallUse: 'INTERNAL_PARTITION',
        roomIds: [`living_${level}`, `bed_${level}`],
        hasOpening: false,
        loadBearing: false,
      },
    ],
    doors: [
      {
        id: `d_main_${level}`,
        floorId,
        wallId: `w_south_${level}`,
        position: { x: 3500, y: 0 },
        width: 1050,
        height: 2100,
        type: DoorType.Double,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [`living_${level}`, `corridor_${level}`],
        placement: 'exterior',
      },
    ],
    windows: [
      {
        id: `win_1_${level}`,
        floorId,
        wallId: `w_south_${level}`,
        position: { x: 10500, y: 0 },
        width: 1800,
        height: 1350,
        sillHeight: 900,
        type: WindowType.Sliding,
        roomId: `bed_${level}`,
        placement: 'exterior',
      },
    ],
    stairs: [
      {
        id: `stair_${level}`,
        floorId,
        type: StairType.UShaped,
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

function createSampleBuilding(floorsCount = 4, floorHeight = 3200, curved = false): Building {
  return {
    id: 'bldg_stage_r',
    projectId: 'proj_stage_r',
    name: curved ? 'Crescent Arc Residency' : 'Skyline Heights G+3',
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
      plannedFloorCount: floorsCount,
    },
    floors: Array.from({ length: floorsCount }, (_, i) =>
      createSampleFloor(i, floorHeight, i === 0 && floorsCount >= 4 ? 'STILT_PARKING' : 'RESIDENTIAL', curved),
    ),
    metadata: {},
    version: 3,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

async function analyzeBuilding(b: Building) {
  const derived = buildingToFrame(b, {});
  const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
  const structural = evaluateStructuralDesign(derived, analyzed);
  return { derived, structural };
}

describe('@ai-floor-planner/bim-engine', () => {
  it('01. generates deterministic 22-char IFC GlobalIds from seed strings', () => {
    const a = deterministicGlobalId('bldg:wall:1');
    const b = deterministicGlobalId('bldg:wall:1');
    const c = deterministicGlobalId('bldg:wall:2');
    expect(a).toHaveLength(22);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it('02. computes deterministic canonical revision hashes and invalidates on version change', () => {
    const b1 = createSampleBuilding(3);
    const b2 = { ...b1, version: 4 };
    const h1 = computeCanonicalRevisionHash({ building: b1, rerouteClashes: false });
    const h2 = computeCanonicalRevisionHash({ building: b1, rerouteClashes: false });
    const h3 = computeCanonicalRevisionHash({ building: b2, rerouteClashes: false });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    const withService = { ...b1, mepEngineering: { schemaVersion: 'RH-MEP-3.0',
      status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED', floors: [], summary: {},
      verticalStacks: [{ id: 'pipe', widthMm: 600, depthMm: 900, floorIds: b1.floors.map(f => f.id),
        position: { x: 1500, y: 2000 }, terminatesAtStiltCollector: true }] } } as const;
    expect(computeCanonicalRevisionHash({ building: withService })).not.toBe(h1);
  });

  it('03. routes true 3D Plumbing risers, sloped SWR branches (1:60), and UGWT/OHT/Booster Pump', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const plumbingSegs = mep.segments.filter(s => s.discipline === 'PLUMBING');
    expect(plumbingSegs.length).toBeGreaterThan(10);
    expect(plumbingSegs.some(s => s.kind === 'CWS_RISER')).toBe(true);
    expect(plumbingSegs.some(s => s.kind === 'SWR_SOIL_STACK')).toBe(true);
    expect(plumbingSegs.some(s => s.kind === 'SWR_BRANCH' && s.slopeRatio && s.slopeRatio > 0)).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'UGWT_TANK')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'OHT_TANK')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'BOOSTER_PUMP')).toBe(true);
  });

  it('04. calculates NBC 135 LPCD plumbing water demand, DFU, WSFU, and peak flow LPM', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    expect(mep.schedules.plumbing.lpcd).toBe(135);
    expect(mep.schedules.plumbing.dailyDemandLiters).toBeGreaterThan(0);
    expect(mep.schedules.plumbing.totalDfu).toBeGreaterThanOrEqual(12);
    expect(mep.schedules.plumbing.totalWsfu).toBeGreaterThanOrEqual(10);
    expect(mep.schedules.plumbing.totalPeakFlowLpm).toBeGreaterThan(20);
    expect(mep.schedules.plumbing.rows.length).toBeGreaterThan(0);
  });

  it('05. routes 3D Electrical LT panel, rising main, Flat DBs, conduits and transformer/DG sizing', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elecSegs = mep.segments.filter(s => s.discipline === 'ELECTRICAL');
    expect(elecSegs.some(s => s.kind === 'ELEC_RISING_MAIN')).toBe(true);
    expect(elecSegs.some(s => s.kind === 'ELEC_FEEDER_CONDUIT')).toBe(true);
    expect(elecSegs.some(s => s.kind === 'ELEC_LIGHTING_CONDUIT')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'LT_MAIN_PANEL')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'TRANSFORMER')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'DG_SET')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'FLAT_DB')).toBe(true);
    expect(mep.schedules.electrical.recommendedTransformerKva).toBeGreaterThanOrEqual(63);
    expect(mep.schedules.electrical.recommendedDgSetKva).toBeGreaterThanOrEqual(30);
    expect(mep.schedules.electrical.diversifiedMaxDemandKw).toBeLessThan(mep.schedules.electrical.totalConnectedLoadKw);
  });

  it('06. computes HVAC cooling loads in TR & BTU/hr and places IDUs + ODUs + ducts', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const hvacSegs = mep.segments.filter(s => s.discipline === 'HVAC');
    expect(hvacSegs.some(s => s.kind === 'HVAC_REFRIGERANT' && s.insulated)).toBe(true);
    expect(hvacSegs.some(s => s.kind === 'HVAC_SUPPLY_DUCT')).toBe(true);
    expect(hvacSegs.some(s => s.kind === 'HVAC_EXHAUST_DUCT')).toBe(true);
    expect(mep.schedules.hvac.totalCoolingLoadTr).toBeGreaterThan(4);
    expect(mep.schedules.hvac.totalCoolingLoadBtuHr).toBeGreaterThan(48000);
    expect(mep.schedules.hvac.iduCount).toBeGreaterThan(0);
    expect(mep.schedules.hvac.oduCount).toBeGreaterThan(0);
  });

  it('07. routes Fire wet riser, hydrant valve cabinets, fire pump skid, and sprinkler mains', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const fireSegs = mep.segments.filter(s => s.discipline === 'FIRE');
    expect(fireSegs.some(s => s.kind === 'FIRE_WET_RISER')).toBe(true);
    expect(fireSegs.some(s => s.kind === 'FIRE_SPRINKLER_MAIN')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'HYDRANT_VALVE_CABINET')).toBe(true);
    expect(mep.equipment.some(e => e.kind === 'FIRE_PUMP_ROOM')).toBe(true);
    expect(mep.schedules.fire.sprinklerHeadCount).toBeGreaterThanOrEqual(4);
    expect(mep.schedules.fire.hazardClass).toBe('ORDINARY_HAZARD_STILT_PARKING');
  });

  it('08. detects genuine 3D clashes between beam-piercing MEP runs and structural beams/disciplines', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const sampleBeam = structural.structural3dModel.concreteElements.find(e => e.memberType === 'BEAM')!;
    const midZ = Math.round((sampleBeam.minMm[2] + sampleBeam.maxMm[2]) * 0.5);
    const beamCrossingSeg = {
      ...mep.segments[0]!,
      id: 'FIXTURE_BEAM_CLASH_08',
      tag: 'FIX-08',
      humanLabel: 'L1 · Test Clash Pipe',
      discipline: 'HVAC' as const,
      kind: 'HVAC_SUPPLY_DUCT' as const,
      ifcClass: 'IfcDuctSegment' as const,
      storyIndex: sampleBeam.storyIndex,
      storyName: sampleBeam.storyName,
      startMm: [Math.round(sampleBeam.minMm[0] - 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      endMm: [Math.round(sampleBeam.maxMm[0] + 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      widthMm: 200,
      heightMm: 90,
      diameterMm: 160,
    };
    const clashes = detectBimClashes([...mep.segments, beamCrossingSeg], structural);
    expect(clashes.length).toBeGreaterThan(0);
    expect(clashes.some(c => c.severity === 'HARD')).toBe(true);
    expect(clashes.some(c => c.pairKind === 'MEP_VS_BEAM')).toBe(true);
  });

  it('09. autoRerouteClashes resolves ALL hard clashes to 0 on 3200mm G+3 tower', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const sampleBeam = structural.structural3dModel.concreteElements.find(e => e.memberType === 'BEAM')!;
    const midZ = Math.round((sampleBeam.minMm[2] + sampleBeam.maxMm[2]) * 0.5);
    const beamCrossingSeg = {
      ...mep.segments[0]!,
      id: 'FIXTURE_BEAM_CLASH_09',
      tag: 'FIX-09',
      humanLabel: 'L1 · Test Reroute Pipe',
      discipline: 'PLUMBING' as const,
      kind: 'CWS_BRANCH' as const,
      ifcClass: 'IfcPipeSegment' as const,
      storyIndex: sampleBeam.storyIndex,
      storyName: sampleBeam.storyName,
      startMm: [Math.round(sampleBeam.minMm[0] - 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      endMm: [Math.round(sampleBeam.maxMm[0] + 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      widthMm: 40,
      heightMm: 40,
      diameterMm: 40,
    };
    const rerouted = autoRerouteClashes([...mep.segments, beamCrossingSeg], structural);
    expect(rerouted.summary.hardClashesBefore).toBeGreaterThan(0);
    const remaining = detectBimClashes(rerouted.segments, structural);
    expect(
      remaining
        .filter(c => c.severity === 'HARD')
        .map(c => `${c.pairKind}:${c.elementAId}->${c.elementBId}@${c.centerMm.join(',')}`),
    ).toEqual([]);
    expect(rerouted.summary.hardClashesAfter).toBe(0);
    expect(rerouted.summary.segmentsModifiedCount).toBeGreaterThan(0);
  });

  it('10. autoRerouteClashes preserves >= 2400mm clear ceiling headroom on every story', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const rerouted = autoRerouteClashes(mep.segments, structural);
    expect(rerouted.summary.minClearHeadroomMm).toBeGreaterThanOrEqual(2400);
  });

  it('11. autoRerouteClashes also achieves 0 hard clashes & >= 2400mm headroom on 3000mm story height', async () => {
    const b = createSampleBuilding(3, 3000);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const rerouted = autoRerouteClashes(mep.segments, structural);
    const rem = detectBimClashes(rerouted.segments, structural)
      .filter(c => c.severity === 'HARD')
      .map(c => `${c.pairKind}:${c.elementAId}->${c.elementBId}@${c.centerMm.join(',')}`);
    expect(rem).toEqual([]);
    expect(rerouted.summary.hardClashesAfter).toBe(0);
    expect(rerouted.summary.minClearHeadroomMm).toBeGreaterThanOrEqual(2400);
  });

  it('12. autoRerouteClashes is idempotent when invoked repeatedly', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const pass1 = autoRerouteClashes(mep.segments, structural);
    const pass2 = autoRerouteClashes(pass1.segments, structural);
    expect(pass2.summary.hardClashesBefore).toBe(0);
    expect(pass2.summary.hardClashesAfter).toBe(0);
  });

  it('13. autoRerouteClashes inserts 90-degree vertical drop/rise riser stubs when dropping under beams', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural: base } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    // The outer edge beam can be bypassed sideways. An interior beam
    // spanning the route forces the pipe itself to drop and rise.
    const sampleBeam = {
      ...base.structural3dModel.concreteElements.find(e => e.memberType === 'BEAM')!,
      id: 'INTERIOR_BEAM', minMm: [1800, 1000, 2800] as const, maxMm: [2050, 4000, 3200] as const,
      footprintMm: undefined,
    };
    const structural = { ...base, structural3dModel: { ...base.structural3dModel,
      concreteElements: [...base.structural3dModel.concreteElements, sampleBeam] } };
    const midZ = Math.round((sampleBeam.minMm[2] + sampleBeam.maxMm[2]) * 0.5);
    const beamCrossingSeg = {
      ...mep.segments[0]!,
      id: 'FIXTURE_BEAM_CLASH_13',
      tag: 'FIX-13',
      humanLabel: 'L1 · Test Drop Stub Pipe',
      discipline: 'PLUMBING' as const,
      kind: 'CWS_BRANCH' as const,
      ifcClass: 'IfcPipeSegment' as const,
      storyIndex: sampleBeam.storyIndex,
      storyName: sampleBeam.storyName,
      startMm: [Math.round(sampleBeam.minMm[0] - 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      endMm: [Math.round(sampleBeam.maxMm[0] + 400), Math.round((sampleBeam.minMm[1] + sampleBeam.maxMm[1]) * 0.5), midZ] as const,
      widthMm: 40,
      heightMm: 40,
      diameterMm: 40,
    };
    const pass1 = autoRerouteClashes([...mep.segments, beamCrossingSeg], structural);
    const pipe = pass1.segments.find(s => s.id === beamCrossingSeg.id)!;
    expect(pipe.endMm[2] + pipe.heightMm / 2).toBeLessThan(sampleBeam.minMm[2]);
    expect(pass1.segments.find(s => s.id === beamCrossingSeg.id + '_DROP_START'))
      .toMatchObject({ startMm: beamCrossingSeg.startMm, endMm: pipe.startMm });
    expect(pass1.segments.find(s => s.id === beamCrossingSeg.id + '_DROP_END'))
      .toMatchObject({ startMm: pipe.endMm, endMm: beamCrossingSeg.endMm });
    expect(pass1.summary.reroutedLog.length).toBeGreaterThan(0);
  });

  it('14. exports valid OpenBIM BCF 2.1 .bcfzip ZIP buffer starting with PK header', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const clashes = detectBimClashes(mep.segments, structural);
    const zip = exportClashesToBcfZip(clashes, b.name);
    expect(zip.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true);
    const ascii = zip.toString('utf8');
    expect(ascii).toContain('bcf.version');
    expect(ascii).toContain('project.bcfp');
    expect(ascii).toContain('markup.bcf');
    expect(ascii).toContain('viewpoint.bcfv');
    expect(ascii).toContain('VisualizationInfo');
  });

  it('15. exports valid empty-clash coordinated BCF 2.1 .bcfzip when hard clashes == 0', () => {
    const zip = exportClashesToBcfZip([], 'Coordinated Tower');
    expect(zip.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(zip.toString('utf8')).toContain('Zero hard clashes detected');
  });

  it('16. collects unified BIM elements covering Arch, Struct, Plumbing, Electrical, HVAC, and Fire', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elements = collectFederatedBimElements(b, structural, mep);
    const disciplines = new Set(elements.map(e => e.discipline));
    expect(disciplines.has('ARCH')).toBe(true);
    expect(disciplines.has('STRUCT')).toBe(true);
    expect(disciplines.has('PLUMBING')).toBe(true);
    expect(disciplines.has('ELECTRICAL')).toBe(true);
    expect(disciplines.has('HVAC')).toBe(true);
    expect(disciplines.has('FIRE')).toBe(true);
    expect(elements.every(e => e.globalId.length === 22)).toBe(true);
  });

  it('17. serializes valid IFC4 STEP document cleanly offline with Psets and Spatial Structure', async () => {
    const b = createSampleBuilding(2, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elements = collectFederatedBimElements(b, structural, mep);
    const storeys = b.floors.map((f, i) => ({ storyIndex: i, storyName: f.name, elevationMm: i * 3200 }));
    const { ifcStepContent, entityCount } = serializeBimToIfc4Step(b.name, b.name, storeys, elements);
    expect(ifcStepContent.startsWith('ISO-10303-21;')).toBe(true);
    expect(ifcStepContent).toContain("FILE_SCHEMA(('IFC4'))");
    expect(ifcStepContent).toContain('IFCPROJECT');
    expect(ifcStepContent).toContain('IFCBUILDINGSTOREY');
    expect(ifcStepContent).toContain('IFCRELCONTAINEDINSPATIALSTRUCTURE');
    expect(ifcStepContent).toContain('IFCPROPERTYSET');
    expect(entityCount).toBeGreaterThan(50);
  });

  it('18. builds 6-discipline 5D BOQ in INR with @ifc-lite/lists CSV header & rows', async () => {
    const b = createSampleBuilding(4, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elements = collectFederatedBimElements(b, structural, mep);
    const boq = build5dBoqSummary(elements, structural, mep, 'INR');
    expect(boq.currency).toBe('INR');
    expect(boq.subtotals).toHaveLength(6);
    expect(boq.subtotals.every(s => s.totalCost > 0)).toBe(true);
    expect(boq.totalProjectCost).toBeGreaterThan(1_000_000);
    expect(boq.csvContent).toContain('Item Code');
    expect(boq.csvContent).toContain('Architecture');
    expect(boq.csvContent).toContain('Structure');
    expect(boq.csvContent).toContain('Plumbing');
    expect(boq.csvContent).toContain('Electrical');
    expect(boq.csvContent).toContain('HVAC');
    expect(boq.csvContent).toContain('Fire');
  });

  it('19. converts 5D BOQ unit rates cleanly when currency is USD', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elements = collectFederatedBimElements(b, structural, mep);
    const inrBoq = build5dBoqSummary(elements, structural, mep, 'INR');
    const usdBoq = build5dBoqSummary(elements, structural, mep, 'USD');
    expect(usdBoq.currency).toBe('USD');
    expect(usdBoq.totalProjectCost).toBeLessThan(inrBoq.totalProjectCost / 20);
  });

  it('20. builds complete Federated BIM Model offline with @ifc-lite/sdk/headless verification (useIfcOpenShell=false)', async () => {
    const b = createSampleBuilding(3, 3200);
    const model = await buildFederatedBimModel({
      building: b,
      rerouteClashes: false,
      useIfcOpenShell: false,
    });
    expect(model.ifcVerification.compilerEngine).toBe('typescript-ifc4-fallback');
    expect(model.ifcVerification.ifcLiteVerified).toBe(true);
    expect(model.ifcVerification.completeness).toBe('complete');
    expect(model.ifcVerification.schema).toBe('IFC4');
    expect(model.ifcVerification.storeyCount).toBe(3);
    expect(model.mep.segments.length).toBeGreaterThan(0);
    expect(model.ifcStepContent.match(/'Pset_VantoMepCommon'/g)).toHaveLength(model.mep.segments.length);
    const lines = model.ifcStepContent.split('\n');
    expect(lines.find(line => line.includes('=IFCCOSTSCHEDULE('))).toContain('.ESTIMATE.,$,$,$');
    const spaceRefs = lines.filter(line => line.includes('=IFCSPACE(')).map(line => line.split('=')[0]);
    expect(spaceRefs.length).toBeGreaterThan(0);
    const related = (type: string) => lines.filter(line => line.includes('=' + type + '('))
      .flatMap(line => line.match(/#\d+/g) ?? []);
    const contained = new Set(related('IFCRELCONTAINEDINSPATIALSTRUCTURE'));
    const aggregated = related('IFCRELAGGREGATES');
    for (const ref of spaceRefs) {
      expect(contained.has(ref!)).toBe(false);
      expect(aggregated.filter(child => child === ref)).toHaveLength(1);
    }
    for (const seg of model.mep.segments) {
      expect(model.elements.find(el => el.id === seg.id)?.psets.Pset_VantoMepCommon)
        .toMatchObject({ ElementId: seg.id, Discipline: seg.discipline, System: seg.systemName });
    }
  });

  it('21. increases IDS bimScore after auto-reroute to >= 85 Emerald badge', async () => {
    const b = createSampleBuilding(4, 3200);
    const before = await buildFederatedBimModel({ building: b, rerouteClashes: false, useIfcOpenShell: false });
    const after = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    expect(after.idsAudit.bimScore).toBeGreaterThanOrEqual(before.idsAudit.bimScore);
    expect(after.idsAudit.bimScore).toBeGreaterThanOrEqual(85);
    expect(after.idsAudit.badgeColor).toBe('emerald');
    expect(after.rerouteSummary.hardClashesAfter).toBe(0);
    expect(after.idsAudit.checks).toHaveLength(5);
    expect(after.metrics.routingIntegrity).toMatchObject({
      lostConnectionIds: [], gravitySlopeDeficitIds: [],
    });
  });

  it('22. auditIdsCompliance penalizes clashes and rewards coordinated 0-clash states accurately', async () => {
    const b = createSampleBuilding(2, 3200);
    const m = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    const penalized = auditIdsCompliance({
      storeysCount: m.storeys.length,
      elements: m.elements,
      mep: m.mep,
      clashes: [
        ...Array.from({ length: 8 }, (_, idx) => ({
          id: `C-${idx}`,
          code: `C-${idx}`,
          severity: 'HARD' as const,
          pairKind: 'MEP_VS_BEAM' as const,
          storyIndex: 0,
          storyName: 'Ground',
          elementAId: 'A',
          elementAName: 'A',
          elementADiscipline: 'PLUMBING' as const,
          elementBId: 'B',
          elementBName: 'B',
          elementBDiscipline: 'STRUCT' as const,
          overlapMm: [20, 20, 20] as const,
          centerMm: [1000, 1000, 2700] as const,
          clearanceMm: -20,
          requiredClearanceMm: 35,
          description: 'Clash',
          suggestedFix: 'Fix',
        })),
      ],
      minHeadroomMm: 2250,
      boq5d: m.boq5d,
      ifcVerification: m.ifcVerification,
    });
    expect(penalized.bimScore).toBeLessThan(m.idsAudit.bimScore - 15);
  });

  it('23. handles curved-wall building topologies cleanly without crash or NaN geometry', async () => {
    const curvedBldg = createSampleBuilding(3, 3200, true);
    const model = await buildFederatedBimModel({
      building: curvedBldg,
      rerouteClashes: true,
      useIfcOpenShell: false,
    });
    expect(model.elements.length).toBeGreaterThan(20);
    expect(model.rerouteSummary.hardClashesAfter).toBe(0);
    expect(Number.isFinite(model.boq5d.totalProjectCost)).toBe(true);
    expect(model.idsAudit.bimScore).toBeGreaterThanOrEqual(85);
  });

  it('24. re-imports generated .ifc via parseExternalIfc (@ifc-lite/sdk offline + IfcOpenShell if live)', async () => {
    const b = createSampleBuilding(2, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: true });
    const imported = await parseExternalIfc('skyline.ifc', model.ifcStepContent);
    expect(imported.schema).toBe('IFC4');
    expect(imported.entityCount).toBeGreaterThan(20);
    expect(imported.storeys.length).toBeGreaterThanOrEqual(2);
    expect(imported.elements.length).toBeGreaterThan(5);
    expect(Object.keys(imported.classCounts).length).toBeGreaterThan(2);
  });

  it('25. verifies structural steel & concrete quantities match Stage P BOQ in 5D BOQ', async () => {
    const b = createSampleBuilding(3, 3200);
    const { derived, structural } = await analyzeBuilding(b);
    const mep = buildMepSystem3D(b, derived);
    const elements = collectFederatedBimElements(b, structural, mep);
    const boq = build5dBoqSummary(elements, structural, mep, 'INR');
    const concItem = boq.items.find(i => i.itemCode === 'STR-01');
    const steelItem = boq.items.find(i => i.itemCode === 'STR-02');
    expect(concItem?.quantity).toBeCloseTo(structural.concreteM3, 1);
    expect(steelItem?.quantity).toBeCloseTo(structural.steelMt, 1);
  });

  it('26. creates IfcOpenShell IFC4 STEP when Python microservice is reachable on port 8100', async () => {
    let solverUp = false;
    try {
      const r = await fetch('http://127.0.0.1:8100/health');
      const d = (await r.json()) as { ifcopenshellAvailable?: boolean };
      solverUp = Boolean(r.ok && d.ifcopenshellAvailable);
    } catch {
      solverUp = false;
    }
    const b = createSampleBuilding(2, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: true });
    expect(model.ifcVerification.ifcLiteVerified).toBe(true);
    expect(model.ifcVerification.completeness).toBe('complete');
    if (solverUp) {
      expect(model.ifcVerification.compilerEngine).toBe('ifcopenshell');
    }
  });

  it('27. assigns every IFC element non-zero physical volume and valid bounding box min <= max', async () => {
    const b = createSampleBuilding(2, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    for (const el of model.elements) {
      expect(el.minMm[0]).toBeLessThan(el.maxMm[0]);
      expect(el.minMm[1]).toBeLessThan(el.maxMm[1]);
      expect(el.minMm[2]).toBeLessThan(el.maxMm[2]);
      expect(el.volumeM3).toBeGreaterThan(0);
    }
  });

  it('28. checks single-floor bungalow building produces valid plumbing, electrical, HVAC, fire schedules', async () => {
    const bungalow = createSampleBuilding(1, 3200);
    const model = await buildFederatedBimModel({ building: bungalow, rerouteClashes: true, useIfcOpenShell: false });
    expect(model.storeys).toHaveLength(1);
    expect(model.mep.schedules.plumbing.ugwtCapacityLiters).toBeGreaterThanOrEqual(5000);
    expect(model.mep.schedules.electrical.risingMainBusbarRatingA).toBeGreaterThanOrEqual(160);
    expect(model.mep.schedules.fire.hydrantValveCount).toBeGreaterThanOrEqual(1);
    expect(model.rerouteSummary.hardClashesAfter).toBe(0);
  });

  it('29. computes non-empty Staircase Pressurization Fan equipment on G+3 (>=4 story) towers', async () => {
    const tower = createSampleBuilding(4, 3200);
    const { derived } = await analyzeBuilding(tower);
    const mep = buildMepSystem3D(tower, derived);
    expect(mep.schedules.fire.pressurizationFansCount).toBeGreaterThanOrEqual(1);
    expect(mep.equipment.some(e => e.kind === 'STAIR_PRESSURIZATION_FAN')).toBe(true);
  });

  it('30. produces valid BCF 2.1 Zip with per-clash CameraViewPoint & Component AuthoringToolId', async () => {
    const b = createSampleBuilding(3, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: false, useIfcOpenShell: false });
    // A clean model has no viewpoint. Inject an explicit service crossing so
    // the BCF test never depends on an unrelated routing defect.
    const frame = model.structuralEvaluation!;
    const beam = frame.structural3dModel.concreteElements.find(e => e.memberType === 'BEAM')!;
    const [x, y, z] = beam.minMm;
    const clashes = detectBimClashes([{ ...model.mep.segments[0]!, id: 'BCF_TEST_RUN',
      storyIndex: beam.storyIndex, startMm: [x, y, z + 50], endMm: [beam.maxMm[0], beam.maxMm[1], z + 50],
    }], frame);
    const firstClash = clashes.find(c => c.elementBId === beam.id)!;
    expect(firstClash).toBeDefined();
    const bcf = exportClashesToBcfZip(clashes, b.name).toString('utf8');
    expect(bcf).toContain(firstClash.elementAId);
    expect(bcf).toContain(firstClash.elementBId);
    expect(bcf).toContain('<CameraViewPoint>');
  });

  it('31. validates every BIM element carries non-empty material string & Pset_* dictionary', async () => {
    const b = createSampleBuilding(2, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    for (const el of model.elements) {
      expect(el.material.trim().length).toBeGreaterThan(2);
      expect(Object.keys(el.psets).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('32. preserves 6-discipline BOQ cost share sum cleanly around 100%', async () => {
    const b = createSampleBuilding(3, 3200);
    const model = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: false });
    const shareSum = model.boq5d.subtotals.reduce((acc, s) => acc + s.sharePct, 0);
    expect(shareSum).toBeGreaterThan(99.5);
    expect(shareSum).toBeLessThan(100.5);
  });
});
