/**
 * Deterministic Auto-Furnishing Engine for Apartments & Sites (§1B / Task 2).
 *
 * Automatically populates CanonicalFurnitureItem records on layer A-FURN for
 * all apartment rooms and site parking stalls according to architectural standards:
 * - Door-Swing & Circulation Safety (>= 600mm clearance from door swing arcs)
 * - Living / Dining: L-Sofa / Sectional, Coffee Table, TV Console, Dining Table + Chairs
 * - Master Bedroom / Bedroom: King/Queen Bed, Wardrobe, Desk, Chair, Floor Lamp
 * - Kitchen: Parallel Counter, 4-Burner Stove, Sink, Refrigerator, Oven
 * - Bathroom / Toilet: WC Fixture, Washbasin Sink, Shower Enclosure, Bathtub (>= 4.5 m²)
 * - Staircases: Stair flight steps inside vertical cores
 * - Parking Bays: Car (1800 x 4400 mm) centered in each 2500 x 5000 mm parking stall
 *
 * Strictly visual / CAD fixtures on layer A-FURN: Delta = 0.000 mm² remains conserved.
 */

import {
  RoomType,
  isIndianFloorPlate,
  inscribedFurnishingBox,
  type Building,
  type CanonicalFurnitureItem,
  type DynamicApartmentManifest,
  type Floor,
  type PlancraftFurnitureElementType,
  type Polygon,
  type Room,
  type SiteZone,
} from '@ai-floor-planner/core';
import {
  containsPolygon,
  polygonArea,
  polygonIntersectionArea,
} from '@ai-floor-planner/geometry-engine';
import { fitCompactRoom } from './fit-compact-room';

function isPhysicalVoidOrShaft(r: Room): boolean {
  return (
    r.type === RoomType.OTS ||
    r.type === RoomType.ServiceShaft ||
    r.spaceUse === 'VOID' ||
    r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    r.architecturalRole === 'SERVICE_SHAFT' ||
    (r.openToSky === true &&
      Boolean(r.tags?.includes('shaft:interflat') || r.tags?.includes('shaft:ots')))
  );
}

function rectToPoly(x: number, y: number, w: number, h: number): Polygon {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

/**
 * Exact polygon footprint for a canonical furniture item.
 * Axis-aligned / orthogonal rotations (0, 90, 180, 270) store pre-swapped
 * widthMm/depthMm in the canonical model; non-orthogonal rotations are rotated
 * around the footprint center so diagonal rooms are never falsely exempted.
 */
export function furnitureFootprintPolygon(item: CanonicalFurnitureItem): Polygon {
  const { xMm: x, yMm: y, widthMm: w, depthMm: d } = item;
  const rot = ((item.rotationDeg ?? 0) % 360 + 360) % 360;
  if (rot === 0 || rot === 90 || rot === 180 || rot === 270) {
    return rectToPoly(x, y, w, d);
  }
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = x + w / 2;
  const cy = y + d / 2;
  const hw = w / 2;
  const hh = d / 2;
  return {
    points: [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ].map(([dx, dy]) => ({
      x: cx + dx! * cos - dy! * sin,
      y: cy + dx! * sin + dy! * cos,
    })),
  };
}

const MOUNTED_OR_EXEMPT_TYPES = new Set<string>([
  'stove', 'sink', 'oven', 'ceiling_fan', 'chandelier', 'wall_lamp', 'car', 'staircase',
]);

export interface FurnitureContainmentIssue {
  code:
    | 'FURNITURE_OUTSIDE_USABLE_ROOM'
    | 'FURNITURE_INTERSECTS_VOID'
    | 'FURNITURE_INTERSECTS_SHAFT'
    | 'FURNITURE_ROOM_REFERENCE_INVALID';
  severity: 'error' | 'warning';
  floorId: string;
  roomId: string;
  itemId: string;
  itemType: string;
  overlapMm2: number;
  message: string;
}

/**
 * Validates every floor-mounted furniture item (including rotated items) against
 * its assigned room's actual polygon and every OTS / lightwell / service shaft.
 */
export function validateFloorFurnitureContainment(floor: Floor): FurnitureContainmentIssue[] {
  const issues: FurnitureContainmentIssue[] = [];
  const byId = new Map(floor.rooms.map(r => [r.id, r]));
  const voidsAndShafts = floor.rooms.filter(isPhysicalVoidOrShaft);

  for (const item of floor.furniture ?? []) {
    if (item.siteZoneId || MOUNTED_OR_EXEMPT_TYPES.has(item.type)) continue;
    const room = byId.get(item.roomId);
    if (!room) {
      issues.push({
        code: 'FURNITURE_ROOM_REFERENCE_INVALID',
        severity: 'error',
        floorId: floor.id,
        roomId: item.roomId,
        itemId: item.id,
        itemType: item.type,
        overlapMm2: item.widthMm * item.depthMm,
        message: `Furniture "${item.id}" (${item.type}) references missing room "${item.roomId}".`,
      });
      continue;
    }
    const foot = furnitureFootprintPolygon(item);
    const footArea = polygonArea(foot);
    const insideArea = polygonIntersectionArea(room.boundary, foot);
    const outsideMm2 = Math.max(0, footArea - insideArea);
    if (outsideMm2 > 500) {
      issues.push({
        code: 'FURNITURE_OUTSIDE_USABLE_ROOM',
        severity: 'error',
        floorId: floor.id,
        roomId: room.id,
        itemId: item.id,
        itemType: item.type,
        overlapMm2: Math.round(outsideMm2),
        message: `Furniture "${item.id}" (${item.type}) extends ${Math.round(outsideMm2)} mm² outside room "${room.name}".`,
      });
    }
    for (const obs of voidsAndShafts) {
      if (obs.id === room.id) continue;
      const ov = polygonIntersectionArea(obs.boundary, foot);
      if (ov > 500) {
        const isVoid =
          obs.type === RoomType.OTS ||
          obs.spaceUse === 'VOID' ||
          obs.architecturalRole === 'OPEN_TO_SKY_VOID' ||
          Boolean(obs.openToSky && (obs.tags?.includes('shaft:interflat') || obs.tags?.includes('shaft:ots')));
        issues.push({
          code: isVoid ? 'FURNITURE_INTERSECTS_VOID' : 'FURNITURE_INTERSECTS_SHAFT',
          severity: 'error',
          floorId: floor.id,
          roomId: room.id,
          itemId: item.id,
          itemType: item.type,
          overlapMm2: Math.round(ov),
          message: `Furniture "${item.id}" (${item.type}) overlaps ${isVoid ? 'OTS/void' : 'service shaft'} "${obs.name}" by ${Math.round(ov)} mm².`,
        });
      }
    }
  }
  return issues;
}

interface DoorClearanceBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Computes door swing sweep and walking clearance box (door width + 600mm walking buffer).
 */
function getRoomDoorClearanceBoxes(room: Room, floor: Floor): DoorClearanceBox[] {
  const clearanceBoxes: DoorClearanceBox[] = [];
  const roomDoors = floor.doors.filter(
    d => d.connectsRooms?.includes(room.id) || (d as any).adjacentRoomId === room.id,
  );

  for (const door of roomDoors) {
    const dW = door.width || 900;
    // 600mm walking circulation safety buffer around the swing arc
    const buffer = 600;
    const sweep = dW + buffer;

    // Approximate door swing region centered around door position
    const minX = Math.max(room.x, door.position.x - sweep / 2);
    const maxX = Math.min(room.x + room.width, door.position.x + sweep / 2);
    const minY = Math.max(room.y, door.position.y - sweep / 2);
    const maxY = Math.min(room.y + room.height, door.position.y + sweep / 2);

    clearanceBoxes.push({ minX, minY, maxX, maxY });
  }

  return clearanceBoxes;
}

/** Checks whether a proposed item rect collides with any door clearance box */
function collidesWithDoorClearance(
  box: { x: number; y: number; w: number; h: number },
  doorBoxes: DoorClearanceBox[],
): boolean {
  for (const d of doorBoxes) {
    const overlapX = box.x < d.maxX && box.x + box.w > d.minX;
    const overlapY = box.y < d.maxY && box.y + box.h > d.minY;
    if (overlapX && overlapY) return true;
  }
  return false;
}

/** Extracts flat ID (e.g. "FLAT_1" or "u-1") from room tags */
function getRoomFlatId(room: Room): string | undefined {
  if (room.unitId) return room.unitId;
  const flatTag = room.tags.find(t => t.startsWith('flat:'));
  return flatTag ? flatTag.replace('flat:', '') : undefined;
}

export function furnishRoom(
  room: Room,
  floor: Floor,
  _manifest?: DynamicApartmentManifest,
): CanonicalFurnitureItem[] {
  if (room.tags?.includes('apartment:compact-access')) {
    if (floor.furniture?.some(item => item.roomId === room.id && item.locked)) return [];
    const fitted = fitCompactRoom(room, floor);
    if (fitted.length) return fitted;
  }
  const items: CanonicalFurnitureItem[] = [];
  const flatId = getRoomFlatId(room);
  const isNonRectPoly =
    room.boundary?.points?.length >= 3 &&
    (room.boundary.points.length > 4 ||
      Math.abs(room.width * room.height - polygonArea(room.boundary)) > 2);
  const polygonal = Boolean(room.unitId && (isIndianFloorPlate(floor.buildingShape) || isNonRectPoly));
  const clear = polygonal ? inscribedFurnishingBox(room.boundary) : undefined;
  if (polygonal && !clear) return items;
  const rx = clear?.minX ?? room.x;
  const ry = clear?.minY ?? room.y;
  const rw = clear ? clear.maxX - clear.minX : room.width;
  const rh = clear ? clear.maxY - clear.minY : room.height;
  const floorObstacles = floor.rooms.filter(r => r.id !== room.id && isPhysicalVoidOrShaft(r));
  const rName = (room.name || '').toUpperCase();
  // Keep utility yards and circulation corridors/passages free of indoor fixtures.
  if (
    room.type === RoomType.Utility ||
    room.type === RoomType.Corridor ||
    room.type === RoomType.Foyer ||
    /UTILITY|PASSAGE|CORRIDOR|FOYER|VESTIBULE|LOBBY|AISLE/.test(rName)
  ) {
    return items;
  }
  const areaM2 = room.area / 1_000_000;

  const doorBoxes = getRoomDoorClearanceBoxes(room, floor);

  // Compute each room's Inner Clear Box by shrinking the room centerline inward
  // by wallThickness / 2 + 40 mm (155 mm inset from 230 mm walls, 100 mm from internal walls)
  const wallInset = 155;
  const innerMinX = rx + wallInset;
  const innerMinY = ry + wallInset;
  const innerMaxX = rx + rw - wallInset;
  const innerMaxY = ry + rh - wallInset;

  // Window detection along room perimeter walls to prevent placing wardrobes or bed headboards on windows
  const roomWindows = (floor.windows || []).filter(
    w =>
      (w.roomId === room.id || (w as any).adjacentRoomId === room.id) ||
      (w.position.x >= rx - 200 &&
        w.position.x <= rx + rw + 200 &&
        w.position.y >= ry - 200 &&
        w.position.y <= ry + rh + 200),
  );

  const hasNorthWindow = roomWindows.some(w => Math.abs(w.position.y - ry) <= 250);
  const hasSouthWindow = roomWindows.some(w => Math.abs(w.position.y - (ry + rh)) <= 250);
  const hasWestWindow = roomWindows.some(w => Math.abs(w.position.x - rx) <= 250);
  const hasEastWindow = roomWindows.some(w => Math.abs(w.position.x - (rx + rw)) <= 250);

  const addItem = (
    type: PlancraftFurnitureElementType,
    rawX: number,
    rawY: number,
    w: number,
    d: number,
    rot: 0 | 90 | 180 | 270 = 0,
    anchorWall?: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'CENTER',
    force: boolean = false,
  ) => {
    // If room is too small for the item inside the Inner Clear Box, skip
    if (w > innerMaxX - innerMinX + 20 || d > innerMaxY - innerMinY + 20) {
      return;
    }

    // Strict clamping 100% inside the Inner Clear Box
    const clampedX = Math.max(innerMinX, Math.min(innerMaxX - w, rawX));
    const clampedY = Math.max(innerMinY, Math.min(innerMaxY - d, rawY));

    // Hard physical containment guard (applies even when force=true!):
    // never place any floor-mounted item outside the actual room polygon or
    // inside any OTS / lightwell / duct / service shaft.
    if (room.unitId && !MOUNTED_OR_EXEMPT_TYPES.has(type)) {
      const footPoly = rectToPoly(clampedX, clampedY, w, d);
      if (!containsPolygon(room.boundary, footPoly)) {
        const insideArea = polygonIntersectionArea(room.boundary, footPoly);
        if (w * d - insideArea > 1) return;
      }
      if (floorObstacles.some(obs => polygonIntersectionArea(obs.boundary, footPoly) > 1)) {
        return;
      }
    }

    // Check door collision
    if (!force && collidesWithDoorClearance({ x: clampedX, y: clampedY, w, h: d }, doorBoxes)) {
      return;
    }

    // Check pairwise collision with already-placed items in this room
    // (Kitchen stove/sink/oven intentionally mount onto the kitchen counter).
    const allowOnCounter =
      (type === 'stove' || type === 'sink' || type === 'oven') &&
      room.type === RoomType.Kitchen;
    const collidesWithPlaced = items.some(existing => {
      if (existing.roomId !== room.id) return false;
      if (allowOnCounter && existing.type === 'counter') return false;
      const ew = existing.widthMm;
      const ed = existing.depthMm;
      return (
        clampedX < existing.xMm + ew &&
        clampedX + w > existing.xMm &&
        clampedY < existing.yMm + ed &&
        clampedY + d > existing.yMm
      );
    });
    if (collidesWithPlaced) {
      return;
    }

    const itemIndex = items.filter(i => i.roomId === room.id && i.type === type).length + 1;
    items.push({
      id: `${room.id}__furn_${type}_${itemIndex}`,
      type,
      ...(type === 'shower' ? { kind: 'shower_tray' as const } : {}),
      roomId: room.id,
      flatId,
      xMm: Math.round(clampedX),
      yMm: Math.round(clampedY),
      widthMm: Math.round(w),
      depthMm: Math.round(d),
      rotationDeg: rot,
      anchorWall,
      layer: 'A-FURN',
    });
  };

  // ─── 1. Living & Dining Zones ──────────────────────────────────────────────
  if (
    room.type === RoomType.Living ||
    room.type === RoomType.FamilyLiving ||
    room.type === RoomType.Drawing ||
    rName.includes('LIVING') ||
    rName.includes('FOYER_LIVING_DINING')
  ) {
    const isLarge = rw >= 5000 && rh >= 4000;
    const sofaType: PlancraftFurnitureElementType = isLarge ? 'sectional_sofa' : 'l_sofa';
    const sofaW = isLarge ? 3000 : 2400;
    const sofaD = isLarge ? 2200 : 2000;

    let placedSofa: { x: number; y: number; w: number; d: number } | null = null;

    const sofaCandidates: Array<{
      type: PlancraftFurnitureElementType;
      x: number;
      y: number;
      w: number;
      d: number;
      rot: 0 | 90 | 180 | 270;
      wall: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
    }> = [
      { type: sofaType, x: rx + 300, y: ry + 300, w: sofaW, d: sofaD, rot: 0, wall: 'NORTH' },
      { type: sofaType, x: rx + 300, y: ry + rh - sofaD - 300, w: sofaW, d: sofaD, rot: 180, wall: 'SOUTH' },
      { type: sofaType, x: rx + rw - sofaW - 300, y: ry + rh - sofaD - 300, w: sofaW, d: sofaD, rot: 180, wall: 'SOUTH' },
      { type: sofaType, x: rx + 300, y: ry + 2800, w: sofaW, d: sofaD, rot: 0, wall: 'WEST' },
      { type: sofaType, x: rx + rw - sofaW - 300, y: ry + 2800, w: sofaW, d: sofaD, rot: 0, wall: 'EAST' },
      { type: sofaType, x: rx + 300, y: ry + Math.max(300, Math.min(rh - sofaD - 300, 4500)), w: sofaW, d: sofaD, rot: 0, wall: 'WEST' },
      { type: 'sofa', x: rx + 200, y: ry + 200, w: 2000, d: 900, rot: 0, wall: 'NORTH' },
      { type: 'sofa', x: rx + 200, y: ry + rh - 1100, w: 2000, d: 900, rot: 180, wall: 'SOUTH' },
      { type: 'sofa', x: rx + rw - 2200, y: ry + rh - 1100, w: 2000, d: 900, rot: 180, wall: 'SOUTH' },
      { type: 'sofa', x: rx + 200, y: ry + 2800, w: 2000, d: 900, rot: 0, wall: 'WEST' },
      { type: 'sofa', x: rx + 200, y: ry + Math.max(200, Math.min(rh - 1200, 4500)), w: 2000, d: 900, rot: 0, wall: 'WEST' },
    ];

    // Prefer sofa placements that keep >= 850 mm clear of every doorway axis/landing
    // so seating never blocks an entrance-to-passage or living-to-kitchen walkway.
    const roomDoorsForSofa = (floor.doors ?? []).filter(d => d.connectsRooms.includes(room.id));
    const doorClearScore = (cand: { x: number; y: number; w: number; d: number }): number => {
      if (!roomDoorsForSofa.length) return 0;
      let minDist = Infinity;
      for (const dr of roomDoorsForSofa) {
        const dx = Math.max(cand.x - dr.position.x, 0, dr.position.x - (cand.x + cand.w));
        const dy = Math.max(cand.y - dr.position.y, 0, dr.position.y - (cand.y + cand.d));
        minDist = Math.min(minDist, Math.hypot(dx, dy));
      }
      return minDist;
    };
    const orderedSofaCandidates = [...sofaCandidates].sort((a, b) => {
      const sa = doorClearScore(a) >= 850 ? 1 : 0;
      const sb = doorClearScore(b) >= 850 ? 1 : 0;
      if (sa !== sb) return sb - sa;
      return 0;
    });

    for (const cand of orderedSofaCandidates) {
      if (rw >= cand.w + 400 && rh >= cand.d + 400) {
        const initialCount = items.length;
        addItem(cand.type, cand.x, cand.y, cand.w, cand.d, cand.rot, cand.wall);
        if (items.length > initialCount) {
          placedSofa = cand;
          break;
        }
      }
    }

    if (placedSofa) {
      // Coffee Table in front of the placed sofa (toward room interior, never clipped behind it)
      const sofaOnSouth = placedSofa.y + placedSofa.d / 2 > ry + rh / 2;
      const frontY = (d: number) =>
        sofaOnSouth ? placedSofa!.y - d - 300 : placedSofa!.y + placedSofa!.d + 300;
      const frontYCompact = (d: number) =>
        sofaOnSouth ? placedSofa!.y - d - 200 : placedSofa!.y + placedSofa!.d + 200;
      const cTableCandidates = [
        { x: placedSofa.x + (placedSofa.w - 1200) / 2, y: frontY(600), w: 1200, d: 600, rot: 0 as const },
        { x: placedSofa.x + (placedSofa.w - 1000) / 2, y: frontYCompact(500), w: 1000, d: 500, rot: 0 as const },
        { x: placedSofa.x + (placedSofa.w - 800) / 2, y: sofaOnSouth ? placedSofa.y - 450 - 150 : placedSofa.y + placedSofa.d + 150, w: 800, d: 450, rot: 0 as const },
        { x: placedSofa.x + placedSofa.w + 300, y: placedSofa.y + (placedSofa.d - 600) / 2, w: 600, d: 1000, rot: 90 as const },
        { x: placedSofa.x - 900, y: placedSofa.y + (placedSofa.d - 600) / 2, w: 600, d: 1000, rot: 90 as const },
        { x: rx + (rw - 1000) / 2, y: ry + (rh - 500) / 2, w: 1000, d: 500, rot: 0 as const },
      ];
      for (const ctc of cTableCandidates) {
        const init = items.length;
        addItem('coffee_table', ctc.x, ctc.y, ctc.w, ctc.d, ctc.rot, 'CENTER');
        if (items.length > init) break;
      }

      // TV Console along facing/clear walls (never force-placed across a doorway)
      const tvW = Math.min(1800, Math.max(1000, rw - 600));
      const tvD = 450;
      const tvCandidates = sofaOnSouth
        ? [
            { x: rx + (rw - tvW) / 2, y: ry + 200, w: tvW, d: tvD, rot: 0 as const, wall: 'NORTH' as const },
            { x: rx + 200, y: Math.max(ry + 200, placedSofa.y - tvW - 300), w: tvD, d: tvW, rot: 90 as const, wall: 'WEST' as const },
            { x: rx + rw - tvD - 200, y: Math.max(ry + 200, placedSofa.y - tvW - 300), w: tvD, d: tvW, rot: 90 as const, wall: 'EAST' as const },
            { x: rx + (rw - tvW) / 2, y: ry + rh - tvD - 200, w: tvW, d: tvD, rot: 0 as const, wall: 'SOUTH' as const },
          ]
        : [
            { x: rx + rw - tvD - 200, y: placedSofa.y, w: tvD, d: tvW, rot: 90 as const, wall: 'EAST' as const },
            { x: rx + 200, y: placedSofa.y + 1000, w: tvD, d: tvW, rot: 90 as const, wall: 'WEST' as const },
            { x: rx + (rw - tvW) / 2, y: ry + rh - tvD - 200, w: tvW, d: tvD, rot: 0 as const, wall: 'SOUTH' as const },
            { x: rx + (rw - tvW) / 2, y: ry + 200, w: tvW, d: tvD, rot: 0 as const, wall: 'NORTH' as const },
          ];
      for (const tvc of tvCandidates) {
        if (rw >= tvc.w + 200 && rh >= tvc.d + 200) {
          const init = items.length;
          addItem('tv_console', tvc.x, tvc.y, tvc.w, tvc.d, tvc.rot, tvc.wall);
          if (items.length > init) break;
        }
      }
      if (!items.some(i => i.roomId === room.id && i.type === 'tv_console')) {
        for (const compactTv of [
          { x: rx + (rw - 1000) / 2, y: ry + 200, w: 1000, d: 400, rot: 0 as const, wall: 'NORTH' as const },
          { x: rx + (rw - 1000) / 2, y: ry + rh - 600, w: 1000, d: 400, rot: 0 as const, wall: 'SOUTH' as const },
          { x: rx + 200, y: ry + 200, w: 400, d: 1000, rot: 90 as const, wall: 'WEST' as const },
          { x: rx + rw - 600, y: ry + 200, w: 400, d: 1000, rot: 90 as const, wall: 'EAST' as const },
        ]) {
          const init = items.length;
          addItem('tv_console', compactTv.x, compactTv.y, compactTv.w, compactTv.d, compactTv.rot, compactTv.wall);
          if (items.length > init) break;
        }
      }
    } else {
      // Fallback: place coffee table and tv console
      addItem('coffee_table', rx + (rw - 1000) / 2, ry + (rh - 500) / 2, 1000, 500, 0, 'CENTER');
      addItem('tv_console', rx + rw - 650, ry + 1000, 450, 1500, 90, 'EAST');
    }

    // Dining zone: Dining Table + Chairs (near south or east side)
    const tblW = 1400;
    const tblD = 900;
    const diningX = rx + rw - tblW - 600;
    const diningY = ry + rh - tblD - 600;
    if (diningX > rx + 1500 && diningY > ry + 1500 && rw >= 4000 && rh >= 4000) {
      addItem('table', diningX, diningY, tblW, tblD, 0, 'SOUTH');
      // 4 Chairs surrounding table
      addItem('chair', diningX + 200, diningY - 450, 450, 450, 0, 'CENTER');
      addItem('chair', diningX + 750, diningY - 450, 450, 450, 0, 'CENTER');
      addItem('chair', diningX + 200, diningY + tblD, 450, 450, 180, 'CENTER');
      addItem('chair', diningX + 750, diningY + tblD, 450, 450, 180, 'CENTER');
    }
  }

  // ─── 2. Dedicated Dining Room ──────────────────────────────────────────────
  else if (room.type === RoomType.Dining || rName.includes('DINING')) {
    const tblW = 1500;
    const tblD = 900;
    const tx = rx + (rw - tblW) / 2;
    const ty = ry + (rh - tblD) / 2;
    addItem('table', tx, ty, tblW, tblD, 0, 'CENTER');
    addItem('chair', tx + 200, ty - 450, 450, 450, 0, 'CENTER');
    addItem('chair', tx + 850, ty - 450, 450, 450, 0, 'CENTER');
    addItem('chair', tx + 200, ty + tblD, 450, 450, 180, 'CENTER');
    addItem('chair', tx + 850, ty + tblD, 450, 450, 180, 'CENTER');
  }

  // ─── 3. Bedrooms (Master Suite & Habitable Bedrooms) ───────────────────────
  else if (
    (room.type === RoomType.Bedroom || rName.includes('BED')) &&
    !/PASSAGE|CORRIDOR|BALCONY|FOYER|TOILET|BATH/.test(rName)
  ) {
    const isMaster = rName.includes('MASTER') || areaM2 >= 13.0;
    const bedW = isMaster ? 1800 : 1500; // King vs Queen
    const bedD = 2000;

    // Anchor headboard flush against primary solid wall (never across a window segment)
    const rawBedCandidates = [
      { x: rx + (rw - bedW) / 2, y: ry + 150, w: bedW, d: bedD, rot: 0 as const, wall: 'NORTH' as const },
      { x: rx + (rw - bedW) / 2, y: ry + rh - bedD - 150, w: bedW, d: bedD, rot: 180 as const, wall: 'SOUTH' as const },
      { x: rx + 150, y: ry + (rh - bedW) / 2, w: bedD, d: bedW, rot: 90 as const, wall: 'WEST' as const },
      { x: rx + rw - bedD - 150, y: ry + (rh - bedW) / 2, w: bedD, d: bedW, rot: 270 as const, wall: 'EAST' as const },
    ];
    const bedCandidates = rawBedCandidates.filter(bc => {
      if (bc.wall === 'NORTH' && hasNorthWindow) return false;
      if (bc.wall === 'SOUTH' && hasSouthWindow) return false;
      if (bc.wall === 'WEST' && hasWestWindow) return false;
      if (bc.wall === 'EAST' && hasEastWindow) return false;
      return true;
    });
    const finalBedCandidates = bedCandidates.length > 0 ? bedCandidates : rawBedCandidates;

    for (const bc of finalBedCandidates) {
      if (rw >= bc.w + 100 && rh >= bc.d + 100) {
        const init = items.length;
        addItem('bed', bc.x, bc.y, bc.w, bc.d, bc.rot, bc.wall);
        if (items.length > init) break;
      }
    }

    // If standard candidates failed due to door clearances, try corner/compact candidates
    if (!items.some(i => i.roomId === room.id && i.type === 'bed')) {
      const compactBedCandidates = [
        { x: rx + 200, y: ry + 200, w: 1200, d: 1900, rot: 0 as const, wall: 'NORTH' as const },
        { x: rx + rw - 1400, y: ry + 200, w: 1200, d: 1900, rot: 0 as const, wall: 'NORTH' as const },
        { x: rx + 200, y: ry + rh - 2100, w: 1200, d: 1900, rot: 180 as const, wall: 'SOUTH' as const },
        { x: rx + rw - 1400, y: ry + rh - 2100, w: 1200, d: 1900, rot: 180 as const, wall: 'SOUTH' as const },
        { x: rx + 200, y: ry + 200, w: 1900, d: 1200, rot: 90 as const, wall: 'WEST' as const },
        { x: rx + rw - 2100, y: ry + 200, w: 1900, d: 1200, rot: 270 as const, wall: 'EAST' as const },
      ];
      for (const bc of compactBedCandidates) {
        if (rw >= bc.w + 100 && rh >= bc.d + 100) {
          const init = items.length;
          addItem('bed', bc.x, bc.y, bc.w, bc.d, bc.rot, bc.wall);
          if (items.length > init) break;
        }
      }
      if (!items.some(i => i.roomId === room.id && i.type === 'bed')) {
        const bW = Math.min(1200, rw - 350);
        const bD = Math.min(1900, rh - 350);
        const bX = Math.max(innerMinX, rx + (rw - bW) / 2);
        const bY = Math.max(innerMinY, ry + 200);
        addItem('bed', bX, bY, bW, bD, 0, 'NORTH', true);
      }
    }

    // Wardrobe (600mm depth) along solid wall free of doors and windows
    const wardDim1 = Math.min(1800, Math.max(900, Math.min(rw, rh) - 1000));
    const wardDim2 = 600;
    const rawWardCandidates: Array<{
      x: number;
      y: number;
      w: number;
      d: number;
      rot: 0 | 90 | 180 | 270;
      wall: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
    }> = [];
    for (const len of [...new Set([wardDim1, Math.min(wardDim1, 1400), Math.min(wardDim1, 1000)])]) {
      const yOffsets = [...new Set([
        ry + 200,
        ry + Math.round(rh * 0.25),
        ry + Math.round((rh - len) / 2),
        ry + Math.round(rh * 0.65) - Math.round(len / 2),
        ry + rh - len - 200,
      ])].filter(yPos => yPos >= ry + 100 && yPos + len <= ry + rh - 100);
      for (const yPos of yOffsets) {
        rawWardCandidates.push(
          { x: rx + 150, y: yPos, w: wardDim2, d: len, rot: 90, wall: 'WEST' },
          { x: rx + rw - wardDim2 - 150, y: yPos, w: wardDim2, d: len, rot: 270, wall: 'EAST' },
        );
      }
      const xOffsets = [...new Set([
        rx + 200,
        rx + Math.round((rw - len) / 2),
        rx + rw - len - 200,
      ])].filter(xPos => xPos >= rx + 100 && xPos + len <= rx + rw - 100);
      for (const xPos of xOffsets) {
        rawWardCandidates.push(
          { x: xPos, y: ry + rh - wardDim2 - 150, w: len, d: wardDim2, rot: 0, wall: 'SOUTH' },
          { x: xPos, y: ry + 150, w: len, d: wardDim2, rot: 0, wall: 'NORTH' },
        );
      }
    }
    const wardCandidates = rawWardCandidates.filter(wc => {
      if (wc.wall === 'NORTH' && hasNorthWindow) return false;
      if (wc.wall === 'SOUTH' && hasSouthWindow) return false;
      if (wc.wall === 'WEST' && hasWestWindow) return false;
      if (wc.wall === 'EAST' && hasEastWindow) return false;
      return true;
    });
    const placedBedItem = items.find(i => i.roomId === room.id && i.type === 'bed');
    const gapFromBed = (wc: { x: number; y: number; w: number; d: number }): number => {
      if (!placedBedItem) return Infinity;
      const dx = Math.max(wc.x - (placedBedItem.xMm + placedBedItem.widthMm), placedBedItem.xMm - (wc.x + wc.w), 0);
      const dy = Math.max(wc.y - (placedBedItem.yMm + placedBedItem.depthMm), placedBedItem.yMm - (wc.y + wc.d), 0);
      return Math.hypot(dx, dy);
    };
    const finalWardCandidates = (wardCandidates.length > 0 ? wardCandidates : rawWardCandidates)
      .filter(wc => gapFromBed(wc) >= 650);
    const wardSearchOrder = finalWardCandidates.length > 0
      ? finalWardCandidates
      : [...(wardCandidates.length > 0 ? wardCandidates : rawWardCandidates)].sort((a, b) => gapFromBed(b) - gapFromBed(a));

    for (const wc of wardSearchOrder) {
      if (rw >= wc.w + 100 && rh >= wc.d + 100) {
        const init = items.length;
        addItem('wardrobe', wc.x, wc.y, wc.w, wc.d, wc.rot, wc.wall);
        if (items.length > init) break;
      }
    }

    // Work desk + office chair + floor lamp
    if (rw >= 3000 && rh >= 2800) {
      const deskW = 1200;
      const deskD = 600;
      const deskX = rx + rw - deskW - 300;
      const deskY = ry + rh - deskD - 300;
      addItem('desk', deskX, deskY, deskW, deskD, 0, 'SOUTH');
      addItem('office_chair', deskX + (deskW - 550) / 2, deskY - 500, 550, 550, 0, 'CENTER');
      addItem('floor_lamp', rx + rw - 400, ry + 200, 300, 300, 0, 'EAST');
    }
  }

  // ─── 4. Main Kitchen (Strictly No Utility Balcony Collision) ──────────────
  else if (
    (room.type === RoomType.Kitchen || rName.includes('KITCHEN')) &&
    !rName.includes('UTILITY') &&
    !rName.includes('BALCONY')
  ) {
    const counterD = 600;
    const counterW = Math.min(3000, rw - 400);

    // Filter candidate walls to those free of door clearance collisions:
    const rawCounterCandidates = [
      { x: rx + 200, y: ry + rh - counterD - 150, w: counterW, d: counterD, wall: 'SOUTH' as const, isHoriz: true },
      { x: rx + 200, y: ry + 150, w: counterW, d: counterD, wall: 'NORTH' as const, isHoriz: true },
      { x: rx + rw - counterD - 150, y: ry + 200, w: counterD, d: Math.min(3000, rh - 400), wall: 'EAST' as const, isHoriz: false },
      { x: rx + 150, y: ry + 200, w: counterD, d: Math.min(3000, rh - 400), wall: 'WEST' as const, isHoriz: false },
    ];

    // Search shorter wall runs as well; a full-length counter may cross a door
    // even though a usable worktop exists farther along the same wall.
    for (const run of [1800, 1500, 1400]) {
      for (let offset = 150; offset + run <= rh - 100; offset += 100) {
        rawCounterCandidates.push(
          { x: rx + 100, y: ry + offset, w: counterD, d: run, wall: 'WEST', isHoriz: false },
          { x: rx + rw - counterD - 100, y: ry + offset, w: counterD, d: run, wall: 'EAST', isHoriz: false },
        );
      }
    }
    const counterCandidates = rawCounterCandidates.filter(cc =>
      !collidesWithDoorClearance({ x: cc.x, y: cc.y, w: cc.w, h: cc.d }, doorBoxes),
    );
    const finalCandidates = counterCandidates.length > 0 ? counterCandidates : rawCounterCandidates;

    let placedCounter: { x: number; y: number; w: number; d: number; isHoriz: boolean } | null = null;
    for (const cc of finalCandidates) {
      if (rw >= cc.w + 100 && rh >= cc.d + 100) {
        const init = items.length;
        addItem('counter', cc.x, cc.y, cc.w, cc.d, 0, cc.wall);
        if (items.length > init) {
          placedCounter = cc;
          break;
        }
      }
    }

    if (placedCounter) {
      if (placedCounter.isHoriz) {
        // Place 4-burner stove and sink along the unbroken counter clear of door arcs
        const stoveX = placedCounter.x + 200;
        const sinkX = placedCounter.x + Math.min(placedCounter.w - 700, 1000);
        const ovenX = placedCounter.x + Math.min(placedCounter.w - 600, 1800);
        addItem('stove', stoveX, placedCounter.y, 600, 600, 0, 'NORTH');
        addItem('sink', sinkX, placedCounter.y, 600, 500, 0, 'NORTH');
        addItem('oven', ovenX, placedCounter.y, 600, 600, 0, 'NORTH');
      } else {
        const stoveY = placedCounter.y + 200;
        const sinkY = placedCounter.y + Math.min(placedCounter.d - 700, 1000);
        const ovenY = placedCounter.y + Math.min(placedCounter.d - 600, 1800);
        addItem('stove', placedCounter.x, stoveY, 600, 600, 0, 'WEST');
        addItem('sink', placedCounter.x, sinkY, 500, 600, 0, 'WEST');
        addItem('oven', placedCounter.x, ovenY, 600, 600, 0, 'WEST');
      }
    }

    // Refrigerator (700 x 700 mm) in corner clear of doorway arcs
    addItem('fridge', rx + rw - 850, ry + 150, 700, 700, 0, 'EAST');
  }

  // ─── 4b. Kitchen Utility Balcony & Architectural Sit-Outs (Zero Stove/Sink) ───
  else if (
    rName.includes('UTILITY') ||
    rName.includes('BALCONY')
  ) {
    // Strictly NO kitchen counters, 4-burner stoves, sinks, or cooking ranges on utility balconies
  }

  // ─── 5. Bathrooms & Toilets ────────────────────────────────────────────────
  else if (
    room.type === RoomType.Bathroom ||
    rName.includes('BATH') ||
    rName.includes('TOILET') ||
    rName.includes('WC')
  ) {
    // WC fixture against wet wall (try North, South, West, East, both vertical and rotated orientations)
    const wcCandidates = [
      { x: rx + 200, y: ry + 200, w: 400, d: 700, rot: 0 as const, wall: 'NORTH' as const },
      { x: rx + rw - 600, y: ry + 200, w: 400, d: 700, rot: 0 as const, wall: 'NORTH' as const },
      { x: rx + 200, y: ry + rh - 900, w: 400, d: 700, rot: 0 as const, wall: 'SOUTH' as const },
      { x: rx + rw - 600, y: ry + rh - 900, w: 400, d: 700, rot: 0 as const, wall: 'SOUTH' as const },
      { x: rx + 200, y: ry + (rh - 700) / 2, w: 400, d: 700, rot: 0 as const, wall: 'WEST' as const },
      { x: rx + rw - 600, y: ry + (rh - 700) / 2, w: 400, d: 700, rot: 0 as const, wall: 'EAST' as const },
      { x: rx + 180, y: ry + 180, w: 650, d: 400, rot: 90 as const, wall: 'WEST' as const },
      { x: rx + rw - 830, y: ry + 180, w: 650, d: 400, rot: 270 as const, wall: 'EAST' as const },
      { x: rx + 180, y: ry + rh - 580, w: 650, d: 400, rot: 90 as const, wall: 'WEST' as const },
      { x: rx + rw - 830, y: ry + rh - 580, w: 650, d: 400, rot: 270 as const, wall: 'EAST' as const },
      { x: rx + 180, y: ry + 180, w: 400, d: 620, rot: 0 as const, wall: 'NORTH' as const },
      { x: rx + rw - 580, y: ry + 180, w: 400, d: 620, rot: 0 as const, wall: 'NORTH' as const },
      { x: rx + 180, y: ry + rh - 800, w: 400, d: 620, rot: 180 as const, wall: 'SOUTH' as const },
      { x: rx + rw - 580, y: ry + rh - 800, w: 400, d: 620, rot: 180 as const, wall: 'SOUTH' as const },
    ];
    for (const wc of wcCandidates) {
      if (rw >= wc.w + 100 && rh >= wc.d + 100) {
        const init = items.length;
        addItem('toilet', wc.x, wc.y, wc.w, wc.d, wc.rot, wc.wall);
        if (items.length > init) break;
      }
    }
    if (!items.some(i => i.roomId === room.id && i.type === 'toilet')) {
      const roomDoors = floor.doors.filter(d => d.connectsRooms?.includes(room.id) || (d as any).adjacentRoomId === room.id);
      for (const wc of wcCandidates) {
        if (rw < wc.w + 100 || rh < wc.d + 100) continue;
        const cx = Math.max(innerMinX, Math.min(innerMaxX - wc.w, wc.x)) + wc.w / 2;
        const cy = Math.max(innerMinY, Math.min(innerMaxY - wc.d, wc.y)) + wc.d / 2;
        const clearsDoors = roomDoors.every(d => Math.hypot(cx - d.position.x, cy - d.position.y) > (d.width || 750) * 0.45);
        if (!clearsDoors) continue;
        const init = items.length;
        addItem('toilet', wc.x, wc.y, wc.w, wc.d, wc.rot, wc.wall, true);
        if (items.length > init) break;
      }
    }

    // Washbasin sink
    const sinkCandidates = [
      { x: rx + 750, y: ry + 200, w: 450, d: 350, wall: 'NORTH' as const },
      { x: rx + 200, y: ry + 800, w: 350, d: 450, wall: 'WEST' as const },
      { x: rx + rw - 700, y: ry + 200, w: 500, d: 400, wall: 'NORTH' as const },
      { x: rx + rw - 700, y: ry + rh - 600, w: 500, d: 400, wall: 'SOUTH' as const },
      { x: rx + rw - 600, y: ry + (rh - 400) / 2, w: 500, d: 400, wall: 'EAST' as const },
      { x: rx + rw - 580, y: ry + 180, w: 400, d: 320, wall: 'NORTH' as const },
      { x: rx + 180, y: ry + 180, w: 400, d: 320, wall: 'NORTH' as const },
      { x: rx + rw - 580, y: ry + rh - 500, w: 400, d: 320, wall: 'SOUTH' as const },
      { x: rx + 180, y: ry + rh - 500, w: 400, d: 320, wall: 'SOUTH' as const },
      { x: rx + 180, y: ry + rh - 580, w: 320, d: 400, wall: 'WEST' as const },
      { x: rx + rw - 500, y: ry + rh - 580, w: 320, d: 400, wall: 'EAST' as const },
    ];
    for (const sc of sinkCandidates) {
      if (rw >= sc.w + 100 && rh >= sc.d + 100) {
        const init = items.length;
        addItem('sink', sc.x, sc.y, sc.w, sc.d, 0, sc.wall);
        if (items.length > init) break;
      }
    }
    if (!items.some(i => i.roomId === room.id && i.type === 'sink')) {
      for (const sc of sinkCandidates.slice(5)) {
        const init = items.length;
        addItem('sink', sc.x, sc.y, sc.w, sc.d, 0, sc.wall, true);
        if (items.length > init) break;
      }
    }

    // Shower enclosure in opposite corner
    const is4BhkMasterBath = (rName.includes('MASTER') || rName.includes('ATTACHED')) && areaM2 >= 4.5;
    if (is4BhkMasterBath) {
      // 4BHK Master bath luxury: Bathtub + Shower
      if (rw >= 2000) {
        addItem('bathtub', rx + 200, ry + rh - 850, 1700, 700, 0, 'SOUTH');
      } else if (rh >= 2000) {
        addItem('bathtub', rx + 200, ry + 200, 700, 1700, 90, 'WEST');
      }
      if (rw >= 2400) {
        addItem('shower', rx + rw - 1000, ry + rh - 1000, 900, 900, 0, 'SOUTH');
      }
    }

    if (!items.some(i => i.roomId === room.id && (i.type === 'shower' || i.type === 'bathtub'))) {
      const showerCandidates = [
        { x: rx + rw - 1000, y: ry + rh - 1000, w: 900, d: 900, wall: 'SOUTH' as const },
        { x: rx + 200, y: ry + rh - 1000, w: 900, d: 900, wall: 'SOUTH' as const },
        { x: rx + rw - 1000, y: ry + 200, w: 900, d: 900, wall: 'NORTH' as const },
        { x: rx + 200, y: ry + 200, w: 900, d: 900, wall: 'NORTH' as const },
        { x: rx + rw - 850, y: ry + rh - 850, w: 800, d: 800, wall: 'SOUTH' as const },
        { x: rx + 150, y: ry + rh - 850, w: 800, d: 800, wall: 'SOUTH' as const },
        { x: rx + rw - 850, y: ry + 150, w: 800, d: 800, wall: 'NORTH' as const },
        { x: rx + 150, y: ry + 150, w: 800, d: 800, wall: 'NORTH' as const },
        { x: rx + rw - 820, y: ry + rh - 820, w: 700, d: 700, wall: 'SOUTH' as const },
        { x: rx + 120, y: ry + rh - 820, w: 700, d: 700, wall: 'SOUTH' as const },
        { x: rx + rw - 820, y: ry + 120, w: 700, d: 700, wall: 'NORTH' as const },
        { x: rx + 120, y: ry + 120, w: 700, d: 700, wall: 'NORTH' as const },
        { x: rx + rw - 760, y: ry + rh - 760, w: 640, d: 640, wall: 'SOUTH' as const },
        { x: rx + 120, y: ry + rh - 760, w: 640, d: 640, wall: 'SOUTH' as const },
        { x: rx + rw - 760, y: ry + 120, w: 640, d: 640, wall: 'NORTH' as const },
        { x: rx + 120, y: ry + 120, w: 640, d: 640, wall: 'NORTH' as const },
      ];
      for (const sh of showerCandidates) {
        if (rw >= sh.w + 100 && rh >= sh.d + 100) {
          const init = items.length;
          addItem('shower', sh.x, sh.y, sh.w, sh.d, 0, sh.wall);
          if (items.length > init) break;
        }
      }
      if (!items.some(i => i.roomId === room.id && (i.type === 'shower' || i.type === 'bathtub'))) {
        for (const shDim of [750, 680, 600]) {
          for (const [shX, shY] of [
            [Math.max(innerMinX, innerMaxX - shDim), Math.max(innerMinY, innerMaxY - shDim)],
            [innerMinX, Math.max(innerMinY, innerMaxY - shDim)],
            [Math.max(innerMinX, innerMaxX - shDim), innerMinY],
            [innerMinX, innerMinY],
          ] as const) {
            const init = items.length;
            addItem('shower', shX, shY, shDim, shDim, 0, 'SOUTH', true);
            if (items.length > init) break;
          }
          if (items.some(i => i.roomId === room.id && (i.type === 'shower' || i.type === 'bathtub'))) break;
        }
      }
    }
  }

  // ─── 5b. Balconies & Verandahs (Outdoor Bistro Table + Patio Chairs) ───────
  else if (room.type === RoomType.Balcony || rName.includes('BALCONY') || rName.includes('VERANDAH')) {
    const tblW = Math.min(680, Math.max(480, Math.min(rw, rh) - 420));
    if (rw >= 1150 && rh >= 1150 && tblW >= 480) {
      const tx = rx + (rw - tblW) / 2;
      const ty = ry + (rh - tblW) / 2;
      const before = items.length;
      addItem('table', tx, ty, tblW, tblW, 0, 'CENTER');
      if (items.length > before) {
        if (rw >= rh) {
          addItem('chair', tx - 540, ry + (rh - 500) / 2, 500, 500, 90, 'CENTER');
          addItem('chair', tx + tblW + 40, ry + (rh - 500) / 2, 500, 500, 270, 'CENTER');
        } else {
          addItem('chair', rx + (rw - 500) / 2, ty - 540, 500, 500, 0, 'CENTER');
          addItem('chair', rx + (rw - 500) / 2, ty + tblW + 40, 500, 500, 180, 'CENTER');
        }
      }
    }
  }

  // ─── 5c. Walk-in Wardrobe / Dressing / Linen Store ─────────────────────────
  else if (room.type === RoomType.Storage || room.type === RoomType.Dressing) {
    const innerW = innerMaxX - innerMinX;
    const innerH = innerMaxY - innerMinY;
    if (innerW >= 700 && innerH >= 550) {
      const wLen = Math.min(1400, innerW);
      addItem('wardrobe', rx + (rw - wLen) / 2, innerMinY, wLen, 520, 0, 'NORTH');
      if (!items.some(i => i.roomId === room.id)) {
        const dLen = Math.min(1400, innerH);
        addItem('wardrobe', innerMinX, ry + (rh - dLen) / 2, 520, dLen, 90, 'WEST');
      }
    }
  }

  // ─── 6. Vertical Staircase Cores ───────────────────────────────────────────
  else if (!room.architecturalRole && (room.type === RoomType.Staircase || rName.includes('STAIR'))) {
    const stairW = Math.min(1200, rw - 400);
    const stairL = Math.min(3000, rh - 400);
    if (stairW >= 800 && stairL >= 1800) {
      addItem(
        'staircase',
        rx + (rw - stairW) / 2,
        ry + (rh - stairL) / 2,
        stairW,
        stairL,
        0,
        'CENTER',
        true, // allow in stair core
      );
    }
  }

  // ─── 7. Parking / Garages ──────────────────────────────────────────────────
  else if (room.type === RoomType.Parking || rName.includes('PARK')) {
    const carW = 1800;
    const carL = 4200;
    if (rw >= 2200 && rh >= 4500) {
      addItem(
        'car',
        rx + (rw - carW) / 2,
        ry + (rh - carL) / 2,
        carW,
        carL,
        0,
        'CENTER',
        true,
      );
    }
  }

  return items;
}

/**
 * Automatically places car items inside parking stalls in siteZones.
 */
export function furnishSiteParkingZones(
  siteOrZones: { siteZones?: readonly SiteZone[] } | readonly SiteZone[],
): CanonicalFurnitureItem[] {
  const siteZones: readonly SiteZone[] = Array.isArray(siteOrZones)
    ? siteOrZones
    : (siteOrZones && 'siteZones' in siteOrZones && siteOrZones.siteZones ? siteOrZones.siteZones : []);
  const items: CanonicalFurnitureItem[] = [];

  for (const zone of siteZones) {
    if (zone.kind !== 'parking') continue;
    const pts = zone.boundary.points;
    if (pts.length < 4) continue;

    const xs = pts.map((p: { x: number; y: number }) => p.x);
    const ys = pts.map((p: { x: number; y: number }) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = maxX - minX;
    const height = maxY - minY;

    // Standard stall: 2500 x 5000 mm. Car: 1800 x 4400 mm
    const carW = 1800;
    const carL = 4400;

    if (width >= height) {
      // Horizontal stall alignment
      const stallCount = Math.max(1, Math.floor(width / 2500));
      const stallW = width / stallCount;
      for (let i = 0; i < stallCount; i++) {
        const sx = minX + i * stallW;
        items.push({
          id: `${zone.id}__furn_car_${i + 1}`,
          type: 'car',
          roomId: zone.id,
          siteZoneId: zone.id,
          xMm: Math.round(sx + (stallW - carW) / 2),
          yMm: Math.round(minY + (height - carL) / 2),
          widthMm: carW,
          depthMm: carL,
          rotationDeg: 0,
          anchorWall: 'CENTER',
          layer: 'A-FURN',
        });
      }
    } else {
      // Vertical stall alignment
      const stallCount = Math.max(1, Math.floor(height / 5000));
      const stallH = height / stallCount;
      for (let i = 0; i < stallCount; i++) {
        const sy = minY + i * stallH;
        items.push({
          id: `${zone.id}__furn_car_${i + 1}`,
          type: 'car',
          roomId: zone.id,
          siteZoneId: zone.id,
          xMm: Math.round(minX + (width - carW) / 2),
          yMm: Math.round(sy + (stallH - carL) / 2),
          widthMm: carW,
          depthMm: carL,
          rotationDeg: 0,
          anchorWall: 'CENTER',
          layer: 'A-FURN',
        });
      }
    }
  }

  return items;
}

/**
 * Main entrance point: deterministically furnishes all rooms in a Building Model.
 */
export function populateCanonicalFurniture(
  building: Building,
  manifest?: DynamicApartmentManifest,
): Building {
  const updatedFloors: Floor[] = building.floors.map(floor => {
    const rawExisting = Array.isArray(floor.furniture) ? floor.furniture : [];
    const byId = new Map(floor.rooms.map(r => [r.id, r]));
    const voidsAndShafts = floor.rooms.filter(isPhysicalVoidOrShaft);
    // Drop stale unlocked items whose assigned room was reshaped (e.g. OTS cut,
    // pooja relocation, shaft carving) so they are freshly refitted cleanly.
    const existing = rawExisting.filter(item => {
      if (item.locked || item.siteZoneId || MOUNTED_OR_EXEMPT_TYPES.has(item.type)) return true;
      const room = byId.get(item.roomId);
      if (!room) return false;
      const foot = furnitureFootprintPolygon(item);
      if (polygonArea(foot) - polygonIntersectionArea(room.boundary, foot) > 1) return false;
      return !voidsAndShafts.some(obs => obs.id !== room.id && polygonIntersectionArea(obs.boundary, foot) > 1);
    });
    const newItems: CanonicalFurnitureItem[] = [];

    for (const room of floor.rooms) {
      const roomItems = furnishRoom(room, floor, manifest);
      newItems.push(...roomItems);
    }

    // Merge without duplicates
    const combined = [...existing];
    for (const item of newItems) {
      const isDupe = combined.some(
        e => e.type === item.type && Math.hypot(e.xMm - item.xMm, e.yMm - item.yMm) < 200,
      );
      if (!isDupe) combined.push(item);
    }

    return {
      ...floor,
      furniture: combined,
    };
  });

  // Also collect site parking cars
  const siteParkingCars = building.site?.siteZones
    ? furnishSiteParkingZones(building.site.siteZones)
    : [];

  const buildingFurniture = [
    ...updatedFloors.flatMap(f => f.furniture ?? []),
    ...siteParkingCars,
  ];

  return {
    ...building,
    floors: updatedFloors,
    furniture: buildingFurniture,
  };
}
