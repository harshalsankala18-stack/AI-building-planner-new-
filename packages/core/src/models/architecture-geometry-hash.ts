import type { Building, Floor } from '../types/building';

/** 64-bit FNV-1a over a UTF-16 string, rendered as 16 hex chars (browser and Node safe). */
function fnv1a64(text: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) {
    h ^= BigInt(text.charCodeAt(i));
    h = (h * prime) & mask;
  }
  return h.toString(16).padStart(16, '0');
}

const r = (v: number) => Math.round(v);

export function structuralFloorRole(floor: Floor): string {
  const name = (floor.name ?? '').toUpperCase();
  if (floor.floorUse === 'BASEMENT') return 'B';
  if (floor.floorUse === 'STILT_PARKING') return 'S';
  if (floor.floorUse === 'ROOF' || name.includes('TERRACE')) return 'T';
  if (name.includes('REFUGE')) return 'R';
  return 'F';
}

/** Floors that carry a structural storey, in elevation order. */
export function activeStructuralFloors(building: Building): readonly Floor[] {
  return [...building.floors].sort((a, b) => a.level - b.level);
}

/** Number of structural levels the architectural model asks for (one storey per floor plate). */
export function activeBuildingStructuralLevelCount(building: Building): number {
  return Math.max(1, activeStructuralFloors(building).length);
}

/**
 * Deterministic hash of everything the structural frame is derived from:
 * floor stack (count, roles, heights), plate polygons, columns, walls, the
 * massing shape and vertical cores. Any architectural edit that can move a
 * load path changes the hash and invalidates cached structural results.
 */
export function architectureGeometryHash(building: Building): string {
  const parts: string[] = [];
  for (const floor of activeStructuralFloors(building)) {
    const cores = floor.rooms
      .filter(room => room.type === 'lift' || room.type === 'staircase')
      .map(room => room.type[0] + room.boundary.points.map(p => r(p.x) + ',' + r(p.y)).join(';'))
      .sort();
    parts.push(
      [
        'L' + floor.level,
        structuralFloorRole(floor),
        r(floor.floorHeight ?? 0),
        floor.buildingShape ?? '',
        floor.boundary.points.map(p => r(p.x) + ',' + r(p.y)).join(';'),
        (floor.columns ?? [])
          .map(c => [r(c.position.x), r(c.position.y), r(c.width), r(c.depth), c.shape, c.isStructural ? 1 : 0].join(','))
          .sort()
          .join('|'),
        floor.walls
          .map(w => [r(w.startPoint.x), r(w.startPoint.y), r(w.endPoint.x), r(w.endPoint.y), r(w.thickness ?? 0)].join(','))
          .sort()
          .join('|'),
        cores.join('|'),
      ].join('#'),
    );
  }
  const shape = building.floors.find(f => f.buildingShape)?.buildingShape ?? '';
  return fnv1a64(shape + '@' + parts.join('\n'));
}

