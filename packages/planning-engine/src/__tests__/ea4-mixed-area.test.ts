import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES,
  areaRequirements, createGenerationControlState, Direction, type Building, type MultiSheetApartmentConfig,
} from '@ai-floor-planner/core';
import { assessAreas } from '../area-assessment';
import { matchesLegacyGeneratedMepPlan, withMepEngineering } from '../mep/mep-synthesizer';
import { describeWashroomDucts } from '../mep/washroom-ducts';
import { checkBathRoutes } from './check-bath-routes';
import { columnFootprint, evaluateVerticalOpeningContinuity, polygonBoundingBox } from '@ai-floor-planner/geometry-engine';
import { solveMultiSheetApartmentProject as solve } from '../apartment/multi-sheet-apartment-solver';
import { multiExactFamily } from '../apartment/exact-apartment';
import { multiApartmentOptions } from '../apartment/exact-multi-apartment';
import { evaluateUDCPRCompliance } from '../validator/udcpr-engine';
import { apartmentParkingDemand, requiredParkingCount } from '../compliance/rules/entitlements';
import { measureFlatAreaComponents, measureMarkedParking, proposeArchitecturalStair } from '@ai-floor-planner/geometry-engine';
import { apartmentEnvelope } from '@ai-floor-planner/core';
import { checkStiltFit, crossingEnds, openingConflicts } from '../apartment/coordinated-frame';
import { auditStiltVertical, reviewRoofStairArrivals } from '../apartment/stilt-vertical';
import { fitStiltWindows } from '../apartment/stilt-windows';

const original = [850, 850, 1250, 1600];
const names = ['west', 'east', 'garden', 'corner'];
function config(targets = original, floors = 1, utility = true): MultiSheetApartmentConfig {
  return {
    areaMode: 'specified_unit_areas', areaContractVersion: 1, projectName: 'EA4 synthetic', projectId: 'ea4',
    buildingShape: 'rectangular', plotWidthMm: 48000, plotDepthMm: 54000, roadWidthMm: 12000,
    roadAccessSides: [Direction.North], lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction: 'generic_maharashtra', verticalStackType: 'STILT_PLUS_N', numTypicalFloors: floors,
    parkingMode: 'STILT_ONLY', flatsPerFloor: targets.length as 2 | 3 | 4, includeSeparateDining: false,
    units: targets.map((t,i) => ({ unitIndex: i+1, areaId: names[i],
      bhkType: t < 600 ? '1BHK' : t < 1000 ? '2BHK' : t < 1500 ? '3BHK' : '4BHK',
      hasUtilityBalcony: utility, targetCarpetSqFt: t })),
    setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 }, interFlatOtsMode: 'compact_ots',
    flatOrientationMode: 'opposite_mirror', balconyGeometry: 'straight', siteAmenities: DEFAULT_SITE_AMENITIES,
    stiltAmenities: DEFAULT_STILT_AMENITIES, terraceAmenities: DEFAULT_TERRACE_AMENITIES,
  };
}

const matrix = [[850, 850], [850, 1250], [550, 900], [750, 850, 1250], [850, 1250, 1600],
  [850, 850, 850, 850], original, [850, 900, 1250, 1600], [550, 750, 950, 1800]];
const polygonArea = (points: readonly { x: number; y: number }[]) =>
  Math.abs(points.reduce((sum, p, i) => {
    const next = points[(i+1) % points.length]!;
    return sum + p.x * next.y - p.y * next.x;
  }, 0)) / 2;

describe('EA.4 individual contracts and coordinated boundaries', () => {
  it.each([
    {targets:[850,1250], utility:false, baths:5},
    {targets:[550,900], utility:false, baths:3},
    {targets:[850,1250], utility:true, baths:5},
  ])('keeps routes inside the flat and its riser for $targets with utility $utility',({targets,utility,baths})=>{
    const {building:b}=solve({
      ...config(targets,4,utility), structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',
      stiltHeightMm:3150, ...(utility ? {floorToFloorHeightMm:3150} : {}),
      regulatoryContext:{authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
        parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',
        stiltParkingEnabled:true,buildingUsage:'RESIDENTIAL_APARTMENT'},
    });
    expect(b.metadata.areaAssessment!.outcome).toBe('EXACT');
    expect(evaluateVerticalOpeningContinuity(b).status).toBe('VERIFIED_CLEAR');
    const floors=b.floors.filter(f=>f.floorUse==='RESIDENTIAL');
    expect(floors).toHaveLength(4);
    for (const f of floors) checkBathRoutes(b,f,baths);
    // Blocking the return at a single floor must not send lines through the lift.
    const missing=withMepEngineering({...b,floors:b.floors.map(f=>f.level===2
      ? {...f,rooms:f.rooms.filter(r=>!r.tags.includes('shaft:outer-return'))}:f)});
    expect(describeWashroomDucts(missing,missing.floors[1]!).some(r=>r.status==='unresolved')).toBe(true);
  },45000);
  it('fits distinct stacks only through existing service openings without changing a single apartment', () => {
    const { building } = solve({
      ...config([850, 1250], 4), structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
      stiltHeightMm: 3150, floorToFloorHeightMm: 3150,
      regulatoryContext: { authorityType: 'MUNICIPAL_CORPORATION', congestionZone: 'NON_CONGESTED',
        parkingFactorCategory: 'PUNE_PCMC_THANE', drivewayFlow: 'TWO_WAY',
        stiltParkingEnabled: true, buildingUsage: 'RESIDENTIAL_APARTMENT' },
    });
    const before = JSON.stringify(building);
    const trial = withMepEngineering(building);
    const stacks = trial.mepEngineering!.verticalStacks;
    expect(stacks).toHaveLength(5);
    const crossings = evaluateVerticalOpeningContinuity(trial);
    expect(crossings.status).toBe('VERIFIED_CLEAR');
    expect(crossings.crossings.filter(c => stacks.some(s => s.id === c.id))).toHaveLength(20);
    for (const [i, s] of stacks.entries()) {
      for (const t of stacks.slice(i + 1)) {
        expect(Math.abs(s.position.x - t.position.x) >= (s.widthMm + t.widthMm) / 2 ||
          Math.abs(s.position.y - t.position.y) >= (s.depthMm + t.depthMm) / 2).toBe(true);
      }
      for (const id of s.floorIds) {
        const plan = trial.mepEngineering!.floors.find(f => f.floorId === id)!;
        expect(plan.symbols.some(v => v.kind === 'PLUMB_SHAFT' &&
          v.position.x === s.position.x && v.position.y === s.position.y)).toBe(true);
        expect(plan.runs.some(r => r.kind === 'SP' && r.points.some(p =>
          p.x === s.position.x && p.y === s.position.y))).toBe(true);
      }
    }
    expect(JSON.stringify(building)).toBe(before);
    expect(trial.metadata.areaAssessment).toEqual(building.metadata.areaAssessment);
    const edited = structuredClone(trial);
    Object.assign(edited.mepEngineering!.floors[0]!.symbols[0]!, { label: 'manual' });
    expect(matchesLegacyGeneratedMepPlan(edited)).toBe(false);
    // Removing duct designations cannot authorise using a lift or a stair void.
    const missing = structuredClone(building);
    for (const f of missing.floors) Object.assign(f, {
      rooms: f.rooms.filter(r => r.architecturalRole !== 'SERVICE_SHAFT'),
    });
    const blocked = withMepEngineering(missing);
    expect(blocked.mepEngineering!.verticalStacks).toHaveLength(stacks.length);
    expect(evaluateVerticalOpeningContinuity(blocked).verified).toBe(false);
  }, 30000);

  it('offers only a detached, exact legacy roof stair comparison and rejects ambiguous repairs', () => {
    const { building: current } = solve({
      ...config([850, 1250], 4), structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
      stiltHeightMm: 3150, floorToFloorHeightMm: 3150,
      regulatoryContext: { authorityType: 'MUNICIPAL_CORPORATION', congestionZone: 'NON_CONGESTED',
        parkingFactorCategory: 'PUNE_PCMC_THANE', drivewayFlow: 'TWO_WAY',
        stiltParkingEnabled: true, buildingUsage: 'RESIDENTIAL_APARTMENT' },
    });
    expect(reviewRoofStairArrivals(current).status).toBe('UNCHANGED');
    // Reproduce the previous solver, using separate per-floor and building copies like persisted JSON.
    const legacy: Building = JSON.parse(JSON.stringify(current));
    const roof = legacy.floors.at(-1)!;
    expect(roof.stairs).toHaveLength(2);
    for (const s of roof.stairs) {
      const room = roof.rooms.find(r => r.id + ':stair' === s.id)!;
      const door = roof.doors.find(d => d.connectsRooms.includes(room.id))!;
      const host = roof.walls.find(w => w.id === door.wallId)!;
      const old = proposeArchitecturalStair(room, host, 3150, s.id, 1500, 175, door.position);
      expect(old).toMatchObject({clearWidthMm: 1525, treadWidthMm: 256.25});
      Object.assign(s, {landingWidth: old.clearWidthMm, treadDepth: old.treadWidthMm});
      Object.assign(roof.canonicalStaircases!.find(c => c.id === s.id)!, old);
      Object.assign(legacy.canonicalStaircases!.find(c => c.id === s.id)!, structuredClone(old));
    }
    const before = JSON.stringify(legacy);
    expect(auditStiltVertical(legacy).issues.filter(i => i.includes('roof arrival differs'))).toHaveLength(2);
    const result = reviewRoofStairArrivals(legacy);
    expect(result).toMatchObject({status: 'REVIEW_REQUIRED', repairedStairIds: roof.stairs.map(s => s.id), issues: []});
    expect(result.candidate!.metadata).not.toBe(legacy.metadata);
    expect(JSON.stringify(result.candidate) === JSON.stringify(current)).toBe(true);
    expect(auditStiltVertical(result.candidate!, legacy).issues).toEqual([]);
    expect(reviewRoofStairArrivals(result.candidate!).status).toBe('UNCHANGED');
    expect(JSON.stringify(legacy)).toBe(before);

    const rejected = (b: Building) => {
      const snapshot = JSON.stringify(b);
      const review = reviewRoofStairArrivals(b);
      expect(review.status).toBe('BLOCKED');
      expect(review.candidate).toBeUndefined();
      expect(review.repairedStairIds).toEqual([]);
      expect(JSON.stringify(b)).toBe(snapshot);
    };
    const corrupt = structuredClone(legacy);
    Object.assign(corrupt.canonicalStaircases!.at(-1)!, {clearWidthMm: 1524});
    rejected(corrupt);
    Object.assign(corrupt.floors.at(-1)!.canonicalStaircases!.at(-1)!, {clearWidthMm: 1524});
    Object.assign(corrupt.floors.at(-1)!.stairs.at(-1)!, {landingWidth: 1524});
    rejected(corrupt);
    const duplicate = structuredClone(legacy);
    Object.assign(duplicate.floors.at(-1)!.stairs[1]!, {verticalCoreId: roof.stairs[0]!.verticalCoreId});
    rejected(duplicate);
    const missingAccess = structuredClone(legacy);
    Object.assign(missingAccess.floors.at(-1)!, {doors: []});
    rejected(missingAccess);
    const alteredIncoming = structuredClone(legacy);
    Object.assign(alteredIncoming.floors.at(-2)!.stairs[0]!, {handrail: true});
    rejected(alteredIncoming);
    const obstructed = structuredClone(legacy);
    const stair = roof.stairs[0]!;
    Object.assign(obstructed.floors.at(-2)!.columns[0]!, {position: {x: stair.x + 800, y: stair.y + 800}});
    rejected(obstructed);
    expect(reviewRoofStairArrivals(legacy, {...createGenerationControlState(),
      protectedCoreIds: [stair.verticalCoreId!]}).status).toBe('BLOCKED');
  }, 45000);
  it('supports both wings and the terrace for mixed default dining without changing the exact brief',()=>{
    const targets=[850,1250];
    const input:MultiSheetApartmentConfig={...config(targets,4),includeSeparateDining:undefined,
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',stiltHeightMm:3150,floorToFloorHeightMm:3150,
      regulatoryContext:{authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
        parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',
        stiltParkingEnabled:true,buildingUsage:'RESIDENTIAL_APARTMENT'}};
    const {building:b,validationReport}=solve(input);
    const a=b.metadata.areaAssessment!,pk=a.parking!,roof=b.floors.at(-1)!;
    expect(validationReport?.isValid).toBe(true);
    expect(a.outcome).toBe('EXACT');
    expect(a.rows).toHaveLength(8);
    for(const row of a.rows)expect(row.measuredMm2.targetCarpetSqFt!*100)
      .toBe(targets[row.request.unitIndex-1]!*9290304);
    expect(a.floors?.every(f=>f.verified && !f.deltaMm2 && !f.overlapMm2 && !f.unassignedMm2)).toBe(true);
    for(const f of b.floors.filter(f=>f.floorUse==='RESIDENTIAL')){
      expect(f.rooms.filter(r=>r.type==='dining')).toHaveLength(1);
      expect(f.rooms.filter(r=>r.type==='utility')).toHaveLength(2);
    }
    expect(roof.elevationMm).toBe(15750);
    expect(pk).toMatchObject({cars:{marked:6,required:6},twoWheelers:{marked:8,required:8},
      coordination:{status:'REVIEW_REQUIRED',issues:[],belowBeamMm:2500}});
    expect(pk.coordination!.bays.filter(r=>r.gateTrial)).toHaveLength(6);
    expect(pk.coordination!.access!.walks.every(w=>w.clear)).toBe(true);
    expect(crossingEnds(b).size).toBe(0);
    for(const f of b.floors){
      expect(f.columns.length).toBeGreaterThanOrEqual(3);
      const connected=new Set([f.columns[0]!.id]);
      for(const id of connected)for(const m of f.beams!){
        if(m.startColumnId===id)connected.add(m.endColumnId!);
        if(m.endColumnId===id)connected.add(m.startColumnId!);
      }
      expect(connected).toEqual(new Set(f.columns.map(c=>c.id)));
      for(const [i,c] of f.columns.entries())for(const other of f.columns.slice(i+1)){
        expect(Math.hypot(c.position.x-other.position.x,c.position.y-other.position.y)).toBeGreaterThanOrEqual(2000);
      }
    }
    expect(auditStiltVertical(b)).toMatchObject({issues:[],liftBeamContacts:0});
    const stale=structuredClone(b);
    Object.assign(stale.floors.at(-1)!.canonicalStaircases![0]!,{clearWidthMm:1525});
    expect(auditStiltVertical(stale).issues.join(' ')).toMatch(/roof arrival differs/);
    // Window fitting is an opt-in proposal. Report conflicts in the
    // original frame even if an alternative fits all openings.
    const before=JSON.stringify(b);
    expect(pk.review.join(' ')).toContain('opening heads');
    expect(openingConflicts(b).length).toBeGreaterThan(0);
    const trial=fitStiltWindows(b,{reserveGap:true})!;
    expect(checkStiltFit(trial)).toEqual([]);
    expect(JSON.stringify(b)).toBe(before);
  },45000);
  it('connects the entrance past the single riser and counts overlapping column footprints only once',()=>{
    const input={...config([850,850],1),parkingMode:'STILT_ONLY' as const,
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE' as const,stiltHeightMm:3150};
    const {building:b}=solve(input),audit=b.metadata.areaAssessment!;
    const c=audit.parking!.coordination!;
    expect(c.issues).toEqual([]);
    expect(c.access!.walks).toHaveLength(3);
    expect(c.access!.walks.every(w=>w.clear)).toBe(true);
    expect(audit.rows.map(r=>r.measuredMm2.targetCarpetSqFt)).toEqual([78967584,78967584]);
    const f=b.floors[1]!,r=f.rooms.find(r=>r.unitId && r.type==='bedroom')!;
    const position={x:r.x+r.width/2,y:r.y+r.height/2};
    const post={...f.columns[0]!,width:300,depth:450,position};
    const area=measureFlatAreaComponents({...f,columns:[{...post,orientationDeg:0},
      {...post,id:'cross',orientationDeg:90}]},true).components.get(r.unitId!)!;
    expect(area.columnProjection.value()).toBe(2*300*450-300*300);
    expect(area.usable.add(area.partitions).value()).toBe(78967584);
  },45000);
  it('uses the adjoining cross-aisle for a short two-flat plate without utility balconies',()=>{
    const {building:b}=solve({...config([850,850],4,false),
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',stiltHeightMm:3150,
      efficiency:{minimumCars:4,minimumTwoWheelers:8}});
    const a=b.metadata.areaAssessment!,c=a.parking!.coordination!;
    expect(c.issues).toEqual([]);
    expect(a.rows.every(r=>r.measuredMm2.targetCarpetSqFt===78967584)).toBe(true);
    expect(c.bays.filter(r=>r.gateTrial)).toHaveLength(4);
  },45000);
  it.each([
    {targets:[850,1250,1600],gross:530181848},
    {targets:[550,750,950,1800],gross:589467392},
  ])('serves nine baths per level without a utility balcony or extra common area, $targets',({targets,gross})=>{
    const {building:b,schedule,validationReport}=solve({
      ...config(targets,4,false),includeStudyRoom:false,
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE', stiltHeightMm:3150,
      regulatoryContext:{authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
        parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',
        stiltParkingEnabled:true,buildingUsage:'RESIDENTIAL_APARTMENT'},
    });
    expect(validationReport?.isValid).toBe(true);
    expect(schedule.sheetAudits.every(s=>s.isPlanarConserved)).toBe(true);
    const a=b.metadata.areaAssessment!;
    expect(a.outcome).toBe('EXACT');
    expect(a.rows).toHaveLength(4*targets.length);
    expect(a.parking!.coordination!.issues).toEqual([]);
    expect(a.parking!.cars.shortfall).toBe(0);
    expect(a.parking!.twoWheelers.shortfall).toBe(0);
    expect(b.floors[0]!.doors.some(d=>d.id.endsWith('door_stilt_foyer_lobby')&&d.width===1500)).toBe(true);
    expect(evaluateVerticalOpeningContinuity(b).status).toBe('VERIFIED_CLEAR');
    for(const f of b.floors.filter(f=>f.floorUse==='RESIDENTIAL')){
      expect(polygonArea(f.boundary.points)).toBe(gross);
      expect(f.rooms.some(r=>r.type==='utility')).toBe(false);
      const measured=measureFlatAreaComponents(f,true).components;
      for(const [i,t] of targets.entries()){
        const unit=f.apartmentUnits!.find(u=>u.areaId===names[i])!;
        const actual=measured.get(unit.id)!;
        expect(actual.usable.add(actual.partitions).value()*100).toBe(t*9290304);
      }
      const rows=describeWashroomDucts(b,f);
      expect(rows).toHaveLength(9);
      expect(new Set(rows.map(r=>r.stackId)).size).toBe(9);
      expect(rows.every(r=>r.status!=='unresolved'&&f.windows.some(w=>w.roomId===r.bathId&&!w.fixedOnly))).toBe(true);
      const west=f.rooms.find(r=>r.tags.includes('shaft:west-landing'))!;
      expect(rows.filter(r=>r.ductId===west.id)).toHaveLength(4);
      const plan=b.mepEngineering!.floors.find(mp=>mp.floorId===f.id)!;
      const posts=f.columns.map(c=>polygonBoundingBox(columnFootprint(c)));
      for (const row of rows) {
        const pipes=plan.runs.filter(r=>r.roomId===row.bathId && ['SP','WP','CWS'].includes(r.kind));
        expect(pipes).toHaveLength(5);
        const bath=f.rooms.find(r=>r.id===row.bathId)!;
        const spaces=f.rooms.filter(r=>r.id===row.ductId || (r.unitId===bath.unitId && r.type!=='balcony'));
        for (const {points} of pipes) for (let i=1;i<points.length;i++) {
          const a=points[i-1]!, z=points[i]!;
          expect(a.x===z.x || a.y===z.y).toBe(true);
          const clear=posts.every(c=>Math.max(a.x,z.x)<=c.x-55 || Math.min(a.x,z.x)>=c.x+c.width+55 ||
            Math.max(a.y,z.y)<=c.y-55 || Math.min(a.y,z.y)>=c.y+c.height+55);
          expect(clear).toBe(true);
          const vertical=a.x===z.x;
          const axis=vertical?'y':'x', other=vertical?'x':'y';
          const intervals=spaces.filter(r=>a[other]>=r[other] &&
            a[other]<=r[other]+(vertical?r.width:r.height))
            .map(r=>({start:r[axis],end:r[axis]+(vertical?r.height:r.width)})).sort((u,v)=>u.start-v.start);
          let reach=Math.min(a[axis],z[axis]);
          for(const span of intervals) if(span.start<=reach) reach=Math.max(reach,span.end);
          expect(reach).toBeGreaterThanOrEqual(Math.max(a[axis],z[axis]));
        }
      }
    }
    // Losing a single intermediate opening must not redirect western
    // branches across the stair or treat an empty symbol as a connection.
    const blocked=withMepEngineering({...b,floors:b.floors.map(f=>f.level===2
      ? {...f,rooms:f.rooms.filter(r=>!r.tags.includes('shaft:west-landing'))}:f)});
    expect(describeWashroomDucts(blocked,blocked.floors[1]!).filter(r=>r.status==='unresolved')).toHaveLength(4);
  },45000);
  it('flags an entrance with only an exterior door in the provisional parking review',()=>{
    const input={...config(original,4),parkingMode:'STILT_ONLY' as const,
      structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE' as const,stiltHeightMm:3150};
    const {building}=solve(input);
    const f=building.floors[0]!;
    const foyer=f.rooms.find(r=>r.type==='foyer')!;
    const isolated={...f,doors:f.doors.filter(d=>!d.connectsRooms.includes(foyer.id) ||
      d.connectsRooms.some(id=>id.endsWith('EXTERIOR')))};
    const assessment=assessAreas({...building,floors:[isolated,...building.floors.slice(1)]},areaRequirements(input)!);
    expect(assessment.parking?.review.join(' ')).toMatch(/No continuous indoor link from the entrance foyer/);
  },30000);
  it.each(matrix.map(targets => ({ targets })))('measures $targets by identity and accounts for every floor cell', ({ targets }) => {
    const { building, schedule, validationReport, generationReport } = solve(config(targets));
    expect(generationReport?.selectedFamily).toBe(multiExactFamily);
    expect(validationReport?.isValid).toBe(true);
    expect(building.metadata.heightAudit?.errors).toEqual([]);
    const a = building.metadata.areaAssessment!;
    expect(a.outcome).toBe('EXACT');
    expect(a.rows).toHaveLength(targets.length);
    expect(schedule.sheetAudits.every(sheet => sheet.isPlanarConserved)).toBe(true);
    const residential = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    const gross = polygonArea(residential.boundary.points);
    const privateArea = residential.apartmentUnits!.reduce((sum, u) => sum + polygonArea(u.boundary.points), 0);
    expect(a.floors![0]).toMatchObject({ grossMm2: gross, commonPoolMm2: gross - privateArea,
      attributedCommonMm2: gross - privateArea, unassignedMm2: 0, overlapMm2: 0, deltaMm2: 0 });
    for (const f of building.floors) expect(polygonArea(f.boundary.points)).toBe(gross);
    for (const [i, target] of targets.entries()) {
      const row = a.rows.find(r => r.request.areaId === names[i])!;
      const unit = residential.apartmentUnits!.find(u => u.id === row.unitId)!;
      const built = polygonArea(unit.boundary.points);
      expect(unit.areaId).toBe(names[i]);
      expect(row.measuredMm2.targetCarpetSqFt! * 100).toBe(target * 9290304);
      expect(row.measuredMm2.targetBuiltUpSqFt).toBe(built);
      const [p, q = 1n] = row.breakdown!.exactSuperBuiltUpMm2!.split('/').map(BigInt);
      expect(p! * BigInt(privateArea)).toBe(q * BigInt(gross) * BigInt(built));
      const scheduleRow = schedule.flatSchedule.find(s => s.areaId === names[i])!;
      expect(scheduleRow.reraCarpetAreaSqFt).toBe(target);
      expect(scheduleRow.totalBuiltUpAreaM2).toBe(built / 1e6);
      expect(scheduleRow.superBuiltUpAreaSqFt).toBe(row.measuredMm2.targetSuperBuiltUpSqFt! / 92903.04);
    }
    const report = evaluateUDCPRCompliance(building);
    expect(report.rulesChecked.filter(r => r.status === 'VIOLATION').map(r => r.id)).toEqual([]);
  }, 25000);

  it('binds every floor separately and survives serialization and array reordering', () => {
    const { building, schedule } = solve(config(original, 4));
    const copy = JSON.parse(JSON.stringify(building)) as Building;
    const req = copy.metadata.generationBrief!.areaRequirements!;
    for (const f of copy.floors) {
      if (f.apartmentUnits) Object.assign(f, { apartmentUnits: [...f.apartmentUnits].reverse() });
    }
    const assessment = assessAreas(copy, req);
    expect(assessment).toEqual(building.metadata.areaAssessment);
    expect(new Set(assessment.rows.map(r => r.apartmentKey)).size).toBe(16);
    expect(schedule.flatSchedule.every(f => f.apartmentKeys?.length === 4)).toBe(true);
    const statement = copy.metadata.reraAreaStatement!;
    expect(statement.totalReraCarpetSqft).toBe(18200);
    expect(statement.flats.map(f => f.apartmentKey)).toEqual(assessment.rows.map(r => r.apartmentKey));
    expect(new Set(statement.flats.map(f => f.flatNumber)).size).toBe(16);
  }, 25000);

  it.each(['swap', 'move', 'erase', 'index'])('detects an edit on the second floor only (%s)', action => {
    const { building } = solve(config([850, 850], 2));
    const f = building.floors.find(f => f.level === 2)!;
    const [a,b] = f.apartmentUnits!;
    if (action === 'swap') {
      Object.assign(a!, { areaId: 'east' });
      Object.assign(b!, { areaId: 'west' });
    } else if (action === 'move') {
      const edge = f.walls.find(w => w.wallUse === 'EXTERNAL' && w.unitIds?.includes('flat_02'))!;
      Object.assign(edge, { thickness: edge.thickness + 2 });
    } else if (action === 'erase') {
      Object.assign(f, { walls: f.walls.filter(w => w.wallUse !== 'INTERNAL_PARTITION') });
    } else Object.assign(a!, { unitIndex: 2 });
    const result = assessAreas(building, building.metadata.generationBrief!.areaRequirements!);
    expect(result.status).toBe('BLOCKED');
    expect(result.rows.filter(r => r.level === 1).every(r => r.status === 'EXACT')).toBe(true);
    expect(result.outcome).toBe(action === 'move' ? 'SEARCH_EXHAUSTED' : 'NOT_VERIFIED');
  });

  it('omits outdoor slab corners on all levels while keeping the same mandatory areas', () => {
    const { building, schedule } = solve(config(original, 1, false));
    expect(building.metadata.areaAssessment?.outcome).toBe('EXACT');
    const f = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
    expect(f.apartmentUnits!.every(u => u.boundary.points.length === 6)).toBe(true);
    for (const u of f.apartmentUnits!) {
      const row = building.metadata.areaAssessment!.rows.find(r => r.unitId === u.id)!;
      expect(row.measuredMm2.targetBuiltUpSqFt).toBe(polygonArea(u.boundary.points));
    }
    expect(schedule.sheetAudits.every(s => s.isPlanarConserved)).toBe(true);
    expect(building.floors.every(level => polygonArea(level.boundary.points) === polygonArea(f.boundary.points))).toBe(true);
  });
  it('rejects a tight envelope, fractional mismatch, and an excluded topology without resizing a flat', () => {
    const cfg = config();
    const options = (c: MultiSheetApartmentConfig, w = 40000) =>
      multiApartmentOptions(c, { x: 100, y: 200, w, h: 50000 }, areaRequirements(c)!, false);
    expect(options(cfg, 11000)).toHaveLength(0);
    expect(options(config([850, 850.000001]))).toHaveLength(0);
    const first = options(cfg)[0]!;
    expect(options({ ...cfg, rejectedTopologyHashes: [first.variant] }).some(p => p.variant === first.variant)).toBe(false);
  });
});

describe('EA.4.3 mixed efficiency and stilt coordination',()=>{
  const context = {authorityType:'MUNICIPAL_CORPORATION',congestionZone:'NON_CONGESTED',
    parkingFactorCategory:'PUNE_PCMC_THANE',drivewayFlow:'TWO_WAY',stiltParkingEnabled:true,
    buildingUsage:'RESIDENTIAL_APARTMENT'} as const;
  const cfg = {...config(original,4),regulatoryContext:context};
  it.each([
    {targets:[850,1250],cars:6,bikes:8},{targets:[750,850,1250],cars:8,bikes:13},
    {targets:[550,900],cars:6,bikes:8},{targets:[850,900,1250,1600],cars:15,bikes:17},
    {targets:[550,750,950,1800],cars:17,bikes:17},{targets:[900,850,1250,1600],cars:15,bikes:17},
  ])('fits the plate $targets with unobstructed straight approaches',({targets,cars,bikes})=>{
      const {building,schedule}=solve({...config(targets,4),regulatoryContext:context});
      const p=schedule.parking.evidence!;
      expect(p.cars).toMatchObject({required:cars,shortfall:0});
      expect(p.twoWheelers).toMatchObject({required:bikes,shortfall:0});
      expect(p.invalidIds).toEqual([]);
      expect(p.connectedIds.length).toBe(p.cars.marked+p.twoWheelers.marked);
      expect(p.status).toBe('NOT_VERIFIED');
      expect(building.metadata.areaAssessment!.rows.every(r=>r.status==='EXACT')).toBe(true);
    },25000);
  it('contains both the original core and distinct measured alternatives',()=>{
    const plates = multiApartmentOptions(cfg,apartmentEnvelope(cfg),areaRequirements(cfg)!,false);
    expect(plates.length).toBeLessThanOrEqual(24);
    expect(new Set(plates.map(p=>p.court?.inset ?? 0)).size).toBeGreaterThan(2);
    expect(plates.some(p=>!p.court)).toBe(true);
  });
  it('reduces occupied area with all private features, both stairs and lifts and a reconciled stilt',()=>{
    const {schedule,building} = solve({...cfg,efficiency:{maxLoadingPct:55,loadingPriority:'mandatory'}});
    expect(schedule.floorBudgets).toHaveLength(4);
    for (const f of schedule.floorBudgets!) {
      expect(f.carpetSqFt).toBe(4550);
      expect(f.budgetSqFt).toBe(7052.5);
      expect(f.status).toBe('WITHIN_LIMIT');
      expect(f.commonSqFt).toBeLessThan(1746.08*0.8);
      expect(f.loadingPct).toBeLessThan(55);
      expect(f.outdoorSqFt+f.otherPrivateSqFt+f.commonSqFt+f.carpetSqFt).toBeCloseTo(f.superBuiltUpSqFt,8);
    }
    const a = building.metadata.areaAssessment!;
    expect(a.rows.every(r=>r.status==='EXACT' && r.exclusiveOutdoorMm2>0)).toBe(true);
    for (const f of building.floors.filter(f=>f.floorUse==='RESIDENTIAL')) {
      expect(f.rooms.filter(r=>r.type==='staircase')).toHaveLength(2);
      expect(f.rooms.filter(r=>r.type==='lift')).toHaveLength(2);
      expect(f.rooms.filter(r=>r.id.endsWith('__utility'))).toHaveLength(4);
    }
    const p=schedule.parking, measured=measureMarkedParking(building);
    expect(a.parking).toEqual(p.evidence);
    const stilt=building.floors.find(f=>f.floorUse==='STILT_PARKING')!;
    const zones=building.site.siteZones!;
    expect(zones.find(z=>z.id==='site_zone_bldg_plinth')?.boundary).toEqual(stilt.boundary);
    expect(zones.reduce((s,z)=>s+polygonArea(z.boundary.points),0)).toBe(cfg.plotWidthMm*cfg.plotDepthMm);
    const liftIds=stilt.rooms.filter(r=>r.type==='lift').map(r=>r.id);
    expect(liftIds).toHaveLength(2);
    for (const id of liftIds) {
      expect(stilt.doors.some(d=>d.connectsRooms?.includes(id) && d.type==='sliding')).toBe(true);
    }
    expect(measured.connectedIds.sort()).toEqual([...measured.markedIds].sort());
    expect(p.surfaceCarStalls).toBe(0);
    expect(building.site.siteZones?.some(s=>s.kind==='parking')).toBe(false);
    expect(p.requiredCarStalls).toBe(13);
    expect(p.requiredTwoWheelerStalls).toBe(17);
    expect(p.providedCarStalls).toBeGreaterThanOrEqual(13);
    expect(p.providedTwoWheelerStalls).toBeGreaterThanOrEqual(17);
    expect(p.evidence?.status).toBe('NOT_VERIFIED');
    expect(evaluateUDCPRCompliance(building).parking).toMatchObject({requiredCars:13,requiredTwoWheelers:17,
      providedCars:p.providedCarStalls,providedTwoWheelers:p.providedTwoWheelerStalls,compliant:false});
  },25000);
  it('never counts an inaccessible route, duplicate ID, undersized, obstructed or overlapping stall as evidence',()=>{
    const {building:b} = solve(cfg);
    const f=b.floors.find(f=>f.floorUse==='STILT_PARKING')!;
    const [car,other] = f.rooms.filter(r=>r.type==='parking' && r.name.startsWith('C-'));
    const recheck = (patch:Partial<typeof f>) => measureMarkedParking({...b,floors:[{...f,...patch}]});
    const damage = (patch:Partial<typeof car>)=>recheck({rooms:f.rooms.map(r=>r===other ? {...r,...patch}:r)});
    expect(damage({id:car!.id}).invalid).toContain(car!.id);
    expect(damage({boundary:car!.boundary}).invalid).toContain(car!.id);
    const start = other!.boundary.points[0]!;
    expect(damage({boundary:{points:other!.boundary.points.map(p=>({...p,x:(p.x+start.x)/2}))}}).invalid).toContain(other!.id);
    const centre = car!.boundary.points.reduce((a,v)=>({x:a.x+v.x/4,y:a.y+v.y/4}),{x:0,y:0});
    expect(recheck({columns:[{position:centre,width:300,depth:300} as typeof f.columns[number]]}).invalid).toContain(car!.id);
    expect(measureMarkedParking({...b,site:{...b.site,accessPoints:[]}}).connectedIds).toEqual([]);
    const surface = {...b.site.siteZones![0]!,id:'invented',regulatoryUse:'CAR_STALL' as const};
    const site = {...b.site,siteZones:[...b.site.siteZones!,surface]};
    expect(measureMarkedParking({...b,site}).excludedIds).toEqual(['invented']);
  },25000);
  it('keeps missing demand unknown and respects an extra builder minimum',()=>{
    const {schedule} = solve({...config(original,4),efficiency:{minimumCars:25,minimumTwoWheelers:44}});
    const p=schedule.parking.evidence!;
    expect(p.cars.required).toBeNull();
    expect(p.cars.shortfall).toBe(25-p.cars.marked);
    expect(p.twoWheelers.shortfall).toBe(44-p.twoWheelers.marked);
    expect(p.status).toBe('SHORTFALL');
  });
  it.each([[30e6-1,0],[30e6+1,0.5],[40e6-1,0.5],[40e6,0.5],[80e6-1,0.5],
    [80e6,1],[80e6+1,1],[150e6-1,1],[150e6,2],[150e6+1,2]])('uses exact carpet bands at %i mm²',(area,base)=>{
    expect(apartmentParkingDemand([area!],context).carBase).toBe(base);
  });
  it('does not infer a rule for an unresolved boundary, city or authority',()=>{
    expect(apartmentParkingDemand([30e6],context).requiredCars).toBeNull();
    expect(apartmentParkingDemand([80e6],{...context,authorityType:'MUNICIPAL_COUNCIL'}).requiredCars).toBeNull();
    expect(apartmentParkingDemand([80e6],{}).requiredBikes).toBeNull();
    expect(requiredParkingCount(10)).toBe(10);
    expect(requiredParkingCount(11)).toBe(12);
  });
});
