// Interactive local launch only. Test and CI servers retain their own environments.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const local = resolve(root, '.env');
const port = Number(process.env.LOCAL_PORT || 3001);
const store = resolve(process.argv[2] || process.env.LOCAL_OUTPUT_DIR || resolve(root, 'output'));
const staticDir = resolve(root, 'packages/frontend/dist');
const bundle = resolve(root, 'packages/backend/dist-server/server.cjs');
if (!existsSync(bundle) || !existsSync(resolve(staticDir, 'index.html'))) {
  throw new Error('Build the backend and frontend before launching the local app.');
}
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid LOCAL_PORT');
if (process.env.NODE_ENV === 'test' || process.env.CI || process.env.LOCAL_OFFLINE === '1') {
  process.env.GEMINI_API_KEY = '';
  process.env.GOOGLE_API_KEY = '';
} else if (existsSync(local)) {
  const config = parseEnv(readFileSync(local, 'utf8'));
  for (const key of ['GEMINI_API_KEY', 'BRIEF_INTERPRETER', 'PROVIDER_TIMEOUT_MS']) {
    if (!process.env[key]?.trim() && config[key]?.trim()) process.env[key] = config[key].trim();
  }
}
mkdirSync(store, { recursive: true });
Object.assign(process.env, {
  PORT: String(port), BACKEND_HOST: '127.0.0.1', STATIC_DIR: staticDir,
  LOCAL_OUTPUT_DIR: store, DATABASE_PROVIDER: 'local', STORAGE_PROVIDER: 'local',
  QUEUE_PROVIDER: 'local',
});
process.chdir(store);
createRequire(import.meta.url)(bundle).startBackendServer(port);
