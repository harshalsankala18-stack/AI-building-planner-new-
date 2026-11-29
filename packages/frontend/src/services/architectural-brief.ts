import type { WizardState } from '../stores/useStudioStore';

export const ARCHITECTURAL_CLAUSES = [
  ['+ Shape Cruciform (5–6 ft Gap)', 'Use a + shape cruciform with a 5–6 ft inter-flat OTS gap.'],
  ['Cross-Ventilated Dining & Kitchen', 'Provide exterior or OTS windows to dining and kitchen and plan cross-ventilation.'],
  ['Vastu Compliant', 'Apply Vastu zoning oriented to the selected road frontage.'],
  ['Private Bedroom Balconies', 'Provide a private exterior balcony to each bedroom.'],
  ['High-Density Luxury Furniture', 'Use a complete furniture layout at real scale with clear circulation and door swings.'],
] as const;

export function composeArchitecturalBrief(wizard: WizardState): string {
  const mix = Object.entries(wizard.bhkCounts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => String(count) + ' ' + type + ' at ' + wizard.bhkCarpetAreas[type as keyof typeof wizard.bhkCarpetAreas] + ' ft² carpet each')
    .join(', ');
  const authority = wizard.authorityType === 'MUNICIPAL_CORPORATION' ? 'Municipal Corporation'
    : wizard.authorityType === 'MUNICIPAL_COUNCIL' ? 'Municipal Council' : 'planning authority to be confirmed';
  const areaType = wizard.congestionZone === 'CONGESTED' ? 'congested area'
    : wizard.congestionZone === 'NON_CONGESTED' ? 'non-congested area' : 'congestion zone to be confirmed';

  return [
    'Design a residential building on a ' + wizard.plotWidthM + ' × ' + wizard.plotDepthM + ' m plot with a '
      + wizard.roadWidthM + ' m road on the ' + wizard.roadFacing.toLowerCase() + ' side. Apply the intake setbacks of '
      + wizard.frontSetbackM + ' m front, ' + wizard.rearSetbackM + ' m rear and ' + wizard.sideSetbackM
      + ' m on each side (' + authority + ', ' + areaType + ').',
    'Provide ' + wizard.floorsCount + ' residential floors '
      + (wizard.hasStiltParking ? 'above a parking stilt' : 'without stilt parking')
      + ', with ' + wizard.flatsPerFloor + ' flats per floor (' + mix + '). Size the footprint to the flat mix and retain usable landscaped open space.',
    wizard.flatsPerFloor === 4
      ? ARCHITECTURAL_CLAUSES[0][1] + '\nPlace the shared lift and stair lobby at the center.'
      : 'Arrange a compact shared lift and stair lobby with short routes to each flat.',
    'Plan natural cross-ventilation for living, dining, kitchen and bedrooms with direct exterior or OTS openings. '
      + 'Separate public and private circulation from the foyer through living and dining to the private bedroom wing.',
    'Orient Vastu zoning to the ' + wizard.roadFacing.toLowerCase()
      + ' frontage. Group wet walls and plumbing shafts vertically, provide private bedroom balconies, and furnish each room at real scale.',
  ].join('\n\n');
}
