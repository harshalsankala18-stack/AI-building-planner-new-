import fs from 'node:fs';
import path from 'node:path';
const src = path.resolve(process.argv[2]);
const wide = process.argv.includes('--wide');
const survey = wide || process.argv.includes('--survey');
const surveyFamilies = wide
  ? ['o_shape_donut', 'triangle_wedge', 'y_shape_triwing', 's_shape_serpentine']
  : ['curved_arc', 'rectangular'];
const files = survey
  ? surveyFamilies.flatMap((shape) => [1, 2, 3, 4].map((i) => shape + '-' + i + '.json'))
  : fs.readdirSync(src).filter((n) => n.endsWith('-1.json'));
if (!survey && files.length !== 13) throw Error('Expected 13 family captures');
const summaries = [],
  rows = [
    'shape,floor,unit,areaMode,carpetSqFt,builtUpSqFt,superBuiltUpSqFt,loadingPct,ledgerMaxErrorMm2,bedrooms,withoutOperableWindow',
  ];
const failures = [];
function area({ points: p }) {
  return (
    Math.abs(
      p.reduce((a, v, i) => {
        const q = p[(i + 1) % p.length];
        return a + v.x * q.y - q.x * v.y;
      }, 0),
    ) / 2
  );
}
for (const file of files) {
  const value = JSON.parse(fs.readFileSync(path.join(src, file)));
  const {
    shape,
    model: b,
    reg,
  } = survey ? { shape: file.slice(0, -5), model: value.building, reg: value.regulatory } : value;
  if (survey && b) {
    const p = b.site.parcel;
    const coords = wide ? [[0, 0], [60000, 0], [60000, 50000], [0, 50000]] : [
      [0, 0],
      [40000, 0],
      [40000, 40000],
      [0, 40000],
      [-9500, 38500],
      [-7000, -500],
    ];
    const primary = p.edges.filter((e) => e.role === 'primaryRoad');
    if (
      JSON.stringify(coords) !== JSON.stringify(p.outerMm.map((v) => [v.x, v.y])) ||
      primary.length !== 1 ||
      primary[0].id !== (wide ? 'E0' : 'E2') ||
      primary[0].roadWidthMm !== 12000 ||
      primary[0].setbackMm !== 3000 ||
      p.netParcelAreaMm2 !== (wide ? 3000000000 : 1927125000) ||
      b.floors
        .filter((f) => f.apartmentUnits?.length)
        .some(
          (f) =>
            f.buildingShape !== shape.slice(0, -2) ||
            f.apartmentUnits
              .map((u) => u.unitType)
              .sort()
              .join() !== '2BHK,2BHK,3BHK,3BHK',
        )
    ) {
      failures.push({ shape, reason: 'survey or programme changed' });
    }
  }
  if (!b) {
    failures.push({ file, reason: 'No building' });
    continue;
  }
  const a = b.metadata.areaAssessment;
  const result = {
    shape,
    reg,
    quality: b.qualityScore?.totalScore,
    homes: 0,
    bedrooms: 0,
    noWindow: 0,
    galleryEdges: 0,
    drains: 0,
    missed: 0,
    maxEndMm: 0,
    maxAreaErrorMm2: 0,
  };
  summaries.push(result);
  const floors = b.floors.filter((f) => f.apartmentUnits?.length);
  if (floors.length !== 6 || a.rows.length !== 24 || a.status !== 'AUTOMATIC')
    failures.push({ shape, reason: 'programme or ledger' });
  for (const f of floors) {
    const galleries = new Set(
      f.rooms.filter((r) => r.tags?.includes('circulation:open-gallery')).map((r) => r.id),
    );
    for (const door of f.doors.filter((d) => d.category === 'kitchen_hinged')) {
      const host = f.walls.find((w) => w.id === door.wallId);
      if (door.type !== 'single' || door.leafCount !== 1 || door.width !== 900 ||
          door.widthMm !== door.width || !host || !host.hasOpening ||
          !door.connectsRooms.every((id) => host.roomIds.includes(id)) ||
          !door.connectsRooms.some((id) => f.rooms.some((r) => r.id === id && r.type === 'kitchen' && !/\bopen kitchen$/i.test(r.name))))
        failures.push({ shape, floor: f.id, door: door.id, reason: 'kitchen enclosure host' });
    }
    for (const w of f.walls) {
      if (!w.roomIds.length || !w.roomIds.every((id) => galleries.has(id))) continue;
      if (w.roomIds.length === 1) {
        result.galleryEdges++;
        if (
          !['PARAPET', 'GUARDRAIL', 'FULL_HEIGHT_WALL'].includes(w.boundaryRole) ||
          (w.boundaryRole !== 'FULL_HEIGHT_WALL' && !(w.heightMm > 0)) ||
          w.hasOpening ||
          f.doors.some((d) => d.wallId === w.id) ||
          f.windows.some((o) => o.wallId === w.id)
        )
          failures.push({ shape, floor: f.id, id: w.id, reason: 'exposed gallery edge' });
      } else if (w.boundaryRole !== 'OPEN_BOUNDARY') {
        failures.push({ shape, floor: f.id, id: w.id, reason: 'gallery seam blocked' });
      }
    }
    for (const u of f.apartmentUnits) {
      const matches = a.rows.filter((v) => v.floorId === f.id && v.unitId === u.id);
      if (matches.length !== 1) {
        failures.push({ shape, floor: f.id, unit: u.id, reason: 'ledger identity' });
        continue;
      }
      const r = matches[0],
        v = r.measuredMm2,
        h = r.breakdown;
      const carpet = v.targetCarpetSqFt,
        built = v.targetBuiltUpSqFt,
        gross = v.targetSuperBuiltUpSqFt;
      const err = Math.max(
        Math.abs(carpet - h.usableInteriorMm2 - h.internalPartitionsMm2),
        Math.abs(built - area(u.boundary) + h.excludedVoidMm2),
        Math.abs(gross - built - h.allocatedCommonMm2),
      );
      const bedrooms = f.rooms.filter((q) => q.unitId === u.id && q.type === 'bedroom');
      const missing = bedrooms.filter(
        (q) =>
          !f.windows.some(
            (w) =>
              w.roomId === q.id &&
              !w.fixedOnly &&
              w.type !== 'fixed' &&
              w.width > 0 &&
              w.height > 0 &&
              f.walls.some((t) => w.wallId === t.id && t.roomIds.includes(q.id)),
          ),
      );
      const bad =
        ![carpet, built, gross, err].every(Number.isFinite) ||
        err >= 0.001 ||
        !(carpet > 0 && carpet <= built && built <= gross) ||
        bedrooms.length !== parseInt(u.unitType) ||
        missing.length;
      if (bad)
        failures.push({
          shape,
          floor: f.id,
          unit: u.id,
          err,
          bedrooms: bedrooms.length,
          missing: missing.map((y) => y.id),
        });
      result.homes++;
      result.bedrooms += bedrooms.length;
      result.noWindow += missing.length;
      result.maxAreaErrorMm2 = Math.max(result.maxAreaErrorMm2, err);
      rows.push(
        [
          shape,
          f.id,
          u.id,
          a.status,
          ...[carpet, built, gross].map((x) => x / 92903.04),
          100 * (gross / carpet - 1),
          err,
          bedrooms.length,
          missing.length,
        ].join(','),
      );
    }
    const mep = b.mepEngineering?.floors.find((v) => v.floorId === f.id);
    const drains = mep?.runs.filter((r) => ['SP', 'WP'].includes(r.kind)) ?? [];
    if (!drains.length) failures.push({ shape, floor: f.id, reason: 'missing drains' });
    for (const run of drains) {
      const p = run.points.at(-1);
      const d = Math.min(
        ...b.mepEngineering.verticalStacks
          .filter((v) => v.floorIds.includes(f.id) && !v.unresolvedShaft)
          .map((v) => Math.hypot(v.position.x - p.x, v.position.y - p.y)),
      );
      result.drains++;
      result.maxEndMm = Math.max(result.maxEndMm, d);
      if (!Number.isFinite(d) || d > 0.001) {
        result.missed++;
        failures.push({ shape, run: run.id, reason: 'drain endpoint', mm: d });
      }
    }
  }
}
fs.writeFileSync(path.join(src, 'apartments.csv'), rows.join('\n') + '\n');
fs.writeFileSync(path.join(src, 'checks.json'), JSON.stringify({ summaries, failures }, null, 2));
console.table(summaries);
console.log('Findings', failures.length, failures.slice(0, 2));
if (failures.length) process.exitCode = 1;
