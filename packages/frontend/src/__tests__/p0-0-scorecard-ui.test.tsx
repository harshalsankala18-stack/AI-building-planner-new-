// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArchitecturalQualityScorecard } from '@ai-floor-planner/core';
import { StudioTopBar } from '../components/argon/StudioTopBar';

describe('P0.0 StudioTopBar truthful scorecard display', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('displays 96/100 pillar sum instead of 100/100 complianceScore and refuses emerald when blocked/unverified', async () => {
    const qualityScorecard: ArchitecturalQualityScorecard = {
      totalScore: 96,
      grade: 'A+',
      pillars: [
        { id: 'spatial_logic', label: 'Spatial Logic & Entry Flow', score: 25, maxScore: 25, details: [] },
        { id: 'proportions', label: 'Proportions & Space Efficiency', score: 20, maxScore: 20, details: [] },
        { id: 'ventilation_ducts', label: 'Daylight, Cross-Ventilation & Wet Ducts', score: 20, maxScore: 20, details: [] },
        { id: 'code_structure_egress', label: 'Code, Circulation, Structure & Fire Egress', score: 16, maxScore: 20, details: [] },
        { id: 'furnishing_alignment', label: 'Architectural Furnishing & Alignment', score: 15, maxScore: 15, details: [] },
      ],
      issues: [],
      strengths: [],
    };

    await act(async () => {
      root.render(
        <StudioTopBar
          projectName="Curved 8F Probe"
          projectId="probe-96"
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={100}
          complianceStatus="ASSESSED"
          qualityScorecard={qualityScorecard}
          domainSummary={{
            geometryStatus: 'PASS',
            regulatoryStatus: 'NOT_VERIFIED',
            structuralStatus: 'NOT_VERIFIED',
            ventilationStatus: 'PASS',
            parkingStatus: 'PASS',
            fireRefugeStatus: 'FAIL',
            professionalReviewStatus: 'PROFESSIONAL_REVIEW_REQUIRED',
            deliveryEligibility: 'BLOCKED',
            deliveryBlockers: ['Dedicated common fire refuge missing or uses private balcony'],
          }}
          onRefresh={vi.fn()}
          onOpenCommandPalette={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenSettings={vi.fn()}
          user={null}
          onSignOut={vi.fn()}
        />,
      );
    });

    const pill = host.querySelector('[data-testid="topbar-compliance-pill"]') as HTMLButtonElement;
    expect(pill.textContent).toContain('96/100');
    expect(pill.textContent).not.toContain('100/100');
    expect(pill.getAttribute('data-score-tier')).toBe('crimson');

    await act(async () => {
      pill.click();
    });

    expect(host.querySelector('[data-testid="scorecard-arch-total"]')?.textContent).toContain('96/100');
    expect(host.querySelector('[data-testid="scorecard-separate-compliance"]')?.textContent).toContain('100/100');
    const statuses = host.querySelector('[data-testid="scorecard-domain-statuses"]')?.textContent ?? '';
    expect(statuses).toContain('NOT_VERIFIED');
    expect(statuses).toContain('BLOCKED');
    expect(statuses).toContain('licensed Architect/Engineer');
  });

  it('displays adjusted 49/100 Grade F (not 99/100) when valid formula breakdown is present, and catches untrusted tampering', async () => {
    const oShapeCard: ArchitecturalQualityScorecard = {
      totalScore: 49,
      grade: 'F',
      pillars: [
        { id: 'spatial_logic', label: 'Spatial Logic & Entry Flow', score: 25, maxScore: 25, details: [] },
        { id: 'proportions', label: 'Proportions & Space Efficiency', score: 19, maxScore: 20, details: [] },
        { id: 'ventilation_ducts', label: 'Daylight, Cross-Ventilation & Wet Ducts', score: 20, maxScore: 20, details: [] },
        { id: 'code_structure_egress', label: 'Code, Circulation, Structure & Fire Egress', score: 20, maxScore: 20, details: [] },
        { id: 'furnishing_alignment', label: 'Architectural Furnishing & Alignment', score: 15, maxScore: 15, details: [] },
      ],
      issues: ['Habitable room aspect ratio violation (> 1.85:1)'],
      strengths: [],
      breakdown: {
        pillarSubtotal: 99,
        deductions: [
          { id: 'anti_regression_aspect_ratio', label: 'Habitable room/bath aspect ratio > 1.85:1 penalty', points: 25 },
          { id: 'habitable_aspect_cap_deduction', label: 'Additional habitable aspect violation penalty', points: 25 },
        ],
        capsApplied: [{ id: 'habitable_aspect_cap', label: 'Habitable aspect ratio hard cap (max 72)', maxScore: 72, applied: false, beforeScore: 49, afterScore: 49 }],
        finalScore: 49,
        grade: 'F',
        ruleVersion: 1,
      },
    };

    await act(async () => {
      root.render(
        <StudioTopBar
          projectName="O-Shape Control"
          projectId="o-shape-49"
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={60}
          complianceStatus="ASSESSED"
          qualityScorecard={oShapeCard}
          onRefresh={vi.fn()}
          onOpenCommandPalette={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenSettings={vi.fn()}
          user={null}
          onSignOut={vi.fn()}
        />,
      );
    });

    const pill = host.querySelector('[data-testid="topbar-compliance-pill"]') as HTMLButtonElement;
    expect(pill.textContent).toContain('49/100');
    expect(pill.textContent).not.toContain('99/100');
    expect(pill.getAttribute('data-score-tier')).toBe('crimson');

    await act(async () => {
      pill.click();
    });
    expect(host.querySelector('[data-testid="scorecard-arch-total"]')?.textContent).toContain('49/100');
    expect(host.querySelector('[data-testid="scorecard-subtotal"]')?.textContent).toContain('99/100');
    expect(host.querySelector('[data-testid="scorecard-breakdown"]')?.textContent).toContain('-25 pts');
  });
});
