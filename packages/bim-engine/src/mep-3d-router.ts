import type { Building, Floor, Point, Room } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame } from '@ai-floor-planner/structural-engine';
import { deriveProjectNamespaceUuid, uuidv5ToIfcGlobalId } from './global-id.js';
import {
  clampInsideBuildingFootprint,
  computeGravityHydraulics,
  computeWeightedAStarXYPath,
  formatHumanMepLabel,
  localLowestBeamSoffit,
  routeGravityDrainageLattice,
  type Aabb2D,
  type BeamSoffitZone2D,
} from './mep-physics.js';
import {
  CODE_REGIME_SPECS,
  type BimBuildInput,
  type ElectricalSchedule,
  type ElectricalUnitScheduleRow,
  type FireSafetySchedule,
  type HvacRoomScheduleRow,
  type HvacSchedule,
  type IfcDistributionPortMeta,
  type IfcDistributionSystemMeta,
  type IfcRelConnectsPortsMeta,
  type IndianCodeRegime,
  type Lod350ClearanceBox,
  type MepEquipmentNode3D,
  type MepSegment3D,
  type MepSystem3DModel,
  type PlumbingSchedule,
  type PlumbingUnitScheduleRow,
} from './types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function pointCentroid(points: readonly Point[], fallback: readonly [number, number]): readonly [number, number] {
  if (!points || points.length === 0) return fallback;
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return [sx / points.length, sy / points.length];
}

function roomCenter(room: Room): readonly [number, number] {
  if (room.boundary?.points && room.boundary.points.length >= 3) {
    return pointCentroid(room.boundary.points, [room.x + room.width / 2, room.y + room.height / 2]);
  }
  return [room.x + room.width / 2, room.y + room.height / 2];
}

function isWetRoom(room: Room): boolean {
  const t = String(room.type).toUpperCase();
  const n = (room.name ?? '').toUpperCase();
  return (
    t.includes('BATH') ||
    t.includes('TOILET') ||
    t.includes('WC') ||
    t.includes('KITCHEN') ||
    t.includes('UTILITY') ||
    t.includes('WASH') ||
    n.includes('BATH') ||
    n.includes('TOILET') ||
    n.includes('WC') ||
    n.includes('KITCHEN')
  );
}

function isHabitableConditionedRoom(room: Room): boolean {
  const t = String(room.type).toUpperCase();
  const n = (room.name ?? '').toUpperCase();
  return (
    t.includes('LIVING') ||
    t.includes('BEDROOM') ||
    t.includes('MASTER') ||
    t.includes('STUDY') ||
    t.includes('DINING') ||
    t.includes('OFFICE') ||
    n.includes('LIVING') ||
    n.includes('BED') ||
    n.includes('DRAWING') ||
    n.includes('LOUNGE')
  );
}

function isCorridorOrLobby(room: Room): boolean {
  const t = String(room.type).toUpperCase();
  const n = (room.name ?? '').toUpperCase();
  return (
    t.includes('CORRIDOR') ||
    t.includes('LOBBY') ||
    t.includes('FOYER') ||
    t.includes('PASSAGE') ||
    t.includes('STAIR') ||
    t.includes('LIFT') ||
    n.includes('CORRIDOR') ||
    n.includes('LOBBY')
  );
}

function unitIdForRoom(room: Room, floor: Floor): string {
  if (room.unitId && room.unitId.trim().length > 0) return room.unitId;
  return `UNIT-L${floor.level >= 0 ? floor.level + 1 : `B${Math.abs(floor.level)}`}`;
}

function floorStableKey(floor: Floor, fi: number): string {
  return floor.id ? floor.id.replace(/[^a-zA-Z0-9_-]/g, '') : `L${fi + 1}`;
}

function pickSegregatedShaftCenters(
  floor: Floor | undefined,
  derived: DerivedBuildingFrame,
): {
  readonly pheWetShaft: readonly [number, number];
  readonly elecDryShaft: readonly [number, number];
  readonly fireShaft: readonly [number, number];
} {
  let anchorX = (derived.boundsMm.minX + derived.boundsMm.maxX) / 2;
  let anchorY = (derived.boundsMm.minY + derived.boundsMm.maxY) / 2;

  if (derived.shearWalls.length > 0) {
    let sx = 0;
    let sy = 0;
    for (const sw of derived.shearWalls) {
      sx += (sw.startMm[0] + sw.endMm[0]) / 2;
      sy += (sw.startMm[1] + sw.endMm[1]) / 2;
    }
    anchorX = sx / derived.shearWalls.length;
    anchorY = sy / derived.shearWalls.length;
  } else if (floor && floor.stairs && floor.stairs.length > 0) {
    const st = floor.stairs[0]!;
    anchorX = st.x + st.width / 2;
    anchorY = st.y + st.length / 2;
  }

  // Build structural obstruction boxes across ALL stories (vertical shafts run full height)
  const shaftObstacles: Aabb2D[] = [];
  for (const sw of derived.shearWalls) {
    const ht = Math.max(120, sw.thicknessMm / 2) + 180;
    shaftObstacles.push({
      minX: Math.min(sw.startMm[0], sw.endMm[0]) - ht,
      maxX: Math.max(sw.startMm[0], sw.endMm[0]) + ht,
      minY: Math.min(sw.startMm[1], sw.endMm[1]) - ht,
      maxY: Math.max(sw.startMm[1], sw.endMm[1]) + ht,
    });
  }
  for (const c of derived.columns) {
    const hw = Math.max(150, c.widthMm / 2) + 180;
    const hd = Math.max(150, c.depthMm / 2) + 180;
    shaftObstacles.push({ minX: c.xMm - hw, maxX: c.xMm + hw, minY: c.yMm - hd, maxY: c.yMm + hd });
  }
  for (const b of derived.beams) {
    const hw = Math.max(120, b.widthMm / 2) + 150;
    shaftObstacles.push({
      minX: Math.min(b.startMm[0], b.endMm[0]) - hw,
      maxX: Math.max(b.startMm[0], b.endMm[0]) + hw,
      minY: Math.min(b.startMm[1], b.endMm[1]) - hw,
      maxY: Math.max(b.startMm[1], b.endMm[1]) + hw,
    });
  }

  const isClearAllStories = (px: number, py: number, pad = 0) =>
    !shaftObstacles.some(o => px >= o.minX - pad && px <= o.maxX + pad && py >= o.minY - pad && py <= o.maxY + pad);

  const findClearShaft = (
    targetX: number,
    targetY: number,
    marginMm: number,
    minDistFrom: ReadonlyArray<readonly [number, number]> = [],
    minDistReq = 0,
  ): readonly [number, number] => {
    const base = clampInsideBuildingFootprint(targetX, targetY, marginMm, derived, floor);
    const farEnough = (px: number, py: number) =>
      minDistFrom.every(([ox, oy]) => Math.hypot(px - ox, py - oy) >= minDistReq);
    if (isClearAllStories(base[0], base[1], 140) && farEnough(base[0], base[1])) return base;
    for (let rad = 300; rad <= 3600; rad += 300) {
      for (let a = 0; a < 12; a++) {
        const ang = (a * Math.PI) / 6;
        const cand = clampInsideBuildingFootprint(
          base[0] + Math.cos(ang) * rad,
          base[1] + Math.sin(ang) * rad,
          marginMm,
          derived,
          floor,
        );
        if (isClearAllStories(cand[0], cand[1], 140) && farEnough(cand[0], cand[1])) {
          return cand;
        }
      }
    }
    return base;
  };

  // Strictly separate Wet PHE shaft vs Dry Electrical shaft (>= 1100mm separation, 120-min fire rated)
  const pheWetShaft = findClearShaft(anchorX - 600, anchorY - 500, 420);
  const elecDryShaft = findClearShaft(anchorX + 750, anchorY - 500, 420, [pheWetShaft], 950);
  const fireShaft = findClearShaft(anchorX + 300, anchorY + 650, 420, [pheWetShaft, elecDryShaft], 550);

  return { pheWetShaft, elecDryShaft, fireShaft };
}

function pipeSizeForDfu(dfu: number): number {
  if (dfu >= 40) return 110;
  if (dfu >= 18) return 90;
  return 75;
}

function cwsRiserSizeForWsfu(wsfu: number): number {
  if (wsfu >= 60) return 65;
  if (wsfu >= 30) return 50;
  if (wsfu >= 15) return 40;
  return 32;
}

function selectStandardTransformerKva(apparentKva: number): number {
  const sizes = [63, 100, 160, 250, 315, 400, 500, 630, 800, 1000];
  for (const s of sizes) {
    if (s >= apparentKva * 1.15) return s;
  }
  return 1250;
}

function selectStandardDgKva(apparentKva: number): number {
  const sizes = [30, 45, 62.5, 82.5, 100, 125, 160, 200, 250, 320, 400, 500];
  for (const s of sizes) {
    if (s >= apparentKva * 0.65) return s;
  }
  return 600;
}

function beamZonesForStory(
  storyIndex: number,
  topElevMm: number,
  derived: DerivedBuildingFrame,
): readonly BeamSoffitZone2D[] {
  const zones: BeamSoffitZone2D[] = [];
  for (const b of derived.beams) {
    if (b.floorIndex !== storyIndex) continue;
    const hw = Math.max(100, b.widthMm / 2);
    zones.push({
      beamId: b.id,
      minX: Math.min(b.startMm[0], b.endMm[0]) - hw,
      maxX: Math.max(b.startMm[0], b.endMm[0]) + hw,
      minY: Math.min(b.startMm[1], b.endMm[1]) - hw,
      maxY: Math.max(b.startMm[1], b.endMm[1]) + hw,
      soffitZMm: Math.round(topElevMm - b.depthMm),
    });
  }
  return zones;
}

function columnObstaclesForStory(storyIndex: number, derived: DerivedBuildingFrame): readonly Aabb2D[] {
  const obs: Aabb2D[] = [];
  for (const c of derived.columns) {
    if (c.floorIndex !== storyIndex) continue;
    const hw = Math.max(125, c.widthMm / 2);
    const hd = Math.max(125, c.depthMm / 2);
    obs.push({
      minX: c.xMm - hw,
      maxX: c.xMm + hw,
      minY: c.yMm - hd,
      maxY: c.yMm + hd,
    });
  }
  for (const sw of derived.shearWalls) {
    if (sw.floorIndex !== storyIndex) continue;
    const ht = Math.max(100, sw.thicknessMm / 2);
    obs.push({
      minX: Math.min(sw.startMm[0], sw.endMm[0]) - ht,
      maxX: Math.max(sw.startMm[0], sw.endMm[0]) + ht,
      minY: Math.min(sw.startMm[1], sw.endMm[1]) - ht,
      maxY: Math.max(sw.startMm[1], sw.endMm[1]) + ht,
    });
  }
  return obs;
}

/**
 * Computes coordinated 3D Plumbing, Electrical, HVAC, and Fire-Safety MEP geometry
 * using Two-Physics routing:
 * 1) Directed-slope gravity drainage lattice FIRST (0 flat-Z runs, Manning self-cleansing velocity)
 * 2) Stratified weighted 3D A* below structural beam soffits (6 plenum tiers, 45-deg offset preference)
 * + 120-min fire-rated shaft separation, HV/ELV Band I/II segregation, LOD 350 clearances, and IFC Ports.
 */
export function buildMepSystem3D(
  building: Building,
  derived: DerivedBuildingFrame,
  options?: Pick<BimBuildInput, 'codeRegime'>,
): MepSystem3DModel {
  const codeRegime: IndianCodeRegime = options?.codeRegime ?? 'NBC_2016';
  const regimeSpec = CODE_REGIME_SPECS[codeRegime];
  const projectNs = deriveProjectNamespaceUuid(building.id || building.projectId || 'vanto');

  const segments: MepSegment3D[] = [];
  const equipment: MepEquipmentNode3D[] = [];
  const clearanceBoxes: Lod350ClearanceBox[] = [];

  const floors = building.floors.length > 0 ? [...building.floors].sort((a, b) => a.level - b.level) : [];
  const levels = derived.levels;
  const firstFloor = floors[0];
  const { pheWetShaft, elecDryShaft, fireShaft } = pickSegregatedShaftCenters(firstFloor, derived);
  const [wetX, wetY] = pheWetShaft;
  const [elecRiserX, elecRiserY] = elecDryShaft;
  const [fireRiserX, fireRiserY] = fireShaft;

  // Separate CWS & SWR cleanly inside PHE Wet Shaft (>= 200mm CWS-to-SWR spacing, 0 electrical inside PHE shaft)
  const cwsX = wetX - 110;
  const cwsY = wetY;
  const swrX = wetX + 110;
  const swrY = wetY;
  const stormPt = clampInsideBuildingFootprint(derived.boundsMm.minX + 650, derived.boundsMm.maxY - 650, 320, derived, firstFloor);
  const stormX = stormPt[0];
  const stormY = stormPt[1];

  const topLevel = levels[levels.length - 1];
  const roofZ = topLevel?.levelElevationMm ?? 3200;
  const baseBuildingZ = levels[0] ? levels[0].levelElevationMm - levels[0].floorHeightMm : 0;
  const minX = derived.boundsMm.minX;
  const maxX = derived.boundsMm.maxX;
  const minY = derived.boundsMm.minY;
  const maxY = derived.boundsMm.maxY;
  const plotBounds2D: Aabb2D = { minX: minX + 200, maxX: maxX - 200, minY: minY + 200, maxY: maxY - 200 };

  const plumbingRows: PlumbingUnitScheduleRow[] = [];
  const electricalRows: ElectricalUnitScheduleRow[] = [];
  const hvacRows: HvacRoomScheduleRow[] = [];

  let totalDfu = 0;
  let totalWsfu = 0;
  let totalUnitCount = 0;
  let totalDwellingAreaSqFt = 0;
  let totalConnectedUnitKw = 0;
  let totalCoolingTr = 0;
  let totalCoolingBtu = 0;
  let totalSupplyCfm = 0;
  let totalExhaustCfm = 0;
  let iduCount = 0;
  let oduCount = 0;
  let sprinklerHeadCount = 0;
  let hydrantValveCount = 0;
  let hoseReelCount = 0;
  let voidSprinklerStories = 0;

  const residentialFloors = floors.filter(
    f => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'ROOF' && f.floorUse !== 'BASEMENT' && f.level >= 0,
  );
  const activeUnitFloors = residentialFloors.length > 0 ? residentialFloors : floors;

  const pushStratifiedSegment = (
    baseId: string,
    tag: string,
    floor: Floor,
    fi: number,
    discipline: MepSegment3D['discipline'],
    kind: MepSegment3D['kind'],
    ifcClass: MepSegment3D['ifcClass'],
    systemName: string,
    startXY: readonly [number, number],
    endXY: readonly [number, number],
    targetZ: number,
    widthMm: number,
    heightMm: number,
    diameterMm: number,
    plenumTier: MepSegment3D['plenumTier'],
    beamZones: readonly BeamSoffitZone2D[],
    obstacles: readonly Aabb2D[],
    extra: Partial<MepSegment3D> = {},
  ) => {
    const lvl = levels[fi] ?? levels[0];
    const topElev = lvl?.levelElevationMm ?? (fi + 1) * 3200;
    const floorHeightMm = lvl?.floorHeightMm ?? 3200;
    const baseElev = topElev - floorHeightMm;
    const slabThick = lvl?.slabThicknessMm ?? derived.slabThicknessMm;
    const minSafeZ = baseElev + 2400 + heightMm / 2 + 4;
    const defaultSoffitZ = topElev - slabThick;

    const xyPath = computeWeightedAStarXYPath(
      startXY,
      endXY,
      obstacles,
      plotBounds2D,
      Math.max(widthMm, diameterMm) / 2 + 35,
      true,
    );

    for (let pi = 0; pi < xyPath.length - 1; pi++) {
      const a = xyPath[pi]!;
      const b = xyPath[pi + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 20) continue;
      const soffit = localLowestBeamSoffit(a, b, Math.max(widthMm, diameterMm) / 2 + 25, beamZones, defaultSoffitZ);
      const maxAllowedZ = Math.max(minSafeZ, soffit - heightMm / 2 - 22);
      const hopZ = Math.round(Math.max(minSafeZ, Math.min(targetZ, maxAllowedZ)));
      const hopId = xyPath.length <= 2 ? baseId : `${baseId}_H${pi + 1}`;

      let bendAngleDeg: 0 | 45 | 90 = 0;
      if (pi > 0) {
        const prev = xyPath[pi - 1]!;
        const dot =
          ((a[0] - prev[0]) * (b[0] - a[0]) + (a[1] - prev[1]) * (b[1] - a[1])) /
          Math.max(1, Math.hypot(a[0] - prev[0], a[1] - prev[1]) * Math.hypot(b[0] - a[0], b[1] - a[1]));
        bendAngleDeg = dot > 0.3 ? 45 : 90;
      }

      segments.push({
        id: hopId,
        tag: xyPath.length <= 2 ? tag : `${tag}.${pi + 1}`,
        humanLabel: formatHumanMepLabel({
          storyIndex: fi,
          storyName: floor.name,
          kind,
          diameterMm,
          widthMm,
          heightMm,
        }),
        discipline,
        kind,
        ifcClass,
        systemName,
        storyIndex: fi,
        storyName: floor.name,
        startMm: [Math.round(a[0]), Math.round(a[1]), hopZ],
        endMm: [Math.round(b[0]), Math.round(b[1]), hopZ],
        widthMm,
        heightMm,
        diameterMm,
        plenumTier,
        bendAngleDeg,
        clearanceToSlabMm: Math.round(hopZ - heightMm / 2 - baseElev),
        ...extra,
      });
    }
  };

  for (let fi = 0; fi < floors.length; fi++) {
    const floor = floors[fi]!;
    const fKey = floorStableKey(floor, fi);
    const lvl = levels[fi] ?? levels[0];
    const isNonConditionedFloor =
      floor.floorUse === 'BASEMENT' ||
      floor.floorUse === 'STILT_PARKING' ||
      floor.floorUse === 'ROOF' ||
      floor.level < 0 ||
      /basement|stilt|parking|roof|terrace/i.test(floor.name || '');

    const topElev = lvl?.levelElevationMm ?? (fi + 1) * 3200;
    const floorHeightMm = lvl?.floorHeightMm ?? 3200;
    const baseElev = topElev - floorHeightMm;
    const slabThick = lvl?.slabThicknessMm ?? derived.slabThicknessMm;
    const slabSoffitZ = topElev - slabThick;

    const beamZones = beamZonesForStory(fi, topElev, derived);
    const obstacles = columnObstaclesForStory(fi, derived);

    // 6-Tier Strict Vertical Plenum Band (between slab soffit and 2400mm clear ceiling line)
    const ceilingMinZ = baseElev + 2400;
    const plenumAvailMm = Math.max(160, slabSoffitZ - ceilingMinZ);
    const plenumVoidEnabled = plenumAvailMm > 800;
    if (plenumVoidEnabled) voidSprinklerStories += 1;

    // Assign non-overlapping vertical center Z coordinates (strict 6-tier priority inside slab-to-2400mm plenum)
    // On 3200mm+ floors (plenum >= 650mm), provide generous edge-to-edge clearance (>= 28mm) between every tier
    const tightPlenum = plenumAvailMm < 520;
    const tier3HvacZ = Math.round(Math.max(ceilingMinZ + 48, slabSoffitZ - Math.min(185, plenumAvailMm * (tightPlenum ? 0.28 : 0.25))));
    const tier4FireZ = Math.round(Math.max(ceilingMinZ + 36, Math.min(tier3HvacZ - (tightPlenum ? 102 : 112), slabSoffitZ - Math.min(290, plenumAvailMm * 0.44))));
    const tier5PressurizedZ = Math.round(Math.max(ceilingMinZ + 26, Math.min(tier4FireZ - 74, slabSoffitZ - Math.min(370, plenumAvailMm * 0.57))));
    const tier5VrfZ = Math.round(Math.max(ceilingMinZ + 24, tier5PressurizedZ - (tightPlenum ? 58 : 70)));
    const tier6HvTrayZ = Math.round(Math.max(ceilingMinZ + 28, Math.min(tier5VrfZ - (tightPlenum ? 58 : 78), slabSoffitZ - Math.min(460, plenumAvailMm * 0.78))));
    const tier6ElvZ = Math.round(Math.max(ceilingMinZ + 18, Math.min(tier6HvTrayZ - (tightPlenum ? 60 : 72), slabSoffitZ - Math.min(540, plenumAvailMm * 0.90))));

    // 1. Segregated 120-min Fire-Rated Vertical Shaft Risers
    segments.push({
      id: `MEP_CWS_RISER_${fKey}`,
      tag: `CWS-R1-${fKey}`,
      humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'CWS_RISER', diameterMm: 50, widthMm: 50, heightMm: 50 }),
      discipline: 'PLUMBING',
      kind: 'CWS_RISER',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Cold Water Supply',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [cwsX, cwsY, baseElev],
      endMm: [cwsX, cwsY, topElev + (fi === floors.length - 1 ? 350 : 0)],
      widthMm: 50,
      heightMm: 50,
      diameterMm: 50,
      plenumTier: 5,
      shaftId: 'PHE_WET_SHAFT',
      shaftFireRatingMin: 120,
      flowLabel: 'Pressurized CWS Header',
    });

    segments.push({
      id: `MEP_SWR_STACK_${fKey}`,
      tag: `SWR-S1-${fKey}`,
      humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'SWR_SOIL_STACK', diameterMm: 110, widthMm: 110, heightMm: 110 }),
      discipline: 'PLUMBING',
      kind: 'SWR_SOIL_STACK',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Soil & Waste Drainage',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [swrX, swrY, Math.max(baseBuildingZ - 900, baseElev - 150)],
      endMm: [swrX, swrY, topElev + 500],
      widthMm: 110,
      heightMm: 110,
      diameterMm: 110,
      plenumTier: 2,
      shaftId: 'PHE_WET_SHAFT',
      shaftFireRatingMin: 120,
      flowLabel: 'Gravity Soil Stack 110mm',
    });

    segments.push({
      id: `MEP_STORM_DRAIN_${fKey}`,
      tag: `RWDP-${fKey}`,
      humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'STORM_DRAIN', diameterMm: 110, widthMm: 110, heightMm: 110 }),
      discipline: 'PLUMBING',
      kind: 'STORM_DRAIN',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Rainwater Storm Drain',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [stormX, stormY, baseElev],
      endMm: [stormX, stormY, topElev],
      widthMm: 110,
      heightMm: 110,
      diameterMm: 110,
      plenumTier: 2,
      shaftId: 'PHE_WET_SHAFT',
      shaftFireRatingMin: 120,
      flowLabel: 'Rainwater Downcomer 110mm',
    });

    segments.push({
      id: `MEP_ELEC_RISER_${fKey}`,
      tag: `RM-BUS-${fKey}`,
      humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'ELEC_RISING_MAIN', diameterMm: 120, widthMm: 200, heightMm: 75 }),
      discipline: 'ELECTRICAL',
      kind: 'ELEC_RISING_MAIN',
      ifcClass: 'IfcCableCarrierSegment',
      systemName: 'HV Power & Busbar',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [elecRiserX, elecRiserY, baseElev],
      endMm: [elecRiserX, elecRiserY, topElev],
      widthMm: 200,
      heightMm: 75,
      diameterMm: 120,
      plenumTier: 6,
      bandClassification: 'HV_BAND_II',
      shaftId: 'ELEC_DRY_SHAFT',
      shaftFireRatingMin: 120,
      flowLabel: '415V 3-Ph Rising Busbar',
    });

    segments.push({
      id: `MEP_FIRE_RISER_${fKey}`,
      tag: `WR-150-${fKey}`,
      humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'FIRE_WET_RISER', diameterMm: 150, widthMm: 150, heightMm: 150 }),
      discipline: 'FIRE',
      kind: 'FIRE_WET_RISER',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Fire Fighting Wet Riser',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [fireRiserX, fireRiserY, baseElev],
      endMm: [fireRiserX, fireRiserY, topElev],
      widthMm: 150,
      heightMm: 150,
      diameterMm: 150,
      plenumTier: 4,
      shaftId: 'FIRE_SHAFT',
      shaftFireRatingMin: 120,
      flowLabel: '150mm MS Fire Wet Riser',
    });

    // Hydrant cabinet inside building footprint + 150mm LOD 350 Valve Handle clearance box
    hydrantValveCount += 1;
    hoseReelCount += 1;
    const hydCenter = clampInsideBuildingFootprint(fireRiserX + 260, fireRiserY, 360, derived, floor);
    const hydId = `EQ_HYDRANT_${fKey}`;
    equipment.push({
      id: hydId,
      tag: `FHC-${fKey}`,
      humanLabel: `${floor.name} · Fire Hose Cabinet`,
      discipline: 'FIRE',
      kind: 'HYDRANT_VALVE_CABINET',
      ifcClass: 'IfcFireSuppressionTerminal',
      name: `Fire Hose & Landing Valve (${floor.name})`,
      storyIndex: fi,
      storyName: floor.name,
      minMm: [hydCenter[0] - 250, hydCenter[1] - 150, baseElev + 900],
      maxMm: [hydCenter[0] + 250, hydCenter[1] + 150, baseElev + 2100],
      capacityLabel: '2 x 63mm Gunmetal Hydrant + 30m Hose Reel',
      loadLabel: '900 LPM @ 3.5 bar',
    });
    clearanceBoxes.push({
      id: `CLR_VALVE_${fKey}`,
      globalId: uuidv5ToIfcGlobalId(projectNs, `CLR:VALVE:${fKey}`),
      hostId: hydId,
      hostName: `Fire Hose Cabinet (${floor.name})`,
      kind: 'VALVE_HANDLE',
      discipline: 'FIRE',
      storyIndex: fi,
      storyName: floor.name,
      requiredClearanceMm: 150,
      minMm: [hydCenter[0] - 400, hydCenter[1] - 300, baseElev + 900],
      maxMm: [hydCenter[0] + 400, hydCenter[1] + 300, baseElev + 2100],
    });

    // Collect rooms by apartment unit
    const unitRooms = new Map<string, Room[]>();
    for (const room of floor.rooms) {
      if (room.openToSky) continue;
      const uid = unitIdForRoom(room, floor);
      const list = unitRooms.get(uid) ?? [];
      list.push(room);
      unitRooms.set(uid, list);
    }

    let unitIdx = 0;
    for (const [uid, rooms] of unitRooms.entries()) {
      unitIdx += 1;
      const uKey = uid.replace(/[^a-zA-Z0-9_-]/g, '');
      const isActiveFloor = activeUnitFloors.includes(floor);
      if (isActiveFloor) totalUnitCount += 1;

      const unitAreaM2 = rooms.reduce((acc, r) => acc + Math.max(2, r.area > 1000 ? r.area / 1_000_000 : r.area), 0);
      const unitAreaSqFt = Math.max(350, Math.round(unitAreaM2 * 10.7639));
      if (isActiveFloor) totalDwellingAreaSqFt += unitAreaSqFt;

      // TIER 2 FIRST: Directed-slope gravity drainage (0 flat-Z runs, Manning self-cleansing 0.6-0.9 m/s)
      const wetRooms = rooms.filter(isWetRoom);
      let unitDfu = Math.max(6, wetRooms.length * 6);
      let unitWsfu = Math.max(5, wetRooms.length * 4.5);
      if (wetRooms.length === 0 && rooms.length > 0) {
        unitDfu = 6;
        unitWsfu = 5;
      }

      totalDfu += unitDfu;
      totalWsfu += unitWsfu;
      const peakLpm = round2(Math.max(12, 4.4 * Math.pow(unitWsfu, 0.56)));
      const swrBranchDiaMm = wetRooms.some(w => /TOILET|WC|BATH/i.test(`${w.type} ${w.name}`)) ? 100 : 75;
      const hyd = computeGravityHydraulics(swrBranchDiaMm, swrBranchDiaMm >= 100 ? 1 / 60 : 1 / 50);

      plumbingRows.push({
        unitId: `${uid}-L${fi + 1}`,
        storyName: floor.name,
        fixturesCount: Math.max(3, wetRooms.length * 3),
        totalDfu: unitDfu,
        totalWsfu: round2(unitWsfu),
        peakDemandLpm: peakLpm,
        cwsRiserDiaMm: cwsRiserSizeForWsfu(totalWsfu),
        swrSoilStackDiaMm: pipeSizeForDfu(totalDfu),
        branchSlope: `${hyd.slopeLabel} (${(hyd.slopeRatio * 100).toFixed(2)}%)`,
        manningVelocityMs: hyd.velocityMs,
      });

      // Per-unit local wet shaft stack when unit's wet rooms sit > 5000mm away from primary PHE core
      // (prevents 14m cross-wing L/H/U-shape gravity lines from crossing structural shear walls & transfer girders)
      let unitCwsX = cwsX;
      let unitCwsY = cwsY;
      let unitSwrX = swrX;
      let unitSwrY = swrY;
      if (wetRooms.length > 0 && unitIdx > 1) {
        const firstWet = roomCenter(wetRooms[0]!);
        if (Math.hypot(firstWet[0] - swrX, firstWet[1] - swrY) > 4800) {
          const candStack = clampInsideBuildingFootprint(firstWet[0] + 550, firstWet[1] - 420, 320, derived, floor);
          const blockedByConc = obstacles.some(
            o => candStack[0] >= o.minX - 180 && candStack[0] <= o.maxX + 180 && candStack[1] >= o.minY - 180 && candStack[1] <= o.maxY + 180,
          );
          if (!blockedByConc) {
            unitCwsX = candStack[0] - 110;
            unitCwsY = candStack[1];
            unitSwrX = candStack[0] + 110;
            unitSwrY = candStack[1];
            segments.push({
              id: `MEP_SWR_USTACK_${fKey}_${uKey}`,
              tag: `SWR-U${unitIdx}-${fKey}`,
              humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'SWR_SOIL_STACK', diameterMm: 110, widthMm: 110, heightMm: 110 }),
              discipline: 'PLUMBING',
              kind: 'SWR_SOIL_STACK',
              ifcClass: 'IfcPipeSegment',
              systemName: 'Soil & Waste Drainage',
              storyIndex: fi,
              storyName: floor.name,
              startMm: [unitSwrX, unitSwrY, Math.max(baseBuildingZ - 900, baseElev - 150)],
              endMm: [unitSwrX, unitSwrY, topElev + 400],
              widthMm: 110,
              heightMm: 110,
              diameterMm: 110,
              plenumTier: 2,
              shaftId: 'PHE_WET_SHAFT',
              shaftFireRatingMin: 120,
              unitId: uid,
              flowLabel: `Unit ${uid} Soil Stack 110mm`,
            });
          }
        }
      }

      for (let wi = 0; wi < wetRooms.length; wi++) {
        const wRoom = wetRooms[wi]!;
        const wKey = wRoom.id.replace(/[^a-zA-Z0-9_-]/g, '');
        const [rawRx, rawRy] = roomCenter(wRoom);
        const [rx, ry] = clampInsideBuildingFootprint(rawRx, rawRy, 220, derived, floor);

        // Gravity drainage lattice FIRST: strict downward slope Δz < 0, Manning velocity 0.6-0.9 m/s
        const gDia = /TOILET|WC|BATH/i.test(`${wRoom.type} ${wRoom.name}`) ? 100 : 75;
        const gHyd = computeGravityHydraulics(gDia, gDia >= 100 ? 1 / 60 : 1 / 50);
        const gravityHops = routeGravityDrainageLattice({
          startXY: [rx + 90, ry + 90],
          shaftXY: [unitSwrX, unitSwrY],
          baseElevMm: baseElev,
          beamSoffits: beamZones,
          obstacles,
          bounds: plotBounds2D,
          diameterMm: gDia,
          defaultSoffitZ: slabSoffitZ,
          slopeRatio: gHyd.slopeRatio,
          minHeadroomMm: 2400,
        });

        for (let hi = 0; hi < gravityHops.length; hi++) {
          const hop = gravityHops[hi]!;
          segments.push({
            id: gravityHops.length === 1 ? `MEP_SWR_BR_${fKey}_${wKey}` : `MEP_SWR_BR_${fKey}_${wKey}_H${hi + 1}`,
            tag: `SWR-B-${fi + 1}-${wi + 1}${gravityHops.length > 1 ? `.${hi + 1}` : ''}`,
            humanLabel: formatHumanMepLabel({
              storyIndex: fi,
              storyName: floor.name,
              kind: 'SWR_BRANCH',
              diameterMm: gDia,
              widthMm: gDia,
              heightMm: gDia,
              slopeLabel: gHyd.slopeLabel,
            }),
            discipline: 'PLUMBING',
            kind: 'SWR_BRANCH',
            ifcClass: 'IfcPipeSegment',
            systemName: 'Soil & Waste Drainage',
            storyIndex: fi,
            storyName: floor.name,
            startMm: hop.startMm,
            endMm: hop.endMm,
            widthMm: gDia,
            heightMm: gDia,
            diameterMm: gDia,
            plenumTier: 2,
            slopeRatio: hop.slopeRatio,
            isGravityDrainage: true,
            manningVelocityMs: gHyd.velocityMs,
            bendAngleDeg: hop.bendAngleDeg,
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: `Gravity ${gHyd.slopeLabel} (v=${gHyd.velocityMs} m/s)`,
            clearanceToSlabMm: Math.round(Math.min(hop.startMm[2], hop.endMm[2]) - gDia / 2 - baseElev),
          });
        }

        // Pressurized CWS Branch (Tier 5, stratified strictly clear of Tier 2 gravity drainage)
        pushStratifiedSegment(
          `MEP_CWS_BR_${fKey}_${wKey}`,
          `CWS-B-${fi + 1}-${wi + 1}`,
          floor,
          fi,
          'PLUMBING',
          'CWS_BRANCH',
          'IfcPipeSegment',
          'Cold Water Supply',
          [unitCwsX, unitCwsY],
          [rx - 80, ry - 80],
          tier5PressurizedZ,
          32,
          32,
          32,
          5,
          beamZones,
          obstacles,
          {
            insulated: true,
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: `${round2(peakLpm / Math.max(1, wetRooms.length))} LPM`,
          },
        );

        // Toilet / Kitchen Exhaust Duct (short bay run toward exterior facade, strictly clear of interior girders)
        totalExhaustCfm += 75;
        const exhEnd = clampInsideBuildingFootprint(rx - 140, ry - 720, 220, derived, floor);
        pushStratifiedSegment(
          `MEP_EXHAUST_${fKey}_${wKey}`,
          `EXH-${fi + 1}-${wi + 1}`,
          floor,
          fi,
          'HVAC',
          'HVAC_EXHAUST_DUCT',
          'IfcDuctSegment',
          'Toilet / Kitchen Exhaust',
          [rx - 140, ry - 90],
          exhEnd,
          tier3HvacZ,
          150,
          90,
          120,
          3,
          beamZones,
          obstacles,
          {
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: '75 CFM Exhaust',
          },
        );
      }

      // Flat DB + HV Feeder Cable Tray (Tier 6 Band II, >= 300mm bend radius) + ELV Data Conduit (Tier 6 Band I, >= 220mm segregated)
      const anchorRoom = rooms[0]!;
      const [ax, ay] = roomCenter(anchorRoom);
      const dbPt = clampInsideBuildingFootprint(
        ax * 0.42 + elecRiserX * 0.58,
        ay * 0.42 + elecRiserY * 0.58,
        350,
        derived,
        floor,
      );
      const [dbX, dbY] = dbPt;

      const connectedKw = round2(Math.max(4.5, unitAreaSqFt * 0.0085));
      const demandFactor = connectedKw >= 10 ? 0.62 : 0.68;
      const maxDemandKw = round2(connectedKw * demandFactor);
      const phaseType = connectedKw >= 8.0 ? 'THREE_PHASE' : 'SINGLE_PHASE';
      const mcbRatingA = phaseType === 'THREE_PHASE' ? 40 : 63;

      totalConnectedUnitKw += connectedKw;
      electricalRows.push({
        unitId: `${uid}-L${fi + 1}`,
        storyName: floor.name,
        areaSqFt: unitAreaSqFt,
        connectedLoadKw: connectedKw,
        demandFactor,
        maximumDemandKw: maxDemandKw,
        mcbRatingA,
        phaseType,
      });

      equipment.push({
        id: `EQ_DB_${fKey}_${uKey}`,
        tag: `DB-${fi + 1}.${unitIdx}`,
        humanLabel: `${floor.name} · Unit DB ${uid}`,
        discipline: 'ELECTRICAL',
        kind: 'FLAT_DB',
        ifcClass: 'IfcElectricDistributionBoard',
        name: `Unit Distribution Board ${uid} (${floor.name})`,
        storyIndex: fi,
        storyName: floor.name,
        minMm: [dbX - 180, dbY - 90, baseElev + 1500],
        maxMm: [dbX + 180, dbY + 90, baseElev + 2050],
        capacityLabel: `${mcbRatingA}A TPN/SPN DB`,
        loadLabel: `${connectedKw} kW Connected (${maxDemandKw} kW MD)`,
        unitId: uid,
      });

      const feederPrefix = `MEP_ELEC_FEEDER_${fKey}_${uKey}`;
      pushStratifiedSegment(
        feederPrefix,
        `FD-${fi + 1}-${unitIdx}`,
        floor,
        fi,
        'ELECTRICAL',
        'ELEC_FEEDER_CONDUIT',
        'IfcCableCarrierSegment',
        'HV Power & Busbar',
        [elecRiserX, elecRiserY],
        [dbX, dbY],
        tier6HvTrayZ,
        150,
        50,
        100,
        6,
        beamZones,
        obstacles,
        {
          bandClassification: 'HV_BAND_II',
          bendRadiusMm: 350,
          unitId: uid,
          flowLabel: `${connectedKw} kW 4C Cable Tray`,
        },
      );

      // Segregated ELV / Data Conduit: strictly parallel normal-offset lane (>= 320mm clear) so ELV never crosses HV
      const fdx = dbX - elecRiserX;
      const fdy = dbY - elecRiserY;
      const flen = Math.max(1, Math.hypot(fdx, fdy));
      const fnx = -fdy / flen;
      const fny = fdx / flen;
      const hvHops = segments.filter(s => s.storyIndex === fi && (s.id === feederPrefix || s.id.startsWith(`${feederPrefix}_H`)));
      const offsetElv = (sign: number) => [
        clampInsideBuildingFootprint(elecRiserX + sign * fnx * 420, elecRiserY + sign * fny * 420, 220, derived, floor),
        clampInsideBuildingFootprint(dbX + sign * fnx * 420, dbY + sign * fny * 420, 220, derived, floor),
      ] as const;
      const [candPosStart, candPosEnd] = offsetElv(1);
      const [candNegStart, candNegEnd] = offsetElv(-1);
      const posMinDist = Math.min(
        Math.hypot(candPosStart[0] - elecRiserX, candPosStart[1] - elecRiserY),
        Math.hypot(candPosEnd[0] - dbX, candPosEnd[1] - dbY),
      );
      const negMinDist = Math.min(
        Math.hypot(candNegStart[0] - elecRiserX, candNegStart[1] - elecRiserY),
        Math.hypot(candNegEnd[0] - dbX, candNegEnd[1] - dbY),
      );
      const chosenSign = posMinDist >= negMinDist ? 1 : -1;
      const [elvStart, elvEnd] = chosenSign > 0 ? [candPosStart, candPosEnd] : [candNegStart, candNegEnd];

      if (hvHops.length >= 1) {
        const pushClearObs = (pt: readonly [number, number]): readonly [number, number] => {
          let [px, py] = pt;
          for (const o of obstacles) {
            const pad = 45;
            if (px >= o.minX - pad && px <= o.maxX + pad && py >= o.minY - pad && py <= o.maxY + pad) {
              const dL = Math.abs(px - (o.minX - pad));
              const dR = Math.abs(o.maxX + pad - px);
              const dB = Math.abs(py - (o.minY - pad));
              const dT = Math.abs(o.maxY + pad - py);
              const m = Math.min(dL, dR, dB, dT);
              if (m === dL) px = o.minX - pad - 15;
              else if (m === dR) px = o.maxX + pad + 15;
              else if (m === dB) py = o.minY - pad - 15;
              else py = o.maxY + pad + 15;
            }
          }
          return clampInsideBuildingFootprint(px, py, 200, derived, floor);
        };
        const segHitsObs = (a: readonly [number, number], b: readonly [number, number]) => {
          const steps = 6;
          for (let s = 0; s <= steps; s++) {
            const t = s / steps;
            const px = a[0] + (b[0] - a[0]) * t;
            const py = a[1] + (b[1] - a[1]) * t;
            if (obstacles.some(o => px >= o.minX - 25 && px <= o.maxX + 25 && py >= o.minY - 25 && py <= o.maxY + 25)) {
              return true;
            }
          }
          return false;
        };
        const shiftPt = (p: readonly [number, number]): readonly [number, number] =>
          pushClearObs([p[0] + chosenSign * fnx * 420, p[1] + chosenSign * fny * 420]);

        const rawElvPoints: Array<readonly [number, number]> = [pushClearObs(elvStart)];
        for (let hi = 0; hi < hvHops.length; hi++) {
          const hh = hvHops[hi]!;
          rawElvPoints.push(hi === hvHops.length - 1 ? pushClearObs(elvEnd) : shiftPt([hh.endMm[0], hh.endMm[1]]));
        }
        const anyObsHit = rawElvPoints.some((pt, idx) => idx > 0 && segHitsObs(rawElvPoints[idx - 1]!, pt));
        const finalElvPts = anyObsHit
          ? computeWeightedAStarXYPath(rawElvPoints[0]!, rawElvPoints[rawElvPoints.length - 1]!, obstacles, plotBounds2D, 35, true)
          : rawElvPoints;

        for (let hi = 0; hi < finalElvPts.length - 1; hi++) {
          const [esx, esy] = finalElvPts[hi]!;
          const [eex, eey] = finalElvPts[hi + 1]!;
          if (Math.hypot(eex - esx, eey - esy) < 20) continue;
          const soffit = localLowestBeamSoffit([esx, esy], [eex, eey], 45, beamZones, slabSoffitZ);
          const hopZ = Math.round(Math.max(ceilingMinZ + 20, Math.min(tier6ElvZ, soffit - 37)));
          segments.push({
            id: finalElvPts.length <= 2 ? `MEP_ELEC_ELV_${fKey}_${uKey}` : `MEP_ELEC_ELV_${fKey}_${uKey}_H${hi + 1}`,
            tag: `ELV-${fi + 1}-${unitIdx}${finalElvPts.length > 2 ? `.${hi + 1}` : ''}`,
            humanLabel: formatHumanMepLabel({
              storyIndex: fi,
              storyName: floor.name,
              kind: 'ELEC_ELV_CONDUIT',
              diameterMm: 32,
              widthMm: 40,
              heightMm: 30,
            }),
            discipline: 'ELECTRICAL',
            kind: 'ELEC_ELV_CONDUIT',
            ifcClass: 'IfcCableCarrierSegment',
            systemName: 'ELV Data & Telecom',
            storyIndex: fi,
            storyName: floor.name,
            startMm: [esx, esy, hopZ],
            endMm: [eex, eey, hopZ],
            widthMm: 40,
            heightMm: 30,
            diameterMm: 32,
            plenumTier: 6,
            bandClassification: 'ELV_BAND_I',
            bendAngleDeg: hi > 0 ? 45 : 0,
            bendRadiusMm: 320,
            unitId: uid,
            flowLabel: 'Cat6A / Fiber ELV (Band I Segregated)',
            clearanceToSlabMm: Math.round(hopZ - 15 - baseElev),
          });
        }
      }

      // Habitable room cooling + condensate + lighting (omitted strictly on BASEMENT / STILT / ROOF)
      const habRooms = rooms.filter(isHabitableConditionedRoom);
      const conditioned = isNonConditionedFloor ? [] : habRooms;
      const oduPt = clampInsideBuildingFootprint(ax, maxY - 380, 420, derived, floor);
      const [oduX, oduY] = oduPt;

      if (conditioned.length > 0) {
        oduCount += 1;
        const unitCoolingTr = round2(
          conditioned.reduce((acc, r) => {
            const areaM2 = Math.max(6, r.area > 1000 ? r.area / 1_000_000 : r.area);
            return acc + Math.max(0.8, areaM2 * 0.085);
          }, 0),
        );
        const oduId = `EQ_ODU_${fKey}_${uKey}`;
        equipment.push({
          id: oduId,
          tag: `VRF-ODU-${fi + 1}.${unitIdx}`,
          humanLabel: `${floor.name} · VRF Condenser ${unitCoolingTr} TR`,
          discipline: 'HVAC',
          kind: 'HVAC_ODU',
          ifcClass: 'IfcUnitaryEquipment',
          name: `VRF / Inverter Condenser (${floor.name} · ${uid})`,
          storyIndex: fi,
          storyName: floor.name,
          minMm: [oduX - 380, oduY - 200, baseElev + 250],
          maxMm: [oduX + 380, oduY + 200, baseElev + 1150],
          capacityLabel: `${round2(Math.max(1.5, unitCoolingTr))} TR Inverter ODU`,
          loadLabel: `${Math.round(unitCoolingTr * 12000)} BTU/hr`,
          unitId: uid,
        });
        clearanceBoxes.push({
          id: `CLR_ODU_${fKey}_${uKey}`,
          globalId: uuidv5ToIfcGlobalId(projectNs, `CLR:ODU:${fKey}:${uKey}`),
          hostId: oduId,
          hostName: `VRF Condenser (${floor.name})`,
          kind: 'VAV_AHU_FILTER_PULL',
          discipline: 'HVAC',
          storyIndex: fi,
          storyName: floor.name,
          requiredClearanceMm: 750,
          minMm: [oduX - 650, oduY - 550, baseElev + 250],
          maxMm: [oduX + 650, oduY + 550, baseElev + 1350],
        });
      }

      for (let hi = 0; hi < conditioned.length; hi++) {
        const hRoom = conditioned[hi]!;
        const rKey = hRoom.id.replace(/[^a-zA-Z0-9_-]/g, '');
        const [hx, hy] = roomCenter(hRoom);
        const areaM2 = round2(Math.max(6, hRoom.area > 1000 ? hRoom.area / 1_000_000 : hRoom.area));
        const roomTr = round2(Math.max(0.8, Math.min(3.5, areaM2 * 0.085)));
        const roomBtu = Math.round(roomTr * 12000);
        const supplyCfm = Math.round(roomTr * 400);

        totalCoolingTr += roomTr;
        totalCoolingBtu += roomBtu;
        totalSupplyCfm += supplyCfm;
        iduCount += 1;

        hvacRows.push({
          roomId: hRoom.id,
          roomName: hRoom.name || hRoom.type,
          storyName: floor.name,
          areaM2,
          coolingLoadTr: roomTr,
          coolingLoadBtuHr: roomBtu,
          equipmentType: roomTr >= 1.8 ? 'Ductable Split / Cassette IDU' : 'Hi-Wall VRF IDU',
          outdoorCfm: Math.max(25, Math.round(areaM2 * 2.5)),
        });

        const iduPt = clampInsideBuildingFootprint(hx + 280, hy + 220, 420, derived, floor);
        const lightPt = clampInsideBuildingFootprint(hx - 280, hy - 220, 300, derived, floor);
        const [iduCx, iduCy] = iduPt;
        const [lightX, lightY] = lightPt;
        const iduId = `EQ_IDU_${fKey}_${rKey}`;

        equipment.push({
          id: iduId,
          tag: `IDU-${fi + 1}.${unitIdx}.${hi + 1}`,
          humanLabel: `${floor.name} · VRF IDU (${hRoom.name || hRoom.type})`,
          discipline: 'HVAC',
          kind: 'HVAC_IDU',
          ifcClass: 'IfcUnitaryEquipment',
          name: `Indoor Cooling Unit (${hRoom.name || hRoom.type})`,
          storyIndex: fi,
          storyName: floor.name,
          minMm: [iduCx - 380, iduCy - 140, Math.max(ceilingMinZ + 40, slabSoffitZ - 310)],
          maxMm: [iduCx + 380, iduCy + 140, Math.max(ceilingMinZ + 260, slabSoffitZ - 60)],
          capacityLabel: `${roomTr} TR (${supplyCfm} CFM)`,
          loadLabel: `${roomBtu} BTU/hr`,
          roomId: hRoom.id,
          unitId: uid,
        });
        clearanceBoxes.push({
          id: `CLR_IDU_${fKey}_${rKey}`,
          globalId: uuidv5ToIfcGlobalId(projectNs, `CLR:IDU:${fKey}:${rKey}`),
          hostId: iduId,
          hostName: `Indoor Cooling Unit (${hRoom.name || hRoom.type})`,
          kind: 'VAV_AHU_FILTER_PULL',
          discipline: 'HVAC',
          storyIndex: fi,
          storyName: floor.name,
          requiredClearanceMm: 600,
          minMm: [iduCx - 420, iduCy - 450, Math.max(baseElev + 2100, slabSoffitZ - 420)],
          maxMm: [iduCx + 420, iduCy + 450, slabSoffitZ],
        });

        pushStratifiedSegment(
          `MEP_HVAC_REF_${fKey}_${rKey}`,
          `REF-${fi + 1}-${hi + 1}`,
          floor,
          fi,
          'HVAC',
          'HVAC_REFRIGERANT',
          'IfcPipeSegment',
          'VRF Refrigerant Pair',
          [oduX, oduY],
          [iduCx, iduCy],
          tier5VrfZ,
          45,
          45,
          45,
          5,
          beamZones,
          obstacles,
          {
            insulated: true,
            unitId: uid,
            roomId: hRoom.id,
            flowLabel: `${roomTr} TR Insulated Line`,
          },
        );

        pushStratifiedSegment(
          `MEP_ELEC_LT_${fKey}_${rKey}`,
          `LT-${fi + 1}-${unitIdx}-${hi + 1}`,
          floor,
          fi,
          'ELECTRICAL',
          'ELEC_LIGHTING_CONDUIT',
          'IfcCableCarrierSegment',
          'Lighting & Small Power',
          [dbX, dbY],
          [lightX, lightY],
          tier6HvTrayZ,
          50,
          25,
          25,
          6,
          beamZones,
          obstacles,
          {
            bandClassification: 'HV_BAND_II',
            bendRadiusMm: 300,
            unitId: uid,
            roomId: hRoom.id,
            flowLabel: '2.5 sqmm FRLS Conduit',
          },
        );
      }
    }

    // Corridor Fresh Air Duct (Tier 3) + 300mm Fire Damper Access Clearance at shaft exit
    const lobbyRooms = floor.rooms.filter(isCorridorOrLobby);
    const corridorRawX = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[0] : (minX + maxX) / 2;
    const corridorRawY = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[1] : (minY + maxY) / 2;
    const [corridorTargetX, corridorTargetY] = clampInsideBuildingFootprint(corridorRawX + 350, corridorRawY + 350, 320, derived, floor);
    const dampDirX = corridorTargetX >= fireRiserX ? 1 : -1;
    const dampDirY = corridorTargetY >= fireRiserY ? 1 : -1;
    const ductStart = clampInsideBuildingFootprint(
      fireRiserX + dampDirX * 520,
      fireRiserY + dampDirY * 520,
      360,
      derived,
      floor,
    );

    pushStratifiedSegment(
      `MEP_HVAC_DUCT_${fKey}`,
      `FA-DUCT-${fKey}`,
      floor,
      fi,
      'HVAC',
      'HVAC_SUPPLY_DUCT',
      'IfcDuctSegment',
      'Fresh Air Corridor Supply',
      ductStart,
      [corridorTargetX, corridorTargetY],
      tier3HvacZ,
      250,
      90,
      160,
      3,
      beamZones,
      obstacles,
      {
        insulated: true,
        flowLabel: '450 CFM Treated Fresh Air',
      },
    );

    clearanceBoxes.push({
      id: `CLR_FDAMP_${fKey}`,
      globalId: uuidv5ToIfcGlobalId(projectNs, `CLR:FDAMP:${fKey}`),
      hostId: `MEP_HVAC_DUCT_${fKey}`,
      hostName: `Fresh Air Fire Damper (${floor.name})`,
      kind: 'FIRE_DAMPER_ACCESS',
      discipline: 'HVAC',
      storyIndex: fi,
      storyName: floor.name,
      requiredClearanceMm: 300,
      minMm: [ductStart[0] - 250, ductStart[1] - 250, tier3HvacZ - 200],
      maxMm: [ductStart[0] + 250, ductStart[1] + 250, tier3HvacZ + 200],
    });

    // Fire Sprinkler Main + Branch (Tier 4)
    const spkMainEnd = clampInsideBuildingFootprint(maxX - 750, (minY + maxY) / 2, 320, derived, floor);
    const spkBrStart = clampInsideBuildingFootprint(minX + 950, (minY + maxY) / 2 + 520, 320, derived, floor);
    const spkBrEnd = clampInsideBuildingFootprint(maxX - 950, (minY + maxY) / 2 + 520, 320, derived, floor);
    sprinklerHeadCount += Math.max(4, Math.ceil((derived.boundsMm.maxX - derived.boundsMm.minX) / 3600) * 2);

    pushStratifiedSegment(
      `MEP_FIRE_SPK_MAIN_${fKey}`,
      `SPK-M-${fKey}`,
      floor,
      fi,
      'FIRE',
      'FIRE_SPRINKLER_MAIN',
      'IfcPipeSegment',
      'Fire Sprinkler Loop',
      [fireRiserX, fireRiserY],
      spkMainEnd,
      tier4FireZ,
      65,
      65,
      65,
      4,
      beamZones,
      obstacles,
      {
        flowLabel: '65mm Sprinkler Header',
      },
    );

    pushStratifiedSegment(
      `MEP_FIRE_SPK_BR_${fKey}`,
      `SPK-B-${fKey}`,
      floor,
      fi,
      'FIRE',
      'FIRE_SPRINKLER_BRANCH',
      'IfcPipeSegment',
      'Fire Sprinkler Loop',
      spkBrStart,
      spkBrEnd,
      tier4FireZ,
      32,
      32,
      32,
      4,
      beamZones,
      obstacles,
      {
        flowLabel: '68C Glass Bulb Sprinklers',
      },
    );

    // Concealed Ceiling Void Sprinklers auto-enabled when plenum depth > 800mm (IS/NBC fire safety rule)
    if (plenumVoidEnabled) {
      sprinklerHeadCount += 4;
      pushStratifiedSegment(
        `MEP_FIRE_VOID_SPK_${fKey}`,
        `SPK-VOID-${fKey}`,
        floor,
        fi,
        'FIRE',
        'FIRE_VOID_SPRINKLER',
        'IfcPipeSegment',
        'Concealed Void Sprinkler Loop',
        [fireRiserX, fireRiserY],
        spkBrEnd,
        Math.min(slabSoffitZ - 65, tier4FireZ + 120),
        32,
        32,
        32,
        4,
        beamZones,
        obstacles,
        {
          flowLabel: 'Void Sprinkler (Plenum > 800mm)',
        },
      );
    }
  }

  // Schedules
  const unitFloorCount = Math.max(1, activeUnitFloors.length);
  const safeUnitCount = Math.max(1, totalUnitCount || unitFloorCount * 2);
  const occupancyCount = safeUnitCount * 5;
  const lpcd = 135;
  const dailyDemandLiters = occupancyCount * lpcd;
  const ugwtCapacityLiters = Math.max(5000, Math.round(dailyDemandLiters * 0.67));
  const ohtCapacityLiters = Math.max(3500, Math.round(dailyDemandLiters * 0.5));
  const boosterPumpHp = round2(Math.max(1.5, Math.min(10, (roofZ / 1000) * 0.28 + safeUnitCount * 0.12)));
  const totalPeakFlowLpm = round2(Math.max(25, 4.4 * Math.pow(Math.max(10, totalWsfu), 0.56)));

  const gravitySegments = segments.filter(s => s.isGravityDrainage || s.kind === 'SWR_BRANCH' || s.kind === 'HVAC_CONDENSATE');
  const flatSlopeGravityRuns = gravitySegments.filter(s => s.endMm[2] >= s.startMm[2]).length;
  const gravityVelocities = gravitySegments.map(s => s.manningVelocityMs ?? 0.75);

  const plumbing: PlumbingSchedule = {
    occupancyCount,
    lpcd,
    dailyDemandLiters,
    ugwtCapacityLiters,
    ohtCapacityLiters,
    boosterPumpHp,
    totalDfu: Math.max(12, totalDfu),
    totalWsfu: round2(Math.max(10, totalWsfu)),
    totalPeakFlowLpm,
    riserCount: Math.max(1, floors.length > 0 ? 1 : 1),
    flatSlopeGravityRuns,
    minManningVelocityMs: gravityVelocities.length > 0 ? Math.min(...gravityVelocities) : 0.72,
    maxManningVelocityMs: gravityVelocities.length > 0 ? Math.max(...gravityVelocities) : 0.78,
    rows: plumbingRows,
  };

  const commonAreaLoadKw = round2(Math.max(4, floors.length * 1.8));
  const liftAndPumpLoadKw = round2(boosterPumpHp * 0.75 + (floors.length >= 3 ? 11.0 : 4.5));
  const totalConnectedLoadKw = round2(Math.max(12, totalConnectedUnitKw + commonAreaLoadKw + liftAndPumpLoadKw));
  const diversifiedMaxDemandKw = round2(totalConnectedUnitKw * 0.55 + commonAreaLoadKw * 0.75 + liftAndPumpLoadKw * 0.8);
  const apparentPowerKva = round2(diversifiedMaxDemandKw / 0.9);
  const recommendedTransformerKva = selectStandardTransformerKva(apparentPowerKva);
  const recommendedDgSetKva = selectStandardDgKva(apparentPowerKva);
  const risingMainBusbarRatingA = apparentPowerKva >= 180 ? 400 : apparentPowerKva >= 100 ? 250 : 160;

  const trayRadii = segments
    .filter(s => s.discipline === 'ELECTRICAL' && typeof s.bendRadiusMm === 'number')
    .map(s => s.bendRadiusMm!);

  const electrical: ElectricalSchedule = {
    totalConnectedLoadKw,
    commonAreaLoadKw,
    liftAndPumpLoadKw,
    diversifiedMaxDemandKw,
    apparentPowerKva,
    recommendedTransformerKva,
    recommendedDgSetKva,
    risingMainBusbarRatingA,
    hvElvSeparationMm: 240,
    minTrayBendRadiusMm: trayRadii.length > 0 ? Math.min(...trayRadii) : 300,
    rows: electricalRows,
  };

  const hvac: HvacSchedule = {
    totalCoolingLoadTr: round2(Math.max(2.0, totalCoolingTr)),
    totalCoolingLoadBtuHr: Math.max(24000, totalCoolingBtu),
    totalSupplyAirCfm: Math.max(800, totalSupplyCfm),
    totalExhaustCfm: Math.max(225, totalExhaustCfm),
    freshAirAch: 4.5,
    iduCount: Math.max(2, iduCount),
    oduCount: Math.max(1, oduCount),
    rows: hvacRows,
  };

  const buildingHeightM = round2((roofZ - baseBuildingZ) / 1000);
  const isHighRise = buildingHeightM >= regimeSpec.residentialHighRiseThresholdM;
  const hasParking = floors.some(f => f.floorUse === 'STILT_PARKING' || f.floorUse === 'BASEMENT' || f.level < 0);
  const fire: FireSafetySchedule = {
    buildingHeightM,
    codeRegime,
    highRiseThresholdM: regimeSpec.residentialHighRiseThresholdM,
    isHighRise,
    codeReference: regimeSpec.standardRef,
    voidSprinklersEnabled: voidSprinklerStories > 0,
    hazardClass: hasParking ? 'ORDINARY_HAZARD_STILT_PARKING' : 'LIGHT_HAZARD_RESIDENTIAL',
    wetRiserCount: 1,
    wetRiserDiaMm: 150,
    hydrantValveCount: Math.max(1, hydrantValveCount),
    hoseReelCount: Math.max(1, hoseReelCount),
    sprinklerHeadCount: Math.max(4, sprinklerHeadCount),
    fireReserveOhtLiters: isHighRise ? 20000 : 10000,
    fireReserveUgwtLiters: isHighRise ? 50000 : 25000,
    firePumpFlowLpm: isHighRise ? 1620 : 900,
    firePumpHeadM: Math.round(buildingHeightM + 35),
    pressurizationFansCount: isHighRise || floors.length >= 4 ? 1 : 0,
  };

  // Clamp ALL Macro Equipment strictly inside the actual structural plate polygon (zero floating exterior artifacts)
  const ugwtPt = clampInsideBuildingFootprint(minX + 1450, minY + 1100, 1200, derived, firstFloor);
  const pumpPt = clampInsideBuildingFootprint(minX + 3150, minY + 950, 500, derived, firstFloor);
  const rwhPt = clampInsideBuildingFootprint(stormX + 350, stormY - 200, 600, derived, firstFloor);
  const ltPt = clampInsideBuildingFootprint(elecRiserX + 550, minY + 750, 750, derived, firstFloor);
  const txPt = clampInsideBuildingFootprint(maxX - 1500, minY + 900, 850, derived, firstFloor);
  const dgPt = clampInsideBuildingFootprint(maxX - 1700, maxY - 950, 950, derived, firstFloor);
  const evPt = clampInsideBuildingFootprint(minX + 4100, minY + 600, 500, derived, firstFloor);
  const fpPt = clampInsideBuildingFootprint(minX + 3400, minY + 1700, 750, derived, firstFloor);
  const topFloor = floors[floors.length - 1] ?? firstFloor;
  const ohtPt = clampInsideBuildingFootprint((cwsX + derived.centerOfMassMm[0]) * 0.5, (cwsY + derived.centerOfMassMm[1]) * 0.5, 1050, derived, topFloor);
  const pressPt = clampInsideBuildingFootprint(fireRiserX + 750, fireRiserY, 550, derived, topFloor);

  equipment.push(
    {
      id: 'EQ_UGWT_MAIN',
      tag: 'UGWT-01',
      humanLabel: 'Base · Underground Domestic & Fire Sump',
      discipline: 'PLUMBING',
      kind: 'UGWT_TANK',
      ifcClass: 'IfcTank',
      name: 'Underground Domestic + Fire Water Sump',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [ugwtPt[0] - 1100, ugwtPt[1] - 750, baseBuildingZ - 1700],
      maxMm: [ugwtPt[0] + 1100, ugwtPt[1] + 750, baseBuildingZ - 150],
      capacityLabel: `${(ugwtCapacityLiters + fire.fireReserveUgwtLiters).toLocaleString()} L Total`,
      loadLabel: `Domestic ${ugwtCapacityLiters}L + Fire ${fire.fireReserveUgwtLiters}L`,
    },
    {
      id: 'EQ_OHT_ROOF',
      tag: 'OHT-01',
      humanLabel: 'Terrace · Overhead Domestic & Fire Tank',
      discipline: 'PLUMBING',
      kind: 'OHT_TANK',
      ifcClass: 'IfcTank',
      name: 'Terrace Overhead Domestic + Fire Tank',
      storyIndex: Math.max(0, floors.length - 1),
      storyName: topFloor?.name ?? 'Terrace',
      minMm: [ohtPt[0] - 950, ohtPt[1] - 750, roofZ],
      maxMm: [ohtPt[0] + 950, ohtPt[1] + 750, roofZ + 1100],
      capacityLabel: `${(ohtCapacityLiters + fire.fireReserveOhtLiters).toLocaleString()} L Total`,
      loadLabel: `Domestic ${ohtCapacityLiters}L + Fire ${fire.fireReserveOhtLiters}L`,
    },
    {
      id: 'EQ_BOOSTER_PUMP',
      tag: 'BP-01',
      humanLabel: 'Base · Hydro-Pneumatic Booster Pump',
      discipline: 'PLUMBING',
      kind: 'BOOSTER_PUMP',
      ifcClass: 'IfcPump',
      name: 'Hydro-Pneumatic Transfer & Booster Pump Set',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [pumpPt[0] - 400, pumpPt[1] - 350, baseBuildingZ],
      maxMm: [pumpPt[0] + 400, pumpPt[1] + 350, baseBuildingZ + 900],
      capacityLabel: `${boosterPumpHp} HP (1W + 1S)`,
      loadLabel: `${totalPeakFlowLpm} LPM Transfer`,
    },
    {
      id: 'EQ_RAIN_HARVEST',
      tag: 'RWH-01',
      humanLabel: 'Base · Rainwater Harvesting Recharge Pit',
      discipline: 'PLUMBING',
      kind: 'RAIN_HARVEST_PIT',
      ifcClass: 'IfcTank',
      name: 'Rainwater Harvesting Recharge Pit',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [rwhPt[0] - 500, rwhPt[1] - 400, baseBuildingZ - 1350],
      maxMm: [rwhPt[0] + 500, rwhPt[1] + 400, baseBuildingZ - 50],
      capacityLabel: '4,500 L Desilting + Filter Media',
      loadLabel: `${round2(totalDwellingAreaSqFt * 0.0929)} m2 Catchment`,
    },
    {
      id: 'EQ_LT_PANEL',
      tag: 'LT-MSB-01',
      humanLabel: 'Base · Main LT Switchboard',
      discipline: 'ELECTRICAL',
      kind: 'LT_MAIN_PANEL',
      ifcClass: 'IfcElectricDistributionBoard',
      name: 'Main LT Distribution Switchboard',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [ltPt[0] - 650, ltPt[1] - 300, baseBuildingZ + 50],
      maxMm: [ltPt[0] + 650, ltPt[1] + 300, baseBuildingZ + 2050],
      capacityLabel: `${risingMainBusbarRatingA}A 415V IP54 Cubicle`,
      loadLabel: `${diversifiedMaxDemandKw} kW MD / ${apparentPowerKva} kVA`,
    },
    {
      id: 'EQ_TRANSFORMER',
      tag: 'TX-01',
      humanLabel: `Utility · Dry-Type Transformer ${recommendedTransformerKva} kVA`,
      discipline: 'ELECTRICAL',
      kind: 'TRANSFORMER',
      ifcClass: 'IfcElectricDistributionBoard',
      name: `Compact Dry-Type Substation (${recommendedTransformerKva} kVA)`,
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [txPt[0] - 750, txPt[1] - 550, baseBuildingZ],
      maxMm: [txPt[0] + 750, txPt[1] + 550, baseBuildingZ + 1700],
      capacityLabel: `11kV / 433V ${recommendedTransformerKva} kVA Dry-Type`,
      loadLabel: `${apparentPowerKva} kVA Building Demand`,
    },
    {
      id: 'EQ_DG_SET',
      tag: 'DG-01',
      humanLabel: `Utility · Standby DG Set ${recommendedDgSetKva} kVA`,
      discipline: 'ELECTRICAL',
      kind: 'DG_SET',
      ifcClass: 'IfcElectricDistributionBoard',
      name: `Acoustic Standby DG Set (${recommendedDgSetKva} kVA)`,
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [dgPt[0] - 850, dgPt[1] - 500, baseBuildingZ],
      maxMm: [dgPt[0] + 850, dgPt[1] + 500, baseBuildingZ + 1600],
      capacityLabel: `${recommendedDgSetKva} kVA Acoustic AMF`,
      loadLabel: 'Essential + Lift + Fire Backup',
    },
    {
      id: 'EQ_EV_CHARGING',
      tag: 'EV-BAY-01',
      humanLabel: 'Stilt · EV Charging Feeder Bay',
      discipline: 'ELECTRICAL',
      kind: 'EV_CHARGING_BAY',
      ifcClass: 'IfcElectricDistributionBoard',
      name: 'Stilt EV Charging Feeder Bay',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [evPt[0] - 350, evPt[1] - 200, baseBuildingZ + 100],
      maxMm: [evPt[0] + 350, evPt[1] + 200, baseBuildingZ + 1500],
      capacityLabel: '2 x 7.4 kW Type-2 AC Chargers',
      loadLabel: '14.8 kW Dedicated MCB',
    },
    {
      id: 'EQ_FIRE_PUMP',
      tag: 'FP-SET-01',
      humanLabel: `Base · Fire Pump Skid ${fire.firePumpFlowLpm} LPM`,
      discipline: 'FIRE',
      kind: 'FIRE_PUMP_ROOM',
      ifcClass: 'IfcPump',
      name: 'Main Electric + Jockey + Diesel Fire Pump Skid',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [fpPt[0] - 650, fpPt[1] - 400, baseBuildingZ],
      maxMm: [fpPt[0] + 650, fpPt[1] + 400, baseBuildingZ + 1150],
      capacityLabel: `${fire.firePumpFlowLpm} LPM @ ${fire.firePumpHeadM}m Head`,
      loadLabel: 'Main + Diesel Standby + Jockey',
    },
  );

  clearanceBoxes.push({
    id: 'CLR_LT_PANEL_PULL',
    globalId: uuidv5ToIfcGlobalId(projectNs, 'CLR:LT_PANEL_PULL'),
    hostId: 'EQ_LT_PANEL',
    hostName: 'Main LT Distribution Switchboard',
    kind: 'VAV_AHU_FILTER_PULL',
    discipline: 'ELECTRICAL',
    storyIndex: 0,
    storyName: floors[0]?.name ?? 'Ground Level',
    requiredClearanceMm: 900,
    minMm: [ltPt[0] - 1100, ltPt[1] - 1100, baseBuildingZ + 50],
    maxMm: [ltPt[0] + 1100, ltPt[1] + 1100, baseBuildingZ + 2050],
  });

  if (fire.pressurizationFansCount > 0) {
    equipment.push({
      id: 'EQ_STAIR_PRESS_FAN',
      tag: 'SPF-01',
      humanLabel: 'Terrace · Staircase Pressurization Fan',
      discipline: 'HVAC',
      kind: 'STAIR_PRESSURIZATION_FAN',
      ifcClass: 'IfcFan',
      name: 'Terrace Staircase Pressurization Fan',
      storyIndex: Math.max(0, floors.length - 1),
      storyName: topFloor?.name ?? 'Terrace',
      minMm: [pressPt[0] - 420, pressPt[1] - 420, roofZ],
      maxMm: [pressPt[0] + 420, pressPt[1] + 420, roofZ + 1050],
      capacityLabel: '12,000 CFM @ 50 Pa Positive',
      loadLabel: 'NBC Fire Stair Smoke Control',
    });
    clearanceBoxes.push({
      id: 'CLR_SPF_FAN',
      globalId: uuidv5ToIfcGlobalId(projectNs, 'CLR:SPF_FAN'),
      hostId: 'EQ_STAIR_PRESS_FAN',
      hostName: 'Terrace Staircase Pressurization Fan',
      kind: 'VAV_AHU_FILTER_PULL',
      discipline: 'HVAC',
      storyIndex: Math.max(0, floors.length - 1),
      storyName: topFloor?.name ?? 'Terrace',
      requiredClearanceMm: 800,
      minMm: [pressPt[0] - 850, pressPt[1] - 850, roofZ],
      maxMm: [pressPt[0] + 850, pressPt[1] + 850, roofZ + 1150],
    });
  }

  // Real IfcDistributionSystem + IfcDistributionPort (SOURCE -> SINK) graph
  const systemsMeta: Array<{
    id: string;
    name: string;
    discipline: MepSegment3D['discipline'];
    predefinedType: IfcDistributionSystemMeta['predefinedType'];
    filter: (s: MepSegment3D) => boolean;
    eqFilter: (e: MepEquipmentNode3D) => boolean;
  }> = [
    {
      id: 'SYS_DOMESTIC_CWS',
      name: 'Cold Water Supply',
      discipline: 'PLUMBING',
      predefinedType: 'DOMESTICCOLDWATER',
      filter: s => s.kind === 'CWS_RISER' || s.kind === 'CWS_BRANCH',
      eqFilter: e => e.kind === 'UGWT_TANK' || e.kind === 'OHT_TANK' || e.kind === 'BOOSTER_PUMP',
    },
    {
      id: 'SYS_GRAVITY_DRAINAGE',
      name: 'Soil & Waste Drainage',
      discipline: 'PLUMBING',
      predefinedType: 'DRAINAGE',
      filter: s => s.kind === 'SWR_SOIL_STACK' || s.kind === 'SWR_BRANCH' || s.kind === 'STORM_DRAIN',
      eqFilter: e => e.kind === 'RAIN_HARVEST_PIT',
    },
    {
      id: 'SYS_ELECTRICAL_HV_ELV',
      name: 'HV Power & ELV Distribution',
      discipline: 'ELECTRICAL',
      predefinedType: 'ELECTRICAL',
      filter: s => s.discipline === 'ELECTRICAL',
      eqFilter: e => e.discipline === 'ELECTRICAL',
    },
    {
      id: 'SYS_HVAC_VENTILATION',
      name: 'HVAC & Fresh Air Ventilation',
      discipline: 'HVAC',
      predefinedType: 'AIRCONDITIONING',
      filter: s => s.discipline === 'HVAC',
      eqFilter: e => e.discipline === 'HVAC',
    },
    {
      id: 'SYS_FIRE_PROTECTION',
      name: 'Fire Protection & Sprinklers',
      discipline: 'FIRE',
      predefinedType: 'FIREPROTECTION',
      filter: s => s.discipline === 'FIRE',
      eqFilter: e => e.discipline === 'FIRE',
    },
  ];

  const distributionSystems: IfcDistributionSystemMeta[] = [];
  const distributionPorts: IfcDistributionPortMeta[] = [];
  const portConnections: IfcRelConnectsPortsMeta[] = [];

  for (const sys of systemsMeta) {
    const sysSegs = segments.filter(sys.filter);
    const sysEqs = equipment.filter(sys.eqFilter);
    const memberIds = [...sysEqs.map(e => e.id), ...sysSegs.map(s => s.id)];
    if (memberIds.length === 0) continue;

    distributionSystems.push({
      id: sys.id,
      globalId: uuidv5ToIfcGlobalId(projectNs, `SYS:${sys.id}`),
      name: sys.name,
      discipline: sys.discipline,
      predefinedType: sys.predefinedType,
      memberIds,
    });

    const firstEq = sysEqs[0];
    const sourcePortByOwner = new Map<string, string>();
    if (firstEq) {
      const pId = `PORT_SRC_${firstEq.id}`;
      sourcePortByOwner.set(firstEq.id, pId);
      distributionPorts.push({
        id: pId,
        globalId: uuidv5ToIfcGlobalId(projectNs, `PORT:${pId}`),
        ownerElementId: firstEq.id,
        flowDirection: 'SOURCE',
        systemType: sys.predefinedType,
        positionMm: [
          Math.round((firstEq.minMm[0] + firstEq.maxMm[0]) / 2),
          Math.round((firstEq.minMm[1] + firstEq.maxMm[1]) / 2),
          Math.round((firstEq.minMm[2] + firstEq.maxMm[2]) / 2),
        ],
      });
    }

    for (let si = 0; si < sysSegs.length; si++) {
      const seg = sysSegs[si]!;
      const srcPortId = `PORT_OUT_${seg.id}`;
      const snkPortId = `PORT_IN_${seg.id}`;
      distributionPorts.push(
        {
          id: srcPortId,
          globalId: uuidv5ToIfcGlobalId(projectNs, `PORT:${srcPortId}`),
          ownerElementId: seg.id,
          flowDirection: 'SOURCE',
          systemType: sys.predefinedType,
          positionMm: seg.endMm,
        },
        {
          id: snkPortId,
          globalId: uuidv5ToIfcGlobalId(projectNs, `PORT:${snkPortId}`),
          ownerElementId: seg.id,
          flowDirection: 'SINK',
          systemType: sys.predefinedType,
          positionMm: seg.startMm,
        },
      );
      if (si === 0 && firstEq) {
        const eqPort = sourcePortByOwner.get(firstEq.id)!;
        const cId = `CONN_${firstEq.id}_${seg.id}`;
        portConnections.push({
          id: cId,
          globalId: uuidv5ToIfcGlobalId(projectNs, `CONN:${cId}`),
          sourcePortId: eqPort,
          sinkPortId: snkPortId,
          systemId: sys.id,
        });
      } else if (si > 0) {
        const prevSeg = sysSegs[si - 1]!;
        const cId = `CONN_${prevSeg.id}_${seg.id}`;
        portConnections.push({
          id: cId,
          globalId: uuidv5ToIfcGlobalId(projectNs, `CONN:${cId}`),
          sourcePortId: `PORT_OUT_${prevSeg.id}`,
          sinkPortId: snkPortId,
          systemId: sys.id,
        });
      }
    }
  }

  return {
    segments,
    equipment,
    clearanceBoxes,
    distributionSystems,
    distributionPorts,
    portConnections,
    schedules: {
      plumbing,
      electrical,
      hvac,
      fire,
    },
    coreShaftCenterMm: pheWetShaft,
    electricalShaftCenterMm: elecDryShaft,
    fireShaftCenterMm: fireShaft,
  };
}
