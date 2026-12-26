import React, { Component, useEffect, useMemo, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { useGLTF } from '@react-three/drei';
import { getLevelElevations, loadPlugin, useScene, type AnyNode, type AnyNodeId } from '@pascal-app/core';
import { builtinPlugin, Editor, useEditor } from './editor-runtime.js';
import { Viewer, useViewer } from '@pascal-app/viewer';
import { convertIfcToPascal } from '@pascal-app/ifc-converter';
import {
  FURNITURE_STYLE_CATALOG,
  evaluateSemanticBuildingQuery,
  isHostMessage,
  isValidBridgeOrigin,
  type HostToStudioMessage,
  type PascalScenePayload,
  type StudioToHostMessage,
} from '@ai-floor-planner/interop/bridge';
import { renderCategoryThumbnails } from './catalog/thumbnail-renderer';
import { createStarterScene } from './starter-scene';
import { ArchitecturalEnvironment } from './scene/ArchitecturalEnvironment';
import { studioStageStore } from './scene/studio-stage-store';
import {
  INTERIOR_THEMES,
  resolveRoomFloorMaterial,
  resolveRoomWallMaterial,
  type InteriorThemeId,
} from './materials/pbr-library';

// Host messages carry strings. Check the loaded scene before using one as a Pascal ID.
function hasSceneNode(nodes: Record<string, AnyNode>, id: string): id is AnyNodeId {
  return nodes[id]?.id === id;
}

function isLevelId(id: string | null | undefined): id is `level_${string}` {
  return !!id?.startsWith('level_');
}

/**
 * Fast deterministic hash of user-editable scene elements (items, walls, doors, windows, zones, customization).
 * Ignores internal non-geometric state so unsolicited internal dirty flags never trigger mutations.
 */
function computeSceneContentHash(nodes: Record<string, any> | undefined): string {
  if (!nodes) return '';
  const entries: string[] = [];
  for (const [id, node] of Object.entries(nodes)) {
    if (!node || typeof node !== 'object') continue;
    const type = (node as any).type;
    const meta = (node as any).metadata ?? {};
    if (type === 'building') {
      if (meta.interiorTheme) entries.push(`${id}:bldg:theme=${meta.interiorTheme}`);
    } else if (type === 'item') {
      const pos = (node as any).position ?? [];
      const rot = (node as any).rotation ?? [];
      const ff = meta.furnitureFinish ?? '';
      const sid = meta.styleId ?? '';
      const col = meta.color ?? '';
      const sc = meta.scaleFactor ?? 1;
      entries.push(`${id}:item:${pos.map((v: number) => Math.round(v * 100)).join(',')}:${rot.map((v: number) => Math.round(v * 100)).join(',')}:${ff}:${sid}:${col}:${sc}`);
    } else if (type === 'wall') {
      const s = (node as any).start ?? [];
      const e = (node as any).end ?? [];
      const th = Math.round(((node as any).thickness ?? 0) * 100);
      const wm = meta.wallMaterial ?? '';
      entries.push(`${id}:wall:${s.map((v: number) => Math.round(v * 100)).join(',')}:${e.map((v: number) => Math.round(v * 100)).join(',')}:${th}:${wm}`);
    } else if (type === 'door' || type === 'window') {
      const pos = (node as any).position ?? [];
      const wId = (node as any).wallId ?? '';
      const w = Math.round(((node as any).width ?? 0) * 100);
      const cust =
        type === 'door'
          ? `${meta.doorStyle ?? ''}:${meta.doorFinish ?? ''}:${meta.doorHardware ?? ''}:${meta.openAngleDeg ?? ''}:${meta.flipSwing ?? ''}:${meta.colorHex ?? ''}:${(node as any).swingDirection ?? ''}`
          : `${meta.windowStyle ?? ''}:${meta.windowFrameFinish ?? ''}:${meta.windowGlassTint ?? ''}:${meta.windowMullions ?? ''}:${meta.colorHex ?? ''}:${Math.round(((node as any).sillHeight ?? 0) * 100)}`;
      entries.push(`${id}:${type}:${wId}:${pos.map((v: number) => Math.round(v * 100)).join(',')}:${w}:${cust}`);
    } else if (type === 'zone') {
      const poly = (node as any).polygon ?? [];
      const pts = poly.map((pt: [number, number]) => `${Math.round(pt[0] * 100)},${Math.round(pt[1] * 100)}`).join(';');
      entries.push(`${id}:zone:${pts}:${meta.floorMaterial ?? ''}:${meta.wallMaterial ?? ''}`);
    }
  }
  entries.sort();
  return entries.join('|');
}

interface ErrorBoundaryProps {
  children: ReactNode;
  onError: (error: Error) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack?: string;
}

class StudioErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unknown render error',
      errorStack: error.stack,
    };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('StudioErrorBoundary caught error:', error, errorInfo);
    this.props.onError(error);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-slate-950 p-6 text-slate-100 font-mono select-text">
          <div className="max-w-xl rounded-xl border border-rose-500/60 bg-rose-950/40 p-6 shadow-2xl backdrop-blur">
            <h2 className="text-base font-bold text-rose-300 flex items-center gap-2">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
              Pascal 3D Studio Runtime Error
            </h2>
            <p className="mt-3 text-xs text-rose-100 font-semibold bg-rose-950/80 p-3 rounded border border-rose-800/60">
              {this.state.errorMessage}
            </p>
            {this.state.errorStack && (
              <pre className="mt-3 max-h-48 overflow-auto text-[10px] text-slate-300 bg-black/60 p-2.5 rounded">
                {this.state.errorStack}
              </pre>
            )}
            <div className="mt-4 flex gap-3">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
                className="rounded bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white transition"
              >
                Retry Editor Render
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-200 transition"
              >
                Reload Window
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function sendToHost(message: StudioToHostMessage): void {
  if (typeof window !== 'undefined' && window.parent && window.parent !== window) {
    let targetOrigin = window.location.origin;
    if (document.referrer) {
      try {
        const refOrigin = new URL(document.referrer).origin;
        if (isValidBridgeOrigin(refOrigin)) {
          targetOrigin = refOrigin;
        }
      } catch {
        // Fall back to window.location.origin
      }
    }
    window.parent.postMessage(message, targetOrigin);
  }
}

const pluginInitPromise = loadPlugin(builtinPlugin).catch((err: unknown) => {
  console.error('Failed to load Pascal builtinPlugin:', err);
  const message = err instanceof Error ? err.message : String(err);
  sendToHost({ type: 'STUDIO_ERROR', code: 'PLUGIN_INIT_FAILED', message });
  throw err;
});

export const App: React.FC = () => {
  const [viewMode, setViewMode] = useState<'edit' | 'viewer'>('edit');
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  // Buffer incoming scene if host pushes before Editor onLoad requests it
  const pendingSceneRef = useRef<any | null>(null);
  const fullSceneNodesRef = useRef<Record<string, any>>({});
  const activeLevelIdRef = useRef<string | null>(null);
  const currentLevelModeRef = useRef<'solo' | 'stacked' | 'exploded' | 'manual'>('solo');
  const visualWallModeRef = useRef<'cutaway' | 'up'>('cutaway');
  const onLoadResolverRef = useRef<((scene: any) => void) | null>(null);
  const isHydratingRef = useRef(false);
  const mutationDebounceTimerRef = useRef<any>(null);
  const userEditActiveRef = useRef(false);
  const mutationEpochRef = useRef(0);
  const lastSyncedHashRef = useRef<string>('');
  const undoStackRef = useRef<Array<Record<string, any>>>([]);

  const pushUndoSnapshot = (nodeIds: string[]) => {
    const stateNodes = useScene.getState().nodes;
    const snap: Record<string, any> = {};
    for (const nid of nodeIds) {
      if (hasSceneNode(stateNodes, nid)) snap[nid] = structuredClone(stateNodes[nid]);
    }
    if (Object.keys(snap).length > 0) {
      undoStackRef.current.push(snap);
      if (undoStackRef.current.length > 25) undoStackRef.current.shift();
    }
  };

  const publishSyncStatus = (nodesMap: Record<string, any>) => {
    try {
      const nodeList = Object.values(nodesMap || {});
      let levelCount = 0;
      let livingEntryDoorCount = 0;
      let buildingMetaDiag: Record<string, any> | null = null;
      for (const n of nodeList) {
        if (!n || typeof n !== 'object') continue;
        const node = n as any;
        if (node.type === 'level') levelCount++;
        if (node.type === 'building' && node.metadata?.diagnostics) {
          buildingMetaDiag = node.metadata.diagnostics;
        }
        if (
          node.type === 'door' &&
          (node.metadata?.category === 'main_entry_single' ||
            node.metadata?.category === 'main_entry_double' ||
            node.metadata?.isMainEntry)
        ) {
          livingEntryDoorCount++;
        }
      }
      const stairOverhangMm =
        typeof buildingMetaDiag?.stairOverhangMm === 'number' ? buildingMetaDiag.stairOverhangMm : 0;
      const buildingShape = buildingMetaDiag?.buildingShape ?? 'rectangular';
      const diagLivingEntry =
        typeof buildingMetaDiag?.livingEntryDoorCount === 'number'
          ? buildingMetaDiag.livingEntryDoorCount
          : livingEntryDoorCount;
      (window as any).pascalSyncStatus = {
        synced: true,
        nodeCount: nodeList.length,
        levelCount,
        livingEntryDoorCount: diagLivingEntry,
        stairOverhangMm,
        buildingShape,
        curvedArcWallCount: buildingMetaDiag?.curvedArcWallCount ?? 0,
        balconyRailingCount: buildingMetaDiag?.balconyRailingCount ?? 0,
        updatedAt: Date.now(),
      };
    } catch {
      // Non-fatal diagnostic telemetry
    }
  };

  const applyVisualWallModeToNodes = (nodesMap: Record<string, any>, visualMode: 'cutaway' | 'up') => {
    const hideCeilings = visualMode === 'cutaway';
    for (const n of Object.values(nodesMap)) {
      if (!n || typeof n !== 'object') continue;
      if ((n as any).type === 'ceiling') {
        (n as any).visible = !hideCeilings;
      } else if ((n as any).type === 'stair') {
        (n as any).railingMode = visualMode === 'cutaway' ? 'none' : 'both';
      } else if ((n as any).type === 'wall' || (n as any).type === 'column') {
        const w = n as any;
        if (w.wallType === 'railing' || w.metadata?.isBalconyRailing || w.metadata?.wallUse === 'PARAPET') continue;
        const storedFull = Number(w.metadata?.fullHeightM);
        const rawH = Number(w.height ?? 3.0);
        const fullH = Number.isFinite(storedFull) && storedFull > 1.85 ? storedFull : rawH > 1.85 ? rawH : 3.0;
        w.metadata = { ...(w.metadata ?? {}), fullHeightM: fullH };
        const isExtWall = w.metadata?.wallUse === 'EXTERNAL' || w.wallType === 'external';
        const cutawayCap = isExtWall ? 1.55 : 1.35;
        w.height = visualMode === 'cutaway' ? Math.min(cutawayCap, fullH) : fullH;
      }
    }
  };

  const mergeLiveEditsIntoFullScene = (liveNodes: Record<string, any>) => {
    if (!userEditActiveRef.current && (useScene.getState().dirtyNodes?.size ?? 0) === 0) {
      return;
    }
    const full = fullSceneNodesRef.current;
    for (const [nid, liveNode] of Object.entries(liveNodes)) {
      if (!liveNode || (liveNode as any)?.type === 'spawn') continue;
      const prevFull = full[nid];
      // Preserve unmounted inactive children on LevelNode / CeilingNode when merging from a culled view
      if (
        prevFull &&
        ((liveNode as any).type === 'level' || (liveNode as any).type === 'ceiling') &&
        Array.isArray(prevFull.children) &&
        Array.isArray((liveNode as any).children)
      ) {
        const mergedChildSet = new Set<string>(prevFull.children);
        for (const cid of (liveNode as any).children) {
          mergedChildSet.add(cid);
        }
        full[nid] = {
          ...structuredClone(liveNode),
          children: Array.from(mergedChildSet),
        };
      } else {
        const cloned = structuredClone(liveNode);
        if (
          ((cloned as any).type === 'wall' || (cloned as any).type === 'column') &&
          typeof (cloned as any).metadata?.fullHeightM === 'number' &&
          (cloned as any).metadata?.heightEdited !== true
        ) {
          (cloned as any).height = (cloned as any).metadata.fullHeightM;
        }
        full[nid] = cloned;
      }
    }
  };

  /**
   * Performance Culling for large multi-story projects (Stage F):
   * - In `solo` mode on multi-story buildings: mounts ONLY the active level's full nodes
   *   plus lightweight `LevelNode` stubs (`children: []`) for inactive floors so Pascal skips
   *   building 400+ hidden wall CSG openings & off-floor items until the user switches floors.
   * - In `stacked`/`exploded` mode with > 45 total items: mounts the full structural shell across
   *   all levels while mounting heavy `item` meshes ONLY for `activeLevelId`.
   * Full nodes stay preserved inside `fullSceneNodesRef` so saving & switching floors loses zero data.
   */
  const buildActiveCulledNodes = (
    sourceNodes: Record<string, any>,
    preferredLevelId: string | null,
    mode: 'solo' | 'stacked' | 'exploded' | 'manual',
  ): { nodes: Record<string, any>; activeLevelId: string | null } => {
    const levels = Object.values(sourceNodes)
      .filter((n: any) => n && n.type === 'level')
      .sort((a: any, b: any) => (a.level ?? 0) - (b.level ?? 0));
    const defaultResidentialLevel = levels.find((l: any) => !/stilt|parking|basement/i.test(l.name || '') && (l.level ?? 0) >= 0) ?? levels[0];
    const resolvedLevelId =
      (preferredLevelId && sourceNodes[preferredLevelId] ? preferredLevelId : null) ??
      (defaultResidentialLevel?.id ?? null);

    studioStageStore.setDisplayedLevels(mode, resolvedLevelId);
    let totalItems = 0;
    for (const n of Object.values(sourceNodes)) {
      if ((n as any)?.type === 'item') totalItems++;
    }

    const outNodes: Record<string, any> = {};
    for (const [id, raw] of Object.entries(sourceNodes)) {
      if (!raw || typeof raw !== 'object') continue;
      outNodes[id] = {
        ...raw,
        ...(Array.isArray((raw as any).children) ? { children: [...(raw as any).children] } : {}),
      };
    }

    if (levels.length > 1 && resolvedLevelId) {
      const inactiveLevelIds = new Set(levels.filter((l: any) => l.id !== resolvedLevelId).map((l: any) => l.id));

      // Map every node to its ancestor levelId cleanly
      const resolveOwnerLevel = (nodeId: string): string | null => {
        let cur = outNodes[nodeId];
        let depth = 0;
        while (cur && depth < 6) {
          if (cur.type === 'level') return cur.id;
          if (!cur.parentId) return null;
          cur = outNodes[cur.parentId];
          depth++;
        }
        return null;
      };

      const removedIds = new Set<string>();
      for (const [id, n] of Object.entries(outNodes)) {
        if (!n || n.type === 'site' || n.type === 'building' || n.type === 'level') continue;
        const ownerLvl = resolveOwnerLevel(id);
        if (!ownerLvl) continue;

        if (mode === 'solo') {
          if (!inactiveLevelIds.has(ownerLvl)) continue;
          // Prune ALL inactive floor children in Solo mode so load mounts 1 floor
          removedIds.add(id);
        } else if (mode === 'stacked' && levels.length > 2) {
          // Multi-story All Floors exterior view: keep 100% of exterior facade walls/windows/doors,
          // slabs, columns, stairs, balconies, and terrace parapet/mumty across EVERY floor,
          // culling hidden indoor furniture, zones, ceilings, and interior partitions for < 2s switching.
          if (n.type === 'item' || n.type === 'zone' || n.type === 'ceiling') {
            removedIds.add(id);
          } else if (
            n.type === 'wall' &&
            n.metadata?.wallUse !== 'EXTERNAL' &&
            n.metadata?.wallUse !== 'PARAPET' &&
            !n.metadata?.isBalconyRailing
          ) {
            removedIds.add(id);
            if (Array.isArray(n.children)) {
              for (const childId of n.children) removedIds.add(childId);
            }
          }
        } else if (inactiveLevelIds.has(ownerLvl) && totalItems > 45) {
          if (n.type === 'item' || n.type === 'zone' || n.type === 'ceiling') {
            removedIds.add(id);
          }
        }
      }

      for (const id of removedIds) {
        delete outNodes[id];
      }
      for (const n of Object.values(outNodes)) {
        if (Array.isArray((n as any).children)) {
          (n as any).children = (n as any).children.filter((cid: string) => !removedIds.has(cid));
        }
      }
    }

    return { nodes: outNodes, activeLevelId: resolvedLevelId };
  };

  const isStandalone = typeof window !== 'undefined' && window.self === window.top;

  useEffect(() => {
    let mounted = true;
    (window as any).__PASCAL_USE_SCENE__ = useScene;
    (window as any).__PASCAL_USE_VIEWER__ = useViewer;

    pluginInitPromise
      .then(() => {
        if (!mounted) return;
        setReady(true);
        const webgpuSupported = typeof navigator !== 'undefined' && Boolean((navigator as any).gpu);
        sendToHost({ type: 'STUDIO_READY', webgpuSupported });
        // Warm HTTP cache for catalog GLB assets in the background so floor/tower switches clone fast
        const warmupKinds = [
          'sofa_3seater', 'sofa_2seater', 'sofa_l_sectional', 'armchair', 'coffee_table', 'tv_console',
          'area_rug', 'indoor_plant', 'bed_king', 'bed_queen', 'bed_single', 'side_table', 'wardrobe',
          'dining_table_6', 'dining_table_4', 'dining_chair', 'study_desk', 'kitchen_counter',
          'refrigerator', 'wc_toilet', 'wash_basin', 'shower_tray', 'ceiling_fan',
          'ceiling_light_recessed', 'pendant_light', 'wall_sconce', 'car_sedan',
        ];
        void Promise.allSettled(
          warmupKinds.map((k) => fetch(`/pascal-studio/assets/furniture/${k}.glb`, { priority: 'low' } as any)),
        );
      })
      .catch((err: unknown) => {
        if (!mounted) return;
        setInitError(err instanceof Error ? err.message : String(err));
      });

    const handleMessage = async (event: MessageEvent<unknown>) => {
      if (!isValidBridgeOrigin(event.origin)) return;
      if (!isHostMessage(event.data)) return;

      const message = event.data as HostToStudioMessage;

      try {
        await pluginInitPromise;

        switch (message.type) {
          case 'PING': {
            const webgpuSupported = typeof navigator !== 'undefined' && Boolean((navigator as any).gpu);
            sendToHost({ type: 'STUDIO_READY', webgpuSupported });
            break;
          }

          case 'SET_PAUSED': {
            try {
              useViewer.setState({ renderPaused: Boolean(message.paused) } as any);
            } catch (e) {
              console.warn('Could not toggle renderPaused:', e);
            }
            break;
          }

          case 'LOAD_SCENE': {
            const { nodes, rootNodeIds } = message.scene;
            const bldgMeta = (Object.values(nodes).find((n: any) => n?.type === 'building') as any)?.metadata;
            const siteCfg = bldgMeta?.siteConfig;
            const sysType = String(siteCfg?.parkingConfig?.systemType ?? '');
            const autoShowSite =
              siteCfg?.developmentType === 'gated_society' ||
              (siteCfg?.parkingConfig?.basementLevels ?? 0) > 0 ||
              ['underground_basement', 'hydraulic_stack', 'puzzle_lift_slide', 'rotary_tower'].includes(sysType);
            studioStageStore.setShowSiteContext(Boolean(autoShowSite));
            studioStageStore.setIsolatedUnitId(null);
            studioStageStore.setSemanticQueryResult(null);
            studioStageStore.setWalkthroughProActive(false);
            fullSceneNodesRef.current = structuredClone(nodes);
            const hostRequested = message.activeLevelId && fullSceneNodesRef.current[message.activeLevelId]
              ? message.activeLevelId
              : null;
            const selectedBefore = hostRequested ?? useViewer.getState().selection?.levelId ?? activeLevelIdRef.current;
            const culled = buildActiveCulledNodes(
              fullSceneNodesRef.current,
              selectedBefore,
              currentLevelModeRef.current,
            );
            activeLevelIdRef.current = culled.activeLevelId;
            visualWallModeRef.current = currentLevelModeRef.current === 'solo' ? 'cutaway' : 'up';

            // Apply 1.65m cutaway walls + ceiling visibility BEFORE committing scene (zero double-build)
            applyVisualWallModeToNodes(culled.nodes, visualWallModeRef.current);

            pendingSceneRef.current = { nodes: culled.nodes, rootNodeIds };
            isHydratingRef.current = true;
            userEditActiveRef.current = false;
            lastSyncedHashRef.current = computeSceneContentHash(culled.nodes);

            if (onLoadResolverRef.current) {
              onLoadResolverRef.current({ nodes: culled.nodes, rootNodeIds });
              onLoadResolverRef.current = null;
            } else {
              useScene.getState().setScene(culled.nodes as any, rootNodeIds as any);
            }

            if (message.readOnly !== undefined) {
              useScene.getState().setReadOnly(message.readOnly);
            }

            // Stage M: Twinmotion / Enscape daylight + crisp ACESFilmic exposure
            try {
              useViewer.getState().setProjectPresentation({
                lighting: {
                  ambient: { color: '#FFFDF8', intensity: 0.35 },
                  hemi: { sky: '#CFE3FF', ground: '#C4B39B', intensity: 0.55 },
                },
                exposure: 1.02,
              } as any);
              useViewer.setState({ hideLevelsAboveSelection: false, showZones: false, showMeasurements: false } as any);
              useViewer.getState().setWallMode('up');
              if (isLevelId(culled.activeLevelId)) {
                useViewer.getState().setSelection({ levelId: culled.activeLevelId });
                useViewer.getState().setLevelMode(currentLevelModeRef.current);
              }
            } catch (e) {
              console.warn('Could not initialize bright viewer presentation:', e);
            }

            // Preload local furniture GLBs immediately on LOAD_SCENE so Suspense hydrates before readiness
            const preloadUrls = new Set<string>();
            for (const n of Object.values(culled.nodes)) {
              if ((n as any)?.type !== 'item') continue;
              const u = (n as any).asset?.src ?? (n as any).asset?.url ?? (n as any).asset?.modelUrl ?? (n as any).modelUrl;
              if (typeof u === 'string' && u.startsWith('/')) preloadUrls.add(u);
            }
            for (const u of preloadUrls) {
              try {
                useGLTF.preload(u);
              } catch {
                // Ignore preload errors
              }
            }

            (window as any).__PASCAL_WARMED__ = false;
            let published = false;
            const publishOnceWarmed = () => {
              if (published || !mounted) return;
              published = true;
              window.removeEventListener('pascal-studio-warmed', publishOnceWarmed);
              // The editor restores its own view during hydration. Apply the latest host
              // selection after that restoration, including any clicks made during load.
              const viewer = useViewer.getState();
              if (isLevelId(activeLevelIdRef.current)) viewer.setSelection({ levelId: activeLevelIdRef.current });
              viewer.setLevelMode(currentLevelModeRef.current);
              publishSyncStatus(fullSceneNodesRef.current);
            };
            if ((window as any).__PASCAL_WARMED__) {
              publishOnceWarmed();
            } else {
              window.addEventListener('pascal-studio-warmed', publishOnceWarmed, { once: true });
              setTimeout(publishOnceWarmed, 24000);
            }
            sendToHost({
              type: 'SCENE_LOADED',
              nodeCount: Object.keys(culled.nodes).length,
            });
            const loadHydrationEpoch = mutationEpochRef.current;
            setTimeout(() => {
              isHydratingRef.current = false;
              if (mutationEpochRef.current === loadHydrationEpoch) {
                lastSyncedHashRef.current = computeSceneContentHash(useScene.getState().nodes);
                userEditActiveRef.current = false;
              }
            }, 350);
            break;
          }

          case 'SELECT_LEVEL': {
            const levelId = message.levelId;
            if (isLevelId(levelId)) {
              const nextMode = message.isolate !== false ? 'solo' : currentLevelModeRef.current;
              if (Object.keys(fullSceneNodesRef.current).length === 0) {
                activeLevelIdRef.current = levelId;
                currentLevelModeRef.current = nextMode;
                break;
              }
              if (
                activeLevelIdRef.current === levelId &&
                currentLevelModeRef.current === nextMode &&
                useViewer.getState().selection?.levelId === levelId &&
                Object.keys(useScene.getState().nodes).length > 0
              ) {
                break;
              }
              activeLevelIdRef.current = levelId;
              currentLevelModeRef.current = nextMode;

              mergeLiveEditsIntoFullScene(useScene.getState().nodes);

              isHydratingRef.current = true;
              const culled = buildActiveCulledNodes(fullSceneNodesRef.current, levelId, nextMode);
              if (nextMode === 'solo') visualWallModeRef.current = 'cutaway';
              applyVisualWallModeToNodes(culled.nodes, visualWallModeRef.current);

              const state = useScene.getState();
              state.setScene(culled.nodes as any, state.rootNodeIds as any);
              const dirtyWallSlabs = Object.values(culled.nodes)
                .filter((n: any) => n && (n.type === 'wall' || n.type === 'slab'))
                .map((n: any) => n.id);
              if (dirtyWallSlabs.length > 0) {
                useScene.setState((s) => ({
                  dirtyNodes: new Set([...(s.dirtyNodes ?? []), ...dirtyWallSlabs]),
                }));
              }
              if (culled.nodes[levelId] && (state as any).setSelectedNodeId) {
                (state as any).setSelectedNodeId(levelId);
              }
              try {
                useViewer.setState({ hideLevelsAboveSelection: false } as any);
                useViewer.getState().setSelection({ levelId });
                if (message.isolate !== false) {
                  useViewer.getState().setLevelMode('solo');
                }
                useViewer.getState().setWallMode('up');
              } catch (e) {
                console.warn('Error setting level selection on viewer:', e);
              }
              publishSyncStatus(fullSceneNodesRef.current);
              const selectLevelEpoch = mutationEpochRef.current;
              setTimeout(() => {
                isHydratingRef.current = false;
                if (mutationEpochRef.current === selectLevelEpoch) {
                  lastSyncedHashRef.current = computeSceneContentHash(useScene.getState().nodes);
                  userEditActiveRef.current = false;
                }
              }, 250);
            }
            break;
          }

          case 'SET_LEVEL_MODE': {
            try {
              const mode = message.mode;
              currentLevelModeRef.current = mode;
              visualWallModeRef.current = mode === 'solo' ? 'cutaway' : 'up';
              mergeLiveEditsIntoFullScene(useScene.getState().nodes);
              isHydratingRef.current = true;
              const culled = buildActiveCulledNodes(
                fullSceneNodesRef.current,
                activeLevelIdRef.current ?? (useViewer.getState().selection?.levelId ?? null),
                mode,
              );
              applyVisualWallModeToNodes(culled.nodes, visualWallModeRef.current);
              useScene.getState().setScene(culled.nodes as any, useScene.getState().rootNodeIds as any);
              useViewer.setState({
                hideLevelsAboveSelection: mode === 'solo',
              } as any);
              useViewer.getState().setLevelMode(mode);
              useViewer.getState().setWallMode('up');
              publishSyncStatus(fullSceneNodesRef.current);
              const setModeEpoch = mutationEpochRef.current;
              setTimeout(() => {
                isHydratingRef.current = false;
                if (mutationEpochRef.current === setModeEpoch) {
                  lastSyncedHashRef.current = computeSceneContentHash(useScene.getState().nodes);
                  userEditActiveRef.current = false;
                }
              }, 250);
            } catch (e) {
              console.warn('Error setting level mode:', e);
            }
            break;
          }

          case 'SET_WALL_MODE': {
            try {
              const visualMode: 'cutaway' | 'up' = message.mode === 'up' ? 'up' : 'cutaway';
              if (visualWallModeRef.current === visualMode) {
                useViewer.getState().setWallMode('up');
                break;
              }
              visualWallModeRef.current = visualMode;
              const state = useScene.getState();
              const nextNodes: Record<string, any> = {};
              const dirtyWallIds = new Set(state.dirtyNodes);
              for (const [id, raw] of Object.entries(state.nodes)) {
                if (!raw || typeof raw !== 'object') continue;
                const clone = { ...(raw as any) };
                if (
                  clone.type === 'wall' &&
                  clone.wallType !== 'railing' &&
                  !(clone.metadata?.isBalconyRailing || clone.metadata?.wallUse === 'PARAPET')
                ) {
                  dirtyWallIds.add(raw.id);
                }
                nextNodes[id] = clone;
              }
              applyVisualWallModeToNodes(nextNodes, visualMode);
              useScene.setState({ nodes: nextNodes, dirtyNodes: dirtyWallIds });
              useViewer.getState().setWallMode('up');
            } catch (e) {
              console.warn('Error setting wall mode:', e);
            }
            break;
          }

          case 'SET_WALKTHROUGH_MODE': {
            try {
              if (message.enabled) {
                isHydratingRef.current = true;
                const state = useScene.getState();
                const workingNodes: Record<string, any> = { ...state.nodes };
                const activeLvlId =
                  activeLevelIdRef.current ??
                  useViewer.getState().selection?.levelId ??
                  (Object.values(workingNodes).find((n: any) => n.type === 'level') as any)?.id;

                const baseElevM = Number(
                  (activeLvlId ? getLevelElevations(workingNodes).get(activeLvlId)?.baseY : undefined) ??
                    workingNodes[activeLvlId ?? '']?.baseElevation ??
                    0,
                );

                // Find active floor's Living Room zone first (fallback to drawing/dining/hall, then largest room)
                const levelZones = Object.values(workingNodes).filter(
                  (n: any) => n && n.type === 'zone' && (!activeLvlId || n.parentId === activeLvlId),
                );
                const livingZone =
                  levelZones.find((z: any) => /living/i.test(z.name || '')) ??
                  levelZones.find((z: any) => /drawing|hall|dining/i.test(z.name || '')) ??
                  levelZones
                    .filter((z: any) => !/bath|wc|toilet|shaft|balcony|parking/i.test(z.name || ''))
                    .sort((a: any, b: any) => {
                      const polyArea = (pts: [number, number][]) => {
                        if (!Array.isArray(pts) || pts.length < 3) return 0;
                        let s = 0;
                        for (let i = 0; i < pts.length; i++) {
                          const p1 = pts[i]!;
                          const p2 = pts[(i + 1) % pts.length]!;
                          s += p1[0] * p2[1] - p2[0] * p1[1];
                        }
                        return Math.abs(s) / 2;
                      };
                      return polyArea(b.polygon) - polyArea(a.polygon);
                    })[0] ??
                  levelZones[0];

                let spawnX = 4;
                let spawnZ = 4;
                let yawRad = 0;
                let lookAtX = 6;
                let lookAtZ = 4;

                if (livingZone && Array.isArray(livingZone.polygon) && livingZone.polygon.length >= 3) {
                  let sumX = 0;
                  let sumZ = 0;
                  let zMinX = Infinity, zMaxX = -Infinity, zMinZ = Infinity, zMaxZ = -Infinity;
                  for (const pt of livingZone.polygon) {
                    const px = Number(pt[0] ?? 0);
                    const pz = Number(pt[1] ?? 0);
                    sumX += px;
                    sumZ += pz;
                    zMinX = Math.min(zMinX, px);
                    zMaxX = Math.max(zMaxX, px);
                    zMinZ = Math.min(zMinZ, pz);
                    zMaxZ = Math.max(zMaxZ, pz);
                  }
                  const centerX = sumX / livingZone.polygon.length;
                  const centerZ = sumZ / livingZone.polygon.length;
                  spawnX = centerX;
                  spawnZ = centerZ;

                  const insideLiving = (px: number, pz: number) =>
                    px > zMinX + 0.45 && px < zMaxX - 0.45 && pz > zMinZ + 0.45 && pz < zMaxZ - 0.45;

                  // Aim eye view directly toward Living Room TV Feature Wall / Sofa strictly inside Living Room bounds
                  const livingRoomId = livingZone.metadata?.canonicalRoomId;
                  const roomItems = Object.values(workingNodes).filter(
                    (n: any) =>
                      n &&
                      n.type === 'item' &&
                      (!activeLvlId || n.parentId === activeLvlId) &&
                      (livingRoomId ? n.metadata?.canonicalRoomId === livingRoomId : insideLiving(n.position?.[0] ?? -999, n.position?.[2] ?? -999)),
                  ) as any[];
                  const tvItem = roomItems.find((n: any) => String(n.metadata?.kind || n.asset?.id || '').includes('tv'));
                  const sofaItem = roomItems.find((n: any) => String(n.metadata?.kind || n.asset?.id || '').includes('sofa'));

                  if (tvItem && sofaItem && Array.isArray(tvItem.position) && Array.isArray(sofaItem.position)) {
                    const tx = Number(tvItem.position[0]);
                    const tz = Number(tvItem.position[2]);
                    const sx = Number(sofaItem.position[0]);
                    const sz = Number(sofaItem.position[2]);
                    // Stand on the Sofa side looking across Coffee Table straight at the front of the TV Feature Wall
                    const candX = sx * 0.72 + tx * 0.28;
                    const candZ = sz * 0.72 + tz * 0.28;
                    if (insideLiving(candX, candZ)) {
                      spawnX = candX;
                      spawnZ = candZ;
                    }
                    lookAtX = tx;
                    lookAtZ = tz;
                    yawRad = Math.atan2(-(lookAtX - spawnX), -(lookAtZ - spawnZ));
                  } else if (tvItem && Array.isArray(tvItem.position)) {
                    const tx = Number(tvItem.position[0]);
                    const tz = Number(tvItem.position[2]);
                    const dx = centerX - tx;
                    const dz = centerZ - tz;
                    const dLen = Math.hypot(dx, dz) || 1;
                    const step = Math.min(2.2, Math.max(1.2, dLen * 0.9));
                    const candX = tx + (dx / dLen) * step;
                    const candZ = tz + (dz / dLen) * step;
                    if (insideLiving(candX, candZ)) {
                      spawnX = candX;
                      spawnZ = candZ;
                    }
                    lookAtX = tx;
                    lookAtZ = tz;
                    yawRad = Math.atan2(-(lookAtX - spawnX), -(lookAtZ - spawnZ));
                  } else if (sofaItem && Array.isArray(sofaItem.position)) {
                    lookAtX = Number(sofaItem.position[0] ?? spawnX + 2);
                    lookAtZ = Number(sofaItem.position[2] ?? spawnZ);
                    yawRad = Math.atan2(-(lookAtX - spawnX), -(lookAtZ - spawnZ));
                  } else {
                    lookAtX = spawnX + 2.0;
                    lookAtZ = spawnZ;
                    yawRad = -Math.PI / 2;
                  }
                }

                // Stage W2 Pro Walkthrough: zero CSG wall rebuild (<50ms enter/exit).
                // WalkthroughController extrudes merged 3.0m upper walls, ceiling & LED downlights directly.
                useViewer.getState().setWalkthroughMode(false);
                try {
                  useEditor.getState().setFirstPersonMode(false);
                } catch {
                  // ignore
                }
                studioStageStore.setWalkthroughProActive(true, {
                  x: spawnX,
                  y: baseElevM + 1.65,
                  z: spawnZ,
                  yawRad,
                  pitchRad: -0.04,
                  roomId: livingZone?.metadata?.canonicalRoomId ?? livingZone?.id,
                  roomName: livingZone?.name ?? 'Living Room',
                  levelId: activeLvlId,
                });
                isHydratingRef.current = false;
              } else {
                isHydratingRef.current = true;
                studioStageStore.setWalkthroughProActive(false);
                useViewer.getState().setWalkthroughMode(false);
                try {
                  useEditor.getState().setFirstPersonMode(false);
                } catch {
                  // ignore
                }
                isHydratingRef.current = false;
              }
            } catch (e) {
              console.warn('Error toggling walkthrough mode:', e);
              isHydratingRef.current = false;
            }
            break;
          }

          case 'SET_MEASURE_MODE': {
            try {
              useViewer.getState().setShowMeasurements(message.enabled);
            } catch (e) {
              console.warn('Error setting measure mode:', e);
            }
            break;
          }

          case 'UPDATE_NODE': {
            const { nodeId, patch, deferAutosave } = message;
            const state = useScene.getState();
            let resolvedNodeId = nodeId;
            if (!hasSceneNode(state.nodes, nodeId) && patch?.metadata?.canonicalId) {
              const foundEntry = Object.entries(state.nodes).find(
                ([, n]: [string, any]) => n?.metadata?.canonicalId === patch.metadata.canonicalId,
              );
              if (foundEntry) resolvedNodeId = foundEntry[0];
            }
            if (hasSceneNode(state.nodes, resolvedNodeId)) {
              const node = state.nodes[resolvedNodeId]!;
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              if (deferAutosave) {
                if (mutationDebounceTimerRef.current) {
                  clearTimeout(mutationDebounceTimerRef.current);
                  mutationDebounceTimerRef.current = null;
                }
                userEditActiveRef.current = false;
              } else {
                userEditActiveRef.current = true;
              }
              const isHeightPatched = typeof patch.height === 'number' && (node.type === 'wall' || node.type === 'column');
              const mergedMetadata = patch.metadata || isHeightPatched
                ? {
                    ...((node as any).metadata ?? {}),
                    ...(patch.metadata ?? {}),
                    ...(isHeightPatched ? { fullHeightM: patch.height, heightEdited: true } : {}),
                  }
                : (node as any).metadata;
              const nextNode = { ...node, ...patch, ...(mergedMetadata ? { metadata: mergedMetadata } : {}) } as any;
              state.nodes[resolvedNodeId] = nextNode;
              if (fullSceneNodesRef.current[resolvedNodeId]) {
                fullSceneNodesRef.current[resolvedNodeId] = structuredClone(nextNode);
              }
              state.dirtyNodes = new Set([...(state.dirtyNodes ?? []), resolvedNodeId]);
              useScene.setState({ nodes: { ...state.nodes }, dirtyNodes: state.dirtyNodes });
              studioStageStore.bumpCustomizationVersion();
              if (deferAutosave) {
                sendToHost({ type: 'SCENE_DIRTY', dirty: true });
              }
            }
            break;
          }

          case 'SELECT_NODE': {
            const { nodeId } = message;
            try {
              useViewer.getState().setSelection({
                selectedIds: nodeId ? [nodeId] : [],
              });
            } catch (e) {
              console.warn('Could not set selection from host:', e);
            }
            break;
          }

          case 'DELETE_NODE': {
            const { nodeId } = message;
            const state = useScene.getState();
            if (!hasSceneNode(state.nodes, nodeId)) break;
            const node = state.nodes[nodeId];
            if (node) {
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const newNodes = { ...state.nodes };
              delete newNodes[nodeId];
              if (node.parentId && hasSceneNode(newNodes, node.parentId)) {
                const parent = newNodes[node.parentId] as any;
                if (Array.isArray(parent.children)) {
                  parent.children = parent.children.filter((cid: string) => cid !== nodeId);
                }
              }
              useScene.setState({ nodes: newNodes, dirtyNodes: new Set([...(state.dirtyNodes ?? []), nodeId]) });
            }
            break;
          }

          case 'REQUEST_SAVE': {
            const state = useScene.getState();
            mergeLiveEditsIntoFullScene(state.nodes);
            const merged = structuredClone(fullSceneNodesRef.current);
            const bNode = Object.values(merged).find((n: any) => n?.type === 'building' || n?.id?.startsWith('building_')) as any;
            if (bNode) {
              const stageSnapshot = studioStageStore.getState();
              bNode.metadata = {
                ...(bNode.metadata ?? {}),
                sceneSettings: {
                  ...((bNode.metadata?.sceneSettings as Record<string, unknown>) ?? {}),
                  lightingPreset: stageSnapshot.lightingPreset,
                  levelMode: currentLevelModeRef.current,
                  wallMode: visualWallModeRef.current,
                  showSiteContext: stageSnapshot.showSiteContext,
                },
              };
            }
            const payload: PascalScenePayload = {
              nodes: merged,
              rootNodeIds: state.rootNodeIds,
            };
            sendToHost({
              type: 'SCENE_SAVED_PAYLOAD',
              requestId: message.requestId,
              scene: payload,
            });
            break;
          }

          case 'IMPORT_IFC_BUFFER': {
            const uint8 = new Uint8Array(message.buffer);
            const converted = await convertIfcToPascal(uint8);
            useScene.getState().setScene(converted.nodes, converted.rootNodeIds);
            sendToHost({
              type: 'IFC_IMPORTED',
              fileName: message.fileName,
              nodeCount: Object.keys(converted.nodes).length,
            });
            break;
          }

          case 'SET_VIEW_MODE': {
            setViewMode(message.mode);
            break;
          }

          case 'SET_LIGHTING_PRESET': {
            studioStageStore.setLightingPreset(message.preset);
            sendToHost({ type: 'LIGHTING_PRESET_CHANGED', preset: message.preset });
            break;
          }

          case 'SET_SITE_CONTEXT_VISIBLE': {
            studioStageStore.setShowSiteContext(Boolean(message.visible));
            break;
          }

          case 'SET_ISOLATED_UNIT': {
            studioStageStore.setIsolatedUnitId(message.unitId ?? null);
            break;
          }

          case 'SET_ROOM_LABELS_VISIBLE': {
            studioStageStore.setShowRoomLabels(Boolean(message.visible));
            break;
          }

          case 'RUN_SEMANTIC_QUERY': {
            const activeNodes = useScene.getState().nodes as Record<string, any>;
            const targetLvl =
              activeLevelIdRef.current ??
              useViewer.getState().selection?.levelId ??
              null;
            const prevLights = studioStageStore.getState().roomLightsState;
            const evaluation = evaluateSemanticBuildingQuery(
              activeNodes,
              targetLvl,
              message.query,
              {
                isolatedUnitId: studioStageStore.getState().isolatedUnitId,
                prevLightsState: prevLights,
              },
            );
            if (evaluation.queryType === 'clear') {
              studioStageStore.setSemanticQueryResult(null);
            } else {
              studioStageStore.setSemanticQueryResult(evaluation);
            }
            if (evaluation.roomLightsState) {
              const onIds: string[] = [];
              const offIds: string[] = [];
              for (const [zid, isOn] of Object.entries(evaluation.roomLightsState)) {
                if (isOn) onIds.push(zid);
                else offIds.push(zid);
              }
              if (onIds.length > 0) studioStageStore.setRoomLights(onIds, true);
              if (offIds.length > 0) studioStageStore.setRoomLights(offIds, false);
            }
            sendToHost({
              type: 'SEMANTIC_QUERY_RESULT',
              requestId: message.requestId,
              evaluation,
            });
            break;
          }

          case 'CLEAR_SEMANTIC_QUERY': {
            studioStageStore.setSemanticQueryResult(null);
            break;
          }

          case 'WALKTHROUGH_JUMP_ROOM': {
            studioStageStore.requestWalkthroughJump(message.roomId, message.zoneId);
            break;
          }

          case 'SET_ULTRA_GI_MODE': {
            studioStageStore.setUltraGiActive(Boolean(message.enabled));
            break;
          }

          case 'TOGGLE_HIERARCHY_DRAWER': {
            document.documentElement.dataset.hierarchyOpen = message.open ? 'true' : 'false';
            break;
          }

          case 'CAPTURE_STUDIO_RENDER': {
            studioStageStore.requestCaptureRender({
              requestId: message.requestId,
              width: message.width ?? 1920,
              height: message.height ?? 1080,
            });
            break;
          }

          case 'REQUEST_THUMBNAILS': {
            try {
              const thumbnails = renderCategoryThumbnails(message.category);
              sendToHost({
                type: 'THUMBNAILS_READY',
                category: message.category,
                thumbnails,
              });
            } catch {
              sendToHost({
                type: 'THUMBNAILS_READY',
                category: message.category,
                thumbnails: {},
              });
            }
            break;
          }

          case 'NUDGE_NODE': {
            const { nodeId, dxM, dzM } = message;
            const state = useScene.getState();
            if (!hasSceneNode(state.nodes, nodeId)) break;
            const node = state.nodes[nodeId] as any;
            if (node && (Array.isArray(node.position) || (Array.isArray(node.start) && Array.isArray(node.end)))) {
              pushUndoSnapshot([nodeId]);
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const updatedNode = Array.isArray(node.start) && Array.isArray(node.end)
                ? {
                    ...node,
                    start: [Number(node.start[0] ?? 0) + Number(dxM || 0), Number(node.start[1] ?? 0) + Number(dzM || 0)],
                    end: [Number(node.end[0] ?? 0) + Number(dxM || 0), Number(node.end[1] ?? 0) + Number(dzM || 0)],
                  }
                : {
                    ...node,
                    position: [
                      Number(node.position[0] ?? 0) + Number(dxM || 0),
                      Number(node.position[1] ?? 0),
                      Number(node.position[2] ?? 0) + Number(dzM || 0),
                    ] as [number, number, number],
                  };
              const nextNodes = { ...state.nodes, [nodeId]: updatedNode };
              if (fullSceneNodesRef.current[nodeId]) {
                fullSceneNodesRef.current[nodeId] = structuredClone(updatedNode);
              }
              useScene.setState({
                nodes: nextNodes,
                dirtyNodes: new Set([...(state.dirtyNodes ?? []), nodeId]),
              });
              studioStageStore.bumpCustomizationVersion();
            }
            break;
          }

          case 'APPLY_CUSTOMIZATION': {
            const { nodeId, nodeType, patch } = message;
            const state = useScene.getState();
            const targetIds = [nodeId];
            if (!hasSceneNode(state.nodes, nodeId)) break;
            const node = state.nodes[nodeId] as any;
            if (node) {
              pushUndoSnapshot(targetIds);
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const nextMeta = { ...(node.metadata ?? {}) };
              const topPatch: Record<string, any> = {};

              if (nodeType === 'room') {
                if (patch.floorMaterial !== undefined) nextMeta.floorMaterial = patch.floorMaterial;
                if (patch.wallMaterial !== undefined) nextMeta.wallMaterial = patch.wallMaterial;
              } else if (nodeType === 'door') {
                if (patch.doorStyle !== undefined) nextMeta.doorStyle = patch.doorStyle;
                if (patch.style !== undefined) nextMeta.doorStyle = patch.style;
                if (patch.doorFinish !== undefined) nextMeta.doorFinish = patch.doorFinish;
                if (patch.doorHardware !== undefined) nextMeta.doorHardware = patch.doorHardware;
                if (patch.openAngleDeg !== undefined) nextMeta.openAngleDeg = Number(patch.openAngleDeg);
                if (patch.flipSwing !== undefined) nextMeta.flipSwing = Boolean(patch.flipSwing);
                if (patch.colorHex !== undefined) nextMeta.colorHex = String(patch.colorHex);
                if (patch.width !== undefined) topPatch.width = Number(patch.width) / 1000;
                if (patch.height !== undefined) topPatch.height = Number(patch.height) / 1000;
                if (patch.type !== undefined) {
                  topPatch.doorType =
                    patch.type === 'sliding' ? 'sliding' : patch.type === 'double' ? 'double' : 'hinged';
                }
                if (patch.leafCount !== undefined) topPatch.leafCount = Number(patch.leafCount);
                if (patch.swingDirection !== undefined) {
                  topPatch.swingDirection = String(patch.swingDirection).toLowerCase() === 'outward' ? 'outward' : 'inward';
                }
              } else if (nodeType === 'window') {
                if (patch.windowStyle !== undefined) nextMeta.windowStyle = patch.windowStyle;
                if (patch.style !== undefined) nextMeta.windowStyle = patch.style;
                if (patch.windowFrameFinish !== undefined) nextMeta.windowFrameFinish = patch.windowFrameFinish;
                if (patch.windowGlassTint !== undefined) nextMeta.windowGlassTint = patch.windowGlassTint;
                if (patch.windowMullions !== undefined) nextMeta.windowMullions = Boolean(patch.windowMullions);
                if (patch.colorHex !== undefined) nextMeta.colorHex = String(patch.colorHex);
                if (patch.type !== undefined) {
                  topPatch.windowType =
                    patch.type === 'sliding'
                      ? 'sliding'
                      : patch.type === 'ventilator'
                        ? 'louvered'
                        : patch.type === 'fixed'
                          ? 'fixed'
                          : 'casement';
                }
                if (patch.width !== undefined) topPatch.width = Number(patch.width) / 1000;
                if (patch.height !== undefined) topPatch.height = Number(patch.height) / 1000;
                if (patch.sillHeight !== undefined) {
                  topPatch.sillHeight = Number(patch.sillHeight) / 1000;
                  nextMeta.sillHeightMm = Number(patch.sillHeight);
                }
              } else if (nodeType === 'item') {
                if (patch.styleId !== undefined) {
                  const sid = String(patch.styleId);
                  nextMeta.styleId = sid;
                  const spec = FURNITURE_STYLE_CATALOG.find((s) => s.id === sid);
                  if (spec) {
                    topPatch.asset = {
                      ...(node.asset ?? {}),
                      id: sid,
                      dimensions: [
                        spec.defaultWidthMm / 1000,
                        spec.defaultHeightMm / 1000,
                        spec.defaultDepthMm / 1000,
                      ],
                    };
                  }
                }
                if (patch.furnitureFinish !== undefined) nextMeta.furnitureFinish = patch.furnitureFinish;
                if (patch.color !== undefined) nextMeta.color = String(patch.color);
                if (patch.scaleFactor !== undefined) {
                  const sf = Math.max(0.65, Math.min(1.6, Number(patch.scaleFactor) || 1));
                  nextMeta.scaleFactor = sf;
                  topPatch.scale = [sf, sf, sf];
                }
                if (patch.rotationDeg !== undefined) {
                  topPatch.rotation = [0, (Number(patch.rotationDeg) * Math.PI) / 180, 0];
                  nextMeta.rotationDeg = Number(patch.rotationDeg);
                }
                if (patch.elevationMm !== undefined) {
                  const curPos = Array.isArray(node.position) ? [...node.position] : [0, 0, 0];
                  curPos[1] = Number(patch.elevationMm) / 1000;
                  topPatch.position = curPos;
                  nextMeta.elevationMm = Number(patch.elevationMm);
                }
              }

              userEditActiveRef.current = true;
              const updatedNode = { ...node, ...topPatch, metadata: nextMeta };
              const nextNodes = { ...state.nodes, [nodeId]: updatedNode };
              if (fullSceneNodesRef.current[nodeId]) {
                fullSceneNodesRef.current[nodeId] = structuredClone(updatedNode);
              }
              useScene.setState({
                nodes: nextNodes,
                dirtyNodes: new Set([...(state.dirtyNodes ?? []), nodeId]),
              });
              studioStageStore.bumpCustomizationVersion();
            }
            break;
          }

          case 'BULK_CUSTOMIZE': {
            const { scope, roomType, patch } = message;
            const state = useScene.getState();
            const matchPredicate = (n: any) =>
              n &&
              ((scope === 'all_doors' && n.type === 'door') ||
                (scope === 'all_windows' && n.type === 'window') ||
                (scope === 'room_type' &&
                  n.type === 'zone' &&
                  (!roomType || String(n.metadata?.type || '').toLowerCase() === String(roomType).toLowerCase())) ||
                (scope === 'all_similar_furniture' &&
                  n.type === 'item' &&
                  (!roomType ||
                    String(n.metadata?.kind || '').toLowerCase().includes(String(roomType).toLowerCase()) ||
                    String(n.metadata?.styleId || '').toLowerCase().includes(String(roomType).toLowerCase()))));

            const bulkAssetPatch = (n: any) => {
              if (n.type === 'item' && patch.styleId) {
                const sid = String(patch.styleId);
                const spec = FURNITURE_STYLE_CATALOG.find((s) => s.id === sid);
                if (spec) {
                  return {
                    asset: {
                      ...(n.asset ?? {}),
                      id: sid,
                      dimensions: [
                        spec.defaultWidthMm / 1000,
                        spec.defaultHeightMm / 1000,
                        spec.defaultDepthMm / 1000,
                      ],
                    },
                  };
                }
              }
              return {};
            };

            const matchedIds: string[] = [];
            for (const [nid, raw] of Object.entries(state.nodes)) {
              if (matchPredicate(raw)) matchedIds.push(nid);
            }
            for (const [nid, raw] of Object.entries(fullSceneNodesRef.current)) {
              if (matchPredicate(raw)) {
                const n = raw as any;
                fullSceneNodesRef.current[nid] = { ...n, ...bulkAssetPatch(n), metadata: { ...(n.metadata ?? {}), ...patch } };
              }
            }
            if (matchedIds.length > 0) {
              pushUndoSnapshot(matchedIds);
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const nextNodes = { ...state.nodes };
              const dirty = new Set(state.dirtyNodes);
              for (const nid of matchedIds) {
                if (!hasSceneNode(state.nodes, nid)) continue;
                const n = nextNodes[nid] as any;
                const nextMeta = { ...(n.metadata ?? {}), ...patch };
                const updated = { ...n, ...bulkAssetPatch(n), metadata: nextMeta };
                nextNodes[nid] = updated;
                dirty.add(nid);
              }
              useScene.setState({ nodes: nextNodes, dirtyNodes: dirty });
              studioStageStore.bumpCustomizationVersion();
            }
            break;
          }

          case 'SET_INTERIOR_THEME': {
            const themeId = message.themeId as InteriorThemeId;
            const theme = INTERIOR_THEMES[themeId];
            if (theme) {
              const applyThemeToMap = (map: Record<string, any>): string[] => {
                const touched: string[] = [];
                for (const [nid, raw] of Object.entries(map)) {
                  const n = raw as any;
                  if (!n) continue;
                  if (n.type === 'building') {
                    touched.push(nid);
                    map[nid] = { ...n, metadata: { ...(n.metadata ?? {}), interiorTheme: themeId } };
                  } else if (n.type === 'zone') {
                    touched.push(nid);
                    const rType = String(n.metadata?.type || n.name || '');
                    map[nid] = {
                      ...n,
                      metadata: {
                        ...(n.metadata ?? {}),
                        floorMaterial: resolveRoomFloorMaterial(rType, undefined, themeId),
                        wallMaterial: resolveRoomWallMaterial(rType, undefined, themeId),
                      },
                    };
                  } else if (n.type === 'door') {
                    touched.push(nid);
                    map[nid] = {
                      ...n,
                      metadata: { ...(n.metadata ?? {}), doorFinish: theme.doorFinish, doorHardware: theme.doorHardware },
                    };
                  } else if (n.type === 'window') {
                    touched.push(nid);
                    map[nid] = {
                      ...n,
                      metadata: { ...(n.metadata ?? {}), windowFrameFinish: theme.windowFrameFinish, windowGlassTint: theme.windowGlassTint },
                    };
                  } else if (n.type === 'item') {
                    touched.push(nid);
                    map[nid] = {
                      ...n,
                      metadata: { ...(n.metadata ?? {}), furnitureFinish: theme.furnitureFinish },
                    };
                  }
                }
                return touched;
              };

              applyThemeToMap(fullSceneNodesRef.current);
              const state = useScene.getState();
              const nextNodes = { ...state.nodes };
              const touchedIds = applyThemeToMap(nextNodes);
              if (touchedIds.length > 0) {
                pushUndoSnapshot(touchedIds);
                mutationEpochRef.current += 1;
                isHydratingRef.current = false;
                userEditActiveRef.current = true;
                const dirty = new Set(state.dirtyNodes);
                for (const tid of touchedIds) {
                  if (hasSceneNode(nextNodes, tid)) dirty.add(tid);
                }
                useScene.setState({ nodes: nextNodes, dirtyNodes: dirty });
                studioStageStore.bumpCustomizationVersion();
              }
            }
            break;
          }

          case 'UNDO_3D': {
            const snap = undoStackRef.current.pop();
            if (snap) {
              const state = useScene.getState();
              const nextNodes = { ...state.nodes };
              const dirty = new Set(state.dirtyNodes);
              for (const [nid, origNode] of Object.entries(snap)) {
                if (!hasSceneNode(snap, nid)) continue;
                nextNodes[nid] = origNode;
                if (fullSceneNodesRef.current[nid]) fullSceneNodesRef.current[nid] = structuredClone(origNode);
                dirty.add(nid);
              }
              mutationEpochRef.current += 1;
              userEditActiveRef.current = true;
              useScene.setState({ nodes: nextNodes, dirtyNodes: dirty });
              studioStageStore.bumpCustomizationVersion();
            }
            break;
          }

          case 'DUPLICATE_NODE': {
            const { nodeId } = message;
            const state = useScene.getState();
            if (!hasSceneNode(state.nodes, nodeId)) break;
            const orig = state.nodes[nodeId];
            if (orig && orig.type === 'item') {
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const newId = `${orig.id}_copy_${Date.now().toString(36)}` as const;
              const clone = structuredClone(orig);
              clone.id = newId;
              const pos: [number, number, number] = Array.isArray(clone.position) ? [...clone.position] : [0, 0, 0];
              pos[0] = Number(pos[0] || 0) + 0.65;
              clone.position = pos;
              clone.metadata = {
                ...(clone.metadata ?? {}),
                canonicalItemId: `${clone.metadata?.canonicalItemId || nodeId}_copy_${Date.now().toString(36)}`,
              };
              const nextNodes: typeof state.nodes = { ...state.nodes, [newId]: clone };
              if (clone.parentId && hasSceneNode(state.nodes, clone.parentId)) {
                const parent = { ...(nextNodes[clone.parentId] as any) };
                parent.children = [...(parent.children ?? []), newId];
                nextNodes[clone.parentId] = parent;
              }
              fullSceneNodesRef.current[newId] = structuredClone(clone);
              useScene.setState({ nodes: nextNodes, dirtyNodes: new Set([...(state.dirtyNodes ?? []), newId]) });
              studioStageStore.setSelectedEntity(newId, 'furniture');
              studioStageStore.bumpCustomizationVersion();
              sendToHost({
                type: 'ENTITY_SELECTED',
                pickKind: 'furniture',
                canonicalId: String(clone.metadata.canonicalItemId),
                nodeId: newId,
                label: String(clone.name || 'Duplicated Item'),
                currentProps: clone,
              });
            }
            break;
          }

          case 'PLACE_ELEMENT': {
            const state = useScene.getState();
            const activeLvl =
              activeLevelIdRef.current ??
              useViewer.getState().selection?.levelId ??
              Object.values(state.nodes).find((n: any) => n?.type === 'level')?.id;
            const itemSpec = (message.item ?? {}) as Record<string, any>;
            if (message.elementType === 'item' && isLevelId(activeLvl) && state.nodes[activeLvl]) {
              mutationEpochRef.current += 1;
              isHydratingRef.current = false;
              userEditActiveRef.current = true;
              const kind = String(itemSpec.kind || 'sofa_3seater');
              const styleId = String(itemSpec.styleId || '');
              const newId = `item_${kind}_${Date.now().toString(36)}` as const;
              const zone =
                (message.roomId
                  ? Object.values(state.nodes).find(
                      (n: any) => n?.type === 'zone' && (n.id === message.roomId || n.metadata?.canonicalRoomId === message.roomId),
                    )
                  : undefined) ??
                Object.values(state.nodes).find(
                  (n: any) => n?.type === 'zone' && n.parentId === activeLvl && /living|dining/i.test(n.name || ''),
                ) ??
                Object.values(state.nodes).find((n: any) => n?.type === 'zone' && n.parentId === activeLvl);
              let cx = 4.0;
              let cz = 4.0;
              const poly = (zone as any)?.polygon;
              if (Array.isArray(poly) && poly.length >= 3) {
                cx = poly.reduce((s: number, p: [number, number]) => s + p[0], 0) / poly.length;
                cz = poly.reduce((s: number, p: [number, number]) => s + p[1], 0) / poly.length;
              }
              const wM = Number(itemSpec.widthMm || 1600) / 1000;
              const hM = Number(itemSpec.heightMm || 800) / 1000;
              const dM = Number(itemSpec.depthMm || 850) / 1000;
              const elevM = itemSpec.mountType === 'ceiling' ? 2.6 : 0;
              const newItemNode = {
                id: newId,
                object: 'node',
                type: 'item',
                name: String(itemSpec.name || kind.replace(/_/g, ' ')),
                parentId: activeLvl,
                visible: true,
                position: [cx, elevM, cz],
                rotation: [0, 0, 0],
                scale: [1, 1, 1],
                asset: {
                  id: kind,
                  category: String(itemSpec.category || 'furniture'),
                  name: String(itemSpec.name || kind),
                  thumbnail: '',
                  src: `/pascal-studio/assets/furniture/${kind}.glb`,
                  dimensions: [wM, hM, dM],
                  source: 'library',
                },
                children: [],
                metadata: {
                  canonicalItemId: `furn_${kind}_${Date.now().toString(36)}`,
                  canonicalRoomId: (zone as any)?.metadata?.canonicalRoomId ?? (zone as any)?.id ?? 'room_1',
                  kind,
                  category: String(itemSpec.category || 'furniture'),
                  mountType: String(itemSpec.mountType || 'floor'),
                  ...(styleId ? { styleId } : {}),
                  ...(itemSpec.furnitureFinish ? { furnitureFinish: itemSpec.furnitureFinish } : {}),
                },
              };
              const nextNodes: typeof state.nodes = { ...state.nodes, [newId]: newItemNode as any };
              const parentLvl = { ...(nextNodes[activeLvl] as any) };
              parentLvl.children = [...(parentLvl.children ?? []), newId];
              nextNodes[activeLvl] = parentLvl;
              fullSceneNodesRef.current[newId] = structuredClone(newItemNode);
              useScene.setState({ nodes: nextNodes, dirtyNodes: new Set([...(state.dirtyNodes ?? []), newId]) });
              studioStageStore.setSelectedEntity(newId, 'furniture');
              studioStageStore.bumpCustomizationVersion();
              sendToHost({
                type: 'ENTITY_SELECTED',
                pickKind: 'furniture',
                canonicalId: newItemNode.metadata.canonicalItemId,
                nodeId: newId,
                label: newItemNode.name,
                currentProps: newItemNode,
              });
            }
            break;
          }
        }
      } catch (err: unknown) {
        console.error('Error processing host message:', err);
        const errorMsg = err instanceof Error ? err.message : String(err);
        sendToHost({
          type: 'STUDIO_ERROR',
          code: 'MESSAGE_HANDLING_ERROR',
          message: errorMsg,
        });
      }
    };

    window.addEventListener('message', handleMessage);

    // Stage S: Collapse Pascal's left project_site sidebar by default and relay R3F scene picking/render events to host
    document.documentElement.dataset.hierarchyOpen = 'false';
    const onStageSEmit = (ev: Event) => {
      const detail = (ev as CustomEvent).detail;
      if (detail && typeof detail.type === 'string') {
        sendToHost(detail as StudioToHostMessage);
      }
    };
    window.addEventListener('stage-s-bridge-emit', onStageSEmit);

    const onCommitNodesEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<{
        nodeIds?: string[];
        undoSnapshot?: Record<string, any>;
        updatedNodes?: Record<string, any>;
      }>).detail;
      if (!detail) return;
      if (detail.undoSnapshot && Object.keys(detail.undoSnapshot).length > 0) {
        undoStackRef.current.push(detail.undoSnapshot);
        if (undoStackRef.current.length > 25) undoStackRef.current.shift();
      } else if (Array.isArray(detail.nodeIds) && detail.nodeIds.length > 0) {
        pushUndoSnapshot(detail.nodeIds);
      }
      if (detail.updatedNodes) {
        for (const [nid, updated] of Object.entries(detail.updatedNodes)) {
          if (fullSceneNodesRef.current[nid]) {
            fullSceneNodesRef.current[nid] = structuredClone(updated);
          }
        }
      }
      mutationEpochRef.current += 1;
      isHydratingRef.current = false;
      userEditActiveRef.current = true;
      studioStageStore.bumpCustomizationVersion();
    };
    window.addEventListener('argon-pascal-commit-nodes', onCommitNodesEvent);

    // Track user active editing intent (pointer interaction or keydown on canvas)
    const onUserInteraction = () => {
      mutationEpochRef.current += 1;
      userEditActiveRef.current = true;
    };
    window.addEventListener('pointerdown', onUserInteraction, { capture: true });
    window.addEventListener('keydown', onUserInteraction, { capture: true });

    // Track scene dirty state and debounced mutations strictly gated on user intent
    let prevDirty = false;
    const unsubscribeDirty = useScene.subscribe((state) => {
      const isDirty = (state.dirtyNodes?.size ?? 0) > 0;
      if (isDirty !== prevDirty) {
        prevDirty = isDirty;
        sendToHost({ type: 'SCENE_DIRTY', dirty: isDirty });
      }

      if (isHydratingRef.current) return;
      if (!userEditActiveRef.current) return;

      const currentHash = computeSceneContentHash(state.nodes);
      if (currentHash === lastSyncedHashRef.current) return;

      if (isDirty && state.nodes && Object.keys(state.nodes).length > 0) {
        if (mutationDebounceTimerRef.current) {
          clearTimeout(mutationDebounceTimerRef.current);
        }
        mutationDebounceTimerRef.current = setTimeout(() => {
          if (isHydratingRef.current) return;
          if (!userEditActiveRef.current) return;

          const freshHash = computeSceneContentHash(useScene.getState().nodes);
          if (freshHash === lastSyncedHashRef.current) return;

          lastSyncedHashRef.current = freshHash;
          userEditActiveRef.current = false;

          const curState = useScene.getState();
          mergeLiveEditsIntoFullScene(curState.nodes);
          const mergedNodes = structuredClone(fullSceneNodesRef.current);
          const bNode = Object.values(mergedNodes).find((n: any) => n?.type === 'building' || n?.id?.startsWith('building_')) as any;
          if (bNode) {
            const stageSnapshot = studioStageStore.getState();
            bNode.metadata = {
              ...(bNode.metadata ?? {}),
              sceneSettings: {
                ...((bNode.metadata?.sceneSettings as Record<string, unknown>) ?? {}),
                lightingPreset: stageSnapshot.lightingPreset,
                levelMode: currentLevelModeRef.current,
                wallMode: visualWallModeRef.current,
                showSiteContext: stageSnapshot.showSiteContext,
              },
            };
          }
          publishSyncStatus(mergedNodes);
          sendToHost({
            type: 'SCENE_MUTATED',
            scene: {
              nodes: mergedNodes,
              rootNodeIds: curState.rootNodeIds,
            },
            nodeCount: Object.keys(mergedNodes).length,
            syncOrigin: 'pascal-studio',
          });
        }, 500);
      }
    });

    // Track selection changes and notify host (never allow Pascal's own floor/zone click to overwrite a priority pick)
    let prevSelectedId: string | null = null;
    const unsubscribeSelection = useViewer.subscribe((viewerState) => {
      const selIds = viewerState.selection?.selectedIds ?? [];
      const currentId = selIds[0] ?? null;
      if (currentId !== prevSelectedId) {
        const stageState = studioStageStore.getState();
        const justPriorityPicked = performance.now() - stageState.lastPriorityPickAt < 1200;
        if (justPriorityPicked && stageState.selectedNodeId && currentId !== stageState.selectedNodeId) {
          return;
        }
        prevSelectedId = currentId;
        if (currentId) {
          const nodes = useScene.getState().nodes;
          const node = hasSceneNode(nodes, currentId) ? nodes[currentId] : undefined;
          if (node?.type === 'zone' && stageState.selectedPickKind && stageState.selectedPickKind !== 'room' && justPriorityPicked) {
            return;
          }
          const pickKind =
            node?.type === 'door'
              ? 'door'
              : node?.type === 'window'
                ? 'window'
                : node?.type === 'item'
                  ? 'furniture'
                  : node?.type === 'wall'
                    ? 'wall'
                    : 'room';
          studioStageStore.setSelectedEntity(currentId, pickKind);
          sendToHost({
            type: 'NODE_SELECTED',
            nodeId: currentId,
            nodeType: node?.type,
            nodeData: node,
          });
        } else if (!justPriorityPicked && !stageState.selectedNodeId) {
          sendToHost({
            type: 'NODE_SELECTED',
            nodeId: null,
          });
        }
      }
    });

    // Sync Zone-tool active flag so floating zone pins show ONLY in Pascal's Zone-editing tool
    const syncZoneToolFlag = () => {
      try {
        const ed = useEditor.getState();
        const isZoneTool = ed?.mode === 'build' && ed?.tool === 'zone';
        document.documentElement.dataset.zoneToolActive = isZoneTool ? 'true' : 'false';
      } catch {
        document.documentElement.dataset.zoneToolActive = 'false';
      }
    };
    syncZoneToolFlag();
    const unsubscribeZoneTool = useEditor.subscribe(syncZoneToolFlag);

    return () => {
      mounted = false;
      window.removeEventListener('message', handleMessage);
      window.removeEventListener('stage-s-bridge-emit', onStageSEmit);
      window.removeEventListener('argon-pascal-commit-nodes', onCommitNodesEvent);
      window.removeEventListener('pointerdown', onUserInteraction, { capture: true });
      window.removeEventListener('keydown', onUserInteraction, { capture: true });
      unsubscribeDirty();
      unsubscribeSelection();
      unsubscribeZoneTool();
      if (mutationDebounceTimerRef.current) {
        clearTimeout(mutationDebounceTimerRef.current);
      }
    };
  }, []);

  const memoizedViewerSceneSlot = useMemo(() => <ArchitecturalEnvironment />, []);

  const handleStudioError = (error: Error) => {
    sendToHost({
      type: 'STUDIO_ERROR',
      code: 'RENDER_ERROR',
      message: error.message,
    });
  };

  /**
   * Required host prop for @pascal-app/editor
   * Resolves immediately with starter scene in standalone mode (:5174).
   * In iframe mode, awaits LOAD_SCENE from host without fake starter fallback.
   */
  const handleEditorLoad = async () => {
    if (isStandalone) {
      return createStarterScene() as any;
    }

    if (pendingSceneRef.current) {
      const scene = pendingSceneRef.current;
      pendingSceneRef.current = null;
      return scene;
    }

    sendToHost({ type: 'STUDIO_READY', webgpuSupported: typeof navigator !== 'undefined' && Boolean((navigator as any).gpu) });

    return new Promise((resolve) => {
      onLoadResolverRef.current = (scene) => {
        resolve(scene);
      };
    });
  };

  const handleEditorSave = async () => {
    sendToHost({
      type: 'SCENE_DIRTY',
      dirty: false,
    });
  };

  if (initError) {
    return (
      <div className="flex h-screen w-screen flex-col items-center justify-center bg-slate-950 p-6 text-slate-100 font-mono">
        <div className="max-w-md rounded-xl border border-rose-500/60 bg-rose-950/40 p-6 shadow-xl">
          <h2 className="text-base font-bold text-rose-300">Pascal Plugin Initialization Failed</h2>
          <p className="mt-2 text-xs text-rose-200">{initError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full overflow-hidden bg-slate-950">
      <StudioErrorBoundary onError={handleStudioError}>
        {ready ? (
          viewMode === 'viewer' ? (
            <Viewer />
          ) : (
            <Editor
              onLoad={handleEditorLoad}
              onSave={handleEditorSave}
              viewerSceneSlot={memoizedViewerSceneSlot}
            />
          )
        ) : (
          <div className="flex h-full w-full items-center justify-center text-slate-400 font-mono text-xs">
            <div className="flex items-center gap-2">
              <span className="inline-block w-2 h-2 rounded-full bg-sky-400 animate-ping" />
              <span>Initializing Pascal 3D Studio...</span>
            </div>
          </div>
        )}
      </StudioErrorBoundary>
    </div>
  );
};

export default App;
