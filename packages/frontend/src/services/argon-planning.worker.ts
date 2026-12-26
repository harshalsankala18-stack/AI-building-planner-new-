import { intentProblem,normalizeAreaConfig, evaluatePlotShapeFeasibility, requireAreaFeasibility } from '@ai-floor-planner/core';
import type { MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import { prepareLocalSite, placeLocalSite } from './local-site';
import type { FitRequest, FitReply } from './floor-capacity';
// Keep provider and CAD dependencies out of the offline module worker.
import { synthesizeCanonicalBuilding } from '@ai-floor-planner/ai-orchestration/dist/apartment/canonical-synthesizer';
import {
  executeAuditedPlanningPipeline,
  apartmentBudgetFailure, auditWingPlan, scoreArchitecturalPlan, evaluateArchitecturalComplianceScore,
  generateApartmentOutcome,
  withAreaAssessment, isMeasuredFamily,rankedAdaptiveSpansForParcel,configForInscribedSpan,
} from '@ai-floor-planner/planning-engine';

// Allow the server's solve budget plus time for transfer and reading the full building.
// The endpoint sends a single result. It does not report intermediate solver stages.
const PROJECT_GENERATION_TIMEOUT_MS = 180_000;

class PlanRejected extends Error {}

async function tryBackendHybridGeneration(config: MultiSheetApartmentConfig) {
  // An explicitly offline build can run locally. Never replace a failed API
  // request with a different local plan, including when a proxy returns 404.
  if (self.location.protocol === 'file:') return null;
  if (typeof fetch !== 'function' || typeof AbortController !== 'function') {
    throw new PlanRejected('This browser cannot send a project generation request.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PROJECT_GENERATION_TIMEOUT_MS);
  try {
    self.postMessage({ type: 'request', timeoutMs: PROJECT_GENERATION_TIMEOUT_MS });
    const response = await fetch('/api/v1/projects/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config,
        deterministicOnly: (config as MultiSheetApartmentConfig & {deterministicPreview?:boolean}).deterministicPreview===true,
        seed: config.generationSeed ?? 1,
        rejectedTopologyHashes: config.rejectedTopologyHashes ?? [],
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const rejection = await response.json().catch(() => null);
      const message = typeof rejection?.error?.message === 'string' ? rejection.error.message.trim() : '';
      if (response.status === 422) {
        if (['AREA_REQUIREMENTS_UNMET', 'PLAN_QUALITY_ERROR'].includes(rejection?.error?.code) &&
            rejection.diagnosticCandidate?.metadata?.areaAssessment) {
          return {
            diagnostic: rejection.diagnosticCandidate,
            message: message || 'The requested plan cannot be generated.',
            errorCode: rejection.error.code as string,
            udcprReport: rejection.udcprReport,
            validationReport: rejection.validationReport,
            projectStatus: rejection.projectStatus,
            requestConfig: config,
          };
        }
        throw new PlanRejected(message || 'The requested plan cannot be generated.');
      }
      throw new PlanRejected(message ? `Generation failed (HTTP ${response.status}): ${message}` : `The generation service returned HTTP ${response.status}.`);
    }
    const payload = (await response.json()) as {
      building?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['building'];
      validationReport?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['validationReport'];
      regulatoryStatus?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['regulatoryStatus'];
      udcprReport?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>>['udcprReport'];
      warnings?: unknown;
    };
    controller.signal.throwIfAborted();
    if (!payload?.building?.id || !payload.building.projectId || !payload.building.metadata ||
        !Array.isArray(payload.building.floors) || !payload.building.floors.length) {
      throw new PlanRejected('Generation response did not include a valid building payload.');
    }
    if (config.projectId && payload.building.projectId !== config.projectId) {
      throw new PlanRejected('The generation service returned a different project. No changes were applied.');
    }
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
    if (controller.signal.aborted) {
      throw new PlanRejected(`Project generation timed out after ${PROJECT_GENERATION_TIMEOUT_MS / 1000}s while waiting for the complete response. You can retry this request.`);
    }
    if (error instanceof PlanRejected) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new PlanRejected('The project generation request was canceled.');
    }
    if (error instanceof SyntaxError) throw new PlanRejected('The generation service returned invalid JSON.');
    const detail = error instanceof Error ? error.message : String(error);
    throw new PlanRejected(`Network error calling generation service: ${detail}`);
  } finally {
    clearTimeout(timeout);
  }
}

// This local what-if search does not save a project or send prompts to a
// provider. A positive result requires a measured floor, never an estimate.
async function checkCapacity(request: FitRequest): Promise<FitReply> {
  let message = 'No exact layout passed the checks for these inputs.';
  for (const input of request.fitCandidates) {
    try {
      const normalized = normalizeAreaConfig(input);
      const site = prepareLocalSite(normalized);
      const config = site?.config ?? normalized;
      requireAreaFeasibility(config);
      if (!evaluatePlotShapeFeasibility(config).feasible) continue;
      const result = await executeAuditedPlanningPipeline(config, () => {});
      const b = site ? placeLocalSite(withAreaAssessment(result.building),site).building : withAreaAssessment(result.building);
      const report = b.metadata.areaAssessment;
      const floor = report?.floors?.[0];
      const budget = report?.floorBudgets?.[0];
      if (!floor || !budget || !floor.verified || report?.outcome !== 'EXACT' ||
          !report.floors?.every(f=>f.verified) || !result.validationReport.isValid ||
          b.metadata.heightAudit?.errors.length || result.regulatoryStatus === 'VIOLATION' ||
          apartmentBudgetFailure(report,b.metadata.generationBrief?.areaRequirements)) continue;
      const residential = b.floors.filter(f=>f.floorUse==='RESIDENTIAL');
      if (!residential.length || report.rows.length!==config.flatsPerFloor*residential.length ||
          residential.some(f=>f.buildingShape!==config.buildingShape ||
            f.apartmentUnits?.length!==config.flatsPerFloor ||
            f.rooms.some(r=>r.unitId && r.ventilation?.meetsOpeningTargets===false))) continue;
      const compliance=evaluateArchitecturalComplianceScore(b,{config});
      if (compliance.redConflictCount ||
          auditWingPlan(b,scoreArchitecturalPlan(b).totalScore,compliance.redConflictCount).blocking.length) continue;
      const parking = report.parking;
      if (budget.loadingPct == null || budget.carpetSqFt == null || budget.commonSqFt == null ||
          budget.builtUpSqFt == null) continue;
      return {fit:{count:config.flatsPerFloor,carpet:budget.carpetSqFt,common:budget.commonSqFt,
        court:floor.voidMm2/92903.04,loading:budget.loadingPct,builtUp:budget.builtUpSqFt,
        floorArea:(floor.grossMm2-floor.voidMm2)/92903.04,
        parkingReview:!!parking && (parking.status==='SHORTFALL' || parking.connectedIds.length!==parking.markedIds.length)}};
    } catch (error) {
      if (error instanceof Error) message = error.message;
    }
  }
  return {fit:null,message};
}

self.onmessage = async (event: MessageEvent<MultiSheetApartmentConfig | FitRequest>) => {
  if ('fitCandidates' in event.data) {
    self.postMessage(await checkCapacity(event.data));
    return;
  }
  try {
    const config = normalizeAreaConfig(event.data);
    requireAreaFeasibility(config);
    const preflight = evaluatePlotShapeFeasibility(config);
    if (!preflight.feasible) throw new PlanRejected(preflight.reason);
    const backendResult = await tryBackendHybridGeneration(config);
    if (backendResult) {
      if (backendResult.diagnostic) {
        self.postMessage({ type: 'error', ...backendResult });
        return;
      }
      self.postMessage({ type: 'complete', result: backendResult });
      return;
    }
    const site = prepareLocalSite(config);
    const local = site?.config ?? config;
    let pipeline = await executeAuditedPlanningPipeline(local, progress => self.postMessage({ type: 'progress', progress }));
    // Use the API's single synthesis pass for measured apartments. It adds
    // interiors and services without replacing the measured openings or grid.
    const synthesized = withAreaAssessment(synthesizeCanonicalBuilding(pipeline.building));
    let placed:ReturnType<typeof placeLocalSite>|undefined;
    if(site){
      try{placed=placeLocalSite(synthesized,site);}
      catch(original){
        const spans=rankedAdaptiveSpansForParcel(site.parcel,site.buildable.regions).slice(0,2);
        for(const span of spans){
          try{
            const candidate=await executeAuditedPlanningPipeline(configForInscribedSpan(local,span));
            if(!candidate.validationReport.isValid)continue;
            placed=placeLocalSite(synthesizeCanonicalBuilding(candidate.building),site,span);
            pipeline=candidate;
            break;
          }catch(error){
            if(!(error instanceof Error))throw error;
          }
        }
        if(!placed)throw original;
      }
    }
    const enrichedBuilding = placed?.building ?? synthesized;
    const unmet=intentProblem(config,enrichedBuilding);
    if(unmet)throw new PlanRejected(unmet);
    const result = placed ? { ...pipeline, ...placed, validationReport: {
      ...pipeline.validationReport, ...placed.validationReport, isValid: pipeline.validationReport.isValid && placed.validationReport.isValid,
    }} : pipeline;
    if (enrichedBuilding.metadata.areaAssessment?.status === 'BLOCKED' && config.areaMode !== 'auto_built_up') {
      self.postMessage({ type: 'error', diagnostic: enrichedBuilding, message: 'No verified exact fit was found.' });
      return;
    }
    const report = enrichedBuilding.metadata.areaAssessment;
    const budgetFailure = apartmentBudgetFailure(report,enrichedBuilding.metadata.generationBrief?.areaRequirements);
    if (budgetFailure) {
      self.postMessage({type:'error',diagnostic:enrichedBuilding,message:budgetFailure});
      return;
    }
    const quality=scoreArchitecturalPlan(enrichedBuilding);
    const compliance=evaluateArchitecturalComplianceScore(enrichedBuilding,{config:local});
    const audit=auditWingPlan(enrichedBuilding,quality.totalScore,compliance.redConflictCount);
    // Only unbuildable plans are rejected; proportion advisories travel as warnings.
    if(audit.blocking.length)throw new PlanRejected(audit.blocking.join(' '));
    const warnings=[...preflight.advisories,...audit.warnings];
    if (report?.floorBudgets?.some(b=>b.status==='OVER_LIMIT')) warnings.push('The preferred loading limit was exceeded.');
    if (report?.parking) warnings.push('Marked parking is provisional. Vehicle access and structural clearance need review.');
    const heights = enrichedBuilding.metadata.heightAudit;
    if (heights?.errors.length || result.regulatoryStatus === 'VIOLATION' ||
        !result.validationReport.isValid || compliance.redConflictCount > 0) {
      self.postMessage({ type: 'error', diagnostic: { ...enrichedBuilding, qualityScore: quality, metadata: { ...enrichedBuilding.metadata, qualityScore: quality } }, message: heights?.errors[0] ??
        result.udcprReport.rulesChecked.find(r => r.status === 'VIOLATION')?.description ??
        'The layout failed mandatory building checks. Review the reported conflicts.' });
      return;
    }
    if (isMeasuredFamily(enrichedBuilding.metadata.generationReport?.selectedFamily)) {
      if (result.regulatoryStatus === 'NOT_VERIFIED') warnings.push('Regulatory checks are incomplete. This apartment is a draft for professional review.');
      if (heights) warnings.push(...heights.review);
    }
    self.postMessage({ type: 'complete', result: { ...result, warnings, building: {...enrichedBuilding,qualityScore:quality,
      metadata:{...enrichedBuilding.metadata,qualityScore:quality,spaceStrategy:{aiGuided:false,repairPasses:0,audit,strategySummary:'Offline deterministic plan.'}}} } });
  } catch (error) {
    if (error instanceof PlanRejected || event.data.parcel || event.data.siteParcel || event.data.plotBoundary) {
      self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'Site placement could not be verified.' });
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
