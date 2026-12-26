import { isPhysicalBoundary, RoomType, type Building, type Floor, type Polygon, type Room } from '@ai-floor-planner/core';
import {
  architecturalSlabCutouts, beamFootprint, columnFootprint, computeStairClearanceEnvelope,
  createRect, hardeningOverlapArea, isValidPolygon, mepPipeFootprint, polygonBoundingBox, wallToPolygon,
} from '@ai-floor-planner/geometry-engine';
import { getRigidPlacementTransform, unplaceFloorIfRigid } from '../site/parcel-placement';

export const PLUMB_SHAFT_MIN = { widthMm: 600, depthMm: 900 } as const;
interface Box { x: number; y: number; w: number; h: number }
export interface ServiceStackSite extends Box { boundary?: Polygon }

function bounds(p: Polygon): Box {
  const { x, y, width: w, height: h } = polygonBoundingBox(p);
  return { x, y, w, h };
}

function intersection(a: Box, b: Box): Box | undefined {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : undefined;
}

// Conservative free rectangles. An angled obstruction reserves its entire
// bounding box, never just the line through its centre. Evaluate both
// vertical-first and horizontal-first splits so a partial-height wall nib
// on one edge cannot kill the entire clear height of a narrow duct.
function subtract(clear: Box, obstacle: Box): Box[] {
  const hit = intersection(clear, obstacle);
  if (!hit) return [clear];
  const isUsable = (b: Box) =>
    Math.min(b.w, b.h) >= PLUMB_SHAFT_MIN.widthMm && Math.max(b.w, b.h) >= PLUMB_SHAFT_MIN.depthMm;
  const vert = [
    { ...clear, w: hit.x - clear.x },
    { ...clear, x: hit.x + hit.w, w: clear.x + clear.w - hit.x - hit.w },
    { ...hit, y: clear.y, h: hit.y - clear.y },
    { ...hit, y: hit.y + hit.h, h: clear.y + clear.h - hit.y - hit.h },
  ].filter(isUsable);
  const horiz = [
    { ...clear, h: hit.y - clear.y },
    { ...clear, y: hit.y + hit.h, h: clear.y + clear.h - hit.y - hit.h },
    { ...hit, x: clear.x, w: hit.x - clear.x },
    { ...hit, x: hit.x + hit.w, w: clear.x + clear.w - hit.x - hit.w },
  ].filter(isUsable);
  const area = (list: Box[]) => list.reduce((s, b) => s + b.w * b.h, 0);
  return area(horiz) > area(vert) ? horiz : vert;
}

export function isSharedDuct(r: Room): boolean {
  return !r.unitId && (r.architecturalRole === 'SERVICE_SHAFT'
    || (!r.architecturalRole && r.type === RoomType.ServiceShaft));
}

function fitGrid(clear: Box, limit: number): Box[] {
  const { widthMm: w, depthMm: h } = PLUMB_SHAFT_MIN;
  const grid = (width: number, depth: number) => {
    const nx = Math.floor(clear.w / width), ny = Math.floor(clear.h / depth);
    return Array.from({ length: Math.min(limit, nx * ny) }, (_, i) => ({
      x: clear.x + (clear.w - nx * width) / 2 + (i % nx) * width,
      y: clear.y + (clear.h - ny * depth) / 2 + Math.floor(i / nx) * depth,
      w: width, h: depth,
    }));
  };
  const upright = grid(w, h), rotated = grid(h, w);
  let best = upright.length >= rotated.length ? upright : rotated;
  // A strip of rotated stacks can fit the unused depth of a grid. Evaluate
  // both axes and retain the original grid on ties. Never share a footprint.
  for (const transpose of [false, true]) {
    const across = transpose ? clear.h : clear.w;
    const depth = transpose ? clear.w : clear.h;
    const count = Math.floor(across / w), turned = Math.floor(across / h);
    if (!count || !turned || best.length >= limit) continue;
    for (let rows = 1; rows * h + w <= depth && rows <= limit; rows++) {
      const extra = Math.floor((depth - rows * h) / w);
      if (rows * count + extra * turned <= best.length) continue;
      const layout: Box[] = [];
      let top = (depth - rows * h - extra * w) / 2;
      for (let row = 0; row < rows + extra && layout.length < limit; row++) {
        const [step, rise, n] = row < rows ? [w, h, count] as const : [h, w, turned] as const;
        for (let col = 0; col < n && layout.length < limit; col++) {
          const left = (across - n * step) / 2 + col * step;
          layout.push(transpose
            ? { x: clear.x + top, y: clear.y + left, w: rise, h: step }
            : { x: clear.x + left, y: clear.y + top, w: step, h: rise });
        }
        top += rise;
      }
      best = layout;
      if (best.length === limit) return best;
    }
  }
  return best;
}

/**
 * Generate distinct stack envelopes inside existing common service rooms.
 * An opening alone (including a light well or a lift) isn't a service room.
 * The bottom level receives the collector, each subsequent slab needs a cutout.
 * This is spatial coordination only, not a hydraulic capacity calculation.
 */
export function serviceStackSites(building: Building, levels: readonly Floor[], demand: number): ServiceStackSite[] {
  if (!demand || !levels.length || levels.some((f, i) =>
    !f.rooms.some(isSharedDuct) || (i > 0 && f.level !== levels[i - 1]!.level + 1))) return [];
  // For non-orthogonal rigid placements (e.g. rotated plots P04/P14), compute
  // candidate sites in the building's canonical orthogonal frame via exact inverse
  // transform so obstacle/duct geometry matches generation identically, then map
  // every emitted site polygon & center back to world space. Real >= 1 mm edits
  // pass through un-snapped and still fail containment/matching checks.
  const pt = getRigidPlacementTransform(building);
  if (pt && !pt.isOrthogonalOrIdentity) {
    const localLevels = levels.map(f => unplaceFloorIfRigid(f, building));
    const localMeta = { ...(building.metadata as unknown as Record<string, unknown>) };
    delete localMeta.placementTransform;
    const localBuilding: Building = {
      ...building,
      metadata: localMeta as unknown as Building['metadata'],
      ...(building.mep?.stacks?.length
        ? {
            mep: {
              ...building.mep,
              stacks: building.mep.stacks.map(st => ({ ...st, position: pt.inversePt(st.position) })),
            },
          }
        : {}),
    };
    const localSites = serviceStackSites(localBuilding, localLevels, demand);
    return localSites.map(s => {
      const localPoly = s.boundary ?? createRect(s.x, s.y, s.w, s.h);
      const worldPoly = pt.forwardPoly(localPoly);
      const cx = worldPoly.points.reduce((sum, p) => sum + p.x, 0) / worldPoly.points.length;
      const cy = worldPoly.points.reduce((sum, p) => sum + p.y, 0) / worldPoly.points.length;
      return { x: cx - s.w / 2, y: cy - s.h / 2, w: s.w, h: s.h, boundary: worldPoly };
    });
  }
  const profile = levels.map((floor, i) => ({
    ducts: floor.rooms.filter(isSharedDuct).map(r => r.boundary).filter(isValidPolygon),
    openings: i === 0 ? undefined : (floor.architecture
      ? architecturalSlabCutouts(floor) : floor.voidBoundaries ?? []).filter(isValidPolygon),
  }));
  const obstacles = levels.flatMap(f => [
    ...f.walls.filter(isPhysicalBoundary).map(wallToPolygon), ...f.columns.map(columnFootprint),
    ...(f.beams ?? []).map(beamFootprint), ...f.stairs.map(computeStairClearanceEnvelope),
    ...f.rooms.filter(r => r.type === RoomType.Lift || r.type === RoomType.Staircase
      || r.architecturalRole === 'LIFT_SHAFT' || r.architecturalRole === 'STAIR_ENCLOSURE'
      || r.architecturalRole === 'PROTECTED_STAIR_ENCLOSURE').map(r => r.boundary),
  ]);
  for (const stack of building.mep?.stacks ?? []) {
    obstacles.push(mepPipeFootprint(stack.position, stack.outerDiameterMm));
  }
  const blocked = obstacles.map(bounds);
  const placedPolys: Polygon[] = [];
  const sites: ServiceStackSite[] = [];
  for (const root of profile[0]!.ducts) {
    const beforeRoot = sites.length;
    let common = bounds(root);
    for (const { ducts } of profile.slice(1)) {
      const match = ducts
        .map(d => intersection(common, bounds(d)))
        .filter((b): b is Box => b !== undefined)
        .sort((a, b) => b.w * b.h - a.w * a.h)[0];
      if (!match) { common = { ...common, w: 0 }; break; }
      common = match;
    }
    if (common.w) {
      // A facade divided into wall segments should not fragment the usable
      // rectangle behind it. Merge only abutting, co-linear bounding strips.
      const commonPoly = createRect(common.x, common.y, common.w, common.h);
      const local: Box[] = [];
      for (let oi = 0; oi < blocked.length; oi++) {
        const blocker = blocked[oi]!;
        const cut = intersection(common, blocker);
        if (!cut) continue;
        // Skip diagonal obstacles whose AABB grazes the duct corner without
        // actually intersecting the duct rectangle (e.g. triangle hypotenuse wall).
        const obsPoly = oi < obstacles.length ? obstacles[oi] : undefined;
        if (obsPoly && hardeningOverlapArea(obsPoly, commonPoly) < 0.001) continue;
        const strip = local.find(b => b.y === cut.y && b.h === cut.h &&
          b.x <= cut.x + cut.w && cut.x <= b.x + b.w ||
          b.x === cut.x && b.w === cut.w && b.y <= cut.y + cut.h && cut.y <= b.y + b.h);
        if (!strip) { local.push(cut); continue; }
        const right = Math.max(strip.x+strip.w,cut.x+cut.w), top = Math.max(strip.y+strip.h,cut.y+cut.h);
        strip.x = Math.min(strip.x,cut.x); strip.y = Math.min(strip.y,cut.y);
        strip.w = right - strip.x; strip.h = top - strip.y;
      }
      let free = [common];
      for (const blocker of local) {
        if (intersection(common, blocker)) free = free.flatMap(b => subtract(b, blocker));
      }
      for (const site of free.flatMap(b => fitGrid(b, demand))) {
        const slot = createRect(site.x, site.y, site.w, site.h);
        // Entire polygon containment, including edges across a concave notch.
        const covers = (p: Polygon) => hardeningOverlapArea(p, slot) >= site.w * site.h - 0.001;
        if (profile.every(p => p.ducts.some(covers) && (!p.openings || p.openings.some(covers)))) {
          sites.push(site);
          blocked.push(site);
          placedPolys.push(slot);
        }
      }
    }
    // Rotated rectangular ducts (triangle_wedge, y_shape_triwing) cannot fit
    // axis-aligned stacks inside their AABB when angled walls slice the corner.
    // Search in the duct's own edge frame and verify exact world containment.
    if (sites.length === beforeRoot && root.points.length >= 4) {
      let bestEdge = { len: 0, ox: 0, oy: 0, ux: 1, uy: 0 };
      for (let i = 0; i < root.points.length; i++) {
        const a = root.points[i]!, b = root.points[(i + 1) % root.points.length]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len > bestEdge.len) bestEdge = { len, ox: a.x, oy: a.y, ux: (b.x - a.x) / len, uy: (b.y - a.y) / len };
      }
      const isRotated = Math.abs(bestEdge.ux) > 1e-4 && Math.abs(bestEdge.uy) > 1e-4;
      if (isRotated && bestEdge.len >= PLUMB_SHAFT_MIN.depthMm) {
        const { ox, oy, ux, uy } = bestEdge;
        const vx = -uy, vy = ux;
        const toLocal = (p: Polygon): Polygon => ({
          points: p.points.map(pt => ({ x: (pt.x - ox) * ux + (pt.y - oy) * uy, y: (pt.x - ox) * vx + (pt.y - oy) * vy })),
        });
        const toWorld = (b: Box): Polygon => ({
          points: [
            [b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h],
          ].map(([lx, ly]) => ({ x: ox + lx! * ux + ly! * vx, y: oy + lx! * uy + ly! * vy })),
        });
        const rootBox = bounds(root);
        let commonL = bounds(toLocal(root));
        for (const { ducts } of profile.slice(1)) {
          const match = ducts
            .map(d => intersection(commonL, bounds(toLocal(d))))
            .filter((b): b is Box => b !== undefined)
            .sort((a, b) => b.w * b.h - a.w * a.h)[0];
          if (!match) { commonL = { ...commonL, w: 0 }; break; }
          commonL = match;
        }
        if (commonL.w) {
          const localObs = [...obstacles, ...placedPolys]
            .filter(o => intersection(rootBox, bounds(o)) !== undefined)
            .map(o => bounds(toLocal(o)));
          // Tolerate sub-micron rotation drift during intermediate subtraction;
          // every emitted stack is strictly PLUMB_SHAFT_MIN and re-checked in world space.
          const pad = (b: Box): Box => ({ x: b.x - 1e-3, y: b.y - 1e-3, w: b.w + 2e-3, h: b.h + 2e-3 });
          let freeL = [pad(commonL)];
          for (const blocker of localObs) {
            if (freeL.some(b => intersection(b, blocker) !== undefined)) {
              const next: Box[] = [];
              for (const b of freeL) {
                const hit = intersection(b, blocker);
                if (!hit) { next.push(b); continue; }
                const isRotUsable = (c: Box) =>
                  Math.min(c.w, c.h) >= PLUMB_SHAFT_MIN.widthMm - 0.05 &&
                  Math.max(c.w, c.h) >= PLUMB_SHAFT_MIN.depthMm - 0.05;
                const v = [
                  { ...b, w: hit.x - b.x },
                  { ...b, x: hit.x + hit.w, w: b.x + b.w - hit.x - hit.w },
                  { ...hit, y: b.y, h: hit.y - b.y },
                  { ...hit, y: hit.y + hit.h, h: b.y + b.h - hit.y - hit.h },
                ].filter(isRotUsable);
                const h = [
                  { ...b, h: hit.y - b.y },
                  { ...b, y: hit.y + hit.h, h: b.y + b.h - hit.y - hit.h },
                  { ...hit, x: b.x, w: hit.x - b.x },
                  { ...hit, x: hit.x + hit.w, w: b.x + b.w - hit.x - hit.w },
                ].filter(isRotUsable);
                const areaSum = (l: Box[]) => l.reduce((s, c) => s + c.w * c.h, 0);
                next.push(...(areaSum(h) > areaSum(v) ? h : v));
              }
              freeL = next;
            }
          }
          // Expand tiny float deficit (<0.05 mm) back to nominal only so fitGrid
          // emits strict PLUMB_SHAFT_MIN slots centered cleanly in the clear duct.
          const snapBox = (b: Box): Box => {
            const dw = b.w >= PLUMB_SHAFT_MIN.widthMm - 0.05 && b.w < PLUMB_SHAFT_MIN.widthMm ? PLUMB_SHAFT_MIN.widthMm - b.w : 0;
            const dh = b.h >= PLUMB_SHAFT_MIN.widthMm - 0.05 && b.h < PLUMB_SHAFT_MIN.widthMm ? PLUMB_SHAFT_MIN.widthMm - b.h : 0;
            return { x: b.x - dw / 2, y: b.y - dh / 2, w: b.w + dw, h: b.h + dh };
          };
          for (const localSite of freeL.flatMap(b => fitGrid(snapBox(b), demand))) {
            const slot = toWorld(localSite);
            const area = localSite.w * localSite.h;
            const covers = (p: Polygon) => hardeningOverlapArea(p, slot) >= area - 0.5;
            const clearOfObs = [...obstacles, ...placedPolys].every(o =>
              intersection(bounds(o), bounds(slot)) === undefined || hardeningOverlapArea(o, slot) < 0.5,
            );
            if (clearOfObs && profile.every(p => p.ducts.some(covers) && (!p.openings || p.openings.some(covers)))) {
              const cx = slot.points.reduce((s, pt) => s + pt.x, 0) / slot.points.length;
              const cy = slot.points.reduce((s, pt) => s + pt.y, 0) / slot.points.length;
              const placed: ServiceStackSite = {
                x: cx - localSite.w / 2,
                y: cy - localSite.h / 2,
                w: localSite.w,
                h: localSite.h,
                boundary: slot,
              };
              sites.push(placed);
              placedPolys.push(slot);
            }
          }
        }
      }
    }
  }
  return sites;
}
