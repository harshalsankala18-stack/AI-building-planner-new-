/**
 * Stage Z3 Shared Structural, Architectural Archetype, Staircase & Exterior Edit Contracts.
 */

export type ColumnSectionType =
  | 'rectangular_rcc'
  | 'square_rcc'
  | 'circular_spiral_rcc'
  | 'l_t_flush_rcc'
  | 'composite_src'
  | 'composite_cfst';

export type FramingSystemId =
  | 'smrf'
  | 'dual_shear_core'
  | 'flat_slab_drop'
  | 'pt_long_span'
  | 'peb_portal_frame';

export type FoundationSystemType =
  | 'isolated_pad'
  | 'combined_strap'
  | 'mat_raft'
  | 'bored_pile_cap'
  | 'piled_raft_cprf';

export type FootingProfilePreference = 'stepped' | 'uniform' | 'sloped';

export type BuildingArchetypeId =
  | 'residential_apartment'
  | 'commercial_it_park'
  | 'mixed_use_podium_tower'
  | 'shopping_mall_atrium'
  | 'hospital_healthcare'
  | 'luxury_hotel'
  | 'institutional_campus'
  | 'industrial_peb_warehouse';

export type StaircaseStyleId =
  | 'dog_legged_rcc'
  | 'open_well_u'
  | 'l_quarter_turn'
  | 'straight_floating'
  | 'curved_helical'
  | 'spiral_steel'
  | 'scissor_fire_highrise';

export type ExteriorFacadeMaterialId =
  | 'limestone_ashlar'
  | 'travertine'
  | 'exposed_brick'
  | 'board_concrete'
  | 'smooth_plaster'
  | 'unitized_glass_curtain'
  | 'terracotta_cladding';

export type ExteriorFinStyle =
  | 'none'
  | 'vertical_bronze_fins'
  | 'vertical_teak_louvers'
  | 'horizontal_eyebrows'
  | 'parametric_wave_fins'
  | 'jaali_screens';

export type ExteriorBalconyStyle =
  | 'recessed_glass'
  | 'staggered_trays'
  | 'planted_terraces'
  | 'juliet'
  | 'cantilevered_deck';

export type ExteriorPodiumColumnShape =
  | 'rectangular'
  | 'circular_colonnade'
  | 'fluted_classical'
  | 'steel_v_struts';

export type ExteriorRoofCrownStyle =
  | 'flat_parapet'
  | 'slatted_pergola'
  | 'infinity_pool_deck'
  | 'curved_canopy'
  | 'helipad_crown'
  | 'pitched_peb';

export type ExteriorLightingPreset = 'morning' | 'midday' | 'golden' | 'dusk';

export interface ExteriorInstructionSpec {
  readonly facadeMaterial: ExteriorFacadeMaterialId;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly frameColor: string;
  readonly glassTint: string;
  readonly windowToWallRatio: number;
  readonly finStyle: ExteriorFinStyle;
  readonly balconyDepthM: number;
  readonly balconyStyle: ExteriorBalconyStyle;
  readonly podiumColumnShape: ExteriorPodiumColumnShape;
  readonly skyGardenEveryNFloors: 0 | 3 | 4 | 5 | 7;
  readonly roofCrownStyle: ExteriorRoofCrownStyle;
  readonly lightingPreset: ExteriorLightingPreset;
}

export interface ExteriorEditPatch extends Partial<ExteriorInstructionSpec> {
  readonly appliedSummary: string;
  readonly changeList: readonly string[];
  readonly modelUsed?: string;
}

export interface BuildingStructuralPreferences {
  readonly columnType?: ColumnSectionType;
  readonly framingSystem?: FramingSystemId;
  readonly foundationPreference?: 'auto' | FoundationSystemType;
  readonly footingProfile?: FootingProfilePreference;
  readonly seismicZone?: 'II' | 'III' | 'IV' | 'V';
  readonly soilType?: 'I' | 'II' | 'III';
  readonly importanceFactor?: number;
  readonly responseReductionFactor?: number;
  readonly basicWindSpeedMs?: number;
  readonly sbcKnM2?: number;
  readonly waterTableDepthM?: number;
  readonly concreteGrade?: string;
  readonly steelGrade?: string;
}
