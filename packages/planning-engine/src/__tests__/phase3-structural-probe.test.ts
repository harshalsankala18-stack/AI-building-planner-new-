import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { deriveUnifiedStructuralFrame, occupiedColumnGrid } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

function findCrossings(
  beams: readonly { id: string; x1: number; y1: number; x2: number; y2: number; startNode: string; endNode: string }[],
) {
  const out: Array<{ b1: string; b2: string; ix: number; iy: number }> = [];
  const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (let i = 0; i < beams.length; i++) {
    const a = beams[i]!;
    for (let j = i + 1; j < beams.length; j++) {
      const b = beams[j]!;
      if (a.startNode === b.startNode || a.startNode === b.endNode || a.endNode === b.startNode || a.endNode === b.endNode) continue;
      const d1 = orient(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1);
      const d2 = orient(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2);
      const d3 = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1);
      const d4 = orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2);
      if (((d1 > 100 && d2 < -100) || (d1 < -100 && d2 > 100)) && ((d3 > 100 && d4 < -100) || (d3 < -100 && d4 > 100))) {
        const t = orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1) / (orient(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1) - orient(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2));
        out.push({
          b1: a.id,
          b2: b.id,
          ix: Math.round(a.x1 + t * (a.x2 - a.x1)),
          iy: Math.round(a.y1 + t * (a.y2 - a.y1)),
        });
      }
    }
  }
  return out;
}

function makeCfg(bhkTypes: Array<'2BHK' | '3BHK' | '4BHK'>, w: number, d: number, floors: number): MultiSheetApartmentConfig {
  return {
    projectId: `p3_${bhkTypes.join('_')}`,
    projectName: `P3 ${bhkTypes.join('+')}`,
    structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
    plotWidthMm: w,
    plotDepthMm: d,
    roadWidthMm: 12000,
    roadAccessSides: [Direction.North],
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'pune_pmc',
    verticalStackType: 'STILT_PLUS_N',
    numTypicalFloors: floors,
    floorToFloorHeightMm: 3000,
    stiltHeightMm: 3000,
    flatsPerFloor: bhkTypes.length as 1 | 2 | 3 | 4 | 5 | 6,
    units: bhkTypes.map((bhkType, idx) => ({ unitIndex: idx + 1, bhkType, hasUtilityBalcony: true })),
    siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES,
    parkingMode: 'STILT_AND_SURFACE',
    visitorParkingPercent: 10,
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    aiPrompt: 'Apartment',
  };
}

describe('Phase 3 Structural Frame Connectivity Probe on Generated Projects', () => {
  it('checks connectivity, isolated columns, beam crossings, and canonical parity on fresh apartments', () => {
    const cases: Array<[string, MultiSheetApartmentConfig]> = [
      ['40x50-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 40000, 50000, 6)],
      ['30x40-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 30000, 40000, 2)],
      ['30x50-2BHK', makeCfg(['2BHK', '2BHK', '2BHK', '2BHK'], 30000, 50000, 3)],
      ['44x36-4BHK', makeCfg(['4BHK', '4BHK', '4BHK', '4BHK'], 44000, 36000, 3)],
    ];

    for (const [label, cfg] of cases) {
      const b = solveMultiSheetApartmentProject(cfg).building;
      const sortedF = [...b.floors].sort((a, z) => a.level - z.level);
      const gridInfo = occupiedColumnGrid(sortedF, sortedF[0]!.boundary.points);
      const unified = deriveUnifiedStructuralFrame(b);
      let crossingsTotal = 0;
      const disconnectedFloors: number[] = [];
      const crossSamples: Array<{ fl: number; cross: Array<{ b1: string; b2: string; ix: number; iy: number }> }> = [];
      for (let fi = 0; fi < unified.floors.length; fi++) {
        const uf = unified.floors[fi]!;
        if (uf.columns.length === 0) continue;
        const flBeams = uf.beams.map(bm => ({
          id: bm.id,
          x1: bm.startPoint.x,
          y1: bm.startPoint.y,
          x2: bm.endPoint.x,
          y2: bm.endPoint.y,
          startNode: `${Math.round(bm.startPoint.x)}:${Math.round(bm.startPoint.y)}`,
          endNode: `${Math.round(bm.endPoint.x)}:${Math.round(bm.endPoint.y)}`,
        }));
        const cr = findCrossings(flBeams);
        crossingsTotal += cr.length;
        if (cr.length > 0 && crossSamples.length < 3) crossSamples.push({ fl: fi, cross: cr.slice(0, 4) });

        const adj = new Map<string, Set<string>>();
        for (const col of uf.columns) {
          adj.set(`${Math.round(col.position.x)}:${Math.round(col.position.y)}`, new Set());
        }
        const findColKey = (x: number, y: number): string | null => {
          for (const col of uf.columns) {
            if (Math.hypot(col.position.x - x, col.position.y - y) <= 25) {
              return `${Math.round(col.position.x)}:${Math.round(col.position.y)}`;
            }
          }
          return null;
        };
        for (const bm of uf.beams) {
          const s = findColKey(bm.startPoint.x, bm.startPoint.y);
          const e = findColKey(bm.endPoint.x, bm.endPoint.y);
          if (s && e && s !== e) {
            adj.get(s)?.add(e);
            adj.get(e)?.add(s);
          }
        }
        const keys = [...adj.keys()];
        const visited = new Set<string>([keys[0]!]);
        const queue = [keys[0]!];
        while (queue.length > 0) {
          const cur = queue.shift()!;
          for (const nxt of adj.get(cur) ?? []) {
            if (!visited.has(nxt)) {
              visited.add(nxt);
              queue.push(nxt);
            }
          }
        }
        if (visited.size !== keys.length) disconnectedFloors.push(fi);
      }
      const canonBeamsTotal = b.floors.reduce((s, f) => s + (f.beams?.length ?? 0), 0);
      const unifiedBeamsTotal = unified.floors.reduce((s, f) => s + f.beams.length, 0);
      const movedOrDropped = sortedF[0]!.columns.filter(
        fc => !gridInfo.cols.some(gc => Math.hypot(gc.x - fc.position.x, gc.y - fc.position.y) <= 10),
      );
      const addedByGrid = gridInfo.cols.filter(
        gc => !sortedF[0]!.columns.some(fc => Math.hypot(gc.x - fc.position.x, gc.y - fc.position.y) <= 10),
      );
      expect(movedOrDropped, `${label} canonical vs grid cols drifted`).toEqual([]);
      expect(addedByGrid, `${label} grid added uncanonical cols`).toEqual([]);
      expect(crossingsTotal, `${label} has proper interior beam crossings: ${JSON.stringify(crossSamples)}`).toBe(0);
      expect(canonBeamsTotal, `${label} canonical vs unified beams mismatch`).toBe(unifiedBeamsTotal);
      expect(disconnectedFloors, `${label} has disconnected unified floors`).toEqual([]);
    }
  });
});
