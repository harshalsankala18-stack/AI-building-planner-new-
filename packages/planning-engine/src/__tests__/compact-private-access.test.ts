import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES,
  Direction, RoomType, type BuildingShape, type Floor, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { measureWindowAdjacency, polygonArea } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject as solve } from '../apartment/multi-sheet-apartment-solver';
import { evaluateDesign } from '../diagnostics/design-evaluator';
import { evaluateArchitecturalComplianceScore } from '../compliance/architectural-compliance-score';

const shapes: BuildingShape[] = [
  'rectangular', 'h_shape', 'u_shape', 't_shape', 'l_shape', 'cruciform_plus', 'curved_arc',
  'triangle_wedge', 'y_shape_triwing', 'c_shape_courtyard', 'o_shape_donut', 'butterfly_pinwheel', 's_shape_serpentine',
];

// Minimum existing sit-outs per flat, in unit order. In particular the
// first two cruciform flats have outdoor rooms, the inner two do not.
const balconies: Partial<Record<BuildingShape, number[]>> = {
  rectangular: [3,2,2,2], h_shape: [2,2,1,1], u_shape: [3,3,2,2], t_shape: [1,1,2,2],
  l_shape: [3,3,1,1], cruciform_plus: [1,1,0,0], curved_arc: [3,2,2,1],
  triangle_wedge: [1,1,1,1], y_shape_triwing: [2,2,1,1], c_shape_courtyard: [3,3,1,1],
  o_shape_donut: [1,1,1,1], butterfly_pinwheel: [2,1,1,1], s_shape_serpentine: [1,1,1,1],
};

function config(buildingShape: BuildingShape): MultiSheetApartmentConfig {
  return {
    projectName: 'Private circulation', buildingShape, plotWidthMm: 48000, plotDepthMm: 54000,
    roadWidthMm: 12000, roadAccessSides: [Direction.North], jurisdiction: 'pune_pmc',
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', verticalStackType: 'STILT_PLUS_N',
    numTypicalFloors: 4, flatsPerFloor: 4, parkingMode: 'STILT_ONLY',
    units: [1,2,3,4].map(unitIndex => ({ unitIndex, bhkType: unitIndex < 3 ? '2BHK' : '3BHK', hasUtilityBalcony: true })),
    siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES, terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    areaMode: 'auto_built_up', includeSeparateDining: false, includeStudyRoom: false,
    interFlatOtsMode: 'compact_ots', flatOrientationMode: 'opposite_mirror', balconyGeometry: 'straight',
  };
}

// A generic reachability check can pass even if the route crosses a balcony,
// en-suite, kitchen or another bedroom. Traverse only the flat's social rooms.
function checkDoors(floor: Floor, unitId: string, count: number) {
  const rooms = floor.rooms.filter(r => r.unitId === unitId);
  const adjacent = (id: string, minWidth: number) => floor.doors
    .filter(d => d.width >= minWidth - 0.001 && d.connectsRooms.includes(id))
    .flatMap(d => rooms.filter(r => r.id !== id && d.connectsRooms.includes(r.id)));
  const social = new Set([RoomType.Living, RoomType.Dining, RoomType.Foyer, RoomType.Corridor]);
  const queue = rooms.filter(r => r.type === RoomType.Living);
  const seen = new Set<string>();
  for (const r of queue) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    queue.push(...adjacent(r.id, 800).filter(n => social.has(n.type)));
  }
  const bedrooms = rooms.filter(r => r.type === RoomType.Bedroom);
  expect(bedrooms).toHaveLength(count);
  for (const r of bedrooms) {
    const neighbours = adjacent(r.id, 800);
    expect(neighbours.some(n => seen.has(n.id)), r.id).toBe(true);
    expect(neighbours.some(n => n.type === RoomType.Bedroom), r.id).toBe(false);
  }
  let shared = 0;
  for (const bath of rooms.filter(r => r.type === RoomType.Bathroom)) {
    const doors = adjacent(bath.id, 700);
    const owners = doors.filter(n => n.type === RoomType.Bedroom);
    if (doors.some(n => seen.has(n.id))) {
      expect(owners, bath.id).toHaveLength(0);
      shared++;
    } else {
      expect(owners, bath.id).toHaveLength(1);
    }
  }
  expect(shared, unitId).toBeGreaterThan(0);
  return rooms.filter(r => r.type === RoomType.Corridor || r.type === RoomType.Foyer)
    .reduce((total, r) => total + polygonArea(r.boundary), 0);
}

describe('2D bedroom and washroom access', () => {
  it.each(shapes)('%s maintains private routes across the mixed residential stack', shape => {
    const input = config(shape);
    const { building } = solve(input);
    const floors = building.floors.filter(f => f.floorUse === 'RESIDENTIAL');
    expect(floors).toHaveLength(4);
    expect(evaluateArchitecturalComplianceScore(building, { config: input }).redConflictCount).toBe(0);
    for (const floor of floors) {
      expect(floor.apartmentUnits).toHaveLength(4);
      if (shape === 't_shape' || shape === 'rectangular') {
        const dualAspect = floor.rooms.filter(r => r.type === RoomType.Bedroom && r.ventilation?.crossVentilated);
        expect(dualAspect.length).toBeGreaterThanOrEqual(4);
      }
      for (const [index, unit] of floor.apartmentUnits!.entries()) {
        const area = checkDoors(floor, unit.id, Number(unit.unitType[0]));
        const rooms = floor.rooms.filter(r => r.unitId === unit.id);
        const ofType = (type: RoomType) => rooms.filter(r => r.type === type);
        const decks = ofType(RoomType.Balcony), utilities = ofType(RoomType.Utility), prayer = ofType(RoomType.Pooja);
        expect(decks.length, unit.id).toBeGreaterThanOrEqual(balconies[shape]![index]!);
        expect(utilities.length).toBeGreaterThanOrEqual(shape === 'cruciform_plus' && index >= 2 ? 0 : 1);
        if (shape === 'rectangular' && index >= 2) {
          expect(polygonArea(utilities[0]!.boundary)).toBeGreaterThanOrEqual(3020 * 1430);
        }
        if (shape === 't_shape' && index >= 2) expect(prayer).toHaveLength(1);
        for (const r of [...decks, ...utilities, ...prayer]) {
          const from = r.type === RoomType.Utility ? [RoomType.Kitchen] :
            r.type === RoomType.Pooja ? [RoomType.Living] : [RoomType.Living, RoomType.Bedroom];
          expect(floor.doors.some(d => d.width >= 750 && d.connectsRooms.includes(r.id) &&
            rooms.some(n => from.includes(n.type) && d.connectsRooms.includes(n.id)) &&
            floor.walls.some(w => w.id === d.wallId && d.connectsRooms.every(id => w.roomIds.includes(id)))), r.id).toBe(true);
        }
        for (const bed of ofType(RoomType.Bedroom)) {
          const glazing = floor.windows.filter(w => w.roomId === bed.id && w.type !== 'fixed')
            .reduce((sum, w) => sum + w.width * w.height, 0);
          expect(glazing, bed.id).toBeGreaterThanOrEqual(polygonArea(bed.boundary) * 0.10);
          // An extra opening to the access gallery cannot substitute for
          // the independent facade window, including on angled wings.
          const measured = measureWindowAdjacency(floor, bed);
          if (shape !== 's_shape_serpentine' || !measured.invalid.length) {
            expect(measured.areaMm2, bed.id).toBeGreaterThanOrEqual(0.10 * polygonArea(bed.boundary));
            continue;
          }
          // The serpentine return faces an open garden court. Check the
          // physical neighbour separately, leaving regulatory status alone.
          for (const id of measured.invalid) {
            const window = floor.windows.find(w => w.id === id)!;
            const wall = floor.walls.find(w => w.id === window.wallId)!;
            expect(wall.roomIds).toContain(bed.id);
            expect(floor.rooms.some(r => wall.roomIds.includes(r.id) &&
              r.openToSky && r.architecturalRole === 'OPEN_TO_SKY_VOID'), bed.id).toBe(true);
          }
        }
        if (shape === 's_shape_serpentine' && unit.unitType === '3BHK') expect(area).toBeLessThan(5.5e6);
        if (shape === 'y_shape_triwing' && unit.unitType === '3BHK') {
          expect(area).toBeLessThan(9e6);
          for (const room of floor.rooms.filter(r => r.unitId === unit.id && r.type === RoomType.Bathroom))
            expect(polygonArea(room.boundary)).toBeLessThan(9e6);
        }
      }
    }
  }, 60000);

  it.each(['butterfly_pinwheel', 'o_shape_donut', 's_shape_serpentine'] as const)(
    '%s provides usable daylight openings on each residential floor', shape => {
      const input = config(shape);
      const { building } = solve({ ...input, jurisdiction: 'generic_maharashtra' });
      const floors = building.floors.filter(f => f.floorUse === 'RESIDENTIAL');
      expect(floors).toHaveLength(4);
      for (const floor of floors) {
        const bedrooms = floor.rooms.filter(r => r.type === RoomType.Bedroom);
        expect(bedrooms).toHaveLength(10);
        const dual = bedrooms.filter(r => r.ventilation?.crossVentilated);
        expect(dual.length).toBeGreaterThanOrEqual(
          shape === 's_shape_serpentine' ? 4 : shape === 'butterfly_pinwheel' ? 3 : 2);
        for (const r of bedrooms) {
          const windows = floor.windows.filter(w => w.roomId === r.id && w.operabilityType === 'casement');
          const area = windows.reduce((total, w) => total + w.width * w.height, 0);
          if (shape !== 'butterfly_pinwheel') {
            const minRatio = shape === 's_shape_serpentine' ? 0.20 : 0.15;
            expect(area, r.id).toBeGreaterThanOrEqual(minRatio * polygonArea(r.boundary));
            expect(area, r.id).toBeLessThanOrEqual(0.25 * polygonArea(r.boundary));
          }
          if (shape === 'o_shape_donut') {
            expect(measureWindowAdjacency(floor, r).areaMm2, r.id).toBeGreaterThanOrEqual(0.15 * polygonArea(r.boundary));
          }
          if (shape === 's_shape_serpentine' && dual.includes(r)) {
            expect(windows).toHaveLength(2);
            const walls = windows.map(w => floor.walls.find(h => h.id === w.wallId)!);
            expect(walls.some(w => w.wallUse === 'EXTERNAL' && w.roomIds.length === 1)).toBe(true);
            expect(walls.some(w => floor.rooms.some(n => w.roomIds.includes(n.id) && n.openToSky &&
              n.architecturalRole === 'OPEN_TO_SKY_VOID' && n.tags.includes('courtyard:wing')))).toBe(true);
          }
        }
        if (shape !== 'butterfly_pinwheel') continue;
        const halls = floor.rooms.filter(r => r.type === RoomType.Living);
        const baths = floor.rooms.filter(r => r.type === RoomType.Bathroom);
        expect(halls).toHaveLength(4);
        expect(baths).toHaveLength(9);
        for (const r of [...halls, ...baths]) {
          const required = r.type === RoomType.Living ? polygonArea(r.boundary) * 0.10 : 300000;
          expect(measureWindowAdjacency(floor, r).areaMm2, r.id).toBeGreaterThanOrEqual(required);
          expect(r.ventilation?.meetsOpeningTargets, r.id).toBe(true);
        }
        const hall = halls.find(r => r.unitId === 'flat_03')!;
        const deck = floor.rooms.find(r => r.unitId === hall.unitId && r.type === RoomType.Balcony)!;
        expect(polygonArea(deck.boundary)).toBeGreaterThanOrEqual(1450 * 1500);
        expect(floor.doors.some(d => d.width >= 1150 && d.connectsRooms.includes(hall.id) &&
          d.connectsRooms.includes(deck.id))).toBe(true);
        expect(floor.windows.some(w => w.roomId === hall.id && floor.walls.some(h =>
          h.id === w.wallId && h.wallUse === 'EXTERNAL' && h.roomIds.length === 1))).toBe(true);
      }
    }, 60000);

  it.each([['l_shape', '3BHK'], ['s_shape_serpentine', '2BHK'], ['y_shape_triwing', '3BHK'],
    ['cruciform_plus', '3BHK'], ['o_shape_donut', '2BHK']] as const)(
    'keeps unsized %s %s bedrooms accessible without crossing a kitchen', (shape, bhkType) => {
      const base = config(shape);
      const input = { ...base, plotWidthMm: 50000, plotDepthMm: 52000, numTypicalFloors: 3,
        areaMode: undefined, includeSeparateDining: undefined, includeStudyRoom: undefined,
        interFlatOtsMode: undefined, flatOrientationMode: undefined, balconyGeometry: undefined,
        units: base.units!.map(u => ({ ...u, bhkType })) };
      const { building } = solve(input);
      expect(evaluateArchitecturalComplianceScore(building, { config: input }).redConflictCount).toBe(0);
      for (const f of building.floors.filter(f => f.floorUse === 'RESIDENTIAL')) {
        expect(f.apartmentUnits).toHaveLength(4);
        for (const u of f.apartmentUnits!) checkDoors(f, u.id, Number(bhkType[0]));
      }
    }, 60000);

  it('rejects occupied rooms outside the footprint and open voids outside the envelope', () => {
    const { building } = solve(config('t_shape'));
    const floor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const recess = floor.rooms.find(r => r.tags.includes('recess:perimeter'))!;
    expect(recess.spaceUse).toBe('VOID');
    const outside = () => evaluateDesign(building).warnings.some(w =>
      w.code === 'GEOMETRY_OUT_OF_BOUNDS' && w.affectedEntityIds?.includes(recess.id));
    expect(outside()).toBe(false);
    const saved = { ...recess };
    Object.assign(recess, { spaceUse: 'UNIT', architecturalRole: undefined });
    expect(outside()).toBe(true);
    Object.assign(recess, saved, { boundary: { points: saved.boundary.points.map(p => ({ ...p, x: p.x + 100000 })) } });
    expect(outside()).toBe(true);
  }, 60000);

  it('keeps both 850 sq ft targets exact with a compact bedroom approach', () => {
    const base = config('rectangular');
    const { building } = solve({ ...base, areaMode: 'specified_unit_areas', areaContractVersion: 1,
      numTypicalFloors: 1, flatsPerFloor: 2, structuralLayoutMode: 'DEFERRED',
      units: base.units!.slice(0, 2).map(u => ({ ...u, areaId: 'flat-' + u.unitIndex, targetCarpetSqFt: 850 })) });
    expect(building.metadata.areaAssessment!.rows.map(row => row.measuredMm2.targetCarpetSqFt))
      .toEqual([78_967_584, 78_967_584]);
    const floor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    for (const unit of floor.apartmentUnits!) {
      const passages = floor.rooms.filter(r => r.unitId === unit.id && r.type === RoomType.Corridor);
      expect(passages).toHaveLength(1);
      expect(Math.min(passages[0]!.height, passages[0]!.width)).toBe(1500);
      expect(checkDoors(floor, unit.id, 2)).toBeLessThan(8e6);
    }
  }, 60000);
});
