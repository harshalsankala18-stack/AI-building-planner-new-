// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { StiltComparison } from '../components/structural/StiltComparison';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

it('shows a separate vertical trial without promoting it, and clears it on revision change', async () => {
  const el = document.createElement('div');
  const root = createRoot(el);
  const compare = async () => new Response(JSON.stringify({
    sourceRevisionHash: 'first', status: 'BLOCKED',
    verticalReview: {
      before: { stairIssues: ['east', 'west'], blockedStackCrossings: 20, stackCrossings: 20 },
      after: { stairIssues: [], blockedStackCrossings: 0, stackCrossings: 20, liftBeamContacts: 10 },
      exactFlats: 8, issues: ['Roof access requires review.'],
    },
  }));
  const render = (key: string) => act(async () => root.render(
    <StiltComparison revision={key} sourceHash={key} compare={compare} />,
  ));
  try {
    await render('first');
    await act(async () => el.querySelector('button')!.click());
    const summary = el.querySelector('[data-testid="vertical-review"]')!;
    expect(summary.textContent).toContain('Stair issues 2 → 0');
    expect(summary.textContent).toContain('20 → 0 of 20');
    expect(summary.textContent).toContain('Roof access requires review');
    expect(summary.textContent).toContain('Delivery remains blocked');
    expect(summary.querySelector('button')).toBeNull();
    await render('second');
    expect(el.querySelector('[data-testid="vertical-review"]')).toBeNull();
    await act(async () => el.querySelector('button')!.click());
    expect(el.textContent).toContain('different revision');
    expect(el.querySelector('[data-testid="vertical-review"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('requires opt-ins, reports a blocked comparison and drops stale results',async()=>{
  const el=document.createElement('div');
  const root=createRoot(el);
  const compare=vi.fn(async (_grades:boolean,_heights:boolean,_signal:AbortSignal,_windows:boolean)=>
    new Response(JSON.stringify({status:'BLOCKED',issues:['Opening heads conflict with beams.']})));
  const render=(revision:string)=>act(async()=>root.render(<StiltComparison revision={revision} compare={compare}/>));
  try {
    await render('7');
    await act(async()=>el.querySelector('button')!.click());
    expect(compare.mock.calls[0]!.slice(0,2)).toEqual([false,false]);
    expect(compare.mock.calls[0]![3]).toBe(false);
    expect(el.textContent).toContain('Opening heads conflict');
    for(const input of el.querySelectorAll('input')) await act(async()=>input.click());
    expect(el.textContent).not.toContain('Opening heads conflict');
    await act(async()=>el.querySelector('button')!.click());
    expect(compare.mock.calls[1]!.slice(0,2)).toEqual([true,true]);
    expect(compare.mock.calls[1]![3]).toBe(true);
    await render('8');
    expect(compare.mock.calls[1]![2].aborted).toBe(true);
    expect([...el.querySelectorAll('input')].every(i=>!i.checked)).toBe(true);
    expect(el.textContent).not.toContain('Opening heads conflict');
  } finally {
    await act(async()=>root.unmount());
  }
});
