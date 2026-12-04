import { pointInPolygon } from '@ai-floor-planner/geometry-engine';
import type { Floor } from '@ai-floor-planner/core';
import { describe, it, expect } from "vitest";
import {
  Direction,
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  evaluatePlotShapeFeasibility,
  triwingFrame,
  RoomType,
  type MultiSheetApartmentConfig,
} from "@ai-floor-planner/core";
import { solveMultiSheetApartmentProject } from "../apartment/multi-sheet-apartment-solver";
import { auditWingPlan } from "../apartment/wing-plan-audit";
import { scoreArchitecturalPlan } from "../index";

const fixture: MultiSheetApartmentConfig = {
  plotWidthMm: 46000,
  plotDepthMm: 38000,
  setbacksMm: { left: 2000, right: 2000, front: 1000, rear: 1000 },
  roadWidthMm: 12000,
  roadAccessSides: [Direction.North],
  flatsPerFloor: 3,
  numTypicalFloors: 1,
  areaMode: "auto_built_up",
  lotAllotmentMode: "STATUTORY_SETBACK_100_PERCENT",
  jurisdiction: "generic_maharashtra",
  verticalStackType: "STILT_PLUS_N",
  parkingMode: "STILT_ONLY",
  siteAmenities: DEFAULT_SITE_AMENITIES,
  stiltAmenities: DEFAULT_STILT_AMENITIES,
  terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  buildingShape: "y_shape_triwing",
  includeStudyRoom: false,
  includeSeparateDining: false,
  interFlatOtsMode: "compact_ots",
};
function expectOrthogonalBedrooms(floor: Floor) {
  const bedrooms = floor.rooms.filter(r => r.type===RoomType.Bedroom);
  expect(bedrooms.length).toBeGreaterThan(0);
  for (const room of bedrooms) {
    const vertices=room.boundary.points;
    for(const [i,p] of vertices.entries()){
      const a=vertices[(i+vertices.length-1)%vertices.length]!,b=vertices[(i+1)%vertices.length]!;
      const ax=a.x-p.x,ay=a.y-p.y,bx=b.x-p.x,by=b.y-p.y;
      const norm=Math.hypot(ax,ay)*Math.hypot(bx,by);
      if(norm<1)continue;
      const cosine=Math.abs((ax*bx+ay*by)/norm);
      expect(Math.min(cosine,Math.abs(1-cosine)),room.id).toBeLessThan(.003);
    }
  }
}
describe("wing-frame feasibility", () => {
  it.each([
    ["y_shape_triwing", 20000, 18000],
    ["o_shape_donut", 18000, 16000],
  ] as const)(
    "blocks undersized %s and verifies each offered fix",
    (buildingShape, plotWidthMm, plotDepthMm) => {
      const request = {
        ...fixture,
        buildingShape,
        plotWidthMm,
        plotDepthMm,
        flatsPerFloor: 4 as const,
        units: [1, 2, 3, 4].map((unitIndex) => ({
          unitIndex,
          bhkType: "3BHK" as const,
          hasUtilityBalcony: true,
        })),
      };
      const result = evaluatePlotShapeFeasibility(request);
      expect(result.feasible).toBe(false);
      expect(result.code).toBe("MINIMUM_SHAPE_SPAN");
      expect(result.mathBreakdown.requiredFloorAreaSqm).toBe(448.4);
      expect(result.suggestedFixes.length).toBeGreaterThanOrEqual(2);
      for (const fix of result.suggestedFixes)
        expect(
          evaluatePlotShapeFeasibility({ ...request, ...fix }).feasible,
        ).toBe(true);
    },
  );
  it("rejects the former 26.6 m net-depth Y fixture", () => {
    expect(
      evaluatePlotShapeFeasibility({
        ...fixture,
        plotWidthMm: 40000,
        plotDepthMm: 32000,
        flatsPerFloor: 4,
        setbacksMm: { front: 3300, rear: 2100, left: 1800, right: 2900 },
      }).feasible,
    ).toBe(false);
  });
  it("rejects a triangle whose 8.84 m inradius cannot contain edge wings and an atrium", () => {
    const request = {
      ...fixture,
      buildingShape: "triangle_wedge" as const,
      plotWidthMm: 40000,
      plotDepthMm: 32000,
      flatsPerFloor: 4 as const,
      setbacksMm: { front: 3300, rear: 2100, left: 1800, right: 2900 },
    };
    const result = evaluatePlotShapeFeasibility(request);
    expect(result).toMatchObject({
      feasible: false,
      code: "TRIANGLE_ATRIUM_CLEARANCE",
    });
    for (const fix of result.suggestedFixes)
      expect(
        evaluatePlotShapeFeasibility({ ...request, ...fix }).feasible,
      ).toBe(true);
  });
  it("constructs three rectangular wings separated by 120 degrees", () => {
    const { wings, outline } = triwingFrame({ x: 0, y: 0, w: 42000, h: 36000 });
    expect(outline.points).toHaveLength(9);
    wings.forEach((wing, i) => {
      const other = wings[(i + 1) % 3]!;
      expect(
        wing.axis.x * other.axis.x + wing.axis.y * other.axis.y,
      ).toBeCloseTo(-0.5, 8);
      expect(wing.width).toBeLessThanOrEqual(15000);
      expect(wing.length).toBeGreaterThanOrEqual(10500);
    });
  });
  it.each([3, 6] as const)(
    "generates %i Y apartments on their wing axes",
    (flatsPerFloor) => {
      const { building } = solveMultiSheetApartmentProject({
        ...fixture,
        flatsPerFloor,
        units: Array.from({ length: flatsPerFloor }, (_, i) => ({
          unitIndex: i + 1,
          bhkType: "2BHK",
          hasUtilityBalcony: true,
        })),
      });
      const floor = building.floors.find((f) => f.floorUse === "RESIDENTIAL")!;
      const audit = auditWingPlan(
        building,
        scoreArchitecturalPlan(building).totalScore,
        building.complianceRating?.redConflictCount ?? -1,
      );
      console.info(
        JSON.stringify({
          flatsPerFloor,
          ...audit,
          ventilation: floor.openingAudit,
        }),
      );
      expectOrthogonalBedrooms(floor);
      const hub=floor.rooms.find(r=>r.id.endsWith('triwing-hub'))!;
      const center=hub.boundary.points.reduce((s,p)=>({x:s.x+p.x/hub.boundary.points.length,y:s.y+p.y/hub.boundary.points.length}),{x:0,y:0});
      const outline=floor.boundary.points;
      expect(outline).toHaveLength(9);
      for(let i=0;i<3;i++){
        const tip=outline[i*3+1]!, end=outline[i*3+2]!;
        const axis=Math.atan2((tip.y+end.y)/2-center.y,(tip.x+end.x)/2-center.x);
        const probe={x:center.x+12000*Math.cos(axis+Math.PI/3),y:center.y+12000*Math.sin(axis+Math.PI/3)};
        expect(pointInPolygon(probe,floor.boundary)).toBe(false);
        expect(floor.rooms.some(r=>pointInPolygon(probe,r.boundary))).toBe(false);
      }
      expect(floor.openingAudit!.passageAreaRatio).toBeLessThanOrEqual(0.08);
      expect(floor.apartmentUnits).toHaveLength(flatsPerFloor);
      expect(
        floor.rooms.filter((r) => r.type === RoomType.Staircase),
      ).toHaveLength(3);
      expect(audit.violations).toEqual([]);
    },
  );
  it("tiles the triangle in edge-aligned apartments around an open atrium", () => {
    const { building } = solveMultiSheetApartmentProject({
      ...fixture,
      plotDepthMm: 40000,
      buildingShape: "triangle_wedge",
      flatsPerFloor: 4,
    });
    const floor = building.floors.find((f) => f.floorUse === "RESIDENTIAL")!;
    const audit = auditWingPlan(
      building,
      scoreArchitecturalPlan(building).totalScore,
      building.complianceRating?.redConflictCount ?? -1,
    );
    expect(
      floor.rooms.find((r) => r.id.endsWith("triangle-atrium"))?.openToSky,
    ).toBe(true);
    expectOrthogonalBedrooms(floor);
    expect(floor.rooms.some(r=>r.type===RoomType.Staircase)).toBe(true);
    expect(floor.rooms.some(r=>r.type===RoomType.Lift)).toBe(true);
    console.info(JSON.stringify({ triangle: audit }));
    expect(floor.apartmentUnits).toHaveLength(4);
    expect(audit.violations).toEqual([]);
  });
  it("keeps rooms human-scaled on a sparsely occupied mega-plot", () => {
    const { building } = solveMultiSheetApartmentProject({
      ...fixture,
      buildingShape: "rectangular",
      plotWidthMm: 45000,
      plotDepthMm: 64000,
      flatsPerFloor: 4,
    });
    const audit = auditWingPlan(
      building,
      scoreArchitecturalPlan(building).totalScore,
      building.complianceRating?.redConflictCount ?? -1,
    );
    console.info(JSON.stringify({ mega: audit }));
    expect(audit.violations).toEqual([]);
  });
  it.each([
    "rectangular",
    "cruciform_plus",
    "h_shape",
    "u_shape",
    "t_shape",
    "l_shape",
    "curved_arc",
    "c_shape_courtyard",
    "o_shape_donut",
    "butterfly_pinwheel",
    "s_shape_serpentine",
  ] as const)("audits habitable proportions on %s", (buildingShape) => {
    const { building } = solveMultiSheetApartmentProject({
      ...fixture,
      buildingShape,
      plotWidthMm: 45000,
      plotDepthMm: 64000,
      flatsPerFloor: 4,
    });
    const audit = auditWingPlan(
      building,
      scoreArchitecturalPlan(building).totalScore,
      building.complianceRating?.redConflictCount ?? -1,
    );
    console.info(JSON.stringify({ buildingShape, ...audit }));
    expect(audit.violations).toEqual([]);
  });
});
