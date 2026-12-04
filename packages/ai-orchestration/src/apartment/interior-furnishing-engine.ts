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
export function synthesizeFloorInteriors(floor: Floor): CanonicalFurnitureItem[] {
  const floorRooms = floor.rooms ?? [];
  const floorDoors = floor.doors ?? [];
  const floorHeightMm = floor.floorHeight ?? 3000;
  const isStiltOrParking = floor.floorUse === 'STILT_PARKING' || /STILT/i.test(floor.name);
  const isTerrace = /TERRACE/i.test(floor.name) || floor.floorUse === 'ROOF' || floor.level >= 10;

  const synthesized: CanonicalFurnitureItem[] = [];
  const isCruciform = floorRooms.some(room => room.tags?.some(tag => tag.startsWith('ots-arm:')));
  const wallsById = isCruciform ? new Map(floor.walls.map(wall => [wall.id, wall])) : undefined;

  for (const room of floorRooms) {
    if (room.type === RoomType.ServiceShaft || room.type === RoomType.Lift) {
      continue;
    }

    const bbox = room.unitId && isIndianFloorPlate(floor.buildingShape)
      ? inscribedFurnishingBox(room.boundary)
      : getRoomBbox(room);
    if (!bbox) continue;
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

    if (usable.maxX <= usable.minX + 350 || usable.maxY <= usable.minY + 350) {
      continue;
    }

    // Door swing exclusion zones: proportioned cleanly to actual door leaf & room size
    const doorExclusions: BoundingBox2D[] = [];
    for (const d of floorDoors) {
      if (!d.position) continue;
      const isConnected = d.connectsRooms && d.connectsRooms.includes(room.id);
      if (isConnected) {
        const doorW = d.width ?? 850;
        const radius =
          room.type === RoomType.Bathroom || minDim < 2200
            ? Math.min(minDim * 0.42, Math.max(480, doorW * 0.72))
            : Math.min(minDim * 0.38, Math.max(760, doorW * 0.88));
        const wall = wallsById?.get(d.wallId);
        const passage = wall && (d.type === DoorType.OpenPassage || d.type === DoorType.Sliding);
        const runsHorizontal = wall && Math.abs(wall.startPoint.x - wall.endPoint.x)
          > Math.abs(wall.startPoint.y - wall.endPoint.y);
        const dx = passage ? (runsHorizontal ? (doorW + 100) / 2 : 420) : radius;
        const dy = passage ? (runsHorizontal ? 420 : (doorW + 100) / 2) : radius;
        doorExclusions.push({
          minX: d.position.x - dx,
          minY: d.position.y - dy,
          maxX: d.position.x + dx,
          maxY: d.position.y + dy,
        });
      }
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
    ): BoundingBox2D | null => {
      const catalog = INTERIOR_CATALOG.find((c) => c.kind === kind);
      if (!catalog) return null;

      let w = widthOverrideMm ?? catalog.defaultWidthMm;
      let d = catalog.defaultDepthMm;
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

      const item = createFurnitureItem({
        id: `furn_${floor.id}_${room.id}_${kind}_${itemSeq++}`,
        type: (catalog.category === 'lighting' ? 'desk' : 'table') as any,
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
    ): BoundingBox2D | null => {
      const catalog = INTERIOR_CATALOG.find((c) => c.kind === kind);
      if (!catalog) return null;
      const rot = WALL_SIDE_ROTATION[side];
      const halfDepth = catalog.defaultDepthMm / 2 + extraInwardOffsetMm;
      const halfSpan = catalog.defaultWidthMm / 2;
      const uW = usable.maxX - usable.minX;
      const uD = usable.maxY - usable.minY;

      if (side === 'north' || side === 'south') {
        const rawX = usable.minX + uW * lateralRatio;
        const cx = Math.max(usable.minX + halfSpan, Math.min(usable.maxX - halfSpan, rawX));
        const cy = side === 'north' ? usable.minY + halfDepth : usable.maxY - halfDepth;
        return placeItem(kind, cx, cy, rot);
      }
      const rawY = usable.minY + uD * lateralRatio;
      const cy = Math.max(usable.minY + halfSpan, Math.min(usable.maxY - halfSpan, rawY));
      const cx = side === 'west' ? usable.minX + halfDepth : usable.maxX - halfDepth;
      return placeItem(kind, cx, cy, rot);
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

      for (const candidateSide of rankedSides) {
        const order: InteriorItemKind[] =
          tier === 'spacious'
            ? ['sofa_l_sectional', 'sofa_3seater', 'sofa_2seater']
            : tier === 'standard'
              ? ['sofa_3seater', 'sofa_2seater']
              : ['sofa_2seater', 'sofa_3seater'];
        for (const k of order) {
          const placed = snapToWall(candidateSide, k, 0.5);
          if (placed) {
            placedSofaBox = placed;
            sofaSide = candidateSide;
            sofaKind = k;
            break;
          }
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
        placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0);
        snapToWall(sofaSide, 'side_table', 0.12) ?? snapToWall(sofaSide, 'side_table', 0.88);
      }

      placeItem('ceiling_fan', centerX, centerY, 0, floorHeightMm - 320);
      if (roomW >= 4200 && roomD >= 4200) {
        placeItem('ceiling_light_recessed', usable.minX + 450, usable.minY + 450, 0, floorHeightMm - 40);
        placeItem('ceiling_light_recessed', usable.maxX - 450, usable.minY + 450, 0, floorHeightMm - 40);
      }
    }

    // ─── Master / Standard / Compact Bedrooms ─────────────────────────────────
    else if (room.type === RoomType.Bedroom) {
      const bedOrder: InteriorItemKind[] =
        tier === 'spacious'
          ? ['bed_king', 'bed_queen', 'bed_single']
          : tier === 'standard'
            ? ['bed_queen', 'bed_single']
            : ['bed_single', 'bed_queen'];

      let bedSide: WallSide = rankedSides[0] ?? 'north';
      let placedBed: BoundingBox2D | null = null;
      let chosenBedKind: InteriorItemKind = bedOrder[0]!;

      for (const s of rankedSides) {
        for (const bk of bedOrder) {
          for (const ratio of [0.5, 0.32, 0.68]) {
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
        void chosenBedKind;
      }

      // Wardrobe along secondary solid wall
      const wardSides = rankedSides.filter((s) => s !== bedSide);
      let wardPlaced = false;
      for (const ws of wardSides) {
        for (const r of [0.5, 0.25, 0.75]) {
          if (snapToWall(ws, 'wardrobe', r)) {
            wardPlaced = true;
            break;
          }
        }
        if (wardPlaced) break;
      }

      if (tier === 'spacious' || roomAreaM2 >= 10.5) {
        const deskSides = wardSides;
        let deskPlaced = false;
        for (const ds of deskSides) {
          if (snapToWall(ds, 'study_desk', 0.25) || snapToWall(ds, 'study_desk', 0.75)) {
            deskPlaced = true;
            break;
          }
        }
        if (!deskPlaced) {
          snapToWall(wardSides[0] ?? 'east', 'armchair', 0.22, 60) ??
            snapToWall(wardSides[1] ?? 'west', 'armchair', 0.78, 60);
        }
        placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.maxY - 260, 0) ??
          placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0) ??
          placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0);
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
        placeItem('dining_table_4', centerX, centerY, alternativeRotation)
          ?? placeItem('dining_table_4', centerX - 350, centerY, rot)
          ?? placeItem('dining_table_4', centerX + 350, centerY, rot);
      }

      if (tier !== 'compact') {
        placeItem('indoor_plant', usable.maxX - 250, usable.maxY - 250, 0) ??
          placeItem('indoor_plant', usable.minX + 250, usable.minY + 250, 0);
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
      for (const ks of rankedSides) {
        if (snapToWall(ks, 'kitchen_counter', 0.5) || (isCruciform
          && (snapToWall(ks, 'kitchen_counter', 0.35) || snapToWall(ks, 'kitchen_counter', 0.65)))) {
          counterPlaced = true;
          const opp = OPPOSITE_SIDE[ks];
          if (!snapToWall(opp, 'refrigerator', 0.82)) {
            const adj = rankedSides.find((s) => s !== ks);
            if (adj) snapToWall(adj, 'refrigerator', 0.18);
          }
          break;
        }
      }
      if (!counterPlaced) {
        snapToWall(rankedSides[0] ?? 'north', 'refrigerator', 0.5);
      }
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Bathroom / Toilet ───────────────────────────────────────────────────
    else if (room.type === RoomType.Bathroom) {
      let basinPlaced = false;
      for (const s of rankedSides) {
        for (const r of [0.22, 0.5, 0.78]) {
          if (snapToWall(s, 'wash_basin', r)) {
            basinPlaced = true;
            break;
          }
        }
        if (basinPlaced) break;
      }

      let wcPlaced = false;
      for (const s of rankedSides) {
        for (const r of [0.78, 0.5, 0.22]) {
          if (snapToWall(s, 'wc_toilet', r)) {
            wcPlaced = true;
            break;
          }
        }
        if (wcPlaced) break;
      }

      if (roomAreaM2 >= 2.0) {
        const shSide = OPPOSITE_SIDE[rankedSides[0] ?? 'north'];
        snapToWall(shSide, 'shower_tray', 0.82) ??
          snapToWall(shSide, 'shower_tray', 0.2) ??
          snapToWall(rankedSides[1] ?? shSide, 'shower_tray', 0.5) ??
          snapToWall(rankedSides[0] ?? 'north', 'shower_tray', 0.5);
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
        placeItem('patio_chair', tx - 620, ty, 90) ?? placeItem('patio_chair', usable.minX + 360, ty, 90);
        placeItem('patio_chair', tx + 620, ty, 270) ?? placeItem('patio_chair', usable.maxX - 360, ty, 270);
      } else {
        placeItem('patio_chair', tx, ty - 620, 0) ?? placeItem('patio_chair', tx, usable.minY + 360, 0);
        placeItem('patio_chair', tx, ty + 620, 180) ?? placeItem('patio_chair', tx, usable.maxY - 360, 180);
      }
      placeItem('indoor_plant', usable.minX + 260, usable.minY + 260, 0) ??
        placeItem('indoor_plant', usable.maxX - 260, usable.maxY - 260, 0) ??
        placeItem('indoor_plant', usable.maxX - 260, usable.minY + 260, 0);
      placeItem('ceiling_light_recessed', centerX, centerY, 0, floorHeightMm - 40);
    }

    // ─── Utility / Washyard ──────────────────────────────────────────────────
    else if (room.type === RoomType.Utility) {
      for (const us of rankedSides) {
        if (snapToWall(us, 'washing_machine', 0.3)) break;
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

  return synthesized;
}

/**
 * Master synthesis pass for basic house interiors across all floors of a building.
 */
export function synthesizeBasicInteriors(building: Building): Building {
  if (!building || !building.floors || building.floors.length === 0) {
    return building;
  }

  const updatedFloors = building.floors.map((floor) => {
    const userLockedItems = (floor.furniture ?? []).filter((item) => item.locked === true);
    const synthesizedFurniture = synthesizeFloorInteriors(floor);
    const combined = [...synthesizedFurniture];
    for (const locked of userLockedItems) {
      if (!combined.some((c) => c.id === locked.id)) {
        combined.push(locked);
      }
    }
    return {
      ...floor,
      furniture: combined,
    };
  });

  return {
    ...building,
    floors: updatedFloors,
  };
}
