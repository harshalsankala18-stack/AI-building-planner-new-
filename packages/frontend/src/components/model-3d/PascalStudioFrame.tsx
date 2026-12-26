import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flatEntryNumbers } from '@ai-floor-planner/renderer';
import type {
  Building,
  CanonicalFurnitureItem,
  Door,
  Floor,
  InteriorThemeId,
  LightingPresetId,
  Room,
  Window,
} from '@ai-floor-planner/core';
import {
  Boxes,
  Building2,
  Camera,
  CheckCircle2,
  Footprints,
  Layers,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  Paintbrush,
  Palette,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Moon,
  Tag,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { ConfirmModal } from '../common/ConfirmModal';
import { Ai3DEditDrawer } from './Ai3DEditDrawer';
import { ElementsCatalogDrawer, type CatalogPlacementItem } from './ElementsCatalogDrawer';
import type { SelectedNodeInfo } from './ElementPropertiesInspector';
import { FloorMiniMap2D } from './FloorMiniMap2D';
import { InteriorCustomizerPanel } from './InteriorCustomizerPanel';
import { InteriorThemesDrawer } from './InteriorThemesDrawer';
import { StudioPhotoRenderModal } from './StudioPhotoRenderModal';
import { AiPhotorealModal, type PhotorealMoodId } from '../shared-3d/AiPhotorealModal';
import { D5RenderStudioModal } from '../shared-3d/D5RenderStudioModal';
import { authService } from '../../services/auth-service';
import {
  isStudioMessage,
  isValidBridgeOrigin,
  type HostToStudioMessage,
  type RoomBadgeProjection,
  type SemanticQueryEvaluation,
  type StudioToHostMessage,
  type WalkthroughTelemetryMessage,
} from '@ai-floor-planner/interop/bridge';

export interface PascalStudioFrameProps {
  readonly projectId: string;
  readonly building?: Building;
  readonly syncSource?: '2d' | '3d' | 'parametric' | 'init';
  readonly expectedBaseRevision?: number;
  readonly lockedRoomIds?: readonly string[];
  readonly onBuildingUpdate?: (
    building: Building,
    source?: '2d' | '3d',
    meta?: { revision?: number; canonicalHash?: string; sceneSettings?: Record<string, unknown> },
  ) => void;
  readonly onSyncStatusChange?: (status: 'synced' | 'syncing' | 'error' | 'conflict') => void;
  readonly onRevisionConflict?: (conflict: {
    expectedBaseRevision?: number;
    currentRevision?: number;
    currentHash?: string;
    currentBuilding?: Building;
  }) => void;
  readonly onUndoRequest?: () => void;
  readonly onSceneSettingsSaved?: (sceneSettings: Record<string, unknown>) => void;
  readonly onFallbackToStandard?: () => void;
  readonly reloadKey?: number;
  readonly activeFloorId?: string;
  readonly onActiveFloorChange?: (floorId: string) => void;
  readonly paused?: boolean;
}

function getShortFloorBadge(name: string, level: number): string {
  const n = (name || '').toLowerCase();
  if (level < 0 || n.includes('basement')) return `B${Math.abs(level) || 1}`;
  if (n.includes('terrace') || n.includes('roof')) return 'TERR';
  if (n.includes('stilt') || n.includes('parking')) return 'STILT';
  if (n.includes('ground')) return 'GF';
  if (n.includes('refuge')) return `R${level}`;
  const match = n.match(/(\d+)/);
  if (match) return `${match[1]}F`;
  return level === 0 ? '1F' : `${level + 1}F`;
}

export const PascalStudioFrame: React.FC<PascalStudioFrameProps> = ({
  projectId,
  building,
  syncSource = 'init',
  expectedBaseRevision,
  lockedRoomIds,
  onBuildingUpdate,
  onSyncStatusChange,
  onRevisionConflict,
  onUndoRequest,
  onSceneSettingsSaved,
  onFallbackToStandard: _onFallbackToStandard,
  reloadKey,
  activeFloorId,
  onActiveFloorChange,
  paused = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [studioReady, setStudioReady] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState(false);
  const [isAiDrawerOpen, setIsAiDrawerOpen] = useState(false);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [isHierarchyOpen, setIsHierarchyOpen] = useState(false);
  const [isThemesOpen, setIsThemesOpen] = useState(false);
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [lightingPreset, setLightingPreset] = useState<LightingPresetId>('midday');
  const [showSiteContext, setShowSiteContext] = useState<boolean>(() => {
    const sc = building?.metadata?.siteConfig;
    const sys = String(sc?.parkingConfig?.systemType ?? '');
    return Boolean(
      sc?.developmentType === 'gated_society' ||
      (sc?.parkingConfig?.basementLevels ?? 0) > 0 ||
      ['underground_basement', 'hydraulic_stack', 'puzzle_lift_slide', 'rotary_tower'].includes(sys),
    );
  });
  useEffect(() => {
    const sc = building?.metadata?.siteConfig;
    const sys = String(sc?.parkingConfig?.systemType ?? '');
    setShowSiteContext(
      Boolean(
        sc?.developmentType === 'gated_society' ||
        (sc?.parkingConfig?.basementLevels ?? 0) > 0 ||
        ['underground_basement', 'hydraulic_stack', 'puzzle_lift_slide', 'rotary_tower'].includes(sys),
      ),
    );
  }, [building?.id, building?.metadata?.siteConfig]);
  const [selectedNode, setSelectedNode] = useState<SelectedNodeInfo | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    nodeId: string;
    label: string;
    summary?: string;
    x: number;
    y: number;
  } | null>(null);
  const [levelMode, setLevelMode] = useState<'solo' | 'stacked' | 'exploded'>('solo');
  const [wallMode, setWallMode] = useState<'cutaway' | 'up'>('cutaway');
  const [walkthroughActive, setWalkthroughActive] = useState(false);
  const [_measureActive, setMeasureActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Studio Photo Render modal state
  const [renderModalOpen, setRenderModalOpen] = useState(false);
  const [isRenderingPhoto, setIsRenderingPhoto] = useState(false);
  const [renderedPhoto, setRenderedPhoto] = useState<{
    dataUrl: string | null;
    width: number;
    height: number;
    byteSize: number;
    lightingPreset: string;
    error?: string | null;
  }>({
    dataUrl: null,
    width: 1920,
    height: 1080,
    byteSize: 0,
    lightingPreset: 'midday',
    error: null,
  });

  // Phase 4: 3D AI editing state
  const [aiEditing3d, setAiEditing3d] = useState(false);

  // Stage U: Studio Thumbnails, Floating Dimension Pill & Auto-Optimize Interior state
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const requestedThumbCatsRef = useRef(new Set<string>());
  const [selectionAnchor, setSelectionAnchor] = useState<{
    nodeId: string;
    visible: boolean;
    screenX: number;
    screenY: number;
    label?: string;
    dimensionsText?: string;
  } | null>(null);
  const [isOptimizingInterior, setIsOptimizingInterior] = useState(false);
  const [optimizeScorecard, setOptimizeScorecard] = useState<{
    metricsBefore: { score: number; doorClashes: number; furnitureOverlapCount: number; circulationRatio: number };
    metricsAfter: { score: number; doorClashes: number; furnitureOverlapCount: number; circulationRatio: number };
    itemsAligned: number;
    roomsOptimized: number;
    summary: string;
  } | null>(null);
  const preOptimizeBuildingRef = useRef<Building | null>(null);

  // Stage W2 Digital Twin, Unit Isolation, Semantic Queries & Pro Walkthrough state
  const [isolatedUnitId, setIsolatedUnitId] = useState<string | null>(null);
  const [showRoomLabels, setShowRoomLabels] = useState(false);
  const [roomBadges, setRoomBadges] = useState<RoomBadgeProjection[]>([]);
  const [semanticQueryInput, setSemanticQueryInput] = useState('');
  const [semanticResult, setSemanticResult] = useState<SemanticQueryEvaluation | null>(null);
  const [semanticBarExpanded, setSemanticBarExpanded] = useState(false);
  const [walkthroughTelemetry, setWalkthroughTelemetry] = useState<WalkthroughTelemetryMessage | null>(null);
  const [isBakingHq, setIsBakingHq] = useState(false);
  const [bakeStatusMsg, setBakeStatusMsg] = useState<string | null>(null);
  const [ultraGiEnabled, setUltraGiEnabled] = useState(false);
  const semanticInputRef = useRef<HTMLInputElement>(null);

  // Stage X: Live Gemini 4 AI Interior Designer & Nano Banana 2.1 Photoreal Render
  const [aiStatus, setAiStatus] = useState<{ configured: boolean; textModel: string; imageModel: string; textStatus?: string } | null>(null);
  const [isAiInteriorOpen, setIsAiInteriorOpen] = useState(false);
  const [aiInteriorPrompt, setAiInteriorPrompt] = useState('Warm Indian Luxury Penthouse with Italian marble floors, teak doors & brass accents');
  const [isApplyingAiInterior, setIsApplyingAiInterior] = useState(false);
  const [aiInteriorSummary, setAiInteriorSummary] = useState<{ summary: string; rationale: string; model: string; error?: string } | null>(null);

  const [aiPhotorealOpen, setAiPhotorealOpen] = useState(false);
  const [aiPhotorealBeforeUrl, setAiPhotorealBeforeUrl] = useState<string | null>(null);
  const [aiPhotorealAfterUrl, setAiPhotorealAfterUrl] = useState<string | null>(null);
  const [isCapturingForAi, setIsCapturingForAi] = useState(false);
  const [isRenderingAiPhotoreal, setIsRenderingAiPhotoreal] = useState(false);
  const [aiPhotorealMood, setAiPhotorealMood] = useState<PhotorealMoodId>('ue5_ultra');
  const [d5ModalOpen, setD5ModalOpen] = useState(false);
  const [d5BeforeUrl, setD5BeforeUrl] = useState<string | null>(null);
  const [aiPhotorealMeta, setAiPhotorealMeta] = useState<{ model?: string; latencyMs?: number; caption?: string; error?: string | null }>({});
  const pendingAiMoodRef = useRef<PhotorealMoodId>('ue5_ultra');
  const walkthroughActiveRef = useRef(false);

  const activeFloor: Floor | undefined = useMemo(() => {
    const floors = building?.floors ?? [];
    return floors.find((f) => f.id === activeFloorId) ?? floors[0];
  }, [building?.floors, activeFloorId]);

  const availableUnits = useMemo(() => {
    const rooms = (activeFloor?.rooms ?? []).filter((r) => r && r.spaceUse !== 'VOID');
    if (rooms.length === 0) return [];
    const unitRooms = rooms.filter((r) => Boolean(r.unitId));
    const srcRooms = unitRooms.length > 0 ? unitRooms : rooms;
    const byUnit = new Map<string, { id: string; label: string; areaSqm: number; roomCount: number }>();
    const flatNumbers = building && activeFloor ? flatEntryNumbers(building, activeFloor) : undefined;
    for (const r of srcRooms) {
      const uid = r.unitId || 'unit_main';
      const existing = byUnit.get(uid);
      const areaSqm = (r.area || r.width * r.height) / 1_000_000;
      if (existing) {
        existing.areaSqm += areaSqm;
        existing.roomCount += 1;
      } else {
        byUnit.set(uid, {
          id: uid,
          label: r.unitId ? `Flat ${flatNumbers?.get(uid) ?? uid}` : 'Main Residence',
          areaSqm,
          roomCount: 1,
        });
      }
    }
    return Array.from(byUnit.values()).sort((a, b) => a.id.localeCompare(b.id));
  }, [activeFloor, building]);

  const walkthroughJumpRooms = useMemo(() => {
    const rooms = (activeFloor?.rooms ?? []).filter((r) => r && r.spaceUse !== 'VOID');
    const scoreRoom = (r: Room) => {
      const h = `${r.type || ''} ${r.name || ''}`.toLowerCase();
      if (/duct|shaft|chase|utility|balcony|corridor|lobby|stair|lift/.test(h)) return 10;
      if (/living/.test(h)) return 0;
      if (/kitchen/.test(h)) return 1;
      if (/master|bedroom/.test(h)) return 2;
      if (/dining/.test(h)) return 3;
      return 5;
    };
    const sorted = [...rooms].sort((a, b) => scoreRoom(a) - scoreRoom(b));
    const seen = new Set<string>();
    return sorted
      .filter((r) => {
        const slug = (r.name || r.type || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
        if (!slug || seen.has(slug)) return false;
        seen.add(slug);
        return true;
      })
      .slice(0, 4);
  }, [activeFloor]);

  const buildingRef = useRef(building);
  useEffect(() => {
    buildingRef.current = building;
  }, [building]);

  const activeFloorIdRef = useRef(activeFloorId);
  useEffect(() => {
    activeFloorIdRef.current = activeFloorId;
  }, [activeFloorId]);

  const levelModeRef = useRef(levelMode);
  useEffect(() => {
    levelModeRef.current = levelMode;
  }, [levelMode]);

  const isSyncingFrom3dRef = useRef(false);
  const isLoadingSceneRef = useRef(false);
  const lastLoadedSceneKeyRef = useRef<string>('');
  const last3dPatchedRevisionRef = useRef<number | null>(null);
  const syncSourceRef = useRef(syncSource);
  useEffect(() => {
    syncSourceRef.current = syncSource;
  }, [syncSource]);
  const expectedBaseRevisionRef = useRef<number | undefined>(expectedBaseRevision);
  useEffect(() => {
    expectedBaseRevisionRef.current = expectedBaseRevision;
  }, [expectedBaseRevision]);
  const lockedRoomIdsRef = useRef<readonly string[]>(lockedRoomIds ?? []);
  useEffect(() => {
    lockedRoomIdsRef.current = lockedRoomIds ?? [];
  }, [lockedRoomIds]);
  const pending3dIdemKeyRef = useRef<string | null>(null);
  const pendingSaveModeRef = useRef<'manual' | 'scene_settings'>('manual');
  const ensure3dIdempotencyKey = useCallback(() => {
    if (!pending3dIdemKeyRef.current) {
      const rand = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      pending3dIdemKeyRef.current = `idem_3d_${projectId}_${rand}`;
    }
    return pending3dIdemKeyRef.current;
  }, [projectId]);
  const clear3dIdempotencyKey = useCallback(() => {
    pending3dIdemKeyRef.current = null;
  }, []);
  const wasPausedRef = useRef(paused);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const postToStudio = useCallback((message: HostToStudioMessage) => {
    if (iframeRef.current?.contentWindow) {
      let targetOrigin = window.location.origin;
      try {
        if (iframeRef.current.src) {
          targetOrigin = new URL(iframeRef.current.src, window.location.href).origin;
        }
      } catch {
        // fallback
      }
      iframeRef.current.contentWindow.postMessage(message, targetOrigin);
    }
  }, []);

  const requestThumbnails = useCallback(
    (category: string) => {
      const cat = String(category || '').trim().toLowerCase();
      if (!cat || !studioReady) return;
      if (requestedThumbCatsRef.current.has(cat)) return;
      requestedThumbCatsRef.current.add(cat);
      postToStudio({ type: 'REQUEST_THUMBNAILS', category: cat });
    },
    [studioReady, postToStudio],
  );

  const loadSceneFromBackend = useCallback(
    async (force = false) => {
      if (pausedRef.current && !force) return;
      if (isLoadingSceneRef.current) return;
      if (isSyncingFrom3dRef.current && !force) return;

      const currentBuilding = buildingRef.current;
      const revisionKey = `${currentBuilding?.projectId ?? projectId}_${currentBuilding?.version ?? 0}_${currentBuilding?.updatedAt ?? ''}`;
      if (
        !force &&
        syncSourceRef.current === '3d' &&
        currentBuilding?.version !== undefined &&
        last3dPatchedRevisionRef.current === currentBuilding.version
      ) {
        lastLoadedSceneKeyRef.current = revisionKey;
        onSyncStatusChange?.('synced');
        return;
      }
      if (!force && lastLoadedSceneKeyRef.current === revisionKey && lastLoadedSceneKeyRef.current !== '') {
        return;
      }

      try {
        isLoadingSceneRef.current = true;
        onSyncStatusChange?.('syncing');
        setStatusMessage('Syncing 3D scene...');
        let res: Response;
        if (currentBuilding) {
          res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pascal-scene/compile`, {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ building: currentBuilding, previewOnly: true }),
          });
        } else {
          res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pascal-scene`, {
            credentials: 'include',
          });
        }
        if (!res.ok) {
          throw new Error(`Failed to load scene (${res.status})`);
        }
        const data = (await res.json()) as any;
        if (data.scene) {
          lastLoadedSceneKeyRef.current = revisionKey;
          if (force) {
            setSelectedNode(null);
            setIsDirty(false);
          }
          const activeLevelId = activeFloorIdRef.current
            ? `level_${activeFloorIdRef.current.replace(/[^a-zA-Z0-9_-]/g, '_')}`
            : undefined;
          postToStudio({
            type: 'LOAD_SCENE',
            projectId,
            scene: data.scene,
            activeLevelId,
            revision: currentBuilding?.version ?? data.revision ?? 1,
            forceSync: force,
          });
          onSyncStatusChange?.('synced');
          setStatusMessage('Synced');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        onSyncStatusChange?.('error');
        setStatusMessage(`Sync error: ${msg}`);
      } finally {
        isLoadingSceneRef.current = false;
      }
    },
    [projectId, postToStudio, onSyncStatusChange],
  );

  // Keep the editor mounted with pending edits, but stop drawing hidden WebGL frames.
  useEffect(() => {
    if (!studioReady) return;
    const updateVisibility = () => postToStudio({ type: 'SET_PAUSED', paused: paused || document.hidden });
    updateVisibility();
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, [studioReady, paused, postToStudio]);

  useEffect(() => {
    if (studioReady) {
      if (wasPausedRef.current && !paused) {
        const revKey = `${buildingRef.current?.projectId ?? projectId}_${buildingRef.current?.version ?? 0}_${buildingRef.current?.updatedAt ?? ''}`;
        if (lastLoadedSceneKeyRef.current !== revKey) {
          void loadSceneFromBackend(true);
        } else if (activeFloorIdRef.current && levelModeRef.current === 'solo') {
          postToStudio({
            type: 'SELECT_LEVEL',
            levelId: `level_${activeFloorIdRef.current.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
            isolate: true,
          });
        }
      }
      wasPausedRef.current = paused;
    }
  }, [paused, studioReady, projectId, postToStudio, loadSceneFromBackend]);

  useEffect(() => {
    if (studioReady && building && !paused) {
      void loadSceneFromBackend();
    }
  }, [studioReady, building?.projectId, building?.version, building?.updatedAt, paused, loadSceneFromBackend]);

  useEffect(() => {
    if (activeFloorId && studioReady && !pausedRef.current && levelModeRef.current === 'solo') {
      postToStudio({
        type: 'SELECT_LEVEL',
        levelId: `level_${activeFloorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      });
    }
  }, [activeFloorId, studioReady, postToStudio]);

  useEffect(() => {
    if (reloadKey && studioReady) {
      void loadSceneFromBackend(true);
    }
  }, [reloadKey, studioReady, loadSceneFromBackend]);

  // Ping polling interval to ensure handshake completes quickly
  useEffect(() => {
    if (studioReady) return;
    let pingAttempts = 0;
    const interval = setInterval(() => {
      pingAttempts++;
      postToStudio({ type: 'PING' });
      if (pingAttempts >= 8) {
        clearInterval(interval);
        setStudioReady(true);
        if (!pausedRef.current) {
          void loadSceneFromBackend();
        }
      }
    }, 400);
    return () => clearInterval(interval);
  }, [studioReady, postToStudio, loadSceneFromBackend]);

  // Handle postMessage events from embedded Pascal Studio sub-app
  useEffect(() => {
    const handleMessage = async (event: MessageEvent<unknown>) => {
      if (!isValidBridgeOrigin(event.origin)) return;
      if (!isStudioMessage(event.data)) return;

      const message = event.data as StudioToHostMessage;

      switch (message.type) {
        case 'STUDIO_READY': {
          setStudioReady(true);
          await loadSceneFromBackend();
          break;
        }

        case 'SCENE_LOADED': {
          if (activeFloorIdRef.current && levelModeRef.current === 'solo') {
            postToStudio({
              type: 'SELECT_LEVEL',
              levelId: `level_${activeFloorIdRef.current.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
              isolate: true,
            });
          }
          setStatusMessage('Synced');
          break;
        }

        case 'HOVER_NODE': {
          if (message.nodeId && message.label) {
            setHoverInfo({
              nodeId: message.nodeId,
              label: message.label,
              summary: message.summary,
              x: message.screenX ?? 16,
              y: message.screenY ?? 16,
            });
          } else {
            setHoverInfo(null);
          }
          break;
        }

        case 'ENTITY_SELECTED': {
          if (!message.nodeId) {
            setSelectedNode(null);
            setSelectionAnchor(null);
            setIsCustomizerOpen(false);
            break;
          }
          const mappedType =
            message.pickKind === 'room'
              ? 'zone'
              : message.pickKind === 'furniture'
                ? 'item'
                : message.pickKind;
          setSelectedNode({
            id: message.nodeId,
            type: mappedType,
            data: message.currentProps,
          });
          setIsCustomizerOpen(true);
          setIsThemesOpen(false);
          break;
        }

        case 'NODE_SELECTED': {
          if (message.nodeId) {
            setSelectedNode({
              id: message.nodeId,
              type: message.nodeType || '',
              data: message.nodeData,
            });
            setIsCustomizerOpen(true);
            setIsThemesOpen(false);
          } else {
            setSelectedNode(null);
            setSelectionAnchor(null);
          }
          break;
        }

        case 'THUMBNAILS_READY': {
          if (message.thumbnails && typeof message.thumbnails === 'object') {
            setThumbnails((prev) => ({ ...prev, ...message.thumbnails }));
          }
          break;
        }

        case 'SELECTION_ANCHOR': {
          if (!message.visible || !message.nodeId) {
            setSelectionAnchor(null);
          } else {
            setSelectionAnchor({
              nodeId: message.nodeId,
              visible: true,
              screenX: Number(message.screenX ?? 0),
              screenY: Number(message.screenY ?? 0),
              label: message.label,
              dimensionsText: message.dimensionsText,
            });
          }
          break;
        }

        case 'SCENE_DIRTY': {
          setIsDirty(message.dirty);
          if (message.dirty) {
            ensure3dIdempotencyKey();
          }
          break;
        }

        case 'LIGHTING_PRESET_CHANGED': {
          setLightingPreset(message.preset);
          break;
        }

        case 'STUDIO_RENDER_READY': {
          if (String(message.requestId || '').startsWith('ai_photoreal_')) {
            setIsCapturingForAi(false);
            if (!message.dataUrl) {
              setAiPhotorealMeta({ error: message.error || 'Failed to capture 3D viewport PNG.' });
              setIsRenderingAiPhotoreal(false);
              break;
            }
            setAiPhotorealBeforeUrl(message.dataUrl);
            void runAiPhotorealFromCapture(message.dataUrl, pendingAiMoodRef.current);
            break;
          }
          setIsRenderingPhoto(false);
          setRenderedPhoto({
            dataUrl: message.dataUrl || null,
            width: message.width,
            height: message.height,
            byteSize: message.byteSize,
            lightingPreset: message.lightingPreset,
            error: message.error ?? null,
          });
          break;
        }

        case 'SCENE_MUTATED': {
          if (message.syncOrigin === 'pascal-studio') {
            try {
              isSyncingFrom3dRef.current = true;
              onSyncStatusChange?.('syncing');
              const idemKey = ensure3dIdempotencyKey();
              const putRes = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pascal-scene`, {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  scene: message.scene,
                  expectedBaseRevision: expectedBaseRevisionRef.current,
                  idempotencyKey: idemKey,
                  saveMode: 'autosave',
                  lockedRoomIds: lockedRoomIdsRef.current,
                }),
              });
              let resData: any = {};
              try {
                resData = await putRes.json();
              } catch {
                resData = {};
              }
              if (putRes.ok) {
                clear3dIdempotencyKey();
                setIsDirty(false);
                if (resData.kind === 'scene_settings') {
                  onSceneSettingsSaved?.(resData.sceneSettings ?? {});
                } else if (resData.building) {
                  lastLoadedSceneKeyRef.current = `${resData.building.projectId ?? projectId}_${resData.building.version ?? 0}_${resData.building.updatedAt ?? ''}`;
                  last3dPatchedRevisionRef.current = resData.building.version ?? null;
                  onBuildingUpdate?.(resData.building, '3d', {
                    revision: resData.revision,
                    canonicalHash: resData.canonicalHash,
                    sceneSettings: resData.sceneSettings,
                  });
                }
                onSyncStatusChange?.('synced');
              } else if (putRes.status === 409) {
                setIsDirty(true);
                setStatusMessage(`Conflict: Server at Rev #${resData?.currentRevision ?? '?'}`);
                onSyncStatusChange?.('conflict');
                onRevisionConflict?.(resData);
              } else {
                setIsDirty(true);
                if (resData?.error) {
                  setStatusMessage(`3D edit rejected: ${resData.error}`);
                }
                onSyncStatusChange?.('error');
              }
            } catch (err) {
              console.warn('Failed to live-sync 3D scene mutation to backend:', err);
              setIsDirty(true);
              onSyncStatusChange?.('error');
            } finally {
              setTimeout(() => {
                isSyncingFrom3dRef.current = false;
              }, 400);
            }
          }
          break;
        }

        case 'SCENE_SAVED_PAYLOAD': {
          const requestedSaveMode = pendingSaveModeRef.current;
          pendingSaveModeRef.current = 'manual';
          try {
            const idemKey = ensure3dIdempotencyKey();
            onSyncStatusChange?.('syncing');
            const putRes = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pascal-scene`, {
              method: 'PUT',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                scene: message.scene,
                expectedBaseRevision: expectedBaseRevisionRef.current,
                idempotencyKey: idemKey,
                saveMode: requestedSaveMode,
                lockedRoomIds: lockedRoomIdsRef.current,
                sceneSettings: requestedSaveMode === 'scene_settings'
                  ? { lightingPreset, levelMode, showSiteContext }
                  : undefined,
              }),
            });
            let resData: any = {};
            try {
              resData = await putRes.json();
            } catch {
              resData = {};
            }
            if (putRes.status === 409) {
              setSaving(false);
              setIsDirty(true);
              setStatusMessage(`Conflict: Server at Rev #${resData?.currentRevision ?? '?'}`);
              onSyncStatusChange?.('conflict');
              onRevisionConflict?.(resData);
              break;
            }
            if (!putRes.ok) {
              setSaving(false);
              setIsDirty(true);
              const errMsg = resData?.error || `Save failed (${putRes.status})`;
              setStatusMessage(`Failed to save: ${errMsg}`);
              onSyncStatusChange?.('error');
              break;
            }
            clear3dIdempotencyKey();
            if (resData.kind === 'scene_settings') {
              onSceneSettingsSaved?.(resData.sceneSettings ?? {});
              setIsDirty(false);
              setSaving(false);
              onSyncStatusChange?.('synced');
              setStatusMessage('Saved 3D view settings (2D geometry unchanged)');
              break;
            }
            if (resData.building) {
              lastLoadedSceneKeyRef.current = `${resData.building.projectId ?? projectId}_${resData.building.version ?? 0}_${resData.building.updatedAt ?? ''}`;
              last3dPatchedRevisionRef.current = resData.building.version ?? null;
              onBuildingUpdate?.(resData.building, '3d', {
                revision: resData.revision,
                canonicalHash: resData.canonicalHash,
                sceneSettings: resData.sceneSettings,
              });
            }
            setIsDirty(false);
            setSaving(false);
            onSyncStatusChange?.('synced');
            setStatusMessage('Saved & synced to 2D');
          } catch (err) {
            setSaving(false);
            setIsDirty(true);
            const msg = err instanceof Error ? err.message : String(err);
            onSyncStatusChange?.('error');
            setStatusMessage(`Failed to save: ${msg}`);
          }
          break;
        }

        case 'IFC_IMPORTED': {
          setIsDirty(true);
          setStatusMessage(`Imported ${message.fileName}`);
          break;
        }

        case 'STUDIO_ERROR': {
          setStatusMessage(`Studio error: ${message.message}`);
          setSaving(false);
          setIsRenderingPhoto(false);
          break;
        }

        case 'ROOM_BADGES_PROJECTION': {
          setRoomBadges(Array.isArray(message.badges) ? message.badges : []);
          break;
        }

        case 'SEMANTIC_QUERY_RESULT': {
          setSemanticResult(message.evaluation.queryType === 'clear' ? null : message.evaluation);
          break;
        }

        case 'WALKTHROUGH_TELEMETRY': {
          setWalkthroughTelemetry(message);
          if (!message.active) {
            setWalkthroughActive(false);
          }
          break;
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [projectId, loadSceneFromBackend, postToStudio, onBuildingUpdate, onSyncStatusChange]);

  const handleToggleLevelMode = (mode: 'solo' | 'stacked' | 'exploded') => {
    setLevelMode(mode);
    setWallMode(mode === 'solo' ? 'cutaway' : 'up');
    postToStudio({ type: 'SET_LEVEL_MODE', mode });
    if (mode === 'solo' && activeFloorId) {
      postToStudio({
        type: 'SELECT_LEVEL',
        levelId: `level_${activeFloorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
        isolate: true,
      });
    }
  };

  const handleSelectStoryFromRail = (floorId: string) => {
    setLevelMode('solo');
    setWallMode('cutaway');
    onActiveFloorChange?.(floorId);
    postToStudio({ type: 'SET_LEVEL_MODE', mode: 'solo' });
    postToStudio({
      type: 'SELECT_LEVEL',
      levelId: `level_${floorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      isolate: true,
    });
  };

  const handleToggleWallMode = (mode: 'cutaway' | 'up') => {
    setWallMode(mode);
    postToStudio({ type: 'SET_WALL_MODE', mode });
  };

  const handleToggleWalkthrough = () => {
    setWalkthroughActive((prev) => {
      const next = !prev;
      postToStudio({ type: 'SET_WALKTHROUGH_MODE', enabled: next });
      setStatusMessage(next ? 'Walk Inside Pro (Eye 1.65m · Drag Look + WASD)' : 'Synced');
      return next;
    });
  };

  const handleSelectIsolatedUnit = (nextUnitId: string | null) => {
    setIsolatedUnitId(nextUnitId);
    const shouldShowLabels = Boolean(nextUnitId);
    setShowRoomLabels(shouldShowLabels);
    postToStudio({ type: 'SET_ISOLATED_UNIT', unitId: nextUnitId });
    postToStudio({ type: 'SET_ROOM_LABELS_VISIBLE', visible: shouldShowLabels });
  };

  const handleToggleRoomLabels = () => {
    setShowRoomLabels((prev) => {
      const next = !prev;
      postToStudio({ type: 'SET_ROOM_LABELS_VISIBLE', visible: next });
      return next;
    });
  };

  const handleRunSemanticQuery = (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    if (!trimmed || trimmed.toLowerCase() === 'clear') {
      setSemanticQueryInput('');
      setSemanticResult(null);
      postToStudio({ type: 'CLEAR_SEMANTIC_QUERY' });
      return;
    }
    setSemanticQueryInput(trimmed);
    postToStudio({
      type: 'RUN_SEMANTIC_QUERY',
      query: trimmed,
      requestId: `sem_${Date.now()}`,
    });
  };

  const handleMiniMapJump = (room: Room) => {
    if (walkthroughActive) {
      postToStudio({
        type: 'WALKTHROUGH_JUMP_ROOM',
        roomId: room.id,
        zoneId: `zone_${room.id}`,
      });
    } else {
      setSelectedNode({
        id: `zone_${room.id}`,
        type: 'zone',
        data: { canonicalRoomId: room.id, name: room.name, type: room.type },
      });
    }
  };

  const handleBakeHqWalkthrough = async () => {
    if (isBakingHq) return;
    setIsBakingHq(true);
    setBakeStatusMsg('Checking Cycles Lightmap Baker...');
    try {
      let authToken = '';
      try {
        authToken = JSON.parse(localStorage.getItem('argon_auth_session') || '{}').token || '';
      } catch {
        authToken = '';
      }
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/walkthrough/bake-hq`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({ quality: 'studio-hq', levelId: activeFloorId }),
      });
      const data = (await res.json()) as any;
      setUltraGiEnabled(true);
      postToStudio({ type: 'SET_ULTRA_GI_MODE', enabled: true });
      setBakeStatusMsg(
        data?.message ||
          (data?.mode === 'blender-cycles'
            ? 'Blender Cycles bake started'
            : 'Real-Time Ultra GI Studio lighting activated'),
      );
    } catch {
      setUltraGiEnabled(true);
      postToStudio({ type: 'SET_ULTRA_GI_MODE', enabled: true });
      setBakeStatusMsg('Real-Time Ultra GI Studio activated');
    } finally {
      setIsBakingHq(false);
    }
  };

  const handleToggleMeasure = () => {
    setMeasureActive((prev) => {
      const next = !prev;
      postToStudio({ type: 'SET_MEASURE_MODE', enabled: next });
      return next;
    });
  };

  const handleToggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => {
      const next = !prev;
      try {
        if (next && typeof containerRef.current?.requestFullscreen === 'function' && !document.fullscreenElement) {
          containerRef.current.requestFullscreen().catch(() => {});
        } else if (!next && document.fullscreenElement) {
          document.exitFullscreen?.().catch(() => {});
        }
      } catch {
        // CSS fixed fallback still activates seamlessly
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, [isFullscreen]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        handleToggleWalkthrough();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        handleToggleMeasure();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === '/') {
        e.preventDefault();
        setSemanticBarExpanded(true);
        setTimeout(() => semanticInputRef.current?.focus(), 0);
      } else if (e.key === 'Escape') {
        if (walkthroughActive) {
          handleToggleWalkthrough();
        } else if (isFullscreen) {
          handleToggleFullscreen();
        } else if (isCustomizerOpen) {
          setIsCustomizerOpen(false);
          setSelectionAnchor(null);
        } else if (isThemesOpen) {
          setIsThemesOpen(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [walkthroughActive, isFullscreen, isCustomizerOpen, isThemesOpen, handleToggleFullscreen]);

  const handleSetLightingPreset = (preset: LightingPresetId) => {
    setLightingPreset(preset);
    postToStudio({ type: 'SET_LIGHTING_PRESET', preset });
  };

  const handleToggleHierarchyDrawer = () => {
    setIsHierarchyOpen((prev) => {
      const next = !prev;
      postToStudio({ type: 'TOGGLE_HIERARCHY_DRAWER', open: next });
      return next;
    });
  };

  useEffect(() => {
    walkthroughActiveRef.current = walkthroughActive;
  }, [walkthroughActive]);

  useEffect(() => {
    let alive = true;
    fetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (alive && data) setAiStatus(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const runAiPhotorealFromCapture = useCallback(
    async (dataUrl: string, mood: PhotorealMoodId) => {
      setIsRenderingAiPhotoreal(true);
      setAiPhotorealMeta({ error: null });
      try {
        const b64 = dataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        const sceneContext = walkthroughActiveRef.current
          ? walkthroughTelemetry?.currentRoomName || 'Walkthrough Interior'
          : activeFloor?.name || 'Residential Interior';
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/ai/photoreal-render`, {
          method: 'POST',
          credentials: 'include',
          headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            imageBase64: b64,
            mimeType: 'image/png',
            viewType: walkthroughActiveRef.current ? 'walkthrough' : 'interior',
            mood,
            sceneContext,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as any;
        if (!res.ok) {
          throw new Error(json?.error?.message || `AI Photoreal Render failed (${res.status})`);
        }
        setAiPhotorealAfterUrl(json.renderedDataUrl || null);
        setAiPhotorealMeta({
          model: json.model || 'gemini-nano-banana-2.1',
          latencyMs: json.latencyMs,
          caption: json.caption,
          error: null,
        });
      } catch (err) {
        setAiPhotorealMeta({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        setIsRenderingAiPhotoreal(false);
      }
    },
    [projectId, activeFloor?.name, walkthroughTelemetry?.currentRoomName],
  );

  const handleStartAiPhotorealRender = (moodOverride?: PhotorealMoodId) => {
    const mood = moodOverride ?? aiPhotorealMood;
    pendingAiMoodRef.current = mood;
    setAiPhotorealMood(mood);
    setAiPhotorealOpen(true);
    setAiPhotorealAfterUrl(null);
    setAiPhotorealMeta({ error: null });
    if (moodOverride && aiPhotorealBeforeUrl && !isCapturingForAi) {
      void runAiPhotorealFromCapture(aiPhotorealBeforeUrl, mood);
      return;
    }
    setAiPhotorealBeforeUrl(null);
    setIsCapturingForAi(true);
    postToStudio({
      type: 'CAPTURE_STUDIO_RENDER',
      requestId: `ai_photoreal_${Date.now()}`,
      width: 1280,
      height: 720,
    });
  };

  const handleApplyAiInteriorDesign = async (promptOverride?: string) => {
    const promptText = (promptOverride ?? aiInteriorPrompt).trim();
    if (!promptText || isApplyingAiInterior) return;
    setAiInteriorPrompt(promptText);
    setIsApplyingAiInterior(true);
    setAiInteriorSummary(null);
    try {
      const roomsPayload = (activeFloor?.rooms ?? [])
        .filter((r) => r && r.spaceUse !== 'VOID')
        .slice(0, 20)
        .map((r) => ({
          id: r.id,
          name: r.name,
          type: r.type,
          areaSqm: r.area ? Number((r.area / 1_000_000).toFixed(1)) : undefined,
        }));
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/ai/design-interior`, {
        method: 'POST',
        credentials: 'include',
        headers: authService.getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ prompt: promptText, rooms: roomsPayload }),
      });
      const data = (await res.json().catch(() => ({}))) as any;
      if (!res.ok) {
        throw new Error(data?.error?.message || `AI Design Interior failed (${res.status})`);
      }

      if (data.interiorTheme) {
        postToStudio({ type: 'SET_INTERIOR_THEME', themeId: data.interiorTheme });
      }
      if (data.lightingPreset) {
        setLightingPreset(data.lightingPreset);
        postToStudio({ type: 'SET_LIGHTING_PRESET', preset: data.lightingPreset });
      }
      if (Array.isArray(data.roomFinishes)) {
        for (const rf of data.roomFinishes) {
          postToStudio({
            type: 'BULK_CUSTOMIZE',
            scope: 'room_type',
            roomType: rf.roomTypeMatch,
            patch: { floorMaterial: rf.floorMaterial, wallMaterial: rf.wallMaterial },
          });
        }
      }
      if (data.doorOverrides) {
        postToStudio({
          type: 'BULK_CUSTOMIZE',
          scope: 'all_doors',
          patch: {
            ...(data.doorOverrides.styleId ? { doorStyle: data.doorOverrides.styleId } : {}),
            doorFinish: data.doorOverrides.finishId,
            doorHardware: data.doorOverrides.hardwareId,
          },
        });
      }
      if (data.windowOverrides) {
        postToStudio({
          type: 'BULK_CUSTOMIZE',
          scope: 'all_windows',
          patch: {
            ...(data.windowOverrides.styleId ? { windowStyle: data.windowOverrides.styleId } : {}),
            windowFrameFinish: data.windowOverrides.frameFinishId,
            windowGlassTint: data.windowOverrides.glassTintId,
          },
        });
      }
      if (data.furnitureUpgrades) {
        postToStudio({
          type: 'BULK_CUSTOMIZE',
          scope: 'all_similar_furniture',
          patch: { furnitureFinish: data.furnitureUpgrades.finishId },
        });
        if (data.furnitureUpgrades.sofaStyleId) {
          postToStudio({
            type: 'BULK_CUSTOMIZE',
            scope: 'all_similar_furniture',
            roomType: 'sofa',
            patch: { styleId: data.furnitureUpgrades.sofaStyleId, furnitureFinish: data.furnitureUpgrades.finishId },
          });
        }
      }

      setIsDirty(true);
      setAiInteriorSummary({
        summary: data.summary || 'Applied AI Interior design scheme live to 3D Studio.',
        rationale: data.designRationale || '',
        model: data.model || 'gemini-4-hydrogen',
      });
      setIsAiInteriorOpen(false);
    } catch (err) {
      setAiInteriorSummary({
        summary: 'AI Design unavailable',
        rationale: '',
        model: 'gemini-4-hydrogen',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsApplyingAiInterior(false);
    }
  };

  const handleCaptureStudioRender = () => {
    setRenderModalOpen(true);
    setIsRenderingPhoto(true);
    setRenderedPhoto((prev) => ({ ...prev, error: null }));
    postToStudio({
      type: 'CAPTURE_STUDIO_RENDER',
      requestId: `render_${Date.now()}`,
      width: 1920,
      height: 1080,
    });
  };

  // Customization handlers (live <50ms 3D update + canonical state sync)
  const handleUpdateDoor = (doorId: string, updates: Partial<Door>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      doors: floor.doors.map((d) => (d.id === doorId ? { ...d, ...updates } : d)),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);

    const pascalDoorId =
      selectedNode?.type === 'door' && selectedNode.id
        ? selectedNode.id
        : `door_${doorId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({
      type: 'APPLY_CUSTOMIZATION',
      nodeId: pascalDoorId,
      nodeType: 'door',
      patch: updates as Record<string, unknown>,
    });
  };

  const handleUpdateWindow = (winId: string, updates: Partial<Window>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      windows: floor.windows.map((w) => (w.id === winId ? { ...w, ...updates } : w)),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);

    const pascalWinId =
      selectedNode?.type === 'window' && selectedNode.id
        ? selectedNode.id
        : `window_${winId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({
      type: 'APPLY_CUSTOMIZATION',
      nodeId: pascalWinId,
      nodeType: 'window',
      patch: updates as Record<string, unknown>,
    });
  };

  const handleUpdateRoom = (roomId: string, updates: Partial<Room>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      rooms: floor.rooms.map((r) => (r.id === roomId ? { ...r, ...updates } : r)),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);

    const pascalZoneId =
      selectedNode?.type === 'zone' && selectedNode.id
        ? selectedNode.id
        : `zone_${roomId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({
      type: 'APPLY_CUSTOMIZATION',
      nodeId: pascalZoneId,
      nodeType: 'room',
      patch: updates as Record<string, unknown>,
    });
  };

  const handleUpdateFurniture = (itemId: string, updates: Partial<CanonicalFurnitureItem>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      furniture: floor.furniture?.map((f) => (f.id === itemId ? { ...f, ...updates } : f)) ?? [],
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);

    const pascalItemId =
      selectedNode?.type === 'item' && selectedNode.id
        ? selectedNode.id
        : `item_${itemId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({
      type: 'APPLY_CUSTOMIZATION',
      nodeId: pascalItemId,
      nodeType: 'item',
      patch: updates as Record<string, unknown>,
    });
  };

  const handleBulkApplyDoors = (updates: Partial<Door>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      doors: floor.doors.map((d) => ({ ...d, ...updates })),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);
    postToStudio({
      type: 'BULK_CUSTOMIZE',
      scope: 'all_doors',
      patch: {
        ...(updates.style ? { doorStyle: updates.style } : {}),
        ...(updates.doorFinish ? { doorFinish: updates.doorFinish } : {}),
        ...(updates.doorHardware ? { doorHardware: updates.doorHardware } : {}),
      },
    });
    setStatusMessage('Applied style to all doors');
  };

  const handleBulkApplyWindows = (updates: Partial<Window>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      windows: floor.windows.map((w) => ({ ...w, ...updates })),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);
    postToStudio({
      type: 'BULK_CUSTOMIZE',
      scope: 'all_windows',
      patch: {
        ...(updates.style ? { windowStyle: updates.style } : {}),
        ...(updates.windowFrameFinish ? { windowFrameFinish: updates.windowFrameFinish } : {}),
        ...(updates.windowGlassTint ? { windowGlassTint: updates.windowGlassTint } : {}),
        ...(updates.windowMullions !== undefined ? { windowMullions: updates.windowMullions } : {}),
      },
    });
    setStatusMessage('Applied style to all windows');
  };

  const handleBulkApplyRoomType = (roomType: string, updates: Partial<Room>) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      rooms: floor.rooms.map((r) =>
        String(r.type).toLowerCase() === roomType.toLowerCase() ? { ...r, ...updates } : r,
      ),
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);
    postToStudio({
      type: 'BULK_CUSTOMIZE',
      scope: 'room_type',
      roomType,
      patch: updates as Record<string, unknown>,
    });
    setStatusMessage(`Applied finishes to all ${roomType.replace(/_/g, ' ')}s`);
  };

  const handleNudgeElement = (nodeId: string, dxM: number, dzM: number) => {
    if (!nodeId) return;
    setIsDirty(true);
    postToStudio({ type: 'NUDGE_NODE', nodeId, dxM, dzM });
    setStatusMessage('Moved 10 cm');
  };

  const handleMoveWall = (wallId: string, dxMm: number, dyMm: number) => {
    if (!building) return;
    const floor = building.floors.find((f) => f.id === activeFloorId) ?? building.floors[0];
    const wall = floor?.walls.find((w) => w.id === wallId);
    if (!wall) return;
    const baseStart =
      selectedNode?.data?.metadata?.canonicalWallId === wallId && selectedNode?.data?.startPoint
        ? selectedNode.data.startPoint
        : wall.startPoint;
    const baseEnd =
      selectedNode?.data?.metadata?.canonicalWallId === wallId && selectedNode?.data?.endPoint
        ? selectedNode.data.endPoint
        : wall.endPoint;
    const nextStart = {
      x: Math.round(baseStart.x + dxMm),
      y: Math.round(baseStart.y + dyMm),
    };
    const nextEnd = {
      x: Math.round(baseEnd.x + dxMm),
      y: Math.round(baseEnd.y + dyMm),
    };
    const sanitizedWallId = wall.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const pascalId = sanitizedWallId.startsWith('wall_') ? sanitizedWallId : `wall_${sanitizedWallId}`;
    ensure3dIdempotencyKey();
    setIsDirty(true);
    setSelectedNode({
      id: pascalId,
      type: 'wall',
      data: {
        id: pascalId,
        type: 'wall',
        name: wall.id,
        startPoint: nextStart,
        endPoint: nextEnd,
        metadata: { canonicalWallId: wall.id, canonicalId: wall.id, thickness: wall.thickness },
      },
    });
    postToStudio({
      type: 'UPDATE_NODE',
      nodeId: pascalId,
      deferAutosave: true,
      patch: {
        start: [nextStart.x / 1000, nextStart.y / 1000],
        end: [nextEnd.x / 1000, nextEnd.y / 1000],
        metadata: { canonicalId: wall.id },
      },
    });
    setStatusMessage(`Shifted ${wall.id} by (${dxMm}, ${dyMm}) mm — click Save 3D Edits to commit`);
  };

  const handleBulkApplyFurniture = (kindFilter: string, updates: Partial<CanonicalFurnitureItem>) => {
    if (!building) return;
    const norm = kindFilter.toLowerCase();
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      furniture:
        floor.furniture?.map((f) => {
          const hay = `${f.kind || ''} ${f.styleId || ''} ${f.label || ''}`.toLowerCase();
          return !norm || hay.includes(norm) ? { ...f, ...updates } : f;
        }) ?? [],
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);
    postToStudio({
      type: 'BULK_CUSTOMIZE',
      scope: 'all_similar_furniture',
      roomType: kindFilter,
      patch: updates as Record<string, unknown>,
    });
    setStatusMessage(`Applied style to similar ${kindFilter} items`);
  };

  const handleAutoOptimizeInterior = async () => {
    if (!building || isOptimizingInterior) return;
    preOptimizeBuildingRef.current = building;
    setIsOptimizingInterior(true);
    onSyncStatusChange?.('syncing');
    setStatusMessage('Optimizing interior zoning & circulation...');
    try {
      const baseRevision = expectedBaseRevisionRef.current ?? building?.version;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/interior/auto-optimize`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building, floorId: activeFloorId, expectedBaseRevision: baseRevision }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 409) {
          onSyncStatusChange?.('conflict');
          onRevisionConflict?.(errData);
        }
        throw new Error(errData?.error?.message || `Optimization failed (${res.status})`);
      }
      const data = (await res.json()) as any;
      if (data.building && data.scene) {
        const nextBldg = data.building as Building;
        lastLoadedSceneKeyRef.current = `${nextBldg.projectId ?? projectId}_${nextBldg.version ?? 0}_${nextBldg.updatedAt ?? ''}`;
        last3dPatchedRevisionRef.current = nextBldg.version ?? null;
        onBuildingUpdate?.(nextBldg, '3d', {
          revision: data.revision ?? nextBldg.version,
          canonicalHash: data.canonicalHash,
        });
        const activeLevelId = activeFloorIdRef.current
          ? `level_${activeFloorIdRef.current.replace(/[^a-zA-Z0-9_-]/g, '_')}`
          : undefined;
        postToStudio({
          type: 'LOAD_SCENE',
          projectId,
          scene: data.scene,
          activeLevelId,
          revision: nextBldg.version ?? 1,
          forceSync: true,
        });
        setOptimizeScorecard({
          metricsBefore: data.metricsBefore,
          metricsAfter: data.metricsAfter,
          itemsAligned: Number(data.itemsAligned ?? 0),
          roomsOptimized: Number(data.roomsOptimized ?? 0),
          summary: String(data.summary ?? 'Interior optimized'),
        });
        setIsDirty(false);
        onSyncStatusChange?.('synced');
        setStatusMessage('Interior auto-optimized & synced');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onSyncStatusChange?.('error');
      setStatusMessage(`Auto-optimize failed: ${msg}`);
    } finally {
      setIsOptimizingInterior(false);
    }
  };

  const handleUndoAutoOptimize = async () => {
    const prevBldg = preOptimizeBuildingRef.current;
    if (!prevBldg) return;
    setIsOptimizingInterior(true);
    try {
      const baseRevision = expectedBaseRevisionRef.current ?? building?.version;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/sync-from-2d`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building: prevBldg, expectedBaseRevision: baseRevision }),
      });
      if (res.status === 409) {
        const errData = await res.json().catch(() => ({}));
        onSyncStatusChange?.('conflict');
        onRevisionConflict?.(errData);
      } else if (res.ok) {
        const data = (await res.json()) as any;
        const nextBldg = (data.building as Building | undefined) ?? prevBldg;
        lastLoadedSceneKeyRef.current = `${nextBldg.projectId ?? projectId}_${nextBldg.version ?? 0}_${nextBldg.updatedAt ?? ''}`;
        last3dPatchedRevisionRef.current = nextBldg.version ?? null;
        onBuildingUpdate?.(nextBldg, '3d', {
          revision: data.revision ?? nextBldg.version,
          canonicalHash: data.canonicalHash,
        });
        if (data.scene) {
          postToStudio({
            type: 'LOAD_SCENE',
            projectId,
            scene: data.scene,
            forceSync: true,
          });
        }
        setOptimizeScorecard(null);
        setIsDirty(false);
        setStatusMessage('Restored pre-optimization layout');
      }
    } finally {
      setIsOptimizingInterior(false);
    }
  };

  const handleApplyTheme = (themeId: InteriorThemeId) => {
    if (!building) return;
    const updatedBuilding: Building = {
      ...building,
      metadata: {
        ...building.metadata,
        interiorTheme: themeId,
      },
    };
    onBuildingUpdate?.(updatedBuilding);
    setIsDirty(true);
    postToStudio({ type: 'SET_INTERIOR_THEME', themeId });
    setStatusMessage(`Applied theme: ${themeId.replace(/_/g, ' ')}`);
  };

  const handleDuplicateElement = (elementId: string, elementType: string) => {
    if (elementType !== 'item') return;
    const pascalId = `item_${elementId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({ type: 'DUPLICATE_NODE', nodeId: pascalId });
    setIsDirty(true);
    setStatusMessage('Duplicated 3D item');
  };

  const handleDeleteElement = (elementId: string, elementType: string) => {
    if (!building) return;
    const updatedFloors = building.floors.map((floor) => ({
      ...floor,
      doors: elementType === 'door' ? floor.doors.filter((d) => d.id !== elementId) : floor.doors,
      windows: elementType === 'window' ? floor.windows.filter((w) => w.id !== elementId) : floor.windows,
      furniture: elementType === 'item' ? floor.furniture?.filter((f) => f.id !== elementId) : floor.furniture,
    }));
    onBuildingUpdate?.({ ...building, floors: updatedFloors });
    setIsDirty(true);
    const pascalId = `${elementType}_${elementId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    postToStudio({ type: 'DELETE_NODE', nodeId: pascalId });
    setSelectedNode(null);
  };

  const handleSave = () => {
    pendingSaveModeRef.current = 'manual';
    setSaving(true);
    setStatusMessage('Saving 3D edits...');
    const requestId = `save_${Date.now()}`;
    postToStudio({ type: 'REQUEST_SAVE', requestId });
  };

  const handleSaveSceneSettings = () => {
    pendingSaveModeRef.current = 'scene_settings';
    setSaving(true);
    setStatusMessage('Saving 3D view settings...');
    const requestId = `save_settings_${Date.now()}`;
    postToStudio({ type: 'REQUEST_SAVE', requestId });
  };

  const handleReset = () => {
    setIsResetConfirmOpen(true);
  };

  const executeReset = async () => {
    setIsResetConfirmOpen(false);
    setResetting(true);
    setStatusMessage('Resetting from 2D plan...');
    try {
      const baseRevision = expectedBaseRevisionRef.current ?? building?.version;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/pascal-scene/reset`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ building, expectedBaseRevision: baseRevision }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 409) {
          onSyncStatusChange?.('conflict');
          onRevisionConflict?.(errData);
        }
        throw new Error(errData?.error?.message || `Reset failed (${res.status})`);
      }
      const data = (await res.json()) as any;
      if (data.scene) {
        postToStudio({
          type: 'LOAD_SCENE',
          projectId,
          scene: data.scene,
          forceSync: true,
        });
        setIsDirty(false);
        setStatusMessage('Reset from 2D');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusMessage(`Reset error: ${msg}`);
    } finally {
      setResetting(false);
    }
  };

  const handleIfcFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      postToStudio({ type: 'IMPORT_IFC_BUFFER', fileName: file.name, buffer });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyAiEditPrompt = async (promptText: string): Promise<{ appliedCount: number }> => {
    setAiEditing3d(true);
    try {
      const baseRevision = expectedBaseRevisionRef.current ?? building?.version;
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/ai-edit/3d`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: promptText.trim(), expectedBaseRevision: baseRevision }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (res.status === 409) {
          onSyncStatusChange?.('conflict');
          onRevisionConflict?.(errData);
        }
        throw new Error(errData?.error?.message || `AI 3D edit failed (${res.status})`);
      }
      const data = await res.json();
      if (data.status === 'applied') {
        if (data.building) {
          onBuildingUpdate?.(data.building as Building, '3d', {
            revision: data.revision ?? data.building.version,
            canonicalHash: data.canonicalHash,
          });
        }
        postToStudio({
          type: 'LOAD_SCENE',
          projectId,
          scene: data.scene,
          revision: data.revision ?? data.building?.version ?? 1,
          forceSync: true,
        });
        setIsDirty(false);
        onSyncStatusChange?.('synced');
        return { appliedCount: data.appliedOperations?.length || 1 };
      }
      throw new Error(data.refusals?.join('; ') || data.error || '3D edit could not be applied');
    } finally {
      setAiEditing3d(false);
    }
  };

  const handlePlaceCatalogItem = async (item: CatalogPlacementItem) => {
    if (!building) return;
    const activeFloor = building.floors.find((f) => f.id === activeFloorId) ?? building.floors[0];
    if (!activeFloor) return;
    if (item.type === 'interior') {
      const targetRoomId =
        selectedNode?.type === 'zone'
          ? selectedNode.data?.metadata?.canonicalRoomId ?? selectedNode.id.replace(/^zone_/, '')
          : activeFloor.rooms[0]?.id;
      const targetRoom = activeFloor.rooms.find((r) => r.id === targetRoomId) ?? activeFloor.rooms[0];
      const cx = targetRoom ? targetRoom.x + targetRoom.width / 2 : 5000;
      const cy = targetRoom ? targetRoom.y + targetRoom.height / 2 : 5000;
      const w = item.defaultWidthMm;
      const d = item.defaultDepthMm ?? 800;
      const newFurniture: CanonicalFurnitureItem = {
        id: `furn_${item.kind ?? item.id}_${Date.now().toString(36)}`,
        type: 'table',
        roomId: targetRoom?.id ?? 'room_1',
        floorId: activeFloor.id,
        category: (item.categoryType ?? 'furniture') as any,
        kind: item.kind ?? item.id,
        label: item.name,
        mountType: item.mountType ?? 'floor',
        xMm: Math.round(cx - w / 2),
        yMm: Math.round(cy - d / 2),
        widthMm: w,
        depthMm: d,
        heightMm: item.defaultHeightMm ?? 800,
        elevationMm: item.mountType === 'ceiling' ? 2600 : 0,
        rotationDeg: 0,
        layer: 'A-FURN',
      };
      const updatedFloors = building.floors.map((f) =>
        f.id === activeFloor.id ? { ...f, furniture: [...(f.furniture ?? []), newFurniture] } : f,
      );
      onBuildingUpdate?.({ ...building, floors: updatedFloors });
      postToStudio({
        type: 'PLACE_ELEMENT',
        elementType: 'item',
        roomId: targetRoom?.id,
        item: {
          kind: newFurniture.kind,
          name: newFurniture.label,
          category: newFurniture.category,
          mountType: newFurniture.mountType,
          widthMm: newFurniture.widthMm,
          depthMm: newFurniture.depthMm,
          heightMm: newFurniture.heightMm,
        },
      });
      setIsCatalogOpen(false);
      setIsDirty(true);
      setStatusMessage(`Placed ${item.name}`);
    }
  };

  const sortedFloorsDesc = useMemo(() => {
    return [...(building?.floors ?? [])].sort((a, b) => b.level - a.level);
  }, [building?.floors]);

  return (
    <div
      ref={containerRef}
      data-testid="3d-studio-root"
      className={`${
        isFullscreen ? 'fixed inset-0 z-50' : 'relative w-full h-full'
      } pascal-viewport bg-[#0B0F17] text-[#F8FAFC] overflow-hidden select-none`}
    >
      {/* Hidden IFC Upload input */}
      <input type="file" ref={fileInputRef} onChange={handleIfcFileSelect} accept=".ifc" className="hidden" />

      {/* 100% Full-Bleed 3D WebGL / PBR / N8AO Viewport */}
      <iframe
        ref={iframeRef}
        src="/pascal-studio/"
        title="Pascal 3D Studio"
        className="w-full h-full border-0 block"
        style={{ width: '100%', height: '100%', border: 0 }}
        allow="accelerometer; camera; encrypted-media; gyroscope; microphone; fullscreen"
        onLoad={() => postToStudio({ type: 'PING' })}
      />

      {/* Stage U Floating Selection Dimension Pill */}
      {selectionAnchor?.visible && selectedNode && (
        <div
          data-testid="3d-selection-dimension-pill"
          className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full px-2.5 py-1 rounded-full bg-[#2563EB] text-white text-[11px] font-semibold shadow-lg border border-white/25 whitespace-nowrap"
          style={{
            left: `${Math.max(96, Math.min((containerRef.current?.clientWidth ?? 1280) - (isCustomizerOpen ? 360 : 96), selectionAnchor.screenX))}px`,
            top: `${Math.max(66, Math.min((containerRef.current?.clientHeight ?? 720) - 90, selectionAnchor.screenY))}px`,
          }}
        >
          {selectionAnchor.label || String(selectedNode.data?.name || selectedNode.data?.metadata?.kind || selectedNode.type)}
          {selectionAnchor.dimensionsText ? ` · ${selectionAnchor.dimensionsText}` : ''}
        </div>
      )}

      {/* Stage U Ergonomics Scorecard Toast */}
      {optimizeScorecard && (
        <div
          data-testid="3d-ergonomics-scorecard"
          className="absolute top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-3 rounded-2xl bg-[#111827]/95 border border-emerald-400/50 text-[#F8FAFC] shadow-2xl backdrop-blur-xl flex items-center gap-4 text-xs"
        >
          <div>
            <div className="flex items-center gap-2 font-bold text-emerald-300">
              <Wand2 className="w-3.5 h-3.5" />
              <span>Interior Auto-Optimized</span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 font-mono text-[11px]">
                {optimizeScorecard.metricsBefore.score} → {optimizeScorecard.metricsAfter.score}/100
              </span>
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5 flex items-center gap-3">
              <span>Door Clashes: <b>{optimizeScorecard.metricsAfter.doorClashes}</b></span>
              <span>Overlaps: <b>{optimizeScorecard.metricsAfter.furnitureOverlapCount}</b></span>
              <span>Aligned: <b>{optimizeScorecard.itemsAligned} items</b></span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="3d-optimize-undo-btn"
              onClick={handleUndoAutoOptimize}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-semibold transition cursor-pointer"
            >
              Undo
            </button>
            <button
              type="button"
              data-testid="3d-optimize-save-btn"
              onClick={handleSave}
              className="px-2.5 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold transition cursor-pointer"
            >
              Save 2D & 3D
            </button>
            <button
              type="button"
              onClick={() => setOptimizeScorecard(null)}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
              aria-label="Close scorecard"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Live 3D Hover Tooltip */}
      {hoverInfo && (
        <div
          data-testid="3d-hover-tooltip"
          className="pointer-events-none absolute z-40 px-2.5 py-1.5 rounded-lg bg-[#1B1F24]/95 border border-amber-400/50 text-[#F8FAFC] shadow-xl backdrop-blur-md text-[11px]"
          style={{
            left: `clamp(0px, ${hoverInfo.x + 14}px, 100% - 240px)`,
            top: `clamp(0px, ${hoverInfo.y + 14}px, 100% - 48px)`,
          }}
        >
          <div className="font-semibold text-amber-300 leading-tight">{hoverInfo.label}</div>
          {hoverInfo.summary && <div className="text-[10px] text-slate-300">{hoverInfo.summary}</div>}
        </div>
      )}

      {/* Slim Floating Top HUD — Left Controls */}
      {!walkthroughActive && (
        <div
          data-testid="3d-top-hud-left"
          className="absolute top-3 left-3 z-30 flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-[#1B1F24]/90 border border-white/15 backdrop-blur-md shadow-xl text-[11px]"
        >
        <button
          type="button"
          data-testid="3d-hierarchy-drawer-toggle"
          onClick={handleToggleHierarchyDrawer}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
            isHierarchyOpen
              ? 'bg-sky-600 text-white'
              : 'hover:bg-white/10 text-slate-200'
          }`}
          title="Toggle Pascal Project Layers & Hierarchy"
        >
          <Layers className="w-3.5 h-3.5 text-sky-400" />
          <span>Layers & Scene</span>
        </button>

        <button
          type="button"
          data-testid="3d-themes-btn"
          onClick={() => {
            setIsThemesOpen((p) => !p);
            setIsCustomizerOpen(false);
          }}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
            isThemesOpen ? 'bg-amber-500 text-slate-950 font-semibold' : 'hover:bg-white/10 text-slate-200'
          }`}
          title="1-Click Curated Interior Style Themes"
        >
          <Palette className="w-3.5 h-3.5 text-amber-400" />
          <span>Interior Themes</span>
        </button>

        <button
          type="button"
          data-testid="3d-catalog-btn"
          onClick={() => {
            setIsCatalogOpen(true);
            requestThumbnails('door');
            requestThumbnails('window');
            requestThumbnails('sofa');
            requestThumbnails('table');
          }}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg hover:bg-white/10 text-slate-200 font-medium transition cursor-pointer"
          title="Place 3D Furniture & Elements"
        >
          <Boxes className="w-3.5 h-3.5 text-emerald-400" />
          <span>Elements</span>
        </button>

        <button
          type="button"
          data-testid="3d-ai-interior-btn"
          onClick={() => setIsAiInteriorOpen((p) => !p)}
          disabled={!studioReady}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-50 ${
            isAiInteriorOpen
              ? 'bg-amber-500 text-slate-950'
              : 'bg-gradient-to-r from-indigo-600 to-sky-600 hover:from-indigo-500 hover:to-sky-500 text-white'
          }`}
          title="Gemini 4 Hydrogen AI Interior Designer Copilot"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>AI Design Interior</span>
        </button>

        <button
          type="button"
          data-testid="pascal-ai-3d-btn"
          onClick={() => setIsAiDrawerOpen(true)}
          disabled={!studioReady}
          className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-50 text-white font-medium transition cursor-pointer"
          title="AI 3D Edit"
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-300" />
          <span>AI 3D Edit</span>
        </button>

        <button
          type="button"
          data-testid="3d-auto-optimize-interior-btn"
          onClick={handleAutoOptimizeInterior}
          disabled={!studioReady || isOptimizingInterior}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold transition cursor-pointer whitespace-nowrap"
          title="1-Click Parametric Interior & Open-Kitchen Optimizer"
        >
          {isOptimizingInterior ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
          <span>Auto-Optimize Interior</span>
        </button>

        <button
          type="button"
          data-testid="3d-toggle-site-context"
          aria-pressed={showSiteContext}
          onClick={() => {
            const next = !showSiteContext;
            setShowSiteContext(next);
            postToStudio({ type: 'SET_SITE_CONTEXT_VISIBLE', visible: next });
          }}
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition cursor-pointer whitespace-nowrap ${
            showSiteContext
              ? 'bg-sky-500/25 border-sky-400 text-sky-200 font-semibold'
              : 'bg-white/5 border-white/15 hover:bg-white/10 text-slate-300'
          }`}
          title="Show/Hide Society Amenities, Pool, Garden & Basement/Hydraulic Parking"
        >
          <span>Site &amp; Society</span>
        </button>

        <div
          data-testid="3d-sync-pill"
          className="hidden sm:flex items-center gap-1.5 pl-2 ml-0.5 border-l border-white/15 text-[10px] text-slate-300"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              isDirty ? 'bg-amber-400 animate-pulse' : 'bg-emerald-400'
            }`}
          />
          <span>{isDirty ? 'Unsaved 3D edits' : statusMessage || 'Synced'}</span>
        </div>
      </div>
      )}

      {/* Stage X AI Design Interior Popover */}
      {!walkthroughActive && isAiInteriorOpen && (
        <div
          data-testid="3d-ai-interior-panel"
          className="absolute top-[52px] left-3 z-40 w-[min(430px,calc(100vw-24px))] rounded-2xl border border-indigo-400/35 bg-[#12161E]/95 backdrop-blur-xl p-3.5 shadow-2xl text-xs text-slate-100 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>AI Interior Designer Copilot</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 text-indigo-200 text-[9px] font-mono">
                gemini-4-hydrogen
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsAiInteriorOpen(false)}
              className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {[
              'Warm Indian Luxury Penthouse',
              'Japandi Minimalist Oak',
              'Modern Dark Marble & Brass',
              'Bright Coastal Resort',
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                data-testid={`ai-interior-preset-${preset.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                onClick={() => void handleApplyAiInteriorDesign(preset)}
                disabled={isApplyingAiInterior}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-indigo-500/35 border border-white/10 text-[10px] text-slate-200 cursor-pointer disabled:opacity-50"
              >
                {preset}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              data-testid="ai-interior-prompt-input"
              value={aiInteriorPrompt}
              onChange={(e) => setAiInteriorPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleApplyAiInteriorDesign();
              }}
              placeholder="Describe theme, finishes, doors, furniture mood..."
              className="flex-1 bg-slate-900 border border-white/15 rounded-xl px-2.5 py-1.5 text-[11px] text-white outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              data-testid="ai-interior-apply-btn"
              onClick={() => void handleApplyAiInteriorDesign()}
              disabled={isApplyingAiInterior || !aiInteriorPrompt.trim()}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-[11px] cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {isApplyingAiInterior ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
              <span>Apply Live</span>
            </button>
          </div>
        </div>
      )}

      {/* Stage Y Dismissible AI Interior Toast Banner (always visible after Apply Live, even when drawer collapses) */}
      {!walkthroughActive && aiInteriorSummary && (
        <div
          data-testid="ai-interior-result-banner"
          className={`absolute top-[52px] left-3 z-40 w-[min(430px,calc(100vw-24px))] p-2.5 rounded-2xl border backdrop-blur-xl shadow-2xl text-[11px] space-y-1 ${
            aiInteriorSummary.error
              ? 'bg-rose-950/90 border-rose-400/45 text-rose-100'
              : 'bg-emerald-950/90 border-emerald-400/45 text-emerald-100'
          }`}
          style={{ marginTop: isAiInteriorOpen ? '154px' : '0px' }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold">
              {aiInteriorSummary.error ? aiInteriorSummary.error : aiInteriorSummary.summary}
            </div>
            <button
              type="button"
              onClick={() => setAiInteriorSummary(null)}
              className="p-0.5 rounded hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
              aria-label="Dismiss AI Interior banner"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {aiInteriorSummary.rationale && (
            <div className="text-[10px] text-slate-200 leading-relaxed">{aiInteriorSummary.rationale}</div>
          )}
        </div>
      )}

      {/* Stage W2 Floating Room Callout Badges (pointer-events-none so canvas picking never blocks) */}
      {!walkthroughActive && showRoomLabels && roomBadges.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
          {roomBadges
            .filter((b) => b.visible)
            .map((b) => (
              <div
                key={b.zoneId}
                data-testid="3d-room-callout-badge"
                className="absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-full bg-slate-900/85 border border-white/25 backdrop-blur-sm text-[10px] font-medium text-white shadow-md whitespace-nowrap"
                style={{ left: `${b.screenX}px`, top: `${b.screenY}px` }}
              >
                <span>{b.name}</span>
                <span className="ml-1 text-sky-300">{b.areaSqm} m²</span>
              </div>
            ))}
        </div>
      )}

      {/* Stage W2 Compact Unit Showcase, Labels & Semantic Building Query Bar */}
      {!walkthroughActive && (
        <div
          data-testid="3d-semantic-query-bar"
          className="absolute top-[52px] left-3 z-20 flex flex-col gap-1 max-w-[min(560px,calc(100vw-24px))]"
        >
          <div className="flex flex-wrap items-center gap-1.5 px-2 py-1 rounded-xl bg-[#1B1F24]/90 border border-white/15 backdrop-blur-md shadow-xl text-[11px]">
            {/* Unit Isolation Showcase Selector */}
            <div className="flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-amber-400" />
              <select
                data-testid="3d-unit-selector"
                value={isolatedUnitId ?? ''}
                onChange={(e) => handleSelectIsolatedUnit(e.target.value || null)}
                className="bg-slate-900/90 border border-white/15 rounded-lg px-2 py-0.5 text-[11px] text-slate-100 outline-none cursor-pointer"
                title="Isolate & Frame Apartment Unit Showcase"
              >
                <option value="">All Units ({Math.max(1, availableUnits.length)})</option>
                {availableUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label} ({u.areaSqm.toFixed(0)} m²)
                  </option>
                ))}
              </select>
            </div>

            {/* Room Callout Labels Toggle */}
            <button
              type="button"
              data-testid="3d-toggle-room-labels"
              onClick={handleToggleRoomLabels}
              className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border transition cursor-pointer ${
                showRoomLabels
                  ? 'bg-sky-500/25 border-sky-400 text-sky-200 font-semibold'
                  : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
              }`}
              title="Toggle Floating Room Callouts"
            >
              <Tag className="w-3 h-3" />
              <span>Labels</span>
            </button>

            {/* Semantic Query Input (shortcut '/') */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleRunSemanticQuery(semanticQueryInput);
              }}
              className="flex items-center gap-1 bg-black/35 border border-white/15 rounded-lg px-2 py-0.5"
            >
              <Search className="w-3 h-3 text-sky-400 shrink-0" />
              <input
                ref={semanticInputRef}
                type="text"
                data-testid="3d-semantic-query-input"
                value={semanticQueryInput}
                onChange={(e) => setSemanticQueryInput(e.target.value)}
                placeholder="Ask 3D Twin (/)..."
                className="bg-transparent text-[11px] text-slate-100 placeholder:text-slate-400 outline-none w-32 sm:w-36"
              />
              {semanticResult && (
                <button
                  type="button"
                  data-testid="3d-semantic-query-clear"
                  onClick={() => handleRunSemanticQuery('clear')}
                  className="text-slate-300 hover:text-white px-1 cursor-pointer"
                  title="Clear Semantic Overlay"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </form>

            <button
              type="button"
              data-testid="3d-semantic-chips-toggle"
              onClick={() => setSemanticBarExpanded((p) => !p)}
              className="px-1.5 py-0.5 rounded-md bg-white/5 hover:bg-white/10 text-[10px] text-slate-300 cursor-pointer"
            >
              {semanticBarExpanded ? 'Hide' : 'Queries'}
            </button>

            {semanticResult && (
              <span
                data-testid="3d-semantic-telemetry"
                className="px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/40 text-sky-200 text-[10px] font-medium truncate max-w-[230px]"
                title={semanticResult.summary}
              >
                {semanticResult.summary}
              </span>
            )}
          </div>

          {semanticBarExpanded && (
            <div className="flex flex-wrap items-center gap-1 px-2 py-1 rounded-xl bg-[#1B1F24]/85 border border-white/10 backdrop-blur-md shadow-lg text-[10px]">
              {[
                { id: 'south-windows', label: 'South Windows', query: 'Show South Windows' },
                { id: 'kitchen-lights', label: 'Kitchen Lights', query: 'Toggle Kitchen Lights' },
                { id: 'hvac', label: 'HVAC', query: 'Show HVAC System' },
                { id: 'plumbing', label: 'Plumbing', query: 'Show Plumbing Wet Zones' },
                { id: 'wifi', label: 'Wi-Fi Map', query: 'Show Wi-Fi Coverage' },
                { id: 'sunlight', label: 'Sunlight', query: 'Show Sunlight & Solar Gain' },
              ].map((chip) => {
                const isActive =
                  semanticResult &&
                  semanticQueryInput.toLowerCase() === chip.query.toLowerCase();
                return (
                  <button
                    key={chip.id}
                    type="button"
                    data-testid={`semantic-chip-${chip.id}`}
                    onClick={() => handleRunSemanticQuery(chip.query)}
                    className={`px-2 py-0.5 rounded-md border transition cursor-pointer whitespace-nowrap ${
                      isActive
                        ? 'bg-sky-500 text-slate-950 border-sky-400 font-semibold'
                        : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/15'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Stage W2 Bottom-Left 2D Interactive Floor Mini-Map */}
      {!walkthroughActive && activeFloor && (
        <div className="absolute bottom-[68px] left-3 z-20 pointer-events-none hidden sm:block">
          <FloorMiniMap2D
            floor={activeFloor}
            isolatedUnitId={isolatedUnitId}
            activeRoomId={selectedNode?.data?.canonicalRoomId ?? selectedNode?.id ?? null}
            walkthroughActive={false}
            onJumpToRoom={handleMiniMapJump}
          />
        </div>
      )}

      {/* Stage W2 Pro First-Person Walkthrough HUD */}
      {walkthroughActive && (
        <div data-testid="walkthrough-pro-hud" className="pointer-events-none absolute inset-0 z-40">
          <div className="pointer-events-none absolute top-3 inset-x-3 flex flex-col items-end gap-1.5">
            <div className="pointer-events-auto w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-[#11161D]/95 border border-white/15 backdrop-blur-md shadow-2xl text-[11px] text-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold">
                  {walkthroughTelemetry?.currentRoomName || 'Living Room'}
                </span>
                <span className="px-2 py-1 rounded-lg bg-white/10 text-sky-200 font-mono text-[10px]">
                  Eye {(walkthroughTelemetry?.eyeHeightM ?? 1.65).toFixed(2)}m · Ceil {(walkthroughTelemetry?.ceilingHeightM ?? 3.0).toFixed(1)}m
                </span>
                <div className="flex items-center gap-1">
                  {walkthroughJumpRooms.map((rm) => {
                    const slug = (rm.name || rm.type || 'room').toLowerCase().replace(/[^a-z0-9]+/g, '-');
                    return (
                      <button
                        key={rm.id}
                        type="button"
                        data-testid={`walkthrough-jump-${slug}`}
                        onClick={() => handleMiniMapJump(rm)}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-sky-500/30 border border-white/10 text-slate-100 transition cursor-pointer whitespace-nowrap"
                      >
                        {rm.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(['midday', 'golden', 'evening'] as const).map((presetId) => (
                  <button
                    key={presetId}
                    type="button"
                    data-testid={`walkthrough-mood-${presetId}`}
                    onClick={() => handleSetLightingPreset(presetId)}
                    className={`px-2 py-1 rounded-lg transition cursor-pointer capitalize ${
                      lightingPreset === presetId
                        ? 'bg-amber-400 text-slate-950 font-semibold'
                        : 'bg-white/10 text-slate-200 hover:bg-white/20'
                    }`}
                  >
                    {presetId === 'midday' ? 'Bright' : presetId}
                  </button>
                ))}
                <button
                  type="button"
                  data-testid="walkthrough-capture-4k-btn"
                  onClick={handleCaptureStudioRender}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/40 text-amber-200 font-semibold cursor-pointer"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Capture 4K</span>
                </button>
                <button
                  type="button"
                  data-testid="walkthrough-ai-photoreal-btn"
                  onClick={() => handleStartAiPhotorealRender()}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold cursor-pointer whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Photoreal Render</span>
                </button>
                <button
                  type="button"
                  data-testid="walkthrough-bake-hq-btn"
                  onClick={handleBakeHqWalkthrough}
                  disabled={isBakingHq}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border font-semibold cursor-pointer ${
                    ultraGiEnabled
                      ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                      : 'bg-sky-500/25 hover:bg-sky-500/40 border-sky-400 text-sky-100'
                  }`}
                >
                  {isBakingHq ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{ultraGiEnabled ? 'Ultra GI Active' : 'Bake HQ GI'}</span>
                </button>
                <button
                  type="button"
                  data-testid="walkthrough-exit-btn"
                  onClick={handleToggleWalkthrough}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Exit</span>
                </button>
              </div>
            </div>

            {bakeStatusMsg && (
              <div
                data-testid="walkthrough-bake-status"
                className="pointer-events-auto px-3 py-1.5 rounded-xl bg-slate-900/95 border border-emerald-400/45 text-emerald-200 text-[11px] shadow-xl"
              >
                {bakeStatusMsg}
              </div>
            )}
          </div>

          {activeFloor && (
            <div className="absolute bottom-3 left-3">
              <FloorMiniMap2D
                floor={activeFloor}
                isolatedUnitId={isolatedUnitId}
                walkthroughTelemetry={walkthroughTelemetry}
                walkthroughActive={true}
                onJumpToRoom={handleMiniMapJump}
              />
            </div>
          )}

          <div className="absolute bottom-3 right-3 px-3 py-1.5 rounded-xl bg-slate-950/80 border border-white/10 text-[10px] text-slate-300">
            Drag to look · WASD / Arrows to walk · Click floor to teleport · Esc to exit
          </div>
        </div>
      )}

      {/* Slim Floating Top HUD — Right Lighting & Fullscreen */}
      {!walkthroughActive && (
        <div
          data-testid="3d-top-hud-right"
          className="absolute top-3 right-3 z-30 flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-[#1B1F24]/90 border border-white/15 backdrop-blur-md shadow-xl text-[11px]"
        >
        <div className="flex items-center gap-0.5 bg-black/30 p-0.5 rounded-lg border border-white/10">
          {(
            [
              { id: 'morning', label: 'Morning', Icon: Sunrise },
              { id: 'midday', label: 'Studio Bright', Icon: Sun },
              { id: 'golden', label: 'Golden', Icon: Sunset },
              { id: 'evening', label: 'Evening', Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = lightingPreset === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`lighting-preset-${id}`}
                onClick={() => handleSetLightingPreset(id)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md transition cursor-pointer ${
                  active
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
                title={`${label} Architectural Lighting`}
              >
                <Icon className="w-3 h-3" />
                <span className="hidden md:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="3d-fullscreen-btn"
          onClick={handleToggleFullscreen}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border transition cursor-pointer ${
            isFullscreen
              ? 'bg-sky-600 border-sky-400 text-white'
              : 'bg-white/5 border-white/15 hover:bg-white/10 text-slate-200'
          }`}
          title="Toggle Fullscreen Canvas (Press F)"
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">{isFullscreen ? 'Exit' : 'Fullscreen'}</span>
        </button>
      </div>
      )}

      {/* Stage X Gemini 4 Status Badge cleanly tucked below top-right lighting bar */}
      {!walkthroughActive && aiStatus && (
        <div
          data-testid="3d-gemini-status-badge"
          className={`absolute top-[52px] right-3 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-xl border backdrop-blur-md shadow-lg text-[10px] font-semibold ${
            aiStatus.configured
              ? 'bg-[#12161E]/90 text-amber-200 border-amber-400/35'
              : 'bg-[#12161E]/90 text-rose-300 border-rose-400/35'
          }`}
          title={`Text: ${aiStatus.textModel} | Render: ${aiStatus.imageModel}`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              aiStatus.configured ? 'bg-amber-400' : 'bg-rose-400'
            }`}
          />
          <span>{!aiStatus.configured ? 'AI Key Required' : aiStatus.textStatus === 'REACHABLE'
            ? 'Gemini text verified · Images unverified'
            : !aiStatus.textStatus || aiStatus.textStatus === 'NOT_VERIFIED'
              ? 'Gemini configured · Access unverified'
              : 'Gemini text unavailable · ' + aiStatus.textStatus}</span>
        </div>
      )}

      {/* Right-Edge Vertical Story Stack Rail */}
      {!walkthroughActive && sortedFloorsDesc.length > 0 && (
        <div
          data-testid="3d-story-rail"
          className={`absolute top-1/2 -translate-y-1/2 z-30 flex flex-col gap-1 p-1.5 rounded-2xl bg-[#1B1F24]/90 border border-white/15 backdrop-blur-md shadow-2xl transition-all ${
            isCustomizerOpen ? 'right-[344px]' : 'right-3'
          }`}
        >
          <button
            type="button"
            data-testid="story-rail-all"
            onClick={() => handleToggleLevelMode('stacked')}
            className={`px-2 py-1.5 rounded-xl text-[10px] font-bold tracking-wider transition cursor-pointer ${
              levelMode === 'stacked'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
            title="Show All Stories Stacked"
          >
            ALL
          </button>
          <div className="h-px bg-white/10 mx-1" />
          {sortedFloorsDesc.map((fl) => {
            const isSel = levelMode !== 'stacked' && fl.id === activeFloorId;
            return (
              <button
                key={fl.id}
                type="button"
                data-testid={`story-rail-${fl.id}`}
                onClick={() => handleSelectStoryFromRail(fl.id)}
                className={`px-2 py-1.5 rounded-xl text-[10px] font-bold tracking-wide transition cursor-pointer ${
                  isSel
                    ? 'bg-sky-500 text-white shadow'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
                title={`${fl.name} (Isolate Floor)`}
              >
                {getShortFloorBadge(fl.name, fl.level)}
              </button>
            );
          })}
        </div>
      )}

      {/* High-Contrast Floating Charcoal Bottom Dock */}
      {!walkthroughActive && (
        <div
          data-testid="3d-bottom-dock"
          className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-30 max-w-[96vw] flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-[#1B1F24]/95 border border-white/15 text-[#F8FAFC] shadow-2xl backdrop-blur-xl text-[11px]"
        >
        {/* Wall Cutaway vs Full */}
        <div className="flex items-center rounded-xl bg-black/35 p-0.5 border border-white/10">
          <button
            type="button"
            data-testid="wall-mode-cutaway"
            onClick={() => handleToggleWallMode('cutaway')}
            className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
              wallMode === 'cutaway' ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            Cutaway
          </button>
          <button
            type="button"
            data-testid="wall-mode-full"
            onClick={() => handleToggleWallMode('up')}
            className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
              wallMode === 'up' ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            Full Walls
          </button>
        </div>

        {/* Floor Modes */}
        <div className="flex items-center rounded-xl bg-black/35 p-0.5 border border-white/10">
          <button
            type="button"
            data-testid="floor-mode-isolate"
            onClick={() => handleToggleLevelMode('solo')}
            className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
              levelMode === 'solo' ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            Single Floor
          </button>
          <button
            type="button"
            data-testid="floor-mode-stacked"
            onClick={() => handleToggleLevelMode('stacked')}
            className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
              levelMode === 'stacked' ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            All Floors
          </button>
          <button
            type="button"
            data-testid="floor-mode-exploded"
            onClick={() => handleToggleLevelMode('exploded')}
            className={`px-2 py-1 rounded-lg transition cursor-pointer whitespace-nowrap ${
              levelMode === 'exploded' ? 'bg-sky-600 text-white font-semibold' : 'text-slate-300 hover:text-white'
            }`}
          >
            Exploded
          </button>
        </div>

        {/* Walk Inside */}
        <span data-testid="walkthrough-btn" className="inline-flex">
          <button
            type="button"
            data-testid="3d-walk-inside-btn"
            onClick={handleToggleWalkthrough}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl border transition cursor-pointer whitespace-nowrap ${
              walkthroughActive
                ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
                : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-100'
            }`}
            title="First-Person Walk Inside Pro (V)"
          >
            <Footprints className="w-3.5 h-3.5 text-amber-400" />
            <span>Walk Inside</span>
          </button>
        </span>

        <div className="h-5 w-px bg-white/15" />

        {/* Customize */}
        <button
          type="button"
          data-testid="3d-customize-btn"
          onClick={() => {
            setIsCustomizerOpen((p) => !p);
            setIsThemesOpen(false);
          }}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl border transition cursor-pointer whitespace-nowrap ${
            isCustomizerOpen
              ? 'bg-amber-500 border-amber-400 text-slate-950 font-semibold'
              : 'bg-white/5 border-white/10 hover:bg-white/10 text-slate-100'
          }`}
          title="Customize Doors, Windows, Floors, Walls & Furniture"
        >
          <Paintbrush className="w-3.5 h-3.5 text-amber-400" />
          <span>Customize</span>
        </button>

        {/* Studio Photo Render */}
        <button
          type="button"
          data-testid="studio-photo-render-btn"
          onClick={handleCaptureStudioRender}
          disabled={!studioReady}
          className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-50"
          title="Render 1920×1080 Studio Photo"
        >
          <Camera className="w-3.5 h-3.5 text-amber-400" />
          <span>Studio Render</span>
        </button>

        {/* Stage X 1-Click AI Photoreal Render (Nano Banana 2.1) */}
        <button
          type="button"
          data-testid="ai-photoreal-render-btn"
          onClick={() => handleStartAiPhotorealRender()}
          disabled={!studioReady}
          className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-bold transition cursor-pointer whitespace-nowrap disabled:opacity-50 shadow"
          title="AI Photoreal Render via Gemini Nano Banana 2.1"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>AI Photoreal</span>
        </button>

        {/* Stage Y D5 Path-Traced & AI Render Studio */}
        <button
          type="button"
          data-testid="interior-d5-render-btn"
          onClick={() => {
            const canvas = iframeRef.current?.contentDocument?.querySelector('canvas');
            try {
              setD5BeforeUrl(canvas ? canvas.toDataURL('image/png') : renderedPhoto.dataUrl);
            } catch {
              setD5BeforeUrl(renderedPhoto.dataUrl);
            }
            setD5ModalOpen(true);
          }}
          disabled={!studioReady}
          className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-50"
          title="Open D5 Path-Traced & AI Photoreal Render Studio"
        >
          <Sun className="w-3.5 h-3.5 text-sky-300" />
          <span>D5 Render</span>
        </button>

        {/* Save 3D Edits */}
        <button
          type="button"
          data-testid="3d-save-edits-btn"
          onClick={handleSave}
          disabled={!studioReady || saving}
          className={`flex items-center gap-1 px-2.5 py-1 rounded-xl border font-semibold transition cursor-pointer whitespace-nowrap disabled:opacity-50 ${
            isDirty
              ? 'bg-emerald-500 hover:bg-emerald-400 border-emerald-400 text-slate-950'
              : 'bg-white/5 hover:bg-white/10 border-white/15 text-slate-100'
          }`}
          title="Save 3D Edits to Canonical Building & 2D Plan"
        >
          {saving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : isDirty ? (
            <Save className="w-3.5 h-3.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          )}
          <span>Save 3D Edits</span>
        </button>

        {/* Save Scene Settings Only */}
        <button
          type="button"
          data-testid="3d-save-scene-settings-btn"
          onClick={handleSaveSceneSettings}
          disabled={!studioReady || saving}
          className="flex items-center gap-1 px-2 py-1 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition cursor-pointer whitespace-nowrap disabled:opacity-50"
          title="Save 3D camera/lighting settings without changing 2D geometry"
        >
          <span>Save Scene Settings</span>
        </button>

        {/* Reset from 2D */}
        <button
          type="button"
          data-testid="pascal-reset-from-2d-btn"
          onClick={handleReset}
          disabled={resetting}
          className="flex items-center gap-1 px-2 py-1 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 transition cursor-pointer whitespace-nowrap disabled:opacity-50"
          title="Regenerate 3D scene from 2D floor plan"
        >
          {resetting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
          <span>Reset from 2D</span>
        </button>

        {/* Undo */}
        <button
          type="button"
          data-testid="3d-undo-btn"
          onClick={() => {
            if (onUndoRequest) {
              onUndoRequest();
            } else {
              postToStudio({ type: 'UNDO_3D' });
            }
          }}
          className="flex items-center gap-1 px-2 py-1 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition cursor-pointer whitespace-nowrap"
          title="Undo last 3D customization"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Undo</span>
        </button>
      </div>
      )}

      {/* Right Slide-Over Interior Customizer Panel */}
      <InteriorCustomizerPanel
        isOpen={isCustomizerOpen}
        onClose={() => setIsCustomizerOpen(false)}
        selectedNode={selectedNode}
        building={building}
        activeFloorId={activeFloorId}
        lockedRoomIds={lockedRoomIds}
        thumbnails={thumbnails}
        onRequestThumbnails={requestThumbnails}
        onNudgeElement={handleNudgeElement}
        onMoveWall={handleMoveWall}
        onBulkApplyFurniture={handleBulkApplyFurniture}
        onUpdateDoor={handleUpdateDoor}
        onUpdateWindow={handleUpdateWindow}
        onUpdateRoom={handleUpdateRoom}
        onUpdateFurniture={handleUpdateFurniture}
        onDuplicateElement={handleDuplicateElement}
        onBulkApplyDoors={handleBulkApplyDoors}
        onBulkApplyWindows={handleBulkApplyWindows}
        onBulkApplyRoomType={handleBulkApplyRoomType}
        onDeleteElement={handleDeleteElement}
        onSelectElement={(nodeId, nodeType, nodeData) => {
          if (!nodeId || nodeType === 'empty') {
            setSelectedNode(null);
            postToStudio({ type: 'SELECT_NODE', nodeId: null });
          } else {
            setSelectedNode({ id: nodeId, type: nodeType, data: nodeData });
            postToStudio({ type: 'SELECT_NODE', nodeId });
          }
          setIsCustomizerOpen(true);
        }}
      />

      {/* Left Floating Interior Style Themes Drawer */}
      <InteriorThemesDrawer
        isOpen={isThemesOpen}
        onClose={() => setIsThemesOpen(false)}
        activeThemeId={building?.metadata?.interiorTheme}
        onApplyTheme={handleApplyTheme}
      />

      {/* Studio Photo 1920x1080 Render Modal */}
      <StudioPhotoRenderModal
        isOpen={renderModalOpen}
        isRendering={isRenderingPhoto}
        dataUrl={renderedPhoto.dataUrl}
        width={renderedPhoto.width}
        height={renderedPhoto.height}
        byteSize={renderedPhoto.byteSize}
        lightingPreset={renderedPhoto.lightingPreset}
        errorMessage={renderedPhoto.error}
        onRerender={handleCaptureStudioRender}
        onClose={() => setRenderModalOpen(false)}
      />

      {/* Stage X AI Photoreal Comparison Slider Modal (Nano Banana 2.1) */}
      <AiPhotorealModal
        isOpen={aiPhotorealOpen}
        onClose={() => setAiPhotorealOpen(false)}
        viewType={walkthroughActive ? 'walkthrough' : 'interior'}
        sceneContext={walkthroughTelemetry?.currentRoomName || activeFloor?.name || 'Residential Interior'}
        capturedBeforeUrl={aiPhotorealBeforeUrl}
        renderedAfterUrl={aiPhotorealAfterUrl}
        isCapturing={isCapturingForAi}
        isRendering={isRenderingAiPhotoreal}
        selectedMood={aiPhotorealMood}
        onSelectMood={setAiPhotorealMood}
        onRegenerate={(mood) => handleStartAiPhotorealRender(mood)}
        modelName={aiPhotorealMeta.model}
        latencyMs={aiPhotorealMeta.latencyMs}
        caption={aiPhotorealMeta.caption}
        errorMessage={aiPhotorealMeta.error}
      />

      {/* Stage Y D5 Path-Traced & AI Render Studio Modal */}
      <D5RenderStudioModal
        isOpen={d5ModalOpen}
        onClose={() => setD5ModalOpen(false)}
        viewType="interior"
        sceneContext={walkthroughTelemetry?.currentRoomName || activeFloor?.name || 'Residential Interior'}
        captureSnapshot={() => {
          const canvas = iframeRef.current?.contentDocument?.querySelector('canvas');
          try {
            return (canvas ? canvas.toDataURL('image/png') : null) || d5BeforeUrl || renderedPhoto.dataUrl;
          } catch {
            return d5BeforeUrl || renderedPhoto.dataUrl;
          }
        }}
      />

      {/* AI 3D Scene Edit Drawer */}
      <Ai3DEditDrawer
        isOpen={isAiDrawerOpen}
        onClose={() => setIsAiDrawerOpen(false)}
        onApplyPrompt={handleApplyAiEditPrompt}
        isSubmitting={aiEditing3d}
        studioReady={studioReady}
        onResetFrom2D={handleReset}
      />

      {/* 3D Elements Catalog Drawer */}
      <ElementsCatalogDrawer
        isOpen={isCatalogOpen}
        onClose={() => setIsCatalogOpen(false)}
        onPlaceElement={handlePlaceCatalogItem}
        thumbnails={thumbnails}
      />

      {/* Reset Confirmation Themed Modal */}
      <ConfirmModal
        isOpen={isResetConfirmOpen}
        title="Reset 3D Scene to 2D Plan"
        message="Discard manual 3D scene adjustments and regenerate clean geometry from the active 2D floor plan?"
        confirmLabel="Reset 3D Scene"
        isDestructive={true}
        onConfirm={executeReset}
        onCancel={() => setIsResetConfirmOpen(false)}
      />
    </div>
  );
};
