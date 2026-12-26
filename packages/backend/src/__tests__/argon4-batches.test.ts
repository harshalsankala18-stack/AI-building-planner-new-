import { expect, it, vi } from 'vitest';
import { createPlanBatches } from '../api/plan-batches.js';
import type { IncomingMessage, ServerResponse } from 'node:http';

vi.mock('../api/auth-routes.js', () => ({
  sessionForRequest: (req: IncomingMessage) =>
    req.headers.authorization ? { user: { id: 'demo' }, token: req.headers.authorization } : undefined,
}));

function harness() {
  let time = 0;
  let finish = () => {};
  const generate = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ status: 422, json: { error: { message: 'infeasible' } } });
      }),
  );
  const route = createPlanBatches(() => time, generate as unknown as Parameters<typeof createPlanBatches>[1]);
  const create = {
    config: {
      generationSeed: 1,
      buildingShape: 'rectangular',
      units: [{ bhkType: '2BHK' }],
      projectId: 'old',
    },
    expectedBaseRevision: 0,
  };
  async function post(path = '', body: unknown = create, owner = 'first', beforeRead = () => {}) {
    let status = 0,
      data: any;
    const req = { headers: { authorization: owner }, method: 'POST' } as IncomingMessage;
    const res = { setHeader: vi.fn() } as unknown as ServerResponse;
    await route(
      req,
      res,
      new URL('http://localhost/api/projects/generation-batches' + path),
      {} as never,
      async () => {
        beforeRead();
        return JSON.stringify(body);
      },
      (_, code, message) => {
        status = code;
        data = message;
      },
    );
    return { status, data };
  }
  return {
    post,
    generate,
    expire: () => {
      time += 1800001;
    },
    finish: () => finish(),
  };
}
it('isolates projects and sessions, refuses stale and nonexistent pins, and expires during reads', async () => {
  const { post, expire, generate } = harness();
  expect((await post('', undefined, '')).status).toBe(401);
  const { status, data } = await post();
  expect(status).toBe(201);
  expect(data.projectId).not.toBe('old');
  const path = '/' + data.id;
  expect((await post(path + '/next', data, 'other')).status).toBe(404);
  expect((await post(path + '/next', { ...data, inputHash: 'old' })).status).toBe(409);
  expect((await post(path + '/replace', { ...data, keep: ['ghost'] })).status).toBe(409);
  expect((await post(path + '/apply', { ...data, candidateId: 'ghost' })).status).toBe(409);
  expect((await post(path + '/next', data, 'first', expire)).status).toBe(410);
  expect((await post(path + '/next', data)).status).toBe(404);
  expect(generate).not.toHaveBeenCalled();
});
it('serializes search and discards late work after cancellation', async () => {
  const { post, finish, generate } = harness();
  const { data } = await post();
  const path = '/' + data.id;
  const pending = post(path + '/next', data);
  await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
  expect((await post(path + '/next', data)).status).toBe(409);
  expect((await post(path + '/cancel', data)).status).toBe(200);
  finish();
  expect((await pending).status).toBe(410);
  expect((await post(path + '/next', data)).status).toBe(404);
});
it('bounds the number of pending drafts without taking another session’s slots', async () => {
  const { post } = harness();
  for (let i = 0; i < 4; i++) expect((await post()).status).toBe(201);
  expect((await post()).status).toBe(429);
  expect((await post('', undefined, 'second')).status).toBe(201);
});

it('replays a dropped response without another strategy attempt and enforces scope', async () => {
  const { post, finish, generate } = harness();
  const { data } = await post();
  const path = '/' + data.id + '/next';
  const body = { ...data, attemptId: '11111111-2222-4333-8444-555555555555' };
  expect((await post(path, { ...data, attemptId: 'bad' })).status).toBe(400);
  const pending = post(path, body);
  await vi.waitFor(() => expect(generate).toHaveBeenCalledOnce());
  finish();
  expect((await pending).data.reason).toBe('infeasible');
  expect((await post(path, body)).data).toMatchObject({ attempts: 1, reason: 'infeasible', replay: true });
  expect((await post(path, body, 'other')).status).toBe(404);
  expect((await post(path, { ...body, inputHash: 'old' })).status).toBe(409);
  expect(generate).toHaveBeenCalledOnce();
});
