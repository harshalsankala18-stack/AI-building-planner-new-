import React, { useState } from 'react';
import {
  Building2,
  ChevronDown,
  DraftingCompass,
  Layers,
  Box,
  Split,
  Download,
  Grid3X3,
  FolderOpen,
  Plus,
  Check,
  RefreshCw,
  Command,
  Bell,
  Settings,
  ShieldCheck,
  AlertTriangle,
  X,
  LogOut,
} from 'lucide-react';
import type { ArchitecturalQualityScorecard } from '@ai-floor-planner/core';
import { reconcileArchitecturalScorecard } from '@ai-floor-planner/constraint-engine';
import type { EngineeringGateAssessment } from '@ai-floor-planner/geometry-engine';
import { type AuthUser } from '../../services/auth-service';

export type StudioTabId =
  | '2d-plan'
  | 'cad-editor'
  | '2d-sheet'
  | '3d-studio'
  | '3d-building'
  | 'split-view'
  | 'structural'
  | 'bim-mep'
  | 'export';

export interface StudioDomainSummary {
  readonly geometryStatus: 'PASS' | 'FAIL' | 'STALE' | 'UNASSESSED';
  readonly regulatoryStatus: 'VERIFIED' | 'VIOLATION' | 'NOT_VERIFIED' | 'STALE' | 'UNASSESSED';
  readonly structuralStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED' | 'STALE';
  readonly ventilationStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
  readonly parkingStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
  readonly fireRefugeStatus: 'PASS' | 'FAIL' | 'NOT_VERIFIED';
  readonly professionalReviewStatus: 'PROFESSIONAL_REVIEW_REQUIRED' | 'REVIEWED';
  readonly deliveryEligibility: 'ELIGIBLE_FOR_REVIEW' | 'BLOCKED' | 'NOT_VERIFIED';
  readonly deliveryBlockers: readonly string[];
}

export interface StudioTopBarProps {
  projectName: string;
  projectId: string;
  projectList: Array<{ id: string; name: string; floorCount?: number; roomCount?: number }>;
  onSelectProject: (projectId: string) => void;
  onBackToHub: () => void;
  onNewProject: () => void;
  activeTab: StudioTabId;
  onTabChange: (tab: StudioTabId) => void;
  showTabs?: boolean;
  complianceScore: number | null;
  complianceStatus?: 'ASSESSED' | 'STALE' | 'UNASSESSED';
  isLoadingProject?: boolean;
  engineeringGate?: EngineeringGateAssessment;
  qualityScorecard?: ArchitecturalQualityScorecard;
  domainSummary?: StudioDomainSummary;
  syncStatus?: 'synced' | 'local_draft' | 'syncing' | 'unsaved' | 'conflict' | 'error';
  serverRevision?: number;
  isRefreshing?: boolean;
  onRefresh: () => void;
  onOpenCommandPalette: () => void;
  onOpenNotifications: () => void;
  onOpenSettings: () => void;
  user: AuthUser | null;
  onSignOut: () => void;
}

export const StudioTopBar: React.FC<StudioTopBarProps> = ({
  projectName,
  projectId,
  projectList,
  onSelectProject,
  onBackToHub,
  onNewProject,
  activeTab,
  onTabChange,
  showTabs = true,
  complianceScore,
  complianceStatus,
  isLoadingProject = false,
  engineeringGate,
  qualityScorecard,
  domainSummary,
  syncStatus = 'synced',
  serverRevision,
  isRefreshing = false,
  onRefresh,
  onOpenCommandPalette,
  onOpenNotifications,
  onOpenSettings,
  user,
  onSignOut,
}) => {
  const [isProjectDropdownOpen, setIsProjectDropdownOpen] = useState(false);
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false);
  const [isScorePopoverOpen, setIsScorePopoverOpen] = useState(false);

  // Strict deduplication of projects by ID
  const uniqueProjects = React.useMemo(() => {
    const map = new Map<string, { id: string; name: string; floorCount?: number; roomCount?: number }>();
    for (const p of projectList) {
      if (!p.id) continue;
      if (!map.has(p.id)) {
        map.set(p.id, p);
      }
    }
    return Array.from(map.values());
  }, [projectList]);

  // Reconcile Architectural Quality total using the explicit formula breakdown when present.
  // Genuine penalties/caps (e.g. O-shape subtotal 99 -> final 49 Grade F) retain the authoritative
  // final score and Grade F; only unreconciled arithmetic mismatches fall back to pillarSum.
  const reconciliation = React.useMemo(() => {
    if (!qualityScorecard) return null;
    try {
      return reconcileArchitecturalScorecard(qualityScorecard);
    } catch {
      return null;
    }
  }, [qualityScorecard]);
  const pillarSum = reconciliation ? reconciliation.pillarSubtotal : null;
  const archScore = reconciliation ? reconciliation.authoritativeScore : (qualityScorecard ? qualityScorecard.totalScore : null);
  const archGrade = reconciliation ? reconciliation.grade : qualityScorecard?.grade;
  const hasArchScore = archScore !== null && Number.isFinite(archScore);
  const archScoreMismatch = Boolean(reconciliation && !reconciliation.reconciled);
  const formulaAdjusted = Boolean(reconciliation?.formulaAdjusted);
  const primaryDisplayScore = hasArchScore ? archScore : complianceScore;
  const isUnassessed = primaryDisplayScore === null || primaryDisplayScore === undefined;
  const isStale = !hasArchScore && !isUnassessed && complianceStatus === 'STALE';
  const isAssessingSave = !isLoadingProject && syncStatus === 'syncing' && domainSummary?.deliveryBlockers?.length === 1 && domainSummary.deliveryBlockers[0] === 'Architectural quality assessment is stale';
  const gateFailed = !isLoadingProject && !isAssessingSave && engineeringGate?.overallStatus === 'FAILED';
  const gateUnverified = !isLoadingProject && !isAssessingSave && engineeringGate?.overallStatus === 'UNVERIFIED';
  const deliveryBlocked = !isLoadingProject && !isAssessingSave && domainSummary?.deliveryEligibility === 'BLOCKED';
  const deliveryNotVerified = !isLoadingProject && !isAssessingSave && domainSummary?.deliveryEligibility === 'NOT_VERIFIED';
  const badgeToneClass = isLoadingProject || isAssessingSave
    ? 'border-slate-300 bg-slate-100 text-slate-600'
    : gateFailed || deliveryBlocked
      ? 'border-red-500/60 bg-red-50 text-red-700 hover:bg-red-100/80'
      : gateUnverified || deliveryNotVerified
        ? 'border-amber-500/60 bg-amber-50 text-amber-800 hover:bg-amber-100/80'
        : isUnassessed
          ? 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200/70'
          : isStale
            ? 'border-amber-500/50 bg-amber-50 text-amber-800 hover:bg-amber-100/80'
            : primaryDisplayScore >= 85
              ? 'border-emerald-500/40 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80'
              : primaryDisplayScore >= 65
                ? 'border-amber-500/50 bg-amber-50 text-amber-800 hover:bg-amber-100/80'
                : 'border-red-500/50 bg-red-50 text-red-700 hover:bg-red-100/80';
  const archScoreLabel = hasArchScore ? `${archScore}/100` : 'Unassessed';
  const scoreDisplayLabel = isLoadingProject
    ? 'Loading...'
    : isAssessingSave
      ? `${primaryDisplayScore ?? '—'}/100 · Assessing...`
      : `${
          isUnassessed
            ? 'Unassessed'
            : isStale
              ? `${primaryDisplayScore}/100 (Stale)`
              : `${primaryDisplayScore}/100`
        }${gateFailed ? ' · Gate Failed' : deliveryBlocked ? ' · Blocked' : gateUnverified || deliveryNotVerified ? ' · Unverified' : ''}`;
  const scoreTier = isLoadingProject || isAssessingSave
    ? 'loading'
    : gateFailed || deliveryBlocked
      ? 'crimson'
      : gateUnverified || deliveryNotVerified
        ? 'amber'
        : isUnassessed
          ? 'unassessed'
          : isStale
            ? 'stale'
            : primaryDisplayScore >= 85
              ? 'emerald'
              : primaryDisplayScore >= 65
                ? 'amber'
                : 'crimson';

  return (
    <>
    <header
      data-testid="studio-topbar"
      className="studio-top-bar argon-topbar h-[52px] max-h-[52px] bg-[#FFFFFF] border-b border-[#E2DDD5] flex items-center justify-between px-2.5 2xl:px-4 z-50 shrink-0 shadow-2xs select-none whitespace-nowrap overflow-hidden"
    >
      {/* ── LEFT ZONE: BRAND & DEDUPLICATED PROJECT SWITCHER ── */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onBackToHub}
          className="flex items-center gap-1.5 group hover:opacity-90 transition cursor-pointer"
          title="Back to Project Hub"
        >
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#B45309] text-white shadow-xs">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="font-black text-sm 2xl:text-base tracking-tighter uppercase italic text-[#181D23]">
            ARGON<span className="text-[#B45309]">4</span>
          </span>
        </button>

        <div className="h-4 w-px bg-[#E2DDD5]" />

        {/* Project Switcher Dropdown */}
        <div className="relative">
          <button
            type="button"
            data-testid="project-switcher-btn"
            onClick={() => setIsProjectDropdownOpen(!isProjectDropdownOpen)}
            className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[#E2DDD5] bg-[#F7F5F0] hover:bg-[#FFFFFF] transition text-left cursor-pointer max-w-[104px] 2xl:max-w-[190px]"
          >
            <FolderOpen className="h-3.5 w-3.5 text-[#5C6672] shrink-0" />
            <div className="truncate">
              <div className="text-[9px] font-mono font-bold text-[#5C6672] uppercase leading-none">
                PROJECT
              </div>
              <div className="text-xs font-bold text-[#181D23] truncate leading-tight mt-0.5">
                {projectName || 'Untitled'}
              </div>
            </div>
            <ChevronDown className={`h-3 w-3 text-[#5C6672] shrink-0 transition-transform ${isProjectDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {isProjectDropdownOpen && (
            <div className="absolute top-full left-0 mt-1.5 w-64 rounded-xl border border-[#E2DDD5] bg-[#FFFFFF] shadow-2xl z-[100] py-1.5 animate-fadeIn">
              <div className="px-3 py-2 border-b border-[#E2DDD5] flex items-center justify-between bg-[#F7F5F0]">
                <span className="text-[10px] font-mono font-bold text-[#5C6672] uppercase tracking-wider">
                  Switch Project
                </span>
                <button
                  type="button"
                  data-testid="switcher-new-project-btn"
                  onClick={() => {
                    setIsProjectDropdownOpen(false);
                    onNewProject();
                  }}
                  className="text-[10px] font-bold text-[#B45309] hover:underline flex items-center gap-0.5"
                >
                  <Plus className="h-3 w-3" /> NEW
                </button>
              </div>

              <div className="max-h-60 overflow-y-auto p-1.5">
                {uniqueProjects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectProject(p.id);
                      setIsProjectDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between p-2 rounded-lg text-left text-xs transition mb-0.5 ${
                      p.id === projectId
                        ? 'bg-amber-50 text-[#B45309] font-bold border border-amber-200'
                        : 'text-[#181D23] hover:bg-[#F7F5F0]'
                    }`}
                  >
                    <div className="truncate pr-2">
                      <div className="truncate">{p.name}</div>
                      {p.floorCount !== undefined && (
                        <div className="text-[9px] text-[#5C6672] font-mono">
                          {p.floorCount} FLOORS · {p.roomCount ?? 0} ROOMS
                        </div>
                      )}
                    </div>
                    {p.id === projectId && <Check className="h-3.5 w-3.5 text-[#B45309] shrink-0" />}
                  </button>
                ))}
              </div>

              <button
                type="button"
                data-testid="switcher-back-hub-btn"
                onClick={() => {
                  setIsProjectDropdownOpen(false);
                  onBackToHub();
                }}
                className="w-full py-2 text-center text-[11px] font-bold text-[#5C6672] hover:text-[#181D23] hover:bg-[#F7F5F0] border-t border-[#E2DDD5] transition"
              >
                ← Back to Project Hub
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── CENTER ZONE: STUDIO VIEW SWITCHER ── */}
      {showTabs ? (
        <nav
          aria-label="Studio View Modes"
          data-testid="studio-mode-tabs"
          className="studio-tabs flex items-center bg-[#F7F5F0] p-0.5 rounded-lg border border-[#E2DDD5] shrink-0"
        >
          <button
            type="button"
            data-tab="2d-plan"
            data-testid="tab-2d-plan"
            onClick={() => onTabChange('2d-plan')}
            className={`flex items-center gap-1 px-1.5 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === '2d-plan'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <DraftingCompass className="h-3.5 w-3.5" />
            <span className="max-lg:sr-only">2D Plan</span>
          </button>

          <button
            type="button"
            data-tab="cad-editor"
            data-testid="tab-cad-editor"
            onClick={() => onTabChange('cad-editor')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === 'cad-editor'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-amber-700 shrink-0" />
            <span className="max-lg:sr-only"><span className="hidden 2xl:inline">CAD Editor</span><span className="2xl:hidden">CAD</span></span>
          </button>

          <button
            type="button"
            data-tab="2d-sheet"
            data-testid="tab-2d-sheet"
            onClick={() => onTabChange('2d-sheet')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === '2d-sheet'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            <span className="max-lg:sr-only">2D Sheet</span>
          </button>

          <button
            type="button"
            data-tab="3d-studio"
            data-testid="tab-3d-studio"
            onClick={() => onTabChange('3d-studio')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === '3d-studio'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Box className="h-3.5 w-3.5 text-sky-600 shrink-0" />
            <span className="max-lg:sr-only">3D Interior</span>
          </button>

          <button
            type="button"
            data-tab="3d-building"
            data-testid="tab-3d-building"
            onClick={() => onTabChange('3d-building')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === '3d-building'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Building2 className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            <span className="max-lg:sr-only">3D Building</span>
          </button>

          <button
            type="button"
            data-tab="split-view"
            data-testid="tab-split-view"
            onClick={() => onTabChange('split-view')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === 'split-view'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Split className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
            <span className="max-lg:sr-only"><span className="hidden 2xl:inline">Split View</span><span className="2xl:hidden">Split</span></span>
          </button>

          <button
            type="button"
            data-tab="structural"
            data-testid="tab-structural"
            onClick={() => onTabChange('structural')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === 'structural'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5 text-slate-600 shrink-0" />
            <span className="max-lg:sr-only"><span className="hidden 2xl:inline">Structural Analysis</span><span className="2xl:hidden">Structural</span></span>
          </button>

          <button
            type="button"
            data-tab="bim-mep"
            data-testid="tab-bim-mep"
            onClick={() => onTabChange('bim-mep')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === 'bim-mep'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-teal-700 shrink-0" />
            <span className="max-lg:sr-only">BIM &amp; MEP</span>
          </button>

          <button
            type="button"
            data-tab="export"
            data-testid="tab-export"
            onClick={() => onTabChange('export')}
            className={`flex items-center gap-1 px-1.5 xl:px-2 2xl:px-2.5 py-1.5 rounded-md text-[11px] 2xl:text-xs font-semibold transition ${
              activeTab === 'export'
                ? 'bg-[#FFFFFF] text-[#B45309] shadow-xs font-bold'
                : 'text-[#5C6672] hover:text-[#181D23]'
            }`}
          >
            <Download className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            <span className="max-lg:sr-only"><span className="hidden 2xl:inline">Export Center</span><span className="2xl:hidden">Export</span></span>
          </button>
        </nav>
      ) : (
        <div className="flex items-center gap-2 text-xs font-semibold text-[#5C6672]">
          <span className="text-[#181D23] font-bold">Project Intake Wizard</span>
          <span>•</span>
          <span>Stage 01 to 04</span>
        </div>
      )}

      {/* ── RIGHT ZONE: COMPLIANCE, SYNC & STUDIO ACTIONS ── */}
      <div className="flex items-center gap-1.5 2xl:gap-2.5 shrink-0">
        {/* Honest Architectural Quality Score Pill (ONLY ONCE ON THE WHOLE PAGE) */}
        <button
          type="button"
          data-testid="topbar-compliance-pill"
          data-score-tier={scoreTier}
          onClick={() => setIsScorePopoverOpen((o) => !o)}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-bold shadow-2xs transition cursor-pointer ${badgeToneClass}`}
          title="Click for Architectural Quality & Engineering Gate Status"
        >
          {scoreTier === 'crimson' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
          ) : scoreTier === 'amber' || scoreTier === 'stale' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
          ) : scoreTier === 'unassessed' || scoreTier === 'loading' ? (
            <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
          ) : (
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          )}
          <span>{scoreDisplayLabel}</span>
        </button>

        {/* 2D ⇄ 3D Live Sync Status */}
        <div
          data-testid="topbar-sync-status"
          title={
            syncStatus === 'synced'
              ? (serverRevision ? `Synced to server revision #${serverRevision}` : '2D and 3D synced')
              : syncStatus === 'syncing'
                ? 'Syncing changes to server'
                : syncStatus === 'conflict'
                  ? 'Revision conflict detected'
                  : syncStatus === 'error'
                    ? 'Sync Error'
                    : 'Local Draft (uncommitted)'
          }
          className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-[#E2DDD5] bg-[#F7F5F0] text-[11px] font-mono text-[#5C6672]"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              syncStatus === 'synced'
                ? 'bg-emerald-500'
                : syncStatus === 'syncing'
                  ? 'bg-amber-500 animate-pulse'
                  : syncStatus === 'conflict' || syncStatus === 'error'
                    ? 'bg-red-500'
                    : 'bg-sky-500'
            }`}
          />
          <span className="max-[1499px]:sr-only">
            {syncStatus === 'synced'
              ? (serverRevision ? `Synced · Rev #${serverRevision}` : '2D ⇄ 3D Synced')
              : syncStatus === 'syncing'
                ? 'Syncing...'
                : syncStatus === 'conflict'
                  ? 'Conflict'
                  : syncStatus === 'error'
                    ? 'Sync Error'
                    : 'Local Draft'}
          </span>
        </div>

        <div className="h-4 w-px bg-[#E2DDD5]" />

        {/* Refresh Button */}
        <button
          type="button"
          data-testid="topbar-refresh-btn"
          onClick={onRefresh}
          className="p-1.5 rounded-lg text-[#5C6672] hover:text-[#181D23] hover:bg-[#F7F5F0] transition"
          title="Refresh Workspace & Sync"
        >
          <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin text-[#B45309]' : ''}`} />
        </button>

        {/* Command Palette Button */}
        <button
          type="button"
          data-testid="topbar-command-palette-btn"
          onClick={onOpenCommandPalette}
          className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[#E2DDD5] bg-[#F7F5F0] hover:bg-[#FFFFFF] text-[#5C6672] hover:text-[#181D23] transition text-[11px] font-mono"
          title="Quick Commands (⌘K)"
        >
          <Command className="h-3.5 w-3.5" />
          <span className="hidden 2xl:inline">⌘K</span>
        </button>

        {/* Notifications / Jobs Bell */}
        <button
          type="button"
          data-testid="topbar-notifications-btn"
          onClick={onOpenNotifications}
          className="p-1.5 rounded-lg text-[#5C6672] hover:text-[#181D23] hover:bg-[#F7F5F0] transition relative"
          title="Background Jobs & Activity Log"
        >
          <Bell className="h-4 w-4" />
          <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-[#B45309]" />
        </button>

        {/* Settings Button */}
        <button
          type="button"
          data-testid="topbar-settings-btn"
          onClick={onOpenSettings}
          className="p-1.5 rounded-lg text-[#5C6672] hover:text-[#181D23] hover:bg-[#F7F5F0] transition"
          title="Studio Preferences & Topology"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* User Profile Avatar Dropdown */}
        <div className="relative">
          <button
            type="button"
            data-testid="topbar-user-avatar-btn"
            onClick={() => setIsUserDropdownOpen(!isUserDropdownOpen)}
            className="flex items-center gap-1.5 p-1 rounded-lg hover:bg-[#F7F5F0] transition"
          >
            <div className="h-6 w-6 rounded-full bg-[#B45309] text-white flex items-center justify-center text-[11px] font-bold">
              {user?.name ? user.name[0]?.toUpperCase() : 'A'}
            </div>
            <ChevronDown className="h-3 w-3 text-[#5C6672]" />
          </button>

          {isUserDropdownOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-56 rounded-xl border border-[#E2DDD5] bg-[#FFFFFF] shadow-2xl z-[100] py-1.5 animate-fadeIn">
              <div className="px-3 py-2 border-b border-[#E2DDD5] text-xs">
                <div className="font-bold text-[#181D23]">{user?.name || 'Lead Architect'}</div>
                <div className="text-[11px] text-[#5C6672] truncate">{user?.email || 'demo@argon4.studio'}</div>
                <span className="inline-block mt-1 text-[9px] font-mono font-bold bg-amber-50 text-[#B45309] px-1.5 py-0.5 rounded">
                  {user?.role || 'Principal Architect'}
                </span>
              </div>

              <button
                type="button"
                data-testid="user-dropdown-hub-btn"
                onClick={() => {
                  setIsUserDropdownOpen(false);
                  onBackToHub();
                }}
                className="w-full px-3 py-2 text-left text-xs text-[#181D23] hover:bg-[#F7F5F0] flex items-center gap-2 font-medium transition"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#5C6672]" />
                <span>Project Hub</span>
              </button>

              <button
                type="button"
                data-testid="user-dropdown-signout-btn"
                onClick={() => {
                  setIsUserDropdownOpen(false);
                  onSignOut();
                }}
                className="w-full px-3 py-2 text-left text-xs text-rose-600 hover:bg-rose-50 flex items-center gap-2 font-semibold transition border-t border-[#E2DDD5]"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>

    {isScorePopoverOpen && (
      <div
        data-testid="scorecard-popover"
        className="fixed top-[56px] right-4 z-[90] w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border border-[#E2DDD5] bg-white shadow-2xl p-4 text-[#181D23]"
      >
        <div className="flex items-center justify-between border-b border-[#E2DDD5] pb-2.5 mb-3">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#5C6672]">
              Architectural Quality Scorecard
            </div>
            <div className="flex items-center gap-2 mt-0.5">
              <span className="text-lg font-black font-mono" data-testid="scorecard-arch-total">
                {hasArchScore ? archScoreLabel : scoreDisplayLabel}
              </span>
              {qualityScorecard && hasArchScore && (
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                    archScore >= 85
                      ? 'bg-emerald-100 text-emerald-800'
                      : archScore >= 65
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-red-100 text-red-700'
                  }`}
                >
                  Grade {archGrade ?? qualityScorecard.grade}
                </span>
              )}
            </div>
            {formulaAdjusted && pillarSum !== null && (
              <div className="text-[10px] font-mono text-[#5C6672] mt-0.5" data-testid="scorecard-subtotal">
                Pillar Subtotal: {pillarSum}/100 (after deductions/caps → {archScore}/100)
              </div>
            )}
            {archScoreMismatch && (
              <div className="text-[10px] font-semibold text-red-700 mt-0.5">
                {reconciliation?.discrepancyReason ?? `Reported total (${qualityScorecard?.totalScore}) differed from pillar sum (${pillarSum}); showing pillar sum.`}
              </div>
            )}
            <div className="text-[10px] font-mono text-[#5C6672] mt-0.5" data-testid="scorecard-separate-compliance">
              Internal Compliance Check: {complianceScore === null || complianceScore === undefined
                ? 'Unassessed'
                : complianceStatus === 'STALE'
                  ? `${complianceScore}/100 (Stale)`
                  : `${complianceScore}/100`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsScorePopoverOpen(false)}
            className="p-1 rounded-lg text-[#5C6672] hover:bg-[#F7F5F0]"
            aria-label="Close Scorecard"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {engineeringGate && (
          <div className="mb-3 rounded-lg border border-[#E2DDD5] bg-[#F7F5F0] p-2.5 text-[11px]" data-testid="topbar-engineering-gate">
            <div className="flex items-center justify-between font-bold">
              <span>Vertical Continuity Gate</span>
              <span className={gateFailed ? 'text-red-700' : gateUnverified ? 'text-amber-700' : 'text-emerald-700'}>
                {engineeringGate.overallStatus}
              </span>
            </div>
            <div className="text-[10px] font-mono text-[#5C6672] mt-0.5">
              Scope: SLAB_OPENING_CONTINUITY_ONLY · Does not certify structural adequacy
            </div>
            <div className="text-[10px] font-mono text-[#5C6672] mt-0.5">
              {engineeringGate.projectId} · Rev #{engineeringGate.revision} · {engineeringGate.revisionHash.slice(0, 12)}
            </div>
            {engineeringGate.failingCrossings.length > 0 && (
              <ul className="mt-1.5 space-y-1 text-[10px] text-red-800 max-h-28 overflow-y-auto">
                {engineeringGate.failingCrossings.slice(0, 5).map((c, idx) => (
                  <li key={`${c.id}-${idx}`} className="font-mono">
                    {c.id} (L{c.lowerLevel}→L{c.upperLevel}) req {c.requiredAreaMm2?.toLocaleString() ?? '?'} mm² / prov {c.providedAreaMm2?.toLocaleString() ?? '?'} mm²
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {domainSummary && (
          <div className="mb-3 rounded-lg border border-[#E2DDD5] bg-[#F7F5F0] p-2.5 text-[10px] space-y-1" data-testid="scorecard-domain-statuses">
            <div className="font-bold uppercase tracking-wider text-[#5C6672] mb-1">Independent Domain Assessments</div>
            {([
              ['Geometry Validation', domainSummary.geometryStatus],
              ['Measured Regulatory', domainSummary.regulatoryStatus],
              ['Structural Adequacy', domainSummary.structuralStatus],
              ['Ventilation & Daylight', domainSummary.ventilationStatus],
              ['Parking Validity', domainSummary.parkingStatus],
              ['Fire Safety & Refuge', domainSummary.fireRefugeStatus],
              ['Professional Review', domainSummary.professionalReviewStatus],
              ['Delivery Eligibility', domainSummary.deliveryEligibility],
            ] as const).map(([label, st]) => (
              <div key={label} className="flex items-center justify-between font-mono">
                <span className="text-[#5C6672]">{label}</span>
                <span className={
                  st === 'PASS' || st === 'VERIFIED' || st === 'ELIGIBLE_FOR_REVIEW' || st === 'REVIEWED'
                    ? 'font-bold text-emerald-700'
                    : st === 'FAIL' || st === 'VIOLATION' || st === 'BLOCKED'
                      ? 'font-bold text-red-700'
                      : 'font-bold text-amber-700'
                }>
                  {st}
                </span>
              </div>
            ))}
            {domainSummary.deliveryBlockers.length > 0 && (
              <ul className="mt-1 pt-1 border-t border-[#E2DDD5] list-disc pl-3.5 text-red-700 space-y-0.5">
                {domainSummary.deliveryBlockers.map((b, i) => <li key={i}>{b}</li>)}
              </ul>
            )}
            <div className="pt-1 border-t border-[#E2DDD5] text-[9px] text-[#5C6672] leading-snug">
              Automated checks provide engineering design assistance and require verification by a licensed Architect/Engineer before municipal submission.
            </div>
          </div>
        )}

        {qualityScorecard && (
          <div className="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
            {qualityScorecard.pillars.map((pillar) => {
              const pct = Math.round((pillar.score / Math.max(1, pillar.maxScore)) * 100);
              const barColor =
                pct >= 85 ? 'bg-emerald-500' : pct >= 65 ? 'bg-amber-500' : 'bg-red-500';
              return (
                <div key={pillar.id} className="rounded-lg bg-[#F7F5F0] p-2.5 border border-[#E2DDD5]/70">
                  <div className="flex items-center justify-between text-xs font-semibold mb-1">
                    <span>{pillar.label}</span>
                    <span className="font-mono font-bold">
                      {pillar.score}/{pillar.maxScore}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[#E2DDD5] overflow-hidden mb-1">
                    <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                  </div>
                  {pillar.details.length > 0 && (
                    <div className="text-[11px] text-[#5C6672] leading-snug">
                      {pillar.details.join(' · ')}
                    </div>
                  )}
                </div>
              );
            })}

            {qualityScorecard.breakdown && (qualityScorecard.breakdown.deductions.length > 0 || qualityScorecard.breakdown.capsApplied.some(c => c.applied)) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5" data-testid="scorecard-breakdown">
                <div className="text-[11px] font-bold uppercase text-amber-800 mb-1">
                  Score Adjustments (Subtotal {qualityScorecard.breakdown.pillarSubtotal}/100 → {qualityScorecard.breakdown.finalScore}/100)
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-900">
                  {qualityScorecard.breakdown.deductions.map((d) => (
                    <li key={d.id}>-{d.points} pts · {d.label}</li>
                  ))}
                  {qualityScorecard.breakdown.capsApplied.filter(c => c.applied).map((c) => (
                    <li key={c.id}>{c.label} ({c.beforeScore} → {c.afterScore})</li>
                  ))}
                </ul>
              </div>
            )}

            {qualityScorecard.issues.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-2.5">
                <div className="text-[11px] font-bold uppercase text-red-700 mb-1">
                  Architectural Deductions ({qualityScorecard.issues.length})
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-red-800">
                  {qualityScorecard.issues.slice(0, 6).map((iss, idx) => (
                    <li key={idx}>{iss}</li>
                  ))}
                </ul>
              </div>
            )}

            {qualityScorecard.strengths.length > 0 && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                <div className="text-[11px] font-bold uppercase text-emerald-700 mb-1">
                  Verified Strengths
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-emerald-800">
                  {qualityScorecard.strengths.slice(0, 4).map((str, idx) => (
                    <li key={idx}>{str}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    )}
    </>
  );
};
