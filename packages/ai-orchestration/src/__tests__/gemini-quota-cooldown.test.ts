import { expect, it, vi } from 'vitest';
import { AITaskType } from '@ai-floor-planner/core';
import { GeminiProvider } from '../providers/gemini';

it('does not retry quota failures, skips subsequent calls, and reopens after five minutes', async () => {
  const fetcher=vi.fn(async()=>new Response(JSON.stringify({error:{code:429,status:'RESOURCE_EXHAUSTED',message:'Monthly quota exhausted'}}),{status:429}));
  const sleep=vi.fn(async()=>{});
  const provider=new GeminiProvider({apiKey:'test-key',fetchImplementation:fetcher,sleepFn:sleep,retryPolicy:{maxRetries:3}});
  const request={userPrompt:'plan',systemPrompt:'architect',taskType:AITaskType.RequirementExtraction};
  let now=1000000;
  const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
  try {
    await expect(provider.complete(request)).rejects.toMatchObject({status:429});
    await expect(provider.complete(request)).rejects.toMatchObject({status:429});
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    now+=5*60000;
    await expect(provider.complete(request)).rejects.toMatchObject({status:429});
    expect(fetcher).toHaveBeenCalledTimes(2);
  } finally {clock.mockRestore();}
});
