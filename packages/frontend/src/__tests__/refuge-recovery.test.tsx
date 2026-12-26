// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Building, MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import { VerifiedFixRecoveryPanel } from '../components/argon/VerifiedFixRecoveryPanel';

it('groups refuge issues, prevents unchanged searches and clears stale options on lock change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const errors = ['floor_refuge_07::door_refuge_7', 'floor_refuge_14::door_refuge_14'];
  const diagnostic = { metadata: { heightAudit: { errors } } } as unknown as Building;
  const requestConfig = { balconyGeometry: 'curved_arc' } as MultiSheetApartmentConfig;
  const fetchFixes = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    status: 'NO_VERIFIED_FIX_FOUND', searchedCandidates: 3, duplicateTopologiesSkipped: 3,
    elapsedMs: 1000, alternatives: [], stopReason: 'UNCHANGED_RESULT',
  }) });
  vi.stubGlobal('fetch', fetchFixes);
  try {
    await act(async () => root.render(<VerifiedFixRecoveryPanel diagnostic={diagnostic}
      context={{ requestConfig }} onApplyAlternative={vi.fn()} />));
    expect(host.textContent).toContain('floors 7, 14');
    expect(host.querySelectorAll('li')).toHaveLength(1);
    const find = host.querySelector<HTMLButtonElement>('[data-testid=find-verified-fixes-btn]')!;
    await act(async () => find.click());
    expect(find.disabled).toBe(true);
    expect(host.textContent).not.toContain('UNCHANGED_RESULT');
    const box = (label: string) => [...host.querySelectorAll('label')]
      .find(item => item.textContent?.includes(label))!.querySelector('input')!;
    expect(box('Area targets').disabled).toBe(true);
    await act(async () => box('Balcony geometry').click());
    expect(find.disabled).toBe(false);
    expect(host.querySelector('[data-testid=verified-fixes-results]')).toBeNull();
    await act(async () => box('Balcony geometry').click());
    expect(find.disabled).toBe(true);
    expect(fetchFixes).toHaveBeenCalledTimes(1);
    await act(async () => box('Balcony geometry').click());
    await act(async () => find.click());
    expect(JSON.parse(fetchFixes.mock.calls[1]![1].body).locks).toMatchObject({
      allowSeedRetry: false, allowOrientationVariants: false, lockBalconyGeometry: false, lockExactAreas: true,
    });
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
