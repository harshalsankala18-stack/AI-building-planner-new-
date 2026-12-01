import {
  deserializeBuilding,
  DeserializationError,
  withArchitecturalElements,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';

function isRoofOrTerraceFloor(floor: Floor): boolean {
  return floor.floorUse === 'ROOF' || /TERRACE|ROOF/i.test(floor.name ?? '');
}

function repairTerrace(floor: Floor): Floor {
  if (!isRoofOrTerraceFloor(floor)) return floor;
  const fixedWalls = floor.walls.map(wall => {
    const heightMm =
      wall.boundaryRole === 'OPEN_BOUNDARY'
        ? 0
        : wall.heightMm !== undefined && wall.heightMm > floor.floorHeight
          ? floor.floorHeight
          : wall.heightMm;
    return heightMm !== wall.heightMm ? { ...wall, heightMm } : wall;
  });
  const wallMap = new Map(fixedWalls.map(w => [w.id, w]));

  const removed = new Set<string>();
  const affectedWalls = new Set<string>();

  for (const door of floor.doors) {
    const role = wallMap.get(door.wallId)?.boundaryRole;
    if (role === 'OPEN_BOUNDARY' && door.type !== 'open_passage') {
      removed.add(door.id);
      affectedWalls.add(door.wallId);
    }
  }

  for (const win of floor.windows) {
    const role = wallMap.get(win.wallId)?.boundaryRole;
    if (role && role !== 'FULL_HEIGHT_WALL') {
      removed.add(win.id);
      affectedWalls.add(win.wallId);
    }
  }

  const doors = removed.size ? floor.doors.filter(d => !removed.has(d.id)) : floor.doors;
  const windows = removed.size ? floor.windows.filter(w => !removed.has(w.id)) : floor.windows;
  const hosts = new Set([...doors, ...windows].map(o => o.wallId));
  const walls = fixedWalls.map(w =>
    affectedWalls.has(w.id) ? { ...w, hasOpening: hosts.has(w.id) } : w,
  );

  if (
    !removed.size &&
    fixedWalls.every((w, idx) => w === floor.walls[idx])
  ) {
    return floor;
  }

  const nextFloor: Floor = { ...floor, doors, windows, walls };
  if (!nextFloor.architecture) return nextFloor;
  return withArchitecturalElements({
    id: 'repair',
    projectId: 'repair',
    name: 'repair',
    site: { plotWidth: 1, plotDepth: 1 },
    floors: [nextFloor],
    metadata: { projectId: 'repair' },
    version: 1,
    createdAt: '',
    updatedAt: '',
  } as unknown as Building).floors[0]!;
}

export function readCachedBuilding(snapshot: Building): Building {
  try {
    return deserializeBuilding(JSON.stringify(snapshot));
  } catch (error) {
    if (
      !(error instanceof DeserializationError) ||
      !error.errors.some(
        issue =>
          issue.message.includes('a door leaf cannot be hosted by an open boundary') ||
          issue.message.includes('window requires full-height wall') ||
          issue.message.includes('boundary exceeds floor height') ||
          issue.message.includes('architecture'),
      )
    ) {
      throw error;
    }
    const floors = snapshot.floors.map(repairTerrace);
    if (floors.every((floor, i) => floor === snapshot.floors[i])) throw error;
    return deserializeBuilding(JSON.stringify({ ...snapshot, floors }));
  }
}
