// Local reference index for discovery and review. Node 22.13+ with node:sqlite.
// Run from repository root. The operational solver imports the same TypeScript
// pattern catalogue. No external document or uploaded plan is read by this tool.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildSync } from '../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild/lib/main.js';
const [command, ...args] = process.argv.slice(2);
const path = resolve(process.env.ARGON_REFERENCE_INDEX ?? '../outputs/argon4-references/catalog.sqlite');
mkdirSync(dirname(path), { recursive: true });
const db = new DatabaseSync(path);
db.exec(`
CREATE TABLE IF NOT EXISTS entries (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, label TEXT NOT NULL,
 role TEXT NOT NULL, family TEXT, rights TEXT NOT NULL, review TEXT NOT NULL,
 source TEXT NOT NULL, document TEXT NOT NULL, digest TEXT NOT NULL,
 details TEXT NOT NULL, retired INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS suppressed(id TEXT PRIMARY KEY,reason TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS development ON entries(document);
CREATE INDEX IF NOT EXISTS use_status ON entries(kind,rights,review,role,family);
`);
const rows = (sql, ...params) => db.prepare(sql).all(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);
const print = (obj) => console.log(JSON.stringify(obj, null, 2));
const eligible = 'retired=0 AND id NOT IN (SELECT id FROM suppressed)';
const operational = eligible + " AND kind='parametric' AND rights='ORIGINAL' AND review='SYNTHETIC'";
const sha = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const mod = async () => {
  const out = buildSync({
    entryPoints: ['packages/core/src/planning-patterns.ts'],
    bundle: true,
    target: 'node22',
    format: 'esm',
    write: false,
  });
  return import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].contents).toString('base64'));
};
try {
  if (command === 'sync') {
    const { patternCatalog } = await mod();
    const incoming = [],
      disabled = new Set();
    for (const file of ['plan-sources', 'engineering-register']) {
      const src = JSON.parse(readFileSync('docs/architecture/' + file + '.json', 'utf8'));
      for (const id of src.disabled) disabled.add(id);
      for (const r of src.records) {
        if (!/^[PR]\d\d$/.test(r.id) || r.rights !== 'METADATA_ONLY' || r.review !== 'UNVERIFIED')
          throw Error('Invalid external entry ' + r.id);
        incoming.push({ ...r, kind: file, source: r.url, family: null });
      }
    }
    for (const p of patternCatalog)
      incoming.push({
        ...p,
        kind: 'parametric',
        label: p.strategy,
        family: p.family ?? null,
        document: 'internal/' + p.id,
        source: 'packages/core/src/planning-patterns.ts',
      });
    if (new Set(incoming.map((x) => x.id)).size !== incoming.length) throw Error('Duplicate IDs');
    let changes = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const ids = new Set(incoming.map((r) => r.id));
      for (const row of rows('SELECT id FROM entries WHERE retired=0'))
        if (!ids.has(row.id)) changes += run('UPDATE entries SET retired=1 WHERE id=?', row.id).changes;
      for (const r of incoming) {
        changes += run(
          `INSERT INTO entries VALUES(?,?,?,?,?,?,?,?,?,?,?,0)
         ON CONFLICT(id) DO UPDATE SET kind=excluded.kind,label=excluded.label,
         role=excluded.role,family=excluded.family,rights=excluded.rights,
         review=excluded.review,source=excluded.source,document=excluded.document,
         digest=excluded.digest,details=excluded.details,retired=0
         WHERE entries.digest<>excluded.digest OR entries.retired<>0`,
          r.id,
          r.kind,
          r.label,
          r.role,
          r.family,
          r.rights,
          r.review,
          r.source,
          r.document,
          sha(r),
          JSON.stringify(r),
        ).changes;
      }
      for (const id of disabled) run("INSERT OR IGNORE INTO suppressed VALUES(?,'Source register')", id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    print({
      changes,
      counts: rows(
        'SELECT kind,rights,review,count(*) AS records,count(DISTINCT document) AS documents FROM entries WHERE ' +
          eligible +
          ' GROUP BY kind,rights,review',
      ),
    });
  } else if (command === 'find') {
    const terms = args.map((x) => x.toLowerCase());
    if (!terms.length) throw Error('Supply search text');
    print(
      rows(
        "SELECT id,label,role,source,rights,review,json_extract(details,'$.detail') AS detail FROM entries WHERE " +
          eligible +
          ' AND ' +
          terms.map(() => 'instr(lower(details),?)>0').join(' AND ') +
          ' ORDER BY id',
        ...terms,
      ),
    );
  } else if (command === 'disable') {
    const [id, ...reason] = args;
    if (!reason.length || !rows('SELECT id FROM entries WHERE id=?', id).length)
      throw Error('Supply registered ID and reason');
    run('INSERT OR REPLACE INTO suppressed VALUES(?,?)', id, reason.join(' '));
    print({ disabledInLocalIndex: id });
  } else if (command === 'suggest') {
    const [family, w, d] = args,
      widthMm = Number(w),
      depthMm = Number(d);
    if (!family || ![widthMm, depthMm].every((n) => Number.isSafeInteger(n) && n > 0))
      throw Error('Supply family widthMm depthMm');
    const { patternCatalog, retrievePatterns } = await mod();
    const allowed = new Map(
      rows('SELECT id,digest FROM entries WHERE ' + operational).map((r) => [r.id, r.digest]),
    );
    // Read only the compiled original patterns. Never execute a database payload.
    const source = patternCatalog.filter(
      (p) =>
        allowed.get(p.id) ===
        sha({
          ...p,
          kind: 'parametric',
          label: p.strategy,
          family: p.family ?? null,
          document: 'internal/' + p.id,
          source: 'packages/core/src/planning-patterns.ts',
        }),
    );
    const result = retrievePatterns(
      {
        family: family === 'site' ? undefined : family,
        role: family === 'site' ? 'site' : 'residential',
        widthMm,
        depthMm,
      },
      source,
    );
    print({
      excludedExternal: rows(
        "SELECT count(*) AS n FROM entries WHERE rights='METADATA_ONLY' AND retired=0",
      )[0].n,
      result: result.map(({ pattern, aspectError, explanation }) => ({
        id: pattern.id,
        aspectError,
        explanation,
      })),
    });
  } else
    throw Error(
      'Use sync, find <terms>, disable <id> <reason>, or suggest <family|site> <widthMm> <depthMm>',
    );
} finally {
  db.close();
}
