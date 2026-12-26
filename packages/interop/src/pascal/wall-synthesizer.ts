import type { Door, Floor, Point, Room, Wall } from '@ai-floor-planner/core';

const PASSAGE_WALL_ROOM_RE = /\b(passage|corridor|lobby|common_circulation|private\s*suite\s*access)\b/i;
const OPEN_WALL_ROOM_RE = /\b(passage|corridor|foyer|dining|living|lobby|common_circulation|private\s*suite\s*access)\b/i;
const COMMON_WALL_ROOM_RE = /\b(common\s*circulation|corridor|lobby|lift|stair)\b/i;

function isCommonRoomForWalls(room?: Room): boolean {
  if (!room) return false;
  if (room.spaceUse === 'COMMON' || room.spaceUse === 'CORE') return true;
  return !room.unitId && COMMON_WALL_ROOM_RE.test(room.name ?? '') || (!room.unitId && COMMON_WALL_ROOM_RE.test(room.id ?? ''));
}

function isPassageRoomForWalls(room?: Room): boolean {
  if (!room || isCommonRoomForWalls(room)) return false;
  if (room.type === 'corridor') return true;
  return PASSAGE_WALL_ROOM_RE.test(room.name ?? '') || PASSAGE_WALL_ROOM_RE.test(room.id ?? '');
}

function isOpenCircRoomForWalls(room?: Room): boolean {
  if (!room || isCommonRoomForWalls(room)) return false;
  if (room.type === 'corridor' || room.type === 'foyer' || room.type === 'dining' || room.type === 'living') {
    return true;
  }
  return OPEN_WALL_ROOM_RE.test(room.name ?? '') || OPEN_WALL_ROOM_RE.test(room.id ?? '');
}

function isKitchenOpenPair(r1?: Room, r2?: Room): boolean {
  if (!r1 || !r2) return false;
  if (isCommonRoomForWalls(r1) || isCommonRoomForWalls(r2)) return false;
  if (r1.unitId && r2.unitId && r1.unitId !== r2.unitId) return false;
  const t1 = (r1.type ?? '').toLowerCase();
  const t2 = (r2.type ?? '').toLowerCase();
  const isK1 = t1 === 'kitchen' || /\bkitchen\b/i.test(r1.name ?? '');
  const isK2 = t2 === 'kitchen' || /\bkitchen\b/i.test(r2.name ?? '');
  const isLD1 = t1 === 'living' || t1 === 'dining' || /\b(living|dining)\b/i.test(r1.name ?? '');
  const isLD2 = t2 === 'living' || t2 === 'dining' || /\b(living|dining)\b/i.test(r2.name ?? '');
  return (isK1 && isLD2) || (isK2 && isLD1);
}

function isOpenPortalDoor(door: Door, roomMap: Map<string, Room>): boolean {
  if (door.category === 'kitchen_hinged') return false;
  const cat = String(door.category ?? '');
  if (cat === 'main_entry_single' || cat === 'main_entry_double' || cat === 'main_entrance') {
    return false;
  }
  if (
    String(door.type) === 'open_passage' ||
    cat === 'cased_archway' ||
    cat === 'open_kitchen_archway' ||
    cat === 'open_kitchen_counter'
  ) {
    return true;
  }
  const r1 = door.connectsRooms?.[0] ? roomMap.get(door.connectsRooms[0]) : undefined;
  const r2 = door.connectsRooms?.[1] ? roomMap.get(door.connectsRooms[1]) : undefined;
  if (!r1 || !r2) return false;
  if (isCommonRoomForWalls(r1) || isCommonRoomForWalls(r2)) return false;
  if (r1.unitId && r2.unitId && r1.unitId !== r2.unitId) return false;
  if (isKitchenOpenPair(r1, r2)) return true;
  return isOpenCircRoomForWalls(r1) && isOpenCircRoomForWalls(r2);
}

export type SynthesizedWallUse =
  | 'EXTERNAL'
  | 'INTERNAL_PARTITION'
  | 'UNIT_SEPARATION'
  | 'COMMON_CORRIDOR'
  | 'BALCONY'
  | 'PARAPET'
  | 'SHAFT'
  | 'CORE';

export interface SynthesizedWall {
  id: string;
  floorId: string;
  startPoint: Point;
  endPoint: Point;
  thickness: number; // mm
  heightMm: number;  // mm
  wallUse: SynthesizedWallUse;
  roomIds: string[];
  canonicalWallId?: string;
  isSynthesized: boolean;
  wallCurve?: 'straight' | 'arc_chord';
  arcGroupId?: string;
  curveRadiusMm?: number;
}

interface SegmentInput {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  roomId?: string;
  wallId?: string;
  wallUse?: SynthesizedWallUse;
  thickness?: number;
  heightMm?: number;
}

function snap(val: number, grid = 10): number {
  return Math.round(val / grid) * grid;
}

function pointDist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Extracts and synthesizes a complete, non-overlapping deterministic wall network for a floor.
 * Merges existing `floor.walls` with boundary edges of all rooms, deduplicating shared partitions (115mm)
 * and exterior walls (230mm).
 */
export function synthesizeFloorWalls(floor: Floor): SynthesizedWall[] {
  const floorHeightMm = floor.floorHeight ?? 3000;
  const rawSegments: SegmentInput[] = [];

  const roomById = new Map<string, Room>((floor.rooms ?? []).map((r) => [r.id, r]));

  const centeredHosts = new Set([...(floor.doors ?? []), ...(floor.windows ?? [])]
    .filter((opening) => opening.positionReference === 'CENTER')
    .map((opening) => opening.wallId));

  // 1. Incorporate existing walls (excluding OPEN_BOUNDARY walls); preserve arc_chord chains verbatim
  const existingWallMap = new Map<string, Wall>();
  const arcChordWalls: SynthesizedWall[] = [];
  if (Array.isArray(floor.walls)) {
    for (const wall of floor.walls) {
      if (!wall.startPoint || !wall.endPoint) continue;
      if (wall.boundaryRole === 'OPEN_BOUNDARY') continue;
      existingWallMap.set(wall.id, wall);
      const len = pointDist(wall.startPoint.x, wall.startPoint.y, wall.endPoint.x, wall.endPoint.y);
      if (len < 50) continue;

      const resolvedUse: SynthesizedWallUse =
        wall.wallUse ?? (wall.type === 'external' ? 'EXTERNAL' : 'INTERNAL_PARTITION');
      const resolvedThickness = wall.thickness ?? (resolvedUse === 'EXTERNAL' ? 230 : 115);

      if (wall.wallCurve === 'arc_chord') {
        arcChordWalls.push({
          id: wall.id,
          floorId: floor.id,
          startPoint: { x: wall.startPoint.x, y: wall.startPoint.y },
          endPoint: { x: wall.endPoint.x, y: wall.endPoint.y },
          thickness: resolvedThickness,
          heightMm: wall.heightMm ?? floorHeightMm,
          wallUse: resolvedUse,
          roomIds: [...(wall.roomIds ?? [])],
          canonicalWallId: wall.id,
          isSynthesized: false,
          wallCurve: 'arc_chord',
          arcGroupId: wall.arcGroupId,
          curveRadiusMm: wall.curveRadiusMm,
        });
        continue;
      }

      rawSegments.push({
        x1: snap(wall.startPoint.x),
        y1: snap(wall.startPoint.y),
        x2: snap(wall.endPoint.x),
        y2: snap(wall.endPoint.y),
        wallId: wall.id,
        wallUse: resolvedUse,
        thickness: resolvedThickness,
        heightMm: wall.heightMm,
      });
    }
  }

  const matchesArcChordEdge = (p1: Point, p2: Point) =>
    arcChordWalls.some(aw => {
      const dSame = pointDist(p1.x, p1.y, aw.startPoint.x, aw.startPoint.y) <= 120 &&
        pointDist(p2.x, p2.y, aw.endPoint.x, aw.endPoint.y) <= 120;
      const dRev = pointDist(p1.x, p1.y, aw.endPoint.x, aw.endPoint.y) <= 120 &&
        pointDist(p2.x, p2.y, aw.startPoint.x, aw.startPoint.y) <= 120;
      return dSame || dRev;
    });

  // 2. Incorporate room polygon boundaries
  if (Array.isArray(floor.rooms)) {
    for (const room of floor.rooms) {
      let pts: Point[] = [];
      if (room.boundary?.points && room.boundary.points.length >= 3) {
        pts = room.boundary.points;
      } else if (room.width && room.height) {
        pts = [
          { x: room.x, y: room.y },
          { x: room.x + room.width, y: room.y },
          { x: room.x + room.width, y: room.y + room.height },
          { x: room.x, y: room.y + room.height },
        ];
      }

      if (pts.length < 3) continue;

      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i]!;
        const p2 = pts[(i + 1) % pts.length]!;
        const len = pointDist(p1.x, p1.y, p2.x, p2.y);
        if (len < 50) continue;
        if (matchesArcChordEdge(p1, p2)) continue;

        rawSegments.push({
          x1: snap(p1.x),
          y1: snap(p1.y),
          x2: snap(p2.x),
          y2: snap(p2.y),
          roomId: room.id,
        });
      }
    }
  }

  // Group collinear segments
  type LineGroup = {
    orientation: 'H' | 'V' | 'D';
    constantVal: number;
    dirX: number;
    dirY: number;
    segments: SegmentInput[];
  };

  const lineGroups: LineGroup[] = [];

  for (const seg of rawSegments) {
    const dx = seg.x2 - seg.x1;
    const dy = seg.y2 - seg.y1;
    const len = Math.hypot(dx, dy);
    if (len < 10) continue;

    // Check if horizontal
    if (Math.abs(dy) <= 10) {
      const y = snap(seg.y1);
      let grp = lineGroups.find((g) => g.orientation === 'H' && Math.abs(g.constantVal - y) <= 15);
      if (!grp) {
        grp = { orientation: 'H', constantVal: y, dirX: 1, dirY: 0, segments: [] };
        lineGroups.push(grp);
      }
      grp.segments.push(seg);
      continue;
    }

    // Check if vertical
    if (Math.abs(dx) <= 10) {
      const x = snap(seg.x1);
      let grp = lineGroups.find((g) => g.orientation === 'V' && Math.abs(g.constantVal - x) <= 15);
      if (!grp) {
        grp = { orientation: 'V', constantVal: x, dirX: 0, dirY: 1, segments: [] };
        lineGroups.push(grp);
      }
      grp.segments.push(seg);
      continue;
    }

    // Angled / Diagonal
    const normX = dx / len;
    const normY = dy / len;
    // Canonical normal
    const d = snap(seg.x1 * -normY + seg.y1 * normX);
    let grp = lineGroups.find(
      (g) =>
        g.orientation === 'D' &&
        Math.abs(g.dirX * normX + g.dirY * normY) > 0.99 &&
        Math.abs(g.constantVal - d) <= 25
    );
    if (!grp) {
      grp = { orientation: 'D', constantVal: d, dirX: normX, dirY: normY, segments: [] };
      lineGroups.push(grp);
    }
    grp.segments.push(seg);
  }

  const synthesizedWalls: SynthesizedWall[] = [];
  let synIndex = 0;

  for (const group of lineGroups) {
    // Project all segment endpoints onto 1D line coordinate
    type Interval = {
      t1: number;
      t2: number;
      roomId?: string;
      wallId?: string;
      wallUse?: SynthesizedWallUse;
      thickness?: number;
      heightMm?: number;
    };

    const intervals: Interval[] = [];
    const criticalPointsSet = new Set<number>();

    for (const seg of group.segments) {
      let t1 = 0;
      let t2 = 0;
      if (group.orientation === 'H') {
        t1 = seg.x1;
        t2 = seg.x2;
      } else if (group.orientation === 'V') {
        t1 = seg.y1;
        t2 = seg.y2;
      } else {
        t1 = seg.x1 * group.dirX + seg.y1 * group.dirY;
        t2 = seg.x2 * group.dirX + seg.y2 * group.dirY;
      }
      const minT = snap(Math.min(t1, t2));
      const maxT = snap(Math.max(t1, t2));
      if (maxT - minT < 50) continue;

      intervals.push({
        t1: minT,
        t2: maxT,
        roomId: seg.roomId,
        wallId: seg.wallId,
        wallUse: seg.wallUse,
        thickness: seg.thickness,
        heightMm: seg.heightMm,
      });
      criticalPointsSet.add(minT);
      criticalPointsSet.add(maxT);
    }

    const sortedCoords = Array.from(criticalPointsSet).sort((a, b) => a - b);
    if (sortedCoords.length < 2) continue;

    // Build atomic segments between consecutive critical coordinates
    type AtomicSegment = {
      tStart: number;
      tEnd: number;
      roomIds: Set<string>;
      wallId?: string;
      wallUse?: SynthesizedWallUse;
      thickness?: number;
      heightMm?: number;
    };

    const atomicSegments: AtomicSegment[] = [];

    for (let i = 0; i < sortedCoords.length - 1; i++) {
      const c1 = sortedCoords[i]!;
      const c2 = sortedCoords[i + 1]!;
      if (c2 - c1 < 40) continue;

      const mid = (c1 + c2) / 2;
      const covering = intervals.filter((iv) => iv.t1 <= mid && iv.t2 >= mid);
      if (covering.length === 0) continue;

      const roomIds = new Set<string>();
      let wallId: string | undefined;
      let wallUse: SynthesizedWallUse | undefined;
      let thickness: number | undefined;
      let heightMm: number | undefined;

      for (const cov of covering) {
        if (cov.roomId) roomIds.add(cov.roomId);
        if (cov.wallId && !wallId) {
          wallId = cov.wallId;
          wallUse = cov.wallUse;
          thickness = cov.thickness;
          heightMm = cov.heightMm;
        }
      }

      atomicSegments.push({
        tStart: c1,
        tEnd: c2,
        roomIds,
        wallId,
        wallUse,
        thickness,
        heightMm,
      });
    }

    if (atomicSegments.length === 0) continue;

    // Merge adjacent atomic segments that share the same wall or classification
    let currentSpan = { ...atomicSegments[0]! };

    const flushSpan = (span: AtomicSegment) => {
      const spanRoomIds = Array.from(span.roomIds);
      const spanRooms = spanRoomIds.map((rid) => roomById.get(rid)).filter((r): r is Room => Boolean(r));
      // Merge contiguous passage zones cleanly (NO partition wall between Passage <-> Passage, Living <-> Dining, or Open Kitchen <-> Living/Dining)
      if (spanRooms.length >= 2) {
        if (spanRooms.every((r) => isPassageRoomForWalls(r))) {
          return;
        }
        const onlyLivingDiningOrKitchen = spanRooms.every((r) => {
          const t = (r.type ?? '').toLowerCase();
          const n = (r.name ?? '').toLowerCase();
          return t === 'living' || t === 'dining' || t === 'kitchen' || /\b(living|dining|kitchen)\b/i.test(n);
        });
        const sameUnitAll = spanRooms.every((r) => !spanRooms[0]?.unitId || r.unitId === spanRooms[0].unitId);
        // A planned enclosure retains the kitchen's complete social-side
        // partition, including spans adjacent to the actual door host.
        const enclosed = onlyLivingDiningOrKitchen && spanRooms.some(
          (r) => r.type === 'kitchen' && floor.doors.some(
            (d) => d.category === 'kitchen_hinged' && d.connectsRooms.includes(r.id),
          ),
        );
        if (onlyLivingDiningOrKitchen && sameUnitAll && !enclosed) {
          const spanLen = Math.abs(span.tEnd - span.tStart);
          const hasLiving = spanRooms.some((r) => (r.type ?? '').toLowerCase() === 'living');
          const hasKitchen = spanRooms.some((r) => (r.type ?? '').toLowerCase() === 'kitchen');
          const matchingPortal = (floor.doors ?? []).find(
            (d) =>
              isOpenPortalDoor(d, roomById) &&
              spanRoomIds.every((rid) => d.connectsRooms.includes(rid)),
          );
          if (hasLiving && hasKitchen && !matchingPortal && spanLen >= 1200) {
            // Keep solid TV Feature Partition wall between Living and Kitchen when Kitchen opens to Dining
          } else if (matchingPortal && spanLen >= 3600 && (matchingPortal.width || 1200) <= spanLen - 1800) {
            // Keep >= 1800mm TV Feature Partition pier beside the wide open portal
          } else {
            return;
          }
        }
      }

      const isSharedPartition = span.roomIds.size >= 2;
      const finalWallUse = span.wallUse ?? (isSharedPartition ? 'INTERNAL_PARTITION' : 'EXTERNAL');
      const finalThickness = span.thickness ?? (finalWallUse === 'EXTERNAL' ? 230 : 115);

      let pStart: Point;
      let pEnd: Point;

      if (group.orientation === 'H') {
        pStart = { x: span.tStart, y: group.constantVal };
        pEnd = { x: span.tEnd, y: group.constantVal };
      } else if (group.orientation === 'V') {
        pStart = { x: group.constantVal, y: span.tStart };
        pEnd = { x: group.constantVal, y: span.tEnd };
      } else {
        const perpX = -group.dirY;
        const perpY = group.dirX;
        pStart = {
          x: snap(span.tStart * group.dirX + group.constantVal * perpX),
          y: snap(span.tStart * group.dirY + group.constantVal * perpY),
        };
        pEnd = {
          x: snap(span.tEnd * group.dirX + group.constantVal * perpX),
          y: snap(span.tEnd * group.dirY + group.constantVal * perpY),
        };
      }

      // The 10 mm grid groups runs. Restore the original unsnapped
      // endpoints on matching, uncut hosts for centred openings.
      const original = span.wallId && centeredHosts.has(span.wallId) && existingWallMap.get(span.wallId);
      if (original) {
        // Diagonal runs are quantized twice (XY, then along the run).
        // Only match ends within one grid step on this very same wall ID.
        const sameCell = (a: Point, b: Point) =>
          pointDist(a.x, a.y, b.x, b.y) <= 10;
        if (sameCell(pStart, original.startPoint) && sameCell(pEnd, original.endPoint)) {
          pStart = original.startPoint;
          pEnd = original.endPoint;
        } else if (sameCell(pStart, original.endPoint) && sameCell(pEnd, original.startPoint)) {
          pStart = original.endPoint;
          pEnd = original.startPoint;
        }
      }
      const id = span.wallId ?? `syn_wall_${floor.id}_${group.orientation}_${++synIndex}`;

      // Split open-portal gaps out of synthesized interior walls so 3D has real walkthrough openings (NO door spam)
      const wdx = pEnd.x - pStart.x;
      const wdy = pEnd.y - pStart.y;
      const wLen = Math.hypot(wdx, wdy);
      if (wLen < 50) return;

      const ux = wdx / wLen;
      const uy = wdy / wLen;
      const portalCuts: Array<[number, number]> = [];
      for (const door of floor.doors ?? []) {
        if (!isOpenPortalDoor(door, roomById)) continue;
        if (!door.position) continue;
        const px = door.position.x - pStart.x;
        const py = door.position.y - pStart.y;
        const perp = Math.abs(px * -uy + py * ux);
        if (perp > 180) continue;
        const along = px * ux + py * uy;
        if (along < -250 || along > wLen + 250) continue;
        const halfOpen = Math.max(550, (door.width || 1100) / 2);
        portalCuts.push([Math.max(0, along - halfOpen), Math.min(wLen, along + halfOpen)]);
      }

      if (portalCuts.length === 0) {
        synthesizedWalls.push({
          id,
          floorId: floor.id,
          startPoint: pStart,
          endPoint: pEnd,
          thickness: finalThickness,
          heightMm: span.heightMm ?? floorHeightMm,
          wallUse: finalWallUse,
          roomIds: spanRoomIds,
          canonicalWallId: span.wallId,
          isSynthesized: !span.wallId,
        });
        return;
      }

      portalCuts.sort((a, b) => a[0] - b[0]);
      let cursor = 0;
      let pieceIdx = 0;
      const pushSegment = (s0: number, s1: number) => {
        if (s1 - s0 < 150) return;
        const segId = pieceIdx === 0 ? id : `${id}_p${pieceIdx}`;
        pieceIdx++;
        synthesizedWalls.push({
          id: segId,
          floorId: floor.id,
          startPoint: { x: snap(pStart.x + ux * s0), y: snap(pStart.y + uy * s0) },
          endPoint: { x: snap(pStart.x + ux * s1), y: snap(pStart.y + uy * s1) },
          thickness: finalThickness,
          heightMm: span.heightMm ?? floorHeightMm,
          wallUse: finalWallUse,
          roomIds: spanRoomIds,
          canonicalWallId: pieceIdx === 1 ? span.wallId : undefined,
          isSynthesized: !span.wallId || pieceIdx > 1,
        });
      };
      for (const [c0, c1] of portalCuts) {
        if (c0 > cursor) pushSegment(cursor, c0);
        cursor = Math.max(cursor, c1);
      }
      if (cursor < wLen) pushSegment(cursor, wLen);
    };

    for (let j = 1; j < atomicSegments.length; j++) {
      const next = atomicSegments[j]!;
      const sameWall = currentSpan.wallId && currentSpan.wallId === next.wallId;
      const bothSynthesized = !currentSpan.wallId && !next.wallId;
      const samePartitionType = (currentSpan.roomIds.size >= 2) === (next.roomIds.size >= 2);

      if ((sameWall || (bothSynthesized && samePartitionType)) && Math.abs(currentSpan.tEnd - next.tStart) <= 10) {
        currentSpan.tEnd = next.tEnd;
        for (const rid of next.roomIds) currentSpan.roomIds.add(rid);
      } else {
        flushSpan(currentSpan);
        currentSpan = { ...next };
      }
    }
    flushSpan(currentSpan);
  }

  // Append exact arc_chord curved wall chains without collinear snapping/merging
  for (const aw of arcChordWalls) {
    synthesizedWalls.push(aw);
  }

  // Safety fallback: if no walls were synthesized, preserve whatever was in floor.walls
  if (synthesizedWalls.length === 0 && Array.isArray(floor.walls)) {
    for (const w of floor.walls) {
      synthesizedWalls.push({
        id: w.id,
        floorId: floor.id,
        startPoint: w.startPoint,
        endPoint: w.endPoint,
        thickness: w.thickness ?? 230,
        heightMm: w.heightMm ?? floorHeightMm,
        wallUse: w.wallUse ?? (w.type === 'external' ? 'EXTERNAL' : 'INTERNAL_PARTITION'),
        roomIds: [...(w.roomIds ?? [])],
        canonicalWallId: w.id,
        isSynthesized: false,
        wallCurve: w.wallCurve,
        arcGroupId: w.arcGroupId,
        curveRadiusMm: w.curveRadiusMm,
      });
    }
  }

  return synthesizedWalls;
}
