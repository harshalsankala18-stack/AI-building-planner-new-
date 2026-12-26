/**
 * Interior Furnishing & MEP Ceiling Synthesis Engine (§Stage B2 + Stage G Room-Scaled Realism).
 *
 * Implements the Single-Synthesis Rule for Interior Fixtures:
 * - Classifies every room into `compact` | `standard` | `spacious` tiers by dimensions & area.
 * - Detects solid host walls vs door/window openings on `floor.walls`, `floor.doors`, `floor.windows`.
 * - Backs major furniture flush (<= 80mm clearance) against solid interior wall faces, facing inward.
 * - Enforces ergonomic spacing (450-550mm sofa-to-coffee-table, >= 850mm primary circulation,
 *   >= 950mm door swing clearance, >= 1050mm kitchen work aisle) with zero overlaps.
 */

import {
  type Building,
  type Floor,
  type Room,
  type CanonicalFurnitureItem,
  type InteriorItemKind,
  DoorType,
  RoomType,
  INTERIOR_CATALOG,
  isIndianFloorPlate,
  inscribedFurnishingBox,
  createFurnitureItem,
} from '@ai-floor-planner/core';

interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type WallSide = 'north' | 'south' | 'west' | 'east';
type RoomSizeTier = 'compact' | 'standard' | 'spacious';

const WALL_SIDE_ROTATION: Record<WallSide, number> = {
  north: 0,
  south: 180,
  west: 90,
  east: 270,
};

const OPPOSITE_SIDE: Record<WallSide, WallSide> = {
  north: 'south',
  south: 'north',
  west: 'east',
  east: 'west',
};

function polyArea(pts: readonly { x: number; y: number }[]): number {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

function isVoidOrShaftRoom(r: Room): boolean {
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

function pointInPolyInclusive(px: number, py: number, pts: readonly { x: number; y: number }[]): boolean {
  // On-edge tolerance of 1 mm so boundary-flush furniture passes safely.
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const dist = Math.abs((px - a.x) * dy - (py - a.y) * dx) / len;
      if (
        dist <= 1 &&
        px >= Math.min(a.x, b.x) - 1 && px <= Math.max(a.x, b.x) + 1 &&
        py >= Math.min(a.y, b.y) - 1 && py <= Math.max(a.y, b.y) + 1
      ) return true;
    }
  }
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x, yi = pts[i]!.y;
    const xj = pts[j]!.x, yj = pts[j]!.y;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function boxContainedInPoly(box: BoundingBox2D, pts: readonly { x: number; y: number }[]): boolean {
  if (pts.length < 3) return true;
  // Sample all 4 corners + edge midpoints + center + interior grid (catches concave notches).
  for (let ix = 0; ix <= 4; ix++) {
    const x = box.minX + ((box.maxX - box.minX) * ix) / 4;
    for (let iy = 0; iy <= 4; iy++) {
      const y = box.minY + ((box.maxY - box.minY) * iy) / 4;
      if (!pointInPolyInclusive(x, y, pts)) return false;
    }
  }
  return true;
}

function boxIntersectsObstacle(box: BoundingBox2D, obs: Room): boolean {
  const pts = obs.boundary?.points;
  if (!pts || pts.length < 3) return false;
  const ob = getRoomBbox(obs);
  if (box.maxX <= ob.minX + 1 || box.minX >= ob.maxX - 1 || box.maxY <= ob.minY + 1 || box.minY >= ob.maxY - 1) {
    return false;
  }
  // If obstacle is strictly rectangular, bbox overlap suffices.
  if (pts.length === 4 && Math.abs((ob.maxX - ob.minX) * (ob.maxY - ob.minY) - polyArea(pts)) <= 2) {
    return true;
  }
  // Check interior sample points of box inside obs polygon.
  for (let ix = 1; ix <= 3; ix++) {
    const x = box.minX + ((box.maxX - box.minX) * ix) / 4;
    for (let iy = 1; iy <= 3; iy++) {
      const y = box.minY + ((box.maxY - box.minY) * iy) / 4;
      if (pointInPolyInclusive(x, y, pts)) return true;
    }
  }
  return false;
}

function getRoomBbox(room: Room): BoundingBox2D {
  if (room.boundary?.points && room.boundary.points.length >= 3) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of room.boundary.points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, minY, maxX, maxY };
  }
  return {
    minX: room.x,
    minY: room.y,
    maxX: room.x + room.width,
    maxY: room.y + room.height,
  };
}

function boxesOverlap(b1: BoundingBox2D, b2: BoundingBox2D, padding = 40): boolean {
  return !(
    b1.maxX + padding <= b2.minX ||
    b1.minX >= b2.maxX + padding ||
    b1.maxY + padding <= b2.minY ||
    b1.minY >= b2.maxY + padding
  );
}

export function classifyRoomSizeTier(
  roomType: RoomType,
  widthMm: number,
  depthMm: number,
  areaM2: number,
): RoomSizeTier {
  const minDim = Math.min(widthMm, depthMm);
  if (roomType === RoomType.Living) {
    if (areaM2 < 16 || minDim < 3200) return 'compact';
    if (areaM2 >= 26 && minDim >= 4200) return 'spacious';
    return 'standard';
  }
  if (roomType === RoomType.Bedroom) {
    if (areaM2 < 10.5 || minDim < 2800) return 'compact';
    if (areaM2 >= 15 && minDim >= 3500) return 'spacious';
    return 'standard';
  }
  if (roomType === RoomType.Kitchen) {
    if (areaM2 < 6 || minDim < 2100) return 'compact';
    if (areaM2 >= 10 && minDim >= 2800) return 'spacious';
    return 'standard';
  }
  if (roomType === RoomType.Dining) {
    if (areaM2 < 9 || minDim < 2600) return 'compact';
    if (areaM2 >= 13 && minDim >= 3200) return 'spacious';
    return 'standard';
  }
  if (areaM2 < 3.2 || minDim < 1500) return 'compact';
  if (areaM2 >= 5.0 && minDim >= 2000) return 'spacious';
  return 'standard';
}

function computeWallHalfThickness(floor: Floor, side: WallSide, bbox: BoundingBox2D): number {
  const walls = floor.walls ?? [];
  let maxHalf = 100;
  for (const w of walls) {
    const half = Math.min(130, Math.max(70, (w.thickness ?? 200) / 2));
    const horizontal = Math.abs(w.endPoint.y - w.startPoint.y) < 120;
    const vertical = Math.abs(w.endPoint.x - w.startPoint.x) < 120;
    if (side === 'north' && horizontal && Math.abs((w.startPoint.y + w.endPoint.y) / 2 - bbox.minY) < 220) {
      maxHalf = Math.max(maxHalf, half);
    } else if (side === 'south' && horizontal && Math.abs((w.startPoint.y + w.endPoint.y) / 2 - bbox.maxY) < 220) {
      maxHalf = Math.max(maxHalf, half);
    } else if (side === 'west' && vertical && Math.abs((w.startPoint.x + w.endPoint.x) / 2 - bbox.minX) < 220) {
      maxHalf = Math.max(maxHalf, half);
    } else if (side === 'east' && vertical && Math.abs((w.startPoint.x + w.endPoint.x) / 2 - bbox.maxX) < 220) {
      maxHalf = Math.max(maxHalf, half);
    }
  }
  return maxHalf;
}

function rankWallSides(
  floor: Floor,
  room: Room,
  bbox: BoundingBox2D,
  preferAxis: 'horizontal' | 'vertical' | 'auto' = 'auto',
): WallSide[] {
  const doors = (floor.doors ?? []).filter((d) => d.position && d.connectsRooms?.includes(room.id));
  const windows = (floor.windows ?? []).filter((w) => w.position && (w.roomId === room.id || !w.roomId));
  const wMm = bbox.maxX - bbox.minX;
  const dMm = bbox.maxY - bbox.minY;

  const scoreSide = (side: WallSide): number => {
    const span = side === 'north' || side === 'south' ? wMm : dMm;
    let score = span;
    if (preferAxis === 'horizontal' && (side === 'north' || side === 'south')) score += 600;
    if (preferAxis === 'vertical' && (side === 'west' || side === 'east')) score += 600;
    if (preferAxis === 'auto' && ((wMm >= dMm && (side === 'north' || side === 'south')) || (dMm > wMm && (side === 'west' || side === 'east')))) {
      score += 400;
    }

    const nearEdge = (px: number, py: number) => {
      if (side === 'north') return Math.abs(py - bbox.minY) < 350 && px >= bbox.minX - 100 && px <= bbox.maxX + 100;
      if (side === 'south') return Math.abs(py - bbox.maxY) < 350 && px >= bbox.minX - 100 && px <= bbox.maxX + 100;
      if (side === 'west') return Math.abs(px - bbox.minX) < 350 && py >= bbox.minY - 100 && py <= bbox.maxY + 100;
      return Math.abs(px - bbox.maxX) < 350 && py >= bbox.minY - 100 && py <= bbox.maxY + 100;
    };

    for (const d of doors) {
      if (d.position && nearEdge(d.position.x, d.position.y)) score -= 3500;
    }
    for (const w of windows) {
      if (w.position && nearEdge(w.position.x, w.position.y)) score -= 900;
    }
    return score;
  };

  const sides: WallSide[] = ['north', 'south', 'west', 'east'];
  return sides.sort((a, b) => scoreSide(b) - scoreSide(a));
}

/**
 * Synthesizes collision-free, room-scaled interior furnishings and ceiling fixtures for a single floor.
 */
export function synthesizeFloorInteriors(floor: Floor, radialWetFrame = false): CanonicalFurnitureItem[] {
  const floorRooms = floor.rooms ?? [];
  const floorDoors = floor.doors ?? [];
  const floorHeightMm = floor.floorHeight ?? 3000;
  const isStiltOrParking = floor.floorUse === 'STILT_PARKING' || /STILT/i.test(floor.name);
  const isTerrace =
    floor.floorUse !== 'RESIDENTIAL' &&
    (/TERRACE/i.test(floor.name) || floor.floorUse === 'ROOF');

  const synthesized: CanonicalFurnitureItem[] = [];
  const isCruciform = floorRooms.some(room => room.tags?.some(tag => tag.startsWith('ots-arm:')));
  const wallsById = isCruciform ? new Map(floor.walls.map(wall => [wall.id, wall])) : undefined;

  for (const room of floorRooms) {
    if (
      room.type === RoomType.ServiceShaft ||
      room.type === RoomType.Lift ||
      isVoidOrShaftRoom(room) ||
      room.openToSky === true ||
      room.tags?.includes('recess:perimeter')
    ) {
      continue;
    }

    // For rotated rectilinear rooms (4-vertex rectangles and >= 6-vertex L/T
    // shapes in triangle_wedge, y_shape_triwing, butterfly_pinwheel,
    // s_shape_serpentine), furnish in the room's own local frame so axis-aligned
    // wall snapping uses the full room span instead of a collapsed world-AABB
    // inscribed rectangle, then transform items back.
    const arcBath = room.type===RoomType.Bathroom && floor.buildingShape==='curved_arc' &&
      floor.rooms.some(r=>r.tags?.some(tag=>tag.startsWith('pattern:fan-')));
    if (room.unitId && (isIndianFloorPlate(floor.buildingShape)||arcBath) && room.boundary?.points?.length >= 4) {
      const pts = room.boundary.points;
      let bestLen = 0;
      let ux = 1;
      let uy = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]!;
        const b = pts[(i + 1) % pts.length]!;
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        if (len > bestLen) {
          bestLen = len;
          ux = (b.x - a.x) / len;
          uy = (b.y - a.y) / len;
        }
      }
      const isRotated = bestLen > 300 && Math.abs(ux) > 0.02 && Math.abs(uy) > 0.02;
      const vx = -uy;
      const vy = ux;
      const allOrtho = isRotated && pts.every((a, i) => {
        const b = pts[(i + 1) % pts.length]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len < 1) return true;
        return Math.min(Math.abs(dx * ux + dy * uy), Math.abs(dx * vx + dy * vy)) / len < 0.03;
      });
      if (allOrtho || (arcBath && isRotated)) {
        const origin = pts[0]!;
        const toLocal = (p: { x: number; y: number }) => {
          const dx = p.x - origin.x;
          const dy = p.y - origin.y;
          return { x: dx * ux + dy * uy, y: dx * vx + dy * vy };
        };
        const toWorld = (lx: number, ly: number) => ({
          x: origin.x + lx * ux + ly * vx,
          y: origin.y + lx * uy + ly * vy,
        });
        const lPts = pts.map(toLocal);
        const lMinX = Math.min(...lPts.map((p) => p.x));
        const lMinY = Math.min(...lPts.map((p) => p.y));
        const lMaxX = Math.max(...lPts.map((p) => p.x));
        const lMaxY = Math.max(...lPts.map((p) => p.y));
        const localRoom: Room = {
          ...room,
          x: lMinX,
          y: lMinY,
          width: lMaxX - lMinX,
          height: lMaxY - lMinY,
          boundary: { points: lPts },
        };
        const localFloor: Floor = {
          ...floor,
          buildingShape: 'rectangular',
          rooms: [localRoom],
          walls: floor.walls
            .filter((w) => w.roomIds.includes(room.id))
            .map((w) => ({ ...w, startPoint: toLocal(w.startPoint), endPoint: toLocal(w.endPoint) })),
          doors: floorDoors
            .filter((d) => d.connectsRooms.includes(room.id))
            .map((d) => ({ ...d, position: toLocal(d.position) })),
          windows: (floor.windows ?? [])
            .filter((w) => w.roomId === room.id)
            .map((w) => ({ ...w, position: toLocal(w.position) })),
        };
        const rotDegBase = (Math.atan2(uy, ux) * 180) / Math.PI;
        const localItems = synthesizeFloorInteriors(localFloor,arcBath);
        for (const it of localItems) {
          const wCenter = toWorld(it.xMm + it.widthMm / 2, it.yMm + it.depthMm / 2);
          const localRot = ((it.rotationDeg ?? 0) % 360 + 360) % 360;
          // In the local frame, 90/270° swapped widthMm/depthMm. Un-swap back
          // when adding localRot onto rotDegBase so the 90° rotation is NOT
          // double-applied in world coordinates (preserving both 2D footprint
          // and 3D facing direction).
          const swap = localRot === 90 || localRot === 270;
          const outW = swap ? it.depthMm : it.widthMm;
          const outD = swap ? it.widthMm : it.depthMm;
          const xMm = Math.round(wCenter.x - outW / 2);
          const yMm = Math.round(wCenter.y - outD / 2);
          synthesized.push({
            ...it,
            xMm, yMm,
            ...(it.positionMm ? {positionMm: { ...it.positionMm, x:xMm, y:yMm }} : {}),
            ...(it.dimensionsMm ? {dimensionsMm: { ...it.dimensionsMm, width:outW, depth:outD }} : {}),
            widthMm: outW,
            depthMm: outD,
            rotationDeg: Math.round((localRot + rotDegBase + 360) % 360),
          });
        }
        continue;
      }
    }

    // A long strip along the bedroom doors can be larger than the usable
    // seating bay. Seek room for seating and circulation in the wider arm.
    const sharedHall = room.type === RoomType.Living && room.tags?.includes('window:shared-frontage');
    const nonRectPoly = Boolean(
      room.boundary?.points &&
      room.boundary.points.length >= 3 &&
      (room.boundary.points.length > 4 ||
        Math.abs(room.width * room.height - polyArea(room.boundary.points)) > 2),
    );
    const useInscribed = Boolean(room.unitId && (isIndianFloorPlate(floor.buildingShape) || nonRectPoly));
    const bbox = useInscribed
      ? (sharedHall && inscribedFurnishingBox(room.boundary, 3600)) || inscribedFurnishingBox(room.boundary)
      : getRoomBbox(room);
    if (!bbox) continue;
    const floorObstacles = floorRooms.filter((obs) => obs.id !== room.id && isVoidOrShaftRoom(obs));
    const roomW = bbox.maxX - bbox.minX;
    const roomD = bbox.maxY - bbox.minY;
    const roomAreaM2 = (roomW * roomD) / 1_000_000;
    const tier = classifyRoomSizeTier(room.type, roomW, roomD, roomAreaM2);

    // Wall-face inset guarantees <= 40mm clear gap inside inner wall face
    const wallGap = 25;
    const minDim = Math.min(roomW, roomD);
    const edgeInset = (side: WallSide) => Math.min(minDim * 0.14, computeWallHalfThickness(floor, side, bbox) + wallGap);
    const usable: BoundingBox2D = {
      minX: bbox.minX + edgeInset('west'),
      minY: bbox.minY + edgeInset('north'),
      maxX: bbox.maxX - edgeInset('east'),
      maxY: bbox.maxY - edgeInset('south'),
    };

    // Fixture anchors are integer mm. Round the inset inwards so a candidate
    // snapped flush to a fractional wall never rounds out of its usable box.
    if (radialWetFrame || arcBath) {
      usable.minX = Math.ceil(usable.minX);
      usable.minY = Math.ceil(usable.minY);
      usable.maxX = Math.floor(usable.maxX);
      usable.maxY = Math.floor(usable.maxY);
    }
    if (usable.maxX <= usable.minX + 350 || usable.maxY <= usable.minY + 350) {
      continue;
    }

    // Door swing exclusion zones: reserve the actual door leaf clearance along
    // the wall tangent and perpendicular inward sweep so utility washers and
    // bathroom WCs/basins are not placed inside the active doorway arc.
    const roomDoors = floorDoors.filter((d) => d.position && d.connectsRooms && d.connectsRooms.includes(room.id));
    const doorExclusions: BoundingBox2D[] = [];
    for (const d of roomDoors) {
      const doorW = d.width ?? 850;
      const wall = wallsById?.get(d.wallId);
      const passage = wall && (d.type === DoorType.OpenPassage || d.type === DoorType.Sliding);
      const runsHorizontal = wall && Math.abs(wall.startPoint.x - wall.endPoint.x)
        > Math.abs(wall.startPoint.y - wall.endPoint.y);
      const isWetOrUtility = room.type === RoomType.Bathroom || room.type === RoomType.Utility;
      const sweepPerp = isWetOrUtility
        ? doorW
        : Math.min(minDim * 0.38, Math.max(760, doorW * 0.88));
      const halfTangent = isWetOrUtility ? doorW / 2 + 20 : (doorW + 100) / 2;
      const dx = passage
        ? (runsHorizontal ? (doorW + 100) / 2 : (isWetOrUtility ? 650 : 420))
        : (wall ? (runsHorizontal ? halfTangent : sweepPerp) : sweepPerp);
      const dy = passage
        ? (runsHorizontal ? (isWetOrUtility ? 650 : 420) : (doorW + 100) / 2)
        : (wall ? (runsHorizontal ? sweepPerp : halfTangent) : sweepPerp);
      doorExclusions.push({
        minX: d.position.x - dx,
        minY: d.position.y - dy,
        maxX: d.position.x + dx,
        maxY: d.position.y + dy,
      });
    }

    const roomPlacedBoxes: { kind: InteriorItemKind; box: BoundingBox2D }[] = [];
    const roomCeilingBoxes: BoundingBox2D[] = [];

    const canPlace = (kind: InteriorItemKind, itemBox: BoundingBox2D, isCeiling = false): boolean => {
      if (
        itemBox.minX < usable.minX ||
        itemBox.maxX > usable.maxX ||
        itemBox.minY < usable.minY ||
        itemBox.maxY > usable.maxY
      ) {
        return false;
      }

      // Every physical fixture (floor OR ceiling) must stay inside its room's
      // actual polygon and clear of open-to-sky voids and service shafts so
      // recessed ceiling lights never float outside concave rooms or over OTS.
      if (room.boundary?.points?.length >= 3) {
        if (!boxContainedInPoly(itemBox, room.boundary.points)) return false;
        if (floorObstacles.some((obs) => boxIntersectsObstacle(itemBox, obs))) return false;
      }
      if (!isCeiling) {
        if (kind !== 'area_rug') {
          for (const dex of doorExclusions) {
            if (boxesOverlap(itemBox, dex, 40)) return false;
          }
        }
        for (const placed of roomPlacedBoxes) {
          // Flat woven rug sits beneath coffee table & front sofa edge
          if (kind === 'area_rug' || placed.kind === 'area_rug') continue;
          if (boxesOverlap(itemBox, placed.box, 80)) return false;
        }
      } else {
        for (const placed of roomCeilingBoxes) {
          if (boxesOverlap(itemBox, placed, 100)) return false;
        }
      }
      return true;
    };

    let itemSeq = 1;
    const placeItem = (
      kind: InteriorItemKind,
      candidateCenterX: number,
      candidateCenterY: number,
      rotationDeg = 0,
      customElevationMm?: number,
      widthOverrideMm?: number,
      depthOverrideMm?: number,
    ): BoundingBox2D | null => {
      const catalog = INTERIOR_CATALOG.find((c) => c.kind === kind);
      if (!catalog) return null;

      let w = widthOverrideMm ?? catalog.defaultWidthMm;
      let d = depthOverrideMm ?? catalog.defaultDepthMm;
      if (isCruciform && kind === 'dining_table_6') [w, d] = [2720, 1870];
      if (isCruciform && kind === 'dining_table_4') d = 1750;
      if (kind === 'shower_tray' && minDim < 1700) {
        w = 700;
        d = 700;
      }
      if (kind === 'wardrobe' && (room.type === RoomType.Dressing || room.type === RoomType.Storage)) {
        const availSpan = (rotationDeg === 90 || rotationDeg === 270)
          ? (usable.maxY - usable.minY)
          : (usable.maxX - usable.minX);
        if (availSpan < w) {
          w = Math.max(700, Math.round(availSpan - 40));
          d = Math.min(d, 520);
        }
      }
      if (rotationDeg === 90 || rotationDeg === 270) {
        const tmp = w;
        w = d;
        d = tmp;
      }

      const isCeiling = catalog.mountType === 'ceiling';
      const itemBox: BoundingBox2D = {
        minX: Math.round(candidateCenterX - w / 2),
        minY: Math.round(candidateCenterY - d / 2),
        maxX: Math.round(candidateCenterX + w / 2),
        maxY: Math.round(candidateCenterY + d / 2),
      };

      if (!canPlace(kind, itemBox, isCeiling)) {
        return null;
      }

      const elevationMm =
        customElevationMm ??
        (isCeiling
          ? Math.max(2200, floorHeightMm - catalog.defaultHeightMm)
          : catalog.defaultElevationMm);

      const elementTypeForKind = (): any => {
        if (catalog.category === 'lighting' || catalog.mountType === 'ceiling') return 'floor_lamp';
        switch (catalog.kind) {
          case 'study_desk': return 'desk';
          case 'bed_king':
          case 'bed_queen':
          case 'bed_single': return 'bed';
          case 'wardrobe': return 'wardrobe';
          case 'refrigerator': return 'fridge';
          case 'kitchen_counter': return 'counter';
          case 'wc_toilet': return 'toilet';
          case 'wash_basin': return 'sink';
          case 'shower_tray': return 'shower';
          case 'sofa_3seater':
          case 'sofa_2seater':
          case 'sofa_l_sectional': return 'sofa';
          case 'tv_console': return 'tv_console';
          case 'coffee_table': return 'coffee_table';
          case 'armchair':
          case 'dining_chair':
          case 'patio_chair': return 'chair';
          case 'car_sedan': return 'car';
          default: return 'table';
        }
      };

      const item = createFurnitureItem({
        id: `furn_${floor.id}_${room.id}_${kind}_${itemSeq++}`,
        type: elementTypeForKind(),
        roomId: room.id,
        floorId: floor.id,
        category: catalog.category,
        kind: catalog.kind,
        label: catalog.label,
        mountType: catalog.mountType,
        xMm: itemBox.minX,
        yMm: itemBox.minY,
        widthMm: w,
        depthMm: d,
        heightMm: catalog.defaultHeightMm,
        elevationMm,
        rotationDeg,
        locked: false,
      });

      synthesized.push(item);
      if (!isCeiling) {
        roomPlacedBoxes.push({ kind, box: itemBox });
      } else {
        roomCeilingBoxes.push(itemBox);
      }
      return itemBox;
    };

    const snapToWall = (
      side: WallSide,
      kind: InteriorItemKind,
      lateralRatio = 0.5,
      extraInwardOffsetMm = 0,
      widthOverrideMm?: number,
      depthOverrideMm?: number,
    ): BoundingBox2D | null => {
      const catalog = INTERIOR_CATALOG.find((c) => c.kind === kind);
      if (!catalog) return null;
      const rot = WALL_SIDE_ROTATION[side];
      const effWidth = widthOverrideMm ?? catalog.defaultWidthMm;
      const effDepth = depthOverrideMm ?? catalog.defaultDepthMm;
      const halfDepth = effDepth / 2 + extraInwardOffsetMm;
      const halfSpan = effWidth / 2;
      const uW = usable.maxX - usable.minX;
      const uD = usable.maxY - usable.minY;

      if (side === 'north' || side === 'south') {
        if (uW < effWidth - 1) return null;
        const rawX = usable.minX + uW * lateralRatio;
        const cx = Math.max(usable.minX + halfSpan, Math.min(usable.maxX - halfSpan, rawX));
        const cy = side === 'north' ? usable.minY + halfDepth : usable.maxY - halfDepth;
        return placeItem(kind, cx, cy, rot, undefined, widthOverrideMm, depthOverrideMm);
      }
      if (uD < effWidth - 1) return null;
      const rawY = usable.minY + uD * lateralRatio;
      const cy = Math.max(usable.minY + halfSpan, Math.min(usable.maxY - halfSpan, rawY));
      const cx = side === 'west' ? usable.minX + halfDepth : usable.maxX - halfDepth;
      return placeItem(kind, cx, cy, rot, undefined, widthOverrideMm, depthOverrideMm);
    };

    const centerX = (usable.minX + usable.maxX) / 2;
    const centerY = (usable.minY + usable.maxY) / 2;
    const rankedSides = rankWallSides(floor, room, bbox);

    // ─── Stilt Parking / Terrace Handling ─────────────────────────────────────
    if (isStiltOrParking || isTerrace) {
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
      continue;
    }

    // ─── Living Room (Compact / Standard / Spacious) ──────────────────────────
    if (room.type === RoomType.Living) {
      let placedSofaBox: BoundingBox2D | null = null;
      let sofaSide: WallSide = rankedSides[0] ?? 'south';
      let sofaKind: InteriorItemKind =
        tier === 'spacious' ? 'sofa_l_sectional' : tier === 'compact' ? 'sofa_2seater' : 'sofa_3seater';

      // Reserve the most solid wall for the TV instead of putting the
      // console against the glazed return of the new seating bay.
      const sofaSides = sharedHall ? [OPPOSITE_SIDE[sofaSide], ...rankedSides] : rankedSides;
      const sofaOrder: InteriorItemKind[] =
        tier === 'spacious'
          ? ['sofa_l_sectional', 'sofa_3seater', 'sofa_2seater']
          : tier === 'standard'
            ? ['sofa_3seater', 'sofa_2seater']
            : ['sofa_2seater', 'sofa_3seater'];
      // Prefer the largest sofa that fits on ANY wall before downgrading size,
      // and scan off-center wall ratios so door-pierced walls do not drop sofas.
      for (const k of sofaOrder) {
        for (const candidateSide of sofaSides) {
          for (const ratio of [0.5, 0.3, 0.7, 0.18, 0.82, 0.1, 0.9]) {
            const placed = snapToWall(candidateSide, k, ratio);
            if (placed) {
              placedSofaBox = placed;
              sofaSide = candidateSide;
              sofaKind = k;
              break;
            }
          }
          if (placedSofaBox) break;
        }
        if (placedSofaBox) break;
      }

      if (placedSofaBox) {
        const sofaRot = WALL_SIDE_ROTATION[sofaSide];
        const sCx = (placedSofaBox.minX + placedSofaBox.maxX) / 2;
        const sCy = (placedSofaBox.minY + placedSofaBox.maxY) / 2;
        const gapToTable = 480;
        const tableHalfD = 300;
        const sofaHalfD = (sofaKind === 'sofa_l_sectional' ? 1650 : 850) / 2;
        let tblX = sCx;
        let tblY = sCy;
        if (sofaSide === 'north') tblY = placedSofaBox.maxY + gapToTable + tableHalfD - (sofaKind === 'sofa_l_sectional' ? 350 : 0);
        else if (sofaSide === 'south') tblY = placedSofaBox.minY - gapToTable - tableHalfD + (sofaKind === 'sofa_l_sectional' ? 350 : 0);
        else if (sofaSide === 'west') tblX = placedSofaBox.maxX + gapToTable + tableHalfD - (sofaKind === 'sofa_l_sectional' ? 350 : 0);
        else tblX = placedSofaBox.minX - gapToTable - tableHalfD + (sofaKind === 'sofa_l_sectional' ? 350 : 0);

        if (tier !== 'compact') {
          placeItem('area_rug', tblX, tblY, sofaRot);
        }
        placeItem('coffee_table', tblX, tblY, sofaRot);

        // Opposite solid wall -> TV Feature Console facing sofa (probe pier offsets & compact pier width, then perp wall)
        const oppSide = OPPOSITE_SIDE[sofaSide];
        let tvPlaced: BoundingBox2D | null = null;
        for (const tFrac of [0.5, 0.25, 0.75, 0.16, 0.84, 0.10, 0.90]) {
          tvPlaced = snapToWall(oppSide, 'tv_console', tFrac);
          if (tvPlaced) break;
        }
        if (!tvPlaced) {
          const rot = WALL_SIDE_ROTATION[oppSide];
          const hd = 210;
          const uW = usable.maxX - usable.minX;
          const uD = usable.maxY - usable.minY;
          for (const compactW of [1450, 1250]) {
            for (const tFrac of [0.22, 0.78, 0.14, 0.86, 0.5]) {
              const hs = compactW / 2;
              if (oppSide === 'north' || oppSide === 'south') {
                const cx = Math.max(usable.minX + hs, Math.min(usable.maxX - hs, usable.minX + uW * tFrac));
                const cy = oppSide === 'north' ? usable.minY + hd : usable.maxY - hd;
                tvPlaced = placeItem('tv_console', cx, cy, rot, undefined, compactW);
              } else {
                const cy = Math.max(usable.minY + hs, Math.min(usable.maxY - hs, usable.minY + uD * tFrac));
                const cx = oppSide === 'west' ? usable.minX + hd : usable.maxX - hd;
                tvPlaced = placeItem('tv_console', cx, cy, rot, undefined, compactW);
              }
              if (tvPlaced) break;
            }
            if (tvPlaced) break;
          }
        }
        if (!tvPlaced) {
          for (const altSide of rankedSides.filter((s) => s !== sofaSide)) {
            for (const tFrac of [0.5, 0.25, 0.75, 0.18, 0.82]) {
              tvPlaced = snapToWall(altSide, 'tv_console', tFrac);
              if (tvPlaced) break;
            }
            if (tvPlaced) break;
          }
        }
        void sofaHalfD;
        void tvPlaced;
      } else {
        let tvPlacedAlt: BoundingBox2D | null = null;
        for (const side of [OPPOSITE_SIDE[sofaSide], ...rankedSides]) {
          for (const tFrac of [0.5, 0.25, 0.75, 0.16, 0.84]) {
            tvPlacedAlt = snapToWall(side, 'tv_console', tFrac);
            if (tvPlacedAlt) break;
          }
          if (tvPlacedAlt) break;
        }
      }

      if (tier === 'spacious' || tier === 'standard') {
        const perpSide = rankedSides.find((s) => s !== sofaSide && s !== OPPOSITE_SIDE[sofaSide]);
        if (perpSide) {
          snapToWall(perpSide, 'armchair', tier === 'spacious' ? 0.32 : 0.5, 80);
          if (tier === 'spacious') {
            snapToWall(perpSide, 'armchair', 0.72, 80);
          }
        }
        void (placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0));
        const sideTable = snapToWall(sofaSide, 'side_table', 0.12) ?? snapToWall(sofaSide, 'side_table', 0.88);
        if (!sideTable && sharedHall && placedSofaBox) {
          const horizontal = sofaSide === 'north' || sofaSide === 'south';
          const start = horizontal ? usable.minX : usable.minY;
          const length = (horizontal ? usable.maxX : usable.maxY) - start;
          const end = horizontal ? placedSofaBox.maxX : placedSofaBox.maxY;
          const front = horizontal ? placedSofaBox.minX : placedSofaBox.minY;
          const table = INTERIOR_CATALOG.find(c => c.kind === 'side_table');
          if (table) {
            const offset = table.defaultWidthMm / 2 + 100;
            void (snapToWall(sofaSide, 'side_table', (end + offset - start) / length) ??
              snapToWall(sofaSide, 'side_table', (front - offset - start) / length));
          }
        }
      }

      placeItem('ceiling_fan', centerX, centerY, 0, floorHeightMm - 320);
      if (roomW >= 4200 && roomD >= 4200) {
        placeItem('ceiling_light_recessed', usable.minX + 450, usable.minY + 450, 0, floorHeightMm - 40);
        placeItem('ceiling_light_recessed', usable.maxX - 450, usable.minY + 450, 0, floorHeightMm - 40);
      }
    }

    // ─── Master / Standard / Compact Bedrooms ─────────────────────────────────
    else if (room.type === RoomType.Bedroom) {
      const isMasterBed = /master/i.test(room.name || '');
      const bedOrder: InteriorItemKind[] =
        tier === 'spacious'
          ? ['bed_king', 'bed_queen', 'bed_single']
          : tier === 'standard' || isMasterBed
            ? ['bed_queen', 'bed_single']
            : ['bed_single', 'bed_queen'];

      const tryPlaceBedAndWardrobe = (order: InteriorItemKind[]) => {
        const markSynth = synthesized.length;
        const markPlaced = roomPlacedBoxes.length;
        let bedSide: WallSide = rankedSides[0] ?? 'north';
        let placedBed: BoundingBox2D | null = null;
        let chosenBedKind: InteriorItemKind = order[0]!;

        // Always try the largest appropriate bed size across ALL walls before
        // falling back to a smaller bed (prevents master bedrooms downgrading to
        // single beds merely because rankedSides[0] has a window or door).
        for (const bk of order) {
          for (const s of rankedSides) {
            for (const ratio of [0.5, 0.32, 0.68, 0.2, 0.8, 0.12, 0.88]) {
              const res = snapToWall(s, bk, ratio);
              if (res) {
                placedBed = res;
                bedSide = s;
                chosenBedKind = bk;
                break;
              }
            }
            if (placedBed) break;
          }
          if (placedBed) break;
        }

        // Flank bed with side tables along the headboard wall
        if (placedBed) {
          const rot = WALL_SIDE_ROTATION[bedSide];
          const bedsideGap = isCruciform ? 95 : 70;
          if (bedSide === 'north' || bedSide === 'south') {
            const stY = bedSide === 'north' ? usable.minY + 450 / 2 : usable.maxY - 450 / 2;
            placeItem('side_table', placedBed.minX - 480 / 2 - bedsideGap, stY, rot);
            if (tier !== 'compact') {
              placeItem('side_table', placedBed.maxX + 480 / 2 + bedsideGap, stY, rot);
            }
          } else {
            const stX = bedSide === 'west' ? usable.minX + 450 / 2 : usable.maxX - 450 / 2;
            placeItem('side_table', stX, placedBed.minY - 480 / 2 - bedsideGap, rot);
            if (tier !== 'compact') {
              placeItem('side_table', stX, placedBed.maxY + 480 / 2 + bedsideGap, rot);
            }
          }
        }

        // Wardrobe along secondary solid wall, then fallback to remaining walls
        // and modular compact wardrobe widths (1200 -> 900 -> 750 -> 600 mm) so
        // bedrooms never lose storage due to a tight wall segment or door opening.
        const wardSides = rankedSides.filter((s) => s !== bedSide);
        const wardSideAll = [...wardSides, bedSide];
        let wardPlaced = false;
        for (const wStep of [undefined, 1200, 900, 750, 600] as Array<number | undefined>) {
          for (const ws of wardSideAll) {
            for (const r of [0.5, 0.25, 0.75, 0.38, 0.62, 0.15, 0.85, 0.08, 0.92]) {
              if (snapToWall(ws, 'wardrobe', r, 0, wStep)) {
                wardPlaced = true;
                break;
              }
            }
            if (wardPlaced) break;
          }
          if (wardPlaced) break;
        }
        return { markSynth, markPlaced, chosenBedKind, wardPlaced, wardSides, wardSideAll };
      };

      let bedAttempt = tryPlaceBedAndWardrobe(bedOrder);
      // In tight compact master bedrooms, never sacrifice the wardrobe solely to
      // keep a queen bed: if bed_single + wardrobe both fit, prefer completeness.
      if (!bedAttempt.wardPlaced && bedAttempt.chosenBedKind === 'bed_queen' && tier === 'compact' && isMasterBed) {
        const savedSynth = synthesized.slice(bedAttempt.markSynth);
        const savedPlaced = roomPlacedBoxes.slice(bedAttempt.markPlaced);
        synthesized.length = bedAttempt.markSynth;
        roomPlacedBoxes.length = bedAttempt.markPlaced;
        const singleAttempt = tryPlaceBedAndWardrobe(['bed_single']);
        if (singleAttempt.wardPlaced) {
          bedAttempt = singleAttempt;
        } else {
          synthesized.length = bedAttempt.markSynth;
          roomPlacedBoxes.length = bedAttempt.markPlaced;
          synthesized.push(...savedSynth);
          roomPlacedBoxes.push(...savedPlaced);
        }
      }
      const { wardSides, wardSideAll } = bedAttempt;

      if (tier === 'spacious' || roomAreaM2 >= 10.5) {
        let deskPlaced = false;
        for (const wStep of [undefined, 900] as Array<number | undefined>) {
          for (const ds of wardSideAll) {
            for (const r of [0.25, 0.75, 0.5, 0.15, 0.85]) {
              if (snapToWall(ds, 'study_desk', r, 0, wStep)) {
                deskPlaced = true;
                break;
              }
            }
            if (deskPlaced) break;
          }
          if (deskPlaced) break;
        }
        if (!deskPlaced) {
          void (snapToWall(wardSides[0] ?? 'east', 'armchair', 0.22, 60) ??
            snapToWall(wardSides[1] ?? 'west', 'armchair', 0.78, 60));
        }
        void (placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0));
      }

      placeItem('ceiling_fan', centerX, centerY, 0, floorHeightMm - 320);
    }

    // ─── Dining Room ──────────────────────────────────────────────────────────
    else if (room.type === RoomType.Dining) {
      const tableKind: InteriorItemKind = tier === 'spacious' || roomAreaM2 >= 11 ? 'dining_table_6' : 'dining_table_4';
      const rot = roomD > roomW ? 90 : 0;
      const placed = placeItem(tableKind, centerX, centerY, rot) ?? placeItem('dining_table_4', centerX, centerY, rot);
      if (!placed && isCruciform) {
        const alternativeRotation = rot === 90 ? 0 : 90;
        void (placeItem('dining_table_4', centerX, centerY, alternativeRotation)
          ?? placeItem('dining_table_4', centerX - 350, centerY, rot)
          ?? placeItem('dining_table_4', centerX + 350, centerY, rot));
      }

      if (tier !== 'compact') {
        void (placeItem('indoor_plant', usable.maxX - 250, usable.maxY - 250, 0) ??
          placeItem('indoor_plant', usable.minX + 250, usable.minY + 250, 0));
        for (const ds of rankedSides) {
          if (snapToWall(ds, 'side_table', 0.18) || snapToWall(ds, 'side_table', 0.82)) break;
        }
      }

      if (roomAreaM2 >= 12) {
        placeItem('ceiling_fan', centerX, centerY, 0, floorHeightMm - 320);
      } else {
        placeItem('pendant_light', centerX, centerY, 0, floorHeightMm - 550);
      }
    }

    // ─── Kitchen ──────────────────────────────────────────────────────────────
    else if (room.type === RoomType.Kitchen) {
      let counterPlaced = false;
      let counterSide: WallSide = rankedSides[0] ?? 'north';
      for (const ks of rankedSides) {
        if (snapToWall(ks, 'kitchen_counter', 0.5) || (isCruciform
          && (snapToWall(ks, 'kitchen_counter', 0.35) || snapToWall(ks, 'kitchen_counter', 0.65)))) {
          counterPlaced = true;
          counterSide = ks;
          break;
        }
      }
      // Fallback for compact/irregular/door-pierced kitchens: try shifted ratios and
      // realistic modular Indian straight-run counter lengths (2200 -> 1800 -> 1500 -> 1200 mm).
      if (!counterPlaced) {
        const widthSteps: Array<number | undefined> = [undefined, 1800, 1500, 1200, 900];
        const ratioSteps = [0.5, 0.35, 0.65, 0.2, 0.8, 0.08, 0.92];
        for (const wStep of widthSteps) {
          for (const ks of rankedSides) {
            for (const r of ratioSteps) {
              if (snapToWall(ks, 'kitchen_counter', r, 0, wStep)) {
                counterPlaced = true;
                counterSide = ks;
                break;
              }
            }
            if (counterPlaced) break;
          }
          if (counterPlaced) break;
        }
      }
      if (counterPlaced) {
        const opp = OPPOSITE_SIDE[counterSide];
        let fridgePlaced =
          Boolean(snapToWall(opp, 'refrigerator', 0.82)) ||
          Boolean(snapToWall(opp, 'refrigerator', 0.18)) ||
          Boolean(snapToWall(opp, 'refrigerator', 0.5));
        if (!fridgePlaced) {
          for (const fs of rankedSides) {
            for (const r of [0.18, 0.82, 0.5, 0.1, 0.9, 0.05, 0.95]) {
              if (snapToWall(fs, 'refrigerator', r)) {
                fridgePlaced = true;
                break;
              }
            }
            if (fridgePlaced) break;
          }
        }
        if (!fridgePlaced) {
          for (const fs of rankedSides) {
            for (const r of [0.05, 0.95, 0.15, 0.85, 0.5]) {
              if (snapToWall(fs, 'refrigerator', r, 0, 580)) {
                fridgePlaced = true;
                break;
              }
            }
            if (fridgePlaced) break;
          }
        }
      } else {
        for (const fs of rankedSides) {
          if (snapToWall(fs, 'refrigerator', 0.5) || snapToWall(fs, 'refrigerator', 0.18) || snapToWall(fs, 'refrigerator', 0.82)) {
            break;
          }
        }
      }
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Bathroom / Toilet ───────────────────────────────────────────────────
    else if (room.type === RoomType.Bathroom) {
      // Place the mandatory WC FIRST so a wash basin never squeezes it out in
      // compact or irregular bathrooms.
      let wcPlaced = false;
      for (const s of rankedSides) {
        for (const r of [0.86, 0.78, 0.5, 0.22, 0.14, 0.92, 0.08, 0.35, 0.65]) {
          if (snapToWall(s, 'wc_toilet', r)) {
            wcPlaced = true;
            break;
          }
        }
        if (wcPlaced) break;
      }
      if (!wcPlaced) {
        for (const s of rankedSides) {
          for (const r of [0.5, 0.25, 0.75, 0.1, 0.9]) {
            if (snapToWall(s, 'wc_toilet', r, 0, 380)) {
              wcPlaced = true;
              break;
            }
          }
          if (wcPlaced) break;
        }
      }

      let basinPlaced = false;
      const basinSizes: Array<[number | undefined, number | undefined]> = [
        [undefined, undefined],
        [450, undefined],
        [400, 340],
        [360, 320],
        [320, 280],
      ];
      const basinRatios = [
        0.14, 0.22, 0.5, 0.78, 0.86, 0.08, 0.92, 0.35, 0.65,
        0.04, 0.96, 0.28, 0.72, 0.42, 0.58, 0.18, 0.82,
      ];
      for (const [wStep, dStep] of basinSizes) {
        for (const s of rankedSides) {
          for (const r of basinRatios) {
            if (snapToWall(s, 'wash_basin', r, 0, wStep, dStep)) {
              basinPlaced = true;
              break;
            }
          }
          if (basinPlaced) break;
        }
        if (basinPlaced) break;
      }

      // L-shaped/stepped bathrooms (e.g. carved around a plumbing duct) can have
      // an open bay outside the single inscribedFurnishingBox. Scan inside the
      // actual room polygon along interior margins while honoring full door,
      // shaft, and WC clearances.
      if (!basinPlaced && room.boundary?.points?.length >= 4) {
        const bPts = room.boundary.points;
        const pMinX = Math.min(...bPts.map((p) => p.x));
        const pMaxX = Math.max(...bPts.map((p) => p.x));
        const pMinY = Math.min(...bPts.map((p) => p.y));
        const pMaxY = Math.max(...bPts.map((p) => p.y));
        const inset = 110;
        const basinCatalog = INTERIOR_CATALOG.find((c) => c.kind === 'wash_basin');
        if (basinCatalog) {
          for (const [bw, bd] of [[450, 380], [400, 340], [360, 320], [320, 280]] as const) {
            if (basinPlaced) break;
            for (const [rot, fw, fd] of [[0, bw, bd], [90, bd, bw], [180, bw, bd], [270, bd, bw]] as const) {
              if (basinPlaced) break;
              for (let gy = pMinY + inset + fd / 2; gy <= pMaxY - inset - fd / 2; gy += 150) {
                if (basinPlaced) break;
                for (let gx = pMinX + inset + fw / 2; gx <= pMaxX - inset - fw / 2; gx += 150) {
                  const box: BoundingBox2D = {
                    minX: Math.round(gx - fw / 2),
                    minY: Math.round(gy - fd / 2),
                    maxX: Math.round(gx + fw / 2),
                    maxY: Math.round(gy + fd / 2),
                  };
                  if (!boxContainedInPoly(box, bPts)) continue;
                  if (floorObstacles.some((obs) => boxIntersectsObstacle(box, obs))) continue;
                  if (doorExclusions.some((dex) => boxesOverlap(box, dex, 40))) continue;
                  if (roomPlacedBoxes.some((pl) => pl.kind !== 'area_rug' && boxesOverlap(box, pl.box, 80))) continue;
                  synthesized.push(
                    createFurnitureItem({
                      id: `furn_${floor.id}_${room.id}_wash_basin_${itemSeq++}`,
                      type: 'sink',
                      roomId: room.id,
                      floorId: floor.id,
                      category: basinCatalog.category,
                      kind: 'wash_basin',
                      label: basinCatalog.label,
                      mountType: basinCatalog.mountType,
                      xMm: box.minX,
                      yMm: box.minY,
                      widthMm: fw,
                      depthMm: fd,
                      heightMm: basinCatalog.defaultHeightMm,
                      elevationMm: basinCatalog.defaultElevationMm,
                      rotationDeg: rot,
                    }),
                  );
                  roomPlacedBoxes.push({ kind: 'wash_basin', box });
                  basinPlaced = true;
                  break;
                }
              }
            }
          }
        }
      }

      if (roomAreaM2 >= 2.0) {
        const shSide = OPPOSITE_SIDE[rankedSides[0] ?? 'north'];
        let showerPlaced = Boolean(
          snapToWall(shSide, 'shower_tray', 0.82) ??
            snapToWall(shSide, 'shower_tray', 0.2) ??
            snapToWall(rankedSides[1] ?? shSide, 'shower_tray', 0.5) ??
            snapToWall(rankedSides[0] ?? 'north', 'shower_tray', 0.5),
        );
        if (!showerPlaced) {
          for (const s of rankedSides) {
            for (const r of [0.85, 0.15, 0.72, 0.28, 0.5]) {
              if (snapToWall(s, 'shower_tray', r)) {
                showerPlaced = true;
                break;
              }
            }
            if (showerPlaced) break;
          }
        }
      }

      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Balcony / Verandah ──────────────────────────────────────────────────
    else if (room.type === RoomType.Balcony) {
      const tableBox =
        placeItem('bistro_table', centerX, centerY, 0) ??
        placeItem('bistro_table', usable.maxX - 420, usable.minY + 420, 0) ??
        placeItem('bistro_table', usable.minX + 420, usable.maxY - 420, 0);
      const tx = tableBox ? (tableBox.minX + tableBox.maxX) / 2 : centerX;
      const ty = tableBox ? (tableBox.minY + tableBox.maxY) / 2 : centerY;
      if (roomW >= roomD) {
        void (placeItem('patio_chair', tx - 620, ty, 90) ?? placeItem('patio_chair', usable.minX + 360, ty, 90));
        void (placeItem('patio_chair', tx + 620, ty, 270) ?? placeItem('patio_chair', usable.maxX - 360, ty, 270));
      } else {
        void (placeItem('patio_chair', tx, ty - 620, 0) ?? placeItem('patio_chair', tx, usable.minY + 360, 0));
        void (placeItem('patio_chair', tx, ty + 620, 180) ?? placeItem('patio_chair', tx, usable.maxY - 360, 180));
      }
      void (placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0) ??
        placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0) ??
        placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0));
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Utility / Washyard ──────────────────────────────────────────────────
    else if (room.type === RoomType.Utility) {
      // Place washing machine against a wall clear of the utility door (prefer
      // ends farthest from the doorway so full entry + service clearance stays open).
      const sideDistFromDoors = (side: WallSide): number => {
        if (!roomDoors.length) return 0;
        const sx = side === 'west' ? usable.minX : side === 'east' ? usable.maxX : centerX;
        const sy = side === 'north' ? usable.minY : side === 'south' ? usable.maxY : centerY;
        return Math.min(...roomDoors.map((d) => Math.hypot(sx - d.position.x, sy - d.position.y)));
      };
      const utilSides = [...rankedSides].sort((a, b) => sideDistFromDoors(b) - sideDistFromDoors(a));
      let washerPlaced = false;
      for (const us of utilSides) {
        const isNS = us === 'north' || us === 'south';
        const candidates = [0.15, 0.85, 0.22, 0.78, 0.5, 0.3, 0.05, 0.95].sort((r1, r2) => {
          const p1 = isNS ? { x: usable.minX + (usable.maxX - usable.minX) * r1, y: us === 'north' ? usable.minY : usable.maxY } : { x: us === 'west' ? usable.minX : usable.maxX, y: usable.minY + (usable.maxY - usable.minY) * r1 };
          const p2 = isNS ? { x: usable.minX + (usable.maxX - usable.minX) * r2, y: us === 'north' ? usable.minY : usable.maxY } : { x: us === 'west' ? usable.minX : usable.maxX, y: usable.minY + (usable.maxY - usable.minY) * r2 };
          const d1 = roomDoors.length ? Math.min(...roomDoors.map((d) => Math.hypot(p1.x - d.position.x, p1.y - d.position.y))) : 0;
          const d2 = roomDoors.length ? Math.min(...roomDoors.map((d) => Math.hypot(p2.x - d.position.x, p2.y - d.position.y))) : 0;
          return d2 - d1;
        });
        for (const ratio of candidates) {
          if (snapToWall(us, 'washing_machine', ratio)) {
            washerPlaced = true;
            break;
          }
        }
        if (washerPlaced) break;
      }
      if (!washerPlaced) {
        for (const us of utilSides) {
          for (const ratio of [0.04, 0.96, 0.15, 0.85, 0.5]) {
            if (snapToWall(us, 'washing_machine', ratio, 0, 560)) {
              washerPlaced = true;
              break;
            }
          }
          if (washerPlaced) break;
        }
      }
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Home Office / Study / Dressing / Store ─────────────────────────────
    else if (room.type === RoomType.Study || room.type === RoomType.Dressing || room.type === RoomType.Storage) {
      if (room.type === RoomType.Study) {
        const sSide = rankedSides[0] ?? 'north';
        snapToWall(sSide, 'study_desk', 0.5);
        snapToWall(OPPOSITE_SIDE[sSide], 'armchair', 0.5, 80);
      } else {
        const fitted = rankedSides.some((ws) => {
          const catalog = INTERIOR_CATALOG.find((c) => c.kind === 'wardrobe');
          if (!catalog) return false;
          const rot = WALL_SIDE_ROTATION[ws];
          const span = ws === 'north' || ws === 'south' ? usable.maxX - usable.minX : usable.maxY - usable.minY;
          const halfDepth = Math.min(catalog.defaultDepthMm, 520) / 2;
          const cx = ws === 'west' ? usable.minX + halfDepth : ws === 'east' ? usable.maxX - halfDepth : centerX;
          const cy = ws === 'north' ? usable.minY + halfDepth : ws === 'south' ? usable.maxY - halfDepth : centerY;
          return span >= 740 && Boolean(placeItem('wardrobe', cx, cy, rot));
        });
        if (!fitted) {
          for (const ws of rankedSides) {
            if (snapToWall(ws, 'side_table', 0.5)) break;
          }
        }
      }
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Corridor / Foyer / Lobby ─────────────────────────────────────────────
    else if (room.type === RoomType.Corridor || room.type === RoomType.Foyer) {
      if (roomW >= roomD && roomW >= 3000) {
        const count = Math.max(2, Math.floor(roomW / 2400));
        for (let i = 1; i <= count; i++) {
          const x = usable.minX + (roomW / (count + 1)) * i;
          placeItem('ceiling_light_recessed', x, centerY, 0, floorHeightMm - 40);
        }
      } else if (roomD >= 3000) {
        const count = Math.max(2, Math.floor(roomD / 2400));
        for (let i = 1; i <= count; i++) {
          const y = usable.minY + (roomD / (count + 1)) * i;
          placeItem('ceiling_light_recessed', centerX, y, 0, floorHeightMm - 40);
        }
      } else {
        placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
      }
    }
  }

  // For measured flats the planning engine already fitted a set to the
  // actual walls and door approaches. Keep the ceiling pass, but don't
  // furnish the floor again from a rectangular approximation of the room.
  const fitted = new Set(floorRooms.filter(r => r.tags?.includes('apartment:compact-access') &&
    floor.furniture?.some(item => item.roomId === r.id && (item.locked || item.id.startsWith(r.id+'__fit_'))))
    .map(r => r.id));
  if (!fitted.size) return synthesized;
  return [
    ...synthesized.filter(item => item.mountType === 'ceiling' || !fitted.has(item.roomId)),
    ...(floor.furniture ?? []).filter(item => fitted.has(item.roomId) && item.mountType !== 'ceiling'),
  ];
}

/**
 * Master synthesis pass for basic house interiors across all floors of a building.
 */
export function synthesizeBasicInteriors(building: Building): Building {
  if (!building || !building.floors || building.floors.length === 0) {
    return building;
  }

  // Older drafts may have locked furnishings only on the building index.
  // Include those in synthesis and preserve free-standing site items separately.
  const retained = new Set((building.furniture ?? []).filter(i => i.locked || i.siteZoneId));
  const updatedFloors = building.floors.map((source) => {
    const items = [...(source.furniture ?? [])];
    for (const item of retained) {
      if (item.siteZoneId || (item.floorId ? item.floorId !== source.id :
          !source.rooms.some(r => r.id === item.roomId))) continue;
      retained.delete(item);
      const index = items.findIndex(i => i.id === item.id);
      if (index < 0) items.push(item);
      else if (!items[index]?.locked) items[index] = item;
    }
    const floor = { ...source, furniture: items };
    const userLockedItems = items.filter((item) => item.locked === true);
    const synthesizedFurniture = synthesizeFloorInteriors(floor);
    const combined = [...synthesizedFurniture];
    for (const locked of userLockedItems) {
      const index = combined.findIndex(c => c.id === locked.id);
      if (index < 0) combined.push(locked);
      else combined[index] = locked;
    }
    return {
      ...floor,
      furniture: combined,
    };
  });

  return {
    ...building,
    floors: updatedFloors,
    // Projection merges both collections by ID. Leaving the pre-synthesis
    // index here adds a second, differently placed furniture set in 3D.
    furniture: [...updatedFloors.flatMap(f => f.furniture), ...retained],
  };
}
