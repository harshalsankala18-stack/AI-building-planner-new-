import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, it, vi } from 'vitest';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { createProjectRepositoryFromEnv } from '../persistence/project-repository.js';
import { createBackendServer } from '../server.js';
import { createObjectStorageFromEnv } from '../storage/object-storage.js';

it('rejects an unsigned backend download before reading private S3 storage', async () => {
  const storage = createObjectStorageFromEnv({
    STORAGE_PROVIDER: 's3', S3_BUCKET: 'example', AWS_REGION: 'ap-southeast-2',
  });
  const read = vi.spyOn(storage, 'getObject').mockResolvedValue(Buffer.from('private'));
  const server = createBackendServer({ gemini: null, storage });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const port = (server.address() as AddressInfo).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/storage/download?key=verification/example.bin`);
    expect(res.status).toBe(403);
    expect(read).not.toHaveBeenCalled();
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it.runIf(process.env.RUN_STAGING_S3 === '1')('round-trips a private staging artifact and rejects an unsigned read', async () => {
  expect(process.env.S3_BUCKET).toMatch(/^vanto-staging-artifacts-/);
  expect(process.env.AWS_REGION).toBe('ap-southeast-2');
  const storage = createObjectStorageFromEnv();
  expect(storage.providerName).toBe('s3');
  const key = `verification/${randomUUID()}.bin`;
  const body = randomBytes(1024);
  const expectedHash = createHash('sha256').update(body).digest('hex');
  const stored = await storage.putObject({ key, body, contentType: 'application/octet-stream' });
  try {
    expect(stored).toEqual({ key, byteSize: body.length, sha256: expectedHash });
    expect(await storage.getObject(key)).toEqual(body);
    const signedUrl = new URL(await storage.getSignedDownloadUrl(key, 60));
    expect(signedUrl.hostname).toBe(`${process.env.S3_BUCKET}.s3.ap-southeast-2.amazonaws.com`);
    const signed = await fetch(signedUrl, { redirect: 'error' });
    expect(signed.status).toBe(200);
    expect(Buffer.from(await signed.arrayBuffer())).toEqual(body);
    signedUrl.search = '';
    const unsigned = await fetch(signedUrl, { redirect: 'error' });
    expect(unsigned.status).toBe(403);
    expect(await unsigned.text()).toContain('<Code>AccessDenied</Code>');
  } finally {
    await storage.deleteObject(key);
  }
  expect(await storage.hasObject(key)).toBe(false);
}, 60_000);

it.runIf(process.env.RUN_STAGING_CAD_S3 === '1')('serves the saved private DXF through the running staging backend', async () => {
  const api = 'http://127.0.0.1:3006/api';
  expect(process.env.SUPABASE_URL).toBe('https://gmlzhawnucuvomqztpgz.supabase.co');
  expect(process.env.AWS_PROFILE).toBe('vanto-staging-storage');
  const capabilities = await (await fetch(api + '/health/capabilities')).json();
  expect(capabilities).toMatchObject({ storageProvider: 's3', databaseProvider: 'supabase' });
  const json = { 'Content-Type': 'application/json' };
  const login = await fetch(api + '/auth/login', {
    method: 'POST', headers: json, redirect: 'error',
    body: JSON.stringify({ email: process.env.DEMO_USER_EMAIL, password: process.env.DEMO_USER_PASSWORD }),
  });
  expect(login.status).toBe(200);
  const { token, user } = await login.json();
  const headers = { ...json, Authorization: 'Bearer ' + token };
  const projectId = 'proj_storage_check_' + randomUUID();
  const building = { ...createMockCanonicalBuilding(), projectId, name: 'Temporary storage verification' };
  const repo = createProjectRepositoryFromEnv();
  expect(repo.providerName).toBe('supabase');
  const floor = building.floors[0]!.id;
  const url = `${api}/projects/${projectId}/cad-dxf/${floor}`;
  let uploaded = false;
  try {
    await repo.commitProjectRevision(projectId, { building, expectedBaseRevision: 0, source: 'seed' });
    const initial = await fetch(url + '?fresh=true', { headers });
    expect(initial.status).toBe(200);
    const { revision, dxfText } = await initial.json();
    const edited = String(dxfText).replace(/(ENTITIES\r?\n)/, '$1  0\nLINE\n  8\nA-FURN\n 10\n123\n 20\n100\n 11\n210\n 21\n250\n');
    expect(edited).not.toBe(dxfText);
    const upload = await fetch(url, {
      method: 'PUT', headers, body: JSON.stringify({ baseRevision: revision, dxfText: edited }),
    });
    expect(upload.status).toBe(200);
    uploaded = true;
    const saved = await fetch(url, { headers });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ source: 'saved-cad', dxfText: edited });
    const digest = createHash('sha256').update(JSON.stringify([user.id, projectId, floor, revision])).digest('hex');
    const key = `private-cad/${digest}.json`;
    const bucket = process.env.S3_BUCKET!;
    const client = new S3Client({ region: process.env.AWS_REGION, profile: process.env.AWS_PROFILE });
    const stored = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    expect(stored.ServerSideEncryption).toBe('AES256');
    const anonymous = await fetch(`https://${bucket}.s3.ap-southeast-2.amazonaws.com/${key}`);
    expect(anonymous.status).toBe(403);
    expect(await anonymous.text()).toContain('<Code>AccessDenied</Code>');
    expect((await fetch(url)).status).toBe(401);
    expect((await fetch(api + '/storage/download?key=' + encodeURIComponent(key))).status).toBe(403);
  } finally {
    try {
      if (uploaded) expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(200);
    } finally {
      expect(await repo.deleteProject(projectId)).toBe(true);
      await fetch(api + '/auth/logout', { method: 'POST', headers });
    }
  }
}, 60_000);
