import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

test('isolated index preserves suppression and limits generation to compiled patterns', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'argon4-index-'));
  const db = join(dir, 'catalog.sqlite');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, ['scripts/argon4-references.mjs', ...args], {
        encoding: 'utf8',
        env: { ...process.env, ARGON_REFERENCE_INDEX: db },
      }),
    );
  const original = run('sync');
  assert.equal(original.changes, 129);
  assert.equal(run('sync').changes, 0);
  assert.equal(
    run('find', 'Pune', 'Greens').some((r) => r.id === 'P01'),
    true,
  );
  const query = ['suggest', 'curved_arc', '60000', '50000'];
  const suggestions = run(...query);
  assert.equal(suggestions.excludedExternal, 109);
  assert.deepEqual(
    suggestions.result.map((x) => x.id),
    ['fan-0', 'fan-1', 'fan-2', 'fan-3'],
  );
  run('disable', 'P01', 'test attribution withdrawal');
  run('disable', 'fan-0', 'test local exclusion');
  assert.equal(run('sync').changes, 0);
  assert.equal(
    run('find', 'Pune', 'Greens').some((r) => r.id === 'P01'),
    false,
  );
  assert.equal(run(...query).result[0].id, 'fan-1');
  assert.deepEqual(run('suggest', 'curved_arc', '7000', '50000').result, []);
});
