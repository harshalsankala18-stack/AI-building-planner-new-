// Independent ASCII DXF read-back. Usage: node scripts/argon4-read-dxf.mjs <canonical GET.json> <stack.dxf>
import { readFileSync } from 'node:fs';
const { building, geometryHash, revision } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const raw = readFileSync(process.argv[3], 'utf8').split(/\r?\n/);
const slabs = [],
  layers = {};
let entity,
  active = false;
function flush() {
  if (!entity?.layer) return;
  const key = entity.layer + ' ' + entity.type;
  layers[key] = (layers[key] ?? 0) + 1;
  if (entity.layer === 'A-SLAB' && entity.type === 'LWPOLYLINE' && entity.closed) slabs.push(entity.points);
}
for (let i = 0; i < raw.length - 1; i += 2) {
  const k = Number(raw[i]),
    v = raw[i + 1].trim();
  if (!active) {
    active = k === 2 && v === 'ENTITIES';
    continue;
  }
  if (k === 0) {
    flush();
    if (v === 'ENDSEC') break;
    entity = { type: v, points: [] };
  } else if (k === 8) entity.layer = v;
  else if (k === 70) entity.closed = !!(Number(v) & 1);
  else if (k === 10) entity.points.push({ x: Number(v) });
  else if (k === 20 && entity.points.length) entity.points.at(-1).y = Number(v);
}
// The drawing uses y-up coordinates and translates each sheet. Never
// fit a scale or rotation to compensate for an incorrect export.
const checks = building.floors.map((f, i) => {
  const src = f.boundary.points,
    dst = slabs[i];
  if (src.length !== dst?.length)
    return { floor: f.id, pass: false, expected: src.length, found: dst?.length ?? 0 };
  const tx = dst[0].x - src[0].x,
    ty = dst[0].y + src[0].y;
  const maxMm = Math.max(...src.map((p, j) => Math.hypot(dst[j].x - p.x - tx, dst[j].y + p.y - ty)));
  return { floor: f.id, points: src.length, tx, ty, maxMm, pass: maxMm < 0.001 };
});
console.log(JSON.stringify({ revision, geometryHash, checks, layers }, null, 2));
if (slabs.length !== checks.length || checks.some((c) => !c.pass)) process.exitCode = 1;
