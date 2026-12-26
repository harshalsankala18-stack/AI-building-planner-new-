import { withAreaAssessment } from '@ai-floor-planner/planning-engine';
import { ApartmentAreaReport, DraftFloor } from './ApartmentAreaReport';
import { VerifiedFixRecoveryPanel, type DiagnosticRecoveryContext } from './VerifiedFixRecoveryPanel';
import { Ai3DFloorPlanModal } from '../plan-2d/Ai3DFloorPlanModal';
import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { useEditorStore } from '../../stores/editor-store';
import { ProjectSetupWizard, type ProjectSetupWizardData } from './ProjectSetupWizard';
import { ReraAreaStatementDialog } from './ReraAreaStatementCard';
import { ArchitecturalCADWorkspace } from './ArchitecturalCADWorkspace';
import { ArchLangPresentationSheet } from '../cad/ArchLangPresentationSheet';
import { PascalStudioFrame } from '../model-3d/PascalStudioFrame';
import { ModelWorkspace } from '../model-3d/ModelWorkspace';
import { ExportCenterWorkspace } from './ExportCenterWorkspace';
import {startNewProjectComparison} from './server-comparison';
import { PlanChoices, type ChoiceBatch, type Choice } from './PlanChoices';
import { compareDesigns, designSignature, previewRejection,layoutStrategies,accessDecision,qualifyLayouts,intentProblem } from '@ai-floor-planner/core';
import { GenerationProgressModal } from './GenerationProgressModal';
import { projectStorage, createCanonical30x50_2BHK } from '../../services/storage';
import { authService, type AuthUser } from '../../services/auth-service';
import { StructuralAnalysisWorkspace } from '../structural/StructuralAnalysisWorkspace';
import { BimMepWorkspace } from '../bim/BimMepWorkspace';
import { Building3DWorkspace } from '../building-3d/Building3DWorkspace';
import { CadStudioFrame } from '../cad/CadStudioFrame';
import { StudioTopBar, type StudioTabId } from './StudioTopBar';
import { StudioContextBar } from './StudioContextBar';
import { CommandPaletteModal } from '../common/CommandPaletteModal';
import { SettingsModal, type StudioSettings } from '../common/SettingsModal';
import { JobActivityDrawer, activityLogger } from '../common/JobActivityDrawer';
import { evaluateArchitecturalComplianceScore } from '@ai-floor-planner/planning-engine';
import { scoreArchitecturalPlan, measureFloorVentilationMetrics } from '@ai-floor-planner/constraint-engine';
import { getBuildingArchetype, canonicalGeometryHash, type ArchitecturalQualityScorecard } from '@ai-floor-planner/core';
import { evaluateVerticalContinuityGate, evaluateVerticalOpeningContinuity, polygonArea } from '@ai-floor-planner/geometry-engine';
import {
  type executeAuditedPlanningPipeline,
  type PipelineStageProgressEvent,
} from '@ai-floor-planner/planning-engine';
import { createArgonRequest } from '../../services/argon-request';
import {
  computeBuildingVariantDiff,
  restoreWizardBriefFromBuilding,
  sanitizeWizardBriefForPersistence,
} from '../../services/generation-brief-persistence';

const VALID_STUDIO_TABS = new Set<StudioTabId>([
  '2d-plan',
  'cad-editor',
  '2d-sheet',
  '3d-studio',
  '3d-building',
  'split-view',
  'structural',
  'bim-mep',
  'export',
]);

function readInitialTabFromUrl(): StudioTabId {
  if (typeof window === 'undefined') return '3d-studio';
  const raw = new URLSearchParams(window.location.search).get('tab');
  return raw && VALID_STUDIO_TABS.has(raw as StudioTabId) ? (raw as StudioTabId) : '3d-studio';
}

export interface ArgonStudioShellProps {
  onBackToProjects?: () => void;
  initialWorkspace?: 'studio' | 'setup';
  requestedProjectId?: string | null;
  requestedRevision?: number;
  onSelectProjectRoute?: (projectId: string) => void;
}

export const ArgonStudioShell: React.FC<ArgonStudioShellProps> = ({
  onBackToProjects,
  initialWorkspace = 'studio',
  requestedProjectId: requestedProjectIdProp,
  requestedRevision: requestedRevisionProp,
  onSelectProjectRoute,
}) => {
  // Cancelling intake must not create a new, unsaved sample in Project Hub.
  const editor = useEditorStore({
    requestedProjectId: requestedProjectIdProp,
    persistDefault: initialWorkspace !== 'setup',
  });
  const [workspaceMode, setWorkspaceMode] = useState<'studio' | 'setup'>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<StudioTabId>(readInitialTabFromUrl);

  // Interactive drawer and modal states
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [aiFloorPlanOpen,setAiFloorPlanOpen] = useState(false);
  const [isReraModalOpen, setIsReraModalOpen] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // User state
  const [user, setUser] = useState<AuthUser | null>(authService.getUser());

  // 2D Plan contextual states
  const [activeDiscipline, setActiveDiscipline] = useState('ARCHITECTURAL');
  const [showInspector, setShowInspector] = useState(() =>
    typeof window === 'undefined' || !window.matchMedia?.('(max-width: 767px)').matches);

  // 2D Sheet contextual states
  const [autoFurnish, setAutoFurnish] = useState(true);
  const [circulationOverlay, setCirculationOverlay] = useState(false);
  const [showDimensions, setShowDimensions] = useState(true);
  const [lockedRoomIds, setLockedRoomIds] = useState<string[]>([]);
  const [showRoomPadlocks, setShowRoomPadlocks] = useState(false);

  // 3D Studio contextual states
  const [isolateFloor3d, setIsolateFloor3d] = useState(false);
  const [studioEngine, setStudioEngine] = useState<'pascal' | 'standard'>('pascal');
  const [sync3dCount, setSync3dCount] = useState<number>(0);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'local_draft' | 'syncing' | 'conflict' | 'error'>('synced');
  const [pascalConflict, setPascalConflict] = useState<{
    expectedBaseRevision: number;
    currentRevision: number;
    currentHash?: string;
    currentBuilding?: typeof editor.building;
  } | null>(null);
  const loadedRouteKeyRef = useRef<string | null>(null);
  const loadSeqRef = useRef(0);
  const activeRouteKeyRef = useRef<string | null>(null);
  const [internalRequestedProjectId, setInternalRequestedProjectId] = useState<string | null>(null);
  const [retryLoadNonce, setRetryLoadNonce] = useState(0);
  const urlMeta = useMemo(() => {
    if (typeof window === 'undefined') {
      return { queryPid: null as string | null, pathPid: null as string | null, rev: undefined as number | undefined };
    }
    const searchParams = new URLSearchParams(window.location.search);
    const queryPid = searchParams.get('project') || searchParams.get('projectId');
    const pathPid = window.location.pathname.startsWith('/projects/') && window.location.pathname !== '/projects/new'
      ? decodeURIComponent(window.location.pathname.slice('/projects/'.length))
      : null;
    const revParam = searchParams.get('revision');
    const parsedRev = revParam ? Number.parseInt(revParam, 10) : NaN;
    const rev = Number.isInteger(parsedRev) && parsedRev >= 1 ? parsedRev : undefined;
    return { queryPid, pathPid, rev };
  }, [requestedProjectIdProp, requestedRevisionProp]);
  const reqProjectId =
    requestedProjectIdProp !== undefined
      ? (requestedProjectIdProp || urlMeta.pathPid || editor.projectRecovery?.projectId || null)
      : (internalRequestedProjectId || urlMeta.queryPid || urlMeta.pathPid || editor.projectRecovery?.projectId || null);
  const reqRevision = requestedRevisionProp ?? urlMeta.rev;
  const [projectLoadState, setProjectLoadState] = useState<'ready' | 'loading' | 'error'>(() => {
    if (!reqProjectId) return 'ready';
    if (reqRevision === undefined && editor.building.projectId === reqProjectId && editor.projectRecovery?.projectId !== reqProjectId) {
      return 'ready';
    }
    return 'loading';
  });
  const [projectLoadError, setProjectLoadError] = useState<{
    readonly projectId: string;
    readonly message: string;
    readonly status?: number;
  } | null>(null);
  const isIdentityBlocked =
    workspaceMode === 'studio' &&
    Boolean(reqProjectId) &&
    (projectLoadState !== 'ready' || editor.building.projectId !== reqProjectId || projectLoadError !== null);
  const [hasActivatedCad, setHasActivatedCad] = useState(false);
  const [hasStructuralCadSheet, setHasStructuralCadSheet] = useState(false);
  const [cadTargetFloorId, setCadTargetFloorId] = useState<string | null>(null);
  const [hasActivated3d, setHasActivated3d] = useState(false);
  const buildingFrom3dRef = useRef<unknown>(null);

  useEffect(() => {
    if (workspaceMode === 'studio' && activeTab === 'cad-editor') setHasActivatedCad(true);
    if (workspaceMode === 'studio' && activeTab === '3d-studio') {
      setHasActivated3d(true);
    }
  }, [workspaceMode, activeTab]);

  // Split View contextual states
  const [splitLeftMode, setSplitLeftMode] = useState<'engineering' | 'archlang'>('engineering');
  const [splitRatio, setSplitRatio] = useState<number>(50); // percentage

  // Stage B2 Parametric Ripple Auto-Solve state & CAD sync nonce
  const [autoSolveStructure, setAutoSolveStructure] = useState(true);
  const [isAutoSolvingStructure, setIsAutoSolvingStructure] = useState(false);
  const [cadSyncNonce, setCadSyncNonce] = useState(0);

  // Planning worker & generation states
  const closeBatch = useRef<(() => void) | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const [choices,setChoices]=useState<ChoiceBatch|null>(null);
  const retryGeneration = useRef<(() => void) | null>(null);
  const [generationAttempt, setGenerationAttempt] = useState(0);
  const [requestTimeoutMs, setRequestTimeoutMs] = useState<number>();
  const lastBrief = useRef<ProjectSetupWizardData | null>(null);
  const rejectedTopologyHashes = useRef<string[]>([]);
  const [generationSeed, setGenerationSeed] = useState(1);
  const [generationContext, setGenerationContext] = useState(() =>
    restoreWizardBriefFromBuilding(editor.building),
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [diagnostic, setDiagnostic] = useState<import('@ai-floor-planner/core').Building | null>(null);
  const [diagnosticContext, setDiagnosticContext] = useState<DiagnosticRecoveryContext | null>(null);
  const [generationError, setGenerationError] = useState('');
  const [, setSaveWarning] = useState('');
  const [generationFindings, setGenerationFindings] = useState<readonly string[]>([]);
  const [pipelineProgress, setPipelineProgress] = useState<PipelineStageProgressEvent | null>(null);

  // Keep per-project generation brief, explicit seed, rejected hashes, and lineage hydrated
  // whenever the active canonical building changes (e.g., load, reload, switch A -> B, undo).
  useEffect(() => {
    const restored = restoreWizardBriefFromBuilding(editor.building);
    lastBrief.current = restored.brief;
    rejectedTopologyHashes.current = [...restored.rejectedTopologyHashes];
    setGenerationSeed(restored.seed);
    setGenerationContext(restored);
    const firstResidential = editor.building.floors?.find(
      (floor: any) =>
        floor.floorUse === 'RESIDENTIAL' ||
        Boolean(floor.apartmentUnits?.length) ||
        (!/stilt|parking|basement|terrace|roof/i.test(floor.name || '') && (floor.level ?? 0) >= 0),
    );
    if (
      firstResidential &&
      editor.activeFloor &&
      (/stilt|parking|basement/i.test(editor.activeFloor.name || '') ||
        editor.activeFloor.floorUse === 'STILT_PARKING')
    ) {
      editor.switchFloor(firstResidential.id);
    }
  }, [editor.building]);

  const stopGenerationWorker = useCallback(() => {
    closeBatch.current?.();
    closeBatch.current=null;
    const worker = workerRef.current;
    workerRef.current = null;
    setChoices(null);
    worker?.terminate();
  }, []);

  const cancelGeneration = useCallback(() => {
    stopGenerationWorker();
    retryGeneration.current = null;
    setIsGenerating(false);
    setDiagnostic(null);
    setDiagnosticContext(null);
    setGenerationError('');
  }, [stopGenerationWorker]);

  // Never apply a late result or retry an obsolete brief after navigation or an edit.
  useEffect(() => {
    if (retryGeneration.current) cancelGeneration();
    return stopGenerationWorker;
  }, [editor.building, reqProjectId, reqRevision, cancelGeneration, stopGenerationWorker]);

  useEffect(() => {
    const unsub = authService.subscribe((s) => setUser(s?.user ?? null));
    return unsub;
  }, []);

  // Support `/studio?project=<id>&revision=<N>` and `/projects/<id>` switching cleanly without stale races or silent demo fallback
  useEffect(() => {
    if (!reqProjectId) {
      activeRouteKeyRef.current = null;
      setProjectLoadState('ready');
      setProjectLoadError(null);
      return;
    }

    const routeKey = `${reqProjectId}@${reqRevision ?? 'latest'}`;
    if (
      loadedRouteKeyRef.current === routeKey &&
      editor.building.projectId === reqProjectId &&
      editor.projectRecovery?.projectId !== reqProjectId
    ) {
      setProjectLoadState('ready');
      setProjectLoadError(null);
      return;
    }

    if (
      reqRevision === undefined &&
      editor.building.projectId === reqProjectId &&
      editor.projectRecovery?.projectId !== reqProjectId
    ) {
      loadedRouteKeyRef.current = routeKey;
      activeRouteKeyRef.current = routeKey;
      setProjectLoadState('ready');
      setProjectLoadError(null);
      return;
    }

    const seq = ++loadSeqRef.current;
    activeRouteKeyRef.current = routeKey;
    const controller = new AbortController();
    setProjectLoadState('loading');
    setProjectLoadError(null);

    (async () => {
      let failureStatus: number | undefined;
      try {
        const qs = reqRevision !== undefined ? `?revision=${reqRevision}` : '';
        const res = await fetch(`/api/projects/${encodeURIComponent(reqProjectId)}/canonical${qs}`, {
          credentials: 'include',
          headers: authService.getAuthHeaders(),
          signal: controller.signal,
        });
        if (controller.signal.aborted || loadSeqRef.current !== seq || activeRouteKeyRef.current !== routeKey) {
          return;
        }
        if (!res.ok) {
          failureStatus = res.status;
          throw new Error(`Project request failed (HTTP ${res.status})`);
        }
        const data = await res.json();
        if (controller.signal.aborted || loadSeqRef.current !== seq || activeRouteKeyRef.current !== routeKey) {
          return;
        }
        const loadedBuilding = data?.building;
        if (!loadedBuilding || typeof loadedBuilding.projectId !== 'string') {
          throw new Error('Server returned an invalid canonical building payload.');
        }
        if (loadedBuilding.projectId !== reqProjectId) {
          throw new Error(`Server returned project "${loadedBuilding.projectId}" instead of "${reqProjectId}".`);
        }

        loadedRouteKeyRef.current = routeKey;
        projectStorage.setActiveProjectId(reqProjectId);
        editor.setBuilding(
          loadedBuilding,
          loadedBuilding.name,
          editor.requiredRoomCounts,
          editor.projectCategory,
          {
            serverRevision: typeof data.revision === 'number' ? data.revision : reqRevision,
            serverCanonicalHash: data.canonicalHash,
            syncState: 'synced',
            sceneSettings: data.sceneSettings,
          },
        );
        if (editor.projectRecovery?.projectId === reqProjectId) {
          showToast('Restored project from the server. Local snapshot validation failed.');
        }
        const firstResidential = loadedBuilding.floors?.find(
          (floor: any) =>
            floor.floorUse === 'RESIDENTIAL' ||
            Boolean(floor.apartmentUnits?.length) ||
            (!/stilt|parking|basement/i.test(floor.name || '') && (floor.level ?? 0) >= 0),
        );
        if (firstResidential) {
          editor.switchFloor(firstResidential.id);
        }
        setSync3dCount((c) => c + 1);
        setProjectLoadState('ready');
        setProjectLoadError(null);
      } catch (error) {
        if (controller.signal.aborted || loadSeqRef.current !== seq || activeRouteKeyRef.current !== routeKey) {
          return;
        }
        if (reqRevision === undefined && editor.projectRecovery?.projectId !== reqProjectId) {
          const local = projectStorage.load(reqProjectId);
          if (local && local.building.projectId === reqProjectId) {
            loadedRouteKeyRef.current = routeKey;
            projectStorage.setActiveProjectId(reqProjectId);
            editor.loadProject(reqProjectId);
            setProjectLoadState('ready');
            setProjectLoadError(null);
            return;
          }
        }
        const reason = error instanceof Error ? error.message : String(error);
        const detail = reqRevision !== undefined
          ? `Requested revision #${reqRevision} for project "${reqProjectId}" could not be loaded (${reason}).`
          : editor.projectRecovery?.projectId === reqProjectId
            ? `Could not restore project "${reqProjectId}": ${editor.projectRecovery.reason}`
            : `Requested project "${reqProjectId}" could not be loaded (${reason}).`;
        setProjectLoadState('error');
        setProjectLoadError({
          projectId: reqProjectId,
          message: detail,
          status: failureStatus,
        });
        console.error('Project load failed', error);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [reqProjectId, reqRevision, retryLoadNonce]);

  // Honest 5-Pillar Architectural Quality Scorecard & Score Badge for top bar (always live-recomputed)
  const qualityScorecard = useMemo<ArchitecturalQualityScorecard | undefined>(() => {
    try {
      return scoreArchitecturalPlan(editor.building);
    } catch {
      return editor.building.qualityScore;
    }
  }, [editor.building]);

  const liveFloorVent = useMemo(() => {
    try {
      return measureFloorVentilationMetrics(editor.activeFloor, editor.building);
    } catch {
      return undefined;
    }
  }, [editor.activeFloor, editor.building]);

  const complianceMeta = useMemo<{ score: number | null; status: 'ASSESSED' | 'STALE' | 'UNASSESSED' }>(() => {
    try {
      const metadata = editor.building.metadata as any;
      const report = metadata?.complianceReport;
      if (report !== undefined) {
        if (report === null || report.score === null || report.score === undefined) {
          return { score: null, status: 'UNASSESSED' };
        }
        const rawScore = Number(report.score);
        if (!Number.isFinite(rawScore)) {
          return { score: null, status: 'UNASSESSED' };
        }
        const currentHash = canonicalGeometryHash(editor.building);
        const assessedHash =
          typeof report.assessedCanonicalHash === 'string'
            ? report.assessedCanonicalHash
            : typeof report.canonicalHash === 'string'
              ? report.canonicalHash
              : undefined;
        const isStale = Boolean(
          report.stale === true ||
          (assessedHash && assessedHash !== currentHash),
        );
        return { score: rawScore, status: isStale ? 'STALE' : 'ASSESSED' };
      }
      if (metadata?.complianceStatus === 'UNASSESSED') {
        return { score: null, status: 'UNASSESSED' };
      }
      // Keep internal compliance check separate from Architectural Quality Scorecard (never substitute qualityScorecard.totalScore).
      const evalReport = evaluateArchitecturalComplianceScore(editor.building);
      if (typeof evalReport?.score === 'number' && Number.isFinite(evalReport.score)) {
        return { score: evalReport.score, status: 'ASSESSED' };
      }
      return { score: null, status: 'UNASSESSED' };
    } catch {
      return { score: null, status: 'UNASSESSED' };
    }
  }, [editor.building]);

  const areaReport = useMemo(() => editor.building?.metadata?.generationBrief?.areaRequirements
    ? withAreaAssessment(editor.building).metadata.areaAssessment : undefined, [editor.building]);
  const engineeringGate = useMemo(
    () => evaluateVerticalContinuityGate(editor.building),
    [editor.building],
  );
  const domainSummary = useMemo(() => {
    const metadata = (editor.building.metadata ?? {}) as Record<string, any>;
    const currentHash = (() => {
      try { return canonicalGeometryHash(editor.building); } catch { return undefined; }
    })();
    const unmeasuredRooms = (editor.building.floors ?? []).flatMap((f) =>
      (f.rooms ?? []).filter((r) => {
        if (r.openToSky || r.type === 'ots' || r.type === 'service_shaft' || r.spaceUse === 'VOID') return false;
        const pts = r.boundary?.points ?? [];
        if (pts.length < 3 || pts.some((p) => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) return true;
        const polyA = polygonArea(r.boundary);
        return !(polyA > 0) || !(Number(r.area) > 0);
      }),
    );
    const valReport = metadata.validationReport;
    const valHash = typeof valReport?.geometryHash === 'string' ? valReport.geometryHash : undefined;
    const valIssues: Array<{ severity?: string }> = Array.isArray(valReport?.issues)
      ? valReport.issues
      : Array.isArray(valReport?.errors)
        ? valReport.errors
        : [];
    const valFailCount = valIssues.filter((i) => !i?.severity || /CRITICAL|ERROR|FAIL/i.test(String(i.severity))).length;
    const geometryStatus: 'PASS' | 'FAIL' | 'STALE' | 'UNASSESSED' = unmeasuredRooms.length > 0
      ? 'FAIL'
      : !valReport
        ? 'UNASSESSED'
        : valReport.stale === true || (valHash && currentHash && valHash !== currentHash)
          ? 'STALE'
          : valReport.isValid === false || valFailCount > 0
            ? 'FAIL'
            : 'PASS';

    const regReport = metadata.udcprReport;
    const regRaw = typeof metadata.regulatoryStatus === 'string'
      ? metadata.regulatoryStatus
      : typeof regReport?.status === 'string'
        ? regReport.status
        : undefined;
    const regHash = typeof regReport?.geometryHash === 'string'
      ? regReport.geometryHash
      : typeof regReport?.canonicalGeometryHash === 'string'
        ? regReport.canonicalGeometryHash
        : undefined;
    const regRules: Array<{ status?: string }> = Array.isArray(regReport?.rulesChecked) ? regReport.rulesChecked : [];
    const regViolations = regRules.filter((r) => r?.status === 'VIOLATION').length;
    const regulatoryStatus: 'VERIFIED' | 'VIOLATION' | 'NOT_VERIFIED' | 'STALE' | 'UNASSESSED' =
      regRaw === undefined
        ? 'UNASSESSED'
        : regReport?.stale === true || (regHash && currentHash && regHash !== currentHash)
          ? 'STALE'
          : regRaw === 'VIOLATION' || regViolations > 0
            ? 'VIOLATION'
            : regRaw === 'COMPLIANT' || regRaw === 'VERIFIED' || regRaw === 'PASS'
              ? 'VERIFIED'
              : 'NOT_VERIFIED';

    const structReport = metadata.structuralAssessment ?? metadata.structuralReport;
    const structHash = typeof structReport?.geometryHash === 'string' ? structReport.geometryHash : undefined;
    const structuralStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' | 'STALE' = !structReport
      ? 'NOT_VERIFIED'
      : structReport.stale === true || (structHash && currentHash && structHash !== currentHash)
        ? 'STALE'
        : structReport.overallStatus === 'PASS' || structReport.status === 'PASS'
          ? 'PASS'
          : structReport.overallStatus === 'FAIL' || structReport.status === 'FAIL'
            ? 'FAIL'
            : 'NOT_VERIFIED';

    const qVentIssues = (qualityScorecard?.issues ?? []).filter((i) => /unventilated|daylight|window|vent/i.test(i)).length;
    const regVentViolations = regRules.filter(
      (r: any) => r?.status === 'VIOLATION' && (r?.sourceId === 'ventilation' || /\.ventilation$/i.test(String(r?.id ?? ''))),
    ).length;
    const compReportViolations: Array<{ ruleId?: string; category?: string; rule?: string; description?: string }> =
      Array.isArray(metadata.complianceReport?.violations) ? metadata.complianceReport.violations : [];
    const compVentViolations = compReportViolations.filter((v) =>
      /vent|window|daylight|opening/i.test(`${v?.ruleId ?? ''} ${v?.category ?? ''} ${v?.rule ?? ''} ${v?.description ?? ''}`),
    ).length;
    const auditVentFailures = (editor.building.floors ?? []).filter(
      (f) => f.openingAudit && (!f.openingAudit.meetsVentilationTargets || !f.openingAudit.nbc2016Compliant),
    ).length;
    const roomVentFailures = (editor.building.floors ?? []).reduce(
      (sum, f) => sum + (f.rooms ?? []).filter((r) => r.ventilation && r.ventilation.meetsOpeningTargets === false).length,
      0,
    );
    const uncreditedHabitableCount = (editor.building.floors ?? [])
      .filter((f) => f.floorUse !== 'STILT_PARKING' && f.floorUse !== 'BASEMENT' && f.floorUse !== 'ROOF' && (f.apartmentUnits?.length ?? 0) > 0)
      .reduce((sum, f) => {
        const winByRoom = new Map<string, number>();
        for (const w of f.windows ?? []) {
          if ((w as { fixedOnly?: boolean }).fixedOnly === true) continue;
          winByRoom.set(w.roomId, (winByRoom.get(w.roomId) ?? 0) + 1);
        }
        const outdoorDoorRooms = new Set<string>();
        for (const d of f.doors ?? []) {
          const rA = f.rooms.find((rm) => rm.id === d.connectsRooms[0]);
          const rB = f.rooms.find((rm) => rm.id === d.connectsRooms[1]);
          if (rA && rB && (rA.spaceUse === 'OUTDOOR' || rA.type === 'balcony' || rA.type === 'utility')) outdoorDoorRooms.add(rB.id);
          if (rA && rB && (rB.spaceUse === 'OUTDOOR' || rB.type === 'balcony' || rB.type === 'utility')) outdoorDoorRooms.add(rA.id);
        }
        return sum + (f.rooms ?? []).filter((r) =>
          Boolean(r.unitId) &&
          ['living', 'bedroom', 'kitchen', 'study'].includes(String(r.type)) &&
          (winByRoom.get(r.id) ?? 0) === 0 &&
          !outdoorDoorRooms.has(r.id),
        ).length;
      }, 0);
    const ventIssues = Math.max(qVentIssues, regVentViolations, compVentViolations, auditVentFailures, roomVentFailures, uncreditedHabitableCount);
    const hasAnyOpeningAudit = (editor.building.floors ?? []).some((f) => Boolean(f.openingAudit));
    const bldgVentStatus = (metadata as { projectStatus?: { assessments?: { ventilationAndDaylight?: { status?: string } } } })?.projectStatus?.assessments?.ventilationAndDaylight?.status;
    const hasUnverifiedRegVent = regRules.some(
      (r: any) => /ventilation|opening|window|daylight/i.test(String(r?.description ?? r?.id ?? '')) && r?.status === 'NOT_VERIFIED',
    );
    const ventilationStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' =
      ventIssues > 0 || bldgVentStatus === 'FAIL'
        ? 'FAIL'
        : bldgVentStatus === 'NOT_VERIFIED' || hasUnverifiedRegVent || (!qualityScorecard && regRules.length === 0 && !hasAnyOpeningAudit)
          ? 'NOT_VERIFIED'
          : 'PASS';

    const areaParking = areaReport?.parking ?? metadata.areaAssessment?.parking;
    const invalidParkingCount = Array.isArray(areaParking?.invalidIds) ? areaParking.invalidIds.length : 0;
    const markedParkingCount = Array.isArray(areaParking?.markedIds) ? areaParking.markedIds.length : 0;
    const connectedParkingCount = Array.isArray(areaParking?.connectedIds) ? areaParking.connectedIds.length : 0;
    const parkingShortfall = (areaParking?.cars?.shortfall ?? 0) > 0 || (areaParking?.twoWheelers?.shortfall ?? 0) > 0;
    const parkingStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' = !areaParking
      ? 'NOT_VERIFIED'
      : invalidParkingCount > 0 || parkingShortfall
        ? 'FAIL'
        : markedParkingCount > 0 && connectedParkingCount < markedParkingCount
          ? 'NOT_VERIFIED'
          : 'PASS';

    const refugeFloors = (editor.building.floors ?? []).filter(
      (f) => String(f.floorUse) === 'REFUGE' || f.name === 'REFUGE_FLOOR_PLAN' || /refuge/i.test(f.id ?? ''),
    );
    const refugeRoomsWithFloor = (editor.building.floors ?? []).flatMap((f) =>
      (f.rooms ?? [])
        .filter((r) =>
          r.tags?.includes('refuge:terrace') ||
          r.tags?.includes('refuge:requires_dedicated_common_access') ||
          /refuge/i.test(r.name ?? ''),
        )
        .map((r) => ({ room: r, floor: f })),
    );
    const privateRefuge = refugeRoomsWithFloor.some(
      ({ room: r }) => Boolean(r.unitId) || r.tags?.includes('refuge:requires_dedicated_common_access'),
    );
    const inaccessibleRefuge = refugeRoomsWithFloor.some(({ room: r, floor: f }) => {
      if (r.unitId) return false;
      const commonIds = new Set(
        (f.rooms ?? [])
          .filter((o) => !o.unitId && ['corridor', 'foyer', 'staircase'].includes(String(o.type)))
          .map((o) => o.id),
      );
      return !(f.doors ?? []).some(
        (d) => d.connectsRooms.includes(r.id) && d.connectsRooms.some((cid) => commonIds.has(cid)),
      );
    });
    const undersizedRefuge = refugeRoomsWithFloor.some(({ room: r }) => (r.area ?? 0) < 15_000_000);
    const staleWallRefuge = refugeFloors.some((f) =>
      (f.walls ?? []).some((w) => w.id.startsWith('floor_typical_')) ||
      (f.doors ?? []).some((d) => d.wallId.startsWith('floor_typical_')),
    );
    const fireRefugeStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' =
      privateRefuge ||
      (refugeFloors.length > 0 && refugeRoomsWithFloor.length === 0) ||
      inaccessibleRefuge ||
      undersizedRefuge ||
      staleWallRefuge
        ? 'FAIL'
        : 'NOT_VERIFIED';

    const qScoreRaw = editor.building.qualityScore ?? metadata.qualityScore;
    const archHash = typeof metadata.scoreProvenance?.geometryHash === 'string'
      ? metadata.scoreProvenance.geometryHash
      : typeof qScoreRaw?.breakdown?.geometryHash === 'string'
        ? qScoreRaw.breakdown.geometryHash
        : undefined;
    const archStale = Boolean(
      qScoreRaw?.stale === true ||
      metadata.scoreProvenance?.stale === true ||
      (archHash && currentHash && archHash !== currentHash),
    );
    const qPillars: Array<{ score?: number }> = Array.isArray(qScoreRaw?.pillars) ? qScoreRaw.pillars : [];
    const pillarSum = qPillars.length > 0 && qPillars.every((p) => typeof p.score === 'number' && Number.isFinite(p.score))
      ? qPillars.reduce((sum, p) => sum + Number(p.score), 0)
      : null;
    const reportedArchTotal = qScoreRaw && typeof qScoreRaw.totalScore === 'number' && Number.isFinite(qScoreRaw.totalScore)
      ? qScoreRaw.totalScore
      : null;
    const archMatchesComponents = pillarSum === null || reportedArchTotal === null || pillarSum === reportedArchTotal;

    const blockers: string[] = [];
    if (geometryStatus === 'FAIL') blockers.push('Geometry validation failed');
    if (geometryStatus === 'STALE') blockers.push('Geometry validation is stale');
    if (engineeringGate.overallStatus === 'FAILED') blockers.push(`Vertical continuity failed (${engineeringGate.failingCrossings.length})`);
    if (regulatoryStatus === 'VIOLATION') blockers.push(`Regulatory violation (${Math.max(1, regViolations)})`);
    if (regulatoryStatus === 'STALE') blockers.push('Regulatory assessment is stale');
    if (structuralStatus === 'FAIL') blockers.push('Structural adequacy failed');
    if (structuralStatus === 'STALE') blockers.push('Structural assessment is stale');
    if (ventilationStatus === 'FAIL') blockers.push(`Ventilation / daylight check failed (${ventIssues})`);
    if (parkingStatus === 'FAIL') blockers.push('Parking validity failed (invalid stalls or shortfall)');
    if (fireRefugeStatus === 'FAIL') blockers.push('Dedicated common fire refuge missing or uses private balcony');
    if (complianceMeta.status === 'STALE') blockers.push('Internal compliance report is stale');
    if (archStale) blockers.push('Architectural quality assessment is stale');
    if (!archMatchesComponents && !(qualityScorecard as { formulaAdjusted?: boolean } | undefined)?.formulaAdjusted) {
      // Only block when not reconciled by the canonical scorecard formula (matches backend project-status.ts)
      if (qScoreRaw?.breakdown?.deductions === undefined && !qScoreRaw?.formulaAdjusted) {
        blockers.push('Architectural score total does not match component sum');
      }
    }
    if ((areaReport?.status ?? metadata.areaAssessment?.status) === 'BLOCKED') blockers.push('Area requirements unmet or unverified');

    const deliveryEligibility: 'ELIGIBLE_FOR_REVIEW' | 'BLOCKED' | 'NOT_VERIFIED' =
      blockers.length > 0
        ? 'BLOCKED'
        : regulatoryStatus !== 'VERIFIED' || structuralStatus !== 'PASS' || geometryStatus === 'UNASSESSED' || engineeringGate.overallStatus === 'UNVERIFIED'
          ? 'NOT_VERIFIED'
          : 'ELIGIBLE_FOR_REVIEW';

    return {
      geometryStatus,
      regulatoryStatus,
      structuralStatus,
      ventilationStatus,
      parkingStatus,
      fireRefugeStatus,
      professionalReviewStatus: 'PROFESSIONAL_REVIEW_REQUIRED' as const,
      deliveryEligibility,
      deliveryBlockers: blockers,
    };
  }, [editor.building, areaReport, complianceMeta.status, engineeringGate, qualityScorecard]);

  const effectiveSyncStatus = useMemo<'synced' | 'local_draft' | 'syncing' | 'conflict' | 'error'>(() => {
    if (editor.syncState === 'syncing' || syncStatus === 'syncing') return 'syncing';
    if (editor.conflict || pascalConflict || editor.syncState === 'conflict' || syncStatus === 'conflict') return 'conflict';
    if (editor.syncState === 'error' || syncStatus === 'error') return 'error';
    return editor.syncState;
  }, [editor.syncState, editor.conflict, pascalConflict, syncStatus]);

  const activeConflict = editor.conflict ?? pascalConflict;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
  };

  const handleSaveProject = async () => {
    setPascalConflict(null);
    const result = await editor.commitToServer({ source: 'manual_save' });
    if (result.ok) {
      setSyncStatus('synced');
      showToast(`Saved revision #${result.revision}`);
    } else if (result.status === 409) {
      setSyncStatus('conflict');
      showToast(`Save conflict: server is at revision #${result.conflict?.currentRevision ?? '?'}`);
    } else {
      setSyncStatus('error');
      showToast(result.error || 'Failed to save revision to server');
    }
  };

  const handleRefreshWorkspace = async () => {
    setIsRefreshing(true);
    try {
      const activeId = editor.projectId;
      if (activeId) {
        try {
          const res = await fetch(`/api/projects/${encodeURIComponent(activeId)}/canonical`);
          if (res.ok) {
            const data = await res.json();
            if (data?.building) {
              setPascalConflict(null);
              editor.applyExternalBuildingChange(data.building, {
                source: 'refresh',
                description: 'Refresh workspace from server',
                serverRevision: data.revision,
                canonicalHash: data.canonicalHash,
                syncState: 'synced',
                sceneSettings: data.sceneSettings,
              });
            }
          }
        } catch {
          // local fallback
        }
      }
      setSync3dCount((c) => c + 1);
      activityLogger.add({
        type: 'sync',
        title: 'Workspace Refreshed',
        detail: `Re-verified ${editor.building.floors.length} floors and compliance`,
        status: 'completed',
      });
      showToast('Workspace refreshed');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSignOut = async () => {
    await authService.logout();
    showToast('Signed out');
    if (onBackToProjects) {
      onBackToProjects();
    } else {
      window.location.href = '/login';
    }
  };

  const handleLoadDemo = () => {
    const demoId = 'proj-demo-canonical';
    const demoBuilding = createCanonical30x50_2BHK('Demo Architectural Project (30x50 2BHK)', demoId);
    buildingFrom3dRef.current = null;
    loadedRouteKeyRef.current = `${demoId}@latest`;
    setProjectLoadState('ready');
    setProjectLoadError(null);
    editor.setBuilding(demoBuilding, 'Demo Architectural Project (30x50 2BHK)');
    projectStorage.setActiveProjectId(demoId);
    if (onSelectProjectRoute) {
      onSelectProjectRoute(demoId);
    } else if (typeof window !== 'undefined' && window.location.pathname === '/projects/new') {
      window.history.replaceState(null, '', `/studio?project=${encodeURIComponent(demoId)}`);
    }
    void fetch(`/api/projects/${demoId}/canonical`, {
      method: 'PUT',
      credentials: 'include',
      headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ building: demoBuilding }),
    }).catch(err => console.warn('Failed to sync demo building to backend:', err));
    const firstResidential = demoBuilding.floors.find((f) => f.apartmentUnits?.length) || demoBuilding.floors[0];
    if (firstResidential) {
      editor.switchFloor(firstResidential.id);
    }
    setWorkspaceMode('studio');
    setActiveTab('3d-studio');
    showToast('Demo project loaded');
  };

  const projectList = useMemo(() => {
    return projectStorage.list();
  }, [editor.projectId, isRefreshing]);

  const runGeneration = (
    data: ProjectSetupWizardData,
    seed: number,
    rejectedHashes: readonly string[],
    mode: 'initial' | 'branch' | 'revision' | 'same_seed' = 'initial',
    previousRequest?: ReturnType<typeof createArgonRequest>,
  ) => {
    stopGenerationWorker();
    // Keep the current project's brief and seed intact until the new building is accepted.
    retryGeneration.current = null;
    setGenerationAttempt(attempt => attempt + 1);
    setRequestTimeoutMs(undefined);
    setIsGenerating(true);
    setPipelineProgress(null);
    setDiagnostic(null);
    setDiagnosticContext(null);
    setGenerationError('');

    const sourceBuilding = mode === 'initial' ? null : editor.building;
    const sourceProjectId = sourceBuilding?.projectId;
    const keepProjectIdentity = mode === 'revision' || mode === 'same_seed';
    const sourceRevision = editor.serverRevision ?? sourceBuilding?.version ?? 1;
    const sourceSeed = generationSeed;
    const sourceLineage = sourceBuilding?.metadata?.generationBrief?.variantLineage;

    try {
      // createArgonRequest assigns a fresh project ID. Reuse the complete request
      // on retry so the brief, project, seed and topology exclusions cannot drift.
      const request = previousRequest ?? {
        ...createArgonRequest(data),
        ...(keepProjectIdentity && sourceProjectId ? { projectId: sourceProjectId } : {}),
        generationSeed: seed,
        ...(mode==='same_seed'?{interiorAccess:sourceBuilding?.metadata.generationBrief?.interiorAccess}:{}),
        rejectedTopologyHashes: [...rejectedHashes],
      };
      const briefError=intentProblem(request);
      if(briefError)throw new Error(briefError);
      retryGeneration.current = () => runGeneration(data, seed, rejectedHashes, mode, request);
      if (mode==='initial' && import.meta.env.VITE_SERVER_PLAN_BATCH==='1' && window.location.protocol!=='file:') {
        closeBatch.current=startNewProjectComparison(request,sanitizeWizardBriefForPersistence(data),setChoices);
        return;
      }
      const worker = new Worker(new URL('../../services/argon-planning.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<{
        type: 'request' | 'progress' | 'complete' | 'error';
        timeoutMs?: number;
        progress?: PipelineStageProgressEvent;
        result?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>> & { warnings?: string[] };
        message?: string;
        diagnostic?: import('@ai-floor-planner/core').Building;
      }>) => {
        if (workerRef.current !== worker) return;
        if (event.data.type === 'request') {
          setRequestTimeoutMs(event.data.timeoutMs);
          return;
        }
        if (event.data.type === 'progress') {
          if (event.data.progress) setPipelineProgress(event.data.progress);
          return;
        }
        stopGenerationWorker();
        if (event.data.type === 'error') {
          // Keep the progress modal open so the failed stage, exact error detail,
          // and Retry Generation remain visible until the user retries or closes.
          setDiagnostic(event.data.diagnostic ?? null);
          setDiagnosticContext(
            event.data.diagnostic
              ? {
                  errorCode: (event.data as { errorCode?: string }).errorCode,
                  errorMessage: event.data.message,
                  udcprReport: (event.data as { udcprReport?: unknown }).udcprReport,
                  validationReport: (event.data as { validationReport?: unknown }).validationReport,
                  projectStatus: (event.data as { projectStatus?: unknown }).projectStatus,
                  requestConfig: (event.data as { requestConfig?: import('@ai-floor-planner/core').MultiSheetApartmentConfig }).requestConfig,
                }
              : null,
          );
          setGenerationError(event.data.message ?? 'Generation failed. Review the plot and program.');
          return;
        }
        if (event.data.type === 'complete' && event.data.result) {
          try {
            const report = event.data.result.building.metadata?.generationReport;
            setGenerationFindings([
              ...(event.data.result.warnings ?? []).map(w => `Advisory: ${w}`),
              ...(Array.isArray(report?.violations)
                ? report.violations.map(v => `${v.rank}. ${v.severity}: ${v.description}`)
                : []),
            ]);
            const archSpec = getBuildingArchetype(data.archetypeId);
            const rawGenerated = event.data.result.building;
            const resolvedProjectId = keepProjectIdentity && sourceProjectId
              ? sourceProjectId
              : rawGenerated.projectId;
            const resolvedName = keepProjectIdentity && sourceBuilding?.name
              ? sourceBuilding.name
              : data.projectName;
            const requestedShape =
              data.buildingShape ??
              rawGenerated.metadata?.generationBrief?.requestedBuildingShape ??
              rawGenerated.metadata?.generationBrief?.buildingShape;
            const effectiveShape =
              rawGenerated.metadata?.generationBrief?.effectiveBuildingShape ??
              rawGenerated.metadata?.generationBrief?.buildingShape;
            const variantDiff =
              mode === 'initial' ? undefined : computeBuildingVariantDiff(sourceBuilding, rawGenerated);
            const variantLineage =
              mode === 'branch' && sourceProjectId
                ? {
                    branchKind: 'branch' as const,
                    parentProjectId: sourceProjectId,
                    parentRevision: sourceRevision,
                    parentSeed: sourceSeed,
                    rootProjectId: sourceLineage?.rootProjectId ?? sourceProjectId,
                  }
                : mode === 'revision' && sourceProjectId
                  ? {
                      branchKind: 'revision_regen' as const,
                      parentProjectId: sourceProjectId,
                      parentRevision: sourceRevision,
                      parentSeed: sourceSeed,
                      rootProjectId: sourceLineage?.rootProjectId ?? sourceProjectId,
                    }
                  : sourceLineage;
            const persistedBrief = sanitizeWizardBriefForPersistence(data);
            const nextVersion = keepProjectIdentity ? (sourceBuilding?.version ?? 1) + 1 : 1;

            const enrichedBuilding: typeof rawGenerated = withAreaAssessment({
              ...rawGenerated,
              projectId: resolvedProjectId,
              name: resolvedName,
              version: nextVersion,
              floors: rawGenerated.floors.map((floor) => ({
                ...floor,
                buildingId: rawGenerated.id,
              })),
              metadata: {
                ...rawGenerated.metadata,
                generationBrief: {
                  source: rawGenerated.metadata.spaceStrategy?.aiGuided ? 'HYBRID' : 'DETERMINISTIC',
                  units: request.units ?? [],
                  ...rawGenerated.metadata?.generationBrief,
                  generationSeed: seed,
                  requestedBuildingShape: requestedShape,
                  effectiveBuildingShape: effectiveShape,
                  rejectedTopologyHashes: [...rejectedHashes],
                  wizardBrief: persistedBrief,
                  ...(variantLineage ? { variantLineage } : {}),
                  ...(variantDiff ? { variantDiff } : {}),
                },
                archetypeId: rawGenerated.metadata?.archetypeId ?? data.archetypeId ?? archSpec.id,
                staircaseStyleId: rawGenerated.metadata?.staircaseStyleId ?? data.staircaseStyleId ?? archSpec.defaultStaircaseStyle,
                exteriorEditSpec: rawGenerated.metadata?.exteriorEditSpec ?? archSpec.exteriorPreset,
                structuralPreferences: rawGenerated.metadata?.structuralPreferences ?? {
                  columnType: archSpec.defaultColumnType,
                  framingSystem: archSpec.recommendedFraming,
                  concreteGrade: archSpec.defaultConcreteGrade,
                  steelGrade: archSpec.defaultSteelGrade,
                  importanceFactor: archSpec.defaultImportanceFactor,
                  ...(data.structuralPreferences ?? {}),
                },
              },
            });
            buildingFrom3dRef.current = null;
            loadedRouteKeyRef.current = `${resolvedProjectId}@latest`;
            setProjectLoadState('ready');
            setProjectLoadError(null);
            if (keepProjectIdentity && sourceProjectId) {
              editor.applyExternalBuildingChange(enrichedBuilding, {
                source: mode === 'same_seed' ? 'same_seed_rerun' : 'revision_regeneration',
                description:
                  mode === 'same_seed'
                    ? `Re-ran Seed #${seed} deterministically`
                    : `Regenerated revision with Seed #${seed}`,
              });
              projectStorage.setActiveProjectId(resolvedProjectId);
              void editor.commitToServer({
                source: mode === 'same_seed' ? 'same_seed_rerun' : 'revision_regeneration',
                buildingOverride: enrichedBuilding,
              });
            } else {
              const outcome = editor.setBuilding(enrichedBuilding, resolvedName, {}, 'residential');
              projectStorage.setActiveProjectId(resolvedProjectId);
              if (onSelectProjectRoute) {
                onSelectProjectRoute(resolvedProjectId);
              } else if (typeof window !== 'undefined') {
                window.history.replaceState(
                  null,
                  '',
                  `/studio?project=${encodeURIComponent(resolvedProjectId)}&tab=2d-plan`,
                );
              }
              void editor.commitToServer({
                source: 'generation',
                buildingOverride: enrichedBuilding,
              });
              void outcome.durable.then(result => {
                if (result.state === 'SAVED') return;
                setSaveWarning(
                  result.state === 'UNAVAILABLE'
                    ? 'This plan is open and complete, but durable storage is unavailable.'
                    : `This plan is open and complete, but durable write had status: ${result.reason ?? result.state}.`,
                );
              });
            }
            const firstResidential = enrichedBuilding.floors.find(
              floor => floor.floorUse === 'RESIDENTIAL' || Boolean(floor.apartmentUnits?.length),
            );
            if (firstResidential) editor.switchFloor(firstResidential.id);
            retryGeneration.current = null;
            setIsGenerating(false);
            setWorkspaceMode('studio');
            setActiveTab('2d-plan');
            setSaveWarning('');

            activityLogger.add({
              type: 'save',
              title:
                mode === 'revision'
                  ? `New Revision (Seed #${seed}) for "${resolvedName}"`
                  : mode === 'same_seed'
                    ? `Verified Seed #${seed} for "${resolvedName}"`
                    : `Generated "${resolvedName}" (Seed #${seed})`,
              detail: `${enrichedBuilding.floors.length} floors (${archSpec.name}) synthesized${variantDiff ? ` · ${variantDiff.summary}` : ''}`,
              status: 'completed',
            });
          } catch (error) {
            setRequestTimeoutMs(undefined);
            setGenerationError(error instanceof Error ? error.message : 'Could not open the generated project.');
          }
        } else {
          setGenerationError('The planning worker returned no project.');
        }
      };
      worker.onerror = event => {
        if (workerRef.current !== worker) return;
        stopGenerationWorker();
        setRequestTimeoutMs(undefined);
        setGenerationError(event.message || 'The planning worker could not start.');
      };
      worker.onmessageerror = () => {
        if (workerRef.current !== worker) return;
        stopGenerationWorker();
        setRequestTimeoutMs(undefined);
        setGenerationError('The planning worker response could not be read.');
      };
      if (import.meta.env.VITE_PLAN_COMPARISON==='1' && mode!=='same_seed') {
        // Keep all candidates local to this generation session. The existing
        // commit path receives the original worker result only on selection.
        const accept=worker.onmessage;
        const items:Choice[]=[];
        let replacements:number[]=[];
        const signatures:ReturnType<typeof designSignature>[]=[];
        const strategies=layoutStrategies(request);
        let attempts=0,limit=6,activeSeed=seed;
        const reasons:string[]=[];
        const seen=new Set<string>();
        const publish=(pending:boolean)=>{
          setChoices({items:[...items],reasons:[...reasons],pending,more:(pins)=>{
            if(workerRef.current!==worker || attempts<Math.min(limit,strategies.length) && items.length<4) return;
            replacements=items.flatMap((item,i)=>pins.includes(item.hash)?[]:[i]);
            reasons.length=0;
            if(attempts>=strategies.length){reasons.push('No untried strategies remain.');publish(false);return;}
            limit=Math.min(strategies.length,attempts+6);
            next();
          }});
        };
        const next=()=>{
          if(workerRef.current!==worker) return;
          const pending=attempts<strategies.length && attempts<limit && (items.length<4||replacements.length>0);
          if(!pending&&replacements.length)reasons.push('No distinct replacement was verified for some slots. Their original plans are still selectable.');
          publish(pending);
          if(!pending) return;
          const strategy=strategies[attempts++]!.proposal;
          activeSeed=strategy.seed;
          worker.postMessage({...request,generationSeed:activeSeed,interiorAccess:accessDecision(strategy),deterministicPreview:true});
        };
        worker.onmessage=event=>{
          if(workerRef.current!==worker) return;
          const msg=event.data;
          if(msg.type==='request'||msg.type==='progress')return;
          const b=msg.result?.building as import('@ai-floor-planner/core').Building|undefined;
          if(msg.type!=='complete'||!b){reasons.push(msg.message??'Generation failed');next();return;}
          try {
            const issue=previewRejection(request,b,msg.result.validationReport?.isValid===true && msg.result.validationReport.geometryHealthy===true &&
              msg.result.regulatoryStatus!=='VIOLATION');
            if(issue) throw new Error(issue);
            const continuity=evaluateVerticalOpeningContinuity(b);
            if(!continuity.verified) throw new Error('Vertical openings require review · '+continuity.status);
            const hash=canonicalGeometryHash(b);
            const sig=designSignature(b);
            const pairs=signatures.map(v=>compareDesigns(v,sig));
            if(seen.has(hash)||!qualifyLayouts(sig.dwellings!,signatures.map(s=>s.dwellings!),request.buildingShape!,b.qualityScore!.totalScore)) throw new Error('Repeated layout or insufficient architectural difference');
            seen.add(hash);
            signatures.push(sig);
            const candidateSeed=activeSeed;
            const groupName = request.crescentVersion===1 ? ['','Central arrival','Paired lobbies','End stairs and central lifts','Distributed stairs and lifts'][sig.coreGroups] : undefined;
            const label=(groupName ?? (sig.coreGroups+' core group'+(sig.coreGroups===1?'':'s')))+
              (pairs[0] && pairs[0].adjacency>0?' · '+Math.round(pairs[0].adjacency*100)+'% change in door connections':'');
            const warnings=Array.from(new Set<string>((msg.result.validationReport?.warnings??[]).map(
              (issue:{code?:string}|string)=>typeof issue==='string'?issue:issue.code??'Design review required')));
            const slot=replacements.shift()??items.length;
            items[slot]={building:b,hash,label,warnings,regulatory:msg.result.regulatoryStatus??'NOT_VERIFIED',apply:()=>{
              if(workerRef.current!==worker||!items.some(v=>v.hash===hash))return;
              if(canonicalGeometryHash(b)!==hash) {cancelGeneration();return;}
              seed=candidateSeed;
              accept.call(worker,event);
            }};
          } catch(error){reasons.push(error instanceof Error?error.message:'Invalid preview');}
          next();
        };
        next();
      } else worker.postMessage(request);
    } catch (error) {
      stopGenerationWorker();
      setGenerationError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleGenerate = (data: ProjectSetupWizardData) => {
    runGeneration(data, 1, [], 'initial');
  };

  const regenerate = (mode: 'branch' | 'revision') => {
    const brief = lastBrief.current ?? generationContext.brief;
    if (!brief) return;
    const currentHash = editor.building.metadata.generationBrief?.topologyHash;
    const hashes = rejectedTopologyHashes.current;
    const exclusions = currentHash && !hashes.includes(currentHash) ? [...hashes, currentHash] : hashes;
    runGeneration(brief, generationSeed + 1, exclusions, mode);
  };

  const handleRegenerateVariant = () => regenerate('branch');
  const handleRegenerateRevision = () => regenerate('revision');

  const handleRerunSameSeed = () => {
    const brief = lastBrief.current ?? generationContext.brief;
    if (!brief) return;
    runGeneration(brief, generationSeed, [], 'same_seed');
  };

  const handleOpenParentVariant = () => {
    const parentId = generationContext.lineage?.parentProjectId;
    if (!parentId) return;
    const parentRev = generationContext.lineage?.parentRevision;
    loadedRouteKeyRef.current = null;
    setWorkspaceMode('studio');
    if (onSelectProjectRoute) {
      onSelectProjectRoute(parentId);
    } else {
      setInternalRequestedProjectId(parentId);
      if (typeof window !== 'undefined') {
        const revQs = parentRev && parentId !== editor.projectId ? `&revision=${parentRev}` : '';
        window.history.pushState(
          {},
          '',
          `/studio?project=${encodeURIComponent(parentId)}${revQs}&tab=${encodeURIComponent(activeTab)}`,
        );
      }
    }
  };

  const handleAutoSolveStructure = async () => {
    if (isAutoSolvingStructure) return;
    const pId = editor.building?.projectId || editor.projectId || 'proj-1';
    setIsAutoSolvingStructure(true);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(pId)}/auto-solve-structure`, {
        method: 'POST',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          building: editor.building,
          expectedBaseRevision: editor.serverRevision ?? editor.building?.version,
        }),
      });
      if (res.status === 409) {
        const errData = await res.json().catch(() => ({}));
        setSyncStatus('conflict');
        setPascalConflict({
          expectedBaseRevision: typeof errData.expectedBaseRevision === 'number'
            ? errData.expectedBaseRevision
            : (editor.serverRevision ?? 0),
          currentRevision: typeof errData.currentRevision === 'number' ? errData.currentRevision : 0,
          currentHash: errData.currentHash,
          currentBuilding: errData.currentBuilding,
        });
        throw new Error(errData?.error?.message || 'Revision conflict during Auto-Solve');
      }
      if (!res.ok) {
        throw new Error(`Auto-Solve failed (HTTP ${res.status})`);
      }
      const data = await res.json() as {
        building?: typeof editor.building;
        revision?: number;
        canonicalHash?: string;
        summary?: string;
        columnCount?: number;
        beamCount?: number;
        clashes?: number;
      };
      if (data.building) {
        buildingFrom3dRef.current = null;
        editor.applyExternalBuildingChange(data.building, {
          source: 'auto_solve_structure',
          description: 'Auto-solve structure',
          serverRevision: data.revision,
          canonicalHash: data.canonicalHash,
          syncState: data.revision !== undefined ? 'synced' : undefined,
        });
        setAutoSolveStructure(true);
        setActiveDiscipline('STRUCTURAL');
        setSync3dCount((c) => c + 1);
        setCadSyncNonce((n) => n + 1);
        showToast(
          data.summary ||
            `Structure aligned: ${data.columnCount ?? 0} columns, ${data.beamCount ?? 0} beams · ${data.clashes ?? 0} clashes`,
        );
      }
    } catch (err) {
      console.warn('Auto-Solve Structure failed:', err);
      showToast(err instanceof Error ? err.message : 'Auto-Solve Structure failed.');
    } finally {
      setIsAutoSolvingStructure(false);
    }
  };

  const handleParametricUndo = async () => {
    try {
      const pId = editor.building?.projectId || editor.projectId || 'proj-1';
      const res = await fetch(`/api/projects/${encodeURIComponent(pId)}/parametric-undo`, {
        method: 'POST',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          expectedBaseRevision: editor.serverRevision ?? editor.building?.version,
        }),
      });
      if (res.status === 409) {
        const errData = await res.json().catch(() => ({}));
        setSyncStatus('conflict');
        setPascalConflict({
          expectedBaseRevision: typeof errData.expectedBaseRevision === 'number'
            ? errData.expectedBaseRevision
            : (editor.serverRevision ?? 0),
          currentRevision: typeof errData.currentRevision === 'number' ? errData.currentRevision : 0,
          currentHash: errData.currentHash,
          currentBuilding: errData.currentBuilding,
        });
        showToast(errData?.error?.message || 'Revision conflict during undo.');
      } else if (res.ok) {
        const data = await res.json() as any;
        if (data.building) {
          editor.applyExternalBuildingChange(data.building, {
            source: 'parametric_undo',
            description: 'Parametric undo',
            serverRevision: data.revision,
            canonicalHash: data.canonicalHash,
            syncState: data.revision !== undefined ? 'synced' : undefined,
          });
          showToast('Undone: reverted to previous structural revision.');
          setSync3dCount(c => c + 1);
          setCadSyncNonce((n) => n + 1);
        }
      } else {
        showToast('No more undo steps available.');
      }
    } catch (err) {
      console.warn('Parametric undo request failed:', err);
    }
  };

  // Keyboard shortcut listener for Command Palette (⌘K / Ctrl+K), Save (Ctrl+S), Undo (Ctrl+Z), Redo (Ctrl+Shift+Z / Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextField = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
      );
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSaveProject();
        return;
      }
      if (isTextField) return;
      if ((e.metaKey || e.ctrlKey) && ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        if (editor.canRedo) editor.redo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (editor.canUndo) editor.undo();
        else void handleParametricUndo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editor.building?.id, editor.canUndo, editor.canRedo]);

  return (
    <div className="argon-shell flex flex-col h-screen w-screen bg-[#F7F5F0] text-[#181D23] overflow-hidden font-sans relative">
      {/* Toast Alert */}
      {toastMessage && (
        <div
          data-testid="studio-toast"
          role="status"
          className="fixed bottom-6 right-6 z-[100] rounded-lg border border-[#B45309]/30 bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#181D23] shadow-xl animate-fadeIn flex items-center gap-2"
        >
          <Sparkles className="h-4 w-4 text-[#B45309]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* ── ROW 1: GLOBAL STUDIO TOP BAR (52px FIXED, STRICTLY SINGLE ROW) ── */}
      <StudioTopBar
        projectName={isIdentityBlocked ? (projectLoadError ? `Unavailable (${projectLoadError.projectId})` : `Loading ${reqProjectId}...`) : (editor.projectName || 'Untitled Project')}
        projectId={reqProjectId || editor.projectId}
        projectList={projectList}
        onSelectProject={(pid) => {
          setPascalConflict(null);
          loadedRouteKeyRef.current = null;
          setWorkspaceMode('studio');
          if (onSelectProjectRoute) {
            onSelectProjectRoute(pid);
          } else {
            setInternalRequestedProjectId(pid);
            if (typeof window !== 'undefined') {
              window.history.pushState({}, '', `/studio?project=${encodeURIComponent(pid)}`);
            }
          }
        }}
        onBackToHub={() => {
          if (onBackToProjects) onBackToProjects();
          else window.location.href = '/projects';
        }}
        onNewProject={() => setWorkspaceMode('setup')}
        showTabs={workspaceMode === 'studio'}
        activeTab={activeTab}
        onTabChange={(tab) => {
          setWorkspaceMode('studio');
          setActiveTab(tab);
          if (typeof window !== 'undefined' && window.location.pathname === '/studio') {
            const sp = new URLSearchParams(window.location.search);
            sp.set('tab', tab);
            window.history.replaceState(null, '', `/studio?${sp.toString()}`);
          }
        }}
        complianceScore={isIdentityBlocked ? null : complianceMeta.score}
        complianceStatus={isIdentityBlocked ? 'UNASSESSED' : complianceMeta.status}
        isLoadingProject={isIdentityBlocked && projectLoadState === 'loading'}
        engineeringGate={isIdentityBlocked ? undefined : engineeringGate}
        qualityScorecard={isIdentityBlocked ? undefined : qualityScorecard}
        domainSummary={isIdentityBlocked ? undefined : domainSummary}
        syncStatus={effectiveSyncStatus}
        serverRevision={editor.serverRevision}
        isRefreshing={isRefreshing}
        onRefresh={handleRefreshWorkspace}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        user={user}
        onSignOut={handleSignOut}
      />

      {/* ── ROW 2: CONTEXTUAL FLOOR & ACTION BAR (40px FIXED) ── */}
      {workspaceMode === 'studio' && !isIdentityBlocked && activeTab !== 'cad-editor' && (
        <StudioContextBar
          activeTab={activeTab}
          floors={editor.building.floors}
          activeFloorId={editor.activeFloor.id}
          onSwitchFloor={(fid) => editor.switchFloor(fid)}

          // 2D Plan
          activeDiscipline={activeDiscipline}
          onSelectDiscipline={setActiveDiscipline}
          onOpenEditPlan={() => setActiveTab('2d-plan')}
          onRegeneratePlan={handleRegenerateVariant}
          onRegenerateRevision={handleRegenerateRevision}
          onRerunSameSeed={handleRerunSameSeed}
          onOpenParentVariant={generationContext.lineage?.parentProjectId ? handleOpenParentVariant : undefined}
          generationSeed={generationSeed}
          isGenerating={isGenerating}
          canRegenerate={Boolean(generationContext.brief || lastBrief.current)}
          generationContext={generationContext}
          showInspector={showInspector}
          onToggleInspector={() => setShowInspector((prev) => !prev)}
          onOpenAiFloorPlan={()=>setAiFloorPlanOpen(true)}
          onOpenReraStatement={() => setIsReraModalOpen(true)}

          // 2D Sheet
          autoFurnish={autoFurnish}
          onToggleAutoFurnish={() => setAutoFurnish((prev) => !prev)}
          circulationOverlay={circulationOverlay}
          onToggleCirculation={() => setCirculationOverlay((prev) => !prev)}
          showDimensions={showDimensions}
          onToggleDimensions={() => setShowDimensions((prev) => !prev)}
          validationIssuesCount={engineeringGate.failingCrossings.length}
          engineeringGate={engineeringGate}
          showRoomPadlocks={showRoomPadlocks}
          onToggleRoomPadlocks={() => setShowRoomPadlocks((prev) => !prev)}

          // 3D Studio
          isolateFloor3d={isolateFloor3d}
          onToggleIsolateFloor3d={() => setIsolateFloor3d((prev) => !prev)}
          studioEngine={studioEngine}
          onSelectStudioEngine={setStudioEngine}

          // Split View
          splitLeftMode={splitLeftMode}
          onSelectSplitLeftMode={setSplitLeftMode}
          onResetSplit5050={() => setSplitRatio(50)}

          // Stage B2 Parametric Ripple
          autoSolveStructure={autoSolveStructure}
          isAutoSolvingStructure={isAutoSolvingStructure}
          onToggleAutoSolveStructure={() => void handleAutoSolveStructure()}
          onUndoParametric={handleParametricUndo}
          canUndoParametric={true}

          // Unified Revision Save / Undo / Redo
          onSaveProject={() => void handleSaveProject()}
          isSavingProject={editor.syncState === 'syncing'}
          onUndo={() => editor.undo()}
          canUndo={editor.canUndo}
          onRedo={() => editor.redo()}
          canRedo={editor.canRedo}
        />
      )}

      {activeConflict && (
        <div
          data-testid="revision-conflict-banner"
          role="alert"
          className="bg-red-50 border-b border-red-200 px-4 py-2 flex items-center justify-between text-xs text-red-900 relative z-50 shrink-0"
        >
          <span>
            Revision conflict: your draft is based on Rev #{activeConflict.expectedBaseRevision}, while server is at Rev #{activeConflict.currentRevision}. Your local edits are preserved.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="conflict-reload-btn"
              onClick={async () => {
                setPascalConflict(null);
                const reloaded = await editor.reloadLatestFromServer();
                if (reloaded) {
                  setSyncStatus('synced');
                  setSync3dCount((c) => c + 1);
                  showToast(`Loaded latest server revision #${activeConflict.currentRevision}`);
                }
              }}
              className="px-2.5 py-1 rounded border border-red-300 bg-white hover:bg-red-100 font-semibold text-red-900 cursor-pointer"
            >
              Reload Latest
            </button>
            <button
              type="button"
              data-testid="conflict-reapply-btn"
              onClick={async () => {
                const targetRev = activeConflict.currentRevision;
                setPascalConflict(null);
                if (editor.conflict) {
                  editor.reapplyDraftOnLatest();
                }
                const res = await editor.commitToServer({
                  expectedBaseRevision: targetRev,
                  source: 'conflict_reapply',
                });
                if (res.ok) {
                  setSyncStatus('synced');
                  showToast(`Reapplied draft onto Rev #${targetRev} -> committed Rev #${res.revision}`);
                } else if (res.status === 409 && res.conflict) {
                  showToast(`Another edit landed (Rev #${res.conflict.currentRevision})`);
                }
              }}
              className="px-2.5 py-1 rounded bg-red-700 hover:bg-red-800 text-white font-semibold cursor-pointer"
            >
              Reapply My Edits
            </button>
          </div>
        </div>
      )}

      {/* ── MAIN WORKSPACE VIEWPORT (REMAINING 85%+ HEIGHT) ── */}
      <main className="flex-1 relative overflow-hidden flex flex-col min-h-0 bg-[#F7F5F0]">
        {/* SETUP WIZARD (When user creates a new project) */}
        {workspaceMode === 'setup' && (
          <ProjectSetupWizard
            onGenerate={handleGenerate}
            onCancel={() => {
              if (onBackToProjects) {
                onBackToProjects();
              } else {
                setWorkspaceMode('studio');
                setActiveTab('3d-studio');
              }
            }}
          />
        )}

        {/* IDENTITY LOADING / RECOVERY GATE */}
        {workspaceMode === 'studio' && projectLoadState === 'error' && projectLoadError && (
          <section
            role="alert"
            data-testid="project-recovery-panel"
            aria-label="Project recovery state"
            className="flex flex-1 items-center justify-center p-6 bg-slate-950 text-slate-100"
          >
            <div className="max-w-lg w-full rounded-xl border border-rose-500/40 bg-slate-900 p-6 shadow-2xl">
              <h2 className="text-base font-bold text-rose-300">Requested Project Unavailable</h2>
              <p className="mt-2 text-xs text-slate-300" data-testid="project-recovery-message">
                {projectLoadError.message}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-400">
                Requested Project ID: {projectLoadError.projectId}
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  data-testid="project-recovery-retry-btn"
                  onClick={() => {
                    loadedRouteKeyRef.current = null;
                    setRetryLoadNonce((n) => n + 1);
                  }}
                  className="rounded bg-amber-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Retry Loading
                </button>
                <button
                  type="button"
                  data-testid="project-recovery-hub-btn"
                  onClick={() => {
                    if (onBackToProjects) onBackToProjects();
                    else if (typeof window !== 'undefined') window.location.href = '/projects';
                  }}
                  className="rounded border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Back to Project Hub
                </button>
              </div>
            </div>
          </section>
        )}

        {workspaceMode === 'studio' && isIdentityBlocked && projectLoadState !== 'error' && (
          <section
            role="status"
            data-testid="project-loading-panel"
            aria-label="Loading requested project"
            className="flex flex-1 items-center justify-center p-6 bg-slate-950 text-slate-100"
          >
            <div className="max-w-md w-full rounded-xl border border-slate-700 bg-slate-900 p-6 text-center shadow-xl">
              <h2 className="text-sm font-bold text-slate-100">Loading Project</h2>
              <p className="mt-2 font-mono text-xs text-amber-300">
                {reqProjectId}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Syncing canonical geometry and revision metadata before unlocking Studio and Export Center...
              </p>
            </div>
          </section>
        )}

        {workspaceMode === 'studio' && !isIdentityBlocked && (
          <>
        {/* 1. 2D ENGINEERING PLAN */}
        {workspaceMode === 'studio' && activeTab === '2d-plan' && (
          <>
          <ArchitecturalCADWorkspace
            editor={editor}
            onRegeneratePlan={handleRegenerateVariant}
            generationSeed={generationSeed}
            isGenerating={isGenerating}
            canRegenerate={Boolean(generationContext.brief || lastBrief.current)}
            mode="engineering"
            hideToolbars={true}
            showInspector={showInspector}
            onCloseInspector={() => setShowInspector(false)}
            activeDiscipline={activeDiscipline}
            onDisciplineChange={setActiveDiscipline}
          />
            {editor.activeFloor.openingAudit && (() => {
              const oa = editor.activeFloor.openingAudit!;
              const storedVentOk = Boolean(oa.meetsVentilationTargets && oa.nbc2016Compliant);
              const liveVentOk = liveFloorVent ? liveFloorVent.habitableOperableWfrPct >= 4 && liveFloorVent.floorIssues.length === 0 : true;
              const failingVentRooms = (editor.activeFloor.rooms ?? []).filter(
                (r) => r.ventilation && r.ventilation.meetsOpeningTargets === false,
              );
              const ventOk = storedVentOk && liveVentOk && failingVentRooms.length === 0;
              const ventDetail = !ventOk
                ? failingVentRooms.length > 0
                  ? ` (${failingVentRooms.length} room${failingVentRooms.length === 1 ? '' : 's'} below target)`
                  : liveFloorVent && liveFloorVent.floorIssues.length > 0
                    ? ` (${liveFloorVent.floorIssues.length} issue${liveFloorVent.floorIssues.length === 1 ? '' : 's'})`
                    : ' (stored opening audit failed)'
                : '';
              const bldgVentStatus =
                domainSummary?.ventilationStatus ??
                (editor.building?.metadata as { projectStatus?: { assessments?: { ventilationAndDaylight?: { status?: string } } } } | undefined)
                  ?.projectStatus?.assessments?.ventilationAndDaylight?.status;
              const ventFooterLabel = !ventOk
                ? `REVIEW${ventDetail}`
                : bldgVentStatus === 'FAIL'
                  ? 'REVIEW (building ventilation failed)'
                  : bldgVentStatus === 'NOT_VERIFIED'
                    ? 'FLOOR OPENINGS PASS · building ventilation NOT_VERIFIED'
                    : 'PASS';
              return (
                <output data-testid="plan-ventilation-summary"
                  className="shrink-0 max-h-20 overflow-auto border-t border-argon-border bg-argon-card px-2 py-1 text-xs text-argon-text">
                  {editor.building?.metadata.spaceStrategy && <span data-testid="plan-ai-status">
                    {editor.building.metadata.spaceStrategy.aiGuided
                      ? `✨ Rev #${editor.building.version ?? 1} Provenance: AI-Guided (${editor.building.metadata.spaceStrategy.model}, ${((editor.building.metadata.spaceStrategy.latencyMs ?? 0) / 1000).toFixed(1)}s)`
                      : `⚡ Rev #${editor.building.version ?? 1} Provenance: Deterministic fallback (${editor.building.metadata.spaceStrategy.aiFallbackReason === 'quota_429' ? 'Gemini 429 Quota' : editor.building.metadata.spaceStrategy.aiFallbackReason ?? 'stored plan'} · independent of live health)`} · </span>}
                  NBC 2016 ventilation {ventFooterLabel}
                  {' · WFR '}{(liveFloorVent ? liveFloorVent.habitableWfrPct : oa.livingWfrPct).toFixed(1)}%
                  {' · Operable '}{(liveFloorVent ? liveFloorVent.habitableOperableWfrPct : oa.livingOperablePct).toFixed(1)}%
                  {' · Living min '}{oa.livingWfrPct.toFixed(1)}%/{oa.livingOperablePct.toFixed(1)}% op
                  {' · Passage '}{(oa.passageAreaRatio * 100).toFixed(1)}%
                  {' · Corner doors '}{oa.cornerBackedDoorsPct.toFixed(0)}%
                </output>
              );
            })()}
            {generationFindings.length > 0 && <details data-testid="plan-generation-warnings"
              className="shrink-0 max-h-[25%] overflow-auto border-t border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
              <summary className="cursor-pointer select-none">
                {generationFindings.length} design advisor{generationFindings.length === 1 ? 'y' : 'ies'} · professional review required
              </summary>
              <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-4">
                {generationFindings.map((finding, i) => <li key={i}>{finding}</li>)}
              </ul>
            </details>}
          </>
        )}

        {hasActivatedCad && workspaceMode === 'studio' && (
          <div
            aria-hidden={activeTab !== 'cad-editor'}
            className={activeTab === 'cad-editor'
              ? 'absolute inset-0'
              : 'invisible pointer-events-none absolute inset-x-0 -top-10 bottom-0 -z-10'}
          >
            {effectiveSyncStatus !== 'synced' || editor.serverRevision !== editor.building.version ? (
              <div role="status" className="p-6 text-sm">
                {effectiveSyncStatus === 'syncing' ? 'Saving revision…' :
                  'CAD requires a saved revision. Save your changes or resolve the sync issue first.'}
              </div>
            ) : <CadStudioFrame
              key={editor.projectId}
              projectId={editor.projectId}
              floors={
                hasStructuralCadSheet
                  ? [
                      ...editor.building.floors,
                      { id: 'STRUCTURAL_DETAILING', name: 'Structural Detailing & BBS' },
                    ]
                  : editor.building.floors
              }
              floorId={cadTargetFloorId ?? editor.activeFloor.id}
              canonicalVersion={editor.building.version}
              syncNonce={cadSyncNonce}
              onSwitchFloor={(fid) => {
                if (fid === 'STRUCTURAL_DETAILING') {
                  setCadTargetFloorId(fid);
                } else {
                  setCadTargetFloorId(null);
                  editor.switchFloor(fid);
                }
              }}
            />}
          </div>
        )}

        {/* 2. 2D PRESENTATION SHEET (ARCHLANG) */}
        {workspaceMode === 'studio' && activeTab === '2d-sheet' && (
          <ArchLangPresentationSheet
            building={editor.building}
            floorId={editor.activeFloor.id}
            lockedRoomIds={lockedRoomIds}
            onLockedRoomsChange={setLockedRoomIds}
          />
        )}

        {/* 3. 3D STUDIO (KEEP-ALIVE PASCAL STUDIO OR STANDARD MASSING) */}
        {hasActivated3d && workspaceMode === 'studio' && studioEngine === 'pascal' && activeTab !== 'split-view' && (
          <div
            data-testid="pascal-keepalive-container"
            aria-hidden={activeTab !== '3d-studio'}
            className={
              activeTab === '3d-studio'
                ? 'flex-1 min-h-0 relative'
                : 'invisible pointer-events-none absolute inset-0 -z-10 overflow-hidden'
            }
          >
            <PascalStudioFrame
              projectId={editor.building.projectId}
              building={editor.building}
              syncSource={editor.building === buildingFrom3dRef.current ? '3d' : '2d'}
              expectedBaseRevision={editor.serverRevision}
              lockedRoomIds={editor.generationControl.lockedEntityIds}
              onBuildingUpdate={(updatedBuilding, source, meta) => {
                if (source === '3d') {
                  buildingFrom3dRef.current = updatedBuilding;
                } else {
                  buildingFrom3dRef.current = null;
                }
                setPascalConflict(null);
                editor.applyExternalBuildingChange(updatedBuilding, {
                  source: source ?? '3d',
                  description: source === '3d' ? '3D Pascal edit' : 'External building update',
                  serverRevision: meta?.revision,
                  canonicalHash: meta?.canonicalHash,
                  syncState: meta?.revision !== undefined ? 'synced' : undefined,
                  sceneSettings: meta?.sceneSettings,
                });
              }}
              onSyncStatusChange={setSyncStatus}
              onRevisionConflict={(c) => {
                setSyncStatus('conflict');
                setPascalConflict({
                  expectedBaseRevision: typeof c.expectedBaseRevision === 'number'
                    ? c.expectedBaseRevision
                    : (editor.serverRevision ?? 0),
                  currentRevision: typeof c.currentRevision === 'number' ? c.currentRevision : 0,
                  currentHash: c.currentHash,
                  currentBuilding: c.currentBuilding,
                });
              }}
              onUndoRequest={() => editor.undo()}
              onSceneSettingsSaved={(settings) => {
                setPascalConflict(null);
                setSyncStatus('synced');
                editor.updateSceneSettings(settings, { syncState: 'synced' });
              }}
              activeFloorId={editor.activeFloor.id}
              onActiveFloorChange={editor.switchFloor}
              reloadKey={sync3dCount}
              paused={activeTab !== '3d-studio'}
              onFallbackToStandard={() => setStudioEngine('standard')}
            />
          </div>
        )}
        {workspaceMode === 'studio' && activeTab === '3d-studio' && studioEngine !== 'pascal' && (
          <div className="flex-1 min-h-0 relative">
            <ModelWorkspace
              building={editor.building}
              activeFloorId={editor.activeFloor.id}
              selection={editor.selection}
              onSelectEntity={editor.selectEntity}
              onClearSelection={editor.clearSelection}
              onSwitchFloor={editor.switchFloor}
              onApplyBuilding={editor.applyRefinement}
              generationControl={editor.generationControl}
            />
          </div>
        )}

        {/* 4. SYNCHRONIZED SPLIT VIEW (2D + 3D) */}
        {workspaceMode === 'studio' && activeTab === 'split-view' && (
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row overflow-hidden border-t border-[#E2DDD5]">
            {/* Left Pane (2D) */}
            <div
              data-testid="split-pane-left"
              className="split-pane-left min-w-0 min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-[#E2DDD5]"
              style={{ flex: `${splitRatio} 1 0%` }}
            >
              <div className="px-3 py-1.5 bg-[#FFFFFF] border-b border-[#E2DDD5] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#181D23]">
                  {splitLeftMode === 'engineering' ? '2D Engineering Plan' : '2D Presentation Sheet (ArchLang)'}
                </span>
                <span className="text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-1.5 py-0.5 rounded">
                  2D ⇄ 3D Synced
                </span>
              </div>
              <div className="flex-1 min-h-0 relative">
                {splitLeftMode === 'engineering' ? (
                  <ArchitecturalCADWorkspace
                    editor={editor}
                    mode="engineering"
                    hideToolbars={true}
                    showInspector={false}
                  />
                ) : (
                  <ArchLangPresentationSheet
                    building={editor.building}
                    floorId={editor.activeFloor.id}
                    lockedRoomIds={lockedRoomIds}
                    onLockedRoomsChange={setLockedRoomIds}
                  />
                )}
              </div>
            </div>

            {/* Split Divider */}
            <div
              data-testid="split-pane-divider"
              className="split-pane-divider hidden lg:block w-1 bg-[#E2DDD5] cursor-col-resize hover:bg-[#B45309] transition shrink-0"
            />

            {/* Right Pane (3D Pascal Studio) */}
            <div
              data-testid="split-pane-right"
              className="split-pane-right min-w-0 min-h-0 flex flex-col"
              style={{ flex: `${100 - splitRatio} 1 0%` }}
            >
              <div className="px-3 py-1.5 bg-[#FFFFFF] border-b border-[#E2DDD5] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#181D23]">Pascal 3D Studio</span>
                <button
                  type="button"
                  data-testid="split-sync-btn"
                  onClick={() => setSync3dCount((c) => c + 1)}
                  className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-[#B45309] border border-amber-200 text-[11px] font-bold transition"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Sync 2D → 3D</span>
                </button>
              </div>
              <div className="flex-1 min-h-0 relative">
                <PascalStudioFrame
                  projectId={editor.building.projectId}
                  building={editor.building}
                  syncSource={editor.building === buildingFrom3dRef.current ? '3d' : '2d'}
                  expectedBaseRevision={editor.serverRevision}
                  lockedRoomIds={editor.generationControl.lockedEntityIds}
                  onBuildingUpdate={(updatedBuilding, source, meta) => {
                    if (source === '3d') {
                      buildingFrom3dRef.current = updatedBuilding;
                    } else {
                      buildingFrom3dRef.current = null;
                    }
                    setPascalConflict(null);
                    editor.applyExternalBuildingChange(updatedBuilding, {
                      source: source ?? '3d',
                      description: source === '3d' ? '3D Pascal edit' : 'External building update',
                      serverRevision: meta?.revision,
                      canonicalHash: meta?.canonicalHash,
                      syncState: meta?.revision !== undefined ? 'synced' : undefined,
                      sceneSettings: meta?.sceneSettings,
                    });
                  }}
                  onSyncStatusChange={setSyncStatus}
                  onRevisionConflict={(c) => {
                    setSyncStatus('conflict');
                    setPascalConflict({
                      expectedBaseRevision: typeof c.expectedBaseRevision === 'number'
                        ? c.expectedBaseRevision
                        : (editor.serverRevision ?? 0),
                      currentRevision: typeof c.currentRevision === 'number' ? c.currentRevision : 0,
                      currentHash: c.currentHash,
                      currentBuilding: c.currentBuilding,
                    });
                  }}
                  onUndoRequest={() => editor.undo()}
                  onSceneSettingsSaved={(settings) => {
                    setPascalConflict(null);
                    setSyncStatus('synced');
                    editor.updateSceneSettings(settings, { syncState: 'synced' });
                  }}
                  activeFloorId={editor.activeFloor.id}
                  reloadKey={sync3dCount}
                  onFallbackToStandard={() => setStudioEngine('standard')}
                />
              </div>
            </div>
          </div>
        )}

        {/* 5. STRUCTURAL ENGINEERING STUDIO */}
        {workspaceMode === 'studio' && activeTab === 'structural' && (
          <StructuralAnalysisWorkspace
            key={editor.building.projectId || editor.projectId}
            projectId={editor.building.projectId || editor.projectId}
            building={editor.building}
            activeFloorId={editor.activeFloor.id}
            onActiveFloorChange={editor.switchFloor}
            expectedBaseRevision={editor.serverRevision}
            onRevisionConflict={(c) => {
              setSyncStatus('conflict');
              setPascalConflict({
                expectedBaseRevision: typeof c.expectedBaseRevision === 'number'
                  ? c.expectedBaseRevision
                  : (editor.serverRevision ?? 0),
                currentRevision: typeof c.currentRevision === 'number' ? c.currentRevision : 0,
                currentHash: c.currentHash,
                currentBuilding: c.currentBuilding,
              });
            }}
            onBuildingUpdate={(updated, meta) => {
              buildingFrom3dRef.current = null;
              editor.applyExternalBuildingChange(updated, {
                source: 'structural',
                description: 'Structural workspace update',
                serverRevision: meta?.revision,
                canonicalHash: meta?.canonicalHash,
                syncState: meta?.revision !== undefined ? 'synced' : undefined,
              });
            }}
            onOpenDetailingInCad={() => {
              setHasStructuralCadSheet(true);
              setCadTargetFloorId('STRUCTURAL_DETAILING');
              setHasActivatedCad(true);
              setActiveTab('cad-editor');
            }}
          />
        )}

        {workspaceMode === 'studio' && activeTab === '3d-building' && (
          <Building3DWorkspace
            building={editor.building}
            expectedBaseRevision={editor.serverRevision}
            onRevisionConflict={(c) => {
              setSyncStatus('conflict');
              setPascalConflict({
                expectedBaseRevision: typeof c.expectedBaseRevision === 'number'
                  ? c.expectedBaseRevision
                  : (editor.serverRevision ?? 0),
                currentRevision: typeof c.currentRevision === 'number' ? c.currentRevision : 0,
                currentHash: c.currentHash,
                currentBuilding: c.currentBuilding,
              });
            }}
            onBuildingUpdate={(updated, meta) => {
              buildingFrom3dRef.current = null;
              editor.applyExternalBuildingChange(updated, {
                source: '3d_building',
                description: '3D building workspace update',
                serverRevision: meta?.revision,
                canonicalHash: meta?.canonicalHash,
                syncState: meta?.revision !== undefined ? 'synced' : undefined,
              });
            }}
          />
        )}

        {workspaceMode === 'studio' && activeTab === 'bim-mep' && (
          <BimMepWorkspace
            building={editor.building}
            activeFloorId={editor.activeFloor.id}
            onActiveFloorChange={editor.switchFloor}
          />
        )}

        {workspaceMode === 'studio' && activeTab === 'export' && (
          areaReport?.status === 'BLOCKED'
            ? <div className="overflow-auto bg-slate-900 p-4 text-white">Export blocked until area issues are resolved.<ApartmentAreaReport report={areaReport}/></div>
            : <ExportCenterWorkspace editor={editor} expectedProjectId={reqProjectId ?? undefined} />
        )}
          </>
        )}

        {diagnostic?.metadata.areaAssessment && (
          <div className="fixed inset-0 z-[220] flex items-center justify-center bg-slate-950/80 p-4">
            <div role="dialog" aria-modal="true" aria-label="Review apartment targets" className="max-h-[94vh] w-full max-w-4xl overflow-auto rounded-2xl border border-slate-700 bg-slate-900 p-3 text-white">
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-2">
                <strong className="text-amber-200">Diagnostic draft · not saved</strong>
                <div className="flex flex-wrap items-center gap-2">
                  {retryGeneration.current && !diagnostic.metadata.heightAudit?.errors?.length && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiagnostic(null);
                        setDiagnosticContext(null);
                        setGenerationError('');
                        retryGeneration.current?.();
                      }}
                      className="rounded-md bg-amber-600 px-4 py-2 text-sm font-medium text-white hover:bg-amber-500"
                    >
                      Retry
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      stopGenerationWorker();
                      retryGeneration.current = null;
                      setIsGenerating(false);
                      setDiagnostic(null);
                      setDiagnosticContext(null);
                      setGenerationError('');
                      setWorkspaceMode('setup');
                    }}
                    className="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
                  >
                    Edit brief
                  </button>
                  <button
                    type="button"
                    onClick={cancelGeneration}
                    className="rounded-md border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
                  >
                    {workspaceMode === 'setup' ? 'Close' : 'Back to project'}
                  </button>
                </div>
              </div>
              <p className="px-4 pt-2 text-sm text-amber-200">
                {diagnostic.metadata.heightAudit?.errors?.length ? 'This layout needs a clearance adjustment before it can be saved.' : generationError}
              </p>
              <p className="px-4 pt-1 text-xs text-slate-300">
                Your saved project is unchanged. Use <strong className="text-white">Find verified fixes</strong> to check alternatives or <strong className="text-white">Edit brief</strong> to adjust the requirements.
              </p>
              <p className="px-4 pt-1 text-xs text-slate-400">{diagnostic.metadata.spaceStrategy?.aiGuided ? 'AI-assisted' :
                'Deterministic planning · ' + (diagnostic.metadata.spaceStrategy?.aiFallbackReason === 'no_key' ? 'Gemini is not configured' : (diagnostic.metadata.spaceStrategy?.aiFallbackReason ?? 'offline').replaceAll('_', ' '))}</p>
              <DraftFloor building={diagnostic}/>
              <VerifiedFixRecoveryPanel
                key={diagnostic.id}
                diagnostic={diagnostic}
                context={diagnosticContext}
                onApplyAlternative={(alt) => {
                  const chosen = alt.building;
                  const resolvedProjectId = chosen.projectId;
                  const resolvedName = chosen.name || 'Recovered Project';
                  stopGenerationWorker();
                  retryGeneration.current = null;
                  setIsGenerating(false);
                  setDiagnostic(null);
                  setDiagnosticContext(null);
                  setGenerationError('');
                  editor.setBuilding(chosen, resolvedName, {}, 'residential');
                  projectStorage.setActiveProjectId(resolvedProjectId);
                  if (onSelectProjectRoute) {
                    onSelectProjectRoute(resolvedProjectId);
                  } else if (typeof window !== 'undefined') {
                    window.history.replaceState(
                      null,
                      '',
                      `/studio?project=${encodeURIComponent(resolvedProjectId)}&tab=2d-plan`,
                    );
                  }
                  void editor.commitToServer({
                    source: 'verified_recovery_apply',
                    buildingOverride: chosen,
                  });
                  const firstResidential = chosen.floors.find(
                    (floor) => floor.floorUse === 'RESIDENTIAL' || Boolean(floor.apartmentUnits?.length),
                  );
                  if (firstResidential) editor.switchFloor(firstResidential.id);
                  setWorkspaceMode('studio');
                  setActiveTab('2d-plan');
                  showToast(`Applied verified alternative: ${alt.label}`);
                }}
              />
              <ApartmentAreaReport report={diagnostic.metadata.areaAssessment}/>
            </div>
          </div>
        )}
        {choices && <PlanChoices batch={choices} back={cancelGeneration}/>}
        {/* Generation Progress Modal */}
        <GenerationProgressModal
          key={generationAttempt}
          isOpen={isGenerating && !diagnostic && !choices}
          requestTimeoutMs={requestTimeoutMs}
          progress={pipelineProgress}
          error={generationError}
          onRetry={retryGeneration.current ?? undefined}
          onCancel={cancelGeneration}
        />
      </main>

      {/* ── INTERACTIVE MODALS & DRAWERS ── */}
      {aiFloorPlanOpen && <Ai3DFloorPlanModal key={editor.projectId+editor.activeFloor.id} building={editor.building} floor={editor.activeFloor} projectId={editor.projectId} onClose={()=>setAiFloorPlanOpen(false)}/>}
      {isReraModalOpen && (
        <ReraAreaStatementDialog building={editor.building} onClose={() => setIsReraModalOpen(false)} />
      )}
      {/* Command Palette Modal (⌘K) */}
      <CommandPaletteModal
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onSwitchMode={(mode) => {
          setWorkspaceMode('studio');
          setActiveTab(mode);
        }}
        onSwitchFloor={(fid) => editor.switchFloor(fid)}
        floors={editor.building.floors}
        onRefresh={handleRefreshWorkspace}
        onNewProject={() => setWorkspaceMode('setup')}
        onBackToHub={() => {
          if (onBackToProjects) onBackToProjects();
          else window.location.href = '/projects';
        }}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onSignOut={handleSignOut}
        onLoadDemo={handleLoadDemo}
      />

      {/* Settings Modal (⚙) */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSave={(settings: StudioSettings) => {
          showToast(`Preferences saved (${settings.unitSystem.toUpperCase()})`);
        }}
      />

      {/* Job Activity Drawer (🔔) */}
      <JobActivityDrawer
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
        projectId={editor.projectId}
      />
    </div>
  );
};

export default ArgonStudioShell;
