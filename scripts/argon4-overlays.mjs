// Run after scripts/argon4-matrix.mjs --families. Diagnostic silhouettes,
// not a fit certificate. Rescale the feasibility sketch to the achieved
// plate box for orthogonal families. The native Arc uses the actual plot.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compareSilhouettes } from './argon4-silhouette.mjs';
const require = createRequire(import.meta.url);
const src = path.resolve(process.argv[2]);
const { Resvg } = require('../node_modules/.pnpm/@resvg+resvg-js@2.6.2/node_modules/@resvg/resvg-js');
const engine = require('../node_modules/.pnpm/esbuild@0.21.5/node_modules/esbuild').buildSync({
  entryPoints: ['packages/core/src/feasibility-engine.ts'],
  bundle: true,
  platform: 'node',
  write: false,
});
const m = {};
new Function('module', 'require', engine.outputFiles[0].text)(m, require);
const shapes = [
  'rectangular',
  't_shape',
  'u_shape',
  'h_shape',
  'l_shape',
  'cruciform_plus',
  'curved_arc',
  'c_shape_courtyard',
  'o_shape_donut',
  's_shape_serpentine',
  'butterfly_pinwheel',
  'y_shape_triwing',
  'triangle_wedge',
];
const items = [];
const shape = (r, fill, stroke = '#27394b', sw = 75, dash = '') =>
  '<polygon points="' +
  r.points.map((p) => p.x + ',' + p.y).join(' ') +
  '" fill="' +
  fill +
  '" stroke="' +
  stroke +
  '" stroke-width="' +
  sw +
  '" stroke-dasharray="' +
  dash +
  '"/>';
const text = (x, y, line, size = 15, color = '#173047') =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" fill="' +
  color +
  '" font-size="' +
  size +
  '" font-family="Arial">' +
  line +
  '</text>';
let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1270"><rect width="100%" height="100%" fill="#f4f2ee"/>' +
  text(23, 36, 'ARGON4    /    First residential floor     ·     60 × 50 m, four flats, seed 1', 23) +
  text(
    23,
    65,
    'Colour = apartment rooms    ·    Grey = shared rooms    ·    White = voids    ·    Red dashes = schematic shape fitted to achieved bounds, before circulation and core allowances',
    16,
  );
for (const [i, id] of shapes.entries()) {
  const record = JSON.parse(readFileSync(path.join(src, id + '-1.json'), 'utf8'));
  const f = record.model?.floors.find((f) => f.apartmentUnits?.length);
  const x = (i % 4) * 355 + 14,
    y = Math.floor(i / 4) * 295 + 88;
  svg +=
    '<rect x="' +
    x +
    '" y="' +
    y +
    '" width="345" height="282" rx="10" fill="white"/>' +
    text(x + 12, y + 23, id.replaceAll('_', ' '), 18);
  if (!f) {
    svg += text(x + 12, y + 94, 'Rejected · ' + (record.err?.code ?? 'no candidate'), 14, '#9e3521');
    continue;
  }
  const ps = f.boundary.points,
    xs = ps.map((p) => p.x),
    ys = ps.map((p) => p.y);
  const box = {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
  const scale = Math.min(306 / box.w, 203 / box.h);
  let sketch;
  try {
    sketch = m.exports.feasibilityFootprint(
      id,
      id === 'curved_arc' ? { x: 2000, y: 3000, w: 56000, h: 45000 } : box,
      0,
      4,
      true,
    );
  } catch {
    sketch = undefined;
  }
  const fit = sketch?.outline.points.length > 2;
  const details = {
    id,
    bounds: box,
    quality: record.quality?.totalScore,
    sketch: Boolean(fit),
    fitFrame: id === 'curved_arc' ? 'survey-envelope' : 'achieved-box',
    diagnostic: fit
      ? compareSilhouettes(
          f.rooms
            .filter(
              (r) => !r.openToSky && r.spaceUse !== 'VOID' && r.architecturalRole !== 'OPEN_TO_SKY_VOID',
            )
            .map((r) => r.boundary),
          sketch,
        )
      : null,
    openCourts: f.rooms.filter((r) => r.openToSky).length,
  };
  items.push(details);
  svg +=
    '<g transform="translate(' +
    (x + 172) +
    ' ' +
    (y + 142) +
    ') scale(' +
    scale +
    ') translate(' +
    (-box.x - box.w / 2) +
    ' ' +
    (-box.y - box.h / 2) +
    ')">';
  for (const room of f.rooms) {
    const flat = f.apartmentUnits.findIndex((a) => a.id === room.unitId);
    svg += shape(
      room.boundary,
      room.openToSky ? 'white' : (['#95cdd6', '#99c8b7', '#f4c480', '#df9e79'][flat] ?? '#c6cfd8'),
    );
  }
  svg += shape(f.boundary, 'none', '#182c42', 130);
  if (fit)
    for (const a of [sketch.outline, ...sketch.courts]) svg += shape(a, 'none', '#c34534', 190, '560 340');
  svg +=
    '</g>' +
    text(
      x + 12,
      y + 266,
      'Score ' +
        details.quality +
        '   ·   ' +
        (box.w / 1000).toFixed(1) +
        ' × ' +
        (box.h / 1000).toFixed(1) +
        ' m   ·   ' +
        (fit ? 'IoU ≈ ' + details.diagnostic.iou.toFixed(3) : 'sketch unavailable'),
      14,
    );
}
svg += '</svg>';
writeFileSync(path.join(src, 'shapes.svg'), svg);
writeFileSync(path.join(src, 'shapes.png'), new Resvg(svg).render().asPng());
writeFileSync(path.join(src, 'shapes.json'), JSON.stringify(items, null, 2));
