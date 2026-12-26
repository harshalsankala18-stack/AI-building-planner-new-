// Compile against the package's actual TSX entry point, independently of the host.
import { Editor, useEditor } from '@pascal-app/editor';
import { builtinPlugin } from '@pascal-app/nodes';
import type * as Host from '../src/editor-runtime.js';

export const editor: typeof Host.Editor = Editor;
export const store: typeof Host.useEditor = useEditor;

export const plugin: typeof Host.builtinPlugin = builtinPlugin;
