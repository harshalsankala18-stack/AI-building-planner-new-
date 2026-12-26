// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { areaRequirements, type Building } from '@ai-floor-planner/core';
import { createArgonRequest } from '../services/argon-request';
import { studioStoreActions as intake } from '../stores/useStudioStore';
import { restoreWizardBriefFromBuilding, sanitizeWizardBriefForPersistence } from '../services/generation-brief-persistence';
import { ApartmentAreaReport } from '../components/argon/ApartmentAreaReport';
import type { ProjectSetupWizardData } from '../components/argon/ProjectSetupWizard';

const wizard: ProjectSetupWizardData = {
  projectName:'Exact sizes', plotWidthM:48,plotDepthM:54,roadWidthM:12,roadFacing:'North',
  frontSetbackM:3,rearSetbackM:2,sideSetbackM:2,floorsCount:4,hasStiltParking:true,
  flatsPerFloor:2, bhkMix:[{unitType:'2BHK',count:2,carpetAreaSqFt:850}],aiPrompt:'',
  areaMode:'specified_unit_areas',areaContractVersion:1,apartmentTargets:[
    {areaId:'2BHK-1',targetCarpetSqFt:850.015,targetBuiltUpSqFt:980,targetSuperBuiltUpSqFt:1200},
    {areaId:'2BHK-2',targetCarpetSqFt:900},
  ],
};
it('keeps residential rise, stilt rise and utility choice independent of carpet targets', () => {
  const input = { ...wizard, typicalFloorHeightMm: 3000, includeUtilityBalcony: false,
    coordinateStilt: true, structuralStiltHeightMm: 3150 };
  const request = createArgonRequest(input);
  expect(request.floorToFloorHeightMm).toBe(3000);
  expect(request.stiltHeightMm).toBe(3150);
  expect(request.units?.map(u => [u.targetCarpetSqFt, u.hasUtilityBalcony])).toEqual([[850.015, false], [900, false]]);
  expect(() => createArgonRequest({ ...input, typicalFloorHeightMm: 0 })).toThrow(/height/i);
  expect(sanitizeWizardBriefForPersistence(input)).toMatchObject({ includeUtilityBalcony: false, typicalFloorHeightMm: 3000 });
});
it('sends the exact wizard program without replaying generated placement prose',()=>{
  intake.resetWizard();
  try {
    intake.updateWizard({plotWidthM:48,plotDepthM:54,flatsPerFloor:4,floorsCount:4,includeSeparateDining:false,
      coordinateStilt:true,areaMode:'specified_unit_areas',parkingFactorCategory:'PUNE_PCMC_THANE',
      bhkCounts:{'1BHK':0,'2BHK':2,'3BHK':1,'4BHK':1},
      targetsByFlat:{'4BHK-1':{targetCarpetSqFt:1600}}});
    intake.setStep(4);
    const data=intake.getProjectSetupWizardData();
    expect(data.aiPrompt).toContain('shared lift');
    const request=createArgonRequest(data);
    expect(request.aiPrompt).toBe('');
    expect(request.units?.map(u=>u.targetCarpetSqFt)).toEqual([850,850,1250,1600]);
    expect(request.floorToFloorHeightMm).toBe(3150);
    intake.updateWizard({selectedClauses:['Add a private balcony to each bedroom.']});
    const withClause=intake.getProjectSetupWizardData();
    expect(createArgonRequest(withClause).aiPrompt).toBe('Add a private balcony to each bedroom.');
    expect(createArgonRequest({...data,aiPrompt:'Move the lift east.'}).aiPrompt).toBe('Move the lift east.');
    expect(createArgonRequest({...data,aiPrompt:data.aiPrompt+'\nPlace stairs west.'}).aiPrompt).toBe('Place stairs west.');
    intake.updateWizard({areaMode:'auto_built_up'});
    const automatic=intake.getProjectSetupWizardData();
    expect(automatic.coordinateStilt).toBe(false);
    expect(createArgonRequest(automatic).aiPrompt).toBe(automatic.aiPrompt);
  } finally { intake.resetWizard(); }
});
it('retains explicit stilt coordination and distinguishes floor height from clear height',()=>{
  expect(createArgonRequest(wizard).structuralLayoutMode).toBe('DEFERRED');
  const input={...wizard,coordinateStilt:true,structuralStiltHeightMm:3210};
  const restored=restoreWizardBriefFromBuilding(JSON.parse(JSON.stringify({name:'Stilt',metadata:{
    generationBrief:{wizardBrief:sanitizeWizardBriefForPersistence(input),generationSeed:1},
  }})) as Building);
  expect(createArgonRequest(restored.brief!)).toMatchObject({structuralLayoutMode:'PROVISIONAL_EXISTING_PROFILE',stiltHeightMm:3210});
  expect(()=>createArgonRequest({...input,roadFacing:'South'})).toThrow(/north/i);
  expect(()=>createArgonRequest({...input,structuralStiltHeightMm:0})).toThrow(/height/i);
  const parkingConfig={systemType:'standard_stilt',basementLevels:0,clearParkingHeightMm:3150} as const;
  expect(createArgonRequest({...input,parkingConfig,structuralStiltHeightMm:3000}).stiltHeightMm).toBe(3000);
  expect(()=>createArgonRequest({...input,parkingConfig:{...parkingConfig,includeRotaryTower:true}})).toThrow(/conventional/i);
});
it('retains independent values, scope and seed after reopening a wizard project',()=>{
  const request=createArgonRequest(wizard);
  const areas=areaRequirements(request)!;
  expect(areas.units[0]).toMatchObject({...wizard.apartmentTargets![0],priority:'mandatory'});
  expect(areas.units[1]?.targetCarpetSqFt).toBe(900);
  const restored=restoreWizardBriefFromBuilding(JSON.parse(JSON.stringify({name:'Exact sizes',metadata:{
    generationBrief:{wizardBrief:sanitizeWizardBriefForPersistence(wizard),generationSeed:7,areaRequirements:areas},
  }})) as Building);
  expect(restored.seed).toBe(7);
  expect(areaRequirements(createArgonRequest(restored.brief!))).toEqual(areas);
});
it.each([1,2,3,4,5,6])('carries a common exact target to each of %i units',count=>{
  const request=createArgonRequest({...wizard,areaMode:'custom_rera',flatsPerFloor:count,
    bhkMix:[{unitType:'2BHK',count,carpetAreaSqFt:850}],customAreaConfig:{targetCarpetAreaSqft:1050.0123,loadingFactorPct:28}});
  expect(request.units?.map(unit=>unit.targetCarpetSqFt)).toEqual(Array(count).fill(1050.0123));
});
it('does not leak inactive individual or common targets into automatic sizing',()=>{
  const req=createArgonRequest({...wizard,areaMode:'auto_built_up',customAreaConfig:{targetCarpetAreaSqft:1050,loadingFactorPct:28}});
  expect(req.customAreaConfig).toBeUndefined();
  expect(areaRequirements(req)?.units[0]?.targetCarpetSqFt).toBeUndefined();
});
it('shows an exact miss even when the displayed numbers round to the same square footage',()=>{
  const markup=renderToStaticMarkup(<ApartmentAreaReport report={{version:1,revision:1,issues:[],status:'BLOCKED',
    rows:[{request:areaRequirements(createArgonRequest(wizard))!.units[0]!,level:1,floorId:'1',unitId:'flat_01',
      status:'MISSED',exclusiveOutdoorMm2:0,measuredMm2:{targetCarpetSqFt:850.0150001*92903.04,targetBuiltUpSqFt:null,targetSuperBuiltUpSqFt:null},
      differencesSqFt:{targetCarpetSqFt:0.0000001}}]}}/>);
  expect(markup).toContain('BLOCKED');
  expect(markup).toContain('1.000e-7');
});

it('carries floor limits and parking preferences through a saved apartment request',()=>{
  const efficiency={maxLoadingPct:55,loadingPriority:'mandatory' as const,minimumCars:14,minimumTwoWheelers:20};
  const input = {...wizard,efficiency,parkingFactorCategory:'PUNE_PCMC_THANE' as const};
  const req = createArgonRequest(input);
  const areas = areaRequirements(req)!;
  expect(areas.efficiency).toEqual(efficiency);
  expect(req.regulatoryContext?.parkingFactorCategory).toBe(input.parkingFactorCategory);
  const restored=restoreWizardBriefFromBuilding(JSON.parse(JSON.stringify({name:'Budget',metadata:{
    generationBrief:{wizardBrief:sanitizeWizardBriefForPersistence(input),generationSeed:7,areaRequirements:areas},
  }})) as Building);
  expect(createArgonRequest(restored.brief!).efficiency).toEqual(efficiency);
  expect(createArgonRequest({...input,areaMode:'auto_built_up'}).efficiency).toBeUndefined();
});
