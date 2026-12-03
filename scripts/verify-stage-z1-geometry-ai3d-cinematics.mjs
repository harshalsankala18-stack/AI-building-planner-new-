import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');
const base = process.env.STAGE_Z1_BASE_URL ?? 'http://localhost:3000';
const shots = fileURLToPath(
  new URL('../docs/screenshots/stage-z1-verified/', import.meta.url),
);
await mkdir(shots, { recursive: true });
const browser = await chromium.launch({
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=gl',
    '--ignore-gpu-blocklist',
  ],
});
const page = await browser.newPage({
  baseURL: base,
  viewport: { width: 1440, height: 900 },
  acceptDownloads: true,
});
const errors = [],
  external = [],
  failures = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text().slice(0, 200));
});
await page.context().route(/^https?:/, (r) => {
  if (new URL(r.request().url()).origin === new URL(base).origin)
    return r.continue();
  external.push(new URL(r.request().url()).hostname);
  return r.abort();
});
const id = (s) => page.getByTestId(s);
const shot = (name) =>
  page.screenshot({ path: path.join(shots, name + '.png') });
async function check(name, fn) {
  try {
    await fn();
    console.log('PASS', name);
  } catch (e) {
    failures.push(name);
    console.error('FAIL', name, String(e).slice(0, 450));
  }
}
function decodedImage(img) {
  return {
    width: img.naturalWidth,
    height: img.naturalHeight,
    bytes: atob(img.src.split(',')[1]).length,
  };
}
try {
  await page.goto('/login');
  await page
    .getByRole('button', { name: 'Use Demo Credentials & Sign In' })
    .click();
  await page.waitForURL('**/projects');
  const headers = await page.evaluate(() => ({
    Authorization:
      'Bearer ' + JSON.parse(localStorage.getItem('argon_auth_session')).token,
  }));
  const project = 'stage_z1_' + Date.now();
  const specification = {
    projectId: project,
    projectName: 'Courtyard Residences',
    plotWidthMm: 46000,
    plotDepthMm: 35000,
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    roadWidthMm: 12000,
    roadAccessSides: ['north'],
    buildingShape: 'u_shape',
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'pune_pmc',
    verticalStackType: 'BASEMENT_STILT_PLUS_N',
    numTypicalFloors: 4,
    flatsPerFloor: 4,
    stiltHeightMm: 4500,
    basementLevels: 1,
    units: [1, 2, 3, 4].map((n) => ({
      unitIndex: n,
      bhkType: n < 3 ? '2BHK' : '3BHK',
      hasUtilityBalcony: true,
    })),
    siteConfig: {
      developmentType: 'gated_society',
      societyAmenities: {
        causticSwimmingPool: true,
        rooftopInfinityPool: true,
        rooftopSolarPv: true,
      },
      parkingConfig: {
        systemType: 'hydraulic_stack',
        stackLevels: 2,
        basementLevels: 1,
        rampSlopeRatio: 8,
      },
    },
  };
  const gen = await page.request.post('/api/v1/projects/generate', {
    headers,
    timeout: 180000,
    data: specification,
  });
  assert.equal(gen.status(), 200);
  const { building } = await gen.json();
  const projectId = building.projectId;
  const floor = building.floors.find((f) => f.floorUse === 'RESIDENTIAL');
  const saved = await page.request.put(
    '/api/projects/' + encodeURIComponent(projectId) + '/canonical',
    { headers, data: { building } },
  );
  assert.ok(saved.ok(), 'Canonical PUT ' + saved.status());
  await page.goto('/projects/' + encodeURIComponent(projectId));
  await id('tab-2d-plan').click();
  await id('floor-pill-' + floor.id).click();
  await page
    .locator('svg.floor-plan:visible')
    .first()
    .waitFor({ timeout: 30000 });
  await check('floor geometry and markings', async () => {
    const courtyard = floor.rooms.find((r) =>
      r.tags.includes('recess:perimeter'),
    );
    const outline = floor.boundary.points;
    assert.ok(
      courtyard &&
        courtyard.x > Math.min(...outline.map((p) => p.x)) &&
        courtyard.x + courtyard.width < Math.max(...outline.map((p) => p.x)),
      'Courtyard must have an occupied wing on both sides',
    );
    const pts = floor.rooms
      .filter((r) => !r.openToSky)
      .flatMap((r) => r.boundary.points);
    const width =
        Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x)),
      depth =
        Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
    const util = (100 * width * depth) / (42000 * 30000);
    const { default: clip } = await import(
      '../packages/projection-3d/node_modules/polygon-clipping/dist/polygon-clipping.cjs.js'
    );
    const polygon = (p) => [p.points.map((q) => [q.x, q.y])];
    const voids = floor.rooms.filter(
      (r) =>
        r.spaceUse === 'VOID' ||
        r.tags.includes('recess:perimeter') ||
        (r.openToSky && r.type !== 'balcony'),
    );
    const occupied = clip.difference(
      clip.union(...floor.rooms.map((r) => polygon(r.boundary))),
      ...voids.map((r) => polygon(r.boundary)),
      ...(floor.voidBoundaries ?? []).map(polygon),
    );
    const area = occupied.reduce(
      (sum, poly) =>
        sum +
        poly.reduce((s, ring, i) => {
          const twice = ring
            .slice(1)
            .reduce((a, [x, y], j) => a + ring[j][0] * y - ring[j][1] * x, 0);
          return s + ((i ? -1 : 1) * Math.abs(twice)) / 2;
        }, 0),
      0,
    );
    const occupiedPercent = (area * 100) / (42000 * 30000);
    const red = await page.locator('.violation-room-overlay:visible').count();
    const collisions = await page
      .locator('svg.floor-plan:visible')
      .first()
      .evaluate((svg) => {
        const boxes = [
          ...svg.querySelectorAll('[data-room-name],[data-room-dimension]'),
        ].map((n) => n.getBoundingClientRect());
        return boxes.flatMap((a, i) =>
          boxes
            .slice(i + 1)
            .filter(
              (b) =>
                Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
                Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5,
            ),
        ).length;
      });
    const swingHits = await page.locator('svg.floor-plan:visible').first().evaluate(svg => {
      const labels = [...svg.querySelectorAll('[data-room-name],[data-room-dimension]')].map(label => label.getBoundingClientRect());
      return [...svg.querySelectorAll('path.door-swing-arc')].filter(arc => {
        const matrix = arc.getScreenCTM(), length = arc.getTotalLength();
        if (!matrix) return false;
        for (let i = 0; i <= 32; i++) {
          const p = arc.getPointAtLength(length * i / 32).matrixTransform(matrix);
          if (labels.some(b => p.x > b.left && p.x < b.right && p.y > b.top && p.y < b.bottom)) return true;
        }
        return false;
      }).length;
    });
    console.log('Door arcs crossing labels', swingHits);
    assert.equal(swingHits,0);
    console.log(
      JSON.stringify({
        envelopeSpanPercent: util,
        occupiedPercent,
        redValidationCount: red,
        labelCollisions: collisions,
      }),
    );
    assert.ok(util >= 88);
    assert.ok(occupiedPercent >= 88);
    assert.equal(red, 0);
    assert.equal(collisions, 0);
    await shot('01-2d-u-shape-clean-labels-zero-red-boxes');
  });
  await id('2d-ai-3d-floorplan-btn').click();
  for (const [n, scope] of ['whole_floor', 'single_flat'].entries())
    await check(scope, async () => {
      if (n) {
        await id('ai3d-scope-single-flat').click();
        await id('ai3d-flat-selector')
          .getByRole('button', { name: /Flat 101/ })
          .click();
      }
      const preview = page.getByRole('img', { name: '2D crop preview' });
      await preview.waitFor();
      await page.waitForFunction(
        (w) =>
          document.querySelector('img[alt="2D crop preview"]')?.naturalWidth ===
          w,
        n ? 1400 : 1600,
      );
      const response = page.waitForResponse(
        (r) => r.url().endsWith('/ai/floorplan-to-3d-photo'),
        { timeout: 185000 },
      );
      await page
        .getByRole('button', { name: /Generate 3D Floor Plan/ })
        .click();
      const res = await response;
      console.log(scope, 'HTTP', res.status());
      assert.equal(res.status(), 200);
      const out = page.getByRole('img', { name: 'Photoreal 3D floor plan' });
      await out.waitFor({ timeout: 25000 });
      const size = await out.evaluate(decodedImage);
      assert.ok(size.bytes > 81920);
      console.log(scope, JSON.stringify(size));
      const seek = page.getByRole('slider', { name: 'Before / After' });
      await seek.fill('45');
      await seek.fill('100');
      const download = page.waitForEvent('download');
      await page.getByText('Download HD PNG').click();
      assert.match((await download).suggestedFilename(), /3d-plan\.png$/);
      await shot(
        n
          ? '03-ai-3d-floorplan-specific-flat-isolated'
          : '02-ai-3d-floorplan-whole-floor-dark-obsidian',
      );
    });
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await check('single-floor site', async () => {
    await id('tab-3d-studio').click();
    await id('floor-mode-isolate').click();
    await id('floor-pill-' + floor.id).click();
    const siteToggle = id('3d-toggle-site-context');
    if ((await siteToggle.getAttribute('aria-pressed')) !== 'true')
      await siteToggle.click();
    const frame = page
      .frames()
      .find((f) => f.url().includes('/pascal-studio/'));
    assert.ok(frame);
    await frame.waitForFunction(
      (id) =>
        window.__Z1_INTERIOR__?.floorId === id &&
        window.__Z1_INTERIOR__.mode === 'solo',
      floor.id,
      { timeout: 25000 },
    );
    const m = await frame.evaluate(() => window.__Z1_INTERIOR__);
    assert.equal(m.mode, 'solo');
    assert.ok(m.rooftopMeshes > 0);
    assert.equal(m.rooftopPoolVisibleOnLowerFloor, false);
    assert.equal(m.visibleParkingLevels.length, 0);
    assert.ok(m.stackedCarsCount > 0);
    assert.equal(m.strandedExteriorCarsCount, 0);
    assert.equal(m.poolRoadOverlapCount, 0);
    assert.equal(m.poolBuildingOverlapCount, 0);
    console.log(JSON.stringify(m));
    await shot('04-3d-interior-zero-floating-pool-zero-stranded-cars');
  });
  await id('tab-3d-building').click();
  await id('building-3d-canvas').waitFor();
  await check('courtyard and FPS', async () => {
    await page.waitForFunction(
      () =>
        typeof window.__STAGE_V2_BUILDING_METRICS__?.inspectCourtyards ===
        'function',
    );
    const ray = await page.evaluate(() =>
      window.__STAGE_V2_BUILDING_METRICS__.inspectCourtyards(),
    );
    console.log('Courtyard ray probes', JSON.stringify(ray));
    assert.ok(ray.probes > 0);
    assert.equal(ray.blocked, 0);
    const samples = [];
    for (let i = 0; i < 7; i++) {
      await page.waitForTimeout(550);
      samples.push(
        await page.evaluate(
          () => window.__STAGE_V2_BUILDING_METRICS__.measuredFps,
        ),
      );
    }
    const fps = samples.sort((a, b) => a - b)[3];
    console.log('Median FPS', fps);
    assert.ok(fps >= 45);
    await shot('05-3d-building-true-u-shape-open-courtyard');
  });
  const canvas = id('building-3d-canvas');
  for (const [i, mode] of ['car', 'family', 'normal'].entries())
    await check(mode + ' film', async () => {
      if (await id('cinematic-exit-btn').isVisible())
        await id('cinematic-exit-btn').click();
      await id('building-cinematic-btn').click();
      await id('cinematic-mode-' + mode).click();
      const a = await canvas.screenshot();
      const seek = page.getByRole('slider', { name: 'Film timeline' });
      await id('cinematic-play-toggle').click();
      await seek.fill(
        mode === 'car' ? '.29' : mode === 'normal' ? '.88' : '.48',
      );
      await page.waitForTimeout(800);
      const b = await canvas.screenshot();
      const diff = await computeCanvasDiffPct(page, a, b);
      console.log(mode, 'pixelDiffPercent', diff);
      assert.ok(diff > 3);
      await shot(
        [
          '06-3d-building-cinematic-car-arrival',
          '07-3d-building-cinematic-family-arrival',
          '08-3d-building-cinematic-normal-architectural',
        ][i],
      );
      const film = () =>
        page.evaluate(() => window.__STAGE_V2_BUILDING_METRICS__.film);
      if (mode === 'car') {
        const first = await film();
        await seek.fill('.55');
        await page.waitForTimeout(850);
        const next = await film();
        assert.ok(next.barrierDegrees > 80);
        assert.notDeepEqual(next.car, first.car);
      }
      if (mode === 'family') {
        assert.equal((await film()).walkers, 3);
        await seek.fill('.80');
        await page.waitForFunction(
          () => window.__STAGE_V2_BUILDING_METRICS__.film?.reveal === true,
          null,
          { timeout: 10000 },
        );
      }
      await page.keyboard.press('Escape');
      await id('cinematic-exit-btn').waitFor({ state: 'hidden' });
    });
  await check('H-shape courtyard rays', async () => {
    const h = await page.request.post('/api/v1/projects/generate', {
      headers,
      timeout: 180000,
      data: {
        ...specification,
        projectId: project + '_h',
        buildingShape: 'h_shape',
        plotWidthMm: 40000,
        plotDepthMm: 32000,
      },
    });
    assert.equal(h.status(), 200);
    const { building } = await h.json();
    const route = '/projects/' + encodeURIComponent(building.projectId);
    assert.ok(
      (
        await page.request.put('/api' + route + '/canonical', {
          headers,
          data: { building },
        })
      ).ok(),
    );
    await page.goto(route);
    await id(
      'floor-pill-' +
        building.floors.find((f) => f.floorUse === 'RESIDENTIAL').id,
    ).waitFor();
    await id('tab-3d-building').click();
    await page.waitForFunction(
      () =>
        typeof window.__STAGE_V2_BUILDING_METRICS__?.inspectCourtyards ===
        'function',
    );
    const rays = await page.evaluate(() =>
      window.__STAGE_V2_BUILDING_METRICS__.inspectCourtyards(),
    );
    console.log('H courtyard rays', JSON.stringify(rays));
    assert.ok(rays.probes >= 18);
    assert.equal(rays.blocked, 0);
  });
  console.log(JSON.stringify({ external, errors, failures }));
  assert.equal(external.length, 0);
  assert.equal(errors.length, 0);
  assert.equal(failures.length, 0);
} finally {
  await browser.close();
}

async function computeCanvasDiffPct(page, bufBefore, bufAfter) {
  const b64A = bufBefore.toString('base64');
  const b64B = bufAfter.toString('base64');
  return await page.evaluate(
    async ([a64, b64]) => {
      const loadImg = (raw64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = 'data:image/png;base64,' + raw64;
        });
      const [imgA, imgB] = await Promise.all([loadImg(a64), loadImg(b64)]);
      const fullW = Math.min(imgA.width, imgB.width);
      const fullH = Math.min(imgA.height, imgB.height);
      // Center viewport region (avoids left drawer & top/bottom HUD)
      const cropX = Math.floor(fullW * 0.23);
      const cropY = Math.floor(fullH * 0.14);
      const cropW = Math.max(200, Math.floor(fullW * 0.66));
      const cropH = Math.max(200, Math.floor(fullH * 0.72));

      const readData = (img) => {
        const c = document.createElement('canvas');
        c.width = cropW;
        c.height = cropH;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        return ctx.getImageData(0, 0, cropW, cropH).data;
      };
      const dA = readData(imgA);
      const dB = readData(imgB);
      let diff = 0;
      const total = cropW * cropH;
      for (let i = 0; i < dA.length; i += 4) {
        if (
          Math.abs(dA[i] - dB[i]) +
            Math.abs(dA[i + 1] - dB[i + 1]) +
            Math.abs(dA[i + 2] - dB[i + 2]) >
          18
        ) {
          diff++;
        }
      }
      return Number(((diff * 100) / Math.max(1, total)).toFixed(2));
    },
    [b64A, b64B],
  );
}
