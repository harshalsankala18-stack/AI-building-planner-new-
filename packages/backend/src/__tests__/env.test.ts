import { describe, expect, it } from 'vitest';
import { ACTIVE_GEMINI_MODEL, resolveServiceConfig } from '../env.js';

describe('backend model configuration', () => {
  it('uses Gemini 4 Hydrogen regardless of legacy model overrides', () => {
    const config = resolveServiceConfig({
      GEMINI_PRIMARY_MODEL: 'gemini-3.8-flash',
      GEMINI_MODEL: '  ',
      GEMINI_FALLBACK_MODEL: 'gemini-4-neon',
    });

    expect(config.geminiModel).toBe(ACTIVE_GEMINI_MODEL);
    expect(config.geminiModel).toBe('gemini-4-hydrogen');
    expect(config).not.toHaveProperty('geminiFallbackModel');
  });

  it('honors the explicit model override', () => {
    expect(resolveServiceConfig({ GEMINI_MODEL: ' gemini-4-neon ' }).geminiModel).toBe('gemini-4-neon');
  });
});
