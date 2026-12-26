// Run explicitly from the repository root with node --env-file=.env scripts/verify-gemini.mjs.
// One bounded provider request. No server endpoint, user data, stored results or retries.
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../packages/core/src/types/ai.ts', import.meta.url), 'utf8');
const model = process.env.GEMINI_MODEL?.trim() || /DEFAULT_GEMINI_MODEL = '([^']+)'/.exec(source)?.[1];
const key = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
if (!key || !model) throw new Error('Missing Gemini key or model.');
const start = Date.now();
try {
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with just the word OK.' }] }],
      // Thinking tokens share this budget. A 32-token cap can end a valid
      // request before the model gets to the two-character response.
      generationConfig: { maxOutputTokens: 512 } }),
  });
  const body = await response.json();
  const verified = response.ok && body.candidates?.[0]?.content?.parts?.some(part => part.text?.trim() === 'OK');
  const message = String(body.error?.message ?? '');
  const reason = body.candidates?.[0]?.finishReason === 'MAX_TOKENS' ? 'OUTPUT_TRUNCATED'
    : /leaked|reported as compromised/i.test(message) ? 'KEY_REPORTED_LEAKED'
    : /suspended|disabled/i.test(message) ? 'ACCESS_DISABLED'
    : /verif(y|ication)/i.test(message) ? 'VERIFICATION_REQUIRED'
    : /bill|payment/i.test(message) ? 'BILLING'
    : /restriction|refer(r)?er/i.test(message) ? 'KEY_RESTRICTIONS'
    : /permission|access/i.test(message) ? 'PERMISSION_DENIED' : 'UNVERIFIED';
  console.log({ model, http: response.status, result: verified ? 'VERIFIED' : reason, ms: Date.now() - start });
  if (!verified) process.exitCode = 1;
} catch (error) {
  console.error(error.cause?.code ?? error.name);
  process.exitCode = 1;
}
