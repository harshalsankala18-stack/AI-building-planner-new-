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
  const balconyWidth = 1450,
    livingWidth = width - balconyWidth;
  const diningDepth = separateDining
    ? Math.max(
        1900,
        Math.min(
          2400,
          depth - 6900 - Math.max(16000000 / livingWidth, livingWidth / 2.15),
        ),
      )
    : 0;
  const livingDepth =
    Math.round(
      Math.max(
        16000000 / livingWidth,
        livingWidth / 2.15,
        Math.min(
          (livingTarget * 1e6) / livingWidth,
          depth - 7100 - diningDepth,
        ),
      ) / 10,
    ) * 10;
  const a = livingDepth + diningDepth;
  const service = 2380,
    utilityDepth = 1480,
    end = a + service + utilityDepth,
    split = Math.round(width / 2);
  const left = Math.max(split - 175, balconyWidth + 2020),
    right = left + 950,
    wideLeft = Math.min(left, split - 1055),
    wideRight = Math.max(left + 950, split + 1055);
  // Narrow bays give up duct width first so the common bath keeps a
  // 1300 mm clear width against its 2380 mm depth (<= 1.85:1).
  const duct = Math.max(450, Math.min(650, width - right - 1300));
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
    width - wideRight - duct,
  );
  add(
    "ensuite_duct",
    RoomType.ServiceShaft,
    "Ventilation Shaft",
    a + service,
    width - duct,
    utilityDepth,
    duct,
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
  door(social, bath, 750);
  door(social, pass, 950, "open_passage");
  door(pass, hall, 950, "open_passage");
  door(hall, master, 850);
  door(hall, bed, 850);
  door(bed, ensuite, 750);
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
  const service = 2350,
    utilityDepth = Math.max(1500, Math.ceil((width - service * 1.84) / 50) * 50),
    masterStart = length - Math.min(4200, Math.max(2950, length * 0.225));
  const front = Math.max(2900, Math.min(3650, width * 0.44));
  // Bedroom 02 keeps at least 9.6 m² (NBC habitable minimum 9.5 m²).
  const bedroomWidth = Math.min(4100, Math.max(2870, length * 0.22, Math.ceil(9.6e6 / front / 10) * 10));
  const bedStart = masterStart - bedroomWidth;
  const diningSpan = separate
    ? Math.min(3000, Math.max(2050, length * 0.17))
    : 0;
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
    length - masterStart - 650,
    ensuiteDepth,
  );
  add(
    "bath_duct",
    RoomType.ServiceShaft,
    "Bathroom Shaft",
    length - 650,
    width - ensuiteDepth,
    650,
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
