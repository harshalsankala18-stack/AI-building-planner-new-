import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('../packages/frontend/node_modules/playwright');
const baseURL = process.env.STAGE_M_BASE_URL || 'http://localhost:3000';
const shots = fileURLToPath(new URL('../docs/screenshots/stage-m-verified/', import.meta.url));
const staged = await mkdtemp(path.join(tmpdir(), 'stage-m-shots-'));
const filenames = [
  '01-wizard-shape-selector.png', '02-2d-h-shape-40x32-pro-plan.png',
  '03-2d-curved-arc-panoramic-windows.png', '04-3d-showstopper-cutaway-doors-interiors.png',
  '05-3d-curved-building-exterior-wow.png', '06-3d-h-shape-courtyard-exterior.png',
];
const cases = [
  ['rectangular', 9140, 15240, 1], ['h_shape', 40000, 32000, 4],
  ['u_shape', 45000, 40000, 4], ['curved_arc', 50000, 55000, 4],
];
const browser = await chromium.launch({
  channel: 'chromium',
  headless: true,
  args: [
    '--enable-gpu',
    '--enable-unsafe-webgpu',
    '--force-high-performance-gpu',
    '--use-gl=angle',
    process.platform === 'win32' ? '--use-angle=d3d11' : '--use-angle=gl',
  ],
});
const context = await browser.newContext({baseURL, viewport: {width: 1600, height: 1000}});
const page = await context.newPage();
const failures = [];
async function screenshot(i) {
  await page.screenshot({path: path.join(staged, filenames[i]), animations: 'disabled'});
}
async function framePlan() {
  const host = page.getByTestId('cad-canvas-host');
  const wallElements = host.locator('svg.floor-plan [data-entity-type="wall"]');
  await wallElements.first().waitFor({state:'attached'});
  const bounds = () => wallElements.evaluateAll(elements => {
    const rects = elements.map(el => el.getBoundingClientRect());
    return {
      left: Math.min(...rects.map(r => r.left)), right: Math.max(...rects.map(r => r.right)),
      top: Math.min(...rects.map(r => r.top)), bottom: Math.max(...rects.map(r => r.bottom)),
    };
  });
  const settle = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  for (let attempt = 0; attempt < 28; attempt++) {
    const view = await host.boundingBox();
    const walls = await bounds();
    const cx = view.x + view.width / 2, cy = view.y + view.height / 2;
    const dx = cx - (walls.left + walls.right) / 2, dy = cy - (walls.top + walls.bottom) / 2;
    await page.mouse.move(cx, cy);
    if (walls.right - walls.left > view.width * 0.85 || walls.bottom - walls.top > view.height * 0.80) {
      await page.mouse.wheel(0, 100);
    } else if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      // The canvas handles pointer moves inside its own bounds. Keep each drag inside it.
      const distance = Math.max(1, Math.abs(dx) / (view.width * 0.3), Math.abs(dy) / (view.height * 0.3));
      await page.mouse.down({button:'middle'});
      await page.mouse.move(cx + dx / distance, cy + dy / distance, {steps:4});
      await page.mouse.up({button:'middle'});
    } else {
      assert.ok(walls.left >= view.x && walls.right <= view.x + view.width &&
        walls.top >= view.y && walls.bottom <= view.y + view.height, 'the full plan must fit on screen');
      await page.mouse.move(12, 12);
      return;
    }
    await settle();
  }
  assert.fail('Could not center and fit all wall geometry: ' + JSON.stringify(await bounds()));
}

async function frameExterior(frame) {
  await frame.evaluate(async () => {
    const controls = window.__THREE_CONTROLS__;
    const camera = window.__THREE_CAMERA__;
    const nodes = Object.values(window.__PASCAL_USE_SCENE__.getState().nodes);
    const points = nodes.filter(n => n.type === 'slab').flatMap(n => n.polygon);
    const xs = points.map(p => p[0]), zs = points.map(p => p[1]);
    const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...zs) - Math.min(...zs);
    const x = Math.min(...xs) + w / 2, z = Math.min(...zs) + d / 2;
    const height = nodes.filter(n => n.type === 'level').reduce((sum, n) => sum + n.baseElevation + n.height, 0);
    const y = height / 2;
    const extent = Math.max(w, d, height);
    await controls.setLookAt(x + extent, y + extent * 0.7, z - extent * 1.5, x, y, z, false);
    if (camera.isOrthographicCamera) {
      await controls.zoomTo((camera.top - camera.bottom) / (extent * 1.53), false);
    }
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

async function verifyWizard() {
  await page.goto('/projects/new');
  const group = page.getByRole('group', {name: 'Building shape and massing options'});
  assert.equal(await group.getByRole('button').count(), 7);
  for (const [id, w, d, label] of [['h_shape', 40, 32, 'H-Shape'], ['curved_arc', 50, 55, 'Curved / Arc']]) {
    await page.getByLabel('Frontage (Width W)').fill(String(w));
    await page.getByLabel('Depth (D)').fill(String(d));
    const button = page.getByTestId('shape-option-' + id);
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    if (id === 'h_shape') { await group.scrollIntoViewIfNeeded(); await screenshot(0); }
    for (let i = 0; i < 3; i++) await page.getByRole('button', {name: /Continue to Step/i}).click();
    const prompt = await page.getByTestId('architectural-prompt').inputValue();
    assert.ok(prompt.includes(label) && prompt.includes(w + ' × ' + d + ' m'), prompt);
    if (id === 'h_shape') for (let i = 0; i < 3; i++) await page.getByRole('button', {name: 'Back', exact: true}).click();
  }
}

function polygonArea(points) {
  return Math.abs(points.reduce((sum, [x, y], i) => {
    const next = points[(i + 1) % points.length];
    return sum + x * next[1] - y * next[0];
  }, 0)) / 2;
}

function inspectFloor(floor, nodes, shape, flats) {
  const levelId = 'level_' + floor.id;
  const children = Object.values(nodes).filter(n => n.parentId === levelId);
  const slab = children.find(n => n.type === 'slab' && !n.metadata?.isBalconySlab);
  assert.ok(slab && slab.polygon.length >= 4);
  const boundary = floor.boundary.points.map(({x, y}) => [x / 1000, y / 1000]);
  const recessArea = floor.rooms.filter(r => r.openToSky && r.tags?.includes('recess:perimeter'))
    .reduce((sum, r) => sum + polygonArea(r.boundary.points.map(({x, y}) => [x / 1000, y / 1000])), 0);
  const guards = floor.walls.filter(w => w.wallCurve === 'arc_chord' && w.wallUse === 'PARAPET')
    .sort((a, b) => a.startPoint.x - b.startPoint.x);
  let apronArea = 0;
  if (guards.length) {
    const arc = [...guards.map(w => w.startPoint), guards.at(-1).endPoint].map(({x, y}) => [x / 1000, y / 1000]);
    const north = Math.min(...boundary.map(p => p[1]));
    apronArea = polygonArea([...arc, [arc.at(-1)[0], north], [arc[0][0], north]]);
  }
  const expectedArea = polygonArea(boundary) - recessArea + apronArea;
  assert.ok(Math.abs(polygonArea(slab.polygon) - expectedArea) < 1e-6, 'canonical and 3D footprint areas must match');
  const rooms = floor.rooms;
  const habitable = rooms.filter(r => ['living', 'dining', 'bedroom', 'study', 'kitchen', 'family_living', 'drawing'].includes(r.type));
  const bathrooms = rooms.filter(r => r.type === 'bathroom');
  const ducts = rooms.filter(r => !r.openToSky && (r.type === 'service_shaft' || /\bduct\b/i.test(r.name)));
  const ratio = r => Math.max(r.width, r.height) / Math.min(r.width, r.height);
  const entries = Object.values(nodes).filter(n => n.type === 'door' && nodes[n.wallId]?.parentId === levelId && n.metadata?.isLivingEntry);
  const livingUnits = entries.map(n => {
    assert.ok(nodes[n.parentId]?.type === 'wall' && nodes[n.parentId].children.includes(n.id), 'unhosted entry ' + n.id);
    return rooms.find(r => r.type === 'living' && n.metadata.connectsRooms.includes(r.id))?.unitId;
  });
  const doorless = rooms.filter(r => r.unitId && !r.openToSky && !['service_shaft','lift','ots'].includes(r.type) &&
    !floor.doors.some(d => d.connectsRooms.includes(r.id)));
  let overlaps = 0;
  for (const [index, a] of rooms.entries()) {
    // These four residential plans use rectangular room polygons. Reject other geometry
    // here so a bounding box can never be mistaken for a polygon intersection.
    const points = a.boundary.points.map(p => [p.x, p.y]);
    assert.equal(polygonArea(points), a.width * a.height);
    assert.ok(points.every(([x,y]) => [a.x,a.x+a.width].includes(x) && [a.y,a.y+a.height].includes(y)));
    overlaps += rooms.slice(index + 1).filter(b =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).length;
  }
  const curved = floor.windows.filter(w => w.category === 'curved_panoramic_glazing');
  const result = {
    shape, floor: floor.id, footprintM2: polygonArea(slab.polygon), vertices: slab.polygon.length,
    maxHabitableAspectRatio: Math.max(...habitable.map(ratio)), maxBathroomAspectRatio: Math.max(...bathrooms.map(ratio)),
    maxDuctAreaM2: Math.max(0, ...ducts.map(r => r.width * r.height / 1e6)), overlaps,
    doorless: doorless.length, curvedGlazing: curved.length, entries: entries.length, flats,
  };
  console.log('FLOOR', JSON.stringify(result));
  assert.equal(floor.buildingShape, shape);
  assert.equal(floor.apartmentUnits.length, flats);
  assert.equal(habitable.filter(r => r.type === 'bedroom').length, flats * (flats === 1 ? 3 : 2));
  assert.ok(result.maxHabitableAspectRatio <= 1.85 && result.maxBathroomAspectRatio <= 1.85 && result.maxDuctAreaM2 <= 8);
  assert.equal(overlaps, 0); assert.equal(doorless.length, 0);
  assert.deepEqual(livingUnits.sort(), floor.apartmentUnits.map(u => u.id).sort());
  if (shape !== 'rectangular') assert.ok(slab.polygon.length > 4);
  if (shape === 'curved_arc') {
    const guard = children.filter(n => n.wallType === 'railing' && n.metadata?.wallCurve === 'arc_chord');
    assert.ok(guard.length > 2 && curved.length > 0);
    for (const w of guard) assert.ok(slab.polygon.some(([x,z]) => x === w.start[0] && z === w.start[1]));
    for (const w of curved) {
      const n = Object.values(nodes).find(n => n.type === 'window' && n.metadata?.canonicalId === w.id);
      assert.equal(nodes[n?.parentId]?.metadata?.wallCurve, 'arc_chord');
    }
  }
  return result;
}

async function inspectCanvas(frame, floor, flats) {
  await frame.waitForFunction(id => {
    const nodes = window.__PASCAL_USE_SCENE__?.getState().nodes;
    return nodes?.['level_' + id] && window.__THREE_SCENE__?.environment && window.__PASCAL_WARMED__ && window.__THREE_GL__?.info.frame > 15;
  }, floor.id, {timeout: 120000});
  const audit = await frame.evaluate(async ({floorId}) => {
    const scene = window.__THREE_SCENE__, gl = window.__THREE_GL__;
    const nodes = window.__PASCAL_USE_SCENE__.getState().nodes;
    let redWireframes = 0, bluePins = 0, treeBatches = 0, texturedFloors = 0;
    scene.traverseVisible(obj => {
      for (const material of [obj.material].flat().filter(Boolean)) {
        const color = material.color?.getHexString();
        if (material.wireframe && color === 'ff0000') redWireframes++;
        if (obj.geometry?.type === 'SphereGeometry' && obj.geometry.parameters.radius < 0.16 &&
            ['2563eb', '3b82f6'].includes(color)) bluePins++;
        if (obj.isInstancedMesh && ['2b6e31','3f8840'].includes(color) && obj.count > 1) treeBatches++;
        if (obj.name.startsWith('zone-floor-') && material.map) texturedFloors++;
      }
    });
    bluePins += [...document.querySelectorAll('[data-room-label], .label-pin')].filter(el =>
      el.checkVisibility({opacityProperty: true, visibilityProperty: true}) && el.getBoundingClientRect().width > 0).length;
    const entries = Object.values(nodes).filter(n => n.type === 'door' && n.metadata?.isLivingEntry &&
      nodes[n.parentId]?.parentId === 'level_' + floorId && nodes[n.parentId]?.children?.includes(n.id)).length;
    const start = performance.now();
    let drawnFrames = 0;
    let rendered = false;
    const afterRender = scene.onAfterRender;
    scene.onAfterRender = function (...args) {
      rendered = true;
      return afterRender.apply(this, args);
    };
    try {
      while (performance.now() - start < 8000) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (rendered) drawnFrames++;
        rendered = false;
      }
    } finally {
      scene.onAfterRender = afterRender;
    }
    const fps = drawnFrames * 1000 / (performance.now() - start);
    return {entries, reportedEntries: window.pascalSyncStatus?.livingEntryDoorCount,
      stairOverhangMm: window.pascalSyncStatus?.stairOverhangMm, redWireframes, bluePins,
      treeBatches, texturedFloors, exposure: gl.toneMappingExposure, toneMapping: gl.toneMapping,
      environment: Boolean(scene.environment), fps};
  }, {floorId: floor.id});
  const canvas = await frame.evaluateHandle(() => window.__THREE_GL__.domElement);
  const bytes = (await canvas.screenshot({timeout:60000})).length;
  console.log('CANVAS', JSON.stringify({...audit, bytes}));
  assert.equal(audit.entries, flats); assert.equal(audit.reportedEntries, flats);
  assert.ok(Number.isFinite(audit.stairOverhangMm) && audit.stairOverhangMm <= 10);
  assert.equal(audit.redWireframes, 0); assert.equal(audit.bluePins, 0);
  assert.ok(audit.treeBatches >= 2 && audit.texturedFloors > 0 && audit.environment);
  assert.equal(audit.exposure, 1.02); assert.equal(audit.toneMapping, 4);
  assert.ok(bytes > 120 * 1024, 'canvas PNG bytes ' + bytes);
  assert.ok(audit.fps >= 15, 'solo FPS ' + audit.fps);
}

async function verifyCase([shape,w,d,flats], headers, canvas = true) {
  const house = flats === 1;
  const data = {projectId: 'stage-m-' + shape + '-' + Date.now(), buildingShape: shape,
    plotWidthMm: w, plotDepthMm: d, roadWidthMm:12000, roadAccessSides:['north'],
    lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT', jurisdiction:'pune_pmc',
    verticalStackType:house?'G_PLUS_N':'STILT_PLUS_N', numTypicalFloors:house?1:3, flatsPerFloor:flats,
    units:Array.from({length:flats},(_,i)=>({unitIndex:i+1,bhkType:house?'3BHK':'2BHK',hasUtilityBalcony:!house})),
    setbacksMm:house?{left:500,right:500,front:1500,rear:1000}:{front:3000,rear:2000,left:2000,right:2000}};
  const response = await page.request.post('/api/projects/generate',{data,headers,timeout:180000});
  assert.equal(response.status(),200);
  const {building,qualityScore} = await response.json();
  console.log('QUALITY', shape, qualityScore.totalScore); assert.ok(qualityScore.totalScore >= 85);
  const expectedMassing = {rectangular: 'COMPACT_DOUBLE_LOADED', h_shape: 'H_SHAPE_WING',
    t_shape: 'T_SHAPE_WING', u_shape: 'U_SHAPE_COURTYARD', l_shape: 'L_SHAPE_CORNER',
    cruciform_plus: 'CRUCIFORM_PLUS', curved_arc: 'CURVED_ARC'};
  assert.equal(building.metadata.generationBrief.buildingMassingShape, expectedMassing[shape]);
  const route = '/api/projects/' + encodeURIComponent(building.projectId);
  assert.ok((await page.request.put(route+'/canonical',{data:{building},headers})).ok());
  const sync = await page.request.post(route+'/sync-from-2d',{data:{building},headers});
  assert.ok(sync.ok());
  const {scene} = await sync.json();
  let previousTop = 0;
  for (const floor of [...building.floors].sort((a,b) => a.level - b.level)) {
    const level = scene.nodes['level_' + floor.id];
    const base = previousTop + level.baseElevation;
    if (floor.elevationMm !== undefined) assert.ok(Math.abs(base * 1000 - floor.elevationMm) < 0.001);
    previousTop = base + level.height;
  }
  const floors = building.floors.filter(f=>f.apartmentUnits?.length);
  assert.equal(floors.length, data.numTypicalFloors);
  for (const f of floors) inspectFloor(f, scene.nodes, shape, flats);
  if (!canvas) return;
  const floor = floors[0];
  await page.goto('/projects/'+building.projectId);
  await page.getByTestId('tab-2d-plan').click();
  await page.getByTestId('floor-pill-'+floor.id).click();
  await page.locator('[data-testid="cad-canvas-host"] svg').first().waitFor();
  if (shape === 'h_shape' || shape === 'curved_arc') await framePlan();
  if (shape === 'h_shape') await screenshot(1);
  if (shape === 'curved_arc') {
    await page.locator('[data-wall-curve="arc_chord"]').first().waitFor({state:'attached'});
    await screenshot(2);
  }
  const errors = [];
  const consoleListener = msg => { if(msg.type()==='error' || /Failed to load material texture/.test(msg.text())) errors.push(msg.text()+' '+msg.location().url); };
  const pageListener = err => errors.push(err.message);
  const responseListener = res => { if(res.status() >= 400) errors.push(res.status()+' '+res.url()); };
  const offline = async route => {
    if (new URL(route.request().url()).origin === new URL(baseURL).origin) return route.continue();
    errors.push('external '+route.request().url()); return route.abort();
  };
  page.on('console', consoleListener); page.on('pageerror',pageListener); page.on('response',responseListener);
  await context.route(/^https?:/,offline);
  try {
    await page.getByTestId('tab-3d-studio').click();
    const iframe = page.locator('iframe[title="Pascal 3D Studio"]');
    await iframe.waitFor();
    const frame = await (await iframe.elementHandle()).contentFrame();
    await frame.waitForFunction(()=>window.pascalSyncStatus?.synced, undefined, {timeout:120000});
    await inspectCanvas(frame,floor,flats);
    if (shape === 'h_shape') await screenshot(3);
    if (shape === 'h_shape' || shape === 'curved_arc') {
      await page.getByTestId('floor-mode-stacked').click();
      await page.getByTestId('wall-mode-full').click();
      await frame.waitForFunction(() => {
        const walls = Object.values(window.__PASCAL_USE_SCENE__.getState().nodes)
          .filter(n => n.type === 'wall' && n.height > 2 && n.visible !== false);
        return window.__PASCAL_USE_VIEWER__.getState().levelMode === 'stacked' &&
          new Set(walls.map(w => w.parentId)).size >= 3;
      });
      const initialFrame = await frame.evaluate(() => window.__THREE_GL__.info.frame);
      await frame.waitForFunction(start => window.__PASCAL_WARMED__ && window.__THREE_GL__.info.frame >= start + 12,
        initialFrame, {timeout:120000});
      await frameExterior(frame);
      await screenshot(shape === 'h_shape'?5:4);
    }
  } finally {
    console.log('BROWSER',shape,JSON.stringify(errors));
    await context.unroute(/^https?:/,offline);
    page.off('console',consoleListener); page.off('pageerror',pageListener); page.off('response',responseListener);
  }
  assert.deepEqual(errors,[]);
}

try {
  await page.goto('/login');
  await page.getByRole('button',{name:'Use Demo Credentials & Sign In'}).click();
  await page.waitForURL('**/projects');
  const token = await page.evaluate(()=>JSON.parse(localStorage.getItem('argon_auth_session')).token);
  await verifyWizard();
  for (const c of cases) {
    try { await verifyCase(c,{Authorization:'Bearer '+token}); console.log('PASS',c[0]); }
    catch(error) { failures.push(c[0]); console.error('FAIL',c[0],error); }
  }
  for (const shape of ['t_shape', 'l_shape', 'cruciform_plus']) {
    await verifyCase([shape, 50000, 55000, 4], {Authorization:'Bearer '+token}, false);
    console.log('PASS supplemental footprint', shape);
  }
  assert.deepEqual(failures,[]);
  await mkdir(shots,{recursive:true});
  for (const name of filenames) await copyFile(path.join(staged,name),path.join(shots,name));
  console.log('VERDICT: PASS (4/4)');
} finally { await browser.close(); }
