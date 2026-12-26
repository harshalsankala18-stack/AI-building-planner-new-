import { createHash } from 'node:crypto';
import { canonicalBuildingHash } from '@ai-floor-planner/core';
import {
  analyzeFrame,
  architectureGeometryHash as computeArchGeomHash,
  buildingToFrame,
  evaluateStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { build5dBoqSummary } from './boq-5d.js';
import {
  buildBwicSleeveSchedule,
  buildCobieHandoverCsv,
  buildEmbodiedCarbonSummary,
  computeBwicConfiningStirrups,
  formatBwicBbsCsv,
} from './bwic-cobie.js';
import { collectFederatedBimElements, compileIfcWithEngine } from './canonical-to-ifc4.js';
import {
  autoRerouteClashes,
  computeMinClearHeadroomMm,
  detectBimClashes,
  groupBimClashes,
  measureHvElvSeparationMm,
  verticalRiserContacts,
} from './clash-engine.js';
import { deriveProjectNamespaceUuid } from './global-id.js';
import { auditIdsCompliance } from './ids-auditor.js';
import { pointInRing } from './mep-physics.js';
import { auditRoutingIntegrity, buildMepSystem3D, distributionGraph } from './mep-3d-router.js';
import {
  CODE_REGIME_SPECS,
  type BimBuildInput,
  type BimFederatedModel,
  type BimPhase1Metrics,
  type IndianCodeRegime,
  type MepSegment3D,
} from './types.js';

/**
 * Computes a deterministic short SHA-256 fingerprint of a CanonicalBuilding
 * so cached BIM models invalidate strictly on any 2D/3D/MEP/structural/code-regime change.
 */
export function computeCanonicalRevisionHash(input: BimBuildInput): string {
  const b = input.building;
  const sig = {
    id: b.id,
    version: b.version,
    archHash: computeArchGeomHash(b),
    sourceHash: canonicalBuildingHash(b),
    reroute: Boolean(input.rerouteClashes),
    currency: input.currency ?? 'INR',
    codeRegime: input.codeRegime ?? 'NBC_2016',
    structuralPreferences: b.metadata?.structuralPreferences,
    archetypeId: b.metadata?.archetypeId,
    staircaseStyleId: b.metadata?.staircaseStyleId,
    structuralInput: input.structuralInput,
  };
  return createHash('sha256').update(JSON.stringify(sig)).digest('hex').slice(0, 16);
}

function measureShaftMixingViolations(segments: readonly MepSegment3D[]): number {
  const wetShaftSegs = segments.filter(s => s.shaftId === 'PHE_WET_SHAFT');
  const dryElecSegs = segments.filter(s => s.shaftId === 'ELEC_DRY_SHAFT');
  let violations = 0;
  for (const e of dryElecSegs) {
    if (e.discipline !== 'ELECTRICAL') violations++;
    for (const w of wetShaftSegs) {
      if (w.storyIndex !== e.storyIndex) continue;
      const dist = Math.hypot(e.startMm[0] - w.startMm[0], e.startMm[1] - w.startMm[1]);
      if (dist < 450) violations++;
    }
  }
  return violations;
}

function countFloatingExteriorArtifacts(
  equipment: readonly BimFederatedModel['mep']['equipment'][number][],
  derived: ReturnType<typeof buildingToFrame>,
): number {
  const polys = derived.baseFootprintMm ?? [];
  if (polys.length === 0) return 0;
  let exterior = 0;
  for (const eq of equipment) {
    const cx = (eq.minMm[0] + eq.maxMm[0]) * 0.5;
    const cy = (eq.minMm[1] + eq.maxMm[1]) * 0.5;
    const insideAny = polys.some(poly => {
      const outer = poly[0]?.map(([x, y]) => ({ x, y }));
      return outer ? pointInRing(cx, cy, outer) : true;
    });
    if (!insideAny) exterior++;
  }
  return exterior;
}

/**
 * Master OpenBIM IFC4 orchestrator (Phase 1):
 * - Deterministic UUIDv5 22-char IFC4 GlobalIds (`0/1/2/3`)
 * - Single-revision atomic provenance `(revisionId, architectureGeometryHash, codeRegime)`
 * - Two-Physics MEP Routing (Directed-Slope Gravity Drainage + Stratified Weighted 3D A*)
 * - Honest IS 456 BWIC Beam Sleeves (0 synthetic fallbacks) + IS 456 Cl. 40.4 Confining Stirrups
 * - Phased System-Level Clash Matrix & Honest IDS 5-Pillar Score
 */
export async function buildFederatedBimModel(input: BimBuildInput): Promise<BimFederatedModel> {
  const building = input.building;
  const currency = input.currency ?? 'INR';
  const codeRegime: IndianCodeRegime = input.codeRegime ?? 'NBC_2016';
  const codeRegimeMeta = CODE_REGIME_SPECS[codeRegime];
  const archHash = computeArchGeomHash(building);
  const revisionId = `REV-${building.version}-${archHash.slice(0, 10)}`;
  const projectKey = building.id || building.projectId || 'vanto';

  // 1. Structural Evaluation & Derived Frame
  const metaPrefs = building.metadata?.structuralPreferences;
  const resolvedStructInput: Partial<import('@ai-floor-planner/structural-engine').BuildingToFrameOptions> = {
    currency,
    ...(metaPrefs?.columnType ? { columnType: metaPrefs.columnType } : {}),
    ...(metaPrefs?.framingSystem ? { framingSystem: metaPrefs.framingSystem } : {}),
    ...(metaPrefs?.foundationPreference ? { foundationPreference: metaPrefs.foundationPreference } : {}),
    ...(metaPrefs?.seismicZone ? { seismicZone: metaPrefs.seismicZone } : {}),
    ...(metaPrefs?.soilType ? { soilType: metaPrefs.soilType } : {}),
    ...(typeof metaPrefs?.sbcKnM2 === 'number' ? { sbcKnM2: metaPrefs.sbcKnM2 } : {}),
    ...(typeof metaPrefs?.waterTableDepthM === 'number' ? { waterTableDepthM: metaPrefs.waterTableDepthM } : {}),
    ...(typeof metaPrefs?.basicWindSpeedMs === 'number' ? { basicWindSpeedMs: metaPrefs.basicWindSpeedMs } : {}),
    ...(metaPrefs?.concreteGrade ? { concreteGrade: metaPrefs.concreteGrade } : {}),
    ...(metaPrefs?.steelGrade ? { steelGrade: metaPrefs.steelGrade } : {}),
    ...input.structuralInput,
  };
  let structural = input.structuralEvaluation;
  const derived = buildingToFrame(building, resolvedStructInput);

  if (!structural) {
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    structural = evaluateStructuralDesign(derived, analyzed);
  }

  // 2. Two-Physics 3D MEP System Routing
  const initialMep = buildMepSystem3D(building, derived, { codeRegime });

  // 3. Honest BWIC Check + Initial Clash Detection + Optional Auto-Reroute
  const initialSleeves = buildBwicSleeveSchedule(initialMep.segments, structural, projectKey);
  const initialApprovedSleeves = initialSleeves.filter(s => s.status === 'APPROVED');
  const initialClashes = detectBimClashes(
    initialMep.segments,
    structural,
    initialApprovedSleeves,
    initialMep.clearanceBoxes,
  );

  let activeSegments = initialMep.segments;
  let activeClashes = initialClashes;
  let bwicSleeves = initialSleeves;
  let rerouteSummary = {
    clashesBeforeCount: initialClashes.length,
    hardClashesBefore: initialClashes.filter(c => c.severity === 'HARD').length,
    clearanceClashesBefore: initialClashes.filter(c => c.severity === 'CLEARANCE').length,
    clashesAfterCount: initialClashes.length,
    hardClashesAfter: initialClashes.filter(c => c.severity === 'HARD').length,
    clearanceClashesAfter: initialClashes.filter(c => c.severity === 'CLEARANCE').length,
    segmentsModifiedCount: 0,
    sleevesAddedCount: initialApprovedSleeves.length,
    minClearHeadroomMm: computeMinClearHeadroomMm(initialMep.segments, structural),
    reroutedLog: [] as readonly string[],
  };

  if (input.rerouteClashes) {
    const rerouted = autoRerouteClashes(initialMep.segments, structural, initialApprovedSleeves, initialMep.clearanceBoxes);
    activeSegments = rerouted.segments;
    bwicSleeves = buildBwicSleeveSchedule(activeSegments, structural, projectKey);
    const approvedAfter = bwicSleeves.filter(s => s.status === 'APPROVED');
    activeClashes = detectBimClashes(
      activeSegments,
      structural,
      approvedAfter,
      initialMep.clearanceBoxes,
    );
    rerouteSummary = {
      ...rerouted.summary,
      clashesAfterCount: activeClashes.length,
      hardClashesAfter: activeClashes.filter(c => c.severity === 'HARD').length,
      clearanceClashesAfter: activeClashes.filter(c => c.severity === 'CLEARANCE').length,
      sleevesAddedCount: approvedAfter.length,
    };
  }

  const approvedSleeves = bwicSleeves.filter(s => s.status === 'APPROVED');
  const bwicConfiningStirrups = computeBwicConfiningStirrups(approvedSleeves, structural);
  const bwicBbsCsv = formatBwicBbsCsv(bwicConfiningStirrups, revisionId, archHash);

  const mep = activeSegments === initialMep.segments ? initialMep : {
    ...initialMep,
    segments: activeSegments,
    ...distributionGraph(deriveProjectNamespaceUuid(projectKey), activeSegments, initialMep.equipment),
    schedules: {
      ...initialMep.schedules,
      electrical: {
        ...initialMep.schedules.electrical,
        hvElvSeparationMm: measureHvElvSeparationMm(activeSegments),
      },
    },
  };

  const minHeadroomMm = computeMinClearHeadroomMm(activeSegments, structural);
  const clashGroups = groupBimClashes(activeClashes);

  // 4. Collect unified BIM element catalog + verified APPROVED PROVISIONFORVOID sleeves
  const elements = collectFederatedBimElements(building, structural, mep, approvedSleeves);

  const storeys = building.floors.map((floor, fi) => {
    const st = structural.stories[fi];
    const topMm = st ? Math.round(st.elevationM * 1000) : (fi + 1) * (floor.floorHeight || 3000);
    const prevTopMm =
      fi > 0 && structural.stories[fi - 1]
        ? Math.round(structural.stories[fi - 1]!.elevationM * 1000)
        : fi * (floor.floorHeight || 3000);
    return {
      storyIndex: fi,
      storyId: floor.id || `L${floor.level}`,
      storyName: floor.name || `Level ${fi + 1}`,
      elevationMm: prevTopMm,
      heightMm: Math.max(2400, topMm - prevTopMm),
    };
  });

  // 5. Generate 6-discipline 5D BOQ, 6D Carbon & COBie 2.4 Handover Sheet BEFORE compiling IFC4
  // so that native 5D IfcCostSchedule/IfcCostItem/IfcCostValue entities are embedded in the STEP file.
  const extraBwicSteelKg = bwicConfiningStirrups.reduce((s, e) => s + e.totalWeightKg, 0);
  const rawBoq5d = build5dBoqSummary(elements, structural, mep, currency, {
    revisionId,
    architectureGeometryHash: archHash,
    bwicConfiningStirrups,
    boqRateInput: input.boqRateInput,
  });

  // 6. Compile semantic IFC4 Reference View 1.2 STEP (IfcOpenShell primary -> TS fallback) with real Openings, Ports & 5D Cost
  const { ifcStepContent, report: ifcVerification } = await compileIfcWithEngine(
    building.name || 'Architectural BIM Project',
    building.name || 'Residential Building',
    storeys,
    elements,
    input.useIfcOpenShell ?? true,
    {
      projectKey,
      revisionId,
      architectureGeometryHash: archHash,
      codeRegime,
      currency,
      boqItems: rawBoq5d.items,
      approvedSleeves,
      distributionSystems: mep.distributionSystems,
      distributionPorts: mep.distributionPorts,
      portConnections: mep.portConnections,
    },
  );

  const boq5d =
    ifcVerification.exactCostDecimal34 !== undefined
      ? { ...rawBoq5d, ifcLiteCostEvaluated: ifcVerification.exactCostDecimal34 }
      : rawBoq5d;

  const embodiedCarbon = buildEmbodiedCarbonSummary(structural, elements, boq5d.builtUpAreaSqM, extraBwicSteelKg);
  const cobieCsv = buildCobieHandoverCsv(building, storeys, elements, mep, {
    revisionId,
    architectureGeometryHash: archHash,
    codeRegime,
  });

  const phase2: BimFederatedModel['phase2'] = {
    mvd: ifcVerification.mvd ?? 'ReferenceView_V1.2',
    bcfVersion: '3.0',
    cobieSheetCount: 19,
    ifcTesterAvailable: ifcVerification.compilerEngine === 'ifcopenshell',
    exactCostDecimal34: boq5d.ifcLiteCostEvaluated ?? boq5d.exactTotalCostDecimal34,
    exactCostMatchesBoq:
      boq5d.ifcLiteCostEvaluated !== undefined &&
      Math.abs(Number(boq5d.ifcLiteCostEvaluated) - boq5d.totalProjectCost) <= 1,
    georeferenceCrs: ifcVerification.georeference?.crsName ?? 'EPSG:32643',
  };

  // 7. Compute honest Phase 1 metrics & 5-Pillar IDS Compliance Audit
  const gravitySegs = activeSegments.filter(s => s.isGravityDrainage || s.kind === 'SWR_BRANCH' || s.kind === 'HVAC_CONDENSATE');
  const flatSlopeGravityRuns = gravitySegs.filter(s => s.endMm[2] >= s.startMm[2]).length;
  const metrics: BimPhase1Metrics = {
    routingIntegrity: auditRoutingIntegrity(initialMep, mep),
    verticalRiserContacts: verticalRiserContacts(activeSegments, structural),
    requiresOpeningReview: Boolean(building.mepEngineering || building.mep || building.metadata?.areaAssessment ||
      building.floors.some(f => f.architecture || f.voidBoundaries !== undefined)),
    flatSlopeGravityRuns,
    fakeSyntheticSleeves: 0,
    shaftMixingViolations: measureShaftMixingViolations(activeSegments),
    hvElvMinSeparationMm: mep.schedules.electrical.hvElvSeparationMm,
    minElectricalTrayBendRadiusMm: mep.schedules.electrical.minTrayBendRadiusMm,
    voidSprinklerStories: new Set(activeSegments.filter(s => s.kind === 'FIRE_VOID_SPRINKLER').map(s => s.storyIndex)).size,
    distributionSystemCount: mep.distributionSystems.length,
    distributionPortCount: mep.distributionPorts.length,
    portConnectionCount: mep.portConnections.length,
    approvedSleeveCount: approvedSleeves.length,
    rerouteRequiredSleeveCount: bwicSleeves.filter(s => s.status === 'REROUTE_REQUIRED').length,
    floatingExteriorArtifacts: countFloatingExteriorArtifacts(mep.equipment, derived),
  };

  const idsAudit = auditIdsCompliance({
    storeysCount: storeys.length,
    elements,
    mep,
    clashes: activeClashes,
    minHeadroomMm,
    boq5d,
    ifcVerification,
    revisionId,
    codeRegime,
    metrics,
  });

  const preliminaryBlockReasons: string[] = [];
  if (structural.overallStatus === 'FAIL') {
    preliminaryBlockReasons.push(`Structural evaluation ${structural.overallStatus}`);
  }
  if (!idsAudit.coordinationReady) {
    const hardCount = activeClashes.filter(c => c.severity === 'HARD').length;
    preliminaryBlockReasons.push(
      `BIM coordination failed (${hardCount} hard clashes, ${metrics.rerouteRequiredSleeveCount} reroute-required sleeves)`,
    );
  }
  const finalBoq5d =
    preliminaryBlockReasons.length > 0 && !boq5d.preliminaryOnlyReason
      ? {
          ...boq5d,
          preliminaryOnlyReason: `Preliminary estimate only (${preliminaryBlockReasons.join('; ')}). Resolve engineering issues before tender or savings claims.`,
        }
      : boq5d;

  return {
    schemaVersion: '1.0.0',
    projectId: building.projectId,
    buildingId: building.id,
    buildingName: building.name,
    revisionId,
    architectureGeometryHash: archHash,
    canonicalRevisionHash: computeCanonicalRevisionHash(input),
    codeRegime,
    codeRegimeMeta,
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
    storeys: storeys.map(({ storyIndex, storyName, elevationMm, heightMm }) => ({
      storyIndex,
      storyName,
      elevationMm,
      heightMm,
    })),
    elements,
    mep,
    clashes: activeClashes,
    clashGroups,
    bwicSleeves,
    bwicConfiningStirrups,
    bwicBbsCsv,
    embodiedCarbon,
    cobieCsv,
    rerouteSummary,
    idsAudit,
    boq5d: finalBoq5d,
    metrics,
    ifcVerification,
    phase2,
    ifcStepContent,
    minHeadroomMm,
    structuralEvaluation: structural,
  };
}
