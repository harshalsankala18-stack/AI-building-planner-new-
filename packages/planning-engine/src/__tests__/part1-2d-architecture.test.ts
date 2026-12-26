import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  setbackEnvelope,
  indianFloorPlate,
  isIndianFloorPlate,
  inscribedFurnishingBox,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import {
  polygonArea,
  polygonBoundingBox,
} from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject } from '../apartment/multi-sheet-apartment-solver';

const config: MultiSheetApartmentConfig = {
  projectName: 'R1 asymmetric plot',
  plotWidthMm: 40000,
  plotDepthMm: 32000,
  roadWidthMm: 9000,
  roadAccessSides: [Direction.North],
  setbacksMm: { front: 3300, rear: 2100, left: 1800, right: 2900 },
  areaMode: 'auto_built_up',
  lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
  jurisdiction: 'pune_pmc',
  verticalStackType: 'STILT_PLUS_N',
  numTypicalFloors: 1,
  flatsPerFloor: 4,
  buildingShape: 'rectangular',
  units: [1, 2, 3, 4].map((unitIndex) => ({
    unitIndex,
    bhkType: '2BHK',
    hasUtilityBalcony: true,
  })),
  siteAmenities: DEFAULT_SITE_AMENITIES,
  stiltAmenities: DEFAULT_STILT_AMENITIES,
  terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  parkingMode: 'STILT_ONLY',
};

describe('R1 buildable plot and room program', () => {
  it('subtracts each setback exactly in millimetres', () => {
    expect(setbackEnvelope(40000, 32000, config.setbacksMm!)).toEqual({
      x: 1800,
      y: 2100,
      w: 35300,
      h: 26600,
    });
  });
  it('centres the actual residential layout and removes unchecked rooms', () => {
    const building = solveMultiSheetApartmentProject({
      ...config,
      includeStudyRoom: false,
      includeSeparateDining: false,
    }).building;
    const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
    const span = polygonBoundingBox({
      points: floor.rooms
        .filter((r) => r.unitId)
        .flatMap((r) => r.boundary.points),
    });
    const env = setbackEnvelope(
      config.plotWidthMm,
      config.plotDepthMm,
      config.setbacksMm!,
    );
    for (const fraction of [span.width / env.w, span.height / env.h]) {
      expect(fraction).toBeGreaterThanOrEqual(0.88);
      expect(fraction).toBeLessThanOrEqual(0.98);
    }
    expect(
      Math.abs(span.y + span.height / 2 - env.y - env.h / 2),
    ).toBeLessThanOrEqual(10);
    expect(
      floor.rooms.filter(
        (r) => r.type === RoomType.Study || r.type === RoomType.Dining,
      ),
    ).toHaveLength(0);
    expect(floor.rooms.filter((r) => r.type === RoomType.Living)).toHaveLength(
      4,
    );
    for (const kitchen of floor.rooms.filter(
      (r) => r.type === RoomType.Kitchen,
    )) {
      const living = floor.rooms.find(
        (r) => r.unitId === kitchen.unitId && r.type === RoomType.Living,
      )!;
      expect(
        floor.doors.some(
          (d) =>
            d.connectsRooms.includes(kitchen.id) &&
            d.connectsRooms.includes(living.id) &&
            d.type === 'open_passage' &&
            d.width >= 1800,
        ),
      ).toBe(true);
    }
  });
  it('gives each requested study access without going through a bedroom', () => {
    const building = solveMultiSheetApartmentProject({
      ...config,
      includeStudyRoom: true,
      includeSeparateDining: true,
    }).building;
    const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
    for (const unit of floor.apartmentUnits!) {
      const study = floor.rooms.find(
        (r) => r.type === RoomType.Study && r.unitId === unit.id,
      );
      expect(study).toBeDefined();
      const publicRooms = floor.rooms.filter(
        (r) =>
          r.unitId === unit.id &&
          [
            RoomType.Living,
            RoomType.Dining,
            RoomType.Corridor,
            RoomType.Foyer,
          ].includes(r.type),
      );
      expect(
        floor.doors.some(
          (d) =>
            d.connectsRooms.includes(study!.id) &&
            publicRooms.some((r) => d.connectsRooms.includes(r.id)),
        ),
      ).toBe(true);
    }
  });
  it.each(['triangle_wedge', 'y_shape_triwing'] as const)(
    'preserves the actual %s footprint across room polygons',
    (shape) => {
      const site = shape === 'y_shape_triwing'
        ? { ...config, plotWidthMm: 44000, plotDepthMm: 41000 }
        : { ...config, plotWidthMm: 53000, plotDepthMm: 48000 };
      const building = solveMultiSheetApartmentProject({
        ...site,
        buildingShape: shape,
        includeSeparateDining: true,
        includeStudyRoom: false,
      }).building;
      const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
      const env = setbackEnvelope(
        site.plotWidthMm,
        site.plotDepthMm,
        config.setbacksMm!,
      );
      const bx = Math.round(env.w * 0.015),
        by = Math.round(env.h * 0.015);
      const plate = indianFloorPlate(shape, {
        x: env.x + bx,
        y: env.y + by,
        w: env.w - 2 * bx,
        h: env.h - 2 * by,
      });
      expect(polygonArea(floor.boundary)).toBeCloseTo(
        polygonArea(plate.outline),
        0,
      );
      expect(building.complianceRating?.redConflictCount).toBe(0);
      expect(floor.openingAudit?.meetsVentilationTargets).toBe(true);
      const tiledArea = floor.rooms.reduce(
        (sum, r) => sum + polygonArea(r.boundary),
        0,
      );
      expect(tiledArea).toBeCloseTo(polygonArea(plate.outline), 0);
      const occupied = floor.rooms.filter(
        (r) =>
          !r.openToSky &&
          r.spaceUse !== 'VOID' &&
          r.architecturalRole !== 'OPEN_TO_SKY_VOID',
      );
      const bounds = polygonBoundingBox({
        points: occupied.flatMap((r) => r.boundary.points),
      });
      const occupiedArea = occupied.reduce(
        (sum, r) => sum + polygonArea(r.boundary),
        0,
      );
      console.info(
        JSON.stringify({
          shape,
          spanWidthPct: (100 * bounds.width) / env.w,
          spanDepthPct: (100 * bounds.height) / env.h,
          occupiedAreaM2: occupiedArea / 1e6,
          occupiedAreaPct: (100 * occupiedArea) / (env.w * env.h),
          openingAudit: floor.openingAudit,
        }),
      );
      for (const span of [bounds.width / env.w, bounds.height / env.h])
        expect(span).toBeGreaterThanOrEqual(0.88);
      expect(occupiedArea / (env.w * env.h)).toBeLessThan(
        shape === 'triangle_wedge' ? 0.5 : 0.8,
      );
    },
  );
  it.each(['triangle_wedge', 'y_shape_triwing'] as const)(
    'connects mixed-BHK apartments on the %s kitchen wall',
    (buildingShape) => {
      const result = solveMultiSheetApartmentProject({
        ...config,
        buildingShape,
        plotWidthMm: 46000,
        plotDepthMm: 35000,
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        units: config.units!.map((unit, i) => ({
          ...unit,
          bhkType: i < 2 ? '2BHK' : '3BHK',
        })),
        // Proposal enrichment may supply a carpet estimate even in automatic sizing mode.
        targetAreaSqFt: 1050,
        areaTargetScope: 'PER_APARTMENT_CARPET',
        includeStudyRoom: false,
      });
      const floor = result.building.floors.find(
        (f) => f.floorUse === 'RESIDENTIAL',
      )!;
      expect(floor.footprintMetrics!.spanWidthPct).toBeGreaterThanOrEqual(88);
      expect(floor.footprintMetrics!.spanDepthPct).toBeGreaterThanOrEqual(88);
      for (const unit of floor.apartmentUnits!) {
        const rooms = floor.rooms.filter((r) => r.unitId === unit.id);
        const social = rooms.find(
          (r) =>
            r.type ===
            (unit.unitType === '3BHK' ? RoomType.Dining : RoomType.Living),
        )!;
        const kitchen = rooms.find((r) => r.type === RoomType.Kitchen)!;
        expect(
          floor.doors.some(
            (d) =>
              d.type === 'open_passage' &&
              d.width >= 1800 &&
              d.connectsRooms.includes(social.id) &&
              d.connectsRooms.includes(kitchen.id),
          ),
        ).toBe(true);
      }
      expect(result.building.complianceRating?.redConflictCount).toBe(0);
    },
  );
  it('keeps the no-OTS living windows operable on the outer facade of each flat', () => {
    const result = solveMultiSheetApartmentProject({
      ...config,
      interFlatOtsMode: 'none',
      includeSeparateDining: false,
    });
    const floor = result.building.floors.find(
      (f) => f.floorUse === 'RESIDENTIAL',
    )!;
    expect(
      floor.rooms.filter(
        (r) => r.openToSky && r.tags.includes('shaft:interflat'),
      ),
    ).toHaveLength(0);
    for (const room of floor.rooms.filter((r) => r.type === RoomType.Living)) {
      const facade = floor.walls.filter(
        (w) =>
          w.roomIds.includes(room.id) &&
          w.wallUse === 'EXTERNAL' &&
          w.roomIds.length === 1,
      );
      expect(
        floor.windows.some(
          (w) =>
            w.roomId === room.id &&
            w.fixedOnly === false &&
            facade.some((h) => h.id === w.wallId),
        ),
      ).toBe(true);
      expect(room.ventilation!.wfrPct).toBeGreaterThanOrEqual(20);
      expect(room.ventilation!.operablePct).toBeGreaterThanOrEqual(10);
    }
  });
  it('reverses the direction from the core to successive flat entrances', () => {
    const winding = (
      flatOrientationMode: 'clockwise_rotation' | 'anticlockwise_rotation',
    ) => {
      const { building } = solveMultiSheetApartmentProject({
        ...config,
        flatOrientationMode,
        includeStudyRoom: false,
      });
      const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL')!;
      const doors = floor.apartmentUnits!.map((unit) => {
        const ids = new Set(
          floor.rooms.filter((r) => r.unitId === unit.id).map((r) => r.id),
        );
        const common = new Set(
          floor.rooms
            .filter((r) => !r.unitId && r.spaceUse === 'COMMON')
            .map((r) => r.id),
        );
        return floor.doors.find(
          (d) =>
            d.connectsRooms.some((id) => ids.has(id)) &&
            d.connectsRooms.some((id) => common.has(id)),
        )!.position;
      });
      return doors.reduce((sum, p, i) => {
        const q = doors[(i + 1) % doors.length]!;
        return sum + p.x * q.y - p.y * q.x;
      }, 0);
    };
    const cw = winding('clockwise_rotation'),
      ccw = winding('anticlockwise_rotation');
    expect(Math.sign(cw) * Math.sign(ccw)).toBe(-1);
  });
  const shapes = [
    'rectangular',
    'h_shape',
    'u_shape',
    't_shape',
    'l_shape',
    'cruciform_plus',
    'curved_arc',
    'triangle_wedge',
    'y_shape_triwing',
    'c_shape_courtyard',
    'o_shape_donut',
    'butterfly_pinwheel',
    's_shape_serpentine',
  ] as const;
  it.each(shapes)(
    'checks actual unit accessibility, openings and envelope for %s',
    (shape) => {
      const result = solveMultiSheetApartmentProject({
        ...config,
        plotWidthMm: 46000,
        plotDepthMm: 35000,
        buildingShape: shape,
        interFlatOtsMode: 'compact_ots',
        includeStudyRoom: false,
        balconyGeometry: 'curved_arc',
      });
      const f = result.building.floors.find(
        (f) => f.floorUse === 'RESIDENTIAL',
      )!;
      const area = (r: (typeof f.rooms)[number]) => polygonArea(r.boundary);
      const occupied = f.rooms.filter(
        (r) => r.spaceUse !== 'VOID' && !r.openToSky,
      );
      const span = polygonBoundingBox({
        points: occupied.flatMap((r) => r.boundary.points),
      });
      const env = setbackEnvelope(46000, 35000, config.setbacksMm!);
      const audit = f.openingAudit!;
      const courts = f.rooms.filter(
        (r) =>
          (r.tags.includes('shaft:interflat') ||
            (shape === 'o_shape_donut' && r.tags.includes('shaft:ots'))) &&
          r.architecturalRole === 'OPEN_TO_SKY_VOID',
      );
      const bathrooms = f.rooms.filter(
        (r) => r.type === RoomType.Bathroom && r.unitId,
      );
      const bathOpening = Math.min(
        ...bathrooms.map((r) => r.ventilation?.operableAreaSqm ?? 0),
      );
      expect(result.validationReport).toBeDefined();
      const errors = result.validationReport!.errors.filter(
        (e) => e.severity === 'CRITICAL',
      );
      console.info(
        JSON.stringify({
          shape,
          spanPct: [(span.width / env.w) * 100, (span.height / env.h) * 100],
          occupiedAreaM2: occupied.reduce((n, r) => n + area(r), 0) / 1e6,
          ...audit,
          bathOpening,
          curvedBalconies: f.rooms.filter((r) => r.balconyCurve).length,
          ots: courts.length,
          otsAreaRatio:
            courts.reduce((sum, room) => sum + area(room), 0) /
            polygonArea(f.boundary),
          red: errors.length,
        }),
      );
      if (isIndianFloorPlate(shape)) {
        for (const room of f.rooms.filter((r) => r.unitId)) {
          const clear = inscribedFurnishingBox(room.boundary);
          for (const item of (f.furniture ?? []).filter(
            (item) => item.roomId === room.id,
          )) {
            expect(clear).toBeDefined();
            expect(item.xMm).toBeGreaterThanOrEqual(clear!.minX - 1);
            expect(item.yMm).toBeGreaterThanOrEqual(clear!.minY - 1);
            expect(item.xMm + item.widthMm).toBeLessThanOrEqual(
              clear!.maxX + 1,
            );
            expect(item.yMm + item.depthMm).toBeLessThanOrEqual(
              clear!.maxY + 1,
            );
          }
        }
      }
      for (const u of f.apartmentUnits!) {
        const rs = f.rooms.filter((r) => r.unitId === u.id);
        const living = rs.find((r) => r.type === RoomType.Living)!;
        const kitchen = rs.find((r) => r.type === RoomType.Kitchen)!;
        const util = rs.find((r) => r.type === RoomType.Utility)!;
        const links = (a: string, b: string) =>
          f.doors.some(
            (d) => d.connectsRooms.includes(a) && d.connectsRooms.includes(b),
          );
        expect(living && kitchen && util).toBeTruthy();
        expect(links(living.id, kitchen.id)).toBe(true);
        expect(links(kitchen.id, util.id)).toBe(true);
        expect(
          f.doors.filter((d) =>
            d.connectsRooms.every((id) =>
              rs.some((r) => r.id === id && r.type === RoomType.Bedroom),
            ),
          ),
        ).toHaveLength(0);
      }
      for (const ratio of [span.width / env.w, span.height / env.h]) {
        expect(ratio).toBeGreaterThanOrEqual(0.88);
        expect(ratio).toBeLessThanOrEqual(0.98);
      }
      expect(errors.filter((e) => !e.autoCorrected)).toHaveLength(0);
      expect(result.building.complianceRating?.redConflictCount).toBe(0);
      expect(courts.length).toBeGreaterThan(0);
      expect(
        courts.reduce((n, r) => n + area(r), 0) / polygonArea(f.boundary),
      ).toBeLessThanOrEqual(0.09);
      expect(bathOpening).toBeGreaterThanOrEqual(0.37);
      expect(audit.livingWfrPct).toBeGreaterThanOrEqual(18);
      expect(audit.livingOperablePct).toBeGreaterThanOrEqual(8);
      expect(audit.cornerBackedDoorsPct).toBeGreaterThanOrEqual(95);
      expect(audit.passageAreaRatio).toBeLessThanOrEqual(0.08);
      expect(audit.meetsVentilationTargets).toBe(true);
      expect(audit.nbc2016Compliant).toBe(true);
      expect(f.rooms.filter((r) => r.balconyCurve).length).toBeGreaterThan(0);
    },
  );
});
