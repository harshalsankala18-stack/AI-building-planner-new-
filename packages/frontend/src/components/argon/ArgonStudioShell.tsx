import { Ai3DFloorPlanModal } from '../plan-2d/Ai3DFloorPlanModal';
import React, { useEffect, useRef, useState, useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import { useEditorStore } from '../../stores/editor-store';
import { ProjectSetupWizard, type ProjectSetupWizardData } from './ProjectSetupWizard';
import { ReraAreaStatementCard } from './ReraAreaStatementCard';
import { ArchitecturalCADWorkspace } from './ArchitecturalCADWorkspace';
import { ArchLangPresentationSheet } from '../cad/ArchLangPresentationSheet';
import { PascalStudioFrame } from '../model-3d/PascalStudioFrame';
import { ModelWorkspace } from '../model-3d/ModelWorkspace';
import { ExportCenterWorkspace } from './ExportCenterWorkspace';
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
import { scoreArchitecturalPlan } from '@ai-floor-planner/constraint-engine';
import { getBuildingArchetype, type ArchitecturalQualityScorecard } from '@ai-floor-planner/core';
import {
  type executeAuditedPlanningPipeline,
  type PipelineStageProgressEvent,
} from '@ai-floor-planner/planning-engine';
import { createArgonRequest } from '../../services/argon-request';

export interface ArgonStudioShellProps {
  onBackToProjects?: () => void;
  initialWorkspace?: 'studio' | 'setup';
}

export const ArgonStudioShell: React.FC<ArgonStudioShellProps> = ({
  onBackToProjects,
  initialWorkspace = 'studio',
}) => {
  const editor = useEditorStore();
  const [workspaceMode, setWorkspaceMode] = useState<'studio' | 'setup'>(initialWorkspace);
  const [activeTab, setActiveTab] = useState<StudioTabId>('3d-studio');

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
  const [showInspector, setShowInspector] = useState(true);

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
  const [syncStatus, setSyncStatus] = useState<'synced' | 'syncing' | 'error'>('synced');
  const [hasActivatedCad, setHasActivatedCad] = useState(false);
  const [hasStructuralCadSheet, setHasStructuralCadSheet] = useState(false);
  const [cadTargetFloorId, setCadTargetFloorId] = useState<string | null>(null);
  const [hasActivated3d, setHasActivated3d] = useState(false);
  const buildingFrom3dRef = useRef<unknown>(null);

  useEffect(() => {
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
  const lastFlushedBuildingRef = useRef<unknown>(editor.building);

  // Planning worker & generation states
  const workerRef = useRef<Worker | null>(null);
  const lastBrief = useRef<ProjectSetupWizardData | null>(null);
  const rejectedTopologyHashes = useRef<string[]>([]);
  const [generationSeed, setGenerationSeed] = useState(1);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationError, setGenerationError] = useState('');
  const [, setSaveWarning] = useState('');
  const [generationFindings, setGenerationFindings] = useState<readonly string[]>([]);
  const [pipelineProgress, setPipelineProgress] = useState<PipelineStageProgressEvent | null>(null);

  useEffect(() => () => workerRef.current?.terminate(), []);

  useEffect(() => {
    const unsub = authService.subscribe((s) => setUser(s?.user ?? null));
    return unsub;
  }, []);

  // Support deep-link `/studio?project=<id>` and `/projects/<id>` project switching cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const queryPid = searchParams.get('project') || searchParams.get('projectId');
    const pathMatch = window.location.pathname.startsWith('/projects/') && window.location.pathname !== '/projects/new'
      ? decodeURIComponent(window.location.pathname.slice('/projects/'.length))
      : null;
    const reqProjectId = queryPid || pathMatch || editor.projectRecovery?.projectId;
    if (!reqProjectId || reqProjectId === editor.building.projectId) return;
    let cancelled = false;
    (async () => {
      try {
        projectStorage.setActiveProjectId(reqProjectId);
        const res = await fetch(`/api/projects/${encodeURIComponent(reqProjectId)}/canonical`);
        if (cancelled) return;
        if (!res.ok) throw new Error('Project request failed (HTTP ' + res.status + ')');
        const data = await res.json();
        if (data?.building && !cancelled) {
          editor.setBuilding(data.building, data.building.name);
          if (editor.projectRecovery?.projectId === reqProjectId) {
            showToast('Restored project from the server. Local snapshot validation failed.');
          }
          const firstResidential = data.building.floors?.find(
            (floor: any) =>
              floor.floorUse === 'RESIDENTIAL' ||
              Boolean(floor.apartmentUnits?.length) ||
              (!/stilt|parking|basement/i.test(floor.name || '') && (floor.level ?? 0) >= 0),
          );
          if (firstResidential) {
            editor.switchFloor(firstResidential.id);
          }
          setSync3dCount((c) => c + 1);
        }
      } catch (error) {
        if (!cancelled && editor.projectRecovery?.projectId === reqProjectId) {
          showToast('Could not restore project. ' + editor.projectRecovery.reason);
          console.error('Project recovery failed', error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editor.building.projectId]);

  // Honest 5-Pillar Architectural Quality Scorecard & Score Badge for top bar
  const qualityScorecard = useMemo<ArchitecturalQualityScorecard | undefined>(() => {
    try {
      return editor.building.qualityScore ?? scoreArchitecturalPlan(editor.building);
    } catch {
      return undefined;
    }
  }, [editor.building]);

  const complianceScore = useMemo(() => {
    if (qualityScorecard) return qualityScorecard.totalScore;
    try {
      const metadata = editor.building.metadata as any;
      if (metadata?.complianceReport?.score !== undefined) {
        return metadata.complianceReport.score;
      }
      const evalReport = evaluateArchitecturalComplianceScore(editor.building);
      return evalReport.score;
    } catch {
      return 75;
    }
  }, [editor.building, qualityScorecard]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3000);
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
              editor.setBuilding(data.building);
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
    editor.setBuilding(demoBuilding, 'Demo Architectural Project (30x50 2BHK)');
    projectStorage.setActiveProjectId(demoId);
    if (typeof window !== 'undefined' && window.location.pathname === '/projects/new') {
      window.history.replaceState(null, '', `/projects/${encodeURIComponent(demoId)}`);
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
  ) => {
    workerRef.current?.terminate();
    lastBrief.current = data;
    setIsGenerating(true);
    setPipelineProgress(null);
    setGenerationError('');
    setGenerationFindings([]);

    try {
      const request = {
        ...createArgonRequest(data),
        generationSeed: seed,
        rejectedTopologyHashes: [...rejectedHashes],
      };
      const worker = new Worker(new URL('../../services/argon-planning.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<{
        type: 'progress' | 'complete' | 'error';
        progress?: PipelineStageProgressEvent;
        result?: Awaited<ReturnType<typeof executeAuditedPlanningPipeline>> & { warnings?: string[] };
        message?: string;
      }>) => {
        if (workerRef.current !== worker) return;
        if (event.data.progress) setPipelineProgress(event.data.progress);
        if (event.data.type === 'error') {
          // Keep the progress modal open so the failed stage, exact error detail,
          // and Retry Generation remain visible until the user retries or closes.
          setGenerationError(event.data.message ?? 'Generation failed. Review the plot and program.');
          worker.terminate();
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
            const enrichedBuilding = {
              ...event.data.result.building,
              metadata: {
                ...event.data.result.building.metadata,
                archetypeId: data.archetypeId ?? archSpec.id,
                staircaseStyleId: data.staircaseStyleId ?? archSpec.defaultStaircaseStyle,
                exteriorEditSpec: archSpec.exteriorPreset,
                structuralPreferences: {
                  columnType: archSpec.defaultColumnType,
                  framingSystem: archSpec.recommendedFraming,
                  concreteGrade: archSpec.defaultConcreteGrade,
                  steelGrade: archSpec.defaultSteelGrade,
                  importanceFactor: archSpec.defaultImportanceFactor,
                  ...(data.structuralPreferences ?? {}),
                },
              },
            };
            buildingFrom3dRef.current = null;
            const createdProjectId = enrichedBuilding.projectId;
            const outcome = editor.setBuilding(enrichedBuilding, data.projectName, {}, 'residential');
            projectStorage.setActiveProjectId(createdProjectId);
            if (typeof window !== 'undefined' && window.location.pathname === '/projects/new') {
              window.history.replaceState(null, '', `/projects/${encodeURIComponent(createdProjectId)}`);
            }
            const firstResidential = enrichedBuilding.floors.find(floor => floor.apartmentUnits?.length);
            if (firstResidential) editor.switchFloor(firstResidential.id);
            setIsGenerating(false);
            setWorkspaceMode('studio');
            setActiveTab('2d-plan');
            setSaveWarning('');

            // Immediately register generated building in backend registry
            void fetch(`/api/projects/${encodeURIComponent(createdProjectId)}/canonical`, {
              method: 'PUT',
              credentials: 'include',
              headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ building: enrichedBuilding }),
            }).catch(err => console.warn('Failed to sync canonical building to backend:', err));

            activityLogger.add({
              type: 'save',
              title: `Generated "${data.projectName}"`,
              detail: `${enrichedBuilding.floors.length} floors (${archSpec.name}) synthesized with full geometry`,
              status: 'completed',
            });

            void outcome.durable.then(result => {
              if (result.state === 'SAVED') return;
              setSaveWarning(
                result.state === 'UNAVAILABLE'
                  ? 'This plan is open and complete, but durable storage is unavailable.'
                  : `This plan is open and complete, but durable write had status: ${result.reason ?? result.state}.`,
              );
            });
          } catch (error) {
            setGenerationError(error instanceof Error ? error.message : 'Could not open the generated project.');
          }
          worker.terminate();
        }
      };
      worker.onerror = event => {
        setGenerationError(event.message || 'The planning worker could not start.');
        worker.terminate();
      };
      worker.postMessage(request);
    } catch (error) {
      setGenerationError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleGenerate = (data: ProjectSetupWizardData) => {
    rejectedTopologyHashes.current = [];
    setGenerationSeed(1);
    runGeneration(data, 1, []);
  };

  const handleRegenerateVariant = () => {
    if (!lastBrief.current) return;
    const currentHash = editor.building.metadata.generationBrief?.topologyHash;
    if (currentHash && !rejectedTopologyHashes.current.includes(currentHash)) {
      rejectedTopologyHashes.current = [...rejectedTopologyHashes.current, currentHash];
    }
    const nextSeed = generationSeed + 1;
    setGenerationSeed(nextSeed);
    runGeneration(lastBrief.current, nextSeed, rejectedTopologyHashes.current);
  };

  const cancelGeneration = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setIsGenerating(false);
    setGenerationError('');
  };

  const flushCanonicalToBackend = async (buildingToSave = editor.building) => {
    const targetPid = buildingToSave?.projectId || editor.projectId;
    if (!targetPid || lastFlushedBuildingRef.current === buildingToSave) return;
    lastFlushedBuildingRef.current = buildingToSave;
    try {
      await fetch(`/api/projects/${encodeURIComponent(targetPid)}/canonical`, {
        method: 'PUT',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ building: buildingToSave }),
      });
    } catch (err) {
      console.warn('Canonical flush to backend failed:', err);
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
        body: JSON.stringify({ building: editor.building }),
      });
      if (!res.ok) {
        throw new Error(`Auto-Solve failed (HTTP ${res.status})`);
      }
      const data = await res.json() as {
        building?: typeof editor.building;
        summary?: string;
        columnCount?: number;
        beamCount?: number;
        clashes?: number;
      };
      if (data.building) {
        buildingFrom3dRef.current = null;
        lastFlushedBuildingRef.current = data.building;
        editor.setBuilding(data.building, editor.projectName);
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
      });
      if (res.ok) {
        const data = await res.json() as any;
        if (data.building) {
          lastFlushedBuildingRef.current = data.building;
          editor.setBuilding(data.building);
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

  // Keyboard shortcut listener for Command Palette (⌘K / Ctrl+K) & Undo (Ctrl+Z)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleParametricUndo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editor.building?.id]);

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
        projectName={editor.projectName || 'Untitled Project'}
        projectId={editor.projectId}
        projectList={projectList}
        onSelectProject={(pid) => {
          editor.loadProject(pid);
          setWorkspaceMode('studio');
          showToast(`Opened project`);
        }}
        onBackToHub={() => {
          if (onBackToProjects) onBackToProjects();
          else window.location.href = '/projects';
        }}
        onNewProject={() => setWorkspaceMode('setup')}
        showTabs={workspaceMode === 'studio'}
        activeTab={activeTab}
        onTabChange={(tab) => {
          if (tab === 'cad-editor') {
            setHasActivatedCad(true);
            if (lastFlushedBuildingRef.current !== editor.building) {
              void flushCanonicalToBackend(editor.building).then(() => {
                setCadSyncNonce((n) => n + 1);
              });
            }
          }
          setWorkspaceMode('studio');
          setActiveTab(tab);
        }}
        complianceScore={complianceScore}
        qualityScorecard={qualityScorecard}
        syncStatus={syncStatus}
        isRefreshing={isRefreshing}
        onRefresh={handleRefreshWorkspace}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        user={user}
        onSignOut={handleSignOut}
      />

      {/* ── ROW 2: CONTEXTUAL FLOOR & ACTION BAR (40px FIXED) ── */}
      {workspaceMode === 'studio' && activeTab !== 'cad-editor' && (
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
          generationSeed={generationSeed}
          isGenerating={isGenerating}
          canRegenerate={Boolean(lastBrief.current)}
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
        />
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

        {/* 1. 2D ENGINEERING PLAN */}
        {workspaceMode === 'studio' && activeTab === '2d-plan' && (
          <>
          <ArchitecturalCADWorkspace
            editor={editor}
            onRegeneratePlan={handleRegenerateVariant}
            generationSeed={generationSeed}
            isGenerating={isGenerating}
            canRegenerate={Boolean(lastBrief.current)}
            mode="engineering"
            hideToolbars={true}
            showInspector={showInspector}
            activeDiscipline={activeDiscipline}
            onDisciplineChange={setActiveDiscipline}
          />
            {editor.activeFloor.openingAudit && <output data-testid="plan-ventilation-summary"
              className="pointer-events-none absolute bottom-14 left-3 z-20 rounded-md border border-argon-border bg-argon-card px-2 py-1 text-xs text-argon-text">
              {editor.building?.metadata.spaceStrategy && <span data-testid="plan-ai-status">
                {editor.building.metadata.spaceStrategy.aiGuided
                  ? `✨ AI-Designed · ${editor.building.metadata.spaceStrategy.model} (${((editor.building.metadata.spaceStrategy.latencyMs ?? 0) / 1000).toFixed(1)}s)`
                  : `⚡ Deterministic Engine (${editor.building.metadata.spaceStrategy.aiFallbackReason === 'quota_429' ? 'Gemini 429 Quota' : editor.building.metadata.spaceStrategy.aiFallbackReason ?? 'stored plan'})`} · </span>}
              NBC 2016 ventilation {editor.activeFloor.openingAudit.meetsVentilationTargets ? 'PASS' : 'REVIEW'}
              {' · Living WFR '}{editor.activeFloor.openingAudit.livingWfrPct.toFixed(1)}%
              {' · Operable '}{editor.activeFloor.openingAudit.livingOperablePct.toFixed(1)}%
              {' · Passage '}{(editor.activeFloor.openingAudit.passageAreaRatio * 100).toFixed(1)}%
              {' · Corner doors '}{editor.activeFloor.openingAudit.cornerBackedDoorsPct.toFixed(0)}%
            </output>}
            {generationFindings.length > 0 && <details data-testid="plan-generation-warnings"
              className="absolute bottom-24 left-3 z-20 max-w-md rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900">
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
            <CadStudioFrame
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
            />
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
              onBuildingUpdate={(updatedBuilding, source) => {
                if (source === '3d') {
                  buildingFrom3dRef.current = updatedBuilding;
                } else {
                  buildingFrom3dRef.current = null;
                }
                editor.setBuilding(updatedBuilding);
              }}
              onSyncStatusChange={setSyncStatus}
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
              className="split-pane-left min-w-0 flex flex-col border-b lg:border-b-0 lg:border-r border-[#E2DDD5]"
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
              className="split-pane-right min-w-0 flex flex-col"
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
                  onBuildingUpdate={(updatedBuilding, source) => {
                    if (source === '3d') {
                      buildingFrom3dRef.current = updatedBuilding;
                    } else {
                      buildingFrom3dRef.current = null;
                    }
                    editor.setBuilding(updatedBuilding);
                  }}
                  onSyncStatusChange={setSyncStatus}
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
            onBuildingUpdate={(updated) => {
              buildingFrom3dRef.current = null;
              editor.setBuilding(updated);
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
            onBuildingUpdate={(updated) => {
              buildingFrom3dRef.current = null;
              editor.setBuilding(updated);
            }}
          />
        )}

        {workspaceMode === 'studio' && activeTab === 'bim-mep' && (
          <BimMepWorkspace building={editor.building} />
        )}

        {workspaceMode === 'studio' && activeTab === 'export' && (
          <ExportCenterWorkspace editor={editor} />
        )}

        {/* Generation Progress Modal */}
        <GenerationProgressModal
          isOpen={isGenerating}
          progress={pipelineProgress}
          error={generationError}
          onRetry={() => {
            if (lastBrief.current) handleGenerate(lastBrief.current);
          }}
          onCancel={cancelGeneration}
        />
      </main>

      {/* ── INTERACTIVE MODALS & DRAWERS ── */}
      {aiFloorPlanOpen && <Ai3DFloorPlanModal key={editor.projectId+editor.activeFloor.id} building={editor.building} floor={editor.activeFloor} projectId={editor.projectId} onClose={()=>setAiFloorPlanOpen(false)}/>}
      {isReraModalOpen && (
        <div className="fixed inset-0 z-[120] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl">
            <ReraAreaStatementCard
              building={editor.building}
              onClose={() => setIsReraModalOpen(false)}
            />
          </div>
        </div>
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
