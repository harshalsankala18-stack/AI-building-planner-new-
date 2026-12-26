import type { GeminiProvider } from '@ai-floor-planner/ai-orchestration';

/** Only successful completions on the active model can verify text generation.
 * A metadata GET or a configured key is insufficient. Polling must never spend tokens.
 */
export function textGenerationEvidence(provider: GeminiProvider | undefined, model: string) {
  const probe = provider?.getGenerationHealth();
  const current = probe?.model === model ? probe : undefined;
  const status = current && (current.status !== 'REACHABLE' || Date.now() - current.checkedAt < 300_000)
    ? current.status : 'NOT_VERIFIED';
  return {
    status,
    reachable: status === 'REACHABLE',
    checkedAt: current && new Date(current.checkedAt).toISOString(),
    lastSuccessAt: current?.lastSuccessAt ? new Date(current.lastSuccessAt).toISOString() : undefined,
  };
}
