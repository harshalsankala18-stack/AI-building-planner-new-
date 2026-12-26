// Read back actual binary vertices, not just the reported accessor bounds.
// node scripts/argon4-gallery-glb.mjs canonical.json stack.glb
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { revision, geometryHash, building } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const file = readFileSync(process.argv[3]);
assert.equal(file.toString('ascii', 0, 4), 'glTF');
assert.equal(file.readUInt32LE(4), 2);
assert.equal(file.readUInt32LE(8), file.length);
const end = 20 + file.readUInt32LE(12);
const doc = JSON.parse(file.toString('utf8', 20, end));
assert.equal(file.readUInt32LE(end + 4), 0x004e4942);
const bin = file.subarray(end + 8);
const failures = [];
let checked = 0,
  maxErrorMm = 0,
  nodes = 0;
for (const floor of building.floors.filter((f) => f.apartmentUnits?.length)) {
  const ids = new Set(
    floor.rooms.filter((r) => r.tags.includes('circulation:open-gallery')).map((r) => r.id),
  );
  for (const w of floor.walls) {
    if (w.roomIds.length !== 1 || !ids.has(w.roomIds[0])) continue;
    checked++;
    const parts = doc.nodes.filter(
      (n) => n.extras?.floorId === floor.id && n.extras.sourceEntityId === w.id && n.extras.kind === 'wall',
    );
    nodes += parts.length;
    if (w.boundaryRole !== 'PARAPET' || !(w.heightMm > 0) || !parts.length) {
      failures.push({ id: w.id, role: w.boundaryRole, height: w.heightMm, meshes: parts.length });
      continue;
    }
    const a = w.startPoint,
      b = w.endPoint,
      dx = b.x - a.x,
      dy = b.y - a.y,
      len = Math.hypot(dx, dy);
    assert.ok(len > 0);
    const lows = [Infinity, Infinity, Infinity],
      highs = [-Infinity, -Infinity, -Infinity];
    for (const n of parts) {
      assert.equal(n.extras.canonicalRevision, revision);
      assert.ok(!n.matrix && !n.translation && !n.scale && !n.rotation);
      for (const mesh of doc.meshes[n.mesh].primitives) {
        const acc = doc.accessors[mesh.attributes.POSITION],
          view = doc.bufferViews[acc.bufferView];
        assert.equal(acc.type, 'VEC3');
        assert.equal(acc.componentType, 5126);
        assert.equal(view.buffer, 0);
        for (let i = 0; i < acc.count; i++) {
          const off = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0) + i * (view.byteStride ?? 12);
          const x = bin.readFloatLE(off) * 1000 - a.x,
            y = -bin.readFloatLE(off + 8) * 1000 - a.y,
            z = bin.readFloatLE(off + 4) * 1000 - floor.elevationMm;
          const local = [(x * dx + y * dy) / len, (y * dx - x * dy) / len, z];
          for (let k = 0; k < 3; k++) {
            lows[k] = Math.min(lows[k], local[k]);
            highs[k] = Math.max(highs[k], local[k]);
          }
        }
      }
    }
    const errors = [
      lows[0],
      highs[0] - len,
      lows[1] + w.thickness / 2,
      highs[1] - w.thickness / 2,
      lows[2],
      highs[2] - w.heightMm,
    ];
    const error = Math.max(...errors.map(Math.abs));
    maxErrorMm = Math.max(maxErrorMm, error);
    // Binary glTF positions are float32 in metres. This check is for local
    // fixtures only. Offsets in survey space require an explicit local origin.
    if (!(error <= 0.01)) failures.push({ id: w.id, errors });
  }
}
console.log(
  JSON.stringify({
    revision,
    geometryHash,
    checked,
    nodes,
    maxErrorMm,
    failures: failures.length,
    examples: failures.slice(0, 2),
  }),
);
if (!checked || failures.length) process.exitCode = 1;
