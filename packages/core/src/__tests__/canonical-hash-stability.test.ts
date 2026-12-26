import { describe, expect, it } from 'vitest';
import { type Building } from '../types';
import { canonicalGeometryHash } from '../models/canonical-revision';

function baseBuilding(): Building {
  return {
    id: 'b-hash-test',
    projectId: 'p-1',
    name: 'Hash Test Building',
    version: 1,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    site: {
      id: 'site-1',
      plotBoundary: { points: [{ x: 0, y: 0 }, { x: 20000, y: 0 }, { x: 20000, y: 20000 }, { x: 0, y: 20000 }] },
      plotWidth: 20000,
      plotDepth: 20000,
      plotArea: 4e8,
      plotShape: 'rectangular',
      orientation: 0,
      setbacks: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      roadFacing: 'north',
      roadWidth: 12000,
      accessPoints: [],
    },
    floors: [
      {
        id: 'floor_01',
        buildingId: 'b-hash-test',
        level: 1,
        name: '1st Floor',
        floorHeight: 3000,
        boundary: { points: [{ x: 2000, y: 3000 }, { x: 18000, y: 3000 }, { x: 18000, y: 18000 }, { x: 2000, y: 18000 }] },
        rooms: [{ id: 'r1', name: 'Living', type: 'living', area: 30_000_000 } as never],
        walls: [{ id: 'w1', startPoint: { x: 2000, y: 3000 }, endPoint: { x: 18000, y: 3000 }, thickness: 200 } as never],
        doors: [{ id: 'd1', wallId: 'w1', position: { x: 5000, y: 3000 }, width: 900 } as never],
        windows: [{ id: 'win1', wallId: 'w1', position: { x: 10000, y: 3000 }, width: 1500 } as never],
        stairs: [],
        columns: [],
      },
    ],
    metadata: {
      generationProvenance: {
        outcome: 'deterministic_fallback',
        providerAttempted: false,
        recordedAt: '2026-12-22T01:00:00.000Z',
        note: 'Deterministic run.',
      },
      spaceStrategy: {
        aiGuided: false,
        selectedFamily: 'double_loaded_spine',
        latencyMs: 12,
        aiLatencyMs: 0,
        timings: { solveMs: 12, auditMs: 4 },
      },
    } as never,
  } as unknown as Building;
}

describe('canonicalGeometryHash stability and invalidation', () => {
  it('ignores only volatile generation timestamps and runtime timing fields', () => {
    const a = baseBuilding();
    const b = structuredClone(a);
    const metaB = b.metadata as Record<string, any>;
    metaB.generationProvenance.recordedAt = '2026-12-22T09:59:59.999Z';
    metaB.spaceStrategy.latencyMs = 987;
    metaB.spaceStrategy.aiLatencyMs = 456;
    metaB.spaceStrategy.timings = { solveMs: 987, auditMs: 88 };
    (b as any).updatedAt = '2026-12-22T09:59:59.999Z';
    (b as any).version = 5;
    metaB.generationBrief = { wizardBrief: { plotWidthM: 48, savedAt: '2026-12-22T12:00:00Z' } };

    expect(canonicalGeometryHash(a)).toBe(canonicalGeometryHash(b));
  });

  it('invalidates hash on geometry, opening, carpet, provenance outcome, or strategy decision changes', () => {
    const base = baseBuilding();
    const h0 = canonicalGeometryHash(base);

    const wallMoved = structuredClone(base);
    (wallMoved.floors[0]!.walls[0] as any).endPoint.x = 17900;
    expect(canonicalGeometryHash(wallMoved)).not.toBe(h0);

    const doorMoved = structuredClone(base);
    (doorMoved.floors[0]!.doors[0] as any).position.x = 5100;
    expect(canonicalGeometryHash(doorMoved)).not.toBe(h0);

    const winChanged = structuredClone(base);
    (winChanged.floors[0]!.windows[0] as any).width = 1200;
    expect(canonicalGeometryHash(winChanged)).not.toBe(h0);

    const areaChanged = structuredClone(base);
    (areaChanged.floors[0]!.rooms[0] as any).area = 29_900_000;
    expect(canonicalGeometryHash(areaChanged)).not.toBe(h0);

    const provChanged = structuredClone(base);
    (provChanged.metadata as any).generationProvenance.outcome = 'ai_guided';
    expect(canonicalGeometryHash(provChanged)).not.toBe(h0);

    const stratChanged = structuredClone(base);
    (stratChanged.metadata as any).spaceStrategy.selectedFamily = 'courtyard_pinwheel';
    expect(canonicalGeometryHash(stratChanged)).not.toBe(h0);
  });
});
