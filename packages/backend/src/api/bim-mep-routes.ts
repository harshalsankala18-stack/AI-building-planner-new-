import type { IncomingMessage, ServerResponse } from 'node:http';
import {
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
import type { Building } from '@ai-floor-planner/core';
import { architectureGeometryHash, type BuildingToFrameOptions } from '@ai-floor-planner/structural-engine';
import { renderBimCoordinationPdf } from '../services/bim-coordination-pdf.js';
import { canonicalRevisionHash } from '../services/geometry-report.js';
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

function serializeCompactBimResponse(model: BimFederatedModel) {
  const { ifcStepContent, structuralEvaluation: _structuralEvaluation, ...rest } = model;
  return {
    ...rest,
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

  return async function handleBimMepRoute(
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

    const fallback = await repository.getProjectSnapshot(projectId);
    let building = getProjectBuilding(projectId, false) ?? fallback?.building;
    const posted = payload.building && Array.isArray(payload.building.floors) ? payload.building : undefined;
    if (
      posted &&
      building &&
      building.projectId === projectId &&
      (posted.projectId ?? projectId) === projectId &&
      canonicalRevisionHash(posted) !== canonicalRevisionHash(building)
    ) {
      building = { ...posted, projectId };
      registerProjectBuilding(projectId, building);
    }
    if ((!building || building.projectId !== projectId) && posted) {
      building = posted.projectId === projectId ? posted : { ...posted, projectId };
      registerProjectBuilding(projectId, building);
    }
    if (!building || building.projectId !== projectId) {
      reply(404, 'PROJECT_NOT_FOUND', 'The architectural project could not be found.');
      return true;
    }

    const archOnlyBuilding: Building = { ...building, structuralDesign: undefined };
    const revision = canonicalRevisionHash(archOnlyBuilding);
    const archGeomHash = architectureGeometryHash(archOnlyBuilding);
    const currency: BimCurrencyCode =
      payload.currency === 'USD' || url.searchParams.get('currency') === 'USD' ? 'USD' : 'INR';
    const rawRegime = payload.codeRegime ?? url.searchParams.get('codeRegime');
    const codeRegime: IndianCodeRegime = rawRegime === 'NBCS_2026' ? 'NBCS_2026' : 'NBC_2016';
    const cacheKey = `${session.token}:${projectId}:${codeRegime}`;

    /** Atomically commits derived BIM + BWIC structuralDesign/BBS feedback only after full build succeeds. */
    const commitAtomicBimRevision = (model: BimFederatedModel, rerouted: boolean): CachedBimEntry => {
      if (building!.structuralDesign) {
        const syncedBuilding: Building = {
          ...building!,
          structuralDesign: {
            ...building!.structuralDesign,
            revisionId: model.revisionId,
            architectureGeometryHash: model.architectureGeometryHash,
            bwicSleeves: model.bwicSleeves.map(s => ({
              sleeveId: s.sleeveId,
              storyName: s.storyName,
              hostMemberId: s.hostMemberId,
              sourceSegmentId: s.sourceSegmentId,
              discipline: s.discipline,
              diameterMm: s.diameterMm,
              distanceFromSupportMm: s.distanceFromSupportMm,
              minRequiredMm: s.minRequiredMm,
              status: s.status,
              openingGlobalId: s.openingGlobalId,
            })),
            bwicConfiningStirrups: model.bwicConfiningStirrups,
          },
        };
        building = syncedBuilding;
        registerProjectBuilding(projectId, syncedBuilding);
      }
      const entry: CachedBimEntry = {
        revision,
        revisionId: model.revisionId,
        architectureGeometryHash: model.architectureGeometryHash,
        rerouted,
        currency,
        codeRegime,
        model,
      };
      setCache(cacheKey, entry);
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
        sendJson(response, 200, serializeCompactBimResponse(existing.model));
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
        currency,
        codeRegime,
        rerouteClashes: reroute,
        useIfcOpenShell: payload.useIfcOpenShell ?? true,
        structuralEvaluation:
          existing?.architectureGeometryHash === archGeomHash ? existing.model.structuralEvaluation : undefined,
      });
      commitAtomicBimRevision(model, reroute);
      sendJson(response, 200, serializeCompactBimResponse(model));
      return true;
    }

    // Binary/file/interop routes reuse coordinated cache matching (revision, codeRegime), else build atomically
    let cached = cache.get(cacheKey);
    if (!cached || cached.revision !== revision || cached.codeRegime !== codeRegime) {
      const model = await buildFederatedBimModel({
        building,
        currency,
        codeRegime,
        rerouteClashes: true,
        useIfcOpenShell: true,
      });
      cached = commitAtomicBimRevision(model, true);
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
  };
}
