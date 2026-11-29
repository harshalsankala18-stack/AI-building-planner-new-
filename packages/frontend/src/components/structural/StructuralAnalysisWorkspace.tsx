import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Building } from '@ai-floor-planner/core';
import { MemberDiagramPanel } from './MemberDiagramPanel';
import { ArgonBadge, ArgonButton, ArgonCard } from '../argon/ui';
import { authService } from '../../services/auth-service';

type CheckStatus = 'PASS' | 'WARN' | 'FAIL';

interface ColumnResult {
  id: string;
  tag: string;
  floorIndex: number;
  floorName: string;
  widthMm: number;
  depthMm: number;
  xMm: number;
  yMm: number;
  puKn: number;
  muxKnM: number;
  muyKnM: number;
  dcRatio: number;
  bars: string;
  ties: string;
  steelRatioPct: number;
  governingCase: string;
  status: CheckStatus;
}

interface BeamResult {
  id: string;
  tag: string;
  floorIndex: number;
  floorName: string;
  spanM: number;
  widthMm: number;
  depthMm: number;
  startMm: [number, number];
  endMm: [number, number];
  vuKn: number;
  muKnM: number;
  dcRatio: number;
  topBottomBars: string;
  stirrups: string;
  governingCase: string;
  status: CheckStatus;
}

interface StoryDrift {
  storyIndex: number;
  storyName: string;
  elevationM: number;
  displacementMm: number;
  interStoryDriftMm: number;
  driftRatio: number;
  limit: number;
  seismicWeightKn: number;
  lateralForceKn: number;
  status: CheckStatus;
}

interface FootingResult {
  footingId: string;
  columnTag: string;
  footingType: string;
  lengthM: number;
  widthM: number;
  depthMm: number;
  rebar: string;
  bearingPressureKpa: number;
  serviceLoadKn: number;
}

interface MaterialBoq {
  concreteM3: number;
  steelMt: number;
  columnsConcreteM3: number;
  beamsConcreteM3: number;
  slabsConcreteM3: number;
  footingsConcreteM3: number;
  columnsSteelKg: number;
  beamsSteelKg: number;
  slabsSteelKg: number;
  footingsSteelKg: number;
}

type SolveResult = {
  backend: 'builtin-fea' | 'opensees';
  revision: string;
  columnsAnalyzed: number;
  beamsAnalyzed: number;
  designStatus: 'NOT_VERIFIED' | 'PRELIMINARY_CODE_CHECKED';
  overallStatus?: CheckStatus;
  fallbackReason?: string;
  designCode?: string;
  seismicZone?: string;
  concreteGrade?: string;
  steelGrade?: string;
  baseShearKn?: number;
  seismicCoeffAh?: number;
  maxDriftRatio?: number;
  maxDcRatio?: number;
  concreteM3?: number;
  steelMt?: number;
  boundsMm?: { minX: number; maxX: number; minY: number; maxY: number };
  columns?: ColumnResult[];
  beams?: BeamResult[];
  stories?: StoryDrift[];
  footings?: FootingResult[];
  boq?: MaterialBoq;
  optimizedCount?: number;
  previousMaxDc?: number;
  cases: Array<{
    id: string;
    normalizedFreeResidual: number;
    nodes: Array<{ id: string; displacement: number[]; reactions: number[] }>;
    members: Array<{ id: string; lengthMm: number; startForces: number[]; endForces: number[] }>;
  }>;
};

type ScheduleTab = 'columns' | 'beams' | 'footings' | 'drift' | 'boq';

function dcColor(dc: number): string {
  if (dc > 0.95) return '#EF4444'; // Crimson
  if (dc >= 0.70) return '#F59E0B'; // Amber
  return '#10B981'; // Emerald
}

function statusBadgeVariant(status?: CheckStatus): 'pass' | 'warn' | 'error' | 'neutral' {
  if (status === 'PASS') return 'pass';
  if (status === 'WARN') return 'warn';
  if (status === 'FAIL') return 'error';
  return 'neutral';
}

export function StructuralAnalysisWorkspace({
  projectId,
  building,
}: {
  projectId: string;
  building?: Building;
}) {
  const [designCode, setDesignCode] = useState('IS_456_1893');
  const [seismicZone, setSeismicZone] = useState('III');
  const [concreteGrade, setConcreteGrade] = useState('M30');
  const [steelGrade, setSteelGrade] = useState('Fe500');
  const [solverBackend, setSolverBackend] = useState('auto');

  const [reviewedModel, setReviewedModel] = useState<unknown>(null);
  const [fileName, setFileName] = useState('');

  const [result, setResult] = useState<SolveResult | null>(null);
  const [caseIndex, setCaseIndex] = useState(0);
  const [selectedFloorIdx, setSelectedFloorIdx] = useState(0);
  const [selectedMemberId, setSelectedMemberId] = useState<string | undefined>(undefined);
  const [activeTab, setActiveTab] = useState<ScheduleTab>('columns');
  const [hoveredStory, setHoveredStory] = useState<StoryDrift | null>(null);
  const [optimizeNote, setOptimizeNote] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const effectiveProjectId = projectId && projectId !== 'new' ? projectId : (building?.projectId || 'proj-demo-canonical');
  const endpoint = '/api/projects/' + encodeURIComponent(effectiveProjectId) + '/structural/';
  const abortRef = useRef<AbortController | null>(null);

  const send = useCallback(
    async (action: string, init?: RequestInit, allowSyncFallback = true): Promise<Response> => {
      const response = await fetch(endpoint + action, {
        ...init,
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        signal: init?.signal ?? AbortSignal.timeout(60_000),
      });
      if (response.status === 404 && allowSyncFallback && building) {
        const syncRes = await fetch(`/api/projects/${encodeURIComponent(effectiveProjectId)}/canonical`, {
          method: 'PUT',
          credentials: 'include',
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ building }),
        });
        if (syncRes.ok) {
          return send(action, init, false);
        }
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload?.error?.message ?? 'The structural analysis request failed.');
      }
      return response;
    },
    [endpoint, building, effectiveProjectId],
  );

  const runAnalysis = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      setError('');
      setOptimizeNote('');
      try {
        const bodyPayload = reviewedModel
          ? { structuralProject: reviewedModel, solverBackend }
          : { designCode, seismicZone, concreteGrade, steelGrade, solverBackend };
        const response = await send('analyze', {
          method: 'POST',
          body: JSON.stringify(bodyPayload),
          signal,
        });
        const solved: SolveResult = await response.json();
        if (signal?.aborted) return;
        const govCaseIdx = Math.max(
          0,
          solved.cases.findIndex(c => c.id.startsWith('1.5(') || c.id.startsWith('1.2(')),
        );
        setCaseIndex(govCaseIdx);
        setResult(solved);
        setSelectedFloorIdx(0);
        setSelectedMemberId(solved.beams?.[0]?.id ?? solved.columns?.[0]?.id ?? solved.cases[0]?.members[0]?.id);
      } catch (issue) {
        if (signal?.aborted) return;
        setError(issue instanceof Error ? issue.message : 'Analysis failed.');
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
    },
    [reviewedModel, solverBackend, designCode, seismicZone, concreteGrade, steelGrade, building, send],
  );

  // Auto-run live 3D FEA + RCC code checks on mount / projectId change
  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    void runAnalysis(controller.signal);
    return () => controller.abort();
    // Only auto-trigger on projectId mount/switch; manual re-runs use button or param change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveProjectId]);

  const optimizeSections = async () => {
    setBusy(true);
    setError('');
    setOptimizeNote('');
    try {
      const response = await send('optimize', {
        method: 'POST',
        body: JSON.stringify({ designCode, seismicZone, concreteGrade, steelGrade, solverBackend }),
      });
      const solved: SolveResult = await response.json();
      setResult(solved);
      const count = solved.optimizedCount ?? 0;
      const prevDc = solved.previousMaxDc?.toFixed(3) ?? '—';
      const nextDc = solved.maxDcRatio?.toFixed(3) ?? '—';
      setOptimizeNote(
        count > 0
          ? `Upsized ${count} overstressed member(s) by +50mm: Max D/C improved ${prevDc} -> ${nextDc}.`
          : `All members already within D/C <= 0.95 (Max D/C ${nextDc}).`,
      );
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Optimization failed.');
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await send('report.pdf');
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'argon4-structural-analysis.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Report download failed.');
    } finally {
      setBusy(false);
    }
  };

  const active = result?.cases[caseIndex] ?? result?.cases[0];
  const floorColumns = useMemo(
    () => (result?.columns ?? []).filter(c => c.floorIndex === selectedFloorIdx),
    [result?.columns, selectedFloorIdx],
  );
  const floorBeams = useMemo(
    () => (result?.beams ?? []).filter(b => b.floorIndex === selectedFloorIdx),
    [result?.beams, selectedFloorIdx],
  );

  const heatmapGeometry = useMemo(() => {
    const b = result?.boundsMm;
    if (!b) return null;
    const spanX = Math.max(1000, b.maxX - b.minX);
    const spanY = Math.max(1000, b.maxY - b.minY);
    const svgW = 540;
    const svgH = 340;
    const pad = 42;
    const scale = Math.min((svgW - pad * 2) / spanX, (svgH - pad * 2) / spanY);
    const offsetX = (svgW - spanX * scale) / 2;
    const offsetY = (svgH - spanY * scale) / 2;
    const toX = (xMm: number) => offsetX + (xMm - b.minX) * scale;
    const toY = (yMm: number) => svgH - (offsetY + (yMm - b.minY) * scale);
    return { svgW, svgH, toX, toY };
  }, [result?.boundsMm]);

  const driftGeometry = useMemo(() => {
    const stories = result?.stories ?? [];
    if (stories.length === 0) return null;
    const svgW = 460;
    const svgH = 340;
    const padL = 62;
    const padR = 28;
    const padT = 26;
    const padB = 42;
    const maxElev = Math.max(3, ...stories.map(s => s.elevationM));
    const maxDrift = Math.max(0.005, ...(stories.map(s => s.driftRatio)));
    const plotW = svgW - padL - padR;
    const plotH = svgH - padT - padB;
    const toX = (drift: number) => padL + (drift / maxDrift) * plotW;
    const toY = (elevM: number) => padT + plotH - (elevM / maxElev) * plotH;
    const limitX = toX(0.0040);
    const polyPts = [
      `${toX(0)},${toY(0)}`,
      ...stories.map(s => `${toX(s.driftRatio)},${toY(s.elevationM)}`),
    ].join(' ');
    return { svgW, svgH, padL, padR, padT, padB, maxElev, maxDrift, toX, toY, limitX, polyPts };
  }, [result?.stories]);

  const numberList = (values: number[]) => values.map(v => v.toExponential(2)).join(' · ');

  return (
    <div
      data-testid="structural-analysis-workspace"
      className="grid min-h-0 flex-1 gap-5 overflow-auto bg-[#FAF9F5] p-5 text-[#181D23] lg:grid-cols-[296px_minmax(0,1fr)]"
    >
      {/* LEFT SIDEBAR: DESIGN BASIS & ACTIONS */}
      <aside className="min-w-0 space-y-4">
        <ArgonCard className="space-y-4 border-[#E2DDD5] bg-white">
          <div>
            <h2 className="text-base font-bold text-[#181D23]">Design Basis &amp; Solver</h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Auto-derived 3D RCC moment frame with live matrix stiffness FEA.
            </p>
          </div>

          <label className="block text-xs font-semibold text-[#181D23]">
            Design Code
            <select
              value={designCode}
              disabled={busy || Boolean(reviewedModel)}
              onChange={e => setDesignCode(e.currentTarget.value)}
              className="mt-1 w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2 text-sm text-[#181D23]"
            >
              <option value="IS_456_1893">IS 456:2000 + IS 1893:2016</option>
              <option value="ACI_318">ACI 318</option>
              <option value="EUROCODE_2">Eurocode 2</option>
            </select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-[#181D23]">
              Seismic Zone
              <select
                value={seismicZone}
                disabled={busy || Boolean(reviewedModel)}
                onChange={e => setSeismicZone(e.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2 text-sm text-[#181D23]"
              >
                <option value="II">Zone II</option>
                <option value="III">Zone III</option>
                <option value="IV">Zone IV</option>
                <option value="V">Zone V</option>
              </select>
            </label>

            <label className="block text-xs font-semibold text-[#181D23]">
              Concrete
              <select
                value={concreteGrade}
                disabled={busy || Boolean(reviewedModel)}
                onChange={e => setConcreteGrade(e.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2 text-sm text-[#181D23]"
              >
                <option value="M20">M20</option>
                <option value="M25">M25</option>
                <option value="M30">M30</option>
                <option value="M35">M35</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-[#181D23]">
              Rebar Steel
              <select
                value={steelGrade}
                disabled={busy || Boolean(reviewedModel)}
                onChange={e => setSteelGrade(e.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2 text-sm text-[#181D23]"
              >
                <option value="Fe415">Fe415</option>
                <option value="Fe500">Fe500</option>
                <option value="Fe550">Fe550</option>
              </select>
            </label>

            <label className="block text-xs font-semibold text-[#181D23]">
              Solver Backend
              <select
                value={solverBackend}
                disabled={busy}
                onChange={e => setSolverBackend(e.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2 text-sm text-[#181D23]"
              >
                <option value="auto">Automatic</option>
                <option value="builtin-fea">Built-in 3D FEA</option>
                <option value="opensees">OpenSees Local</option>
              </select>
            </label>
          </div>

          <div className="space-y-2 pt-1">
            <ArgonButton className="w-full" loading={busy} onClick={() => void runAnalysis()}>
              Run / Re-Analyze
            </ArgonButton>
            <ArgonButton
              className="w-full"
              variant="secondary"
              disabled={busy || Boolean(reviewedModel)}
              onClick={() => void optimizeSections()}
            >
              Auto-Optimize Sections
            </ArgonButton>
            <ArgonButton
              className="w-full"
              variant="outline"
              disabled={busy}
              onClick={() => void downloadPdf()}
            >
              Download Structural PDF
            </ArgonButton>
          </div>

          {optimizeNote && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              {optimizeNote}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
              {error}
            </p>
          )}

          <details className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-2.5 text-xs">
            <summary className="cursor-pointer font-semibold text-[#181D23]">
              Optional: Reviewed ETABS JSON Import
            </summary>
            <div className="mt-2.5 space-y-2">
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy}
                className="w-full text-xs text-[#64748B]"
                onChange={async event => {
                  const file = event.currentTarget.files?.[0];
                  setReviewedModel(null);
                  setFileName('');
                  setError('');
                  if (!file) return;
                  if (file.size > 1024 * 1024) {
                    setError('The structural model exceeds 1 MB.');
                    return;
                  }
                  try {
                    setReviewedModel(JSON.parse(await file.text()));
                    setFileName(file.name);
                  } catch {
                    setError('Choose a valid structural project JSON file.');
                  }
                }}
              />
              {fileName && (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px] text-[#64748B]">{fileName}</span>
                  <button
                    type="button"
                    className="text-[11px] font-semibold text-amber-800 underline"
                    onClick={() => {
                      setReviewedModel(null);
                      setFileName('');
                    }}
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
          </details>
        </ArgonCard>
      </aside>

      {/* MAIN WORKBENCH CANVAS */}
      <section className="min-w-0 space-y-4">
        {/* HEADER & KPI STRIP */}
        <ArgonCard className="border-[#E2DDD5] bg-white">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-bold text-[#181D23]">Structural Engineering Workbench</h1>
                {result?.overallStatus && (
                  <ArgonBadge variant={statusBadgeVariant(result.overallStatus)}>
                    {result.overallStatus}
                  </ArgonBadge>
                )}
              </div>
              <p className="mt-1 text-xs text-[#64748B]">
                {result
                  ? `${result.backend === 'opensees' ? 'OpenSees 3D Solver' : 'ARGON4 Built-in 3D Matrix Stiffness FEA'} · Rev ${result.revision.slice(0, 12)}`
                  : error
                    ? 'Structural analysis could not complete — check details on the left and retry.'
                    : busy
                      ? 'Running 3D Finite Element frame analysis and RCC code checks…'
                      : 'Click Run / Re-Analyze to compute 3D Finite Element frame forces and RCC code checks.'}
              </p>
              {result?.fallbackReason && (
                <p className="mt-1 text-xs text-[#64748B]">{result.fallbackReason}</p>
              )}
            </div>
            <ArgonBadge variant="warn" size="sm">
              Professional Engineer Review Required
            </ArgonBadge>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Columns Analyzed</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">{result ? result.columnsAnalyzed : '—'}</dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Beams Analyzed</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">{result ? result.beamsAnalyzed : '—'}</dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Base Shear (kN)</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">
                {result?.baseShearKn !== undefined ? result.baseShearKn.toFixed(1) : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Max Drift Ratio</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">
                {result?.maxDriftRatio !== undefined ? result.maxDriftRatio.toFixed(4) : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Max D/C Ratio</dt>
              <dd
                className="mt-1 text-lg font-bold"
                style={{ color: result?.maxDcRatio !== undefined ? dcColor(result.maxDcRatio) : '#181D23' }}
              >
                {result?.maxDcRatio !== undefined ? result.maxDcRatio.toFixed(3) : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Concrete (m³)</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">
                {result?.concreteM3 !== undefined ? result.concreteM3.toFixed(1) : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3">
              <dt className="text-[11px] font-medium text-[#64748B]">Steel (MT)</dt>
              <dd className="mt-1 text-lg font-bold text-[#181D23]">
                {result?.steelMt !== undefined ? result.steelMt.toFixed(2) : '—'}
              </dd>
            </div>
          </dl>
        </ArgonCard>

        {/* INTERACTIVE VISUALIZATIONS: UTILIZATION HEATMAP + STORY DRIFT PROFILE */}
        {result && (heatmapGeometry || driftGeometry) && (
          <div className="grid min-w-0 gap-4 xl:grid-cols-2">
            {heatmapGeometry && (
              <ArgonCard className="min-w-0 space-y-3 border-[#E2DDD5] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#181D23]">Structural Utilization Heatmap</h2>
                    <p className="text-xs text-[#64748B]">Click any column or beam to inspect BMD / SFD / Deflection</p>
                  </div>
                  {(result.stories?.length ?? 0) > 1 && (
                    <select
                      aria-label="Heatmap floor level"
                      value={selectedFloorIdx}
                      onChange={e => setSelectedFloorIdx(Number(e.currentTarget.value))}
                      className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] px-2 py-1 text-xs text-[#181D23]"
                    >
                      {result.stories?.map(s => (
                        <option key={s.storyIndex} value={s.storyIndex}>
                          {s.storyName}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <svg
                  data-testid="structural-utilization-heatmap"
                  viewBox={`0 0 ${heatmapGeometry.svgW} ${heatmapGeometry.svgH}`}
                  className="w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5]"
                  role="img"
                  aria-label="Color-coded structural utilization heatmap"
                >
                  {floorBeams.map(beam => {
                    const x1 = heatmapGeometry.toX(beam.startMm[0]);
                    const y1 = heatmapGeometry.toY(beam.startMm[1]);
                    const x2 = heatmapGeometry.toX(beam.endMm[0]);
                    const y2 = heatmapGeometry.toY(beam.endMm[1]);
                    const isSel = selectedMemberId === beam.id;
                    return (
                      <g
                        key={beam.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedMemberId(beam.id)}
                      >
                        {isSel && (
                          <line
                            x1={x1}
                            y1={y1}
                            x2={x2}
                            y2={y2}
                            stroke="#181D23"
                            strokeWidth={9}
                            strokeLinecap="round"
                            opacity={0.35}
                          />
                        )}
                        <line
                          x1={x1}
                          y1={y1}
                          x2={x2}
                          y2={y2}
                          stroke={dcColor(beam.dcRatio)}
                          strokeWidth={isSel ? 5.5 : 4}
                          strokeLinecap="round"
                        >
                          <title>{`${beam.id} (${beam.widthMm}x${beam.depthMm}mm) · D/C ${beam.dcRatio.toFixed(3)}`}</title>
                        </line>
                      </g>
                    );
                  })}

                  {floorColumns.map(col => {
                    const cx = heatmapGeometry.toX(col.xMm);
                    const cy = heatmapGeometry.toY(col.yMm);
                    const isSel = selectedMemberId === col.id;
                    return (
                      <g
                        key={col.id}
                        className="cursor-pointer"
                        onClick={() => setSelectedMemberId(col.id)}
                      >
                        {isSel && (
                          <circle cx={cx} cy={cy} r={11} fill="none" stroke="#181D23" strokeWidth={2.5} />
                        )}
                        <rect
                          x={cx - 6}
                          y={cy - 6}
                          width={12}
                          height={12}
                          rx={2}
                          fill={dcColor(col.dcRatio)}
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                        >
                          <title>{`${col.id} (${col.widthMm}x${col.depthMm}mm) · D/C ${col.dcRatio.toFixed(3)}`}</title>
                        </rect>
                        {floorColumns.length <= 45 && (
                          <text
                            x={cx + 8}
                            y={cy - 7}
                            fontSize={8.5}
                            fill="#475569"
                            fontFamily="monospace"
                          >
                            {col.tag}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#64748B]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" /> Safe (&lt; 0.70)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B]" /> Moderate (0.70–0.95)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" /> Overstressed (&gt; 0.95)
                  </span>
                </div>
              </ArgonCard>
            )}

            {driftGeometry && (
              <ArgonCard className="min-w-0 space-y-3 border-[#E2DDD5] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#181D23]">IS 1893 Story Drift Profile</h2>
                    <p className="text-xs text-[#64748B]">
                      Inter-story drift ratio vs 0.0040 permissible code limit
                    </p>
                  </div>
                  {hoveredStory && (
                    <span className="rounded bg-[#FAF9F5] px-2 py-0.5 font-mono text-[11px] text-[#181D23]">
                      {hoveredStory.storyName}: {hoveredStory.driftRatio.toFixed(4)} ({hoveredStory.displacementMm} mm)
                    </span>
                  )}
                </div>

                <svg
                  data-testid="structural-drift-profile"
                  viewBox={`0 0 ${driftGeometry.svgW} ${driftGeometry.svgH}`}
                  className="w-full rounded-lg border border-[#E2DDD5] bg-[#FAF9F5]"
                  role="img"
                  aria-label="IS 1893 Story Drift Profile"
                >
                  {/* Axes */}
                  <line
                    x1={driftGeometry.padL}
                    y1={driftGeometry.padT}
                    x2={driftGeometry.padL}
                    y2={driftGeometry.svgH - driftGeometry.padB}
                    stroke="#94A3B8"
                  />
                  <line
                    x1={driftGeometry.padL}
                    y1={driftGeometry.svgH - driftGeometry.padB}
                    x2={driftGeometry.svgW - driftGeometry.padR}
                    y2={driftGeometry.svgH - driftGeometry.padB}
                    stroke="#94A3B8"
                  />

                  {/* Vertical dashed 0.0040 limit line */}
                  <line
                    x1={driftGeometry.limitX}
                    y1={driftGeometry.padT}
                    x2={driftGeometry.limitX}
                    y2={driftGeometry.svgH - driftGeometry.padB}
                    stroke="#EF4444"
                    strokeWidth={1.8}
                    strokeDasharray="5 4"
                  />
                  <text
                    x={driftGeometry.limitX - 4}
                    y={driftGeometry.padT + 11}
                    textAnchor="end"
                    fontSize={9.5}
                    fontWeight="bold"
                    fill="#EF4444"
                  >
                    0.0040 Limit
                  </text>

                  <polyline
                    points={driftGeometry.polyPts}
                    fill="none"
                    stroke="#7C3AED"
                    strokeWidth={2.5}
                  />

                  {(result.stories ?? []).map(story => {
                    const cx = driftGeometry.toX(story.driftRatio);
                    const cy = driftGeometry.toY(story.elevationM);
                    const fill =
                      story.status === 'FAIL' ? '#EF4444' : story.status === 'WARN' ? '#F59E0B' : '#10B981';
                    return (
                      <g
                        key={story.storyIndex}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredStory(story)}
                        onClick={() => {
                          setHoveredStory(story);
                          setSelectedFloorIdx(story.storyIndex);
                        }}
                      >
                        <line
                          x1={driftGeometry.padL}
                          y1={cy}
                          x2={cx}
                          y2={cy}
                          stroke="#CBD5E1"
                          strokeDasharray="2 2"
                        />
                        <circle cx={cx} cy={cy} r={5} fill={fill} stroke="#FFFFFF" strokeWidth={1.5}>
                          <title>{`${story.storyName} (${story.elevationM}m) · Drift ${story.driftRatio.toFixed(5)}`}</title>
                        </circle>
                        <text x={driftGeometry.padL - 6} y={cy + 3} textAnchor="end" fontSize={9.5} fill="#475569">
                          {story.elevationM.toFixed(1)}m
                        </text>
                      </g>
                    );
                  })}

                  <text
                    x={driftGeometry.padL}
                    y={driftGeometry.svgH - 16}
                    fontSize={9.5}
                    fill="#64748B"
                  >
                    0.0000
                  </text>
                  <text
                    x={driftGeometry.svgW - driftGeometry.padR}
                    y={driftGeometry.svgH - 16}
                    textAnchor="end"
                    fontSize={9.5}
                    fill="#64748B"
                  >
                    {driftGeometry.maxDrift.toFixed(4)}
                  </text>
                </svg>
              </ArgonCard>
            )}
          </div>
        )}

        {/* MEMBER DIAGRAMS PANEL */}
        {active && (
          <MemberDiagramPanel
            endpoint={endpoint}
            loadCaseId={active.id}
            members={active.members}
            selectedMemberId={selectedMemberId}
            onSelectMember={setSelectedMemberId}
          />
        )}

        {/* DESIGN SCHEDULES & BOQ TABS */}
        {result && (
          <ArgonCard className="min-w-0 space-y-4 border-[#E2DDD5] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DDD5] pb-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['columns', `Columns (${result.columns?.length ?? 0})`],
                    ['beams', `Beams (${result.beams?.length ?? 0})`],
                    ['footings', `Footings (${result.footings?.length ?? 0})`],
                    ['drift', `Story Drift (${result.stories?.length ?? 0})`],
                    ['boq', 'BOQ & FEA Forces'],
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveTab(tabId)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      activeTab === tabId
                        ? 'bg-[#181D23] text-white'
                        : 'border border-[#E2DDD5] bg-[#FAF9F5] text-[#181D23] hover:bg-[#EFECE4]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {active && (
                <label className="flex items-center gap-2 text-xs font-semibold text-[#181D23]">
                  Load case
                  <select
                    value={caseIndex}
                    onChange={e => setCaseIndex(Number(e.currentTarget.value))}
                    className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] px-2 py-1 text-xs text-[#181D23]"
                  >
                    {result.cases.map((loadCase, idx) => (
                      <option key={loadCase.id} value={idx}>
                        {loadCase.id}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {activeTab === 'columns' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD5] text-[#64748B]">
                      <th className="py-2 pr-3">Tag</th>
                      <th className="py-2 pr-3">Floor</th>
                      <th className="py-2 pr-3">Size (mm)</th>
                      <th className="py-2 pr-3">Pu (kN)</th>
                      <th className="py-2 pr-3">Mux / Muy (kN·m)</th>
                      <th className="py-2 pr-3">D/C</th>
                      <th className="py-2 pr-3">Long. Rebar</th>
                      <th className="py-2 pr-3">Ties</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.columns ?? []).map(col => (
                      <tr
                        key={col.id}
                        onClick={() => setSelectedMemberId(col.id)}
                        className={`cursor-pointer border-b border-[#E2DDD5]/60 transition-colors hover:bg-[#FAF9F5] ${
                          selectedMemberId === col.id ? 'bg-amber-50/70' : ''
                        }`}
                      >
                        <th scope="row" className="py-2 pr-3 font-mono font-semibold text-[#181D23]">{col.id}</th>
                        <td className="py-2 pr-3">{col.floorName}</td>
                        <td className="py-2 pr-3 font-mono">{col.widthMm} × {col.depthMm}</td>
                        <td className="py-2 pr-3 font-mono">{col.puKn.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{col.muxKnM.toFixed(1)} / {col.muyKnM.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono font-bold" style={{ color: dcColor(col.dcRatio) }}>
                          {col.dcRatio.toFixed(3)}
                        </td>
                        <td className="py-2 pr-3 font-mono">{col.bars}</td>
                        <td className="py-2 pr-3 font-mono">{col.ties}</td>
                        <td className="py-2">
                          <ArgonBadge size="sm" variant={statusBadgeVariant(col.status)}>{col.status}</ArgonBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'beams' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD5] text-[#64748B]">
                      <th className="py-2 pr-3">Tag</th>
                      <th className="py-2 pr-3">Floor</th>
                      <th className="py-2 pr-3">Span (m)</th>
                      <th className="py-2 pr-3">Size (mm)</th>
                      <th className="py-2 pr-3">Vu (kN)</th>
                      <th className="py-2 pr-3">Mu (kN·m)</th>
                      <th className="py-2 pr-3">D/C</th>
                      <th className="py-2 pr-3">Top / Bottom Rebar</th>
                      <th className="py-2 pr-3">Stirrups</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.beams ?? []).map(bm => (
                      <tr
                        key={bm.id}
                        onClick={() => setSelectedMemberId(bm.id)}
                        className={`cursor-pointer border-b border-[#E2DDD5]/60 transition-colors hover:bg-[#FAF9F5] ${
                          selectedMemberId === bm.id ? 'bg-amber-50/70' : ''
                        }`}
                      >
                        <th scope="row" className="py-2 pr-3 font-mono font-semibold text-[#181D23]">{bm.id}</th>
                        <td className="py-2 pr-3">{bm.floorName}</td>
                        <td className="py-2 pr-3 font-mono">{bm.spanM.toFixed(2)}</td>
                        <td className="py-2 pr-3 font-mono">{bm.widthMm} × {bm.depthMm}</td>
                        <td className="py-2 pr-3 font-mono">{bm.vuKn.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{bm.muKnM.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono font-bold" style={{ color: dcColor(bm.dcRatio) }}>
                          {bm.dcRatio.toFixed(3)}
                        </td>
                        <td className="py-2 pr-3 font-mono">{bm.topBottomBars}</td>
                        <td className="py-2 pr-3 font-mono">{bm.stirrups}</td>
                        <td className="py-2">
                          <ArgonBadge size="sm" variant={statusBadgeVariant(bm.status)}>{bm.status}</ArgonBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'footings' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD5] text-[#64748B]">
                      <th className="py-2 pr-3">Footing</th>
                      <th className="py-2 pr-3">Column</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">L × B (m)</th>
                      <th className="py-2 pr-3">Depth (mm)</th>
                      <th className="py-2 pr-3">Service Load (kN)</th>
                      <th className="py-2 pr-3">Bearing (kPa)</th>
                      <th className="py-2">Rebar Mesh</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.footings ?? []).map(ftg => (
                      <tr key={ftg.footingId} className="border-b border-[#E2DDD5]/60">
                        <th scope="row" className="py-2 pr-3 font-mono font-semibold">{ftg.footingId}</th>
                        <td className="py-2 pr-3 font-mono">{ftg.columnTag}</td>
                        <td className="py-2 pr-3">{ftg.footingType}</td>
                        <td className="py-2 pr-3 font-mono">{ftg.lengthM.toFixed(1)} × {ftg.widthM.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{ftg.depthMm}</td>
                        <td className="py-2 pr-3 font-mono">{ftg.serviceLoadKn.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{ftg.bearingPressureKpa.toFixed(1)}</td>
                        <td className="py-2 font-mono">{ftg.rebar}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'drift' && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2DDD5] text-[#64748B]">
                      <th className="py-2 pr-3">Story</th>
                      <th className="py-2 pr-3">Elevation (m)</th>
                      <th className="py-2 pr-3">Seismic Weight (kN)</th>
                      <th className="py-2 pr-3">Lateral Qi (kN)</th>
                      <th className="py-2 pr-3">Disp. (mm)</th>
                      <th className="py-2 pr-3">Drift Ratio</th>
                      <th className="py-2 pr-3">Limit</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.stories ?? []).map(st => (
                      <tr key={st.storyIndex} className="border-b border-[#E2DDD5]/60">
                        <th scope="row" className="py-2 pr-3 font-semibold">{st.storyName}</th>
                        <td className="py-2 pr-3 font-mono">{st.elevationM.toFixed(2)}</td>
                        <td className="py-2 pr-3 font-mono">{st.seismicWeightKn.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{st.lateralForceKn.toFixed(1)}</td>
                        <td className="py-2 pr-3 font-mono">{st.displacementMm.toFixed(2)}</td>
                        <td className="py-2 pr-3 font-mono font-bold">{st.driftRatio.toFixed(5)}</td>
                        <td className="py-2 pr-3 font-mono">{st.limit.toFixed(4)}</td>
                        <td className="py-2">
                          <ArgonBadge size="sm" variant={statusBadgeVariant(st.status)}>{st.status}</ArgonBadge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {activeTab === 'boq' && active && (
              <div className="space-y-4">
                {result.boq && (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3 text-xs">
                      <p className="font-semibold text-[#64748B]">Columns BOQ</p>
                      <p className="mt-1 font-mono font-bold">{result.boq.columnsConcreteM3} m³ · {result.boq.columnsSteelKg} kg</p>
                    </div>
                    <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3 text-xs">
                      <p className="font-semibold text-[#64748B]">Beams BOQ</p>
                      <p className="mt-1 font-mono font-bold">{result.boq.beamsConcreteM3} m³ · {result.boq.beamsSteelKg} kg</p>
                    </div>
                    <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3 text-xs">
                      <p className="font-semibold text-[#64748B]">Slabs BOQ</p>
                      <p className="mt-1 font-mono font-bold">{result.boq.slabsConcreteM3} m³ · {result.boq.slabsSteelKg} kg</p>
                    </div>
                    <div className="rounded-lg border border-[#E2DDD5] bg-[#FAF9F5] p-3 text-xs">
                      <p className="font-semibold text-[#64748B]">Footings BOQ</p>
                      <p className="mt-1 font-mono font-bold">{result.boq.footingsConcreteM3} m³ · {result.boq.footingsSteelKg} kg</p>
                    </div>
                  </div>
                )}

                <p className="text-xs text-[#64748B]">
                  Normalized equilibrium residual: <span className="font-mono font-semibold text-[#181D23]">{active.normalizedFreeResidual.toExponential(3)}</span>
                </p>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E2DDD5] text-[#64748B]">
                        <th className="py-2 pr-3">Member</th>
                        <th className="py-2 pr-3">Length (m)</th>
                        <th className="py-2 pr-3">Start [Fx,Fy,Fz,Mx,My,Mz]</th>
                        <th className="py-2">End [Fx,Fy,Fz,Mx,My,Mz]</th>
                      </tr>
                    </thead>
                    <tbody>
                      {active.members.map(member => (
                        <tr
                          key={member.id}
                          onClick={() => setSelectedMemberId(member.id)}
                          className="cursor-pointer border-b border-[#E2DDD5]/60 hover:bg-[#FAF9F5]"
                        >
                          <th scope="row" className="py-2 pr-3 font-mono">{member.id}</th>
                          <td className="py-2 pr-3 font-mono">{(member.lengthMm / 1000).toFixed(2)}</td>
                          <td className="py-2 pr-3 font-mono">{numberList(member.startForces)}</td>
                          <td className="py-2 font-mono">{numberList(member.endForces)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </ArgonCard>
        )}
      </section>
    </div>
  );
}
