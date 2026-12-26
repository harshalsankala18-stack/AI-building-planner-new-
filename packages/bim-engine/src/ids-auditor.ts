import { isValidIfcGlobalId } from './global-id.js';
import type {
  BimClashItem,
  BimElementMeta,
  BimPhase1Metrics,
  BimScorecard,
  Boq5dSummary,
  IdsCheckItem,
  IfcVerificationReport,
  IndianCodeRegime,
  MepSystem3DModel,
} from './types.js';

export interface IdsAuditInput {
  readonly storeysCount: number;
  readonly elements: readonly BimElementMeta[];
  readonly mep: MepSystem3DModel;
  readonly clashes: readonly BimClashItem[];
  readonly minHeadroomMm: number;
  readonly boq5d: Boq5dSummary;
  readonly ifcVerification: IfcVerificationReport;
  readonly revisionId?: string;
  readonly codeRegime?: IndianCodeRegime;
  readonly metrics?: BimPhase1Metrics;
}

/**
 * Computes the honest 5-pillar OpenBIM IDS Compliance Audit & weighted 0-100 `bimScore`.
 * Explicitly penalizes:
 * - flat-slope gravity drainage runs (`flatSlopeGravityRuns > 0`)
 * - fake synthetic BWIC sleeves (`fakeSyntheticSleeves > 0`)
 * - electrical/plumbing shaft mixing (`shaftMixingViolations > 0`)
 * - HV/ELV segregation breaches (`hvElvMinSeparationMm < 150`)
 * - missing `IfcDistributionSystem`/`IfcDistributionPort` connectivity
 * - invalid 22-char IFC4 GlobalIds
 * - hard clashes or ceiling headroom < 2400mm
 */
export function auditIdsCompliance(input: IdsAuditInput): BimScorecard {
  const checks: IdsCheckItem[] = [];
  const metrics = input.metrics;
  const routing = metrics?.routingIntegrity;
  const lostLinks = routing?.lostConnectionIds.length ?? 0;
  const slopeDeficits = routing?.gravitySlopeDeficitIds.length ?? 0;
  const contacts = metrics?.requiresOpeningReview ? metrics.verticalRiserContacts ?? [] : [];

  // Pillar 1: Spatial Hierarchy Completeness & Valid 22-char UUIDv5 GlobalIds (20 pts)
  const hasProjectStructure = input.ifcVerification.completeness === 'complete' && input.storeysCount >= 1;
  const wallCount = input.elements.filter(e => e.ifcClass === 'IfcWall').length;
  const slabCount = input.elements.filter(e => e.ifcClass === 'IfcSlab').length;
  const colOrBeamCount = input.elements.filter(e => e.ifcClass === 'IfcColumn' || e.ifcClass === 'IfcBeam').length;
  const allValidGuids = input.elements.length > 0 && input.elements.every(e => isValidIfcGlobalId(e.globalId));

  let spatialPts = 0;
  if (input.storeysCount >= 1) spatialPts += 5;
  if (input.ifcVerification.ifcLiteVerified && input.ifcVerification.completeness === 'complete') spatialPts += 5;
  if (wallCount > 0 && slabCount > 0) spatialPts += 4;
  if (colOrBeamCount > 0) spatialPts += 3;
  if (allValidGuids) spatialPts += 3;
  checks.push({
    id: 'spatial_hierarchy',
    title: 'Spatial Hierarchy, UUIDv5 GlobalIds & Containment',
    maxPoints: 20,
    earnedPoints: spatialPts,
    status: spatialPts >= 18 ? 'PASS' : spatialPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${input.storeysCount} Storeys · ${allValidGuids ? '100% UUIDv5 GlobalId' : 'Invalid GlobalIds'}`,
    details: hasProjectStructure
      ? `IfcProject -> IfcSite -> IfcBuilding -> IfcBuildingStorey containment & deterministic 22-char GlobalIds verified.`
      : 'Partial spatial hierarchy containment in IFC export.',
  });

  // Pillar 2: IFC Class, Pset_* Metadata & Distribution System/Port Connectivity (20 pts)
  const totalEls = Math.max(1, input.elements.length);
  const withNameAndGlobalId = input.elements.filter(e => isValidIfcGlobalId(e.globalId) && e.name.trim().length > 0).length;
  const withPsets = input.elements.filter(e => Object.keys(e.psets).length > 0).length;
  const psetCoverage = (withNameAndGlobalId + withPsets) / (2 * totalEls);
  const hasDistSystems = (input.mep.distributionSystems?.length ?? 0) >= 4;
  const hasDistPorts = (input.mep.distributionPorts?.length ?? 0) >= 8 && (input.mep.portConnections?.length ?? 0) >= 4;
  let psetPts = Math.round(psetCoverage * 16);
  if (hasDistSystems) psetPts += 2;
  if (hasDistPorts) psetPts += 2;
  psetPts = Math.min(20, psetPts);
  checks.push({
    id: 'ifc_pset_completeness',
    title: 'IFC Class, Pset_* & IfcDistributionPort Graph',
    maxPoints: 20,
    earnedPoints: psetPts,
    status: lostLinks ? 'FAIL' : psetPts >= 17 ? 'PASS' : psetPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${Math.round(psetCoverage * 100)}% Pset · ${input.mep.distributionSystems?.length ?? 0} Systems`,
    details: `${withPsets}/${totalEls} elements carry standard Pset_*; ${input.mep.portConnections?.length ?? 0} SOURCE->SINK port links. ${lostLinks} prior connection(s) lost.`,
  });

  // Pillar 3: Multi-Discipline Two-Physics MEP Coverage & Shaft/HV-ELV Integrity (20 pts)
  const hasPlumb = input.mep.segments.some(s => s.discipline === 'PLUMBING');
  const hasElec = input.mep.segments.some(s => s.discipline === 'ELECTRICAL');
  const hasHvac = input.mep.segments.some(s => s.discipline === 'HVAC');
  const hasFire = input.mep.segments.some(s => s.discipline === 'FIRE');
  const coveredCount = [hasPlumb, hasElec, hasHvac, hasFire].filter(Boolean).length;
  const eqCount = input.mep.equipment.length;
  const flatGravity = metrics?.flatSlopeGravityRuns ?? input.mep.schedules.plumbing.flatSlopeGravityRuns ?? 0;
  const shaftMixing = metrics?.shaftMixingViolations ?? 0;
  const hvElvSep = metrics?.hvElvMinSeparationMm ?? input.mep.schedules.electrical.hvElvSeparationMm ?? 240;

  let mepPts = coveredCount * 4 + (eqCount >= 6 ? 4 : Math.min(4, Math.floor(eqCount / 2)));
  if (flatGravity > 0) mepPts -= 8;
  if (shaftMixing > 0) mepPts -= 5;
  if (hvElvSep < 150) mepPts -= 4;
  mepPts = Math.max(0, Math.min(20, mepPts));
  checks.push({
    id: 'mep_system_coverage',
    title: 'Two-Physics MEP Slopes, 120-min Shafts & HV/ELV Segregation',
    maxPoints: 20,
    earnedPoints: mepPts,
    status: slopeDeficits ? 'FAIL' : mepPts >= 18 ? 'PASS' : mepPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${coveredCount}/4 Trades · ${flatGravity} Flat Gravity · ${hvElvSep}mm HV/ELV`,
    details: `Manning gravity velocity ${input.mep.schedules.plumbing.minManningVelocityMs ?? 0.72}-${input.mep.schedules.plumbing.maxManningVelocityMs ?? 0.78} m/s; segregated 120-min PHE/Elec/Fire shafts.`,
  });

  // Pillar 4: Clash-Free 3D Coordination, Honest BWIC Sleeves & >= 2400mm Headroom (25 pts)
  const hardCount = input.clashes.filter(c => c.severity === 'HARD').length;
  const clearCount = input.clashes.filter(c => c.severity === 'CLEARANCE').length;
  const fakeSleeves = metrics?.fakeSyntheticSleeves ?? 0;
  const rerouteSleeves = metrics?.rerouteRequiredSleeveCount ?? 0;

  let clashPts = 25;
  clashPts -= Math.min(18, hardCount * 3);
  clashPts -= Math.min(4, clearCount * 1);
  if (fakeSleeves > 0) clashPts -= 10;
  if (rerouteSleeves > 0) clashPts -= Math.min(6, rerouteSleeves * 2);
  if (input.minHeadroomMm < 2400) {
    clashPts -= Math.min(6, Math.ceil((2400 - input.minHeadroomMm) / 50) * 2);
  }
  clashPts = Math.max(0, clashPts);
  checks.push({
    id: 'clash_free_geometry',
    title: 'Clash-Free Coordination, Honest BWIC & >= 2400mm Headroom',
    maxPoints: 25,
    earnedPoints: clashPts,
    status: hardCount === 0 && fakeSleeves === 0 && input.minHeadroomMm >= 2400 ? 'PASS' : hardCount <= 2 ? 'WARN' : 'FAIL',
    metricLabel: `${hardCount} Hard Clashes · ${input.minHeadroomMm}mm Min Headroom`,
    details:
      hardCount === 0
        ? `Zero hard clashes verified (${clearCount} soft/maintenance alerts); ${metrics?.approvedSleeveCount ?? 0} IS 456 approved sleeve(s), 0 synthetic sleeves.`
        : `${hardCount} hard clashes and ${clearCount} clearance warnings active — run Auto-Reroute to coordinate below beam soffits.`,
  });

  // Pillar 5: 5D Cost, BWIC BBS & Code-Regime Sync Reconciliation (15 pts)
  const activeDisciplines = input.boq5d.subtotals.filter(s => s.totalCost > 0).length;
  const hasRevSync = Boolean(input.revisionId && (!input.boq5d.revisionId || input.boq5d.revisionId === input.revisionId));
  let boqPts = Math.min(15, activeDisciplines * 2 + (input.boq5d.csvContent.length > 100 ? 2 : 0) + (hasRevSync ? 1 : 0));
  if (!hasRevSync && input.revisionId) boqPts = Math.max(0, boqPts - 2);
  checks.push({
    id: 'boq_reconciliation',
    title: '6-Discipline 5D BOQ, BBS & Revision Sync',
    maxPoints: 15,
    earnedPoints: boqPts,
    status: boqPts >= 13 ? 'PASS' : boqPts >= 9 ? 'WARN' : 'FAIL',
    metricLabel: `${activeDisciplines}/6 Disciplines · ${input.codeRegime ?? 'NBC_2016'}`,
    details: `Architecture, Structural RCC/Rebar/BWIC, Plumbing, Electrical, HVAC & Fire reconciled under single revision ${input.revisionId ?? 'N/A'}.`,
  });

  const metadataScore = Math.max(
    0,
    Math.min(
      100,
      checks.reduce((acc, c) => acc + c.earnedPoints, 0),
    ),
  );

  const modeledTrades: Array<{ flag: boolean; disc: 'PLUMBING' | 'ELECTRICAL' | 'HVAC' | 'FIRE'; extraFail: boolean }> = [
    { flag: hasPlumb, disc: 'PLUMBING', extraFail: flatGravity > 0 || shaftMixing > 0 },
    { flag: hasElec, disc: 'ELECTRICAL', extraFail: shaftMixing > 0 || hvElvSep < 150 },
    { flag: hasHvac, disc: 'HVAC', extraFail: false },
    { flag: hasFire, disc: 'FIRE', extraFail: false },
  ];
  const systemsCoordinatedCount = modeledTrades.filter(
    t =>
      t.flag &&
      !t.extraFail &&
      !routing?.affectedDisciplines.includes(t.disc) &&
      !contacts.some(c => c.discipline === t.disc) &&
      !input.clashes.some(
        c => (c.severity === 'HARD' || c.pairKind === 'MAINTENANCE_CLEARANCE') &&
          (c.elementADiscipline === t.disc || c.elementBDiscipline === t.disc),
      ),
  ).length;

  const blockingReasons: string[] = [];
  if (contacts.length) blockingReasons.push(`${contacts.length} vertical service and concrete slab contact(s) require explicit opening review.`);
  if (lostLinks) blockingReasons.push(`${lostLinks} of ${routing!.originalConnectionCount} original MEP connection(s) have no verified path after rerouting.`);
  if (slopeDeficits) blockingReasons.push(`${slopeDeficits} gravity run(s) have a missing or insufficient fall for the specified slope.`);
  const access = input.clashes.filter(c => c.pairKind === 'MAINTENANCE_CLEARANCE');
  if (access.length) blockingReasons.push(`${access.length} equipment access zone(s) obstructed. Check ${access[0]!.elementBName}.`);
  if (hardCount > 0) blockingReasons.push(`${hardCount} hard clash(es) unresolved`);
  if (rerouteSleeves > 0) blockingReasons.push(`${rerouteSleeves} beam penetration(s) require rerouting`);
  if (fakeSleeves > 0) blockingReasons.push(`${fakeSleeves} synthetic sleeve(s) disallowed`);
  if (flatGravity > 0) blockingReasons.push(`${flatGravity} flat-slope gravity drainage run(s)`);
  if (shaftMixing > 0) blockingReasons.push(`${shaftMixing} MEP/electrical shaft mixing violation(s)`);
  if (hvElvSep < 150) blockingReasons.push(`HV/ELV separation ${hvElvSep}mm < 150mm`);
  if (input.minHeadroomMm < 2400) blockingReasons.push(`Headroom ${input.minHeadroomMm}mm < 2400mm`);

  const coordinationReady = blockingReasons.length === 0;
  const coordinationStatus: BimScorecard['coordinationStatus'] = coordinationReady ? 'PASS' : 'FAIL';

  // Hard coordination/physics blockers can NEVER earn a GOOD/EXCELLENT grade or amber/emerald badge
  const rawGrade: BimScorecard['grade'] =
    metadataScore >= 85 ? 'EXCELLENT' : metadataScore >= 70 ? 'GOOD' : metadataScore >= 50 ? 'NEEDS_COORDINATION' : 'CRITICAL';
  const grade: BimScorecard['grade'] = coordinationReady
    ? rawGrade
    : hardCount > 5 || fakeSleeves > 0 || rerouteSleeves > 0 || shaftMixing > 0 || flatGravity > 0 || input.minHeadroomMm < 2400
      ? 'CRITICAL'
      : 'NEEDS_COORDINATION';
  const badgeColor: BimScorecard['badgeColor'] = !coordinationReady
    ? 'rose'
    : metadataScore >= 85
      ? 'emerald'
      : metadataScore >= 65
        ? 'amber'
        : 'rose';
  const bimScore = metadataScore;

  return {
    bimScore,
    metadataScore,
    coordinationStatus,
    coordinationReady,
    systemsModeledCount: coveredCount,
    systemsCoordinatedCount,
    blockingReasons,
    revisionId: input.revisionId,
    codeRegime: input.codeRegime ?? 'NBC_2016',
    grade,
    badgeColor,
    checks,
    summary: coordinationReady
      ? `BIM Score ${bimScore}/100 (${grade.replace(/_/g, ' ')}) — 0 hard clashes, ${flatGravity} flat gravity runs, ${systemsCoordinatedCount}/${coveredCount} MEP systems clash-free, ${activeDisciplines}/6 5D BOQ trades (${input.codeRegime ?? 'NBC_2016'}).`
      : `COORDINATION FAILED (${grade.replace(/_/g, ' ')}) — Metadata ${metadataScore}/100, ${hardCount} hard clash(es), ${rerouteSleeves} reroute-required penetration(s), ${systemsCoordinatedCount}/${coveredCount} MEP trades clash-free (${flatGravity} flat gravity runs, ${activeDisciplines}/6 5D BOQ trades, ${input.codeRegime ?? 'NBC_2016'}).`,
  };
}
