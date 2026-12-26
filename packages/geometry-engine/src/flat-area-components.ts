import { AreaFraction, isPhysicalBoundary, type Floor, type Polygon, type Room, type Wall } from '@ai-floor-planner/core';
import { visitPlanarCells } from './planar-cells';
import { wallToPolygon } from './walls';
import { columnFootprint } from './structural-plate';

// A diagonal floor edge and an apartment on part of it can evaluate
// different y values at the same sweep station (one ULP on the 46 m
// triangle). Node their common line at each apartment jamb so both
// polygons contribute the same segments. Never round the drawing to a
// grid, move an independent edge, or ignore an outside cell.
function nodeFrontages(outline: Polygon, polygons: readonly Polygon[]) {
  const all = [outline, ...polygons];
  if (
    !outline.points.some((p, i) => {
      const q = outline.points[(i + 1) % outline.points.length]!;
      return p.x !== q.x && p.y !== q.y;
    })
  )
    return all;
  const magnitude = outline.points.reduce((m, p) => Math.max(m, Math.abs(p.x), Math.abs(p.y)), 1);
  const ulp = Math.min(1e-9, 8 * Number.EPSILON * magnitude);
  const corners = outline.points;
  const aligned = polygons.map((poly) => ({
    points: poly.points.map((p) => {
      const known = corners.find((q) => Math.hypot(q.x - p.x, q.y - p.y) <= ulp);
      return known ?? p;
    }),
  }));
  const vertices = [
    ...new Map(aligned.flatMap((poly) => poly.points.map((p) => [p.x + ',' + p.y, p] as const))).values(),
  ];
  const points = outline.points.flatMap((p, i) => {
    const q = outline.points[(i + 1) % outline.points.length]!;
    const dx = q.x - p.x,
      dy = q.y - p.y,
      len = Math.hypot(dx, dy);
    const between = vertices
      .map((v) => ({
        v,
        t: ((v.x - p.x) * dx + (v.y - p.y) * dy) / len,
        distance: Math.abs((v.x - p.x) * dy - (v.y - p.y) * dx) / len,
      }))
      .filter(({ t, distance }) => t > ulp && t < len - ulp && distance <= ulp)
      .sort((a, b) => a.t - b.t);
    return [p, ...between.map((x) => x.v)];
  });
  return [{ points }, ...aligned];
}

type Kind = 'interior' | 'exclusive' | 'void' | 'other' | 'uncertain';

function classify(room: Room): Kind {
  if (
    room.type === 'ots' ||
    room.spaceUse === 'VOID' ||
    room.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    (room.openToSky === true &&
      Boolean(room.tags?.includes('shaft:interflat') || room.tags?.includes('shaft:ots')))
  ) return 'void';
  if (!room.unitId) return 'other';
  if (['balcony', 'terrace', 'verandah'].includes(room.type) ||
      room.spaceUse === 'OUTDOOR' || room.architecturalRole === 'BALCONY_SLAB' ||
      room.architecturalRole === 'OPEN_TERRACE') return 'exclusive';
  if (['service_shaft', 'lift', 'staircase'].includes(room.type) ||
      room.spaceUse === 'CORE' || room.spaceUse === 'SERVICE' || room.spaceUse === 'COMMON') return 'other';
  if (room.type === 'utility' && !(room.spaceUse === 'UNIT' &&
      (room.architecturalRole === 'ENCLOSED_SERVICE' || room.architecturalRole === 'ENCLOSED_HABITABLE' ||
       room.openToSky === false))) return 'uncertain';
  return room.openToSky ? 'uncertain' : 'interior';
}

const zero = AreaFraction.of(0);
const empty = () => ({ usable: zero, columnProjection: zero, partitions: zero, outdoor: zero, boundary: zero, voidInside: zero });
const wallUses = new Set(['INTERNAL_PARTITION', 'EXTERNAL', 'UNIT_SEPARATION', 'COMMON_CORRIDOR',
  'CORE', 'SHAFT', 'BALCONY', 'PARAPET']);

type Measurement = {
  components: Map<string, ReturnType<typeof empty>>;
  gross: AreaFraction;
  voids: AreaFraction;
  issues: string[];
  orthogonal: boolean;
  interiorOrthogonal: boolean;
};

/** One assessment only. Repeated curved storeys can have thousands of
 * decimal cells. Keep the expensive sweep private to this batch. */
export function createFlatAreaMeasurer() {
  const repeated = new Map<string, Measurement>();
  return (floor: Floor, splitPrivateOpenings = false) => measure(floor, splitPrivateOpenings, repeated);
}

export function measureFlatAreaComponents(floor: Floor, splitPrivateOpenings = false) {
  return measure(floor, splitPrivateOpenings);
}

/** Contract measurements. A single planar sweep assigns each cell once.
 * Unit polygons define gross ownership. Net void cells have no owner and
 * cannot contribute to either an apartment or its share of common area.
 * The historical ledger remains independent for reconciliation.
 */
function measure(floor: Floor, splitPrivateOpenings: boolean, repeated?: Map<string, Measurement>): Measurement {
  const units = floor.apartmentUnits ?? [];
  const rooms = floor.rooms;
  const walls = floor.walls.filter(isPhysicalBoundary).flatMap(wall =>
    splitPrivateOpenings ? privateWallSegments(wall, floor) : [wall]);
  const holes = floor.voidBoundaries ?? [];
  const issues = new Set<string>();
  const components = new Map(units.map(u => [u.id, empty()]));
  const kinds = rooms.map(classify);
  const owners = new Map<string, string | undefined>();
  rooms.forEach((room, i) => {
    if (owners.has(room.id)) issues.add('Duplicate room identity.');
    if (room.unitId && !components.has(room.unitId)) issues.add('Unknown apartment on room ' + room.id + '.');
    if (kinds[i] === 'uncertain') issues.add('Confirm enclosure and use of ' + room.id + '.');
    owners.set(room.id, kinds[i] === 'interior' ? room.unitId : undefined);
  });
  const partitionOwners = walls.map(w => {
    if (!w.wallUse || !wallUses.has(w.wallUse)) issues.add('Unknown wall classification on ' + w.id + '.');
    if (w.wallUse !== 'INTERNAL_PARTITION') return;
    const ids = w.roomIds ?? [];
    if (new Set(ids).size < 2 || ids.some(id => !owners.has(id))) {
      issues.add('Missing partition adjacency on ' + w.id + '.');
      return;
    }
    const owner = owners.get(ids[0]!);
    if (owner && ids.every(id => owners.get(id) === owner)) return owner;
    if (new Set(ids.map(id => owners.get(id)).filter(Boolean)).size > 1) {
      issues.add('Partition joins different apartments on ' + w.id + '.');
    }
    return;
  });
  const roomStart = 1 + units.length;
  const holeStart = roomStart + rooms.length;
  const wallStart = holeStart + holes.length;
  const columnStart = wallStart + walls.length;
  // Columns are an overlay on the same disjoint cells. Contract carpet
  // retains its definition, clear room area excludes the union of posts.
  const columns = splitPrivateOpenings ? (floor.columns ?? []).map(columnFootprint) : [];
  const polygons = [...nodeFrontages(floor.boundary, units.map(u => u.boundary)), ...rooms.map(r => r.boundary),
    ...holes, ...walls.map(wallToPolygon), ...columns];
  const isOrthogonalPoly = (p: { points: readonly { x: number; y: number }[] }) =>
    p.points.every((a, i) => {
      const b = p.points[(i + 1) % p.points.length]!;
      return a.x === b.x || a.y === b.y;
    });
  const orthogonal = polygons.every(isOrthogonalPoly);
  // Curved exterior balconies only change outdoor parapet/slab chords; track
  // independently whether every interior room, partition, void and column
  // polygon remains strictly orthogonal so carpet exactness is provable.
  let interiorOrthogonal =
    rooms.every((r, i) => kinds[i] !== 'interior' || isOrthogonalPoly(r.boundary)) &&
    holes.every(isOrthogonalPoly) &&
    walls.every((w) => w.wallUse !== 'INTERNAL_PARTITION' || isOrthogonalPoly(wallToPolygon(w))) &&
    columns.every(isOrthogonalPoly);
  // Compare all ordered sweep inputs after resolving IDs, opening cuts,
  // wall solids and any column footprints. Every floor still runs its own
  // ownership, classification and adjacency checks above. A failed sweep
  // or invalid floor must never supply a result to a different floor.
  const key = repeated && !orthogonal && !issues.size &&
    polygons.every(p => p.points.every(v => Number.isFinite(v.x) && Number.isFinite(v.y)))
    ? JSON.stringify({
      polygons: polygons.map(p => p.points.map(v => [v.x, v.y])),
      units: units.map(u => u.id),
      rooms: rooms.map((r, i) => [kinds[i], r.unitId]),
      holes: holes.length,
      partitionOwners,
    }) : undefined;
  const previous = key && repeated?.get(key);
  if (previous) {
    // Fractions are immutable. Each caller owns its component records.
    return { ...previous, issues: [], components: new Map(
      [...previous.components].map(([id, fields]) => [id, { ...fields }]),
    ) };
  }
  const decimals = new Map<number, AreaFraction>();
  const exact = (n: number) => {
    const known = decimals.get(n);
    if (known) return known;
    const value = AreaFraction.of(n);
    decimals.set(n, value);
    return value;
  };
  let gross = zero, voids = zero;
  const ownershipSpill = new Map<string, number>();
  const supported = visitPlanarCells(polygons, (_x, _y, area, inside, left, right, bottom, top) => {
    let unit: string | undefined, index: number | undefined;
    let wall = false, excludedWall = false, hole = false;
    let post = false;
    let partition: string | undefined;
    for (const i of inside) {
      if (i === 0) continue;
      if (i >= columnStart) { post = true; continue; }
      if (i < roomStart) {
        if (unit || !inside.has(0)) issues.add('Unit boundaries overlap or leave the floor.');
        unit = units[i - 1]!.id;
      } else if (i < holeStart) {
        index = i - roomStart;
        if (kinds[index] === 'void') hole = true;
      } else if (i < wallStart) hole = true;
      else {
        wall = true;
        const owner = partitionOwners[i - wallStart];
        if (!owner || (partition && owner !== partition)) excludedWall = true;
        else partition = owner;
      }
    }
    const room = index === undefined ? undefined : rooms[index];
    const kind = index === undefined ? undefined : kinds[index];
    if (kind === 'interior' && (!inside.has(0) || !unit || room?.unitId !== unit)) {
      // Strictly reject every spill on orthogonal plates. On rotated wing plates,
      // coincident floating-point edges can separate by 1-2 ULPs (observed max
      // 2.31e-8 mm²); reject any single cell or cumulative room spill >= 1e-4 mm²
      // (still 10,000x stricter than 1 mm²) while preventing false IEEE-754 blocks.
      if (orthogonal || !Number.isFinite(area) || area >= 1e-4) {
        issues.add('Interior room ownership conflicts with an apartment boundary.');
      } else {
        const spillKey = `${room?.id ?? '?'}:${unit ?? 'outside'}`;
        const total = (ownershipSpill.get(spillKey) ?? 0) + area;
        ownershipSpill.set(spillKey, total);
        if (total >= 1e-4) {
          issues.add('Interior room ownership conflicts with an apartment boundary.');
        }
      }
    }
    if (!inside.has(0)) return;
    if (!Number.isFinite(area)) { issues.add('Invalid polygon area.'); return; }
    const own = unit ? components.get(unit) : undefined;
    const rectCell = exact(right).sub(exact(left)).mul(exact(top).sub(exact(bottom)));
    const isInteriorCell =
      (wall && Boolean(own && partition === unit && !excludedWall && !hole)) ||
      (!wall && !hole && kind === 'interior' && Boolean(own));
    const cell = orthogonal
      ? rectCell
      : isInteriorCell && Math.abs(rectCell.value() - area) < 1e-6
        ? rectCell
        : exact(area);
    if (!orthogonal && isInteriorCell && Math.abs(rectCell.value() - area) >= 1e-6) {
      interiorOrthogonal = false;
    }
    gross = gross.add(cell);
    if (own) own.boundary = own.boundary.add(cell);
    if (wall) {
      if (own && partition === unit && !excludedWall && !hole) own.partitions = own.partitions.add(cell);
    } else if (hole) {
      voids = voids.add(cell);
      if (own) own.voidInside = own.voidInside.add(cell);
    } else if (kind === 'interior' && own) {
      own.usable = own.usable.add(cell);
      if (post) own.columnProjection = own.columnProjection.add(cell);
    } else if (kind === 'exclusive' && room?.unitId) {
      const outdoor = components.get(room.unitId);
      if (outdoor) outdoor.outdoor = outdoor.outdoor.add(cell);
    }
  });
  if (!supported) issues.add('Unsupported or invalid floor polygons.');
  if (key && !issues.size) repeated?.set(key, { gross, voids, issues: [], orthogonal, interiorOrthogonal,
    components: new Map([...components].map(([id, fields]) => [id, { ...fields }])),
  });
  return { components, gross, voids, issues: [...issues], orthogonal, interiorOrthogonal };
}

/** Only cut internal thresholds between two private rooms. The underlying
 * room cells then own the opening once. Intersecting wall solids still win.
 * Keep the historical centreline ledger unchanged for older projects. */
function privateWallSegments(wall: Wall, floor: Floor): Wall[] {
  if (wall.wallUse !== 'INTERNAL_PARTITION' || wall.roomIds.length !== 2) return [wall];
  const rooms = wall.roomIds.map(id => floor.rooms.find(r => r.id === id));
  if (!rooms[0]?.unitId || rooms[0].unitId !== rooms[1]?.unitId ||
      rooms.some(r => !r || classify(r) !== 'interior')) return [wall];
  const { startPoint: a, endPoint: b } = wall;
  const axis = a.x === b.x ? 'y' : a.y === b.y ? 'x' : undefined;
  if (!axis) return [wall];
  const gaps = floor.doors.filter(d => d.wallId === wall.id)
    .map(d => ({ lo: d.position[axis] - d.width/2, hi: d.position[axis] + d.width/2 }))
    .sort((l,r) => l.lo-r.lo);
  if (!gaps.length) return [wall];
  let cursor = Math.min(a[axis], b[axis]);
  const end = Math.max(a[axis], b[axis]);
  const segments: Wall[] = [];
  for (const gap of [...gaps, { lo:end, hi:end }]) {
    if (gap.lo < cursor || gap.hi > end || gap.hi < gap.lo) throw new Error('Invalid private door interval.');
    if (gap.lo > cursor) segments.push({ ...wall,
      startPoint: { ...a, [axis]:cursor }, endPoint: { ...b, [axis]:gap.lo } });
    cursor = gap.hi;
  }
  return segments;
}
