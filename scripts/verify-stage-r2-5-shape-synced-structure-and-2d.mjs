import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, mkdtemp, writeFile, copyFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {auditFloor,auditFrame} from './r2-5-geometry-audit.mjs';
const require=createRequire(import.meta.url);
const {chromium}=require('../packages/frontend/node_modules/playwright');
const baseURL=process.env.E2E_BASE_URL??'http://127.0.0.1:3000';
const fullAudit = process.argv.includes('--all-footprints');
const shapes = ['rectangular','h_shape','u_shape','t_shape','l_shape','cruciform_plus','curved_arc',
  'triangle_wedge','y_shape_triwing','c_shape_courtyard','o_shape_donut','butterfly_pinwheel','s_shape_serpentine'];
const fixtures=fullAudit ? shapes.map(shape=>[shape,4,shape==='triangle_wedge'?53:46,shape==='triangle_wedge'?48:40])
  : [['l_shape',4,52,64],['y_shape_triwing',4,46,40],['y_shape_triwing',3,46,40],['triangle_wedge',4,53,48]];
const shots=path.resolve('docs/screenshots/stage-r2-5-verified');
const scratch=await mkdtemp(path.join(tmpdir(),'vanto-r25-'));
const frameRows = [];
const browser=await chromium.launch({headless:true,args:['--enable-gpu','--use-gl=angle',...(process.platform==='win32'?['--use-angle=d3d11']:[])]});
const ctx=await browser.newContext({baseURL,viewport:{width:1920,height:1080}});
const errors=[],external=[],failures=[];
let page=await ctx.newPage();
const attachPageHooks = async p => {
  try {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Network.enable', { maxTotalBufferSize: 104857600, maxResourceBufferSize: 52428800 });
  } catch { /* fallback if non-Chromium */ }
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
  p.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(baseURL).origin)external.push(new URL(r.url()).origin);});
};
await attachPageHooks(page);
const test=id=>page.getByTestId(id);
const checks=(label,ok)=>{if(!ok)failures.push(label);};
const capture=async (file,valid)=>{await mkdir(shots,{recursive:true});await page.screenshot({path:path.join(valid?shots:scratch,file)});};
try {
  await page.goto('/login');
  await page.getByRole('button',{name:'Use Demo Credentials & Sign In'}).click();
  await page.waitForURL('**/projects');
  const token=await page.evaluate(()=>JSON.parse(localStorage.getItem('argon_auth_session')).token);
  const headers={Authorization:'Bearer '+token};
  await page.close();
  for(const [shape,flats,w,h] of fixtures) {
    page=await ctx.newPage();
    await attachPageHooks(page);
    try {
      const config={projectId:'r25-'+shape+'-'+flats+'-'+Date.now(),projectName:'R2.5 '+shape+' '+flats,plotWidthMm:w*1000,plotDepthMm:h*1000,buildingShape:shape,
        setbacksMm:{left:2000,right:2000,front:2000,rear:2000},roadWidthMm:12000,roadAccessSides:['north'],
        areaMode:'auto_built_up',lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',jurisdiction:'generic_maharashtra',
        verticalStackType:shape==='l_shape'?'BASEMENT_STILT_PLUS_N':'STILT_PLUS_N',parkingMode:'STILT_ONLY',
        flatsPerFloor:flats,numTypicalFloors:4,includeStudyRoom:false,includeSeparateDining:false,interFlatOtsMode:'compact_ots',
        balconyGeometry:shape==='y_shape_triwing'?'curved_arc':'straight',units:Array.from({length:flats},(_,i)=>({unitIndex:i+1,bhkType:'2BHK',hasUtilityBalcony:true}))};
      const started=performance.now(),response=await page.request.post('/api/projects/generate',{headers,data:{config},timeout:60000});
      const data=await response.json();assert.equal(response.status(),200,data.error?.message);
      const b=data.building,f=b.floors.find(f=>f.floorUse==='RESIDENTIAL');
      const levels=b.floors.filter(f=>f.floorUse==='RESIDENTIAL');
      const metrics=levels.map(auditFloor);
      const m={shape,flats,elapsedMs:Math.round(performance.now()-started),qualityScore:b.qualityScore.totalScore,
        aiGuided:b.metadata.spaceStrategy.aiGuided,aiLatencyMs:b.metadata.spaceStrategy.aiLatencyMs,
        aiFallbackReason:b.metadata.spaceStrategy.aiFallbackReason??null,solverMs:b.metadata.spaceStrategy.timings.solverMs,
        otsInsideLivingCount:metrics.reduce((n,m)=>n+m.otsInsideLivingCount,0),
        galleryDepthVarianceMm:Math.max(...metrics.map(m=>m.galleryDepthVarianceMm)),
        livingWfrPct:Math.min(...metrics.map(m=>m.livingWfrPct)),livingOperablePct:Math.min(...metrics.map(m=>m.livingOperablePct))};
      await writeFile(path.join(scratch,shape+'-'+flats+'.json'),JSON.stringify(b));
      const saved=await page.request.put('/api/projects/'+encodeURIComponent(b.projectId)+'/canonical',{headers,data:{building:b}});
      assert.ok(saved.ok(),'Canonical save '+saved.status());
      await page.goto('/projects/'+encodeURIComponent(b.projectId), {waitUntil:'domcontentloaded',timeout:60000});
      await test('tab-2d-plan').click();
      await test('floor-pill-'+f.id).click({timeout:60000});
      const svg=page.locator('svg.floor-plan:visible').first();await svg.waitFor();
      await test('plan-ai-status').waitFor();
      m.annotationCollisionCount=await svg.evaluate(root=>{
        const texts=[...root.querySelectorAll('text[data-room-name]')].map(el=>el.getBoundingClientRect()).filter(r=>r.width&&r.height);
        return texts.reduce((sum,p,i)=>sum+texts.slice(i+1).filter(q=>Math.min(p.right,q.right)>Math.max(p.left,q.left)+1&&Math.min(p.bottom,q.bottom)>Math.max(p.top,q.top)+1).length,0);
      });
      const valid=m.qualityScore>=85&&!m.otsInsideLivingCount&&!m.annotationCollisionCount&&m.livingWfrPct>=16&&m.livingOperablePct>=8&&m.galleryDepthVarianceMm<=50&&levels.every(f=>f.openingAudit?.meetsVentilationTargets);
      checks(shape+' '+flats+' architectural quality',valid);checks(shape+' '+flats+' AI status',m.aiGuided||m.aiFallbackReason==='quota_429');
      console.log(JSON.stringify(m));
      if(shape==='l_shape')await capture('01-2d-l-shape-clean-ots-aligned-balconies-nbc-pass.png',valid);
      if(shape==='y_shape_triwing'&&flats===4)await capture('05-2d-y-shape-4flat-and-3flat-clean-wings-score-85plus.png',valid);
      if(!fullAudit && (shape==='triangle_wedge'||flats===3))continue;
      await test('tab-3d-building').click();await test('building-3d-canvas').waitFor();
      await page.waitForFunction(()=>window.__STAGE_V2_BUILDING_METRICS__?.frameSamples>=120,null,{timeout:135000});
      const fps=await page.evaluate(()=>window.__STAGE_V2_BUILDING_METRICS__.medianFps);
      checks(shape+' exterior FPS',fps>=50);console.log(JSON.stringify({shape,fps}));
      if(shape==='l_shape')await capture('02-3d-building-l-shape-uniform-galleries-and-piers.png',fps>=50&&m.galleryDepthVarianceMm<=50);
      const analysis=page.waitForResponse(r=>r.url().includes('/structural/analyze')&&r.request().method()==='POST',{timeout:180000});
      await test('tab-structural').click();
      const analyzed=await analysis;
      const model=await analyzed.json();
      assert.equal(analyzed.status(),200,model.error?.message ?? 'Structural analysis failed');
      await page.waitForFunction(()=>window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount>0,null,{timeout:120000});
      const proof=auditFrame(model,b);
      proof.foundationMeshCount=await page.evaluate(()=>window.__PART2_STRUCTURAL_METRICS__.foundationMeshCount);
      if (fullAudit) {
        await test('structural-3d-mode-utilization').click();
        await page.waitForFunction(()=>window.__PART2_STRUCTURAL_METRICS__?.viewMode==='utilization');
        const walls = await page.evaluate(()=> {
          const m = window.__PART2_STRUCTURAL_METRICS__;
          return {safe:m.verifiedWallMeshes, red:m.redVerifiedWallMeshes};
        });
        checks(shape+' safe shear wall colours', walls.safe>0 && walls.red===0);
        checks(shape+' member and slab capacities',model.maxDcRatio <= 1);
        const connected = model.connectivityAudit?.connected === true;
        checks(shape+' connected frame', connected);
        frameRows.push({shape, ...proof,connected,readiness:model.structuralRating?.readinessStatus,maxMemberDc:model.maxDcRatio,safeWallMeshes:walls.safe,redSafeWallMeshes:walls.red, concreteM3:model.concreteM3, steelTonnes:model.steelMt});
        checks(shape+' nonempty frame',model.part2.canonical.columns.length>0 &&
          model.part2.canonical.beams.length>0 && model.structural3dModel.concreteElements.some(e=>e.memberType==='SLAB'));
        await page.screenshot({path:path.join(scratch,shape+'-frame.png')});
        await writeFile(path.join(scratch,'footprint-results.json'),JSON.stringify(frameRows,null,2)+'\n');
      }
      console.log(JSON.stringify({shape,...proof}));const clipped=!proof.columnsInCourtyard&&!proof.beamsCrossingCourtyard&&!proof.slabsInCourtyard&&!proof.storyCountDelta&&proof.foundationMeshCount>0;
      checks(shape+' structural clipping',clipped);checks(shape+' structural design',proof.structuralScore>=85&&proof.maxDriftRatio<=0.004);
      await test('structural-3d-mode-concrete').click();await test('structural-view-top').click();
      if(shape==='l_shape')await capture('03-structural-l-shape-topdown-empty-courtyard-no-square-waste.png',clipped);
      await test('structural-view-iso').click();
      if(shape==='l_shape'||shape==='y_shape_triwing') await capture(shape==='l_shape'?'04-structural-l-shape-iso-visible-foundations-and-score-85plus.png':'06-structural-y-shape-true-triwing-frame.png',clipped&&proof.structuralScore>=85);
    }catch(e){failures.push(shape+' '+flats+': '+e.message);console.error(shape,e.message);}
    finally{await page.close().catch(()=>{});}
  }
  checks('browser errors '+errors.length,errors.length===0);checks('external requests '+external.length,external.length===0);
  if(fullAudit)checks('13 distinct structural results',new Set(frameRows.map(row=>row.shape)).size===13);
  console.log(JSON.stringify({failures,diagnostics:scratch}));assert.deepEqual(failures,[]);
  if(fullAudit){
    const out=path.resolve('docs/verification/m1'), images=path.resolve('docs/screenshots/m1-structural');
    await mkdir(out,{recursive:true});await mkdir(images,{recursive:true});
    await copyFile(path.join(scratch,'footprint-results.json'),path.join(out,'structural-footprints.json'));
    for(const {shape} of frameRows)await copyFile(path.join(scratch,shape+'-frame.png'),path.join(images,shape+'-frame.png'));
  }
}finally{await browser.close();}
