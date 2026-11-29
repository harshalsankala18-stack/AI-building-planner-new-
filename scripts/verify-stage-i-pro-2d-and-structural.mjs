
import assert from 'node:assert/strict';
import { mkdir, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');
const base = process.env.STAGE_I_BASE_URL ?? 'http://localhost:3000';
const screenshots = new URL('../docs/screenshots/stage-i-verified/', import.meta.url);
const screenshot = name => fileURLToPath(new URL(name, screenshots));
const failures = [];
let verifiedPlanSvg;

async function check(name, run) {
  try {
    await run();
    console.log('PASS ' + name);
    return true;
  } catch (error) {
    failures.push(name);
    console.error('FAIL ' + name + ' — ' + (error instanceof Error ? error.message : String(error)));
    return false;
  }
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ baseURL: base, viewport: { width: 1600, height: 1080 }, deviceScaleFactor: 1 });
  await page.goto(new URL('/login', base).href);
  await page.getByRole('button', { name: 'Use Demo Credentials & Sign In' }).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(() => JSON.parse(localStorage.getItem('argon_auth_session')).token);
  await page.goto(new URL('/projects/new', base).href);

  await page.getByLabel('Frontage (Width W)').fill('50');
  await page.getByLabel('Depth (D)').fill('65.5');
  await page.getByRole('button', { name: 'N', exact: true }).click();
  await page.getByRole('button', { name: 'Continue to Step 02' }).click();
  await page.getByRole('button', { name: 'Continue to Step 03' }).click();
  await page.getByRole('button', { name: /Quad Flat Layout/ }).click();
  await page.getByRole('button', { name: 'Continue to Step 04' }).click();
  const prompt = page.getByTestId('architectural-prompt');
  const initial = await prompt.inputValue();
  await check('Step 4 composes the exact intake brief', () => {
    assert.ok(initial.length > 220, 'prompt length: ' + initial.length);
    for (const pattern of [/50 × 65\.5/, /north/i, /4 flats per floor/i, /setbacks/i, /ventilation/i, /circulation/i]) {
      assert.match(initial, pattern);
    }
    console.log('Auto-composed prompt length = ' + initial.length);
  });

  await check('Auto-Enhance uses the live endpoint', async () => {
    const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/ai/enhance-brief');
    await page.getByTestId('auto-enhance-prompt-btn').click();
    const response = await responsePromise;
    assert.equal(response.status(), 200);
    const result = await response.json();
    await page.getByRole('status').filter({ hasText: /Enhanced/ }).waitFor();
    assert.equal(await prompt.inputValue(), result.brief);
    assert.ok(result.brief.length > initial.length);
    console.log('Enhancement source = ' + result.source + ', characters = ' + result.brief.length);
    await mkdir(screenshots, { recursive: true });
    const wizardCapture = screenshot('01-wizard-step4-auto-enhanced-prompt.png');
    await access(wizardCapture).catch(() => page.screenshot({ path: wizardCapture }));
  });

  await check('Manual edits persist and chips toggle independently', async () => {
    const custom = 'Make a 5 ft gap between flats in + shape.';
    await prompt.fill(custom);
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Continue to Step 04' }).click();
    assert.equal(await prompt.inputValue(), custom);
    const chip = page.getByRole('button', { name: 'Cross-Ventilated Dining & Kitchen' });
    await chip.click();
    assert.equal(await chip.getAttribute('aria-pressed'), 'true');
    assert.ok((await prompt.inputValue()).startsWith(custom));
    await chip.click();
    assert.equal(await prompt.inputValue(), custom);
    await prompt.fill(initial);
  });

  const generationPromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/projects/generate', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Generate Architectural Project' }).click();
  const generatedResponse = await generationPromise;
  assert.equal(generatedResponse.status(), 200, 'Generation request status');
  const { building, validationReport } = await generatedResponse.json();
  const floor = building.floors.find(level => level.apartmentUnits?.length === 4);
  assert.ok(floor, 'The four-flat typical floor exists.');
  const rooms = floor.rooms.filter(room => room.unitId && ['living', 'dining', 'kitchen', 'bedroom'].includes(room.type));
  const roomById = new Map(floor.rooms.map(room => [room.id, room]));
  const furniture = Object.fromEntries(floor.apartmentUnits.map(unit => [
    unit.id, (floor.furniture ?? []).filter(item =>
      item.mountType !== 'ceiling' && roomById.get(item.roomId)?.unitId === unit.id,
    ).length,
  ]));
  console.log(JSON.stringify({ footprint: floor.boundary.points, rooms: rooms.map(room => (
    { flatId: room.unitId, name: room.name, widthMm: room.width, depthMm: room.height, areaSqM: room.width * room.height / 1e6 }
  )), furniture, geometryErrorCount: validationReport.errors.length }));
  const geometryPass = await check('Mega-plot room area, zero overlap and connected rooms', () => {
    for (const [type, maximum] of [['living', 22], ['kitchen', 16], ['bedroom', 22]]) {
      const matching = rooms.filter(room => room.type === type);
      assert.ok(matching.length > 0, type + ' present');
      assert.ok(matching.every(room => room.width * room.height <= maximum * 1e6), type + ' exceeds Stage I max');
    }
    assert.ok(rooms.filter(room => room.type === 'kitchen').every(
      room => Math.max(room.width, room.height) / Math.min(room.width, room.height) <= 1.7,
    ));
    assert.equal(validationReport.errors.length, 0);
    const disconnected = rooms.filter(room => !floor.doors.some(door => door.connectsRooms?.includes(room.id)));
    assert.deepEqual(disconnected.map(room => room.id), []);
  });

  const ventilationPass = await check('Four perimeter-connected 1650 mm OTS arms and 22 direct-window rooms', () => {
    const slots = floor.rooms.filter(room => room.architecturalRole === 'OPEN_TO_SKY_VOID');
    const xs = floor.boundary.points.map(point => point.x);
    const ys = floor.boundary.points.map(point => point.y);
    const axis = {};
    for (const direction of ['north', 'south', 'west', 'east']) {
      const room = slots.find(item => item.tags?.includes('ots-arm:' + direction));
      assert.ok(room, 'Missing ' + direction + ' arm');
      axis[direction] = direction === 'north' || direction === 'south' ? room.width : room.height;
      assert.equal(axis[direction], 1650);
      const facadeDistances = {
        north: room.y - Math.min(...ys),
        south: Math.max(...ys) - room.y - room.height,
        west: room.x - Math.min(...xs),
        east: Math.max(...xs) - room.x - room.width,
      };
      assert.equal(facadeDistances[direction], 0, direction + ' arm reaches the building facade');
    }
    const byWall = new Map(floor.walls.map(wall => [wall.id, wall]));
    const ventilated = rooms.filter(room => floor.windows.some(window => {
      const wall = byWall.get(window.wallId);
      return window.roomId === room.id && wall && (wall.wallUse === 'EXTERNAL'
        || wall.roomIds.some(id => slots.some(slot => slot.id === id)));
    }));
    console.log(JSON.stringify({ otsWidthsMm: axis, ventilation: [ventilated.length, rooms.length] }));
    assert.equal(floor.walls.filter(wall => new Set(wall.unitIds ?? []).size > 1).length, 0);
    assert.equal(rooms.length, 22);
    assert.equal(ventilated.length, 22);
  });
  const furniturePass = await check('Furniture quantity and pairwise clearances in four flats', () => {
    assert.ok(Object.values(furniture).reduce((sum, count) => sum + count, 0) >= 45);
    assert.ok(Object.values(furniture).every(count => count >= 15));
    for (const unit of floor.apartmentUnits) {
      const items = floor.furniture.filter(item => roomById.get(item.roomId)?.unitId === unit.id);
      assert.ok(items.some(item => ['dining_table_4', 'dining_table_6'].includes(item.kind)));
      assert.ok(items.some(item => item.kind === 'kitchen_counter'));
    }
    const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    const items = floor.furniture.filter(item => roomById.get(item.roomId)?.unitId);
    const bounds = item => [item.xMm, item.yMm, item.xMm + item.widthMm, item.yMm + item.depthMm];
    let wallCollisions = 0, doorSwingCollisions = 0, itemOverlaps = 0;
    for (const [index, item] of items.entries()) {
      const footprint = bounds(item);
      const room = roomById.get(item.roomId);
      const clashesWall = floor.walls.filter(wall => wall.roomIds.includes(room.id)).some(wall => {
        const half = wall.thickness / 2;
        const a = wall.startPoint, b = wall.endPoint;
        const face = Math.abs(a.x - b.x) <= 1
          ? [a.x - half, Math.min(a.y, b.y), a.x + half, Math.max(a.y, b.y)]
          : [Math.min(a.x, b.x), a.y - half, Math.max(a.x, b.x), a.y + half];
        return overlap(footprint, face);
      });
      if (clashesWall) wallCollisions++;
      if (item.mountType !== 'ceiling' && item.kind !== 'area_rug'
        && floor.doors.filter(door => door.connectsRooms.includes(room.id) && ['single', 'double'].includes(door.type))
          .some(door => {
            const radius = Math.max(950, door.width + 120);
            const { x, y } = door.position;
            return overlap(footprint, [x - radius, y - radius, x + radius, y + radius]);
          })) doorSwingCollisions++;
      for (const other of items.slice(index + 1)) {
        if (item.roomId !== other.roomId || item.mountType !== other.mountType
          || item.kind === 'area_rug' || other.kind === 'area_rug') continue;
        if (overlap(footprint, bounds(other))) itemOverlaps++;
      }
    }
    console.log(JSON.stringify({ wallCollisions, doorSwingCollisions, itemOverlaps }));
    assert.deepEqual({ wallCollisions, doorSwingCollisions, itemOverlaps },
      { wallCollisions: 0, doorSwingCollisions: 0, itemOverlaps: 0 });
  });

  await page.getByTestId('studio-mode-tabs').waitFor({ timeout: 45_000 });
  await check('Stage I retains 52 px and 40 px single-row studio chrome', async () => {
    for (const width of [1366, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const dimensions = await page.getByTestId('studio-topbar').evaluate(top => {
        const context = top.nextElementSibling;
        const buttonRows = [...top.querySelectorAll('.studio-tabs button')].map(button => button.getBoundingClientRect().top);
        return {
          topHeight: top.getBoundingClientRect().height,
          contextHeight: context.getBoundingClientRect().height,
          horizontalOverflow: top.scrollWidth - top.clientWidth,
          tabRows: new Set(buttonRows).size,
        };
      });
      assert.deepEqual(dimensions, { topHeight: 52, contextHeight: 40, horizontalOverflow: 0, tabRows: 1 });
    }
  });
  const studioUrl = page.url();

  await check('Live tower structural analysis returns reviewed design metrics', async () => {
    const response = await page.request.post('/api/projects/' + encodeURIComponent(building.projectId) + '/structural/analyze', {
      headers: { Authorization: 'Bearer ' + token },
      data: { designCode: 'IS 456:2000 + IS 1893:2016', seismicZone: 'III', concreteGrade: 'M30', steelGrade: 'Fe500' },
    });
    const result = await response.json();
    console.log('Tower analysis HTTP ' + response.status());
    assert.equal(response.status(), 200, JSON.stringify(result));
    assert.ok(result.columnsAnalyzed >= 20 && result.beamsAnalyzed >= 30);
    assert.ok(result.baseShearKn > 0 && result.maxDriftRatio > 0);
  });
  await check('Revision-bound structural report is a PDF', async () => {
    const response = await page.request.get('/api/projects/' + encodeURIComponent(building.projectId) + '/structural/report.pdf', {
      headers: { Authorization: 'Bearer ' + token },
    });
    console.log('Tower report HTTP ' + response.status());
    assert.equal(response.status(), 200);
    const bytes = await response.body();
    assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    assert.ok(bytes.length > 15 * 1024);
  });
  const showStudioTab = async testId => {
    const tab = page.getByTestId(testId);
    if (!(await tab.isVisible())) await page.goto(studioUrl, { waitUntil: 'domcontentloaded' });
    await tab.dispatchEvent('click', undefined, { timeout: 30_000 });
  };
  let planSvg;
  const annotationPass = await check('Four exterior dimension chains and zero window-tag overlaps', async () => {
    await page.locator('[data-window-annotation]').first().waitFor({ timeout: 10_000 });
    const { svg, ...measured } = await page.evaluate(() => {
      const visible = selector => [...document.querySelectorAll(selector)].filter(
        element => element.getBoundingClientRect().width > 0,
      );
      const tags = visible('[data-window-annotation]');
      const dimensions = visible('[data-room-dimension]');
      const chains = document.querySelectorAll('[data-building-dimension-chain]').length;
      const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const overlaps = tags.reduce((count, tag) => count + dimensions.filter(
        dimension => intersects(tag.getBoundingClientRect(), dimension.getBoundingClientRect()),
      ).length, 0);
      const plan = tags[0]?.ownerSVGElement;
      return {
        windowTags: tags.length, dimensions: dimensions.length, chains, overlaps,
        svg: plan ? new XMLSerializer().serializeToString(plan) : undefined,
      };
    });
    console.log(JSON.stringify(measured));
    assert.ok(measured.windowTags && measured.dimensions && svg);
    planSvg = svg;
    assert.equal(measured.chains, 4);
    assert.equal(measured.overlaps, 0);
  });
  if (geometryPass && ventilationPass && furniturePass && annotationPass) verifiedPlanSvg = planSvg;
  await check('Structural Analysis workspace is available', async () => {
    await showStudioTab('tab-structural');
    assert.ok(await page.getByTestId('structural-analysis-workspace').isVisible());
    assert.equal(await page.getByRole('button', { name: 'Run Structural Analysis' }).isEnabled(), false);
  });
  await check('Four perimeter recesses carry through to stacked 3D slabs', async () => {
    assert.ok(ventilationPass, 'Verify the canonical OTS arms before capturing 3D.');
    await showStudioTab('tab-3d-studio');
    const isPascalFrame = frame => new URL(frame.url(), base).pathname.startsWith('/pascal-studio/');
    const frame = page.frames().find(isPascalFrame)
      ?? await page.waitForEvent('framenavigated', { predicate: isPascalFrame, timeout: 30_000 });
    await frame.waitForFunction(() => {
      const scene = window.__PASCAL_USE_SCENE__?.getState();
      return Object.values(scene?.nodes ?? {}).filter(node => node.type === 'slab' && node.polygon?.length === 20).length >= 1;
    }, undefined, { timeout: 30_000 });
    await page.getByTestId('floor-mode-stacked').dispatchEvent('click');
    await frame.waitForFunction(() => {
      const scene = window.__PASCAL_USE_SCENE__?.getState();
      const recessedSlabs = Object.values(scene?.nodes ?? {}).filter(node => node.type === 'slab' && node.polygon?.length === 20);
      return window.__PASCAL_USE_VIEWER__?.getState().levelMode === 'stacked' && window.__THREE_SCENE__
        && recessedSlabs.length >= 4;
    }, undefined, { timeout: 45_000 });
    await frame.evaluate(() => {
      window.__THREE_CONTROLS__?.setLookAt(63, 53, 70, 25, 7.5, 32.25, false);
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    await page.screenshot({ path: screenshot('05-3d-synced-plus-shape-tower.png'), timeout: 60_000 });
  });


} catch (error) {
  failures.push('Execution');
  console.error(error);
} finally {
  await browser.close();
}
if (verifiedPlanSvg) {
  await check('Capture the verified 2D plan', async () => {
    const drawingBrowser = await chromium.launch({ headless: true });
    try {
      const page = await drawingBrowser.newPage({ viewport: { width: 1800, height: 1350 } });
      await page.setContent(
        '<style>body{margin:0;background:#faf9f5;font-family:Arial}svg{width:100vw;height:100vh}</style>' + verifiedPlanSvg,
      );
      assert.equal(await page.locator('[data-building-dimension-chain]').count(), 4);
      const inView = await page.evaluate(() => {
        const root = document.querySelector('svg');
        const inverse = root.getCTM().inverse();
        const corners = [...root.querySelectorAll('[data-building-dimension-chain]')].flatMap(chain => {
          const { x, y, width, height } = chain.getBBox();
          const matrix = inverse.multiply(chain.getCTM());
          return [[x, y], [x + width, y], [x, y + height], [x + width, y + height]]
            .map(([px, py]) => new DOMPoint(px, py).matrixTransform(matrix));
        });
        const left = Math.min(...corners.map(point => point.x)) - 25;
        const top = Math.min(...corners.map(point => point.y)) - 25;
        const right = Math.max(...corners.map(point => point.x)) + 25;
        const bottom = Math.max(...corners.map(point => point.y)) + 25;
        root.setAttribute('viewBox', [left, top, right - left, bottom - top].join(' '));
        return [...root.querySelectorAll('[data-room-dimension]')].filter(label => {
          const rect = label.getBoundingClientRect();
          return rect.width > 0 && rect.left >= 0 && rect.top >= 0
            && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight;
        }).length;
      });
      assert.ok(inView >= 22, 'The framed screenshot must display the verified floor plan.');
      await page.screenshot({ path: screenshot('02-2d-pro-plus-shape-4flat-plan.png'), timeout: 25_000 });
    } finally {
      await drawingBrowser.close();
    }
  });
}
console.log(failures.length ? 'VERDICT: FAIL — ' + failures.join(', ') : 'VERDICT: PASS');
if (failures.length) process.exitCode = 1;

