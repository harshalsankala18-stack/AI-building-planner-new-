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
  isPhysicalBoundary,
  architecturalWallHeight,
  type Building,
  type CornerWindowConfig,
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

/** Point at `offset` along a wall. Axis-aligned walls snap to the 10 mm grid;
 * oblique walls keep the exact point so the opening stays on the wall line. */
function alongWall(start: Point, offset: number, dx: number, dy: number): Point {
  const x = start.x + offset * dx,
    y = start.y + offset * dy;
  return Math.abs(dx) < 1e-9 || Math.abs(dy) < 1e-9 ? { x: snap(x), y: snap(y) } : { x, y };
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
const COMMON_CORE_RE = /\b(common\s*circulation|lift|stair|corridor|lobby)\b/i;

function isVoidOrShaftRoom(room?: Room): boolean {
  if (!room) return false;
  if (room.type === RoomType.ServiceShaft || room.type === RoomType.OTS) return true;
  if (room.spaceUse === 'VOID' || room.openToSky) return true;
  return VOID_OR_SHAFT_RE.test(`${room.name ?? ''} ${room.id ?? ''}`);
}

function isCommonCirculationRoom(room?: Room): boolean {
  if (!room || isVoidOrShaftRoom(room)) return false;
  if (room.spaceUse === 'COMMON' || room.spaceUse === 'CORE') return true;
  return !room.unitId && COMMON_CORE_RE.test(`${room.name ?? ''} ${room.id ?? ''}`);
}

function isWalkableCommonCirculation(room?: Room): boolean {
  if (!isCommonCirculationRoom(room) || !room) return false;
  if (room.type === RoomType.Staircase) return false;
  if (/\b(lift\s*shaft|elevator\s*shaft)\b/i.test(`${room.name ?? ''} ${room.id ?? ''}`)) return false;
  return (
    room.type === RoomType.Corridor ||
    room.type === RoomType.Foyer ||
    /\b(corridor|lobby|foyer|common\s*circulation|passage)\b/i.test(`${room.name ?? ''} ${room.id ?? ''}`)
  );
}

function isMainEntryDoor(door?: Door): boolean {
  if (!door) return false;
  return (
    door.category === 'main_entry_single' ||
    door.category === 'main_entry_double' ||
    door.category === 'main_entrance'
  );
}

function isPassageRoom(room?: Room): boolean {
  if (!room || isVoidOrShaftRoom(room) || isCommonCirculationRoom(room)) return false;
  if (room.type === RoomType.Corridor) return true;
  return PASSAGE_NAME_RE.test(room.name ?? '') || PASSAGE_NAME_RE.test(room.id ?? '');
}

function isOpenCirculationRoom(room?: Room): boolean {
  if (!room || isVoidOrShaftRoom(room) || isCommonCirculationRoom(room)) return false;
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
  cornerClearance = 150,
): number | null {
  if (wallLength < widthMm + cornerClearance * 2) return null;

  // Try preferred position first (e.g. center)
  const preferredOffset = snap(wallLength * preferredRatio);
  if (canFitOpening(wallLength, preferredOffset, widthMm, existingIntervals, cornerClearance, 200, openingKind)) {
    return preferredOffset;
  }

  // Search candidate offsets from center outwards
  const step = 100;
  for (let delta = step; delta < wallLength / 2; delta += step) {
    const offPlus = snap(preferredOffset + delta);
    if (canFitOpening(wallLength, offPlus, widthMm, existingIntervals, cornerClearance, 200, openingKind)) {
      return offPlus;
    }
    const offMinus = snap(preferredOffset - delta);
    if (canFitOpening(wallLength, offMinus, widthMm, existingIntervals, cornerClearance, 200, openingKind)) {
      return offMinus;
    }
  }

  return null;
}

function getRoomBox(room: Room): { minX: number; maxX: number; minY: number; maxY: number } {
  const pts = room.boundary?.points;
  if (pts && pts.length >= 3) {
    return {
      minX: Math.min(...pts.map(p => p.x)),
      maxX: Math.max(...pts.map(p => p.x)),
      minY: Math.min(...pts.map(p => p.y)),
      maxY: Math.max(...pts.map(p => p.y)),
    };
  }
  return {
    minX: room.x,
    maxX: room.x + room.width,
    minY: room.y,
    maxY: room.y + room.height,
  };
}

function isWallAdjacentToRoom(wall: Wall, room: Room, toleranceMm = 180): boolean {
  if (wall.roomIds?.includes(room.id)) return true;
  const box = getRoomBox(room);
  const mx = (wall.startPoint.x + wall.endPoint.x) / 2;
  const my = (wall.startPoint.y + wall.endPoint.y) / 2;
  const dx = Math.abs(wall.endPoint.x - wall.startPoint.x);
  const dy = Math.abs(wall.endPoint.y - wall.startPoint.y);
  if (dy <= 30) {
    // Horizontal wall
    const nearEdge = Math.abs(my - box.minY) <= toleranceMm || Math.abs(my - box.maxY) <= toleranceMm;
    const wMinX = Math.min(wall.startPoint.x, wall.endPoint.x);
    const wMaxX = Math.max(wall.startPoint.x, wall.endPoint.x);
    return nearEdge && Math.min(wMaxX, box.maxX) - Math.max(wMinX, box.minX) >= 900;
  }
  if (dx <= 30) {
    // Vertical wall
    const nearEdge = Math.abs(mx - box.minX) <= toleranceMm || Math.abs(mx - box.maxX) <= toleranceMm;
    const wMinY = Math.min(wall.startPoint.y, wall.endPoint.y);
    const wMaxY = Math.max(wall.startPoint.y, wall.endPoint.y);
    return nearEdge && Math.min(wMaxY, box.maxY) - Math.max(wMinY, box.minY) >= 900;
  }
  return (
    mx >= box.minX - toleranceMm &&
    mx <= box.maxX + toleranceMm &&
    my >= box.minY - toleranceMm &&
    my <= box.maxY + toleranceMm
  );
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
  // Roof access is already placed by the terrace planner. Equipment zones and
  // outdoor decks do not need residential doors or ventilation windows.
  if (rooms.length === 0 || floor.floorUse === 'ROOF' || /TERRACE|ROOF/i.test(floor.name ?? '')) {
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

  // If walls are missing, synthesize split & merged perimeter/dividing walls from rooms
  if (walls.length === 0) {
    const xBreaks = Array.from(new Set(rooms.flatMap(r => { const b = getRoomBox(r); return [b.minX, b.maxX]; }))).sort((a, b) => a - b);
    const yBreaks = Array.from(new Set(rooms.flatMap(r => { const b = getRoomBox(r); return [b.minY, b.maxY]; }))).sort((a, b) => a - b);
    const segMap = new Map<string, { p1: Point; p2: Point; roomIds: Set<string> }>();
    const addSplitSeg = (p1: Point, p2: Point, roomId: string) => {
      if (Math.abs(p1.x - p2.x) < 1 && Math.abs(p1.y - p2.y) < 1) return;
      const key = p1.x <= p2.x && (p1.x < p2.x || p1.y <= p2.y)
        ? `${p1.x},${p1.y}-${p2.x},${p2.y}`
        : `${p2.x},${p2.y}-${p1.x},${p1.y}`;
      let entry = segMap.get(key);
      if (!entry) {
        entry = { p1, p2, roomIds: new Set() };
        segMap.set(key, entry);
      }
      entry.roomIds.add(roomId);
    };
    for (const r of rooms) {
      const b = getRoomBox(r);
      const xs = xBreaks.filter(x => x >= b.minX && x <= b.maxX);
      const ys = yBreaks.filter(y => y >= b.minY && y <= b.maxY);
      for (let i = 0; i < xs.length - 1; i++) {
        addSplitSeg({ x: xs[i]!, y: b.minY }, { x: xs[i + 1]!, y: b.minY }, r.id);
        addSplitSeg({ x: xs[i]!, y: b.maxY }, { x: xs[i + 1]!, y: b.maxY }, r.id);
      }
      for (let i = 0; i < ys.length - 1; i++) {
        addSplitSeg({ x: b.minX, y: ys[i]! }, { x: b.minX, y: ys[i + 1]! }, r.id);
        addSplitSeg({ x: b.maxX, y: ys[i]! }, { x: b.maxX, y: ys[i + 1]! }, r.id);
      }
    }
    let wallSeq = 1;
    const rLookup = new Map(rooms.map(r => [r.id, r]));
    for (const seg of segMap.values()) {
      const rIds = Array.from(seg.roomIds);
      const touchesBalcony = rIds.some(id => rLookup.get(id)?.type === RoomType.Balcony);
      const isOuter = rIds.length <= 1;
      const wallUse = isOuter ? (touchesBalcony ? 'BALCONY' : 'EXTERNAL') : 'INTERNAL_PARTITION';
      walls.push({
        id: `wall_${floor.id}_${wallSeq++}`,
        floorId: floor.id,
        startPoint: seg.p1,
        endPoint: seg.p2,
        thickness: isOuter ? (touchesBalcony ? 180 : 230) : 150,
        type: isOuter ? WallType.External : WallType.Internal,
        wallUse,
        roomIds: rIds,
        hasOpening: false,
        loadBearing: isOuter,
      });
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
    const explicitMainEntry = isMainEntryDoor(d);
    const touchesCommon = isCommonCirculationRoom(rA) || isCommonCirculationRoom(rB);
    // Stage V2 NO_BEDROOM_THROUGH_BEDROOM: strictly reject any pre-existing bedroom<->bedroom door
    if (!explicitMainEntry && rA && rB && rA.type === RoomType.Bedroom && rB.type === RoomType.Bedroom) {
      continue;
    }
    const isSameUnitPassageMerge = !explicitMainEntry && !touchesCommon && isPassageRoom(rA) && isPassageRoom(rB);
    const isSameUnit = Boolean(rA?.unitId && rB?.unitId && rA.unitId === rB.unitId);
    const isKitchenOpenPair =
      d.category !== 'kitchen_hinged' &&
      !explicitMainEntry &&
      !touchesCommon &&
      Boolean(rA && rB) &&
      ((rA!.type === RoomType.Kitchen && (rB!.type === RoomType.Dining || rB!.type === RoomType.Living)) ||
        (rB!.type === RoomType.Kitchen && (rA!.type === RoomType.Dining || rA!.type === RoomType.Living)));
    const hw = wallMap.get(d.wallId);
    const hwLen = hw ? dist(hw.startPoint, hw.endPoint) : 1200;
    const safePassageW = Math.max(700, Math.min(d.width || 900, Math.floor((hwLen - 220) / 10) * 10));
    const normalizedDoor: Door =
      isSameUnitPassageMerge
        ? {
            ...d,
            ...(hw
              ? {
                  position: {
                    x: Math.round((hw.startPoint.x + hw.endPoint.x) / 2),
                    y: Math.round((hw.startPoint.y + hw.endPoint.y) / 2),
                  },
                }
              : {}),
            type: DoorType.OpenPassage,
            category: 'cased_archway',
            leafCount: 0,
            width: safePassageW,
          }
        : isKitchenOpenPair
          ? {
              ...d,
              type: DoorType.OpenPassage,
              category: 'open_kitchen_archway',
              leafCount: 0,
              width: Math.min(Math.max(1800, d.width || 1800), Math.max(900, Math.floor((hwLen - 160) / 10) * 10)),
            }
          : !explicitMainEntry && !touchesCommon && isSameUnit && isOpenCirculationRoom(rA) && isOpenCirculationRoom(rB) && d.type !== DoorType.OpenPassage
            ? { ...d, type: DoorType.OpenPassage, category: 'cased_archway', leafCount: 0 }
            : d;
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

  // 1. Group residential rooms by unit (keep Common/Core circulation separate when units exist).
  // Service/parking/roof floors without dwelling units must never be treated as a
  // synthetic "default-unit" apartment with residential main-entry doors.
  const hasExplicitUnits = rooms.some(r => Boolean(r.unitId));
  const isNonDwellingServiceFloor =
    !hasExplicitUnits &&
    (String(floor.floorUse) === 'STILT_PARKING' || String(floor.floorUse) === 'BASEMENT' || String(floor.floorUse) === 'ROOF');
  if (isNonDwellingServiceFloor) {
    return {
      floor: { ...floor, doors, windows },
      doorlessRoomCount: 0,
      unventilatedRoomCount: 0,
      synthesizedDoors: 0,
      synthesizedWindows: 0,
    };
  }
  const commonCirculationRooms = rooms.filter(isWalkableCommonCirculation);
  const unitRoomsMap = new Map<string, Room[]>();
  for (const r of rooms) {
    if (isVoidOrShaftRoom(r)) continue;
    if (hasExplicitUnits && !r.unitId) continue;
    if (!hasExplicitUnits && isCommonCirculationRoom(r)) continue;
    const uId = r.unitId || 'default-unit';
    if (!unitRoomsMap.has(uId)) unitRoomsMap.set(uId, []);
    unitRoomsMap.get(uId)!.push(r);
  }

  let newlyAddedDoors = 0;
  let newlyAddedWindows = 0;

  for (const [_unitId, unitRooms] of unitRoomsMap.entries()) {
    if (unitRooms.length === 0) continue;

    // A. Identify Primary Living / Entrance Room
    const livingRoom = unitRooms.find(r =>
      r.type === RoomType.Living ||
      r.type === RoomType.Drawing ||
      /\bliving\b/i.test(r.name)
    );
    const unitFoyer = unitRooms.find(r =>
      r.type === RoomType.Foyer ||
      /\bfoyer\b/i.test(r.name)
    );
    const entranceRoom = livingRoom ?? unitFoyer ?? unitRooms[0]!;
    const unitRoomIdSet = new Set(unitRooms.map(r => r.id));

    // Check if unit already has an explicit main entry door (or solid entry door to common/outside)
    const existingEntryIdx = doors.findIndex(d => {
      if (d.type === DoorType.OpenPassage || d.category === 'cased_archway') return false;
      if (d.category === 'balcony_sliding_glass') return false;
      const connectsUnit = d.connectsRooms?.some(rId => unitRoomIdSet.has(rId));
      if (!connectsUnit) return false;
      if (isMainEntryDoor(d)) return true;
      return d.connectsRooms.some(rId => {
        if (rId === '__outside__') return true;
        const other = roomById.get(rId);
        return isWalkableCommonCirculation(other);
      });
    });

    if (existingEntryIdx >= 0) {
      const existingEntry = doors[existingEntryIdx]!;
      if (!isMainEntryDoor(existingEntry)) {
        const normalizedWidth = Math.max(1050, Math.min(1200, existingEntry.width || 1050));
        doors[existingEntryIdx] = {
          ...existingEntry,
          width: normalizedWidth,
          height: 2100,
          type: existingEntry.type === DoorType.Double ? DoorType.Double : DoorType.Single,
          category: existingEntry.type === DoorType.Double ? 'main_entry_double' : 'main_entry_single',
          leafCount: existingEntry.type === DoorType.Double ? 2 : 1,
          style: 'solid_timber',
        };
      }
    } else {
      // Find separating wall between Living (preferred) / Foyer and Common Circulation, else Exterior wall
      type EntryCandidate = { wall: Wall; targetRoom: Room; commonRoom?: Room; priority: number };
      const entryCandidates: EntryCandidate[] = [];

      const entryTargets = [livingRoom, unitFoyer, entranceRoom].filter((r, i, arr): r is Room => Boolean(r) && arr.indexOf(r) === i);
      for (const target of entryTargets) {
        for (const w of walls) {
          if (w.wallUse === 'BALCONY' || w.wallUse === 'PARAPET' || w.wallUse === 'SHAFT') continue;
          const isCanonicalAptWall = w.id.includes('::apt-wall:');
          if (isCanonicalAptWall ? !w.roomIds.includes(target.id) : !isWallAdjacentToRoom(w, target)) continue;

          // Tier 1: Wall separating target (Living/Foyer) from Common Circulation (corridor/lobby/foyer)
          for (const common of commonCirculationRooms) {
            if (isCanonicalAptWall ? w.roomIds.includes(common.id) : isWallAdjacentToRoom(w, common)) {
              const prio = target.id === livingRoom?.id ? 1 : 2;
              entryCandidates.push({ wall: w, targetRoom: target, commonRoom: common, priority: prio });
            }
          }

          // Tier 2: Exterior wall (for single-family houses or units without common corridor)
          const isExternal = w.wallUse === 'EXTERNAL' || w.type === WallType.External || w.roomIds.length <= 1;
          if (isExternal) {
            const prio = target.id === livingRoom?.id ? 3 : 4;
            entryCandidates.push({ wall: w, targetRoom: target, priority: prio });
          }
        }
      }

      // Sort by priority (Common->Living first, then Common->Foyer, then Exterior->Living) and longer walls first
      entryCandidates.sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return dist(b.wall.startPoint, b.wall.endPoint) - dist(a.wall.startPoint, a.wall.endPoint);
      });

      for (const cand of entryCandidates) {
        const w = cand.wall;
        const wallLen = dist(w.startPoint, w.endPoint);
        const preferredWidth = wallLen >= 2400 && unitRooms.length >= 7 ? 1200 : 1050;
        const intervals = wallIntervals.get(w.id) ?? [];
        const offset =
          findOpeningOffset(wallLen, preferredWidth, intervals, 0.45, 'door', 150) ??
          findOpeningOffset(wallLen, 1050, intervals, 0.5, 'door', 50);

        if (offset !== null) {
          const doorWidth = wallLen >= preferredWidth + 300 && preferredWidth >= 1050 ? preferredWidth : 1050;
          const dx = (w.endPoint.x - w.startPoint.x) / wallLen;
          const dy = (w.endPoint.y - w.startPoint.y) / wallLen;
          const { x: posX, y: posY } = alongWall(w.startPoint, offset, dx, dy);

          const catalogItem = DOOR_CATALOG.find(c => c.category === 'main_entry_single')!;
          const newDoor: Door = {
            id: `door_main_${floor.id}_${cand.targetRoom.id}_${doorSeq++}`,
            floorId: floor.id,
            wallId: w.id,
            position: { x: posX, y: posY },
            width: doorWidth,
            height: 2100,
            type: catalogItem.type,
            swingDirection: SwingDirection.Inward,
            connectsRooms: cand.commonRoom
              ? [cand.commonRoom.id, cand.targetRoom.id]
              : ['__outside__', cand.targetRoom.id],
            category: 'main_entry_single',
            placement: cand.commonRoom ? 'interior' : 'exterior',
            leafCount: 1,
            styleId: catalogItem.styleId,
            style: 'solid_timber',
          };

          doors.push(newDoor);
          intervals.push({
            start: offset - doorWidth / 2,
            end: offset + doorWidth / 2,
            type: 'door',
            id: newDoor.id,
          });
          if (!w.id.includes('::apt-wall:')) {
            if (!w.roomIds.includes(cand.targetRoom.id)) (w.roomIds as string[]).push(cand.targetRoom.id);
            if (cand.commonRoom && !w.roomIds.includes(cand.commonRoom.id)) (w.roomIds as string[]).push(cand.commonRoom.id);
          }
          (w as any).hasOpening = true;
          newlyAddedDoors++;
          break;
        }
      }
    }

    // B. Build Reachability Graph via fixed-point transitive closure + BFS to ensure 100% reachable rooms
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
          const wallLen = dist(sharedWall.startPoint, sharedWall.endPoint);
          // Contiguous passages or OPEN_BOUNDARY emit a massless OpenPassage edge so closure & BFS see continuity
          if (isPassageMerge || isOpenBoundaryWall(sharedWall)) {
            if (!doors.some(d => d.connectsRooms.includes(currentRoom.id) && d.connectsRooms.includes(targetRoom.id))) {
              doors.push({
                id: `door_${floor.id}_${currentRoom.id}_${targetRoom.id}_${doorSeq++}`,
                floorId: floor.id,
                wallId: sharedWall.id,
                position: {
                  x: Math.round((sharedWall.startPoint.x + sharedWall.endPoint.x) / 2),
                  y: Math.round((sharedWall.startPoint.y + sharedWall.endPoint.y) / 2),
                },
                width: Math.max(700, Math.min(1800, Math.floor((wallLen - 220) / 10) * 10)),
                height: 2100,
                type: DoorType.OpenPassage,
                swingDirection: SwingDirection.Inward,
                connectsRooms: [currentRoom.id, targetRoom.id],
                category: 'cased_archway',
                placement: 'interior',
                leafCount: 0,
                styleId: 'FLUSH_TIMBER',
                style: 'cased_archway',
              });
            }
            connectedRoomIds.add(targetRoom.id);
            queue.push(targetRoom.id);
            continue;
          }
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
            doorWidth = wallLen >= 2000 ? 1800 : Math.max(1200, snap(wallLen - 200));
            doorType = DoorType.Sliding;
            leafCount = 2;
            styleId = 'SLIDING_UPVC';
          } else if (targetRoom.type === RoomType.Kitchen && (currentRoom.type === RoomType.Dining || currentRoom.type === RoomType.Living)) {
            category = 'open_kitchen_archway';
            doorWidth = wallLen >= 1960 ? Math.min(3200, Math.max(1800, snap(wallLen - 160))) : Math.max(1200, snap(wallLen - 120));
            doorType = DoorType.OpenPassage;
            leafCount = 0;
          } else if (targetRoom.type === RoomType.Kitchen) {
            category = wallLen >= 1600 ? 'open_kitchen_archway' : 'bedroom_hinged';
            doorWidth = wallLen >= 1600 ? Math.min(2400, Math.max(1800, snap(wallLen - 160))) : 900;
            doorType = wallLen >= 1600 ? DoorType.OpenPassage : DoorType.Single;
            leafCount = wallLen >= 1600 ? 0 : 1;
          }

          const clearance = targetRoom.type === RoomType.Balcony && wallLen <= doorWidth + 260 ? 80 : 150;
          const offset = findOpeningOffset(wallLen, doorWidth, intervals, 0.5, 'door', clearance);
          if (offset !== null) {
            const dx = (sharedWall.endPoint.x - sharedWall.startPoint.x) / wallLen;
            const dy = (sharedWall.endPoint.y - sharedWall.startPoint.y) / wallLen;
            const { x: posX, y: posY } = alongWall(sharedWall.startPoint, offset, dx, dy);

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
        const openKitchenPair =
          Boolean(r.unitId && r.unitId === otherRoom?.unitId) &&
          ((r.type === RoomType.Kitchen && (otherRoom?.type === RoomType.Dining || otherRoom?.type === RoomType.Living)) ||
            (otherRoom?.type === RoomType.Kitchen && (r.type === RoomType.Dining || r.type === RoomType.Living)));
        const openBetween =
          openKitchenPair ||
          (Boolean(r.unitId && r.unitId === otherRoom?.unitId) &&
            isOpenCirculationRoom(r) &&
            isOpenCirculationRoom(otherRoom));
        const isBalcony = r.type === RoomType.Balcony || otherRoom?.type === RoomType.Balcony;
        const doorWidth = openKitchenPair
          ? (wallLen >= 1960 ? Math.min(3200, Math.max(1800, snap(wallLen - 160))) : Math.max(1200, snap(wallLen - 120)))
          : openBetween
            ? Math.min(1800, Math.max(1200, Math.round(wallLen - 300)))
            : isBalcony
              ? (wallLen >= 2000 ? 1800 : Math.max(1200, snap(wallLen - 200)))
              : r.type === RoomType.Bathroom ? 750 : 900;
        const clearance = (isBalcony || openKitchenPair) && wallLen <= doorWidth + 260 ? 80 : 150;
        const offset = findOpeningOffset(wallLen, doorWidth, intervals, 0.5, 'door', clearance);

        if (offset !== null) {
          const dx = (candidateSharedWall.endPoint.x - candidateSharedWall.startPoint.x) / wallLen;
          const dy = (candidateSharedWall.endPoint.y - candidateSharedWall.startPoint.y) / wallLen;
          const { x: posX, y: posY } = alongWall(candidateSharedWall.startPoint, offset, dx, dy);

          const category: DoorCategory = openKitchenPair
            ? ('open_kitchen_archway' as DoorCategory)
            : openBetween
              ? 'cased_archway'
              : isBalcony
                ? 'balcony_sliding_glass'
                : r.type === RoomType.Bathroom
                  ? 'bathroom_flush'
                  : 'bedroom_hinged';

          const newDoor: Door = {
            id: `door_${floor.id}_${r.id}_${otherRoomId}_${doorSeq++}`,
            floorId: floor.id,
            wallId: candidateSharedWall.id,
            position: { x: posX, y: posY },
            width: doorWidth,
            height: 2100,
            type: openBetween ? DoorType.OpenPassage : isBalcony ? DoorType.Sliding : DoorType.Single,
            swingDirection: SwingDirection.Inward,
            connectsRooms: [otherRoomId, r.id],
            category,
            placement: isBalcony ? 'exterior' : 'interior',
            leafCount: openBetween ? 0 : isBalcony ? 2 : 1,
            styleId: isBalcony ? 'SLIDING_UPVC' : 'FLUSH_TIMBER',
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
        isPhysicalBoundary(w) && w.roomIds.includes(r.id) &&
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

        if (hw.wallCurve === 'arc_chord') {
          category = 'curved_panoramic_glazing';
          winWidth = Math.min(1800, Math.max(900, snap(wallLen - 200)));
          winHeight = 2250;
          sillHeight = 100;
          winType = WindowType.Fixed;
          leafCount = 2;
          styleId = 'FIXED_GLAZING';
        } else if (r.type === RoomType.Living) {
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

        // A shaft edge may be an open line or guardrail. A window requires
        // a full physical host and must fit below its actual head limit.
        if (sillHeight + winHeight > architecturalWallHeight(hw, floor.floorHeight)) continue;
        const offset = findOpeningOffset(wallLen, winWidth, intervals, 0.5);
        if (offset !== null) {
          const dx = (hw.endPoint.x - hw.startPoint.x) / wallLen;
          const dy = (hw.endPoint.y - hw.startPoint.y) / wallLen;
          const { x: posX, y: posY } = alongWall(hw.startPoint, offset, dx, dy);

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
    if (isVoidOrShaftRoom(r) || isPassageRoom(r) || isCommonCirculationRoom(r)) continue;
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
 * Stage V1: Converts exterior 90° corners of prioritized rooms (Bedrooms first, then Living)
 * into coordinated CornerWindow legs touching right at `cornerPoint` with zero corner masonry stub.
 */
function synthesizeCornerWindowsForFloor(
  floor: Floor,
  walls: readonly Wall[],
  windows: readonly Window[],
  cornerCfg: CornerWindowConfig,
): readonly Window[] {
  if (!cornerCfg || cornerCfg.style === 'none') return windows;
  if (floor.floorUse === 'STILT_PARKING' || floor.floorUse === 'ROOF') return windows;

  const isBedroom = (r: Room) =>
    r.type === RoomType.Bedroom ||
    /bed|master/i.test(r.name) ||
    r.tags?.some(t => /bed|master/i.test(t));
  const isLiving = (r: Room) => r.type === RoomType.Living || /living|hall|drawing/i.test(r.name);

  const candidateRooms = [
    ...floor.rooms.filter(r => isBedroom(r)),
    ...(cornerCfg.roomPriority === 'all_corners' ? floor.rooms.filter(r => isLiving(r) && !isBedroom(r)) : []),
  ];
  if (candidateRooms.length === 0) return windows;

  const exteriorWalls = walls.filter(
    w =>
      w.wallUse === 'EXTERNAL' ||
      w.type === WallType.External ||
      ((w.roomIds?.length ?? 0) <= 1 && w.wallUse !== 'BALCONY' && w.wallUse !== 'PARAPET' && w.wallUse !== 'SHAFT'),
  );
  if (exteriorWalls.length < 2) return windows;

  const nextWindows = [...windows];
  const usedCornerKeys = new Set<string>();
  const usedRooms = new Set<string>();
  let cornerSeq = 1;

  for (const room of candidateRooms) {
    if (usedRooms.has(room.id)) continue;
    const roomExtWalls = exteriorWalls.filter(w => isWallAdjacentToRoom(w, room));
    if (roomExtWalls.length < 2) continue;

    let bestPair: {
      wA: Wall;
      wB: Wall;
      cornerPt: Point;
      farA: Point;
      farB: Point;
      lenA: number;
      lenB: number;
    } | null = null;

    for (let i = 0; i < roomExtWalls.length; i++) {
      for (let j = i + 1; j < roomExtWalls.length; j++) {
        const wA = roomExtWalls[i]!;
        const wB = roomExtWalls[j]!;
        const pairs: Array<[Point, Point, Point, Point]> = [
          [wA.startPoint, wA.endPoint, wB.startPoint, wB.endPoint],
          [wA.startPoint, wA.endPoint, wB.endPoint, wB.startPoint],
          [wA.endPoint, wA.startPoint, wB.startPoint, wB.endPoint],
          [wA.endPoint, wA.startPoint, wB.endPoint, wB.startPoint],
        ];
        for (const [aNear, aFar, bNear, bFar] of pairs) {
          if (dist(aNear, bNear) > 85) continue;
          const lenA = dist(aNear, aFar);
          const lenB = dist(bNear, bFar);
          if (lenA < 1350 || lenB < 1350) continue;
          const ua = { x: (aFar.x - aNear.x) / lenA, y: (aFar.y - aNear.y) / lenA };
          const ub = { x: (bFar.x - bNear.x) / lenB, y: (bFar.y - bNear.y) / lenB };
          // Must meet close to 90 degrees
          if (Math.abs(ua.x * ub.x + ua.y * ub.y) > 0.2) continue;
          const cKey = `${Math.round(aNear.x / 100)}_${Math.round(aNear.y / 100)}`;
          if (usedCornerKeys.has(cKey)) continue;
          if (!bestPair || Math.min(lenA, lenB) > Math.min(bestPair.lenA, bestPair.lenB)) {
            bestPair = {
              wA,
              wB,
              cornerPt: { x: Math.round((aNear.x + bNear.x) / 2), y: Math.round((aNear.y + bNear.y) / 2) },
              farA: aFar,
              farB: bFar,
              lenA,
              lenB,
            };
          }
        }
      }
    }

    if (!bestPair) continue;

    const { wA, wB, cornerPt, farA, farB, lenA, lenB } = bestPair;
    const legAMm = Math.min(cornerCfg.legAMm ?? 1500, Math.max(1200, Math.floor((lenA - 200) / 50) * 50));
    const legBMm = Math.min(cornerCfg.legBMm ?? 1500, Math.max(1200, Math.floor((lenB - 200) / 50) * 50));
    const uA = { x: (farA.x - cornerPt.x) / lenA, y: (farA.y - cornerPt.y) / lenA };
    const uB = { x: (farB.x - cornerPt.x) / lenB, y: (farB.y - cornerPt.y) / lenB };
    const legAEnd = { x: snap(cornerPt.x + uA.x * legAMm), y: snap(cornerPt.y + uA.y * legAMm) };
    const legBEnd = { x: snap(cornerPt.x + uB.x * legBMm), y: snap(cornerPt.y + uB.y * legBMm) };
    const groupId = `corner_${floor.id}_${room.id}_${cornerSeq++}`;

    // Remove plain single windows on either leg belonging to this room so corner glazing stays clean
    for (let idx = nextWindows.length - 1; idx >= 0; idx--) {
      const existing = nextWindows[idx]!;
      if (existing.kind === 'corner_window') continue;
      if (existing.roomId === room.id && (existing.wallId === wA.id || existing.wallId === wB.id)) {
        nextWindows.splice(idx, 1);
      }
    }

    const baseWinProps = {
      floorId: floor.id,
      height: cornerCfg.lintelHeightMm ? Math.max(1200, cornerCfg.lintelHeightMm - (cornerCfg.sillHeightMm ?? 450)) : 2000,
      heightMm: cornerCfg.lintelHeightMm ? Math.max(1200, cornerCfg.lintelHeightMm - (cornerCfg.sillHeightMm ?? 450)) : 2000,
      sillHeight: cornerCfg.sillHeightMm ?? 450,
      sillHeightMm: cornerCfg.sillHeightMm ?? 450,
      type: cornerCfg.style === 'curved_corner' ? WindowType.Fixed : WindowType.Sliding,
      roomId: room.id,
      category: cornerCfg.style === 'curved_corner' ? 'curved_panoramic_glazing' : 'sliding_wide',
      placement: 'exterior' as const,
      kind: 'corner_window' as const,
      cornerStyle: cornerCfg.style,
      cornerPoint: cornerPt,
      legAEnd,
      legBEnd,
      legAMm,
      legBMm,
      mullionCount: 2,
      curveGroupId: groupId,
      ...(cornerCfg.style === 'curved_corner' ? { curveRadiusMm: cornerCfg.curveRadiusMm ?? 950 } : {}),
    };

    nextWindows.push(
      {
        ...baseWinProps,
        id: `cwin_${groupId}_A`,
        wallId: wA.id,
        position: { x: cornerPt.x + uA.x * (legAMm / 2), y: cornerPt.y + uA.y * (legAMm / 2) },
        width: legAMm,
        widthMm: legAMm,
      },
      {
        ...baseWinProps,
        id: `cwin_${groupId}_B`,
        wallId: wB.id,
        position: { x: cornerPt.x + uB.x * (legBMm / 2), y: cornerPt.y + uB.y * (legBMm / 2) },
        width: legBMm,
        widthMm: legBMm,
      },
    );

    usedCornerKeys.add(`${Math.round(cornerPt.x / 100)}_${Math.round(cornerPt.y / 100)}`);
    usedRooms.add(room.id);
    if (cornerSeq > 4) break;
  }

  return nextWindows;
}

export interface PrivateRoomIndependenceAudit {
  readonly bedroomThroughBedroomCount: number;
  readonly isolatedBedroomIds: readonly string[];
  readonly bedroomToBedroomDoors: readonly string[];
  readonly passed: boolean;
}

/**
 * Hard architectural graph invariant audit: runs BFS from each unit's Main Entry Door
 * without traversing out of any Bedroom/Study node, asserting ZERO bedroom<->bedroom
 * doors and 100% independent bedroom access.
 */
export function auditPrivateRoomIndependence(building: Building): PrivateRoomIndependenceAudit {
  const isolatedBedroomIds: string[] = [];
  const bedroomToBedroomDoors: string[] = [];

  for (const floor of building.floors) {
    if (floor.floorUse === 'STILT_PARKING' || floor.floorUse === 'ROOF') continue;
    const roomById = new Map(floor.rooms.map(r => [r.id, r]));

    for (const d of floor.doors) {
      if (!d.connectsRooms || d.connectsRooms.length < 2) continue;
      const r0 = roomById.get(d.connectsRooms[0]!);
      const r1 = roomById.get(d.connectsRooms[1]!);
      if (r0?.type === RoomType.Bedroom && r1?.type === RoomType.Bedroom) {
        bedroomToBedroomDoors.push(d.id);
      }
    }

    const unitGroups = floor.apartmentUnits?.length
      ? floor.apartmentUnits.map(u => floor.rooms.filter(r => r.unitId === u.id))
      : [floor.rooms];

    for (const unitRooms of unitGroups) {
      if (unitRooms.length === 0) continue;
      const unitIds = new Set(unitRooms.map(r => r.id));
      const entryTargets = floor.doors
        .filter(
          d =>
            isMainEntryDoor(d) &&
            d.connectsRooms.some(id => unitIds.has(id)),
        )
        .flatMap(d => d.connectsRooms.filter(id => unitIds.has(id)));
      const seed =
        entryTargets[0] ??
        unitRooms.find(r => r.type === RoomType.Living)?.id ??
        unitRooms.find(r => r.type === RoomType.Dining)?.id;
      if (!seed) continue;

      const visited = new Set<string>([seed]);
      const queue = [seed];
      for (let i = 0; i < queue.length; i++) {
        const curId = queue[i]!;
        const curRoom = roomById.get(curId);
        if (!curRoom) continue;
        // Private rooms are leaf nodes — BFS may NOT walk through a bedroom to reach another room
        if (curRoom.type === RoomType.Bedroom || curRoom.type === RoomType.Study) {
          continue;
        }
        for (const d of floor.doors) {
          if (!d.connectsRooms.includes(curId)) continue;
          for (const nextId of d.connectsRooms) {
            if (nextId !== curId && unitIds.has(nextId) && !visited.has(nextId)) {
              visited.add(nextId);
              queue.push(nextId);
            }
          }
        }
      }

      for (const bed of unitRooms.filter(r => r.type === RoomType.Bedroom)) {
        if (!visited.has(bed.id)) {
          isolatedBedroomIds.push(bed.id);
        }
      }
    }
  }

  const bedroomThroughBedroomCount = bedroomToBedroomDoors.length + isolatedBedroomIds.length;
  return {
    bedroomThroughBedroomCount,
    isolatedBedroomIds,
    bedroomToBedroomDoors,
    passed: bedroomThroughBedroomCount === 0,
  };
}

/**
 * Synthesizes openings across all floors in a canonical building.
 */
export function synthesizeBuildingOpenings(building: Building): Building {
  const cornerCfg = building.metadata?.cornerWindowConfig;
  const updatedFloors = building.floors.map(floor => {
    const res = synthesizeFloorOpenings(floor);
    const finalWindows =
      cornerCfg && cornerCfg.style !== 'none'
        ? synthesizeCornerWindowsForFloor(res.floor, res.floor.walls, res.floor.windows, cornerCfg)
        : res.floor.windows;
    return finalWindows === res.floor.windows
      ? res.floor
      : { ...res.floor, windows: finalWindows };
  });

  return {
    ...building,
    floors: updatedFloors,
  };
}
