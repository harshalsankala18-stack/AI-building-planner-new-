import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canonicalBuildingHash, type Building } from '@ai-floor-planner/core';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Coins,
  Crosshair,
  Download,
  Droplets,
  Eye,
  FileSpreadsheet,
  FileText,
  Flame,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Wand2,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { authService } from '../../services/auth-service';
import { Bim3DCoordinationViewer, type ArchShellMode } from './Bim3DCoordinationViewer';
import { BimElementInspector } from './BimElementInspector';
import { EngineeringAiAdvisorDrawer } from '../shared-3d/EngineeringAiAdvisorDrawer';
import type {
  BimApiResponse,
  BimClashItem,
  BimCopilotResponseUi,
  BimDiscipline,
  BimElementMeta,
  BimLayerVisibility,
  BimPoint3D,
  BimSectionAxis,
  BimViewerTelemetry,
  FragStreamStatusUi,
  ImportedIfcModel,
  IndianCodeRegime,
} from './bim-types';
import type { FragStreamWorkerResponse } from './fragStreamWorker';

export interface BimMepWorkspaceProps {
  building: Building;
  activeFloorId?: string;
  onActiveFloorChange?: (floorId: string) => void;
}

type BimSubView = '3d' | 'clashes' | 'bwic' | 'schedules' | 'ids' | 'boq';
type ScheduleTab = 'plumbing' | 'electrical' | 'hvac' | 'fire';

const DISCIPLINE_ITEMS: ReadonlyArray<{
  id: BimDiscipline;
  label: string;
  dotClass: string;
}> = [
  { id: 'ARCH', label: 'Arch', dotClass: 'bg-stone-400' },
  { id: 'STRUCT', label: 'Struct', dotClass: 'bg-slate-500' },
  { id: 'PLUMBING', label: 'Plumbing', dotClass: 'bg-[#009e60]' },
  { id: 'ELECTRICAL', label: 'Electrical', dotClass: 'bg-amber-500' },
  { id: 'HVAC', label: 'HVAC', dotClass: 'bg-sky-400' },
  { id: 'FIRE', label: 'Fire', dotClass: 'bg-red-600' },
];

function fmtMoney(amount: number, currency: 'INR' | 'USD'): string {
  if (currency === 'USD') return `$${Math.round(amount).toLocaleString('en-US')}`;
  if (amount >= 10_000_000) return `INR ${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `INR ${(amount / 100_000).toFixed(2)} L`;
  return `INR ${Math.round(amount).toLocaleString('en-US')}`;
}

const CLASH_KIND_LABELS: Record<string, string> = {
  MEP_VS_BEAM: 'MEP vs Beam',
  MEP_VS_COLUMN: 'MEP vs Column',
  MEP_VS_SLAB: 'MEP vs Slab',
  MEP_VS_SHEAR_WALL: 'MEP vs Shear Wall',
  PIPE_VS_PIPE: 'Pipe vs Pipe',
  PIPE_VS_DUCT: 'Pipe vs Duct',
  HVAC_VS_FIRE: 'HVAC vs Fire',
  ELEC_VS_PLUMBING: 'Electrical vs Plumbing',
  HV_VS_ELV: 'HV vs ELV Separation',
  MAINTENANCE_CLEARANCE: 'Maintenance Clearance',
  VAV_AHU_FILTER_PULL: 'AHU / IDU Service Access',
  PANEL_DOOR_SWING: 'Panel Door Clearance',
  FIRE_DAMPER_ACCESS: 'Fire Damper Access',
  VALVE_HANDLE: 'Valve Handle Access',
};

function formatClashKindLabel(raw: string): string {
  return CLASH_KIND_LABELS[raw] ?? raw.replace(/_/g, ' ');
}

function formatGroupKeyLabel(rawKey: string): string {
  if (rawKey.startsWith('Maintenance · ')) {
    const suffix = rawKey.slice('Maintenance · '.length);
    return `Maintenance · ${formatClashKindLabel(suffix)}`;
  }
  return rawKey;
}

export const BimMepWorkspace: React.FC<BimMepWorkspaceProps> = ({ building, activeFloorId, onActiveFloorChange }) => {
  const [model, setModel] = useState<BimApiResponse | null>(null);
  const [importedModel, setImportedModel] = useState<ImportedIfcModel | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [isDownloading, setIsDownloading] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [subView, setSubView] = useState<BimSubView>('3d');
  const [scheduleTab, setScheduleTab] = useState<ScheduleTab>('plumbing');
  const [clashGrouping, setClashGrouping] = useState<'list' | 'byRun' | 'byLevelGrid' | 'byZone' | 'byPhysicalConflict'>('list');
  const [currency, setCurrency] = useState<'INR' | 'USD'>('INR');
  const [codeRegime, setCodeRegime] = useState<IndianCodeRegime>('NBC_2016');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [layerVisibility, setLayerVisibility] = useState<BimLayerVisibility>({
    ARCH: true,
    STRUCT: true,
    PLUMBING: true,
    ELECTRICAL_HV: true,
    ELECTRICAL_ELV: true,
    HVAC: true,
    FIRE: true,
    BWIC_SLEEVES: true,
    CLEARANCE_ZONES: true,
    BCF_ISSUES: true,
  });
  const [archMode, setArchMode] = useState<ArchShellMode>('ghost');
  const [activeStoryIndex, setActiveStoryIndex] = useState<number | null>(null);
  const [sectionRatio, setSectionRatio] = useState<number>(100);
  const [sectionAxis, setSectionAxis] = useState<BimSectionAxis>('y');
  const [fragStatus, setFragStatus] = useState<FragStreamStatusUi>({
    status: 'idle',
    compressedByteLength: 0,
    rawByteLength: 0,
    guidCount: 0,
    categoryCount: 0,
    representationCount: 0,
    elapsedMs: 0,
  });
  const [viewerStats, setViewerStats] = useState<BimViewerTelemetry | null>(null);
  const fragWorkerRef = useRef<Worker | null>(null);
  const fragReqIdRef = useRef(0);
  const [focusPoint, setFocusPoint] = useState<BimPoint3D | null>(null);
  const [selectedElement, setSelectedElement] = useState<BimElementMeta | null>(null);
  const [selectedClash, setSelectedClash] = useState<BimClashItem | null>(null);

  // Stage X + Phase 3: Sandboxed IfcMCP + QuickJS BIM Copilot
  const [aiAdvisorOpen, setAiAdvisorOpen] = useState(false);
  const [aiAdvisorBusy, setAiAdvisorBusy] = useState(false);
  const [aiAdvisorError, setAiAdvisorError] = useState<string | null>(null);
  const [aiAdvisorData, setAiAdvisorData] = useState<BimCopilotResponseUi | null>(null);

  // Phase 2: Native IfcOpenShell 4-layer Validation + IfcTester IDS 1.0 audit
  const [phase2AuditBusy, setPhase2AuditBusy] = useState(false);
  const [phase2AuditResult, setPhase2AuditResult] = useState<{
    overallPassed: boolean;
    layer1StepSyntax: boolean;
    layer2ExpressErrorCount: number;
    layer3GherkinPassed: boolean;
    layer4IdsPassed: boolean;
    idsTitle?: string;
    totalSpecifications?: number;
    passedSpecifications?: number;
    specifications?: readonly { name: string; status: boolean; totalApplicable: number; totalPassed?: number; totalPass?: number }[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [isCoordinated, setIsCoordinated] = useState(false);

  const projectId = building.projectId || building.id || 'default-bim';

  const sourceHash = useMemo(() => canonicalBuildingHash(building), [building]);
  const runBuild = useCallback(
    async (opts?: {
      rerouteClashes?: boolean;
      targetCurrency?: 'INR' | 'USD';
      targetCodeRegime?: IndianCodeRegime;
      forceRebuild?: boolean;
    }) => {
      const curr = opts?.targetCurrency ?? currency;
      const regime = opts?.targetCodeRegime ?? codeRegime;
      const reroute = opts?.rerouteClashes ?? isCoordinated;
      const seq = ++requestSeqRef.current;
      setPhase2AuditResult(null);
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;

      if (opts?.rerouteClashes) setIsRerouting(true);
      else setIsLoading(true);
      setErrorMsg(null);

      try {
        const endpoint = opts?.rerouteClashes
          ? `/api/projects/${encodeURIComponent(projectId)}/bim/auto-reroute`
          : `/api/projects/${encodeURIComponent(projectId)}/bim/build`;

        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'include',
          signal: ctrl.signal,
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            building,
            currency: curr,
            codeRegime: regime,
            rerouteClashes: reroute,
            forceRebuild: Boolean(opts?.forceRebuild),
            useIfcOpenShell: true,
          }),
        });

        const data = await res.json();
        if (seq !== requestSeqRef.current) return;
        if (!res.ok) {
          throw new Error(data?.error?.message || `BIM coordination request failed (${res.status})`);
        }
        const apiModel = data as BimApiResponse;
        if (apiModel.sourceRevisionHash !== sourceHash) {
          throw new Error('BIM source differs from this building revision. Refresh before coordination.');
        }
        if (apiModel.reviewOnly) {
          const audit = apiModel.metrics?.routingIntegrity;
          const links = audit?.lostConnectionIds.length ?? 0;
          const slopes = audit?.gravitySlopeDeficitIds.length ?? 0;
          const reason = apiModel.idsAudit.blockingReasons?.join(' ') || 'Review required.';
          throw new Error(`Reroute blocked. Original model retained. ${apiModel.clashes.length} remaining conflicts, ${links} lost connections and ${slopes} slope failures. ${reason}`);
        }
        setModel(apiModel);
        setSelectedClash(null);
        const nowCoordinated = apiModel.idsAudit.coordinationReady === true &&
          apiModel.rerouteSummary?.hardClashesAfter === 0 &&
          !apiModel.clashes.some(clash => clash.severity === 'HARD');
        setIsCoordinated(nowCoordinated);

        const basementAcUnitCount =
          apiModel.mep.equipment.filter(
            (eq) =>
              /HVAC_IDU|HVAC_ODU/i.test(eq.kind) &&
              /basement|stilt|roof|terrace/i.test(eq.storyName || ''),
          ).length +
          apiModel.mep.segments.filter(
            (seg) =>
              /HVAC_REFRIGERANT/i.test(seg.kind) &&
              /basement|stilt|roof|terrace/i.test(seg.storyName || ''),
          ).length;

        (window as unknown as { __STAGE_Y_BIM_METRICS__?: Record<string, unknown> }).__STAGE_Y_BIM_METRICS__ = {
          hardClashesCount: apiModel.clashes.filter((c) => c.severity === 'HARD').length,
          hardClashesAfter: apiModel.rerouteSummary.hardClashesAfter,
          minClearHeadroomMm: apiModel.rerouteSummary.minClearHeadroomMm,
          isCoordinated: nowCoordinated,
          basementAcUnitCount,
          bimScore: apiModel.idsAudit.bimScore,
        };

        if (opts?.rerouteClashes) {
          const rr = apiModel.rerouteSummary;
          setToastMsg(
            `Coordinated ${rr.segmentsModifiedCount} MEP runs · ${rr.hardClashesAfter} Hard Clashes · ${rr.minClearHeadroomMm}mm min headroom`,
          );
          setTimeout(() => setToastMsg(null), 5000);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError' || seq !== requestSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : 'Unable to build OpenBIM model');
      } finally {
        if (seq === requestSeqRef.current) {
          setIsLoading(false);
          setIsRerouting(false);
        }
      }
    },
    [building, currency, isCoordinated, projectId, sourceHash, codeRegime],
  );

  // Initial Federated Build on mount or building/structural revision change (preserves cached coordination unless model mutates)
  const prevVersionRef = useRef<string | null>(null);
  const prevProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    const sig = sourceHash;
    const isProjectSwitch = prevProjectIdRef.current !== null && prevProjectIdRef.current !== projectId;
    if (isProjectSwitch || prevVersionRef.current !== sig) {
      setSelectedClash(null);
      setSelectedElement(null);
      setFocusPoint(null);
      setPhase2AuditResult(null);
      delete (window as unknown as { __STAGE_Y_BIM_METRICS__?: unknown }).__STAGE_Y_BIM_METRICS__;
      setModel(null);
      setIsCoordinated(false);
    }
    prevProjectIdRef.current = projectId;
    const isNewRevision = isProjectSwitch || (prevVersionRef.current !== null && prevVersionRef.current !== sig);
    prevVersionRef.current = sig;
    void runBuild({ rerouteClashes: isNewRevision ? false : undefined, targetCurrency: currency, forceRebuild: isNewRevision });
    return () => {
      requestSeqRef.current++;
      abortRef.current?.abort();
    };
  }, [projectId, sourceHash]);

  // F / Esc keyboard shortcuts for Fullscreen canvas
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.key === 'f' || e.key === 'F') {
        setIsFullscreen(v => !v);
      } else if (e.key === 'Escape') {
        if (subView !== '3d') setSubView('3d');
        else if (isFullscreen) setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullscreen, subView]);

  const handleDownload = useCallback(
    async (
      action: 'export.ifc' | 'clashes.bcfzip' | 'boq-5d.csv' | 'cobie.csv' | 'cobie-2-4.xlsx' | 'ids-audit.json?format=xml' | 'report.pdf',
      fallbackName: string,
    ) => {
      const seq = requestSeqRef.current;
      setIsDownloading(action);
      setErrorMsg(null);
      try {
        const sep = action.includes('?') ? '&' : '?';
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/bim/${action}${sep}currency=${currency}&codeRegime=${codeRegime}`,
          {
            method: 'GET',
            credentials: 'include',
            headers: authService.getAuthHeaders(),
          },
        );
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson?.error?.message || `Download failed (${res.status})`);
        }
        if (res.headers.get('X-Source-Revision-Hash') !== sourceHash) throw new Error('Stale BIM download. Refresh the model.');
        const blob = await res.blob();
        if (seq !== requestSeqRef.current) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fallbackName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : `Failed to download ${fallbackName}`);
      } finally {
        setIsDownloading(null);
      }
    },
    [projectId, currency, codeRegime, sourceHash],
  );

  const runPhase2Validation = useCallback(async () => {
    const seq = requestSeqRef.current;
    setPhase2AuditResult(null);
    setPhase2AuditBusy(true);
    setErrorMsg(null);
    try {
      const qs = `currency=${currency}&codeRegime=${codeRegime}`;
      const [valRes, idsRes] = await Promise.all([
        fetch(`/api/projects/${encodeURIComponent(projectId)}/bim/validate.json?${qs}`, {
          credentials: 'include',
          headers: authService.getAuthHeaders(),
        }),
        fetch(`/api/projects/${encodeURIComponent(projectId)}/bim/ids-audit.json?${qs}`, {
          credentials: 'include',
          headers: authService.getAuthHeaders(),
        }),
      ]);
      if (!valRes.ok || !idsRes.ok) {
        const failure = !valRes.ok ? valRes : idsRes;
        const details = await failure.json().catch(() => null);
        throw new Error(details?.error?.message || `Validation failed (HTTP ${valRes.status}/${idsRes.status})`);
      }
      const valData = (await valRes.json()) as {
        overallPassed: boolean;
        layer1StepSyntax: boolean;
        layer2ExpressErrorCount: number;
        layer3GherkinPassed: boolean;
        layer4IdsPassed: boolean;
      };
      const idsData = (await idsRes.json()) as {
        title?: string;
        totalSpecifications?: number;
        passedSpecifications?: number;
        specifications?: readonly { name: string; status: boolean; totalApplicable: number; totalPassed?: number; totalPass?: number }[];
      };
      if (seq !== requestSeqRef.current) return;
      if ([valRes, idsRes].some(res => res.headers.get('X-Source-Revision-Hash') !== sourceHash)) {
        throw new Error('Validation came from a different revision. Refresh the model.');
      }
      setPhase2AuditResult({
        ...valData,
        idsTitle: idsData.title,
        totalSpecifications: idsData.totalSpecifications,
        passedSpecifications: idsData.passedSpecifications,
        specifications: idsData.specifications,
      });
    } catch (err) {
      if (seq === requestSeqRef.current) setErrorMsg(err instanceof Error ? err.message : 'Phase 2 validation audit failed');
    } finally {
      setPhase2AuditBusy(false);
    }
  }, [codeRegime, currency, projectId, sourceHash]);

  const handleUploadIfc = useCallback(
    async (file: File) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const ifcText = await file.text();
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bim/import-ifc`, {
          method: 'POST',
          credentials: 'include',
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ fileName: file.name, ifcText }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message || 'Could not inspect external IFC file.');
        }
        setImportedModel(data as ImportedIfcModel);
        setSubView('3d');
        setToastMsg(
          `Imported ${file.name} (${(data as ImportedIfcModel).schema} · ${(data as ImportedIfcModel).entityCount} entities via ${(data as ImportedIfcModel).engine})`,
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'External IFC import failed');
      } finally {
        setIsLoading(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    },
    [projectId],
  );

  const hardClashesCount = useMemo(
    () => model?.clashes.filter(c => c.severity === 'HARD').length ?? 0,
    [model],
  );

  const clearanceClashesCount = useMemo(
    () => model?.clashes.filter(c => c.severity === 'CLEARANCE').length ?? 0,
    [model],
  );

  // Phase 3: Stream pre-compiled server FlatBuffers .frag in dedicated WebWorker whenever BIM revision changes
  useEffect(() => {
    if (!model?.revisionId) return;
    if (typeof Worker === 'undefined') return;
    const reqId = ++fragReqIdRef.current;
    setFragStatus(prev => ({ ...prev, status: 'loading' }));

    let worker = fragWorkerRef.current;
    if (!worker) {
      worker = new Worker(new URL('./fragStreamWorker.ts', import.meta.url), { type: 'module' });
      fragWorkerRef.current = worker;
    }

    const onMessage = (ev: MessageEvent<FragStreamWorkerResponse>) => {
      const msg = ev.data;
      if (!msg || msg.requestId !== reqId) return;
      if (msg.ok) {
        setFragStatus({
          status: 'ready',
          compressedByteLength: msg.compressedByteLength,
          rawByteLength: msg.rawByteLength,
          guidCount: msg.guidCount,
          categoryCount: msg.categoryCount,
          representationCount: msg.representationCount,
          elapsedMs: msg.elapsedMs,
        });
        const winMetrics = (window as unknown as { __STAGE_Y_BIM_METRICS__?: Record<string, unknown> }).__STAGE_Y_BIM_METRICS__;
        if (winMetrics) {
          winMetrics.fragByteLength = msg.compressedByteLength;
          winMetrics.fragGuidCount = msg.guidCount;
        }
      } else {
        setFragStatus(prev => ({ ...prev, status: 'error', error: msg.error }));
      }
    };

    worker.addEventListener('message', onMessage);
    const fragUrl = `/api/projects/${encodeURIComponent(projectId)}/bim/model.frag?codeRegime=${encodeURIComponent(codeRegime)}`;
    worker.postMessage({
      requestId: reqId,
      url: fragUrl,
      headers: authService.getAuthHeaders(),
    });

    return () => {
      worker?.removeEventListener('message', onMessage);
    };
  }, [model?.revisionId, projectId, codeRegime]);

  useEffect(() => {
    return () => {
      fragWorkerRef.current?.terminate();
      fragWorkerRef.current = null;
    };
  }, []);

  const runBimAiAdvisor = useCallback(
    async (question?: string) => {
      setAiAdvisorBusy(true);
      setAiAdvisorError(null);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/bim/copilot`, {
          method: 'POST',
          credentials: 'include',
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            question,
            codeRegime,
            currency,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as Partial<BimCopilotResponseUi> & {
          error?: { message?: string };
        };
        if (!res.ok) throw new Error(data?.error?.message || `OpenBIM Copilot failed (${res.status})`);
        setAiAdvisorData({
          revisionId: data.revisionId,
          summary: data.summary || 'OpenBIM Copilot inspection complete.',
          costSavingOpportunities: data.costSavingOpportunities ?? [],
          mepOptimizations: data.mepOptimizations ?? [],
          toolCalls: data.toolCalls ?? [],
          svgPreview: data.svgPreview,
          sandboxUsed: data.sandboxUsed,
          mcpServerAvailable: data.mcpServerAvailable,
          answer: data.answer || '',
          model: data.model || 'vanto-ifcmcp+quickjs-sandbox',
        });
      } catch (err) {
        setAiAdvisorError(err instanceof Error ? err.message : String(err));
      } finally {
        setAiAdvisorBusy(false);
      }
    },
    [projectId, codeRegime, currency],
  );

  const coordReady = model?.idsAudit.coordinationReady === true && hardClashesCount === 0;
  const scoreToneClass = !coordReady
    ? 'bg-rose-600 text-white border-rose-500'
    : model?.idsAudit.badgeColor === 'emerald'
      ? 'bg-emerald-600 text-white border-emerald-500'
      : model?.idsAudit.badgeColor === 'amber'
        ? 'bg-amber-500 text-slate-950 border-amber-400'
        : 'bg-rose-600 text-white border-rose-500';

  const cycleArchMode = () => {
    setArchMode(m => (m === 'ghost' ? 'solid' : m === 'solid' ? 'hidden' : 'ghost'));
  };

  return (
    <div
      data-testid="bim-mep-workspace"
      className={`${
        isFullscreen ? 'fixed inset-0 z-[100]' : 'relative w-full h-full'
      } overflow-hidden bg-[#F7F5F0] text-[#181D23] select-none`}
    >
      {/* ── FULL-BLEED 3D OPENBIM & MEP VIEWPORT ── */}
      <Bim3DCoordinationViewer
        model={model}
        importedModel={importedModel}
        layerVisibility={layerVisibility}
        archMode={archMode}
        activeStoryIndex={activeStoryIndex}
        sectionRatio={sectionRatio}
        sectionAxis={sectionAxis}
        focusPoint={focusPoint}
        selectedId={selectedClash?.id ?? selectedElement?.id ?? null}
        suppressTooltip={subView !== '3d'}
        onViewerStats={setViewerStats}
        onSelectElement={(el) => {
          setSelectedClash(null);
          setSelectedElement(el);
        }}
        onSelectClash={(cl) => {
          setSelectedElement(null);
          setSelectedClash(cl);
        }}
      />

      {/* ── TOP FLOATING HUD: DISCIPLINES + LIVE KPIs + IMPORT + FULLSCREEN ── */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
        {/* Left: Discipline + Granular Band/BWIC/BCF toggles & Arch Shell mode */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl border border-[#E2DDD5] bg-white/92 backdrop-blur-md px-2 py-1.5 shadow-sm">
          {DISCIPLINE_ITEMS.map(d => {
            const active =
              d.id === 'ELECTRICAL'
                ? layerVisibility.ELECTRICAL_HV || layerVisibility.ELECTRICAL_ELV
                : layerVisibility[d.id];
            const toggleDisc = () => {
              if (d.id === 'ELECTRICAL') {
                const next = !(layerVisibility.ELECTRICAL_HV || layerVisibility.ELECTRICAL_ELV);
                setLayerVisibility(prev => ({ ...prev, ELECTRICAL_HV: next, ELECTRICAL_ELV: next }));
              } else {
                const k = d.id;
                setLayerVisibility(prev => ({ ...prev, [k]: !prev[k] }));
              }
            };
            return (
              <button
                key={d.id}
                type="button"
                data-testid={`bim-disc-${d.id.toLowerCase()}`}
                onClick={toggleDisc}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition border ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                    : 'bg-[#F7F5F0] text-[#5C6672] border-transparent hover:border-[#D5CFC4]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${d.dotClass}`} />
                <span>{d.label}</span>
              </button>
            );
          })}
          <span className="h-4 w-px bg-[#E2DDD5] mx-0.5" />
          {(
            [
              { key: 'ELECTRICAL_HV', label: 'HV', testId: 'bim-layer-hv' },
              { key: 'ELECTRICAL_ELV', label: 'ELV', testId: 'bim-layer-elv' },
              { key: 'BWIC_SLEEVES', label: 'BWIC', testId: 'bim-layer-bwic' },
              { key: 'CLEARANCE_ZONES', label: 'Clr', testId: 'bim-layer-clearance' },
              { key: 'BCF_ISSUES', label: 'BCF', testId: 'bim-layer-bcf' },
            ] as const
          ).map(chip => {
            const on = layerVisibility[chip.key];
            return (
              <button
                key={chip.key}
                type="button"
                data-testid={chip.testId}
                onClick={() => setLayerVisibility(prev => ({ ...prev, [chip.key]: !prev[chip.key] }))}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border transition ${
                  on
                    ? 'bg-teal-700 text-white border-teal-700'
                    : 'bg-[#F7F5F0] text-[#64748B] border-[#E2DDD5]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
          <button
            type="button"
            data-testid="bim-arch-mode-btn"
            onClick={cycleArchMode}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold bg-[#F7F5F0] text-[#334155] border border-[#E2DDD5] hover:bg-white transition ml-0.5"
            title="Toggle Architectural Shell: Ghost / Solid / Hide"
          >
            <Eye className="h-3 w-3 text-slate-600" />
            <span>Arch: {archMode === 'ghost' ? 'Ghost' : archMode === 'solid' ? 'Solid' : 'Hide'}</span>
          </button>
        </div>

        {/* Right: KPI Pills + IFC Upload + Refresh + Fullscreen */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
          {importedModel && (
            <div
              data-testid="bim-imported-banner"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-teal-900 text-white text-[11px] font-semibold shadow-sm"
            >
              <Boxes className="h-3.5 w-3.5 text-teal-300" />
              <span>
                Imported: {importedModel.fileName} ({importedModel.entityCount} entities · {importedModel.storeys.length} storeys)
              </span>
              <button
                type="button"
                data-testid="bim-clear-import-btn"
                onClick={() => setImportedModel(null)}
                className="ml-1 p-0.5 rounded hover:bg-white/20"
                title="Return to Federated Building Model"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {isLoading && !model && (
            <div
              data-testid="bim-pending-pill"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#E2DDD5] bg-white/95 text-[11px] font-bold text-slate-700 shadow-sm"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-600" />
              <span>Pending / Calculating...</span>
            </div>
          )}

          {model && (
            <>
              <button
                type="button"
                onClick={() => setSubView('clashes')}
                data-testid="bim-clash-kpi-pill"
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold shadow-sm transition ${
                  hardClashesCount === 0
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : 'bg-rose-50 text-rose-800 border-rose-300 hover:bg-rose-100'
                }`}
              >
                {hardClashesCount === 0 ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                )}
                <span>
                  {hardClashesCount === 0 ? '0 Hard Clashes' : `${hardClashesCount} Hard Clashes`}
                </span>
              </button>

              <div
                data-testid="bim-headroom-pill"
                className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold shadow-sm bg-white/92 backdrop-blur-md ${
                  model.minHeadroomMm >= 2400 ? 'border-[#E2DDD5] text-slate-800' : 'border-amber-300 text-amber-800 bg-amber-50'
                }`}
              >
                Clearance: <strong>{model.minHeadroomMm}mm</strong>
              </div>

              <div
                data-testid="bim-revision-badge"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#E2DDD5] bg-white/92 backdrop-blur-md text-[11px] font-medium text-[#475569] shadow-sm whitespace-nowrap"
                title={`Compiler: ${model.ifcVerification.compilerEngine === 'ifcopenshell' ? 'IfcOpenShell IFC4' : 'IFC4 Parity'} · ${model.ifcVerification.entityCount} IFC entities`}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-teal-700" />
                <span className="font-mono text-[10px] font-bold text-slate-800">
                  {model.revisionId ?? model.canonicalRevisionHash}
                </span>
                <span className="hidden xl:inline text-[10px] text-[#5C6672]">
                  · {model.ifcVerification.compilerEngine === 'ifcopenshell' ? 'IfcOpenShell' : 'IFC4'}
                </span>
              </div>

              <div
                data-testid="bim-code-regime-toggle"
                className="flex items-center rounded-xl border border-[#E2DDD5] bg-white/92 p-0.5 shadow-sm text-[10px] font-bold"
                title="Switch Indian High-Rise Code Regime"
              >
                {(['NBC_2016', 'NBCS_2026'] as const).map(rg => (
                  <button
                    key={rg}
                    type="button"
                    data-testid={`bim-regime-${rg.toLowerCase()}`}
                    onClick={() => {
                      setCodeRegime(rg);
                      void runBuild({
                        targetCodeRegime: rg,
                        rerouteClashes: isCoordinated,
                        forceRebuild: true,
                      });
                    }}
                    className={`px-2 py-1 rounded-lg transition ${
                      codeRegime === rg ? 'bg-slate-900 text-white' : 'text-[#5C6672] hover:text-[#181D23]'
                    }`}
                  >
                    {rg === 'NBC_2016' ? 'NBC 2016 (15m)' : 'NBCS 2026 (24m)'}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="bim-score-pill"
                onClick={() => setSubView('ids')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-[11px] font-extrabold shadow-sm transition ${scoreToneClass}`}
                title="View IDS 5-Pillar OpenBIM Audit"
              >
                <span>
                  {isLoading
                    ? 'Updating...'
                    : coordReady
                      ? `BIM Score ${model.idsAudit.bimScore}/100`
                      : `COORDINATION FAILED · Meta ${model.idsAudit.bimScore}/100`}
                </span>
              </button>
            </>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".ifc"
            data-testid="bim-import-ifc-input"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUploadIfc(f);
            }}
          />
          <button
            type="button"
            data-testid="bim-import-ifc-btn"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#E2DDD5] bg-white/95 hover:bg-white text-[11px] font-semibold text-[#181D23] shadow-sm transition"
            title="Inspect External .ifc STEP File"
          >
            <Upload className="h-3.5 w-3.5 text-amber-700" />
            <span>Import .IFC</span>
          </button>

          <button
            type="button"
            onClick={() => void runBuild({ rerouteClashes: isCoordinated })}
            className="p-1.5 rounded-xl border border-[#E2DDD5] bg-white/95 hover:bg-white text-[#5C6672] shadow-sm"
            title="Refresh Federated BIM Model"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-amber-700' : ''}`} />
          </button>

          <button
            type="button"
            data-testid="bim-fullscreen-btn"
            onClick={() => setIsFullscreen(v => !v)}
            className="p-1.5 rounded-xl border border-[#E2DDD5] bg-white/95 hover:bg-white text-[#181D23] shadow-sm"
            title="Toggle Fullscreen (F)"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* ── RIGHT FLOATING STORY ISOLATION & SECTION CUT SLIDER ── */}
      {model && subView === '3d' && (
        <div className="pointer-events-auto absolute right-3 top-20 z-20 flex flex-col items-end gap-2">
          <div className="rounded-xl border border-[#E2DDD5] bg-white/92 backdrop-blur-md p-1.5 shadow-sm flex flex-col gap-1">
            <button
              type="button"
              onClick={() => setActiveStoryIndex(null)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold text-left transition ${
                activeStoryIndex === null ? 'bg-slate-900 text-white' : 'text-[#5C6672] hover:bg-black/5'
              }`}
            >
              All Stories ({model.storeys.length})
            </button>
            {model.storeys.map(st => {
              const sortedFloors = [...building.floors].sort((a, b) => a.level - b.level);
              const matchedFloor = sortedFloors[st.storyIndex];
              const isArchSynced = Boolean(activeFloorId && matchedFloor?.id === activeFloorId);
              return (
              <button
                key={st.storyIndex}
                type="button"
                onClick={() => {
                  const nextIdx = activeStoryIndex === st.storyIndex ? null : st.storyIndex;
                  setActiveStoryIndex(nextIdx);
                  if (nextIdx !== null && matchedFloor?.id) {
                    onActiveFloorChange?.(matchedFloor.id);
                  }
                }}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold text-left transition ${
                  activeStoryIndex === st.storyIndex
                    ? 'bg-amber-600 text-white'
                    : isArchSynced
                      ? 'bg-amber-50 text-amber-900 border border-amber-300'
                      : 'text-[#334155] hover:bg-black/5'
                }`}
                title={isArchSynced ? 'Matches active floor in Architectural view' : st.storyName}
              >
                {st.storyName}{isArchSynced ? ' •' : ''}
              </button>
              );
            })}
          </div>

          <div className="rounded-xl border border-[#E2DDD5] bg-white/92 backdrop-blur-md px-2.5 py-2 shadow-sm flex flex-col items-center gap-1.5 w-32">
            <div className="w-full flex items-center justify-between text-[10px] font-bold text-[#475569]">
              <span>Section Cut</span>
              <span>{sectionRatio}%</span>
            </div>
            <div className="w-full grid grid-cols-3 gap-1">
              {(['y', 'x', 'z'] as const).map(ax => (
                <button
                  key={ax}
                  type="button"
                  data-testid={`bim-section-axis-${ax}`}
                  onClick={() => setSectionAxis(ax)}
                  className={`py-0.5 rounded text-[9px] font-bold uppercase transition ${
                    sectionAxis === ax
                      ? 'bg-amber-700 text-white'
                      : 'bg-[#F1EFEA] text-[#475569] hover:bg-[#E7E3DC]'
                  }`}
                >
                  {ax}
                </button>
              ))}
            </div>
            <input
              type="range"
              data-testid="bim-section-slider"
              min={10}
              max={100}
              value={sectionRatio}
              onChange={(e) => setSectionRatio(Number(e.target.value))}
              className="w-full accent-amber-700 cursor-pointer"
            />
          </div>
          {fragStatus.status === 'ready' && (
            <div
              data-testid="bim-frag-status-pill"
              className="rounded-xl border border-emerald-200 bg-white/92 backdrop-blur-md px-2.5 py-1.5 shadow-sm text-[10px] text-[#334155] w-32 space-y-0.5"
            >
              <div className="font-bold text-emerald-700">Fragments .frag Ready</div>
              <div className="text-[9px] text-[#64748B]">
                {(fragStatus.compressedByteLength / 1024).toFixed(1)} KB · {fragStatus.guidCount} GUIDs
              </div>
              {viewerStats && (
                <div className="text-[9px] text-[#475569]">
                  {viewerStats.drawCalls} draws · BVH · Stencil
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── ELEMENT / CLASH SLIDE-OVER INSPECTOR ── */}
      <BimElementInspector
        selectedElement={selectedElement}
        selectedClash={selectedClash}
        onFocusPoint={(pt) => setFocusPoint([...pt])}
        onClose={() => {
          setSelectedElement(null);
          setSelectedClash(null);
        }}
      />

      {/* ── CENTERED FLOATING MODAL VIEWS OVER 3D CANVAS ── */}
      {subView !== '3d' && model && (
        <div className="absolute inset-x-4 top-[104px] bottom-[104px] z-20 flex items-center justify-center pointer-events-none">
          <div className="pointer-events-auto w-full max-w-6xl max-h-full flex flex-col rounded-2xl border border-[#E2DDD5] bg-white/96 backdrop-blur-md shadow-2xl overflow-hidden">
            {/* Sheet Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-[#E2DDD5] bg-[#FAF9F6] shrink-0">
              <div className="flex items-center gap-2.5">
                <Boxes className="h-4 w-4 text-amber-700" />
                <h2 className="text-sm font-bold text-[#181D23]">
                  {subView === 'clashes' && '3D Clash Matrix & Geometric Coordination'}
                  {subView === 'bwic' && 'BWIC Structural Sleeves & Confining Stirrups'}
                  {subView === 'schedules' && 'Multi-Discipline MEP Engineering Schedules'}
                  {subView === 'ids' && 'OpenBIM IDS 5-Pillar Compliance Audit'}
                  {subView === 'boq' && 'Unified 6-Discipline 5D Quantity & Cost BOQ'}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-[#E2DDD5] font-mono text-[10px] font-semibold text-slate-700 whitespace-nowrap">
                  {model.revisionId ?? model.canonicalRevisionHash}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSubView('3d')}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#E2DDD5] bg-white hover:bg-[#F7F5F0] text-xs font-semibold"
              >
                <X className="h-3.5 w-3.5" />
                Back to 3D Canvas
              </button>
            </div>

            {/* Sheet Body */}
            <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
              {subView === 'clashes' && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5]">
                      <div className="text-[10px] text-[#5C6672] font-semibold uppercase">Hard Clashes</div>
                      <div className={`text-xl font-extrabold mt-0.5 ${hardClashesCount === 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {hardClashesCount}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5]">
                      <div className="text-[10px] text-[#5C6672] font-semibold uppercase">Clearance Warnings</div>
                      <div className="text-xl font-extrabold mt-0.5 text-amber-600">{clearanceClashesCount}</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5]">
                      <div className="text-[10px] text-[#5C6672] font-semibold uppercase">Min Headroom</div>
                      <div className="text-xl font-extrabold mt-0.5 text-slate-900">{model.minHeadroomMm} mm</div>
                    </div>
                    <div className="p-3 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5] flex items-center justify-between">
                      <div>
                        <div className="text-[10px] text-[#5C6672] font-semibold uppercase">Rerouted Runs</div>
                        <div className="text-xl font-extrabold mt-0.5 text-teal-700">{model.rerouteSummary.segmentsModifiedCount}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runBuild({ rerouteClashes: true })}
                        disabled={isRerouting}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-[11px] whitespace-nowrap shrink-0"
                      >
                        {isRerouting ? 'Solving...' : 'Auto-Reroute'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {([
                      { id: 'list', label: `All Clashes (${model.clashes.length})` },
                      { id: 'byRun', label: `By Run (${model.clashGroups?.byRun.length ?? 0})` },
                      { id: 'byLevelGrid', label: `By Level+Grid (${model.clashGroups?.byLevelGrid.length ?? 0})` },
                      { id: 'byZone', label: `By Zone (${model.clashGroups?.byZone.length ?? 0})` },
                      { id: 'byPhysicalConflict', label: `By Physical Conflict (${model.clashGroups?.byPhysicalConflict?.length ?? 0})` },
                    ] as const).map(grp => (
                      <button
                        key={grp.id}
                        type="button"
                        data-testid={`bim-clash-group-${grp.id}`}
                        onClick={() => setClashGrouping(grp.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                          clashGrouping === grp.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-[#FAF9F6] text-[#475569] border-[#E2DDD5] hover:bg-white'
                        }`}
                      >
                        {grp.label}
                      </button>
                    ))}
                  </div>

                  {clashGrouping !== 'list' && model.clashGroups && (model.clashGroups[clashGrouping]?.length ?? 0) > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-[#E2DDD5]">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Group Key</th>
                            <th className="py-2 px-3">Total</th>
                            <th className="py-2 px-3">Hard</th>
                            <th className="py-2 px-3">Clearance / Maintenance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {(model.clashGroups[clashGrouping] ?? []).map(g => (
                            <tr key={g.key} className="hover:bg-[#FAF9F6]">
                              <td className="py-2 px-3 font-semibold">
                                <div>{formatGroupKeyLabel(g.key)}</div>
                                {g.sampleDescription ? (
                                  <div className="text-[10px] text-[#5C6672] font-normal mt-0.5">{g.sampleDescription}</div>
                                ) : null}
                              </td>
                              <td className="py-2 px-3 font-mono font-bold">{g.total}</td>
                              <td className="py-2 px-3 font-mono text-rose-700 font-bold">{g.hard}</td>
                              <td className="py-2 px-3 font-mono text-amber-700">{g.clearance}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : model.clashes.length === 0 ? (
                    <div className="p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-center space-y-1">
                      <CheckCircle2 className="h-7 w-7 text-emerald-600 mx-auto" />
                      <div className="font-bold text-sm">Zero Active Clashes Verified</div>
                      <p className="text-xs text-emerald-800">
                        All Plumbing, Electrical, HVAC, Fire Fighting & Structural concrete elements maintain clean soffit clearances ({model.minHeadroomMm}mm min headroom).
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[#E2DDD5]">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Code</th>
                            <th className="py-2 px-3">Severity</th>
                            <th className="py-2 px-3">Type</th>
                            <th className="py-2 px-3">Story</th>
                            <th className="py-2 px-3">Element A vs Element B</th>
                            <th className="py-2 px-3">Clearance</th>
                            <th className="py-2 px-3 text-right">3D View</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {model.clashes.map(c => (
                            <tr key={c.id} className="hover:bg-[#FAF9F6]">
                              <td className="py-2 px-3 font-mono font-bold whitespace-nowrap">{c.code}</td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    c.severity === 'HARD' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {c.severity}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-medium whitespace-nowrap">{formatClashKindLabel(c.pairKind)}</td>
                              <td className="py-2 px-3 whitespace-nowrap">{c.storyName}</td>
                              <td className="py-2 px-3">
                                <div className="font-semibold">{c.elementAName}</div>
                                <div className="text-[10px] text-[#5C6672]">vs {c.elementBName}</div>
                              </td>
                              <td className="py-2 px-3 font-mono text-rose-700 whitespace-nowrap">{c.clearanceMm} mm</td>
                              <td className="py-2 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  data-testid={`focus-clash-${c.code}`}
                                  onClick={() => {
                                    setFocusPoint([...c.centerMm]);
                                    setSelectedClash(c);
                                    setSubView('3d');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 text-white text-[10px] font-semibold hover:bg-slate-800 whitespace-nowrap"
                                >
                                  <Crosshair className="h-3 w-3" />
                                  Focus in 3D
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {subView === 'schedules' && (
                <>
                  <div className="flex items-center gap-2 border-b border-[#E2DDD5] pb-2">
                    {[
                      { id: 'plumbing' as const, label: 'Plumbing (NBC 135 LPCD)', icon: Droplets },
                      { id: 'electrical' as const, label: 'Electrical (kW / kVA / Tx)', icon: Zap },
                      { id: 'hvac' as const, label: 'HVAC (TR / BTU / CFM)', icon: Wind },
                      { id: 'fire' as const, label: 'Fire Protection (NBC Part IV)', icon: Flame },
                    ].map(tab => {
                      const Icon = tab.icon;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setScheduleTab(tab.id)}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                            scheduleTab === tab.id ? 'bg-slate-900 text-white' : 'bg-[#F7F5F0] text-[#5C6672] hover:text-[#181D23]'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {scheduleTab === 'plumbing' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-cyan-50/70 border border-cyan-200">
                          <div className="text-[10px] text-cyan-800 font-semibold">Daily Demand</div>
                          <div className="text-lg font-extrabold text-cyan-950">{model.mep.schedules.plumbing.dailyDemandLiters.toLocaleString()} L/d</div>
                        </div>
                        <div className="p-3 rounded-xl bg-cyan-50/70 border border-cyan-200">
                          <div className="text-[10px] text-cyan-800 font-semibold">UGWT + OHT Sizing</div>
                          <div className="text-lg font-extrabold text-cyan-950">
                            {(model.mep.schedules.plumbing.ugwtCapacityLiters / 1000).toFixed(1)}k + {(model.mep.schedules.plumbing.ohtCapacityLiters / 1000).toFixed(1)}k L
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-cyan-50/70 border border-cyan-200">
                          <div className="text-[10px] text-cyan-800 font-semibold">DFU / WSFU Total</div>
                          <div className="text-lg font-extrabold text-cyan-950">
                            {model.mep.schedules.plumbing.totalDfu} / {model.mep.schedules.plumbing.totalWsfu}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-cyan-50/70 border border-cyan-200">
                          <div className="text-[10px] text-cyan-800 font-semibold">Peak Flow / Booster</div>
                          <div className="text-lg font-extrabold text-cyan-950">
                            {model.mep.schedules.plumbing.totalPeakFlowLpm} LPM · {model.mep.schedules.plumbing.boosterPumpHp} HP
                          </div>
                        </div>
                      </div>
                      <table className="w-full text-left border border-[#E2DDD5] rounded-xl overflow-hidden">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Unit</th>
                            <th className="py-2 px-3">Story</th>
                            <th className="py-2 px-3">DFU / WSFU</th>
                            <th className="py-2 px-3">Peak LPM</th>
                            <th className="py-2 px-3">CWS / SWR Dia</th>
                            <th className="py-2 px-3">Slope</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {model.mep.schedules.plumbing.rows.map((r, i) => (
                            <tr key={`${r.unitId}-${i}`}>
                              <td className="py-1.5 px-3 font-semibold">{r.unitId}</td>
                              <td className="py-1.5 px-3">{r.storyName}</td>
                              <td className="py-1.5 px-3">{r.totalDfu} / {r.totalWsfu}</td>
                              <td className="py-1.5 px-3">{r.peakDemandLpm} LPM</td>
                              <td className="py-1.5 px-3">{r.cwsRiserDiaMm}mm / {r.swrSoilStackDiaMm}mm</td>
                              <td className="py-1.5 px-3">{r.branchSlope}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {scheduleTab === 'electrical' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                          <div className="text-[10px] text-amber-800 font-semibold">Connected Load</div>
                          <div className="text-lg font-extrabold text-amber-950">{model.mep.schedules.electrical.totalConnectedLoadKw} kW</div>
                        </div>
                        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                          <div className="text-[10px] text-amber-800 font-semibold">Max Demand (Diversified)</div>
                          <div className="text-lg font-extrabold text-amber-950">
                            {model.mep.schedules.electrical.diversifiedMaxDemandKw} kW ({model.mep.schedules.electrical.apparentPowerKva} kVA)
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                          <div className="text-[10px] text-amber-800 font-semibold">Recommended Transformer</div>
                          <div className="text-lg font-extrabold text-amber-950">{model.mep.schedules.electrical.recommendedTransformerKva} kVA</div>
                        </div>
                        <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                          <div className="text-[10px] text-amber-800 font-semibold">Standby DG / Busbar</div>
                          <div className="text-lg font-extrabold text-amber-950">
                            {model.mep.schedules.electrical.recommendedDgSetKva} kVA / {model.mep.schedules.electrical.risingMainBusbarRatingA}A
                          </div>
                        </div>
                      </div>
                      <table className="w-full text-left border border-[#E2DDD5]">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Flat DB</th>
                            <th className="py-2 px-3">Story</th>
                            <th className="py-2 px-3">Area SqFt</th>
                            <th className="py-2 px-3">Connected kW</th>
                            <th className="py-2 px-3">Demand kW</th>
                            <th className="py-2 px-3">Incomer</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {model.mep.schedules.electrical.rows.map((r, i) => (
                            <tr key={`${r.unitId}-${i}`}>
                              <td className="py-1.5 px-3 font-semibold">{r.unitId}</td>
                              <td className="py-1.5 px-3">{r.storyName}</td>
                              <td className="py-1.5 px-3">{r.areaSqFt}</td>
                              <td className="py-1.5 px-3">{r.connectedLoadKw} kW</td>
                              <td className="py-1.5 px-3">{r.maximumDemandKw} kW</td>
                              <td className="py-1.5 px-3">{r.mcbRatingA}A ({r.phaseType})</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {scheduleTab === 'hvac' && (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                          <div className="text-[10px] text-emerald-800 font-semibold">Total Cooling Load</div>
                          <div className="text-lg font-extrabold text-emerald-950">{model.mep.schedules.hvac.totalCoolingLoadTr} TR</div>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                          <div className="text-[10px] text-emerald-800 font-semibold">Heat Rejection</div>
                          <div className="text-lg font-extrabold text-emerald-950">{model.mep.schedules.hvac.totalCoolingLoadBtuHr.toLocaleString()} BTU/hr</div>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                          <div className="text-[10px] text-emerald-800 font-semibold">Equipment Count</div>
                          <div className="text-lg font-extrabold text-emerald-950">{model.mep.schedules.hvac.iduCount} IDU / {model.mep.schedules.hvac.oduCount} ODU</div>
                        </div>
                        <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                          <div className="text-[10px] text-emerald-800 font-semibold">Supply / Exhaust Air</div>
                          <div className="text-lg font-extrabold text-emerald-950">{model.mep.schedules.hvac.totalSupplyAirCfm} / {model.mep.schedules.hvac.totalExhaustCfm} CFM</div>
                        </div>
                      </div>
                      <table className="w-full text-left border border-[#E2DDD5]">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Room</th>
                            <th className="py-2 px-3">Story</th>
                            <th className="py-2 px-3">Area m²</th>
                            <th className="py-2 px-3">Cooling TR</th>
                            <th className="py-2 px-3">BTU/hr</th>
                            <th className="py-2 px-3">Terminal Type</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {model.mep.schedules.hvac.rows.map((r, i) => (
                            <tr key={`${r.roomId}-${i}`}>
                              <td className="py-1.5 px-3 font-semibold">{r.roomName}</td>
                              <td className="py-1.5 px-3">{r.storyName}</td>
                              <td className="py-1.5 px-3">{r.areaM2} m²</td>
                              <td className="py-1.5 px-3">{r.coolingLoadTr} TR</td>
                              <td className="py-1.5 px-3">{r.coolingLoadBtuHr.toLocaleString()}</td>
                              <td className="py-1.5 px-3">{r.equipmentType}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {scheduleTab === 'fire' && (
                    <div className="space-y-3">
                      <div className="p-3 rounded-xl bg-rose-50/50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-bold text-rose-950">Active Indian Code Regime: </span>
                          <span className="font-semibold text-rose-800">{model.codeRegimeMeta?.label ?? model.codeRegime ?? 'State Byelaw / NBC 2016'}</span>
                          <span className="ml-2 text-[#5C6672]">({model.codeRegimeMeta?.standardRef ?? model.mep.schedules.fire.codeReference ?? '15m threshold'})</span>
                        </div>
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${model.mep.schedules.fire.isHighRise ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-800'}`}>
                          {model.mep.schedules.fire.isHighRise ? `HIGH-RISE (>= ${model.mep.schedules.fire.highRiseThresholdM ?? 15}m)` : `NON-HIGH-RISE (< ${model.mep.schedules.fire.highRiseThresholdM ?? 15}m)`}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                          <div className="text-[10px] text-rose-800 font-semibold">Hazard Class</div>
                          <div className="text-sm font-extrabold text-rose-950 mt-1">{model.mep.schedules.fire.hazardClass}</div>
                        </div>
                        <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                          <div className="text-[10px] text-rose-800 font-semibold">Wet Riser & Hydrants</div>
                          <div className="text-lg font-extrabold text-rose-950">{model.mep.schedules.fire.wetRiserDiaMm}mm · {model.mep.schedules.fire.hydrantValveCount} Valves</div>
                        </div>
                        <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                          <div className="text-[10px] text-rose-800 font-semibold">Sprinkler Coverage</div>
                          <div className="text-lg font-extrabold text-rose-950">{model.mep.schedules.fire.sprinklerHeadCount} Heads {model.mep.schedules.fire.voidSprinklersEnabled ? '(+ Void)' : ''}</div>
                        </div>
                        <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                          <div className="text-[10px] text-rose-800 font-semibold">Fire Reserves + Pump</div>
                          <div className="text-sm font-extrabold text-rose-950 mt-1">
                            {(model.mep.schedules.fire.fireReserveUgwtLiters / 1000).toFixed(0)}kL UG / {model.mep.schedules.fire.firePumpFlowLpm} LPM
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {subView === 'ids' && (
                <div className="space-y-4">
                  <div className={`flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border ${coordReady ? 'bg-[#FAF9F6] border-[#E2DDD5]' : 'bg-rose-50/70 border-rose-300'}`}>
                    <div>
                      <div className="text-[11px] uppercase font-bold text-[#5C6672]">
                        {coordReady ? 'OpenBIM IDS Compliance Score' : 'OpenBIM Coordination Gate FAILED · Metadata Completeness'}
                      </div>
                      <div className="text-3xl font-extrabold text-[#181D23] mt-0.5">
                        {coordReady ? (
                          <>
                            {model.idsAudit.bimScore} <span className="text-sm font-semibold text-[#5C6672]">/ 100 · {model.idsAudit.grade}</span>
                          </>
                        ) : (
                          <>
                            FAILED <span className="text-sm font-semibold text-rose-800">· Meta {model.idsAudit.bimScore}/100 ({model.idsAudit.grade.replace(/_/g, ' ')})</span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-[#475569] mt-1">{model.idsAudit.summary}</p>
                      {!coordReady && model.idsAudit.blockingReasons && model.idsAudit.blockingReasons.length > 0 && (
                        <ul data-testid="bim-blocking-reasons" className="mt-2 list-disc list-inside text-[11px] font-semibold text-rose-800 space-y-0.5">
                          {model.idsAudit.blockingReasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className={`px-4 py-2 rounded-xl font-bold text-sm border ${scoreToneClass}`}>
                      @ifc-lite/sdk: {model.ifcVerification.completeness.toUpperCase()} ({model.ifcVerification.schema})
                    </div>
                  </div>

                  <div data-testid="bim-phase2-interop-card" className="p-4 rounded-xl border border-teal-200 bg-teal-50/40 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-[11px] uppercase font-bold text-teal-800">Phase 2 OpenBIM Interop &amp; 4-Layer Certification</div>
                        <div className="text-xs text-[#334155] mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                          <span>MVD: <strong>{model.ifcVerification.mvd ?? model.phase2?.mvd ?? 'ReferenceView_V1.2'}</strong></span>
                          <span>Kernel: <strong>{model.ifcVerification.geometryKernel ?? 'hybrid-cgal-simple-opencascade'}</strong></span>
                          <span>CRS: <strong>{model.ifcVerification.georeference?.crsName ?? model.phase2?.georeferenceCrs ?? 'EPSG:32643'}</strong></span>
                          <span>Decimal-34 5D Cost: <strong>{model.ifcVerification.exactCostDecimal34 ?? model.phase2?.exactCostDecimal34 ?? model.boq5d.totalProjectCost.toLocaleString()} {currency}</strong></span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid="bim-download-ids-xml-btn"
                          disabled={!!isDownloading}
                          onClick={() => void handleDownload('ids-audit.json?format=xml', `${building.name || 'building'}-${codeRegime.toLowerCase()}-ids-1-0.ids`)}
                          className="px-2.5 py-1.5 rounded-lg border border-teal-300 bg-white hover:bg-teal-50 text-[11px] font-semibold text-teal-900"
                        >
                          IDS 1.0 XML
                        </button>
                        <button
                          type="button"
                          data-testid="bim-run-phase2-validate-btn"
                          disabled={phase2AuditBusy}
                          onClick={() => void runPhase2Validation()}
                          className="px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold flex items-center gap-1.5"
                        >
                          {phase2AuditBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                          <span>Run 4-Layer IfcTester Audit</span>
                        </button>
                      </div>
                    </div>

                    {phase2AuditResult && (
                      <div data-testid="bim-phase2-validate-results" className="pt-2 border-t border-teal-200/70 space-y-2">
                        <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                          <span className={`px-2 py-0.5 rounded-md ${phase2AuditResult.layer1StepSyntax ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                            L1 STEP Syntax: {phase2AuditResult.layer1StepSyntax ? 'PASS' : 'FAIL'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md ${phase2AuditResult.layer2ExpressErrorCount === 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                            L2 EXPRESS Rules: {phase2AuditResult.layer2ExpressErrorCount} errors
                          </span>
                          <span className={`px-2 py-0.5 rounded-md ${phase2AuditResult.layer3GherkinPassed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                            L3 Gherkin Normative: {phase2AuditResult.layer3GherkinPassed ? 'PASS' : 'FAIL'}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md ${phase2AuditResult.layer4IdsPassed ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                            L4 IfcTester IDS 1.0 ({phase2AuditResult.passedSpecifications ?? 0}/{phase2AuditResult.totalSpecifications ?? 0})
                          </span>
                        </div>
                        {phase2AuditResult.specifications && phase2AuditResult.specifications.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                            {phase2AuditResult.specifications.map((sp, idx) => (
                              <div key={`${sp.name}-${idx}`} className="flex items-center justify-between px-2.5 py-1 rounded-md bg-white border border-teal-100">
                                <span className="truncate font-medium text-[#181D23]">{sp.name}</span>
                                <span className={`ml-2 shrink-0 font-bold ${sp.status ? 'text-emerald-700' : 'text-rose-700'}`}>
                                  {sp.totalPassed ?? sp.totalPass ?? (sp.status ? sp.totalApplicable : 0)}/{sp.totalApplicable} {sp.status ? 'PASS' : 'FAIL'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    {model.idsAudit.checks.map(chk => {
                      const pct = Math.round((chk.earnedPoints / Math.max(1, chk.maxPoints)) * 100);
                      return (
                        <div key={chk.id} className="p-3.5 rounded-xl border border-[#E2DDD5] bg-white space-y-2">
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="font-bold text-sm text-[#181D23]">{chk.title}</span>
                              <span className="ml-2 text-xs text-[#5C6672]">({chk.metricLabel})</span>
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                chk.status === 'PASS'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : chk.status === 'WARN'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                              }`}
                            >
                              {chk.earnedPoints} / {chk.maxPoints} · {chk.status}
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[#F1EFEA] overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                chk.status === 'PASS' ? 'bg-emerald-500' : chk.status === 'WARN' ? 'bg-amber-500' : 'bg-rose-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <p className="text-xs text-[#475569]">{chk.details}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {subView === 'bwic' && (
                <div data-testid="bim-bwic-schedule-panel" className="space-y-4">
                  <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#181D23]">Honest BWIC Structural Sleeve & Confining Stirrup Schedule</div>
                      <div className="text-xs text-[#5C6672]">
                        IS 456 / SP 34 / IS 13920 (&gt;= 2.0D clear from column face, &lt;= 0.28D, neutral axis, &gt;= 150mm gap) · Rev {model.revisionId ?? model.canonicalRevisionHash}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-teal-100 text-teal-800 text-xs font-bold">
                      {(model.bwicSleeves ?? []).length} Crossings ({(model.bwicSleeves ?? []).filter(b => b.status === 'APPROVED').length} Approved)
                    </span>
                  </div>
                  {(model.bwicSleeves ?? []).length === 0 ? (
                    <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-center space-y-1">
                      <CheckCircle2 className="h-6 w-6 text-emerald-600 mx-auto" />
                      <div className="font-bold text-sm">0 Beam Penetrations Detected (No Synthetic Fallback Sleeves)</div>
                      <p className="text-xs text-emerald-800">
                        All horizontal Plumbing, HVAC, Fire, and Electrical runs pass cleanly below structural beam soffits while preserving &gt;= 2400mm headroom.
                      </p>
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-[#E2DDD5]">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                          <tr>
                            <th className="py-2 px-3">Sleeve ID</th>
                            <th className="py-2 px-3">Story</th>
                            <th className="py-2 px-3">Host Member</th>
                            <th className="py-2 px-3">Discipline</th>
                            <th className="py-2 px-3">Opening</th>
                            <th className="py-2 px-3">Support Dist</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Engineering Note</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1EFEA]">
                          {(model.bwicSleeves ?? []).map((bw) => (
                            <tr key={bw.sleeveId} className="hover:bg-[#FAF9F6]">
                              <td className="py-2 px-3 font-mono font-bold">{bw.sleeveId}</td>
                              <td className="py-2 px-3">{bw.storyName}</td>
                              <td className="py-2 px-3 font-mono">{bw.hostMemberId} ({bw.hostMemberType})</td>
                              <td className="py-2 px-3">{bw.discipline}</td>
                              <td className="py-2 px-3 font-mono">{bw.openingMm}</td>
                              <td className="py-2 px-3 font-mono">{bw.distanceFromSupportMm} mm (min {bw.minRequiredMm})</td>
                              <td className="py-2 px-3">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${bw.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                                  {bw.status}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-[11px] text-[#475569]">{bw.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {(model.bwicConfiningStirrups ?? []).length > 0 && (
                    <div className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200 space-y-2">
                      <div className="text-xs font-bold text-amber-950">IS 456 Cl. 40.4 Extra Confining Stirrups Synced to Structural BBS</div>
                      <div className="text-[11px] text-amber-900">
                        {(model.bwicConfiningStirrups ?? []).map(st => `${st.barMark}: ${st.barCount} Nos ${st.diameterMm}mm (${st.totalWeightKg} kg)`).join(' · ')}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {subView === 'boq' && (
                <div className="space-y-4">
                  {(model.boq5d.preliminaryOnlyReason || !model.idsAudit.coordinationReady) && (
                    <div
                      data-testid="bim-boq-preliminary-warning"
                      className="p-3 rounded-xl border border-rose-300 bg-rose-50 text-rose-900 text-xs font-semibold flex items-start gap-2"
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-rose-700" />
                      <div>
                        <div className="font-bold uppercase tracking-wide text-[10.5px]">Preliminary Cost Estimate Only — Do Not Claim Tender Readiness or Savings</div>
                        <div className="mt-0.5 font-normal">
                          {model.boq5d.preliminaryOnlyReason || 'Active MEP/engineering checks have unresolved failures. Resolve clashes/gates first.'}
                        </div>
                      </div>
                    </div>
                  )}

                  {model.boq5d.rateCompletenessStatus === 'INCOMPLETE_MISSING_RATES' && (
                    <div
                      data-testid="bim-boq-incomplete-warning"
                      className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 text-xs"
                    >
                      <strong>Estimate Incomplete (Missing Rates):</strong> {(model.boq5d.missingRateFields ?? []).join(', ')}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#FAF9F6] border border-[#E2DDD5]">
                    <div>
                      <div className="text-[11px] uppercase font-bold text-[#5C6672]">
                        Total 6-Discipline 5D Installed Cost {model.boq5d.structuralConcreteGrade ? `(${model.boq5d.structuralConcreteGrade})` : ''}
                      </div>
                      <div className="text-2xl font-extrabold text-[#181D23]">
                        {fmtMoney(model.boq5d.totalProjectCost, model.boq5d.currency)}
                        <span className="ml-2 text-xs font-semibold text-[#5C6672]">
                          ({fmtMoney(model.boq5d.costPerSqM, model.boq5d.currency)} / m² · {model.boq5d.builtUpAreaSqM} m²)
                        </span>
                      </div>
                      {typeof model.boq5d.totalMaterialCost === 'number' && typeof model.boq5d.totalLabourCost === 'number' && (
                        <div data-testid="bim-boq-material-labour-split" className="mt-1.5 flex flex-wrap gap-3 text-xs font-semibold">
                          <span className="text-slate-700">
                            Material Supply: <strong>{fmtMoney(model.boq5d.totalMaterialCost, model.boq5d.currency)}</strong> ({model.boq5d.materialSharePct ?? 0}%)
                          </span>
                          <span className="text-amber-800">
                            Installation Labour: <strong>{fmtMoney(model.boq5d.totalLabourCost, model.boq5d.currency)}</strong> ({model.boq5d.labourSharePct ?? 0}%)
                          </span>
                        </div>
                      )}
                      {model.boq5d.rateSource && (
                        <div data-testid="bim-boq-rate-provenance" className="mt-1.5 text-[10.5px] text-[#5C6672]">
                          Basis: {model.boq5d.rateLocality} · Effective {model.boq5d.rateEffectiveDate} · {model.boq5d.rateSource} · Status: {model.boq5d.rateCompletenessStatus}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {(['INR', 'USD'] as const).map(c => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => {
                            setCurrency(c);
                            void runBuild({ rerouteClashes: isCoordinated, targetCurrency: c });
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border ${
                            currency === c ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-[#475569] border-[#E2DDD5]'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => void handleDownload('boq-5d.csv', '5d-boq.csv')}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-semibold"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download CSV
                      </button>
                    </div>
                  </div>

                  {/* 6D Embodied Carbon Summary */}
                  {model.embodiedCarbon && (
                    <div data-testid="bim-6d-carbon-card" className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] font-bold uppercase text-emerald-800">6D Embodied Carbon (A1-A3 Cradle-to-Gate)</div>
                        <div className="text-lg font-extrabold text-emerald-950">
                          {(model.embodiedCarbon.totalKgCo2e / 1000).toFixed(1)} tCO₂e · <span className="font-mono">{model.embodiedCarbon.kgCo2ePerSqM} kgCO₂e/m²</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {model.embodiedCarbon.breakdown.map((b) => (
                          <span key={b.category} className="px-2 py-1 rounded-lg bg-white border border-emerald-200 text-[10.5px] font-semibold text-emerald-900">
                            {b.category}: {b.sharePct}%
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 6 Discipline Share Grid */}
                  <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5">
                    {model.boq5d.subtotals.map(sub => (
                      <div key={sub.discipline} className="p-2.5 rounded-xl border border-[#E2DDD5] bg-white">
                        <div className="text-[10px] font-bold text-[#5C6672] uppercase">{sub.discipline}</div>
                        <div className="text-sm font-extrabold text-[#181D23] mt-0.5">
                          {fmtMoney(sub.totalCost, model.boq5d.currency)}
                        </div>
                        <div className="text-[10px] font-semibold text-amber-700">{sub.sharePct.toFixed(1)}% share</div>
                      </div>
                    ))}
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-[#E2DDD5]">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-[#FAF9F6] text-[10px] uppercase text-[#5C6672] border-b border-[#E2DDD5]">
                        <tr>
                          <th className="py-2 px-3">Code</th>
                          <th className="py-2 px-3">Discipline</th>
                          <th className="py-2 px-3">Description</th>
                          <th className="py-2 px-3 text-right">Quantity</th>
                          <th className="py-2 px-3 text-right">Mat Rate</th>
                          <th className="py-2 px-3 text-right">Lab Rate</th>
                          <th className="py-2 px-3 text-right">Material Cost</th>
                          <th className="py-2 px-3 text-right">Labour Cost</th>
                          <th className="py-2 px-3 text-right">Total Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1EFEA]">
                        {model.boq5d.items.map(item => (
                          <tr key={item.itemCode} className="hover:bg-[#FAF9F6]">
                            <td className="py-1.5 px-3 font-mono font-bold">{item.itemCode}</td>
                            <td className="py-1.5 px-3 font-semibold">{item.discipline}</td>
                            <td className="py-1.5 px-3">{item.description}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{item.quantity} {item.unit}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{(item.materialRate ?? item.unitRate).toLocaleString()}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{(item.labourRate ?? 0).toLocaleString()}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{fmtMoney(item.materialCost ?? item.totalCost, item.currency)}</td>
                            <td className="py-1.5 px-3 text-right font-mono">{fmtMoney(item.labourCost ?? 0, item.currency)}</td>
                            <td className="py-1.5 px-3 text-right font-bold">{fmtMoney(item.totalCost, item.currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── FLOATING STATUS TOAST / ERROR BANNER ── */}
      {(toastMsg || errorMsg || isLoading || isRerouting) && (
        <div className="pointer-events-none absolute top-[108px] left-1/2 -translate-x-1/2 z-30 flex items-center gap-2">
          {(isLoading || isRerouting) && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/95 text-white text-xs font-semibold shadow-lg">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" />
              <span>{isRerouting ? 'Auto-Rerouting Clashes Below Beam Soffits...' : 'Compiling OpenBIM IFC4 Federated Model...'}</span>
            </div>
          )}
          {toastMsg && (
            <div
              data-testid="bim-toast"
              className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-emerald-700 text-white text-xs font-semibold shadow-lg"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{toastMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-rose-700 text-white text-xs font-semibold shadow-lg">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      )}

      {/* ── FLOATING BOTTOM DOCK: 5 SUB-VIEWS + 1-CLICK REROUTE & EXPORTS ── */}
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2">
        {/* Sub-view switcher */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-xl border border-[#E2DDD5] bg-white/95 backdrop-blur-md p-1 shadow-lg">
          {[
            { id: '3d' as const, label: '3D Federated BIM', icon: Boxes, testId: 'bim-subview-3d' },
            { id: 'clashes' as const, label: `Clash Matrix (${model?.clashes.length ?? 0})`, icon: AlertTriangle, testId: 'bim-subview-clashes' },
            { id: 'bwic' as const, label: `BWIC Sleeves (${model?.bwicSleeves?.length ?? 0})`, icon: ShieldCheck, testId: 'bim-bwic-schedule-tab' },
            { id: 'schedules' as const, label: 'MEP Schedules', icon: Droplets, testId: 'bim-subview-schedules' },
            { id: 'ids' as const, label: 'IDS Compliance', icon: ClipboardCheck, testId: 'bim-subview-ids' },
            { id: 'boq' as const, label: '5D Cost + 6D Carbon', icon: Coins, testId: 'bim-subview-boq' },
          ].map(item => {
            const Icon = item.icon;
            const active = subView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={item.testId}
                onClick={() => setSubView(item.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition ${
                  active ? 'bg-slate-900 text-white shadow-xs' : 'text-[#475569] hover:text-[#181D23] hover:bg-[#F7F5F0]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Action & Export Cluster */}
        <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E2DDD5] bg-white/95 backdrop-blur-md p-1 shadow-lg">
          <button
            type="button"
            data-testid="bim-auto-reroute-btn"
            disabled={isRerouting || isLoading}
            onClick={() => void runBuild({ rerouteClashes: true })}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition shadow-2xs ${
              coordReady && model?.rerouteSummary.segmentsModifiedCount
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-amber-700 hover:bg-amber-800 text-white'
            }`}
          >
            {isRerouting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
            <span>{coordReady && model?.rerouteSummary.segmentsModifiedCount ? 'Coordination checks passed' : 'Auto-Reroute Clashes'}</span>
          </button>

          <button
            type="button"
            data-testid="bim-export-ifc-btn"
            disabled={!!isDownloading}
            onClick={() => void handleDownload('export.ifc', `${building.name || 'building'}-ifc4.ifc`)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2DDD5] bg-[#FAF9F6] hover:bg-white text-[11px] font-semibold text-[#181D23]"
          >
            <Download className="h-3 w-3 text-teal-700" />
            <span>IFC4</span>
          </button>

          <button
            type="button"
            data-testid="bim-export-bcf-btn"
            disabled={!!isDownloading}
            onClick={() => void handleDownload('clashes.bcfzip', `${building.name || 'building'}-clashes.bcfzip`)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2DDD5] bg-[#FAF9F6] hover:bg-white text-[11px] font-semibold text-[#181D23]"
          >
            <Download className="h-3 w-3 text-indigo-700" />
            <span>BCF 3.0</span>
          </button>

          <button
            type="button"
            data-testid="bim-export-boq-btn"
            disabled={!!isDownloading}
            onClick={() => void handleDownload('boq-5d.csv', `${building.name || 'building'}-5d-boq.csv`)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2DDD5] bg-[#FAF9F6] hover:bg-white text-[11px] font-semibold text-[#181D23]"
          >
            <FileSpreadsheet className="h-3 w-3 text-emerald-700" />
            <span>5D CSV</span>
          </button>

          <button
            type="button"
            data-testid="bim-export-cobie-btn"
            disabled={!!isDownloading}
            onClick={() => void handleDownload('cobie-2-4.xlsx', `${building.name || 'building'}-cobie-2-4.xlsx`)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2DDD5] bg-[#FAF9F6] hover:bg-white text-[11px] font-semibold text-[#181D23]"
          >
            <FileSpreadsheet className="h-3 w-3 text-cyan-700" />
            <span>COBie .xlsx</span>
          </button>

          <button
            type="button"
            data-testid="bim-ai-advisor-btn"
            onClick={() => {
              setAiAdvisorOpen(o => !o);
              if (!aiAdvisorData && !aiAdvisorBusy) {
                void runBimAiAdvisor();
              }
            }}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-500 hover:to-sky-500 text-white text-[11px] font-bold shadow-2xs"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>AI Engineer Review</span>
          </button>

          <button
            type="button"
            data-testid="bim-export-pdf-btn"
            disabled={!!isDownloading}
            onClick={() => void handleDownload('report.pdf', `${building.name || 'building'}-bim-report.pdf`)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2DDD5] bg-[#FAF9F6] hover:bg-white text-[11px] font-semibold text-[#181D23]"
          >
            <FileText className="h-3 w-3 text-rose-700" />
            <span>PDF Report</span>
          </button>
        </div>
      </div>

      {/* Stage X AI BIM & MEP Engineering Advisor Slide-Over */}
      <EngineeringAiAdvisorDrawer
        isOpen={aiAdvisorOpen}
        onClose={() => setAiAdvisorOpen(false)}
        domain="bim"
        testIdPrefix="bim-ai-advisor"
        isLoading={aiAdvisorBusy}
        errorMessage={aiAdvisorError}
        modelName={aiAdvisorData?.model}
        badgeText={
          model
            ? `IDS ${model.idsAudit.bimScore}/100 · ${hardClashesCount} Hard Clashes · ${model.mep.schedules.electrical.totalConnectedLoadKw.toFixed(1)} kW`
            : undefined
        }
        summary={aiAdvisorData?.summary}
        bulletLists={
          aiAdvisorData
            ? [
                { title: '5D BOQ Cost-Saving Opportunities', items: aiAdvisorData.costSavingOpportunities },
                { title: 'MEP Routing & System Optimizations', items: aiAdvisorData.mepOptimizations },
              ]
            : undefined
        }
        toolCalls={aiAdvisorData?.toolCalls}
        svgPreview={aiAdvisorData?.svgPreview}
        answer={aiAdvisorData?.answer}
        onAskQuestion={(q) => void runBimAiAdvisor(q)}
      />
    </div>
  );
};
