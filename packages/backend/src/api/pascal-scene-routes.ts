import { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzeAndPatchPascalScene,
  canonicalToPascal,
  optimizeInteriorLayout,
  type PascalScenePayload,
} from '@ai-floor-planner/interop';
import {
  canonicalGeometryHash,
  type Building,
} from '@ai-floor-planner/core';
import {
  evaluateArchitecturalComplianceScore,
  evaluateDesign,
  evaluateUDCPRCompliance,
  scoreArchitecturalPlan,
  withAreaAssessment,
} from '@ai-floor-planner/planning-engine';
import {
  LocalProjectRepository,
  RevisionConflictError,
  type ProjectRepository,
} from '../persistence/project-repository.js';
import {
  extractTruthfulProjectStatus,
  markComplianceStaleIfAssessed,
} from '../services/project-status.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';

export interface SavedPascalSceneRecord {
  readonly projectId: string;
  readonly scene: PascalScenePayload;
  readonly savedAt: string;
  readonly baseRevision?: number;
  readonly canonicalHash?: string;
  readonly sceneSettings?: Record<string, unknown>;
}

export interface PascalSceneResponse {
  readonly source: 'saved' | 'generated';
  readonly scene: PascalScenePayload;
  readonly warnings?: readonly string[];
  readonly savedAt?: string;
  readonly revision?: number;
  readonly sceneBaseRevision?: number;
  readonly canonicalHash?: string;
  readonly sceneSettings?: Record<string, unknown>;
}

const SCENE_STORAGE_DIR = path.resolve('output/pascal-scenes');

export function getSceneFilePath(projectId: string): string {
  const sanitized = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return path.join(SCENE_STORAGE_DIR, `${sanitized}.json`);
}

// In-memory registry to associate projects with Canonical Buildings when no repository is passed
const projectBuildingRegistry = new Map<string, Building>();

export function registerProjectBuilding(projectId: string, building: Building): void {
  projectBuildingRegistry.set(projectId, building);
}

export function clearProjectBuildingRegistry(): void {
  projectBuildingRegistry.clear();
}

export function getStoredProjectBuilding(projectId: string): Building | null {
  const registered = projectBuildingRegistry.get(projectId);
  if (registered) return registered;

  const sanitized = projectId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const headPath = path.resolve(`output/canonical-buildings/${sanitized}/head.json`);
  if (fs.existsSync(headPath)) {
    try {
      const head = JSON.parse(fs.readFileSync(headPath, 'utf8')) as { headVersion?: number };
      if (typeof head.headVersion === 'number') {
        const revPath = path.resolve(`output/canonical-buildings/${sanitized}/revisions/v${head.headVersion}.json`);
        if (fs.existsSync(revPath)) {
          const rev = JSON.parse(fs.readFileSync(revPath, 'utf8')) as { building?: Building };
          if (rev?.building?.floors) {
            projectBuildingRegistry.set(projectId, rev.building);
            return rev.building;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const diskPath = path.resolve(`output/canonical-buildings/${sanitized}.json`);
  if (fs.existsSync(diskPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(diskPath, 'utf8'));
      const b = parsed?.building && Array.isArray(parsed.building.floors) ? parsed.building : parsed;
      if (b?.id && Array.isArray(b?.floors)) {
        projectBuildingRegistry.set(projectId, b);
        return b;
      }
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Retrieves an existing stored canonical building for a project.
 * Unknown real projects never silently fall back to demo/mock geometry.
 */
export function getProjectBuilding(projectId: string, _allowFallback = false): Building | null {
  return getStoredProjectBuilding(projectId);
}

function getFallbackRepo(deps?: { repository?: ProjectRepository }): ProjectRepository {
  return deps?.repository ?? new LocalProjectRepository('output');
}

function parseExpectedBaseRevision(body: any): number | undefined {
  const raw = body?.expectedBaseRevision ?? body?.baseRevision;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

function sendRevisionConflict(
  response: ServerResponse,
  sendJson: (res: ServerResponse, status: number, json: unknown) => void,
  err: RevisionConflictError,
): void {
  sendJson(response, 409, {
    error: {
      code: err.code,
      message: err.message,
    },
    expectedBaseRevision: err.expectedBaseRevision,
    currentRevision: err.currentRevision,
    currentHash: err.currentHash,
    currentBuilding: err.currentBuilding,
    currentScene: err.currentScene?.scene ?? null,
    sceneBaseRevision: err.currentScene?.baseRevision ?? err.currentRevision,
  });
}

function attachSceneSettingsToScene(
  scene: PascalScenePayload,
  sceneSettings?: Record<string, unknown>,
): PascalScenePayload {
  if (!sceneSettings || Object.keys(sceneSettings).length === 0) {
    return scene;
  }
  const clonedNodes = { ...(scene.nodes ?? {}) };
  const buildingEntry = Object.entries(clonedNodes).find(
    ([id, node]: [string, any]) => node?.type === 'building' || id.startsWith('building_'),
  );
  if (buildingEntry) {
    const [bId, bNode] = buildingEntry as [string, any];
    clonedNodes[bId] = {
      ...bNode,
      metadata: {
        ...(bNode.metadata ?? {}),
        sceneSettings: {
          ...((bNode.metadata?.sceneSettings as Record<string, unknown>) ?? {}),
          ...sceneSettings,
        },
      },
    };
  }
  return {
    ...scene,
    nodes: clonedNodes,
  };
}

export async function handlePascalSceneRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  readBody: (req: IncomingMessage, maxBytes?: number) => Promise<string>,
  sendJson: (res: ServerResponse, status: number, json: unknown) => void,
  _corsHeaders: Record<string, string>,
  deps?: { repository?: ProjectRepository; storage?: ObjectStorageAdapter; internalSnapshotPut?:boolean }
): Promise<boolean> {
  const method = deps?.internalSnapshotPut ? 'PUT' : request.method ?? 'GET';
  const pathname = url.pathname;
  const repo = getFallbackRepo(deps);

  // Match: GET /api/projects/:projectId/revisions
  const listRevsMatch = pathname.match(/^\/api\/projects\/([^/]+)\/revisions$/);
  if (listRevsMatch) {
    if (method !== 'GET') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for project revisions.' } });
      return true;
    }
    const projectId = decodeURIComponent(listRevsMatch[1]!);
    const revisions = await repo.listProjectRevisions(projectId);
    if (revisions.length === 0) {
      sendJson(response, 404, {
        error: { code: 'PROJECT_NOT_FOUND', message: `Project '${projectId}' was not found.` },
      });
      return true;
    }
    const head = revisions[revisions.length - 1]!;
    sendJson(response, 200, {
      projectId,
      headRevision: head.revision,
      revisions,
    });
    return true;
  }

  // Match: GET /api/projects/:projectId/revisions/:revision
  const singleRevMatch = pathname.match(/^\/api\/projects\/([^/]+)\/revisions\/([^/]+)$/);
  if (singleRevMatch) {
    if (method !== 'GET') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for project revision.' } });
      return true;
    }
    const projectId = decodeURIComponent(singleRevMatch[1]!);
    const revNum = Number(decodeURIComponent(singleRevMatch[2]!));
    if (!Number.isInteger(revNum) || revNum <= 0) {
      sendJson(response, 400, { error: { code: 'INVALID_REVISION', message: 'Revision must be a positive integer.' } });
      return true;
    }
    const snap = await repo.getProjectSnapshot(projectId, revNum, true);
    if (!snap) {
      sendJson(response, 404, {
        error: {
          code: 'REVISION_NOT_FOUND',
          message: `Revision ${revNum} for project '${projectId}' was not found.`,
        },
      });
      return true;
    }
    const sceneRec = await repo.getPascalScene(projectId, revNum);
    const truth = extractTruthfulProjectStatus(snap.building);
    sendJson(response, 200, {
      projectId,
      revision: snap.versionNumber,
      baseRevision: snap.baseVersionNumber,
      canonicalHash: snap.canonicalHash,
      geometryHash: snap.geometryHash,
      source: snap.source ?? 'manual',
      createdAt: snap.createdAt,
      isLegacy: snap.isLegacy ?? false,
      building: snap.building,
      scene: sceneRec?.scene ?? null,
      sceneBaseRevision: sceneRec?.baseRevision ?? null,
      ...truth,
    });
    return true;
  }

  // Match: GET or PUT /api/projects/:projectId/canonical
  const canonicalMatch = pathname.match(/^\/api\/projects\/([^/]+)\/canonical$/);
  if (canonicalMatch) {
    const projectId = decodeURIComponent(canonicalMatch[1]!);
    if (method === 'GET') {
      const revParam = url.searchParams.get('revision');
      let versionNumber: number | undefined;
      if (revParam !== null && revParam !== '' && revParam !== 'latest') {
        const parsedRev = Number(revParam);
        if (!Number.isInteger(parsedRev) || parsedRev <= 0) {
          sendJson(response, 400, {
            error: { code: 'INVALID_REVISION', message: 'Query parameter revision must be a positive integer.' },
          });
          return true;
        }
        versionNumber = parsedRev;
      }

      const snap = await repo.getProjectSnapshot(projectId, versionNumber, true);
      if (!snap) {
        sendJson(response, 404, {
          error: {
            code: versionNumber !== undefined ? 'REVISION_NOT_FOUND' : 'NOT_FOUND',
            message:
              versionNumber !== undefined
                ? `Revision ${versionNumber} for project '${projectId}' not found.`
                : `Project '${projectId}' canonical building not found.`,
          },
        });
        return true;
      }
      const truth = extractTruthfulProjectStatus(snap.building);
      sendJson(response, 200, {
        projectId,
        building: snap.building,
        revision: snap.versionNumber,
        baseRevision: snap.baseVersionNumber,
        canonicalHash: snap.canonicalHash,
        geometryHash: snap.geometryHash,
        isLegacy: snap.isLegacy ?? false,
        ...truth,
      });
      return true;
    }

    if (method !== 'PUT') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET or PUT for canonical building.' } });
      return true;
    }

    let body: any;
    try {
      const raw = await readBody(request, 20 * 1024 * 1024);
      body = JSON.parse(raw);
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('payload too large') || err?.message?.toLowerCase().includes('too large')) {
        sendJson(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } });
        return true;
      }
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: err instanceof Error ? err.message : 'Request body must be valid JSON.' } });
      return true;
    }

    const building: Building = body?.building ?? body;
    if (!building || !Array.isArray(building.floors)) {
      sendJson(response, 400, { error: { code: 'INVALID_BUILDING', message: 'Payload must contain a valid building with floors.' } });
      return true;
    }

    const expectedBaseRevision = parseExpectedBaseRevision(body);
    const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined;
    const source = typeof body?.source === 'string' ? body.source : 'manual';
    const lockedRoomIds = Array.isArray(body?.lockedRoomIds) ? body.lockedRoomIds : undefined;
    const existingSceneRec = await repo.getPascalScene(projectId);
    const existingSnap = await repo.getProjectSnapshot(projectId, undefined, true);
    const mergedSceneSettings =
      (body?.sceneSettings && typeof body.sceneSettings === 'object' ? body.sceneSettings : undefined) ??
      existingSceneRec?.sceneSettings ??
      ((building.metadata as any)?.sceneSettings as Record<string, unknown> | undefined);

    let buildingToCommit: Building = building;
    if (
      existingSnap &&
      canonicalGeometryHash(building) !== canonicalGeometryHash(existingSnap.building)
    ) {
      buildingToCommit = markComplianceStaleIfAssessed(building);
    }

    // Never trust client-supplied quality/regulatory/validation/structural PASS claims on save:
    // strip client assessment blobs, retain server-verified structural report only when geometry
    // matches the previous server snapshot, and recompute 2D/regulatory assessments deterministically.
    const preGeoHash = canonicalGeometryHash(buildingToCommit);
    const rawMeta = ((buildingToCommit.metadata ?? {}) as unknown) as Record<string, unknown>;
    const existingServerMeta = ((existingSnap?.building?.metadata ?? {}) as unknown) as Record<string, unknown>;
    const existingStruct = (existingServerMeta.structuralAssessment ?? existingServerMeta.structuralReport) as
      | { geometryHash?: string }
      | undefined;
    const retainedServerStruct =
      existingStruct && existingStruct.geometryHash === preGeoHash ? existingStruct : undefined;
    const {
      udcprReport: _cUdcpr,
      regulatoryStatus: _cReg,
      validationReport: _cVal,
      complianceReport: _cComp,
      scoreProvenance: _cProv,
      qualityScore: _cQual,
      structuralAssessment: _cStructA,
      structuralReport: _cStructR,
      ...cleanedMeta
    } = rawMeta;

    const strippedBuilding: Building = {
      ...buildingToCommit,
      metadata: {
        ...cleanedMeta,
        ...(retainedServerStruct ? { structuralAssessment: retainedServerStruct } : {}),
      } as Building['metadata'],
    };
    const nextVersionHint = (existingSnap?.versionNumber ?? 0) + 1;
    const areaRequirements = (cleanedMeta.generationBrief as { areaRequirements?: unknown } | undefined)?.areaRequirements as any;
    const withAreaBuilding = withAreaAssessment(
      { ...strippedBuilding, projectId },
      areaRequirements,
    );
    const commitGeoHash = canonicalGeometryHash(withAreaBuilding);
    const serverQuality = scoreArchitecturalPlan(withAreaBuilding);
    const evalConfig = (cleanedMeta.generationBrief as { config?: unknown } | undefined)?.config as any;
    const serverComplianceRaw = evaluateArchitecturalComplianceScore(
      withAreaBuilding,
      evalConfig ? { config: evalConfig } : undefined,
    );
    const serverCompliance = {
      ...serverComplianceRaw,
      canonicalHash: commitGeoHash,
      assessedCanonicalHash: commitGeoHash,
      stale: false,
    };
    const serverValidationRaw = evaluateDesign(withAreaBuilding);
    const serverValidation = {
      ...serverValidationRaw,
      issues: serverValidationRaw.warnings,
      geometryHash: commitGeoHash,
    };
    const serverUdcpr = {
      ...evaluateUDCPRCompliance(withAreaBuilding),
      geometryHash: commitGeoHash,
    };

    buildingToCommit = {
      ...withAreaBuilding,
      qualityScore: serverQuality,
      metadata: {
        ...withAreaBuilding.metadata,
        qualityScore: serverQuality,
        scoreProvenance: {
          buildingScoreStage: 'SERVER_SAVE_RECOMPUTED',
          metadataScoreStage: 'SERVER_SAVE_RECOMPUTED',
          ruleVersion: 1,
          revision: nextVersionHint,
          geometryHash: commitGeoHash,
          synced: true,
        },
        complianceReport: serverCompliance,
        validationReport: serverValidation,
        udcprReport: serverUdcpr,
        regulatoryStatus: serverUdcpr.status,
      } as unknown as Building['metadata'],
    };

    const { scene: compiledScene, warnings } = canonicalToPascal(buildingToCommit);
    const sceneWithSettings = attachSceneSettingsToScene(compiledScene, mergedSceneSettings);

    try {
      const commitResult = await repo.commitProjectRevision(projectId, {
        building: buildingToCommit,
        expectedBaseRevision,
        source,
        lockedRoomIds,
        idempotencyKey,
        scene: sceneWithSettings,
        sceneWarnings: [...warnings],
        sceneSettings: mergedSceneSettings,
        lastModifiedBy: source,
        projectStatus: typeof body?.status === 'string' ? body.status : undefined,
      });

      registerProjectBuilding(projectId, commitResult.building);
      const truth = extractTruthfulProjectStatus(commitResult.building);

      sendJson(response, 200, {
        success: true,
        projectId,
        building: commitResult.building,
        revision: commitResult.versionNumber,
        baseRevision: commitResult.baseVersionNumber,
        canonicalHash: commitResult.canonicalHash,
        geometryHash: commitResult.geometryHash,
        idempotentReplay: commitResult.idempotentReplay,
        scene: sceneWithSettings,
        sceneBaseRevision: commitResult.versionNumber,
        warnings,
        nodeCount: Object.keys(sceneWithSettings.nodes).length,
        ...truth,
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        sendRevisionConflict(response, sendJson, err);
        return true;
      }
      sendJson(response, 500, {
        error: {
          code: 'PERSISTENCE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to commit project revision.',
        },
      });
    }
    return true;
  }

  // Match: POST /api/projects/:projectId/pascal-scene/compile
  const compileMatch = pathname.match(/^\/api\/projects\/([^/]+)\/pascal-scene\/compile$/);
  if (compileMatch) {
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for compiling pascal scene.' } });
      return true;
    }
    const projectId = decodeURIComponent(compileMatch[1]!);
    let body: any = {};
    try {
      const raw = await readBody(request, 20 * 1024 * 1024);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch {
      // optional body
    }

    const snap = await repo.getProjectSnapshot(projectId, undefined, true);
    const building: Building | null = body?.canonicalBuilding || body?.building || snap?.building || null;
    if (!building) {
      sendJson(response, 404, { error: { code: 'PROJECT_NOT_FOUND', message: `Building for project ${projectId} not found.` } });
      return true;
    }

    const baseRev = snap?.versionNumber ?? building.version ?? 1;
    const { scene: rawCompiledScene, warnings } = canonicalToPascal(building);
    const existingScene = await repo.getPascalScene(projectId);
    const scene = attachSceneSettingsToScene(rawCompiledScene, existingScene?.sceneSettings);
    if (!body?.previewOnly) {
      await repo.savePascalScene(projectId, scene, [...warnings], 'compile', {
        baseRevision: baseRev,
        canonicalHash: canonicalGeometryHash(building),
        sceneSettings: existingScene?.sceneSettings,
      });
    }

    sendJson(response, 200, {
      success: true,
      projectId,
      building,
      revision: baseRev,
      sceneBaseRevision: baseRev,
      scene,
      warnings,
      nodeCount: Object.keys(scene.nodes).length,
    });
    return true;
  }

  // Match: POST /api/projects/:projectId/sync-from-2d
  const syncFrom2dMatch = pathname.match(/^\/api\/projects\/([^/]+)\/sync-from-2d$/);
  if (syncFrom2dMatch) {
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for sync-from-2d.' } });
      return true;
    }
    const projectId = decodeURIComponent(syncFrom2dMatch[1]!);
    let body: any = {};
    try {
      const raw = await readBody(request, 10 * 1024 * 1024);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch {
      // optional body
    }

    const snap = await repo.getProjectSnapshot(projectId, undefined, true);
    const expectedBaseRevision = parseExpectedBaseRevision(body);
    if (snap) {
      if (expectedBaseRevision === undefined) {
        const existingScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            code: 'MISSING_BASE_REVISION',
            projectId,
            expectedBaseRevision: -1,
            currentRevision: snap.versionNumber,
            currentHash: snap.canonicalHash,
            currentBuilding: snap.building,
            currentScene: existingScene,
          }),
        );
        return true;
      }
      if (expectedBaseRevision !== snap.versionNumber) {
        const existingScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            projectId,
            expectedBaseRevision,
            currentRevision: snap.versionNumber,
            currentHash: snap.canonicalHash,
            currentBuilding: snap.building,
            currentScene: existingScene,
          }),
        );
        return true;
      }
    }

    const building: Building | null = body?.building ?? snap?.building ?? null;
    if (!building) {
      sendJson(response, 404, { error: { code: 'PROJECT_NOT_FOUND', message: `Building for project ${projectId} not found.` } });
      return true;
    }

    const existingScene = await repo.getPascalScene(projectId);
    const rev = snap?.versionNumber ?? building.version ?? 1;
    const { scene: compiledScene, warnings } = canonicalToPascal(building);
    const scene = attachSceneSettingsToScene(compiledScene, existingScene?.sceneSettings);

    if (snap) {
      await repo.savePascalScene(projectId, scene, [...warnings], '2d_sync', {
        baseRevision: snap.versionNumber,
        canonicalHash: snap.canonicalHash,
        sceneSettings: existingScene?.sceneSettings,
      });
    }

    const truth = extractTruthfulProjectStatus(building);
    sendJson(response, 200, {
      success: true,
      building,
      revision: rev,
      sceneBaseRevision: rev,
      canonicalHash: snap?.canonicalHash ?? canonicalGeometryHash(building),
      sceneSettings: existingScene?.sceneSettings ?? {},
      ...truth,
      scene,
      warnings,
    });
    return true;
  }

  // Match: POST /api/projects/:projectId/pascal-scene/reset
  const resetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/pascal-scene\/reset$/);
  if (resetMatch) {
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST to reset scene.' } });
      return true;
    }
    const projectId = decodeURIComponent(resetMatch[1]!);
    let body: any = {};
    try {
      const raw = await readBody(request, 10 * 1024 * 1024);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch {
      // optional body
    }

    const snap = await repo.getProjectSnapshot(projectId, undefined, true);
    const expectedBaseRevision = parseExpectedBaseRevision(body);
    if (snap) {
      if (expectedBaseRevision === undefined) {
        const existingScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            code: 'MISSING_BASE_REVISION',
            projectId,
            expectedBaseRevision: -1,
            currentRevision: snap.versionNumber,
            currentHash: snap.canonicalHash,
            currentBuilding: snap.building,
            currentScene: existingScene,
          }),
        );
        return true;
      }
      if (expectedBaseRevision !== snap.versionNumber) {
        const existingScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            projectId,
            expectedBaseRevision,
            currentRevision: snap.versionNumber,
            currentHash: snap.canonicalHash,
            currentBuilding: snap.building,
            currentScene: existingScene,
          }),
        );
        return true;
      }
    }

    await repo.deletePascalScene(projectId);
    const building: Building | null = snap?.building ?? body?.building ?? null;
    if (!building) {
      sendJson(response, 404, { error: { code: 'PROJECT_NOT_FOUND', message: `Building for project ${projectId} not found.` } });
      return true;
    }

    const rev = snap?.versionNumber ?? building.version ?? 1;
    const { scene, warnings } = canonicalToPascal(building);
    const result: PascalSceneResponse = {
      source: 'generated',
      scene,
      warnings,
      revision: rev,
      sceneBaseRevision: rev,
      canonicalHash: snap?.canonicalHash,
    };
    sendJson(response, 200, result);
    return true;
  }

  // Match: GET or PUT /api/projects/:projectId/pascal-scene
  const sceneMatch = pathname.match(/^\/api\/projects\/([^/]+)\/pascal-scene$/);
  if (sceneMatch) {
    const projectId = decodeURIComponent(sceneMatch[1]!);

    if (method === 'GET') {
      const revParam = url.searchParams.get('revision');
      let requestedRev: number | undefined;
      if (revParam !== null && revParam !== '' && revParam !== 'latest') {
        const parsed = Number(revParam);
        if (!Number.isInteger(parsed) || parsed <= 0) {
          sendJson(response, 400, { error: { code: 'INVALID_REVISION', message: 'Revision must be a positive integer.' } });
          return true;
        }
        requestedRev = parsed;
      }

      const snap = await repo.getProjectSnapshot(projectId, requestedRev, true);
      if (!snap) {
        sendJson(response, 404, {
          error: {
            code: 'PROJECT_NOT_FOUND',
            message: `Project '${projectId}' was not found.`,
          },
        });
        return true;
      }

      const record = await repo.getPascalScene(projectId, requestedRev);
      if (record && record.baseRevision === snap.versionNumber) {
        const truth = extractTruthfulProjectStatus(snap.building);
        sendJson(response, 200, {
          source: 'saved',
          scene: record.scene,
          sceneSettings: record.sceneSettings ?? {},
          warnings: record.warnings ?? [],
          savedAt: record.savedAt,
          revision: snap.versionNumber,
          sceneBaseRevision: record.baseRevision,
          canonicalHash: snap.canonicalHash,
          ...truth,
        });
        return true;
      }

      const { scene: compiledScene, warnings } = canonicalToPascal(snap.building);
      const scene = attachSceneSettingsToScene(compiledScene, record?.sceneSettings);
      const truth = extractTruthfulProjectStatus(snap.building);
      sendJson(response, 200, {
        source: 'generated',
        scene,
        sceneSettings: record?.sceneSettings ?? {},
        warnings,
        revision: snap.versionNumber,
        sceneBaseRevision: snap.versionNumber,
        canonicalHash: snap.canonicalHash,
        ...truth,
      });
      return true;
    }

    if (method === 'PUT') {
      let body: any;
      try {
        const raw = await readBody(request, 10 * 1024 * 1024);
        body = JSON.parse(raw);
      } catch (err: any) {
        if (err?.message?.toLowerCase().includes('payload too large') || err?.message?.toLowerCase().includes('too large')) {
          sendJson(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } });
          return true;
        }
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return true;
      }

      const scene = body?.scene;
      if (!scene || typeof scene !== 'object' || !scene.nodes || typeof scene.nodes !== 'object' || !Array.isArray(scene.rootNodeIds)) {
        sendJson(response, 400, {
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'Scene payload must include nodes object and rootNodeIds array.',
          },
        });
        return true;
      }

      const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined;
      if (idempotencyKey) {
        const revisions = await repo.listProjectRevisions(projectId);
        const existingRev = revisions.find((r) => r.idempotencyKey === idempotencyKey);
        if (existingRev) {
          const snap = await repo.getProjectSnapshot(projectId, existingRev.revision, true);
          const sceneRec = await repo.getPascalScene(projectId, existingRev.revision);
          if (snap) {
            const truth = extractTruthfulProjectStatus(snap.building);
            sendJson(response, 200, {
              success: true,
              kind: 'architectural',
              source: 'saved',
              savedAt: sceneRec?.savedAt ?? existingRev.createdAt,
              nodeCount: Object.keys(sceneRec?.scene?.nodes ?? scene.nodes).length,
              building: snap.building,
              revision: snap.versionNumber,
              baseRevision: snap.baseVersionNumber,
              sceneBaseRevision: snap.versionNumber,
              canonicalHash: snap.canonicalHash,
              geometryHash: snap.geometryHash,
              sceneSettings: sceneRec?.sceneSettings ?? {},
              idempotentReplay: true,
              ...truth,
            });
            return true;
          }
        }
      }

      const head = await repo.getProjectSnapshot(projectId, undefined, true);
      if (!head) {
        sendJson(response, 404, {
          error: {
            code: 'PROJECT_NOT_FOUND',
            message: `Project '${projectId}' was not found.`,
          },
        });
        return true;
      }

      const expectedBaseRevision = parseExpectedBaseRevision(body);
      if (expectedBaseRevision === undefined) {
        const currentScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            code: 'MISSING_BASE_REVISION',
            projectId,
            expectedBaseRevision: -1,
            currentRevision: head.versionNumber,
            currentHash: head.canonicalHash,
            currentBuilding: head.building,
            currentScene,
          }),
        );
        return true;
      }
      if (expectedBaseRevision !== head.versionNumber) {
        const currentScene = await repo.getPascalScene(projectId);
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            projectId,
            expectedBaseRevision,
            currentRevision: head.versionNumber,
            currentHash: head.canonicalHash,
            currentBuilding: head.building,
            currentScene,
          }),
        );
        return true;
      }

      const analysis = analyzeAndPatchPascalScene(scene, head.building, {
        lockedRoomIds: Array.isArray(body?.lockedRoomIds) ? body.lockedRoomIds : head.lockedRoomIds,
        lockedFloorIds: Array.isArray(body?.lockedFloorIds) ? body.lockedFloorIds : undefined,
        sceneSettings: body?.sceneSettings && typeof body.sceneSettings === 'object' ? body.sceneSettings : undefined,
      });

      if (analysis.unsupportedReasons.length > 0) {
        sendJson(response, 422, {
          error: {
            code: 'UNSUPPORTED_3D_EDIT',
            message: analysis.unsupportedReasons.join(' '),
            reasons: analysis.unsupportedReasons,
          },
        });
        return true;
      }

      const requestedMode = body?.saveMode === 'scene_settings'
        ? 'scene_settings'
        : body?.saveMode === 'autosave'
          ? '3d_autosave'
          : '3d_edit';

      if (requestedMode === 'scene_settings' || !analysis.geometryChanged) {
        try {
          const settingsRes = await repo.saveSceneSettingsOnly(projectId, {
            scene: attachSceneSettingsToScene(scene, analysis.sceneSettings),
            expectedBaseRevision,
            sceneSettings: analysis.sceneSettings,
            lastModifiedBy: body?.lastModifiedBy ?? 'scene_settings',
          });
          const truth = extractTruthfulProjectStatus(head.building);
          sendJson(response, 200, {
            success: true,
            kind: 'scene_settings',
            source: 'saved',
            savedAt: settingsRes.savedAt,
            nodeCount: Object.keys(scene.nodes).length,
            building: head.building,
            revision: head.versionNumber,
            sceneBaseRevision: settingsRes.baseRevision,
            canonicalHash: head.canonicalHash,
            geometryHash: head.geometryHash,
            sceneSettings: analysis.sceneSettings,
            idempotentReplay: false,
            ...truth,
          });
        } catch (err) {
          if (err instanceof RevisionConflictError) {
            sendRevisionConflict(response, sendJson, err);
            return true;
          }
          sendJson(response, 500, {
            error: {
              code: 'PERSISTENCE_FAILED',
              message: err instanceof Error ? err.message : 'Failed to persist Pascal scene settings.',
            },
          });
        }
        return true;
      }

      // Geometric change: mark compliance stale and commit canonical + scene atomically
      const buildingForCommit = markComplianceStaleIfAssessed({
        ...analysis.building,
        metadata: {
          ...analysis.building.metadata,
          sceneSettings: analysis.sceneSettings,
        } as any,
      });

      try {
        const commitRes = await repo.commitProjectRevision(projectId, {
          building: buildingForCommit,
          expectedBaseRevision,
          source: requestedMode,
          idempotencyKey,
          lockedRoomIds: head.lockedRoomIds,
          scene: attachSceneSettingsToScene(scene, analysis.sceneSettings),
          sceneWarnings: [],
          sceneSettings: analysis.sceneSettings,
          lastModifiedBy: body?.lastModifiedBy ?? '3d',
        });

        registerProjectBuilding(projectId, commitRes.building);
        const truth = extractTruthfulProjectStatus(commitRes.building);
        sendJson(response, 200, {
          success: true,
          kind: 'architectural',
          source: 'saved',
          savedAt: commitRes.sceneSavedAt ?? commitRes.building.updatedAt,
          nodeCount: Object.keys(scene.nodes).length,
          building: commitRes.building,
          revision: commitRes.versionNumber,
          baseRevision: commitRes.baseVersionNumber,
          sceneBaseRevision: commitRes.versionNumber,
          canonicalHash: commitRes.canonicalHash,
          geometryHash: commitRes.geometryHash,
          sceneSettings: analysis.sceneSettings,
          idempotentReplay: commitRes.idempotentReplay,
          ...truth,
        });
      } catch (err) {
        if (err instanceof RevisionConflictError) {
          sendRevisionConflict(response, sendJson, err);
          return true;
        }
        sendJson(response, 500, {
          error: {
            code: 'PERSISTENCE_FAILED',
            message: err instanceof Error ? err.message : 'Failed to persist canonical 3D edit.',
          },
        });
      }
      return true;
    }

    sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Only GET and PUT are supported on this endpoint.' } });
    return true;
  }

  // Match: POST /api/projects/:projectId/interior/auto-optimize
  const optMatch = pathname.match(/^\/api\/projects\/([^/]+)\/interior\/auto-optimize$/);
  if (optMatch) {
    const projectId = decodeURIComponent(optMatch[1]!);
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for interior optimization.' } });
      return true;
    }

    let body: any = null;
    try {
      const raw = await readBody(request);
      body = raw.trim() ? JSON.parse(raw) : {};
    } catch {
      body = {};
    }

    const head = await repo.getProjectSnapshot(projectId, undefined, true);
    const expectedBaseRevision = parseExpectedBaseRevision(body);
    if (head) {
      if (expectedBaseRevision === undefined) {
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            code: 'MISSING_BASE_REVISION',
            projectId,
            expectedBaseRevision: -1,
            currentRevision: head.versionNumber,
            currentHash: head.canonicalHash,
            currentBuilding: head.building,
          }),
        );
        return true;
      }
      if (expectedBaseRevision !== head.versionNumber) {
        sendRevisionConflict(
          response,
          sendJson,
          new RevisionConflictError({
            projectId,
            expectedBaseRevision,
            currentRevision: head.versionNumber,
            currentHash: head.canonicalHash,
            currentBuilding: head.building,
          }),
        );
        return true;
      }
    }

    const baseBuilding = body?.building || head?.building || null;
    if (!baseBuilding) {
      sendJson(response, 404, { error: { code: 'PROJECT_NOT_FOUND', message: `No building found for project ${projectId}` } });
      return true;
    }

    const opt = optimizeInteriorLayout(baseBuilding, {
      floorId: typeof body?.floorId === 'string' ? body.floorId : undefined,
      roomId: typeof body?.roomId === 'string' ? body.roomId : undefined,
      harmonizeMaterials: body?.harmonizeMaterials !== false,
    });
    const updatedBuilding = markComplianceStaleIfAssessed(opt.building);
    const { scene, warnings } = canonicalToPascal(updatedBuilding);

    try {
      const commitRes = await repo.commitProjectRevision(projectId, {
        building: updatedBuilding,
        expectedBaseRevision,
        source: 'interior_optimize',
        idempotencyKey: typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
        scene,
        sceneWarnings: [...warnings],
        lastModifiedBy: 'interior_optimize',
      });
      registerProjectBuilding(projectId, commitRes.building);
      const truth = extractTruthfulProjectStatus(commitRes.building);

      sendJson(response, 200, {
        success: true,
        building: commitRes.building,
        revision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        scene,
        sceneBaseRevision: commitRes.versionNumber,
        warnings,
        metricsBefore: opt.metricsBefore,
        metricsAfter: opt.metricsAfter,
        itemsAligned: opt.itemsAligned,
        roomsOptimized: opt.roomsOptimized,
        summary: opt.summary,
        ...truth,
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        sendRevisionConflict(response, sendJson, err);
        return true;
      }
      sendJson(response, 500, {
        error: {
          code: 'PERSISTENCE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to persist interior optimization.',
        },
      });
    }
    return true;
  }

  return false;
}
