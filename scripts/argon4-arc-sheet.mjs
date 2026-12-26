// Evidence sheet from one recorded Arc wizard batch and its applied revision.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Resvg } = require('../node_modules/.pnpm/@resvg+resvg-js@2.6.2/node_modules/@resvg/resvg-js');
const dir = path.resolve(process.argv[2]);
const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const responses = fs
  .readdirSync(dir)
  .filter((x) => /^web-POST-\d+.json$/.test(x))
  .sort()
  .map(read)
  .filter((x) => x.candidate);
const saved = read(process.argv[3] ?? 'reopened.json');
assert.equal(responses.length, 4);
assert.equal(new Set(responses.map((x) => x.id)).size, 1);
const plans = responses.map((x) => x.candidate).sort((a, b) => a.seed - b.seed);
assert.deepEqual(
  plans.map((x) => x.seed),
  [1, 2, 3, 4],
);
const selected = plans.findIndex((x) => x.hash === saved.geometryHash);
assert.ok(selected >= 0);
assert.deepEqual(plans[selected].building.floors, saved.building.floors);
const coreTraces = new Set();
const ink = '#132e42';
const label = (x, y, value, size = 16, color = ink, weight = 400) =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" font-family="Arial" font-size="' +
  size +
  '" fill="' +
  color +
  '" font-weight="' +
  weight +
  '">' +
  value +
  '</text>';
const outer = saved.building.site.parcel?.outerMm;
const gross = outer?.reduce((sum, p, i) => {
  const q = outer[(i + 1) % outer.length];
  return sum + p.x * q.y - p.y * q.x;
}, 0);
const site = outer?.length
  ? outer.length + ' vertices, ' + (Math.abs(gross) / 2e6).toFixed(3) + ' m² gross'
  : 'Site area unverified';
const sizing = saved.building.metadata.areaAssessment?.status;
const reference = plans[0].building.floors.find((f) => f.apartmentUnits?.length);
const access = (d) => [...d.connectsRooms].sort().join('|') + '/' + d.type;
const referenceAccess = new Set(reference.doors.map(access));
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1360" height="982"><rect width="1360" height="982" fill="#f2f4f4"/>';
svg +=
  label(38, 43, 'ARGON4    /    Curved apartments', 27, ink, 700) +
  label(
    38,
    75,
    'First residential floor    •    ' +
      site +
      '    •    ' +
      (sizing === 'AUTOMATIC' ? 'Automatic sizing' : 'See area ledger') +
      '    •    Orange rings show door connections differing from A',
    17,
  );
for (const [i, c] of plans.entries()) {
  const b = c.building,
    f = b.floors.find((x) => x.apartmentUnits?.length);
  assert.equal(f.buildingShape, 'curved_arc');
  const pts = f.boundary.points;
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs),
    y0 = Math.min(...ys);
  const scale = 536 / 56000;
  const x = 34 + (i % 2) * 654,
    y = 102 + Math.floor(i / 2) * 418;
  const active = i === selected;
  const accent = active ? '#087967' : ink;
  svg +=
    '<g transform="translate(' +
    x +
    ' ' +
    y +
    ')"><rect width="638" height="400" rx="14" fill="white" stroke="' +
    (active ? accent : '#dce4e4') +
    '" stroke-width="' +
    (active ? 3 : 1) +
    '"/>';
  svg += label(
    24,
    37,
    'ABCD'[i] +
      '    ' +
      ['Central arrival', 'Paired lobbies', 'End stairs and central lifts', 'Distributed stairs and lifts'][
        i
      ],
    21,
    accent,
    700,
  );
  if (active) svg += label(476, 37, 'REOPENED  ·  V' + Number(saved.revision), 14, accent, 700);
  const cores = [];
  for (const r of f.rooms) {
    const index = f.apartmentUnits.findIndex((a) => a.id === r.unitId);
    const type = ['staircase', 'lift'].includes(r.type);
    const fill = type
      ? r.type === 'lift'
        ? '#007366'
        : ink
      : r.spaceUse === 'VOID' || r.openToSky
        ? '#ffffff'
        : (['#95cdd6', '#99c8b7', '#f4c480', '#df9e79'][index] ?? '#e2e7ee');
    const points = r.boundary.points.map((p) => [51 + (p.x - x0) * scale, 59 + (p.y - y0) * scale]);
    svg +=
      '<polygon points="' +
      points.map((p) => p.join(',')).join(' ') +
      '" fill="' +
      fill +
      '" stroke="#42596a" stroke-width=".85"/>';
    if (type) {
      cores.push([r.type, points]);
      const center = (n) => points.reduce((a, v) => a + v[n], 0) / points.length;
      svg += label(center(0) - 4, center(1) + 5, r.type === 'lift' ? 'L' : 'S', 13, 'white', 700);
    }
  }
  for (const d of f.doors) {
    if (!referenceAccess.has(access(d))) {
      const cx = 51 + (d.position.x - x0) * scale,
        cy = 59 + (d.position.y - y0) * scale;
      assert.ok(Number.isFinite(cx + cy));
      svg += '<circle cx="' + cx + '" cy="' + cy + '" r="5" fill="none" stroke="#b5480b" stroke-width="2"/>';
    }
  }
  assert.equal(cores.length, 4);
  coreTraces.add(JSON.stringify(cores));
  const rows = b.metadata.areaAssessment.rows.filter((r) => r.floorId === f.id);
  assert.equal(rows.length, 4);
  const total = (key) => rows.reduce((a, r) => a + r.measuredMm2[key], 0) / 92903.04;
  const carpet = total('targetCarpetSqFt'),
    built = total('targetBuiltUpSqFt'),
    gross = total('targetSuperBuiltUpSqFt');
  svg += label(
    24,
    329,
    'Carpet  ' +
      carpet.toFixed(2) +
      ' ft²   ·   Built-up  ' +
      built.toFixed(2) +
      ' ft²   ·   Super built-up  ' +
      gross.toFixed(2) +
      ' ft²',
    16,
    ink,
    700,
  );
  svg +=
    label(
      24,
      367,
      'Common  ' +
        (gross - built).toFixed(2) +
        ' ft²   ·   Loading  ' +
        ((gross / carpet - 1) * 100).toFixed(2) +
        '%   ·   Geometry  ' +
        c.hash.slice(0, 12).replace(/[^a-f0-9]/g, ''),
      15,
      '#486071',
    ) + '</g>';
}
assert.equal(coreTraces.size, 4);
svg +=
  label(
    36,
    962,
    'S   Stair      L   Lift      White   Open court or void                  Review only    •    Parking, structure and statutory approval unverified',
    16,
  ) + ' </svg>';
fs.writeFileSync(path.join(dir, 'arc-options.png'), new Resvg(svg).render().asPng());
console.log('Verified', coreTraces.size, 'core layouts and saved option', 'ABCD'[selected]);
