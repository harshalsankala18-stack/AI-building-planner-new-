import {
  polygonArea,
  polygonIntersectionArea,
  verifyPolygonInParcel,
} from '@ai-floor-planner/geometry-engine';
import { expect, it } from 'vitest';
import { validateAndNormalizeParcel } from '@ai-floor-planner/core';
import {
  studySurfaceParking,
  freezeSocietyStudy,
  verifySocietyStudy,
  estimateSocietyCapacity,
  type GroundLink,
  societyOptions,
  studySociety,
  checkGroundLink,
} from '../site/society-study';
const site = validateAndNormalizeParcel({
  outerMm: [
    [0, 0],
    [360000, 0],
    [360000, 240000],
    [0, 240000],
  ],
}).parcel!;
const towers = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    id: String.fromCharCode(65 + i),
    shape: 'rectangular' as const,
    widthMm: 32000,
    depthMm: 25000,
    storeys: 6,
    homesPerFloor: 4,
  }));
it.each([1, 2, 3, 4, 5, 7])('reserves %i towers and checks both paths to each reservation', (n) => {
  const plan = studySociety(site, towers(n), 'spine');
  expect(plan.reasons).toEqual([]);
  expect(plan.homes).toBe(n * 24);
  expect(plan.routes.length).toBe(n * 2);
  expect(plan.status).toBe('NOT_VERIFIED');
});
it('rejects route obstruction, missing gate and infeasible exact count', () => {
  const list = towers(3);
  const plan = societyOptions(site, list).find((p) => p.pattern === 'spine')!;
  expect(plan.homes).toBe(72);
  const [a, b, c] = plan.towers;
  const footpath = plan.routes.find((p) => p.mode === 'pedestrian' && p.to === 'A')!;
  expect(checkGroundLink(footpath, site, [a!, { ...b!, origin: footpath.path[1]! }, c!])).toBe(false);
  expect(studySociety({ ...site, edges: [] }, list, 'spine').status).toBe('BLOCKED');
  expect(studySociety(site, towers(20), 'spine').status).toBe('BLOCKED');
});

it.each([30, 90, 180, 270])(
  'rotates tower reservations, routes and the actual frontage by %i degrees',
  (angle) => {
    const a = (angle * Math.PI) / 180;
    const tr = ({ x, y }: { x: number; y: number }) => ({
      x: Math.cos(a) * x - Math.sin(a) * y + 800000,
      y: Math.sin(a) * x + Math.cos(a) * y + 500000,
    });
    const parcel = validateAndNormalizeParcel({ outerMm: site.outerMm.map(tr), edges: site.edges }).parcel!;
    const ref = studySociety(site, towers(3), 'spine');
    const result = studySociety(parcel, towers(3), 'spine');
    expect(result.reasons).toEqual([]);
    expect(result.homes).toBe(72);
    expect(result.routes.length).toBe(6);
    for (const [i, t] of result.towers.entries()) {
      const expected = tr(ref.towers[i]!.center);
      expect(t.center.x).toBeCloseTo(expected.x, 4);
      expect(t.center.y).toBeCloseTo(expected.y, 4);
    }
    for (const [i, r] of result.routes.entries()) {
      const expected = tr(ref.routes[i]!.path[0]!);
      expect(r.path[0]!.x).toBeCloseTo(expected.x, 4);
      expect(r.path[0]!.y).toBeCloseTo(expected.y, 4);
      const outside = tr({ ...ref.routes[i]!.path[0]!, y: ref.routes[i]!.path[0]!.y + 0.01 });
      expect(checkGroundLink({ ...r, path: [outside, ...r.path.slice(1)] }, parcel, result.towers)).toBe(
        false,
      );
    }
  },
);
it('rechecks edited offsets with no silent reduction in tower count', () => {
  const program = towers(3);
  const ref = studySociety(site, program, 'spine');
  const moved = studySociety(
    site,
    [program[0]!, { ...program[1]!, offsetXmm: 120000 }, program[2]!],
    'spine',
  );
  expect(moved.status).toBe('BLOCKED');
  expect(moved.towers).toHaveLength(3);
  expect(moved.towers[0]).toEqual(ref.towers[0]);
  expect(moved.towers[2]).toEqual(ref.towers[2]);
});
it.each([0, 30, 90])(
  'reaches the H notch and arc facade across the whole approach width at %i degrees',
  (angle) => {
    const a = (angle * Math.PI) / 180;
    const tr = ({ x, y }: { x: number; y: number }) => ({
      x: Math.cos(a) * x - Math.sin(a) * y + 800000,
      y: Math.sin(a) * x + Math.cos(a) * y + 500000,
    });
    const parcel = validateAndNormalizeParcel({ outerMm: site.outerMm.map(tr), edges: site.edges }).parcel!;
    const [aa, bb, cc] = towers(3);
    const plan = studySociety(
      parcel,
      [aa!, { ...bb!, shape: 'h_shape' }, { ...cc!, shape: 'curved_arc' }],
      'stagger',
    );
    expect(plan.reasons).toEqual([]);
    expect(plan.routes.length).toBe(6);
    for (const link of plan.routes) {
      expect(checkGroundLink(link, parcel, plan.towers)).toBe(true);
      expect(checkGroundLink({ ...link, path: link.path.slice(1) }, parcel, plan.towers)).toBe(false);
      expect(
        checkGroundLink(
          { ...link, facadeAnchor: { ...link.facadeAnchor, x: link.facadeAnchor.x + 1 } },
          parcel,
          plan.towers,
        ),
      ).toBe(false);
      if (link.to === 'A') continue;
      expect(link.arrival.length).toBeGreaterThan(0);
      expect(checkGroundLink({ ...link, arrival: [] }, parcel, plan.towers)).toBe(false);
    }
  },
);

it('round-trips all 72 homes and rejects changed routes, programme and parcel', () => {
  const rows = towers(3);
  const selected = studySociety(site, rows, 'spine');
  const saved = JSON.parse(JSON.stringify(freezeSocietyStudy(site, rows, selected)));
  expect(verifySocietyStudy(site, saved)).toBe(true);
  expect(saved.plan.homes).toBe(72);
  expect(verifySocietyStudy({ ...site, holeSetbackMm: 1000 + (site.holeSetbackMm ?? 0) }, saved)).toBe(false);
  const change = structuredClone(saved);
  change.programme[1].storeys++;
  expect(verifySocietyStudy(site, change)).toBe(false);
  saved.plan.routes.splice(2, 1);
  expect(verifySocietyStudy(site, saved)).toBe(false);
  const route = selected.routes[0]!;
  for (const altered of [
    { ...route, widthMm: 1200 },
    { ...route, levelMm: 500 },
    { ...route, lengthMm: route.lengthMm + 1 },
    { ...route, from: 'missing' },
  ]) {
    expect(checkGroundLink(altered as GroundLink, site, selected.towers)).toBe(false);
  }
});
it('searches a bounded capacity without revising the requested rows', () => {
  const rows = towers(3);
  const copy = structuredClone(rows);
  const result = estimateSocietyCapacity(site, rows[0]!, 7);
  expect(result?.count).toBe(7);
  expect(result?.plan.routes).toHaveLength(14);
  expect(rows).toEqual(copy);
  expect(estimateSocietyCapacity({ ...site, edges: [] }, rows[0]!)).toBeNull();
});

it.each([0, 30, 90])(
  'reserves shared frontage only once, retaining physical bay positions at %i degrees',
  (angle) => {
    const rad = (angle * Math.PI) / 180;
    const parcel = validateAndNormalizeParcel({
      outerMm: site.outerMm.map(({ x, y }) => ({
        x: 600000 + x * Math.cos(rad) - y * Math.sin(rad),
        y: 400000 + x * Math.sin(rad) + y * Math.cos(rad),
      })),
      edges: site.edges,
    }).parcel!;
    const programme = towers(3);
    const plan = studySociety(parcel, programme, 'spine');
    const saved = freezeSocietyStudy(parcel, programme, plan, 12)!;
    const study = saved.surfaceParking!;
    expect(study.bays.length).toBe(12);
    expect(study.status).toBe('NOT_VERIFIED');
    expect(study.shortfall).toBe(0);
    for (const [i, b] of study.bays.entries()) {
      expect(polygonArea(b.boundary)).toBeCloseTo(12500000, 2);
      expect(verifyPolygonInParcel(b.boundary, parcel).inside).toBe(true);
      for (const p of [
        ...study.bays.slice(0, i).map((v) => v.boundary),
        ...plan.towers.map((t) => t.footprint),
      ])
        expect(polygonIntersectionArea(b.boundary, p)).toBeLessThan(0.001);
      const route = plan.routes.find((r) => r.to === b.drivewayTo && r.mode === 'driveway')!;
      const a = route.path[b.segment]!,
        z = route.path[b.segment + 1]!;
      const distances = b.boundary.points
        .map(
          (p) =>
            Math.abs((z.x - a.x) * (p.y - a.y) - (z.y - a.y) * (p.x - a.x)) /
            Math.hypot(z.x - a.x, z.y - a.y),
        )
        .sort((a, b) => a - b);
      expect(distances[1]).toBeCloseTo(route.widthMm / 2, 5);
    }
    expect(verifySocietyStudy(parcel, JSON.parse(JSON.stringify(saved)))).toBe(true);
    study.bays.pop();
    expect(verifySocietyStudy(parcel, saved)).toBe(false);
  },
);
it('keeps parking shortfalls explicit, protects survey voids and refuses unsupported targets', () => {
  const plan = studySociety(site, towers(1), 'spine');
  const first = studySurfaceParking(site, plan, 1).bays[0]!.boundary;
  const cut = validateAndNormalizeParcel({
    outerMm: site.outerMm,
    edges: site.edges,
    holeRingsMm: [first.points],
  }).parcel!;
  const other = studySurfaceParking(cut, plan, 500);
  expect(other.shortfall).toBeGreaterThan(0);
  expect(other.bays.length + other.shortfall).toBe(500);
  expect(other.status).toBe('BLOCKED');
  expect(other.bays.every((p) => polygonIntersectionArea(p.boundary, first) < 0.001)).toBe(true);
  expect(studySurfaceParking(site, { ...plan, status: 'BLOCKED' }, 1).bays).toEqual([]);
  expect(() => studySurfaceParking(site, plan, 501)).toThrow();
});
