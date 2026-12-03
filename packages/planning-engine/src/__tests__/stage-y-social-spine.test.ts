import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  type BuildingShape,
  type MultiSheetApartmentConfig,
  type Room,
} from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';
import { evaluateDesign } from '../diagnostics/design-evaluator';
import { evaluateArchitecturalComplianceScore } from '../compliance/architectural-compliance-score';

function sharedBoundaryMm(a: Room, b: Room, tol = 25): number {
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;
  if (Math.abs(ay2 - b.y) <= tol || Math.abs(by2 - a.y) <= tol) {
    return Math.max(0, Math.min(ax2, bx2) - Math.max(a.x, b.x));
  }
  if (Math.abs(ax2 - b.x) <= tol || Math.abs(bx2 - a.x) <= tol) {
    return Math.max(0, Math.min(ay2, by2) - Math.max(a.y, b.y));
  }
  return 0;
}

function makeConfig(
  shape: BuildingShape,
  bhks: Array<'2BHK' | '3BHK'>,
  seed: number,
): MultiSheetApartmentConfig {
  return {
    projectName: `StageY_${shape}_${seed}`,
    plotWidthMm: 50000,
    plotDepthMm: 52000,
    roadWidthMm: 12000,
    roadAccessSides: [Direction.North],
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'pune_pmc',
    verticalStackType: 'STILT_PLUS_N',
    numTypicalFloors: 3,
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
  };
}

describe('Stage Y Social Spine: 7 Shapes x 2BHK / 3BHK / Mixed Adjacency, Zero Red Warnings & TV Wall', () => {
  const shapes: BuildingShape[] = [
    'rectangular',
    'h_shape',
    'u_shape',
    't_shape',
    'l_shape',
    'cruciform_plus',
    'curved_arc',
  ];

  const cases: Array<{ label: string; bhks: Array<'2BHK' | '3BHK'> }> = [
    { label: '4x2BHK', bhks: ['2BHK', '2BHK', '2BHK', '2BHK'] },
    { label: '4x3BHK', bhks: ['3BHK', '3BHK', '3BHK', '3BHK'] },
    { label: 'Mixed_2+3', bhks: ['2BHK', '2BHK', '3BHK', '3BHK'] },
  ];

  for (const shape of shapes) {
    it(`${shape}: enforces Living<->Dining<->Open Kitchen->Utility spine, 0 bed-in-bed & 0 red warnings`, () => {
      for (let ci = 0; ci < cases.length; ci++) {
        const c = cases[ci]!;
        const cfg = makeConfig(shape, c.bhks, ci + 1);
        const solved = solveMultiSheetApartmentProject(cfg);
        const bldg = solved.building;
        const fl = bldg.floors.find((f) => f.floorUse === 'RESIDENTIAL' && f.rooms.length > 0)!;
        expect(fl, `${shape}/${c.label} missing residential floor`).toBeTruthy();

        const evalRes = evaluateDesign(bldg);
        const resRoomIds = new Set(fl.rooms.map((r) => r.id));
        const redErrors = evalRes.warnings.filter(
          (w) =>
            w.severity === 'error' &&
            Boolean(w.affectedEntityIds && w.affectedEntityIds.some((id) => resRoomIds.has(id))),
        );
        expect(
          redErrors.map((e) => `${e.code}:${e.message}`),
          `${shape}/${c.label} red design errors`,
        ).toEqual([]);

        const comp = evaluateArchitecturalComplianceScore(bldg, { config: cfg });
        expect(comp.redConflictCount, `${shape}/${c.label} redConflictCount`).toBe(0);

        const roomById = new Map(fl.rooms.map((r) => [r.id, r]));
        const bedToBed = fl.doors.filter((d) => {
          if (d.connectsRooms.length < 2) return false;
          const r0 = roomById.get(d.connectsRooms[0]!);
          const r1 = roomById.get(d.connectsRooms[1]!);
          return r0?.type === RoomType.Bedroom && r1?.type === RoomType.Bedroom;
        });
        expect(bedToBed.length, `${shape}/${c.label} bed-to-bed doors`).toBe(0);

        const unitIds = Array.from(new Set(fl.rooms.map((r) => r.unitId).filter((u): u is string => Boolean(u))));
        expect(unitIds.length).toBe(4);

        let tvFeatureWallCount = 0;
        let flatsWithOpenKitchen = 0;

        for (const uid of unitIds) {
          const unitRooms = fl.rooms.filter((r) => r.unitId === uid);
          const kitchen = unitRooms.find((r) => r.type === RoomType.Kitchen);
          const living = unitRooms.find((r) => r.type === RoomType.Living);
          const dining = unitRooms.find((r) => r.type === RoomType.Dining);
          const utility = unitRooms.find((r) => r.type === RoomType.Utility);
          expect(kitchen, `${shape}/${c.label}/${uid} missing kitchen`).toBeTruthy();
          expect(living, `${shape}/${c.label}/${uid} missing living`).toBeTruthy();

          const spanDin = dining ? sharedBoundaryMm(kitchen!, dining) : 0;
          const spanLiv = living ? sharedBoundaryMm(kitchen!, living) : 0;
          const kDoor = fl.doors.some(
            (d) =>
              d.connectsRooms.includes(kitchen!.id) &&
              ((dining && d.connectsRooms.includes(dining.id)) || (living && d.connectsRooms.includes(living.id))),
          );
          expect(spanDin >= 800 || spanLiv >= 800 || kDoor, `${shape}/${c.label}/${uid} kitchen isolated`).toBe(true);

          if (utility) {
            const spanUtil = sharedBoundaryMm(kitchen!, utility);
            const uDoor = fl.doors.some(
              (d) => d.connectsRooms.includes(kitchen!.id) && d.connectsRooms.includes(utility.id),
            );
            expect(spanUtil >= 600 || uDoor, `${shape}/${c.label}/${uid} utility stranded from kitchen`).toBe(true);
          }

          const hasOpen = fl.doors.some(
            (d) =>
              d.connectsRooms.includes(kitchen!.id) &&
              (String(d.type) === 'open_passage' || d.category === 'open_kitchen_archway'),
          );
          if (hasOpen || spanDin >= 1200 || spanLiv >= 1200) flatsWithOpenKitchen++;

          const hasTvPier =
            (living && kitchen && sharedBoundaryMm(living, kitchen) >= 1400) ||
            fl.walls.some((w) => {
              const wLen = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
              const touchesLD = living && dining && w.roomIds.includes(living.id) && w.roomIds.includes(dining.id);
              const dOnW = fl.doors.find((d) => d.wallId === w.id);
              return touchesLD && dOnW && wLen >= 3400 && wLen - (dOnW.width || 1200) >= 1400;
            });
          if (hasTvPier) tvFeatureWallCount++;
        }

        expect(tvFeatureWallCount).toBeGreaterThanOrEqual(flatsWithOpenKitchen);
      }
    });
  }

  it('h_shape preserves H_SHAPE_WING and >= 2 open courtyards even on compact 40x32m target-carpet envelope', async () => {
    const cfg: MultiSheetApartmentConfig = {
      ...makeConfig('h_shape', ['2BHK', '2BHK', '3BHK', '3BHK'], 1),
      plotWidthMm: 40000,
      plotDepthMm: 32000,
      targetAreaSqFt: 4200,
      areaTargetScope: 'FLOOR_TOTAL_CARPET',
      centerBuildingInEnvelope: true,
      aiPrompt: 'Massing & Shape: H-Shape twin residential wings joined by central bridge core. Provide private bedroom balconies for all bedrooms.',
    };
    const solved = solveMultiSheetApartmentProject(cfg);
    const fl = solved.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' && f.rooms.length > 0)!;
    expect(solved.building.metadata.generationBrief?.buildingMassingShape).toBe('H_SHAPE_WING');
    expect(fl.buildingShape).toBe('h_shape');
    const courts = fl.rooms.filter((r) => r.tags?.includes('recess:perimeter'));
    expect(courts.length).toBeGreaterThanOrEqual(2);
  });
});
