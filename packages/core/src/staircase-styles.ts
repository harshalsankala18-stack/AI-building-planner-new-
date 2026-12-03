import type { StairType } from './types/enums';
import type { StaircaseStyleId } from './types/stage-z3';

export interface StaircaseStyleSpec {
  readonly id: StaircaseStyleId;
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly recommendedUse: string;
  readonly coreStairType: StairType;
  readonly ifcStairType:
    | 'TWO_RUN_HALF_TURN_STAIR'
    | 'THREE_RUN_OPEN_WELL_STAIR'
    | 'QUARTER_TURN_STAIR'
    | 'STRAIGHT_RUN_STAIR'
    | 'CURVED_RUN_STAIR'
    | 'SPIRAL_STAIR'
    | 'DOUBLE_RETURN_STAIR';
  readonly waistSlabFactor: number;
  readonly defaultWidthMm: number;
  readonly defaultTreadMm: number;
  readonly defaultRiserMm: number;
  readonly hasCentralWell: boolean;
  readonly isSteelStringer: boolean;
  readonly isScissor: boolean;
}

export const STAIRCASE_STYLES: readonly StaircaseStyleSpec[] = [
  {
    id: 'dog_legged_rcc',
    name: 'Dog-Legged RCC Staircase',
    shortName: 'Dog-Legged',
    tagline: 'Two parallel flights + half landing (NBC fire standard)',
    recommendedUse: 'Apartments, hospitals & fire cores',
    coreStairType: 'U_shaped' as StairType,
    ifcStairType: 'TWO_RUN_HALF_TURN_STAIR',
    waistSlabFactor: 20,
    defaultWidthMm: 1500,
    defaultTreadMm: 300,
    defaultRiserMm: 150,
    hasCentralWell: false,
    isSteelStringer: false,
    isScissor: false,
  },
  {
    id: 'open_well_u',
    name: 'Open-Well (U-Shaped) Staircase',
    shortName: 'Open-Well U',
    tagline: 'Three flights around a skylit central architectural well',
    recommendedUse: 'Mixed-use podiums, campuses & clubs',
    coreStairType: 'U_shaped' as StairType,
    ifcStairType: 'THREE_RUN_OPEN_WELL_STAIR',
    waistSlabFactor: 19,
    defaultWidthMm: 1500,
    defaultTreadMm: 300,
    defaultRiserMm: 150,
    hasCentralWell: true,
    isSteelStringer: false,
    isScissor: false,
  },
  {
    id: 'l_quarter_turn',
    name: 'L-Shaped Quarter-Turn Staircase',
    shortName: 'L-Quarter Turn',
    tagline: '90° intermediate corner landing with open sightline',
    recommendedUse: 'Duplexes, villas & boutique lobbies',
    coreStairType: 'L_shaped' as StairType,
    ifcStairType: 'QUARTER_TURN_STAIR',
    waistSlabFactor: 20,
    defaultWidthMm: 1350,
    defaultTreadMm: 290,
    defaultRiserMm: 155,
    hasCentralWell: false,
    isSteelStringer: false,
    isScissor: false,
  },
  {
    id: 'straight_floating',
    name: 'Modern Straight Floating / Cantilever',
    shortName: 'Floating Straight',
    tagline: 'Recessed steel wall stringer + cantilevered oak/RCC treads',
    recommendedUse: 'IT offices, lofts & PEB mezzanines',
    coreStairType: 'straight' as StairType,
    ifcStairType: 'STRAIGHT_RUN_STAIR',
    waistSlabFactor: 18,
    defaultWidthMm: 1400,
    defaultTreadMm: 300,
    defaultRiserMm: 155,
    hasCentralWell: false,
    isSteelStringer: true,
    isScissor: false,
  },
  {
    id: 'curved_helical',
    name: 'Curved / Helical Grand Atrium Stair',
    shortName: 'Curved Helical',
    tagline: 'Sweeping sculptural ribbon stair + curved glass balustrade',
    recommendedUse: '5-star hotels, malls & feature atriums',
    coreStairType: 'spiral' as StairType,
    ifcStairType: 'CURVED_RUN_STAIR',
    waistSlabFactor: 16,
    defaultWidthMm: 1800,
    defaultTreadMm: 310,
    defaultRiserMm: 150,
    hasCentralWell: true,
    isSteelStringer: true,
    isScissor: false,
  },
  {
    id: 'spiral_steel',
    name: 'Compact Spiral Steel Feature Stair',
    shortName: 'Spiral Steel',
    tagline: 'Central steel pipe mast + radiating steel/oak treads',
    recommendedUse: 'Terrace sky-decks & compact mezzanines',
    coreStairType: 'spiral' as StairType,
    ifcStairType: 'SPIRAL_STAIR',
    waistSlabFactor: 22,
    defaultWidthMm: 1100,
    defaultTreadMm: 275,
    defaultRiserMm: 165,
    hasCentralWell: false,
    isSteelStringer: true,
    isScissor: false,
  },
  {
    id: 'scissor_fire_highrise',
    name: 'Interlocking Scissor Fire Staircase',
    shortName: 'Scissor Fire',
    tagline: 'Dual fire-rated interlocking egress flights in one shaft',
    recommendedUse: '15–40 story commercial & sky towers',
    coreStairType: 'U_shaped' as StairType,
    ifcStairType: 'DOUBLE_RETURN_STAIR',
    waistSlabFactor: 20,
    defaultWidthMm: 1500,
    defaultTreadMm: 300,
    defaultRiserMm: 150,
    hasCentralWell: false,
    isSteelStringer: false,
    isScissor: true,
  },
];

export function getStaircaseStyle(id?: string | null): StaircaseStyleSpec {
  return STAIRCASE_STYLES.find((s) => s.id === id) ?? STAIRCASE_STYLES[0]!;
}
