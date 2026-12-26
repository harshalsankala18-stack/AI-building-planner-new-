import React, { useMemo, useRef, useState } from 'react';
import {
  DEFAULT_RECOVERY_LOCKS,
  type Building,
  type MultiSheetApartmentConfig,
  type RecoveryAlternative,
  type RecoveryLockOptions,
  type RecoverySearchResult,
} from '@ai-floor-planner/core';
import { DraftFloor } from './ApartmentAreaReport';

export interface DiagnosticRecoveryContext {
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly udcprReport?: unknown;
  readonly validationReport?: unknown;
  readonly projectStatus?: unknown;
  readonly requestConfig?: MultiSheetApartmentConfig;
}

interface VerifiedFixRecoveryPanelProps {
  readonly diagnostic: Building;
  readonly context?: DiagnosticRecoveryContext | null;
  readonly onApplyAlternative: (alt: RecoveryAlternative) => void;
}

const LOCK_CONTROLS: ReadonlyArray<{
  key: keyof RecoveryLockOptions;
  label: string;
  lockedMeaning: string;
}> = [
  { key: 'lockShape', label: 'Building shape', lockedMeaning: 'Keep selected massing shape' },
  { key: 'lockPlotSize', label: 'Plot dimensions', lockedMeaning: 'Keep exact site width/depth' },
  { key: 'lockFlatsPerFloor', label: 'Flats per floor', lockedMeaning: 'Keep apartment count' },
  { key: 'lockBhkMix', label: 'BHK mix', lockedMeaning: 'Keep 2BHK/3BHK mix' },
  { key: 'lockExactAreas', label: 'Area targets', lockedMeaning: 'Preserve exact carpet targets' },
  { key: 'lockUtilityBalconies', label: 'Utility balconies', lockedMeaning: 'Keep utility balconies' },
  { key: 'lockSeparateDining', label: 'Separate dining', lockedMeaning: 'Uncheck to test combined living + dining' },
  { key: 'lockBalconyGeometry', label: 'Balcony geometry', lockedMeaning: 'Uncheck to test straight balconies' },
  { key: 'lockParkingMode', label: 'Parking mode', lockedMeaning: 'Uncheck to test stilt + surface' },
];

export const VerifiedFixRecoveryPanel: React.FC<VerifiedFixRecoveryPanelProps> = ({
  diagnostic,
  context,
  onApplyAlternative,
}) => {
  const [locks, setLocks] = useState<RecoveryLockOptions>(DEFAULT_RECOVERY_LOCKS);
  const [searching, setSearching] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [result, setResult] = useState<RecoverySearchResult | null>(null);
  const [searchError, setSearchError] = useState<string>('');
  const [showLocks, setShowLocks] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [approvedChangedIds, setApprovedChangedIds] = useState<Record<string, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);
  const [exhausted, setExhausted] = useState<string[]>([]);
  const searchKey = JSON.stringify(locks);
  const repeatSearch = exhausted.includes(searchKey);
  // The solver has explicit variants only for these four inputs. A checkbox
  // must actually change the search before we let it re-enable the button.
  const canVary = (key: keyof RecoveryLockOptions) => {
    const config = context?.requestConfig;
    if (!config) return false;
    if (key === 'lockPlotSize') return true;
    if (key === 'lockSeparateDining') return config.includeSeparateDining !== false;
    if (key === 'lockBalconyGeometry') return !!config.balconyGeometry && config.balconyGeometry !== 'straight';
    if (key === 'lockParkingMode') return config.parkingMode === 'STILT_ONLY';
    return false;
  };
  React.useEffect(() => () => abortRef.current?.abort(), []);

  const summaryIssues = useMemo(() => {
    const out: Array<{ title: string; detail: string; kind: 'OPENING' | 'HEIGHT' | 'GEO' | 'OTHER' }> = [];
    const heightErrors = diagnostic.metadata?.heightAudit?.errors ?? [];
    const refugeDoors = heightErrors.filter(e => /floor_refuge_\d+::door_refuge_\d+/.test(e));
    if (refugeDoors.length) {
      const levels = [...new Set(refugeDoors.map(e => Number(/floor_refuge_(\d+)/.exec(e)![1])))].sort((a,b) => a-b);
      out.push({
        title: `Check the supporting wall and clearance for refuge access on ${levels.length > 1 ? 'floors' : 'floor'} ${levels.join(', ')}.`,
        detail: refugeDoors.join(' | '),
        kind: 'HEIGHT',
      });
    }
    for (const err of heightErrors) {
      if (refugeDoors.includes(err)) continue;
      const level = /floor_\w*?(\d+)::/.exec(err);
      out.push({
        title: `Check the wall and opening clearance${level ? ' on floor ' + Number(level[1]) : ''}.`,
        detail: err,
        kind: 'HEIGHT',
      });
    }
    const rules = (context?.udcprReport as { rulesChecked?: Array<Record<string, unknown>> } | undefined)?.rulesChecked;
    if (Array.isArray(rules)) {
      for (const r of rules) {
        if (r?.status !== 'VIOLATION') continue;
        const desc = String(r.description ?? 'Regulatory violation');
        const actual = typeof r.actual === 'number' ? r.actual.toFixed(2) : undefined;
        const req = typeof r.required === 'number' ? r.required.toFixed(2) : undefined;
        out.push({
          title: desc.replace(/^Actual exterior\/balcony\/shaft window openings:\s*/i, 'Missing window area: '),
          detail: `${String(r.id ?? '')}${actual && req ? ` (${actual} / ${req} ${String(r.unit ?? '')})` : ''}`,
          kind: 'OPENING',
        });
      }
    }
    const valErrors = (context?.validationReport as { errors?: Array<{ code?: string; message?: string }> } | undefined)?.errors;
    if (Array.isArray(valErrors) && valErrors.length > 0) {
      out.push({
        title: `${valErrors.length} geometry validation finding(s)`,
        detail: valErrors.slice(0, 3).map((e) => `${e.code ?? 'ERR'}: ${e.message ?? ''}`).join(' | '),
        kind: 'GEO',
      });
    }
    if (out.length === 0 && context?.errorMessage) {
      out.push({
        title: context.errorMessage,
        detail: context.errorCode ?? 'PLAN_QUALITY_ERROR',
        kind: 'OTHER',
      });
    }
    return out;
  }, [diagnostic, context]);

  const handleFindFixes = async () => {
    if (repeatSearch || abortRef.current || applyingId) return;
    const config = context?.requestConfig;
    if (!config) {
      setSearchError('Original generation brief unavailable; click Edit brief to adjust and retry.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setSearching(true);
    setSearchError('');
    setResult(null);
    setPreviewId(null);
    setApprovedChangedIds({});
    try {
      const response = await fetch('/api/v1/projects/find-fixes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config,
          seed: config.generationSeed ?? 1,
          rejectedTopologyHashes: config.rejectedTopologyHashes ?? [],
          // Once the default search was exhausted, spend the new budget on
          // the options that the user just allowed instead of rerunning seeds.
          locks: exhausted.includes(JSON.stringify(DEFAULT_RECOVERY_LOCKS))
            ? { ...locks, allowSeedRetry: false, allowOrientationVariants: false }
            : locks,
          maxCandidates: 6,
          deadlineMs: 45_000,
          failedContext: {
            errorCode: context?.errorCode,
            errorMessage: context?.errorMessage,
          },
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const err = await response.json().catch(() => null);
        throw new Error(err?.error?.message || `Recovery search returned HTTP ${response.status}.`);
      }
      const data = (await response.json()) as RecoverySearchResult;
      if (!controller.signal.aborted) {
        setResult(data);
        if (data.status === 'NO_VERIFIED_FIX_FOUND' && data.searchedCandidates > 0 &&
          data.duplicateTopologiesSkipped === data.searchedCandidates && !data.alternatives.length) {
          setExhausted(prev => [...prev, searchKey]);
          setShowLocks(true);
        }
        if (data.alternatives.length > 0) setPreviewId(data.alternatives[0]!.id);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      setSearchError(error instanceof Error ? error.message : String(error));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setSearching(false);
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setSearching(false);
  };

  const handleApply = async (alt: RecoveryAlternative) => {
    const hasNonSeedChange = alt.changedParameters.some((c) => c.field !== 'generationSeed');
    if (hasNonSeedChange && !approvedChangedIds[alt.id]) {
      setSearchError('Explicitly approve the disclosed requirement changes before applying this alternative.');
      return;
    }
    if (!alt.verifiedPass || alt.gateFailures.length > 0 || applyingId) return;
    const baseConfig = context?.requestConfig;
    if (!baseConfig || !result?.sourceRequestFingerprint) {
      setSearchError('Missing original request fingerprint; run Find Verified Fixes again.');
      return;
    }
    setApplyingId(alt.id);
    setSearchError('');
    try {
      const idempotencyKey = `apply:${result.sourceRequestFingerprint.slice(0, 12)}:${alt.geometryHash.slice(0, 16)}`;
      const response = await fetch('/api/v1/projects/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseConfig,
          baseSeed: baseConfig.generationSeed ?? 1,
          candidateConfig: alt.config,
          candidateSeed: alt.config.generationSeed ?? baseConfig.generationSeed ?? 1,
          sourceProjectId: result.sourceProjectId ?? baseConfig.projectId,
          sourceRevision: result.sourceRevision,
          expectedRequestFingerprint: result.sourceRequestFingerprint,
          expectedGeometryHash: alt.geometryHash,
          locks: result.locked,
          idempotencyKey,
          acknowledgeChangedRequirements: hasNonSeedChange ? Boolean(approvedChangedIds[alt.id]) : true,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.applied || !payload?.building) {
        const msg = payload?.error?.message || `Server rejected apply (HTTP ${response.status}).`;
        setSearchError(msg);
        return;
      }
      onApplyAlternative({
        ...alt,
        building: payload.building as Building,
        geometryHash: String(payload.geometryHash ?? alt.geometryHash),
        projectStatus: payload.projectStatus ?? alt.projectStatus,
        validationReport: payload.validationReport ?? alt.validationReport,
        udcprReport: payload.udcprReport ?? alt.udcprReport,
        areaAssessment: payload.areaAssessment ?? alt.areaAssessment,
      });
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : String(error));
    } finally {
      setApplyingId(null);
    }
  };

  const selectedAlt = result?.alternatives.find((a) => a.id === previewId) ?? null;

  return (
    <div className="mx-4 my-3 rounded-xl border border-slate-700/80 bg-slate-950/60 p-3 text-slate-100">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-amber-200">Automatic verified recovery</h3>
          <p className="text-xs text-slate-400">
            Searches bounded deterministic alternatives and verifies every candidate through the real checks. Nothing is applied without your selection.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLocks((v) => !v)}
            className="rounded-md border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            {showLocks ? 'Hide locks' : 'Keep fixed…'}
          </button>
          {searching ? (
            <button
              type="button"
              onClick={handleCancel}
              className="rounded-md border border-red-500/60 bg-red-900/40 px-3 py-1.5 text-xs font-medium text-red-200 hover:bg-red-900/60"
            >
              Cancel search
            </button>
          ) : (
            <button
              type="button"
              data-testid="find-verified-fixes-btn"
              onClick={() => void handleFindFixes()}
              disabled={repeatSearch || !!applyingId || !context?.requestConfig}
              className="rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              FIND VERIFIED FIXES
            </button>
          )}
        </div>
      </div>

      {repeatSearch && (
        <p role="status" className="mt-2 text-sm text-amber-200">
          These settings produced the same layout each time. Use Edit brief or allow a different option below to search again. Your original requirements are unchanged.
        </p>
      )}
      {summaryIssues.length > 0 && (
        <div className="mt-2 rounded-lg border border-red-500/30 bg-red-950/30 p-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-red-200">
              {summaryIssues.length} blocking check(s) found
            </span>
            <button
              type="button"
              onClick={() => setShowTech((v) => !v)}
              className="text-[11px] text-slate-300 underline hover:text-white"
            >
              {showTech ? 'Hide technical details' : 'Show technical details'}
            </button>
          </div>
          <ul className="mt-1 space-y-1 text-xs text-slate-200">
            {summaryIssues.slice(0, 6).map((item, idx) => (
              <li key={idx}>
                <span>• {item.title}</span>
                {showTech && (
                  <span className="ml-2 font-mono text-[11px] text-slate-400">{item.detail}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {showLocks && (
        <div className="mt-2 grid grid-cols-1 gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 p-2.5 sm:grid-cols-3">
          {LOCK_CONTROLS.map((ctrl) => (
            <label key={ctrl.key} className="flex items-start gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={Boolean(locks[ctrl.key])}
                disabled={searching || !!applyingId || !canVary(ctrl.key)}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setLocks(prev => ({ ...prev, [ctrl.key]: checked }));
                  setResult(null);
                  setPreviewId(null);
                  setApprovedChangedIds({});
                  setSearchError('');
                }}
                className="mt-0.5 rounded border-slate-500 bg-slate-800"
              />
              <span>
                <span className="font-medium text-white">{ctrl.label}</span>
                <span className="block text-[10px] text-slate-400">{canVary(ctrl.key) ? ctrl.lockedMeaning : 'Fixed here. Change in Edit brief.'}</span>
              </span>
            </label>
          ))}
        </div>
      )}

      {searching && (
        <p className="mt-2 text-xs text-emerald-300">
          Testing deterministic candidates through full geometry, height, and ventilation checks…
        </p>
      )}

      {searchError && (
        <p className="mt-2 text-xs text-red-300">{searchError}</p>
      )}

      {result && (
        <div className="mt-3 space-y-2" data-testid="verified-fixes-results">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className={result.status === 'FOUND_VERIFIED_FIXES' ? 'font-semibold text-emerald-300' : 'font-semibold text-amber-300'}>
              {(!repeatSearch || showTech) && result.stopReason}
            </span>
            <span className="text-slate-400">
              Checked {result.searchedCandidates} candidate(s) · {result.duplicateTopologiesSkipped} duplicate(s) skipped · {(result.elapsedMs / 1000).toFixed(1)}s
            </span>
          </div>

          {result.alternatives.length > 0 && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {result.alternatives.map((alt) => {
                const isSelected = alt.id === previewId;
                const canApply =
                  alt.verifiedPass &&
                  alt.gateFailures.length === 0 &&
                  alt.geometryIssueCount === 0 &&
                  alt.regulatoryViolationCount === 0 &&
                  alt.heightErrorCount === 0 &&
                  alt.ventilationStatus !== 'FAIL' &&
                  alt.ventilationStatus !== 'STALE' &&
                  alt.validationIsValid === true &&
                  alt.verticalFailingCrossings === 0;
                const ventUnverified = alt.ventilationStatus !== 'PASS';
                const badgeLabel = canApply
                  ? ventUnverified
                    ? 'CONDITIONAL · VENT REVIEW'
                    : 'VERIFIED FIX · REVIEW REQ.'
                  : alt.classification === 'DIAGNOSTIC_CANDIDATE'
                    ? 'DIAGNOSTIC ONLY'
                    : `BLOCKED (${alt.gateFailures.length || alt.hardFailuresRemaining})`;
                return (
                  <div
                    key={alt.id}
                    data-testid={`recovery-alt-${alt.rank}`}
                    className={`rounded-lg border p-2.5 text-xs ${
                      isSelected
                        ? canApply
                          ? ventUnverified
                            ? 'border-amber-400 bg-slate-800/90'
                            : 'border-emerald-400 bg-slate-800/90'
                          : 'border-amber-400 bg-slate-800/90'
                        : 'border-slate-700 bg-slate-900/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <span className="font-semibold text-white">#{alt.rank} {alt.label}</span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          canApply
                            ? ventUnverified
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-red-500/20 text-red-200'
                        }`}
                      >
                        {badgeLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">{alt.summary}</p>
                    <p className="mt-1 text-[10px] text-amber-200/90">
                      Changed: {alt.changedParameters.map((c) => `${c.field}: ${c.from} → ${c.to}`).join(', ')}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-slate-300">
                      <span>Score: {alt.qualityScore ?? '—'}/100</span>
                      <span>Reg viols: {alt.regulatoryViolationCount}</span>
                      <span className={alt.geometryIssueCount > 0 ? 'font-semibold text-red-300' : ''}>
                        Geo: {alt.geometryIssueCount}
                      </span>
                      <span className={alt.ventilationStatus !== 'PASS' ? 'font-semibold text-red-300' : ''}>
                        Vent: {alt.ventilationStatus}
                      </span>
                      <span className={alt.verticalFailingCrossings > 0 ? 'font-semibold text-red-300' : ''}>
                        Shafts: {alt.verticalFailingCrossings}
                      </span>
                      <span>Height: {alt.heightErrorCount}</span>
                      <span>Delivery: {alt.deliveryStatus}</span>
                    </div>
                    {alt.gateFailures.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 rounded border border-red-500/30 bg-red-950/30 p-1.5 text-[10px] text-red-200">
                        {alt.gateFailures.slice(0, 3).map((reason, idx) => (
                          <li key={idx}>• {reason}</li>
                        ))}
                      </ul>
                    )}
                    {canApply && alt.incompleteChecks.length > 0 && (
                      <p className="mt-1 text-[10px] text-amber-200/80">
                        Review required: {alt.incompleteChecks.slice(0, 2).join(' ')}
                      </p>
                    )}
                    {canApply && alt.changedParameters.some((c) => c.field !== 'generationSeed') && (
                      <label className="mt-1.5 flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-950/30 p-1.5 text-[10px] text-amber-100">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={Boolean(approvedChangedIds[alt.id])}
                          onChange={(e) =>
                            setApprovedChangedIds((prev) => ({ ...prev, [alt.id]: e.target.checked }))
                          }
                        />
                        <span>
                          I approve changing:{' '}
                          {alt.changedParameters
                            .filter((c) => c.field !== 'generationSeed')
                            .map((c) => `${c.field} (${String(c.from)} → ${String(c.to)})`)
                            .join(', ')}
                        </span>
                      </label>
                    )}
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewId(alt.id)}
                        className="rounded border border-slate-600 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-100 hover:bg-slate-700"
                      >
                        {isSelected ? 'Previewing' : 'Preview'}
                      </button>
                      <button
                        type="button"
                        disabled={
                          !canApply ||
                          applyingId !== null ||
                          (alt.changedParameters.some((c) => c.field !== 'generationSeed') &&
                            !approvedChangedIds[alt.id])
                        }
                        onClick={() => void handleApply(alt)}
                        className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {applyingId === alt.id ? 'Verifying…' : 'Apply'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {selectedAlt && (
            <div className="rounded-lg border border-slate-700 bg-slate-900/70 p-2">
              <div className="mb-1 flex items-center justify-between text-[11px] text-slate-300">
                <span>Read-only preview: <strong className="text-white">{selectedAlt.label}</strong></span>
                <button
                  type="button"
                  onClick={() => setPreviewId(null)}
                  className="text-slate-400 hover:text-white"
                >
                  Return to draft
                </button>
              </div>
              <DraftFloor building={selectedAlt.building} />
            </div>
          )}

          <p className="text-[10px] text-slate-400">{result.disclaimer}</p>
        </div>
      )}
    </div>
  );
};
