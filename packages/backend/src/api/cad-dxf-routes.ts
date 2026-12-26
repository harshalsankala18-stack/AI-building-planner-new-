import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import {
  canonicalToDxf,
  inspectDxf,
  structuralDetailingToDxf,
} from '@ai-floor-planner/interop/dxf';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
  scoreStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import type { ProjectRepository } from '../persistence/project-repository.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';
import { canonicalRevisionHash } from '../services/geometry-report.js';
import { sessionForRequest } from './auth-routes.js';
import { getStoredProjectBuilding } from './pascal-scene-routes.js';

const MAX_DXF_BYTES = 15 * 1024 * 1024;

export async function handleCadDxfRoute(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  readBody: (req: IncomingMessage, limit: number) => Promise<string>,
  send: (res: ServerResponse, status: number, json: unknown) => void,
  repository: ProjectRepository,
  storage: ObjectStorageAdapter,
) {
  const match = /^\/api\/projects\/([^/]+)\/cad-dxf\/([^/]+)$/.exec(
    url.pathname,
  );
  if (!match) return false;
  const error = (status: number, code: string, message: string) => {
    send(response, status, { error: { code, message } });
    return true;
  };
  const session = sessionForRequest(request);
  if (!session)
    return error(401, 'SESSION_REQUIRED', 'Sign in to edit CAD drawings.');
  if (!['GET', 'PUT', 'DELETE'].includes(request.method ?? ''))
    return error(405, 'METHOD_NOT_ALLOWED', 'Use GET, PUT or DELETE.');
  const projectId = match[1]!;
  if (!/^[\w-]+$/.test(projectId))
    return error(400, 'INVALID_PROJECT', 'Invalid project ID.');
  let floorId: string;
  try {
    floorId = decodeURIComponent(match[2]!);
  } catch {
    return error(400, 'INVALID_FLOOR', 'Invalid floor ID.');
  }
  const demo = [
    'proj-demo-canonical',
    'proj-canonical-30x50-2bhk',
    'proj-1',
  ].includes(projectId);
  const building =
    (await repository.getProjectSnapshot(projectId, undefined, !demo))?.building ??
    getStoredProjectBuilding(projectId);
  const expected = url.searchParams.get('expectedVersion');
  if (building && expected !== null && expected !== String(building.version)) {
    return error(409, 'STALE_REVISION', 'The saved drawing revision changed. Refresh the project to open CAD.');
  }
  const isStructuralSheet = floorId === 'STRUCTURAL_DETAILING';
  const floor = isStructuralSheet
    ? building?.floors[0]
    : building?.floors.find((f) => f.id === floorId);
  if (!building || !floor)
    return error(
      404,
      'FLOOR_NOT_FOUND',
      'The project or floor does not exist.',
    );
  // Demo repositories reconstruct timestamps on read. Content and version identify the revision.
  const revision = canonicalRevisionHash({
    ...building,
    createdAt: '',
    updatedAt: '',
  });
  const filename =
    (building.name + '-' + (isStructuralSheet ? 'Structural_Detailing' : floor.name)).replace(/[^\w.-]+/g, '_') + '.dxf';
  const id = createHash('sha256')
    .update(JSON.stringify([session.user.id, projectId, floorId, revision]))
    .digest('hex');
  const key = 'private-cad/' + id + '.json';
  if (request.method === 'PUT') {
    const raw = await readBody(request, MAX_DXF_BYTES * 2 + 1024);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return error(400, 'INVALID_JSON', 'Invalid JSON body.');
    }
    if (typeof body?.dxfText !== 'string')
      return error(400, 'INVALID_DXF', 'DXF text is required.');
    if (body.baseRevision !== revision)
      return error(
        409,
        'STALE_REVISION',
        'The canonical floor has changed. Load its current revision.',
      );
    if (Buffer.byteLength(body.dxfText) > MAX_DXF_BYTES)
      return error(413, 'DXF_TOO_LARGE', 'Maximum drawing size is 15 MiB.');
    let counts;
    try {
      counts = inspectDxf(body.dxfText);
    } catch {
      return error(400, 'INVALID_DXF', 'Invalid ASCII DXF sections or EOF.');
    }
    const metadata = {
      floorId,
      revision,
      source: 'saved-cad',
      filename,
      updatedAt: new Date().toISOString(),
      ...counts,
    };
    await storage.putObject({
      key,
      body: JSON.stringify({ ...metadata, dxfText: body.dxfText }),
      contentType: 'application/json',
    });
    send(response, 200, metadata);
  } else if (request.method === 'DELETE') {
    await storage.deleteObject(key);
    send(response, 200, { floorId, revision, cleared: true });
  } else {
    const saved =
      url.searchParams.get('fresh') === 'true'
        ? null
        : await storage.getObject(key);
    let generated: ReturnType<typeof canonicalToDxf> | null = null;
    if (!saved) {
      if (isStructuralSheet) {
        const derived = buildingToFrame(building, {});
        const analysis = await analyzeFrame(derived.frame, 'auto');
        const evaluation = evaluateStructuralDesign(derived, analysis);
        const rating = scoreStructuralDesign(evaluation, building);
        generated = structuralDetailingToDxf(building, {
          ...evaluation,
          shearWallSegments: derived.shearWalls,
          structuralRating: rating,
        });
      } else {
        generated = canonicalToDxf(building, floorId);
      }
    }
    send(
      response,
      200,
      saved
        ? JSON.parse(saved.toString('utf8'))
        : {
            floorId,
            revision,
            source: isStructuralSheet ? 'structural-detailing' : 'generated-from-2d',
            filename,
            updatedAt: building.updatedAt,
            ...generated!,
          },
    );
  }
  return true;
}
