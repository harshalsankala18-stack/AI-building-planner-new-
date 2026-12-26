import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_AMENITIES, DEFAULT_STILT_AMENITIES, DEFAULT_TERRACE_AMENITIES, Direction, type BuildingShape, type MultiSheetApartmentConfig } from '@ai-floor-planner/core';
import { solveMultiSheetApartmentProject } from '@ai-floor-planner/planning-engine';
import {
  analyzeFrame,
  buildingToFrame,
  buildPart2Outputs,
  convergeStructuralDesignTo85Plus,
  evaluateStructuralDesign,
  scoreStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { structuralDetailingToDxf } from '@ai-floor-planner/interop/dxf';

const REQUIRED_DXF_LAYERS = [
  'S-GRID',
  'S-GRID-BUBBLE',
  'S-COL-OUTLINE',
  'S-COL-HATCH',
  'S-COL-MARK',
  'S-FTG-PCC',
  'S-FTG-BASE',
  'S-FTG-PEDESTAL',
  'S-FTG-MARK',
  'S-CORE-WALL',
  'S-BEAM-OUTLINE',
  'S-BEAM-MARK',
  'S-SLAB-MARK',
  'S-SLAB-SPAN',
  'S-DETAIL',
  'S-SCHEDULE',
] as const;

const LEGACY_FORBIDDEN = ['ABBAD', 'PATANGE', 'CHAKARWADI', 'ANDHARE', 'RAHUL BORA', 'BEED', 'MAJALGAON', 'AKOLA'];

const CASES: ReadonlyArray<{
  readonly label: string;
  readonly shape: BuildingShape;
  readonly typicalFloors: number;
  readonly sbcKnM2: number;
  readonly archetypeId?: 'residential_apartment' | 'commercial_office';
  readonly liveLoadKnM2?: number;
  readonly concreteGrade?: 'M25' | 'M30' | 'M35';
}> = [
  { label: 'Rectangular G+4', shape: 'rectangular', typicalFloors: 4, sbcKnM2: 200 },
  { label: 'L-Shape G+5', shape: 'l_shape', typicalFloors: 5, sbcKnM2: 200 },
  { label: 'H-Shape G+7', shape: 'h_shape', typicalFloors: 7, sbcKnM2: 220 },
  { label: 'Y-Shape 8F', shape: 'y_shape_triwing', typicalFloors: 7, sbcKnM2: 220 },
  { label: 'Triangle 6F', shape: 'triangle_wedge', typicalFloors: 5, sbcKnM2: 200 },
  { label: 'Commercial 10F', shape: 'rectangular', typicalFloors: 9, sbcKnM2: 240, archetypeId: 'commercial_office', liveLoadKnM2: 4.0, concreteGrade: 'M35' },
];

describe('Universal 6-Shape End-to-End Matrix: Geometry + Level-PCC Stepped + Score > 85 + ezdxf CAD + WFR', () => {
  it('passes all universal invariants across all 6 diverse multi-shape projects', async () => {
    const solverUrl = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';
    let pythonOnline = false;
    try {
      const h = await fetch(`${solverUrl}/health`, { signal: AbortSignal.timeout(1500) });
      pythonOnline = h.ok;
    } catch {
      pythonOnline = false;
    }

    const summaryRows: Array<Record<string, unknown>> = [];

    for (const tc of CASES) {
      const cfg: MultiSheetApartmentConfig = {
        projectName: `Vanto ${tc.label}`,
        plotWidthMm: 46000,
        plotDepthMm: 35000,
        roadWidthMm: 12000,
        roadAccessSides: [Direction.North],
        setbacksMm: { front: 3500, rear: 2500, left: 2500, right: 2500 },
        areaMode: 'auto_built_up',
        lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
        jurisdiction: 'pune_pmc',
        verticalStackType: 'STILT_PLUS_N',
        numTypicalFloors: tc.typicalFloors,
        flatsPerFloor: 4,
        buildingShape: tc.shape,
        interFlatOtsMode: 'compact_ots',
        includeStudyRoom: false,
        includeSeparateDining: tc.shape === 'y_shape_triwing' || tc.shape === 'rectangular',
        units: [1, 2, 3, 4].map(unitIndex => ({ unitIndex, bhkType: '2BHK', hasUtilityBalcony: true })),
        siteAmenities: DEFAULT_SITE_AMENITIES,
        stiltAmenities: DEFAULT_STILT_AMENITIES,
        terraceAmenities: DEFAULT_TERRACE_AMENITIES,
        parkingMode: 'STILT_ONLY',
      };

      const solved = solveMultiSheetApartmentProject(cfg);
      const building = solved.building;
      const resFloor = building.floors.find(f => f.floorUse === 'RESIDENTIAL')!;
      if (tc.archetypeId !== 'commercial_office') {
        expect(resFloor.openingAudit?.livingWfrPct ?? 0).toBeGreaterThanOrEqual(10);
        expect(resFloor.openingAudit?.livingOperablePct ?? 0).toBeGreaterThanOrEqual(8);
      }

      const baseOpts = {
        designCode: 'IS_456_1893',
        seismicZone: 'III',
        concreteGrade: tc.concreteGrade ?? 'M30',
        steelGrade: 'Fe500',
        sbcKnM2: tc.sbcKnM2,
        ...(tc.archetypeId ? { archetypeId: tc.archetypeId } : {}),
        ...(tc.liveLoadKnM2 ? { liveLoadKnM2: tc.liveLoadKnM2 } : {}),
      } as const;

      const derived0 = buildingToFrame(building, baseOpts);
      expect(derived0.geometryAudit.columnsIntrudingLifts).toBe(0);
      expect(derived0.geometryAudit.columnsIntrudingStairs).toBe(0);
      expect(derived0.geometryAudit.columnsIntrudingDucts).toBe(0);
      expect(derived0.geometryAudit.columnsInCourtyard).toBe(0);
      expect(derived0.geometryAudit.xOrientedCols + derived0.geometryAudit.angledCols).toBeGreaterThanOrEqual(1);
      expect(derived0.geometryAudit.yOrientedCols + derived0.geometryAudit.angledCols).toBeGreaterThanOrEqual(1);

      const a0 = await analyzeFrame(derived0.frame, 'builtin-fea');
      const e0 = evaluateStructuralDesign(derived0, a0);
      const r0 = scoreStructuralDesign(e0, building);

      const conv = await convergeStructuralDesignTo85Plus(
        building,
        { options: baseOpts, derived: derived0, analysis: a0, evaluation: e0, rating: r0 },
        { maxPasses: 6, targetMinScore: 86, verifyBackend: 'builtin-fea' },
      );

      expect(conv.rating.totalScore).toBeGreaterThan(85);
      expect(conv.evaluation.maxDriftRatio).toBeLessThanOrEqual(0.004);
      const roof = conv.derived.levels.at(-1)!;
      if (roof.isUnframedLevel && !roof.isBareRoofDatum && roof.nodeIds.length === 0 && roof.floorUse === 'ROOF') {
        expect(conv.evaluation.overallStatus).toBe('FAIL');
        expect(conv.rating.readinessStatus).not.toBe('CONSTRUCTION_READY');
        expect(conv.rating.vetoGates.find(g => g.id === 'drift_wind_seismic')?.passed).toBe(false);
        expect(conv.audit.converged).toBe(false);
        expect(conv.evaluation.irregularity.warnings.some(w => w.includes('no analysis nodes'))).toBe(true);
        if (!roof.seismicWeightKn && !roof.lateralForceKn) {
          expect(conv.evaluation.stories.map(s => s.storyIndex)).toEqual(
            conv.derived.levels.slice(0,-1).map(l => l.storyIndex));
        }
      }
      expect(conv.evaluation.ductileAudit.strongColumnWeakBeamPassPct).toBe(100);

      const p2 = buildPart2Outputs(building, conv.derived, conv.analysis, conv.evaluation, conv.rating, { sbcKnM2: tc.sbcKnM2 });
      expect(p2.foundation.footingBottomVarianceMm).toBe(0);
      for (const ftg of p2.foundation.footings) {
        expect(ftg.baseBottomElevationMm).toBe(p2.foundation.uniformPccTopElevationMm);
      }

      const tsDxf = structuralDetailingToDxf(building, {
        ...conv.evaluation,
        shearWallSegments: conv.derived.shearWalls,
        structuralRating: conv.rating,
        part2Foundations: p2.canonical.foundations,
      });
      for (const lyr of REQUIRED_DXF_LAYERS) {
        expect(tsDxf.layerNames).toContain(lyr);
      }
      expect(tsDxf.entityCount).toBeGreaterThan(100);
      for (const bad of LEGACY_FORBIDDEN) {
        expect(tsDxf.dxfText.toUpperCase()).not.toContain(bad);
      }

      let pyDxfEntities = tsDxf.entityCount;
      let pyDxfLayers = tsDxf.layerCount;
      if (pythonOnline) {
        const resp = await fetch(`${solverUrl}/cad/structural-dxf`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...conv.evaluation,
            buildingName: building.name,
            shearWallSegments: conv.derived.shearWalls,
            structuralRating: conv.rating,
            foundations: p2.canonical.foundations,
          }),
        });
        expect(resp.ok).toBe(true);
        const pyJson = (await resp.json()) as {
          dxfText: string;
          entityCount: number;
          layerCount: number;
          layerNames: string[];
          auditErrors: number;
        };
        expect(pyJson.auditErrors).toBe(0);
        expect(pyJson.layerCount).toBeGreaterThanOrEqual(16);
        for (const lyr of REQUIRED_DXF_LAYERS) expect(pyJson.layerNames).toContain(lyr);
        expect(pyJson.dxfText).toContain('DIMENSION');
        expect(pyJson.dxfText).toContain('HATCH');
        for (const bad of LEGACY_FORBIDDEN) {
          expect(pyJson.dxfText.toUpperCase()).not.toContain(bad);
        }
        pyDxfEntities = pyJson.entityCount;
        pyDxfLayers = pyJson.layerCount;
      }

      summaryRows.push({
        label: tc.label,
        stories: conv.derived.levels.length,
        beforeScore: r0.totalScore,
        finalScore: conv.rating.totalScore,
        passes: conv.audit.optimizerPasses,
        drift: Number(conv.evaluation.maxDriftRatio.toFixed(5)),
        xCols: derived0.geometryAudit.xOrientedCols,
        yCols: derived0.geometryAudit.yOrientedCols,
        angledCols: derived0.geometryAudit.angledCols,
        liftIntrusions: derived0.geometryAudit.columnsIntrudingLifts,
        stairIntrusions: derived0.geometryAudit.columnsIntrudingStairs,
        footingVarianceMm: p2.foundation.footingBottomVarianceMm,
        dxfLayers: pyDxfLayers,
        dxfEntities: pyDxfEntities,
        livingWfrPct: Number((resFloor.openingAudit?.livingWfrPct ?? 0).toFixed(1)),
      });
    }

    console.info('UNIVERSAL_6_SHAPE_MATRIX=' + JSON.stringify(summaryRows));
  }, 180_000);
});
