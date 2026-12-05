import { RoomType } from "@ai-floor-planner/core";
import type {
  ApartmentPlanOpening,
  ApartmentPlanRoom,
} from "../interpretation/apartment-plan";
import { createConnectingDoor } from "../interpretation/space-filling-snapper";

/** Two mirrored two-bedroom apartments share the longitudinal party wall.
 * Local east enters the living hall. The west wall lights both bedrooms.
 * A short T-shaped passage lets each bedroom enter independently. */
export function pairedWingBay(
  id: string,
  label: string,
  depth: number,
  width: number,
  livingTarget: number,
  separateDining = false,
  sharedVentCourt = false,
) {
  const rooms: ApartmentPlanRoom[] = [],
    flatOpenings: ApartmentPlanOpening[] = [];
  const add = (
    key: string,
    type: RoomType,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): ApartmentPlanRoom => {
    const r = {
      id: id + "__" + key,
      type,
      name: label + " " + name,
      rect: { x: depth - x - w, y, width: w, height: h },
    };
    rooms.push(r);
    return r;
  };
  const door = (
    a: ApartmentPlanRoom,
    b: ApartmentPlanRoom,
    w: number,
    kind = "single",
  ) => {
    const op = createConnectingDoor(a.id + "--" + b.id, a, b, w, {
      doorType: kind,
    });
    if (op) flatOpenings.push(op);
  };
  const balconyWidth = 1500,
    livingWidth = width - balconyWidth;
  const diningDepth = separateDining
    ? Math.max(
        1900,
        Math.min(
          2400,
          depth - 6900 - Math.max(16000000 / livingWidth, livingWidth / 1.83),
        ),
      )
    : 0;
  const livingDepth =
    Math.round(
      Math.max(
        16000000 / livingWidth,
        livingWidth / 1.83,
        Math.min(
          (livingTarget * 1e6) / livingWidth,
          depth - 7100 - diningDepth,
          livingWidth * 1.83,
        ),
      ) / 10,
    ) * 10;
  const a = livingDepth + diningDepth;
  const split = Math.round(width / 2);
  const left = Math.max(split - 175, balconyWidth + 2150),
    right = left + 950,
    wideLeft = Math.min(left, split - 1105),
    wideRight = Math.max(right, split + 1105);
  const service = Math.max(2380, Math.ceil(left / 1.84 / 10) * 10);
  const bathMaxWidth = Math.min(3150, Math.floor(8.8e6 / service));
  const duct = Math.max(sharedVentCourt && width - right >= 2200 ? 900 : 450, Math.min(650, width - right - 1300), width - right - bathMaxWidth);
  const utilityDepth = 1440;
  // Back the attached bathroom onto its own service stack. Keeping this
  // recess separate from the common bath avoids widening the bedroom landing.
  const ensuiteDuct = Math.max(duct, width - wideRight - utilityDepth * 1.84);
  const end = a + service + utilityDepth;
  const living = add(
    "living",
    RoomType.Living,
    separateDining ? "Living Room" : "Living & Dining Hall",
    0,
    balconyWidth,
    livingDepth,
    livingWidth,
  );
  const social = separateDining
    ? add(
        "dining",
        RoomType.Dining,
        "Dining & Family Hall",
        livingDepth,
        balconyWidth,
        diningDepth,
        livingWidth,
      )
    : living;
  if (separateDining) door(living, social, 2000, "open_passage");
  const balcony = add(
    "balcony",
    RoomType.Balcony,
    "Sit-out Balcony",
    0,
    0,
    a,
    balconyWidth,
  );
  const kitchen = add(
    "kitchen",
    RoomType.Kitchen,
    "Open Kitchen",
    a,
    0,
    service,
    left,
  );
  const util = add(
    "utility",
    RoomType.Utility,
    "Utility Balcony",
    a + service,
    0,
    utilityDepth,
    wideLeft,
  );
  const pass = add(
    "internal_passage",
    RoomType.Corridor,
    "Passage",
    a,
    left,
    service,
    right - left,
  );
  const hall = add(
    "landing",
    RoomType.Corridor,
    "Bedroom Landing",
    a + service,
    wideLeft,
    utilityDepth,
    wideRight - wideLeft,
  );
  const bath = add(
    "common_bath",
    RoomType.Bathroom,
    "Common Bathroom",
    a,
    right,
    service,
    width - right - duct,
  );
  add(
    "bath_duct",
    RoomType.ServiceShaft,
    "Ventilation Shaft",
    a,
    width - duct,
    service,
    duct,
  );
  const ensuite = add(
    "master_bath",
    RoomType.Bathroom,
    "Attached Bathroom",
    a + service,
    wideRight,
    utilityDepth,
    width - wideRight - ensuiteDuct,
  );
  add(
    "ensuite_duct",
    RoomType.ServiceShaft,
    "Ventilation Shaft",
    a + service,
    width - ensuiteDuct,
    utilityDepth,
    ensuiteDuct,
  );
  const remaining = depth - end;
  const bedroomDepth =
    remaining > split * 2.25 ? Math.round((split * 1.75) / 10) * 10 : remaining;
  const master = add(
    "master_bed",
    RoomType.Bedroom,
    "Master Bedroom",
    end,
    0,
    bedroomDepth,
    split,
  );
  const bed = add(
    "bed_2",
    RoomType.Bedroom,
    "Bedroom 02",
    end,
    split,
    bedroomDepth,
    width - split,
  );
  if (bedroomDepth < remaining) {
    const deck = add(
      "bedroom_balcony",
      RoomType.Balcony,
      "Bedroom Terrace",
      end + bedroomDepth,
      0,
      remaining - bedroomDepth,
      width,
    );
    door(master, deck, 1500, "sliding");
    door(bed, deck, 1500, "sliding");
  }
  door(living, balcony, 1500, "sliding");
  door(social, kitchen, 1800, "open_passage");
  door(kitchen, util, 900, "sliding");
  door(pass, bath, 750);
  door(social, pass, 950, "open_passage");
  door(pass, hall, 950, "open_passage");
  door(hall, master, 850);
  door(hall, bed, 850);
  if (width - wideRight - duct >= 1050) door(bed, ensuite, 750);
  else door(hall, ensuite, 750);
  return { rooms, flatOpenings };
}

/** Compact three-bedroom edge bay. Both secondary bedrooms face the street.
 * The shared living hall takes its daylight and main entry from the open atrium gallery. */
export function threeBedroomEdgeBay(
  id: string,
  label: string,
  length: number,
  width: number,
) {
  const rooms: ApartmentPlanRoom[] = [],
    flatOpenings: ApartmentPlanOpening[] = [];
  const add = (
    key: string,
    type: RoomType,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    const r = {
      id: id + "__" + key,
      type,
      name: label + " " + name,
      rect: { x, y, width: w, height: h },
    };
    rooms.push(r);
    return r;
  };
  // A wide bay deepens the kitchen so it stays within 1.84:1.
  const service = Math.max(2900, Math.ceil((width - 1450) / 1.84 / 10) * 10),
    diningSpan = 3000,
    bedStart = service + diningSpan;
  const masterStart = length - 3000,
    bedWidth = (masterStart - bedStart) / 2,
    front = 3100;
  const utilityDepth = 1450;
  const utility = add(
    "utility",
    RoomType.Utility,
    "Utility Balcony",
    0,
    0,
    service,
    utilityDepth,
  );
  const kitchen = add(
    "kitchen",
    RoomType.Kitchen,
    "Open Kitchen",
    0,
    utilityDepth,
    service,
    width - utilityDepth,
  );
  const bath = add(
    "common_bath",
    RoomType.Bathroom,
    "Common Bathroom",
    service,
    0,
    1550,
    2300,
  );
  const balcony = add(
    "balcony",
    RoomType.Balcony,
    "Sit-out Balcony",
    service + 1550,
    0,
    diningSpan - 1550,
    2300,
  );
  const dining = add(
    "dining",
    RoomType.Dining,
    "Dining & Family Hall",
    service,
    2300,
    diningSpan,
    width - 2300,
  );
  const bed2 = add(
    "bed_2",
    RoomType.Bedroom,
    "Bedroom 02",
    bedStart,
    0,
    bedWidth,
    front,
  );
  const bed3 = add(
    "bed_3",
    RoomType.Bedroom,
    "Bedroom 03",
    bedStart + bedWidth,
    0,
    bedWidth,
    front,
  );
  const living = add(
    "living",
    RoomType.Living,
    "Living Room",
    bedStart,
    front,
    masterStart - bedStart,
    width - front,
  );
  const master = add(
    "master_bed",
    RoomType.Bedroom,
    "Master Bedroom",
    masterStart,
    0,
    3000,
    width - 2150,
  );
  const ensuite = add(
    "master_bath",
    RoomType.Bathroom,
    "Attached Bathroom",
    masterStart,
    width - 2150,
    2350,
    2150,
  );
  add(
    "bath_duct",
    RoomType.ServiceShaft,
    "Ventilation Shaft",
    length - 650,
    width - 2150,
    650,
    2150,
  );
  const connect = (
    a: ApartmentPlanRoom,
    b: ApartmentPlanRoom,
    w: number,
    doorType: string,
  ) => {
    const d = createConnectingDoor(a.id + "--" + b.id, a, b, w, { doorType });
    if (d) flatOpenings.push(d);
  };
  connect(kitchen, utility, 950, "sliding");
  connect(kitchen, dining, 2000, "open_passage");
  connect(dining, living, 2200, "open_passage");
  // A pocket door keeps the common bath from swinging into the dining hall.
  connect(dining, bath, 750, "sliding");
  connect(dining, balcony, 1150, "sliding");
  for (const bed of [master, bed2, bed3]) connect(living, bed, 900, "single");
  connect(master, ensuite, 800, "single");
  return { rooms, flatOpenings };
}

/** A shallow edge wing uses the living hall for distribution. Both bedrooms
 * open independently onto it and the household never crosses a private room. */
export function twoBedroomEdgeBay(
  id: string,
  label: string,
  length: number,
  width: number,
  separate: boolean,
) {
  const rooms: ApartmentPlanRoom[] = [],
    flatOpenings: ApartmentPlanOpening[] = [];
  const add = (
    key: string,
    type: RoomType,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    const r = {
      id: id + "__" + key,
      type,
      name: label + " " + name,
      rect: { x, y, width: w, height: h },
    };
    rooms.push(r);
    return r;
  };
  // The utility balcony takes any bay width beyond a 1.84:1 kitchen.
  const front = Math.max(2900, Math.min(3650, width * 0.44));
  const masterDepth = Math.min(4700, Math.max(2950, length * 0.26));
  const masterStart = length - masterDepth;
  const diningSpan = separate ? Math.min(3000, Math.max(2050, length * 0.17)) : 0;
  // Give the kitchen the surplus frontage on a long edge. This keeps the
  // living hall rectangular and avoids a narrow extension alongside the deck.
  const service = Math.min(4500, Math.max(2350, Math.ceil((masterStart - diningSpan - (width - front) * 1.82) / 10) * 10));
  const utilityDepth = Math.max(1500, Math.ceil((width - service * 1.84) / 50) * 50);
  // Bedroom 02 keeps at least 9.6 m² (NBC habitable minimum 9.5 m²).
  const bedroomWidth = Math.min(4100, Math.max(2870, length * 0.22, Math.ceil(9.6e6 / front / 10) * 10));
  const bedStart = masterStart - bedroomWidth;
  const bedroom = add(
    "bed_2",
    RoomType.Bedroom,
    "Bedroom 02",
    bedStart,
    0,
    bedroomWidth,
    front,
  );
  const bathW = Math.max(1500, Math.ceil(front / 1.85 / 10) * 10);
  const bath = add(
    "common_bath",
    RoomType.Bathroom,
    "Common Bathroom",
    service,
    0,
    bathW,
    front,
  );
  const deck = add(
    "balcony",
    RoomType.Balcony,
    "Sit-out Balcony",
    service + bathW,
    0,
    bedStart - service - bathW,
    front,
  );
  const utility = add(
    "utility",
    RoomType.Utility,
    "Utility Balcony",
    0,
    0,
    service,
    utilityDepth,
  );
  const kitchen = add(
    "kitchen",
    RoomType.Kitchen,
    "Open Kitchen",
    0,
    utilityDepth,
    service,
    width - utilityDepth,
  );
  const living = add(
    "living",
    RoomType.Living,
    separate ? "Living Room" : "Living & Dining Hall",
    service + diningSpan,
    front,
    masterStart - service - diningSpan,
    width - front,
  );
  const dining = separate
    ? add(
        "dining",
        RoomType.Dining,
        "Dining & Family Hall",
        service,
        front,
        diningSpan,
        width - front,
      )
    : living;
  const ensuiteDepth = 2000;
  const shaftWidth = Math.max(650, length - masterStart - 3150);
  const master = add(
    "master_bed",
    RoomType.Bedroom,
    "Master Bedroom",
    masterStart,
    0,
    length - masterStart,
    width - ensuiteDepth,
  );
  const ensuite = add(
    "master_bath",
    RoomType.Bathroom,
    "Attached Bathroom",
    masterStart,
    width - ensuiteDepth,
    length - masterStart - shaftWidth,
    ensuiteDepth,
  );
  add(
    "bath_duct",
    RoomType.ServiceShaft,
    "Bathroom Shaft",
    length - shaftWidth,
    width - ensuiteDepth,
    shaftWidth,
    ensuiteDepth,
  );
  const connect = (
    a: ApartmentPlanRoom,
    b: ApartmentPlanRoom,
    w: number,
    doorType: string,
  ) => {
    const d = createConnectingDoor(a.id + "--" + b.id, a, b, w, { doorType });
    if (d) flatOpenings.push(d);
    return !!d;
  };
  if (separate) connect(living, dining, 2000, "open_passage");
  connect(dining, kitchen, 2000, "open_passage");
  connect(kitchen, utility, 900, "sliding");
  connect(dining, bath, 750, separate ? "sliding" : "single");
  if (!connect(living, deck, 1200, "sliding"))
    connect(dining, deck, 1150, "sliding");
  connect(living, master, 850, "single");
  connect(living, bedroom, 850, "single");
  connect(master, ensuite, 750, "single");
  return { rooms, flatOpenings };
}

/** Paired three-bedroom apartment bay for radial wing floors (depth >= 11.1 m, width >= 6.0 m).
 * Guarantees >= 2860 mm bedroom clear spans, zero unassigned area, and full exterior daylight. */
export function pairedThreeBedroomWingBay(
  id: string,
  label: string,
  depth: number,
  width: number,
) {
  const rooms: ApartmentPlanRoom[] = [],
    flatOpenings: ApartmentPlanOpening[] = [];
  const add = (
    key: string,
    type: RoomType,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): ApartmentPlanRoom => {
    const r = {
      id: id + "__" + key,
      type,
      name: label + " " + name,
      rect: { x: depth - x - w, y, width: w, height: h },
    };
    rooms.push(r);
    return r;
  };
  const connect = (
    a: ApartmentPlanRoom,
    b: ApartmentPlanRoom,
    w: number,
    doorType = "single",
  ) => {
    const d = createConnectingDoor(a.id + "--" + b.id, a, b, w, { doorType });
    if (d) flatOpenings.push(d);
    return !!d;
  };

  const crossD = 880;
  const extra = Math.max(0, depth - 10000);
  const backD = Math.min(3500, 2860 + Math.round((extra * 0.28) / 10) * 10);
  const bed3D = Math.min(3400, 2860 + Math.round((extra * 0.22) / 10) * 10);
  const frontHalf = depth - crossD - backD - bed3D;

  const duct = 550;
  const split = Math.round(width / 2);
  const bed3W = Math.min(3050, Math.max(2860, Math.round((width * 0.42) / 10) * 10));
  const passEnd = Math.min(width - duct - 1350, Math.max(bed3W + 1000, split + 1200));
  const balcW = 1480; // >= 1200mm clear depth inside walls
  const kEnd = Math.min(passEnd - 1050, Math.max(balcW + 1650, bed3W + 100));
  const svcX = Math.min(2200, Math.max(1850, Math.round((frontHalf * 0.48) / 10) * 10));
  const kStartX = frontHalf - svcX;

  // Front social + kitchen zone (x = 0..frontHalf, Living stays >= 16m2 and <= 2.0:1)
  const balcony = add("balcony", RoomType.Balcony, "Sit-out Balcony", 0, 0, kStartX, balcW);
  const utility = add("utility", RoomType.Utility, "Utility Balcony", kStartX, 0, svcX, balcW);
  const dining = add("dining", RoomType.Dining, "Dining & Family Hall", 0, balcW, kStartX, kEnd - balcW);
  const kitchen = add("kitchen", RoomType.Kitchen, "Open Kitchen", kStartX, balcW, svcX, kEnd - balcW);
  const living = add("living", RoomType.Living, "Living Hall", 0, kEnd, frontHalf, width - kEnd);

  // Row 3 + Cross-landing (x = frontHalf..frontHalf + bed3D + crossD)
  const a = frontHalf;
  const commonBathD = Math.max(1500, Math.round((bed3D * 0.56) / 10) * 10);
  const bed3 = add("bed_3", RoomType.Bedroom, "Bedroom 03", a, 0, bed3D, bed3W);
  const bed3Pass = add("bed_3_passage", RoomType.Corridor, "Bedroom Passage", a, bed3W, bed3D, passEnd - bed3W);
  const bath = add("common_bath", RoomType.Bathroom, "Common Bathroom", a, passEnd, commonBathD, width - passEnd - duct);
  const ensuite = add("master_bath", RoomType.Bathroom, "Attached Bathroom", a + commonBathD, passEnd, bed3D + crossD - commonBathD, width - passEnd - duct);
  add("ensuite_duct", RoomType.ServiceShaft, "Ventilation Shaft", a, width - duct, bed3D + crossD, duct);

  const landing = add("landing", RoomType.Corridor, "Bedroom Landing", a + bed3D, 0, crossD, passEnd);

  // Row 4 (outer wing tip x = a + bed3D + crossD .. depth)
  const end = a + bed3D + crossD;
  const bed2 = add("bed_2", RoomType.Bedroom, "Bedroom 02", end, 0, depth - end, split);
  const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", end, split, depth - end, width - split);

  connect(dining, balcony, 1200, "sliding");
  connect(living, dining, 1800, "open_passage");
  connect(dining, kitchen, 1500, "open_passage");
  connect(kitchen, utility, 900, "sliding");
  connect(living, bed3Pass, 950, "open_passage");
  connect(bed3Pass, bath, 750);
  connect(bed3Pass, bed3, 850);
  connect(bed3Pass, landing, 950, "open_passage");
  connect(landing, bed2, 850);
  connect(landing, master, 850);
  connect(master, ensuite, 750);
  return { rooms, flatOpenings };
}

/** Single-unit wide three-bedroom wing bay (width >= 9.2 m, depth >= 10.5 m) for Y/radial wings.
 * Places 3 exterior-daylit bedrooms cleanly across the wing tip with zero unassigned area. */
export function singleThreeBedroomWingBay(
  id: string,
  label: string,
  depth: number,
  width: number,
  separateDining = false,
  bedroomsCount: 2 | 3 = 3,
) {
  const rooms: ApartmentPlanRoom[] = [],
    flatOpenings: ApartmentPlanOpening[] = [];
  const add = (
    key: string,
    type: RoomType,
    name: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ): ApartmentPlanRoom => {
    const r = {
      id: id + "__" + key,
      type,
      name: label + " " + name,
      rect: { x: depth - x - w, y, width: w, height: h },
    };
    rooms.push(r);
    return r;
  };
  const connect = (
    a: ApartmentPlanRoom,
    b: ApartmentPlanRoom,
    w: number,
    doorType = "single",
  ) => {
    const d = createConnectingDoor(a.id + "--" + b.id, a, b, w, { doorType });
    if (d) flatOpenings.push(d);
    return !!d;
  };

  const corD = depth < 9600 ? 850 : 1000;
  const backD = depth < 9000 ? 2880 : Math.min(3800, Math.max(2880, Math.round((depth * 0.31) / 10) * 10));
  const remFront = depth - corD - backD;
  const frontD = depth < 9000
    ? Math.max(2820, remFront - 1550)
    : Math.min(4000, Math.max(2850, Math.round((remFront * (bedroomsCount === 2 ? 0.6 : 0.54)) / 10) * 10));
  const svcD = remFront - frontD;

  const w1 = Math.round((width / (bedroomsCount === 2 ? 2 : 3)) / 10) * 10;
  const w2 = bedroomsCount === 2 ? width - w1 : Math.round(((width - w1) / 2) / 10) * 10;
  const w3 = bedroomsCount === 2 ? 0 : width - w1 - w2;

  const duct = 550;
  const ensuiteW = 1650;
  const landEnd = width - ensuiteW - duct;
  const balcW = 1500;
  const maxLivW = Math.min(width - balcW, Math.round((frontD * 1.83) / 10) * 10);
  const needsFoyerTail = width - (balcW + maxLivW) >= 1200;
  const livEnd = needsFoyerTail ? balcW + maxLivW : width;

  // Row 0: gallery entry edge (keep Living <= 1.9:1 and <= 44 m2 regardless of separateDining)
  const balcony = add("balcony", RoomType.Balcony, "Sit-out Balcony", 0, 0, frontD, balcW);
  // Keep dedicated dining on the kitchen frontage, never beyond the living
  // hall at the opposite end of the wing.
  const diningEnd = separateDining ? balcW + 2100 : balcW;
  const living = add("living", RoomType.Living, separateDining ? "Living Room" : "Living & Dining Hall", 0, diningEnd, frontD, livEnd - diningEnd);
  const dining = separateDining
    ? add("dining", RoomType.Dining, "Dining & Family Hall", 0, balcW, frontD, diningEnd - balcW)
    : living;
  const foyer = needsFoyerTail
    ? add(
        "foyer",
        RoomType.Corridor,
        "Reception Foyer",
        0,
        livEnd,
        frontD,
        width - livEnd,
      )
    : living;

  // Row 1: kitchen + utility + passage + Common Bath -> shared Duct <- Attached Bath
  const utilSplit = balcW + Math.min(3000, Math.max(2200, Math.round((width * 0.27) / 10) * 10));
  const bathStart = Math.min(landEnd - 1350, utilSplit + 1150);
  const utility = add("utility", RoomType.Utility, "Utility Balcony", frontD, 0, svcD, balcW);
  const kitchen = add("kitchen", RoomType.Kitchen, "Open Kitchen", frontD, balcW, svcD, utilSplit - balcW);
  const pass = add("internal_passage", RoomType.Corridor, "Passage", frontD, utilSplit, svcD, bathStart - utilSplit);
  const bath = add("common_bath", RoomType.Bathroom, "Common Bathroom", frontD, bathStart, svcD, landEnd - bathStart);

  // Row 2: cross-corridor + shared ventilation shaft (touching BOTH Common & Attached Bath!) + Attached Bath
  const landing = add("landing", RoomType.Corridor, "Bedroom Landing", frontD + svcD, 0, corD, landEnd);
  add("bath_duct", RoomType.ServiceShaft, "Ventilation Shaft", frontD, landEnd, svcD + corD, duct);
  const ensuite = add("master_bath", RoomType.Bathroom, "Attached Bathroom", frontD, landEnd + duct, svcD + corD, ensuiteW);

  // Row 3: 2 or 3 exterior bedrooms at outer wing tip
  const backStart = depth - backD;
  if (bedroomsCount === 2) {
    const bed2 = add("bed_2", RoomType.Bedroom, "Bedroom 02", backStart, 0, backD, w1);
    const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", backStart, w1, backD, w2);
    connect(landing, bed2, 850);
    connect(landing, master, 850);
    connect(master, ensuite, 750);
  } else {
    const bed3 = add("bed_3", RoomType.Bedroom, "Bedroom 03", backStart, 0, backD, w1);
    const bed2 = add("bed_2", RoomType.Bedroom, "Bedroom 02", backStart, w1, backD, w2);
    const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", backStart, w1 + w2, backD, w3);
    connect(landing, bed3, 850);
    connect(landing, bed2, 850);
    connect(landing, master, 850);
    connect(master, ensuite, 750);
  }

  connect(dining, balcony, 1500, "sliding");
  if (separateDining) connect(living, dining, 2000, "open_passage");
  if (needsFoyerTail) connect(living, foyer, 1800, "open_passage");
  connect(dining, kitchen, 1800, "open_passage");
  connect(kitchen, utility, 900, "sliding");
  connect(living, pass, 1050, "open_passage");
  connect(pass, bath, 750);
  connect(pass, landing, 1050, "open_passage");
  return { rooms, flatOpenings };
}
