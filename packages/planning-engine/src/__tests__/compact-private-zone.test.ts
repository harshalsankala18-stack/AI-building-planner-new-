import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { measureWindowAdjacency, orientedDimensions, polygonArea } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

const config: MultiSheetApartmentConfig = {
  plotWidthMm: 48000, plotDepthMm: 54000, roadWidthMm: 12000,
  setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
  lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  roadAccessSides: [Direction.North], jurisdiction: 'generic_maharashtra',
  verticalStackType: 'STILT_PLUS_N', numTypicalFloors: 4, flatsPerFloor: 4,
  parkingMode: 'STILT_ONLY', areaMode: 'auto_built_up',
  interFlatOtsMode: 'compact_ots', flatOrientationMode: 'opposite_mirror',
  balconyGeometry: 'straight', includeStudyRoom: false, includeSeparateDining: false,
  siteAmenities: DEFAULT_SITE_AMENITIES, stiltAmenities: DEFAULT_STILT_AMENITIES,
  terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  units: [1, 2, 3, 4].map(unitIndex => ({
    unitIndex, bhkType: unitIndex <= 2 ? '2BHK' : '3BHK', hasUtilityBalcony: true,
  })),
};

describe('Combined living and dining with short private circulation', () => {
  for (const bhkType of ['2BHK', '3BHK'] as const) {
    it(`preserves the passage opening in mirrored rectangular ${bhkType} bays`, () => {
      const { building } = solveMultiSheetApartmentProject({
        ...config, buildingShape: 'rectangular',
        units: config.units!.map(u => ({ ...u, bhkType })),
      });
      const floor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
      expect(floor.apartmentUnits).toHaveLength(4);
      for (const unit of floor.apartmentUnits!) {
        const rooms = floor.rooms.filter(r => r.unitId === unit.id);
        const living = rooms.find(r => r.type === RoomType.Living)!;
        const hall = rooms.find(r => r.type === RoomType.Corridor)!;
        const door = floor.doors.find(d => d.connectsRooms.includes(living.id) && d.connectsRooms.includes(hall.id));
        expect(door?.width, unit.id).toBeGreaterThanOrEqual(800);
      }
    }, 60000);
  }

  it('fits the shorter T plot without reverting to a narrow living room', () => {
    const { building } = solveMultiSheetApartmentProject({
      ...config, buildingShape: 't_shape', plotWidthMm: 38000, plotDepthMm: 42000,
    });
    const floor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const living = floor.rooms.filter(r => r.unitId && r.type === RoomType.Living);
    expect(living).toHaveLength(4);
    for (const room of living) {
      const { longDim, shortDim } = orientedDimensions(room.boundary);
      expect(longDim / shortDim).toBeLessThanOrEqual(1.85);
    }
  }, 60000);

  for (const shape of ['t_shape', 'rectangular'] as const) {
    it(`keeps rooms usable and accessible on every ${shape} level`, () => {
      const result = solveMultiSheetApartmentProject({ ...config, buildingShape: shape });
      expect(result.validationReport?.isValid).toBe(true);
      const levels = result.building.floors.filter(f => f.floorUse === 'RESIDENTIAL');
      expect(levels).toHaveLength(4);
      for (const f of levels) {
        expect(f.apartmentUnits).toHaveLength(4);
        for (const u of f.apartmentUnits!) {
          const rooms = f.rooms.filter(r => r.unitId === u.id);
          const beds = rooms.filter(r => r.type === RoomType.Bedroom);
          const baths = rooms.filter(r => r.type === RoomType.Bathroom);
          const living = rooms.filter(r => r.type === RoomType.Living);
          const kitchens = rooms.filter(r => r.type === RoomType.Kitchen);
          const circulation = rooms.filter(r => r.type === RoomType.Corridor || r.type === RoomType.Foyer);
          const two = u.unitType === '2BHK';
          expect(beds).toHaveLength(two ? 2 : 3);
          expect(baths).toHaveLength(two ? 2 : 3);
          expect(living).toHaveLength(1);
          expect(kitchens).toHaveLength(1);
          // Size actual windows independently from the sliding door.
          const windows = measureWindowAdjacency(f, living[0]!);
          expect(windows.invalid).toHaveLength(0);
          expect(windows.areaMm2).toBeGreaterThanOrEqual(0.10 * polygonArea(living[0]!.boundary));
          if (!two) {
            const hall = circulation.find(r => r.type === RoomType.Corridor)!;
            const entry = (id: string) => f.doors.find(d =>
              d.connectsRooms.includes(hall.id) && d.connectsRooms.includes(id))!.position;
            const start = entry(living[0]!.id);
            const end = entry(beds.find(r => r.id.endsWith('__bed_3'))!.id);
            expect(Math.hypot(start.x - end.x, start.y - end.y), u.id).toBeLessThan(2300);
          }
          if (shape === 't_shape') {
            const kitchen = kitchens[0]!;
            const glass = f.windows.filter(w => w.roomId === kitchen.id)
              .reduce((sum, w) => sum + w.width * w.height, 0);
            expect(glass / polygonArea(kitchen.boundary), kitchen.id).toBeGreaterThanOrEqual(0.075);
          }
          // Each limit is below the original private passage area for this
          // fixture. Measure actual L-shaped polygons, including any foyer.
          const maxSqFt = shape === 't_shape' ? (two ? 62 : 74) : (two ? 30 : 71);
          const passage = circulation.reduce((sum, r) => sum + polygonArea(r.boundary), 0);
          expect(passage / 92903.04, u.id).toBeLessThan(maxSqFt);
          for (const room of [...living, ...kitchens, ...beds, ...baths]) {
            const { shortDim, longDim } = orientedDimensions(room.boundary);
            expect(longDim / shortDim, room.id).toBeLessThanOrEqual(1.85);
            if (room.type === RoomType.Bedroom) expect(shortDim).toBeGreaterThanOrEqual(3000);
            if (room.type === RoomType.Bathroom) expect(longDim).toBeLessThanOrEqual(3200);
          }
          // Walk from the living room using only shared circulation. No
          // bedroom, kitchen or attached bath may serve as a through-route.
          const reaches = (a: string, b: string, min: number) => f.doors.some(d =>
            d.width >= min && d.connectsRooms.includes(a) && d.connectsRooms.includes(b) &&
            f.walls.some(w => w.id === d.wallId && w.roomIds.includes(a) && w.roomIds.includes(b)));
          const publicIds = new Set(living.map(r => r.id));
          for (let count = -1; count !== publicIds.size;) {
            count = publicIds.size;
            for (const r of circulation) {
              if (!publicIds.has(r.id) && [...publicIds].some(id => reaches(id, r.id, 800))) publicIds.add(r.id);
            }
          }
          for (const bed of beds) {
            expect([...publicIds].some(id => reaches(id, bed.id, 800)), bed.id).toBe(true);
          }
          let common = 0;
          for (const bath of baths) {
            const shared = [...publicIds].some(id => reaches(id, bath.id, 700));
            const owners = beds.filter(b => reaches(b.id, bath.id, 700));
            expect(owners).toHaveLength(shared ? 0 : 1);
            if (shared) common++;
          }
          expect(common).toBeGreaterThan(0);
        }
      }
    }, 60000);
  }
});
