import { apartmentInputs } from '../../../services/flat-areas';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FloorCapacity } from './FloorCapacity';
import { createArgonRequest } from '../../../services/argon-request';
import type { SizingStrategy, SpaceUsePreference, UtilizationCandidateSummary } from '@ai-floor-planner/core';
import { Home, Layers, Check, AlertTriangle, AlertCircle } from 'lucide-react';
import { useStudioStore, type BhkType } from '../../../stores/useStudioStore';
import {
  ArgonCard,
  ArgonBadge,
  ArgonCounter,
} from '../ui';

export const Stage3FlatsAndBhkMix: React.FC<{ areaError?: string }> = ({ areaError }) => {
  const {
    wizard,
    updateWizard, setFlatsPerFloor,
    setBhkCount,
    setBhkCarpetArea,
    getProjectSetupWizardData,
    totalSelectedFlats,
    isBhkMixValid,
    remainingFlatsToAssign,
  } = useStudioStore();
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recStaleNotice, setRecStaleNotice] = useState(false);
  const [recItems, setRecItems] = useState<readonly UtilizationCandidateSummary[]>([]);
  const [recScreened, setRecScreened] = useState<ReadonlyArray<{ flatsPerFloor: number; reason: string }>>([]);
  const recReqSeqRef = useRef(0);
  const lastLoadedKeyRef = useRef<string | null>(null);
  const activeReqKeyRef = useRef<string | null>(null);
  const currentKeyRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);

  const recInputsKey = useMemo(
    () =>
      JSON.stringify({
        plotWidthM: wizard.plotWidthM,
        plotDepthM: wizard.plotDepthM,
        roadWidthM: wizard.roadWidthM,
        roadFacing: wizard.roadFacing,
        frontSetbackM: wizard.frontSetbackM,
        rearSetbackM: wizard.rearSetbackM,
        sideSetbackM: wizard.sideSetbackM,
        leftSetbackM: wizard.leftSetbackM,
        rightSetbackM: wizard.rightSetbackM,
        buildingShape: wizard.buildingShape,
        floorsCount: wizard.floorsCount,
        hasStiltParking: wizard.hasStiltParking,
        flatsPerFloor: wizard.flatsPerFloor,
        bhkCounts: wizard.bhkCounts,
        bhkCarpetAreas: wizard.bhkCarpetAreas,
        targetsByFlat: wizard.targetsByFlat,
        areaMode: wizard.areaMode,
        customAreaConfig: wizard.customAreaConfig,
        sizingStrategy: wizard.sizingStrategy,
        sizingTolerancePct: wizard.sizingTolerancePct,
        spaceUsePreference: wizard.spaceUsePreference,
        includeUtilityBalcony: wizard.includeUtilityBalcony,
        includeSeparateDining: wizard.includeSeparateDining,
        balconyGeometry: wizard.balconyGeometry,
        interFlatOtsMode: wizard.interFlatOtsMode,
        flatOrientationMode: wizard.flatOrientationMode,
        authorityType: wizard.authorityType,
        congestionZone: wizard.congestionZone,
        staircaseStyleId: wizard.staircaseStyleId,
        parkingConfig: wizard.parkingConfig,
        efficiency: wizard.efficiency,
      }),
    [wizard],
  );
  currentKeyRef.current = recInputsKey;

  // Immediately invalidate stale OR in-flight recommendations whenever ANY material input changes.
  useEffect(() => {
    const trackedKey = activeReqKeyRef.current ?? lastLoadedKeyRef.current;
    if (trackedKey !== null && trackedKey !== recInputsKey) {
      recReqSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      activeReqKeyRef.current = null;
      lastLoadedKeyRef.current = null;
      setRecLoading(false);
      setRecItems([]);
      setRecScreened([]);
      setRecError(null);
      setRecStaleNotice(true);
    }
  }, [recInputsKey]);

  // Cancel any pending recommendation request on unmount.
  useEffect(() => () => {
    recReqSeqRef.current += 1;
    abortControllerRef.current?.abort();
  }, []);

  const runRecommendCapacity = async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const seq = ++recReqSeqRef.current;
    const reqKey = recInputsKey;
    activeReqKeyRef.current = reqKey;
    lastLoadedKeyRef.current = null;
    setRecLoading(true);
    setRecError(null);
    setRecItems([]);
    setRecScreened([]);
    setRecStaleNotice(false);
    try {
      const baseConfig = createArgonRequest(getProjectSetupWizardData());
      const res = await fetch('/api/v1/projects/recommend-capacity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          baseConfig,
          spaceUsePreference: wizard.spaceUsePreference ?? 'balanced',
        }),
      });
      const json = await res.json();
      // Discard out-of-order or stale responses if inputs changed while pending.
      if (seq !== recReqSeqRef.current || reqKey !== currentKeyRef.current) return;
      activeReqKeyRef.current = null;
      if (!res.ok) {
        setRecItems([]);
        setRecScreened([]);
        setRecError(json?.error?.message ?? `Recommendation request failed (HTTP ${res.status}).`);
        return;
      }
      lastLoadedKeyRef.current = reqKey;
      setRecItems(Array.isArray(json?.recommendations) ? json.recommendations : []);
      setRecScreened(Array.isArray(json?.screenedOut) ? json.screenedOut : []);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq !== recReqSeqRef.current || reqKey !== currentKeyRef.current) return;
      activeReqKeyRef.current = null;
      setRecError(err instanceof Error ? err.message : 'Unable to reach capacity recommendation endpoint.');
    } finally {
      if (seq === recReqSeqRef.current && reqKey === currentKeyRef.current) {
        abortControllerRef.current = null;
        setRecLoading(false);
      }
    }
  };

  const strategies: Array<{
    count: 1 | 2 | 3 | 4 | 5 | 6;
    title: string;
    description: string;
    tag: string;
  }> = [
    {
      count: 1, title: 'Single flat', description: 'One residence on each typical floor.', tag: '1 Unit/Floor',
    },
    {
      count: 2,
      title: 'Double Flat Layout',
      description: '2 Luxury Through-Plate Flats flanking a central circulation core.',
      tag: '2 Units/Floor',
    },
    {
      count: 3,
      title: 'Triple Flat Layout',
      description: '3 Units around central core (1 full-depth wing + 2 corner suites).',
      tag: '3 Units/Floor',
    },
    {
      count: 4,
      title: 'Quad Flat Layout',
      description: '4 Quadrant Flats with corner cross-ventilation and central core spine.',
      tag: '4 Units/Floor',
    },
    { count: 5, title: 'Five flats', description: 'Five residences sharing a floor.', tag: '5 Units/Floor' },
    { count: 6, title: 'Six Flat Layout', description: 'Two apartments per wing around a shared central lobby.', tag: '6 Units/Floor' },
  ];

  const bhkTypes: Array<{
    type: BhkType;
    label: string;
    sublabel: string;
    defaultCarpet: number;
  }> = [
    { type: '1BHK', label: '1 BHK Suite', sublabel: 'Master Bed, 1 Bath, Living, Kitchen & Balcony', defaultCarpet: 550 },
    { type: '2BHK', label: '2 BHK Regular', sublabel: 'Master Suite + Bed 2, 2 Baths, Living, Kitchen & Utility', defaultCarpet: 850 },
    { type: '3BHK', label: '3 BHK Luxury', sublabel: 'Master Suite + 2 Beds, 3 Baths, Living, Dining & 2 Balconies', defaultCarpet: 1250 },
    { type: '4BHK', label: '4 BHK Grand', sublabel: '4 En-suite Bedrooms, Powder Bath, Dining, Staff & Balconies', defaultCarpet: 1800 },
  ];

  return (
    <div className="space-y-6 animate-fadeIn">
      <FloorCapacity />
      {/* Sizing Strategy & Capacity Recommendations (Batch 01.8) */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-argon-border/70">
          <div>
            <h3 className="text-sm font-bold text-argon-text">Sizing Strategy &amp; Recommendations</h3>
            <p className="text-xs text-argon-muted mt-0.5">
              Choose exact carpet targets, a controlled tolerance range, or maximum measured utilization. Recommendations never auto-apply.
            </p>
          </div>
          <button
            type="button"
            disabled={!isBhkMixValid || recLoading}
            onClick={() => { void runRecommendCapacity(); }}
            className="rounded-lg bg-argon-btn px-3 py-1.5 text-xs font-semibold text-argon-card disabled:opacity-50"
          >
            {recLoading ? 'Checking options...' : 'Recommend Flats Per Floor'}
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="text-argon-muted">
            Sizing Strategy
            <select
              aria-label="Sizing strategy"
              className="mt-1 w-full rounded-lg border border-argon-border bg-argon-surface p-2 text-argon-text"
              value={wizard.sizingStrategy ?? ''}
              onChange={(e) => {
                const val = (e.target.value || undefined) as SizingStrategy | undefined;
                updateWizard({
                  sizingStrategy: val,
                  ...(val === 'exact_carpet' ? { areaMode: 'specified_unit_areas', sizingTolerancePct: 0 } : {}),
                  ...(val === 'optimized_range' && wizard.sizingTolerancePct === undefined ? { sizingTolerancePct: 5 } : {}),
                });
              }}
            >
              <option value="">Default (follows Area Mode)</option>
              <option value="exact_carpet">Exact Carpet (0% tolerance)</option>
              <option value="optimized_range">Optimized Range (±%)</option>
              <option value="max_utilization">Max Utilization (measured)</option>
            </select>
          </label>
          {wizard.sizingStrategy === 'optimized_range' && (
            <label className="text-argon-muted">
              Allowed Tolerance (%)
              <select
                aria-label="Sizing tolerance percent"
                className="mt-1 w-full rounded-lg border border-argon-border bg-argon-surface p-2 text-argon-text"
                value={wizard.sizingTolerancePct ?? 5}
                onChange={(e) => updateWizard({ sizingTolerancePct: Number(e.target.value) })}
              >
                <option value={0}>0% (Exact rational match)</option>
                <option value={2}>±2%</option>
                <option value={5}>±5%</option>
                <option value={10}>±10%</option>
              </select>
            </label>
          )}
          <label className="text-argon-muted">
            Design Preference
            <select
              aria-label="Design preference"
              className="mt-1 w-full rounded-lg border border-argon-border bg-argon-surface p-2 text-argon-text"
              value={wizard.spaceUsePreference ?? 'balanced'}
              onChange={(e) => updateWizard({ spaceUsePreference: e.target.value as SpaceUsePreference })}
            >
              <option value="balanced">Balanced</option>
              <option value="max_usable">Max Usable Carpet</option>
              <option value="courtyard_daylight">Courtyard &amp; Daylight</option>
              <option value="architectural_massing">Architectural Massing</option>
            </select>
          </label>
        </div>
        {recStaleNotice && (
          <p role="status" className="rounded-lg border border-amber-400/50 bg-amber-400/10 p-2.5 text-xs text-amber-700 dark:text-amber-300">
            Inputs changed — previous recommendations were cleared. Click &ldquo;Recommend Flats Per Floor&rdquo; to recompute.
          </p>
        )}
        {recError && (
          <p role="alert" className="rounded-lg border border-rose-400/50 bg-rose-400/10 p-2.5 text-xs text-rose-500">
            {recError}
          </p>
        )}
        {(recItems.length > 0 || recScreened.length > 0) && (
          <div className="space-y-2 pt-1 text-xs">
            {recItems.map((item) => {
              const eligibleStatus =
                item.eligibilityStatus ??
                (item.overallEligible
                  ? 'ELIGIBLE'
                  : item.sizingPassed && item.serviceContinuityOk && item.geometryIssueCount === 0 && item.ventilationStatus === 'PASS'
                    ? 'ELIGIBLE'
                    : item.sizingPassed && item.serviceContinuityOk && item.geometryIssueCount === 0 && item.ventilationStatus === 'NOT_VERIFIED'
                      ? 'CONDITIONAL_UNVERIFIED'
                      : 'BLOCKED');
              const blockedReason =
                item.generationSucceeded === false
                  ? `HTTP ${item.generationHttpStatus ?? 422}`
                  : item.ventilationStatus === 'FAIL'
                    ? 'Vent Fail'
                    : item.geometryIssueCount > 0
                      ? `${item.geometryIssueCount} geo`
                      : !item.serviceContinuityOk
                        ? 'Stack unresolved'
                        : !item.sizingPassed
                          ? 'Sizing unmet'
                          : 'Review';
              return (
              <div key={item.id} className="rounded-lg border border-argon-border bg-argon-surface/50 p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-semibold text-argon-text flex items-center gap-2">
                    <span>{item.label}</span>
                    {eligibleStatus === 'ELIGIBLE' ? (
                      <ArgonBadge variant="pass" size="sm">Valid</ArgonBadge>
                    ) : eligibleStatus === 'CONDITIONAL_UNVERIFIED' ? (
                      <ArgonBadge variant="warn" size="sm">Conditional · Vent Unverified</ArgonBadge>
                    ) : (
                      <ArgonBadge variant="error" size="sm">Blocked ({blockedReason})</ArgonBadge>
                    )}
                    {item.requiresApproval && (
                      <ArgonBadge variant="accent" size="sm">Approval Required</ArgonBadge>
                    )}
                  </div>
                  <p className="text-argon-muted">
                    Carpet: {item.totalCarpetSqFt.toFixed(1)} sq ft · Built-up:{' '}
                    {item.totalBuiltUpSqFt !== null ? `${item.totalBuiltUpSqFt.toFixed(1)} sq ft` : 'Unmeasured'} · Super:{' '}
                    {item.totalSuperBuiltUpSqFt !== null ? `${item.totalSuperBuiltUpSqFt.toFixed(1)} sq ft` : 'Unmeasured'} · Loading:{' '}
                    {item.loadingPct !== null ? `${item.loadingPct.toFixed(1)}%` : 'Unmeasured'} · Vent: {item.ventilationStatus}
                  </p>
                </div>
              </div>
              );
            })}
            {recScreened.map((s) => (
              <p key={s.flatsPerFloor} className="text-argon-muted">
                {s.flatsPerFloor} flats/floor screened out: {s.reason}
              </p>
            ))}
          </div>
        )}
      </ArgonCard>
      {/* Typology Layout Strategy */}
      <ArgonCard className="space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-argon-border/70">
          <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
            <Layers className="w-4 h-4 text-argon-btn" />
            <span>Flats Per Typical Floor Strategy</span>
          </h3>
          <ArgonBadge variant="leather" size="sm">
            Floor Partition
          </ArgonBadge>
        </div>

        <p className="text-xs text-argon-muted leading-relaxed">
          Select the canonical spatial slicing macro-structure for the residential floor plates.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-1">
          {strategies.map((strat) => {
            const isSelected = wizard.flatsPerFloor === strat.count;
            return (
              <button
                key={strat.count}
                type="button"
                onClick={() => setFlatsPerFloor(strat.count)}
                className={`p-4 rounded-xl border text-left transition-all relative ${
                  isSelected
                    ? 'bg-argon-card border-argon-btn shadow-sm ring-1 ring-argon-btn/30 scale-[1.01]'
                    : 'bg-argon-surface/40 border-argon-border hover:bg-argon-surface/80 text-argon-muted'
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="font-mono text-xs font-bold text-argon-btn">
                    {strat.tag}
                  </span>
                  {isSelected && (
                    <span className="w-5 h-5 rounded-full bg-argon-btn text-argon-card flex items-center justify-center">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
                <div className="font-bold text-sm text-argon-text">{strat.title}</div>
                <p className="text-xs text-argon-muted mt-1 leading-relaxed">
                  {strat.description}
                </p>
              </button>
            );
          })}
        </div>
      </ArgonCard>

      {/* BHK Per-Unit Selectors */}
      <ArgonCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between pb-3 border-b border-argon-border/70 gap-2">
          <div>
            <h3 className="text-sm font-bold text-argon-text flex items-center gap-2">
              <Home className="w-4 h-4 text-argon-accent" />
              <span>BHK Mix Allocation Matrix</span>
            </h3>
            <p className="text-xs text-argon-muted mt-0.5">
              Specify the unit distribution to perfectly match the {wizard.flatsPerFloor} flats on each typical floor plate.
            </p>
          </div>

          <div>
            {isBhkMixValid ? (
              <ArgonBadge variant="pass" size="md" icon={<Check className="w-3.5 h-3.5" />}>
                {totalSelectedFlats} / {wizard.flatsPerFloor} Flats Balanced
              </ArgonBadge>
            ) : totalSelectedFlats < wizard.flatsPerFloor ? (
              <ArgonBadge
                variant="warn"
                size="md"
                icon={<AlertTriangle className="w-3.5 h-3.5" />}
              >
                {totalSelectedFlats} / {wizard.flatsPerFloor} Allocated ({remainingFlatsToAssign} more needed)
              </ArgonBadge>
            ) : (
              <ArgonBadge
                variant="error"
                size="md"
                icon={<AlertCircle className="w-3.5 h-3.5" />}
              >
                {totalSelectedFlats} / {wizard.flatsPerFloor} Allocated ({Math.abs(remainingFlatsToAssign)} excess)
              </ArgonBadge>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {bhkTypes.map(({ type, label, sublabel, defaultCarpet }) => {
            const count = wizard.bhkCounts[type] ?? 0;
            const carpet = wizard.bhkCarpetAreas[type] ?? defaultCarpet;

            return (
              <div
                key={type}
                className={`p-4 rounded-xl border transition-all ${
                  count > 0
                    ? 'bg-argon-card border-argon-border shadow-2xs'
                    : 'bg-argon-surface/30 border-argon-border/60'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm text-argon-text">{label}</span>
                      {count > 0 && (
                        <ArgonBadge variant="accent" size="sm">
                          {count} {count === 1 ? 'flat' : 'flats'}
                        </ArgonBadge>
                      )}
                    </div>
                    <p className="text-xs text-argon-muted mt-1 leading-relaxed">
                      {sublabel}
                    </p>
                  </div>

                  {/* Stepper Counter */}
                  <ArgonCounter
                    value={count}
                    onChange={(newVal) => setBhkCount(type, newVal, false)}
                    min={0}
                    max={wizard.flatsPerFloor}
                  />
                </div>

                {/* Automatic sizing hint */}
                {count > 0 && wizard.areaMode === 'auto_built_up' && (
                  <div className="mt-3 pt-3 border-t border-argon-border/60 flex items-center justify-between text-xs font-mono">
                    <span className="text-argon-muted">Sizing hint (sq ft)</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step={25}
                        min={350}
                        max={4500}
                        value={carpet}
                        onChange={(e) => setBhkCarpetArea(type, Number(e.target.value))}
                        className="w-24 text-right bg-argon-surface border border-argon-border rounded-lg px-2.5 py-1 text-xs font-mono text-argon-text focus:border-argon-btn focus:outline-none"
                      />
                      <span className="text-argon-muted font-mono">sq ft</span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {(wizard.areaMode === 'specified_unit_areas' || wizard.areaMode === 'custom_rera') && (
          <section className="space-y-3 rounded-xl border border-argon-border p-4">
            <h3 className="font-bold text-argon-text">Floor loading and parking</h3>
            <label className="flex gap-2 items-center text-sm text-argon-text">
              <input type="checkbox" checked={wizard.includeUtilityBalcony ?? true}
                onChange={event => updateWizard({ includeUtilityBalcony: event.target.checked })} />
              Include a utility balcony in each apartment
            </label>
            <label className="flex gap-2 items-center text-sm text-argon-text">
              <input type="checkbox" checked={!!wizard.coordinateStilt}
                onChange={e=>updateWizard({coordinateStilt:e.target.checked})}/>
              Check a provisional frame against stilt parking
            </label>
            {wizard.coordinateStilt && <>
              <p className="text-xs text-argon-muted">For 2–4 flats on a rectangular site with north access and conventional stilt parking. The trial checks marked bays, a sample reverse turn and overhead beams. Structural design and vehicle access need professional review.</p>
              <label className="block text-xs text-argon-muted">Stilt floor-to-floor height (mm)
                <input type="number" min={1} step={1}
                  className="mt-1 block w-full rounded-lg border border-argon-border bg-argon-bg p-2"
                  value={wizard.structuralStiltHeightMm ?? 3150}
                  onChange={e=>updateWizard({structuralStiltHeightMm:Number(e.target.value)})}/>
              </label>
            </>}
            <p className="text-xs text-argon-muted">Loading is the percentage above carpet area including walls, outdoor areas and the common share. Parking minima apply to the whole building, including visitors.</p>
            <div className="grid grid-cols-2 gap-3 text-xs text-argon-muted">
              {(['maxLoadingPct','minimumCars','minimumTwoWheelers'] as const).map((field,i)=>
                <label key={field}>{['Maximum loading (%)','Minimum cars','Minimum two-wheelers'][i]}
                  <input type="number" placeholder="Optional" min={0} step={i ? 1 : 'any'}
                    value={wizard.efficiency?.[field] ?? ''}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2 text-slate-900"
                    onChange={event=>{
                      const value = event.target.value === '' ? undefined : Number(event.target.value);
                      updateWizard({efficiency:{...wizard.efficiency,[field]:value,
                        ...(i===0 && value===undefined ? {loadingPriority:undefined} : {})}});
                    }} />
                </label>)}
              <label>Loading limit
                <select className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2 text-slate-900"
                  value={wizard.efficiency?.loadingPriority ?? 'preferred'} disabled={wizard.efficiency?.maxLoadingPct===undefined}
                  onChange={event=>updateWizard({efficiency:{...wizard.efficiency,loadingPriority:event.target.value==='mandatory'?'mandatory':'preferred'}})}>
                  <option value="preferred">Preferred</option><option value="mandatory">Mandatory</option>
                </select>
              </label>
            </div>
            <label className="block text-xs text-argon-muted">Parking authority group · UDCPR Table 8-C
              <select className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2 text-slate-900"
                value={wizard.parkingFactorCategory ?? ''}
                onChange={event=>updateWizard({parkingFactorCategory:(event.target.value || undefined) as typeof wizard.parkingFactorCategory})}>
                <option value="">Unknown or pending review</option>
                {wizard.authorityType==='MUNICIPAL_COUNCIL' && <>
                  <option value="A_COUNCIL">Class A council</option><option value="BC_COUNCIL">Class B or C council</option>
                </>}
                {wizard.authorityType==='MUNICIPAL_CORPORATION' && <>
                  <option value="PUNE_PCMC_THANE">Pune, Pimpri-Chinchwad or Thane</option>
                  <option value="NAGPUR_NASHIK">Nagpur or Nashik</option><option value="OTHER_MMR">Other MMR corporation</option>
                  <option value="D_CORPORATION">Eligible class D corporation</option>
                  <option value="OTHER_CORPORATION">Other eligible corporation</option>
                </>}
              </select>
            </label>
          </section>
        )}
        {wizard.areaMode === 'specified_unit_areas' && isBhkMixValid && (
          <section data-testid="individual-areas" className="space-y-3 rounded-xl border border-argon-border p-4">
            <h3 className="font-bold text-argon-text">Apartment areas · sq ft</h3>
            <p className="text-xs text-argon-muted">Mandatory values must match exactly on every floor. Leave optional targets blank to measure them only. Flats on the same floor share common area in proportion to built-up area.</p>
            {apartmentInputs(wizard).map(({ type, input }, i) => {
              const id = input.areaId!;
              const change = (patch: Partial<typeof input>) => updateWizard({
                targetsByFlat: { ...wizard.targetsByFlat, [id]: { ...input, ...patch } },
              });
              return <div key={id} className="grid grid-cols-2 gap-3 items-end sm:grid-cols-5">
                <strong className="py-2 text-sm text-argon-text">{String.fromCharCode(65 + i)} · {type}</strong>
                {(['targetCarpetSqFt','targetBuiltUpSqFt','targetSuperBuiltUpSqFt'] as const).map((field, index) =>
                  <label key={field} className="text-xs text-argon-muted">{['Carpet','Built-up','Super built-up'][index]}
                    <input type="number" step="any" min="0" required={index === 0} placeholder={index ? 'Optional' : 'Required'}
                      aria-invalid={areaError?.startsWith(id + '.' + field) || undefined}
                      aria-describedby={areaError?.startsWith(id + '.' + field) ? 'apartment-area-error' : undefined}
                      aria-label={id + ' ' + field} value={input[field] ?? ''}
                      onChange={e => change({ [field]: e.target.value === '' ? undefined : Number(e.target.value) })}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2 text-slate-900 focus:ring-2 focus:ring-amber-600" />
                  </label>)}
                <label className="text-xs text-argon-muted">Priority
                  <select value={input.priority} aria-label={id + ' priority'} onChange={e => change({ priority: e.target.value as typeof input.priority })}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white p-2 text-slate-900 focus:ring-2 focus:ring-amber-600">
                    <option value="mandatory">Mandatory</option><option value="preferred">Preferred</option><option value="flexible">Flexible</option>
                  </select>
                </label>
              </div>;
            })}
          </section>
        )}
        {/* Informational Guidance Alert */}
        {!isBhkMixValid && (
          <div className="p-3.5 bg-argon-warn/10 border border-argon-warn/30 rounded-xl text-xs text-argon-text flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-argon-warn shrink-0" />
            <span>
              {totalSelectedFlats < wizard.flatsPerFloor
                ? `You have allocated ${totalSelectedFlats} of ${wizard.flatsPerFloor} required flats. Use the (+) buttons above to add ${remainingFlatsToAssign} more unit(s).`
                : `You have allocated ${totalSelectedFlats} flats, which exceeds the ${wizard.flatsPerFloor} units allowed by the current layout strategy. Reduce ${Math.abs(remainingFlatsToAssign)} unit(s).`}
            </span>
          </div>
        )}
      </ArgonCard>
    </div>
  );
};
