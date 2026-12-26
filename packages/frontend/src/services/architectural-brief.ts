import { apartmentInputs } from './flat-areas';
import { resolveIntakePlot } from './intake-plot';
import { INDIAN_FLOOR_PLATES, type BuildingShape } from '@ai-floor-planner/core';
import type { WizardState } from '../stores/useStudioStore';

export const ARCHITECTURAL_CLAUSES = [
  ['+ Shape Cruciform (5–6 ft Gap)', 'Use a + shape cruciform with a 5–6 ft inter-flat OTS gap.'],
  ['Cross-Ventilated Dining & Kitchen', 'Provide exterior or OTS windows to dining and kitchen and plan cross-ventilation.'],
  ['Vastu Compliant', 'Apply Vastu zoning oriented to the selected road frontage.'],
  ['Private Bedroom Balconies', 'Provide a private exterior balcony to each bedroom.'],
  ['High-Density Luxury Furniture', 'Use a complete furniture layout at real scale with clear circulation and door swings.'],
] as const;

export const BUILDING_SHAPE_BRIEF_LINES: Record<BuildingShape, string> = {
  ...INDIAN_FLOOR_PLATES,
  rectangular:
    'Massing & Shape: Compact Block double-loaded rectangular floor plate maximizing net carpet efficiency with clean perimeter circulation.',
  cruciform_plus:
    'Massing & Shape: + Cruciform 4-wing cross floor plate with 5–6 ft inter-flat OTS ventilation gaps and 3-side open daylighting per flat.',
  h_shape:
    'Massing & Shape: H-Shape twin residential wings joined by central bridge core framing opposing front and rear landscaped courtyards for cross-ventilation.',
  t_shape:
    'Massing & Shape: T-Shape frontage bar joined to a central rear stem wing around a shared circulation hub.',
  u_shape:
    'Massing & Shape: U-Shape courtyard perimeter wings framing a central open-to-sky landscaped court with dual-aspect daylighting.',
  l_shape:
    'Massing & Shape: L-Shape corner pavilion wings framing a sunlit private corner garden court.',
  curved_arc:
    'Massing & Shape: Curved / Arc swept crescent floor plate with panoramic glazing along the convex arc and radial unit bays.',
};

const VALID_BUILDING_SHAPES = new Set(Object.keys(BUILDING_SHAPE_BRIEF_LINES));

export function normalizeBuildingShape(shape: unknown): BuildingShape {
  return typeof shape === 'string' && VALID_BUILDING_SHAPES.has(shape as BuildingShape)
    ? (shape as BuildingShape)
    : 'rectangular';
}

export function composeArchitecturalBriefFromWizard(wizard: WizardState): string {
  const mix = wizard.areaMode === 'specified_unit_areas'
    ? apartmentInputs(wizard).map(({ type, input }) => type + ' ' + input.targetCarpetSqFt + ' ft² carpet (' + input.priority + ')').join(', ')
    : wizard.areaMode === 'custom_rera'
      ? Object.entries(wizard.bhkCounts)
        .filter(([, count]) => count > 0)
        .map(([type, count]) => String(count) + ' ' + type + ' at ' + wizard.customAreaConfig?.targetCarpetAreaSqft + ' ft² carpet each')
        .join(', ')
      : Object.entries(wizard.bhkCounts)
        .filter(([, count]) => count > 0)
        .map(([type, count]) => String(count) + ' ' + type + ' (~' + wizard.bhkCarpetAreas[type as keyof typeof wizard.bhkCarpetAreas] + ' ft² optional sizing hint; final area measured)')
        .join(', ');
  const plotWidthFt = Math.round(wizard.plotWidthM * 3.28084);
  const plotDepthFt = Math.round(wizard.plotDepthM * 3.28084);
  const grossAreaM2 = Math.round(wizard.plotWidthM * wizard.plotDepthM * 100) / 100;
  const grossAreaSqFt = Math.round(grossAreaM2 * 10.7639);
  const { envelope, setbacksMm, parcel, grossM2, netM2, buildableM2 } = resolveIntakePlot(wizard);
  const buildableW = envelope.w / 1000;
  const buildableD = envelope.h / 1000;

  const authority = wizard.authorityType === 'MUNICIPAL_CORPORATION' ? 'Municipal Corporation'
    : wizard.authorityType === 'MUNICIPAL_COUNCIL' ? 'Municipal Council' : 'planning authority to be confirmed';
  const areaType = wizard.congestionZone === 'CONGESTED' ? 'congested area'
    : wizard.congestionZone === 'NON_CONGESTED' ? 'non-congested area' : 'congestion zone to be confirmed';

  const typologyLine = Number(wizard.flatsPerFloor) <= 1
    ? `Single-Family House (${mix || '1 unit'})`
    : `${wizard.flatsPerFloor} flats per floor (${mix})`;

  const buildingShape = normalizeBuildingShape(wizard.buildingShape);
  const shapeLine = BUILDING_SHAPE_BRIEF_LINES[buildingShape];
  const cruciformClause = ARCHITECTURAL_CLAUSES[0][1];

  const extraClauses = (wizard.selectedClauses ?? []).filter(
    (clause) => Boolean(clause) && clause !== cruciformClause,
  );

  const coreAndMassingLine = buildingShape === 'cruciform_plus'
    ? cruciformClause + '\nPlace the shared lift and stair lobby at the center.'
    : wizard.flatsPerFloor === 4
      ? 'Place the shared lift and stair lobby at the center with short routes to each flat.'
      : 'Arrange a compact shared lift and stair lobby with short routes to each flat.';

  return [
    parcel ? `Design inside the ${parcel.outerMm.length}-vertex survey. Extents ${wizard.plotWidthM} × ${wizard.plotDepthM} m. Gross ${grossM2} m², net ${netM2} m², buildable inset ${buildableM2.toFixed(3)} m². Use the supplied per-edge setbacks and primary frontage ${parcel.edges.find(e=>e.role==='primaryRoad')?.id ?? 'unconfirmed'}. ${authority}, ${areaType}.` :
    `Design a residential building on a ${wizard.plotWidthM} × ${wizard.plotDepthM} m (${plotWidthFt} × ${plotDepthFt} ft, ${grossAreaM2} m² / ${grossAreaSqFt} ft² gross plot) with a ${wizard.roadWidthM} m ${wizard.roadFacing} facing road. Apply statutory setbacks of ${setbacksMm.front / 1000} m front, ${setbacksMm.rear / 1000} m rear, ${setbacksMm.left / 1000} m left and ${setbacksMm.right / 1000} m right (buildable envelope ${buildableW} × ${buildableD} m; ${authority}, ${areaType}).`,
    `Provide ${wizard.floorsCount} residential floors ${wizard.hasStiltParking ? 'above a ground stilt parking floor' : 'starting at ground residential level'} plus accessible roof terrace, with ${typologyLine}. ${wizard.areaMode === 'custom_rera' ? 'Size the footprint to the custom carpet target.' : wizard.areaMode === 'specified_unit_areas' ? 'Preserve the specified apartment order and exact area requirements.' : 'Size the footprint proportionally to the residential programme and leave surplus land open (achieved unit areas are measured estimates, not exact targets).'}`,
    wizard.includeStudyRoom ? 'Provide a study with independent access.' : 'Allocate spare study area to bedrooms and living.',
    wizard.includeSeparateDining === undefined ? 'Use a combined living and dining hall for 1BHK and 2BHK flats, and dedicated dining for larger units.'
      : wizard.includeSeparateDining ? 'Provide a dedicated dining hall with open portals.' : 'Combine living and dining into one hall beside the open kitchen.',
    shapeLine,
    coreAndMassingLine,
    'Plan natural cross-ventilation for living, dining, kitchen and bedrooms with direct exterior or OTS openings. '
      + 'Separate public and private circulation from the foyer through living and dining to the private bedroom wing.',
    `Orient Vastu zoning to the ${wizard.roadFacing} frontage. Group wet walls and plumbing shafts vertically, provide private bedroom balconies, and furnish each room at real scale.`,
    ...extraClauses,
  ].join('\n\n');
}

export const composeArchitecturalBrief = composeArchitecturalBriefFromWizard;
