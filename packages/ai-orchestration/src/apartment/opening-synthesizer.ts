/**
 * Canonical Opening Synthesizer (§Stage B1).
 *
 * Implements the Single-Synthesis Rule for Doors and Windows:
 * - 100% room reachability via BFS from Main Entrance (doorlessRoomCount === 0).
 * - 100% natural exterior ventilation for habitable rooms & bathrooms (unventilatedRoomCount === 0).
 * - Categorized Doors & Windows Catalog with correct widths, heights, sill heights, leaf counts, and styles.
 * - Non-overlapping openings with >= 150mm corner clearance and >= 200mm inter-opening clearance.
 */

import {
  type Building,
  type Floor,
  type Room,
  type Wall,
  type Door,
  type Window,
  type Point,
  RoomType,
  WallType,
  DoorType,
  WindowType,
  SwingDirection,
  type DoorCategory,
  type WindowCategory,
  DOOR_CATALOG,
} from '@ai-floor-planner/core';

function snap(val: number, grid = 10): number {
  return Math.round(val / grid) * grid;
}

function dist(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

interface OpeningInterval {
  start: number;
  end: number;
  type: 'door' | 'window';
  id: string;
}

const PASSAGE_NAME_RE = /\b(passage|corridor|lobby|common_circulation|private\s*suite\s*access)\b/i;
const OPEN_CIRC_NAME_RE = /\b(passage|foyer|dining|living|private\s*suite\s*access)\b/i;
const isOpenBoundaryWall = (w?: Wall) => (w?.wallUse as string | undefined) === 'OPEN_BOUNDARY';

const VOID_OR_SHAFT_RE = /\b(ots|shaft|duct|void)\b|open[-_\s]*to[-_\s]*sky|light\s*and\s*air|plumbing\s*duct/i;
const COMMON_CORE_RE = /\b(common\s*circulation|lift|stair|corridor)\b/i;

function isVoidOrShaftRoom(room?: Room): boolean {
  if (!room) return false;
  if (room.type === RoomType.ServiceShaft) return true;
  return VOID_OR_SHAFT_RE.test(`${room.name ?? ''} ${room.id ?? ''}`);
}

function isPassageRoom(room?: Room): boolean {
  if (!room || isVoidOrShaftRoom(room)) return false;
  if (room.type === RoomType.Corridor) return true;
  return PASSAGE_NAME_RE.test(room.name ?? '') || PASSAGE_NAME_RE.test(room.id ?? '');
}

function isOpenCirculationRoom(room?: Room): boolean {
  if (!room || isVoidOrShaftRoom(room)) return false;
  if (!room.unitId && COMMON_CORE_RE.test(`${room.name ?? ''} ${room.id ?? ''}`)) {
    return false;
  }
  if (
    room.type === RoomType.Corridor ||
    room.type === RoomType.Foyer ||
    room.type === RoomType.Dining ||
    room.type === RoomType.Living
  ) {
    return true;
  }
  return OPEN_CIRC_NAME_RE.test(room.name ?? '') || OPEN_CIRC_NAME_RE.test(room.id ?? '');
}

function isAttachedBathroomRoom(room: Room): boolean {
  if (room.type !== RoomType.Bathroom) return false;
  return (
    room.bathroomAccessClass === 'ATTACHED' ||
    Boolean(room.bathroomOwnerRoomId) ||
    /\b(master\s*toilet|toilet\s*0?2|attached|ensuite)\b/i.test(`${room.name ?? ''} ${room.id ?? ''}`)
  );
}

function extractBedroomKey(room: Room): string | null {
  const txt = `${room.id ?? ''} ${room.name ?? ''}`.toLowerCase();
  if (/master[_\s]*bed/.test(txt)) return 'master_bed';
  if (/bed[_\s]*0?2/.test(txt)) return 'bed_2';
  if (/bed[_\s]*0?3/.test(txt)) return 'bed_3';
  if (/bed[_\s]*0?4/.test(txt)) return 'bed_4';
  return null;
}

function isAllowedInteriorDoorPair(rA?: Room, rB?: Room): boolean {
  if (!rA || !rB) return false;
  if (isVoidOrShaftRoom(rA) || isVoidOrShaftRoom(rB)) return false;
  // Never connect two separate bedrooms directly together
  if (rA.type === RoomType.Bedroom && rB.type === RoomType.Bedroom) return false;
  // Never connect wardrobe/store directly to bathroom/toilet
  const isWardrobe = (r: Room) => /\b(wardrobe|dressing|store)\b/i.test(`${r.name ?? ''} ${r.id ?? ''}`);
  if ((isWardrobe(rA) && rB.type === RoomType.Bathroom) || (isWardrobe(rB) && rA.type === RoomType.Bathroom)) {
    return false;
  }
  // Attached bathrooms only connect to their owner bedroom
  for (const [bath, other] of [[rA, rB], [rB, rA]] as const) {
    if (isAttachedBathroomRoom(bath)) {
      if (bath.bathroomOwnerRoomId) {
        if (bath.bathroomOwnerRoomId !== other.id) return false;
      } else if (other.type !== RoomType.Bedroom) {
        return false;
      }
    }
    if (bath.type === RoomType.Balcony) {
      if (other.type !== RoomType.Living && other.type !== RoomType.Dining && other.type !== RoomType.Bedroom) {
        return false;
      }
      const balconyKey = extractBedroomKey(bath);
      const otherKey = extractBedroomKey(other);
      if (balconyKey && other.type === RoomType.Bedroom && otherKey && balconyKey !== otherKey) {
        return false;
      }
      if (balconyKey && other.type !== RoomType.Bedroom) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Checks if an opening of width `widthMm` can fit on a wall of length `wallLength`
 * at offset `centerOffset` without overlapping existing openings or violating 150mm corner clearance.
 */
function canFitOpening(
  wallLength: number,
  centerOffset: number,
  widthMm: number,
  existingIntervals: OpeningInterval[],
  cornerClearance = 150,
  minSpacing = 200,
  openingKind: 'door' | 'window' = 'door',
): boolean {
  const half = widthMm / 2;
  const start = centerOffset - half;
  const end = centerOffset + half;

  if (start < cornerClearance || end > wallLength - cornerClearance) {
    return false;
  }

  for (const iv of existingIntervals) {
    const reqSpacing = openingKind === 'door' && iv.type === 'door' ? Math.max(minSpacing, 950) : minSpacing;
    if (start < iv.end + reqSpacing && end > iv.start - reqSpacing) {
      return false;
    }
  }

  return true;
}

/**
 * Finds a suitable center offset for an opening on a wall.
 */
function findOpeningOffset(
  wallLength: number,
  widthMm: number,
  existingIntervals: OpeningInterval[],
  preferredRatio = 0.5,
  openingKind: 'door' | 'window' = 'door',
): number | null {
  if (wallLength < widthMm + 300) return null;

  // Try preferred position first (e.g. center)
  const preferredOffset = snap(wallLength * preferredRatio);
  if (canFitOpening(wallLength, preferredOffset, widthMm, existingIntervals, 150, 200, openingKind)) {
    return preferredOffset;
  }

  // Search candidate offsets from center outwards
  const step = 100;
  for (let delta = step; delta < wallLength / 2; delta += step) {
    const offPlus = snap(preferredOffset + delta);
    if (canFitOpening(wallLength, offPlus, widthMm, existingIntervals, 150, 200, openingKind)) {
      return offPlus;
    }
    const offMinus = snap(preferredOffset - delta);
    if (canFitOpening(wallLength, offMinus, widthMm, existingIntervals, 150, 200, openingKind)) {
      return offMinus;
    }
  }

  return null;
}

/**
 * Synthesizes complete, categorized doors and windows for a single floor.
 */
export function synthesizeFloorOpenings(floor: Floor): {
  floor: Floor;
  doorlessRoomCount: number;
  unventilatedRoomCount: number;
  synthesizedDoors: number;
  synthesizedWindows: number;
} {
  const rooms = [...(floor.rooms ?? [])];
  if (rooms.length === 0) {
    return {
      floor,
      doorlessRoomCount: 0,
      unventilatedRoomCount: 0,
      synthesizedDoors: 0,
      synthesizedWindows: 0,
    };
  }

  const walls: Wall[] = (floor.walls && floor.walls.length > 0)
    ? floor.walls.map(w => ({ ...w, roomIds: [...(w.roomIds ?? [])] }))
    : [];

  // If walls are missing, synthesize perimeter and dividing walls from rooms
  if (walls.length === 0) {
    let wallSeq = 1;
    for (const r of rooms) {
      const rx2 = r.x + r.width;
      const ry2 = r.y + r.height;
      const corners: [Point, Point][] = [
        [{ x: r.x, y: r.y }, { x: rx2, y: r.y }],
        [{ x: rx2, y: r.y }, { x: rx2, y: ry2 }],
        [{ x: rx2, y: ry2 }, { x: r.x, y: ry2 }],
        [{ x: r.x, y: ry2 }, { x: r.x, y: r.y }],
      ];
      for (const [p1, p2] of corners) {
        walls.push({
          id: `wall_${floor.id}_${wallSeq++}`,
          floorId: floor.id,
          startPoint: p1,
          endPoint: p2,
          thickness: 230,
          type: WallType.Internal,
          wallUse: 'INTERNAL_PARTITION',
          roomIds: [r.id],
          hasOpening: false,
          loadBearing: true,
        });
      }
    }
  }

  const wallMap = new Map<string, Wall>();
  for (const w of walls) {
    wallMap.set(w.id, w);
  }

  // Track intervals per wall
  const wallIntervals = new Map<string, OpeningInterval[]>();
  for (const w of walls) {
    wallIntervals.set(w.id, []);
  }

  const doors: Door[] = [];
  const windows: Window[] = [];

  const roomById = new Map<string, Room>(rooms.map(r => [r.id, r]));

  // Helper to record existing openings (prune passage-to-passage swinging doors and < 950mm same-wall duplicates)
  for (const d of floor.doors ?? []) {
    const rA = d.connectsRooms?.[0] ? roomById.get(d.connectsRooms[0]) : undefined;
    const rB = d.connectsRooms?.[1] ? roomById.get(d.connectsRooms[1]) : undefined;
    if (isPassageRoom(rA) && isPassageRoom(rB)) {
      continue; // Merge contiguous passages cleanly without any door
    }
    const isSameUnit = Boolean(rA?.unitId && rB?.unitId && rA.unitId === rB.unitId);
    const normalizedDoor: Door =
      isSameUnit && isOpenCirculationRoom(rA) && isOpenCirculationRoom(rB) && d.type !== DoorType.OpenPassage
        ? { ...d, type: DoorType.OpenPassage, category: 'cased_archway', leafCount: 0 }
        : d;
    const hw = wallMap.get(normalizedDoor.wallId);
    if (hw) {
      const len = dist(hw.startPoint, hw.endPoint);
      const dx = (hw.endPoint.x - hw.startPoint.x) / (len || 1);
      const dy = (hw.endPoint.y - hw.startPoint.y) / (len || 1);
      const dpx = normalizedDoor.position?.x ?? hw.startPoint.x;
      const dpy = normalizedDoor.position?.y ?? hw.startPoint.y;
      const s = (dpx - hw.startPoint.x) * dx + (dpy - hw.startPoint.y) * dy;
      const wMm = normalizedDoor.width || 900;
      const ivs = wallIntervals.get(hw.id) ?? [];
      const tooCloseSameWall = ivs.some(
        iv => iv.type === 'door' && Math.abs((iv.start + iv.end) / 2 - s) < 950,
      );
      if (tooCloseSameWall) continue;
      ivs.push({
        start: s - wMm / 2,
        end: s + wMm / 2,
        type: 'door',
        id: normalizedDoor.id,
      });
      doors.push(normalizedDoor);
    }
  }

  for (const win of floor.windows ?? []) {
    const hw = wallMap.get(win.wallId);
    if (hw) {
      const len = dist(hw.startPoint, hw.endPoint);
      const dx = (hw.endPoint.x - hw.startPoint.x) / (len || 1);
      const dy = (hw.endPoint.y - hw.startPoint.y) / (len || 1);
      const wpx = win.position?.x ?? hw.startPoint.x;
      const wpy = win.position?.y ?? hw.startPoint.y;
      const s = (wpx - hw.startPoint.x) * dx + (wpy - hw.startPoint.y) * dy;
      const wMm = win.width || 1200;
      wallIntervals.get(hw.id)?.push({
        start: s - wMm / 2,
        end: s + wMm / 2,
        type: 'window',
        id: win.id,
      });
      windows.push(win);
    }
  }

  let doorSeq = doors.length + 1;
  let winSeq = windows.length + 1;

  // 1. Group rooms by unit (or treat entire floor as one unit if no unitId)
  const unitRoomsMap = new Map<string, Room[]>();
  for (const r of rooms) {
    const uId = r.unitId || 'default-unit';
    if (!unitRoomsMap.has(uId)) unitRoomsMap.set(uId, []);
    unitRoomsMap.get(uId)!.push(r);
  }

  let newlyAddedDoors = 0;
  let newlyAddedWindows = 0;

  for (const [_unitId, unitRooms] of unitRoomsMap.entries()) {
    // A. Identify Entrance Room
    const entranceRoom = unitRooms.find(r =>
      r.type === RoomType.Living ||
      r.type === RoomType.Foyer ||
      r.type === RoomType.Drawing ||
      r.name.toLowerCase().includes('living') ||
      r.name.toLowerCase().includes('foyer')
    ) ?? unitRooms[0]!;

    // Check if entrance room already has an exterior/entrance door
    const hasExternalDoor = doors.some(d =>
      d.connectsRooms?.includes(entranceRoom.id) &&
      (d.connectsRooms.includes('__outside__') || d.connectsRooms.some(rId => rId.includes('corridor') || rId.includes('lobby') || rId.includes('porch')))
    );

    if (!hasExternalDoor) {
      // Find an exterior or corridor-facing wall of the entrance room
      const candidateWalls = walls.filter(w =>
        w.roomIds.includes(entranceRoom.id) &&
        (w.wallUse === 'EXTERNAL' || w.wallUse === 'COMMON_CORRIDOR' || w.type === WallType.External || w.roomIds.length === 1)
      );

      for (const w of candidateWalls) {
        const wallLen = dist(w.startPoint, w.endPoint);
        const doorWidth = wallLen >= 2000 ? 1050 : 900;
        const intervals = wallIntervals.get(w.id) ?? [];
        const offset = findOpeningOffset(wallLen, doorWidth, intervals, 0.4);
        if (offset !== null) {
          const dx = (w.endPoint.x - w.startPoint.x) / wallLen;
          const dy = (w.endPoint.y - w.startPoint.y) / wallLen;
          const posX = snap(w.startPoint.x + offset * dx);
          const posY = snap(w.startPoint.y + offset * dy);

          const catalogItem = DOOR_CATALOG.find(c => c.category === 'main_entry_single')!;
          const newDoor: Door = {
            id: `door_main_${floor.id}_${entranceRoom.id}_${doorSeq++}`,
            floorId: floor.id,
            wallId: w.id,
            position: { x: posX, y: posY },
            width: catalogItem.defaultWidthMm,
            height: catalogItem.defaultHeightMm,
            type: catalogItem.type,
            swingDirection: SwingDirection.Inward,
            connectsRooms: ['__outside__', entranceRoom.id],
            category: catalogItem.category,
            placement: 'exterior',
            leafCount: catalogItem.leafCount,
            styleId: catalogItem.styleId,
            style: 'solid_timber',
          };

          doors.push(newDoor);
          intervals.push({
            start: offset - catalogItem.defaultWidthMm / 2,
            end: offset + catalogItem.defaultWidthMm / 2,
            type: 'door',
            id: newDoor.id,
          });
          (w as any).hasOpening = true;
          newlyAddedDoors++;
          break;
        }
      }
    }

    // B. Build Reachability Graph via fixed-point transitive closure + BFS to ensure 100% reachable rooms
    const unitRoomIdSet = new Set(unitRooms.map(r => r.id));
    const connectedRoomIds = new Set<string>();
    connectedRoomIds.add(entranceRoom.id);

    // Transitive fixed-point seed over existing unit doors & open-boundary / merged-passage walls
    let seededChanged = true;
    while (seededChanged) {
      seededChanged = false;
      for (const d of doors) {
        if (d.connectsRooms && d.connectsRooms.length >= 2) {
          const [r1, r2] = d.connectsRooms;
          if (unitRoomIdSet.has(r1) && unitRoomIdSet.has(r2)) {
            if (connectedRoomIds.has(r1) && !connectedRoomIds.has(r2)) {
              connectedRoomIds.add(r2);
              seededChanged = true;
            } else if (connectedRoomIds.has(r2) && !connectedRoomIds.has(r1)) {
              connectedRoomIds.add(r1);
              seededChanged = true;
            }
          }
        }
      }
      for (const w of walls) {
        if (!w.roomIds || w.roomIds.length < 2) continue;
        for (let i = 0; i < w.roomIds.length; i++) {
          for (let j = i + 1; j < w.roomIds.length; j++) {
            const r1 = w.roomIds[i]!;
            const r2 = w.roomIds[j]!;
            if (!unitRoomIdSet.has(r1) || !unitRoomIdSet.has(r2)) continue;
            const rm1 = roomById.get(r1);
            const rm2 = roomById.get(r2);
            const isImplicitlyOpen =
              isOpenBoundaryWall(w) ||
              (isPassageRoom(rm1) && isPassageRoom(rm2));
            if (!isImplicitlyOpen) continue;
            if (connectedRoomIds.has(r1) && !connectedRoomIds.has(r2)) {
              connectedRoomIds.add(r2);
              seededChanged = true;
            } else if (connectedRoomIds.has(r2) && !connectedRoomIds.has(r1)) {
              connectedRoomIds.add(r1);
              seededChanged = true;
            }
          }
        }
      }
    }

    // BFS queue
    const queue = Array.from(connectedRoomIds);
    let queueIdx = 0;

    while (queueIdx < queue.length) {
      const currentRoomId = queue[queueIdx++]!;
      const currentRoom = unitRooms.find(r => r.id === currentRoomId);
      if (!currentRoom || isVoidOrShaftRoom(currentRoom)) continue;

      for (const targetRoom of unitRooms) {
        if (connectedRoomIds.has(targetRoom.id) || isVoidOrShaftRoom(targetRoom)) continue;

        // Strict architectural privacy & connectivity rules
        if (!isAllowedInteriorDoorPair(currentRoom, targetRoom)) {
          continue;
        }

        // Check if currentRoom and targetRoom share a wall (400mm+ if open passage merge, else >= 950mm)
        const isPassageMerge = isPassageRoom(currentRoom) && isPassageRoom(targetRoom);
        const sharedWall = walls.find(w =>
          w.roomIds.includes(currentRoom.id) &&
          w.roomIds.includes(targetRoom.id) &&
          dist(w.startPoint, w.endPoint) >= (isPassageMerge || isOpenBoundaryWall(w) ? 400 : 950)
        );

        if (sharedWall) {
          // Contiguous passages or explicit OPEN_BOUNDARY merge cleanly with NO wall and NO door
          if (isPassageMerge || isOpenBoundaryWall(sharedWall)) {
            connectedRoomIds.add(targetRoom.id);
            queue.push(targetRoom.id);
            continue;
          }

          const wallLen = dist(sharedWall.startPoint, sharedWall.endPoint);
          const intervals = wallIntervals.get(sharedWall.id) ?? [];

          // Choose door category & dimensions
          let category: DoorCategory = 'bedroom_hinged';
          let doorWidth = 900;
          let doorType = DoorType.Single;
          let leafCount = 1;
          let styleId: any = 'FLUSH_TIMBER';

          if (
            currentRoom.unitId &&
            currentRoom.unitId === targetRoom.unitId &&
            isOpenCirculationRoom(currentRoom) &&
            isOpenCirculationRoom(targetRoom)
          ) {
            category = 'cased_archway';
            doorWidth = Math.min(1800, Math.max(1200, Math.round(wallLen - 300)));
            doorType = DoorType.OpenPassage;
            leafCount = 0;
          } else if (targetRoom.type === RoomType.Bathroom) {
            category = 'bathroom_flush';
            doorWidth = 750;
          } else if (targetRoom.type === RoomType.Balcony) {
            category = 'balcony_sliding_glass';
            doorWidth = wallLen >= 2000 ? 1800 : Math.max(1200, Math.round(wallLen - 300));
            doorType = DoorType.Sliding;
            leafCount = 2;
            styleId = 'SLIDING_UPVC';
          } else if (targetRoom.type === RoomType.Kitchen) {
            category = wallLen >= 1600 ? 'cased_archway' : 'bedroom_hinged';
            doorWidth = wallLen >= 1600 ? 1200 : 900;
            doorType = wallLen >= 1600 ? DoorType.OpenPassage : DoorType.Single;
            leafCount = wallLen >= 1600 ? 0 : 1;
          }

          const offset = findOpeningOffset(wallLen, doorWidth, intervals, 0.5, 'door');
          if (offset !== null) {
            const dx = (sharedWall.endPoint.x - sharedWall.startPoint.x) / wallLen;
            const dy = (sharedWall.endPoint.y - sharedWall.startPoint.y) / wallLen;
            const posX = snap(sharedWall.startPoint.x + offset * dx);
            const posY = snap(sharedWall.startPoint.y + offset * dy);

            const newDoor: Door = {
              id: `door_${floor.id}_${currentRoom.id}_${targetRoom.id}_${doorSeq++}`,
              floorId: floor.id,
              wallId: sharedWall.id,
              position: { x: posX, y: posY },
              width: doorWidth,
              height: 2100,
              type: doorType,
              swingDirection: SwingDirection.Inward,
              connectsRooms: [currentRoom.id, targetRoom.id],
              category,
              placement: targetRoom.type === RoomType.Balcony ? 'exterior' : 'interior',
              leafCount,
              styleId,
              style: category,
            };

            doors.push(newDoor);
            intervals.push({
              start: offset - doorWidth / 2,
              end: offset + doorWidth / 2,
              type: 'door',
              id: newDoor.id,
            });
            (sharedWall as any).hasOpening = true;
            newlyAddedDoors++;
            connectedRoomIds.add(targetRoom.id);
            queue.push(targetRoom.id);
          }
        }
      }
    }

    // Safety sweep: connect any remaining unconnected habitable rooms while respecting privacy guards
    for (const r of unitRooms) {
      if (connectedRoomIds.has(r.id) || isVoidOrShaftRoom(r)) continue;

      const candidateSharedWall = walls.find(w =>
        w.roomIds.includes(r.id) &&
        w.roomIds.some(otherId => {
          if (otherId === r.id || !connectedRoomIds.has(otherId)) return false;
          const otherRoom = roomById.get(otherId);
          return isAllowedInteriorDoorPair(r, otherRoom);
        }) &&
        dist(w.startPoint, w.endPoint) >= 900
      );

      if (candidateSharedWall) {
        const wallLen = dist(candidateSharedWall.startPoint, candidateSharedWall.endPoint);
        const intervals = wallIntervals.get(candidateSharedWall.id) ?? [];
        const otherRoomId = candidateSharedWall.roomIds.find(id => {
          if (id === r.id || !connectedRoomIds.has(id)) return false;
          return isAllowedInteriorDoorPair(r, roomById.get(id));
        })!;
        const otherRoom = roomById.get(otherRoomId);
        if ((isPassageRoom(r) && isPassageRoom(otherRoom)) || isOpenBoundaryWall(candidateSharedWall)) {
          connectedRoomIds.add(r.id);
          continue;
        }
        const openBetween =
          Boolean(r.unitId && r.unitId === otherRoom?.unitId) &&
          isOpenCirculationRoom(r) &&
          isOpenCirculationRoom(otherRoom);
        const doorWidth = openBetween
          ? Math.min(1800, Math.max(1200, Math.round(wallLen - 300)))
          : r.type === RoomType.Bathroom ? 750 : 900;
        const offset = findOpeningOffset(wallLen, doorWidth, intervals, 0.5, 'door');

        if (offset !== null) {
          const dx = (candidateSharedWall.endPoint.x - candidateSharedWall.startPoint.x) / wallLen;
          const dy = (candidateSharedWall.endPoint.y - candidateSharedWall.startPoint.y) / wallLen;
          const posX = snap(candidateSharedWall.startPoint.x + offset * dx);
          const posY = snap(candidateSharedWall.startPoint.y + offset * dy);

          const newDoor: Door = {
            id: `door_${floor.id}_${r.id}_${otherRoomId}_${doorSeq++}`,
            floorId: floor.id,
            wallId: candidateSharedWall.id,
            position: { x: posX, y: posY },
            width: doorWidth,
            height: 2100,
            type: openBetween ? DoorType.OpenPassage : DoorType.Single,
            swingDirection: SwingDirection.Inward,
            connectsRooms: [otherRoomId, r.id],
            category: openBetween ? 'cased_archway' : (r.type === RoomType.Bathroom ? 'bathroom_flush' : 'bedroom_hinged'),
            placement: 'interior',
            leafCount: openBetween ? 0 : 1,
            styleId: 'FLUSH_TIMBER',
          };

          doors.push(newDoor);
          intervals.push({
            start: offset - doorWidth / 2,
            end: offset + doorWidth / 2,
            type: 'door',
            id: newDoor.id,
          });
          (candidateSharedWall as any).hasOpening = true;
          newlyAddedDoors++;
          connectedRoomIds.add(r.id);
        }
      }
    }

    // C. Natural Ventilation & Daylight Windows
    for (const r of unitRooms) {
      if (r.type === RoomType.ServiceShaft || r.type === RoomType.Balcony || r.type === RoomType.Corridor) {
        continue;
      }

      // Check if room already has an exterior-facing window
      const hasVentWindow = windows.some(win => win.roomId === r.id);
      if (hasVentWindow) continue;

      // Find external or shaft-facing wall for this room
      const extWalls = walls.filter(w =>
        w.roomIds.includes(r.id) &&
        (w.wallUse === 'EXTERNAL' || w.type === WallType.External || w.wallUse === 'SHAFT' || w.roomIds.length === 1) &&
        w.wallUse !== 'BALCONY' &&
        w.wallUse !== 'PARAPET'
      );

      for (const hw of extWalls) {
        const wallLen = dist(hw.startPoint, hw.endPoint);
        const intervals = wallIntervals.get(hw.id) ?? [];

        // Determine window category & defaults
        let category: WindowCategory = 'casement_double';
        let winWidth = 1200;
        let winHeight = 1200;
        let sillHeight = 900;
        let winType = WindowType.Casement;
        let leafCount = 2;
        let styleId: any = 'CASEMENT_ALUMINUM';

        if (r.type === RoomType.Living) {
          category = 'sliding_wide';
          winWidth = wallLen >= 2400 ? 1800 : Math.max(1200, Math.round(wallLen - 400));
          winHeight = 1200;
          sillHeight = 900;
          winType = WindowType.Sliding;
          leafCount = 2;
          styleId = 'SLIDING_UPVC';
        } else if (r.type === RoomType.Bathroom) {
          category = 'bath_ventilator';
          winWidth = 600;
          winHeight = 600;
          sillHeight = 1650;
          winType = WindowType.Ventilator;
          leafCount = 1;
          styleId = 'CASEMENT_ALUMINUM';
        } else if (r.type === RoomType.Kitchen) {
          category = 'kitchen_casement';
          winWidth = Math.min(1050, Math.max(800, Math.round(wallLen - 300)));
          winHeight = 1050;
          sillHeight = 1050;
          winType = WindowType.Casement;
          leafCount = 2;
          styleId = 'CASEMENT_ALUMINUM';
        } else {
          // Bedrooms & other habitable rooms
          category = 'casement_double';
          winWidth = Math.min(1200, Math.max(900, Math.round(wallLen - 300)));
          winHeight = 1200;
          sillHeight = 900;
          winType = WindowType.Casement;
          leafCount = 2;
          styleId = 'CASEMENT_ALUMINUM';
        }

        const offset = findOpeningOffset(wallLen, winWidth, intervals, 0.5);
        if (offset !== null) {
          const dx = (hw.endPoint.x - hw.startPoint.x) / wallLen;
          const dy = (hw.endPoint.y - hw.startPoint.y) / wallLen;
          const posX = snap(hw.startPoint.x + offset * dx);
          const posY = snap(hw.startPoint.y + offset * dy);

          const newWindow: Window = {
            id: `win_${floor.id}_${r.id}_${winSeq++}`,
            floorId: floor.id,
            wallId: hw.id,
            position: { x: posX, y: posY },
            width: winWidth,
            height: winHeight,
            sillHeight,
            sillHeightMm: sillHeight,
            type: winType,
            roomId: r.id,
            category,
            placement: 'exterior',
            leafCount,
            styleId,
            style: category,
          };

          windows.push(newWindow);
          intervals.push({
            start: offset - winWidth / 2,
            end: offset + winWidth / 2,
            type: 'window',
            id: newWindow.id,
          });
          (hw as any).hasOpening = true;
          newlyAddedWindows++;
          break; // Satisfied ventilation for this room
        }
      }
    }
  }

  // Count unreached rooms and unventilated rooms
  let doorlessRoomCount = 0;
  let unventilatedRoomCount = 0;

  for (const r of rooms) {
    if (isVoidOrShaftRoom(r) || isPassageRoom(r)) continue;
    const hasDoor = doors.some(d => d.connectsRooms?.includes(r.id));
    if (!hasDoor) doorlessRoomCount++;

    if (r.type === RoomType.Living || r.type === RoomType.Bedroom || r.type === RoomType.Kitchen || r.type === RoomType.Bathroom) {
      const hasWindow = windows.some(w => w.roomId === r.id);
      if (!hasWindow) unventilatedRoomCount++;
    }
  }

  const updatedFloor: Floor = {
    ...floor,
    walls,
    doors,
    windows,
  };

  return {
    floor: updatedFloor,
    doorlessRoomCount,
    unventilatedRoomCount,
    synthesizedDoors: newlyAddedDoors,
    synthesizedWindows: newlyAddedWindows,
  };
}

/**
 * Synthesizes openings across all floors in a canonical building.
 */
export function synthesizeBuildingOpenings(building: Building): Building {
  const updatedFloors = building.floors.map(floor => {
    const res = synthesizeFloorOpenings(floor);
    return res.floor;
  });

  return {
    ...building,
    floors: updatedFloors,
  };
}
