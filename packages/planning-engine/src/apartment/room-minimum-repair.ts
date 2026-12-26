import clip, { type Ring } from 'polygon-clipping';
import {
  createRoom,
  MINIMUM_ROOM_AREAS,
  RoomType,
  type Floor,
  type Polygon,
  type Room,
} from '@ai-floor-planner/core';
import {
  isValidPolygon,
  orientedDimensions,
  polygonArea,
  polygonBoundingBox,
  polygonSignedArea,
} from '@ai-floor-planner/geometry-engine';
import { frontage } from './living-terrace';
import { refitRoomBoundaries } from './interflat-court';

const ring = (p: Polygon): Ring => p.points.map((v) => [v.x, v.y]);
const rectRing = (x: number, y: number, w: number, h: number): Ring => [
  [x, y],
  [x + w, y],
  [x + w, y + h],
  [x, y + h],
];
const fromMulti = (res: ReturnType<typeof clip.union>): Polygon | undefined => {
  if (res.length !== 1 || res[0]!.length !== 1) return undefined;
  const pts = res[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
  if (pts.length < 3) return undefined;
  const poly = { points: polygonSignedArea({ points: pts }) < 0 ? pts.reverse() : pts };
  return isValidPolygon(poly) ? poly : undefined;
};
const isRect = (r: Room) =>
  r.boundary.points.length === 4 &&
  Math.abs(r.width * r.height - polygonArea(r.boundary)) < 2;

const reshapeRoom = (r: Room, boundary: Polygon): Room => ({
  ...r,
  ...polygonBoundingBox(boundary),
  boundary,
  area: polygonArea(boundary),
});

function minDimFor(r: Room): number {
  switch (r.type) {
    case RoomType.Living:
      return 3000;
    case RoomType.Kitchen:
      return 2100;
    case RoomType.Dining:
      return 2100;
    case RoomType.Bedroom:
      return 2700;
    case RoomType.Bathroom:
      return 1200;
    case RoomType.Utility:
      return 1200;
    case RoomType.Corridor:
      return 1200;
    case RoomType.Foyer:
      return 1500;
    default:
      return 900;
  }
}

function minAreaFor(r: Room): number {
  const base = MINIMUM_ROOM_AREAS[r.type] ?? 0;
  if (r.type === RoomType.Bedroom && /master/i.test(`${r.id} ${r.name}`)) {
    return Math.max(base, 9_500_000);
  }
  if (r.type === RoomType.Living) return Math.max(base, 16_000_000);
  if (r.type === RoomType.Dining) return Math.max(base, 6_000_000);
  if (r.type === RoomType.Kitchen) return Math.max(base, 5_000_000);
  if (r.type === RoomType.Bathroom) return Math.max(base, 2_500_000);
  if (r.type === RoomType.Utility) return Math.max(base, 3_000_000);
  return base;
}

function doorsStillFit(floor: Floor, updated: Map<string, Room>): boolean {
  for (const d of floor.doors) {
    if (d.connectsRooms.length !== 2) continue;
    const [aId, bId] = d.connectsRooms;
    if (!updated.has(aId!) && !updated.has(bId!)) continue;
    const a = updated.get(aId!) ?? floor.rooms.find((r) => r.id === aId);
    const b = updated.get(bId!) ?? floor.rooms.find((r) => r.id === bId);
    if (!a || !b) continue;
    const req = Math.min(d.width + 200, 900);
    if (frontage(a.boundary, b.boundary) < req) return false;
  }
  return true;
}

function recenterDoorsForUpdated(
  current: Floor,
  upd: Map<string, Room>,
  balconyId: string,
  diningId: string,
) {
  const sharedMid = (a: Room, b: Room): { x: number; y: number; len: number; horiz: boolean; lo: number; hi: number; fixed: number } | undefined => {
    const eps = 3;
    const ptsA = a.boundary.points;
    const ptsB = b.boundary.points;
    let best: { x: number; y: number; len: number; horiz: boolean; lo: number; hi: number; fixed: number } | undefined;
    for (let i = 0; i < ptsA.length; i++) {
      const a0 = ptsA[i]!, a1 = ptsA[(i + 1) % ptsA.length]!;
      const hA = Math.abs(a0.y - a1.y) < eps;
      const vA = Math.abs(a0.x - a1.x) < eps;
      for (let j = 0; j < ptsB.length; j++) {
        const b0 = ptsB[j]!, b1 = ptsB[(j + 1) % ptsB.length]!;
        if (hA && Math.abs(b0.y - b1.y) < eps && Math.abs(a0.y - b0.y) < eps) {
          const lo = Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x));
          const hi = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x));
          if (hi - lo > (best?.len ?? 0)) {
            const fixed = (a0.y + b0.y) / 2;
            best = { x: (lo + hi) / 2, y: fixed, len: hi - lo, horiz: true, lo, hi, fixed };
          }
        } else if (vA && Math.abs(b0.x - b1.x) < eps && Math.abs(a0.x - b0.x) < eps) {
          const lo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y));
          const hi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y));
          if (hi - lo > (best?.len ?? 0)) {
            const fixed = (a0.x + b0.x) / 2;
            best = { x: fixed, y: (lo + hi) / 2, len: hi - lo, horiz: false, lo, hi, fixed };
          }
        }
      }
    }
    return best;
  };
  return current.doors.map((d) => {
    if (d.connectsRooms.length !== 2) return d;
    const [aId, bId] = d.connectsRooms;
    if (!upd.has(aId!) && !upd.has(bId!)) return d;
    const a = upd.get(aId!) ?? current.rooms.find((r) => r.id === aId);
    const b = upd.get(bId!) ?? current.rooms.find((r) => r.id === bId);
    if (!a || !b) return d;
    const mid = sharedMid(a, b);
    if (!mid) return d;
    const isBalcDin = d.connectsRooms.includes(balconyId) && d.connectsRooms.includes(diningId);
    const maxD = Math.max(750, Math.floor((mid.len - 200) / 50) * 50);
    const width = isBalcDin ? Math.min(d.width, 900, maxD) : Math.min(d.width, maxD);
    // Offset narrow balcony-dining doors to one jamb (100 mm) so the remaining
    // wall forms one continuous window opening instead of two unusable side stubs.
    const pos = isBalcDin && mid.len < 2200
      ? mid.horiz
        ? { x: mid.lo + 100 + width / 2, y: mid.fixed }
        : { x: mid.fixed, y: mid.lo + 100 + width / 2 }
      : { x: mid.x, y: mid.y };
    return { ...d, width, position: pos };
  });
}

/**
 * When a unit's Dining room sits directly behind a narrow Balcony (< 2400 mm wide)
 * alongside a wider Kitchen + Utility strip on the exact same facade band (including
 * any aligned open-facade setback recess directly behind the Balcony), transfer width
 * from Kitchen + Utility (keeping both >= 2100 mm and Utility >= 3.00 mÂ²) to Balcony
 * (and aligned setback recess, if present) so Dining gets legal door + daylight window
 * frontage without altering building envelope or total unit area.
 */
export function widenNarrowDiningBalconyForExposure(floor: Floor): Floor {
  let current = floor;

  for (const unit of current.apartmentUnits ?? []) {
    const rooms = current.rooms;
    const uRooms = rooms.filter((r) => r.unitId === unit.id);
    const dining = uRooms.find((r) => r.type === RoomType.Dining);
    const balcony =
      uRooms.find((r) => r.type === RoomType.Balcony && r.id.endsWith('__balcony')) ??
      uRooms.find(
        (r) =>
          r.type === RoomType.Balcony &&
          !r.id.includes('__bed_') &&
          !r.id.includes('__master_bed'),
      );
    const kitchen = uRooms.find((r) => r.type === RoomType.Kitchen);
    const utility = uRooms.find((r) => r.type === RoomType.Utility);
    if (!dining || !balcony || !kitchen || !utility) continue;
    if (![dining, balcony, kitchen, utility].every(isRect)) continue;

    // Optional open-facade setback cutout created by alignGalleryProjections
    const setback = rooms.find(
      (r) =>
        r.spaceUse === 'VOID' &&
        r.id.startsWith(`${balcony.id}-open-setback-`) &&
        isRect(r),
    );

    const hSeam =
      Math.abs(balcony.y + balcony.height - dining.y) <= 2 ||
      Math.abs(dining.y + dining.height - balcony.y) <= 2;
    const vSeam =
      Math.abs(balcony.x + balcony.width - dining.x) <= 2 ||
      Math.abs(dining.x + dining.width - balcony.x) <= 2;

    if (hSeam && balcony.width < 2400 && kitchen.width > 2100 && utility.width > 2100) {
      const sameX =
        Math.abs(kitchen.x - utility.x) <= 2 && Math.abs(kitchen.width - utility.width) <= 2;
      const touchingRight = Math.abs(balcony.x + balcony.width - kitchen.x) <= 2;
      const touchingLeft = Math.abs(kitchen.x + kitchen.width - balcony.x) <= 2;
      const bandTop = Math.min(utility.y, kitchen.y);
      const bandBot = Math.max(utility.y + utility.height, kitchen.y + kitchen.height);
      const balcTop = setback ? Math.min(balcony.y, setback.y) : balcony.y;
      const balcBot = setback
        ? Math.max(balcony.y + balcony.height, setback.y + setback.height)
        : balcony.y + balcony.height;
      const fullBand =
        sameX &&
        (touchingRight || touchingLeft) &&
        Math.abs(balcTop - bandTop) <= 2 &&
        Math.abs(balcBot - bandBot) <= 2 &&
        (!setback || Math.abs(setback.x - balcony.x) <= 2 && Math.abs(setback.width - balcony.width) <= 2);
      if (fullBand) {
        const minUtilW = Math.max(2100, Math.ceil(3_000_000 / utility.height / 10) * 10);
        const minKitW = Math.max(2100, Math.ceil(5_000_000 / kitchen.height / 10) * 10);
        const maxGive = Math.min(kitchen.width - minKitW, utility.width - minUtilW);
        const want = Math.min(2560 - balcony.width, maxGive);
        if (want >= 200) {
          const stripX = touchingRight ? kitchen.x : kitchen.x + kitchen.width - want;
          const strip = rectRing(stripX, bandTop, want, bandBot - bandTop);
          const balcStrip = rectRing(stripX, balcony.y, want, balcony.height);
          const nextBalc = fromMulti(clip.union([ring(balcony.boundary)], [balcStrip]));
          const nextSetback = setback
            ? fromMulti(
                clip.union(
                  [ring(setback.boundary)],
                  [rectRing(stripX, setback.y, want, setback.height)],
                ),
              )
            : undefined;
          const nextKit = fromMulti(clip.difference([ring(kitchen.boundary)], [strip]));
          const nextUtil = fromMulti(clip.difference([ring(utility.boundary)], [strip]));
          if (nextBalc && nextKit && nextUtil && (!setback || nextSetback)) {
            const areaBefore =
              balcony.area + kitchen.area + utility.area + (setback ? setback.area : 0);
            const areaAfter =
              polygonArea(nextBalc) +
              polygonArea(nextKit) +
              polygonArea(nextUtil) +
              (nextSetback ? polygonArea(nextSetback) : 0);
            if (Math.abs(areaAfter - areaBefore) < 2) {
              const upd = new Map<string, Room>([
                [balcony.id, reshapeRoom(balcony, nextBalc)],
                [kitchen.id, reshapeRoom(kitchen, nextKit)],
                [utility.id, reshapeRoom(utility, nextUtil)],
              ]);
              if (setback && nextSetback) upd.set(setback.id, reshapeRoom(setback, nextSetback));
              if (doorsStillFit(current, upd)) {
                const nextRooms = rooms.map((r) => upd.get(r.id) ?? r);
                const nextDoors = recenterDoorsForUpdated(current, upd, balcony.id, dining.id);
                const refitted = refitRoomBoundaries({ ...current, doors: nextDoors }, nextRooms);
                if (refitted) current = refitted;
              }
            }
          }
        }
      }
    } else if (vSeam && balcony.height < 2400 && kitchen.height > 2100 && utility.height > 2100) {
      const sameY =
        Math.abs(kitchen.y - utility.y) <= 2 && Math.abs(kitchen.height - utility.height) <= 2;
      const touchingBot = Math.abs(balcony.y + balcony.height - kitchen.y) <= 2;
      const touchingTop = Math.abs(kitchen.y + kitchen.height - balcony.y) <= 2;
      const bandL = Math.min(utility.x, kitchen.x);
      const bandR = Math.max(utility.x + utility.width, kitchen.x + kitchen.width);
      const balcL = setback ? Math.min(balcony.x, setback.x) : balcony.x;
      const balcR = setback
        ? Math.max(balcony.x + balcony.width, setback.x + setback.width)
        : balcony.x + balcony.width;
      const fullBand =
        sameY &&
        (touchingBot || touchingTop) &&
        Math.abs(balcL - bandL) <= 2 &&
        Math.abs(balcR - bandR) <= 2 &&
        (!setback || Math.abs(setback.y - balcony.y) <= 2 && Math.abs(setback.height - balcony.height) <= 2);
      if (fullBand) {
        const minUtilH = Math.max(2100, Math.ceil(3_000_000 / utility.width / 10) * 10);
        const minKitH = Math.max(2100, Math.ceil(5_000_000 / kitchen.width / 10) * 10);
        const maxGive = Math.min(kitchen.height - minKitH, utility.height - minUtilH);
        const want = Math.min(2560 - balcony.height, maxGive);
        if (want >= 200) {
          const stripY = touchingBot ? kitchen.y : kitchen.y + kitchen.height - want;
          const strip = rectRing(bandL, stripY, bandR - bandL, want);
          const balcStrip = rectRing(balcony.x, stripY, balcony.width, want);
          const nextBalc = fromMulti(clip.union([ring(balcony.boundary)], [balcStrip]));
          const nextSetback = setback
            ? fromMulti(
                clip.union(
                  [ring(setback.boundary)],
                  [rectRing(setback.x, stripY, setback.width, want)],
                ),
              )
            : undefined;
          const nextKit = fromMulti(clip.difference([ring(kitchen.boundary)], [strip]));
          const nextUtil = fromMulti(clip.difference([ring(utility.boundary)], [strip]));
          if (nextBalc && nextKit && nextUtil && (!setback || nextSetback)) {
            const areaBefore =
              balcony.area + kitchen.area + utility.area + (setback ? setback.area : 0);
            const areaAfter =
              polygonArea(nextBalc) +
              polygonArea(nextKit) +
              polygonArea(nextUtil) +
              (nextSetback ? polygonArea(nextSetback) : 0);
            if (Math.abs(areaAfter - areaBefore) < 2) {
              const upd = new Map<string, Room>([
                [balcony.id, reshapeRoom(balcony, nextBalc)],
                [kitchen.id, reshapeRoom(kitchen, nextKit)],
                [utility.id, reshapeRoom(utility, nextUtil)],
              ]);
              if (setback && nextSetback) upd.set(setback.id, reshapeRoom(setback, nextSetback));
              if (doorsStillFit(current, upd)) {
                const nextRooms = rooms.map((r) => upd.get(r.id) ?? r);
                const nextDoors = recenterDoorsForUpdated(current, upd, balcony.id, dining.id);
                const refitted = refitRoomBoundaries({ ...current, doors: nextDoors }, nextRooms);
                if (refitted) current = refitted;
              }
            }
          }
        }
      }
    }
  }

  return current;
}

/**
 * Conservatively shift shared interior walls between adjacent unit rooms when a
 * room falls marginally below its minimum habitable/service dimension or area
 * (never altering building footprint, total unit area, or exact-area targets).
 * Commits each verified room repair individually via refitRoomBoundaries so an
 * unresolvable neighbor can never roll back unrelated valid fixes.
 */
export function repairSubMinimumUnitRooms(floor: Floor): Floor {
  let current = floor;

  const tryStrip = (target: Room, donors: Room[], strip: Ring): boolean => {
    const tPoly = fromMulti(clip.union([ring(target.boundary)], [strip]));
    if (!tPoly) return false;
    const upd = new Map<string, Room>();
    const areaBefore = target.area + donors.reduce((s, d) => s + d.area, 0);
    let areaAfter = polygonArea(tPoly);
    upd.set(target.id, reshapeRoom(target, tPoly));
    for (const d of donors) {
      const dPoly = fromMulti(clip.difference([ring(d.boundary)], [strip]));
      if (!dPoly) return false;
      const dArea = polygonArea(dPoly);
      const dDims = orientedDimensions(dPoly);
      if (dArea < minAreaFor(d) || dDims.shortDim < minDimFor(d)) return false;
      areaAfter += dArea;
      upd.set(d.id, reshapeRoom(d, dPoly));
    }
    if (Math.abs(areaAfter - areaBefore) >= 2) return false;
    if (!doorsStillFit(current, upd)) return false;
    const nextRooms = current.rooms.map((r) => upd.get(r.id) ?? r);
    const refitted = refitRoomBoundaries(current, nextRooms);
    if (!refitted) return false;
    current = refitted;
    return true;
  };

  for (const unit of current.apartmentUnits ?? []) {
    const uIds = current.rooms.filter((r) => r.unitId === unit.id).map((r) => r.id);

    for (const id of uIds) {
      const target = current.rooms.find((r) => r.id === id);
      if (!target) continue;
      if (target.spaceUse !== 'UNIT' && target.type !== RoomType.Utility) continue;
      if (
        ![
          RoomType.Living,
          RoomType.Kitchen,
          RoomType.Bedroom,
          RoomType.Bathroom,
          RoomType.Utility,
        ].includes(target.type)
      ) {
        continue;
      }

      const dims = orientedDimensions(target.boundary);
      const minD = minDimFor(target);
      const minA = minAreaFor(target);
      const needDim = dims.shortDim < minD;
      const needArea = target.area < minA;
      if (!needDim && !needArea) continue;
      if (!isRect(target)) continue;

      const uRooms = current.rooms.filter(
        (r) =>
          r.unitId === unit.id &&
          r.id !== target.id &&
          r.spaceUse === 'UNIT' &&
          r.type !== RoomType.ServiceShaft,
      );

      const wantW =
        needDim && target.width < minD
          ? Math.ceil((minD - target.width) / 10) * 10
          : needArea && target.width <= target.height
            ? Math.ceil((minA / target.height - target.width) / 10) * 10
            : 0;
      const wantH =
        needDim && target.height < minD
          ? Math.ceil((minD - target.height) / 10) * 10
          : needArea && target.height < target.width
            ? Math.ceil((minA / target.width - target.height) / 10) * 10
            : 0;

      let fixed = false;

      // Expand left or right (supports rectangular AND L-shaped donors like dining wrapping kitchen)
      if ((wantW > 0 || (needArea && target.width >= minD)) && !fixed) {
        const takeW =
          wantW > 0
            ? wantW
            : Math.ceil((minA / target.height - target.width) / 10) * 10;
        if (takeW > 0 && takeW <= 950) {
          for (const side of ['right', 'left'] as const) {
            if (fixed) break;
            const seamX = side === 'right' ? target.x + target.width : target.x;
            const stripX = side === 'right' ? seamX : seamX - takeW;
            const strip = rectRing(stripX, target.y, takeW, target.height);
            const stripArea = takeW * target.height;
            const touching = uRooms.filter((d) => {
              const inter = fromMulti(clip.intersection([ring(d.boundary)], [strip]));
              return inter && polygonArea(inter) > 100;
            });
            const interSum = touching.reduce((s, d) => {
              const p = fromMulti(clip.intersection([ring(d.boundary)], [strip]));
              return s + (p ? polygonArea(p) : 0);
            }, 0);
            if (touching.length > 0 && Math.abs(interSum - stripArea) < 5) {
              if (tryStrip(target, touching, strip)) {
                fixed = true;
                break;
              }
            }
            // Kitchen hugged by L-shaped Living dead-end pocket (handles small Y offsets like 70 mm!)
            if (!fixed && target.type === RoomType.Kitchen) {
              const lDonor = uRooms.find((d) => d.type === RoomType.Living && !isRect(d));
              if (lDonor) {
                const pxW = side === 'right' ? lDonor.x + lDonor.width - seamX : seamX - lDonor.x;
                if (pxW >= takeW && pxW <= 950) {
                  const y0 = Math.max(target.y, lDonor.y);
                  const y1 = Math.min(target.y + target.height, lDonor.y + lDonor.height);
                  if (y1 - y0 >= target.height - 150) {
                    const rawPocket = rectRing(side === 'right' ? seamX : lDonor.x, y0, pxW, y1 - y0);
                    const exactPocket = fromMulti(clip.intersection([ring(lDonor.boundary)], [rawPocket]));
                    if (exactPocket && tryStrip(target, [lDonor], ring(exactPocket))) {
                      fixed = true;
                      break;
                    }
                  }
                }
              }
            }
          }
        }
      }

      // Expand down or up (supports 1 or multiple adjacent donors covering target's full width)
      if (!fixed && (wantH > 0 || (needArea && target.height >= minD))) {
        const takeH =
          wantH > 0
            ? wantH
            : Math.ceil((minA / target.width - target.height) / 10) * 10;
        if (takeH > 0 && takeH <= 600) {
          for (const side of ['bottom', 'top'] as const) {
            if (fixed) break;
            const seamY = side === 'bottom' ? target.y + target.height : target.y;
            const stripY = side === 'bottom' ? seamY : seamY - takeH;
            const strip = rectRing(target.x, stripY, target.width, takeH);
            const stripArea = target.width * takeH;
            const touching = uRooms.filter((d) => {
              const p = fromMulti(clip.intersection([ring(d.boundary)], [strip]));
              return p && polygonArea(p) > 100;
            });
            const interSum = touching.reduce((s, d) => {
              const p = fromMulti(clip.intersection([ring(d.boundary)], [strip]));
              return s + (p ? polygonArea(p) : 0);
            }, 0);
            if (touching.length > 0 && Math.abs(interSum - stripArea) < 5) {
              if (tryStrip(target, touching, strip)) {
                fixed = true;
                break;
              }
            }
          }
        }
      }
    }
  }

  return current;
}

/**
 * When a unit's Living Room has insufficient daylight/window exposure while an
 * oversized adjacent Pooja room (>= 8.0 mÂ², single door to Living) occupies an
 * exterior facade wall (>= 2000 mm), absorb the oversized Pooja space into Living
 * and relocate a dignified 1800 x 1800 mm (3.24 mÂ²) Pooja alcove into an opposite
 * interior corner of Living so the Living Room gains direct exterior daylight.
 * Strictly conserves total unit area (< 2 mmÂ² delta) and only runs in auto_built_up.
 */
export function relocateOversizedExteriorPoojaToAlcove(floor: Floor): Floor {
  let current = floor;

  for (const unit of current.apartmentUnits ?? []) {
    const uRooms = current.rooms.filter((r) => r.unitId === unit.id);
    const liv = uRooms.find((r) => r.type === RoomType.Living);
    const pooja = uRooms.find((r) => r.type === RoomType.Pooja);
    if (!liv || !pooja || !isRect(liv) || !isRect(pooja)) continue;
    if (pooja.area < 8_000_000) continue;

    // Require Pooja to touch an EXTERNAL wall >= 2000 mm and connect only to Living
    const hasExtWall = current.walls.some(
      (w) =>
        w.roomIds.includes(pooja.id) &&
        w.wallUse === 'EXTERNAL' &&
        Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) >= 2000,
    );
    if (!hasExtWall) continue;
    const poojaDoors = current.doors.filter((d) => d.connectsRooms.includes(pooja.id));
    if (poojaDoors.length !== 1 || !poojaDoors[0]!.connectsRooms.includes(liv.id)) continue;

    // Only relocate when Living's current window area is below 10% of floor area
    const livWinArea = current.windows
      .filter((w) => w.roomId === liv.id && w.type !== 'fixed')
      .reduce((s, w) => s + w.width * w.height, 0);
    if (livWinArea >= liv.area * 0.10) continue;

    // Merge Pooja into Living
    const mergedLiv = fromMulti(clip.union([ring(liv.boundary)], [ring(pooja.boundary)]));
    if (!mergedLiv) continue;

    // Place a 1800 x 1800 mm Pooja alcove in the far interior corner of Living
    // (away from the newly exposed exterior edge of Pooja) without blocking any door.
    const poojaCx = pooja.x + pooja.width / 2;
    const poojaCy = pooja.y + pooja.height / 2;
    const aw = 1800;
    const ah = 1800;
    const candidates: Array<{ x: number; y: number }> = [
      { x: liv.x, y: liv.y },
      { x: liv.x + liv.width - aw, y: liv.y },
      { x: liv.x, y: liv.y + liv.height - ah },
      { x: liv.x + liv.width - aw, y: liv.y + liv.height - ah },
    ].sort(
      (a, b) =>
        Math.hypot(b.x + aw / 2 - poojaCx, b.y + ah / 2 - poojaCy) -
        Math.hypot(a.x + aw / 2 - poojaCx, a.y + ah / 2 - poojaCy),
    );

    const livDoors = current.doors.filter(
      (d) => d.id !== poojaDoors[0]!.id && d.connectsRooms.includes(liv.id),
    );

    let applied = false;
    for (const c of candidates) {
      // Ensure alcove does not collide with any existing Living door
      const hitsDoor = livDoors.some((d) => {
        const px = d.position.x, py = d.position.y;
        const pad = d.width / 2 + 250;
        return px >= c.x - pad && px <= c.x + aw + pad && py >= c.y - pad && py <= c.y + ah + pad;
      });
      if (hitsDoor) continue;
      // Ensure alcove does not cover Pooja's newly opened exterior edge
      const onPoojaExt =
        c.x <= pooja.x + pooja.width &&
        c.x + aw >= pooja.x &&
        c.y <= pooja.y + pooja.height &&
        c.y + ah >= pooja.y;
      if (onPoojaExt) continue;

      const alcovePoly = fromMulti([[rectRing(c.x, c.y, aw, ah)]]);
      const nextLivPoly = fromMulti(clip.difference([ring(mergedLiv)], [rectRing(c.x, c.y, aw, ah)]));
      if (!alcovePoly || !nextLivPoly) continue;
      if (Math.abs(polygonArea(alcovePoly) + polygonArea(nextLivPoly) - (liv.area + pooja.area)) >= 2) {
        continue;
      }

      const nextPooja = reshapeRoom(pooja, alcovePoly);
      const nextLiv = reshapeRoom(liv, nextLivPoly);
      const upd = new Map<string, Room>([
        [liv.id, nextLiv],
        [pooja.id, nextPooja],
      ]);

      // Reposition the Pooja door onto the inner Living-facing edge of the alcove
      const dEdgeX = c.x === liv.x ? c.x + aw : c.x;
      const dPos = { x: dEdgeX, y: c.y + ah / 2 };
      const nextDoors = current.doors.map((d) =>
        d.id === poojaDoors[0]!.id
          ? { ...d, width: 800, position: dPos }
          : d,
      );
      if (!doorsStillFit({ ...current, doors: nextDoors.filter((d) => d.id !== poojaDoors[0]!.id) }, upd)) {
        continue;
      }

      const nextRooms = current.rooms.map((r) => upd.get(r.id) ?? r);
      const refitted = refitRoomBoundaries({ ...current, doors: nextDoors }, nextRooms);
      if (refitted) {
        current = refitted;
        applied = true;
        break;
      }
    }
    void applied;
  }

  return current;
}

/**
 * When a unit's Living Room has severely deficient exterior/balcony/shaft exposure
 * (0 glazing or < 6% WFR) and shares a straight wall >= 2200 mm with an oversized
 * adjacent Bedroom (>= 20 mÂ²), carve an 1800 x 2400 mm (4.32 mÂ²) open-to-sky lightwell
 * court inside that oversized Bedroom flush with the shared wall (leaving Bedroom
 * >= 15 mÂ² and shortDim >= 3000 mm, and losing 0.00 mÂ² from Living!).
 */
export function carveLivingOtsCourtFromOversizedBedroom(floor: Floor, bedroomRescue = false): Floor {
  let current = floor;
  let courtIdx = current.rooms.filter((r) => r.tags?.includes('shaft:interflat')).length;

  for (const unit of current.apartmentUnits ?? []) {
    const uRooms = current.rooms.filter((r) => r.unitId === unit.id);
    const liv = uRooms.find((r) => r.type === RoomType.Living);
    if (!liv) continue;

    // Check whether Living already has healthy window exposure (>= 6% WFR and >= 1 open wall)
    const livWinArea = current.windows
      .filter((w) => w.roomId === liv.id && w.type !== 'fixed')
      .reduce((s, w) => s + w.width * w.height, 0);
    if (!bedroomRescue && livWinArea >= liv.area * 0.06) continue;

    const zeroLight = livWinArea === 0;
    const bigBeds = uRooms
      .filter((r) => r.type === RoomType.Bedroom && r.area >= (zeroLight ? 14_000_000 : 20_000_000))
      .sort((a, b) => b.area - a.area);

    for (const bed of bigBeds) {
      if (bedroomRescue && (bed.area < 35_000_000 ||
          current.windows.some(w => w.roomId === bed.id) ||
          current.walls.some(w => w.roomIds.includes(bed.id) && w.wallUse === 'EXTERNAL'))) continue;
      if (frontage(liv.boundary, bed.boundary) < 2200) continue;

      // Find the longest axis-aligned shared wall between Living and Bedroom
      const eps = 3;
      const ptsA = liv.boundary.points;
      const ptsB = bed.boundary.points;
      let seam:
        | { horiz: boolean; coord: number; lo: number; hi: number; bedSide: 1 | -1 }
        | undefined;
      for (let i = 0; i < ptsA.length; i++) {
        const a0 = ptsA[i]!, a1 = ptsA[(i + 1) % ptsA.length]!;
        const hA = Math.abs(a0.y - a1.y) < eps;
        const vA = Math.abs(a0.x - a1.x) < eps;
        for (let j = 0; j < ptsB.length; j++) {
          const b0 = ptsB[j]!, b1 = ptsB[(j + 1) % ptsB.length]!;
          if (hA && Math.abs(b0.y - b1.y) < eps && Math.abs(a0.y - b0.y) < eps) {
            const lo = Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x));
            const hi = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x));
            if (hi - lo >= 2200 && (!seam || hi - lo > seam.hi - seam.lo)) {
              const bedMidY = bed.y + bed.height / 2;
              seam = { horiz: true, coord: (a0.y + b0.y) / 2, lo, hi, bedSide: bedMidY >= a0.y ? 1 : -1 };
            }
          } else if (vA && Math.abs(b0.x - b1.x) < eps && Math.abs(a0.x - b0.x) < eps) {
            const lo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y));
            const hi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y));
            if (hi - lo >= 2200 && (!seam || hi - lo > seam.hi - seam.lo)) {
              const bedMidX = bed.x + bed.width / 2;
              seam = { horiz: false, coord: (a0.x + b0.x) / 2, lo, hi, bedSide: bedMidX >= a0.x ? 1 : -1 };
            }
          }
        }
      }
      if (!seam) continue;

      // Auto only. Cut from the oversized landlocked bedroom itself and
      // keep its doors, adjacent rooms and the real open area in the ledger.
      if (bedroomRescue && seam.hi - seam.lo < 3600) continue;
      const courtDepth = bedroomRescue ? 3000 : 1800;
      const desiredSpan = bedroomRescue ? 3600 : liv.area >= 35_000_000 ? 2800 : 2400;
      const courtSpan = Math.min(desiredSpan, Math.floor((seam.hi - seam.lo) / 100) * 100);
      // Try start-aligned, end-aligned, and centered positions along the seam
      const positions = [seam.lo, seam.hi - courtSpan, seam.lo + Math.round((seam.hi - seam.lo - courtSpan) / 20) * 10];
      let placed = false;
      for (const s0 of positions) {
        const cx = seam.horiz ? s0 : seam.bedSide === 1 ? seam.coord : seam.coord - courtDepth;
        const cy = seam.horiz ? (seam.bedSide === 1 ? seam.coord : seam.coord - courtDepth) : s0;
        const cw = seam.horiz ? courtSpan : courtDepth;
        const ch = seam.horiz ? courtDepth : courtSpan;
        const cRing = rectRing(cx, cy, cw, ch);

        const nextBedPoly = fromMulti(clip.difference([ring(bed.boundary)], [cRing]));
        if (!nextBedPoly) continue;
        const nextBedArea = polygonArea(nextBedPoly);
        const minRemainBed = zeroLight ? 10_000_000 : 14_000_000;
        if (nextBedArea < minRemainBed) continue;
        if (Math.abs(nextBedArea + cw * ch - bed.area) >= 2) continue;
        if (orientedDimensions(nextBedPoly).shortDim < 3000) continue;

        const nextBed = reshapeRoom(bed, nextBedPoly);
        const upd = new Map<string, Room>([[bed.id, nextBed]]);
        if (!doorsStillFit(current, upd)) continue;

        // Avoid blocking any bedroom door inside the carved court footprint
        const hitsBedDoor = current.doors
          .filter((d) => d.connectsRooms.includes(bed.id))
          .some((d) => {
            const px = d.position.x, py = d.position.y;
            const pad = d.width / 2 + 100;
            return px >= cx - pad && px <= cx + cw + pad && py >= cy - pad && py <= cy + ch + pad;
          });
        if (hitsBedDoor) continue;

        courtIdx++;
        const base = createRoom({
          floorId: current.id,
          type: RoomType.OTS,
          name: bedroomRescue ? `Bedroom Lightwell Court ${courtIdx}` : `Living Lightwell Court ${courtIdx}`,
          x: cx,
          y: cy,
          width: cw,
          height: ch,
        });
        const courtRoom: Room = {
          ...base,
          id: `${current.id}::living-ots-${courtIdx}`,
          spaceUse: 'VOID',
          architecturalRole: 'OPEN_TO_SKY_VOID',
          openToSky: true,
          tags: ['shaft:interflat', bedroomRescue ? 'shaft:bedroom-daylight' : 'shaft:living-daylight'],
        };
        const nextRooms = [...current.rooms.map((r) => upd.get(r.id) ?? r), courtRoom];
        const refitted = refitRoomBoundaries(current, nextRooms);
        if (refitted) {
          current = refitted;
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
  }

  return current;
}

/**
 * Last-resort daylight courtyard for an oversized (>= 55 m²) Living Room that
 * still has < 10% WFR after bedroom-court and pooja-alcove rescues (e.g.
 * c_shape-s2 80.51 m² Flat 103 Living Room). Carves a clean, hole-free U-shaped
 * open-to-sky atrium recess along one straight edge of Living (>= 4200 mm)
 * without blocking any door and keeping Living >= 40 m².
 */
export function carveCourtyardIntoOversizedLiving(floor: Floor): Floor {
  let current = floor;
  let courtIdx = current.rooms.filter((r) => r.tags?.includes('shaft:interflat')).length;

  for (const unit of current.apartmentUnits ?? []) {
    const uRooms = current.rooms.filter((r) => r.unitId === unit.id);
    const liv = uRooms.find((r) => r.type === RoomType.Living);
    if (!liv || liv.area < 55_000_000) continue;

    const livWinArea = current.windows
      .filter((w) => w.roomId === liv.id && w.type !== 'fixed')
      .reduce((s, w) => s + w.width * w.height, 0);
    if (livWinArea >= liv.area * 0.10) continue;

    const livDoors = current.doors.filter((d) => d.connectsRooms.includes(liv.id));
    // Try straight axis-aligned perimeter edges of Living (>= 4200 mm long)
    const pts = liv.boundary.points;
    let placed = false;
    const cwLong = 3600;
    const cd = 2400;

    for (let i = 0; i < pts.length && !placed; i++) {
      const a = pts[i]!, b = pts[(i + 1) % pts.length]!;
      const horiz = Math.abs(a.y - b.y) < 3;
      const vert = Math.abs(a.x - b.x) < 3;
      if (!horiz && !vert) continue;
      const len = horiz ? Math.abs(b.x - a.x) : Math.abs(b.y - a.y);
      if (len < cwLong + 400) continue;

      const lo = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
      const hi = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
      const edgeCoord = horiz ? a.y : a.x;
      // Determine inward direction (toward Living's bbox center)
      const inwardSign = horiz
        ? liv.y + liv.height / 2 >= edgeCoord ? 1 : -1
        : liv.x + liv.width / 2 >= edgeCoord ? 1 : -1;

      const starts = [
        lo + Math.round((len - cwLong) / 20) * 10,
        lo + 200,
        hi - cwLong - 200,
      ];
      for (const s0 of starts) {
        const cx = horiz ? s0 : inwardSign === 1 ? edgeCoord : edgeCoord - cd;
        const cy = horiz ? (inwardSign === 1 ? edgeCoord : edgeCoord - cd) : s0;
        const cw = horiz ? cwLong : cd;
        const ch = horiz ? cd : cwLong;
        const cRing = rectRing(cx, cy, cw, ch);

        const nextLivPoly = fromMulti(clip.difference([ring(liv.boundary)], [cRing]));
        if (!nextLivPoly) continue;
        const nextArea = polygonArea(nextLivPoly);
        if (nextArea < 40_000_000) continue;
        if (Math.abs(nextArea + cw * ch - liv.area) >= 2) continue;

        const hitsDoor = livDoors.some((d) => {
          const px = d.position.x, py = d.position.y;
          const pad = d.width / 2 + 150;
          return px >= cx - pad && px <= cx + cw + pad && py >= cy - pad && py <= cy + ch + pad;
        });
        if (hitsDoor) continue;

        const nextLiv = reshapeRoom(liv, nextLivPoly);
        const upd = new Map<string, Room>([[liv.id, nextLiv]]);
        if (!doorsStillFit(current, upd)) continue;

        courtIdx++;
        const base = createRoom({
          floorId: current.id,
          type: RoomType.OTS,
          name: `Living Atrium Court ${courtIdx}`,
          x: cx,
          y: cy,
          width: cw,
          height: ch,
        });
        const courtRoom: Room = {
          ...base,
          id: `${current.id}::living-ots-${courtIdx}`,
          spaceUse: 'VOID',
          architecturalRole: 'OPEN_TO_SKY_VOID',
          openToSky: true,
          tags: ['shaft:interflat', 'shaft:living-daylight'],
        };
        const nextRooms = [...current.rooms.map((r) => upd.get(r.id) ?? r), courtRoom];
        const refitted = refitRoomBoundaries(current, nextRooms);
        if (refitted) {
          current = refitted;
          placed = true;
          break;
        }
      }
    }
  }

  return current;
}

// For a single-loaded stem, the second bedroom may back onto the
// gallery. Reclaim only surplus rectangular bedroom area or an optional
// end dressing bay. No opening onto the access corridor counts as light.
export function lightSingleStemBedrooms(floor: Floor): Floor {
  let current = floor;
  for (const bed of floor.rooms) {
    if (
      !bed.unitId ||
      bed.type !== RoomType.Bedroom ||
      !isRect(bed) ||
      current.windows.some((w) => w.roomId === bed.id && w.type !== 'fixed')
    )
      continue;
    const store = current.rooms.find(
      (r) =>
        r.unitId === bed.unitId &&
        r.id === bed.id + '_dressing' &&
        isRect(r) &&
        r.area >= 8e6 &&
        Math.min(r.width, r.height) >= 2400 &&
        frontage(bed.boundary, r.boundary) >= 2400 &&
        current.doors.filter((d) => d.connectsRooms.includes(r.id)).length === 1 &&
        current.doors.some((d) => d.connectsRooms.includes(r.id) && d.connectsRooms.includes(bed.id)),
    );
    const source = store ?? bed;
    const cw = store ? source.width : 2400,
      ch = source.height;
    if (!store && (bed.width < 5400 || bed.height < 3500 || (bed.width - cw) * ch < 11e6)) continue;
    for (const x of store ? [source.x] : [source.x, source.x + source.width - cw]) {
      const court: Room = {
        ...createRoom({
          floorId: current.id,
          type: RoomType.OTS,
          name: 'Bedroom light court',
          x,
          y: source.y,
          width: cw,
          height: ch,
        }),
        id: bed.id + '-lightwell',
        spaceUse: 'VOID',
        architecturalRole: 'OPEN_TO_SKY_VOID',
        openToSky: true,
        tags: ['shaft:interflat', 'shaft:bedroom-daylight'],
      };
      let rooms: Room[],
        base = current;
      if (store) {
        rooms = current.rooms.filter((r) => r !== store);
        base = { ...current, doors: current.doors.filter((d) => !d.connectsRooms.includes(store.id)) };
      } else {
        const cut = fromMulti(clip.difference([ring(bed.boundary)], [ring(court.boundary)]));
        if (!cut || Math.abs(polygonArea(cut) + cw * ch - bed.area) >= 0.001) continue;
        const next = reshapeRoom(bed, cut);
        if (!doorsStillFit(current, new Map([[bed.id, next]]))) continue;
        rooms = current.rooms.map((r) => (r.id === bed.id ? next : r));
      }
      const trial = refitRoomBoundaries(base, [...rooms, court]);
      if (trial) {
        current = trial;
        break;
      }
    }
  }
  return current;
}

/** Broaden a shared lightwell into an adjacent oversized automatic hall.
 * Keep the entire recess open through the stack. Reject stepped or detached
 * cuts, entrances in the new void and disconnected residual room polygons. */
export function widenSharedLightwell(floor: Floor): Floor {
  const changes=new Map<string,Room>();
  for(const living of floor.rooms) {
    if(living.type!==RoomType.Living || !living.unitId || living.area<=48e6 || !isRect(living))continue;
    for(const court of floor.rooms){
      if (!court.openToSky || changes.has(court.id) || !isRect(court) ||
          !(court.tags.includes('shaft:living-daylight') || court.tags.includes('shaft:bedroom-daylight'))) continue;
      const seam=frontage(living.boundary,court.boundary);
      if(seam<2400)continue;
      const depth=Math.ceil((living.area-47.9e6)/(100*seam))*100;
      if(depth<=0||depth>2000)continue;
      const beside = Math.abs(living.x-court.x-court.width)<0.001 ||
                      Math.abs(court.x-living.x-living.width)<0.001;
      const span=beside?court.height:court.width;
      if(Math.abs(span-seam)>0.001)continue;
      const x=court.x-(beside && living.x<court.x?depth:0);
      const y=court.y-(!beside && living.y<court.y?depth:0);
      const w=court.width+(beside?depth:0),h=court.height+(beside?0:depth);
      if(floor.doors.some(d=>{
        const pad=d.width/2+100;
        return d.position.x>=x-pad && d.position.x<=x+w+pad && d.position.y>=y-pad && d.position.y<=y+h+pad;
      }))continue;
      const cut=rectRing(x,y,w,h);
      const box=fromMulti(clip.union([cut]));
      const inside=fromMulti(clip.difference([ring(living.boundary)],[cut]));
      if(!inside||!box)continue;
      const next=reshapeRoom(living,inside), voidRoom=reshapeRoom(court,box);
      if(Math.abs(next.area+voidRoom.area-living.area-court.area)>0.001 ||
        next.area>48e6 || next.area<16e6 || orientedDimensions(inside).shortDim<3000)continue;
      changes.set(living.id,next);
      changes.set(court.id,voidRoom);
      break;
    }
  }
  if(!changes.size || !doorsStillFit(floor,changes))return floor;
  return refitRoomBoundaries(floor,floor.rooms.map(r=>changes.get(r.id)??r))??floor;
}
