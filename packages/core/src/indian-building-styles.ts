import type {
  CornerWindowStyle,
  ExteriorFacadeConfig,
  ExteriorPaletteId,
  ExteriorWallTextureStyle,
  InteriorThemeId,
} from './types/building';
import type { BuildingShape } from './types/multi-sheet-apartment';

export type IndianMetroCity = 'mumbai' | 'pune' | 'delhi' | 'bengaluru';

export type IndianBuildingStyleId =
  // Mumbai (DCPR 2034)
  | 'mumbai_worli_sky_tower'
  | 'mumbai_marine_art_deco'
  | 'mumbai_bandra_terraced'
  | 'mumbai_powai_neoclassical'
  | 'mumbai_sobo_monolith'
  | 'mumbai_suburban_redev'
  // Pune (UDCPR Maharashtra)
  | 'pune_koregaon_biophilic'
  | 'pune_baner_rotated_trays'
  | 'pune_kalyani_contemporary'
  | 'pune_modern_wada_courtyard'
  | 'pune_wakad_smart_township'
  | 'pune_prabhat_stone_villa'
  // Delhi NCR (UBBL 2016)
  | 'delhi_south_builder_floor'
  | 'delhi_lutyens_classical'
  | 'delhi_gurgaon_sky_luxury'
  | 'delhi_modern_jaali'
  | 'delhi_noida_contemporary'
  | 'delhi_vasant_minimalist'
  // Bengaluru (BBMP / RMP)
  | 'blr_indiranagar_tropical'
  | 'blr_whitefield_sky_garden'
  | 'blr_koramangala_cantilever'
  | 'blr_jayanagar_terracotta'
  | 'blr_sadashivanagar_concrete'
  | 'blr_sarjapur_modern_community';

export type BuildingBalconyStyle =
  | 'cantilevered'
  | 'rotated_trays'
  | 'recessed_sitout'
  | 'staggered_planted'
  | 'jaali_screened'
  | 'sky_deck';

export type BuildingRoofStyle =
  | 'flat_parapet'
  | 'art_deco_crown'
  | 'classical_cornice'
  | 'pergola_garden'
  | 'pitched_eave'
  | 'club_deck';

export type BuildingLouverStyle =
  | 'none'
  | 'vertical_teak'
  | 'aluminium_fins'
  | 'cnc_jaali'
  | 'stone_pilasters'
  | 'terracotta_screen';

export interface IndianBuildingPlanningBiases {
  readonly deepSitoutBalcony?: boolean;
  readonly singleUnitBuilderFloor?: boolean;
  readonly doubleHeightSkyDeck?: boolean;
  readonly courtyardEmphasis?: boolean;
  readonly cornerWrapGlazing?: boolean;
  readonly staggeredBalconies?: boolean;
}

export interface IndianBuildingStyleSpec {
  readonly id: IndianBuildingStyleId;
  readonly city: IndianMetroCity;
  readonly cityLabel: string;
  readonly name: string;
  readonly tagline: string;
  readonly regulatoryCode: string;
  readonly recommendedMassingShape: BuildingShape;
  readonly cornerWindowDefault: CornerWindowStyle;
  readonly balconyStyle: BuildingBalconyStyle;
  readonly roofStyle: BuildingRoofStyle;
  readonly facadeMaterial: ExteriorWallTextureStyle;
  readonly paletteFallback: ExteriorPaletteId;
  readonly primaryColor: string;
  readonly accentColor: string;
  readonly slabTrimColor: string;
  readonly frameColor: string;
  readonly glassTint: string;
  readonly louverStyle: BuildingLouverStyle;
  readonly floorToFloorMm: number;
  readonly podiumLevels: number;
  readonly interiorThemeDefault: InteriorThemeId;
  readonly planningBiases: IndianBuildingPlanningBiases;
}

export const INDIAN_BUILDING_STYLES: readonly IndianBuildingStyleSpec[] = [
  // ─── MUMBAI (DCPR 2034 — 6 Styles) ────────────────────────────────────────
  {
    id: 'mumbai_worli_sky_tower',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'Worli Sea-Facing Glass Tower',
    tagline: 'Curved full-height glazing, sleek fins & sky-decks',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'curved_arc',
    cornerWindowDefault: 'curved_corner',
    balconyStyle: 'sky_deck',
    roofStyle: 'club_deck',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'ivory_charcoal',
    primaryColor: '#E8EDF2',
    accentColor: '#3B5168',
    slabTrimColor: '#CBD5E1',
    frameColor: '#1E293B',
    glassTint: '#59A6D4',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3350,
    podiumLevels: 2,
    interiorThemeDefault: 'italian_marble_luxury',
    planningBiases: {
      doubleHeightSkyDeck: true,
      cornerWrapGlazing: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'mumbai_marine_art_deco',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'Marine Drive Modern Art Deco',
    tagline: 'Streamlined eyebrows, mint ivory plaster & vertical fin crown',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'curved_arc',
    cornerWindowDefault: 'curved_corner',
    balconyStyle: 'cantilevered',
    roofStyle: 'art_deco_crown',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'travertine_bronze',
    primaryColor: '#EFECE1',
    accentColor: '#6D9886',
    slabTrimColor: '#DFD9C7',
    frameColor: '#2B3A35',
    glassTint: '#7AB3CC',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3250,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'mumbai_bandra_terraced',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'Bandra Boutique Terraced Residences',
    tagline: 'Staggered planted decks, warm sandstone & bronze trim',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'h_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'staggered_planted',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'warm_sandstone',
    paletteFallback: 'mediterranean_limestone',
    primaryColor: '#E5CFAF',
    accentColor: '#7A5438',
    slabTrimColor: '#EFE1CB',
    frameColor: '#36271C',
    glassTint: '#78A8BF',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3250,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      staggeredBalconies: true,
      cornerWrapGlazing: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'mumbai_powai_neoclassical',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'Powai Neoclassical Grandeur',
    tagline: 'Symmetrical travertine pilasters, colonnade & ornate cornice',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'u_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'classical_cornice',
    facadeMaterial: 'limestone_ashlar',
    paletteFallback: 'travertine_bronze',
    primaryColor: '#EFE5D1',
    accentColor: '#9D8362',
    slabTrimColor: '#E2D4BA',
    frameColor: '#2D241C',
    glassTint: '#76A5BE',
    louverStyle: 'stone_pilasters',
    floorToFloorMm: 3300,
    podiumLevels: 2,
    interiorThemeDefault: 'italian_marble_luxury',
    planningBiases: {
      courtyardEmphasis: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'mumbai_sobo_monolith',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'South Mumbai Stone Monolith',
    tagline: 'Charcoal basalt stone, deep punched reveals & teak soffits',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'rectangular',
    cornerWindowDefault: 'projecting_bay',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'flat_parapet',
    facadeMaterial: 'arch_concrete',
    paletteFallback: 'ivory_charcoal',
    primaryColor: '#454C56',
    accentColor: '#8B5A36',
    slabTrimColor: '#2B313A',
    frameColor: '#111827',
    glassTint: '#5B7C92',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3400,
    podiumLevels: 1,
    interiorThemeDefault: 'modern_dark_accent',
    planningBiases: {
      deepSitoutBalcony: true,
      doubleHeightSkyDeck: true,
    },
  },
  {
    id: 'mumbai_suburban_redev',
    city: 'mumbai',
    cityLabel: 'Mumbai',
    name: 'Mumbai Smart Redevelopment Tower',
    tagline: 'Compact efficiency plate, crisp white & slate stack bands',
    regulatoryCode: 'DCPR 2034',
    recommendedMassingShape: 'rectangular',
    cornerWindowDefault: 'none',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'flat_parapet',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'nordic_white',
    primaryColor: '#F3F5F8',
    accentColor: '#475569',
    slabTrimColor: '#E2E8F0',
    frameColor: '#1E293B',
    glassTint: '#7CB1D1',
    louverStyle: 'none',
    floorToFloorMm: 3050,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {},
  },

  // ─── PUNE (UDCPR Maharashtra — 6 Styles) ──────────────────────────────────
  {
    id: 'pune_koregaon_biophilic',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Koregaon Park Biophilic Louvers',
    tagline: 'Vertical teak louvers, planted balconies & cream limestone',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 'h_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'staggered_planted',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'limestone_ashlar',
    paletteFallback: 'travertine_bronze',
    primaryColor: '#F0E9DC',
    accentColor: '#965A33',
    slabTrimColor: '#DDD2BE',
    frameColor: '#29221C',
    glassTint: '#7AB0C7',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3200,
    podiumLevels: 1,
    interiorThemeDefault: 'japandi_oak',
    planningBiases: {
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
      staggeredBalconies: true,
    },
  },
  {
    id: 'pune_baner_rotated_trays',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Baner / Balewadi Rotated Balcony Trays',
    tagline: 'Alternating cantilevered trays, champagne trim & wrap glazing',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 'rectangular',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'rotated_trays',
    roofStyle: 'club_deck',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'concrete_teak',
    primaryColor: '#EAE6DF',
    accentColor: '#B5844E',
    slabTrimColor: '#C8A575',
    frameColor: '#1F242B',
    glassTint: '#6AA7C8',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      staggeredBalconies: true,
      cornerWrapGlazing: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'pune_kalyani_contemporary',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Kalyani Nagar Neo-Contemporary',
    tagline: 'Horizontal limestone bands, deep sit-outs & charcoal mullions',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 'l_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'flat_parapet',
    facadeMaterial: 'limestone_ashlar',
    paletteFallback: 'ivory_charcoal',
    primaryColor: '#EDEAE2',
    accentColor: '#374151',
    slabTrimColor: '#D5D8DC',
    frameColor: '#111827',
    glassTint: '#79ACC9',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'pune_modern_wada_courtyard',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Modern Pune Wada Courtyard',
    tagline: 'Central open courtyard, warm terracotta accents & pitched pergola',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 'u_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'pitched_eave',
    facadeMaterial: 'exposed_brick',
    paletteFallback: 'terracotta_slate',
    primaryColor: '#CC7856',
    accentColor: '#6E4735',
    slabTrimColor: '#EDE2D3',
    frameColor: '#2B211B',
    glassTint: '#7FA9BD',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      courtyardEmphasis: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'pune_wakad_smart_township',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Wakad / Hinjawadi Smart Township',
    tagline: 'Twin-wing high-rise, ochre & white architectural fins',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 't_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'cantilevered',
    roofStyle: 'club_deck',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'nordic_white',
    primaryColor: '#F4F5F7',
    accentColor: '#D48A3B',
    slabTrimColor: '#D8DEE6',
    frameColor: '#1E293B',
    glassTint: '#76ACC9',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3050,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {},
  },
  {
    id: 'pune_prabhat_stone_villa',
    city: 'pune',
    cityLabel: 'Pune',
    name: 'Prabhat Road Boutique Limestone',
    tagline: 'Ashlar stone cladding, warm bronze bays & lush stilt entry',
    regulatoryCode: 'UDCPR Maharashtra',
    recommendedMassingShape: 'cruciform_plus',
    cornerWindowDefault: 'projecting_bay',
    balconyStyle: 'staggered_planted',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'warm_sandstone',
    paletteFallback: 'mediterranean_limestone',
    primaryColor: '#DEC9A6',
    accentColor: '#5B4635',
    slabTrimColor: '#EFE4D0',
    frameColor: '#261E18',
    glassTint: '#7EA5B8',
    louverStyle: 'stone_pilasters',
    floorToFloorMm: 3200,
    podiumLevels: 1,
    interiorThemeDefault: 'japandi_oak',
    planningBiases: {
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
    },
  },

  // ─── DELHI NCR (UBBL 2016 — 6 Styles) ────────────────────────────────────
  {
    id: 'delhi_south_builder_floor',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'South Delhi Luxury Builder Floor',
    tagline: 'Travertine stone facade, fluted screens & grand front balconies',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 'rectangular',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'cantilevered',
    roofStyle: 'classical_cornice',
    facadeMaterial: 'limestone_ashlar',
    paletteFallback: 'travertine_bronze',
    primaryColor: '#ECE1CC',
    accentColor: '#7A5B3E',
    slabTrimColor: '#D8CBB2',
    frameColor: '#231D18',
    glassTint: '#78A7BF',
    louverStyle: 'stone_pilasters',
    floorToFloorMm: 3350,
    podiumLevels: 1,
    interiorThemeDefault: 'italian_marble_luxury',
    planningBiases: {
      singleUnitBuilderFloor: true,
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'delhi_lutyens_classical',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'Lutyens Classical Sandstone Estate',
    tagline: 'Dholpur sandstone, stately colonnade & monumental cornice',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 'u_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'classical_cornice',
    facadeMaterial: 'warm_sandstone',
    paletteFallback: 'mediterranean_limestone',
    primaryColor: '#DFC096',
    accentColor: '#9E5438',
    slabTrimColor: '#F3E8D6',
    frameColor: '#2D241E',
    glassTint: '#7B9EB0',
    louverStyle: 'stone_pilasters',
    floorToFloorMm: 3450,
    podiumLevels: 1,
    interiorThemeDefault: 'italian_marble_luxury',
    planningBiases: {
      courtyardEmphasis: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'delhi_gurgaon_sky_luxury',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'Gurugram Golf-Course Glass Luxury',
    tagline: 'Sweeping champagne metal & curved curtain-wall sky balconies',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 'curved_arc',
    cornerWindowDefault: 'curved_corner',
    balconyStyle: 'sky_deck',
    roofStyle: 'club_deck',
    facadeMaterial: 'arch_concrete',
    paletteFallback: 'ivory_charcoal',
    primaryColor: '#D9DFE6',
    accentColor: '#9B7C4F',
    slabTrimColor: '#374151',
    frameColor: '#1E242D',
    glassTint: '#599EC4',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3400,
    podiumLevels: 2,
    interiorThemeDefault: 'modern_dark_accent',
    planningBiases: {
      doubleHeightSkyDeck: true,
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'delhi_modern_jaali',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'NCR Climatic Sandstone & Jaali',
    tagline: 'Perforated CNC stone sun-shading jaali screens & sandstone mass',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 'h_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'jaali_screened',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'warm_sandstone',
    paletteFallback: 'terracotta_slate',
    primaryColor: '#DEC49F',
    accentColor: '#A65B3F',
    slabTrimColor: '#EFE2CE',
    frameColor: '#2E231D',
    glassTint: '#79A0B2',
    louverStyle: 'cnc_jaali',
    floorToFloorMm: 3200,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      deepSitoutBalcony: true,
      staggeredBalconies: true,
    },
  },
  {
    id: 'delhi_noida_contemporary',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'Noida Expressway Contemporary Tower',
    tagline: 'Geometric white & charcoal portal frames + corner living glass',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 't_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'cantilevered',
    roofStyle: 'club_deck',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'nordic_white',
    primaryColor: '#F5F6F8',
    accentColor: '#27303D',
    slabTrimColor: '#CBD5E1',
    frameColor: '#0F172A',
    glassTint: '#6AA7CA',
    louverStyle: 'aluminium_fins',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'delhi_vasant_minimalist',
    city: 'delhi',
    cityLabel: 'Delhi NCR',
    name: 'Vasant Vihar Ultra-Minimalist',
    tagline: 'Razor-thin slabs, matte gallery white & warm teak soffits',
    regulatoryCode: 'UBBL Delhi 2016',
    recommendedMassingShape: 'l_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'cantilevered',
    roofStyle: 'flat_parapet',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'nordic_white',
    primaryColor: '#FAF9F6',
    accentColor: '#8D5B39',
    slabTrimColor: '#E5E7EB',
    frameColor: '#18181B',
    glassTint: '#84BBD9',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3300,
    podiumLevels: 1,
    interiorThemeDefault: 'japandi_oak',
    planningBiases: {
      cornerWrapGlazing: true,
      deepSitoutBalcony: true,
    },
  },

  // ─── BENGALURU (BBMP / RMP — 6 Styles) ────────────────────────────────────
  {
    id: 'blr_indiranagar_tropical',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Indiranagar Tropical Modernist',
    tagline: 'Wire-cut red brick + raw architectural concrete & timber screens',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 'l_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'staggered_planted',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'exposed_brick',
    paletteFallback: 'terracotta_slate',
    primaryColor: '#B85A3D',
    accentColor: '#6C737E',
    slabTrimColor: '#C9CFD6',
    frameColor: '#1F2429',
    glassTint: '#72A5BF',
    louverStyle: 'terracotta_screen',
    floorToFloorMm: 3200,
    podiumLevels: 1,
    interiorThemeDefault: 'japandi_oak',
    planningBiases: {
      staggeredBalconies: true,
      deepSitoutBalcony: true,
      cornerWrapGlazing: true,
    },
  },
  {
    id: 'blr_whitefield_sky_garden',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Whitefield Biophilic Sky-Garden Tower',
    tagline: 'Stepped green sky terraces, white concrete & bamboo louvers',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 'h_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'staggered_planted',
    roofStyle: 'pergola_garden',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'concrete_teak',
    primaryColor: '#F2F4F2',
    accentColor: '#9C6B3B',
    slabTrimColor: '#DCE2DE',
    frameColor: '#25302B',
    glassTint: '#74AFC7',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'japandi_oak',
    planningBiases: {
      staggeredBalconies: true,
      courtyardEmphasis: true,
    },
  },
  {
    id: 'blr_koramangala_cantilever',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Koramangala Cantilevered Glass & Wood',
    tagline: 'Bold overhanging slabs, cedar soffits & wrap-around glass',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 't_shape',
    cornerWindowDefault: 'projecting_bay',
    balconyStyle: 'rotated_trays',
    roofStyle: 'club_deck',
    facadeMaterial: 'arch_concrete',
    paletteFallback: 'concrete_teak',
    primaryColor: '#D4D7DC',
    accentColor: '#8D552E',
    slabTrimColor: '#2E343C',
    frameColor: '#111827',
    glassTint: '#64A2C4',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3200,
    podiumLevels: 1,
    interiorThemeDefault: 'modern_dark_accent',
    planningBiases: {
      cornerWrapGlazing: true,
      staggeredBalconies: true,
    },
  },
  {
    id: 'blr_jayanagar_terracotta',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Jayanagar Terracotta Courtyard',
    tagline: 'Terracotta jaali screens, open landscaped court & pitched eaves',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 'u_shape',
    cornerWindowDefault: 'none',
    balconyStyle: 'jaali_screened',
    roofStyle: 'pitched_eave',
    facadeMaterial: 'exposed_brick',
    paletteFallback: 'terracotta_slate',
    primaryColor: '#C56D4B',
    accentColor: '#8B4A32',
    slabTrimColor: '#EFE4D6',
    frameColor: '#2B221D',
    glassTint: '#7BA8BC',
    louverStyle: 'terracotta_screen',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      courtyardEmphasis: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'blr_sadashivanagar_concrete',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Sadashivanagar Raw Concrete & Stone',
    tagline: 'Board-formed grey concrete, Sadarahalli granite plinth & bronze',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 'cruciform_plus',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'recessed_sitout',
    roofStyle: 'flat_parapet',
    facadeMaterial: 'arch_concrete',
    paletteFallback: 'concrete_teak',
    primaryColor: '#BEC4CC',
    accentColor: '#5C4D42',
    slabTrimColor: '#9CA3AF',
    frameColor: '#1C1917',
    glassTint: '#679BB8',
    louverStyle: 'none',
    floorToFloorMm: 3300,
    podiumLevels: 1,
    interiorThemeDefault: 'modern_dark_accent',
    planningBiases: {
      cornerWrapGlazing: true,
      deepSitoutBalcony: true,
    },
  },
  {
    id: 'blr_sarjapur_modern_community',
    city: 'bengaluru',
    cityLabel: 'Bengaluru',
    name: 'Sarjapur Modern Villa-Apartment',
    tagline: 'Warm ivory & sage blocks, generous decks & resort courtyard',
    regulatoryCode: 'BBMP / RMP Bengaluru',
    recommendedMassingShape: 'h_shape',
    cornerWindowDefault: 'wrap_around_90',
    balconyStyle: 'staggered_planted',
    roofStyle: 'club_deck',
    facadeMaterial: 'smooth_stucco',
    paletteFallback: 'concrete_teak',
    primaryColor: '#F3EFE6',
    accentColor: '#5B7C6A',
    slabTrimColor: '#E1DDD3',
    frameColor: '#232B27',
    glassTint: '#7AB0C9',
    louverStyle: 'vertical_teak',
    floorToFloorMm: 3150,
    podiumLevels: 1,
    interiorThemeDefault: 'warm_minimalist',
    planningBiases: {
      deepSitoutBalcony: true,
      courtyardEmphasis: true,
    },
  },
];

export const INDIAN_BUILDING_STYLE_MAP: ReadonlyMap<IndianBuildingStyleId, IndianBuildingStyleSpec> =
  new Map(INDIAN_BUILDING_STYLES.map((s) => [s.id, s]));

export function getIndianBuildingStyleById(id?: string): IndianBuildingStyleSpec | undefined {
  if (!id) return undefined;
  return INDIAN_BUILDING_STYLE_MAP.get(id as IndianBuildingStyleId);
}

export function indianStyleToFacadeConfig(
  style: IndianBuildingStyleSpec,
  base?: Partial<ExteriorFacadeConfig>,
): ExteriorFacadeConfig {
  return {
    buildingStyleId: style.id,
    paletteId: base?.paletteId ?? style.paletteFallback,
    wallTextureStyle: style.facadeMaterial,
    primaryWallColor: style.primaryColor,
    accentBandColor: style.accentColor,
    slabTrimColor: style.slabTrimColor,
    mullionColor: style.frameColor,
    glassTint: style.glassTint,
    roofParapetColor: style.slabTrimColor,
    renderMode: base?.renderMode ?? 'photoreal_pbr',
    lightingPreset: base?.lightingPreset ?? 'golden',
    showTerraceFeatures: base?.showTerraceFeatures ?? true,
    showGroundLandscaping: base?.showGroundLandscaping ?? true,
    showChajjas: base?.showChajjas ?? true,
    showFacadeLouvers: base?.showFacadeLouvers ?? style.louverStyle !== 'none',
  };
}
