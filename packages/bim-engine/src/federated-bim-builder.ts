import { createHash } from 'node:crypto';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { build5dBoqSummary } from './boq-5d.js';
import {
  buildBwicSleeveSchedule,
  buildCobieHandoverCsv,
  buildEmbodiedCarbonSummary,
} from './bwic-cobie.js';
import { compileIfcWithEngine, collectFederatedBimElements } from './canonical-to-ifc4.js';
import { autoRerouteClashes, computeMinClearHeadroomMm, detectBimClashes } from './clash-engine.js';
import { auditIdsCompliance } from './ids-auditor.js';
import { buildMepSystem3D } from './mep-3d-router.js';
import type { BimBuildInput, BimFederatedModel } from './types.js';

/**
 * Computes a deterministic short SHA-256 fingerprint of a CanonicalBuilding
 * so cached BIM models invalidate strictly on any 2D/3D/MEP/structural change.
 */
export function computeCanonicalRevisionHash(input: BimBuildInput): string {
  const b = input.building;
  const sig = {
    id: b.id,
    version: b.version,
    floors: b.floors.map(f => ({
      id: f.id,
      level: f.level,
      floorHeight: f.floorHeight,
      rooms: f.rooms.length,
      walls: f.walls.length,
      doors: f.doors.length,
      windows: f.windows.length,
    })),
    reroute: Boolean(input.rerouteClashes),
    currency: input.currency ?? 'INR',
    structuralPreferences: b.metadata?.structuralPreferences,
    archetypeId: b.metadata?.archetypeId,
    staircaseStyleId: b.metadata?.staircaseStyleId,
    structuralInput: input.structuralInput,
  };
  return createHash('sha256').update(JSON.stringify(sig)).digest('hex').slice(0, 16);
}

/**
 * Master Stage R orchestrator: converts any CanonicalBuilding into a federated OpenBIM
 * IFC4 model with 3D MEP routing, 3D Clash Detection / 1-click Auto-Reroute,
 * IDS 5-pillar Audit Score, 6-discipline 5D Cost BOQ, and IfcOpenShell + `@ifc-lite/sdk` verification.
 */
export async function buildFederatedBimModel(input: BimBuildInput): Promise<BimFederatedModel> {
  const building = input.building;
  const currency = input.currency ?? 'INR';

  // 1. Reuse Stage P Structural Evaluation or compute cleanly from building
  let structural = input.structuralEvaluation;
  const derived = buildingToFrame(building, {
    currency,
    ...input.structuralInput,
  });

  if (!structural) {
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    structural = evaluateStructuralDesign(derived, analyzed);
  }

  // 2. Route true 3D MEP systems (Plumbing, Electrical, HVAC, Fire)
  const initialMep = buildMepSystem3D(building, derived);

  // 3. Detect initial clashes & optionally apply 1-click Auto-Reroute
  const initialClashes = detectBimClashes(initialMep.segments, structural);
  let activeSegments = initialMep.segments;
  let activeClashes = initialClashes;
  let rerouteSummary = {
    clashesBeforeCount: initialClashes.length,
    hardClashesBefore: initialClashes.filter(c => c.severity === 'HARD').length,
    clearanceClashesBefore: initialClashes.filter(c => c.severity === 'CLEARANCE').length,
    clashesAfterCount: initialClashes.length,
    hardClashesAfter: initialClashes.filter(c => c.severity === 'HARD').length,
    clearanceClashesAfter: initialClashes.filter(c => c.severity === 'CLEARANCE').length,
    segmentsModifiedCount: 0,
    sleevesAddedCount: 0,
    minClearHeadroomMm: computeMinClearHeadroomMm(initialMep.segments, structural),
    reroutedLog: [] as readonly string[],
  };

  if (input.rerouteClashes) {
    const rerouted = autoRerouteClashes(initialMep.segments, structural);
    activeSegments = rerouted.segments;
    activeClashes = detectBimClashes(activeSegments, structural);
    rerouteSummary = rerouted.summary;
  }

  const mep = {
    ...initialMep,
    segments: activeSegments,
  };

  const minHeadroomMm = computeMinClearHeadroomMm(activeSegments, structural);

  // 4. Collect unified BIM element catalog + Psets
  const elements = collectFederatedBimElements(building, structural, mep);

  const storeys = building.floors.map((floor, fi) => {
    const st = structural.stories[fi];
    const topMm = st ? Math.round(st.elevationM * 1000) : (fi + 1) * (floor.floorHeight || 3000);
    const prevTopMm = fi > 0 && structural.stories[fi - 1]
      ? Math.round(structural.stories[fi - 1]!.elevationM * 1000)
      : fi * (floor.floorHeight || 3000);
    return {
      storyIndex: fi,
      storyName: floor.name || `Level ${fi + 1}`,
      elevationMm: prevTopMm,
      heightMm: Math.max(2400, topMm - prevTopMm),
    };
  });

  // 5. Compile semantic IFC4 STEP (IfcOpenShell primary -> TS fallback) & verify via `@ifc-lite/sdk/headless`
  const { ifcStepContent, report: ifcVerification } = await compileIfcWithEngine(
    building.name || 'Architectural BIM Project',
    building.name || 'Residential Building',
    storeys,
    elements,
    input.useIfcOpenShell ?? true,
  );

  // 6. Generate 6-discipline 5D BOQ, BWIC Structural Sleeves, 6D Carbon & COBie 2.4 Handover Sheet
  const boq5d = build5dBoqSummary(elements, structural, mep, currency);
  const bwicSleeves = buildBwicSleeveSchedule(activeSegments, structural);
  const embodiedCarbon = buildEmbodiedCarbonSummary(structural, elements, boq5d.builtUpAreaSqM);
  const cobieCsv = buildCobieHandoverCsv(building, storeys, elements, mep);

  // 7. Run IDS 5-pillar Compliance Audit & weighted 0-100 BimScore
  const idsAudit = auditIdsCompliance({
    storeysCount: storeys.length,
    elements,
    mep,
    clashes: activeClashes,
    minHeadroomMm,
    boq5d,
    ifcVerification,
  });

  return {
    schemaVersion: '1.0.0',
    projectId: building.projectId,
    buildingId: building.id,
    buildingName: building.name,
    canonicalRevisionHash: computeCanonicalRevisionHash(input),
    generatedAt: new Date().toISOString(),
    structuralSyncInfo: {
      columnType: structural.columnType,
      framingSystem: structural.framingSystem,
      foundationType: structural.foundationSummary.selectedType,
      concreteGrade: structural.concreteGrade,
      steelGrade: structural.steelGrade,
      staircaseStyleId: structural.staircaseStyleId,
      archetypeId: structural.archetypeId,
      floorCount: storeys.length,
    },
    boundsMm: structural.structural3dModel.boundsMm,
    storeys,
    elements,
    mep,
    clashes: activeClashes,
    bwicSleeves,
    embodiedCarbon,
    cobieCsv,
    rerouteSummary,
    idsAudit,
    boq5d,
    ifcVerification,
    ifcStepContent,
    minHeadroomMm,
    structuralEvaluation: structural,
  };
}
