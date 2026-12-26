/**
 * Phase 3 — deterministic coordinated MEP synthesis.
 *
 * Produces a drafting-level `CoordinatedMepEngineeringPlan` for a generated
 * building: electrical (M-ELEC), plumbing & vertical stacks (M-PLUMB),
 * reflected ceiling (A-CEIL), fire safety (F-FIRE) and cantilever balcony
 * framing (S-BEAM-CANTILEVER). It reads canonical geometry only and never
 * mutates it, so planar area conservation is untouched.
 *
 * Every element is a coordination proposal for professional review, not a
 * certified engineering design.
 */
import {
  RoomType,
  DoorType,
  type Building,
  type CantileverBeam,
  type CeilingZone,
  type CoordinatedMepEngineeringPlan,
  type Door,
  type Floor,
  type FloorMepEngineeringPlan,
  type MepRun,
  type MepSymbol,
  type MepSymbolKind,
  type Point,
  type Polygon,
  type Room,
  type Wall,
} from '@ai-floor-planner/core';
import { columnFootprint, orientedDimensions, polygonArea, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { PLUMB_SHAFT_MIN, serviceStackSites, type ServiceStackSite } from './service-stack-placement';
import { bordersDuct, ductServes, siteDuct } from './washroom-ducts';

export { PLUMB_SHAFT_MIN };

interface Box { x: number; y: number; w: number; h: number }

const ELECTRICAL_KINDS = new Set<MepSymbolKind>([
  'DB', 'LT_PANEL', 'ES', 'FAN', 'DL', 'PL', 'BL', 'SB', 'SB_2WAY', 'SOCKET_6A', 'SOCKET_16A', 'TV_DATA', 'GY', 'EF', 'AC_IDU', 'AC_ODU',
]);
const PLUMBING_KINDS = new Set<MepSymbolKind>([
  'PLUMB_SHAFT', 'FT', 'NT', 'WC', 'WB', 'SH', 'KS', 'WM', 'RWP', 'UGWT', 'OHT', 'IC', 'GT',
]);

const LABELS: Readonly<Record<MepSymbolKind, string>> = {
  DB: 'DB', LT_PANEL: 'LT', ES: 'ES', FAN: 'CF', DL: 'CL', PL: 'PL', BL: 'BL',
  SB: 'SB', SB_2WAY: '2W-SB', SOCKET_6A: '6A', SOCKET_16A: '16A', TV_DATA: 'TV', GY: 'GY', EF: 'EF',
  AC_IDU: 'AC', AC_ODU: 'ODU', PLUMB_SHAFT: 'PS', FT: 'FT', NT: 'NT',
  WC: 'WC', WB: 'WB', SH: 'SH', KS: 'KS', WM: 'WM', RWP: 'RWP', UGWT: 'UGWT', OHT: 'OHT', IC: 'IC', GT: 'GT',
  FHR: 'FHR', FHR_HR: 'FHR-HR', FACP: 'FACP', SD: 'SD', HD: 'HD', EXIT_SIGN: 'EXIT', SPRINKLER: 'SPK',
  FE: 'FE',
};

export const COVE_INSET_MM = 450;
export const CEILING_GRID_MM = 600;
export const SPRINKLER_SPACING_MM = 3000;
export const SWITCH_OFFSET_FROM_FRAME_MM = 150;

const r10 = (v: number) => Math.round(v / 10) * 10;

export function roomBox(room: Room): Box {
  const pts = room.boundary?.points ?? [];
  if (!pts.length) return { x: room.x, y: room.y, w: room.width, h: room.height };
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

const center = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inside = (b: Box, p: Point, tol = 0) => p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol;
const rectOutline = (b: Box): Point[] => [
  { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h },
];

const isLivingLike = (r: Room) => [RoomType.Living, RoomType.Dining, RoomType.FamilyLiving, RoomType.Drawing].includes(r.type);
const isBedroom = (r: Room) => r.type === RoomType.Bedroom;
const isBath = (r: Room) => r.type === RoomType.Bathroom;
const isKitchen = (r: Room) => r.type === RoomType.Kitchen;
const isWetTrapRoom = (r: Room) => isBath(r) || r.type === RoomType.Utility || r.type === RoomType.Balcony;
const isCommonCirculation = (r: Room) =>
  !r.unitId && (r.type === RoomType.Corridor || r.type === RoomType.Foyer || r.architecturalRole === 'LIFT_LOBBY')
  && r.architecturalRole !== 'VEHICLE_AISLE';
const isStilt = (f: Floor) => f.floorUse === 'STILT_PARKING' || /STILT/i.test(f.name);
const isRoof = (f: Floor) => f.floorUse === 'ROOF' || /TERRACE|ROOF/i.test(f.name);
const isBasement = (f: Floor) => f.floorUse === 'BASEMENT' || f.level < 0 || /BASEMENT/i.test(f.name);
const isResidential = (f: Floor) => !isStilt(f) && !isRoof(f) && !isBasement(f) && f.rooms.length > 0;

function wallDir(w: Wall): Point {
  const dx = w.endPoint.x - w.startPoint.x, dy = w.endPoint.y - w.startPoint.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

/** Unit normal of a wall pointing into the given room box. */
function inwardNormal(w: Wall, b: Box): Point {
  const d = wallDir(w);
  const n = { x: -d.y, y: d.x };
  const mid = { x: (w.startPoint.x + w.endPoint.x) / 2, y: (w.startPoint.y + w.endPoint.y) / 2 };
  const c = center(b);
  return (c.x - mid.x) * n.x + (c.y - mid.y) * n.y >= 0 ? n : { x: -n.x, y: -n.y };
}

const wallRoomIds = (w: Wall): readonly string[] => (w as unknown as { roomIds?: readonly string[] }).roomIds ?? [];

function exteriorWalls(floor: Floor, room: Room): Wall[] {
  return floor.walls.filter(w => {
    const ids = wallRoomIds(w);
    return ids.includes(room.id) && (w.wallUse === 'EXTERNAL' || ids.length === 1) && Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y) >= 1200;
  });
}

class FloorBuilder {
  readonly symbols: MepSymbol[] = [];
  readonly runs: MepRun[] = [];
  readonly ceilings: CeilingZone[] = [];
  readonly cantileverBeams: CantileverBeam[] = [];
  private n = 0;
  constructor(readonly floor: Floor, readonly legacy: boolean) {}
  id(prefix: string) { return `${this.floor.id}::mep_${prefix}_${++this.n}`; }
  sym(kind: MepSymbolKind, position: Point, extra: Partial<MepSymbol> = {}): MepSymbol {
    const discipline = ELECTRICAL_KINDS.has(kind) ? 'ELECTRICAL' : PLUMBING_KINDS.has(kind) ? 'PLUMBING' : 'FIRE';
    const layer = discipline === 'ELECTRICAL' ? 'M-ELEC-SYMB' : discipline === 'PLUMBING' ? 'M-PLUMB-FIXT' : 'F-FIRE-SYMB';
    const s: MepSymbol = {
      id: this.id(kind.toLowerCase()), kind, discipline, layer,
      position: kind === 'PLUMB_SHAFT' && !this.legacy ? position : { x: r10(position.x), y: r10(position.y) },
      label: LABELS[kind], ...extra,
    };
    this.symbols.push(s);
    return s;
  }
  run(kind: MepRun['kind'], points: Point[], extra: Partial<MepRun> = {}, stack?: Point): void {
    if (points.length < 2) return;
    const isElectrical = kind === 'WIRING_LOOP' || kind === 'WIRING_POWER' || kind === 'WIRING_AC';
    const isFire = kind === 'FIRE_PIPE' || kind === 'FIRE_EGRESS';
    const discipline = isElectrical ? 'ELECTRICAL' : isFire ? 'FIRE' : 'PLUMBING';
    const layer = isElectrical
      ? 'M-ELEC-WIRE'
      : kind === 'FIRE_PIPE'
        ? 'F-FIRE-PIPE'
        : kind === 'FIRE_EGRESS'
          ? 'F-FIRE-EGRESS'
          : 'M-PLUMB-PIPE';
    // Preserve the precise stack centre on the terminal point AND its collinear
    // orthogonal leg so zero 10 mm grid snap drift ever breaks stack coincidence.
    const snapped = points.map((p, idx) => {
      if (this.legacy || !stack) {
        return { x: r10(p.x), y: r10(p.y) };
      }
      if (idx === points.length - 1 && Math.hypot(p.x - stack.x, p.y - stack.y) <= 10) {
        return { x: stack.x, y: stack.y };
      }
      return {
        x: Math.abs(stack.x - p.x) < 1e-6 ? stack.x : r10(p.x),
        y: Math.abs(stack.y - p.y) < 1e-6 ? stack.y : r10(p.y),
      };
    });
    if (!this.legacy && stack && snapped.length >= 2) {
      const last = snapped[snapped.length - 1]!;
      const prev = snapped[snapped.length - 2]!;
      if (last.x === stack.x && last.y === stack.y) {
        const origLast = points[points.length - 1]!;
        const origPrev = points[points.length - 2]!;
        if (Math.abs(origLast.x - origPrev.x) < 1e-3 && Math.abs(origLast.y - origPrev.y) >= 1e-3) {
          snapped[snapped.length - 2] = { x: stack.x, y: prev.y };
        } else if (Math.abs(origLast.y - origPrev.y) < 1e-3 && Math.abs(origLast.x - origPrev.x) >= 1e-3) {
          snapped[snapped.length - 2] = { x: prev.x, y: stack.y };
        }
      }
    }
    this.runs.push({
      id: this.id(kind.toLowerCase()), kind,
      discipline,
      layer,
      points: snapped,
      ...(kind === 'SP'
        ? { diameterMm: 110, label: extra.label ?? 'Ø110 SOIL' }
        : kind === 'WP'
          ? { diameterMm: 75, label: extra.label ?? 'Ø75 WASTE' }
          : kind === 'RWP_PIPE'
            ? { diameterMm: 100, label: extra.label ?? 'Ø100 RWP' }
            : kind === 'CWS'
              ? { diameterMm: 20, label: extra.label ?? 'Ø20 CWS' }
              : kind === 'HWS'
                ? { diameterMm: 20, label: extra.label ?? 'Ø20 HWS' }
                : kind === 'FIRE_PIPE'
                  ? { diameterMm: 100 }
                  : {}),
      ...extra,
    });
  }
  build(): FloorMepEngineeringPlan {
    return { floorId: this.floor.id, floorLevel: this.floor.level, symbols: this.symbols, runs: this.runs, ceilings: this.ceilings, cantileverBeams: this.cantileverBeams };
  }
}

/** Switchboard 150 mm beyond the door frame on the handle side, inside the room. */
function switchboardForDoor(floor: Floor, door: Door, room: Room): Point | null {
  const wall = floor.walls.find(w => w.id === door.wallId);
  if (!wall) return null;
  const b = roomBox(room);
  const d = wallDir(wall);
  const n = inwardNormal(wall, b);
  const along = door.width / 2 + SWITCH_OFFSET_FROM_FRAME_MM;
  for (const sgn of [1, -1]) {
    const p = { x: door.position.x + d.x * along * sgn + n.x * 100, y: door.position.y + d.y * along * sgn + n.y * 100 };
    if (inside(b, p)) return p;
  }
  return null;
}

function clampInsideDuct(d: Box, b: Box, sw: number, sh: number): Box {
  const maxX = Math.max(d.x, d.x + d.w - sw);
  const maxY = Math.max(d.y, d.y + d.h - sh);
  let sx = Math.max(d.x, Math.min(maxX, b.x));
  let sy = Math.max(d.y, Math.min(maxY, d.y + d.h <= b.y + 20 ? maxY : b.y + b.h <= d.y + 20 ? d.y : b.y));
  const rx = r10(sx);
  const ry = r10(sy);
  sx = rx >= d.x && rx + sw <= d.x + d.w ? rx : Math.min(maxX, Math.max(d.x, Math.ceil(d.x)));
  sy = ry >= d.y && ry + sh <= d.y + d.h ? ry : Math.min(maxY, Math.max(d.y, Math.ceil(d.y)));
  return { x: sx, y: sy, w: sw, h: sh };
}

function findAdjacentDuctRoom(floor: Floor, bath: Room): Room | undefined {
  const b = roomBox(bath);
  const candidates = floor.rooms.filter(
    (r) =>
      r.id !== bath.id &&
      (r.type === RoomType.ServiceShaft ||
        r.architecturalRole === 'SERVICE_SHAFT' ||
        r.type === RoomType.OTS ||
        r.architecturalRole === 'OPEN_TO_SKY_VOID'),
  );
  let best: Room | undefined;
  let bestScore = -1;
  for (const cand of candidates) {
    const d = roomBox(cand);
    const xOv = Math.min(b.x + b.w, d.x + d.w) - Math.max(b.x, d.x);
    const yOv = Math.min(b.y + b.h, d.y + d.h) - Math.max(b.y, d.y);
    const horizEdge = xOv >= 200 && (Math.abs(d.y + d.h - b.y) <= 25 || Math.abs(b.y + b.h - d.y) <= 25);
    const vertEdge = yOv >= 200 && (Math.abs(d.x + d.w - b.x) <= 25 || Math.abs(b.x + b.w - d.x) <= 25);
    const overlaps = xOv >= 200 && yOv >= 200;
    if (!horizEdge && !vertEdge && !overlaps) continue;
    const isServiceShaft = cand.type === RoomType.ServiceShaft || cand.architecturalRole === 'SERVICE_SHAFT';
    const fitsMinShaft =
      (d.w >= PLUMB_SHAFT_MIN.depthMm && d.h >= PLUMB_SHAFT_MIN.widthMm) ||
      (d.w >= PLUMB_SHAFT_MIN.widthMm && d.h >= PLUMB_SHAFT_MIN.depthMm);
    const sameUnit = Boolean(bath.unitId && cand.unitId === bath.unitId);
    const edgeLen = Math.max(horizEdge ? xOv : 0, vertEdge ? yOv : 0);
    const score =
      (isServiceShaft ? 1_000_000 : 0) +
      (fitsMinShaft ? 100_000 : 0) +
      (sameUnit ? 10_000 : 0) +
      edgeLen;
    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best;
}

/**
 * Plumbing shaft location for a bathroom: prefer placing the shaft inside an adjacent
 * engineered SERVICE_SHAFT/duct cutout so floor slabs never obstruct vertical risers;
 * falls back to the corner nearest an exterior or corridor wall when no duct room exists.
 */
function legacyShaftGeometryForBath(floor: Floor, bath: Room): { box: Box; boundary?: Polygon } {
  const b = roomBox(bath);
  const adjacentDuct = findAdjacentDuctRoom(floor, bath);
  if (adjacentDuct) {
    const d = roomBox(adjacentDuct);
    const wide = d.w >= d.h;
    const preferW = wide ? PLUMB_SHAFT_MIN.depthMm : PLUMB_SHAFT_MIN.widthMm;
    const preferH = wide ? PLUMB_SHAFT_MIN.widthMm : PLUMB_SHAFT_MIN.depthMm;
    if (d.w >= preferW && d.h >= preferH) {
      const box = clampInsideDuct(d, b, preferW, preferH);
      const polyArea = polygonArea(adjacentDuct.boundary);
      const dims = orientedDimensions(adjacentDuct.boundary);
      if (
        (adjacentDuct.type === RoomType.ServiceShaft || adjacentDuct.architecturalRole === 'SERVICE_SHAFT') &&
        polyArea >= PLUMB_SHAFT_MIN.widthMm * PLUMB_SHAFT_MIN.depthMm - 10 &&
        dims.shortDim >= 550 &&
        Math.abs(polyArea - d.w * d.h) > 500
      ) {
        // Rotated / polygonal service shaft: preserve its exact wing-aligned cutout polygon
        return { box: d, boundary: adjacentDuct.boundary };
      }
      return { box };
    }
    if (d.w >= preferH && d.h >= preferW) {
      const box = clampInsideDuct(d, b, preferH, preferW);
      const polyArea = polygonArea(adjacentDuct.boundary);
      const dims = orientedDimensions(adjacentDuct.boundary);
      if (
        (adjacentDuct.type === RoomType.ServiceShaft || adjacentDuct.architecturalRole === 'SERVICE_SHAFT') &&
        polyArea >= PLUMB_SHAFT_MIN.widthMm * PLUMB_SHAFT_MIN.depthMm - 10 &&
        dims.shortDim >= 550 &&
        Math.abs(polyArea - d.w * d.h) > 500
      ) {
        return { box: d, boundary: adjacentDuct.boundary };
      }
      return { box };
    }
    if (
      (adjacentDuct.type === RoomType.ServiceShaft || adjacentDuct.architecturalRole === 'SERVICE_SHAFT') &&
      polygonArea(adjacentDuct.boundary) >= PLUMB_SHAFT_MIN.widthMm * PLUMB_SHAFT_MIN.depthMm - 10 &&
      orientedDimensions(adjacentDuct.boundary).shortDim >= 550
    ) {
      return { box: d, boundary: adjacentDuct.boundary };
    }
  }
  return { box: unresolvedShaft(floor, bath) };
}

// Retain unmet demand as an explicit draft at the bathroom. No cutout is
// manufactured here. The vertical continuity gate must still check this site.
function unresolvedShaft(floor: Floor, bath: Room): Box {
  const b = roomBox(bath);
  const walls = floor.walls.filter(w => wallRoomIds(w).includes(bath.id));
  const ext = walls.find(w => w.wallUse === 'EXTERNAL' || wallRoomIds(w).length === 1)
    ?? walls.find(w => w.wallUse === 'COMMON_CORRIDOR' || w.wallUse === 'SHAFT')
    ?? walls[0];
  const w = PLUMB_SHAFT_MIN.widthMm, h = PLUMB_SHAFT_MIN.depthMm;
  if (!ext) return { x: b.x, y: b.y, w, h };
  const horizontal = Math.abs(ext.endPoint.y - ext.startPoint.y) < 1;
  const wy = ext.startPoint.y, wx = ext.startPoint.x;
  if (horizontal) {
    const top = Math.abs(wy - b.y) <= Math.abs(wy - (b.y + b.h));
    return { x: r10(b.x), y: r10(top ? b.y : b.y + b.h - w), w: h, h: w };
  }
  const left = Math.abs(wx - b.x) <= Math.abs(wx - (b.x + b.w));
  return { x: r10(left ? b.x : b.x + b.w - w), y: r10(b.y), w, h };
}

function synthesizeUnitElectrical(fb: FloorBuilder, floor: Floor, unitRooms: Room[], unitId: string): void {
  const roomIds = new Set(unitRooms.map(r => r.id));
  const entrance = floor.doors.find(d => {
    const [a, b] = d.connectsRooms;
    return (roomIds.has(a) && !roomIds.has(b)) || (roomIds.has(b) && !roomIds.has(a));
  });
  const entryRoom = entrance ? unitRooms.find(r => entrance.connectsRooms.includes(r.id)) : unitRooms.find(isLivingLike);
  let db: MepSymbol | undefined;
  if (entryRoom) {
    const b = roomBox(entryRoom);
    const sb = entrance ? switchboardForDoor(floor, entrance, entryRoom) : null;
    const base = sb ?? { x: b.x + 300, y: b.y + 300 };
    const c = center(b);
    const len = Math.hypot(c.x - base.x, c.y - base.y) || 1;
    const p = { x: base.x + ((c.x - base.x) / len) * 250, y: base.y + ((c.y - base.y) / len) * 250 };
    db = fb.sym('DB', inside(b, p) ? p : c, { roomId: entryRoom.id, unitId, label: 'DB (MAIN)' });
  }
  const fans: Point[] = [];
  const powerPts: Point[] = [];
  const acPts: Point[] = [];
  const bedrooms = unitRooms.filter(isBedroom);
  const master = bedrooms.find(r => /master/i.test(r.name)) ?? [...bedrooms].sort((a, b) => b.area - a.area)[0];
  for (const room of unitRooms) {
    const b = roomBox(room);
    const c = center(b);
    if (isLivingLike(room) || isBedroom(room)) {
      fb.sym('FAN', c, { roomId: room.id, unitId, label: 'CF' });
      fans.push(c);
      const off = Math.max(b.w, b.h) / 4;
      const horizontal = b.w >= b.h;
      fb.sym('DL', horizontal ? { x: c.x - off, y: c.y } : { x: c.x, y: c.y - off }, { roomId: room.id, unitId, label: 'CL' });
      fb.sym('DL', horizontal ? { x: c.x + off, y: c.y } : { x: c.x, y: c.y + off }, { roomId: room.id, unitId, label: 'CL' });
      if (room.type === RoomType.Dining) {
        fb.sym('PL', c, { roomId: room.id, unitId, label: 'PL' });
      }
      if (isLivingLike(room)) {
        const tvSock = { x: b.x + b.w * 0.5, y: b.y + Math.min(b.h - 200, 220) };
        fb.sym('SOCKET_16A', tvSock, { roomId: room.id, unitId, label: 'TV WALL 16A' });
        fb.sym('TV_DATA', { x: tvSock.x + 220, y: tvSock.y }, { roomId: room.id, unitId, label: 'TV/DATA' });
        fb.sym('SOCKET_6A', { x: b.x + 220, y: c.y }, { roomId: room.id, unitId, label: '6A SOFA' });
        powerPts.push(tvSock);
      }
      if (isBedroom(room)) {
        fb.sym('SOCKET_6A', { x: c.x - Math.min(b.w * 0.3, 600), y: b.y + 220 }, { roomId: room.id, unitId, label: '6A BED' });
        fb.sym('SOCKET_6A', { x: c.x + Math.min(b.w * 0.3, 600), y: b.y + 220 }, { roomId: room.id, unitId, label: '6A BED' });
        if (room === master) {
          fb.sym('TV_DATA', { x: c.x, y: b.y + b.h - 220 }, { roomId: room.id, unitId, label: 'TV/DATA' });
        }
      }
      for (const wall of exteriorWalls(floor, room).slice(0, 1)) {
        const mid = { x: (wall.startPoint.x + wall.endPoint.x) / 2, y: (wall.startPoint.y + wall.endPoint.y) / 2 };
        const n = inwardNormal(wall, b);
        const idu = { x: mid.x + n.x * 200, y: mid.y + n.y * 200 };
        fb.sym('AC_IDU', idu, { roomId: room.id, unitId, widthMm: 900, depthMm: 250 });
        fb.sym('AC_ODU', { x: mid.x - n.x * 450, y: mid.y - n.y * 450 }, { roomId: room.id, unitId, widthMm: 850, depthMm: 350 });
        acPts.push(idu);
      }
    }
    if (isBalconyLike(room) || room.type === RoomType.Utility) {
      fb.sym('BL', c, { roomId: room.id, unitId, label: 'BL' });
    }
    if (room === master) {
      const side = b.w >= b.h ? { x: 0, y: 1 } : { x: 1, y: 0 };
      const spread = Math.min(b.w, b.h) * 0.3;
      fb.sym('SB_2WAY', { x: c.x - side.x * spread, y: c.y - side.y * spread }, { roomId: room.id, unitId, label: '2W-SB L' });
      fb.sym('SB_2WAY', { x: c.x + side.x * spread, y: c.y + side.y * spread }, { roomId: room.id, unitId, label: '2W-SB R' });
    }
    if (isKitchen(room)) {
      fb.sym('DL', c, { roomId: room.id, unitId, label: 'CL' });
      fb.sym('EF', { x: b.x + b.w - 220, y: b.y + 220 }, { roomId: room.id, unitId, label: 'EF' });
      const labels = ['16A FRIDGE', '16A MICROWAVE', '16A HOB/CHIMNEY'];
      labels.forEach((label, i) => {
        const t = (i + 1) / (labels.length + 1);
        const pt = b.w >= b.h ? { x: b.x + b.w * t, y: b.y + 150 } : { x: b.x + 150, y: b.y + b.h * t };
        fb.sym('SOCKET_16A', pt, { roomId: room.id, unitId, label });
        powerPts.push(pt);
      });
    }
    if (room.type === RoomType.Utility) {
      const wmSock = { x: b.x + 250, y: c.y };
      fb.sym('SOCKET_16A', wmSock, { roomId: room.id, unitId, label: '16A WM' });
      powerPts.push(wmSock);
    }
    if (isBath(room)) {
      fb.sym('DL', c, { roomId: room.id, unitId, label: 'CL' });
      fb.sym('EF', { x: b.x + 240, y: b.y + 240 }, { roomId: room.id, unitId, label: 'EF' });
      const gyPt = { x: b.x + b.w - 300, y: b.y + 300 };
      fb.sym('GY', gyPt, { roomId: room.id, unitId, label: 'GY 16A' });
      powerPts.push(gyPt);
    }
    // Switchboards beside every hinged room entry door.
    for (const door of floor.doors.filter(d => d.connectsRooms.includes(room.id) && d.type !== DoorType.OpenPassage)) {
      if (isBalconyLike(room)) continue;
      const p = switchboardForDoor(floor, door, room);
      if (p) fb.sym('SB', p, { roomId: room.id, unitId, label: 'SB 6A' });
    }
  }
  if (db && fans.length) fb.run('WIRING_LOOP', [db.position, ...fans], { roomId: db.roomId, circuitId: 'C1-LT', label: 'C1-LT (Lighting)' });
  if (db && powerPts.length) fb.run('WIRING_POWER', [db.position, ...powerPts], { roomId: db.roomId, circuitId: 'C2-PWR', label: 'C2-PWR (16A Power)' });
  if (db && acPts.length) fb.run('WIRING_AC', [db.position, ...acPts], { roomId: db.roomId, circuitId: 'C3-AC', label: 'C3-AC (Split AC)' });
}

const isBalconyLike = (r: Room) => r.type === RoomType.Balcony;

function fixtureCentre(floor: Floor, room: Room, kind: string, fallback: Point, legacy = false): Point {
  const item = !legacy && floor.furniture?.find(i => i.roomId === room.id && i.kind === kind);
  if (!item || ![item.xMm,item.yMm,item.widthMm,item.depthMm].every(Number.isFinite)) return fallback;
  return {x:r10(item.xMm + item.widthMm / 2),y:r10(item.yMm + item.depthMm / 2)};
}

function wcCentre(floor: Floor, room: Room, legacy = false) {
  const b = roomBox(room);
  return fixtureCentre(floor,room,'wc_toilet',{x:b.x + b.w * 0.28, y:b.y + b.h - 400},legacy);
}

/** An elbow at the stack coordinate can leave the facade when a duct only
 * partly overlaps the bathroom. Cross a solid shared wall at its midpoint
 * and keep both turns inside the two rectangular footprints. */
function directBranch(floor: Floor, bath: Room, shaft: Box | undefined, stack: Point) {
  const duct = shaft && siteDuct(floor, shaft);
  const rectangular = (r: Room) => {
    const corners = rectOutline(roomBox(r));
    return corners.every(p => r.boundary.points.some(q => p.x === q.x && p.y === q.y)) &&
      r.boundary.points.length === 4;
  };
  if (!duct || !rectangular(duct) || !rectangular(bath)) return;
  const sides = floor.walls.filter(w => !w.hasOpening && w.roomIds.includes(duct.id) &&
    dist(w.startPoint, w.endPoint) >= 200);
  let wall = sides.find(w => w.roomIds.includes(bath.id));
  // A ventilator can occupy the middle of the only shared wall. Use a
  // solid jamb for the crossing, keeping the full opening in place.
  if (!wall) {
    const shared = floor.walls.find(w => w.hasOpening && w.roomIds.includes(bath.id) &&
      w.roomIds.includes(duct.id) && !floor.doors.some(d => d.wallId === w.id));
    if (shared) {
      const windows = floor.windows.filter(w => w.wallId === shared.id);
      const a = shared.startPoint, b = shared.endPoint;
      const axis = a.x === b.x ? 'y' : 'x';
      if (windows.length === 1 && (a.x === b.x || a.y === b.y)) {
        const win = windows[0]!, middle = win.position[axis];
        const spans = [[Math.min(a[axis],b[axis]),middle-win.width/2],
          [middle+win.width/2,Math.max(a[axis],b[axis])]] as const;
        const jamb = spans.find(([lo,hi]) => hi-lo >= 200);
        if (jamb) wall = {...shared,startPoint:{...a,[axis]:jamb[0]},endPoint:{...b,[axis]:jamb[1]}};
      }
    }
  }
  if (!wall && bath.unitId) {
    const indoor = sides.filter(w => w.roomIds.some(id => floor.rooms.some(r => r.id === id &&
      r.unitId === bath.unitId && !isBalconyLike(r) && r.type !== RoomType.Utility)));
    // Approach the duct normal to a solid wall. Keep the supply elbow on
    // the same side as the drain instead of turning outside the shaft.
    const aligned = indoor.find(({startPoint:a,endPoint:b}) => {
      const axis = a.x === b.x ? 'y' : 'x';
      return (a.x === b.x || a.y === b.y) && stack[axis] >= Math.min(a[axis],b[axis])+100 &&
        stack[axis] <= Math.max(a[axis],b[axis])-100;
    });
    const side = aligned ?? (duct.tags?.includes('shaft:serves:'+bath.unitId) &&
      !duct.tags.includes('shaft:west-landing') && !duct.tags.includes('shaft:outer-return') ? indoor[0] : undefined);
    if (side) {
      const vertical = side.startPoint.x === side.endPoint.x;
      return (p: Point) => [p, vertical ? {x:p.x,y:stack.y} : {x:stack.x,y:p.y}, stack];
    }
    // A return stack can sit beyond the end of the living room. In that
    // case turn again inside the shaft, clear of the balcony.
    if (duct.tags?.includes('shaft:west-landing') || duct.tags?.includes('shaft:outer-return')) wall = indoor[0];
  }
  if (!wall) return;
  const { startPoint: a, endPoint: b } = wall;
  const vertical = a.x === b.x;
  if (!vertical && a.y !== b.y) return;
  const crossing = r10(vertical ? (a.y + b.y) / 2 : (a.x + b.x) / 2);
  return (p: Point) => {
    const turn = (q: Point) => vertical ? {x:q.x, y:crossing} : {x:crossing, y:q.y};
    return [p, turn(p), turn(stack), stack].filter((q,i,ps) => !i || dist(ps[i-1]!,q) > 0);
  };
}

// For the split north-entry core the risers meet vertical walls. Keep
// the final wall crossing and stack elbow, but turn on the dwelling side
// before hitting a column. Only consider monotone, equal-length paths.
function bathBranch(floor: Floor, bath: Room, shaft: Box | undefined, stack: Point) {
  const direct = directBranch(floor,bath,shaft,stack);
  if (!direct || !shaft || !bath.unitId || !floor.columns?.length ||
      !floor.rooms.some(r => r.tags?.includes('shaft:west-landing') || r.tags?.includes('shaft:outer-return'))) return direct;
  const duct = siteDuct(floor,shaft);
  if (!duct) return direct;
  const rooms = floor.rooms.filter(r => r.unitId === bath.unitId && (r.id===bath.id || r.type !== RoomType.Utility) && !isBalconyLike(r));
  const posts = floor.columns.map(c=>polygonBoundingBox(columnFootprint(c)));
  const margin = 60; // 55 mm soil pipe radius plus at most 5 mm of plotting snap
  const clear = (a:Point,b:Point) => !posts.some(c =>
    Math.min(a.x,b.x)<c.x+c.width+margin && Math.max(a.x,b.x)>c.x-margin &&
    Math.min(a.y,b.y)<c.y+c.height+margin && Math.max(a.y,b.y)>c.y-margin);
  const within = (a:Point,b:Point) => {
    const vertical = a.x === b.x;
    const d = vertical ? 'y' : 'x', k = vertical ? 'x' : 'y';
    const spans = rooms.filter(r => a[k]>=r[k] && a[k]<=r[k]+(vertical?r.width:r.height))
      .sort((u,v)=>u[d]-v[d]);
    let reach = Math.min(a[d],b[d]);
    for (const r of spans) if (r[d]<=reach) reach=Math.max(reach,r[d]+(vertical?r.height:r.width));
    return reach>=Math.max(a[d],b[d]);
  };
  const stations = (from:number,to:number,axis:'x'|'y') => {
    const values = new Set([from]);
    for (const c of posts) {
      const left = Math.floor((c[axis]-margin)/10)*10;
      const right = Math.ceil((c[axis]+(axis==='x'?c.width:c.height)+margin)/10)*10;
      for (const v of [left,right]) if ((v-from)*(v-to)<0) values.add(v);
    }
    return [...values].sort((a,b)=>Math.abs(a-from)-Math.abs(b-from));
  };
  return (source:Point) => {
    const p = {x:r10(source.x),y:r10(source.y)};
    const path = direct(p);
    if (path.every((q,i)=>!i || clear(path[i-1]!,q))) return path;
    const elbow = path.find((q,i)=>i>0 && q.x===stack.x && path[i-1]!.y===q.y);
    if (!elbow || !clear(elbow,stack)) return path;
    const edge = p.x<duct.x ? duct.x : duct.x+duct.width;
    const wall = {x:edge,y:elbow.y};
    const turns = stations(p.y,wall.y,'y');
    for (const x of stations(p.x,edge,'x')) {
      const turn = {x,y:wall.y};
      if (Math.abs(x-edge)<margin || !clear(turn,elbow) || !within(turn,wall)) continue;
      for (const y of turns) {
        const a = {x:p.x,y}, b = {x,y};
        if (!clear(p,a) || !clear(a,b) || !clear(b,turn) ||
            !within(p,a) || !within(a,b) || !within(b,turn)) continue;
        return [p,a,b,turn,elbow,stack].filter((v,i,ps)=>!i || dist(v,ps[i-1]!)>0);
      }
    }
    return path;
  };
}

function pointInOrOnPoly(p: Point, pts: readonly Point[]): boolean {
  if (pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const distLine = Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / len;
      if (
        distLine <= 2 &&
        p.x >= Math.min(a.x, b.x) - 2 && p.x <= Math.max(a.x, b.x) + 2 &&
        p.y >= Math.min(a.y, b.y) - 2 && p.y <= Math.max(a.y, b.y) + 2
      ) {
        return true;
      }
    }
    const xi = a.x, yi = a.y, xj = b.x, yj = b.y;
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isVoidOrOpenToSkyRoom(r: Room): boolean {
  if (r.architecturalRole === 'SERVICE_SHAFT' && r.spaceUse !== 'VOID' && !r.tags?.includes('recess:perimeter')) {
    return false;
  }
  return Boolean(
    r.openToSky ||
    r.spaceUse === 'VOID' ||
    r.architecturalRole === 'OPEN_TO_SKY_VOID' ||
    r.tags?.includes('recess:perimeter'),
  );
}

function isCoreObstacleRoom(r: Room): boolean {
  if (r.type === RoomType.Lift || r.type === RoomType.Staircase) return true;
  const role = String(r.architecturalRole ?? '');
  return role === 'LIFT_SHAFT' || role === 'STAIRCASE_CORE' || role === 'STAIR_ENCLOSURE';
}

function pointStrictlyInsidePoly(p: Point, pts: readonly Point[], marginMm = 3): boolean {
  if (pts.length < 3) return false;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j]!, b = pts[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      const distLine = Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / len;
      if (
        distLine <= marginMm &&
        p.x >= Math.min(a.x, b.x) - marginMm && p.x <= Math.max(a.x, b.x) + marginMm &&
        p.y >= Math.min(a.y, b.y) - marginMm && p.y <= Math.max(a.y, b.y) + marginMm
      ) {
        return false;
      }
    }
    const xi = a.x, yi = a.y, xj = b.x, yj = b.y;
    if ((yi > p.y) !== (yj > p.y) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

interface PreparedPipeRoom {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly pts: readonly Point[];
  readonly kind: 'CORE' | 'OWN' | 'OTHER' | 'VOID';
}

interface PreparedPipeFloor {
  readonly rooms: readonly PreparedPipeRoom[];
  readonly boundaryBox?: { minX: number; minY: number; maxX: number; maxY: number; pts: readonly Point[] };
}

const preparedPipeFloorCache = new WeakMap<Floor, Map<string, PreparedPipeFloor>>();

function getPreparedPipeFloor(floor: Floor, unitId?: string): PreparedPipeFloor {
  const key = unitId ?? '__common__';
  let byUnit = preparedPipeFloorCache.get(floor);
  if (!byUnit) { byUnit = new Map(); preparedPipeFloorCache.set(floor, byUnit); }
  const cached = byUnit.get(key);
  if (cached) return cached;
  const rooms: PreparedPipeRoom[] = [];
  for (const r of floor.rooms) {
    const pts = r.boundary?.points;
    if (!pts || pts.length < 3) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of pts) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    const kind: PreparedPipeRoom['kind'] = isCoreObstacleRoom(r)
      ? 'CORE'
      : isVoidOrOpenToSkyRoom(r)
        ? 'VOID'
        : unitId && r.unitId && r.unitId !== unitId
          ? 'OTHER'
          : 'OWN';
    rooms.push({ minX, minY, maxX, maxY, pts, kind });
  }
  let boundaryBox: PreparedPipeFloor['boundaryBox'];
  const bp = floor.boundary?.points;
  if (bp && bp.length >= 3) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of bp) {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    }
    boundaryBox = { minX, minY, maxX, maxY, pts: bp };
  }
  const prep: PreparedPipeFloor = { rooms, boundaryBox };
  byUnit.set(key, prep);
  return prep;
}

type PipePointZone = 'CLEAN' | 'OTHER_UNIT' | 'CORE' | 'VOID';

function classifyPipePointFast(p: Point, prep: PreparedPipeFloor): PipePointZone {
  let inOwn = false;
  let inOther = false;
  let inVoid = false;
  for (let i = 0; i < prep.rooms.length; i++) {
    const r = prep.rooms[i]!;
    if (p.x < r.minX - 3 || p.x > r.maxX + 3 || p.y < r.minY - 3 || p.y > r.maxY + 3) continue;
    if (r.kind === 'CORE') {
      if (pointStrictlyInsidePoly(p, r.pts, 3)) return 'CORE';
    } else if (r.kind === 'OWN') {
      if (!inOwn && pointInOrOnPoly(p, r.pts)) inOwn = true;
    } else if (r.kind === 'OTHER') {
      if (!inOther && pointStrictlyInsidePoly(p, r.pts, 3)) inOther = true;
    } else if (r.kind === 'VOID') {
      if (!inVoid && pointStrictlyInsidePoly(p, r.pts, 3)) inVoid = true;
    }
  }
  if (inOwn) return 'CLEAN';
  if (inOther) return 'OTHER_UNIT';
  if (inVoid) return 'VOID';
  const bb = prep.boundaryBox;
  if (bb && p.x >= bb.minX - 2 && p.x <= bb.maxX + 2 && p.y >= bb.minY - 2 && p.y <= bb.maxY + 2 && pointInOrOnPoly(p, bb.pts)) {
    return 'CLEAN';
  }
  return 'VOID';
}

const CORE_PIPE_CLEARANCE_MM = 60;

function pointToSegDistSq(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 <= 1e-12) return (p.x - a.x) ** 2 + (p.y - a.y) ** 2;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  const qx = a.x + t * dx, qy = a.y + t * dy;
  return (p.x - qx) ** 2 + (p.y - qy) ** 2;
}

function isNearCoreBoundary(p: Point, prep: PreparedPipeFloor, marginMm = CORE_PIPE_CLEARANCE_MM): boolean {
  const m2 = marginMm * marginMm;
  for (let i = 0; i < prep.rooms.length; i++) {
    const r = prep.rooms[i]!;
    if (r.kind !== 'CORE') continue;
    if (p.x < r.minX - marginMm || p.x > r.maxX + marginMm || p.y < r.minY - marginMm || p.y > r.maxY + marginMm) continue;
    if (pointInOrOnPoly(p, r.pts)) return true;
    const pts = r.pts;
    for (let j = 0, k = pts.length - 1; j < pts.length; k = j++) {
      if (pointToSegDistSq(p, pts[k]!, pts[j]!) < m2) return true;
    }
  }
  return false;
}

interface PathScore {
  readonly voidMm: number;
  readonly coreMm: number;
  readonly coreClearMm: number;
  readonly otherUnitMm: number;
  readonly length: number;
  readonly turns: number;
}

function scorePipeSegment(a: Point, b: Point, floor: Floor, unitId?: string, stepMm = 120): { voidMm: number; coreMm: number; coreClearMm: number; otherUnitMm: number; len: number } {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len <= 0.5) return { voidMm: 0, coreMm: 0, coreClearMm: 0, otherUnitMm: 0, len: 0 };
  const prep = getPreparedPipeFloor(floor, unitId);
  const steps = Math.max(2, Math.ceil(len / stepMm));
  const stepLen = len / steps;
  let voidMm = 0;
  let coreMm = 0;
  let coreClearMm = 0;
  let otherUnitMm = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const pt = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const z = classifyPipePointFast(pt, prep);
    if (z === 'VOID') voidMm += stepLen;
    else if (z === 'CORE') { coreMm += stepLen; coreClearMm += stepLen; }
    else {
      if (z === 'OTHER_UNIT') otherUnitMm += stepLen;
      if (isNearCoreBoundary(pt, prep)) coreClearMm += stepLen;
    }
  }
  return { voidMm, coreMm, coreClearMm, otherUnitMm, len };
}

function scorePipePath(pts: readonly Point[], floor: Floor, unitId?: string): PathScore {
  let voidMm = 0;
  let coreMm = 0;
  let coreClearMm = 0;
  let otherUnitMm = 0;
  let length = 0;
  for (let i = 1; i < pts.length; i++) {
    const s = scorePipeSegment(pts[i - 1]!, pts[i]!, floor, unitId);
    voidMm += s.voidMm;
    coreMm += s.coreMm;
    coreClearMm += s.coreClearMm;
    otherUnitMm += s.otherUnitMm;
    length += s.len;
  }
  return { voidMm, coreMm, coreClearMm, otherUnitMm, length, turns: Math.max(0, pts.length - 2) };
}

function isPathClean(s: PathScore): boolean {
  return s.voidMm <= 1 && s.coreMm <= 1 && s.coreClearMm <= 1 && s.otherUnitMm <= 1;
}

function isBetterPathScore(a: PathScore, b: PathScore): boolean {
  const aVoid = a.voidMm <= 1 ? 0 : a.voidMm;
  const bVoid = b.voidMm <= 1 ? 0 : b.voidMm;
  if (Math.abs(aVoid - bVoid) > 1) return aVoid < bVoid;
  const aCore = a.coreMm <= 1 ? 0 : a.coreMm;
  const bCore = b.coreMm <= 1 ? 0 : b.coreMm;
  if (Math.abs(aCore - bCore) > 1) return aCore < bCore;
  const aOther = a.otherUnitMm <= 1 ? 0 : a.otherUnitMm;
  const bOther = b.otherUnitMm <= 1 ? 0 : b.otherUnitMm;
  if (Math.abs(aOther - bOther) > 1) return aOther < bOther;
  const aClr = a.coreClearMm <= 1 ? 0 : a.coreClearMm;
  const bClr = b.coreClearMm <= 1 ? 0 : b.coreClearMm;
  if (Math.abs(aClr - bClr) > 1) return aClr < bClr;
  if (Math.abs(a.length - b.length) > 1) return a.length < b.length;
  return a.turns < b.turns;
}

function simplifyCollinear(pts: readonly Point[]): Point[] {
  const c = compactOrthogonal(pts);
  if (c.length <= 2) return c;
  const out: Point[] = [c[0]!];
  for (let i = 1; i < c.length - 1; i++) {
    const prev = out[out.length - 1]!;
    const cur = c[i]!;
    const next = c[i + 1]!;
    const sameX = Math.abs(prev.x - cur.x) < 1 && Math.abs(cur.x - next.x) < 1;
    const sameY = Math.abs(prev.y - cur.y) < 1 && Math.abs(cur.y - next.y) < 1;
    if (!sameX && !sameY) out.push(cur);
  }
  out.push(c[c.length - 1]!);
  return out;
}

/**
 * Compressed orthogonal grid Dijkstra over the floor's own-unit, corridor, and
 * service-shaft coordinates. Finds the shortest route that strictly avoids
 * open-to-sky voids, stair/lift cores, and other apartments' rooms whenever
 * a feasible orthogonal bypass exists.
 */
function routeOrthogonalAvoidanceGrid(
  start: Point,
  end: Point,
  floor: Floor,
  unitId: string | undefined,
  waypoints: readonly Point[],
  includeCoreBypass = false,
): { path: Point[]; score: PathScore } | undefined {
  // Preserve EXACT physical start & end coordinates (never round stack targets to r10!).
  const xSet = new Set<number>([start.x, end.x]);
  const ySet = new Set<number>([start.y, end.y]);
  for (const wp of waypoints) {
    xSet.add(r10(wp.x));
    ySet.add(r10(wp.y));
  }
  const exactKeepX = new Set<number>([start.x, end.x]);
  const exactKeepY = new Set<number>([start.y, end.y]);
  const mustKeepX: number[] = [...waypoints.slice(0, 6).map(w => r10(w.x))];
  const mustKeepY: number[] = [...waypoints.slice(0, 6).map(w => r10(w.y))];
  // In the optional second pass, add outer perimeter bypass coordinates for
  // stair/lift core obstacles so pipes can wrap around lift shafts cleanly.
  if (includeCoreBypass) {
    for (const r of floor.rooms) {
      if (!isCoreObstacleRoom(r)) continue;
      const b = roomBox(r);
      if (b.w <= 0 || b.h <= 0) continue;
      for (const cx of [b.x - 150, b.x + b.w + 150]) { xSet.add(r10(cx)); mustKeepX.push(r10(cx)); }
      for (const cy of [b.y - 150, b.y + b.h + 150]) { ySet.add(r10(cy)); mustKeepY.push(r10(cy)); }
    }
  }
  const usableRooms = floor.rooms.filter(
    r => !isVoidOrOpenToSkyRoom(r) && !isCoreObstacleRoom(r) && (!unitId || !r.unitId || r.unitId === unitId || isCommonCirculation(r)),
  );
  for (const r of usableRooms) {
    const b = roomBox(r);
    if (b.w <= 0 || b.h <= 0) continue;
    const insetX = Math.min(180, b.w * 0.25);
    const insetY = Math.min(180, b.h * 0.25);
    xSet.add(r10(b.x + insetX));
    xSet.add(r10(b.x + b.w - insetX));
    xSet.add(r10(b.x + b.w / 2));
    ySet.add(r10(b.y + insetY));
    ySet.add(r10(b.y + b.h - insetY));
    ySet.add(r10(b.y + b.h / 2));
    if (includeCoreBypass && isCommonCirculation(r)) {
      mustKeepX.push(r10(b.x + b.w / 2));
      mustKeepY.push(r10(b.y + b.h / 2));
    }
  }
  const pruneCoords = (vals: Set<number>, exactKeep: Set<number>, mustKeep: number[], maxCount: number): number[] => {
    const sorted = [...vals].sort((a, b) => a - b);
    if (sorted.length <= maxCount) return sorted;
    const keep = new Set<number>([...exactKeep, ...mustKeep]);
    const result: number[] = [];
    for (const v of sorted) {
      if (keep.has(v)) { result.push(v); continue; }
      const last = result[result.length - 1];
      if (last === undefined || v - last >= 400) result.push(v);
    }
    return [...new Set(result)].sort((a, b) => a - b);
  };
  const cap = includeCoreBypass ? 24 : 18;
  const xs = pruneCoords(xSet, exactKeepX, mustKeepX, cap);
  const ys = pruneCoords(ySet, exactKeepY, mustKeepY, cap);
  const sx = xs.indexOf(start.x);
  const sy = ys.indexOf(start.y);
  const ex = xs.indexOf(end.x);
  const ey = ys.indexOf(end.y);
  if (sx < 0 || sy < 0 || ex < 0 || ey < 0) return undefined;

  const W = xs.length;
  const H = ys.length;
  const N = W * H;
  const distArr = new Float64Array(N).fill(Infinity);
  const prevArr = new Int32Array(N).fill(-1);
  const visited = new Uint8Array(N);
  const idx = (ix: number, iy: number) => iy * W + ix;
  const startId = idx(sx, sy);
  const endId = idx(ex, ey);
  distArr[startId] = 0;

  // Compact open list (N <= 676 so linear min-pop is <1 ms with zero allocations).
  const open: number[] = [startId];
  const inOpen = new Uint8Array(N);
  inOpen[startId] = 1;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  while (open.length > 0) {
    let bestPos = 0;
    let u = open[0]!;
    let bestD = distArr[u]!;
    for (let i = 1; i < open.length; i++) {
      const cand = open[i]!;
      const cd = distArr[cand]!;
      if (cd < bestD) { bestD = cd; u = cand; bestPos = i; }
    }
    open[bestPos] = open[open.length - 1]!;
    open.pop();
    if (visited[u]) continue;
    visited[u] = 1;
    if (u === endId) break;
    const ux = u % W;
    const uy = (u - ux) / W;
    const up = { x: xs[ux]!, y: ys[uy]! };
    const pNode = prevArr[u]!;
    const pDir = pNode >= 0 ? (Math.abs((pNode % W) - ux) > 0 ? 0 : 1) : -1;
    for (const [dx, dy] of dirs) {
      const vx = ux + dx;
      const vy = uy + dy;
      if (vx < 0 || vx >= W || vy < 0 || vy >= H) continue;
      const v = idx(vx, vy);
      if (visited[v]) continue;
      const vp = { x: xs[vx]!, y: ys[vy]! };
      const seg = scorePipeSegment(up, vp, floor, unitId, 120);
      const curDir = dx !== 0 ? 0 : 1;
      const turnPenalty = pDir >= 0 && pDir !== curDir ? 80 : 0;
      const edgeCost =
        (seg.voidMm > 1 ? seg.voidMm * 1e9 : 0) +
        (seg.coreMm > 1 ? seg.coreMm * 1e6 : 0) +
        (seg.otherUnitMm > 1 ? seg.otherUnitMm * 1e3 : 0) +
        (seg.coreClearMm > 1 ? seg.coreClearMm * 2e2 : 0) +
        seg.len +
        turnPenalty;
      const alt = bestD + edgeCost;
      if (alt < distArr[v]!) {
        distArr[v] = alt;
        prevArr[v] = u;
        if (!inOpen[v]) { inOpen[v] = 1; open.push(v); }
      }
    }
  }
  if (prevArr[endId] === -1 && startId !== endId) return undefined;
  const rev: Point[] = [];
  for (let cur = endId; cur !== -1; cur = prevArr[cur]!) {
    const cx = cur % W;
    const cy = (cur - cx) / W;
    rev.push({ x: xs[cx]!, y: ys[cy]! });
    if (cur === startId) break;
  }
  const path = simplifyCollinear(rev.reverse());
  return { path, score: scorePipePath(path, floor, unitId) };
}

function pathLength(pts: readonly Point[]): number {
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += dist(pts[i - 1]!, pts[i]!);
  return sum;
}

function compactOrthogonal(pts: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const q of pts) {
    if (!out.length || dist(out[out.length - 1]!, q) > 0.5) out.push(q);
  }
  return out;
}

/**
 * Picks the shortest wet-line path (Kitchen sink / Utility washing machine) to a
 * unit plumbing stack whose entire polyline lies inside the modeled floor/room union.
 * Tries both orthogonal L-elbows and, when concavities or courtyards block them,
 * 2-elbow detours through the unit's own room centers and common wall midpoints.
 */
function safeRoomInteriorPoint(room: Room, preferred: Point): Point {
  const pts = room.boundary?.points;
  if (!pts || pts.length < 3 || pointInOrOnPoly(preferred, pts)) return preferred;
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const centroid = { x: r10(cx), y: r10(cy) };
  if (pointInOrOnPoly(centroid, pts)) return centroid;
  return preferred;
}

function exactSegCrossParams(a: Point, b: Point, poly: readonly Point[]): number[] {
  const ts = [0, 1];
  const dx = b.x - a.x, dy = b.y - a.y;
  const segLenSq = dx * dx + dy * dy;
  if (segLenSq < 1e-9) return ts;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const c = poly[j]!, d = poly[i]!;
    const ex = d.x - c.x, ey = d.y - c.y;
    const denom = dx * ey - dy * ex;
    if (Math.abs(denom) > 1e-12) {
      const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / denom;
      const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denom;
      if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
    } else {
      for (const q of [c, d]) {
        const t = ((q.x - a.x) * dx + (q.y - a.y) * dy) / segLenSq;
        if (t > 1e-9 && t < 1 - 1e-9) ts.push(t);
      }
    }
  }
  ts.sort((x, y) => x - y);
  const out = [ts[0]!];
  for (let i = 1; i < ts.length; i++) if (ts[i]! - out[out.length - 1]! > 1e-9) out.push(ts[i]!);
  return out;
}

/** Exact continuous segment-vs-polygon interior crossing check (zero sampling blind spots). */
function exactScorePipePath(pts: readonly Point[], floor: Floor, unitId?: string): PathScore {
  const prep = getPreparedPipeFloor(floor, unitId);
  let voidMm = 0, coreMm = 0, coreClearMm = 0, otherUnitMm = 0, length = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen <= 0.001) continue;
    length += segLen;
    const minX = Math.min(a.x, b.x) - 1, maxX = Math.max(a.x, b.x) + 1;
    const minY = Math.min(a.y, b.y) - 1, maxY = Math.max(a.y, b.y) + 1;
    const tSet = [0, 1];
    for (const r of prep.rooms) {
      if (r.maxX < minX || r.minX > maxX || r.maxY < minY || r.minY > maxY) continue;
      for (const t of exactSegCrossParams(a, b, r.pts)) tSet.push(t);
    }
    if (prep.boundaryBox) {
      for (const t of exactSegCrossParams(a, b, prep.boundaryBox.pts)) tSet.push(t);
    }
    tSet.sort((x, y) => x - y);
    const ts = [tSet[0]!];
    for (let k = 1; k < tSet.length; k++) if (tSet[k]! - ts[ts.length - 1]! > 1e-9) ts.push(tSet[k]!);
    for (let k = 1; k < ts.length; k++) {
      const t0 = ts[k - 1]!, t1 = ts[k]!;
      const tm = (t0 + t1) / 2;
      const d = (t1 - t0) * segLen;
      const midPt = { x: a.x + (b.x - a.x) * tm, y: a.y + (b.y - a.y) * tm };
      const z = classifyPipePointFast(midPt, prep);
      if (z === 'VOID') voidMm += d;
      else if (z === 'CORE') { coreMm += d; coreClearMm += d; }
      else {
        if (z === 'OTHER_UNIT') otherUnitMm += d;
        // Sample along sub-segment to catch any centerline grazing within 60 mm of a core edge.
        const nSteps = Math.max(1, Math.ceil(d / 100));
        const subLen = d / nSteps;
        for (let s = 0; s < nSteps; s++) {
          const st = t0 + ((t1 - t0) * (s + 0.5)) / nSteps;
          const sp = { x: a.x + (b.x - a.x) * st, y: a.y + (b.y - a.y) * st };
          if (isNearCoreBoundary(sp, prep)) coreClearMm += subLen;
        }
      }
    }
  }
  return { voidMm, coreMm, coreClearMm, otherUnitMm, length, turns: Math.max(0, pts.length - 2) };
}

function selectContainedWetBranch(
  floor: Floor,
  unitRooms: readonly Room[],
  sourceRoom: Room,
  source: Point,
  shafts: Map<string, Box>,
): { path: Point[]; end: Point; length: number } | undefined {
  if (shafts.size === 0) return undefined;
  const p = { x: r10(source.x), y: r10(source.y) };
  const uniqueEnds: Point[] = [];
  const seen = new Set<string>();
  for (const box of shafts.values()) {
    const c = center(box);
    const k = `${c.x}_${c.y}`;
    if (!seen.has(k)) {
      seen.add(k);
      uniqueEnds.push(c);
    }
  }
  uniqueEnds.sort((a, b) => dist(p, a) - dist(p, b));

  // Build interior waypoint candidates from the source room and adjacent rooms of the same unit
  const roomCenters = unitRooms
    .filter(r => r.id !== sourceRoom.id && r.type !== RoomType.Balcony)
    .map(r => safeRoomInteriorPoint(r, center(roomBox(r))))
    .sort((a, b) => dist(p, a) - dist(p, b))
    .slice(0, 6);
  const srcBox = roomBox(sourceRoom);
  const doorPoints = floor.doors
    .filter(d => d.connectsRooms.includes(sourceRoom.id))
    .map(d => ({ x: r10(d.position.x), y: r10(d.position.y) }));
  const waypoints: Point[] = [
    ...doorPoints,
    safeRoomInteriorPoint(sourceRoom, { x: r10(srcBox.x + srcBox.w / 2), y: r10(srcBox.y + srcBox.h / 2) }),
    ...roomCenters.map(c => ({ x: r10(c.x), y: r10(c.y) })),
  ];

  let best: { path: Point[]; end: Point; length: number; score: PathScore } | undefined;
  const consider = (cand: Point[], end: Point) => {
    const sc = exactScorePipePath(cand, floor, sourceRoom.unitId);
    if (!best || isBetterPathScore(sc, best.score)) {
      best = { path: cand, end, length: sc.length, score: sc };
    }
  };
  for (const end of uniqueEnds) {
    consider(compactOrthogonal([p, { x: p.x, y: end.y }, end]), end);
    consider(compactOrthogonal([p, { x: end.x, y: p.y }, end]), end);
  }
  if (best && isPathClean(best.score)) return { path: best.path, end: best.end, length: best.length };

  // Include common circulation rooms as waypoints for clean corridor detours.
  const commonCenters = floor.rooms
    .filter(r => isCommonCirculation(r) && !isVoidOrOpenToSkyRoom(r) && !isCoreObstacleRoom(r))
    .map(r => safeRoomInteriorPoint(r, center(roomBox(r))))
    .sort((a, b) => dist(p, a) - dist(p, b))
    .slice(0, 6);
  const allWaypoints: Point[] = [...waypoints, ...commonCenters];

  // Try obstacle-aware compressed orthogonal grid Dijkstra first — avoids voids,
  // staircases, lift shafts, and other apartments' private rooms whenever possible.
  // Verify every final candidate with exact boundary-splitting containment.
  for (const end of uniqueEnds) {
    const gridded = routeOrthogonalAvoidanceGrid(p, end, floor, sourceRoom.unitId, allWaypoints, false);
    if (gridded) {
      const exactSc = exactScorePipePath(gridded.path, floor, sourceRoom.unitId);
      if (!best || isBetterPathScore(exactSc, best.score)) {
        best = { path: gridded.path, end, length: exactSc.length, score: exactSc };
      }
      if (isPathClean(best.score)) {
        return { path: best.path, end: best.end, length: best.length };
      }
      // Second pass with explicit core-obstacle bypass coordinates when Pass 1 crosses OR grazes a core boundary.
      if (exactSc.coreMm > 1 || exactSc.coreClearMm > 1) {
        const bypassed = routeOrthogonalAvoidanceGrid(p, end, floor, sourceRoom.unitId, allWaypoints, true);
        if (bypassed) {
          const bypassSc = exactScorePipePath(bypassed.path, floor, sourceRoom.unitId);
          if (!best || isBetterPathScore(bypassSc, best.score)) {
            best = { path: bypassed.path, end, length: bypassSc.length, score: bypassSc };
          }
          if (isPathClean(best.score)) {
            return { path: best.path, end: best.end, length: best.length };
          }
        }
      }
    }
  }

  // Fallback: 2-elbow routes through interior waypoints (keeps pipes out of courtyards/cores/other units)
  for (const end of uniqueEnds) {
    for (const wp of allWaypoints) {
      consider(compactOrthogonal([p, { x: p.x, y: wp.y }, wp, { x: wp.x, y: end.y }, end]), end);
      consider(compactOrthogonal([p, { x: p.x, y: wp.y }, wp, { x: end.x, y: wp.y }, end]), end);
      consider(compactOrthogonal([p, { x: wp.x, y: p.y }, wp, { x: wp.x, y: end.y }, end]), end);
      consider(compactOrthogonal([p, { x: wp.x, y: p.y }, wp, { x: end.x, y: wp.y }, end]), end);
    }
    if (best && isPathClean(best.score)) {
      return { path: best.path, end: best.end, length: best.length };
    }
  }

  // Fallback 2: rotated-wing safe polyline through interior waypoints (only when clean or strictly better)
  const rotWps = allWaypoints.slice(0, 6);
  for (const end of uniqueEnds) {
    consider(compactOrthogonal([p, end]), end);
    for (const wp of rotWps) {
      consider(compactOrthogonal([p, wp, end]), end);
      for (const wp2 of rotWps) {
        if (wp === wp2) continue;
        consider(compactOrthogonal([p, wp, wp2, end]), end);
      }
    }
  }
  if (best && best.score.voidMm <= 1) {
    return { path: best.path, end: best.end, length: best.length };
  }

  // Fallback 3: try stepping through corridor + adjacent room centers orthogonally
  for (const end of uniqueEnds) {
    for (const wp1 of waypoints) {
      for (const wp2 of commonCenters) {
        consider(compactOrthogonal([p, { x: p.x, y: wp1.y }, wp1, { x: wp1.x, y: wp2.y }, wp2, { x: wp2.x, y: end.y }, end]), end);
        consider(compactOrthogonal([p, { x: wp1.x, y: p.y }, wp1, { x: wp2.x, y: wp1.y }, wp2, { x: end.x, y: wp2.y }, end]), end);
      }
    }
  }
  if (best) return { path: best.path, end: best.end, length: best.length };

  // Ultimate fallback: shortest straight L-elbow to nearest stack (never drops the drain)
  const fallbackEnd = uniqueEnds[0]!;
  const fallbackPath = compactOrthogonal([p, { x: p.x, y: fallbackEnd.y }, fallbackEnd]);
  return { path: fallbackPath, end: fallbackEnd, length: pathLength(fallbackPath) };
}

function synthesizeUnitPlumbing(fb: FloorBuilder, floor: Floor, unitRooms: Room[], unitId: string, shafts: Map<string, Box>): void {
  const nearestShaftPt = [...shafts.values()][0] ? center([...shafts.values()][0]!) : undefined;
  // A relocated stack can be nearer across a balcony than along the
  // indoor return. Route sink and washer lines through a local solid wall.
  const local = !fb.legacy && floor.rooms.some(r=>r.tags?.includes('shaft:local-branches') ||
    r.tags?.includes('shaft:plumbing') || r.tags?.includes('shaft:west-landing'));
  function wetBranch(room:Room, source:Point) {
    if (local) {
      const start = {x:r10(source.x),y:r10(source.y)};
      let best: {path:Point[]; end:Point; length:number} | undefined;
      for (const bath of unitRooms.filter(isBath)) {
        const site = shafts.get(bath.id);
        const duct = site && siteDuct(floor,site);
        if (!site || !duct || !ductServes(duct,room)) continue;
        const end = center(site);
        const path = bathBranch(floor,room,site,end)?.(start);
        if (!path || !localBranchFits(floor,room,site,duct,[path])) continue;
        const length = path.slice(1).reduce((s,q,i)=>s+dist(path[i]!,q),0);
        if (!best || length<best.length) best={path,end,length};
      }
      if (best) return best;
    }
    return selectContainedWetBranch(floor, unitRooms, room, source, shafts);
  }
  for (const room of unitRooms) {
    const b = roomBox(room);
    if (isWetTrapRoom(room)) {
      fb.sym('FT', { x: b.x + b.w / 2, y: b.y + b.h / 2 }, { roomId: room.id, unitId, label: 'FT' });
    }
    if (room.type === RoomType.Balcony) {
      const rwpPt = { x: b.x + 200, y: b.y + b.h - 200 };
      fb.sym('RWP', rwpPt, { roomId: room.id, unitId, label: 'RWP Ø100' });
      const ftPt = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      fb.run('RWP_PIPE', [ftPt, rwpPt], { roomId: room.id, label: 'Ø100 RWP' });
    }
    if (!isBath(room) && !isKitchen(room) && room.type !== RoomType.Utility) continue;
    const shaft = shafts.get(room.id) ?? (nearestShaftPt ? undefined : legacyShaftGeometryForBath(floor, room).box);
    const sc = shaft ? center(shaft) : nearestShaftPt ?? { x: b.x + 150, y: b.y + 150 };
    if (isBath(room)) {
      const nt = fb.sym('NT', { x: b.x + b.w * 0.72, y: b.y + b.h * 0.72 }, { roomId: room.id, unitId, label: 'NT' });
      // Use the same fitted footprint that the room drawing shows. The
      // plotted centre is schematic, not a manufacturer's outlet position.
      const wcPt = wcCentre(floor,room,fb.legacy);
      const basinPt = fixtureCentre(floor,room,'wash_basin', { x: b.x + b.w * 0.72, y: b.y + 320 },fb.legacy);
      const shPt = fixtureCentre(floor,room,'shower_tray', { x: b.x + b.w * 0.78, y: b.y + b.h * 0.55 },fb.legacy);
      const gyPt = { x: b.x + b.w - 300, y: b.y + 300 };
      fb.sym('WC', wcPt, { roomId: room.id, unitId, label: 'WC' });
      fb.sym('WB', basinPt, { roomId: room.id, unitId, label: 'WB' });
      fb.sym('SH', shPt, { roomId: room.id, unitId, label: 'SH' });
      // Orthogonal Soil (Ø110mm), Waste (Ø75mm), Cold (Ø20mm) & Hot (Ø20mm) lines
      const branch = fb.legacy ? undefined : bathBranch(floor, room, shaft, sc);
      const bathTargetMap = shaft ? new Map<string, Box>([[room.id, shaft]]) : shafts;
      const drain = (p: Point): Point[] => {
        if (fb.legacy) return branch?.(p) ?? [p, { x: p.x, y: sc.y }, sc];
        const directPts = branch?.(p);
        if (directPts && isPathClean(exactScorePipePath(directPts, floor, room.unitId))) return directPts;
        const lElbow: Point[] = [p, { x: p.x, y: sc.y }, sc];
        if (isPathClean(exactScorePipePath(lElbow, floor, room.unitId))) return lElbow;
        const lElbowAlt: Point[] = [p, { x: sc.x, y: p.y }, sc];
        if (isPathClean(exactScorePipePath(lElbowAlt, floor, room.unitId))) return lElbowAlt;
        // Prefer any obstacle-free detour through own-unit/corridor space over crossing
        // voids, staircases, lift shafts, or other apartments' rooms.
        const avoided = selectContainedWetBranch(floor, unitRooms, room, p, bathTargetMap)?.path;
        if (avoided) return avoided;
        return directPts ?? lElbow;
      };
      const wcDrain = drain(wcPt);
      const basinDrain = drain(basinPt);
      fb.run('SP', wcDrain, { roomId: room.id, label: 'Ø110 SOIL' }, sc);
      fb.run('WP', basinDrain, { roomId: room.id, label: 'Ø75 WASTE' }, sc);
      fb.run('WP', drain(nt.position), { roomId: room.id, label: 'Ø75 WASTE' }, sc);
      fb.run('CWS', wcDrain.slice().reverse(), { roomId: room.id, label: 'Ø20 CWS' }, sc);
      fb.run('CWS', basinDrain.slice().reverse(), { roomId: room.id, label: 'Ø20 CWS' }, sc);
      fb.run('HWS', [gyPt, { x: basinPt.x, y: gyPt.y }, basinPt, shPt], { roomId: room.id, label: 'Ø20 HWS' });
    } else if (isKitchen(room)) {
      const sinkPt = safeRoomInteriorPoint(room, { x: b.x + b.w / 2, y: b.y + 320 });
      fb.sym('KS', sinkPt, { roomId: room.id, unitId, label: 'KS' });
      const sink = wetBranch(room,sinkPt);
      fb.run('WP', sink?.path ?? [sinkPt, { x: sinkPt.x, y: sc.y }, sc], { roomId: room.id, label: 'Ø75 WASTE' }, sink?.end ?? sc);
      fb.run('CWS', sink?.path.slice().reverse() ?? [sc, { x: sc.x, y: sinkPt.y }, sinkPt], { roomId: room.id, label: 'Ø20 CWS' }, sink?.end ?? sc);
    } else if (room.type === RoomType.Utility) {
      const wmPt = safeRoomInteriorPoint(room, { x: b.x + 280, y: b.y + b.h / 2 });
      fb.sym('WM', wmPt, { roomId: room.id, unitId, label: 'WM' });
      const washer = wetBranch(room,wmPt);
      fb.run('WP', washer?.path ?? [wmPt, { x: wmPt.x, y: sc.y }, sc], { roomId: room.id, label: 'Ø75 WM DRAIN' }, washer?.end ?? sc);
      fb.run('CWS', washer?.path.slice().reverse() ?? [sc, { x: sc.x, y: sc.y }, wmPt], { roomId: room.id, label: 'Ø20 WM CWS' }, washer?.end ?? sc);
    }
  }
}

function synthesizeCeilings(fb: FloorBuilder, floor: Floor, rooms: Room[]): void {
  const unitMaster = new Map<string, Room>();
  for (const r of rooms.filter(isBedroom)) {
    const key = r.unitId ?? 'common';
    const cur = unitMaster.get(key);
    if (/master/i.test(r.name) || !cur || (!/master/i.test(cur.name) && r.area > cur.area)) unitMaster.set(key, r);
  }
  const masters = new Set([...unitMaster.values()].map(r => r.id));
  for (const room of rooms) {
    const b = roomBox(room);
    if ((isLivingLike(room) || masters.has(room.id)) && b.w > 2 * COVE_INSET_MM + 600 && b.h > 2 * COVE_INSET_MM + 600) {
      fb.ceilings.push({
        id: fb.id('cove'), kind: 'COVE_GYPSUM', roomId: room.id, insetMm: COVE_INSET_MM,
        outline: rectOutline({ x: b.x + COVE_INSET_MM, y: b.y + COVE_INSET_MM, w: b.w - 2 * COVE_INSET_MM, h: b.h - 2 * COVE_INSET_MM }),
      });
    }
    if (isBath(room) || room.type === RoomType.Corridor && room.architecturalRole !== 'VEHICLE_AISLE') {
      const gridLines: [Point, Point][] = [];
      for (let x = b.x + CEILING_GRID_MM; x < b.x + b.w; x += CEILING_GRID_MM) gridLines.push([{ x, y: b.y }, { x, y: b.y + b.h }]);
      for (let y = b.y + CEILING_GRID_MM; y < b.y + b.h; y += CEILING_GRID_MM) gridLines.push([{ x: b.x, y }, { x: b.x + b.w, y }]);
      fb.ceilings.push({ id: fb.id('grid'), kind: 'GRID_600', roomId: room.id, outline: rectOutline(b), gridLines });
    }
    if (isLivingLike(room) || isBedroom(room)) {
      const openings = [
        ...floor.windows.filter(w => floor.walls.some(wl => wl.id === w.wallId && wallRoomIds(wl).includes(room.id))),
        ...floor.doors.filter(d => d.connectsRooms.includes(room.id) && rooms.some(o => o.type === RoomType.Balcony && d.connectsRooms.includes(o.id))),
      ];
      for (const op of openings) {
        const wall = floor.walls.find(w => w.id === op.wallId);
        if (!wall) continue;
        const d = wallDir(wall), n = inwardNormal(wall, b);
        const half = op.width / 2 + 150;
        const a = { x: op.position.x - d.x * half, y: op.position.y - d.y * half };
        const c = { x: op.position.x + d.x * half, y: op.position.y + d.y * half };
        fb.ceilings.push({
          id: fb.id('pelmet'), kind: 'PELMET', roomId: room.id,
          outline: [a, c, { x: c.x + n.x * 150, y: c.y + n.y * 150 }, { x: a.x + n.x * 150, y: a.y + n.y * 150 }].map(p => ({ x: r10(p.x), y: r10(p.y) })),
        });
      }
    }
  }
}

function synthesizeFire(fb: FloorBuilder, floor: Floor, stilt: boolean): void {
  const stair = floor.rooms.find(r => r.type === RoomType.Staircase) ?? floor.rooms.find(r => /stair/i.test(r.name));
  const lobby = floor.rooms.find(r => isCommonCirculation(r) && (!stair || sharesEdge(roomBox(r), roomBox(stair))))
    ?? floor.rooms.find(isLivingLike);
  const exitPoint: Point = stair
    ? center(roomBox(stair))
    : (() => {
        const extDoor = floor.doors.find(d => floor.walls.some(w => w.id === d.wallId && w.wallUse === 'EXTERNAL')) ?? floor.doors[0];
        return extDoor?.position ?? (lobby ? center(roomBox(lobby)) : { x: 2000, y: 2000 });
      })();

  if (stair) {
    const sbx = roomBox(stair);
    const host = lobby ? roomBox(lobby) : sbx;
    const anchor = { x: Math.max(host.x + 300, Math.min(host.x + host.w - 300, sbx.x + sbx.w / 2)), y: Math.max(host.y + 300, Math.min(host.y + host.h - 300, sbx.y + sbx.h / 2)) };
    fb.sym('FHR', anchor, { roomId: lobby?.id ?? stair.id, label: 'FHR (WET RISER)' });
    const hrPt = { x: anchor.x + (host.w > host.h ? 500 : 0), y: anchor.y + (host.w > host.h ? 0 : 500) };
    fb.sym('FHR_HR', hrPt, { roomId: lobby?.id ?? stair.id, label: 'FHR-HR (HOSE REEL)' });
    fb.sym('FACP', { x: anchor.x - (host.w > host.h ? 500 : 0), y: anchor.y - (host.w > host.h ? 0 : 500) }, { roomId: lobby?.id ?? stair.id });
    fb.sym('FE', { x: anchor.x + 250, y: anchor.y + 350 }, { roomId: lobby?.id ?? stair.id, label: 'FE ABC 6KG' });
    fb.run('FIRE_PIPE', [anchor, hrPt, exitPoint], { roomId: lobby?.id ?? stair.id, label: '100mm FIRE RISER' });
  } else {
    // Single residence / standalone floor: provide extinguisher near entry/kitchen + exit sign at main door
    fb.sym('FE', { x: exitPoint.x + 300, y: exitPoint.y + 250 }, { roomId: lobby?.id, label: 'FE ABC 6KG' });
    fb.sym('EXIT_SIGN', exitPoint, { roomId: lobby?.id, label: 'EXIT' });
  }

  for (const stairRoom of floor.rooms.filter(r => r.type === RoomType.Staircase || /stair/i.test(r.name))) {
    for (const door of floor.doors.filter(d => d.connectsRooms.includes(stairRoom.id))) {
      fb.sym('EXIT_SIGN', door.position, { roomId: stairRoom.id, label: 'EXIT' });
    }
  }
  for (const room of floor.rooms.filter(isCommonCirculation)) {
    const b = roomBox(room);
    const long = Math.max(b.w, b.h);
    const count = Math.max(1, Math.ceil(long / 7000));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      fb.sym('SD', b.w >= b.h ? { x: b.x + b.w * t, y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: b.y + b.h * t }, { roomId: room.id });
    }
  }
  for (const room of floor.rooms.filter(r => isLivingLike(r) || isBedroom(r))) {
    fb.sym('SD', center(roomBox(room)), { roomId: room.id, unitId: room.unitId, label: 'SD' });
  }
  for (const k of floor.rooms.filter(isKitchen)) {
    const kc = center(roomBox(k));
    fb.sym('HD', kc, { roomId: k.id, unitId: k.unitId });
    fb.sym('FE', { x: kc.x + 400, y: kc.y - 300 }, { roomId: k.id, unitId: k.unitId, label: 'FE KITCHEN' });
  }
  if (stilt) {
    for (const room of floor.rooms.filter(r => r.type === RoomType.Parking || r.architecturalRole === 'VEHICLE_AISLE' || r.architecturalRole === 'PARKING_BAY')) {
      const b = roomBox(room);
      for (let x = b.x + SPRINKLER_SPACING_MM / 2; x < b.x + b.w; x += SPRINKLER_SPACING_MM)
        for (let y = b.y + SPRINKLER_SPACING_MM / 2; y < b.y + b.h; y += SPRINKLER_SPACING_MM)
          fb.sym('SPRINKLER', { x, y }, { roomId: room.id });
    }
  }

  // Emergency Egress Paths: from each unit living/entrance room (or bedroom on 2BHK) -> lobby -> staircase/exit
  const egressOrigins = floor.rooms.filter(r => isLivingLike(r));
  const lobbyCenter = lobby ? center(roomBox(lobby)) : exitPoint;
  for (const originRoom of egressOrigins) {
    const oc = center(roomBox(originRoom));
    const pts = dist(oc, lobbyCenter) > 400 ? [oc, lobbyCenter, exitPoint] : [oc, exitPoint];
    const totalDistMm = pts.slice(1).reduce((sum, p, idx) => sum + dist(pts[idx]!, p), 0);
    const totalDistM = Math.round((totalDistMm / 1000) * 10) / 10;
    fb.run('FIRE_EGRESS', pts, {
      roomId: originRoom.id,
      egressDistanceM: totalDistM,
      label: `EGRESS ${totalDistM}m`,
    });
  }
}

function sharesEdge(a: Box, b: Box): boolean {
  const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return (xOverlap > 0 && (Math.abs(a.y + a.h - b.y) < 1 || Math.abs(b.y + b.h - a.y) < 1))
    || (yOverlap > 0 && (Math.abs(a.x + a.w - b.x) < 1 || Math.abs(b.x + b.w - a.x) < 1));
}

/** Cantilever beams: two per balcony, projecting from the host structural line to the outer edge. */
function synthesizeCantilevers(fb: FloorBuilder, floor: Floor): void {
  const indoor = floor.rooms.filter(r => r.type !== RoomType.Balcony && r.architecturalRole !== 'OPEN_TO_SKY_VOID');
  for (const bal of floor.rooms.filter(r => r.type === RoomType.Balcony)) {
    const b = roomBox(bal);
    const host = indoor.map(roomBox).find(o => sharesEdge(o, b));
    if (!host) continue;
    const hostAbove = Math.abs(host.y + host.h - b.y) < 1;
    const hostBelow = Math.abs(b.y + b.h - host.y) < 1;
    const hostLeft = Math.abs(host.x + host.w - b.x) < 1;
    const beams: [Point, Point, number][] = [];
    if (hostAbove || hostBelow) {
      const y0 = hostAbove ? b.y : b.y + b.h, y1 = hostAbove ? b.y + b.h : b.y;
      for (const x of [b.x + 150, b.x + b.w - 150]) beams.push([{ x, y: y0 }, { x, y: y1 }, b.h]);
    } else {
      const x0 = hostLeft ? b.x : b.x + b.w, x1 = hostLeft ? b.x + b.w : b.x;
      for (const y of [b.y + 150, b.y + b.h - 150]) beams.push([{ x: x0, y }, { x: x1, y }, b.w]);
    }
    for (const [start, end, projection] of beams) {
      fb.cantileverBeams.push({
        id: fb.id('cantilever'), balconyRoomId: bal.id,
        start: { x: r10(start.x), y: r10(start.y) }, end: { x: r10(end.x), y: r10(end.y) },
        projectionMm: r10(projection), widthMm: 230, depthMm: 450,
      });
    }
  }
}

export function synthesizeMepEngineering(building: Building): CoordinatedMepEngineeringPlan {
  return generatePlan(building, false);
}

/** A read-only migration guard. A generated-looking ID or status is insufficient:
 * reject hand edits, extra persisted fields and independent MEP systems. */
export function matchesLegacyGeneratedMepPlan(building: Building): boolean {
  const prior = building.mepEngineering;
  if (building.mep || prior?.schemaVersion !== 'RH-MEP-3.0'
    || prior.status !== 'COORDINATION_PROPOSAL_NOT_CERTIFIED') return false;
  try {
    return JSON.stringify(prior) === JSON.stringify(generatePlan(building, true));
  } catch {
    return false;
  }
}

type StackChoice = { key: string; floor: Floor; bath: Room; nearest: Box[]; adjacent: Box[] };
const routeHit = { stair:1, lift:2, balcony:4, otherUnit:8 } as const;

// Screen both elbows of the supply and drain lines. Conservative room
// extents are enough to reject a shortcut, never to certify a route.
function projectedConflicts(floor: Floor, bath: Room, paths: Point[][]) {
  let mask = 0;
  for (const r of floor.rooms) {
    const bit = r.type === RoomType.Staircase ? routeHit.stair : r.type === RoomType.Lift ? routeHit.lift :
      (isBalconyLike(r) ? routeHit.balcony : 0) | (r.unitId && r.unitId !== bath.unitId ? routeHit.otherUnit : 0);
    if (!(bit & ~mask)) continue;
    const b = roomBox(r);
    for (const path of paths) for (let i=1;i<path.length;i++) {
      const p = path[i-1]!, q = path[i]!;
      if (Math.min(p.x,q.x) < b.x+b.w && Math.max(p.x,q.x) > b.x &&
          Math.min(p.y,q.y) < b.y+b.h && Math.max(p.y,q.y) > b.y) mask |= bit;
    }
  }
  return mask;
}

function projectedBranches(floor:Floor,bath:Room,s:Box) {
  const wc = wcCentre(floor,bath);
  const start = {x:r10(wc.x),y:r10(wc.y)};
  const b = roomBox(bath);
  const wb = fixtureCentre(floor,bath,'wash_basin',{x:b.x+b.w*0.72,y:b.y+320});
  const basin = {x:r10(wb.x),y:r10(wb.y)};
  const trap = {x:r10(b.x+b.w*0.72),y:r10(b.y+b.h*0.72)};
  const end = center(s);
  const branch = bathBranch(floor,bath,s,end);
  const drain = (p:Point) => branch?.(p) ?? [p,{x:p.x,y:end.y},end];
  const path = drain(start);
  const paths = [path,drain(basin),drain(trap)];
  if (!branch) paths.push([start,{x:end.x,y:start.y},end]);
  return paths;
}

// Reject a site before reserving it, even if the room shares a wall.
// A column can cover the entire jamb. A clear stack alone does not prove
// that a branch can reach it without leaving this dwelling.
function localBranchFits(floor:Floor,room:Room,site:Box,duct:Room,paths=projectedBranches(floor,room,site)) {
  if (projectedConflicts(floor,room,paths)) return false;
  const rooms = bordersDuct(room,duct) ? [room,duct] : [duct,...floor.rooms.filter(r=>
    r.unitId===room.unitId && !isBalconyLike(r) && (r.id===room.id || r.type!==RoomType.Utility))];
  const posts = floor.columns.map(c=>polygonBoundingBox(columnFootprint(c)));
  return paths.every(path=>path.every((b,i)=>{
    if (!i) return true;
    const a = path[i-1]!;
    const vertical = a.x===b.x;
    const d = vertical ? 'y' : 'x', k = vertical ? 'x' : 'y';
    const size = vertical ? 'height' : 'width', span = vertical ? 'width' : 'height';
    const lo=Math.min(a[d],b[d]), hi=Math.max(a[d],b[d]);
    // Soil centre line, including the plotting snap allowance.
    if (posts.some(c=>lo<c[d]+c[size]+60 && hi>c[d]-60 &&
        a[k]>c[k]-60 && a[k]<c[k]+c[span]+60)) return false;
    let reach=lo;
    for (const r of rooms.filter(r=>a[k]>=r[k] && a[k]<=r[k]+r[span]).sort((u,v)=>u[d]-v[d])) {
      if (r[d]<=reach) reach=Math.max(reach,r[d]+r[size]);
    }
    return reach>=hi;
  }));
}

/** Keep adjacent reservations and the set of connected baths fixed. Match the
 * remaining WC outlets to distinct clear slots by actual rectilinear length.
 * The old allocation is feasible, so neither its total nor its longest run
 * needs to grow. Bound the subset search for large custom floor programs. */
function shortenRemoteBranches(choices: StackChoice[], assigned: Map<string, Box>) {
  const fixed = new Set<Box>();
  const remote = choices.filter(c => {
    const site = assigned.get(c.key);
    if (!site) return false;
    if (!c.adjacent.includes(site)) return true;
    fixed.add(site);
    return false;
  });
  if (!remote.length || remote.length > 10) return;
  const slots = [...new Set(remote.flatMap(c => c.nearest))].filter(s => !fixed.has(s));
  const costs = remote.map(({ floor, bath, nearest, key }) => {
    const bySite = new Map<Box,{length:number; conflicts:number}>();
    for (const s of nearest) {
      if (fixed.has(s)) continue;
      const paths = projectedBranches(floor,bath,s);
      const path = paths[0]!;
      let length = 0;
      for (let i=1; i<path.length; i++) {
        const a = path[i-1]!, b = path[i]!;
        length += Math.abs(a.x-b.x) + Math.abs(a.y-b.y);
      }
      bySite.set(s,{length,conflicts:projectedConflicts(floor,bath,paths)});
    }
    const original = bySite.get(assigned.get(key)!)!;
    for (const [site,trial] of bySite) {
      if (trial.conflicts & ~original.conflicts & (routeHit.stair | routeHit.lift | routeHit.balcony)) bySite.delete(site);
    }
    return bySite;
  });
  const old = remote.map((c,i) => costs[i]!.get(assigned.get(c.key)!)!);
  const cap = Math.max(...old.map(t=>t.length));
  const priorTotal = old.reduce((sum,t)=>sum+t.length,0);
  // Shared, unreserved cores may already require cross-unit coordination.
  // Keep its count bounded separately from per-branch vertical obstacles.
  const priorForeign = old.filter(t=>t.conflicts & routeHit.otherUnit).length;
  type Match = { sum: number; longest: number; foreign: number; sites: Box[] };
  const full = (1 << remote.length) - 1;
  const best: Match[][] = Array.from({length:full+1},()=>[]);
  best[0]![0] = {sum:0, longest:0, foreign:0, sites:[]};
  // Descending masks ensure each slot can enter a matching only once.
  for (const site of slots) for (let mask=full-1; mask>=0; mask--) {
    for (const prior of best[mask]!) {
      if (!prior) continue;
      for (let i=0; i<remote.length; i++) {
        const next = mask | (1<<i);
        if (next === mask) continue;
        const cost = costs[i]!.get(site);
        if (!cost || cost.length > cap) continue;
        const foreign = prior.foreign + Number(!!(cost.conflicts & routeHit.otherUnit));
        if (foreign > priorForeign) continue;
        const sum = prior.sum + cost.length, longest = Math.max(prior.longest,cost.length);
        const saved = best[next]![foreign];
        if (saved && (saved.sum < sum || (saved.sum === sum && saved.longest <= longest))) continue;
        const sites = prior.sites.slice();
        sites[i] = site;
        best[next]![foreign] = {sum,longest,foreign,sites};
      }
    }
  }
  const match = best[full]!.filter(m => m.sum <= priorTotal && (m.sum < priorTotal || m.longest < cap))
    .sort((a,b)=>a.foreign-b.foreign || a.sum-b.sum || a.longest-b.longest)[0];
  if (match) {
    remote.forEach((c,i) => assigned.set(c.key,match.sites[i]!));
  }
}

function generatePlan(building: Building, legacy: boolean): CoordinatedMepEngineeringPlan {
  const floors = [...building.floors].sort((a, b) => a.level - b.level);
  const residential = floors.filter(isResidential);
  const reference = residential[0];
  const repeatedFloorPlans = new Map<string, FloorMepEngineeringPlan>();
  const floorGeometryKey = (floor: Floor) => JSON.stringify({
    floorUse: floor.floorUse,
    fixtures: legacy ? undefined : floor.furniture?.filter(item =>
      item.kind === 'wc_toilet' || item.kind === 'wash_basin' || item.kind === 'shower_tray')
      .map(item => [item.roomId?.replace(`${floor.id}::`, ''),item.kind,item.xMm,item.yMm,item.widthMm,item.depthMm]),
    boundary: floor.boundary.points,
    rooms: floor.rooms.map((room) => ({
      type: room.type,
      spaceUse: room.spaceUse,
      architecturalRole: room.architecturalRole,
      unitId: room.unitId,
      boundary: room.boundary.points,
    })),
    walls: floor.walls.map((wall) => ({
      wallUse: wall.wallUse,
      type: wall.type,
      thickness: wall.thickness,
      roomIds: wall.roomIds.map((id) => id.replace(`${floor.id}::`, "")),
      startPoint: wall.startPoint,
      endPoint: wall.endPoint,
    })),
    doors: floor.doors.map((door) => ({
      type: door.type,
      position: door.position,
      width: door.width,
      wallId: door.wallId.replace(`${floor.id}::`, ""),
      connectsRooms: door.connectsRooms.map((id) => id.replace(`${floor.id}::`, "")),
    })),
    windows: floor.windows.map((window) => ({
      type: window.type,
      position: window.position,
      width: window.width,
      height: window.height,
      wallId: window.wallId.replace(`${floor.id}::`, ""),
      roomId: window.roomId?.replace(`${floor.id}::`, ""),
    })),
  });
  const cloneFloorPlan = (plan: FloorMepEngineeringPlan, floor: Floor): FloorMepEngineeringPlan => {
    const replaceFloorId = (value: string) => value.replaceAll(plan.floorId, floor.id);
    return {
      floorId: floor.id,
      floorLevel: floor.level,
      symbols: plan.symbols.map((symbol) => ({
        ...symbol,
        id: replaceFloorId(symbol.id),
        roomId: symbol.roomId ? replaceFloorId(symbol.roomId) : undefined,
      })),
      runs: plan.runs.map((run) => ({
        ...run,
        id: replaceFloorId(run.id),
        roomId: run.roomId ? replaceFloorId(run.roomId) : undefined,
        points: run.points.map((point) => ({ ...point })),
      })),
      ceilings: plan.ceilings.map((ceiling) => ({
        ...ceiling,
        id: replaceFloorId(ceiling.id),
        roomId: replaceFloorId(ceiling.roomId),
        outline: ceiling.outline.map((point) => ({ ...point })),
        gridLines: ceiling.gridLines?.map(([start, end]) => [{ ...start }, { ...end }] as const),
      })),
      cantileverBeams: plan.cantileverBeams.map((beam) => ({
        ...beam,
        id: replaceFloorId(beam.id),
        balconyRoomId: replaceFloorId(beam.balconyRoomId),
        start: { ...beam.start },
        end: { ...beam.end },
      })),
    };
  };

  // One demand for each vertically repeated bath. Changing upper-level layouts
  // must not silently create branches to a stack that doesn't exist.
  const stackBoxes = new Map<string, Box>();
  const stackByKey = new Map<string, { box: Box; boundary?: Polygon; floorIds: string[]; unresolved?: boolean }>();
  const byBath = new Map<string, Box>();
  const bathKey = (bath: Room) => JSON.stringify(bath.boundary.points);
  const stiltFloor = floors.find(isStilt);
  if (reference && legacy) {
    for (const bath of reference.rooms.filter(isBath)) {
      const geom = legacyShaftGeometryForBath(reference, bath);
      const key = `${geom.box.x}|${geom.box.y}`;
      stackByKey.set(key, { box: geom.box, boundary: geom.boundary, floorIds: [] });
    }
  } else if (reference) {
    const served = floors.filter(f => isResidential(f) || isStilt(f));
    const levels = floors.filter(f => f.level >= served[0]!.level && f.level <= served[served.length - 1]!.level);
    const demands = new Map<string, { floor: Floor; bath: Room }>();
    for (const floor of residential) for (const bath of floor.rooms.filter(isBath)) {
      const key = bathKey(bath);
      if (!demands.has(key)) demands.set(key, { floor, bath });
    }
    const sites = serviceStackSites(building, levels, demands.size);
    const westDucts = levels.flatMap(level => level.rooms.filter(r => r.tags?.includes('shaft:west-landing')));
    // Reserve local chases first. A bath without a duct must not take a
    // neighbour's only adjacent site while a shared core is available.
    const choices = [...demands].map(([key, { floor, bath }]) => {
      const p = center(roomBox(bath));
      // A grouped duct is common area but its slots serve one dwelling.
      // A missing slot must not divert a branch through a neighbouring flat.
      const local = floor.rooms.some(r=>r.tags?.includes('shaft:local-branches'));
      const eligible = sites.map(site => ({site, duct:siteDuct(floor, site)}))
        .filter(({duct,site}) => duct && ductServes(duct,bath) && (!local || localBranchFits(floor,bath,site,duct)))
        .sort((a,b) => dist(center(a.site),p) - dist(center(b.site),p));
      // Do not jump across the stair to the east bank if the dedicated
      // west duct is blocked or full.
      const west = westDucts.some(r => ductServes(r,bath));
      const candidates = west ? eligible.filter(c => c.duct?.tags?.includes('shaft:west-landing')) : eligible;
      const nearest = candidates.map(c => c.site);
      const adjacent = candidates.filter(c => c.duct && bordersDuct(bath, c.duct)).map(c => c.site);
      return { key, floor, bath, nearest, adjacent };
    });
    const assigned = new Map<string, ServiceStackSite>();
    const used = new Set<ServiceStackSite>();
    for (const choice of [...choices].sort((a,b) => a.adjacent.length - b.adjacent.length)) {
      const site = choice.adjacent.find(s => !used.has(s));
      if (site) { assigned.set(choice.key,site); used.add(site); }
    }
    for (const choice of choices) {
      if (assigned.has(choice.key)) continue;
      const free = choice.nearest.filter(s => !used.has(s));
      if (!free.length) continue;
      // Prefer sites whose route avoids voids (outside floor boundary), stairs, lifts,
      // balconies, and other flats before falling back to pure straight-line distance.
      let bestSite = free[0]!;
      let bestPenalty = Infinity;
      for (const s of free) {
        const paths = projectedBranches(choice.floor, choice.bath, s);
        const c = projectedConflicts(choice.floor, choice.bath, paths);
        const exact = exactScorePipePath(paths[0]!, choice.floor, choice.bath.unitId);
        const penalty =
          (exact.voidMm > 1 ? 10_000_000 : 0) +
          (c & routeHit.balcony ? 1_000_000 : 0) +
          (c & (routeHit.stair | routeHit.lift) || exact.coreMm > 1 ? 100_000 : 0) +
          (exact.coreClearMm > 1 ? 50_000 : 0) +
          (c & routeHit.otherUnit || exact.otherUnitMm > 1 ? 10_000 : 0) +
          dist(center(s), center(roomBox(choice.bath))) / 1000;
        if (penalty < bestPenalty) {
          bestPenalty = penalty;
          bestSite = s;
        }
      }
      assigned.set(choice.key, bestSite);
      used.add(bestSite);
    }
    shortenRemoteBranches(choices,assigned);
    for (const { key: bathId, floor, bath } of choices) {
      const site = assigned.get(bathId);
      const box = site ?? unresolvedShaft(floor, bath);
      byBath.set(bathId, box);
      const key = `${box.x}|${box.y}`;
      stackByKey.set(stackByKey.has(key) ? `${key}|${byBath.size}` : key, {
        box,
        ...(site?.boundary ? { boundary: site.boundary } : {}),
        floorIds: [],
        unresolved: !site,
      });
    }
  }
  const plans: FloorMepEngineeringPlan[] = [];
  for (const floor of floors) {
    const fb = new FloorBuilder(floor, legacy);
    if (isResidential(floor)) {
      const repeatedKey = floorGeometryKey(floor);
      const cachedPlan = repeatedFloorPlans.get(repeatedKey);
      if (cachedPlan) {
        for (const stack of stackByKey.values()) {
          if (!stack.floorIds.includes(floor.id)) stack.floorIds.push(floor.id);
        }
        plans.push(cloneFloorPlan(cachedPlan, floor));
        continue;
      }
      stackBoxes.clear();
      for (const bath of floor.rooms.filter(isBath)) {
        if (legacy) {
          const own = legacyShaftGeometryForBath(floor, bath).box;
          stackBoxes.set(bath.id, stackByKey.get(`${own.x}|${own.y}`)?.box ?? own);
        } else {
          stackBoxes.set(bath.id, byBath.get(bathKey(bath))!);
        }
      }
      for (const [idx, stack] of [...stackByKey.values()].entries()) {
        stack.floorIds.push(floor.id);
        const size = legacy ? '900x1500' : `${stack.box.w}x${stack.box.h}`;
        fb.sym('PLUMB_SHAFT', center(stack.box), { widthMm: stack.box.w, depthMm: stack.box.h,
          ...(stack.unresolved ? { unresolvedShaft:true, label:`PS${idx+1} UNRESOLVED` } : { label:`PS${idx + 1} ${size}` }) });
      }
      const lobby = floor.rooms.find(isCommonCirculation) ?? floor.rooms.find(isLivingLike);
      if (lobby) {
        const lb = roomBox(lobby);
        fb.sym('ES', { x: lb.x + 250, y: lb.y + 250 }, { roomId: lobby.id, widthMm: 600, depthMm: 900, label: 'ES' });
      }
      for (const k of floor.rooms.filter(r => isKitchen(r) || (!legacy && r.type === RoomType.Utility))) {
        const ownUnitStacks = [...stackByKey.values()].filter(st => {
          const duct = siteDuct(floor, st.box);
          return !duct || ductServes(duct, k);
        });
        const pool = ownUnitStacks.length ? ownUnitStacks : [...stackByKey.values()];
        const kc = center(roomBox(k));
        const ranked = [...pool].sort((a, b) => {
          const sa = center(a.box), sb = center(b.box);
          const ca = exactScorePipePath([kc, { x: kc.x, y: sa.y }, sa], floor, k.unitId);
          const ca2 = exactScorePipePath([kc, { x: sa.x, y: kc.y }, sa], floor, k.unitId);
          const bestA = isBetterPathScore(ca2, ca) ? ca2 : ca;
          const cb = exactScorePipePath([kc, { x: kc.x, y: sb.y }, sb], floor, k.unitId);
          const cb2 = exactScorePipePath([kc, { x: sb.x, y: kc.y }, sb], floor, k.unitId);
          const bestB = isBetterPathScore(cb2, cb) ? cb2 : cb;
          const pa = (bestA.voidMm > 1 ? 1e9 : 0) + (bestA.coreMm > 1 ? 1e6 : 0) + (bestA.otherUnitMm > 1 ? 1e3 : 0);
          const pb = (bestB.voidMm > 1 ? 1e9 : 0) + (bestB.coreMm > 1 ? 1e6 : 0) + (bestB.otherUnitMm > 1 ? 1e3 : 0);
          if (pa !== pb) return pa - pb;
          return dist(sa, kc) - dist(sb, kc);
        });
        if (ranked[0]) stackBoxes.set(k.id, ranked[0].box);
      }
      const byUnit = new Map<string, Room[]>();
      for (const r of floor.rooms) {
        const uKey = r.unitId ?? 'unit_main';
        byUnit.set(uKey, [...(byUnit.get(uKey) ?? []), r]);
      }
      for (const [unitId, unitRooms] of byUnit) {
        synthesizeUnitElectrical(fb, floor, unitRooms, unitId);
        synthesizeUnitPlumbing(fb, floor, unitRooms, unitId, stackBoxes);
      }
      synthesizeCeilings(fb, floor, [...floor.rooms]);
      synthesizeCantilevers(fb, floor);
      synthesizeFire(fb, floor, false);
    } else if (isStilt(floor)) {
      const lobby = floor.rooms.find(isCommonCirculation) ?? floor.rooms[0];
      if (lobby) {
        const lb = roomBox(lobby);
        fb.sym('LT_PANEL', { x: lb.x + 350, y: lb.y + 350 }, { roomId: lobby.id, widthMm: 900, depthMm: 450, label: 'MAIN LT PANEL' });
        fb.sym('ES', { x: lb.x + 350, y: lb.y + Math.min(lb.h - 250, 950) }, { roomId: lobby.id, widthMm: 600, depthMm: 900, label: 'ES' });
      }
      const bPts = floor.boundary?.points ?? [];
      if (bPts.length >= 3) {
        const minX = Math.min(...bPts.map(p => p.x));
        const maxX = Math.max(...bPts.map(p => p.x));
        const minY = Math.min(...bPts.map(p => p.y));
        const maxY = Math.max(...bPts.map(p => p.y));
        fb.sym('UGWT', { x: minX + 1200, y: maxY - 1200 }, { widthMm: 2200, depthMm: 1500, label: 'UGWT' });
        fb.sym('IC', { x: minX + 400, y: minY + 400 }, { label: 'IC-1' });
        fb.sym('IC', { x: maxX - 400, y: minY + 400 }, { label: 'IC-2' });
        fb.sym('GT', { x: minX + 900, y: minY + 600 }, { label: 'GT' });
      }
      const byUnit = new Map<string, Room[]>();
      for (const r of floor.rooms) {
        const uKey = r.unitId ?? 'stilt_common';
        byUnit.set(uKey, [...(byUnit.get(uKey) ?? []), r]);
      }
      for (const [unitId, unitRooms] of byUnit) {
        synthesizeUnitElectrical(fb, floor, unitRooms, unitId);
      }
      synthesizeFire(fb, floor, true);
      const stacks = [...stackByKey.values()];
      for (const [idx, stack] of stacks.entries()) {
        stack.floorIds.push(floor.id);
        fb.sym('PLUMB_SHAFT', center(stack.box), { widthMm: stack.box.w, depthMm: stack.box.h,
          ...(stack.unresolved ? { unresolvedShaft:true, label:`PS${idx+1} UNRESOLVED` } : { label:`PS${idx + 1} COLLECTOR` }) });
      }
      if (stacks.length >= 1) {
        const pts = stacks.map(s => center(s.box)).sort((a, b) => a.x - b.x || a.y - b.y);
        const collectorY = Math.min(...floor.boundary.points.map(p => p.y)) + 300;
        if (legacy) {
          fb.run('SP', [...pts.map(p => ({ x: p.x, y: collectorY })), ...(pts.length === 1 ? [{ x: pts[0]!.x + 1000, y: collectorY }] : [])], { label: 'Ø110 MAIN SEWER' });
        } else {
          const trunk = [...new Set(pts.map(p => p.x))].map(x => ({ x, y: collectorY }));
          if (trunk.length === 1) trunk.push({ x: trunk[0]!.x + 1000, y: collectorY });
          fb.run('SP', trunk, { points: trunk, label: 'Ø110 MAIN SEWER' });
          for (const p of pts) {
            if (p.y === collectorY) continue;
            const drop = [p, { x: p.x, y: collectorY }];
            fb.run('SP', drop, { points: drop, label: 'Ø110 COLLECTOR BRANCH' });
          }
        }
      }
    } else if (isRoof(floor)) {
      const bPts = floor.boundary?.points ?? [];
      if (bPts.length >= 3) {
        const minX = Math.min(...bPts.map(p => p.x));
        const maxX = Math.max(...bPts.map(p => p.x));
        const minY = Math.min(...bPts.map(p => p.y));
        const maxY = Math.max(...bPts.map(p => p.y));
        fb.sym('OHT', { x: (minX + maxX) / 2, y: minY + 1800 }, { widthMm: 2400, depthMm: 1800, label: 'OHT' });
        fb.sym('RWP', { x: minX + 350, y: minY + 350 }, { label: 'RWP Ø100' });
        fb.sym('RWP', { x: maxX - 350, y: minY + 350 }, { label: 'RWP Ø100' });
        fb.sym('RWP', { x: minX + 350, y: maxY - 350 }, { label: 'RWP Ø100' });
        fb.sym('RWP', { x: maxX - 350, y: maxY - 350 }, { label: 'RWP Ø100' });
        fb.run('RWP_PIPE', [{ x: minX + 350, y: minY + 350 }, { x: maxX - 350, y: minY + 350 }], { label: 'Ø100 RWP' });
      }
    }
    const plan = fb.build();
    if (isResidential(floor)) repeatedFloorPlans.set(floorGeometryKey(floor), plan);
    plans.push(plan);
  }

  const all = plans.flatMap(p => p.symbols);
  const count = (k: MepSymbolKind) => all.filter(s => s.kind === k).length;
  return {
    schemaVersion: 'RH-MEP-3.0',
    status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED',
    floors: plans,
    verticalStacks: [...stackByKey.entries()].map(([key, s], i) => ({
      id: `stack_${i + 1}_${key.replace('|', '_')}`,
      position: center(s.box), widthMm: s.box.w, depthMm: s.box.h,
      ...(s.boundary ? { boundary: s.boundary } : {}),
      floorIds: s.floorIds,
      ...(s.unresolved ? { unresolvedShaft:true } : {}),
      terminatesAtStiltCollector: Boolean(!s.unresolved && stiltFloor && s.floorIds.includes(stiltFloor.id)),
    })),
    summary: {
      distributionBoards: count('DB'), fans: count('FAN'), downlights: count('DL'), switchboards: count('SB') + count('SB_2WAY'),
      sockets16A: count('SOCKET_16A'), geysers: count('GY'), acIndoorUnits: count('AC_IDU'),
      plumbingShafts: count('PLUMB_SHAFT'), floorTraps: count('FT') + count('NT'),
      fireRisers: count('FHR'), smokeDetectors: count('SD'), heatDetectors: count('HD'), exitSigns: count('EXIT_SIGN'),
      sprinklers: count('SPRINKLER'),
      pipeRuns: plans.reduce((s, p) => s + p.runs.length, 0),
      ceilingZones: plans.reduce((s, p) => s + p.ceilings.length, 0),
      cantileverBeams: plans.reduce((s, p) => s + p.cantileverBeams.length, 0),
    },
  };
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Attaches a freshly synthesized plan; pure (returns a new building). */
export function withMepEngineering(building: Building): Building {
  return { ...building, mepEngineering: synthesizeMepEngineering(building) };
}
