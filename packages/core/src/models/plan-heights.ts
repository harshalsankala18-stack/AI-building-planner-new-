import type { Building, Door, Window } from '../types/building';
import { architecturalWallHeight, isPhysicalBoundary } from './architectural-semantics';

/** Read dimensions from model entities in millimetres. A local elevation
 * is not evidence of ground level, waterproofing, or statutory clearance.
 * Match the canonical 3D projection's slab assumption when omitted. */
export function auditPlanHeights(building: Building) {
  const errors: string[] = [];
  const review = new Set<string>();
  const sorted = [...building.floors].sort((a,b) => a.level - b.level);
  const { finishedGroundElevationMm: ground, plinthFloorLevel: level } = building.metadata?.siteLevels ?? {};
  const plinth = sorted.find(f => f.level === level);
  const datum = plinth?.floorUse === 'ROOF' ? undefined : plinth?.elevationMm;
  if (ground !== undefined && !Number.isFinite(ground)) errors.push('Invalid finished ground elevation.');
  if (level !== undefined && (!Number.isInteger(level) || !plinth || plinth.floorUse === 'ROOF')) {
    errors.push('The selected plinth floor must be a modelled floor below the terrace.');
  }
  const plinthHeightMm = Number.isFinite(ground) && Number.isFinite(datum) ? datum! - ground! : null;
  if (plinthHeightMm === null) review.add('Supply finished ground elevation and identify the plinth floor on the same datum.');
  else if (plinthHeightMm <= 0) review.add('Plinth is at or below external ground. Check the site levels and drainage.');

  const floors = sorted.map((floor, i) => {
    const elevation = floor.elevationMm;
    const next = sorted[i + 1]?.elevationMm;
    const span = Number.isFinite(next) && Number.isFinite(elevation) ? next! - elevation! : floor.floorHeight;
    const slab = floor.slabThicknessMm ?? 150;
    const clear = span - slab;
    if (!Number.isFinite(elevation)) review.add('One or more floor elevations are missing.');
    if (floor.slabThicknessMm === undefined) review.add('Confirm the assumed 150 mm slab and check beam and lintel clearances.');
    if (!Number.isFinite(clear) || clear <= 0 || slab <= 0 || span !== floor.floorHeight) {
      errors.push(floor.id + ' has inconsistent floor or slab levels.');
    }
    const walls = new Map(floor.walls.map(w => [w.id, w]));
    const rooms = new Map(floor.rooms.map(r => [r.id, r]));
    const opening = (o: Door | Window) => {
      const wall = walls.get(o.wallId);
      const window = 'sillHeight' in o;
      const bottom = window ? o.sillHeight : (o.sillHeightMm ?? 0);
      const head = bottom + o.height;
      const passage = !window && o.type === 'open_passage';
      const limit = wall && isPhysicalBoundary(wall) ? Math.min(clear, architecturalWallHeight(wall, clear)) : clear;
      const roomIds = window ? [o.roomId] : [...o.connectsRooms];
      if (!wall || (!isPhysicalBoundary(wall) && !passage) || ![bottom, o.height, head, limit].every(Number.isFinite) ||
          bottom < 0 || o.height <= 0 || head > limit ||
          (o.heightMm !== undefined && o.heightMm !== o.height) ||
          (o.sillHeightMm !== undefined && o.sillHeightMm !== bottom)) {
        errors.push(o.id + ' has inconsistent dimensions or exceeds its host or slab clearance.');
      }
      if (window) review.add('Verify sill protection, glazing, flashing and perimeter seals against the project details.');
      return { id: o.id, wallId: o.wallId, type: o.type, roomIds,
        unitIds: [...new Set(roomIds.map(id => rooms.get(id)?.unitId).filter((id): id is string => !!id))],
        bottomMm: bottom, heightMm: o.height, headMm: head,
        headElevationMm: Number.isFinite(elevation) ? elevation! + head : null, remainingMm: limit - head };
    };
    const parapets = floor.walls.filter(w => w.wallUse === 'PARAPET' || w.boundaryRole === 'PARAPET' ||
      w.boundaryRole === 'GUARDRAIL').map(w => {
      const height = w.heightMm;
      if (height === undefined) review.add('A parapet or guard height is unspecified.');
      else if (!Number.isFinite(height) || height <= 0 || height > clear) errors.push(w.id + ' has an invalid guard height.');
      return { id: w.id, roomIds: w.roomIds, unitIds: w.unitIds ?? [], heightMm: height ?? null,
        topElevationMm: Number.isFinite(elevation) && Number.isFinite(height) ? elevation! + height! : null };
    });
    if (!parapets.length && (floor.floorUse === 'ROOF' || floor.rooms.some(r => r.type === 'balcony'))) {
      review.add(floor.id + ' has no modelled parapet or guard. Verify exposed edges.');
    }
    return { floorId: floor.id, level: floor.level, elevationMm: elevation ?? null, floorHeightMm: span,
      slabThicknessMm: slab, slabAssumed: floor.slabThicknessMm === undefined, clearHeightMm: clear,
      windows: floor.windows.map(opening), doors: floor.doors.map(opening), parapets };
  });
  return { plinthFloorLevel: level ?? null, finishedGroundElevationMm: ground ?? null, plinthHeightMm,
    floors, errors, review: [...review], professionalReviewRequired: true as const };
}
