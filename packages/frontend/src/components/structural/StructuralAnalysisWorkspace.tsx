import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Building } from '@ai-floor-planner/core';
import { MemberDiagramPanel } from './MemberDiagramPanel';
import { Structural3DRebarViewer, type Structural3DModelData } from './Structural3DRebarViewer';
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

interface ShearWallResult {
  id: string;
  tag: string;
  coreId: string;
  coreType: string;
  coreShape: string;
  floorIndex: number;
  floorName: string;
  lengthMm: number;
  thicknessMm: number;
  puKn: number;
  vuKn: number;
  muKnM: number;
  dcRatio: number;
  lateralShearSharePct: number;
  verticalCurtain: string;
  horizontalCurtain: string;
  boundaryElementBars: string;
  boundaryHoops: string;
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
  torsionRatio?: number;
  storyStiffnessKnMm?: number;
  seismicWeightKn: number;
  lateralForceKn: number;
  windForceKn?: number;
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
  sbcKnM2?: number;
  bearingRatio?: number;
  punchingShearDc?: number;
  serviceLoadKn: number;
}

interface BbsEntry {
  barMark: string;
  memberId: string;
  memberTag: string;
  memberType: string;
  story: string;
  description: string;
  shapeCode: string;
  diameterMm: number;
  barCount: number;
  cutLengthMm: number;
  totalLengthM: number;
  unitWeightKgM: number;
  totalWeightKg: number;
}

interface BbsSummary {
  steelDensityKgM3: number;
  concreteDensityKnM3: number;
  totalSteelKg: number;
  totalSteelMt: number;
  totalConcreteM3: number;
  steelIntensityKgM3: number;
  entries: BbsEntry[];
  byDiameter: Array<{ diameterMm: number; label: string; totalLengthM: number; totalWeightKg: number; totalWeightMt: number }>;
}

interface StructuralRatingPillar {
  id: string;
  label: string;
  score: number;
  maxScore: number;
  details: string[];
}

interface StructuralRatingScorecard {
  totalScore: number;
  grade: string;
  pillars: StructuralRatingPillar[];
  doorClashCount: number;
  minGridSpacingMm: number;
  summary: string;
}

interface IrregularityReport {
  buildingShape: string;
  reEntrantRatioX: number;
  reEntrantRatioY: number;
  reEntrantIrregular: boolean;
  maxTorsionRatio: number;
  torsionIrregular: boolean;
  stiltStiffnessRatio: number;
  stiltSoftStorySafe: boolean;
  warnings: string[];
}

interface MaterialBoq {
  concreteM3: number;
  steelMt: number;
  columnsConcreteM3: number;
  beamsConcreteM3: number;
  shearWallsConcreteM3?: number;
  slabsConcreteM3: number;
  footingsConcreteM3: number;
  columnsSteelKg: number;
  beamsSteelKg: number;
  shearWallsSteelKg?: number;
  slabsSteelKg: number;
  footingsSteelKg: number;
  steelIntensityKgM3?: number;
}

type SolveResult = {
  backend: 'pynite' | 'builtin-fea' | 'opensees';
  revision: string;
  columnsAnalyzed: number;
  beamsAnalyzed: number;
  shearWallsAnalyzed?: number;
  designStatus: 'NOT_VERIFIED' | 'PRELIMINARY_CODE_CHECKED';
  overallStatus?: CheckStatus;
  designCode?: string;
  seismicZone?: string;
  soilType?: string;
  concreteGrade?: string;
  steelGrade?: string;
  elasticModulusMpa?: number;
  concreteDensityKnM3?: number;
  steelDensityKgM3?: number;
  masonryDensityKnM3?: number;
  slabThicknessMm?: number;
  shearWallThicknessMm?: number;
  basicWindSpeedMs?: number;
  sbcKnM2?: number;
  baseShearKn?: number;
  windBaseShearKn?: number;
  seismicWeightKn?: number;
  seismicCoeffAh?: number;
  maxDriftRatio?: number;
  maxDcRatio?: number;
  concreteM3?: number;
  steelMt?: number;
  boundsMm?: { minX: number; maxX: number; minY: number; maxY: number };
  columns?: ColumnResult[];
  beams?: BeamResult[];
  shearWalls?: ShearWallResult[];
  stories?: StoryDrift[];
  footings?: FootingResult[];
  irregularity?: IrregularityReport;
  boq?: MaterialBoq;
  bbs?: BbsSummary;
  structural3dModel?: Structural3DModelData;
  structuralRating?: StructuralRatingScorecard;
  beforeRating?: StructuralRatingScorecard;
  selectedCandidate?: { name: string; rating: number; shearWallThicknessMm: number };
  concreteDeltaM3?: number;
  steelDeltaMt?: number;
  optimizedCount?: number;
  previousMaxDc?: number;
  updatedBuilding?: Building;
  cases: Array<{
    id: string;
    normalizedFreeResidual: number;
    nodes: Array<{ id: string; displacement: number[]; reactions: number[] }>;
    members: Array<{ id: string; lengthMm: number; startForces: number[]; endForces: number[] }>;
  }>;
};

type SubViewTab = '3d-rebar' | 'heatmap' | 'diagrams' | 'bbs' | 'shear-footings';

function dcColor(dc: number): string {
  if (dc > 0.95) return '#EF4444';
  if (dc >= 0.70) return '#F59E0B';
  return '#10B981';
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
  onBuildingUpdate,
  onOpenDetailingInCad,
}: {
  projectId: string;
  building?: Building;
  onBuildingUpdate?: (updated: Building) => void;
  onOpenDetailingInCad?: () => void;
}) {
  // Engineering Controls
  const [designCode, setDesignCode] = useState('IS_456_2000');
  const [solverBackend, setSolverBackend] = useState('auto');
  const [concreteGrade, setConcreteGrade] = useState('M30');
  const [steelGrade, setSteelGrade] = useState('Fe500');
  const [concreteDensityKnM3, setConcreteDensityKnM3] = useState(25.0);
  const [steelDensityKgM3, setSteelDensityKgM3] = useState(7850);
  const [masonryDensityKnM3, setMasonryDensityKnM3] = useState(20.0);
  const [slabThicknessMm, setSlabThicknessMm] = useState(150);
  const [shearWallThicknessMm, setShearWallThicknessMm] = useState(230);
  const [clearCoverBeamMm, setClearCoverBeamMm] = useState(30);
  const [clearCoverColumnMm, setClearCoverColumnMm] = useState(40);
  const [clearCoverFootingMm, setClearCoverFootingMm] = useState(50);

  const [seismicZone, setSeismicZone] = useState('III');
  const [soilType, setSoilType] = useState('II');
  const [importanceFactor, setImportanceFactor] = useState(1.0);
  const [responseReductionFactor, setResponseReductionFactor] = useState(5.0);
  const [liveLoadKnM2, setLiveLoadKnM2] = useState(2.0);
  const [floorFinishKnM2, setFloorFinishKnM2] = useState(1.5);
  const [basicWindSpeedMs, setBasicWindSpeedMs] = useState(39);
  const [sbcKnM2, setSbcKnM2] = useState(200);

  // Results & UI states
  const [result, setResult] = useState<SolveResult | null>(null);
  const [subView, setSubView] = useState<SubViewTab>('3d-rebar');
  const [showScorecardPopover, setShowScorecardPopover] = useState(false);
  const [caseIndex, setCaseIndex] = useState(0);
  const [selectedFloorIdx, setSelectedFloorIdx] = useState(0);
  const [selectedMemberId, setSelectedMemberId] = useState<string | undefined>(undefined);
  const [bbsFilterType, setBbsFilterType] = useState<string>('ALL');
  const [optimizeNote, setOptimizeNote] = useState('');
  const [cadBridgeNote, setCadBridgeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const effectiveProjectId = projectId && projectId !== 'new' ? projectId : (building?.projectId || 'proj-demo-canonical');
  const endpoint = '/api/projects/' + encodeURIComponent(effectiveProjectId) + '/structural/';
  const abortRef = useRef<AbortController | null>(null);
  const skipVersionRef = useRef<number | null>(null);

  const buildRequestPayload = useCallback(
    (includeBuilding = true) => ({
      designCode,
      seismicZone,
      soilType,
      concreteGrade,
      steelGrade,
      concreteDensityKnM3,
      steelDensityKgM3,
      masonryDensityKnM3,
      slabThicknessMm,
      shearWallThicknessMm,
      clearCoverBeamMm,
      clearCoverColumnMm,
      clearCoverFootingMm,
      liveLoadKnM2,
      floorFinishKnM2,
      importanceFactor,
      responseReductionFactor,
      basicWindSpeedMs,
      sbcKnM2,
      solverBackend,
      ...(includeBuilding && building ? { building } : {}),
    }),
    [
      designCode, seismicZone, soilType, concreteGrade, steelGrade,
      concreteDensityKnM3, steelDensityKgM3, masonryDensityKnM3,
      slabThicknessMm, shearWallThicknessMm, clearCoverBeamMm, clearCoverColumnMm,
      clearCoverFootingMm, liveLoadKnM2, floorFinishKnM2, importanceFactor,
      responseReductionFactor, basicWindSpeedMs, sbcKnM2, solverBackend, building,
    ],
  );

  const send = useCallback(
    async (action: string, init?: RequestInit, allowSyncFallback = true): Promise<Response> => {
      const token = authService.getSession()?.token;
      const mergedHeaders = new Headers(init?.headers);
      if (token && !mergedHeaders.has('Authorization')) {
        mergedHeaders.set('Authorization', `Bearer ${token}`);
      }
      const response = await fetch(endpoint + action, {
        ...init,
        credentials: 'include',
        headers: mergedHeaders,
      });

      if (response.status === 404 && allowSyncFallback && building) {
        const bId = building.projectId || effectiveProjectId;
        await fetch('/api/projects/' + encodeURIComponent(effectiveProjectId) + '/canonical', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ building: { ...building, projectId: bId } }),
        }).catch(() => {});
        return send(action, init, false);
      }

      if (!response.ok) {
        let message = 'Structural request failed (' + response.status + ')';
        try {
          const payload = (await response.json()) as { error?: { message?: string } };
          if (payload.error?.message) message = payload.error.message;
        } catch {
          // ignore
        }
        throw new Error(message);
      }
      return response;
    },
    [endpoint, building, effectiveProjectId],
  );

  const runAnalysis = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await send(
        'analyze',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildRequestPayload(true)),
          signal: controller.signal,
        },
      );
      const data = (await response.json()) as SolveResult;
      if (controller.signal.aborted) return;
      setResult(data);
      setCaseIndex(0);
      setSelectedFloorIdx(0);
      if (!selectedMemberId && data.columns?.length) {
        setSelectedMemberId(data.columns[0]!.id);
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Structural analysis failed.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [send, buildRequestPayload, selectedMemberId]);

  useEffect(() => {
    if (skipVersionRef.current !== null && building?.version === skipVersionRef.current) {
      skipVersionRef.current = null;
      return;
    }
    void runAnalysis();
    return () => abortRef.current?.abort();
    // Auto-run cleanly when project/revision mounts
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveProjectId, building?.id, building?.version]);

  const optimizeSections = async () => {
    setBusy(true);
    setError('');
    setOptimizeNote('');
    try {
      const response = await send('optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await response.json()) as SolveResult;
      setResult(data);
      setOptimizeNote(
        `Auto-Optimized ${data.optimizedCount ?? 0} members — Max D/C dropped from ${(data.previousMaxDc ?? 0).toFixed(3)} to ${(data.maxDcRatio ?? 0).toFixed(3)}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Section optimization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateBest = async () => {
    setBusy(true);
    setError('');
    setOptimizeNote('');
    try {
      const response = await send('generate-best', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await response.json()) as SolveResult;
      setResult(data);
      if (data.selectedCandidate) {
        setShearWallThicknessMm(data.selectedCandidate.shearWallThicknessMm);
      }
      if (data.updatedBuilding && onBuildingUpdate) {
        skipVersionRef.current = data.updatedBuilding.version;
        onBuildingUpdate(data.updatedBuilding);
      }
      setOptimizeNote(
        `Best Structure ("${data.selectedCandidate?.name ?? 'Optimized'}") — Rating ${(data.beforeRating?.totalScore ?? 0)} -> ${(data.structuralRating?.totalScore ?? 0)}/100 (Grade ${data.structuralRating?.grade ?? 'A'}), Max D/C ${(data.maxDcRatio ?? 0).toFixed(3)}, ΔSteel ${(data.steelDeltaMt ?? 0) >= 0 ? '+' : ''}${data.steelDeltaMt ?? 0} MT.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Generate Best Structure failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadFile = async (action: 'report.pdf' | 'bbs.csv' | 'detailing.dxf', fallbackFilename: string) => {
    setBusy(true);
    setError('');
    try {
      const response = await send(action);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fallbackFilename;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : `Failed to download ${fallbackFilename}.`);
    } finally {
      setBusy(false);
    }
  };

  const handleOpenDetailingInCad = async () => {
    setBusy(true);
    setError('');
    setCadBridgeNote('');
    try {
      const res = await send('open-in-cad', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRequestPayload(true)),
      });
      const data = (await res.json()) as { entityCount: number; layerCount: number };
      setCadBridgeNote(`Exported ${data.entityCount} CAD entities across ${data.layerCount} structural layers.`);
      if (onOpenDetailingInCad) {
        onOpenDetailingInCad();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open structural detailing in CAD Editor.');
    } finally {
      setBusy(false);
    }
  };

  const floorOptions = useMemo(() => {
    if (!result?.stories?.length) return ['Floor 1'];
    return result.stories.map(s => s.storyName);
  }, [result]);

  const floorColumns = useMemo(
    () => (result?.columns ?? []).filter(c => c.floorIndex === selectedFloorIdx),
    [result, selectedFloorIdx],
  );
  const floorBeams = useMemo(
    () => (result?.beams ?? []).filter(b => b.floorIndex === selectedFloorIdx),
    [result, selectedFloorIdx],
  );
  const filteredBbsEntries = useMemo(() => {
    const entries = result?.bbs?.entries ?? [];
    if (bbsFilterType === 'ALL') return entries;
    return entries.filter(e => e.memberType === bbsFilterType);
  }, [result, bbsFilterType]);

  const activeCase = result?.cases[caseIndex];
  const selectedMemberRef = selectedMemberId || result?.columns?.[0]?.id || activeCase?.members[0]?.id || '';

  const heatmapSvg = useMemo(() => {
    const bounds = result?.boundsMm ?? { minX: 0, maxX: 20000, minY: 0, maxY: 16000 };
    const spanX = Math.max(2000, bounds.maxX - bounds.minX);
    const spanY = Math.max(2000, bounds.maxY - bounds.minY);
    const pad = 1800;
    const vbX = bounds.minX - pad;
    const vbY = bounds.minY - pad;
    const vbW = spanX + pad * 2;
    const vbH = spanY + pad * 2;
    const beamStroke = Math.max(120, Math.min(spanX, spanY) * 0.014);
    const colSize = Math.max(450, Math.min(spanX, spanY) * 0.036);
    const swList = result?.shearWalls?.filter(w => w.floorIndex === selectedFloorIdx) ?? [];

    return (
      <svg
        data-testid="structural-utilization-heatmap"
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        className="w-full h-72 rounded bg-[#FAF9F6] border border-[#E2DDD5]"
        preserveAspectRatio="xMidYMid meet"
      >
        <rect
          x={bounds.minX - 250}
          y={bounds.minY - 250}
          width={spanX + 500}
          height={spanY + 500}
          rx={180}
          fill="#FFFFFF"
          stroke="#CBD5E1"
          strokeWidth={beamStroke * 0.5}
          strokeDasharray={`${beamStroke * 3} ${beamStroke * 2}`}
        />

        {floorBeams.map(bm => {
          const isSelected = bm.id === selectedMemberRef;
          return (
            <g key={bm.id} className="cursor-pointer" onClick={() => setSelectedMemberId(bm.id)}>
              <line
                x1={bm.startMm[0]}
                y1={bm.startMm[1]}
                x2={bm.endMm[0]}
                y2={bm.endMm[1]}
                stroke={dcColor(bm.dcRatio)}
                strokeWidth={isSelected ? beamStroke * 1.9 : beamStroke}
                strokeLinecap="round"
                opacity={isSelected ? 1 : 0.85}
              />
            </g>
          );
        })}

        {floorColumns.map(col => {
          const isSelected = col.id === selectedMemberRef;
          return (
            <g key={col.id} className="cursor-pointer" onClick={() => setSelectedMemberId(col.id)}>
              <rect
                x={col.xMm - colSize / 2}
                y={col.yMm - colSize / 2}
                width={colSize}
                height={colSize}
                rx={colSize * 0.16}
                fill={dcColor(col.dcRatio)}
                stroke={isSelected ? '#181D23' : '#FFFFFF'}
                strokeWidth={isSelected ? colSize * 0.22 : colSize * 0.1}
              />
            </g>
          );
        })}

        {swList.length > 0 && (
          <text x={bounds.minX + 120} y={bounds.minY + 340} fontSize={Math.max(240, colSize * 0.65)} fill="#B45309" fontWeight="700">
            {`Lift-Core Shear Walls: ${swList.length} (${swList[0]!.thicknessMm}mm)`}
          </text>
        )}
      </svg>
    );
  }, [result, floorBeams, floorColumns, selectedFloorIdx, selectedMemberRef]);

  return (
    <div data-testid="structural-analysis-workspace" className="grid gap-4 lg:grid-cols-[310px_minmax(0,1fr)] p-4 h-full overflow-y-auto bg-[#F7F5F0]">
      {/* ── LEFT ENGINEERING CONTROL RAIL ── */}
      <div className="space-y-3">
        <ArgonCard className="p-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2DDD5]">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#181D23]">Pro Structural Studio</h2>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-[#B45309] border border-amber-200">
              {result?.backend === 'pynite' ? 'PyNiteFEA 3.2' : 'IS 456 FEA'}
            </span>
          </div>

          <div className="mt-2.5 space-y-2.5 text-xs">
            {/* Group 1: Standards & Solver */}
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Design Code
                <select
                  value={designCode}
                  onChange={e => setDesignCode(e.target.value)}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="IS_456_2000">IS 456:2000 + 1893</option>
                  <option value="ACI_318_19">ACI 318-19</option>
                  <option value="EUROCODE_2">Eurocode 2</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                Solver
                <select
                  value={solverBackend}
                  onChange={e => setSolverBackend(e.target.value)}
                  className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                >
                  <option value="auto">Auto (PyNite / FEA)</option>
                  <option value="pynite">PyNiteFEA 3.2.1</option>
                  <option value="builtin-fea">Built-in 3D FEA</option>
                </select>
              </label>
            </div>

            {/* Group 2: Material Grades & Live Densities */}
            <div className="pt-2 border-t border-[#E2DDD5]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#B45309] mb-1.5">
                Materials & Unit Weights
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Concrete
                  <select
                    value={concreteGrade}
                    onChange={e => setConcreteGrade(e.target.value)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="M20">M20 (20 MPa)</option>
                    <option value="M25">M25 (25 MPa)</option>
                    <option value="M30">M30 (30 MPa)</option>
                    <option value="M35">M35 (35 MPa)</option>
                    <option value="M40">M40 (40 MPa)</option>
                    <option value="M45">M45 (45 MPa)</option>
                    <option value="M50">M50 (50 MPa)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  RCC Density (kN/m³)
                  <input
                    data-testid="input-concrete-density"
                    type="number"
                    step="0.5"
                    min={18}
                    max={28}
                    value={concreteDensityKnM3}
                    onChange={e => setConcreteDensityKnM3(Number(e.target.value) || 25)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Steel Grade
                  <select
                    value={steelGrade}
                    onChange={e => setSteelGrade(e.target.value)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="Fe415">Fe 415</option>
                    <option value="Fe500">Fe 500</option>
                    <option value="Fe550">Fe 550</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Steel Density (kg/m³)
                  <input
                    data-testid="input-steel-density"
                    type="number"
                    step="25"
                    min={7600}
                    max={8050}
                    value={steelDensityKgM3}
                    onChange={e => setSteelDensityKgM3(Number(e.target.value) || 7850)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Masonry (kN/m³)
                  <input
                    data-testid="input-masonry-density"
                    type="number"
                    step="0.5"
                    min={8}
                    max={22}
                    value={masonryDensityKnM3}
                    onChange={e => setMasonryDensityKnM3(Number(e.target.value) || 20)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Shear Wall (mm)
                  <input
                    data-testid="input-shear-wall-mm"
                    type="number"
                    step="10"
                    min={200}
                    max={400}
                    value={shearWallThicknessMm}
                    onChange={e => setShearWallThicknessMm(Number(e.target.value) || 230)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Slab (mm)
                  <input
                    type="number"
                    step="5"
                    min={120}
                    max={250}
                    value={slabThicknessMm}
                    onChange={e => setSlabThicknessMm(Number(e.target.value) || 150)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Covers B/C/F (mm)
                  <div className="grid grid-cols-3 gap-1">
                    <input type="number" min={20} max={60} value={clearCoverBeamMm} onChange={e => setClearCoverBeamMm(Number(e.target.value) || 30)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" title="Beam Clear Cover" />
                    <input type="number" min={25} max={75} value={clearCoverColumnMm} onChange={e => setClearCoverColumnMm(Number(e.target.value) || 40)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" title="Column Clear Cover" />
                    <input type="number" min={40} max={100} value={clearCoverFootingMm} onChange={e => setClearCoverFootingMm(Number(e.target.value) || 50)} className="rounded border border-[#E2DDD5] px-1 py-1 text-[10px]" title="Footing Clear Cover" />
                  </div>
                </label>
              </div>
            </div>

            {/* Group 3: Gravity, Seismic, Wind & Geotechnical */}
            <div className="pt-2 border-t border-[#E2DDD5]">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#B45309] mb-1.5">
                Seismic, Wind & Soil
              </p>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Seismic Zone
                  <select
                    value={seismicZone}
                    onChange={e => setSeismicZone(e.target.value)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="II">Zone II (0.10)</option>
                    <option value="III">Zone III (0.16)</option>
                    <option value="IV">Zone IV (0.24)</option>
                    <option value="V">Zone V (0.36)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Soil Type
                  <select
                    value={soilType}
                    onChange={e => setSoilType(e.target.value)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="I">Type I (Rock)</option>
                    <option value="II">Type II (Medium)</option>
                    <option value="III">Type III (Soft)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Importance (I)
                  <select
                    value={String(importanceFactor)}
                    onChange={e => setImportanceFactor(Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="1">1.0 (Residential)</option>
                    <option value="1.2">1.2 (Assembly/High)</option>
                    <option value="1.5">1.5 (Critical)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  R Factor
                  <select
                    value={String(responseReductionFactor)}
                    onChange={e => setResponseReductionFactor(Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px] text-[#181D23]"
                  >
                    <option value="5">5.0 (SMRF)</option>
                    <option value="4">4.0 (Dual Shear Wall)</option>
                    <option value="3">3.0 (OMRF)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Live Load (kN/m²)
                  <input type="number" step="0.5" min={1.5} max={5.0} value={liveLoadKnM2} onChange={e => setLiveLoadKnM2(Number(e.target.value) || 2.0)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Floor Finish (kN/m²)
                  <input type="number" step="0.25" min={0.5} max={2.5} value={floorFinishKnM2} onChange={e => setFloorFinishKnM2(Number(e.target.value) || 1.5)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Wind Vb (m/s)
                  <input type="number" step="1" min={33} max={55} value={basicWindSpeedMs} onChange={e => setBasicWindSpeedMs(Number(e.target.value) || 39)} className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]" />
                </label>

                <label className="flex flex-col gap-0.5 text-[11px] font-medium text-[#525866]">
                  Soil SBC (kN/m²)
                  <input
                    data-testid="input-soil-sbc"
                    type="number"
                    step="10"
                    min={80}
                    max={500}
                    value={sbcKnM2}
                    onChange={e => setSbcKnM2(Number(e.target.value) || 200)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-[11px]"
                  />
                </label>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="pt-2 border-t border-[#E2DDD5] flex flex-col gap-1.5">
              <ArgonButton
                data-testid="structural-generate-best-btn"
                variant="primary"
                disabled={busy}
                onClick={handleGenerateBest}
                className="w-full !bg-[#B45309] hover:!bg-[#92400E]"
              >
                {busy ? 'Computing...' : 'Generate Best Structure'}
              </ArgonButton>

              <ArgonButton
                data-testid="structural-analyze-btn"
                variant="secondary"
                disabled={busy}
                onClick={runAnalysis}
                className="w-full"
              >
                {busy ? 'Solving FEA...' : 'Run / Re-Analyze'}
              </ArgonButton>

              <ArgonButton
                variant="secondary"
                disabled={busy || !result}
                onClick={optimizeSections}
                className="w-full"
              >
                Auto-Optimize Sections
              </ArgonButton>

              <ArgonButton
                data-testid="structural-open-cad-btn"
                variant="secondary"
                disabled={busy || !result}
                onClick={handleOpenDetailingInCad}
                className="w-full border-amber-300 bg-amber-50 text-[#92400E] hover:bg-amber-100"
              >
                Open Detailing in CAD Editor
              </ArgonButton>

              <div className="grid grid-cols-3 gap-1 pt-1">
                <ArgonButton
                  variant="secondary"
                  disabled={busy || !result}
                  onClick={() => handleDownloadFile('report.pdf', 'structural-analysis-report.pdf')}
                  className="text-[10px] px-1.5 py-1"
                  title="Download Structural PDF Report"
                >
                  Download Structural PDF
                </ArgonButton>
                <ArgonButton
                  data-testid="structural-download-bbs-btn"
                  variant="secondary"
                  disabled={busy || !result}
                  onClick={() => handleDownloadFile('bbs.csv', 'structural-bar-bending-schedule.csv')}
                  className="text-[10px] px-1.5 py-1"
                  title="Download Construction BBS CSV"
                >
                  BBS CSV
                </ArgonButton>
                <ArgonButton
                  data-testid="structural-download-dxf-btn"
                  variant="secondary"
                  disabled={busy || !result}
                  onClick={() => handleDownloadFile('detailing.dxf', 'structural-detailing-bbs.dxf')}
                  className="text-[10px] px-1.5 py-1"
                  title="Download Structural Detailing DXF"
                >
                  Detailing DXF
                </ArgonButton>
              </div>
            </div>
          </div>

          {optimizeNote && (
            <p className="mt-2 rounded bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
              {optimizeNote}
            </p>
          )}
          {cadBridgeNote && (
            <p className="mt-1.5 rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
              {cadBridgeNote}
            </p>
          )}
          {error && <p className="mt-2 text-xs text-red-700 font-medium">{error}</p>}
        </ArgonCard>
      </div>

      {/* ── RIGHT WORKSPACE: SCORECARD, KPIS, 5 INTERNAL SUB-VIEWS ── */}
      <div className="space-y-4 min-w-0">
        {/* Global Status Banner + Structural Rating 0-100 Badge + Exact 7 KPI Cards */}
        <ArgonCard className="p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2DDD5]">
            <div className="flex flex-wrap items-center gap-2 relative">
              <ArgonBadge variant={statusBadgeVariant(result?.overallStatus)}>
                {result?.overallStatus ?? (busy ? 'SOLVING' : 'READY')}
              </ArgonBadge>

              {result?.structuralRating && (
                <div className="relative">
                  <button
                    type="button"
                    data-testid="structural-rating-badge"
                    onClick={() => setShowScorecardPopover(prev => !prev)}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-bold border transition ${
                      result.structuralRating.totalScore >= 85
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : result.structuralRating.totalScore >= 68
                          ? 'bg-amber-50 text-amber-800 border-amber-300'
                          : 'bg-red-50 text-red-800 border-red-300'
                    }`}
                  >
                    <span>Rating: {result.structuralRating.totalScore}/100</span>
                    <span className="px-1.5 py-0.2 rounded bg-white/80 font-mono text-[11px]">
                      Grade {result.structuralRating.grade}
                    </span>
                  </button>

                  {showScorecardPopover && (
                    <div
                      data-testid="structural-scorecard-popover"
                      className="absolute left-0 top-8 z-30 w-80 rounded-lg border border-[#E2DDD5] bg-white p-3 shadow-xl text-xs"
                    >
                      <div className="flex items-center justify-between border-b border-[#E2DDD5] pb-1.5 mb-2">
                        <span className="font-bold text-[#181D23]">5-Pillar Structural Scorecard</span>
                        <button type="button" onClick={() => setShowScorecardPopover(false)} className="text-[#525866] hover:text-[#181D23]">
                          ×
                        </button>
                      </div>
                      <div className="space-y-2">
                        {result.structuralRating.pillars.map(p => (
                          <div key={p.id} className="space-y-0.5">
                            <div className="flex justify-between font-semibold text-[#181D23]">
                              <span>{p.label}</span>
                              <span>{p.score}/{p.maxScore}</span>
                            </div>
                            <div className="h-1.5 w-full rounded bg-[#F1EEE8] overflow-hidden">
                              <div
                                className="h-full bg-[#B45309]"
                                style={{ width: `${Math.min(100, (p.score / p.maxScore) * 100)}%` }}
                              />
                            </div>
                            <p className="text-[10px] text-[#525866]">{p.details[0]}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <span className="text-xs font-semibold text-[#181D23]">
                {result
                  ? `${result.designCode} · Zone ${result.seismicZone} · ${result.concreteGrade} (${result.concreteDensityKnM3 ?? 25} kN/m³) · ${result.steelGrade} (${result.steelDensityKgM3 ?? 7850} kg/m³)`
                  : 'Running initial 3D FEA frame + shear-wall calculation...'}
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] font-mono text-[#525866]">
              <span>W = {result?.seismicWeightKn ?? '—'} kN</span>
              <span>·</span>
              <span>Intensity = {result?.boq?.steelIntensityKgM3 ?? '—'} kg/m³</span>
            </div>
          </div>

          <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2.5 text-xs">
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Columns Analyzed</dt>
              <dd className="text-sm font-bold text-[#181D23] tabular-nums">{result ? result.columnsAnalyzed : '—'}</dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Beams Analyzed</dt>
              <dd className="text-sm font-bold text-[#181D23] tabular-nums">{result ? result.beamsAnalyzed : '—'}</dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Base Shear (kN)</dt>
              <dd data-testid="kpi-base-shear" className="text-sm font-bold text-[#181D23] tabular-nums">{result?.baseShearKn?.toFixed(1) ?? '—'}</dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Max Drift Ratio</dt>
              <dd className="text-sm font-bold text-[#181D23] tabular-nums">{result?.maxDriftRatio !== undefined ? result.maxDriftRatio.toFixed(5) : '—'}</dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Max D/C Ratio</dt>
              <dd className="text-sm font-bold tabular-nums" style={{ color: result?.maxDcRatio !== undefined ? dcColor(result.maxDcRatio) : '#181D23' }}>
                {result?.maxDcRatio !== undefined ? result.maxDcRatio.toFixed(3) : '—'}
              </dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Concrete (m³)</dt>
              <dd className="text-sm font-bold text-[#181D23] tabular-nums">{result?.concreteM3?.toFixed(1) ?? '—'}</dd>
            </div>
            <div className="rounded bg-[#FAF8F5] px-2.5 py-1.5 border border-[#E2DDD5]">
              <dt className="text-[10px] text-[#525866]">Steel (MT)</dt>
              <dd data-testid="kpi-steel-mt" className="text-sm font-bold text-[#181D23] tabular-nums">{result?.steelMt?.toFixed(2) ?? '—'}</dd>
            </div>
          </dl>
        </ArgonCard>

        {/* Internal 5 Sub-View Navigation Bar (Keeps Top Bar Strictly 7 Tabs!) */}
        <div
          data-testid="structural-subview-tabs"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2DDD5] bg-white px-3 py-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['3d-rebar', '3D Concrete & Rebar'],
              ['heatmap', 'Utilization Heatmap'],
              ['diagrams', 'BMD / SFD & Drift'],
              ['bbs', 'Rebar & BBS Schedule'],
              ['shear-footings', 'Lift Core & Footings'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                data-testid={`structural-subview-${id}`}
                onClick={() => setSubView(id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                  subView === id
                    ? 'bg-[#181D23] text-white shadow-sm'
                    : 'bg-[#F7F5F0] text-[#525866] hover:bg-[#EAE6DF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-[#525866]">Floor:</span>
            <select
              value={selectedFloorIdx}
              onChange={e => setSelectedFloorIdx(Number(e.target.value))}
              className="rounded border border-[#E2DDD5] bg-white px-2 py-1 text-xs"
            >
              {floorOptions.map((name, idx) => (
                <option key={idx} value={idx}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Sub-View 1: 3D Concrete & Rebar + Synchronized Live Utilization Heatmap */}
        {subView === '3d-rebar' && result && (
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            {result.structural3dModel ? (
              <Structural3DRebarViewer model={result.structural3dModel} stories={result.stories ?? []} />
            ) : (
              <ArgonCard className="p-4">No 3D concrete/rebar geometry available.</ArgonCard>
            )}

            <ArgonCard className="p-3">
              <div className="flex items-center justify-between pb-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#181D23]">Live Framing Utilization</h3>
                  <p className="text-[11px] text-[#525866]">{floorOptions[selectedFloorIdx]} · Click member to inspect</p>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-semibold">
                  <span className="text-emerald-700">● &lt;0.70</span>
                  <span className="text-amber-600">● 0.70–0.95</span>
                  <span className="text-red-600">● &gt;0.95</span>
                </div>
              </div>
              {heatmapSvg}
              {result.irregularity && result.irregularity.warnings.length > 0 && (
                <div className="mt-2.5 rounded border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 space-y-0.5">
                  {result.irregularity.warnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
              )}
            </ArgonCard>
          </div>
        )}

        {/* Sub-View 2: Full-Size Utilization Heatmap */}
        {subView === 'heatmap' && result && (
          <ArgonCard className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-[#181D23]">Framing Plan Utilization Heatmap ({floorOptions[selectedFloorIdx]})</h3>
                <p className="text-xs text-[#525866]">Click any beam or column to inspect its BMD / SFD in Diagrams view</p>
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold">
                <span className="text-emerald-700">Safe (&lt;0.70)</span>
                <span className="text-amber-600">Warn (0.70–0.95)</span>
                <span className="text-red-600">Fail (&gt;0.95)</span>
              </div>
            </div>
            <div className="[&_svg]:h-[420px]">{heatmapSvg}</div>
          </ArgonCard>
        )}

        {/* Sub-View 3: BMD / SFD & Story Drift */}
        {subView === 'diagrams' && result && (
          <div className="grid gap-4 xl:grid-cols-2">
            <ArgonCard className="p-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#181D23]">IS 1893 Story Drift Profile</h3>
                <span className="text-[11px] text-[#525866]">Limit 0.0040 · Stilt K-Ratio {result.irregularity?.stiltStiffnessRatio?.toFixed(2) ?? '1.00'}</span>
              </div>
              <svg
                data-testid="structural-drift-profile"
                viewBox="0 0 360 280"
                className="w-full h-72 rounded bg-[#FAF9F6] border border-[#E2DDD5]"
              >
                {(() => {
                  const stories = result.stories ?? [];
                  const maxDrift = Math.max(0.0045, ...stories.map(s => s.driftRatio));
                  const plotLeft = 56;
                  const plotRight = 320;
                  const plotTop = 20;
                  const plotBottom = 240;
                  const xScale = (d: number) => plotLeft + (d / maxDrift) * (plotRight - plotLeft);
                  const yScale = (idx: number) =>
                    stories.length <= 1 ? plotTop + 60 : plotBottom - ((idx + 1) / stories.length) * (plotBottom - plotTop);
                  const limitX = xScale(0.0040);
                  const polyPoints = [
                    `${plotLeft},${plotBottom}`,
                    ...stories.map((st, idx) => `${xScale(st.driftRatio).toFixed(1)},${yScale(idx).toFixed(1)}`),
                  ].join(' ');
                  return (
                    <>
                      <line x1={plotLeft} y1={plotBottom} x2={plotRight} y2={plotBottom} stroke="#94A3B8" strokeWidth="1" />
                      <line x1={plotLeft} y1={plotTop} x2={plotLeft} y2={plotBottom} stroke="#94A3B8" strokeWidth="1" />
                      <line x1={limitX} y1={plotTop} x2={limitX} y2={plotBottom} stroke="#EF4444" strokeDasharray="5 4" strokeWidth="1.5" />
                      <text x={limitX - 64} y={plotTop + 12} fontSize="10" fill="#EF4444" fontWeight="700">Limit 0.0040</text>
                      <polyline fill="none" stroke="#B45309" strokeWidth="2.8" strokeLinejoin="round" points={polyPoints} />
                      {stories.map((st, idx) => {
                        const cx = xScale(st.driftRatio);
                        const cy = yScale(idx);
                        return (
                          <g key={st.storyIndex}>
                            <text x={6} y={cy + 3} fontSize="9.5" fill="#475569">{st.storyName.slice(0, 9)}</text>
                            <circle cx={cx} cy={cy} r={4.5} fill={st.driftRatio > 0.0040 ? '#EF4444' : '#10B981'} stroke="#FFF" strokeWidth="1.5" />
                          </g>
                        );
                      })}
                    </>
                  );
                })()}
              </svg>
            </ArgonCard>

            <ArgonCard className="p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-[#E2DDD5]">
                <span className="text-xs font-bold uppercase tracking-wide text-[#181D23]">Member BMD / SFD</span>
                <div className="flex gap-2">
                  <select
                    value={caseIndex}
                    onChange={e => setCaseIndex(Number(e.target.value))}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-0.5 text-xs"
                  >
                    {result.cases.map((c, idx) => (
                      <option key={c.id} value={idx}>{c.id}</option>
                    ))}
                  </select>
                  <select
                    value={selectedMemberRef}
                    onChange={e => setSelectedMemberId(e.target.value)}
                    className="rounded border border-[#E2DDD5] bg-white px-2 py-0.5 text-xs"
                  >
                    {(activeCase?.members ?? []).slice(0, 60).map(m => (
                      <option key={m.id} value={m.id}>{m.id}</option>
                    ))}
                  </select>
                </div>
              </div>
              {activeCase && selectedMemberRef ? (
                <MemberDiagramPanel
                  endpoint={endpoint}
                  loadCaseId={activeCase.id}
                  members={activeCase.members}
                  selectedMemberId={selectedMemberRef}
                  onSelectMember={setSelectedMemberId}
                />
              ) : null}
            </ArgonCard>
          </div>
        )}

        {/* Sub-View 4: Bar Bending Schedule (BBS) & Column/Beam Rebar Tables */}
        {subView === 'bbs' && result && (
          <div className="space-y-4">
            {result.bbs && (
              <ArgonCard className="p-3">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E2DDD5]">
                  <div>
                    <h3 className="text-sm font-bold text-[#181D23]">Construction Bar Bending Schedule (BBS)</h3>
                    <p className="text-xs text-[#525866]">
                      Total BBS Steel: <strong>{result.bbs.totalSteelKg} kg ({result.bbs.totalSteelMt} MT)</strong> @ {result.bbs.steelDensityKgM3} kg/m³ · Concrete {result.bbs.totalConcreteM3} m³ · Intensity {result.bbs.steelIntensityKgM3} kg/m³
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(['ALL', 'Column', 'Beam', 'ShearWall', 'Slab', 'Footing'] as const).map(cat => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setBbsFilterType(cat)}
                        className={`px-2 py-1 rounded text-[11px] font-semibold ${
                          bbsFilterType === cat ? 'bg-[#B45309] text-white' : 'bg-[#F7F5F0] text-[#525866]'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Diameter Rollup Strip */}
                <div className="flex flex-wrap gap-2 py-2.5">
                  {result.bbs.byDiameter.map(d => (
                    <div key={d.diameterMm} className="rounded border border-[#E2DDD5] bg-[#FAF8F5] px-2.5 py-1 text-[11px]">
                      <span className="font-bold text-[#181D23]">{d.label}</span>
                      <span className="ml-2 font-mono text-[#525866]">{d.totalLengthM.toFixed(1)}m · {d.totalWeightKg.toFixed(0)} kg</span>
                    </div>
                  ))}
                </div>

                <div className="overflow-x-auto max-h-80">
                  <table data-testid="bbs-schedule-table" className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-[#FAF8F5] border-b border-[#E2DDD5] text-[#525866]">
                      <tr>
                        <th className="py-1.5 px-2">Bar Mark</th>
                        <th className="py-1.5 px-2">Type</th>
                        <th className="py-1.5 px-2">Story</th>
                        <th className="py-1.5 px-2">Shape</th>
                        <th className="py-1.5 px-2">Dia</th>
                        <th className="py-1.5 px-2">No. Bars</th>
                        <th className="py-1.5 px-2">Cut (mm)</th>
                        <th className="py-1.5 px-2">Total (m)</th>
                        <th className="py-1.5 px-2">Unit (kg/m)</th>
                        <th className="py-1.5 px-2">Weight (kg)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE4]">
                      {filteredBbsEntries.slice(0, 120).map(e => (
                        <tr key={e.barMark} className="hover:bg-[#FAF8F5]">
                          <td className="py-1 px-2 font-mono font-semibold text-[#181D23]">{e.barMark}</td>
                          <td className="py-1 px-2">{e.memberType}</td>
                          <td className="py-1 px-2">{e.story}</td>
                          <td className="py-1 px-2 font-mono text-[10px]">{e.shapeCode}</td>
                          <td className="py-1 px-2 font-mono">#{e.diameterMm}</td>
                          <td className="py-1 px-2 tabular-nums">{e.barCount}</td>
                          <td className="py-1 px-2 tabular-nums">{e.cutLengthMm}</td>
                          <td className="py-1 px-2 tabular-nums">{e.totalLengthM.toFixed(2)}</td>
                          <td className="py-1 px-2 tabular-nums">{e.unitWeightKgM.toFixed(3)}</td>
                          <td className="py-1 px-2 font-semibold tabular-nums">{e.totalWeightKg.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </ArgonCard>
            )}
          </div>
        )}

        {/* Sub-View 5: Lift-Core Shear Walls, Irregularity & Footings */}
        {subView === 'shear-footings' && result && (
          <div className="space-y-4">
            {result.irregularity && (
              <ArgonCard className="p-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-[#181D23] mb-2">
                  IS 1893:2016 Plan Irregularity, Torsion & Soft-Story Compliance
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded bg-[#FAF8F5] p-2 border border-[#E2DDD5]">
                    <span className="text-[10px] text-[#525866] block">Building Shape</span>
                    <strong>{result.irregularity.buildingShape}</strong>
                  </div>
                  <div className="rounded bg-[#FAF8F5] p-2 border border-[#E2DDD5]">
                    <span className="text-[10px] text-[#525866] block">Re-entrant Projection</span>
                    <strong>{Math.round(Math.max(result.irregularity.reEntrantRatioX, result.irregularity.reEntrantRatioY) * 100)}% (lim 15%)</strong>
                  </div>
                  <div className="rounded bg-[#FAF8F5] p-2 border border-[#E2DDD5]">
                    <span className="text-[10px] text-[#525866] block">Max Torsion Ratio</span>
                    <strong>{result.irregularity.maxTorsionRatio.toFixed(2)} (lim 1.20)</strong>
                  </div>
                  <div className="rounded bg-[#FAF8F5] p-2 border border-[#E2DDD5]">
                    <span className="text-[10px] text-[#525866] block">Stilt Stiffness Ratio</span>
                    <strong className={result.irregularity.stiltSoftStorySafe ? 'text-emerald-700' : 'text-red-700'}>
                      {result.irregularity.stiltStiffnessRatio.toFixed(2)} {result.irregularity.stiltSoftStorySafe ? '(PASS >= 0.70)' : '(SOFT STORY)'}
                    </strong>
                  </div>
                </div>
              </ArgonCard>
            )}

            <ArgonCard className="p-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#181D23] mb-2">
                Lift-Core & Stair Shear Walls (IS 456 + IS 13920 Cl. 10)
              </h3>
              {result.shearWalls && result.shearWalls.length > 0 ? (
                <div className="overflow-x-auto max-h-64">
                  <table data-testid="shear-wall-schedule-table" className="w-full text-left text-xs border-collapse">
                    <thead className="bg-[#FAF8F5] border-b border-[#E2DDD5] text-[#525866]">
                      <tr>
                        <th className="py-1.5 px-2">Wall</th>
                        <th className="py-1.5 px-2">Core</th>
                        <th className="py-1.5 px-2">Story</th>
                        <th className="py-1.5 px-2">L × T (mm)</th>
                        <th className="py-1.5 px-2">Vu (kN)</th>
                        <th className="py-1.5 px-2">D/C</th>
                        <th className="py-1.5 px-2">Web Curtains</th>
                        <th className="py-1.5 px-2">Boundary Element</th>
                        <th className="py-1.5 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F0ECE4]">
                      {result.shearWalls.map(sw => (
                        <tr key={sw.id}>
                          <td className="py-1 px-2 font-semibold">{sw.id}</td>
                          <td className="py-1 px-2">{sw.coreId} ({sw.coreShape})</td>
                          <td className="py-1 px-2">{sw.floorName}</td>
                          <td className="py-1 px-2 font-mono">{sw.lengthMm}×{sw.thicknessMm}</td>
                          <td className="py-1 px-2 tabular-nums">{sw.vuKn.toFixed(1)}</td>
                          <td className="py-1 px-2 font-semibold" style={{ color: dcColor(sw.dcRatio) }}>{sw.dcRatio.toFixed(3)}</td>
                          <td className="py-1 px-2">{sw.verticalCurtain}</td>
                          <td className="py-1 px-2">{sw.boundaryElementBars} / {sw.boundaryHoops}</td>
                          <td className="py-1 px-2"><ArgonBadge variant={statusBadgeVariant(sw.status)}>{sw.status}</ArgonBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-[#525866]">No dedicated lift/stair core enclosed shear walls detected in this frame fixture; pure MRF columns carry 100% lateral shear.</p>
              )}
            </ArgonCard>

            <ArgonCard className="p-3">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#181D23] mb-2">
                Foundation Footings & Bearing Schedule (SBC = {result.sbcKnM2 ?? sbcKnM2} kN/m²)
              </h3>
              <div className="overflow-x-auto max-h-60">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF8F5] border-b border-[#E2DDD5] text-[#525866]">
                    <tr>
                      <th className="py-1.5 px-2">Footing</th>
                      <th className="py-1.5 px-2">Column</th>
                      <th className="py-1.5 px-2">Size L×W (m)</th>
                      <th className="py-1.5 px-2">Depth (mm)</th>
                      <th className="py-1.5 px-2">Service (kN)</th>
                      <th className="py-1.5 px-2">Bearing (kPa)</th>
                      <th className="py-1.5 px-2">Punch D/C</th>
                      <th className="py-1.5 px-2">Bottom Mesh</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F0ECE4]">
                    {(result.footings ?? []).map(f => (
                      <tr key={f.footingId}>
                        <td className="py-1 px-2 font-semibold">{f.footingId}</td>
                        <td className="py-1 px-2">{f.columnTag}</td>
                        <td className="py-1 px-2 font-mono">{f.lengthM.toFixed(1)} × {f.widthM.toFixed(1)}</td>
                        <td className="py-1 px-2 tabular-nums">{f.depthMm}</td>
                        <td className="py-1 px-2 tabular-nums">{f.serviceLoadKn.toFixed(1)}</td>
                        <td className="py-1 px-2 tabular-nums">{f.bearingPressureKpa.toFixed(1)}</td>
                        <td className="py-1 px-2 tabular-nums">{(f.punchingShearDc ?? 0).toFixed(2)}</td>
                        <td className="py-1 px-2">{f.rebar}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ArgonCard>
          </div>
        )}
      </div>
    </div>
  );
}
