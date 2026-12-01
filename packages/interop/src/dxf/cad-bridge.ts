export interface CadFloorDocument {
  floorId: string;
  revision: string;
  dxfText: string;
  filename: string;
  source: 'saved-cad' | 'generated-from-2d';
  layerCount: number;
  entityCount: number;
  layerNames: string[];
  updatedAt: string;
}

export type CadHostMessage =
  | ({
      type: 'LOAD_DXF';
      projectId: string;
      floorName: string;
      forceReload?: boolean;
    } & Pick<CadFloorDocument, 'floorId' | 'revision' | 'filename' | 'dxfText'>)
  | { type: 'REQUEST_DXF_SNAPSHOT'; requestId: string }
  | { type: 'RUN_COMMAND'; command: string }
  | { type: 'SET_THEME'; theme: 'dark' | 'light' };

export type CadStudioMessage =
  | { type: 'CAD_READY' }
  | ({ type: 'CAD_LOADED' } & Pick<
      CadFloorDocument,
      'floorId' | 'revision' | 'layerCount' | 'entityCount' | 'layerNames'
    >)
  | { type: 'CAD_DIRTY_STATE'; dirty: boolean }
  | {
      type: 'CAD_EXPORTED_DXF';
      requestId: string;
      floorId: string;
      dxfText: string;
      filename: string;
    }
  | { type: 'CAD_ERROR'; message: string };
