import { clipBay, plateMeasure, supportsBeam, type Plate } from './structural-plate.js';
import { compareCoordinatedFrame, type SupportPathIssue } from './support-paths.js';
import {
  resolveInstalledCostSchedule,
  type InstalledCostRateInput,
  type MissingCostInput,
  type RateProvenanceEntry,
} from './installed-cost.js';
import {
  auditColumnGeometry,
  buildFloorKeepOutZones,
  columnIntrudesZone,
  consolidateStructuralAxes,
  deriveConnectedBeamPairs,
  isConvergedOrthogonalExplicitFrame,
  occupiedColumnGrid,
  plateContains,
  reconcileRoofCoreFraming,
  supportsColumn,
  type ColumnGeometryAudit,
  type GridColumnPoint,
  type OrthogonalFrameAxes,
} from '@ai-floor-planner/geometry-engine';
import {
  getBuildingArchetype,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type Floor,
  type FootingProfilePreference,
  type FoundationSystemType,
  type FramingSystemId,
  type Point,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import type { SettlementProfile } from './part2/settlement.js';
import { computeColumnSectionProperties, computePebTaperedISectionProperties } from './column-pm-engine.js';
import type { FrameElement, FrameModel, FrameNode, Vector6 } from './ts-fea-solver.js';
import {
  inferCityFromZoneOrPref,
  type CodeRegimeId,
  type IndianCityEnvelopeId,
  type OccupancyClassId,
} from './regional-code-envelopes.js';

export type DesignCodeId = 'IS_456_2000' | 'IS_456_1893' | 'ACI_318' | 'EUROCODE_2';
export type SeismicZone = 'II' | 'III' | 'IV' | 'V';
export type SoilType = 'I' | 'II' | 'III';
export type ConcreteGrade = 'M20' | 'M25' | 'M30' | 'M35' | 'M40' | 'M45' | 'M50' | 'M55' | 'M60';
export type SteelGrade = 'Fe415' | 'Fe500' | 'Fe550';

export interface BuildingToFrameOptions {
  readonly designCode?: string;
  readonly seismicZone?: string;
  readonly concreteGrade?: string;
  readonly steelGrade?: string;
  readonly columnType?: ColumnSectionType;
  readonly framingSystem?: FramingSystemId;
  readonly foundationPreference?: 'auto' | FoundationSystemType;
  readonly footingProfile?: FootingProfilePreference;
  readonly settlementProfile?: SettlementProfile;
  readonly excavationLabourPerM3?: number | null;
  readonly pccMaterialPerM3?: number | null;
  readonly pccPlacementLabourPerM3?: number | null;
  readonly waterTableDepthM?: number;
  readonly staircaseStyleId?: StaircaseStyleId;
  readonly archetypeId?: BuildingArchetypeId;
  readonly concreteDensityKnM3?: number;
  readonly steelDensityKgM3?: number;
  readonly masonryDensityKnM3?: number;
  readonly slabThicknessMm?: number;
  readonly shearWallThicknessMm?: number;
  readonly clearCoverBeamMm?: number;
  readonly clearCoverColumnMm?: number;
  readonly clearCoverFootingMm?: number;
  readonly liveLoadKnM2?: number;
  readonly floorFinishKnM2?: number;
  readonly soilType?: string;
  readonly importanceFactor?: number;
  readonly responseReductionFactor?: number;
  readonly basicWindSpeedMs?: number;
  readonly sbcKnM2?: number;
  readonly concreteRatePerM3?: number | null;
  readonly steelRatePerMt?: number | null;
  readonly shutteringRatePerM2?: number | null;
  readonly concretePlacementLabourPerM3?: number | null;
  readonly rebarFixingLabourPerMt?: number | null;
  readonly shutteringLabourPerM2?: number | null;
  readonly rateLocality?: string;
  readonly rateEffectiveDate?: string;
  readonly rateSource?: string;
  readonly strictNoCostFallback?: boolean;
  readonly currency?: 'INR' | 'USD';
  readonly upsizedMembers?: Readonly<Record<string, { readonly widthMm: number; readonly depthMm: number }>>;
  readonly shearWallThicknessOverrideMm?: Readonly<Record<string, number>>;
  /** Multiplier on shear wall flexural/shear demand during scenario-based seismic upgrade sizing (default 1). */
  readonly shearWallDemandFactor?: number;
  /** Optional column structural efficiency tier preference for detailing and footprint sizing. */
  readonly columnCoreTier?: 'confined_multilink_rcc' | 'double_layer_inner_core_rcc' | 'composite_central_steel_core';
  /** Indian regional code envelope city ('mumbai' | 'delhi' | 'chennai' | 'pune' | 'india_nbc'). */
  readonly cityCode?: IndianCityEnvelopeId;
  /** National code regime toggle ('STATE_BYELAW_NBC_2016' vs 'NBCS_2026_SP7'). */
  readonly codeRegime?: CodeRegimeId;
  /** Surveyed plot area in m² (used for Mumbai DCPR Reg 19(2A) Oct 2025 >= 2000 m² proviso). */
  readonly plotAreaM2?: number;
  /** Occupancy classification (Mumbai / Delhi Rule 27 referral & loading basis). */
  readonly occupancyType?: OccupancyClassId;
  /** Explicit basement presence flag for independent DFS Rule 27 / uplift screening. */
  readonly hasBasement?: boolean;
}

export interface FrameSlabPanelMeta {
  readonly id: string;
  readonly tag: string;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly levelElevationMm: number;
  readonly footprintMm?: Plate;
  readonly xMinMm: number;
  readonly xMaxMm: number;
  readonly yMinMm: number;
  readonly yMaxMm: number;
  readonly lxM: number;
  readonly lyM: number;
  readonly thicknessMm: number;
  readonly areaM2: number;
  readonly selfWeightKnM2: number;
  readonly floorFinishKnM2: number;
  readonly liveLoadKnM2: number;
  readonly factoredUdlKnM2: number;
  readonly supportingColumnIds: readonly string[];
  readonly continuousEdges?: {
    readonly left: boolean;
    readonly right: boolean;
    readonly bottom: boolean;
    readonly top: boolean;
  };
}

export interface FrameColumnMeta {
  readonly id: string;
  readonly tag: string;
  readonly columnType: ColumnSectionType;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly levelElevationMm: number;
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly startNodeId: string;
  readonly endNodeId: string;
  readonly baseNodeId: string;
  readonly columnGridIndex: number;
  readonly tributaryAreaM2: number;
  readonly orientationDeg: number;
  readonly columnGroupId?: 'CG1' | 'CG2' | 'CG3' | 'CG4' | 'CG5';
  readonly flushFace?: 'N' | 'S' | 'E' | 'W' | 'CENTER';
  readonly stepFromBelowMm?: number;
  readonly offsetTerminationMode?: 'CRANK_1_IN_6' | 'L_HOOK_AND_DOWEL' | 'STRAIGHT';
  readonly crankSlopeOk?: boolean;
}

export interface FrameBeamMeta {
  readonly id: string;
  readonly tag: string;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly levelElevationMm: number;
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly startMm: readonly [number, number];
  readonly endMm: readonly [number, number];
  readonly startNodeId: string;
  readonly endNodeId: string;
  readonly factoredUdlKnPerM: number;
  readonly serviceDlKnPerM: number;
  readonly serviceLlKnPerM: number;
  readonly beamRole?:
    | 'PRIMARY_FRAME'
    | 'SECONDARY_BEAM'
    | 'SECONDARY_PARTITION_PLINTH'
    | 'SPANDREL_EDGE'
    | 'PLINTH_STRAP'
    | 'TRANSFER_GIRDER'
    | 'CANTILEVER'
    | 'STAIRCASE_Z_BEAM'
    | 'COUPLING_BEAM'
    | 'PT_BAND'
    | 'INVERTED_BEAM'
    | 'DROP_BEAM';
}

export interface FrameShearWallMeta {
  readonly id: string;
  readonly tag: string;
  readonly coreId: string;
  readonly coreType: 'LIFT_CORE' | 'STAIR_CORE' | 'PERIMETER_WALL' | 'OUTRIGGER_BELT';
  readonly coreShape: 'C_CORE' | 'U_CORE' | 'L_CORE' | 'BOX_CORE';
  readonly openingSide: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'NONE';
  readonly floorIndex: number;
  readonly floorName: string;
  readonly levelElevationMm: number;
  readonly baseElevationMm: number;
  readonly heightMm: number;
  readonly lengthMm: number;
  readonly thicknessMm: number;
  readonly startMm: readonly [number, number];
  readonly endMm: readonly [number, number];
  readonly supportNodeIds: readonly [string, string];
  readonly stiffnessXKnMm: number;
  readonly stiffnessYKnMm: number;
  readonly selfWeightKn: number;
}

export interface FrameLevelMeta {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly levelElevationMm: number;
  readonly floorHeightMm: number;
  readonly floorUse?: Floor['floorUse'];
  readonly isUnframedLevel?: boolean;
  /** Explicit empty datum, distinct from failed reconciliation of roof supports. */
  readonly isBareRoofDatum?: boolean;
  readonly unframedReason?: string;
  readonly nodeIds: readonly string[];
  readonly seismicWeightKn: number;
  readonly lateralForceKn: number;
  readonly windForceXKn: number;
  readonly windForceYKn: number;
  readonly floorAreaM2: number;
  readonly slabThicknessMm: number;
  readonly frameStiffnessXKnMm: number;
  readonly frameStiffnessYKnMm: number;
  readonly shearWallStiffnessXKnMm: number;
  readonly shearWallStiffnessYKnMm: number;
}

export interface DerivedBuildingFrame {
  readonly frame: FrameModel;
  readonly designCode: DesignCodeId;
  readonly seismicZone: SeismicZone;
  readonly soilType: SoilType;
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
  readonly columnType: ColumnSectionType;
  readonly framingSystem: FramingSystemId;
  readonly foundationPreference: 'auto' | FoundationSystemType;
  readonly footingProfile: FootingProfilePreference;
  readonly settlementProfile?: SettlementProfile;
  readonly costScheduleInput: InstalledCostRateInput;
  readonly waterTableDepthM: number;
  readonly staircaseStyleId: StaircaseStyleId;
  readonly archetypeId: BuildingArchetypeId;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly elasticModulusMpa: number;
  readonly concreteDensityKnM3: number;
  readonly steelDensityKgM3: number;
  readonly masonryDensityKnM3: number;
  readonly slabThicknessMm: number;
  readonly shearWallThicknessMm: number;
  readonly clearCoverBeamMm: number;
  readonly clearCoverColumnMm: number;
  readonly clearCoverFootingMm: number;
  readonly liveLoadKnM2: number;
  readonly floorFinishKnM2: number;
  readonly basicWindSpeedMs: number;
  readonly sbcKnM2: number;
  readonly concreteRatePerM3: number;
  readonly steelRatePerMt: number;
  readonly shutteringRatePerM2: number;
  readonly concretePlacementLabourPerM3: number;
  readonly rebarFixingLabourPerMt: number;
  readonly shutteringLabourPerM2: number;
  readonly costRateLocality: string;
  readonly costRateEffectiveDate: string;
  readonly costRateStatus: 'CUSTOM_COMPLETE' | 'REFERENCE_SCHEDULE' | 'FALLBACK_ON_MISSING_INPUT' | 'INCOMPLETE_INPUTS';
  readonly costRateProvenance: readonly RateProvenanceEntry[];
  readonly costMissingInputs: readonly MissingCostInput[];
  readonly currency: 'INR' | 'USD';
  readonly seismicCoeffAh: number;
  readonly saOverG: number;
  readonly baseShearKn: number;
  readonly windBaseShearKn: number;
  readonly seismicWeightKn: number;
  readonly zoneFactorZ: number;
  readonly importanceFactorI: number;
  readonly responseReductionR: number;
  readonly fundamentalPeriodSec: number;
  readonly buildingShape: string;
  readonly reEntrantRatioX: number;
  readonly reEntrantRatioY: number;
  readonly centerOfMassMm: readonly [number, number];
  readonly centerOfRigidityMm: readonly [number, number];
  readonly shearWallDemandFactor?: number;
  readonly baseFootprintMm: Plate;
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly levels: readonly FrameLevelMeta[];
  readonly columns: readonly FrameColumnMeta[];
  readonly beams: readonly FrameBeamMeta[];
  readonly slabs: readonly FrameSlabPanelMeta[];
  readonly shearWalls: readonly FrameShearWallMeta[];
  readonly baseColumnNodes: readonly { readonly columnTag: string; readonly baseNodeId: string; readonly widthMm: number; readonly depthMm: number; readonly orientationDeg: number; readonly xMm: number; readonly yMm: number }[];
  readonly geometryAudit: ColumnGeometryAudit;
  readonly sourceSupportIssues?: readonly SupportPathIssue[];
  readonly cityCode: IndianCityEnvelopeId;
  readonly codeRegime: CodeRegimeId;
  readonly plotAreaM2?: number;
  readonly occupancyType: OccupancyClassId;
  readonly hasBasement: boolean;
  readonly totalHeightM: number;
  readonly outriggerLevels: readonly number[];
  readonly wallTransferAboveBase: boolean;
  readonly totalAppliedDeadLoadKn: number;
  readonly frameAxes?: OrthogonalFrameAxes;
}

export function normalizeDesignCode(raw?: string): DesignCodeId {
  const s = (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.includes('ACI') || s.includes('318')) return 'ACI_318';
  if (s.includes('EURO') || s.includes('EC2')) return 'EUROCODE_2';
  if (s.includes('1893')) return 'IS_456_1893';
  return 'IS_456_2000';
}

export function normalizeSeismicZone(raw?: string): SeismicZone {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'II' || s === '2' || s === 'ZONE_II') return 'II';
  if (s === 'IV' || s === '4' || s === 'ZONE_IV') return 'IV';
  if (s === 'V' || s === '5' || s === 'ZONE_V') return 'V';
  return 'III';
}

export function normalizeSoilType(raw?: string): SoilType {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'I' || s === '1' || s === 'ROCK' || s === 'HARD') return 'I';
  if (s === 'III' || s === '3' || s === 'SOFT') return 'III';
  return 'II';
}

export function normalizeConcreteGrade(raw?: string): ConcreteGrade {
  const s = (raw ?? '').toUpperCase().trim();
  if (
    s === 'M20' ||
    s === 'M25' ||
    s === 'M30' ||
    s === 'M35' ||
    s === 'M40' ||
    s === 'M45' ||
    s === 'M50' ||
    s === 'M55' ||
    s === 'M60'
  ) {
    return s;
  }
  return 'M30';
}

export function normalizeSteelGrade(raw?: string): SteelGrade {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'FE415') return 'Fe415';
  if (s === 'FE550') return 'Fe550';
  return 'Fe500';
}

const CONCRETE_FCK: Record<ConcreteGrade, number> = {
  M20: 20,
  M25: 25,
  M30: 30,
  M35: 35,
  M40: 40,
  M45: 45,
  M50: 50,
  M55: 55,
  M60: 60,
};
const STEEL_FY: Record<SteelGrade, number> = { Fe415: 415, Fe500: 500, Fe550: 550 };
const SEISMIC_ZONE_Z: Record<SeismicZone, number> = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };

function clampNum(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function polygonBounds(points: readonly Point[]) {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}



function computeTributaryAreas(
  cols: readonly GridColumnPoint[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  plate: Plate,
  totalAreaM2: number,
  active: readonly boolean[],
): number[] {
  const counts = new Float64Array(cols.length);
  const samples = 40;
  const spanX = bounds.maxX - bounds.minX;
  const spanY = bounds.maxY - bounds.minY;
  let activeSamples = 0;
  for (let ix = 0; ix < samples; ix++) {
    const px = bounds.minX + ((ix + 0.5) / samples) * spanX;
    for (let iy = 0; iy < samples; iy++) {
      const py = bounds.minY + ((iy + 0.5) / samples) * spanY;
      if (!plateContains(plate, px, py)) continue;
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < cols.length; c++) {
        if (!active[c]) continue;
        const d = (px - cols[c]!.x) ** 2 + (py - cols[c]!.y) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      counts[best]! += 1;
      activeSamples += 1;
    }
  }
  return Array.from(counts, count => activeSamples ? count * totalAreaM2 / activeSamples : totalAreaM2 / cols.length);
}

type CoreEdge = { p1: [number, number]; p2: [number, number] };

interface CoreBoxCandidate {
  readonly closedEdges?: readonly CoreEdge[];
  readonly coreId: string;
  readonly coreType: 'LIFT_CORE' | 'STAIR_CORE';
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly openingSide: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'NONE';
}

function detectCoreBoxes(floors: readonly Floor[]): CoreBoxCandidate[] {
  const refFloor =
    floors.find(f => f.floorUse === 'RESIDENTIAL' && (f.rooms?.length ?? 0) > 0) ??
    floors.find(f => (f.rooms?.length ?? 0) > 0);
  if (!refFloor) return [];

  const lobbyBoxes = (refFloor.rooms ?? [])
    .filter(r =>
      r.architecturalRole === 'LIFT_LOBBY' ||
      r.type === 'corridor' ||
      /lobby|corridor|vestibule/i.test(r.name ?? ''),
    )
    .map(r => ({
      minX: r.x,
      maxX: r.x + r.width,
      minY: r.y,
      maxY: r.y + r.height,
    }));

  const detectOpeningSide = (bx: { minX: number; maxX: number; minY: number; maxY: number }): CoreBoxCandidate['openingSide'] => {
    const tol = 250;
    for (const lb of lobbyBoxes) {
      const xOverlap = Math.min(bx.maxX, lb.maxX) - Math.max(bx.minX, lb.minX);
      const yOverlap = Math.min(bx.maxY, lb.maxY) - Math.max(bx.minY, lb.minY);
      if (xOverlap >= 600 && Math.abs(bx.minY - lb.maxY) <= tol) return 'NORTH';
      if (xOverlap >= 600 && Math.abs(bx.maxY - lb.minY) <= tol) return 'SOUTH';
      if (yOverlap >= 600 && Math.abs(bx.minX - lb.maxX) <= tol) return 'WEST';
      if (yOverlap >= 600 && Math.abs(bx.maxX - lb.minX) <= tol) return 'EAST';
    }
    return 'SOUTH';
  };

  const candidates: CoreBoxCandidate[] = [];
  let liftIdx = 0;
  let stairIdx = 0;

  for (const r of refFloor.rooms ?? []) {
    const isCirculationOrLobby =
      r.type === 'corridor' ||
      r.architecturalRole === 'LIFT_LOBBY' ||
      r.architecturalRole === 'OPEN_CIRCULATION' ||
      /lobby|corridor|vestibule/i.test(r.name ?? '');
    if (isCirculationOrLobby) continue;

    const isLift =
      r.type === 'lift' ||
      r.architecturalRole === 'LIFT_SHAFT' ||
      /\blift\b|elevator/i.test(r.name ?? '');
    const isStair =
      !isLift &&
      (r.type === 'staircase' ||
        r.architecturalRole === 'STAIR_ENCLOSURE' ||
        r.architecturalRole === 'PROTECTED_STAIR_ENCLOSURE');
    if (!isLift && !isStair) continue;
    const minX = Math.round(r.x);
    const maxX = Math.round(r.x + Math.max(1200, r.width));
    const minY = Math.round(r.y);
    const maxY = Math.round(r.y + Math.max(1200, r.height));
    if (candidates.some(c => Math.hypot((c.minX + c.maxX - minX - maxX) / 2, (c.minY + c.maxY - minY - maxY) / 2) < 900)) {
      continue;
    }
    // Use the architectural wall runs in world coordinates. An axis-aligned
    // box around a rotated shaft would place its corners outside the core.
    const points = r.boundary?.points ?? [];
    const doors = (refFloor.doors ?? []).filter(d => d.connectsRooms.includes(r.id));
    const closedEdges = points.flatMap((p, i): CoreEdge[] => {
      const q = points[(i + 1) % points.length]!;
      const dx = q.x - p.x, dy = q.y - p.y, length = Math.hypot(dx, dy);
      if (length < 900) return [];
      const hasEntry = doors.some(d => {
        const x = d.position.x - p.x, y = d.position.y - p.y;
        const along = (x * dx + y * dy) / length;
        return along >= 0 && along <= length && Math.abs(x * dy - y * dx) / length <= 2;
      });
      return hasEntry ? [] : [{ p1: [p.x, p.y], p2: [q.x, q.y] }];
    });
    candidates.push({
      coreId: isLift ? `LIFT_CORE_${++liftIdx}` : `STAIR_CORE_${++stairIdx}`,
      coreType: isLift ? 'LIFT_CORE' : 'STAIR_CORE',
      ...(doors.length && closedEdges.length < points.length ? { closedEdges } : {}),
      minX,
      maxX,
      minY,
      maxY,
      openingSide: detectOpeningSide({ minX, maxX, minY, maxY }),
    });
  }

  for (const st of refFloor.stairs ?? []) {
    const minX = Math.round(st.x);
    const maxX = Math.round(st.x + Math.max(1200, st.width));
    const minY = Math.round(st.y);
    const maxY = Math.round(st.y + Math.max(1200, st.length));
    if (candidates.some(c => Math.hypot((c.minX + c.maxX - minX - maxX) / 2, (c.minY + c.maxY - minY - maxY) / 2) < 900)) {
      continue;
    }
    candidates.push({
      coreId: `STAIR_CORE_${++stairIdx}`,
      coreType: 'STAIR_CORE',
      minX,
      maxX,
      minY,
      maxY,
      openingSide: detectOpeningSide({ minX, maxX, minY, maxY }),
    });
  }

  return candidates;
}

function buildCoreWallSegments(
  cores: readonly CoreBoxCandidate[],
  plate: Plate,
  shearWallThicknessMm: number,
  shearWallOverrides: Readonly<Record<string, number>>,
  cols: readonly GridColumnPoint[],
  active: readonly boolean[],
  storyIdx: number,
  levelIdx: number,
  floorName: string,
  baseElevationMm: number,
  levelElevationMm: number,
  hMm: number,
  elasticModulusMpa: number,
  concreteDensityKnM3: number,
): FrameShearWallMeta[] {
  const activeIndices = cols.map((_, idx) => idx).filter(idx => active[idx]);
  const out: FrameShearWallMeta[] = [];
  if (activeIndices.length === 0) return out;
  let swCounter = 0;

  const nearestTwoCols = (mx: number, my: number): [string, string] => {
    const ranked = cols
      .map((c, idx) => ({ idx, d: Math.hypot(c.x - mx, c.y - my) })).filter(c => active[c.idx])
      .sort((a, b) => a.d - b.d);
    const a = ranked[0]?.idx ?? activeIndices[0]!;
    const b = ranked[1]?.idx ?? a;
    return [`N_L${levelIdx}_C${a}`, `N_L${levelIdx}_C${b}`];
  };

  for (const core of cores) {
    const sides: Array<{ side: 'NORTH' | 'SOUTH' | 'WEST' | 'EAST'; p1: [number, number]; p2: [number, number] }> = [
      { side: 'NORTH', p1: [core.minX, core.minY], p2: [core.maxX, core.minY] },
      { side: 'SOUTH', p1: [core.minX, core.maxY], p2: [core.maxX, core.maxY] },
      { side: 'WEST', p1: [core.minX, core.minY], p2: [core.minX, core.maxY] },
      { side: 'EAST', p1: [core.maxX, core.minY], p2: [core.maxX, core.maxY] },
    ];
    // For stair enclosures leave 2 opposite circulation/access sides open or C-core (3 walls for lift cores)
    const closedSides = core.closedEdges ?? (core.coreType === 'LIFT_CORE'
      ? sides.filter(s => s.side !== core.openingSide)
      : sides.filter(s => s.side !== core.openingSide).slice(0, 2));

    const coreShape: FrameShearWallMeta['coreShape'] =
      closedSides.length >= 4 ? 'BOX_CORE' : closedSides.length === 3 ? 'C_CORE' : 'L_CORE';

    for (const seg of closedSides) {
      let sp1: [number, number] = [seg.p1[0], seg.p1[1]];
      let sp2: [number, number] = [seg.p2[0], seg.p2[1]];
      const rawLengthMm = Math.hypot(sp2[0] - sp1[0], sp2[1] - sp1[1]);
      if (rawLengthMm < 900) continue;

      const predTag = `SW${swCounter + 1}`;
      const thicknessMm = clampNum(
        shearWallOverrides[`${predTag}_L${levelIdx}`] ?? shearWallOverrides[predTag] ?? shearWallThicknessMm,
        shearWallThicknessMm,
        200,
        450,
      );
      if (core.coreType === 'LIFT_CORE') {
        const cxCore = (core.minX + core.maxX) / 2;
        const cyCore = (core.minY + core.maxY) / 2;
        const mxSeg = (sp1[0] + sp2[0]) / 2;
        const mySeg = (sp1[1] + sp2[1]) / 2;
        const nxUnit = -(sp2[1] - sp1[1]) / rawLengthMm;
        const nyUnit = (sp2[0] - sp1[0]) / rawLengthMm;
        const outSign = (mxSeg - cxCore) * nxUnit + (mySeg - cyCore) * nyUnit >= 0 ? 1 : -1;
        const shift = outSign * (thicknessMm / 2);
        const candP1: [number, number] = [Math.round(sp1[0] + nxUnit * shift), Math.round(sp1[1] + nyUnit * shift)];
        const candP2: [number, number] = [Math.round(sp2[0] + nxUnit * shift), Math.round(sp2[1] + nyUnit * shift)];
        if (supportsBeam(plate, { x: candP1[0], y: candP1[1] }, { x: candP2[0], y: candP2[1] })) {
          sp1 = candP1;
          sp2 = candP2;
        }
      }
      if (!supportsBeam(plate, { x: sp1[0], y: sp1[1] }, { x: sp2[0], y: sp2[1] })) continue;
      swCounter++;
      const tag = `SW${swCounter}`;
      const id = `${tag}_L${levelIdx}`;
      const lengthMm = Math.hypot(sp2[0] - sp1[0], sp2[1] - sp1[1]);
      const dx = Math.abs(sp2[0] - sp1[0]);
      const dy = Math.abs(sp2[1] - sp1[1]);
      const cosA = dx / lengthMm;
      const sinA = dy / lengthMm;

      // In-plane lateral stiffness K = 1 / (h^3/(3*E*Iw) + 1.2*h/(G*Av)) in N/mm -> kN/mm
      const Iw = (thicknessMm * Math.pow(lengthMm, 3)) / 12;
      const Av = thicknessMm * lengthMm;
      const G = elasticModulusMpa / (2 * 1.2);
      const flexDispPerN = Math.pow(hMm, 3) / (3 * elasticModulusMpa * Math.max(1, Iw));
      const shearDispPerN = (1.2 * hMm) / (G * Math.max(1, Av));
      const kInPlaneKnMm = (1 / Math.max(1e-9, flexDispPerN + shearDispPerN)) / 1000;
      const kOutOfPlaneKnMm = kInPlaneKnMm * Math.pow(thicknessMm / lengthMm, 2);

      const stiffnessXKnMm = cosA * cosA * kInPlaneKnMm + sinA * sinA * kOutOfPlaneKnMm;
      const stiffnessYKnMm = sinA * sinA * kInPlaneKnMm + cosA * cosA * kOutOfPlaneKnMm;
      const selfWeightKn = (lengthMm / 1000) * (thicknessMm / 1000) * (hMm / 1000) * concreteDensityKnM3;

      out.push({
        id,
        tag,
        coreId: core.coreId,
        coreType: core.coreType,
        coreShape,
        openingSide: core.openingSide,
        floorIndex: storyIdx,
        floorName,
        levelElevationMm,
        baseElevationMm,
        heightMm: hMm,
        lengthMm: Math.round(lengthMm),
        thicknessMm: Math.round(thicknessMm),
        startMm: sp1,
        endMm: sp2,
        supportNodeIds: nearestTwoCols((sp1[0] + sp2[0]) / 2, (sp1[1] + sp2[1]) / 2),
        stiffnessXKnMm,
        stiffnessYKnMm,
        selfWeightKn,
      });
    }
  }

  return out;
}

function computeIs1893SaOverG(periodSec: number, soilType: SoilType): number {
  if (periodSec <= 0.10) return 1 + 15 * periodSec;
  if (soilType === 'I') {
    if (periodSec <= 0.40) return 2.5;
    if (periodSec <= 4.0) return 1.0 / periodSec;
    return 0.25;
  }
  if (soilType === 'III') {
    if (periodSec <= 0.67) return 2.5;
    if (periodSec <= 4.0) return 1.67 / periodSec;
    return 0.42;
  }
  if (periodSec <= 0.55) return 2.5;
  if (periodSec <= 4.0) return 1.36 / periodSec;
  return 0.34;
}

// For an exterior reflex vertex measure its two adjoining returns projected
// onto the plan axes. Interior shaft holes do not constitute perimeter returns.
function reEntrantCorners(plate: Plate, bounds: {minX: number; maxX: number; minY: number; maxY: number}) {
  const result: {x: number; y: number; ratioX: number; ratioY: number}[] = [];
  for (const [outer] of plate) {
    if (!outer) continue;
    const n = outer.length - 1;
    for (let i = 0; i < n; i++) {
      const [x, y] = outer[i]!;
      const [ax, ay] = outer[(i + n - 1) % n]!;
      const [bx, by] = outer[(i + 1) % n]!;
      if ((x-ax)*(by-y) - (y-ay)*(bx-x) >= -1) continue;
      result.push({ x, y,
        ratioX: Math.max(Math.abs(ax-x), Math.abs(bx-x)) / (bounds.maxX-bounds.minX),
        ratioY: Math.max(Math.abs(ay-y), Math.abs(by-y)) / (bounds.maxY-bounds.minY) });
    }
  }
  return result;
}

/**
 * Derive a complete, connected 3D RCC moment-resisting frame (`FrameModel`)
 * plus lift-core shear walls, densities, wind/seismic loading and engineering metadata.
 */
export function buildingToFrame(
  building: Building,
  options: BuildingToFrameOptions = {},
): DerivedBuildingFrame {
  const metaPrefs = building.metadata?.structuralPreferences;
  const archetypeId: BuildingArchetypeId = options.archetypeId ?? building.metadata?.archetypeId ?? 'residential_apartment';
  const archetypeSpec = getBuildingArchetype(archetypeId);
  const staircaseStyleId: StaircaseStyleId =
    options.staircaseStyleId ?? building.metadata?.staircaseStyleId ?? archetypeSpec.defaultStaircaseStyle;
  const columnType: ColumnSectionType =
    options.columnType ??
    metaPrefs?.columnType ??
    (building.floors.length >= 30 ? 'composite_src' : archetypeSpec.defaultColumnType ?? 'rectangular_rcc');
  const framingSystem: FramingSystemId =
    options.framingSystem ?? metaPrefs?.framingSystem ?? archetypeSpec.recommendedFraming ?? 'smrf';
  const foundationPreference: 'auto' | FoundationSystemType =
    options.foundationPreference ?? metaPrefs?.foundationPreference ?? 'auto';
  const footingProfile: FootingProfilePreference =
    options.footingProfile ?? metaPrefs?.footingProfile ?? 'stepped';
  const waterTableDepthM = clampNum(options.waterTableDepthM ?? metaPrefs?.waterTableDepthM, 6.0, 0.5, 30.0);

  const designCode = normalizeDesignCode(options.designCode);
  const seismicZone = normalizeSeismicZone(options.seismicZone ?? metaPrefs?.seismicZone);
  const cityCode: IndianCityEnvelopeId = options.cityCode ?? inferCityFromZoneOrPref(undefined, seismicZone);
  const codeRegime: CodeRegimeId = options.codeRegime ?? 'STATE_BYELAW_NBC_2016';
  const occupancyType: OccupancyClassId =
    options.occupancyType ??
    (archetypeId.includes('commercial') || archetypeId.includes('office')
      ? 'business'
      : archetypeId.includes('retail') || archetypeId.includes('mall')
        ? 'mercantile'
        : archetypeId.includes('mixed')
          ? 'mixed_use'
          : 'residential');
  const soilType = normalizeSoilType(options.soilType ?? metaPrefs?.soilType);
  const isCoastalCity = cityCode === 'mumbai' || cityCode === 'chennai';
  const storyCountHint = building.floors.length || 1;
  const estHeightHintM = building.floors.reduce((s, f) => s + ((f.floorHeight && f.floorHeight > 500 ? f.floorHeight : 3200) / 1000), 0);
  const heightScaledGrade: ConcreteGrade =
    storyCountHint >= 30 || estHeightHintM >= 95
      ? 'M60'
      : storyCountHint >= 22 || estHeightHintM >= 68
        ? 'M50'
        : storyCountHint >= 16 || estHeightHintM > 50
          ? 'M40'
          : storyCountHint >= 6
            ? (isCoastalCity ? 'M35' : 'M30')
            : (isCoastalCity ? 'M30' : normalizeConcreteGrade(archetypeSpec.defaultConcreteGrade));
  const defaultGradeForFraming = framingSystem === 'pt_long_span'
    ? (storyCountHint >= 16 ? 'M40' : 'M35')
    : heightScaledGrade;
  const concreteGrade = normalizeConcreteGrade(options.concreteGrade ?? metaPrefs?.concreteGrade ?? defaultGradeForFraming);
  const steelGrade = normalizeSteelGrade(options.steelGrade ?? metaPrefs?.steelGrade ?? archetypeSpec.defaultSteelGrade);

  const concreteDensityKnM3 = clampNum(options.concreteDensityKnM3, 25.0, 18.0, 28.0);
  const steelDensityKgM3 = clampNum(options.steelDensityKgM3, 7850, 7600, 8050);
  const masonryDensityKnM3 = clampNum(options.masonryDensityKnM3, 20.0, 8.0, 22.0);
  const baseSlabByFraming = framingSystem === 'flat_slab_drop' ? 200 : framingSystem === 'pt_long_span' ? 180 : 150;
  const slabThicknessInputMm = clampNum(options.slabThicknessMm, baseSlabByFraming, 120, 320);
  const defaultWallThick = storyCountHint >= 30 ? 450 : storyCountHint >= 22 ? 350 : storyCountHint >= 16 ? 300 : 230;
  const shearWallThicknessMm = clampNum(options.shearWallThicknessMm, defaultWallThick, 200, 700);
  const shearWallDemandFactor = clampNum(options.shearWallDemandFactor, 1, 1, 5);
  const clearCoverBeamMm = clampNum(options.clearCoverBeamMm, isCoastalCity ? 35 : 30, 20, 60);
  const clearCoverColumnMm = clampNum(options.clearCoverColumnMm, isCoastalCity ? 45 : 40, 25, 75);
  const clearCoverFootingMm = clampNum(options.clearCoverFootingMm, 50, 40, 100);
  const liveLoadKnM2 = clampNum(options.liveLoadKnM2, archetypeSpec.liveLoadKnM2 ?? 2.0, 1.5, 10.0);
  const floorFinishKnM2 = clampNum(options.floorFinishKnM2, 1.5, 0.5, 2.5);
  const basicWindSpeedMs = clampNum(options.basicWindSpeedMs ?? metaPrefs?.basicWindSpeedMs, 39, 33, 55);
  const sbcKnM2 = clampNum(options.sbcKnM2 ?? metaPrefs?.sbcKnM2, 200, 80, 600);
  const currency: 'INR' | 'USD' = options.currency === 'USD' ? 'USD' : 'INR';
  const concreteRatePerM3 = clampNum(options.concreteRatePerM3 ?? undefined, currency === 'USD' ? 85 : 6500, 50, 25000);
  const steelRatePerMt = clampNum(options.steelRatePerMt ?? undefined, currency === 'USD' ? 900 : 68000, 400, 200000);
  const shutteringRatePerM2 = clampNum(options.shutteringRatePerM2 ?? undefined, currency === 'USD' ? 14 : 480, 5, 5000);
  const costScheduleInput: InstalledCostRateInput = {
    currency,
    ...(Object.prototype.hasOwnProperty.call(options, 'concreteRatePerM3') ? { concreteRatePerM3: options.concreteRatePerM3 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'steelRatePerMt') ? { steelRatePerMt: options.steelRatePerMt } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'shutteringRatePerM2') ? { shutteringRatePerM2: options.shutteringRatePerM2 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'concretePlacementLabourPerM3') ? { concretePlacementLabourPerM3: options.concretePlacementLabourPerM3 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'rebarFixingLabourPerMt') ? { rebarFixingLabourPerMt: options.rebarFixingLabourPerMt } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'shutteringLabourPerM2') ? { shutteringLabourPerM2: options.shutteringLabourPerM2 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'excavationLabourPerM3') ? { excavationLabourPerM3: options.excavationLabourPerM3 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'pccMaterialPerM3') ? { pccMaterialPerM3: options.pccMaterialPerM3 } : {}),
    ...(Object.prototype.hasOwnProperty.call(options, 'pccPlacementLabourPerM3') ? { pccPlacementLabourPerM3: options.pccPlacementLabourPerM3 } : {}),
    ...(options.rateLocality ? { rateLocality: options.rateLocality } : {}),
    ...(options.rateEffectiveDate ? { rateEffectiveDate: options.rateEffectiveDate } : {}),
    ...(options.rateSource ? { rateSource: options.rateSource } : {}),
    ...(options.strictNoCostFallback ? { strictNoFallback: true } : {}),
  };
  const costSchedule = resolveInstalledCostSchedule(costScheduleInput);

  const fckMpa = CONCRETE_FCK[concreteGrade];
  const fyMpa = STEEL_FY[steelGrade];
  const elasticModulusMpa = Math.round(5000 * Math.sqrt(fckMpa));
  const upsized = options.upsizedMembers ?? {};
  const shearWallOverrides = options.shearWallThicknessOverrideMm ?? {};

  const sortedFloors: readonly Floor[] = building.floors.length > 0
    ? [...building.floors].sort((a, b) => a.level - b.level)
    : [{
      id: 'synth-floor-0',
      buildingId: building.id,
      level: 0,
      name: 'Ground Floor',
      floorHeight: 3000,
      boundary: building.site?.plotBoundary ?? {
        points: [
          { x: 0, y: 0 },
          { x: building.site?.plotWidth ?? 14000, y: 0 },
          { x: building.site?.plotWidth ?? 14000, y: building.site?.plotDepth ?? 16000 },
          { x: 0, y: building.site?.plotDepth ?? 16000 },
        ],
      },
      rooms: [],
      walls: [],
      doors: [],
      windows: [],
      stairs: [],
      columns: [],
    }];

  const firstBoundary = sortedFloors[0]?.boundary?.points?.length
    ? sortedFloors[0].boundary.points
    : (building.site?.plotBoundary?.points?.length
      ? building.site.plotBoundary.points
      : [{ x: 0, y: 0 }, { x: 14000, y: 0 }, { x: 14000, y: 16000 }, { x: 0, y: 16000 }]);

  const boundsMm = polygonBounds(firstBoundary);
  const levelCount = sortedFloors.length + 1; // base + stories
  const { cols: rawCols, plates, topStorey, activeColumns, axes: frameAxes } = occupiedColumnGrid(sortedFloors, firstBoundary);
  const hasExplicitInputCols = sortedFloors.some(f => (f.columns?.length ?? 0) > 0);
  const isConvergedExplicitOrtho = isConvergedOrthogonalExplicitFrame(sortedFloors, frameAxes);
  // Analyse an explicitly coordinated trial as drawn. Applying the automatic
  // height profile here used to relocate supports after the parking check.
  // Other systems and section-optimisation runs are separate design trials.
  const suppliedStilt = building.metadata?.tags?.includes('PROVISIONAL_EXISTING_PROFILE') &&
    !!building.metadata.areaAssessment?.parking?.coordination &&
    sortedFloors[0]?.floorUse === 'STILT_PARKING';
  const coordinated = suppliedStilt && isConvergedExplicitOrtho &&
    columnType === 'rectangular_rcc' && framingSystem === 'smrf' && !Object.keys(upsized).length;
  const roofUnframedReasonByFloorIdx = reconcileRoofCoreFraming(
    rawCols,
    sortedFloors,
    plates,
    activeColumns,
    frameAxes,
    topStorey,
  );

  // Face-pinned column growth guard: shift stacks outward (away from lifts/stairs/ducts/OTS)
  // if height-scaled or optimizer-upsized dimensions cross a keep-out perimeter.
  const cols = rawCols.map(c => ({ ...c }));
  const keepOutZones = buildFloorKeepOutZones(sortedFloors).filter(z => z.category !== 'CORRIDOR_CLEAR');
  const stackMaxFit = new Map<number, { maxW: number; maxD: number }>();
  if (keepOutZones.length > 0) {
    const snap50 = (v: number) => Math.round(v / 50) * 50;
    const baseHeightW = sortedFloors.length >= 26 ? 700 : sortedFloors.length >= 16 ? 500 : sortedFloors.length >= 6 ? 400 : sortedFloors.length >= 4 ? 350 : 300;
    const baseHeightD = sortedFloors.length >= 26 ? 1050 : sortedFloors.length >= 16 ? 800 : sortedFloors.length >= 6 ? 650 : sortedFloors.length >= 4 ? 600 : 450;
    const fitsAtAllActivePlates = (idx: number, x: number, y: number) => {
      for (let s = 0; s < plates.length; s++) {
        if (activeColumns[s]?.[idx] && !supportsColumn(plates[s]!.frame, { x, y })) return false;
      }
      return true;
    };
    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      let reqW = coordinated ? col.widthMm : Math.max(col.widthMm, baseHeightW);
      let reqD = coordinated ? col.depthMm : Math.max(col.depthMm, baseHeightD);
      for (let s = 0; s < sortedFloors.length; s++) {
        if (!activeColumns[s]?.[c]) continue;
        const fl = sortedFloors[s]!;
        if (fl.columnWidthMm) reqW = Math.max(reqW, fl.columnWidthMm);
        if (fl.columnDepthMm) reqD = Math.max(reqD, fl.columnDepthMm);
        const ov = upsized[`C${c + 1}_L${s + 1}`];
        if (ov) {
          reqW = Math.max(reqW, ov.widthMm);
          reqD = Math.max(reqD, ov.depthMm);
        }
      }
      const curOri = col.orientationDeg ?? 0;
      const intrudesAt = (x: number, y: number, w: number, d: number, ori: number) =>
        keepOutZones.some(z => columnIntrudesZone({ ...col, x, y, widthMm: w, depthMm: d, orientationDeg: ori }, z));
      if (!intrudesAt(col.x, col.y, reqW, reqD, curOri)) continue;
      if (coordinated) {
        throw Object.assign(new Error('Coordinated support C' + (c + 1) + ' requires a new keep-out check.'),
          { code: 'STILT_COORDINATION_FAILED' });
      }

      const hitZones = keepOutZones.filter(z => columnIntrudesZone({ ...col, widthMm: reqW, depthMm: reqD, orientationDeg: curOri }, z));
      let solved = false;
      const candPoints: Array<{ x: number; y: number; dist: number }> = [{ x: col.x, y: col.y, dist: 0 }];
      const toLocalU = (px: number, py: number) => px * frameAxes.basisU.x + py * frameAxes.basisU.y;
      const toLocalV = (px: number, py: number) => px * frameAxes.basisV.x + py * frameAxes.basisV.y;
      const matchesGridForCol = (px: number, py: number) => {
        if (!frameAxes.isOrthogonalPlot) return true;
        const pu = toLocalU(px, py);
        const pv = toLocalV(px, py);
        return cols.some((other, j) => {
          if (j === c) return false;
          const ou = toLocalU(other.x, other.y);
          const ov = toLocalV(other.x, other.y);
          return Math.abs(ou - pu) <= frameAxes.toleranceMm || Math.abs(ov - pv) <= frameAxes.toleranceMm;
        });
      };
      for (const hz of hitZones) {
        for (const pad of [50, 150, 300, 500, 750, 1000]) {
          const rx = Math.max(reqW, reqD) / 2 + pad;
          const pts = [
            { x: snap50(hz.outerMinX - rx), y: col.y },
            { x: snap50(hz.outerMaxX + rx), y: col.y },
            { x: col.x, y: snap50(hz.outerMinY - rx) },
            { x: col.x, y: snap50(hz.outerMaxY + rx) },
            { x: snap50(hz.outerMinX - rx), y: snap50(hz.outerMinY - rx) },
            { x: snap50(hz.outerMaxX + rx), y: snap50(hz.outerMinY - rx) },
            { x: snap50(hz.outerMinX - rx), y: snap50(hz.outerMaxY + rx) },
            { x: snap50(hz.outerMaxX + rx), y: snap50(hz.outerMaxY + rx) },
          ];
          for (const p of pts) candPoints.push({ ...p, dist: Math.hypot(p.x - col.x, p.y - col.y) });
        }
      }
      for (let r = 100; r <= 1200; r += 100) {
        for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]] as const) {
          candPoints.push({
            x: dx === 0 ? col.x : snap50(col.x + dx),
            y: dy === 0 ? col.y : snap50(col.y + dy),
            dist: Math.hypot(dx, dy),
          });
        }
      }
      candPoints.sort((a, b) => a.dist - b.dist);
      const validPoints = candPoints.filter(p =>
        fitsAtAllActivePlates(c, p.x, p.y) &&
        matchesGridForCol(p.x, p.y) &&
        !cols.some((other, j) => j !== c && Math.hypot(other.x - p.x, other.y - p.y) < 800),
      );
      const altOri = Math.abs(curOri - 90) <= 12 ? 0 : (curOri <= 12 || curOri >= 168 ? 90 : curOri);
      const tryOris = altOri !== curOri ? [curOri, altOri] : [curOri];
      for (const p of validPoints) {
        for (const ori of tryOris) {
          if (!intrudesAt(p.x, p.y, reqW, reqD, ori)) {
            cols[c] = { ...col, x: p.x, y: p.y, orientationDeg: ori };
            solved = true;
            break;
          }
        }
        if (solved) break;
      }
      if (!solved) {
        for (const scale of [0.9, 0.8, 0.7, 0.6, 0.5]) {
          const tw = Math.max(250, Math.floor((reqW * scale) / 50) * 50);
          const td = Math.max(250, Math.floor((reqD * scale) / 50) * 50);
          for (const p of validPoints) {
            for (const ori of tryOris) {
              if (!intrudesAt(p.x, p.y, tw, td, ori)) {
                cols[c] = { ...col, x: p.x, y: p.y, orientationDeg: ori };
                stackMaxFit.set(c, { maxW: tw, maxD: td });
                solved = true;
                break;
              }
            }
            if (solved) break;
          }
          if (solved) break;
        }
      }
    }
  }
  const coreBoxes = detectCoreBoxes(sortedFloors);

  const fixedRestraints = [true, true, true, true, true, true] as const;
  const freeRestraints = [false, false, false, false, false, false] as const;

  const nodes: FrameNode[] = [];
  const nodeId = (levelIdx: number, colIdx: number) => `N_L${levelIdx}_C${colIdx}`;

  // Level elevations
  const elevationsMm: number[] = [0];
  let cumZ = 0;
  for (const floor of sortedFloors) {
    cumZ += floor.floorHeight && floor.floorHeight > 500 ? floor.floorHeight : 3000;
    elevationsMm.push(cumZ);
  }

  for (let l = 0; l < levelCount; l++) {
    const zMm = elevationsMm[l]!;
    for (let c = 0; c < cols.length; c++) {
      if (l > topStorey[c]!) continue;
      const connectedBelow = l > 0 && Boolean(activeColumns[l - 1]?.[c]);
      const connectedAbove = l < sortedFloors.length && Boolean(activeColumns[l]?.[c]);
      if (!connectedBelow && !connectedAbove) continue;
      nodes.push({
        id: nodeId(l, c),
        positionMm: [cols[c]!.x, cols[c]!.y, zMm],
        restraints: l === 0 ? fixedRestraints : freeRestraints,
      });
    }
  }

  const elements: FrameElement[] = [];
  const columnMetas: FrameColumnMeta[] = [];
  const beamMetas: FrameBeamMeta[] = [];
  const slabMetas: FrameSlabPanelMeta[] = [];
  const shearWalls: FrameShearWallMeta[] = [];
  const prevColDimsByGrid = new Map<number, { widthMm: number; depthMm: number }>();

  // Nodal load accumulators per level/col
  const dlLoads = new Map<string, [number, number, number, number, number, number]>();
  const llLoads = new Map<string, [number, number, number, number, number, number]>();
  for (const n of nodes) {
    dlLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
    llLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
  }
  const addLoad = (map: Map<string, [number, number, number, number, number, number]>, id: string, comp: readonly number[]) => {
    const arr = map.get(id)!;
    for (let i = 0; i < 6; i++) arr[i]! += comp[i]!;
  };

  const levelMetasDraft: Array<{
    storyIndex: number;
    storyName: string;
    levelElevationMm: number;
    floorHeightMm: number;
    floorUse?: Floor['floorUse'];
    isUnframedLevel?: boolean;
    isBareRoofDatum?: boolean;
    unframedReason?: string;
    nodeIds: string[];
    seismicWeightKn: number;
    floorAreaM2: number;
    slabThicknessMm: number;
    nodeWeightsKn: number[];
    colStiffnessesX: number[];
    colStiffnessesY: number[];
    swStiffnessXKnMm: number;
    swStiffnessYKnMm: number;
  }> = [];

  // Beam pair generation and level geometry
  const hasBasement = options.hasBasement ?? sortedFloors.some(f => f.floorUse === 'BASEMENT');
  const totalHeightEstM = (elevationsMm[elevationsMm.length - 1] ?? 0) / 1000;
  const outriggerLevels: number[] =
    sortedFloors.length > 25
      ? [Math.round(sortedFloors.length * 0.5), Math.round(sortedFloors.length * 0.8)]
      : [];

  const beamPairSets = sortedFloors.map((floor, i) => {
    const beamPlate =
      i === 0 && floor.floorUse === 'STILT_PARKING' && plates[1]
        ? [...plates[0]!.frame, ...plates[1]!.frame]
        : plates[i]!.frame;
    return deriveConnectedBeamPairs(cols, floor, beamPlate, activeColumns[i]!, frameAxes, hasExplicitInputCols, isConvergedExplicitOrtho);
  });
  let totalElements = 0;
  const masonryRatio = masonryDensityKnM3 / 20.0;

  for (let s = 0; s < sortedFloors.length; s++) {
    const floor = sortedFloors[s]!;
    const l = s + 1;
    const zMm = elevationsMm[l]!;
    const baseZMm = elevationsMm[l - 1]!;
    const hMm = zMm - baseZMm;
    const hM = hMm / 1000;
    const isRoof = (floor.floorUse === 'ROOF' || s === sortedFloors.length - 1) && sortedFloors.length > 1;

    const plate = plates[s]!;
    const floorAreaM2 = plateMeasure(plate.slab).areaM2;
    const tribAreas = computeTributaryAreas(cols, boundsMm, plate.slab, floorAreaM2, activeColumns[s]!);
    const slabThicknessMm = options.slabThicknessMm !== undefined ? slabThicknessInputMm : (floor.slabThicknessMm ?? slabThicknessInputMm);
    const slabSelfKnM2 = (slabThicknessMm / 1000) * concreteDensityKnM3;
    const partitionAllowanceKnM2 = isRoof ? 0 : 0.75 * masonryRatio;
    const dlIntensityKpa = slabSelfKnM2 + floorFinishKnM2 + partitionAllowanceKnM2;
    const llIntensityKpa = isRoof ? Math.min(liveLoadKnM2, 1.5) : liveLoadKnM2;

    const floorNodeIds: string[] = [];
    const nodeWeightsKn: number[] = Array(cols.length).fill(0);
    const colStiffnessesX: number[] = [];
    const colStiffnessesY: number[] = [];
    const avgTrib = tribAreas.reduce((a, b) => a + b, 0) / Math.max(1, tribAreas.length);

    for (let c = 0; c < cols.length; c++) {
      if (!activeColumns[s]![c]) continue;
      const col = cols[c]!;
      const colId = `C${c + 1}_L${l}`;
      const sourceColumn = coordinated ? floor.columns.find(c => c.id === colId) : undefined;
      const baseWidth = sourceColumn?.width ?? floor.columnWidthMm ?? col.widthMm;
      const baseDepth = sourceColumn?.depth ?? floor.columnDepthMm ?? col.depthMm;
      const tribC = tribAreas[c]!;
      const columnGroupId: 'CG1' | 'CG2' | 'CG3' | 'CG4' | 'CG5' =
        sortedFloors.length >= 10
          ? tribC < avgTrib * 0.65
            ? 'CG1'
            : tribC < avgTrib * 0.90
              ? 'CG2'
              : tribC <= avgTrib * 1.15
                ? 'CG3'
                : tribC <= avgTrib * 1.40
                  ? 'CG4'
                  : 'CG5'
          : tribC < avgTrib * 0.78
            ? 'CG1'
            : tribC <= avgTrib * 1.15
              ? 'CG2'
              : 'CG3';
      const isInteriorHeavy = columnGroupId === 'CG3' || columnGroupId === 'CG4' || columnGroupId === 'CG5';
      const isCornerCol =
        (Math.abs(col.x - boundsMm.minX) < 600 || Math.abs(col.x - boundsMm.maxX) < 600) &&
        (Math.abs(col.y - boundsMm.minY) < 600 || Math.abs(col.y - boundsMm.maxY) < 600);
      const flushFace: 'N' | 'S' | 'E' | 'W' | 'CENTER' =
        Math.abs(col.x - boundsMm.minX) < 600
          ? 'W'
          : Math.abs(col.x - boundsMm.maxX) < 600
            ? 'E'
            : Math.abs(col.y - boundsMm.minY) < 600
              ? 'S'
              : Math.abs(col.y - boundsMm.maxY) < 600
                ? 'N'
                : 'CENTER';

      // Downward story tapering every 2-3 floors (never exceeding <= 100 mm step per story)
      const bandSpan = Math.max(2, Math.ceil(sortedFloors.length / 4));
      const taperTier = sortedFloors.length >= 4 ? Math.min(4, Math.floor(s / bandSpan)) : 0;
      const baseStartW = sortedFloors.length >= 26
        ? (isInteriorHeavy ? Math.max(700, baseWidth) : Math.max(600, baseWidth))
        : sortedFloors.length >= 16
          ? (isInteriorHeavy ? Math.max(500, baseWidth) : Math.max(450, baseWidth))
          : sortedFloors.length >= 6
            ? (columnGroupId !== 'CG1' ? Math.max(400, baseWidth) : Math.max(350, baseWidth))
            : sortedFloors.length >= 4
              ? Math.max(350, baseWidth)
              : Math.max(300, baseWidth);
      const baseStartD = sortedFloors.length >= 26
        ? (isInteriorHeavy ? Math.max(1050, baseDepth) : Math.max(900, baseDepth))
        : sortedFloors.length >= 16
          ? (isInteriorHeavy ? Math.max(800, baseDepth) : Math.max(700, baseDepth))
          : sortedFloors.length >= 6
            ? (isInteriorHeavy ? Math.max(650, baseDepth) : columnGroupId === 'CG2' ? Math.max(600, baseDepth) : Math.max(550, baseDepth))
            : sortedFloors.length >= 4
              ? (isInteriorHeavy ? Math.max(600, baseDepth) : Math.max(550, baseDepth))
              : (isInteriorHeavy ? Math.max(400, baseDepth) : Math.max(350, baseDepth));

      const defaultW = coordinated || floor.columnWidthMm
        ? baseWidth
        : Math.max(300, baseStartW - taperTier * 50);
      const defaultD = coordinated || floor.columnDepthMm
        ? baseDepth
        : Math.max(sortedFloors.length >= 4 ? 450 : 350, baseStartD - taperTier * 50);

      const override = upsized[colId];
      const fitClamp = stackMaxFit.get(c);
      let rawWidthMm = override ? override.widthMm : defaultW;
      let rawDepthMm = override ? override.depthMm : defaultD;
      if (fitClamp) {
        rawWidthMm = Math.min(rawWidthMm, fitClamp.maxW);
        rawDepthMm = Math.min(rawDepthMm, fitClamp.maxD);
      }
      const prevDims = prevColDimsByGrid.get(c);
      if (prevDims && !override && !floor.columnWidthMm) {
        // Clamp taper step <= 100 mm and never grow going upward
        rawWidthMm = Math.min(prevDims.widthMm, Math.max(prevDims.widthMm - 100, rawWidthMm));
        rawDepthMm = Math.min(prevDims.depthMm, Math.max(prevDims.depthMm - 100, rawDepthMm));
      }
      const flushVariant = isCornerCol ? 'l_flush_rc' : 't_flush_rc';
      const isPebPortal = framingSystem === 'peb_portal_frame';
      const pebColProps = isPebPortal
        ? computePebTaperedISectionProperties(
            Math.max(220, Math.round(rawWidthMm * 0.75)),
            Math.max(320, Math.round(rawDepthMm * 0.75)),
            Math.max(480, Math.round(rawDepthMm * 1.15)),
            0.5,
            14,
            10,
            200_000,
          )
        : null;
      const colSecProps = computeColumnSectionProperties(columnType, rawWidthMm, rawDepthMm, fckMpa, flushVariant);
      const widthMm = pebColProps ? pebColProps.widthMm : colSecProps.effectiveWidthMm;
      const depthMm = pebColProps ? pebColProps.depthMm : colSecProps.effectiveDepthMm;
      const stepFromBelowMm = prevDims
        ? Math.max(0, Math.max(prevDims.widthMm - widthMm, prevDims.depthMm - depthMm))
        : 0;
      prevColDimsByGrid.set(c, { widthMm, depthMm });
      const offsetTerminationMode: 'CRANK_1_IN_6' | 'L_HOOK_AND_DOWEL' | 'STRAIGHT' =
        stepFromBelowMm <= 0 ? 'STRAIGHT' : stepFromBelowMm <= 75 ? 'CRANK_1_IN_6' : 'L_HOOK_AND_DOWEL';
      const crankSlopeOk = stepFromBelowMm <= 100;
      const colEMpa = pebColProps ? pebColProps.steelEMpa : Math.round(colSecProps.ecEffectiveMpa);
      const colIx = pebColProps ? pebColProps.ixxMm4 : colSecProps.ixxMm4;
      const colIy = pebColProps ? pebColProps.iyyMm4 : colSecProps.iyyMm4;

      const startNodeId = nodeId(l - 1, c);
      const endNodeId = nodeId(l, c);
      const baseNodeId = nodeId(0, c);
      floorNodeIds.push(endNodeId);

      const orientationDeg = col.orientationDeg ?? 0;
      const oriRad = (orientationDeg * Math.PI) / 180;
      const oriC2 = Math.cos(oriRad) ** 2;
      const oriS2 = Math.sin(oriRad) ** 2;
      const effIxAlongX = colIy * oriC2 + colIx * oriS2;
      const effIyAlongY = colIx * oriC2 + colIy * oriS2;

      // Lateral column stiffness 12EI / h^3 in kN/mm along X and Y respecting true column orientationDeg
      colStiffnessesX.push(((12 * colEMpa * effIxAlongX) / Math.pow(hMm, 3)) / 1000);
      colStiffnessesY.push(((12 * colEMpa * effIyAlongY) / Math.pow(hMm, 3)) / 1000);

      elements.push({
        id: colId,
        start: startNodeId,
        end: endNodeId,
        widthMm,
        depthMm,
        localAxisAngleDeg: orientationDeg,
        elasticModulusMpa: colEMpa,
        poissonRatio: pebColProps ? pebColProps.sectionGeometry.poissonRatio : 0.2,
        memberRole: 'COLUMN',
        sectionType: pebColProps ? 'peb_tapered_i' : columnType,
        sectionGeometry: pebColProps ? pebColProps.sectionGeometry : colSecProps.sectionGeometry,
        areaOverrideMm2: pebColProps ? pebColProps.agMm2 : (colSecProps.transformedAreaMm2 ?? colSecProps.agMm2),
        ixxOverrideMm4: colIx,
        iyyOverrideMm4: colIy,
        jOverrideMm4: pebColProps ? pebColProps.jMm4 : colSecProps.jMm4,
      });
      totalElements++;

      columnMetas.push({
        id: colId,
        tag: `C${c + 1}`,
        columnType,
        floorIndex: s,
        floorName: floor.name || `Level ${l}`,
        levelElevationMm: zMm,
        lengthMm: hMm,
        widthMm,
        depthMm,
        xMm: col.x,
        yMm: col.y,
        startNodeId,
        endNodeId,
        baseNodeId,
        columnGridIndex: c,
        tributaryAreaM2: tribAreas[c]!,
        orientationDeg,
        columnGroupId,
        flushFace: col.flushFace ?? flushFace,
        stepFromBelowMm,
        offsetTerminationMode,
        crankSlopeOk,
      });

      const trib = tribAreas[c]!;
      const colSelfWeightKn = pebColProps
        ? (hM / 1e6) * pebColProps.agMm2 * ((steelDensityKgM3 * 9.80665) / 1000)
        : hM / 1e6 * ((colSecProps.agMm2 - colSecProps.steelCoreAreaMm2) * concreteDensityKnM3
          + colSecProps.steelCoreAreaMm2 * steelDensityKgM3 * 9.80665 / 1000);
      const dlKn = trib * dlIntensityKpa + colSelfWeightKn;
      const llKn = trib * llIntensityKpa;
      addLoad(dlLoads, endNodeId, [0, 0, -dlKn * 1000, 0, 0, 0]);
      addLoad(llLoads, endNodeId, [0, 0, -llKn * 1000, 0, 0, 0]);

      const seismicFactor = isRoof ? 0 : (llIntensityKpa > 3.0 ? 0.50 : 0.25);
      nodeWeightsKn[c] = dlKn + seismicFactor * llKn;
    }

    // Lift-core & stair-core shear walls for this story + Distributed Perimeter Walls (> 50 m IS 16700)
    const storyShearWalls = buildCoreWallSegments(
      coreBoxes,
      plates[s]!.frame,
      shearWallThicknessMm,
      shearWallOverrides,
      cols,
      activeColumns[s]!,
      s,
      l,
      floor.name || `Level ${l}`,
      baseZMm,
      zMm,
      hMm,
      elasticModulusMpa,
      concreteDensityKnM3,
    );

    if (totalHeightEstM > 50.0 && storyShearWalls.length > 0) {
      // IS 16700:2023 Cl. 5.1 / lateral share >= 25% outside core via symmetrical perimeter wall piers
      const edgePairs = beamPairSets[s]!.filter(([c1, c2]) => {
        const p1 = cols[c1]!;
        const p2 = cols[c2]!;
        const span = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (span < 1600 || span > 6500) return false;
        const onMinX = Math.abs(p1.x - boundsMm.minX) < 550 && Math.abs(p2.x - boundsMm.minX) < 550;
        const onMaxX = Math.abs(p1.x - boundsMm.maxX) < 550 && Math.abs(p2.x - boundsMm.maxX) < 550;
        const onMinY = Math.abs(p1.y - boundsMm.minY) < 550 && Math.abs(p2.y - p1.y) < 350 && Math.abs(p2.y - boundsMm.minY) < 550;
        const onMaxY = Math.abs(p1.y - boundsMm.maxY) < 550 && Math.abs(p2.y - p1.y) < 350 && Math.abs(p2.y - boundsMm.maxY) < 550;
        return onMinX || onMaxX || onMinY || onMaxY;
      });
      const yOrientedEdge = edgePairs.filter(([c1, c2]) => Math.abs(cols[c1]!.x - cols[c2]!.x) < 550);
      const xOrientedEdge = edgePairs.filter(([c1, c2]) => Math.abs(cols[c1]!.y - cols[c2]!.y) < 550);
      const chosenExt = [...yOrientedEdge.slice(0, 2), ...xOrientedEdge.slice(0, 2)];
      chosenExt.forEach(([c1, c2], idxExt) => {
        const p1 = cols[c1]!;
        const p2 = cols[c2]!;
        const lengthMm = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const twExt = Math.max(250, shearWallThicknessMm);
        const Iw = (twExt * Math.pow(lengthMm, 3)) / 12;
        const Av = twExt * lengthMm;
        const G = elasticModulusMpa / (2 * 1.2);
        const flexD = Math.pow(hMm, 3) / (3 * elasticModulusMpa * Math.max(1, Iw));
        const shearD = (1.2 * hMm) / (G * Math.max(1, Av));
        const kInPlane = (1 / Math.max(1e-9, flexD + shearD)) / 1000;
        const kOut = kInPlane * Math.pow(twExt / lengthMm, 2);
        const cosA = Math.abs(p2.x - p1.x) / lengthMm;
        const sinA = Math.abs(p2.y - p1.y) / lengthMm;
        const isOutrigger = outriggerLevels.includes(l);
        storyShearWalls.push({
          id: `PW${idxExt + 1}_L${l}`,
          tag: `PW${idxExt + 1}`,
          coreId: 'PERIMETER_WALL_SYS',
          coreType: isOutrigger ? 'OUTRIGGER_BELT' : 'PERIMETER_WALL',
          coreShape: 'L_CORE',
          openingSide: 'NONE',
          floorIndex: s,
          floorName: floor.name || `Level ${l}`,
          levelElevationMm: zMm,
          baseElevationMm: baseZMm,
          heightMm: hMm,
          lengthMm: Math.round(lengthMm),
          thicknessMm: Math.round(twExt),
          startMm: [p1.x, p1.y],
          endMm: [p2.x, p2.y],
          supportNodeIds: [nodeId(l, c1), nodeId(l, c2)],
          stiffnessXKnMm: cosA * cosA * kInPlane + sinA * sinA * kOut,
          stiffnessYKnMm: sinA * sinA * kInPlane + cosA * cosA * kOut,
          selfWeightKn: (lengthMm / 1000) * (twExt / 1000) * (hMm / 1000) * concreteDensityKnM3,
        });
      });
    }

    let swStiffnessXKnMm = 0;
    let swStiffnessYKnMm = 0;
    for (const sw of storyShearWalls) {
      shearWalls.push(sw);
      swStiffnessXKnMm += sw.stiffnessXKnMm;
      swStiffnessYKnMm += sw.stiffnessYKnMm;
      const wHalfN = (sw.selfWeightKn * 1000) / 2;
      addLoad(dlLoads, sw.supportNodeIds[0], [0, 0, -wHalfN, 0, 0, 0]);
      addLoad(dlLoads, sw.supportNodeIds[1], [0, 0, -wHalfN, 0, 0, 0]);
      const cA = Number(sw.supportNodeIds[0].split('_C')[1] ?? 0);
      const cB = Number(sw.supportNodeIds[1].split('_C')[1] ?? 0);
      if (nodeWeightsKn[cA] !== undefined) nodeWeightsKn[cA]! += sw.selfWeightKn / 2;
      if (nodeWeightsKn[cB] !== undefined) nodeWeightsKn[cB]! += sw.selfWeightKn / 2;
    }

    const pairs = beamPairSets[s]!;
    for (let b = 0; b < pairs.length; b++) {
      if (totalElements >= 9500) break;
      const [c1, c2] = pairs[b]!;
      const p1 = cols[c1]!;
      const p2 = cols[c2]!;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const spanMm = Math.hypot(dx, dy);
      const spanM = spanMm / 1000;
      const beamId = `B${b + 1}_L${l}`;
      const isPtBandBeam = framingSystem === 'pt_long_span';
      const isOuterEdgeBeam =
        (Math.abs(p1.x - boundsMm.minX) < 500 && Math.abs(p2.x - boundsMm.minX) < 500) ||
        (Math.abs(p1.x - boundsMm.maxX) < 500 && Math.abs(p2.x - boundsMm.maxX) < 500) ||
        (Math.abs(p1.y - boundsMm.minY) < 500 && Math.abs(p2.y - boundsMm.minY) < 500) ||
        (Math.abs(p1.y - boundsMm.maxY) < 500 && Math.abs(p2.y - boundsMm.maxY) < 500);
      const isSecondaryPlinthTie =
        !coordinated && s === 0 && !isPtBandBeam && framingSystem !== 'peb_portal_frame' && !isOuterEdgeBeam && spanMm <= 3400 && sortedFloors.length <= 4;
      const isOutriggerLevel = outriggerLevels.includes(l);
      const isNearStair = (floor.stairs ?? []).some(st => {
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        return mx >= st.x - 900 && mx <= st.x + st.width + 900 && my >= st.y - 900 && my <= st.y + st.length + 900;
      });
      const isNearLiftCore = coreBoxes.some(cb => {
        if (cb.coreType !== 'LIFT_CORE') return false;
        const mx = (p1.x + p2.x) / 2;
        const my = (p1.y + p2.y) / 2;
        return mx >= cb.minX - 600 && mx <= cb.maxX + 600 && my >= cb.minY - 600 && my <= cb.maxY + 600;
      });
      const override = upsized[beamId];
      const sourceBeam = coordinated ? floor.beams?.find(m => m.id === beamId) : undefined;
      const widthMm = override
        ? override.widthMm
        : sourceBeam?.widthMm ?? floor.beamWidthMm ?? (isPtBandBeam ? (spanMm >= 5500 ? 450 : 350) : isSecondaryPlinthTie ? 150 : isOutriggerLevel ? 400 : sortedFloors.length >= 16 ? 350 : sortedFloors.length >= 4 && spanMm >= 4800 ? 300 : 230);
      const depthMm = override
        ? override.depthMm
        : sourceBeam?.depthMm ?? floor.beamDepthMm ?? (isPtBandBeam
          ? Math.max(280, Math.min(450, Math.round((spanMm / 20) / 25) * 25))
          : isSecondaryPlinthTie
            ? 300
            : isOutriggerLevel
              ? 850
              : sortedFloors.length >= 4
                ? (spanMm >= 7500 ? 650 : spanMm >= 4800 ? 550 : 500)
                : (spanMm >= 7500 ? 550 : spanMm >= 4500 ? 450 : 400));
      const beamRole: FrameBeamMeta['beamRole'] = isPtBandBeam
        ? 'PT_BAND'
        : isSecondaryPlinthTie && widthMm <= 180
          ? 'SECONDARY_PARTITION_PLINTH'
          : isNearStair && !isOuterEdgeBeam
            ? 'STAIRCASE_Z_BEAM'
            : isNearLiftCore && !isOuterEdgeBeam
              ? 'COUPLING_BEAM'
              : s === 0 && !isOuterEdgeBeam
                ? 'PLINTH_STRAP'
                : isOuterEdgeBeam
                  ? 'SPANDREL_EDGE'
                  : 'PRIMARY_FRAME';

      const startN = nodeId(l, c1);
      const endN = nodeId(l, c2);

      const isPebPortalBeam = framingSystem === 'peb_portal_frame';
      const pebRafterProps = isPebPortalBeam
        ? computePebTaperedISectionProperties(
            Math.max(180, widthMm),
            Math.max(300, Math.round(depthMm * 0.75)),
            Math.max(480, Math.round(depthMm * 1.25)),
            0.5,
            12,
            8,
            200_000,
          )
        : null;

      elements.push({
        id: beamId,
        start: startN,
        end: endN,
        widthMm: pebRafterProps ? pebRafterProps.widthMm : widthMm,
        depthMm: pebRafterProps ? pebRafterProps.depthMm : depthMm,
        elasticModulusMpa: pebRafterProps ? pebRafterProps.steelEMpa : elasticModulusMpa,
        poissonRatio: pebRafterProps ? pebRafterProps.sectionGeometry.poissonRatio : 0.2,
        memberRole: 'BEAM',
        ...(pebRafterProps
          ? {
              sectionType: 'peb_tapered_i',
              sectionGeometry: pebRafterProps.sectionGeometry,
              areaOverrideMm2: pebRafterProps.agMm2,
              ixxOverrideMm4: pebRafterProps.ixxMm4,
              iyyOverrideMm4: pebRafterProps.iyyMm4,
              jOverrideMm4: pebRafterProps.jMm4,
            }
          : {}),
      });
      totalElements++;

      const beamSelfKnPerM = pebRafterProps
        ? (pebRafterProps.agMm2 / 1e6) * ((steelDensityKgM3 * 9.80665) / 1000)
        : (widthMm / 1000) * (depthMm / 1000) * concreteDensityKnM3;
      const baseMasonryKnPerM = isPebPortalBeam
        ? 0.8
        : floor.floorUse === 'STILT_PARKING' ? 0.6 : isRoof ? 1.2 : 3.5;
      const wallMasonryKnPerM = baseMasonryKnPerM * masonryRatio;
      const tribStripWidthM = Math.min(2.2, Math.max(0.9, spanM * 0.34));
      const slabDlOnBeamKnPerM = dlIntensityKpa * tribStripWidthM * 0.5;
      const serviceDlKnPerM = beamSelfKnPerM + wallMasonryKnPerM + slabDlOnBeamKnPerM;
      const serviceLlKnPerM = llIntensityKpa * tribStripWidthM * 0.5;
      const factoredUdlKnPerM = 1.5 * (serviceDlKnPerM + serviceLlKnPerM);

      const totalBeamDlN = (beamSelfKnPerM + wallMasonryKnPerM) * spanM * 1000;
      const ux = dx / spanMm;
      const uy = dy / spanMm;
      const femDlNmm = ((beamSelfKnPerM + wallMasonryKnPerM) * spanM * spanMm * 1000) / 12;
      const femLlNmm = (serviceLlKnPerM * spanM * spanMm * 1000) / 12;

      addLoad(dlLoads, startN, [0, 0, -totalBeamDlN / 2, -uy * femDlNmm, ux * femDlNmm, 0]);
      addLoad(dlLoads, endN, [0, 0, -totalBeamDlN / 2, uy * femDlNmm, -ux * femDlNmm, 0]);
      addLoad(llLoads, startN, [0, 0, 0, -uy * femLlNmm, ux * femLlNmm, 0]);
      addLoad(llLoads, endN, [0, 0, 0, uy * femLlNmm, -ux * femLlNmm, 0]);

      const beamWeightKn = (beamSelfKnPerM + wallMasonryKnPerM) * spanM;
      nodeWeightsKn[c1]! += beamWeightKn / 2;
      nodeWeightsKn[c2]! += beamWeightKn / 2;

      beamMetas.push({
        id: beamId,
        tag: `B${b + 1}`,
        floorIndex: s,
        floorName: floor.name || `Level ${l}`,
        levelElevationMm: zMm,
        lengthMm: spanMm,
        widthMm,
        depthMm,
        startMm: [p1.x, p1.y],
        endMm: [p2.x, p2.y],
        startNodeId: startN,
        endNodeId: endN,
        factoredUdlKnPerM,
        serviceDlKnPerM,
        serviceLlKnPerM,
        beamRole,
      });
    }

    // Synthesize explicit Slab Panels (bounded by structural column X/Y grid lines + secondary-beam sub-bays when short span > 5.8m)
    const edges = plate.slab.flatMap(poly => poly[0] ?? []);
    const slabAxes = (coords: number[], axis: 0 | 1) => {
      if (edges.length === 0) return [];
      const lo = Math.min(...edges.map(p => p[axis]));
      const hi = Math.max(...edges.map(p => p[axis]));
      if (!(hi > lo)) return [lo, hi];
      return [lo, ...consolidateStructuralAxes(coords, 1200).filter(v => v > lo && v < hi), hi];
    };
    const bayXAxes = slabAxes(cols.map(c => c.x), 0);
    const bayYAxes = slabAxes(cols.map(c => c.y), 1);
    const nxBays = Math.max(0, bayXAxes.length - 1);
    const nyBays = Math.max(0, bayYAxes.length - 1);
    const bayGrid = Array.from({ length: nxBays }, (_, ix) =>
      Array.from({ length: nyBays }, (__, iy) => {
        const x1 = bayXAxes[ix]!, x2 = bayXAxes[ix + 1]!;
        const y1 = bayYAxes[iy]!, y2 = bayYAxes[iy + 1]!;
        const footprintMm = clipBay(plate.slab, x1, y1, x2, y2);
        const areaM2 = plateMeasure(footprintMm).areaM2;
        return { x1, x2, y1, y2, footprintMm, areaM2 };
      }),
    );
    let panelIdx = 0;
    const fName = floor.name || `Level ${l}`;
    for (let ix = 0; ix < nxBays; ix++) {
      for (let iy = 0; iy < nyBays; iy++) {
        const cell = bayGrid[ix]![iy]!;
        if (!cell.areaM2) continue;
        const cellW = cell.x2 - cell.x1;
        const cellD = cell.y2 - cell.y1;
        const needsSubdiv = Math.min(cellW, cellD) > 5800;
        const nxSub = needsSubdiv ? Math.max(1, Math.ceil(cellW / 5200)) : 1;
        const nySub = needsSubdiv ? Math.max(1, Math.ceil(cellD / 5200)) : 1;
        for (let sxIdx = 0; sxIdx < nxSub; sxIdx++) {
          for (let syIdx = 0; syIdx < nySub; syIdx++) {
            const x1 = Math.round(cell.x1 + (cellW * sxIdx) / nxSub);
            const x2 = sxIdx + 1 === nxSub ? cell.x2 : Math.round(cell.x1 + (cellW * (sxIdx + 1)) / nxSub);
            const y1 = Math.round(cell.y1 + (cellD * syIdx) / nySub);
            const y2 = syIdx + 1 === nySub ? cell.y2 : Math.round(cell.y1 + (cellD * (syIdx + 1)) / nySub);
            const footprintMm = needsSubdiv ? clipBay(plate.slab, x1, y1, x2, y2) : cell.footprintMm;
            const areaM2 = needsSubdiv ? plateMeasure(footprintMm).areaM2 : cell.areaM2;
            if (!areaM2) continue;
            panelIdx++;
            const fpPts = footprintMm.flatMap(poly => poly[0] ?? []);
            let fpMinX = x1, fpMaxX = x2, fpMinY = y1, fpMaxY = y2;
            if (fpPts.length > 0) {
              fpMinX = Math.max(x1, Math.min(...fpPts.map(p => p[0])));
              fpMaxX = Math.min(x2, Math.max(...fpPts.map(p => p[0])));
              fpMinY = Math.max(y1, Math.min(...fpPts.map(p => p[1])));
              fpMaxY = Math.min(y2, Math.max(...fpPts.map(p => p[1])));
              if (!(fpMaxX > fpMinX)) { fpMinX = x1; fpMaxX = x2; }
              if (!(fpMaxY > fpMinY)) { fpMinY = y1; fpMaxY = y2; }
            }
            const rawW = Math.max(0.5, (fpMaxX - fpMinX) / 1000);
            const rawD = Math.max(0.5, (fpMaxY - fpMinY) / 1000);
            const minSide = Math.min(rawW, rawD);
            const maxSide = Math.max(rawW, rawD);
            const effShortM = areaM2 < 0.65 * rawW * rawD
              ? Math.min(minSide, Math.max(1.2, areaM2 / Math.max(0.5, maxSide)))
              : minSide;
            const lxM = Math.round(effShortM * 100) / 100;
            const lyM = Math.round(Math.max(effShortM, maxSide) * 100) / 100;
            const continuousEdges = {
              left: sxIdx > 0 || (ix > 0 && bayGrid[ix - 1]![iy]!.areaM2 > 0.2),
              right: sxIdx + 1 < nxSub || (ix + 1 < nxBays && bayGrid[ix + 1]![iy]!.areaM2 > 0.2),
              bottom: syIdx > 0 || (iy > 0 && bayGrid[ix]![iy - 1]!.areaM2 > 0.2),
              top: syIdx + 1 < nySub || (iy + 1 < nyBays && bayGrid[ix]![iy + 1]!.areaM2 > 0.2),
            };

            const factoredUdlKnM2 = Math.round(1.5 * (slabSelfKnM2 + floorFinishKnM2 + llIntensityKpa) * 100) / 100;
            const supportingColumnIds = cols
              .map((c, cIdx) => ({ c, cId: `C${cIdx + 1}_L${l}` }))
              .filter((item, idx) => activeColumns[s]![idx] &&
                item.c.x >= fpMinX - 400 && item.c.x <= fpMaxX + 400 &&
                item.c.y >= fpMinY - 400 && item.c.y <= fpMaxY + 400,
              )
              .slice(0, 4)
              .map(item => item.cId);

            slabMetas.push({
              id: `S${panelIdx}_L${l}`,
              tag: `S${panelIdx}`,
              floorIndex: s,
              floorName: fName,
              levelElevationMm: zMm,
              footprintMm,
              xMinMm: fpMinX,
              xMaxMm: fpMaxX,
              yMinMm: fpMinY,
              yMaxMm: fpMaxY,
              lxM,
              lyM,
              thicknessMm: slabThicknessMm,
              areaM2,
              selfWeightKnM2: Math.round(slabSelfKnM2 * 100) / 100,
              floorFinishKnM2,
              liveLoadKnM2: llIntensityKpa,
              factoredUdlKnM2,
              supportingColumnIds,
              continuousEdges,
            });
          }
        }
      }
    }
    const levelSeismicWeightKn = nodeWeightsKn.reduce((sum, w) => sum + w, 0);
    levelMetasDraft.push({
      storyIndex: s,
      storyName: floor.name || `Level ${l}`,
      levelElevationMm: zMm,
      floorHeightMm: hMm,
      floorUse: floor.floorUse,
      isUnframedLevel: floor.isUnframedLevel || roofUnframedReasonByFloorIdx.has(s),
      isBareRoofDatum: floor.floorUse === 'ROOF' && floor.isUnframedLevel === true &&
        Boolean(floor.unframedReason?.trim()) && !floor.rooms.length && !floor.walls.length &&
        !floor.columns.length && !floor.beams?.length && !floor.stairs.length,
      unframedReason: floor.unframedReason ?? roofUnframedReasonByFloorIdx.get(s),
      nodeIds: floorNodeIds,
      seismicWeightKn: levelSeismicWeightKn,
      floorAreaM2,
      slabThicknessMm,
      nodeWeightsKn: nodeWeightsKn.filter((_, i) => activeColumns[s]![i]),
      colStiffnessesX,
      colStiffnessesY,
      swStiffnessXKnMm,
      swStiffnessYKnMm,
    });
  }

  // IS 1893:2016 Seismic Lateral Force Calculation + IS 875 Part 3 Wind Force Calculation
  const totalHeightM = elevationsMm[elevationsMm.length - 1]! / 1000;
  const fundamentalPeriodSec = 0.075 * Math.pow(Math.max(3, totalHeightM), 0.75);
  const saOverG = computeIs1893SaOverG(fundamentalPeriodSec, soilType);
  const zoneFactorZ = SEISMIC_ZONE_Z[seismicZone];
  const importanceFactorI = clampNum(
    options.importanceFactor ?? metaPrefs?.importanceFactor,
    archetypeSpec.defaultImportanceFactor ?? (sortedFloors.length >= 2 ? 1.2 : 1.0),
    1.0,
    1.5,
  );
  const responseReductionR = clampNum(
    options.responseReductionFactor ?? metaPrefs?.responseReductionFactor,
    framingSystem === 'dual_shear_core' ? 5.0 : framingSystem === 'peb_portal_frame' ? 4.0 : 5.0,
    3.0,
    5.0,
  );
  const seismicCoeffAh = Math.max(0.01, (zoneFactorZ / 2) * (importanceFactorI / responseReductionR) * saOverG);
  const seismicWeightKn = levelMetasDraft.reduce((sum, lvl) => sum + lvl.seismicWeightKn, 0);
  const baseShearKn = seismicCoeffAh * seismicWeightKn;

  const wh2Sum = levelMetasDraft.reduce(
    (sum, lvl) => sum + lvl.seismicWeightKn * Math.pow(lvl.levelElevationMm / 1000, 2),
    0,
  );

  const eqxLoads = new Map<string, [number, number, number, number, number, number]>();
  const eqyLoads = new Map<string, [number, number, number, number, number, number]>();
  const wlxLoads = new Map<string, [number, number, number, number, number, number]>();
  const wlyLoads = new Map<string, [number, number, number, number, number, number]>();
  for (const n of nodes) {
    eqxLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
    eqyLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
    wlxLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
    wlyLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
  }

  const planWidthM = Math.max(4, (boundsMm.maxX - boundsMm.minX) / 1000);
  const planDepthM = Math.max(4, (boundsMm.maxY - boundsMm.minY) / 1000);
  let windBaseShearKn = 0;

  const levels: FrameLevelMeta[] = levelMetasDraft.map(lvl => {
    const wh2 = lvl.seismicWeightKn * Math.pow(lvl.levelElevationMm / 1000, 2);
    const qiKn = wh2Sum > 0 ? baseShearKn * (wh2 / wh2Sum) : baseShearKn / levelMetasDraft.length;

    // IS 875 Part 3 wind load on story exposed projected area
    const zM = lvl.levelElevationMm / 1000;
    const hM = lvl.floorHeightMm / 1000;
    const k2 = Math.min(1.18, Math.max(0.94, 0.91 + 0.011 * zM));
    const vz = basicWindSpeedMs * k2;
    const pzKnM2 = (0.6 * vz * vz) / 1000;
    const cf = 1.2;
    const windForceXKn = pzKnM2 * cf * planDepthM * hM;
    const windForceYKn = pzKnM2 * cf * planWidthM * hM;
    windBaseShearKn += Math.max(windForceXKn, windForceYKn);

    // Frame columns carry F * K_frame / (K_frame + K_shear_wall) while lift-core shear walls resist remaining lateral shear
    const frameKx = Math.max(1e-6, lvl.colStiffnessesX.reduce((a, b) => a + b, 0));
    const frameKy = Math.max(1e-6, lvl.colStiffnessesY.reduce((a, b) => a + b, 0));
    const frameShareX = frameKx / (frameKx + lvl.swStiffnessXKnMm);
    const frameShareY = frameKy / (frameKy + lvl.swStiffnessYKnMm);
    const totalLvlW = Math.max(1e-6, lvl.seismicWeightKn);

    lvl.nodeIds.forEach((nId, idx) => {
      const wShare = lvl.nodeWeightsKn[idx]! / totalLvlW;
      const kShareX = (lvl.colStiffnessesX[idx] ?? 0) / frameKx;
      const kShareY = (lvl.colStiffnessesY[idx] ?? 0) / frameKy;
      const shareX = 0.7 * kShareX + 0.3 * wShare;
      const shareY = 0.7 * kShareY + 0.3 * wShare;
      addLoad(eqxLoads, nId, [qiKn * frameShareX * shareX * 1000, 0, 0, 0, 0, 0]);
      addLoad(eqyLoads, nId, [0, qiKn * frameShareY * shareY * 1000, 0, 0, 0, 0]);
      addLoad(wlxLoads, nId, [windForceXKn * frameShareX * shareX * 1000, 0, 0, 0, 0, 0]);
      addLoad(wlyLoads, nId, [0, windForceYKn * frameShareY * shareY * 1000, 0, 0, 0, 0]);
    });

    return {
      storyIndex: lvl.storyIndex,
      storyName: lvl.storyName,
      levelElevationMm: lvl.levelElevationMm,
      floorHeightMm: lvl.floorHeightMm,
      floorUse: lvl.floorUse,
      isUnframedLevel: lvl.isUnframedLevel,
      isBareRoofDatum: lvl.isBareRoofDatum,
      unframedReason: lvl.unframedReason,
      nodeIds: lvl.nodeIds,
      seismicWeightKn: lvl.seismicWeightKn,
      lateralForceKn: qiKn,
      windForceXKn,
      windForceYKn,
      floorAreaM2: lvl.floorAreaM2,
      slabThicknessMm: lvl.slabThicknessMm,
      frameStiffnessXKnMm: frameKx,
      frameStiffnessYKnMm: frameKy,
      shearWallStiffnessXKnMm: lvl.swStiffnessXKnMm,
      shearWallStiffnessYKnMm: lvl.swStiffnessYKnMm,
    };
  });

  const toNodalLoadList = (map: Map<string, [number, number, number, number, number, number]>) =>
    Array.from(map.entries())
      .filter(([, c]) => c.some(v => Math.abs(v) > 1e-6))
      .map(([nodeIdKey, components]) => ({ nodeId: nodeIdKey, components: components as unknown as Vector6 }));

  const combineLoads = (factors: Array<{ map: Map<string, [number, number, number, number, number, number]>; factor: number }>) => {
    const combined = new Map<string, [number, number, number, number, number, number]>();
    for (const n of nodes) combined.set(n.id, [0, 0, 0, 0, 0, 0]);
    for (const { map, factor } of factors) {
      for (const [nId, comp] of map.entries()) {
        addLoad(combined, nId, comp.map(v => v * factor));
      }
    }
    return toNodalLoadList(combined);
  };

  const frame: FrameModel = {
    nodes,
    elements,
    crackedModifiersEnabled: true,
    crackedBeamFactor: 0.35,
    crackedColumnFactor: 0.70,
    crackedWallFactor: 0.70,
    serviceabilityBeamFactor: 0.70,
    serviceabilityColumnFactor: 0.90,
    serviceabilityWallFactor: 0.90,
    serviceabilitySlabFactor: 0.35,
    loadCases: [
      { id: 'DL', nodalLoads: toNodalLoadList(dlLoads) },
      { id: 'LL', nodalLoads: toNodalLoadList(llLoads) },
      { id: 'EQX_UNCRACKED', nodalLoads: toNodalLoadList(eqxLoads) },
      { id: 'EQY_UNCRACKED', nodalLoads: toNodalLoadList(eqyLoads) },
      { id: 'EQX', nodalLoads: toNodalLoadList(eqxLoads) },
      { id: 'EQY', nodalLoads: toNodalLoadList(eqyLoads) },
      { id: 'WLX', nodalLoads: toNodalLoadList(wlxLoads) },
      { id: 'WLY', nodalLoads: toNodalLoadList(wlyLoads) },
      { id: '1.5(DL+LL)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: llLoads, factor: 1.5 }]) },
      { id: '1.2(DL+LL+EQX)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqxLoads, factor: 1.2 }]) },
      { id: '1.2(DL+LL+EQY)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqyLoads, factor: 1.2 }]) },
      // IS 1893 Cl. 6.3.4: reversed seismic sense and 0.9DL ± 1.5EQ (uplift / tension governing).
      { id: '1.2(DL+LL-EQX)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqxLoads, factor: -1.2 }]) },
      { id: '1.2(DL+LL-EQY)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqyLoads, factor: -1.2 }]) },
      { id: '0.9DL+1.5EQX', nodalLoads: combineLoads([{ map: dlLoads, factor: 0.9 }, { map: eqxLoads, factor: 1.5 }]) },
      { id: '0.9DL-1.5EQX', nodalLoads: combineLoads([{ map: dlLoads, factor: 0.9 }, { map: eqxLoads, factor: -1.5 }]) },
      { id: '0.9DL+1.5EQY', nodalLoads: combineLoads([{ map: dlLoads, factor: 0.9 }, { map: eqyLoads, factor: 1.5 }]) },
      { id: '0.9DL-1.5EQY', nodalLoads: combineLoads([{ map: dlLoads, factor: 0.9 }, { map: eqyLoads, factor: -1.5 }]) },
      { id: '1.5(DL+EQX)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: eqxLoads, factor: 1.5 }]) },
      { id: '1.5(DL+EQY)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: eqyLoads, factor: 1.5 }]) },
      { id: '1.5(DL+WLX)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: wlxLoads, factor: 1.5 }]) },
      { id: '1.5(DL+WLY)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: wlyLoads, factor: 1.5 }]) },
    ],
  };

  const baseColumnNodes = cols.map((col, idx) => ({
    columnTag: `C${idx + 1}`,
    baseNodeId: nodeId(0, idx),
    widthMm: sortedFloors.length >= 4 ? Math.max(350, col.widthMm) : Math.max(300, col.widthMm),
    depthMm: sortedFloors.length >= 4 ? Math.max(500, col.depthMm) : Math.max(450, col.depthMm),
    orientationDeg: col.orientationDeg ?? 0,
    xMm: col.x,
    yMm: col.y,
  }));
  const geometryAudit = auditColumnGeometry(
    cols.map(c => {
      const m = columnMetas.find(cm => cm.floorIndex === 0 && Math.hypot(cm.xMm - c.x, cm.yMm - c.y) < 5);
      return {
        x: c.x,
        y: c.y,
        widthMm: m?.widthMm ?? c.widthMm,
        depthMm: m?.depthMm ?? c.depthMm,
        orientationDeg: m?.orientationDeg ?? c.orientationDeg ?? 0,
        flushFace: m?.flushFace ?? c.flushFace,
      };
    }),
    sortedFloors,
  );

  const repResFloor = sortedFloors.find(f => f.floorUse === 'RESIDENTIAL') ?? sortedFloors[0]!;
  const buildingShape = String(
    building.metadata?.generationBrief?.buildingShape ??
    building.metadata?.generationBrief?.buildingMassingShape ??
    repResFloor.buildingShape ??
    'RECTANGULAR',
  );
  const corners = reEntrantCorners(plates[sortedFloors.indexOf(repResFloor)]!.frame, boundsMm);
  const governing = corners.sort((a, b) => Math.min(b.ratioX, b.ratioY) - Math.min(a.ratioX, a.ratioY))[0];
  const reEntrantRatioX = governing?.ratioX ?? 0, reEntrantRatioY = governing?.ratioY ?? 0;

  // Center of Mass & Center of Rigidity (for 3D torsional twist visualization)
  const level0Cols = columnMetas.filter(c => c.floorIndex === 0);
  const level0Sws = shearWalls.filter(w => w.floorIndex === 0);
  const weights = levelMetasDraft[0]!.nodeWeightsKn;
  const mass = weights.reduce((a, b) => a + b, 0);
  const massX = cols.reduce((sum, c, i) => sum + c.x * weights[i]!, 0) / mass;
  const massY = cols.reduce((sum, c, i) => sum + c.y * weights[i]!, 0) / mass;

  let sumKx = 0;
  let sumKy = 0;
  let kxY = 0;
  let kyX = 0;
  for (const c of level0Cols) {
    const kx = levelMetasDraft[0]!.colStiffnessesX[c.columnGridIndex]!;
    const ky = levelMetasDraft[0]!.colStiffnessesY[c.columnGridIndex]!;
    sumKx += kx;
    sumKy += ky;
    kxY += kx * c.yMm;
    kyX += ky * c.xMm;
  }
  for (const w of level0Sws) {
    const wx = (w.startMm[0] + w.endMm[0]) / 2;
    const wy = (w.startMm[1] + w.endMm[1]) / 2;
    sumKx += w.stiffnessXKnMm;
    sumKy += w.stiffnessYKnMm;
    kxY += w.stiffnessXKnMm * wy;
    kyX += w.stiffnessYKnMm * wx;
  }
  const centerOfMassMm: readonly [number, number] = [Math.round(massX), Math.round(massY)];
  const centerOfRigidityMm: readonly [number, number] = [
    Math.round(sumKy > 0 ? kyX / sumKy : massX),
    Math.round(sumKx > 0 ? kxY / sumKx : massY),
  ];

  const totalAppliedDeadLoadKn =
    Math.round(
      Array.from(dlLoads.values()).reduce((sum, comps) => sum + Math.abs(comps[2]), 0) / 10,
    ) / 100;
  const level0WallCount = shearWalls.filter(w => w.floorIndex === 0).length;
  const upperWallCount = shearWalls.filter(w => w.floorIndex > 0).length;
  const wallTransferAboveBase =
    shearWalls.length > 0 &&
    ((level0WallCount === 0 && upperWallCount > 0) ||
      shearWalls.some(w => w.floorIndex > 0 && !shearWalls.some(lw => lw.floorIndex === 0 && lw.tag === w.tag)));

  return {
    frame,
    designCode,
    seismicZone,
    soilType,
    concreteGrade,
    steelGrade,
    columnType,
    framingSystem,
    foundationPreference,
    footingProfile,
    ...(options.settlementProfile ? { settlementProfile: options.settlementProfile } : {}),
    costScheduleInput,
    waterTableDepthM,
    staircaseStyleId,
    archetypeId,
    fckMpa,
    fyMpa,
    elasticModulusMpa,
    concreteDensityKnM3,
    steelDensityKgM3,
    masonryDensityKnM3,
    slabThicknessMm: slabThicknessInputMm,
    shearWallThicknessMm,
    clearCoverBeamMm,
    clearCoverColumnMm,
    clearCoverFootingMm,
    liveLoadKnM2,
    floorFinishKnM2,
    basicWindSpeedMs,
    sbcKnM2,
    concreteRatePerM3,
    steelRatePerMt,
    shutteringRatePerM2,
    concretePlacementLabourPerM3: costSchedule.concretePlacementLabourPerM3,
    rebarFixingLabourPerMt: costSchedule.rebarFixingLabourPerMt,
    shutteringLabourPerM2: costSchedule.shutteringLabourPerM2,
    costRateLocality: costSchedule.locality,
    costRateEffectiveDate: costSchedule.effectiveDate,
    costRateStatus: costSchedule.status,
    costRateProvenance: costSchedule.provenance,
    costMissingInputs: costSchedule.missingInputs,
    currency,
    seismicCoeffAh,
    saOverG,
    baseShearKn,
    windBaseShearKn,
    seismicWeightKn,
    zoneFactorZ,
    importanceFactorI,
    responseReductionR,
    fundamentalPeriodSec,
    buildingShape,
    reEntrantRatioX,
    reEntrantRatioY,
    centerOfMassMm,
    centerOfRigidityMm,
    shearWallDemandFactor,
    baseFootprintMm: plates[0]!.frame,
    boundsMm,
    levels,
    columns: columnMetas,
    beams: beamMetas,
    slabs: slabMetas,
    shearWalls,
    baseColumnNodes,
    geometryAudit,
    ...(suppliedStilt ? { sourceSupportIssues: compareCoordinatedFrame(sortedFloors, columnMetas, beamMetas) } : {}),
    cityCode,
    codeRegime,
    plotAreaM2: options.plotAreaM2,
    occupancyType,
    hasBasement,
    totalHeightM,
    outriggerLevels,
    wallTransferAboveBase,
    totalAppliedDeadLoadKn,
    frameAxes,
  };
}
