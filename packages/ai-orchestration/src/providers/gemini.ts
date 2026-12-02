import type { AIChunk, AIRequest, AIResponse, ModelInfo } from '@ai-floor-planner/core';
import { AITaskType, DEFAULT_GEMINI_MODEL } from '@ai-floor-planner/core';
import { BaseAIProvider, AISafetyError } from './base';
import { REQUIREMENT_RESPONSE_SCHEMA } from '../requirements/schema';
import {
  asRecord,
  parseJsonContent,
  postJson,
  response,
  sanitizeSecrets,
  usage,
  HttpProviderError,
  type ProviderFetch,
} from './http';

export interface GeminiRetryPolicy {
  readonly maxRetries: number;
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
  readonly backoffFactor: number;
  readonly jitterRatio: number;
}

export const DEFAULT_GEMINI_RETRY_POLICY: GeminiRetryPolicy = {
  maxRetries: 3,
  initialDelayMs: 1000,
  maxDelayMs: 8000,
  backoffFactor: 2,
  jitterRatio: 0.2, // +/- 20% random jitter
};

export interface GeminiProviderOptions {
  readonly apiKey: string;
  readonly model?: string;
  readonly fallbackModel?: string;
  readonly fallbackModels?: readonly string[];
  readonly maxRetriesOn503?: number;
  readonly endpointBase?: string;
  readonly timeoutMs?: number;
  readonly fetchImplementation?: ProviderFetch;
  readonly retryPolicy?: Partial<GeminiRetryPolicy>;
  readonly sleepFn?: (ms: number) => Promise<void>;
}

export function extractHttpStatus(error: unknown): number | null {
  if (error instanceof HttpProviderError) return error.status;
  if (error instanceof Error) {
    const match = error.message.match(/HTTP (\d{3})/i);
    if (match && match[1]) {
      const code = parseInt(match[1], 10);
      if (!isNaN(code)) return code;
    }
  }
  return null;
}

export function isTransientHttpError(status: number | null, error?: unknown): boolean {
  if (status === 503 || status === 429 || status === 408 || (status !== null && status >= 500 && status < 600)) {
    return true;
  }
  if (error) {
    const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error);
    if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|fetch failed|network|timeout|abort/i.test(msg)) {
      return true;
    }
  }
  return false;
}

export function isAuthHttpError(status: number | null): boolean {
  if (status === null) return false;
  return status === 401 || status === 403;
}

export function calculateDelayWithJitter(attempt: number, policy: GeminiRetryPolicy, retryAfterMs?: number): number {
  if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
    return Math.min(policy.maxDelayMs, Math.max(50, Math.round(retryAfterMs)));
  }
  // attempt 1 => initialDelayMs; attempt 2 => initialDelayMs * backoffFactor; etc.
  const exponential = policy.initialDelayMs * Math.pow(policy.backoffFactor, Math.max(0, attempt - 1));
  const bounded = Math.min(policy.maxDelayMs, exponential);
  const jitter = bounded * policy.jitterRatio * (Math.random() * 2 - 1);
  return Math.max(50, Math.round(bounded + jitter));
}

class ConcurrencyLimiter {
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly limit: number) {}

  async acquire(): Promise<() => void> {
    if (this.active < this.limit) {
      this.active++;
      let released = false;
      return () => {
        if (!released) {
          released = true;
          this.active--;
          const next = this.queue.shift();
          if (next) next();
        }
      };
    }
    return new Promise(resolve => {
      this.queue.push(() => {
        this.active++;
        let released = false;
        resolve(() => {
          if (!released) {
            released = true;
            this.active--;
            const next = this.queue.shift();
            if (next) next();
          }
        });
      });
    });
  }
}

export const geminiLimiter = new ConcurrencyLimiter(2);

export class GeminiProvider extends BaseAIProvider {
  readonly name = 'gemini';
  private readonly options: {
    readonly apiKey: string;
    readonly model: string;
    readonly fallbackModel?: string;
    readonly fallbackModels: readonly string[];
    readonly maxRetriesOn503?: number;
    readonly timeoutMs: number;
    readonly fetchImplementation: ProviderFetch;
  };
  private readonly endpointBase: string;
  readonly retryPolicy: GeminiRetryPolicy;
  readonly sleepFn: (ms: number) => Promise<void>;
  private lastRequestAtMs = 0;
  private readonly minRequestIntervalMs: number;
  lastFallbackReason: string | null = null;

  constructor(options: GeminiProviderOptions) {
    super();
    const model = options.model ?? DEFAULT_GEMINI_MODEL;
    const endpointBase = options.endpointBase ?? 'https://generativelanguage.googleapis.com/v1beta/models';
    this.endpointBase = endpointBase;
    this.minRequestIntervalMs = options.fetchImplementation ? 0 : 250;
    const rawFallbacks = [
      ...(options.fallbackModels ?? []),
      ...(options.fallbackModel ? [options.fallbackModel] : []),
    ];
    const seen = new Set<string>([model]);
    const fallbackModels: string[] = [];
    for (const candidate of rawFallbacks) {
      const trimmed = candidate.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        fallbackModels.push(trimmed);
      }
    }
    this.options = {
      apiKey: options.apiKey,
      model,
      fallbackModel: fallbackModels[0],
      fallbackModels,
      maxRetriesOn503: options.maxRetriesOn503,
      timeoutMs: options.timeoutMs ?? 15_000,
      fetchImplementation: options.fetchImplementation ?? fetch,
    };
    this.retryPolicy = {
      ...DEFAULT_GEMINI_RETRY_POLICY,
      ...(options.retryPolicy ?? {}),
    };
    this.sleepFn = options.sleepFn ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async complete(request: AIRequest): Promise<AIResponse> {
    if (request.signal?.aborted) {
      throw new Error('Provider request aborted.');
    }
    const releaseConcurrency = await geminiLimiter.acquire();
    try {
      if (request.signal?.aborted) {
        throw new Error('Provider request aborted.');
      }
      if (this.minRequestIntervalMs > 0) {
        const elapsed = Date.now() - this.lastRequestAtMs;
        if (elapsed < this.minRequestIntervalMs) {
          await this.sleepAbortable(this.minRequestIntervalMs - elapsed, request.signal);
        }
      }
      this.lastRequestAtMs = Date.now();
      return await this.executeComplete(request);
    } finally {
      releaseConcurrency();
    }
  }

  private async sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) return;
    if (signal?.aborted) throw new Error('Provider request aborted.');
    if (!signal) {
      await this.sleepFn(ms);
      return;
    }
    await Promise.race([
      this.sleepFn(ms),
      new Promise<never>((_, reject) => {
        const onAbort = () => reject(new Error('Provider request aborted.'));
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  }

  private async executeComplete(request: AIRequest): Promise<AIResponse> {
    if (!this.options.apiKey.trim()) throw new Error('Gemini API key is not configured.');
    const wantsJson = request.responseFormat === 'json';
    const extractsRequirements = request.taskType === AITaskType.RequirementExtraction;
    const rawSchema = request.responseSchema ?? (extractsRequirements ? REQUIREMENT_RESPONSE_SCHEMA : undefined);
    const responseSchema = wantsJson && rawSchema ? cleanGeminiSchema(rawSchema) : undefined;
    const parts = buildGeminiParts(request);
    const payload = {
      systemInstruction: { parts: [{ text: request.systemPrompt }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        ...(wantsJson ? {
          responseMimeType: 'application/json',
          ...(responseSchema ? { responseSchema } : {}),
        } : {}),
      },
    };

    const primaryModel = this.options.model;
    const modelsToExecute: string[] = [primaryModel, ...this.options.fallbackModels];
    const callerDeadlineAt = request.timeoutMs ? Date.now() + request.timeoutMs : undefined;

    let lastError: unknown;

    for (let mIdx = 0; mIdx < modelsToExecute.length; mIdx++) {
      if (request.signal?.aborted) break;
      if (callerDeadlineAt !== undefined && Date.now() >= callerDeadlineAt - 250) break;

      const currentModel = modelsToExecute[mIdx]!;
      // Gemini 4 shares the output budget with thinking. Use its model default
      // instead of carrying over the small answer caps used by older models.
      const generationConfig = /^gemini-4(?:[.-]|$)/.test(currentModel)
        ? { ...payload.generationConfig, thinkingConfig: { thinkingLevel: request.thinkingLevel ?? 'MEDIUM' } }
        : { ...payload.generationConfig, ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}) };
      const hasNextFallback = mIdx < modelsToExecute.length - 1;
      let nextDelayMs: number | undefined;

      for (let attempt = 0; attempt <= this.retryPolicy.maxRetries; attempt++) {
        if (request.signal?.aborted) {
          lastError = new Error('Provider request aborted.');
          break;
        }
        if (callerDeadlineAt !== undefined && Date.now() >= callerDeadlineAt - 250) {
          break;
        }
        if (attempt > 0) {
          const delayMs = nextDelayMs ?? calculateDelayWithJitter(attempt, this.retryPolicy);
          if (callerDeadlineAt !== undefined && Date.now() + delayMs >= callerDeadlineAt - 250) {
            break;
          }
          console.warn(
            `[GeminiProvider] Transient error on model "${currentModel}" (attempt ${attempt}/${this.retryPolicy.maxRetries}). Retrying in ${delayMs}ms...`,
          );
          await this.sleepAbortable(delayMs, request.signal);
          nextDelayMs = undefined;
        }

        try {
          const endpoint = `${this.endpointBase}/${encodeURIComponent(currentModel)}:generateContent`;
          const baseTimeout = hasNextFallback
            ? Math.min(this.options.timeoutMs, 12_000)
            : this.options.timeoutMs;
          const remainingBudget = callerDeadlineAt !== undefined
            ? Math.max(500, callerDeadlineAt - Date.now())
            : baseTimeout;
          const perAttemptTimeout = Math.min(baseTimeout, remainingBudget);
          const result = await postJson(
            {
              apiKey: this.options.apiKey,
              model: currentModel,
              endpoint,
              timeoutMs: perAttemptTimeout,
              signal: request.signal,
              fetchImplementation: this.options.fetchImplementation,
            },
            { 'x-goog-api-key': this.options.apiKey },
            { ...payload, generationConfig },
          );
          const content = this.extractOutputText(result.body);
          const parsed = wantsJson ? parseJsonContent(content) : undefined;
          const rawUsage = asRecord(result.body.usageMetadata);
          return response(
            content,
            parsed,
            usage(rawUsage.promptTokenCount, rawUsage.candidatesTokenCount, rawUsage.totalTokenCount),
            currentModel,
            result.latencyMs,
          );
        } catch (err) {
          lastError = err;
          const status = extractHttpStatus(err);

          // 1. If auth error (401, 403), throw immediately - no retry, no fallback
          if (isAuthHttpError(status)) {
            throw err;
          }

          // 2. If 404 and another fallback model exists, immediately cascade without retrying
          if (status === 404 && hasNextFallback) {
            console.warn(
              `[GeminiProvider] Model "${currentModel}" returned 404. Cascading immediately to "${modelsToExecute[mIdx + 1]}"...`,
            );
            break;
          }

          // 3. If client error (400, or terminal 404), throw immediately - no retry
          if (status === 400 || status === 404) {
            throw err;
          }

          const isTimeout = err instanceof Error && (err.message.includes('timed out') || err.name === 'AbortError');
          const isTransient = isTransientHttpError(status, err);
          const isSafetyOrParseError = err instanceof AISafetyError;

          // 4. If NOT transient, NOT timeout, and NOT recoverable safety/parse error, throw immediately
          if (!isTransient && !isTimeout && !isSafetyOrParseError) {
            throw err;
          }

          const isRateLimited = status === 429;
          const isServiceUnavailable = status === 503 || (err instanceof Error && /503|UNAVAILABLE|high demand|overloaded/i.test(err.message));
          const maxRetriesForError = (isTimeout || isSafetyOrParseError || (isRateLimited && callerDeadlineAt !== undefined)) && hasNextFallback
            ? 0
            : isRateLimited && callerDeadlineAt !== undefined
              ? 0
              : isServiceUnavailable && hasNextFallback
                ? Math.min(this.retryPolicy.maxRetries, this.options.maxRetriesOn503 ?? 1)
                : this.retryPolicy.maxRetries;

          if (attempt >= maxRetriesForError) {
            console.warn(
              `[GeminiProvider] Retries exhausted for model "${currentModel}" on transient error (status ${status ?? 'parse/safety'}).`,
            );
            break; // move to next fallback model if available
          }

          // Fast 503 backoff when fallback models are queued so cascading completes well under 4s
          const retryAfterMs = err instanceof HttpProviderError ? err.retryAfterMs : undefined;
          if (isServiceUnavailable && hasNextFallback) {
            const cappedBase = Math.min(this.retryPolicy.initialDelayMs, 500);
            const jitter = Math.round(cappedBase * this.retryPolicy.jitterRatio * (Math.random() * 2 - 1));
            nextDelayMs = retryAfterMs !== undefined
              ? Math.min(1000, Math.max(50, retryAfterMs))
              : Math.max(20, cappedBase + jitter);
          } else {
            nextDelayMs = calculateDelayWithJitter(attempt + 1, this.retryPolicy, retryAfterMs);
          }
        }
      }

      if (hasNextFallback) {
        const statusCode = extractHttpStatus(lastError);
        const reasonMsg = sanitizeSecrets(
          lastError instanceof Error ? lastError.message : `status ${statusCode ?? 'transient'}`,
        ).slice(0, 180);
        this.lastFallbackReason = `${currentModel} -> ${modelsToExecute[mIdx + 1]} (${reasonMsg})`;
        console.warn(
          `[GeminiProvider] Model "${currentModel}" temporarily unavailable (${statusCode ?? 'transient'}). Falling back to "${modelsToExecute[mIdx + 1]}"...`,
        );
      }
    }

    if (lastError instanceof Error) {
      throw new Error(sanitizeSecrets(lastError.message));
    }
    throw new Error('Gemini completion failed across all models.');
  }

  async *stream(request: AIRequest): AsyncIterable<AIChunk> {
    const completed = await this.complete(request);
    yield { content: completed.content, isComplete: true };
  }

  async isAvailable(): Promise<boolean> {
    return this.options.apiKey.trim().length > 0;
  }

  getModelInfo(): ModelInfo {
    return { provider: this.name, model: this.options.model, contextWindow: 1000000, supportsJson: true, supportsStreaming: false };
  }

  private extractOutputText(envelope: Record<string, unknown>): string {
    const candidates = Array.isArray(envelope.candidates) ? envelope.candidates : [];
    for (const candidate of candidates) {
      const parts = asRecord(asRecord(candidate).content).parts;
      const arr = Array.isArray(parts) ? parts : [];
      // Prefer non-thought text parts (Gemini thinking models)
      const answerParts = arr
        .map(p => asRecord(p))
        .filter(p => !p.thought && typeof p.text === 'string' && (p.text as string).trim());
      if (answerParts.length > 0) {
        return answerParts.map(p => p.text as string).join('\n');
      }
    }
    throw new AISafetyError('Gemini response contained no output text.');
  }
}

export function cleanGeminiSchema(schema: unknown): unknown {
  if (schema === null || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(cleanGeminiSchema);
  const out: Record<string, unknown> = {};
  const record = schema as Record<string, unknown>;
  const unsupportedKeys = new Set([
    'additionalProperties',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'minimum',
    'maximum',
    'minItems',
    'maxItems',
    '$schema',
    '$id',
  ]);
  for (const [k, v] of Object.entries(record)) {
    if (unsupportedKeys.has(k)) continue;
    // Gemini response_schema requires enum values to be strings; strip non-string enums
    if (k === 'enum' && Array.isArray(v)) {
      if (record.type === 'integer' || record.type === 'number') {
        continue;
      }
      out[k] = v.map(item => String(item));
      continue;
    }
    out[k] = cleanGeminiSchema(v);
  }
  return out;
}

/** Image media types accepted as Gemini inline image parts. */
export const GEMINI_SUPPORTED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/heic',
  'image/heif',
]);

/**
 * Build Gemini request parts from the typed request (recovery Phase 4, P8).
 * The text prompt is ONE text part; every image in `request.images` becomes
 * its own `inlineData` part. Prompt wording is never inspected, so changing a
 * prompt can no longer silently turn an image into a multi-MB text string.
 */
export function buildGeminiParts(request: Pick<AIRequest, 'userPrompt' | 'images'>): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [{ text: request.userPrompt }];
  for (const [index, image] of (request.images ?? []).entries()) {
    const mimeType = image.mimeType.trim().toLowerCase();
    if (!GEMINI_SUPPORTED_IMAGE_MIME_TYPES.has(mimeType)) {
      throw new AISafetyError(`Image part ${index} has unsupported media type "${image.mimeType}" for Gemini.`);
    }
    if (image.data.startsWith('data:')) {
      throw new AISafetyError(`Image part ${index} must be raw base64, not a data URL.`);
    }
    const data = image.data.replace(/\s+/g, '');
    if (data.length === 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new AISafetyError(`Image part ${index} is not valid base64 image data.`);
    }
    parts.push({ inlineData: { mimeType, data } });
  }
  return parts;
}
