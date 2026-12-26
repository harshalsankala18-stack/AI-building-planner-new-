/**
 * Master Canonical Synthesizer (§Stage B1 Single-Synthesis Rule).
 *
 * Applies the final geometric, opening, and structural synthesis pass ONCE onto
 * CanonicalBuilding before it is returned, persisted, or passed to downstream views
 * (2D Engineering, 2D Presentation Sheet, Pascal 3D Studio, AutoCAD/DXF, ETABS, and constraint-engine).
 */

import type { Building } from '@ai-floor-planner/core';
import {
  isMeasuredFamily, withAreaAssessment, withMepEngineering, computeReraAreaStatement, sanitizeAndClampOpeningsToHostWalls,
  sanitizeParkingBaysForPhysicalClearance,
} from '@ai-floor-planner/planning-engine';
import { synthesizeBuildingOpenings } from './opening-synthesizer.js';
import { solveBuildingStructuralGrid } from './structural-grid-solver.js';
import { synthesizeBasicInteriors } from './interior-furnishing-engine.js';

export function synthesizeCanonicalBuilding(building: Building): Building {
  if (!building || !building.floors || building.floors.length === 0) {
    return building;
  }

  // The measured dwelling already has hosted openings, stairs and a core.
  // A second opening/grid pass changes the measured thresholds and can
  // introduce unaccounted columns into a deferred structural design.
  if (isMeasuredFamily(building.metadata?.generationReport?.selectedFamily)) {
    return withAreaAssessment(withMepEngineering(synthesizeBasicInteriors(building)));
  }

  // 1. Synthesize categorized openings (100% reachability & ventilation)
  const synthesized = synthesizeBuildingOpenings(building);
  const withOpenings = { ...synthesized, floors: synthesized.floors.map(sanitizeAndClampOpeningsToHostWalls) };

  // A deferred apartment already has architectural stairs. Do not run the
  // provisional grid solver over it. The solver mirrors one floor's grid
  // to the entire stack, including living rooms and open light courts.
  // Preserve members supplied later, even if the original tag remains.
  const deferred = withOpenings.metadata?.tags?.includes('STRUCTURAL_DESIGN_DEFERRED');
  const rawWithStructure = deferred ? withOpenings : solveBuildingStructuralGrid(withOpenings).building;
  // Once the synthesizer populates columns/beams, never leave the misleading
  // STRUCTURAL_DESIGN_DEFERRED tag on the building; mark it clearly as an
  // unverified provisional synthesized grid.
  const hasMembers = rawWithStructure.floors.some(
    (fl) => (fl.columns?.length ?? 0) > 0 || (fl.beams?.length ?? 0) > 0,
  );
  const priorTags = rawWithStructure.metadata?.tags ?? [];
  const nextTags =
    hasMembers && priorTags.includes('STRUCTURAL_DESIGN_DEFERRED')
      ? [...priorTags.filter((t) => t !== 'STRUCTURAL_DESIGN_DEFERRED'), 'PROVISIONAL_SYNTHESIZED_GRID']
      : priorTags;
  // Ensure auto-mode stilt/basement parking never credits a bay colliding with final structural columns.
  const withStructure = {
    ...rawWithStructure,
    metadata: { ...rawWithStructure.metadata, tags: nextTags },
    floors: rawWithStructure.floors.map((fl) =>
      fl.floorUse === 'STILT_PARKING' || fl.floorUse === 'BASEMENT' || fl.level < 0
        ? sanitizeParkingBaysForPhysicalClearance(fl)
        : fl,
    ),
  };

  // 3. Synthesize collision-free basic house interiors & MEP ceiling fixtures (§Stage B2)
  const withInteriors = synthesizeBasicInteriors(withStructure);

  // 4. Synthesize coordinated Electrical, Plumbing, Reflected Ceiling & Fire Safety MEP plan
  const withMep = withMepEngineering(withInteriors);

  // 5. Compute authoritative RERA Carpet / Built-Up / Super Built-Up statement
  const reraAreaStatement = computeReraAreaStatement(withMep);
  return {
    ...withMep,
    metadata: {
      ...withMep.metadata,
      reraAreaStatement,
    },
  };
}
