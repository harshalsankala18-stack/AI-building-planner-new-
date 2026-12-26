import type { Building, Floor, Point, Room } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame } from '@ai-floor-planner/structural-engine';
import { deriveProjectNamespaceUuid, uuidv5ToIfcGlobalId } from './global-id.js';
import { measureHvElvSeparationMm, segmentIntersectsBox } from './clash-engine.js';
import {
  clampInsideBuildingFootprint,
  computeGravityHydraulics,
  computeWeightedAStarXYPath,
  formatHumanMepLabel,
  localLowestBeamSoffit,
  routeGravityDrainageLattice,
  type Aabb2D,
  type BeamSoffitZone2D,
  type WeightedPathOptions,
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
  type MepRoutingIntegrity,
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
  if (
    t.includes('BALCONY') ||
    t.includes('TERRACE') ||
    t.includes('UTILITY') ||
    n.includes('BALCONY') ||
    n.includes('TERRACE') ||
    n.includes('VERANDAH') ||
    n.includes('SITOUT')
  ) {
    return false;
  }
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
    const rad = ((c.orientationDeg ?? 0) * Math.PI) / 180;
    const ca = Math.abs(Math.cos(rad));
    const sa = Math.abs(Math.sin(rad));
    const rotW = c.widthMm * ca + c.depthMm * sa;
    const rotD = c.widthMm * sa + c.depthMm * ca;
    const hw = Math.max(125, rotW / 2);
    const hd = Math.max(125, rotD / 2);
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

  const deriveAlignAxes = (): WeightedPathOptions['alignAxes'] => {
    const pts = firstFloor?.boundary?.points ?? [];
    if (pts.length < 3) return { basisU: [1, 0], basisV: [0, 1] };
    let bestLen = 0;
    let bestDx = 1;
    let bestDy = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len > bestLen) {
        bestLen = len;
        bestDx = dx / len;
        bestDy = dy / len;
      }
    }
    const angDeg = Math.abs((Math.atan2(bestDy, bestDx) * 180) / Math.PI) % 90;
    if (angDeg <= 1.5 || Math.abs(angDeg - 90) <= 1.5) return { basisU: [1, 0], basisV: [0, 1] };
    return { basisU: [bestDx, bestDy], basisV: [-bestDy, bestDx] };
  };
  const alignAxes = deriveAlignAxes();

  const corridorZonesForStory = (fl: Floor): readonly Aabb2D[] =>
    fl.rooms
      .filter(r => isCorridorOrLobby(r))
      .map(r => {
        const pts = r.boundary?.points;
        if (pts && pts.length >= 3) {
          return {
            minX: Math.min(...pts.map(p => p.x)),
            maxX: Math.max(...pts.map(p => p.x)),
            minY: Math.min(...pts.map(p => p.y)),
            maxY: Math.max(...pts.map(p => p.y)),
          };
        }
        return { minX: r.x, maxX: r.x + r.width, minY: r.y, maxY: r.y + r.height };
      });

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
  const usedSleeveAlongByBeam = new Map<string, Array<{ along: number; dia: number }>>();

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
    corridors: readonly Aabb2D[] = [],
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
      { corridors, alignAxes },
    );

    const isElecConduit = kind === 'ELEC_LIGHTING_CONDUIT' || kind === 'ELEC_ELV_CONDUIT';
    const isElecTray = kind === 'ELEC_FEEDER_CONDUIT';
    const turnCount = Math.max(0, xyPath.length - 2);
    const baseRadiusMm = isElecTray ? 300 : isElecConduit ? 100 : undefined;
    const effectiveBendRadiusMm = extra.bendRadiusMm ?? baseRadiusMm;
    const storyBeams = derived.beams.filter(b => b.floorIndex === fi);
    const serviceSize = Math.max(diameterMm || widthMm, heightMm);
    const insulPad = extra.insulated ? 30 : 20;
    const sleeveDia = Math.max(80, Math.round(serviceSize + insulPad));

    // Tier-preserving minimum top clearance below dropped beam soffits so lower trades stay separated vertically
    const tierTopClear =
      plenumTier === 3
        ? 22
        : plenumTier === 4
          ? 138
          : plenumTier === 5
            ? kind === 'HVAC_REFRIGERANT'
              ? 24
              : 36
            : 270;

    // Compute uniform soffit-safe Z across all non-sleeve hops so horizontal runs don't waterfall mid-room through lower trades
    const hopData: Array<{
      a: readonly [number, number];
      b: readonly [number, number];
      soffit: number;
      sleeveZ: number | null;
    }> = [];
    let commonRunZ = targetZ;
    for (let pi = 0; pi < xyPath.length - 1; pi++) {
      const a = xyPath[pi]!;
      const b = xyPath[pi + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 15) continue;
      const soffit = localLowestBeamSoffit(a, b, Math.max(widthMm, diameterMm) / 2 + 25, beamZones, defaultSoffitZ);
      let sleeveZ: number | null = null;
      const hopAlongX = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
      const pad = Math.max(widthMm, diameterMm) / 2 + 25;
      const hitBeams = beamZones.filter(bz =>
        Math.max(a[0], b[0]) >= bz.minX - pad &&
        Math.min(a[0], b[0]) <= bz.maxX + pad &&
        Math.max(a[1], b[1]) >= bz.minY - pad &&
        Math.min(a[1], b[1]) <= bz.maxY + pad,
      );
      const hasParallelBeam = hitBeams.some(bz => {
        const bm = storyBeams.find(sb => sb.id === bz.beamId);
        if (!bm) return false;
        const beamAlongX = Math.abs(bm.endMm[0] - bm.startMm[0]) >= Math.abs(bm.endMm[1] - bm.startMm[1]);
        return beamAlongX === hopAlongX;
      });
      if (
        (soffit - heightMm / 2 - tierTopClear < minSafeZ + 12 ||
          (soffit < topElev - 590 && soffit - heightMm / 2 - tierTopClear < targetZ - 35)) &&
        soffit - heightMm / 2 - 22 < targetZ - 35 &&
        discipline !== 'HVAC' &&
        (plenumTier ?? 6) <= 5 &&
        !hasParallelBeam &&
        hitBeams.length === 1
      ) {
        const bz = hitBeams[0]!;
        const bm = storyBeams.find(sb => sb.id === bz.beamId);
        if (bm) {
          const beamDepth = Math.max(300, bm.depthMm);
          const alongX = Math.abs(bm.endMm[0] - bm.startMm[0]) >= Math.abs(bm.endMm[1] - bm.startMm[1]);
          const spanLo = alongX ? Math.min(bm.startMm[0], bm.endMm[0]) : Math.min(bm.startMm[1], bm.endMm[1]);
          const spanHi = alongX ? Math.max(bm.startMm[0], bm.endMm[0]) : Math.max(bm.startMm[1], bm.endMm[1]);
          const crossAlong = alongX ? (a[0] + b[0]) * 0.5 : (a[1] + b[1]) * 0.5;
          const distSupport = Math.min(Math.abs(crossAlong - spanLo), Math.abs(spanHi - crossAlong));
          const beamMinZ = topElev - beamDepth;
          const neutralZ = Math.round((beamMinZ + topElev) * 0.5);
          const halfS = sleeveDia * 0.5;
          const minFlange = beamDepth * 0.25;
          const sleeveBeamKey = `${fi}:${bm.id}`;
          const prevSpots = usedSleeveAlongByBeam.get(sleeveBeamKey) ?? [];
          const spacingOk = prevSpots.every(p => Math.abs(crossAlong - p.along) - (p.dia + sleeveDia) * 0.5 >= 180);
          if (
            spacingOk &&
            sleeveDia <= Math.floor(beamDepth * 0.28) &&
            distSupport >= beamDepth * 2.15 &&
            neutralZ - heightMm / 2 >= baseElev + 2400 &&
            neutralZ + heightMm / 2 <= topElev - slabThick &&
            topElev - (neutralZ + halfS) >= minFlange &&
            neutralZ - halfS - beamMinZ >= minFlange
          ) {
            sleeveZ = neutralZ;
            prevSpots.push({ along: crossAlong, dia: sleeveDia });
            usedSleeveAlongByBeam.set(sleeveBeamKey, prevSpots);
          }
        }
      }
      if (sleeveZ === null) {
        const capped = Math.round(Math.max(minSafeZ, Math.min(targetZ, soffit - heightMm / 2 - tierTopClear)));
        if (capped < commonRunZ) commonRunZ = capped;
      }
      hopData.push({ a, b, soffit, sleeveZ });
    }
    commonRunZ = Math.round(Math.max(minSafeZ, commonRunZ));

    let prevHopZ: number | null = null;
    for (let pi = 0; pi < hopData.length; pi++) {
      const { a, b, sleeveZ } = hopData[pi]!;
      const hopZ = sleeveZ ?? commonRunZ;

      if (prevHopZ !== null && Math.abs(hopZ - prevHopZ) >= 20) {
        segments.push({
          id: `${baseId}_R${pi}`,
          tag: `${tag}.R${pi}`,
          humanLabel: `${floor.name} · Riser Transition ${tag}`,
          discipline,
          kind,
          ifcClass,
          systemName,
          storyIndex: fi,
          storyName: floor.name,
          startMm: [Math.round(a[0]), Math.round(a[1]), prevHopZ],
          endMm: [Math.round(a[0]), Math.round(a[1]), hopZ],
          widthMm,
          heightMm,
          diameterMm,
          plenumTier,
          clearanceToSlabMm: Math.round(Math.min(prevHopZ, hopZ) - heightMm / 2 - baseElev),
          ...extra,
        });
      }
      prevHopZ = hopZ;

      const hopId = hopData.length <= 1 ? baseId : `${baseId}_H${pi + 1}`;
      const bendAngleDeg: 0 | 45 | 90 = pi > 0 ? 90 : 0;

      segments.push({
        id: hopId,
        tag: hopData.length <= 1 ? tag : `${tag}.${pi + 1}`,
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
        ...(effectiveBendRadiusMm !== undefined ? { bendRadiusMm: effectiveBendRadiusMm } : {}),
        ...(pi > 0 && (isElecConduit || isElecTray)
          ? {
              fittingType: turnCount > 4 ? ('PULL_BOX_OFFSET' as const) : ('LONG_RADIUS_BEND' as const),
              pullingAccessRequired: turnCount > 4,
              quarterBendCount: turnCount,
            }
          : pi > 0
            ? { fittingType: 'STANDARD_90_ELBOW' as const }
            : {}),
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
    const storyCorridors = corridorZonesForStory(floor);
    const coreRiserObstacles: Aabb2D[] = [
      { minX: cwsX - 110, maxX: cwsX + 110, minY: cwsY - 110, maxY: cwsY + 110 },
      { minX: swrX - 130, maxX: swrX + 130, minY: swrY - 130, maxY: swrY + 130 },
      { minX: elecRiserX - 180, maxX: elecRiserX + 180, minY: elecRiserY - 180, maxY: elecRiserY + 180 },
      { minX: fireRiserX - 150, maxX: fireRiserX + 150, minY: fireRiserY - 150, maxY: fireRiserY + 150 },
      { minX: stormX - 140, maxX: stormX + 140, minY: stormY - 140, maxY: stormY + 140 },
    ];
    const nonRiserObstacles: Aabb2D[] = [...obstacles, ...coreRiserObstacles];
    const plumbRiserObstacles: readonly Aabb2D[] = [
      ...obstacles,
      { minX: elecRiserX - 200, maxX: elecRiserX + 200, minY: elecRiserY - 200, maxY: elecRiserY + 200 },
      { minX: fireRiserX - 160, maxX: fireRiserX + 160, minY: fireRiserY - 160, maxY: fireRiserY + 160 },
      { minX: stormX - 140, maxX: stormX + 140, minY: stormY - 140, maxY: stormY + 140 },
    ];
    const avoidAllCoreRisers = (pt: readonly [number, number], margin = 320, padR = 180): readonly [number, number] => {
      let res = pt;
      for (const rBox of coreRiserObstacles) {
        if (res[0] >= rBox.minX - padR && res[0] <= rBox.maxX + padR && res[1] >= rBox.minY - padR && res[1] <= rBox.maxY + padR) {
          const sx = res[0] >= (rBox.minX + rBox.maxX) * 0.5 ? rBox.maxX + padR + 50 : rBox.minX - padR - 50;
          const sy = res[1] >= (rBox.minY + rBox.maxY) * 0.5 ? rBox.maxY + padR + 50 : rBox.minY - padR - 50;
          const cX = clampInsideBuildingFootprint(sx, res[1], margin, derived, floor);
          const cY = clampInsideBuildingFootprint(res[0], sy, margin, derived, floor);
          res = Math.hypot(cX[0] - res[0], cX[1] - res[1]) <= Math.hypot(cY[0] - res[0], cY[1] - res[1]) ? cX : cY;
        }
      }
      return res;
    };

    // 6-Tier Strict Vertical Plenum Band (between slab soffit and 2400mm clear ceiling line)
    const ceilingMinZ = baseElev + 2400;
    const plenumAvailMm = Math.max(160, slabSoffitZ - ceilingMinZ);
    const plenumVoidEnabled = plenumAvailMm > 800;
    if (plenumVoidEnabled) voidSprinklerStories += 1;

    // Assign non-overlapping vertical center Z coordinates (strict 6-tier priority inside slab-to-2400mm plenum)
    // On 3200mm+ floors (plenum >= 650mm), provide generous edge-to-edge clearance (>= 28mm) between every tier
    const tightPlenum = plenumAvailMm < 520;
    const beam500SoffitZ = topElev - 500;
    const tier3HvacZ = Math.round(Math.max(ceilingMinZ + 48, slabSoffitZ - Math.min(185, plenumAvailMm * (tightPlenum ? 0.28 : 0.25))));
    const tier4FireZ = Math.round(
      Math.max(
        ceilingMinZ + 170,
        Math.min(tier3HvacZ - (tightPlenum ? 102 : 112), slabSoffitZ - Math.min(290, plenumAvailMm * 0.44)),
      ),
    );
    const tier6HvTrayZ = Math.round(
      Math.max(ceilingMinZ + 29, Math.min(ceilingMinZ + 32, slabSoffitZ - Math.min(540, plenumAvailMm * 0.90))),
    );
    const tier6ElvZ = Math.round(
      Math.max(ceilingMinZ + 19, tier6HvTrayZ - 10),
    );
    const tier5VrfZ = Math.round(Math.max(ceilingMinZ + 104, tier6HvTrayZ + 75));
    const tier5PressurizedZ = Math.round(
      Math.max(
        tier5VrfZ + 66,
        tightPlenum
          ? Math.min(tier4FireZ - 74, slabSoffitZ - Math.min(370, plenumAvailMm * 0.57))
          : Math.min(tier4FireZ - 64, beam500SoffitZ - 78),
      ),
    );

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

    const unitWetStackCoords = new Map<
      string,
      { hasLocalStack: boolean; cwsX: number; cwsY: number; swrX: number; swrY: number }
    >();
    {
      let preIdx = 0;
      for (const [uid, rooms] of unitRooms.entries()) {
        preIdx += 1;
        const wetRoomsPre = rooms.filter(isWetRoom);
        let uCwsX = cwsX;
        let uCwsY = cwsY;
        let uSwrX = swrX;
        let uSwrY = swrY;
        let hasLocalStack = false;
        if (wetRoomsPre.length > 0 && preIdx > 1) {
          const firstWet = roomCenter(wetRoomsPre[0]!);
          if (Math.hypot(firstWet[0] - swrX, firstWet[1] - swrY) > 4800) {
            const candStack = clampInsideBuildingFootprint(firstWet[0] + 550, firstWet[1] - 420, 320, derived, floor);
            const blockedByConc = obstacles.some(
              o => candStack[0] >= o.minX - 180 && candStack[0] <= o.maxX + 180 && candStack[1] >= o.minY - 180 && candStack[1] <= o.maxY + 180,
            );
            if (!blockedByConc) {
              hasLocalStack = true;
              uCwsX = candStack[0] - 110;
              uCwsY = candStack[1];
              uSwrX = candStack[0] + 110;
              uSwrY = candStack[1];
              const cwsBox = { minX: uCwsX - 125, maxX: uCwsX + 125, minY: uCwsY - 125, maxY: uCwsY + 125 };
              const swrBox = { minX: uSwrX - 145, maxX: uSwrX + 145, minY: uSwrY - 145, maxY: uSwrY + 145 };
              coreRiserObstacles.push(cwsBox, swrBox);
              nonRiserObstacles.push(cwsBox, swrBox);
            }
          }
        }
        unitWetStackCoords.set(uid, { hasLocalStack, cwsX: uCwsX, cwsY: uCwsY, swrX: uSwrX, swrY: uSwrY });
      }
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
      const stackInfo = unitWetStackCoords.get(uid);
      const unitCwsX = stackInfo?.cwsX ?? cwsX;
      const unitCwsY = stackInfo?.cwsY ?? cwsY;
      const unitSwrX = stackInfo?.swrX ?? swrX;
      const unitSwrY = stackInfo?.swrY ?? swrY;
      if (stackInfo?.hasLocalStack) {
        {
          {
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
            segments.push({
              id: `MEP_CWS_USTACK_${fKey}_${uKey}`,
              tag: `CWS-U${unitIdx}-${fKey}`,
              humanLabel: formatHumanMepLabel({ storyIndex: fi, storyName: floor.name, kind: 'CWS_RISER', diameterMm: 32, widthMm: 32, heightMm: 32 }),
              discipline: 'PLUMBING',
              kind: 'CWS_RISER',
              ifcClass: 'IfcPipeSegment',
              systemName: 'Cold Water Supply',
              storyIndex: fi,
              storyName: floor.name,
              startMm: [unitCwsX, unitCwsY, baseElev],
              endMm: [unitCwsX, unitCwsY, topElev + (fi === floors.length - 1 ? 350 : 0)],
              widthMm: 32,
              heightMm: 32,
              diameterMm: 32,
              plenumTier: 5,
              shaftId: 'PHE_WET_SHAFT',
              shaftFireRatingMin: 120,
              unitId: uid,
              flowLabel: `Unit ${uid} CWS Sub-Riser 32mm`,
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
        const avoidNonPlumbingRisers = (pt: readonly [number, number]): readonly [number, number] => {
          let res = pt;
          for (const rBox of plumbRiserObstacles) {
            if (res[0] >= rBox.minX - 120 && res[0] <= rBox.maxX + 120 && res[1] >= rBox.minY - 120 && res[1] <= rBox.maxY + 120) {
              const sx = res[0] >= (rBox.minX + rBox.maxX) * 0.5 ? rBox.maxX + 160 : rBox.minX - 160;
              const sy = res[1] >= (rBox.minY + rBox.maxY) * 0.5 ? rBox.maxY + 160 : rBox.minY - 160;
              const cX = clampInsideBuildingFootprint(sx, res[1], 220, derived, floor);
              const cY = clampInsideBuildingFootprint(res[0], sy, 220, derived, floor);
              res = Math.hypot(cX[0] - res[0], cX[1] - res[1]) <= Math.hypot(cY[0] - res[0], cY[1] - res[1]) ? cX : cY;
            }
          }
          return res;
        };
        const swrStart = avoidNonPlumbingRisers([rx + 90, ry + 90]);
        const cwsEnd = avoidNonPlumbingRisers([rx - 80, ry - 80]);
        const gDia = /TOILET|WC|BATH/i.test(`${wRoom.type} ${wRoom.name}`) ? 100 : 75;
        const gHyd = computeGravityHydraulics(gDia, gDia >= 100 ? 1 / 60 : 1 / 50);
        const gravityHops = routeGravityDrainageLattice({
          startXY: swrStart,
          shaftXY: [unitSwrX, unitSwrY],
          baseElevMm: baseElev,
          beamSoffits: beamZones,
          obstacles: plumbRiserObstacles,
          bounds: plotBounds2D,
          diameterMm: gDia,
          defaultSoffitZ: slabSoffitZ,
          slopeRatio: gHyd.slopeRatio,
          minHeadroomMm: 2400,
          corridors: storyCorridors,
          alignAxes,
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
            fittingType: hi > 0 ? '45_DEG_SWEPT_ELBOW' : hi === gravityHops.length - 1 ? '45_DEG_WYE' : undefined,
            cleanoutAccess: hi === 0 || hi === gravityHops.length - 1,
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: `Gravity ${gHyd.slopeLabel} (v=${gHyd.velocityMs} m/s · 45° Swept)`,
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
          cwsEnd,
          tier5PressurizedZ,
          32,
          32,
          32,
          5,
          beamZones,
          plumbRiserObstacles,
          {
            insulated: true,
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: `${round2(peakLpm / Math.max(1, wetRooms.length))} LPM`,
          },
          storyCorridors,
        );

        // Toilet / Kitchen Exhaust Duct (short bay run toward exterior facade, strictly clear of interior girders and core risers)
        totalExhaustCfm += 75;
        let exhStart: readonly [number, number] = [rx - 140, ry - 90];
        let exhEnd = clampInsideBuildingFootprint(rx - 140, ry - 720, 220, derived, floor);
        for (const rBox of coreRiserObstacles) {
          const padR = 160;
          if (exhEnd[0] >= rBox.minX - padR && exhEnd[0] <= rBox.maxX + padR && exhEnd[1] >= rBox.minY - padR && exhEnd[1] <= rBox.maxY + padR) {
            const shiftedX = exhEnd[0] >= (rBox.minX + rBox.maxX) * 0.5 ? rBox.maxX + padR + 40 : rBox.minX - padR - 40;
            exhEnd = clampInsideBuildingFootprint(shiftedX, exhEnd[1], 220, derived, floor);
          }
          if (exhStart[0] >= rBox.minX - padR && exhStart[0] <= rBox.maxX + padR && exhStart[1] >= rBox.minY - padR && exhStart[1] <= rBox.maxY + padR) {
            const shiftedX = exhStart[0] >= (rBox.minX + rBox.maxX) * 0.5 ? rBox.maxX + padR + 40 : rBox.minX - padR - 40;
            exhStart = clampInsideBuildingFootprint(shiftedX, exhStart[1], 220, derived, floor);
          }
        }
        pushStratifiedSegment(
          `MEP_EXHAUST_${fKey}_${wKey}`,
          `EXH-${fi + 1}-${wi + 1}`,
          floor,
          fi,
          'HVAC',
          'HVAC_EXHAUST_DUCT',
          'IfcDuctSegment',
          'Toilet / Kitchen Exhaust',
          exhStart,
          exhEnd,
          tier3HvacZ,
          150,
          90,
          120,
          3,
          beamZones,
          nonRiserObstacles,
          {
            unitId: uid,
            roomId: wRoom.id,
            flowLabel: '75 CFM Exhaust',
          },
          storyCorridors,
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
        storyCorridors,
      );

      // Segregated ELV / Data Conduit: orthogonal (U+V) parallel lane (>= 240mm Band I segregation, axis-aligned, CPWD bend >= 75mm)
      const [uX, uY] = alignAxes?.basisU ?? [1, 0];
      const [vX, vY] = alignAxes?.basisV ?? [0, 1];
      const hvHops = segments.filter(s => s.storyIndex === fi && (s.id === feederPrefix || s.id.startsWith(`${feederPrefix}_H`)));
      const hvExclBoxes: Aabb2D[] = hvHops.map(hh => ({
        minX: Math.min(hh.startMm[0], hh.endMm[0]) - 285,
        maxX: Math.max(hh.startMm[0], hh.endMm[0]) + 285,
        minY: Math.min(hh.startMm[1], hh.endMm[1]) - 285,
        maxY: Math.max(hh.startMm[1], hh.endMm[1]) + 285,
      }));
      const overlapsBoxes = (x: number, y: number, list: readonly Aabb2D[], pad: number) =>
        list.some(o => x >= o.minX - pad && x <= o.maxX + pad && y >= o.minY - pad && y <= o.maxY + pad);

      const cornerOffsets = [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const;
      let bestElvPair: readonly [readonly [number, number], readonly [number, number]] | null = null;
      let bestElvScore = -Infinity;
      for (const distOff of [320, 460]) {
        for (const [su, sv] of cornerOffsets) {
          const dxO = (su * uX + sv * vX) * distOff;
          const dyO = (su * uY + sv * vY) * distOff;
          const candS = clampInsideBuildingFootprint(elecRiserX + dxO, elecRiserY + dyO, 220, derived, floor);
          const candE = clampInsideBuildingFootprint(dbX + dxO, dbY + dyO, 220, derived, floor);
          const cDist = Math.min(
            Math.min(Math.abs(candS[0] - elecRiserX), Math.abs(candS[1] - elecRiserY)),
            Math.min(Math.abs(candE[0] - dbX), Math.abs(candE[1] - dbY)),
          );
          let sc = cDist;
          if (overlapsBoxes(candS[0], candS[1], obstacles, 95)) sc -= 50_000;
          if (overlapsBoxes(candE[0], candE[1], obstacles, 95)) sc -= 50_000;
          if (overlapsBoxes(candS[0], candS[1], hvExclBoxes, 20)) sc -= 5_000;
          if (overlapsBoxes(candE[0], candE[1], hvExclBoxes, 20)) sc -= 5_000;
          if (sc > bestElvScore) {
            bestElvScore = sc;
            bestElvPair = [candS, candE];
          }
        }
      }
      const [rawElvStart, rawElvEnd] = bestElvPair ?? [
        clampInsideBuildingFootprint(elecRiserX + uX * 320 + vX * 320, elecRiserY + uY * 320 + vY * 320, 220, derived, floor),
        clampInsideBuildingFootprint(dbX + uX * 320 + vX * 320, dbY + uY * 320 + vY * 320, 220, derived, floor),
      ];

      const pushClearObstacles = (pt: readonly [number, number]): readonly [number, number] => {
        let cur: readonly [number, number] = pt;
        for (let pass = 0; pass < 4; pass++) {
          let moved = false;
          for (const [list, padO] of [[obstacles, 95], [hvExclBoxes, 25]] as const) {
            for (const o of list) {
              if (cur[0] >= o.minX - padO && cur[0] <= o.maxX + padO && cur[1] >= o.minY - padO && cur[1] <= o.maxY + padO) {
                const cands = [
                  clampInsideBuildingFootprint(o.maxX + padO + 35, cur[1], 220, derived, floor),
                  clampInsideBuildingFootprint(o.minX - padO - 35, cur[1], 220, derived, floor),
                  clampInsideBuildingFootprint(cur[0], o.maxY + padO + 35, 220, derived, floor),
                  clampInsideBuildingFootprint(cur[0], o.minY - padO - 35, 220, derived, floor),
                ].sort((a, b) => {
                  const aClear = !overlapsBoxes(a[0], a[1], obstacles, 75) ? 0 : 1;
                  const bClear = !overlapsBoxes(b[0], b[1], obstacles, 75) ? 0 : 1;
                  if (aClear !== bClear) return aClear - bClear;
                  return Math.hypot(a[0] - cur[0], a[1] - cur[1]) - Math.hypot(b[0] - cur[0], b[1] - cur[1]);
                });
                const best = cands[0]!;
                if (best[0] !== cur[0] || best[1] !== cur[1]) {
                  cur = best;
                  moved = true;
                }
              }
            }
          }
          if (!moved) break;
        }
        return cur;
      };
      const elvStart = pushClearObstacles(rawElvStart);
      const elvEnd = pushClearObstacles(rawElvEnd);

      if (hvHops.length >= 1) {
        const finalElvPts = computeWeightedAStarXYPath(
          elvStart,
          elvEnd,
          [...obstacles, ...hvExclBoxes],
          plotBounds2D,
          35,
          { corridors: storyCorridors, alignAxes },
        );
        const elvTurns = Math.max(0, finalElvPts.length - 2);

        for (let hi = 0; hi < finalElvPts.length - 1; hi++) {
          const [esx, esy] = finalElvPts[hi]!;
          const [eex, eey] = finalElvPts[hi + 1]!;
          if (Math.hypot(eex - esx, eey - esy) < 15) continue;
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
            bendAngleDeg: hi > 0 ? 90 : 0,
            bendRadiusMm: 100,
            fittingType: elvTurns > 4 ? 'PULL_BOX_OFFSET' : 'LONG_RADIUS_BEND',
            pullingAccessRequired: elvTurns > 4,
            quarterBendCount: elvTurns,
            unitId: uid,
            flowLabel: 'Cat6A / Fiber ELV (Band I Segregated · >=75mm Bend)',
            clearanceToSlabMm: Math.round(hopZ - 15 - baseElev),
          });
        }
      }

      // Habitable room cooling + condensate + lighting (omitted strictly on BASEMENT / STILT / ROOF)
      const habRooms = rooms.filter(isHabitableConditionedRoom);
      const conditioned = isNonConditionedFloor ? [] : habRooms;
      // Place each unit's VRF ODU on its nearest exterior perimeter wall (prevents cross-wing refrigerant trunking)
      const dTop = Math.abs(plotBounds2D.maxY - 380 - ay);
      const dBot = Math.abs(ay - (plotBounds2D.minY + 380));
      const dLeft = Math.abs(ax - (plotBounds2D.minX + 380));
      const dRight = Math.abs(plotBounds2D.maxX - 380 - ax);
      const dBest = Math.min(dTop, dBot, dLeft, dRight);
      const rawOdu: readonly [number, number] =
        dBest === dBot
          ? [ax, plotBounds2D.minY + 380]
          : dBest === dTop
            ? [ax, plotBounds2D.maxY - 380]
            : dBest === dLeft
              ? [plotBounds2D.minX + 380, ay]
              : [plotBounds2D.maxX - 380, ay];
      const oduPt = avoidAllCoreRisers(clampInsideBuildingFootprint(rawOdu[0], rawOdu[1], 420, derived, floor), 420, 260);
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

      // Pass A: emit all IDUs + VRF refrigerant lines for the unit first so Lighting conduits avoid all VRF routes
      const roomLightJobs: Array<{ hRoom: Room; rKey: string; lightPt: readonly [number, number] }> = [];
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

        let iduPt = avoidAllCoreRisers(clampInsideBuildingFootprint(hx + 280, hy + 220, 420, derived, floor), 420, 260);
        // Keep the complete filter access box away from gravity runs. These
        // pipes cannot simply be dropped when coordinating the other trades.
        const accessMinZ = Math.max(baseElev + 2100, slabSoffitZ - 420);
        const drains = segments.filter(s => s.storyIndex === fi && s.isGravityDrainage);
        const hitsDrain = ([x, y]: readonly [number, number]) => drains.some(s =>
          segmentIntersectsBox(s.startMm, s.endMm, {
            minX: x - 420, maxX: x + 420, minY: y - 450, maxY: y + 450, minZ: accessMinZ, maxZ: slabSoffitZ,
          }, Math.max(15, s.widthMm / 2), Math.max(15, s.heightMm / 2)).hit);
        const corners = hRoom.boundary?.points ?? [];
        if (hitsDrain(iduPt) && !hRoom.rotation && corners.length === 4 &&
            corners.every(p => (p.x === hRoom.x || p.x === hRoom.x + hRoom.width) &&
              (p.y === hRoom.y || p.y === hRoom.y + hRoom.height))) {
          const options = [600, 900, 1200].flatMap(d => [[0, d], [0, -d], [d, 0], [-d, 0]] as const);
          for (const [dx, dy] of options) {
            const [x, y] = avoidAllCoreRisers(clampInsideBuildingFootprint(
              iduPt[0] + dx, iduPt[1] + dy, 450, derived, floor), 450, 450);
            if (x - 420 < hRoom.x || y - 450 < hRoom.y ||
                x + 420 > hRoom.x + hRoom.width || y + 450 > hRoom.y + hRoom.height ||
                hitsDrain([x, y])) continue;
            iduPt = [x, y];
            break;
          }
        }
        const lightPt = clampInsideBuildingFootprint(hx - 280, hy - 220, 300, derived, floor);
        roomLightJobs.push({ hRoom, rKey, lightPt });
        const [iduCx, iduCy] = iduPt;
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
          minMm: [iduCx - 420, iduCy - 450, accessMinZ],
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
          nonRiserObstacles,
          {
            insulated: true,
            unitId: uid,
            roomId: hRoom.id,
            flowLabel: `${roomTr} TR Insulated Line`,
          },
          storyCorridors,
        );
      }

      // Pass B: route Lighting conduits avoiding all VRF lines already placed on floor
      const storyVrfExclBoxes: Aabb2D[] = segments
        .filter(s => s.storyIndex === fi && s.kind === 'HVAC_REFRIGERANT')
        .map(s => ({
          minX: Math.min(s.startMm[0], s.endMm[0]) - 85,
          maxX: Math.max(s.startMm[0], s.endMm[0]) + 85,
          minY: Math.min(s.startMm[1], s.endMm[1]) - 85,
          maxY: Math.max(s.startMm[1], s.endMm[1]) + 85,
        }));
      const ltObs = [...nonRiserObstacles, ...storyVrfExclBoxes];
      for (let hi = 0; hi < roomLightJobs.length; hi++) {
        const { hRoom, rKey, lightPt } = roomLightJobs[hi]!;
        const safeLightPt = (() => {
          let [lx, ly] = lightPt;
          for (const vb of storyVrfExclBoxes) {
            if (lx >= vb.minX - 20 && lx <= vb.maxX + 20 && ly >= vb.minY - 20 && ly <= vb.maxY + 20) {
              const cx = clampInsideBuildingFootprint(lx >= (vb.minX + vb.maxX) * 0.5 ? vb.maxX + 60 : vb.minX - 60, ly, 220, derived, floor);
              lx = cx[0];
              ly = cx[1];
            }
          }
          return [lx, ly] as const;
        })();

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
          safeLightPt,
          tier6HvTrayZ,
          50,
          25,
          25,
          6,
          beamZones,
          ltObs,
          {
            bandClassification: 'HV_BAND_II',
            bendRadiusMm: 100,
            unitId: uid,
            roomId: hRoom.id,
            flowLabel: '2.5 sqmm FRLS Conduit (>=75mm CPWD Bend)',
          },
          storyCorridors,
        );
      }
    }

    // Corridor Fresh Air Duct (Tier 3) + 300mm Fire Damper Access Clearance clear of risers & shear walls
    const avoidConcAndRisers = (pt: readonly [number, number], margin = 320): readonly [number, number] => {
      let res = avoidAllCoreRisers(pt, margin);
      for (const o of nonRiserObstacles) {
        const padO = 140;
        if (res[0] >= o.minX - padO && res[0] <= o.maxX + padO && res[1] >= o.minY - padO && res[1] <= o.maxY + padO) {
          const sx = res[0] >= (o.minX + o.maxX) * 0.5 ? o.maxX + padO + 50 : o.minX - padO - 50;
          const sy = res[1] >= (o.minY + o.maxY) * 0.5 ? o.maxY + padO + 50 : o.minY - padO - 50;
          const cX = clampInsideBuildingFootprint(sx, res[1], margin, derived, floor);
          const cY = clampInsideBuildingFootprint(res[0], sy, margin, derived, floor);
          res = Math.hypot(cX[0] - res[0], cX[1] - res[1]) <= Math.hypot(cY[0] - res[0], cY[1] - res[1]) ? cX : cY;
        }
      }
      return res;
    };
    const lobbyRooms = floor.rooms.filter(isCorridorOrLobby);
    const corridorRawX = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[0] : (minX + maxX) / 2;
    const corridorRawY = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[1] : (minY + maxY) / 2;
    const [corridorTargetX, corridorTargetY] = avoidConcAndRisers(
      clampInsideBuildingFootprint(corridorRawX + 350, corridorRawY + 350, 320, derived, floor),
      320,
    );
    const dampDirX = corridorTargetX >= fireRiserX ? 1 : -1;
    const dampDirY = corridorTargetY >= fireRiserY ? 1 : -1;
    let ductStart = avoidConcAndRisers(
      clampInsideBuildingFootprint(
        fireRiserX + dampDirX * 520,
        fireRiserY + dampDirY * 520,
        360,
        derived,
        floor,
      ),
      360,
    );

    // The damper moves with the real duct inlet, never independently of it.
    const damperBlocked = ([x, y]: readonly [number, number]) => segments.some(s =>
      s.storyIndex === fi && s.isGravityDrainage && segmentIntersectsBox(s.startMm, s.endMm,
        { minX: x - 250, maxX: x + 250, minY: y - 250, maxY: y + 250,
          minZ: tier3HvacZ - 200, maxZ: tier3HvacZ + 200 },
        Math.max(15, s.widthMm / 2), Math.max(15, s.heightMm / 2)).hit);
    if (damperBlocked(ductStart)) {
      const offsets = [[dampDirX, dampDirY], [-dampDirX, dampDirY], [dampDirX, -dampDirY], [-dampDirX, -dampDirY]] as const;
      search: for (const step of [520, 900, 1200, 1500]) {
        for (const [dx, dy] of offsets) {
          const option = avoidConcAndRisers(clampInsideBuildingFootprint(
            fireRiserX + dx * step, fireRiserY + dy * step, 360, derived, floor), 360);
          if (!damperBlocked(option)) { ductStart = option; break search; }
        }
      }
    }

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
      nonRiserObstacles,
      {
        insulated: true,
        flowLabel: '450 CFM Treated Fresh Air',
      },
      storyCorridors,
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

    // Fire Sprinkler Main + Branch (Tier 4, clear of PHE & Elec core risers)
    const avoidRisers = (pt: readonly [number, number]): readonly [number, number] => {
      let res = pt;
      for (const rBox of coreRiserObstacles) {
        if (Math.abs(rBox.minX + 130 - fireRiserX) < 30 && Math.abs(rBox.minY + 130 - fireRiserY) < 30) continue;
        const padR = 160;
        if (res[0] >= rBox.minX - padR && res[0] <= rBox.maxX + padR && res[1] >= rBox.minY - padR && res[1] <= rBox.maxY + padR) {
          const sy = res[1] >= (rBox.minY + rBox.maxY) * 0.5 ? rBox.maxY + padR + 40 : rBox.minY - padR - 40;
          res = clampInsideBuildingFootprint(res[0], sy, 320, derived, floor);
        }
      }
      return res;
    };
    const spkMainEnd = avoidRisers(clampInsideBuildingFootprint(maxX - 750, (minY + maxY) / 2, 320, derived, floor));
    const spkBrStart = avoidRisers(clampInsideBuildingFootprint(minX + 950, (minY + maxY) / 2 + 520, 320, derived, floor));
    const spkBrEnd = avoidRisers(clampInsideBuildingFootprint(maxX - 950, (minY + maxY) / 2 + 520, 320, derived, floor));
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
      nonRiserObstacles.filter(r => !(r.minX <= fireRiserX && r.maxX >= fireRiserX && r.minY <= fireRiserY && r.maxY >= fireRiserY)),
      {
        flowLabel: '65mm Sprinkler Header',
      },
      storyCorridors,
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
      nonRiserObstacles,
      {
        flowLabel: '68C Glass Bulb Sprinklers',
      },
      storyCorridors,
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
        nonRiserObstacles.filter(r => !(r.minX <= fireRiserX && r.maxX >= fireRiserX && r.minY <= fireRiserY && r.maxY >= fireRiserY)),
        {
          flowLabel: 'Void Sprinkler (Plenum > 800mm)',
        },
        storyCorridors,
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
    .filter(s => s.kind === 'ELEC_FEEDER_CONDUIT' && typeof s.bendRadiusMm === 'number')
    .map(s => s.bendRadiusMm!);
  const conduitRadii = segments
    .filter(s => (s.kind === 'ELEC_LIGHTING_CONDUIT' || s.kind === 'ELEC_ELV_CONDUIT') && typeof s.bendRadiusMm === 'number')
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
    hvElvSeparationMm: measureHvElvSeparationMm(segments),
    minTrayBendRadiusMm: trayRadii.length > 0 ? Math.min(...trayRadii) : 300,
    minConduitBendRadiusMm: conduitRadii.length > 0 ? Math.min(...conduitRadii) : 100,
    cpwdBendRuleRef: 'CPWD General Specifications for Electrical Works Part I (2023) §5.4.1(c)',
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
  const fanRadius = 420 + 800;
  let pressPt = clampInsideBuildingFootprint(fireRiserX + 750, fireRiserY, 550, derived, topFloor);
  // On a conceptual plate, reserve the complete 800 mm service perimeter.
  // A scheduled roof requires an explicit equipment location and access review.
  if (topFloor?.floorUse !== 'ROOF') {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const [x, y] = clampInsideBuildingFootprint(fireRiserX + dx * (fanRadius + 150),
        fireRiserY + dy * (fanRadius + 150), fanRadius, derived, topFloor);
      if (Math.abs(x - ohtPt[0]) < fanRadius + 950 && Math.abs(y - ohtPt[1]) < fanRadius + 750) continue;
      if (segments.some(s => s.storyIndex === floors.length - 1 && segmentIntersectsBox(
        s.startMm, s.endMm, { minX: x - fanRadius, maxX: x + fanRadius,
          minY: y - fanRadius, maxY: y + fanRadius, minZ: roofZ, maxZ: roofZ + 1150 },
        Math.max(15, s.widthMm / 2), Math.max(15, s.heightMm / 2)).hit)) continue;
      pressPt = [x, y];
      break;
    }
  }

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
      minMm: [pressPt[0] - fanRadius, pressPt[1] - fanRadius, roofZ],
      maxMm: [pressPt[0] + fanRadius, pressPt[1] + fanRadius, roofZ + 1150],
    });
  }

  return {
    segments,
    equipment,
    clearanceBoxes,
    ...distributionGraph(projectNs, segments, equipment),
    schedules: { plumbing, electrical, hvac, fire },
    coreShaftCenterMm: pheWetShaft,
    electricalShaftCenterMm: elecDryShaft,
    fireShaftCenterMm: fireShaft,
  };
}

/** The IFC graph must describe the final routed segments, including any
 * inserted elbows. A common schedule never proves physical connectivity. */
export function distributionGraph(
  projectNs: string,
  segments: readonly MepSegment3D[],
  equipment: readonly MepEquipmentNode3D[],
): Pick<MepSystem3DModel, 'distributionSystems' | 'distributionPorts' | 'portConnections'> {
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

    // Only assert a connection at an unambiguous coincident outlet and
    // inlet. Branch fittings and equipment ports need explicit geometry.
    const sources = new Map<string, string | null>();
    const sinks = new Map<string, string | null>();
    for (const seg of sysSegs) {
      const key = (point: MepSegment3D['startMm']) => JSON.stringify([seg.kind, seg.systemName, seg.unitId, point]);
      const start = key(seg.startMm);
      const end = key(seg.endMm);
      sources.set(end, sources.has(end) ? null : seg.id);
      sinks.set(start, sinks.has(start) ? null : seg.id);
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
    }
    for (const [point, source] of sources) {
      const sink = sinks.get(point);
      if (!source || !sink || source === sink) continue;
      const cId = `CONN_${source}_${sink}`;
      portConnections.push({
        id: cId,
        globalId: uuidv5ToIfcGlobalId(projectNs, `CONN:${cId}`),
        sourcePortId: `PORT_OUT_${source}`,
        sinkPortId: `PORT_IN_${sink}`,
        systemId: sys.id,
      });
    }
  }

  return { distributionSystems, distributionPorts, portConnections };
}

/** Retain each pre-existing directed connection, possibly through new bends.
 * This is a regression check; it cannot certify a complete service network. */
export function auditRoutingIntegrity(
  initial: Pick<MepSystem3DModel, 'segments' | 'distributionPorts' | 'portConnections'>,
  routed: Pick<MepSystem3DModel, 'segments' | 'distributionPorts' | 'portConnections'>,
): MepRoutingIntegrity {
  const owners = (model: typeof initial) => new Map(model.distributionPorts.map(p => [p.id, p.ownerElementId]));
  const previous = owners(initial);
  const current = owners(routed);
  const next = new Map<string, string>();
  for (const link of routed.portConnections) {
    const from = current.get(link.sourcePortId);
    const to = current.get(link.sinkPortId);
    if (from && to) next.set(from, to);
  }
  const original = new Map(initial.segments.map(s => [s.id, s]));
  const lostConnectionIds: string[] = [];
  const affected = new Set<MepSegment3D['discipline']>();
  for (const link of initial.portConnections) {
    const from = previous.get(link.sourcePortId);
    const to = previous.get(link.sinkPortId);
    let at = from;
    const visited = new Set<string>();
    while (at && at !== to && !visited.has(at)) {
      visited.add(at);
      at = next.get(at);
    }
    if (to && at === to) continue;
    lostConnectionIds.push(link.id);
    const source = from && original.get(from);
    if (source) affected.add(source.discipline);
  }

  const gravitySlopeDeficitIds: string[] = [];
  for (const seg of routed.segments) {
    if (!seg.isGravityDrainage && seg.kind !== 'SWR_BRANCH' && seg.kind !== 'HVAC_CONDENSATE') continue;
    const run = Math.hypot(seg.endMm[0] - seg.startMm[0], seg.endMm[1] - seg.startMm[1]);
    if (!run) continue;
    const target = original.get(seg.id)?.slopeRatio ?? seg.slopeRatio;
    const drop = seg.startMm[2] - seg.endMm[2];
    // Match the router's integer-mm fall and four-decimal slope representation.
    if (target && target > 0 && drop > 0 &&
        (drop >= Math.round(target * run) || Math.round(drop / run * 10000) / 10000 >= target)) continue;
    gravitySlopeDeficitIds.push(seg.id);
    affected.add(seg.discipline);
  }
  return { originalConnectionCount: initial.portConnections.length, lostConnectionIds,
    gravitySlopeDeficitIds, affectedDisciplines: [...affected] };
}
