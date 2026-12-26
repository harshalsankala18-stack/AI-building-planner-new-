import { describe, expect, it, vi } from 'vitest';
import { AITaskType, Direction } from '@ai-floor-planner/core';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { handleProjectGeneration } from '../api/generation-routes.js';
import { resolveServiceConfig } from '../env.js';
import { checkProviderHealth } from '../server.js';

const config = resolveServiceConfig({ GEMINI_API_KEY: 'synthetic-only' });
const request = { userPrompt: 'test', systemPrompt: 'test', taskType: AITaskType.RequirementExtraction };
describe('provider evidence', () => {
  it.each([[401,'AUTH_FAILED'],[403,'AUTH_FAILED'],[404,'MODEL_UNAVAILABLE'],[429,'QUOTA_EXCEEDED'],[503,'TEMPORARILY_UNAVAILABLE']] as const)(
    'reports HTTP %i without leaking payloads or charging on polls', async (status, reason) => {
      const fetcher = vi.fn(async () => new Response(JSON.stringify({error: { code: status, message:'quota synthetic-only' }}), {status}));
      const gemini = new GeminiProvider({ apiKey:config.geminiApiKey, fetchImplementation:fetcher, retryPolicy:{maxRetries:0} });
      expect((await checkProviderHealth(config,{gemini})).gemini.status).toBe('NOT_VERIFIED');
      expect(fetcher).not.toHaveBeenCalled();
      await expect(gemini.complete(request)).rejects.toThrow();
      const health = await checkProviderHealth(config,{gemini});
      expect(health.gemini).toMatchObject({status:reason, configured:true, reachable:false});
      expect(health.effectivePlanGeneration).toBe('deterministic');
      expect(JSON.stringify(health)).not.toContain(config.geminiApiKey);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  it('classifies network and timeout failures independently', async () => {
    for (const [message, expected] of [['fetch failed','NETWORK_ERROR'],['request timed out','TIMEOUT']]) {
      const gemini = new GeminiProvider({apiKey:config.geminiApiKey, retryPolicy:{maxRetries:0},
        fetchImplementation: async () => { throw new Error(message); }});
      await expect(gemini.complete(request)).rejects.toThrow();
      expect((await checkProviderHealth(config,{gemini})).gemini.status).toBe(expected);
    }
  });
  it('recovers on success and expires old evidence', async () => {
    let fail = true;
    const gemini = new GeminiProvider({apiKey:config.geminiApiKey, fetchImplementation: async () =>
      fail ? new Response('denied',{status:403}) : new Response(JSON.stringify({ candidates:[{content:{parts:[{text:'OK'}]}}] })) });
    await expect(gemini.complete(request)).rejects.toThrow();
    fail = false;
    await gemini.complete(request);
    const health = await checkProviderHealth(config,{gemini});
    expect(health.gemini.status).toBe('REACHABLE');
    expect(health.effectivePlanGeneration).toBe('hybrid-gemini');
    const clock = vi.spyOn(Date,'now').mockReturnValue(Date.now() + 301000);
    try { expect((await checkProviderHealth(config,{gemini})).gemini.status).toBe('NOT_VERIFIED'); }
    finally { clock.mockRestore(); }
  });
});

function mixed(targets = [850,900,1250,1600]) {
  return {projectName:'M13 synthetic', plotWidthMm:48000,plotDepthMm:54000,roadWidthMm:12000,
    roadAccessSides:[Direction.North],setbacksMm:{front:3000,rear:2000,left:2000,right:2000},
    buildingShape:'rectangular', lotAllotmentMode:'STATUTORY_SETBACK_100_PERCENT',
    jurisdiction:'generic_maharashtra',verticalStackType:'STILT_PLUS_N',parkingMode:'STILT_ONLY',
    flatsPerFloor:4,numTypicalFloors:4,areaContractVersion:1,areaMode:'specified_unit_areas',
    includeSeparateDining:false,interFlatOtsMode:'compact_ots',flatOrientationMode:'opposite_mirror',balconyGeometry:'straight',
    units:targets.map((targetCarpetSqFt,i)=>({bhkType:['2BHK','2BHK','3BHK','4BHK'][i],hasUtilityBalcony:true,unitIndex:i+1,targetCarpetSqFt}))};
}
const run = async (data: unknown) => handleProjectGeneration({config:data, seed:1},{gemini:null});
describe('area boundary',()=>{
  it.each([{areaMode:'unknown'}, {areaMode:null}, {areaContractVersion:2},{units:[]},
    {areaTargetScope:'GROSS_FLOOR_AREA'}, {targetAreaSqFt:2}])('rejects ambiguous inputs %o',async patch=>{
    const result=await run({...mixed(),...patch});
    expect(result.status).toBe(400);
    expect(result.json).toMatchObject({error:{code:'INVALID_AREA_INPUT'}});
  });
  it('prevents contradictory areas and duplicate IDs',async()=>{
    const input = mixed();
    for (const patch of [{areaId:'duplicate'}, {targetBuiltUpSqFt:500}, {priority:'skip'}, {targetCarpetSqFt:null}]) {
      const result = await run({...input,units:input.units.map(unit=>({...unit,...patch}))});
      expect(result.status).toBe(400);
    }
  });
  it('rejects a mathematical impossibility before synthesis',async()=>{
    expect((await run(mixed([50000,900,1250,1600]))).json).toMatchObject({error:{code:'AREA_EXCEEDS_PLOT'}});
  });
  it('retains identities across a target swap and never publishes the near miss',async()=>{
    const reports=[];
    for(const input of [mixed(),mixed([900,850,1250,1600])]){
      // Both original mixes now have exact solutions. Keep exercising the
      // rejection path with an explicit, unmet built-up target on unit one.
      const result=await run({...input,units:input.units.map((u,i)=>i ? u : {...u,targetBuiltUpSqFt:1100})});
      expect(result.status).toBe(422);
      expect(result.json).not.toHaveProperty('building');
      const body=result.json as {diagnosticCandidate:import('@ai-floor-planner/core').Building};
      const {areaAssessment:report,generationBrief,reraAreaStatement}=body.diagnosticCandidate.metadata;
      expect(report?.status).toBe('BLOCKED');
      expect(report?.rows).toHaveLength(16);
      expect(generationBrief?.areaRequirements?.units.map(u=>u.targetCarpetSqFt)).toEqual(input.units.map(u=>u.targetCarpetSqFt));
      expect(reraAreaStatement?.flats[0]?.reraCarpetSqft).toBe(report!.rows[0]!.measuredMm2.targetCarpetSqFt! / 92903.04);
      reports.push(report!);
    }
    expect(reports[0]!.rows[0]!.measuredMm2.targetCarpetSqFt).not.toBe(reports[1]!.rows[0]!.measuredMm2.targetCarpetSqFt);
  },90000);
});
