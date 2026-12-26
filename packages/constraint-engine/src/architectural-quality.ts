import {
  canonicalGeometryHash,
  DoorType,
  RoomType,
  WindowType,
  type ArchitecturalQualityPillar,
  type ArchitecturalQualityScorecard,
  type ArchitecturalScoreBreakdown,
  type ArchitecturalScoreCap,
  type ArchitecturalScoreDeduction,
  type Building,
  type Floor,
  type Room,
  type Window,
} from '@ai-floor-planner/core';
import { galleryDepthVarianceMm, polygonArea, orientedDimensions, polygonIntersectionArea } from '@ai-floor-planner/geometry-engine';

export function windowOperableFraction(w: Window): number {
  if (w.fixedOnly === true || w.type === WindowType.Fixed) return 0;
  if (w.type === WindowType.Casement || /casement/i.test(w.category ?? '')) return 0.9;
  if (w.type === WindowType.Ventilator || /louver/i.test(w.category ?? '')) return 0.8;
  if (/sliding_3track/i.test(w.category ?? '')) return 0.66;
  return 0.5;
}

export interface FloorVentilationMetrics {
  readonly floorId: string;
  readonly floorLevel: number;
  readonly floorName: string;
  readonly habitableAreaMm2: number;
  readonly habitableGlazedMm2: number;
  readonly habitableOperableMm2: number;
  readonly habitableWfrPct: number;
  readonly habitableOperableWfrPct: number;
  readonly habitableCount: number;
  readonly habitableCreditSum: number;
  readonly wetCount: number;
  readonly wetCreditSum: number;
  readonly floorIssues: readonly string[];
}

export function measureFloorVentilationMetrics(floor: Floor, building?: Building): FloorVentilationMetrics {
  const ext = getFloorExtBounds(floor);
  const otsAndShafts = floor.rooms.filter(
    r => r.openToSky || r.type === RoomType.OTS || r.type === RoomType.ServiceShaft || r.spaceUse === 'VOID',
  );
  const otsVoidRooms = otsAndShafts.filter(r => r.openToSky || r.type === RoomType.OTS);
  const unitGroups = floor.apartmentUnits?.length ? floor.apartmentUnits : [{ id: 'house_main' }];
  const habitableRooms = floor.rooms.filter(
    r =>
      (r.unitId || unitGroups[0]?.id === 'house_main') &&
      [RoomType.Bedroom, RoomType.Living, RoomType.FamilyLiving, RoomType.Drawing, RoomType.Dining, RoomType.Kitchen].includes(r.type),
  );
  const wetRooms = floor.rooms.filter(
    r => r.type === RoomType.Bathroom && (r.unitId || unitGroups[0]?.id === 'house_main'),
  );
  const outdoorBalconyIds = new Set(
    floor.rooms
      .filter(r => r.type === RoomType.Balcony && (r.spaceUse === 'OUTDOOR' || isOnBoundaryOrOts(r, ext, otsVoidRooms)))
      .map(r => r.id),
  );

  const winsByRoom = new Map<string, Window[]>();
  for (const w of floor.windows) {
    const arr = winsByRoom.get(w.roomId) ?? [];
    arr.push(w);
    winsByRoom.set(w.roomId, arr);
  }

  const floorIssues: string[] = [];
  let habitableAreaMm2 = 0;
  let habitableGlazedMm2 = 0;
  let habitableOperableMm2 = 0;
  let habitableCreditSum = 0;

  const balconyDoorMetrics = (roomId: string) => {
    let glazed = 0;
    let operable = 0;
    for (const d of floor.doors) {
      if (
        (d.type === DoorType.Sliding || d.category === 'balcony_sliding_glass' || d.category === 'french_double_glass') &&
        d.connectsRooms.includes(roomId) &&
        d.connectsRooms.some(otherId => otherId !== roomId && outdoorBalconyIds.has(otherId))
      ) {
        const doorArea = Math.max(0, d.width) * Math.max(0, d.height || 2100);
        const frac = d.category === 'french_double_glass' ? 0.85 : 0.5;
        glazed += doorArea;
        operable += doorArea * frac;
      }
    }
    return { glazed, operable };
  };

  for (const hr of habitableRooms) {
    const area = Math.max(1, polygonArea(hr.boundary));
    let glazed = 0;
    let operable = 0;
    const directWins = winsByRoom.get(hr.id) ?? [];
    for (const w of directWins) {
      const wArea = Math.max(0, w.width) * Math.max(0, w.height);
      glazed += wArea;
      operable += wArea * windowOperableFraction(w);
    }
    const balc = balconyDoorMetrics(hr.id);
    glazed += balc.glazed;
    operable += balc.operable;

    // Open-passage pooling between Living and Dining/FamilyLiving
    if (hr.type === RoomType.Living || hr.type === RoomType.Dining || hr.type === RoomType.FamilyLiving) {
      const partnerIds = floor.doors
        .filter(
          d =>
            (d.type === DoorType.OpenPassage || d.width >= 1500) &&
            d.connectsRooms.includes(hr.id),
        )
        .flatMap(d => d.connectsRooms)
        .filter(id => id !== hr.id);
      for (const pid of partnerIds) {
        const partner = floor.rooms.find(r => r.id === pid);
        if (!partner || partner.unitId !== hr.unitId) continue;
        if (![RoomType.Living, RoomType.Dining, RoomType.FamilyLiving].includes(partner.type)) continue;
        for (const pw of winsByRoom.get(partner.id) ?? []) {
          const wArea = Math.max(0, pw.width) * Math.max(0, pw.height);
          glazed += wArea * 0.5;
          operable += wArea * windowOperableFraction(pw) * 0.5;
        }
        const pBalc = balconyDoorMetrics(partner.id);
        glazed += pBalc.glazed * 0.5;
        operable += pBalc.operable * 0.5;
      }
    }

    habitableAreaMm2 += area;
    habitableGlazedMm2 += glazed;
    habitableOperableMm2 += operable;

    const opWfr = operable / area;
    const glWfr = glazed / area;
    if (operable < 50_000) {
      // Zero operable aperture (missing window or Fixed/tiny pane)
      if (directWins.length > 0 && glazed > 0) {
        floorIssues.push(`[L${floor.level}] Habitable room "${hr.name}" has only fixed/tiny glazing (0 m² operable) — fails natural ventilation.`);
      } else {
        floorIssues.push(`[L${floor.level}] Habitable room "${hr.name}" lacks direct daylight window.`);
      }
    } else if (opWfr >= 0.04 && operable >= 450_000 && glWfr >= 0.075) {
      habitableCreditSum += 1;
    } else {
      const partial = Math.min(0.6, Math.min(opWfr / 0.04, operable / 450_000) * 0.6);
      habitableCreditSum += partial;
      floorIssues.push(`[L${floor.level}] Habitable room "${hr.name}" operable WFR ${(opWfr * 100).toFixed(1)}% (${(operable / 1e6).toFixed(2)} m²) below 4.0% / 0.45 m² target.`);
    }
  }

  let wetCreditSum = 0;
  for (const bath of wetRooms) {
    const extWet = isOnBoundaryOrOts(bath, ext, otsAndShafts);
    const bathWins = winsByRoom.get(bath.id) ?? [];
    const bathOpMm2 = bathWins.reduce(
      (sum, w) => sum + Math.max(0, w.width) * Math.max(0, w.height) * windowOperableFraction(w),
      0,
    );
    const hasOnlyInvalidFixed = bathWins.length > 0 && bathOpMm2 < 120_000;
    const touchesShaftDuct = otsAndShafts.some(s => sharesOrthogonalEdge(bath, s, 400));
    if (bathOpMm2 >= 120_000 || (!hasOnlyInvalidFixed && touchesShaftDuct && floor.windows.length > 0) || (extWet && floor.windows.length === 0 && !building?.floors.some(f => f.windows.length > 0))) {
      wetCreditSum += 1;
    } else {
      floorIssues.push(`[L${floor.level}] Unventilated bathroom "${bath.name}" lacks operable ventilator (>= 0.12 m²) onto exterior/OTS/DUCT.`);
    }
  }

  return {
    floorId: floor.id,
    floorLevel: floor.level,
    floorName: floor.name,
    habitableAreaMm2,
    habitableGlazedMm2,
    habitableOperableMm2,
    habitableWfrPct: habitableAreaMm2 > 0 ? (100 * habitableGlazedMm2) / habitableAreaMm2 : 0,
    habitableOperableWfrPct: habitableAreaMm2 > 0 ? (100 * habitableOperableMm2) / habitableAreaMm2 : 0,
    habitableCount: habitableRooms.length,
    habitableCreditSum,
    wetCount: wetRooms.length,
    wetCreditSum,
    floorIssues,
  };
}

const JUNK_HALL_NAME_RE = /\b(cross\s*hall|bedroom\s*hall)\b/i;
const OVERSIZED_ENTRANCE_HALL_RE = /\bentrance\s*hall\b/i;

function sharesOrthogonalEdge(a: Room, b: Room, minOverlapMm = 120): boolean {
  const ax1 = a.x;
  const ay1 = a.y;
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx1 = b.x;
  const by1 = b.y;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;

  if (Math.abs(ax2 - bx1) <= 10 || Math.abs(bx2 - ax1) <= 10) {
    if (Math.min(ay2, by2) - Math.max(ay1, by1) >= minOverlapMm) return true;
  }
  if (Math.abs(ay2 - by1) <= 10 || Math.abs(by2 - ay1) <= 10) {
    if (Math.min(ax2, bx2) - Math.max(ax1, bx1) >= minOverlapMm) return true;
  }
  return false;
}

function getTargetResidentialFloor(building: Building): Floor | undefined {
  return (
    building.floors.find(f => f.floorUse === 'RESIDENTIAL' && (f.apartmentUnits?.length ?? 0) > 0) ??
    building.floors.find(f => (f.apartmentUnits?.length ?? 0) > 0) ??
    building.floors.find(f => f.rooms.some(r => r.type === RoomType.Living || r.type === RoomType.Bedroom)) ??
    building.floors[0]
  );
}

function getFloorExtBounds(floor: Floor) {
  const pts = floor.boundary.points;
  if (pts.length >= 3) {
    return {
      minX: Math.min(...pts.map(p => p.x)),
      maxX: Math.max(...pts.map(p => p.x)),
      minY: Math.min(...pts.map(p => p.y)),
      maxY: Math.max(...pts.map(p => p.y)),
    };
  }
  const rooms = floor.rooms;
  if (rooms.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  return {
    minX: Math.min(...rooms.map(r => r.x)),
    maxX: Math.max(...rooms.map(r => r.x + r.width)),
    minY: Math.min(...rooms.map(r => r.y)),
    maxY: Math.max(...rooms.map(r => r.y + r.height)),
  };
}

function isOnBoundaryOrOts(
  room: Room,
  ext: { minX: number; maxX: number; minY: number; maxY: number },
  otsRooms: readonly Room[],
): boolean {
  const touchesBounds =
    Math.abs(room.x - ext.minX) <= 15 ||
    Math.abs(room.x + room.width - ext.maxX) <= 15 ||
    Math.abs(room.y - ext.minY) <= 15 ||
    Math.abs(room.y + room.height - ext.maxY) <= 15;
  if (touchesBounds) return true;
  return otsRooms.some(ots => sharesOrthogonalEdge(room, ots, 400));
}

function areConnected(floor: Floor, a: Room, b: Room): boolean {
  return floor.doors.some(
    d => d.connectsRooms.includes(a.id) && d.connectsRooms.includes(b.id),
  );
}

function gradeFromScore(score: number): ArchitecturalQualityScorecard['grade'] {
  if (score >= 90) return 'A+';
  if (score >= 85) return 'A';
  if (score >= 70) return 'B';
  if (score >= 55) return 'C';
  return 'F';
}

/**
 * Evaluates a canonical Building across 5 transparent, weighted architectural pillars
 * (100 pts max): Spatial Logic (25), Proportions & Efficiency (20), Daylight & Wet Ducts (20),
 * Code/Circulation/Structure/Egress (20), and Architectural Furnishing & Alignment (15).
 */
function roomDimensions(r:Room) {
  const pts=r.boundary.points;
  return pts.some((p,i)=>Math.abs(pts[(i+1)%pts.length]!.x-p.x)>1 && Math.abs(pts[(i+1)%pts.length]!.y-p.y)>1)
    ? orientedDimensions(r.boundary)
    : {shortDim:Math.min(r.width,r.height),longDim:Math.max(r.width,r.height)};
}

export function scoreArchitecturalPlan(building: Building): ArchitecturalQualityScorecard {
  const floor = getTargetResidentialFloor(building);
  const issues: string[] = [];
  const strengths: string[] = [];

  if (!floor || floor.rooms.length === 0) {
    const emptyPillars: ArchitecturalQualityPillar[] = [
      { id: 'spatial_logic', label: 'Spatial Logic & Entry Flow', score: 0, maxScore: 25, details: ['No residential floor rooms present'] },
      { id: 'proportions', label: 'Proportions & Space Efficiency', score: 0, maxScore: 20, details: ['No rooms to evaluate'] },
      { id: 'ventilation_ducts', label: 'Daylight, Cross-Ventilation & Wet Ducts', score: 0, maxScore: 20, details: ['No ventilation data'] },
      { id: 'code_structure_egress', label: 'Code, Circulation, Structure & Fire Egress', score: 0, maxScore: 20, details: ['No structural or egress data'] },
      { id: 'furnishing_alignment', label: 'Architectural Furnishing & Alignment', score: 0, maxScore: 15, details: ['No furniture data'] },
    ];
    return { totalScore: 0, grade: 'F', pillars: emptyPillars, issues: ['Building contains no residential floor layout.'], strengths: [] };
  }

  const ext = getFloorExtBounds(floor);
  const otsVoidRooms = floor.rooms.filter(
    r => r.type === RoomType.OTS || r.architecturalRole === 'OPEN_TO_SKY_VOID' || r.openToSky,
  );
  const unitGroups: Array<{ id: string; rooms: Room[] }> =
    floor.apartmentUnits && floor.apartmentUnits.length > 0
      ? floor.apartmentUnits.map(u => ({
          id: u.id,
          rooms: floor.rooms.filter(r => r.unitId === u.id),
        }))
      : [
          {
            id: 'house_main',
            rooms: floor.rooms.filter(
              r => r.type !== RoomType.ServiceShaft && r.type !== RoomType.OTS && !r.openToSky,
            ),
          },
        ];

  const coreIds = new Set(
    floor.rooms
      .filter(r => !r.unitId && (r.type === RoomType.Corridor || r.type === RoomType.Foyer || r.type === RoomType.Staircase || r.type === RoomType.Lift))
      .map(r => r.id),
  );

  // ─── 1. Spatial Logic & Entry Flow (25 pts) ───────────────────────────────
  const spatialDetails: string[] = [];
  let entryFlowPts = 0;
  let livingDiningBalcPts = 0;
  let kitchenDiningPts = 0;
  let privateWingPts = 0;
  let spatialHardPenalty = 0;

  const junkHalls = floor.rooms.filter(r => {
    const areaSqM = (polygonArea(r.boundary)) / 1_000_000;
    if (JUNK_HALL_NAME_RE.test(r.name)) return true;
    if (OVERSIZED_ENTRANCE_HALL_RE.test(r.name) && areaSqM > 4.0) return true;
    return false;
  });

  if (junkHalls.length > 0) {
    spatialHardPenalty += 15;
    const names = junkHalls.map(r => r.name).join(', ');
    issues.push(`Junk filler hall room(s) detected: ${names}`);
    spatialDetails.push(`Penalty: disallowed filler hall (${names})`);
  }

  const unitCount = Math.max(1, unitGroups.length);
  for (const unit of unitGroups) {
    const unitIds = new Set(unit.rooms.map(r => r.id));
    const roomById = new Map(unit.rooms.map(r => [r.id, r]));

    // Find entry doors (either from common core or from exterior/porch for standalone house)
    const entryDoors =
      unit.id === 'house_main'
        ? floor.doors.filter(
            d =>
              d.connectsRooms.some(id => id === 'outside' || id === '__outside__' || id === '' || coreIds.has(id)) &&
              d.connectsRooms.some(id => unitIds.has(id)),
          )
        : floor.doors.filter(
            d =>
              d.connectsRooms.some(id => unitIds.has(id)) &&
              d.connectsRooms.some(id => coreIds.has(id)),
          );

    const living = unit.rooms.find(r => r.type === RoomType.Living || r.type === RoomType.FamilyLiving || r.type === RoomType.Drawing);
    const dining = unit.rooms.find(r => r.type === RoomType.Dining) ?? (living && /living.*dining/i.test(living.name) ? living : undefined);
    const kitchen = unit.rooms.find(r => r.type === RoomType.Kitchen);
    const balconies = unit.rooms.filter(r => r.type === RoomType.Balcony);
    const bedrooms = unit.rooms.filter(r => r.type === RoomType.Bedroom);

    let unitEntryOk = false;
    let entryBroken = false;
    for (const ed of entryDoors) {
      const targetId = ed.connectsRooms.find(id => unitIds.has(id));
      const target = targetId ? roomById.get(targetId) : undefined;
      if (!target) continue;
      if (target.type === RoomType.Living || target.type === RoomType.FamilyLiving || target.type === RoomType.Drawing || target.type === RoomType.Dining) {
        unitEntryOk = true;
      } else if (target.type === RoomType.Foyer) {
        const foyerSqM = (polygonArea(target.boundary)) / 1_000_000;
        const opensToSocial = floor.doors.some(
          d =>
            d.id !== ed.id &&
            d.connectsRooms.includes(target.id) &&
            d.connectsRooms.some(oid => {
              const other = roomById.get(oid);
              return other && (other.type === RoomType.Living || other.type === RoomType.Dining);
            }),
        );
        if (foyerSqM <= 5.2 && opensToSocial) unitEntryOk = true;
        else if (foyerSqM > 6.5) entryBroken = true;
      } else if (target.type === RoomType.Bedroom || target.type === RoomType.Bathroom) {
        entryBroken = true;
        issues.push(`${unit.id}: main entry opens awkwardly into ${target.name} instead of Living/Foyer.`);
      }
    }

    // Fallback check when no explicit entry door exists on a standalone house
    if (unit.id === 'house_main' && entryDoors.length === 0 && living) {
      const livingOnOuter = isOnBoundaryOrOts(living, ext, otsVoidRooms);
      if (livingOnOuter && bedrooms.every(b => !b.name.toLowerCase().includes('entrance'))) {
        unitEntryOk = true;
      } else {
        entryBroken = true;
      }
    }

    if (entryBroken) {
      spatialHardPenalty += Math.round(15 / unitCount);
    } else if (unitEntryOk) {
      entryFlowPts += 10 / unitCount;
    } else if (entryDoors.length === 0) {
      issues.push(`${unit.id}: missing clear Main Entry Door into Living Zone.`);
    }

    const livingDiningLinked =
      !living ||
      !dining || living.id === dining.id ||
      areConnected(floor, living, dining) ||
      sharesOrthogonalEdge(living, dining, 500);
    const balconyLinked =
      balconies.length === 0 ||
      balconies.some(
        b =>
          (living && (areConnected(floor, living, b) || sharesOrthogonalEdge(living, b, 500))) ||
          (dining && (areConnected(floor, dining, b) || sharesOrthogonalEdge(dining, b, 500))),
      );
    if (living && livingDiningLinked && balconyLinked) {
      livingDiningBalcPts += 5 / unitCount;
    } else {
      issues.push(`${unit.id}: Living/Dining and Balcony/Verandah flow incomplete.`);
    }

    if (kitchen && dining && (areConnected(floor, kitchen, dining) || sharesOrthogonalEdge(kitchen, dining, 500))) {
      kitchenDiningPts += 5 / unitCount;
    } else if (kitchen && living && (areConnected(floor, kitchen, living) || sharesOrthogonalEdge(kitchen, living, 500))) {
      kitchenDiningPts += 3 / unitCount;
      issues.push(`${unit.id}: Kitchen lacks direct connection to Dining.`);
    } else if (kitchen) {
      issues.push(`${unit.id}: Kitchen disconnected from Dining.`);
    }

    const badPrivateBed = bedrooms.some(bed => {
      const connected = floor.doors
        .filter(d => d.connectsRooms.includes(bed.id))
        .map(d => roomById.get(d.connectsRooms.find(id => id !== bed.id) ?? ''))
        .filter((r): r is Room => Boolean(r));
      const onlyThroughKitchen = connected.length > 0 && connected.every(c => c.type === RoomType.Kitchen);
      const hostsEntry = entryDoors.some(ed => ed.connectsRooms.includes(bed.id));
      return onlyThroughKitchen || hostsEntry;
    });
    if (!badPrivateBed && bedrooms.length > 0) {
      privateWingPts += 5 / unitCount;
    } else if (badPrivateBed) {
      spatialHardPenalty += 5;
      issues.push(`${unit.id}: Bedroom zoning compromised.`);
    }
  }

  const spatialRaw = Math.round(entryFlowPts + livingDiningBalcPts + kitchenDiningPts + privateWingPts - spatialHardPenalty);
  const spatialScore = Math.max(0, Math.min(25, spatialRaw));
  if (spatialScore >= 22) strengths.push('Clean Entry-First architectural zoning with zero junk hall rooms');
  if (spatialScore === 25) spatialDetails.push('100% Entry -> Living/Dining -> Kitchen & private bedroom wing');
  else if (spatialDetails.length === 0) spatialDetails.push(`Scored ${spatialScore}/25 on entry, social-to-kitchen flow, and bedroom zoning`);

  // ─── 2. Proportions & Space Efficiency (20 pts) ───────────────────────────
  const propDetails: string[] = [];
  const habitableRooms = floor.rooms.filter(
    r =>
      (r.unitId || unitGroups[0]?.id === 'house_main') &&
      [RoomType.Bedroom, RoomType.Living, RoomType.FamilyLiving, RoomType.Drawing, RoomType.Dining, RoomType.Kitchen].includes(r.type),
  );
  let proportionGood = 0;
  for (const hr of habitableRooms) {
    const {shortDim,longDim} = roomDimensions(hr);
    const ratio = shortDim > 0 ? longDim / shortDim : 99;
    const minReq =
      hr.type === RoomType.Kitchen ? 2000 : hr.type === RoomType.Dining ? 2400 : 2850;
    if (shortDim >= minReq && ratio <= 1.85) {
      proportionGood += 1;
    } else if (shortDim >= minReq - 250 && ratio <= 2.2) {
      proportionGood += 0.5;
    } else {
      issues.push(`Poor proportions in ${hr.name} (${Math.round(shortDim)}x${Math.round(longDim)}mm, ${ratio.toFixed(2)}:1).`);
    }
  }
  const propSubPts = habitableRooms.length > 0 ? Math.round((proportionGood / habitableRooms.length) * 10) : 0;

  let usableUnitArea = 0;
  let wastedHallArea = 0;
  for (const unit of unitGroups) {
    for (const r of unit.rooms) {
      const a = polygonArea(r.boundary);
      const isJunk = JUNK_HALL_NAME_RE.test(r.name) || (OVERSIZED_ENTRANCE_HALL_RE.test(r.name) && a / 1e6 > 4.0);
      const wideCorridor =
        r.type === RoomType.Corridor && Math.min(r.width, r.height) > 1400 && a / 1e6 > 6.5;
      if (isJunk || wideCorridor) {
        wastedHallArea += a;
      } else {
        usableUnitArea += a;
      }
    }
  }
  const totalUnitArea = Math.max(1, usableUnitArea + wastedHallArea);
  const efficiencyRatio = usableUnitArea / totalUnitArea;
  const effSubPts =
    junkHalls.length > 0
      ? Math.max(0, Math.round((efficiencyRatio - 0.5) * 16) - 4)
      : efficiencyRatio >= 0.82
        ? 10
        : Math.max(0, Math.round((efficiencyRatio / 0.82) * 10));
  if (efficiencyRatio >= 0.9 && junkHalls.length === 0) {
    strengths.push(`${Math.round(efficiencyRatio * 100)}% space efficiency with compact circulation`);
  }
  const wetRooms = floor.rooms.filter(
    r => r.type === RoomType.Bathroom && (r.unitId || unitGroups[0]?.id === 'house_main'),
  );
  let badBathrooms = 0;
  for (const bath of wetRooms) {
    const {shortDim,longDim} = roomDimensions(bath);
    const ratio = shortDim > 0 ? longDim / shortDim : 99;
    if (ratio > 1.8501 || longDim > 3200 || shortDim < 1200) {
      badBathrooms += 1;
      issues.push(
        `Bathroom proportion violation in "${bath.name}" (${Math.round(shortDim)}x${Math.round(longDim)}mm, ${ratio.toFixed(2)}:1).`,
      );
    }
  }
  const bathPropPenalty = badBathrooms > 0 ? Math.min(16, 8 + badBathrooms * 4) : 0;
  const propScore = Math.max(0, Math.min(20, propSubPts + effSubPts - bathPropPenalty));
  propDetails.push(
    badBathrooms > 0
      ? `Proportions ${propSubPts}/10 · Space efficiency ${Math.round(efficiencyRatio * 100)}% (${effSubPts}/10) · Bath proportion penalty -${bathPropPenalty}`
      : `Proportions ${propSubPts}/10 · Space efficiency ${Math.round(efficiencyRatio * 100)}% (${effSubPts}/10)`,
  );

  // Strict Stage M Anti-Regression Rules:
  // 1) Any habitable room (living, dining, kitchen, bedroom, bathroom) > 1.85:1 -> -25 pts & hard fail cap (< 65)
  // 2) Any duct / service shaft > 8 m² -> -25 pts
  // 3) Common corridor/foyer circulation > 35% of gross floor plate -> -25 pts
  let antiRegressionPenalty = 0;
  const habitableAspectCheckRooms = [...habitableRooms, ...wetRooms];
  let hasHabitableAspectViolation = false;
  for (const rm of habitableAspectCheckRooms) {
    const {shortDim,longDim} = roomDimensions(rm);
    const ratio = shortDim > 0 ? longDim / shortDim : 99;
    if (ratio > 1.8501) {
      hasHabitableAspectViolation = true;
      if (rm.type !== RoomType.Bathroom) {
        issues.push(
          `Habitable room aspect ratio violation (> 1.85:1) in "${rm.name}" (${Math.round(shortDim)}x${Math.round(longDim)}mm, ${ratio.toFixed(2)}:1).`,
        );
      }
    }
  }
  if (hasHabitableAspectViolation) {
    antiRegressionPenalty += 25;
  }

  const ductRooms = floor.rooms.filter(
    r =>
      !r.tags?.includes('recess:perimeter') &&
      !r.tags?.includes('shaft:ots') &&
      !r.openToSky &&
      r.architecturalRole !== 'OPEN_TO_SKY_VOID' &&
      r.type !== RoomType.OTS &&
      !/open[-_\s]*to[-_\s]*sky/i.test(r.name) &&
      (r.type === RoomType.ServiceShaft ||
        r.architecturalRole === 'SERVICE_SHAFT' ||
        /\b(duct|service[\s_]*shaft)\b/i.test(r.name)),
  );
  let hasOversizedDuct = false;
  for (const duct of ductRooms) {
    const ductAreaSqM = (polygonArea(duct.boundary)) / 1_000_000;
    if (ductAreaSqM > 8.0) {
      hasOversizedDuct = true;
      issues.push(
        `Oversized duct/service shaft "${duct.name}" (${ductAreaSqM.toFixed(1)} m² > 8.0 m² max).`,
      );
    }
  }
  if (hasOversizedDuct) {
    antiRegressionPenalty += 25;
  }

  const builtFloorAreaMm2 = floor.rooms
    .filter(r => !r.tags?.includes('recess:perimeter'))
    .reduce((sum, r) => sum + polygonArea(r.boundary), 0);
  const commonCircAreaMm2 = floor.rooms
    .filter(
      r =>
        !r.unitId &&
        !r.tags?.includes('recess:perimeter') &&
        (r.type === RoomType.Corridor || r.type === RoomType.Foyer) &&
        r.spaceUse !== 'OUTDOOR' &&
        !r.openToSky,
    )
    .reduce((sum, r) => sum + polygonArea(r.boundary), 0);
  if (builtFloorAreaMm2 > 0 && commonCircAreaMm2 / builtFloorAreaMm2 > 0.35) {
    antiRegressionPenalty += 25;
    issues.push(
      `Common corridor/foyer circulation occupies ${((commonCircAreaMm2 / builtFloorAreaMm2) * 100).toFixed(1)}% of gross floor plate (> 35% max).`,
    );
  }

  // ─── 3. Daylight, Cross-Ventilation & Wet Ducts (20 pts across all floors) ───
  const ventDetails: string[] = [];
  const residentialFloors = building.floors.filter(
    f => f.floorUse === 'RESIDENTIAL' || (f.apartmentUnits?.length ?? 0) > 0,
  );
  const ventFloors = residentialFloors.length > 0 ? residentialFloors : [floor];
  const floorVentMetrics = ventFloors.map(f => measureFloorVentilationMetrics(f, building));
  const totalHabCount = floorVentMetrics.reduce((s, m) => s + m.habitableCount, 0);
  const totalHabCredit = floorVentMetrics.reduce((s, m) => s + m.habitableCreditSum, 0);
  const totalWetCount = floorVentMetrics.reduce((s, m) => s + m.wetCount, 0);
  const totalWetCredit = floorVentMetrics.reduce((s, m) => s + m.wetCreditSum, 0);
  const totalHabAreaMm2 = floorVentMetrics.reduce((s, m) => s + m.habitableAreaMm2, 0);
  const totalHabGlazedMm2 = floorVentMetrics.reduce((s, m) => s + m.habitableGlazedMm2, 0);
  const totalHabOperableMm2 = floorVentMetrics.reduce((s, m) => s + m.habitableOperableMm2, 0);

  const daylightPts = totalHabCount > 0 ? Math.round((totalHabCredit / totalHabCount) * 12) : 0;
  const wetPts = totalWetCount > 0 ? Math.round((totalWetCredit / totalWetCount) * 8) : 8;
  const ventScore = Math.max(0, Math.min(20, daylightPts + wetPts));

  for (const m of floorVentMetrics) {
    for (const iss of m.floorIssues) {
      issues.push(iss);
    }
  }
  const aggWfrPct = totalHabAreaMm2 > 0 ? (100 * totalHabGlazedMm2) / totalHabAreaMm2 : 0;
  const aggOpWfrPct = totalHabAreaMm2 > 0 ? (100 * totalHabOperableMm2) / totalHabAreaMm2 : 0;
  if (totalHabCount > 0 && Math.abs(totalHabCredit - totalHabCount) < 0.01 && Math.abs(totalWetCredit - totalWetCount) < 0.01) {
    strengths.push(`100% habitable operable daylight (${totalHabCount}/${totalHabCount} across ${ventFloors.length} floor(s), Op-WFR ${aggOpWfrPct.toFixed(1)}%) & wet-duct ventilation`);
  }
  ventDetails.push(
    `Op-WFR ${aggOpWfrPct.toFixed(1)}% / Gross ${aggWfrPct.toFixed(1)}% (${ventFloors.length} floor(s)) · Habitable ${Math.round(totalHabCredit)}/${totalHabCount} (${daylightPts}/12) · Wet ${Math.round(totalWetCredit)}/${totalWetCount} (${wetPts}/8)`,
  );

  // ─── 4. Code, Circulation, Structure & Fire Egress (20 pts) ───────────────
  const codeDetails: string[] = [];
  let overlapCount = 0;
  for (let i = 0; i < floor.rooms.length; i++) {
    for (let j = i + 1; j < floor.rooms.length; j++) {
      const a = floor.rooms[i]!;
      const b = floor.rooms[j]!;
      if (a.openToSky && b.openToSky) continue;
      if (polygonIntersectionArea(a.boundary, b.boundary) > 100) overlapCount++;
    }
  }
  const doorlessRooms = floor.rooms.filter(
    r =>
      (r.unitId || unitGroups[0]?.id === 'house_main') &&
      !r.openToSky &&
      r.type !== RoomType.OTS &&
      r.type !== RoomType.ServiceShaft &&
      r.type !== RoomType.Lift &&
      !floor.doors.some(d => d.connectsRooms.includes(r.id)),
  );

  let geometryCodePts = 10;
  if (overlapCount > 0) {
    geometryCodePts -= Math.min(10, overlapCount * 5);
    issues.push(`${overlapCount} room overlap collision(s) found.`);
  }
  if (doorlessRooms.length > 0) {
    geometryCodePts -= Math.min(8, doorlessRooms.length * 4);
    issues.push(`${doorlessRooms.length} room(s) lack door access (${doorlessRooms.map(r => r.name).slice(0, 3).join(', ')}).`);
  }

  const hasColumns = (floor.columns?.length ?? 0) > 0;
  const hasBeams = (floor.beams?.length ?? 0) > 0;
  const hasStairsOrHouse =
    unitGroups.length === 1 || floor.rooms.some(r => r.type === RoomType.Staircase) || (floor.stairs?.length ?? 0) > 0;
  let structEgressPts = 0;
  if (hasStairsOrHouse) structEgressPts += 4;
  else issues.push('Missing staircase egress core.');
  if (hasColumns && hasBeams) structEgressPts += 6;
  else if (hasColumns || floor.structuralGrid) structEgressPts += 4;
  else structEgressPts += 2; // Pre-synthesis baseline

  const codeScore = Math.max(0, Math.min(20, geometryCodePts + structEgressPts));
  codeDetails.push(`Overlaps: ${overlapCount}, Doorless: ${doorlessRooms.length} (${geometryCodePts}/10) · Structure/Egress (${structEgressPts}/10)`);

  // ─── 5. Architectural Furnishing & Alignment (15 pts) ─────────────────────
  const furnDetails: string[] = [];
  const floorFurn = (floor.furniture ?? []).filter(f => f.mountType !== 'ceiling');
  const furnByRoom = new Map<string, typeof floorFurn>();
  for (const item of floorFurn) {
    const arr = furnByRoom.get(item.roomId) ?? [];
    arr.push(item);
    furnByRoom.set(item.roomId, arr);
  }
  const furnishableRooms = floor.rooms.filter(
    r =>
      (r.unitId || unitGroups[0]?.id === 'house_main') &&
      [RoomType.Living, RoomType.Dining, RoomType.Kitchen, RoomType.Bedroom, RoomType.Bathroom, RoomType.Balcony].includes(r.type),
  );
  const furnishedCount = furnishableRooms.filter(r => (furnByRoom.get(r.id)?.length ?? 0) > 0).length;
  const coveragePts =
    furnishableRooms.length > 0 && floorFurn.length > 0
      ? Math.round((furnishedCount / furnishableRooms.length) * 10)
      : 0;

  let itemOverlaps = 0;
  for (const [roomId, items] of furnByRoom.entries()) {
    const nonRug = items.filter(i => i.kind !== 'area_rug');
    const rm = floor.rooms.find(r => r.id === roomId);
    for (let i = 0; i < nonRug.length; i++) {
      const a = nonRug[i]!;
      if (rm) {
        if (a.xMm < rm.x - 10 || a.xMm + a.widthMm > rm.x + rm.width + 10 || a.yMm < rm.y - 10 || a.yMm + a.depthMm > rm.y + rm.height + 10) {
          itemOverlaps++;
        }
      }
      for (let j = i + 1; j < nonRug.length; j++) {
        const b = nonRug[j]!;
        if (
          rm?.type === RoomType.Kitchen &&
          ((a.type === 'counter' && ['stove', 'sink', 'oven'].includes(b.type)) ||
            (b.type === 'counter' && ['stove', 'sink', 'oven'].includes(a.type)))
        ) {
          continue;
        }
        if (a.xMm + 20 < b.xMm + b.widthMm && a.xMm + a.widthMm > b.xMm + 20 && a.yMm + 20 < b.yMm + b.depthMm && a.yMm + a.depthMm > b.yMm + 20) {
          itemOverlaps++;
        }
      }
    }
  }
  const alignPts = floorFurn.length === 0 ? 0 : Math.max(0, 5 - itemOverlaps);
  if (floorFurn.length === 0) {
    issues.push('No interior CAD furniture fixtures placed.');
  } else if (itemOverlaps > 0) {
    issues.push(`${itemOverlaps} furniture boundary/overlap conflict(s).`);
  }
  const furnScore = Math.max(0, Math.min(15, coveragePts + alignPts));
  furnDetails.push(`${floorFurn.length} fixtures across ${furnishedCount}/${furnishableRooms.length} rooms, ${itemOverlaps} overlaps`);

  // Aggregate final honest score (extra penalty applies when fatal junk-hall, bedroom-entry, or anti-regression defects exist)
  const rawTotalBase =
    spatialScore +
    propScore +
    ventScore +
    codeScore +
    furnScore -
    (spatialHardPenalty >= 15 ? 8 : 0) -
    antiRegressionPenalty;
  let rawTotal = badBathrooms > 0 ? Math.min(88, rawTotalBase) : rawTotalBase;
  const galleryVariance = Math.max(0, ...building.floors.filter(f => f.floorUse === 'RESIDENTIAL').map(galleryDepthVarianceMm));
  if (galleryVariance > 50) {
    issues.push(`Facade gallery depths vary by ${Math.ceil(galleryVariance)} mm (allowed 50 mm).`);
    const galleryPenalty = Math.min(20, Math.ceil((galleryVariance - 50) / 100));
    rawTotal = Math.min(84, Math.max(0, rawTotal - galleryPenalty));
  }
  if (hasHabitableAspectViolation) {
    rawTotal = Math.min(72, Math.max(0, rawTotal - 25));
  }
  if (totalHabCount > 0 && ventScore <= 4) {
    rawTotal = Math.min(54, rawTotal);
  }
  const totalScore = Math.max(0, Math.min(100, Math.round(rawTotal)));

  const pillars: ArchitecturalQualityPillar[] = [
    { id: 'spatial_logic', label: 'Spatial Logic & Entry Flow', score: spatialScore, maxScore: 25, details: spatialDetails },
    { id: 'proportions', label: 'Proportions & Space Efficiency', score: propScore, maxScore: 20, details: propDetails },
    { id: 'ventilation_ducts', label: 'Daylight, Cross-Ventilation & Wet Ducts', score: ventScore, maxScore: 20, details: ventDetails },
    { id: 'code_structure_egress', label: 'Code, Circulation, Structure & Fire Egress', score: codeScore, maxScore: 20, details: codeDetails },
    { id: 'furnishing_alignment', label: 'Architectural Furnishing & Alignment', score: furnScore, maxScore: 15, details: furnDetails },
  ];

  // Build ordered, auditable formula breakdown so deductions & caps never look like arithmetic errors.
  const pillarSubtotal = spatialScore + propScore + ventScore + codeScore + furnScore;
  const deductions: ArchitecturalScoreDeduction[] = [];
  const capsApplied: ArchitecturalScoreCap[] = [];
  if (spatialHardPenalty >= 15) {
    deductions.push({ id: 'spatial_hard_penalty', label: 'Disallowed filler hall or bedroom entry penalty', points: 8 });
  }
  if (hasHabitableAspectViolation) {
    deductions.push({ id: 'anti_regression_aspect_ratio', label: 'Habitable room/bath aspect ratio > 1.85:1 penalty', points: 25 });
  }
  if (hasOversizedDuct) {
    deductions.push({ id: 'anti_regression_oversized_duct', label: 'Oversized duct/shaft > 8.0 m² penalty', points: 25 });
  }
  if (builtFloorAreaMm2 > 0 && commonCircAreaMm2 / builtFloorAreaMm2 > 0.35) {
    deductions.push({ id: 'anti_regression_common_circulation', label: 'Common circulation > 35% of gross plate penalty', points: 25 });
  }

  let track = pillarSubtotal - deductions.reduce((s, d) => s + d.points, 0);
  if (badBathrooms > 0) {
    const after = Math.min(88, track);
    capsApplied.push({
      id: 'bad_bathroom_cap',
      label: 'Bathroom proportion violation cap (max 88)',
      maxScore: 88,
      applied: after < track,
      beforeScore: track,
      afterScore: after,
    });
    track = after;
  }
  if (galleryVariance > 50) {
    const galleryPenalty = Math.min(20, Math.ceil((galleryVariance - 50) / 100));
    deductions.push({ id: 'gallery_variance', label: `Facade gallery depth variance (${Math.ceil(galleryVariance)} mm > 50 mm)`, points: galleryPenalty });
    const afterSub = Math.max(0, track - galleryPenalty);
    const afterCap = Math.min(84, afterSub);
    capsApplied.push({
      id: 'gallery_variance_cap',
      label: 'Gallery variance cap (max 84)',
      maxScore: 84,
      applied: afterCap < afterSub,
      beforeScore: afterSub,
      afterScore: afterCap,
    });
    track = afterCap;
  }
  if (hasHabitableAspectViolation) {
    deductions.push({ id: 'habitable_aspect_cap_deduction', label: 'Additional habitable aspect violation penalty', points: 25 });
    const afterSub = Math.max(0, track - 25);
    const afterCap = Math.min(72, afterSub);
    capsApplied.push({
      id: 'habitable_aspect_cap',
      label: 'Habitable aspect ratio hard cap (max 72)',
      maxScore: 72,
      applied: afterCap < afterSub,
      beforeScore: afterSub,
      afterScore: afterCap,
    });
    track = afterCap;
  }
  if (totalHabCount > 0 && ventScore <= 4) {
    const afterCap = Math.min(54, track);
    capsApplied.push({
      id: 'low_ventilation_cap',
      label: 'Severe ventilation shortfall cap (max 54)',
      maxScore: 54,
      applied: afterCap < track,
      beforeScore: track,
      afterScore: afterCap,
    });
    track = afterCap;
  }
  const finalGrade = gradeFromScore(totalScore);
  const geometryHash = (() => {
    try { return canonicalGeometryHash(building); } catch { return undefined; }
  })();
  const breakdown: ArchitecturalScoreBreakdown = {
    pillarSubtotal,
    deductions,
    capsApplied,
    finalScore: totalScore,
    grade: finalGrade,
    ruleVersion: 1,
    assessmentRevision: building.version,
    ...(geometryHash ? { geometryHash } : {}),
  };

  return {
    totalScore,
    grade: finalGrade,
    pillars,
    issues: [...new Set(issues)],
    strengths: [...new Set(strengths)],
    breakdown,
  };
}

export interface ScoreReconciliationResult {
  readonly reconciled: boolean;
  readonly pillarSubtotal: number;
  readonly authoritativeScore: number;
  readonly grade: ArchitecturalQualityScorecard['grade'];
  readonly formulaAdjusted: boolean;
  readonly discrepancyReason?: string;
}

/**
 * Reconciles a scorecard's pillar subtotal, documented deductions/caps, totalScore, and grade.
 * Intentional formula deductions/caps with a valid breakdown reconcile cleanly (`reconciled: true`),
 * whereas altered totals lacking a matching formula breakdown fail reconciliation (`reconciled: false`).
 */
export function reconcileArchitecturalScorecard(scorecard: ArchitecturalQualityScorecard): ScoreReconciliationResult {
  const pillarSubtotal = scorecard.pillars.reduce((s, p) => s + Number(p.score ?? 0), 0);
  const b = scorecard.breakdown;
  if (!b) {
    const matches = pillarSubtotal === scorecard.totalScore && gradeFromScore(pillarSubtotal) === scorecard.grade;
    return {
      reconciled: matches,
      pillarSubtotal,
      authoritativeScore: matches ? scorecard.totalScore : pillarSubtotal,
      grade: gradeFromScore(matches ? scorecard.totalScore : pillarSubtotal),
      formulaAdjusted: false,
      ...(matches ? {} : { discrepancyReason: `Reported total (${scorecard.totalScore}) differs from pillar sum (${pillarSubtotal}) without an authorized formula breakdown.` }),
    };
  }
  if (b.pillarSubtotal !== pillarSubtotal) {
    return {
      reconciled: false,
      pillarSubtotal,
      authoritativeScore: pillarSubtotal,
      grade: gradeFromScore(pillarSubtotal),
      formulaAdjusted: false,
      discrepancyReason: `Breakdown subtotal (${b.pillarSubtotal}) does not match live pillar sum (${pillarSubtotal}).`,
    };
  }
  let track = b.pillarSubtotal;
  const dedById = new Map(b.deductions.map(d => [d.id, d.points]));
  for (const preId of ['spatial_hard_penalty', 'anti_regression_aspect_ratio', 'anti_regression_oversized_duct', 'anti_regression_common_circulation']) {
    track -= dedById.get(preId) ?? 0;
  }
  const capById = new Map(b.capsApplied.map(c => [c.id, c]));
  const bathCap = capById.get('bad_bathroom_cap');
  if (bathCap) track = Math.min(bathCap.maxScore, track);
  if (dedById.has('gallery_variance')) {
    track = Math.max(0, track - dedById.get('gallery_variance')!);
    const galCap = capById.get('gallery_variance_cap');
    if (galCap) track = Math.min(galCap.maxScore, track);
  }
  if (dedById.has('habitable_aspect_cap_deduction')) {
    track = Math.max(0, track - dedById.get('habitable_aspect_cap_deduction')!);
    const habCap = capById.get('habitable_aspect_cap');
    if (habCap) track = Math.min(habCap.maxScore, track);
  }
  const ventCap = capById.get('low_ventilation_cap');
  if (ventCap) track = Math.min(ventCap.maxScore, track);
  const replayed = Math.max(0, Math.min(100, Math.round(track)));
  const expectedGrade = gradeFromScore(replayed);
  const matches = replayed === scorecard.totalScore && b.finalScore === replayed && scorecard.grade === expectedGrade && b.grade === expectedGrade;
  return {
    reconciled: matches,
    pillarSubtotal,
    authoritativeScore: matches ? replayed : pillarSubtotal,
    grade: matches ? expectedGrade : gradeFromScore(pillarSubtotal),
    formulaAdjusted: matches && replayed !== pillarSubtotal,
    ...(matches ? {} : { discrepancyReason: `Score breakdown replay (${replayed}, Grade ${expectedGrade}) disagrees with reported scorecard (${scorecard.totalScore}, Grade ${scorecard.grade}).` }),
  };
}
