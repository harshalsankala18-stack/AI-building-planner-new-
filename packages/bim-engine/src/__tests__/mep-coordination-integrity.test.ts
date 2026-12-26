import type { StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import { describe, expect, it } from 'vitest';
import { autoRerouteClashes, detectBimClashes, measureHvElvSeparationMm } from '../clash-engine.js';
import { deriveProjectNamespaceUuid } from '../global-id.js';
import { auditRoutingIntegrity, distributionGraph } from '../mep-3d-router.js';
import type { Lod350ClearanceBox, MepSegment3D } from '../types.js';

const frame = { structural3dModel: { concreteElements: [] } } as unknown as StructuralEvaluationResult;
const ns = deriveProjectNamespaceUuid('test');
const feeder: MepSegment3D = {
  id: 'feed', tag: 'F', humanLabel: 'Power', discipline: 'ELECTRICAL',
  kind: 'ELEC_FEEDER_CONDUIT', ifcClass: 'IfcCableCarrierSegment', systemName: 'Power',
  storyIndex: 0, storyName: 'Ground', unitId: 'A', startMm: [0, 0, 2510], endMm: [0, 1000, 2510],
  widthMm: 40, heightMm: 40, diameterMm: 40,
};

describe('physical MEP link and clearance evidence', () => {
  it('catches inter-unit crossings between sample points and at shared endpoints', () => {
    const elv: MepSegment3D = {
      ...feeder, id: 'data', unitId: 'B', kind: 'ELEC_ELV_CONDUIT', systemName: 'Data',
      startMm: [-500, 400, 2510], endMm: [5500, 400, 2510],
    };
    for (const route of [elv, { ...elv, startMm: feeder.endMm }]) {
      expect(measureHvElvSeparationMm([route, feeder])).toBe(0);
      expect(detectBimClashes([route, feeder], frame)).toMatchObject([{ pairKind: 'HV_VS_ELV', severity: 'HARD' }]);
    }
    const raised = { ...elv, startMm: [-500, 400, 2700], endMm: [5500, 400, 2700] } as const;
    expect(measureHvElvSeparationMm([raised, feeder])).toBe(150);
    expect(detectBimClashes([raised, feeder], frame)).toEqual([]);
  });

  it('does not connect neighbouring entries or ambiguous branches without common endpoint geometry', () => {
    const jump: MepSegment3D = { ...feeder, id: 'jump', startMm: [10, 1000, 2510], endMm: [10, 1000, 2640] };
    const end: MepSegment3D = { ...feeder, id: 'end', startMm: feeder.endMm, endMm: [2000, 1000, 2510] };
    const graph = distributionGraph(ns, [end, jump, feeder], []);
    expect(graph.distributionPorts).toHaveLength(6);
    expect(graph.portConnections).toMatchObject([{ sourcePortId: 'PORT_OUT_feed', sinkPortId: 'PORT_IN_end' }]);
    const ambiguous = { ...jump, startMm: feeder.endMm };
    expect(distributionGraph(ns, [feeder, ambiguous, end], []).portConnections).toEqual([]);
    expect(distributionGraph(ns, [feeder, { ...end, unitId: 'B' }], []).portConnections).toEqual([]);
  });

  it('uses equipment access zones during a read-only reroute and counts unmovable warnings', () => {
    const structure = {
      ...frame, boundsMm: { minX: -3000, minY: -3000, maxX: 3000, maxY: 3000 },
      stories: [{ storyIndex: 0, elevationM: 3.2 }], slabThicknessMm: 150,
    } as unknown as StructuralEvaluationResult;
    const crossing: MepSegment3D = {
      ...feeder, id: 'elv', kind: 'ELEC_ELV_CONDUIT', systemName: 'ELV',
      startMm: [-1000, 500, 2510], endMm: [1000, 500, 2510],
    };
    const riser: MepSegment3D = {
      ...feeder, id: 'riser', startMm: [2000, 2000, 0], endMm: [2000, 2000, 3200],
    };
    const zone: Lod350ClearanceBox = {
      id: 'fan', globalId: 'fan', hostId: 'fan-equipment', hostName: 'Fan',
      kind: 'VAV_AHU_FILTER_PULL', discipline: 'HVAC', storyIndex: 0, storyName: 'Ground',
      minMm: [1800, 1800, 2600], maxMm: [2200, 2200, 2900], requiredClearanceMm: 800,
    };
    const input = [feeder, crossing, riser];
    const saved = structuredClone(input);
    const proposal = autoRerouteClashes(input, structure, [], [zone]);
    expect(input).toEqual(saved);
    expect(proposal.summary).toMatchObject({
      hardClashesBefore: 1, clearanceClashesBefore: 1, hardClashesAfter: 0, clearanceClashesAfter: 1,
    });
    expect(proposal.summary.minClearHeadroomMm).toBeGreaterThanOrEqual(2400);
    expect(measureHvElvSeparationMm(proposal.segments)).toBeGreaterThanOrEqual(150);
    expect(detectBimClashes(proposal.segments, structure, [], [zone]))
      .toMatchObject([{ pairKind: 'MAINTENANCE_CLEARANCE', elementAId: 'riser' }]);
  });

  it('preserves branch fall when raising a free inlet, and refuses to lift an attached inlet', () => {
    const structure = { ...frame, boundsMm: { minX: -3000, minY: -3000, maxX: 5000, maxY: 5000 },
      stories: [{ storyIndex: 0, elevationM: 3.2 }], slabThicknessMm: 150 } as unknown as StructuralEvaluationResult;
    const first: MepSegment3D = {
      ...feeder, id: 'free', discipline: 'PLUMBING', systemName: 'Drainage', kind: 'SWR_BRANCH',
      ifcClass: 'IfcPipeSegment', isGravityDrainage: true, slopeRatio: 0.02, plenumTier: 2,
      widthMm: 100, heightMm: 100, diameterMm: 100, startMm: [0, 0, 2540], endMm: [0, 1000, 2520],
    };
    const second: MepSegment3D = { ...first, id: 'sink', startMm: first.endMm, endMm: [2000, 1000, 2480] };
    const power: MepSegment3D = { ...feeder, plenumTier: 1, startMm: [1000, 500, 2440], endMm: [1000, 1500, 2440] };
    const anchor: MepSegment3D = { ...first, id: 'anchor', endMm: first.startMm, startMm: [-1000, 0, 2560] };
    const model = (segments: readonly MepSegment3D[]) => ({ segments, ...distributionGraph(ns, segments, []) });
    for (const fixed of [true, false]) {
      const initial = model([first, second, power, ...(fixed ? [anchor] : [])]);
      const routed = autoRerouteClashes(initial.segments, structure);
      const audit = auditRoutingIntegrity(initial, model(routed.segments));
      expect(routed.summary.hardClashesBefore).toBeGreaterThan(0);
      expect(routed.summary.hardClashesAfter).toBe(0);
      expect(audit.gravitySlopeDeficitIds).toEqual([]);
      expect(audit.lostConnectionIds).toEqual(fixed ? ['CONN_free_sink'] : []);
      const inlet = routed.segments.find(s => s.id === first.id)!;
      expect(inlet.startMm[2] - inlet.endMm[2]).toBe(20);
      if (fixed) expect(inlet.startMm).toEqual(anchor.endMm);
      else expect(inlet.startMm[2]).toBeGreaterThan(2540);
    }
  });

  it('trims a reversing offset without losing the original directed elbow or terminal', () => {
    const structure = { ...frame, boundsMm: { minX: -3000, minY: -3000, maxX: 5000, maxY: 5000 },
      stories: [{ storyIndex: 0, elevationM: 3.2 }], slabThicknessMm: 150 } as unknown as StructuralEvaluationResult;
    const first: MepSegment3D = { ...feeder, startMm: [0, 0, 2650], endMm: [0, 1500, 2650] };
    const second: MepSegment3D = { ...feeder, id: 'run', startMm: first.endMm, endMm: [2500, 1500, 2650] };
    const zone: Lod350ClearanceBox = { id: 'zone', globalId: 'zone', hostName: 'Filter', hostId: 'unit',
      discipline: 'HVAC', kind: 'VAV_AHU_FILTER_PULL', storyIndex: 0, storyName: 'Ground',
      minMm: [1000, 1400, 2400], maxMm: [1500, 1800, 3100], requiredClearanceMm: 200 };
    const moved = autoRerouteClashes([first, second], structure, [], [zone]);
    expect(moved.summary.clearanceClashesAfter).toBe(0);
    const a = moved.segments.find(s => s.id === first.id)!;
    const b = moved.segments.find(s => s.id === second.id)!;
    expect(a.startMm).toEqual(first.startMm);
    expect(a.endMm[1]).toBeLessThan(first.endMm[1]);
    expect(a.endMm).toEqual(b.startMm);
    expect(moved.segments.some(s => s.id === 'run_DOG_S')).toBe(false);
    expect(moved.segments.find(s => s.id === 'run_DOG_E')?.endMm).toEqual(second.endMm);
    expect(distributionGraph(ns, moved.segments, []).portConnections.map(c => c.id)).toContain('CONN_feed_run');
  });

  it('requires a directed path through new elbows and the original gravity fall even on a clash-free route', () => {
    const first: MepSegment3D = {
      ...feeder, id: 's1', discipline: 'PLUMBING', systemName: 'Drainage', kind: 'SWR_BRANCH',
      ifcClass: 'IfcPipeSegment', isGravityDrainage: true, slopeRatio: 0.02,
      startMm: [0, 0, 2700], endMm: [1000, 0, 2680],
    };
    const second: MepSegment3D = { ...first, id: 's2', startMm: first.endMm, endMm: [2000, 0, 2660] };
    const model = (segments: MepSegment3D[]) => ({ segments, ...distributionGraph(ns, segments, []) });
    const initial = model([first, second]);
    const shorter: MepSegment3D = { ...first, endMm: [500, 0, 2690] };
    const elbow: MepSegment3D = { ...first, id: 'elbow', startMm: shorter.endMm };
    expect(auditRoutingIntegrity(initial, model([shorter, elbow, second]))).toMatchObject({
      originalConnectionCount: 1, lostConnectionIds: [], gravitySlopeDeficitIds: [],
    });
    const broken = model([{ ...first, slopeRatio: 0.001, endMm: [1000, 0, 2699] }, second]);
    expect(detectBimClashes(broken.segments, frame)).toEqual([]);
    expect(auditRoutingIntegrity(initial, broken)).toEqual({
      originalConnectionCount: 1, lostConnectionIds: ['CONN_s1_s2'], gravitySlopeDeficitIds: ['s1'],
      affectedDisciplines: ['PLUMBING'],
    });
  });
});
