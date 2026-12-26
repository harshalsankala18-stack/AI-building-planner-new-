import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const shapes = [
  'rectangular',
  'curved_arc',
  'cruciform_plus',
  't_shape',
  'u_shape',
  'h_shape',
  'l_shape',
  'c_shape_courtyard',
  'o_shape_donut',
  'triangle_wedge',
  'y_shape_triwing',
  'butterfly_pinwheel',
  's_shape_serpentine',
];
const names = [];
for (const shape of shapes)
  for (const site of ['rectangle', 'skew', 'concave'])
    for (const n of [3, 4, 6])
      for (const mode of ['offline', 'controlled'])
        for (const seed of [1, 2, 3]) names.push([shape, site, n, mode, seed].join('-'));
const hash = '1234567890abcdef'.repeat(4);
const row = {
  id: 'rectangular-rectangle-4-offline-1',
  shape: 'rectangular',
  seed: 1,
  n: 4,
  site: 'rectangle',
  guided: false,
  hash,
  qualified: 1,
  firstMs: 1,
  totalMs: 2,
  peakRssKiB: 123,
  calls: 0,
  trials: [{ status: 200, reason: null, actualShapes: ['rectangular'], pairs: [] }],
};
function check(t, receipt, edit = (ids) => ids) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argon4-receipt-'));
  const file = path.join(root, 'matrix-' + hash.slice(0, 16) + '.jsonl');
  t.after(() => {
    for (const suffix of ['', '.remaining.json', '.summary.json']) fs.rmSync(file + suffix, { force: true });
    fs.rmdirSync(root);
  });
  fs.writeFileSync(file, JSON.stringify(receipt) + '\n');
  fs.writeFileSync(file + '.remaining.json', JSON.stringify(edit(names.filter((s) => s !== row.id))));
  const proc = spawnSync(process.execPath, [fileURLToPath(new URL('./argon4-report.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: { ...process.env, ARGON_RESULTS: root },
  });
  if (proc.error) throw proc.error;
  if (proc.status !== 0) return proc.stderr;
  return JSON.parse(fs.readFileSync(file + '.summary.json', 'utf8'));
}
test('tracks real denominators without crediting unexecuted controls', (t) => {
  const result = check(t, row);
  assert.equal(result.remaining, 701);
  assert.equal(result.controls.requests, 1);
  assert.equal(result.controls.expected, 13);
  assert.equal(result.mixes[6].fourOptionRate, null);
});
test('detects fabricated ID coverage and a missing pairwise comparison', (t) => {
  assert.match(
    check(t, row, (ids) => ['unknown', ...ids.slice(1)]),
    /Unexpected matrix ID/,
  );
  assert.match(
    check(t, { ...row, qualified: 2, trials: [...row.trials, ...row.trials] }),
    /Invalid matrix or comparison/,
  );
});
test('detects absent measured shapes and signed-off duplicates', (t) => {
  const first = row.trials[0];
  assert.deepEqual(
    check(t, { ...row, trials: [{ ...first, actualShapes: [] }] }).summary.acceptedLabelMismatches,
    [row.id],
  );
  assert.match(
    check(t, { ...row, qualified: 2, trials: [first, { ...first, pairs: [{ distinct: false }] }] }),
    /Invalid matrix or comparison/,
  );
});
