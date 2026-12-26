import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  canonicalBuildingHash,
  canonicalGeometryHash,
  type Building,
} from '@ai-floor-planner/core';
import { withAreaAssessment } from '@ai-floor-planner/planning-engine';
import type { PascalScene } from '@ai-floor-planner/interop';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  countBuildingDwellingUnits,
  extractGenerationProvenance,
  extractTruthfulProjectStatus,
  normalizePlotDimensionM,
  summarizeCommonServiceFloors,
  type ComplianceStatus,
  type GenerationProvenanceSummary,
} from '../services/project-status.js';

// Historical wizard builds assigned projectId to floor.buildingId. Repair
// only that known, unambiguous alias during an explicit save. Never rewrite
// history or replace a different building's owner.
function measureRevision(snapshot: Building): Building {
  const legacyOwner = snapshot.id === `building:${snapshot.projectId}` &&
    snapshot.floors.some(floor => floor.buildingId === snapshot.projectId) &&
    snapshot.floors.every(floor => floor.buildingId === snapshot.projectId || floor.buildingId === snapshot.id);
  const owned = legacyOwner
    ? { ...snapshot, floors: snapshot.floors.map(floor => ({ ...floor, buildingId: snapshot.id })) }
    : snapshot;
  // Re-measure the stamped model, including non-exact outcomes. Copying a
  // revision number onto a previous calculation would mask changed geometry.
  return withAreaAssessment(owned);
}

export interface ProjectSnapshotRecord {
  projectId: string;
  building: Building;
  versionNumber: number;
  baseVersionNumber: number;
  canonicalHash: string;
  geometryHash: string;
  dslSource?: string;
  lockedRoomIds?: string[];
  source?: string;
  createdAt?: string;
  idempotencyKey?: string;
  isLegacy?: boolean;
}

export interface ProjectRevisionSummary {
  projectId: string;
  revision: number;
  baseRevision: number;
  canonicalHash: string;
  geometryHash: string;
  source: string;
  createdAt: string;
  isLegacy?: boolean;
  idempotencyKey?: string;
  sceneBaseRevision?: number | null;
}

export interface PascalSceneRecord {
  scene: PascalScene;
  baseRevision: number;
  canonicalHash?: string;
  sceneSettings?: Record<string, unknown>;
  warnings?: string[];
  savedAt: string;
  lastModifiedBy?: string;
}

export interface CommitRevisionInput {
  building: Building;
  expectedBaseRevision?: number;
  source?: string;
  dslSource?: string;
  lockedRoomIds?: string[];
  idempotencyKey?: string;
  scene?: PascalScene;
  sceneWarnings?: string[];
  sceneSettings?: Record<string, unknown>;
  lastModifiedBy?: string;
  projectStatus?: string;
}

export interface CommitRevisionResult {
  versionNumber: number;
  baseVersionNumber: number;
  canonicalHash: string;
  geometryHash: string;
  building: Building;
  sceneSavedAt?: string;
  idempotentReplay: boolean;
}

export interface SceneSettingsSaveInput {
  scene: PascalScene;
  expectedBaseRevision: number;
  sceneSettings?: Record<string, unknown>;
  warnings?: string[];
  lastModifiedBy?: string;
}

export interface SceneSettingsSaveResult {
  savedAt: string;
  baseRevision: number;
  canonicalHash: string;
}

export interface StoredProjectSummary {
  id: string;
  name: string;
  updatedAt: string;
  plotWidth: number;
  plotDepth: number;
  plotWidthM?: number;
  plotDepthM?: number;
  floorCount: number;
  commonServiceFloorCount?: number;
  roomCount: number;
  flatCount: number;
  complianceScore: number | null;
  complianceStatus: ComplianceStatus;
  architecturalQualityScore?: number | null;
  architecturalQualityGrade?: string;
  regulatoryStatus?: import('../services/project-status.js').DomainAssessments['regulatoryCompliance']['status'];
  deliveryEligibility?: import('../services/project-status.js').DomainAssessments['deliveryEligibility']['status'];
  assessments?: import('../services/project-status.js').DomainAssessments;
  category: string;
  status: string;
  engineeringStatus: import('@ai-floor-planner/geometry-engine').EngineeringGateOverallStatus;
  engineeringGate?: import('@ai-floor-planner/geometry-engine').EngineeringGateAssessment;
  generationProvenance?: GenerationProvenanceSummary;
  summarySchemaVersion?: number;
  revision: number;
  canonicalHash: string;
}

export interface RepositoryFaultHook {
  afterSceneStage?: (ctx: { projectId: string; baseRevision: number; nextRevision: number }) => void | Promise<void>;
  beforeCanonicalCommit?: (ctx: { projectId: string; baseRevision: number; nextRevision: number }) => void | Promise<void>;
}

export type RevisionConflictCode =
  | 'REVISION_CONFLICT'
  | 'MISSING_BASE_REVISION'
  | 'IDEMPOTENCY_CONFLICT';

export const ALLOWED_REVISION_SOURCES = new Set<string>([
  'manual',
  'manual_save',
  '2d_edit',
  '3d_edit',
  '3d_autosave',
  'undo',
  'parametric',
  'parametric_edit',
  'parametric_undo',
  'auto_solve_structure',
  'structural',
  'floor_optimizer',
  'interior_optimize',
  'ai_generation',
  'generation',
  'ai_edit',
  'cad_flush',
  'conflict_reapply',
  'refresh',
  'repair',
  'import',
  'seed',
  'peer_edit',
  'legacy_migration',
]);

export function normalizeRevisionSource(source?: string): string {
  const cleaned = typeof source === 'string' ? source.trim().toLowerCase() : '';
  if (!cleaned) return 'manual';
  if (ALLOWED_REVISION_SOURCES.has(cleaned)) return cleaned;
  if (cleaned === '2d') return '2d_edit';
  if (cleaned === '3d') return '3d_edit';
  if (cleaned === 'autosave') return '3d_autosave';
  return 'manual';
}

export class RevisionConflictError extends Error {
  readonly code: RevisionConflictCode;
  readonly expectedBaseRevision: number;
  readonly currentRevision: number;
  readonly currentHash?: string;
  readonly currentBuilding?: Building;
  readonly currentScene?: PascalSceneRecord | null;

  constructor(details: {
    code?: RevisionConflictCode;
    message?: string;
    projectId: string;
    expectedBaseRevision: number;
    currentRevision: number;
    currentHash?: string;
    currentBuilding?: Building;
    currentScene?: PascalSceneRecord | null;
  }) {
    const code = details.code ?? 'REVISION_CONFLICT';
    super(
      details.message ??
        (code === 'MISSING_BASE_REVISION'
          ? `Base revision is required to update project ${details.projectId} (current head is ${details.currentRevision}).`
          : code === 'IDEMPOTENCY_CONFLICT'
            ? `Idempotency key collision for project ${details.projectId}: key was already committed with different geometry.`
            : `Revision conflict for project ${details.projectId}: expected base ${details.expectedBaseRevision}, current head is ${details.currentRevision}`),
    );
    this.name = 'RevisionConflictError';
    this.code = code;
    this.expectedBaseRevision = details.expectedBaseRevision;
    this.currentRevision = details.currentRevision;
    this.currentHash = details.currentHash;
    this.currentBuilding = details.currentBuilding;
    this.currentScene = details.currentScene;
  }
}

export interface ArtifactRecord {
  id?: string;
  projectId: string;
  versionId?: string;
  kind: string;
  format: string;
  storageProvider: 'local' | 'r2' | 's3';
  storageKey: string;
  sha256: string;
  byteSize: number;
  manifest?: Record<string, unknown>;
  createdAt?: string;
}

export interface JobRecord {
  id: string;
  projectId: string;
  queueName: 'ai-and-light-exports' | 'windows-native-cad';
  jobType: string;
  status: 'queued' | 'active' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  payload: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  error?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectRepository {
  readonly providerName: 'local' | 'supabase';

  getProjectSnapshot(
    projectId: string,
    versionNumber?: number,
    requireExisting?: boolean
  ): Promise<ProjectSnapshotRecord | null>;

  listProjectRevisions(projectId: string): Promise<ProjectRevisionSummary[]>;

  commitProjectRevision(
    projectId: string,
    input: CommitRevisionInput
  ): Promise<CommitRevisionResult>;

  saveSceneSettingsOnly(
    projectId: string,
    input: SceneSettingsSaveInput
  ): Promise<SceneSettingsSaveResult>;

  listProjects(): Promise<StoredProjectSummary[]>;

  deleteProject(projectId: string): Promise<boolean>;

  saveProjectSnapshot(
    projectId: string,
    snapshot: {
      building: Building;
      versionNumber?: number;
      expectedBaseRevision?: number;
      dslSource?: string;
      lockedRoomIds?: string[];
      source?: string;
      idempotencyKey?: string;
    }
  ): Promise<{ versionNumber: number }>;

  getPascalScene(projectId: string, baseRevision?: number): Promise<PascalSceneRecord | null>;

  savePascalScene(
    projectId: string,
    scene: PascalScene,
    warnings?: string[],
    lastModifiedBy?: string,
    meta?: { baseRevision?: number; canonicalHash?: string; sceneSettings?: Record<string, unknown> }
  ): Promise<{ savedAt: string }>;

  deletePascalScene(projectId: string): Promise<boolean>;

  recordArtifact(artifact: ArtifactRecord): Promise<{ id: string }>;

  getArtifactsForProject(projectId: string): Promise<ArtifactRecord[]>;

  saveJob(job: JobRecord): Promise<void>;

  getJob(jobId: string): Promise<JobRecord | null>;

  updateJob(jobId: string, updates: Partial<JobRecord>): Promise<void>;
}

export class RepositoryConfigurationError extends Error {
  constructor(message: string) {
    super(`[RepositoryConfigurationError] ${message}`);
    this.name = 'RepositoryConfigurationError';
  }
}

interface LocalHeadManifest {
  projectId: string;
  headVersion: number;
  baseVersionNumber: number;
  canonicalHash: string;
  geometryHash: string;
  updatedAt: string;
  status: string;
  summary?: StoredProjectSummary;
}

interface LocalRevisionEnvelope {
  projectId: string;
  versionNumber: number;
  baseVersionNumber: number;
  canonicalHash: string;
  geometryHash: string;
  source: string;
  createdAt: string;
  dslSource?: string;
  lockedRoomIds?: string[];
  idempotencyKey?: string;
  building: Building;
}

function sanitizeProjectId(projectId: string): string {
  return projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
}

const SUMMARY_SCHEMA_VERSION = 3;

function hasFreshGateSummary(
  summary: StoredProjectSummary | undefined,
  expectedCanonicalHash?: string,
): boolean {
  if (!summary || !summary.engineeringGate) return false;
  if (summary.summarySchemaVersion !== SUMMARY_SCHEMA_VERSION) return false;
  if (summary.engineeringGate.constructionReady !== false) return false;
  if (summary.engineeringStatus !== summary.engineeringGate.overallStatus) return false;
  if (typeof summary.engineeringGate.revisionHash !== 'string' || !summary.engineeringGate.revisionHash) return false;
  if (expectedCanonicalHash && summary.canonicalHash !== expectedCanonicalHash) return false;
  return true;
}

export function summarizeBuildingForList(
  projectId: string,
  building: Building,
  revision: number,
  canonicalHash: string,
  persistedStatus?: string,
): StoredProjectSummary {
  const truth = extractTruthfulProjectStatus(building, persistedStatus);
  return {
    id: projectId,
    name: building.name || `Project ${projectId}`,
    updatedAt: building.updatedAt || building.createdAt || new Date().toISOString(),
    plotWidth: building.site?.plotWidth || 0,
    plotDepth: building.site?.plotDepth || 0,
    plotWidthM: normalizePlotDimensionM(building.site?.plotWidth || 0),
    plotDepthM: normalizePlotDimensionM(building.site?.plotDepth || 0),
    floorCount: building.floors?.length ?? 0,
    commonServiceFloorCount: summarizeCommonServiceFloors(building),
    roomCount: (building.floors ?? []).reduce((acc, f) => acc + (f.rooms?.length || 0), 0),
    flatCount: countBuildingDwellingUnits(building),
    complianceScore: truth.complianceScore,
    complianceStatus: truth.complianceStatus,
    architecturalQualityScore: truth.assessments.architecturalQuality.score,
    architecturalQualityGrade: truth.assessments.architecturalQuality.grade,
    regulatoryStatus: truth.assessments.regulatoryCompliance.status,
    deliveryEligibility: truth.assessments.deliveryEligibility.status,
    assessments: truth.assessments,
    category: ((building.metadata as any)?.category as string) || 'residential',
    status: truth.status,
    engineeringStatus: truth.engineeringStatus,
    engineeringGate: truth.engineeringGate,
    generationProvenance: extractGenerationProvenance(building),
    summarySchemaVersion: SUMMARY_SCHEMA_VERSION,
    revision,
    canonicalHash,
  };
}

/**
 * Local file-system and in-memory implementation of ProjectRepository.
 * Stores immutable revisions per project with atomic staging and optimistic locking.
 */
export class LocalProjectRepository implements ProjectRepository {
  readonly providerName = 'local' as const;

  readonly snapshotsDir: string;
  readonly scenesDir: string;
  private readonly artifactsMap = new Map<string, ArtifactRecord[]>();
  private readonly jobsMap = new Map<string, JobRecord>();
  private readonly inMemoryBuildings = new Map<string, Building>();
  private readonly projectLocks = new Map<string, Promise<void>>();
  private readonly summaryCache = new Map<string, { signature: string; summary: StoredProjectSummary }>();
  private summaryIndexLoaded = false;
  private faultHook?: RepositoryFaultHook;

  constructor(outputBaseDir = 'output', options?: { faultHook?: RepositoryFaultHook }) {
    this.snapshotsDir = path.resolve(outputBaseDir, 'canonical-buildings');
    this.scenesDir = path.resolve(outputBaseDir, 'pascal-scenes');
    this.faultHook = options?.faultHook;

    if (!fs.existsSync(this.snapshotsDir)) {
      fs.mkdirSync(this.snapshotsDir, { recursive: true });
    }
    if (!fs.existsSync(this.scenesDir)) {
      fs.mkdirSync(this.scenesDir, { recursive: true });
    }
  }

  setFaultHook(hook?: RepositoryFaultHook): void {
    this.faultHook = hook;
  }

  private async withProjectLock<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const key = sanitizeProjectId(projectId);
    const previous = this.projectLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.catch(() => undefined).then(() => gate);
    this.projectLocks.set(key, tail);

    await previous.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.projectLocks.get(key) === tail) {
        this.projectLocks.delete(key);
      }
    }
  }

  private summaryIndexPath(): string {
    return path.join(this.snapshotsDir, '_summary-index.json');
  }

  private loadSummaryIndexOnce(): void {
    if (this.summaryIndexLoaded) return;
    this.summaryIndexLoaded = true;
    const idxPath = this.summaryIndexPath();
    if (!fs.existsSync(idxPath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8')) as {
        entries?: Record<string, { signature?: string; summary?: StoredProjectSummary }>;
      };
      if (parsed?.entries && typeof parsed.entries === 'object') {
        for (const [k, v] of Object.entries(parsed.entries)) {
          if (v && typeof v.signature === 'string' && v.summary && typeof v.summary.id === 'string') {
            this.summaryCache.set(k, { signature: v.signature, summary: v.summary });
          }
        }
      }
    } catch {
      // ignore corrupt index; will be rebuilt automatically
    }
  }

  private persistSummaryIndexSafe(): void {
    try {
      if (!fs.existsSync(this.snapshotsDir)) {
        fs.mkdirSync(this.snapshotsDir, { recursive: true });
      }
      const idxPath = this.summaryIndexPath();
      const tmpPath = `${idxPath}.tmp.${randomUUID()}`;
      const entries: Record<string, { signature: string; summary: StoredProjectSummary }> = {};
      for (const [k, v] of this.summaryCache.entries()) {
        entries[k] = v;
      }
      fs.writeFileSync(tmpPath, JSON.stringify({ version: 1, entries }), 'utf8');
      fs.renameSync(tmpPath, idxPath);
    } catch {
      // best effort summary index persistence
    }
  }

  private projectDir(projectId: string): string {
    return path.join(this.snapshotsDir, sanitizeProjectId(projectId));
  }

  private headPath(projectId: string): string {
    return path.join(this.projectDir(projectId), 'head.json');
  }

  private revisionPath(projectId: string, versionNumber: number): string {
    return path.join(this.projectDir(projectId), 'revisions', `v${versionNumber}.json`);
  }

  private versionScenePath(projectId: string, baseRevision: number): string {
    return path.join(this.projectDir(projectId), 'scenes', `v${baseRevision}.json`);
  }

  private latestScenePath(projectId: string): string {
    return path.join(this.scenesDir, `${sanitizeProjectId(projectId)}.json`);
  }

  private legacySnapshotPath(projectId: string): string {
    return path.join(this.snapshotsDir, `${sanitizeProjectId(projectId)}.json`);
  }

  registerInMemoryBuilding(projectId: string, building: Building): void {
    this.inMemoryBuildings.set(projectId, building);
  }

  private readHeadSync(projectId: string): LocalHeadManifest | null {
    const hp = this.headPath(projectId);
    if (!fs.existsSync(hp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(hp, 'utf8')) as LocalHeadManifest;
      if (parsed && typeof parsed.headVersion === 'number' && parsed.headVersion >= 1) {
        return parsed;
      }
    } catch {
      // corrupt head manifest treated as unreadable
    }
    return null;
  }

  private readRevisionSync(projectId: string, versionNumber: number): ProjectSnapshotRecord | null {
    const rp = this.revisionPath(projectId, versionNumber);
    if (!fs.existsSync(rp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(rp, 'utf8')) as LocalRevisionEnvelope;
      if (parsed && parsed.building && Array.isArray(parsed.building.floors)) {
        return {
          projectId: parsed.projectId ?? projectId,
          building: parsed.building,
          versionNumber: parsed.versionNumber,
          baseVersionNumber: parsed.baseVersionNumber ?? Math.max(0, parsed.versionNumber - 1),
          canonicalHash: parsed.canonicalHash || canonicalBuildingHash(parsed.building),
          geometryHash: parsed.geometryHash || canonicalGeometryHash(parsed.building),
          dslSource: parsed.dslSource,
          lockedRoomIds: parsed.lockedRoomIds,
          source: parsed.source,
          createdAt: parsed.createdAt,
          idempotencyKey: parsed.idempotencyKey,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  private readLegacyFileSync(projectId: string): ProjectSnapshotRecord | null {
    const fp = this.legacySnapshotPath(projectId);
    if (!fs.existsSync(fp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as any;
      const b: Building | undefined = parsed?.building && Array.isArray(parsed.building.floors)
        ? parsed.building
        : Array.isArray(parsed?.floors)
          ? parsed
          : undefined;
      if (!b) return null;
      const versionNumber = Number(b.version) > 0 ? Number(b.version) : 1;
      return {
        projectId: b.projectId ?? projectId,
        building: { ...b, projectId: b.projectId ?? projectId, version: versionNumber },
        versionNumber,
        baseVersionNumber: 0,
        canonicalHash: canonicalBuildingHash(b),
        geometryHash: canonicalGeometryHash(b),
        dslSource: parsed?._archlangDsl,
        lockedRoomIds: parsed?._lockedRoomIds,
        source: parsed?._source ?? 'legacy',
        createdAt: b.updatedAt ?? b.createdAt,
        isLegacy: true,
      };
    } catch {
      return null;
    }
  }

  private readPascalSceneSync(projectId: string, baseRevision?: number): PascalSceneRecord | null {
    const filePath = baseRevision !== undefined
      ? this.versionScenePath(projectId, baseRevision)
      : this.latestScenePath(projectId);

    if (!fs.existsSync(filePath)) {
      return null;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && parsed.scene && parsed.scene.nodes) {
        return {
          scene: parsed.scene,
          baseRevision: typeof parsed.baseRevision === 'number' ? parsed.baseRevision : 1,
          canonicalHash: typeof parsed.canonicalHash === 'string' ? parsed.canonicalHash : undefined,
          sceneSettings: parsed.sceneSettings && typeof parsed.sceneSettings === 'object'
            ? parsed.sceneSettings
            : undefined,
          warnings: parsed.warnings ?? [],
          savedAt: parsed.savedAt ?? new Date().toISOString(),
          lastModifiedBy: parsed.lastModifiedBy,
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  private readAllRevisionEnvelopesSync(projectId: string): ProjectSnapshotRecord[] {
    const revDir = path.join(this.projectDir(projectId), 'revisions');
    if (!fs.existsSync(revDir)) return [];
    const entries = fs.readdirSync(revDir);
    const out: ProjectSnapshotRecord[] = [];
    for (const file of entries) {
      const match = file.match(/^v(\d+)\.json$/);
      if (!match) continue;
      const ver = Number(match[1]);
      const rec = this.readRevisionSync(projectId, ver);
      if (rec) out.push(rec);
    }
    return out.sort((a, b) => a.versionNumber - b.versionNumber);
  }

  async getProjectSnapshot(
    projectId: string,
    versionNumber?: number,
    _requireExisting = false
  ): Promise<ProjectSnapshotRecord | null> {
    if (versionNumber !== undefined) {
      const exact = this.readRevisionSync(projectId, versionNumber);
      if (exact) return exact;

      const head = this.readHeadSync(projectId);
      if (!head) {
        const legacy = this.readLegacyFileSync(projectId);
        if (legacy && legacy.versionNumber === versionNumber) {
          return legacy;
        }
      }
      return null;
    }

    const head = this.readHeadSync(projectId);
    if (head) {
      const latest = this.readRevisionSync(projectId, head.headVersion);
      if (latest) return latest;
      return null;
    }

    const legacy = this.readLegacyFileSync(projectId);
    if (legacy) return legacy;

    const memory = this.inMemoryBuildings.get(projectId);
    if (memory) {
      return {
        projectId: memory.projectId ?? projectId,
        building: memory,
        versionNumber: memory.version ?? 1,
        baseVersionNumber: Math.max(0, (memory.version ?? 1) - 1),
        canonicalHash: canonicalBuildingHash(memory),
        geometryHash: canonicalGeometryHash(memory),
      };
    }

    return null;
  }

  async listProjectRevisions(projectId: string): Promise<ProjectRevisionSummary[]> {
    const all = this.readAllRevisionEnvelopesSync(projectId);
    if (all.length > 0) {
      return all.map((r) => {
        const scene = this.readPascalSceneSync(projectId, r.versionNumber);
        return {
          projectId,
          revision: r.versionNumber,
          baseRevision: r.baseVersionNumber,
          canonicalHash: r.canonicalHash,
          geometryHash: r.geometryHash,
          source: r.source ?? 'manual',
          createdAt: r.createdAt ?? new Date().toISOString(),
          idempotencyKey: r.idempotencyKey,
          sceneBaseRevision: scene?.baseRevision ?? null,
        };
      });
    }

    const legacy = this.readLegacyFileSync(projectId);
    if (legacy) {
      return [
        {
          projectId,
          revision: legacy.versionNumber,
          baseRevision: 0,
          canonicalHash: legacy.canonicalHash,
          geometryHash: legacy.geometryHash,
          source: legacy.source ?? 'legacy',
          createdAt: legacy.createdAt ?? new Date().toISOString(),
          isLegacy: true,
        },
      ];
    }

    return [];
  }

  async commitProjectRevision(
    projectId: string,
    input: CommitRevisionInput
  ): Promise<CommitRevisionResult> {
    return this.withProjectLock(projectId, async () => {
      // 1. Resolve current head cleanly first so conflict details are accurate
      const head = this.readHeadSync(projectId);
      const legacy = !head ? this.readLegacyFileSync(projectId) : null;
      const currentHeadVersion = head ? head.headVersion : legacy ? legacy.versionNumber : 0;
      const currentSnapshot = head
        ? this.readRevisionSync(projectId, head.headVersion)
        : legacy;
      const normalizedSource = normalizeRevisionSource(input.source);
      const incomingGeometryHash = canonicalGeometryHash(input.building);

      // 2. Check idempotency key: identical geometry replays safely, mismatched geometry rejects
      if (input.idempotencyKey) {
        const existingRevisions = this.readAllRevisionEnvelopesSync(projectId);
        const match = existingRevisions.find((r) => r.idempotencyKey === input.idempotencyKey);
        if (match) {
          const matchGeomHash = match.geometryHash || canonicalGeometryHash(match.building);
          if (matchGeomHash !== incomingGeometryHash) {
            throw new RevisionConflictError({
              code: 'IDEMPOTENCY_CONFLICT',
              projectId,
              expectedBaseRevision: input.expectedBaseRevision ?? -1,
              currentRevision: currentHeadVersion,
              currentHash: currentSnapshot?.canonicalHash,
              currentBuilding: currentSnapshot?.building,
              currentScene: this.readPascalSceneSync(projectId),
            });
          }
          const matchingScene = this.readPascalSceneSync(projectId, match.versionNumber);
          return {
            versionNumber: match.versionNumber,
            baseVersionNumber: match.baseVersionNumber,
            canonicalHash: match.canonicalHash,
            geometryHash: match.geometryHash,
            building: match.building,
            sceneSavedAt: matchingScene?.savedAt,
            idempotentReplay: true,
          };
        }
      }

      // 3. Enforce strict base revision rules
      if (currentHeadVersion > 0) {
        if (
          input.expectedBaseRevision === undefined ||
          input.expectedBaseRevision === null
        ) {
          throw new RevisionConflictError({
            code: 'MISSING_BASE_REVISION',
            projectId,
            expectedBaseRevision: -1,
            currentRevision: currentHeadVersion,
            currentHash: currentSnapshot?.canonicalHash,
            currentBuilding: currentSnapshot?.building,
            currentScene: this.readPascalSceneSync(projectId),
          });
        }
        if (input.expectedBaseRevision !== currentHeadVersion) {
          throw new RevisionConflictError({
            code: 'REVISION_CONFLICT',
            projectId,
            expectedBaseRevision: input.expectedBaseRevision,
            currentRevision: currentHeadVersion,
            currentHash: currentSnapshot?.canonicalHash,
            currentBuilding: currentSnapshot?.building,
            currentScene: this.readPascalSceneSync(projectId),
          });
        }
      } else if (
        input.expectedBaseRevision !== undefined &&
        input.expectedBaseRevision !== null &&
        input.expectedBaseRevision !== 0
      ) {
        throw new RevisionConflictError({
          code: 'REVISION_CONFLICT',
          projectId,
          expectedBaseRevision: input.expectedBaseRevision,
          currentRevision: 0,
        });
      }

      const projDir = this.projectDir(projectId);
      const revDir = path.join(projDir, 'revisions');
      const scenesSubDir = path.join(projDir, 'scenes');
      if (!fs.existsSync(revDir)) fs.mkdirSync(revDir, { recursive: true });
      if (!fs.existsSync(scenesSubDir)) fs.mkdirSync(scenesSubDir, { recursive: true });
      if (!fs.existsSync(this.scenesDir)) fs.mkdirSync(this.scenesDir, { recursive: true });

      // Materialize legacy snapshot as immutable v1 before adding v2 on top
      if (legacy && !fs.existsSync(this.revisionPath(projectId, legacy.versionNumber))) {
        const legacyEnv: LocalRevisionEnvelope = {
          projectId,
          versionNumber: legacy.versionNumber,
          baseVersionNumber: 0,
          canonicalHash: legacy.canonicalHash,
          geometryHash: legacy.geometryHash,
          source: legacy.source ?? 'legacy_migration',
          createdAt: legacy.createdAt ?? new Date().toISOString(),
          dslSource: legacy.dslSource,
          lockedRoomIds: legacy.lockedRoomIds,
          building: legacy.building,
        };
        fs.writeFileSync(
          this.revisionPath(projectId, legacy.versionNumber),
          JSON.stringify(legacyEnv, null, 2),
          'utf8',
        );
      }

      const nextVersion = currentHeadVersion + 1;
      const nowIso = new Date().toISOString();
      const clonedBuilding: Building = JSON.parse(JSON.stringify(input.building));
      const existingMeta = ((clonedBuilding.metadata ?? {}) as unknown) as Record<string, unknown>;
      const truthStatus = extractTruthfulProjectStatus(
        clonedBuilding,
        input.projectStatus ?? (existingMeta.projectStatus as string | undefined),
      );

      const stampedBuilding = measureRevision({
        ...clonedBuilding,
        projectId,
        version: nextVersion,
        updatedAt: nowIso,
        metadata: {
          ...clonedBuilding.metadata,
          projectId,
          projectStatus: truthStatus.status,
          ...(input.sceneSettings ? { sceneSettings: input.sceneSettings } : {}),
        } as any,
      });

      const canonicalHash = canonicalBuildingHash(stampedBuilding);
      const geometryHash = canonicalGeometryHash(stampedBuilding);
      const stagedTemps: Array<{ tmp: string; target: string }> = [];

      const stageSuffix = `.tmp.${randomUUID()}`;
      const revTarget = this.revisionPath(projectId, nextVersion);
      const revTmp = `${revTarget}${stageSuffix}`;
      const headTarget = this.headPath(projectId);
      const headTmp = `${headTarget}${stageSuffix}`;

      try {
        if (input.scene) {
          const scenePayload = {
            projectId,
            baseRevision: nextVersion,
            canonicalHash,
            scene: input.scene,
            sceneSettings: input.sceneSettings ?? (existingMeta.sceneSettings as Record<string, unknown>) ?? {},
            warnings: input.sceneWarnings ?? [],
            savedAt: nowIso,
            lastModifiedBy: input.lastModifiedBy ?? input.source ?? 'manual',
          };
          const versionSceneTarget = this.versionScenePath(projectId, nextVersion);
          const versionSceneTmp = `${versionSceneTarget}${stageSuffix}`;
          fs.writeFileSync(versionSceneTmp, JSON.stringify(scenePayload, null, 2), 'utf8');
          stagedTemps.push({ tmp: versionSceneTmp, target: versionSceneTarget });

          const latestSceneTarget = this.latestScenePath(projectId);
          const latestSceneTmp = `${latestSceneTarget}${stageSuffix}`;
          fs.writeFileSync(latestSceneTmp, JSON.stringify(scenePayload, null, 2), 'utf8');
          stagedTemps.push({ tmp: latestSceneTmp, target: latestSceneTarget });

          await this.faultHook?.afterSceneStage?.({
            projectId,
            baseRevision: currentHeadVersion,
            nextRevision: nextVersion,
          });
        }

        await this.faultHook?.beforeCanonicalCommit?.({
          projectId,
          baseRevision: currentHeadVersion,
          nextRevision: nextVersion,
        });

        const revEnvelope: LocalRevisionEnvelope = {
          projectId,
          versionNumber: nextVersion,
          baseVersionNumber: currentHeadVersion,
          canonicalHash,
          geometryHash,
          source: normalizedSource,
          createdAt: nowIso,
          dslSource: input.dslSource,
          lockedRoomIds: input.lockedRoomIds,
          idempotencyKey: input.idempotencyKey,
          building: stampedBuilding,
        };
        fs.writeFileSync(revTmp, JSON.stringify(revEnvelope, null, 2), 'utf8');
        stagedTemps.push({ tmp: revTmp, target: revTarget });

        const committedSummary = summarizeBuildingForList(
          projectId,
          stampedBuilding,
          nextVersion,
          canonicalHash,
          truthStatus.status,
        );
        const headManifest: LocalHeadManifest = {
          projectId,
          headVersion: nextVersion,
          baseVersionNumber: currentHeadVersion,
          canonicalHash,
          geometryHash,
          updatedAt: nowIso,
          status: truthStatus.status,
          summary: committedSummary,
        };
        fs.writeFileSync(headTmp, JSON.stringify(headManifest, null, 2), 'utf8');
        stagedTemps.push({ tmp: headTmp, target: headTarget });

        // Promote staged files atomically
        for (const item of stagedTemps) {
          fs.renameSync(item.tmp, item.target);
        }
        try {
          const stat = fs.statSync(headTarget);
          this.loadSummaryIndexOnce();
          this.summaryCache.set(`dir:${sanitizeProjectId(projectId)}`, {
            signature: `${stat.mtimeMs}:${stat.size}`,
            summary: committedSummary,
          });
        } catch {
          // best effort cache update
        }
      } catch (err) {
        for (const item of stagedTemps) {
          if (fs.existsSync(item.tmp)) {
            try {
              fs.unlinkSync(item.tmp);
            } catch {
              // best effort cleanup
            }
          }
        }
        throw err;
      }

      this.inMemoryBuildings.set(projectId, stampedBuilding);

      return {
        versionNumber: nextVersion,
        baseVersionNumber: currentHeadVersion,
        canonicalHash,
        geometryHash,
        building: stampedBuilding,
        sceneSavedAt: input.scene ? nowIso : undefined,
        idempotentReplay: false,
      };
    });
  }

  async saveSceneSettingsOnly(
    projectId: string,
    input: SceneSettingsSaveInput
  ): Promise<SceneSettingsSaveResult> {
    return this.withProjectLock(projectId, async () => {
      const head = this.readHeadSync(projectId);
      const legacy = !head ? this.readLegacyFileSync(projectId) : null;
      const currentHeadVersion = head ? head.headVersion : legacy ? legacy.versionNumber : 0;
      const currentSnapshot = head
        ? this.readRevisionSync(projectId, head.headVersion)
        : legacy;

      if (currentHeadVersion === 0 || !currentSnapshot) {
        throw new Error(`PROJECT_NOT_FOUND:${projectId}`);
      }

      if (
        typeof input.expectedBaseRevision !== 'number' ||
        !Number.isInteger(input.expectedBaseRevision) ||
        input.expectedBaseRevision < 1
      ) {
        throw new RevisionConflictError({
          code: 'MISSING_BASE_REVISION',
          projectId,
          expectedBaseRevision: -1,
          currentRevision: currentHeadVersion,
          currentHash: currentSnapshot.canonicalHash,
          currentBuilding: currentSnapshot.building,
          currentScene: this.readPascalSceneSync(projectId),
        });
      }

      if (input.expectedBaseRevision !== currentHeadVersion) {
        throw new RevisionConflictError({
          code: 'REVISION_CONFLICT',
          projectId,
          expectedBaseRevision: input.expectedBaseRevision,
          currentRevision: currentHeadVersion,
          currentHash: currentSnapshot.canonicalHash,
          currentBuilding: currentSnapshot.building,
          currentScene: this.readPascalSceneSync(projectId),
        });
      }

      const projDir = this.projectDir(projectId);
      const scenesSubDir = path.join(projDir, 'scenes');
      if (!fs.existsSync(scenesSubDir)) fs.mkdirSync(scenesSubDir, { recursive: true });
      if (!fs.existsSync(this.scenesDir)) fs.mkdirSync(this.scenesDir, { recursive: true });

      const nowIso = new Date().toISOString();
      const canonicalHash = currentSnapshot.canonicalHash;
      const scenePayload = {
        projectId,
        baseRevision: currentHeadVersion,
        canonicalHash,
        scene: input.scene,
        sceneSettings: input.sceneSettings ?? {},
        warnings: input.warnings ?? [],
        savedAt: nowIso,
        lastModifiedBy: input.lastModifiedBy ?? 'scene_settings',
      };

      const suffix = `.tmp.${randomUUID()}`;
      const versionTarget = this.versionScenePath(projectId, currentHeadVersion);
      const versionTmp = `${versionTarget}${suffix}`;
      const latestTarget = this.latestScenePath(projectId);
      const latestTmp = `${latestTarget}${suffix}`;

      try {
        fs.writeFileSync(versionTmp, JSON.stringify(scenePayload, null, 2), 'utf8');
        fs.writeFileSync(latestTmp, JSON.stringify(scenePayload, null, 2), 'utf8');
        fs.renameSync(versionTmp, versionTarget);
        fs.renameSync(latestTmp, latestTarget);
      } catch (err) {
        for (const tmp of [versionTmp, latestTmp]) {
          if (fs.existsSync(tmp)) {
            try { fs.unlinkSync(tmp); } catch { /* ignore */ }
          }
        }
        throw err;
      }

      return {
        savedAt: nowIso,
        baseRevision: currentHeadVersion,
        canonicalHash,
      };
    });
  }

  async listProjects(): Promise<StoredProjectSummary[]> {
    if (!fs.existsSync(this.snapshotsDir)) return [];
    this.loadSummaryIndexOnce();

    const entries = await fs.promises.readdir(this.snapshotsDir, { withFileTypes: true });
    const dirEntries = entries.filter(
      (e) => e.isDirectory() && !e.name.includes('.tmp.'),
    );
    const fileEntries = entries.filter(
      (e) =>
        e.isFile() &&
        e.name.endsWith('.json') &&
        e.name !== '_summary-index.json' &&
        !e.name.includes('.tmp.'),
    );

    const activeCacheKeys = new Set<string>();
    const dirSummaries = new Map<string, StoredProjectSummary>();
    const fileSummaries = new Map<string, StoredProjectSummary>();
    let dirtyCache = false;

    const processDir = async (entryName: string) => {
      const hp = path.join(this.snapshotsDir, entryName, 'head.json');
      try {
        const stat = await fs.promises.stat(hp);
        const signature = `${stat.mtimeMs}:${stat.size}`;
        const cacheKey = `dir:${entryName}`;
        activeCacheKeys.add(cacheKey);
        const cached = this.summaryCache.get(cacheKey);
        if (cached && cached.signature === signature && hasFreshGateSummary(cached.summary)) {
          dirSummaries.set(cached.summary.id, cached.summary);
          return;
        }
        const head = JSON.parse(await fs.promises.readFile(hp, 'utf8')) as LocalHeadManifest;
        if (head?.summary && typeof head.summary.id === 'string' && hasFreshGateSummary(head.summary, head.canonicalHash)) {
          this.summaryCache.set(cacheKey, { signature, summary: head.summary });
          dirSummaries.set(head.summary.id, head.summary);
          dirtyCache = true;
          return;
        }
        const rp = path.join(this.snapshotsDir, entryName, 'revisions', `v${head.headVersion}.json`);
        const rev = JSON.parse(await fs.promises.readFile(rp, 'utf8')) as LocalRevisionEnvelope;
        if (rev?.building && Array.isArray(rev.building.floors)) {
          const pid = rev.projectId || rev.building.projectId || entryName;
          const summary = summarizeBuildingForList(
            pid,
            rev.building,
            rev.versionNumber,
            rev.canonicalHash,
            head.status,
          );
          this.summaryCache.set(cacheKey, { signature, summary });
          dirSummaries.set(pid, summary);
          dirtyCache = true;
        }
      } catch {
        // ignore missing or corrupt directory entry
      }
    };

    const processLegacyFile = async (entryName: string) => {
      const fp = path.join(this.snapshotsDir, entryName);
      try {
        const stat = await fs.promises.stat(fp);
        const signature = `${stat.mtimeMs}:${stat.size}`;
        const cacheKey = `file:${entryName}`;
        activeCacheKeys.add(cacheKey);
        const cached = this.summaryCache.get(cacheKey);
        if (cached && cached.signature === signature && hasFreshGateSummary(cached.summary)) {
          fileSummaries.set(cached.summary.id, cached.summary);
          return;
        }
        const parsed = JSON.parse(await fs.promises.readFile(fp, 'utf8')) as any;
        const b: Building | undefined = parsed?.building && Array.isArray(parsed.building.floors)
          ? parsed.building
          : Array.isArray(parsed?.floors)
            ? parsed
            : undefined;
        if (!b) return;
        const pid = b.projectId || entryName.replace(/\.json$/, '');
        const ver = Number(b.version) > 0 ? Number(b.version) : 1;
        const summary = summarizeBuildingForList(pid, b, ver, '');
        this.summaryCache.set(cacheKey, { signature, summary });
        fileSummaries.set(pid, summary);
        dirtyCache = true;
      } catch {
        // ignore corrupt file
      }
    };

    const batchSize = 16;
    for (let i = 0; i < dirEntries.length; i += batchSize) {
      await Promise.all(dirEntries.slice(i, i + batchSize).map((e) => processDir(e.name)));
    }
    for (let i = 0; i < fileEntries.length; i += batchSize) {
      await Promise.all(fileEntries.slice(i, i + batchSize).map((e) => processLegacyFile(e.name)));
    }

    for (const key of Array.from(this.summaryCache.keys())) {
      if (!activeCacheKeys.has(key)) {
        this.summaryCache.delete(key);
        dirtyCache = true;
      }
    }
    if (dirtyCache) {
      this.persistSummaryIndexSafe();
    }

    const merged = new Map<string, StoredProjectSummary>(dirSummaries);
    for (const [pid, summary] of fileSummaries.entries()) {
      if (!merged.has(pid)) {
        merged.set(pid, summary);
      }
    }
    return Array.from(merged.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async deleteProject(projectId: string): Promise<boolean> {
    return this.withProjectLock(projectId, async () => {
      let deleted = false;
      this.inMemoryBuildings.delete(projectId);
      const safeId = sanitizeProjectId(projectId);
      const deletedDirCache = this.summaryCache.delete(`dir:${safeId}`);
      const deletedFileCache = this.summaryCache.delete(`file:${safeId}.json`);
      let cacheRemoved = deletedDirCache || deletedFileCache;
      for (const [k, v] of Array.from(this.summaryCache.entries())) {
        if (v.summary.id === projectId) {
          this.summaryCache.delete(k);
          cacheRemoved = true;
        }
      }

      const dir = this.projectDir(projectId);
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        deleted = true;
      }

      const legacyFile = this.legacySnapshotPath(projectId);
      if (fs.existsSync(legacyFile)) {
        fs.unlinkSync(legacyFile);
        deleted = true;
      }

      const sceneFile = this.latestScenePath(projectId);
      if (fs.existsSync(sceneFile)) {
        fs.unlinkSync(sceneFile);
        deleted = true;
      }

      if (cacheRemoved || deleted) {
        this.persistSummaryIndexSafe();
      }

      return deleted;
    });
  }

  async saveProjectSnapshot(
    projectId: string,
    snapshot: {
      building: Building;
      versionNumber?: number;
      expectedBaseRevision?: number;
      dslSource?: string;
      lockedRoomIds?: string[];
      source?: string;
      idempotencyKey?: string;
    }
  ): Promise<{ versionNumber: number }> {
    const result = await this.commitProjectRevision(projectId, {
      building: snapshot.building,
      expectedBaseRevision: snapshot.expectedBaseRevision,
      dslSource: snapshot.dslSource,
      lockedRoomIds: snapshot.lockedRoomIds,
      source: snapshot.source ?? 'manual',
      idempotencyKey: snapshot.idempotencyKey,
    });
    return { versionNumber: result.versionNumber };
  }

  async getPascalScene(projectId: string, baseRevision?: number): Promise<PascalSceneRecord | null> {
    return this.readPascalSceneSync(projectId, baseRevision);
  }

  async savePascalScene(
    projectId: string,
    scene: PascalScene,
    warnings?: string[],
    lastModifiedBy?: string,
    meta?: { baseRevision?: number; canonicalHash?: string; sceneSettings?: Record<string, unknown> }
  ): Promise<{ savedAt: string }> {
    return this.withProjectLock(projectId, async () => {
      const head = this.readHeadSync(projectId);
      const legacy = !head ? this.readLegacyFileSync(projectId) : null;
      const baseRevision = meta?.baseRevision ?? head?.headVersion ?? legacy?.versionNumber ?? 1;
      const savedAt = new Date().toISOString();

      const record = {
        projectId,
        baseRevision,
        canonicalHash: meta?.canonicalHash ?? head?.canonicalHash ?? legacy?.canonicalHash ?? '',
        scene,
        sceneSettings: meta?.sceneSettings ?? {},
        warnings: warnings ?? [],
        savedAt,
        lastModifiedBy,
      };

      if (!fs.existsSync(this.scenesDir)) fs.mkdirSync(this.scenesDir, { recursive: true });
      fs.writeFileSync(this.latestScenePath(projectId), JSON.stringify(record, null, 2), 'utf8');

      const scenesSubDir = path.join(this.projectDir(projectId), 'scenes');
      if (fs.existsSync(this.projectDir(projectId))) {
        if (!fs.existsSync(scenesSubDir)) fs.mkdirSync(scenesSubDir, { recursive: true });
        fs.writeFileSync(this.versionScenePath(projectId, baseRevision), JSON.stringify(record, null, 2), 'utf8');
      }

      return { savedAt };
    });
  }

  async deletePascalScene(projectId: string): Promise<boolean> {
    const filePath = this.latestScenePath(projectId);
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  async recordArtifact(artifact: ArtifactRecord): Promise<{ id: string }> {
    const id = artifact.id || randomUUID();
    const entry = {
      ...artifact,
      id,
      createdAt: artifact.createdAt || new Date().toISOString(),
    };

    const existing = this.artifactsMap.get(artifact.projectId) || [];
    existing.push(entry);
    this.artifactsMap.set(artifact.projectId, existing);

    return { id };
  }

  async getArtifactsForProject(projectId: string): Promise<ArtifactRecord[]> {
    return this.artifactsMap.get(projectId) || [];
  }

  async saveJob(job: JobRecord): Promise<void> {
    this.jobsMap.set(job.id, { ...job });
  }

  async getJob(jobId: string): Promise<JobRecord | null> {
    const job = this.jobsMap.get(jobId);
    return job ? { ...job } : null;
  }

  async updateJob(jobId: string, updates: Partial<JobRecord>): Promise<void> {
    const existing = this.jobsMap.get(jobId);
    if (existing) {
      this.jobsMap.set(jobId, {
        ...existing,
        ...updates,
        updatedAt: new Date().toISOString(),
      });
    }
  }
}

export interface SupabaseRepositoryOptions {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  client?: SupabaseClient;
  defaultOwnerId?: string;
}

/**
 * Supabase PostgreSQL implementation of ProjectRepository.
 * Uses database row-locked RPCs for atomic revision commits, idempotent retries,
 * optimistic concurrency checks, and base-revision-bound Pascal scene persistence.
 */
export class SupabaseProjectRepository implements ProjectRepository {
  readonly providerName = 'supabase' as const;
  private readonly client: SupabaseClient;
  private readonly defaultOwnerId: string;

  constructor(options: SupabaseRepositoryOptions) {
    this.defaultOwnerId = options.defaultOwnerId ?? '00000000-0000-0000-0000-000000000000';
    if (!options.client) {
      if (!options.supabaseUrl) {
        throw new RepositoryConfigurationError('SUPABASE_URL environment variable is required.');
      }
      if (!options.supabaseServiceRoleKey) {
        throw new RepositoryConfigurationError('SUPABASE_SERVICE_ROLE_KEY environment variable is required.');
      }
      this.client = createClient(options.supabaseUrl, options.supabaseServiceRoleKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      });
    } else {
      this.client = options.client;
    }
  }

  async getProjectSnapshot(
    projectId: string,
    versionNumber?: number
  ): Promise<ProjectSnapshotRecord | null> {
    let query = this.client
      .from('project_versions')
      .select('project_id, version_number, base_version_number, canonical_building, canonical_hash, archlang_dsl, locked_room_ids, source, idempotency_key, created_at')
      .eq('project_id', projectId);

    if (versionNumber !== undefined) {
      query = query.eq('version_number', versionNumber);
    } else {
      query = query.order('version_number', { ascending: false }).limit(1);
    }

    const { data, error } = await query;
    if (error || !data || data.length === 0) {
      return null;
    }

    const row = data[0] as any;
    const building = row.canonical_building as Building;
    return {
      projectId: row.project_id ?? projectId,
      building,
      versionNumber: row.version_number,
      baseVersionNumber: row.base_version_number ?? Math.max(0, (row.version_number ?? 1) - 1),
      canonicalHash: row.canonical_hash || canonicalBuildingHash(building),
      geometryHash: canonicalGeometryHash(building),
      dslSource: row.archlang_dsl ?? undefined,
      lockedRoomIds: row.locked_room_ids ?? [],
      source: row.source ?? undefined,
      idempotencyKey: row.idempotency_key ?? undefined,
      createdAt: row.created_at ?? undefined,
    };
  }

  async listProjectRevisions(projectId: string): Promise<ProjectRevisionSummary[]> {
    const { data, error } = await this.client
      .from('project_versions')
      .select('project_id, version_number, base_version_number, canonical_building, canonical_hash, source, idempotency_key, created_at')
      .eq('project_id', projectId)
      .order('version_number', { ascending: true });

    if (error || !data) return [];

    return (data as any[]).map((row) => {
      const building = row.canonical_building as Building;
      return {
        projectId: row.project_id ?? projectId,
        revision: row.version_number,
        baseRevision: row.base_version_number ?? Math.max(0, (row.version_number ?? 1) - 1),
        canonicalHash: row.canonical_hash || canonicalBuildingHash(building),
        geometryHash: canonicalGeometryHash(building),
        source: row.source ?? 'manual',
        createdAt: row.created_at ?? new Date().toISOString(),
        idempotencyKey: row.idempotency_key ?? undefined,
      };
    });
  }

  async commitProjectRevision(
    projectId: string,
    input: CommitRevisionInput
  ): Promise<CommitRevisionResult> {
    const clonedBuilding: Building = JSON.parse(JSON.stringify(input.building));
    const existingMeta = ((clonedBuilding.metadata ?? {}) as unknown) as Record<string, unknown>;
    const truthStatus = extractTruthfulProjectStatus(
      clonedBuilding,
      input.projectStatus ?? (existingMeta.projectStatus as string | undefined),
    );
    const nextVersion = Math.max(1, (input.expectedBaseRevision ?? 0) + 1);
    const nowIso = new Date().toISOString();
    const stampedBuilding = measureRevision({
      ...clonedBuilding,
      projectId,
      version: nextVersion,
      updatedAt: nowIso,
      metadata: {
        ...clonedBuilding.metadata,
        projectId,
        projectStatus: truthStatus.status,
        ...(input.sceneSettings ? { sceneSettings: input.sceneSettings } : {}),
      } as any,
    });
    const canonicalHash = canonicalBuildingHash(stampedBuilding);
    const geometryHash = canonicalGeometryHash(stampedBuilding);
    const normalizedSource = normalizeRevisionSource(input.source);

    const { data, error } = await this.client.rpc('commit_project_revision', {
      p_project_id: projectId,
      p_owner_id: this.defaultOwnerId,
      p_name: stampedBuilding.name || `Project ${projectId}`,
      p_expected_base_version: input.expectedBaseRevision ?? null,
      p_canonical_building: stampedBuilding,
      p_canonical_hash: canonicalHash,
      p_geometry_hash: geometryHash,
      p_source: normalizedSource,
      p_archlang_dsl: input.dslSource ?? null,
      p_locked_room_ids: input.lockedRoomIds ?? [],
      p_idempotency_key: input.idempotencyKey ?? null,
      p_scene_json: input.scene ?? null,
      p_scene_warnings: input.sceneWarnings ?? [],
      p_scene_settings: input.sceneSettings ?? {},
      p_last_modified_by: input.lastModifiedBy ?? normalizedSource,
      p_project_status: truthStatus.status,
    });

    if (error) {
      throw new Error(`Failed to commit project revision in Supabase: ${error.message}`);
    }

    const res = data as any;
    if (
      res?.status === 'conflict' ||
      res?.status === 'missing_base_revision' ||
      res?.status === 'idempotency_conflict'
    ) {
      const code: RevisionConflictCode =
        res.status === 'missing_base_revision'
          ? 'MISSING_BASE_REVISION'
          : res.status === 'idempotency_conflict'
            ? 'IDEMPOTENCY_CONFLICT'
            : 'REVISION_CONFLICT';
      throw new RevisionConflictError({
        code,
        projectId,
        expectedBaseRevision: input.expectedBaseRevision ?? -1,
        currentRevision: Number(res.currentRevision ?? 0),
        currentHash: res.currentHash ?? undefined,
        currentBuilding: res.currentBuilding ?? undefined,
      });
    }

    const returnedBuilding = (res?.building as Building) ?? stampedBuilding;
    const versionNumber = Number(res?.versionNumber ?? returnedBuilding.version ?? nextVersion);
    return {
      versionNumber,
      baseVersionNumber: Number(res?.baseVersionNumber ?? Math.max(0, versionNumber - 1)),
      canonicalHash: String(res?.canonicalHash || canonicalBuildingHash(returnedBuilding)),
      geometryHash: String(res?.geometryHash || canonicalGeometryHash(returnedBuilding)),
      building: returnedBuilding,
      sceneSavedAt: input.scene ? String(res?.savedAt ?? nowIso) : undefined,
      idempotentReplay: res?.status === 'idempotent_replay',
    };
  }

  async saveSceneSettingsOnly(
    projectId: string,
    input: SceneSettingsSaveInput
  ): Promise<SceneSettingsSaveResult> {
    if (
      typeof input.expectedBaseRevision !== 'number' ||
      !Number.isInteger(input.expectedBaseRevision) ||
      input.expectedBaseRevision < 1
    ) {
      throw new RevisionConflictError({
        code: 'MISSING_BASE_REVISION',
        projectId,
        expectedBaseRevision: -1,
        currentRevision: 0,
      });
    }

    const { data, error } = await this.client.rpc('save_pascal_scene_settings', {
      p_project_id: projectId,
      p_expected_base_revision: input.expectedBaseRevision,
      p_scene_json: input.scene,
      p_scene_settings: input.sceneSettings ?? {},
      p_warnings: input.warnings ?? [],
      p_last_modified_by: input.lastModifiedBy ?? 'scene_settings',
    });

    if (error) {
      throw new Error(`Failed to save Pascal scene settings in Supabase: ${error.message}`);
    }

    const res = data as any;
    if (res?.status === 'not_found') {
      throw new Error(`PROJECT_NOT_FOUND:${projectId}`);
    }
    if (res?.status === 'conflict' || res?.status === 'missing_base_revision') {
      throw new RevisionConflictError({
        code: res.status === 'missing_base_revision' ? 'MISSING_BASE_REVISION' : 'REVISION_CONFLICT',
        projectId,
        expectedBaseRevision: input.expectedBaseRevision,
        currentRevision: Number(res.currentRevision ?? 0),
      });
    }

    return {
      savedAt: String(res?.savedAt ?? new Date().toISOString()),
      baseRevision: Number(res?.baseRevision ?? input.expectedBaseRevision),
      canonicalHash: String(res?.canonicalHash ?? ''),
    };
  }

  async listProjects(): Promise<StoredProjectSummary[]> {
    const { data: projects, error } = await this.client
      .from('projects')
      .select('id, name, head_version, active_version_id, metadata, updated_at')
      .order('updated_at', { ascending: false });

    if (error || !projects) return [];

    const out: StoredProjectSummary[] = [];
    for (const p of projects as any[]) {
      const snap = await this.getProjectSnapshot(p.id);
      if (!snap) continue;
      out.push(
        summarizeBuildingForList(
          p.id,
          snap.building,
          snap.versionNumber,
          snap.canonicalHash,
          p.metadata?.projectStatus,
        ),
      );
    }
    return out;
  }

  async deleteProject(projectId: string): Promise<boolean> {
    const { error } = await this.client.from('projects').delete().eq('id', projectId);
    return !error;
  }

  async saveProjectSnapshot(
    projectId: string,
    snapshot: {
      building: Building;
      versionNumber?: number;
      expectedBaseRevision?: number;
      dslSource?: string;
      lockedRoomIds?: string[];
      source?: string;
      idempotencyKey?: string;
    }
  ): Promise<{ versionNumber: number }> {
    const res = await this.commitProjectRevision(projectId, {
      building: snapshot.building,
      expectedBaseRevision: snapshot.expectedBaseRevision,
      dslSource: snapshot.dslSource,
      lockedRoomIds: snapshot.lockedRoomIds,
      source: snapshot.source ?? 'manual',
      idempotencyKey: snapshot.idempotencyKey,
    });
    return { versionNumber: res.versionNumber };
  }

  async getPascalScene(projectId: string, baseRevision?: number): Promise<PascalSceneRecord | null> {
    if (baseRevision !== undefined) {
      const { data, error } = await this.client
        .from('pascal_scene_revisions')
        .select('scene_json, base_revision, canonical_hash, scene_settings, warnings, last_modified_by, updated_at')
        .eq('project_id', projectId)
        .eq('base_revision', baseRevision)
        .single();
      if (!error && data) {
        const row = data as any;
        return {
          scene: row.scene_json as PascalScene,
          baseRevision: row.base_revision ?? baseRevision,
          canonicalHash: row.canonical_hash ?? undefined,
          sceneSettings: row.scene_settings ?? undefined,
          warnings: row.warnings ?? [],
          savedAt: row.updated_at,
          lastModifiedBy: row.last_modified_by ?? undefined,
        };
      }
      return null;
    }

    const { data, error } = await this.client
      .from('pascal_scenes')
      .select('scene_json, base_revision, canonical_hash, scene_settings, warnings, last_modified_by, updated_at')
      .eq('project_id', projectId)
      .single();

    if (error || !data) {
      return null;
    }

    const row = data as any;
    return {
      scene: row.scene_json as PascalScene,
      baseRevision: typeof row.base_revision === 'number' ? row.base_revision : 1,
      canonicalHash: row.canonical_hash ?? undefined,
      sceneSettings: row.scene_settings ?? undefined,
      warnings: row.warnings ?? [],
      savedAt: row.updated_at,
      lastModifiedBy: row.last_modified_by ?? undefined,
    };
  }

  async savePascalScene(
    projectId: string,
    scene: PascalScene,
    warnings?: string[],
    lastModifiedBy?: string,
    meta?: { baseRevision?: number; canonicalHash?: string; sceneSettings?: Record<string, unknown> }
  ): Promise<{ savedAt: string }> {
    const savedAt = new Date().toISOString();

    const { error } = await this.client.from('pascal_scenes').upsert({
      project_id: projectId,
      base_revision: meta?.baseRevision ?? 1,
      canonical_hash: meta?.canonicalHash ?? '',
      scene_json: scene,
      scene_settings: meta?.sceneSettings ?? {},
      warnings: warnings ?? [],
      last_modified_by: lastModifiedBy ?? null,
      updated_at: savedAt,
    });

    if (error) {
      throw new Error(`Failed to save Pascal scene to Supabase: ${error.message}`);
    }

    return { savedAt };
  }

  async deletePascalScene(projectId: string): Promise<boolean> {
    const { error } = await this.client.from('pascal_scenes').delete().eq('project_id', projectId);
    return !error;
  }

  async recordArtifact(artifact: ArtifactRecord): Promise<{ id: string }> {
    const id = artifact.id || randomUUID();
    const { error } = await this.client.from('artifacts').insert({
      id,
      project_id: artifact.projectId,
      version_id: artifact.versionId,
      kind: artifact.kind,
      format: artifact.format,
      storage_provider: artifact.storageProvider,
      storage_key: artifact.storageKey,
      sha256: artifact.sha256,
      byte_size: artifact.byteSize,
      manifest: artifact.manifest ?? {},
    });

    if (error) {
      throw new Error(`Failed to record artifact in Supabase: ${error.message}`);
    }

    return { id };
  }

  async getArtifactsForProject(projectId: string): Promise<ArtifactRecord[]> {
    const { data, error } = await this.client
      .from('artifacts')
      .select('*')
      .eq('project_id', projectId);

    if (error || !data) {
      return [];
    }

    return data.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      versionId: row.version_id,
      kind: row.kind,
      format: row.format,
      storageProvider: row.storage_provider,
      storageKey: row.storage_key,
      sha256: row.sha256,
      byteSize: Number(row.byte_size),
      manifest: row.manifest,
      createdAt: row.created_at,
    }));
  }

  async saveJob(job: JobRecord): Promise<void> {
    const { error } = await this.client.from('export_jobs').upsert({
      id: job.id,
      project_id: job.projectId,
      queue_name: job.queueName,
      job_type: job.jobType,
      status: job.status,
      progress: job.progress,
      payload: job.payload,
      result: job.result,
      error: job.error,
      updated_at: new Date().toISOString(),
    });

    if (error) {
      throw new Error(`Failed to save job in Supabase: ${error.message}`);
    }
  }

  async getJob(jobId: string): Promise<JobRecord | null> {
    const { data, error } = await this.client
      .from('export_jobs')
      .select('*')
      .eq('id', jobId)
      .single();

    if (error || !data) {
      return null;
    }

    return {
      id: data.id,
      projectId: data.project_id,
      queueName: data.queue_name,
      jobType: data.job_type,
      status: data.status,
      progress: data.progress,
      payload: data.payload,
      result: data.result,
      error: data.error,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }

  async updateJob(jobId: string, updates: Partial<JobRecord>): Promise<void> {
    const updatePayload: any = {
      updated_at: new Date().toISOString(),
    };
    if (updates.status !== undefined) updatePayload.status = updates.status;
    if (updates.progress !== undefined) updatePayload.progress = updates.progress;
    if (updates.result !== undefined) updatePayload.result = updates.result;
    if (updates.error !== undefined) updatePayload.error = updates.error;

    const { error } = await this.client
      .from('export_jobs')
      .update(updatePayload)
      .eq('id', jobId);

    if (error) {
      throw new Error(`Failed to update job in Supabase: ${error.message}`);
    }
  }
}

/**
 * Factory creating ProjectRepository based on environment variables.
 */
export function createProjectRepositoryFromEnv(
  env: NodeJS.ProcessEnv = process.env
): ProjectRepository {
  const provider = (env.DATABASE_PROVIDER ?? 'local').trim().toLowerCase();
  if (provider === 'supabase') {
    return new SupabaseProjectRepository({
      supabaseUrl: (env.SUPABASE_URL ?? '').trim(),
      supabaseServiceRoleKey: (env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
    });
  }

  return new LocalProjectRepository(env.LOCAL_OUTPUT_DIR ?? 'output');
}
