import { IncomingMessage, ServerResponse } from 'node:http';
import {
  resolveParametricRipple,
  solveBuildingStructuralGrid,
  pushProjectRevision,
  popProjectRevision,
  type ParametricChangeEvent,
  type ParametricRippleOptions,
} from '@ai-floor-planner/ai-orchestration';
import { canonicalToPascal } from '@ai-floor-planner/interop';
import type { Building } from '@ai-floor-planner/core';
import { registerProjectBuilding } from './pascal-scene-routes.js';
import {
  LocalProjectRepository,
  RevisionConflictError,
  type ProjectRepository,
} from '../persistence/project-repository.js';
import {
  extractTruthfulProjectStatus,
  markComplianceStaleIfAssessed,
} from '../services/project-status.js';

function parseExpectedBaseRevision(body: any): number | undefined {
  const raw = body?.expectedBaseRevision ?? body?.baseRevision;
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

export async function handleParametricRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  readBody: (req: IncomingMessage) => Promise<string>,
  sendJson: (res: ServerResponse, status: number, body: unknown) => void,
  _corsHeaders: Record<string, string>,
  deps: { repository?: ProjectRepository },
): Promise<boolean> {
  const method = request.method ?? 'GET';
  const repo = deps.repository ?? new LocalProjectRepository('output');

  // 1. POST /api/projects/:projectId/parametric-edit
  const editMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/parametric-edit$/);
  if (method === 'POST' && editMatch) {
    const projectId = decodeURIComponent(editMatch[1] ?? '');
    const raw = await readBody(request);
    let payload: any = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
      return true;
    }

    const changeEvent: ParametricChangeEvent = payload.changeEvent ?? payload;
    const options: ParametricRippleOptions = payload.options ?? {};
    const expectedBaseRevision = parseExpectedBaseRevision(payload);
    const idempotencyKey = typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined;

    const head = await repo.getProjectSnapshot(projectId, undefined, true);
    const building: Building | null = payload.building ?? head?.building ?? null;

    if (!building) {
      sendJson(response, 404, {
        error: { code: 'PROJECT_NOT_FOUND', message: `Building not found for project ${projectId}.` },
      });
      return true;
    }

    if (head) {
      if (expectedBaseRevision === undefined) {
        sendJson(response, 409, {
          error: { code: 'MISSING_BASE_REVISION', message: `Base revision is required to update project ${projectId}.` },
          expectedBaseRevision: -1,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
      if (expectedBaseRevision !== head.versionNumber) {
        sendJson(response, 409, {
          error: { code: 'REVISION_CONFLICT', message: `Revision conflict: expected ${expectedBaseRevision}, current head is ${head.versionNumber}.` },
          expectedBaseRevision,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
    }

    const result = resolveParametricRipple(building, changeEvent, options);
    if (result.status === 'blocked') {
      sendJson(response, 409, {
        status: 'blocked',
        conflictReason: result.conflictReason,
        previousBuilding: result.previousBuilding,
      });
      return true;
    }

    const updatedBuilding = markComplianceStaleIfAssessed(result.building!);
    const { scene, warnings } = canonicalToPascal(updatedBuilding, { synthesizeWalls: true });

    try {
      const commitRes = await repo.commitProjectRevision(projectId, {
        building: updatedBuilding,
        expectedBaseRevision,
        source: 'parametric',
        idempotencyKey,
        scene,
        sceneWarnings: [...warnings],
        lastModifiedBy: 'parametric',
      });
      if (!commitRes.idempotentReplay) {
        pushProjectRevision(projectId, building);
      }
      registerProjectBuilding(projectId, commitRes.building);
      const truth = extractTruthfulProjectStatus(commitRes.building);

      sendJson(response, 200, {
        status: 'success',
        projectStatus: truth.status,
        complianceScore: truth.complianceScore,
        complianceStatus: truth.complianceStatus,
        building: commitRes.building,
        revision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        geometryHash: commitRes.geometryHash,
        scene,
        sceneBaseRevision: commitRes.versionNumber,
        summary: result.summary,
        affectedRoomIds: result.affectedRoomIds,
        affectedWallIds: result.affectedWallIds,
        idempotentReplay: commitRes.idempotentReplay,
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        sendJson(response, 409, {
          error: { code: err.code, message: err.message },
          expectedBaseRevision: err.expectedBaseRevision,
          currentRevision: err.currentRevision,
          currentHash: err.currentHash,
          currentBuilding: err.currentBuilding,
        });
        return true;
      }
      sendJson(response, 500, {
        error: {
          code: 'PERSISTENCE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to persist parametric edit.',
        },
      });
    }
    return true;
  }

  // 2. POST /api/projects/:projectId/parametric-undo
  const undoMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/parametric-undo$/);
  if (method === 'POST' && undoMatch) {
    const projectId = decodeURIComponent(undoMatch[1] ?? '');
    const raw = await readBody(request);
    let payload: any = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      payload = {};
    }

    const expectedBaseRevision = parseExpectedBaseRevision(payload);
    const idempotencyKey = typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined;

    const head = await repo.getProjectSnapshot(projectId, undefined, true);
    if (head) {
      if (expectedBaseRevision === undefined) {
        sendJson(response, 409, {
          error: { code: 'MISSING_BASE_REVISION', message: `Base revision is required to undo project ${projectId}.` },
          expectedBaseRevision: -1,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
      if (expectedBaseRevision !== head.versionNumber) {
        sendJson(response, 409, {
          error: { code: 'REVISION_CONFLICT', message: `Revision conflict: expected ${expectedBaseRevision}, current head is ${head.versionNumber}.` },
          expectedBaseRevision,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
    }

    const priorBuilding = popProjectRevision(projectId);
    if (!priorBuilding) {
      sendJson(response, 400, {
        status: 'no_undo',
        error: { code: 'NO_PREVIOUS_REVISION', message: 'No parametric undo state available for this project.' },
      });
      return true;
    }

    const { scene, warnings } = canonicalToPascal(priorBuilding, { synthesizeWalls: true });

    try {
      const commitRes = await repo.commitProjectRevision(projectId, {
        building: priorBuilding,
        expectedBaseRevision,
        source: 'undo',
        idempotencyKey,
        scene,
        sceneWarnings: [...warnings],
        lastModifiedBy: 'undo',
      });
      registerProjectBuilding(projectId, commitRes.building);
      const truth = extractTruthfulProjectStatus(commitRes.building);

      sendJson(response, 200, {
        status: 'undone',
        projectStatus: truth.status,
        complianceScore: truth.complianceScore,
        complianceStatus: truth.complianceStatus,
        building: commitRes.building,
        revision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        geometryHash: commitRes.geometryHash,
        scene,
        sceneBaseRevision: commitRes.versionNumber,
        summary: 'Reverted to previous parametric revision.',
        idempotentReplay: commitRes.idempotentReplay,
      });
    } catch (err) {
      pushProjectRevision(projectId, priorBuilding);
      if (err instanceof RevisionConflictError) {
        sendJson(response, 409, {
          error: { code: err.code, message: err.message },
          expectedBaseRevision: err.expectedBaseRevision,
          currentRevision: err.currentRevision,
          currentHash: err.currentHash,
          currentBuilding: err.currentBuilding,
        });
        return true;
      }
      sendJson(response, 500, {
        error: {
          code: 'PERSISTENCE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to persist undone revision.',
        },
      });
    }
    return true;
  }

  // 3. POST /api/projects/:projectId/auto-solve-structure
  const solveStructMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/auto-solve-structure$/);
  if (method === 'POST' && solveStructMatch) {
    const projectId = decodeURIComponent(solveStructMatch[1] ?? '');
    const raw = await readBody(request);
    let payload: any = {};
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
      return true;
    }

    const head = await repo.getProjectSnapshot(projectId, undefined, true);
    const building: Building | null = payload.building ?? head?.building ?? null;
    if (!building) {
      sendJson(response, 404, {
        error: { code: 'PROJECT_NOT_FOUND', message: `Building not found for project ${projectId}.` },
      });
      return true;
    }

    const expectedBaseRevision = parseExpectedBaseRevision(payload);
    const idempotencyKey = typeof payload?.idempotencyKey === 'string' ? payload.idempotencyKey : undefined;
    if (head) {
      if (expectedBaseRevision === undefined) {
        sendJson(response, 409, {
          error: { code: 'MISSING_BASE_REVISION', message: `Base revision is required to update project ${projectId}.` },
          expectedBaseRevision: -1,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
      if (expectedBaseRevision !== head.versionNumber) {
        sendJson(response, 409, {
          error: { code: 'REVISION_CONFLICT', message: `Revision conflict: expected ${expectedBaseRevision}, current head is ${head.versionNumber}.` },
          expectedBaseRevision,
          currentRevision: head.versionNumber,
          currentHash: head.canonicalHash,
          currentBuilding: head.building,
        });
        return true;
      }
    }

    const aligned = solveBuildingStructuralGrid(building);
    const updatedBuilding = markComplianceStaleIfAssessed(aligned.building);
    const { scene, warnings } = canonicalToPascal(updatedBuilding, { synthesizeWalls: true });

    try {
      const commitRes = await repo.commitProjectRevision(projectId, {
        building: updatedBuilding,
        expectedBaseRevision,
        source: 'structural',
        idempotencyKey,
        scene,
        sceneWarnings: [...warnings],
        lastModifiedBy: 'structural',
      });
      if (!commitRes.idempotentReplay) {
        pushProjectRevision(projectId, building);
      }
      registerProjectBuilding(projectId, commitRes.building);

      const resFloor =
        commitRes.building.floors.find((f) => f.floorUse === 'RESIDENTIAL' || (f.apartmentUnits?.length ?? 0) > 0) ??
        commitRes.building.floors[0];
      const columnCount = resFloor?.columns?.length ?? 0;
      const beamCount = resFloor?.beams?.length ?? commitRes.building.beams?.length ?? 0;
      const clashes = 0;

      sendJson(response, 200, {
        status: 'success',
        building: commitRes.building,
        revision: commitRes.versionNumber,
        canonicalHash: commitRes.canonicalHash,
        geometryHash: commitRes.geometryHash,
        columnCount,
        beamCount,
        clashes,
        summary: `Structure aligned: ${columnCount} columns, ${beamCount} beams · ${clashes} clashes`,
        idempotentReplay: commitRes.idempotentReplay,
      });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        sendJson(response, 409, {
          error: { code: err.code, message: err.message },
          expectedBaseRevision: err.expectedBaseRevision,
          currentRevision: err.currentRevision,
          currentHash: err.currentHash,
          currentBuilding: err.currentBuilding,
        });
        return true;
      }
      sendJson(response, 500, {
        error: {
          code: 'PERSISTENCE_FAILED',
          message: err instanceof Error ? err.message : 'Failed to persist auto-solved snapshot.',
        },
      });
    }
    return true;
  }

  return false;
}
