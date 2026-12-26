import { SocietyStudy } from './SocietyStudy';
import React, { useMemo } from 'react';
import { Building2, Car, Check, ShieldAlert, Sparkles, Trees, Waves } from 'lucide-react';
import {
  DEFAULT_PARKING_CONFIG,
  DEFAULT_SOCIETY_AMENITIES,
  STAIRCASE_STYLES,
  type ParkingEngineeringConfig,
  type ParkingSystemType,
  type SocietyAmenitiesConfig,
} from '@ai-floor-planner/core';
import { computeParkingEngineeringSummary } from '@ai-floor-planner/planning-engine';
import { useStudioStore } from '../../../stores/useStudioStore';
import { ArgonCard, ArgonBadge, ArgonSelect } from '../ui';

const AMENITY_ITEMS: ReadonlyArray<{
  readonly key: keyof SocietyAmenitiesConfig;
  readonly label: string;
  readonly desc: string;
}> = [
  { key: 'causticSwimmingPool', label: 'Swimming Pool (GLSL Water)', desc: 'Main pool basin & sun deck' },
  { key: 'kidsSplashPool', label: 'Kids Splash Pool', desc: 'Shallow wading zone' },
  { key: 'poolsideDeckCabanas', label: 'Pool Deck & Cabanas', desc: 'Loungers, umbrellas & pergola' },
  { key: 'glassClubhouseGym', label: 'Glass Clubhouse & Gym', desc: 'Double-height pavilion' },
  { key: 'landscapedGardenJogging', label: 'Garden & Jogging Track', desc: 'Lawn, palms & perimeter loop' },
  { key: 'childrensPlayArea', label: "Children's Play Park", desc: 'EPDM pad, swings & slide' },
  { key: 'multiSportsCourt', label: 'Multi-Sports Court', desc: 'Acrylic court & hoop posts' },
  { key: 'seniorSitoutAmphitheatre', label: 'Senior Sitout / Amphitheatre', desc: 'Stepped pergola seating' },
  { key: 'evChargingBays', label: 'EV Charging Bays', desc: 'Fast chargers at parking bays' },
  { key: 'rooftopSolarPv', label: 'Rooftop Solar PV Array', desc: 'Clean grid-tied terrace panels' },
  { key: 'rooftopInfinityPool', label: 'Rooftop Infinity Pool', desc: 'Terrace sky-club pool edge' },
];

const PARKING_SYSTEM_OPTIONS: ReadonlyArray<{
  readonly id: ParkingSystemType;
  readonly title: string;
  readonly spec: string;
}> = [
  { id: 'surface_open', title: 'Surface Open Bays', spec: 'Setback apron parking · 3.0m ground clear' },
  { id: 'standard_stilt', title: 'Standard Stilt', spec: '2.5×5.0m covered bays · Check clearance below beams' },
  { id: 'underground_basement', title: 'Underground Basement (B1/B2)', spec: '1:8 ramp + B1/B2 vaults · 3.3m clear' },
  { id: 'hydraulic_stack', title: 'Hydraulic Stack Lifts', spec: '2–3× vertical ECS · ≥ 4.5m clear height' },
  { id: 'puzzle_lift_slide', title: 'Puzzle Lift & Slide', spec: 'Automated pallet matrix · 4.8m clear' },
  { id: 'rotary_tower', title: 'Vertical Rotary Tower', spec: '+12 ECS steel carousel · 1.5m setback' },
];

export const Stage2FloorsAndParking: React.FC = () => {
  const {
    wizard,
    updateWizard,
    estimatedBuildingHeightM,
  } = useStudioStore();

  const floorOptions = [2, 4, 6, 8, 12, 16, 24, 35];
  const clampFloors = (val: number) => Math.max(1, Math.min(40, Math.round(Number(val) || 1)));
  const developmentType = wizard.developmentType ?? 'standalone';
  const amenities: SocietyAmenitiesConfig = {
    ...DEFAULT_SOCIETY_AMENITIES,
    ...(wizard.societyAmenities ?? {}),
  };
  const parkingCfg: ParkingEngineeringConfig = {
    ...DEFAULT_PARKING_CONFIG,
    ...(wizard.parkingConfig ?? {}),
  };

  const parkingSummary = useMemo(
    () =>
      computeParkingEngineeringSummary({
        systemType: parkingCfg.systemType,
        parkingConfig: parkingCfg,
        totalResidentialUnits: wizard.floorsCount * wizard.flatsPerFloor,
        plotWidthMm: Math.round(wizard.plotWidthM * 1000),
        plotDepthMm: Math.round(wizard.plotDepthM * 1000),
        basementHeightMm: 3300,
      }),
    [parkingCfg, wizard.floorsCount, wizard.flatsPerFloor, wizard.plotWidthM, wizard.plotDepthM],
  );

  const showStiltRise = wizard.coordinateStilt && wizard.areaMode !== 'auto_built_up' &&
    parkingCfg.systemType === 'standard_stilt' && wizard.hasStiltParking;
  const stiltRiseM = showStiltRise ? (wizard.structuralStiltHeightMm ?? 3150) / 1000 :
    Math.max(3.15, parkingSummary.clearParkingHeightMm / 1000);
  const actualBuildingHeightM = estimatedBuildingHeightM;
  const isHighRise = actualBuildingHeightM > 15;

  const updateParkingConfig = (patch: Partial<ParkingEngineeringConfig>) => {
    const nextRaw: ParkingEngineeringConfig = {
      ...parkingCfg,
      ...patch,
    };
    const nextSummary = computeParkingEngineeringSummary({
      systemType: nextRaw.systemType,
      parkingConfig: nextRaw,
      totalResidentialUnits: wizard.floorsCount * wizard.flatsPerFloor,
      plotWidthMm: Math.round(wizard.plotWidthM * 1000),
      plotDepthMm: Math.round(wizard.plotDepthM * 1000),
      basementHeightMm: 3300,
    });
    updateWizard({
      parkingConfig: nextSummary.resolvedConfig,
      ...(nextRaw.systemType !== 'surface_open' ? { hasStiltParking: true } : {}),
    });
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <ArgonCard className="flex flex-wrap gap-5">
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="toggle-include-study"
          checked={wizard.includeStudyRoom ?? false}
          onChange={e => updateWizard({ includeStudyRoom: e.target.checked })} />Include Study / Home Office</label>
        <label className="flex items-center gap-2"><input type="checkbox" data-testid="toggle-include-dining"
          ref={el => { if (el) el.indeterminate = wizard.includeSeparateDining === undefined
            && wizard.bhkCounts['1BHK'] + wizard.bhkCounts['2BHK'] > 0
            && wizard.bhkCounts['3BHK'] + wizard.bhkCounts['4BHK'] > 0; }}
          checked={wizard.includeSeparateDining ?? (wizard.bhkCounts['3BHK'] + wizard.bhkCounts['4BHK'] > 0)}
          onChange={e => updateWizard({ includeSeparateDining: e.target.checked })} />Include Dedicated Dining Hall</label>
        {wizard.includeSeparateDining === undefined
          ? <span className="text-xs text-argon-muted">Dedicated dining by default in 3BHK and 4BHK flats</span>
          : <button type="button" className="text-xs underline" onClick={() => updateWizard({ includeSeparateDining: undefined })}>Use BHK defaults</button>}
        <ArgonSelect label="Inter-flat ventilation" data-testid="select-inter-flat-ots"
          value={wizard.interFlatOtsMode ?? 'compact_ots'} onChange={e => updateWizard({interFlatOtsMode:e.target.value as typeof wizard.interFlatOtsMode})}>
          <option value="compact_ots">Compact OTS Between Flats</option><option value="none">No OTS — Full Party Wall</option>
        </ArgonSelect>
        <ArgonSelect label="Flat orientation" data-testid="select-flat-orientation"
          value={wizard.flatOrientationMode ?? 'opposite_mirror'} onChange={e => updateWizard({flatOrientationMode:e.target.value as typeof wizard.flatOrientationMode})}>
          <option value="opposite_mirror">Opposite Mirror</option><option value="clockwise_rotation">Clockwise Rotation</option>
          <option value="anticlockwise_rotation">Anti-Clockwise Rotation</option>
        </ArgonSelect>
        <ArgonSelect label="Balcony geometry" data-testid="select-balcony-geometry"
          value={wizard.balconyGeometry ?? 'straight'} onChange={e => updateWizard({balconyGeometry:e.target.value as typeof wizard.balconyGeometry})}>
          <option value="straight">Straight</option><option value="curved_arc">Curved Arc Balconies</option>
          <option value="wave_ribbon">Wave Ribbon Balconies</option>
        </ArgonSelect>
      </ArgonCard>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Residential Floors Count */}
        <ArgonCard className="space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Building2 className="w-4 h-4 text-argon-btn" />
              <span>Typical Residential Upper Floors</span>
            </h3>
            <ArgonBadge variant="leather" size="sm">
              Stacking
            </ArgonBadge>
          </div>

          <p className="text-xs text-argon-muted leading-relaxed">
            Configure 1 to 40 upper floors. Heights above 24 m automatically insert NBC Fire Refuge Floors every 7th story.
          </p>

          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 pt-1">
            {floorOptions.map((num) => (
              <button
                key={num}
                type="button"
                data-testid={`wizard-floor-preset-${num}`}
                onClick={() => updateWizard({ floorsCount: num })}
                className={`py-2.5 rounded-xl font-mono text-xs font-bold border transition-all ${
                  wizard.floorsCount === num
                    ? 'bg-argon-btn text-argon-card border-argon-btn shadow-sm ring-2 ring-argon-btn/20 scale-[1.02]'
                    : 'bg-argon-surface/50 text-argon-text border-argon-border hover:bg-argon-surface hover:border-argon-muted active:scale-98'
                }`}
              >
                {num}F
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 pt-1">
            <label className="text-xs font-semibold text-argon-text whitespace-nowrap">
              Exact Floors (1–40):
            </label>
            <input
              type="range"
              min={1}
              max={40}
              value={wizard.floorsCount}
              onChange={(e) => updateWizard({ floorsCount: clampFloors(Number(e.target.value)) })}
              className="flex-1 accent-amber-500"
            />
            <input
              type="number"
              min={1}
              max={40}
              data-testid="wizard-floor-count-input"
              value={wizard.floorsCount}
              onChange={(e) => updateWizard({ floorsCount: clampFloors(Number(e.target.value)) })}
              className="w-16 px-2 py-1 rounded-lg border border-argon-border bg-argon-surface text-xs font-mono font-bold text-argon-text text-center"
            />
          </div>

          {/* Height Metric Callout */}
          <div className="p-3.5 bg-argon-surface/70 rounded-xl border border-argon-border space-y-2 text-xs">
            <div className="flex items-center justify-between font-mono">
              <label htmlFor="typical-rise" className="text-argon-muted">Residential floor-to-floor height (mm)</label>
              <input id="typical-rise" type="number" min={1} step={1}
                value={wizard.typicalFloorHeightMm ?? 3150}
                className="w-24 rounded border border-argon-border bg-argon-surface p-2 text-right font-bold text-argon-text"
                onChange={event => updateWizard({ typicalFloorHeightMm: Number(event.target.value) })} />
            </div>
            <div className="flex items-center justify-between font-mono border-t border-argon-border/60 pt-2">
              <span className="text-argon-text font-semibold">Estimated rise to roof slab</span>
              <span className="text-argon-btn font-bold text-sm">
                {actualBuildingHeightM.toFixed(3)} m
              </span>
            </div>
            {actualBuildingHeightM > 24 && (
              <div className="flex items-start gap-1.5 text-[11px] text-amber-500 font-semibold pt-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Tall Tower (&gt;24m): Dual Shear Core / Composite Frame + NBC Fire Refuge Floors every 7th story + Piling/Mat Foundation active.
                </span>
              </div>
            )}
            {isHighRise ? (
              <div className="flex items-start gap-1.5 text-[11px] text-argon-warn font-medium pt-1">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Building height exceeds 15.0m: High-rise statutory norms require dual fire-escape staircases and 2-hour rated lift lobby.
                </span>
              </div>
            ) : (
              <div className="flex items-start gap-1.5 text-[11px] text-argon-pass font-medium pt-1">
                <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Low-rise classification (&le; 15.0m): Streamlined single fire core and standard setback requirements apply.
                </span>
              </div>
            )}
          </div>
        </ArgonCard>

        {/* Ground Floor Infrastructure Strategy */}
        <ArgonCard className="space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Car className="w-4 h-4 text-argon-accent" />
              <span>Ground Level Strategy</span>
            </h3>
            <ArgonBadge variant="neutral" size="sm">
              Plinth Function
            </ArgonBadge>
          </div>

          <p className="text-xs text-argon-muted leading-relaxed">
            Configure whether ground level is dedicated to covered vehicular parking or residential dwelling suites.
          </p>

          <div className="space-y-3 pt-1">
            {/* Option A: Stilt Parking Ground */}
            <button
              type="button"
              onClick={() => updateWizard({ hasStiltParking: true })}
              className={`w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 ${
                wizard.hasStiltParking
                  ? 'bg-argon-card border-argon-btn shadow-xs ring-1 ring-argon-btn/30'
                  : 'bg-argon-surface/40 border-argon-border hover:bg-argon-surface text-argon-muted'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  wizard.hasStiltParking
                    ? 'bg-argon-btn text-argon-card border-argon-btn'
                    : 'bg-argon-card text-argon-muted border-argon-border'
                }`}
              >
                <Car className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-sm text-argon-text">
                    Ground Stilt Parking Floor (Recommended)
                  </div>
                  {wizard.hasStiltParking && (
                    <ArgonBadge variant="pass" size="sm">
                      Selected
                    </ArgonBadge>
                  )}
                </div>
                <p className="text-xs text-argon-muted mt-1 leading-relaxed">
                  Covered parking bays (2.5 &times; 5.0m), two-wheeler stalls, society office, driver toilet, and core lift entry. Zero residential units on ground.
                </p>
              </div>
            </button>

            {/* Option B: Ground Floor Flats */}
            <button
              type="button"
              onClick={() => updateWizard({ hasStiltParking: false })}
              className={`w-full p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 ${
                !wizard.hasStiltParking
                  ? 'bg-argon-card border-argon-btn shadow-xs ring-1 ring-argon-btn/30'
                  : 'bg-argon-surface/40 border-argon-border hover:bg-argon-surface text-argon-muted'
              }`}
            >
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                  !wizard.hasStiltParking
                    ? 'bg-argon-btn text-argon-card border-argon-btn'
                    : 'bg-argon-card text-argon-muted border-argon-border'
                }`}
              >
                <Building2 className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-sm text-argon-text">
                    Ground Floor Residential Units
                  </div>
                  {!wizard.hasStiltParking && (
                    <ArgonBadge variant="pass" size="sm">
                      Selected
                    </ArgonBadge>
                  )}
                </div>
                <p className="text-xs text-argon-muted mt-1 leading-relaxed">
                  Typical flats duplicated directly at ground level with direct private veranda access. Parking is handled exclusively in open surface setbacks.
                </p>
              </div>
            </button>
          </div>
        </ArgonCard>
      </div>

      {/* Stage Z3: 7 Staircase Architectural Styles */}
      <ArgonCard className="space-y-3" data-testid="staircase-style-selector">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text">
              Architectural Staircase Geometry &amp; Waist-Slab System (7 Styles)
            </h3>
            <p className="text-[11px] text-argon-muted">
              Synced across 2D Plan SVG, DXF (A-STRS), 3D Interior flights &amp; balustrades, 3D Building glazed shaft, Structural Engineering, and IFC4 IfcStairFlight.
            </p>
          </div>
          <ArgonBadge variant="leather" size="sm">
            {STAIRCASE_STYLES.find((s) => s.id === (wizard.staircaseStyleId ?? 'dog_legged_rcc'))?.shortName ?? 'Dog-Legged'}
          </ArgonBadge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
          {STAIRCASE_STYLES.map((st) => {
            const active = (wizard.staircaseStyleId ?? 'dog_legged_rcc') === st.id;
            return (
              <button
                key={st.id}
                type="button"
                data-testid={`stair-style-${st.id}`}
                onClick={() => updateWizard({ staircaseStyleId: st.id })}
                className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between gap-1 ${
                  active
                    ? 'border-argon-btn bg-argon-btn/10 ring-1 ring-argon-btn shadow-xs'
                    : 'border-argon-border bg-argon-surface/40 hover:bg-argon-surface/70'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-argon-text leading-tight">{st.name}</span>
                  {active && <Check className="w-3 h-3 text-argon-btn shrink-0" />}
                </div>
                <p className="text-[10px] text-argon-muted line-clamp-2">{st.tagline}</p>
                <span className="text-[10px] font-mono text-argon-btn font-semibold">
                  {st.defaultRiserMm}R / {st.defaultTreadMm}T
                </span>
              </button>
            );
          })}
        </div>
      </ArgonCard>

      {/* Facade Projections: Window Chajjas & Multi-Floor Staggered Balconies */}
      <ArgonCard className="space-y-3">
        <div className="flex items-center justify-between pb-2.5 border-b border-argon-border/70">
          <h3 className="text-sm font-bold text-argon-text">
            Weathering Chajjas &amp; Multi-Floor Staggered Balconies
          </h3>
          <ArgonBadge variant="neutral" size="sm">
            Elevation Logic
          </ArgonBadge>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex items-start gap-3 p-3 rounded-xl border border-argon-border bg-argon-surface/40 cursor-pointer hover:bg-argon-surface/70">
            <input
              type="checkbox"
              checked={wizard.includeWindowChajjas ?? true}
              onChange={(e) => updateWizard({ includeWindowChajjas: e.target.checked })}
              className="mt-1 accent-amber-500"
            />
            <span className="text-xs">
              <strong className="block text-argon-text">600 mm Window Chajjas (Sunshades)</strong>
              <span className="text-argon-muted">
                Cast concrete lintel weathering projections on exterior openings (A-CHAJJA in 2D/DXF &amp; 3D).
              </span>
            </span>
          </label>
          <label className="flex items-start gap-3 p-3 rounded-xl border border-argon-border bg-argon-surface/40 cursor-pointer hover:bg-argon-surface/70">
            <input
              type="checkbox"
              checked={wizard.staggeredBalconies ?? false}
              onChange={(e) => updateWizard({ staggeredBalconies: e.target.checked })}
              className="mt-1 accent-amber-500"
            />
            <span className="text-xs">
              <strong className="block text-argon-text">Staggered Balconies (Odd vs Even Floors)</strong>
              <span className="text-argon-muted">
                Alternate double-height balcony bays between Odd and Even upper floors while locking columns &amp; wet shafts.
              </span>
            </span>
          </label>
        </div>
      </ArgonCard>

      {/* Stage V1: Architectural Corner Windows Selector */}
      <ArgonCard className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text">
              Architectural Corner Windows (Bedrooms &amp; Facade Corners)
            </h3>
            <p className="text-[11px] text-argon-muted">
              Steps corner structural columns inward (cantilevered bay) for continuous L-shaped or curved corner glazing.
            </p>
          </div>
          <select
            data-testid="corner-window-priority-select"
            value={wizard.cornerWindowRoomPriority ?? 'bedrooms_first'}
            onChange={(e) =>
              updateWizard({
                cornerWindowRoomPriority: e.target.value as 'bedrooms_first' | 'all_corners',
              })
            }
            className="h-7 px-2 rounded border border-argon-border bg-argon-surface text-xs font-semibold text-argon-text"
          >
            <option value="bedrooms_first">Master &amp; Bedrooms First</option>
            <option value="all_corners">Bedrooms + Living Corners</option>
          </select>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {([
            { id: 'none', title: 'Standard Windows', desc: 'Conventional wall punch openings' },
            { id: 'wrap_around_90', title: '90° Wrap-Around', desc: 'Mitered L-glass with slim post' },
            { id: 'curved_corner', title: 'Curved Corner Glass', desc: 'Swept radius corner glazing' },
            { id: 'projecting_bay', title: 'Cantilevered Bay', desc: 'Projecting corner box window' },
          ] as const).map((opt) => {
            const active = (wizard.cornerWindowStyle ?? 'none') === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`corner-window-${opt.id}`}
                onClick={() => updateWizard({ cornerWindowStyle: opt.id })}
                className={`p-3 rounded-xl border text-left transition ${
                  active
                    ? 'border-argon-btn bg-argon-btn/10 ring-1 ring-argon-btn'
                    : 'border-argon-border bg-argon-surface/40 hover:bg-argon-surface/70'
                }`}
              >
                <div className="text-xs font-bold text-argon-text flex items-center justify-between gap-1">
                  <span>{opt.title}</span>
                  {active && <Check className="w-3.5 h-3.5 text-argon-btn shrink-0" />}
                </div>
                <p className="text-[11px] text-argon-muted mt-1">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </ArgonCard>

      {/* Stage W1: Development Type & Gated Society Amenities */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Trees className="w-4 h-4 text-argon-pass" />
              <span>Site Development &amp; Society Amenities</span>
            </h3>
            <p className="text-[11px] text-argon-muted">
              Choose standalone infill plot vs. gated residential township rendered across both 3D Building &amp; 3D Interior.
            </p>
          </div>
          <ArgonBadge variant={developmentType === 'gated_society' ? 'pass' : 'neutral'} size="sm">
            {developmentType === 'gated_society' ? 'Gated Society Amenities Active' : 'Standalone Plot'}
          </ArgonBadge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            data-testid="dev-type-standalone"
            onClick={() => updateWizard({ developmentType: 'standalone' })}
            className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
              developmentType === 'standalone'
                ? 'bg-argon-card border-argon-btn ring-1 ring-argon-btn/40 shadow-xs'
                : 'bg-argon-surface/40 border-argon-border hover:bg-argon-surface/70'
            }`}
          >
            <Building2 className="w-4 h-4 text-argon-btn mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-bold text-argon-text">Standalone Residential Plot</div>
              <p className="text-[11px] text-argon-muted mt-0.5">
                Compound wall, security gate, fire driveway, landscape borders &amp; ground parking.
              </p>
            </div>
          </button>

          <button
            type="button"
            data-testid="dev-type-society"
            onClick={() => updateWizard({ developmentType: 'gated_society' })}
            className={`p-3.5 rounded-xl border text-left transition flex items-start gap-3 ${
              developmentType === 'gated_society'
                ? 'bg-argon-card border-argon-btn ring-1 ring-argon-btn/40 shadow-xs'
                : 'bg-argon-surface/40 border-argon-border hover:bg-argon-surface/70'
            }`}
          >
            <Waves className="w-4 h-4 text-sky-500 mt-0.5 shrink-0" />
            <div>
              <div className="text-xs font-bold text-argon-text">Gated Society / Township Complex</div>
              <p className="text-[11px] text-argon-muted mt-0.5">
                Clubhouse, animated GLSL caustic pool, jogging track, play zone, sports court &amp; EV bays.
              </p>
            </div>
          </button>
        </div>

        {developmentType === 'gated_society' && import.meta.env.VITE_SOCIETY_STUDY==='1' && <SocietyStudy/>}
        {developmentType === 'gated_society' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
            {AMENITY_ITEMS.map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-2.5 p-2.5 rounded-lg border border-argon-border bg-argon-surface/40 hover:bg-argon-surface/70 cursor-pointer"
              >
                <input
                  type="checkbox"
                  data-testid={`amenity-${item.key}`}
                  checked={Boolean(amenities[item.key])}
                  onChange={(e) =>
                    updateWizard({
                      societyAmenities: {
                        ...amenities,
                        [item.key]: e.target.checked,
                      },
                    })
                  }
                  className="mt-0.5 accent-amber-500"
                />
                <span className="text-xs leading-tight">
                  <strong className="block text-argon-text">{item.label}</strong>
                  <span className="text-[10px] text-argon-muted">{item.desc}</span>
                </span>
              </label>
            ))}
          </div>
        )}
      </ArgonCard>

      {/* Stage W1: Parking System & Underground Basement Engineering */}
      <ArgonCard data-testid="parking-system-selector" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Car className="w-4 h-4 text-argon-btn" />
              <span>Parking System &amp; Basement Engineering (B1/B2 / Mechanized ECS)</span>
            </h3>
            <p className="text-[11px] text-argon-muted">
              Preliminary capacity and height estimates. Check the generated stilt report for clearance below beams.
            </p>
          </div>
          <span
            data-testid="parking-compliance-pill"
            className={`px-2.5 py-1 rounded-full text-[11px] font-mono font-bold border ${
              parkingSummary.compliant
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
            }`}
          >
            {parkingSummary.estimatedEcsCapacity} ECS estimated / {parkingSummary.requiredEcs} Req · {showStiltRise
              ? stiltRiseM + ' m floor to floor'
              : (parkingSummary.clearParkingHeightMm / 1000).toFixed(2) + ' m estimate'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {PARKING_SYSTEM_OPTIONS.map((opt) => {
            const active = parkingCfg.systemType === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                data-testid={`parking-system-${opt.id}`}
                onClick={() => {
                  if (opt.id === 'underground_basement') {
                    updateParkingConfig({
                      systemType: opt.id,
                      basementLevels: parkingCfg.basementLevels > 0 ? parkingCfg.basementLevels : 1,
                    });
                  } else if (opt.id === 'rotary_tower') {
                    updateParkingConfig({ systemType: opt.id, includeRotaryTower: true });
                  } else {
                    updateParkingConfig({ systemType: opt.id });
                  }
                }}
                className={`p-3 rounded-xl border text-left transition ${
                  active
                    ? 'border-argon-btn bg-argon-btn/10 ring-1 ring-argon-btn shadow-xs'
                    : 'border-argon-border bg-argon-surface/40 hover:bg-argon-surface/70'
                }`}
              >
                <div className="text-xs font-bold text-argon-text flex items-center justify-between gap-1">
                  <span>{opt.title}</span>
                  {active && <Check className="w-3.5 h-3.5 text-argon-btn shrink-0" />}
                </div>
                <p className="text-[11px] text-argon-muted mt-1">{opt.spec}</p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center pt-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-argon-text">Basements:</span>
            {([0, 1, 2] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                data-testid={`basement-levels-${lvl}`}
                onClick={() => updateParkingConfig({ basementLevels: lvl })}
                className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-bold transition ${
                  parkingCfg.basementLevels === lvl
                    ? 'bg-argon-btn text-white border-argon-btn'
                    : 'bg-argon-surface text-argon-muted border-argon-border hover:text-argon-text'
                }`}
              >
                {lvl === 0 ? 'None' : `B${lvl}`}
              </button>
            ))}
          </div>

          {(parkingCfg.systemType === 'hydraulic_stack' || parkingCfg.systemType === 'puzzle_lift_slide') && (
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-argon-text">Stack Tiers:</span>
              {([2, 3] as const).map((tiers) => (
                <button
                  key={tiers}
                  type="button"
                  data-testid={`stack-levels-${tiers}`}
                  onClick={() => updateParkingConfig({ stackLevels: tiers })}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-mono font-bold transition ${
                    (parkingCfg.stackLevels ?? 2) === tiers
                      ? 'bg-argon-btn text-white border-argon-btn'
                      : 'bg-argon-surface text-argon-muted border-argon-border'
                  }`}
                >
                  {tiers}× ECS
                </button>
              ))}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-argon-text cursor-pointer">
            <input
              type="checkbox"
              data-testid="parking-rotary-addon"
              checked={Boolean(parkingCfg.includeRotaryTower)}
              onChange={(e) => updateParkingConfig({ includeRotaryTower: e.target.checked })}
              className="accent-amber-500"
            />
            <span className="font-semibold">Add Vertical Rotary Tower (+12 ECS)</span>
          </label>
        </div>

        <div className="text-[11px] text-argon-muted font-mono bg-argon-surface/50 px-3 py-2 rounded-lg border border-argon-border/60">
          {parkingSummary.codeReference} — {parkingSummary.notes[0]}
        </div>
      </ArgonCard>

      {/* Program Summary Summary Bar */}
      <ArgonCard variant="surface" className="p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-argon-accent/20 border border-argon-accent/40 flex items-center justify-center text-argon-btn">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold font-mono text-argon-text uppercase">
              Vertical Configuration Summary
            </div>
            <div className="text-xs text-argon-muted">
              {wizard.hasStiltParking ? 'Stilt Ground Level + ' : 'Ground Floor Residential + '}
              {wizard.floorsCount} Upper Typical Residential Floors
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 text-xs font-mono">
          <div>
            <span className="text-argon-muted">Total Floor Plates: </span>
            <span className="font-bold text-argon-text">
              {wizard.floorsCount + (wizard.hasStiltParking ? 1 : 0)} Floors
            </span>
          </div>
          <div className="h-4 w-px bg-argon-border" />
          <div>
            <span className="text-argon-muted">Est. Total Flats: </span>
            <span className="font-bold text-argon-btn">
              {wizard.floorsCount * wizard.flatsPerFloor} Units
            </span>
          </div>
        </div>
      </ArgonCard>
    </div>
  );
};
