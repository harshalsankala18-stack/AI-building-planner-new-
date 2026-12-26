import { describe, expect, it } from 'vitest';
import { computeDoorSwingPolygon, containsPolygon, evaluateVerticalOpeningContinuity, measureClearRoom, polygonArea, polygonIntersectionArea } from '@ai-floor-planner/geometry-engine';
import {
  DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES,
  Direction, inscribedFurnishingBox, type CanonicalFurnitureItem, type Floor, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { exactWingShape, type WingShape } from '../apartment/exact-wing-plate';
import { describeWashroomDucts } from '../mep/washroom-ducts';
import { checkBathRoutes } from './check-bath-routes';
import { synthesizeMepEngineering } from '../mep/mep-synthesizer';
import { solveMultiSheetApartmentProject as solve } from '../apartment/multi-sheet-apartment-solver';
import { evaluateUDCPRCompliance } from '../validator/udcpr-engine';
import { fitCompactRoom } from '../plancraft/fit-compact-room';

const shapes: WingShape[] = ['butterfly_pinwheel', 'o_shape_donut', 's_shape_serpentine',
  'h_shape','u_shape','c_shape_courtyard','t_shape','l_shape','cruciform_plus',
  'curved_arc','y_shape_triwing','triangle_wedge'];
const mix = [850, 850, 1250, 1250];
describe('Washroom service coordination', () => {
  it.each([
    {shape:'l_shape', longest:28000, total:86000},
    {shape:'y_shape_triwing', longest:22000, total:92000},
  ] as const)('shortens the long soil branches on $shape without losing connections',({shape,longest,total})=>{
    const b=solve(brief(shape)).building;
    const f=b.floors[1]!;
    const rows=describeWashroomDucts(b,f);
    expect(rows).toHaveLength(10);
    expect(rows.every(r=>r.status!=='unresolved')).toBe(true);
    expect(rows.filter(r=>r.status==='adjacent').length).toBeGreaterThanOrEqual(shape==='l_shape'?5:4);
    const plan=b.mepEngineering!.floors.find(mp=>mp.floorId===f.id)!;
    const lengths=rows.map(r=>{
      const run=plan.runs.find(v=>v.roomId===r.bathId && v.kind==='SP')!;
      expect(run.points.at(-1)).toEqual(r.position);
      return run.points.slice(1).reduce((s,q,i)=>s+Math.hypot(q.x-run.points[i]!.x,q.y-run.points[i]!.y),0);
    });
    // Regression budgets for this fixture only, not hydraulic design limits.
    expect(Math.max(...lengths)).toBeLessThan(longest);
    expect(lengths.reduce((a,b)=>a+b,0)).toBeLessThan(total);
  },30000);
  it.each(['t_shape','o_shape_donut'] as const)('reserves distinct stacks for each home on %s, even with reversed unit order', shape => {
    const b = solve(brief(shape, [...mix].reverse())).building;
    expect(b.metadata.areaAssessment!.outcome).toBe('EXACT');
    expect(evaluateVerticalOpeningContinuity(b).status).toBe('VERIFIED_CLEAR');
    for (const f of b.floors.filter(f => f.floorUse === 'RESIDENTIAL')) {
      const rows = describeWashroomDucts(b,f);
      expect(rows).toHaveLength(10);
      expect(new Set(rows.map(r => r.stackId)).size).toBe(10);
      for (const row of rows) {
        const bath = f.rooms.find(r => r.id === row.bathId)!;
        const duct = f.rooms.find(r => r.id === row.ductId)!;
        expect(row.status).not.toBe('unresolved');
        expect(duct.unitId).toBeFalsy();
        expect(duct.tags).toContain('shaft:serves:'+bath.unitId);
        expect(bath.ventilation?.meetsOpeningTargets).toBe(true);
        expect([row.widthMm,row.depthMm].sort()).toEqual([600,900]);
      }
    }
    const f = b.floors[1]!;
    const first = describeWashroomDucts(b,f)[0]!;
    const duct = f.rooms.find(r => r.id === first.ductId)!;
    const affected = f.rooms.find(r => r.id === first.bathId)!.unitId;
    const check = () => {
      const unresolved = describeWashroomDucts(b,f).filter(r => r.status==='unresolved');
      expect(unresolved.map(r=>r.bathId).sort()).toEqual(f.rooms.filter(r=>r.unitId===affected &&
        r.type==='bathroom').map(r=>r.id).sort());
    };
    // Reject stale endpoints as well as regeneration when a bay is reserved
    // for someone else. Never consume a neighbouring home's available slots.
    Object.assign(duct,{tags:['shaft:serves:unavailable']});
    check();
    Object.assign(b,{mepEngineering:synthesizeMepEngineering(b)});
    check();
  },30000);

  it('links real adjacent and remote stacks and rejects orphan pipes, OTS and blocked slabs', () => {
    const b = solve(brief('cruciform_plus')).building;
    const f = b.floors[1]!;
    const before = JSON.stringify(b);
    const rows = describeWashroomDucts(b, f);
    expect(rows).toHaveLength(10);
    expect(new Set(rows.map(r => r.stackId)).size).toBe(10);
    expect(rows.every(r => r.stackId && r.status !== 'unresolved')).toBe(true);
    expect(rows.filter(r => r.status === 'adjacent').length).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(b)).toBe(before);
    const local = rows.find(r => r.status === 'adjacent')!;
    const duct = f.rooms.find(r => r.id === local.ductId)!;
    expect(duct.architecturalRole).toBe('SERVICE_SHAFT');
    const plan = b.mepEngineering!.floors.find(s => s.floorId === f.id)!;
    // The shorter assignment across the central stair is not an option.
    for (const r of plan.runs.filter(r=>r.roomId && ['SP','WP','CWS'].includes(r.kind))) {
      if (!rows.some(v=>v.bathId===r.roomId)) continue;
      for (const stair of f.rooms.filter(r=>r.type==='staircase')) {
        for (let i=1;i<r.points.length;i++) {
          const a=r.points[i-1]!, z=r.points[i]!;
          expect(Math.max(a.x,z.x)<=stair.x || Math.min(a.x,z.x)>=stair.x+stair.width ||
            Math.max(a.y,z.y)<=stair.y || Math.min(a.y,z.y)>=stair.y+stair.height).toBe(true);
        }
      }
    }
    const soil = plan.runs.find(r => r.roomId === local.bathId && r.kind === 'SP')!;
    expect(soil.points.at(-1)).toEqual(local.position);
    const wc = f.furniture!.find(i=>i.roomId === local.bathId && i.kind === 'wc_toilet')!;
    expect(Math.abs(soil.points[0]!.x - (wc.xMm + wc.widthMm / 2))).toBeLessThanOrEqual(5);
    expect(Math.abs(soil.points[0]!.y - (wc.yMm + wc.depthMm / 2))).toBeLessThanOrEqual(5);
    for (const row of rows.filter(r => r.status === 'adjacent')) {
      const rooms = f.rooms.filter(r => r.id === row.bathId || r.id === row.ductId);
      const pipes = plan.runs.filter(r => r.roomId === row.bathId && ['SP','WP','CWS'].includes(r.kind));
      expect(pipes).toHaveLength(5);
      for (const {points} of pipes) {
        for (let i = 1; i < points.length; i++) {
          const a = points[i-1]!, z = points[i]!;
          expect(a.x === z.x || a.y === z.y).toBe(true);
          for (let step = 0; step <= 10; step++) {
            const x = a.x + (z.x - a.x) * step / 10, y = a.y + (z.y - a.y) * step / 10;
            expect(rooms.some(r => x >= r.x && x <= r.x+r.width && y >= r.y && y <= r.y+r.height)).toBe(true);
          }
        }
      }
    }
    const unresolved = () => expect(describeWashroomDucts(b,f).find(r => r.bathId === local.bathId)?.status).toBe('unresolved');
    const points = soil.points;
    Object.assign(soil, {points: [...points.slice(0,-1), {...local.position!, x: local.position!.x + 1}]});
    unresolved();
    Object.assign(soil,{points});
    Object.assign(duct,{architecturalRole:'OPEN_TO_SKY_VOID'});
    unresolved();
    Object.assign(duct,{architecturalRole:'SERVICE_SHAFT'});
    Object.assign(b.floors[2]!,{architecture:undefined,voidBoundaries:[]});
    unresolved();
  },30000);

  it('only reports stored connections, even for plans with visible ducts', () => {
    const b = solve(brief('rectangular')).building;
    const floor = b.floors[1]!;
    expect(describeWashroomDucts(b,floor).filter(r => r.status === 'remote')).toHaveLength(10);
    const missing = describeWashroomDucts({...b,mepEngineering:undefined},floor);
    expect(missing).toHaveLength(10);
    expect(missing.every(r => r.status === 'unresolved' && !r.stackId && !r.position)).toBe(true);
  },30000);

  it('reserves wall thickness on new automatic plans and coordinates the stilt cutout', () => {
    const input = brief('cruciform_plus');
    const b = solve({...input, areaMode:'auto_built_up',plotWidthMm:30000,plotDepthMm:35000,
      units:input.units!.map(u => ({...u,targetCarpetSqFt:undefined}))}).building;
    const floor = b.floors[1]!;
    const rows = describeWashroomDucts(b,floor);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter(r => r.status === 'adjacent').length).toBeGreaterThanOrEqual(3);
    expect(rows.every(r=>r.status !== 'unresolved')).toBe(true);
    expect(b.floors[0]!.rooms.some(r=>r.architecturalRole==='SERVICE_SHAFT' && r.tags.includes('shaft:plumbing'))).toBe(true);
  },30000);
});
function brief(buildingShape: WingShape | 'rectangular', targets = mix): MultiSheetApartmentConfig {
  return {
    projectId:'exact-wings', projectName:'Measured wings', buildingShape,
    plotWidthMm:48000, plotDepthMm:54000, roadWidthMm:12000, roadAccessSides:[Direction.North],
    jurisdiction:'generic_maharashtra', lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',
    setbacksMm:{front:3000,rear:2000,left:2000,right:2000},
    verticalStackType:'STILT_PLUS_N', numTypicalFloors:4, stiltHeightMm:3150,
    parkingMode:'STILT_ONLY', structuralLayoutMode:'DEFERRED', includeSeparateDining:false,
    areaMode:'specified_unit_areas', areaContractVersion:1, flatsPerFloor:4, interFlatOtsMode:'compact_ots',
    flatOrientationMode:'opposite_mirror', balconyGeometry:'straight',
    units:targets.map((t,i)=>({unitIndex:i+1, areaId:'unit-'+(i+1), targetCarpetSqFt:t,
      bhkType:t<1000?'2BHK':t<1500?'3BHK':'4BHK',hasUtilityBalcony:true})),
    siteAmenities:DEFAULT_SITE_AMENITIES, stiltAmenities:DEFAULT_STILT_AMENITIES,
    terraceAmenities:DEFAULT_TERRACE_AMENITIES,
    regulatoryContext:{authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
      parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',
      stiltParkingEnabled:true,buildingUsage:'RESIDENTIAL_APARTMENT'},
  };
}

// Search only actual openings. Never use a dwelling, lift, stair or parking
// stall as a shortcut between two public circulation spaces.
function checkAccess(f:Floor) {
  const publicRooms = f.rooms.filter(r=>!r.unitId && r.type==='corridor').map(r=>r.id);
  const seen = new Set<string>();
  if (f.level===0) {
    const entry = f.doors.find(d=>d.id.endsWith('door_stilt_wing_entry'))!;
    expect(entry.connectsRooms.some(id=>id.endsWith('EXTERIOR'))).toBe(true);
    seen.add(entry.connectsRooms[0]!);
  } else seen.add(publicRooms[0]!);
  for (let size=-1;size!==seen.size;) {
    size=seen.size;
    for (const door of f.doors) {
      if (!door.connectsRooms.some(id=>publicRooms.includes(id) && seen.has(id))) continue;
      const host=f.walls.find(w=>w.id===door.wallId)!;
      for (const id of door.connectsRooms) {
        if (id.endsWith('EXTERIOR')) continue;
        expect(host.roomIds).toContain(id);
        seen.add(id);
      }
    }
  }
  const core = f.rooms.filter(r=>['lift','staircase'].includes(r.type));
  expect(core).toHaveLength(4);
  for (const r of [...core,...f.rooms.filter(r=>r.unitId && r.type==='living')]) expect(seen.has(r.id)).toBe(true);
}

// Transform the symbol front independently from the wall-based fitter.
function front(item:CanonicalFurnitureItem, fraction:number, depth=0) {
  const turn=item.rotationDeg/90;
  const dx=[1,0,-1,0][turn]!,dy=[0,-1,0,1][turn]!;
  const u=(fraction-0.5)*(dx?item.widthMm:item.depthMm);
  const v=(dx?item.depthMm:item.widthMm)/2+depth;
  return {x:item.xMm+item.widthMm/2+u*dx+v*dy,y:item.yMm+item.depthMm/2+u*dy-v*dx};
}
function approach(item:CanonicalFurnitureItem,width:number,depth:number,offset=0.5){
  const p=front(item,offset,depth/2);
  return { ...p,w:item.rotationDeg%180?depth:width,d:item.rotationDeg%180?width:depth };
}

describe('measured apartment wings',()=>{
  it.each(([[850,1250],[850,1250,1600],[850,850,1250,1600]] as const).map(targets=>({targets})))(
    'keeps the compact 3BHK beds and occupied study alcove clear in $targets',({targets})=>{
    const config=brief('rectangular',[...targets]);
    const {building}=solve({...config,flatsPerFloor:targets.length});
    expect(building.floors.filter(t=>t.floorUse==='RESIDENTIAL')).toHaveLength(4);
    for (const f of building.floors.filter(t=>t.floorUse==='RESIDENTIAL')) {
      const unit=f.apartmentUnits!.find(u=>u.unitType==='3BHK')!;
      const bedrooms=f.rooms.filter(r=>r.unitId===unit.id && r.type==='bedroom');
      expect(bedrooms).toHaveLength(3);
      for (const bedroom of bedrooms) {
        const bed=f.furniture!.find(i=>i.roomId===bedroom.id&&i.type==='bed')!;
        expect(bed.kind).toBe('bed_king');
        const b=inscribedFurnishingBox(bedroom.boundary)!;
        const gap=bed.rotationDeg%180===0?
          Math.min(bed.xMm-b.minX,b.maxX-bed.xMm-bed.widthMm):
          Math.min(bed.yMm-b.minY,b.maxY-bed.yMm-bed.depthMm);
        expect(gap-115).toBeGreaterThanOrEqual(780);
      }
      const room=f.rooms.find(r=>r.unitId===unit.id && r.type==='living')!;
      const items=f.furniture!.filter(i=>i.roomId===room.id && i.mountType!=='ceiling');
      const desk=items.find(i=>i.kind==='study_desk')!;
      expect(items.filter(t=>t.type==='desk')).toHaveLength(1);
      expect(desk.widthMm*desk.depthMm).toBe(1400*600);
      expect(items.some(t=>t.kind==='dining_table_6')).toBe(true);
      const chair=approach(desk,650,600);
      const x=chair.x-chair.w/2,y=chair.y-chair.d/2,X=x+chair.w,Y=y+chair.d;
      const poly={points:[{x,y},{x:X,y},{x:X,y:Y},{x,y:Y}]};
      expect(containsPolygon(room.boundary,poly)).toBe(true);
      expect(items.some(i=>i.xMm<X && i.yMm<Y && i.xMm+i.widthMm>x && i.yMm+i.depthMm>y)).toBe(false);
    }
  });
  it('fits the narrow common bathroom in a two-flat mix outside the swept arc',()=>{
    const config=brief('rectangular',[850,1250]);
    const f=solve({...config,flatsPerFloor:2}).building.floors.find(t=>t.floorUse==='RESIDENTIAL')!;
    const unit=f.apartmentUnits!.find(u=>u.unitType==='3BHK')!;
    const bath=f.rooms.find(r=>r.unitId===unit.id && r.type==='bathroom' && r.width===2000)!;
    const fixtures=f.furniture!.filter(i=>i.roomId===bath.id && i.mountType!=='ceiling');
    expect(fixtures.map(i=>i.kind).sort()).toEqual(['shower_tray','wash_basin','wc_toilet']);
    const door=f.doors.find(d=>d.connectsRooms.includes(bath.id))!;
    const swing=computeDoorSwingPolygon(door,f.walls.find(w=>w.id===door.wallId)!,64);
    for(const i of fixtures){
      const x=i.xMm,y=i.yMm,X=x+i.widthMm,Y=y+i.depthMm;
      const poly={points:[{x,y},{x:X,y},{x:X,y:Y},{x,y:Y}]};
      expect(containsPolygon(bath.boundary,poly)).toBe(true);
      expect(polygonIntersectionArea(poly,swing)).toBeLessThan(0.001);
    }
  });
  it('does not reuse a bathroom layout when a low opening or a missing wall makes the set infeasible',()=>{
    const f=solve(brief('rectangular')).building.floors.find(t=>t.floorUse==='RESIDENTIAL')!;
    const bath=f.rooms.find(r=>r.type==='bathroom' && r.unitId && r.width===2400)!;
    expect(fitCompactRoom(bath,f)).toHaveLength(3);
    const low={...f,windows:f.windows.map(w=>w.roomId===bath.id?{...w,width:bath.height,sillHeight:0}:w)};
    expect(fitCompactRoom(bath,low)).toEqual([]);
    const host=f.doors.find(d=>d.connectsRooms.includes(bath.id))!.wallId;
    expect(fitCompactRoom(bath,{...f,walls:f.walls.filter(w=>w.id!==host)})).toEqual([]);
  });
  it.each([...shapes,'rectangular'] as const)('fits the private rooms and keeps bedroom approaches open on %s', shape=>{
    const {building}=solve(brief(shape));
    for (const f of building.floors.filter(t=>t.floorUse==='RESIDENTIAL')) {
      checkBathRoutes(building,f,10);
      let separateBaths=0;
      for (const unit of f.apartmentUnits!) {
        const rooms=f.rooms.filter(r=>r.unitId===unit.id);
        const two=unit.unitType==='2BHK';
        const items=f.furniture!.filter(i=>rooms.some(r=>r.id===i.roomId));
        const fitted=items.filter(i=>i.id.includes('__fit_'));
        expect(fitted.filter(i=>i.type==='bed')).toHaveLength(two?2:3);
        expect(fitted.filter(i=>i.type==='wardrobe')).toHaveLength(two?2:3);
        const run=(type:string)=>fitted.filter(i=>i.type===type).reduce((sum,i)=>sum+
          (i.rotationDeg%180===0?i.widthMm:i.depthMm),0);
        expect(run('wardrobe')).toBeGreaterThanOrEqual(two?3450:4100);
        expect(fitted.filter(i=>i.kind==='study_desk')).toHaveLength(2);
        expect(fitted.filter(i=>i.kind==='kitchen_counter')).toHaveLength(1);
        expect(run('counter')).toBeGreaterThanOrEqual(two?2850:3650);
        expect(fitted.filter(i=>i.kind==='refrigerator')).toHaveLength(1);
        const appliance=fitted.find(i=>i.kind==='refrigerator')!;
        const fridge=front(appliance,0.5);
        const counter=fitted.find(i=>i.kind==='kitchen_counter')!;
        const hob=front(counter,600/3000),sink=front(counter,2290/3000);
        const dist=(p:typeof hob,q:typeof hob)=>Math.hypot(p.x-q.x,p.y-q.y);
        expect(dist(fridge,hob)+dist(hob,sink)+dist(sink,fridge)).toBeLessThan(two?7400:8400);
        expect(Math.abs(appliance.rotationDeg-counter.rotationDeg)).toBe(180);
        // Walk the triangle with a full metre-wide square. A direct
        // diagonal must also clear the refrigerator corner.
        const stops=[front(appliance,0.5,500),front(counter,600/3000,500),front(counter,2290/3000,500)];
        const walk=stops.reduce((n,q,i)=>n+dist(q,stops[(i+1)%3]!),0);
        expect(walk).toBeLessThan(two?5600:6600);
        for(const [i,p] of stops.entries()){
          const q=stops[(i+1)%3]!;
          for(const item of [appliance,counter]){
            const crosses=Array.from({length:51},(_,j)=>{
              const x=p.x+(q.x-p.x)*j/50,y=p.y+(q.y-p.y)*j/50;
              return x+500>item.xMm && y+500>item.yMm &&
                x-500<item.xMm+item.widthMm && y-500<item.yMm+item.depthMm;
            });
            expect(crosses.some(Boolean)).toBe(false);
          }
        }
        for(const bed of fitted.filter(i=>i.type==='bed')){
          const b=inscribedFurnishingBox(rooms.find(r=>r.id===bed.roomId)!.boundary)!;
          const side=bed.rotationDeg%180===0?
            Math.min(bed.xMm-b.minX,b.maxX-bed.xMm-bed.widthMm):
            Math.min(bed.yMm-b.minY,b.maxY-bed.yMm-bed.depthMm);
          expect(side-115).toBeGreaterThanOrEqual(two?660:840);
        }
        const baths=rooms.filter(r=>r.type==='bathroom');
        expect(baths).toHaveLength(two?2:3);
        for(const bath of baths) {
          const fixtures=fitted.filter(i=>i.roomId===bath.id);
          expect(fixtures.map(i=>i.kind).sort()).toEqual(['shower_tray','wash_basin','wc_toilet']);
          expect(fixtures.find(i=>i.type==='shower')!.widthMm).toBeGreaterThanOrEqual(two?750:900);
          const tray=fixtures.find(i=>i.type==='shower')!;
          const entry=tray.showerEntry!;
          const width=tray.rotationDeg%180?tray.depthMm:tray.widthMm;
          expect(entry.widthMm).toBe(550);
          expect(entry.offsetMm).toBeGreaterThanOrEqual(0);
          expect(entry.offsetMm+entry.widthMm).toBeLessThanOrEqual(width);
          const wet=approach(tray,entry.widthMm,300,(entry.offsetMm+entry.widthMm/2)/width);
          const dry=[approach(fixtures.find(i=>i.type==='toilet')!,700,500),
            approach(fixtures.find(i=>i.type==='sink')!,550,500)];
          if(dry.every(p=>2*Math.abs(p.x-wet.x)>=p.w+wet.w||2*Math.abs(p.y-wet.y)>=p.d+wet.d))
            separateBaths++;
        }
        const living=rooms.find(r=>r.type==='living')!;
        const set=fitted.filter(i=>i.roomId===living.id);
        expect(set.map(i=>i.type)).toEqual(expect.arrayContaining(['sofa','tv_console','table']));
        const dining=set.find(i=>i.type==='table')!;
        expect(dining.widthMm*dining.depthMm).toBe(two?1200*1750:2720*1870);
        for (const [index,item] of fitted.entries()) {
          const room=rooms.find(r=>r.id===item.roomId)!;
          const x=item.xMm, y=item.yMm, X=x+item.widthMm, Y=y+item.depthMm;
          const poly={points:[{x,y},{x:X,y},{x:X,y:Y},{x,y:Y}]};
          expect(containsPolygon(room.boundary,poly)).toBe(true);
          if(room.type==='bathroom'||room.type==='kitchen'){
            const bounds=measureClearRoom(f,room)!;
            expect(x>=bounds.minX && y>=bounds.minY && X<=bounds.maxX && Y<=bounds.maxY).toBe(true);
            for(const w of f.windows.filter(w=>w.roomId===room.id)){
              const host=f.walls.find(t=>t.id===w.wallId)!;
              const vert=host.startPoint.x===host.endPoint.x;
              const dx=vert?500:w.width/2,dy=vert?w.width/2:500;
              if(x<w.position.x+dx && y<w.position.y+dy && X>w.position.x-dx && Y>w.position.y-dy)
                expect(item.heightMm).toBeLessThanOrEqual(w.sillHeight-50);
            }
          }
          expect(fitted.slice(index+1).some(i=>i.xMm<X && i.yMm<Y &&
            i.xMm+i.widthMm>x && i.yMm+i.depthMm>y)).toBe(false);
          for (const d of f.doors.filter(d=>d.connectsRooms.includes(room.id))) {
            const wall=f.walls.find(w=>w.id===d.wallId)!;
            if(room.type==='bathroom' && d.type==='single'){
              expect(polygonIntersectionArea(poly,computeDoorSwingPolygon(d,wall))).toBeLessThan(0.001);
              continue;
            }
            const horizontal=wall.startPoint.y===wall.endPoint.y;
            const dx=horizontal?d.width/2:Math.max(950,d.type==='single'?d.width:0);
            const dy=horizontal?Math.max(950,d.type==='single'?d.width:0):d.width/2;
            expect(x<d.position.x+dx && y<d.position.y+dy &&
              X>d.position.x-dx && Y>d.position.y-dy).toBe(false);
          }
        }
        const halls=rooms.filter(r=>r.type==='corridor');
        const entries=f.doors.filter(d=>d.connectsRooms.includes(living.id) &&
          halls.some(r=>d.connectsRooms.includes(r.id)));
        if (two) expect(entries[0]!.width).toBe(2400);
        else {
          const bedDoors=f.doors.filter(d=>halls.some(r=>d.connectsRooms.includes(r.id)) &&
            rooms.some(r=>r.type==='bedroom' && d.connectsRooms.includes(r.id)));
          expect(bedDoors.map(d=>d.width).sort((a,b)=>a-b)).toEqual([900,1000,1000]);
          expect(halls.reduce((n,r)=>n+polygonArea(r.boundary),0)).toBe(4600*1500);
        }
      }
      expect(separateBaths).toBe(10);
    }
  },30000);

  it.each([...shapes,'rectangular'] as const)('shortens the private routes on %s and preserves each facade', shape=>{
    const input=brief(shape);
    const {building:b}=solve(input);
    const a=b.metadata.areaAssessment!;
    expect(a.outcome).toBe('EXACT');
    for (const f of b.floors.filter(f=>f.floorUse==='RESIDENTIAL')) {
      const ids = f.apartmentUnits!.map(u=>u.id);
      expect(ids).toHaveLength(4);
      for (const [i,id] of ids.entries()) {
        const two=i<2;
        const rooms=f.rooms.filter(r=>r.unitId===id);
        const circulation=rooms.filter(r=>r.type==='corridor'||r.type==='foyer');
        const hallArea=circulation.reduce((s,r)=>s+polygonArea(r.boundary),0);
        expect(circulation).toHaveLength(two?1:2);
        expect(hallArea/92903.04).toBeLessThan(two?53:87);
        const living=rooms.find(r=>r.type==='living')!;
        const beds=rooms.filter(r=>r.type==='bedroom');
        const common=rooms.find(r=>r.bathroomAccessClass==='COMMON')!;
        const expanded=two?beds.find(r=>r.id.endsWith('__bed_0'))!:living;
        expect(expanded.boundary.points.length).toBeGreaterThan(4);
        expect(expanded.area).toBe(polygonArea(expanded.boundary));
        expect(expanded.area).toBeLessThan(expanded.width*expanded.height);
        expect(expanded.area).toBeGreaterThan(two?17e6:40e6);
        expect(a.rows.find(t=>t.floorId===f.id&&t.unitId===id)!.measuredMm2.targetCarpetSqFt!*100)
          .toBe(mix[i]!*9290304);
        const opening=(one:string,other:string)=>f.doors.find(d=>d.connectsRooms.includes(one)&&
          d.connectsRooms.includes(other)&&f.walls.some(w=>w.id===d.wallId&&
            w.roomIds.includes(one)&&w.roomIds.includes(other)));
        for(const hall of circulation) {
          expect(Math.min(hall.width,hall.height)).toBeGreaterThanOrEqual(1400);
          expect(opening(living.id,hall.id)!.width).toBeGreaterThanOrEqual(two?1500:1100);
        }
        for (const room of [...beds,common]) {
          const hall=circulation.find(r=>opening(r.id,room.id))!;
          const entrance=opening(living.id,hall.id)!;
          const door=opening(hall.id,room.id)!;
          const host=f.walls.find(w=>w.id===door.wallId)!;
          expect(containsPolygon(room.boundary,computeDoorSwingPolygon(door,host))).toBe(true);
          if (room===expanded) {
            // Master-bedroom access must stay on the original front,
            // perpendicular to the dressing recess's side wall.
            const front=f.walls.find(w=>w.id===entrance.wallId)!;
            expect(host.startPoint.x===host.endPoint.x).toBe(front.startPoint.x===front.endPoint.x);
          }
          expect(door.width).toBeGreaterThanOrEqual(room===common?750:900);
          const run=Math.hypot(door.position.x-entrance.position.x,door.position.y-entrance.position.y);
          expect(run).toBeLessThan(2750);
        }
        expect(beds.filter(r=>r.ventilation?.crossVentilated)).toHaveLength(2);
        for(const room of rooms.filter(t=>['kitchen','bedroom','bathroom','living'].includes(t.type))) {
          expect(room.ventilation?.meetsOpeningTargets).toBe(true);
        }
      }
    }
  },30000);

  it.each(shapes)('preserves identities, open courts and floor balances for %s', shape=>{
    const { building, validationReport, schedule } = solve(brief(shape));
    const audit = building.metadata.areaAssessment!;
    expect(validationReport?.isValid).toBe(true);
    expect(audit.outcome).toBe('EXACT');
    expect(audit.rows).toHaveLength(16);
    expect(audit.floors).toHaveLength(4);
    expect(schedule.sheetAudits.every(s=>s.isPlanarConserved)).toBe(true);
    expect(audit.parking?.cars.shortfall).toBe(0);
    expect(audit.parking?.twoWheelers.shortfall).toBe(0);
    expect(audit.parking?.excludedIds).toEqual([]);
    expect(audit.parking?.invalidIds).toEqual([]);
    expect(audit.parking?.connectedIds.slice().sort()).toEqual(audit.parking?.markedIds.slice().sort());
    expect(audit.parking?.status).toBe('NOT_VERIFIED');
    expect(audit.floorBudgets!.every(b=>b.loadingPct! < 55)).toBe(true);
    if (shape === 't_shape' || shape === 'o_shape_donut') {
      expect(evaluateVerticalOpeningContinuity(building).status).toBe('VERIFIED_CLEAR');
      const rows = building.floors.filter(f=>f.floorUse==='RESIDENTIAL').flatMap(f=>describeWashroomDucts(building,f));
      expect(rows).toHaveLength(40);
      expect(rows.filter(r=>r.status==='adjacent').length).toBeGreaterThanOrEqual(16);
      expect(rows.filter(r=>r.status==='unresolved')).toHaveLength(0);
    }
    const report = evaluateUDCPRCompliance(building);
    expect(report.rulesChecked.filter(r=>r.status==='VIOLATION').map(r=>r.id)).toEqual([]);
    checkAccess(building.floors[0]!);
    const court = shape==='o_shape_donut';
    for (const f of building.floors) {
      const voids=f.rooms.filter(r=>r.architecturalRole==='OPEN_TO_SKY_VOID');
      expect(voids).toHaveLength(court?1:0);
      if (court) expect(voids[0]).toMatchObject({spaceUse:'VOID',openToSky:true});
      if (f.floorUse!=='RESIDENTIAL') continue;
      expect(f.buildingShape).toBe(shape);
      expect(f.boundary.points.length).toBeGreaterThan(8);
      const bedrooms=f.rooms.filter(r=>r.type==='bedroom');
      expect(bedrooms.filter(r=>r.ventilation?.crossVentilated).length).toBeGreaterThanOrEqual(8);
      for (const room of bedrooms.filter(r=>r.ventilation?.crossVentilated)) {
        const hosts=f.windows.filter(w=>w.roomId===room.id && !w.fixedOnly)
          .map(w=>f.walls.find(wall=>wall.id===w.wallId)!);
        expect(hosts.some(w=>w.roomIds.length===1 && w.startPoint.x===w.endPoint.x)).toBe(true);
        expect(hosts.some(w=>w.roomIds.length===1 && w.startPoint.y===w.endPoint.y)).toBe(true);
      }
      checkAccess(f);
      const ledger=audit.floors!.find(l=>l.floorId===f.id)!;
      expect(Math.abs(ledger.deltaMm2!)).toBeLessThan(0.001);
      expect([ledger.unassignedMm2,ledger.overlapMm2,ledger.roomVoidOverlapMm2]).toEqual([0,0,0]);
      expect(ledger.voidMm2!>0).toBe(court);
      for (const [i,target] of mix.entries()) {
        const r=audit.rows.find(t=>t.floorId===f.id && t.request.areaId==='unit-'+(i+1))!;
        expect(r.unitId).toBe('flat_0'+(i+1));
        expect(r.measuredMm2.targetCarpetSqFt!*100).toBe(target*9290304);
        const rooms=f.rooms.filter(t=>t.unitId===r.unitId);
        expect(rooms.map(t=>t.type)).toEqual(expect.arrayContaining(['balcony','utility']));
        expect(rooms.filter(t=>t.type==='bedroom')).toHaveLength(target===850?2:3);
        for (const room of rooms.filter(t=>['living','bedroom','bathroom','kitchen'].includes(t.type))) {
          const openings=f.windows.filter(w=>w.roomId===room.id && !w.fixedOnly);
          expect(openings.length).toBeGreaterThan(0);
          const neighbours=openings.map(w=>f.walls.find(wall=>wall.id===w.wallId)!.roomIds);
          if (room.type==='living') {
            const balcony=rooms.find(t=>t.type==='balcony')!;
            expect(neighbours.some(ids=>ids.includes(balcony.id))).toBe(true);
          } else expect(neighbours.some(ids=>ids.length===1 && ids.includes(room.id))).toBe(true);
        }
        const [p,q=1n]=r.breakdown!.exactSuperBuiltUpMm2!.split('/').map(BigInt);
        expect(p!*BigInt(ledger.builtUpMm2!)).toBe(q*BigInt(ledger.grossMm2!-ledger.voidMm2!)*
          BigInt(r.measuredMm2.targetBuiltUpSqFt!));
      }
    }
  },30000);

  it('keeps requests bound to their original units when the bays change order',()=>{
    const targets=[1250,850,850,1250];
    const audit=solve(brief('butterfly_pinwheel',targets)).building.metadata.areaAssessment!;
    expect(audit.outcome).toBe('EXACT');
    for (const r of audit.rows) {
      expect(r.measuredMm2.targetCarpetSqFt!*100).toBe(targets[r.request.unitIndex-1]!*9290304);
    }
  },30000);

  it('does not opt automatic plans, structural profiles or incompatible briefs into this path',()=>{
    const c=brief('o_shape_donut');
    expect(exactWingShape({...c,areaMode:'auto_built_up'})).toBeUndefined();
    expect(exactWingShape({...c,structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE'})).toBeUndefined();
    expect(exactWingShape({...c,buildingShape:'curved_arc',balconyGeometry:'curved_arc'})).toBeUndefined();
    expect(exactWingShape({...c,buildingShape:'curved_arc',balconyGeometry:'straight'})).toBe('curved_arc');
    expect(exactWingShape({...c,flatOrientationMode:'clockwise_rotation'})).toBeUndefined();
    expect(exactWingShape({...c,units:c.units!.map(u=>({...u,hasUtilityBalcony:false}))})).toBeUndefined();
    expect(exactWingShape({...c,flatsPerFloor:3})).toBeUndefined();
  });
});
