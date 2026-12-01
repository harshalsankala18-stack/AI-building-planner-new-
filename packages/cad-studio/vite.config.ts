import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";

export default defineConfig({
  base: "/cad-studio/",
  plugins: [vue()],
  server: { host: "127.0.0.1" },
  resolve: {
    alias: {
      // The npm tarball exposes an incomplete development source entry for this subpath.
      "@mlightcad/cad-simple-viewer/file-open-panel": fileURLToPath(
        new URL(
          "./node_modules/@mlightcad/cad-simple-viewer/dist/cad-simple-viewer-file-open-panel.js",
          import.meta.url,
        ),
      ),
      "cad-editor-styles": fileURLToPath(
        new URL(
          "./node_modules/@mlightcad/cad-editor/dist/cad-editor.css",
          import.meta.url,
        ),
      ),
    },
  },
  optimizeDeps: {
    esbuildOptions: {
      plugins: [
        {
          name: "optional-editor-plugin-styles",
          setup(build) {
            // Vite 5 cannot import a virtual CSS path for an absent optional peer.
            build.onResolve(
              { filter: /^@mlightcad\/cad-(agent|script)-plugin\/style\.css$/ },
              (args) => ({ path: args.path, namespace: "unused-plugin-style" }),
            );
            build.onLoad(
              { filter: /.*/, namespace: "unused-plugin-style" },
              () => ({ contents: "export {}", loader: "js" }),
            );
          },
        },
      ],
    },
  },
  build: { target: "es2022" },
});
