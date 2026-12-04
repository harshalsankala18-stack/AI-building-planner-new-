import {
  getBuildingArchetype,
  type Building,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type Floor,
  type FoundationSystemType,
  type FramingSystemId,
  type Point,
  type StaircaseStyleId,
} from '@ai-floor-planner/core';
import { computeColumnSectionProperties } from './column-pm-engine.js';
import type { FrameElement, FrameModel, FrameNode, Vector6 } from './ts-fea-solver.js';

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
  readonly concreteRatePerM3?: number;
  readonly steelRatePerMt?: number;
  readonly shutteringRatePerM2?: number;
  readonly currency?: 'INR' | 'USD';
  readonly upsizedMembers?: Readonly<Record<string, { readonly widthMm: number; readonly depthMm: number }>>;
  readonly shearWallThicknessOverrideMm?: Readonly<Record<string, number>>;
}

export interface FrameSlabPanelMeta {
  readonly id: string;
  readonly tag: string;
  readonly floorIndex: number;
  readonly floorName: string;
  readonly levelElevationMm: number;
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
}

export interface FrameShearWallMeta {
  readonly id: string;
  readonly tag: string;
  readonly coreId: string;
  readonly coreType: 'LIFT_CORE' | 'STAIR_CORE';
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
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly levels: readonly FrameLevelMeta[];
  readonly columns: readonly FrameColumnMeta[];
  readonly beams: readonly FrameBeamMeta[];
  readonly slabs: readonly FrameSlabPanelMeta[];
  readonly shearWalls: readonly FrameShearWallMeta[];
  readonly baseColumnNodes: readonly { readonly columnTag: string; readonly baseNodeId: string; readonly widthMm: number; readonly depthMm: number; readonly xMm: number; readonly yMm: number }[];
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

function polygonAreaM2(points: readonly Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i]!;
    const p2 = points[(i + 1) % points.length]!;
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(sum) / 2_000_000;
}

interface GridColumnPoint {
  x: number;
  y: number;
  widthMm: number;
  depthMm: number;
}

function consolidateStructuralAxes(coords: readonly number[], minSpacingMm = 1400): number[] {
  if (coords.length <= 1) return [...coords];
  const sorted = [...coords].sort((a, b) => a - b);
  const out: number[] = [sorted[0]!];
  for (let i = 1; i < sorted.length; i++) {
    const c = sorted[i]!;
    const prev = out[out.length - 1]!;
    if (c - prev >= minSpacingMm) {
      out.push(c);
    } else if (i === sorted.length - 1 && out.length > 1 && c - out[out.length - 2]! >= minSpacingMm) {
      out[out.length - 1] = c;
    }
  }
  return out;
}

function extractColumnGrid(
  floors: readonly Floor[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  maxColsPerLevel: number,
): GridColumnPoint[] {
  const primaryFloor = floors.find(f => f.columns && f.columns.length > 0) ?? floors[0];
  const rawCols: GridColumnPoint[] = [];

  if (primaryFloor?.columns && primaryFloor.columns.length > 0) {
    const structuralOnly = primaryFloor.columns.filter(c => c.isStructural !== false);
    const sourceCols = structuralOnly.length >= 4 ? structuralOnly : primaryFloor.columns;
    for (const col of sourceCols) {
      rawCols.push({
        x: Math.round(col.position.x),
        y: Math.round(col.position.y),
        widthMm: Math.max(230, Math.round(col.width || 300)),
        depthMm: Math.max(300, Math.round(col.depth || 450)),
      });
    }
  }

  // Consolidate X & Y gridlines strictly >= 1400 mm apart without ever poking mid-grid holes
  const rawX = Array.from(new Set(rawCols.map(c => Math.round(c.x / 50) * 50))).sort((a, b) => a - b);
  const rawY = Array.from(new Set(rawCols.map(c => Math.round(c.y / 50) * 50))).sort((a, b) => a - b);
  const snapAxis = (v: number, axes: number[]) =>
    axes.reduce((best, a) => (Math.abs(a - v) < Math.abs(best - v) ? a : best), axes[0] ?? v);

  let clustered: GridColumnPoint[] = [];
  for (const spacingTol of [1400, 1750, 2100, 2500, 3000, 3500]) {
    const xAxes = consolidateStructuralAxes(rawX, spacingTol);
    const yAxes = consolidateStructuralAxes(rawY, spacingTol);
    clustered = [];
    for (const col of rawCols) {
      const sx = xAxes.length > 0 ? snapAxis(col.x, xAxes) : col.x;
      const sy = yAxes.length > 0 ? snapAxis(col.y, yAxes) : col.y;
      const existing = clustered.find(c => Math.hypot(c.x - sx, c.y - sy) < Math.min(1350, spacingTol - 50));
      if (!existing) {
        clustered.push({ ...col, x: sx, y: sy });
      } else {
        existing.widthMm = Math.max(existing.widthMm, col.widthMm);
        existing.depthMm = Math.max(existing.depthMm, col.depthMm);
      }
    }
    if (clustered.length <= maxColsPerLevel) break;
  }

  if (clustered.length >= 4) {
    clustered.sort((a, b) => (Math.abs(a.y - b.y) > 700 ? a.y - b.y : a.x - b.x));
    return clustered.slice(0, maxColsPerLevel);
  }

  // Fallback for older buildings without columns: derive a practical 3.5m - 5.0m rectangular RCC grid
  const spanX = Math.max(4000, bounds.maxX - bounds.minX);
  const spanY = Math.max(4000, bounds.maxY - bounds.minY);
  let baysX = Math.max(2, Math.min(6, Math.round(spanX / 4000)));
  let baysY = Math.max(2, Math.min(6, Math.round(spanY / 4000)));
  while ((baysX + 1) * (baysY + 1) > maxColsPerLevel && (baysX > 2 || baysY > 2)) {
    if (baysX >= baysY && baysX > 2) baysX--;
    else if (baysY > 2) baysY--;
    else break;
  }
  const dx = spanX / baysX;
  const dy = spanY / baysY;
  const generated: GridColumnPoint[] = [];
  for (let iy = 0; iy <= baysY; iy++) {
    for (let ix = 0; ix <= baysX; ix++) {
      generated.push({
        x: Math.round(bounds.minX + ix * dx),
        y: Math.round(bounds.minY + iy * dy),
        widthMm: 300,
        depthMm: 450,
      });
    }
  }
  return generated;
}

function pointInPolygon(px: number, py: number, poly: readonly Point[]): boolean {
  if (poly.length < 3) return true;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]!.x;
    const yi = poly[i]!.y;
    const xj = poly[j]!.x;
    const yj = poly[j]!.y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi || 1e-9) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isVoidRoomForSlab(room: { type?: string; name?: string; id?: string }): boolean {
  if (room.type === 'service_shaft') return true;
  return /\b(ots|shaft|duct|void)\b|open[-_\s]*to[-_\s]*sky|light\s*and\s*air|plumbing\s*duct/i.test(
    `${room.name ?? ''} ${room.id ?? ''}`,
  );
}

function computeTributaryAreas(
  cols: readonly GridColumnPoint[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  fallbackTotalAreaM2: number,
  floors: readonly Floor[] = [],
  boundaryPoly: readonly Point[] = [],
): number[] {
  const counts = new Float64Array(cols.length);
  const samples = 28;
  const spanX = Math.max(1000, bounds.maxX - bounds.minX);
  const spanY = Math.max(1000, bounds.maxY - bounds.minY);
  const repFloor = floors.find(f => (f.rooms?.length ?? 0) >= 4) ?? floors[0];
  const solidRooms = (repFloor?.rooms ?? []).filter(r => !isVoidRoomForSlab(r) && r.width > 0 && r.height > 0);
  const solidRoomAreaM2 = solidRooms.reduce((sum, r) => sum + (r.width * r.height) / 1_000_000, 0);
  const totalAreaM2 = solidRoomAreaM2 > 40 ? solidRoomAreaM2 : fallbackTotalAreaM2;

  let activeSamples = 0;
  for (let ix = 0; ix < samples; ix++) {
    const px = bounds.minX + ((ix + 0.5) / samples) * spanX;
    for (let iy = 0; iy < samples; iy++) {
      const py = bounds.minY + ((iy + 0.5) / samples) * spanY;
      const inSlab = solidRooms.length > 0
        ? solidRooms.some(r => px >= r.x && px <= r.x + r.width && py >= r.y && py <= r.y + r.height)
        : (boundaryPoly.length >= 3 ? pointInPolygon(px, py, boundaryPoly) : true);
      if (!inSlab) continue;
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < cols.length; c++) {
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
  const denom = Math.max(1, activeSamples);
  return Array.from(counts, count => Math.min(42, Math.max(4, (count / denom) * totalAreaM2)));
}

function buildConnectedBeamPairs(
  cols: readonly GridColumnPoint[],
  floor: Floor,
): Array<[number, number]> {
  const pairSet = new Set<string>();
  const pairs: Array<[number, number]> = [];
  const addPair = (a: number, b: number) => {
    if (a === b) return;
    const dx = Math.abs(cols[a]!.x - cols[b]!.x);
    const dy = Math.abs(cols[a]!.y - cols[b]!.y);
    const dist = Math.hypot(dx, dy);
    const isOrtho = dx <= 1250 || dy <= 1250;
    const maxSpan = isOrtho ? 11500 : 8500;
    if (dist < 1350 || dist > maxSpan) return; // Zero short stub beams (< 1.35m)
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}_${hi}`;
    if (!pairSet.has(key)) {
      pairSet.add(key);
      pairs.push([lo, hi]);
    }
  };

  // Map explicit floor beams if available (only along valid grid spans >= 1350mm)
  if (floor.beams && floor.beams.length > 0) {
    const nearestCol = (pt: Point) => {
      let best = -1;
      let bestDist = 1100;
      for (let i = 0; i < cols.length; i++) {
        const d = Math.hypot(cols[i]!.x - pt.x, cols[i]!.y - pt.y);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      return best;
    };
    for (const beam of floor.beams) {
      const a = nearestCol(beam.startPoint);
      const b = nearestCol(beam.endPoint);
      if (a >= 0 && b >= 0 && a !== b) {
        const isOrtho = Math.abs(cols[a]!.x - cols[b]!.x) <= 700 || Math.abs(cols[a]!.y - cols[b]!.y) <= 700;
        if (isOrtho) addPair(a, b);
      }
    }
  }

  // Group into horizontal (Y-bands) and vertical (X-bands) frame lines (1200mm consolidated band tolerance)
  const bandCluster = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const bands: number[] = [];
    for (const v of sorted) {
      if (bands.length === 0 || Math.abs(v - bands[bands.length - 1]!) > 1200) {
        bands.push(v);
      }
    }
    return bands;
  };

  const yBands = bandCluster(cols.map(c => c.y));
  for (const yb of yBands) {
    const row = cols
      .map((c, idx) => ({ c, idx }))
      .filter(item => Math.abs(item.c.y - yb) <= 1200)
      .sort((a, b) => a.c.x - b.c.x);
    for (let i = 0; i < row.length - 1; i++) {
      addPair(row[i]!.idx, row[i + 1]!.idx);
    }
  }

  const xBands = bandCluster(cols.map(c => c.x));
  for (const xb of xBands) {
    const colLine = cols
      .map((c, idx) => ({ c, idx }))
      .filter(item => Math.abs(item.c.x - xb) <= 1200)
      .sort((a, b) => a.c.y - b.c.y);
    for (let i = 0; i < colLine.length - 1; i++) {
      addPair(colLine[i]!.idx, colLine[i + 1]!.idx);
    }
  }

  // Ensure every column node on the floor is connected in a single spanning component
  const parent = cols.map((_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (const [a, b] of pairs) unite(a, b);

  // Connect disconnected components by shortest horizontal bridge
  const allEdges: Array<{ a: number; b: number; dist: number }> = [];
  for (let i = 0; i < cols.length; i++) {
    for (let j = i + 1; j < cols.length; j++) {
      allEdges.push({ a: i, b: j, dist: Math.hypot(cols[i]!.x - cols[j]!.x, cols[i]!.y - cols[j]!.y) });
    }
  }
  allEdges.sort((u, v) => u.dist - v.dist);
  for (const edge of allEdges) {
    if (find(edge.a) !== find(edge.b)) {
      addPair(edge.a, edge.b);
      unite(edge.a, edge.b);
    }
  }

  return pairs;
}

interface CoreBoxCandidate {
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
    candidates.push({
      coreId: isLift ? `LIFT_CORE_${++liftIdx}` : `STAIR_CORE_${++stairIdx}`,
      coreType: isLift ? 'LIFT_CORE' : 'STAIR_CORE',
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
  shearWallThicknessMm: number,
  shearWallOverrides: Readonly<Record<string, number>>,
  cols: readonly GridColumnPoint[],
  storyIdx: number,
  levelIdx: number,
  floorName: string,
  baseElevationMm: number,
  levelElevationMm: number,
  hMm: number,
  elasticModulusMpa: number,
  concreteDensityKnM3: number,
): FrameShearWallMeta[] {
  const out: FrameShearWallMeta[] = [];
  let swCounter = 0;

  const nearestTwoCols = (mx: number, my: number): [string, string] => {
    const ranked = cols
      .map((c, idx) => ({ idx, d: Math.hypot(c.x - mx, c.y - my) }))
      .sort((a, b) => a.d - b.d);
    const a = ranked[0]?.idx ?? 0;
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
    const closedSides = core.coreType === 'LIFT_CORE'
      ? sides.filter(s => s.side !== core.openingSide)
      : sides.filter(s => s.side !== core.openingSide).slice(0, 2);

    const coreShape: FrameShearWallMeta['coreShape'] =
      closedSides.length >= 4 ? 'BOX_CORE' : closedSides.length === 3 ? 'C_CORE' : 'L_CORE';

    for (const seg of closedSides) {
      swCounter++;
      const tag = `SW${swCounter}`;
      const id = `${tag}_L${levelIdx}`;
      const lengthMm = Math.hypot(seg.p2[0] - seg.p1[0], seg.p2[1] - seg.p1[1]);
      if (lengthMm < 900) continue;

      const thicknessMm = clampNum(
        shearWallOverrides[id] ?? shearWallOverrides[tag] ?? shearWallThicknessMm,
        shearWallThicknessMm,
        200,
        450,
      );
      const dx = Math.abs(seg.p2[0] - seg.p1[0]);
      const dy = Math.abs(seg.p2[1] - seg.p1[1]);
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
        startMm: seg.p1,
        endMm: seg.p2,
        supportNodeIds: nearestTwoCols((seg.p1[0] + seg.p2[0]) / 2, (seg.p1[1] + seg.p2[1]) / 2),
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

function computeReEntrantRatios(floor: Floor, boundsMm: { minX: number; maxX: number; minY: number; maxY: number }) {
  const pts = floor.boundary?.points ?? [];
  const totalW = Math.max(1000, boundsMm.maxX - boundsMm.minX);
  const totalD = Math.max(1000, boundsMm.maxY - boundsMm.minY);
  if (pts.length <= 4) {
    return { reEntrantRatioX: 0, reEntrantRatioY: 0 };
  }
  const polyArea = polygonAreaM2(pts);
  const rectArea = (totalW * totalD) / 1_000_000;
  const deficit = Math.max(0, 1 - polyArea / Math.max(1, rectArea));
  // Estimate maximum projection notch from concave vertices / void ratio
  const notchFactor = Math.min(0.45, Math.sqrt(deficit) * 0.62);
  return {
    reEntrantRatioX: Math.round(notchFactor * 1000) / 1000,
    reEntrantRatioY: Math.round(notchFactor * 0.92 * 1000) / 1000,
  };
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
    options.columnType ?? metaPrefs?.columnType ?? archetypeSpec.defaultColumnType ?? 'rectangular_rcc';
  const framingSystem: FramingSystemId =
    options.framingSystem ?? metaPrefs?.framingSystem ?? archetypeSpec.recommendedFraming ?? 'smrf';
  const foundationPreference: 'auto' | FoundationSystemType =
    options.foundationPreference ?? metaPrefs?.foundationPreference ?? 'auto';
  const waterTableDepthM = clampNum(options.waterTableDepthM ?? metaPrefs?.waterTableDepthM, 6.0, 0.5, 30.0);

  const designCode = normalizeDesignCode(options.designCode);
  const seismicZone = normalizeSeismicZone(options.seismicZone ?? metaPrefs?.seismicZone);
  const soilType = normalizeSoilType(options.soilType ?? metaPrefs?.soilType);
  const concreteGrade = normalizeConcreteGrade(options.concreteGrade ?? metaPrefs?.concreteGrade ?? archetypeSpec.defaultConcreteGrade);
  const steelGrade = normalizeSteelGrade(options.steelGrade ?? metaPrefs?.steelGrade ?? archetypeSpec.defaultSteelGrade);

  const concreteDensityKnM3 = clampNum(options.concreteDensityKnM3, 25.0, 18.0, 28.0);
  const steelDensityKgM3 = clampNum(options.steelDensityKgM3, 7850, 7600, 8050);
  const masonryDensityKnM3 = clampNum(options.masonryDensityKnM3, 20.0, 8.0, 22.0);
  const baseSlabByFraming = framingSystem === 'flat_slab_drop' ? 200 : framingSystem === 'pt_long_span' ? 180 : 150;
  const slabThicknessInputMm = clampNum(options.slabThicknessMm, baseSlabByFraming, 120, 320);
  const shearWallThicknessMm = clampNum(options.shearWallThicknessMm, 230, 200, 500);
  const clearCoverBeamMm = clampNum(options.clearCoverBeamMm, 30, 20, 60);
  const clearCoverColumnMm = clampNum(options.clearCoverColumnMm, 40, 25, 75);
  const clearCoverFootingMm = clampNum(options.clearCoverFootingMm, 50, 40, 100);
  const liveLoadKnM2 = clampNum(options.liveLoadKnM2, archetypeSpec.liveLoadKnM2 ?? 2.0, 1.5, 10.0);
  const floorFinishKnM2 = clampNum(options.floorFinishKnM2, 1.5, 0.5, 2.5);
  const basicWindSpeedMs = clampNum(options.basicWindSpeedMs ?? metaPrefs?.basicWindSpeedMs, 39, 33, 55);
  const sbcKnM2 = clampNum(options.sbcKnM2 ?? metaPrefs?.sbcKnM2, 200, 80, 600);
  const currency: 'INR' | 'USD' = options.currency === 'USD' ? 'USD' : 'INR';
  const concreteRatePerM3 = clampNum(options.concreteRatePerM3, currency === 'USD' ? 85 : 6500, 50, 25000);
  const steelRatePerMt = clampNum(options.steelRatePerMt, currency === 'USD' ? 900 : 68000, 400, 200000);
  const shutteringRatePerM2 = clampNum(options.shutteringRatePerM2, currency === 'USD' ? 14 : 480, 5, 5000);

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
  const maxColsPerLevel = Math.max(4, Math.floor(680 / levelCount));
  const cols = extractColumnGrid(sortedFloors, boundsMm, maxColsPerLevel);

  const defaultFloorArea = Math.max(
    40,
    polygonAreaM2(firstBoundary) || ((boundsMm.maxX - boundsMm.minX) * (boundsMm.maxY - boundsMm.minY)) / 1_000_000,
  );
  const tribAreas = computeTributaryAreas(cols, boundsMm, defaultFloorArea, sortedFloors, firstBoundary);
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

  // Build columns, beams & lift-core shear walls per story
  const beamPairSets = sortedFloors.map(floor => buildConnectedBeamPairs(cols, floor));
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
    const isLowerHalf = s < Math.ceil(sortedFloors.length / 2);

    const floorAreaM2 = Math.max(
      40,
      polygonAreaM2(floor.boundary?.points ?? []) || defaultFloorArea,
    );
    const slabThicknessMm = options.slabThicknessMm !== undefined ? slabThicknessInputMm : (floor.slabThicknessMm ?? slabThicknessInputMm);
    const slabSelfKnM2 = (slabThicknessMm / 1000) * concreteDensityKnM3;
    const partitionAllowanceKnM2 = isRoof ? 0 : 0.75 * masonryRatio;
    const dlIntensityKpa = slabSelfKnM2 + floorFinishKnM2 + partitionAllowanceKnM2;
    const llIntensityKpa = isRoof ? Math.min(liveLoadKnM2, 1.5) : liveLoadKnM2;

    const floorNodeIds: string[] = [];
    const nodeWeightsKn: number[] = [];
    const colStiffnessesX: number[] = [];
    const colStiffnessesY: number[] = [];
    const avgTrib = tribAreas.reduce((a, b) => a + b, 0) / Math.max(1, tribAreas.length);

    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      const colId = `C${c + 1}_L${l}`;
      const baseWidth = floor.columnWidthMm ?? col.widthMm;
      const baseDepth = floor.columnDepthMm ?? col.depthMm;
      const isInteriorHeavy = tribAreas[c]! >= avgTrib * 0.95;
      const defaultW = floor.columnWidthMm
        ? baseWidth
        : sortedFloors.length >= 4
          ? (isInteriorHeavy ? Math.max(350, baseWidth) : Math.max(300, baseWidth))
          : Math.max(300, baseWidth);
      const defaultD = floor.columnDepthMm
        ? baseDepth
        : sortedFloors.length >= 4
          ? (isInteriorHeavy ? Math.max(600, baseDepth) : isLowerHalf ? Math.max(550, baseDepth) : Math.max(500, baseDepth))
          : (isInteriorHeavy ? Math.max(400, baseDepth) : Math.max(350, baseDepth));
      const override = upsized[colId];
      const rawWidthMm = override ? override.widthMm : defaultW;
      const rawDepthMm = override ? override.depthMm : defaultD;
      const colSecProps = computeColumnSectionProperties(columnType, rawWidthMm, rawDepthMm, fckMpa);
      const widthMm = colSecProps.effectiveWidthMm;
      const depthMm = colSecProps.effectiveDepthMm;

      const startNodeId = nodeId(l - 1, c);
      const endNodeId = nodeId(l, c);
      const baseNodeId = nodeId(0, c);
      floorNodeIds.push(endNodeId);

      // Lateral column stiffness 12EI / h^3 in kN/mm along X and Y using true section Ixx / Iyy & composite E
      colStiffnessesX.push(((12 * colSecProps.ecEffectiveMpa * colSecProps.ixxMm4) / Math.pow(hMm, 3)) / 1000);
      colStiffnessesY.push(((12 * colSecProps.ecEffectiveMpa * colSecProps.iyyMm4) / Math.pow(hMm, 3)) / 1000);

      elements.push({
        id: colId,
        start: startNodeId,
        end: endNodeId,
        widthMm,
        depthMm,
        elasticModulusMpa: Math.round(colSecProps.ecEffectiveMpa),
        poissonRatio: 0.2,
        sectionType: columnType,
        areaOverrideMm2: colSecProps.agMm2,
        ixxOverrideMm4: colSecProps.ixxMm4,
        iyyOverrideMm4: colSecProps.iyyMm4,
        jOverrideMm4: colSecProps.jMm4,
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
      });

      const trib = tribAreas[c]!;
      const colSelfWeightKn = (colSecProps.agMm2 / 1_000_000) * hM * concreteDensityKnM3;
      const dlKn = trib * dlIntensityKpa + colSelfWeightKn;
      const llKn = trib * llIntensityKpa;
      addLoad(dlLoads, endNodeId, [0, 0, -dlKn * 1000, 0, 0, 0]);
      addLoad(llLoads, endNodeId, [0, 0, -llKn * 1000, 0, 0, 0]);

      const seismicFactor = isRoof ? 0 : (llIntensityKpa > 3.0 ? 0.50 : 0.25);
      nodeWeightsKn.push(dlKn + seismicFactor * llKn);
    }

    // Lift-core & stair-core shear walls for this story
    const storyShearWalls = buildCoreWallSegments(
      coreBoxes,
      shearWallThicknessMm,
      shearWallOverrides,
      cols,
      s,
      l,
      floor.name || `Level ${l}`,
      baseZMm,
      zMm,
      hMm,
      elasticModulusMpa,
      concreteDensityKnM3,
    );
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
      if (totalElements >= 3950) break;
      const [c1, c2] = pairs[b]!;
      const p1 = cols[c1]!;
      const p2 = cols[c2]!;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const spanMm = Math.hypot(dx, dy);
      const spanM = spanMm / 1000;
      const beamId = `B${b + 1}_L${l}`;
      const override = upsized[beamId];
      const widthMm = override
        ? override.widthMm
        : floor.beamWidthMm ?? (sortedFloors.length >= 4 && spanMm >= 4800 ? 300 : 230);
      const depthMm = override
        ? override.depthMm
        : floor.beamDepthMm ?? (sortedFloors.length >= 4
          ? (spanMm >= 7500 ? 650 : spanMm >= 4800 ? 550 : 500)
          : (spanMm >= 7500 ? 550 : spanMm >= 4500 ? 450 : 400));

      const startN = nodeId(l, c1);
      const endN = nodeId(l, c2);

      elements.push({
        id: beamId,
        start: startN,
        end: endN,
        widthMm,
        depthMm,
        elasticModulusMpa,
        poissonRatio: 0.2,
      });
      totalElements++;

      const beamSelfKnPerM = (widthMm / 1000) * (depthMm / 1000) * concreteDensityKnM3;
      const baseMasonryKnPerM = floor.floorUse === 'STILT_PARKING' ? 0.6 : isRoof ? 1.2 : 3.5;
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
      });
    }

    // Synthesize explicit Slab Panels (bounded by structural column X/Y grid lines)
    const bayXAxes = consolidateStructuralAxes(cols.map(c => c.x), 1200);
    const bayYAxes = consolidateStructuralAxes(cols.map(c => c.y), 1200);
    const polyPts = floor.boundary?.points?.length ? floor.boundary.points : firstBoundary;
    let panelIdx = 0;
    const fName = floor.name || `Level ${l}`;
    for (let ix = 0; ix < bayXAxes.length - 1; ix++) {
      const x1 = bayXAxes[ix]!;
      const x2 = bayXAxes[ix + 1]!;
      if (x2 - x1 < 900) continue;
      for (let iy = 0; iy < bayYAxes.length - 1; iy++) {
        const y1 = bayYAxes[iy]!;
        const y2 = bayYAxes[iy + 1]!;
        if (y2 - y1 < 900) continue;
        const midX = (x1 + x2) / 2;
        const midY = (y1 + y2) / 2;
        if (polyPts.length >= 6 && !pointInPolygon(midX, midY, polyPts)) continue;
        panelIdx++;
        const wM = (x2 - x1) / 1000;
        const dM = (y2 - y1) / 1000;
        const lxM = Math.round(Math.min(wM, dM) * 100) / 100;
        const lyM = Math.round(Math.max(wM, dM) * 100) / 100;
        const areaM2 = Math.round(wM * dM * 100) / 100;
        const factoredUdlKnM2 = Math.round(1.5 * (slabSelfKnM2 + floorFinishKnM2 + llIntensityKpa) * 100) / 100;
        const supportingColumnIds = cols
          .map((c, cIdx) => ({ c, cId: `C${cIdx + 1}_L${l}` }))
          .filter(item =>
            item.c.x >= x1 - 400 && item.c.x <= x2 + 400 &&
            item.c.y >= y1 - 400 && item.c.y <= y2 + 400,
          )
          .slice(0, 4)
          .map(item => item.cId);

        slabMetas.push({
          id: `S${panelIdx}_L${l}`,
          tag: `S${panelIdx}`,
          floorIndex: s,
          floorName: fName,
          levelElevationMm: zMm,
          xMinMm: x1,
          xMaxMm: x2,
          yMinMm: y1,
          yMaxMm: y2,
          lxM,
          lyM,
          thicknessMm: slabThicknessMm,
          areaM2,
          selfWeightKnM2: Math.round(slabSelfKnM2 * 100) / 100,
          floorFinishKnM2,
          liveLoadKnM2: llIntensityKpa,
          factoredUdlKnM2,
          supportingColumnIds,
        });
      }
    }
    if (panelIdx === 0) {
      const wM = Math.max(3, (boundsMm.maxX - boundsMm.minX) / 1000);
      const dM = Math.max(3, (boundsMm.maxY - boundsMm.minY) / 1000);
      slabMetas.push({
        id: `S1_L${l}`,
        tag: 'S1',
        floorIndex: s,
        floorName: fName,
        levelElevationMm: zMm,
        xMinMm: boundsMm.minX,
        xMaxMm: boundsMm.maxX,
        yMinMm: boundsMm.minY,
        yMaxMm: boundsMm.maxY,
        lxM: Math.round(Math.min(wM, dM) * 100) / 100,
        lyM: Math.round(Math.max(wM, dM) * 100) / 100,
        thicknessMm: slabThicknessMm,
        areaM2: Math.round(floorAreaM2 * 100) / 100,
        selfWeightKnM2: Math.round(slabSelfKnM2 * 100) / 100,
        floorFinishKnM2,
        liveLoadKnM2: llIntensityKpa,
        factoredUdlKnM2: Math.round(1.5 * (slabSelfKnM2 + floorFinishKnM2 + llIntensityKpa) * 100) / 100,
        supportingColumnIds: cols.slice(0, 4).map((_, cIdx) => `C${cIdx + 1}_L${l}`),
      });
    }

    const levelSeismicWeightKn = nodeWeightsKn.reduce((sum, w) => sum + w, 0);
    levelMetasDraft.push({
      storyIndex: s,
      storyName: floor.name || `Level ${l}`,
      levelElevationMm: zMm,
      floorHeightMm: hMm,
      floorUse: floor.floorUse,
      nodeIds: floorNodeIds,
      seismicWeightKn: levelSeismicWeightKn,
      floorAreaM2,
      slabThicknessMm,
      nodeWeightsKn,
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
    loadCases: [
      { id: 'DL', nodalLoads: toNodalLoadList(dlLoads) },
      { id: 'LL', nodalLoads: toNodalLoadList(llLoads) },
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
    xMm: col.x,
    yMm: col.y,
  }));

  const repResFloor = sortedFloors.find(f => f.floorUse === 'RESIDENTIAL') ?? sortedFloors[0]!;
  const buildingShape = String(
    building.metadata?.generationBrief?.buildingShape ??
    building.metadata?.generationBrief?.buildingMassingShape ??
    repResFloor.buildingShape ??
    'RECTANGULAR',
  );
  const { reEntrantRatioX, reEntrantRatioY } = computeReEntrantRatios(repResFloor, boundsMm);

  // Center of Mass & Center of Rigidity (for 3D torsional twist visualization)
  const level0Cols = columnMetas.filter(c => c.floorIndex === 0);
  const level0Sws = shearWalls.filter(w => w.floorIndex === 0);
  const massX = level0Cols.reduce((s, c) => s + c.xMm * c.tributaryAreaM2, 0) /
    Math.max(1, level0Cols.reduce((s, c) => s + c.tributaryAreaM2, 0));
  const massY = level0Cols.reduce((s, c) => s + c.yMm * c.tributaryAreaM2, 0) /
    Math.max(1, level0Cols.reduce((s, c) => s + c.tributaryAreaM2, 0));

  let sumKx = 0;
  let sumKy = 0;
  let kxY = 0;
  let kyX = 0;
  for (const c of level0Cols) {
    const kx = c.widthMm * Math.pow(c.depthMm, 3);
    const ky = c.depthMm * Math.pow(c.widthMm, 3);
    sumKx += kx;
    sumKy += ky;
    kxY += kx * c.yMm;
    kyX += ky * c.xMm;
  }
  for (const w of level0Sws) {
    const wx = (w.startMm[0] + w.endMm[0]) / 2;
    const wy = (w.startMm[1] + w.endMm[1]) / 2;
    const kScale = 1e6;
    sumKx += w.stiffnessXKnMm * kScale;
    sumKy += w.stiffnessYKnMm * kScale;
    kxY += w.stiffnessXKnMm * kScale * wy;
    kyX += w.stiffnessYKnMm * kScale * wx;
  }
  const centerOfMassMm: readonly [number, number] = [Math.round(massX), Math.round(massY)];
  const centerOfRigidityMm: readonly [number, number] = [
    Math.round(sumKy > 0 ? kyX / sumKy : massX),
    Math.round(sumKx > 0 ? kxY / sumKx : massY),
  ];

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
    boundsMm,
    levels,
    columns: columnMetas,
    beams: beamMetas,
    slabs: slabMetas,
    shearWalls,
    baseColumnNodes,
  };
}
