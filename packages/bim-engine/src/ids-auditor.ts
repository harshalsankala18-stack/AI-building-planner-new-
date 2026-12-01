import type {
  BimClashItem,
  BimElementMeta,
  BimScorecard,
  Boq5dSummary,
  IdsCheckItem,
  IfcVerificationReport,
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
}

/**
 * Computes the 5-pillar OpenBIM IDS Compliance Audit & weighted 0-100 `bimScore`.
 */
export function auditIdsCompliance(input: IdsAuditInput): BimScorecard {
  const checks: IdsCheckItem[] = [];

  // Pillar 1: Spatial Hierarchy Completeness (20 pts)
  const hasProjectStructure = input.ifcVerification.completeness === 'complete' && input.storeysCount >= 1;
  const wallCount = input.elements.filter(e => e.ifcClass === 'IfcWall').length;
  const slabCount = input.elements.filter(e => e.ifcClass === 'IfcSlab').length;
  const colOrBeamCount = input.elements.filter(e => e.ifcClass === 'IfcColumn' || e.ifcClass === 'IfcBeam').length;

  let spatialPts = 0;
  if (input.storeysCount >= 1) spatialPts += 6;
  if (input.ifcVerification.ifcLiteVerified && input.ifcVerification.completeness === 'complete') spatialPts += 6;
  if (wallCount > 0 && slabCount > 0) spatialPts += 4;
  if (colOrBeamCount > 0) spatialPts += 4;
  checks.push({
    id: 'spatial_hierarchy',
    title: 'Spatial Hierarchy & IFC4 Containment',
    maxPoints: 20,
    earnedPoints: spatialPts,
    status: spatialPts >= 18 ? 'PASS' : spatialPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${input.storeysCount} Storeys · ${input.ifcVerification.entityCount} Entities`,
    details: hasProjectStructure
      ? 'IfcProject -> IfcSite -> IfcBuilding -> IfcBuildingStorey containment verified cleanly.'
      : 'Partial spatial hierarchy containment in IFC export.',
  });

  // Pillar 2: IFC Class & PropertySet Metadata Completeness (20 pts)
  const totalEls = Math.max(1, input.elements.length);
  const withNameAndGlobalId = input.elements.filter(e => e.globalId.length === 22 && e.name.trim().length > 0).length;
  const withPsets = input.elements.filter(e => Object.keys(e.psets).length > 0).length;
  const psetCoverage = (withNameAndGlobalId + withPsets) / (2 * totalEls);
  const psetPts = Math.round(psetCoverage * 20);
  checks.push({
    id: 'ifc_pset_completeness',
    title: 'IFC Class & Pset_* Property Completeness',
    maxPoints: 20,
    earnedPoints: psetPts,
    status: psetPts >= 17 ? 'PASS' : psetPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${Math.round(psetCoverage * 100)}% Pset Coverage`,
    details: `${withPsets}/${totalEls} elements carry standard IFC4 Pset_* property sets and 22-char GlobalIds.`,
  });

  // Pillar 3: MEP System & Equipment Coverage (20 pts)
  const hasPlumb = input.mep.segments.some(s => s.discipline === 'PLUMBING');
  const hasElec = input.mep.segments.some(s => s.discipline === 'ELECTRICAL');
  const hasHvac = input.mep.segments.some(s => s.discipline === 'HVAC');
  const hasFire = input.mep.segments.some(s => s.discipline === 'FIRE');
  const coveredCount = [hasPlumb, hasElec, hasHvac, hasFire].filter(Boolean).length;
  const eqCount = input.mep.equipment.length;
  const mepPts = coveredCount * 4 + (eqCount >= 6 ? 4 : Math.min(4, Math.floor(eqCount / 2)));
  checks.push({
    id: 'mep_system_coverage',
    title: 'Multi-Discipline MEP System & Equipment Coverage',
    maxPoints: 20,
    earnedPoints: mepPts,
    status: mepPts >= 18 ? 'PASS' : mepPts >= 12 ? 'WARN' : 'FAIL',
    metricLabel: `${coveredCount}/4 Disciplines · ${eqCount} Equipment`,
    details: `Plumbing, Electrical, HVAC, and Fire Fighting risers/branches sized with tanks, DBs, IDUs/ODUs & pumps.`,
  });

  // Pillar 4: Clash-Free 3D Coordination & Ceiling Headroom (25 pts)
  const hardCount = input.clashes.filter(c => c.severity === 'HARD').length;
  const clearCount = input.clashes.filter(c => c.severity === 'CLEARANCE').length;
  let clashPts = 25;
  clashPts -= Math.min(18, hardCount * 3);
  clashPts -= Math.min(5, clearCount * 1);
  if (input.minHeadroomMm < 2400) {
    clashPts -= Math.min(6, Math.ceil((2400 - input.minHeadroomMm) / 50) * 2);
  }
  clashPts = Math.max(0, clashPts);
  checks.push({
    id: 'clash_free_geometry',
    title: 'Clash-Free Coordination & >= 2400mm Headroom',
    maxPoints: 25,
    earnedPoints: clashPts,
    status: hardCount === 0 && input.minHeadroomMm >= 2400 ? 'PASS' : hardCount <= 2 ? 'WARN' : 'FAIL',
    metricLabel: `${hardCount} Hard Clashes · ${input.minHeadroomMm}mm Min Headroom`,
    details:
      hardCount === 0
        ? `Zero hard MEP-vs-Structure or inter-discipline clashes; ceiling headroom maintained at ${input.minHeadroomMm}mm.`
        : `${hardCount} hard clashes and ${clearCount} clearance warnings active — run Auto-Reroute to coordinate below beam soffits.`,
  });

  // Pillar 5: 5D Cost & Material BOQ Reconciliation (15 pts)
  const activeDisciplines = input.boq5d.subtotals.filter(s => s.totalCost > 0).length;
  const boqPts = Math.min(15, activeDisciplines * 2 + (input.boq5d.csvContent.length > 100 ? 3 : 0));
  checks.push({
    id: 'boq_reconciliation',
    title: '6-Discipline 5D Quantity & Cost BOQ',
    maxPoints: 15,
    earnedPoints: boqPts,
    status: boqPts >= 13 ? 'PASS' : boqPts >= 9 ? 'WARN' : 'FAIL',
    metricLabel: `${activeDisciplines}/6 Disciplines Quantified`,
    details: `Architecture, Structural RCC/Rebar, Plumbing, Electrical, HVAC & Fire reconciled into unified CSV/BOQ.`,
  });

  const bimScore = Math.max(
    0,
    Math.min(
      100,
      checks.reduce((acc, c) => acc + c.earnedPoints, 0),
    ),
  );

  const grade: BimScorecard['grade'] =
    bimScore >= 85 ? 'EXCELLENT' : bimScore >= 70 ? 'GOOD' : bimScore >= 50 ? 'NEEDS_COORDINATION' : 'CRITICAL';
  const badgeColor: BimScorecard['badgeColor'] =
    bimScore >= 85 ? 'emerald' : bimScore >= 65 ? 'amber' : 'rose';

  return {
    bimScore,
    grade,
    badgeColor,
    checks,
    summary: `BIM Score ${bimScore}/100 (${grade.replace('_', ' ')}) — ${hardCount} hard clash(es), ${coveredCount}/4 MEP systems coordinated, ${activeDisciplines}/6 5D BOQ trades.`,
  };
}
