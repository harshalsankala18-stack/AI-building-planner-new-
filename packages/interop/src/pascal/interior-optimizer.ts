import type {
  Building,
  CanonicalFurnitureItem,
  Floor,
  InteriorCategory,
  PlancraftFurnitureElementType,
  Room,
} from '@ai-floor-planner/core';

export interface InteriorErgonomicsMetrics {
  readonly score: number;
  readonly minWalkwayClearanceMm: number;
  readonly doorClashes: number;
  readonly windowClashes: number;
  readonly furnitureOverlapCount: number;
  readonly occupancyPctAvg: number;
  readonly zonedRoomsCount: number;
}

export interface InteriorOptimizationOptions {
  readonly floorId?: string;
  readonly roomId?: string;
  readonly harmonizeMaterials?: boolean;
}

export interface InteriorOptimizationResult {
  readonly building: Building;
  readonly metricsBefore: InteriorErgonomicsMetrics;
  readonly metricsAfter: InteriorErgonomicsMetrics;
  readonly itemsAligned: number;
  readonly roomsOptimized: number;
  readonly summary: string;
}

interface Box2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type WallSide = 'N' | 'S' | 'E' | 'W';

interface MutableItem {
  id: string;
  type: PlancraftFurnitureElementType;
  roomId: string;
  floorId: string;
  category: InteriorCategory;
  kind: string;
  label: string;
  mountType: 'floor' | 'wall' | 'ceiling';
  positionMm: { x: number; y: number; z: number };
  dimensionsMm: { width: number; depth: number; height: number };
  xMm: number;
  yMm: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  elevationMm: number;
  rotationDeg: number;
  layer: 'A-FURN';
  styleId?: string;
  furnitureFinish?: string;
  color?: string;
  scaleFactor?: number;
}

type MutableRoom = {
  -readonly [P in keyof Room]: Room[P];
};

type MutableFloor = {
  -readonly [P in keyof Floor]: Floor[P];
} & {
  rooms: MutableRoom[];
  furniture?: CanonicalFurnitureItem[];
};

type MutableBuilding = {
  -readonly [P in keyof Building]: Building[P];
} & {
  floors: MutableFloor[];
};

function roomBox(room: Room): Box2D {
  if (room.boundary?.points && room.boundary.points.length >= 3) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const pt of room.boundary.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    if (Number.isFinite(minX) && maxX > minX && maxY > minY) {
      return { minX, minY, maxX, maxY };
    }
  }
  return {
    minX: Number(room.x ?? 0),
    minY: Number(room.y ?? 0),
    maxX: Number(room.x ?? 0) + Math.max(400, Number(room.width ?? 2000)),
    maxY: Number(room.y ?? 0) + Math.max(400, Number(room.height ?? 2000)),
  };
}

function itemBox(item: Pick<CanonicalFurnitureItem, 'dimensionsMm' | 'widthMm' | 'depthMm' | 'positionMm' | 'xMm' | 'yMm' | 'rotationDeg' | 'scaleFactor'>): Box2D {
  const sf = Number(item.scaleFactor ?? 1) || 1;
  const rawW = Math.max(150, Number(item.dimensionsMm?.width ?? item.widthMm ?? 600) * sf);
  const rawD = Math.max(150, Number(item.dimensionsMm?.depth ?? item.depthMm ?? 600) * sf);
  const rad = ((Number(item.rotationDeg ?? 0) % 360) * Math.PI) / 180;
  const w = Math.abs(Math.cos(rad)) * rawW + Math.abs(Math.sin(rad)) * rawD;
  const d = Math.abs(Math.sin(rad)) * rawW + Math.abs(Math.cos(rad)) * rawD;
  const baseX = Number(item.positionMm?.x ?? item.xMm ?? 0);
  const baseY = Number(item.positionMm?.y ?? item.yMm ?? 0);
  const cx = baseX + (Math.max(150, Number(item.dimensionsMm?.width ?? item.widthMm ?? 600)) * sf) / 2;
  const cy = baseY + (Math.max(150, Number(item.dimensionsMm?.depth ?? item.depthMm ?? 600)) * sf) / 2;
  return {
    minX: cx - w / 2,
    minY: cy - d / 2,
    maxX: cx + w / 2,
    maxY: cy + d / 2,
  };
}

function boxesOverlapArea(a: Box2D, b: Box2D, toleranceMm = 40): number {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  if (ox <= toleranceMm || oy <= toleranceMm) return 0;
  return ox * oy;
}

function isRugOrCeiling(item: Pick<CanonicalFurnitureItem, 'kind' | 'styleId' | 'label' | 'mountType'>): boolean {
  const kind = String(item.kind || item.styleId || item.label || '').toLowerCase();
  return (
    item.mountType === 'ceiling' ||
    kind.includes('rug') ||
    kind.includes('fan') ||
    kind.includes('light') ||
    kind.includes('pendant')
  );
}

function getDoorZonesForFloor(floor: Floor): Map<string, Box2D[]> {
  const map = new Map<string, Box2D[]>();
  const roomMap = new Map(floor.rooms.map((r) => [r.id, r]));
  const wallMap = new Map(floor.walls.map((w) => [w.id, w]));

  for (const d of floor.doors ?? []) {
    if (String(d.type) === 'open_passage' || String(d.category || '').includes('open_kitchen')) {
      continue;
    }
    const wall = d.wallId ? wallMap.get(d.wallId) : undefined;
    const cx = Number(d.position?.x ?? (wall ? (wall.startPoint.x + wall.endPoint.x) / 2 : 0));
    const cy = Number(d.position?.y ?? (wall ? (wall.startPoint.y + wall.endPoint.y) / 2 : 0));
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    const rad = Math.max(650, Number(d.width ?? d.widthMm ?? 900) * 0.85);
    const doorRect: Box2D = {
      minX: cx - rad,
      minY: cy - rad,
      maxX: cx + rad,
      maxY: cy + rad,
    };

    const connected = (d.connectsRooms ?? []).filter((rid) => Boolean(rid && roomMap.has(rid)));
    const targets =
      connected.length > 0
        ? connected
        : floor.rooms.filter((r) => boxesOverlapArea(roomBox(r), doorRect, 10) > 0).map((r) => r.id);

    for (const rid of targets) {
      if (!roomMap.has(rid)) continue;
      const list = map.get(rid) ?? [];
      list.push(doorRect);
      map.set(rid, list);
    }
  }
  return map;
}

function getWindowZonesForFloor(floor: Floor): Map<string, Box2D[]> {
  const map = new Map<string, Box2D[]>();
  const wallMap = new Map(floor.walls.map((w) => [w.id, w]));
  for (const win of floor.windows ?? []) {
    const wall = win.wallId ? wallMap.get(win.wallId) : undefined;
    const cx = Number(win.position?.x ?? (wall ? (wall.startPoint.x + wall.endPoint.x) / 2 : 0));
    const cy = Number(win.position?.y ?? (wall ? (wall.startPoint.y + wall.endPoint.y) / 2 : 0));
    const dx = wall ? Math.abs(wall.endPoint.x - wall.startPoint.x) : 1000;
    const dy = wall ? Math.abs(wall.endPoint.y - wall.startPoint.y) : 0;
    const halfSpan = Math.max(350, Number(win.width ?? win.widthMm ?? 1200) / 2);
    const sillBand: Box2D = {
      minX: cx - (dx >= dy ? halfSpan : 280),
      minY: cy - (dy > dx ? halfSpan : 280),
      maxX: cx + (dx >= dy ? halfSpan : 280),
      maxY: cy + (dy > dx ? halfSpan : 280),
    };
    for (const rm of floor.rooms) {
      if (boxesOverlapArea(roomBox(rm), sillBand, 10) > 0) {
        const list = map.get(rm.id) ?? [];
        list.push(sillBand);
        map.set(rm.id, list);
      }
    }
  }
  return map;
}

function normalizeZoneRole(room: Room): 'living' | 'dining' | 'kitchen' | 'master_bed' | 'bedroom' | 'bathroom' | 'other' {
  const s = `${room.type || ''} ${room.name || ''}`.toLowerCase();
  if (
    s.includes('ots') ||
    s.includes('duct') ||
    s.includes('shaft') ||
    s.includes('stair') ||
    s.includes('lift') ||
    s.includes('lobby') ||
    s.includes('corridor') ||
    s.includes('passage') ||
    s.includes('stilt') ||
    s.includes('parking') ||
    s.includes('balcony')
  ) {
    return 'other';
  }
  if (s.includes('kitchen') || s.includes('pantry')) return 'kitchen';
  if (s.includes('dining')) return 'dining';
  if (s.includes('living') || s.includes('drawing') || s.includes('lounge') || s.includes('family')) return 'living';
  if (s.includes('master') && s.includes('bed')) return 'master_bed';
  if (s.includes('bed') || s.includes('study')) return 'bedroom';
  if (s.includes('bath') || s.includes('toilet') || s.includes('wc') || s.includes('utility') || s.includes('wash')) return 'bathroom';
  return 'other';
}

export function evaluateInteriorErgonomics(floor: Floor, roomId?: string): InteriorErgonomicsMetrics {
  const targetRooms = (floor.rooms ?? []).filter((r) => (!roomId || r.id === roomId) && normalizeZoneRole(r) !== 'other');
  const doorZones = getDoorZonesForFloor(floor);
  const windowZones = getWindowZonesForFloor(floor);
  const items = floor.furniture ?? [];

  let doorClashes = 0;
  let windowClashes = 0;
  let furnitureOverlapCount = 0;
  let occSum = 0;
  let occCount = 0;
  let minWalkway = 1200;
  let zonedRoomsCount = 0;

  const zoneFloors = new Map<string, string>();
  for (const room of targetRooms) {
    const role = normalizeZoneRole(room);
    if (room.floorMaterial) {
      zonedRoomsCount++;
      zoneFloors.set(role, room.floorMaterial);
    }

    const rb = roomBox(room);
    const roomArea = Math.max(1, (rb.maxX - rb.minX) * (rb.maxY - rb.minY));
    const rItems = items.filter((it) => it.roomId === room.id && !isRugOrCeiling(it));
    const rDoors = doorZones.get(room.id) ?? [];
    const rWins = windowZones.get(room.id) ?? [];

    let occArea = 0;
    for (let i = 0; i < rItems.length; i++) {
      const it = rItems[i]!;
      const ib = itemBox(it);
      occArea += Math.max(0, (ib.maxX - ib.minX) * (ib.maxY - ib.minY));

      for (const dz of rDoors) {
        if (boxesOverlapArea(ib, dz, 80) > 0) {
          doorClashes++;
          minWalkway = Math.min(minWalkway, 450);
        }
      }

      const hMm = Number(it.dimensionsMm?.height ?? it.heightMm ?? 800);
      if (hMm >= 1200) {
        for (const wz of rWins) {
          if (boxesOverlapArea(ib, wz, 80) > 0) windowClashes++;
        }
      }

      for (let j = i + 1; j < rItems.length; j++) {
        const jb = itemBox(rItems[j]!);
        if (boxesOverlapArea(ib, jb, 80) > 0) {
          furnitureOverlapCount++;
          minWalkway = Math.min(minWalkway, 500);
        } else {
          const gapX = Math.max(0, Math.max(ib.minX - jb.maxX, jb.minX - ib.maxX));
          const gapY = Math.max(0, Math.max(ib.minY - jb.maxY, jb.minY - ib.maxY));
          const gap = Math.max(gapX, gapY);
          if (gap > 0 && gap < minWalkway) {
            minWalkway = Math.min(minWalkway, Math.max(400, gap));
          }
        }
      }
    }

    const occPct = (occArea / roomArea) * 100;
    occSum += occPct;
    occCount++;
  }

  const avgOcc = occCount > 0 ? Math.round(occSum / occCount) : 35;
  const distinctFloors = new Set(zoneFloors.values()).size;
  let score = 100;
  score -= doorClashes * 14;
  score -= furnitureOverlapCount * 10;
  score -= windowClashes * 6;
  if (avgOcc > 54) score -= 10;
  else if (avgOcc < 14 && targetRooms.length > 0) score -= 10;
  if (minWalkway < 750) score -= 10;
  if (zonedRoomsCount < Math.min(3, targetRooms.length) || distinctFloors < Math.min(2, targetRooms.length)) {
    score -= 8;
  }

  return {
    score: Math.max(20, Math.min(100, Math.round(score))),
    minWalkwayClearanceMm: Math.round(minWalkway),
    doorClashes,
    windowClashes,
    furnitureOverlapCount,
    occupancyPctAvg: avgOcc,
    zonedRoomsCount,
  };
}

function makeItem(params: {
  id: string;
  roomId: string;
  floorId: string;
  kind: string;
  label: string;
  styleId: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  rotationDeg?: number;
  furnitureFinish?: string;
  color?: string;
  category?: InteriorCategory;
  type: PlancraftFurnitureElementType;
  mountType?: 'floor' | 'wall' | 'ceiling';
  elevationMm?: number;
}): MutableItem {
  const x = Math.round(params.xMm);
  const y = Math.round(params.yMm);
  const z = Math.round(params.elevationMm ?? 0);
  const w = Math.round(params.widthMm);
  const d = Math.round(params.depthMm);
  const h = Math.round(params.heightMm);
  return {
    id: params.id,
    type: params.type,
    roomId: params.roomId,
    floorId: params.floorId,
    category: params.category ?? 'furniture',
    kind: params.kind,
    label: params.label,
    mountType: params.mountType ?? 'floor',
    positionMm: { x, y, z },
    dimensionsMm: { width: w, depth: d, height: h },
    xMm: x,
    yMm: y,
    widthMm: w,
    depthMm: d,
    heightMm: h,
    elevationMm: z,
    rotationDeg: params.rotationDeg ?? 0,
    layer: 'A-FURN',
    styleId: params.styleId,
    furnitureFinish: params.furnitureFinish ?? 'warm_linen',
    ...(params.color ? { color: params.color } : {}),
    scaleFactor: 1,
  };
}

function pickSolidWalls(rb: Box2D, doors: Box2D[], wins: Box2D[]): WallSide[] {
  const edgeScore = (side: WallSide): number => {
    const band: Box2D =
      side === 'N'
        ? { minX: rb.minX, minY: rb.minY - 120, maxX: rb.maxX, maxY: rb.minY + 420 }
        : side === 'S'
          ? { minX: rb.minX, minY: rb.maxY - 420, maxX: rb.maxX, maxY: rb.maxY + 120 }
          : side === 'W'
            ? { minX: rb.minX - 120, minY: rb.minY, maxX: rb.minX + 420, maxY: rb.maxY }
            : { minX: rb.maxX - 420, minY: rb.minY, maxX: rb.maxX + 120, maxY: rb.maxY };
    let penalty = 0;
    for (const d of doors) {
      if (boxesOverlapArea(band, d, 20) > 0) penalty += 100;
    }
    for (const w of wins) {
      if (boxesOverlapArea(band, w, 20) > 0) penalty += 25;
    }
    const len = side === 'N' || side === 'S' ? rb.maxX - rb.minX : rb.maxY - rb.minY;
    return len / 1000 - penalty;
  };
  return (['S', 'N', 'E', 'W'] as WallSide[]).sort((a, b) => edgeScore(b) - edgeScore(a));
}

function clampAndSeparateRoomItems(
  room: Room,
  placed: MutableItem[],
  doorZones: Box2D[],
  windowZones: Box2D[],
): MutableItem[] {
  const rb = roomBox(room);
  const pad = 120;
  const inner: Box2D = {
    minX: rb.minX + pad,
    minY: rb.minY + pad,
    maxX: rb.maxX - pad,
    maxY: rb.maxY - pad,
  };
  const cxRoom = (rb.minX + rb.maxX) / 2;
  const cyRoom = (rb.minY + rb.maxY) / 2;

  const clampItem = (it: MutableItem) => {
    const w = Math.max(200, Math.min(it.dimensionsMm.width, Math.max(250, inner.maxX - inner.minX)));
    const d = Math.max(200, Math.min(it.dimensionsMm.depth, Math.max(250, inner.maxY - inner.minY)));
    it.dimensionsMm.width = Math.round(w);
    it.dimensionsMm.depth = Math.round(d);
    it.widthMm = Math.round(w);
    it.depthMm = Math.round(d);
    const maxX = Math.max(inner.minX, inner.maxX - w);
    const maxY = Math.max(inner.minY, inner.maxY - d);
    it.xMm = Math.round(Math.max(inner.minX, Math.min(maxX, it.xMm)));
    it.yMm = Math.round(Math.max(inner.minY, Math.min(maxY, it.yMm)));
    it.positionMm.x = it.xMm;
    it.positionMm.y = it.yMm;
  };

  for (const it of placed) clampItem(it);

  const floorItems = placed.filter((it) => !isRugOrCeiling(it));
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (const it of floorItems) {
      const ib = itemBox(it);
      for (const dz of doorZones) {
        if (boxesOverlapArea(ib, dz, 70) > 0) {
          const dcx = (dz.minX + dz.maxX) / 2;
          const dcy = (dz.minY + dz.maxY) / 2;
          const icx = (ib.minX + ib.maxX) / 2;
          const icy = (ib.minY + ib.maxY) / 2;
          const vx = icx - dcx || cxRoom - dcx || 1;
          const vy = icy - dcy || cyRoom - dcy || 1;
          if (Math.abs(vx) >= Math.abs(vy)) {
            it.xMm += vx >= 0 ? 320 : -320;
          } else {
            it.yMm += vy >= 0 ? 320 : -320;
          }
          clampItem(it);
          moved = true;
        }
      }
      if (it.dimensionsMm.height >= 1200) {
        for (const wz of windowZones) {
          if (boxesOverlapArea(itemBox(it), wz, 70) > 0) {
            it.xMm += cxRoom >= (wz.minX + wz.maxX) / 2 ? 220 : -220;
            it.yMm += cyRoom >= (wz.minY + wz.maxY) / 2 ? 220 : -220;
            clampItem(it);
            moved = true;
          }
        }
      }
    }

    for (let i = 0; i < floorItems.length; i++) {
      for (let j = i + 1; j < floorItems.length; j++) {
        const a = floorItems[i]!;
        const b = floorItems[j]!;
        const ab = itemBox(a);
        const bb = itemBox(b);
        if (boxesOverlapArea(ab, bb, 70) > 0) {
          const acx = (ab.minX + ab.maxX) / 2;
          const acy = (ab.minY + ab.maxY) / 2;
          const bcx = (bb.minX + bb.maxX) / 2;
          const bcy = (bb.minY + bb.maxY) / 2;
          const dx = bcx - acx;
          const dy = bcy - acy;
          if (Math.abs(dx) >= Math.abs(dy)) {
            const shift = dx >= 0 ? 220 : -220;
            a.xMm -= shift / 2;
            b.xMm += shift / 2;
          } else {
            const shift = dy >= 0 ? 220 : -220;
            a.yMm -= shift / 2;
            b.yMm += shift / 2;
          }
          clampItem(a);
          clampItem(b);
          moved = true;
        }
      }
    }
    if (!moved) break;
  }

  const kept: MutableItem[] = placed.filter((it) => isRugOrCeiling(it));
  for (const it of floorItems) {
    const ib = itemBox(it);
    const hitsDoor = doorZones.some((dz) => boxesOverlapArea(ib, dz, 75) > 0);
    const hitsOther = kept.some((k) => !isRugOrCeiling(k) && boxesOverlapArea(ib, itemBox(k), 75) > 0);
    if (!hitsDoor && !hitsOther) {
      kept.push(it);
    }
  }
  return kept;
}

function findOpenKitchenBoundarySide(floor: Floor, kitchen: Room): WallSide | null {
  const kb = roomBox(kitchen);
  const socialRooms = floor.rooms.filter((r) => {
    const role = normalizeZoneRole(r);
    return role === 'dining' || role === 'living';
  });
  let bestSide: WallSide | null = null;
  let bestSharedSpan = 0;

  for (const sr of socialRooms) {
    const sb = roomBox(sr);
    const overlapX = Math.min(kb.maxX, sb.maxX) - Math.max(kb.minX, sb.minX);
    const overlapY = Math.min(kb.maxY, sb.maxY) - Math.max(kb.minY, sb.minY);
    if (overlapX > 1000) {
      if (Math.abs(kb.minY - sb.maxY) <= 350 && overlapX > bestSharedSpan) {
        bestSharedSpan = overlapX;
        bestSide = 'N';
      } else if (Math.abs(kb.maxY - sb.minY) <= 350 && overlapX > bestSharedSpan) {
        bestSharedSpan = overlapX;
        bestSide = 'S';
      }
    }
    if (overlapY > 1000) {
      if (Math.abs(kb.minX - sb.maxX) <= 350 && overlapY > bestSharedSpan) {
        bestSharedSpan = overlapY;
        bestSide = 'W';
      } else if (Math.abs(kb.maxX - sb.minX) <= 350 && overlapY > bestSharedSpan) {
        bestSharedSpan = overlapY;
        bestSide = 'E';
      }
    }
  }
  return bestSide;
}

function buildOptimizedRoomItems(
  floor: Floor,
  room: Room,
  doorZones: Box2D[],
  windowZones: Box2D[],
): MutableItem[] {
  const rb = roomBox(room);
  const rw = rb.maxX - rb.minX;
  const rd = rb.maxY - rb.minY;
  const cx = (rb.minX + rb.maxX) / 2;
  const cy = (rb.minY + rb.maxY) / 2;
  const role = normalizeZoneRole(room);
  const sides = pickSolidWalls(rb, doorZones, windowZones);
  const primarySide = sides[0] ?? 'S';

  const items: MutableItem[] = [];
  const mkId = (suffix: string) => `opt_${room.id}_${suffix}`;

  if (role === 'living') {
    const useL = rw >= 3800 && rd >= 3600;
    const sofaW = Math.min(useL ? 2400 : 2050, Math.round(rw * 0.62));
    const sofaD = useL ? 1550 : 880;
    const sofaStyle = useL ? 'sofa_l_sectional_modern' : 'sofa_3seater_tuxedo';
    const horiz = primarySide === 'N' || primarySide === 'S';
    const sW = horiz ? sofaW : sofaD;
    const sD = horiz ? sofaD : sofaW;
    const sofaX = primarySide === 'W' ? rb.minX + 160 : primarySide === 'E' ? rb.maxX - sW - 160 : cx - sW / 2;
    const sofaY = primarySide === 'N' ? rb.minY + 160 : primarySide === 'S' ? rb.maxY - sD - 160 : cy - sD / 2;
    const rotDeg = primarySide === 'N' ? 0 : primarySide === 'S' ? 180 : primarySide === 'W' ? 90 : 270;

    items.push(
      makeItem({
        id: mkId('sofa'),
        roomId: room.id,
        floorId: floor.id,
        category: 'furniture',
        type: useL ? 'l_sofa' : 'sofa',
        kind: useL ? 'sofa_l_sectional' : 'sofa_3seater',
        label: useL ? 'L-Sectional Sofa' : '3-Seater Living Sofa',
        styleId: sofaStyle,
        furnitureFinish: 'warm_linen',
        color: '#DDD4C6',
        xMm: sofaX,
        yMm: sofaY,
        widthMm: sW,
        depthMm: sD,
        heightMm: 780,
        rotationDeg: rotDeg,
      }),
    );

    const ctSize = Math.min(900, Math.round(Math.min(rw, rd) * 0.24));
    const ctX = primarySide === 'W' ? sofaX + sW + 320 : primarySide === 'E' ? sofaX - ctSize - 320 : cx - ctSize / 2;
    const ctY = primarySide === 'N' ? sofaY + sD + 320 : primarySide === 'S' ? sofaY - ctSize - 320 : cy - ctSize / 2;
    items.push(
      makeItem({
        id: mkId('coffee'),
        roomId: room.id,
        floorId: floor.id,
        category: 'furniture',
        type: 'coffee_table',
        kind: 'coffee_table',
        label: 'Travertine Coffee Table',
        styleId: 'table_coffee_round_travertine',
        furnitureFinish: 'travertine_stone',
        color: '#D8CEBC',
        xMm: ctX,
        yMm: ctY,
        widthMm: ctSize,
        depthMm: ctSize,
        heightMm: 400,
      }),
    );

    const rugW = Math.min(2400, Math.round(rw * 0.65));
    const rugD = Math.min(1700, Math.round(rd * 0.52));
    items.push(
      makeItem({
        id: mkId('rug'),
        roomId: room.id,
        floorId: floor.id,
        category: 'furniture',
        type: 'table',
        kind: 'area_rug',
        label: 'Woven Area Rug',
        styleId: 'decor_woven_area_rug',
        furnitureFinish: 'warm_linen',
        color: '#E5DDD0',
        xMm: cx - rugW / 2,
        yMm: cy - rugD / 2,
        widthMm: rugW,
        depthMm: rugD,
        heightMm: 28,
      }),
    );
  } else if (role === 'dining') {
    const largeDining = rw >= 3400 && rd >= 3200;
    const tW = largeDining ? Math.min(1750, Math.round(rw - 1700)) : Math.min(1200, Math.round(rw - 1500));
    const tD = largeDining ? Math.min(900, Math.round(rd - 1700)) : Math.min(1200, Math.round(rd - 1500));
    items.push(
      makeItem({
        id: mkId('dining'),
        roomId: room.id,
        floorId: floor.id,
        category: 'furniture',
        type: largeDining ? 'table' : 'round_table',
        kind: largeDining ? 'dining_table_6' : 'dining_table_4',
        label: largeDining ? '6-Seat Oak Dining Table' : 'Marble Pedestal Dining Table',
        styleId: largeDining ? 'table_rect_6seat_oak' : 'table_round_marble_pedestal',
        furnitureFinish: largeDining ? 'natural_oak' : 'carrara_marble',
        color: largeDining ? '#C29B6C' : '#EAE6DF',
        xMm: cx - tW / 2,
        yMm: cy - tD / 2,
        widthMm: Math.max(900, tW),
        depthMm: Math.max(850, tD),
        heightMm: 750,
      }),
    );
  } else if (role === 'kitchen') {
    const openSide = findOpenKitchenBoundarySide(floor, room);
    const counterSide = sides.find((s) => s !== openSide) ?? primarySide;
    const isHoriz = counterSide === 'N' || counterSide === 'S';
    const cW = isHoriz ? Math.min(2200, Math.max(1200, rw - 420)) : 620;
    const cD = isHoriz ? 620 : Math.min(2200, Math.max(1200, rd - 420));
    const cX = counterSide === 'E' ? rb.maxX - cW - 140 : counterSide === 'W' ? rb.minX + 140 : cx - cW / 2;
    const cY = counterSide === 'S' ? rb.maxY - cD - 140 : counterSide === 'N' ? rb.minY + 140 : cy - cD / 2;
    items.push(
      makeItem({
        id: mkId('counter'),
        roomId: room.id,
        floorId: floor.id,
        category: 'appliance',
        type: 'counter',
        kind: 'kitchen_counter',
        label: 'Modular Quartz Kitchen Counter',
        styleId: 'kitchen_l_shape_quartz',
        furnitureFinish: 'carrara_marble',
        color: '#EAE6DF',
        xMm: cX,
        yMm: cY,
        widthMm: cW,
        depthMm: cD,
        heightMm: 900,
      }),
    );

    if (openSide) {
      const pHoriz = openSide === 'N' || openSide === 'S';
      const pW = pHoriz ? Math.min(1850, Math.max(1100, rw - 1100)) : 520;
      const pD = pHoriz ? 520 : Math.min(1850, Math.max(1100, rd - 1100));
      const pX = openSide === 'E' ? rb.maxX - pW - 180 : openSide === 'W' ? rb.minX + 180 : rb.minX + 200;
      const pY = openSide === 'S' ? rb.maxY - pD - 180 : openSide === 'N' ? rb.minY + 180 : rb.minY + 200;
      items.push(
        makeItem({
          id: mkId('peninsula'),
          roomId: room.id,
          floorId: floor.id,
          category: 'appliance',
          type: 'counter',
          kind: 'kitchen_breakfast_peninsula',
          label: 'Open Breakfast Peninsula Counter',
          styleId: 'kitchen_open_bar_peninsula',
          furnitureFinish: 'natural_oak',
          color: '#C29B6C',
          xMm: pX,
          yMm: pY,
          widthMm: pW,
          depthMm: pD,
          heightMm: 950,
        }),
      );
    }
  } else if (role === 'master_bed' || role === 'bedroom') {
    const isMaster = role === 'master_bed' || (rw >= 3400 && rd >= 3400);
    const bedW = isMaster ? 1800 : 1500;
    const bedD = isMaster ? 2000 : 1950;
    const horiz = primarySide === 'N' || primarySide === 'S';
    const bW = horiz ? Math.min(bedW, Math.max(1100, rw - 1500)) : Math.min(bedD, Math.max(1500, rw - 950));
    const bD = horiz ? Math.min(bedD, Math.max(1500, rd - 950)) : Math.min(bedW, Math.max(1100, rd - 1500));
    const bX = primarySide === 'W' ? rb.minX + 150 : primarySide === 'E' ? rb.maxX - bW - 150 : cx - bW / 2;
    const bY = primarySide === 'N' ? rb.minY + 150 : primarySide === 'S' ? rb.maxY - bD - 150 : cy - bD / 2;
    items.push(
      makeItem({
        id: mkId('bed'),
        roomId: room.id,
        floorId: floor.id,
        category: 'furniture',
        type: 'bed',
        kind: isMaster ? 'bed_king' : 'bed_queen',
        label: isMaster ? 'King Tufted Bed' : 'Queen Platform Oak Bed',
        styleId: isMaster ? 'bed_upholstered_tufted_king' : 'bed_platform_low_oak',
        furnitureFinish: isMaster ? 'warm_linen' : 'natural_oak',
        color: isMaster ? '#DDD4C6' : '#C29B6C',
        xMm: bX,
        yMm: bY,
        widthMm: bW,
        depthMm: bD,
        heightMm: 1080,
      }),
    );

    const wardSide = sides.find((s) => s !== primarySide && (s === 'N' || s === 'S') !== horiz) ?? sides[1];
    if (wardSide && Math.min(rw, rd) >= 2800) {
      const wHoriz = wardSide === 'N' || wardSide === 'S';
      const wW = wHoriz ? Math.min(1650, Math.round(rw * 0.45)) : 580;
      const wD = wHoriz ? 580 : Math.min(1650, Math.round(rd * 0.45));
      const wX = wardSide === 'E' ? rb.maxX - wW - 140 : wardSide === 'W' ? rb.minX + 140 : cx - wW / 2;
      const wY = wardSide === 'S' ? rb.maxY - wD - 140 : wardSide === 'N' ? rb.minY + 140 : cy - wD / 2;
      items.push(
        makeItem({
          id: mkId('wardrobe'),
          roomId: room.id,
          floorId: floor.id,
          category: 'furniture',
          type: 'wardrobe',
          kind: 'wardrobe',
          label: 'Sliding Glass Wardrobe',
          styleId: 'wardrobe_sliding_glass',
          furnitureFinish: 'natural_oak',
          color: '#C29B6C',
          xMm: wX,
          yMm: wY,
          widthMm: wW,
          depthMm: wD,
          heightMm: 2150,
        }),
      );
    }
  } else if (role === 'bathroom') {
    const vW = Math.min(1050, Math.max(600, rw - 500));
    const vD = 480;
    const vX = primarySide === 'E' ? rb.maxX - vW - 140 : rb.minX + 140;
    const vY = primarySide === 'S' ? rb.maxY - vD - 140 : rb.minY + 140;
    items.push(
      makeItem({
        id: mkId('vanity'),
        roomId: room.id,
        floorId: floor.id,
        category: 'sanitary',
        type: 'sink',
        kind: 'wash_basin',
        label: 'Floating Marble Vanity',
        styleId: 'bath_floating_double_vanity',
        furnitureFinish: 'carrara_marble',
        color: '#EAE6DF',
        xMm: vX,
        yMm: vY,
        widthMm: vW,
        depthMm: vD,
        heightMm: 820,
      }),
    );
  }

  return clampAndSeparateRoomItems(room, items, doorZones, windowZones);
}

export function optimizeInteriorLayout(
  building: Building,
  options?: InteriorOptimizationOptions,
): InteriorOptimizationResult {
  const cloned = structuredClone(building) as MutableBuilding;
  const targetFloors = cloned.floors.filter((f) => {
    if (options?.floorId) return f.id === options.floorId;
    return !/stilt|parking/i.test(f.name || '');
  });
  const activeFloors = targetFloors.length > 0 ? targetFloors : cloned.floors.slice(0, 1);
  const evalFloor = activeFloors[0] ?? cloned.floors[0]!;

  const metricsBefore = evaluateInteriorErgonomics(evalFloor, options?.roomId);

  let itemsAligned = 0;
  let roomsOptimized = 0;

  for (const floor of activeFloors as MutableFloor[]) {
    const doorZones = getDoorZonesForFloor(floor);
    const windowZones = getWindowZonesForFloor(floor);
    const targetRoomIds = new Set(
      (floor.rooms ?? [])
        .filter((r) => (!options?.roomId || r.id === options.roomId) && normalizeZoneRole(r) !== 'other')
        .map((r) => r.id),
    );

    const preserved = (floor.furniture ?? []).filter(
      (it) => !targetRoomIds.has(it.roomId) || it.mountType === 'ceiling',
    );
    const nextFurniture: CanonicalFurnitureItem[] = [...preserved];

    for (const room of floor.rooms as MutableRoom[]) {
      if (!targetRoomIds.has(room.id)) continue;
      roomsOptimized++;
      const role = normalizeZoneRole(room);

      if (options?.harmonizeMaterials !== false) {
        if (role === 'living') {
          room.floorMaterial = 'warm_travertine';
          room.wallMaterial = 'warm_plaster';
        } else if (role === 'dining') {
          room.floorMaterial = 'italian_marble';
          room.wallMaterial = 'warm_plaster';
        } else if (role === 'kitchen') {
          room.floorMaterial = 'slate_ceramic';
          room.wallMaterial = 'warm_plaster';
        } else if (role === 'master_bed' || role === 'bedroom') {
          room.floorMaterial = 'herringbone_oak';
          room.wallMaterial = 'linen_greige';
        } else if (role === 'bathroom') {
          room.floorMaterial = 'slate_ceramic';
          room.wallMaterial = 'warm_plaster';
        }
      }

      const placed = buildOptimizedRoomItems(
        floor,
        room,
        doorZones.get(room.id) ?? [],
        windowZones.get(room.id) ?? [],
      );
      itemsAligned += placed.length;
      nextFurniture.push(...(placed as CanonicalFurnitureItem[]));
    }

    floor.furniture = nextFurniture;
  }

  if (options?.harmonizeMaterials !== false) {
    (cloned as any).metadata = {
      ...((cloned as any).metadata ?? {}),
      interiorTheme: (cloned as any).metadata?.interiorTheme || 'warm_minimalist',
    };
  }
  cloned.updatedAt = new Date().toISOString();
  const metricsAfter = evaluateInteriorErgonomics(evalFloor, options?.roomId);

  return {
    building: cloned as Building,
    metricsBefore,
    metricsAfter,
    itemsAligned,
    roomsOptimized,
    summary: `Interior Score ${metricsBefore.score} -> ${metricsAfter.score}/100 · Walkway >= ${metricsAfter.minWalkwayClearanceMm}mm · Door Clashes: ${metricsAfter.doorClashes} · Items Aligned: ${itemsAligned}`,
  };
}
