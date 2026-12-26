// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalBuildingHash, Direction, createBuilding, type Building } from '@ai-floor-planner/core';
import { ProjectHubPage } from '../pages/ProjectHubPage';
import { StudioTopBar } from '../components/argon/StudioTopBar';
import { BimMepWorkspace } from '../components/bim/BimMepWorkspace';
import { StructuralAnalysisWorkspace } from '../components/structural/StructuralAnalysisWorkspace';

vi.mock('../components/structural/Structural3DRebarViewer', () => ({
  Structural3DRebarViewer: () => <div data-testid="mock-3d-rebar-viewer" />,
}));

vi.mock('../components/bim/Bim3DCoordinationViewer', () => ({
  Bim3DCoordinationViewer: () => <div data-testid="mock-bim-3d-viewer" />,
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeTestBuilding(projectId: string, name: string): Building {
  return createBuilding({
    projectId,
    name,
    site: { plotWidth: 18_000, plotDepth: 16_000, roadFacing: Direction.South },
    floors: [
      {
        buildingId: projectId,
        level: 0,
        floorHeight: 3000,
        name: 'Ground Stilt',
        floorUse: 'STILT_PARKING',
        boundary: { points: [{ x: 0, y: 0 }, { x: 14_000, y: 0 }, { x: 14_000, y: 12_000 }, { x: 0, y: 12_000 }] },
      },
      {
        buildingId: projectId,
        level: 1,
        floorHeight: 3000,
        name: 'Typical 1',
        floorUse: 'RESIDENTIAL',
        boundary: { points: [{ x: 0, y: 0 }, { x: 14_000, y: 0 }, { x: 14_000, y: 12_000 }, { x: 0, y: 12_000 }] },
      },
    ],
  });
}

describe('Phase 1 — Unambiguous Failure & Loading State UI Truthfulness', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('ProjectHubPage displays loading state while /api/projects is pending instead of flashing "No projects found"', async () => {
    let resolveFetch!: (val: unknown) => void;
    const pendingFetch = new Promise((res) => {
      resolveFetch = res;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('/api/capabilities')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ capabilities: { windowsCadRunner: 'unavailable' } }),
          });
        }
        return pendingFetch;
      }),
    );

    await act(async () => {
      root.render(
        <ProjectHubPage
          onOpenProject={vi.fn()}
          onNewProject={vi.fn()}
          onSignOut={vi.fn()}
        />,
      );
    });

    expect(host.querySelector('[data-testid="hub-loading-state"]')?.textContent).toContain('Loading projects');
    expect(host.textContent).not.toContain('No projects found');

    await act(async () => {
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({ projects: [] }),
      });
      await new Promise((r) => setTimeout(r, 20));
    });
  });

  it('StudioTopBar renders Loading... instead of flashing 94/100 while identity is loading', async () => {
    await act(async () => {
      root.render(
        <StudioTopBar
          projectName="Loading disp-41d0ff02..."
          projectId="disp-41d0ff02"
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={null}
          complianceStatus="UNASSESSED"
          isLoadingProject={true}
          onRefresh={vi.fn()}
          onOpenCommandPalette={vi.fn()}
          onOpenNotifications={vi.fn()}
          onOpenSettings={vi.fn()}
          user={null}
          onSignOut={vi.fn()}
        />,
      );
    });

    const pill = host.querySelector('[data-testid="topbar-compliance-pill"]');
    expect(pill?.textContent).toContain('Loading...');
    expect(pill?.textContent).not.toContain('94/100');
  });

  it('StructuralAnalysisWorkspace shows Calculating... while pending and FAILED + Connectivity FAIL when disconnected (94/100 Grade F)', async () => {
    const bld = makeTestBuilding('struct-fail-p1', 'Structural Failure Probe');
    let resolveFetch!: (val: unknown) => void;
    const pendingFetch = new Promise((res) => {
      resolveFetch = res;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('/api/capabilities')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ capabilities: { windowsCadRunner: 'unavailable' } }),
          });
        }
        return pendingFetch;
      }),
    );

    await act(async () => {
      root.render(<StructuralAnalysisWorkspace projectId={bld.projectId} building={bld} />);
    });

    const pendingBadge = host.querySelector('[data-testid="structural-rating-badge"]');
    expect(pendingBadge?.textContent).toContain('Calculating...');
    expect(pendingBadge?.textContent).not.toContain('94/100');

    await act(async () => {
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({
          revision: 1,
          designStatus: 'PRELIMINARY_CODE_CHECKED',
          overallStatus: 'FAIL',
          designCode: 'IS_456_2000',
          seismicZone: 'III',
          soilType: 'II',
          concreteGrade: 'M40',
          steelGrade: 'Fe500',
          concreteM3: 112.5,
          steelMt: 11.4,
          maxDriftRatio: 0.0014,
          maxDcRatio: 0.42,
          connectivityAudit: {
            connected: false,
            status: 'FAIL',
            affectedFloors: [0],
            unresolvedLoadPath: 'Floor 0 Stilt disconnected components [36, 2, 1, 1, 1]; isolated C34.',
            floors: [
              {
                floorIndex: 0,
                storyName: 'Ground Stilt',
                floorUse: 'STILT_PARKING',
                framingStatus: 'DISCONNECTED',
                columnCount: 41,
                beamCount: 42,
                componentCount: 5,
                componentSizes: [36, 2, 1, 1, 1],
                isolatedColumns: ['C34'],
                connected: false,
              },
            ],
          },
          structuralRating: {
            totalScore: 94,
            grade: 'F',
            vetoPassed: false,
            connectivityPassed: false,
            readinessStatus: 'FAILED',
            vetoFailureCount: 0,
            pillars: [
              { key: 'arch_core_clearance', label: 'Architectural & Core Clearance', score: 20, maxScore: 20, status: 'GOOD' },
            ],
            vetoGates: [],
          },
          columns: [],
          beams: [],
          slabs: [],
          stories: [],
          footings: [],
          cases: [],
        }),
      });
      await new Promise((r) => setTimeout(r, 30));
    });

    const settledBadge = host.querySelector('[data-testid="structural-rating-badge"]') as HTMLButtonElement | null;
    expect(settledBadge?.textContent).toContain('FAILED');
    expect(settledBadge?.textContent).toContain('94/100');
    expect(settledBadge?.textContent).toContain('F');

    await act(async () => {
      settledBadge?.click();
    });

    const vetoSection = host.querySelector('[data-testid="structural-veto-gates"]');
    expect(vetoSection?.textContent).toContain('Connectivity FAIL');
    expect(vetoSection?.textContent).toContain('3D Frame Connectivity');
  });

  it('BimMepWorkspace shows Pending/Calculating initially and renders COORDINATION FAILED when hard clashes remain', async () => {
    const bld = makeTestBuilding('bim-fail-p1', 'BIM Failure Probe');
    let resolveFetch!: (val: unknown) => void;
    const pendingFetch = new Promise((res) => {
      resolveFetch = res;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (String(url).includes('/api/capabilities')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ capabilities: { windowsCadRunner: 'unavailable' } }),
          });
        }
        return pendingFetch;
      }),
    );

    await act(async () => {
      root.render(<BimMepWorkspace building={bld} />);
    });

    expect(host.querySelector('[data-testid="bim-pending-pill"]')?.textContent).toContain('Pending / Calculating');

    await act(async () => {
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => ({
          buildingId: bld.id,
          buildingName: bld.name,
          revisionId: 'REV-1',
          canonicalRevisionHash: 'hash1',
          sourceRevisionHash: canonicalBuildingHash(bld),
          generatedAt: new Date().toISOString(),
          storeys: [{ index: 0, name: 'Ground Stilt', elevationMm: 0, heightMm: 3000, elementCount: 12 }],
          elements: [],
          mep: {
            segments: [],
            equipment: [],
            clearanceBoxes: [],
            distributionSystems: [],
            distributionPorts: [],
            portConnections: [],
            schedules: {
              plumbing: { totalDemandLpm: 10, totalWsfu: 1, totalDfu: 1, pipeSizeSummary: '110', ugwtCapacityL: 5000, ohwtCapacityL: 2500, pumpPowerKw: 1, minManningVelocityMs: 0.72, maxManningVelocityMs: 0.78, flatSlopeGravityRuns: 0, perStoryDemand: [] },
              electrical: { totalConnectedLoadKw: 50, maxDemandKw: 35, transformerKva: 63, mainBreakerAmps: 100, phaseBalancePct: 98, maxVoltageDropPct: 1.5, earthingPitCount: 2, hvElvSeparationMm: 240, perStoryDemand: [] },
              hvac: { totalCoolingTr: 10, chilledWaterFlowLpm: 0, supplyAirCfm: 0, dominantAcType: 'Split', cop: 3.5, roomLoads: [] },
              fire: { hazardClass: 'Light', sprinklerCount: 0, hydrantRiserDiaMm: 100, fireTankCapacityL: 50000, mainPumpLpm: 1620, pressurizationFansCount: 1 },
            },
            coreShaftCenterMm: [1000, 1000],
            electricalShaftCenterMm: [2000, 1000],
            fireShaftCenterMm: [3000, 1000],
          },
          clashes: [
            {
              id: 'c1',
              code: 'BWIC-001',
              severity: 'HARD',
              phase: 'CORE_AND_SHELL',
              pairKind: 'MEP_VS_BEAM',
              storyIndex: 0,
              storyName: 'Ground Stilt',
              runKey: 'r1',
              levelGridKey: 'L0',
              zoneKey: 'Z1',
              elementAId: 'm1',
              elementAName: 'SWR-1',
              elementADiscipline: 'PLUMBING',
              elementBId: 'b1',
              elementBName: 'B39_L1',
              elementBDiscipline: 'STRUCTURAL',
              overlapMm: [100, 49, 100],
              centerMm: [1000, 1000, 2499],
              clearanceMm: -49,
              requiredClearanceMm: 50,
              description: 'Pipe cuts beam',
              suggestedFix: 'Reroute',
            },
          ],
          bwicSleeves: [],
          rerouteSummary: { hardClashesBefore: 1, hardClashesAfter: 1, segmentsModifiedCount: 0, sleevesAddedCount: 0, minClearHeadroomMm: 2500, reroutedLog: [] },
          minHeadroomMm: 2500,
          ifcVerification: { schema: 'IFC4', completeness: 'complete', ifcLiteVerified: true, entityCount: 12, compilerEngine: 'ifcopenshell', classCounts: {} },
          idsAudit: {
            bimScore: 71,
            metadataScore: 71,
            coordinationStatus: 'FAIL',
            coordinationReady: false,
            systemsModeledCount: 4,
            systemsCoordinatedCount: 3,
            blockingReasons: ['1438 hard clash(es) unresolved', '61 beam penetration(s) require rerouting'],
            grade: 'CRITICAL',
            badgeColor: 'rose',
            checks: [],
            summary: 'COORDINATION FAILED (CRITICAL) — Metadata 71/100, 1438 hard clash(es), 3/4 MEP trades clash-free.',
          },
          boq5d: { revisionId: 'REV-1', currency: 'INR', totalProjectCost: 1_000_000, lineItems: [], subtotals: [], csvContent: '' },
        }),
      });
      await new Promise((r) => setTimeout(r, 30));
    });

    const scorePill = host.querySelector('[data-testid="bim-score-pill"]') as HTMLButtonElement | null;
    expect(scorePill?.textContent).toContain('COORDINATION FAILED');
    expect(scorePill?.textContent).not.toContain('GOOD');

    await act(async () => {
      scorePill?.click();
    });

    expect(host.textContent).toContain('OpenBIM Coordination Gate FAILED');
    expect(host.querySelector('[data-testid="bim-blocking-reasons"]')?.textContent).toContain('1438 hard clash(es) unresolved');
  });
});
