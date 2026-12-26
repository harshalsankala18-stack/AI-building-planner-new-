import clip, { type Ring } from 'polygon-clipping';
import { APARTMENT_METRIC_CLEARANCES as metric, MM2_PER_SQ_FT, type AreaRequirements, type MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import type { ApartmentCoreElement, ApartmentPlanFlat, ApartmentPlanOpening, ApartmentRectMm } from '../interpretation/apartment-plan';
import { createConnectingDoor, type Box2D } from '../interpretation/space-filling-snapper';
import type { ExactPlate } from './exact-apartment';
import { parkingGoals, perimeterParking, stiltRows } from './stilt-layout';
import { PLUMB_SHAFT_MIN } from '../mep/service-stack-placement';

export type WingBay = { index: number; flat: ApartmentPlanFlat; plate: ExactPlate };
const measuredWings = [
  'o_shape_donut', 'butterfly_pinwheel', 's_shape_serpentine',
  'h_shape', 'u_shape', 'c_shape_courtyard', 't_shape', 'l_shape', 'cruciform_plus',
  'curved_arc', 'y_shape_triwing', 'triangle_wedge',
] as const;
export type WingShape = typeof measuredWings[number];

export function steppedProfile(shape?: WingShape) {
  switch (shape) {
    case 'curved_arc': return 'Stepped arc';
    case 'triangle_wedge': return 'Stepped wedge';
    case 'y_shape_triwing': return 'Stepped Y';
  }
}

export function exactWingShape(config: MultiSheetApartmentConfig): WingShape | undefined {
  const shape = config.buildingShape;
  if (config.areaMode !== 'specified_unit_areas' || config.structuralLayoutMode !== 'DEFERRED' ||
      config.verticalStackType !== 'STILT_PLUS_N' || config.parkingMode !== 'STILT_ONLY' ||
      (config.flatOrientationMode && config.flatOrientationMode !== 'opposite_mirror') ||
      (config.balconyGeometry && config.balconyGeometry !== 'straight') ||
      config.flatsPerFloor !== 4 || config.units?.length !== 4 ||
      config.units.some(u => !u.hasUtilityBalcony || !['2BHK', '3BHK'].includes(u.bhkType))) return;
  return measuredWings.find(candidate => candidate === shape);
}

/**
 * Compatible exact-area wing eligibility for utility-free and mixed-utility
 * programs (where one or more units explicitly request `hasUtilityBalcony: false`).
 * Kept separate from `exactWingShape` so the original strict guard contract stays
 * intact for callers and tests that require all-utility plans.
 */
export function exactFlexibleWingShape(config: MultiSheetApartmentConfig): WingShape | undefined {
  const shape = config.buildingShape;
  if (config.areaMode !== 'specified_unit_areas' || config.structuralLayoutMode !== 'DEFERRED' ||
      config.verticalStackType !== 'STILT_PLUS_N' || config.parkingMode !== 'STILT_ONLY' ||
      (config.flatOrientationMode && config.flatOrientationMode !== 'opposite_mirror') ||
      (config.balconyGeometry && config.balconyGeometry !== 'straight') ||
      config.flatsPerFloor !== 4 || config.units?.length !== 4 ||
      config.units.some(u => !['2BHK', '3BHK'].includes(u.bhkType))) return;
  return measuredWings.find(candidate => candidate === shape);
}

const box = ({ x, y, width: w, height: h }: ApartmentRectMm): Box2D => ({ x, y, w, h });
const ring = ({x,y,w,h}: Box2D): Ring => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
type Endpoint = Pick<ApartmentCoreElement, 'id' | 'rect'>;
type Axis = readonly [number, number];
const west = [-1,0] as const, east = [1,0] as const, up = [0,-1] as const, down = [0,1] as const;

const {widthMm: stackWidth, depthMm: stackDepth} = PLUMB_SHAFT_MIN;
const across = stackWidth + metric.WALL_SHAFT_MM, depth = stackDepth + 180;
const bathsOf = (flat: ApartmentPlanFlat) => flat.rooms.filter(r => r.type === 'bathroom' || r.type === 'common_toilet');
const separate = (a: Box2D,b: Box2D) =>
  a.x >= b.x+b.w || a.y >= b.y+b.h || b.x >= a.x+a.w || b.y >= a.y+a.h;

// Each candidate is anchored at a bathroom jamb. Changing its depth must
// leave the contact and at least one metre of ventilator frontage intact.
function fronts(outer: Box2D, b: Box2D, edge: number) {
  const faces: ((length: number) => Box2D)[] = [];
  for (const vertical of [true,false]) {
    const start = vertical ? b.y : b.x, span = vertical ? b.h : b.w;
    const contact = Math.min(across, span - 1000);
    if (contact < 300) continue;
    for (const t of [start + span - contact, start + contact - edge]) {
      const lo = vertical ? outer.y : outer.x;
      if (t < lo || t + edge > lo + (vertical ? outer.h : outer.w)) continue;
      if (vertical) {
        if (b.x === outer.x) faces.push(d => ({x:b.x-d, y:t, w:d, h:edge}));
        if (b.x+b.w === outer.x+outer.w) faces.push(d => ({x:b.x+b.w, y:t, w:d, h:edge}));
      } else {
        if (b.y === outer.y) faces.push(d => ({x:t, y:b.y-d, w:edge, h:d}));
        if (b.y+b.h === outer.y+outer.h) faces.push(d => ({x:t, y:b.y+b.h, w:edge, h:d}));
      }
    }
  }
  return faces;
}

// Alternate orientation on narrow inter-flat gaps (e.g. 2000 mm spine gap
// on y_shape_triwing): protrude only `edge` (700 mm) outward and extend `d`
// (1080 mm) parallel to the wall while keeping the same contact/ventilator span.
function narrowGapFronts(outer: Box2D, b: Box2D, edge: number) {
  const faces: ((length: number) => Box2D)[] = [];
  for (const vertical of [true, false]) {
    const start = vertical ? b.y : b.x, span = vertical ? b.h : b.w;
    const contact = Math.min(across, span - 1000);
    if (contact < 300) continue;
    if (vertical) {
      if (b.x === outer.x) {
        faces.push(d => ({ x: b.x - edge, y: start + contact - d, w: edge, h: d }));
        faces.push(d => ({ x: b.x - edge, y: start + span - contact, w: edge, h: d }));
      }
      if (b.x + b.w === outer.x + outer.w) {
        faces.push(d => ({ x: b.x + b.w, y: start + contact - d, w: edge, h: d }));
        faces.push(d => ({ x: b.x + b.w, y: start + span - contact, w: edge, h: d }));
      }
    } else {
      if (b.y === outer.y) {
        faces.push(d => ({ x: start + contact - d, y: b.y - edge, w: d, h: edge }));
        faces.push(d => ({ x: start + span - contact, y: b.y - edge, w: d, h: edge }));
      }
      if (b.y + b.h === outer.y + outer.h) {
        faces.push(d => ({ x: start + contact - d, y: b.y + b.h, w: d, h: edge }));
        faces.push(d => ({ x: start + span - contact, y: b.y + b.h, w: d, h: edge }));
      }
    }
  }
  return faces;
}

// Repack only the area already reserved by the plate. Prefer deep chases
// on existing jambs. A wide pair can fit where the drive prevents extension.
function localChases(flats: readonly ApartmentPlanFlat[], count: number, budget: number, pinwheel: boolean,
  clear: (b: Box2D) => boolean, isRejected?: (rects: readonly Box2D[]) => boolean) {
  const homes = flats.map(f => ({id:f.id, outer:box(f.rect), baths:bathsOf(f)}));
  if (homes.some(h => !h.baths.length || h.baths.length > 3) || count < homes.length) return;
  const minDepth = stackDepth + (metric.WALL_SHAFT_MM + metric.WALL_EXTERNAL_MM)/2;
  const pair = 2*stackWidth + metric.WALL_SHAFT_MM;
  // Align the area of a pair to whole millimetres of narrow chase depth.
  let pairDepth = minDepth;
  while (pairDepth <= depth && (pairDepth * pair) % across) pairDepth++;
  const trim = pairDepth * pair / across - (depth + stackDepth);
  const wide = (n: number) => n*stackWidth + 2*metric.WALL_SHAFT_MM;
  const extra = budget - homes.reduce((a,h)=>a + wide(h.baths.length)*depth,0);
  const smallWidth = homes.filter(h=>h.baths.length === 2).length * wide(2);
  if (pinwheel && (extra < 0 || !smallWidth || extra % smallWidth)) return;
  const chosen: {id:string; rect:Box2D}[] = [];
  let attempts = 0;
  const maxAttempts = isRejected ? 32768 : 4096;
  function fit(index: number, bath: number, remaining: number, area: number): boolean {
    if (++attempts > maxAttempts || area > budget || chosen.length > count) return false;
    const home = homes[index];
    if (!home) {
      if (chosen.length !== count || area !== budget) return false;
      if (isRejected && isRejected(chosen.map(s => s.rect))) return false;
      return true;
    }
    if (!remaining) return fit(index+1,0,homes[index+1]?.baths.length ?? 0,area);
    const room = home.baths[bath];
    if (!room || chosen.length + homes.length-index > count) return false;
    const choices: {n:number; edge:number; length:number}[] = [];
    if (pinwheel) {
      choices.push({n:remaining,edge:wide(remaining),length:depth+(remaining===2 ? extra/smallWidth : 0)});
    } else {
      for (let n=1; n<=remaining; n++) {
        const length = depth+(n-1)*stackDepth;
        choices.push({n,edge:across,length});
        if (n===2 && trim>0 && depth-trim>=minDepth && pairDepth<=depth) {
          choices.push({n,edge:across,length:length-trim},{n,edge:pair,length:pairDepth});
        }
      }
    }
    for (const {n,edge,length} of choices) {
      if (n < remaining && bath+1 === home.baths.length) continue;
      const faces = fronts(home.outer,box(room.rect),edge);
      // On a pinwheel a living room can wrap the bathroom. Use the
      // opposite jamb first so a wider bay leaves its window exposed.
      const living = pinwheel && flats[index]!.rooms.find(r=>r.type==='living')?.rect;
      if (living) {
        const distance = (b:Box2D) => Math.abs(2*(b.x-living.x)+b.w-living.width) +
          Math.abs(2*(b.y-living.y)+b.h-living.height);
        faces.sort((a,b)=>distance(b(length))-distance(a(length)));
      }
      for (const at of faces) {
        const rect = at(length);
        if (!clear(rect) || chosen.some(s=>!separate(s.rect,rect))) continue;
        if (edge===across && length>depth) {
          const head = at(depth);
          const tail = rect.w===across
            ? {...rect,y:rect.y===head.y ? head.y+head.h : rect.y,h:length-depth}
            : {...rect,x:rect.x===head.x ? head.x+head.w : rect.x,w:length-depth};
          if (homes.some(({outer:f})=>!separate(tail,{x:f.x-900,y:f.y-900,w:f.w+1800,h:f.h+1800}))) continue;
        }
        chosen.push({id:home.id,rect});
        if (fit(index,bath+1,remaining-n,area+edge*length)) return true;
        chosen.pop();
      }
    }
    return fit(index,bath+1,remaining,area);
  }
  if (fit(0,0,homes[0]!.baths.length,0)) return chosen;
}

/** Reserve external plumbing bays on the same macro as the stilt and roof.
 * The private rectangles stay intact. Never expand a measured plate into
 * the perimeter drive, a court, a neighbouring flat or a booked area. */
export function reserveWingDucts(plate: ExactPlate, brief: AreaRequirements, config: MultiSheetApartmentConfig,
  groupByFlat = false, local = false, allowServiceAllowance = false, siteBound?: Box2D) {
  if (!plate.wing || brief.units.some(u => u.targetSuperBuiltUpSqFt !== undefined) ||
      plate.structure.shafts.some(s => s.tags?.includes('shaft:plumbing'))) return;
  const hasPerimeter = perimeterParking(config, plate.envelope);
  if (!hasPerimeter && !allowServiceAllowance) return;
  const { structure, macro, envelope } = plate;
  const occupied = [...macro.flatBoxes, ...macro.stairBoxes, ...macro.liftBoxes, ...macro.shaftBoxes,
    ...macro.lobbyBoxes!, ...macro.corridorBoxes!];
  const gross = occupied.reduce((sum, b) => sum + b.w * b.h, 0) -
    macro.shaftBoxes.reduce((sum,b,i) => sum + (macro.shaftRoles?.[i] === 'OPEN_TO_SKY_VOID' ?
      Math.max(0,b.w-100)*Math.max(0,b.h-100) : 0),0);
  const carpet = brief.units.reduce((sum,u) => sum + (u.targetCarpetSqFt ?? 0) * MM2_PER_SQ_FT, 0);
  const explicitMax = brief.efficiency?.maxLoadingPct;
  const maxPct = allowServiceAllowance && explicitMax === undefined ? 62 : Math.min(55, explicitMax ?? 55);
  const cap = carpet * (1 + maxPct / 100);
  // Two half 100 mm duct walls, plus a half 230 mm weather wall
  // opposite a half 100 mm duct wall around the 600 x 900 clear stack.
  let used = gross;
  const spaces: Box2D[] = [];
  const bays = plate.serviceBoxes ?? macro.flatBoxes;
  const approaches = hasPerimeter
    ? stiltRows(bays,macro.coreBox,parkingGoals(config),false,true).flatMap((row,i) => {
        const bay = bays[i]!;
        return row.filter(r=>r.kind!=='access').map(r=>{
          if (r.w > r.h) {
            // The first row below the amenities can face the opposite drive
            // through its open apron on a stepped plate.
            const west = bay.x<macro.coreBox.x;
            const blocked = occupied.some(b => b !== bay && b.y<r.y+r.h && b.y+b.h>r.y &&
              (west ? b.x+b.w<=bay.x : b.x>=bay.x+bay.w));
            const left = blocked ? !west : west;
            return { ...r, y:r.y-115, h:r.h+230,
              x:left ? envelope.x : r.x, w:left ? r.x+r.w-envelope.x : envelope.x+envelope.w-r.x };
          }
          const rear = r.y < bay.y + bay.h/2;
          return { ...r,x:r.x-115,w:r.w+230,y:rear ? envelope.y : r.y,
            h:rear ? r.y+r.h-envelope.y : envelope.y+envelope.h-r.y };
        });
      })
    : [];
  const boundsLimit = allowServiceAllowance && siteBound ? siteBound : envelope;
  const available = (b: Box2D) => b.x >= boundsLimit.x && b.y >= boundsLimit.y &&
    b.x + b.w <= boundsLimit.x + boundsLimit.w && b.y + b.h <= boundsLimit.y + boundsLimit.h &&
    occupied.every(o=>separate(b,o)) && approaches.every(o=>separate(b,o));
  const clear = (b:Box2D) => available(b) && spaces.every(o=>separate(b,o));
  // Ensure every flat receives at least one adjacent duct (falling back to narrowGapFronts
  // sized for the 230 mm weather wall + 600 mm stack + 100 mm outer wall when an opposing
  // flat's duct leaves < depth mm in an inter-flat gap) before giving any flat a second duct.
  const narrowEdge = stackWidth + 180; // 780 mm = 115 + 600 + 50 + 15 margin
  const placedFlats = new Set<string>();
  const flatHasDuct = (flat: ApartmentPlanFlat) => placedFlats.has(flat.id);
  const flatCounts = new Map<string, number>();
  const narrowIndices = new Set<number>();
  const placeSlot = (flat: ApartmentPlanFlat, bath: ApartmentPlanFlat['rooms'][number], allowNarrow: boolean) => {
    const outer = box(flat.rect), baths = bathsOf(flat);
    const edge = groupByFlat ? baths.length * stackWidth + 180 : across;
    if (used + edge * depth >= cap) return false;
    const primary = fronts(outer, box(bath.rect), edge).map(at => at(depth));
    let slot = primary.find(clear);
    let isNarrow = false;
    if (!slot && allowNarrow && used + narrowEdge * depth < cap) {
      slot = narrowGapFronts(outer, box(bath.rect), narrowEdge).map(at => at(depth)).find(clear);
      isNarrow = Boolean(slot);
    }
    if (!slot) return false;
    if (isNarrow) narrowIndices.add(spaces.length);
    spaces.push(slot);
    placedFlats.add(flat.id);
    flatCounts.set(flat.id, (flatCounts.get(flat.id) ?? 0) + 1);
    used += slot.w * slot.h;
    return true;
  };
  const tryNarrow = !groupByFlat && !local && plate.wing === 'y_shape_triwing';
  if (tryNarrow) {
    for (const flat of structure.flats) {
      if (flatHasDuct(flat)) continue;
      for (const bath of bathsOf(flat)) {
        if (placeSlot(flat, bath, true)) break;
      }
    }
    for (const flat of structure.flats) {
      for (const bath of bathsOf(flat)) {
        if ((flatCounts.get(flat.id) ?? 0) >= bathsOf(flat).length) break;
        placeSlot(flat, bath, false);
      }
    }
  } else {
    for (const flat of structure.flats) {
      for (const bath of bathsOf(flat)) {
        if (placeSlot(flat, bath, false) && groupByFlat) break;
      }
    }
  }
  if (!spaces.length || (groupByFlat && spaces.length !== structure.flats.length)) return;
  // A second independent stack can occupy the far end of a bay. Extend
  // away from the building, without covering another metre of facade.
  let extra = groupByFlat ? 0 : structure.flats.reduce((n,f) => n + f.rooms.filter(r =>
    r.type === 'bathroom' || r.type === 'common_toilet').length,0) - spaces.length;
  // Prefer extending narrow inter-flat gap shafts first so starved flats keep both stacks locally.
  const orderedSpaces = [
    ...[...narrowIndices].map(i => ({ b: spaces[i]!, narrow: true })),
    ...spaces.map((b) => ({ b, narrow: false })).filter((_, i) => !narrowIndices.has(i)),
  ];
  for (const { b, narrow } of [...orderedSpaces, ...orderedSpaces]) {
    const stepW = narrow ? narrowEdge : across;
    if (!extra || used + stepW * 900 >= cap) break;
    const isVert = narrow ? b.w === narrowEdge : b.w === across;
    const tails = isVert
      ? [{...b,y:b.y-900,h:900},{...b,y:b.y+b.h,h:900}]
      : [{...b,x:b.x-900,w:900},{...b,x:b.x+b.w,w:900}];
    const tail = tails.find(t => clear(t) && (narrow || !macro.flatBoxes.some(f =>
      t.x < f.x+f.w+900 && t.x+t.w > f.x-900 && t.y < f.y+f.h+900 && t.y+t.h > f.y-900)));
    if (!tail) continue;
    if (isVert) { b.y = Math.min(b.y,tail.y); b.h += 900; }
    else { b.x = Math.min(b.x,tail.x); b.w += 900; }
    used += stepW * 900;
    extra--;
  }
  let owners = groupByFlat ? structure.flats.map(f=>f.id) : [];
  // In a pinwheel the two original core returns touch only balconies.
  // Exchange them for facade chases only if the entire area can be reused.
  const pinwheel = local && plate.wing === 'butterfly_pinwheel' && structure.shafts.length === 2 &&
    macro.shaftRoles?.every(r=>r==='SERVICE_SHAFT');
  if (local) {
    const budget = used - gross + (pinwheel ? macro.shaftBoxes.reduce((s,b)=>s+b.w*b.h,0) : 0);
    const localPrefix = plate.variant + '-local-plumbing-';
    const rejectedSet = config.rejectedTopologyHashes?.length ? new Set(config.rejectedTopologyHashes) : undefined;
    const isLocalRejected = rejectedSet
      ? (rects: readonly Box2D[]) => rejectedSet.has(localPrefix + rects.map(b => b.w + 'x' + b.h).join('.'))
      : undefined;
    const result = localChases(structure.flats,spaces.length,budget,!!pinwheel,available,isLocalRejected);
    if (!result || (!pinwheel && spaces.every((b,i)=>{
      const q = result[i]!.rect;
      return b.x===q.x && b.y===q.y && b.w===q.w && b.h===q.h;
    }))) return;
    spaces.splice(0,spaces.length,...result.map(s=>s.rect));
    owners = result.map(s=>s.id);
  }
  const base = pinwheel ? occupied.filter(b=>!macro.shaftBoxes.includes(b)).map(ring)
    : [structure.boundary.map(p => [p.x,p.y] as [number,number])];
  const merged = clip.union([base[0]!], ...base.slice(1).map(r=>[r]), ...spaces.map(b => [ring(b)]));
  if (merged.length !== 1 || merged[0]!.length !== 1) return;
  const boundary = merged[0]![0]!.slice(0,-1).map(([x,y])=>({x,y}));
  const ducts: ApartmentCoreElement[] = spaces.map(({x,y,w,h},i) => ({
    id:'bath_duct_' + (i+1), name:'Washroom duct ' + (i+1), assignedFlatId:null,
    architecturalRole:'SERVICE_SHAFT', tags:['shaft:plumbing','shaft:weather-wall',
      ...(owners[i] ? ['shaft:serves:'+owners[i]] : []), ...(local ? ['shaft:local-branches'] : [])],
    rect:{x,y,width:w,height:h},
  }));
  const variant = plate.variant + (local ? '-local-plumbing-' : '-plumbing-') + spaces.map(b => b.w+'x'+b.h).join('.');
  if (config.rejectedTopologyHashes?.includes(variant)) return;
  const allBoxes = [...occupied, ...spaces];
  const minX = Math.min(...allBoxes.map(b => b.x));
  const minY = Math.min(...allBoxes.map(b => b.y));
  const maxX = Math.max(...allBoxes.map(b => b.x + b.w));
  const maxY = Math.max(...allBoxes.map(b => b.y + b.h));
  const nextEnvelope = allowServiceAllowance && siteBound
    ? { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
    : envelope;
  return { ...plate, envelope: nextEnvelope, variant, structure:{...structure,boundary,shafts:[...pinwheel ? [] : structure.shafts,...ducts]},
    macro:{...macro,shaftBoxes:[...pinwheel ? [] : macro.shaftBoxes,...spaces],
      shaftRoles:[...pinwheel ? [] : macro.shaftRoles!,...spaces.map(()=>'SERVICE_SHAFT' as const)]} } satisfies ExactPlate;
}

// The input bays already have the weather-wall profile on the court side.
// Place them by rigid motions. Neither a window nor an area target is used
// to resize a dwelling once its individual partition has been solved.
export function assembleWing(shape: WingShape, bays: WingBay[], site: Box2D, config: MultiSheetApartmentConfig,
  groupByFlat = false): ExactPlate | undefined {
  const stairs: ApartmentCoreElement[] = [], lifts: ApartmentCoreElement[] = [];
  const lobbies: ApartmentCoreElement[] = [], corridors: ApartmentCoreElement[] = [], shafts: ApartmentCoreElement[] = [];
  const flats: ApartmentPlanFlat[] = [], openings: ApartmentPlanOpening[] = [];
  let serviceOrder: WingBay[] | undefined;
  const living = (b: WingBay) => b.flat.rooms.find(r => r.id === 'living')!.rect;
  const tail = (b: WingBay) => b.flat.rect.y + b.flat.rect.height - living(b).y;
  const stair = bays[0]!.plate.macro.stairBoxes[0]!;
  let valid = true;
  function core(list: ApartmentCoreElement[], label: string, x: number, y: number, w: number, h: number) {
    const key = list === stairs ? 'stair' : list === lifts ? 'lift' : list === lobbies ? 'hall' :
      list === corridors ? 'link' : 'duct';
    const element: ApartmentCoreElement = { id: key + '_' + (list.length + 1),
      name: label + ' ' + (list.length + 1), assignedFlatId: null, rect: { x, y, width:w, height:h } };
    if (w <= 0 || h <= 0) valid = false;
    list.push(element);
    return element;
  }
  function join(a: Endpoint, b: Endpoint, width = 1500, doorType = 'open_passage', isFlatEntrance = false) {
    const d = createConnectingDoor('door_' + a.id + '_' + b.id, a, b, width, {doorType,isFlatEntrance});
    if (!d || Math.max(d.rect.width, d.rect.height) !== width) valid = false;
    else openings.push(d);
  }
  // Anchor the living-room wall to a landing. The two axes point out of
  // the core and towards the balcony, respectively.
  function attach(b: WingBay, x: number, y: number, outward: Axis, along: Axis, landing: Endpoint) {
    const {flat, index} = b;
    const id = 'flat_' + String(index + 1).padStart(2, '0'), prefix = id + '__';
    const day = living(b);
    const transform = (r: ApartmentRectMm): ApartmentRectMm => {
      const d = flat.rect.x + flat.rect.width - r.x - r.width, t = r.y - day.y;
      const corner = (offset: number, n: number, m: number) =>
        offset + n * d + m * t + Math.min(0, n * r.width) + Math.min(0, m * r.height);
      return { x: corner(x, outward[0], along[0]), y: corner(y, outward[1], along[1]),
        width: outward[0] ? r.width : r.height, height: outward[0] ? r.height : r.width };
    };
    const rooms = flat.rooms.map(r => ({...r, id: prefix+r.id, rect: transform(r.rect),
      name: 'Flat 0' + (index+1) + ' ' + r.name,
      bathroomOwnerRoomId: r.bathroomOwnerRoomId ? prefix+r.bathroomOwnerRoomId : undefined }));
    const ids = new Set(flat.rooms.map(r => r.id));
    for (const d of b.plate.structure.openings) {
      if (!d.connects?.every(k => ids.has(k))) continue;
      openings.push({...d, id:prefix+d.id, rect:transform(d.rect), adjacentRoomId:prefix+d.adjacentRoomId,
        connects:[prefix+d.connects[0],prefix+d.connects[1]]});
    }
    join(landing, rooms.find(r=>r.id===prefix+'living')!, metric.DOOR_MAIN_ENTRANCE_WIDTH_MM, 'single', true);
    flats[index] = {...flat, id, label:'Flat 0'+(index+1), rect:transform(flat.rect), rooms};
  }
  const [a,b,c,d] = bays as [WingBay,WingBay,WingBay,WingBay];
  if (shape === 'butterfly_pinwheel') {
    // Four quarter-turns around a shared lobby. Set back the blades to
    // expose the bedrooms and keep each balcony clear of the next home.
    const w = 4150 + stair.h + 1200, h = 2 * stair.w + 3200;
    const mid = core(corridors,'Central passage',0,stair.w,w,3200);
    const bank = (mirror: boolean) => {
      const place = (list: ApartmentCoreElement[], label: string, x: number,y: number,dx: number,dy: number) =>
        core(list,label,mirror?w-x-dx:x,mirror?h-y-dy:y,dx,dy);
      const hall = place(lobbies,'Lift lobby',2000,0,2150,stair.w);
      const flight = place(stairs,'Staircase',4150,0,stair.h,stair.w);
      const lift = place(lifts,'Passenger lift',0,0,2000,2200);
      place(shafts,'Service riser',0,2200,2000,stair.w-2200);
      // Leave the return beside the bathroom open along the facade.
      join(hall,mid); join(hall,flight,1200); join(hall,lift,1050,'sliding');
      return hall;
    };
    const first = bank(false), second = bank(true);
    const run = (u: WingBay) => Math.min(3950, living(u).height - 300);
    if (Math.min(run(a),run(c)) < 3450 || Math.max(tail(b),tail(d)) + 1200 > h - 1800) return;
    attach(a,run(a)-living(a).height,0,up,east,first);
    attach(b,w,1200,east,down,mid);
    attach(c,w-run(c)+living(c).height,h,down,west,second);
    attach(d,0,h-1200,west,up,mid);
  } else {
    // Opposing end bands leave a clear gap between outdoor slabs.
    const gap = 3600;
    const span = Math.max(tail(a)+tail(c),tail(b)+tail(d)) + gap;
    const bank = (hall:Endpoint, mid:Endpoint, flight:Box2D, lift:Box2D) => {
      const s = core(stairs,'Staircase',flight.x,flight.y,flight.w,flight.h);
      const l = core(lifts,'Passenger lift',lift.x,lift.y,lift.w,lift.h);
      join(hall,mid); join(hall,s,1200); join(hall,l,1050,'sliding');
    };
    const fixedShares = config.units?.some(u => u.targetSuperBuiltUpSqFt !== undefined);
    const aisle = shape === 't_shape' || !fixedShares && ['triangle_wedge','u_shape','h_shape','c_shape_courtyard','l_shape'].includes(shape)
      ? 1800 : shape === 'h_shape' || shape === 'c_shape_courtyard' ? 1850 : 2000;
    const [small,other,large,last]=[...bays].sort((p,q)=>p.flat.rect.width-q.flat.rect.width || p.index-q.index) as [WingBay,WingBay,WingBay,WingBay];
    const head = (b:WingBay) => b.flat.rect.height-tail(b);
    if (shape === 'triangle_wedge') {
      // Right-hand wedge in three narrowing steps. The shallow intermediate
      // landing leaves a recess between the top bedrooms and the spine.
      const width=12400, floor=head(large), ledge=floor+tail(large)+gap;
      const rise=ledge+other.flat.rect.width;
      const landing=aisle+2000+tail(other);
      const mid=core(corridors,'Stepped spine',0,floor+aisle,aisle,rise-floor-aisle);
      const broad=core(lobbies,'Base landing',0,floor,width,aisle);
      const upper=core(lobbies,'Upper landing',aisle,ledge-aisle,landing-aisle,aisle);
      bank(broad,mid,{x:3200,y:floor-stair.h,w:stair.w,h:stair.h},
        {x:3200+stair.w,y:floor-2000,w:2200,h:2000});
      bank(upper,mid,{x:aisle,y:ledge-aisle-stair.h,w:stair.w,h:stair.h},
        {x:aisle+stair.w,y:ledge-aisle-2000,w:2200,h:2000});
      attach(large,0,floor,west,down,broad);
      attach(last,width,floor,east,down,broad);
      attach(other,landing,ledge,down,west,upper);
      attach(small,0,rise,west,up,mid);
    } else if (shape === 'curved_arc') {
      // A stepped bow. The crown faces out, the two end bays turn
      // through a quarter turn and enclose the open side of the arc.
      const [nw,ne,sw,se]=[small,other,large,last] as const;
      const x=tail(nw)+Math.floor(gap/2), end=tail(ne)+Math.ceil(gap/2);
      const mid=core(corridors,'Crown passage',-x,0,x+end,aisle);
      attach(nw,-x,0,up,east,mid);
      attach(ne,end,0,up,west,mid);
      const wing=6200;
      for (const left of [true,false]) {
        const bay=left?sw:se, height=gap+tail(bay);
        if (height-aisle<stair.h+2200) return;
        const hall=core(lobbies,'Side landing',left?-wing:wing-aisle,aisle,aisle,height-aisle);
        bank(hall,mid,{x:left?aisle-wing:wing-aisle-stair.w,y:aisle,w:stair.w,h:stair.h},
          {x:left?aisle-wing:wing-aisle-2000,y:aisle+stair.h,w:2000,h:2200});
        attach(bay,left?-wing:wing,height,left?west:east,up,hall);
      }
    } else if (shape === 'y_shape_triwing') {
      // Two projecting upper arms serve one home each. The central
      // spine continues to the opposing entries of the two stem homes.
      const [nw,ne,sw,se]=[large,last,small,other] as const;
      const end=aisle+stair.h+2000+Math.max(tail(sw),tail(se));
      const mid=core(corridors,'Branch spine',-1000,-end,aisle,end);
      for (const left of [true,false]) {
        const bay=left?nw:ne, reach=tail(bay)+(fixedShares?5300:4600);
        const hall=core(lobbies,'Arm landing',left?-reach:1000,-aisle,reach-1000,aisle);
        bank(hall,mid,{x:left?-1000-stair.w:1000,y:-aisle-stair.h,w:stair.w,h:stair.h},
          {x:left?-3200-stair.w:1000+stair.w,y:-aisle-2000,w:2200,h:2000});
        attach(bay,left?-reach:reach,0,down,left?east:west,hall);
        attach(left?sw:se,left?-1000:1000,-end,left?west:east,down,mid);
      }
    } else if (shape === 'h_shape' || shape === 'u_shape' || shape === 'c_shape_courtyard') {
      // Two parallel residential bars. An H crosses at the middle, while a U
      // closes one end. Turn the whole arrangement for a side-open court.
      const turn = shape === 'c_shape_courtyard';
      const central = shape === 'h_shape';
      const run = span + (turn && fixedShares ? 900 : 0);
      const width = 2 * (aisle + stair.w) + (central ? (fixedShares ? 1200 : 400) : 0);
      const transpose = ({x,y,w,h}:Box2D) => turn ? {x:y,y:x,w:h,h:w} : {x,y,w,h};
      const passage = (list:ApartmentCoreElement[], name:string, rect:Box2D) => {
        const {x,y,w,h} = transpose(rect);
        return core(list,name,x,y,w,h);
      };
      const y = central ? Math.floor((run-aisle)/2) : 0;
      const mid = passage(corridors,'Cross passage',{x:aisle,y,w:width-2*aisle,h:aisle});
      for (const left of [true,false]) {
        const x = left ? 0 : width-aisle;
        const lobby = passage(lobbies,'Lift gallery',{x,y:0,w:aisle,h:run});
        const reverse = central && left;
        const sy = reverse ? y-stair.h : y+aisle;
        const ly = central ? (reverse ? y+aisle : y-2200) : sy+stair.h;
        bank(lobby,mid,transpose({x:left?aisle:x-stair.w,y:sy,w:stair.w,h:stair.h}),
          transpose({x:left?aisle:x-2000,y:ly,w:2000,h:2200}));
        const edge = left ? 0 : width;
        if (turn) {
          attach(left?a:b,0,edge,left?up:down,east,lobby);
          attach(left?c:d,run,edge,left?up:down,west,lobby);
        } else {
          attach(left?a:b,edge,0,left?west:east,down,lobby);
          attach(left?c:d,edge,run,left?west:east,up,lobby);
        }
      }
    } else if (shape === 't_shape') {
      // Move the stair end of the stem along the living room. This trades
      // gallery length for service bays without moving the balcony faces.
      const inset = groupByFlat ? 4 * PLUMB_SHAFT_MIN.widthMm : 0;
      if (groupByFlat && living(large).height < inset + aisle) return;
      const length=tail(large)+2600+tail(last)-inset;
      const y=length+head(last)+1500;
      const x=-last.flat.rect.width-1300;
      const right = fixedShares || groupByFlat ? 4800 : 3900;
      // Keep the amenity strip at the neck and both arm ends free
      // for parking, independently of the order of the user's flats.
      serviceOrder=[last,small,other,large];
      const mid=core(corridors,'Neck',aisle,length-aisle,1800,y-length+aisle);
      const stem=core(lobbies,'Stem gallery',0,0,aisle,length);
      const cap=core(lobbies,'Crossbar',x,y,right-x,aisle);
      bank(stem,mid,{x:aisle,y:0,w:stair.h,h:stair.w},
        {x:aisle,y:stair.w,w:2000,h:2200});
      bank(cap,mid,{x:-7000,y:y+aisle,w:stair.w,h:stair.h},
        {x:-7000+stair.w,y:y+aisle,w:2200,h:2000});
      attach(large,0,-inset,west,down,stem);
      attach(last,0,length,west,up,stem);
      attach(small,x,y,west,down,cap);
      attach(other,right,y,east,down,cap);
    } else if (shape === 'l_shape') {
      // Turn the second pair around an open corner. Keep the return
      // gallery off the exposed bathroom faces on the shorter leg.
      const [nw,sw,third,fourth]=[small,other,large,last] as const;
      serviceOrder=[third,nw,sw,fourth];
      // Reserve the two side drives and two open recesses. Adjust only
      // the outdoor slab beyond the weather wall, retaining 1200 mm.
      const recess=1700;
      const width=nw.flat.rect.width+third.flat.rect.height+fourth.flat.rect.height+2*recess;
      const trim=Math.max(0,Math.ceil((width-Math.min(site.w,config.plotWidthMm-12000))/2));
      if ([third,fourth].some(t=>t.flat.rooms.some(r=>
        (r.id==='balcony'||r.id==='utility') && r.rect.height-trim<1200+metric.WALL_EXTERNAL_MM))) return;
      const shorten = ({flat,...rest}:WingBay):WingBay => ({...rest,flat:{...flat,
        rect:{...flat.rect,height:flat.rect.height-trim},rooms:flat.rooms.map(r=>
          r.id==='balcony'||r.id==='utility'?{...r,rect:{...r.rect,height:r.rect.height-trim}}:r)}});
      const ne=shorten(third),se=shorten(fourth);
      const height=tail(nw)+gap+tail(sw);
      const y=height+2900;
      const x=recess+ne.flat.rect.height-tail(ne);
      const run=tail(ne)+recess+tail(se);
      const westHall=core(lobbies,'West gallery',0,0,aisle,height);
      const southHall=core(lobbies,'South gallery',x,y-aisle,run,aisle);
      const mid=core(corridors,'Elbow',aisle,height-aisle,x,y-height);
      bank(westHall,mid,{x:aisle,y:0,w:stair.h,h:stair.w},
        {x:aisle,y:stair.w,w:2000,h:2200});
      bank(southHall,mid,{x:x+aisle,y:y-aisle-stair.h,w:stair.w,h:stair.h},
        {x:x+aisle+stair.w,y:y-aisle-2000,w:2200,h:2000});
      attach(nw,0,0,west,down,westHall);
      attach(sw,0,height,west,up,westHall);
      attach(ne,x,y,down,east,southHall);
      attach(se,x+run,y,down,west,southHall);
    } else if (shape === 'cruciform_plus') {
      const [left,right,top,bottom]=[large,last,small,other] as const;
      const reach=fixedShares ? 6200 : 4800, run=stair.h+2200;
      const mid=core(corridors,'Crossing',-reach,0,2*reach,aisle);
      attach(left,-reach,0,west,down,mid);
      attach(right,reach,0,east,down,mid);
      for (const first of [true,false]) {
        const x=-2850,y=first?-run:aisle;
        const hall=core(lobbies,'Arm landing',x,y,aisle,run);
        bank(hall,mid,{x:x+aisle,y:first?y:y+2200,w:stair.h,h:stair.w},
          {x:x+aisle,y:first?y+stair.h:y,w:2000,h:2200});
        attach(first?top:bottom,x,first?y:y+run,first?up:down,east,hall);
      }
    } else if (shape === 'o_shape_donut') {
      // Complete circulation loop with an explicit through-court. The
      // centre is excluded from common area and stays open on every level.
      // Retain jambs on both sides of every 1500 mm gallery passage.
      // The two 1200 mm outdoor returns continue past the bathroom windows.
      const side = fixedShares ? 1850 : 1800, w = stair.w + 2200 + 2400;
      const depth = fixedShares ? 1950 : 1800;
      // Bring both banks in equally, keeping the outdoor slab separation,
      // court width and all four gallery widths unchanged.
      const inset = groupByFlat ? PLUMB_SHAFT_MIN.widthMm : 0;
      const run = span - 2 * inset;
      if (groupByFlat && bays.some(bay=>living(bay).height < inset + depth)) return;
      const bank = (bottom: boolean) => {
        const y = bottom ? run : -2000;
        const hall = core(lobbies,'Lift lobby',0,bottom?run-depth:0,w,depth);
        const flight = core(stairs,'Staircase',1200,bottom?run:-stair.h,stair.w,stair.h);
        const lift = core(lifts,'Passenger lift',1200+stair.w,y,2200,2000);
        join(hall,flight,1200); join(hall,lift,1050,'sliding');
        return hall;
      };
      const first = bank(false), last = bank(true);
      for (const x of [0,w-side]) {
        const link = core(corridors,'Courtyard gallery',x,depth,side,run-2*depth);
        join(first,link); join(last,link);
      }
      const court=core(shafts,'Open courtyard',side,depth,w-2*side,run-2*depth);
      shafts[shafts.indexOf(court)]={...court,architecturalRole:'OPEN_TO_SKY_VOID'};
      attach(a,0,-inset,west,down,first); attach(b,w,-inset,east,down,first);
      attach(c,0,run+inset,west,up,last); attach(d,w,run+inset,east,up,last);
    } else {
      // Two longitudinal wings project in opposite directions from a
      // transverse bridge. Preserve the two outside recesses of a stepped S.
      const side = fixedShares ? 2000 : 1800, w = stair.h + 2*side;
      const shift = stair.w + 2200 + 1200, end = span+shift;
      const cross = fixedShares ? 2300 : 2000;
      if (shift+cross > span) return;
      const mid = core(corridors,'Cross passage',side,Math.floor(end/2-cross/2),stair.h,cross);
      const bank = (mirror:boolean) => {
        const hall = core(lobbies,'Lift gallery',mirror?w-side:0,mirror?shift:0,side,span);
        const flight = core(stairs,'Staircase',side,mirror?end-stair.w:0,stair.h,stair.w);
        const lift = core(lifts,'Passenger lift',mirror?w-side-2000:side,mirror?end-stair.w-2200:stair.w,2000,2200);
        join(hall,flight,1200); join(hall,lift,1050,'sliding'); join(hall,mid);
        return hall;
      };
      const first = bank(false), last = bank(true);
      attach(a,0,0,west,down,first); attach(b,w,shift,east,down,last);
      attach(c,0,span,west,up,first); attach(d,w,end,east,up,last);
    }
  }
  if (!valid) return;
  const common = [...lobbies,...corridors,...stairs,...lifts,...shafts];
  const bounds = (items: readonly Endpoint[]) => {
    const x=Math.min(...items.map(t=>t.rect.x)), y=Math.min(...items.map(t=>t.rect.y));
    return {x,y,w:Math.max(...items.map(t=>t.rect.x+t.rect.width))-x,h:Math.max(...items.map(t=>t.rect.y+t.rect.height))-y};
  };
  const all = [...common,...flats], ext = bounds(all);
  const x=Math.round(site.x+(site.w-ext.w)/2);
  let y=Math.round(site.y+(site.h-ext.h)/2);
  // Keep the rear drive clear when shifting the footprint frees enough
  // space for the front cross-aisle and the entrance approach.
  const rear = Math.max(site.y,6000);
  if (rear < y && !perimeterParking(config,{...ext,x,y}) && perimeterParking(config,{...ext,x,y:rear})) y=rear;
  if (x<site.x || y<site.y || x+ext.w>site.x+site.w || y+ext.h>site.y+site.h) return;
  // Put the long leg of a T towards the road. Reflect all attached
  // openings and the service levels together with the private rooms.
  const move = <T extends {rect:ApartmentRectMm}>(el:T):T => ({...el,rect:{...el.rect,x:el.rect.x+x-ext.x,
    y:shape==='t_shape'?y+ext.h-(el.rect.y-ext.y)-el.rect.height:el.rect.y+y-ext.y}});
  const rectangles = all.map(el=>box(move(el).rect));
  const merged = clip.union([ring(rectangles[0]!)], ...rectangles.slice(1).map(r=>[ring(r)]));
  if (merged.length !== 1 || merged[0]!.length !== 1) return;
  const outline = merged[0]![0]!;
  const area = outline.slice(1).reduce((s,[x,y],i)=>s+outline[i]![0]*y-outline[i]![1]*x,0);
  if (Math.abs(area) !== 2*rectangles.reduce((s,r)=>s+r.w*r.h,0)) return;
  const boundary = outline.slice(0,-1).map(([x,y])=>({x,y}));
  const positions = flats.map(f=>box(move(f).rect));
  const boxes = (els: ApartmentCoreElement[]) => els.map(r=>box(move(r).rect));
  const lobbyBoxes=boxes(lobbies), corridorBoxes=boxes(corridors);
  const variant = shape + '-' + bays.map(b=>b.index+'_'+b.plate.variant).join('.') +
    '-' + common.map(e => e.rect.width+'x'+e.rect.height).join('.');
  return { variant, wing:shape, envelope:{...ext,x,y}, serviceBoxes:serviceOrder?.map(b=>positions[b.index]!) ?? positions,
    penalty:bays.reduce((s,b)=>s+b.plate.penalty,0),
    structure:{source:'DETERMINISTIC_SCHEMATIC',boundary,flats:flats.map(f=>({...move(f),rooms:f.rooms.map(move)})),
      ungroupedRooms:[],commonRooms:[],stairs:stairs.map(move),lifts:lifts.map(move),lobbies:lobbies.map(move),
      corridors:corridors.map(move),shafts:shafts.map(move),openings:openings.map(move)},
    macro:{coreBox:bounds(common.map(move)),flatBoxes:positions,
      corridorIsEastForFlat:flats.map(f=>f.rect.x<0),lobbyBox:lobbyBoxes[0]!,lobbyBoxes,
      corridorBox:corridorBoxes[0]!,corridorBoxes,stairBoxes:boxes(stairs),liftBoxes:boxes(lifts),
      shaftBoxes:boxes(shafts),shaftRoles:shafts.map(t=>t.architecturalRole==='OPEN_TO_SKY_VOID'?'OPEN_TO_SKY_VOID':'SERVICE_SHAFT')} };
}
