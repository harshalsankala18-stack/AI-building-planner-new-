import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Paired quantity study of the captured projects. Generate one regular support
// grid on each bounding box; reuse it, sections, loads and grades for both
// models. Remove the same lift/stair penetrations from the two floor plates.
const require = createRequire(import.meta.url);
const esbuild = createRequire(require.resolve('vite/package.json', {paths:[path.resolve('packages/frontend')]}))('esbuild');
const scratch = await mkdtemp(path.join(tmpdir(),'vanto-materials-'));
const bundle = path.join(scratch,'structural.cjs');
await esbuild.build({entryPoints:['packages/structural-engine/src/index.ts'], bundle:true, platform:'node', outfile:bundle});
const {buildingToFrame, analyzeFrame, evaluateStructuralDesign} = require(bundle);
const shapes = ['h_shape','u_shape','t_shape','l_shape','cruciform_plus','curved_arc','triangle_wedge',
  'y_shape_triwing','c_shape_courtyard','o_shape_donut','butterfly_pinwheel','s_shape_serpentine'];
const input = process.argv[2];
assert.ok(input,'Pass the capture directory from --all-footprints');
const rows = [];
const failed = [];
for (const shape of shapes) {
  try {
  const source = JSON.parse(await readFile(path.join(input,shape+'-4.json'),'utf8'));
  const sample = source.floors.find(f=>f.floorUse==='RESIDENTIAL');
  const xs = sample.boundary.points.map(p=>p.x), ys = sample.boundary.points.map(p=>p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const corners = [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
  const box = {points:corners.map(([x,y])=>({x,y}))};
  const nx = Math.ceil((x1-x0)/5500), ny = Math.ceil((y1-y0)/5500);
  const grid = Array.from({length:(1+nx)*(1+ny)},(_,i)=>({
    x: Math.round(x0 + (x1-x0)*(i%(nx+1))/nx), y: Math.round(y0 + (y1-y0)*Math.floor(i/(nx+1))/ny),
  }));
  async function measure(filled) {
    const building = {...source, floors:source.floors.map(f=>{
      const rooms = filled ? f.rooms.filter(r=>['staircase','lift','service_shaft'].includes(r.type) &&
        r.spaceUse!=='VOID' && !r.openToSky && r.architecturalRole!=='OPEN_TO_SKY_VOID' && !r.tags?.includes('recess:perimeter')) : f.rooms;
      return {...f, rooms, doors:[], windows:[], boundary:filled?box:f.boundary,
        ...(filled ? {apartmentUnits:[], voidBoundaries:[]} : {}),
        columns:grid.map((position,i)=>({id:f.id+'-C'+i,floorId:f.id,position,width:450,depth:500,isStructural:true,shape:'rectangular'}))};
    })};
    const frame = buildingToFrame(building,{columnType:'rectangular_rcc',concreteGrade:'M30',steelGrade:'Fe500',
      slabThicknessMm:175,shearWallThicknessMm:230,liveLoadKnM2:2});
    const design = evaluateStructuralDesign(frame,await analyzeFrame(frame.frame,'builtin-fea'));
    return {floorAreaM2:frame.levels.reduce((sum,level)=>sum+level.floorAreaM2,0),
      stories:frame.levels.length, beams:frame.beams.length, columns:frame.columns.length,
      concreteM3:design.concreteM3, steelTonnes:design.steelMt, maxDc:design.maxDcRatio};
  }
  const clipped = await measure(false), boundingBox = await measure(true);
  assert.equal(clipped.stories,boundingBox.stories);
  assert.ok(boundingBox.floorAreaM2>clipped.floorAreaM2,shape+' control must fill the perimeter recesses');
  const row = {shape, clipped, boundingBox, concreteSavedM3:boundingBox.concreteM3-clipped.concreteM3,
    steelSavedTonnes:boundingBox.steelTonnes-clipped.steelTonnes};
  rows.push(row);
  console.log(JSON.stringify(row));
  } catch (error) {
    failed.push({shape, error: error.message});
    console.error(shape, error.message);
  }
}
await writeFile(path.join(input,'material-comparison.json'),JSON.stringify(rows,null,2)+'\n');
await writeFile(path.join(input,'material-failures.json'),JSON.stringify(failed,null,2)+'\n');
assert.deepEqual(failed, []);
assert.equal(rows.length, shapes.length);
assert.deepEqual(rows.filter(r=>!(r.concreteSavedM3>0 && r.steelSavedTonnes>0)).map(r=>r.shape),[]);
