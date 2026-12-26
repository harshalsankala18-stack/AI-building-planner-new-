import { ShapeFeasibilityPanel, wizardFeasibility } from './ShapeFeasibilityPanel';
import { lengthMm, resolveIntakePlot } from '../../../services/intake-plot';
import React, { useState } from 'react';
import { Ruler, Compass, Layers, ShieldCheck, AlertTriangle, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';
import { BUILDING_ARCHETYPES, validateAndNormalizeParcel, type AuthorityType, type CongestionZone } from '@ai-floor-planner/core';
import {
  clampLoadingPct,
  convertReraMetricsFromBuiltUp,
  convertReraMetricsFromCarpet,
  convertReraMetricsFromSuperBuiltUp,
  deriveCustomAreaProgram,
} from '@ai-floor-planner/planning-engine';
import { useStudioStore, wizardRoofRiseM } from '../../../stores/useStudioStore';
import {
  ArgonCard,
  ArgonInput,
  ArgonSelect,
  ArgonBadge,
} from '../ui';
import { BuildingShapeSelector } from './BuildingShapeSelector';
import { BuildingStyleGallery } from '../../intake/BuildingStyleGallery';
import { PlotEditorModal } from './PlotEditorModal';

export const Stage1PlotAndSetbacks: React.FC = () => {
  const {
    wizard,
    updateWizard,
    plotAreaM2,
    plotAreaSqFt,
    buildableWidthM,
    buildableDepthM,
    buildableFootprintM2,
    buildableFootprintSqFt,
    groundCoveragePct,
  } = useStudioStore();
  const [showRegionalStyles, setShowRegionalStyles] = useState(false);
  const [showPlotEditor, setShowPlotEditor] = useState(false);
  const activeParcelInfo = wizard.parcel ? validateAndNormalizeParcel(wizard.parcel) : undefined;
  const activeParcelAreaM2 = activeParcelInfo?.parcel?.netParcelAreaM2;

  const unit = wizard.plotLengthUnit ?? 'm';
  const displayLength = (mm: number) => Number((mm / (unit === 'ft' ? 304.8 : 1000)).toFixed(4));
  const metresFromInput = (raw: string) => lengthMm(Math.max(0, Number(raw)), unit) / 1000;
  const { plotWidthMm, plotDepthMm, setbacksMm, envelope, parcel, inset } = resolveIntakePlot(wizard);
  const feasibility = wizardFeasibility(wizard);
  const shapePath = [feasibility.footprint.outline, ...feasibility.footprint.courts].filter(p => p.points.length).map(p => 'M'+p.points.map(q => q.x+','+(plotDepthMm-q.y)).join(' L')+' Z').join(' ');
  const openArea = plotAreaM2 - buildableFootprintM2;
  const openPct = plotAreaM2 > 0 ? 100 * openArea / plotAreaM2 : 0;
  const sides = ['front', 'rear', 'left', 'right'] as const;
  const heightM = wizardRoofRiseM(wizard);
  const minMargin = Math.min(...Object.values(setbacksMm));
  const warning = envelope.w <= 0 || envelope.h <= 0 ? 'Setbacks leave no buildable footprint.'
    : sides.some(side => setbacksMm[side] > 0.4 * (side === 'left' || side === 'right' ? plotWidthMm : plotDepthMm))
      ? 'A setback exceeds 40% of its plot span.'
    : minMargin < 1000 ? 'A margin is under 1 m. Check the input units.'
    : heightM > 15 && minMargin < 6000 ? 'Review 6 m fire access for this building above 15 m.'
    : minMargin < 3000 ? 'Review margins below the 3 m design guide.'
    : openPct > 55 ? 'Setbacks occupy over 55% of the plot.' : '';

  const orientations: Array<'North' | 'East' | 'South' | 'West'> = [
    'North',
    'East',
    'South',
    'West',
  ];

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Project Identity & Planning Jurisdiction */}
      <ArgonCard variant="surface" className="p-4 sm:p-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div className="md:col-span-1">
            <ArgonInput
              label="Project Title / Estate"
              value={wizard.projectName}
              onChange={(e) => updateWizard({ projectName: e.target.value })}
              placeholder="e.g. ARGON Heights Phase 1"
            />
          </div>

          <div>
            <ArgonSelect
              label="Planning Authority"
              aria-label="Planning authority"
              value={wizard.authorityType ?? ''}
              onChange={(e) =>
                updateWizard({ authorityType: (e.target.value as AuthorityType) || undefined })
              }
            >
              <option value="">Not selected — default statutory</option>
              <option value="MUNICIPAL_CORPORATION">Municipal Corporation (PMC/PCMC)</option>
              <option value="MUNICIPAL_COUNCIL">Municipal Council / Nagar Palika</option>
            </ArgonSelect>
          </div>

          <div>
            <ArgonSelect
              label="UDCPR Congestion Zone"
              aria-label="Congestion zone"
              value={wizard.congestionZone ?? ''}
              onChange={(e) =>
                updateWizard({ congestionZone: (e.target.value as CongestionZone) || undefined })
              }
            >
              <option value="">Not selected — unverified</option>
              <option value="NON_CONGESTED">Non-Congested (Standard FSI 1.10 - 2.0)</option>
              <option value="CONGESTED">Congested / Core City Ward</option>
            </ArgonSelect>
          </div>
        </div>
      </ArgonCard>

      {/* Stage Z3: 8 Big-Development Building Archetypes */}
      <ArgonCard className="space-y-3" data-testid="building-archetype-selector">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Layers className="w-4 h-4 text-argon-btn" />
              <span>Building Typology &amp; Development Archetype (8 Structural Presets)</span>
            </h3>
            <p className="text-[11px] text-argon-muted mt-0.5">
              Sets default structural grid, live load (IS 875 Part 2), column section, and 3D exterior architectural articulation.
            </p>
          </div>
          <ArgonBadge variant="leather" size="sm">
            {BUILDING_ARCHETYPES.find((a) => a.id === (wizard.archetypeId ?? 'residential_apartment'))?.shortName ?? 'Residential'}
          </ArgonBadge>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
          {BUILDING_ARCHETYPES.map((arch) => {
            const selected = (wizard.archetypeId ?? 'residential_apartment') === arch.id;
            return (
              <button
                key={arch.id}
                type="button"
                data-testid={`archetype-card-${arch.id}`}
                onClick={() =>
                  updateWizard({
                    archetypeId: arch.id,
                    floorsCount: arch.defaultFloorsCount,
                    staircaseStyleId: arch.defaultStaircaseStyle,
                    hasStiltParking: arch.podiumFloorHeightMm >= 3500 || arch.defaultFloorsCount >= 3,
                    structuralPreferences: {
                      columnType: arch.defaultColumnType,
                      framingSystem: arch.recommendedFraming,
                      concreteGrade: arch.defaultConcreteGrade,
                      steelGrade: arch.defaultSteelGrade,
                      importanceFactor: arch.defaultImportanceFactor,
                    },
                  })
                }
                className={`p-3 rounded-xl border text-left transition-all flex flex-col justify-between gap-1.5 ${
                  selected
                    ? 'bg-argon-btn/10 border-argon-btn ring-1 ring-argon-btn shadow-xs'
                    : 'bg-argon-surface/50 border-argon-border hover:bg-argon-surface hover:border-argon-muted'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-argon-text leading-tight">{arch.name}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                      selected ? 'bg-argon-btn text-white' : 'bg-argon-card text-argon-muted border border-argon-border'
                    }`}
                  >
                    {arch.shortName}
                  </span>
                </div>
                <p className="text-[11px] text-argon-muted leading-snug line-clamp-2">{arch.tagline}</p>
                <div className="flex items-center justify-between text-[10px] font-mono text-argon-text/80 pt-1 border-t border-argon-border/50">
                  <span>{arch.liveLoadKnM2} kN/m² LL</span>
                  <span>{(arch.typicalFloorHeightMm / 1000).toFixed(1)}m Flr</span>
                </div>
              </button>
            );
          })}
        </div>
      </ArgonCard>

      {/* Plot Dimensions & Road Access */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Plot Dimensions */}
        <ArgonCard className="space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Ruler className="w-4 h-4 text-argon-btn" />
              <span>Plot Boundaries & Frontage</span>
            </h3>
            <select aria-label="Plot length unit" value={unit}
              onChange={e => updateWizard({ plotLengthUnit: e.target.value as 'm' | 'ft' })}>
              <option value="m">Metres (m)</option><option value="ft">Feet (ft)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <ArgonInput
              label={wizard.parcel?'Survey extent (W)':'Frontage (Width W)'} readOnly={!!wizard.parcel}
              type="number"
              min={0}
              step="any"
              suffix={unit}
              value={displayLength(lengthMm(wizard.plotWidthM, 'm')) || ''}
              onChange={e => updateWizard({ plotWidthM: metresFromInput(e.target.value) })}
            />
            <ArgonInput
              label={wizard.parcel?'Survey extent (D)':'Depth (D)'} readOnly={!!wizard.parcel}
              type="number"
              min={0}
              step="any"
              suffix={unit}
              value={displayLength(lengthMm(wizard.plotDepthM, 'm')) || ''}
              onChange={e => updateWizard({ plotDepthM: metresFromInput(e.target.value) })}
            />
          </div>

          {/* Area Metrics Callout */}
          <div className="p-3 bg-argon-surface/70 rounded-xl border border-argon-border flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-argon-text">
            <span>{activeParcelAreaM2 !== undefined ? 'Net Parcel Area (Irregular):' : 'Gross Lot Area:'}</span>
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span className="font-bold text-argon-btn">{activeParcelAreaM2 !== undefined ? activeParcelAreaM2.toFixed(3) : plotAreaM2} m²</span>
              <span className="text-argon-muted">({activeParcelAreaM2 !== undefined ? Math.round(activeParcelAreaM2 * 10.7639104167).toLocaleString() : plotAreaSqFt.toLocaleString()} sq ft)</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              data-testid="open-plot-editor"
              onClick={() => setShowPlotEditor(true)}
              className="px-3 py-1.5 rounded-lg border border-argon-btn/60 bg-argon-btn/10 hover:bg-argon-btn/20 text-xs font-semibold text-argon-text transition"
            >
              {wizard.parcel ? 'Edit Irregular Plot Boundary' : 'Edit / Draw Irregular Plot'}
            </button>
            {wizard.parcel && (
              <div className="flex items-center gap-2">
                <ArgonBadge variant="pass" size="sm">
                  Irregular ({activeParcelInfo?.parcel?.outerMm.length ?? wizard.parcel.outerMm.length} vertices)
                </ArgonBadge>
                <button
                  type="button"
                  data-testid="clear-irregular-plot"
                  onClick={() => updateWizard({ parcel: undefined })}
                  className="text-[11px] text-argon-muted hover:text-argon-text underline"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        </ArgonCard>

        {/* Road Access & Compass Rose */}
        <ArgonCard className="space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Compass className="w-4 h-4 text-argon-accent" />
              <span>Right-of-Way & Orientation</span>
            </h3>
            <ArgonBadge variant="neutral" size="sm">
              Road Access
            </ArgonBadge>
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <ArgonInput
              label="Right-of-Way Width"
              type="number"
              min={6}
              max={60}
              step="any"
              suffix="m"
              value={wizard.roadWidthM}
              onChange={(e) => updateWizard({ roadWidthM: Math.max(1, Number(e.target.value)) })}
              helperText={wizard.roadWidthM >= 12 ? '>=12m road: High FSI allowed' : '<12m road: standard low-rise'}
            />

            <div className="space-y-1.5">
              <label className="block text-xs font-mono font-bold uppercase tracking-wider text-argon-text">
                Road Facing Side
              </label>
              <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                {orientations.map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => updateWizard({ roadFacing: dir })}
                    className={`py-2 px-1 text-center font-mono text-xs font-bold rounded-lg border transition-all ${
                      wizard.roadFacing === dir
                        ? 'bg-argon-btn text-argon-card border-argon-btn shadow-2xs'
                        : 'bg-argon-surface/50 text-argon-muted border-argon-border hover:bg-argon-surface hover:text-argon-text'
                    }`}
                  >
                    {dir[0]}
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-argon-muted text-center pt-0.5 font-medium">
                Facing: <span className="text-argon-text font-bold">{wizard.roadFacing}</span>
              </p>
            </div>
          </div>
        </ArgonCard>
      </div>

      {/* Building Shape & Massing Selector (Authoritative Primary Shape) */}
      <BuildingShapeSelector />

      {/* Optional Indian Metro Architectural Style Gallery (Collapsed by Default) */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="w-4 h-4 text-argon-btn shrink-0" />
            <div>
              <div className="text-sm font-bold text-argon-text">
                Customize Regional Architectural Style (Optional — 24 Indian Metro Typologies)
              </div>
              <p className="text-[11px] text-argon-muted">
                Choose Mumbai, Pune, Delhi NCR, or Bengaluru facade treatments &amp; massing details without overriding your selected Building Shape.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showRegionalStyles}
            data-testid="toggle-regional-style-gallery"
            onClick={() => setShowRegionalStyles((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition ${
              showRegionalStyles
                ? 'bg-argon-btn text-white border-argon-btn shadow-2xs'
                : 'bg-argon-surface text-argon-text border-argon-border hover:bg-argon-surface/80'
            }`}
          >
            <span>{showRegionalStyles ? 'Hide Style Gallery' : 'Customize Regional Architectural Style'}</span>
            {showRegionalStyles ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
        {showRegionalStyles && (
          <div className="pt-2 border-t border-argon-border/60">
            <BuildingStyleGallery />
          </div>
        )}
      </ArgonCard>

      {/* Statutory Boundary Setbacks */}
      <ArgonCard className="space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-argon-pass" />
            <h3 className="text-sm font-bold text-argon-text">Statutory Boundary Setbacks ({unit})</h3>
          </div>
          <span className="text-xs text-argon-muted font-mono">
            NBC / UDCPR Clearance Buffer
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid grid-cols-2 gap-3">
            {sides.map(side => {
              const field = { front: 'frontSetbackM', rear: 'rearSetbackM', left: 'leftSetbackM', right: 'rightSetbackM' } as const;
              return <ArgonInput key={side} label={side[0]!.toUpperCase() + side.slice(1) + ' Setback'}
                type="number" min={0} step="any" suffix={unit} value={displayLength(setbacksMm[side])}
                onChange={e => {
                  const metres = metresFromInput(e.target.value);
                  if (wizard.areaMode === 'custom_rera' && wizard.customAreaConfig?.setbacksMm) {
                    updateWizard({ customAreaConfig: { ...wizard.customAreaConfig,
                      setbacksMm: { ...setbacksMm, [side]: lengthMm(metres, 'm') } } });
                  } else updateWizard({ [field[side]]: metres });
                }} />;
            })}
          </div>
          <div data-testid="intake-setback-guide" className="rounded-xl border border-argon-border p-3 text-xs">
            <strong>Buildable Footprint Envelope:</strong>
            {parcel ? <>
              <svg aria-label="Survey boundary and setback regions" role="img" className="my-2 h-28 w-full"
                viewBox={[Math.min(...parcel.outerMm.map(p=>p.x)),-Math.max(...parcel.outerMm.map(p=>p.y)),plotWidthMm,plotDepthMm].join(' ')}>
                {[parcel,...(inset?.regions??[])].map((reg,i)=><path key={i} fill={i?'#368879':'#e2d8bd'} fillRule="evenodd" d={[reg.outerMm,...reg.holeRingsMm].map(r=>'M'+r.map(p=>p.x+','+(-p.y)).join(' L')+' Z').join(' ')}/>)}
              </svg>
              <p>Gross boundary {parcel.outerAreaM2} m² · Holes {parcel.holeAreaM2} m² · Exclusions {parcel.exclusionAreaM2} m²</p>
              <p>Net parcel {parcel.netParcelAreaM2} m² · Buildable inset {buildableFootprintM2} m²</p>
              <p>Extents {wizard.plotWidthM} × {wizard.plotDepthM} m · Apartment fit pending</p>
            </> : <>
            <svg viewBox={`0 0 ${Math.max(1, plotWidthMm)} ${Math.max(1, plotDepthMm)}`}
              role="img" aria-label="Setbacks and net buildable area, front at top" className="my-2 h-28 w-full">
              <rect width={plotWidthMm} height={plotDepthMm} fill="#e2d8bd" />
              <rect x={envelope.x} y={setbacksMm.front} width={Math.max(0, envelope.w)} height={Math.max(0, envelope.h)} fill="none" stroke="#8f8067" strokeWidth={180} strokeDasharray="400 280" />
              <path d={shapePath} fill="#647d70" fillRule="evenodd" />
            </svg>
            <p>Gross plot {plotAreaM2.toLocaleString()} m² · {plotAreaSqFt.toLocaleString()} sq ft</p>
            <p>Open margins {openArea.toFixed(2)} m² · {openPct.toFixed(1)}%</p>
            <p>Net {displayLength(buildableWidthM * 1000)}{unit} (W) × {displayLength(buildableDepthM * 1000)}{unit} (D) · {buildableFootprintM2} m² ({buildableFootprintSqFt.toLocaleString()} sq ft)</p>
            <p>Maximum ground coverage {groundCoveragePct}%</p>
            <ShapeFeasibilityPanel result={feasibility} /></>}
            {warning && <p role="status" className="mt-1 text-amber-800">{warning}</p>}
          </div>
        </div>
      </ArgonCard>

      {/* Stage V1: Custom RERA Carpet / Built-Up / Super Built-Up Sizing Mode */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text">
              RERA Area &amp; Building Sizing Mode
            </h3>
            <p className="text-[11px] text-argon-muted">
              Choose automatic sizing, a common carpet area or exact individual targets in step 3.
            </p>
          </div>
          <div className="inline-flex flex-wrap rounded-lg border border-argon-border bg-argon-surface p-0.5 text-xs">
            <button
              type="button"
              data-testid="area-mode-auto"
              onClick={() => updateWizard({ areaMode: 'auto_built_up' })}
              className={`px-3 py-1 rounded-md font-semibold transition ${
                (wizard.areaMode ?? 'auto_built_up') === 'auto_built_up'
                  ? 'bg-argon-btn text-white shadow-xs'
                  : 'text-argon-muted hover:text-argon-text'
              }`}
            >
              Auto Built-Up
            </button>
            <button
              type="button"
              data-testid="area-mode-custom"
              onClick={() => updateWizard({ areaMode: 'custom_rera' })}
              className={`px-3 py-1 rounded-md font-semibold transition ${
                wizard.areaMode === 'custom_rera'
                  ? 'bg-argon-btn text-white shadow-xs'
                  : 'text-argon-muted hover:text-argon-text'
              }`}
            >
              Common carpet
            </button>
            <button type="button" data-testid="area-mode-individual"
              aria-pressed={wizard.areaMode === 'specified_unit_areas'}
              onClick={() => updateWizard({ areaMode: 'specified_unit_areas' })}
              className={`px-3 py-1 rounded-md font-semibold ${wizard.areaMode === 'specified_unit_areas' ? 'bg-argon-btn text-white' : 'text-argon-muted'}`}>
              Individual flats
            </button>
          </div>
        </div>

        {wizard.areaMode === 'custom_rera' && (() => {
          const cfg = wizard.customAreaConfig ?? {
            targetCarpetAreaSqft: 1050,
            loadingFactorPct: 28,
            permissibleFsi: 2.5,
            maxGroundCoveragePct: 45,
          };
          const linked = convertReraMetricsFromCarpet(cfg.targetCarpetAreaSqft, cfg.loadingFactorPct);
          const program = deriveCustomAreaProgram({
            plotWidthMm, plotDepthMm, setbacksMm,
            flatsPerFloor: wizard.flatsPerFloor,
            numTypicalFloors: wizard.floorsCount,
            customAreaConfig: cfg,
          });
          const updateCfg = (patch: Partial<typeof cfg>) =>
            updateWizard({ customAreaConfig: { ...cfg, ...patch } });

          return (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <ArgonInput
                  label="Target RERA Carpet / Flat"
                  data-testid="custom-rera-carpet-input"
                  type="number"
                  min={0}
                  step="any"
                  suffix="sq ft"
                  value={cfg.targetCarpetAreaSqft || ''}
                  onChange={(e) => updateCfg({ targetCarpetAreaSqft: Number(e.target.value) })}
                  helperText="Exact requirement for every flat. Linked areas are estimates."
                />
                <ArgonInput
                  label="Derived Built-Up / Flat"
                  data-testid="custom-rera-builtup-input"
                  type="number"
                  min={400}
                  max={5200}
                  step={25}
                  suffix="sq ft"
                  value={linked.targetBuiltUpSqft}
                  onChange={(e) => {
                    const next = convertReraMetricsFromBuiltUp(Number(e.target.value) || 950, cfg.loadingFactorPct);
                    updateCfg({ targetCarpetAreaSqft: next.targetCarpetAreaSqft });
                  }}
                  helperText="Planning estimate. Use individual mode to require a specific value."
                />
                <ArgonInput
                  label="Super Built-Up / Flat"
                  data-testid="custom-rera-sba-input"
                  type="number"
                  min={450}
                  max={6500}
                  step={25}
                  suffix="sq ft"
                  value={linked.targetSuperBuiltUpSqft}
                  onChange={(e) => {
                    const next = convertReraMetricsFromSuperBuiltUp(Number(e.target.value) || 1200, cfg.loadingFactorPct);
                    updateCfg({ targetCarpetAreaSqft: next.targetCarpetAreaSqft });
                  }}
                  helperText={`Estimate at ${linked.loadingFactorPct}% loading`}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 items-end">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold text-argon-text">
                    <span>Loading Factor</span>
                    <span className="font-mono text-argon-btn">{linked.loadingFactorPct}%</span>
                  </div>
                  <input
                    data-testid="custom-rera-loading-slider"
                    type="range"
                    min={18}
                    max={45}
                    step={1}
                    value={linked.loadingFactorPct}
                    onChange={(e) => updateCfg({ loadingFactorPct: clampLoadingPct(Number(e.target.value)) })}
                    className="w-full accent-amber-500"
                  />
                  <p className="text-[11px] text-argon-muted">Lobby, corridor, stair &amp; lift share (18–45%)</p>
                </div>

                <ArgonInput
                  label="Permissible FSI / FAR"
                  type="number"
                  min={0.5}
                  max={8}
                  step={0.1}
                  value={cfg.permissibleFsi ?? 2.5}
                  onChange={(e) => updateCfg({ permissibleFsi: Math.max(0.5, Number(e.target.value) || 2.5) })}
                  helperText={`Projected FSI: ${program.projectedConsumedFsi.toFixed(2)}`}
                />

                <ArgonInput
                  label="Max Ground Coverage"
                  type="number"
                  min={20}
                  max={75}
                  step={1}
                  suffix="%"
                  value={cfg.maxGroundCoveragePct ?? 45}
                  onChange={(e) => updateCfg({ maxGroundCoveragePct: Math.max(20, Math.min(75, Number(e.target.value) || 45)) })}
                  helperText={`Projected Cov: ${program.projectedGroundCoveragePct.toFixed(1)}%`}
                />
              </div>

              <div
                className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
                  program.warnings.length === 0
                    ? 'bg-emerald-950/20 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-950/20 border-amber-500/40 text-amber-700 dark:text-amber-300'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {program.warnings.length === 0 ? (
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {program.warnings.length === 0
                      ? `RERA Program Feasible · Floor Total ~${Math.round(program.floorTotalBuiltUpSqm)} m² · Total ~${Math.round(program.totalBuildingBuiltUpSqm)} m²`
                      : program.warnings[0]}
                  </span>
                </div>
                <span className="font-mono text-[11px]">
                  Efficiency ~{Math.round((linked.targetCarpetAreaSqft / linked.targetSuperBuiltUpSqft) * 100)}%
                </span>
              </div>
            </div>
          );
        })()}
      </ArgonCard>

      {showPlotEditor && <PlotEditorModal
        isOpen={showPlotEditor}
        initialParcel={wizard.parcel}
        initialWidthM={wizard.plotWidthM}
        initialDepthM={wizard.plotDepthM}
        initialSetbacksM={{
          front: setbacksMm.front / 1000,
          rear: setbacksMm.rear / 1000,
          left: setbacksMm.left / 1000,
          right: setbacksMm.right / 1000,
        }}
        onClose={() => setShowPlotEditor(false)}
        onApply={(parcel, derived) => {
          updateWizard({
            parcel,
            ...(parcel ? { plotWidthM: Number(derived.widthM.toFixed(3)), plotDepthM: Number(derived.depthM.toFixed(3)) } : {}),
          });
        }}
      />}
    </div>
  );
};
