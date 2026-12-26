import { expect, it } from 'vitest';
import type { Building, UDCPRComplianceReport } from '@ai-floor-planner/core';
import { evaluateUDCPRCompliance, isUDCPRReportCurrent } from '@ai-floor-planner/planning-engine';
import { handleProjectGeneration } from '../api/generation-routes';

it.each(['auto_built_up','specified_unit_areas'])('returns rules for the final %s model', async areaMode=>{
  const measured = areaMode==='specified_unit_areas';
  const config = {
    projectName:'Report revision', buildingShape:'o_shape_donut', jurisdiction:'generic_maharashtra',
    plotWidthMm:48000, plotDepthMm:54000, roadWidthMm:12000, roadAccessSides:['north'],
    setbacksMm:{front:3000,rear:2000,left:2000,right:2000}, lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',
    verticalStackType:'STILT_PLUS_N', parkingMode:'STILT_ONLY', numTypicalFloors:4, flatsPerFloor:4,
    areaMode, includeSeparateDining:false, includeStudyRoom:false, balconyGeometry:'straight',
    interFlatOtsMode:'compact_ots', flatOrientationMode:'opposite_mirror',
    ...(measured?{areaContractVersion:1,structuralLayoutMode:'DEFERRED',stiltHeightMm:3150}:{}),
    units:[850,850,1250,1250].map((targetCarpetSqFt,i)=>({
      unitIndex:i+1, bhkType:i<2?'2BHK':'3BHK', hasUtilityBalcony:true, targetCarpetSqFt,
      ...(measured?{areaId:'unit-'+(i+1)}:{}),
    })),
  };
  const response=await handleProjectGeneration({config,seed:1},{gemini:null});
  expect(response.status).toBe(200);
  const {building,udcprReport,regulatoryStatus}=response.json as {
    building:Building; udcprReport:UDCPRComplianceReport; regulatoryStatus:string;
  };
  expect(isUDCPRReportCurrent(udcprReport,building)).toBe(true);
  const checked=evaluateUDCPRCompliance(building);
  expect(regulatoryStatus).toBe(checked.status);
  expect(udcprReport.rulesChecked).toEqual(checked.rulesChecked);
  if (measured) expect(building.metadata.areaAssessment?.outcome).toBe('EXACT');
},30000);
