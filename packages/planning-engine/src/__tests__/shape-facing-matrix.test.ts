import { hardeningOverlapArea } from '@ai-floor-planner/geometry-engine';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  mapBuildingShapeToMassingShape,
  type BuildingShape,
} from '@ai-floor-planner/core';
import { scoreArchitecturalPlan } from '@ai-floor-planner/constraint-engine';
import {
  IntentConflictError,
  interpretArchitecturalIntent,
} from '../topology/architectural-intent';
import { interpretArchitecturalPlacement } from '../interpretation/architectural-placement';
import { executeAuditedPlanningPipeline } from '../pipeline/stage-progress-emitter';

const SHAPES = [
  'rectangular',
  'cruciform_plus',
  'h_shape',
  't_shape',
  'u_shape',
  'l_shape',
  'curved_arc',
] as const satisfies readonly BuildingShape[];

const FACINGS: readonly { key: 'N' | 'E' | 'S' | 'W'; label: string; dir: Direction }[] = [
  { key: 'N', label: 'North', dir: Direction.North },
  { key: 'E', label: 'East', dir: Direction.East },
  { key: 'S', label: 'South', dir: Direction.South },
  { key: 'W', label: 'West', dir: Direction.West },
];

const SHAPE_DESCRIPTIONS: Record<typeof SHAPES[number], string> = {
  rectangular:
    'Massing & Shape: Compact Block double-loaded rectangular floor plate maximizing net carpet efficiency with clean perimeter circulation.',
  cruciform_plus:
    'Massing & Shape: + Cruciform 4-wing cross floor plate with 5–6 ft inter-flat OTS ventilation gaps and 3-side open daylighting per flat.',
  h_shape:
    'Massing & Shape: H-Shape twin residential wings joined by central bridge core with North & South landscaped courtyards for cross-ventilation.',
  t_shape:
    'Massing & Shape: T-Shape frontage bar joined to a central rear stem wing around a shared circulation hub.',
  u_shape:
    'Massing & Shape: U-Shape courtyard perimeter wings framing a central open-to-sky landscaped court with dual-aspect daylighting.',
  l_shape:
    'Massing & Shape: L-Shape corner pavilion wings framing a sunlit private corner garden court.',
  curved_arc:
    'Massing & Shape: Curved / Arc swept crescent floor plate with panoramic glazing along the convex arc and radial unit bays.',
};

function composeStep4WizardBrief(shape: typeof SHAPES[number], facingLabel: string): string {
  const coreAndMassingLine =
    shape === 'cruciform_plus'
      ? 'Use a + shape cruciform with a 5–6 ft inter-flat OTS gap.\nPlace the shared lift and stair lobby at the center.'
      : 'Place the shared lift and stair lobby at the center with short routes to each flat.';

  return [
    `Design a residential building on a 45 × 40 m (148 × 131 ft, 1800 m² / 19375 ft² gross plot) with a 12 m ${facingLabel} facing road. Apply statutory setbacks of 3 m front, 2 m rear and 2 m each side.`,
    'Provide 3 residential floors above a ground stilt parking floor plus accessible roof terrace, with 4 flats per floor (4 2BHK at 850 ft² carpet each).',
    SHAPE_DESCRIPTIONS[shape],
    coreAndMassingLine,
    'Plan natural cross-ventilation for living, dining, kitchen and bedrooms with direct exterior or OTS openings. Provide exterior or OTS windows to dining and kitchen and plan cross-ventilation.',
    `Orient Vastu zoning to the ${facingLabel} frontage. Group wet walls and plumbing shafts vertically, provide a private exterior balcony to each bedroom, Southeast kitchen and Southwest master bedroom, North-South OTS wind corridor, East/North living balconies, and furnish each room at real scale.`,
  ].join('\n\n');
}

describe('Stage Q: Core-Placement Prompt Scoping, Shape-First Precedence & 28 Shape × Facing Matrix', () => {
  it('ignores non-core directional phrases (frontage, courtyards, OTS, balconies, Vastu kitchens) without throwing CONFLICTING_CORE_PLACEMENT', () => {
    const trickyPrompts = [
      'H-Shape twin residential wings joined by central bridge core with North & South landscaped courtyards and East road frontage.',
      'Provide a shared lift/stair lobby with North-South OTS wind corridor, East/North living balconies, and Southeast kitchen.',
      'Cruciform + shape with West road facing, North & South courtyards, and central elevator hub.',
      'Staircase and lifts serving South bedroom balconies and West kitchen courtyard while facing North avenue.',
    ];
    for (const prompt of trickyPrompts) {
      const intent = interpretArchitecturalIntent({
        prompt,
        flatsPerFloor: 4,
        unitTypes: ['2BHK', '2BHK', '2BHK', '2BHK'],
      });
      expect(intent.mandatory.corePlacement).not.toBe('SOUTH');
      expect(() => interpretArchitecturalPlacement(prompt)).not.toThrow();
    }
  });

  it('still catches genuinely contradictory core-bound directions when no explicit buildingShape is set, and resolves non-destructively when buildingShape is specified', () => {
    const conflictingCorePrompt = 'Put the elevator core on the north edge and place the staircase core on the south edge.';
    expect(() =>
      interpretArchitecturalIntent({
        prompt: conflictingCorePrompt,
        flatsPerFloor: 4,
        unitTypes: ['2BHK', '2BHK', '2BHK', '2BHK'],
      }),
    ).toThrow(IntentConflictError);

    const shapeResolved = interpretArchitecturalIntent({
      prompt: conflictingCorePrompt,
      flatsPerFloor: 4,
      unitTypes: ['2BHK', '2BHK', '2BHK', '2BHK'],
      buildingShape: 'h_shape',
    });
    expect(shapeResolved.preferences.corePreference).toBe('CENTRAL');
    expect(shapeResolved.advisoryNotices?.length).toBeGreaterThan(0);
  });

  it('matches genuine single core-bound placement clauses like "east-side stair core" or "lift core on the north side"', () => {
    const north = interpretArchitecturalIntent({
      prompt: 'Place the lift core on the north side for easy entry.',
      flatsPerFloor: 4,
      unitTypes: ['2BHK', '2BHK', '2BHK', '2BHK'],
    });
    expect(north.mandatory.corePlacement).toBe('NORTH');

    const east = interpretArchitecturalIntent({
      prompt: 'Use an east-side stair core beside the east lift bank.',
      flatsPerFloor: 4,
      unitTypes: ['2BHK', '2BHK', '2BHK', '2BHK'],
    });
    expect(east.mandatory.corePlacement).toBe('EAST');
  });

  it.each(
    SHAPES.flatMap(shape => FACINGS.map(facing => ({ shape, facing }))),
  )(
    'generates clean >= 85/100 plan for $shape × $facing.label with 0 conflicts, 0 overlaps, 0 doorless rooms',
    async ({ shape, facing }) => {
      const aiPrompt = composeStep4WizardBrief(shape, facing.label);
      const plotW = shape === 'curved_arc' || shape === 't_shape' || shape === 'l_shape' ? 50_000 : 45_000;
      const plotD = shape === 'curved_arc' || shape === 't_shape' || shape === 'l_shape' ? 52_000 : 40_000;

      const result = await executeAuditedPlanningPipeline({
        projectId: `q-${shape}-${facing.key}`,
        projectName: `Matrix ${shape} ${facing.label}`,
        plotWidthMm: plotW,
        plotDepthMm: plotD,
        roadWidthMm: 12_000,
        roadAccessSides: [facing.dir],
        setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
        verticalStackType: 'STILT_PLUS_N',
        numTypicalFloors: 3,
        flatsPerFloor: 4,
        units: [1, 2, 3, 4].map(unitIndex => ({
          unitIndex,
          bhkType: '2BHK' as const,
          hasUtilityBalcony: true,
        })),
        buildingShape: shape,
        buildingMassingShape: mapBuildingShapeToMassingShape(shape),
        aiPrompt,
        jurisdiction: 'pune_pmc',
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        siteAmenities: DEFAULT_SITE_AMENITIES,
        stiltAmenities: DEFAULT_STILT_AMENITIES,
        terraceAmenities: DEFAULT_TERRACE_AMENITIES,
        parkingMode: 'STILT_AND_SURFACE',
      });

      const { building } = result;
      expect(building.site.roadFacing).toBe(facing.dir);
      expect(building.metadata.generationBrief?.buildingShape).toBe(shape);
      expect(building.metadata.generationBrief?.buildingMassingShape).toBe(
        mapBuildingShapeToMassingShape(shape),
      );

      const residentialFloors = building.floors.filter(f => (f.apartmentUnits?.length ?? 0) > 0);
      expect(residentialFloors.length).toBe(3);

      for (const floor of residentialFloors) {
        expect(floor.buildingShape).toBe(shape);
        const rooms = floor.rooms;
        const habitable = rooms.filter(r =>
          ['living', 'dining', 'bedroom', 'study', 'kitchen', 'family_living', 'drawing'].includes(r.type),
        );
        const bathrooms = rooms.filter(r => r.type === 'bathroom');
        const ducts = rooms.filter(r => !r.openToSky && (r.type === 'service_shaft' || /\bduct\b/i.test(r.name)));
        const doorless = rooms.filter(
          r =>
            r.unitId &&
            !r.openToSky &&
            !['service_shaft', 'lift', 'ots'].includes(r.type) &&
            !floor.doors.some(d => d.connectsRooms.includes(r.id)),
        );
        let overlaps = 0;
        for (let i = 0; i < rooms.length; i++) {
          const a = rooms[i]!;
          for (let j = i + 1; j < rooms.length; j++) {
            const b = rooms[j]!;
            if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
              // The bathroom bounds include a rectangular service-duct notch.
              // AABB overlap is a broad-phase check. Count actual occupied cells.
              if (hardeningOverlapArea(a.boundary, b.boundary) > 0) overlaps++;
            }
          }
        }
        const ratio = (r: { width: number; height: number }) =>
          Math.max(r.width, r.height) / Math.max(1, Math.min(r.width, r.height));
        const maxHabRatio = Math.max(...habitable.map(ratio));
        const maxBathRatio = Math.max(...bathrooms.map(ratio));
        const maxDuctM2 = Math.max(0, ...ducts.map(d => (d.width * d.height) / 1e6));

        expect(overlaps, `${shape}/${facing.key} overlaps`).toBe(0);
        expect(doorless.length, `${shape}/${facing.key} doorless`).toBe(0);
        expect(maxHabRatio, `${shape}/${facing.key} maxHabRatio`).toBeLessThanOrEqual(1.85);
        expect(maxBathRatio, `${shape}/${facing.key} maxBathRatio`).toBeLessThanOrEqual(1.85);
        expect(maxDuctM2, `${shape}/${facing.key} maxDuctM2`).toBeLessThanOrEqual(8.0);
      }

      const scorecard = scoreArchitecturalPlan(building);
      expect(scorecard.totalScore, `${shape}/${facing.key} score`).toBeGreaterThanOrEqual(85);
    },
    30_000,
  );
});

it('distinguishes a recessed duct from an intrusion into occupied space', () => {
  const polygon = (...points: number[][]) => ({ points: points.map(([x,y]) => ({ x: x!, y: y! })) });
  const room = polygon([0,0],[3000,0],[3000,2000],[600,2000],[600,1550],[0,1550]);
  expect(hardeningOverlapArea(room, polygon([0,1550],[600,1550],[600,2000],[0,2000]))).toBe(0);
  expect(hardeningOverlapArea(room, polygon([1,1550],[601,1550],[601,2000],[1,2000]))).toBe(450);
});
