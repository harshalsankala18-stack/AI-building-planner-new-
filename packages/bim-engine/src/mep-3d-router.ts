import type { Building, Floor, Point, Room } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame } from '@ai-floor-planner/structural-engine';
import type {
  ElectricalSchedule,
  ElectricalUnitScheduleRow,
  FireSafetySchedule,
  HvacRoomScheduleRow,
  HvacSchedule,
  MepEquipmentNode3D,
  MepSegment3D,
  MepSystem3DModel,
  PlumbingSchedule,
  PlumbingUnitScheduleRow,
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

function unitIdForRoom(room: Room, floorIndex: number): string {
  if (room.unitId && room.unitId.trim().length > 0) return room.unitId;
  return `UNIT-L${floorIndex + 1}`;
}

function pickShaftCenter(
  floor: Floor | undefined,
  derived: DerivedBuildingFrame,
): readonly [number, number] {
  if (derived.shearWalls.length > 0) {
    let sx = 0;
    let sy = 0;
    for (const sw of derived.shearWalls) {
      sx += (sw.startMm[0] + sw.endMm[0]) / 2;
      sy += (sw.startMm[1] + sw.endMm[1]) / 2;
    }
    const cx = sx / derived.shearWalls.length;
    const cy = sy / derived.shearWalls.length;
    return [cx, Math.max(derived.boundsMm.minY + 900, cy - 500)];
  }
  if (floor && floor.stairs && floor.stairs.length > 0) {
    const st = floor.stairs[0]!;
    return [st.x + st.width / 2, st.y + st.length / 2];
  }
  return [
    (derived.boundsMm.minX + derived.boundsMm.maxX) / 2,
    (derived.boundsMm.minY + derived.boundsMm.maxY) / 2,
  ];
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

/**
 * Generates coordinated 3D Plumbing, Electrical, HVAC, and Fire-Safety MEP geometry
 * anchored to real room centroids, core shafts, site bounds, and story elevations.
 */
export function buildMepSystem3D(
  building: Building,
  derived: DerivedBuildingFrame,
): MepSystem3DModel {
  const segments: MepSegment3D[] = [];
  const equipment: MepEquipmentNode3D[] = [];

  const floors = building.floors.length > 0
    ? [...building.floors].sort((a, b) => a.level - b.level)
    : [];
  const levels = derived.levels;
  const firstFloor = floors[0];
  const coreShaft = pickShaftCenter(firstFloor, derived);
  const [shaftX, shaftY] = coreShaft;
  const topLevel = levels[levels.length - 1];
  const roofZ = topLevel?.levelElevationMm ?? 3200;
  const minX = derived.boundsMm.minX;
  const maxX = derived.boundsMm.maxX;
  const minY = derived.boundsMm.minY;
  const maxY = derived.boundsMm.maxY;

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

  // Vertical riser stacks spaced cleanly at the core shaft
  const cwsX = shaftX - 350;
  const cwsY = shaftY - 250;
  const swrX = shaftX - 150;
  const swrY = shaftY - 250;
  const stormX = minX + 250;
  const stormY = maxY - 250;
  const elecRiserX = shaftX + 200;
  const elecRiserY = shaftY - 250;
  const fireRiserX = shaftX + 420;
  const fireRiserY = shaftY - 250;

  // Compute global occupancy / demand first across all residential floors
  const residentialFloors = floors.filter(
    f => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'ROOF' && f.floorUse !== 'BASEMENT' && f.level >= 0,
  );
  const activeUnitFloors = residentialFloors.length > 0 ? residentialFloors : floors;

  for (let fi = 0; fi < floors.length; fi++) {
    const floor = floors[fi]!;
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
    // Initial plenum routing zone intentionally inside [topElev - beamDepthMm, topElev - slabThick]
    // so horizontal runs crossing structural beams demonstrate realistic ceiling clashes prior to 1-click Auto-Reroute.
    const beamSoffitBand = topElev - slabThick - 95;

    // 1. Vertical Risers per story
    segments.push({
      id: `MEP_CWS_RISER_L${fi + 1}`,
      tag: `CWS-R1-L${fi + 1}`,
      discipline: 'PLUMBING',
      kind: 'CWS_RISER',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Cold Water Supply',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [cwsX, cwsY, baseElev],
      endMm: [cwsX, cwsY, topElev + (fi === floors.length - 1 ? 450 : 0)],
      widthMm: 50,
      heightMm: 50,
      diameterMm: 50,
      flowLabel: 'Pressurized CWS Header',
    });

    segments.push({
      id: `MEP_SWR_STACK_L${fi + 1}`,
      tag: `SWR-S1-L${fi + 1}`,
      discipline: 'PLUMBING',
      kind: 'SWR_SOIL_STACK',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Soil & Waste Drainage',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [swrX, swrY, Math.max(-900, baseElev - 150)],
      endMm: [swrX, swrY, topElev + 600],
      widthMm: 110,
      heightMm: 110,
      diameterMm: 110,
      flowLabel: 'Gravity Soil Stack 110mm',
    });

    segments.push({
      id: `MEP_STORM_DRAIN_L${fi + 1}`,
      tag: `RWDP-L${fi + 1}`,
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
      flowLabel: 'Rainwater Downcomer 110mm',
    });

    segments.push({
      id: `MEP_ELEC_RISER_L${fi + 1}`,
      tag: `RM-BUS-L${fi + 1}`,
      discipline: 'ELECTRICAL',
      kind: 'ELEC_RISING_MAIN',
      ifcClass: 'IfcCableCarrierSegment',
      systemName: 'LT Rising Main 3-Ph',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [elecRiserX, elecRiserY, baseElev],
      endMm: [elecRiserX, elecRiserY, topElev],
      widthMm: 200,
      heightMm: 75,
      diameterMm: 120,
      flowLabel: '415V 3-Ph Rising Busbar',
    });

    segments.push({
      id: `MEP_FIRE_RISER_L${fi + 1}`,
      tag: `WR-150-L${fi + 1}`,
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
      flowLabel: '150mm MS Fire Wet Riser',
    });

    // Hydrant cabinet on each story landing
    hydrantValveCount += 1;
    hoseReelCount += 1;
    equipment.push({
      id: `EQ_HYDRANT_L${fi + 1}`,
      tag: `FHC-L${fi + 1}`,
      discipline: 'FIRE',
      kind: 'HYDRANT_VALVE_CABINET',
      ifcClass: 'IfcFireSuppressionTerminal',
      name: `Fire Hose & Landing Valve L${fi + 1}`,
      storyIndex: fi,
      storyName: floor.name,
      minMm: [fireRiserX + 180, fireRiserY - 180, baseElev + 900],
      maxMm: [fireRiserX + 780, fireRiserY + 120, baseElev + 2100],
      capacityLabel: '2 x 63mm Gunmetal Hydrant + 30m Hose Reel',
      loadLabel: '900 LPM @ 3.5 bar',
    });

    // Collect rooms grouped by apartment unit on this floor
    const unitRooms = new Map<string, Room[]>();
    for (const room of floor.rooms) {
      if (room.openToSky) continue;
      const uid = unitIdForRoom(room, fi);
      const list = unitRooms.get(uid) ?? [];
      list.push(room);
      unitRooms.set(uid, list);
    }

    // If floor has rooms, route branches per room & unit
    let unitIdx = 0;
    for (const [uid, rooms] of unitRooms.entries()) {
      unitIdx += 1;
      const isActiveFloor = activeUnitFloors.includes(floor);
      if (isActiveFloor) totalUnitCount += 1;

      const unitAreaM2 = rooms.reduce((acc, r) => acc + Math.max(2, r.area > 1000 ? r.area / 1_000_000 : r.area), 0);
      const unitAreaSqFt = Math.max(350, Math.round(unitAreaM2 * 10.7639));
      if (isActiveFloor) totalDwellingAreaSqFt += unitAreaSqFt;

      // Wet rooms -> Plumbing CWS + SWR sloped branches
      const wetRooms = rooms.filter(isWetRoom);
      let unitDfu = Math.max(6, wetRooms.length * 6);
      let unitWsfu = Math.max(5, wetRooms.length * 4.5);
      if (wetRooms.length === 0 && rooms.length > 0) {
        // Ensure every unit still gets basic utility plumbing takeoff
        unitDfu = 6;
        unitWsfu = 5;
      }

      totalDfu += unitDfu;
      totalWsfu += unitWsfu;
      const peakLpm = round2(Math.max(12, 4.4 * Math.pow(unitWsfu, 0.56)));

      plumbingRows.push({
        unitId: `${uid}-L${fi + 1}`,
        storyName: floor.name,
        fixturesCount: Math.max(3, wetRooms.length * 3),
        totalDfu: unitDfu,
        totalWsfu: round2(unitWsfu),
        peakDemandLpm: peakLpm,
        cwsRiserDiaMm: cwsRiserSizeForWsfu(totalWsfu),
        swrSoilStackDiaMm: pipeSizeForDfu(totalDfu),
        branchSlope: '1:60 (1.67%)',
      });

      // Route physical 3D branches to wet rooms
      for (let wi = 0; wi < wetRooms.length; wi++) {
        const wRoom = wetRooms[wi]!;
        const [rx, ry] = roomCenter(wRoom);
        const branchZ = beamSoffitBand + 15;
        const slopeDropMm = round2(Math.hypot(rx - swrX, ry - swrY) / 60);

        segments.push({
          id: `MEP_CWS_BR_L${fi + 1}_${uid}_${wi + 1}`,
          tag: `CWS-B-${fi + 1}-${wi + 1}`,
          discipline: 'PLUMBING',
          kind: 'CWS_BRANCH',
          ifcClass: 'IfcPipeSegment',
          systemName: 'Cold Water Supply',
          storyIndex: fi,
          storyName: floor.name,
          startMm: [cwsX, cwsY, branchZ],
          endMm: [rx, ry, branchZ],
          widthMm: 32,
          heightMm: 32,
          diameterMm: 32,
          unitId: uid,
          roomId: wRoom.id,
          flowLabel: `${round2(peakLpm / Math.max(1, wetRooms.length))} LPM`,
        });

        segments.push({
          id: `MEP_SWR_BR_L${fi + 1}_${uid}_${wi + 1}`,
          tag: `SWR-B-${fi + 1}-${wi + 1}`,
          discipline: 'PLUMBING',
          kind: 'SWR_BRANCH',
          ifcClass: 'IfcPipeSegment',
          systemName: 'Soil & Waste Drainage',
          storyIndex: fi,
          storyName: floor.name,
          startMm: [rx + 120, ry + 120, baseElev + floorHeightMm - slabThick - 60],
          endMm: [swrX, swrY, Math.max(baseElev + 2460, baseElev + floorHeightMm - slabThick - 60 - Math.min(180, slopeDropMm))],
          widthMm: 75,
          heightMm: 75,
          diameterMm: 75,
          slopeRatio: 1 / 60,
          unitId: uid,
          roomId: wRoom.id,
          flowLabel: 'Slope 1:60',
        });

        totalExhaustCfm += 75;
        segments.push({
          id: `MEP_EXHAUST_L${fi + 1}_${uid}_${wi + 1}`,
          tag: `EXH-${fi + 1}-${wi + 1}`,
          discipline: 'HVAC',
          kind: 'HVAC_EXHAUST_DUCT',
          ifcClass: 'IfcDuctSegment',
          systemName: 'Toilet / Kitchen Exhaust',
          storyIndex: fi,
          storyName: floor.name,
          startMm: [rx - 120, ry - 120, beamSoffitBand - 85],
          endMm: [rx - 120, Math.min(ry - 200, minY + 380), beamSoffitBand - 85],
          widthMm: 150,
          heightMm: 90,
          diameterMm: 120,
          unitId: uid,
          roomId: wRoom.id,
          flowLabel: '75 CFM Exhaust',
        });
      }

      // Unit Flat DB + Electrical Feeder Conduit + Lighting Conduits
      const anchorRoom = rooms[0]!;
      const [ax, ay] = roomCenter(anchorRoom);
      const dbX = Math.max(minX + 350, Math.min(maxX - 350, ax * 0.45 + elecRiserX * 0.55));
      const dbY = Math.max(minY + 350, Math.min(maxY - 350, ay * 0.45 + elecRiserY * 0.55));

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
        id: `EQ_DB_L${fi + 1}_${unitIdx}`,
        tag: `DB-${fi + 1}.${unitIdx}`,
        discipline: 'ELECTRICAL',
        kind: 'FLAT_DB',
        ifcClass: 'IfcElectricDistributionBoard',
        name: `Unit Distribution Board ${uid} (L${fi + 1})`,
        storyIndex: fi,
        storyName: floor.name,
        minMm: [dbX - 180, dbY - 90, baseElev + 1500],
        maxMm: [dbX + 180, dbY + 90, baseElev + 2050],
        capacityLabel: `${mcbRatingA}A TPN/SPN DB`,
        loadLabel: `${connectedKw} kW Connected (${maxDemandKw} kW MD)`,
        unitId: uid,
      });

      segments.push({
        id: `MEP_ELEC_FEEDER_L${fi + 1}_${unitIdx}`,
        tag: `FD-${fi + 1}-${unitIdx}`,
        discipline: 'ELECTRICAL',
        kind: 'ELEC_FEEDER_CONDUIT',
        ifcClass: 'IfcCableCarrierSegment',
        systemName: 'Unit Power Feeder',
        storyIndex: fi,
        storyName: floor.name,
        startMm: [elecRiserX, elecRiserY, beamSoffitBand + 15],
        endMm: [dbX, dbY, beamSoffitBand + 15],
        widthMm: 100,
        heightMm: 50,
        diameterMm: 65,
        unitId: uid,
        flowLabel: `${connectedKw} kW 4C Cable`,
      });

      // Route lighting & HVAC cooling to habitable conditioned rooms ONLY on residential/office stories (never Basement/Stilt/Roof!)
      const habRooms = rooms.filter(isHabitableConditionedRoom);
      const conditioned = isNonConditionedFloor
        ? []
        : habRooms;
      const oduX = Math.max(minX + 450, Math.min(maxX - 450, ax));
      const oduY = maxY - 260;

      if (conditioned.length > 0) {
        oduCount += 1;
        const unitCoolingTr = round2(
          conditioned.reduce((acc, r) => {
            const areaM2 = Math.max(6, r.area > 1000 ? r.area / 1_000_000 : r.area);
            return acc + Math.max(0.8, areaM2 * 0.085);
          }, 0),
        );
        equipment.push({
          id: `EQ_ODU_L${fi + 1}_${unitIdx}`,
          tag: `VRF-ODU-${fi + 1}.${unitIdx}`,
          discipline: 'HVAC',
          kind: 'HVAC_ODU',
          ifcClass: 'IfcUnitaryEquipment',
          name: `VRF / Inverter Condenser L${fi + 1} ${uid}`,
          storyIndex: fi,
          storyName: floor.name,
          minMm: [oduX - 420, oduY - 220, baseElev + 250],
          maxMm: [oduX + 420, oduY + 220, baseElev + 1150],
          capacityLabel: `${round2(Math.max(1.5, unitCoolingTr))} TR Inverter ODU`,
          loadLabel: `${Math.round(unitCoolingTr * 12000)} BTU/hr`,
          unitId: uid,
        });
      }

      for (let hi = 0; hi < conditioned.length; hi++) {
        const hRoom = conditioned[hi]!;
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

        const iduCx = Math.max(minX + 600, Math.min(maxX - 600, hx + 350));
        const iduCy = Math.max(minY + 600, Math.min(maxY - 600, hy + 280));
        const lightX = Math.max(minX + 600, Math.min(maxX - 600, hx - 350));
        const lightY = Math.max(minY + 600, Math.min(maxY - 600, hy - 280));

        equipment.push({
          id: `EQ_IDU_L${fi + 1}_${uid}_${hi + 1}`,
          tag: `IDU-${fi + 1}.${unitIdx}.${hi + 1}`,
          discipline: 'HVAC',
          kind: 'HVAC_IDU',
          ifcClass: 'IfcUnitaryEquipment',
          name: `Indoor Cooling Unit (${hRoom.name})`,
          storyIndex: fi,
          storyName: floor.name,
          minMm: [iduCx - 400, iduCy - 140, baseElev + floorHeightMm - slabThick - 360],
          maxMm: [iduCx + 400, iduCy + 140, baseElev + floorHeightMm - slabThick - 90],
          capacityLabel: `${roomTr} TR (${supplyCfm} CFM)`,
          loadLabel: `${roomBtu} BTU/hr`,
          roomId: hRoom.id,
          unitId: uid,
        });

        segments.push({
          id: `MEP_HVAC_REF_L${fi + 1}_${uid}_${hi + 1}`,
          tag: `REF-${fi + 1}-${hi + 1}`,
          discipline: 'HVAC',
          kind: 'HVAC_REFRIGERANT',
          ifcClass: 'IfcPipeSegment',
          systemName: 'VRF Refrigerant Pair',
          storyIndex: fi,
          storyName: floor.name,
          startMm: [oduX, oduY, beamSoffitBand - 95],
          endMm: [iduCx, iduCy, beamSoffitBand - 95],
          widthMm: 45,
          heightMm: 45,
          diameterMm: 45,
          insulated: true,
          unitId: uid,
          roomId: hRoom.id,
          flowLabel: `${roomTr} TR Insulated Line`,
        });

        segments.push({
          id: `MEP_ELEC_LT_L${fi + 1}_${uid}_${hi + 1}`,
          tag: `LT-${fi + 1}-${unitIdx}-${hi + 1}`,
          discipline: 'ELECTRICAL',
          kind: 'ELEC_LIGHTING_CONDUIT',
          ifcClass: 'IfcCableCarrierSegment',
          systemName: 'Lighting & Small Power',
          storyIndex: fi,
          storyName: floor.name,
          startMm: [dbX, dbY, beamSoffitBand + 15],
          endMm: [lightX, lightY, beamSoffitBand + 15],
          widthMm: 50,
          heightMm: 25,
          diameterMm: 25,
          unitId: uid,
          roomId: hRoom.id,
          flowLabel: '2.5 sqmm PVC Conduit',
        });
      }
    }

    // Lobby / Corridor Supply Air & Sprinkler Loop per story
    const lobbyRooms = floor.rooms.filter(isCorridorOrLobby);
    const corridorTargetX = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[0] + 450 : (minX + maxX) / 2 + 450;
    const corridorTargetY = lobbyRooms[0] ? roomCenter(lobbyRooms[0])[1] + 450 : (minY + maxY) / 2 + 450;

    segments.push({
      id: `MEP_HVAC_DUCT_L${fi + 1}`,
      tag: `FA-DUCT-L${fi + 1}`,
      discipline: 'HVAC',
      kind: 'HVAC_SUPPLY_DUCT',
      ifcClass: 'IfcDuctSegment',
      systemName: 'Fresh Air Corridor Supply',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [shaftX + 520, shaftY + 280, beamSoffitBand - 15],
      endMm: [corridorTargetX, corridorTargetY, beamSoffitBand - 15],
      widthMm: 250,
      heightMm: 90,
      diameterMm: 160,
      insulated: true,
      flowLabel: '450 CFM Treated Fresh Air',
    });

    const spkMainEndX = Math.max(minX + 600, maxX - 600);
    const spkMainY = (minY + maxY) / 2;
    sprinklerHeadCount += Math.max(4, Math.ceil((derived.boundsMm.maxX - derived.boundsMm.minX) / 3600) * 2);

    segments.push({
      id: `MEP_FIRE_SPK_MAIN_L${fi + 1}`,
      tag: `SPK-M-L${fi + 1}`,
      discipline: 'FIRE',
      kind: 'FIRE_SPRINKLER_MAIN',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Fire Sprinkler Loop',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [fireRiserX, fireRiserY, beamSoffitBand - 15],
      endMm: [spkMainEndX, spkMainY, beamSoffitBand - 15],
      widthMm: 65,
      heightMm: 65,
      diameterMm: 65,
      flowLabel: '65mm Sprinkler Header',
    });

    segments.push({
      id: `MEP_FIRE_SPK_BR_L${fi + 1}`,
      tag: `SPK-B-L${fi + 1}`,
      discipline: 'FIRE',
      kind: 'FIRE_SPRINKLER_BRANCH',
      ifcClass: 'IfcPipeSegment',
      systemName: 'Fire Sprinkler Loop',
      storyIndex: fi,
      storyName: floor.name,
      startMm: [minX + 950, Math.min(maxY - 950, spkMainY + 620), beamSoffitBand - 20],
      endMm: [maxX - 950, Math.min(maxY - 950, spkMainY + 620), beamSoffitBand - 20],
      widthMm: 32,
      heightMm: 32,
      diameterMm: 32,
      flowLabel: '68C Glass Bulb Sprinklers',
    });
  }

  // Fallback schedules if synthetic building had zero rooms
  const unitFloorCount = Math.max(1, activeUnitFloors.length);
  const safeUnitCount = Math.max(1, totalUnitCount || unitFloorCount * 2);
  const occupancyCount = safeUnitCount * 5;
  const lpcd = 135;
  const dailyDemandLiters = occupancyCount * lpcd;
  const ugwtCapacityLiters = Math.max(5000, Math.round(dailyDemandLiters * 0.67));
  const ohtCapacityLiters = Math.max(3500, Math.round(dailyDemandLiters * 0.5));
  const boosterPumpHp = round2(Math.max(1.5, Math.min(10, (roofZ / 1000) * 0.28 + safeUnitCount * 0.12)));
  const totalPeakFlowLpm = round2(Math.max(25, 4.4 * Math.pow(Math.max(10, totalWsfu), 0.56)));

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
    rows: plumbingRows,
  };

  // Building-level Electrical demand & equipment sizing
  const commonAreaLoadKw = round2(Math.max(4, floors.length * 1.8));
  const liftAndPumpLoadKw = round2(boosterPumpHp * 0.75 + (floors.length >= 3 ? 11.0 : 4.5));
  const totalConnectedLoadKw = round2(Math.max(12, totalConnectedUnitKw + commonAreaLoadKw + liftAndPumpLoadKw));
  const diversifiedMaxDemandKw = round2(totalConnectedUnitKw * 0.55 + commonAreaLoadKw * 0.75 + liftAndPumpLoadKw * 0.8);
  const apparentPowerKva = round2(diversifiedMaxDemandKw / 0.9);
  const recommendedTransformerKva = selectStandardTransformerKva(apparentPowerKva);
  const recommendedDgSetKva = selectStandardDgKva(apparentPowerKva);
  const risingMainBusbarRatingA = apparentPowerKva >= 180 ? 400 : apparentPowerKva >= 100 ? 250 : 160;

  const electrical: ElectricalSchedule = {
    totalConnectedLoadKw,
    commonAreaLoadKw,
    liftAndPumpLoadKw,
    diversifiedMaxDemandKw,
    apparentPowerKva,
    recommendedTransformerKva,
    recommendedDgSetKva,
    risingMainBusbarRatingA,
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

  const buildingHeightM = round2(roofZ / 1000);
  const hasParking = floors.some(f => f.floorUse === 'STILT_PARKING' || f.floorUse === 'BASEMENT' || f.level < 0);
  const fire: FireSafetySchedule = {
    buildingHeightM,
    hazardClass: hasParking ? 'ORDINARY_HAZARD_STILT_PARKING' : 'LIGHT_HAZARD_RESIDENTIAL',
    wetRiserCount: 1,
    wetRiserDiaMm: 150,
    hydrantValveCount: Math.max(1, hydrantValveCount),
    hoseReelCount: Math.max(1, hoseReelCount),
    sprinklerHeadCount: Math.max(4, sprinklerHeadCount),
    fireReserveOhtLiters: buildingHeightM >= 15 ? 20000 : 10000,
    fireReserveUgwtLiters: buildingHeightM >= 15 ? 50000 : 25000,
    firePumpFlowLpm: buildingHeightM >= 15 ? 1620 : 900,
    firePumpHeadM: Math.round(buildingHeightM + 35),
    pressurizationFansCount: floors.length >= 4 ? 1 : 0,
  };

  // Site / Basement / Terrace Macro Equipment Nodes
  equipment.push(
    {
      id: 'EQ_UGWT_MAIN',
      tag: 'UGWT-01',
      discipline: 'PLUMBING',
      kind: 'UGWT_TANK',
      ifcClass: 'IfcTank',
      name: 'Underground Domestic + Fire Water Sump',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [minX + 300, minY + 300, -1800],
      maxMm: [minX + 2600, minY + 1900, -200],
      capacityLabel: `${(ugwtCapacityLiters + fire.fireReserveUgwtLiters).toLocaleString()} L Total`,
      loadLabel: `Domestic ${ugwtCapacityLiters}L + Fire ${fire.fireReserveUgwtLiters}L`,
    },
    {
      id: 'EQ_OHT_ROOF',
      tag: 'OHT-01',
      discipline: 'PLUMBING',
      kind: 'OHT_TANK',
      ifcClass: 'IfcTank',
      name: 'Terrace Overhead Domestic + Fire Tank',
      storyIndex: Math.max(0, floors.length - 1),
      storyName: 'Terrace',
      minMm: [cwsX - 1100, cwsY - 900, roofZ + 100],
      maxMm: [cwsX + 1100, cwsY + 900, roofZ + 1700],
      capacityLabel: `${(ohtCapacityLiters + fire.fireReserveOhtLiters).toLocaleString()} L Total`,
      loadLabel: `Domestic ${ohtCapacityLiters}L + Fire ${fire.fireReserveOhtLiters}L`,
    },
    {
      id: 'EQ_BOOSTER_PUMP',
      tag: 'BP-01',
      discipline: 'PLUMBING',
      kind: 'BOOSTER_PUMP',
      ifcClass: 'IfcPump',
      name: 'Hydro-Pneumatic Transfer & Booster Pump Set',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [minX + 2750, minY + 400, 50],
      maxMm: [minX + 3550, minY + 1150, 950],
      capacityLabel: `${boosterPumpHp} HP (1W + 1S)`,
      loadLabel: `${totalPeakFlowLpm} LPM Transfer`,
    },
    {
      id: 'EQ_RAIN_HARVEST',
      tag: 'RWH-01',
      discipline: 'PLUMBING',
      kind: 'RAIN_HARVEST_PIT',
      ifcClass: 'IfcTank',
      name: 'Rainwater Harvesting Recharge Pit',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [stormX, stormY - 600, -1400],
      maxMm: [stormX + 1100, stormY + 300, -100],
      capacityLabel: '4,500 L Desilting + Filter Media',
      loadLabel: `${round2(derived.boundsMm.maxX - derived.boundsMm.minX > 0 ? totalDwellingAreaSqFt * 0.0929 : 120)} m2 Catchment`,
    },
    {
      id: 'EQ_LT_PANEL',
      tag: 'LT-MSB-01',
      discipline: 'ELECTRICAL',
      kind: 'LT_MAIN_PANEL',
      ifcClass: 'IfcElectricDistributionBoard',
      name: 'Main LT Distribution Switchboard',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [elecRiserX + 250, minY + 350, 100],
      maxMm: [elecRiserX + 1650, minY + 950, 2100],
      capacityLabel: `${risingMainBusbarRatingA}A 415V IP54 Cubicle`,
      loadLabel: `${diversifiedMaxDemandKw} kW MD / ${apparentPowerKva} kVA`,
    },
    {
      id: 'EQ_TRANSFORMER',
      tag: 'TX-01',
      discipline: 'ELECTRICAL',
      kind: 'TRANSFORMER',
      ifcClass: 'IfcElectricDistributionBoard',
      name: `Outdoor Compact Substation (${recommendedTransformerKva} kVA)`,
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [maxX - 2400, minY + 300, 50],
      maxMm: [maxX - 800, minY + 1500, 1750],
      capacityLabel: `11kV / 433V ${recommendedTransformerKva} kVA Dry-Type`,
      loadLabel: `${apparentPowerKva} kVA Building Demand`,
    },
    {
      id: 'EQ_DG_SET',
      tag: 'DG-01',
      discipline: 'ELECTRICAL',
      kind: 'DG_SET',
      ifcClass: 'IfcElectricDistributionBoard',
      name: `Acoustic Standby DG Set (${recommendedDgSetKva} kVA)`,
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [maxX - 2800, maxY - 1500, 50],
      maxMm: [maxX - 700, maxY - 350, 1650],
      capacityLabel: `${recommendedDgSetKva} kVA Acoustic AMF`,
      loadLabel: 'Essential + Lift + Fire Backup',
    },
    {
      id: 'EQ_EV_CHARGING',
      tag: 'EV-BAY-01',
      discipline: 'ELECTRICAL',
      kind: 'EV_CHARGING_BAY',
      ifcClass: 'IfcElectricDistributionBoard',
      name: 'Stilt EV Charging Feeder Bay',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [minX + 3800, minY + 350, 100],
      maxMm: [minX + 4600, minY + 750, 1500],
      capacityLabel: '2 x 7.4 kW Type-2 AC Chargers',
      loadLabel: '14.8 kW Dedicated MCB',
    },
    {
      id: 'EQ_FIRE_PUMP',
      tag: 'FP-SET-01',
      discipline: 'FIRE',
      kind: 'FIRE_PUMP_ROOM',
      ifcClass: 'IfcPump',
      name: 'Main Electric + Jockey + Diesel Fire Pump Skid',
      storyIndex: 0,
      storyName: floors[0]?.name ?? 'Ground Level',
      minMm: [minX + 2750, minY + 1300, 50],
      maxMm: [minX + 4200, minY + 2150, 1150],
      capacityLabel: `${fire.firePumpFlowLpm} LPM @ ${fire.firePumpHeadM}m Head`,
      loadLabel: 'Main + Diesel Standby + Jockey',
    },
  );

  if (fire.pressurizationFansCount > 0) {
    equipment.push({
      id: 'EQ_STAIR_PRESS_FAN',
      tag: 'SPF-01',
      discipline: 'HVAC',
      kind: 'STAIR_PRESSURIZATION_FAN',
      ifcClass: 'IfcFan',
      name: 'Terrace Staircase Pressurization Fan',
      storyIndex: Math.max(0, floors.length - 1),
      storyName: 'Terrace',
      minMm: [shaftX + 550, shaftY - 500, roofZ + 100],
      maxMm: [shaftX + 1450, shaftY + 400, roofZ + 1100],
      capacityLabel: '12,000 CFM @ 50 Pa Positive',
      loadLabel: 'NBC Fire Stair Smoke Control',
    });
  }

  return {
    segments,
    equipment,
    schedules: {
      plumbing,
      electrical,
      hvac,
      fire,
    },
    coreShaftCenterMm: [cwsX + 150, cwsY],
  };
}
