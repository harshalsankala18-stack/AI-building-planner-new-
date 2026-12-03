import type { Building, Point } from '../types';

export interface ParkingBay {
  floorId: string;
  x: number;
  z: number;
  elevation: number;
  clearHeight: number;
  rotation: number;
}

// The rack, including posts, occupies 2.2 x 4.4 m. All tests below use canonical mm.
function contains(points: readonly Point[], x: number, y: number) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!,
      b = points[j]!;
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

export function canonicalParkingBays(building: Building): ParkingBay[] {
  const result: ParkingBay[] = [];
  for (const floor of building.floors) {
    if (floor.floorUse !== 'STILT_PARKING' && floor.floorUse !== 'BASEMENT')
      continue;
    for (const room of floor.rooms.filter((room) => room.type === 'parking')) {
      const across = room.width > room.height;
      const x = room.x + room.width / 2,
        y = room.y + room.height / 2;
      const dx = across ? 2200 : 1100,
        dy = across ? 1100 : 2200;
      const corners = [-dx, dx].flatMap((a) =>
        [-dy, dy].map((b) => ({ x: x + a, y: y + b })),
      );
      if (
        ![room.boundary, floor.boundary].every((poly) =>
          corners.every((p) => contains(poly.points, p.x, p.y)),
        )
      )
        continue;
      // A concave notch can pass between corners. Reject any polygon edge entering the rack.
      const crosses = (points: readonly Point[]) =>
        points.some((a, i) => {
          const b = points[(i + 1) % points.length]!;
          let lo = 0,
            hi = 1;
          for (const [start, end, min, max] of [
            [a.x, b.x, x - dx, x + dx],
            [a.y, b.y, y - dy, y + dy],
          ] as const) {
            if (start === end) {
              if (start <= min || start >= max) return false;
              continue;
            }
            const t = (min - start) / (end - start),
              u = (max - start) / (end - start);
            lo = Math.max(lo, Math.min(t, u));
            hi = Math.min(hi, Math.max(t, u));
          }
          return hi > lo;
        });
      if ([room.boundary, floor.boundary].some((poly) => crosses(poly.points)))
        continue;
      if (
        floor.voidBoundaries?.some(
          (poly) =>
            crosses(poly.points) ||
            corners.some((p) => contains(poly.points, p.x, p.y)),
        )
      )
        continue;
      if (
        floor.columns.some(
          (c) =>
            Math.abs(c.position.x - x) < dx + c.width / 2 + 400 &&
            Math.abs(c.position.y - y) < dy + c.depth / 2 + 400,
        )
      )
        continue;
      result.push({
        floorId: floor.id,
        x: x / 1000,
        z: y / 1000,
        elevation:
          (floor.elevationMm ?? floor.level * floor.floorHeight) / 1000,
        clearHeight:
          (floor.parkingClearHeightMm ?? floor.floorHeight - 220) / 1000,
        rotation: across ? Math.PI / 2 : 0,
      });
    }
  }
  return result;
}

// A patch of roof supported by a rectangular enclosed room. Exclude core and terrace
// obstructions; using an inscribed pad prevents pools from crossing a concave edge.
export function roofAmenityPads(building: Building) {
  const residential = building.floors
    .filter((f) => f.floorUse === 'RESIDENTIAL')
    .sort((a, b) => b.level - a.level)[0];
  const roof = building.floors.find((f) => f.floorUse === 'ROOF');
  if (!residential) return [];
  const obstructions =
    roof?.rooms.filter((r) => /stair|tank|machine|shaft|mumty/i.test(r.name)) ??
    [];
  return residential.rooms
    .filter(
      (r) =>
        r.unitId &&
        !r.openToSky &&
        r.width > 3200 &&
        r.height > 3200 &&
        r.boundary.points.length === 4 &&
        r.boundary.points.every(
          (p) =>
            (p.x === r.x || p.x === r.x + r.width) &&
            (p.y === r.y || p.y === r.y + r.height),
        ) &&
        !obstructions.some(
          (o) =>
            r.x < o.x + o.width &&
            r.x + r.width > o.x &&
            r.y < o.y + o.height &&
            r.y + r.height > o.y,
        ),
    )
    .sort((a, b) => b.area - a.area)
    .slice(0, 2)
    .map((r) => ({
      x: (r.x + r.width / 2) / 1000,
      z: (r.y + r.height / 2) / 1000,
      w: r.width / 1000 - 0.6,
      d: r.height / 1000 - 0.6,
    }));
}

/** The perimeter entry nearest the canonical vehicular ramp room, in site metres. */
export function basementRampEntry(building: Building) {
  const floor = building.floors.find((f) => f.floorUse === 'BASEMENT');
  const room = floor?.rooms.find((r) => r.tags.includes('ramp:1_in_8'));
  if (!floor || !room) return undefined;
  const px = room.x + room.width / 2,
    py = room.y + room.height / 2;
  const points = floor.boundary.points;
  const candidates = points.flatMap((a, i) => {
    const b = points[(i + 1) % points.length]!;
    const dx = b.x - a.x,
      dy = b.y - a.y,
      length = Math.hypot(dx, dy);
    if (length < 3600) return [];
    const along = Math.max(
      1800,
      Math.min(length - 1800, ((px - a.x) * dx + (py - a.y) * dy) / length),
    );
    const x = a.x + (along * dx) / length,
      z = a.y + (along * dy) / length;
    const nx = dy / length,
      nz = -dx / length;
    const sign = contains(points, x + nx, z + nz) ? -1 : 1;
    return [
      {
        x: x / 1000,
        z: z / 1000,
        nx: sign * nx,
        nz: sign * nz,
        distance: Math.hypot(x - px, z - py),
      },
    ];
  });
  return candidates.sort((a, b) => a.distance - b.distance)[0];
}
