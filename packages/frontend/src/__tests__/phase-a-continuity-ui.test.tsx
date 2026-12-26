// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { PlotShape, RoomType, canonicalGeometryHash, createGenerationControlState, type Building, type Floor, type Point, type Room } from '@ai-floor-planner/core';
import { StudioTopBar } from '../components/argon/StudioTopBar';
import { StudioContextBar } from '../components/argon/StudioContextBar';
import { ArchitecturalCADWorkspace } from '../components/argon/ArchitecturalCADWorkspace';
import { ExportCenterWorkspace } from '../components/argon/ExportCenterWorkspace';
import { ProjectHubPage } from '../pages/ProjectHubPage';
import type { EditorContextValue } from '../stores/editor-store';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof (globalThis as any).ResizeObserver === 'undefined') {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function rectPoly(x: number, y: number, w: number, h: number): { points: Point[] } {
  return { points: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }] };
}

function makeRoom(floorId: string, id: string, type: RoomType, x: number, y: number, w: number, h: number, extra: Partial<Room> = {}): Room {
  return { id: `${floorId}::${id}`, floorId, name: id, type, x, y, width: w, height: h, area: w * h, rotation: 0, priority: 1, tags: [], adjacencyRequirements: [], daylightRequirement: 'none' as Room['daylightRequirement'], privacyRequirement: 'public' as Room['privacyRequirement'], ventilationRequired: false, isFixed: false, boundary: rectPoly(x, y, w, h), ...extra };
}

function makeObstructedUiBuilding(): Building {
  const mkFloor = (floorId: string, level: number, name: string): Floor => ({
    id: floorId,
    buildingId: 'bldg_ui_obs',
    level,
    name,
    floorUse: level === 0 ? 'STILT_PARKING' : 'RESIDENTIAL',
    elevationMm: level * 3000,
    floorHeight: 3000,
    slabThicknessMm: 150,
    boundary: rectPoly(0, 0, 20000, 20000),
    rooms: level === 0
      ? [makeRoom(floorId, 'lobby', RoomType.Foyer, 1000, 1000, 18000, 18000)]
      : [
          makeRoom(floorId, 'flat_01__bath_duct', RoomType.ServiceShaft, 8820, 5500, 2990, 740, { architecturalRole: 'SERVICE_SHAFT', spaceUse: 'SERVICE', unitId: 'flat_01' }),
          makeRoom(floorId, 'flat_01__master_bath', RoomType.Bathroom, 8820, 6240, 1500, 2550, { unitId: 'flat_01' }),
        ],
    walls: [],
    doors: [],
    windows: [],
    stairs: [],
    columns: [],
    beams: [],
    voidBoundaries: [],
    architecture: {
      schemaVersion: 1,
      elements: [],
      drainage: { status: 'NOT_VERIFIED' },
      statutoryStatus: 'NOT_VERIFIED',
    },
  });

  const building: Building = {
    id: 'bldg_ui_obs',
    projectId: 'proj_ui_obs',
    name: 'Obstructed UI QA',
    version: 1,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
    site: {
      id: 'site_ui_obs',
      plotWidth: 20,
      plotDepth: 20,
      plotArea: 400,
      plotShape: PlotShape.Rectangular,
      plotBoundary: rectPoly(0, 0, 20000, 20000),
      setbacks: { front: 2000, rear: 2000, left: 2000, right: 2000 },
      orientation: 'south' as any,
      accessPoints: [],
      roadFacing: 'south' as any,
    },
    floors: [mkFloor('floor_stilt_00', 0, 'STILT'), mkFloor('floor_typical_01', 1, '1ST FLOOR')],
    mepEngineering: {
      schemaVersion: 'RH-MEP-3.0',
      status: 'COORDINATION_PROPOSAL_NOT_CERTIFIED',
      floors: [],
      verticalStacks: [
        {
          id: 'stack_1_8820_6240',
          position: { x: 9270, y: 6540 },
          widthMm: 900,
          depthMm: 600,
          floorIds: ['floor_stilt_00', 'floor_typical_01'],
          terminatesAtStiltCollector: true,
        },
      ],
      summary: {
        distributionBoards: 0, fans: 0, downlights: 0, switchboards: 0, sockets16A: 0,
        geysers: 0, acIndoorUnits: 0, plumbingShafts: 1, floorTraps: 0, fireRisers: 0,
        smokeDetectors: 0, heatDetectors: 0, exitSigns: 0, sprinklers: 0,
        pipeRuns: 0, ceilingZones: 0, cantileverBeams: 0,
      },
    },
    metadata: {
      projectId: 'proj_ui_obs',
      complianceStatus: 'ASSESSED',
      complianceReport: { score: 100, passed: true, redConflictCount: 0, hardRejected: false, violations: [] },
    } as any,
  };
  (building.metadata as any).complianceReport.canonicalHash = canonicalGeometryHash(building);
  return building;
}

function makeMockEditor(building: Building): EditorContextValue {
  return {
    building,
    activeFloor: building.floors[1]!,
    activeFloorId: building.floors[1]!.id,
    selection: null,
    selections: [],
    selectedIds: [],
    hoveredId: null,
    activeTool: 'select',
    syncState: 'synced',
    serverRevision: building.version,
    serverCanonicalHash: canonicalGeometryHash(building),
    conflict: null,
    undoStack: [],
    redoStack: [],
    canUndo: false,
    canRedo: false,
    generationControl: createGenerationControlState(),
    getGenerationControl: () => createGenerationControlState(),
    diagnostics: { errors: [], warnings: [], isValid: true, checkedAt: '2026-12-08T00:00:00.000Z' },
    validationSummary: { errorCount: 0, warningCount: 0, infoCount: 0, issues: [] },
    projectName: building.name,
    projectId: building.projectId,
    projectCategory: 'residential',
    projectStatus: 'CONCEPT',
    requiredRoomCounts: {},
    switchFloor: vi.fn(),
    selectEntity: vi.fn(),
    toggleRoomSelection: vi.fn(),
    clearSelection: vi.fn(),
    executeCommand: vi.fn(),
    select: vi.fn(),
    setHovered: vi.fn(),
    setTool: vi.fn(),
    dispatchCommand: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
    loadBuilding: vi.fn(),
    markSaving: vi.fn(),
    markSaved: vi.fn(),
    markConflict: vi.fn(),
    markError: vi.fn(),
  } as unknown as EditorContextValue;
}

describe('Phase A UI — No false green pass when shaft opening is obstructed', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('ArchitecturalCADWorkspace refuses INTERNAL GEOMETRY CHECK PASSED and surfaces obstructed shaft details', async () => {
    const b = makeObstructedUiBuilding();
    const editor = makeMockEditor(b);
    await act(async () => {
      root.render(<ArchitecturalCADWorkspace editor={editor} />);
    });
    expect(host.textContent).not.toContain('INTERNAL GEOMETRY CHECK PASSED');
    expect(host.textContent).toContain('FAILED');
    expect(host.textContent).toContain('stack_1_8820_6240');
    expect(host.textContent).toMatch(/5,?40,?000/);
  });

  it('opens the structural workbench without claiming an engineer reviewed the frame', async () => {
    const building = makeObstructedUiBuilding();
    await act(async () => {
      root.render(<StudioContextBar activeTab="structural" floors={building.floors} activeFloorId={building.floors[0]!.id} onSwitchFloor={vi.fn()} />);
    });
    expect(host.textContent).toContain('Structural Analysis');
    expect(host.textContent).not.toMatch(/reviewed|verified|approved/i);
  });

  it('StudioContextBar diagnostics pill refuses Valid (0 errors) when continuity fails', async () => {
    const b = makeObstructedUiBuilding();
    await act(async () => {
      root.render(
        <StudioContextBar
          activeTab="2d-sheet"
          floors={b.floors}
          activeFloorId={b.floors[1]!.id}
          onSwitchFloor={vi.fn()}
          validationIssuesCount={1}
          engineeringGate={{
            projectId: b.projectId,
            revision: b.version,
            revisionHash: canonicalGeometryHash(b),
            overallStatus: 'FAILED',
            verified: false,
            exportReady: false,
            constructionReady: false,
            continuityStatus: 'OBSTRUCTED',
            checkedCrossingCount: 1,
            obstructedCount: 1,
            missingOpeningCount: 0,
            unavailableCount: 0,
            planarValid: true,
            planarDeltaMm2: 0,
            isStale: false,
            failingCrossings: [],
          } as any}
        />,
      );
    });
    const pill = host.querySelector('[data-testid="diagnostics-pill"]');
    expect(pill?.textContent).not.toContain('Valid (0 errors)');
    expect(pill?.textContent?.toUpperCase()).toContain('FAILED');
  });

  it('StudioTopBar compliance pill refuses emerald green and shows Gate Failed when continuity fails', async () => {
    const b = makeObstructedUiBuilding();
    await act(async () => {
      root.render(
        <StudioTopBar
          projectName={b.name}
          projectId={b.projectId}
          projectList={[]}
          onSelectProject={vi.fn()}
          onBackToHub={vi.fn()}
          onNewProject={vi.fn()}
          activeTab="2d-plan"
          onTabChange={vi.fn()}
          complianceScore={100}
          complianceStatus="ASSESSED"
          engineeringGate={{
            projectId: b.projectId,
            revision: b.version,
            revisionHash: canonicalGeometryHash(b),
            overallStatus: 'FAILED',
            verified: false,
            exportReady: false,
            constructionReady: false,
            continuityStatus: 'OBSTRUCTED',
            checkedCrossingCount: 1,
            obstructedCount: 1,
            missingOpeningCount: 0,
            unavailableCount: 0,
            planarValid: true,
            planarDeltaMm2: 0,
            isStale: false,
            failingCrossings: [],
          } as any}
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
    expect(pill?.getAttribute('data-score-tier')).not.toBe('emerald');
    expect(host.textContent).toContain('100/100');
    expect(host.textContent?.toUpperCase()).toContain('FAILED');
  });

  it('ExportCenterWorkspace withholds VERIFIED badge when shaft opening is obstructed', async () => {
    const b = makeObstructedUiBuilding();
    const editor = makeMockEditor(b);
    await act(async () => {
      root.render(<ExportCenterWorkspace editor={editor} expectedProjectId={b.projectId} />);
    });
    const etabsCard = [...host.querySelectorAll('article')].find((el) => el.textContent?.includes('ETABS v23.3.2 Structural Analysis'));
    expect(etabsCard).toBeDefined();
    expect(etabsCard?.textContent).not.toMatch(/\bVERIFIED\b/);
    expect(host.textContent).toContain('stack_1_8820_6240');
    expect(host.textContent?.toUpperCase()).toContain('FAILED');
  });

  it('ProjectHubPage surfaces GATE FAILED for an obstructed project despite complianceScore=100', async () => {
    const b = makeObstructedUiBuilding();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/capabilities') || url.includes('/api/health')) {
        return {
          ok: true,
          json: async () => ({ status: 'ok', capabilities: { windowsCadRunner: 'unavailable' } }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          projects: [
            {
              id: b.projectId,
              name: b.name,
              updatedAt: b.updatedAt,
              plotWidth: 20,
              plotDepth: 20,
              floorCount: 2,
              roomCount: 3,
              flatCount: 1,
              complianceScore: 100,
              complianceStatus: 'ASSESSED',
              engineeringStatus: 'FAILED',
              engineeringGate: {
                projectId: b.projectId,
                revision: 1,
                revisionHash: canonicalGeometryHash(b),
                overallStatus: 'FAILED',
                verified: false,
                exportReady: false,
                constructionReady: false,
                continuityStatus: 'OBSTRUCTED',
                checkedCrossingCount: 1,
                obstructedCount: 1,
                missingOpeningCount: 0,
                unavailableCount: 0,
                insufficientGeometryCount: 0,
                planarValid: true,
                planarDeltaMm2: 0,
                isStale: false,
                failingCrossings: [
                  {
                    id: 'stack_1_8820_6240',
                    kind: 'SHAFT',
                    lowerFloorId: 'floor_stilt_00',
                    upperFloorId: 'floor_typical_01',
                    slabFloorId: 'floor_typical_01',
                    lowerLevel: 0,
                    upperLevel: 1,
                    floorPair: [0, 1],
                    status: 'OBSTRUCTED',
                    requiredAreaMm2: 540000,
                    providedAreaMm2: 0,
                    obstructedAreaMm2: 540000,
                    reason: 'Obstructed slab',
                  },
                ],
              },
              category: 'residential',
              status: 'ENGINEERING_GATE_FAILED',
              revision: 1,
            },
          ],
        }),
      };
    }) as any;
    try {
      await act(async () => {
        root.render(<ProjectHubPage onOpenProject={vi.fn()} onNewProject={vi.fn()} onSignOut={vi.fn()} />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      const gateBadge = host.querySelector('[data-testid="hub-engineering-gate-badge"]');
      expect(gateBadge?.textContent).toContain('GATE FAILED');
      expect(gateBadge?.textContent).toContain('stack_1_8820_6240');
      expect(host.querySelector('[data-testid="hub-compliance-badge"]')?.textContent).toContain('Gate Failed');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('ProjectHubPage displays architecturalQualityScore (96/100 · Unverified) instead of masking it with complianceScore=100', async () => {
    const b = makeObstructedUiBuilding();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/capabilities') || url.includes('/api/health')) {
        return { ok: true, json: async () => ({ status: 'ok', capabilities: { windowsCadRunner: 'unavailable' } }) };
      }
      return {
        ok: true,
        json: async () => ({
          projects: [
            {
              id: b.projectId,
              name: b.name,
              updatedAt: b.updatedAt,
              plotWidth: 48,
              plotDepth: 54,
              floorCount: 6,
              roomCount: 309,
              flatCount: 16,
              complianceScore: 100,
              complianceStatus: 'ASSESSED',
              architecturalQualityScore: 96,
              architecturalQualityGrade: 'A+',
              regulatoryStatus: 'NOT_VERIFIED',
              deliveryEligibility: 'NOT_VERIFIED',
              engineeringStatus: 'UNVERIFIED',
              category: 'residential',
              status: 'GENERATED',
              revision: 1,
            },
          ],
        }),
      };
    }) as any;
    try {
      await act(async () => {
        root.render(<ProjectHubPage onOpenProject={vi.fn()} onNewProject={vi.fn()} onSignOut={vi.fn()} />);
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      const badge = host.querySelector('[data-testid="hub-compliance-badge"]');
      expect(badge?.textContent).toContain('96/100');
      expect(badge?.textContent).toContain('Unverified');
      expect(badge?.textContent).not.toContain('100/100');
      expect(host.querySelector('[data-testid="hub-internal-compliance-note"]')?.textContent).toContain('Internal compliance: 100/100');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
