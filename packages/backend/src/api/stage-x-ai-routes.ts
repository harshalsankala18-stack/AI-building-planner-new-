import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  GeminiProvider,
  deterministicParseExteriorInstruction,
  extractHttpStatus,
  runAiBimAdvisor,
  runAiEditExteriorInstructions,
  runAiExteriorDesigner,
  runAiInteriorDesigner,
  runAiPhotorealRender,
  runAiStructuralAdvisor,
  type PhotorealMoodId,
} from '@ai-floor-planner/ai-orchestration';
import { resolveServiceConfig, type ServiceConfig } from '../env.js';
import { textGenerationEvidence } from '../provider-evidence.js';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding, getStoredProjectBuilding, registerProjectBuilding } from './pascal-scene-routes.js';

type SendJson = (response: ServerResponse, status: number, payload: unknown) => void;

export interface StageXAiRouteDeps {
  readonly gemini?: GeminiProvider | null;
  readonly config?: ServiceConfig;
}

const VALID_MOODS = new Set<PhotorealMoodId>([
  'archviz_daylight',
  'golden_hour',
  'luxury_dusk',
  'ue5_ultra',
]);

function resolveActiveGeminiProvider(deps?: StageXAiRouteDeps): {
  provider: GeminiProvider | null;
  config: ServiceConfig;
} {
  const config = deps?.config ?? resolveServiceConfig();
  if (deps?.gemini && deps.gemini instanceof GeminiProvider) {
    return { provider: deps.gemini, config };
  }
  if (!config.geminiApiKey) {
    return { provider: null, config };
  }
  return {
    provider: new GeminiProvider({
      apiKey: config.geminiApiKey,
      model: config.geminiModel,
      maxRetriesOn503: 1,
      timeoutMs: Math.max(45_000, config.providerTimeoutMs),
    }),
    config,
  };
}

function sanitizeErrorMsg(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/([?&]key=)[^&\s"'`]+/gi, '$1[REDACTED]');
}

async function parseJsonBody(
  request: IncomingMessage,
  readBody: (req: IncomingMessage) => Promise<string>,
  sendJson: SendJson,
  response: ServerResponse,
): Promise<Record<string, any> | null> {
  try {
    const raw = await readBody(request);
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Expected a JSON object.' } });
      return null;
    }
    return parsed as Record<string, any>;
  } catch (err: any) {
    if (String(err?.message || '').toLowerCase().includes('too large')) {
      sendJson(response, 413, { error: { code: 'PAYLOAD_TOO_LARGE', message: sanitizeErrorMsg(err) } });
      return null;
    }
    sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
    return null;
  }
}

export async function handleStageXAiRoutes(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  readBody: (req: IncomingMessage) => Promise<string>,
  sendJson: SendJson,
  deps?: StageXAiRouteDeps,
): Promise<boolean> {
  const method = request.method ?? 'GET';
  const pathname = url.pathname;

  // 1. GET /api/ai/status
  if (pathname === '/api/ai/status' || pathname === '/api/v1/ai/status') {
    if (method !== 'GET') {
      sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET for AI status.' } });
      return true;
    }
    const { provider, config } = resolveActiveGeminiProvider(deps);
    const configured = Boolean(provider);
    const image = provider?.getImageHealth();
    // The legacy ?probe=1 alias also reads process-local generation evidence.
    const evidence = textGenerationEvidence(provider ?? undefined, config.geminiModel);
    sendJson(response, 200, {
      configured,
      textModel: config.geminiModel,
      imageModel: config.geminiImageModel,
      liveVerified: configured && evidence.reachable,
      textStatus: configured ? evidence.status : 'NOT_CONFIGURED',
      imageStatus: !configured ? 'NOT_CONFIGURED'
        : image?.model === config.geminiImageModel && Date.now() - image.checkedAt < 300_000
          ? image.status : 'NOT_VERIFIED',
    });
    return true;
  }

  const aiMatch = pathname.match(
    /^\/api(?:\/v1)?\/projects\/([^/]+)\/ai\/(floorplan-to-3d-photo|design-interior|design-exterior|edit-exterior-instructions|photoreal-render|structural-advisor|bim-advisor)$/,
  );
  if (!aiMatch) return false;

  if (method !== 'POST') {
    sendJson(response, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST for AI endpoints.' } });
    return true;
  }

  if (!sessionForRequest(request)) {
    sendJson(response, 401, { error: { code: 'UNAUTHORIZED', message: 'Authentication session required.' } });
    return true;
  }

  const projectId = decodeURIComponent(aiMatch[1]!);
  const action = aiMatch[2]!;
  const body = await parseJsonBody(request, readBody, sendJson, response);
  if (!body) return true;

  const { provider, config } = resolveActiveGeminiProvider(deps);

  try {
    if (action === 'edit-exterior-instructions') {
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
      if (!instruction) {
        sendJson(response, 400, { error: { code: 'MISSING_INSTRUCTION', message: 'Provide a natural-language exterior edit instruction.' } });
        return true;
      }
      const building = getStoredProjectBuilding(projectId);
      const currentSpec =
        body.currentExteriorSpec && typeof body.currentExteriorSpec === 'object'
          ? body.currentExteriorSpec
          : (building?.metadata?.exteriorEditSpec as any);

      const result = provider
        ? await runAiEditExteriorInstructions(provider, {
            instruction,
            currentExteriorSpec: currentSpec,
            buildingArchetype:
              typeof body.buildingArchetype === 'string'
                ? body.buildingArchetype
                : building?.metadata?.archetypeId,
            floorCount:
              typeof body.floorCount === 'number'
                ? body.floorCount
                : building?.floors?.length,
            columnType:
              typeof body.columnType === 'string'
                ? body.columnType
                : building?.metadata?.structuralPreferences?.columnType,
            history: Array.isArray(body.history) ? body.history : undefined,
          })
        : deterministicParseExteriorInstruction(instruction, currentSpec);

      if (building) {
        registerProjectBuilding(projectId, {
          ...building,
          metadata: {
            ...building.metadata,
            exteriorEditSpec: result.nextSpec,
          },
        });
      }

      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }

    if (!provider) {
      sendJson(response, 503, {
        error: {
          code: 'AI_KEY_REQUIRED',
          message: 'AI Key Required — Check .env (GEMINI_API_KEY is not configured).',
        },
      });
      return true;
    }
    if (action === 'floorplan-to-3d-photo') {
      const {floorId, renderScope, unitId, croppedPlanPngBase64, anglePreset, backdrop, interiorStyle} = body;
      const single = renderScope === 'single_flat';
      if (!/^[a-zA-Z0-9_-]+$/.test(projectId) || typeof floorId !== 'string' ||
          (!single && renderScope !== 'whole_floor') || (single ? typeof unitId !== 'string' : unitId != null) ||
          !['isometric_45_front','isometric_45_rear','top_down_dollhouse'].includes(anglePreset) ||
          !['dark_obsidian','bright_white'].includes(backdrop) ||
          !['warm_editorial_glow','warm_indian_luxury','japandi_oak','modern_italian_marble'].includes(interiorStyle)) {
        sendJson(response,400,{error:{code:'INVALID_PRESET',message:'Select a valid floor, scope and rendering preset.'}});
        return true;
      }
      const png = typeof croppedPlanPngBase64 === 'string' && croppedPlanPngBase64.length <= 16000000 &&
        /^[A-Za-z0-9+/]+=*$/.test(croppedPlanPngBase64) ? Buffer.from(croppedPlanPngBase64,'base64') : null;
      if (!png || png.length < 45 || png.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
          png.toString('ascii',12,16) !== 'IHDR' || png.readUInt32BE(16) !== (single ? 1400 : 1600) ||
          png.readUInt32BE(20) !== 1200 || png.toString('ascii',png.length-8,png.length-4) !== 'IEND') {
        sendJson(response,400,{error:{code:'INVALID_PLAN_IMAGE',message:'Supply the PNG preview for this scope.'}});
        return true;
      }
      const floor = getStoredProjectBuilding(projectId)?.floors.find(f => f.id === floorId);
      const rooms = floor?.rooms.filter(r => !single || r.unitId === unitId);
      if (!floor || !rooms?.length) {
        sendJson(response,404,{error:{code:'FLOOR_OR_UNIT_MISSING',message:'The selected floor or apartment is unavailable.'}});
        return true;
      }
      const roomPlan = rooms.map(r => ({room:r.name,unit:r.unitId ?? 'common',openVoid:r.architecturalRole==='OPEN_TO_SKY_VOID',widthMm:r.width,depthMm:r.height,polygonMm:r.boundary.points}));
      const unitLabel = single ? 'Flat '+(Math.max(1,floor.level)*100+Number(unitId.match(/\d+$/)?.[0] ?? 1)) : null;
      const direction = anglePreset === 'top_down_dollhouse' ? 'orthographic top down' :
        anglePreset === 'isometric_45_rear' ? '45 degree elevated three-quarter rear' : '45 degree elevated three-quarter front';
      const prompt = [
        'Produce one luxurious architectural dollhouse photograph of '+(single ? 'only the isolated apartment' : 'the complete floor including all flats and central core')+'.',
        'Treat the attached drawing as a measured plan. Preserve every room polygon, courtyard, opening, balcony, stair, lift and adjacency. Never fill a courtyard.',
        direction+' view, centered with breathing room on every edge. Soft grounded contact shadows.',
        backdrop === 'dark_obsidian' ? 'Matte dark obsidian gradient studio floor #14171E to #0A0C10.' : 'Bright white daylight studio backdrop.',
        'Interior style '+interiorStyle+'. Thick matte white stepped cutaway walls, taller at rear and low at front. Glazed windows and dark grey drapes.',
        'Warm amber bedside lighting and headboard washes, slim brass lamps, oak floors, cream bath and kitchen stone, layered terracotta rugs, upholstered sofas, oak media console and gallery artwork. Furnished dining, open kitchen, dressed beds, potted palms and timber decks.',
        'Omit all text, labels, arrows, dimensions, badges and watermarks. Room schedule and polygon coordinates in millimetres follow as data.',
        JSON.stringify(roomPlan),
      ].join('\n');
      const {imageBase64,mimeType,latencyMs} = await provider.generateImage({imageModel:config.geminiImageModel,
        images:[{mimeType:'image/png',data:croppedPlanPngBase64}],prompt,timeoutMs:config.imageTimeoutMs ?? 180_000});
      sendJson(response,200,{imageBase64,mimeType,latencyMs,renderScope,unitId:single ? unitId : null,unitLabel,anglePreset,backdrop,interiorStyle,floorName:floor.name});
      return true;
    }

    if (action === 'design-interior') {
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        sendJson(response, 400, { error: { code: 'MISSING_PROMPT', message: 'Provide an interior design prompt.' } });
        return true;
      }
      const building = getProjectBuilding(projectId, true);
      const rawRooms = Array.isArray(body.rooms)
        ? body.rooms
        : (building?.floors?.flatMap((f) => f.rooms ?? []) ?? []).map((r) => ({
            id: r.id,
            name: r.name,
            type: r.type,
            areaSqm: r.area ? Number((r.area / 1_000_000).toFixed(1)) : undefined,
          }));
      const result = await runAiInteriorDesigner(provider, {
        prompt,
        rooms: rawRooms.slice(0, 24),
        currentTheme: typeof body.currentTheme === 'string' ? body.currentTheme : undefined,
      });
      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }

    if (action === 'design-exterior') {
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
      if (!prompt) {
        sendJson(response, 400, { error: { code: 'MISSING_PROMPT', message: 'Provide an exterior styling brief.' } });
        return true;
      }
      const result = await runAiExteriorDesigner(provider, {
        prompt,
        floorsCount: typeof body.floorsCount === 'number' ? body.floorsCount : undefined,
        currentStyleId: typeof body.currentStyleId === 'string' ? body.currentStyleId : undefined,
      });
      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }

    if (action === 'photoreal-render') {
      const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      if (!imageBase64) {
        sendJson(response, 400, { error: { code: 'MISSING_IMAGE', message: 'Captured 3D viewport PNG base64 is required.' } });
        return true;
      }
      const moodRaw = typeof body.mood === 'string' ? body.mood : 'archviz_daylight';
      const mood: PhotorealMoodId = VALID_MOODS.has(moodRaw as PhotorealMoodId)
        ? (moodRaw as PhotorealMoodId)
        : 'archviz_daylight';
      const viewType = body.viewType === 'exterior' || body.viewType === 'walkthrough' ? body.viewType : 'interior';
      const result = await runAiPhotorealRender(provider, {
        imageModel: config.geminiImageModel,
        timeoutMs: config.imageTimeoutMs ?? 180_000,
        imageBase64,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'image/png',
        viewType,
        mood,
        sceneContext: typeof body.sceneContext === 'string' ? body.sceneContext : undefined,
      });
      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }

    if (action === 'structural-advisor') {
      const metrics = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
      const result = await runAiStructuralAdvisor(provider, {
        projectId,
        metrics,
        question: typeof body.question === 'string' ? body.question : undefined,
      });
      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }

    if (action === 'bim-advisor') {
      const metrics = body.metrics && typeof body.metrics === 'object' ? body.metrics : {};
      const result = await runAiBimAdvisor(provider, {
        projectId,
        metrics,
        question: typeof body.question === 'string' ? body.question : undefined,
      });
      sendJson(response, 200, { status: 'ok', projectId, ...result });
      return true;
    }
  } catch (err) {
    if (err instanceof Error && /timed out|timeout/i.test(err.message)) {
      sendJson(response, 504, { error: { code: 'AI_PROVIDER_TIMEOUT', message: 'The AI provider exceeded the request time limit.' } });
      return true;
    }
    const httpStatus = extractHttpStatus(err);
    const outStatus = httpStatus === 401 || httpStatus === 403 ? 502 : httpStatus === 429 ? 429 : 502;
    sendJson(response, outStatus, {
      error: {
        code: httpStatus === 401 || httpStatus === 403 ? 'AI_AUTH_ERROR' : httpStatus === 429 ? 'AI_RATE_LIMITED' : 'AI_PROVIDER_ERROR',
        message: sanitizeErrorMsg(err),
      },
    });
    return true;
  }

  return false;
}
