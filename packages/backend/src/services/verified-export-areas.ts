import { isDeepStrictEqual } from 'node:util';
import type { AreaAssessment, Building } from '@ai-floor-planner/core';
import { apartmentBudgetFailure, assessAreas, isMeasuredFamily } from '@ai-floor-planner/planning-engine';
import { ExportError } from './export-selection.js';

/** Check the incoming evidence before a fresh calculation can replace it.
 * Exporters consume the newly measured figures from this same revision. */
export function verifiedExportAreas(building: Building, measured?: AreaAssessment) {
  const requirements = building.metadata?.generationBrief?.areaRequirements;
  const recorded = building.metadata?.areaAssessment;
  const current = requirements && (measured ?? assessAreas(building, requirements));
  const budget = apartmentBudgetFailure(current, requirements);
  if (budget) throw new ExportError('PROJECT_BUDGET_UNMET', budget);
  if (!isMeasuredFamily(building.metadata?.generationReport?.selectedFamily) &&
      recorded?.outcome !== 'EXACT' && current?.outcome !== 'EXACT') return;
  // Compare JSON fields independent of member order and omitted undefined
  // properties. This must be identical after an HTTP round trip.
  const wire = (r: AreaAssessment) => JSON.parse(JSON.stringify({
    policy: r.policy, version: r.version, revision: r.revision,
    rows: r.rows, floors: r.floors, status: r.status, floorBudgets: r.floorBudgets,
  }));
  if (current?.outcome !== 'EXACT' || recorded?.outcome !== 'EXACT' ||
      current.revision !== building.version || !isDeepStrictEqual(wire(recorded), wire(current))) {
    throw new ExportError('STALE_AREA_EVIDENCE', 'Recalculate and verify the exact apartment areas before export.');
  }
  return current;
}
