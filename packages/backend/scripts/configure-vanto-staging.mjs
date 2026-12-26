import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The signed-in Supabase CLI owns the management session. Its key output must
// stay off the terminal and must never be written into a browser build.
const projectRef = 'gmlzhawnucuvomqztpgz';
const url = `https://${projectRef}.supabase.co`;
const file = fileURLToPath(new URL('../.env.staging', import.meta.url));
const cli = process.argv[2] || 'supabase';
let keys;
try {
  keys = JSON.parse(execFileSync(cli, ['projects', 'api-keys', '--project-ref', projectRef, '-o', 'json'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));
} catch {
  throw new Error('The Supabase CLI must be signed in with access to the API keys for vanto-staging.');
}
const modern = keys.find(k => k.type === 'secret' && /^sb_secret_[A-Za-z0-9_-]+$/.test(k.api_key));
const legacy = keys.find(k => k.name === 'service_role' && /^eyJ[\w.-]+$/.test(k.api_key));
const key = (modern || legacy)?.api_key;
if (!key) throw new Error('Supabase did not return a usable server key for vanto-staging.');
const headers = { apikey: key };
if (!modern) headers.Authorization = `Bearer ${key}`;
const probe = await fetch(url + '/rest/v1/project_versions?select=version_number&limit=0', { headers });
if (!probe.ok) throw new Error(`Staging database access check returned HTTP ${probe.status}.`);

let config = '';
try {
  config = await readFile(file, 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const settings = new Map([
  ['DATABASE_PROVIDER', 'supabase'], ['SUPABASE_URL', url], ['SUPABASE_SERVICE_ROLE_KEY', key],
  ['BACKEND_HOST', '127.0.0.1'],
]);
if (!/^PORT=/m.test(config)) settings.set('PORT', '3006');
const lines = config.split(/\r?\n/).filter(line => line && !settings.has(line.split('=', 1)[0]));
for (const [name, value] of settings) lines.push(`${name}=${value}`);
const temp = file + '.' + randomUUID();
try {
  await writeFile(temp, '', { flag: 'wx', mode: 0o600 });
  if (process.platform === 'win32') {
    // Windows ignores POSIX owner-only modes. Restrict the empty file first.
    const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
    const sid = identity.match(/S-1-\d+(?:-\d+)+/i)?.[0];
    if (!sid) throw new Error('Could not determine the Windows account for the staging credentials.');
    execFileSync('icacls.exe', [temp, '/inheritance:r', '/grant:r', `*${sid}:F`], { stdio: 'pipe' });
  }
  await writeFile(temp, lines.join('\n') + '\n');
  await rename(temp, file);
} finally {
  await rm(temp, { force: true });
}
console.log('Saved verified vanto-staging credentials to the backend staging environment.');
