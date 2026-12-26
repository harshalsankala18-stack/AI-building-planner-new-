/**
 * Backend HTTP boundary.
 *
 * A minimal dependency-free node:http server. It is the only process that
 * holds API credentials; the React frontend talks to it over HTTP and never
 * sees a token. Run with `pnpm --filter @ai-floor-planner/backend start`.
 *
 * Scope: CAD/PDF/Blender/ETABS export routes, plus an architectural evaluation
 * endpoint. There is NO image-generation endpoint and no image-to-plan
 * interpretation. Plan generation is deterministic and runs in
 * `planning-engine`, which the studio calls directly, so no image model can
 * decide layout, counts or geometry.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { handleExportRoute } from './api/export-routes.js';
import { handleFloorPlanGeneration, handleArtifactGet } from './api/image-routes.js';
import { ImageArtifactStore } from './services/image-artifact-store.js';
import type { ImageGenerationProvider } from '@ai-floor-planner/ai-orchestration';
import { handlePascalSceneRoute } from './api/pascal-scene-routes.js';
import { handleArchLangRoute } from './api/archlang-routes.js';
import { handleAiEditRoute } from './api/ai-edit-routes.js';
import { handleParametricRoute } from './api/parametric-routes.js';
import { handleJobRoutes } from './api/job-routes.js';
import { handleAuthRoute } from './api/auth-routes.js';
import { handleCadDxfRoute } from './api/cad-dxf-routes.js';
import { handleProjectListRoute } from './api/project-routes.js';
import { createObjectStorageFromEnv, type ObjectStorageAdapter } from './storage/object-storage.js';
import { createProjectRepositoryFromEnv, type ProjectRepository } from './persistence/project-repository.js';
import { createJobQueueFromEnv, type JobQueueAdapter } from './jobs/job-queue.js';
import { textGenerationEvidence } from './provider-evidence.js';
import { GeminiProvider, type BaseAIProvider } from '@ai-floor-planner/ai-orchestration';
import { resolveServiceConfig, type ServiceConfig } from './env.js';
import { handleArchitecturalEvaluation } from './api/evaluation-routes.js';
import { createStructuralAnalysisRoutes } from './api/structural-analysis-routes.js';
import { createBimMepRoutes } from './api/bim-mep-routes.js';
import { createWalkthroughBakeRoutes } from './api/walkthrough-bake-routes.js';
import { handleStageXAiRoutes } from './api/stage-x-ai-routes.js';
import { handleEnhanceBrief } from './api/enhance-brief-routes.js';
import {isMainThread,workerData,parentPort} from 'node:worker_threads';
import {comparisonRunner} from './api/comparison-worker.js';
import {createPlanBatches} from './api/plan-batches.js';
import { handleProjectGeneration } from './api/generation-routes.js';
import { applyVerifiedFix, findVerifiedFixes } from './services/verified-fix-service.js';
import { generateUtilizationRecommendations } from './services/utilization-recommendation-service.js';

// Auto-load .env file if available in process.env or common locations
if (typeof process.loadEnvFile === 'function') {
  for (const candidate of [
    '.env',
    path.join(process.cwd(), '.env'),
    path.join(process.cwd(), 'packages', 'backend', '.env'),
    path.join(process.cwd(), '..', '..', '.env'),
  ]) {
    try {
      if (fs.existsSync(candidate)) {
        process.loadEnvFile(candidate);
      }
    } catch {
      // Ignored
    }
  }
}

const MAX_BIM_BODY_BYTES = 25 * 1024 * 1024;

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, X-CAD-Format, X-CAD-Magic, X-CAD-Entities, X-CAD-Layers, X-CAD-Validation, X-CAD-Disk-Path, X-CAD-Download-URL, X-Artifact-Descriptor',
};

/**
 * Server-side Gemini provider.
 *
 * Used to interpret a user's brief into structured intent and to produce
 * advisory architectural commentary. It never authors geometry: its output is
 * validated deterministically before anything reaches the canonical model.
 */
export function createGeminiProvider(config: ServiceConfig): GeminiProvider | null {
  if (config.geminiApiKey.length === 0) return null;
  return new GeminiProvider({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
    maxRetriesOn503: 1,
    timeoutMs: config.providerTimeoutMs,
  });
}

export type GeminiStatus =
  | 'NOT_VERIFIED'
  | 'NOT_CONFIGURED'
  | 'REACHABLE'
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'QUOTA_EXCEEDED'
  | 'MODEL_UNAVAILABLE'
  | 'TEMPORARILY_UNAVAILABLE'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'REQUEST_ERROR';

export interface ProviderStatusInfo {
  readonly configured: boolean;
  readonly checkedAt?: string;
  readonly lastSuccessAt?: string;
  readonly reachable: boolean;
  readonly status: GeminiStatus | string;
  readonly model: string;
  readonly detail?: string;
}

export interface BackendHealthResponse {
  readonly status: 'ok' | 'degraded';
  /** Plan generation mode: hybrid-gemini when live Gemini key is configured, else deterministic. */
  readonly planGeneration: 'deterministic' | 'hybrid-gemini';
  readonly gemini: ProviderStatusInfo;
  readonly briefInterpreter: ProviderStatusInfo;
  readonly effectivePlanGeneration: 'deterministic' | 'hybrid-gemini';
  readonly imageProvider: 'configured' | 'not_configured';
  readonly cloudflare: ProviderStatusInfo;
}

/**
 * Reports provider reachability.
 *
 * The planner remains available during a provider outage. The configured hybrid
 * path is degraded until verified by a successful generation.
 */
export async function checkProviderHealth(
  config: ServiceConfig,
  deps: {
    gemini: BaseAIProvider | null;
    briefInterpreterKind?: 'gemini' | 'local-stub';
    interpreterKind?: 'gemini' | 'local-stub';
    provider?: ImageGenerationProvider | null;
  },
): Promise<BackendHealthResponse & { imageProvider?: string }> {
  let geminiStatus: ProviderStatusInfo;
  const interpreterKind = deps.briefInterpreterKind ?? deps.interpreterKind ?? 'gemini';

  if (interpreterKind === 'local-stub') {
    // A local interpreter can be healthy without any evidence of Google access.
    const configured = config.geminiApiKey.length > 0;
    geminiStatus = {
      configured, reachable: false, model: config.geminiModel,
      status: configured ? 'NOT_VERIFIED' : 'NOT_CONFIGURED',
      detail: 'Local interpretation is active. Gemini was not contacted.',
    };
  } else if (config.geminiApiKey.length === 0 || !deps.gemini) {
    geminiStatus = {
      configured: false,
      reachable: false,
      status: 'NOT_CONFIGURED',
      model: config.geminiModel,
      detail: 'GEMINI_API_KEY is not configured; brief interpretation is unavailable',
    };
  } else {
    // Health polls never spend tokens. Only a recent successful completion on the
    // configured model can establish reachability. Keep the last failure visible.
    geminiStatus = {
      configured: true, model: config.geminiModel,
      ...textGenerationEvidence(deps.gemini instanceof GeminiProvider ? deps.gemini : undefined, config.geminiModel),
    };
  }

  const planGeneration: BackendHealthResponse['planGeneration'] =
    config.geminiApiKey.length > 0 && interpreterKind === 'gemini'
      ? 'hybrid-gemini'
      : 'deterministic';

  const imageConfigured = Boolean(deps.provider);
  return {
    status: planGeneration === 'hybrid-gemini' && !geminiStatus.reachable ? 'degraded' : 'ok',
    // Legacy clients read planGeneration as the configured preference.
    planGeneration,
    effectivePlanGeneration: geminiStatus.reachable ? planGeneration : 'deterministic',
    gemini: geminiStatus,
    briefInterpreter: interpreterKind === 'local-stub'
      ? { configured: true, reachable: true, status: 'REACHABLE', model: 'local-stub' }
      : geminiStatus,
    imageProvider: imageConfigured ? 'configured' : 'not_configured',
    cloudflare: {
      configured: imageConfigured, reachable: false,
      status: imageConfigured ? 'NOT_VERIFIED' : 'NOT_CONFIGURED',
      model: config.fluxModel,
    },
  };
}

export interface ServerDeps {
  readonly gemini: BaseAIProvider | null;
  readonly briefInterpreterKind?: 'gemini' | 'local-stub';
  readonly interpreterKind?: 'gemini' | 'local-stub';
  readonly config?: ServiceConfig;
  readonly storage?: ObjectStorageAdapter;
  readonly repository?: ProjectRepository;
  readonly jobQueue?: JobQueueAdapter;
  readonly provider?: ImageGenerationProvider | null;
  readonly store?: ImageArtifactStore;
}

/** Export and structural-report generation can exceed Node's default timeout. */
export const REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

export function createBackendServer(deps: ServerDeps): Server {
  const routeDeps = {
    batches: process.env.ARGON_PLAN_BATCH==='1'?createPlanBatches(Date.now,isDirectRun() && isMainThread ? comparisonRunner(path.resolve(process.argv[1]!)) : handleProjectGeneration):undefined,
    ...deps,
    store: deps.store ?? new ImageArtifactStore(path.resolve(process.env.LOCAL_OUTPUT_DIR ?? 'output', 'image-artifacts')),
  };
  const structuralRoute = createStructuralAnalysisRoutes();
  const bimMepRoute = createBimMepRoutes();
  const walkthroughBakeRoute = createWalkthroughBakeRoutes();
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    void route(request, response, routeDeps, structuralRoute, bimMepRoute, walkthroughBakeRoute);
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  // Geometry generation can occupy the event loop for several seconds. Let clients
  // reuse their idle health/API connections after that generation completes.
  server.keepAliveTimeout = 60_000;
  return server;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function resolveStaticDirectory(subPath: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), subPath),
    path.resolve(process.cwd(), '..', '..', subPath),
    path.resolve(process.cwd(), '..', subPath),
    path.resolve(__dirname, '../../..', subPath),
    path.resolve(__dirname, '..', subPath),
    path.resolve('/app', subPath),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      return c;
    }
  }
  return null;
}

function serveStaticFile(
  filePath: string,
  response: ServerResponse,
  corsHeaders: Record<string, string> = CORS_HEADERS
): boolean {
  if (!fs.existsSync(filePath)) return false;
  try {
    const stats = fs.statSync(filePath);
    if (!stats.isFile()) return false;
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const isHtml = ext === '.html';
    response.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': stats.size,
      ...(isHtml ? { 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache', Expires: '0' } : {}),
      ...corsHeaders,
    });
    fs.createReadStream(filePath).pipe(response);
    return true;
  } catch {
    return false;
  }
}

interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
}
const aiEditRateBuckets = new Map<string, RateLimitBucket>();
const AI_EDIT_LIMIT_PER_MIN = parseInt(
  process.env.RATE_LIMIT_AI_EDIT_PER_MIN ?? (process.env.NODE_ENV === 'test' ? '10000' : '60'),
  10
);

function checkAiEditRateLimit(clientIp: string): boolean {
  if (process.env.NODE_ENV === 'test' || process.env.RATE_LIMIT_DISABLED === 'true') {
    return true;
  }
  const now = Date.now();
  let bucket = aiEditRateBuckets.get(clientIp);
  if (!bucket) {
    bucket = { tokens: AI_EDIT_LIMIT_PER_MIN, lastRefill: now };
    aiEditRateBuckets.set(clientIp, bucket);
  }
  const elapsed = (now - bucket.lastRefill) / 1000;
  bucket.tokens = Math.min(
    AI_EDIT_LIMIT_PER_MIN,
    bucket.tokens + elapsed * (AI_EDIT_LIMIT_PER_MIN / 60)
  );
  bucket.lastRefill = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return true;
  }
  return false;
}

function sendJson(response: ServerResponse, status: number, json: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json', ...CORS_HEADERS });
  response.end(JSON.stringify(json));
}

function readBody(request: IncomingMessage, maxBytes = 1 * 1024 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLength = parseInt(request.headers['content-length'] ?? '', 10);
    if (!isNaN(contentLength) && contentLength > maxBytes) {
      reject(new Error(`Payload Too Large: maximum allowed body size is ${maxBytes} bytes.`));
      return;
    }

    let size = 0;
    let rejected = false;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      if (rejected) return;
      size += chunk.length;
      if (size > maxBytes) {
        rejected = true;
        reject(new Error(`Payload Too Large: maximum allowed body size is ${maxBytes} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!rejected) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', (err) => {
      if (!rejected) reject(err);
    });
  });
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  deps: ServerDeps & { readonly store: ImageArtifactStore; readonly batches?:ReturnType<typeof createPlanBatches> },
  structuralRoute: ReturnType<typeof createStructuralAnalysisRoutes>,
  bimMepRoute: ReturnType<typeof createBimMepRoutes>,
  walkthroughBakeRoute: ReturnType<typeof createWalkthroughBakeRoutes>,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const method = request.method ?? 'GET';

  if (method === 'OPTIONS') {
    response.writeHead(204, CORS_HEADERS);
    response.end();
    return;
  }

  const storage = deps.storage ?? createObjectStorageFromEnv(process.env);
  const repository = deps.repository ?? createProjectRepositoryFromEnv(process.env);
  const jobQueue = deps.jobQueue ?? createJobQueueFromEnv(process.env, repository, storage);

  // Rate limiting guard on AI edit routes
  if (url.pathname.includes('/ai-edit/')) {
    const clientIp =
      (request.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
      request.socket.remoteAddress ||
      'local';
    if (!checkAiEditRateLimit(clientIp)) {
      sendJson(response, 429, {
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded for AI edit operations (maximum 60 requests/minute). Please slow down.',
        },
      });
      return;
    }
  }

  try {
    if (method === 'GET' && url.pathname === '/api/storage/download') {
      const key = url.searchParams.get('key');
      if (!key) {
        sendJson(response, 400, { error: { code: 'MISSING_KEY', message: 'key query parameter required.' } });
        return;
      }
      if (storage.providerName === 's3' || key.replace(/\\/g, '/').split('/').some(part => part.toLowerCase() === 'private-cad' || part === '..')) {
        sendJson(response, 403, { error: { code: 'PRIVATE_OBJECT', message: 'Use the authenticated project endpoint.' } });
        return;
      }
      const buffer = await storage.getObject(key);
      if (!buffer) {
        sendJson(response, 404, { error: { code: 'FILE_NOT_FOUND', message: 'Storage object not found.' } });
        return;
      }
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': buffer.length,
        ...CORS_HEADERS,
      });
      response.end(buffer);
      return;
    }
    if (method === 'GET' && (url.pathname === '/api/health' || url.pathname === '/api/v1/health')) {
      const config = deps.config ?? resolveServiceConfig();
      sendJson(response, 200, await checkProviderHealth(config, deps));
      return;
    }

    if (method === 'POST' && url.pathname === '/api/ai/enhance-brief') {
      const raw = await readBody(request, 128 * 1024);
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Provide a valid JSON body.' } });
        return;
      }
      const result = await handleEnhanceBrief(body, deps.gemini);
      sendJson(response, result.status, result.json);
      return;
    }

    if(await deps.batches?.(request,response,url,repository,readBody,sendJson))return;

    if (method === 'POST' && (url.pathname === '/api/projects/generate' || url.pathname === '/api/v1/projects/generate')) {
      const raw = await readBody(request, 10 * 1024 * 1024);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const result = await handleProjectGeneration(body, deps);
      sendJson(response, result.status, result.json);
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/projects/find-fixes' || url.pathname === '/api/v1/projects/find-fixes')) {
      const raw = await readBody(request, 10 * 1024 * 1024);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const abort = new AbortController();
      request.on('close', () => {
        if (!response.writableEnded) abort.abort();
      });
      const result = await findVerifiedFixes(body, deps, abort.signal);
      if (!response.writableEnded) sendJson(response, result.status, result.json);
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/projects/apply-fix' || url.pathname === '/api/v1/projects/apply-fix')) {
      const raw = await readBody(request, 10 * 1024 * 1024);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const abort = new AbortController();
      request.on('close', () => {
        if (!response.writableEnded) abort.abort();
      });
      const result = await applyVerifiedFix(body, deps, abort.signal);
      if (!response.writableEnded) sendJson(response, result.status, result.json);
      return;
    }

    if (method === 'POST' && (url.pathname === '/api/projects/recommend-capacity' || url.pathname === '/api/v1/projects/recommend-capacity')) {
      const raw = await readBody(request, 2 * 1024 * 1024);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const b = (body && typeof body === 'object' ? body : null) as Record<string, unknown> | null;
      const baseConfig = (b?.baseConfig ?? b?.config) as Record<string, unknown> | undefined;
      if (!baseConfig || typeof baseConfig !== 'object') {
        sendJson(response, 400, { error: { code: 'INVALID_REQUEST', message: 'Provide { baseConfig, seed?, spaceUsePreference?, candidateFlatCounts? }.' } });
        return;
      }
      const result = await generateUtilizationRecommendations({
        baseConfig: baseConfig as any,
        seed: typeof b?.seed === 'number' ? b.seed : undefined,
        spaceUsePreference: typeof b?.spaceUsePreference === 'string' ? (b.spaceUsePreference as any) : undefined,
        candidateFlatCounts: Array.isArray(b?.candidateFlatCounts) ? (b.candidateFlatCounts as number[]) : undefined,
        deadlineMs: typeof b?.deadlineMs === 'number' ? b.deadlineMs : undefined,
      });
      if (!response.writableEnded) sendJson(response, 200, result);
      return;
    }

    if (method === 'POST' && url.pathname === '/api/v1/architecture/evaluate') {
      const raw = await readBody(request, 5 * 1024 * 1024);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const result = await handleArchitecturalEvaluation(body, deps);
      sendJson(response, result.status, result.json);
      return;
    }

    // Wrap readBody with 64MB limit for 2-40F structural routes, 25MB for BIM, 20MB for scene/export routes
    const readBodyForRoute = (req: IncomingMessage) =>
      readBody(
        req,
        url.pathname.includes('/structural') || url.pathname.includes('/auto-solve-structure')
          ? 64 * 1024 * 1024
          : url.pathname.includes('/bim/')
            ? MAX_BIM_BODY_BYTES
            : (url.pathname.includes('/pascal-scene') ||
                url.pathname.includes('/canonical') ||
                url.pathname.includes('/sync-from-2d') ||
                url.pathname.includes('/interior/') ||
                url.pathname.includes('/ai/') ||
                // Sheet previews include the canonical building and DSL. Keep
                // the same bounded request limit as the scene/canonical routes.
                /^\/api\/(?:v1\/)?projects\/[^/]+\/ai-edit\/(?:2d|3d)$/.test(url.pathname) ||
                url.pathname.includes('/walkthrough') ||
                url.pathname.includes('/parametric') ||
                url.pathname.includes('/export') ||
                url.pathname.includes('/archlang'))
              ? 20 * 1024 * 1024
              : 1 * 1024 * 1024
      );

    if (method === 'POST' && (url.pathname === '/api/v1/image/floor-plan' || url.pathname === '/api/image/floor-plan')) {
      const raw = await readBodyForRoute(request);
      let body: unknown = null;
      try {
        body = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        sendJson(response, 400, { error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON.' } });
        return;
      }
      const provider = deps.provider ?? null;
      const res = await handleFloorPlanGeneration(body, { provider, store: deps.store });
      sendJson(response, res.status, res.json);
      return;
    }

    if (method === 'GET' && (url.pathname.startsWith('/api/v1/image/artifacts/') || url.pathname.startsWith('/api/image/artifacts/'))) {
      const prefix = url.pathname.startsWith('/api/v1/image/artifacts/')
        ? '/api/v1/image/artifacts/'
        : '/api/image/artifacts/';
      const genId = url.pathname.slice(prefix.length);
      const res = await handleArtifactGet(genId, deps.store);
      sendJson(response, res.status, res.json);
      return;
    }

    if (await handleCadDxfRoute(request, response, url, readBody, sendJson, repository, storage)) return;
    if (await structuralRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, repository, storage)) return;
    if (await bimMepRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, repository, storage)) return;
    if (await walkthroughBakeRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, repository)) return;
    if (await handleStageXAiRoutes(request, response, url, readBodyForRoute, sendJson, {
      gemini: deps.gemini instanceof GeminiProvider ? deps.gemini : undefined,
      config: deps.config,
    })) return;

    if (await handleAuthRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS)) return;

    if (await handleProjectListRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, { repository })) return;

    if (await handleExportRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS)) return;

    if (await handlePascalSceneRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, { repository, storage })) return;

    if (await handleArchLangRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS)) return;

    if (await handleAiEditRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, { ...deps, repository, storage })) return;

    if (await handleParametricRoute(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, { repository })) return;

    if (await handleJobRoutes(request, response, url, readBodyForRoute, sendJson, CORS_HEADERS, {
      jobQueue,
      repository,
      storage,
      workerRole: deps.config?.workerRole,
    })) return;

    // ── Static Asset Serving ──────────────────────────────────────────────────
    if (method === 'GET' && !url.pathname.startsWith('/api')) {
      // 0. Static Icons & Materials for Pascal 3D Studio
      if (url.pathname.startsWith('/icons/') || url.pathname.startsWith('/pascal-studio/icons/')) {
        const iconName = path.basename(url.pathname);
        const iconDir = resolveStaticDirectory('packages/pascal-studio/public/icons');
        if (iconDir) {
          const candidate = path.join(iconDir, iconName);
          if (fs.existsSync(candidate) && serveStaticFile(candidate, response)) {
            return;
          }
        }
        const transparentWebp = Buffer.from(
          'UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAFAJiWkAANwAP79NvgA',
          'base64',
        );
        response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' });
        response.end(transparentWebp);
        return;
      }

      if (url.pathname.startsWith('/material/')) {
        const relMaterialPath = url.pathname.replace(/^\/+/, '');
        for (const rootDirName of ['packages/frontend/dist', 'packages/frontend/public']) {
          const baseDir = resolveStaticDirectory(rootDirName);
          if (!baseDir) continue;
          const candidate = path.resolve(baseDir, relMaterialPath);
          if (candidate.startsWith(baseDir) && fs.existsSync(candidate) && serveStaticFile(candidate, response)) {
            return;
          }
        }
        if (url.pathname.toLowerCase().endsWith('.ktx2')) {
          const channelMatch = url.pathname.match(/(ao|basecolor|normal|roughness)(?:_\d+)?\.ktx2$/i);
          const channel = (channelMatch?.[1] ?? 'basecolor').toLowerCase();
          const fallbackRelPath = url.pathname.startsWith('/material/wood/')
            ? `material/wood/woodplank_48/woodplank_48_${channel}_512.ktx2`
            : url.pathname.startsWith('/material/metal/') && channel !== 'ao'
              ? `material/metal/stainless_steel_brushed/stainless_steel_brushed_${channel}_512.ktx2`
              : `material/concrete/plaster_painted/plaster_painted_${channel}_512.ktx2`;
          for (const rootDirName of ['packages/frontend/dist', 'packages/frontend/public']) {
            const baseDir = resolveStaticDirectory(rootDirName);
            if (!baseDir) continue;
            const fallbackCandidate = path.resolve(baseDir, fallbackRelPath);
            if (
              fallbackCandidate.startsWith(baseDir) &&
              fs.existsSync(fallbackCandidate) &&
              serveStaticFile(fallbackCandidate, response)
            ) {
              return;
            }
          }
        }
        sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Material asset not found.' } });
        return;
      }

      if (url.pathname === '/cad-studio' || url.pathname.startsWith('/cad-studio/')) {
        const dist = resolveStaticDirectory('packages/cad-studio/dist') ??
          resolveStaticDirectory('packages/frontend/dist/cad-studio');
        const relative = url.pathname.slice('/cad-studio/'.length) || 'index.html';
        if (dist) {
          const file = path.resolve(dist, relative);
          if (file.startsWith(dist + path.sep) && serveStaticFile(file, response)) return;
        }
        sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'CAD asset not found.' } });
        return;
      }

      // 1. Pascal 3D Studio Sub-App
      if (url.pathname === '/pascal-studio' || url.pathname.startsWith('/pascal-studio/')) {
        const studioDist =
          resolveStaticDirectory('packages/pascal-studio/dist') ??
          resolveStaticDirectory('packages/frontend/dist/pascal-studio');

        if (studioDist) {
          let relPath = url.pathname.replace(/^\/pascal-studio\/?/, '');
          if (!relPath || relPath === '/') {
            relPath = 'index.html';
          }
          const candidateFile = path.resolve(studioDist, relPath);
          if (serveStaticFile(candidateFile, response)) {
            return;
          }
          // SPA fallback for /pascal-studio/*
          if (!path.extname(relPath)) {
            const indexHtml = path.resolve(studioDist, 'index.html');
            if (serveStaticFile(indexHtml, response)) {
              return;
            }
          }
        }
        // A missing embedded renderer must never recursively frame the main application.
        sendJson(response, 404, { error: { code: 'NOT_FOUND', message: '3D Studio asset not found.' } });
        return;
      }

      // 2. Main Frontend SPA
      const frontendDist = resolveStaticDirectory('packages/frontend/dist');
      if (frontendDist) {
        let relPath = url.pathname.replace(/^\//, '');
        if (!relPath || relPath === '/') {
          relPath = 'index.html';
        }
        const candidateFile = path.resolve(frontendDist, relPath);
        if (serveStaticFile(candidateFile, response)) {
          return;
        }
        // SPA history fallback for frontend
        if (!path.extname(relPath)) {
          const indexHtml = path.resolve(frontendDist, 'index.html');
          if (serveStaticFile(indexHtml, response)) {
            return;
          }
        }
      }
    }

    sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Unknown endpoint.' } });
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'Unexpected server error.';
    const message = rawMsg
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
      .replace(/AQ\.[0-9A-Za-z_.-]{20,}/g, '[REDACTED_GEMINI_KEY]')
      .replace(/([?&]key=)[^&\s"'`]+/gi, '$1[REDACTED]');
    const isPayloadTooLarge = message.toLowerCase().includes('payload too large') || message.toLowerCase().includes('too large');
    sendJson(response, isPayloadTooLarge ? 413 : 500, {
      error: { code: isPayloadTooLarge ? 'PAYLOAD_TOO_LARGE' : 'SERVER_ERROR', message },
    });
  }
}

export function startBackendServer(port?: number): { server: Server; config: ServiceConfig } {
  const config = resolveServiceConfig();
  const gemini = createGeminiProvider(config);
  const storage = createObjectStorageFromEnv(process.env);
  const repository = createProjectRepositoryFromEnv(process.env);
  const jobQueue = createJobQueueFromEnv(process.env, repository, storage);

  const deps: ServerDeps = {
    gemini,
    briefInterpreterKind: config.briefInterpreterKind,
    config,
    storage,
    repository,
    jobQueue,
  };
  const server = createBackendServer(deps);

  const shutdown = () => {
    console.log('Received termination signal. Shutting down gracefully...');
    server.close(() => {
      void jobQueue.close().then(() => {
        process.exit(0);
      });
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.listen({ port: port ?? config.port, host: process.env.BACKEND_HOST || undefined }, () => {
    // Never log credential values — only their presence.
    console.log(`AI floor-planner backend listening on port ${port ?? config.port}`);
    console.log(`Storage: ${storage.providerName} | Database: ${repository.providerName} | Queue: ${jobQueue.mode}`);
    console.log('Plan generation: deterministic (planning-engine); no image provider involved');
    console.log(
      `Brief interpreter: ${deps.briefInterpreterKind === 'gemini'
        ? (gemini ? 'gemini configured' : 'gemini NOT CONFIGURED (set GEMINI_API_KEY)')
        : 'local-stub (dev)'}`,
    );
  });
  return { server, config };
}

// Direct-run detection that works both for the raw ESM build (dist/server.js)
// and the bundled CJS server (dist-server/server.cjs). Importing this module
// (tests, libraries) never starts a listener as a side effect.
function isDirectRun(): boolean {
  const entry = (process.argv[1] ?? '').replace(/\\/g, '/');
  return entry.endsWith('server.cjs') || entry.endsWith('server.js');
}

if (!isMainThread && workerData?.kind === 'argon-comparison') {
  void handleProjectGeneration(workerData.body, {gemini:null})
    .then(result=>parentPort!.postMessage(result))
    .catch(()=>parentPort!.postMessage({status:503,json:{error:{message:'Comparison solver failed.'}}}));
} else if (isMainThread && isDirectRun()) {
  startBackendServer();
}
