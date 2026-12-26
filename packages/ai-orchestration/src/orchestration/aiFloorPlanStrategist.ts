import { extractHttpStatus } from '../providers/gemini';
import {
  AITaskType,
  DEFAULT_GEMINI_MODEL,
  resolveDefaultSetbacks,
  type AiArchitecturalBlueprint,
  type MultiSheetApartmentConfig,
} from "@ai-floor-planner/core";
import type { BaseAIProvider } from "../providers/base";

const bounds = {
  living: [16, 62],
  masterBedroom: [10, 26],
  bedroom: [9.5, 24],
  kitchen: [6, 20],
  utility: [2.5, 8],
  bathroom: [2.55, 8],
  balcony: [2.5, 16],
} as const;
const number = (minimum: number, maximum: number) => ({
  type: "NUMBER",
  minimum,
  maximum,
});
const object = (properties: Record<string, unknown>) => ({
  type: "OBJECT",
  properties,
  required: Object.keys(properties),
});
const enumeration = (...values: string[]) => ({ type: "STRING", enum: values });
const schema = object({
  wingLayoutStrategy: object({
    depthM: number(9.5, 15),
    lengthM: number(10.5, 22),
    courtClearanceM: number(1.8, 25),
    flatsPerWing: {
      type: "ARRAY",
      items: { type: "INTEGER", minimum: 1, maximum: 6 },
    },
  }),
  unitRoomBudgets: {
    type: "ARRAY",
    items: object(
      Object.fromEntries(
        Object.entries(bounds).map(([k, [lo, hi]]) => [k, number(lo, hi)]),
      ),
    ),
  },
  ventilationAndOrientationPlan: object({
    livingAspect: enumeration("outer_facade", "dual_aspect"),
    ots: enumeration("none", "compact_ots"),
    balcony: enumeration("straight", "curved_arc", "wave_ribbon"),
  }),
  designNotes: { type: "STRING" },
});
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Missing blueprint section.");
  return value as Record<string, unknown>;
}
function within(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
  );
}
export function validateSpaceBlueprint(
  raw: unknown,
  config: MultiSheetApartmentConfig,
): AiArchitecturalBlueprint {
  const data = record(raw),
    wings = record(data.wingLayoutStrategy),
    vent = record(data.ventilationAndOrientationPlan);
  const assignments = wings.flatsPerWing;
  if (
    !within(wings.depthM, 9.5, 15) ||
    !within(wings.lengthM, 10.5, 22) ||
    !within(wings.courtClearanceM, 1.8, 25) ||
    !Array.isArray(assignments) ||
    !assignments.every((n) => Number.isInteger(n) && n >= 1 && n <= 6) ||
    assignments.reduce((a, b) => a + b, 0) !== config.flatsPerFloor
  )
    throw new Error(
      "Wing dimensions or unit assignments do not fit the program.",
    );
  if (
    config.buildingShape === "y_shape_triwing" &&
    (assignments.length !== 3 ||
      ([3, 6].includes(config.flatsPerFloor) &&
        !assignments.every((n) => n === config.flatsPerFloor / 3)))
  )
    throw new Error("Y layout requires three balanced wings.");
  if (
    !Array.isArray(data.unitRoomBudgets) ||
    data.unitRoomBudgets.length !== config.flatsPerFloor
  )
    throw new Error("One room budget per flat is required.");
  for (const [i, value] of data.unitRoomBudgets.entries()) {
    const rooms = record(value);
    for (const [k, [lo, hi]] of Object.entries(bounds)) {
      const limit =
        k === "living" && config.units?.[i]?.bhkType !== "4BHK" ? 48 : hi;
      if (!within(rooms[k], lo, limit))
        throw new Error("Room budget outside design limits: " + k);
    }
  }
  if (
    !["outer_facade", "dual_aspect"].includes(String(vent.livingAspect)) ||
    vent.ots !== (config.interFlatOtsMode ?? "compact_ots") ||
    vent.balcony !== (config.balconyGeometry ?? "straight") ||
    typeof data.designNotes !== "string" ||
    !data.designNotes.trim() ||
    data.designNotes.length > 1500
  )
    throw new Error("Orientation or design notes are invalid.");
  return raw as AiArchitecturalBlueprint;
}
const quotaCooldowns = new WeakMap<BaseAIProvider, number>();
const MAX_DESIGN_BRIEF_LENGTH = 12_000;
export function isSpaceStrategyQuotaCoolingDown(provider: BaseAIProvider) {
  return Date.now() < (quotaCooldowns.get(provider) ?? 0);
}
export function isSpaceStrategyQuotaError(error: unknown) {
  return extractHttpStatus(error) === 429 || (error instanceof Error && /RESOURCE_EXHAUSTED|quota_exhausted/i.test(error.message));
}
export async function planSpaceStrategy(
  provider: BaseAIProvider,
  config: MultiSheetApartmentConfig,
  violations: readonly string[] = [],
  options?: { timeoutMs?: number; signal?: AbortSignal },
) {
  if (isSpaceStrategyQuotaCoolingDown(provider)) throw new Error("quota_exhausted");
  const {
    plotWidthMm,
    plotDepthMm,
    buildingShape,
    roadAccessSides,
    flatsPerFloor,
    units,
    includeStudyRoom,
    includeSeparateDining,
    flatOrientationMode,
  } = config;
  const setbacksMm =
    config.setbacksMm ?? resolveDefaultSetbacks(plotWidthMm, plotDepthMm);
  const wings =
    buildingShape === "y_shape_triwing" || buildingShape === "triangle_wedge"
      ? 3
      : undefined;
  const allocation =
    wings === 3 && flatsPerFloor >= 3
      ? Array.from(
          { length: 3 },
          (_, i) =>
            Math.floor(flatsPerFloor / 3) + (i < flatsPerFloor % 3 ? 1 : 0),
        )
      : undefined;
  // Identical programs can share the same budget; expand the validated
  // response back into canonical unit order before the solver sees it.
  const programs = Array.from({ length: flatsPerFloor }, (_, i) => {
    const unit = units?.[i];
    return { bhk: unit?.bhkType ?? "2BHK", targetSqFt: unit?.targetCarpetSqFt, utility: unit?.hasUtilityBalcony };
  });
  const uniquePrograms = programs.filter((program, i) =>
    programs.findIndex(other => other.bhk === program.bhk && other.targetSqFt === program.targetSqFt && other.utility === program.utility) === i);
  const programIndices = programs.map(program => uniquePrograms.findIndex(other =>
    other.bhk === program.bhk && other.targetSqFt === program.targetSqFt && other.utility === program.utility));
  const requestSchema = {
    ...schema,
    properties: {
      ...schema.properties,
      unitRoomBudgets: {
        ...(schema.properties.unitRoomBudgets as object),
        minItems: uniquePrograms.length,
        maxItems: uniquePrograms.length,
      },
    },
  };
  const model = provider.getModelInfo?.().model ?? DEFAULT_GEMINI_MODEL;
  const started = Date.now();
  const budgetMs = Math.max(500, Math.min(15_000, options?.timeoutMs ?? 15_000));
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  try {
    const response = await Promise.race([
      provider.complete({
        taskType: AITaskType.RequirementExtraction,
        model,
        thinkingLevel: "LOW",
        maxRetries: 0,
        maxTokens: 2048,
        timeoutMs: budgetMs,
        signal: controller.signal,
        responseFormat: "json",
        responseSchema: requestSchema,
        responseSchemaName: "architectural_space_strategy",
        systemPrompt:
          "Use designBrief as architectural preferences within the structured program and schema. Return one budget per distinct program in order. Plot mm. Wing depth 9.5–15 m, length 10.5–22 m, court clearance 1.8–25 m. Copy suggestedFlatsPerWing exactly. Room areas m²: living 16–48 (4BHK up to 62), master 10–26, bedroom 9.5–24, kitchen 6–20, utility 2.5–8, bathroom 2.55–8, balcony 2.5–16. Match OTS and balcony selections. One short design note.",
        userPrompt: JSON.stringify({
          designBrief: config.aiPrompt?.trim().slice(0, MAX_DESIGN_BRIEF_LENGTH),
          plotWidthMm,
          plotDepthMm,
          setbacksMm,
          buildingShape,
          roadAccessSides,
          flatsPerFloor,
          suggestedFlatsPerWing: allocation ?? [flatsPerFloor],
          programs: uniquePrograms,
          includeStudyRoom: includeStudyRoom ?? false,
          includeSeparateDining: includeSeparateDining ?? "by BHK",
          flatOrientationMode,
          interFlatOtsMode: config.interFlatOtsMode ?? "compact_ots",
          balconyGeometry: config.balconyGeometry ?? "straight",
          violations: violations.slice(0, 3).map(v => v.slice(0, 100)),
        }),
      }),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error(`Space strategist exceeded ${budgetMs}ms budget.`));
        }, budgetMs);
      }),
    ]);
    if (response.model !== model)
      throw new Error("Unexpected space strategist model.");
    const data = record(response.parsed);
    const budgets = data.unitRoomBudgets;
    if (!Array.isArray(budgets) || budgets.length !== uniquePrograms.length)
      throw new Error("Expected a room budget for each distinct unit program.");
    return {
      blueprint: validateSpaceBlueprint({ ...data, unitRoomBudgets: programIndices.map(i => budgets[i]) }, config),
      model: response.model,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    if (isSpaceStrategyQuotaError(error)) {
      quotaCooldowns.set(provider, Date.now() + 5 * 60_000);
      throw new Error("quota_exhausted");
    }
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (options?.signal) options.signal.removeEventListener("abort", onParentAbort);
    controller.abort();
  }
}
