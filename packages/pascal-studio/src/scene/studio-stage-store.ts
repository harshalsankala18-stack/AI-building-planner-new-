import { useSyncExternalStore } from 'react';
import type { SemanticQueryEvaluation } from '@ai-floor-planner/interop/bridge';
import type { LightingPresetName } from './procedural-textures';

export type StageTPickKind = 'furniture' | 'door' | 'window' | 'room' | 'wall';

export interface RenderCaptureRequest {
  requestId: string;
  width: number;
  height: number;
}

export interface WalkthroughSpawnPose {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  pitchRad?: number;
  roomId?: string;
  roomName?: string;
  levelId?: string;
}

export interface WalkthroughJumpRequest {
  roomId: string;
  zoneId?: string;
  at: number;
}

interface StudioStageState {
  lightingPreset: LightingPresetName;
  customizationVersion: number;
  aoEnabled: boolean;
  displayedLevels: { mode: 'solo' | 'stacked' | 'exploded' | 'manual'; levelId: string | null };
  showSiteContext: boolean;
  hoveredNodeId: string | null;
  selectedNodeId: string | null;
  selectedPickKind: StageTPickKind | null;
  lastPriorityPickAt: number;
  pendingRenderRequest: RenderCaptureRequest | null;
  // Stage W2 Digital Twin & Walkthrough states
  isolatedUnitId: string | null;
  showRoomLabels: boolean;
  semanticQueryResult: SemanticQueryEvaluation | null;
  roomLightsState: Record<string, boolean>;
  walkthroughProActive: boolean;
  walkthroughSpawn: WalkthroughSpawnPose | null;
  pendingWalkthroughJump: WalkthroughJumpRequest | null;
  ultraGiActive: boolean;
  bakedGlbUrl: string | null;
}

let state: StudioStageState = {
  lightingPreset: 'midday',
  customizationVersion: 0,
  aoEnabled: true,
  displayedLevels: { mode: 'solo', levelId: null },
  showSiteContext: false,
  hoveredNodeId: null,
  selectedNodeId: null,
  selectedPickKind: null,
  lastPriorityPickAt: 0,
  pendingRenderRequest: null,
  isolatedUnitId: null,
  showRoomLabels: false,
  semanticQueryResult: null,
  roomLightsState: {},
  walkthroughProActive: false,
  walkthroughSpawn: null,
  pendingWalkthroughJump: null,
  ultraGiActive: false,
  bakedGlbUrl: null,
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export const studioStageStore = {
  getState: (): StudioStageState => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  setLightingPreset: (preset: LightingPresetName): void => {
    if (state.lightingPreset === preset) return;
    state = { ...state, lightingPreset: preset };
    emit();
  },
  bumpCustomizationVersion: (): void => {
    state = { ...state, customizationVersion: state.customizationVersion + 1 };
    emit();
  },
  setAoEnabled: (aoEnabled: boolean): void => {
    if (state.aoEnabled === aoEnabled) return;
    state = { ...state, aoEnabled };
    emit();
  },
  setDisplayedLevels: (mode: StudioStageState['displayedLevels']['mode'], levelId: string | null): void => {
    if (state.displayedLevels.mode === mode && state.displayedLevels.levelId === levelId) return;
    state = { ...state, displayedLevels: { mode, levelId } };
    emit();
  },
  setShowSiteContext: (showSiteContext: boolean): void => {
    if (state.showSiteContext === showSiteContext) return;
    state = { ...state, showSiteContext };
    emit();
  },
  setHoveredNodeId: (hoveredNodeId: string | null): void => {
    if (state.hoveredNodeId === hoveredNodeId) return;
    state = { ...state, hoveredNodeId };
    emit();
  },
  setSelectedEntity: (nodeId: string | null, pickKind: StageTPickKind | null): void => {
    state = {
      ...state,
      selectedNodeId: nodeId,
      selectedPickKind: pickKind,
      lastPriorityPickAt: performance.now(),
    };
    emit();
  },
  requestCaptureRender: (req: RenderCaptureRequest): void => {
    state = { ...state, pendingRenderRequest: req };
    emit();
  },
  clearCaptureRender: (): void => {
    if (!state.pendingRenderRequest) return;
    state = { ...state, pendingRenderRequest: null };
    emit();
  },
  setIsolatedUnitId: (isolatedUnitId: string | null): void => {
    if (state.isolatedUnitId === isolatedUnitId) return;
    state = { ...state, isolatedUnitId };
    emit();
  },
  setShowRoomLabels: (showRoomLabels: boolean): void => {
    if (state.showRoomLabels === showRoomLabels) return;
    state = { ...state, showRoomLabels };
    emit();
  },
  setSemanticQueryResult: (semanticQueryResult: SemanticQueryEvaluation | null): void => {
    state = { ...state, semanticQueryResult };
    emit();
  },
  toggleRoomLights: (roomIds?: string[]): void => {
    const next = { ...state.roomLightsState };
    if (!roomIds || roomIds.length === 0) {
      const anyOn = Object.values(next).some(Boolean);
      for (const k of Object.keys(next)) {
        next[k] = !anyOn;
      }
      state = { ...state, roomLightsState: next };
      emit();
      return;
    }
    const currentlyAllOn = roomIds.every((id) => Boolean(next[id]));
    for (const id of roomIds) {
      next[id] = !currentlyAllOn;
    }
    state = { ...state, roomLightsState: next };
    emit();
  },
  setRoomLights: (roomIds: string[], on: boolean): void => {
    const next = { ...state.roomLightsState };
    for (const id of roomIds) {
      next[id] = on;
    }
    state = { ...state, roomLightsState: next };
    emit();
  },
  setWalkthroughProActive: (walkthroughProActive: boolean, spawn?: WalkthroughSpawnPose | null): void => {
    state = {
      ...state,
      walkthroughProActive,
      ...(spawn !== undefined ? { walkthroughSpawn: spawn } : {}),
      ...(!walkthroughProActive ? { pendingWalkthroughJump: null } : {}),
    };
    emit();
  },
  requestWalkthroughJump: (roomId: string, zoneId?: string): void => {
    state = {
      ...state,
      pendingWalkthroughJump: { roomId, zoneId, at: performance.now() },
    };
    emit();
  },
  clearWalkthroughJump: (): void => {
    if (!state.pendingWalkthroughJump) return;
    state = { ...state, pendingWalkthroughJump: null };
    emit();
  },
  setUltraGiActive: (ultraGiActive: boolean): void => {
    if (state.ultraGiActive === ultraGiActive) return;
    state = { ...state, ultraGiActive };
    emit();
  },
  setBakedGlbUrl: (bakedGlbUrl: string | null): void => {
    if (state.bakedGlbUrl === bakedGlbUrl) return;
    state = { ...state, bakedGlbUrl };
    emit();
  },
};

export function useStudioStageStore<T>(selector: (s: StudioStageState) => T): T {
  return useSyncExternalStore(
    studioStageStore.subscribe,
    () => selector(studioStageStore.getState()),
    () => selector(studioStageStore.getState()),
  );
}
