import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ETABSExportPanel } from './ETABSExportPanel';
import { ReraAreaStatementCard } from './ReraAreaStatementCard';
import { evaluateVerticalContinuityGate } from '@ai-floor-planner/geometry-engine';
import type {
  BlenderFileDescriptor,
  BlenderPreviewDescriptor,
  ExportFileDescriptor,
} from '@ai-floor-planner/core';
import type { EditorContextValue } from '../../stores/editor-store';
import {
  computeBuildingExportDelta,
  runBlenderPackageExport,
  useBlenderExportState,
} from '../../services/blender-export-store';
import {
  requestVerifiedExport,
  downloadVerifiedExport,
  fetchVerifiedBytes,
  type VerifiedExportFormat,
  type VerifiedExportOptions,
} from '../../services/export-client';
import { requestArchLangExport, fetchArchLangPreview } from '../../services/archlang-client';
import { useSystemCapabilities } from '../../services/useSystemCapabilities';
import { jobTrackerService } from '../common/JobTracker';
import { authService } from '../../services/auth-service';

export interface ExportCenterWorkspaceProps {
  readonly editor: EditorContextValue;
  readonly expectedProjectId?: string;
}

export const ExportCenterWorkspace: React.FC<ExportCenterWorkspaceProps> = ({
  editor,
  expectedProjectId,
}) => {
  const { building } = editor;
  const [paperSize, setPaper] = useState<'A3' | 'A2' | 'A1'>('A3');
  const [scale, setScale] = useState('FIT_TO_PAGE');
  const [artifacts, setArtifacts] = useState<Record<string, ExportFileDescriptor>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{
    url: string;
    type: string;
    title: string;
    text?: string;
  } | null>(null);
  const [includeBlenderPreviews, setIncludeBlenderPreviews] = useState(false);
  const [inspectedBlenderPreview, setInspectedBlenderPreview] =
    useState<BlenderPreviewDescriptor | null>(null);
  const blenderState = useBlenderExportState(building.projectId);
  const {
    currentHash: currentBuildingHash,
    hasUnsavedLocalEdits,
    isStaleSinceExport,
  } = computeBuildingExportDelta(
    building,
    blenderState.manifest,
    editor.syncState,
    editor.serverCanonicalHash,
  );
  const hasIdentityMismatch = Boolean(
    expectedProjectId && building.projectId !== expectedProjectId,
  );
  const engineeringGate = useMemo(
    () => evaluateVerticalContinuityGate(building),
    [building],
  );
  const { capabilities } = useSystemCapabilities();
  const windowsCadStatus = capabilities?.capabilities?.windowsCadRunner ?? 'unavailable';

  const enqueueJob = async (jobType: string, payload: any) => {
    try {
      setBusy(`job-${jobType}`);
      const res = await fetch(`/api/projects/${encodeURIComponent(building.projectId)}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobType, payload }),
      });
      if (!res.ok) {
        throw new Error(`Enqueue failed (${res.status})`);
      }
      const data = await res.json();
      jobTrackerService.addJob(data.jobId, jobType, data.queue);
    } catch (e: any) {
      setError(`Failed to enqueue background job: ${e.message}`);
    } finally {
      setBusy(null);
    }
  };

  const [archlangFloorId, setArchlangFloorId] = useState<string>(building.floors[0]?.id ?? '');
  const [archlangAutoFurnish, setArchlangAutoFurnish] = useState(true);
  const [archlangCirculation, setArchlangCirculation] = useState(false);
  const [archlangDimensions, setArchlangDimensions] = useState(true);
  const [archlangBusy, setArchlangBusy] = useState<string | null>(null);
  const [archlangStatus, setArchlangStatus] = useState<string>('');
  const controller = useRef(new AbortController());
  const current = useRef(building);
  current.current = building;
  useEffect(() => {
    controller.current.abort();
    controller.current = new AbortController();
    setArtifacts({});
    setPreview(null);
    setBusy(null);
    setError('');
    setInspectedBlenderPreview(null);
    return () => controller.current.abort();
  }, [building, paperSize, scale]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const rows = [
    {
      id: 'site',
      title: '01 Site Plan',
      options: { floorId: 'site', exportScope: 'site_plan' } as VerifiedExportOptions,
      formats: ['dwg', 'dxf', 'pdf'],
    },
    ...building.floors.map((f) => ({
      id: f.id,
      title: f.name,
      options: { floorId: f.id, exportScope: 'current_floor' } as VerifiedExportOptions,
      formats: ['dwg', 'dxf', 'pdf'],
    })),
    {
      id: 'structural',
      title: 'Structural Column & Beam Layout (S-COLS / S-BEAM)',
      options: {
        drawingKind: 'STRUCTURAL',
        exportScope: 'all_floors',
        includeRoomLabels: false,
        includeFurniture: false,
      } as VerifiedExportOptions,
      formats: ['dwg', 'dxf', 'pdf'],
    },
    {
      id: 'complete',
      title: 'Complete Building Drawing Set',
      options: { exportScope: 'complete_project' } as VerifiedExportOptions,
      formats: ['dwg', 'dxf', 'pdf'],
    },
    {
      id: 'geometry',
      title: 'Geometry Validation & Area Ledger Report',
      options: { exportScope: 'all_floors' } as VerifiedExportOptions,
      formats: ['geometry-pdf', 'geometry-json'],
    },
    { id: 'udcpr', title: 'UDCPR 2020 Statutory Compliance Report', options: { exportScope: 'all_floors' } as VerifiedExportOptions, formats: ['udcpr-pdf', 'udcpr-json'] },
    {
      id: 'structural_drawings',
      title: 'Structural CAD Drawing Set (S-101 to S-104 ISO A3)',
      options: { drawingKind: 'STRUCTURAL', exportScope: 'all_floors' } as VerifiedExportOptions,
      formats: ['structural-drawings-pdf'],
    },
    {
      id: 'structural_analysis_report',
      title: 'ETABS Structural Analysis & IS Code Compliance Report',
      options: { drawingKind: 'STRUCTURAL', exportScope: 'all_floors' } as VerifiedExportOptions,
      formats: ['structural-report-pdf', 'structural-report-json'],
    },
  ];
  const run = async (
    id: string,
    title: string,
    format: VerifiedExportFormat,
    options: VerifiedExportOptions,
    action: 'preview' | 'download',
  ) => {
    const snapshot = building,
      signal = controller.current.signal,
      key = `${id}-${format}`;
    setBusy(key);
    setError('');
    try {
      const artifact = await requestVerifiedExport(
        snapshot,
        format,
        { ...options, paperSize, scale },
        signal,
      );
      if (current.current !== snapshot || signal.aborted) return;
      setArtifacts((previous) => ({ ...previous, [key]: artifact }));
      if (action === 'download') await downloadVerifiedExport(artifact, signal);
      else {
        let blob: Blob;
        if (format === 'dwg' || format === 'dxf') {
          const response = await fetch(
            `/api/v1/export/preview/${encodeURIComponent(artifact.fileName)}`,
            { signal },
          );
          if (!response.ok) throw new Error('CAD preview failed to reopen');
          blob = await response.blob();
        } else blob = await fetchVerifiedBytes(artifact, signal);
        if (current.current === snapshot && !signal.aborted)
          setPreview({
            url: URL.createObjectURL(blob),
            type: blob.type,
            title,
            text: format.endsWith('-json') ? await blob.text() : undefined,
          });
      }
    } catch (e) {
      if (!signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  };

  const triggerBlenderPackage = async (renderPreviews: boolean) => {
    if (hasIdentityMismatch) return;
    await runBlenderPackageExport({
      building,
      expectedRevision: building.version,
      renderPreviews,
      syncState: editor.syncState,
      serverCanonicalHash: editor.serverCanonicalHash,
    });
  };

  const resolveBlenderFloorInfo = (descriptor: BlenderFileDescriptor) => {
    const metaFloorId = typeof descriptor.metadata?.floorId === 'string'
      ? descriptor.metadata.floorId
      : undefined;
    const matchedFloor = metaFloorId
      ? building.floors.find((f) => f.id === metaFloorId)
      : undefined;
    const floorLevel = typeof descriptor.metadata?.floorLevel === 'number'
      ? descriptor.metadata.floorLevel
      : matchedFloor?.level;
    return {
      floorId: metaFloorId,
      floorName: matchedFloor?.name ?? descriptor.title,
      floorLevel,
    };
  };

  const exportArchlang = async (format: 'svg' | 'arch' | 'pdf' | 'dxf', action: 'download' | 'preview') => {
    const key = `archlang-${format}`;
    setArchlangBusy(key);
    setArchlangStatus('Generating / compiling ArchLang artifact...');
    try {
      const activeFloor = archlangFloorId || building.floors[0]?.id;
      if (action === 'preview') {
        const previewResult = await fetchArchLangPreview(
          building,
          {
            floorId: activeFloor,
            autoFurnish: archlangAutoFurnish,
            circulationOverlay: archlangCirculation,
            showDimensions: archlangDimensions,
          },
          controller.current.signal
        );
        const blob = new Blob([previewResult.svg], { type: 'image/svg+xml' });
        setPreview({
          url: URL.createObjectURL(blob),
          type: 'image/svg+xml',
          title: `ArchLang Presentation Sheet (${previewResult.floorName})`,
        });
        setArchlangStatus(`PREVIEW_READY (${previewResult.stats.roomCount} rooms)`);
      } else {
        const result = await requestArchLangExport(
          building,
          {
            floorId: activeFloor,
            format,
            autoFurnish: archlangAutoFurnish,
            circulationOverlay: archlangCirculation,
            showDimensions: archlangDimensions,
          },
          controller.current.signal
        );
        const a = document.createElement('a');
        a.href = result.downloadUrl;
        a.download = result.artifact.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setArchlangStatus(`VERIFIED ${result.artifact.sizeBytes} bytes · ${result.artifact.sha256?.slice(0, 12)}`);
      }
    } catch (e: any) {
      setArchlangStatus(`Failed: ${e.message}`);
    } finally {
      setArchlangBusy(null);
    }
  };
  const downloadConsultantConstructionPdf = async (action: 'preview' | 'download') => {
    const key = 'construction-drawings-s01-s04';
    setBusy(key);
    setError('');
    try {
      const token = authService.getSession()?.token;
      const pid = building.projectId || building.id;
      const response = await fetch(`/api/projects/${encodeURIComponent(pid)}/structural/construction-drawings.pdf`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ building }),
        signal: controller.current.signal,
      });
      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        throw new Error(errPayload?.error?.message ?? `Construction pack export failed (${response.status})`);
      }
      const blob = await response.blob();
      if (action === 'preview') {
        setPreview({
          url: URL.createObjectURL(blob),
          type: 'application/pdf',
          title: 'Vanto Construction Drawing Pack (Sheets S-01 to S-04 A3)',
        });
      } else {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'vanto-construction-drawings-s01-s04.pdf';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const downloadStructuralDetailingDxf = async () => {
    const key = 'structural-detailing-dxf';
    setBusy(key);
    setError('');
    try {
      const token = authService.getSession()?.token;
      const pid = building.projectId || building.id;
      const response = await fetch(`/api/projects/${encodeURIComponent(pid)}/structural/detailing.dxf`, {
        method: 'GET',
        credentials: 'include',
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        signal: controller.current.signal,
      });
      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        throw new Error(errPayload?.error?.message ?? `Structural DXF export failed (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${(building.name || 'vanto-structural').replace(/[^\w.-]+/g, '_')}-detailing.dxf`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      className="h-full overflow-auto bg-slate-950 p-6 text-slate-100"
      aria-label="Independent export center"
    >
      <h2 className="text-xl font-bold">Independent Export Center</h2>
      <div className="my-4">
        <ReraAreaStatementCard building={building} />
      </div>
      <ETABSExportPanel building={building} />
      <p className="mt-2 text-slate-400" data-testid="export-center-project-header">
        {building.name} · revision {building.version} ·{' '}
        <span className="font-mono text-xs text-slate-500">{building.projectId}</span>
      </p>
      <div
        data-testid="export-engineering-gate-banner"
        className={`my-3 rounded-lg border p-3 text-xs ${
          engineeringGate.overallStatus === 'FAILED'
            ? 'border-rose-700 bg-rose-950/70 text-rose-100'
            : engineeringGate.overallStatus === 'UNVERIFIED'
              ? 'border-amber-700 bg-amber-950/70 text-amber-100'
              : 'border-emerald-700 bg-emerald-950/60 text-emerald-100'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
          <span>
            {engineeringGate.overallStatus === 'FAILED'
              ? `ENGINEERING GATE FAILED · ${engineeringGate.continuityStatus} (${engineeringGate.obstructedCount} obstructed, ${engineeringGate.missingOpeningCount} missing)`
              : engineeringGate.overallStatus === 'UNVERIFIED'
                ? `ENGINEERING GATE UNVERIFIED · ${engineeringGate.continuityStatus}`
                : 'ENGINEERING GATE PASSED · Vertical Slab Openings Clear'}
          </span>
          <span className="font-mono text-[11px]">
            {engineeringGate.projectId} · Rev #{engineeringGate.revision} · {engineeringGate.revisionHash.slice(0, 12)}
          </span>
        </div>
        {engineeringGate.overallStatus !== 'PASSED' && (
          <p className="mt-1 text-[11px] text-slate-200">
            Overall verified and construction-ready status are withheld until all required stair and shaft openings pass. Diagnostic CAD/PDF/report downloads remain available with failure status preserved.
          </p>
        )}
        {engineeringGate.failingCrossings.length > 0 && (
          <ul className="mt-2 space-y-1 text-[11px] font-mono">
            {engineeringGate.failingCrossings.map((c, idx) => (
              <li key={`${c.id}-${c.slabFloorId}-${idx}`}>
                {c.id} · {c.status} · L{c.lowerLevel}→L{c.upperLevel} (slab {c.slabFloorId}) · req {c.requiredAreaMm2?.toLocaleString() ?? 'N/A'} mm² / prov {c.providedAreaMm2?.toLocaleString() ?? 'N/A'} mm²
              </li>
            ))}
          </ul>
        )}
      </div>
      {hasIdentityMismatch && (
        <div
          role="alert"
          data-testid="export-identity-mismatch-alert"
          className="my-3 rounded border border-rose-700 bg-rose-950/70 px-3 py-2 text-xs text-rose-200"
        >
          Requested project "{expectedProjectId}" does not match loaded building "{building.projectId}". Exports are blocked until project identity syncs.
        </div>
      )}
      <div className="my-4 flex flex-wrap gap-4">
        <label>
          Paper{' '}
          <select
            aria-label="Export paper"
            value={paperSize}
            onChange={(e) => setPaper(e.target.value as typeof paperSize)}
            className="bg-slate-800 p-2"
          >
            {['A3', 'A2', 'A1'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Scale{' '}
          <select
            aria-label="Export scale"
            value={scale}
            onChange={(e) => setScale(e.target.value)}
            className="bg-slate-800 p-2"
          >
            {['FIT_TO_PAGE', '1:50', '1:100', '1:200'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="mb-4 text-xs text-amber-200">
        Exact scales fall back to fit-to-page when needed. Automated checks provide engineering
        design assistance and require verification by a licensed Architect/Engineer before municipal
        submission.
      </p>
      {error && (
        <p role="alert" className="my-3 text-red-300">
          {error}
        </p>
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {rows.map((row) => (
          <article key={row.id} className="rounded-xl border border-slate-700 bg-slate-900 p-4">
            <h3 className="font-medium">{row.title}</h3>
            {row.formats.map((f) => {
              const format = f as VerifiedExportFormat,
                key = `${row.id}-${format}`,
                artifact = artifacts[key];
              return (
                <div key={format} className="my-3 border-t border-slate-700 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="mr-auto text-xs">{format.toUpperCase()}</strong>
                    <button
                      disabled={busy !== null}
                      onClick={() => void run(row.id, row.title, format, row.options, 'preview')}
                      className="rounded bg-slate-700 px-3 py-2 text-xs"
                      aria-label={`Preview ${row.title} ${format}`}
                    >
                      Preview
                    </button>
                    <button
                      disabled={busy !== null}
                      onClick={() => void run(row.id, row.title, format, row.options, 'download')}
                      className="rounded bg-amber-500 px-3 py-2 text-xs text-slate-950"
                      aria-label={`Download ${row.title} ${format}`}
                    >
                      Independent Download
                    </button>
                    <button
                      disabled={busy !== null}
                      onClick={() => void enqueueJob('cad-export', { format, ...row.options })}
                      className="rounded bg-slate-800 hover:bg-slate-700 px-2.5 py-2 text-xs text-slate-300 border border-slate-700"
                      title="Run asynchronously in background compute worker queue"
                    >
                      Enqueue Async
                    </button>
                  </div>
                  {format === 'dwg' && windowsCadStatus === 'unavailable' && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300 bg-amber-950/50 px-2.5 py-1 rounded border border-amber-800/80">
                      <span>Requires Windows Worker — Use ArchLang DXF/PDF or Pascal 3D below</span>
                    </div>
                  )}
                  <p className="mt-2 break-all text-xs text-slate-400">
                    {busy === key
                      ? 'GENERATING / VERIFYING'
                      : artifact
                        ? `${engineeringGate.overallStatus === 'PASSED' ? 'VERIFIED' : `DIAGNOSTIC CHECKSUM OK · GATE ${engineeringGate.overallStatus}`} · ${artifact.sizeBytes} bytes · SHA-256 ${artifact.sha256?.slice(0, 16)} · revision ${artifact.revision}`
                        : 'NOT_RUN'}
                  </p>
                </div>
              );
            })}
          </article>
        ))}
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <article
          data-testid="blender-export-card"
          className="rounded border border-slate-700 bg-slate-900/60 p-4 md:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold text-slate-100">Blender 5.2 Native (.blend / .glb)</h3>
              <p className="mt-1 text-xs text-slate-400">
                Procedural 3D scene and glTF/GLB assets generated with Blender 5.2 LTS.
              </p>
            </div>
            <span
              data-testid="blender-status-badge"
              className={`rounded px-2 py-0.5 text-xs font-semibold ${
                blenderState.status === 'VERIFIED'
                  ? 'border border-emerald-700 bg-emerald-950 text-emerald-400'
                  : blenderState.status === 'PARTIAL'
                  ? 'border border-amber-600 bg-amber-950 text-amber-300'
                  : blenderState.status === 'GENERATING'
                  ? 'border border-amber-700 bg-amber-950 text-amber-400'
                  : blenderState.status === 'FAILED'
                  ? 'border border-rose-700 bg-rose-950 text-rose-400'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {blenderState.status}
            </span>
          </div>

          <div
            data-testid="blender-workspace-version-meta"
            className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300"
          >
            <span>
              <strong>Workspace Project:</strong> {building.name} (<code>{building.projectId}</code>)
            </span>
            <span>
              <strong>Target Version:</strong> Revision {building.version}
              {hasUnsavedLocalEdits ? ' · Unsaved local edits' : ' · Synced'}
              {' · '}
              <span className="font-mono text-slate-400">{currentBuildingHash.slice(0, 8)}</span>
            </span>
          </div>

          {hasUnsavedLocalEdits && (
            <p
              data-testid="blender-unsaved-notice"
              className="mt-2 rounded border border-sky-700/60 bg-sky-950/40 px-3 py-1.5 text-xs text-sky-200"
            >
              Working copy contains unsaved edits based on Revision {building.version}. Exporting now snapshots the current workspace geometry; use Save Revision in the top bar to commit a new server revision.
            </p>
          )}

          {blenderState.error && (
            <div
              role="alert"
              data-testid="blender-error-alert"
              className="my-2 rounded border border-rose-700 bg-rose-950/60 px-3 py-2 text-xs text-rose-300"
            >
              {blenderState.error}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="blender-generate-package-btn"
              onClick={() => void triggerBlenderPackage(includeBlenderPreviews)}
              disabled={blenderState.status === 'GENERATING' || hasIdentityMismatch}
              className="rounded bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              {blenderState.status === 'GENERATING' && blenderState.pendingMode === 'package'
                ? 'Generating 3D Package...'
                : blenderState.status === 'FAILED' && !blenderState.lastRequestedRenderPreviews
                ? 'Retry 3D Package'
                : 'Generate 3D Package'}
            </button>
            <button
              type="button"
              data-testid="blender-generate-previews-btn"
              onClick={() => void triggerBlenderPackage(true)}
              disabled={blenderState.status === 'GENERATING' || hasIdentityMismatch}
              className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
            >
              {blenderState.status === 'GENERATING' && blenderState.pendingMode === 'previews'
                ? 'Rendering Furnished Previews...'
                : blenderState.status === 'FAILED' && blenderState.lastRequestedRenderPreviews
                ? 'Retry Furnished Previews'
                : 'Generate Furnished Previews'}
            </button>
            <label className="ml-1 flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                data-testid="blender-include-previews-checkbox"
                checked={includeBlenderPreviews}
                onChange={(e) => setIncludeBlenderPreviews(e.target.checked)}
                disabled={blenderState.status === 'GENERATING'}
                className="rounded border-slate-700 bg-slate-800 text-sky-500"
              />
              <span>Include floor previews (PNG)</span>
            </label>
          </div>

          {blenderState.manifest && (
            <div data-testid="blender-manifest-panel" className="mt-4 space-y-3 border-t border-slate-800 pt-3">
              <div
                data-testid="blender-manifest-provenance"
                className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300"
              >
                <span>
                  <strong>Exported Project:</strong>{' '}
                  {blenderState.manifest.projectId ?? building.projectId}
                </span>
                <span>
                  <strong>Exported Revision:</strong> Revision {blenderState.manifest.revision}
                  {blenderState.manifest.revisionHash
                    ? ` (${blenderState.manifest.revisionHash.slice(0, 8)})`
                    : ''}
                </span>
                <span>
                  <strong>Job ID:</strong>{' '}
                  <code data-testid="blender-job-id">{blenderState.manifest.jobId}</code>
                </span>
                {typeof blenderState.manifest.execution?.blenderVersion === 'string' && (
                  <span data-testid="blender-version-label">
                    <strong>Blender:</strong> {blenderState.manifest.execution.blenderVersion}
                  </span>
                )}
              </div>

              {isStaleSinceExport && (
                <div
                  role="status"
                  data-testid="blender-stale-banner"
                  className="rounded border border-amber-700 bg-amber-950/60 px-3 py-2 text-xs text-amber-200"
                >
                  Stale export: links below are from Revision {blenderState.manifest.revision} ({blenderState.manifest.revisionHash?.slice(0, 8)}), but current workspace is Revision {building.version}{hasUnsavedLocalEdits ? ' (unsaved local edits)' : ''} ({currentBuildingHash.slice(0, 8)}). Regenerate to update outputs.
                </div>
              )}

              <div>
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Primary Building Assembly
                </h4>
                <div className="flex flex-wrap gap-2">
                  {blenderState.manifest.files
                    .filter((f) => f.scope === 'complete_project')
                    .map((file) => (
                      <a
                        key={file.fileId}
                        data-testid={
                          file.fileType === 'BLEND'
                            ? 'blender-download-blend-link'
                            : 'blender-download-full-glb-link'
                        }
                        href={file.downloadUrl}
                        download={file.fileName}
                        className={`inline-flex items-center gap-2 rounded px-3 py-1.5 text-xs font-semibold text-white ${
                          file.fileType === 'BLEND'
                            ? 'bg-amber-700 hover:bg-amber-600'
                            : 'bg-indigo-700 hover:bg-indigo-600'
                        }`}
                      >
                        <span>
                          {file.fileType === 'BLEND'
                            ? `Download Native .blend (${file.fileName})`
                            : `Download Whole Building .glb (${file.fileName})`}
                        </span>
                        {typeof file.sizeBytes === 'number' && (
                          <span className="text-[10px] opacity-85">
                            {(file.sizeBytes / 1024).toFixed(0)} KB
                          </span>
                        )}
                      </a>
                    ))}
                </div>
              </div>

              {blenderState.manifest.files.some((f) => f.scope === 'current_floor') && (
                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Per-Floor glTF Models (.glb)
                  </h4>
                  <ul className="grid gap-2 md:grid-cols-2" data-testid="blender-floor-glb-list">
                    {blenderState.manifest.files
                      .filter((f) => f.scope === 'current_floor')
                      .map((file) => {
                        const info = resolveBlenderFloorInfo(file);
                        return (
                          <li
                            key={file.fileId}
                            data-testid={`blender-floor-row-${file.fileId}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-100">
                                {info.floorName}
                                {info.floorLevel !== undefined ? ` (Level ${info.floorLevel})` : ''}
                              </div>
                              <div className="truncate font-mono text-[11px] text-slate-400">
                                {file.fileName}
                                {typeof file.sizeBytes === 'number'
                                  ? ` · ${(file.sizeBytes / 1024).toFixed(0)} KB`
                                  : ''}
                              </div>
                            </div>
                            <a
                              data-testid={`blender-download-floor-${file.fileName}`}
                              href={file.downloadUrl}
                              download={file.fileName}
                              className="rounded bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-sky-300 border border-slate-700 hover:bg-slate-700"
                            >
                              Download {file.fileName}
                            </a>
                          </li>
                        );
                      })}
                  </ul>
                </div>
              )}

              {Array.isArray(blenderState.manifest.previews) &&
                blenderState.manifest.previews.length > 0 && (
                  <div data-testid="blender-previews-section">
                    <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Furnished Floor Previews (Revision {blenderState.manifest.revision})
                    </h4>
                    <div className="grid gap-3 md:grid-cols-2">
                      {blenderState.manifest.previews.map((prev) => (
                        <div
                          key={prev.previewId}
                          data-testid={`blender-preview-card-level-${prev.floorLevel}`}
                          className="rounded border border-slate-800 bg-slate-950/70 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-100">
                              {prev.floorName} (Level {prev.floorLevel}) · Revision {prev.revision}
                            </span>
                            <span
                              data-testid={`blender-preview-status-level-${prev.floorLevel}`}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                prev.status === 'READY'
                                  ? 'border border-emerald-700 bg-emerald-950 text-emerald-300'
                                  : prev.status === 'SKIPPED_UNFURNISHED'
                                  ? 'border border-slate-700 bg-slate-800 text-slate-300'
                                  : 'border border-rose-700 bg-rose-950 text-rose-300'
                              }`}
                            >
                              {prev.status}
                            </span>
                          </div>
                          {prev.status === 'READY' && prev.downloadUrl && (
                            <div className="mt-2 space-y-2">
                              <img
                                src={prev.downloadUrl}
                                alt={`${prev.floorName} (Level ${prev.floorLevel}) Revision ${prev.revision} furnished preview`}
                                className="h-44 w-full rounded border border-slate-800 bg-slate-900 object-contain"
                              />
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  data-testid={`blender-inspect-preview-level-${prev.floorLevel}`}
                                  onClick={() => setInspectedBlenderPreview(prev)}
                                  className="rounded bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-100 border border-slate-700 hover:bg-slate-700"
                                >
                                  Inspect Full Size
                                </button>
                                <a
                                  data-testid={`blender-download-preview-level-${prev.floorLevel}`}
                                  href={prev.downloadUrl}
                                  download={prev.fileName}
                                  className="rounded bg-emerald-800 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                                >
                                  Download {prev.fileName}
                                </a>
                              </div>
                            </div>
                          )}
                          {prev.status === 'SKIPPED_UNFURNISHED' && (
                            <p className="mt-2 text-slate-400">
                              {prev.reason || 'Unfurnished floor — no furniture preview rendered.'}
                            </p>
                          )}
                          {prev.status === 'FAILED' && (
                            <p className="mt-2 text-rose-300" role="alert">
                              {prev.reason || 'Preview render failed.'}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
            </div>
          )}
        </article>

        <article className="rounded border border-slate-700 bg-slate-900/60 p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-100">ETABS v23.3.2 Structural Analysis & CAD Set</h3>
            <span
              data-testid="etabs-card-gate-badge"
              className={`rounded border px-2 py-0.5 text-xs font-semibold ${
                engineeringGate.overallStatus === 'FAILED'
                  ? 'border-rose-700 bg-rose-950 text-rose-300'
                  : engineeringGate.overallStatus === 'UNVERIFIED'
                    ? 'border-amber-700 bg-amber-950 text-amber-300'
                    : 'border-amber-700 bg-amber-950/60 text-amber-200'
              }`}
            >
              {engineeringGate.overallStatus === 'FAILED'
                ? 'GATE FAILED · OBSTRUCTED'
                : engineeringGate.overallStatus === 'UNVERIFIED'
                  ? 'GATE UNVERIFIED'
                  : 'OPENINGS CLEAR · DESIGN REVIEW REQ'}
            </span>
          </div>
          <p className="my-2 text-xs text-slate-400">
            Automated finite-element framing analysis, IS 1893:2016 drift checks, and ISO A3 structural drawings (S-101 to S-104).
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              onClick={() => void run('structural_analysis_report', 'ETABS Structural Analysis Report', 'structural-report-pdf', { drawingKind: 'STRUCTURAL', exportScope: 'all_floors' }, 'preview')}
              disabled={busy !== null}
              className="rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              Preview Report
            </button>
            <button
              onClick={() => void run('structural_analysis_report', 'ETABS Structural Analysis Report', 'structural-report-pdf', { drawingKind: 'STRUCTURAL', exportScope: 'all_floors' }, 'download')}
              disabled={busy !== null}
              className="rounded bg-amber-600 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-500 disabled:opacity-50"
            >
              Download Report
            </button>
            <button
              onClick={() => void run('structural_drawings', 'Structural CAD Drawing Set', 'structural-drawings-pdf', { drawingKind: 'STRUCTURAL', exportScope: 'all_floors' }, 'download')}
              disabled={busy !== null}
              className="rounded bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-600 disabled:opacity-50"
            >
              Drawings (A3 PDF)
            </button>
          </div>
        </article>

        <article className="rounded border border-slate-700 bg-slate-900/60 p-4 md:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <h3 className="font-semibold text-slate-100">Architectural Presentation Sheet (ArchLang)</h3>
              <span className="rounded bg-emerald-950/80 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 border border-emerald-500/30">
                In-Process 2D DSL
              </span>
            </div>
            {archlangStatus && (
              <span className="text-xs text-amber-200">{archlangStatus}</span>
            )}
          </div>
          <p className="my-2 text-xs text-slate-400">
            Publish publication-grade architectural presentation sheets with deterministic auto-furnishing, optional circulation routing overlays, and dimension chains compiled in-process.
          </p>

          <div className="my-3 flex flex-wrap items-center gap-4 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-slate-400">Target Floor:</span>
              <select
                aria-label="ArchLang Target Floor"
                value={archlangFloorId}
                onChange={(e) => setArchlangFloorId(e.target.value)}
                className="rounded bg-slate-800 p-1.5 text-slate-200 border border-slate-700"
              >
                {building.floors.map((floor) => (
                  <option key={floor.id} value={floor.id}>
                    {floor.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={archlangAutoFurnish}
                onChange={(e) => setArchlangAutoFurnish(e.target.checked)}
                className="rounded border-slate-700 bg-slate-800 text-amber-500"
              />
              <span>Auto-Furnish</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={archlangCirculation}
                onChange={(e) => setArchlangCirculation(e.target.checked)}
                className="rounded border-slate-700 bg-slate-800 text-cyan-500"
              />
              <span>Circulation Overlay</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={archlangDimensions}
                onChange={(e) => setArchlangDimensions(e.target.checked)}
                className="rounded border-slate-700 bg-slate-800 text-indigo-500"
              />
              <span>Dimensions</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void exportArchlang('svg', 'preview')}
              disabled={archlangBusy !== null}
              className="rounded bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              Preview Sheet
            </button>
            <button
              onClick={() => void exportArchlang('svg', 'download')}
              disabled={archlangBusy !== null}
              className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              Furnished SVG
            </button>
            <button
              onClick={() => void exportArchlang('pdf', 'download')}
              disabled={archlangBusy !== null}
              className="rounded bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
            >
              Presentation PDF
            </button>
            <button
              onClick={() => void exportArchlang('dxf', 'download')}
              disabled={archlangBusy !== null}
              className="rounded bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
            >
              Presentation DXF
            </button>
            <button
              onClick={() => void exportArchlang('arch', 'download')}
              disabled={archlangBusy !== null}
              className="rounded bg-slate-700 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-slate-600 disabled:opacity-50"
            >
              Raw .arch DSL
            </button>
          </div>
        </article>

        <article className="rounded border border-slate-700 bg-slate-900/60 p-4">
          <h3 className="font-semibold text-slate-100">Vanto Construction Drawing Pack (Sheets S-01 to S-04)</h3>
          <p className="my-2 text-xs text-slate-400">
            ISO A3 Landscape vector structural pack: S-01 Centerline &amp; Stepped Footings, S-02 Plinth/Floor Beams &amp; PT, S-03 Dual-Section Slabs &amp; Corner Torsion, S-04 Beam-Column Joints, Stair Z-Beam &amp; IS 2502 BBS.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="export-construction-drawings-preview-btn"
              disabled={busy !== null}
              onClick={() => void downloadConsultantConstructionPdf('preview')}
              className="rounded bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-600 disabled:opacity-50"
            >
              Preview Sheets S-01..S-04
            </button>
            <button
              type="button"
              data-testid="export-construction-drawings-pdf-btn"
              disabled={busy !== null}
              onClick={() => void downloadConsultantConstructionPdf('download')}
              className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {busy === 'construction-drawings-s01-s04' ? 'Rendering A3 Vector PDF...' : 'Download Construction Pack (PDF)'}
            </button>
            <button
              type="button"
              data-testid="export-structural-detailing-dxf-btn"
              disabled={busy !== null}
              onClick={() => void downloadStructuralDetailingDxf()}
              className="rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {busy === 'structural-detailing-dxf' ? 'Generating CAD DXF...' : 'Download Structural CAD (.DXF)'}
            </button>
          </div>
        </article>
      </div>
      {preview && (
        <div
          role="dialog"
          aria-label="Verified artifact preview"
          className="fixed inset-6 z-50 flex flex-col rounded-xl border border-slate-600 bg-slate-900 p-4"
        >
          <div className="mb-3 flex justify-between">
            <h3>
              {preview.title} · verified revision {building.version}
            </h3>
            <button onClick={() => setPreview(null)}>Close preview</button>
          </div>
          <>
            {preview.text ? (
              <pre className="min-h-0 flex-1 overflow-auto bg-slate-950 p-4 text-xs">
                {preview.text}
              </pre>
            ) : (
              <iframe
                sandbox={preview.type === 'image/svg+xml' ? '' : undefined}
                title={preview.title}
                src={preview.url}
                className="min-h-0 flex-1 bg-white"
              />
            )}
          </>
        </div>
      )}
      {inspectedBlenderPreview && inspectedBlenderPreview.downloadUrl && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="blender-preview-modal"
          className="fixed inset-6 z-50 flex flex-col rounded-xl border border-slate-600 bg-slate-900 p-4 shadow-2xl"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">
              {inspectedBlenderPreview.floorName} (Level {inspectedBlenderPreview.floorLevel}) · Revision {inspectedBlenderPreview.revision} ·{' '}
              {inspectedBlenderPreview.fileName}
            </h3>
            <div className="flex items-center gap-2">
              <a
                href={inspectedBlenderPreview.downloadUrl}
                download={inspectedBlenderPreview.fileName}
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600"
              >
                Download PNG
              </a>
              <button
                type="button"
                data-testid="blender-preview-modal-close"
                onClick={() => setInspectedBlenderPreview(null)}
                className="rounded bg-slate-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-600"
              >
                Close full-size preview
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto rounded bg-slate-950 p-2 flex items-center justify-center">
            <img
              src={inspectedBlenderPreview.downloadUrl}
              alt={`Full size furnished preview for ${inspectedBlenderPreview.floorName} Revision ${inspectedBlenderPreview.revision}`}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      )}
    </section>
  );
};
