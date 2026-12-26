import { describe, expect, it } from 'vitest';
import { assessAreas, auditStiltVertical, checkStiltFit, fitStiltHeights, fitStiltWindows, openingConflicts, refineStiltGrid } from '@ai-floor-planner/planning-engine';
import { studyStilt, stiltTrialIssues } from '../services/stilt-study';
import { projectBuildingScene } from '@ai-floor-planner/projection-3d';
import type { Building, UDCPRComplianceReport } from '@ai-floor-planner/core';
import { handleProjectGeneration } from '../api/generation-routes';
import { assertResidentialCadSource, ResidentialCadSerializer } from '../cad/residential-cad-serializer';
import {
  analyzeFrame, buildingToFrame, convergeStructuralDesignTo85Plus, evaluateFrameConnectivity,
  evaluateStructuralDesign, scoreStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { columnFootprint, deriveUnifiedStructuralFrame, measureStiltCoordination, measureMarkedParking,
  polygonBoundingBox, stiltHeadroom } from '@ai-floor-planner/geometry-engine';

function request(targets: number[], patch = {}) {
  const config = {
    projectName: 'EA4 API test', plotWidthMm: 48000, plotDepthMm: 54000, roadWidthMm: 12000,
    roadAccessSides: ['north'], setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
    jurisdiction: 'generic_maharashtra', buildingShape: 'rectangular',
    lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT', verticalStackType: 'STILT_PLUS_N',
    parkingMode: 'STILT_ONLY', flatsPerFloor: 4, numTypicalFloors: 4,
    areaContractVersion: 1, areaMode: 'specified_unit_areas', includeSeparateDining: false,
    units: targets.map((targetCarpetSqFt,i) => ({ unitIndex: i+1, areaId: 'contract-' + (i+1),
      bhkType: ['2BHK', '2BHK', '3BHK', '4BHK'][i], hasUtilityBalcony: true, targetCarpetSqFt })),
    ...patch,
  };
  return handleProjectGeneration({ config, seed: 1 }, { gemini: null });
}

describe('Provisional frame and parking coordination',()=>{
  const profile={structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',stiltHeightMm:3150,
    efficiency:{minimumCars:14,minimumTwoWheelers:20,maxLoadingPct:55,loadingPriority:'mandatory'}};
  const mix=[850,850,1250,1600];
  const regulatoryContext={authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
    parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',stiltParkingEnabled:true,
    buildingUsage:'RESIDENTIAL_APARTMENT'};
  let compared:Promise<Building>|undefined;
  const withoutUtility = (targets:number[], overrides = {}) => request(targets, {
    structuralLayoutMode:profile.structuralLayoutMode, stiltHeightMm:3150, regulatoryContext,
    flatsPerFloor:targets.length,
    units:targets.map((targetCarpetSqFt,i)=>({unitIndex:i+1,areaId:'home-'+i,targetCarpetSqFt,
      bhkType:targetCarpetSqFt<600?'1BHK':targetCarpetSqFt<1000?'2BHK':targetCarpetSqFt<1500?'3BHK':'4BHK',
      hasUtilityBalcony:false})),
    ...overrides,
  });
  it.each([
    {targets:[850,1250],cars:6,bikes:8,clear:2500},
    {targets:[550,900],cars:6,bikes:8,clear:2500},
    {targets:[850,1250,1600],cars:10,bikes:13,clear:2600},
    {targets:[550,750,950,1800],cars:17,bikes:17,clear:2500},
  ])('keeps the no-utility brief, covered parking and continuous supports for $targets',async({targets,cars,bikes,clear})=>{
    const response=await withoutUtility(targets);
    expect(response.status).toBe(200);
    const b=(response.json as {building:Building}).building;
    const a=b.metadata.areaAssessment!;
    expect(a.outcome).toBe('EXACT');
    expect(a.rows).toHaveLength(4*targets.length);
    expect(a.floors?.every(f=>f.verified && !f.deltaMm2 && !f.overlapMm2 && !f.unassignedMm2)).toBe(true);
    for(const row of a.rows){
      const i=row.request.unitIndex-1;
      expect(row.request.areaId).toBe('home-'+i);
      expect(row.measuredMm2.targetCarpetSqFt!*100).toBe(targets[i]!*9290304);
    }
    expect(b.floors.at(-1)!.elevationMm).toBe(15150);
    if (targets.length===2 && targets[0]===850) {
      const meshes=projectBuildingScene(b).meshes;
      expect(meshes.filter(m=>m.kind==='S-COLS'||m.kind==='S-BEAM')).toHaveLength(
        b.floors.reduce((sum,f)=>sum+f.columns.length+f.beams!.length,0));
    }
    expect(b.floors.every(f=>f.columns.length>=3 && f.beams?.length)).toBe(true);
    expect(b.floors.flatMap(f=>f.rooms).some(r=>r.unitId && r.type==='utility')).toBe(false);
    expect(a.parking).toMatchObject({cars:{required:cars,shortfall:0},twoWheelers:{required:bikes,shortfall:0},
      invalidIds:[],coordination:{status:'REVIEW_REQUIRED',storeyMm:3150,belowBeamMm:clear}});
    expect(3150-Math.max(...b.floors[0]!.beams!.map(m=>m.depthMm))).toBe(clear);
    expect([...a.parking!.connectedIds].sort()).toEqual([...a.parking!.markedIds].sort());
    const turns=a.parking!.coordination!.bays.filter(b=>b.reverseEntry==='LEFT'||b.reverseEntry==='RIGHT');
    expect(turns).toHaveLength(a.parking!.cars.marked);
    for (const turn of turns) {
      expect(turn.rearAxlePath).toHaveLength(20);
      expect(turn.gateTrial?.path.slice(-20)).toEqual(turn.rearAxlePath);
    }
    expect(a.parking!.coordination!.access!.walks.every(w=>w.clear)).toBe(true);
    if (targets[0]===550 && targets[1]===900) {
      const drawing=new ResidentialCadSerializer().serialize(b,{standard:'A',combined:true});
      expect(drawing.verification.isValid).toBe(true);
      expect(drawing.metadata.floorIds).toEqual(b.floors.map(f=>f.id));
      for (const floor of a.floors!) {
        expect(drawing.metadata.areas.find(r=>r.floorId===floor.floorId)?.carpetMm2).toBe(1450*92903.04);
      }
      const rows=a.rows.map((r,i)=>i ? r : {...r, measuredMm2:{...r.measuredMm2,
        targetBuiltUpSqFt:r.measuredMm2.targetBuiltUpSqFt!+1}});
      const stale={...b,metadata:{...b.metadata,areaAssessment:{...a,rows}}};
      expect(()=>new ResidentialCadSerializer().serialize(stale,{standard:'B',combined:true})).toThrow(/verify the exact apartment/);
      expect(()=>new ResidentialCadSerializer().serialize({...b,version:b.version+1},
        {standard:'A',combined:true})).toThrow(/verify the exact apartment/);
    }
    const opts={solverBackend:'builtin-fea' as const,seismicZone:'III' as const,concreteGrade:'M30' as const};
    const connectivity=evaluateFrameConnectivity(buildingToFrame(b,opts));
    expect(connectivity.connected).toBe(true);
    expect(connectivity.supportPaths.crossingsWithoutNode).toEqual([]);
    expect(auditStiltVertical(b).issues).toEqual([]);
    const original=JSON.stringify(b);
    const study=await studyStilt(b,opts,true,false,true);
    expect(JSON.stringify(b)).toBe(original);
    expect(study.status).toBe('REVIEW_REQUIRED');
    expect(study.selected).toMatchObject({connected:true,crossings:0,failedJoints:0,roofMm:15150,
      riseMm:3000,vetoes:[],openingConflicts:[],status:'PASS'});
    const t=study.selected!;
    expect(t.maxDc).toBeLessThanOrEqual(0.92);
    expect(t.drift).toBeLessThanOrEqual(0.004);
    const floors=b.floors.map((f,i)=>({...f,...t.floors[i]}));
    const revised={...b,floors,beams:floors.flatMap(f=>f.beams!)};
    const after=assessAreas(revised,b.metadata.generationBrief!.areaRequirements!);
    expect(stiltTrialIssues(revised,a,after)).toEqual([]);
    for(const row of after.rows){
      const old=a.rows.find(r=>r.unitId===row.unitId && r.floorId===row.floorId)!;
      expect(row.measuredMm2).toEqual(old.measuredMm2);
      expect(row.breakdown!.exactSuperBuiltUpMm2).toEqual(old.breakdown!.exactSuperBuiltUpMm2);
    }
  },180000);
  it('keeps a recovered parking proposal blocked when a mandatory budget or headroom fails',async()=>{
    for(const patch of [{efficiency:{minimumCars:100}},{stiltHeightMm:3000},
      {efficiency:{loadingPriority:'mandatory',maxLoadingPct:55}}]){
      const r=await withoutUtility([550,900],patch);
      expect(r.status).toBe(422);
      expect(r.json).not.toHaveProperty('building');
    }
  },90000);
  const studyModel=()=>compared??=request(mix,{...profile,regulatoryContext}).then(response=>{
    expect(response.status).toBe(200);
    return (response.json as {building:Building}).building;
  });
  let pending:Promise<Building>|undefined;
  const model=()=>pending??=request(mix,profile).then(response=>{
    expect(response.status).toBe(200);
    return (response.json as {building:Building}).building;
  });
  it('detects window head conflicts without changing glazing, sills or the stilt',async()=>{
    const b=await model();
    const hits=openingConflicts(b);
    expect(hits).toHaveLength(52);
    expect(Math.max(...hits.map(h=>h.shortfallMm))).toBe(400);
    const raised=fitStiltHeights(b)!;
    expect(openingConflicts(raised)).toEqual([]);
    expect(raised.floors.map(f=>f.windows)).toEqual(b.floors.map(f=>f.windows));
    expect(raised.floors[0]!.floorHeight).toBe(3150);
    expect(raised.floors.at(-1)!.elevationMm).toBe(16750);
    expect(b.floors.at(-1)!.elevationMm).toBe(15150);
    for (const project of [b,raised]) {
      const roof=project.floors.at(-1)!, top=project.floors.at(-2)!;
      expect(roof.floorUse).toBe('ROOF');
      expect(roof.stairs).toHaveLength(top.stairs.length);
      for (const arrival of roof.stairs) {
        const source=top.stairs.find(s=>s.verticalCoreId===arrival.verticalCoreId)!;
        const flight=top.canonicalStaircases!.find(s=>s.id===source.id)!;
        const record=roof.canonicalStaircases!.find(s=>s.id===arrival.id)!;
        expect(arrival.connectsFloors).toEqual(source.connectsFloors);
        expect(record).toMatchObject({flight1:flight.flight1,flight2:flight.flight2,
          midLanding:flight.midLanding,floorLanding:flight.floorLanding,clearWidthMm:1500});
      }
    }
    // The 100 mm roof wall used to widen every landing to 1,525 mm in
    // the trial. The incoming flight uses 1,500 mm and nine goings.
    expect(raised.floors[1]!.stairs[0]!.treadDepth).toBeCloseTo((5000-2*1500)/9,6);
    expect(raised.floors[1]!.stairs[0]!.treadDepth).toBeLessThan(230);
    expect(auditStiltVertical(raised,b).status).toBe('BLOCKED');
  },45000);
  it('protects every room and sill when fitting heads under actual beams',async()=>{
    const b=await model(),next=fitStiltWindows(b)!;
    expect(openingConflicts(next)).toEqual([]);
    for (const [i,f] of b.floors.entries()) {
      const trial=next.floors[i]!;
      expect(trial.doors).toEqual(f.doors);
      expect(trial.stairs).toEqual(f.stairs);
      expect(trial.windows).toHaveLength(f.windows.length);
      const balances=new Map<string,number>();
      for (const [index,w] of f.windows.entries()) {
        const t=trial.windows[index]!;
        expect(t).toMatchObject({id:w.id,roomId:w.roomId,wallId:w.wallId,sillHeight:w.sillHeight,type:w.type});
        const k=w.roomId+'/'+w.operabilityType;
        balances.set(k,(balances.get(k)??0)+t.width*t.height-w.width*w.height);
      }
      expect([...balances.values()].every(d=>d>=0)).toBe(true);
    }
    const broken=structuredClone(b);
    const window=broken.floors[1]!.windows.find(w=>w.id===openingConflicts(b)[0]!.openingId)!;
    Object.assign(window,{kind:'corner_window'});
    expect(fitStiltWindows(broken)).toBeUndefined();
    const missing=structuredClone(b);
    Object.assign(missing.floors[2]!.canonicalStaircases![0]!,{floorLanding:undefined});
    expect(auditStiltVertical(missing).status).toBe('BLOCKED');
    const off=structuredClone(b);
    Object.assign(off.floors[2]!,{elevationMm:off.floors[2]!.elevationMm!+1});
    expect(auditStiltVertical(off).status).toBe('BLOCKED');
  },45000);
  it('rejects taller floors that shorten treads even with an explicit grade comparison',async()=>{
    const r=await studyStilt(await studyModel(),{solverBackend:'builtin-fea',seismicZone:'III',concreteGrade:'M30'},true,true);
    expect(r.status).toBe('BLOCKED');
    expect(r.selected).toBeUndefined();
    expect(Object.keys(r.rejected??{}).some(k=>k.includes('tread'))).toBe(true);
  },45000);
  it('rejects a 1 mm² ledger change, a changed exact fraction and lost clear area',async()=>{
    const b=await model(),a=b.metadata.areaAssessment!,first=a.rows[0]!;
    const changes=[
      {...first,measuredMm2:{...first.measuredMm2,targetCarpetSqFt:first.measuredMm2.targetCarpetSqFt!+1}},
      {...first,measuredMm2:{...first.measuredMm2,targetBuiltUpSqFt:first.measuredMm2.targetBuiltUpSqFt!-1}},
      {...first,breakdown:{...first.breakdown!,exactSuperBuiltUpMm2:'1/1'}},
      {...first,breakdown:{...first.breakdown!,clearInteriorMm2:first.breakdown!.clearInteriorMm2!-1}},
    ];
    for(const row of changes){
      expect(stiltTrialIssues(b,a,{...a,rows:[row,...a.rows.slice(1)]}).join(' ')).toMatch(/Area contract changed|Clear interior reduced/);
    }
  },45000);
  it('cannot pass on grade alone when a joint still fails',async()=>{
    const frame=buildingToFrame(await model(),{concreteGrade:'M45',seismicZone:'III'});
    const e=evaluateStructuralDesign(frame,await analyzeFrame(frame.frame,'builtin-fea'));
    expect(e.ductileAudit.failedJointCount).toBeGreaterThan(0);
    expect(e.overallStatus).toBe('FAIL');
  },45000);
  it('holds both grade and heights fixed by default',async()=>{
    const r=await studyStilt(await studyModel(),{solverBackend:'builtin-fea',concreteGrade:'M30'});
    expect(r.status).toBe('BLOCKED');
    expect(r.issues?.join(' ')).toMatch(/Opening heads/);
    expect(r.selected).toBeUndefined();
  },60000);
  it('checks every apartment, every crossing and the revised stairs on a read-only comparison',async()=>{
    const b=await studyModel(),snapshot=JSON.stringify(b);
    const r=await studyStilt(b,{solverBackend:'builtin-fea',seismicZone:'III',concreteGrade:'M30'},true,false,true);
    expect(JSON.stringify(b)).toEqual(snapshot);
    expect(r.status).toBe('REVIEW_REQUIRED');
    const trial=r.selected!;
    expect(trial).toMatchObject({riseMm:3000,roofMm:15150,treadMm:250});
    expect(trial.vertical.issues).toEqual([]);
    expect(trial.vertical.stairs).toHaveLength(10);
    expect(trial.vertical.lifts).toHaveLength(10);
    expect(trial.vertical.liftBeamContacts).toBeGreaterThan(0);
    expect(trial.vertical.levels.plinthHeightMm).toBeNull();
    expect(trial.windowChanges.length).toBeGreaterThan(0);
    expect(trial).toMatchObject({crossings:0,failedJoints:0,vetoes:[],connected:true,openingConflicts:[],status:'PASS'});
    expect(trial.twinGapMm2).toBeLessThan(r.originalTwinGapMm2!);
    expect(trial.parking!.connectedIds).toHaveLength(34);
    expect(trial.areas).toHaveLength(16);
    for(const [i,row] of trial.areas.entries()){
      const old=b.metadata.areaAssessment!.rows[i]!;
      expect(row.measuredMm2).toEqual(old.measuredMm2);
      expect(row.breakdown!.exactSuperBuiltUpMm2).toBe(old.breakdown!.exactSuperBuiltUpMm2);
      expect(row.breakdown!.clearInteriorMm2!).toBeGreaterThanOrEqual(old.breakdown!.clearInteriorMm2!);
    }
  },90000);
  it.each([
    {name:'two units',targets:[550,900]},
    {name:'four units',targets:[550,750,950,1800]},
  ])('rechecks the complete fixed-height frame after adjusting grid lines for $name',async({targets})=>{
    const response=await request(targets,{
      structuralLayoutMode:profile.structuralLayoutMode,stiltHeightMm:3150,regulatoryContext,
      flatsPerFloor:targets.length,includeStudyRoom:false,
      units:targets.map((targetCarpetSqFt,i)=>({targetCarpetSqFt,unitIndex:i+1,areaId:'unit-'+(i+1),
        bhkType:targetCarpetSqFt<600?'1BHK':targetCarpetSqFt<1000?'2BHK':'4BHK',hasUtilityBalcony:true})),
    });
    expect(response.status).toBe(200);
    const b=(response.json as {building:Building}).building;
    const original=JSON.stringify(b);
    const options={solverBackend:'builtin-fea' as const,seismicZone:'III' as const,concreteGrade:'M30' as const};
    const r=await studyStilt(b,options,true,false,true);
    expect(JSON.stringify(b)).toBe(original);
    expect(r.status).toBe('REVIEW_REQUIRED');
    expect(r.stats!.analysed).toBeLessThanOrEqual(18);
    const t=r.selected!;
    expect(t.gridMoves?.length).toBeGreaterThan(0);
    expect(t).toMatchObject({riseMm:3000,roofMm:15150,treadMm:250,connected:true,crossings:0,
      failedJoints:0,vetoes:[],openingConflicts:[],status:'PASS',grade:'M60'});
    expect(t.maxDc).toBeLessThanOrEqual(0.92);
    expect(t.longestSpanMm).toBeLessThanOrEqual(r.baseline!.longestSpanMm);
    const floors=b.floors.map((f,i)=>{
      const {floorId,...patch}=t.floors[i]!;
      expect(floorId).toBe(f.id);
      expect(patch.stairs).toEqual(f.stairs);
      expect(patch.canonicalStaircases).toEqual(f.canonicalStaircases);
      expect(patch.floorHeight).toBe(f.floorHeight);
      expect(patch.elevationMm).toBe(f.elevationMm);
      for (const window of patch.windows) {
        const wall=f.walls.find(w=>w.id===window.wallId)!;
        const horizontal=wall.startPoint.y===wall.endPoint.y;
        const dx=(horizontal?window.width:wall.thickness)/2;
        const dy=(horizontal?wall.thickness:window.width)/2;
        const touches=patch.columns.some(c=>{
          const box=polygonBoundingBox(columnFootprint(c));
          return box.x<=window.position.x+dx && box.x+box.width>=window.position.x-dx &&
            box.y<=window.position.y+dy && box.y+box.height>=window.position.y-dy;
        });
        expect(touches,window.id).toBe(false);
      }
      for(const beam of patch.beams!){
        const a=patch.columns.find(c=>c.id===beam.startColumnId)!.position;
        const z=patch.columns.find(c=>c.id===beam.endColumnId)!.position;
        expect(beam.startPoint).toEqual(a);
        expect(beam.endPoint).toEqual(z);
        expect(beam.spanMm).toBe(Math.round(Math.hypot(a.x-z.x,a.y-z.y)));
      }
      return {...f,...patch};
    });
    const revised={...b,floors,beams:floors.flatMap(f=>f.beams!)};
    const req=b.metadata.generationBrief!.areaRequirements!;
    const before=assessAreas(b,req), after=assessAreas(revised,req);
    expect(stiltTrialIssues(revised,before,after)).toEqual([]);
    expect(checkStiltFit(revised)).toEqual([]);
    expect(auditStiltVertical(revised,b).issues).toEqual([]);
    expect(after.rows).toHaveLength(4*targets.length);
    for(const row of after.rows){
      const old=before.rows.find(x=>x.unitId===row.unitId && x.floorId===row.floorId)!;
      expect(row.measuredMm2.targetCarpetSqFt!*100).toBe(targets[row.request.unitIndex-1]!*9290304);
      expect(row.measuredMm2).toEqual(old.measuredMm2);
      expect(row.breakdown!.exactSuperBuiltUpMm2).toEqual(old.breakdown!.exactSuperBuiltUpMm2);
      expect(row.breakdown!.clearInteriorMm2!).toBeGreaterThanOrEqual(old.breakdown!.clearInteriorMm2!);
    }
    const frame=buildingToFrame(revised,{...options,concreteGrade:'M60'});
    const result=evaluateStructuralDesign(frame,await analyzeFrame(frame.frame,'builtin-fea'));
    expect(result.ductileAudit.jointsChecked).toBe(t.joints);
    expect(result.ductileAudit.failedJointCount).toBe(0);
    expect(result.maxDcRatio).toBe(t.maxDc);
    expect(result.overallStatus).toBe('PASS');
    expect(scoreStructuralDesign(result,revised).vetoFailureCount).toBe(0);
  },90000);
  it('does not refine a stale beam endpoint or a changed rise',async()=>{
    const b=await studyModel(),stilt=b.floors[0]!,beam=stilt.beams![0]!;
    const stale={...stilt,beams:[{...beam,endPoint:{...beam.endPoint,x:beam.endPoint.x+1}},...stilt.beams!.slice(1)]};
    for(const first of [stale,{...stilt,floorHeight:stilt.floorHeight+50}]){
      expect(refineStiltGrid(b,{...b,floors:[first,...b.floors.slice(1)]},[stilt.columns[0]!])).toBeUndefined();
    }
  },45000);
  it('blocks a trial when the local parking demand is unavailable',async()=>{
    const r=await studyStilt(await model(),{},true,true);
    expect(r.status).toBe('BLOCKED');
    expect(r.issues?.join(' ')).toMatch(/Parking demand is unknown/);
  },45000);
  it('rechecks paired rotations without widening the worst clear-area difference',async()=>{
    const response=await request([850,850,850,850],{
      structuralLayoutMode:profile.structuralLayoutMode,stiltHeightMm:3150,regulatoryContext,
      units:[1,2,3,4].map(unitIndex=>({unitIndex,areaId:'request-'+unitIndex,
        bhkType:'2BHK',hasUtilityBalcony:true,targetCarpetSqFt:850})),
    });
    const b=(response.json as {building:Building}).building;
    const r=await studyStilt(b,{solverBackend:'builtin-fea',seismicZone:'III'},true,true,true);
    expect(r.status).toBe('REVIEW_REQUIRED');
    expect(r.selected!.strategy).toMatch(/rotate .* and /i);
    expect(r.selected!.failedJoints).toBe(0);
    expect(r.selected!.twinGapMm2).toBeLessThanOrEqual(r.originalTwinGapMm2!);
    expect(r.selected!.areas.every(row=>row.measuredMm2.targetCarpetSqFt===78967584)).toBe(true);
    expect(r.selected!.parking!.cars.shortfall).toBe(0);
    expect(r.selected!.parking!.twoWheelers.shortfall).toBe(0);
  },90000);
  it('retains the connected stilt when a resizing trial would displace its supports', async () => {
    const building = await model();
    const options = { seismicZone: 'III' as const, concreteGrade: 'M30' as const };
    const derived = buildingToFrame(building, options);
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const rating = scoreStructuralDesign(evaluation, building);
    expect(evaluation.connectivityAudit.connected).toBe(true);
    const result = await convergeStructuralDesignTo85Plus(
      building, { options, derived, analysis, evaluation, rating }, { verifyBackend: 'builtin-fea' },
    );
    expect(result.evaluation.connectivityAudit.connected).toBe(true);
    expect(result.evaluation.connectivityAudit.supportPaths.issues).toEqual([]);
    expect(result.derived.columns.map(c => [c.xMm, c.yMm])).toEqual(derived.columns.map(c => [c.xMm, c.yMm]));
    if (result.audit.actionsApplied.some(a => a.endsWith('rejected_disconnected_trial'))) {
      expect(result.audit.converged).toBe(false);
    }
  }, 45000);
  it('retains all 16 areas, connects supports and re-derives the same stations',async()=>{
    const b=await model(),p=b.metadata.areaAssessment!.parking!,c=p.coordination!;
    expect(b.metadata.areaAssessment!.rows.map(r=>r.measuredMm2.targetCarpetSqFt)).toEqual(
      Array(4).fill(mix).flat().map((v:number)=>Math.round(v*92903.04)));
    expect(c.status).toBe('REVIEW_REQUIRED');
    expect(c.issues).toEqual([]);
    expect(p.review.join(' ')).toMatch(/emergency vehicle access remain unverified/);
    expect(c.belowBeamMm).toBe(2500);
    expect(c.shortfallMm).toBe(0);
    expect(p.connectedIds.length).toBe(34);
    expect(c.bays.filter(r=>r.reverseEntry==='LEFT'||r.reverseEntry==='RIGHT')).toHaveLength(14);
    expect(c.bays.filter(r=>r.rearAxlePath?.length===20)).toHaveLength(14);
    expect(c.bays.some(r=>r.beamIds.length)).toBe(true);
    expect(c.columns).toBeGreaterThan(10);
    const again=deriveUnifiedStructuralFrame(b);
    for(const f of b.floors){
      const actual=again.byFloorId.get(f.id)!;
      expect(actual.columns.map(x=>x.position)).toEqual(f.columns.map(x=>x.position));
      expect(f.beams!.length).toBeGreaterThanOrEqual(f.columns.length-1);
      expect(actual.beams.map(b=>[b.startPoint,b.endPoint])).toEqual(f.beams!.map(b=>[b.startPoint,b.endPoint]));
    }
    expect(()=>assertResidentialCadSource(b)).not.toThrow();
  },45000);
  it('keeps the two-flat trial connected and preserves coordinated members on conversion',async()=>{
    const result=await request([850,850],{flatsPerFloor:2,structuralLayoutMode:profile.structuralLayoutMode,stiltHeightMm:3150});
    expect(result.status).toBe(200);
    const b=(result.json as {building:Building}).building;
    const frame=buildingToFrame(b);
    expect(evaluateFrameConnectivity(frame).connected).toBe(true);
    expect(frame.columns.length).toBe(b.floors.flatMap(f=>f.columns).length);
    expect(frame.beams.length).toBe(b.floors.flatMap(f=>f.beams??[]).length);
    for (const c of frame.columns) {
      const col=b.floors[c.floorIndex]!.columns.find(x=>x.id===c.id)!;
      expect([c.xMm,c.yMm,c.widthMm,c.depthMm,c.orientationDeg]).toEqual(
        [col.position.x,col.position.y,col.width,col.depth,col.orientationDeg]);
    }
    for (const beam of frame.beams) {
      const m=b.floors[beam.floorIndex]!.beams!.find(x=>x.id===beam.id)!;
      expect([...beam.startMm,...beam.endMm,beam.widthMm,beam.depthMm]).toEqual(
        [m.startPoint.x,m.startPoint.y,m.endPoint.x,m.endPoint.y,m.widthMm,m.depthMm]);
    }
  },45000);
  it('separates post projections from carpet and connects every stilt destination to a gate',async()=>{
    const a=(await model()).metadata.areaAssessment!,c=a.parking!.coordination!;
    for(const {breakdown:d} of a.rows){
      expect(d!.clearInteriorMm2!+d!.columnProjectionMm2!).toBe(d!.usableInteriorMm2);
    }
    expect(a.rows[0]!.breakdown!.clearInteriorMm2).not.toBe(a.rows[1]!.breakdown!.clearInteriorMm2);
    expect(a.floorBudgets!.every(f=>f.loadingPct!<=50 && f.commonSqFt<1356)).toBe(true);
    expect(c.access!.walks).toHaveLength(4);
    expect(c.access!.walks.every(w=>w.clear)).toBe(true);
    expect(c.access!.crossing).toHaveLength(2);
    expect(c.access!.turning!.spaces.filter(s=>s.clear)).toHaveLength(3);
    expect(c.access!.approach).toMatchObject({groundToStiltMm:null,grade:'NOT_VERIFIED'});
    expect(c.access!.emergency.approaches.filter(t=>t.clear)).toHaveLength(2);
    expect(c.bays.filter(r=>r.gateTrial)).toHaveLength(14);
    for(const r of c.bays.filter(x=>x.gateTrial))
      expect(r.gateTrial!.path.slice(-20)).toEqual(r.rearAxlePath);
  },45000);
  it('detects a missing pedestrian gate, a disconnected foyer and an undersized or displaced threshold',async()=>{
    const b=await model(),s=b.floors[0]!;
    const missing={...b,site:{...b.site,accessPoints:b.site.accessPoints!.filter(g=>g.id!=='acc_walk_entry')}};
    expect(measureStiltCoordination(missing)?.status).toBe('BLOCKED');
    const match=(id:string)=>id.endsWith('door_stilt_foyer_lobby');
    for(const doors of [s.doors.filter(d=>!match(d.id)),
      s.doors.map(d=>match(d.id)?{...d,width:899}:d),
      s.doors.map(d=>match(d.id)?{...d,position:{...d.position,x:d.position.x+1000}}:d)]){
      const c=measureStiltCoordination({...b,floors:[{...s,doors},...b.floors.slice(1)]})!;
      expect(c.status).toBe('BLOCKED');
      expect(c.access!.walks.every(w=>!w.clear)).toBe(true);
    }
    const narrowed=measureStiltCoordination({...b,site:{...b.site,accessPoints:b.site.accessPoints!.map(g=>
      g.id.startsWith('acc_main_')?{...g,width:1799}:g)}})!;
    expect(narrowed.bays.some(x=>x.gateTrial)).toBe(false);
    expect(narrowed.access!.emergency.approaches.some(t=>t.clear)).toBe(false);
    const raised=measureStiltCoordination({...b,metadata:{...b.metadata,siteLevels:{finishedGroundElevationMm:-450}}});
    expect(raised?.access?.approach).toMatchObject({groundToStiltMm:450,grade:'NOT_VERIFIED'});
  },45000);
  it.each([[50,200],[48,422]])('enforces a mandatory %i percent cap independently of carpet',async(maxLoadingPct,status)=>{
    const response=await request(mix,{...profile,efficiency:{...profile.efficiency,maxLoadingPct}});
    expect(response.status).toBe(status);
    if(status===422)expect(response.json).not.toHaveProperty('building');
    expect(response.json).toMatchObject({areaAssessment:{status:'EXACT'}});
  },45000);
  it('blocks a below-beam shortfall without altering the requested height',async()=>{
    const response=await request(mix,{...profile,stiltHeightMm:3000,
      parkingConfig:{systemType:'standard_stilt',basementLevels:0,clearParkingHeightMm:3150}});
    expect(response.status).toBe(422);
    expect(response.json).not.toHaveProperty('building');
    expect(response.json).toMatchObject({error:{code:'PROJECT_BUDGET_UNMET'},areaAssessment:{
      status:'EXACT',parking:{coordination:{status:'BLOCKED',storeyMm:3000,belowBeamMm:2350,shortfallMm:50}}}});
  },45000);
  it('takes depth above the stilt, rejects a false clear height and rejects missing section data',async()=>{
    const b=await model(), [s,r]=b.floors;
    const change=(depthMm:number)=>({...b,floors:[{...s!,parkingClearHeightMm:3200,
      beams:s!.beams!.map((m,i)=>i===0?{...m,depthMm}:m)},r!,...b.floors.slice(2)]});
    expect(stiltHeadroom(b,s!).beams.map(m=>m.id)).toEqual(s!.beams!.map(m=>m.id));
    expect(stiltHeadroom(change(750),change(750).floors[0]!).clearance).toBe(2400);
    expect(measureStiltCoordination(change(751))?.shortfallMm).toBe(1);
    expect(measureStiltCoordination(change(NaN))?.status).toBe('BLOCKED');
  },45000);
  it('does not accept a coordinated frame with a missing intermediate column or a missing source beam',async()=>{
    const b=await model(),f=b.floors[2]!;
    const original=evaluateFrameConnectivity(buildingToFrame(b));
    expect(original.connected).toBe(true);
    expect(original.supportPaths.rootedColumns).toBe(original.supportPaths.checkedColumns);
    const isolated=f.columns[0]!.id;
    for(const floor of [{...f,columns:f.columns.slice(1)},
      {...f,beams:f.beams!.filter(m=>m.startColumnId!==isolated&&m.endColumnId!==isolated)}]){
      const changed={...b,floors:b.floors.map(level=>level.id===f.id?floor:level)};
      const audit=evaluateFrameConnectivity(buildingToFrame(changed));
      expect(audit.connected).toBe(false);
      expect(audit.affectedFloors).toContain(2);
    }
  },45000);
  it('rejects a displaced or deleted roof support in the CAD source',async()=>{
    const b=await model(),roof=b.floors.at(-1)!;
    for(const columns of [roof.columns.slice(1),roof.columns.map((c,i)=>i?c:{...c,position:{...c.position,x:c.position.x+50}})]){
      const changed={...b,floors:[...b.floors.slice(0,-1),{...roof,columns}]};
      expect(()=>assertResidentialCadSource(changed)).toThrow();
      expect(measureStiltCoordination(changed)?.status).toBe('BLOCKED');
    }
  },45000);
  it('detects the rotated face of a column intruding into a stall',async()=>{
    const b=await model(),s=b.floors[0]!;
    const bay=s.rooms.find(r=>r.name==='C-1')!,box=polygonBoundingBox(bay.boundary);
    const c={...s.columns[0]!,width:300,depth:450,orientationDeg:90,
      position:{x:box.x+box.width+180,y:box.y+box.height/2}};
    expect(polygonBoundingBox(columnFootprint(c)).width).toBe(450);
    const changed={...b,floors:[{...s,columns:[...s.columns.slice(1),c]},...b.floors.slice(1)]};
    expect(measureMarkedParking(changed).invalid).toContain(bay.id);
    expect(measureStiltCoordination(changed)?.status).toBe('BLOCKED');
  },45000);
});

it.each([[850,850],[850,900],[900,850]])('preserves %i and %i plus two larger flats through final synthesis', async (a,b) => {
  const targets = [a,b,1250,1600];
  const response = await request(targets);
  expect(response.status).toBe(200);
  const { building, udcprReport } = response.json as { building: Building; udcprReport: UDCPRComplianceReport };
  const audit = building.metadata.areaAssessment!;
  expect(audit.outcome).toBe('EXACT');
  expect(audit.rows).toHaveLength(16);
  if (a===850 && b===850) {
    expect(building.metadata.tags).toContain('STRUCTURAL_DESIGN_DEFERRED');
    expect(building.floors.every(f=>!f.columns.length&&!f.beams?.length)).toBe(true);
    const meshes=projectBuildingScene(building).meshes;
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.filter(m=>m.kind==='S-COLS'||m.kind==='S-BEAM')).toEqual([]);
  }
  expect(building.metadata.heightAudit!.errors).toEqual([]);
  expect(udcprReport.status).toBe('NOT_VERIFIED');
  expect(building.metadata.reraAreaStatement!.flats.map(f => f.reraCarpetSqft)).toEqual(Array(4).fill(targets).flat());
  for (const floor of audit.floors!) {
    const report = udcprReport.rulesChecked.find(r => r.id === 'parking.carpet.' + floor.floorId)!;
    const parked = JSON.parse(String(report.actual)) as { unitId: string; areaMm2: number }[];
    for (const r of audit.rows.filter(row => row.floorId === floor.floorId)) {
      expect(r.apartmentKey).toBe(floor.floorId + '/contract-' + r.request.unitIndex);
      expect(r.differencesSqFt.targetCarpetSqFt).toBe(0);
      expect(parked.find(p => p.unitId === r.unitId)?.areaMm2).toBe(r.measuredMm2.targetCarpetSqFt);
    }
  }
}, 45000);

it('does not promote exact carpet when the measured building fails another check', async () => {
  const response = await request([850,850,1250,1600], { plinthFloorLevel: 5, finishedGroundElevationMm: -450 });
  expect(response.status).toBe(422);
  expect(response.json).toMatchObject({ error: { code: 'PLAN_QUALITY_ERROR' }, areaAssessment: { outcome: 'EXACT' } });
  expect(response.json).not.toHaveProperty('building');
}, 45000);

describe('EA.4.3 budget enforcement', () => {
  const targets = [850,850,1250,1600];
  it.each([{minimumCars:-1}, {minimumTwoWheelers:1.5}, {maxLoadingPct:'55'},
    {loadingPriority:'mandatory'}, {maxLoadingPct:50,loadingPriority:'ignore'}])('rejects invalid settings %j', async efficiency=>{
    expect((await request(targets,{efficiency})).status).toBe(400);
  });
  it.each([{maxLoadingPct:45,loadingPriority:'mandatory'}, {minimumCars:200}, {minimumTwoWheelers:200}])(
    'keeps an exact but over-budget design diagnostic only %j',async efficiency=>{
      const r = await request(targets,{efficiency});
      expect(r.status).toBe(422);
      expect(r.json).not.toHaveProperty('building');
      expect(r.json).toMatchObject({error:{code:'PROJECT_BUDGET_UNMET'},areaAssessment:{outcome:'EXACT'}});
    },45000);
  it('retains a preferred miss and shows the gap separately from exact carpet',async()=>{
    const r = await request(targets,{efficiency:{maxLoadingPct:45,loadingPriority:'preferred'}});
    expect(r.status).toBe(200);
    const b = (r.json as {building:Building}).building;
    expect(b.metadata.areaAssessment?.floorBudgets?.every(f=>f.status==='OVER_LIMIT' && f.excessSqFt!>0)).toBe(true);
    expect(b.metadata.areaAssessment?.parking?.status).toBe('NOT_VERIFIED');
    expect(r.json).toMatchObject({warnings:expect.arrayContaining([expect.stringContaining('preferred loading')])});
  },45000);
});
