import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  BimSidecarError,
  buildFederatedBimModel,
  compileIfcToFragments,
  exportClashesToBcfZip,
  exportCobie19Workbook,
  orchestrateBimCopilot,
  parseExternalIfc,
  runIfcDiffNative,
  runIfcTesterIds,
  validateIfc4Layers,
  type BimCurrencyCode,
  type BimFederatedModel,
  type IndianCodeRegime,
} from '@ai-floor-planner/bim-engine';
import { canonicalBuildingHash, hasDeferredApartmentFrame, stableValueHash, type Building } from '@ai-floor-planner/core';
import { architectureGeometryHash, type BuildingToFrameOptions } from '@ai-floor-planner/structural-engine';
import { renderBimCoordinationPdf } from '../services/bim-coordination-pdf.js';
import type { ProjectRepository } from '../persistence/project-repository.js';
import type { ObjectStorageAdapter } from '../storage/object-storage.js';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding, registerProjectBuilding } from './pascal-scene-routes.js';

type SendJson = (response: ServerResponse, status: number, payload: unknown) => void;

interface CachedBimEntry {
  revision: string;
  revisionId: string;
  architectureGeometryHash: string;
  rerouted: boolean;
  currency: BimCurrencyCode;
  codeRegime: IndianCodeRegime;
  model: BimFederatedModel;
  fragBytes?: Buffer;
  fragMeta?: {
    compressedByteLength: number;
    rawByteLength: number;
    compressionRatio: number;
    guidCount: number;
    categoryCount: number;
    representationCount: number;
    sampleCount: number;
  };
}

const safeFileSlug = (name: string) =>
  (name || 'project')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'project';

function serializeCompactBimResponse(model: BimFederatedModel, sourceRevisionHash: string) {
  const { ifcStepContent, structuralEvaluation: _structuralEvaluation, ...rest } = model;
  return {
    ...rest,
    sourceRevisionHash,
    ifcByteLength: Buffer.byteLength(ifcStepContent, 'utf8'),
  };
}

/**
 * OpenBIM IFC4 & 3D MEP Coordination Routes (Phase 1 + Phase 2 Native IfcOpenShell Sidecar):
 * - POST /api/projects/:id/bim/build
 * - POST /api/projects/:id/bim/auto-reroute
 * - POST /api/projects/:id/bim/import-ifc
 * - POST /api/projects/:id/bim/diff
 * - GET  /api/projects/:id/bim/export.ifc
 * - GET  /api/projects/:id/bim/clashes.bcfzip (BCF 3.0)
 * - GET  /api/projects/:id/bim/boq-5d.csv
 * - GET  /api/projects/:id/bim/cobie.csv
 * - GET  /api/projects/:id/bim/cobie-2-4.xlsx (IfcFM 19-sheet COBie 2.4)
 * - GET  /api/projects/:id/bim/ids-audit.json (?format=xml for XSD-valid IDS 1.0)
 * - GET  /api/projects/:id/bim/validate.json (4-layer validation)
 * - GET  /api/projects/:id/bim/report.pdf
 */
export function createBimMepRoutes() {
  const cache = new Map<string, CachedBimEntry>();
  const previousCache = new Map<string, CachedBimEntry>();

  const setCache = (key: string, entry: CachedBimEntry) => {
    const prev = cache.get(key);
    if (prev && (prev.revisionId !== entry.revisionId || prev.revision !== entry.revision)) {
      previousCache.delete(key);
      previousCache.set(key, prev);
      if (previousCache.size > 16) {
        const oldestPrev = previousCache.keys().next().value;
        if (oldestPrev) previousCache.delete(oldestPrev);
      }
    }
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > 16) {
      const oldest = cache.keys().next().value;
      if (oldest) cache.delete(oldest);
    }
  };

  async function handleBimMepRoute(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    readBody: (request: IncomingMessage) => Promise<string>,
    sendJson: SendJson,
    cors: Record<string, string>,
    repository: ProjectRepository,
    _storage?: ObjectStorageAdapter,
  ): Promise<boolean> {
    const match =
      /^\/api\/projects\/([^/]+)\/bim\/(build|auto-reroute|import-ifc|diff|copilot|mcp-tools|model\.frag|export\.ifc|clashes\.bcfzip|boq-5d\.csv|cobie\.csv|cobie-2-4\.xlsx|ids-audit\.json|validate\.json|report\.pdf)$/.exec(
        url.pathname,
      );
    if (!match) return false;

    const [, encodedId, action] = match;
    const projectId = decodeURIComponent(encodedId!);
    const reply = (status: number, code: string, message: string) =>
      sendJson(response, status, { error: { code, message } });

    const postActions = new Set(['build', 'auto-reroute', 'import-ifc', 'diff', 'copilot']);
    const expectedMethod = postActions.has(action!) ? 'POST' : 'GET';
    if (request.method !== expectedMethod) {
      reply(405, 'METHOD_NOT_ALLOWED', `Use ${expectedMethod} for this BIM endpoint.`);
      return true;
    }

    const session = sessionForRequest(request);
    if (!session) {
      reply(401, 'SESSION_REQUIRED', 'Sign in to access OpenBIM & 3D MEP coordination.');
      return true;
    }

    let payload: {
      building?: Building;
      currency?: BimCurrencyCode;
      codeRegime?: IndianCodeRegime;
      rerouteClashes?: boolean;
      forceRebuild?: boolean;
      useIfcOpenShell?: boolean;
      structuralInput?: Partial<BuildingToFrameOptions>;
      fileName?: string;
      ifcText?: string;
      oldIfcText?: string;
      newIfcText?: string;
      question?: string;
      sandboxScript?: string;
    } = {};

    if (request.method === 'POST') {
      const raw = await readBody(request);
      if (raw.trim().length > 0) {
        try {
          payload = JSON.parse(raw);
        } catch {
          reply(400, 'INVALID_JSON', 'Provide a valid JSON request body.');
          return true;
        }
      }
    }

    if (action === 'import-ifc') {
      const ifcText = typeof payload.ifcText === 'string' ? payload.ifcText : '';
      const fileName = typeof payload.fileName === 'string' && payload.fileName.trim() ? payload.fileName.trim() : 'imported-model.ifc';
      if (!ifcText.includes('ISO-10303-21')) {
        reply(422, 'INVALID_IFC_FILE', 'Uploaded file is not a valid ISO-10303-21 STEP IFC file.');
        return true;
      }
      const imported = await parseExternalIfc(fileName, ifcText);
      sendJson(response, 200, imported);
      return true;
    }

    const snapshot = await repository.getProjectSnapshot(projectId, undefined, true);
    const current = snapshot?.building ?? getProjectBuilding(projectId, false);
    const posted = payload.building && Array.isArray(payload.building.floors) ? payload.building : undefined;
    if (posted?.projectId && posted.projectId !== projectId) {
      reply(409, 'BIM_PROJECT_MISMATCH', 'The supplied building belongs to a different project.');
      return true;
    }
    const draft = posted && (posted.projectId === projectId ? posted : { ...posted, projectId });
    if ((current && hasDeferredApartmentFrame(current)) || (draft && hasDeferredApartmentFrame(draft))) {
      reply(422, 'STRUCTURAL_DESIGN_DEFERRED', 'Select and verify a frame on this revision before coordinating structural BIM and quantities.');
      return true;
    }
    // A posted model is never a write to a saved project. Structural analysis
    // may attach a derived design; only use the authoritative copy of that field.
    const architectureHash = (source: Building) => canonicalBuildingHash({ ...source, structuralDesign: undefined });
    const conflict = () => reply(409, 'STALE_BIM_REVISION', 'The project revision changed. Refresh the saved building before coordinating BIM.');
    if (current && draft && (draft.version < current.version ||
        (snapshot && architectureHash(draft) !== architectureHash(current)))) {
      conflict();
      return true;
    }
    const building = snapshot?.building ?? draft ?? current;
    if (!building || building.projectId !== projectId) {
      reply(404, 'PROJECT_NOT_FOUND', 'The architectural project could not be found.');
      return true;
    }

    const activePrefs = building.metadata?.structuralPreferences;
    const resolvedStructuralInput = payload.structuralInput
      ? { ...(activePrefs as Record<string, unknown>), ...payload.structuralInput }
      : (activePrefs as Partial<import('@ai-floor-planner/structural-engine').BuildingToFrameOptions> | undefined);
    const sourceRevisionHash = canonicalBuildingHash(building);
    response.setHeader('X-Source-Revision-Hash', sourceRevisionHash);
    const archOnlyBuilding: Building = { ...building, structuralDesign: undefined };
    const revision = `${sourceRevisionHash}:${stableValueHash(resolvedStructuralInput ?? {})}`;
    const archGeomHash = architectureGeometryHash(archOnlyBuilding);
    const currency: BimCurrencyCode =
      payload.currency === 'USD' || url.searchParams.get('currency') === 'USD' ? 'USD' : 'INR';
    const rawRegime = payload.codeRegime ?? url.searchParams.get('codeRegime');
    const codeRegime: IndianCodeRegime = rawRegime === 'NBCS_2026' ? 'NBCS_2026' : 'NBC_2016';
    const cacheKey = `${session.token}:${projectId}:${codeRegime}`;

    // Builds can outlive a save in another tab. Keep derived sleeves and
    // quantities in the session model, never overwrite a canonical revision.
    const commitAtomicBimRevision = async (model: BimFederatedModel, rerouted: boolean): Promise<CachedBimEntry | undefined> => {
      const latest = await repository.getProjectSnapshot(projectId, undefined, true);
      const latestBuilding = latest?.building ?? getProjectBuilding(projectId, false);
      if ((snapshot && !latest) || (current && !latestBuilding) ||
          (latestBuilding && canonicalBuildingHash(latestBuilding) !== canonicalBuildingHash(current ?? building))) {
        conflict();
        return undefined;
      }
      if (!latestBuilding) registerProjectBuilding(projectId, building);
      const entry: CachedBimEntry = {
        revision,
        revisionId: model.revisionId,
        architectureGeometryHash: model.architectureGeometryHash,
        rerouted,
        currency,
        codeRegime,
        model,
      };
      // A rejected reroute is evidence only. Keep downloads, quantities and
      // subsequent builds bound to the last non-trial model.
      if (!rerouted || model.idsAudit?.coordinationReady === true) setCache(cacheKey, entry);
      return entry;
    };

    if (action === 'build' || action === 'auto-reroute') {
      const existing = cache.get(cacheKey);
      const forceRebuild = Boolean(payload.forceRebuild);
      if (
        action === 'build' &&
        !forceRebuild &&
        existing &&
        existing.revision === revision &&
        existing.rerouted &&
        existing.currency === currency &&
        existing.codeRegime === codeRegime
      ) {
        sendJson(response, 200, serializeCompactBimResponse(existing.model, sourceRevisionHash));
        return true;
      }
      const preserveReroute =
        action === 'build' &&
        !forceRebuild &&
        existing?.revision === revision &&
        existing?.rerouted === true;
      const reroute = action === 'auto-reroute' ? true : (Boolean(payload.rerouteClashes) || preserveReroute);
      const model = await buildFederatedBimModel({
        building,
        structuralInput: resolvedStructuralInput,
        currency,
        codeRegime,
        rerouteClashes: reroute,
        useIfcOpenShell: payload.useIfcOpenShell ?? true,
        structuralEvaluation:
          existing?.architectureGeometryHash === archGeomHash && existing?.revision === revision
            ? existing.model.structuralEvaluation
            : undefined,
      });
      if (!await commitAtomicBimRevision(model, reroute)) return true;
      sendJson(response, 200, {
        ...serializeCompactBimResponse(model, sourceRevisionHash),
        reviewOnly: reroute && model.idsAudit?.coordinationReady !== true,
      });
      return true;
    }

    // Binary/file/interop routes reuse coordinated cache matching (revision, codeRegime), else build atomically
    let cached = cache.get(cacheKey);
    if (!cached || cached.revision !== revision || cached.codeRegime !== codeRegime || cached.currency !== currency) {
      // A cold download must not silently coordinate a new alternative.
      const reroute = cached?.revision === revision && cached.rerouted;
      const model = await buildFederatedBimModel({
        building,
        structuralInput: resolvedStructuralInput,
        currency,
        codeRegime,
        rerouteClashes: reroute,
        useIfcOpenShell: true,
      });
      cached = await commitAtomicBimRevision(model, reroute);
      if (!cached) return true;
    }

    const slug = safeFileSlug(cached.model.buildingName);
    const activeModel = cached.model;

    if (action === 'diff') {
      const oldIfc =
        typeof payload.oldIfcText === 'string' && payload.oldIfcText.includes('ISO-10303-21')
          ? payload.oldIfcText
          : (previousCache.get(cacheKey)?.model.ifcStepContent ?? activeModel.ifcStepContent);
      const newIfc =
        typeof payload.newIfcText === 'string' && payload.newIfcText.includes('ISO-10303-21')
          ? payload.newIfcText
          : activeModel.ifcStepContent;
      const diffRes = await runIfcDiffNative(oldIfc, newIfc);
      sendJson(response, 200, {
        ...diffRes,
        currentRevisionId: activeModel.revisionId,
        previousRevisionId: previousCache.get(cacheKey)?.revisionId ?? activeModel.revisionId,
      });
      return true;
    }

    if (action === 'mcp-tools') {
      const solverBase = (process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');
      let pythonMcpTools: Array<{ name: string; description: string }> = [];
      let ifcmcpAvailable = false;
      try {
        const res = await fetch(`${solverBase}/bim/mcp/tools`);
        if (res.ok) {
          const parsed = (await res.json()) as { tools?: Array<{ name: string; description: string }> };
          pythonMcpTools = Array.isArray(parsed.tools) ? parsed.tools : [];
          ifcmcpAvailable = pythonMcpTools.length > 0;
        }
      } catch {
        ifcmcpAvailable = false;
      }
      sendJson(response, 200, {
        revisionId: activeModel.revisionId,
        ifcmcpAvailable,
        sandboxAvailable: true,
        sandboxEngine: '@ifc-lite/sandbox (QuickJS WASM, query:true, mutate:false)',
        tools: [
          {
            name: 'ifc_sandbox_query',
            description: 'Execute isolated QuickJS WASM JavaScript read-only query against live IFC4 STEP entities.',
            engine: 'ifc-lite-sandbox',
          },
          ...pythonMcpTools.map(t => ({ ...t, engine: 'ifcopenshell-mcp' })),
        ],
      });
      return true;
    }

    if (action === 'copilot') {
      const copilotRes = await orchestrateBimCopilot({
        question: typeof payload.question === 'string' ? payload.question : undefined,
        sandboxScript: typeof payload.sandboxScript === 'string' ? payload.sandboxScript : undefined,
        ifcStepContent: activeModel.ifcStepContent,
        codeRegime,
        metrics: {
          bimScore: activeModel.idsAudit.bimScore,
          hardClashes: activeModel.clashes.filter(c => c.severity === 'HARD').length,
          softWarnings: activeModel.clashes.filter(c => c.severity === 'CLEARANCE').length,
          totalBoqCost: activeModel.boq5d.totalProjectCost,
          currency: activeModel.boq5d.currency,
          electricalKw: activeModel.mep.schedules.electrical.totalConnectedLoadKw,
          hvacTr: activeModel.mep.schedules.hvac.totalCoolingLoadTr,
        },
      });
      sendJson(response, 200, {
        ...copilotRes,
        revisionId: activeModel.revisionId,
        codeRegime,
      });
      return true;
    }

    if (action === 'model.frag') {
      if (!cached.fragBytes || !cached.fragMeta) {
        const compiled = await compileIfcToFragments(activeModel.ifcStepContent);
        cached.fragBytes = Buffer.from(compiled.fragBytes);
        cached.fragMeta = {
          compressedByteLength: compiled.compressedByteLength,
          rawByteLength: compiled.rawByteLength,
          compressionRatio: compiled.compressionRatio,
          guidCount: compiled.metadata.guidCount,
          categoryCount: compiled.metadata.categoryCount,
          representationCount: compiled.metadata.representationCount,
          sampleCount: compiled.metadata.sampleCount,
        };
      }
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `inline; filename="${slug}.frag"`,
        'Content-Length': cached.fragBytes.length,
        'Cache-Control': 'no-store',
        'X-Fragments-Format': 'thatopen-fragments-3.6',
        'X-Fragments-Revision': activeModel.revisionId,
        'X-Fragments-Compression-Ratio': String(cached.fragMeta.compressionRatio),
        'X-Fragments-Guid-Count': String(cached.fragMeta.guidCount),
        'X-Fragments-Representation-Count': String(cached.fragMeta.representationCount),
      });
      response.end(cached.fragBytes);
      return true;
    }

    if (action === 'export.ifc') {
      const bytes = Buffer.from(activeModel.ifcStepContent, 'utf8');
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/x-step; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-federated-ifc4.ifc"`,
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    if (action === 'clashes.bcfzip') {
      const elementGlobalIdById = new Map(activeModel.elements.map(e => [e.id, e.globalId]));
      const zipBytes = exportClashesToBcfZip(activeModel.clashes, activeModel.buildingName, undefined, {
        version: '3.0',
        elementGlobalIdById,
      });
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${slug}-coordination-clashes.bcfzip"`,
        'Content-Length': zipBytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(zipBytes);
      return true;
    }

    if (action === 'cobie-2-4.xlsx') {
      const cobieXlsx = await exportCobie19Workbook(activeModel.ifcStepContent, codeRegime, activeModel.clashes);
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${slug}-cobie-2-4.xlsx"`,
        'Content-Length': cobieXlsx.buffer.length,
        'Cache-Control': 'no-store',
      });
      response.end(cobieXlsx.buffer);
      return true;
    }

    if (action === 'ids-audit.json') {
      const idsRes = await runIfcTesterIds(activeModel.ifcStepContent, codeRegime);
      if (url.searchParams.get('format') === 'xml') {
        const xmlBytes = Buffer.from(idsRes.idsXml, 'utf8');
        response.writeHead(200, {
          ...cors,
          'Content-Type': 'application/xml; charset=utf-8',
          'Content-Disposition': `attachment; filename="${slug}-${codeRegime.toLowerCase()}-ids-1-0.ids"`,
          'Content-Length': xmlBytes.length,
          'Cache-Control': 'no-store',
        });
        response.end(xmlBytes);
        return true;
      }
      sendJson(response, 200, { ...idsRes, revisionId: activeModel.revisionId });
      return true;
    }

    if (action === 'validate.json') {
      const validationRes = await validateIfc4Layers(activeModel.ifcStepContent, codeRegime);
      sendJson(response, 200, { ...validationRes, revisionId: activeModel.revisionId });
      return true;
    }

    if (action === 'boq-5d.csv') {
      const bytes = Buffer.from(activeModel.boq5d.csvContent, 'utf8');
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-5d-boq.csv"`,
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    if (action === 'cobie.csv') {
      const bytes = Buffer.from(activeModel.cobieCsv, 'utf8');
      response.writeHead(200, {
        ...cors,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${slug}-cobie-2-4.csv"`,
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      });
      response.end(bytes);
      return true;
    }

    // action === 'report.pdf'
    const pdfBytes = await renderBimCoordinationPdf(activeModel);
    response.writeHead(200, {
      ...cors,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${slug}-bim-mep-report.pdf"`,
      'Content-Length': pdfBytes.length,
      'Cache-Control': 'no-store',
    });
    response.end(Buffer.from(pdfBytes));
    return true;
  }

  return async (...args: Parameters<typeof handleBimMepRoute>) => {
    try {
      return await handleBimMepRoute(...args);
    } catch (error) {
      if (!(error instanceof BimSidecarError)) throw error;
      const [, response, , , sendJson] = args;
      sendJson(response, error.status, { error: { code: error.code, message: error.message } });
      return true;
    }
  };
}
