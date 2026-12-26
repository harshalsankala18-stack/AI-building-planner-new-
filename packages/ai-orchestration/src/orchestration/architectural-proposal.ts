import {
  type AIImageInput,
  type AIProvider,
  type BuildingMassingShape,
  type BuildingShape,
  type MultiSheetApartmentConfig,
  AITaskType,
  mapBuildingShapeToMassingShape,
  mapMassingShapeToBuildingShape,
  mixedUnitSpecs,
  parseMixedUnitProgram,
} from '@ai-floor-planner/core';
import { GEMINI_SUPPORTED_IMAGE_MIME_TYPES } from '../providers/gemini';
import { sanitizeSecrets } from '../providers/http';

const BRIEF_CACHE_TTL_MS = 5 * 60 * 1000;
const providerProposalCache = new WeakMap<
  object,
  Map<string, { expiresAt: number; result: ArchitecturalProposalResult }>
>();

function buildProposalCacheKey(
  config: MultiSheetApartmentConfig,
  seed: number,
  rejected: readonly string[],
  hasImage: boolean,
): string {
  const normPrompt = (config.aiPrompt ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const unitsKey = (config.units ?? []).map((u) => `${u.bhkType}:${u.targetCarpetSqFt ?? ''}`).join(',');
  return [
    config.plotWidthMm,
    config.plotDepthMm,
    config.roadWidthMm,
    config.verticalStackType,
    config.numTypicalFloors,
    config.flatsPerFloor,
    unitsKey,
    seed,
    rejected.join('|'),
    normPrompt,
    hasImage ? (config.referenceImage?.dataUrl?.slice(0, 64) ?? 'img') : 'no-img',
  ].join('::');
}

export const BUILDING_MASSING_SHAPES: readonly BuildingMassingShape[] = [
  'COMPACT_DOUBLE_LOADED',
  'H_SHAPE_WING',
  'T_SHAPE_WING',
  'U_SHAPE_COURTYARD',
  'L_SHAPE_CORNER',
  'CRUCIFORM_PLUS',
  'CURVED_ARC',
  'PINWHEEL_CLUSTER',
  'STEPPED_OFFSET_BLOCK',
];

function normalizeBriefSpelling(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\bcental\b/gi, 'central')
    .replace(/\bdiffer(?:e?nt|ant)\b/gi, 'different')
    .replace(/\bdiffrent\b/gi, 'different')
    .replace(/\bapartement(s?)\b/gi, 'apartment$1')
    .replace(/\bappartment(s?)\b/gi, 'apartment$1')
    .replace(/\bvaastu\b|\bvasthu\b/gi, 'vastu')
    .replace(/\bventilatation\b/gi, 'ventilation');
}

export type RoomSlicingArchetypeId =
  | 'CENTRAL_LIVING_SPLIT_BEDROOMS'
  | 'CORNER_L_LIVING_REAR_SLEEPING'
  | 'FRONT_BALCONY_OPEN_KITCHEN'
  | 'LINEAR_TANDEM_DEEP_PLATE'
  | 'MIRRORED_WET_CORE_STACK';

export const ROOM_SLICING_ARCHETYPES: readonly RoomSlicingArchetypeId[] = [
  'CENTRAL_LIVING_SPLIT_BEDROOMS',
  'CORNER_L_LIVING_REAR_SLEEPING',
  'FRONT_BALCONY_OPEN_KITCHEN',
  'LINEAR_TANDEM_DEEP_PLATE',
  'MIRRORED_WET_CORE_STACK',
];

export type ProposalTopologyFamilyId =
  | 'CENTRAL_CORE_SPINE'
  | 'DUAL_WING'
  | 'SIDE_CORE'
  | 'CENTRAL_COURTYARD'
  | 'LINEAR_SINGLE_LOADED'
  | 'PERIMETER_HABITABLE'
  | 'SPLIT_CORE';

export interface ReferenceSpatialGraph {
  readonly detectedCorePosition: 'CENTRAL' | 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'SPLIT';
  readonly detectedCorridorAxis: 'HORIZONTAL' | 'VERTICAL' | 'RING';
  readonly relativeRoomCentroids: ReadonlyArray<{
    readonly roomType: string;
    readonly nx: number;
    readonly ny: number;
  }>;
  readonly balconyEdges: readonly ('NORTH' | 'SOUTH' | 'EAST' | 'WEST')[];
  readonly wetCoreClustering: 'SHARED_SHAFT' | 'PERIMETER' | 'MIXED';
}

export interface ArchitecturalProposal {
  readonly preferredTopologyFamily: ProposalTopologyFamilyId;
  readonly preferredArchetype: RoomSlicingArchetypeId;
  readonly buildingMassingShape: BuildingMassingShape;
  readonly maxOtsRatio?: number;
  readonly corePlacement: 'CENTRAL' | 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' | 'SPLIT';
  readonly ventilationStrategy: 'PERIMETER_ONLY' | 'SIDE_SHAFTS' | 'CENTRAL_COURTYARD';
  readonly noOts: boolean;
  readonly centerBuildingInEnvelope: boolean;
  readonly targetAreaSqFt?: number;
  readonly areaTargetScope?: 'GROSS_FLOOR_AREA' | 'FLOOR_TOTAL_CARPET' | 'PER_APARTMENT_CARPET';
  readonly bedroomBalconies: 'ALL_BEDROOMS' | 'MASTER_ONLY' | 'STANDARD';
  readonly kitchenStyle: 'OPEN' | 'ENCLOSED';
  readonly kitchenSize: 'LARGER' | 'STANDARD';
  readonly vastuPreferences: {
    readonly kitchenQuadrant: 'SE' | 'NW' | 'ANY';
    readonly masterBedroomQuadrant: 'SW' | 'ANY';
    readonly entranceDirection: 'NORTH' | 'EAST' | 'WEST' | 'SOUTH' | 'ANY';
  };
  readonly designRationale: string;
  readonly referenceSpatialGraph?: ReferenceSpatialGraph;
  readonly buildingType?: 'house' | 'villa' | 'apartment';
  readonly zoningPreferences?: {
    readonly foyer?: boolean;
    readonly passage?: boolean;
    readonly wetCoreGrouping?: boolean;
    readonly otsCount?: number;
  };
  readonly structuralHint?: {
    readonly preferredGridSpanMm?: number;
  };
}

export interface ArchitecturalProposalTelemetry {
  readonly geminiInvoked: boolean;
  readonly provider: string;
  readonly modelUsed: string;
  readonly latencyMs: number;
  readonly fallbackTriggered: boolean;
  readonly fallbackReason?: string;
  readonly referenceImageUsedForGeometry: boolean;
}

export interface ArchitecturalProposalResult {
  readonly proposal: ArchitecturalProposal;
  readonly telemetry: ArchitecturalProposalTelemetry;
  readonly enrichedConfig: MultiSheetApartmentConfig;
}

export const ARCHITECTURAL_PROPOSAL_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    preferredTopologyFamily: {
      type: 'string',
      enum: [
        'CENTRAL_CORE_SPINE',
        'DUAL_WING',
        'SIDE_CORE',
        'CENTRAL_COURTYARD',
        'LINEAR_SINGLE_LOADED',
        'PERIMETER_HABITABLE',
        'SPLIT_CORE',
      ],
    },
    preferredArchetype: {
      type: 'string',
      enum: ROOM_SLICING_ARCHETYPES,
    },
    buildingMassingShape: {
      type: 'string',
      enum: BUILDING_MASSING_SHAPES,
    },
    maxOtsRatio: { type: 'number' },
    corePlacement: {
      type: 'string',
      enum: ['CENTRAL', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'SPLIT'],
    },
    ventilationStrategy: {
      type: 'string',
      enum: ['PERIMETER_ONLY', 'SIDE_SHAFTS', 'CENTRAL_COURTYARD'],
    },
    noOts: { type: 'boolean' },
    centerBuildingInEnvelope: { type: 'boolean' },
    targetAreaSqFt: { type: 'number' },
    areaTargetScope: {
      type: 'string',
      enum: ['GROSS_FLOOR_AREA', 'FLOOR_TOTAL_CARPET', 'PER_APARTMENT_CARPET'],
    },
    bedroomBalconies: {
      type: 'string',
      enum: ['ALL_BEDROOMS', 'MASTER_ONLY', 'STANDARD'],
    },
    kitchenStyle: {
      type: 'string',
      enum: ['OPEN', 'ENCLOSED'],
    },
    kitchenSize: {
      type: 'string',
      enum: ['LARGER', 'STANDARD'],
    },
    vastuPreferences: {
      type: 'object',
      properties: {
        kitchenQuadrant: { type: 'string', enum: ['SE', 'NW', 'ANY'] },
        masterBedroomQuadrant: { type: 'string', enum: ['SW', 'ANY'] },
        entranceDirection: { type: 'string', enum: ['NORTH', 'EAST', 'WEST', 'SOUTH', 'ANY'] },
      },
      required: ['kitchenQuadrant', 'masterBedroomQuadrant', 'entranceDirection'],
    },
    designRationale: { type: 'string' },
    buildingType: { type: 'string', enum: ['house', 'villa', 'apartment'] },
    zoningPreferences: {
      type: 'object',
      properties: {
        foyer: { type: 'boolean' },
        passage: { type: 'boolean' },
        wetCoreGrouping: { type: 'boolean' },
        otsCount: { type: 'number' },
      },
    },
    structuralHint: {
      type: 'object',
      properties: {
        preferredGridSpanMm: { type: 'number' },
      },
    },
    referenceSpatialGraph: {
      type: 'object',
      properties: {
        detectedCorePosition: { type: 'string', enum: ['CENTRAL', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'SPLIT'] },
        detectedCorridorAxis: { type: 'string', enum: ['HORIZONTAL', 'VERTICAL', 'RING'] },
        relativeRoomCentroids: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              roomType: { type: 'string' },
              nx: { type: 'number' },
              ny: { type: 'number' },
            },
            required: ['roomType', 'nx', 'ny'],
          },
        },
        balconyEdges: {
          type: 'array',
          items: { type: 'string', enum: ['NORTH', 'SOUTH', 'EAST', 'WEST'] },
        },
        wetCoreClustering: { type: 'string', enum: ['SHARED_SHAFT', 'PERIMETER', 'MIXED'] },
      },
      required: ['detectedCorePosition', 'detectedCorridorAxis', 'relativeRoomCentroids', 'balconyEdges', 'wetCoreClustering'],
    },
  },
  required: [
    'preferredTopologyFamily',
    'preferredArchetype',
    'buildingMassingShape',
    'corePlacement',
    'ventilationStrategy',
    'noOts',
    'centerBuildingInEnvelope',
    'bedroomBalconies',
    'kitchenStyle',
    'kitchenSize',
    'vastuPreferences',
    'designRationale',
  ],
};

function parseReferenceImageDataUrl(
  referenceImage?: MultiSheetApartmentConfig['referenceImage'],
): AIImageInput | null {
  if (!referenceImage?.dataUrl) return null;
  const trimmed = referenceImage.dataUrl.trim();
  const match = trimmed.match(/^data:([^;]+);base64,(.+)$/i);
  if (match && match[1] && match[2]) {
    const mimeType = match[1].trim().toLowerCase();
    if (!GEMINI_SUPPORTED_IMAGE_MIME_TYPES.has(mimeType)) return null;
    return { mimeType, data: match[2].replace(/\s+/g, '') };
  }
  const fallbackMime = (referenceImage.mimeType || '').trim().toLowerCase();
  if (GEMINI_SUPPORTED_IMAGE_MIME_TYPES.has(fallbackMime) && !trimmed.startsWith('data:')) {
    return { mimeType: fallbackMime, data: trimmed.replace(/\s+/g, '') };
  }
  return null;
}

function defaultProposalForConfig(
  config: MultiSheetApartmentConfig,
  seed: number,
): ArchitecturalProposal {
  const prompt = normalizeBriefSpelling(config.aiPrompt).toLowerCase();
  const explicitlyNoOts = /\bno\s+ots\b|\bwithout\s+ots\b|\bexclude\s+ots\b|\bperimeter\s+only\b/.test(prompt);
  const explicitlyOts = !explicitlyNoOts && /\bopen[- ]to[- ]sky\b|\bots\b|\bcourtyard\b/.test(prompt);
  const properSpaceUtilization = /\bproper\s+space\s+utiliz|\bspace\s+utilization\b|\befficient\s+space\b|\bno\s+(?:empty|wasted|giant)\s+(?:void|gap|strip)/.test(prompt);
  const ventilatedOtsShafts = !explicitlyNoOts && /\bventilated\s+(?:central\s+)?ots\s+shafts?\b|\bots\s+shafts?\b|\bcentral\s+ots\b/.test(prompt);
  const requestsDifferentShape = /\bdifferent\s+(?:building\s+)?(?:shape|shapes|massing|footprint)|\bunique\s+shape|\bnon[- ]?rectang|\bvaried\s+massing\b/.test(prompt);
  const explicitShape: BuildingMassingShape | undefined =
    /\bh[- ]?shape\b|\bh[- ]?wing\b/.test(prompt) ? 'H_SHAPE_WING'
    : /\bt[- ]?shape\b|\bt[- ]?wing\b/.test(prompt) ? 'T_SHAPE_WING'
    : /\bu[- ]?shape\b|\bu[- ]?courtyard\b/.test(prompt) ? 'U_SHAPE_COURTYARD'
    : /\bl[- ]?shape\b|\bl[- ]?wing\b/.test(prompt) ? 'L_SHAPE_CORNER'
    : /\bcurved\b|\bcrescent\b|\barc[- ]?shape\b|\bswept[- ]?arc\b/.test(prompt) ? 'CURVED_ARC'
    : /\bcruciform\b|(?:\bplus|\+)[-\s]*shape\b/.test(prompt) ? 'CRUCIFORM_PLUS'
    : /\bpinwheel\b/.test(prompt) ? 'PINWHEEL_CLUSTER'
    : /\bstepped\b|\boffset\s+block\b/.test(prompt) ? 'STEPPED_OFFSET_BLOCK'
    : undefined;
  const centerBuilding = Boolean(
    config.centerBuildingInEnvelope || /\bcenter(?:ed)?\s+(?:the\s+)?building\b|\bcenter\b/.test(prompt),
  );
  const archetypeIndex = Math.max(0, seed - 1) % ROOM_SLICING_ARCHETYPES.length;
  const preferredArchetype = (config.preferredArchetype as RoomSlicingArchetypeId | undefined)
    ?? ROOM_SLICING_ARCHETYPES[archetypeIndex]!;
  const configMassingShape: BuildingMassingShape | undefined =
    config.buildingMassingShape ??
    (config.buildingShape ? mapBuildingShapeToMassingShape(config.buildingShape) : undefined);
  const buildingMassingShape: BuildingMassingShape =
    configMassingShape
    ?? explicitShape
    ?? (requestsDifferentShape
      ? BUILDING_MASSING_SHAPES[seed % BUILDING_MASSING_SHAPES.length]!
      : seed > 1
        ? BUILDING_MASSING_SHAPES[seed % BUILDING_MASSING_SHAPES.length]!
        : 'COMPACT_DOUBLE_LOADED');
  const preferredTopologyFamily: ProposalTopologyFamilyId = explicitlyOts && !ventilatedOtsShafts && !properSpaceUtilization
    ? 'CENTRAL_COURTYARD'
    : config.flatsPerFloor >= 4
      ? 'CENTRAL_CORE_SPINE'
      : 'DUAL_WING';

  return {
    preferredTopologyFamily,
    preferredArchetype,
    buildingMassingShape,
    maxOtsRatio: explicitlyNoOts ? 0 : (properSpaceUtilization || ventilatedOtsShafts) ? 0.12 : undefined,
    corePlacement: 'CENTRAL',
    ventilationStrategy: explicitlyOts ? 'CENTRAL_COURTYARD' : 'PERIMETER_ONLY',
    noOts: explicitlyNoOts,
    centerBuildingInEnvelope: centerBuilding,
    targetAreaSqFt: config.targetAreaSqFt,
    areaTargetScope: config.areaTargetScope,
    bedroomBalconies: /\ball\s+bedroom|\bprivate\s+bedroom\s+balcon|\beach\s+having\s+(?:one\s+)?bedroom\s+with\s+a\s+private\s+balcony/.test(prompt)
      ? 'ALL_BEDROOMS'
      : /\bmaster.*balcony/.test(prompt)
        ? 'MASTER_ONLY'
        : 'ALL_BEDROOMS',
    kitchenStyle: /\bopen\s+kitchen\b/.test(prompt) ? 'OPEN' : 'ENCLOSED',
    kitchenSize: /\blarge[r]?\s+kitchen|\bspacious\s+kitchen/.test(prompt) ? 'LARGER' : 'STANDARD',
    vastuPreferences: {
      kitchenQuadrant: /\bsoutheast|\bse\b|\bvastu/.test(prompt) ? 'SE' : 'ANY',
      masterBedroomQuadrant: /\bsouthwest|\bsw\b|\bvastu/.test(prompt) ? 'SW' : 'ANY',
      entranceDirection: /\bnorth\s+(?:facing|entry|entrance)/.test(prompt)
        ? 'NORTH'
        : /\beast\s+(?:facing|entry|entrance)/.test(prompt)
          ? 'EAST'
          : 'ANY',
    },
    designRationale: 'Deterministic baseline architectural synthesis aligned with NBC 2016 and UDCPR parameters.',
  };
}

function sanitizeProposalWithPromptGuardrails(
  raw: Record<string, unknown> | undefined,
  config: MultiSheetApartmentConfig,
  seed: number,
): ArchitecturalProposal {
  const base = defaultProposalForConfig(config, seed);
  if (!raw) return base;
  const prompt = normalizeBriefSpelling(config.aiPrompt).toLowerCase();
  const explicitlyNoOts = /\bno\s+ots\b|\bwithout\s+ots\b|\bexclude\s+ots\b/.test(prompt);
  const explicitlyCentral = /\bcentral\s+lift|\bcentral\s+core/.test(prompt);

  const family = typeof raw.preferredTopologyFamily === 'string'
    && ['CENTRAL_CORE_SPINE', 'DUAL_WING', 'SIDE_CORE', 'CENTRAL_COURTYARD', 'LINEAR_SINGLE_LOADED', 'PERIMETER_HABITABLE', 'SPLIT_CORE'].includes(raw.preferredTopologyFamily)
    ? (raw.preferredTopologyFamily as ProposalTopologyFamilyId)
    : base.preferredTopologyFamily;

  const archetype = typeof raw.preferredArchetype === 'string'
    && ROOM_SLICING_ARCHETYPES.includes(raw.preferredArchetype as RoomSlicingArchetypeId)
    ? (raw.preferredArchetype as RoomSlicingArchetypeId)
    : base.preferredArchetype;

  const buildingMassingShape = typeof raw.buildingMassingShape === 'string'
    && BUILDING_MASSING_SHAPES.includes(raw.buildingMassingShape as BuildingMassingShape)
    ? (raw.buildingMassingShape as BuildingMassingShape)
    : base.buildingMassingShape;

  const maxOtsRatio = typeof raw.maxOtsRatio === 'number' && Number.isFinite(raw.maxOtsRatio) && raw.maxOtsRatio >= 0 && raw.maxOtsRatio <= 0.35
    ? raw.maxOtsRatio
    : base.maxOtsRatio;

  const hasExplicitShape = Boolean(config.buildingShape || config.buildingMassingShape);
  const corePlacement = hasExplicitShape || explicitlyCentral
    ? 'CENTRAL'
    : typeof raw.corePlacement === 'string' && ['CENTRAL', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'SPLIT'].includes(raw.corePlacement)
      ? (raw.corePlacement as ArchitecturalProposal['corePlacement'])
      : base.corePlacement;

  const noOts = explicitlyNoOts ? true : typeof raw.noOts === 'boolean' ? raw.noOts : base.noOts;
  const ventilationStrategy = noOts
    ? 'PERIMETER_ONLY'
    : typeof raw.ventilationStrategy === 'string' && ['PERIMETER_ONLY', 'SIDE_SHAFTS', 'CENTRAL_COURTYARD'].includes(raw.ventilationStrategy)
      ? (raw.ventilationStrategy as ArchitecturalProposal['ventilationStrategy'])
      : base.ventilationStrategy;

  const centerBuildingInEnvelope = base.centerBuildingInEnvelope || raw.centerBuildingInEnvelope === true;

  const targetAreaSqFt = config.targetAreaSqFt ?? (typeof raw.targetAreaSqFt === 'number' && Number.isFinite(raw.targetAreaSqFt) && raw.targetAreaSqFt > 200 ? raw.targetAreaSqFt : undefined);
  const areaTargetScope = config.areaTargetScope
    ?? (typeof raw.areaTargetScope === 'string' && ['GROSS_FLOOR_AREA', 'FLOOR_TOTAL_CARPET', 'PER_APARTMENT_CARPET'].includes(raw.areaTargetScope)
      ? (raw.areaTargetScope as ArchitecturalProposal['areaTargetScope'])
      : base.areaTargetScope);

  const rawVastu = (typeof raw.vastuPreferences === 'object' && raw.vastuPreferences !== null)
    ? (raw.vastuPreferences as Record<string, unknown>)
    : {};

  let referenceSpatialGraph: ReferenceSpatialGraph | undefined;
  if (typeof raw.referenceSpatialGraph === 'object' && raw.referenceSpatialGraph !== null) {
    const rg = raw.referenceSpatialGraph as Record<string, unknown>;
    const centroids = Array.isArray(rg.relativeRoomCentroids)
      ? rg.relativeRoomCentroids
          .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
          .map(item => ({
            roomType: String(item.roomType ?? 'room'),
            nx: Math.max(0, Math.min(1, Number(item.nx ?? 0.5))),
            ny: Math.max(0, Math.min(1, Number(item.ny ?? 0.5))),
          }))
      : [];
    const balconyEdges = Array.isArray(rg.balconyEdges)
      ? rg.balconyEdges.filter((e): e is 'NORTH' | 'SOUTH' | 'EAST' | 'WEST' => ['NORTH', 'SOUTH', 'EAST', 'WEST'].includes(String(e)))
      : [];
    referenceSpatialGraph = {
      detectedCorePosition: ['CENTRAL', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'SPLIT'].includes(String(rg.detectedCorePosition))
        ? (String(rg.detectedCorePosition) as ReferenceSpatialGraph['detectedCorePosition'])
        : 'CENTRAL',
      detectedCorridorAxis: ['HORIZONTAL', 'VERTICAL', 'RING'].includes(String(rg.detectedCorridorAxis))
        ? (String(rg.detectedCorridorAxis) as ReferenceSpatialGraph['detectedCorridorAxis'])
        : 'HORIZONTAL',
      relativeRoomCentroids: centroids,
      balconyEdges,
      wetCoreClustering: ['SHARED_SHAFT', 'PERIMETER', 'MIXED'].includes(String(rg.wetCoreClustering))
        ? (String(rg.wetCoreClustering) as ReferenceSpatialGraph['wetCoreClustering'])
        : 'PERIMETER',
    };
  }

  return {
    preferredTopologyFamily: noOts && family === 'CENTRAL_COURTYARD' ? 'CENTRAL_CORE_SPINE' : family,
    preferredArchetype: archetype,
    buildingMassingShape,
    ...(maxOtsRatio !== undefined ? { maxOtsRatio } : {}),
    corePlacement,
    ventilationStrategy,
    noOts,
    centerBuildingInEnvelope,
    ...(targetAreaSqFt !== undefined ? { targetAreaSqFt } : {}),
    ...(areaTargetScope !== undefined ? { areaTargetScope } : {}),
    bedroomBalconies: typeof raw.bedroomBalconies === 'string' && ['ALL_BEDROOMS', 'MASTER_ONLY', 'STANDARD'].includes(raw.bedroomBalconies)
      ? (raw.bedroomBalconies as ArchitecturalProposal['bedroomBalconies'])
      : base.bedroomBalconies,
    kitchenStyle: typeof raw.kitchenStyle === 'string' && ['OPEN', 'ENCLOSED'].includes(raw.kitchenStyle)
      ? (raw.kitchenStyle as ArchitecturalProposal['kitchenStyle'])
      : base.kitchenStyle,
    kitchenSize: typeof raw.kitchenSize === 'string' && ['LARGER', 'STANDARD'].includes(raw.kitchenSize)
      ? (raw.kitchenSize as ArchitecturalProposal['kitchenSize'])
      : base.kitchenSize,
    vastuPreferences: {
      kitchenQuadrant: ['SE', 'NW', 'ANY'].includes(String(rawVastu.kitchenQuadrant))
        ? (String(rawVastu.kitchenQuadrant) as 'SE' | 'NW' | 'ANY')
        : base.vastuPreferences.kitchenQuadrant,
      masterBedroomQuadrant: ['SW', 'ANY'].includes(String(rawVastu.masterBedroomQuadrant))
        ? (String(rawVastu.masterBedroomQuadrant) as 'SW' | 'ANY')
        : base.vastuPreferences.masterBedroomQuadrant,
      entranceDirection: ['NORTH', 'EAST', 'WEST', 'SOUTH', 'ANY'].includes(String(rawVastu.entranceDirection))
        ? (String(rawVastu.entranceDirection) as 'NORTH' | 'EAST' | 'WEST' | 'SOUTH' | 'ANY')
        : base.vastuPreferences.entranceDirection,
    },
    designRationale: typeof raw.designRationale === 'string' && raw.designRationale.trim()
      ? raw.designRationale.trim()
      : base.designRationale,
    buildingType: typeof raw.buildingType === 'string' && ['house', 'villa', 'apartment'].includes(raw.buildingType)
      ? (raw.buildingType as ArchitecturalProposal['buildingType'])
      : config.flatsPerFloor === 1
        ? 'house'
        : 'apartment',
    ...(typeof raw.zoningPreferences === 'object' && raw.zoningPreferences !== null
      ? {
          zoningPreferences: {
            foyer: Boolean((raw.zoningPreferences as Record<string, unknown>).foyer ?? true),
            passage: Boolean((raw.zoningPreferences as Record<string, unknown>).passage ?? true),
            wetCoreGrouping: Boolean((raw.zoningPreferences as Record<string, unknown>).wetCoreGrouping ?? true),
            ...(typeof (raw.zoningPreferences as Record<string, unknown>).otsCount === 'number'
              ? { otsCount: Math.max(0, Math.round(Number((raw.zoningPreferences as Record<string, unknown>).otsCount))) }
              : {}),
          },
        }
      : {}),
    ...(typeof raw.structuralHint === 'object' && raw.structuralHint !== null && typeof (raw.structuralHint as Record<string, unknown>).preferredGridSpanMm === 'number'
      ? {
          structuralHint: {
            preferredGridSpanMm: Math.min(6200, Math.max(2400, Number((raw.structuralHint as Record<string, unknown>).preferredGridSpanMm))),
          },
        }
      : {}),
    ...(referenceSpatialGraph ? { referenceSpatialGraph } : {}),
  };
}

export interface GenerateArchitecturalProposalOptions {
  readonly model?: string;
  readonly config: MultiSheetApartmentConfig;
  readonly seed?: number;
  readonly rejectedTopologyHashes?: readonly string[];
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export async function generateArchitecturalProposal(
  provider: AIProvider | null | undefined,
  input: GenerateArchitecturalProposalOptions,
): Promise<ArchitecturalProposalResult> {
  const startedAt = Date.now();
  const seed = input.seed ?? input.config.generationSeed ?? 1;
  const rejected = input.rejectedTopologyHashes ?? input.config.rejectedTopologyHashes ?? [];
  const imagePart = parseReferenceImageDataUrl(input.config.referenceImage);

  const buildEnriched = (
    proposal: ArchitecturalProposal,
    telemetry: ArchitecturalProposalTelemetry,
  ): ArchitecturalProposalResult => {
    const rg = proposal.referenceSpatialGraph;
    // Seed > 1 explores different archetypes and macro building massing shapes monotonically
    const effectiveArchetype = seed > 1 && rejected.length > 0 && proposal.preferredArchetype === ROOM_SLICING_ARCHETYPES[0]
      ? ROOM_SLICING_ARCHETYPES[(seed - 1) % ROOM_SLICING_ARCHETYPES.length]!
      : rg?.wetCoreClustering === 'SHARED_SHAFT' && !input.config.preferredArchetype && proposal.preferredArchetype === ROOM_SLICING_ARCHETYPES[0]
        ? 'MIRRORED_WET_CORE_STACK'
        : proposal.preferredArchetype;
    const requestedMassingShape: BuildingMassingShape | undefined =
      input.config.buildingMassingShape ??
      (input.config.buildingShape ? mapBuildingShapeToMassingShape(input.config.buildingShape) : undefined);
    const effectiveMassingShape: BuildingMassingShape =
      requestedMassingShape
      ?? (seed > 1 && (rejected.length > 0 || proposal.buildingMassingShape === 'COMPACT_DOUBLE_LOADED')
        ? BUILDING_MASSING_SHAPES[(seed - 1) % BUILDING_MASSING_SHAPES.length]!
        : rg?.detectedCorridorAxis === 'RING' && !proposal.noOts && proposal.buildingMassingShape === 'COMPACT_DOUBLE_LOADED'
          ? 'U_SHAPE_COURTYARD'
          : proposal.buildingMassingShape);
    const effectiveBuildingShape: BuildingShape =
      input.config.buildingShape ?? mapMassingShapeToBuildingShape(effectiveMassingShape);

    const finalProposal: ArchitecturalProposal = {
      ...proposal,
      preferredArchetype: effectiveArchetype,
      buildingMassingShape: effectiveMassingShape,
    };

    const basePrompt = (input.config.aiPrompt ?? '').trim();
    const synthesizedClauses: string[] = [];
    if (telemetry.geminiInvoked || rg) {
      if (!/\b(?:ots|open[\s-]to[\s-]sky|courtyard|perimeter[\s-]only)\b/i.test(basePrompt)) {
        if (finalProposal.noOts) {
          synthesizedClauses.push('NO OTS.');
        } else if (finalProposal.ventilationStrategy === 'CENTRAL_COURTYARD') {
          synthesizedClauses.push('Central open-to-sky courtyard.');
        }
      }
      if (!/\bkitchen\b/i.test(basePrompt)) {
        if (finalProposal.kitchenStyle === 'OPEN' && finalProposal.kitchenSize === 'LARGER') {
          synthesizedClauses.push('Open kitchen. Larger kitchen.');
        } else if (finalProposal.kitchenStyle === 'OPEN') {
          synthesizedClauses.push('Open kitchen.');
        } else if (finalProposal.kitchenSize === 'LARGER') {
          synthesizedClauses.push('Larger kitchen.');
        }
      }
      if (rg && !requestedMassingShape && !/\b(?:lifts?|elevators?|stairs?|staircases?|cores?|vertical\s+circulation)\b/i.test(basePrompt)) {
        if (rg.detectedCorePosition === 'CENTRAL') {
          synthesizedClauses.push('Central lift core.');
        } else if (rg.detectedCorePosition === 'SPLIT') {
          synthesizedClauses.push('Split cores.');
        } else if (['EAST', 'WEST', 'NORTH', 'SOUTH'].includes(rg.detectedCorePosition)) {
          synthesizedClauses.push(`${rg.detectedCorePosition.toLowerCase()} core.`);
        }
      }
    }
    const effectiveAiPrompt = [basePrompt, ...synthesizedClauses].filter(Boolean).join(' ').trim();

    const parsedMixed = parseMixedUnitProgram(normalizeBriefSpelling(input.config.aiPrompt));
    const currentUnitTypes = (input.config.units ?? []).map(u => u.bhkType);
    const shouldOverrideMixedUnits = Boolean(
      parsedMixed &&
      parsedMixed.length >= 2 &&
      parsedMixed.length <= 6 &&
      (currentUnitTypes.length !== parsedMixed.length || new Set(currentUnitTypes).size <= 1),
    );
    const resolvedFlatsPerFloor = shouldOverrideMixedUnits
      ? (parsedMixed!.length as 1 | 2 | 3 | 4 | 5 | 6)
      : input.config.flatsPerFloor;
    const resolvedUnits = shouldOverrideMixedUnits ? mixedUnitSpecs(parsedMixed!) : input.config.units;

    const enrichedConfig: MultiSheetApartmentConfig = {
      ...input.config,
      flatsPerFloor: resolvedFlatsPerFloor,
      ...(resolvedUnits ? { units: resolvedUnits } : {}),
      ...(effectiveAiPrompt ? { aiPrompt: effectiveAiPrompt } : {}),
      generationSeed: seed,
      rejectedTopologyHashes: rejected,
      preferredArchetype: finalProposal.preferredArchetype,
      buildingShape: effectiveBuildingShape,
      buildingMassingShape: finalProposal.buildingMassingShape,
      centerBuildingInEnvelope: input.config.centerBuildingInEnvelope ?? finalProposal.centerBuildingInEnvelope,
      ...(finalProposal.targetAreaSqFt !== undefined && input.config.targetAreaSqFt === undefined
        ? { targetAreaSqFt: finalProposal.targetAreaSqFt }
        : {}),
      ...(finalProposal.areaTargetScope !== undefined && input.config.areaTargetScope === undefined
        ? { areaTargetScope: finalProposal.areaTargetScope }
        : {}),
      aiProposal: {
        ...finalProposal,
        // A seed-derived default can be retried. Explicit choices are locked.
        archetypeFromSeed: !input.config.preferredArchetype && !telemetry.geminiInvoked && !rg,
      },
      aiTelemetryOverride: {
        geminiInvoked: telemetry.geminiInvoked,
        provider: telemetry.provider,
        modelUsed: telemetry.modelUsed,
        ...(telemetry.fallbackReason ? { fallbackReason: telemetry.fallbackReason } : {}),
        referenceImageUsedForGeometry: telemetry.referenceImageUsedForGeometry,
      },
    };
    return { proposal: finalProposal, telemetry, enrichedConfig };
  };

  if (!provider || !(await provider.isAvailable())) {
    const proposal = defaultProposalForConfig(input.config, seed);
    return buildEnriched(proposal, {
      geminiInvoked: false,
      provider: 'deterministic-rule-engine',
      modelUsed: 'none',
      latencyMs: Date.now() - startedAt,
      fallbackTriggered: true,
      fallbackReason: 'GEMINI_API_KEY not configured or provider unavailable',
      referenceImageUsedForGeometry: false,
    });
  }

  const unitSummary = (input.config.units ?? [])
    .map(u => `Flat ${u.unitIndex}: ${u.bhkType}${u.targetCarpetSqFt ? ` (${u.targetCarpetSqFt} sq.ft.)` : ''}`)
    .join(', ');

  const userPromptLines = [
    `Site Plot: ${(input.config.plotWidthMm / 1000).toFixed(1)}m x ${(input.config.plotDepthMm / 1000).toFixed(1)}m, Road Width: ${(input.config.roadWidthMm / 1000).toFixed(1)}m.`,
    `Building Stack: ${input.config.verticalStackType}, Typical Residential Floors: ${input.config.numTypicalFloors}, Flats/Floor: ${input.config.flatsPerFloor}.`,
    `Unit Mix: ${unitSummary || 'Default 2BHK'}.`,
    `Generation Seed: ${seed}. Rejected Prior Topology Hashes: ${rejected.length > 0 ? rejected.join(', ') : 'None (first generation)'}.`,
    input.config.targetAreaSqFt ? `Requested Target Area: ${input.config.targetAreaSqFt} sq. ft. (Scope: ${input.config.areaTargetScope ?? 'UNSPECIFIED'}).` : '',
    `User Architectural Brief: "${normalizeBriefSpelling(input.config.aiPrompt ?? 'Modern compliant residential apartment tower with daylight, natural ventilation, and Vastu balance.')}"`,
    `Available buildingMassingShape options: ${BUILDING_MASSING_SHAPES.join(', ')}. Prefer non-rectangular articulated massing (H_SHAPE_WING, U_SHAPE_COURTYARD, L_SHAPE_CORNER, CRUCIFORM_PLUS, PINWHEEL_CLUSTER, STEPPED_OFFSET_BLOCK) when distinct or varied building geometry is requested, and keep maxOtsRatio <= 0.12 unless a large central courtyard is explicitly mandated.`,
    imagePart
      ? 'A reference sketch or plan image is attached. Extract referenceSpatialGraph (detectedCorePosition, detectedCorridorAxis, relativeRoomCentroids in [0..1], balconyEdges, wetCoreClustering) to guide spatial zoning.'
      : '',
    seed > 1
      ? `IMPORTANT REGENERATION DIRECTIVE: This is variant #${seed}. Propose a genuinely different buildingMassingShape, preferredArchetype, and spatial organization than prior rejected hashes.`
      : '',
  ].filter(Boolean).join('\n');

  const cacheKey = (input.model ?? 'provider-default') + buildProposalCacheKey(input.config, seed, rejected, Boolean(imagePart));
  if (provider) {
    const cache = providerProposalCache.get(provider);
    const hit = cache?.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.result;
    }
  }

  const step1BudgetMs = Math.max(500, Math.min(10_000, input.timeoutMs ?? 10_000));
  const step1Controller = new AbortController();
  let step1Timeout: ReturnType<typeof setTimeout> | undefined;
  const onParentAbort = () => step1Controller.abort();
  if (input.signal) {
    if (input.signal.aborted) step1Controller.abort();
    else input.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    const response = await Promise.race([
      provider.complete({
        taskType: AITaskType.RequirementExtraction,
        systemPrompt:
          'You are a Principal Indian Residential Architect (NBC 2016 / UDCPR / RERA specialist). ' +
          'Translate the user brief, site envelope, and optional reference plan image into a structured ArchitecturalProposal JSON blueprint (buildingType, preferredTopologyFamily, preferredArchetype, buildingMassingShape, zoningPreferences, structuralHint, vastuPreferences). ' +
          'Strictly honor hard directives such as NO OTS, CENTER BUILDING, core placement, and Vastu rules.',
        userPrompt: userPromptLines,
        ...(imagePart ? { images: [imagePart] } : {}),
        responseFormat: 'json',
        responseSchema: ARCHITECTURAL_PROPOSAL_SCHEMA,
        responseSchemaName: 'architectural_proposal',
        model: input.model,
        maxTokens: 16384,
        thinkingLevel: 'LOW',
        maxRetries: 0,
        timeoutMs: step1BudgetMs,
        signal: step1Controller.signal,
      }),
      new Promise<never>((_, reject) => {
        step1Timeout = setTimeout(() => {
          step1Controller.abort();
          reject(new Error(`Step 01 brief interpretation exceeded ${step1BudgetMs}ms budget.`));
        }, step1BudgetMs);
      }),
    ]);

    const proposal = sanitizeProposalWithPromptGuardrails(response.parsed, input.config, seed);
    const out = buildEnriched(proposal, {
      geminiInvoked: true,
      provider: 'google-genai',
      modelUsed: response.model,
      latencyMs: Date.now() - startedAt,
      fallbackTriggered: response.model !== provider.getModelInfo().model,
      referenceImageUsedForGeometry: Boolean(imagePart && proposal.referenceSpatialGraph),
    });
    let cache = providerProposalCache.get(provider);
    if (!cache) {
      cache = new Map();
      providerProposalCache.set(provider, cache);
    }
    cache.set(cacheKey, { expiresAt: Date.now() + BRIEF_CACHE_TTL_MS, result: out });
    return out;
  } catch (error) {
    const proposal = defaultProposalForConfig(input.config, seed);
    return buildEnriched(proposal, {
      geminiInvoked: false,
      provider: 'deterministic-rule-engine',
      modelUsed: provider.getModelInfo().model,
      latencyMs: Date.now() - startedAt,
      fallbackTriggered: true,
      fallbackReason: sanitizeSecrets(error instanceof Error ? error.message : String(error)),
      referenceImageUsedForGeometry: false,
    });
  } finally {
    if (step1Timeout) clearTimeout(step1Timeout);
    if (input.signal) input.signal.removeEventListener('abort', onParentAbort);
    step1Controller.abort();
  }
}
