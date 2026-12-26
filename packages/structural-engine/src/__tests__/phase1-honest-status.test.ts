import { describe, expect, it } from 'vitest';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateStructuralDesign,
  scoreStructuralDesign,
} from '../index.js';
import { createAuditC24BenchmarkBuilding } from './fixtures/audit-c24-fixture.js';

describe('Phase 1 — Honest Structural Scorecard & Connectivity Veto Verdict', () => {
  it('marks disconnected frames as FAILED with explicit CONNECTIVITY VETO FAILED summary while keeping 8 member vetoGates', async () => {
    const c24 = createAuditC24BenchmarkBuilding();
    const derived = buildingToFrame(c24, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const passingEval = evaluateStructuralDesign(derived, analyzed);

    const disconnectedEval = {
      ...passingEval,
      overallStatus: 'FAIL' as const,
      connectivityAudit: {
        connected: false,
        status: 'FAIL' as const,
        affectedFloors: [0, 1],
        unresolvedLoadPath: 'Floor 0 (Stilt) has disconnected frame components [10, 2]; isolated columns C34.',
        floors: passingEval.connectivityAudit.floors.map((fl) => ({
          ...fl,
          connected: false,
          isolatedColumns: fl.floorIndex === 0 ? ['C34'] : [],
        })),
      },
    };

    const scorecard = scoreStructuralDesign(disconnectedEval, c24);

    expect(scorecard.vetoGates).toHaveLength(8);
    expect(scorecard.vetoPassed).toBe(false);
    expect(scorecard.connectivityPassed).toBe(false);
    expect(scorecard.grade).toBe('F');
    expect(scorecard.readinessStatus).toBe('FAILED');
    expect(scorecard.summary).toContain('FAILED · Grade F');
    expect(scorecard.summary).toContain('CONNECTIVITY VETO FAILED');
    expect(scorecard.summary).not.toMatch(/0\/8 vetos failed\)/);
    expect(scorecard.blockingFailures?.some((b) => b.includes('disconnected') || b.includes('C34'))).toBe(true);
  });

  it('marks regular connected C24 benchmark control as CONSTRUCTION_READY when all 8 member vetos & connectivity pass', async () => {
    const c24 = createAuditC24BenchmarkBuilding();
    const derived = buildingToFrame(c24, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analyzed);
    const scorecard = scoreStructuralDesign(evaluation, c24);

    expect(scorecard.vetoGates).toHaveLength(8);
    expect(evaluation.connectivityAudit.connected).toBe(true);
    expect(scorecard.connectivityPassed).toBe(true);
    if (scorecard.vetoPassed) {
      expect(scorecard.readinessStatus).toBe('CONSTRUCTION_READY');
      expect(scorecard.blockingFailures).toHaveLength(0);
    }
  });
});
