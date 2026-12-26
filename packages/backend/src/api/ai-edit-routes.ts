import type { IncomingMessage, ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { Building } from '@ai-floor-planner/core';
import {
  canonicalToArchLang,
  canonicalToPascal,
  archLangToCanonicalPatch,
  pascalToCanonicalPatch,
  type PascalScene,
} from '@ai-floor-planner/interop';
import {
  ArchLangAIEditor,
  PascalAIEditor,
} from '@ai-floor-planner/ai-orchestration';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { getStoredProjectBuilding, registerProjectBuilding, getSceneFilePath } from './pascal-scene-routes.js';
import { RevisionConflictError } from '../persistence/project-repository.js';
import { extractTruthfulProjectStatus, markComplianceStaleIfAssessed } from '../services/project-status.js';
import type { ServerDeps } from '../server.js';

function parseExpectedBaseRevision(body: any): number | undefined {
  const raw = body?.expectedBaseRevision ?? body?.baseRevision;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

function sendAiConflict(
  response: ServerResponse,
  sendJson: (res: ServerResponse, status: number, json: unknown) => void,
  err: RevisionConflictError,
): void {
  sendJson(response, 409, {
    error: { code: err.code, message: err.message },
    expectedBaseRevision: err.expectedBaseRevision,
    currentRevision: err.currentRevision,
    currentHash: err.currentHash,
    currentBuilding: err.currentBuilding,
  });
}

function ensureDirectoryExistence(filePath: string): void {
  const dirname = path.dirname(filePath);
  if (!fs.existsSync(dirname)) {
    fs.mkdirSync(dirname, { recursive: true });
  }
}

function resolveBuildingForProject(projectId: string, explicitBuilding?: Building): Building {
  if (explicitBuilding && Array.isArray(explicitBuilding.floors) && explicitBuilding.floors.length > 0) {
    return explicitBuilding;
  }
  const stored = getStoredProjectBuilding(projectId);
  if (stored) return stored;
  if (projectId.includes('test') || projectId === 'proj-demo-canonical' || projectId === 'proj-1') {
    return { ...createMockCanonicalBuilding(), projectId };
  }
  return { ...createMockCanonicalBuilding(), projectId };
}

/**
 * Handles AI natural-language editing routes:
 * - POST /api/projects/:projectId/ai-edit/2d
 * - POST /api/projects/:projectId/ai-edit/3d
 */
export async function handleAiEditRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  readBody: (req: IncomingMessage) => Promise<string>,
  sendJson: (res: ServerResponse, status: number, json: unknown) => void,
  _corsHeaders: Record<string, string>,
  deps?: ServerDeps
): Promise<boolean> {
  const method = request.method ?? 'GET';
  const pathname = url.pathname;

  // 1. Match: POST /api/projects/:projectId/ai-edit/2d
  const match2d = pathname.match(/^\/api(?:\/v1)?\/projects\/([^/]+)\/ai-edit\/2d$/);
  if (match2d) {
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for 2D AI editing.' } });
      return true;
    }

    const projectId = decodeURIComponent(match2d[1]!);
    let body: any = {};
    try {
      const raw = await readBody(request);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('payload too large') || err?.message?.toLowerCase().includes('too large')) {
        sendJson(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } });
        return true;
      }
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
      return true;
    }

    const prompt = body.prompt;
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      sendJson(response, 400, {
        error: { code: 'MISSING_PROMPT', message: 'A non-empty prompt is required for AI editing.' },
      });
      return true;
    }

    // A reversible sheet preview must never advance the saved project revision.
    const previewOnly = body.previewOnly === true;
    const head = !previewOnly && deps?.repository ? await deps.repository.getProjectSnapshot(projectId, undefined, true) : null;
    const expectedBaseRevision = parseExpectedBaseRevision(body);
    if (head) {
      if (expectedBaseRevision === undefined) {
        sendAiConflict(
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
        sendAiConflict(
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

    const building: Building | null = head?.building ?? body.building ?? getStoredProjectBuilding(projectId);
    if (!building || !Array.isArray(building.floors) || !building.floors.length) {
      sendJson(response, 400, { error: { code: 'MISSING_BUILDING', message: 'A project building is required for editing.' } });
      return true;
    }
    const floorId = body.floorId || building.floors[0]?.id || 'floor-0';
    if (!building.floors.some(floor => floor.id === floorId)) {
      sendJson(response, 404, { error: { code: 'FLOOR_NOT_FOUND', message: 'The requested floor does not exist.' } });
      return true;
    }

    // Apply against the canonical base. Only a preview can build on an unsaved DSL.
    let currentDsl = previewOnly ? body.currentDsl : undefined;
    if (!currentDsl || typeof currentDsl !== 'string') {
      try {
        currentDsl = canonicalToArchLang(building, floorId, {
          lockedRoomIds: body.lockedRoomIds,
        });
      } catch (err: any) {
        sendJson(response, 400, {
          error: { code: 'DSL_GENERATION_FAILED', message: err.message ?? String(err) },
        });
        return true;
      }
    }

    const editor = new ArchLangAIEditor({ provider: deps?.gemini });

    try {
      const result = await editor.editFloorPlan({
        currentDsl,
        prompt: prompt.trim(),
        lockedRoomIds: body.lockedRoomIds ?? [],
        floorId,
        maxRetries: body.maxRetries ?? 3,
      });

      if (result.status === 'applied' && !previewOnly) {
        try {
          const patched = archLangToCanonicalPatch(result.dslSource, floorId, building);
          const updatedBuilding = markComplianceStaleIfAssessed(patched);
          const { scene: updatedPascalScene } = canonicalToPascal(updatedBuilding);
          if (deps?.repository) {
            const commitRes = await deps.repository.commitProjectRevision(projectId, {
              building: updatedBuilding,
              expectedBaseRevision,
              source: 'ai_edit',
              idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
              lockedRoomIds: Array.isArray(body.lockedRoomIds) ? body.lockedRoomIds : undefined,
              scene: updatedPascalScene,
              lastModifiedBy: 'ai_edit',
            });
            registerProjectBuilding(projectId, commitRes.building);
            const truth = extractTruthfulProjectStatus(commitRes.building);
            sendJson(response, 200, {
              ...result, building: commitRes.building, revision: commitRes.versionNumber,
              canonicalHash: commitRes.canonicalHash, geometryHash: commitRes.geometryHash,
              complianceScore: truth.complianceScore, complianceStatus: truth.complianceStatus,
              pascalScene: updatedPascalScene, sceneBaseRevision: commitRes.versionNumber,
            });
          } else {
            registerProjectBuilding(projectId, updatedBuilding);
            const truth = extractTruthfulProjectStatus(updatedBuilding);
            sendJson(response, 200, {
              ...result, building: updatedBuilding, revision: updatedBuilding.version,
              complianceScore: truth.complianceScore, complianceStatus: truth.complianceStatus,
              pascalScene: updatedPascalScene, sceneBaseRevision: updatedBuilding.version,
            });
          }
          return true;
        } catch (syncErr) {
          if (syncErr instanceof RevisionConflictError) {
            sendAiConflict(response, sendJson, syncErr);
            return true;
          }
          throw syncErr;
        }
      }

      sendJson(response, 200, result);
    } catch (err: any) {
      sendJson(response, 500, {
        error: { code: 'AI_EDIT_2D_FAILED', message: err.message ?? String(err) },
      });
    }
    return true;
  }

  // 2. Match: POST /api/projects/:projectId/ai-edit/3d
  const match3d = pathname.match(/^\/api(?:\/v1)?\/projects\/([^/]+)\/ai-edit\/3d$/);
  if (match3d) {
    if (method !== 'POST') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for 3D AI editing.' } });
      return true;
    }

    const projectId = decodeURIComponent(match3d[1]!);
    let body: any = {};
    try {
      const raw = await readBody(request);
      body = raw.length > 0 ? JSON.parse(raw) : {};
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('payload too large') || err?.message?.toLowerCase().includes('too large')) {
        sendJson(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: err.message } });
        return true;
      }
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
      return true;
    }

    const prompt = body.prompt;
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      sendJson(response, 400, {
        error: { code: 'MISSING_PROMPT', message: 'A non-empty prompt is required for 3D AI editing.' },
      });
      return true;
    }

    const head = deps?.repository ? await deps.repository.getProjectSnapshot(projectId, undefined, true) : null;
    const expectedBaseRevision = parseExpectedBaseRevision(body);
    if (head) {
      if (expectedBaseRevision === undefined) {
        sendAiConflict(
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
        sendAiConflict(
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

    const building = resolveBuildingForProject(projectId, body.building ?? head?.building);
    let scene: PascalScene = body.scene;
    const sceneFilePath = getSceneFilePath(projectId);

    if (!scene) {
      if (deps?.repository) {
        const storedScene = await deps.repository.getPascalScene(projectId);
        if (storedScene?.scene?.nodes) {
          scene = storedScene.scene as PascalScene;
        }
      }
      // Check saved scene first
      if (!scene && fs.existsSync(sceneFilePath)) {
        try {
          const raw = fs.readFileSync(sceneFilePath, 'utf8');
          const parsed = JSON.parse(raw);
          if (parsed && parsed.scene && parsed.scene.nodes) {
            scene = parsed.scene;
          }
        } catch {
          // fall through
        }
      }

      // Generate from canonical building if no saved scene
      if (!scene) {
        const { scene: genScene } = canonicalToPascal(building);
        scene = genScene;
      }
    }

    const editor = new PascalAIEditor({ provider: deps?.gemini });

    try {
      const result = await editor.editPascalScene({
        scene,
        prompt: prompt.trim(),
        maxAttempts: body.maxAttempts ?? 2,
      });

      if (result.status === 'applied' && result.scene) {
        try {
          const patched = pascalToCanonicalPatch(result.scene, building);
          const updatedBuilding = markComplianceStaleIfAssessed(patched);
          if (deps?.repository) {
            const commitRes = await deps.repository.commitProjectRevision(projectId, {
              building: updatedBuilding,
              expectedBaseRevision,
              source: 'ai_edit',
              idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
              scene: result.scene as any,
              lastModifiedBy: 'ai-editor',
            });
            registerProjectBuilding(projectId, commitRes.building);
            const truth = extractTruthfulProjectStatus(commitRes.building);
            (result as any).building = commitRes.building;
            (result as any).revision = commitRes.versionNumber;
            (result as any).canonicalHash = commitRes.canonicalHash;
            (result as any).geometryHash = commitRes.geometryHash;
            (result as any).sceneBaseRevision = commitRes.versionNumber;
            (result as any).complianceScore = truth.complianceScore;
            (result as any).complianceStatus = truth.complianceStatus;
          } else {
            ensureDirectoryExistence(sceneFilePath);
            fs.writeFileSync(
              sceneFilePath,
              JSON.stringify(
                {
                  projectId,
                  scene: result.scene,
                  savedAt: new Date().toISOString(),
                  lastModifiedBy: 'ai-editor',
                },
                null,
                2
              ),
              'utf8'
            );
            const nextBuilding: Building = {
              ...updatedBuilding,
              version: (building.version || 1) + 1,
              updatedAt: new Date().toISOString(),
            };
            registerProjectBuilding(projectId, nextBuilding);
            const truth = extractTruthfulProjectStatus(nextBuilding);
            (result as any).building = nextBuilding;
            (result as any).revision = nextBuilding.version;
            (result as any).complianceScore = truth.complianceScore;
            (result as any).complianceStatus = truth.complianceStatus;
          }
        } catch (syncErr) {
          if (syncErr instanceof RevisionConflictError) {
            sendAiConflict(response, sendJson, syncErr);
            return true;
          }
          console.warn('Could not back-patch 3D AI edit to canonical building:', syncErr);
        }
      }

      sendJson(response, 200, result);
    } catch (err: any) {
      sendJson(response, 500, {
        error: { code: 'AI_EDIT_3D_FAILED', message: err.message ?? String(err) },
      });
    }
    return true;
  }

  return false;
}
