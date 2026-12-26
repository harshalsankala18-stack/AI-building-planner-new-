import { describe, expect, it } from 'vitest';
import { auditIdsCompliance } from '../ids-auditor.js';
import type { BimClashItem, BimElementMeta, Boq5dSummary, IfcVerificationReport, MepSystem3DModel } from '../types.js';

function makeValidGuid(idx: number): string {
  return `2O26Phase1TestGuid${String(idx).padStart(4, '0')}`.slice(0, 22);
}

function makeSyntheticAuditInputs(hardClashCount: number, rerouteCount: number) {
  const elements: BimElementMeta[] = [
    {
      id: 'wall-1',
      globalId: makeValidGuid(1),
      ifcClass: 'IfcWall',
      discipline: 'ARCHITECTURAL',
      name: 'Exterior Wall',
      storyIndex: 0,
      storyName: 'Ground',
      minMm: [0, 0, 0],
      maxMm: [6000, 230, 3000],
      volumeM3: 4.14,
      areaM2: 18,
      lengthM: 6,
      material: 'AAC Block',
      psets: { Pset_WallCommon: { IsExternal: true } },
    },
    {
      id: 'slab-1',
      globalId: makeValidGuid(2),
      ifcClass: 'IfcSlab',
      discipline: 'STRUCTURAL',
      name: 'First Slab',
      storyIndex: 0,
      storyName: 'Ground',
      minMm: [0, 0, 2850],
      maxMm: [6000, 6000, 3000],
      volumeM3: 5.4,
      areaM2: 36,
      lengthM: 6,
      material: 'M30 Concrete',
      psets: { Pset_SlabCommon: { IsExternal: false } },
    },
    {
      id: 'beam-1',
      globalId: makeValidGuid(3),
      ifcClass: 'IfcBeam',
      discipline: 'STRUCTURAL',
      name: 'B39_L1',
      storyIndex: 0,
      storyName: 'Ground',
      minMm: [0, 0, 2500],
      maxMm: [6000, 300, 2850],
      volumeM3: 0.63,
      areaM2: 4.2,
      lengthM: 6,
      material: 'M30 Concrete',
      psets: { Pset_BeamCommon: { Span: 6000 } },
    },
  ];

  const clashes: BimClashItem[] = Array.from({ length: hardClashCount }, (_, i) => ({
    id: `clash-${i + 1}`,
    code: `BWIC-${String(i + 1).padStart(3, '0')}`,
    severity: 'HARD',
    phase: 'CORE_AND_SHELL',
    pairKind: 'MEP_VS_BEAM',
    storyIndex: 0,
    storyName: 'Ground',
    runKey: `run-${i % 2 === 0 ? 'plumb' : 'elec'}`,
    levelGridKey: 'L1',
    zoneKey: 'Z1',
    elementAId: `mep-${i + 1}`,
    elementAName: i % 2 === 0 ? 'SWR Waste Header' : 'HV Conduit Trunk',
    elementADiscipline: i % 2 === 0 ? 'PLUMBING' : 'ELECTRICAL',
    elementBId: 'beam-1',
    elementBName: 'B39_L1',
    elementBDiscipline: 'STRUCTURAL',
    overlapMm: [120, 49, 100],
    centerMm: [2500, 150, 2520],
    clearanceMm: -49,
    requiredClearanceMm: 50,
    description: 'Pipe penetrates beam web',
    suggestedFix: 'Drop route below soffit',
  }));

  const mep: MepSystem3DModel = {
    segments: [
      { id: 's-plumb', discipline: 'PLUMBING', kind: 'SWR_SOIL', storyIndex: 0, storyName: 'Ground', startMm: [0, 0, 2300], endMm: [3000, 0, 2240], outerDiaMm: 110, label: 'SWR-1', isGravity: true, slopeRatio: 0.02 },
      { id: 's-elec', discipline: 'ELECTRICAL', kind: 'HV_FEEDER', storyIndex: 0, storyName: 'Ground', startMm: [0, 500, 2500], endMm: [3000, 500, 2500], outerDiaMm: 60, label: 'HV-1' },
      { id: 's-hvac', discipline: 'HVAC', kind: 'HVAC_REFRIGERANT', storyIndex: 0, storyName: 'Ground', startMm: [0, 900, 2550], endMm: [3000, 900, 2550], outerDiaMm: 50, label: 'HVAC-1' },
      { id: 's-fire', discipline: 'FIRE', kind: 'FIRE_SPRINKLER', storyIndex: 0, storyName: 'Ground', startMm: [0, 1200, 2600], endMm: [3000, 1200, 2600], outerDiaMm: 40, label: 'FIRE-1' },
    ] as unknown as MepSystem3DModel['segments'],
    equipment: Array.from({ length: 6 }, (_, i) => ({
      id: `eq-${i}`,
      discipline: 'PLUMBING',
      kind: 'OHWT_TANK',
      storyIndex: 0,
      storyName: 'Ground',
      positionMm: [i * 500, 200, 1000],
      label: `EQ-${i}`,
    })) as unknown as MepSystem3DModel['equipment'],
    clearanceBoxes: [],
    distributionSystems: [1, 2, 3, 4] as unknown as MepSystem3DModel['distributionSystems'],
    distributionPorts: Array.from({ length: 8 }, (_, i) => i) as unknown as MepSystem3DModel['distributionPorts'],
    portConnections: [1, 2, 3, 4] as unknown as MepSystem3DModel['portConnections'],
    schedules: {
      plumbing: { minManningVelocityMs: 0.72, maxManningVelocityMs: 0.78, flatSlopeGravityRuns: 0 } as unknown as MepSystem3DModel['schedules']['plumbing'],
      electrical: { hvElvSeparationMm: 240 } as unknown as MepSystem3DModel['schedules']['electrical'],
      hvac: {} as unknown as MepSystem3DModel['schedules']['hvac'],
      fire: {} as unknown as MepSystem3DModel['schedules']['fire'],
    },
    coreShaftCenterMm: [1000, 1000],
    electricalShaftCenterMm: [2000, 1000],
    fireShaftCenterMm: [3000, 1000],
  };

  const ifcVerification: IfcVerificationReport = {
    schema: 'IFC4',
    completeness: 'complete',
    ifcLiteVerified: true,
    entityCount: 120,
    compilerEngine: 'ifcopenshell',
    classCounts: { IfcWall: 1, IfcSlab: 1, IfcBeam: 1 },
  };

  const boq5d: Boq5dSummary = {
    revisionId: 'REV-1',
    currency: 'INR',
    totalProjectCost: 5_000_000,
    lineItems: [],
    csvContent: 'item,cost\n' + 'x,100\n'.repeat(20),
    subtotals: [
      { discipline: 'Architecture', itemCount: 5, totalCost: 2_000_000, sharePct: 40 },
      { discipline: 'Structure', itemCount: 5, totalCost: 1_500_000, sharePct: 30 },
      { discipline: 'Plumbing', itemCount: 3, totalCost: 500_000, sharePct: 10 },
      { discipline: 'Electrical', itemCount: 3, totalCost: 500_000, sharePct: 10 },
      { discipline: 'HVAC', itemCount: 2, totalCost: 300_000, sharePct: 6 },
      { discipline: 'Fire', itemCount: 2, totalCost: 200_000, sharePct: 4 },
    ],
  } as unknown as Boq5dSummary;

  return {
    storeysCount: 2,
    elements,
    mep,
    clashes,
    minHeadroomMm: 2500,
    boq5d,
    ifcVerification,
    revisionId: 'REV-1',
    metrics: {
      fakeSyntheticSleeves: 0,
      rerouteRequiredSleeveCount: rerouteCount,
      approvedSleeveCount: 3,
      flatSlopeGravityRuns: 0,
      shaftMixingViolations: 0,
      hvElvMinSeparationMm: 240,
    } as unknown as NonNullable<Parameters<typeof auditIdsCompliance>[0]['metrics']>,
  };
}

describe('Phase 1 — Honest BIM IDS Scorecard Verdict', () => {
  it('blocks a clash-free proposal with lost connectivity or a reduced gravity fall', () => {
    const input = makeSyntheticAuditInputs(0, 0);
    const result = auditIdsCompliance({ ...input, metrics: {
      ...input.metrics,
      routingIntegrity: {
        originalConnectionCount: 3, lostConnectionIds: ['link'], gravitySlopeDeficitIds: ['drain'],
        affectedDisciplines: ['PLUMBING'],
      },
    } });
    expect(result.coordinationReady).toBe(false);
    expect(result.systemsCoordinatedCount).toBe(3);
    expect(result.badgeColor).toBe('rose');
    expect(result.blockingReasons).toEqual([
      expect.stringContaining('no verified path'), expect.stringContaining('insufficient fall'),
    ]);
  });

  it('never assigns GOOD/EXCELLENT or 4/4 coordinated when hard clashes or reroute-required penetrations exist', () => {
    const scorecard = auditIdsCompliance(makeSyntheticAuditInputs(24, 12));

    expect(scorecard.metadataScore).toBeGreaterThanOrEqual(70);
    expect(scorecard.bimScore).toBe(scorecard.metadataScore);
    expect(scorecard.coordinationReady).toBe(false);
    expect(scorecard.coordinationStatus).toBe('FAIL');
    expect(scorecard.grade).toBe('CRITICAL');
    expect(scorecard.badgeColor).toBe('rose');
    expect(scorecard.systemsModeledCount).toBe(4);
    expect(scorecard.systemsCoordinatedCount).toBe(2); // Plumbing & Electrical have HARD clashes
    expect(scorecard.summary).toContain('COORDINATION FAILED');
    expect(scorecard.summary).toContain('2/4 MEP trades clash-free');
    expect(scorecard.summary).not.toContain('4/4 MEP systems coordinated');
    expect(scorecard.blockingReasons?.length).toBeGreaterThanOrEqual(2);
  });

  it('blocks a service intersecting a scheduled concrete panel even when the route retained all links', () => {
    const input = makeSyntheticAuditInputs(0, 0);
    const result = auditIdsCompliance({ ...input, metrics: { ...input.metrics!,
      requiresOpeningReview: true, verticalRiserContacts: [{ segmentId: 'wet', slabId: 'panel', discipline: 'PLUMBING' }] } });
    expect(result.coordinationReady).toBe(false);
    expect(result.systemsCoordinatedCount).toBe(3);
    expect(result.blockingReasons).toEqual([expect.stringContaining('explicit opening review')]);
  });

  it('keeps an obstructed equipment access zone under review even with zero hard clashes', () => {
    const input = makeSyntheticAuditInputs(0, 0);
    const clash = { ...makeSyntheticAuditInputs(1, 0).clashes[0]!,
      elementADiscipline: 'FIRE', elementBDiscipline: 'HVAC', elementBName: 'Fan',
      severity: 'CLEARANCE', pairKind: 'MAINTENANCE_CLEARANCE' } as const;
    const result = auditIdsCompliance({ ...input, clashes: [clash] });
    expect(result.coordinationReady).toBe(false);
    expect(result.systemsCoordinatedCount).toBe(2);
    expect(result.blockingReasons).toEqual([expect.stringContaining('Fan')]);
  });

  it('grants PASS / EXCELLENT / emerald when 0 clashes and all 4 MEP trades are clean', () => {
    const scorecard = auditIdsCompliance(makeSyntheticAuditInputs(0, 0));

    expect(scorecard.coordinationReady).toBe(true);
    expect(scorecard.coordinationStatus).toBe('PASS');
    expect(scorecard.grade).toBe('EXCELLENT');
    expect(scorecard.badgeColor).toBe('emerald');
    expect(scorecard.systemsModeledCount).toBe(4);
    expect(scorecard.systemsCoordinatedCount).toBe(4);
    expect(scorecard.blockingReasons).toHaveLength(0);
    expect(scorecard.summary).toContain('4/4 MEP systems clash-free');
  });
});
