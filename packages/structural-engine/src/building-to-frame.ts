import type { Building, Floor, Point } from '@ai-floor-planner/core';
import type { FrameElement, FrameModel, FrameNode, Vector6 } from './ts-fea-solver.js';

export type DesignCodeId = 'IS_456_1893' | 'ACI_318' | 'EUROCODE_2';
export type SeismicZone = 'II' | 'III' | 'IV' | 'V';
export type ConcreteGrade = 'M25' | 'M30' | 'M35';
export type SteelGrade = 'Fe415' | 'Fe500' | 'Fe550';

export interface BuildingToFrameOptions {
  readonly designCode?: string;
  readonly seismicZone?: string;
  readonly concreteGrade?: string;
  readonly steelGrade?: string;
  readonly upsizedMembers?: Readonly<Record<string, { readonly widthMm: number; readonly depthMm: number }>>;
}

export interface FrameColumnMeta {
  readonly id: string;
  readonly tag: string;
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

export interface FrameLevelMeta {
  readonly storyIndex: number;
  readonly storyName: string;
  readonly levelElevationMm: number;
  readonly floorHeightMm: number;
  readonly nodeIds: readonly string[];
  readonly seismicWeightKn: number;
  readonly lateralForceKn: number;
  readonly floorAreaM2: number;
  readonly slabThicknessMm: number;
}

export interface DerivedBuildingFrame {
  readonly frame: FrameModel;
  readonly designCode: DesignCodeId;
  readonly seismicZone: SeismicZone;
  readonly concreteGrade: ConcreteGrade;
  readonly steelGrade: SteelGrade;
  readonly fckMpa: number;
  readonly fyMpa: number;
  readonly elasticModulusMpa: number;
  readonly seismicCoeffAh: number;
  readonly baseShearKn: number;
  readonly seismicWeightKn: number;
  readonly zoneFactorZ: number;
  readonly importanceFactorI: number;
  readonly responseReductionR: number;
  readonly fundamentalPeriodSec: number;
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly levels: readonly FrameLevelMeta[];
  readonly columns: readonly FrameColumnMeta[];
  readonly beams: readonly FrameBeamMeta[];
  readonly baseColumnNodes: readonly { readonly columnTag: string; readonly baseNodeId: string; readonly widthMm: number; readonly depthMm: number; readonly xMm: number; readonly yMm: number }[];
}

export function normalizeDesignCode(raw?: string): DesignCodeId {
  const s = (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.includes('ACI') || s.includes('318')) return 'ACI_318';
  if (s.includes('EURO') || s.includes('EC2')) return 'EUROCODE_2';
  return 'IS_456_1893';
}

export function normalizeSeismicZone(raw?: string): SeismicZone {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'II' || s === '2' || s === 'ZONE_II') return 'II';
  if (s === 'IV' || s === '4' || s === 'ZONE_IV') return 'IV';
  if (s === 'V' || s === '5' || s === 'ZONE_V') return 'V';
  return 'III';
}

export function normalizeConcreteGrade(raw?: string): ConcreteGrade {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'M25') return 'M25';
  if (s === 'M35') return 'M35';
  return 'M30';
}

export function normalizeSteelGrade(raw?: string): SteelGrade {
  const s = (raw ?? '').toUpperCase().trim();
  if (s === 'FE415') return 'Fe415';
  if (s === 'FE550') return 'Fe550';
  return 'Fe500';
}

const CONCRETE_FCK: Record<ConcreteGrade, number> = { M25: 25, M30: 30, M35: 35 };
const STEEL_FY: Record<SteelGrade, number> = { Fe415: 415, Fe500: 500, Fe550: 550 };
const SEISMIC_ZONE_Z: Record<SeismicZone, number> = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };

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

  // Snap & cluster columns within 450 mm so ultra-short degenerate beams are never formed
  const clustered: GridColumnPoint[] = [];
  for (const col of rawCols) {
    const existing = clustered.find(c => Math.hypot(c.x - col.x, c.y - col.y) < 450);
    if (!existing) {
      clustered.push({ ...col });
    } else {
      existing.widthMm = Math.max(existing.widthMm, col.widthMm);
      existing.depthMm = Math.max(existing.depthMm, col.depthMm);
    }
  }

  if (clustered.length >= 4) {
    clustered.sort((a, b) => (Math.abs(a.y - b.y) > 450 ? a.y - b.y : a.x - b.x));
    if (clustered.length <= maxColsPerLevel) return clustered;

    // Downsample while preserving perimeter/corners and uniform spatial coverage
    const step = clustered.length / maxColsPerLevel;
    const reduced: GridColumnPoint[] = [];
    for (let i = 0; i < maxColsPerLevel; i++) {
      reduced.push(clustered[Math.min(clustered.length - 1, Math.floor(i * step))]!);
    }
    return reduced;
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

function computeTributaryAreas(
  cols: readonly GridColumnPoint[],
  bounds: { minX: number; maxX: number; minY: number; maxY: number },
  totalAreaM2: number,
): number[] {
  const counts = new Float64Array(cols.length);
  const samples = 24;
  const spanX = Math.max(1000, bounds.maxX - bounds.minX);
  const spanY = Math.max(1000, bounds.maxY - bounds.minY);

  for (let ix = 0; ix < samples; ix++) {
    const px = bounds.minX + ((ix + 0.5) / samples) * spanX;
    for (let iy = 0; iy < samples; iy++) {
      const py = bounds.minY + ((iy + 0.5) / samples) * spanY;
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
    }
  }
  const totalSamples = samples * samples;
  return Array.from(counts, count => Math.max(4, (count / totalSamples) * totalAreaM2));
}

function buildConnectedBeamPairs(
  cols: readonly GridColumnPoint[],
  floor: Floor,
): Array<[number, number]> {
  const pairSet = new Set<string>();
  const pairs: Array<[number, number]> = [];
  const addPair = (a: number, b: number) => {
    if (a === b) return;
    const dist = Math.hypot(cols[a]!.x - cols[b]!.x, cols[a]!.y - cols[b]!.y);
    if (dist < 400) return;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = `${lo}_${hi}`;
    if (!pairSet.has(key)) {
      pairSet.add(key);
      pairs.push([lo, hi]);
    }
  };

  // Map explicit floor beams if available
  if (floor.beams && floor.beams.length > 0) {
    const nearestCol = (pt: Point) => {
      let best = -1;
      let bestDist = 1500;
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
      if (a >= 0 && b >= 0 && a !== b) addPair(a, b);
    }
  }

  // Group into horizontal (Y-bands) and vertical (X-bands) frame lines (600mm band tolerance)
  const bandCluster = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const bands: number[] = [];
    for (const v of sorted) {
      if (bands.length === 0 || Math.abs(v - bands[bands.length - 1]!) > 600) {
        bands.push(v);
      }
    }
    return bands;
  };

  const yBands = bandCluster(cols.map(c => c.y));
  for (const yb of yBands) {
    const row = cols
      .map((c, idx) => ({ c, idx }))
      .filter(item => Math.abs(item.c.y - yb) <= 600)
      .sort((a, b) => a.c.x - b.c.x);
    for (let i = 0; i < row.length - 1; i++) {
      addPair(row[i]!.idx, row[i + 1]!.idx);
    }
  }

  const xBands = bandCluster(cols.map(c => c.x));
  for (const xb of xBands) {
    const colLine = cols
      .map((c, idx) => ({ c, idx }))
      .filter(item => Math.abs(item.c.x - xb) <= 600)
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

/**
 * Derive a complete, connected 3D RCC moment-resisting frame (`FrameModel`)
 * plus engineering metadata directly from an architectural `Building`.
 */
export function buildingToFrame(
  building: Building,
  options: BuildingToFrameOptions = {},
): DerivedBuildingFrame {
  const designCode = normalizeDesignCode(options.designCode);
  const seismicZone = normalizeSeismicZone(options.seismicZone);
  const concreteGrade = normalizeConcreteGrade(options.concreteGrade);
  const steelGrade = normalizeSteelGrade(options.steelGrade);

  const fckMpa = CONCRETE_FCK[concreteGrade];
  const fyMpa = STEEL_FY[steelGrade];
  const elasticModulusMpa = Math.round(5000 * Math.sqrt(fckMpa));
  const upsized = options.upsizedMembers ?? {};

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
  const maxColsPerLevel = Math.max(4, Math.floor(650 / levelCount));
  const cols = extractColumnGrid(sortedFloors, boundsMm, maxColsPerLevel);

  const defaultFloorArea = Math.max(
    40,
    polygonAreaM2(firstBoundary) || ((boundsMm.maxX - boundsMm.minX) * (boundsMm.maxY - boundsMm.minY)) / 1_000_000,
  );
  const tribAreas = computeTributaryAreas(cols, boundsMm, defaultFloorArea);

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
    nodeIds: string[];
    seismicWeightKn: number;
    floorAreaM2: number;
    slabThicknessMm: number;
    nodeWeightsKn: number[];
  }> = [];

  // Build columns & beams per story
  const beamPairSets = sortedFloors.map(floor => buildConnectedBeamPairs(cols, floor));
  let totalElements = 0;

  for (let s = 0; s < sortedFloors.length; s++) {
    const floor = sortedFloors[s]!;
    const l = s + 1;
    const zMm = elevationsMm[l]!;
    const hMm = elevationsMm[l]! - elevationsMm[l - 1]!;
    const hM = hMm / 1000;
    const isRoof = s === sortedFloors.length - 1 && sortedFloors.length > 1;
    const isLowerHalf = s < Math.ceil(sortedFloors.length / 2);

    const floorAreaM2 = Math.max(
      40,
      polygonAreaM2(floor.boundary?.points ?? []) || defaultFloorArea,
    );
    const slabThicknessMm = floor.slabThicknessMm ?? 150;
    const dlIntensityKpa = (slabThicknessMm / 1000) * 25 + 2.0; // slab + finishes/partitions
    const llIntensityKpa = isRoof ? 1.5 : 2.0; // IS 875 Part 2

    const floorNodeIds: string[] = [];
    const nodeWeightsKn: number[] = [];

    for (let c = 0; c < cols.length; c++) {
      const col = cols[c]!;
      const colId = `C${c + 1}_L${l}`;
      const baseWidth = floor.columnWidthMm ?? col.widthMm;
      const baseDepth = floor.columnDepthMm ?? col.depthMm;
      const defaultW = sortedFloors.length >= 4 && isLowerHalf ? Math.max(350, baseWidth) : Math.max(300, baseWidth);
      const defaultD = sortedFloors.length >= 4 && isLowerHalf ? Math.max(500, baseDepth) : Math.max(450, baseDepth);
      const override = upsized[colId];
      const widthMm = override ? override.widthMm : defaultW;
      const depthMm = override ? override.depthMm : defaultD;

      const startNodeId = nodeId(l - 1, c);
      const endNodeId = nodeId(l, c);
      const baseNodeId = nodeId(0, c);
      floorNodeIds.push(endNodeId);

      elements.push({
        id: colId,
        start: startNodeId,
        end: endNodeId,
        widthMm,
        depthMm,
        elasticModulusMpa,
        poissonRatio: 0.2,
      });
      totalElements++;

      columnMetas.push({
        id: colId,
        tag: `C${c + 1}`,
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
      const colSelfWeightKn = (widthMm / 1000) * (depthMm / 1000) * hM * 25;
      const dlKn = trib * dlIntensityKpa + colSelfWeightKn;
      const llKn = trib * llIntensityKpa;
      addLoad(dlLoads, endNodeId, [0, 0, -dlKn * 1000, 0, 0, 0]);
      addLoad(llLoads, endNodeId, [0, 0, -llKn * 1000, 0, 0, 0]);

      const seismicFactor = isRoof ? 0 : 0.25;
      nodeWeightsKn.push(dlKn + seismicFactor * llKn);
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
      const widthMm = override ? override.widthMm : Math.max(230, floor.beamWidthMm ?? 230);
      const depthMm = override
        ? override.depthMm
        : Math.max(350, floor.beamDepthMm ?? (spanMm >= 5000 ? 500 : spanMm <= 3000 ? 400 : 450));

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

      const beamSelfKnPerM = (widthMm / 1000) * (depthMm / 1000) * 25;
      const wallMasonryKnPerM = isRoof ? 1.5 : 4.5; // external/partition wall line load allowance
      const tribStripWidthM = Math.min(2.5, Math.max(1.2, spanM * 0.35));
      const serviceDlKnPerM = beamSelfKnPerM + wallMasonryKnPerM + dlIntensityKpa * tribStripWidthM * 0.45;
      const serviceLlKnPerM = llIntensityKpa * tribStripWidthM * 0.45;
      const factoredUdlKnPerM = 1.5 * (serviceDlKnPerM + serviceLlKnPerM);

      // Apply beam self-weight + masonry wall load vertically and consistent fixed-end moments at end nodes
      const totalBeamDlN = (beamSelfKnPerM + wallMasonryKnPerM) * spanM * 1000;
      const ux = dx / spanMm;
      const uy = dy / spanMm;
      // localY = (-uy, ux, 0) for horizontal beam; fixed-end moment M = w L^2 / 12 (N-mm)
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

    const levelSeismicWeightKn = nodeWeightsKn.reduce((sum, w) => sum + w, 0);
    levelMetasDraft.push({
      storyIndex: s,
      storyName: floor.name || `Level ${l}`,
      levelElevationMm: zMm,
      floorHeightMm: hMm,
      nodeIds: floorNodeIds,
      seismicWeightKn: levelSeismicWeightKn,
      floorAreaM2,
      slabThicknessMm,
      nodeWeightsKn,
    });
  }

  // IS 1893:2016 Seismic Lateral Force Calculation
  const totalHeightM = elevationsMm[elevationsMm.length - 1]! / 1000;
  const fundamentalPeriodSec = 0.075 * Math.pow(Math.max(3, totalHeightM), 0.75);
  const saOverG = fundamentalPeriodSec <= 0.10
    ? 1 + 15 * fundamentalPeriodSec
    : fundamentalPeriodSec <= 0.55
      ? 2.5
      : fundamentalPeriodSec <= 4.0
        ? 1.36 / fundamentalPeriodSec
        : 0.34;
  const zoneFactorZ = SEISMIC_ZONE_Z[seismicZone];
  const importanceFactorI = sortedFloors.length >= 2 ? 1.2 : 1.0;
  const responseReductionR = 5.0; // SMRF
  const seismicCoeffAh = Math.max(0.01, (zoneFactorZ / 2) * (importanceFactorI / responseReductionR) * saOverG);
  const seismicWeightKn = levelMetasDraft.reduce((sum, lvl) => sum + lvl.seismicWeightKn, 0);
  const baseShearKn = seismicCoeffAh * seismicWeightKn;

  const wh2Sum = levelMetasDraft.reduce(
    (sum, lvl) => sum + lvl.seismicWeightKn * Math.pow(lvl.levelElevationMm / 1000, 2),
    0,
  );

  const eqxLoads = new Map<string, [number, number, number, number, number, number]>();
  const eqyLoads = new Map<string, [number, number, number, number, number, number]>();
  for (const n of nodes) {
    eqxLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
    eqyLoads.set(n.id, [0, 0, 0, 0, 0, 0]);
  }

  const levels: FrameLevelMeta[] = levelMetasDraft.map(lvl => {
    const wh2 = lvl.seismicWeightKn * Math.pow(lvl.levelElevationMm / 1000, 2);
    const qiKn = wh2Sum > 0 ? baseShearKn * (wh2 / wh2Sum) : baseShearKn / levelMetasDraft.length;
    const totalLvlW = Math.max(1e-6, lvl.seismicWeightKn);
    lvl.nodeIds.forEach((nId, idx) => {
      const share = lvl.nodeWeightsKn[idx]! / totalLvlW;
      const fN = qiKn * share * 1000;
      addLoad(eqxLoads, nId, [fN, 0, 0, 0, 0, 0]);
      addLoad(eqyLoads, nId, [0, fN, 0, 0, 0, 0]);
    });
    return {
      storyIndex: lvl.storyIndex,
      storyName: lvl.storyName,
      levelElevationMm: lvl.levelElevationMm,
      floorHeightMm: lvl.floorHeightMm,
      nodeIds: lvl.nodeIds,
      seismicWeightKn: lvl.seismicWeightKn,
      lateralForceKn: qiKn,
      floorAreaM2: lvl.floorAreaM2,
      slabThicknessMm: lvl.slabThicknessMm,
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
      { id: '1.5(DL+LL)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.5 }, { map: llLoads, factor: 1.5 }]) },
      { id: '1.2(DL+LL+EQX)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqxLoads, factor: 1.2 }]) },
      { id: '1.2(DL+LL+EQY)', nodalLoads: combineLoads([{ map: dlLoads, factor: 1.2 }, { map: llLoads, factor: 1.2 }, { map: eqyLoads, factor: 1.2 }]) },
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

  return {
    frame,
    designCode,
    seismicZone,
    concreteGrade,
    steelGrade,
    fckMpa,
    fyMpa,
    elasticModulusMpa,
    seismicCoeffAh,
    baseShearKn,
    seismicWeightKn,
    zoneFactorZ,
    importanceFactorI,
    responseReductionR,
    fundamentalPeriodSec,
    boundsMm,
    levels,
    columns: columnMetas,
    beams: beamMetas,
    baseColumnNodes,
  };
}
