import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { DwgReader, DxfReader, LwPolyline } from '@node-projects/acad-ts';
import { Direction } from '@ai-floor-planner/core';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { CadExportService } from '../services/cad-export-service.js';
import { PdfExportService } from '../services/pdf-export-service.js';

const cad = new CadExportService();
const pdf = new PdfExportService();
const site = { exportScope: 'site_plan' } as const;
const complete = { exportScope: 'complete_project' } as const;

type Pt = [number, number];

function withBoundary(
  vertices: Pt[],
  siteOverrides: Partial<ReturnType<typeof createMockCanonicalBuilding>['site']> = {},
) {
  const building = createMockCanonicalBuilding();
  const points = vertices.map(([x, y]) => ({ x, y }));
  return {
    ...building,
    site: {
      ...building.site,
      ...siteOverrides,
      plotBoundary: { points },
    },
  };
}

function readSiteOutlinesInCanonical(
  data: Uint8Array,
  format: 'dxf' | 'dwg',
  siteDepth: number,
): Pt[][] {
  const doc = format === 'dwg' ? new DwgReader(data).read() : new DxfReader(data).read();
  const outlines = [...doc.entities!].filter(
    (entity): entity is LwPolyline =>
      entity instanceof LwPolyline && entity.layer.name === 'SITE' && entity.isClosed,
  );
  return outlines.map((outline) =>
    outline.vertices.map(({ location }) => [
      Math.round(location.x * 1000) / 1000,
      Math.round((siteDepth - location.y) * 1000) / 1000,
    ]),
  );
}

function stripClosingVertex(ring: Pt[]): Pt[] {
  if (ring.length > 2) {
    const first = ring[0]!;
    const last = ring[ring.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-3) {
      return ring.slice(0, -1);
    }
  }
  return ring;
}

function sameRingUpToCycleAndWinding(a: Pt[], b: Pt[], tol = 1e-2): boolean {
  const ra = stripClosingVertex(a);
  const rb = stripClosingVertex(b);
  if (ra.length !== rb.length || ra.length < 3) return false;
  const n = ra.length;
  for (const candidate of [rb, [...rb].reverse()]) {
    for (let shift = 0; shift < n; shift++) {
      let ok = true;
      for (let i = 0; i < n; i++) {
        const pa = ra[i]!;
        const pb = candidate[(i + shift) % n]!;
        if (Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) > tol) {
          ok = false;
          break;
        }
      }
      if (ok) return true;
    }
  }
  return false;
}

function ringContainsUndirectedEdge(ring: Pt[], p1: Pt, p2: Pt, tol = 1e-2): boolean {
  const r = stripClosingVertex(ring);
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!;
    const b = r[(i + 1) % r.length]!;
    const forward = Math.hypot(a[0] - p1[0], a[1] - p1[1]) <= tol && Math.hypot(b[0] - p2[0], b[1] - p2[1]) <= tol;
    const reverse = Math.hypot(a[0] - p2[0], a[1] - p2[1]) <= tol && Math.hypot(b[0] - p1[0], b[1] - p1[1]) <= tol;
    if (forward || reverse) return true;
  }
  return false;
}

describe('site boundary exports', () => {
  const crossing = withBoundary([[0, 0], [30000, 20000], [0, 25000], [16000, 0]]);
  const invalid = { code: 'INVALID_GEOMETRY', status: 422 };
  it.each([
    ['site DXF', () => cad.exportCad(crossing, 'dxf', site)],
    ['site DWG', () => cad.exportCad(crossing, 'dwg', site)],
    ['site PDF', () => pdf.exportPdf(crossing, site)],
    ['complete DXF', () => cad.exportCad(crossing, 'dxf', complete)],
    ['complete PDF', () => pdf.exportPdf(crossing, complete)],
    ['floor DXF with site', () => cad.exportCad(crossing, 'dxf', { includeSite: true })],
  ] as const)('rejects a self-intersection in %s', (_, generate) => {
    expect(generate).toThrowError(expect.objectContaining(invalid));
  });

  it('rejects a collinear site and allows a floor-only drawing', () => {
    const flat = withBoundary([[0, 0], [10000, 0], [20000, 0]]);
    expect(() => pdf.exportPdf(flat, site)).toThrowError(expect.objectContaining(invalid));
    expect(cad.exportCad(flat, 'dxf', { includeSite: false }).validation.isValid).toBe(true);
  });

  it.each([false, true])('exports a concave plot without changing its points (explicit closure: %s)', async closed => {
    const vertices: [number, number][] = [[0, 0], [30000, 0], [30000, 12000], [15000, 12000], [15000, 25000], [0, 25000]];
    const building = withBoundary(closed ? [...vertices, [0, 0]] : vertices);
    const before = structuredClone(building.site.plotBoundary);
    const drawing = cad.exportCad(building, 'dxf', site);
    expect(drawing.validation.isValid).toBe(true);
    const document = new DxfReader(drawing.data).read();
    const outlines = [...document.entities!].filter((entity): entity is LwPolyline =>
      entity instanceof LwPolyline && entity.layer.name === 'SITE' && entity.isClosed);
    const coordinates = outlines.map(outline => outline.vertices.map(({ location }) => [location.x, location.y]));
    expect(coordinates).toContainEqual(vertices.map(([x, y]) => [x, building.site.plotDepth - y]));
    const sheet = await PDFDocument.load(pdf.exportPdf(building, site).data);
    expect(sheet.getPageCount()).toBe(1);
    expect(building.site.plotBoundary).toEqual(before);
  });

  it.each(['dxf', 'dwg'] as const)(
    'exports exact concave L-shaped setback outline and inside-corner edges in %s',
    (format) => {
      const parcel: Pt[] = [[0, 0], [30000, 0], [30000, 12000], [15000, 12000], [15000, 25000], [0, 25000]];
      const expectedSetback: Pt[] = [[3000, 5000], [27000, 5000], [27000, 9000], [12000, 9000], [12000, 22000], [3000, 22000]];
      const building = withBoundary(parcel, {
        roadFacing: Direction.North,
        setbacks: { front: 5000, rear: 3000, left: 3000, right: 3000 },
      });
      const before = structuredClone(building);

      for (const scopeOption of [site, complete] as const) {
        const drawing = cad.exportCad(building, format, scopeOption);
        expect(drawing.validation.isValid).toBe(true);
        const siteOutlines = readSiteOutlinesInCanonical(drawing.data, format, building.site.plotDepth);
        expect(siteOutlines.length).toBe(2);
        expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, parcel))).toBe(true);

        const setbackOutline = siteOutlines.find((r) => sameRingUpToCycleAndWinding(r, expectedSetback));
        expect(setbackOutline).toBeDefined();
        expect(ringContainsUndirectedEdge(setbackOutline!, [27000, 9000], [12000, 9000])).toBe(true);
        expect(ringContainsUndirectedEdge(setbackOutline!, [12000, 9000], [12000, 22000])).toBe(true);
      }
      expect(building.site.plotBoundary).toEqual(before.site.plotBoundary);
      expect(building.version).toBe(before.version);
    },
  );

  it('uses canonical parcel geometry when plotWidth/plotDepth metadata are stale (5m square)', () => {
    const parcel: Pt[] = [[0, 0], [5000, 0], [5000, 5000], [0, 5000]];
    const expectedSetback: Pt[] = [[1000, 1000], [4000, 1000], [4000, 4000], [1000, 4000]];
    const building = withBoundary(parcel, {
      plotWidth: 30000,
      plotDepth: 25000,
      roadFacing: Direction.North,
      setbacks: { front: 1000, rear: 1000, left: 1000, right: 1000 },
    });
    const drawing = cad.exportCad(building, 'dxf', site);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dxf', building.site.plotDepth);
    expect(siteOutlines.length).toBe(2);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, parcel))).toBe(true);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, expectedSetback))).toBe(true);
    for (const r of siteOutlines) {
      for (const [x, y] of r) {
        expect(x).toBeLessThanOrEqual(5000);
        expect(y).toBeLessThanOrEqual(5000);
      }
    }
  });

  it('handles translated parcel with east-facing road and unequal margins', () => {
    const parcel: Pt[] = [
      [10000, 5000],
      [40000, 5000],
      [40000, 25000],
      [22000, 25000],
      [22000, 15000],
      [10000, 15000],
    ];
    const expectedSetback: Pt[] = [
      [12000, 8000],
      [35000, 8000],
      [35000, 21000],
      [24000, 21000],
      [24000, 11000],
      [12000, 11000],
    ];
    const building = withBoundary(parcel, {
      roadFacing: Direction.East,
      setbacks: { front: 5000, rear: 2000, left: 3000, right: 4000 },
    });
    const drawing = cad.exportCad(building, 'dwg', complete);
    expect(drawing.validation.isValid).toBe(true);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dwg', building.site.plotDepth);
    expect(siteOutlines.length).toBe(2);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, parcel))).toBe(true);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, expectedSetback))).toBe(true);
  });

  it('handles diagonal edge parcels accurately', () => {
    const parcel: Pt[] = [[0, 0], [20000, 0], [30000, 10000], [30000, 25000], [0, 25000]];
    const expectedSetback: Pt[] = [[3000, 5000], [17000, 5000], [27000, 15000], [27000, 22000], [3000, 22000]];
    const building = withBoundary(parcel, {
      roadFacing: Direction.North,
      setbacks: { front: 5000, rear: 3000, left: 3000, right: 3000 },
    });
    const drawing = cad.exportCad(building, 'dxf', site);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dxf', building.site.plotDepth);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, expectedSetback))).toBe(true);
  });

  it('handles reversed ring and explicit closing vertex identically', () => {
    const lShape: Pt[] = [[0, 0], [30000, 0], [30000, 12000], [15000, 12000], [15000, 25000], [0, 25000]];
    const reversedClosed: Pt[] = [...[...lShape].reverse(), lShape[lShape.length - 1]!];
    const expectedSetback: Pt[] = [[3000, 5000], [27000, 5000], [27000, 9000], [12000, 9000], [12000, 22000], [3000, 22000]];
    const building = withBoundary(reversedClosed, {
      roadFacing: Direction.North,
      setbacks: { front: 5000, rear: 3000, left: 3000, right: 3000 },
    });
    const drawing = cad.exportCad(building, 'dxf', site);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dxf', building.site.plotDepth);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, lShape))).toBe(true);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, expectedSetback))).toBe(true);
  });

  it('preserves two separate buildable setback regions when a narrow neck disappears', () => {
    const dumbbell: Pt[] = [
      [0, 0], [12000, 0], [12000, 8000], [18000, 8000], [18000, 0], [30000, 0],
      [30000, 20000], [18000, 20000], [18000, 12000], [12000, 12000], [12000, 20000], [0, 20000],
    ];
    const leftSetback: Pt[] = [[3000, 3000], [9000, 3000], [9000, 17000], [3000, 17000]];
    const rightSetback: Pt[] = [[21000, 3000], [27000, 3000], [27000, 17000], [21000, 17000]];
    const building = withBoundary(dumbbell, {
      roadFacing: Direction.North,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    });
    const drawing = cad.exportCad(building, 'dxf', site);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dxf', building.site.plotDepth);
    expect(siteOutlines.length).toBe(3);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, dumbbell))).toBe(true);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, leftSetback))).toBe(true);
    expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, rightSetback))).toBe(true);
  });

  it('retains the original parcel outline and omits setback outlines when setbacks consume the parcel', () => {
    const small: Pt[] = [[0, 0], [5000, 0], [5000, 5000], [0, 5000]];
    const building = withBoundary(small, {
      roadFacing: Direction.North,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    });
    const drawing = cad.exportCad(building, 'dwg', complete);
    expect(drawing.validation.isValid).toBe(true);
    const siteOutlines = readSiteOutlinesInCanonical(drawing.data, 'dwg', building.site.plotDepth);
    expect(siteOutlines.length).toBe(1);
    expect(sameRingUpToCycleAndWinding(siteOutlines[0]!, small)).toBe(true);
  });
});
