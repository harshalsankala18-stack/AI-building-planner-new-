import { it, expect } from 'vitest';
import { hasDeferredApartmentFrame, type Building } from '../index';

it.each(['EXACT', 'AUTOMATIC', undefined])(
  'blocks synthesis for tagged empty plans with area status %s',
  (outcome) => {
    const plan = {
      metadata: { tags: ['STRUCTURAL_DESIGN_DEFERRED'], areaAssessment: { outcome } },
      floors: [{ columns: [], beams: [] }],
      beams: [],
    } as unknown as Building;
    expect(hasDeferredApartmentFrame(plan)).toBe(true);
    expect(hasDeferredApartmentFrame({ ...plan, beams: [{ id: 'selected-frame' }] } as unknown as Building)).toBe(false);
    expect(hasDeferredApartmentFrame({ ...plan, metadata: { ...plan.metadata, tags: [] } })).toBe(false);
  },
);
