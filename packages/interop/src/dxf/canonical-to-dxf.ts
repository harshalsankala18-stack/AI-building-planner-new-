import {
  localFurnitureSize,
  isPhysicalBoundary,
  type Building,
  type Floor,
  type Wall,
  type Door,
  type Window,
  type Point,
} from '@ai-floor-planner/core';
import {
  canonicalStairSolids,
  computeStairSolids,
} from '@ai-floor-planner/geometry-engine';
import {
  FloorDrawing,
  point,
  midpoint,
  localAxes,
  type DrawingLayer,
} from './drawing.js';
import { drawFurnitureSymbol } from './furniture-symbol.js';

export { drawFurnitureSymbol } from './furniture-symbol.js';
export { inspectDxf } from './inspect-dxf.js';
export { structuralDetailingToDxf, type StructuralDetailingDxfInput } from './structural-detailing-to-dxf.js';

function drawWall(
  d: FloorDrawing,
  wall: Wall,
  openings: readonly (Door | Window)[],
) {
  if (
    !isPhysicalBoundary(wall) ||
    (wall.startPoint.x === wall.endPoint.x &&
      wall.startPoint.y === wall.endPoint.y)
  )
    return;
  const { at, length, ux, uy } = localAxes(wall.startPoint, wall.endPoint);
  const half = wall.thickness / 2;
  const heavy =
    wall.type === 'external' ||
    wall.wallUse === 'CORE' ||
    wall.wallUse === 'UNIT_SEPARATION' ||
    wall.thickness >= 230;
  const wallLayer = heavy ? 'A-WALL-EXT' : 'A-WALL-INT';
  const cut = (start: number, end: number) => {
    if (end > start)
      d.poly(wallLayer, [
        at(start, -half),
        at(end, -half),
        at(end, half),
        at(start, half),
      ]);
  };
  const spans = openings
    .map((o) => {
      const t =
        (o.position.x - wall.startPoint.x) * ux +
        (o.position.y - wall.startPoint.y) * uy;
      return {
        o,
        start: Math.max(0, t - o.width / 2),
        end: Math.min(length, t + o.width / 2),
      };
    })
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start);
  let cursor = 0;
  for (const { o, start, end } of spans) {
    cut(cursor, start);
    cursor = Math.max(cursor, end);
    const door = 'connectsRooms' in o;
    const layer = door ? 'A-DOOR' : 'A-GLAZ';
    const mid = (start + end) / 2,
      width = end - start;
    const isCornerWin = !door && (o as { kind?: string }).kind === 'corner_window';
    const cornerPt = isCornerWin ? (o as { cornerPoint?: Point }).cornerPoint : undefined;
    const cornerStartFlush = Boolean(
      cornerPt && Math.hypot(at(start, 0).x - cornerPt.x, at(start, 0).y - cornerPt.y) <= 95,
    );
    const cornerEndFlush = Boolean(
      cornerPt && Math.hypot(at(end, 0).x - cornerPt.x, at(end, 0).y - cornerPt.y) <= 95,
    );
    if (door || !cornerStartFlush) d.line(layer, at(start, -half), at(start, half));
    if (door || !cornerEndFlush) d.line(layer, at(end, -half), at(end, half));
    if (door) {
      if (o.type === 'open_passage') continue;
      if (o.type === 'sliding') {
        d.line(layer, at(start, -20), at(mid + 50, -20));
        d.line(layer, at(mid - 50, 20), at(end, 20));
        continue;
      }
      const side = ['outward', 'left'].includes(o.swingDirection) ? -1 : 1;
      const double = o.type === 'double' || o.leafCount === 2;
      const leaf = (hinge: number, shut: number) => {
        const opened = at(hinge, side * Math.abs(shut - hinge));
        d.line(layer, at(hinge), opened);
        d.arc(layer, at(hinge), at(shut), opened);
      };
      if (!double && o.hingeJamb === 'end') leaf(end, start);
      else leaf(start, double ? mid : end);
      if (double) leaf(end, mid);
    } else {
      for (const offset of [-30, 30]) {
        if (
          o.category === 'curved_panoramic_glazing' &&
          wall.curveRadiusMm &&
          wall.curveRadiusMm > width / 2
        ) {
          const rise = Math.sqrt(wall.curveRadiusMm ** 2 - (width / 2) ** 2);
          d.arc(
            layer,
            at(mid, offset + rise),
            at(start, offset),
            at(end, offset),
          );
        } else d.line(layer, at(start, offset), at(end, offset));
      }
      d.line(layer, at(mid, -half), at(mid, half));
    }
  }
  cut(cursor, length);
}

function dimension(mm: number) {
  const inches = Math.round(mm / 25.4);
  return Math.floor(inches / 12) + "'-" + (inches % 12) + '"';
}

function arrow(d: FloorDrawing, layer: DrawingLayer, a: Point, b: Point) {
  const { length, at } = localAxes(a, b);
  const head = Math.min(180, length / 3);
  d.line(layer, a, b);
  d.poly(
    layer,
    [at(length - head, -head / 2), b, at(length - head, head / 2)],
    false,
  );
}

function drawAnnotations(d: FloorDrawing, floor: Floor, northDeg: number) {
  const layer = 'A-ANNO-DIMS';
  const pts = [
    ...floor.boundary.points,
    ...floor.walls.flatMap((w) => [w.startPoint, w.endPoint]),
  ];
  if (!pts.length) return;
  const x0 = Math.min(...pts.map((p) => p.x)),
    x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y)),
    y1 = Math.max(...pts.map((p) => p.y));
  const axes = floor.structuralGrid;
  function chain(values: number[], horizontal: boolean, margin: number) {
    const pos = (v: number, gap: number) =>
      horizontal ? point(v, y0 - gap) : point(x0 - gap, v);
    const sorted = [...new Set(values)].sort((a, b) => a - b);
    for (const v of sorted) {
      d.line(layer, pos(v, margin - 240), pos(v, margin + 140));
      const p = pos(v, margin);
      d.line(layer, point(p.x - 60, p.y + 60), point(p.x + 60, p.y - 60));
    }
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1]!,
        b = sorted[i]!;
      d.line(layer, pos(a, margin), pos(b, margin));
      d.text(layer, String(Math.round(b - a)), pos((a + b) / 2, margin + 150));
    }
  }
  chain([x0, x1], true, 1700);
  chain([y0, y1], false, 1700);
  if (axes) {
    for (const horizontal of [true, false]) {
      const grid = horizontal ? axes.xAxes : axes.yAxes;
      if (grid.length > 1)
        chain(
          grid.map((g) => g.coordinateMm),
          horizontal,
          960,
        );
      for (const axis of grid) {
        const v = axis.coordinateMm;
        const ends = horizontal
          ? ([point(v, y0 - 2800), point(v, y1 + 450)] as const)
          : ([point(x0 - 2800, v), point(x1 + 450, v)] as const);
        d.line('S-GRID', ...ends);
        d.circle('S-GRID', ends[0], 210);
        d.text('S-GRID', axis.label, ends[0]);
      }
    }
  }
  const north = point(x1 + 1000, y0 + 300);
  const angle = (northDeg * Math.PI) / 180;
  const tip = point(
    north.x + 650 * Math.sin(angle),
    north.y - 650 * Math.cos(angle),
  );
  arrow(d, layer, north, tip);
  d.text(layer, 'N', point(tip.x, tip.y - 180), 210);
  for (const room of floor.rooms) {
    const isVoid = room.openToSky || room.type === 'service_shaft' || room.tags?.includes('recess:perimeter') || room.architecturalRole === 'OPEN_TO_SKY_VOID';
    const center = point(room.x + room.width / 2, room.y + room.height / 2);
    const minDim = Math.min(room.width, room.height);
    const nameH = Math.max(75, Math.min(140, Math.round(minDim * 0.075)));
    const dimH = Math.max(60, Math.round(nameH * 0.78));
    if (isVoid) {
      d.line(
        layer,
        point(room.x, room.y),
        point(room.x + room.width, room.y + room.height),
      );
      d.line(
        layer,
        point(room.x, room.y + room.height),
        point(room.x + room.width, room.y),
      );
      d.text(
        layer,
        room.tags?.includes('recess:perimeter') ? 'OPEN COURTYARD' : (room.name || 'OTS'),
        point(center.x, center.y - 60),
        nameH,
      );
      d.text(
        layer,
        dimension(room.width) + ' x ' + dimension(room.height),
        point(center.x, center.y + Math.round(nameH * 1.15)),
        dimH,
      );
      continue;
    }
    d.text('A-AREA-IDEN', room.name, point(center.x, center.y - Math.round(nameH * 0.9)), nameH);
    d.text(
      'A-AREA-IDEN',
      dimension(room.width) + ' x ' + dimension(room.height),
      point(center.x, center.y + Math.round(dimH * 0.75)),
      dimH,
    );
    d.text(
      'A-AREA-IDEN',
      (room.width / 1000).toFixed(2) +
        ' x ' +
        (room.height / 1000).toFixed(2) +
        ' m',
      point(center.x, center.y + Math.round(dimH * 2.05)),
      Math.max(55, Math.round(dimH * 0.86)),
    );
  }
  for (const [i, unit] of (floor.apartmentUnits ?? []).entries()) {
    const living = floor.rooms.find(
      (r) => r.type === 'living' && r.unitId === unit.id,
    );
    const door =
      living &&
      floor.doors.find(
        (o) =>
          o.connectsRooms.includes(living.id) &&
          (o.category?.includes('entry') ||
            o.placement === 'exterior' ||
            o.connectsRooms.some((id) =>
              floor.rooms.some((r) => r.id === id && !r.unitId),
            )),
      );
    if (!living) continue;
    const badge = point(
      living.x + living.width / 2,
      living.y + living.height * 0.24,
    );
    d.text(
      'A-AREA-IDEN',
      String(Math.max(1, floor.level) * 100 + i + 1),
      badge,
      220,
    );
    if (door) {
      const center = point(
        living.x + living.width / 2,
        living.y + living.height / 2,
      );
      if (center.x !== door.position.x || center.y !== door.position.y) {
        const ray = localAxes(door.position, center);
        arrow(
          d,
          'A-AREA-IDEN',
          door.position,
          ray.at(Math.min(650, ray.length / 2)),
        );
      }
    }
  }
}

export function canonicalToDxf(building: Building, floorId: string) {
  const floor = building.floors.find((f) => f.id === floorId);
  if (!floor) throw new RangeError('Unknown floor ' + floorId);
  const d = new FloorDrawing(building.createdAt, building.updatedAt);
  const openings = new Map<string, (Door | Window)[]>();
  for (const o of [...floor.doors, ...floor.windows]) {
    if (!openings.has(o.wallId)) openings.set(o.wallId, []);
    openings.get(o.wallId)!.push(o);
  }
  for (const wall of floor.walls)
    drawWall(d, wall, openings.get(wall.id) ?? []);
  for (const room of floor.rooms) {
    for (const arc of room.balconyCurve?.arcs ?? []) d.arc('A-GLAZ',arc.center,arc.start,arc.end);
  }
  drawAnnotations(d, floor, building.site.orientation ?? 0);
  const stairs =
    floor.canonicalStaircases ??
    building.canonicalStaircases?.filter((s) => s.floorId === floorId) ??
    [];
  const stairStyle = building.metadata?.staircaseStyleId ?? 'dog_legged_rcc';
  const stairLayer: DrawingLayer =
    stairStyle !== 'dog_legged_rcc' ? 'A-STRS' : 'A-WALL-INT';
  for (const stair of stairs) {
    d.poly(stairLayer, stair.polygon.points);
    for (const solid of canonicalStairSolids(
      stair,
      floor.floorHeight,
      floor.slabThicknessMm,
    )) {
      if (floor.floorUse !== 'ROOF' || solid.top === 0)
        d.poly(stairLayer, solid.boundary.points);
    }
    if (stairStyle === 'spiral_steel' || stairStyle === 'curved_helical') {
      const xs = stair.polygon.points.map((p) => p.x);
      const ys = stair.polygon.points.map((p) => p.y);
      const scx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const scy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const sr = Math.max(350, Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 0.42);
      const steps = 12;
      for (let i = 0; i < steps; i++) {
        const a = (Math.PI * 2 * i) / steps;
        d.line(stairLayer, point(scx, scy), point(scx + Math.cos(a) * sr, scy + Math.sin(a) * sr));
      }
    }
  }
  if (!stairs.length)
    for (const stair of floor.stairs) {
      d.poly(stairLayer, stair.boundary.points);
      for (const solid of computeStairSolids(stair).solids)
        d.poly(stairLayer, solid.boundary.points);
    }
  for (const item of floor.furniture ??
    building.furniture?.filter((i) => i.floorId === floorId) ??
    []) {
    const angle = (item.rotationDeg * Math.PI) / 180,
      cos = Math.cos(angle),
      sin = Math.sin(angle);
    const pos = (x: number, y: number) =>
      point(
        item.xMm + item.widthMm / 2 + x * cos - y * sin,
        item.yMm + item.depthMm / 2 + x * sin + y * cos,
      );
    const pen = {
      rect: (x: number, y: number, w: number, h: number) =>
        d.poly('A-FURN', [
          pos(x, y),
          pos(x + w, y),
          pos(x + w, y + h),
          pos(x, y + h),
        ]),
      line: (x: number, y: number, ex: number, ey: number) =>
        d.line('A-FURN', pos(x, y), pos(ex, ey)),
      circle: (x: number, y: number, r: number) =>
        d.circle('A-FURN', pos(x, y), r),
    };
    drawFurnitureSymbol(item, pen);
    if (item.type === 'wardrobe') {
      const {width,depth}=localFurnitureSize(item);
      pen.line(-width / 2, depth / 2, width / 2, -depth / 2);
    }
    if (item.kind === 'indoor_plant')
      pen.circle(0, 0, Math.min(item.widthMm, item.depthMm) * 0.44);
  }
  for (const [i, col] of floor.columns.entries()) {
    const { x, y } = col.position,
      w = col.width / 2,
      h = col.depth / 2;
    d.poly('S-COLS', [
      point(x - w, y - h),
      point(x + w, y - h),
      point(x + w, y + h),
      point(x - w, y + h),
    ]);
    d.text('S-COLS', col.tag ?? 'C' + (i + 1), point(x, y - h - 100), 110);
  }
  function beam(a: Point, b: Point, width: number, tag: string) {
    if (a.x === b.x && a.y === b.y) return;
    const { length, at } = localAxes(a, b);
    for (const side of [-width / 2, width / 2])
      d.line('S-BEAM', at(0, side), at(length, side));
    d.text('S-BEAM', tag, at(length / 2, width / 2 + 100), 110);
  }
  const beams =
    floor.beams ?? building.beams?.filter((b) => b.floorId === floor.id) ?? [];
  for (const [i, b] of beams.entries())
    beam(
      b.startPoint,
      b.endPoint,
      b.widthMm,
      b.tag ??
        (b.type === 'SECONDARY' ? 'SB' : b.type === 'CANTILEVER' ? 'CB' : 'B') +
          (i + 1),
    );
  const mep = building.mepEngineering?.floors.find(
    (f) => f.floorId === floorId,
  );
  if (mep) {
    const layer = (discipline: string): DrawingLayer =>
      discipline === 'ELECTRICAL'
        ? 'E-LITE-POWR'
        : discipline === 'PLUMBING'
          ? 'P-PLUMBING'
          : 'F-SAFETY';
    for (const s of mep.symbols) {
      const l = layer(s.discipline),
        { x, y } = s.position;
      if (s.widthMm && s.depthMm) {
        const w = s.widthMm / 2,
          h = s.depthMm / 2;
        d.poly(l, [
          point(x - w, y - h),
          point(x + w, y - h),
          point(x + w, y + h),
          point(x - w, y + h),
        ]);
      } else d.circle(l, s.position, 100);
      d.text(l, s.label || s.kind, point(x, y - 220), 120);
    }
    for (const run of mep.runs) {
      const l = layer(run.discipline);
      d.poly(l, run.points, false);
      if (run.points.length >= 2) {
        const a = run.points.at(-2)!,
          b = run.points.at(-1)!;
        d.text(
          l,
          run.label ??
            [run.kind, run.diameterMm && '%%c' + run.diameterMm]
              .filter(Boolean)
              .join(' '),
          midpoint(a, b),
          110,
        );
        if (run.kind === 'FIRE_EGRESS' && (a.x !== b.x || a.y !== b.y))
          arrow(d, l, a, b);
      }
    }
    for (const [i, b] of mep.cantileverBeams.entries())
      beam(b.start, b.end, b.widthMm, 'CB' + (i + 1));
  }
  return d.finish();
}
