import {
  retrievePatterns,
  arcPoint,
  fitCrescent,
  DoorType,
  RoomType,
  type Floor,
  type MultiSheetApartmentConfig,
  type Point,
  type Polygon,
  type WingEnvelope,
} from '@ai-floor-planner/core';
import {
  isValidPolygon,
  polygonArea,
  polygonBoundingBox,
  polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';
import { frameApartment, wingRoom } from './wing-frame-floor';
import { frameWallsAndDoors, type FrameLink } from './frame-openings';

function positive(points: Point[]): Polygon {
  const shape = { points };
  if (polygonSignedArea(shape) < 0) points.reverse();
  if (!isValidPolygon(shape)) throw new Error('Invalid crescent partition. Check the bay depth and sweep.');
  return shape;
}

/** Frame apartments in their own coordinates. The outer boundary and the
 * gallery parapet are sampled arcs. Partition lines remain straight between
 * shared junctions, including all T junctions on the same divider. */
export function solveCrescentFloor(floor: Floor, box: WingEnvelope, config: MultiSheetApartmentConfig) {
  const n = config.flatsPerFloor;
  if (config.areaMode !== 'auto_built_up' || n < 2)
    throw new Error('Native crescents currently require Auto Built-Up and at least two homes.');
  const depth = 13200;
  // Fewer frontage divisions can otherwise stretch a standard
  // bathroom to >10 m². On spare-land briefs centre three nominal 16 m
  // modules in the permissible envelope. Never grow a tight site or resize
  // a full-lot request.
  const mixedThree =
    n === 3 &&
    config.units?.filter((u) => u.bhkType === '2BHK').length === 2 &&
    config.units.some((u) => u.bhkType === '3BHK') &&
    config.lotAllotmentMode !== 'FULL_LOT_100_PERCENT' &&
    !config.includeStudyRoom &&
    config.includeSeparateDining !== false &&
    !/(?:full|maximum|entire)\s+(?:plot|lot|site|floor|setback|envelope)|100\s*%|entire (?:plot|lot|site)/i.test(
      config.aiPrompt ?? '',
    );
  const frontage = mixedThree ? Math.min(box.w, n * 16000) : box.w;
  const frame = { ...box, x: box.x + (box.w - frontage) / 2, w: frontage };
  const weights = Array.from({ length: n }, (_, i) =>
    parseInt(config.units?.[i]?.bhkType ?? '2BHK') >= 3 ? 1.12 : 1,
  );
  const sum = weights.reduce((a, b) => a + b, 0);
  // Retain the original bay schedule when it fits. Otherwise budget the
  // courts and minimum chords first, then distribute spare arc by programme.
  const budget = (degrees: number, reserve: boolean) => {
    const band = fitCrescent(frame, depth + 2400, degrees);
    const front = band.outerRadiusMm - depth;
    const gap = 1800 / (front * band.sweepRad);
    const minimum = (2 * Math.asin(Math.min(1, 3800.5 / front))) / band.sweepRad;
    const spare = 1 - gap * (n - 1) - minimum * n;
    let cursor = 0;
    const spans = weights.map((w, i) => {
      const start = cursor;
      cursor += reserve && spare >= 0 ? minimum + (spare * w) / sum : w / sum;
      const end = i === n - 1 ? 1 : cursor;
      if (reserve && spare >= 0) {
        cursor += gap;
        return [start, end] as const;
      }
      return [start + (i ? gap / 2 : 0), end - (i + 1 < n ? gap / 2 : 0)] as const;
    });
    const failures = spans.flatMap(([a, b], i) => {
      const angle = ((b - a) * band.sweepRad) / 2;
      const width = Math.floor(2 * front * Math.sin(angle));
      const clear = front * Math.cos(angle) - band.innerRadiusMm;
      return width >= 7600 && clear >= 1500
        ? []
        : [
            `Bay ${i + 1}: frontage ${width}/7600 mm (short ${Math.max(0, 7600 - width)}), gallery ${Math.floor(clear)}/1500 mm (short ${Math.max(0, 1500 - Math.floor(clear))})`,
          ];
    });
    return { band, spans, front, failures };
  };
  let choice = budget(56, false);
  if (choice.failures.length) {
    // Start with a usable private-room band. A passing minimum
    // chord on its own may leave no width for the third bedroom.
    const target = n * 8400 + (n - 1) * 1800;
    const sweeps = [40, 36, 32, 28, 26, 24, 22, 20, 18, 16, 14, 12, 10];
    const sufficient = sweeps.filter((deg) => {
      const fit = fitCrescent(frame, depth + 2400, deg);
      return (fit.outerRadiusMm - depth) * fit.sweepRad >= target;
    });
    for (const degrees of sufficient.length ? sufficient : [...sweeps].reverse()) {
      choice = budget(degrees, true);
      if (!choice.failures.length) break;
    }
  }
  if (choice.failures.length)
    throw Error(choice.failures.join('; ') + '. Increase frontage or adjust the unit count.');
  const { band, spans, front } = choice;
  const { innerRadiusMm: ri, outerRadiusMm: ro, sweepRad } = band;
  const sample = (r: number, start: number, end: number) => {
    const count = Math.max(1, Math.ceil(Math.abs(end - start) * band.segments));
    return Array.from({ length: count + 1 }, (_, i) =>
      arcPoint(band, i === count ? end : start + ((end - start) * i) / count, r),
    );
  };
  const edge = spans.flatMap((pair) => pair.map((t) => arcPoint(band, t, front)));
  const patterns = retrievePatterns({
    role: 'residential',
    family: 'curved_arc',
    widthMm: frame.w,
    depthMm: box.h,
  }).filter((p) => p.pattern.groups && p.pattern.stations);
  const seed = Math.max(1, config.generationSeed ?? 1);
  const pattern = patterns[(seed - 1) % patterns.length]?.pattern;
  if (!pattern?.groups || !pattern.stations)
    throw new Error('No crescent core configuration for this frontage.');
  // Keep construction reserve on shallow fans, including the adaptive site pass.
  const stairWidth = sweepRad < 0.3 ? 3450 : 3350;
  const stairLength = stairWidth + 2000;
  const widths = [stairWidth, 2000, 2000, stairWidth];
  const galleryRim: Point[] = [],
    outlineRim: Point[] = [];
  const rooms: import('@ai-floor-planner/core').Room[] = [];
  const links: FrameLink[] = [];
  const units: NonNullable<Floor['apartmentUnits']>[number][] = [];
  const link = (a: string, b: string, id: string, width = 1000) =>
    links.push({ a, b, type: DoorType.Single, id, width });
  const galleryId = 'arc-gallery';
  const span = 2 * ri * Math.sin(sweepRad / 2);
  let lastEnd = 0;
  for (const [k, group] of pattern.groups.entries()) {
    const coreWidth = group.reduce((total, id) => total + widths[id]!, 0);
    const center = band.center.x + pattern.stations[k]! * span;
    const x = center - coreWidth / 2;
    const station = (value: number) => 0.5 + Math.asin((value - band.center.x) / ri) / sweepRad;
    const start = station(x),
      end = station(x + coreWidth);
    if (!(start > lastEnd && end < 1)) throw new Error('Crescent landing groups cannot fit the inner edge.');
    const run = sample(ri, lastEnd, start);
    const p = run[run.length - 1]!,
      q = arcPoint(band, end, ri);
    const y = Math.max(p.y, q.y);
    if (y + stairLength > box.y + box.h) throw new Error('Stair projection exceeds the available depth.');
    if (y > p.y + 0.000001) run.push({ x: p.x, y });
    galleryRim.push(...run);
    outlineRim.push(...run);
    let cursor = p.x;
    for (const [index, i] of group.entries()) {
      const w = widths[i]!;
      const stair = i === 0 || i === 3;
      const h = stair ? stairLength : 2200;
      const id = 'arc-core-' + i;
      const cell = positive([
        { x: cursor, y },
        { x: cursor + w, y },
        { x: cursor + w, y: y + h },
        { x: cursor, y: y + h },
      ]);
      rooms.push(
        wingRoom(floor, id, stair ? RoomType.Staircase : RoomType.Lift, stair ? 'Stair' : 'Lift', cell),
      );
      link(id, galleryId, 'arc-door-' + i, stair ? 1200 : 1000);
      if (!index || widths[group[index - 1]!] !== w) outlineRim.push({ x: cursor, y: y + h });
      cursor += w;
      if (index === group.length - 1 || widths[group[index + 1]!] !== w)
        outlineRim.push({ x: cursor, y: y + h });
    }
    if (y > q.y + 0.000001) {
      galleryRim.push({ x: q.x, y });
      outlineRim.push({ x: q.x, y });
    }
    lastEnd = end;
  }
  const tail = sample(ri, lastEnd, 1);
  const gallery = wingRoom(
    floor,
    galleryId,
    RoomType.Corridor,
    'Curved entrance gallery',
    positive([...edge, ...[...galleryRim, ...tail].reverse()]),
  );
  rooms.unshift({
    ...gallery,
    architecturalRole: 'OPEN_CIRCULATION',
    tags: [...gallery.tags, 'circulation:open-gallery', 'pattern:' + pattern.id],
  });
  const outer: Point[] = [];
  for (let i = 0; i < n; i++) {
    const [t0, t1] = spans[i]!;
    if (i > 0) {
      const last = spans[i - 1]![1];
      const rim = sample(ro, last, t0);
      const court = positive([...rim, arcPoint(band, t0, front), arcPoint(band, last, front)]);
      rooms.push({
        ...wingRoom(floor, 'arc-court-' + i, RoomType.OTS, 'Open radial court', court),
        spaceUse: 'VOID',
        architecturalRole: 'OPEN_TO_SKY_VOID',
        openToSky: true,
        tags: ['courtyard:wing'],
      });
      outer.push(...rim.slice(0, -1));
    }
    const width = Math.floor(2 * front * Math.sin(((t1 - t0) * sweepRad) / 2));
    // Size the radial plumbing zone before transforming. Each stack needs a
    // clear 600 x 900 slot after both walls and the fan convergence. The
    // adjoining bathrooms and passage move together, including T junctions.
    const raw = frameApartment(floor, config, i, depth, width, (u, v) => ({ x: u, y: v }), false);
    const part = (suffix: string) => raw.rooms.find((r) => r.id.endsWith('__' + suffix));
    const duct = part('bath_duct'),
      second = part('bath_duct_2'),
      bath = part('common_bath');
    const cuts = new Map<number, number>();
    if (duct && bath && duct.width < 920) {
      if (
        second &&
        second.width < 920 &&
        second.x + second.width < duct.x &&
        duct.x + duct.width === bath.x &&
        second.x + second.width >= 2400 &&
        bath.width >= 1500
      ) {
        const edge = second.x + second.width - 120;
        cuts.set(second.x, edge - 850);
        cuts.set(second.x + second.width, edge);
        cuts.set(bath.x, duct.x + 860);
      } else if (!second && duct.x + duct.width === bath.x && bath.x + bath.width + 1200 < depth) {
        const start = Math.max(1700, duct.x);
        const end = start + 920 + Math.max(1700, bath.width);
        cuts.set(duct.x, start);
        cuts.set(bath.x, start + 920);
        cuts.set(bath.x + bath.width, end);
        cuts.set(bath.x + bath.width + 1200, end + 1250);
      }
    }
    // A straight radial partition between two chords is shorter than
    // its length in the bay template. Reserve the 900 mm leaf and both
    // 150 mm jambs by moving the common station, never by shrinking a jamb.
    const master = part('master_bed');
    const hall = part('internal_passage');
    let bedroomCut: { before: number; after: number; edge: number } | undefined;
    if (master && hall && ((n === 3 && !cuts.size) || sweepRad < 0.9)) {
      const cross = master.y + master.height;
      const back = master.x + master.width;
      const start = Math.max(master.x, hall.x);
      const factor = Math.hypot(
        Math.cos(((t1 - t0) * sweepRad) / 2),
        ((2 * cross) / width - 1) * Math.sin(((t1 - t0) * sweepRad) / 2),
      );
      const needed = 10 * Math.ceil(1201 / (10 * factor));
      const neighbour = raw.rooms.find((r) => r.x === back && r.y < cross && r.y + r.height === cross);
      if (
        !cuts.has(back) &&
        !cuts.has(start) &&
        cross === hall.y &&
        back < hall.x + hall.width &&
        back - start < needed &&
        neighbour &&
        neighbour.type === RoomType.Bedroom &&
        neighbour.x + neighbour.width - start - needed >= 3000
      ) {
        // This partition stops at the hall. A different station in the
        // bathroom band may be closer without sharing any of this edge.
        bedroomCut = { before: back, after: start + needed, edge: cross };
      }
    }
    const stations = [...new Set(raw.rooms.flatMap((r) => r.boundary.points.map((p) => p.x)))].sort(
      (a, b) => a - b,
    );
    const moved = stations.map((x) => cuts.get(x) ?? x);
    if (moved.some((x, k) => k > 0 && x <= moved[k - 1]!)) cuts.clear();
    const utility = part('utility'),
      balcony = part('balcony');
    const vMove = (y: number) =>
      second &&
      utility?.y === 0 &&
      balcony?.y === 0 &&
      utility.height >= 1400 &&
      balcony.height >= 1400 &&
      (y === utility.height || y === balcony.height)
        ? Math.max(y, 1650)
        : y;
    // A single narrow chase cannot carry three independent bathroom
    // stacks. Reserve the far end of the dressing bay for two risers.
    // Keep the bedroom-facing wall and the full dressing opening intact.
    const dressing=part('bed_2_dressing');
    const reserve=dressing && duct && !second && part('bath_2') &&
      dressing.width>=2120 && dressing.height>=2350 &&
      dressing.x+dressing.width===part('living')?.x && sweepRad<0.3;
    const localRooms=[...raw.rooms];
    if(reserve && dressing && duct){
      const end=dressing.x+dressing.width;
      const divider=end-920;
      const bottom=dressing.y+dressing.height;
      const strip=(a:number,b:number)=>positive([{x:a,y:dressing.y},{x:b,y:dressing.y},{x:b,y:bottom},{x:a,y:bottom}]);
      localRooms[localRooms.indexOf(dressing)]={...dressing,boundary:strip(dressing.x,divider)};
      localRooms.push({...duct,id:duct.id+'_2',name:duct.name+' 2',boundary:strip(divider,end)});
    }
    const bay = {
      ...raw,
      rooms: localRooms.map((r) => ({
        ...r,
        boundary: {
          points: r.boundary.points.map((p) => ({
            x:
              bedroomCut && p.x === bedroomCut.before && p.y <= bedroomCut.edge
                ? bedroomCut.after
                : (cuts.get(p.x) ?? p.x),
            y: vMove(p.y),
          })),
        },
      })),
    };
    const vertices = bay.rooms.flatMap((room) => room.boundary.points);
    // Split long edges at the same local coordinates as their neighbours.
    const angle = (v: number) =>
      v === 0
        ? t0
        : v === width
          ? t1
          : (t0 + t1) / 2 +
            Math.atan(((2 * v) / width - 1) * Math.tan(((t1 - t0) * sweepRad) / 2)) / sweepRad;
    const point = (u: number, v: number) => {
      if (v === 0 || v === width) return arcPoint(band, v === 0 ? t0 : t1, ro - u);
      if (u === 0) return arcPoint(band, angle(v), ro);
      const a = arcPoint(band, t0, ro - u),
        b = arcPoint(band, t1, ro - u);
      return { x: a.x + ((b.x - a.x) * v) / width, y: a.y + ((b.y - a.y) * v) / width };
    };
    const map = (poly: Polygon) =>
      positive(
        poly.points.flatMap((a, j, ps) => {
          const b = ps[(j + 1) % ps.length]!;
          if (a.x !== 0 || b.x !== 0) return [point(a.x, a.y)];
          const ys = Array.from(
            new Set([
              a.y,
              b.y,
              ...vertices.filter((p) => p.x === a.x && (p.y - a.y) * (p.y - b.y) < 0).map((p) => p.y),
            ]),
          ).sort((u, v) => (u - v) * Math.sign(b.y - a.y));
          return ys.slice(0, -1).flatMap((v, k) => sample(ro, angle(v), angle(ys[k + 1]!)).slice(0, -1));
        }),
      );
    for (const room of bay.rooms) {
      const boundary = map(room.boundary);
      rooms.push({
        ...room,
        tags: [...room.tags],
        boundary,
        ...polygonBoundingBox(boundary),
        area: polygonArea(boundary),
      });
    }
    const boundary = map(bay.unit.boundary);
    units.push({ ...bay.unit, boundary });
    const arc = boundary.points
      .filter((p) => Math.abs(Math.hypot(p.x - band.center.x, p.y - band.center.y) - ro) < 1e-5)
      .sort((a, b) => a.x - b.x);
    outer.push(...arc.slice(0, -1));
    for (const door of bay.doors)
      links.push({
        a: door.connectsRooms[0],
        b: door.connectsRooms[1],
        id: door.id,
        type: door.type,
        width: Math.max(
          door.width,
          door.id.includes('door_bed') || door.id.includes('master_bed') ? 950 : door.width,
        ),
      });
    link(bay.livingId, gallery.id, 'entry_' + bay.unit.id);
  }
  const boundary = positive([...outer, arcPoint(band, 1, ro), ...[...outlineRim, ...tail].reverse()]);
  const { walls, doors } = frameWallsAndDoors(
    floor,
    boundary,
    rooms,
    links,
    config.architectureOptions?.guardHeightMm,
  );
  const missing = links.filter(
    (link) => !doors.some((d) => d.connectsRooms.includes(link.a) && d.connectsRooms.includes(link.b)),
  );
  if (missing.length) throw new Error('Crescent door has no usable wall at ' + missing[0]!.id);
  const result: Floor = {
    ...floor,
    boundary,
    rooms,
    walls,
    doors,
    windows: [],
    apartmentUnits: units,
    envelopeBoundary: boundary,
    voidBoundaries: [],
    columns: [],
    beams: [],
    stairs: [],
    canonicalStaircases: [],
  };
  return { floor: result, center: { x: band.center.x, y: band.center.y - ri }, band };
}
