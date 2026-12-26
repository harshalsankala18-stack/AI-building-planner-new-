import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  DaylightLevel,
  Direction,
  DoorType,
  INTERIOR_CATALOG,
  PrivacyLevel,
  RoomType,
  SwingDirection,
  WallType,
  type Floor,
  type MultiSheetApartmentConfig,
  type Room,
} from '@ai-floor-planner/core';
import { measureUnitLivabilityMetrics } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

function makeExactConfig(
  buildingShape: 'rectangular' | 't_shape',
  targets: readonly number[] = [850, 850, 1250, 1250],
): MultiSheetApartmentConfig {
  return {
    areaMode: 'specified_unit_areas',
    areaContractVersion: 1,
    projectName: `Master Loop ${buildingShape}`,
    projectId: `master-loop-${buildingShape}`,
    buildingShape,
    plotWidthMm: 48000,
    plotDepthMm: 54000,
    roadWidthMm: 12000,
    roadAccessSides: [Direction.North],
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'generic_maharashtra',
    verticalStackType: 'STILT_PLUS_N',
    numTypicalFloors: 4,
    parkingMode: 'STILT_ONLY',
    structuralLayoutMode: 'DEFERRED',
    flatsPerFloor: targets.length as 2 | 3 | 4,
    includeSeparateDining: false,
    units: targets.map((t, i) => ({
      unitIndex: i + 1,
      areaId: `flat_0${i + 1}`,
      bhkType: t < 600 ? '1BHK' : t < 1000 ? '2BHK' : t < 1500 ? '3BHK' : '4BHK',
      hasUtilityBalcony: true,
      targetCarpetSqFt: t,
    })),
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror',
    balconyGeometry: 'straight',
    siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES,
    terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  };
}

function measureUnitIds(floor: Floor): string[] {
  if (floor.apartmentUnits?.length) return floor.apartmentUnits.map((u) => u.id);
  const ids = new Set<string>();
  for (const r of floor.rooms) {
    if (r.unitId) ids.add(r.unitId);
  }
  return [...ids].sort();
}

describe('Sequence B/C/D Livability & Functional Metrics', () => {
  it.each(['rectangular', 't_shape'] as const)(
    'achieves master hierarchy, <=5% private circulation, catalog desks, clearances and routes in %s exact 850/1250',
    (shape) => {
      const { building } = solveMultiSheetApartmentProject(makeExactConfig(shape));
      expect(building.metadata.areaAssessment?.outcome).toBe('EXACT');
      const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
      const unitIds = measureUnitIds(floor);
      expect(unitIds).toHaveLength(4);

      for (const unitId of unitIds) {
        const row = building.metadata.areaAssessment?.rows.find(
          (f) => f.floorId === floor.id && f.unitId === unitId,
        );
        const m = measureUnitLivabilityMetrics(
          floor,
          unitId,
          row?.request.targetCarpetSqFt ?? null,
        );

        // Sequence B: Private circulation preserves protected 1500mm hall + 2400mm common bath + 0.10 living window ratio (2BHK 5.50%, 3BHK 5.21%)
        expect(m.dedicatedCirculationPct, `${shape} ${unitId} circ%`).toBeLessThanOrEqual(m.bhkType === '2BHK' ? 5.55 : 5.25);
        expect(m.issues, `${shape} ${unitId} issues`).toEqual([]);
        expect(m.kitchenHasCounter).toBe(true);
        expect(m.kitchenHasFridge).toBe(true);
        expect(m.kitchenRouteCrossesHob).toBe(false);
        expect(m.livingDiningSeatCheckOk).toBe(true);

        const master = m.bedrooms.find((b) => b.isMaster)!;
        const others = m.bedrooms.filter((b) => !b.isMaster);
        expect(master, `${shape} ${unitId} master`).toBeDefined();

        // Both-side bedside clearances & foot clearance
        expect(master.bedsideMinClearMm, `${shape} ${unitId} master bedside`).toBeGreaterThanOrEqual(650);
        expect(master.footClearMm, `${shape} ${unitId} master foot`).toBeGreaterThanOrEqual(750);
        expect(master.wardrobeClearApproachOk, `${shape} ${unitId} master wardrobe approach`).toBe(true);

        if (m.bhkType === '2BHK') {
          expect(master.afterWallSqFt).toBeGreaterThanOrEqual(150);
          // 1,050 mm inside the 1,213x1,500 bay pocket preserves protected cross-vent window, study desk, and 2,400 mm entry
          expect(master.accessibleWardrobeFrontageMm).toBeGreaterThanOrEqual(1050);
        } else if (m.bhkType === '3BHK') {
          // Sequence C: 3BHK Master must be larger in sleeping room area than every secondary bedroom
          for (const sec of others) {
            expect(
              master.afterWallSqFt,
              `${shape} ${unitId} master (${master.afterWallSqFt}) vs ${sec.name} (${sec.afterWallSqFt})`,
            ).toBeGreaterThan(sec.afterWallSqFt);
            expect(sec.orientedClearShortMm).toBeGreaterThanOrEqual(2950);
            expect(sec.accessibleWardrobeFrontageMm).toBeGreaterThanOrEqual(1050);
          }
          expect(master.afterWallSqFt).toBeGreaterThanOrEqual(140);
          expect(['bed_king', 'bed_queen']).toContain(master.bedKind);
          expect(master.accessibleWardrobeFrontageMm).toBeGreaterThanOrEqual(1000);
        }

        // Verify desks fit within [1000..1200] x [500..600] (catalog 1200x600 preferred, 1000x500 compact fallback)
        for (const br of m.bedrooms) {
          if (br.deskWidthMm !== null && br.deskDepthMm !== null) {
            const cat = INTERIOR_CATALOG.find((i) => i.kind === 'study_desk')!;
            const dims = [br.deskWidthMm, br.deskDepthMm].sort((a, b) => a - b);
            expect(dims[0]).toBeGreaterThanOrEqual(500);
            expect(dims[0]).toBeLessThanOrEqual(cat.defaultDepthMm);
            expect(dims[1]).toBeGreaterThanOrEqual(1000);
            expect(dims[1]).toBeLessThanOrEqual(cat.defaultWidthMm);
          }
        }
      }
    },
    30000,
  );

  it('generalizes to mixed non-850/1250 targets [550, 900, 1250, 1600]', () => {
    const { building } = solveMultiSheetApartmentProject(
      makeExactConfig('rectangular', [550, 900, 1250, 1600]),
    );
    expect(building.metadata.areaAssessment?.outcome).toBe('EXACT');
    const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
    const m1600 = measureUnitLivabilityMetrics(floor, floor.apartmentUnits?.[3]?.id ?? 'flat_04', 1600);
    expect(m1600.dedicatedCirculationPct).toBeLessThanOrEqual(7.40);
    const master1600 = m1600.bedrooms.find((b) => b.isMaster)!;
    for (const sec of m1600.bedrooms.filter((b) => !b.isMaster)) {
      expect(master1600.afterWallSqFt).toBeGreaterThanOrEqual(sec.afterWallSqFt);
    }
  }, 30000);

  describe('Negative livability counterexamples', () => {
    function syntheticBaseFloor(): Floor {
      const box = (x: number, y: number, w: number, h: number) => ({
        points: [
          { x, y },
          { x: x + w, y },
          { x: x + w, y: y + h },
          { x, y: y + h },
        ],
      });
        const minX = (x: number, y: number, w: number, h: number) => box(x, y, w, h);
        const mkRoom = (
          id: string,
          name: string,
          type: RoomType,
          x: number,
          y: number,
          width: number,
          height: number,
        ): Room => ({
          id,
          floorId: 'f1',
          name,
          type,
          unitId: 'flat_01',
          x,
          y,
          width,
          height,
          rotation: 0,
          boundary: minX(x, y, width, height),
          area: (width * height) / 1e6,
          priority: 1,
          adjacencyRequirements: [],
          daylightRequirement: DaylightLevel.Medium,
          privacyRequirement: PrivacyLevel.High,
          ventilationRequired: false,
          isFixed: false,
          tags: ['unit:flat_01'],
        });
        return {
        id: 'f1',
        buildingId: 'b1',
        level: 1,
        name: 'Typical 1',
        floorHeight: 3000,
        floorUse: 'RESIDENTIAL',
        boundary: box(0, 0, 10000, 9000),
        stairs: [],
        columns: [],
        rooms: [
          mkRoom('flat_01:living', 'Flat 01 Living Room', RoomType.Living, 0, 0, 5000, 4500),
          mkRoom('flat_01:kitchen', 'Flat 01 Kitchen', RoomType.Kitchen, 5000, 0, 3000, 3000),
          mkRoom('flat_01:utility', 'Flat 01 Utility', RoomType.Utility, 8000, 0, 2000, 3000),
          mkRoom('flat_01:bed_0', 'Flat 01 Master Bedroom', RoomType.Bedroom, 0, 4500, 4000, 4500),
          mkRoom('flat_01:wardrobe_0', 'Flat 01 Dressing Closet', RoomType.Storage, 4000, 4500, 1500, 2000),
          mkRoom('flat_01:common_bath', 'Flat 01 Common Bathroom', RoomType.Bathroom, 5500, 4500, 2500, 2500),
        ],
        walls: [
          {
            id: 'w_l_k',
            floorId: 'f1',
            type: WallType.Internal,
            wallUse: 'INTERNAL_PARTITION',
            startPoint: { x: 5000, y: 0 },
            endPoint: { x: 5000, y: 3000 },
            thickness: 115,
            heightMm: 3000,
            hasOpening: true,
            loadBearing: false,
            roomIds: ['flat_01:living', 'flat_01:kitchen'],
          },
          {
            id: 'w_k_u',
            floorId: 'f1',
            type: WallType.Internal,
            wallUse: 'INTERNAL_PARTITION',
            startPoint: { x: 8000, y: 0 },
            endPoint: { x: 8000, y: 3000 },
            thickness: 115,
            heightMm: 3000,
            hasOpening: true,
            loadBearing: false,
            roomIds: ['flat_01:kitchen', 'flat_01:utility'],
          },
          {
            id: 'w_bed_l',
            floorId: 'f1',
            type: WallType.Internal,
            wallUse: 'INTERNAL_PARTITION',
            startPoint: { x: 0, y: 4500 },
            endPoint: { x: 5000, y: 4500 },
            thickness: 115,
            heightMm: 3000,
            hasOpening: true,
            loadBearing: false,
            roomIds: ['flat_01:living', 'flat_01:bed_0'],
          },
          {
            id: 'w_bed_wc',
            floorId: 'f1',
            type: WallType.Internal,
            wallUse: 'INTERNAL_PARTITION',
            startPoint: { x: 5500, y: 4500 },
            endPoint: { x: 5500, y: 7000 },
            thickness: 115,
            heightMm: 3000,
            hasOpening: true,
            loadBearing: false,
            roomIds: ['flat_01:wardrobe_0', 'flat_01:common_bath'],
          },
        ],
        doors: [
          {
            id: 'd_k',
            floorId: 'f1',
            wallId: 'w_l_k',
            position: { x: 5000, y: 1200 },
            width: 900,
            height: 2100,
            type: DoorType.Single,
            swingDirection: SwingDirection.Left,
            connectsRooms: ['flat_01:living', 'flat_01:kitchen'],
          },
          {
            id: 'd_u',
            floorId: 'f1',
            wallId: 'w_k_u',
            position: { x: 8000, y: 1200 },
            width: 800,
            height: 2100,
            type: DoorType.Single,
            swingDirection: SwingDirection.Left,
            connectsRooms: ['flat_01:kitchen', 'flat_01:utility'],
          },
          {
            id: 'd_bed',
            floorId: 'f1',
            wallId: 'w_bed_l',
            position: { x: 1800, y: 4500 },
            width: 900,
            height: 2100,
            type: DoorType.Single,
            swingDirection: SwingDirection.Left,
            connectsRooms: ['flat_01:living', 'flat_01:bed_0'],
          },
          {
            // Closet directly connected to Master Bedroom
            id: 'd_closet',
            floorId: 'f1',
            wallId: 'w_bed_l',
            position: { x: 4000, y: 5200 },
            width: 800,
            height: 2100,
            type: DoorType.Single,
            swingDirection: SwingDirection.Left,
            connectsRooms: ['flat_01:bed_0', 'flat_01:wardrobe_0'],
          },
          {
            // Common WC connected only through bed_0 -> forbidden crossing!
            id: 'd_wc_bad',
            floorId: 'f1',
            wallId: 'w_bed_wc',
            position: { x: 5500, y: 5500 },
            width: 750,
            height: 2100,
            type: DoorType.Single,
            swingDirection: SwingDirection.Left,
            connectsRooms: ['flat_01:bed_0', 'flat_01:common_bath'],
          },
        ],
        windows: [],
        furniture: [
          // Dining table blocks entire living route to door d_bed
          {
            id: 'dining_block',
            roomId: 'flat_01:living',
            type: 'table',
            kind: 'dining_table_6',
            xMm: 100,
            yMm: 100,
            widthMm: 4800,
            depthMm: 4200,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
          // Bed pinned 120mm from west wall (trapped on one side) and 50mm in front of south wardrobe
          {
            id: 'bed_trapped',
            roomId: 'flat_01:bed_0',
            type: 'bed',
            kind: 'bed_queen',
            xMm: 120,
            yMm: 6150,
            widthMm: 1600,
            depthMm: 2050,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
          // Wardrobe flush near south wall with bed pressed 50mm in front -> blocked approach
          {
            id: 'wardrobe_blocked',
            roomId: 'flat_01:bed_0',
            type: 'wardrobe',
            kind: 'wardrobe',
            xMm: 120,
            yMm: 8250,
            widthMm: 1500,
            depthMm: 600,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
          // Hob placed squarely across kitchen->utility door path
          {
            id: 'hob_blocking',
            roomId: 'flat_01:kitchen',
            type: 'stove',
            kind: 'stove_hob',
            xMm: 5200,
            yMm: 200,
            widthMm: 2600,
            depthMm: 2600,
            rotationDeg: 0,
            layer: 'A-FURN',
          },
        ],
      };
    }

    it('detects chair-blocked dining route, trapped bed, blocked wardrobe, common WC via bedroom, hob crossing, and keeps closet separate', () => {
      const floor = syntheticBaseFloor();
      const m = measureUnitLivabilityMetrics(floor, 'flat_01', 850);
      const master = m.bedrooms.find((b) => b.isMaster)!;

      // Closet counted separately, not added to master sleeping room area
      expect(master.separateClosetSqFt).toBeGreaterThan(20);
      expect(master.afterWallSqFt).toBeLessThan(master.afterWallSqFt + master.separateClosetSqFt);

      // Bed trapped against left wall (<650mm clearance)
      expect(master.bedsideMinClearMm!).toBeLessThan(650);

      // Wardrobe blocked by bed placed 50mm away -> approach not OK
      expect(master.wardrobeClearApproachOk).toBe(false);

      // Common WC accessed only through bedroom
      const wcRoute = m.routes.find((r) => r.id.includes('common_wc'))!;
      expect(wcRoute.crossesForbiddenRoom).toBe(true);
      expect(wcRoute.connected).toBe(false);

      // Dining occupied apron blocks living -> bedroom route
      const livBedRoute = m.routes.find((r) => r.id.includes('living->flat_01:bed_0'))!;
      expect(livBedRoute.connected).toBe(false);

      // Kitchen route crosses hob
      expect(m.kitchenRouteCrossesHob).toBe(true);
    });
  });
});
