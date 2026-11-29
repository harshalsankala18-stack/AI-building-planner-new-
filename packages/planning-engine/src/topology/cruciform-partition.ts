import type { ApartmentPlanFlat, ApartmentPlanOpening, ApartmentPlanRoom } from '../interpretation/apartment-plan';
import { createConnectingDoor } from '../interpretation/space-filling-snapper';
import { dissectionDefect, type Box2D } from './rect-frame';
import type { TopologyContext, TopologyPartition } from './topology-families';

const GAP_MM = 1650;
const CORE_WIDTH_MM = 7780;
const CORE_DEPTH_MM = 9150;
export const CRUCIFORM_VARIANT = 'massing:cruciform-inter-flat-ots';

/** Preserve a requested enclosed courtyard unless the brief explicitly asks for an inter-flat gap. */
export function allowsCruciformArms(brief = ''): boolean {
  return /\binter[ -]flat\b[^.\n]*\bgaps?\b/i.test(brief)
    || !/\b(?:central|centre|center|internal)\s+(?:ots|courtyard|atrium|open[ -]to[ -]sky)\b/i.test(brief);
}

const rect = ({ x, y, w, h }: Box2D) => ({ x, y, width: w, height: h });
const box = (x: number, y: number, w: number, h: number): Box2D => ({ x, y, w, h });

/** Fit the fixed dwelling bands and four arms inside the permitted envelope. */
export function sizeCruciformPlate(envelope: Box2D): Box2D | undefined {
  const width = Math.min(envelope.w, 30_480);
  const depth = Math.min(envelope.h, 24_940);
  if (width < 29_950 || depth < 24_500) return undefined;
  return box(envelope.x + Math.floor((envelope.w - width) / 2),
    envelope.y + Math.floor((envelope.h - depth) / 2), width, depth);
}

export interface CruciformDwelling {
  readonly flat: ApartmentPlanFlat;
  readonly openings: readonly ApartmentPlanOpening[];
}

export function buildCruciformPartition(ctx: TopologyContext): TopologyPartition | undefined {
  const { envelope, program } = ctx;
  if (ctx.flatsPerFloor !== 4 || program.mandatory.unitTypes.length !== 4
    || program.mandatory.unitTypes.some(type => type !== '2BHK' && type !== '3BHK')
    || program.mandatory.ventilationStrategy === 'PERIMETER_ONLY'
    || program.mandatory.stairCount > 2) return undefined;
  if (envelope.w < 29_950 || envelope.w > 30_750 || envelope.h < 24_500 || envelope.h > 25_100) return undefined;

  const west = Math.floor((envelope.w - GAP_MM) / 2);
  const north = Math.floor((envelope.h - GAP_MM) / 2);
  const east = envelope.w - GAP_MM - west;
  const south = envelope.h - GAP_MM - north;
  const x = envelope.x;
  const y = envelope.y;
  const highX = x + west + GAP_MM;
  const highY = y + north + GAP_MM;
  const coreX = x + west - (CORE_WIDTH_MM - GAP_MM) / 2;
  const coreY = y + north - (CORE_DEPTH_MM - GAP_MM) / 2;
  const core = box(coreX, coreY, CORE_WIDTH_MM, CORE_DEPTH_MM);
  const sideCorridor = 1500;
  const crossCorridor = 1850;
  const sideRun = (CORE_DEPTH_MM - crossCorridor) / 2;
  const coreMiddleX = coreX + sideCorridor;
  const innerWidth = CORE_WIDTH_MM - 2 * sideCorridor;
  const midY = coreY + sideRun;
  const bottomY = midY + crossCorridor;
  const rightCorridorX = coreX + CORE_WIDTH_MM - sideCorridor;
  const corridorBoxes = [
    box(coreX, coreY, sideCorridor, sideRun),
    box(rightCorridorX, coreY, sideCorridor, sideRun),
    box(coreX, midY, CORE_WIDTH_MM, crossCorridor),
    box(coreX, bottomY, sideCorridor, sideRun),
    box(rightCorridorX, bottomY, sideCorridor, sideRun),
  ];
  const carWidth = 2000;
  const carDepth = 2200;
  const stairWidth = innerWidth - carWidth;
  const northStair = box(coreMiddleX, coreY, stairWidth, sideRun);
  const southStair = box(coreMiddleX + carWidth, bottomY, stairWidth, sideRun);
  const northLift = box(coreMiddleX + stairWidth, midY - carDepth, carWidth, carDepth);
  const southLift = box(coreMiddleX, bottomY, carWidth, carDepth);
  const shaftBoxes: Box2D[] = [
    box(x + west, y, GAP_MM, coreY - y),
    box(x + west, coreY + CORE_DEPTH_MM, GAP_MM, y + envelope.h - coreY - CORE_DEPTH_MM),
    box(x, y + north, coreX - x, GAP_MM),
    box(coreX + CORE_WIDTH_MM, y + north, x + envelope.w - coreX - CORE_WIDTH_MM, GAP_MM),
    box(northLift.x, coreY, carWidth, sideRun - carDepth),
    box(southLift.x, bottomY + carDepth, carWidth, sideRun - carDepth),
  ];
  const shaftRoles: Array<'OPEN_TO_SKY_VOID' | 'SERVICE_SHAFT'> = [
    'OPEN_TO_SKY_VOID', 'OPEN_TO_SKY_VOID', 'OPEN_TO_SKY_VOID', 'OPEN_TO_SKY_VOID',
    'SERVICE_SHAFT', 'SERVICE_SHAFT',
  ];
  const shaftTags = ['north', 'south', 'west', 'east'].map(direction => ['shaft:ots', 'ots-arm:' + direction, 'ots-width-mm:1650']);
  shaftTags.push([], []);
  const liftBoxes = [northLift, southLift];
  if (program.mandatory.singleLift) {
    shaftBoxes.push(liftBoxes.pop()!);
    shaftRoles.push('SERVICE_SHAFT');
    shaftTags.push([]);
  }

  const flatBoxes = [
    box(x, y, west, north),
    box(highX, y, east, north),
    box(x, highY, west, south),
    box(highX, highY, east, south),
  ];
  const flatRegions: Box2D[][] = [];
  const cruciformDwellings = flatBoxes.map((quadrant, index): CruciformDwelling => {
    const left = index % 2 === 0;
    const top = index < 2;
    const w = quadrant.w;
    const h = quadrant.h;
    const innerX = w - (CORE_WIDTH_MM - GAP_MM) / 2;
    const innerY = h - (CORE_DEPTH_MM - GAP_MM) / 2;
    const project = (point: { x: number; y: number }) => ({
      x: quadrant.x + (left ? point.x : w - point.x),
      y: quadrant.y + (top ? point.y : h - point.y),
    });
    const transform = (b: Box2D) => {
      const corner = project({ x: left ? b.x : b.x + b.w, y: top ? b.y : b.y + b.h });
      return box(corner.x, corner.y, b.w, b.h);
    };

    const flatId = 'flat_0' + (index + 1);
    const label = 'Flat 0' + (index + 1);
    const type = program.mandatory.unitTypes[index]!;
    const rooms: ApartmentPlanRoom[] = [];
    const openings: ApartmentPlanOpening[] = [];
    const localDucts: Box2D[] = [];

    function add(id: string, name: string, role: string, footprint: Box2D, owner?: ApartmentPlanRoom) {
      const room: ApartmentPlanRoom = {
        id: flatId + '__' + id,
        name: label + ' ' + name,
        type: role,
        rect: rect(transform(footprint)),
        ...(owner ? { bathroomOwnerRoomId: owner.id } : {}),
      };
      rooms.push(room);
      return room;
    }

    function addDuct(footprint: Box2D) {
      localDucts.push(footprint);
      shaftBoxes.push(transform(footprint));
      shaftRoles.push('SERVICE_SHAFT');
      shaftTags.push(['shaft:duct', 'plumbing:duct']);
    }

    function connect(a: Pick<ApartmentPlanRoom, 'id' | 'rect'>, b: ApartmentPlanRoom, width = 900, doorType = 'single', entrance = false) {
      const opening = createConnectingDoor('door_' + a.id + '__' + b.id, a, b, width,
        { doorType, isFlatEntrance: entrance });
      if (!opening) throw new Error('Cruciform room layout cannot host door between ' + a.id + ' and ' + b.id);
      openings.push(opening);
    }

    // Entry-First Reference Zoning (zero junk halls):
    // Core -> Living Room -> Verandah + Dining -> Kitchen (+Washyard/Store)
    // Living Room -> Compact Private Corridor (1.3m max) -> 2/3 Bedrooms + Toilets backed onto DUCTs
    const northBedH = 4350;
    const corridorH = 1300;
    const corrBotY = northBedH + corridorH; // 5650
    const xKitchen = 3050;
    const xMaster = 4350;
    const xBathColEnd = 6650;
    const xLiving = 7750; // Living Room = 3600 x 5995 (<= 22 sq m, aspect 1.67:1)
    const diningTopY = 7645;
    const kitchenBotY = 8950;
    const eastBedBotY = 5400; // Overlaps corridor [4350..5400] = 1050mm for 800/900mm door
    const eastToiletBotY = 6600;

    // 1. North Private Sleeping Band + Wet Duct
    const masterBed = add('master_bed', 'Master Bedroom', 'bedroom', box(0, 0, xMaster, northBedH));
    const masterBath = add('master_bath', 'Toilet-3', 'bathroom', box(xMaster, 0, xBathColEnd - xMaster, 1750), masterBed);
    addDuct(box(xMaster, 1750, xBathColEnd - xMaster, 800));
    const toilet2 = add('toilet_2', 'Toilet-2', 'bathroom', box(xMaster, 2550, xBathColEnd - xMaster, northBedH - 2550));
    const bed2 = add('bed_02', 'Bedroom 02', 'bedroom', box(xBathColEnd, 0, innerX - xBathColEnd, northBedH));

    // 2. East Wing: Bedroom 03 (for 3BHK) or Family Study Lounge (for 2BHK) + Ensuite Bath + Duct + Verandah
    const wingRole = type === '3BHK' ? 'bedroom' : 'study';
    const wingId = type === '3BHK' ? 'bed_03' : 'study';
    const wingName = type === '3BHK' ? 'Bedroom 03' : 'Home Office Study';
    const bed3OrStudy = add(wingId, wingName, wingRole, box(innerX, 0, w - innerX, eastBedBotY));
    addDuct(box(innerX, eastBedBotY, 1100, eastToiletBotY - eastBedBotY));
    const toilet1 = add(
      'toilet_1',
      'Toilet-1',
      type === '3BHK' ? 'bathroom' : 'common_toilet',
      box(innerX + 1100, eastBedBotY, w - (innerX + 1100), eastToiletBotY - eastBedBotY),
      type === '3BHK' ? bed3OrStudy : undefined,
    );
    const verandah = add('balcony', 'Verandah', 'balcony', box(innerX, eastToiletBotY, w - innerX, innerY - eastToiletBotY));

    // 3. Compact Private Corridor (1.30m wide) + West Bath / Kitchen Duct
    const privateBath = add('master_ensuite', 'Attached Bath', 'bathroom', box(0, northBedH, 2150, corridorH));
    addDuct(box(2150, northBedH, xKitchen - 2150, corridorH));
    const corridor = add('internal_passage', 'Private Corridor', 'corridor', box(xKitchen, northBedH, innerX - xKitchen, corridorH));

    // 4. Service + Dining + Living Zone (South & West Perimeter)
    const kitchen = add('kitchen', 'Kitchen', 'kitchen', box(0, corrBotY, xKitchen, kitchenBotY - corrBotY));
    const washyard = add('utility', 'Washyard', 'utility', box(0, kitchenBotY, 1550, h - kitchenBotY));
    const store = add('store', 'Store', 'storage', box(1550, kitchenBotY, xKitchen - 1550, h - kitchenBotY));

    const guestToilet = add('guest_toilet', 'Guest Toilet', 'common_toilet', box(xKitchen, corrBotY, 1900, diningTopY - corrBotY));
    addDuct(box(xKitchen + 1900, corrBotY, 1000, diningTopY - corrBotY));
    const familyBath = add('common_bath', 'Family Bathroom', 'common_toilet', box(xKitchen + 2900, corrBotY, xLiving - (xKitchen + 2900), diningTopY - corrBotY));

    const dining = add('dining', 'Dining Room', 'dining', box(xKitchen, diningTopY, xLiving - xKitchen, h - diningTopY));
    const living = add('living', 'Living Room', 'living', box(xLiving, corrBotY, innerX - xLiving, h - corrBotY));

    // 5. Door Connectivity (Main Entry opens directly from Common Core into Living Room!)
    const corridorIndex = index + (index >= 2 ? 1 : 0);
    connect({ id: 'corridor_' + (corridorIndex + 1), rect: rect(corridorBoxes[corridorIndex]!) }, living, 1050, 'single', true);
    connect(living, verandah, 1150, 'sliding');
    connect(living, dining, 1400, 'open_passage');
    connect(dining, kitchen, 1000, 'open_passage');
    connect(kitchen, washyard, 850, 'sliding');
    connect(kitchen, store, 800, 'single');
    connect(living, corridor, 1200, 'open_passage');

    connect(corridor, guestToilet, 750);
    connect(corridor, familyBath, 750);
    connect(corridor, masterBed, 900);
    connect(masterBed, privateBath, 750);
    connect(masterBed, masterBath, 750);
    connect(corridor, toilet2, 750);
    connect(corridor, bed2, 900);
    connect(corridor, bed3OrStudy, 800);
    connect(bed3OrStudy, toilet1, 750);

    const regions = [box(0, 0, innerX, h), box(innerX, 0, w - innerX, innerY)].map(transform);
    const boundary = [
      { x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: innerY },
      { x: innerX, y: innerY }, { x: innerX, y: h }, { x: 0, y: h },
    ].map(project);
    if (left !== top) boundary.reverse();
    flatRegions.push(regions);
    const roomBoxes = [
      ...rooms.map(r => box(r.rect.x, r.rect.y, r.rect.width, r.rect.height)),
      ...localDucts.map(transform),
    ];
    const exact = dissectionDefect(quadrant, [...roomBoxes,
      transform(box(innerX, innerY, w - innerX, h - innerY))]).exact;
    if (!exact) throw new Error('Cruciform rooms do not exactly tile the notched quadrant.');
    return { flat: { id: flatId, label, unitType: type, rect: rect(quadrant), boundary, rooms }, openings };
  });

  return {
    familyId: 'CENTRAL_CORE_SPINE', variantId: CRUCIFORM_VARIANT, massingShape: 'CRUCIFORM_PLUS',
    envelope, builtOutline: envelope, flatBoxes, flatRegions, cruciformDwellings,
    accessEdgeForFlat: ['EAST', 'WEST', 'EAST', 'WEST'],
    corridorBoxes, lobbyBoxes: [], liftBoxes, stairBoxes: [northStair, southStair],
    shaftBoxes, shaftRoles, shaftTags, coreBoxes: [core],
  };
}
