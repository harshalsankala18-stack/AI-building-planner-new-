import { describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DwgReader, DxfReader, LwPolyline } from '@node-projects/acad-ts';
import {
  Direction,
  type Building,
  type RegulatoryContextInput,
} from '@ai-floor-planner/core';
import { createMockCanonicalBuilding } from '../__fixtures__/canonical-building.js';
import { CadExportService } from '../services/cad-export-service.js';
import {
  assessStatutorySetbacks,
  type StatutorySetbackAssessment,
} from '../services/statutory-setback-service.js';
import { handleExportRoute } from '../api/export-routes.js';

type Pt = [number, number];

const cad = new CadExportService();

function createSiteParcelBuilding(
  vertices: Pt[],
  overrides: {
    roadFacing?: Direction;
    plotWidth?: number;
    plotDepth?: number;
    roadWidth?: number;
    setbacks?: { front: number; rear: number; left: number; right: number };
    regulatoryContext?: RegulatoryContextInput;
    floors?: Building['floors'];
  } = {},
): Building {
  const base = createMockCanonicalBuilding();
  const points = vertices.map(([x, y]) => ({ x, y }));
  return {
    ...base,
    site: {
      ...base.site,
      plotWidth: overrides.plotWidth ?? base.site.plotWidth,
      plotDepth: overrides.plotDepth ?? base.site.plotDepth,
      roadFacing: overrides.roadFacing ?? base.site.roadFacing,
      roadWidth: overrides.roadWidth ?? base.site.roadWidth,
      setbacks: overrides.setbacks ?? base.site.setbacks,
      plotBoundary: { points },
    },
    ...(overrides.floors !== undefined ? { floors: overrides.floors } : {}),
    ...(overrides.regulatoryContext !== undefined
      ? { regulatoryContext: overrides.regulatoryContext }
      : {}),
  };
}

function readLayerPolylinesInCanonical(
  data: Uint8Array,
  format: 'dxf' | 'dwg',
  layerName: string,
  siteDepth: number,
): Pt[][] {
  const doc = format === 'dwg' ? new DwgReader(data).read() : new DxfReader(data).read();
  const outlines = [...doc.entities!].filter(
    (entity): entity is LwPolyline =>
      entity instanceof LwPolyline && entity.layer.name === layerName && entity.isClosed,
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

async function postStatutorySetbacksViaHttp(building: Building): Promise<{
  status: number;
  body: StatutorySetbackAssessment;
}> {
  let statusCode = 0;
  let raw = '';
  const req = {} as IncomingMessage;
  const res = {
    writeHead: (s: number) => {
      statusCode = s;
    },
    end: (b: string | Buffer) => {
      raw = typeof b === 'string' ? b : b.toString('utf8');
    },
  } as unknown as ServerResponse;

  const handled = await handleExportRoute(
    { ...req, method: 'POST' } as IncomingMessage,
    res,
    new URL('http://localhost:3005/api/v1/export/statutory-setbacks'),
    async () => JSON.stringify({ building }),
    (_r, s, payload) => {
      statusCode = s;
      raw = JSON.stringify(payload);
    },
    {},
  );
  expect(handled).toBe(true);
  return {
    status: statusCode,
    body: JSON.parse(raw) as StatutorySetbackAssessment,
  };
}

describe('Phase 3 Task 2.1: backend statutory setback assessment & CAD outlines', () => {
  it('cites authoritative Maharashtra UDCPR 2020 rule source and applies H/5 (never H/4) across height thresholds', () => {
    const rectParcel: Pt[] = [[0, 0], [30000, 0], [30000, 25000], [0, 25000]];

    // 1. Road width 18 m, at threshold (effective H = 10,000 mm <= 10,000 mm): Table 6-D minimums apply
    const atThreshold = createSiteParcelBuilding(rectParcel, {
      roadFacing: Direction.North,
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 10,
        stiltParkingEnabled: false,
      },
    });
    const belowRes = assessStatutorySetbacks(atThreshold);
    expect(belowRes.status).toBe('ASSESSED');
    expect(belowRes.ruleSource.edition).toBe('Maharashtra UDCPR 2020');
    expect(belowRes.ruleSource.consolidatedThrough).toBe('2025-01-30');
    expect(belowRes.ruleSource.clause).toBe('UDCPR 6.1.1 Tables 6-B/6-C; 6.2.1 Table 6-D; 6.2.3');
    expect(belowRes.ruleRegime).toBe('TABLE_6D_AND_6_2_3');
    expect(belowRes.inputs.height.effectiveMarginHeightMm).toBe(10000);
    expect(belowRes.statutorySetbacksMm).toEqual({
      front: 4500,
      rear: 2000,
      left: 2000,
      right: 2000,
    });

    // 2. Road width 18 m, above threshold (H = 20 m, no stilt): H/5 = 4000 mm rear/side (explicitly NOT H/4 = 5000 mm)
    const aboveThreshold = createSiteParcelBuilding(rectParcel, {
      roadFacing: Direction.North,
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 20,
        stiltParkingEnabled: false,
      },
    });
    const aboveRes = assessStatutorySetbacks(aboveThreshold);
    expect(aboveRes.status).toBe('ASSESSED');
    expect(aboveRes.inputs.height.effectiveMarginHeightMm).toBe(20000);
    expect(aboveRes.statutorySetbacksMm).toEqual({
      front: 4500,
      rear: 4000,
      left: 4000,
      right: 4000,
    });

    // 3. Stilt parking height exclusion (up to 6m under Cl. 6.2.3): H = 23m - 3m stilt = 20m -> 4000 mm (not 4600 mm)
    const withStilt = createSiteParcelBuilding(rectParcel, {
      roadFacing: Direction.North,
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 23,
        stiltParkingEnabled: true,
        parkingFloorHeightM: 3,
      },
    });
    const stiltRes = assessStatutorySetbacks(withStilt);
    expect(stiltRes.status).toBe('ASSESSED');
    expect(stiltRes.inputs.height.effectiveMarginHeightMm).toBe(20000);
    expect(stiltRes.statutorySetbacksMm).toEqual({
      front: 4500,
      rear: 4000,
      left: 4000,
      right: 4000,
    });

    // 4. High-rise 12,000 mm cap (H = 70 m -> 70000/5 = 14000 capped at 12000 mm), 30 m Class A road -> front 6000 mm
    const tallCapped = createSiteParcelBuilding(rectParcel, {
      roadFacing: Direction.North,
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 30,
        buildingHeightM: 70,
        stiltParkingEnabled: false,
      },
    });
    const capRes = assessStatutorySetbacks(tallCapped);
    expect(capRes.status).toBe('ASSESSED');
    expect(capRes.statutorySetbacksMm).toEqual({
      front: 6000,
      rear: 12000,
      left: 12000,
      right: 12000,
    });

    // 5. Road < 18 m floor-count threshold: 3 floors stays at table minimum 1500 mm; 6 floors triggers H/5
    const lowRiseNarrowRoad = createSiteParcelBuilding(rectParcel, {
      regulatoryContext: {
        authorityType: 'MUNICIPAL_COUNCIL',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 12,
        buildingHeightM: 9.6,
        numFloors: 3,
        stiltParkingEnabled: false,
      },
    });
    expect(assessStatutorySetbacks(lowRiseNarrowRoad).statutorySetbacksMm).toEqual({
      front: 3000,
      rear: 1500,
      left: 1500,
      right: 1500,
    });

    const midRiseNarrowRoad = createSiteParcelBuilding(rectParcel, {
      regulatoryContext: {
        authorityType: 'MUNICIPAL_COUNCIL',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 12,
        buildingHeightM: 18.6,
        numFloors: 6,
        stiltParkingEnabled: false,
      },
    });
    expect(assessStatutorySetbacks(midRiseNarrowRoad).statutorySetbacksMm).toEqual({
      front: 3000,
      rear: 3720,
      left: 3720,
      right: 3720,
    });
  });

  it.each(['dxf', 'dwg'] as const)(
    'exports separated declared (SITE) and statutory (A-SITE-STATUTORY) outlines matching exact worked coordinates in %s for an East-facing irregular L-parcel',
    (format) => {
      // Canonical top-down concave L-parcel (+X East, +Y South)
      const parcel: Pt[] = [
        [0, 0],
        [30000, 0],
        [30000, 25000],
        [16000, 25000],
        [16000, 15000],
        [0, 15000],
      ];
      // East-facing road: +X=front, -X=rear, -Y=left, +Y=right
      // User declared margins are below statutory requirement (4500 front, 4000 rear/left/right)
      const declaredSetbacks = { front: 3000, rear: 2000, left: 1500, right: 2000 };
      const expectedDeclaredOutline: Pt[] = [
        [2000, 1500],
        [27000, 1500],
        [27000, 23000],
        [18000, 23000],
        [18000, 13000],
        [2000, 13000],
      ];
      const expectedStatutoryOutline: Pt[] = [
        [4000, 4000],
        [25500, 4000],
        [25500, 21000],
        [20000, 21000],
        [20000, 11000],
        [4000, 11000],
      ];

      const building = createSiteParcelBuilding(parcel, {
        plotWidth: 30000,
        plotDepth: 25000,
        roadFacing: Direction.East,
        roadWidth: 18000,
        setbacks: declaredSetbacks,
        regulatoryContext: {
          authorityType: 'MUNICIPAL_CORPORATION',
          corporationClass: 'A',
          congestionZone: 'NON_CONGESTED',
          roadWidthM: 18,
          buildingHeightM: 20,
          stiltParkingEnabled: false,
        },
      });
      const before = structuredClone(building);

      const assessment = assessStatutorySetbacks(building);
      expect(assessment.status).toBe('ASSESSED');
      expect(assessment.declaredSetbacksMm).toEqual(declaredSetbacks);
      expect(assessment.statutorySetbacksMm).toEqual({
        front: 4500,
        rear: 4000,
        left: 4000,
        right: 4000,
      });
      expect(assessment.allDeclaredMeetStatutory).toBe(false);
      expect(assessment.comparison).toEqual({
        front: { declaredMm: 3000, requiredMm: 4500, deficitMm: 1500, compliant: false },
        rear: { declaredMm: 2000, requiredMm: 4000, deficitMm: 2000, compliant: false },
        left: { declaredMm: 1500, requiredMm: 4000, deficitMm: 2500, compliant: false },
        right: { declaredMm: 2000, requiredMm: 4000, deficitMm: 2000, compliant: false },
      });

      expect(assessment.outlines.declaredSetbackPolygons).toHaveLength(1);
      expect(
        sameRingUpToCycleAndWinding(
          assessment.outlines.declaredSetbackPolygons[0]!.map((p) => [p.x, p.y]),
          expectedDeclaredOutline,
        ),
      ).toBe(true);
      expect(assessment.outlines.statutorySetbackPolygons).toHaveLength(1);
      expect(
        sameRingUpToCycleAndWinding(
          assessment.outlines.statutorySetbackPolygons[0]!.map((p) => [p.x, p.y]),
          expectedStatutoryOutline,
        ),
      ).toBe(true);

      const drawing = cad.exportCad(building, format, { exportScope: 'site_plan' });
      expect(drawing.validation.isValid).toBe(true);
      expect(drawing.validation.layers).toContain('A-SITE-STATUTORY');
      expect(drawing.validation.sourceChecks.statutorySetbacks).toMatchObject({
        status: 'ASSESSED',
        declaredSetbacksMm: declaredSetbacks,
        statutorySetbacksMm: { front: 4500, rear: 4000, left: 4000, right: 4000 },
        allDeclaredMeetStatutory: false,
        statutoryOutlineCount: 1,
      });

      const siteOutlines = readLayerPolylinesInCanonical(
        drawing.data,
        format,
        'SITE',
        building.site.plotDepth,
      );
      expect(siteOutlines).toHaveLength(2);
      expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, parcel))).toBe(true);
      expect(siteOutlines.some((r) => sameRingUpToCycleAndWinding(r, expectedDeclaredOutline))).toBe(true);

      const statutoryOutlines = readLayerPolylinesInCanonical(
        drawing.data,
        format,
        'A-SITE-STATUTORY',
        building.site.plotDepth,
      );
      expect(statutoryOutlines).toHaveLength(1);
      expect(sameRingUpToCycleAndWinding(statutoryOutlines[0]!, expectedStatutoryOutline)).toBe(true);

      // Source parcel, declared margins, and canonical building version remain untouched.
      expect(building.site.plotBoundary).toEqual(before.site.plotBoundary);
      expect(building.site.setbacks).toEqual(before.site.setbacks);
      expect(building.version).toBe(before.version);
    },
  );

  it('handles South-facing chamfered irregular parcel and CAD roundtrip coordinates', () => {
    // South-facing road: +Y=front, -Y=rear, +X=left, -X=right
    // Irregular chamfered pentagon with diagonal edge between (22000, 0) and (32000, 10000)
    const parcel: Pt[] = [
      [0, 0],
      [22000, 0],
      [32000, 10000],
      [32000, 26000],
      [0, 26000],
    ];
    // roadWidthM = 12, numFloors = 6, H = 18.6 -> front 3000 mm (+Y side), rear/left/right 3720 mm
    // Top-right horizontal line y=3720 intersects x - y = 22000 at (25720, 3720), and x=28280 line intersects x - y = 22000 at (28280, 6280);
    //Wait: check diagonal edge normal projection! Inset distance of diagonal (nx=1/sqrt2, ny=-1/sqrt2) under rectangle kernel:
    // Let's verify exact Minkowski sweep coordinate via both formula and reopened DXF!
    // Diagonal normal points (+1, -1)/sqrt(2), so obstacle offsets by (+right=3720, -rear=3720),
    // which shifts x - y = 22000 inward by -left - ... wait: shift (dx = -3720, dy = +3720) -> (x - (-3720))? Inward is (-right, +rear)!
    // Point (22000,0) + (-3720, +3720) = (18280, 3720), and (32000,10000) + (-3720, +3720) = (28280, 13720)!
    // Check: x_max=28280 meets (28280, 13720); y_min=3720 meets (18280, 3720)!
    const expectedStatutory: Pt[] = [
      [3720, 3720],
      [18280, 3720],
      [28280, 13720],
      [28280, 23000],
      [3720, 23000],
    ];

    const building = createSiteParcelBuilding(parcel, {
      plotWidth: 32000,
      plotDepth: 26000,
      roadFacing: Direction.South,
      setbacks: { front: 3000, rear: 3720, left: 3720, right: 3720 },
      regulatoryContext: {
        authorityType: 'MUNICIPAL_COUNCIL',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 12,
        buildingHeightM: 18.6,
        numFloors: 6,
        stiltParkingEnabled: false,
      },
    });

    const assessment = assessStatutorySetbacks(building);
    expect(assessment.status).toBe('ASSESSED');
    expect(assessment.statutorySetbacksMm).toEqual({
      front: 3000,
      rear: 3720,
      left: 3720,
      right: 3720,
    });
    expect(assessment.allDeclaredMeetStatutory).toBe(true);
    expect(assessment.outlines.statutorySetbackPolygons).toHaveLength(1);
    expect(
      sameRingUpToCycleAndWinding(
        assessment.outlines.statutorySetbackPolygons[0]!.map((p) => [p.x, p.y]),
        expectedStatutory,
      ),
    ).toBe(true);

    const drawing = cad.exportCad(building, 'dxf', { exportScope: 'site_plan' });
    const statOutlines = readLayerPolylinesInCanonical(drawing.data, 'dxf', 'A-SITE-STATUTORY', 26000);
    expect(statOutlines).toHaveLength(1);
    expect(sameRingUpToCycleAndWinding(statOutlines[0]!, expectedStatutory)).toBe(true);
  });

  it('returns explicit UNASSESSED results with missing inputs when jurisdiction, height, or conditional parameters are missing', () => {
    const parcel: Pt[] = [[0, 0], [30000, 0], [30000, 25000], [0, 25000]];

    // 1. Missing jurisdiction & height (empty regulatoryContext and empty floors)
    const missingBoth = createSiteParcelBuilding(parcel, {
      floors: [],
      setbacks: { front: 3000, rear: 1500, left: 1500, right: 1500 },
    });
    const resMissingBoth = assessStatutorySetbacks(missingBoth);
    expect(resMissingBoth.status).toBe('UNASSESSED');
    expect(resMissingBoth.inputs.missingInputs).toEqual(
      expect.arrayContaining(['authorityType', 'congestionZone', 'buildingHeightM']),
    );
    expect(resMissingBoth.statutorySetbacksMm).toEqual({
      front: null,
      rear: null,
      left: null,
      right: null,
    });
    expect(resMissingBoth.allDeclaredMeetStatutory).toBeNull();
    expect(resMissingBoth.outlines.statutorySetbackPolygons).toEqual([]);
    // Declared outline stays intact and CAD exports no A-SITE-STATUTORY polyline when unassessed
    expect(resMissingBoth.outlines.declaredSetbackPolygons).toHaveLength(1);
    const dxf = cad.exportCad(missingBoth, 'dxf', { exportScope: 'site_plan' });
    expect(readLayerPolylinesInCanonical(dxf.data, 'dxf', 'A-SITE-STATUTORY', missingBoth.site.plotDepth)).toEqual([]);
    expect(readLayerPolylinesInCanonical(dxf.data, 'dxf', 'SITE', missingBoth.site.plotDepth)).toHaveLength(2);

    // 2. REGIONAL_PLAN must remain UNASSESSED rather than guessing municipal margins
    const regional = createSiteParcelBuilding(parcel, {
      regulatoryContext: {
        authorityType: 'REGIONAL_PLAN',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 20,
        stiltParkingEnabled: false,
      },
    });
    const resRegional = assessStatutorySetbacks(regional);
    expect(resRegional.status).toBe('UNASSESSED');
    expect(resRegional.ruleRegime).toBe('REGIONAL_PLAN_UNVERIFIED');
    expect(resRegional.inputs.missingInputs).toContain('regionalPlanApplicability');
    expect(resRegional.outlines.statutorySetbackPolygons).toEqual([]);

    // 3. Road >= 30m Municipal Corporation without corporationClass
    const missingCorpClass = createSiteParcelBuilding(parcel, {
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 30,
        buildingHeightM: 20,
        stiltParkingEnabled: false,
      },
    });
    const resCorpClass = assessStatutorySetbacks(missingCorpClass);
    expect(resCorpClass.status).toBe('UNASSESSED');
    expect(resCorpClass.inputs.missingInputs).toContain('corporationClass');
    expect(resCorpClass.statutorySetbacksMm.front).toBeNull();

    // 4. CONGESTED zone without originalHoldingAreaSqm
    const missingHolding = createSiteParcelBuilding(parcel, {
      regulatoryContext: {
        authorityType: 'MUNICIPAL_COUNCIL',
        congestionZone: 'CONGESTED',
        roadWidthM: 12,
        buildingHeightM: 12,
        numFloors: 4,
      },
    });
    const resHolding = assessStatutorySetbacks(missingHolding);
    expect(resHolding.status).toBe('UNASSESSED');
    expect(resHolding.inputs.missingInputs).toContain('originalHoldingAreaSqm');
    expect(resHolding.statutorySetbacksMm).toEqual({
      front: null,
      rear: null,
      left: null,
      right: null,
    });

    // 5. Road < 18m without numFloors must be UNASSESSED (never silently compute H/5)
    const missingNumFloors = createSiteParcelBuilding(parcel, {
      floors: [],
      regulatoryContext: {
        authorityType: 'MUNICIPAL_COUNCIL',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 12,
        buildingHeightM: 9.6,
        stiltParkingEnabled: false,
      },
    });
    const resFloors = assessStatutorySetbacks(missingNumFloors);
    expect(resFloors.status).toBe('UNASSESSED');
    expect(resFloors.inputs.missingInputs).toContain('numFloors');
    expect(resFloors.statutorySetbacksMm.rear).toBeNull();
    expect(resFloors.outlines.statutorySetbackPolygons).toEqual([]);
  });

  it('reports consumed buildable area cleanly when statutory setbacks exceed narrow plot dimensions', () => {
    const narrowParcel: Pt[] = [[0, 0], [6000, 0], [6000, 6000], [0, 6000]];
    const building = createSiteParcelBuilding(narrowParcel, {
      plotWidth: 6000,
      plotDepth: 6000,
      roadFacing: Direction.North,
      setbacks: { front: 1000, rear: 1000, left: 1000, right: 1000 },
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 20,
        stiltParkingEnabled: false,
      },
    });

    const assessment = assessStatutorySetbacks(building);
    expect(assessment.status).toBe('ASSESSED');
    expect(assessment.statutorySetbacksMm).toEqual({
      front: 4500,
      rear: 4000,
      left: 4000,
      right: 4000,
    });
    expect(assessment.outlines.buildableAreaConsumed).toBe(true);
    expect(assessment.outlines.statutorySetbackPolygons).toEqual([]);
  });

  it('serves statutory setback assessment over POST /api/v1/export/statutory-setbacks', async () => {
    const parcel: Pt[] = [[0, 0], [30000, 0], [30000, 25000], [0, 25000]];
    const building = createSiteParcelBuilding(parcel, {
      roadFacing: Direction.West,
      setbacks: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      regulatoryContext: {
        authorityType: 'MUNICIPAL_CORPORATION',
        corporationClass: 'A',
        congestionZone: 'NON_CONGESTED',
        roadWidthM: 18,
        buildingHeightM: 20,
        stiltParkingEnabled: false,
      },
    });

    const { status, body } = await postStatutorySetbacksViaHttp(building);
    expect(status).toBe(200);
    expect(body.status).toBe('ASSESSED');
    expect(body.statutorySetbacksMm).toEqual({
      front: 4500,
      rear: 4000,
      left: 4000,
      right: 4000,
    });
    expect(body.allDeclaredMeetStatutory).toBe(false);
    expect(body.outlines.statutorySetbackPolygons).toHaveLength(1);
    // West-facing road: -X=front (4500), +X=rear (30000-4000=26000), +Y/-Y=left/right (4000..21000)
    expect(
      sameRingUpToCycleAndWinding(
        body.outlines.statutorySetbackPolygons[0]!.map((p) => [p.x, p.y]),
        [
          [4500, 4000],
          [26000, 4000],
          [26000, 21000],
          [4500, 21000],
        ],
      ),
    ).toBe(true);
  });
});
