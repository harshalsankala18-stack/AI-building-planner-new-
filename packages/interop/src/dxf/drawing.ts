import * as cad from '@node-projects/acad-ts';
import type { Point } from '@ai-floor-planner/core';

const styles = {
  'A-WALL-EXT': [7, 50],
  'A-WALL-INT': [8, 25],
  'A-STRS': [30, 25],
  'A-DOOR': [30, 25],
  'A-GLAZ': [4, 25],
  'A-FURN': [9, 18],
  'A-AREA-IDEN': [7, 18],
  'A-ANNO-DIMS': [140, 18],
  'S-GRID': [8, 13],
  'S-GRID-BUBBLE': [7, 25],
  'S-COLS': [1, 35],
  'S-COL-OUTLINE': [1, 35],
  'S-COL-HATCH': [1, 18],
  'S-COL-MARK': [7, 18],
  'S-BEAM': [3, 25],
  'S-BEAM-OUTLINE': [2, 25],
  'S-BEAM-MARK': [2, 18],
  'S-SHEAR-WALL': [30, 50],
  'S-CORE-WALL': [5, 50],
  'S-REBAR-MAIN': [5, 35],
  'S-REBAR-TIES': [6, 18],
  'S-FOOTING': [8, 25],
  'S-FTG-PCC': [9, 18],
  'S-FTG-BASE': [3, 30],
  'S-FTG-PEDESTAL': [4, 25],
  'S-FTG-MARK': [3, 18],
  'S-SLAB-MARK': [6, 18],
  'S-SLAB-SPAN': [6, 18],
  'S-DETAIL': [7, 25],
  'S-SCHEDULE': [7, 25],
  'S-ANNO': [7, 18],
  'E-LITE-POWR': [2, 20],
  'P-PLUMBING': [150, 20],
  'F-SAFETY': [1, 25],
} as const;
export type DrawingLayer = keyof typeof styles;

const BASE_FLOOR_LAYERS: readonly DrawingLayer[] = [
  'A-WALL-EXT',
  'A-WALL-INT',
  'A-DOOR',
  'A-GLAZ',
  'A-FURN',
  'A-AREA-IDEN',
  'A-ANNO-DIMS',
  'S-GRID',
  'S-COLS',
  'S-BEAM',
  'E-LITE-POWR',
  'P-PLUMBING',
  'F-SAFETY',
];

export const point = (x: number, y: number): Point => ({ x, y });
export const midpoint = (a: Point, b: Point): Point =>
  point((a.x + b.x) / 2, (a.y + b.y) / 2);
export function localAxes(a: Point, b: Point) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) throw new Error('Zero-length CAD segment');
  const ux = (b.x - a.x) / length,
    uy = (b.y - a.y) / length;
  return {
    length,
    ux,
    uy,
    at: (along: number, across = 0) =>
      point(a.x + along * ux - across * uy, a.y + along * uy + across * ux),
  };
}

// Canonical Y increases down the sheet. Convert exactly once at the DXF boundary.
const xyz = (p: Point) => new cad.XYZ(p.x, -p.y, 0);

export class FloorDrawing {
  private readonly doc = new cad.CadDocument(cad.ACadVersion.AC1032);
  private readonly layers = new Map<DrawingLayer, cad.Layer>();
  constructor(createdAt: string, updatedAt: string, options?: { allLayersOn?: boolean }) {
    const created = new Date(createdAt),
      updated = new Date(updatedAt);
    if (Number.isFinite(created.getTime())) {
      this.doc.header!.createDateTime = created;
      this.doc.header!.universalCreateDateTime = created;
    }
    if (Number.isFinite(updated.getTime())) {
      this.doc.header!.updateDateTime = updated;
      this.doc.header!.universalUpdateDateTime = updated;
    }
    this.doc.header!.insUnits = cad.UnitsType.Millimeters;
    this.doc.header!.measurementUnits = cad.MeasurementUnits.Metric;
    this.doc.header!.tileModeEnabled = true;
    const patterns = { CENTER: [600, -100, 100, -100], DASHED: [300, -120] };
    for (const [name, pattern] of Object.entries(patterns)) {
      const type = new cad.LineType(name);
      for (const length of pattern) {
        const segment = new cad.LineTypeSegment();
        segment.length = length;
        type.addSegment(segment);
      }
      this.doc.lineTypes!.add(type);
    }
    const layersToRegister = options?.allLayersOn
      ? (Object.keys(styles) as DrawingLayer[])
      : BASE_FLOOR_LAYERS;
    for (const name of layersToRegister) {
      const layer = new cad.Layer(name);
      const [color, weight] = styles[name];
      layer.color = new cad.Color(color);
      layer.lineWeight = weight;
      layer.isOn = options?.allLayersOn ? true : name.startsWith('A-') || name === 'S-COLS';
      if (name === 'S-GRID' || name === 'S-BEAM') {
        layer.lineType = this.doc.lineTypes!.get(
          name === 'S-GRID' ? 'CENTER' : 'DASHED',
        )!;
      }
      this.doc.layers!.add(layer);
      this.layers.set(name, layer);
    }
  }
  private add(layer: DrawingLayer, entity: cad.Entity) {
    let target = this.layers.get(layer);
    if (!target) {
      target = new cad.Layer(layer);
      const [color, weight] = styles[layer];
      target.color = new cad.Color(color);
      target.lineWeight = weight;
      target.isOn = true;
      this.doc.layers!.add(target);
      this.layers.set(layer, target);
    }
    entity.layer = target;
    this.doc.entities!.add(entity);
  }
  line(layer: DrawingLayer, a: Point, b: Point) {
    if (a.x !== b.x || a.y !== b.y)
      this.add(layer, new cad.Line(xyz(a), xyz(b)));
  }
  poly(layer: DrawingLayer, points: readonly Point[], closed = true) {
    if (points.length < (closed ? 3 : 2)) return;
    const entity = new cad.LwPolyline();
    entity.isClosed = closed;
    for (const p of points)
      entity.vertices.push(new cad.LwPolylineVertex(new cad.XY(p.x, -p.y)));
    this.add(layer, entity);
  }
  circle(layer: DrawingLayer, center: Point, radius: number) {
    if (radius > 0) this.add(layer, new cad.Circle(xyz(center), radius));
  }
  // Emit the minor arc through the two endpoints, with DXF's CCW angle convention.
  arc(layer: DrawingLayer, center: Point, a: Point, b: Point) {
    let s = Math.atan2(center.y - a.y, a.x - center.x),
      e = Math.atan2(center.y - b.y, b.x - center.x);
    const tau = 2 * Math.PI;
    if ((e - s + tau) % tau > Math.PI) [s, e] = [e, s];
    this.add(
      layer,
      new cad.Arc(
        xyz(center),
        Math.hypot(a.x - center.x, a.y - center.y),
        (s + tau) % tau,
        (e + tau) % tau,
      ),
    );
  }
  text(layer: DrawingLayer, value: string, p: Point, height = 150) {
    const t = new cad.TextEntity();
    t.value = value
      .replace(/[\x00-\x1f]/g, ' ')
      .replace(
        /[^\x20-\x7e]/g,
        (ch) =>
          '\\U+' + ch.charCodeAt(0).toString(16).padStart(4, '0').toUpperCase(),
      );
    t.insertPoint = xyz(p);
    t.alignmentPoint = xyz(p);
    t.horizontalAlignment = 1;
    t.verticalAlignment = 2;
    t.height = height;
    this.add(layer, t);
  }
  finish() {
    const chunks: string[] = [];
    const writer = new cad.DxfWriter(
      { write: (s: string) => chunks.push(s) },
      this.doc,
      false,
    );
    writer.configuration.writeAllHeaderVariables = false;
    for (const key of ['$INSUNITS', '$TILEMODE', '$HANDSEED', '$MEASUREMENT'])
      writer.configuration.addHeaderVariable(key);
    writer.write();
    const layerNames = [...this.doc.layers!].map((layer) => layer.name);
    return {
      dxfText: chunks.join(''),
      entityCount: [...this.doc.entities!].length,
      layerCount: layerNames.length,
      layerNames,
    };
  }
}
