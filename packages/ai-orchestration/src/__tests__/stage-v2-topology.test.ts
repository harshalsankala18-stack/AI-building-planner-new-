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
import {
  evaluateArchitecturalComplianceScore,
  solveMultiSheetApartmentProject,
} from '@ai-floor-planner/planning-engine';
import { synthesizeCanonicalBuilding } from '../apartment/canonical-synthesizer';

function auditBedroomIndependence(building: Building) {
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

  const units = floor.apartmentUnits ?? [];
  const isolatedBedrooms: string[] = [];

  for (const unit of units) {
    const unitRooms = floor.rooms.filter(r => r.unitId === unit.id);
    const entryRoomIds = floor.doors
      .filter(
        d =>
          (d.category === 'main_entry_single' || d.category === 'main_entry_double') &&
          d.connectsRooms.some(id => unitRooms.some(ur => ur.id === id)),
      )
      .flatMap(d => d.connectsRooms)
      .filter(id => unitRooms.some(ur => ur.id === id));

    const publicSeed =
      entryRoomIds[0] ??
      unitRooms.find(r => r.type === RoomType.Living)?.id ??
      unitRooms.find(r => r.type === RoomType.Dining)?.id;

    if (!publicSeed) continue;

    // BFS strictly without traversing out of Bedroom / Study / Bathroom
    const visited = new Set<string>([publicSeed]);
    const queue = [publicSeed];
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
      if (!visited.has(bed.id)) {
        isolatedBedrooms.push(`${unit.id}:${bed.name}`);
      }
    }
  }

  return { bedToBedDoors, isolatedBedrooms };
}

describe('Stage V2 Diagnostic: 7 Shapes x 2BHK/3BHK/Mixed Topology & Utilization', () => {
  const shapes: BuildingShape[] = [
    'rectangular',
    'h_shape',
    'u_shape',
    't_shape',
    'l_shape',
    'cruciform_plus',
    'curved_arc',
  ];

  const programs: Array<{ label: string; bhks: Array<'2BHK' | '3BHK'> }> = [
    { label: '4x2BHK', bhks: ['2BHK', '2BHK', '2BHK', '2BHK'] },
    { label: '4x3BHK', bhks: ['3BHK', '3BHK', '3BHK', '3BHK'] },
    { label: 'Mixed_2+3', bhks: ['2BHK', '2BHK', '3BHK', '3BHK'] },
  ];

  for (const shape of shapes) {
    it(`audits ${shape} across 4x2BHK, 4x3BHK, Mixed_2+3`, () => {
      const failures: string[] = [];
      for (const prog of programs) {
        const t0 = Date.now();
        const res = solveMultiSheetApartmentProject({
          projectName: `${shape}_${prog.label}`,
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
          units: prog.bhks.map((bhk, idx) => ({
            unitIndex: idx + 1,
            bhkType: bhk,
            hasUtilityBalcony: true,
          })),
          siteAmenities: DEFAULT_SITE_AMENITIES,
          stiltAmenities: DEFAULT_STILT_AMENITIES,
          terraceAmenities: DEFAULT_TERRACE_AMENITIES,
          parkingMode: 'STILT_ONLY',
        });
        const building = synthesizeCanonicalBuilding(res.building);
        const fl = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
        const comp = evaluateArchitecturalComplianceScore(building);
        const topo = auditBedroomIndependence(building);
        const xs = fl.boundary.points.map(p => p.x);
        const ys = fl.boundary.points.map(p => p.y);
        const envW = Math.max(...xs) - Math.min(...xs);
        const envH = Math.max(...ys) - Math.min(...ys);
        const permW = 46000 - 4000;
        const permH = 35000 - 5000;
        const utilPct = Math.round(((envW * envH) / (permW * permH)) * 100);
        const bedWidths = fl.rooms
          .filter(r => r.type === RoomType.Bedroom)
          .map(r => Math.min(r.width, r.height));
        const minBedW = Math.min(...bedWidths);
        const dt = Date.now() - t0;
        console.log(
          `[V2] ${shape}/${prog.label} (${dt}ms) util=${utilPct}% minBedW=${minBedW}mm score=${comp.score} red=${comp.redConflictCount} bedToBed=${topo.bedToBedDoors.length} isolated=${topo.isolatedBedrooms.length}`,
        );
        if (
          topo.bedToBedDoors.length > 0 ||
          topo.isolatedBedrooms.length > 0 ||
          comp.redConflictCount > 0 ||
          utilPct < 84 ||
          minBedW < 3000
        ) {
          failures.push(
            `${shape}/${prog.label}: util=${utilPct}% minBedW=${minBedW}mm score=${comp.score} red=${comp.redConflictCount} bedToBed=[${topo.bedToBedDoors.join(',')}] isolated=[${topo.isolatedBedrooms.join(',')}] msgs=[${comp.violations.slice(0, 3).map(v => v.message).join(' | ')}]`,
          );
        }
      }
      if (failures.length > 0) {
        console.log(`DIAGNOSTIC FAILURES (${shape}):\n` + failures.join('\n'));
      }
      expect(failures).toEqual([]);
    });
  }
});
