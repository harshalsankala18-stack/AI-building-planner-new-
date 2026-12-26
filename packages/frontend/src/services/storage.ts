/**
 * Persistence Layer: LocalStorage & JSON Import/Export.
 * Strictly adheres to project envelope versioning and domain validation.
 */

import { readCachedBuilding } from './cached-building';
import { generateApartmentWalls, openingFitsApartmentWall } from '@ai-floor-planner/geometry-engine';
import type {
  Building,
  BuildingBudgetIntent,
  CandidatePlan,
  FootprintIntent,
  GenerationControlState,
  SpaceProgram,
  Stair,
  CanonicalFurnitureItem,
} from '@ai-floor-planner/core';
import {
  projectStore,
  type IndexedDbProjectStore,
  type PersistenceResult,
  type PersistenceState,
} from './durable-project-store';
import {
  serializeBuilding,
  validateBuildingSchema,
  createBuilding,
  addRoom,
  addDoor,
  addWindow,
  createWall,
  RoomType,
  DoorType,
  WindowType,
  WallType,
  Direction,
  ColumnShape,
  StairType,
  deriveSpaceProgramFromBuilding,
  deriveFootprintIntent,
  createGenerationControlState,
  validateGenerationControl,
  createUnreviewedBudget,
  refreshBudgetApproval,
  canonicalGeometryHash,
} from '@ai-floor-planner/core';

export type ProjectSyncState = 'synced' | 'local_draft' | 'syncing' | 'conflict' | 'error';
export type ComplianceStatus = 'ASSESSED' | 'STALE' | 'UNASSESSED';

export interface ProjectRevisionConflict {
  readonly expectedBaseRevision: number;
  readonly currentRevision: number;
  readonly currentHash?: string;
  readonly currentBuilding?: Building;
  readonly receivedAt: string;
}

export interface ProjectEnvelope {
  readonly schemaVersion: number;
  readonly projectId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly building: Building;
  readonly requiredRoomCounts?: Partial<Record<RoomType, number>>;
  readonly category?: BuildingCategory;
  readonly status?: ProjectLifecycleStatus;
  readonly spaceProgram?: SpaceProgram;
  readonly footprintIntent?: FootprintIntent;
  readonly buildingBudget?: BuildingBudgetIntent;
  /** Last known server revision that this project snapshot synced from or committed to. */
  readonly serverRevision?: number;
  /** Canonical hash of the last confirmed server revision. */
  readonly serverCanonicalHash?: string;
  /** Honest sync status distinguishing local drafts from server-synced revisions. */
  readonly syncState?: ProjectSyncState;
  /** Stable idempotency key for safely retrying an interrupted commit. */
  readonly pendingIdempotencyKey?: string | null;
  /** Preserved conflict payload when a stale save fails against a newer head revision. */
  readonly conflict?: ProjectRevisionConflict | null;
  /** Non-geometric Pascal scene settings associated with the base revision. */
  readonly sceneSettings?: Record<string, unknown>;
  /** null is a save-time tombstone used to invalidate stale alternatives. */
  readonly generationSession?: GenerationSession | null;
  readonly generationControl?: GenerationControlState;
  /** Latest AI concept image. Original artifacts remain immutable server-side. */
  readonly floorPlanImage?: FloorPlanImageSession | null;
  /** Gemini architectural evaluation of the accepted plan (PRD 25). Never validity. */
  readonly architecturalEvaluation?: ArchitecturalEvaluation | null;
}

export interface GenerationSession {
  readonly requestHash?: string;
  readonly requestSeed?: number;
  readonly schemaVersion: 1;
  readonly generatedAt: string;
  readonly selectedCandidateId?: string;
  readonly candidates: readonly CandidatePlan[];
}

/**
 * Persisted Gemini architectural evaluation of an accepted plan (PRD 25).
 * Stored separately from validation: score is never treated as validity (PRD 26).
 */
export interface ArchitecturalEvaluation {
  readonly schemaVersion: 1;
  readonly projectId: string;
  readonly planId: string;
  readonly generatedAt: string;
  readonly overallScore: number;
  readonly requirementSatisfaction: number;
  readonly spatialQuality: number;
  readonly circulation: number;
  readonly adjacency: number;
  readonly zoning: number;
  readonly privacy: number;
  readonly daylight: number;
  readonly efficiency: number;
  readonly roomProportions: number;
  readonly orientation: number;
  readonly strengths: readonly string[];
  readonly concerns: readonly string[];
  readonly rationale: string;
  readonly model: string;
}

/**
 * Persisted AI concept image session (Master PRD Phase 2 §17/§18).
 * Records the reproducible request plus the immutable generation identity.
 */
export interface FloorPlanImageSession {
  readonly schemaVersion: 1;
  readonly generationId: string;
  readonly seed: number;
  readonly attempt: number;
  readonly generatedAt: string;
  readonly promptVersion: number;
  readonly model: string;
  readonly provider: string;
  readonly mimeType: string;
  readonly imageBase64: string;
  readonly request: Record<string, unknown>;
  /** Canonical building identity/version the image was generated from. */
  readonly contextSignature: string;
}

export const BUILDING_CATEGORIES = ['residential', 'commercial', 'mixed_use', 'educational'] as const;
export type BuildingCategory = (typeof BUILDING_CATEGORIES)[number];

/**
 * Tolerant reader for the persisted AI concept image session. An unknown or
 * corrupt entry yields undefined — the UI then offers a fresh generation rather
 * than displaying a broken image or inventing one.
 */
function normalizeArchitecturalEvaluation(value: unknown): ArchitecturalEvaluation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const evaluation = value as Partial<ArchitecturalEvaluation>;
  if (
    evaluation.schemaVersion !== 1
    || typeof evaluation.projectId !== 'string'
    || typeof evaluation.planId !== 'string'
    || typeof evaluation.overallScore !== 'number'
    || !Array.isArray(evaluation.strengths)
    || !Array.isArray(evaluation.concerns)
  ) return undefined;
  return evaluation as ArchitecturalEvaluation;
}

function normalizeFloorPlanImageSession(value: unknown): FloorPlanImageSession | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const session = value as Partial<FloorPlanImageSession>;
  if (
    session.schemaVersion !== 1
    || typeof session.generationId !== 'string'
    || typeof session.imageBase64 !== 'string'
    || session.imageBase64.length === 0
    || typeof session.seed !== 'number'
    || typeof session.mimeType !== 'string'
    || !session.request
    || typeof session.request !== 'object'
  ) return undefined;
  return {
    ...session as FloorPlanImageSession,
    attempt: typeof session.attempt === 'number' ? session.attempt : 0,
    contextSignature: typeof session.contextSignature === 'string' ? session.contextSignature : '',
  };
}

export const PROJECT_LIFECYCLE_STATUSES = [
  'CONCEPT', 'DESIGNING', 'ANALYZING', 'GENERATED', 'REVIEW_REQUIRED', 'REVIEWED', 'RELEASED',
] as const;
export type ProjectLifecycleStatus = (typeof PROJECT_LIFECYCLE_STATUSES)[number];

export const CURRENT_PROJECT_SCHEMA_VERSION = 9;

export interface ProjectHeader {
  readonly id: string;
  readonly name: string;
  readonly updatedAt: string;
  readonly roomCount: number;
  readonly plotArea: number;
  readonly floorCount: number;
  readonly plotWidth: number;
  readonly plotDepth: number;
  readonly category: BuildingCategory;
  readonly status: ProjectLifecycleStatus;
  readonly complianceScore: number | null;
  readonly complianceStatus: ComplianceStatus;
  readonly serverRevision?: number;
  readonly syncState?: ProjectSyncState;
}

export function extractEnvelopeCompliance(building: Building | undefined): {
  readonly complianceScore: number | null;
  readonly complianceStatus: ComplianceStatus;
} {
  const report = (building?.metadata as any)?.complianceReport;
  const rawScore = report && typeof report.score === 'number' && Number.isFinite(report.score)
    ? report.score
    : null;
  if (rawScore === null) {
    return { complianceScore: null, complianceStatus: 'UNASSESSED' };
  }
  const assessedHash =
    typeof report?.assessedCanonicalHash === 'string'
      ? report.assessedCanonicalHash
      : typeof report?.canonicalHash === 'string'
        ? report.canonicalHash
        : undefined;
  const currentHash = building ? canonicalGeometryHash(building) : undefined;
  const isStale =
    report?.stale === true ||
    (Boolean(assessedHash && currentHash) && assessedHash !== currentHash);
  return {
    complianceScore: rawScore,
    complianceStatus: isStale ? 'STALE' : 'ASSESSED',
  };
}

const STORAGE_KEY_PREFIX = 'ai_floor_planner_proj_';
const ACTIVE_PROJECT_KEY = 'ai_floor_planner_active_id';

/**
 * Outcome of a project save, reported honestly.
 *
 * `durability` is the state of the durable write; `SAVED` means the IndexedDB
 * transaction completed. Geometry is always in memory and readable this session
 * once `inMemory` is true, even when the durable write failed — those are
 * different facts and the UI must be able to tell them apart.
 */
export interface SaveOutcome {
  readonly durability: PersistenceState;
  readonly inMemory: boolean;
  readonly reason?: string;
  /** Resolves when the durable write settles. Await when certainty matters. */
  readonly durable: Promise<PersistenceResult>;
}

function normalizeBuildingCategory(value: unknown): BuildingCategory {
  return BUILDING_CATEGORIES.includes(value as BuildingCategory)
    ? value as BuildingCategory
    : 'residential';
}

function normalizeProjectStatus(value: unknown): ProjectLifecycleStatus {
  return PROJECT_LIFECYCLE_STATUSES.includes(value as ProjectLifecycleStatus)
    ? value as ProjectLifecycleStatus
    : 'CONCEPT';
}

function normalizeRequiredRoomCounts(input: unknown): Partial<Record<RoomType, number>> {
  if (!input || typeof input !== 'object') return {};
  const allowedTypes = new Set<string>(Object.values(RoomType));
  const counts: Partial<Record<RoomType, number>> = {};
  for (const [type, rawCount] of Object.entries(input as Record<string, unknown>)) {
    if (!allowedTypes.has(type) || !Number.isFinite(rawCount)) continue;
    const count = Math.max(0, Math.floor(rawCount as number));
    if (count > 0) counts[type as RoomType] = count;
  }
  return counts;
}

/**
 * Project persistence.
 *
 * Canonical building geometry is held in IndexedDB through
 * `durable-project-store`, not in `localStorage`. A generated G+4 apartment
 * serializes to roughly 2.39 MB and a G+10 to 5.73 MB, against a ~5 MB
 * `localStorage` budget shared by every project — which is exactly why
 * finalization used to fail with a quota error. `localStorage` now keeps only
 * the active project id, which is a handful of bytes.
 *
 * Reads stay synchronous, served from the store's in-memory mirror that
 * `hydrateProjectStorage()` fills before the app renders. That keeps the
 * roughly eighteen existing synchronous call sites working unchanged.
 */
export class LocalStorageProjectStorage {
  /**
   * Persists a project envelope.
   *
   * Returns the outcome rather than throwing on a storage failure: the
   * geometry is already in the session and must not be discarded because a
   * durable write failed. Callers that need certainty await `outcome.durable`.
   *
   * Still throws on a genuine programming error — a malformed envelope that
   * cannot be serialized at all — because that is a defect, not a capacity
   * problem, and should not be reported as a storage issue.
   */
  save(envelope: ProjectEnvelope): SaveOutcome {
    // Read the previous record ONCE. The old implementation called JSON.parse
    // on it six separate times, which on a multi-megabyte payload was pure
    // waste on the hot finalization path.
    const previousRaw = projectStore.read(envelope.projectId);
    const previous = previousRaw ? safeParse(previousRaw) : undefined;

    const category = normalizeBuildingCategory(envelope.category);
    const previousProgram = previous?.spaceProgram as SpaceProgram | undefined;
    const previousFootprint = previous?.footprintIntent as FootprintIntent | undefined;
    const previousGeneration = previous?.generationSession as GenerationSession | undefined;
    const previousControl = previous?.generationControl as GenerationControlState | undefined;
    const previousImage = previous?.floorPlanImage as FloorPlanImageSession | undefined;
    const previousServerRevision = typeof previous?.serverRevision === 'number' ? previous.serverRevision : undefined;
    const previousServerHash = typeof previous?.serverCanonicalHash === 'string' ? previous.serverCanonicalHash : undefined;
    const previousSyncState = previous?.syncState as ProjectSyncState | undefined;
    const previousIdempotencyKey = typeof previous?.pendingIdempotencyKey === 'string' ? previous.pendingIdempotencyKey : undefined;
    const previousConflict = previous?.conflict as ProjectRevisionConflict | undefined;
    const previousSceneSettings = previous?.sceneSettings as Record<string, unknown> | undefined;

    const candidateProgram = envelope.spaceProgram ?? previousProgram;
    const spaceProgram = candidateProgram?.category === category
      ? candidateProgram
      : deriveSpaceProgramFromBuilding(envelope.building, category);
    const footprintIntent = envelope.footprintIntent ?? previousFootprint ?? deriveFootprintIntent(envelope.building);
    const generationControl = validateGenerationControl(
      envelope.generationControl ?? previousControl ?? createGenerationControlState(),
      envelope.building,
    ).state;
    const buildingBudget = normalizeBudget(
      envelope.buildingBudget ?? previous?.buildingBudget,
      { building: envelope.building, program: spaceProgram, footprint: footprintIntent, generationControl },
    );

    const serialized = JSON.stringify({
      ...envelope,
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      category,
      spaceProgram,
      buildingBudget,
      footprintIntent,
      serverRevision: envelope.serverRevision ?? previousServerRevision,
      serverCanonicalHash: envelope.serverCanonicalHash ?? previousServerHash,
      syncState: envelope.syncState ?? previousSyncState,
      pendingIdempotencyKey: envelope.pendingIdempotencyKey === null
        ? undefined
        : envelope.pendingIdempotencyKey ?? previousIdempotencyKey,
      conflict: envelope.conflict === null
        ? undefined
        : envelope.conflict ?? previousConflict,
      sceneSettings: envelope.sceneSettings ?? previousSceneSettings,
      generationSession: envelope.generationSession === null
        ? undefined
        : envelope.generationSession ?? previousGeneration,
      floorPlanImage: envelope.floorPlanImage === null
        ? undefined
        : envelope.floorPlanImage ?? previousImage,
      generationControl,
      building: JSON.parse(serializeBuilding(envelope.building)),
    });

    const durable = projectStore.write(envelope.projectId, serialized);

    // The active id is small and must survive a reload, so it stays in
    // localStorage. A failure here is not fatal to the save.
    try {
      localStorage.setItem(ACTIVE_PROJECT_KEY, envelope.projectId);
    } catch (error) {
      console.warn('Could not record the active project id:', error);
    }

    // The payload is in the mirror synchronously, so the session can continue
    // immediately. Durability is reported as PENDING until the transaction
    // settles; it is never claimed to be SAVED before then.
    return {
      durability: projectStore.isAvailable() ? 'PENDING' : 'UNAVAILABLE',
      inMemory: true,
      reason: projectStore.isAvailable() ? undefined : projectStore.unavailable(),
      durable,
    };
  }

  load(projectId: string, onInvalid?: (reason: string) => void): ProjectEnvelope | null {
    try {
      const raw = projectStore.read(projectId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const building = readCachedBuilding(parsed.building);
      const category = normalizeBuildingCategory(parsed.category);
      const savedProgram = parsed.spaceProgram as SpaceProgram | undefined;
      const savedFootprint = parsed.footprintIntent as FootprintIntent | undefined;
      const savedGeneration = parsed.generationSession as GenerationSession | undefined;
      const savedControl = parsed.generationControl as GenerationControlState | undefined;
      const program = savedProgram?.category === category ? savedProgram : deriveSpaceProgramFromBuilding(building, category);
      const footprint = savedFootprint ?? deriveFootprintIntent(building);
      const control = validateGenerationControl(savedControl, building).state;
      return {
        ...parsed,
        schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
        building,
        requiredRoomCounts: normalizeRequiredRoomCounts(parsed.requiredRoomCounts),
        buildingBudget: normalizeBudget(parsed.buildingBudget, { building, program, footprint, generationControl: control }),
        category,
        status: normalizeProjectStatus(parsed.status),
        spaceProgram: program,
        footprintIntent: footprint,
        generationSession: savedGeneration ? {
          ...savedGeneration,
          candidates: savedGeneration.candidates.map(candidate => ({
            ...candidate,
            building: readCachedBuilding(candidate.building),
          })),
        } : undefined,
        floorPlanImage: normalizeFloorPlanImageSession(parsed.floorPlanImage),
        architecturalEvaluation: normalizeArchitecturalEvaluation(parsed.architecturalEvaluation),
        generationControl: control,
        serverRevision: typeof parsed.serverRevision === 'number' ? parsed.serverRevision : undefined,
        serverCanonicalHash: typeof parsed.serverCanonicalHash === 'string' ? parsed.serverCanonicalHash : undefined,
        syncState: parsed.syncState as ProjectSyncState | undefined,
        pendingIdempotencyKey: typeof parsed.pendingIdempotencyKey === 'string' ? parsed.pendingIdempotencyKey : undefined,
        conflict: parsed.conflict as ProjectRevisionConflict | undefined,
        sceneSettings: parsed.sceneSettings as Record<string, unknown> | undefined,
      };
    } catch (err) {
      if (onInvalid) onInvalid(err instanceof Error ? err.message : 'Invalid project snapshot');
      else console.error(`Failed to load project ${projectId}:`, err);
      return null;
    }
  }

  list(): ProjectHeader[] {
    const list: ProjectHeader[] = [];
    const seenIds = new Set<string>();
    for (const record of projectStore.readAll()) {
      const data = safeParse(record.payload);
      if (!data || !data.projectId) continue;
      if (seenIds.has(data.projectId)) continue;
      seenIds.add(data.projectId);
      const comp = extractEnvelopeCompliance(data.building as Building | undefined);
      list.push({
        id: data.projectId,
        name: data.name ?? 'Untitled Project',
        updatedAt: data.updatedAt ?? record.updatedAt,
        roomCount: data.building?.floors?.reduce(
          (count: number, floor: { rooms?: unknown[] }) => count + (floor.rooms?.length ?? 0),
          0,
        ) ?? 0,
        plotArea: data.building?.site?.plotArea ?? 0,
        floorCount: data.building?.site?.plannedFloorCount ?? data.building?.floors?.length ?? 0,
        plotWidth: data.building?.site?.plotWidth ?? 0,
        plotDepth: data.building?.site?.plotDepth ?? 0,
        category: normalizeBuildingCategory(data.category),
        status: normalizeProjectStatus(data.status),
        complianceScore: comp.complianceScore,
        complianceStatus: comp.complianceStatus,
        serverRevision: typeof data.serverRevision === 'number' ? data.serverRevision : undefined,
        syncState: data.syncState as ProjectSyncState | undefined,
      });
    }
    return list.sort((a, b) => (b.updatedAt > a.updatedAt ? 1 : -1));
  }

  /** Explicit user deletion. There is no automatic eviction of user projects. */
  delete(projectId: string): void {
    void projectStore.remove(projectId);
    try {
      localStorage.removeItem(STORAGE_KEY_PREFIX + projectId);
      if (localStorage.getItem(ACTIVE_PROJECT_KEY) === projectId) {
        localStorage.removeItem(ACTIVE_PROJECT_KEY);
      }
    } catch (error) {
      console.warn('Could not clear the legacy localStorage entry:', error);
    }
  }

  getActiveProjectId(): string | null {
    try {
      return localStorage.getItem(ACTIVE_PROJECT_KEY);
    } catch {
      return null;
    }
  }

  setActiveProjectId(projectId: string): boolean {
    if (!projectStore.has(projectId)) return false;
    try {
      localStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
      return true;
    } catch {
      return false;
    }
  }

  /** Awaits the durable write for a project. */
  flush(projectId: string): Promise<PersistenceResult> {
    return projectStore.flush(projectId);
  }

  /** Reads back from durable storage and checks the digest. */
  verify(projectId: string): Promise<{ readonly ok: boolean; readonly reason?: string }> {
    return projectStore.verify(projectId);
  }

  usage(): ReturnType<IndexedDbProjectStore['usage']> {
    return projectStore.usage();
  }
}

/** Tolerant parse: a corrupt record is skipped, never allowed to break a list. */
function safeParse(raw: string): Record<string, any> | undefined {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Prepares project storage and migrates anything still in `localStorage`.
 *
 * Must be awaited before the app renders, because every synchronous read is
 * served from the store's mirror. Migration copies legacy records into
 * IndexedDB and only removes the `localStorage` original once the durable
 * write has actually completed — so an interrupted migration can lose nothing.
 */
export async function hydrateProjectStorage(): Promise<{
  readonly migrated: number;
  readonly failed: ReadonlyArray<{ projectId: string; reason: string }>;
  readonly durableAvailable: boolean;
}> {
  await projectStore.hydrate();

  const failed: Array<{ projectId: string; reason: string }> = [];
  let migrated = 0;

  // Collect legacy keys first: the loop below mutates localStorage, and
  // iterating by index while removing entries skips records.
  const legacyKeys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORAGE_KEY_PREFIX)) legacyKeys.push(key);
    }
  } catch (error) {
    console.warn('Could not enumerate legacy projects:', error);
  }

  for (const key of legacyKeys) {
    const projectId = key.slice(STORAGE_KEY_PREFIX.length);
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;

      // A project already in IndexedDB wins: it is the newer store, and
      // overwriting it with a stale localStorage copy would lose work.
      if (projectStore.has(projectId)) {
        localStorage.removeItem(key);
        continue;
      }

      const result = await projectStore.write(projectId, raw);
      if (result.state === 'SAVED') {
        localStorage.removeItem(key);
        migrated++;
      } else {
        // Leave the original in place. A legacy project is only removed once
        // its durable copy is confirmed.
        failed.push({ projectId, reason: result.reason ?? result.state });
      }
    } catch (error) {
      failed.push({ projectId, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  return { migrated, failed, durableAvailable: projectStore.isAvailable() };
}

export const projectStorage = new LocalStorageProjectStorage();

function normalizeBudget(value: unknown, context: import('@ai-floor-planner/core').ReviewedIntentContext): BuildingBudgetIntent {
  if (!value || typeof value !== 'object') return createUnreviewedBudget();
  const budget = value as BuildingBudgetIntent;
  if (budget.schemaVersion !== 1 || !budget.floorTargets || typeof budget.floorTargets !== 'object' || Array.isArray(budget.floorTargets)) return createUnreviewedBudget();
  return refreshBudgetApproval(context, budget);
}

/** Export project envelope as downloaded JSON file */
export function exportProjectAsJsonFile(envelope: ProjectEnvelope): void {
  const data = JSON.stringify(
    {
      ...envelope,
      building: JSON.parse(serializeBuilding(envelope.building)),
    },
    null,
    2,
  );
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${envelope.name.toLowerCase().replace(/\s+/g, '_')}_floorplan.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Validate and import project from JSON string */
export function parseAndValidateProjectJson(jsonString: string): ProjectEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON file format.');
  }

  const record = parsed as Record<string, unknown>;
  if (!record || typeof record !== 'object') {
    throw new Error('Imported JSON is not an object.');
  }

  const buildingData = (record.building ?? record) as Record<string, unknown>;
  let building: Building;
  const validationErrors = validateBuildingSchema(buildingData);
  if (validationErrors.length > 0) {
    try {
      const repaired = readCachedBuilding(buildingData as unknown as Building);
      const recheck = validateBuildingSchema(repaired);
      if (recheck.length > 0) {
        throw new Error(`Building schema validation failed: ${recheck.map((e: any) => `${e.path}: ${e.message}`).join(', ')}`);
      }
      building = repaired;
    } catch {
      throw new Error(`Building schema validation failed: ${validationErrors.map((e: any) => `${e.path}: ${e.message}`).join(', ')}`);
    }
  } else {
    building = readCachedBuilding(buildingData as unknown as Building);
  }
  const projectId = (record.projectId as string) ?? building.id;
  const name = (record.name as string) ?? building.name;

  const category = normalizeBuildingCategory(record.category);
  const importedProgram = record.spaceProgram as SpaceProgram | undefined;
  const importedFootprint = record.footprintIntent as FootprintIntent | undefined;
  const importedGeneration = record.generationSession as GenerationSession | undefined;
  const importedControl = record.generationControl as GenerationControlState | undefined;
  const program = importedProgram?.category === category ? importedProgram : deriveSpaceProgramFromBuilding(building, category);
  const footprint = importedFootprint ?? deriveFootprintIntent(building);
  return {
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    projectId,
    name,
    createdAt: (record.createdAt as string) ?? building.createdAt,
    updatedAt: (record.updatedAt as string) ?? new Date().toISOString(),
    building,
    requiredRoomCounts: normalizeRequiredRoomCounts(record.requiredRoomCounts),
    buildingBudget: normalizeBudget(record.buildingBudget, { building, program, footprint, generationControl: validateGenerationControl(importedControl, building).state }),
    category,
    status: normalizeProjectStatus(record.status),
    spaceProgram: importedProgram?.category === category
      ? importedProgram
      : deriveSpaceProgramFromBuilding(building, category),
    footprintIntent: importedFootprint ?? deriveFootprintIntent(building),
    generationSession: importedGeneration ? {
      ...importedGeneration,
      candidates: importedGeneration.candidates.map(candidate => ({
        ...candidate,
        building: readCachedBuilding(candidate.building),
      })),
    } : undefined,
    generationControl: validateGenerationControl(importedControl, building).state,
  };
}

/** Create Canonical 30×50 2BHK Plan via Authoritative Domain APIs */
export function createCanonical30x50_2BHK(
  projectName = 'Canonical 30×50 2BHK',
  projectId = 'proj-canonical-30x50-2bhk',
): Building {
  // 30ft x 50ft = 9144mm x 15240mm
  const defaultComplianceReport = {
    score: 94,
    passed: true,
    redConflictCount: 0,
    hardRejected: false,
    violations: [],
    categoryBreakdown: {
      redConflicts: 0,
      bedroomProportions: 0,
      circulationHierarchy: 2,
      balconyPartitioning: 0,
      envelopeUtilization: 2,
      groundAndStairCompleteness: 2,
    },
  };

  const building = createBuilding({
    projectId,
    name: projectName,
    site: {
      plotWidth: 9144,
      plotDepth: 15240,
      roadFacing: Direction.North,
      setbacks: { front: 1500, rear: 1000, left: 1000, right: 1000 },
    },
    metadata: {
      projectId,
      complianceReport: defaultComplianceReport,
    } as any,
    floors: [
      {
        buildingId: '',
        level: 0,
        name: 'Ground Floor',
        boundary: {
          points: [
            { x: 1000, y: 1500 },
            { x: 8144, y: 1500 },
            { x: 8144, y: 14240 },
            { x: 1000, y: 14240 },
          ],
        },
      },
    ],
  });

  const floor0 = building.floors[0]!;
  const floorId = floor0.id;
  // This detached house has a street entrance and no shared apartment lobby.

  // Add Rooms
  let b = addRoom(building, floorId, {
    floorId,
    type: RoomType.Living,
    name: 'Living Room',
    x: 1000,
    y: 1500,
    width: 4000,
    height: 4800,
  });

  b = addRoom(b, floorId, {
    floorId,
    type: RoomType.Dining,
    name: 'Dining / Hall',
    x: 5000,
    y: 1500,
    width: 3144,
    height: 4800,
  });

  b = addRoom(b, floorId, {
    floorId,
    type: RoomType.Kitchen,
    name: 'Kitchen',
    x: 5000,
    y: 6300,
    width: 3144,
    height: 3200,
  });

  b = addRoom(b, floorId, {
    floorId,
    type: RoomType.Bedroom,
    name: 'Master Bedroom',
    x: 1000,
    y: 6300,
    width: 4000,
    height: 4000,
  });

  b = addRoom(b, floorId, {
    floorId,
    type: RoomType.Bedroom,
    name: 'Bedroom 2',
    x: 1000,
    y: 10300,
    width: 4000,
    height: 3940,
  });

  b = addRoom(b, floorId, {
    floorId,
    type: RoomType.Bathroom,
    name: 'Common Bath',
    x: 5000,
    y: 9500,
    width: 3144,
    height: 2200,
  });

  const rooms = b.floors[0]!.rooms;
  // The stair occupies the rear corner outside the six-room program. Split the
  // room edges at their junctions, and complete the two rear perimeter runs.
  const onPerimeter = (a: { x: number; y: number }, z: { x: number; y: number }) =>
    (a.x === z.x && (a.x === 1000 || a.x === 8144)) ||
    (a.y === z.y && (a.y === 1500 || a.y === 14240));
  const walls = generateApartmentWalls(rooms, floorId, floor0.boundary).map(wall =>
    wall.type === WallType.External && !onPerimeter(wall.startPoint, wall.endPoint)
      ? { ...wall, type: WallType.Internal, thickness: 115, wallUse: 'INTERNAL_PARTITION' as const }
      : wall,
  );
  for (const startPoint of [{ x: 5000, y: 14240 }, { x: 8144, y: 11700 }]) {
    walls.push({
      ...createWall({ floorId, startPoint, endPoint: { x: 8144, y: 14240 }, type: WallType.External, thickness: 230 }),
      wallUse: 'EXTERNAL',
    });
  }
  b = { ...b, floors: [{ ...b.floors[0]!, walls, floorUse: 'RESIDENTIAL' }] };
  function hostAt(position: { x: number; y: number }, width: number, ...roomIds: string[]) {
    const host = walls.find(wall =>
      roomIds.every(id => wall.roomIds.includes(id)) && openingFitsApartmentWall(wall, position, width),
    );
    if (!host) throw new Error(`Missing fixture opening host at ${position.x}, ${position.y}`);
    return host.id;
  }

  // Add Doors & Windows
  b = addDoor(b, floorId, {
    floorId,
    wallId: hostAt({ x: 3000, y: 1500 }, 1050, rooms[0]!.id),
    position: { x: 3000, y: 1500 },
    width: 1050,
    height: 2100,
    type: DoorType.Single,
    category: 'main_entry_single',
    placement: 'exterior',
    style: 'Solid Teak Main Door with Brass Hardware',
    leafCount: 1,
    connectsRooms: ['__outside__', b.floors[0]!.rooms[0]!.id],
  });

  const addInternalDoor = (
    position: { x: number; y: number },
    roomA: number,
    roomB: number,
    opts: { category?: any; width?: number; style?: string; type?: DoorType } = {},
  ) => {
    b = addDoor(b, floorId, {
      floorId,
      wallId: hostAt(position, opts.width ?? 900, rooms[roomA]!.id, rooms[roomB]!.id),
      position,
      width: opts.width ?? 900,
      height: 2100,
      type: opts.type ?? DoorType.Single,
      category: opts.category ?? 'bedroom_hinged',
      placement: 'interior',
      style: opts.style ?? 'Flush Panel Door',
      leafCount: 1,
      connectsRooms: [rooms[roomA]!.id, rooms[roomB]!.id],
    });
  };
  addInternalDoor({ x: 5000, y: 2500 }, 0, 1, { category: 'cased_archway', width: 1200, type: DoorType.OpenPassage, style: 'Molded Archway Opening' });
  addInternalDoor({ x: 2000, y: 6300 }, 0, 3, { category: 'bedroom_hinged', width: 900, type: DoorType.Single, style: 'Flush Panel Bedroom Door' });
  addInternalDoor({ x: 6000, y: 6300 }, 1, 2, { category: 'pocket_sliding', width: 900, type: DoorType.Sliding, style: 'Glass Pocket Door' });
  addInternalDoor({ x: 2000, y: 10300 }, 3, 4, { category: 'bedroom_hinged', width: 900, type: DoorType.Single, style: 'Flush Panel Bedroom Door' });
  addInternalDoor({ x: 6000, y: 9500 }, 2, 5, { category: 'bathroom_flush', width: 750, type: DoorType.Single, style: 'Waterproof Flush Door' });

  b = addWindow(b, floorId, {
    floorId,
    wallId: hostAt({ x: 1000, y: 3500 }, 1800, rooms[0]!.id),
    position: { x: 1000, y: 3500 },
    width: 1800,
    height: 1200,
    sillHeight: 900,
    type: WindowType.Sliding,
    category: 'sliding_wide',
    placement: 'exterior',
    leafCount: 2,
    roomId: b.floors[0]!.rooms[0]!.id,
  });

  const addExteriorWindow = (position: { x: number; y: number }, roomIndex: number, opts: { category?: any; width?: number; height?: number; sillHeight?: number; type?: WindowType } = {}) => {
    b = addWindow(b, floorId, {
      floorId,
      wallId: hostAt(position, opts.width ?? 1200, rooms[roomIndex]!.id),
      position,
      width: opts.width ?? 1200,
      height: opts.height ?? 1200,
      sillHeight: opts.sillHeight ?? 900,
      type: opts.type ?? WindowType.Casement,
      category: opts.category ?? 'casement_double',
      placement: 'exterior',
      leafCount: 2,
      roomId: rooms[roomIndex]!.id,
    });
  };
  addExteriorWindow({ x: 8144, y: 2500 }, 1, { category: 'casement_double', width: 1200, height: 1200, sillHeight: 900 });
  addExteriorWindow({ x: 8144, y: 7000 }, 2, { category: 'kitchen_casement', width: 1050, height: 1050, sillHeight: 1050 });
  addExteriorWindow({ x: 1000, y: 7000 }, 3, { category: 'casement_double', width: 1200, height: 1200, sillHeight: 900 });
  addExteriorWindow({ x: 1000, y: 11000 }, 4, { category: 'casement_double', width: 1200, height: 1200, sillHeight: 900 });
  addExteriorWindow({ x: 8144, y: 10000 }, 5, { category: 'bath_ventilator', width: 600, height: 600, sillHeight: 1650, type: WindowType.Ventilator });

  const colCoords = [
    { x: 1000, y: 1500 }, { x: 5000, y: 1500 }, { x: 8144, y: 1500 },
    { x: 1000, y: 6300 }, { x: 5000, y: 6300 }, { x: 8144, y: 6300 },
    { x: 1000, y: 10300 }, { x: 5000, y: 10300 }, { x: 8144, y: 10300 },
    { x: 1000, y: 14240 }, { x: 5000, y: 14240 }, { x: 8144, y: 14240 },
  ];
  const columns = colCoords.map((pos, idx) => ({
    id: `col_f0_c${idx + 1}`,
    floorId,
    position: pos,
    width: 300,
    depth: 300,
    shape: ColumnShape.Rectangular,
    isStructural: true,
    gridReference: `C${idx + 1}`,
  }));

  const stairs: Stair[] = [
    {
      id: 'stair_f0_main',
      floorId,
      type: StairType.UShaped,
      x: 5200,
      y: 11800,
      width: 2200,
      length: 2400,
      direction: Direction.North,
      riserCount: 16,
      riserHeight: 187,
      treadDepth: 250,
      landingWidth: 1000,
      connectsFloors: [0, 1],
      verticalCoreId: 'core_stair_main',
      totalRiseMm: 3000,
      handrail: true,
      boundary: {
        points: [
          { x: 5200, y: 11800 },
          { x: 7400, y: 11800 },
          { x: 7400, y: 14200 },
          { x: 5200, y: 14200 },
        ],
      },
    },
  ];

  const furniture: CanonicalFurnitureItem[] = [
    // Living Room (room 0: x: 1000, y: 1500, w: 4000, h: 4800)
    {
      id: 'furn_living_sofa_1',
      floorId,
      roomId: rooms[0]!.id,
      category: 'furniture',
      kind: 'sofa_3seater',
      type: 'sofa',
      label: '3-Seater Fabric Sofa',
      mountType: 'floor',
      positionMm: { x: 1400, y: 2200, z: 0 },
      dimensionsMm: { width: 2200, depth: 950, height: 850 },
      xMm: 1400,
      yMm: 2200,
      widthMm: 2200,
      depthMm: 950,
      heightMm: 850,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_living_coffee_table',
      floorId,
      roomId: rooms[0]!.id,
      category: 'furniture',
      kind: 'coffee_table_rect',
      type: 'coffee_table',
      label: 'Oak Coffee Table',
      mountType: 'floor',
      positionMm: { x: 1900, y: 3400, z: 0 },
      dimensionsMm: { width: 1200, depth: 650, height: 450 },
      xMm: 1900,
      yMm: 3400,
      widthMm: 1200,
      depthMm: 650,
      heightMm: 450,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_living_tv_unit',
      floorId,
      roomId: rooms[0]!.id,
      category: 'furniture',
      kind: 'tv_unit',
      type: 'tv_console',
      label: 'Media Console & Wall TV',
      mountType: 'floor',
      positionMm: { x: 1500, y: 5600, z: 0 },
      dimensionsMm: { width: 1800, depth: 450, height: 500 },
      xMm: 1500,
      yMm: 5600,
      widthMm: 1800,
      depthMm: 450,
      heightMm: 500,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    // Dining / Hall (room 1: x: 5000, y: 1500, w: 3144, h: 4800)
    {
      id: 'furn_dining_table_set',
      floorId,
      roomId: rooms[1]!.id,
      category: 'furniture',
      kind: 'dining_table_6s',
      type: 'table',
      label: '6-Seater Dining Set',
      mountType: 'floor',
      positionMm: { x: 5500, y: 2600, z: 0 },
      dimensionsMm: { width: 1600, depth: 900, height: 750 },
      xMm: 5500,
      yMm: 2600,
      widthMm: 1600,
      depthMm: 900,
      heightMm: 750,
      elevationMm: 0,
      rotationDeg: 90,
      layer: 'A-FURN',
    },
    // Kitchen (room 2: x: 5000, y: 6300, w: 3144, h: 3200)
    {
      id: 'furn_kitchen_counter_main',
      floorId,
      roomId: rooms[2]!.id,
      category: 'furniture',
      kind: 'kitchen_counter_linear',
      type: 'counter',
      label: 'Granite Countertop & Hob',
      mountType: 'floor',
      positionMm: { x: 5200, y: 6500, z: 0 },
      dimensionsMm: { width: 2800, depth: 650, height: 860 },
      xMm: 5200,
      yMm: 6500,
      widthMm: 2800,
      depthMm: 650,
      heightMm: 860,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    // Master Bedroom (room 3: x: 1000, y: 6300, w: 4000, h: 4000)
    {
      id: 'furn_master_bed_king',
      floorId,
      roomId: rooms[3]!.id,
      category: 'furniture',
      kind: 'bed_king',
      type: 'bed',
      label: 'King Bed with Upholstered Headboard',
      mountType: 'floor',
      positionMm: { x: 1800, y: 7200, z: 0 },
      dimensionsMm: { width: 2000, depth: 2100, height: 1050 },
      xMm: 1800,
      yMm: 7200,
      widthMm: 2000,
      depthMm: 2100,
      heightMm: 1050,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_master_nightstand_1',
      floorId,
      roomId: rooms[3]!.id,
      category: 'furniture',
      kind: 'nightstand',
      type: 'table',
      label: 'Bedside Nightstand Left',
      mountType: 'floor',
      positionMm: { x: 1200, y: 7200, z: 0 },
      dimensionsMm: { width: 500, depth: 450, height: 550 },
      xMm: 1200,
      yMm: 7200,
      widthMm: 500,
      depthMm: 450,
      heightMm: 550,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_master_nightstand_2',
      floorId,
      roomId: rooms[3]!.id,
      category: 'furniture',
      kind: 'nightstand',
      type: 'table',
      label: 'Bedside Nightstand Right',
      mountType: 'floor',
      positionMm: { x: 3900, y: 7200, z: 0 },
      dimensionsMm: { width: 500, depth: 450, height: 550 },
      xMm: 3900,
      yMm: 7200,
      widthMm: 500,
      depthMm: 450,
      heightMm: 550,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_master_wardrobe',
      floorId,
      roomId: rooms[3]!.id,
      category: 'furniture',
      kind: 'wardrobe_sliding_3d',
      type: 'wardrobe',
      label: '3-Door Sliding Wardrobe',
      mountType: 'floor',
      positionMm: { x: 1200, y: 9600, z: 0 },
      dimensionsMm: { width: 2200, depth: 600, height: 2200 },
      xMm: 1200,
      yMm: 9600,
      widthMm: 2200,
      depthMm: 600,
      heightMm: 2200,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    // Bedroom 2 (room 4: x: 1000, y: 10300, w: 4000, h: 3940)
    {
      id: 'furn_bed2_queen',
      floorId,
      roomId: rooms[4]!.id,
      category: 'furniture',
      kind: 'bed_queen',
      type: 'bed',
      label: 'Queen Bed',
      mountType: 'floor',
      positionMm: { x: 1800, y: 11200, z: 0 },
      dimensionsMm: { width: 1600, depth: 2100, height: 950 },
      xMm: 1800,
      yMm: 11200,
      widthMm: 1600,
      depthMm: 2100,
      heightMm: 950,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_bed2_study_desk',
      floorId,
      roomId: rooms[4]!.id,
      category: 'furniture',
      kind: 'study_desk_with_chair',
      type: 'desk',
      label: 'Study Desk & Ergonomic Chair',
      mountType: 'floor',
      positionMm: { x: 3600, y: 11200, z: 0 },
      dimensionsMm: { width: 1200, depth: 600, height: 750 },
      xMm: 3600,
      yMm: 11200,
      widthMm: 1200,
      depthMm: 600,
      heightMm: 750,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    // Common Bath (room 5: x: 5000, y: 9500, w: 3144, h: 2200)
    {
      id: 'furn_bath_vanity',
      floorId,
      roomId: rooms[5]!.id,
      category: 'sanitary',
      kind: 'vanity_cabinet',
      type: 'counter',
      label: 'Wall-Hung Vanity & Mirror',
      mountType: 'wall',
      positionMm: { x: 5200, y: 9700, z: 850 },
      dimensionsMm: { width: 850, depth: 500, height: 600 },
      xMm: 5200,
      yMm: 9700,
      widthMm: 850,
      depthMm: 500,
      heightMm: 600,
      elevationMm: 850,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_bath_wc',
      floorId,
      roomId: rooms[5]!.id,
      category: 'sanitary',
      kind: 'wc_wall_hung',
      type: 'toilet',
      label: 'Wall-Hung Water Closet',
      mountType: 'floor',
      positionMm: { x: 6400, y: 9700, z: 0 },
      dimensionsMm: { width: 450, depth: 650, height: 420 },
      xMm: 6400,
      yMm: 9700,
      widthMm: 450,
      depthMm: 650,
      heightMm: 420,
      elevationMm: 0,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    // Ceiling Fans in Living, Master
    {
      id: 'furn_ceiling_fan_living',
      floorId,
      roomId: rooms[0]!.id,
      category: 'lighting',
      kind: 'ceiling_fan_modern',
      type: 'floor_lamp',
      label: 'BLDC 3-Blade Ceiling Fan',
      mountType: 'ceiling',
      positionMm: { x: 3000, y: 3900, z: 2750 },
      dimensionsMm: { width: 1200, depth: 1200, height: 350 },
      xMm: 3000,
      yMm: 3900,
      widthMm: 1200,
      depthMm: 1200,
      heightMm: 350,
      elevationMm: 2750,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
    {
      id: 'furn_ceiling_fan_master',
      floorId,
      roomId: rooms[3]!.id,
      category: 'lighting',
      kind: 'ceiling_fan_modern',
      type: 'floor_lamp',
      label: 'BLDC 3-Blade Ceiling Fan',
      mountType: 'ceiling',
      positionMm: { x: 3000, y: 8300, z: 2750 },
      dimensionsMm: { width: 1200, depth: 1200, height: 350 },
      xMm: 3000,
      yMm: 8300,
      widthMm: 1200,
      depthMm: 1200,
      heightMm: 350,
      elevationMm: 2750,
      rotationDeg: 0,
      layer: 'A-FURN',
    },
  ];

  const floor = b.floors[0]!;
  const hosts = new Set([...floor.doors, ...floor.windows].map(opening => opening.wallId));
  b = { ...b, floors: [{ ...floor, columns, stairs, furniture, walls: walls.map(wall => ({ ...wall, hasOpening: hosts.has(wall.id) })) }] };

  (b as any).metadata = {
    ...b.metadata,
    complianceReport: defaultComplianceReport,
  };

  return b;
}

/** Create Empty Plot Building */
export function createEmptyPlot(widthMm: number, depthMm: number, name: string): Building {
  return createBuilding({
    projectId: `proj_${Date.now()}`,
    name: name || 'Custom Plot Plan',
    site: {
      plotWidth: widthMm,
      plotDepth: depthMm,
      plannedFloorCount: 1,
      roadFacing: Direction.North,
      setbacks: { front: 1500, rear: 1000, left: 1000, right: 1000 },
    },
    floors: [{ buildingId: '', level: 0, name: 'Ground Floor' }],
  });
}
