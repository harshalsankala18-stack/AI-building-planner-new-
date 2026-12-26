import { randomUUID, createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  canonicalGeometryHash,
  layoutStrategies,
  accessDecision,
  qualifyLayouts,
  intentProblem,
  designSignature,
  previewRejection,
  type Building,
  type DesignSignature,
  type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { evaluateVerticalOpeningContinuity } from '@ai-floor-planner/geometry-engine';
import { sessionForRequest } from './auth-routes.js';
import { handleProjectGeneration } from './generation-routes.js';
import { handlePascalSceneRoute } from './pascal-scene-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';

type Candidate = { id: string; seed: number; hash: string; signature: DesignSignature; bytes: Buffer };
type SearchHistory = { expiresAt: number; keys: Set<string>; seen: DesignSignature[] };
type Batch = {
  history: SearchHistory;
  id: string;
  owner: string;
  inputHash: string;
  config: MultiSheetApartmentConfig;
  wizardBrief: unknown;
  expiresAt: number;
  attempts: number;
  receipts: Map<string, { reason: string } | { slot: number; candidateId: string; warnings: string[]; regulatory: string }>;
  options: Candidate[];
  replacements: number[];
  seen: DesignSignature[];
  running: boolean;
  controller?: AbortController;
  selection?: string;
  applied?: { id: string; revision: number; geometryHash: string };
  cancelled: boolean;
};
type Send = (response: ServerResponse, status: number, body: unknown) => void;
const ttlMs = 30 * 60 * 1000;
const view = (b: Batch) => ({
  id: b.id,
  inputHash: b.inputHash,
  projectId: b.config.projectId,
  expectedBaseRevision: 0,
  expiresAt: b.expiresAt,
  attempts: b.attempts,
  applying: Boolean(b.selection),
  applied: b.applied,
  options: b.options.map(({ id, hash, seed }) => ({ id, hash, seed })),
});
const digest = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex');
const read = (candidate: Candidate): Building => JSON.parse(gunzipSync(candidate.bytes).toString('utf8'));

// Session-scoped, bounded single-process drafts. They are never project-list entries.
// Only fresh projects can be created here. Existing plans use the locked revision path.
export function createPlanBatches(now = Date.now, generate: (body:unknown, deps:Parameters<typeof handleProjectGeneration>[1], signal?:AbortSignal)=>ReturnType<typeof handleProjectGeneration> = handleProjectGeneration) {
  const batches = new Map<string, Batch>();
  // A new-project wizard mints a new UUID on every click. Scope history
  // by owner and normalized inputs, never by that transient UUID alone.
  const histories = new Map<string, SearchHistory>();
  function purge() {
    for (const [key, h] of histories) if (h.expiresAt <= now()) histories.delete(key);
    for (const [id, b] of batches)
      if (!b.selection && (b.cancelled || b.expiresAt <= now())) batches.delete(id);
  }
  return async function route(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    repo: ProjectRepository,
    readBody: (req: IncomingMessage, maxBytes: number) => Promise<string>,
    send: Send,
  ) {
    const match =
      /^\/api\/projects\/generation-batches(?:\/([a-f0-9-]+)(?:\/(next|apply|cancel|replace))?)?$/.exec(
        url.pathname,
      );
    if (!match) return false;
    res.setHeader('Cache-Control', 'private, no-store');
    const fail = (status: number, code: string, message: string) => {
      send(res, status, { error: { code, message } });
      return true;
    };
    const session = sessionForRequest(req);
    if (!session) return fail(401, 'SESSION_REQUIRED', 'Sign in to compare plans.');
    const owner = digest([session.user.id, session.token]);
    const [, id, action] = match;
    if (req.method !== (id && !action ? 'GET' : 'POST'))
      return fail(405, 'METHOD', 'Unsupported batch method.');
    purge();
    const b = id ? batches.get(id) : undefined;
    if (id && (!b || b.owner !== owner))
      return fail(404, 'BATCH_MISSING', 'Preview expired or unavailable. Start a new comparison.');
    let payload;
    try {
      payload = req.method === 'POST' ? JSON.parse(await readBody(req, 2 * 1024 * 1024)) : {};
    } catch {
      return fail(400, 'INVALID_JSON', 'Send a valid comparison request under 2 MiB.');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return fail(400, 'INVALID_INPUT', 'Invalid comparison request.');
    if (!b) {
      const config = payload.config as MultiSheetApartmentConfig;
      if (
        !config?.buildingShape ||
        !config.units?.length ||
        payload.expectedBaseRevision !== 0 ||
        !Number.isSafeInteger(config.generationSeed) ||
        Number(config.generationSeed) < 1
      )
        return fail(400, 'NEW_BRIEF_REQUIRED', 'Send a full new-project brief, seed and base revision zero.');
      if (
        batches.size >= 16 ||
        [...batches.values()].filter((d) => d.owner === owner && !d.applied).length >= 4
      )
        return fail(429, 'BATCH_LIMIT', 'Close a comparison before starting another.');
      const batchId = randomUUID();
      const normalized = { ...config, projectId: randomUUID() };
      const scope = digest([owner, { ...config, projectId: undefined, generationSeed: undefined }]);
      const history = histories.get(scope) ?? { expiresAt: now() + ttlMs, keys: new Set<string>(), seen: [] };
      if (histories.size >= 64 && !histories.has(scope)) histories.delete(histories.keys().next().value!);
      history.expiresAt = now() + ttlMs;
      histories.set(scope, history);
      const draft: Batch = {
        history,
        id: batchId,
        owner,
        config: normalized,
        wizardBrief: payload.wizardBrief,
        inputHash: digest([normalized, payload.wizardBrief]),
        expiresAt: now() + ttlMs,
        attempts: 0,
        receipts: new Map(),
        options: [],
        replacements: [],
        seen: history.seen,
        running: false,
        cancelled: false,
      };
      batches.set(batchId, draft);
      const expire = () => {
        if (draft.selection) setTimeout(expire, 5000).unref();
        else batches.delete(batchId);
      };
      setTimeout(expire, ttlMs).unref();
      send(res, 201, view(draft));
      return true;
    }
    // A slow body may finish after another tab has cancelled the draft.
    if (b.cancelled || now() >= b.expiresAt || batches.get(b.id) !== b)
      return fail(410, 'EXPIRED', 'This comparison is closed.');
    if (!action) {
      send(res, 200, view(b));
      return true;
    }
    if (
      payload.inputHash !== b.inputHash ||
      payload.projectId !== b.config.projectId ||
      payload.expectedBaseRevision !== 0
    )
      return fail(409, 'STALE_BRIEF', 'Project or brief changed. Reopen the comparison.');
    if (b.applied) {
      if (
        action === 'apply' &&
        payload.candidateId === b.applied.id &&
        payload.hash === b.applied.geometryHash
      ) {
        send(res, 200, { ...b.applied, projectId: b.config.projectId, idempotentReplay: true });
        return true;
      }
      return fail(409, 'ALREADY_APPLIED', 'A selection was already saved.');
    }
    if (b.selection) return fail(409, 'APPLY_IN_PROGRESS', 'A selection is being saved.');
    if (action === 'cancel') {
      b.cancelled = true;
      b.controller?.abort();
      batches.delete(b.id);
      send(res, 200, { cancelled: true });
      return true;
    }
    if (b.running) return fail(409, 'BUSY', 'A layout is still being evaluated.');
    if (action === 'replace') {
      if (
        !Array.isArray(payload.keep) ||
        payload.keep.some((v: unknown) => !b.options.some((o) => o.hash === v))
      )
        return fail(409, 'INVALID_PINS', 'Only current options can be retained.');
      if (b.attempts >= 18)
        return fail(
          409,
          'SEARCH_COMPLETE',
          'Comparison budget reached. Existing previews are still available.',
        );
      // Reserve slots, keeping the actual gzip snapshots available until
      // a distinct validated replacement exists for each slot.
      b.replacements = b.options.flatMap((o, i) => (payload.keep.includes(o.hash) ? [] : [i]));
      send(res, 200, view(b));
      return true;
    }
    if (action === 'apply') {
      const c = b.options.find((o) => o.id === payload.candidateId && o.hash === payload.hash);
      if (!c) return fail(409, 'MISSING_SELECTION', 'Select a current preview.');
      const building = read(c);
      if (building.projectId !== b.config.projectId || canonicalGeometryHash(building) !== c.hash)
        return fail(409, 'PREVIEW_MISMATCH', 'Stored preview identity failed.');
      b.selection = c.id;
      try {
        const canonical = new URL('/api/projects/' + building.projectId + '/canonical', url);
        // Delegate to the existing canonical validator, CAS and scene compiler.
        const body = JSON.stringify({
          building,
          source: 'generation',
          expectedBaseRevision: 0,
          idempotencyKey: b.id + '-' + c.id,
        });
        if (Buffer.byteLength(body) > 20 * 1024 * 1024)
          return fail(413, 'PREVIEW_TOO_LARGE', 'Design exceeds the canonical save limit.');
        await handlePascalSceneRoute(
          req,
          res,
          canonical,
          async () => body,
          (response, status, result) => {
            if (status === 200) {
              const record = result as { revision: number; geometryHash: string };
              b.applied = { id: c.id, revision: record.revision, geometryHash: record.geometryHash };
              b.options = [];
              send(response, status, { ...b.applied, projectId: building.projectId });
              return;
            }
            send(response, status, result);
          },
          {},
          { repository: repo, internalSnapshotPut: true },
        );
      } finally {
        b.selection = undefined;
      }
      return true;
    }
    // A response can be lost after publication. Replay the original
    // compressed candidate without another solve or a second slot.
    const key = payload.attemptId;
    if (key !== undefined && (typeof key !== 'string' || !/^[a-f0-9-]{36}$/.test(key)))
      return fail(400, 'INVALID_ATTEMPT', 'Invalid comparison attempt.');
    const receipt = b.receipts.get(key);
    if (receipt) {
      if ('reason' in receipt) {
        send(res, 200, { ...view(b), reason: receipt.reason, replay: true });
        return true;
      }
      const c = b.options[receipt.slot];
      if (!c || c.id !== receipt.candidateId)
        return fail(409, 'REPLACED', 'This preview has already been replaced.');
      send(res, 200, {
        ...view(b), slot: receipt.slot, replay: true,
        candidate: {
          id: c.id, hash: c.hash, seed: c.seed, building: read(c),
          warnings: receipt.warnings, regulatory: receipt.regulatory,
        },
      });
      return true;
    }
    if ((b.options.length >= 4 && !b.replacements.length) || b.attempts >= 18)
      return fail(409, 'SEARCH_COMPLETE', 'Comparison budget reached. Review the available layouts.');
    b.running = true;
    try {
      const problem = intentProblem(b.config);
      if (problem) return fail(422, 'BRIEF_CONFLICT', problem);
      const pick = layoutStrategies(b.config).find((s) => !b.history.keys.has(s.key));
      const strategy = pick?.proposal;
      if (!strategy)
        return fail(409, 'SEARCH_COMPLETE', 'No untried access strategies remain within this brief.');
      b.history.keys.add(pick!.key);
      b.attempts++;
      const seed = strategy.seed;
      const config = {
        ...structuredClone(b.config),
        generationSeed: seed,
        interiorAccess: accessDecision(strategy),
      };
      const controller = new AbortController();
      b.controller = controller;
      const closed = () => controller.abort();
      res.once?.('close', closed);
      const attempt = await generate({ config, seed, deterministicOnly: true }, { gemini: null }, controller.signal)
        .finally(()=>{res.off?.('close',closed);b.controller=undefined;});
      if (controller.signal.aborted || attempt.status>=500) {
        b.history.keys.delete(pick!.key);
        if (controller.signal.aborted) return fail(410,'EXPIRED','This comparison is closed.');
        return fail(503,'SOLVER_UNAVAILABLE','Comparison was interrupted. Retry within this brief.');
      }
      if (b.cancelled || now() >= b.expiresAt) return fail(410, 'EXPIRED', 'This comparison is closed.');
      const j = attempt.json as {
        building?: Building;
        regulatoryStatus?: string;
        validationReport?: { isValid?: boolean; geometryHealthy?: boolean; warnings?: { code: string }[] };
        error?: { message?: string };
      };
      const model = j.building;
      const exclude = (reason: string) => {
        if (key) b.receipts.set(key, { reason });
        send(res, 200, { ...view(b), reason });
        return true;
      };
      if (attempt.status !== 200 || !model)
        return exclude(j.error?.message ?? 'No valid solution for this attempt.');
      if (model.projectId !== config.projectId) return exclude('Project mismatch.');
      const reason = previewRejection(
        config,
        model,
        j.validationReport?.isValid === true &&
          j.validationReport.geometryHealthy === true &&
          j.regulatoryStatus !== 'VIOLATION',
      );
      if (reason) return exclude(reason);
      const vertical = evaluateVerticalOpeningContinuity(model);
      if (!vertical.verified) return exclude('Vertical openings require review · ' + vertical.status);
      const signature = designSignature(model);
      if (
        !qualifyLayouts(
          signature.dwellings!,
          b.seen.map((x) => x.dwellings!),
          config.buildingShape!,
          model.qualityScore!.totalScore,
        )
      )
        return exclude('Repeated layout or insufficient change in circulation.');
      const snapshot = {
        ...model,
        metadata: {
          ...model.metadata,
          generationBrief: {
            ...model.metadata.generationBrief,
            units: config.units,
            generationSeed: seed,
            interiorAccess: config.interiorAccess,
            requestedBuildingShape: config.buildingShape,
            effectiveBuildingShape: config.buildingShape,
            wizardBrief: b.wizardBrief,
            source: 'DETERMINISTIC',
          },
        },
      } as Building;
      const json = JSON.stringify(snapshot);
      if (Buffer.byteLength(json) > 19 * 1024 * 1024)
        return exclude('Plan exceeds the preview storage limit.');
      const bytes = gzipSync(json, { level: 1 });
      if (bytes.length > 3 * 1024 * 1024) return exclude('Plan exceeds the temporary storage limit.');
      const c = { id: randomUUID(), hash: canonicalGeometryHash(snapshot), seed, signature, bytes };
      b.seen.push(signature);
      const slot = b.replacements.shift() ?? b.options.length;
      b.options[slot] = c;
      const warnings = [...new Set(j.validationReport?.warnings?.map((w) => w.code))];
      const regulatory = j.regulatoryStatus ?? 'NOT_VERIFIED';
      if (key) b.receipts.set(key, { slot, candidateId: c.id, warnings, regulatory });
      send(res, 200, {
        ...view(b),
        slot,
        candidate: {
          id: c.id,
          hash: c.hash,
          seed,
          building: read(c),
          warnings,
          regulatory,
        },
      });
      return true;
    } finally {
      b.running = false;
    }
  };
}
