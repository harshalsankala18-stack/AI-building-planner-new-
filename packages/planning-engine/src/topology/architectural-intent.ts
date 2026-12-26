import type { InterFlatOtsMode, FlatOrientationMode } from '@ai-floor-planner/core';
/**
 * Architectural intent interpretation.
 *
 * Converts a free-text architectural brief into a typed, validated
 * `ArchitecturalProgram`: what the user REQUIRES (mandatory, honoured or the
 * brief is reported infeasible) separated from what the user PREFERS (soft,
 * expressed through scoring and topology bias).
 *
 * Design rules enforced here:
 *
 * - Deterministic. The same prompt always yields the same program; no model
 *   call, no randomness, no clock. An LLM may later propose a program, but it
 *   must be validated through `validateProgram` before it reaches geometry.
 * - Intent never overrides physics. Nothing in this file can grant a topology
 *   permission to violate access, ventilation or envelope constraints; it only
 *   states what to aim for. The topology families and validators decide what is
 *   actually buildable.
 * - Conflicts are reported, not silently resolved. Asking for an east core and
 *   a west core is an error, because quietly picking one produces a plan the
 *   user did not ask for.
 *
 * This module makes no claim of statutory compliance.
 */

import type { ApartmentBhkType, BuildingMassingShape, BuildingShape } from '@ai-floor-planner/core';

/** Where the user wants vertical circulation to sit. */
export type CorePreference =
  | 'CENTRAL'
  | 'EAST'
  | 'WEST'
  | 'NORTH'
  | 'SOUTH'
  | 'SPLIT'
  | 'UNSPECIFIED';

/** What organizes the plan's daylight and ventilation. */
export type VentilationStrategy =
  | 'CENTRAL_COURTYARD'
  | 'SIDE_SHAFTS'
  | 'PERIMETER_ONLY'
  | 'UNSPECIFIED';

/** Which architectural quality the user asked to optimize hardest. */
export type DesignPriority =
  | 'COMPACT_EFFICIENCY'
  | 'DAYLIGHT_VENTILATION'
  | 'PRIVACY_CIRCULATION'
  | 'KITCHEN_DINING'
  | 'UNSPECIFIED';

export type Strength = 'REQUIRED' | 'PREFERRED';

/** One interpreted clause, with the text that produced it. */
export interface IntentClause {
  readonly topic: string;
  readonly value: string;
  readonly strength: Strength;
  /** Verbatim source fragment, so every decision is traceable to the brief. */
  readonly evidence: string;
}

/** Mandatory requirements: a candidate that breaks one of these is rejected. */
export interface MandatoryRequirements {
  readonly flatsPerFloor: 1 | 2 | 3 | 4 | 5 | 6;
  readonly unitTypes: readonly ApartmentBhkType[];
  readonly targetWeights?: readonly number[];
  readonly everyBathroomVentilated: true;
  readonly everyFlatAccessibleFromCommonCore: true;
  readonly stairCount: number;
  readonly withinBuildingEnvelope: true;
  /** Set only when the brief states a core side as a requirement. */
  readonly corePlacement?: CorePreference;
  /** Set only when the brief requires a courtyard or perimeter-only ventilation rather than preferring one. */
  readonly ventilationStrategy?: VentilationStrategy;
  /** Set when the brief or config explicitly requires centering the building inside the permissible envelope. */
  readonly centerBuilding?: boolean;
  /** Set when the brief explicitly asks for a single central lift car rather than a multi-lift bank. */
  readonly singleLift?: boolean;
  /** Explicit area target in sq. ft. when stated in brief or config. */
  readonly targetAreaSqFt?: number;
  /** Explicit scope for targetAreaSqFt. */
  readonly areaTargetScope?: 'GROSS_FLOOR_AREA' | 'FLOOR_TOTAL_CARPET' | 'PER_APARTMENT_CARPET';
}

/** Soft preferences: these bias topology choice and scoring weights. */
export interface SoftPreferences {
  readonly corePreference: CorePreference;
  readonly ventilationStrategy: VentilationStrategy;
  readonly priority: DesignPriority;
  readonly bedroomsAwayFromLobby: boolean;
  readonly bedroomBalconies: 'ALL_BEDROOMS' | 'WHERE_FEASIBLE' | 'NONE_REQUESTED';
  readonly kitchenSize: 'LARGER' | 'STANDARD' | 'COMPACT';
  readonly kitchenStyle: 'OPEN' | 'ENCLOSED' | 'UNSPECIFIED';
  readonly sitoutSize: 'STANDARD' | 'COMPACT';
  readonly livingFirstEntrance: boolean;
  readonly minimizeCorridor: boolean;
  readonly coreCompactness: 'COMPACT' | 'STANDARD';
  readonly livingOrientation: 'EAST' | 'WEST' | 'NORTH' | 'SOUTH' | 'UNSPECIFIED';
  readonly properSpaceUtilization?: boolean;
  readonly ventilatedCentralOtsShafts?: boolean;
  readonly requestsDifferentShape?: boolean;
  readonly preferredMassingShape?: BuildingMassingShape;
}

export interface ArchitecturalProgram {
  readonly radialWings?: boolean;
  readonly steppedButterflyWings?: boolean;
  readonly sideCourtyard?: boolean;
  readonly centralCourtyard?: boolean;
  readonly minimumUtilityDepthMm?: number;
  readonly singleLoadedStem?: boolean;
  readonly includeStudyRoom?: boolean;
  readonly interFlatOtsMode?: InterFlatOtsMode;
  readonly flatOrientationMode?: FlatOrientationMode;
  readonly mandatory: MandatoryRequirements;
  readonly preferences: SoftPreferences;
  readonly clauses: readonly IntentClause[];
  /** Stable digest of the interpreted intent; drives deterministic seeding. */
  readonly intentDigest: string;
  readonly sourcePrompt: string;
  /** Non-blocking notices appended when shape-first precedence overrides ambiguous text. */
  readonly advisoryNotices?: readonly string[];
}

export class IntentConflictError extends Error {
  constructor(public readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'IntentConflictError';
  }
}

function normalizeBriefSpelling(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(?:cental|centeral)\b/g, 'central')
    .replace(/\b(?:differnt|diffrent|diferent)\b/g, 'different')
    .replace(/\b(?:apartement|appartment|aprtment)\b/g, 'apartment')
    .replace(/\b(?:vasthu|vaastu)\b/g, 'vastu')
    .replace(/\b(?:ventilatation|ventillation)\b/g, 'ventilation')
    .replace(/\b(?:stairecase|staircsae)\b/g, 'staircase');
}

/** Split a brief into clauses so an "east" in one sentence cannot leak into another. */
function clausesOf(prompt: string): string[] {
  return normalizeBriefSpelling(prompt)
    .split(/[.;\n]|\b(?:and|but|while|whereas)\b|,/)
    .map(c => c.trim())
    .filter(Boolean);
}

const has = (clause: string, re: RegExp) => re.test(clause);
const NEGATED = /\b(no|not|avoid|don't|do not|never|without|omit|exclude|zero)\b/;

interface Accumulator<T> {
  readonly values: Set<T>;
  readonly evidence: Map<T, string>;
}

function accumulator<T>(): Accumulator<T> {
  return { values: new Set<T>(), evidence: new Map<T, string>() };
}

function record<T>(acc: Accumulator<T>, value: T, evidence: string): void {
  acc.values.add(value);
  if (!acc.evidence.has(value)) acc.evidence.set(value, evidence);
}

function sole<T>(acc: Accumulator<T>, code: string, label: string): T | undefined {
  if (acc.values.size > 1) {
    const requested = [...acc.values].join(' and ');
    throw new IntentConflictError(code, `${label} requested as both ${requested}; state one directly`);
  }
  return acc.values.values().next().value;
}

export interface InterpretIntentInput {
  readonly prompt?: string;
  readonly aiPrompt?: string;
  readonly flatsPerFloor: 1 | 2 | 3 | 4 | 5 | 6;
  readonly unitTypes: readonly ApartmentBhkType[];
  readonly targetWeights?: readonly number[];
  /** Road-facing side, used only to resolve "road-facing" style phrasing. */
  readonly roadSide?: 'NORTH' | 'SOUTH' | 'EAST' | 'WEST';
  /** Explicit architectural footprint shape; authoritative for core placement. */
  readonly buildingShape?: BuildingShape;
  /** Explicit massing shape; authoritative when provided alongside a prompt. */
  readonly buildingMassingShape?: BuildingMassingShape;
}

const CORE_NOUN_RE = /\b(lifts?|elevators?|stairs?|staircases?|cores?|vertical\s+circulation|lift\s+bank|stair\/lift\s+lobby|lift\/stair\s+lobby|circulation\s+hub)\b/;

/** Strip compass modifiers attached to non-core features so they never hijack core placement. */
function stripNonCoreDirections(clause: string): string {
  const dirGroup = '(?:east|west|north|south)(?:ern)?(?:\\s*(?:&|/|and|to|-)\\s*(?:east|west|north|south)(?:ern)?)*';
  const nonCoreNoun = '(?:facing|frontage|roads?|plots?|entries?|entrances?|foyers?|courtyards?|courts?|gardens?|landscaped\\s+courtyards?|ots(?:\\s+(?:gaps?|shafts?|corridors?|voids?|courts?|ventilation))?|open[\\s-]to[\\s-]sky|shafts?|ducts?|ventilations?|airflows?|breezes?|balcon(?:y|ies)|verandahs?|sit[\\s-]?outs?|kitchens?|bedrooms?|livings?(?:\\s+rooms?|\\s+spaces?)?|dinings?|wings?|arms?|stems?|bars?|setbacks?|vastu|zones?|units?|flats?|facades?|walls?)';
  return clause
    // e.g. "north & south landscaped courtyards", "east-facing living balconies", "north-south ots wind corridor"
    .replace(new RegExp(`\\b${dirGroup}(?:\\s*[-/]\\s*facing|\\s+facing)?(?:\\s+\\w+){0,2}\\s+${nonCoreNoun}\\b`, 'gi'), ' ')
    // e.g. "courtyards on the north and south", "kitchen at southeast", "frontage facing north"
    .replace(new RegExp(`\\b${nonCoreNoun}\\s+(?:on|at|to|in|of|along|toward|towards|facing|oriented\\s+to)\\s+(?:the\\s+)?${dirGroup}(?:\\s+side|\\s+edge)?\\b`, 'gi'), ' ')
    // strip standalone vastu quadrant tags like southeast / southwest / northeast / northwest
    .replace(/\b(?:north[\s-]?(?:east|west)|south[\s-]?(?:east|west)|[ns][ew])\b/gi, ' ');
}

function extractBoundCoreDirections(clause: string): { dirs: CorePreference[]; central: boolean; split: boolean } {
  const cleaned = stripNonCoreDirections(clause);
  const dirs: CorePreference[] = [];
  const coreNounSrc = '(?:elevator\\s+core|lift\\s+core|staircase\\s+core|stair\\s+core|vertical\\s+core|vertical\\s+circulation|bridge\\s+core|lift\\s+bank|stair\\/lift\\s+lobby|lift\\/stair\\s+lobby|lift\\s+lobby|lifts?|elevators?|staircases?|stairs?|cores?)';
  const mapDir = (token: string): CorePreference | undefined => {
    if (/^east/i.test(token)) return 'EAST';
    if (/^west/i.test(token)) return 'WEST';
    if (/^north/i.test(token)) return 'NORTH';
    if (/^south/i.test(token)) return 'SOUTH';
    return undefined;
  };
  // Pattern A: "<dir> [side/edge/facing/...] <coreNoun>" e.g. "east-side stair core", "west lift bank"
  const preRe = new RegExp(`\\b(east(?:ern)?|west(?:ern)?|north(?:ern)?|south(?:ern)?)(?:\\s*[-]\\s*side|\\s+side|\\s+edge)?\\s+(?:[a-z]+\\s+){0,2}${coreNounSrc}\\b`, 'gi');
  // Pattern B: "<coreNoun> [is/sits/located/positioned] on/at/to/toward/along [the] <dir> [side/edge]"
  const postRe = new RegExp(`\\b${coreNounSrc}\\b(?:\\s+(?:is|are|sits?|placed?|located?|positioned?|put|kept?|moved?|shifted?))?\\s*(?:on|at|to|along|toward|towards|near)\\s+(?:the\\s+)?(east(?:ern)?|west(?:ern)?|north(?:ern)?|south(?:ern)?)(?:\\s*[-]\\s*(?:side|edge)|\\s+(?:side|edge|wing|end))?\\b`, 'gi');
  for (const m of cleaned.matchAll(preRe)) {
    const d = mapDir(m[1]!);
    if (d && !dirs.includes(d)) dirs.push(d);
  }
  for (const m of cleaned.matchAll(postRe)) {
    const d = mapDir(m[1]!);
    if (d && !dirs.includes(d)) dirs.push(d);
  }
  const central = has(cleaned, /\b(central|centre|center|middle|core\s+in\s+the\s+middle|central\s+hub|shared\s+(?:central\s+)?(?:lift|stair|core|hub))\b/);
  const split = has(cleaned, /\b(split\s+cores?|separate(?:d)?\s+cores?|two\s+cores?)\b/);
  return { dirs, central, split };
}

function authoritativeCoreForShape(
  shape?: BuildingShape,
  massing?: BuildingMassingShape,
): {
  hasAuthoritativeShape: boolean;
  allowExplicitSingleDirection: boolean;
  corePreference: CorePreference;
  mandatoryCore?: CorePreference;
} {
  const effectiveMassing = massing ?? (
    shape === 'h_shape' ? 'H_SHAPE_WING'
    : shape === 't_shape' ? 'T_SHAPE_WING'
    : shape === 'u_shape' ? 'U_SHAPE_COURTYARD'
    : shape === 'l_shape' ? 'L_SHAPE_CORNER'
    : shape === 'cruciform_plus' ? 'CRUCIFORM_PLUS'
    : shape === 'curved_arc' ? 'CURVED_ARC'
    : shape === 'rectangular' ? 'COMPACT_DOUBLE_LOADED'
    : undefined
  );
  if (!effectiveMassing) {
    return { hasAuthoritativeShape: false, allowExplicitSingleDirection: true, corePreference: 'UNSPECIFIED' };
  }
  if (effectiveMassing === 'COMPACT_DOUBLE_LOADED') {
    // Rectangular floor plates natively support explicit single-direction cores (east/west/north/south/central/split),
    // while still resolving conflicting or ambiguous compass noise gracefully to CENTRAL.
    return { hasAuthoritativeShape: true, allowExplicitSingleDirection: true, corePreference: 'CENTRAL', mandatoryCore: 'CENTRAL' };
  }
  if (effectiveMassing === 'L_SHAPE_CORNER') {
    // L-shape anchors vertical core at wing junction rather than geometric centroid
    return { hasAuthoritativeShape: true, allowExplicitSingleDirection: false, corePreference: 'UNSPECIFIED', mandatoryCore: undefined };
  }
  if (effectiveMassing === 'T_SHAPE_WING') {
    return { hasAuthoritativeShape: true, allowExplicitSingleDirection: false, corePreference: 'CENTRAL', mandatoryCore: undefined };
  }
  return { hasAuthoritativeShape: true, allowExplicitSingleDirection: false, corePreference: 'CENTRAL', mandatoryCore: 'CENTRAL' };
}

/**
 * Interprets an architectural brief into a validated program.
 *
 * Throws `IntentConflictError` when the brief demands two incompatible things,
 * so the user sees the conflict instead of an arbitrary resolution.
 */
export function interpretArchitecturalIntent(input: InterpretIntentInput): ArchitecturalProgram {
  const prompt = input.prompt ?? input.aiPrompt ?? '';
  const clauses = clausesOf(prompt);
  const found: IntentClause[] = [];

  const core = accumulator<CorePreference>();
  const vent = accumulator<VentilationStrategy>();
  const priority = accumulator<DesignPriority>();
  const kitchenSize = accumulator<'LARGER' | 'STANDARD' | 'COMPACT'>();
  const kitchenStyle = accumulator<'OPEN' | 'ENCLOSED'>();
  const sitout = accumulator<'STANDARD' | 'COMPACT'>();
  const compactness = accumulator<'COMPACT' | 'STANDARD'>();
  const livingFacing = accumulator<'EAST' | 'WEST' | 'NORTH' | 'SOUTH'>();

  let coreIsRequired = false;
  let ventIsRequired = false;
  let bedroomsAwayFromLobby = false;
  let livingFirst = false;
  let minimizeCorridor = false;
  let bedroomBalconies: SoftPreferences['bedroomBalconies'] = 'NONE_REQUESTED';
  let stairCount = 2;
  let centerBuilding = false;
  let singleLift = false;
  let targetAreaSqFt: number | undefined;
  let areaTargetScope: MandatoryRequirements['areaTargetScope'];
  let properSpaceUtilization = false;
  let ventilatedCentralOtsShafts = false;
  let requestsDifferentShape = false;
  let preferredMassingShape: BuildingMassingShape | undefined;

  const fullLower = normalizeBriefSpelling(prompt);
  if (/\b(?:building\s+center(?:ed)?|center(?:ed)?\s+(?:the\s+)?building|center(?:ed)?\s+inside\s+(?:the\s+)?permissible)\b/.test(fullLower)) {
    centerBuilding = true;
  }
  if (
    /\b(?:proper\s+space\s+utilization|space\s+utilization|efficient\s+space|high\s+efficiency|compact\s+(?:layout|plan|building|footprint|efficiency|floor\s+plate|massing)|no\s+wasted\s+space|minimize\s+wasted|maximi[sz]e\s+(?:usable|plot)|utili[sz]e\s+(?:the\s+)?(?:full|entire|whole|complete)\s+plot|full\s+plot|full\s+setback|within\s+(?:the\s+)?setbacks?)\b/.test(fullLower) ||
    /\b\d+(?:\.\d+)?\s*(?:m|ft|mm)\s+setbacks?\b/.test(fullLower)
  ) {
    properSpaceUtilization = true;
  }
  const negOtsGlobal = /\b(?:no|not|without|omit|exclude|zero)\s+(?:any\s+)?(?:ots|open[\s-]to[\s-]sky)\b/.test(fullLower);
  if (!negOtsGlobal && /\b(?:ventilated?\s+(?:central\s+)?ots|central\s+ots\s+shafts?|ots\s+shafts?|ventilation\s+shafts?|light\s+wells?)\b/.test(fullLower)) {
    ventilatedCentralOtsShafts = true;
  }
  if (/\b(?:differ(?:e|a)?nt\s+(?:building\s+|footprint\s+|layout\s+)?shape|non[\s-]standard\s+(?:building\s+)?shape|unique\s+(?:building\s+)?shape|varied\s+(?:building\s+)?shape|h[\s-]?shape|t[\s-]?shape|u[\s-]?shape|l[\s-]?shape|cruciform|plus[\s-]?shape|pinwheel|stepped|curved|crescent|arc[\s-]?shape|swept[\s-]?arc)\b/.test(fullLower)) {
    requestsDifferentShape = true;
  }
  if (/\bh[\s-]?shape|h[\s-]?wing\b/.test(fullLower)) preferredMassingShape = 'H_SHAPE_WING';
  else if (/\bt[\s-]?shape|t[\s-]?wing\b/.test(fullLower)) preferredMassingShape = 'T_SHAPE_WING';
  else if (/\bu[\s-]?shape\b/.test(fullLower)) preferredMassingShape = 'U_SHAPE_COURTYARD';
  else if (/\bl[\s-]?shape|corner[\s-]?wing\b/.test(fullLower)) preferredMassingShape = 'L_SHAPE_CORNER';
  else if (/\bcurved\b|\bcrescent\b|\barc[\s-]?shape\b|\bswept[\s-]?arc\b/.test(fullLower)) preferredMassingShape = 'CURVED_ARC';
  else if (/\bcruciform\b|(?:\bplus|\+)[\s-]*shape\b/.test(fullLower)) preferredMassingShape = 'CRUCIFORM_PLUS';
  else if (/\bpinwheel\b/.test(fullLower)) preferredMassingShape = 'PINWHEEL_CLUSTER';
  else if (/\bstepped(?:\s+offset)?\b/.test(fullLower)) preferredMassingShape = 'STEPPED_OFFSET_BLOCK';
  else if (/\bcompact\s+(?:double[\s-]loaded\s+)?block\b/.test(fullLower)) preferredMassingShape = 'COMPACT_DOUBLE_LOADED';
  const areaMatch = fullLower.match(/\b(\d[\d,]*(?:\.\d+)?)\s*(?:sq\.?\s*ft\.?|sqft|square\s+feet)\b/);
  if (areaMatch) {
    const parsedArea = Number(areaMatch[1]!.replace(/,/g, ''));
    if (Number.isFinite(parsedArea) && parsedArea > 0) {
      targetAreaSqFt = parsedArea;
      if (/\bgross\s+floor\s+area\b/.test(fullLower)) {
        areaTargetScope = 'GROSS_FLOOR_AREA';
      } else if (/\b(?:total\s+carpet\s+area\s+per\s+floor|carpet\s+area\s+per\s+floor|floor\s+total\s+carpet)\b/.test(fullLower)) {
        areaTargetScope = 'FLOOR_TOTAL_CARPET';
      } else if (/\b(?:carpet\s+area\s+per\s+(?:apartment|flat|unit)|per\s+(?:apartment|flat|unit)\s+carpet)\b/.test(fullLower)) {
        areaTargetScope = 'PER_APARTMENT_CARPET';
      }
    }
  }

  const advisoryNotices: string[] = [];
  const authoritative = authoritativeCoreForShape(input.buildingShape, input.buildingMassingShape);

  for (const clause of clauses) {
    // ── Vertical circulation placement ────────────────────────────────────
    const mentionsCore = has(clause, CORE_NOUN_RE);
    if (mentionsCore) {
      const { dirs: matchedDirs, central, split } = extractBoundCoreDirections(clause);

      // Strip explicit non-core negations (e.g. "NO OTS", "no balconies") so an
      // unpunctuated clause like "NO OTS CENTER BUILDING central lift" does not
      // misinterpret "NO" as negating the lift/core placement.
      const clauseWithoutNonCoreNegation = stripNonCoreDirections(clause).replace(
        /\b(?:no|not|avoid|don't|do\s+not|never|without|omit|exclude|zero)\s+(?:any\s+)?(?:ots|open[\s-]to[\s-]sky(?:\s+courtyard)?|courtyards?|atriums?|light\s+wells?|air\s+wells?|balcon(?:y|ies)|utility(?:\s+balcon(?:y|ies))?)\b/g,
        '',
      );
      if ((matchedDirs.length > 0 || central || split) && has(clauseWithoutNonCoreNegation, NEGATED)) {
        if (authoritative.hasAuthoritativeShape) {
          advisoryNotices.push('Ambiguous negated core clause resolved to native shape structural core.');
        } else {
          throw new IntentConflictError(
            'AMBIGUOUS_CORE_PLACEMENT',
            'state the desired core placement directly; a negated placement is not silently inverted',
          );
        }
      } else {
        for (const dir of matchedDirs) record(core, dir, clause);
        if (central) record(core, 'CENTRAL', clause);
        if (split) record(core, 'SPLIT', clause);
        // "Place the core ..." / "provide a central lift core" / "central lift" reads as an instruction.
        if (
          has(clause, /\b(place|position|put|locate|keep|move|shift|provide|with|have|having|include|feature)\b/) ||
          ((matchedDirs.length > 0 || central || split) && !has(clause, /\b(prefer\w*|ideal\w*|optional\w*)\b/))
        ) {
          coreIsRequired = true;
        }
      }
      if (has(clause, /\b(?:one|1|single|central)\s+lift\b/) && !has(clause, /\blift\s+(?:core|bank|shafts)\b/) && !has(clause, /\blifts\b/)) {
        singleLift = true;
      }

      if (has(clause, /\b(compact|tight|efficient|minimal|narrow)\b/)) record(compactness, 'COMPACT', clause);
      if (has(clause, /\b(spacious|generous|wide|grand)\b/)) record(compactness, 'STANDARD', clause);

      const stairMatch = clause.match(/\b(one|two|three|1|2|3)\s+(?:fire\s+)?(?:stairs?|staircases?)\b/);
      if (stairMatch) {
        const word = stairMatch[1]!;
        stairCount = word === 'one' || word === '1' ? 1 : word === 'three' || word === '3' ? 3 : 2;
      } else if (has(clause, /\b(?:stairs?|staircases?)\s+(?:positioned\s+)?on\s+(?:both|either)\s+sides?\b/)) {
        stairCount = 2;
      }
    }

    // ── Ventilation / daylight strategy ──────────────────────────────────
    if (has(clause, /\b(courtyards?|atriums?|open[\s-]to[\s-]sky|ots|light\s+well|air\s+well)\b/)) {
      if (has(clause, NEGATED)) {
        record(vent, 'PERIMETER_ONLY', clause);
        ventIsRequired = true;
      } else {
        if (has(clause, /\b(central|centre|center|middle|internal)\b/) || !has(clause, /\b(side|lateral|perimeter|flank)\b/)) {
          record(vent, 'CENTRAL_COURTYARD', clause);
        } else {
          record(vent, 'SIDE_SHAFTS', clause);
        }
        if (has(clause, /\b(around|organiz|organis|centred|centered|design(?:ed)?)\b/)) ventIsRequired = true;
      }
    } else if (has(clause, /\b(shafts?|ducts?)\b/) && has(clause, /\b(side|lateral|perimeter|flank)\b/)) {
      record(vent, 'SIDE_SHAFTS', clause);
    }

    // ── Optimization priority ─────────────────────────────────────────────
    if (has(clause, /\b(daylight|sunlight|natural\s+light|cross[\s-]ventilation|ventilation|airflow|breeze)\b/)
      && has(clause, /\b(prioriti[sz]e|priority|maximi[sz]e|focus|emphas)\b/)) {
      record(priority, 'DAYLIGHT_VENTILATION', clause);
    }
    if (has(clause, /\b(privacy|private|away\s+from\s+(?:the\s+)?(?:shared\s+)?lobby|quiet)\b/)) {
      record(priority, 'PRIVACY_CIRCULATION', clause);
      if (has(clause, /\b(bedrooms?)\b/) || has(clause, /away\s+from/)) bedroomsAwayFromLobby = true;
    }
    if (has(clause, /\b(compact|efficien\w*|minimi[sz]e\s+(?:inefficient\s+)?corridors?|space[\s-]saving)\b/)) {
      record(priority, 'COMPACT_EFFICIENCY', clause);
      if (has(clause, /corridors?/)) minimizeCorridor = true;
    }

    // ── Kitchen ───────────────────────────────────────────────────────────
    if (has(clause, /\bkitchens?\b/)) {
      if (has(clause, /\b(large|larger|big|bigger|spacious|generous|expanded)\b/)) {
        record(kitchenSize, 'LARGER', clause);
        record(priority, 'KITCHEN_DINING', clause);
      }
      if (has(clause, /\b(small|smaller|compact|minimal)\b/)) record(kitchenSize, 'COMPACT', clause);
      if (has(clause, /\b(open|breakfast\s+counter|island)\b/)) record(kitchenStyle, 'OPEN', clause);
      if (has(clause, /\b(enclosed|closed|separate(?:d)?)\b/)) record(kitchenStyle, 'ENCLOSED', clause);
    }

    // ── Sit-out / main balcony ───────────────────────────────────────────
    if (has(clause, /\b(sit[\s-]?outs?|main\s+balcon(?:y|ies)|living\s+balcon(?:y|ies))\b/)) {
      if (has(clause, /\b(small|smaller|compact|minimal|narrow)\b/)) record(sitout, 'COMPACT', clause);
      if (has(clause, /\b(large|larger|generous|standard)\b/)) record(sitout, 'STANDARD', clause);
    }

    // ── Bedroom balconies ────────────────────────────────────────────────
    if (has(clause, /\bbalcon(?:y|ies)\b/) && has(clause, /\b(bedrooms?|every\s+bedroom|each\s+bedroom|all\s+bedrooms?)\b/)) {
      bedroomBalconies = has(clause, /\b(where\s+feasible|where\s+possible|if\s+feasible)\b/)
        ? 'WHERE_FEASIBLE'
        : 'ALL_BEDROOMS';
    }

    // ── Entrance sequence ────────────────────────────────────────────────
    if (has(clause, /\b(living[\s-]first|entrance.*living|living.*entrance|enter.*living)\b/)) livingFirst = true;

    // ── Living room orientation ──────────────────────────────────────────
    const livingClause = stripNonCoreDirections(clause).replace(/\bliving\s+balcon(?:y|ies)\b/gi, ' ');
    if (has(livingClause, /\b(living|livings?\s+spaces?|living\s+rooms?)\b/)) {
      const dirs: Array<[RegExp, 'EAST' | 'WEST' | 'NORTH' | 'SOUTH']> = [
        [/\beast(?:ern)?[\s-]*(?:facing)?\b/, 'EAST'],
        [/\bwest(?:ern)?[\s-]*(?:facing)?\b/, 'WEST'],
        [/\bnorth(?:ern)?[\s-]*(?:facing)?\b/, 'NORTH'],
        [/\bsouth(?:ern)?[\s-]*(?:facing)?\b/, 'SOUTH'],
      ];
      for (const [re, dir] of dirs) if (has(livingClause, re)) record(livingFacing, dir, clause);
    }
  }

  const pickOrAdvise = <T>(acc: Accumulator<T>, code: string, label: string): T | undefined => {
    if (acc.values.size > 1) {
      if (authoritative.hasAuthoritativeShape) {
        const values = [...acc.values];
        advisoryNotices.push(`Ambiguous ${label} (${values.join(' vs ')}) resolved cleanly for ${input.buildingShape ?? input.buildingMassingShape}.`);
        return values[0];
      }
      return sole(acc, code, label);
    }
    return acc.values.values().next().value;
  };

  let corePick: CorePreference | undefined;
  if (authoritative.hasAuthoritativeShape) {
    if (core.values.size === 1 && authoritative.allowExplicitSingleDirection) {
      corePick = core.values.values().next().value;
    } else {
      if (core.values.size > 1) {
        advisoryNotices.push(
          `Conflicting directional core text (${[...core.values].join(' vs ')}) was overridden in favor of ${input.buildingShape ?? input.buildingMassingShape} native core geometry.`,
        );
      } else if (core.values.size === 1) {
        const textCore = core.values.values().next().value;
        if (textCore && authoritative.mandatoryCore && textCore !== authoritative.mandatoryCore) {
          advisoryNotices.push(
            `Directional core preference (${textCore}) deferred to ${input.buildingShape ?? input.buildingMassingShape} native ${authoritative.mandatoryCore} core.`,
          );
        }
      }
      corePick = authoritative.mandatoryCore ?? authoritative.corePreference;
      coreIsRequired = Boolean(authoritative.mandatoryCore);
    }
  } else {
    corePick = sole(core, 'CONFLICTING_CORE_PLACEMENT', 'core placement');
  }
  const ventPick = pickOrAdvise(vent, 'CONFLICTING_VENTILATION_STRATEGY', 'ventilation strategy');
  const kitchenSizePick = pickOrAdvise(kitchenSize, 'CONFLICTING_KITCHEN_PREFERENCE', 'kitchen size');
  const kitchenStylePick = pickOrAdvise(kitchenStyle, 'CONFLICTING_KITCHEN_PREFERENCE', 'kitchen style');
  const sitoutPick = pickOrAdvise(sitout, 'CONFLICTING_SITOUT_PREFERENCE', 'sit-out size');
  const compactnessPick = pickOrAdvise(compactness, 'CONFLICTING_CORE_PREFERENCE', 'core compactness');
  const livingFacingPick = pickOrAdvise(livingFacing, 'CONFLICTING_LIVING_ORIENTATION', 'living orientation');

  // A single brief may legitimately mention several priorities; the strongest
  // explicit one wins in a fixed order rather than by accident of clause order.
  const priorityOrder: DesignPriority[] = [
    'DAYLIGHT_VENTILATION',
    'PRIVACY_CIRCULATION',
    'KITCHEN_DINING',
    'COMPACT_EFFICIENCY',
  ];
  const priorityPick = priorityOrder.find(p => priority.values.has(p)) ?? 'UNSPECIFIED';

  // Record every interpreted clause with the brief fragment that produced it,
  // so each decision stays traceable back to the user's own words.
  const collect = <T>(topic: string, acc: Accumulator<T>, required: boolean): void => {
    for (const value of acc.values) {
      found.push({
        topic,
        value: String(value),
        strength: required ? 'REQUIRED' : 'PREFERRED',
        evidence: acc.evidence.get(value) ?? '',
      });
    }
  };

  collect('corePlacement', core, coreIsRequired);
  collect('ventilationStrategy', vent, ventIsRequired);
  collect('priority', priority, false);
  collect('kitchenSize', kitchenSize, false);
  collect('kitchenStyle', kitchenStyle, false);
  collect('sitoutSize', sitout, false);
  collect('coreCompactness', compactness, false);
  collect('livingOrientation', livingFacing, false);

  const preferences: SoftPreferences = {
    corePreference: corePick ?? 'UNSPECIFIED',
    ventilationStrategy: ventPick ?? 'UNSPECIFIED',
    priority: priorityPick,
    bedroomsAwayFromLobby,
    bedroomBalconies,
    kitchenSize: kitchenSizePick ?? 'STANDARD',
    kitchenStyle: kitchenStylePick ?? 'UNSPECIFIED',
    sitoutSize: sitoutPick ?? 'STANDARD',
    livingFirstEntrance: livingFirst,
    minimizeCorridor,
    coreCompactness: compactnessPick ?? 'STANDARD',
    livingOrientation: livingFacingPick ?? 'UNSPECIFIED',
    ...(properSpaceUtilization ? { properSpaceUtilization: true } : {}),
    ...(ventilatedCentralOtsShafts ? { ventilatedCentralOtsShafts: true } : {}),
    ...(requestsDifferentShape ? { requestsDifferentShape: true } : {}),
    ...(preferredMassingShape ? { preferredMassingShape } : {}),
  };

  const mandatory: MandatoryRequirements = {
    flatsPerFloor: input.flatsPerFloor,
    unitTypes: input.unitTypes,
    ...(input.targetWeights ? { targetWeights: input.targetWeights } : {}),
    everyBathroomVentilated: true,
    everyFlatAccessibleFromCommonCore: true,
    stairCount,
    withinBuildingEnvelope: true,
    ...(coreIsRequired && corePick ? { corePlacement: corePick } : {}),
    ...(ventIsRequired && ventPick ? { ventilationStrategy: ventPick } : {}),
    ...(centerBuilding ? { centerBuilding: true } : {}),
    ...(singleLift ? { singleLift: true } : {}),
    ...(targetAreaSqFt !== undefined ? { targetAreaSqFt } : {}),
    ...(areaTargetScope !== undefined ? { areaTargetScope } : {}),
  };

  // The seed digest covers only the choices that affect WHICH organization is
  // built, not the preferences applied inside each flat.
  //
  // Kitchen size, sit-out size and kitchen style are resolved by the room
  // slicer after the topology is fixed. Letting them perturb the digest would
  // make two briefs that differ only in kitchen size explore the families in a
  // different order andpossibly land on different topologies, so a "larger kitchen"
  // brief could end up with a smaller kitchen in a differently-shaped flat —
  // the comparison a user actually makes would then be meaningless.
  const digestSource = JSON.stringify({
    mandatory,
    organization: {
      corePreference: preferences.corePreference,
      ventilationStrategy: preferences.ventilationStrategy,
      // `priority` is deliberately EXCLUDED. A brief that only asks for a
      // larger kitchen sets priority KITCHEN_DINING, and letting that reorder
      // the families would hand the two briefs differently-shaped flats — so
      // the user's "larger kitchen" could arrive smaller, in a different plan.
      // Priority still drives scoring and ranking; it just does not perturb
      // the exploration seed.
      bedroomsAwayFromLobby: preferences.bedroomsAwayFromLobby,
      minimizeCorridor: preferences.minimizeCorridor,
      coreCompactness: preferences.coreCompactness,
      livingOrientation: preferences.livingOrientation,
    },
  });
  let digest = 2166136261;
  for (let i = 0; i < digestSource.length; i++) {
    digest ^= digestSource.charCodeAt(i);
    digest = Math.imul(digest, 16777619);
  }

  return {
    mandatory,
    preferences,
    clauses: found,
    intentDigest: (digest >>> 0).toString(16).padStart(8, '0'),
    sourcePrompt: prompt,
    ...(advisoryNotices.length > 0 ? { advisoryNotices } : {}),
  };
}

/**
 * Deterministically validates a program that may have come from an AI proposal.
 * Structure and value domains are checked here; physical feasibility is decided
 * later by the topology families and the geometry validators.
 */
export function validateProgram(program: ArchitecturalProgram): { readonly valid: boolean; readonly issues: readonly string[] } {
  const issues: string[] = [];
  const { mandatory, preferences } = program;

  if (![1, 2, 3, 4, 5, 6].includes(mandatory.flatsPerFloor)) issues.push('flatsPerFloor must be 1, 2, 3, 4, 5 or 6');
  if (mandatory.unitTypes.length !== mandatory.flatsPerFloor) {
    issues.push(`unitTypes length ${mandatory.unitTypes.length} must equal flatsPerFloor ${mandatory.flatsPerFloor}`);
  }
  if (mandatory.unitTypes.some(t => !/^[1-4]BHK$/.test(t))) issues.push('unitTypes must each be 1BHK..4BHK');
  if (!Number.isInteger(mandatory.stairCount) || mandatory.stairCount < 1 || mandatory.stairCount > 3) {
    issues.push('stairCount must be 1, 2 or 3');
  }
  if (mandatory.everyBathroomVentilated !== true) issues.push('bathroom ventilation is not negotiable');
  if (mandatory.everyFlatAccessibleFromCommonCore !== true) issues.push('flat access is not negotiable');
  if (mandatory.withinBuildingEnvelope !== true) issues.push('envelope containment is not negotiable');

  const coreDomain: CorePreference[] = ['CENTRAL', 'EAST', 'WEST', 'NORTH', 'SOUTH', 'SPLIT', 'UNSPECIFIED'];
  if (!coreDomain.includes(preferences.corePreference)) issues.push('unknown core preference');
  if (mandatory.corePlacement && !coreDomain.includes(mandatory.corePlacement)) issues.push('unknown mandatory core placement');
  if (mandatory.corePlacement && preferences.corePreference !== mandatory.corePlacement) {
    issues.push('mandatory core placement disagrees with interpreted preference');
  }

  return { valid: issues.length === 0, issues };
}
