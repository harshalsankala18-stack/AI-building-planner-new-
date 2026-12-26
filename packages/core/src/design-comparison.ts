import { residentialGraph, intentProblem } from './models/layout-intent';
import { measureCrescentBays } from './models/measure-crescent';
import type { Building } from './types/building';
import type { MultiSheetApartmentConfig } from './types/multi-sheet-apartment';

export interface DesignSignature {
  readonly dwellings?:ReturnType<typeof residentialGraph>;
  readonly edges: readonly string[];
  readonly zones: readonly string[];
  readonly cores: readonly string[];
  readonly coreGroups: number;
}

/** Use semantic graph neighbourhoods and distances in the finished model.
 * Identifiers locate nodes but cannot make two arrangements different. */
export function designSignature(b: Building): DesignSignature {
  const f = b.floors.find((v) => v.apartmentUnits?.length);
  if (!f) throw new Error('Missing residential floor');
  const rooms = new Map(f.rooms.map((r) => [r.id, r]));
  const units = new Map(f.apartmentUnits!.map((u) => [u.id, u.unitType]));
  const neighbors = new Map<string, Set<string>>();
  const edges: string[] = [];
  for (const d of f.doors) {
    const [a, c] = d.connectsRooms;
    const p = rooms.get(a),
      q = rooms.get(c);
    if (!p || !q) continue;
    const types = [p, q].map((r) => (units.get(r.unitId ?? '') ?? 'common') + '/' + r.type);
    edges.push(types.sort().join('|'));
    for (const [i, j] of [
      [p, q],
      [q, p],
    ] as const) {
      const set = neighbors.get(i.id) ?? new Set<string>();
      set.add(j.type);
      neighbors.set(i.id, set);
    }
  }
  const zones = f.rooms
    .filter((r) => r.unitId)
    .map((r) =>
      [units.get(r.unitId!), r.type, r.planningZone, ...Array.from(neighbors.get(r.id) ?? []).sort()].join(
        '/',
      ),
    );
  const stairs = f.rooms.filter((r) => r.type === 'staircase' || r.type === 'lift');
  const cores = stairs.map(
    (r) =>
      r.type +
      '/' +
      stairs
        .filter((s) => s !== r)
        .map((s) =>
          Math.round(
            Math.hypot(s.x + s.width / 2 - r.x - r.width / 2, s.y + s.height / 2 - r.y - r.height / 2) / 2500,
          ),
        )
        .sort()
        .join(','),
  );
  // Connected components of touching lift/stair enclosures distinguish a
  // central arrival from separated arrival points without using tower labels.
  const left = new Set(stairs);
  let coreGroups = 0;
  while (left.size) {
    coreGroups++;
    const queue = [left.values().next().value!];
    while (queue.length) {
      const room = queue.pop()!;
      if (!left.delete(room)) continue;
      for (const other of left)
        if (f.walls.some((w) => w.roomIds.includes(room.id) && w.roomIds.includes(other.id)))
          queue.push(other);
    }
  }
  return { dwellings:residentialGraph(b),edges: edges.sort(), zones: zones.sort(), cores: cores.sort(), coreGroups };
}

function distance(a: readonly string[], b: readonly string[]) {
  const counts = new Map<string, number>();
  for (const key of a) counts.set(key, (counts.get(key) ?? 0) + 1);
  let common = 0;
  for (const key of b)
    if (counts.get(key)) {
      common++;
      counts.set(key, counts.get(key)! - 1);
    }
  return a.length + b.length ? 1 - (2 * common) / (a.length + b.length) : 0;
}

export function compareDesigns(a: DesignSignature, b: DesignSignature) {
  const adjacency = distance(a.edges, b.edges),
    zoning = distance(a.zones, b.zones),
    core = distance(a.cores, b.cores);
  // Core shifts supported only when the access graph also changed, avoiding bin jitter.
  return {
    adjacency,
    zoning,
    core,
    distinct:
      adjacency >= 0.18 ||
      zoning >= 0.25 ||
      (core >= 0.5 && (adjacency > 0.05 || a.coreGroups !== b.coreGroups)),
  };
}

export function previewRejection(config: MultiSheetApartmentConfig, b: Building, valid: boolean) {
  if (!valid) return 'Geometry or validation failed';
  const mismatch=intentProblem(config,b);
  if(mismatch)return mismatch;
  const floors = b.floors.filter((f) => f.apartmentUnits?.length);
  if (!floors.length || floors.length !== config.numTypicalFloors) return 'Residential stack mismatch';
  if (floors.some((f) => f.buildingShape !== config.buildingShape)) return 'Family changed';
  const expected = config.units
    ?.map((u) => u.bhkType)
    .sort()
    .join();
  for (const f of floors) {
    if (
      f.apartmentUnits!.length !== config.flatsPerFloor ||
      (expected &&
        f
          .apartmentUnits!.map((u) => u.unitType)
          .sort()
          .join() !== expected)
    )
      return 'Flat programme changed';
    if (config.buildingShape === 'curved_arc') {
      const fit = measureCrescentBays(f);
      if (!fit || fit.maxChordErrorMm > 10) return 'Missing curved residential bays or excessive chord error';
      const runs = f.boundary.points.filter((p, i, a) => {
        const next = a[(i + 1) % a.length]!;
        return Math.min(Math.abs(next.x - p.x), Math.abs(next.y - p.y)) > 1;
      });
      if (runs.length < 8 || !f.rooms.some((r) => r.type === 'corridor' && r.boundary.points.length >= 8))
        return 'Missing curved residential edges or gallery';
    }
  }
  if ((b.qualityScore?.totalScore ?? 0) < 85)
    return 'Architectural quality below the 85 point review threshold';
  if (b.mepEngineering?.verticalStacks.some((stack) => stack.unresolvedShaft))
    return 'Unresolved vertical service stack';
  const a = b.metadata.areaAssessment;
  if (!a || a.status === 'BLOCKED' || a.rows.length !== config.flatsPerFloor * floors.length)
    return 'Area ownership incomplete';
  if (
    config.areaMode === 'specified_unit_areas' &&
    (a.status !== 'EXACT' || a.rows.some((r) => r.status !== 'EXACT'))
  )
    return 'Exact areas unconfirmed';
  return null;
}
