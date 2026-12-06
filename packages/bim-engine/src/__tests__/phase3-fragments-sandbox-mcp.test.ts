import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  callPythonIfcMcp,
  compileIfcToFragments,
  createVantoBimMcpServer,
  inspectFragmentsBuffer,
  orchestrateBimCopilot,
  runSandboxedBimQuery,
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
  const floorId = `floor_p3_${level}`;
  return {
    id: floorId,
    buildingId: 'bldg_phase3_test',
    level,
    name: level === 0 ? 'Ground Floor' : `Level ${level + 1}`,
    floorHeight,
    floorUse,
    boundary: rectPoly(0, 0, 14000, 11000),
    rooms: [
      {
        id: `living_p3_${level}`,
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
        id: `kitchen_p3_${level}`,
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
        id: `bath_p3_${level}`,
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
        roomIds: [`living_p3_${level}`],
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
        roomIds: [`kitchen_p3_${level}`],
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
        connectsRooms: [`living_p3_${level}`],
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
        roomId: `living_p3_${level}`,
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
      { id: `c2_${level}`, floorId, position: { x: 14000, y: 0 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c3_${level}`, floorId, position: { x: 0, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
      { id: `c4_${level}`, floorId, position: { x: 14000, y: 11000 }, width: 350, depth: 350, shape: ColumnShape.Rectangular, isStructural: true },
    ],
  };
}

function makeBuilding(floorCount = 2, floorHeight = 3300): Building {
  return {
    id: 'bldg_phase3_test',
    projectId: 'proj_phase3_test',
    name: 'Phase 3 Fragments & Copilot Tower',
    site: {
      id: 'site_p3',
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

describe('Phase 3: Server Fragments (.frag), QuickJS Sandbox (@ifc-lite/sandbox) & IfcMCP Copilot', () => {
  it('3.1 Server-side @thatopen/fragments compiler produces valid zlib FlatBuffers .frag using self-hosted WASM', async () => {
    const publicWasmDir = join(REPO_ROOT, 'packages', 'frontend', 'public', 'wasm');
    expect(existsSync(join(publicWasmDir, 'web-ifc.wasm'))).toBe(true);
    expect(existsSync(join(publicWasmDir, 'web-ifc-mt.wasm'))).toBe(true);

    const model = await buildFederatedBimModel({
      building: makeBuilding(),
      currency: 'INR',
      codeRegime: 'NBC_2016',
      rerouteClashes: true,
      useIfcOpenShell: true,
    });

    const fragRes = await compileIfcToFragments(model.ifcStepContent);
    expect(fragRes.format).toBe('thatopen-fragments-3.6');
    expect(fragRes.compressedByteLength).toBeGreaterThan(200);
    expect(fragRes.rawByteLength).toBeGreaterThanOrEqual(fragRes.compressedByteLength);
    expect(fragRes.metadata.guidCount).toBeGreaterThan(5);
    expect(fragRes.metadata.representationCount).toBeGreaterThan(0);

    const inspected = inspectFragmentsBuffer(fragRes.fragBytes);
    expect(inspected.guidCount).toBe(fragRes.metadata.guidCount);

    const sampleIfcPath = join(BENCHMARK_DIR, 'Simple-Scene-Sample.ifc');
    if (existsSync(sampleIfcPath)) {
      const sampleFrag = await compileIfcToFragments(readFileSync(sampleIfcPath, 'utf8'));
      expect(sampleFrag.metadata.guidCount).toBeGreaterThan(0);
    }
  }, 35_000);

  it('3.2 @ifc-lite/sandbox executes QuickJS WASM read queries and strictly blocks mutate operations', async () => {
    const model = await buildFederatedBimModel({
      building: makeBuilding(),
      currency: 'INR',
      codeRegime: 'NBC_2016',
      rerouteClashes: true,
      useIfcOpenShell: false,
    });

    const readRes = await runSandboxedBimQuery(
      model.ifcStepContent,
      `
        const all = bim.query.all();
        const walls = bim.query.byType('IfcWall');
        ({ total: all.length, walls: walls.length });
      `,
    );
    expect(readRes.permissions.query).toBe(true);
    expect(readRes.permissions.mutate).toBe(false);
    const val = readRes.value as { total: number; walls: number };
    expect(val.total).toBeGreaterThan(10);
    expect(val.walls).toBeGreaterThanOrEqual(2);

    // Explicitly verify mutate permission is denied cleanly in QuickJS sandbox
    await expect(
      runSandboxedBimQuery(
        model.ifcStepContent,
        `bim.mutate.setAttribute(1, 'Name', 'Tampered');`,
      ),
    ).rejects.toThrow(/mutate|permission|denied|undefined/i);
  }, 20_000);

  it('3.3 :8100 IfcMCP server exposes all 5 OpenBIM tools & returns verified query/quantify/clash/validate/SVG results', async () => {
    const health = await fetch(`${SOLVER_PORT_URL}/health`).then(r => r.json());
    expect(health.ifcmcpAvailable).toBe(true);

    const toolsRes = await fetch(`${SOLVER_PORT_URL}/bim/mcp/tools`).then(r => r.json());
    const toolNames = (toolsRes.tools as Array<{ name: string }>).map(t => t.name);
    expect(toolNames).toEqual(
      expect.arrayContaining(['ifc_query', 'ifc_quantify', 'ifc_clash', 'ifc_validate', 'ifc_2d_svg']),
    );

    const model = await buildFederatedBimModel({
      building: makeBuilding(),
      currency: 'INR',
      codeRegime: 'NBCS_2026',
      rerouteClashes: true,
      useIfcOpenShell: true,
    });

    const quant = await callPythonIfcMcp<{ summaryByClass: Record<string, { count: number }>; totalElements: number }>(
      'ifc_quantify',
      model.ifcStepContent,
    );
    expect(quant.totalElements).toBeGreaterThan(5);

    const query = await callPythonIfcMcp<{ totalMatched: number }>('ifc_query', model.ifcStepContent, {
      ifcClass: 'IfcWall',
    });
    expect(query.totalMatched).toBeGreaterThan(0);

    const clash = await callPythonIfcMcp<{ hardClashCount: number; geometryKernel: string }>(
      'ifc_clash',
      model.ifcStepContent,
      { toleranceMm: 15, clearanceMm: 35 },
    );
    expect(typeof clash.hardClashCount).toBe('number');
    expect(clash.geometryKernel).toBeTruthy();

    const validate = await callPythonIfcMcp<{ layer1StepSyntax: boolean; overallPassed: boolean }>(
      'ifc_validate',
      model.ifcStepContent,
      { codeRegime: 'NBCS_2026' },
    );
    expect(validate.layer1StepSyntax).toBe(true);
    expect(validate.overallPassed).toBe(true);

    const svgRes = await callPythonIfcMcp<{ elementCount: number; svg: string }>('ifc_2d_svg', model.ifcStepContent);
    expect(svgRes.elementCount).toBeGreaterThan(0);
    expect(svgRes.svg).toContain('<svg');
  }, 35_000);

  it('3.4 @modelcontextprotocol/sdk McpServer + orchestrateBimCopilot execute end-to-end grounded analysis', async () => {
    const model = await buildFederatedBimModel({
      building: makeBuilding(),
      currency: 'INR',
      codeRegime: 'NBC_2016',
      rerouteClashes: true,
      useIfcOpenShell: true,
    });

    const mcpServer = createVantoBimMcpServer(() => model.ifcStepContent);
    expect(mcpServer).toBeTruthy();

    const res = await orchestrateBimCopilot({
      question: 'Quantify concrete slabs and check IfcClash and generate a 2D SVG floor slice',
      ifcStepContent: model.ifcStepContent,
      codeRegime: 'NBC_2016',
      metrics: {
        bimScore: model.idsAudit.bimScore,
        hardClashes: model.clashes.filter(c => c.severity === 'HARD').length,
        softWarnings: model.clashes.filter(c => c.severity === 'CLEARANCE').length,
        totalBoqCost: model.boq5d.totalProjectCost,
        currency: 'INR',
        electricalKw: model.mep.schedules.electrical.totalConnectedLoadKw,
        hvacTr: model.mep.schedules.hvac.totalCoolingLoadTr,
      },
    });

    expect(res.sandboxUsed).toBe(true);
    expect(res.mcpServerAvailable).toBe(true);
    expect(res.svgPreview).toContain('<svg');
    expect(res.toolCalls.some(t => t.tool === 'ifc_sandbox_query' && t.ok)).toBe(true);
    expect(res.toolCalls.some(t => t.tool === 'ifc_quantify' && t.ok)).toBe(true);
    expect(res.toolCalls.some(t => t.tool === 'ifc_clash' && t.ok)).toBe(true);
    expect(res.toolCalls.some(t => t.tool === 'ifc_2d_svg' && t.ok)).toBe(true);
    expect(res.answer.length).toBeGreaterThan(20);
  }, 35_000);
});
