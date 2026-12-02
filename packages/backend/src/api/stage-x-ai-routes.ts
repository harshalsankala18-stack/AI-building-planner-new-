import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  GeminiProvider,
  extractHttpStatus,
  runAiBimAdvisor,
  runAiExteriorDesigner,
  runAiInteriorDesigner,
  runAiPhotorealRender,
  runAiStructuralAdvisor,
  type PhotorealMoodId,
} from '@ai-floor-planner/ai-orchestration';
import { resolveServiceConfig, type ServiceConfig } from '../env.js';
import { sessionForRequest } from './auth-routes.js';
import { getProjectBuilding } from './pascal-scene-routes.js';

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

let cachedLiveProbe: { checkedAt: number; verified: boolean } | null = null;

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
    const configured = Boolean(provider || (deps?.gemini && await deps.gemini.isAvailable().catch(() => false)));
    let liveVerified: boolean | undefined = cachedLiveProbe?.verified;

    if (url.searchParams.get('probe') === '1' && provider) {
      const fresh = cachedLiveProbe && Date.now() - cachedLiveProbe.checkedAt < 5 * 60_000;
      if (!fresh) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}?key=${encodeURIComponent(config.geminiApiKey)}`;
          const r = await fetch(endpoint, { method: 'GET' });
          liveVerified = r.ok;
          cachedLiveProbe = { checkedAt: Date.now(), verified: r.ok };
        } catch {
          liveVerified = false;
        }
      }
    }

    sendJson(response, 200, {
      configured,
      textModel: config.geminiModel,
      imageModel: config.geminiImageModel,
      ...(liveVerified !== undefined ? { liveVerified } : {}),
    });
    return true;
  }

  const aiMatch = pathname.match(
    /^\/api(?:\/v1)?\/projects\/([^/]+)\/ai\/(design-interior|design-exterior|photoreal-render|structural-advisor|bim-advisor)$/,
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

  const { provider } = resolveActiveGeminiProvider(deps);
  if (!provider) {
    sendJson(response, 503, {
      error: {
        code: 'AI_KEY_REQUIRED',
        message: 'AI Key Required — Check .env (GEMINI_API_KEY is not configured).',
      },
    });
    return true;
  }

  try {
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
