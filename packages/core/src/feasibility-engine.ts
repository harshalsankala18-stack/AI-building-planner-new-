import {
  indianFloorPlate,
  isIndianFloorPlate,
} from "./models/indian-floor-plates";
import {
  planningTriwingFrame,
  type WingEnvelope,
} from "./models/radial-wing-frame";
import {
  resolveDefaultSetbacks,
  setbackEnvelope,
} from "./models/setback-envelope";
import type {
  BuildingShape,
  MultiSheetApartmentConfig,
} from "./types/multi-sheet-apartment";
import type { Polygon } from "./types/geometry";
import type { ApartmentBhkType } from "./types/enums";

export interface FeasibilityRequest
  extends Pick<
    MultiSheetApartmentConfig,
    | "plotWidthMm"
    | "plotDepthMm"
    | "buildingShape"
    | "setbacksMm"
    | "includeStudyRoom"
    | "includeSeparateDining"
    | "customAreaConfig"
    | "areaMode"
    | "targetAreaSqFt"
    | "areaTargetScope"
  > {
  flatsPerFloor: number;
  units?: readonly { bhkType: ApartmentBhkType }[];
  lotAllotmentMode?: MultiSheetApartmentConfig["lotAllotmentMode"];
  roadAccessSides?: MultiSheetApartmentConfig["roadAccessSides"];
}

const minimumSpanM: Record<BuildingShape, [number, number]> = {
  rectangular: [0, 0],
  y_shape_triwing: [30, 28],
  triangle_wedge: [26, 26],
  o_shape_donut: [28, 28],
  h_shape: [26, 23],
  u_shape: [24, 22],
  butterfly_pinwheel: [26, 24],
  cruciform_plus: [24, 23],
  s_shape_serpentine: [27, 22],
  l_shape: [19, 17],
  t_shape: [22, 18],
  c_shape_courtyard: [26, 24],
  curved_arc: [22, 18],
};
// Smallest envelope a shape can still be planned on with compact flats
// (two 2BHK wings of about 7.5 m depth around one core). Between this and
// minimumSpanM the plot is feasible with an advisory; below it the wings
// physically do not fit.
const compactSpanM: Partial<Record<BuildingShape, [number, number]>> = {
  l_shape: [16, 14],
};
const minimumCarpet: Record<ApartmentBhkType, number> = {
  "1BHK": 42,
  "2BHK": 65,
  "3BHK": 95,
  "4BHK": 130,
};
const pair = (n: number) => Number(n.toFixed(2));
const area = ({ points }: Polygon) =>
  Math.abs(
    points.reduce((a, p, i) => {
      const q = points[(i + 1) % points.length]!;
      return a + p.x * q.y - p.y * q.x;
    }, 0),
  ) / 2e6;

export function feasibilityFootprint(
  shape: BuildingShape,
  box: WingEnvelope,
  heading = 0,
  flats = 4,
  mixedLargeUnits = false,
): { outline: Polygon; courts: Polygon[] } {
  if (box.w <= 0 || box.h <= 0) return { outline: { points: [] }, courts: [] };
  if (shape === "y_shape_triwing") {
    const frame = planningTriwingFrame(
      box,
      heading,
      flats,
      undefined,
      mixedLargeUnits,
    );
    // On an undersized plot show the selected silhouette inside the available span.
    const sx =
      Math.max(...frame.outline.points.map((p) => p.x)) -
      Math.min(...frame.outline.points.map((p) => p.x));
    const sy =
      Math.max(...frame.outline.points.map((p) => p.y)) -
      Math.min(...frame.outline.points.map((p) => p.y));
    if (sx > box.w + 1 || sy > box.h + 1)
      return { outline: { points: [] }, courts: [] };
    return { outline: frame.outline, courts: [] };
  }
  if (isIndianFloorPlate(shape)) {
    if (shape === "o_shape_donut" && Math.min(box.w, box.h) <= 5000)
      return { outline: { points: [] }, courts: [] };
    const plate = indianFloorPlate(shape, box);
    return plate;
  }
  const paths: Record<
    Exclude<
      BuildingShape,
      keyof typeof import("./models/indian-floor-plates").INDIAN_FLOOR_PLATES
    >,
    number[][]
  > = {
    rectangular: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    h_shape: [
      [0, 0],
      [0.34, 0],
      [0.34, 0.19],
      [0.66, 0.19],
      [0.66, 0],
      [1, 0],
      [1, 1],
      [0.66, 1],
      [0.66, 0.81],
      [0.34, 0.81],
      [0.34, 1],
      [0, 1],
    ],
    u_shape: [
      [0, 0],
      [0.32, 0],
      [0.32, 0.62],
      [0.68, 0.62],
      [0.68, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    t_shape: [
      [0, 0],
      [1, 0],
      [1, 0.45],
      [0.69, 0.45],
      [0.69, 1],
      [0.31, 1],
      [0.31, 0.45],
      [0, 0.45],
    ],
    l_shape: [
      [0, 0],
      [0.42, 0],
      [0.42, 0.57],
      [1, 0.57],
      [1, 1],
      [0, 1],
    ],
    cruciform_plus: [
      [0.29, 0],
      [0.71, 0],
      [0.71, 0.22],
      [1, 0.22],
      [1, 0.78],
      [0.71, 0.78],
      [0.71, 1],
      [0.29, 1],
      [0.29, 0.78],
      [0, 0.78],
      [0, 0.22],
      [0.29, 0.22],
    ],
    curved_arc: Array.from({ length: 33 }, (_, i) => [
      i / 32,
      0.22 * ((2 * i) / 32 - 1) ** 2,
    ]).concat(
      Array.from({ length: 33 }, (_, i) => [
        1 - i / 32,
        0.71 + 0.29 * (1 - (2 * i) / 32) ** 2,
      ]),
    ),
  };
  return {
    outline: {
      points: paths[shape].map(([x, y]) => ({
        x: box.x + x! * box.w,
        y: box.y + y! * box.h,
      })),
    },
    courts: [],
  };
}
export type FeasibilityFix = {
  targetAreaSqFt?: number;
  id: string;
  label: string;
  plotWidthMm: number;
  plotDepthMm: number;
  buildingShape: BuildingShape;
};
function inspect(request: FeasibilityRequest) {
  const { plotWidthMm, plotDepthMm, flatsPerFloor } = request;
  const shape = request.buildingShape ?? "rectangular";
  if (
    !Object.prototype.hasOwnProperty.call(minimumSpanM, shape) ||
    !Number.isInteger(flatsPerFloor) ||
    flatsPerFloor < 1 ||
    flatsPerFloor > 6 ||
    request.units?.some(
      (u) =>
        !u || !Object.prototype.hasOwnProperty.call(minimumCarpet, u.bhkType),
    )
  )
    throw new RangeError("Invalid shape or residential program.");
  const setbacks =
    request.lotAllotmentMode === "FULL_LOT_100_PERCENT"
      ? { left: 0, right: 0, front: 0, rear: 0 }
      : {
          ...(request.setbacksMm ??
            resolveDefaultSetbacks(plotWidthMm, plotDepthMm)),
          ...(request.areaMode === "custom_rera"
            ? request.customAreaConfig?.setbacksMm
            : {}),
        };
  const box = setbackEnvelope(plotWidthMm, plotDepthMm, setbacks);
  const [width, depth] =
    shape === "y_shape_triwing" && flatsPerFloor === 6
      ? [38, 36]
      : minimumSpanM[shape];
  const [requiredWidthM, requiredDepthM] = [width!, depth!];
  const heading =
    ["east", "south", "west"].indexOf(
      String(request.roadAccessSides?.[0]).toLowerCase(),
    ) + 1;
  let footprint = feasibilityFootprint(
    shape,
    box,
    heading * 90,
    flatsPerFloor,
    request.units?.some((u) => parseInt(u.bhkType) >= 3),
  );
  const available =
    area(footprint.outline) - footprint.courts.reduce((n, p) => n + area(p), 0);
  const types = Array.from(
    { length: flatsPerFloor },
    (_, i) => request.units?.[i]?.bhkType ?? "2BHK",
  );
  const required =
    1.18 *
    types.reduce(
      (sum, t) =>
        sum +
        minimumCarpet[t] +
        (request.includeStudyRoom ? 12 : 0) +
        ((request.includeSeparateDining ?? parseInt(t) >= 3) ? 10 : 0),
      0,
    );
  const explicitCarpet =
    request.areaMode !== "auto_built_up" &&
    request.targetAreaSqFt &&
    request.areaTargetScope === "FLOOR_TOTAL_CARPET"
      ? request.targetAreaSqFt * 0.09290304
      : undefined;
  const carpetDeficit =
    explicitCarpet !== undefined && explicitCarpet < required / 1.18;
  const inradius = (box.w + box.h - Math.hypot(box.w, box.h)) / 2000;
  const triangleFits = shape !== "triangle_wedge" || inradius > 9.5;
  const fullSpanOk =
    box.w >= requiredWidthM * 1000 && box.h >= requiredDepthM * 1000;
  const compact = compactSpanM[shape];
  const compactSpanOk =
    !fullSpanOk &&
    !!compact &&
    flatsPerFloor <= 2 &&
    types.every((t) => parseInt(t) <= 2) &&
    box.w >= compact[0] * 1000 &&
    box.h >= compact[1] * 1000;
  const spanOk = fullSpanOk || compactSpanOk;
  const mathBreakdown = {
    requiredWidthM,
    requiredDepthM,
    availableWidthM: box.w / 1000,
    availableDepthM: box.h / 1000,
    requiredFloorAreaSqm: pair(required),
    availableShapeFloorAreaSqm: pair(available),
    shortfallSqm: pair(Math.max(0, required - available)),
    ...(explicitCarpet !== undefined
      ? {
          availableCarpetSqm: pair(explicitCarpet),
          requiredCarpetSqm: pair(required / 1.18),
        }
      : {}),
  };
  const code =
    spanOk && !triangleFits
      ? "TRIANGLE_ATRIUM_CLEARANCE"
      : !spanOk
        ? "MINIMUM_SHAPE_SPAN"
        : required > available
          ? "FLOOR_AREA_DEFICIT"
          : carpetDeficit
            ? "CARPET_TARGET_DEFICIT"
            : "FEASIBLE";
  const reason =
    code === "TRIANGLE_ATRIUM_CLEARANCE"
      ? "The triangle has a " +
        pair(inradius) +
        " m inradius. A 9.5 m edge wing leaves no central atrium."
      : code === "MINIMUM_SHAPE_SPAN"
        ? "The net setback envelope is too narrow or shallow for the selected wings and core."
        : code === "FLOOR_AREA_DEFICIT"
          ? "The selected footprint cannot accommodate the requested apartments and common circulation."
          : code === "CARPET_TARGET_DEFICIT"
            ? "The requested total carpet target is below the minimum for the selected BHK mix."
            : "The plot fits the requested program.";
  const advisories: string[] = [];
  if (shape === "y_shape_triwing" && ![3, 6].includes(flatsPerFloor))
    advisories.push(
      "Three or six flats give each Y wing an equal number of homes.",
    );
  if (compactSpanOk)
    advisories.push(
      "The net envelope (" +
        pair(box.w / 1000) +
        " × " +
        pair(box.h / 1000) +
        " m) is below the recommended " +
        requiredWidthM +
        " × " +
        requiredDepthM +
        " m for this shape. Compact flats are planned; expect tighter rooms.",
    );
  if (available > 2.4 * required)
    advisories.push(
      "The plot has spare capacity. Keep rooms human-scaled and allocate surplus land to landscaped courts.",
    );
  if (!spanOk && shape === "y_shape_triwing" && box.w > 0 && box.h > 0) {
    // Display a scaled architectural silhouette even when no full-size wing fits.
    const ideal = planningTriwingFrame(
      { x: 0, y: 0, w: 42000, h: 38000 },
      heading * 90,
      3,
    ).outline.points;
    const xs = ideal.map((p) => p.x),
      ys = ideal.map((p) => p.y);
    const left = Math.min(...xs),
      bottom = Math.min(...ys),
      w = Math.max(...xs) - left,
      h = Math.max(...ys) - bottom;
    const scale = Math.min(box.w / w, box.h / h);
    footprint = {
      outline: {
        points: ideal.map((p) => ({
          x: box.x + (box.w - w * scale) / 2 + (p.x - left) * scale,
          y: box.y + (box.h - h * scale) / 2 + (p.y - bottom) * scale,
        })),
      },
      courts: [],
    };
  }
  return {
    feasible: code === "FEASIBLE",
    code,
    reason,
    mathBreakdown,
    advisories,
    footprint,
  };
}

export function evaluatePlotShapeFeasibility(request: FeasibilityRequest) {
  const result = inspect(request);
  const suggestedFixes: FeasibilityFix[] = [];
  if (!result.feasible) {
    const originalShape = request.buildingShape ?? "rectangular";
    if (result.code === "CARPET_TARGET_DEFICIT") {
      const targetAreaSqFt = Math.ceil(
        result.mathBreakdown.requiredFloorAreaSqm / (1.18 * 0.09290304),
      );
      suggestedFixes.push({
        id: "increase-carpet",
        label: "Set total carpet to " + targetAreaSqFt + " sq ft",
        targetAreaSqFt,
        buildingShape: originalShape,
        plotWidthMm: request.plotWidthMm,
        plotDepthMm: request.plotDepthMm,
      });
      return { ...result, suggestedFixes };
    }
    for (const shape of new Set<BuildingShape>([
      originalShape,
      "rectangular",
    ])) {
      let plotWidthMm = request.plotWidthMm,
        plotDepthMm = request.plotDepthMm;
      for (let i = 0; i < 72; i++) {
        const trial = inspect({
          ...request,
          buildingShape: shape,
          plotWidthMm,
          plotDepthMm,
        });
        if (trial.feasible) {
          const expand =
            plotWidthMm !== request.plotWidthMm ||
            plotDepthMm !== request.plotDepthMm;
          const actions = [
            ...(shape !== originalShape ? ["Use Compact Block"] : []),
            ...(expand
              ? [
                  `Expand plot to ${plotWidthMm / 1000} × ${plotDepthMm / 1000} m`,
                ]
              : []),
          ];
          suggestedFixes.push({
            id: shape === originalShape ? "expand-plot" : "compact-block",
            label: actions.join(" · "),
            buildingShape: shape,
            plotWidthMm,
            plotDepthMm,
          });
          break;
        }
        const m = trial.mathBreakdown;
        plotWidthMm = Math.max(
          plotWidthMm + 1000,
          Math.ceil(
            (plotWidthMm + 1000 * (m.requiredWidthM - m.availableWidthM)) /
              1000,
          ) * 1000,
        );
        plotDepthMm = Math.max(
          plotDepthMm + 1000,
          Math.ceil(
            (plotDepthMm + 1000 * (m.requiredDepthM - m.availableDepthM)) /
              1000,
          ) * 1000,
        );
      }
    }
  }
  return { ...result, suggestedFixes };
}
