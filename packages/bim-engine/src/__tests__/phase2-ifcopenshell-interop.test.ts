import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openModel } from '@ifc-lite/sdk/headless';
import { describe, expect, it } from 'vitest';
import {
  ColumnShape,
  DaylightLevel,
  Direction,
  DoorType,
  PlotShape,
  PrivacyLevel,
  RoomType,
  StairType,
  SwingDirection,
  WallType,
  WindowType,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import {
  buildFederatedBimModel,
  exportBcf3Native,
  exportClashesToBcfZip,
  exportCobie19Workbook,
  parseExternalIfc,
  runIfcClashNative,
  runIfcDiffNative,
  runIfcPatchNative,
  runIfcTesterIds,
  validateIfc4Layers,
} from '../index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const BENCHMARK_DIR = join(REPO_ROOT, '.cache', 'bim-benchmarks');
const SOLVER_PORT_URL = process.env.STRUCTURAL_SOLVER_URL || 'http://127.0.0.1:8100';

function rectPoly(x: number, y: number, w: number, h: number) {
  return {
    points: [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ],
  };
}

function makeFloor(level: number, floorHeight: number, floorUse: Floor['floorUse'] = 'RESIDENTIAL'): Floor {
  const floorId = `floor_p2_${level}`;
  return {
    id: floorId,
    buildingId: 'bldg_phase2_test',
    level,
    name: level === 0 ? 'Ground Floor' : `Level ${level + 1}`,
    floorHeight,
    floorUse,
    boundary: rectPoly(0, 0, 14000, 11000),
    rooms: [
      {
        id: `living_p2_${level}`,
        floorId,
        type: RoomType.Living,
        name: 'Living Room',
        boundary: rectPoly(0, 0, 7000, 5500),
        x: 0,
        y: 0,
        width: 7000,
        height: 5500,
        rotation: 0,
        area: 38.5,
        priority: 1,
        tags: [],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.High,
        privacyRequirement: PrivacyLevel.Low,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `kitchen_p2_${level}`,
        floorId,
        type: RoomType.Kitchen,
        name: 'Kitchen',
        boundary: rectPoly(0, 5500, 4500, 5500),
        x: 0,
        y: 5500,
        width: 4500,
        height: 5500,
        rotation: 0,
        area: 24.75,
        priority: 2,
        tags: ['wet'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Medium,
        privacyRequirement: PrivacyLevel.Medium,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
      {
        id: `bath_p2_${level}`,
        floorId,
        type: RoomType.Bathroom,
        name: 'Master Toilet',
        boundary: rectPoly(9500, 5500, 4500, 5500),
        x: 9500,
        y: 5500,
        width: 4500,
        height: 5500,
        rotation: 0,
        area: 24.75,
        priority: 3,
        tags: ['wet'],
        adjacencyRequirements: [],
        daylightRequirement: DaylightLevel.Low,
        privacyRequirement: PrivacyLevel.High,
        ventilationRequired: true,
        isFixed: false,
        unitId: 'UNIT-A',
      },
    ],
    walls: [
      {
        id: `wall_s_${level}`,
        floorId,
        startPoint: { x: 0, y: 0 },
        endPoint: { x: 14000, y: 0 },
        thickness: 230,
        type: WallType.External,
        wallUse: 'EXTERNAL',
        roomIds: [`living_p2_${level}`],
        hasOpening: true,
        loadBearing: true,
      },
      {
        id: `wall_int_${level}`,
        floorId,
        startPoint: { x: 4500, y: 5500 },
        endPoint: { x: 4500, y: 11000 },
        thickness: 115,
        type: WallType.Internal,
        wallUse: 'INTERNAL_PARTITION',
        roomIds: [`kitchen_p2_${level}`],
        hasOpening: false,
        loadBearing: false,
      },
    ],
    doors: [
      {
        id: `door_${level}`,
        floorId,
        wallId: `wall_s_${level}`,
        position: { x: 3500, y: 0 },
        width: 1000,
        height: 2100,
        type: DoorType.Main,
        swingDirection: SwingDirection.Inward,
        connectsRooms: [`living_p2_${level}`],
        placement: 'exterior',
      },
    ],
    windows: [
      {
        id: `win_${level}`,
        floorId,
        wallId: `wall_s_${level}`,
        position: { x: 9500, y: 0 },
        width: 1500,
        height: 1200,
        sillHeight: 900,
        type: WindowType.Sliding,
        roomId: `living_p2_${level}`,
        placement: 'exterior',
      },
    ],
    stairs: [
      {
        id: `stair_${level}`,
        floorId,
        type: StairType.DogLegged,
        boundary: rectPoly(5000, 6200, 2600, 3800),
        x: 5000,
        y: 6200,
        width: 2600,
        length: 3800,
        direction: Direction.North,
        riserCount: 18,
        riserHeight: Math.round(floorHeight / 18),
        treadDepth: 280,
        landingWidth: 1200,
        connectsFloors: [level, level + 1],
      },
    ],
    columns: [
      { id: `c1_${level}`, floorId, position: { x: 0, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c2_${level}`, floorId, position: { x: 7000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c3_${level}`, floorId, position: { x: 14000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c4_${level}`, floorId, position: { x: 0, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c5_${level}`, floorId, position: { x: 7000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c6_${level}`, floorId, position: { x: 14000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
    ],
  };
}

function makeBuilding(floorCount = 3, floorHeight = 3400): Building {
  return {
    id: 'bldg_phase2_test',
    projectId: 'proj_phase2_test',
    name: 'Phase 2 OpenBIM Interop Tower',
    site: {
      id: 'site_p2',
      plotBoundary: rectPoly(-1500, -1500, 17000, 14000),
      plotWidth: 17000,
      plotDepth: 14000,
      plotArea: 238,
      plotShape: PlotShape.Rectangular,
      orientation: 0,
      setbacks: { front: 1500, rear: 1500, left: 1500, right: 1500 },
      accessPoints: [],
      roadFacing: Direction.South,
      plannedFloorCount: floorCount,
    },
    floors: Array.from({ length: floorCount }, (_, i) => makeFloor(i, floorHeight, i === 0 ? 'STILT_PARKING' : 'RESIDENTIAL')),
    metadata: {},
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('Phase 2: Native IfcOpenShell v0.9 Sidecar, IDS 1.0, BCF 3.0, COBie 2.4 & Desktop Interop', () => {
  it('2.1 :8100 Python sidecar health reports Phase 2 engines & hybrid CGAL+OpenCASCADE kernel', async () => {
    const resp = await fetch(`${SOLVER_PORT_URL}/health`);
    expect(resp.ok).toBe(true);
    const data = (await resp.json()) as {
      phase2SidecarAvailable?: boolean;
      geometryKernel?: string;
      ifcopenshellVersion?: string;
    };
    expect(data.phase2SidecarAvailable).toBe(true);
    expect(data.geometryKernel).toBe('hybrid-cgal-simple-opencascade');
    expect(data.ifcopenshellVersion).toContain('0.9');
  });

  it('2.2 compiles IFC4 Reference View 1.2 via IfcOpenShell with CRS, Qto, 4D/5D & @ifc-lite Decimal-34 cost parity', async () => {
    const b = makeBuilding(3, 3400);
    const model = await buildFederatedBimModel({
      building: b,
      rerouteClashes: true,
      useIfcOpenShell: true,
      codeRegime: 'NBC_2016',
      currency: 'INR',
    });

    expect(model.ifcVerification.compilerEngine).toBe('ifcopenshell');
    expect(model.ifcVerification.mvd).toBe('ReferenceView_V1.2');
    expect(model.ifcVerification.ifcLiteVerified).toBe(true);
    expect(model.ifcVerification.completeness).toBe('complete');

    expect(model.ifcStepContent).toContain('ReferenceView_V1.2');
    expect(model.ifcStepContent).toContain('IFCPROJECTEDCRS');
    expect(model.ifcStepContent).toContain('IFCMAPCONVERSION');
    expect(model.ifcStepContent).toContain('IFCRELSPACEBOUNDARY');
    expect(model.ifcStepContent).toContain('IFCELEMENTQUANTITY');
    expect(model.ifcStepContent).toContain('IFCWORKSCHEDULE');
    expect(model.ifcStepContent).toContain('IFCTASK');
    expect(model.ifcStepContent).toContain('IFCCOSTSCHEDULE');
    expect(model.ifcStepContent).toContain('IFCCOSTITEM');
    expect(model.ifcStepContent).toContain('IFCCOSTVALUE');
    expect(model.ifcStepContent).not.toContain('IFCFACETEDBREP(');
    expect(model.ifcStepContent).not.toContain('IFCSURFACECURVESWEPTAREASOLID(');

    expect(model.ifcVerification.georeference?.hasGeoreference).toBe(true);
    expect(model.ifcVerification.georeference?.crsName).toBe('EPSG:32643');
    expect(model.ifcVerification.exactCostDecimal34).toBeDefined();
    expect(Math.abs(Number(model.ifcVerification.exactCostDecimal34) - model.boq5d.totalProjectCost)).toBeLessThanOrEqual(1);
    expect(model.phase2?.bcfVersion).toBe('3.0');
    expect(model.phase2?.cobieSheetCount).toBe(19);
    expect(model.phase2?.exactCostMatchesBoq).toBe(true);
  }, 30000);

  it('2.3 4-layer IFC validation passes (0 EXPRESS errors, Gherkin normative & dual NBC_2016/NBCS_2026 IDS 1.0)', async () => {
    const b = makeBuilding(3, 3400);
    const m2016 = await buildFederatedBimModel({
      building: b,
      rerouteClashes: true,
      useIfcOpenShell: true,
      codeRegime: 'NBC_2016',
    });

    const v2016 = await validateIfc4Layers(m2016.ifcStepContent, 'NBC_2016');
    expect(v2016.layer1StepSyntax).toBe(true);
    expect(v2016.layer2ExpressErrorCount).toBe(0);
    expect(v2016.layer3GherkinPassed).toBe(true);
    expect(v2016.layer4IdsPassed).toBe(true);
    expect(v2016.overallPassed).toBe(true);

    const ids2016 = await runIfcTesterIds(m2016.ifcStepContent, 'NBC_2016');
    expect(ids2016.passed).toBe(true);
    expect(ids2016.totalSpecifications).toBe(10);
    expect(ids2016.failedSpecifications).toBe(0);
    expect(ids2016.idsXml).toContain('xmlns="http://standards.buildingsmart.org/IDS"');

    // Cross-regime check: NBC_2016 model must fail NBCS_2026 CodeRegime rule, while NBCS_2026 model passes 10/10
    const crossCheck = await runIfcTesterIds(m2016.ifcStepContent, 'NBCS_2026');
    expect(crossCheck.passed).toBe(false);

    const m2026 = await buildFederatedBimModel({
      building: b,
      rerouteClashes: true,
      useIfcOpenShell: true,
      codeRegime: 'NBCS_2026',
    });
    const ids2026 = await runIfcTesterIds(m2026.ifcStepContent, 'NBCS_2026');
    expect(ids2026.passed).toBe(true);
    expect(ids2026.totalSpecifications).toBe(10);
    expect(ids2026.failedSpecifications).toBe(0);
    expect(ids2026.title).toContain('NBCS 2026');
  }, 45000);

  it('2.4 Native IfcClash reports 0 hard clashes on coordinated model AND catches intentional geometric intersection', async () => {
    const b = makeBuilding(2, 3400);
    const solid = await buildFederatedBimModel({ building: b, rerouteClashes: true, useIfcOpenShell: true });
    // Solid panels must still clash. A pipe alone never authorises cutting a hole.
    expect(solid.ifcStepContent).not.toContain('MEP Service Shaft Cutout');
    const blocked = await runIfcClashNative(solid.ifcStepContent, 15, 35);
    expect(blocked.hardClashCount).toBeGreaterThan(0);

    // This synthetic positive control specifies the two adjacent panel profiles,
    // including an internal void and a notch on each side of the panel joint.
    expect(solid.metrics.verticalRiserContacts?.length).toBeGreaterThan(0);
    const frame = structuredClone(solid.structuralEvaluation!);
    for (const panel of frame.structural3dModel.concreteElements) {
      if (panel.memberType !== 'SLAB') continue;
      if (/^S3_L/.test(panel.id)) Object.assign(panel, { footprintMm: [[
        [[0,7333],[3500,7333],[3500,8000],[3200,8000],[3200,8500],[3500,8500],[3500,11000],[0,11000],[0,7333]],
        [[1900,8000],[1900,8500],[3100,8500],[3100,8000],[1900,8000]],
        [[450,10150],[450,10550],[850,10550],[850,10150],[450,10150]],
      ]] });
      if (/^S6_L/.test(panel.id)) Object.assign(panel, { footprintMm: [[
        [[3500,7333],[7000,7333],[7000,11000],[3500,11000],[3500,8500],[3700,8500],[3700,8000],[3500,8000],[3500,7333]],
      ]] });
    }
    const coordinated = await buildFederatedBimModel({
      building: b, structuralEvaluation: frame,
      rerouteClashes: true,
      useIfcOpenShell: true,
    });
    expect(coordinated.rerouteSummary.hardClashesAfter).toBe(0);
    expect(coordinated.metrics.verticalRiserContacts).toEqual([]);
    const cleanClash = await runIfcClashNative(coordinated.ifcStepContent, 15, 35);
    expect(cleanClash.hardClashCount).toBe(0);
    expect(cleanClash.geometryKernel).toBe('hybrid-cgal-simple-opencascade');

    // Compile a colliding 2-element IFC directly via :8100 and prove IfcClash detects it honestly
    const collideResp = await fetch(`${SOLVER_PORT_URL}/bim/compile-ifc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        projectName: 'Clash Test',
        buildingName: 'Clash Building',
        storeys: [{ id: 'L0', name: 'Ground', elevationMm: 0, heightMm: 3200 }],
        elements: [
          {
            id: 'BEAM_1',
            globalId: '1A2B3C4D5E6F7G8H9I0J1K',
            ifcClass: 'IfcBeam',
            name: 'RC Beam B1',
            storeyId: 'L0',
            discipline: 'STRUCT',
            minMm: [0, 0, 2600],
            maxMm: [4000, 300, 3100],
            psetName: 'Pset_BeamCommon',
            properties: { LoadBearing: true },
          },
          {
            id: 'PIPE_1',
            globalId: '2A2B3C4D5E6F7G8H9I0J1L',
            ifcClass: 'IfcPipeSegment',
            name: '110mm SWR Pipe',
            storeyId: 'L0',
            discipline: 'PLUMBING',
            minMm: [1500, -1000, 2750],
            maxMm: [1610, 1200, 2860],
            psetName: 'Pset_VantoMepCommon',
            properties: { DiameterMm: 110 },
          },
        ],
      }),
    });
    expect(collideResp.ok).toBe(true);
    const collideData = (await collideResp.json()) as { ifcText: string };
    const hitClash = await runIfcClashNative(collideData.ifcText, 5, 25);
    expect(hitClash.hardClashCount).toBeGreaterThanOrEqual(1);
  }, 30000);

  it('2.5 IfcFM exports valid 19-sheet COBie 2.4 .xlsx workbook and BCF 3.0 emits extensions.xml + inverted visibility', async () => {
    const b = makeBuilding(2, 3400);
    const model = await buildFederatedBimModel({
      building: b,
      rerouteClashes: true,
      useIfcOpenShell: true,
    });

    const cobie = await exportCobie19Workbook(model.ifcStepContent, 'NBC_2016', model.clashes);
    expect(cobie.sheetCount).toBe(19);
    expect(cobie.sheetNames).toEqual([
      'Contact',
      'Facility',
      'Floor',
      'Space',
      'Zone',
      'Type',
      'Component',
      'System',
      'Assembly',
      'Connection',
      'Spare',
      'Resource',
      'Job',
      'Impact',
      'Document',
      'Attribute',
      'Coordinate',
      'Issue',
      'PickLists',
    ]);
    expect(cobie.buffer.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(cobie.sheetRowCounts['Facility']).toBeGreaterThanOrEqual(1);
    expect(cobie.sheetRowCounts['Component']).toBeGreaterThanOrEqual(10);

    const gidMap = new Map(model.elements.map(e => [e.id, e.globalId]));
    const sampleClash = model.clashes[0] ?? {
      id: 'CLASH-1',
      code: 'CL-101',
      severity: 'HARD' as const,
      phase: 'CORE_AND_SHELL' as const,
      pairKind: 'MEP_VS_BEAM' as const,
      storyIndex: 0,
      storyName: 'Ground Floor',
      runKey: 'Plumbing',
      levelGridKey: 'Ground',
      zoneKey: 'Core',
      elementAId: model.elements[0]!.id,
      elementAName: model.elements[0]!.name,
      elementADiscipline: model.elements[0]!.discipline,
      elementBId: model.elements[1]!.id,
      elementBName: model.elements[1]!.name,
      elementBDiscipline: model.elements[1]!.discipline,
      overlapMm: [25, 25, 25] as const,
      centerMm: [2000, 2000, 2700] as const,
      clearanceMm: -25,
      requiredClearanceMm: 35,
      description: 'Test collision',
      suggestedFix: 'Offset soffit',
    };

    const tsBcfZip = exportClashesToBcfZip([sampleClash], model.buildingName, undefined, {
      version: '3.0',
      elementGlobalIdById: gidMap,
    });
    const tsAscii = tsBcfZip.toString('utf8');
    expect(tsBcfZip.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(tsAscii).toContain('VersionId="3.0"');
    expect(tsAscii).toContain('extensions.xml');
    expect(tsAscii).toContain('Documents/');
    expect(tsAscii).toContain('ServerAssignedId="VANTO-');
    expect(tsAscii).toContain('DefaultVisibility="false"');
    expect(tsAscii).toContain('<Exceptions>');
    expect(tsAscii).toContain('IfcGuid=');

    const pyBcf = await exportBcf3Native(model.buildingName, [sampleClash], gidMap);
    expect(pyBcf.bcfVersion).toBe('3.0');
    expect(pyBcf.buffer.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(pyBcf.buffer.toString('utf8')).toContain('VersionId="3.0"');
    expect(pyBcf.buffer.toString('utf8')).toContain('extensions.xml');
  }, 30000);

  it('2.6 IfcDiff detects zero changes on identical IFC and detects element delta across revisions, plus IfcPatch runs', async () => {
    const b1 = makeBuilding(2, 3400);
    const m1 = await buildFederatedBimModel({ building: b1, rerouteClashes: true, useIfcOpenShell: true });
    const sameDiff = await runIfcDiffNative(m1.ifcStepContent, m1.ifcStepContent);
    expect(sameDiff.addedCount).toBe(0);
    expect(sameDiff.deletedCount).toBe(0);
    expect(sameDiff.changedCount).toBe(0);

    const patched = await runIfcPatchNative(m1.ifcStepContent, 'ResetAbsoluteCoordinates', ['geometry']);
    expect(patched.ifcText).toContain('ISO-10303-21');
    expect(patched.byteLength).toBeGreaterThan(1000);

    const b2: Building = {
      ...b1,
      version: 2,
      floors: b1.floors.map((f, idx) =>
        idx === 1
          ? {
              ...f,
              walls: [
                ...f.walls,
                {
                  id: 'wall_extra_p2',
                  floorId: f.id,
                  startPoint: { x: 7000, y: 1000 },
                  endPoint: { x: 11000, y: 1000 },
                  thickness: 150,
                  type: WallType.Internal,
                  wallUse: 'INTERNAL_PARTITION',
                  roomIds: [`living_p2_${idx}`],
                  hasOpening: false,
                  loadBearing: false,
                },
              ],
            }
          : f,
      ),
    };
    const m2 = await buildFederatedBimModel({ building: b2, rerouteClashes: true, useIfcOpenShell: true });
    const revDiff = await runIfcDiffNative(m1.ifcStepContent, m2.ifcStepContent);
    expect(revDiff.addedCount).toBeGreaterThanOrEqual(1);
  }, 45000);

  it('2.7 Round-trips CC BY 4.0 NIBS Duplex Apartment & buildingSMART Simple-Scene (IFC4 & IFC4X3_ADD2) via IfcOpenShell & @ifc-lite', async () => {
    const benchmarks = [
      'nibs-duplex-arch.ifc',
      'nibs-duplex-mep.ifc',
      'bsi-simple-scene-ifc4.ifc',
      'bsi-simple-scene-ifc4x3.ifc',
    ];
    for (const file of benchmarks) {
      const fullPath = join(BENCHMARK_DIR, file);
      expect(existsSync(fullPath), `Missing benchmark fixture: ${fullPath}`).toBe(true);
      const ifcText = readFileSync(fullPath, 'utf8');
      const imported = await parseExternalIfc(file, ifcText);
      expect(imported.engine).toBe('ifcopenshell');
      expect(imported.elements.length).toBeGreaterThan(0);
      expect(imported.storeys.length).toBeGreaterThan(0);

      const session = await openModel(new TextEncoder().encode(ifcText), { modelId: file, modelName: file });
      try {
        expect(session.report.completeness).toBe('complete');
        expect(session.report.malformedRecordDetected).toBe(false);
      } finally {
        session.close();
      }
    }
  }, 60000);
});
