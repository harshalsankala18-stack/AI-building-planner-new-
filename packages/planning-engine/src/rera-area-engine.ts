import type {
  Building,
  CustomReraAreaConfig,
  Floor,
  Polygon,
  ReraAreaStatement,
  ReraFlatAreaEntry,
  Room,
} from '@ai-floor-planner/core';

export const SQM_TO_SQFT = 10.7639104;
export const SQFT_TO_SQM = 1 / SQM_TO_SQFT;

const OUTDOOR_ROOM_TYPES = new Set(['balcony', 'utility', 'verandah', 'terrace']);
const EXCLUDED_NON_FLAT_TYPES = new Set([
  'corridor',
  'staircase',
  'lift',
  'elevator',
  'lobby',
  'foyer',
  'parking',
  'stilt',
  'duct',
  'shaft',
  'void',
  'site_amenity',
]);

export interface DerivedCustomAreaProgram {
  readonly targetCarpetAreaSqft: number;
  readonly targetBuiltUpSqft: number;
  readonly targetSuperBuiltUpSqft: number;
  readonly loadingFactorPct: number;
  readonly targetUnitFootprintSqm: number;
  readonly floorTotalBuiltUpSqm: number;
  readonly totalBuildingBuiltUpSqm: number;
  readonly permissibleFsi: number;
  readonly projectedConsumedFsi: number;
  readonly plotAreaSqm: number;
  readonly permissibleGroundCoveragePct: number;
  readonly projectedGroundCoveragePct: number;
  readonly withinPermissibleEnvelope: boolean;
  readonly fitsFsi: boolean;
  readonly warnings: readonly string[];
}

export function polygonAreaMm2(boundary: Polygon | undefined): number {
  const pts = boundary?.points;
  if (!pts || pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function roomAreaSqm(room: Room): number {
  const polyMm2 = polygonAreaMm2(room.boundary);
  const mm2 = polyMm2 > 0 ? polyMm2 : Math.max(0, room.width) * Math.max(0, room.height);
  return mm2 / 1e6;
}

export function clampLoadingPct(pct: number): number {
  if (!Number.isFinite(pct)) return 28;
  return Math.min(45, Math.max(18, Math.round(pct * 10) / 10));
}

/**
 * Bidirectional RERA Carpet <-> Built-Up <-> Super Built-Up conversion.
 * - Built-Up includes internal walls + exclusive balconies + ~10-12% external wall allowance.
 * - Super Built-Up = RERA Carpet * (1 + loadingFactorPct / 100).
 */
export function convertReraMetricsFromCarpet(carpetSqft: number, loadingFactorPct: number) {
  const safeCarpet = Math.max(250, Math.round(carpetSqft));
  const loading = clampLoadingPct(loadingFactorPct);
  const builtUpSqft = Math.round(safeCarpet * 1.12);
  const superBuiltUpSqft = Math.round(safeCarpet * (1 + loading / 100));
  return {
    targetCarpetAreaSqft: safeCarpet,
    targetBuiltUpSqft: builtUpSqft,
    targetSuperBuiltUpSqft: superBuiltUpSqft,
    loadingFactorPct: loading,
  };
}

export function convertReraMetricsFromBuiltUp(builtUpSqft: number, loadingFactorPct: number) {
  const safeBuiltUp = Math.max(280, Math.round(builtUpSqft));
  const loading = clampLoadingPct(loadingFactorPct);
  const carpetSqft = Math.max(250, Math.round(safeBuiltUp / 1.12));
  const superBuiltUpSqft = Math.round(carpetSqft * (1 + loading / 100));
  return {
    targetCarpetAreaSqft: carpetSqft,
    targetBuiltUpSqft: safeBuiltUp,
    targetSuperBuiltUpSqft: superBuiltUpSqft,
    loadingFactorPct: loading,
  };
}

export function convertReraMetricsFromSuperBuiltUp(superBuiltUpSqft: number, loadingFactorPct: number) {
  const safeSba = Math.max(320, Math.round(superBuiltUpSqft));
  const loading = clampLoadingPct(loadingFactorPct);
  const carpetSqft = Math.max(250, Math.round(safeSba / (1 + loading / 100)));
  const builtUpSqft = Math.round(carpetSqft * 1.12);
  return {
    targetCarpetAreaSqft: carpetSqft,
    targetBuiltUpSqft: builtUpSqft,
    targetSuperBuiltUpSqft: safeSba,
    loadingFactorPct: loading,
  };
}

export function deriveCustomAreaProgram(params: {
  readonly plotWidthMm: number;
  readonly plotDepthMm: number;
  readonly setbacksMm?: { readonly front?: number; readonly rear?: number; readonly left?: number; readonly right?: number };
  readonly flatsPerFloor: number;
  readonly numTypicalFloors: number;
  readonly customAreaConfig: CustomReraAreaConfig;
}): DerivedCustomAreaProgram {
  const {
    plotWidthMm,
    plotDepthMm,
    setbacksMm,
    flatsPerFloor,
    numTypicalFloors,
    customAreaConfig,
  } = params;

  const front = Math.max(0, setbacksMm?.front ?? customAreaConfig.setbacksMm?.front ?? 4500);
  const rear = Math.max(0, setbacksMm?.rear ?? customAreaConfig.setbacksMm?.rear ?? 3000);
  const left = Math.max(0, setbacksMm?.left ?? customAreaConfig.setbacksMm?.left ?? 3000);
  const right = Math.max(0, setbacksMm?.right ?? customAreaConfig.setbacksMm?.right ?? 3000);

  const buildableW = Math.max(0, plotWidthMm - left - right);
  const buildableD = Math.max(0, plotDepthMm - front - rear);
  const buildableAreaSqm = (buildableW * buildableD) / 1e6;
  const plotAreaSqm = Math.max(1, (plotWidthMm * plotDepthMm) / 1e6);

  const converted = convertReraMetricsFromCarpet(
    customAreaConfig.targetCarpetAreaSqft,
    customAreaConfig.loadingFactorPct,
  );
  const unitBuiltUpSqm = converted.targetBuiltUpSqft * SQFT_TO_SQM;
  const floorCommonAllowanceRatio = flatsPerFloor <= 2 ? 0.14 : 0.17;
  const floorTotalBuiltUpSqm = unitBuiltUpSqm * Math.max(1, flatsPerFloor) * (1 + floorCommonAllowanceRatio);
  const totalBuildingBuiltUpSqm = floorTotalBuiltUpSqm * Math.max(1, numTypicalFloors);

  const permissibleFsi = Math.max(0.5, customAreaConfig.permissibleFsi ?? 2.5);
  const permissibleGroundCoveragePct = Math.min(80, Math.max(20, customAreaConfig.maxGroundCoveragePct ?? 45));

  const projectedConsumedFsi = Math.round((totalBuildingBuiltUpSqm / plotAreaSqm) * 100) / 100;
  const projectedGroundCoveragePct = Math.round((floorTotalBuiltUpSqm / plotAreaSqm) * 1000) / 10;

  const withinPermissibleEnvelope =
    buildableAreaSqm > 0 && floorTotalBuiltUpSqm <= buildableAreaSqm * 1.04;
  const fitsFsi = projectedConsumedFsi <= permissibleFsi + 0.05;

  const warnings: string[] = [];
  if (!withinPermissibleEnvelope) {
    warnings.push(
      `Requested floor footprint (${Math.round(floorTotalBuiltUpSqm)} m2) exceeds net setback envelope (${Math.round(buildableAreaSqm)} m2).`,
    );
  }
  if (!fitsFsi) {
    warnings.push(
      `Projected FSI ${projectedConsumedFsi.toFixed(2)} exceeds permissible FSI ${permissibleFsi.toFixed(2)}.`,
    );
  }
  if (projectedGroundCoveragePct > permissibleGroundCoveragePct) {
    warnings.push(
      `Ground coverage ${projectedGroundCoveragePct.toFixed(1)}% exceeds target max ${permissibleGroundCoveragePct.toFixed(1)}%.`,
    );
  }

  return {
    targetCarpetAreaSqft: converted.targetCarpetAreaSqft,
    targetBuiltUpSqft: converted.targetBuiltUpSqft,
    targetSuperBuiltUpSqft: converted.targetSuperBuiltUpSqft,
    loadingFactorPct: converted.loadingFactorPct,
    targetUnitFootprintSqm: Math.round(unitBuiltUpSqm * 100) / 100,
    floorTotalBuiltUpSqm: Math.round(floorTotalBuiltUpSqm * 100) / 100,
    totalBuildingBuiltUpSqm: Math.round(totalBuildingBuiltUpSqm * 100) / 100,
    permissibleFsi,
    projectedConsumedFsi,
    plotAreaSqm: Math.round(plotAreaSqm * 100) / 100,
    permissibleGroundCoveragePct,
    projectedGroundCoveragePct,
    withinPermissibleEnvelope,
    fitsFsi,
    warnings,
  };
}

function classifyFlatGroup(room: Room): string | null {
  const flatTag = room.tags?.find(t => t.startsWith('flat:') || t.startsWith('unit:'));
  if (flatTag) return flatTag;
  const anyRoom = room as unknown as { flatId?: string; unitId?: string };
  if (anyRoom.flatId) return anyRoom.flatId;
  if (anyRoom.unitId) return anyRoom.unitId;
  const m = room.id.match(/flat[_-]?(\d+)/i) ?? room.name.match(/flat\s*([a-z0-9]+)/i);
  if (m?.[1]) return `flat_${m[1]}`;
  return null;
}

function isFlatRoom(room: Room): boolean {
  if (room.architecturalRole === 'OPEN_TO_SKY_VOID' || room.tags?.includes('recess:perimeter')) {
    return false;
  }
  const typeLower = String(room.type).toLowerCase();
  if (EXCLUDED_NON_FLAT_TYPES.has(typeLower)) return false;
  if (
    room.architecturalRole === 'OPEN_CIRCULATION' ||
    room.architecturalRole === 'LIFT_LOBBY' ||
    room.architecturalRole === 'STAIR_ENCLOSURE' ||
    room.architecturalRole === 'PROTECTED_STAIR_ENCLOSURE'
  ) {
    return false;
  }
  if (room.spaceUse === 'COMMON' || room.spaceUse === 'CORE' || room.spaceUse === 'VOID') {
    return false;
  }
  return true;
}

function measureFloorFootprintSqm(floor: Floor): number {
  const polyMm2 = polygonAreaMm2(floor.boundary);
  if (polyMm2 > 0) return polyMm2 / 1e6;
  return floor.rooms
    .filter(r => r.architecturalRole !== 'OPEN_TO_SKY_VOID' && !r.tags?.includes('recess:perimeter'))
    .reduce((sum, r) => sum + roomAreaSqm(r), 0);
}

/**
 * Computes authoritative per-flat and project-wide RERA Carpet, Exclusive Balcony,
 * Built-Up, Super Built-Up, Loading %, Carpet Efficiency %, Ground Coverage % and FSI.
 */
export function computeReraAreaStatement(
  building: Building,
  options?: { readonly customAreaConfig?: CustomReraAreaConfig },
): ReraAreaStatement {
  const customCfg = options?.customAreaConfig ?? building.metadata?.customAreaConfig;
  const site = building.site;
  const sitePolyMm2 = polygonAreaMm2(site?.plotBoundary);
  const siteBoundsW = Math.max(1000, site?.plotWidth ?? 0);
  const siteBoundsD = Math.max(1000, site?.plotDepth ?? 0);
  const plotAreaSqm = Math.max(1, sitePolyMm2 > 0 ? sitePolyMm2 / 1e6 : (siteBoundsW * siteBoundsD) / 1e6);
  const plotAreaSqft = Math.round(plotAreaSqm * SQM_TO_SQFT * 10) / 10;

  const residentialFloors = building.floors.filter(f =>
    f.floorUse ? f.floorUse === 'RESIDENTIAL' : !/stilt|parking|terrace|roof/i.test(f.name),
  );

  const flats: ReraFlatAreaEntry[] = [];
  let totalResidentialBuiltUpSqm = 0;

  for (const floor of residentialFloors) {
    const floorFootprintSqm = measureFloorFootprintSqm(floor);
    const flatRooms = floor.rooms.filter(isFlatRoom);

    // Group rooms by explicit apartmentUnits first if present, else by flat tag/id
    const unitBuckets = new Map<string, { label: string; bhkType: string; rooms: Room[] }>();

    if (floor.apartmentUnits && floor.apartmentUnits.length > 0) {
      floor.apartmentUnits.forEach((unit, idx) => {
        const pts = unit.boundary?.points ?? [];
        const minX = pts.length ? Math.min(...pts.map(p => p.x)) : 0;
        const maxX = pts.length ? Math.max(...pts.map(p => p.x)) : 0;
        const minY = pts.length ? Math.min(...pts.map(p => p.y)) : 0;
        const maxY = pts.length ? Math.max(...pts.map(p => p.y)) : 0;
        const unitRooms = flatRooms.filter(r => {
          const cx = r.x + r.width / 2;
          const cy = r.y + r.height / 2;
          const explicit = classifyFlatGroup(r);
          if (explicit && (explicit === unit.id || explicit.endsWith(`:${unit.id}`))) return true;
          return pts.length >= 3 && cx >= minX - 150 && cx <= maxX + 150 && cy >= minY - 150 && cy <= maxY + 150;
        });
        const flatNum = `${Math.max(1, floor.level) * 100 + (idx + 1)}`;
        unitBuckets.set(unit.id, {
          label: flatNum,
          bhkType: unit.unitType || '2BHK',
          rooms: unitRooms,
        });
      });
    } else {
      for (const room of flatRooms) {
        const key = classifyFlatGroup(room) ?? 'flat_1';
        const prev = unitBuckets.get(key);
        if (prev) {
          prev.rooms.push(room);
        } else {
          const idx = unitBuckets.size + 1;
          unitBuckets.set(key, {
            label: `${Math.max(1, floor.level) * 100 + idx}`,
            bhkType: '2BHK',
            rooms: [room],
          });
        }
      }
    }

    const bucketList = [...unitBuckets.values()].filter(b => b.rooms.length > 0);
    const totalUnitCarpetSqmOnFloor = bucketList.reduce(
      (sum, b) =>
        sum +
        b.rooms
          .filter(r => !OUTDOOR_ROOM_TYPES.has(String(r.type).toLowerCase()))
          .reduce((s, r) => s + roomAreaSqm(r), 0),
      0,
    );
    const commonFloorAreaSqm = Math.max(
      0,
      floorFootprintSqm -
        bucketList.reduce((sum, b) => sum + b.rooms.reduce((s, r) => s + roomAreaSqm(r), 0), 0),
    );
    totalResidentialBuiltUpSqm += floorFootprintSqm;

    const configuredLoading = customCfg?.loadingFactorPct;
    const rawFloorLoadingPct =
      totalUnitCarpetSqmOnFloor > 0
        ? Math.min(45, Math.max(18, ((floorFootprintSqm - totalUnitCarpetSqmOnFloor) / totalUnitCarpetSqmOnFloor) * 100))
        : 28;
    const effectiveLoadingPct =
      configuredLoading !== undefined ? clampLoadingPct(configuredLoading) : Math.round(rawFloorLoadingPct * 10) / 10;

    for (const bucket of bucketList) {
      let carpetSqm = 0;
      let balconySqm = 0;
      for (const room of bucket.rooms) {
        const area = roomAreaSqm(room);
        if (OUTDOOR_ROOM_TYPES.has(String(room.type).toLowerCase())) {
          balconySqm += area;
        } else {
          carpetSqm += area;
        }
      }
      // Fallback safeguard if a bedroom/living has zero rooms classified cleanly
      if (carpetSqm <= 0.1) continue;

      const externalWallSqm = carpetSqm * 0.06;
      const builtUpSqm = carpetSqm + balconySqm + externalWallSqm;
      const superBuiltUpSqm = carpetSqm * (1 + effectiveLoadingPct / 100);
      const commonShareSqm = Math.max(
        superBuiltUpSqm - builtUpSqm,
        bucketList.length > 0 ? (commonFloorAreaSqm / bucketList.length) * 0.65 : 0,
      );
      const finalSuperBuiltUpSqm = Math.max(builtUpSqm + commonShareSqm, superBuiltUpSqm);
      const finalLoadingPct = Math.round(((finalSuperBuiltUpSqm - carpetSqm) / carpetSqm) * 1000) / 10;
      const carpetEfficiencyPct = Math.round((carpetSqm / finalSuperBuiltUpSqm) * 1000) / 10;

      flats.push({
        flatNumber: bucket.label,
        floorLabel: floor.name,
        bhkType: bucket.bhkType,
        reraCarpetSqm: Math.round(carpetSqm * 100) / 100,
        reraCarpetSqft: Math.round(carpetSqm * SQM_TO_SQFT * 10) / 10,
        exclusiveBalconySqft: Math.round(balconySqm * SQM_TO_SQFT * 10) / 10,
        externalWallAllowanceSqft: Math.round(externalWallSqm * SQM_TO_SQFT * 10) / 10,
        builtUpSqft: Math.round(builtUpSqm * SQM_TO_SQFT * 10) / 10,
        commonAreaShareSqft: Math.round((finalSuperBuiltUpSqm - builtUpSqm) * SQM_TO_SQFT * 10) / 10,
        superBuiltUpSqft: Math.round(finalSuperBuiltUpSqm * SQM_TO_SQFT * 10) / 10,
        loadingPct: finalLoadingPct,
        carpetEfficiencyPct,
      });
    }
  }

  const totalReraCarpetSqft = Math.round(flats.reduce((s, f) => s + f.reraCarpetSqft, 0) * 10) / 10;
  const totalBuiltUpSqft = Math.round(flats.reduce((s, f) => s + f.builtUpSqft, 0) * 10) / 10;
  const totalSuperBuiltUpSqft = Math.round(flats.reduce((s, f) => s + f.superBuiltUpSqft, 0) * 10) / 10;
  const averageLoadingPct =
    flats.length > 0
      ? Math.round((flats.reduce((s, f) => s + f.loadingPct, 0) / flats.length) * 10) / 10
      : clampLoadingPct(customCfg?.loadingFactorPct ?? 28);

  const groundFloor = residentialFloors[0] ?? building.floors[0];
  const groundFootprintSqm = groundFloor ? measureFloorFootprintSqm(groundFloor) : 0;
  const permissibleFsi = customCfg?.permissibleFsi ?? 2.5;
  const maxGroundCoveragePct = customCfg?.maxGroundCoveragePct ?? 45;
  const consumedFsi = Math.round((totalResidentialBuiltUpSqm / plotAreaSqm) * 100) / 100;
  const groundCoveragePct = Math.round((groundFootprintSqm / plotAreaSqm) * 1000) / 10;

  return {
    plotAreaSqft,
    plotAreaSqm: Math.round(plotAreaSqm * 100) / 100,
    permissibleFsi,
    consumedFsi,
    groundCoveragePct,
    maxGroundCoveragePct,
    totalReraCarpetSqft,
    totalBuiltUpSqft,
    totalSuperBuiltUpSqft,
    averageLoadingPct,
    flats,
  };
}
