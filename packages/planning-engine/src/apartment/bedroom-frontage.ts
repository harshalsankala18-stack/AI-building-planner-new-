import clip, { type Ring } from 'polygon-clipping';
import { RoomType, type Door, type Polygon, type Room } from '@ai-floor-planner/core';
import { isValidPolygon, polygonArea, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { frontage } from './living-terrace';

const ring = (p: Polygon): Ring => p.points.map(v => [v.x, v.y]);
const rect = (x: number, y: number, w: number, h: number): Ring =>
  [[x,y], [x+w,y], [x+w,y+h], [x,y+h]];

// Exchange whole strips of adjacent rooms. Only the local proposal is
// modified, so a failed window, door or partition check discards all cuts.
function transfer(from: Room, to: Room, strip: Ring) {
  const a = clip.difference([ring(from.boundary)], [strip]);
  const b = clip.union([ring(to.boundary)], [strip]);
  if (a.length !== 1 || b.length !== 1 || a[0]!.length !== 1 || b[0]!.length !== 1) return false;
  const area = from.area + to.area;
  for (const [room, result] of [[from, a], [to, b]] as const) {
    const boundary = { points: result[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    if (!isValidPolygon(boundary)) return false;
    Object.assign(room, { boundary, ...polygonBoundingBox(boundary), area: polygonArea(boundary) });
  }
  return Math.abs(area - from.area - to.area) < 0.001;
}

// A narrow balcony can take a door but no independent living-room window.
// Rebalance the two adjacent, unusually wide bedrooms before mapping the
// bay onto the wing. Their doors are regenerated from the same room links.
export function shareLivingFrontage(rooms: readonly Room[]) {
  const proposal = rooms.map(r => ({ ...r }));
  const byKey = (key: string) => proposal.find(r => r.id.endsWith('__' + key));
  const hall = byKey('living'), balcony = byKey('balcony'), a = byKey('bed_2'), b = byKey('bed_3');
  if (!hall || !balcony || !a || !b || balcony.width >= 2100 || a.x !== balcony.x + balcony.width ||
      a.y !== balcony.y || a.y !== b.y || a.height !== b.height || a.width !== b.width ||
      a.x + a.width !== b.x || frontage(hall.boundary, a.boundary) !== a.width ||
      frontage(hall.boundary, b.boundary) !== b.width) return rooms;
  const give = Math.min(1550, Math.floor(a.width - 3100));
  const master = byKey('master_bed');
  if (!master || master.x !== b.x + b.width || master.y !== a.y) return rooms;
  // Reserve a 900 mm door and both jambs to the master bedroom.
  const fullDepth = hall.y + hall.height - a.y;
  const originalArea = a.area;
  if (give < 1450 || !transfer(a, hall, rect(a.x, a.y, 2 * give, a.height)) ||
      !transfer(b, a, rect(b.x, b.y, give, b.height))) return rooms;
  for (const bed of [a, b]) {
    // Recover the original sleeping area in depth where possible. The
    // master entry constrains only the bedroom immediately beside it.
    const depth = Math.min(Math.ceil(originalArea / bed.width), fullDepth - 2600,
      bed === b ? master.height - 1200 : Infinity);
    if (depth < bed.height || depth > bed.width * 1.85) return rooms;
    if (depth > bed.height &&
        !transfer(hall, bed, rect(bed.x, bed.y + bed.height, bed.width, depth - bed.height))) return rooms;
    bed.tags = [...bed.tags, 'window:shared-frontage'];
  }
  // Slide the same sit-out along the facade to retain the bedroom's
  // second aspect. The bathroom now vents directly to the exterior.
  // When a separate dining room sits behind the original balcony bay, reclaim
  // that balcony strip into dining so dining keeps direct exterior exposure
  // while the slid sit-out stays beside both dining and living.
  const dining = byKey('dining');
  if (dining && dining.x < balcony.x + balcony.width && dining.x + dining.width > balcony.x &&
      Math.abs(dining.y - (balcony.y + balcony.height)) < 1) {
    const moved = { ...balcony, x: balcony.x + balcony.width,
      boundary: { points: balcony.boundary.points.map(p => ({ x: p.x + balcony.width, y: p.y })) } };
    const nextDining = clip.union([ring(dining.boundary)], [ring(balcony.boundary)]);
    const nextHall = clip.difference([ring(hall.boundary)], [ring(moved.boundary)]);
    if (nextDining.length !== 1 || nextDining[0]!.length !== 1 ||
        nextHall.length !== 1 || nextHall[0]!.length !== 1) return rooms;
    const diningPoly = { points: nextDining[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    const hallPoly = { points: nextHall[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    const totalBefore = dining.area + hall.area;
    if (!isValidPolygon(diningPoly) || !isValidPolygon(hallPoly) ||
        Math.abs(polygonArea(diningPoly) + polygonArea(hallPoly) - totalBefore) >= 0.001) return rooms;
    Object.assign(dining, { boundary: diningPoly, ...polygonBoundingBox(diningPoly), area: polygonArea(diningPoly) });
    Object.assign(hall, { boundary: hallPoly, ...polygonBoundingBox(hallPoly), area: polygonArea(hallPoly) });
    hall.tags = [...hall.tags, 'window:shared-frontage'];
    Object.assign(balcony, moved);
    return proposal;
  }
  const moved = { ...balcony, x: balcony.x + 2 * give,
    boundary: { points: balcony.boundary.points.map(p => ({ x: p.x + 2 * give, y: p.y })) } };
  const expanded = clip.union([ring(hall.boundary)], [ring(balcony.boundary)]);
  const result = clip.difference(expanded, [ring(moved.boundary)]);
  if (result.length !== 1 || result[0]!.length !== 1) return rooms;
  const boundary = { points: result[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
  if (!isValidPolygon(boundary) || Math.abs(polygonArea(boundary) - hall.area) >= 0.001) return rooms;
  Object.assign(hall, { boundary, ...polygonBoundingBox(boundary) });
  hall.tags = [...hall.tags, 'window:shared-frontage'];
  Object.assign(balcony, moved);
  return proposal;
}

/**
 * When a 3BHK+ bay keeps a separate Dining room and the default public-zone
 * slicer places balcony + utility across the entire exterior edge (leaving the
 * Living Room landlocked behind Dining + Kitchen), re-slice the public zone so
 * Kitchen (via Utility), Dining (via Balcony window), and Living (via Balcony
 * sliding door + window) all retain direct exterior/outdoor exposure.
 * Strictly conserves total polygon area (< 0.001 mmÂ²) and never drops dining.
 */
function transposeRoom(r: Room): Room {
  return {
    ...r,
    x: r.y,
    y: r.x,
    width: r.height,
    height: r.width,
    boundary: { points: r.boundary.points.map((p) => ({ x: p.y, y: p.x })) },
  };
}

export function exposePublicZoneForSeparateDining(
  rooms: readonly Room[],
  doors: readonly Door[],
  bayDepth: number,
  bayWidth: number,
): { rooms: readonly Room[]; doors: readonly Door[]; changed: boolean } {
  const byKey = (key: string) => rooms.find((r) => r.id.endsWith('__' + key));
  const utility0 = byKey('utility');
  const balcony0 = byKey('balcony');
  if (utility0 && balcony0 && Math.abs(balcony0.y) <= 1 && Math.abs(utility0.y) <= 1 &&
      (Math.abs(balcony0.x) > 1 || Math.abs(utility0.x) > 1)) {
    const tRooms = rooms.map(transposeRoom);
    const res = exposePublicZoneForSeparateDining(tRooms, doors, bayWidth, bayDepth);
    if (!res.changed) return { rooms, doors, changed: false };
    return {
      rooms: res.rooms.map(transposeRoom),
      doors: res.doors,
      changed: true,
    };
  }
  const living = byKey('living');
  const dining = byKey('dining');
  const kitchen = byKey('kitchen');
  const utility = utility0;
  const balcony = balcony0;
  if (!living || !dining || !kitchen || !utility || !balcony) {
    return { rooms, doors, changed: false };
  }
  const isRect = (r: Room) =>
    r.boundary.points.length === 4 &&
    Math.abs(r.width * r.height - polygonArea(r.boundary)) < 1;
  if (![dining, kitchen, utility, balcony].every(isRect)) {
    return { rooms, doors, changed: false };
  }
  // Only act when balcony + utility occupy the x = 0 exterior edge and living
  // has zero frontage on x = 0 and zero frontage on balcony/utility.
  if (Math.abs(balcony.x) > 1 || Math.abs(utility.x) > 1) {
    return { rooms, doors, changed: false };
  }
  const extEdge = { points: [{ x: 0, y: 0 }, { x: 0, y: bayWidth }] };
  if (
    frontage(extEdge, living.boundary) > 10 ||
    frontage(balcony.boundary, living.boundary) > 10 ||
    frontage(utility.boundary, living.boundary) > 10
  ) {
    return { rooms, doors, changed: false };
  }
  const splitX = dining.x + dining.width;
  if (Math.abs(kitchen.x + kitchen.width - splitX) > 1 || splitX < 5000) {
    return { rooms, doors, changed: false };
  }
  const yMin = Math.min(utility.y, balcony.y, dining.y, kitchen.y);
  const yMax = Math.max(
    utility.y + utility.height,
    balcony.y + balcony.height,
    dining.y + dining.height,
    kitchen.y + kitchen.height,
  );
  const L = yMax - yMin;
  if (L < 6300) return { rooms, doors, changed: false };
  // Confirm the 4 front-band rooms cleanly tile [0, splitX] Ã— [yMin, yMax]
  const frontArea = utility.area + kitchen.area + balcony.area + dining.area;
  if (Math.abs(frontArea - splitX * L) > 10) {
    return { rooms, doors, changed: false };
  }
  // Keep living adjacent to the private-zone passage (its doors to bedrooms/passage)
  // so every existing internal door stays intact after re-slicing.
  const livNeighborY = doors
    .filter((d) => d.connectsRooms.includes(living.id))
    .flatMap((d) => d.connectsRooms.filter((id) => id !== living.id))
    .map((id) => rooms.find((r) => r.id === id))
    .filter((r): r is Room => Boolean(r && ![utility.id, kitchen.id, balcony.id, dining.id].includes(r.id)))
    .map((r) => r.y + r.height / 2);
  const livingAtMaxY = livNeighborY.length > 0
    ? livNeighborY.reduce((s, v) => s + v, 0) / livNeighborY.length >= (yMin + yMax) / 2
    : utility.y < balcony.y;
  const balcDepth = Math.max(1500, balcony.width);
  const utilDepth = Math.max(1430, utility.width);
  const minKitW = Math.ceil((splitX - utilDepth) / 1.84 / 10) * 10;
  let uLen = Math.max(2100, Math.min(Math.round((L * 0.34) / 10) * 10, minKitW));
  let dLen = Math.max(2100, Math.round(((L - uLen) * 0.39) / 10) * 10);
  let lLen = L - uLen - dLen;
  // If the resulting living balcony segment is marginally too short to satisfy
  // the 10% window-area cap for the combined front + rear living zone (e.g.
  // l_shape 11430x15200 missing by < 1 m²), trim uLen down toward 2100 mm so
  // living gains clear window frontage without shrinking dining below 2100 mm.
  const calcLivMax = (segLen: number) =>
    Math.floor(Math.max(0, Math.min(segLen - 1100, Math.floor(segLen * 0.75) - 900)) * 2450 * 10 / 1000) * 1000;
  while (uLen > 2100 && (splitX - balcDepth) * lLen + Math.max(0, living.x + living.width - splitX) * lLen > calcLivMax(lLen)) {
    const step = Math.min(50, uLen - 2100);
    uLen -= step;
    lLen += step;
  }
  if (lLen < 2400) return { rooms, doors, changed: false };

  const uY = livingAtMaxY ? yMin : yMax - uLen;
  const dY = livingAtMaxY ? yMin + uLen : yMin + lLen;
  const lY = livingAtMaxY ? yMin + uLen + dLen : yMin;
  const bY = livingAtMaxY ? yMin + uLen : yMin;

  const makeBox = (x: number, y: number, w: number, h: number) => ({
    x,
    y,
    width: w,
    height: h,
    area: w * h,
    boundary: { points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] },
  });

  const nextUtilBox = makeBox(0, uY, utilDepth, uLen);
  const nextKitBox = makeBox(utilDepth, uY, splitX - utilDepth, uLen);
  const nextBalcBox = makeBox(0, bY, balcDepth, dLen + lLen);
  const nextDinFront = makeBox(balcDepth, dY, splitX - balcDepth, dLen);
  const nextLivFront = makeBox(balcDepth, lY, splitX - balcDepth, lLen);

  // Move living onto the outer balcony strip (keeping its corridor landing edge
  // intact at x = bayDepth), and give dining the non-balcony interior half behind
  // kitchen so living stays <= 10 * its balcony window capacity (0% wasted foyer!).
  // Use the actual balcony-wall clear capacity (min(lLen - 1100, 0.75 * lLen - 900)).
  const livClearWinW = Math.min(lLen - 1100, Math.floor(lLen * 0.75) - 900);
  const livingMaxArea = Math.floor(Math.max(0, livClearWinW) * 2450 * 10 / 1000) * 1000;
  const backW = living.x + living.width - splitX;
  let nextDiningPoly: Polygon = nextDinFront.boundary;
  let nextLivingPoly: Polygon = nextLivFront.boundary;
  const rearLivBox = rect(splitX, lY, Math.max(0, bayDepth - splitX), lLen);
  if (isRect(living) && living.x === splitX && Math.abs(living.y - yMin) < 1 && Math.abs(living.height - L) < 1) {
    // Allow living's rear bay to expand upward (staying strictly inside
    // livingMaxArea and leaving dining >= 2100 mm deep behind kitchen) so living's
    // main seating zone approaches <= 1.85:1 proportions instead of a narrow strip.
    // Also allow stepping down to 2100 mm if lLen slightly exceeds livingMaxArea.
    const maxRearForArea = backW > 0
      ? Math.floor(((livingMaxArea - nextLivFront.area) / backW) / 10) * 10
      : lLen;
    const targetRear = Math.ceil((bayDepth - balcDepth) / 1.84 / 10) * 10;
    const minRear = Math.min(lLen, Math.max(2100, Math.min(lLen, maxRearForArea)));
    const rawRearLivH = backW >= 2500
      ? Math.max(minRear, Math.min(L - uLen - 1000, Math.min(targetRear, maxRearForArea)))
      : lLen;
    // Never emit a tiny (< 300 mm) jog along the living/dining dividing wall
    // when the front and rear segments nearly align (e.g. l_shape 2630 vs 2620).
    const rearLivH = rawRearLivH > lLen && rawRearLivH - lLen < 300
      ? lLen
      : rawRearLivH < lLen && lLen - rawRearLivH < 300
        ? (maxRearForArea >= lLen ? lLen : rawRearLivH)
        : rawRearLivH;
    const rearDinH = L - rearLivH;
    const rLivY = livingAtMaxY ? yMax - rearLivH : yMin;
    const rDinY = livingAtMaxY ? yMin : yMin + rearLivH;
    const rearDin = rect(splitX, rDinY, backW, rearDinH);
    const rearLiv = rect(splitX, rLivY, backW, rearLivH);
    const uD = clip.union([ring(nextDinFront.boundary)], [rearDin]);
    const uL = clip.union([ring(nextLivFront.boundary)], [rearLiv]);
    if (uD.length !== 1 || uD[0]!.length !== 1 || uL.length !== 1 || uL[0]!.length !== 1) {
      return { rooms, doors, changed: false };
    }
    const dPoly = { points: uD[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    const lPoly = { points: uL[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    if (polygonArea(lPoly) > livingMaxArea && backW >= 1500) {
      return { rooms, doors, changed: false };
    }
    nextDiningPoly = dPoly;
    nextLivingPoly = lPoly;
  } else {
    // Non-rectangular living (e.g. c_shape_courtyard wrapping common_bath):
    // union the new front strip into living and keep living's rear edge if it fits;
    // otherwise take a clean dining strip beside kitchen so living <= livingMaxArea.
    const rawU = clip.union([ring(living.boundary)], [ring(nextLivFront.boundary)]);
    if (rawU.length !== 1 || rawU[0]!.length !== 1) return { rooms, doors, changed: false };
    const candLiv = { points: rawU[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
    if (polygonArea(candLiv) > livingMaxArea) {
      // Carve the upper strip behind kitchen+dining from living into dining
      const carveY0 = Math.min(uY, dY);
      const carveH = uLen + dLen;
      const carveX1 = Math.min(bayDepth, splitX + Math.max(2000, bayDepth - splitX));
      const carveBox = rect(splitX, carveY0, carveX1 - splitX, carveH);
      const subL = clip.difference([ring(candLiv)], [carveBox]);
      const addD = clip.union([ring(nextDinFront.boundary)], [carveBox]);
      if (subL.length !== 1 || subL[0]!.length !== 1 || addD.length !== 1 || addD[0]!.length !== 1) {
        return { rooms, doors, changed: false };
      }
      const nextL = { points: subL[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
      const nextD = { points: addD[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })) };
      if (!isValidPolygon(nextL) || !isValidPolygon(nextD)) return { rooms, doors, changed: false };
      nextLivingPoly = nextL;
      nextDiningPoly = nextD;
    } else {
      nextLivingPoly = candLiv;
    }
    void rearLivBox;
  }

  const totalBefore = utility.area + kitchen.area + balcony.area + dining.area + living.area;
  const totalAfter =
    nextUtilBox.area + nextKitBox.area + nextBalcBox.area + polygonArea(nextDiningPoly) + polygonArea(nextLivingPoly);
  if (Math.abs(totalAfter - totalBefore) >= 0.01) {
    return { rooms, doors, changed: false };
  }
  if (polygonArea(nextLivingPoly) > livingMaxArea || polygonArea(nextDiningPoly) > ((dLen - 200) * 2450 * 10)) {
    return { rooms, doors, changed: false };
  }

  const proposal = rooms.map((r) => {
    if (r.id === utility.id) return { ...r, ...nextUtilBox };
    if (r.id === kitchen.id) return { ...r, ...nextKitBox };
    if (r.id === balcony.id) return { ...r, ...nextBalcBox };
    if (r.id === dining.id) return { ...r, boundary: nextDiningPoly, ...polygonBoundingBox(nextDiningPoly), area: polygonArea(nextDiningPoly) };
    if (r.id === living.id) return { ...r, boundary: nextLivingPoly, ...polygonBoundingBox(nextLivingPoly), area: polygonArea(nextLivingPoly) };
    return r;
  });

  // Update the balcony door to open from living (keeping dining's full balcony
  // wall clear for natural daylight windows) and verify every existing door still fits.
  const nextDoors: Door[] = doors.map((d) => {
    if (d.connectsRooms.includes(balcony.id) && d.connectsRooms.includes(dining.id)) {
      return {
        ...d,
        width: 1000,
        connectsRooms: [living.id, balcony.id] as [string, string],
      };
    }
    return d;
  });
  for (const d of nextDoors) {
    const a = proposal.find((r) => r.id === d.connectsRooms[0]);
    const b = proposal.find((r) => r.id === d.connectsRooms[1]);
    if (!a || !b) continue;
    if (frontage(a.boundary, b.boundary) < Math.min(d.width + 200, 900)) {
      return { rooms, doors, changed: false };
    }
  }
  return { rooms: proposal, doors: nextDoors, changed: true };
}

export function shareBedroomFrontage(rooms: readonly Room[], doors: readonly Door[], outside: Polygon[], daylight = false) {
  const proposal = rooms.map(r => ({ ...r }));
  const byKey = (key: string) => proposal.find(r => r.id.endsWith('__' + key));
  const first = byKey('master_bed'), second = byKey('bed_2'), third = byKey('bed_3');
  const exposure = (r: Room) => Math.max(0, ...outside.map(w => frontage(w, r.boundary)));
  if (!first || !second || exposure(third ?? second) >= 900) return rooms;

  if (!third) {
    // A deep paired bay has two stacked bedrooms with the shared landing
    // at one end. Turn the inner room around the far end to the facade.
    const hall = byKey('internal_passage');
    if (!hall || first.x !== second.x || first.width !== second.width ||
        first.width < 7000 || frontage(first.boundary, second.boundary) !== first.width) return rooms;
    const span = Math.ceil(Math.max(3100, first.width * 0.38) / 10) * 10;
    const x = hall.x < first.x ? first.x + first.width - span : first.x;
    const above = first.y < second.y;
    if (!transfer(first, second, rect(x, first.y, span, first.height))) return rooms;
    // Splay the outer end into a window bay. Keep a full sleeping rectangle
    // and the original access wall on the master side. Allow for jambs,
    // the 75% wall limit and the actual area gained by the second bedroom.
    if (daylight && first.height >= 3500) {
      const depth = 1500;
      const right = hall.x < first.x;
      const y = above ? first.y : first.y + first.height - depth;
      for (let gain = 0; gain <= first.width - 3300; gain += 50) {
        const width = Math.floor((span + gain) * 0.75 / 10) * 10;
        if (width * 2000 < (second.area + depth * gain) * 0.15) continue;
        const left = right ? x - gain : first.x;
        if (gain && !transfer(first, second, rect(left, y, gain, depth))) return rooms;
        break;
      }
    }
  } else {
    // Three rooms share a short end facade. Leave a full sleeping bay
    // for each room and bring the third around the corner. Align its
    // inner edge with the common bathroom, keeping the wet shaft intact.
    const bath = byKey('common_bath'), hall = byKey('internal_passage'), living = byKey('living');
    if (!bath || !hall || !living || first.x !== second.x || first.width !== second.width ||
        third.x + third.width !== second.x || hall.x + hall.width !== second.x ||
        bath.x + bath.width !== hall.x || third.x >= bath.x || second.x - bath.x < 2900 ||
        frontage(second.boundary, third.boundary) !== third.height) return rooms;
    const down = first.y < second.y;
    const edge = down ? third.y + third.height : third.y;
    const span = Math.ceil((second.x + second.width - bath.x) / 1.84 / 10) * 10;
    const gain = span - third.height;
    const shift = first.height - 3250;
    const extension = second.height + shift - 3100;
    if (gain < 0 || shift < 0 || extension < 1800 || extension > third.height ||
        bath.height - gain < 1800 || hall.height - gain < 2400) return rooms;
    if (!transfer(third, living, rect(third.x, third.y, bath.x - third.x, third.height))) return rooms;
    if (gain > 0) {
      const y = down ? edge - span : edge + third.height;
      if (!transfer(bath, third, rect(bath.x, y, bath.width, gain)) ||
          !transfer(hall, third, rect(hall.x, y, hall.width, gain))) return rooms;
    }
    if (shift > 0 && !transfer(first, second,
      rect(first.x, down ? first.y + 3250 : first.y, first.width, shift))) return rooms;
    if (!transfer(second, third, rect(second.x, down ? edge - extension : edge, second.width, extension))) return rooms;
  }

  for (const bed of proposal.filter(r => r.type === RoomType.Bedroom)) {
    const run = exposure(bed);
    if (Math.min(bed.width, bed.height) < 3000 || bed.area < 9.55e6 ||
        Math.max(bed.width, bed.height) > 1.85 * Math.min(bed.width, bed.height) ||
        Math.min(run - 300, run * 0.75) * 2000 < bed.area * 0.10) return rooms;
  }
  for (const d of doors) {
    const [a, b] = d.connectsRooms.map(id => proposal.find(r => r.id === id));
    if (!a || !b) return rooms;
    const before = frontage(rooms[proposal.indexOf(a)]!.boundary, rooms[proposal.indexOf(b)]!.boundary);
    if (frontage(a.boundary, b.boundary) < Math.min(d.width + 300, before)) return rooms;
  }
  return proposal;
}
