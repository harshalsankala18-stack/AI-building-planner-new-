import { evaluatePlotShapeFeasibility } from '@ai-floor-planner/core';
import type { MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import {
  executeAuditedPlanningPipeline,
  auditWingPlan, scoreArchitecturalPlan, evaluateArchitecturalComplianceScore,
  generateApartmentOutcome,
  withMepEngineering,
  PipelineProgressEmitter,
  type PipelineStageId,
} from '@ai-floor-planner/planning-engine';

const LIVE_STAGES: PipelineStageId[] = [
  'PLOT_BOUNDARY_SOLVE',
  'UNIT_SPATIAL_SLICING',
  'WALL_AND_OPENING_TOPOLOGY',
  'COLUMN_AND_BEAM_GRID',
  'GEOMETRY_ZERO_ERROR_AUDIT',
  'UDCPR_CHECK',
];

class PlanRejected extends Error {}

async function tryBackendHybridGeneration(config: MultiSheetApartmentConfig) {
  if (typeof fetch !== 'function') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const timeout = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, 45_000) : null;
  const emitter = new PipelineProgressEmitter();
  emitter.subscribe(progress => self.postMessage({ type: 'progress', progress }));
  let stageIdx = 0;
  emitter.startStage(LIVE_STAGES[0]!);
  const stageTicker = setInterval(() => {
    if (stageIdx < LIVE_STAGES.length - 1) {
      emitter.completeStage(LIVE_STAGES[stageIdx]!);
      stageIdx += 1;
      emitter.startStage(LIVE_STAGES[stageIdx]!);
    }
  }, 550);
  try {
    const response = await fetch('/api/v1/projects/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config,
        seed: config.generationSeed ?? 1,
        rejectedTopologyHashes: config.rejectedTopologyHashes ?? [],
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (response.status === 422) {
      const rejection = await response.json().catch(() => ({}));
      throw new PlanRejected(rejection.error?.message ?? 'The requested plan cannot be generated.');
    }
    if (!response.ok && response.status !== 404) {
      const errBody = await response.json().catch(() => ({}));
      const detail = (errBody as { error?: { message?: string } })?.error?.message;
      throw new PlanRejected(detail ? `Generation failed (HTTP ${response.status}): ${detail}` : `The generation service returned HTTP ${response.status}.`);
    }
    if (!response.ok) return null;
    const payload = (await response.json()) as {
      building?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['building'];
      validationReport?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['validationReport'];
      regulatoryStatus?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['regulatoryStatus'];
      udcprReport?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['udcprReport'];
      warnings?: unknown;
    };
    if (!payload || !payload.building || !Array.isArray(payload.building.floors)) {
      throw new PlanRejected('Generation response did not include a valid building payload.');
    }
    while (stageIdx < LIVE_STAGES.length) {
      emitter.completeStage(LIVE_STAGES[stageIdx]!);
      stageIdx += 1;
      if (stageIdx < LIVE_STAGES.length) emitter.startStage(LIVE_STAGES[stageIdx]!);
    }
    emitter.startStage('COMPLETE');
    emitter.completeStage('COMPLETE', payload.validationReport?.errors, payload.validationReport, payload.udcprReport);
    return {
      building: payload.building,
      validationReport: payload.validationReport,
      regulatoryStatus: payload.regulatoryStatus,
      udcprReport: payload.udcprReport,
      warnings: Array.isArray(payload.warnings)
        ? payload.warnings.filter((w): w is string => typeof w === 'string')
        : [],
    };
  } catch (error) {
    if (error instanceof PlanRejected) throw error;
    const isAbort = timedOut || (error instanceof Error && (error.name === 'AbortError' || /abort|canceled|cancelled/i.test(error.message)));
    if (isAbort) {
      emitter.failStage(
        LIVE_STAGES[stageIdx] ?? 'PLOT_BOUNDARY_SOLVE',
        new Error('POST /api/v1/projects/generate exceeded 45s timeout or was canceled.'),
      );
      throw new PlanRejected('Project generation request timed out or was canceled after 45s. Click Retry Generation to try again.');
    }
    if (typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new PlanRejected(`Network error calling generation service: ${detail}`);
    }
    return null;
  } finally {
    clearInterval(stageTicker);
    if (timeout) clearTimeout(timeout);
  }
}

self.onmessage = async (event: MessageEvent<MultiSheetApartmentConfig>) => {
  try {
    const preflight = evaluatePlotShapeFeasibility(event.data);
    if (!preflight.feasible) throw new PlanRejected(preflight.reason);
    const backendResult = await tryBackendHybridGeneration(event.data);
    if (backendResult) {
      self.postMessage({ type: 'complete', result: backendResult });
      return;
    }
    const result = await executeAuditedPlanningPipeline(event.data, progress => self.postMessage({ type: 'progress', progress }));
    const enrichedBuilding = result.building.mepEngineering
      ? result.building
      : withMepEngineering(result.building);
    const quality=scoreArchitecturalPlan(enrichedBuilding);
    const compliance=evaluateArchitecturalComplianceScore(enrichedBuilding,{config:event.data});
    const audit=auditWingPlan(enrichedBuilding,quality.totalScore,compliance.redConflictCount);
    // Only unbuildable plans are rejected; proportion advisories travel as warnings.
    if(audit.blocking.length)throw new PlanRejected(audit.blocking.join(' '));
    const warnings=[...preflight.advisories,...audit.warnings];
    self.postMessage({ type: 'complete', result: { ...result, warnings, building: {...enrichedBuilding,qualityScore:quality,
      metadata:{...enrichedBuilding.metadata,spaceStrategy:{aiGuided:false,repairPasses:0,audit,strategySummary:'Offline deterministic plan.'}}} } });
  } catch (error) {
    if (error instanceof PlanRejected) {
      self.postMessage({ type: 'error', message: error.message });
      return;
    }
    const outcome = generateApartmentOutcome(event.data);
    if (outcome.status === 'PLAN') {
      // Preserve any plan produced despite a later orchestration failure.
      self.postMessage({ type: 'error', outcome, message: `A reviewable plan was generated, but pipeline processing failed: ${error instanceof Error ? error.message : String(error)}` });
    } else {
      self.postMessage({ type: 'error', outcome, message: `${outcome.status}: ${outcome.reason}`
        + (outcome.alternative ? ` Generated alternative (requires review): ${outcome.alternativeChanges.join(' ')}` : ' No verified alternative was found in the bounded search.') });
    }
  }
};
