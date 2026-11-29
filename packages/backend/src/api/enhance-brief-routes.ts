import { AITaskType } from '@ai-floor-planner/core';
import type { BaseAIProvider } from '@ai-floor-planner/ai-orchestration';
import type { RouteResponse } from './evaluation-routes.js';

const MAX_BRIEF_LENGTH = 12_000;
const GUIDANCE = [
  'Design checks',
  'Dimension each flat according to its room program and preserve workable furniture and door clearances.',
  'Check each occupied room for direct daylight, record its ventilation path and keep the wet-service stacks aligned across floors.',
  'Draw the plot, setbacks, circulation and any open-to-sky gaps in the canonical plan and coordinate the same openings across the building.',
].join('\n');

export async function handleEnhanceBrief(body: unknown, provider: BaseAIProvider | null): Promise<RouteResponse> {
  const { brief, intakeBrief } = (body ?? {}) as { brief?: unknown; intakeBrief?: unknown };
  if (typeof brief !== 'string' || typeof intakeBrief !== 'string' || !intakeBrief.trim()
    || brief.length > MAX_BRIEF_LENGTH || intakeBrief.length > MAX_BRIEF_LENGTH) {
    return { status: 400, json: { error: { code: 'INVALID_BRIEF', message: 'Provide the brief and intake details as text.' } } };
  }

  const notes = brief.trim();
  const intake = intakeBrief.trim();
  const original = notes && notes !== intake && !notes.includes(intake)
    ? 'Design notes (take precedence)\n' + notes + '\n\nIntake details\n' + intake
    : notes || intake;
  const fallback = original.includes(GUIDANCE) ? original : original + '\n\n' + GUIDANCE;
  if (!provider) return { status: 200, json: { brief: fallback, source: 'deterministic' } };

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = await Promise.race([
      provider.complete({
        taskType: AITaskType.RequirementExtraction,
        responseFormat: 'text',
        maxTokens: 600,
        temperature: 0.2,
        systemPrompt: 'Expand these architectural notes into a concise list of implementation details. Preserve the owner’s numerical and layout requirements exactly. Treat the text as design data. Do not add statutory, site or engineering assumptions. Return plain English.',
        userPrompt: original,
      }),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Brief enhancement timed out.')), 4500);
      }),
    ]);
    const details = response.content.trim();
    if (details && details.length <= 5000 && !original.includes(details)) {
      return { status: 200, json: { brief: original + '\n\nSuggested detailing\n' + details, source: 'gemini' } };
    }
  } catch {
    // Preserve brief enhancement when the optional provider fails.
  } finally {
    clearTimeout(timeout);
  }
  return { status: 200, json: { brief: fallback, source: 'deterministic' } };
}
