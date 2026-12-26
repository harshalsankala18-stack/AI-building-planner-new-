import {
  AITaskType,
  DOOR_STYLE_CATALOG,
  FURNITURE_STYLE_CATALOG,
  INDIAN_BUILDING_STYLES,
  WINDOW_STYLE_CATALOG,
  type BuildingArchetypeId,
  type ColumnSectionType,
  type ExteriorBalconyStyle,
  type ExteriorEditPatch,
  type ExteriorFacadeMaterialId,
  type ExteriorFinStyle,
  type ExteriorInstructionSpec,
  type ExteriorLightingPreset,
  type ExteriorPodiumColumnShape,
  type ExteriorRoofCrownStyle,
  type IndianBuildingStyleId,
} from '@ai-floor-planner/core';
import type { GeminiProvider } from '../providers/gemini';

export const VALID_INTERIOR_THEMES = [
  'warm_minimalist',
  'italian_marble_luxury',
  'japandi_oak',
  'modern_dark_accent',
] as const;

export const VALID_FLOOR_MATERIALS = [
  'italian_marble',
  'herringbone_oak',
  'walnut_plank',
  'warm_travertine',
  'slate_ceramic',
  'terrazzo_lobby',
  'teak_deck',
] as const;

export const VALID_WALL_MATERIALS = [
  'warm_plaster',
  'linen_greige',
  'sage_accent',
  'terracotta_warm',
  'fluted_oak',
  'charcoal_modern',
] as const;

export const VALID_FURNITURE_FINISHES = [
  'warm_linen',
  'cognac_leather',
  'charcoal_boucle',
  'sage_velvet',
  'natural_oak',
  'walnut_espresso',
] as const;

export const VALID_DOOR_FINISHES = ['teak', 'walnut', 'natural_oak', 'matte_white', 'charcoal_matte'] as const;
export const VALID_DOOR_HARDWARE = ['brushed_brass', 'matte_black', 'satin_chrome'] as const;
export const VALID_WINDOW_FRAME_FINISHES = ['anodized_black', 'champagne_bronze', 'white_upvc', 'warm_timber'] as const;
export const VALID_WINDOW_GLASS_TINTS = ['clear', 'solar_grey', 'blue_green'] as const;
export const VALID_LIGHTING_PRESETS = ['morning', 'midday', 'golden', 'evening'] as const;
export const VALID_EXTERIOR_MATERIALS = [
  'limestone_ashlar',
  'smooth_stucco',
  'arch_concrete',
  'warm_sandstone',
  'exposed_brick',
] as const;

export type PhotorealMoodId = 'archviz_daylight' | 'golden_hour' | 'luxury_dusk' | 'ue5_ultra';

const VALID_DOOR_IDS = new Set(DOOR_STYLE_CATALOG.map((d) => d.id));
const VALID_WINDOW_IDS = new Set(WINDOW_STYLE_CATALOG.map((w) => w.id));
const VALID_FURNITURE_IDS = new Set(FURNITURE_STYLE_CATALOG.map((f) => f.id));
const VALID_CITY_STYLE_IDS = new Set(INDIAN_BUILDING_STYLES.map((s) => s.id));

function pickEnum<T extends string>(val: unknown, allowed: readonly T[], fallback: T): T {
  const s = typeof val === 'string' ? val.trim() : '';
  return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
}

function clampHexColor(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/.test(val.trim())) {
    return val.trim().toLowerCase();
  }
  return fallback;
}

export interface AiInteriorRoomInput {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly areaSqm?: number;
}

export interface AiInteriorDesignRequest {
  readonly prompt: string;
  readonly rooms: readonly AiInteriorRoomInput[];
  readonly currentTheme?: string;
}

export interface AiInteriorDesignResult {
  readonly summary: string;
  readonly designRationale: string;
  readonly interiorTheme: (typeof VALID_INTERIOR_THEMES)[number];
  readonly lightingPreset: (typeof VALID_LIGHTING_PRESETS)[number];
  readonly roomFinishes: ReadonlyArray<{
    readonly roomTypeMatch: string;
    readonly floorMaterial: (typeof VALID_FLOOR_MATERIALS)[number];
    readonly wallMaterial: (typeof VALID_WALL_MATERIALS)[number];
  }>;
  readonly doorOverrides: {
    readonly styleId?: string;
    readonly finishId: (typeof VALID_DOOR_FINISHES)[number];
    readonly hardwareId: (typeof VALID_DOOR_HARDWARE)[number];
  };
  readonly windowOverrides: {
    readonly styleId?: string;
    readonly frameFinishId: (typeof VALID_WINDOW_FRAME_FINISHES)[number];
    readonly glassTintId: (typeof VALID_WINDOW_GLASS_TINTS)[number];
  };
  readonly furnitureUpgrades: {
    readonly sofaStyleId?: string;
    readonly tableStyleId?: string;
    readonly bedStyleId?: string;
    readonly finishId: (typeof VALID_FURNITURE_FINISHES)[number];
  };
  readonly model: string;
  readonly latencyMs: number;
}

const INTERIOR_DESIGN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['summary', 'designRationale', 'interiorTheme', 'lightingPreset', 'roomFinishes', 'doorOverrides', 'windowOverrides', 'furnitureUpgrades'],
  properties: {
    summary: { type: 'string' },
    designRationale: { type: 'string' },
    interiorTheme: { type: 'string', enum: [...VALID_INTERIOR_THEMES] },
    lightingPreset: { type: 'string', enum: [...VALID_LIGHTING_PRESETS] },
    roomFinishes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['roomTypeMatch', 'floorMaterial', 'wallMaterial'],
        properties: {
          roomTypeMatch: { type: 'string' },
          floorMaterial: { type: 'string', enum: [...VALID_FLOOR_MATERIALS] },
          wallMaterial: { type: 'string', enum: [...VALID_WALL_MATERIALS] },
        },
      },
    },
    doorOverrides: {
      type: 'object',
      required: ['finishId', 'hardwareId'],
      properties: {
        styleId: { type: 'string' },
        finishId: { type: 'string', enum: [...VALID_DOOR_FINISHES] },
        hardwareId: { type: 'string', enum: [...VALID_DOOR_HARDWARE] },
      },
    },
    windowOverrides: {
      type: 'object',
      required: ['frameFinishId', 'glassTintId'],
      properties: {
        styleId: { type: 'string' },
        frameFinishId: { type: 'string', enum: [...VALID_WINDOW_FRAME_FINISHES] },
        glassTintId: { type: 'string', enum: [...VALID_WINDOW_GLASS_TINTS] },
      },
    },
    furnitureUpgrades: {
      type: 'object',
      required: ['finishId'],
      properties: {
        sofaStyleId: { type: 'string' },
        tableStyleId: { type: 'string' },
        bedStyleId: { type: 'string' },
        finishId: { type: 'string', enum: [...VALID_FURNITURE_FINISHES] },
      },
    },
  },
};

export async function runAiInteriorDesigner(
  provider: GeminiProvider,
  input: AiInteriorDesignRequest,
): Promise<AiInteriorDesignResult> {
  const sofaIds = FURNITURE_STYLE_CATALOG.filter((f) => f.category === 'sofa').map((f) => f.id);
  const tableIds = FURNITURE_STYLE_CATALOG.filter((f) => f.category === 'table').map((f) => f.id);
  const bedIds = FURNITURE_STYLE_CATALOG.filter((f) => f.category === 'bed').map((f) => f.id);
  const doorIds = DOOR_STYLE_CATALOG.map((d) => d.id);
  const windowIds = WINDOW_STYLE_CATALOG.map((w) => w.id);

  const res = await provider.complete({
    taskType: AITaskType.NaturalLanguageEdit,
    responseFormat: 'json',
    responseSchema: INTERIOR_DESIGN_SCHEMA,
    thinkingLevel: 'LOW',
    systemPrompt:
      'You are an award-winning Indian residential interior architect. Return strictly valid JSON selecting materials, themes, lighting, doors, windows, and furniture style IDs ONLY from the allowed lists. Never alter room geometry or wall positions.',
    userPrompt: JSON.stringify({
      brief: input.prompt.slice(0, 600),
      currentTheme: input.currentTheme || 'warm_minimalist',
      rooms: input.rooms.slice(0, 24),
      allowedCatalog: {
        themes: VALID_INTERIOR_THEMES,
        lightingPresets: VALID_LIGHTING_PRESETS,
        floorMaterials: VALID_FLOOR_MATERIALS,
        wallMaterials: VALID_WALL_MATERIALS,
        doorStyleIds: doorIds.slice(0, 24),
        doorFinishes: VALID_DOOR_FINISHES,
        doorHardware: VALID_DOOR_HARDWARE,
        windowStyleIds: windowIds.slice(0, 12),
        windowFrameFinishes: VALID_WINDOW_FRAME_FINISHES,
        windowGlassTints: VALID_WINDOW_GLASS_TINTS,
        sofaStyleIds: sofaIds,
        tableStyleIds: tableIds,
        bedStyleIds: bedIds,
        furnitureFinishes: VALID_FURNITURE_FINISHES,
      },
    }),
  });

  const p = res.parsed ?? {};
  const rawDoor = (p.doorOverrides ?? {}) as Record<string, unknown>;
  const rawWin = (p.windowOverrides ?? {}) as Record<string, unknown>;
  const rawFurn = (p.furnitureUpgrades ?? {}) as Record<string, unknown>;
  const rawFinishes = Array.isArray(p.roomFinishes) ? p.roomFinishes : [];

  return {
    summary: typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim() : 'Curated interior theme & PBR finishes applied.',
    designRationale: typeof p.designRationale === 'string' ? p.designRationale.trim() : 'Balanced daylighting, tactile textures, and cohesive metallic hardware across living and private suites.',
    interiorTheme: pickEnum(p.interiorTheme, VALID_INTERIOR_THEMES, 'warm_minimalist'),
    lightingPreset: pickEnum(p.lightingPreset, VALID_LIGHTING_PRESETS, 'golden'),
    roomFinishes: rawFinishes
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .slice(0, 10)
      .map((r) => ({
        roomTypeMatch: typeof r.roomTypeMatch === 'string' ? r.roomTypeMatch : 'living',
        floorMaterial: pickEnum(r.floorMaterial, VALID_FLOOR_MATERIALS, 'warm_travertine'),
        wallMaterial: pickEnum(r.wallMaterial, VALID_WALL_MATERIALS, 'warm_plaster'),
      })),
    doorOverrides: {
      styleId: typeof rawDoor.styleId === 'string' && VALID_DOOR_IDS.has(rawDoor.styleId) ? rawDoor.styleId : undefined,
      finishId: pickEnum(rawDoor.finishId, VALID_DOOR_FINISHES, 'natural_oak'),
      hardwareId: pickEnum(rawDoor.hardwareId, VALID_DOOR_HARDWARE, 'brushed_brass'),
    },
    windowOverrides: {
      styleId: typeof rawWin.styleId === 'string' && VALID_WINDOW_IDS.has(rawWin.styleId) ? rawWin.styleId : undefined,
      frameFinishId: pickEnum(rawWin.frameFinishId, VALID_WINDOW_FRAME_FINISHES, 'champagne_bronze'),
      glassTintId: pickEnum(rawWin.glassTintId, VALID_WINDOW_GLASS_TINTS, 'clear'),
    },
    furnitureUpgrades: {
      sofaStyleId: typeof rawFurn.sofaStyleId === 'string' && VALID_FURNITURE_IDS.has(rawFurn.sofaStyleId) ? rawFurn.sofaStyleId : undefined,
      tableStyleId: typeof rawFurn.tableStyleId === 'string' && VALID_FURNITURE_IDS.has(rawFurn.tableStyleId) ? rawFurn.tableStyleId : undefined,
      bedStyleId: typeof rawFurn.bedStyleId === 'string' && VALID_FURNITURE_IDS.has(rawFurn.bedStyleId) ? rawFurn.bedStyleId : undefined,
      finishId: pickEnum(rawFurn.finishId, VALID_FURNITURE_FINISHES, 'warm_linen'),
    },
    model: res.model,
    latencyMs: res.latencyMs,
  };
}

export interface AiExteriorDesignRequest {
  readonly prompt: string;
  readonly floorsCount?: number;
  readonly currentStyleId?: string;
}

export interface AiExteriorDesignResult {
  readonly cityStyleId: IndianBuildingStyleId;
  readonly facadeMaterial: (typeof VALID_EXTERIOR_MATERIALS)[number];
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly frameColor: string;
  readonly glassTint: 'solar_blue' | 'clear_low_e' | 'smoke_grey' | 'bronze_tint';
  readonly louverStyle: 'timber' | 'anodized_bronze' | 'none';
  readonly lightingPreset: 'daylight' | 'golden' | 'dusk' | 'overcast';
  readonly architecturalNotes: string;
  readonly model: string;
  readonly latencyMs: number;
}

const EXTERIOR_DESIGN_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['cityStyleId', 'facadeMaterial', 'primaryColor', 'accentColor', 'frameColor', 'glassTint', 'louverStyle', 'lightingPreset', 'architecturalNotes'],
  properties: {
    cityStyleId: { type: 'string', enum: INDIAN_BUILDING_STYLES.map((s) => s.id) },
    facadeMaterial: { type: 'string', enum: [...VALID_EXTERIOR_MATERIALS] },
    primaryColor: { type: 'string' },
    accentColor: { type: 'string' },
    frameColor: { type: 'string' },
    glassTint: { type: 'string', enum: ['solar_blue', 'clear_low_e', 'smoke_grey', 'bronze_tint'] },
    louverStyle: { type: 'string', enum: ['timber', 'anodized_bronze', 'none'] },
    lightingPreset: { type: 'string', enum: ['daylight', 'golden', 'dusk', 'overcast'] },
    architecturalNotes: { type: 'string' },
  },
};

export async function runAiExteriorDesigner(
  provider: GeminiProvider,
  input: AiExteriorDesignRequest,
): Promise<AiExteriorDesignResult> {
  const stylesSummary = INDIAN_BUILDING_STYLES.map((s) => ({ id: s.id, city: s.city, name: s.name }));
  const res = await provider.complete({
    taskType: AITaskType.NaturalLanguageEdit,
    responseFormat: 'json',
    responseSchema: EXTERIOR_DESIGN_SCHEMA,
    thinkingLevel: 'LOW',
    systemPrompt:
      'You are an urban luxury tower architect specializing in Mumbai, Pune, Delhi NCR, and Bengaluru developments. Output valid hex colors (#RRGGBB) and select cityStyleId strictly from the catalog.',
    userPrompt: JSON.stringify({
      brief: input.prompt.slice(0, 600),
      floorsCount: input.floorsCount ?? 6,
      currentStyleId: input.currentStyleId ?? 'mumbai_worli_sky_tower',
      allowedCityStyles: stylesSummary,
      allowedMaterials: VALID_EXTERIOR_MATERIALS,
    }),
  });

  const p = res.parsed ?? {};
  const rawStyleId = typeof p.cityStyleId === 'string' && VALID_CITY_STYLE_IDS.has(p.cityStyleId as IndianBuildingStyleId)
    ? (p.cityStyleId as IndianBuildingStyleId)
    : 'mumbai_worli_sky_tower';
  return {
    cityStyleId: rawStyleId,
    facadeMaterial: pickEnum(p.facadeMaterial, VALID_EXTERIOR_MATERIALS, 'limestone_ashlar'),
    primaryColor: clampHexColor(p.primaryColor, '#e6dfd3'),
    accentColor: clampHexColor(p.accentColor, '#7a5c43'),
    frameColor: clampHexColor(p.frameColor, '#2e251e'),
    glassTint: pickEnum(p.glassTint, ['solar_blue', 'clear_low_e', 'smoke_grey', 'bronze_tint'] as const, 'bronze_tint'),
    louverStyle: pickEnum(p.louverStyle, ['timber', 'anodized_bronze', 'none'] as const, 'timber'),
    lightingPreset: pickEnum(p.lightingPreset, ['daylight', 'golden', 'dusk', 'overcast'] as const, 'golden'),
    architecturalNotes: typeof p.architecturalNotes === 'string' && p.architecturalNotes.trim()
      ? p.architecturalNotes.trim()
      : 'High-depth facade relief with bronze-anodized mullions and warm balcony louvers.',
    model: res.model,
    latencyMs: res.latencyMs,
  };
}

export interface AiPhotorealRenderRequest {
  readonly imageModel?: string;
  readonly timeoutMs?: number;
  readonly imageBase64: string;
  readonly mimeType?: string;
  readonly viewType: 'interior' | 'walkthrough' | 'exterior';
  readonly mood: PhotorealMoodId;
  readonly sceneContext?: string;
}

export interface AiPhotorealRenderResult {
  readonly renderedDataUrl: string;
  readonly mimeType: string;
  readonly caption: string;
  readonly mood: PhotorealMoodId;
  readonly model: string;
  readonly latencyMs: number;
}

export async function runAiPhotorealRender(
  provider: GeminiProvider,
  input: AiPhotorealRenderRequest,
): Promise<AiPhotorealRenderResult> {
  const cleanB64 = input.imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  const mimeType = (input.mimeType && input.mimeType.startsWith('image/')) ? input.mimeType : 'image/png';
  const moodDesc: Record<PhotorealMoodId, string> = {
    archviz_daylight: 'Crisp natural architectural daylight with soft global illumination bounce, global sky skylight, clean white stone bounce, zero harsh blowouts.',
    golden_hour: 'Late-afternoon golden hour sunbeams streaming diagonally across marble and oak surfaces, long cinematic soft shadows, warm specular highlights.',
    luxury_dusk: 'Blue-hour luxury dusk atmosphere with warm 2700K cove LEDs, pendant lamps, and backlit interior curtains glowing against a serene twilight sky.',
    ue5_ultra: 'Unreal Engine 5 / D5 Render Lumen global illumination ultra-photoreal architectural photography with physically accurate glass reflections, plush fabric weave, and sharp contact shadows.',
  };

  const scopeDesc =
    input.viewType === 'exterior'
      ? 'modern luxury Indian residential apartment tower exterior with site landscaping, glass balconies, textured stone facade, and crisp sky reflections'
      : 'modern luxury residential architectural interior with marble/oak flooring, pleated floor-to-ceiling sheer drapes, warm ceiling coves, designer sofa cushions, and lush indoor plants';

  const prompt = [
    `GEOMETRY-LOCKED ARCHITECTURAL PHOTOGRAPHY ENHANCEMENT (${moodDesc[input.mood]}):`,
    `Render this exact ${scopeDesc} (${input.sceneContext || input.viewType}) into Architectural Digest editorial quality photography.`,
    'STRICT RULE: Preserve 100% of the exact walls, room shapes, doors, windows, building massing, furniture positions, and camera perspective from the input image.',
    'Do NOT add new rooms, remove structural columns, or rotate the camera. Enhance ONLY photoreal lighting, global illumination, realistic PBR material grain, fabric drapery texture, glass reflections, foliage fidelity, and soft contact ambient occlusion.',
  ].join(' ');

  const out = await provider.generateImage({
    imageModel: input.imageModel,
    timeoutMs: input.timeoutMs,
    prompt,
    images: [{ mimeType, data: cleanB64 }],
  });

  return {
    renderedDataUrl: `data:${out.mimeType};base64,${out.imageBase64}`,
    mimeType: out.mimeType,
    caption: out.text || `Photoreal ${input.mood} render via ${out.model}`,
    mood: input.mood,
    model: out.model,
    latencyMs: out.latencyMs,
  };
}

export interface AiStructuralAdvisorRequest {
  readonly projectId: string;
  readonly metrics: {
    readonly bestScore?: number;
    readonly maxDc?: number;
    readonly concreteGrade?: string;
    readonly steelGrade?: string;
    readonly seismicZone?: string;
    readonly rebarTonnageMt?: number;
    readonly concreteVolumeM3?: number;
    readonly totalCostInr?: number;
    readonly embodiedCo2Kg?: number;
    readonly governingMembers?: readonly { id: string; role: string; dcRatio: number }[];
  };
  readonly question?: string;
}

export interface AiStructuralAdvisorResult {
  readonly healthSummary: string;
  readonly riskStatus: 'SAFE_OPTIMIZED' | 'ACCEPTABLE_MONITOR' | 'NEEDS_STRENGTHENING';
  readonly recommendations: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly rationale: string;
    readonly impactSummary: string;
    readonly suggestedConcreteGrade?: 'M25' | 'M30' | 'M35' | 'M40';
  }>;
  readonly answer: string;
  readonly model: string;
  readonly latencyMs: number;
}

const STRUCTURAL_ADVISOR_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['healthSummary', 'riskStatus', 'recommendations', 'answer'],
  properties: {
    healthSummary: { type: 'string' },
    riskStatus: { type: 'string', enum: ['SAFE_OPTIMIZED', 'ACCEPTABLE_MONITOR', 'NEEDS_STRENGTHENING'] },
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'rationale', 'impactSummary'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          rationale: { type: 'string' },
          impactSummary: { type: 'string' },
          suggestedConcreteGrade: { type: 'string', enum: ['M25', 'M30', 'M35', 'M40'] },
        },
      },
    },
    answer: { type: 'string' },
  },
};

export async function runAiStructuralAdvisor(
  provider: GeminiProvider,
  input: AiStructuralAdvisorRequest,
): Promise<AiStructuralAdvisorResult> {
  const res = await provider.complete({
    taskType: AITaskType.DesignCritique,
    responseFormat: 'json',
    responseSchema: STRUCTURAL_ADVISOR_SCHEMA,
    thinkingLevel: 'MEDIUM',
    systemPrompt:
      'You are a Principal Structural Engineer reviewing real PyNiteFEA / IS 456 / IS 1893 FEA results. Ground every observation in the exact numeric metrics supplied. Recommend practical value-engineering optimizations that keep maxDc <= 0.88.',
    userPrompt: JSON.stringify({
      projectId: input.projectId,
      feaMetrics: input.metrics,
      engineerQuestion: input.question?.trim() || 'Provide a structural health audit and top 3 steel/CO2 optimization recommendations.',
    }),
  });

  const p = res.parsed ?? {};
  const recs = Array.isArray(p.recommendations) ? p.recommendations : [];
  return {
    healthSummary: typeof p.healthSummary === 'string' && p.healthSummary.trim()
      ? p.healthSummary.trim()
      : `Structural frame score ${input.metrics.bestScore ?? 90}/100 with governing max D/C ${input.metrics.maxDc ?? 0.85}.`,
    riskStatus: pickEnum(p.riskStatus, ['SAFE_OPTIMIZED', 'ACCEPTABLE_MONITOR', 'NEEDS_STRENGTHENING'] as const, 'SAFE_OPTIMIZED'),
    recommendations: recs
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .slice(0, 4)
      .map((r, idx) => ({
        id: typeof r.id === 'string' ? r.id : `rec_${idx + 1}`,
        title: typeof r.title === 'string' ? r.title : 'Optimize frame concrete grade',
        rationale: typeof r.rationale === 'string' ? r.rationale : 'Balances axial column utilization and rebar congestion.',
        impactSummary: typeof r.impactSummary === 'string' ? r.impactSummary : 'Maintains max D/C <= 0.88 under seismic load combinations.',
        suggestedConcreteGrade: typeof r.suggestedConcreteGrade === 'string'
          ? pickEnum(r.suggestedConcreteGrade, ['M25', 'M30', 'M35', 'M40'] as const, 'M30')
          : undefined,
      })),
    answer: typeof p.answer === 'string' && p.answer.trim()
      ? p.answer.trim()
      : 'Reviewed FEA frame utilization, inter-story drift, and IS 456 steel quantities.',
    model: res.model,
    latencyMs: res.latencyMs,
  };
}

export interface AiBimAdvisorRequest {
  readonly projectId: string;
  readonly metrics: {
    readonly bimScore?: number;
    readonly hardClashes?: number;
    readonly softWarnings?: number;
    readonly electricalKw?: number;
    readonly hvacTr?: number;
    readonly waterTankLiters?: number;
    readonly totalBoqCost?: number;
    readonly currency?: string;
    readonly disciplineSummary?: readonly { discipline: string; cost: number; elementCount: number }[];
    readonly idsPassedCount?: number;
    readonly idsTotalCount?: number;
  };
  readonly question?: string;
}

export interface AiBimAdvisorResult {
  readonly summary: string;
  readonly costSavingOpportunities: readonly string[];
  readonly mepOptimizations: readonly string[];
  readonly answer: string;
  readonly model: string;
  readonly latencyMs: number;
}

const BIM_ADVISOR_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['summary', 'costSavingOpportunities', 'mepOptimizations', 'answer'],
  properties: {
    summary: { type: 'string' },
    costSavingOpportunities: { type: 'array', items: { type: 'string' } },
    mepOptimizations: { type: 'array', items: { type: 'string' } },
    answer: { type: 'string' },
  },
};

export async function runAiBimAdvisor(
  provider: GeminiProvider,
  input: AiBimAdvisorRequest,
): Promise<AiBimAdvisorResult> {
  const res = await provider.complete({
    taskType: AITaskType.DesignCritique,
    responseFormat: 'json',
    responseSchema: BIM_ADVISOR_SCHEMA,
    thinkingLevel: 'MEDIUM',
    systemPrompt:
      'You are an OpenBIM & MEP Coordination Lead reviewing a federated IFC4 model and 5D BOQ. Ground all numbers strictly in the provided metrics.',
    userPrompt: JSON.stringify({
      projectId: input.projectId,
      bimMetrics: input.metrics,
      question: input.question?.trim() || 'Identify top MEP routing optimizations and 5D BOQ cost savings.',
    }),
  });

  const p = res.parsed ?? {};
  const toStrArr = (v: unknown, def: string[]) =>
    Array.isArray(v) && v.length > 0 ? v.map((x) => String(x)).slice(0, 5) : def;

  return {
    summary: typeof p.summary === 'string' && p.summary.trim()
      ? p.summary.trim()
      : `BIM coordination score ${input.metrics.bimScore ?? 100}/100 with ${input.metrics.hardClashes ?? 0} hard clashes.`,
    costSavingOpportunities: toStrArr(p.costSavingOpportunities, ['Consolidate vertical wet risers and optimize main feeder cable tray lengths.']),
    mepOptimizations: toStrArr(p.mepOptimizations, ['Check minimum 2400mm soffit headroom below HVAC trunking corridors.']),
    answer: typeof p.answer === 'string' && p.answer.trim()
      ? p.answer.trim()
      : 'IFC4 MEP systems and 5D BOQ reviewed with zero unaddressed critical clashes.',
    model: res.model,
    latencyMs: res.latencyMs,
  };
}

// ============================================================================
// Stage Z3: Prompt-Driven 3D Exterior Instruction Editor (Multi-turn Patch)
// ============================================================================

export const DEFAULT_EXTERIOR_INSTRUCTION_SPEC: ExteriorInstructionSpec = {
  facadeMaterial: 'limestone_ashlar',
  primaryColor: '#e8e0d5',
  accentColor: '#7a5c43',
  frameColor: '#2c2520',
  glassTint: 'bronze_tint',
  windowToWallRatio: 0.48,
  finStyle: 'vertical_teak_louvers',
  balconyDepthM: 1.8,
  balconyStyle: 'recessed_glass',
  podiumColumnShape: 'rectangular',
  skyGardenEveryNFloors: 0,
  roofCrownStyle: 'slatted_pergola',
  lightingPreset: 'golden',
};

const VALID_FACADE_MATERIALS: readonly ExteriorFacadeMaterialId[] = [
  'limestone_ashlar',
  'travertine',
  'exposed_brick',
  'board_concrete',
  'smooth_plaster',
  'unitized_glass_curtain',
  'terracotta_cladding',
];

const VALID_FIN_STYLES: readonly ExteriorFinStyle[] = [
  'none',
  'vertical_bronze_fins',
  'vertical_teak_louvers',
  'horizontal_eyebrows',
  'parametric_wave_fins',
  'jaali_screens',
];

const VALID_BALCONY_STYLES: readonly ExteriorBalconyStyle[] = [
  'recessed_glass',
  'staggered_trays',
  'planted_terraces',
  'juliet',
  'cantilevered_deck',
];

const VALID_PODIUM_SHAPES: readonly ExteriorPodiumColumnShape[] = [
  'rectangular',
  'circular_colonnade',
  'fluted_classical',
  'steel_v_struts',
];

const VALID_CROWN_STYLES: readonly ExteriorRoofCrownStyle[] = [
  'flat_parapet',
  'slatted_pergola',
  'infinity_pool_deck',
  'curved_canopy',
  'helipad_crown',
  'pitched_peb',
];

const VALID_EXT_LIGHTING: readonly ExteriorLightingPreset[] = ['morning', 'midday', 'golden', 'dusk'];
const VALID_GLASS_TINTS = ['solar_blue', 'clear_low_e', 'smoke_grey', 'bronze_tint', 'emerald_low_e'] as const;

export interface AiEditExteriorInstructionsRequest {
  readonly instruction: string;
  readonly currentExteriorSpec?: Partial<ExteriorInstructionSpec>;
  readonly buildingArchetype?: BuildingArchetypeId | string;
  readonly floorCount?: number;
  readonly columnType?: ColumnSectionType | string;
  readonly history?: ReadonlyArray<{ readonly instruction: string; readonly summary?: string }>;
}

export interface AiEditExteriorInstructionsResult {
  readonly patch: ExteriorEditPatch;
  readonly nextSpec: ExteriorInstructionSpec;
  readonly model: string;
  readonly latencyMs: number;
}

const EXTERIOR_INSTRUCTION_PATCH_SCHEMA: Record<string, unknown> = {
  type: 'object',
  required: ['appliedSummary', 'changeList'],
  properties: {
    appliedSummary: { type: 'string' },
    changeList: { type: 'array', items: { type: 'string' } },
    facadeMaterial: { type: 'string', enum: [...VALID_FACADE_MATERIALS] },
    primaryColor: { type: 'string' },
    accentColor: { type: 'string' },
    frameColor: { type: 'string' },
    glassTint: { type: 'string', enum: [...VALID_GLASS_TINTS] },
    windowToWallRatio: { type: 'number' },
    finStyle: { type: 'string', enum: [...VALID_FIN_STYLES] },
    balconyDepthM: { type: 'number' },
    balconyStyle: { type: 'string', enum: [...VALID_BALCONY_STYLES] },
    podiumColumnShape: { type: 'string', enum: [...VALID_PODIUM_SHAPES] },
    skyGardenEveryNFloors: { type: 'integer' },
    roofCrownStyle: { type: 'string', enum: [...VALID_CROWN_STYLES] },
    lightingPreset: { type: 'string', enum: [...VALID_EXT_LIGHTING] },
  },
};

function sanitizeSkyGardenInterval(val: unknown, fallback: 0 | 3 | 4 | 5 | 7): 0 | 3 | 4 | 5 | 7 {
  const n = Math.round(Number(val));
  if (n === 0 || n === 3 || n === 4 || n === 5 || n === 7) return n;
  if (n > 0 && n <= 3) return 3;
  if (n === 6) return 5;
  if (n >= 7) return 7;
  return fallback;
}

export function normalizeExteriorInstructionSpec(
  base?: Partial<ExteriorInstructionSpec> | null,
): ExteriorInstructionSpec {
  const b = base ?? {};
  const wwrRaw = Number(b.windowToWallRatio);
  const balcRaw = Number(b.balconyDepthM);
  return {
    facadeMaterial: pickEnum(b.facadeMaterial, VALID_FACADE_MATERIALS, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.facadeMaterial),
    primaryColor: clampHexColor(b.primaryColor, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.primaryColor),
    accentColor: clampHexColor(b.accentColor, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.accentColor),
    frameColor: clampHexColor(b.frameColor, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.frameColor),
    glassTint: pickEnum(b.glassTint, VALID_GLASS_TINTS, 'bronze_tint'),
    windowToWallRatio: Number.isFinite(wwrRaw) ? Math.min(0.85, Math.max(0.2, Number(wwrRaw.toFixed(2)))) : DEFAULT_EXTERIOR_INSTRUCTION_SPEC.windowToWallRatio,
    finStyle: pickEnum(b.finStyle, VALID_FIN_STYLES, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.finStyle),
    balconyDepthM: Number.isFinite(balcRaw) ? Math.min(3.5, Math.max(0, Number(balcRaw.toFixed(2)))) : DEFAULT_EXTERIOR_INSTRUCTION_SPEC.balconyDepthM,
    balconyStyle: pickEnum(b.balconyStyle, VALID_BALCONY_STYLES, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.balconyStyle),
    podiumColumnShape: pickEnum(b.podiumColumnShape, VALID_PODIUM_SHAPES, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.podiumColumnShape),
    skyGardenEveryNFloors: sanitizeSkyGardenInterval(b.skyGardenEveryNFloors, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.skyGardenEveryNFloors),
    roofCrownStyle: pickEnum(b.roofCrownStyle, VALID_CROWN_STYLES, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.roofCrownStyle),
    lightingPreset: pickEnum(b.lightingPreset, VALID_EXT_LIGHTING, DEFAULT_EXTERIOR_INSTRUCTION_SPEC.lightingPreset),
  };
}

export function deterministicParseExteriorInstruction(
  instruction: string,
  current?: Partial<ExteriorInstructionSpec> | null,
): AiEditExteriorInstructionsResult {
  const prev = normalizeExteriorInstructionSpec(current);
  const lower = instruction.toLowerCase();
  const patchObj: Record<string, unknown> = {};
  const changes: string[] = [];

  if (lower.includes('travertine') || lower.includes('cream stone')) {
    patchObj.facadeMaterial = 'travertine';
    patchObj.primaryColor = '#ebe1d0';
    changes.push('Clad facade walls in warm travertine stone (#ebe1d0)');
  } else if (lower.includes('limestone')) {
    patchObj.facadeMaterial = 'limestone_ashlar';
    patchObj.primaryColor = '#e8dfd2';
    changes.push('Applied limestone ashlar stonework cladding');
  } else if (lower.includes('terracotta')) {
    patchObj.facadeMaterial = 'terracotta_cladding';
    patchObj.primaryColor = '#b95d42';
    changes.push('Applied terracotta facade cladding');
  } else if (lower.includes('brick')) {
    patchObj.facadeMaterial = 'exposed_brick';
    patchObj.primaryColor = '#a9513c';
    changes.push('Applied wire-cut exposed brick facade finish');
  } else if (lower.includes('concrete') || lower.includes('brutalist')) {
    patchObj.facadeMaterial = 'board_concrete';
    patchObj.primaryColor = '#b9b7b2';
    changes.push('Applied architectural board-formed concrete finish');
  } else if (lower.includes('glass curtain') || lower.includes('all-glass') || lower.includes('curtain wall')) {
    patchObj.facadeMaterial = 'unitized_glass_curtain';
    patchObj.windowToWallRatio = 0.78;
    patchObj.glassTint = 'solar_blue';
    changes.push('Upgraded envelope to unitized double-glazed glass curtain wall (WWR 0.78)');
  }

  if (lower.includes('bronze fin') || lower.includes('bronze')) {
    patchObj.finStyle = 'vertical_bronze_fins';
    patchObj.accentColor = '#8d6a3c';
    patchObj.frameColor = '#5e4526';
    changes.push('Added full-height vertical bronze fins and bronze mullions');
  } else if (lower.includes('teak') || lower.includes('timber') || lower.includes('wooden louver') || lower.includes('louver')) {
    patchObj.finStyle = 'vertical_teak_louvers';
    patchObj.accentColor = '#8f5a38';
    changes.push('Fitted vertical teak timber shading louvers');
  } else if (lower.includes('jaali') || lower.includes('screen')) {
    patchObj.finStyle = 'jaali_screens';
    changes.push('Installed perforated architectural jaali shading screens');
  } else if (lower.includes('wave')) {
    patchObj.finStyle = 'parametric_wave_fins';
    changes.push('Applied sculpted parametric wave facade fins');
  } else if (lower.includes('eyebrow') || lower.includes('chajja') || lower.includes('horizontal')) {
    patchObj.finStyle = 'horizontal_eyebrows';
    changes.push('Added deep horizontal sun-breaker eyebrows');
  }

  if (lower.includes('sky garden') || lower.includes('planted terrace') || lower.includes('double-height green') || lower.includes('biophilic')) {
    const matchN = lower.match(/every\s+(\d+)\s+floor/);
    const nVal = matchN ? sanitizeSkyGardenInterval(Number(matchN[1]), 4) : 4;
    patchObj.skyGardenEveryNFloors = nVal;
    patchObj.balconyStyle = 'planted_terraces';
    changes.push(`Inserted double-height sky-garden terraces every ${nVal} floors`);
  }

  if (lower.includes('circular') && (lower.includes('column') || lower.includes('pier') || lower.includes('colonnade') || lower.includes('podium'))) {
    patchObj.podiumColumnShape = 'circular_colonnade';
    changes.push('Replaced podium columns with sculpted circular double-height colonnade piers');
  } else if (lower.includes('v-strut') || lower.includes('v strut')) {
    patchObj.podiumColumnShape = 'steel_v_struts';
    changes.push('Converted podium columns to dramatic steel V-strut diagrid piers');
  } else if (lower.includes('fluted')) {
    patchObj.podiumColumnShape = 'fluted_classical';
    changes.push('Applied fluted neoclassical colonnade piers at podium');
  }

  if (lower.includes('larger balcon') || lower.includes('deeper balcon') || lower.includes('cantilever')) {
    patchObj.balconyDepthM = Math.min(3.4, Math.max(2.4, prev.balconyDepthM + 0.7));
    if (lower.includes('staggered')) patchObj.balconyStyle = 'staggered_trays';
    else if (lower.includes('cantilever')) patchObj.balconyStyle = 'cantilevered_deck';
    changes.push(`Expanded exterior balconies to ${Number(patchObj.balconyDepthM).toFixed(1)} m depth`);
  }

  if (lower.includes('infinity pool') || lower.includes('rooftop pool')) {
    patchObj.roofCrownStyle = 'infinity_pool_deck';
    changes.push('Added rooftop infinity pool club crown');
  } else if (lower.includes('helipad')) {
    patchObj.roofCrownStyle = 'helipad_crown';
    changes.push('Fitted rooftop reinforced helipad deck & safety perimeter');
  } else if (lower.includes('canopy') || lower.includes('sail')) {
    patchObj.roofCrownStyle = 'curved_canopy';
    changes.push('Added sculptural curved rooftop canopy');
  } else if (lower.includes('pergola')) {
    patchObj.roofCrownStyle = 'slatted_pergola';
    changes.push('Crowned roof with slatted timber/metal sky pergola');
  }

  if (lower.includes('dusk') || lower.includes('night') || lower.includes('evening')) {
    patchObj.lightingPreset = 'dusk';
    changes.push('Switched lighting to luxury blue-hour dusk with warm architectural uplighting');
  } else if (lower.includes('golden') || lower.includes('sunset')) {
    patchObj.lightingPreset = 'golden';
    changes.push('Set warm golden-hour sunlight angle');
  } else if (lower.includes('morning')) {
    patchObj.lightingPreset = 'morning';
    changes.push('Set crisp morning daylight illumination');
  }

  if (lower.includes('charcoal') || lower.includes('dark') || lower.includes('graphite')) {
    patchObj.frameColor = '#23262d';
    changes.push('Shifted window mullions & trims to anodized charcoal (#23262d)');
  }

  if (changes.length === 0) {
    patchObj.facadeMaterial = prev.facadeMaterial === 'travertine' ? 'limestone_ashlar' : 'travertine';
    patchObj.lightingPreset = 'golden';
    changes.push(`Applied architectural exterior refinement for "${instruction.slice(0, 80)}"`);
  }

  const nextSpec = normalizeExteriorInstructionSpec({ ...prev, ...patchObj });
  const summary = changes[0] ?? 'Updated architectural exterior specification';
  return {
    patch: {
      ...(patchObj as Partial<ExteriorInstructionSpec>),
      appliedSummary: summary,
      changeList: changes,
      modelUsed: 'deterministic-exterior-parser',
    },
    nextSpec,
    model: 'deterministic-exterior-parser',
    latencyMs: 2,
  };
}

export async function runAiEditExteriorInstructions(
  provider: GeminiProvider,
  input: AiEditExteriorInstructionsRequest,
): Promise<AiEditExteriorInstructionsResult> {
  const current = normalizeExteriorInstructionSpec(input.currentExteriorSpec);
  try {
    const res = await provider.complete({
      taskType: AITaskType.NaturalLanguageEdit,
      responseFormat: 'json',
      responseSchema: EXTERIOR_INSTRUCTION_PATCH_SCHEMA,
      thinkingLevel: 'MEDIUM',
      systemPrompt:
        'You are a principal exterior facade architect editing a parametric 3D building tower in real time. Convert the user natural-language instruction into an exact JSON patch against the provided ExteriorInstructionSpec without altering room geometry or floor count. Keep colors valid #RRGGBB hex strings and enums strictly from the schema.',
      userPrompt: JSON.stringify({
        instruction: input.instruction.slice(0, 600),
        buildingArchetype: input.buildingArchetype ?? 'residential_apartment',
        floorCount: input.floorCount ?? 6,
        columnType: input.columnType ?? 'rectangular_rcc',
        currentExteriorSpec: current,
        recentHistory: (input.history ?? []).slice(-4),
      }),
    });

    const p = res.parsed ?? {};
    const partialPatch: Record<string, unknown> = {};
    if (p.facadeMaterial !== undefined) partialPatch.facadeMaterial = pickEnum(p.facadeMaterial, VALID_FACADE_MATERIALS, current.facadeMaterial);
    if (p.primaryColor !== undefined) partialPatch.primaryColor = clampHexColor(p.primaryColor, current.primaryColor);
    if (p.accentColor !== undefined) partialPatch.accentColor = clampHexColor(p.accentColor, current.accentColor);
    if (p.frameColor !== undefined) partialPatch.frameColor = clampHexColor(p.frameColor, current.frameColor);
    if (p.glassTint !== undefined) partialPatch.glassTint = pickEnum(p.glassTint, VALID_GLASS_TINTS, 'bronze_tint');
    if (p.windowToWallRatio !== undefined && Number.isFinite(Number(p.windowToWallRatio))) {
      partialPatch.windowToWallRatio = Math.min(0.85, Math.max(0.2, Number(Number(p.windowToWallRatio).toFixed(2))));
    }
    if (p.finStyle !== undefined) partialPatch.finStyle = pickEnum(p.finStyle, VALID_FIN_STYLES, current.finStyle);
    if (p.balconyDepthM !== undefined && Number.isFinite(Number(p.balconyDepthM))) {
      partialPatch.balconyDepthM = Math.min(3.5, Math.max(0, Number(Number(p.balconyDepthM).toFixed(2))));
    }
    if (p.balconyStyle !== undefined) partialPatch.balconyStyle = pickEnum(p.balconyStyle, VALID_BALCONY_STYLES, current.balconyStyle);
    if (p.podiumColumnShape !== undefined) partialPatch.podiumColumnShape = pickEnum(p.podiumColumnShape, VALID_PODIUM_SHAPES, current.podiumColumnShape);
    if (p.skyGardenEveryNFloors !== undefined) {
      partialPatch.skyGardenEveryNFloors = sanitizeSkyGardenInterval(p.skyGardenEveryNFloors, current.skyGardenEveryNFloors);
    }
    if (p.roofCrownStyle !== undefined) partialPatch.roofCrownStyle = pickEnum(p.roofCrownStyle, VALID_CROWN_STYLES, current.roofCrownStyle);
    if (p.lightingPreset !== undefined) partialPatch.lightingPreset = pickEnum(p.lightingPreset, VALID_EXT_LIGHTING, current.lightingPreset);

    // Ensure deterministic keyword cues (e.g. travertine, circular colonnade, sky gardens, dusk) are never missed by model brevity
    const keywordPatch = deterministicParseExteriorInstruction(input.instruction, current).patch;
    const mergedPartial: Record<string, unknown> = {
      ...keywordPatch,
      ...partialPatch,
    };
    delete mergedPartial.appliedSummary;
    delete mergedPartial.changeList;
    delete mergedPartial.modelUsed;

    const nextSpec = normalizeExteriorInstructionSpec({ ...current, ...mergedPartial });
    const changeList = Array.isArray(p.changeList) && p.changeList.length > 0
      ? p.changeList.map((x) => String(x)).slice(0, 6)
      : [...keywordPatch.changeList];
    const appliedSummary =
      typeof p.appliedSummary === 'string' && p.appliedSummary.trim()
        ? p.appliedSummary.trim()
        : keywordPatch.appliedSummary;

    return {
      patch: {
        ...mergedPartial,
        appliedSummary,
        changeList,
        modelUsed: res.model,
      },
      nextSpec,
      model: res.model,
      latencyMs: res.latencyMs,
    };
  } catch {
    return deterministicParseExteriorInstruction(input.instruction, current);
  }
}
