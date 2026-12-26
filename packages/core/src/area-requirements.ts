import type { MultiSheetApartmentConfig as Config } from './types/multi-sheet-apartment';
import type { ReraAreaMode } from './types/building';

import { MM2_PER_SQ_FT } from './area-arithmetic';

export const AREA_FIELDS = ['targetCarpetSqFt', 'targetBuiltUpSqFt', 'targetSuperBuiltUpSqFt'] as const;
export type AreaField = typeof AREA_FIELDS[number];
export type AreaPriority = 'mandatory' | 'preferred' | 'flexible';
export interface UnitAreaInput {
  readonly areaId?: string;
  readonly priority?: AreaPriority;
  readonly targetCarpetSqFt?: number;
  readonly targetBuiltUpSqFt?: number;
  readonly targetSuperBuiltUpSqFt?: number;
}
export interface UnitRequirement extends UnitAreaInput {
  readonly areaId: string;
  readonly priority: AreaPriority;
  readonly unitIndex: number;
  readonly bhkType: string;
}
export interface AreaRequirements {
  readonly version: 1;
  readonly mode: ReraAreaMode;
  readonly scope: 'PER_APARTMENT_CARPET' | 'AUTOMATIC';
  readonly floors: number;
  readonly units: readonly UnitRequirement[];
  readonly efficiency?: Config['efficiency'];
  readonly parkingMode?: Config['parkingMode'];
  readonly visitorParkingPercent?: number;
}
/** Versioned planning conventions. These are explicit model measurements, not legal certification. */
export const APARTMENT_AREA_POLICY = {
  version: 1,
  carpet: 'OWNED_INTERIOR_PLUS_CLIPPED_PARTITIONS',
  builtUp: 'UNIT_BOUNDARY_MINUS_NET_VOIDS',
  superBuiltUp: 'FLOOR_NON_VOID_REMAINDER_PRO_RATA_BUILT_UP',
  unit: 'mm2',
} as const;
export interface FloorAreaEvidence {
  readonly floorId: string;
  readonly level: number;
  readonly grossMm2: number;
  readonly voidMm2: number;
  readonly geometry: 'ORTHOGONAL_DECIMAL' | 'PLANAR_NUMERIC';
  readonly builtUpMm2: number | null;
  readonly commonPoolMm2: number | null;
  readonly attributedCommonMm2: number | null;
  readonly deltaMm2: number;
  readonly unassignedMm2: number;
  readonly overlapMm2: number;
  readonly roomVoidOverlapMm2: number;
  readonly verified: boolean;
}

export interface AreaCheck {
  /** Stable within a building, even when the same unit repeats on another storey. */
  readonly apartmentKey?: string;
  readonly floorId: string;
  readonly level: number;
  readonly unitId: string;
  readonly request: UnitRequirement;
  readonly exclusiveOutdoorMm2: number;
  readonly breakdown?: {
    readonly boundaryMm2: number | null;
    readonly excludedVoidMm2: number | null;
    readonly usableInteriorMm2: number | null;
    readonly columnProjectionMm2?: number | null;
    readonly clearInteriorMm2?: number | null;
    readonly internalPartitionsMm2: number | null;
    readonly allocatedCommonMm2: number | null;
    readonly exactSuperBuiltUpMm2: string | null;
  };
  readonly measuredMm2: Record<AreaField, number | null>;
  readonly differencesSqFt: Partial<Record<AreaField, number>>;
  readonly status: 'MEASURED' | 'EXACT' | 'MISSED' | 'UNVERIFIED';
}
export interface FloorBudget {
  readonly floorId: string;
  readonly carpetSqFt: number;
  readonly outdoorSqFt: number;
  readonly otherPrivateSqFt: number;
  readonly builtUpSqFt: number;
  readonly commonSqFt: number;
  readonly superBuiltUpSqFt: number;
  readonly loadingPct: number;
  readonly efficiencyPct: number;
  readonly maxLoadingPct: number | null;
  readonly budgetSqFt: number | null;
  readonly excessSqFt: number | null;
  readonly status: 'MEASURED' | 'WITHIN_LIMIT' | 'OVER_LIMIT';
}

export interface ParkingCount {
  readonly required: number | null;
  readonly builderMinimum: number;
  readonly marked: number;
  readonly shortfall: number | null;
}
export interface StiltCoordination {
  readonly access?: {
    walkWidthMm: number;
    crossing: readonly {x:number;y:number}[];
    /** Synthetic unobstructed square, before door leaves or furniture. */
    turning?: {sideMm:number;spaces:readonly {roomId:string;center:{x:number;y:number};clear:boolean}[]};
    approach?: {runMm:number;groundToStiltMm:number|null;grade:'NOT_VERIFIED'};
    walks: readonly {destination:string;clear:boolean;points:readonly {x:number;y:number}[]}[];
    emergency: {widthMm:number;lengthMm:number;approaches:readonly {gateId:string;clear:boolean;points:readonly {x:number;y:number}[]}[]};
  };
  readonly status: 'BLOCKED' | 'REVIEW_REQUIRED';
  readonly floorId: string;
  readonly overheadFloorId: string | null;
  readonly columns: number;
  readonly beams: number;
  readonly deepestBeamIds: readonly string[];
  readonly longestSpanMm: number | null;
  readonly storeyMm: number | null;
  readonly beamDepthMm: number | null;
  readonly belowBeamMm: number | null;
  readonly requiredMm: number;
  readonly shortfallMm: number | null;
  readonly issues: readonly string[];
  readonly bays: readonly {
    id:string; beamIds:readonly string[]; belowBeamMm:number|null;
    reverseEntry:'LEFT'|'RIGHT'|'NO_CLEAR_ARC'|'NOT_TESTED';
    /** Local reverse turn and backing segment in canonical millimetres. */
    rearAxlePath?:readonly {x:number;y:number}[];
    /** Entry and reverse replay use the same opening. Directional restrictions need review. */
    gateTrial?: {gateId:string; entry:'FORWARD'|'REVERSE'; path:readonly {x:number;y:number}[]};
  }[];
  readonly trialCar: {lengthMm:number; widthMm:number; rearOverhangMm:number; rearAxleRadiusMm:number};
}
export interface ParkingEvidence {
  readonly coordination?: StiltCoordination;
  readonly surfaceCars: number;
  readonly mode?: Config['parkingMode'];
  readonly cars: ParkingCount;
  readonly twoWheelers: ParkingCount;
  readonly visitorCars: number | null;
  readonly visitorTwoWheelers: number | null;
  readonly invalidIds: readonly string[];
  readonly excludedIds: readonly string[];
  readonly markedIds: readonly string[];
  readonly driveWidthMm: number | null;
  readonly connectedIds: readonly string[];
  readonly status: 'SHORTFALL' | 'CONFLICT' | 'NOT_VERIFIED';
  readonly review: readonly string[];
}
export interface AreaAssessment {
  readonly floorBudgets?: readonly FloorBudget[];
  readonly parking?: ParkingEvidence;
  readonly version: 1;
  readonly revision: number;
  readonly policy?: typeof APARTMENT_AREA_POLICY;
  readonly floors?: readonly FloorAreaEvidence[];
  readonly outcome?: 'EXACT' | 'NOT_VERIFIED' | 'SEARCH_EXHAUSTED' | 'ADVISORY' | 'AUTOMATIC';
  readonly rows: readonly AreaCheck[];
  readonly issues: readonly string[];
  readonly status: 'AUTOMATIC' | 'EXACT' | 'ADVISORY' | 'BLOCKED';
}

export class AreaInputError extends Error {
  constructor(readonly field: string, message: string) { super(field + ' — ' + message); }
}

function invalid(field: string, message: string): never { throw new AreaInputError(field, message); }
function positive(n: unknown, field: string): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || !Number.isFinite(n * MM2_PER_SQ_FT)) {
    invalid(field, 'Enter a finite positive area in square feet.');
  }
  return n;
}

/** Keep unversioned BHK sizing hints separate from contractual area targets. */
type AreaBriefInput = Pick<Config, 'areaMode' | 'areaTargetScope' | 'units' | 'areaContractVersion' |
  'targetAreaSqFt' | 'customAreaConfig' | 'flatsPerFloor' | 'numTypicalFloors' | 'efficiency' | 'visitorParkingPercent'> & Partial<Pick<Config,'parkingMode'>>;
export function areaRequirements(config: AreaBriefInput): AreaRequirements | undefined {
  const { areaMode: mode, areaTargetScope: scope, units, areaContractVersion: version } = config;
  const e = config.efficiency;
  if (e !== undefined) {
    if (!e || typeof e !== 'object' || Array.isArray(e) ||
      !['specified_unit_areas','custom_rera'].includes(mode ?? '') ||
      (scope !== undefined && scope !== 'PER_APARTMENT_CARPET') ||
      Object.keys(e).some(k => !['maxLoadingPct','loadingPriority','minimumCars','minimumTwoWheelers'].includes(k))) {
      invalid('efficiency', 'Use individual or common apartment carpet targets and supported budget fields.');
    }
    if (e.maxLoadingPct !== undefined && (!Number.isFinite(e.maxLoadingPct) || e.maxLoadingPct < 0 || e.maxLoadingPct > 1000))
      invalid('efficiency.maxLoadingPct', 'Supply a percentage from 0 to 1000.');
    if (e.loadingPriority !== undefined && (e.maxLoadingPct === undefined || !['mandatory','preferred'].includes(e.loadingPriority)))
      invalid('efficiency.loadingPriority', 'Supply a limit and choose mandatory or preferred.');
    for (const k of ['minimumCars','minimumTwoWheelers'] as const) {
      if (e[k] !== undefined && (!Number.isSafeInteger(e[k]) || e[k]! < 0)) invalid('efficiency.' + k, 'Use a non-negative whole count.');
    }
  }
  if (version !== undefined && version !== 1) invalid('areaContractVersion', 'Unsupported area contract.');
  if (mode !== undefined && !['auto_built_up', 'custom_rera', 'specified_unit_areas'].includes(mode)) {
    invalid('areaMode', 'Choose automatic, common carpet or individual areas.');
  }
  if (scope !== undefined && !['PER_APARTMENT_CARPET','FLOOR_TOTAL_CARPET','GROSS_FLOOR_AREA'].includes(scope)) {
    invalid('areaTargetScope', 'Unknown area scope.');
  }
  if (config.targetAreaSqFt !== undefined) positive(config.targetAreaSqFt, 'targetAreaSqFt');
  if (version === 1 && (!mode || (scope !== undefined && scope !== 'PER_APARTMENT_CARPET'))) {
    invalid('areaMode', 'Choose a mode with apartment-level area scope.');
  }
  // Built and super targets have no legacy sizing-hint interpretation.
  if (mode !== 'specified_unit_areas' && Array.isArray(units) && units.some(unit =>
    unit?.targetBuiltUpSqFt !== undefined || unit?.targetSuperBuiltUpSqFt !== undefined)) {
    invalid('units', 'Choose individual areas to supply built-up or super built-up targets.');
  }
  // Historical explicit gross/total targets keep their original solver path.
  if (version && mode === 'auto_built_up' && (config.targetAreaSqFt !== undefined || scope !== undefined)) {
    invalid('areaMode', 'A common target cannot be requested in automatic mode.');
  }
  if (!mode || (mode === 'auto_built_up' && !version) ||
      (mode === 'custom_rera' && scope && scope !== 'PER_APARTMENT_CARPET' && !version)) return undefined;
  if (!Number.isInteger(config.numTypicalFloors) || config.numTypicalFloors < 1 || config.numTypicalFloors > 40) {
    invalid('numTypicalFloors', 'Choose 1–40 residential floors.');
  }
  const individual = mode === 'specified_unit_areas';
  const common = mode === 'custom_rera';
  if (!common && (config.targetAreaSqFt !== undefined || config.customAreaConfig !== undefined || (scope !== undefined && scope !== 'PER_APARTMENT_CARPET'))) {
    invalid('areaMode', 'Remove conflicting common area settings.');
  }
  const custom = config.customAreaConfig?.targetCarpetAreaSqft;
  if (common && config.customAreaConfig !== undefined) {
    const settings = config.customAreaConfig;
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) invalid('customAreaConfig', 'Expected common carpet settings.');
    if (settings.loadingFactorPct !== undefined && (!Number.isFinite(settings.loadingFactorPct) || settings.loadingFactorPct < 0)) {
      invalid('customAreaConfig.loadingFactorPct', 'Loading must be a finite non-negative percentage.');
    }
    if (settings.permissibleFsi !== undefined) positive(settings.permissibleFsi, 'customAreaConfig.permissibleFsi');
    if (settings.maxGroundCoveragePct !== undefined &&
        positive(settings.maxGroundCoveragePct, 'customAreaConfig.maxGroundCoveragePct') > 100) {
      invalid('customAreaConfig.maxGroundCoveragePct', 'Coverage cannot exceed 100 percent.');
    }
  }
  const target = common ? positive(config.targetAreaSqFt ?? custom, 'targetAreaSqFt') : undefined;
  if (common && custom !== undefined && custom !== target) invalid('customAreaConfig', 'Common targets disagree.');
  if (!Array.isArray(units) || units.length !== config.flatsPerFloor || units.length < 1 || units.length > 6) {
    invalid('units', 'Supply one unit per apartment (1–6).');
  }
  const ids = new Set<string>();
  const requirements = units.map((unit, i): UnitRequirement => {
    const key = 'units[' + i + ']';
    if (!unit || unit.unitIndex !== i + 1 || typeof unit.bhkType !== 'string' || !/^[1-4]BHK$/.test(unit.bhkType)) {
      invalid(key, 'Use consecutive unit indices starting at 1 and a supported BHK type.');
    }
    const areaId = unit.areaId === undefined ? 'flat_' + String(i + 1).padStart(2,'0') : unit.areaId;
    if (typeof areaId !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(areaId) || ids.has(areaId)) {
      invalid(key + '.areaId', 'Each apartment requires a unique identifier.');
    }
    ids.add(areaId);
    if (unit.sizingHintSqFt !== undefined && mode === 'auto_built_up') positive(unit.sizingHintSqFt, key + '.sizingHintSqFt');
    const priority = unit.priority === undefined ? 'mandatory' : unit.priority;
    if (!['mandatory','preferred','flexible'].includes(priority)) invalid(key + '.priority','Unknown priority.');
    const req = { areaId, priority, bhkType: unit.bhkType, unitIndex: unit.unitIndex };
    if (!individual && unit.targetCarpetSqFt !== undefined) positive(unit.targetCarpetSqFt, key + '.targetCarpetSqFt');
    if (!individual && (unit.targetBuiltUpSqFt !== undefined || unit.targetSuperBuiltUpSqFt !== undefined ||
        (version && unit.targetCarpetSqFt !== undefined && unit.targetCarpetSqFt !== target))) {
      invalid(key, 'Use individual mode for independent apartment targets.');
    }
    if (!individual && !common) return req;
    const carpet = target ?? positive(unit.targetCarpetSqFt, key + '.targetCarpetSqFt');
    const built = unit.targetBuiltUpSqFt;
    const gross = unit.targetSuperBuiltUpSqFt;
    if (built !== undefined && positive(built, key + '.targetBuiltUpSqFt') < carpet) {
      invalid(key + '.targetBuiltUpSqFt', 'Built-up area cannot be below carpet area.');
    }
    if (gross !== undefined && positive(gross, key + '.targetSuperBuiltUpSqFt') < (built ?? carpet)) {
      invalid(key + '.targetSuperBuiltUpSqFt', 'Super built-up area cannot be below built-up or carpet area.');
    }
    return { ...req, targetCarpetSqFt: carpet, targetBuiltUpSqFt: built, targetSuperBuiltUpSqFt: gross };
  });
  if (config.parkingMode !== undefined && !['STILT_ONLY','STILT_AND_SURFACE','MECHANICAL_STACK'].includes(config.parkingMode))
    invalid('parkingMode','Select a supported parking mode.');
  if (config.visitorParkingPercent !== undefined && (!Number.isFinite(config.visitorParkingPercent) ||
      config.visitorParkingPercent < 0 || config.visitorParkingPercent > 100)) invalid('visitorParkingPercent','Use 0 to 100 percent.');
  return { version: 1, mode, floors: config.numTypicalFloors,
    ...(e ? { efficiency: { ...e } } : {}),
    ...(config.parkingMode ? {parkingMode: config.parkingMode} : {}),
    ...(config.visitorParkingPercent !== undefined ? {visitorParkingPercent: config.visitorParkingPercent} : {}), scope: individual || common ? 'PER_APARTMENT_CARPET' : 'AUTOMATIC', units: requirements };
}

/** The same explicit brief wins over generated suggestions and stored wizard defaults. */
export function normalizeAreaConfig(config: Config): Config {
  const req = areaRequirements(config);
  if (!req || req.mode === 'auto_built_up') return config;
  const units = config.units!.map((unit, i) => ({ ...unit, ...req.units[i]!, bhkType: unit.bhkType }));
  return req.mode === 'custom_rera'
    ? { ...config, units, targetAreaSqFt: req.units[0]!.targetCarpetSqFt, areaTargetScope: 'PER_APARTMENT_CARPET' }
    : { ...config, units };
}
