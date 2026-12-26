/**
 * Backend server bundler.
 *
 * Builds a single-file CJS bundle of the backend HTTP boundary (Phase 2 §36)
 * using esbuild's JS API from the hoisted store. Rationale, in one place:
 *  - Workspace package code emits extensionless ESM relative imports (bundler
 *    moduleResolution). Modern Node removes ESM directory/extension guessing,
 *    so raw emitted JS cannot run under node without rewriting every import.
 *  - Bundling resolves extensionless imports at build time, producing one
 *    runnable server file: packages/backend/dist-server/server.cjs.
 *
 * Usage:
 *   node scripts/bundle-backend.mjs        # build the bundle
 *   node scripts/bundle-backend.mjs --run  # build, then start the server
 */
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = path.join(root, 'packages', 'backend');
// Resolve esbuild explicitly from the pnpm store (no direct dependency exists).
const esbuildPkgDir = path.join(root, 'node_modules', '.pnpm', 'esbuild@0.21.5', 'node_modules', 'esbuild');
const require = createRequire(path.join(esbuildPkgDir, 'package.json'));
const esbuild = require('./lib/main.js');

mkdirSync(path.join(backend, 'dist-server'), { recursive: true });

const ignoreBrowserWasmPlugin = {
  name: 'ignore-browser-wasm-url',
  setup(build) {
    build.onResolve({ filter: /(\?url$|^esbuild-wasm($|\/))/ }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

const importMetaBanner =
  "var __importMetaUrl = typeof __filename === 'string' ? require('node:url').pathToFileURL(__filename).href : 'file:///server.cjs';";

await esbuild.build({
  entryPoints: [path.join(backend, 'src', 'server.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  keepNames: true,
  banner: { js: importMetaBanner },
  define: { 'import.meta.url': '__importMetaUrl' },
  external: ['@resvg/resvg-js', '*.node'],
  plugins: [ignoreBrowserWasmPlugin],
  outfile: path.join(backend, 'dist-server', 'server.cjs'),
  logLevel: 'warning',
});

await esbuild.build({
  entryPoints: [path.join(backend, 'src', 'jobs', 'windows-worker.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  keepNames: true,
  banner: { js: importMetaBanner },
  define: { 'import.meta.url': '__importMetaUrl' },
  external: ['@resvg/resvg-js', '*.node'],
  plugins: [ignoreBrowserWasmPlugin],
  outfile: path.join(backend, 'dist-server', 'windows-worker.cjs'),
  logLevel: 'warning',
});

console.log('Backend bundle written to packages/backend/dist-server/server.cjs & windows-worker.cjs');

// Ensure self-hosted web-ifc WASM runtime is colocated next to dist-server/server.cjs (zero CDN fetches)
const webIfcCandidates = [
  path.join(root, 'node_modules', 'web-ifc'),
  path.join(root, 'packages', 'bim-engine', 'node_modules', 'web-ifc'),
  path.join(root, 'packages', 'backend', 'node_modules', 'web-ifc'),
];
for (const dir of webIfcCandidates) {
  if (!existsSync(dir)) continue;
  for (const wasmName of ['web-ifc.wasm', 'web-ifc-node.wasm', 'web-ifc-mt.wasm']) {
    const src = path.join(dir, wasmName);
    if (existsSync(src)) {
      copyFileSync(src, path.join(backend, 'dist-server', wasmName));
    }
  }
  break;
}

// Colocate QuickJS release-sync WASM alongside server.cjs so @ifc-lite/sandbox executes cleanly in production bundle
const quickjsWasmCandidates = [
  path.join(root, 'node_modules', '.pnpm', '@jitl+quickjs-wasmfile-release-sync@0.32.0', 'node_modules', '@jitl', 'quickjs-wasmfile-release-sync', 'dist', 'emscripten-module.wasm'),
  path.join(root, 'node_modules', '@jitl', 'quickjs-wasmfile-release-sync', 'dist', 'emscripten-module.wasm'),
];
for (const qSrc of quickjsWasmCandidates) {
  if (existsSync(qSrc)) {
    copyFileSync(qSrc, path.join(backend, 'dist-server', 'emscripten-module.wasm'));
    break;
  }
}

// Colocate PBR furniture GLBs alongside dist-server/server.cjs for packaged headless Blender export
const furnitureSrcCandidates = [
  path.join(root, 'packages', 'pascal-studio', 'public', 'assets', 'furniture'),
  path.join(root, 'packages', 'frontend', 'dist', 'pascal-studio', 'assets', 'furniture'),
];
for (const fDir of furnitureSrcCandidates) {
  if (!existsSync(fDir)) continue;
  const targetDir = path.join(backend, 'dist-server', 'assets', 'furniture');
  mkdirSync(targetDir, { recursive: true });
  let copied = 0;
  for (const name of readdirSync(fDir)) {
    if (name.toLowerCase().endsWith('.glb')) {
      copyFileSync(path.join(fDir, name), path.join(targetDir, name));
      copied++;
    }
  }
  console.log(`Colocated ${copied} furniture GLBs into packages/backend/dist-server/assets/furniture`);
  break;
}

if (process.argv.includes('--run')) {
  const { fork } = await import('node:child_process');
  const envFile = path.join(root, '.env');
  fork(path.join(backend, 'dist-server', 'server.cjs'), {
    stdio: 'inherit',
    // Vite owns :3000 in development. A direct production start still honors PORT.
    env: process.env.npm_lifecycle_event === 'dev'
      ? { ...process.env, PORT: process.env.BACKEND_DEV_PORT || '4200' } : process.env,
    execArgv: existsSync(envFile) ? [...process.execArgv, '--env-file=' + envFile] : process.execArgv,
  });
} else if (process.argv.includes('--worker-windows')) {
  const { fork } = await import('node:child_process');
  fork(path.join(backend, 'dist-server', 'windows-worker.cjs'), { stdio: 'inherit' });
}
