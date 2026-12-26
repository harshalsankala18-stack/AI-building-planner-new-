// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Direction, createBuilding, type Building } from '@ai-floor-planner/core';
import { StructuralAnalysisWorkspace } from '../components/structural/StructuralAnalysisWorkspace';

vi.mock('../components/structural/Structural3DRebarViewer', () => ({
  Structural3DRebarViewer: () => <div data-testid="mock-3d-rebar-viewer" />,
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeUiBuilding(emptyRequired: boolean): Building {
  const projectId = emptyRequired ? 'ui-empty-req-lvl' : 'ui-unframed-roof';
  return createBuilding({
    projectId,
    name: emptyRequired ? 'Empty Required UI Building' : 'Unframed Terrace UI Building',
    site: { plotWidth: 16_000, plotDepth: 14_000, roadFacing: Direction.South },
    floors: emptyRequired
      ? [
          {
            buildingId: projectId,
            level: 0,
            floorHeight: 3000,
            name: 'Stilt Parking',
            floorUse: 'STILT_PARKING',
            boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
          },
          {
            buildingId: projectId,
            level: 1,
            floorHeight: 3000,
            name: 'Typical Floor 1',
            floorUse: 'RESIDENTIAL',
            boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
          },
        ]
      : [
          {
            buildingId: projectId,
            level: 0,
            floorHeight: 3000,
            name: 'Stilt',
            floorUse: 'STILT_PARKING',
            boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
          },
          {
            buildingId: projectId,
            level: 1,
            floorHeight: 3000,
            name: 'First',
            floorUse: 'RESIDENTIAL',
            boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
          },
          {
            buildingId: projectId,
            level: 2,
            floorHeight: 3000,
            name: 'Open Terrace Datum',
            floorUse: 'ROOF',
            isUnframedLevel: true,
            unframedReason: 'Bare terrace datum carried by First floor framing below.',
            boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 10_000 }, { x: 0, y: 10_000 }] },
          },
        ],
  });
}

function makeMockEvaluationResponse(emptyRequired: boolean) {
  return {
    revision: 1,
    designStatus: 'PRELIMINARY_CODE_CHECKED',
    overallStatus: emptyRequired ? 'FAIL' : 'PASS',
    designCode: 'IS_456_2000',
    seismicZone: 'III',
    soilType: 'II',
    concreteGrade: 'M30',
    steelGrade: 'Fe500',
    concreteM3: 48.2,
    steelMt: 4.1,
    maxDriftRatio: 0.0012,
    maxDcRatio: 0.54,
    connectivityAudit: emptyRequired
      ? {
          connected: false,
          status: 'FAIL',
          affectedFloors: [1],
          unresolvedLoadPath:
            'Unverified empty structural level on Typical Floor 1 (RESIDENTIAL): 0 active columns and 0 framing beams — required gravity/lateral load path cannot pass without framing.',
          floors: [
            {
              floorIndex: 0,
              storyName: 'Stilt Parking',
              floorUse: 'STILT_PARKING',
              columnCount: 9,
              beamCount: 12,
              shearWallCount: 0,
              connected: true,
              verified: true,
              framingStatus: 'CONNECTED',
              framingReason: 'Single connected orthogonal structural frame (9 cols, 12 beams).',
              componentSizes: [9],
              isolatedColumnTags: [],
            },
            {
              floorIndex: 1,
              storyName: 'Typical Floor 1',
              floorUse: 'RESIDENTIAL',
              columnCount: 0,
              beamCount: 0,
              shearWallCount: 0,
              connected: false,
              verified: false,
              framingStatus: 'UNVERIFIED_EMPTY_LEVEL',
              framingReason:
                'Unverified empty structural level on Typical Floor 1 (RESIDENTIAL): 0 active columns and 0 framing beams — required gravity/lateral load path cannot pass without framing.',
              componentSizes: [],
              isolatedColumnTags: [],
            },
          ],
        }
      : {
          connected: true,
          status: 'PASS',
          affectedFloors: [],
          unresolvedLoadPath: null,
          supportPaths: {
            checkedColumns: 9, rootedColumns: 9, checkedBeams: 12, issues: [],
            crossingsWithoutNode: [{floorIndex: 0, first: 'B1_L1', second: 'B4_L1'}],
          },
          floors: [
            {
              floorIndex: 0,
              storyName: 'Stilt',
              floorUse: 'STILT_PARKING',
              columnCount: 9,
              beamCount: 12,
              shearWallCount: 0,
              connected: true,
              verified: true,
              framingStatus: 'CONNECTED',
              framingReason: 'Single connected orthogonal structural frame (9 cols, 12 beams).',
              componentSizes: [9],
              isolatedColumnTags: [],
            },
            {
              floorIndex: 1,
              storyName: 'First',
              floorUse: 'RESIDENTIAL',
              columnCount: 9,
              beamCount: 12,
              shearWallCount: 0,
              connected: true,
              verified: true,
              framingStatus: 'CONNECTED',
              framingReason: 'Single connected orthogonal structural frame (9 cols, 12 beams).',
              componentSizes: [9],
              isolatedColumnTags: [],
            },
            {
              floorIndex: 2,
              storyName: 'Open Terrace Datum',
              floorUse: 'ROOF',
              columnCount: 0,
              beamCount: 0,
              shearWallCount: 0,
              connected: true,
              verified: true,
              framingStatus: 'INTENTIONALLY_UNFRAMED',
              framingReason: 'Bare terrace datum carried by First floor framing below.',
              componentSizes: [],
              isolatedColumnTags: [],
            },
          ],
        },
    structuralRating: {
      totalScore: emptyRequired ? 62 : 91,
      grade: emptyRequired ? 'F' : 'A',
      vetoPassed: !emptyRequired,
      vetoFailureCount: emptyRequired ? 1 : 0,
      pillars: [
        { key: 'arch_core_clearance', label: 'Core & Shaft Clearance', score: 20, maxScore: 20, status: 'GOOD' },
      ],
      vetoGates: [],
    },
    columns: [],
    beams: [],
    slabs: [],
    stories: [],
    footings: [],
    cases: [],
  };
}

describe('Phase B — StructuralAnalysisWorkspace connectivity & empty/unframed display', () => {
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

  it('displays Frame Unverified (Empty Level), Grade F, and level reason for an empty required structural floor', async () => {
    const bld = makeUiBuilding(true);
    const payload = makeMockEvaluationResponse(true);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload,
    }));

    await act(async () => {
      root.render(<StructuralAnalysisWorkspace projectId={bld.projectId} building={bld} />);
      await new Promise((r) => setTimeout(r, 40));
    });

    const pill = host.querySelector('[data-testid="frame-connectivity-pill"]');
    expect(pill?.textContent).toContain('Frame Unverified (Empty Level: Typical Floor 1)');

    const ratingBadge = host.querySelector('[data-testid="structural-rating-badge"]') as HTMLButtonElement | null;
    expect(ratingBadge?.textContent).toContain('F');

    await act(async () => {
      ratingBadge?.click();
    });

    const levelsPanel = host.querySelector('[data-testid="frame-connectivity-levels"]');
    expect(levelsPanel?.textContent).toContain('UNVERIFIED_EMPTY_LEVEL');
    expect(levelsPanel?.textContent).toContain('0 active columns and 0 framing beams');
  });

  it('displays explicit INTENTIONALLY_UNFRAMED status and reason for a bare unframed terrace level', async () => {
    const bld = makeUiBuilding(false);
    const payload = makeMockEvaluationResponse(false);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => payload,
    }));

    await act(async () => {
      root.render(<StructuralAnalysisWorkspace projectId={bld.projectId} building={bld} />);
      await new Promise((r) => setTimeout(r, 40));
    });

    const pill = host.querySelector('[data-testid="frame-connectivity-pill"]');
    expect(pill?.textContent).toContain('Frame Connected');
    expect(pill?.textContent).toContain('Intentionally Unframed: Open Terrace Datum');

    const ratingBadge = host.querySelector('[data-testid="structural-rating-badge"]') as HTMLButtonElement | null;
    await act(async () => {
      ratingBadge?.click();
    });

    const levelsPanel = host.querySelector('[data-testid="frame-connectivity-levels"]');
    expect(levelsPanel?.textContent).toContain('INTENTIONALLY_UNFRAMED');
    expect(levelsPanel?.textContent).toContain('Bare terrace datum carried by First floor framing below.');
    expect(levelsPanel?.textContent).toContain('9 of 9 columns trace to a restrained base');
    expect(levelsPanel?.textContent).toContain('Review beam crossings without a shared node (1)');
    expect(levelsPanel?.textContent).toContain('B1_L1 / B4_L1');
  });
});
