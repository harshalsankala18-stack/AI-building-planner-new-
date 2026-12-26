import { validateAndNormalizeParcel, type CanonicalParcelInput, type NormalizedParcel, type ParcelUnit } from './site-parcel';
import type { Point } from './types/geometry';

export interface SurveyImportPreview {
  readonly ok: boolean;
  readonly source: 'csv' | 'bearing_distance' | 'geojson' | 'dxf';
  readonly unit: ParcelUnit;
  readonly verticesMm: readonly Point[];
  readonly holeRingsMm: readonly (readonly Point[])[];
  readonly candidateBoundaries?: readonly { readonly id: string; readonly label: string; readonly vertexCount: number; readonly verticesMm: readonly Point[] }[];
  readonly closureErrorMm?: number;
  readonly crs?: string;
  readonly warnings: readonly string[];
  readonly errors: readonly string[];
  readonly parcel?: NormalizedParcel;
}

const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB bound
const MAX_VERTICES = 500;

function unitScaleToMm(unit: ParcelUnit): number {
  if (unit === 'm') return 1000;
  if (unit === 'ft') return 304.8;
  return 1;
}

/** Parse a coordinate table / CSV (`x,y` or `id,x,y` lines). */
export function importSurveyCsv(text: string, unit: ParcelUnit = 'm'): SurveyImportPreview {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, source: 'csv', unit, verticesMm: [], holeRingsMm: [], warnings, errors: ['CSV exceeds 2 MB offline import limit.'] };
  }
  const scale = unitScaleToMm(unit);
  const pts: Point[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (let i = 0; i < lines.length; i++) {
    const cols = lines[i]!.split(/[,\t;]/).map((c) => c.trim());
    if (i === 0 && /^(x|east(ing)?)$/i.test(cols.at(-2) ?? '') && /^(y|north(ing)?)$/i.test(cols.at(-1) ?? '')) continue;
    let xStr: string | undefined;
    let yStr: string | undefined;
    if (cols.length === 3) {
      xStr = cols[1];
      yStr = cols[2];
    } else if (cols.length === 2) {
      xStr = cols[0];
      yStr = cols[1];
    }
    const x = Number(xStr);
    const y = Number(yStr);
    if (!xStr || !yStr || !Number.isFinite(x) || !Number.isFinite(y)) {
      errors.push(`Row ${i + 1}: invalid numeric coordinate (${lines[i]}).`);
      continue;
    }
    pts.push({ x: x * scale, y: y * scale });
    if (pts.length > MAX_VERTICES) {
      errors.push(`Survey exceeds ${MAX_VERTICES} vertex limit.`);
      break;
    }
  }
  if (errors.length > 0) {
    return { ok: false, source: 'csv', unit, verticesMm: pts, holeRingsMm: [], warnings, errors };
  }
  const val = validateAndNormalizeParcel({ outerMm: pts, units: unit, source: 'survey_csv',
    surveyCoordinates: {mode:'local', units:unit, rings:[pts.map(p=>[p.x/scale,p.y/scale])], transformation:'scale-to-mm'} });
  if (!val.valid) {
    return { ok: false, source: 'csv', unit, verticesMm: pts, holeRingsMm: [], warnings, errors: val.issues.map((i) => i.message) };
  }
  return { ok: true, source: 'csv', unit, verticesMm: val.parcel!.outerMm, holeRingsMm: [], warnings, errors: [], parcel: val.parcel };
}

export interface BearingLeg {
  readonly length: number;
  readonly bearingDeg: number; // clockwise from North (+Y): 0=N, 90=E, 180=S, 270=W
}

/** Traverse bearing/distance legs from origin and report exact closure error without fabricating missing legs. */
export function importBearingTraverse(legs: readonly BearingLeg[], unit: ParcelUnit = 'm'): SurveyImportPreview {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (!legs.length || legs.length < 3) {
    return {
      ok: false,
      source: 'bearing_distance',
      unit,
      verticesMm: [],
      holeRingsMm: [],
      warnings,
      errors: ['At least 3 bearing/distance legs are required to define a closed parcel.'],
    };
  }
  const scale = unitScaleToMm(unit);
  const pts: Point[] = [{ x: 0, y: 0 }];
  let x = 0;
  let y = 0;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i]!;
    if (!Number.isFinite(leg.length) || leg.length <= 0 || !Number.isFinite(leg.bearingDeg)) {
      errors.push(`Leg ${i + 1}: length must be > 0 and bearing must be finite degrees.`);
      continue;
    }
    const rad = (leg.bearingDeg * Math.PI) / 180;
    x += Math.sin(rad) * leg.length * scale;
    y += Math.cos(rad) * leg.length * scale;
    pts.push({ x, y });
  }
  const closureErrorMm = Math.hypot(x, y);
  if (closureErrorMm > 250) {
    errors.push(`Traverse does not close (gap: ${closureErrorMm.toFixed(1)} mm). Supply corrected bearings/lengths; missing dimensions are never invented.`);
  } else if (closureErrorMm > 1) {
    warnings.push(`Small traverse misclosure of ${closureErrorMm.toFixed(1)} mm detected.`);
  }
  if (errors.length > 0) {
    return { ok: false, source: 'bearing_distance', unit, verticesMm: pts, holeRingsMm: [], closureErrorMm, warnings, errors };
  }
  pts.pop(); // drop closing return point
  const val = validateAndNormalizeParcel({ outerMm: pts, units: unit, source: 'bearing_traverse' });
  if (!val.valid) {
    return { ok: false, source: 'bearing_distance', unit, verticesMm: pts, holeRingsMm: [], closureErrorMm, warnings, errors: val.issues.map((i) => i.message) };
  }
  return { ok: true, source: 'bearing_distance', unit, verticesMm: val.parcel!.outerMm, holeRingsMm: [], closureErrorMm, warnings, errors: [], parcel: val.parcel };
}

/**
 * Parse RFC 7946 GeoJSON Polygon / Feature / FeatureCollection.
 * Projects WGS84 lon/lat to local tangent-plane metric millimetres (reversible origin stored in crs/origin).
 * Never drops holes or silently merges multiple titles.
 */
export function importGeoJsonParcel(text: string, selectedIndex?: number): SurveyImportPreview {
  const warnings: string[] = [];
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: [], holeRingsMm: [], warnings, errors: ['GeoJSON exceeds 2 MB offline import limit.'] };
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: [], holeRingsMm: [], warnings, errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const geoms: Array<{ id: string; label: string; rings: number[][][] }> = [];
  const collect = (obj: any, idxPrefix: string) => {
    if (!obj || typeof obj !== 'object') return;
    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      obj.features.forEach((f: any, i: number) => collect(f, `feature_${i}`));
    } else if (obj.type === 'Feature' && obj.geometry) {
      if (obj.geometry.type === 'Polygon' && Array.isArray(obj.geometry.coordinates)) {
        geoms.push({ id: String(obj.id ?? idxPrefix), label: String(obj.properties?.name ?? idxPrefix), rings: obj.geometry.coordinates });
      } else {
        warnings.push(`Skipped unsupported geometry type "${obj.geometry.type}" in ${idxPrefix}.`);
      }
    } else if (obj.type === 'Polygon' && Array.isArray(obj.coordinates)) {
      geoms.push({ id: idxPrefix, label: idxPrefix, rings: obj.coordinates });
    }
  };
  collect(parsed, 'polygon_0');
  if (geoms.length === 0) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: [], holeRingsMm: [], warnings, errors: ['No GeoJSON Polygon found.'] };
  }
  const invalid = (message:string):SurveyImportPreview=>({ok:false,source:'geojson',unit:'m',verticesMm:[],holeRingsMm:[],warnings,errors:[message]});
  if (geoms.length>1 && selectedIndex===undefined) return invalid('Select a polygon index from 0 to '+(geoms.length-1));
  const chosen = geoms[selectedIndex ?? 0];
  if (!chosen) return invalid('Polygon index is outside the feature list.');
  if (Object.hasOwn(parsed ?? {}, 'crs')) return invalid('Use RFC 7946 longitude/latitude or import a declared local grid.');
  for (const ring of chosen.rings) {
    if (!Array.isArray(ring) || ring.length<4 || ring.length>MAX_VERTICES+1 ||
      ring.some(c=>!Array.isArray(c) || c.length<2 || !c.every(Number.isFinite) || Math.abs(c[0]!)>180 || Math.abs(c[1]!)>90))
      return invalid('Expected closed longitude/latitude rings. Use CSV for local coordinates.');
    if (ring[0]![0]!==ring.at(-1)![0] || ring[0]![1]!==ring.at(-1)![1]) return invalid('Close every GeoJSON ring explicitly.');
  }
  if (geoms.length > 1) {
    warnings.push(`Multiple polygons (${geoms.length}) detected; select one explicit title boundary (currently "${chosen.label}"). Never auto-merged.`);
  }
  const outerLonLat = chosen.rings[0]!;
  if (!Array.isArray(outerLonLat) || outerLonLat.length < 3) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: [], holeRingsMm: [], warnings, errors: ['GeoJSON outer ring has fewer than 3 coordinates.'] };
  }
  // RFC 7946: [longitude, latitude]
  const lon0 = Number(outerLonLat[0]![0]);
  const lat0 = Number(outerLonLat[0]![1]);
  const crs = 'EPSG:4326->LOCAL_TANGENT_MM';
  const mPerDegLat = 111_320;
  const mPerDegLon = mPerDegLat * Math.cos(lat0*Math.PI/180);
  const project = (c:number[]):Point => ({x:(c[0]!-lon0)*mPerDegLon*1000,y:(c[1]!-lat0)*mPerDegLat*1000});
  warnings.push('Approximate local tangent grid. Verify dimensions against survey control.');
  const outerMm = outerLonLat.map(project);
  const holeRingsMm = chosen.rings.slice(1).map((hr) => hr.map(project));
  if (outerMm.length > MAX_VERTICES) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: [], holeRingsMm: [], crs, warnings, errors: [`GeoJSON exceeds ${MAX_VERTICES} vertex limit.`] };
  }
  const input: CanonicalParcelInput = {
    outerMm,
    holeRingsMm,
    units: 'm',
    source: 'geojson',
    crs,
    originMm: { x: 0, y: 0 },
    surveyCoordinates: {mode:'geographic',units:'degrees',rings:chosen.rings,originLonLat:[lon0,lat0],transformation:crs},
  };
  const val = validateAndNormalizeParcel(input);
  if (!val.valid) {
    return { ok: false, source: 'geojson', unit: 'm', verticesMm: outerMm, holeRingsMm, crs, warnings, errors: val.issues.map((i) => i.message) };
  }
  return {
    ok: true,
    source: 'geojson',
    unit: 'm',
    verticesMm: val.parcel!.outerMm,
    holeRingsMm: val.parcel!.holeRingsMm,
    candidateBoundaries: geoms.map((g) => ({
      id: g.id,
      label: g.label,
      vertexCount: g.rings[0]?.length ?? 0,
      verticesMm: g === chosen ? val.parcel!.outerMm : [],
    })),
    crs,
    warnings,
    errors: [],
    parcel: val.parcel,
  };
}

/**
 * Minimal offline DXF LWPOLYLINE importer.
 * Detects $INSUNITS, closed flag, layers, and bulge arcs (never silently flattens bulges or infers missing units).
 */
export function importDxfParcel(text: string, opts?: { readonly fallbackUnit?: ParcelUnit; readonly selectedIndex?: number }): SurveyImportPreview {
  const warnings: string[] = [];
  const errors: string[] = [];
  if (text.length > MAX_IMPORT_BYTES) {
    return { ok: false, source: 'dxf', unit: 'mm', verticesMm: [], holeRingsMm: [], warnings, errors: ['DXF exceeds 2 MB offline import limit.'] };
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  let insUnits: number | null = null;
  const polys: Array<{ layer: string; closed: boolean; hasBulge: boolean; pts: Point[] }> = [];

  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i];
    const val = lines[i + 1] ?? '';
    if (code === '9' && val === '$INSUNITS') {
      if (i + 3 < lines.length && lines[i + 2] === '70') {
        insUnits = Number(lines[i + 3]);
      }
    }
    if (code === '0' && val === 'LWPOLYLINE') {
      let layer = '0';
      let closed = false;
      let hasBulge = false;
      const pts: Point[] = [];
      let curX: number | null = null;
      for (let j = i + 2; j + 1 < lines.length; j += 2) {
        const ec = lines[j];
        const ev = lines[j + 1] ?? '';
        if (ec === '0') {
          i = j - 2;
          break;
        }
        if (ec === '8') layer = ev;
        else if (ec === '70') closed = (Number(ev) & 1) === 1;
        else if (ec === '42' && Math.abs(Number(ev)) > 1e-6) hasBulge = true;
        else if (ec === '10') curX = Number(ev);
        else if (ec === '20' && curX !== null) {
          pts.push({ x: curX, y: Number(ev) });
          curX = null;
        }
      }
      if (pts.length >= 3) polys.push({ layer, closed, hasBulge, pts });
    }
  }

  let unit: ParcelUnit | null = opts?.fallbackUnit ?? null;
  if (insUnits === 4) unit = 'mm';
  else if (insUnits === 6) unit = 'm';
  else if (insUnits === 2) unit = 'ft';
  else if (insUnits === null && !unit) {
    errors.push('DXF $INSUNITS header is missing. Specify an explicit unit (mm, m, or ft); scale is never inferred.');
  } else if (insUnits !== null && ![2, 4, 6].includes(insUnits)) {
    errors.push(`Unsupported DXF $INSUNITS code (${insUnits}). Convert to mm (4), m (6), or ft (2).`);
  }
  const effUnit: ParcelUnit = unit ?? 'mm';
  const scale = unitScaleToMm(effUnit);

  if (polys.length === 0) {
    errors.push('No closed LWPOLYLINE entities found in DXF.');
    return { ok: false, source: 'dxf', unit: effUnit, verticesMm: [], holeRingsMm: [], warnings, errors };
  }
  const candidates = polys.map((p, idx) => ({
    id: `lwpoly_${idx}`,
    label: `${p.layer} (${p.pts.length} pts${p.closed ? ', closed' : ', OPEN'}${p.hasBulge ? ', ARC_BULGE' : ''})`,
    vertexCount: p.pts.length,
    verticesMm: p.pts.map((pt) => ({ x: pt.x * scale, y: pt.y * scale })),
  }));
  const chosen = polys[opts?.selectedIndex ?? 0];
  if (!chosen || (polys.length>1 && opts?.selectedIndex===undefined)) {
    return {ok:false,source:'dxf',unit:effUnit,verticesMm:[],holeRingsMm:[],candidateBoundaries:candidates,warnings,errors:[...errors,'Select a valid LWPOLYLINE index from 0 to '+(polys.length-1)]};
  }
  if (!chosen.closed) {
    errors.push(`Selected LWPOLYLINE on layer "${chosen.layer}" is open (flag 70 != 1). Close the boundary in CAD first.`);
  }
  if (chosen.hasBulge) {
    errors.push(`Selected LWPOLYLINE on layer "${chosen.layer}" contains curved arc bulges (group 42). Export linear chord segments explicitly; bulges are never silently flattened.`);
  }
  if (errors.length > 0) {
    return { ok: false, source: 'dxf', unit: effUnit, verticesMm: chosen.pts.map((pt) => ({ x: pt.x * scale, y: pt.y * scale })), holeRingsMm: [], candidateBoundaries: candidates, warnings, errors };
  }
  const scaled = chosen.pts.map((pt) => ({ x: pt.x * scale, y: pt.y * scale }));
  const val = validateAndNormalizeParcel({ outerMm: scaled, units: effUnit, source: 'dxf_lwpolyline', surveyCoordinates:{mode:'local',units:effUnit,rings:[chosen.pts.map(p=>[p.x,p.y])],transformation:'scale-to-mm'} });
  if (!val.valid) {
    return { ok: false, source: 'dxf', unit: effUnit, verticesMm: scaled, holeRingsMm: [], candidateBoundaries: candidates, warnings, errors: val.issues.map((i) => i.message) };
  }
  return {
    ok: true,
    source: 'dxf',
    unit: effUnit,
    verticesMm: val.parcel!.outerMm,
    holeRingsMm: [],
    candidateBoundaries: candidates,
    warnings,
    errors: [],
    parcel: val.parcel,
  };
}
