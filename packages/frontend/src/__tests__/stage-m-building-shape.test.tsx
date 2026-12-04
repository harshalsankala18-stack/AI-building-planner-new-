// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  mapBuildingShapeToMassingShape,
  type BuildingMassingShape,
  type BuildingShape,
} from '@ai-floor-planner/core';
import { ProjectSetupWizard } from '../components/argon/ProjectSetupWizard';
import { BUILDING_SHAPE_OPTIONS } from '../components/argon/wizard/BuildingShapeSelector';
import {
  ARCHITECTURAL_CLAUSES,
  BUILDING_SHAPE_BRIEF_LINES,
  composeArchitecturalBriefFromWizard,
} from '../services/architectural-brief';
import { createArgonRequest } from '../services/argon-request';
import { studioStoreActions } from '../stores/useStudioStore';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALL_SHAPES: ReadonlyArray<{
  shape: BuildingShape;
  massing: BuildingMassingShape;
  label: string;
  promptSnippet: string;
}> = [
  { shape: 'rectangular', massing: 'COMPACT_DOUBLE_LOADED', label: 'Compact Block', promptSnippet: 'Compact Block' },
  { shape: 'cruciform_plus', massing: 'CRUCIFORM_PLUS', label: '+ Cruciform', promptSnippet: '+ Cruciform' },
  { shape: 'h_shape', massing: 'H_SHAPE_WING', label: 'H-Shape', promptSnippet: 'H-Shape twin residential wings' },
  { shape: 't_shape', massing: 'T_SHAPE_WING', label: 'T-Shape', promptSnippet: 'T-Shape frontage bar' },
  { shape: 'u_shape', massing: 'U_SHAPE_COURTYARD', label: 'U-Shape', promptSnippet: 'U-Shape courtyard perimeter' },
  { shape: 'l_shape', massing: 'L_SHAPE_CORNER', label: 'L-Shape', promptSnippet: 'L-Shape corner pavilion' },
  { shape: 'curved_arc', massing: 'CURVED_ARC', label: 'Curved / Arc', promptSnippet: 'Curved / Arc swept crescent' },
];

describe('STAGE M Track 2: Building Shape Selector, Brief Sync & Request Payload', () => {
  const roots: Array<{ root: Root; host: HTMLElement }> = [];

  beforeEach(() => {
    if (typeof localStorage !== 'undefined' && typeof localStorage.clear === 'function') {
      localStorage.clear();
    }
    studioStoreActions.resetIntakeWizard();
  });

  afterEach(async () => {
    while (roots.length) {
      const entry = roots.pop()!;
      await act(async () => {
        entry.root.unmount();
      });
      entry.host.remove();
    }
  });

  function mountWizard() {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push({ root, host });
    return { host, root };
  }

  it('renders all 7 building shape options in Step 1 and updates buildingShape + Step 4 prompt live on click', async () => {
    const { host, root } = mountWizard();
    await act(async () => {
      root.render(<ProjectSetupWizard onGenerate={() => {}} />);
    });

    expect(BUILDING_SHAPE_OPTIONS).toHaveLength(13);

    // Default active shape is rectangular
    const defaultBtn = host.querySelector<HTMLButtonElement>('[data-testid="shape-option-rectangular"]');
    expect(defaultBtn).not.toBeNull();
    expect(defaultBtn?.getAttribute('aria-pressed')).toBe('true');

    for (const entry of ALL_SHAPES) {
      // Ensure we are on Step 1
      await act(async () => {
        studioStoreActions.setStep(1);
      });

      const btn = host.querySelector<HTMLButtonElement>(`[data-testid="shape-option-${entry.shape}"]`);
      expect(btn).not.toBeNull();
      expect(btn?.textContent).toContain(entry.label);

      await act(async () => {
        btn!.click();
      });

      expect(btn?.getAttribute('aria-pressed')).toBe('true');
      for (const other of ALL_SHAPES) {
        if (other.shape !== entry.shape) {
          const otherBtn = host.querySelector<HTMLButtonElement>(`[data-testid="shape-option-${other.shape}"]`);
          expect(otherBtn?.getAttribute('aria-pressed')).toBe('false');
        }
      }

      expect(studioStoreActions.getProjectSetupWizardData().buildingShape).toBe(entry.shape);

      // Navigate to Step 4 and verify live dynamic prompt contains the selected shape
      await act(async () => {
        studioStoreActions.setStep(4);
      });

      const textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="architectural-prompt"]');
      expect(textarea).not.toBeNull();
      expect(textarea?.value).toContain(BUILDING_SHAPE_BRIEF_LINES[entry.shape]);
      expect(textarea?.value).toContain(entry.promptSnippet);
    }
  });

  it('updates Step 4 prompt immediately when switching shapes and supports Sync from Steps 1–3', async () => {
    const { host, root } = mountWizard();
    await act(async () => {
      root.render(<ProjectSetupWizard onGenerate={() => {}} />);
    });

    // Click H-Shape in Step 1
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="shape-option-h_shape"]')!.click();
      studioStoreActions.setStep(4);
    });

    let textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="architectural-prompt"]')!;
    expect(textarea.value).toContain('H-Shape twin residential wings');

    // Simulate user adding custom note in Step 4
    await act(async () => {
      studioStoreActions.updateWizard({
        aiPrompt: `${textarea.value}\n\nCustom Design Notes:\nAdd double-height entrance lobby.`,
      });
    });

    // Switch to Curved / Arc in Step 1 -> custom note stays while massing updates, and Sync resets cleanly
    await act(async () => {
      studioStoreActions.setStep(1);
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="shape-option-curved_arc"]')!.click();
      studioStoreActions.setStep(4);
    });

    textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="architectural-prompt"]')!;
    expect(textarea.value).toContain('Curved / Arc swept crescent');
    expect(textarea.value).toContain('Add double-height entrance lobby.');

    const syncBtn = host.querySelector<HTMLButtonElement>('[data-testid="sync-prompt-from-steps-btn"]');
    expect(syncBtn).not.toBeNull();
    await act(async () => {
      syncBtn!.click();
    });

    expect(textarea.value).toContain('Curved / Arc swept crescent');
    expect(textarea.value).not.toContain('Add double-height entrance lobby.');
  });

  it('syncs gracefully with the + Shape Cruciform chip in Step 4 without contradictions', async () => {
    const { host, root } = mountWizard();
    await act(async () => {
      root.render(<ProjectSetupWizard onGenerate={() => {}} />);
      studioStoreActions.setStep(4);
    });

    const findCruciformChip = () =>
      [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('+ Shape Cruciform'),
      );

    // Initially rectangular -> chip is off and brief has no cruciform contradiction
    let chip = findCruciformChip();
    expect(chip).toBeDefined();
    expect(chip?.getAttribute('aria-pressed')).toBe('false');
    expect(studioStoreActions.getProjectSetupWizardData().aiPrompt).not.toContain(ARCHITECTURAL_CLAUSES[0][1]);

    // Toggle chip ON -> buildingShape switches to cruciform_plus without duplicating clause
    await act(async () => {
      chip!.click();
    });
    chip = findCruciformChip();
    expect(chip?.getAttribute('aria-pressed')).toBe('true');
    expect(studioStoreActions.getProjectSetupWizardData().buildingShape).toBe('cruciform_plus');
    const promptAfterOn = studioStoreActions.getProjectSetupWizardData().aiPrompt;
    expect(promptAfterOn.split(ARCHITECTURAL_CLAUSES[0][1]).length - 1).toBe(1);

    // Switch to H-Shape -> chip turns OFF and cruciform clause is cleanly removed
    await act(async () => {
      studioStoreActions.setBuildingShape('h_shape');
    });
    chip = findCruciformChip();
    expect(chip?.getAttribute('aria-pressed')).toBe('false');
    expect(studioStoreActions.getProjectSetupWizardData().aiPrompt).not.toContain(ARCHITECTURAL_CLAUSES[0][1]);
    expect(studioStoreActions.getProjectSetupWizardData().aiPrompt).toContain('H-Shape twin residential wings');
  });

  it('serializes buildingShape and buildingMassingShape in createArgonRequest for all 7 shapes and resets cleanly', () => {
    for (const entry of ALL_SHAPES) {
      studioStoreActions.setBuildingShape(entry.shape);
      const data = studioStoreActions.getProjectSetupWizardData();
      const request = createArgonRequest(data);

      expect(request.buildingShape).toBe(entry.shape);
      expect(request.buildingMassingShape).toBe(entry.massing);
      expect(request.buildingMassingShape).toBe(mapBuildingShapeToMassingShape(entry.shape));
    }

    // Default fallback when omitted
    const omittedShapeData = {
      ...studioStoreActions.getProjectSetupWizardData(),
      buildingShape: undefined,
    };
    const defaultRequest = createArgonRequest(omittedShapeData);
    expect(defaultRequest.buildingShape).toBe('rectangular');
    expect(defaultRequest.buildingMassingShape).toBe('COMPACT_DOUBLE_LOADED');

    // Fresh reset returns buildingShape to rectangular
    studioStoreActions.setBuildingShape('u_shape');
    studioStoreActions.resetIntakeWizard();
    const resetData = studioStoreActions.getProjectSetupWizardData();
    expect(resetData.buildingShape).toBe('rectangular');
    expect(composeArchitecturalBriefFromWizard({
      ...resetData,
      flatsPerFloor: 4,
      buildingShape: 'u_shape',
      bhkCounts: { '1BHK': 0, '2BHK': 2, '3BHK': 2, '4BHK': 0 },
      bhkCarpetAreas: { '1BHK': 550, '2BHK': 850, '3BHK': 1250, '4BHK': 1800 },
      includeWindowChajjas: true,
      staggeredBalconies: false,
    })).toContain('U-Shape courtyard perimeter');
  });
});
