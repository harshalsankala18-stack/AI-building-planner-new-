import { basementRampEntry, canonicalParkingBays, roofAmenityPads } from '@ai-floor-planner/core';
import {
  type Building,
  type Point,
  type CanonicalFurnitureItem,
  DoorType,
  WindowType,
  SwingDirection,
  RoomType,
} from '@ai-floor-planner/core';
import {
  type AnyNode,
  SiteNode,
  BuildingNode,
  LevelNode,
  SlabNode,
  WallNode,
  ColumnNode,
  DoorNode,
  WindowNode,
  ZoneNode,
  StairNode,
  StairSegmentNode,
  CeilingNode,
  ItemNode,
} from '@pascal-app/core';
import { synthesizeFloorWalls, type SynthesizedWall } from './wall-synthesizer.js';

export const FLOOR_ELEVATION_LAYERS_M = {
  subSlab: -0.045,
  wetTile: 0.006,
  roomFinish: 0.016,
  rug: 0.028,
} as const;

export const FLOOR_ELEVATION_SEPARATION_MM = 10;

export interface PascalUnitSummary {
  readonly unitId: string;
  readonly unitLabel: string;
  readonly unitType: string;
  readonly levelId: string;
  readonly floorLevel: number;
  readonly reraCarpetSqm: number;
  readonly reraCarpetSqft: number;
  readonly roomIds: readonly string[];
  readonly zoneIds: readonly string[];
  readonly bounds: {
    readonly minX: number;
    readonly maxX: number;
    readonly minZ: number;
    readonly maxZ: number;
    readonly centerX: number;
    readonly centerZ: number;
  };
}

export interface PascalScene {
  nodes: Record<string, AnyNode>;
  rootNodeIds: string[];
}

/** Open arms touch the edge of the slab and belong in its perimeter polygon. */
function cruciformSlabPerimeter(floor: Building['floors'][number]): [number, number][] | undefined {
  const arm = (direction: string) => floor.rooms.find(room => room.tags?.includes('ots-arm:' + direction));
  const north = arm('north'), south = arm('south'), west = arm('west'), east = arm('east');
  const boundary = floor.boundary?.points;
  if (!north || !south || !west || !east || boundary?.length !== 4) return undefined;
  const x0 = Math.min(...boundary.map(point => point.x));
  const x1 = Math.max(...boundary.map(point => point.x));
  const y0 = Math.min(...boundary.map(point => point.y));
  const y1 = Math.max(...boundary.map(point => point.y));
  if (north.y !== y0 || east.x + east.width !== x1 || south.y + south.height !== y1 || west.x !== x0) {
    return undefined;
  }
  const points: [number, number][] = [
    [x0, y0], [north.x, y0], [north.x, north.y + north.height],
    [north.x + north.width, north.y + north.height], [north.x + north.width, y0], [x1, y0],
    [x1, east.y], [east.x, east.y], [east.x, east.y + east.height], [x1, east.y + east.height], [x1, y1],
    [south.x + south.width, y1], [south.x + south.width, south.y], [south.x, south.y], [south.x, y1], [x0, y1],
    [x0, west.y + west.height], [west.x + west.width, west.y + west.height], [west.x + west.width, west.y], [x0, west.y],
  ];
  return points.map(([x, y]) => [x / 1000, y / 1000]);
}

interface Box2M {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

function pointInPoly2D(x: number, z: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i]![0], yi = poly[i]![1];
    const xj = poly[j]![0], yj = poly[j]![1];
    const intersect = (yi > z) !== (yj > z) && x < ((xj - xi) * (z - yi)) / ((yj - yi) || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polyArea2M(poly: [number, number][]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

function getPolygonBoxM(pts: [number, number][]): Box2M {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, minZ, maxX, maxZ };
}

/**
 * Extracts exact concave outer perimeter from union of axis-aligned room boxes
 * when a non-rectangular floor (H/U/T/L/cruciform) still carries a 4-point bbox.
 */
function rectilinearRoomUnionPerimeter(rects: Box2M[]): [number, number][] | undefined {
  if (rects.length === 0) return undefined;
  const xs = Array.from(new Set(rects.flatMap(r => [Number(r.minX.toFixed(3)), Number(r.maxX.toFixed(3))]))).sort((a, b) => a - b);
  const zs = Array.from(new Set(rects.flatMap(r => [Number(r.minZ.toFixed(3)), Number(r.maxZ.toFixed(3))]))).sort((a, b) => a - b);
  if (xs.length < 2 || zs.length < 2) return undefined;

  const nx = xs.length - 1;
  const nz = zs.length - 1;
  const occ: boolean[][] = Array.from({ length: nx }, () => Array(nz).fill(false));
  for (let ix = 0; ix < nx; ix++) {
    const cx = (xs[ix]! + xs[ix + 1]!) / 2;
    for (let iz = 0; iz < nz; iz++) {
      const cz = (zs[iz]! + zs[iz + 1]!) / 2;
      if (rects.some(r => cx >= r.minX - 0.02 && cx <= r.maxX + 0.02 && cz >= r.minZ - 0.02 && cz <= r.maxZ + 0.02)) {
        occ[ix]![iz] = true;
      }
    }
  }

  // Collect directed boundary edges around occupied cells (CCW in X,Z)
  type Edge = { x1: number; z1: number; x2: number; z2: number };
  const edges: Edge[] = [];
  for (let ix = 0; ix < nx; ix++) {
    for (let iz = 0; iz < nz; iz++) {
      if (!occ[ix]![iz]) continue;
      if (iz === 0 || !occ[ix]![iz - 1]) edges.push({ x1: ix, z1: iz, x2: ix + 1, z2: iz });
      if (ix === nx - 1 || !occ[ix + 1]![iz]) edges.push({ x1: ix + 1, z1: iz, x2: ix + 1, z2: iz + 1 });
      if (iz === nz - 1 || !occ[ix]![iz + 1]) edges.push({ x1: ix + 1, z1: iz + 1, x2: ix, z2: iz + 1 });
      if (ix === 0 || !occ[ix - 1]![iz]) edges.push({ x1: ix, z1: iz + 1, x2: ix, z2: iz });
    }
  }
  if (edges.length < 4) return undefined;

  // Trace largest boundary loop
  const byStart = new Map<string, Edge[]>();
  for (const e of edges) {
    const k = `${e.x1},${e.z1}`;
    if (!byStart.has(k)) byStart.set(k, []);
    byStart.get(k)!.push(e);
  }
  const used = new Set<Edge>();
  let bestPoly: [number, number][] | undefined;
  let bestArea = 0;

  for (const startEdge of edges) {
    if (used.has(startEdge)) continue;
    const loop: [number, number][] = [];
    let cur: Edge | undefined = startEdge;
    let guard = 0;
    while (cur && guard++ < edges.length + 5) {
      used.add(cur);
      loop.push([xs[cur.x1]!, zs[cur.z1]!]);
      const nextList: Edge[] = byStart.get(`${cur.x2},${cur.z2}`) ?? [];
      cur = nextList.find((cand: Edge) => !used.has(cand));
    }
    if (loop.length >= 4) {
      // Remove collinear points
      const simplified: [number, number][] = [];
      for (let i = 0; i < loop.length; i++) {
        const prev = loop[(i - 1 + loop.length) % loop.length]!;
        const curr = loop[i]!;
        const next = loop[(i + 1) % loop.length]!;
        const cross = (curr[0] - prev[0]) * (next[1] - curr[1]) - (curr[1] - prev[1]) * (next[0] - curr[0]);
        if (Math.abs(cross) > 1e-6) simplified.push(curr);
      }
      const area = polyArea2M(simplified);
      if (simplified.length >= 4 && area > bestArea) {
        bestArea = area;
        bestPoly = simplified;
      }
    }
  }
  return bestPoly;
}

function roomBoundsM(r: Building['floors'][number]['rooms'][number]): Box2M {
  const pts = r.boundary?.points;
  if (pts && pts.length >= 3) {
    return getPolygonBoxM(pts.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000]));
  }
  const minX = safeNum(r.x) / 1000;
  const minZ = safeNum(r.y) / 1000;
  return {
    minX,
    minZ,
    maxX: minX + safeNum(r.width) / 1000,
    maxZ: minZ + safeNum(r.height) / 1000,
  };
}

function rotateXZStair(x: number, z: number, angle: number): [number, number] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [x * cos + z * sin, -x * sin + z * cos];
}

function resolveClampedStairBoxM(
  stair: NonNullable<Building['floors'][number]['stairs']>[number],
  floor: Building['floors'][number],
  floorSlabBox: Box2M,
): { box: Box2M; roomBox: Box2M } {
  const rawPts = stair.boundary?.points;
  const rawBox: Box2M = rawPts && rawPts.length >= 3
    ? getPolygonBoxM(rawPts.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000]))
    : {
        minX: safeNum(stair.x, 0) / 1000,
        minZ: safeNum(stair.y, 0) / 1000,
        maxX: (safeNum(stair.x, 0) + safeNum(stair.width, 2400)) / 1000,
        maxZ: (safeNum(stair.y, 0) + safeNum(stair.length, 4800)) / 1000,
      };
  const scx = (rawBox.minX + rawBox.maxX) / 2;
  const scz = (rawBox.minZ + rawBox.maxZ) / 2;

  const stairRooms = (floor.rooms ?? []).filter(
    r => r.type === RoomType.Staircase || /\bstair/i.test(r.name ?? ''),
  );
  let matchedRoom = stairRooms.find(r => {
    const pts = r.boundary?.points;
    if (pts && pts.length >= 3) {
      return pointInPoly2D(scx, scz, pts.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000]));
    }
    const rb = roomBoundsM(r);
    return scx >= rb.minX - 0.1 && scx <= rb.maxX + 0.1 && scz >= rb.minZ - 0.1 && scz <= rb.maxZ + 0.1;
  });
  if (!matchedRoom && stairRooms.length > 0) {
    let bestOverlap = -1;
    for (const r of stairRooms) {
      const rb = roomBoundsM(r);
      const ox = Math.max(0, Math.min(rawBox.maxX, rb.maxX) - Math.max(rawBox.minX, rb.minX));
      const oz = Math.max(0, Math.min(rawBox.maxZ, rb.maxZ) - Math.max(rawBox.minZ, rb.minZ));
      if (ox * oz > bestOverlap) {
        bestOverlap = ox * oz;
        matchedRoom = r;
      }
    }
  }

  const roomBox: Box2M = matchedRoom ? roomBoundsM(matchedRoom) : floorSlabBox;

  // Clamp strictly inside intersection of roomBox and floorSlabBox (or roomBox if outside)
  const clampContainer: Box2M = {
    minX: Math.max(roomBox.minX, floorSlabBox.minX),
    minZ: Math.max(roomBox.minZ, floorSlabBox.minZ),
    maxX: Math.min(roomBox.maxX, floorSlabBox.maxX),
    maxZ: Math.min(roomBox.maxZ, floorSlabBox.maxZ),
  };
  const validContainer =
    clampContainer.maxX - clampContainer.minX >= 0.8 && clampContainer.maxZ - clampContainer.minZ >= 0.8
      ? clampContainer
      : roomBox;

  const ixMinX = Math.max(rawBox.minX, validContainer.minX);
  const ixMaxX = Math.min(rawBox.maxX, validContainer.maxX);
  const ixMinZ = Math.max(rawBox.minZ, validContainer.minZ);
  const ixMaxZ = Math.min(rawBox.maxZ, validContainer.maxZ);

  const clamped: Box2M =
    ixMaxX - ixMinX >= 0.8 && ixMaxZ - ixMinZ >= 0.8
      ? { minX: ixMinX, minZ: ixMinZ, maxX: ixMaxX, maxZ: ixMaxZ }
      : validContainer;

  return { box: clamped, roomBox: validContainer };
}

export interface CanonicalToPascalResult {
  scene: PascalScene;
  warnings: string[];
}

export interface CanonicalToPascalOptions {
  synthesizeWalls?: boolean;
}

/**
 * Complete registry of real offline `.glb` models generated by
 * `scripts/generate-furniture-glbs.mjs`. Every ItemNode emitted into
 * Pascal MUST resolve strictly to one of these kinds (zero 404/wireframes).
 */
export const KNOWN_FURNITURE_GLB_KINDS = new Set<string>([
  'sofa_3seater',
  'sofa_2seater',
  'sofa_l_sectional',
  'armchair',
  'coffee_table',
  'tv_console',
  'area_rug',
  'indoor_plant',
  'bed_king',
  'bed_queen',
  'bed_single',
  'side_table',
  'wardrobe',
  'dining_table_6',
  'dining_table_4',
  'dining_chair',
  'study_desk',
  'kitchen_counter',
  'refrigerator',
  'wc_toilet',
  'wash_basin',
  'shower_tray',
  'ceiling_fan',
  'ceiling_light_recessed',
  'pendant_light',
  'wall_sconce',
  'car_sedan',
]);

const LEGACY_FURNITURE_KIND_ALIASES: Record<string, string> = {
  sofa_3: 'sofa_3seater',
  sofa: 'sofa_3seater',
  sectional_sofa: 'sofa_l_sectional',
  l_sofa: 'sofa_l_sectional',
  sofa_2: 'sofa_2seater',
  loveseat: 'sofa_2seater',
  lounge_chair: 'armchair',
  accent_chair: 'armchair',
  rug: 'area_rug',
  carpet: 'area_rug',
  plant: 'indoor_plant',
  planter: 'indoor_plant',
  tv_unit: 'tv_console',
  tv_wall_unit: 'tv_console',
  media_console: 'tv_console',
  king_bed: 'bed_king',
  queen_bed: 'bed_queen',
  double_bed: 'bed_queen',
  bed: 'bed_queen',
  single_bed: 'bed_single',
  nightstand: 'side_table',
  bedside_table: 'side_table',
  wardrobe_sliding: 'wardrobe',
  cupboard: 'wardrobe',
  closet: 'wardrobe',
  dining_table_6s: 'dining_table_6',
  dining_table: 'dining_table_4',
  table: 'coffee_table',
  chair: 'dining_chair',
  office_chair: 'dining_chair',
  study_chair: 'dining_chair',
  desk: 'study_desk',
  work_desk: 'study_desk',
  counter: 'kitchen_counter',
  kitchen_counter_cooktop: 'kitchen_counter',
  kitchen_sink_counter: 'kitchen_counter',
  stove: 'kitchen_counter',
  oven: 'kitchen_counter',
  cooktop: 'kitchen_counter',
  fridge: 'refrigerator',
  washing_machine: 'kitchen_counter',
  bistro_table: 'coffee_table',
  patio_chair: 'armchair',
  toilet: 'wc_toilet',
  water_closet: 'wc_toilet',
  commode: 'wc_toilet',
  sink: 'wash_basin',
  wash_basin_vanity: 'wash_basin',
  vanity: 'wash_basin',
  basin: 'wash_basin',
  shower: 'shower_tray',
  shower_enclosure: 'shower_tray',
  bathtub: 'shower_tray',
  downlight: 'ceiling_light_recessed',
  downlight_recessed: 'ceiling_light_recessed',
  recessed_light: 'ceiling_light_recessed',
  ceiling_light: 'ceiling_light_recessed',
  ceiling_fan_modern: 'ceiling_fan',
  fan: 'ceiling_fan',
  floor_lamp: 'pendant_light',
  lamp: 'side_table',
  sconce: 'wall_sconce',
  car: 'car_sedan',
  vehicle: 'car_sedan',
  parking_car: 'car_sedan',
};

/** Resolve any canonical item kind/type/label cleanly onto a verified GLB asset key. */
export function resolveFurnitureAssetKind(
  item: { kind?: string; type?: string; category?: string; label?: string; mountType?: string },
): string {
  const candidates = [item.kind, item.type]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase().replace(/[\s-]+/g, '_'));

  for (const raw of candidates) {
    if (KNOWN_FURNITURE_GLB_KINDS.has(raw)) return raw;
    const aliased = LEGACY_FURNITURE_KIND_ALIASES[raw];
    if (aliased && KNOWN_FURNITURE_GLB_KINDS.has(aliased)) return aliased;
  }

  const label = (item.label ?? '').toLowerCase();
  if (label.includes('tv') || label.includes('media')) return 'tv_console';
  if (label.includes('sofa') || label.includes('couch')) return 'sofa_3seater';
  if (label.includes('bed')) return 'bed_queen';
  if (label.includes('wardrobe')) return 'wardrobe';
  if (label.includes('dining')) return 'dining_table_4';
  if (label.includes('kitchen') || label.includes('counter') || label.includes('stove')) return 'kitchen_counter';
  if (label.includes('fridge') || label.includes('refrigerator')) return 'refrigerator';
  if (label.includes('toilet') || label.includes('wc')) return 'wc_toilet';
  if (label.includes('basin') || label.includes('sink') || label.includes('vanity')) return 'wash_basin';
  if (label.includes('shower')) return 'shower_tray';
  if (label.includes('fan')) return 'ceiling_fan';
  if (label.includes('car') || label.includes('vehicle')) return 'car_sedan';
  if (label.includes('chair')) return 'dining_chair';
  if (label.includes('desk')) return 'study_desk';
  if (item.mountType === 'ceiling' || item.category === 'lighting') return 'ceiling_light_recessed';
  return 'coffee_table';
}

/**
 * Sanitizes and normalizes an identifier to Pascal's expected template prefix format.
 * (e.g. 'site_1', 'building_main', 'level_0', 'wall_ext_1', 'stair_core_1', 'sseg_fl1')
 */
export function toPascalId(
  prefix:
    | 'site'
    | 'building'
    | 'level'
    | 'slab'
    | 'wall'
    | 'door'
    | 'window'
    | 'zone'
    | 'column'
    | 'stair'
    | 'sseg'
    | 'ceiling'
    | 'item',
  rawId?: string | null,
): string {
  if (!rawId) {
    return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  }
  const sanitized = String(rawId).replace(/[^a-zA-Z0-9_-]/g, '_');
  if (sanitized.startsWith(`${prefix}_`)) {
    return sanitized;
  }
  return `${prefix}_${sanitized}`;
}

function safeNum(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Converts a Canonical Building Model (coordinates in mm) into a valid Pascal flat scene graph (units in meters).
 *
 * Hierarchy:
 *   Site (root)
 *     -> Building
 *          -> Level(s)
 *               -> Slab(s)
 *               -> Wall(s) -> Door(s), Window(s)
 *               -> Zone(s) (Rooms)
 *               -> Column(s)
 */
export function canonicalToPascal(building: Building, options: CanonicalToPascalOptions = {}): CanonicalToPascalResult {
  const warnings: string[] = [];
  const nodes: Record<string, AnyNode> = {};

  // 1. Site Node
  const siteId = toPascalId('site', building.site?.id ?? 'default-site');
  const rawBoundaryPoints = building.site?.plotBoundary?.points;
  const hasCanonicalPlotBoundary = Array.isArray(rawBoundaryPoints) && rawBoundaryPoints.length >= 3;
  const sitePoints: [number, number][] = hasCanonicalPlotBoundary
    ? rawBoundaryPoints.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number])
    : [
      [0, 0],
      [safeNum(building.site?.plotWidth, 30000) / 1000, 0],
      [safeNum(building.site?.plotWidth, 30000) / 1000, safeNum(building.site?.plotDepth, 25000) / 1000],
      [0, safeNum(building.site?.plotDepth, 25000) / 1000],
    ];

  const siteMetadata: Record<string, unknown> = {
    canonicalId: building.site?.id ?? 'default-site',
    hasCanonicalPlotBoundary,
    plotBoundaryPointsMm: hasCanonicalPlotBoundary ? rawBoundaryPoints : [],
    ...(building.site?.setbacks ? { declaredSetbacks: building.site.setbacks } : {}),
    ...(building.site?.roadFacing ? { roadFacing: building.site.roadFacing } : {}),
    ...(building.regulatoryContext ? { regulatoryContext: building.regulatoryContext } : {}),
    siteZones: building.site?.siteZones ?? [],
    accessPoints: building.site?.accessPoints ?? [],
  };

  const buildingId = toPascalId('building', building.id);

  // 2. Process Floors (Levels)
  const levelIds: string[] = [];
  let runningElevation = 0;

  const residentialEntryCounts: number[] = [];
  let maxStairOverhangMm = 0;
  let curvedWallCount = 0;
  let curvedWindowCount = 0;
  let courtyardCount = 0;
  const allBuildingUnits: PascalUnitSummary[] = [];

  const groundLevelFloor = building.floors.find(f => f.level === 0) ?? building.floors[0];
  const groundLevelId = groundLevelFloor ? toPascalId('level', groundLevelFloor.id) : undefined;

  const orderedFloors = [...building.floors].sort((a, b) => a.level - b.level);
  for (const floor of orderedFloors) {
    const levelId = toPascalId('level', floor.id);
    levelIds.push(levelId);

    const floorHeightM = safeNum(floor.floorHeight, 3000) / 1000;
    const baseElevationM = floor.elevationMm !== undefined ? safeNum(floor.elevationMm) / 1000 : runningElevation;
    // Pascal adds baseElevation to the previous storey top. Canonical elevations are absolute.
    const storeyOffsetM = baseElevationM - runningElevation;
    runningElevation = baseElevationM + floorHeightM;

    const levelChildren: string[] = [];
    let levelLivingEntries = 0;

    // 2a. Slab Node (exact concave / curved boundary contour; never fill across H/U/T/L courtyards)
    let slabPoints: [number, number][];
    if (floor.boundary?.points && floor.boundary.points.length >= 3) {
      slabPoints = floor.boundary.points.map(
        p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number]
      );
    } else if (floor.rooms.length > 0) {
      const rBoxes = floor.rooms.map(r => roomBoundsM(r));
      const minX = Math.min(...rBoxes.map(b => b.minX));
      const maxX = Math.max(...rBoxes.map(b => b.maxX));
      const minY = Math.min(...rBoxes.map(b => b.minZ));
      const maxY = Math.max(...rBoxes.map(b => b.maxZ));
      slabPoints = [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
      ];
    } else {
      slabPoints = sitePoints;
    }

    const cruciformPerimeter = cruciformSlabPerimeter(floor);
    if (cruciformPerimeter) {
      slabPoints = cruciformPerimeter;
    } else if (slabPoints.length === 4 && floor.rooms.length > 0) {
      const floorShape = floor.buildingShape ?? building.metadata?.generationBrief?.buildingShape;
      const hasVoidRooms = floor.rooms.some(
        r => r.type === RoomType.OTS || r.openToSky || r.spaceUse === 'VOID' || r.tags?.some(t => t.startsWith('ots-arm:')),
      );
      if ((floorShape && floorShape !== 'rectangular' && floorShape !== 'curved_arc') || hasVoidRooms) {
        const solidRoomRects: Box2M[] = floor.rooms
          .filter(r => r.type !== RoomType.OTS && !r.openToSky && r.spaceUse !== 'VOID' && !r.tags?.some(t => t.startsWith('ots-arm:')))
          .filter(r => !r.boundary?.points || r.boundary.points.length === 4)
          .map(r => roomBoundsM(r));
        const bboxArea = polyArea2M(slabPoints);
        const unionContour = rectilinearRoomUnionPerimeter(solidRoomRects);
        if (unionContour && unionContour.length >= 4 && polyArea2M(unionContour) < bboxArea - 1e-6) {
          slabPoints = unionContour;
          courtyardCount++;
        }
      }
    }
    // Replace the north frontage with its ordered canonical balcony edge.
    const arcGuard = floor.walls.filter(w => w.wallCurve === 'arc_chord' && w.wallUse === 'PARAPET')
      .sort((a, b) => a.startPoint.x - b.startPoint.x);
    if (arcGuard.length) {
      const arc = [...arcGuard.map(w => w.startPoint), arcGuard[arcGuard.length - 1]!.endPoint]
        .map(p => [p.x / 1000, p.y / 1000] as [number, number]);
      const north = Math.min(...slabPoints.map(p => p[1]));
      const start = slabPoints.findIndex(p => p[0] === arc[0]![0] && p[1] === north);
      const end = slabPoints.findIndex(p => p[0] === arc[arc.length - 1]![0] && p[1] === north);
      if (start >= 0 && end >= 0) {
        const rotated = [...slabPoints.slice(start), ...slabPoints.slice(0, start)];
        const far = rotated.indexOf(slabPoints[end]!);
        if (rotated.slice(0, far + 1).every(p => p[1] === north)) {
          slabPoints = [...arc, ...rotated.slice(far)];
          slabPoints.push(rotated[0]!);
        }
      }
    }
    const floorSlabBox = slabPoints.length >= 3 ? getPolygonBoxM(slabPoints) : { minX: 0, minZ: 0, maxX: 30, maxZ: 25 };
    const slabId = toPascalId('slab', floor.id);

    // Carve matching stairwell & O.T.S. / inner courtyard cutout holes in slab
    const slabHoles: [number, number][][] = [];
    const isVoidContainedInSlab = (poly: [number, number][]) => {
      if (poly.length < 3) return false;
      const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
      const cz = poly.reduce((s, p) => s + p[1], 0) / poly.length;
      return pointInPoly2D(cx, cz, slabPoints);
    };

    if (floor.level > 0) {
      const lowerFloor = building.floors.find(f => f.level === floor.level - 1);
      const penetratingStairs = lowerFloor?.stairs ?? [];
      for (const st of penetratingStairs) {
        const lowerSlabBox = lowerFloor?.boundary?.points?.length
          ? getPolygonBoxM(lowerFloor.boundary.points.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000]))
          : floorSlabBox;
        const { box: stBox } = resolveClampedStairBoxM(st, lowerFloor!, lowerSlabBox);
        slabHoles.push([
          [stBox.minX, stBox.minZ],
          [stBox.maxX, stBox.minZ],
          [stBox.maxX, stBox.maxZ],
          [stBox.minX, stBox.maxZ],
        ]);
      }
    }
    for (const rm of floor.rooms) {
      if (cruciformPerimeter && rm.tags?.some(tag => tag.startsWith('ots-arm:'))) continue;
      if (rm.type === RoomType.OTS || rm.tags?.includes('shaft:ots') || rm.openToSky) {
        let holePoly: [number, number][] | null = null;
        if (rm.boundary?.points && rm.boundary.points.length >= 3) {
          holePoly = rm.boundary.points.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number]);
        } else if (rm.width > 100 && rm.height > 100) {
          const rx = safeNum(rm.x) / 1000;
          const ry = safeNum(rm.y) / 1000;
          const rw = safeNum(rm.width) / 1000;
          const rh = safeNum(rm.height) / 1000;
          holePoly = [[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]];
        }
        if (holePoly && isVoidContainedInSlab(holePoly)) {
          slabHoles.push(holePoly);
          courtyardCount++;
        }
      }
    }
    if (Array.isArray(floor.voidBoundaries)) {
      for (const vb of floor.voidBoundaries) {
        if (!vb?.points || vb.points.length < 3) continue;
        const holePoly = vb.points.map((p: Point) => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number]);
        if (isVoidContainedInSlab(holePoly)) {
          slabHoles.push(holePoly);
          courtyardCount++;
        }
      }
    }

    const slabNode = SlabNode.parse({
      id: slabId,
      name: `${floor.name} Slab`,
      parentId: levelId,
      polygon: slabPoints,
      holes: slabHoles.length > 0 ? slabHoles : undefined,
      elevation: FLOOR_ELEVATION_LAYERS_M.subSlab,
      thickness: safeNum(floor.slabThicknessMm, 200) / 1000,
    });
    nodes[slabId] = slabNode;
    levelChildren.push(slabId);

    // Emit cantilevered balcony slab extensions when a balcony room projects beyond floor.boundary
    for (const room of floor.rooms) {
      if (room.type !== RoomType.Balcony) continue;
      const bPts: [number, number][] = room.boundary?.points && room.boundary.points.length >= 3
        ? room.boundary.points.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number])
        : [
            [safeNum(room.x) / 1000, safeNum(room.y) / 1000],
            [(safeNum(room.x) + safeNum(room.width)) / 1000, safeNum(room.y) / 1000],
            [(safeNum(room.x) + safeNum(room.width)) / 1000, (safeNum(room.y) + safeNum(room.height)) / 1000],
            [safeNum(room.x) / 1000, (safeNum(room.y) + safeNum(room.height)) / 1000],
          ];
      const extendsOutside = bPts.some(([px, pz]) => !pointInPoly2D(px, pz, slabPoints));
      if (extendsOutside && polyArea2M(bPts) > 0.25) {
        const balSlabId = toPascalId('slab', `${floor.id}_balcony_${room.id}`);
        nodes[balSlabId] = SlabNode.parse({
          id: balSlabId,
          name: `${room.name} Cantilever Slab`,
          parentId: levelId,
          polygon: bPts,
          elevation: FLOOR_ELEVATION_LAYERS_M.subSlab,
          thickness: 0.16,
          metadata: { isBalconySlab: true, canonicalRoomId: room.id, ...(room.unitId ? { unitId: room.unitId } : {}) },
        });
        levelChildren.push(balSlabId);
      }
    }

    // 2b. Apartment Units (Stage W2 semantic Unit Showcase grouping)
    const floorUnitsSummary: PascalUnitSummary[] = [];
    const floorUnitRoomGroups = new Map<string, typeof floor.rooms[number][]>();
    for (const room of floor.rooms) {
      if (!room.unitId) continue;
      const grp = floorUnitRoomGroups.get(room.unitId) ?? [];
      grp.push(room);
      floorUnitRoomGroups.set(room.unitId, grp);
    }
    const unitMetaMap = new Map<string, string>();
    (floor.apartmentUnits ?? []).forEach((u) => {
      unitMetaMap.set(u.id, u.unitType);
    });
    const sortedUnitEntries = [...floorUnitRoomGroups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    sortedUnitEntries.forEach(([uid, uRooms], uIdx) => {
      const floorNum = Math.max(1, floor.level);
      const flatNumMatch = uid.match(/(\d+)$/);
      const flatSeq = flatNumMatch ? Math.max(1, Number(flatNumMatch[1])) : uIdx + 1;
      const unitLabel = `Flat ${floorNum * 100 + flatSeq}`;
      let uMinX = Infinity;
      let uMaxX = -Infinity;
      let uMinZ = Infinity;
      let uMaxZ = -Infinity;
      let carpetMm2 = 0;
      const roomIds: string[] = [];
      const zoneIds: string[] = [];
      for (const rm of uRooms) {
        roomIds.push(rm.id);
        zoneIds.push(toPascalId('zone', rm.id));
        const rb = roomBoundsM(rm);
        uMinX = Math.min(uMinX, rb.minX);
        uMaxX = Math.max(uMaxX, rb.maxX);
        uMinZ = Math.min(uMinZ, rb.minZ);
        uMaxZ = Math.max(uMaxZ, rb.maxZ);
        if (rm.type !== RoomType.Balcony && rm.type !== RoomType.Utility && rm.type !== RoomType.OTS && !rm.openToSky) {
          carpetMm2 += Number(rm.area ?? rm.width * rm.height ?? 0);
        }
      }
      const bedCount = uRooms.filter((r) => r.type === RoomType.Bedroom).length;
      const resolvedType = unitMetaMap.get(uid) ?? `${Math.max(1, bedCount)}BHK`;
      const reraCarpetSqm = Math.round((carpetMm2 / 1e6) * 100) / 100;
      const reraCarpetSqft = Math.round(reraCarpetSqm * 10.7639);
      floorUnitsSummary.push({
        unitId: uid,
        unitLabel,
        unitType: resolvedType,
        levelId,
        floorLevel: floor.level,
        reraCarpetSqm,
        reraCarpetSqft,
        roomIds,
        zoneIds,
        bounds: {
          minX: Number.isFinite(uMinX) ? uMinX : 0,
          maxX: Number.isFinite(uMaxX) ? uMaxX : 10,
          minZ: Number.isFinite(uMinZ) ? uMinZ : 0,
          maxZ: Number.isFinite(uMaxZ) ? uMaxZ : 10,
          centerX: Number.isFinite(uMinX) ? (uMinX + uMaxX) / 2 : 5,
          centerZ: Number.isFinite(uMinZ) ? (uMinZ + uMaxZ) / 2 : 5,
        },
      });
    });
    allBuildingUnits.push(...floorUnitsSummary);

    if (floor.apartmentUnits && floor.apartmentUnits.length > 0) {
      warnings.push(
        `Floor ${floor.name} has ${floor.apartmentUnits.length} apartment unit(s) (${floor.apartmentUnits.map(u => u.id).join(', ')}). Unit boundaries mapped via zone metadata.`
      );
    }

    // 2c. Rooms -> Zones
    for (const room of floor.rooms) {
      const zoneId = toPascalId('zone', room.id);
      let zonePoints: [number, number][];

      if (room.boundary?.points && room.boundary.points.length >= 3) {
        zonePoints = room.boundary.points.map(p => [safeNum(p.x) / 1000, safeNum(p.y) / 1000] as [number, number]);
      } else {
        const x1 = safeNum(room.x) / 1000;
        const y1 = safeNum(room.y) / 1000;
        const x2 = safeNum(room.x + room.width) / 1000;
        const y2 = safeNum(room.y + room.height) / 1000;
        zonePoints = [
          [x1, y1],
          [x2, y1],
          [x2, y2],
          [x1, y2],
        ];
      }

      const zoneNode = ZoneNode.parse({
        id: zoneId,
        name: room.name,
        parentId: levelId,
        polygon: zonePoints,
        spaceRole: 'room',
        metadata: {
          canonicalRoomId: room.id,
          unitId: room.unitId,
          type: room.type,
          areaSqMm: room.area,
          priority: room.priority,
          ventilationRequired: room.ventilationRequired,
          ...(room.spaceUse ? { spaceUse: room.spaceUse } : {}),
          ...(room.architecturalRole ? { architecturalRole: room.architecturalRole } : {}),
          ...(typeof room.openToSky === 'boolean' ? { openToSky: room.openToSky } : {}),
          ...(Array.isArray(room.tags) && room.tags.length > 0 ? { tags: room.tags } : {}),
          ...(room.floorMaterial ? { floorMaterial: room.floorMaterial } : {}),
          ...(room.wallMaterial ? { wallMaterial: room.wallMaterial } : {}),
        },
      });

      nodes[zoneId] = zoneNode;
      levelChildren.push(zoneId);
    }

    // 2d. Walls and Wall-Hosted Openings
    const shouldSynthesize = options.synthesizeWalls !== false;
    let synthesizedWalls: SynthesizedWall[] = shouldSynthesize
      ? synthesizeFloorWalls(floor)
      : (floor.walls ?? []).map(w => ({
        id: w.id,
        floorId: floor.id,
        startPoint: w.startPoint,
        endPoint: w.endPoint,
        thickness: w.thickness ?? 230,
        heightMm: w.heightMm ?? floor.floorHeight ?? 3000,
        wallUse: w.wallUse ?? (w.type === 'external' ? 'EXTERNAL' : 'INTERNAL_PARTITION'),
        roomIds: [...(w.roomIds ?? [])],
        canonicalWallId: w.id,
        isSynthesized: false,
        wallCurve: w.wallCurve,
        arcGroupId: w.arcGroupId,
        curveRadiusMm: w.curveRadiusMm,
      }));

    // Add 1.05m architectural roof parapet & staircase mumty around Roof / Terrace perimeter when absent
    const isRoofLevel = floor.floorUse === 'ROOF' || /TERRACE|ROOF/i.test(floor.name);
    if (isRoofLevel && synthesizedWalls.length === 0 && floor.boundary?.points && floor.boundary.points.length >= 3) {
      const bPts = floor.boundary.points;
      const parapetWalls: SynthesizedWall[] = [];
      for (let i = 0; i < bPts.length; i++) {
        const a = bPts[i]!;
        const b = bPts[(i + 1) % bPts.length]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 150) continue;
        parapetWalls.push({
          id: `${floor.id}_parapet_${i + 1}`,
          floorId: floor.id,
          startPoint: a,
          endPoint: b,
          thickness: 180,
          heightMm: 1050,
          wallUse: 'PARAPET' as any,
          roomIds: [],
          canonicalWallId: `${floor.id}_parapet_${i + 1}`,
          isSynthesized: true,
        });
      }
      // Terrace staircase mumty enclosure over ascending stairwell from floor below
      const belowFloor = building.floors.find(f => f.level === floor.level - 1);
      const stair = belowFloor?.stairs?.[0];
      if (stair) {
        const sx = safeNum(stair.x, 0);
        const sy = safeNum(stair.y, 0);
        const sw = safeNum(stair.width, 2400);
        const sl = safeNum(stair.length, 4800);
        const mumtyH = 2650;
        const corners: [Point, Point][] = [
          [{ x: sx, y: sy }, { x: sx + sw, y: sy }],
          [{ x: sx + sw, y: sy }, { x: sx + sw, y: sy + sl }],
          [{ x: sx + sw, y: sy + sl }, { x: sx, y: sy + sl }],
          [{ x: sx, y: sy + sl }, { x: sx, y: sy }],
        ];
        corners.forEach(([p1, p2], idx) => {
          parapetWalls.push({
            id: `${floor.id}_mumty_${idx + 1}`,
            floorId: floor.id,
            startPoint: p1,
            endPoint: p2,
            thickness: 200,
            heightMm: mumtyH,
            wallUse: 'EXTERNAL',
            roomIds: [],
            canonicalWallId: `${floor.id}_mumty_${idx + 1}`,
            isSynthesized: true,
          });
        });
      }
      synthesizedWalls = parapetWalls;
    }

    const floorWallMap = new Map<string, string>(); // canonical / syn wall id -> pascal wall id
    const wallChildrenMap = new Map<string, string[]>(); // pascal wall id -> opening ids

    for (const wall of synthesizedWalls) {
      const wallId = toPascalId('wall', wall.id);
      if (wall.canonicalWallId) {
        floorWallMap.set(wall.canonicalWallId, wallId);
      }
      floorWallMap.set(wall.id, wallId);
      wallChildrenMap.set(wallId, []);
    }

    const findHostWallForOpening = (hostWallId: string | undefined, pos: Point | undefined) => {
      if (hostWallId) {
        const mappedId = floorWallMap.get(hostWallId);
        if (mappedId) {
          const w = synthesizedWalls.find(sw => toPascalId('wall', sw.id) === mappedId);
          if (w) return { pascalWallId: mappedId, hostWall: w };
        }
      }
      if (pos && synthesizedWalls.length > 0) {
        let bestWall: SynthesizedWall | undefined;
        let minDist = Infinity;
        for (const w of synthesizedWalls) {
          const dx = (w.endPoint.x - w.startPoint.x) / 1000;
          const dy = (w.endPoint.y - w.startPoint.y) / 1000;
          const len = Math.hypot(dx, dy);
          if (len < 0.05) continue;
          const vx = (pos.x - w.startPoint.x) / 1000;
          const vy = (pos.y - w.startPoint.y) / 1000;
          const t = Math.max(0, Math.min(len, (vx * dx + vy * dy) / len));
          const px = (w.startPoint.x / 1000) + (t * dx) / len;
          const py = (w.startPoint.y / 1000) + (t * dy) / len;
          const d = Math.hypot((pos.x / 1000) - px, (pos.y / 1000) - py);
          if (d < minDist) {
            minDist = d;
            bestWall = w;
          }
        }
        if (bestWall && minDist < 3.0) {
          const mappedId = toPascalId('wall', bestWall.id);
          return { pascalWallId: mappedId, hostWall: bestWall };
        }
      }
      return null;
    };

    const floorRoomMap = new Map<string, (typeof floor.rooms)[number]>(floor.rooms.map(r => [r.id, r]));
    const isCommonCircNode = (roomId?: string) => {
      const r = roomId ? floorRoomMap.get(roomId) : undefined;
      if (!r) return false;
      if (r.spaceUse === 'COMMON' || r.spaceUse === 'CORE') return true;
      return !r.unitId && /\b(common\s*circulation|corridor|lobby|lift|stair)\b/i.test(r.name ?? r.id);
    };
    const isPassageRoomNode = (roomId?: string) => {
      const r = roomId ? floorRoomMap.get(roomId) : undefined;
      if (!r || isCommonCircNode(roomId)) return false;
      return r.type === RoomType.Corridor || /\b(passage|corridor|lobby|common_circulation|private\s*suite\s*access)\b/i.test(r.name ?? r.id);
    };
    const isOpenCircNode = (roomId?: string) => {
      const r = roomId ? floorRoomMap.get(roomId) : undefined;
      if (!r || isCommonCircNode(roomId)) return false;
      return (
        r.type === RoomType.Corridor ||
        r.type === RoomType.Foyer ||
        r.type === RoomType.Dining ||
        r.type === RoomType.Living ||
        /\b(passage|corridor|foyer|dining|living|lobby|private\s*suite\s*access)\b/i.test(r.name ?? r.id)
      );
    };
    const placedDoorOffsetsByWall = new Map<string, number[]>();

    // Doors (NEVER emit 3D solid swinging DoorNodes for open passages or duplicate same-wall doors < 0.95m;
    // ALWAYS emit explicit CSG-cutting DoorNodes for main_entry_single / main_entry_double!)
    for (const door of floor.doors) {
      const cat = String(door.category ?? '');
      const isMainEntry =
        cat === 'main_entry_single' ||
        cat === 'main_entry_double' ||
        cat === 'main_entrance';
      const isExplicitOpenPassage =
        !isMainEntry &&
        (door.type === DoorType.OpenPassage ||
          String(door.type) === 'open_passage' ||
          cat === 'cased_archway' ||
          cat === 'open_kitchen_archway' ||
          cat === 'open_kitchen_counter');
      const r0 = door.connectsRooms?.[0] ? floorRoomMap.get(door.connectsRooms[0]) : undefined;
      const r1 = door.connectsRooms?.[1] ? floorRoomMap.get(door.connectsRooms[1]) : undefined;
      const isCrossUnitOrCommon =
        isCommonCircNode(door.connectsRooms?.[0]) ||
        isCommonCircNode(door.connectsRooms?.[1]) ||
        Boolean(r0?.unitId && r1?.unitId && r0.unitId !== r1.unitId);
      const isKitchenToSocial =
        cat !== 'kitchen_hinged' &&
        !isMainEntry &&
        !isCrossUnitOrCommon &&
        Boolean(r0 && r1) &&
        ((r0!.type === RoomType.Kitchen && (r1!.type === RoomType.Dining || r1!.type === RoomType.Living)) ||
          (r1!.type === RoomType.Kitchen && (r0!.type === RoomType.Dining || r0!.type === RoomType.Living)));
      const connectsPassagePair =
        !isMainEntry &&
        !isCrossUnitOrCommon &&
        Array.isArray(door.connectsRooms) &&
        door.connectsRooms.length >= 2 &&
        (isPassageRoomNode(door.connectsRooms[0]) && isPassageRoomNode(door.connectsRooms[1]) ||
          (isOpenCircNode(door.connectsRooms[0]) && isOpenCircNode(door.connectsRooms[1])));
      if (isExplicitOpenPassage || isKitchenToSocial || connectsPassagePair) {
        continue;
      }

      const matched = findHostWallForOpening(door.wallId, door.position);

      if (matched) {
        const { pascalWallId, hostWall } = matched;
        const doorId = toPascalId('door', door.id);
        const hx1 = safeNum(hostWall.startPoint?.x, 0);
        const hy1 = safeNum(hostWall.startPoint?.y, 0);
        const hx2 = safeNum(hostWall.endPoint?.x, 0);
        const hy2 = safeNum(hostWall.endPoint?.y, 0);
        const dx = (hx2 - hx1) / 1000;
        const dy = (hy2 - hy1) / 1000;
        const dpx = safeNum(door.position?.x, hx1);
        const dpy = safeNum(door.position?.y, hy1);
        const vx = (dpx - hx1) / 1000;
        const vy = (dpy - hy1) / 1000;
        const wallLen = Math.hypot(dx, dy);
        const rawS = wallLen > 0 ? (vx * dx + vy * dy) / wallLen : 0;
        const s = safeNum(rawS, 0);
        const doorWidthM = safeNum(door.width, 900) / 1000;
        const doorHeightM = safeNum(door.height, 2100) / 1000;
        const clampedS = wallLen > 0 ? Math.max(0.1, Math.min(Math.max(0.1, wallLen - doorWidthM - 0.1), s)) : 0;
        // Explicit centre coordinates already include the half-leaf offset.
        // Preserve them even when the wall axis was reversed by synthesis.
        const centerS = door.positionReference === 'CENTER' ? s : clampedS + doorWidthM / 2;

        const existingOnWall = placedDoorOffsetsByWall.get(pascalWallId) ?? [];
        if (existingOnWall.some(prevS => Math.abs(prevS - centerS) < 0.95)) {
          continue;
        }
        existingOnWall.push(centerS);
        placedDoorOffsetsByWall.set(pascalWallId, existingOnWall);

        let pascalDoorType: 'hinged' | 'double' | 'sliding' | 'pocket' | 'french' = 'hinged';
        let slidingStyle: 'patio' | 'bypass' | undefined = undefined;
        let leafCount: 1 | 2 = 1;
        let handleStyle: 'lever' | 'lever-curved' | 'knob' | 'bar' | 'plate' = 'lever';
        let segments: any[] = [
          { type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.012, panelInset: 0.04 },
        ];

        const cat = door.category ?? '';
        if (cat === 'balcony_sliding_glass' || door.type === DoorType.Sliding) {
          pascalDoorType = 'sliding';
          slidingStyle = 'patio';
          leafCount = 2;
          handleStyle = 'bar';
          segments = [
            { type: 'glass', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.01, panelInset: 0.04 },
          ];
        } else if (cat === 'french_double_glass') {
          pascalDoorType = 'french';
          leafCount = 2;
          handleStyle = 'lever';
          segments = [
            { type: 'glass', heightRatio: 0.76, columnRatios: [1, 1], dividerThickness: 0.025, panelDepth: 0.01, panelInset: 0.04 },
            { type: 'panel', heightRatio: 0.24, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.012, panelInset: 0.035 },
          ];
        } else if (cat === 'main_entry_double' || cat === 'interior_double' || door.type === DoorType.Double) {
          pascalDoorType = 'double';
          leafCount = 2;
          handleStyle = 'lever';
          segments = [
            { type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.012, panelInset: 0.04 },
          ];
        } else if (cat === 'bedroom_hinged') {
          pascalDoorType = 'hinged';
          leafCount = 1;
          handleStyle = 'lever';
          segments = [
            { type: 'panel', heightRatio: 0.45, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.01, panelInset: 0.04 },
            { type: 'panel', heightRatio: 0.55, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.01, panelInset: 0.04 },
          ];
        } else if (cat === 'pocket_sliding') {
          pascalDoorType = 'pocket';
          leafCount = 1;
          handleStyle = 'bar';
          segments = [
            { type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.012, panelInset: 0.04 },
          ];
        } else {
          // main_entry_single / default
          pascalDoorType = 'hinged';
          leafCount = 1;
          handleStyle = 'lever';
          segments = isMainEntry
            ? [
                { type: 'panel', heightRatio: 0.42, columnRatios: [1], dividerThickness: 0.035, panelDepth: 0.014, panelInset: 0.045 },
                { type: 'panel', heightRatio: 0.58, columnRatios: [1], dividerThickness: 0.035, panelDepth: 0.014, panelInset: 0.045 },
              ]
            : [
                { type: 'panel', heightRatio: 1, columnRatios: [1], dividerThickness: 0.03, panelDepth: 0.012, panelInset: 0.04 },
              ];
        }

        const wallThicknessM = safeNum(hostWall.thickness, 230) / 1000;

        const isGlassDoor = cat === 'balcony_sliding_glass' || cat === 'french_double_glass';
        const isMainTeakDoor = isMainEntry || door.width >= 1050;
        const doorSlots = isGlassDoor
          ? { panel: '#1F242B', frame: '#1F242B', glass: 'library:preset-glass-tinted', hardware: '#C8A96A' }
          : isMainTeakDoor
            ? { panel: '#734427', frame: '#2B1D14', hardware: '#D4AF37' }
            : { panel: '#DFD2C0', frame: '#4A3F36', hardware: '#C8A96A' };

        const isLivingEntry = isMainEntry && [r0, r1].some(room => room?.type === RoomType.Living);
        if (isLivingEntry) levelLivingEntries++;

        const doorNode = DoorNode.parse({
          id: doorId,
          name: `Door ${door.id}`,
          parentId: pascalWallId,
          wallId: pascalWallId,
          position: [safeNum(centerS, 0), safeNum(doorHeightM / 2, 1.05), 0],
          width: doorWidthM,
          height: doorHeightM,
          slots: doorSlots,
          doorCategory: 'interior',
          doorType: pascalDoorType,
          slidingStyle,
          leafCount,
          swingDirection: door.swingDirection === SwingDirection.Outward ? 'outward' : 'inward',
          frameThickness: 0.04,
          frameDepth: wallThicknessM,
          threshold: true,
          thresholdHeight: 0.02,
          casingFaceA: true,
          casingFaceB: true,
          casingWidth: 0.05,
          handle: true,
          handleStyle,
          segments,
          metadata: {
            canonicalId: door.id,
            isLivingEntry,
            category: door.category,
            doorType: door.type,
            swingDirection: door.swingDirection,
            connectsRooms: door.connectsRooms,
            ...(r0?.unitId || r1?.unitId ? { unitId: r0?.unitId ?? r1?.unitId } : {}),
            ...(door.style ? { doorStyle: door.style } : {}),
            ...(door.doorFinish ? { doorFinish: door.doorFinish } : {}),
            ...(door.doorHardware ? { doorHardware: door.doorHardware } : {}),
            ...(door.openAngleDeg !== undefined ? { openAngleDeg: door.openAngleDeg } : {}),
            ...(door.flipSwing !== undefined ? { flipSwing: door.flipSwing } : {}),
            ...(door.colorHex ? { colorHex: door.colorHex } : {}),
          },
        });

        nodes[doorId] = doorNode;
        wallChildrenMap.get(pascalWallId)?.push(doorId);
      } else {
        warnings.push(`Door ${door.id} references wall ${door.wallId} which was not found on floor ${floor.id}.`);
      }
    }

    // Windows
    for (const win of floor.windows) {
      const matched = findHostWallForOpening(win.wallId, win.position);

      if (matched) {
        const { pascalWallId, hostWall } = matched;
        const winId = toPascalId('window', win.id);
        const hx1 = safeNum(hostWall.startPoint?.x, 0);
        const hy1 = safeNum(hostWall.startPoint?.y, 0);
        const hx2 = safeNum(hostWall.endPoint?.x, 0);
        const hy2 = safeNum(hostWall.endPoint?.y, 0);
        const dx = (hx2 - hx1) / 1000;
        const dy = (hy2 - hy1) / 1000;
        const wpx = safeNum(win.position?.x, hx1);
        const wpy = safeNum(win.position?.y, hy1);
        const vx = (wpx - hx1) / 1000;
        const vy = (wpy - hy1) / 1000;
        const wallLen = Math.hypot(dx, dy);
        const rawS = wallLen > 0 ? (vx * dx + vy * dy) / wallLen : 0;
        const s = safeNum(rawS, 0);
        const winWidthM = safeNum(win.width, 1200) / 1000;
        const winHeightM = safeNum(win.height, 1200) / 1000;
        const clampedS = wallLen > 0 ? Math.max(0.1, Math.min(Math.max(0.1, wallLen - winWidthM - 0.1), s)) : 0;
        const centerS = win.positionReference === 'CENTER' ? s : clampedS + winWidthM / 2;
        const sillM = safeNum(win.sillHeight, 900) / 1000;

        const isCurvedPanoramic = win.category === 'curved_panoramic_glazing';
        const isFullHeightGlazing = isCurvedPanoramic || win.category === 'full_height_glazing';
        let pascalWinType: 'casement' | 'sliding' | 'fixed' | 'louvered' = 'casement';
        if (win.category === 'sliding_wide' || win.type === WindowType.Sliding) {
          pascalWinType = 'sliding';
        } else if (
          win.category === 'fixed_picture' ||
          isFullHeightGlazing ||
          win.type === WindowType.Fixed
        ) {
          pascalWinType = 'fixed';
        } else if (win.category === 'bath_ventilator' || win.type === WindowType.Ventilator) {
          pascalWinType = 'louvered';
        }

        if (isCurvedPanoramic) {
          curvedWindowCount++;
        }

        const isCornerWindow = win.kind === 'corner_window';
        const effectiveWinWidthM = isCurvedPanoramic && wallLen > 0.35
          ? (isCornerWindow ? winWidthM : Math.min(winWidthM, Math.max(0.45, wallLen - 0.14)))
          : winWidthM;
        const effectiveCenterS = isCornerWindow
          ? Math.max(effectiveWinWidthM / 2, Math.min(Math.max(effectiveWinWidthM / 2, wallLen - effectiveWinWidthM / 2), s))
          : isCurvedPanoramic && wallLen > 0.35
            ? wallLen / 2
            : centerS;
        const effectiveSillM = isCurvedPanoramic && !isCornerWindow ? Math.min(sillM, 0.12) : sillM;
        const effectiveWinHeightM = isFullHeightGlazing || isCornerWindow
          ? Math.min(winHeightM, Math.max(1.2, floorHeightM - effectiveSillM - 0.12))
          : winHeightM;

        const floorCenterXM = (floorSlabBox.minX + floorSlabBox.maxX) / 2;
        const floorCenterZM = (floorSlabBox.minZ + floorSlabBox.maxZ) / 2;
        const wallLenM = Math.max(0.1, wallLen);
        const wux = dx / wallLenM;
        const wuz = dy / wallLenM;
        const n1x = -wuz;
        const n1z = wux;
        const wMidX = (hx1 + hx2) / 2000;
        const wMidZ = (hy1 + hy2) / 2000;
        const outDot = n1x * (wMidX - floorCenterXM) + n1z * (wMidZ - floorCenterZM);
        const outNx = outDot >= 0 ? n1x : -n1x;
        const outNz = outDot >= 0 ? n1z : -n1z;
        const cardinalFacing: 'north' | 'south' | 'east' | 'west' =
          Math.abs(outNz) >= Math.abs(outNx)
            ? outNz >= 0
              ? 'south'
              : 'north'
            : outNx >= 0
              ? 'east'
              : 'west';
        const winRoom = win.roomId ? floorRoomMap.get(win.roomId) : undefined;
        const winWallUnitIds = (hostWall.roomIds ?? [])
          .map((rid) => floorRoomMap.get(rid)?.unitId)
          .filter((u): u is string => Boolean(u));
        const winUnitId = winRoom?.unitId ?? winWallUnitIds[0];

        const winNode = WindowNode.parse({
          id: winId,
          name: `Window ${win.id}`,
          parentId: pascalWallId,
          wallId: pascalWallId,
          position: [safeNum(effectiveCenterS, 0), safeNum(effectiveSillM + effectiveWinHeightM / 2, 1.5), 0],
          width: effectiveWinWidthM,
          height: effectiveWinHeightM,
          sillHeight: safeNum(effectiveSillM, 0.9),
          windowType: pascalWinType,
          slots: {
            frame: '#1F242B',
            glass: 'library:preset-glass-tinted',
            sill: '#363C44',
            hardware: '#1F242B',
          },
          frameThickness: isFullHeightGlazing || isCornerWindow ? 0.05 : 0.04,
          ...(isFullHeightGlazing || isCornerWindow
            ? {
                sashGrid: true,
                columnRatios: [1, 1],
                rowRatios: [0.76, 0.24],
                columnDividerThickness: 0.045,
                rowDividerThickness: 0.045,
              }
            : {}),
          sill: !isCurvedPanoramic && !isCornerWindow,
          casingFaceA: !isCornerWindow,
          casingFaceB: !isCornerWindow,
          casingWidth: 0.05,
          metadata: {
            canonicalId: win.id,
            category: win.category,
            windowType: win.type,
            roomId: win.roomId,
            ...(winUnitId ? { unitId: winUnitId } : {}),
            cardinalFacing,
            sillHeightMm: win.sillHeightMm,
            curveGroupId: win.curveGroupId,
            ...(win.kind ? { kind: win.kind } : {}),
            ...(win.cornerStyle ? { cornerStyle: win.cornerStyle } : {}),
            ...(win.cornerPoint ? { cornerPoint: win.cornerPoint } : {}),
            ...(win.legAEnd ? { legAEnd: win.legAEnd } : {}),
            ...(win.legBEnd ? { legBEnd: win.legBEnd } : {}),
            ...(win.legAMm ? { legAMm: win.legAMm } : {}),
            ...(win.legBMm ? { legBMm: win.legBMm } : {}),
            ...(win.curveRadiusMm ? { curveRadiusMm: win.curveRadiusMm } : {}),
            ...(win.style ? { windowStyle: win.style } : {}),
            ...(win.windowFrameFinish ? { windowFrameFinish: win.windowFrameFinish } : {}),
            ...(win.windowGlassTint ? { windowGlassTint: win.windowGlassTint } : {}),
            ...(win.windowMullions !== undefined ? { windowMullions: win.windowMullions } : {}),
            ...(win.colorHex ? { colorHex: win.colorHex } : {}),
          },
        });

        nodes[winId] = winNode;
        wallChildrenMap.get(pascalWallId)?.push(winId);
      } else {
        warnings.push(`Window ${win.id} references wall ${win.wallId} which was not found on floor ${floor.id}.`);
      }
    }

    // Open-to-sky room walls are part of the exterior shell in the stacked viewer.
    const openCourtIds = new Set(floor.rooms.filter(room => room.tags?.some(tag => tag.startsWith('ots-arm:'))).map(room => room.id));
    const openCourtFacades = new Set((floor.walls ?? []).filter(wall =>
      wall.boundaryRole === 'FULL_HEIGHT_WALL'
      && wall.roomIds?.some(id => openCourtIds.has(id))
      && wall.roomIds?.some(id => !openCourtIds.has(id)),
    ).map(wall => wall.id));
    // Walls node creation
    for (const wall of synthesizedWalls) {
      const wallId = toPascalId('wall', wall.id);
      const children = wallChildrenMap.get(wallId) ?? [];

      const wallUseStr: string = wall.canonicalWallId && openCourtFacades.has(wall.canonicalWallId)
        ? 'EXTERNAL' : wall.wallUse;
      const isRoofParapet = wallUseStr === 'PARAPET' || wall.id.includes('_parapet_');
      const isBalconyWall =
        wallUseStr === 'BALCONY' ||
        isRoofParapet ||
        ((wall.roomIds?.some(rId => {
          const r = floor.rooms?.find(rm => rm.id === rId);
          return r && r.type === RoomType.Balcony;
        })) && wallUseStr === 'EXTERNAL');

      const hasWindowChildren = children.some(cid => nodes[cid]?.type === 'window');
      const isGlassBalustrade = isBalconyWall && (!isRoofParapet || wall.wallCurve === 'arc_chord') && !hasWindowChildren;

      if (wall.wallCurve === 'arc_chord') {
        curvedWallCount++;
      }

      const wallHeightM = isGlassBalustrade
        ? 1.05
        : wall.heightMm
          ? safeNum(wall.heightMm, floorHeightM * 1000) / 1000
          : isBalconyWall ? 1.05 : floorHeightM;
      const wallThicknessM = isGlassBalustrade ? 0.08 : isBalconyWall ? 0.18 : safeNum(wall.thickness, 230) / 1000;
      const isStiltFloor = floor.floorUse === 'STILT_PARKING' || /STILT/i.test(floor.name);
      const isExternalWall = wallUseStr === 'EXTERNAL' || wallUseStr === 'PARAPET' || wallUseStr === 'BALCONY';
      const exteriorColor = isBalconyWall
        ? '#EAE4DA'
        : isStiltFloor
          ? '#4B5159'
          : '#EAE4DA';
      const hasLivingOrMaster = wall.roomIds?.some((rId) => {
        const r = floor.rooms?.find((rm) => rm.id === rId);
        return r && (r.type === RoomType.Living || /master/i.test(r.name));
      });
      const interiorColor = isExternalWall ? '#F4F0E8' : hasLivingOrMaster ? '#EDE7DC' : '#F4F0E8';

      const wallNode = WallNode.parse({
        id: wallId,
        name: isGlassBalustrade
          ? `Glass Balustrade ${wall.id}`
          : isBalconyWall
            ? `Parapet ${wall.id}`
            : (wall.isSynthesized ? `Partition ${wall.id}` : `Wall ${wall.id}`),
        parentId: levelId,
        start: [safeNum(wall.startPoint.x) / 1000, safeNum(wall.startPoint.y) / 1000],
        end: [safeNum(wall.endPoint.x) / 1000, safeNum(wall.endPoint.y) / 1000],
        thickness: wallThicknessM,
        height: wallHeightM,
        frontSide: isExternalWall ? 'exterior' : 'interior',
        backSide: 'interior',
        ...(isGlassBalustrade
          ? {
              wallType: 'railing' as const,
              railing: {
                style: 'glass' as const,
                postSpacing: 1.4,
                postSize: 0.035,
                infillSize: 0.014,
                infillGap: 0.02,
                bottomClearance: 0.04,
                cap: true,
              },
              slots: {
                'railing-frame': '#1F242B',
                'railing-infill': 'library:preset-glass',
              },
            }
          : {
              exteriorMaterial: {
                properties: { color: exteriorColor, roughness: 0.80, metalness: 0.02 },
              },
              interiorMaterial: {
                properties: { color: interiorColor, roughness: 0.86, metalness: 0.0 },
              },
              material: {
                properties: { color: isExternalWall ? exteriorColor : interiorColor, roughness: 0.82, metalness: 0.02 },
              },
            }),
        children,
        metadata: {
          canonicalId: wall.canonicalWallId ?? wall.id,
          wallUse: wallUseStr,
          roomIds: wall.roomIds,
          unitIds: [...new Set((wall.roomIds ?? []).map((rid) => floorRoomMap.get(rid)?.unitId).filter((u): u is string => Boolean(u)))],
          isSynthesized: wall.isSynthesized,
          isBalconyRailing: isBalconyWall,
          isGlassBalustrade,
          fullHeightM: wallHeightM,
          wallCurve: wall.wallCurve,
          arcGroupId: wall.arcGroupId,
          curveRadiusMm: wall.curveRadiusMm,
        },
      });

      nodes[wallId] = wallNode;
      levelChildren.push(wallId);
    }

    // 2e. Columns
    if (floor.columns) {
      for (const col of floor.columns) {
        const colId = toPascalId('column', col.id);
        const colWidthM = safeNum(col.width, 300) / 1000;
        const colDepthM = safeNum(col.depth, 300) / 1000;

        const colNode = ColumnNode.parse({
          id: colId,
          name: `Column ${col.id}`,
          parentId: levelId,
          position: [safeNum(col.position.x) / 1000, 0, safeNum(col.position.y) / 1000],
          width: colWidthM,
          depth: colDepthM,
          height: floorHeightM,
          crossSection: 'rectangular',
          metadata: {
            canonicalId: col.id,
            isStructural: col.isStructural,
            gridReference: col.gridReference,
          },
        });

        nodes[colId] = colNode;
        levelChildren.push(colId);
      }
    }

    // 2f. Stairs (mapped to real native Pascal StairNode + StairSegmentNode assemblies, strictly clamped inside stairRoom)
    if (floor.stairs && floor.stairs.length > 0) {
      for (const stair of floor.stairs) {
        const stairId = toPascalId('stair', stair.id);
        const { box: clampedBox, roomBox } = resolveClampedStairBoxM(stair, floor, floorSlabBox);
        const rawSpanX = clampedBox.maxX - clampedBox.minX;
        const rawSpanZ = clampedBox.maxZ - clampedBox.minZ;
        const insetM = Math.min(0.05, Math.max(0.02, Math.min(rawSpanX, rawSpanZ) * 0.03));
        const cMinX = clampedBox.minX + insetM;
        const cMaxX = clampedBox.maxX - insetM;
        const cMinZ = clampedBox.minZ + insetM;
        const cMaxZ = clampedBox.maxZ - insetM;
        const spanX = Math.max(0.6, cMaxX - cMinX);
        const spanZ = Math.max(0.6, cMaxZ - cMinZ);

        // Orient flights along the longer axis of the stairwell
        const alongZ = spanZ >= spanX;
        const runSpan = alongZ ? spanZ : spanX;
        const crossSpan = alongZ ? spanX : spanZ;
        const stairRot = alongZ ? 0 : Math.PI / 2;

        const riserCount = Math.max(4, Math.round(safeNum(stair.riserCount, 18)));
        const staircaseStyleId = building.metadata?.staircaseStyleId ?? 'dog_legged_rcc';
        const stairChildren: string[] = [];
        const useStraightSingleFlight =
          staircaseStyleId === 'straight_floating' ||
          staircaseStyleId === 'spiral_steel' ||
          staircaseStyleId === 'curved_helical';
        const useDogLeg = !useStraightSingleFlight && stair.type !== 'straight' && crossSpan >= 1.75 && runSpan >= 2.2;
        const pascalStairType: 'straight' | 'curved' | 'spiral' =
          staircaseStyleId === 'curved_helical'
            ? 'curved'
            : staircaseStyleId === 'spiral_steel'
              ? 'spiral'
              : 'straight';
        const pascalRailingStyle: 'balusters' | 'cable' | 'glass' | 'metal' =
          staircaseStyleId === 'open_well_u'
            ? 'cable'
            : staircaseStyleId === 'l_quarter_turn'
              ? 'balusters'
              : staircaseStyleId === 'spiral_steel' || staircaseStyleId === 'scissor_fire_highrise'
                ? 'metal'
                : 'glass';

        let stairPosX = cMinX;
        let stairPosZ = cMinZ;
        let stairWidthProp = crossSpan;

        interface SegmentSpec {
          w: number;
          l: number;
          rot: number;
          px: number;
          pz: number;
        }
        const segSpecs: SegmentSpec[] = [];

        if (useDogLeg) {
          const halfRisers = Math.max(2, Math.floor(riserCount / 2));
          const maxFlightRisers = Math.max(halfRisers, riserCount - halfRisers);
          const wellGapM = staircaseStyleId === 'open_well_u' ? Math.min(0.45, crossSpan * 0.2) : 0;
          const flightWidth = Math.max(0.75, (crossSpan - wellGapM) / 2);
          const landingDepth = Math.min(
            flightWidth * 1.1,
            Math.max(0.85, runSpan * 0.28),
            Math.max(0.6, runSpan - 1.1),
          );
          const maxFlightLen = Math.max(0.8, runSpan - landingDepth);
          const desiredTread = Math.min(0.28, Math.max(0.20, maxFlightLen / maxFlightRisers));
          const flightLength = Math.min(maxFlightLen, Math.max(0.8, maxFlightRisers * desiredTread));
          const runOffset = Math.max(0, (runSpan - (flightLength + landingDepth)) / 2);
          const midHeight = floorHeightM * (halfRisers / riserCount);

          if (alongZ) {
            stairPosX = cMinX + flightWidth / 2;
            stairPosZ = cMinZ + runOffset;
          } else {
            stairPosX = cMinX + runOffset;
            stairPosZ = cMaxZ - flightWidth / 2;
          }
          stairWidthProp = flightWidth;

          const flight1Id = toPascalId('sseg', `${stair.id}_fl1`);
          nodes[flight1Id] = StairSegmentNode.parse({
            id: flight1Id,
            name: `${stair.id} Flight 1`,
            parentId: stairId,
            position: [0, 0, 0],
            rotation: 0,
            attachmentSide: 'front',
            width: flightWidth,
            length: flightLength,
            height: midHeight,
            stepCount: halfRisers,
            segmentType: 'stair',
          });
          stairChildren.push(flight1Id);
          segSpecs.push({ w: flightWidth, l: flightLength, rot: 0, px: 0, pz: 0 });

          const land1Id = toPascalId('sseg', `${stair.id}_land1`);
          nodes[land1Id] = StairSegmentNode.parse({
            id: land1Id,
            name: `${stair.id} Landing 1`,
            parentId: stairId,
            position: [0, 0, 0],
            rotation: 0,
            attachmentSide: 'front',
            width: flightWidth + wellGapM * 0.5,
            length: landingDepth,
            height: 0,
            thickness: 0.18,
            segmentType: 'landing',
          });
          stairChildren.push(land1Id);
          segSpecs.push({ w: flightWidth + wellGapM * 0.5, l: landingDepth, rot: 0, px: 0, pz: flightLength });

          const land2Id = toPascalId('sseg', `${stair.id}_land2`);
          nodes[land2Id] = StairSegmentNode.parse({
            id: land2Id,
            name: `${stair.id} Landing 2`,
            parentId: stairId,
            position: [0, 0, 0],
            rotation: 0,
            attachmentSide: 'left',
            width: landingDepth,
            length: flightWidth + wellGapM * 0.5,
            height: 0,
            thickness: 0.18,
            segmentType: 'landing',
          });
          stairChildren.push(land2Id);
          segSpecs.push({ w: landingDepth, l: flightWidth + wellGapM * 0.5, rot: Math.PI / 2, px: flightWidth / 2, pz: flightLength + landingDepth / 2 });

          const flight2Id = toPascalId('sseg', `${stair.id}_fl2`);
          const fl2Attach = staircaseStyleId === 'l_quarter_turn' ? 'front' : 'left';
          nodes[flight2Id] = StairSegmentNode.parse({
            id: flight2Id,
            name: `${stair.id} Flight 2`,
            parentId: stairId,
            position: [0, 0, 0],
            rotation: 0,
            attachmentSide: fl2Attach,
            width: flightWidth,
            length: flightLength,
            height: floorHeightM - midHeight,
            stepCount: riserCount - halfRisers,
            segmentType: 'stair',
          });
          stairChildren.push(flight2Id);
          segSpecs.push({ w: flightWidth, l: flightLength, rot: fl2Attach === 'front' ? Math.PI / 2 : Math.PI, px: flightWidth + wellGapM, pz: flightLength });
        } else {
          const treadDepth = Math.min(0.28, Math.max(0.20, runSpan / riserCount));
          const flightLength = Math.min(runSpan, Math.max(0.8, riserCount * treadDepth));
          const runOffset = Math.max(0, (runSpan - flightLength) / 2);

          if (alongZ) {
            stairPosX = cMinX + crossSpan / 2;
            stairPosZ = cMinZ + runOffset;
          } else {
            stairPosX = cMinX + runOffset;
            stairPosZ = cMinZ + crossSpan / 2;
          }
          stairWidthProp = crossSpan;

          const flight1Id = toPascalId('sseg', `${stair.id}_fl1`);
          nodes[flight1Id] = StairSegmentNode.parse({
            id: flight1Id,
            name: `${stair.id} Flight 1`,
            parentId: stairId,
            position: [0, 0, 0],
            rotation: 0,
            attachmentSide: 'front',
            width: crossSpan,
            length: flightLength,
            height: floorHeightM,
            stepCount: riserCount,
            fillToFloor: staircaseStyleId !== 'straight_floating',
            segmentType: 'stair',
          });
          stairChildren.push(flight1Id);
          segSpecs.push({ w: crossSpan, l: flightLength, rot: 0, px: 0, pz: 0 });
        }

        // Verify analytical world AABB against roomBox (target: 0mm overhang)
        let wMinX = Infinity, wMaxX = -Infinity, wMinZ = Infinity, wMaxZ = -Infinity;
        for (const seg of segSpecs) {
          const hw = seg.w / 2;
          const corners: [number, number][] = [
            [-hw, 0], [hw, 0], [hw, seg.l], [-hw, seg.l],
          ];
          for (const [cx, cz] of corners) {
            const [rx, rz] = rotateXZStair(cx, cz, seg.rot);
            const [wx, wz] = rotateXZStair(seg.px + rx, seg.pz + rz, stairRot);
            wMinX = Math.min(wMinX, stairPosX + wx);
            wMaxX = Math.max(wMaxX, stairPosX + wx);
            wMinZ = Math.min(wMinZ, stairPosZ + wz);
            wMaxZ = Math.max(wMaxZ, stairPosZ + wz);
          }
        }
        const overhangM = Math.max(
          0,
          roomBox.minX - wMinX,
          wMaxX - roomBox.maxX,
          roomBox.minZ - wMinZ,
          wMaxZ - roomBox.maxZ,
        );
        const stairOverhangMm = Math.round(overhangM * 1000);
        if (stairOverhangMm > maxStairOverhangMm) maxStairOverhangMm = stairOverhangMm;

        const stairNode = StairNode.parse({
          id: stairId,
          name: `Staircase ${stair.id}`,
          parentId: levelId,
          position: [stairPosX, 0, stairPosZ],
          rotation: stairRot,
          width: stairWidthProp,
          totalRise: floorHeightM,
          stairType: pascalStairType,
          stepCount: riserCount,
          railingMode: 'both',
          railingStyle: pascalRailingStyle,
          treadMaterial: { properties: { color: '#B78C5F', roughness: 0.45, metalness: 0.04 } },
          sideMaterial: { properties: { color: '#363C44', roughness: 0.55, metalness: 0.15 } },
          railingMaterial: { properties: { color: '#1F242B', roughness: 0.3, metalness: 0.7 } },
          children: stairChildren,
          metadata: {
            canonicalId: stair.id,
            stairType: stair.type,
            staircaseStyleId,
            risers: riserCount,
            treadDepthMm: stair.treadDepth ?? 250,
            connectsFloors: stair.connectsFloors,
            verticalCoreId: stair.verticalCoreId,
            stairOverhangMm,
            clampedBoundsM: [wMinX, wMinZ, wMaxX, wMaxZ],
          },
        });

        nodes[stairId] = stairNode;
        levelChildren.push(stairId);
      }
    }

    // 2f. Interior Furniture & Lighting Items (ItemNode) + CeilingNode (§Stage B2)
    const ceilingId = toPascalId('ceiling', `${floor.id}_clg`);
    const ceilingChildren: string[] = [];

    const floorFurniture: readonly CanonicalFurnitureItem[] = floor.furniture ?? [];
    for (const item of floorFurniture) {
      const itemId = toPascalId('item', item.id);
      const isCeiling = item.mountType === 'ceiling';
      const resolvedKind = resolveFurnitureAssetKind(item as any);
      const xM = safeNum(item.xMm, item.positionMm?.x ?? 0) / 1000;
      const yM = safeNum(item.yMm, item.positionMm?.y ?? 0) / 1000;
      const isRug = resolvedKind === 'area_rug';
      const defaultElev = isCeiling
        ? Math.max(2200, (floor.floorHeight ?? 3000) - (item.heightMm ?? 320))
        : isRug
          ? Math.round(FLOOR_ELEVATION_LAYERS_M.rug * 1000)
          : 0;
      const rawElevMm = safeNum(item.elevationMm, item.positionMm?.z ?? defaultElev);
      const elevationM = isRug ? Math.max(FLOOR_ELEVATION_LAYERS_M.rug, rawElevMm / 1000) : rawElevMm / 1000;
      const rawWM = safeNum(item.widthMm, item.dimensionsMm?.width ?? 1000) / 1000;
      const rawDM = safeNum(item.depthMm, item.dimensionsMm?.depth ?? 800) / 1000;
      const hM = safeNum(item.heightMm, item.dimensionsMm?.height ?? 800) / 1000;
      const scaleFactor = safeNum(item.scaleFactor, 1);
      const rawRotDeg = safeNum(item.rotationDeg, 0);
      const origRot90 = Math.abs(Math.round(rawRotDeg / 90) % 2) === 1;
      // interior-furnishing-engine pre-swaps widthMm/depthMm for 90°/270° rotated items; restore unrotated local [W, D]
      const wM = resolvedKind === 'tv_console' ? Math.max(rawWM, rawDM) : (origRot90 ? rawDM : rawWM);
      const dM = resolvedKind === 'tv_console' ? Math.min(rawWM, rawDM) : (origRot90 ? rawWM : rawDM);
      let rotRad = ((rawRotDeg * Math.PI) / 180);

      // Ensure TV Feature Wall faces strictly orthogonally toward the room's primary sofa (0, ±PI/2, PI)
      if (resolvedKind === 'tv_console') {
        const roomSofa = floorFurniture.find((other) => {
          const ok = resolveFurnitureAssetKind(other as any);
          return (
            (ok === 'sofa_3seater' || ok === 'sofa_2seater' || ok === 'sofa_l_sectional') &&
            (!item.roomId || other.roomId === item.roomId)
          );
        });
        if (roomSofa) {
          const sxM = (safeNum(roomSofa.xMm, roomSofa.positionMm?.x ?? 0) + safeNum(roomSofa.widthMm, 1800) / 2) / 1000;
          const syM = (safeNum(roomSofa.yMm, roomSofa.positionMm?.y ?? 0) + safeNum(roomSofa.depthMm, 850) / 2) / 1000;
          const txCenter = xM + rawWM / 2;
          const tyCenter = yM + rawDM / 2;
          const dxSofa = sxM - txCenter;
          const dzSofa = syM - tyCenter;
          rotRad = Math.abs(dxSofa) > Math.abs(dzSofa)
            ? (dxSofa >= 0 ? Math.PI / 2 : -Math.PI / 2)
            : (dzSofa >= 0 ? 0 : Math.PI);
        } else {
          rotRad = Math.round(rotRad / (Math.PI / 2)) * (Math.PI / 2);
        }
      }

      // Stage T: Clamp floor/wall furniture strictly inside owning room inner walls (>= 80mm clearance)
      let posCenterX = xM + rawWM / 2;
      let posCenterZ = yM + rawDM / 2;
      const owningRoom = item.roomId ? floorRoomMap.get(item.roomId) : undefined;
      if (owningRoom && !isCeiling) {
        const rb = roomBoundsM(owningRoom);
        const effHalfX = (Math.abs(Math.cos(rotRad)) * wM + Math.abs(Math.sin(rotRad)) * dM) * 0.5 * scaleFactor;
        const effHalfZ = (Math.abs(Math.sin(rotRad)) * wM + Math.abs(Math.cos(rotRad)) * dM) * 0.5 * scaleFactor;
        const pad = 0.08;
        const minCX = rb.minX + pad + effHalfX;
        const maxCX = rb.maxX - pad - effHalfX;
        const minCZ = rb.minZ + pad + effHalfZ;
        const maxCZ = rb.maxZ - pad - effHalfZ;
        posCenterX = minCX <= maxCX ? Math.max(minCX, Math.min(maxCX, posCenterX)) : (rb.minX + rb.maxX) / 2;
        posCenterZ = minCZ <= maxCZ ? Math.max(minCZ, Math.min(maxCZ, posCenterZ)) : (rb.minZ + rb.maxZ) / 2;
      }

      const parentId = isCeiling ? ceilingId : levelId;

      const itemNode = ItemNode.parse({
        id: itemId,
        name: item.label ?? String(resolvedKind).replace(/_/g, ' '),
        parentId,
        position: [posCenterX, elevationM, posCenterZ],
        rotation: [0, rotRad, 0],
        scale: [scaleFactor, scaleFactor, scaleFactor],
        asset: {
          id: resolvedKind,
          category: item.category ?? 'furniture',
          name: item.label ?? String(resolvedKind).replace(/_/g, ' '),
          thumbnail: '',
          src: `/pascal-studio/assets/furniture/${resolvedKind}.glb`,
          dimensions: [wM, hM, dM],
          attachTo: isCeiling ? 'ceiling' : item.mountType === 'wall' ? 'wall' : undefined,
          source: 'library',
        },
        children: [],
        metadata: {
          canonicalItemId: item.id,
          canonicalRoomId: item.roomId,
          ...(owningRoom?.unitId ? { unitId: owningRoom.unitId } : {}),
          kind: resolvedKind,
          rawKind: item.kind ?? (item as any).type,
          category: item.category,
          mountType: item.mountType,
          rotationDeg: item.rotationDeg,
          elevationMm: item.elevationMm,
          locked: item.locked,
          ...(item.styleId ? { styleId: item.styleId } : {}),
          ...(item.furnitureFinish ? { furnitureFinish: item.furnitureFinish } : {}),
          ...(item.color ? { color: item.color } : {}),
          ...(item.scaleFactor !== undefined ? { scaleFactor: item.scaleFactor } : {}),
        },
      });

      nodes[itemId] = itemNode;
      if (isCeiling) {
        ceilingChildren.push(itemId);
      } else {
        levelChildren.push(itemId);
      }
    }

    if (slabPoints.length >= 3) {
      const ceilingPolygon: [number, number][] = slabPoints.map((p) => [p[0], p[1]]);
      const ceilingHoles: [number, number][][] = [];
      const hasNextFloor = building.floors.some(f => f.level === floor.level + 1);
      const ascendingStairs = floor.stairs ?? [];
      if (hasNextFloor && ascendingStairs.length > 0) {
        for (const st of ascendingStairs) {
          const { box: stBox } = resolveClampedStairBoxM(st, floor, floorSlabBox);
          ceilingHoles.push([
            [stBox.minX, stBox.minZ],
            [stBox.maxX, stBox.minZ],
            [stBox.maxX, stBox.maxZ],
            [stBox.minX, stBox.maxZ],
          ]);
        }
      }

      const ceilingNode = CeilingNode.parse({
        id: ceilingId,
        name: `${floor.name} Ceiling`,
        parentId: levelId,
        polygon: ceilingPolygon,
        holes: ceilingHoles.length > 0 ? ceilingHoles : undefined,
        height: floorHeightM,
        children: ceilingChildren,
        metadata: {
          floorId: floor.id,
          level: floor.level,
        },
      });

      nodes[ceilingId] = ceilingNode;
      levelChildren.push(ceilingId);
    }

    // 2g. Level Node Creation
    if (floor.apartmentUnits?.length) residentialEntryCounts.push(levelLivingEntries);
    const levelNode = LevelNode.parse({
      id: levelId,
      name: floor.name,
      parentId: buildingId,
      level: floor.level,
      baseElevation: storeyOffsetM,
      height: floorHeightM,
      children: levelChildren,
      metadata: {
        floorId: floor.id,
        level: floor.level,
        floorUse: floor.floorUse,
        units: floorUnitsSummary,
      },
    });

    nodes[levelId] = levelNode;
  }

  // Compute 3D bounding box across all walls and slabs
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const node of Object.values(nodes)) {
    if (node.type === 'wall' && 'start' in node && 'end' in node) {
      const w = node as any;
      minX = Math.min(minX, safeNum(w.start[0]), safeNum(w.end[0]));
      maxX = Math.max(maxX, safeNum(w.start[0]), safeNum(w.end[0]));
      minY = Math.min(minY, safeNum(w.start[1]), safeNum(w.end[1]));
      maxY = Math.max(maxY, safeNum(w.start[1]), safeNum(w.end[1]));
    } else if (node.type === 'slab' && 'polygon' in node) {
      const s = node as any;
      for (const pt of s.polygon ?? []) {
        minX = Math.min(minX, safeNum(pt[0]));
        maxX = Math.max(maxX, safeNum(pt[0]));
        minY = Math.min(minY, safeNum(pt[1]));
        maxY = Math.max(maxY, safeNum(pt[1]));
      }
    }
  }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 30; minY = 0; maxY = 25; }

  const buildingShape =
    building.floors.find(f => f.buildingShape)?.buildingShape ??
    building.metadata?.generationBrief?.buildingShape ??
    'rectangular';

  // 3. Building Node
  const buildingNode = BuildingNode.parse({
    id: buildingId,
    name: building.name,
    parentId: siteId,
    groundLevelId,
    children: levelIds,
    metadata: {
      canonicalId: building.id,
      projectId: building.projectId,
      version: building.version,
      buildingShape,
      units: allBuildingUnits,
      floorElevationLayersM: FLOOR_ELEVATION_LAYERS_M,
      floorElevationSeparationMm: FLOOR_ELEVATION_SEPARATION_MM,
      ...(building.metadata?.interiorTheme ? { interiorTheme: building.metadata.interiorTheme } : {}),
      ...(building.metadata?.buildingStyleId ? { buildingStyleId: building.metadata.buildingStyleId } : {}),
      rampEntry: basementRampEntry(building),
      parkingBays: canonicalParkingBays(building),
      roofPads: roofAmenityPads(building),
      roofElevationM: (building.floors.find(f=>f.floorUse==='ROOF')?.elevationMm ?? 0)/1000,
      ...(building.metadata?.siteConfig ? { siteConfig: building.metadata.siteConfig } : {}),
      ...(building.metadata?.exteriorFacadeConfig ? { exteriorFacadeConfig: building.metadata.exteriorFacadeConfig } : {}),
      plotWidthM: safeNum(building.site?.plotWidth, (maxX - minX) * 1000) / 1000,
      plotDepthM: safeNum(building.site?.plotDepth, (maxY - minY) * 1000) / 1000,
      diagnostics: {
        livingEntryDoorCount: residentialEntryCounts.length ? Math.min(...residentialEntryCounts) : 0,
        stairOverhangMm: maxStairOverhangMm,
        buildingShape,
        curvedWallCount,
        curvedWindowCount,
        courtyardCount,
      },
      bounds: {
        min: [minX, 0, minY],
        max: [maxX, runningElevation, maxY],
      },
      camera: {
        target: [(minX + maxX) / 2, runningElevation / 2, (minY + maxY) / 2],
        distance: Math.max(maxX - minX, maxY - minY, runningElevation) * 1.56,
      },
    },
  });
  nodes[buildingId] = buildingNode;

  // 4. Site Node (visible: false hides Pascal's flat cream groundGeometry so terrain has zero white holes)
  const siteNode = SiteNode.parse({
    id: siteId,
    name: building.site?.id ?? 'Site',
    visible: false,
    polygon: {
      type: 'polygon',
      points: sitePoints,
    },
    children: [buildingId],
    metadata: siteMetadata,
  });
  nodes[siteId] = siteNode;

  return {
    scene: {
      nodes,
      rootNodeIds: [siteId],
    },
    warnings,
  };
}
