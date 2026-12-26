/**
 * Editor Store & React Hooks.
 * Provides subscription to EditorEngine events without duplicating domain geometry.
 */

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { Building, Floor, GenerationControlState, RoomType } from '@ai-floor-planner/core';
import {
  EditorEngine,
  ApplyRoomAreaRegenerationCommand,
  SelectEntityCommand,
  ClearSelectionCommand,
  SwitchFloorCommand,
  SetToolCommand,
  DeleteEntityCommand,
  IEditorCommand,
  EditorTool,
  EditorSelection,
  SetSelectionsCommand,
  ReplaceBuildingCommand,
  UpdateSiteCommand,
  type UpdateSiteParams,
  createGenerationControlState,
  updateGenerationControl,
  validateGenerationControl,
  type DesignDiagnostics,
  canonicalGeometryHash,
  canonicalBuildingHash,
} from '@ai-floor-planner/core';
import { buildingRefinementRevision, evaluateDesign, diagnosticsToValidation, type ValidationSummary } from '@ai-floor-planner/planning-engine';
import {
  CURRENT_PROJECT_SCHEMA_VERSION,
  projectStorage,
  ProjectEnvelope,
  BuildingCategory,
  ProjectLifecycleStatus,
  createCanonical30x50_2BHK,
  type SaveOutcome,
  type ProjectSyncState,
  type ProjectRevisionConflict,
} from '../services/storage';
import type { PersistenceState } from '../services/durable-project-store';

function generateIdempotencyKey(projectId: string): string {
  const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `idem_${projectId}_${rand}`;
}

export interface ServerSyncOptions {
  readonly serverRevision?: number;
  readonly serverCanonicalHash?: string;
  readonly syncState?: ProjectSyncState;
  readonly sceneSettings?: Record<string, unknown>;
}

export interface CommitServerResult {
  readonly ok: boolean;
  readonly status: number;
  readonly revision?: number;
  readonly canonicalHash?: string;
  readonly building?: Building;
  readonly conflict?: ProjectRevisionConflict;
  readonly error?: string;
}

export interface EditorContextValue {
  engine: EditorEngine;
  building: Building;
  activeFloor: Floor;
  selection: EditorSelection | null;
  selections: readonly EditorSelection[];
  generationControl: GenerationControlState;
  getGenerationControl?: () => GenerationControlState;
  activeTool: EditorTool;
  canUndo: boolean;
  canRedo: boolean;
  validationSummary: ValidationSummary;
  diagnostics: DesignDiagnostics;
  projectName: string;
  projectId: string;
  projectCategory: BuildingCategory;
  projectStatus: ProjectLifecycleStatus;
  requiredRoomCounts: Partial<Record<RoomType, number>>;
  executeCommand: (cmd: IEditorCommand) => void;
  undo: () => void;
  redo: () => void;
  selectEntity: (entityType: string, entityId: string, floorId?: string) => void;
  toggleRoomSelection: (entityId: string, floorId?: string) => void;
  clearSelection: () => void;
  switchFloor: (floorId: string) => void;
  setTool: (tool: EditorTool) => void;
  deleteSelected: () => void;
  saveProject: () => void;
  revalidate: () => void;
  setRoomLocks: (roomIds: readonly string[], locked: boolean) => void;
  setFloorLock: (floorId: string, locked: boolean) => void;
  setCoreLock: (coreId: string, locked: boolean) => void;
  applyRefinement: (building: Building, description?: string) => void;
  loadProject: (projectId: string) => void;
  setBuilding: (
    building: Building,
    name?: string,
    requiredRoomCounts?: Partial<Record<RoomType, number>>,
    category?: BuildingCategory,
    syncOptions?: ServerSyncOptions,
  ) => SaveOutcome;
  serverRevision?: number;
  serverCanonicalHash?: string;
  syncState?: ProjectSyncState;
  conflict?: ProjectRevisionConflict | null;
  pendingIdempotencyKey?: string | null;
  sceneSettings?: Record<string, unknown>;
  applyExternalBuildingChange?: (
    building: Building,
    options?: {
      source?: string;
      description?: string;
      serverRevision?: number;
      canonicalHash?: string;
      syncState?: ProjectSyncState;
      sceneSettings?: Record<string, unknown>;
    },
  ) => void;
  commitToServer?: (options?: {
    source?: string;
    expectedBaseRevision?: number;
    buildingOverride?: Building;
    sceneSettings?: Record<string, unknown>;
  }) => Promise<CommitServerResult>;
  reloadLatestFromServer?: (revision?: number) => Promise<boolean>;
  reapplyDraftOnLatest?: () => void;
  dismissConflict?: () => void;
  updateSceneSettings?: (settings: Record<string, unknown>, options?: { syncState?: ProjectSyncState }) => void;
  /**
   * Durability of the last save. `SAVED` means the write reached durable
   * storage; anything else means the project is open and complete in this
   * session but NOT yet safely stored, which the UI must be able to say.
   */
  persistence: PersistenceStatus;
  updateSite: (params: UpdateSiteParams) => void;
  setRequiredRoomCounts: (counts: Partial<Record<RoomType, number>>) => void;
  addFloor: (name?: string, floorHeight?: number) => void;
  removeFloor: (floorId: string) => void;
}

/** Durability of the most recent project save, for honest UI reporting. */
export interface PersistenceStatus {
  readonly state: PersistenceState;
  readonly reason?: string;
  readonly projectId?: string;
}

function readRequestedProjectIdFromWindow(): string | null {
  if (typeof window === 'undefined') return null;
  const searchParams = new URLSearchParams(window.location.search);
  const queryPid = searchParams.get('project') || searchParams.get('projectId');
  if (queryPid) return queryPid;
  if (window.location.pathname.startsWith('/projects/') && window.location.pathname !== '/projects/new') {
    const seg = decodeURIComponent(window.location.pathname.slice('/projects/'.length));
    if (seg) return seg;
  }
  return null;
}

export function useEditorStore(storeOptions?: { requestedProjectId?: string | null; persistDefault?: boolean }) {
  const recovery = useRef<{ projectId: string; reason: string } | null>(null);
  const initialRequestedId = storeOptions?.requestedProjectId ?? readRequestedProjectIdFromWindow();
  // Initialize from explicitly requested or active project, or default 30x50 when none is requested
  const initialEnvelope = useMemo<ProjectEnvelope>(() => {
    const activeId = initialRequestedId || projectStorage.getActiveProjectId();
    if (activeId) {
      const loaded = projectStorage.load(activeId, reason => {
        recovery.current = { projectId: activeId, reason };
      });
      if (loaded) {
        const isLegacyCanonical = loaded.projectId === 'proj_30x50_2bhk'
          && loaded.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION;
        if (!isLegacyCanonical) return loaded;
      }
    }
    const defaultBuilding = createCanonical30x50_2BHK();
    const env: ProjectEnvelope = {
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: defaultBuilding.projectId,
      name: defaultBuilding.name,
      createdAt: defaultBuilding.createdAt,
      updatedAt: defaultBuilding.updatedAt,
      building: defaultBuilding,
      requiredRoomCounts: {
        living: 1,
        dining: 1,
        kitchen: 1,
        bedroom: 2,
        bathroom: 1,
      },
      category: 'residential',
      status: 'CONCEPT',
    };
    // Never overwrite the active project slot with the demo fallback when an explicit
    // project was requested (server-backed projects are fetched asynchronously by the shell).
    if (!recovery.current && !initialRequestedId && storeOptions?.persistDefault !== false) projectStorage.save(env);
    return env;
  }, []);

  const [projectName, setProjectName] = useState(initialEnvelope.name);
  const [projectId, setProjectId] = useState(initialEnvelope.projectId);
  const [projectCategory, setProjectCategory] = useState<BuildingCategory>(initialEnvelope.category ?? 'residential');
  const [projectStatus, setProjectStatus] = useState<ProjectLifecycleStatus>(initialEnvelope.status ?? 'CONCEPT');
  const projectIdentityRef = useRef({
    id: initialEnvelope.projectId,
    name: initialEnvelope.name,
    category: initialEnvelope.category ?? 'residential' as BuildingCategory,
    status: initialEnvelope.status ?? 'CONCEPT' as ProjectLifecycleStatus,
  });

  // Single EditorEngine instance
  const engine = useMemo(() => {
    return new EditorEngine(initialEnvelope.building);
  }, [initialEnvelope.building]);

  // Reactive state synced with EditorEngine
  const [building, setBuildingState] = useState<Building>(() => engine.getBuilding());
  const [editorState, setEditorState] = useState(() => engine.getState());
  const initialControl = validateGenerationControl(
    initialEnvelope.generationControl ?? createGenerationControlState(),
    initialEnvelope.building,
  ).state;
  const [generationControl, setGenerationControlState] = useState<GenerationControlState>(initialControl);
  // Durability of the most recent save. Starts SAVED because the project was
  // just hydrated from durable storage (or freshly created and written).
  const [persistence, setPersistence] = useState<PersistenceStatus>({
    state: 'SAVED',
    projectId: initialEnvelope.projectId,
  });
  const generationControlRef = useRef(initialControl);
  const requiredRoomCountsRef = useRef<Partial<Record<RoomType, number>>>(
    initialEnvelope.requiredRoomCounts ?? {},
  );
  const initialSyncState: ProjectSyncState = initialEnvelope.conflict
    ? 'conflict'
    : (initialEnvelope.syncState ?? (initialEnvelope.serverRevision !== undefined ? 'synced' : 'local_draft'));
  const [serverRevision, setServerRevision] = useState<number | undefined>(initialEnvelope.serverRevision);
  const [serverCanonicalHash, setServerCanonicalHash] = useState<string | undefined>(initialEnvelope.serverCanonicalHash);
  const [syncState, setSyncState] = useState<ProjectSyncState>(initialSyncState);
  const [conflict, setConflict] = useState<ProjectRevisionConflict | null>(initialEnvelope.conflict ?? null);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(
    initialEnvelope.pendingIdempotencyKey ?? null,
  );
  const [sceneSettings, setSceneSettings] = useState<Record<string, unknown> | undefined>(
    initialEnvelope.sceneSettings,
  );
  const serverRevisionRef = useRef<number | undefined>(initialEnvelope.serverRevision);
  const serverCanonicalHashRef = useRef<string | undefined>(initialEnvelope.serverCanonicalHash);
  const syncStateRef = useRef<ProjectSyncState>(initialSyncState);
  const conflictRef = useRef<ProjectRevisionConflict | null>(initialEnvelope.conflict ?? null);
  const pendingIdempotencyKeyRef = useRef<string | null>(initialEnvelope.pendingIdempotencyKey ?? null);
  const pendingIdempotencyHashRef = useRef<string | null>(
    initialEnvelope.pendingIdempotencyKey ? canonicalGeometryHash(initialEnvelope.building) : null,
  );
  const sceneSettingsRef = useRef<Record<string, unknown> | undefined>(initialEnvelope.sceneSettings);
  const skipNextAutoDraftMetaRef = useRef(false);

  const persistCurrentEnvelope = useCallback((
    b: Building,
    overrides?: {
      updatedAt?: string;
      serverRevision?: number;
      serverCanonicalHash?: string;
      syncState?: ProjectSyncState;
      pendingIdempotencyKey?: string | null;
      conflict?: ProjectRevisionConflict | null;
      sceneSettings?: Record<string, unknown>;
      generationControl?: GenerationControlState;
      requiredRoomCounts?: Partial<Record<RoomType, number>>;
    },
  ): SaveOutcome => {
    const validatedControl = validateGenerationControl(
      overrides?.generationControl ?? generationControlRef.current,
      b,
    ).state;
    return projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: projectIdentityRef.current.id,
      name: projectIdentityRef.current.name,
      createdAt: b.createdAt,
      updatedAt: overrides?.updatedAt ?? b.updatedAt,
      building: b,
      requiredRoomCounts: overrides?.requiredRoomCounts ?? requiredRoomCountsRef.current,
      category: projectIdentityRef.current.category,
      status: projectIdentityRef.current.status,
      generationControl: validatedControl,
      serverRevision: overrides?.serverRevision !== undefined ? overrides.serverRevision : serverRevisionRef.current,
      serverCanonicalHash: overrides?.serverCanonicalHash !== undefined ? overrides.serverCanonicalHash : serverCanonicalHashRef.current,
      syncState: overrides?.syncState ?? syncStateRef.current,
      pendingIdempotencyKey: overrides?.pendingIdempotencyKey !== undefined
        ? overrides.pendingIdempotencyKey
        : pendingIdempotencyKeyRef.current,
      conflict: overrides?.conflict !== undefined ? overrides.conflict : conflictRef.current,
      sceneSettings: overrides?.sceneSettings !== undefined ? overrides.sceneSettings : sceneSettingsRef.current,
    });
  }, []);

  // Real-time non-blocking design diagnostics & legacy-compatible validation summary
  const [diagnostics, setDiagnostics] = useState<DesignDiagnostics>(() => {
    return evaluateDesign(engine.getBuilding());
  });
  const [validationSummary, setValidationSummary] = useState<ValidationSummary>(() => {
    return diagnosticsToValidation(engine.getBuilding(), {
      requiredRoomCounts: requiredRoomCountsRef.current,
    });
  });

  // Subscribe to engine events
  useEffect(() => {
    const unsubscribe = engine.subscribe((event) => {
      const b = engine.getBuilding();
      const s = engine.getState();

      setBuildingState(b);
      setEditorState(s);

      if (event.type === 'building_changed' || event.type === 'history_changed') {
        const diag = evaluateDesign(b);
        const report = diagnosticsToValidation(b, {
          requiredRoomCounts: requiredRoomCountsRef.current,
        });
        setDiagnostics(diag);
        setValidationSummary(report);

        // Autosave on mutation. A failure here is reported through
        // `persistence` rather than logged and forgotten: the user needs to
        // know their edits are not durably stored, and the edits themselves
        // are never discarded because of it.
        const currentHash = canonicalGeometryHash(b);
        if (skipNextAutoDraftMetaRef.current) {
          skipNextAutoDraftMetaRef.current = false;
        } else {
          const nextSyncState: ProjectSyncState = 'local_draft';
          let nextIdem = pendingIdempotencyKeyRef.current;
          if (!nextIdem || pendingIdempotencyHashRef.current !== currentHash) {
            nextIdem = generateIdempotencyKey(projectIdentityRef.current.id);
          }
          syncStateRef.current = nextSyncState;
          conflictRef.current = null;
          pendingIdempotencyKeyRef.current = nextIdem;
          pendingIdempotencyHashRef.current = currentHash;
          setSyncState(nextSyncState);
          setConflict(null);
          setPendingIdempotencyKey(nextIdem);
        }

        try {
          const outcome = persistCurrentEnvelope(b, { updatedAt: b.updatedAt });
          void outcome.durable.then(result => {
            setPersistence({
              state: result.state,
              reason: result.reason,
              projectId: projectIdentityRef.current.id,
            });
          });
        } catch (e) {
          // Only a genuine serialization defect reaches here; capacity
          // problems are reported through the outcome above.
          console.error('Autosave failed to serialize the project:', e);
          setPersistence({
            state: 'FAILED',
            reason: e instanceof Error ? e.message : String(e),
            projectId: projectIdentityRef.current.id,
          });
        }
      }
    });

    return () => unsubscribe();
  }, [engine, persistCurrentEnvelope]);

  const activeFloor = useMemo(() => {
    const currentFloor = building.floors.find(f => f.id === editorState.activeFloorId);
    if (currentFloor) return currentFloor;
    const hasBasement = building.floors.some(f => f.floorUse === 'BASEMENT' || (f.level ?? 0) < 0);
    if (hasBasement) {
      return (
        building.floors.find(f => f.floorUse === 'RESIDENTIAL') ??
        building.floors.find(f => (f.level ?? 0) >= 0) ??
        building.floors[0]!
      );
    }
    return building.floors[0]!;
  }, [building, editorState.activeFloorId]);

  const executeCommand = useCallback((cmd: IEditorCommand) => {
    if (cmd instanceof ApplyRoomAreaRegenerationCommand && cmd.metadata.baseRevision !== buildingRefinementRevision(engine.getBuilding(), generationControlRef.current)) throw new Error('Stale building or constraint revision');
    engine.execute(cmd);
  }, [engine]);

  const undo = useCallback(() => {
    engine.undo();
  }, [engine]);

  const redo = useCallback(() => {
    engine.redo();
  }, [engine]);

  const selectEntity = useCallback((entityType: string, entityId: string, floorId?: string) => {
    engine.execute(new SelectEntityCommand({
      entityType: entityType as any,
      entityId,
      floorId: floorId ?? activeFloor.id,
    }));
  }, [engine, activeFloor.id]);

  const toggleRoomSelection = useCallback((entityId: string, floorId?: string) => {
    const selection: EditorSelection = { entityType: 'room', entityId, floorId: floorId ?? activeFloor.id };
    const current = engine.getState().selections ?? [];
    const exists = current.some(item => item.entityType === 'room' && item.entityId === entityId);
    engine.execute(new SetSelectionsCommand(exists ? current.filter(item => item.entityId !== entityId) : [...current, selection]));
  }, [engine, activeFloor.id]);

  const clearSelection = useCallback(() => {
    engine.execute(new ClearSelectionCommand());
  }, [engine]);

  const switchFloor = useCallback((floorId: string) => {
    engine.execute(new SwitchFloorCommand(floorId));
  }, [engine]);

  const setTool = useCallback((tool: EditorTool) => {
    engine.execute(new SetToolCommand(tool));
  }, [engine]);

  const deleteSelected = useCallback(() => {
    if (!editorState.selection) return;
    engine.execute(new DeleteEntityCommand(editorState.selection.entityType, editorState.selection.entityId));
  }, [engine, editorState.selection]);

  const saveProject = useCallback(() => {
    persistCurrentEnvelope(building, { updatedAt: new Date().toISOString() });
  }, [building, persistCurrentEnvelope]);

  const persistControl = useCallback((next: GenerationControlState) => {
    const validated = validateGenerationControl(next, engine.getBuilding()).state;
    generationControlRef.current = validated;
    setGenerationControlState(validated);
    persistCurrentEnvelope(engine.getBuilding(), {
      updatedAt: new Date().toISOString(),
      generationControl: validated,
    });
  }, [engine, persistCurrentEnvelope]);

  const setRoomLocks = useCallback((roomIds: readonly string[], locked: boolean) => {
    const current = new Set(generationControlRef.current.lockedEntityIds);
    roomIds.forEach(id => locked ? current.add(id) : current.delete(id));
    persistControl(updateGenerationControl(generationControlRef.current, { lockedEntityIds: [...current] }));
  }, [persistControl]);

  const setFloorLock = useCallback((floorId: string, locked: boolean) => {
    const current = new Set(generationControlRef.current.lockedFloorIds);
    if (locked) current.add(floorId); else current.delete(floorId);
    persistControl(updateGenerationControl(generationControlRef.current, { lockedFloorIds: [...current] }));
  }, [persistControl]);

  const setCoreLock = useCallback((coreId: string, locked: boolean) => {
    const current = new Set(generationControlRef.current.protectedCoreIds);
    if (locked) current.add(coreId); else current.delete(coreId);
    persistControl(updateGenerationControl(generationControlRef.current, { protectedCoreIds: [...current] }));
  }, [persistControl]);

  const applyRefinement = useCallback((nextBuilding: Building, description = 'Targeted regeneration') => {
    engine.execute(new ReplaceBuildingCommand(engine.getBuilding(), nextBuilding, description));
  }, [engine]);

  const revalidate = useCallback(() => {
    setDiagnostics(evaluateDesign(building));
    setValidationSummary(diagnosticsToValidation(building, {
      requiredRoomCounts: requiredRoomCountsRef.current,
    }));
  }, [building]);

  const loadProject = useCallback((newProjectId: string) => {
    const loaded = projectStorage.load(newProjectId);
    if (!loaded) return;
    recovery.current = null;
    setProjectId(loaded.projectId);
    setProjectName(loaded.name);
    setProjectCategory(loaded.category ?? 'residential');
    setProjectStatus(loaded.status ?? 'CONCEPT');
    projectIdentityRef.current = {
      id: loaded.projectId,
      name: loaded.name,
      category: loaded.category ?? 'residential',
      status: loaded.status ?? 'CONCEPT',
    };
    requiredRoomCountsRef.current = loaded.requiredRoomCounts ?? {};
    const loadedControl = validateGenerationControl(loaded.generationControl, loaded.building).state;
    generationControlRef.current = loadedControl;
    setGenerationControlState(loadedControl);
    const nextSync: ProjectSyncState = loaded.conflict
      ? 'conflict'
      : (loaded.syncState ?? (loaded.serverRevision !== undefined ? 'synced' : 'local_draft'));
    serverRevisionRef.current = loaded.serverRevision;
    serverCanonicalHashRef.current = loaded.serverCanonicalHash;
    syncStateRef.current = nextSync;
    conflictRef.current = loaded.conflict ?? null;
    pendingIdempotencyKeyRef.current = loaded.pendingIdempotencyKey ?? null;
    pendingIdempotencyHashRef.current = loaded.pendingIdempotencyKey
      ? canonicalGeometryHash(loaded.building)
      : null;
    sceneSettingsRef.current = loaded.sceneSettings;
    setServerRevision(loaded.serverRevision);
    setServerCanonicalHash(loaded.serverCanonicalHash);
    setSyncState(nextSync);
    setConflict(loaded.conflict ?? null);
    setPendingIdempotencyKey(loaded.pendingIdempotencyKey ?? null);
    setSceneSettings(loaded.sceneSettings);
    skipNextAutoDraftMetaRef.current = true;
    engine.setBuilding(loaded.building);
  }, [engine]);

  const setBuilding = useCallback((
    newBuilding: Building,
    newName?: string,
    requiredRoomCounts: Partial<Record<RoomType, number>> = {},
    category: BuildingCategory = 'residential',
    syncOptions?: ServerSyncOptions,
  ) => {
    recovery.current = null;
    const resolvedName = newName || newBuilding.name;
    if (newName) setProjectName(newName);
    setProjectId(newBuilding.projectId);
    setProjectCategory(category);
    setProjectStatus('CONCEPT');
    projectIdentityRef.current = {
      id: newBuilding.projectId,
      name: resolvedName,
      category,
      status: 'CONCEPT',
    };
    requiredRoomCountsRef.current = requiredRoomCounts;
    const nextControl = createGenerationControlState();
    generationControlRef.current = nextControl;
    setGenerationControlState(nextControl);

    const nextServerRev = syncOptions?.serverRevision;
    const nextServerHash = syncOptions?.serverCanonicalHash;
    const nextSyncState: ProjectSyncState = syncOptions?.syncState
      ?? (nextServerRev !== undefined ? 'synced' : 'local_draft');
    const nextSceneSettings = syncOptions?.sceneSettings;
    serverRevisionRef.current = nextServerRev;
    serverCanonicalHashRef.current = nextServerHash;
    syncStateRef.current = nextSyncState;
    conflictRef.current = null;
    pendingIdempotencyKeyRef.current = null;
    pendingIdempotencyHashRef.current = null;
    sceneSettingsRef.current = nextSceneSettings;
    setServerRevision(nextServerRev);
    setServerCanonicalHash(nextServerHash);
    setSyncState(nextSyncState);
    setConflict(null);
    setPendingIdempotencyKey(null);
    setSceneSettings(nextSceneSettings);

    skipNextAutoDraftMetaRef.current = true;
    engine.setBuilding(newBuilding);

    const outcome = projectStorage.save({
      schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
      projectId: newBuilding.projectId,
      name: resolvedName,
      createdAt: newBuilding.createdAt,
      updatedAt: new Date().toISOString(),
      building: newBuilding,
      requiredRoomCounts,
      category,
      status: 'CONCEPT',
      generationControl: nextControl,
      serverRevision: nextServerRev,
      serverCanonicalHash: nextServerHash,
      syncState: nextSyncState,
      pendingIdempotencyKey: null,
      conflict: null,
      sceneSettings: nextSceneSettings,
    });

    // Surface the real durability once the write settles, without blocking the
    // UI on it. A failure is reported, never swallowed and never relabelled as
    // a success.
    void outcome.durable.then(result => {
      setPersistence({
        state: result.state,
        reason: result.reason,
        projectId: newBuilding.projectId,
      });
      if (result.state !== 'SAVED') {
        console.error(
          `Project ${newBuilding.projectId} is open and complete but NOT durably saved: ${result.reason ?? result.state}`,
        );
      }
    });

    return outcome;
  }, [engine]);

  const applyExternalBuildingChange = useCallback((
    nextBuilding: Building,
    options?: {
      source?: string;
      description?: string;
      serverRevision?: number;
      canonicalHash?: string;
      syncState?: ProjectSyncState;
      sceneSettings?: Record<string, unknown>;
    },
  ) => {
    if (nextBuilding.projectId !== projectIdentityRef.current.id) {
      setBuilding(
        nextBuilding,
        nextBuilding.name,
        requiredRoomCountsRef.current,
        projectIdentityRef.current.category,
        {
          serverRevision: options?.serverRevision,
          serverCanonicalHash: options?.canonicalHash,
          syncState: options?.syncState,
          sceneSettings: options?.sceneSettings,
        },
      );
      return;
    }

    const nextGeometryHash = canonicalGeometryHash(nextBuilding);
    const nextHash = options?.canonicalHash ?? canonicalBuildingHash(nextBuilding);
    const sameGeometry = canonicalGeometryHash(engine.getBuilding()) === nextGeometryHash;

    if (options?.syncState === 'synced') {
      skipNextAutoDraftMetaRef.current = true;
      const rev = options.serverRevision !== undefined ? options.serverRevision : serverRevisionRef.current;
      serverRevisionRef.current = rev;
      serverCanonicalHashRef.current = nextHash;
      syncStateRef.current = 'synced';
      pendingIdempotencyKeyRef.current = null;
      pendingIdempotencyHashRef.current = null;
      conflictRef.current = null;
      setServerRevision(rev);
      setServerCanonicalHash(nextHash);
      setSyncState('synced');
      setPendingIdempotencyKey(null);
      setConflict(null);
      if (options.sceneSettings !== undefined) {
        sceneSettingsRef.current = options.sceneSettings;
        setSceneSettings(options.sceneSettings);
      }
      if (sameGeometry) {
        // Revisions can change without a geometry edit. Publish the actual
        // server snapshot without adding an undo step or clearing history.
        engine.setBuilding(nextBuilding, false);
        return;
      }
    } else if (options?.serverRevision !== undefined) {
      serverRevisionRef.current = options.serverRevision;
      setServerRevision(options.serverRevision);
      if (options.canonicalHash) {
        serverCanonicalHashRef.current = options.canonicalHash;
        setServerCanonicalHash(options.canonicalHash);
      }
    }

    engine.execute(
      new ReplaceBuildingCommand(
        engine.getBuilding(),
        nextBuilding,
        options?.description ?? 'External update',
      ),
    );
  }, [engine, persistCurrentEnvelope, setBuilding]);

  const commitToServer = useCallback(async (options?: {
    source?: string;
    expectedBaseRevision?: number;
    buildingOverride?: Building;
    sceneSettings?: Record<string, unknown>;
  }): Promise<CommitServerResult> => {
    const identity = projectIdentityRef.current;
    const targetPid = identity.id;
    const submitted = engine.getBuilding();
    const b = options?.buildingOverride ?? submitted;
    const outdated = () => projectIdentityRef.current !== identity ||
      serverRevisionRef.current !== startingRevision;
    const startingRevision = serverRevisionRef.current;
    const baseRev = options?.expectedBaseRevision !== undefined
      ? options.expectedBaseRevision
      : serverRevisionRef.current;
    const hash = canonicalGeometryHash(b);
    let idemKey = pendingIdempotencyKeyRef.current;
    if (!idemKey || pendingIdempotencyHashRef.current !== hash) {
      idemKey = generateIdempotencyKey(targetPid);
      pendingIdempotencyKeyRef.current = idemKey;
      pendingIdempotencyHashRef.current = hash;
      setPendingIdempotencyKey(idemKey);
    }

    syncStateRef.current = 'syncing';
    setSyncState('syncing');
    persistCurrentEnvelope(b, {
      syncState: 'syncing',
      pendingIdempotencyKey: idemKey,
    });

    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(targetPid)}/canonical`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          building: b,
          expectedBaseRevision: baseRev,
          idempotencyKey: idemKey,
          source: options?.source ?? 'manual_save',
          lockedRoomIds: generationControlRef.current.lockedEntityIds,
          sceneSettings: options?.sceneSettings ?? sceneSettingsRef.current,
        }),
      });
      let data: any = {};
      try {
        data = await res.json();
      } catch {
        data = {};
      }

      // A delayed reply belongs to the original project and base revision.
      if (outdated()) return { ok: false, status: 409, error: 'The active project or revision changed during save.' };
      if (res.status === 409) {
        const conflictObj: ProjectRevisionConflict = {
          expectedBaseRevision: typeof data?.expectedBaseRevision === 'number'
            ? data.expectedBaseRevision
            : (baseRev ?? 0),
          currentRevision: typeof data?.currentRevision === 'number' ? data.currentRevision : 0,
          currentHash: data?.currentHash,
          currentBuilding: data?.currentBuilding,
          receivedAt: new Date().toISOString(),
        };
        conflictRef.current = conflictObj;
        syncStateRef.current = 'conflict';
        setConflict(conflictObj);
        setSyncState('conflict');
        persistCurrentEnvelope(engine.getBuilding(), {
          syncState: 'conflict',
          conflict: conflictObj,
          pendingIdempotencyKey: idemKey,
        });
        return {
          ok: false,
          status: 409,
          conflict: conflictObj,
          error: data?.error ?? 'Revision conflict',
        };
      }

      if (!res.ok) {
        syncStateRef.current = 'error';
        setSyncState('error');
        persistCurrentEnvelope(engine.getBuilding(), {
          syncState: 'error',
          pendingIdempotencyKey: idemKey,
        });
        return {
          ok: false,
          status: res.status,
          error: data?.error ?? `HTTP ${res.status}`,
        };
      }

      const committedRev = data?.revision;
      const savedBuilding = data?.building as Building | undefined;
      if (!savedBuilding || !Number.isInteger(committedRev) || committedRev < 1 ||
          savedBuilding.projectId !== targetPid || savedBuilding.version !== committedRev) {
        throw new Error('Save returned an inconsistent project revision. Refresh before retrying.');
      }
      const committedHash = data.canonicalHash ?? canonicalBuildingHash(savedBuilding);
      serverRevisionRef.current = committedRev;
      serverCanonicalHashRef.current = committedHash;
      if (engine.getBuilding() !== submitted) {
        // A newer local edit arrived during the PUT. Keep the draft and
        // advance only its base. Never persist the late response over it.
        setServerRevision(committedRev);
        setServerCanonicalHash(committedHash);
        syncStateRef.current = 'local_draft';
        setSyncState('local_draft');
        if (pendingIdempotencyKeyRef.current === idemKey) {
          pendingIdempotencyKeyRef.current = generateIdempotencyKey(targetPid);
          setPendingIdempotencyKey(pendingIdempotencyKeyRef.current);
        }
        persistCurrentEnvelope(engine.getBuilding());
        return { ok: true, status: res.status, revision: committedRev, canonicalHash: committedHash, building: savedBuilding };
      }
      syncStateRef.current = 'synced';
      pendingIdempotencyKeyRef.current = null;
      pendingIdempotencyHashRef.current = null;
      conflictRef.current = null;
      setServerRevision(committedRev);
      setServerCanonicalHash(committedHash);
      setSyncState('synced');
      setPendingIdempotencyKey(null);
      setConflict(null);
      if (data?.sceneSettings !== undefined) {
        sceneSettingsRef.current = data.sceneSettings;
        setSceneSettings(data.sceneSettings);
      }

      skipNextAutoDraftMetaRef.current = true;
      engine.setBuilding(savedBuilding, false);

      return {
        ok: true,
        status: res.status,
        revision: committedRev,
        canonicalHash: committedHash,
        building: savedBuilding,
      };
    } catch (err) {
      if (outdated()) return { ok: false, status: 409, error: 'The project changed while saving.' };
      syncStateRef.current = 'error';
      setSyncState('error');
      persistCurrentEnvelope(engine.getBuilding(), {
        syncState: 'error',
        pendingIdempotencyKey: idemKey,
      });
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [engine, persistCurrentEnvelope]);

  const reloadLatestFromServer = useCallback(async (revision?: number): Promise<boolean> => {
    const pid = projectIdentityRef.current.id;
    try {
      const qs = revision !== undefined ? `?revision=${revision}` : '';
      const res = await fetch(`/api/projects/${encodeURIComponent(pid)}/canonical${qs}`);
      if (!res.ok) return false;
      const data = await res.json();
      if (!data?.building) return false;
      applyExternalBuildingChange(data.building, {
        source: 'reload',
        description: revision !== undefined ? `Load revision #${revision}` : 'Reload latest server revision',
        serverRevision: data.revision,
        canonicalHash: data.canonicalHash,
        syncState: 'synced',
        sceneSettings: data.sceneSettings,
      });
      return true;
    } catch {
      return false;
    }
  }, [applyExternalBuildingChange]);

  const reapplyDraftOnLatest = useCallback(() => {
    const currentConflict = conflictRef.current;
    if (!currentConflict) return;
    const currentB = engine.getBuilding();
    const freshIdem = generateIdempotencyKey(projectIdentityRef.current.id);
    const hash = canonicalGeometryHash(currentB);
    serverRevisionRef.current = currentConflict.currentRevision;
    serverCanonicalHashRef.current = currentConflict.currentHash;
    conflictRef.current = null;
    syncStateRef.current = 'local_draft';
    pendingIdempotencyKeyRef.current = freshIdem;
    pendingIdempotencyHashRef.current = hash;
    setServerRevision(currentConflict.currentRevision);
    setServerCanonicalHash(currentConflict.currentHash);
    setConflict(null);
    setSyncState('local_draft');
    setPendingIdempotencyKey(freshIdem);
    persistCurrentEnvelope(currentB, {
      serverRevision: currentConflict.currentRevision,
      serverCanonicalHash: currentConflict.currentHash,
      conflict: null,
      syncState: 'local_draft',
      pendingIdempotencyKey: freshIdem,
    });
  }, [engine, persistCurrentEnvelope]);

  const dismissConflict = useCallback(() => {
    conflictRef.current = null;
    const fallbackSync: ProjectSyncState = serverRevisionRef.current !== undefined ? 'local_draft' : 'local_draft';
    syncStateRef.current = fallbackSync;
    setConflict(null);
    setSyncState(fallbackSync);
    persistCurrentEnvelope(engine.getBuilding(), {
      conflict: null,
      syncState: fallbackSync,
    });
  }, [engine, persistCurrentEnvelope]);

  const updateSceneSettings = useCallback((
    settings: Record<string, unknown>,
    options?: { syncState?: ProjectSyncState },
  ) => {
    sceneSettingsRef.current = settings;
    setSceneSettings(settings);
    persistCurrentEnvelope(engine.getBuilding(), {
      sceneSettings: settings,
      syncState: options?.syncState ?? syncStateRef.current,
    });
  }, [engine, persistCurrentEnvelope]);

  const updateSite = useCallback((params: UpdateSiteParams) => {
    engine.execute(new UpdateSiteCommand(engine.getBuilding(), params));
  }, [engine]);

  const setRequiredRoomCounts = useCallback((counts: Partial<Record<RoomType, number>>) => {
    requiredRoomCountsRef.current = counts;
    const b = engine.getBuilding();
    persistCurrentEnvelope(b, {
      updatedAt: new Date().toISOString(),
      requiredRoomCounts: counts,
    });
  }, [engine, persistCurrentEnvelope]);

  const addFloor = useCallback((name?: string, floorHeight?: number) => {
    engine.addFloor(name, floorHeight);
  }, [engine]);

  const removeFloor = useCallback((floorId: string) => {
    engine.removeFloor(floorId);
  }, [engine]);

  return {
    projectRecovery: recovery.current,
    engine,
    building,
    activeFloor,
    persistence,
    selection: editorState.selection,
    selections: editorState.selections ?? (editorState.selection ? [editorState.selection] : []),
    generationControl,
    getGenerationControl: () => generationControlRef.current,
    activeTool: editorState.activeTool,
    canUndo: editorState.historySummary.canUndo,
    canRedo: editorState.historySummary.canRedo,
    validationSummary,
    diagnostics,
    projectName,
    projectId,
    projectCategory,
    projectStatus,
    requiredRoomCounts: requiredRoomCountsRef.current,
    executeCommand,
    undo,
    redo,
    selectEntity,
    toggleRoomSelection,
    clearSelection,
    switchFloor,
    setTool,
    deleteSelected,
    saveProject,
    revalidate,
    setRoomLocks,
    setFloorLock,
    setCoreLock,
    applyRefinement,
    loadProject,
    setBuilding,
    serverRevision,
    serverCanonicalHash,
    syncState,
    conflict,
    pendingIdempotencyKey,
    sceneSettings,
    applyExternalBuildingChange,
    commitToServer,
    reloadLatestFromServer,
    reapplyDraftOnLatest,
    dismissConflict,
    updateSceneSettings,
    updateSite,
    setRequiredRoomCounts,
    addFloor,
    removeFloor,
  };
}
