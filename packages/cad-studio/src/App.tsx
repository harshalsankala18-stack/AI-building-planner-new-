import {
  createApp,
  defineComponent,
  h,
  ref,
  onMounted,
  onBeforeUnmount,
  nextTick,
} from "vue";
import ElementPlus from "element-plus";
import { MlCadViewer, i18n } from "@mlightcad/cad-editor";
import {
  AcApDocManager,
  layoutBackgroundColorFromRgb,
  AcApSettingManager,
  AcApPaletteService,
  AcApOpenViewMode,
  AcEdOpenMode,
} from "@mlightcad/cad-simple-viewer";
import { FontManager } from "@mlightcad/mtext-renderer";
import type {
  CadHostMessage,
  CadStudioMessage,
} from "@ai-floor-planner/interop/cad-bridge";
import "element-plus/dist/index.css";
import "cad-editor-styles";
import "./workspace.css";

const origin = location.origin;
const notify = (message: CadStudioMessage) =>
  window.parent.postMessage(message, origin);
AcApSettingManager.configure({ storageKey: "vanto-cad-studio-settings" });
AcApSettingManager.instance.apply(
  {
    isShowCommandLine: true,
    isShowRibbon: true,
    isShowCoordinate: true,
    isShowToolbar: true,
    isShowLanguageSelector: false,
  },
  { persist: false },
);
FontManager.instance.setDefaultFonts(["Roboto"]);
FontManager.instance.setSymbolFonts(["Roboto"]);

type Load = Extract<CadHostMessage, { type: "LOAD_DXF" }>;
const App = defineComponent({
  setup() {
    const theme = ref<"light" | "dark">("dark");
    let active: Load | undefined;
    let loadedDocument: typeof AcApDocManager.instance.curDocument | undefined;
    const paper = () => (theme.value === "dark" ? 0x252a30 : 0xfcfbf7);
    let dockResize: ResizeObserver | undefined;
    let detach: (() => void) | undefined;
    let queue = Promise.resolve();
    async function receive(message: CadHostMessage) {
      const manager = AcApDocManager.instance;
      if (message.type === "SET_THEME") {
        theme.value = message.theme;
        manager.curView.backgroundColor = paper();
      } else if (message.type === "LOAD_DXF") {
        detach?.();
        active = undefined;
        const bytes = new TextEncoder().encode(message.dxfText);
        const ok = await manager.openDocument(message.filename, bytes.buffer, {
          mode: AcEdOpenMode.Write,
          openViewMode: AcApOpenViewMode.Extents,
          convertInvisibleLayers: true,
          sysVars: { modelbkcolor: layoutBackgroundColorFromRgb(paper()) },
        });
        if (!ok) throw new Error("Could not open the floor drawing.");
        const previous = loadedDocument;
        loadedDocument = manager.curDocument;
        if (previous && previous !== loadedDocument)
          await manager.closeDocument(previous);
        const db = loadedDocument.database;
        const changes = [
          db.events.entityAppended,
          db.events.entityModified,
          db.events.entityErased,
          db.events.layerAppended,
          db.events.layerModified,
          db.events.layerErased,
        ];
        const dirty = () => notify({ type: "CAD_DIRTY_STATE", dirty: true });
        changes.forEach((event) => event.addEventListener(dirty));
        detach = () =>
          changes.forEach((event) => event.removeEventListener(dirty));
        active = message;
        const layerNames = Array.from(
          db.tables.layerTable.newIterator(),
          (layer) => layer.name,
        );
        const view = manager.curView;
        // Floor drawings are authored in model space, including files with a saved paper layout.
        db.currentSpaceId = db.tables.blockTable.modelSpace.objectId;
        manager.setActiveLayout(view, db);
        view.ensureLayoutEntitiesLoaded(
          db.tables.blockTable.modelSpace.objectId,
          { forceIfEmpty: true },
        );
        await view.waitUntilIdle(10000);
        view.zoomToFitDrawing();

        AcApPaletteService.openNamedTab("entityProperties");
        AcApPaletteService.openNamedTab("layers");
        await nextTick();
        const dock = document.querySelector<HTMLElement>(
          ".ml-tool-palette-dialog",
        );
        dockResize?.disconnect();
        if (dock) {
          const syncDock = () => {
            const rect = dock.getBoundingClientRect();
            const left = rect.left < 3 && rect.height > 0 ? rect.width : 0;
            document.documentElement.style.setProperty(
              "--cad-dock-left",
              left + "px",
            );
          };
          syncDock();
          dockResize = new ResizeObserver(syncDock);
          dockResize.observe(dock);
        }
        manager.curView.backgroundColor = paper();
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        view.zoomToFitDrawing();
        notify({
          type: "CAD_LOADED",
          floorId: message.floorId,
          revision: message.revision,
          entityCount: Array.from(db.tables.blockTable.modelSpace.newIterator())
            .length,
          layerCount: layerNames.length,
          layerNames,
        });
      } else if (message.type === "REQUEST_DXF_SNAPSHOT" && active) {
        if (manager.curDocument !== loadedDocument)
          throw new Error(
            "Select the active project floor drawing before saving.",
          );
        const dxfText = loadedDocument.database.dxfOut(
          active.filename,
          12,
          "AC1032",
          { format: "ascii" },
        );
        if (typeof dxfText !== "string")
          throw new Error("Could not serialize the drawing as ASCII DXF.");
        notify({
          type: "CAD_EXPORTED_DXF",
          requestId: message.requestId,
          floorId: active.floorId,
          filename: active.filename,
          dxfText,
        });
      } else if (message.type === "RUN_COMMAND" && active) {
        await manager.executeCommandString(message.command);
      }
    }
    function handle(event: MessageEvent<CadHostMessage>) {
      if (
        event.origin !== origin ||
        event.source !== window.parent ||
        !event.data
      )
        return;
      queue = queue
        .then(() => receive(event.data))
        .catch((e) =>
          notify({
            type: "CAD_ERROR",
            message: e instanceof Error ? e.message : "CAD operation failed.",
          }),
        );
    }
    onMounted(() => window.addEventListener("message", handle));
    onBeforeUnmount(() => {
      window.removeEventListener("message", handle);
      dockResize?.disconnect();
      detach?.();
    });
    return () =>
      h(MlCadViewer, {
        locale: "en",
        mode: AcEdOpenMode.Write,
        theme: theme.value,
        baseUrl: "/cad-studio/cad-data/",
        useMainThreadDraw: true,
        disableExport: true,
        onCreate: () => notify({ type: "CAD_READY" }),
      });
  },
});
createApp(App).use(ElementPlus).use(i18n).mount("#app");
