import { useEffect, useState } from 'react';
import {
  canonicalBuildingHash,
  type BlenderExportManifest,
  type Building,
} from '@ai-floor-planner/core';
import type { ProjectSyncState } from './storage';

export type BlenderJobStatus = 'IDLE' | 'GENERATING' | 'VERIFIED' | 'PARTIAL' | 'FAILED';

export interface BlenderProjectExportState {
  readonly projectId: string;
  readonly status: BlenderJobStatus;
  readonly activeRequestId: number;
  readonly pendingMode: 'package' | 'previews' | null;
  readonly lastRequestedRenderPreviews: boolean;
  readonly manifest: BlenderExportManifest | null;
  readonly error: string;
}

const DEFAULT_STATE = (projectId: string): BlenderProjectExportState => ({
  projectId,
  status: 'IDLE',
  activeRequestId: 0,
  pendingMode: null,
  lastRequestedRenderPreviews: false,
  manifest: null,
  error: '',
});

const SESSION_STORAGE_KEY = 'argon_blender_exports_v1';
const stateByProject = new Map<string, BlenderProjectExportState>();
const listeners = new Set<() => void>();
let globalRequestSeq = 0;

function hydrateFromSessionStorage(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, BlenderProjectExportState>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [pid, st] of Object.entries(parsed)) {
      if (!st || st.projectId !== pid) continue;
      // Never revive an interrupted in-flight GENERATING spinner across full reload
      const normalizedStatus: BlenderJobStatus =
        st.status === 'GENERATING'
          ? (st.manifest ? (st.manifest.overallStatus === 'PARTIAL' ? 'PARTIAL' : 'VERIFIED') : 'IDLE')
          : st.status;
      stateByProject.set(pid, {
        ...st,
        status: normalizedStatus,
        pendingMode: null,
      });
    }
  } catch {
    // ignore corrupt session cache
  }
}

function persistToSessionStorage(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const serializable: Record<string, BlenderProjectExportState> = {};
    for (const [pid, st] of stateByProject.entries()) {
      if (st.manifest || st.status === 'FAILED') {
        serializable[pid] = st;
      }
    }
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // ignore quota errors
  }
}

hydrateFromSessionStorage();

function emit(): void {
  for (const listener of listeners) listener();
}

function getStateForProject(projectId: string): BlenderProjectExportState {
  return stateByProject.get(projectId) ?? DEFAULT_STATE(projectId);
}

function setStateForProject(projectId: string, next: BlenderProjectExportState): void {
  stateByProject.set(projectId, next);
  persistToSessionStorage();
  emit();
}

export function resetBlenderExportStoreForTests(): void {
  stateByProject.clear();
  globalRequestSeq = 0;
  if (typeof window !== 'undefined' && window.sessionStorage) {
    try {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  emit();
}

export function getBlenderExportState(projectId: string): BlenderProjectExportState {
  return getStateForProject(projectId);
}

export function useBlenderExportState(projectId: string): BlenderProjectExportState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);
  return getStateForProject(projectId);
}

export interface RequestBlenderExportParams {
  readonly building: Building;
  readonly expectedRevision?: number;
  readonly renderPreviews?: boolean;
  readonly syncState?: ProjectSyncState;
  readonly serverCanonicalHash?: string;
}

export async function runBlenderPackageExport(
  params: RequestBlenderExportParams,
): Promise<BlenderExportManifest | null> {
  const { building, renderPreviews = false } = params;
  const targetProjectId = building.projectId;
  const targetBuildingId = building.id;
  const requestId = ++globalRequestSeq;
  const prev = getStateForProject(targetProjectId);

  setStateForProject(targetProjectId, {
    ...prev,
    projectId: targetProjectId,
    status: 'GENERATING',
    activeRequestId: requestId,
    pendingMode: renderPreviews ? 'previews' : 'package',
    lastRequestedRenderPreviews: renderPreviews,
    error: '',
  });

  try {
    const options: { expectedRevision?: number; renderPreviews?: boolean } = {};
    if (params.expectedRevision !== undefined) {
      options.expectedRevision = params.expectedRevision;
    }
    if (renderPreviews) {
      options.renderPreviews = true;
    }

    const res = await fetch('/api/v1/export/blender-package', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ building, options }),
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      const errMsg =
        errJson?.error?.message ||
        errJson?.message ||
        `Blender export failed (HTTP ${res.status})`;
      throw new Error(errMsg);
    }

    const data = (await res.json()) as BlenderExportManifest;
    // Verify provenance matches the project/building snapshot that originated this request
    if (data.projectId && data.projectId !== targetProjectId) {
      throw new Error(
        `Returned manifest project "${data.projectId}" does not match requested "${targetProjectId}"`,
      );
    }
    if (data.buildingId !== targetBuildingId) {
      throw new Error(
        `Returned manifest building "${data.buildingId}" does not match requested "${targetBuildingId}"`,
      );
    }

    const current = getStateForProject(targetProjectId);
    if (current.activeRequestId !== requestId) {
      return null;
    }

    const nextStatus: BlenderJobStatus =
      data.overallStatus === 'PARTIAL' ? 'PARTIAL' : 'VERIFIED';

    setStateForProject(targetProjectId, {
      projectId: targetProjectId,
      status: nextStatus,
      activeRequestId: requestId,
      pendingMode: null,
      lastRequestedRenderPreviews: renderPreviews,
      manifest: data,
      error: '',
    });
    return data;
  } catch (err) {
    const current = getStateForProject(targetProjectId);
    if (current.activeRequestId === requestId) {
      setStateForProject(targetProjectId, {
        ...current,
        status: 'FAILED',
        pendingMode: null,
        lastRequestedRenderPreviews: renderPreviews,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return null;
  }
}

export function computeBuildingExportDelta(
  building: Building,
  manifest: BlenderExportManifest | null,
  syncState?: ProjectSyncState,
  serverCanonicalHash?: string,
): {
  readonly currentHash: string;
  readonly hasUnsavedLocalEdits: boolean;
  readonly isStaleSinceExport: boolean;
} {
  const currentHash = canonicalBuildingHash(building);
  const hasUnsavedLocalEdits =
    syncState === 'local_draft' ||
    (Boolean(serverCanonicalHash) && serverCanonicalHash !== currentHash);
  const isStaleSinceExport = Boolean(
    manifest &&
      (manifest.revisionHash !== currentHash ||
        manifest.revision !== building.version),
  );
  return { currentHash, hasUnsavedLocalEdits, isStaleSinceExport };
}
