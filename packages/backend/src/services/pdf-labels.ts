import { inscribedFurnishingBox, localFurnitureSize, type Floor, type Room } from '@ai-floor-planner/core';
import { roomAnnotation } from '@ai-floor-planner/geometry-engine';

type Rect = { x: number; y: number; w: number; h: number };

export function fixtureOutline(item: NonNullable<Floor['furniture']>[number]) {
  const { width, depth } = localFurnitureSize(item);
  const a = ((item.rotationDeg ?? 0) * Math.PI) / 180;
  const cx = item.xMm + item.widthMm / 2,
    cy = item.yMm + item.depthMm / 2;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) => ({
    x: cx + ((x! * width) / 2) * Math.cos(a) - ((y! * depth) / 2) * Math.sin(a),
    y: cy + ((x! * width) / 2) * Math.sin(a) + ((y! * depth) / 2) * Math.cos(a),
  }));
}

// Reserve the complete label block. Search inside the room's clear rectangle,
// using the same oriented footprints that will actually be stroked in the PDF.
export function printAnnotation(room: Room, floor: Floor, includeFurniture: boolean) {
  const label = roomAnnotation(room);
  const base = { ...label, congested: false, keyCenter: label.center };
  if (!includeFurniture) return base;
  const occupied: Rect[] = [];
  for (const item of floor.furniture ?? []) {
    if (item.roomId !== room.id) continue;
    const footprint = fixtureOutline(item);
    const xs = footprint.map((p) => p.x),
      ys = footprint.map((p) => p.y);
    const x = Math.min(...xs),
      y = Math.min(...ys);
    occupied.push({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y });
  }
  if (!occupied.length) return base;
  const slot = inscribedFurnishingBox(room.boundary);
  if (!slot) return base;
  let w = label.box.width + 100,
    h = label.height * (1.65 * (label.lines.length - 1) + 1.3) + 100;
  const left = slot.minX + w / 2 + 125,
    right = slot.maxX - w / 2 - 125;
  const low = slot.minY + h / 2 + 125,
    high = slot.maxY - h / 2 - 125;
  if (right < left || high < low) return base;
  const doors = floor.doors.filter((d) => d.connectsRooms.includes(room.id));
  function cost(x: number, y: number) {
    let overlap = 0;
    for (const o of occupied) {
      const dx = Math.max(0, Math.min(x + w / 2, o.x + o.w) - Math.max(x - w / 2, o.x));
      const dy = Math.max(0, Math.min(y + h / 2, o.y + o.h) - Math.max(y - h / 2, o.y));
      overlap += dx * dy;
    }
    const swing = doors.some(
      (d) =>
        Math.hypot(
          Math.max(0, Math.abs(d.position.x - x) - w / 2),
          Math.max(0, Math.abs(d.position.y - y) - h / 2),
        ) < d.width,
    );
    return overlap + (swing ? w * h * 0.1 : 0) + Math.hypot(x - label.center.x, y - label.center.y) * 0.005;
  }
  let best = cost(label.center.x, label.center.y);
  if (best === 0) return base;
  let center = label.center;
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++) {
      const x = left + ((right - left) * i) / 12,
        y = low + ((high - low) * j) / 12;
      const score = cost(x, y);
      if (score < best) {
        best = score;
        center = { x, y };
      }
    }
  const congested = occupied.some(
    (o) =>
      center.x + w / 2 > o.x &&
      center.x - w / 2 < o.x + o.w &&
      center.y + h / 2 > o.y &&
      center.y - h / 2 < o.y + o.h,
  );
  let keyCenter = label.center;
  if (congested) {
    w = h = 620;
    let keyCost = cost(keyCenter.x, keyCenter.y);
    for (let i = 0; i <= 12; i++)
      for (let j = 0; j <= 12; j++) {
        const x = slot.minX + 430 + ((slot.maxX - slot.minX - 860) * i) / 12;
        const y = slot.minY + 430 + ((slot.maxY - slot.minY - 860) * j) / 12;
        if (slot.maxX - slot.minX < 860 || slot.maxY - slot.minY < 860) continue;
        const score = cost(x, y);
        if (score < keyCost) {
          keyCost = score;
          keyCenter = { x, y };
        }
      }
  }
  return {
    ...label,
    center,
    keyCenter,
    congested,
    box: { ...label.box, x: center.x - label.box.width / 2, y: center.y - label.box.height / 2 },
  };
}
