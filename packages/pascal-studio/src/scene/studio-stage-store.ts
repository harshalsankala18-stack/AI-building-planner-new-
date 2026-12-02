import { useSyncExternalStore } from 'react';
import type { LightingPresetName } from './procedural-textures';

export type StageTPickKind = 'furniture' | 'door' | 'window' | 'room';

export interface RenderCaptureRequest {
  requestId: string;
  width: number;
  height: number;
}

interface StudioStageState {
  lightingPreset: LightingPresetName;
  customizationVersion: number;
  aoEnabled: boolean;
  showSiteContext: boolean;
  hoveredNodeId: string | null;
  selectedNodeId: string | null;
  selectedPickKind: StageTPickKind | null;
  lastPriorityPickAt: number;
  pendingRenderRequest: RenderCaptureRequest | null;
}

let state: StudioStageState = {
  lightingPreset: 'midday',
  customizationVersion: 0,
  aoEnabled: true,
  showSiteContext: false,
  hoveredNodeId: null,
  selectedNodeId: null,
  selectedPickKind: null,
  lastPriorityPickAt: 0,
  pendingRenderRequest: null,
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
};

export function useStudioStageStore<T>(selector: (s: StudioStageState) => T): T {
  return useSyncExternalStore(
    studioStageStore.subscribe,
    () => selector(studioStageStore.getState()),
    () => selector(studioStageStore.getState()),
  );
}
