// Diagnostic replay only. Independent of the generation and scoring packages.
// Horizontal sections through the union of room polygons, with no contribution
// from detached walls, floor outlines, site furniture or empty setbacks.
function crossRows(polygon, y) {
  const xs = [];
  for (let i = 0; i < polygon.points.length; i++) {
    const a = polygon.points[i],
      b = polygon.points[(i + 1) % polygon.points.length];
    if (a.y > y !== b.y > y) xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
  }
  return xs.sort((a, b) => a - b);
}
function intervals(xs) {
  if (xs.length % 2) throw Error('Unpaired crossing');
  const out = [];
  for (let i = 0; i < xs.length; i += 2) out.push([xs[i], xs[i + 1]]);
  return out;
}
function unionAt(polys, y) {
  const all = polys.flatMap((r) => intervals(crossRows(r, y))).sort((a, b) => a[0] - b[0]);
  const row = [];
  for (const [a, b] of all) {
    const prev = row.at(-1);
    if (!prev || a > prev[1] + 1e-8) row.push([a, b]);
    else prev[1] = Math.max(prev[1], b);
  }
  return row;
}
function on(p, x, y) {
  let inside = false;
  for (let i = 0; i < p.points.length; i++) {
    const a = p.points[i],
      b = p.points[(i + 1) % p.points.length];
    if (a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y)) inside = !inside;
  }
  return inside;
}
function contour(polys, contains, pitch) {
  const samples = [];
  for (const p of polys)
    for (let i = 0; i < p.points.length; i++) {
      const a = p.points[i],
        b = p.points[(i + 1) % p.points.length];
      const dx = b.x - a.x,
        dy = b.y - a.y,
        len = Math.hypot(dx, dy),
        n = Math.ceil(len / pitch);
      for (let j = 0; j < n; j++) {
        const x = a.x + (dx * (j + 0.5)) / n,
          y = a.y + (dy * (j + 0.5)) / n;
        const nx = (-dy * 0.01) / len,
          ny = (dx * 0.01) / len;
        if (contains(x + nx, y + ny) !== contains(x - nx, y - ny)) samples.push([x, y]);
      }
    }
  return samples;
}
function distance(a, b) {
  if (!a.length || !b.length) throw Error('Missing exposed edge samples');
  const values = a
    .map(([x, y]) => {
      let best = Infinity;
      for (let i = 0; i < b.length; i++) {
        const dx = b[i][0] - x,
          dy = b[i][1] - y;
        best = Math.min(best, dx * dx + dy * dy);
      }
      return Math.sqrt(best);
    })
    .sort((a, b) => a - b);
  return { p95Mm: values[Math.ceil(0.95 * values.length) - 1], maxMm: values.at(-1) };
}
export function compareSilhouettes(actual, sketch, stepMm = 10, sampleMm = 25) {
  const target = [sketch.outline, ...sketch.courts];
  const ys = [...actual, ...target].flatMap((p) => p.points.map((v) => v.y));
  if (!actual.length || !Number.isFinite(stepMm + sampleMm) || Math.min(stepMm, sampleMm) <= 0)
    throw Error('Bad silhouette inputs');
  const yMax = Math.max(...ys);
  let occupied = 0,
    goal = 0,
    both = 0;
  for (let y = Math.min(...ys) + stepMm / 2; y < yMax; y += stepMm) {
    const a = unionAt(actual, y);
    const t = intervals(target.flatMap((p) => crossRows(p, y)).sort((a, b) => a - b));
    for (const [l, r] of t) goal += r - l;
    for (const [l, r] of a) {
      occupied += r - l;
      for (const [lo, hi] of t) both += Math.max(0, Math.min(r, hi) - Math.max(l, lo));
    }
  }
  const roomEdges = contour(actual, (x, y) => actual.some((p) => on(p, x, y)), sampleMm);
  const refEdges = contour(
    target,
    (x, y) => on(sketch.outline, x, y) && !sketch.courts.some((p) => on(p, x, y)),
    sampleMm,
  );
  return {
    stepMm,
    sampleMm,
    approximate: true,
    occupiedM2: (occupied * stepMm) / 1e6,
    targetM2: (goal * stepMm) / 1e6,
    iou: both / (occupied + goal - both),
    actualToSketch: distance(roomEdges, refEdges),
    sketchToActual: distance(refEdges, roomEdges),
  };
}
