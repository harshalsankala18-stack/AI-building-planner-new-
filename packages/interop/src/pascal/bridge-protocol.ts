import type { PascalScene } from './canonical-to-pascal';
export {
  FURNITURE_STYLE_CATALOG,
  DOOR_STYLE_CATALOG,
  WINDOW_STYLE_CATALOG,
} from '@ai-floor-planner/core';

export type PascalScenePayload = PascalScene;

export interface LoadSceneMessage {
  type: 'LOAD_SCENE';
  projectId: string;
  scene: PascalScenePayload;
  readOnly?: boolean;
  activeLevelId?: string;
  revision?: number;
  forceSync?: boolean;
}

export interface RequestSaveMessage {
  type: 'REQUEST_SAVE';
  requestId: string;
}

export interface ImportIfcBufferMessage {
  type: 'IMPORT_IFC_BUFFER';
  fileName: string;
  buffer: ArrayBuffer;
}

export interface SetViewModeMessage {
  type: 'SET_VIEW_MODE';
  mode: 'edit' | 'viewer';
}

export interface PingMessage {
  type: 'PING';
}

export interface SelectLevelMessage {
  type: 'SELECT_LEVEL';
  levelId: string;
  isolate?: boolean;
}

export interface SetLevelModeMessage {
  type: 'SET_LEVEL_MODE';
  mode: 'solo' | 'stacked' | 'exploded' | 'manual';
}

export interface SetWallModeMessage {
  type: 'SET_WALL_MODE';
  mode: 'up' | 'cutaway' | 'down' | 'translucent';
}

export interface SetWalkthroughModeMessage {
  type: 'SET_WALKTHROUGH_MODE';
  enabled: boolean;
}

export interface SetMeasureModeMessage {
  type: 'SET_MEASURE_MODE';
  enabled: boolean;
}

export interface UpdateNodeMessage {
  type: 'UPDATE_NODE';
  nodeId: string;
  patch: Record<string, any>;
}

export interface DeleteNodeMessage {
  type: 'DELETE_NODE';
  nodeId: string;
}

export interface SetPausedMessage {
  type: 'SET_PAUSED';
  paused: boolean;
}

export interface SetLightingPresetMessage {
  type: 'SET_LIGHTING_PRESET';
  preset: 'morning' | 'midday' | 'golden' | 'evening';
}

export interface SetInteriorThemeMessage {
  type: 'SET_INTERIOR_THEME';
  themeId: string;
}

export interface ApplyCustomizationMessage {
  type: 'APPLY_CUSTOMIZATION';
  nodeId: string;
  nodeType: 'door' | 'window' | 'room' | 'wall' | 'item';
  patch: Record<string, unknown>;
}

export interface BulkCustomizeMessage {
  type: 'BULK_CUSTOMIZE';
  scope: 'all_doors' | 'all_windows' | 'room_type' | 'all_similar_furniture';
  roomType?: string;
  patch: Record<string, unknown>;
}

export interface ToggleHierarchyDrawerMessage {
  type: 'TOGGLE_HIERARCHY_DRAWER';
  open: boolean;
}

export interface CaptureStudioRenderMessage {
  type: 'CAPTURE_STUDIO_RENDER';
  requestId: string;
  width?: number;
  height?: number;
}

export interface Undo3DMessage {
  type: 'UNDO_3D';
}

export interface DuplicateNodeMessage {
  type: 'DUPLICATE_NODE';
  nodeId: string;
}

export interface PlaceElementMessage {
  type: 'PLACE_ELEMENT';
  elementType: 'door' | 'window' | 'item';
  roomId?: string;
  wallId?: string;
  item?: Record<string, unknown>;
}

export interface RequestThumbnailsMessage {
  type: 'REQUEST_THUMBNAILS';
  category: string;
}

export interface NudgeNodeMessage {
  type: 'NUDGE_NODE';
  nodeId: string;
  dxM: number;
  dzM: number;
}

export interface SetSiteContextVisibleMessage {
  type: 'SET_SITE_CONTEXT_VISIBLE';
  visible: boolean;
}

export type HostToStudioMessage =
  | LoadSceneMessage
  | RequestSaveMessage
  | ImportIfcBufferMessage
  | SetViewModeMessage
  | PingMessage
  | SelectLevelMessage
  | SetLevelModeMessage
  | SetWallModeMessage
  | SetWalkthroughModeMessage
  | SetMeasureModeMessage
  | UpdateNodeMessage
  | DeleteNodeMessage
  | SetPausedMessage
  | SetLightingPresetMessage
  | SetInteriorThemeMessage
  | ApplyCustomizationMessage
  | BulkCustomizeMessage
  | ToggleHierarchyDrawerMessage
  | CaptureStudioRenderMessage
  | Undo3DMessage
  | DuplicateNodeMessage
  | PlaceElementMessage
  | RequestThumbnailsMessage
  | NudgeNodeMessage
  | SetSiteContextVisibleMessage;

/** Alias used by Stage S UI components and protocol docs */
export type ParentToStudioMessage = HostToStudioMessage;

export interface StudioReadyMessage {
  type: 'STUDIO_READY';
  webgpuSupported: boolean;
}

export interface SceneLoadedMessage {
  type: 'SCENE_LOADED';
  nodeCount: number;
}

export interface SceneDirtyMessage {
  type: 'SCENE_DIRTY';
  dirty: boolean;
}

export interface SceneSavedPayloadMessage {
  type: 'SCENE_SAVED_PAYLOAD';
  requestId: string;
  scene: PascalScenePayload;
}

export interface IfcImportedMessage {
  type: 'IFC_IMPORTED';
  fileName: string;
  nodeCount: number;
}

export interface StudioErrorMessage {
  type: 'STUDIO_ERROR';
  code: string;
  message: string;
}

export interface SceneMutatedMessage {
  type: 'SCENE_MUTATED';
  scene: PascalScenePayload;
  syncOrigin?: string;
  nodeCount: number;
}

export interface NodeSelectedMessage {
  type: 'NODE_SELECTED';
  nodeId: string | null;
  nodeType?: string;
  nodeData?: any;
}

export interface HoverNodeMessage {
  type: 'HOVER_NODE';
  nodeId: string | null;
  nodeType?: string;
  label?: string;
  screenX?: number;
  screenY?: number;
  summary?: string;
}

export interface StudioRenderReadyMessage {
  type: 'STUDIO_RENDER_READY';
  requestId: string;
  dataUrl: string;
  width: number;
  height: number;
  byteSize: number;
  lightingPreset: string;
  error?: string;
}

export interface LightingPresetChangedMessage {
  type: 'LIGHTING_PRESET_CHANGED';
  preset: 'morning' | 'midday' | 'golden' | 'evening';
}

export interface EntitySelectedMessage {
  type: 'ENTITY_SELECTED';
  pickKind: 'door' | 'window' | 'furniture' | 'room';
  canonicalId?: string;
  nodeId: string | null;
  label: string;
  currentProps?: Record<string, any>;
  dimensionsM?: { width: number; depth: number; height: number };
}

export interface ThumbnailsReadyMessage {
  type: 'THUMBNAILS_READY';
  category: string;
  thumbnails: Record<string, string>;
}

export interface SelectionAnchorMessage {
  type: 'SELECTION_ANCHOR';
  nodeId: string | null;
  label?: string;
  dimensionsText?: string;
  screenX?: number;
  screenY?: number;
  visible: boolean;
}

export type StudioToHostMessage =
  | StudioReadyMessage
  | SceneLoadedMessage
  | SceneDirtyMessage
  | SceneSavedPayloadMessage
  | IfcImportedMessage
  | StudioErrorMessage
  | SceneMutatedMessage
  | NodeSelectedMessage
  | EntitySelectedMessage
  | HoverNodeMessage
  | StudioRenderReadyMessage
  | LightingPresetChangedMessage
  | ThumbnailsReadyMessage
  | SelectionAnchorMessage;

/** Alias used by Stage S UI components and protocol docs */
export type StudioToParentMessage = StudioToHostMessage;

const HOST_MESSAGE_TYPES: ReadonlySet<string> = new Set<HostToStudioMessage['type']>([
  'LOAD_SCENE',
  'REQUEST_SAVE',
  'IMPORT_IFC_BUFFER',
  'SET_VIEW_MODE',
  'PING',
  'SELECT_LEVEL',
  'SET_LEVEL_MODE',
  'SET_WALL_MODE',
  'SET_WALKTHROUGH_MODE',
  'SET_MEASURE_MODE',
  'UPDATE_NODE',
  'DELETE_NODE',
  'SET_PAUSED',
  'SET_LIGHTING_PRESET',
  'SET_INTERIOR_THEME',
  'APPLY_CUSTOMIZATION',
  'BULK_CUSTOMIZE',
  'TOGGLE_HIERARCHY_DRAWER',
  'CAPTURE_STUDIO_RENDER',
  'UNDO_3D',
  'DUPLICATE_NODE',
  'PLACE_ELEMENT',
  'REQUEST_THUMBNAILS',
  'NUDGE_NODE',
]);

const STUDIO_MESSAGE_TYPES: ReadonlySet<string> = new Set<StudioToHostMessage['type']>([
  'STUDIO_READY',
  'SCENE_LOADED',
  'SCENE_DIRTY',
  'SCENE_SAVED_PAYLOAD',
  'IFC_IMPORTED',
  'STUDIO_ERROR',
  'SCENE_MUTATED',
  'NODE_SELECTED',
  'ENTITY_SELECTED',
  'HOVER_NODE',
  'STUDIO_RENDER_READY',
  'LIGHTING_PRESET_CHANGED',
  'THUMBNAILS_READY',
  'SELECTION_ANCHOR',
]);

export function isHostMessage(data: unknown): data is HostToStudioMessage {
  if (typeof data !== 'object' || data === null) return false;
  const msg = data as { type?: unknown };
  return typeof msg.type === 'string' && HOST_MESSAGE_TYPES.has(msg.type);
}

export const isHostToStudioMessage = isHostMessage;

export function isStudioMessage(data: unknown): data is StudioToHostMessage {
  if (typeof data !== 'object' || data === null) return false;
  const msg = data as { type?: unknown };
  return typeof msg.type === 'string' && STUDIO_MESSAGE_TYPES.has(msg.type);
}

export const isStudioToHostMessage = isStudioMessage;

export function isValidBridgeOrigin(origin: string, allowedOrigins?: string[]): boolean {
  if (allowedOrigins && allowedOrigins.length > 0) {
    return allowedOrigins.includes(origin);
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    if (origin === window.location.origin) return true;
  }
  try {
    const url = new URL(origin);
    return (
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1' ||
      url.hostname === '::1'
    );
  } catch {
    return false;
  }
}
