import { describe, expect, it } from 'vitest';
import { areaRequirements, type Building, type UnitAreaInput } from '@ai-floor-planner/core';
import { assessAreas } from '../area-assessment';

const rect = (x: number, y: number, w: number, h: number) => ({ points: [{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}] });
const id = (n: number) => 'flat_0' + (n+1);
const types = ['2BHK','2BHK','3BHK','4BHK'] as const;
const requirements = (targets: UnitAreaInput[], floors = 1) => areaRequirements({
  areaContractVersion: 1, areaMode: 'specified_unit_areas', flatsPerFloor: targets.length as 1|2|4, numTypicalFloors: floors,
  units: targets.map((t,i) => ({unitIndex:i+1, bhkType:types[i]!, hasUtilityBalcony:true, ...t})),
})!;

function assess(floor: object, targets: UnitAreaInput[]) {
  return assessAreas({version:1,floors:[floor]} as unknown as Building, requirements(targets));
}
const basic = (w = 3048, h = 3048) => {
  const boundary = rect(0,0,w,h);
  const unitId = id(0);
  return { id:'first', name:'First', floorUse:'RESIDENTIAL', level:1, boundary, walls:[], doors:[],
    apartmentUnits:[{id:unitId,unitType:'2BHK',boundary}],
    rooms:[{id:'living',unitId,type:'living',spaceUse:'UNIT',boundary}] };
};
const target = [{targetCarpetSqFt:100}];
const wall = (id: string, x: number, use: string, thickness = 100) => ({
  id, startPoint:{x,y:0}, endPoint:{x,y:3048}, thickness, wallUse:use, roomIds:['a','b'],
});

describe('EA.1 independent reference measurements', () => {
  it('checks 48 fixed targets on four floors and catches a change to one floor', () => {
    // Independent drawing dimensions in feet: 25 deep indoors, 5 balcony, 7.5 shared.
    // No input target is obtained from the measurement engine.
    const ft = (v: number) => v * 3048 / 10;
    const widths = [34,36,50,64];
    const offsets = [0,34,70,120];
    const units = widths.map((w,i) => ({id:id(i),unitType:types[i],boundary:rect(ft(offsets[i]!),0,ft(w),ft(30))}));
    const rooms = widths.flatMap((w,i) => [
      {id:'living'+i,unitId:id(i),type:'living',spaceUse:'UNIT',boundary:rect(ft(offsets[i]!),0,ft(w),ft(25))},
      {id:'balc'+i,unitId:id(i),type:'balcony',spaceUse:'OUTDOOR',boundary:rect(ft(offsets[i]!),ft(25),ft(w),ft(5))},
    ]);
    const common = {id:'hall',type:'corridor',spaceUse:'COMMON',boundary:rect(0,ft(30),ft(184),ft(7.5))};
    const floors = [1,2,3,4].map(level => ({...basic(),level,id:'floor'+level,boundary:rect(0,0,ft(184),ft(37.5)),
      apartmentUnits:units,rooms:[...rooms,common]}));
    const targets = requirements([
      {targetCarpetSqFt:850, targetBuiltUpSqFt:1020, targetSuperBuiltUpSqFt:1275},
      {targetCarpetSqFt:900, targetBuiltUpSqFt:1080, targetSuperBuiltUpSqFt:1350},
      {targetCarpetSqFt:1250, targetBuiltUpSqFt:1500, targetSuperBuiltUpSqFt:1875},
      {targetCarpetSqFt:1600, targetBuiltUpSqFt:1920, targetSuperBuiltUpSqFt:2400},
    ],4);
    const run = () => assessAreas({version:2,floors} as unknown as Building, targets);
    const report = run();
    expect(report.issues).toEqual([]);
    expect(report.status).toBe('EXACT');
    expect(report.rows).toHaveLength(16);
    expect(report.rows.flatMap(r => Object.values(r.differencesSqFt))).toEqual(Array(48).fill(0));
    expect(report.floors?.every(f => f.verified && f.commonPoolMm2 === f.attributedCommonMm2)).toBe(true);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
    floors[2]!.rooms[0] = {...rooms[0]!,boundary:rect(0,0,ft(34)-1,ft(25))};
    const changed = run();
    expect(changed.outcome).toBe('NOT_VERIFIED');
    expect(changed.floors?.map(f => f.verified)).toEqual([true,true,false,true]);
  });
  it('adds internal partitions once and excludes external wall intersections and open edges', () => {
    const f = basic();
    const rooms = [{...f.rooms[0],id:'a',boundary:rect(0,0,1524,3048)},{...f.rooms[0],id:'b',boundary:rect(1524,0,1524,3048)}];
    const walls = [wall('int',1524,'INTERNAL_PARTITION'),wall('duplicate-solid',1524,'INTERNAL_PARTITION'),
      {...wall('ext',0,'EXTERNAL',200),startPoint:{x:0,y:0},endPoint:{x:3048,y:0}},
      {...wall('open',800,'INTERNAL_PARTITION'),boundaryRole:'OPEN_BOUNDARY'}];
    const report = assess({...f,rooms,walls},target);
    expect(report.outcome).toBe('SEARCH_EXHAUSTED');
    expect(report.rows[0]!.breakdown?.internalPartitionsMm2).toBe(100 * 2948);
    expect(report.rows[0]!.measuredMm2.targetCarpetSqFt).toBe(3048 * 2948);
    expect(assess({...f,rooms,walls:[wall('bad',0,'UNKNOWN')]},target).outcome).toBe('NOT_VERIFIED');
  });
  it('deducts an OTS inside the unit without transferring it into the common pool', () => {
    const f = basic(6096,3048);
    const rooms = [{...f.rooms[0],boundary:rect(0,0,3048,3048)},
      {id:'ots',type:'ots',spaceUse:'VOID',boundary:rect(3048,0,3048,3048)}];
    const result = assess({...f,rooms},[{targetCarpetSqFt:100,targetBuiltUpSqFt:100,targetSuperBuiltUpSqFt:100}]);
    expect(result.status).toBe('EXACT');
    expect(result.rows[0]?.breakdown?.excludedVoidMm2).toBe(3048 ** 2);
    expect(result.floors?.[0]?.commonPoolMm2).toBe(0);
  });
  it('requires evidence for utility classification and excludes exclusive verandahs', () => {
    const f = basic(6096,3048);
    const living = {...f.rooms[0],boundary:rect(0,0,3048,3048)};
    const utility = {...f.rooms[0],id:'u',type:'utility',boundary:rect(3048,0,3048,3048)};
    const run = (extra: object) => assess({...f,rooms:[living,{...utility,...extra}]},target);
    expect(run({}).outcome).toBe('NOT_VERIFIED');
    expect(run({spaceUse:'OUTDOOR'}).status).toBe('EXACT');
    expect(run({type:'verandah'}).status).toBe('EXACT');
    const enclosed = run({architecturalRole:'ENCLOSED_SERVICE'});
    expect(enclosed.rows[0]?.differencesSqFt.targetCarpetSqFt).toBe(100);
    expect(enclosed.rows[0]?.exclusiveOutdoorMm2).toBe(0);
  });
  it('preserves decimal dimensions on a shifted wall-free reference', () => {
    const f = basic();
    const boundary = rect(0.1,0.1,3048,3048);
    const model = {...f,boundary,rooms:[{...f.rooms[0],boundary}],apartmentUnits:[{...f.apartmentUnits[0],boundary}]};
    expect(assess(model,target).status).toBe('EXACT');
  });
  it('blocks missing and conflicting ownership, malformed walls and unknown angled precision', () => {
    const f = basic();
    for(const patch of [
      {rooms:[{...f.rooms[0],unitId:'missing'}]}, {rooms:[...f.rooms,...f.rooms]},
      {walls:[wall('broken',100,'EXTERNAL',0)]},
      {boundary:{points:[{x:0,y:0},{x:3048,y:0},{x:3048,y:3048},{x:0,y:3047}]}},
    ]) expect(assess({...f,...patch},target).outcome).toBe('NOT_VERIFIED');
  });
});
