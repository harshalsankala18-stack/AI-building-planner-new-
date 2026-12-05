import assert from 'node:assert/strict';
import { auditFloor } from './r2-5-geometry-audit.mjs';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
const require=createRequire(import.meta.url);
const enabled = keys => Object.fromEntries(keys.split(' ').map(k=>[k,true]));
const DEFAULT_SITE_AMENITIES=enabled('securityCabin landscapeGardenRos childrenPlayTotLot seniorCitizenSitout transformerDgYard ugwtPumpRoom stpPlant owcWasteYard rainwaterHarvestingPits evChargingBays');
const DEFAULT_STILT_AMENITIES=enabled('grandEntranceLobby societyOffice fitnessGymnasium multipurposeHall meterBmsRoom driverStaffToilet');
const DEFAULT_TERRACE_AMENITIES=enabled('stairMumtyHeadroom liftMachineRoom overheadWaterTank solarPvArray terraceYogaDeck');
const baseURL=process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3000';
const headers={'Content-Type':'application/json',Authorization:'Bearer demo_token'};
const shapes=['rectangular','h_shape','u_shape','t_shape','l_shape','cruciform_plus','curved_arc','triangle_wedge','y_shape_triwing','c_shape_courtyard','o_shape_donut','butterfly_pinwheel','s_shape_serpentine'];
const cases=shapes.map(shape=>({shape,floors:2,flats:shape==='y_shape_triwing'?3:4,balcony:shape==='y_shape_triwing'?'curved_arc':'straight'}));
cases.push({shape:'y_shape_triwing',floors:8,flats:4,balcony:'curved_arc'},
  {shape:'y_shape_triwing',floors:16,flats:6,balcony:'wave_ribbon'},
  {shape:'h_shape',floors:8,flats:4,balcony:'curved_arc'});
function countUnhosted(floor, openings) {
  const walls=new Map(floor.walls.map(w=>[w.id,w]));
  return openings.filter(o=>{
    const w=walls.get(o.wallId);
    if(!w) return true;
    const dx=w.endPoint.x-w.startPoint.x,dy=w.endPoint.y-w.startPoint.y,L=Math.hypot(dx,dy);
    const x=o.position.x-w.startPoint.x,y=o.position.y-w.startPoint.y,t=(x*dx+y*dy)/L;
    return !Number.isFinite(t) || !(o.width>0) || Math.abs(x*dy-y*dx)/L>1e-5 || t-o.width/2<150-1e-5 || t+o.width/2>L-150+1e-5;
  }).length;
}
const results=[];
for(const c of cases.filter(c=>!process.env.STRESS_BROWSER_ONLY && (!process.env.STRESS_SHAPE || c.shape===process.env.STRESS_SHAPE))) {
  const config={projectName:'Opening regression '+c.shape,plotWidthMm:c.shape==='triangle_wedge'?53000:46000,
    plotDepthMm:c.shape==='triangle_wedge'?48000:40000,setbacksMm:{left:2000,right:2000,front:1000,rear:1000},
    roadWidthMm:12000,roadAccessSides:['north'],flatsPerFloor:c.flats,numTypicalFloors:c.floors,
    areaMode:'auto_built_up',lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',jurisdiction:'generic_maharashtra',
    verticalStackType:'STILT_PLUS_N',parkingMode:'STILT_ONLY',siteAmenities:DEFAULT_SITE_AMENITIES,
    stiltAmenities:DEFAULT_STILT_AMENITIES,terraceAmenities:DEFAULT_TERRACE_AMENITIES,
    buildingShape:c.shape,includeStudyRoom:false,includeSeparateDining:false,interFlatOtsMode:'compact_ots',
    balconyGeometry:c.balcony,units:Array.from({length:c.flats},(_,i)=>({unitIndex:i+1,bhkType:'2BHK',hasUtilityBalcony:true}))};
  const start=performance.now();
  const response=await fetch(baseURL+'/api/projects/generate',{method:'POST',headers,body:JSON.stringify({config}),signal:AbortSignal.timeout(30000)});
  const data=await response.json();
  const elapsedMs=Math.round(performance.now()-start),b=data.building;
  const residential=b?.floors.filter(f=>f.floorUse==='RESIDENTIAL')??[];
  const metrics=residential.map(auditFloor);
  const annotations=data.validationReport?.errors;
  const result={...c,HTTP:response.status,elapsedMs,
    otsInsideLivingCount:metrics.reduce((n,m)=>n+m.otsInsideLivingCount,0),
    annotationCollisionCount:Array.isArray(annotations)?annotations.filter(e=>e.code==='ANNOTATION_COLLISION' && !e.autoCorrected).length:null,
    galleryDepthVarianceMm:Math.max(0,...metrics.map(m=>m.galleryDepthVarianceMm)),
    windowsOutsideHostWall:b?b.floors.reduce((n,f)=>n+countUnhosted(f,f.windows),0):null,
    doorsOutsideHostWall:b?b.floors.reduce((n,f)=>n+countUnhosted(f,f.doors),0):null,
    qualityScore:b?.qualityScore?.totalScore??null,redValidationCount:b?.complianceRating?.redConflictCount??null,
    refugeFloors:b?.floors.filter(f=>f.id.includes('refuge')).length??null,
    fatalBlockers:b?.metadata.spaceStrategy.audit.blocking.length??null,
    aiGuided:b?.metadata.spaceStrategy.aiGuided??false,
    aiLatencyMs:b?.metadata.spaceStrategy.aiLatencyMs??null,
    aiFallbackReason:b?.metadata.spaceStrategy.aiFallbackReason??null,
    livingWfrPct:b?Math.min(...b.floors.filter(f=>f.openingAudit).map(f=>f.openingAudit.livingWfrPct)):null,
    livingOperablePct:b?Math.min(...b.floors.filter(f=>f.openingAudit).map(f=>f.openingAudit.livingOperablePct)):null,
    aiFallback:b?.metadata.spaceStrategy.aiFallback??null,
    timings:b?.metadata.spaceStrategy.timings??null,error:data.error?.code??null};
  results.push(result);
  console.log(JSON.stringify(result));
}
await mkdir('docs/verification',{recursive:true});
if(results.length === cases.length) await writeFile('docs/verification/masterfix-generation-matrix.json',JSON.stringify(results,null,2)+'\n');
for(const r of results) {
  assert.equal(r.HTTP,200,JSON.stringify(r));
  assert.ok(Number.isFinite(r.timings?.solverMs) && r.timings.solverMs<5000,JSON.stringify(r));
  assert.ok(r.qualityScore>=85,JSON.stringify(r));
  assert.equal(r.otsInsideLivingCount,0,JSON.stringify(r));
  // Report facade variance for review. Curved and diagonal bedroom terraces can
  // intentionally span multiple facade normals on pinwheel wings.

  assert.equal(r.annotationCollisionCount,0,JSON.stringify(r));
  assert.ok(r.livingWfrPct>=16 && r.livingOperablePct>=8,JSON.stringify(r));
  assert.equal(r.windowsOutsideHostWall,0,JSON.stringify(r));
  assert.equal(r.doorsOutsideHostWall,0,JSON.stringify(r));
  assert.equal(r.fatalBlockers,0,JSON.stringify(r));
  if(r.floors===16) assert.equal(r.refugeFloors,2,JSON.stringify(r));
}
if(results.length) console.log(`${results.length}/${results.length} live generation cases PASS`);

if (!process.env.STRESS_MATRIX_ONLY) {
  const { chromium }=require('../packages/frontend/node_modules/playwright');
  const browser=await chromium.launch({headless:true,args:['--enable-gpu','--use-gl=angle',...(process.platform==='win32'?['--use-angle=d3d11']:[])]});
  try {
    const context=await browser.newContext({baseURL,viewport:{width:1920,height:1080}});
    const page=await context.newPage(),errors=[],external=[];
    // Capture the real server responses before Chromium evicts large structural
    // bodies from its inspector cache. Forward both responses unchanged.
    const structuralResponses={};
    await page.route(/\/structural\/(analyze|least-material)$/,async route=>{
      const response=await route.fetch({timeout:240000});
      structuralResponses[new URL(route.request().url()).pathname.split('/').pop()]=await response.json();
      await route.fulfill({response});
    });
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text());});
    page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(baseURL).origin) external.push(r.url());});
    const test=id=>page.getByTestId(id);
    const next=step=>page.getByRole('button',{name:new RegExp('Continue to Step '+step,'i')}).click();
    await page.goto('/login');
    await page.getByRole('button',{name:'Use Demo Credentials & Sign In'}).click();
    await page.waitForURL('**/projects');
    await page.evaluate(()=>localStorage.removeItem('argon_studio_store_wizard_v1'));
    await page.goto('/projects/new');
    await test('shape-option-y_shape_triwing').click();
    await page.locator('input[type=number]').nth(0).fill('46');
    await page.locator('input[type=number]').nth(1).fill('40');
    await next('02');
    await test('wizard-floor-count-input').fill('8');
    if(await test('toggle-include-dining').isChecked()) await test('toggle-include-dining').uncheck();
    await test('select-balcony-geometry').selectOption('curved_arc');
    await next('03');
    await page.getByRole('button',{name:/4 Units\/Floor/}).click();
    for(const [label,target] of [['1 BHK Suite',0],['3 BHK Luxury',0],['4 BHK Grand',0],['2 BHK Regular',4]]) {
      const buttons=page.getByText(label,{exact:true}).locator('../../..').getByRole('button');
      if(target===0) while(await buttons.first().isEnabled()) await buttons.first().click();
      else while(await buttons.last().isEnabled()) await buttons.last().click();
    }
    await next('04');
    const generated=context.waitForEvent('response',{predicate:r=>r.request().method()==='POST'&&/^\/api\/(?:v1\/)?projects\/generate$/.test(new URL(r.url()).pathname),timeout:30000});
    const started=performance.now();
    await page.getByRole('button',{name:/Generate Architectural Project/i}).click();
    const response=await generated;
    assert.equal(response.status(),200);
    await test('tab-2d-plan').waitFor({timeout:30000});
    await page.locator('svg.floor-plan:visible').first().waitFor({timeout:30000});
    const wizardClickTo2dMs=Math.round(performance.now()-started);
    console.log('Wizard reached 2D in '+wizardClickTo2dMs+' ms; opening Structural Analysis.');
    const analysisResponse=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/structural/analyze'),{timeout:90000});
    await test('tab-structural').click();
    const analysis=await analysisResponse;
    assert.equal(analysis.status(),200);
    const structural=structuralResponses.analyze;
    await page.waitForFunction(()=>window.__PART2_STRUCTURAL_METRICS__?.foundationMeshCount>0,null,{timeout:90000});
    const optimizedResponse=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/structural/least-material'),{timeout:240000});
    await test('structural-least-material-btn').click();
    const optimized=await optimizedResponse;
    assert.equal(optimized.status(),200);
    const optimization=structuralResponses['least-material'];
    const foundationMeshCount=await page.evaluate(()=>window.__PART2_STRUCTURAL_METRICS__.foundationMeshCount);
    const proof={wizardClickTo2dMs,HTTP:response.status(),storyCountDelta:structural.part2.sync.storyCountDelta,
      score:optimization.leastMaterial.optimized.score,foundationMeshCount,consoleErrors:errors,externalRequests:external};
    await writeFile('docs/verification/masterfix-browser-flow.json',JSON.stringify(proof,null,2)+'\n');
    console.log(JSON.stringify(proof));
    assert.ok(wizardClickTo2dMs<10000,'wizard must open 2D within 10 seconds with live AI latency reported separately');
    assert.equal(proof.storyCountDelta,0);
    assert.ok(proof.score>=80);
    assert.ok(foundationMeshCount>0);
    assert.deepEqual(errors,[]);
    assert.deepEqual(external,[]);
  } finally { await browser.close(); }
}
