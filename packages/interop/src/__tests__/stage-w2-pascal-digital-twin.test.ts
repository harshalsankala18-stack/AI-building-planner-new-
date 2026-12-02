import { describe, it, expect } from 'vitest';
import {
  FLOOR_ELEVATION_LAYERS_M,
  FLOOR_ELEVATION_SEPARATION_MM,
  canonicalToPascal,
} from '../pascal/canonical-to-pascal.js';
import {
  evaluateSemanticBuildingQuery,
  parseSemanticBuildingQuery,
} from '../pascal/semantic-query-engine.js';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';

describe('Stage W2 Pascal Digital Twin Hierarchy & Semantic Engine', () => {
  it('enforces >= 10mm vertical separation across sub-slab, wet tile, room finish, and rug layers', () => {
    expect(FLOOR_ELEVATION_SEPARATION_MM).toBeGreaterThanOrEqual(10);
    expect(FLOOR_ELEVATION_LAYERS_M.subSlab).toBeLessThan(0);
    expect(FLOOR_ELEVATION_LAYERS_M.wetTile - FLOOR_ELEVATION_LAYERS_M.subSlab).toBeGreaterThanOrEqual(0.01);
    expect(FLOOR_ELEVATION_LAYERS_M.roomFinish - FLOOR_ELEVATION_LAYERS_M.wetTile).toBeGreaterThanOrEqual(0.01);
    expect(FLOOR_ELEVATION_LAYERS_M.rug - FLOOR_ELEVATION_LAYERS_M.roomFinish).toBeGreaterThanOrEqual(0.01);

    const building = createMockCanonicalBuilding();
    const { scene } = canonicalToPascal(building);
    const slabs = Object.values(scene.nodes).filter((n: any) => n?.type === 'slab') as any[];
    expect(slabs.length).toBeGreaterThan(0);
    for (const slab of slabs) {
      expect(slab.elevation).toBe(FLOOR_ELEVATION_LAYERS_M.subSlab);
    }
  });

  it('groups rooms, walls, openings, and furniture into Flat units inside Level & Building metadata', () => {
    const base = createMockCanonicalBuilding();
    const floor0 = base.floors[0]!;
    const buildingWithUnits = {
      ...base,
      floors: [
        {
          ...floor0,
          rooms: floor0.rooms.map((r, idx) => ({
            ...r,
            unitId: idx < Math.ceil(floor0.rooms.length / 2) ? 'unit_101' : 'unit_102',
          })),
        },
      ],
    };

    const { scene } = canonicalToPascal(buildingWithUnits);
    const bldgNode = Object.values(scene.nodes).find((n: any) => n?.type === 'building') as any;
    const lvlNode = Object.values(scene.nodes).find((n: any) => n?.type === 'level') as any;

    expect(Array.isArray(bldgNode?.metadata?.units)).toBe(true);
    expect(bldgNode.metadata.units.length).toBe(2);
    expect(lvlNode?.metadata?.units?.length).toBe(2);
    expect(bldgNode.metadata.floorElevationSeparationMm).toBe(FLOOR_ELEVATION_SEPARATION_MM);

    const zones = Object.values(scene.nodes).filter((n: any) => n?.type === 'zone') as any[];
    expect(zones.some((z) => z.metadata?.unitId === 'unit_101')).toBe(true);
    expect(zones.some((z) => z.metadata?.unitId === 'unit_102')).toBe(true);
  });

  it('parses and evaluates all 6 semantic building queries deterministically in < 15ms', () => {
    const base = createMockCanonicalBuilding();
    const floor0 = base.floors[0]!;
    const lastRoom = floor0.rooms[0]!;
    const building = {
      ...base,
      floors: [
        {
          ...floor0,
          rooms: [
            ...floor0.rooms,
            {
              ...lastRoom,
              id: 'room-kitchen-w2',
              type: 'kitchen' as any,
              name: 'Open Kitchen',
              x: 15000,
              y: 5000,
              width: 4000,
              height: 4000,
              boundary: {
                points: [
                  { x: 15000, y: 5000 },
                  { x: 19000, y: 5000 },
                  { x: 19000, y: 9000 },
                  { x: 15000, y: 9000 },
                ],
              },
            },
            {
              ...lastRoom,
              id: 'room-bath-w2',
              type: 'bathroom' as any,
              name: 'Bathroom 1',
              x: 15000,
              y: 9000,
              width: 3000,
              height: 2500,
              boundary: {
                points: [
                  { x: 15000, y: 9000 },
                  { x: 18000, y: 9000 },
                  { x: 18000, y: 11500 },
                  { x: 15000, y: 11500 },
                ],
              },
            },
          ],
        },
      ],
    };
    const { scene } = canonicalToPascal(building);
    const levelNode = Object.values(scene.nodes).find((n: any) => n?.type === 'level') as any;

    const queries = [
      'Show South Windows',
      'Toggle Kitchen Lights',
      'Show HVAC System',
      'Show Plumbing Wet Zones',
      'Show Wi-Fi Coverage',
      'Show Sunlight & Solar Gain',
      'Clear',
    ] as const;

    for (const q of queries) {
      const parsed = parseSemanticBuildingQuery(q);
      expect(parsed.queryType).toBeTruthy();

      const t0 = performance.now();
      const res = evaluateSemanticBuildingQuery(scene.nodes, levelNode?.id ?? null, q, {
        prevLightsState: {},
      });
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(15);
      expect(res.query).toBe(q);

      if (q === 'Show South Windows') {
        expect(res.queryType).toBe('windows_facing');
        expect(res.facing).toBe('south');
        expect(Array.isArray(res.matchedWindows)).toBe(true);
      } else if (q === 'Toggle Kitchen Lights') {
        expect(res.queryType).toBe('toggle_lights');
        expect(Array.isArray(res.lightFixtures)).toBe(true);
        expect(Object.keys(res.roomLightsState ?? {}).length).toBeGreaterThan(0);
      } else if (q === 'Show HVAC System') {
        expect(res.queryType).toBe('hvac_system');
        expect((res.hvacUnits?.length ?? 0)).toBeGreaterThan(0);
        expect((res.totalHvacTr ?? 0)).toBeGreaterThan(0);
      } else if (q === 'Show Plumbing Wet Zones') {
        expect(res.queryType).toBe('plumbing_wet_zones');
        expect(Array.isArray(res.wetZoneIds)).toBe(true);
      } else if (q === 'Show Wi-Fi Coverage') {
        expect(res.queryType).toBe('wifi_coverage');
        expect(res.wifiGrid).toBeDefined();
        expect(res.wifiGrid!.cols).toBeGreaterThanOrEqual(32);
        expect(res.wifiGrid!.rows).toBeGreaterThanOrEqual(32);
        expect(res.wifiGrid!.dbmValues.length).toBe(res.wifiGrid!.cols * res.wifiGrid!.rows);
        expect(res.wifiGrid!.avgDbm).toBeLessThan(-30);
      } else if (q === 'Show Sunlight & Solar Gain') {
        expect(res.queryType).toBe('sunlight_solar');
        expect(typeof res.sunlitGainKwh).toBe('number');
      } else if (q === 'Clear') {
        expect(res.queryType).toBe('clear');
      }
    }
  });
});
