import { isDeepStrictEqual } from 'node:util';
import type { Building } from '@ai-floor-planner/core';
import { evaluateVerticalOpeningContinuity } from '@ai-floor-planner/geometry-engine';
import {
  assessAreas, auditStiltVertical, matchesLegacyGeneratedMepPlan, reviewRoofStairArrivals, withMepEngineering,
} from '@ai-floor-planner/planning-engine';

function inspect(b: Building) {
  const audit = auditStiltVertical(b);
  const openings = evaluateVerticalOpeningContinuity(b);
  const stacks = b.mepEngineering?.verticalStacks ?? [];
  const ids = new Set(stacks.map(s => s.id));
  const crossings = openings.crossings.filter(c => ids.has(c.id));
  const failed = openings.crossings.filter(c => c.status !== 'VERIFIED_CLEAR');
  return {
    stairIssues: audit.issues, liftBeamContacts: audit.liftBeamContacts,
    openingStatus: openings.status, totalCrossings: openings.checkedCrossingCount,
    stacks: stacks.length, stackCrossings: crossings.length,
    blockedStackCrossings: crossings.filter(c => c.status !== 'VERIFIED_CLEAR').length,
    failures: failed.map(c => ({ id: c.id, slab: c.slabFloorId, status: c.status, reason: c.reason })),
  };
}

/** A comparison only. No candidate building, saved geometry, structural design,
 * service quantities or export may be published under the source revision. */
export function studyVertical(source: Building) {
  const blocked = (reason: string) => ({ status: 'BLOCKED' as const, issues: [reason], saved: false, deliveryBlocked: true });
  try {
    const requirements = source.metadata.generationBrief?.areaRequirements;
    const recorded = source.metadata.areaAssessment;
    if (!requirements || !recorded || recorded.revision !== source.version || recorded.outcome !== 'EXACT') {
      return blocked('A current exact apartment ledger is required.');
    }
    const actual = assessAreas(source, requirements);
    if (!actual.rows.length || actual.outcome !== 'EXACT' || !isDeepStrictEqual(JSON.parse(JSON.stringify(recorded.rows)), JSON.parse(JSON.stringify(actual.rows)))) {
      return blocked('The stored apartment measurements differ from the current geometry.');
    }
    const before = inspect(source);
    const roof = reviewRoofStairArrivals(source);
    const revised = roof.candidate ?? source;
    const problems = [...roof.issues];
    let trial = revised;
    if (before.blockedStackCrossings > 0) {
      if (matchesLegacyGeneratedMepPlan(source)) trial = withMepEngineering(revised);
      else problems.push('Some shafts are obstructed. Custom or already revised services were retained.');
    }
    const result = assessAreas(trial, requirements);
    if (result.outcome !== 'EXACT' || !isDeepStrictEqual(actual.rows, result.rows) ||
        !isDeepStrictEqual(actual.parking, result.parking)) {
      return blocked('Trial rejected because apartment areas or parking changed.');
    }
    const after = inspect(trial);
    const stacks = trial.mepEngineering?.verticalStacks ?? [];
    const expected = stacks.reduce((n, s) => n + Math.max(0, s.floorIds.length - 1), 0);
    if (!expected || after.stacks !== before.stacks || after.stackCrossings !== expected ||
        after.stackCrossings < before.stackCrossings || after.failures.length > before.failures.length) {
      return blocked('Incomplete shaft coverage or increased slab obstruction. No trial accepted.');
    }
    if (after.openingStatus !== 'VERIFIED_CLEAR') problems.push('One or more slab crossings remain unresolved.');
    if (after.liftBeamContacts) problems.push('Lift enclosure and beam contacts require dimensional review.');
    const doors = trial.floors.filter(f => f.floorUse === 'ROOF').flatMap(f => f.doors.filter(d =>
      d.connectsRooms.some(id => f.rooms.some(r => r.id === id && r.architecturalRole === 'STAIR_MUMTY')) &&
      d.connectsRooms.some(id => f.rooms.some(r => r.id === id && r.architecturalRole === 'ROOF_EQUIPMENT_ZONE'))));
    if (doors.length) problems.push(doors.length + ' roof stair doors face equipment space. A clear route to the terrace is unverified.');
    const stackChanges = trial === revised ? [] : stacks.map(s => ({
      id: s.id, position: s.position, widthMm: s.widthMm, depthMm: s.depthMm, floorIds: s.floorIds,
    }));
    return {
      status: problems.length ? 'BLOCKED' as const : 'REVIEW_REQUIRED' as const,
      before, after, repairedStairIds: roof.repairedStairIds, stackChanges, exactFlats: actual.rows.length,
      issues: problems, review: [...roof.review, 'Verify the separate 3D service routes, structural openings and maintenance clearances.'],
      saved: false, deliveryBlocked: true,
    };
  } catch {
    return blocked('Incomplete geometry or service records prevented an independent comparison.');
  }
}
