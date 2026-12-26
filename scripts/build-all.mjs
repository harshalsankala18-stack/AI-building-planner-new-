import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(cmd, cwd = root) {
  console.log(`\n> [build-all] Running: ${cmd}`);
  execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env } });
}

// Vite empties its output directory before writing. A locked embedded studio on
// Windows could leave the live app half deleted. Assemble the whole tree first.
function buildFrontend() {
  const frontend = path.join(root, 'packages', 'frontend');
  const cache = path.join(frontend, '.cache');
  mkdirSync(cache, { recursive: true });
  const staging = mkdtempSync(path.join(cache, 'production-'));
  const next = path.join(staging, 'next');
  const previous = path.join(staging, 'previous');
  const dist = path.join(frontend, 'dist');
  let published = false;
  try {
    run(`pnpm --filter @ai-floor-planner/frontend run build --outDir .cache/${path.basename(staging)}/next`);
    console.log('\n[5/6] Embedding Pascal and CAD studios...');
    for (const studio of ['pascal-studio', 'cad-studio']) {
      cpSync(path.join(root, 'packages', studio, 'dist'), path.join(next, studio), { recursive: true });
    }
    for (const app of ['', 'pascal-studio', 'cad-studio']) {
      if (!existsSync(path.join(next, app, 'index.html'))) throw new Error(`Missing ${app || 'frontend'} index.html`);
    }
    if (existsSync(dist)) renameSync(dist, previous);
    try {
      renameSync(next, dist);
      published = true;
    } catch (error) {
      if (existsSync(previous)) renameSync(previous, dist);
      throw error;
    }
  } finally {
    // Keep the last good package available if Windows also blocked the rollback.
    if (published || !existsSync(previous)) {
      try {
        rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch (error) {
        console.warn(`Could not clear old build in ${staging}: ${error.message}`);
      }
    }
  }
}

console.log('================================================================');
console.log('  AI Floor Planner SaaS — Unified Production Build Pipeline     ');
console.log('================================================================');

try {
  // 0. Ensure 3D PBR furniture assets are generated
  console.log('\n[0/6] Generating PBR 3D furniture & lighting assets...');
  run('node scripts/generate-furniture-glbs.mjs');

  // 1. Build @ai-floor-planner/interop
  console.log('\n[1/6] Building @ai-floor-planner/interop (TypeScript library)...');
  run('pnpm --filter @ai-floor-planner/interop build');

  // 2. Build @ai-floor-planner/ai-orchestration
  console.log('\n[2/6] Building @ai-floor-planner/ai-orchestration...');
  run('pnpm --filter @ai-floor-planner/ai-orchestration build');
  run('pnpm --filter @ai-floor-planner/structural-engine build');
  run('pnpm --filter @ai-floor-planner/bim-engine build');
  run('pnpm exec tsc -b packages/renderer packages/projection-3d');

  // 3. Build @ai-floor-planner/pascal-studio (React 19 Vite Sub-App)
  console.log('\n[3/6] Building @ai-floor-planner/pascal-studio (React 19 Vite app)...');
  run('pnpm --filter @ai-floor-planner/pascal-studio build');

  run('pnpm --filter @ai-floor-planner/cad-studio build');

  // 4. Build @ai-floor-planner/frontend (React 18 Production SPA)
  console.log('\n[4/6] Building @ai-floor-planner/frontend (React 18 SPA)...');
  buildFrontend();

  // 6. Bundle backend server & workers
  console.log('\n[6/6] Bundling Backend Server & Worker processes...');
  run('node scripts/bundle-backend.mjs');

  console.log('\n================================================================');
  console.log('  Unified Production Build Pipeline COMPLETED SUCCESSFULLY!    ');
  console.log('================================================================\n');
} catch (error) {
  console.error('\nBuild pipeline failed:', error);
  process.exit(1);
}
