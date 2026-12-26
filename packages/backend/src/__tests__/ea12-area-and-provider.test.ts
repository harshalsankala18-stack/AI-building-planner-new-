import { expect, it, vi } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AITaskType } from '@ai-floor-planner/core';
import { GeminiProvider } from '@ai-floor-planner/ai-orchestration';
import { handleProjectGeneration } from '../api/generation-routes';
import { handleStageXAiRoutes } from '../api/stage-x-ai-routes';
import { resolveServiceConfig } from '../env';

const config = resolveServiceConfig({ GEMINI_API_KEY: 'offline-only' });
const inputs = {
  plotWidthMm: 30480, plotDepthMm: 30480, setbacksMm: { left:3048, right:3048, front:3048, rear:3048 },
  numTypicalFloors: 4, flatsPerFloor: 2, areaMode: 'specified_unit_areas', areaContractVersion: 1,
  units: [1,2].map((unitIndex) => ({ unitIndex, bhkType: '2BHK', hasUtilityBalcony:true, targetCarpetSqFt:850,
    targetBuiltUpSqFt:1000, targetSuperBuiltUpSqFt:unitIndex === 1 ? 1250 : 1400 })),
};

it('stops impossible area requests before provider selection or generation', async () => {
  const fetcher = vi.fn(async () => new Response('unreachable'));
  const gemini = new GeminiProvider({apiKey:config.geminiApiKey, fetchImplementation:fetcher});
  const model = vi.spyOn(gemini, 'getModelInfo');
  const result = await handleProjectGeneration({config:inputs},{gemini});
  expect(result).toMatchObject({status:422,json:{areaFeasibility:{status:'INFEASIBLE'},
    error:{code:'AREA_LOADING_CONFLICT',areaIds:['flat_01','flat_02']}}});
  expect(result.json).not.toHaveProperty('building');
  expect(result.json).not.toHaveProperty('diagnosticCandidate');
  const huge = {...inputs,units:inputs.units.map(unit => ({...unit,targetSuperBuiltUpSqFt:3300}))};
  expect(await handleProjectGeneration({config:huge},{gemini})).toMatchObject({
    status:422,json:{error:{code:'AREA_EXCEEDS_ENVELOPE',availableMm2:24384 ** 2}},
  });
  expect(await handleProjectGeneration({config:{...inputs,setbacksMm:{left:null}}},{gemini}))
    .toMatchObject({status:400,json:{error:{code:'INVALID_AREA_INPUT'}}});
  expect(model).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

it('never infers text or image generation from metadata or a key, even on the legacy probe URL', async () => {
  let status = 403;
  const fetcher = vi.fn(async () => new Response(status === 403 ? 'denied' :
    JSON.stringify({candidates:[{content:{parts:[{text:'OK'}]}}]}),{status}));
  const gemini = new GeminiProvider({apiKey:config.geminiApiKey, model:config.geminiModel,
    fetchImplementation:fetcher, retryPolicy:{maxRetries:0}});
  const read = async (path: string) => {
    let data: unknown;
    await handleStageXAiRoutes({method:'GET'} as IncomingMessage, {} as ServerResponse, new URL(path,'http://localhost'),
      async () => '', (_res, _status, payload) => {data = payload;}, {gemini,config});
    expect(JSON.stringify(data)).not.toContain(config.geminiApiKey);
    return data;
  };
  const task = {userPrompt:'unit test',systemPrompt:'test',taskType:AITaskType.RequirementExtraction};
  const network = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'));
  try {
    expect(await read('/api/ai/status?probe=1')).toMatchObject({configured:true,liveVerified:false,textStatus:'NOT_VERIFIED'});
    await expect(gemini.complete(task)).rejects.toThrow();
    expect(await read('/api/v1/ai/status')).toMatchObject({liveVerified:false,textStatus:'AUTH_FAILED'});
    status = 200;
    await gemini.complete(task);
    expect(await read('/api/ai/status')).toMatchObject({liveVerified:true,textStatus:'REACHABLE',imageStatus:'NOT_VERIFIED'});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(network).not.toHaveBeenCalled();
  } finally { network.mockRestore(); }
});
