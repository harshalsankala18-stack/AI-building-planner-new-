// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Direction, canonicalBuildingHash, createBuilding, type Building } from '@ai-floor-planner/core';
import { ProjectHubPage } from '../pages/ProjectHubPage';
import { StructuralAnalysisWorkspace } from '../components/structural/StructuralAnalysisWorkspace';
import { BimMepWorkspace } from '../components/bim/BimMepWorkspace';

vi.mock('../components/structural/Structural3DRebarViewer', () => ({
  Structural3DRebarViewer: () => <div data-testid="mock-3d-rebar-viewer" />,
}));

vi.mock('../components/bim/Bim3DCoordinationViewer', () => ({
  Bim3DCoordinationViewer: () => <div data-testid="mock-bim-3d-viewer" />,
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeMultiStoreyBuilding(): Building {
  const b = createBuilding({
    projectId: 'proj-phase5-ui',
    name: 'Phase 5 Multi-Storey UI Test',
    site: { plotWidth: 40_000, plotDepth: 50_000, roadFacing: Direction.North },
    floors: [
      { buildingId: 'proj-phase5-ui', level: 0, floorHeight: 3150, name: 'STILT_PARKING_PLAN', floorUse: 'STILT_PARKING' },
      { buildingId: 'proj-phase5-ui', level: 1, floorHeight: 3150, name: '1ST_FLOOR_PLAN', floorUse: 'RESIDENTIAL' },
      { buildingId: 'proj-phase5-ui', level: 2, floorHeight: 3150, name: '2ND_FLOOR_PLAN', floorUse: 'RESIDENTIAL' },
      { buildingId: 'proj-phase5-ui', level: 3, floorHeight: 3000, name: 'TERRACE_PLAN', floorUse: 'ROOF' },
    ],
  });
  return {
    ...b,
    floors: b.floors.map((f, idx) => ({
      ...f,
      id: idx === 0 ? 'floor_stilt_00' : idx === 1 ? 'floor_typical_01' : idx === 2 ? 'floor_level_02' : 'floor_terrace_03',
    })),
  };
}

describe('Phase 5 — Hub Units, Flat Count, Floor Sync & 5D Material/Labour UI', () => {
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
    vi.unstubAllGlobals();
  });

  it('renders 40m x 50m (never 40000m), 24 flats, and revision provenance on Project Hub', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          projects: [
            {
              id: 'proj-hub-40x50',
              name: 'System Alignment Audit',
              updatedAt: '2026-12-09T12:00:00Z',
              plotWidth: 40000,
              plotDepth: 50000,
              plotWidthM: 40,
              plotDepthM: 50,
              floorCount: 8,
              commonServiceFloorCount: 2,
              roomCount: 164,
              flatCount: 24,
              complianceScore: 64,
              complianceStatus: 'ASSESSED',
              engineeringStatus: 'FAILED',
              category: 'residential',
              revision: 1,
              generationProvenance: {
                outcome: 'deterministic_fallback',
                fallbackReason: 'provider_error',
                note: 'Deterministic fallback for rev 1.',
              },
            },
          ],
        }),
      })),
    );

    await act(async () => {
      root.render(
        <ProjectHubPage onOpenProject={() => {}} onNewProject={() => {}} onSignOut={() => {}} />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="hub-plot-dimensions"]')?.textContent).toBe('PLOT 40m × 50m');
    expect(host.textContent).not.toContain('40000m');
    expect(host.querySelector('[data-testid="hub-flat-count"]')?.textContent).toBe('24');
    expect(host.querySelector('[data-testid="hub-generation-provenance"]')?.textContent).toContain('provider_error');
  });

  it('syncs StructuralAnalysisWorkspace floor selection to activeFloorId (Floor 2) and labels Frame Elevation datum', async () => {
    const b = makeMultiStoreyBuilding();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          backend: 'pynite',
          concreteGrade: 'M40',
          steelGrade: 'Fe500',
          seismicZone: 'III',
          totalHeightM: 12.45,
          maxDcRatio: 0.55,
          maxDriftRatio: 0.0012,
          driftLimit: 0.004,
          cases: [
            {
              caseName: '1.5(DL+LL)',
              maxDispMm: 4,
              maxMomentKnM: 25,
              maxShearKn: 30,
              nodalDisplacements: [],
              members: [],
              memberForces: [],
            },
          ],
          stories: b.floors.map((f, i) => ({
            storyIndex: i,
            storyName: f.name,
            elevationM: (i + 1) * 3.15,
            displacementMm: 4,
            interStoryDriftMm: 2,
            driftRatio: 0.001,
            limit: 0.004,
            torsionRatio: 1.05,
            seismicWeightKn: 1200,
            lateralForceKn: 80,
            windForceKn: 40,
            status: 'PASS',
          })),
          columns: [],
          beams: [],
          slabs: [],
          shearWalls: [],
          footings: [],
          bbs: { steelDensityKgM3: 7850, concreteDensityKnM3: 25, totalSteelKg: 1000, totalSteelMt: 1, totalConcreteM3: 10, steelIntensityKgM3: 100, entries: [] },
          irregularity: { buildingShape: 'rectangular', reEntrantRatioX: 0, reEntrantRatioY: 0, reEntrantIrregular: false, maxTorsionRatio: 1.05, torsionIrregular: false, extremeTorsion: false, stiltStiffnessRatio: 0.9, stiltSoftStorySafe: true, warnings: [] },
          structuralRating: { totalScore: 96, grade: 'A+', summary: 'PASS', pillars: [] },
          costAndCarbon: {
            concreteM3: 10,
            steelMt: 1,
            totalCostInr: 500000,
            totalCostUsd: 6000,
            embodiedCarbonTonnes: 10,
            currency: 'INR',
            materialCostInr: 400000,
            labourCostInr: 100000,
            installedCostInr: 500000,
            materialSharePct: 80,
            labourSharePct: 20,
          },
        }),
      })),
    );

    await act(async () => {
      root.render(
        <StructuralAnalysisWorkspace
          projectId={b.projectId}
          building={b}
          activeFloorId="floor_typical_01"
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="structural-datum-summary"]')?.textContent).toContain('Frame EL +12.45m');
    expect(host.querySelector('[data-testid="structural-datum-summary"]')?.textContent).toContain('M40/Fe500');

    const heatmapBtn = Array.from(host.querySelectorAll('button')).find((el) => el.textContent?.includes('2D Heatmap'));
    expect(heatmapBtn).toBeTruthy();
    await act(async () => {
      heatmapBtn!.click();
    });

    const floorSelect = host.querySelector('[data-testid="structural-floor-select"]') as HTMLSelectElement | null;
    expect(floorSelect?.value).toBe('1');
  });

  it('displays Material/Labour split, rate provenance, incomplete rate warning & preliminary warning in 5D BOQ', async () => {
    const b = makeMultiStoreyBuilding();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          schemaVersion: '1.0.0',
          projectId: b.projectId,
          buildingId: b.id,
          buildingName: b.name,
          revisionId: 'REV-1',
          architectureGeometryHash: 'h1',
          canonicalRevisionHash: 'r1',
          sourceRevisionHash: canonicalBuildingHash(b),
          codeRegime: 'NBC_2016',
          codeRegimeMeta: { regime: 'NBC_2016', label: 'NBC 2016', effectiveMaxHeightM: 15, mandatoryComplianceNotes: [] },
          generatedAt: '2026-12-09T12:00:00Z',
          structuralSyncInfo: { columnType: 'rectangular_rcc', framingSystem: 'smrf', foundationType: 'isolated_pad', concreteGrade: 'M40', steelGrade: 'Fe500', staircaseStyleId: 'dog_legged_rcc', archetypeId: 'residential_apartment', floorCount: 4 },
          boundsMm: { minX: 0, maxX: 20000, minY: 0, maxY: 20000, maxZ: 12000 },
          storeys: b.floors.map((f, i) => ({ storyIndex: i, storyName: f.name, elevationMm: i * 3150, heightMm: f.floorHeight })),
          elements: [],
          mep: {
            segments: [],
            equipment: [],
            clearanceBoxes: [],
            distributionSystems: [],
            distributionPorts: [],
            portConnections: [],
            coreShaftCenterMm: [5000, 5000],
            electricalShaftCenterMm: [7000, 5000],
            fireShaftCenterMm: [9000, 5000],
            schedules: {
              plumbing: { totalUnits: 4, totalDfu: 24, totalWsfu: 18, peakDemandLpm: 45, cwsMainSizeMm: 50, swrMainStackSizeMm: 110, ugwtCapacityLiters: 10000, ohtCapacityLiters: 5000, boosterPumpHp: 2, rainwaterHarvestingLitersDay: 1000, rows: [] },
              electrical: { totalConnectedLoadKw: 30, commonAreaLoadKw: 5, liftAndPumpLoadKw: 8, diversifiedMaxDemandKw: 22, apparentPowerKva: 26, recommendedTransformerKva: 63, recommendedDgSetKva: 45, risingMainBusbarRatingA: 160, hvElvSeparationMm: 220, rows: [] },
              hvac: { totalCoolingLoadTr: 10, totalCoolingLoadBtuHr: 120000, totalSupplyAirCfm: 4000, totalExhaustCfm: 1000, freshAirAch: 1.5, iduCount: 4, oduCount: 2, rows: [] },
              fire: { buildingHeightM: 12.45, codeRegime: 'NBC_2016', sprinklerRequired: false, voidSprinklerRequired: false, wetRiserCount: 1, hydrantValveCount: 4, hoseReelCount: 4, sprinklerHeadCount: 0, firePumpFlowLpm: 1620, fireTankCapacityLiters: 50000 },
            },
          },
          clashes: [],
          clashGroups: { byRun: [], byLevelGrid: [], byZone: [], byPhysicalConflict: [] },
          bwicSleeves: [],
          bwicConfiningStirrups: [],
          embodiedCarbon: { totalKgCo2e: 15000, kgCo2ePerSqM: 250, breakdown: [{ category: 'Structural Concrete (M40 · Slabs/Footings M25-M30 basis)', kgCo2e: 10000, sharePct: 66.7 }] },
          rerouteSummary: { clashesBeforeCount: 1, hardClashesBefore: 1, clearanceClashesBefore: 0, clashesAfterCount: 1, hardClashesAfter: 1, clearanceClashesAfter: 0, segmentsModifiedCount: 0, sleevesAddedCount: 0, minClearHeadroomMm: 2402, reroutedLog: [] },
          idsAudit: { bimScore: 75, metadataScore: 75, coordinationStatus: 'FAIL', coordinationReady: false, grade: 'CRITICAL', badgeColor: 'rose', checks: [], summary: 'FAILED' },
          boq5d: {
            revisionId: 'REV-1',
            currency: 'INR',
            totalProjectCost: 1200000,
            totalMaterialCost: 920000,
            totalLabourCost: 280000,
            materialSharePct: 76.7,
            labourSharePct: 23.3,
            structuralConcreteGrade: 'M40',
            rateLocality: 'Maharashtra / India (Tier-1 Metro Reference)',
            rateEffectiveDate: '2026-10-01',
            rateSource: 'CPWD DSR 2023 / Maharashtra PWD SSR',
            rateCompletenessStatus: 'INCOMPLETE_MISSING_RATES',
            missingRateFields: ['STR-01.labourRateInr (m3)'],
            preliminaryOnlyReason: 'Preliminary estimate only: BIM coordination failed.',
            builtUpAreaSqM: 400,
            costPerSqM: 3000,
            subtotals: [{ discipline: 'Structure', itemCount: 1, totalCost: 1200000, materialCost: 920000, labourCost: 280000, sharePct: 100 }],
            items: [{ itemCode: 'STR-01', discipline: 'Structure', ifcClass: 'IfcBeam', description: 'Concrete M40', storyScope: 'All', quantity: 100, unit: 'm3', materialRate: 7050, labourRate: 0, unitRate: 7050, materialCost: 705000, labourCost: 0, totalCost: 705000, currency: 'INR' }],
            csvContent: '',
          },
          metrics: { uniqueIfcEntities: 10, uniqueGlobalIds: 10, ifcClassDistribution: {}, flatSlopeGravityRuns: 0, fakeSyntheticSleeves: 0, approvedSleeveCount: 0, rerouteRequiredSleeveCount: 0, basementAcUnitCount: 0, minHvElvSeparationMm: 220, minConduitBendRadiusMm: 100, voidSprinklerActive: false, corridorAlignmentRatio: 1 },
          ifcVerification: { compilerEngine: 'typescript-ifc4-fallback', schema: 'IFC4', ifcLiteVerified: true, completeness: 'complete', entityCount: 10, storeyCount: 4, elementCount: 10, classCounts: {}, diagnostics: [] },
          ifcByteLength: 2048,
          minHeadroomMm: 2402,
        }),
      })),
    );

    await act(async () => {
      root.render(<BimMepWorkspace building={b} activeFloorId="floor_typical_01" />);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const boqBtn = Array.from(host.querySelectorAll('button')).find((el) => el.textContent?.includes('5D Cost'));
    expect(boqBtn).toBeTruthy();
    await act(async () => {
      boqBtn!.click();
    });

    expect(host.querySelector('[data-testid="bim-boq-preliminary-warning"]')?.textContent).toContain('Preliminary');
    expect(host.querySelector('[data-testid="bim-boq-incomplete-warning"]')?.textContent).toContain('STR-01.labourRateInr');
    expect(host.querySelector('[data-testid="bim-boq-material-labour-split"]')?.textContent).toContain('Material Supply');
    expect(host.querySelector('[data-testid="bim-boq-rate-provenance"]')?.textContent).toContain('2026-10-01');
  });
});
