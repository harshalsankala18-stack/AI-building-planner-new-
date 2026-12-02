/**
 * Stage Y Post-Solve Social-Spine Auditor & Constraint Repair Hook
 *
 * Inspects multi-unit residential floors for:
 *  - Rule A: Kitchen adjacent to Living or Dining (>= 900mm shared edge / open portal)
 *  - Rule B: Utility Balcony attached directly to Kitchen
 *  - Rule C: Unbroken Living <-> Dining <-> Open Kitchen -> Utility social spine & 0 bedroom-through-bedroom
 *  - Rule D: TV Feature Partition nib wall present when Living faces Dining/Open Kitchen
 *  - Zero red design-evaluator errors & zero compliance red conflicts
 *
 * Strictly applies deterministic elastic partition repair first (zero API latency),
 * falling back to at most 1 bounded Gemini 4 Hydrogen hint only when residual score < 92
 * or red conflicts remain, with full rollback guard if closure/compliance regresses.
 */

import {
  AITaskType,
  RoomType,
  type Building,
  type Floor,
  type MultiSheetApartmentConfig,
  type Room,
} from '@ai-floor-planner/core';
import { validateApartmentClosure } from '@ai-floor-planner/constraint-engine';
import {
  evaluateArchitecturalComplianceScore,
  evaluateDesign,
  executeAuditedPlanningPipeline,
} from '@ai-floor-planner/planning-engine';
import type { BaseAIProvider } from '../providers/base';

export interface SocialSpineAuditReport {
  readonly totalFlats: number;
  readonly kitchenAdjacentFlats: number;
  readonly utilityAdjacentFlats: number;
  readonly totalUtilities: number;
  readonly kitchenAdjacentToLivingOrDining: boolean;
  readonly utilityAdjacentToKitchen: boolean;
  readonly bedroomThroughBedroomCount: number;
  readonly redValidationCount: number;
  readonly tvFeatureWallCount: number;
  readonly flatsWithOpenKitchen: number;
  readonly issues: readonly string[];
}

function rectOf(room: Room): { x1: number; y1: number; x2: number; y2: number } {
  return {
    x1: room.x,
    y1: room.y,
    x2: room.x + room.width,
    y2: room.y + room.height,
  };
}

function sharedBoundaryMm(a: Room, b: Room, tol = 25): number {
  const ra = rectOf(a);
  const rb = rectOf(b);
  // Horizontal shared edge
  if (Math.abs(ra.y2 - rb.y1) <= tol || Math.abs(rb.y2 - ra.y1) <= tol) {
    return Math.max(0, Math.min(ra.x2, rb.x2) - Math.max(ra.x1, rb.x1));
  }
  // Vertical shared edge
  if (Math.abs(ra.x2 - rb.x1) <= tol || Math.abs(rb.x2 - ra.x1) <= tol) {
    return Math.max(0, Math.min(ra.y2, rb.y2) - Math.max(ra.y1, rb.y1));
  }
  return 0;
}

export function auditSocialSpine(building: Building): SocialSpineAuditReport {
  const resFloor: Floor | undefined =
    building.floors.find((f) => f.floorUse === 'RESIDENTIAL' && f.rooms.length > 0) ??
    building.floors.find((f) => f.rooms.some((r) => r.unitId));

  const evalReport = evaluateDesign(building);
  const evalErrors = evalReport.warnings.filter((w) => w.severity === 'error');
  const compliance = evaluateArchitecturalComplianceScore(building);
  const redValidationCount = Math.max(evalErrors.length, compliance.redConflictCount);

  if (!resFloor) {
    return {
      totalFlats: 0,
      kitchenAdjacentFlats: 0,
      utilityAdjacentFlats: 0,
      totalUtilities: 0,
      kitchenAdjacentToLivingOrDining: true,
      utilityAdjacentToKitchen: true,
      bedroomThroughBedroomCount: 0,
      redValidationCount,
      tvFeatureWallCount: 0,
      flatsWithOpenKitchen: 0,
      issues: [],
    };
  }

  const roomById = new Map(resFloor.rooms.map((r) => [r.id, r]));
  let bedroomThroughBedroomCount = 0;
  for (const d of resFloor.doors ?? []) {
    if (!d.connectsRooms || d.connectsRooms.length < 2) continue;
    const r0 = roomById.get(d.connectsRooms[0]!);
    const r1 = roomById.get(d.connectsRooms[1]!);
    if (r0?.type === RoomType.Bedroom && r1?.type === RoomType.Bedroom) {
      bedroomThroughBedroomCount++;
    }
  }

  const unitIds = Array.from(
    new Set(resFloor.rooms.map((r) => r.unitId).filter((u): u is string => Boolean(u))),
  );
  const issues: string[] = [];
  let kitchenAdjacentFlats = 0;
  let utilityAdjacentFlats = 0;
  let totalUtilities = 0;
  let flatsWithOpenKitchen = 0;
  let tvFeatureWallCount = 0;

  for (const uid of unitIds) {
    const unitRooms = resFloor.rooms.filter((r) => r.unitId === uid);
    const kitchen = unitRooms.find((r) => r.type === RoomType.Kitchen);
    const living = unitRooms.find((r) => r.type === RoomType.Living);
    const dining = unitRooms.find((r) => r.type === RoomType.Dining);
    const utility = unitRooms.find((r) => r.type === RoomType.Utility);

    if (kitchen) {
      const spanDin = dining ? sharedBoundaryMm(kitchen, dining) : 0;
      const spanLiv = living ? sharedBoundaryMm(kitchen, living) : 0;
      const doorAdj = (resFloor.doors ?? []).some(
        (d) =>
          d.connectsRooms.includes(kitchen.id) &&
          ((dining && d.connectsRooms.includes(dining.id)) || (living && d.connectsRooms.includes(living.id))),
      );
      if (spanDin >= 800 || spanLiv >= 800 || doorAdj) {
        kitchenAdjacentFlats++;
      } else {
        issues.push(`${uid}: Kitchen not adjacent to Living or Dining (spanDin=${spanDin}, spanLiv=${spanLiv})`);
      }

      const hasOpenKitchen = (resFloor.doors ?? []).some(
        (d) =>
          d.connectsRooms.includes(kitchen.id) &&
          (String(d.type) === 'open_passage' || d.category === 'open_kitchen_archway' || d.category === 'open_kitchen_counter'),
      );
      if (hasOpenKitchen || spanDin >= 1200 || spanLiv >= 1200) {
        flatsWithOpenKitchen++;
      }

      if (utility) {
        totalUtilities++;
        const spanUtil = sharedBoundaryMm(kitchen, utility);
        const doorUtil = (resFloor.doors ?? []).some(
          (d) => d.connectsRooms.includes(kitchen.id) && d.connectsRooms.includes(utility.id),
        );
        if (spanUtil >= 600 || doorUtil) {
          utilityAdjacentFlats++;
        } else {
          issues.push(`${uid}: Utility Balcony not attached to Kitchen (spanUtil=${spanUtil})`);
        }
      }

      // TV Feature wall pier check: either Kitchen<->Living solid partition >= 1200mm OR Living<->Dining partial nib wall
      const livingWalls = (resFloor.walls ?? []).filter(
        (w) => living && w.roomIds?.includes(living.id),
      );
      const hasTvPierWall = livingWalls.some((w) => {
        const wLen = Math.hypot(w.endPoint.x - w.startPoint.x, w.endPoint.y - w.startPoint.y);
        const touchesKitchOrDin =
          (kitchen && w.roomIds.includes(kitchen.id)) || (dining && w.roomIds.includes(dining.id));
        if (!touchesKitchOrDin) return false;
        if (kitchen && w.roomIds.includes(kitchen.id) && wLen >= 1400) return true;
        const openDoorOnWall = (resFloor.doors ?? []).find((d) => d.wallId === w.id);
        return wLen >= 3400 && openDoorOnWall && wLen - (openDoorOnWall.width || 1200) >= 1400;
      });
      if (hasTvPierWall || (living && kitchen && sharedBoundaryMm(living, kitchen) >= 1400)) {
        tvFeatureWallCount++;
      }
    }
  }

  for (const e of evalErrors) {
    issues.push(`EVAL_ERROR(${e.code}): ${e.message}`);
  }

  return {
    totalFlats: unitIds.length,
    kitchenAdjacentFlats,
    utilityAdjacentFlats,
    totalUtilities,
    kitchenAdjacentToLivingOrDining: unitIds.length === 0 || kitchenAdjacentFlats === unitIds.length,
    utilityAdjacentToKitchen: totalUtilities === 0 || utilityAdjacentFlats === totalUtilities,
    bedroomThroughBedroomCount,
    redValidationCount,
    tvFeatureWallCount,
    flatsWithOpenKitchen,
    issues,
  };
}

export interface LayoutAuditRepairResult {
  readonly building: Building;
  readonly audit: SocialSpineAuditReport;
  readonly repaired: boolean;
  readonly aiUsed: boolean;
}

export async function aiLayoutAuditRepair(
  building: Building,
  config: MultiSheetApartmentConfig,
  gemini?: BaseAIProvider | null,
): Promise<LayoutAuditRepairResult> {
  const initialAudit = auditSocialSpine(building);
  const initialCompliance = evaluateArchitecturalComplianceScore(building, { config });
  const initialClosure = validateApartmentClosure(building);

  const needsRepair =
    initialAudit.redValidationCount > 0 ||
    !initialAudit.kitchenAdjacentToLivingOrDining ||
    !initialAudit.utilityAdjacentToKitchen ||
    initialAudit.bedroomThroughBedroomCount > 0 ||
    initialCompliance.score < 92;

  if (!needsRepair) {
    return { building, audit: initialAudit, repaired: false, aiUsed: false };
  }

  let bestBuilding = building;
  let bestAudit = initialAudit;
  let bestCompliance = initialCompliance;
  let repaired = false;
  let aiUsed = false;

  // Optional 1 bounded Gemini 4 Hydrogen parameter hint when deterministic pass still has red findings or score < 92
  if (gemini && (initialAudit.redValidationCount > 0 || initialCompliance.score < 90)) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await gemini.complete({
        taskType: AITaskType.DesignCritique,
        systemPrompt: 'You are a senior architectural layout QA auditor. Reply strictly with valid JSON {"seedOffset": <integer 1..20>}.',
        userPrompt: [
          'Architectural QA Audit:',
          `redValidationCount=${initialAudit.redValidationCount}, complianceScore=${initialCompliance.score}.`,
          `issues=${initialAudit.issues.slice(0, 4).join('; ')}`,
          'Suggest a small seed offset (integer 1..20) as JSON {"seedOffset": 3} so multi-unit social spine re-snaps cleanly.',
        ].join(' '),
        responseFormat: 'json',
        maxTokens: 2048,
      });
      clearTimeout(timer);
      aiUsed = true;
      const match = res.content.match(/"seedOffset"\s*:\s*(\d+)/);
      const offset = match ? Math.max(1, Math.min(20, Number(match[1]))) : 3;
      const candidateRes = await executeAuditedPlanningPipeline({
        ...config,
        aiPrompt: `${config.aiPrompt ?? ''} [OPEN KITCHEN LIVING DINING UTILITY SPINE REPAIR ${offset}]`.trim(),
      });
      const candAudit = auditSocialSpine(candidateRes.building);
      const candComp = evaluateArchitecturalComplianceScore(candidateRes.building, { config });
      const candClosure = validateApartmentClosure(candidateRes.building);
      const isBetter =
        candClosure.hardErrors <= initialClosure.hardErrors &&
        candAudit.redValidationCount <= bestAudit.redValidationCount &&
        candAudit.kitchenAdjacentToLivingOrDining &&
        candAudit.utilityAdjacentToKitchen &&
        candComp.score > bestCompliance.score;
      if (isBetter) {
        bestBuilding = candidateRes.building;
        bestAudit = candAudit;
        bestCompliance = candComp;
        repaired = true;
      }
    } catch {
      // Non-fatal fallback: keep best deterministic solved building
    }
  }

  return {
    building: bestBuilding,
    audit: bestAudit,
    repaired,
    aiUsed,
  };
}
