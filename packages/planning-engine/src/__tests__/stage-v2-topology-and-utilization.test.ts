import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  type Building,
  type BuildingShape,
} from '@ai-floor-planner/core';
import { evaluateArchitecturalComplianceScore } from '../compliance/architectural-compliance-score';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

function auditTopologyFromBuilding(building: Building) {
  const floor = building.floors.find(f => f.floorUse === 'RESIDENTIAL') ?? building.floors[0]!;
  const roomById = new Map(floor.rooms.map(r => [r.id, r]));
  const bedToBedDoors = floor.doors
    .filter(d => {
      if (!d.connectsRooms || d.connectsRooms.length < 2) return false;
      const r0 = roomById.get(d.connectsRooms[0]!);
      const r1 = roomById.get(d.connectsRooms[1]!);
      return r0?.type === RoomType.Bedroom && r1?.type === RoomType.Bedroom;
    })
    .map(d => `${d.connectsRooms[0]}<->${d.connectsRooms[1]}`);

  const isolatedBedrooms: string[] = [];
  for (const unit of floor.apartmentUnits ?? []) {
    const unitRooms = floor.rooms.filter(r => r.unitId === unit.id);
    const seed =
      floor.doors
        .filter(
          d =>
            (d.category === 'main_entry_single' || d.category === 'main_entry_double') &&
            d.connectsRooms.some(id => unitRooms.some(ur => ur.id === id)),
        )
        .flatMap(d => d.connectsRooms)
        .find(id => unitRooms.some(ur => ur.id === id)) ??
      unitRooms.find(r => r.type === RoomType.Living)?.id;
    if (!seed) continue;

    const visited = new Set<string>([seed]);
    const queue = [seed];
    while (queue.length > 0) {
      const curId = queue.shift()!;
      const curRoom = roomById.get(curId);
      if (!curRoom) continue;
      if (
        curRoom.type === RoomType.Bedroom ||
        curRoom.type === RoomType.Study ||
        curRoom.type === RoomType.Bathroom
      ) {
        continue;
      }
      for (const d of floor.doors) {
        if (!d.connectsRooms.includes(curId)) continue;
        for (const nextId of d.connectsRooms) {
          if (nextId === curId || visited.has(nextId)) continue;
          const nextRm = roomById.get(nextId);
          if (!nextRm || nextRm.unitId !== unit.id) continue;
          visited.add(nextId);
          queue.push(nextId);
        }
      }
    }
    for (const bed of unitRooms.filter(r => r.type === RoomType.Bedroom)) {
      if (!visited.has(bed.id)) isolatedBedrooms.push(`${unit.id}:${bed.name}`);
    }
  }
  return { bedToBedDoors, isolatedBedrooms };
}

describe('Stage V2: Zero Bedroom-Through-Bedroom Topology & Buildable Plot Utilization', () => {
  it('fills >= 84% of a 24x30m medium plot with compact core and zero bedroom-in-bedroom doors', () => {
    const res = solveMultiSheetApartmentProject({
      projectName: 'Medium 24x30 Tower',
      plotWidthMm: 24000,
      plotDepthMm: 30000,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.North],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 4,
      flatsPerFloor: 4,
      buildingShape: 'rectangular',
      units: [1, 2, 3, 4].map(unitIndex => ({
        unitIndex,
        bhkType: '2BHK',
        hasUtilityBalcony: true,
      })),
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      parkingMode: 'STILT_ONLY',
    });

    const fl = res.building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const comp = evaluateArchitecturalComplianceScore(res.building);
    const topo = auditTopologyFromBuilding(res.building);
    const xs = fl.boundary.points.map(p => p.x);
    const ys = fl.boundary.points.map(p => p.y);
    const envW = Math.max(...xs) - Math.min(...xs);
    const envH = Math.max(...ys) - Math.min(...ys);
    const permW = 24000 - 4000;
    const permH = 30000 - 5000;
    const utilPct = ((envW * envH) / (permW * permH)) * 100;

    expect(topo.bedToBedDoors).toEqual([]);
    expect(topo.isolatedBedrooms).toEqual([]);
    expect(comp.redConflictCount).toBe(0);
    expect(utilPct).toBeGreaterThanOrEqual(84);
  });

  const matrixCases: Array<{ shape: BuildingShape; bhks: Array<'2BHK' | '3BHK'> }> = [
    { shape: 'rectangular', bhks: ['3BHK', '3BHK', '3BHK', '3BHK'] },
    { shape: 'h_shape', bhks: ['2BHK', '2BHK', '3BHK', '3BHK'] },
    { shape: 'cruciform_plus', bhks: ['3BHK', '3BHK', '3BHK', '3BHK'] },
    { shape: 'curved_arc', bhks: ['3BHK', '3BHK', '3BHK', '3BHK'] },
  ];

  it.each(matrixCases)(
    'maintains zero bed-in-bed, >= 84% setback fill & >= 3000mm beds for $shape ($bhks)',
    ({ shape, bhks }) => {
      const res = solveMultiSheetApartmentProject({
        projectName: `V2_${shape}`,
        plotWidthMm: 46000,
        plotDepthMm: 35000,
        roadWidthMm: 12000,
        roadAccessSides: [Direction.North],
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        jurisdiction: 'pune_pmc',
        verticalStackType: 'STILT_PLUS_N',
        numTypicalFloors: 4,
        flatsPerFloor: 4,
        buildingShape: shape,
        units: bhks.map((bhk, idx) => ({
          unitIndex: idx + 1,
          bhkType: bhk,
          hasUtilityBalcony: true,
        })),
        siteAmenities: DEFAULT_SITE_AMENITIES,
        stiltAmenities: DEFAULT_STILT_AMENITIES,
        terraceAmenities: DEFAULT_TERRACE_AMENITIES,
        parkingMode: 'STILT_ONLY',
      });

      const fl = res.building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
      const comp = evaluateArchitecturalComplianceScore(res.building);
      const topo = auditTopologyFromBuilding(res.building);
      const xs = fl.boundary.points.map(p => p.x);
      const ys = fl.boundary.points.map(p => p.y);
      const envW = Math.max(...xs) - Math.min(...xs);
      const envH = Math.max(...ys) - Math.min(...ys);
      const utilPct = ((envW * envH) / ((46000 - 4000) * (35000 - 5000))) * 100;
      const minBedW = Math.min(
        ...fl.rooms.filter(r => r.type === RoomType.Bedroom).map(r => Math.min(r.width, r.height)),
      );

      expect(topo.bedToBedDoors).toEqual([]);
      expect(topo.isolatedBedrooms).toEqual([]);
      expect(comp.redConflictCount).toBe(0);
      expect(utilPct).toBeGreaterThanOrEqual(84);
      expect(minBedW).toBeGreaterThanOrEqual(3000);
    },
  );
});
