import { DoorType, RoomType, type Floor } from '@ai-floor-planner/core';
import { polygonArea } from '@ai-floor-planner/geometry-engine';

import { partitionFrame, partitionRecess } from './partition-recess';

/** Lengthen the glazed return of an existing open-air balcony when the public
 * room has too little exposed wall for its operable windows. */
export function recessLivingBalconies(floor: Floor): Floor {
  let working = floor;
  for (const living of floor.rooms.filter(
    (r) =>
      r.type === RoomType.Living &&
      r.ventilation &&
      !r.ventilation.meetsOpeningTargets,
  )) {
    const doors = working.doors.filter(
      (d) => d.type === DoorType.Sliding && d.connectsRooms.includes(living.id),
    );
    for (const door of doors) {
      const balcony = working.rooms.find(
        (r) =>
          r.type === RoomType.Balcony &&
          r.unitId === living.unitId &&
          door.connectsRooms.includes(r.id),
      );
      const wall = working.walls.find((w) => w.id === door.wallId);
      if (
        !balcony ||
        !wall ||
        !working.walls.some(
          (w) =>
            w.roomIds.includes(balcony.id) &&
            (w.roomIds.length === 1 ||
              w.roomIds.some((id) =>
                working.rooms
                  .find((r) => r.id === id)
                  ?.tags.includes('recess:perimeter'),
              )),
        )
      )
        continue;
      const { length, station, at } = partitionFrame(wall);
      if (length < door.width + 180) continue;
      const width = Math.min(length - 80, door.width + 500);
      // The recess can become the balcony's shortest span. Allow for the
      // perimeter wall before trading usable deck width for a glazed return.
      if (width < 1200 + 230) continue;
      const entryWidth = Math.min(door.width, width - 200);
      if (entryWidth < 900) continue;
      const lo = Math.max(
        40,
        Math.min(length - width - 40, station(door.position) - width / 2),
      );
      const neededGlass = Math.max(
        0,
        (0.2 - living.ventilation!.wfrPct / 100) * polygonArea(living.boundary),
      );
      const target = Math.min(
        2800,
        Math.max(
          1200,
          Math.ceil((neededGlass / (2 * 2200 * 0.75) + 300) / 100) * 100,
        ),
      );
      for (let depth = target; depth >= 1100; depth -= 100) {
        const excess = partitionRecess(
          working,
          wall,
          living,
          balcony,
          lo,
          lo + width,
          depth,
          door.id,
        );
        if (!excess || excess.given.area < 16e6) continue;
        const position = at(lo + width / 2, excess.inset);
        working = {
          ...excess.floor,
          doors: excess.floor.doors.map((d) =>
            d.id === door.id
              ? {
                  ...d,
                  width: entryWidth,
                  widthMm: entryWidth,
                  wallId: excess.walls[2]!.id,
                  position,
                }
              : d,
          ),
        };
        break;
      }
      if (working.rooms.find((r) => r.id === living.id) !== living) break;
    }
  }
  return working;
}
