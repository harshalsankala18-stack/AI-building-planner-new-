import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)(
  '../packages/frontend/node_modules/playwright',
);
const baseURL = process.env.R1_BASE_URL ?? 'http://localhost:3000';
const dir = new URL('../docs/screenshots/part1-2d-verified/', import.meta.url);
await mkdir(dir, { recursive: true });
const cases = [
  [
    'y_shape_triwing',
    // Stage R1.5 tri-wing frames open each wing to the sky instead of an OTS.
    'none',
    'opposite_mirror',
    'curved_arc',
    '03-2d-y-shape-curved-balconies-corner-doors-nbc-ventilation.png',
    // Stage R1.5: three flats give each Y wing one home (feasibility advisory).
    { count: 3, only2Bhk: true },
  ],
  [
    'triangle_wedge',
    'none',
    'clockwise_rotation',
    'straight',
    '04-2d-triangle-wedge-no-ots-clockwise-rotation.png',
    null,
  ],
  [
    'o_shape_donut',
    'compact_ots',
    'opposite_mirror',
    // The human-scale donut plate has no exterior balcony edge long enough to curve.
    'straight',
    '05-2d-o-shape-wada-courtyard-and-compact-ots.png',
    // The full 46 x 35 m donut ring makes 147 m² halls; the R1.5 bounded plate needs an estate.
    { count: 4, only2Bhk: true, plotM: [60, 50] },
  ],
];
const browser = await chromium.launch({
  args: [
    '--enable-webgl',
    '--enable-unsafe-webgpu',
    '--force-high-performance-gpu',
    '--use-gl=angle',
    process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=gl',
    '--ignore-gpu-blocklist',
  ],
});
try {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1920, height: 1080 },
  });
  const external = [],
    errors = [],
    failures = [];
  await context.route(/^https?:/, async (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin === new URL(baseURL).origin) return route.continue();
    external.push(origin);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  const shot = (name) =>
    page.screenshot({ path: fileURLToPath(new URL(name, dir)) });
  const test = (id) => page.getByTestId(id);
  await page.goto('/login');
  await page
    .getByRole('button', { name: 'Use Demo Credentials & Sign In' })
    .click();
  await page.waitForURL('**/projects');
  const headers = await page.evaluate(() => ({
    Authorization:
      'Bearer ' + JSON.parse(localStorage.getItem('argon_auth_session')).token,
  }));
  for (const [shape, ots, orientation, balcony, filename, program] of cases) {
    try {
      await page.evaluate(() =>
        localStorage.removeItem('argon_studio_store_wizard_v1'),
      );
      await page.goto('/projects/new', { waitUntil: 'domcontentloaded' });
      await test('shape-option-' + shape).click();
      assert.equal(
        await page.locator('[data-testid^="shape-card-"]').count(),
        13,
      );
      const guide = test('intake-setback-guide');
      const inputs = page.locator('input[type=number]');
      await inputs.nth(0).fill('45');
      await inputs.nth(1).fill('35');
      const before = await guide.innerText();
      await inputs.nth(0).fill('46');
      assert.notEqual(before, await guide.innerText());
      assert.match(await guide.innerText(), /1,?610 m²/);
      if (program?.plotM) {
        await inputs.nth(0).fill(String(program.plotM[0]));
        await inputs.nth(1).fill(String(program.plotM[1]));
      }
      if (shape === 'y_shape_triwing') {
        await guide.scrollIntoViewIfNeeded();
        await shot('01-intake-live-setback-guide-and-13-shapes.png');
      }
      await page.getByRole('button', { name: /Continue to Step 02/i }).click();
      assert.equal(await test('toggle-include-study').isChecked(), false);
      await test('select-balcony-geometry').selectOption(balcony);
      await test('select-inter-flat-ots').selectOption(ots);
      await test('select-flat-orientation').selectOption(orientation);
      await test('wizard-floor-count-input').fill('2');
      if (shape === 'y_shape_triwing') {
        await test('toggle-include-dining').scrollIntoViewIfNeeded();
        await shot(
          '02-intake-optional-study-dining-ots-rotation-curved-balconies.png',
        );
      }
      await page.getByRole('button', { name: /Continue to Step 03/i }).click();
      if (program) {
        await page
          .getByRole('button', { name: new RegExp(program.count + ' Units/Floor') })
          .click();
        if (program.only2Bhk) {
          for (const [label, target] of [
            ['1 BHK Suite', 0],
            ['3 BHK Luxury', 0],
            ['4 BHK Grand', 0],
            ['2 BHK Regular', program.count],
          ]) {
            const buttons = page
              .getByText(label, { exact: true })
              .locator('../../..')
              .getByRole('button');
            const edge = target === 0 ? buttons.first() : buttons.last();
            while (await edge.isEnabled()) await edge.click();
          }
        }
      }
      await page.getByRole('button', { name: /Continue to Step 04/i }).click();
      await page
        .getByRole('button', { name: /Generate Architectural Project/i })
        .click();
      await test('tab-2d-plan').waitFor({ timeout: 150000 });
      const id = new URL(page.url()).pathname.split('/').pop();
      const canonical = await page.request.get(
        '/api/projects/' + id + '/canonical',
        { headers },
      );
      assert.equal(canonical.status(), 200);
      const { building } = await canonical.json();
      const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL');
      console.log(
        'Generated',
        id,
        shape,
        JSON.stringify({
          red: building.complianceRating?.redConflictCount,
          violations: building.complianceRating?.violations
            .filter((v) => v.hardReject)
            .map((v) => v.message),
          audit: floor.openingAudit,
        }),
      );
      assert.equal(floor.buildingShape, shape);
      await test('floor-pill-' + floor.id).click();
      await page.locator('svg.floor-plan:visible').first().waitFor();
      await test('plan-ventilation-summary').waitFor();
      if (shape === 'y_shape_triwing') {
        await page.evaluate(() =>
          window.addEventListener('message', (e) => {
            if (
              e.origin === location.origin &&
              e.source ===
                document.querySelector('iframe[title="CAD Studio"]')
                  ?.contentWindow &&
              e.data?.type === 'CAD_LOADED'
            )
              window.r1LoadedFloor = e.data;
          }),
        );
        await test('tab-cad-editor').click();
        await page.waitForFunction(
          (f) =>
            window.r1LoadedFloor?.floorId === f &&
            window.r1LoadedFloor.entityCount > 150,
          floor.id,
          { timeout: 45000 },
        );
        await test('tab-3d-building').click();
        await test('building-3d-canvas').waitFor();
        await page.waitForFunction(
          () => window.__STAGE_V2_BUILDING_METRICS__?.measuredFps > 0,
        );
        assert.ok(floor.rooms.some((r) => r.balconyCurve?.arcs.length));
        assert.ok(await test('building-3d-canvas').isVisible());
        await shot('06-3d-building-curved-balconies-and-new-shape-sync.png');
        await test('tab-2d-plan').click();
        await page.locator('svg.floor-plan:visible').first().waitFor();
      }
      assert.equal(floor.rooms.filter((r) => r.type === 'study').length, 0);
      const courts = floor.rooms.filter(
        (r) =>
          r.tags?.includes('shaft:interflat') &&
          r.architecturalRole === 'OPEN_TO_SKY_VOID',
      );
      if (ots === 'compact_ots')
        assert.ok(courts.length, 'Missing compact inter-flat court');
      else assert.equal(courts.length, 0);
      const curved = floor.rooms.filter(
        (r) => r.balconyCurve?.geometry === balcony,
      );
      if (balcony !== 'straight') {
        assert.ok(curved.length);
        assert.ok(
          await page
            .locator('svg.floor-plan:visible path[data-balcony-curve]')
            .count(),
        );
      }
      const audit = floor.openingAudit;
      assert.equal(audit.nbc2016Compliant, true);
      assert.match(await test('plan-ventilation-summary').innerText(), /NBC 2016 ventilation PASS/);
      assert.equal(await page.locator('.violation-room-overlay:visible').count(), 0);
      // Stage R1.5 may shrink an oversized plate to keep rooms human-scaled;
      // that plate must then pass the wing-plan audit with zero violations.
      const humanScalePlate =
        Math.min(floor.footprintMetrics.spanWidthPct, floor.footprintMetrics.spanDepthPct) < 88 &&
        building.metadata?.spaceStrategy?.audit?.violations?.length === 0;
      for (const span of [floor.footprintMetrics.spanWidthPct, floor.footprintMetrics.spanDepthPct]) {
        assert.ok(span <= 98 && (span >= 88 || humanScalePlate));
      }
      if (humanScalePlate) console.log('HUMAN_SCALE_PLATE', shape, JSON.stringify(floor.footprintMetrics));
      assert.equal(building.complianceRating?.redConflictCount, 0);
      assert.ok(audit.livingWfrPct >= 18 && audit.livingOperablePct >= 8);
      assert.ok(
        audit.cornerBackedDoorsPct >= 95 && audit.passageAreaRatio <= 0.08,
      );
      assert.equal(audit.meetsVentilationTargets, true);
      const dining = floor.rooms.filter((r) => r.type === 'dining');
      assert.equal(
        floor.doors.filter(
          (d) =>
            d.type === 'single' &&
            dining.some((r) => d.connectsRooms.includes(r.id)),
        ).length,
        0,
      );
      if (ots === 'none')
        for (const living of floor.rooms.filter((r) => r.type === 'living')) {
          assert.ok(
            floor.windows.some(
              (w) =>
                w.roomId === living.id &&
                w.fixedOnly === false &&
                floor.walls.some(
                  (h) => h.id === w.wallId && h.wallUse === 'EXTERNAL',
                ),
            ),
          );
        }
      if (shape === 'o_shape_donut')
        assert.ok(
          floor.rooms.some(
            (r) => r.openToSky && r.width >= 4500 && r.height >= 4500,
          ),
        );
      await shot(filename);
      console.log('PASS', shape, JSON.stringify({...audit,...floor.footprintMetrics}));
    } catch (error) {
      failures.push(shape);
      const line = (error.stack ?? '').match(/verify-part1-2d-master\.mjs:(\d+)/)?.[1];
      console.error('FAIL', shape, 'line ' + line, error.message.split('\n')[0]);
    }
  }
  console.log(
    JSON.stringify({
      failedCases: failures,
      externalRequests: external.length,
      consoleAndPageErrors: errors.length,
      errorMessages: errors,
    }),
  );
  assert.equal(failures.length + external.length + errors.length, 0);
} finally {
  await browser.close();
}
