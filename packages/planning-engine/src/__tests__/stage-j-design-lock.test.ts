import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  Direction,
  RoomType,
  WindowType,
  type ApartmentBhkType,
  type DynamicApartmentManifest,
} from '@ai-floor-planner/core';
import { scoreArchitecturalPlan, validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';
import { evaluateArchitecturalComplianceScore } from '../compliance/architectural-compliance-score';
import { solveOrthogonalSpaceFillingApartment } from '../interpretation/space-filling-snapper';
import { apartmentStructureToBuilding } from '../interpretation/apartment-plan';
import { buildCruciformPartition } from '../topology/cruciform-partition';
import { interpretArchitecturalIntent } from '../topology/architectural-intent';
import type { ExtractedPlan } from '../interpretation/extraction';

function inspectResidentialBathrooms(building: ReturnType<typeof solveMultiSheetApartmentProject>['building']) {
  const floor =
    building.floors.find(f => f.floorUse === 'RESIDENTIAL' && (f.apartmentUnits?.length ?? 0) > 0) ??
    building.floors[0]!;
  return floor.rooms
    .filter(r => r.type === RoomType.Bathroom)
    .map(r => {
      const minDim = Math.min(r.width, r.height);
      const maxDim = Math.max(r.width, r.height);
      const ratio = maxDim / Math.max(1, minDim);
      return {
        unitId: r.unitId ?? 'core',
        name: r.name,
        width: Math.round(r.width),
        height: Math.round(r.height),
        minDim: Math.round(minDim),
        maxDim: Math.round(maxDim),
        aspectRatio: Number(ratio.toFixed(2)),
      };
    });
}

function makeMockPlan(flatsCount: 1 | 2 | 4, mix: ApartmentBhkType[]): ExtractedPlan {
  const flats = Array.from({ length: flatsCount }, (_, i) => ({
    id: `flat_0${i + 1}`,
    label: `Flat 0${i + 1}`,
    unitType: mix[i] ?? '2BHK',
    imageX: 50 + (900 / flatsCount) * i,
    imageY: 60,
    imageWidth: 900 / flatsCount - 20,
    imageHeight: 880,
  }));
  return {
    id: `stage_j_lock_${flatsCount}`,
    boundary: { points: [{ x: 40, y: 50 }, { x: 960, y: 50 }, { x: 960, y: 950 }, { x: 40, y: 950 }] },
    flats,
    rooms: [],
    doors: [],
    windows: [],
    stairs: [],
    lifts: [],
    lobbies: [],
    corridors: [],
    shafts: [],
    parking: [],
    metadata: {
      imageWidePixels: 1000,
      imageTallPixels: 1000,
      imageAspectRatio: 1,
      plotAspectRatio: 1,
      aspectMismatchRatio: 0,
      orientationDegrees: 0,
      roadFacing: 'north',
      extractionSource: 'deterministic_schematic',
      confidence: 'confirmed',
      normalizedAt: new Date().toISOString(),
    },
  };
}

describe('Stage J/K Golden Design Lock & Bathroom Proportion Guard', () => {
  it('locks Stage J brochure CAD SVG invariants and 2D/3D style tokens', () => {
    const rendererPath = path.resolve(__dirname, '../../../renderer/src/svg-renderer.ts');
    const svgSrc = fs.readFileSync(rendererPath, 'utf8');
    // Warm architectural room palette
    expect(svgSrc).toContain('#FAF5EE'); // Living/Foyer
    expect(svgSrc).toContain('#F3EAE0'); // Bedroom/Dressing
    expect(svgSrc).toContain('#E5EFF4'); // Bathroom
    expect(svgSrc).toContain('#E4EEDB'); // Balcony
    // Exterior wall fill, OTS X-cross, EXIT badge, flat entry badges, V1 ventilator
    expect(svgSrc).toContain('#2E343B');
    expect(svgSrc).toContain('data-ots-cross');
    expect(svgSrc).toContain('>EXIT<');
    expect(svgSrc).toContain('flat-entry-badge');
    expect(svgSrc).toContain("return 'V1'");
    // Balcony label centering & depth-clamped font sizing
    expect(svgSrc).toContain('MASTER BALCONY');
    expect(svgSrc).toContain('UTILITY BALCONY');
  });

  it('enforces <= 1.85 bathroom aspect ratios (<= 1.65 on 3BHK right-wing), Entry->Living flow, V1 ventilators, 0 junk halls, 0 furniture overlaps, and score >= 88 on mixed 2BHK+3BHK plate', () => {
    const solved = solveMultiSheetApartmentProject({
      projectName: 'Stage K Design Lock Mixed 2BHK+3BHK',
      plotWidthMm: 50000,
      plotDepthMm: 65500,
      roadWidthMm: 15000,
      roadAccessSides: [Direction.North],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 4,
      floorToFloorHeightMm: 3000,
      stiltHeightMm: 3000,
      flatsPerFloor: 4,
      units: [
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '3BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '3BHK', hasUtilityBalcony: true },
      ],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    } as any);

    const floor = solved.building.floors.find(f => (f.apartmentUnits?.length ?? 0) >= 4)!;
    const baths = inspectResidentialBathrooms(solved.building);
    const wardrobesAndPassages = floor.rooms
      .filter(r => /wardrobe|bath|toilet|duct/i.test(r.name))
      .map(r => `${r.unitId ?? 'core'} | ${r.name}: ${Math.round(r.width)}x${Math.round(r.height)} ratio=${(Math.max(r.width, r.height) / Math.max(1, Math.min(r.width, r.height))).toFixed(2)}`);
    console.log('STAGE K WET & WARDROBE REPORT:\n' + wardrobesAndPassages.join('\n'));

    // 1. Every single bathroom/toilet must satisfy global clamp (minDim >= 1350, maxDim <= 3000, ratio <= 1.85)
    for (const bath of baths) {
      expect(bath.minDim, `${bath.name} minDim`).toBeGreaterThanOrEqual(1350);
      expect(bath.maxDim, `${bath.name} maxDim`).toBeLessThanOrEqual(3000);
      expect(bath.aspectRatio, `${bath.name} aspectRatio`).toBeLessThanOrEqual(1.85);
    }

    // 3BHK Flats 103 & 104 Master Toilet & Common Bathroom must satisfy <= 1.65:1
    for (const bath of baths.filter(b => (b.unitId === 'flat_03' || b.unitId === 'flat_04') && /Master Toilet|Common Bathroom/i.test(b.name))) {
      expect(bath.aspectRatio, `${bath.name} <= 1.65:1`).toBeLessThanOrEqual(1.65);
    }

    // 2. Plumbing DUCT shafts + V1 ventilators present on bathrooms
    const ducts = floor.rooms.filter(r => r.type === RoomType.ServiceShaft && /DUCT/i.test(r.name));
    expect(ducts.length).toBeGreaterThanOrEqual(4);
    const bathVentilators = floor.windows.filter(w => {
      const rm = floor.rooms.find(r => r.id === w.roomId);
      return rm?.type === RoomType.Bathroom && w.type === WindowType.Ventilator;
    });
    expect(bathVentilators.length).toBeGreaterThanOrEqual(baths.length);

    // 3. Zero disallowed junk filler halls
    const junkHalls = floor.rooms.filter(
      r => /\b(cross\s*hall|bedroom\s*hall)\b/i.test(r.name) || (/\bentrance\s*hall\b/i.test(r.name) && (r.width * r.height) / 1e6 > 4.0),
    );
    expect(junkHalls).toEqual([]);

    // 4. Entry -> Living flow across all 4 flats
    const coreIds = new Set(floor.rooms.filter(r => !r.unitId && r.spaceUse === 'COMMON').map(r => r.id));
    for (const unit of floor.apartmentUnits ?? []) {
      const unitRoomMap = new Map(floor.rooms.filter(r => r.unitId === unit.id).map(r => [r.id, r]));
      const entryDoor = floor.doors.find(
        d => d.connectsRooms.some(id => coreIds.has(id)) && d.connectsRooms.some(id => unitRoomMap.has(id)),
      );
      expect(entryDoor, `${unit.id} entry door`).toBeDefined();
      const insideRoom = unitRoomMap.get(entryDoor!.connectsRooms.find(id => unitRoomMap.has(id))!);
      expect(insideRoom?.type, `${unit.id} entry lands in Living`).toBe(RoomType.Living);
    }

    // 5. Core egress (lifts + staircases) intact
    expect(floor.rooms.some(r => r.type === RoomType.Staircase)).toBe(true);
    expect(floor.rooms.some(r => r.type === RoomType.Lift)).toBe(true);

    // 6. Rich furniture counts with 0 pairwise overlaps & 0 out-of-bounds items
    const furn = (floor.furniture ?? []).filter(f => f.mountType !== 'ceiling');
    expect(furn.length).toBeGreaterThanOrEqual(40);
    const furnByRoom = new Map<string, typeof furn>();
    for (const item of furn) {
      const rm = floor.rooms.find(r => r.id === item.roomId);
      expect(rm, `Room exists for ${item.id}`).toBeDefined();
      if (rm) {
        expect(item.xMm).toBeGreaterThanOrEqual(rm.x - 10);
        expect(item.yMm).toBeGreaterThanOrEqual(rm.y - 10);
        expect(item.xMm + item.widthMm).toBeLessThanOrEqual(rm.x + rm.width + 10);
        expect(item.yMm + item.depthMm).toBeLessThanOrEqual(rm.y + rm.height + 10);
      }
      const list = furnByRoom.get(item.roomId) ?? [];
      list.push(item);
      furnByRoom.set(item.roomId, list);
    }
    for (const [roomId, items] of furnByRoom.entries()) {
      const rm = floor.rooms.find(r => r.id === roomId);
      const nonRug = items.filter(i => i.kind !== 'area_rug');
      for (let i = 0; i < nonRug.length; i++) {
        for (let j = i + 1; j < nonRug.length; j++) {
          const a = nonRug[i]!;
          const b = nonRug[j]!;
          if (rm?.type === RoomType.Kitchen && ((a.type === 'counter' && ['stove', 'sink', 'oven'].includes(b.type)) || (b.type === 'counter' && ['stove', 'sink', 'oven'].includes(a.type)))) {
            continue;
          }
          const overlaps =
            a.xMm + 20 < b.xMm + b.widthMm &&
            a.xMm + a.widthMm > b.xMm + 20 &&
            a.yMm + 20 < b.yMm + b.depthMm &&
            a.yMm + a.depthMm > b.yMm + 20;
          expect(overlaps, `No furniture overlap in ${rm?.name}: ${a.type} vs ${b.type}`).toBe(false);
        }
      }
    }

    // 7. Compliance + Architectural Quality score >= 88/100
    const compliance = evaluateArchitecturalComplianceScore(solved.building);
    expect(compliance.redConflictCount, JSON.stringify(compliance.violations)).toBe(0);
    expect(compliance.score).toBeGreaterThanOrEqual(85);

    const scorecard = scoreArchitecturalPlan(solved.building);
    expect(scorecard.totalScore, JSON.stringify(scorecard)).toBeGreaterThanOrEqual(88);
  });

  it('enforces global bathroom clamp (minDim >= 1350, maxDim <= 3000, AR <= 1.85) across 1BHK, 2BHK, 3BHK, 4BHK, and Cruciform archetypes', () => {
    const cases: Array<{ name: string; w: number; d: number; mix: ApartmentBhkType[] }> = [
      { name: '2x1BHK', w: 24000, d: 20000, mix: ['1BHK', '1BHK'] },
      { name: '2x2BHK', w: 28000, d: 24000, mix: ['2BHK', '2BHK'] },
      { name: '4x3BHK', w: 42000, d: 34000, mix: ['3BHK', '3BHK', '3BHK', '3BHK'] },
      { name: '4x4BHK', w: 44000, d: 36000, mix: ['4BHK', '4BHK', '4BHK', '4BHK'] },
    ];

    for (const tc of cases) {
      const flatsCount = tc.mix.length as 2 | 4;
      const manifest: DynamicApartmentManifest = {
        plotWidthMm: tc.w,
        plotDepthMm: tc.d,
        lotAllotmentMode: 'FULL_LOT_100_PERCENT',
        flatsPerFloor: flatsCount,
        units: tc.mix.map((bhkType, idx) => ({ unitIndex: idx + 1, bhkType, hasUtilityBalcony: true })),
        jurisdiction: 'pune_pmc',
        northAngleDeg: 0,
      };
      const solved = solveOrthogonalSpaceFillingApartment({
        plan: makeMockPlan(flatsCount, tc.mix),
        site: { plotWidth: tc.w, plotDepth: tc.d, lotAllotmentMode: 'FULL_LOT_100_PERCENT' },
        frame: { width: 1000, height: 1000 },
        manifest,
        lotAllotmentMode: 'FULL_LOT_100_PERCENT',
      });
      const { building } = apartmentStructureToBuilding(
        solved,
        { plotWidth: tc.w, plotDepth: tc.d, orientation: 0, roadFacing: 'north' } as any,
        `bldg_${tc.name}`,
        tc.name,
      );
      const closure = validateApartmentClosure(building, manifest);
      expect(closure.hardErrors, `${tc.name} closure: ${JSON.stringify(closure.issues)}`).toBe(0);

      for (const bath of inspectResidentialBathrooms(building)) {
        expect(bath.minDim, `${tc.name} ${bath.name} minDim`).toBeGreaterThanOrEqual(1350);
        expect(bath.maxDim, `${tc.name} ${bath.name} maxDim`).toBeLessThanOrEqual(3000);
        expect(bath.aspectRatio, `${tc.name} ${bath.name} aspectRatio`).toBeLessThanOrEqual(1.85);
      }
    }

    // Also verify Cruciform 2BHK+3BHK partition
    const program = interpretArchitecturalIntent({
      prompt: 'Cruciform 2x 2BHK and 2x 3BHK apartments with inter-flat OTS gaps',
      flatsPerFloor: 4,
      unitTypes: ['2BHK', '2BHK', '3BHK', '3BHK'],
    });
    const cruciform = buildCruciformPartition({
      envelope: { x: 0, y: 0, w: 30480, h: 24940 },
      flatsPerFloor: 4,
      program,
    })!;
    expect(cruciform).toBeDefined();
    for (const d of cruciform.cruciformDwellings!) {
      for (const r of d.flat.rooms.filter(rm => rm.type === 'bathroom' || rm.type === 'common_toilet')) {
        const minDim = Math.min(r.rect.width, r.rect.height);
        const maxDim = Math.max(r.rect.width, r.rect.height);
        expect(minDim, `Cruciform ${r.name} minDim`).toBeGreaterThanOrEqual(1350);
        expect(maxDim, `Cruciform ${r.name} maxDim`).toBeLessThanOrEqual(3000);
        expect(maxDim / minDim, `Cruciform ${r.name} AR`).toBeLessThanOrEqual(1.85);
      }
    }
  });

  it('penalizes stretched horizontal tunnel bathrooms or maxDim > 3200mm in scoreArchitecturalPlan() so they cannot score 90+', () => {
    const solved = solveMultiSheetApartmentProject({
      projectName: 'Bath Penalty Probe',
      plotWidthMm: 50000,
      plotDepthMm: 65500,
      roadWidthMm: 15000,
      roadAccessSides: [Direction.North],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: 4,
      floorToFloorHeightMm: 3000,
      stiltHeightMm: 3000,
      flatsPerFloor: 4,
      units: [
        { unitIndex: 1, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 2, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 3, bhkType: '2BHK', hasUtilityBalcony: true },
        { unitIndex: 4, bhkType: '2BHK', hasUtilityBalcony: true },
      ],
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    } as any);

    const floor = solved.building.floors.find(f => (f.apartmentUnits?.length ?? 0) >= 4)!;
    const firstBath = floor.rooms.find(r => r.type === RoomType.Bathroom)!;
    (firstBath as any).width = 6250;
    (firstBath as any).height = 1240;

    const scorecard = scoreArchitecturalPlan(solved.building);
    expect(scorecard.issues.some(i => i.includes('Bathroom proportion violation'))).toBe(true);
    expect(scorecard.totalScore).toBeLessThan(90);
  });
});
