import type { ComponentType, ReactNode } from 'react';

// @pascal-app/editor 1.1.6 ships raw TSX. Describe only the API consumed by this host.
// The contract test compares these signatures directly to the installed source.
export interface EditorScene {
  nodes: Record<string, unknown>;
  rootNodeIds: string[];
  collections?: Record<string, unknown>;
  materials?: Record<string, unknown>;
  installedPlugins?: string[];
}

export interface EditorProps {
  viewerSceneSlot?: ReactNode;
  onLoad?: () => Promise<EditorScene | null>;
  onSave?: (scene: EditorScene, options?: { keepalive?: boolean }) => Promise<void>;
}

export const Editor: ComponentType<EditorProps>;
export const useEditor: {
  getState(): {
    mode: string;
    tool: string | null;
    setFirstPersonMode(enabled: boolean): void;
  };
  subscribe(listener: () => void): () => void;
};
export const builtinPlugin: import('@pascal-app/core').Plugin;
