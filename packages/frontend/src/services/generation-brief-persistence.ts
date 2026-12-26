import {
  stableValueHash,
  type Building,
  type BuildingShape,
  type BuildingVariantDiff,
  type BuildingVariantLineage,
} from '@ai-floor-planner/core';
import type { ProjectSetupWizardData } from '../components/argon/ProjectSetupWizard';

const SUPPORTED_ROAD_FACINGS = new Set(['North', 'East', 'South', 'West']);

/**
 * Strips heavy/ephemeral binary payloads from the setup wizard brief before
 * embedding inside `building.metadata.generationBrief.wizardBrief`.
 */
export function sanitizeWizardBriefForPersistence(
  data: ProjectSetupWizardData,
): Record<string, unknown> {
  const { referenceImage, ...rest } = data;
  return {
    ...rest,
    ...(referenceImage
      ? {
          referenceImageMeta: {
            name: referenceImage.name,
            mimeType: referenceImage.mimeType,
          },
        }
      : {}),
  };
}

function coerceRoadFacing(raw: unknown): 'North' | 'East' | 'South' | 'West' {
  if (typeof raw === 'string') {
    const normalized = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
    if (SUPPORTED_ROAD_FACINGS.has(normalized)) {
      return normalized as 'North' | 'East' | 'South' | 'West';
    }
  }
  return 'North';
}

function reconstructLegacyWizardBrief(building: Building): ProjectSetupWizardData | null {
  const plotWidthM = Number(((building.site?.plotWidth ?? 0) / 1000).toFixed(2));
  const plotDepthM = Number(((building.site?.plotDepth ?? 0) / 1000).toFixed(2));
  if (!(plotWidthM > 0 && plotDepthM > 0) || !building.floors?.length) {
    return null;
  }
  const hasStiltParking = building.floors.some(
    (f) => f.floorUse === 'STILT_PARKING' || /stilt|parking/i.test(f.name || ''),
  );
  const residentialFloors = building.floors.filter(
    (f) =>
      f.floorUse === 'RESIDENTIAL' ||
      Boolean(f.apartmentUnits?.length) ||
      (!/stilt|parking|basement|terrace|roof/i.test(f.name || '') && (f.level ?? 0) >= 0),
  );
  const sampleFloor = residentialFloors[0] ?? building.floors[0];
  const briefUnits = building.metadata?.generationBrief?.units;
  const unitsSource = sampleFloor?.apartmentUnits?.length
    ? sampleFloor.apartmentUnits.map((u) => ({
        unitType: (u.unitType as '1BHK' | '2BHK' | '3BHK' | '4BHK') || '2BHK',
        carpetSqFt: Math.max(
          500,
          Math.round(
            ((building.floors
              .find((f) => f.id === sampleFloor.id)
              ?.rooms.filter((r) => r.unitId === u.id)
              .reduce((acc, r) => acc + (r.area || r.width * r.height || 0), 0) ?? 0) /
              1_000_000) *
              10.7639,
          ) || 850,
        ),
      }))
    : (briefUnits ?? []).map((u) => ({
        unitType: (u.bhkType as '1BHK' | '2BHK' | '3BHK' | '4BHK') || '2BHK',
        carpetSqFt: u.bhkType === '3BHK' ? 1250 : u.bhkType === '4BHK' ? 1600 : 850,
      }));

  const mixMap = new Map<'1BHK' | '2BHK' | '3BHK' | '4BHK', { count: number; totalSqFt: number }>();
  for (const u of unitsSource) {
    const existing = mixMap.get(u.unitType) ?? { count: 0, totalSqFt: 0 };
    mixMap.set(u.unitType, { count: existing.count + 1, totalSqFt: existing.totalSqFt + u.carpetSqFt });
  }
  const bhkMix =
    mixMap.size > 0
      ? Array.from(mixMap.entries()).map(([unitType, stats]) => ({
          unitType,
          carpetAreaSqFt: Math.round(stats.totalSqFt / stats.count),
          count: stats.count,
        }))
      : [{ unitType: '2BHK' as const, carpetAreaSqFt: 850, count: 2 }];

  const areas = building.metadata?.generationBrief?.areaRequirements;
  const flatsPerFloor = bhkMix.reduce((acc, item) => acc + item.count, 0);
  const setback = building.site?.setbacks;

  return {
    projectName: building.name || 'Untitled Project',
    plotWidthM,
    plotDepthM,
    roadWidthM: Number(((building.site?.roadWidth ?? 12000) / 1000).toFixed(2)),
    roadFacing: coerceRoadFacing(building.site?.roadFacing),
    frontSetbackM: Number((((setback?.front ?? 3000) as number) / 1000).toFixed(2)),
    rearSetbackM: Number((((setback?.rear ?? 2000) as number) / 1000).toFixed(2)),
    sideSetbackM: Number((((setback?.left ?? 2000) as number) / 1000).toFixed(2)),
    floorsCount: Math.max(1, residentialFloors.length || building.floors.length),
    hasStiltParking,
    flatsPerFloor: Math.max(1, flatsPerFloor),
    buildingShape: (building.metadata?.generationBrief?.requestedBuildingShape ??
      building.metadata?.generationBrief?.buildingShape ??
      sampleFloor?.buildingShape ??
      'rectangular') as BuildingShape,
    bhkMix,
    ...(areas ? {
      areaContractVersion: areas.version, areaMode: areas.mode,
      efficiency: areas.efficiency, parkingFactorCategory: building.regulatoryContext?.parkingFactorCategory,
      coordinateStilt: !!building.metadata.areaAssessment?.parking?.coordination,
      structuralStiltHeightMm: building.metadata.areaAssessment?.parking?.coordination?.storeyMm ?? undefined,
      flatsPerFloor: areas.units.length, floorsCount: areas.floors,
      bhkMix: areas.units.map(u => ({ unitType: u.bhkType as '1BHK' | '2BHK' | '3BHK' | '4BHK', count: 1, carpetAreaSqFt: u.targetCarpetSqFt ?? 0 })),
      apartmentTargets: areas.units,
      ...(areas.mode === 'custom_rera' ? { customAreaConfig: { ...building.metadata.customAreaConfig,
        targetCarpetAreaSqft: areas.units[0]!.targetCarpetSqFt!, loadingFactorPct: building.metadata.customAreaConfig?.loadingFactorPct ?? 28 } } : {}),
    } : {}),
    aiPrompt:
      building.metadata?.generationBrief?.aiPrompt ||
      building.metadata?.description ||
      'Reconstructed brief from saved geometry',
    archetypeId: building.metadata?.archetypeId,
    staircaseStyleId: building.metadata?.staircaseStyleId,
    structuralPreferences: building.metadata?.structuralPreferences,
  };
}

export interface RestoredGenerationContext {
  readonly brief: ProjectSetupWizardData | null;
  readonly seed: number;
  readonly rejectedTopologyHashes: string[];
  readonly legacyReconstructed: boolean;
  readonly lineage?: BuildingVariantLineage;
  readonly diff?: BuildingVariantDiff;
  readonly requestedShape?: string;
  readonly effectiveShape?: string;
}

/**
 * Hydrates wizard brief, explicit seed, rejected hashes, and variant lineage/diff
 * from a loaded or reloaded building. Legacy buildings lacking `wizardBrief` get a
 * non-destructive reconstructed brief flagged with `legacyReconstructed: true`.
 */
export function restoreWizardBriefFromBuilding(
  building: Building | undefined | null,
): RestoredGenerationContext {
  if (!building) {
    return {
      brief: null,
      seed: 1,
      rejectedTopologyHashes: [],
      legacyReconstructed: false,
    };
  }
  const gb = building.metadata?.generationBrief;
  const seed =
    typeof gb?.generationSeed === 'number' && Number.isFinite(gb.generationSeed) && gb.generationSeed >= 1
      ? Math.floor(gb.generationSeed)
      : 1;
  const rejectedTopologyHashes = Array.isArray(gb?.rejectedTopologyHashes)
    ? gb.rejectedTopologyHashes.filter((h): h is string => typeof h === 'string' && h.length > 0)
    : gb?.topologyHash
      ? []
      : [];
  const requestedShape = gb?.requestedBuildingShape ?? gb?.buildingShape;
  const effectiveShape = gb?.effectiveBuildingShape ?? gb?.buildingShape;

  if (gb?.wizardBrief && typeof gb.wizardBrief === 'object') {
    const raw = gb.wizardBrief as Partial<ProjectSetupWizardData>;
    if (
      typeof raw.plotWidthM === 'number' &&
      raw.plotWidthM > 0 &&
      typeof raw.plotDepthM === 'number' &&
      raw.plotDepthM > 0 &&
      Array.isArray(raw.bhkMix)
    ) {
      return {
        brief: {
          projectName: typeof raw.projectName === 'string' ? raw.projectName : building.name,
          plotWidthM: raw.plotWidthM,
          plotDepthM: raw.plotDepthM,
          roadWidthM: typeof raw.roadWidthM === 'number' ? raw.roadWidthM : 12,
          roadFacing: coerceRoadFacing(raw.roadFacing),
          frontSetbackM: typeof raw.frontSetbackM === 'number' ? raw.frontSetbackM : 3,
          rearSetbackM: typeof raw.rearSetbackM === 'number' ? raw.rearSetbackM : 2,
          sideSetbackM: typeof raw.sideSetbackM === 'number' ? raw.sideSetbackM : 2,
          floorsCount: typeof raw.floorsCount === 'number' ? raw.floorsCount : 4,
          hasStiltParking: Boolean(raw.hasStiltParking),
          flatsPerFloor: typeof raw.flatsPerFloor === 'number' ? raw.flatsPerFloor : 4,
          buildingShape: (raw.buildingShape ?? requestedShape ?? 'rectangular') as BuildingShape,
          bhkMix: raw.bhkMix,
          aiPrompt: typeof raw.aiPrompt === 'string' ? raw.aiPrompt : '',
          ...raw,
        } as ProjectSetupWizardData,
        seed,
        rejectedTopologyHashes,
        legacyReconstructed: false,
        lineage: gb.variantLineage,
        diff: gb.variantDiff,
        requestedShape,
        effectiveShape,
      };
    }
  }

  const reconstructed = reconstructLegacyWizardBrief(building);
  return {
    brief: reconstructed,
    seed,
    rejectedTopologyHashes,
    legacyReconstructed: Boolean(reconstructed),
    lineage: gb?.variantLineage,
    diff: gb?.variantDiff,
    requestedShape,
    effectiveShape,
  };
}

function summarizeBuildingMetrics(building: Building): {
  rooms: number;
  walls: number;
  areaM2: number;
  outlineSig: string;
} {
  let rooms = 0;
  let walls = 0;
  let areaMm2 = 0;
  for (const floor of building.floors ?? []) {
    rooms += floor.rooms?.length ?? 0;
    walls += floor.walls?.length ?? 0;
    for (const r of floor.rooms ?? []) {
      areaMm2 += r.area || r.width * r.height || 0;
    }
  }
  const firstRes =
    building.floors?.find((f) => f.floorUse === 'RESIDENTIAL' || Boolean(f.apartmentUnits?.length)) ??
    building.floors?.[0];
  const outlineSig = firstRes?.boundary ? stableValueHash(firstRes.boundary) : 'none';
  return {
    rooms,
    walls,
    areaM2: Number((areaMm2 / 1_000_000).toFixed(1)),
    outlineSig,
  };
}

/**
 * Computes a concise, measurable geometry diff between a parent/previous revision
 * and a newly generated variant or revision.
 */
export function computeBuildingVariantDiff(
  previousBuilding: Building | undefined | null,
  nextBuilding: Building,
): BuildingVariantDiff | undefined {
  if (!previousBuilding) return undefined;
  const prev = summarizeBuildingMetrics(previousBuilding);
  const next = summarizeBuildingMetrics(nextBuilding);
  const deltaRooms = next.rooms - prev.rooms;
  const deltaWalls = next.walls - prev.walls;
  const deltaEnclosedAreaM2 = Number((next.areaM2 - prev.areaM2).toFixed(1));
  const outlineChanged = prev.outlineSig !== next.outlineSig;

  const fmt = (n: number, unit: string) => `${n >= 0 ? '+' : ''}${n} ${unit}`;
  const parts = [
    fmt(deltaRooms, 'rooms'),
    fmt(deltaWalls, 'walls'),
    fmt(deltaEnclosedAreaM2, 'm²'),
  ];
  if (outlineChanged) parts.push('outline changed');

  return {
    summary: parts.join(' · '),
    deltaRooms,
    deltaWalls,
    deltaEnclosedAreaM2,
    outlineChanged,
  };
}
