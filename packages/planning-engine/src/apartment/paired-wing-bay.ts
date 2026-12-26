import { RoomType } from "@ai-floor-planner/core";
import type {
  ApartmentPlanOpening,
  ApartmentPlanRoom,
} from "../interpretation/apartment-plan";
import { createConnectingDoor } from "../interpretation/space-filling-snapper";

/** Shallow wing with a gallery on the east edge. The third bedroom and
 * kitchen face the curved terrace. The other bedrooms share a short landing
 * at the wing tip. Both bathrooms adjoin the same service shaft. */
export function shallowThreeBedroomBay(id: string, label: string, depth: number, width: number) {
  const rooms: ApartmentPlanRoom[] = [];
  const flatOpenings: ApartmentPlanOpening[] = [];
  function add(key: string, type: RoomType, name: string, x: number, y: number,
    w: number, h: number, owner?: ApartmentPlanRoom) {
    const room = { id: id + "__" + key, type, name: label + " " + name,
      rect: { x, y, width: w, height: h }, bathroomOwnerRoomId: owner?.id };
    rooms.push(room);
    return room;
  }
  function join(a: ApartmentPlanRoom, b: ApartmentPlanRoom, span: number, doorType = "single") {
    const door = createConnectingDoor(a.id + "--" + b.id, a, b, span, { doorType });
    if (!door) throw new Error("Missing shallow wing opening " + a.id + " to " + b.id);
    flatOpenings.push(door);
  }
  const tip = 3300, day = tip + 3500, front = 3050, split = front + 1100;
  const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", 0, split, tip, width - split);
  const second = add("bed_2", RoomType.Bedroom, "Bedroom 02", 0, 0, tip, split);
  const third = add("bed_3", RoomType.Bedroom, "Bedroom 03", tip, 0, day - tip, front);
  const landing = add("landing", RoomType.Corridor, "Bedroom Landing", tip, front, 1400, 2200);
  const pass = add("internal_passage", RoomType.Corridor, "Passage", tip + 1400, front, 2100, 1100);
  const attached = add("master_bath", RoomType.Bathroom, "Attached Bathroom",
    tip, split + 1100, 1400, width - split - 1100, master);
  add("bath_duct", RoomType.ServiceShaft, "Ventilation Shaft", tip + 1400, split, 700, width - split);
  const common = add("common_bath", RoomType.Bathroom, "Common Bathroom", day - 1400, split, 1400, Math.min(2250, width - split));
  if (width - split - 2250 >= 600) {
    const linen = add("linen_alcove", RoomType.Storage, "Linen & Wash Alcove", day - 1400, split + 2250, 1400, width - split - 2250);
    join(common, linen, 750);
  }
  const kitchen = add("kitchen", RoomType.Kitchen, "Open Kitchen", day, 0, 2500, front);
  const utility = add("utility", RoomType.Utility, "Utility Balcony", day + 2500, 0, 1440, front);
  const balcony = add("balcony", RoomType.Balcony, "Sit-out Balcony", day + 3940, 0, depth - day - 3940, front);
  const living = add("living", RoomType.Living, "Living & Dining Hall", day, front, depth - day, width - front);
  join(living, kitchen, 1800, "open_passage");
  join(kitchen, utility, 900, "sliding");
  join(living, balcony, 1400, "sliding");
  join(living, pass, 900, "open_passage");
  join(pass, landing, 900, "open_passage");
  join(pass, common, 750);
  join(pass, third, 900);
  join(landing, second, 900);
  join(landing, master, 900);
  join(master, attached, 750);
  return { rooms, flatOpenings };
}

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
  compactWing = false,
  bedroomReturn = 1105,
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
  const balconyWidth = width < 6600 ? 1430 : 1500,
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
  // A deep wing can put the utility across the outside of the kitchen.
  // Only the bathroom then needs to span the short arm of the passage.
  // Reserve both door returns at the bedroom landing and keep room for
  // the wet stacks behind it.
  const frontUtility = compactWing && !separateDining &&
    width >= 11500 && width <= 13000 && depth - a >= 9000;
  const utilityProjection = frontUtility ? 1440 : 0;
  // Offset the bedroom partition in narrow bays (< 6000 mm). At 6000 mm both
  // bedrooms hold the full 3000 mm clear-width target.
  const split = frontUtility ? Math.round(width * 0.54)
    : Math.round(width / 2) - (width < 6000 ? 100 : 0);
  // Keep the two bedroom jambs and a usable opening clear when the
  // service strip narrows. Take the extra passage width from the kitchen.
  const left = frontUtility ? split - 1105
      : Math.max(split - 175, balconyWidth + (width < 6400 ? 1800 : width < 6600 ? 1900 : 2000)),
    right = left + 1100,
    wideLeft = Math.min(left, split - bedroomReturn),
    wideRight = Math.max(right, split + bedroomReturn);
  const service = frontUtility ? 2250 : width <= 6000 ? 2230 : Math.max(2380, Math.ceil(left / 1.84 / 10) * 10);
  const bathMaxWidth = frontUtility ? 2850 : Math.min(3150, Math.floor(8.8e6 / service));
  const ductMin = width - right >= 2000 ? 700 : width - right >= 1900 ? 600 : 450;
  const duct = Math.max(sharedVentCourt && width - right >= 2200 ? 900 : ductMin, Math.min(700, width - right - 1300), width - right - bathMaxWidth);
  const minEnsuiteDepth = Math.ceil(2_510_000 / Math.max(1250, width - wideRight - 450) / 10) * 10;
  const utilityDepth = Math.max(1440, Math.min(minEnsuiteDepth, depth - a - service - 3000));
  // Back the attached bathroom onto its own service stack. Keeping this
  // recess separate from the common bath avoids widening the bedroom landing.
  const ensuiteDuct = Math.max(450, Math.min(duct, width - wideRight - 1750), width - wideRight - utilityDepth * 1.84);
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
    utilityProjection,
    frontUtility ? service + utilityDepth : service,
    left - utilityProjection,
  );
  const util = add(
    "utility",
    RoomType.Utility,
    "Utility Balcony",
    frontUtility ? a : a + service,
    0,
    frontUtility ? service + utilityDepth : utilityDepth,
    frontUtility ? utilityProjection : wideLeft,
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
  if (width - wideRight - ensuiteDuct >= 1050) door(bed, ensuite, 750);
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
  shareDiningFrontage = false,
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
  const service = Math.min(Math.max(2900, Math.ceil((width - 1450) / 1.84 / 10) * 10),
      Math.max(2900, length - 12200)),
    // When dining shares the façade it spans the whole short side.
    // Take its extra width from surplus master frontage, keeping the
    // 9.3 m two-bedroom run and minimum master width intact.
    diningSpan = shareDiningFrontage && width < 8000 && length >= 18000
      ? Math.min(Math.max(3000,length-service-9300-3600), Math.max(3000, Math.ceil(width/1.8/10)*10))
      : 3000,
    bathSpan = diningSpan - 1450,
    bedStart = service + diningSpan;
  // Keep bedSpan >= 9200 (bedWidth >= 4600) so shareLivingFrontage opens the
  // living hall to the facade while holding combined living+dining <= 1.82:1.
  const masterW = length >= 18000 ? Math.min(6800, Math.max(3000, length - bedStart - 9300)) : 3000;
  const masterStart = length - masterW,
    bedWidth = (masterStart - bedStart) / 2,
    front = Math.min(Math.max(3100, Math.ceil(9_550_000 / bedWidth / 10) * 10), Math.round(width * 0.5));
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
    bathSpan,
    2300,
  );
  const balcony = add(
    "balcony",
    RoomType.Balcony,
    "Sit-out Balcony",
    service + bathSpan,
    0,
    diningSpan - bathSpan,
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
    masterW,
    width - 2150,
  );
  const ensuiteW = Math.min(2800, masterW - 700);
  const dressMasterW = masterW - 700 - ensuiteW;
  const dressMaster = dressMasterW >= 600
    ? add("master_dressing", RoomType.Storage, "Master Dressing", masterStart, width - 2150, dressMasterW, 2150)
    : undefined;
  const ensuite = add(
    "master_bath",
    RoomType.Bathroom,
    "Attached Bathroom",
    masterStart + (dressMaster ? dressMasterW : 0),
    width - 2150,
    dressMaster ? ensuiteW : masterW - 700,
    2150,
  );
  add(
    "bath_duct",
    RoomType.ServiceShaft,
    "Ventilation Shaft",
    length - 700,
    width - 2150,
    700,
    2150,
  );
  // Wide corner bays (e.g. >= 15m × >= 8m) have enough depth to give the
  // master suite a proper width (<= 1.6:1), keep living+dining <= 48 m², and
  // preserve an exterior-ventilated third bathroom + pooja + all 3 bedrooms
  // on the primary facade without distorting narrower bays.
  if (length >= 15000 && width >= 8000) {
    const snap = (v: number) => Math.round(v / 10) * 10;
    const utilH = 1450;
    const svcW = length >= 18000
      ? Math.min(4000, Math.max(2900, snap(length * 0.18)))
      : Math.min(3000, Math.max(2900, snap(length * 0.17)));
    const diningW = Math.min(4500, Math.max(4200, snap(length * 0.265)));
    const bedStart = svcW + diningW;
    const masterW = length >= 18000
      ? Math.min(7450, Math.max(3900, length - bedStart - 6050))
      : Math.min(3600, Math.max(3400, snap(length * 0.21)));
    const masterStart = length - masterW;
    const bedSpan = masterStart - bedStart;
    if (bedSpan >= 5900) {
      const wideRooms: ApartmentPlanRoom[] = [];
      const wideOpenings: ApartmentPlanOpening[] = [];
      const wAdd = (key: string, type: RoomType, name: string, x: number, y: number, w: number, h: number) => {
        const r = { id: id + "__" + key, type, name: label + " " + name, rect: { x, y, width: w, height: h } };
        wideRooms.push(r);
        return r;
      };
      const wConnect = (a: ApartmentPlanRoom, b: ApartmentPlanRoom, w: number, doorType: string) => {
        const d = createConnectingDoor(a.id + "--" + b.id, a, b, w, { doorType });
        if (d) wideOpenings.push(d);
      };
      const bedW = Math.floor(bedSpan / 2 / 10) * 10;
      const bed2W = bedSpan - bedW;
      // Guarantee >= 1250 mm shared edge between master_bed and living so the
      // 900 mm master bedroom door always fits with proper jamb margins, AND
      // reserve enough rear depth for the 3 stacked corner bathrooms to stay
      // within 1.80:1 (avoiding 1400x2870 = 2.05:1 when no dressing strip fits).
      const ductW = 700;
      const bathStackW = masterW - ductW;
      const dressW = bathStackW >= 2900 ? bathStackW - 2200 : 0;
      const wetW = dressW >= 950 ? 2200 : bathStackW;
      const minBathH = Math.max(1400, Math.ceil(wetW / 1.8 / 10) * 10);
      const masterH = Math.min(Math.max(4800, snap(width * 0.58)), width - 3 * minBathH);
      const bedFront = Math.min(masterH - 1250, Math.max(3300, snap(width * 0.44)));
      const rearTotal = width - masterH;
      const bathH = Math.floor(rearTotal / 3 / 10) * 10;
      const bath2H = Math.floor(rearTotal / 3 / 10) * 10;
      const cBathH = rearTotal - bathH - bath2H;
      const balcH = 2300;
      const kitH = Math.min(5000, Math.max(3600, width - utilH - 3500));
      const storeH = width - utilH - kitH;
      const poojaH = Math.min(1800, storeH);
      const poojaW = Math.min(1800, svcW);
      const utilityW = wAdd("utility", RoomType.Utility, "Utility Balcony", 0, 0, svcW, utilH);
      const kitchenW = wAdd("kitchen", RoomType.Kitchen, "Open Kitchen", 0, utilH, svcW, kitH);
      const poojaW_ = wAdd("pooja", RoomType.Pooja, "Pooja Room", svcW - poojaW, utilH + kitH, poojaW, poojaH);
      const foyerStoreW = svcW - poojaW;
      const foyerStoreR = foyerStoreW >= 600
        ? wAdd("foyer_store", RoomType.Storage, "Utility Store", 0, utilH + kitH, foyerStoreW, storeH)
        : undefined;
      const entryNicheR = storeH - poojaH >= 600
        ? wAdd("entry_niche", RoomType.Storage, "Storage Alcove", svcW - poojaW, utilH + kitH + poojaH, poojaW, storeH - poojaH)
        : undefined;
      // Full 4.5m wide sit-out balcony facing the primary facade directly off
      // dining/living so both mirror units meet >= 10% operable independently.
      const balcW_ = wAdd("balcony", RoomType.Balcony, "Sit-out Balcony", svcW, 0, diningW, balcH);
      const diningH = Math.min(4200, width - balcH - 2200);
      const diningW_ = wAdd("dining", RoomType.Dining, "Dining & Family Hall", svcW, balcH, diningW, diningH);
      const foyerRearH = width - balcH - diningH;
      const foyerW_ = wAdd("entry_foyer", RoomType.Foyer, "Entrance Foyer", svcW, balcH + diningH, diningW, foyerRearH);
      const bed2W_ = wAdd("bed_2", RoomType.Bedroom, "Bedroom 02", bedStart, 0, bedW, bedFront);
      const bed3W_ = wAdd("bed_3", RoomType.Bedroom, "Bedroom 03", bedStart + bedW, 0, bed2W, bedFront);
      const livingW_ = wAdd("living", RoomType.Living, "Living Room", bedStart, bedFront, bedSpan, width - bedFront);
      const masterW_ = wAdd("master_bed", RoomType.Bedroom, "Master Bedroom", masterStart, 0, masterW, masterH);
      // All three bathrooms stack along the outer corner facade (x = length)
      // with direct exterior windows and aspect ratio <= 1.80:1. Avoid sub-1m
      // dressing/linen strips that cannot host a 750 mm bathroom door.
      const dressR = dressW >= 950
        ? wAdd("wardrobe_store", RoomType.Storage, "Master Dressing Alcove", masterStart, masterH, dressW, bathH)
        : undefined;
      const rearLinenR = dressW >= 950
        ? wAdd("rear_linen", RoomType.Corridor, "Bath Vestibule", masterStart, masterH + bathH, dressW, bath2H + cBathH)
        : undefined;
      const ensuiteW_ = wAdd("master_bath", RoomType.Bathroom, "Attached Bathroom", masterStart + (dressR ? dressW : 0), masterH, dressR ? wetW : bathStackW, bathH);
      const bath2R = wAdd("bath_2", RoomType.Bathroom, "Bedroom 03 Bathroom", masterStart + (rearLinenR ? dressW : 0), masterH + bathH, rearLinenR ? wetW : bathStackW, bath2H);
      const cBathW = wAdd("common_bath", RoomType.Bathroom, "Common Bathroom", masterStart + (rearLinenR ? dressW : 0), masterH + bathH + bath2H, rearLinenR ? wetW : bathStackW, cBathH);
      wAdd("bath_duct", RoomType.ServiceShaft, "Ventilation Shaft", length - ductW, masterH, ductW, rearTotal);
      wConnect(kitchenW, utilityW, 950, "sliding");
      wConnect(kitchenW, diningW_, 2000, "open_passage");
      if (foyerStoreR) wConnect(kitchenW, foyerStoreR, 750, "single");
      if (entryNicheR) wConnect(foyerW_, entryNicheR, 750, "single");
      wConnect(diningW_, livingW_, 2000, "open_passage");
      wConnect(diningW_, balcW_, 2400, "sliding");
      const poojaMidY = poojaW_.rect.y + poojaW_.rect.height / 2;
      if (poojaMidY < balcH + diningH) wConnect(diningW_, poojaW_, 800, "single");
      else wConnect(foyerW_, poojaW_, 800, "single");
      wConnect(diningW_, foyerW_, 1500, "open_passage");
      wConnect(livingW_, foyerW_, 1500, "open_passage");
      for (const bed of [masterW_, bed2W_, bed3W_]) wConnect(livingW_, bed, 900, "single");
      if (dressR) {
        wConnect(masterW_, dressR, 800, "open_passage");
      }
      // Always connect Master Bathroom directly to Master Bedroom so owner access
      // never has to traverse a storage/dressing room.
      wConnect(masterW_, ensuiteW_, 750, "single");
      if (rearLinenR) {
        wConnect(livingW_, rearLinenR, 800, "open_passage");
        wConnect(rearLinenR, bath2R, 750, "single");
        wConnect(rearLinenR, cBathW, 750, "sliding");
      } else {
        wConnect(livingW_, bath2R, 750, "single");
        wConnect(livingW_, cBathW, 750, "sliding");
      }
      return { rooms: wideRooms, flatOpenings: wideOpenings };
    }
  }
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
  if (dressMaster) connect(master, dressMaster, 800, "open_passage");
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
  const shaftWidth = Math.max(700, length - masterStart - 3150);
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

  const crossD = 1100;
  const extra = Math.max(0, depth - 10000);
  const backD = Math.min(3500, 2860 + Math.round((extra * 0.28) / 10) * 10);
  const bed3D = Math.min(3400, 2860 + Math.round((extra * 0.22) / 10) * 10);
  const frontHalf = depth - crossD - backD - bed3D;

  const duct = 700;
  const split = Math.round(width / 2);
  const bed3W = Math.min(3050, Math.max(2860, Math.round((width * 0.42) / 10) * 10));
  const balcW = 1480; // >= 1200mm clear depth inside walls
  const passEnd = Math.min(width - duct - 1350, Math.max(bed3W + 1100, split + 1200, balcW + 2750 + 1150));
  const kEnd = Math.min(passEnd - 1150, balcW + 2750);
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
  endKitchen = false,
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

  // In a full-width wing keep all three doors on a single short landing.
  // The dining area sits between the kitchen and landing. Paired wet
  // rooms use the outer edge instead of filling the whole middle bay.
  if (bedroomsCount === 3 && width >= 13700 && width <= 15100 && depth >= 10800 && depth <= 14900) {
    const third = Math.round(width / 30) * 10;
    const side = third - (endKitchen && separateDining ? 1220 : 1150);
    const landingWidth = width - 2 * side;
    const rear = Math.round((depth - 4260) / 20) * 10;
    const front = depth - rear - 4260;
    const bedX = depth - rear;
    const rawKitchenStart = width - side - 2200;
    const maxLivH = Math.round((front * 1.82) / 10) * 10;
    const kitchenStart = Math.min(rawKitchenStart, 1500 + maxLivH);
    // In the wider single-occupancy wing put the kitchen on the outside
    // return. Its side wall can serve both the utility and dining, while
    // the main entrance and private landing open into living at the far end.
    const returned = endKitchen && separateDining && front >= 4200 && side >= 3550;
    const split = Math.max(6100, width - 1500 - Math.floor(front * 1.8));
    const balcony = add("balcony", RoomType.Balcony, "Sit-out Balcony", 0, returned ? width - 1500 : 0, front, 1500);
    const living = add("living", RoomType.Living, "Living Room", 0, returned ? split : 1500, front, returned ? width - 1500 - split : kitchenStart - 1500);
    const kitchen = returned ? add("kitchen", RoomType.Kitchen, "Kitchen", front, 0, 3110, side)
      : add("kitchen", RoomType.Kitchen, "Kitchen", 0, kitchenStart, front, width - kitchenStart - 1440);
    // Projection is measured normal to the kitchen door. Reserve the
    // longer tangent for the utility even after clipping to the facade.
    const utilitySpan = returned ? 2150 : 1440;
    const utility = add("utility", RoomType.Utility, "Utility Balcony", 0, returned ? 0 : width - utilitySpan, front, utilitySpan);
    // Place dedicated dining on the exterior y=0 wing facade (x = front..front+3110)
    // rather than the interior middle band (x=0 faces the enclosed wing-0-gallery).
    // Common bath and bath_3 sit in the middle band on opposite sides of a
    // UDCPR-compliant 3.11 x 1.50 m (4.67 m2) open-to-sky ventilation court.
    // When dining is combined with living (separateDining=false), preserve the
    // compact paired-duct bay that room-program absorbs into a single hall.
    if (separateDining) {
      const bathD = Math.min(1800, Math.floor((landingWidth - 1500 - 1400) / 20) * 10);
      const dining = returned ? add("dining", RoomType.Dining, "Dining & Family Hall", 0, utilitySpan, front, split - utilitySpan)
        : add("dining", RoomType.Dining, "Dining & Family Hall", front, 0, 3110, side);
      const storeD = add("dining_store", RoomType.Storage, "Dining Store", front + 3110, 0, 1150, side);
      const common = add("common_bath", RoomType.Bathroom, "Common Bathroom", front, side, 3110, bathD);
      add("bath_duct", RoomType.ServiceShaft, "Ventilation Shaft", front, side + bathD, 3110, 1500);
      const attached = add("bath_3", RoomType.Bathroom, "Bathroom 03", front, side + bathD + 1500, 3110, bathD);
      const foyerY = side + 2 * bathD + 1500;
      const foyerMid = add("foyer", RoomType.Corridor, "Reception Foyer", front, foyerY, 3110, width - side - foyerY);
      const landing = add("landing", RoomType.Corridor, "Bedroom Landing", front + 3110, side, 1150, landingWidth);
      const dressing = add("master_dressing", RoomType.Storage, "Master Wardrobe", front, width - side, 4260, 1250);
      const ensuiteW = Math.min(3000, 4260);
      const linenW = 4260 - ensuiteW;
      const mLinen = linenW >= 600
        ? add("master_linen", RoomType.Storage, "Master Linen Alcove", front, width - side + 1250, linenW, side - 1950)
        : undefined;
      const ensuite = add("master_bath", RoomType.Bathroom, "Master Bathroom", front + (mLinen ? linenW : 0), width - side + 1250, mLinen ? ensuiteW : 4260, side - 1950);
      if (mLinen) connect(ensuite, mLinen, 750);
      add("ensuite_duct", RoomType.ServiceShaft, "Ventilation Shaft", front, width - 700, 4260, 700);
      const bed3 = add("bed_3", RoomType.Bedroom, "Bedroom 03", bedX, 0, rear, third);
      const bed2 = add("bed_2", RoomType.Bedroom, "Bedroom 02", bedX, third, rear, width - 2 * third);
      const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", bedX, width - third, rear, third);
      connect(living, balcony, 1800, "sliding");
      connect(living, dining, 1800, "open_passage");
      connect(kitchen, utility, 900, "sliding");
      if (returned) {
        connect(dining, kitchen, 1800, "open_passage");
        connect(kitchen, storeD, 750);
      } else {
        connect(dining, balcony, 1200, "sliding");
        connect(dining, storeD, 750);
        connect(living, kitchen, 1800, "open_passage");
        connect(kitchen, foyerMid, 1200, "open_passage");
      }
      connect(living, foyerMid, 1200, "open_passage");
      connect(foyerMid, landing, 1200, "open_passage");
      connect(landing, common, 750);
      connect(landing, attached, 750);
      for (const bed of [bed3, bed2, master]) connect(landing, bed, 900);
      connect(master, dressing, 850, "open_passage");
      connect(master, ensuite, 750);
      return { rooms, flatOpenings };
    }
    const diningW = Math.min(landingWidth, Math.round((3110 * 1.82) / 10) * 10);
    const dining = add("dining", RoomType.Dining, "Dining & Family Hall", front, side, 3110, diningW);
    if (landingWidth - diningW >= 900) {
      const storeD = add("dining_store", RoomType.Storage, "Dining Store", front, side + diningW, 3110, landingWidth - diningW);
      connect(dining, storeD, 750);
    }
    const landing = add("landing", RoomType.Corridor, "Bedroom Landing", front + 3110, side, 1150, landingWidth);
    const common = add("common_bath", RoomType.Bathroom, "Common Bathroom", front, 700, 2130, Math.min(side - 700, 3200));
    const attached = add("bath_3", RoomType.Bathroom, "Attached Bathroom", front + 2130, 700, 2130, Math.min(side - 700, 3200));
    add("bath_duct", RoomType.ServiceShaft, "Ventilation Shaft", front, 0, 4260, 700);
    const dressing = add("master_dressing", RoomType.Storage, "Master Wardrobe", front, width - side, 4260, 1250);
    const ensuiteW = Math.min(3000, 4260);
    const linenW = 4260 - ensuiteW;
    const mLinen = linenW >= 600
      ? add("master_linen", RoomType.Storage, "Master Linen Alcove", front, width - side + 1250, linenW, side - 1950)
      : undefined;
    const ensuite = add("master_bath", RoomType.Bathroom, "Master Bathroom", front + (mLinen ? linenW : 0), width - side + 1250, mLinen ? ensuiteW : 4260, side - 1950);
    if (mLinen) connect(ensuite, mLinen, 750);
    add("ensuite_duct", RoomType.ServiceShaft, "Ventilation Shaft", front, width - 700, 4260, 700);
    const bed3 = add("bed_3", RoomType.Bedroom, "Bedroom 03", bedX, 0, rear, third);
    const bed2 = add("bed_2", RoomType.Bedroom, "Bedroom 02", bedX, third, rear, width - 2 * third);
    const master = add("master_bed", RoomType.Bedroom, "Master Bedroom", bedX, width - third, rear, third);
    connect(living, balcony, 1800, "sliding");
    connect(living, dining, 2400, "open_passage");
    if (!connect(dining, kitchen, 1800, "open_passage")) {
      connect(living, kitchen, 1800, "open_passage");
    }
    connect(kitchen, utility, 900, "sliding");
    connect(dining, common, 750);
    connect(dining, landing, 1200, "open_passage");
    for (const bed of [bed3, bed2, master]) connect(landing, bed, 900);
    connect(bed3, attached, 750);
    connect(master, dressing, 850, "open_passage");
    connect(master, ensuite, 750);
    return { rooms, flatOpenings };
  }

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

  const duct = 700;
  // End the landing one full door and jambs into the last bedroom.
  const lastBedroomW = bedroomsCount === 2 ? w2 : w3;
  const ensuiteW = Math.max(1650, Math.min(2300, lastBedroomW - duct - 1150));
  const landEnd = width - ensuiteW - duct;
  const balcW = 1500;
  const maxLivW = Math.min(width - balcW, Math.round((frontD * 1.83) / 10) * 10);
  const needsFoyerTail = width - (balcW + maxLivW) >= 1200;
  const livEnd = needsFoyerTail ? balcW + maxLivW : width;

  // Row 0: gallery entry edge (keep Living <= 1.9:1 and <= 44 m2 regardless of separateDining)
  const balcony = add("balcony", RoomType.Balcony, "Sit-out Balcony", 0, 0, frontD, balcW);
  // Keep dedicated dining on the kitchen frontage, never beyond the living
  // hall at the opposite end of the wing.
  const diningEnd = separateDining ? balcW + Math.max(2300, Math.ceil(9_050_000 / frontD / 10) * 10) : balcW;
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
  // Reclaim the blind end for the utility if the first bedroom door
  // still fits. Keep the original clear width across the whole landing.
  const landStart = w1 - balcW >= 1150 ? balcW : 0;
  const utility = add("utility", RoomType.Utility, "Utility Balcony", frontD, 0, svcD + (landStart ? corD : 0), balcW);
  const kitchen = add("kitchen", RoomType.Kitchen, "Open Kitchen", frontD, balcW, svcD, utilSplit - balcW);
  const pass = add("internal_passage", RoomType.Corridor, "Passage", frontD, utilSplit, svcD, bathStart - utilSplit);
  const bath = add("common_bath", RoomType.Bathroom, "Common Bathroom", frontD, bathStart, svcD, landEnd - bathStart);

  // Row 2: cross-corridor + shared ventilation shaft (touching BOTH Common & Attached Bath!) + Attached Bath
  const landing = add("landing", RoomType.Corridor, "Bedroom Landing", frontD + svcD, landStart, corD, landEnd - landStart);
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
