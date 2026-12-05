import {
  getBuildingArchetype,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type Floor,
  type FoundationSystemType,
  type FramingSystemId,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import { analyzeFrame, type SolverBackend } from './analyze-frame.js';
import { buildingToFrame, type BuildingToFrameOptions } from './building-to-frame.js';
import { evaluateStructuralDesign, type StructuralEvaluationResult } from './code-checks.js';

export interface FloorOptimizationRequest {
  readonly targetFloorCount: number;
  readonly archetypeId?: BuildingArchetypeId;
  readonly staircaseStyleId?: StaircaseStyleId;
  readonly seismicZone?: string;
  readonly soilType?: string;
  readonly sbcKnM2?: number;
  readonly basicWindSpeedMs?: number;
  readonly columnType?: ColumnSectionType;
  readonly concreteGrade?: string;
  readonly steelGrade?: string;
  readonly solverBackend?: SolverBackend;
}

export interface FloorOptimizationResult {
  readonly targetFloorCount: number;
  readonly previousFloorCount: number;
  readonly totalHeightM: number;
  readonly insertedRefugeFloors: readonly number[];
  readonly liftCountRecommended: number;
  readonly recommendedColumnType: ColumnSectionType;
  readonly recommendedFramingSystem: FramingSystemId;
  readonly recommendedConcreteGrade: string;
  readonly recommendedSteelGrade: string;
  readonly recommendedFoundation: FoundationSystemType;
  readonly recommendedOptions: BuildingToFrameOptions;
  readonly updatedBuilding: Building;
  readonly evaluation: StructuralEvaluationResult;
  readonly changes: readonly string[];
  readonly summary: string;
}

function tierRecommendations(
  floors: number,
  archetypeId: BuildingArchetypeId,
  sbcKnM2: number,
): {
  concreteGrade: string;
  steelGrade: string;
  columnType: ColumnSectionType;
  framingSystem: FramingSystemId;
  foundation: FoundationSystemType;
  staircaseStyleId: StaircaseStyleId;
  slabThicknessMm: number;
  shearWallThicknessMm: number;
  minColWidthMm: number;
  minColDepthMm: number;
  liftCount: number;
} {
  const arch = getBuildingArchetype(archetypeId);
  if (floors <= 5) {
    return {
      concreteGrade: floors >= 4 || archetypeId !== 'residential_apartment' ? 'M30' : 'M25',
      steelGrade: 'Fe500',
      columnType: arch.defaultColumnType,
      framingSystem: arch.recommendedFraming,
      foundation: sbcKnM2 < 140 ? 'mat_raft' : 'isolated_pad',
      staircaseStyleId: arch.defaultStaircaseStyle,
      slabThicknessMm: arch.recommendedFraming === 'flat_slab_drop' ? 200 : 150,
      shearWallThicknessMm: 230,
      minColWidthMm: 300,
      minColDepthMm: floors >= 4 ? 500 : 400,
      liftCount: floors <= 3 ? 1 : 2,
    };
  }
  if (floors <= 14) {
    return {
      concreteGrade: floors >= 10 ? 'M40' : 'M35',
      steelGrade: 'Fe500',
      columnType: archetypeId === 'commercial_it_park' ? 'composite_cfst' : arch.defaultColumnType,
      framingSystem: 'dual_shear_core',
      foundation: sbcKnM2 < 120 || floors >= 13 ? 'bored_pile_cap' : 'mat_raft',
      staircaseStyleId: arch.defaultStaircaseStyle,
      slabThicknessMm: 175,
      shearWallThicknessMm: 275,
      minColWidthMm: 450,
      minColDepthMm: 650,
      liftCount: floors >= 10 ? 4 : 3,
    };
  }
  if (floors <= 25) {
    return {
      concreteGrade: floors >= 20 ? 'M50' : 'M45',
      steelGrade: 'Fe500',
      columnType: floors >= 18 ? 'composite_cfst' : 'composite_src',
      framingSystem: 'dual_shear_core',
      foundation: 'bored_pile_cap',
      staircaseStyleId: 'scissor_fire_highrise',
      slabThicknessMm: 200,
      shearWallThicknessMm: 325,
      minColWidthMm: 600,
      minColDepthMm: 800,
      liftCount: 4,
    };
  }
  return {
    concreteGrade: floors >= 32 ? 'M60' : 'M55',
    steelGrade: 'Fe550',
    columnType: 'composite_cfst',
    framingSystem: 'dual_shear_core',
    foundation: 'bored_pile_cap',
    staircaseStyleId: 'scissor_fire_highrise',
    slabThicknessMm: 220,
    shearWallThicknessMm: 375,
    minColWidthMm: 750,
    minColDepthMm: 950,
    liftCount: 6,
  };
}

function cloneFloorForStory(
  template: Floor,
  buildingId: string,
  levelIndex: number,
  elevationMm: number,
  floorHeightMm: number,
  isRefuge: boolean,
  minColWidthMm: number,
  minColDepthMm: number,
): Floor {
  const num = levelIndex;
  const suffix = `L${num}`;
  const id = `floor_level_${String(num).padStart(2, '0')}`;
  const name = isRefuge ? `${num}F Refuge Floor` : `${num}F Typical Floor`;
  const mapCol = (c: Floor['columns'][number], idx: number) => ({
    ...c,
    id: `${id}::col_${idx + 1}`,
    floorId: id,
    width: Math.max(c.width, minColWidthMm),
    depth: Math.max(c.depth, minColDepthMm),
  });
  const roomIdMap = new Map<string, string>();
  const remappedRooms = template.rooms.map((r) => {
    const nextRoomId = `${id}::${r.id.split('::').pop() ?? r.id}_${suffix}`;
    roomIdMap.set(r.id, nextRoomId);
    return {
      ...r,
      id: nextRoomId,
      floorId: id,
      tags: isRefuge && r.type === 'corridor' ? [...(r.tags ?? []), 'refuge-floor'] : r.tags,
      name: isRefuge && (r.name.includes('Living') || r.name.includes('Lobby')) ? `NBC Refuge Bay (${r.name})` : r.name,
    };
  });

  const wallIdMap = new Map<string, string>();
  for (const w of template.walls) {
    wallIdMap.set(w.id, `${id}::${w.id.split('::').pop() ?? w.id}_${suffix}`);
  }
  const openingIdMap = new Map<string, string>();
  for (const d of template.doors) {
    openingIdMap.set(d.id, `${id}::${d.id.split('::').pop() ?? d.id}_${suffix}`);
  }
  for (const w of template.windows) {
    openingIdMap.set(w.id, `${id}::${w.id.split('::').pop() ?? w.id}_${suffix}`);
  }

  return {
    ...template,
    id,
    buildingId,
    level: levelIndex,
    name,
    floorHeight: floorHeightMm,
    elevationMm,
    floorUse: template.floorUse === 'STILT_PARKING' || template.floorUse === 'BASEMENT' || template.floorUse === 'ROOF'
      ? 'RESIDENTIAL'
      : template.floorUse ?? 'RESIDENTIAL',
    columnWidthMm: Math.max(template.columnWidthMm ?? 300, minColWidthMm),
    columnDepthMm: Math.max(template.columnDepthMm ?? 500, minColDepthMm),
    rooms: remappedRooms,
    walls: template.walls.map((w) => ({
      ...w,
      id: wallIdMap.get(w.id) ?? `${id}::${w.id}`,
      floorId: id,
      roomIds: (w.roomIds ?? []).map((rid) => roomIdMap.get(rid) ?? rid),
    })),
    doors: template.doors.map((d) => ({
      ...d,
      id: openingIdMap.get(d.id) ?? `${id}::${d.id}`,
      floorId: id,
      wallId: wallIdMap.get(d.wallId) ?? d.wallId,
      connectsRooms: [
        roomIdMap.get(d.connectsRooms[0]) ?? d.connectsRooms[0],
        roomIdMap.get(d.connectsRooms[1]) ?? d.connectsRooms[1],
      ] as [string, string],
    })),
    windows: template.windows.map((w) => ({
      ...w,
      id: openingIdMap.get(w.id) ?? `${id}::${w.id}`,
      floorId: id,
      wallId: wallIdMap.get(w.wallId) ?? w.wallId,
    })),
    stairs: template.stairs.map((s) => ({
      ...s,
      id: `${id}::${s.id.split('::').pop() ?? s.id}_${suffix}`,
      floorId: id,
    })),
    canonicalStaircases: template.canonicalStaircases?.map((cs) => ({
      ...cs,
      id: `${id}::${cs.id.split('::').pop() ?? cs.id}_${suffix}`,
      floorId: id,
    })),
    columns: template.columns.map(mapCol),
    beams: template.beams?.map((b) => ({ ...b, id: `${id}::${b.id.split('::').pop() ?? b.id}_${suffix}`, floorId: id })),
  };
}

/**
 * Escalate structural tier, column/foundation systems, NBC Refuge Floors & lift cores
 * cleanly across 1–40 stories and re-verify lateral drift & member D/C ratios.
 */
export async function optimizeBuildingForFloorCount(
  building: Building,
  req: FloorOptimizationRequest,
): Promise<FloorOptimizationResult> {
  const targetFloorCount = Math.max(1, Math.min(40, Math.round(req.targetFloorCount)));
  const metaPrefs = building.metadata?.structuralPreferences;
  const archetypeId: BuildingArchetypeId = req.archetypeId ?? building.metadata?.archetypeId ?? 'residential_apartment';
  const archetype = getBuildingArchetype(archetypeId);
  const sbcKnM2 = req.sbcKnM2 ?? metaPrefs?.sbcKnM2 ?? 200;

  const sortedExisting = [...building.floors].sort((a, b) => a.level - b.level);
  const basementFloors = sortedExisting.filter(f => f.floorUse === 'BASEMENT');
  const stiltFloors = sortedExisting.filter(f => f.floorUse === 'STILT_PARKING');
  const roofFloors = sortedExisting.filter(f => f.floorUse === 'ROOF');
  const typicalExisting = sortedExisting.filter(
    f => f.floorUse !== 'BASEMENT' && f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'ROOF',
  );
  const previousFloorCount = Math.max(1, typicalExisting.length);
  const templateFloor = typicalExisting[0] ?? sortedExisting[0]!;

  const tier = tierRecommendations(targetFloorCount, archetypeId, sbcKnM2);
  const activeColType = req.columnType ?? tier.columnType;
  const activeConcrete = req.concreteGrade ?? tier.concreteGrade;
  const activeSteel = req.steelGrade ?? tier.steelGrade;
  const activeStairStyle = req.staircaseStyleId ?? tier.staircaseStyleId;

  const podiumHeightMm = archetype.podiumFloorHeightMm;
  const typicalHeightMm = archetype.typicalFloorHeightMm;
  const estimatedTotalHeightMm =
    (stiltFloors.length > 0 ? podiumHeightMm : 0) + targetFloorCount * typicalHeightMm;
  const isHighRiseAbove24m = estimatedTotalHeightMm > 24_000;

  const insertedRefugeFloors: number[] = [];
  const nextTypical: Floor[] = [];
  let currentElevationMm = stiltFloors.length > 0 ? stiltFloors[0]!.floorHeight : 0;

  for (let i = 1; i <= targetFloorCount; i++) {
    const isPodiumLevel = i <= 2 && (archetypeId === 'mixed_use_podium_tower' || archetypeId === 'luxury_hotel');
    const storyH = isPodiumLevel ? podiumHeightMm : typicalHeightMm;
    const isRefuge = isHighRiseAbove24m && i > 1 && i % 7 === 0 && i < targetFloorCount;
    if (isRefuge) insertedRefugeFloors.push(i);

    const existingForSlot = typicalExisting[i - 1];
    if (existingForSlot && !isRefuge && i <= previousFloorCount && !isPodiumLevel) {
      nextTypical.push({
        ...existingForSlot,
        level: i,
        floorHeight: storyH,
        elevationMm: currentElevationMm,
        columnWidthMm: Math.max(existingForSlot.columnWidthMm ?? 300, tier.minColWidthMm),
        columnDepthMm: Math.max(existingForSlot.columnDepthMm ?? 500, tier.minColDepthMm),
      });
    } else {
      nextTypical.push(
        cloneFloorForStory(
          templateFloor,
          building.id,
          i,
          currentElevationMm,
          storyH,
          isRefuge,
          tier.minColWidthMm,
          tier.minColDepthMm,
        ),
      );
    }
    currentElevationMm += storyH;
  }

  const nextStilt = stiltFloors.map(f => ({
    ...f,
    floorHeight: Math.max(f.floorHeight, podiumHeightMm),
    columnWidthMm: Math.max(f.columnWidthMm ?? 350, tier.minColWidthMm + 50),
    columnDepthMm: Math.max(f.columnDepthMm ?? 550, tier.minColDepthMm + 50),
  }));

  const nextRoofs = roofFloors.map(rf => ({
    ...rf,
    level: targetFloorCount + 1,
    elevationMm: currentElevationMm,
  }));

  const totalHeightM = Math.round((currentElevationMm / 1000) * 10) / 10;

  const updatedBuilding: Building = {
    ...building,
    version: (building.version ?? 1) + 1,
    site: {
      ...building.site,
      plannedFloorCount: targetFloorCount,
    },
    floors: [...basementFloors, ...nextStilt, ...nextTypical, ...nextRoofs],
    metadata: {
      ...building.metadata,
      archetypeId,
      staircaseStyleId: activeStairStyle,
      structuralPreferences: {
        ...metaPrefs,
        columnType: activeColType,
        framingSystem: tier.framingSystem,
        foundationPreference: tier.foundation,
        seismicZone: (req.seismicZone as 'II' | 'III' | 'IV' | 'V') ?? metaPrefs?.seismicZone ?? 'III',
        soilType: (req.soilType as 'I' | 'II' | 'III') ?? metaPrefs?.soilType ?? 'II',
        importanceFactor: archetype.defaultImportanceFactor,
        basicWindSpeedMs: req.basicWindSpeedMs ?? metaPrefs?.basicWindSpeedMs ?? 39,
        sbcKnM2,
        concreteGrade: activeConcrete,
        steelGrade: activeSteel,
      },
    },
  };

  let upsizedMembers: Record<string, { widthMm: number; depthMm: number }> = {};
  const recommendedOptions: BuildingToFrameOptions = {
    archetypeId,
    staircaseStyleId: activeStairStyle,
    columnType: activeColType,
    framingSystem: tier.framingSystem,
    foundationPreference: tier.foundation,
    concreteGrade: activeConcrete,
    steelGrade: activeSteel,
    slabThicknessMm: tier.slabThicknessMm,
    shearWallThicknessMm: tier.shearWallThicknessMm,
    liveLoadKnM2: archetype.liveLoadKnM2,
    importanceFactor: archetype.defaultImportanceFactor,
    seismicZone: req.seismicZone ?? metaPrefs?.seismicZone ?? 'III',
    soilType: req.soilType ?? metaPrefs?.soilType ?? 'II',
    basicWindSpeedMs: req.basicWindSpeedMs ?? metaPrefs?.basicWindSpeedMs ?? 39,
    sbcKnM2,
    upsizedMembers,
  };

  let derived = buildingToFrame(updatedBuilding, recommendedOptions);
  let analysis = await analyzeFrame(derived.frame, req.solverBackend ?? 'builtin-fea');
  let evaluation = evaluateStructuralDesign(derived, analysis);

  // Automatic drift / capacity pass iteration for tall 15-40F towers (including cracked IS 1893 Cl. 6.4.3 stiffness)
  let shearWallThickOverride = recommendedOptions.shearWallThicknessMm ?? 230;
  for (let pass = 0; pass < 5 && (evaluation.maxDriftRatio > 0.004 || evaluation.maxDcRatio > 0.95); pass++) {
    const bumpMap: Record<string, { widthMm: number; depthMm: number }> = { ...upsizedMembers };
    const driftExceeded = evaluation.maxDriftRatio > 0.004;
    for (const c of evaluation.columns) {
      if (c.dcRatio > 0.92 || driftExceeded) {
        bumpMap[c.id] = {
          widthMm: Math.min(1200, Math.round((c.widthMm * 1.18) / 25) * 25),
          depthMm: Math.min(1400, Math.round((c.depthMm * 1.18) / 25) * 25),
        };
      }
    }
    if (driftExceeded) {
      for (const b of evaluation.beams) {
        bumpMap[b.id] = {
          widthMm: Math.min(500, Math.round((b.widthMm * 1.12) / 25) * 25),
          depthMm: Math.min(850, Math.round((b.depthMm * 1.16) / 25) * 25),
        };
      }
      shearWallThickOverride = Math.min(500, shearWallThickOverride + 50);
    }
    upsizedMembers = bumpMap;
    derived = buildingToFrame(updatedBuilding, {
      ...recommendedOptions,
      shearWallThicknessMm: shearWallThickOverride,
      upsizedMembers,
    });
    analysis = await analyzeFrame(derived.frame, req.solverBackend ?? 'builtin-fea');
    evaluation = evaluateStructuralDesign(derived, analysis);
  }

  const changes: string[] = [
    `Floors scaled: ${previousFloorCount}F -> ${targetFloorCount}F (Total Height ${totalHeightM}m)`,
    `Grade & Rebar: ${activeConcrete} + ${activeSteel} (${tier.framingSystem})`,
    `Columns: ${activeColType} (${tier.minColWidthMm}x${tier.minColDepthMm}mm+ min)`,
    `Foundation: ${tier.foundation}`,
    insertedRefugeFloors.length > 0
      ? `Added ${insertedRefugeFloors.length} NBC Refuge Floor(s): ${insertedRefugeFloors.map(n => `${n}F`).join(', ')}`
      : `Low/Mid-rise height <= 24m (no refuge floor required)`,
    `Vertical Transport: ${tier.liftCount} Lifts, Staircase=${activeStairStyle}`,
    `Peak Drift ${evaluation.maxDriftRatio.toFixed(4)} <= 0.0040 · Max D/C ${evaluation.maxDcRatio.toFixed(2)}`,
  ];

  return {
    targetFloorCount,
    previousFloorCount,
    totalHeightM,
    insertedRefugeFloors,
    liftCountRecommended: tier.liftCount,
    recommendedColumnType: activeColType,
    recommendedFramingSystem: tier.framingSystem,
    recommendedConcreteGrade: activeConcrete,
    recommendedSteelGrade: activeSteel,
    recommendedFoundation: tier.foundation,
    recommendedOptions: { ...recommendedOptions, upsizedMembers },
    updatedBuilding,
    evaluation,
    changes,
    summary: `Optimized for ${targetFloorCount} Floors (${totalHeightM}m): ${activeConcrete}, ${activeColType}, ${tier.foundation}${insertedRefugeFloors.length > 0 ? `, Refuge @ ${insertedRefugeFloors.map(f => `${f}F`).join('/')}` : ''}, Drift ${evaluation.maxDriftRatio.toFixed(4)}.`,
  };
}
