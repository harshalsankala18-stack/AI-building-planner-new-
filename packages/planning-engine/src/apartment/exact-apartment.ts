import {
  APARTMENT_METRIC_CLEARANCES as metric, AreaFraction, RoomType, SQUARE_FOOT,
  type Floor, type MultiSheetApartmentConfig, type Wall,
} from '@ai-floor-planner/core';
import { measureFlatAreaComponents } from '@ai-floor-planner/geometry-engine';
import type { ApartmentPlanOpening, ApartmentPlanRoom, ApartmentPlanStructure } from '../interpretation/apartment-plan';
import { createConnectingDoor, type Box2D, type MacroPartition } from '../interpretation/space-filling-snapper';

/** A bounded family of orthogonal single apartments. The envelope, vertical
 * circulation and dwelling are one candidate, never scaled independently. */
export interface ExactPlate {
  wing?: import('./exact-wing-plate').WingShape;
  /** IDs of dwellings re-partitioned for shorter private circulation. */
  compactAccess?: readonly string[];
  /** Recess both stair ends to expose bathroom windows to outdoor courts. */
  court?: { inset: number; coreWidth: number };
  envelope: Box2D;
  macro: MacroPartition;
  structure: ApartmentPlanStructure;
  /** Non-overlapping slab rectangles for stepped private footprints. */
  serviceBoxes?: Box2D[];
  variant: string;
  penalty: number;
}

export const exactFamily = 'SINGLE_APARTMENT_SIDE_CORE';
export const multiExactFamily = 'MULTI_APARTMENT_SHARED_CORE';
export const isMeasuredFamily = (family?: string) => family === exactFamily || family === multiExactFamily;
const facade = metric.WALL_EXTERNAL_MM;
const separation = metric.WALL_CORRIDOR_MM;
const balconyDepth = metric.BALCONY_TARGET_CLEAR_DEPTH_MM + facade;
const across = (facade + separation) / 2;
const rect = ({x, y, w, h}: Box2D) => ({ x, y, width: w, height: h });

/** Keep a continuous weather wall behind the balcony and a continuous core
 * separation across the duct. Ordinary interior walls retain their own profile.
 * These are design inputs, never free variables for a residual adjustment. */
export function sideCoreWalls(walls: Wall[], flat: Box2D): Wall[] {
  return walls.map(w => {
    if (!w.unitIds?.length) return w;
    if (w.startPoint.x === flat.x + flat.w && w.endPoint.x === flat.x + flat.w) {
      return { ...w, thickness: separation };
    }
    if (w.wallUse === 'BALCONY' && w.boundaryRole === 'FULL_HEIGHT_WALL' &&
        w.startPoint.y === flat.y + flat.h - balconyDepth && w.endPoint.y === w.startPoint.y) {
      return { ...w, thickness: facade };
    }
    return w;
  });
}

/** Enumerate factor pairs of the exact decimal target. Bounding the search
 * by a dwelling span keeps runtime independent of plot acreage. A miss is
 * only evidence about this family and grid, never proof of infeasibility. */
/**
 * Diagnoses whether an exact carpet area target in sq ft can be represented
 * exactly by integer-millimetre orthogonal polygon vertices.
 * Since 1 sq ft = 92,903.04 mm² = 2,322,576 / 25 mm², only multiples of
 * 25 sq ft yield exact integer mm² areas. No integer-mm polygon can produce
 * a fractional area other than .0 or .5 mm².
 */
export function diagnoseExactTargetPrecision(targetSqFt: number): {
  readonly exactIntegerMm2: boolean;
  readonly targetMm2Exact: string;
  readonly fractionalMm2: number;
  readonly nearestLowerIntegerMm2SqFt: number;
  readonly nearestUpperIntegerMm2SqFt: number;
  readonly exampleSubMmFactorPair?: { widthMm: number; depthMm: number; precisionMm: number };
  readonly message: string;
} {
  const frac = AreaFraction.of(targetSqFt).mul(SQUARE_FOOT);
  const val = frac.value();
  const exactIntegerMm2 = Number.isSafeInteger(val) && frac.compare(AreaFraction.of(val)) === 0;
  const fractionalMm2 = exactIntegerMm2 ? 0 : Math.abs(val - Math.floor(val));
  const nearestLower = Math.floor(targetSqFt / 25) * 25;
  const nearestUpper = Math.ceil(targetSqFt / 25) * 25;
  let exampleSubMmFactorPair: { widthMm: number; depthMm: number; precisionMm: number } | undefined;
  if (!exactIntegerMm2 && Number.isInteger(targetSqFt) && targetSqFt > 0) {
    // 30 ft = 9144 mm gives exact 0.01 mm depth for any integer sq ft (targetSqFt * 10.16 mm).
    const depthHundredths = Math.round(targetSqFt * 1016);
    if (AreaFraction.of(9144).mul(AreaFraction.of(depthHundredths / 100)).compare(frac) === 0) {
      exampleSubMmFactorPair = { widthMm: 9144, depthMm: depthHundredths / 100, precisionMm: 0.01 };
    }
  }
  const message = exactIntegerMm2
    ? `${targetSqFt} sq ft equals exact integer ${val} mm² on the current integer-millimetre coordinate grid.`
    : `Exact carpet target ${targetSqFt} sq ft equals ${val.toFixed(2)} mm² (non-integer mm²). No polygon with integer-millimetre vertices can produce a fractional area other than .0 or .5 mm². Nearest exact integer-mm² targets are ${nearestLower} sq ft and ${nearestUpper} sq ft (never auto-substituted; requires explicit approval).${exampleSubMmFactorPair ? ` Exact ${targetSqFt} sq ft requires ${exampleSubMmFactorPair.precisionMm} mm coordinate precision (e.g., ${exampleSubMmFactorPair.widthMm} × ${exampleSubMmFactorPair.depthMm} mm).` : ''}`;
  return {
    exactIntegerMm2,
    targetMm2Exact: frac.fraction(),
    fractionalMm2: Number(fractionalMm2.toFixed(4)),
    nearestLowerIntegerMm2SqFt: nearestLower,
    nearestUpperIntegerMm2SqFt: nearestUpper,
    ...(exampleSubMmFactorPair ? { exampleSubMmFactorPair } : {}),
    message,
  };
}

export function exactBays(targetSqFt: number, available: Box2D, coreWidth = 4350) {
  const target = AreaFraction.of(targetSqFt).mul(SQUARE_FOOT);
  const area = target.value();
  const bays: Box2D[] = [];
  if (!Number.isSafeInteger(area) || target.compare(AreaFraction.of(area)) !== 0) return bays;
  const maxWidth = Math.min(20000, available.w - coreWidth - across);
  for (let width = 5000; width <= maxWidth; width++) {
    if (area % width) continue;
    const depth = area / width;
    if (depth < 6500 || depth > 14000) continue;
    const w = width + across + coreWidth;
    const h = depth + facade + balconyDepth;
    const x = Math.round(available.x + (available.w - w) / 2);
    const y = Math.round(available.y + (available.h - h) / 2);
    if (x >= available.x && y >= available.y && x + w <= available.x + available.w &&
        y + h <= available.y + available.h) bays.push({x, y, w, h});
  }
  return bays;
}

function arrange(config: MultiSheetApartmentConfig, envelope: Box2D, baseBedDepth: number, kitchenWidth: number,
  coreWidth: number, twin: boolean, openDining = false, masterExtraMm = 0, masterBathWidth?: number): ExactPlate | undefined {
  const unit = config.units![0]!;
  const count = Number(unit.bhkType[0]);
  const attached = unit.attachedBathCount ?? Math.max(0, count - 1);
  if (!Number.isInteger(attached) || attached < 0 || attached >= count) return;
  const {x, y, h} = envelope;
  const w = envelope.w - coreWidth;
  const flat = { x, y, w, h };
  const rooms: ApartmentPlanRoom[] = [];
  const add = (id: string, name: string, type: RoomType, box: Box2D,
    planningZone: ApartmentPlanRoom['planningZone'], bathroomOwnerRoomId?: string) => {
    const room = {id, name, type, rect: rect(box), planningZone, bathroomOwnerRoomId};
    rooms.push(room);
    return room;
  };
  const openings: ApartmentPlanOpening[] = [];
  type Endpoint = Pick<ApartmentPlanRoom, 'id' | 'rect'>;
  let connected = true;
  function link(a: Endpoint, b: Endpoint, width: number, doorType = 'single', isFlatEntrance = false) {
    const op = createConnectingDoor('door_' + a.id + '_' + b.id, a, b, width, { doorType, isFlatEntrance });
    if (!op || Math.max(op.rect.width, op.rect.height) < width) connected = false;
    else openings.push(op);
  }

  // Private rooms face the south facade. Extra en-suites take full-height
  // bays on that facade so each has an exterior ventilator and a single owner.
  const rise = Math.max(config.floorToFloorHeightMm ?? 3000, config.stiltHeightMm ?? 3000,
    config.verticalStackType === 'BASEMENT_STILT_PLUS_N' ? config.basementHeightMm ?? 3300 : 0);
  const stairH = 2 * 1500 + separation + (Math.ceil(rise / 350) - 1) * 250;
  // Keep the flat perimeter, lobby, day rooms and ventilation contact fixed.
  // A coordinated structural profile already has columns on the original grid.
  const compact = count > 1 && config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE';
  const band = baseBedDepth + (count === 1 ? 0 : 1950);
  const bedDepth = compact ? Math.min(band - 1500, stairH - 1000) : baseBedDepth;
  if (bedDepth < baseBedDepth) return;
  const wetDepth = band - bedDepth;
  const dayDepth = h - balconyDepth - band;
  const diningWidth = (openDining || (config.includeSeparateDining ?? count >= 3))
    ? Math.max(2900, Math.ceil((w - kitchenWidth - 1.80 * (h - balconyDepth - band)) / 50) * 50) : 0;
  const studyWidth = config.includeStudyRoom ? 2550 : 0;
  const livingWidth = w - kitchenWidth - diningWidth - studyWidth;
  const livingArea = dayDepth * livingWidth;
  if (dayDepth < 3100 || livingWidth < 3200 || livingArea < 16e6 ||
      livingArea > (count === 4 ? 62e6 : 48e6) || dayDepth * kitchenWidth < 6.5e6 ||
      kitchenWidth < (count === 1 ? 2200 : 2400) ||
      [kitchenWidth, livingWidth, diningWidth, studyWidth].some(span => span &&
        Math.max(span, dayDepth) > 1.85 * Math.min(span, dayDepth))) return;
  const dayY = y + band;
  const kitchen = add('kitchen', 'Kitchen', RoomType.Kitchen, {x,y:dayY,w:kitchenWidth,h:dayDepth}, 'SERVICE');
  const living = add('living', diningWidth ? 'Living Room' : 'Living and Dining', RoomType.Living,
    {x:x+w-livingWidth,y:dayY,w:livingWidth,h:dayDepth}, 'PUBLIC');
  let next = kitchen;
  if (diningWidth) {
    const dining = add('dining', openDining ? 'Open Dining Area' : 'Dining Room', RoomType.Dining,
      {x:x+kitchenWidth,y:dayY,w:diningWidth,h:dayDepth}, 'PUBLIC');
    link(kitchen, dining, 1000, 'open_passage');
    next = dining;
  }
  // The utility/balcony divider need not line up with a narrow kitchen.
  // Keep the living balcony and both outdoor openings usable.
  const utilityWidth = unit.hasUtilityBalcony ? (count === 1 ? Math.max(3050, kitchenWidth) : kitchenWidth) : 0;
  if (w - utilityWidth < 3050) return;
  const outdoorY = y+h-balconyDepth;
  const balcony = add('balcony', 'Living Balcony', RoomType.Balcony,
    {x:x+utilityWidth,y:outdoorY,w:w-utilityWidth,h:balconyDepth}, 'OUTDOOR');
  link(living, balcony, 1800, 'sliding');
  if (utilityWidth) {
    const utility = add('utility', 'Kitchen Utility Balcony', RoomType.Utility,
      {x,y:outdoorY,w:utilityWidth,h:balconyDepth}, 'OUTDOOR');
    link(kitchen, utility, 900, 'sliding');
  }

  const westBath = attached > 0 ? (masterBathWidth ?? (count > 2 ? 1800 : 2000)) : 0;
  const eastBath = 1800;
  const passage = count === 1
    ? add('passage', 'Private Passage', RoomType.Corridor,
      {x:x+w-2150,y:y+bedDepth-1350,w:2150,h:1350}, 'PRIVATE')
    : add('passage', 'Private Passage', RoomType.Corridor,
      {x:x+westBath,y:y+bedDepth,w:w-westBath-eastBath,h:wetDepth}, 'PRIVATE');
  const common = add('common_bath', 'Common Bathroom', RoomType.Bathroom, count === 1
    ? {x:x+w-2150,y,w:2150,h:bedDepth-1350}
    : {x:x+w-eastBath,y:y+bedDepth,w:eastBath,h:wetDepth}, 'SERVICE');
  link(passage, common, 750);
  link(living, passage, 1100, 'open_passage');
  if (studyWidth) {
    const study = add('study', 'Study', RoomType.Study,
      {x:x+kitchenWidth+diningWidth,y:dayY,w:studyWidth,h:dayDepth}, 'PRIVATE');
    link(study, passage, 900);
    link(next, passage, 1000, 'open_passage');
  } else link(next, living, openDining ? Math.floor((dayDepth - 600) / 10) * 10 : 1200, 'open_passage');

  const extraBaths = Math.max(0, attached - 1);
  const extraWidth = baseBedDepth <= 3200 ? 1750 : 1650;
  const row = w - (count === 1 ? 2150 : 0) - extraBaths * extraWidth;
  const extra = count >= 2 ? masterExtraMm : 0;
  if (extra < 0 || row - extra <= 0) return;
  const secRow = row - extra;
  const nominal = secRow / count;
  if (nominal < 3025 || nominal > bedDepth * 2.1 || bedDepth > nominal * 2.1) return;
  const masterW = Math.round(secRow / count) + extra;
  if (masterW > bedDepth * 2.1 || bedDepth > masterW * 2.1) return;
  if (westBath && masterW - westBath < 1200) return;
  const widths = Array.from({ length: count }, (_, i) =>
    Math.round(secRow * (i + 1) / count) - Math.round(secRow * i / count) + (i === 0 ? extra : 0));
  if (count === 3 && extra === 0) {
    const w0 = widths[0]!, w1 = widths[1]!;
    const targetW0 = bedDepth >= 4200 ? 3520 : 3480;
    const shift = w0 >= 3500
      ? Math.min(200, Math.max(0, w1 - 3500))
      : (w1 >= 3320 && bedDepth >= 3950 ? Math.min(targetW0 - w0, w1 - 3105) : 0);
    if (shift > 0) {
      widths[0] = w0 + shift;
      widths[1] = w1 - shift;
    }
  } else if (count === 4 && extra === 0 && config.structuralLayoutMode !== 'PROVISIONAL_EXISTING_PROFILE') {
    const w0 = widths[0]!, w1 = widths[1]!, w2 = widths[2]!, w3 = widths[3]!;
    if (w0 < 3500 && Math.min(w1, w2, w3) >= 3210) {
      const need = Math.min(3510 - w0, 3 * (Math.min(w1, w2, w3) - 3175));
      if (need > 0) {
        const d1 = Math.floor(need / 3), d2 = Math.floor((need - d1) / 2), d3 = need - d1 - d2;
        widths[0] = w0 + need;
        widths[1] = w1 - d1;
        widths[2] = w2 - d2;
        widths[3] = w3 - d3;
      }
    }
  }
  let cursor = x;
  for (let i = 0; i < count; i++) {
    const width = widths[i]!;
    const bedroom = add('bed_'+i, i ? 'Bedroom '+(i+1) : 'Master Bedroom', RoomType.Bedroom,
      {x:cursor,y,w:width,h:bedDepth}, 'PRIVATE');
    link(passage, bedroom, 900);
    cursor += width;
    if (i === 0 && westBath) {
      const bath = add('master_bath', 'Master En-suite', RoomType.Bathroom,
        {x,y:y+bedDepth,w:westBath,h:wetDepth}, 'SERVICE', bedroom.id);
      link(bedroom, bath, 750);
    } else if (i > 0 && i < attached) {
      const maxBathDepth = Math.max(2000, Math.floor((extraWidth * 1.65) / 10) * 10);
      const closet = bedDepth > 3200 ? Math.max(1200, bedDepth - maxBathDepth) : 0;
      const bath = add('bath_'+i, 'En-suite '+(i+1), RoomType.Bathroom,
        {x:cursor,y,w:extraWidth,h:bedDepth-closet}, 'SERVICE', bedroom.id);
      link(bedroom, bath, 750);
      if (closet) {
        const storage = add('wardrobe_'+i, 'Dressing Closet '+(i+1), RoomType.Storage,
          {x:cursor, y:y+bedDepth-closet,w:extraWidth,h:closet}, 'PRIVATE');
        link(bedroom, storage, 800, 'open_passage');
      }
      cursor += extraWidth;
    }
  }

  // Clear landing between the stair, wet duct and lobby. Repeat this exact
  // partition on the parking, basement and roof sheets.
  const cx = x+w;
  const lobbyH = h - stairH - 2200;
  if (lobbyH < 1500 || (count > 1 && stairH - bedDepth < 1000)) return;
  const coreBox = { x:cx,y,w:coreWidth,h };
  const ductWidth = count === 1 ? 0 : 1000;
  const stair = { x:cx+ductWidth,y,w:3350,h:stairH };
  const shaft = {x:cx,y,w:ductWidth,h:stairH};
  const lobby = { x:cx,y:y+stairH,w:coreWidth,h:lobbyH };
  const lift = { x:cx,y:y+h-2200,w:twin ? 2450 : 2150,h:2200 };
  const riser = { x:cx+lift.w,y:lift.y,w:coreWidth-lift.w*(twin ? 2 : 1),h:2200 };
  const core = (id: string, name: string, box: Box2D) =>
    ({ id, name, rect: rect(box), assignedFlatId: null });
  const stairs = core('stair', 'Main Staircase', stair);
  const liftCar = core('lift', 'Passenger Lift', lift);
  const hall = core('lobby', 'Lift Lobby', lobby);
  link(hall, living, metric.DOOR_MAIN_ENTRANCE_WIDTH_MM, 'single', true);
  link(hall, stairs, 1200, 'open_passage');
  link(hall, liftCar, 1050, 'sliding');
  const stairBoxes = [stair], liftBoxes = [lift];
  const stairRooms = [stairs], liftRooms = [liftCar];
  if (twin) {
    const second = {...stair, x:stair.x+stair.w};
    const secondLift = {...lift, x:cx+coreWidth-lift.w};
    const secondStair = core('stair_2','Second Staircase',second);
    const secondCar = core('lift_2','Second Lift',secondLift);
    stairBoxes.push(second);
    liftBoxes.push(secondLift);
    stairRooms.push(secondStair);
    liftRooms.push(secondCar);
    link(hall, secondStair, 1200, 'open_passage');
    link(hall, secondCar, 1050, 'sliding');
  }
  if (!connected) return;

  const variant = [coreWidth,w,h,bedDepth,kitchenWidth,attached,studyWidth,diningWidth,extra,westBath].join('-');
  const penalty = Math.abs(livingArea / 1e6 - [0,18,25,30,36][count]!) +
    Math.abs(nominal - bedDepth) / 500 + Math.abs(kitchenWidth * dayDepth / 1e6 - (count+7)) +
    passage.rect.width * passage.rect.height / 2e6 +
    (utilityWidth && utilityWidth < 2950 ? 10 : 0) + (count === 2 && livingArea < 24e6 ? 4 : 0);
  return { envelope, variant, penalty,
    macro: { coreBox, flatBoxes:[flat], corridorBox:lobby, lobbyBox:lobby, lobbyBoxes:[],
      stairBoxes, liftBoxes, shaftBoxes:ductWidth ? [shaft,riser] : [riser],
      shaftRoles:ductWidth ? ['SERVICE_SHAFT','SERVICE_SHAFT'] : ['SERVICE_SHAFT'], corridorIsEastForFlat:[true] },
    structure: { source:'DETERMINISTIC_SCHEMATIC',
      boundary:[{x,y},{x:x+envelope.w,y},{x:x+envelope.w,y:y+h},{x,y:y+h}],
      flats:[{id:'flat_01', label:'Flat 01', unitType:unit.bhkType, rect:rect(flat), rooms}],
      commonRooms:[], ungroupedRooms:[], stairs:stairRooms, lifts:liftRooms, lobbies:[hall], corridors:[],
      shafts:[...(ductWidth ? [core('wet_duct','Bathroom Ventilation Shaft',shaft)] : []),core('riser','Service Riser',riser)], openings },
  };
}

export function singleApartmentOptions(config: MultiSheetApartmentConfig, available: Box2D, target: number,
  twin = false, openDining = false) {
  const options: ExactPlate[] = [];
  const count = Number(config.units![0]!.bhkType[0]);
  const coreWidth = (twin ? 2 : 1) * 3350 + (count === 1 ? 0 : 1000);
  const extras = [0];
  const baths = [undefined];
  for (const box of exactBays(target, available, coreWidth)) {
    for (const bed of [3150,3200,3350,3500,3650,3800,3950,4200,4500]) {
      for (const kitchen of [2200,2400,2550,2700,2900,3100,3350,3600,3900,4200]) {
        for (const extra of extras) {
          for (const bathW of baths) {
            const plate = arrange(config, box, bed, kitchen, coreWidth, twin, openDining, extra, bathW);
            if (plate && !config.rejectedTopologyHashes?.includes(plate.variant)) options.push(plate);
          }
        }
      }
    }
  }
  return options.sort((a,b) => a.penalty - b.penalty || a.variant.localeCompare(b.variant));
}

/** The inverse calculation only proposes a plate. Physical wall unions and
 * room ownership, measured from the constructed floor, are authoritative. */
export function matchesBay(floor: Floor, target: number) {
  const measured = measureFlatAreaComponents(floor);
  const flat = measured.components.get('flat_01');
  return measured.orthogonal && !measured.issues.length && flat &&
    flat.usable.add(flat.partitions).compare(AreaFraction.of(target).mul(SQUARE_FOOT)) === 0;
}
