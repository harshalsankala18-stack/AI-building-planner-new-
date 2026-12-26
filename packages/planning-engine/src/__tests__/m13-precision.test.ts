import { expect, it } from 'vitest';
import { signedAreaDifference, areaRequirements, type Building, type MultiSheetApartmentConfig, type UnitAreaInput } from '@ai-floor-planner/core';
import { assessAreas } from '../area-assessment';

const boundary = { points:[{x:0,y:0},{x:3048,y:0},{x:3048,y:3048},{x:0,y:3048}] };
const unit = {id:'flat_01',unitType:'2BHK',boundary};
const room = {id:'living',type:'living',unitId:unit.id,boundary,width:3048,height:3048,x:0,y:0,spaceUse:'PRIVATE'};
const floor = {id:'first',name:'First',floorUse:'RESIDENTIAL',level:1,boundary,apartmentUnits:[unit],rooms:[room],walls:[],doors:[]};
const building = { version:1, floors:[floor] } as unknown as Building;
function requirements(input:UnitAreaInput={}) {
  return areaRequirements({areaMode:'specified_unit_areas',areaContractVersion:1,numTypicalFloors:1,flatsPerFloor:1,
    units:[{bhkType:'2BHK',unitIndex:1,hasUtilityBalcony:true,targetCarpetSqFt:100,...input}]} as unknown as MultiSheetApartmentConfig)!;
}
it('accepts an exactly measured 10 ft square with all three requirements',()=>{
  const report = assessAreas(building,requirements({targetBuiltUpSqFt:100,targetSuperBuiltUpSqFt:100}));
  expect(report.status).toBe('EXACT');
  expect(report.rows[0]!.differencesSqFt).toEqual({targetCarpetSqFt:0,targetBuiltUpSqFt:0,targetSuperBuiltUpSqFt:0});
});
it.each([{targetCarpetSqFt:99.9999999},{targetCarpetSqFt:100.0000001},{targetBuiltUpSqFt:100.000001},
  {targetSuperBuiltUpSqFt:100.00000001}])('blocks a difference invisible at display precision %o',input=>{
  expect(assessAreas(building,requirements(input)).status).toBe('BLOCKED');
});
it.each([{targetCarpetSqFt:0},{targetCarpetSqFt:NaN},{targetBuiltUpSqFt:99},{targetSuperBuiltUpSqFt:99},
  {targetCarpetSqFt:-1},{targetSuperBuiltUpSqFt:Infinity}])('rejects impossible inputs %o',input=>{
  expect(()=>requirements(input)).toThrow();
});
it('keeps advisory deviations visible and blocks missing evidence',()=>{
  expect(assessAreas(building,requirements({targetCarpetSqFt:102,priority:'preferred'})).status).toBe('ADVISORY');
  expect(assessAreas({...building,floors:[]},requirements()).status).toBe('BLOCKED');
  expect(assessAreas({...building,floors:[{...floor,rooms:[room,{...room,id:'duplicate'}]}]} as unknown as Building,requirements()).status).toBe('BLOCKED');
});

it.each([[78967584,850],[83612736,900],[116128800,1250],[77492748.24,834.125]])('compares exact decimals for %i mm²',(mm2,ft2)=>{
  expect(signedAreaDifference(mm2,ft2)).toBe(0);
  expect(signedAreaDifference(mm2 + 0.000001,ft2)).toBeGreaterThan(0);
  expect(signedAreaDifference(mm2 - 0.000001,ft2)).toBeLessThan(0);
});
