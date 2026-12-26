import { Worker } from 'node:worker_threads';
import type { handleProjectGeneration } from './generation-routes.js';

type Result = Awaited<ReturnType<typeof handleProjectGeneration>>;
type Job = {
  body: unknown;
  resolve: (value: Result) => void;
  signal?: AbortSignal;
};

// Only for the direct server executable. Keep one CPU-bound solve active
// and bound queue residence within the existing HTTP deadline. No project
// repository, authentication token or provider is passed to a solver.
export function comparisonRunner(entry: string) {
  let busy = false;
  const queue: Job[] = [];
  function pump() {
    if (busy) return;
    const job = queue.shift();
    if (!job) return;
    busy = true;
    const { signal, body, resolve } = job;
    let thread: Worker | undefined;
    let done = false;
    function release() {
      busy = false;
      pump();
    }
    function finish(result: Result) {
      if (done) return;
      done = true;
      signal?.removeEventListener('abort', cancel);
      resolve(result);
      if (thread) void thread.terminate().then(release, release);
      else release();
    }
    function cancel() {
      finish({ status: 410, json: { error: { message: 'Comparison closed.' } } });
    }
    function fail() {
      finish({
        status: 503,
        json: { error: { message: 'Comparison solver unavailable. Retry this design.' } },
      });
    }
    if (signal?.aborted) return cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      thread = new Worker(entry, {
        workerData: { kind: 'argon-comparison', body },
        env: { NODE_ENV: 'production' },
      });
      thread.once('error', fail);
      thread.once('exit', fail);
      thread.once('message', finish);
    } catch {
      fail();
    }
  }
  return (
    body: unknown,
    _deps: Parameters<typeof handleProjectGeneration>[1],
    signal?: AbortSignal,
  ): Promise<Result> =>
    new Promise((resolve) => {
      if (queue.length >= 8)
        return resolve({
          status: 503,
          json: { error: { message: 'Comparison queue full. Retry shortly.' } },
        });
      const timeout = AbortSignal.timeout(150000);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const job: Job = {
        body,
        resolve: (value) => {
          stop.removeEventListener('abort', withdraw);
          resolve(
            timeout.aborted
              ? { status: 504, json: { error: { message: 'Comparison deadline reached.' } } }
              : value,
          );
        },
        signal: stop,
      };
      function withdraw() {
        const index = queue.indexOf(job);
        if (index >= 0) {
          queue.splice(index, 1);
          job.resolve({ status: 410, json: { error: { message: 'Comparison closed.' } } });
        }
      }
      queue.push(job);
      stop.addEventListener('abort', withdraw, { once: true });
      pump();
    });
}
