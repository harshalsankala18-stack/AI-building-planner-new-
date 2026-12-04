import { activeBuildingStructuralLevelCount, activeStructuralFloors, architectureGeometryHash, structuralFloorRole, type Building } from '@ai-floor-planner/core';

export { activeBuildingStructuralLevelCount, activeStructuralFloors, architectureGeometryHash };
import type { DerivedBuildingFrame } from '../building-to-frame.js';

const r = (v: number) => Math.round(v);

export interface ArchitectureSyncReport {
  readonly architectureGeometryHash: string;
  readonly activeBuildingStructuralLevelCount: number;
  readonly structuralStoryCount: number;
  readonly storyCountDelta: number;
  readonly basementCount: number;
  readonly stiltCount: number;
  readonly typicalCount: number;
  readonly refugeCount: number;
  readonly terraceCount: number;
  readonly levels: readonly {
    readonly floorId: string;
    readonly floorName: string;
    readonly role: 'BASEMENT' | 'STILT' | 'TYPICAL' | 'REFUGE' | 'TERRACE';
    readonly architecturalHeightMm: number;
    readonly structuralTopElevationMm: number;
    readonly columnCount: number;
  }[];
  readonly synced: boolean;
}

/** Prove the structural frame matches the live architecture storey-for-storey. */
export function architectureSyncReport(building: Building, derived: DerivedBuildingFrame): ArchitectureSyncReport {
  const floors = activeStructuralFloors(building);
  const roleName = { B: 'BASEMENT', S: 'STILT', T: 'TERRACE', R: 'REFUGE', F: 'TYPICAL' } as const;
  const roles = floors.map(structuralFloorRole);
  const count = (k: string) => roles.filter(x => x === k).length;
  const archCount = activeBuildingStructuralLevelCount(building);
  const levels = floors.map((floor, i) => {
    const lvl = derived.levels[i];
    return {
      floorId: floor.id,
      floorName: floor.name,
      role: roleName[roles[i] as keyof typeof roleName],
      architecturalHeightMm: r(floor.floorHeight ?? 0),
      structuralTopElevationMm: r(lvl?.levelElevationMm ?? -1),
      columnCount: derived.columns.filter(c => c.floorIndex === i).length,
    };
  });
  // Elevation sync: each storey's top equals the running sum of architectural heights.
  let cum = 0;
  const elevationsMatch = floors.every((floor, i) => {
    cum += floor.floorHeight && floor.floorHeight > 500 ? floor.floorHeight : 3000;
    return Math.abs((derived.levels[i]?.levelElevationMm ?? -1e9) - cum) <= 1;
  });
  const delta = derived.levels.length - archCount;
  return {
    architectureGeometryHash: architectureGeometryHash(building),
    activeBuildingStructuralLevelCount: archCount,
    structuralStoryCount: derived.levels.length,
    storyCountDelta: delta,
    basementCount: count('B'),
    stiltCount: count('S'),
    typicalCount: count('F'),
    refugeCount: count('R'),
    terraceCount: count('T'),
    levels,
    synced: delta === 0 && elevationsMatch,
  };
}
