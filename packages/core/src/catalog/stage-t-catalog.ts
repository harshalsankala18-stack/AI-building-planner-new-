/**
 * Stage T Architectural 3D & Interior Customization Catalog (100% English, offline, MIT-clean).
 *
 * Counts:
 * - Door styles: 24 (across 5 categories: Hinged, Double, Sliding, Glass, Folding)
 * - Door finishes: 10 + 4 hardware metals
 * - Window styles: 12 + 6 frame finishes + 4 glass tints
 * - Furniture styles: 80 (8 categories x 10 distinct parametric styles) + 12 swatches
 */

export type DoorSubCategory = 'hinged' | 'double' | 'sliding' | 'glass' | 'folding';

export interface DoorStyleSpec {
  readonly id: string;
  readonly label: string;
  readonly subCategory: DoorSubCategory;
  readonly defaultWidthMm: number;
  readonly leafCount: 1 | 2;
  readonly defaultPascalType: 'hinged' | 'double' | 'sliding' | 'pocket' | 'french';
}

export const DOOR_STYLE_CATALOG: readonly DoorStyleSpec[] = [
  // Single Hinged (6)
  { id: 'flush_modern', label: 'Flush Modern', subCategory: 'hinged', defaultWidthMm: 900, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'panel_2_classic', label: '2-Panel Classic', subCategory: 'hinged', defaultWidthMm: 900, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'panel_4_heritage', label: '4-Panel Heritage', subCategory: 'hinged', defaultWidthMm: 950, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'panel_6_colonial', label: '6-Panel Colonial', subCategory: 'hinged', defaultWidthMm: 950, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'vertical_fluted_slats', label: 'Vertical Fluted Slats', subCategory: 'hinged', defaultWidthMm: 950, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'louvered_ventilated', label: 'Louvered Ventilated', subCategory: 'hinged', defaultWidthMm: 800, leafCount: 1, defaultPascalType: 'hinged' },

  // Double / Grand Entry (5)
  { id: 'double_grand_panelled', label: 'Double Grand Panelled', subCategory: 'double', defaultWidthMm: 1500, leafCount: 2, defaultPascalType: 'double' },
  { id: 'double_teak_carved', label: 'Double Teak Carved', subCategory: 'double', defaultWidthMm: 1500, leafCount: 2, defaultPascalType: 'double' },
  { id: 'french_double_glass', label: 'Double Glass French', subCategory: 'double', defaultWidthMm: 1400, leafCount: 2, defaultPascalType: 'french' },
  { id: 'arched_double_entry', label: 'Arched Double Entry', subCategory: 'double', defaultWidthMm: 1500, leafCount: 2, defaultPascalType: 'double' },
  { id: 'pivot_oversized_statement', label: 'Pivot Oversized Statement', subCategory: 'double', defaultWidthMm: 1350, leafCount: 1, defaultPascalType: 'hinged' },

  // Sliding & Pocket (5)
  { id: 'single_pocket_slide', label: 'Single Pocket Slide', subCategory: 'sliding', defaultWidthMm: 900, leafCount: 1, defaultPascalType: 'pocket' },
  { id: 'double_barn_track', label: 'Double Barn Track', subCategory: 'sliding', defaultWidthMm: 1600, leafCount: 2, defaultPascalType: 'sliding' },
  { id: 'sliding_2_track_glass', label: '2-Track Glass Sliding', subCategory: 'sliding', defaultWidthMm: 1800, leafCount: 2, defaultPascalType: 'sliding' },
  { id: 'sliding_3_track_panoramic', label: '3-Track Panoramic Slider', subCategory: 'sliding', defaultWidthMm: 2200, leafCount: 2, defaultPascalType: 'sliding' },
  { id: 'shoji_lattice_slider', label: 'Shoji Lattice Slider', subCategory: 'sliding', defaultWidthMm: 1400, leafCount: 2, defaultPascalType: 'sliding' },

  // Glass & Modern Hybrid (4)
  { id: 'half_glass_frosted', label: 'Half-Glass Frosted', subCategory: 'glass', defaultWidthMm: 900, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'steel_grid_crittall', label: 'Steel-Grid Crittall', subCategory: 'glass', defaultWidthMm: 1000, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'vision_strip_office', label: 'Vision-Strip Office', subCategory: 'glass', defaultWidthMm: 900, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'full_frameless_glass', label: 'Full Frameless Glass', subCategory: 'glass', defaultWidthMm: 1000, leafCount: 1, defaultPascalType: 'hinged' },

  // Folding & Utility (4)
  { id: 'bifold_2_leaf', label: 'Bi-Fold 2-Leaf', subCategory: 'folding', defaultWidthMm: 1200, leafCount: 2, defaultPascalType: 'hinged' },
  { id: 'accordion_multi_fold', label: 'Accordion Multi-Fold', subCategory: 'folding', defaultWidthMm: 1800, leafCount: 2, defaultPascalType: 'sliding' },
  { id: 'dutch_split_door', label: 'Dutch Split Door', subCategory: 'folding', defaultWidthMm: 950, leafCount: 1, defaultPascalType: 'hinged' },
  { id: 'fire_rated_flush_steel', label: 'Fire-Rated Flush Steel', subCategory: 'folding', defaultWidthMm: 1050, leafCount: 1, defaultPascalType: 'hinged' },
] as const;

export interface FinishSwatchSpec {
  readonly id: string;
  readonly label: string;
  readonly hex: string;
  readonly roughness?: number;
  readonly metalness?: number;
}

export const DOOR_FINISH_CATALOG: readonly FinishSwatchSpec[] = [
  { id: 'natural_teak', label: 'Natural Teak', hex: '#8F5B34', roughness: 0.48 },
  { id: 'dark_walnut', label: 'Dark Walnut', hex: '#4F3222', roughness: 0.44 },
  { id: 'european_oak', label: 'European Oak', hex: '#C7A275', roughness: 0.52 },
  { id: 'honey_ash', label: 'Honey Ash', hex: '#D8B98B', roughness: 0.50 },
  { id: 'matte_white', label: 'Matte White', hex: '#F3F2EE', roughness: 0.62 },
  { id: 'warm_greige', label: 'Warm Greige', hex: '#BEB6A8', roughness: 0.60 },
  { id: 'sage_green', label: 'Sage Green', hex: '#7D927D', roughness: 0.58 },
  { id: 'navy_blue', label: 'Navy Blue', hex: '#283B52', roughness: 0.54 },
  { id: 'charcoal_matte', label: 'Charcoal Matte', hex: '#2A2F36', roughness: 0.56 },
  { id: 'brushed_black_steel', label: 'Brushed Black Steel', hex: '#1B1F24', roughness: 0.36, metalness: 0.65 },
] as const;

export const DOOR_HARDWARE_CATALOG: readonly FinishSwatchSpec[] = [
  { id: 'brushed_brass', label: 'Brushed Brass', hex: '#C9A35E', roughness: 0.28, metalness: 0.88 },
  { id: 'matte_black', label: 'Matte Black', hex: '#1E2228', roughness: 0.42, metalness: 0.72 },
  { id: 'satin_chrome', label: 'Satin Chrome', hex: '#CBD2D9', roughness: 0.22, metalness: 0.92 },
  { id: 'antique_bronze', label: 'Antique Bronze', hex: '#6F523B', roughness: 0.34, metalness: 0.82 },
] as const;

export interface WindowStyleSpec {
  readonly id: string;
  readonly label: string;
  readonly defaultPascalType: 'casement' | 'sliding' | 'fixed' | 'louvered';
  readonly mullions: boolean;
}

export const WINDOW_STYLE_CATALOG: readonly WindowStyleSpec[] = [
  { id: 'single_casement', label: 'Single Casement', defaultPascalType: 'casement', mullions: false },
  { id: 'double_casement', label: 'Double Casement', defaultPascalType: 'casement', mullions: true },
  { id: 'sliding_2_track', label: '2-Track Sliding', defaultPascalType: 'sliding', mullions: false },
  { id: 'sliding_3_track', label: '3-Track Sliding', defaultPascalType: 'sliding', mullions: true },
  { id: 'fixed_picture', label: 'Fixed Picture', defaultPascalType: 'fixed', mullions: false },
  { id: 'floor_to_ceiling_panoramic', label: 'Floor-to-Ceiling Panoramic', defaultPascalType: 'fixed', mullions: true },
  { id: 'bay_projection', label: 'Bay Projection', defaultPascalType: 'fixed', mullions: true },
  { id: 'awning_top_hung', label: 'Awning Top-Hung', defaultPascalType: 'casement', mullions: false },
  { id: 'louvered_ventilator', label: 'Louvered Ventilator', defaultPascalType: 'louvered', mullions: true },
  { id: 'arched_top_window', label: 'Arched Top Window', defaultPascalType: 'fixed', mullions: true },
  { id: 'french_mullion', label: 'Grid French Mullion', defaultPascalType: 'casement', mullions: true },
  { id: 'corner_wrap_window', label: 'Corner Wrap Window', defaultPascalType: 'fixed', mullions: true },
] as const;

export const WINDOW_FRAME_CATALOG: readonly FinishSwatchSpec[] = [
  { id: 'anodized_black', label: 'Anodized Black', hex: '#1F242B', roughness: 0.38, metalness: 0.65 },
  { id: 'champagne_bronze', label: 'Champagne Bronze', hex: '#8E795E', roughness: 0.34, metalness: 0.70 },
  { id: 'white_upvc', label: 'White uPVC', hex: '#F3F4F6', roughness: 0.45, metalness: 0.05 },
  { id: 'natural_teak', label: 'Natural Teak', hex: '#8F5B34', roughness: 0.48, metalness: 0.05 },
  { id: 'dark_walnut', label: 'Dark Walnut', hex: '#4F3222', roughness: 0.45, metalness: 0.05 },
  { id: 'silver_aluminum', label: 'Silver Aluminum', hex: '#C6CDD4', roughness: 0.26, metalness: 0.85 },
] as const;

export const WINDOW_GLASS_CATALOG: readonly FinishSwatchSpec[] = [
  { id: 'clear', label: 'Crystal Clear', hex: '#DDEEF9' },
  { id: 'solar_grey', label: 'Solar Grey', hex: '#637382' },
  { id: 'blue_green', label: 'Architectural Blue-Green', hex: '#5D989E' },
  { id: 'frosted_privacy', label: 'Frosted Privacy', hex: '#E5EBF0' },
] as const;

export type FurnitureCategoryId =
  | 'sofa'
  | 'table'
  | 'chair'
  | 'bed'
  | 'wardrobe'
  | 'kitchen'
  | 'bathroom'
  | 'lighting_decor';

export interface FurnitureStyleSpec {
  readonly id: string;
  readonly label: string;
  readonly category: FurnitureCategoryId;
  readonly defaultWidthMm: number;
  readonly defaultDepthMm: number;
  readonly defaultHeightMm: number;
}

export const FURNITURE_CATEGORY_META: ReadonlyArray<{
  readonly id: FurnitureCategoryId;
  readonly label: string;
}> = [
  { id: 'sofa', label: 'Sofas' },
  { id: 'table', label: 'Tables' },
  { id: 'chair', label: 'Chairs' },
  { id: 'bed', label: 'Beds' },
  { id: 'wardrobe', label: 'Wardrobes & Storage' },
  { id: 'kitchen', label: 'Kitchen Units' },
  { id: 'bathroom', label: 'Bathroom Fixtures' },
  { id: 'lighting_decor', label: 'Lighting & Decor' },
] as const;

export const FURNITURE_STYLE_CATALOG: readonly FurnitureStyleSpec[] = [
  // Sofas (10)
  { id: 'sofa_l_sectional_modern', label: 'L-Sectional Modern', category: 'sofa', defaultWidthMm: 2600, defaultDepthMm: 1650, defaultHeightMm: 780 },
  { id: 'sofa_3seater_tuxedo', label: '3-Seater Tuxedo', category: 'sofa', defaultWidthMm: 2200, defaultDepthMm: 920, defaultHeightMm: 780 },
  { id: 'sofa_chesterfield_tufted', label: 'Chesterfield Tufted', category: 'sofa', defaultWidthMm: 2250, defaultDepthMm: 950, defaultHeightMm: 790 },
  { id: 'sofa_curved_boucle', label: 'Curved Boucle Sofa', category: 'sofa', defaultWidthMm: 2400, defaultDepthMm: 1050, defaultHeightMm: 760 },
  { id: 'sofa_midcentury_wood', label: 'Mid-Century Wood-Leg', category: 'sofa', defaultWidthMm: 2050, defaultDepthMm: 880, defaultHeightMm: 800 },
  { id: 'sofa_japandi_low', label: 'Low Japandi Floor Sofa', category: 'sofa', defaultWidthMm: 2150, defaultDepthMm: 980, defaultHeightMm: 660 },
  { id: 'sofa_2seater_loveseat', label: '2-Seater Loveseat', category: 'sofa', defaultWidthMm: 1600, defaultDepthMm: 880, defaultHeightMm: 780 },
  { id: 'sofa_u_shape_lounge', label: 'U-Shape Lounge', category: 'sofa', defaultWidthMm: 3100, defaultDepthMm: 1850, defaultHeightMm: 760 },
  { id: 'sofa_chaise_daybed', label: 'Chaise Daybed', category: 'sofa', defaultWidthMm: 1950, defaultDepthMm: 920, defaultHeightMm: 720 },
  { id: 'sofa_modular_pit', label: 'Modular Pit Sofa', category: 'sofa', defaultWidthMm: 2500, defaultDepthMm: 1350, defaultHeightMm: 700 },

  // Dining & Coffee Tables (10)
  { id: 'table_rect_6seat_oak', label: 'Rectangular 6-Seat Oak', category: 'table', defaultWidthMm: 1850, defaultDepthMm: 950, defaultHeightMm: 750 },
  { id: 'table_round_marble_pedestal', label: 'Round Marble Pedestal', category: 'table', defaultWidthMm: 1350, defaultDepthMm: 1350, defaultHeightMm: 750 },
  { id: 'table_oval_glass_dining', label: 'Oval Glass-Top Dining', category: 'table', defaultWidthMm: 1900, defaultDepthMm: 1050, defaultHeightMm: 750 },
  { id: 'table_live_edge_slab', label: 'Live-Edge Slab Table', category: 'table', defaultWidthMm: 2000, defaultDepthMm: 980, defaultHeightMm: 760 },
  { id: 'table_square_4seat_bistro', label: 'Square 4-Seat Bistro', category: 'table', defaultWidthMm: 1100, defaultDepthMm: 1100, defaultHeightMm: 750 },
  { id: 'table_extendable_nordic', label: 'Extendable Nordic Table', category: 'table', defaultWidthMm: 1750, defaultDepthMm: 920, defaultHeightMm: 750 },
  { id: 'table_coffee_round_travertine', label: 'Round Travertine Coffee Table', category: 'table', defaultWidthMm: 950, defaultDepthMm: 950, defaultHeightMm: 400 },
  { id: 'table_coffee_nested_dual', label: 'Nested Dual Coffee Tables', category: 'table', defaultWidthMm: 1100, defaultDepthMm: 750, defaultHeightMm: 420 },
  { id: 'table_coffee_glass_brass', label: 'Glass & Brass Coffee Table', category: 'table', defaultWidthMm: 1200, defaultDepthMm: 650, defaultHeightMm: 420 },
  { id: 'table_coffee_fluted_drum', label: 'Fluted Drum Coffee Table', category: 'table', defaultWidthMm: 900, defaultDepthMm: 900, defaultHeightMm: 380 },

  // Chairs & Seating (10)
  { id: 'chair_wishbone_wood', label: 'Wishbone Wood Chair', category: 'chair', defaultWidthMm: 560, defaultDepthMm: 540, defaultHeightMm: 780 },
  { id: 'chair_upholstered_dining', label: 'Upholstered Dining Chair', category: 'chair', defaultWidthMm: 540, defaultDepthMm: 560, defaultHeightMm: 820 },
  { id: 'chair_cantilever_leather', label: 'Cantilever Leather Chair', category: 'chair', defaultWidthMm: 580, defaultDepthMm: 600, defaultHeightMm: 810 },
  { id: 'chair_accent_boucle', label: 'Accent Boucle Armchair', category: 'chair', defaultWidthMm: 780, defaultDepthMm: 780, defaultHeightMm: 760 },
  { id: 'chair_wingback_lounge', label: 'Wingback Lounge Chair', category: 'chair', defaultWidthMm: 820, defaultDepthMm: 840, defaultHeightMm: 980 },
  { id: 'chair_rattan_boho', label: 'Rattan Boho Chair', category: 'chair', defaultWidthMm: 680, defaultDepthMm: 680, defaultHeightMm: 800 },
  { id: 'chair_swivel_barrel', label: 'Swivel Barrel Chair', category: 'chair', defaultWidthMm: 760, defaultDepthMm: 760, defaultHeightMm: 750 },
  { id: 'chair_bar_stool_high', label: 'Bar Stool High', category: 'chair', defaultWidthMm: 460, defaultDepthMm: 460, defaultHeightMm: 960 },
  { id: 'chair_ergonomic_study', label: 'Ergonomic Study Chair', category: 'chair', defaultWidthMm: 620, defaultDepthMm: 620, defaultHeightMm: 1050 },
  { id: 'chair_ottoman_pouf', label: 'Ottoman Pouf', category: 'chair', defaultWidthMm: 640, defaultDepthMm: 640, defaultHeightMm: 420 },

  // Beds (10)
  { id: 'bed_platform_low_oak', label: 'Platform Low Oak', category: 'bed', defaultWidthMm: 1900, defaultDepthMm: 2100, defaultHeightMm: 920 },
  { id: 'bed_upholstered_tufted_king', label: 'Upholstered Tufted King', category: 'bed', defaultWidthMm: 1950, defaultDepthMm: 2150, defaultHeightMm: 1180 },
  { id: 'bed_canopy_four_poster', label: 'Canopy Four-Poster', category: 'bed', defaultWidthMm: 1900, defaultDepthMm: 2150, defaultHeightMm: 2050 },
  { id: 'bed_fluted_wood_headboard', label: 'Fluted Wood Headboard', category: 'bed', defaultWidthMm: 1900, defaultDepthMm: 2120, defaultHeightMm: 1150 },
  { id: 'bed_storage_box', label: 'Storage Box Bed', category: 'bed', defaultWidthMm: 1800, defaultDepthMm: 2080, defaultHeightMm: 1050 },
  { id: 'bed_floating_led_base', label: 'Floating LED Base Bed', category: 'bed', defaultWidthMm: 1920, defaultDepthMm: 2150, defaultHeightMm: 1000 },
  { id: 'bed_minimalist_metal', label: 'Minimalist Metal Frame', category: 'bed', defaultWidthMm: 1700, defaultDepthMm: 2050, defaultHeightMm: 1050 },
  { id: 'bed_wingback_velvet', label: 'Wingback Velvet Bed', category: 'bed', defaultWidthMm: 1950, defaultDepthMm: 2150, defaultHeightMm: 1220 },
  { id: 'bed_sleigh_classic', label: 'Sleigh Classic Bed', category: 'bed', defaultWidthMm: 1850, defaultDepthMm: 2180, defaultHeightMm: 1080 },
  { id: 'bed_twin_single', label: 'Twin Single Bed', category: 'bed', defaultWidthMm: 1050, defaultDepthMm: 2000, defaultHeightMm: 940 },

  // Wardrobes & Storage (10)
  { id: 'wardrobe_sliding_glass', label: 'Sliding Glass Wardrobe', category: 'wardrobe', defaultWidthMm: 1800, defaultDepthMm: 620, defaultHeightMm: 2150 },
  { id: 'wardrobe_3door_hinged_flush', label: '3-Door Hinged Flush', category: 'wardrobe', defaultWidthMm: 1650, defaultDepthMm: 600, defaultHeightMm: 2150 },
  { id: 'wardrobe_4door_fluted_wood', label: '4-Door Fluted Wood', category: 'wardrobe', defaultWidthMm: 2100, defaultDepthMm: 620, defaultHeightMm: 2200 },
  { id: 'wardrobe_walkin_open', label: 'Walk-In Open Shelving', category: 'wardrobe', defaultWidthMm: 1900, defaultDepthMm: 580, defaultHeightMm: 2150 },
  { id: 'wardrobe_louvered_closet', label: 'Louvered Door Closet', category: 'wardrobe', defaultWidthMm: 1500, defaultDepthMm: 600, defaultHeightMm: 2100 },
  { id: 'wardrobe_mirrored_front', label: 'Mirrored Front Wardrobe', category: 'wardrobe', defaultWidthMm: 1800, defaultDepthMm: 600, defaultHeightMm: 2150 },
  { id: 'storage_floating_tv_console', label: 'Floating TV Console', category: 'wardrobe', defaultWidthMm: 1800, defaultDepthMm: 450, defaultHeightMm: 520 },
  { id: 'storage_fluted_media_wall', label: 'Fluted Wood Media Wall', category: 'wardrobe', defaultWidthMm: 2200, defaultDepthMm: 450, defaultHeightMm: 1850 },
  { id: 'storage_sideboard_credenza', label: 'Sideboard Credenza', category: 'wardrobe', defaultWidthMm: 1600, defaultDepthMm: 480, defaultHeightMm: 820 },
  { id: 'storage_open_bookshelf', label: 'Open Bookshelf Unit', category: 'wardrobe', defaultWidthMm: 1200, defaultDepthMm: 380, defaultHeightMm: 1950 },

  // Kitchen Units (10)
  { id: 'kitchen_l_shape_quartz', label: 'L-Shape Quartz Modular', category: 'kitchen', defaultWidthMm: 2200, defaultDepthMm: 1600, defaultHeightMm: 900 },
  { id: 'kitchen_island_breakfast', label: 'Island Breakfast Counter', category: 'kitchen', defaultWidthMm: 2100, defaultDepthMm: 950, defaultHeightMm: 920 },
  { id: 'kitchen_parallel_galley', label: 'Parallel Galley Unit', category: 'kitchen', defaultWidthMm: 2400, defaultDepthMm: 650, defaultHeightMm: 900 },
  { id: 'kitchen_u_shape_chef', label: 'U-Shape Chef Kitchen', category: 'kitchen', defaultWidthMm: 2400, defaultDepthMm: 1900, defaultHeightMm: 900 },
  { id: 'kitchen_handleless_matte_white', label: 'Handleless Matte White', category: 'kitchen', defaultWidthMm: 2100, defaultDepthMm: 650, defaultHeightMm: 900 },
  { id: 'kitchen_fluted_oak_marble', label: 'Fluted Oak & Marble', category: 'kitchen', defaultWidthMm: 2100, defaultDepthMm: 650, defaultHeightMm: 900 },
  { id: 'kitchen_charcoal_slate_island', label: 'Charcoal Slate Island', category: 'kitchen', defaultWidthMm: 2000, defaultDepthMm: 900, defaultHeightMm: 900 },
  { id: 'kitchen_compact_studio_pantry', label: 'Compact Studio Pantry', category: 'kitchen', defaultWidthMm: 1500, defaultDepthMm: 620, defaultHeightMm: 900 },
  { id: 'kitchen_tall_appliance_tower', label: 'Tall Appliance Tower', category: 'kitchen', defaultWidthMm: 900, defaultDepthMm: 650, defaultHeightMm: 2100 },
  { id: 'kitchen_open_bar_peninsula', label: 'Open Bar Peninsula', category: 'kitchen', defaultWidthMm: 1950, defaultDepthMm: 800, defaultHeightMm: 980 },

  // Bathroom Fixtures (10)
  { id: 'bath_floating_double_vanity', label: 'Floating Double Vanity', category: 'bathroom', defaultWidthMm: 1400, defaultDepthMm: 520, defaultHeightMm: 820 },
  { id: 'bath_marble_vessel_sink', label: 'Marble Vessel Sink', category: 'bathroom', defaultWidthMm: 900, defaultDepthMm: 500, defaultHeightMm: 850 },
  { id: 'bath_wall_hung_wc', label: 'Wall-Hung Modern WC', category: 'bathroom', defaultWidthMm: 420, defaultDepthMm: 560, defaultHeightMm: 450 },
  { id: 'bath_freestanding_tub', label: 'Freestanding Soaking Tub', category: 'bathroom', defaultWidthMm: 1650, defaultDepthMm: 780, defaultHeightMm: 580 },
  { id: 'bath_walkin_glass_shower', label: 'Walk-In Glass Shower', category: 'bathroom', defaultWidthMm: 1100, defaultDepthMm: 950, defaultHeightMm: 2100 },
  { id: 'bath_corner_rain_shower', label: 'Corner Rain Shower', category: 'bathroom', defaultWidthMm: 950, defaultDepthMm: 950, defaultHeightMm: 2100 },
  { id: 'bath_teak_spa_vanity', label: 'Teak Spa Vanity', category: 'bathroom', defaultWidthMm: 1050, defaultDepthMm: 520, defaultHeightMm: 820 },
  { id: 'bath_backlit_oval_mirror', label: 'Backlit Oval Mirror Unit', category: 'bathroom', defaultWidthMm: 900, defaultDepthMm: 480, defaultHeightMm: 1700 },
  { id: 'bath_compact_pedestal_basin', label: 'Compact Pedestal Basin', category: 'bathroom', defaultWidthMm: 520, defaultDepthMm: 450, defaultHeightMm: 840 },
  { id: 'bath_brass_towel_unit', label: 'Brass Hardware Towel Unit', category: 'bathroom', defaultWidthMm: 750, defaultDepthMm: 450, defaultHeightMm: 1100 },

  // Lighting & Decor (10)
  { id: 'decor_linear_brass_pendant', label: 'Linear Brass Pendant', category: 'lighting_decor', defaultWidthMm: 1350, defaultDepthMm: 240, defaultHeightMm: 420 },
  { id: 'decor_globe_chandelier', label: 'Globe Chandelier', category: 'lighting_decor', defaultWidthMm: 780, defaultDepthMm: 780, defaultHeightMm: 560 },
  { id: 'decor_arc_floor_lamp', label: 'Arc Floor Lamp', category: 'lighting_decor', defaultWidthMm: 850, defaultDepthMm: 420, defaultHeightMm: 1950 },
  { id: 'decor_minimalist_tripod_lamp', label: 'Minimalist Tripod Lamp', category: 'lighting_decor', defaultWidthMm: 550, defaultDepthMm: 550, defaultHeightMm: 1580 },
  { id: 'decor_woven_area_rug', label: 'Woven Area Rug', category: 'lighting_decor', defaultWidthMm: 2400, defaultDepthMm: 1700, defaultHeightMm: 30 },
  { id: 'decor_fiddle_leaf_plant', label: 'Indoor Fiddle-Leaf Plant', category: 'lighting_decor', defaultWidthMm: 520, defaultDepthMm: 520, defaultHeightMm: 1450 },
  { id: 'decor_ceramic_planter', label: 'Ceramic Floor Planter', category: 'lighting_decor', defaultWidthMm: 460, defaultDepthMm: 460, defaultHeightMm: 950 },
  { id: 'decor_framed_wall_art_trio', label: 'Framed Wall Art Trio', category: 'lighting_decor', defaultWidthMm: 1400, defaultDepthMm: 80, defaultHeightMm: 800 },
  { id: 'decor_arch_mirror', label: 'Full-Length Arch Mirror', category: 'lighting_decor', defaultWidthMm: 750, defaultDepthMm: 120, defaultHeightMm: 1850 },
  { id: 'decor_side_pedestal', label: 'Decorative Side Pedestal', category: 'lighting_decor', defaultWidthMm: 420, defaultDepthMm: 420, defaultHeightMm: 780 },
] as const;

export const FURNITURE_SWATCH_CATALOG: readonly FinishSwatchSpec[] = [
  { id: 'warm_linen', label: 'Warm Linen', hex: '#DDD4C6', roughness: 0.78 },
  { id: 'boucle_cream', label: 'Ivory Boucle', hex: '#F1ECE2', roughness: 0.86 },
  { id: 'cognac_leather', label: 'Cognac Leather', hex: '#9B5B34', roughness: 0.45 },
  { id: 'charcoal_boucle', label: 'Charcoal Boucle', hex: '#3B4048', roughness: 0.78 },
  { id: 'sage_velvet', label: 'Sage Velvet', hex: '#6E8272', roughness: 0.74 },
  { id: 'terracotta_suede', label: 'Terracotta Suede', hex: '#B4684D', roughness: 0.74 },
  { id: 'navy_velvet', label: 'Midnight Velvet', hex: '#283A54', roughness: 0.72 },
  { id: 'natural_oak', label: 'Natural Oak', hex: '#C29B6C', roughness: 0.50 },
  { id: 'walnut_espresso', label: 'Walnut Espresso', hex: '#4A3122', roughness: 0.44 },
  { id: 'carrara_marble', label: 'Carrara Marble', hex: '#EAE6DF', roughness: 0.24 },
  { id: 'travertine_stone', label: 'Travertine Stone', hex: '#D8CEBC', roughness: 0.54 },
  { id: 'brushed_brass', label: 'Brushed Brass', hex: '#C8A35A', roughness: 0.28, metalness: 0.85 },
] as const;

export function inferFurnitureCategory(kindOrLabel?: string): FurnitureCategoryId {
  const s = (kindOrLabel || '').toLowerCase();
  if (/sofa|sectional|loveseat|daybed|couch/.test(s)) return 'sofa';
  if (/bed|mattress/.test(s)) return 'bed';
  if (/wardrobe|closet|tv_console|console|credenza|bookshelf|media|sideboard|cabinet|study_desk|desk/.test(s)) {
    return 'wardrobe';
  }
  if (/kitchen|counter|island|stove|cooktop|oven|fridge|refrigerator|washing|pantry/.test(s)) return 'kitchen';
  if (/toilet|wc|basin|vanity|shower|tub|bath|sink/.test(s)) return 'bathroom';
  if (/chair|armchair|stool|pouf|ottoman/.test(s)) return 'chair';
  if (/table|dining|coffee|bistro/.test(s)) return 'table';
  if (/lamp|light|pendant|chandelier|fan|sconce|rug|plant|planter|art|mirror|pedestal/.test(s)) {
    return 'lighting_decor';
  }
  return 'sofa';
}

export function getDefaultFurnitureStyleForKind(kindOrLabel?: string): FurnitureStyleSpec {
  const s = (kindOrLabel || '').toLowerCase();
  const cat = inferFurnitureCategory(s);
  if (cat === 'sofa') {
    if (s.includes('l_sectional') || s.includes('sectional')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'sofa_l_sectional_modern')!;
    if (s.includes('2seater')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'sofa_2seater_loveseat')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'sofa_3seater_tuxedo')!;
  }
  if (cat === 'table') {
    if (s.includes('coffee')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'table_coffee_round_travertine')!;
    if (s.includes('round')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'table_round_marble_pedestal')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'table_rect_6seat_oak')!;
  }
  if (cat === 'chair') {
    if (s.includes('armchair')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'chair_accent_boucle')!;
    if (s.includes('patio')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'chair_rattan_boho')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'chair_wishbone_wood')!;
  }
  if (cat === 'bed') {
    if (s.includes('single')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bed_twin_single')!;
    if (s.includes('queen')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bed_platform_low_oak')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bed_upholstered_tufted_king')!;
  }
  if (cat === 'wardrobe') {
    if (s.includes('tv') || s.includes('console')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'storage_floating_tv_console')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'wardrobe_sliding_glass')!;
  }
  if (cat === 'kitchen') {
    if (s.includes('fridge')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'kitchen_tall_appliance_tower')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'kitchen_l_shape_quartz')!;
  }
  if (cat === 'bathroom') {
    if (s.includes('wc') || s.includes('toilet')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bath_wall_hung_wc')!;
    if (s.includes('shower')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bath_walkin_glass_shower')!;
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'bath_floating_double_vanity')!;
  }
  if (s.includes('rug')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'decor_woven_area_rug')!;
  if (s.includes('plant')) return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'decor_fiddle_leaf_plant')!;
  if (s.includes('pendant') || s.includes('light') || s.includes('fan')) {
    return FURNITURE_STYLE_CATALOG.find((x) => x.id === 'decor_globe_chandelier')!;
  }
  return FURNITURE_STYLE_CATALOG.find((x) => x.category === cat) ?? FURNITURE_STYLE_CATALOG[0]!;
}

/** Canonical registry of real local PBR furniture `.glb` assets under `assets/furniture/*.glb`. */
export const KNOWN_FURNITURE_GLB_KINDS: ReadonlySet<string> = new Set<string>([
  'sofa_3seater',
  'sofa_2seater',
  'sofa_l_sectional',
  'armchair',
  'coffee_table',
  'tv_console',
  'area_rug',
  'indoor_plant',
  'bed_king',
  'bed_queen',
  'bed_single',
  'side_table',
  'wardrobe',
  'dining_table_6',
  'dining_table_4',
  'dining_chair',
  'study_desk',
  'kitchen_counter',
  'refrigerator',
  'wc_toilet',
  'wash_basin',
  'shower_tray',
  'ceiling_fan',
  'ceiling_light_recessed',
  'pendant_light',
  'wall_sconce',
  'car_sedan',
]);

export const FURNITURE_ASSET_ALIASES: Readonly<Record<string, string>> = {
  sofa_3: 'sofa_3seater',
  sofa: 'sofa_3seater',
  sectional_sofa: 'sofa_l_sectional',
  l_sofa: 'sofa_l_sectional',
  sofa_2: 'sofa_2seater',
  loveseat: 'sofa_2seater',
  lounge_chair: 'armchair',
  accent_chair: 'armchair',
  rug: 'area_rug',
  carpet: 'area_rug',
  plant: 'indoor_plant',
  planter: 'indoor_plant',
  tv_unit: 'tv_console',
  tv_wall_unit: 'tv_console',
  media_console: 'tv_console',
  king_bed: 'bed_king',
  queen_bed: 'bed_queen',
  double_bed: 'bed_queen',
  bed: 'bed_queen',
  single_bed: 'bed_single',
  nightstand: 'side_table',
  bedside_table: 'side_table',
  wardrobe_sliding: 'wardrobe',
  cupboard: 'wardrobe',
  closet: 'wardrobe',
  dining_table_6s: 'dining_table_6',
  dining_table: 'dining_table_4',
  round_table: 'dining_table_4',
  conference_table: 'dining_table_6',
  table: 'coffee_table',
  chair: 'dining_chair',
  office_chair: 'dining_chair',
  study_chair: 'dining_chair',
  desk: 'study_desk',
  work_desk: 'study_desk',
  executive_desk: 'study_desk',
  counter: 'kitchen_counter',
  kitchen_counter_cooktop: 'kitchen_counter',
  kitchen_sink_counter: 'kitchen_counter',
  stove: 'kitchen_counter',
  oven: 'kitchen_counter',
  cooktop: 'kitchen_counter',
  fridge: 'refrigerator',
  washing_machine: 'kitchen_counter',
  bistro_table: 'coffee_table',
  patio_chair: 'armchair',
  toilet: 'wc_toilet',
  water_closet: 'wc_toilet',
  commode: 'wc_toilet',
  sink: 'wash_basin',
  wash_basin_vanity: 'wash_basin',
  vanity: 'wash_basin',
  basin: 'wash_basin',
  shower: 'shower_tray',
  shower_enclosure: 'shower_tray',
  bathtub: 'shower_tray',
  downlight: 'ceiling_light_recessed',
  downlight_recessed: 'ceiling_light_recessed',
  recessed_light: 'ceiling_light_recessed',
  ceiling_light: 'ceiling_light_recessed',
  ceiling_fan_modern: 'ceiling_fan',
  fan: 'ceiling_fan',
  floor_lamp: 'pendant_light',
  lamp: 'side_table',
  sconce: 'wall_sconce',
  car: 'car_sedan',
  vehicle: 'car_sedan',
  parking_car: 'car_sedan',
};

export interface FurnitureAssetResolution {
  readonly assetId: string | null;
  readonly requestedAsset: string;
  readonly available: boolean;
  readonly matchedVia: 'kind' | 'type' | 'alias' | 'label' | 'unavailable';
}

/**
 * Resolve a canonical furniture item's catalog PBR asset identifier.
 * Explicitly returns `available: false` (`assetId: null`) when the item
 * names a kind/type outside the GLB asset catalog so callers can surface
 * missing assets transparently instead of silently substituting a wrong mesh.
 */
export function resolveFurnitureAsset(item: {
  readonly kind?: string;
  readonly type?: string;
  readonly category?: string;
  readonly label?: string;
  readonly mountType?: string;
}): FurnitureAssetResolution {
  const normalize = (value: string) => value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const genericKinds = new Set(['misc', 'furniture', 'custom', 'item']);

  const rawKind = typeof item.kind === 'string' && item.kind.trim().length > 0 ? item.kind.trim() : '';
  if (rawKind && !genericKinds.has(normalize(rawKind))) {
    const normKind = normalize(rawKind);
    if (KNOWN_FURNITURE_GLB_KINDS.has(normKind)) {
      return { assetId: normKind, requestedAsset: rawKind, available: true, matchedVia: 'kind' };
    }
    const aliased = FURNITURE_ASSET_ALIASES[normKind];
    if (aliased && KNOWN_FURNITURE_GLB_KINDS.has(aliased)) {
      return { assetId: aliased, requestedAsset: rawKind, available: true, matchedVia: 'alias' };
    }
    return { assetId: null, requestedAsset: rawKind, available: false, matchedVia: 'unavailable' };
  }

  const rawType = typeof item.type === 'string' && item.type.trim().length > 0 ? item.type.trim() : '';
  if (rawType && !genericKinds.has(normalize(rawType))) {
    const normType = normalize(rawType);
    if (KNOWN_FURNITURE_GLB_KINDS.has(normType)) {
      return { assetId: normType, requestedAsset: rawType, available: true, matchedVia: 'type' };
    }
    const aliased = FURNITURE_ASSET_ALIASES[normType];
    if (aliased && KNOWN_FURNITURE_GLB_KINDS.has(aliased)) {
      return { assetId: aliased, requestedAsset: rawType, available: true, matchedVia: 'alias' };
    }
  }

  const label = (item.label ?? '').toLowerCase();
  const labelRules: Array<[RegExp, string]> = [
    [/\btv\b|media/, 'tv_console'],
    [/sofa|couch/, 'sofa_3seater'],
    [/\bbed\b/, 'bed_queen'],
    [/wardrobe|closet/, 'wardrobe'],
    [/dining/, 'dining_table_4'],
    [/kitchen|counter|stove/, 'kitchen_counter'],
    [/fridge|refrigerator/, 'refrigerator'],
    [/toilet|\bwc\b/, 'wc_toilet'],
    [/basin|sink|vanity/, 'wash_basin'],
    [/shower/, 'shower_tray'],
    [/\bfan\b/, 'ceiling_fan'],
    [/\bcar\b|vehicle/, 'car_sedan'],
    [/chair/, 'dining_chair'],
    [/desk/, 'study_desk'],
  ];
  for (const [pattern, assetId] of labelRules) {
    if (pattern.test(label)) {
      return { assetId, requestedAsset: rawKind || rawType || item.label || assetId, available: true, matchedVia: 'label' };
    }
  }

  return {
    assetId: null,
    requestedAsset: rawKind || rawType || item.label || 'unknown_furniture',
    available: false,
    matchedVia: 'unavailable',
  };
}

export interface ResolvedFurnitureMaterial {
  readonly finishId?: string;
  readonly label: string;
  readonly hex: string;
  readonly roughness: number;
  readonly metalness: number;
  readonly isCustomColor: boolean;
}

/** Resolve supported furniture finish swatch or explicit color hex from canonical fields. */
export function resolveFurnitureMaterialSpec(item: {
  readonly furnitureFinish?: string;
  readonly materialId?: string;
  readonly color?: string;
}): ResolvedFurnitureMaterial | undefined {
  const finishKey = (item.furnitureFinish ?? item.materialId ?? '').trim().toLowerCase();
  const swatch = finishKey
    ? FURNITURE_SWATCH_CATALOG.find((s) => s.id.toLowerCase() === finishKey)
    : undefined;
  const rawColor = typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color.trim())
    ? item.color.trim().toUpperCase()
    : undefined;

  if (swatch) {
    return {
      finishId: swatch.id,
      label: swatch.label,
      hex: rawColor ?? swatch.hex,
      roughness: swatch.roughness ?? 0.65,
      metalness: swatch.metalness ?? 0.05,
      isCustomColor: Boolean(rawColor && rawColor.toUpperCase() !== swatch.hex.toUpperCase()),
    };
  }
  if (rawColor) {
    return {
      finishId: finishKey || undefined,
      label: finishKey || rawColor,
      hex: rawColor,
      roughness: 0.65,
      metalness: 0.05,
      isCustomColor: true,
    };
  }
  return undefined;
}
