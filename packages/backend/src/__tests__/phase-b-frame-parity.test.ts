import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  ColumnShape,
  DEFAULT_SITE_AMENITIES,
  DEFAULT_STILT_AMENITIES,
  DEFAULT_TERRACE_AMENITIES,
  Direction,
  RoomType,
  createBuilding,
  createRoom,
  type Building,
  type MultiSheetApartmentConfig,
  type Point,
} from '@ai-floor-planner/core';
import { deriveUnifiedStructuralFrame } from '@ai-floor-planner/geometry-engine';
import { structuralDetailingToDxf } from '@ai-floor-planner/interop/dxf';
import { solveMultiSheetApartmentProject } from '@ai-floor-planner/planning-engine';
import { exportBuildingToGlb, projectBuildingScene } from '@ai-floor-planner/projection-3d';
import {
  analyzeFrame,
  buildingToFrame,
  evaluateFrameConnectivity,
  evaluateStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { CadExportService } from '../services/cad-export-service.js';
import { PdfExportService } from '../services/pdf-export-service.js';
import { renderConsultantConstructionPdf } from '../services/structural-construction-pdf.js';
import { createAuditC24BenchmarkBuilding } from '../../../structural-engine/src/__tests__/fixtures/audit-c24-fixture.js';

function rotatePoint(p: Point, angleDeg: number): Point {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: Math.round(p.x * c - p.y * s),
    y: Math.round(p.x * s + p.y * c),
  };
}

function makeRegularOrRotatedBuilding(projectId: string, angleDeg: number): Building {
  const localBoundary: Point[] = [
    { x: 0, y: 0 },
    { x: 12_000, y: 0 },
    { x: 12_000, y: 9000 },
    { x: 0, y: 9000 },
  ];
  const rot = (p: Point) => (angleDeg === 0 ? p : rotatePoint(p, angleDeg));
  const worldBoundary = localBoundary.map(rot);
  const uStations = [0, 4000, 8000, 12_000];
  const vStations = [0, 4500, 9000];

  const base = createBuilding({
    projectId,
    name: angleDeg === 0 ? 'Parity Rectilinear Block' : `Parity Rotated ${angleDeg}deg Block`,
    site: {
      plotWidth: 20_000,
      plotDepth: 20_000,
      roadFacing: Direction.South,
      plotBoundary: { points: worldBoundary },
    },
    floors: [0, 1].map((level) => ({
      buildingId: projectId,
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Ground' : 'First',
      floorUse: 'RESIDENTIAL' as const,
      boundary: { points: worldBoundary },
    })),
  });

  const rectPoly = (x0: number, y0: number, x1: number, y1: number) => ({
    points: [rot({ x: x0, y: y0 }), rot({ x: x1, y: y0 }), rot({ x: x1, y: y1 }), rot({ x: x0, y: y1 })],
  });

  return {
    ...base,
    floors: base.floors.map((fl) => ({
      ...fl,
      rooms: [
        {
          ...createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: 'South Hall', x: 0, y: 0, width: 12_000, height: 4500 }),
          boundary: rectPoly(0, 0, 12_000, 4500),
        },
        {
          ...createRoom({ floorId: fl.id, type: RoomType.Bedroom, name: 'North Wing', x: 0, y: 4500, width: 12_000, height: 4500 }),
          boundary: rectPoly(0, 4500, 12_000, 9000),
        },
      ],
      columns: vStations.flatMap((v, iy) =>
        uStations.map((u, ix) => ({
          id: `col_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: rot({ x: u, y: v }),
          width: 300,
          depth: 450,
          orientationDeg: angleDeg,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
      beams: [],
    })),
  };
}

function parseGlbJson(glbBytes: Uint8Array): { nodes?: Array<{ name?: string }> } {
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  const jsonLen = view.getUint32(12, true);
  const text = Buffer.from(glbBytes.subarray(20, 20 + jsonLen)).toString('utf8');
  return JSON.parse(text) as { nodes?: Array<{ name?: string }> };
}

async function extractPdfText(pdfBytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(pdfBytes);
  const pagesText: string[] = [];
  for (const page of doc.getPages()) {
    const contents = page.node.Contents();
    if (!contents) {
      pagesText.push('');
      continue;
    }
    const streamRefs = 'asArray' in contents ? contents.asArray() : [contents];
    let text = '';
    for (const ref of streamRefs) {
      const obj = doc.context.lookup(ref);
      if (obj instanceof PDFRawStream) {
        let raw = '';
        try {
          raw = inflateSync(obj.contents).toString('latin1');
        } catch {
          raw = Buffer.from(obj.contents).toString('latin1');
        }
        const unhexed = raw.replace(/<([0-9A-Fa-f]{2,})>/g, (_, hex: string) =>
          hex.length % 2 === 0 ? Buffer.from(hex, 'hex').toString('latin1') : hex,
        );
        text += raw + '\n' + unhexed;
      }
    }
    pagesText.push(text);
  }
  return pagesText;
}

function normalizeSegmentCoords(
  segs: readonly { start: { x: number; y: number }; end: { x: number; y: number } }[],
  flipY = false,
): string[] {
  let minX = Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const seg of segs) {
    minX = Math.min(minX, seg.start.x, seg.end.x);
    minY = Math.min(minY, seg.start.y, seg.end.y);
    maxY = Math.max(maxY, seg.start.y, seg.end.y);
  }
  const mapY = (y: number) => Math.round(flipY ? maxY - y : y - minY);
  return segs
    .map((seg) =>
      [
        `${Math.round(seg.start.x - minX)},${mapY(seg.start.y)}`,
        `${Math.round(seg.end.x - minX)},${mapY(seg.end.y)}`,
      ]
        .sort()
        .join('->'),
    )
    .sort();
}

function extractDxfLayerLineSegments(
  dxfText: string,
  layer: string,
): Array<{ start: Point; end: Point }> {
  const lines = dxfText.split(/\r?\n/);
  const out: Array<{ start: Point; end: Point }> = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    if (lines[i]?.trim() !== '0' || lines[i + 1]?.trim() !== 'LINE') continue;
    let entLayer = '';
    let x1 = Number.NaN;
    let y1 = Number.NaN;
    let x2 = Number.NaN;
    let y2 = Number.NaN;
    for (let j = i + 2; j < lines.length - 1; j += 2) {
      const code = lines[j]?.trim();
      const val = lines[j + 1]?.trim() ?? '';
      if (code === '0') break;
      if (code === '8') entLayer = val;
      else if (code === '10') x1 = Number(val);
      else if (code === '20') y1 = Number(val);
      else if (code === '11') x2 = Number(val);
      else if (code === '21') y2 = Number(val);
    }
    if (entLayer === layer && Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      out.push({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
    }
  }
  return out;
}

function countDxfLayerEntities(dxfText: string, layer: string, entityType?: 'LINE' | 'LWPOLYLINE'): number {
  const lines = dxfText.split(/\r?\n/);
  let count = 0;
  for (let i = 0; i < lines.length - 1; i += 2) {
    if (lines[i]?.trim() !== '0') continue;
    const ent = lines[i + 1]?.trim();
    const isTargetEntity = entityType ? ent === entityType : ent === 'LINE' || ent === 'LWPOLYLINE';
    if (!isTargetEntity) continue;
    for (let j = i + 2; j < lines.length - 1; j += 2) {
      const code = lines[j]?.trim();
      const val = lines[j + 1]?.trim();
      if (code === '0') break;
      if (code === '8' && val === layer) {
        count++;
        break;
      }
    }
  }
  return count;
}

describe('Phase B — Cross-surface structural frame parity (Solver, Plan, DXFs, S-02, GLB)', () => {
  it.each([0, 28])('matches identical orthogonal columns & beams across all 5 surfaces at %i deg orientation', async (angleDeg) => {
    const building = makeRegularOrRotatedBuilding(`phase-b-parity-${angleDeg}`, angleDeg);
    const unified = deriveUnifiedStructuralFrame(building);
    expect(unified.axes.isOrthogonalPlot).toBe(true);
    expect(Math.abs(unified.axes.angleDeg - angleDeg)).toBeLessThan(0.6);

    const floor0ColsExpected = unified.floors[0]!.columns.length;
    const floor0BeamsExpected = unified.floors[0]!.beams.length;
    const totalColsExpected = unified.floors.reduce((s, f) => s + f.columns.length, 0);
    const totalBeamsExpected = unified.floors.reduce((s, f) => s + f.beams.length, 0);
    expect(floor0ColsExpected).toBe(12);
    expect(floor0BeamsExpected).toBe(17);

    // 1. FEA Solver & Workbench structural model
    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);

    expect(evaluation.columns.length).toBe(totalColsExpected);
    expect(evaluation.beams.length).toBe(totalBeamsExpected);
    expect(evaluation.connectivityAudit.connected).toBe(true);
    expect(evaluation.connectivityAudit.floors.every((f) => f.isolatedColumnTags.length === 0)).toBe(true);
    for (const bm of evaluation.beams) {
      const dx = bm.endMm[0] - bm.startMm[0];
      const dy = bm.endMm[1] - bm.startMm[1];
      const du = Math.abs(dx * unified.axes.basisU.x + dy * unified.axes.basisU.y);
      const dv = Math.abs(dx * unified.axes.basisV.x + dy * unified.axes.basisV.y);
      expect(Math.min(du, dv)).toBeLessThanOrEqual(unified.axes.toleranceMm);
    }

    const solverFloor0Coords = normalizeSegmentCoords(
      evaluation.beams
        .filter((bm) => bm.floorIndex === 0)
        .map((bm) => ({
          start: { x: bm.startMm[0], y: bm.startMm[1] },
          end: { x: bm.endMm[0], y: bm.endMm[1] },
        })),
    );

    // 2. Structural Detailing DXF (structuralDetailingToDxf)
    const detailingDxf = structuralDetailingToDxf(building, {
      ...evaluation,
      buildingName: building.name,
    });
    const detailingText = detailingDxf.dxfText;
    // Plan columns + 1 typical column section detail box on S-COL-OUTLINE
    const detailingColCount = countDxfLayerEntities(detailingText, 'S-COL-OUTLINE', 'LWPOLYLINE') - 1;
    // Plan beams emit 2 LINE entities per beam on S-BEAM-OUTLINE (section detail uses LWPOLYLINE)
    const detailingBeamPairs = countDxfLayerEntities(detailingText, 'S-BEAM-OUTLINE', 'LINE') / 2;
    expect(detailingColCount).toBe(floor0ColsExpected);
    expect(detailingBeamPairs).toBe(floor0BeamsExpected);
    expect(detailingText).toContain(`B${floor0BeamsExpected} `);
    expect(detailingText).not.toContain(`B${floor0BeamsExpected + 1} `);

    // 3. Structural Export DXF (CadExportService drawingKind='STRUCTURAL')
    const cadService = new CadExportService();
    const structDxf = cadService.exportCad(building, 'dxf', {
      drawingKind: 'STRUCTURAL',
      includeDimensions: false,
      includeSite: false,
      includeHatches: false,
    });
    const structText = Buffer.from(structDxf.data).toString('utf8');
    expect(countDxfLayerEntities(structText, 'S-COLS')).toBe(floor0ColsExpected);
    const structBeamLines = extractDxfLayerLineSegments(structText, 'S-BEAM');
    expect(structBeamLines.length).toBe(floor0BeamsExpected);
    for (const seg of structBeamLines) {
      const dx = seg.end.x - seg.start.x;
      const dy = -(seg.end.y - seg.start.y);
      const du = Math.abs(dx * unified.axes.basisU.x + dy * unified.axes.basisU.y);
      const dv = Math.abs(dx * unified.axes.basisV.x + dy * unified.axes.basisV.y);
      expect(Math.min(du, dv)).toBeLessThanOrEqual(unified.axes.toleranceMm);
    }
    const structDxfCoords = normalizeSegmentCoords(structBeamLines, true);
    expect(structDxfCoords).toEqual(solverFloor0Coords);
    const detailingBeamLines = extractDxfLayerLineSegments(detailingText, 'S-BEAM-OUTLINE');
    for (const seg of detailingBeamLines) {
      const dx = seg.end.x - seg.start.x;
      const dy = -(seg.end.y - seg.start.y);
      const du = Math.abs(dx * unified.axes.basisU.x + dy * unified.axes.basisU.y);
      const dv = Math.abs(dx * unified.axes.basisV.x + dy * unified.axes.basisV.y);
      expect(Math.min(du, dv)).toBeLessThanOrEqual(unified.axes.toleranceMm);
    }

    // 4. Workbench Construction Drawings PDF (Sheet S-02 Framing Plan)
    const pack = evaluation.consultantDrawingPack!;
    expect(pack).toBeDefined();
    const pdfBytes = await renderConsultantConstructionPdf(evaluation, building.name, pack);
    const pageTexts = await extractPdfText(pdfBytes);
    expect(pageTexts.length).toBeGreaterThanOrEqual(2);
    const s02Text = pageTexts[1]!;
    expect(s02Text).toContain('B1');
    expect(s02Text).toContain(`B${floor0BeamsExpected}`);
    expect(s02Text).not.toContain(`B${floor0BeamsExpected + 1}`);

    // 5. Direct GLB projection (projectBuildingScene + exportBuildingToGlb)
    const scene = projectBuildingScene(building);
    const floor0Id = building.floors[0]!.id;
    const sceneCols0 = scene.meshes.filter((m) => m.floorId === floor0Id && m.kind === 'S-COLS');
    const sceneBeams0 = scene.meshes.filter((m) => m.floorId === floor0Id && m.kind === 'S-BEAM');
    expect(sceneCols0.length).toBe(floor0ColsExpected);
    expect(sceneBeams0.length).toBe(floor0BeamsExpected);
    const glbBytes = exportBuildingToGlb(building);
    const gltf = parseGlbJson(glbBytes);
    const glbColNodes = (gltf.nodes ?? []).filter((n) => (n.name ?? '').includes('S-COLS'));
    const glbBeamNodes = (gltf.nodes ?? []).filter((n) => (n.name ?? '').includes('S-BEAM'));
    // GLB extrudes structural columns & beams across framed storeys below the top roof datum (floors.length - 1)
    const framedStoreys = Math.max(1, building.floors.length - 1);
    expect(glbColNodes.length).toBe(framedStoreys * floor0ColsExpected);
    expect(glbBeamNodes.length).toBe(framedStoreys * floor0BeamsExpected);

    // 6. PdfExportService STRUCTURAL plan parity (uses unified frame cols/beams matching solver)
    const pdfService = new PdfExportService();
    const structPdf = pdfService.exportPdf(building, {
      drawingKind: 'STRUCTURAL',
      exportScope: 'all_floors',
      scale: 'FIT_TO_PAGE',
    });
    const structPdfTexts = await extractPdfText(structPdf.data);
    expect(structPdfTexts.length).toBe(building.floors.length);
    expect(structPdfTexts[0]).toContain(`C${floor0ColsExpected}`);
    expect(structPdfTexts[0]).not.toContain(`C${floor0ColsExpected + 1}`);
  });

  it('reconciles 4 solver levels against 3 GLB structural storeys and verifies DXF/S-02/GLB parity on af4f8c38 rev 1', async () => {
    const building = createAuditC24BenchmarkBuilding();

    const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    expect(evaluation.connectivityAudit.connected).toBe(true);
    expect(evaluation.overallStatus).toBe('PASS');

    // Solver has 3 full residential/stilt storeys (3*39=117 cols, 3*45=135 beams)
    // PLUS 7 OHWT columns & 8 OHWT beams on floor_terrace_03 = 124 cols, 143 beams (zero open-sky phantom members).
    expect(derived.levels).toHaveLength(4);
    expect(evaluation.columns).toHaveLength(124);
    expect(evaluation.beams).toHaveLength(143);
    expect(evaluation.columns.filter((c) => c.floorIndex === 3).map((c) => c.id)).toEqual([
      'C15_L4',
      'C16_L4',
      'C17_L4',
      'C18_L4',
      'C19_L4',
      'C20_L4',
      'C21_L4',
    ]);
    expect(evaluation.slabs.filter((s) => s.floorIndex === 3).reduce((a, s) => a + s.areaM2, 0)).toBeCloseTo(62.92, 1);

    // Structural DXF & S-02 carry exact coordinate match with solver Floor 0/1 (39 cols / 45 beams)
    const cadService = new CadExportService();
    const structDxf = cadService.exportCad(building, 'dxf', {
      drawingKind: 'STRUCTURAL',
      includeDimensions: false,
      includeSite: false,
      includeHatches: false,
    });
    const structText = Buffer.from(structDxf.data).toString('utf8');
    expect(countDxfLayerEntities(structText, 'S-COLS')).toBe(39);
    const structBeamLines = extractDxfLayerLineSegments(structText, 'S-BEAM');
    expect(structBeamLines).toHaveLength(45);
    const solverCoords = normalizeSegmentCoords(
      evaluation.beams
        .filter((b) => b.floorIndex === 0)
        .map((b) => ({
          start: { x: b.startMm[0], y: b.startMm[1] },
          end: { x: b.endMm[0], y: b.endMm[1] },
        })),
    );
    const dxfCoords = normalizeSegmentCoords(structBeamLines, true);
    expect(dxfCoords).toEqual(solverCoords);

    const pdfBytes = await renderConsultantConstructionPdf(evaluation, building.name, evaluation.consultantDrawingPack!);
    const pageTexts = await extractPdfText(pdfBytes);
    expect(pageTexts[1]!).toContain('B1');
    expect(pageTexts[1]!).toContain('B45');
    expect(pageTexts[1]!).not.toContain('B46');

    // Direct GLB Reconciliation:
    // - Lower 3 storeys (floor_stilt_00, floor_typical_01, floor_level_02) = 3*39=117 S-COLS, 3*45=135 S-BEAM
    // - floor_terrace_03 (ROOF, z=9450..12450) owns the physical roof deck slab (z=9450), rooftop walls (mumty/OHWT/parapet),
    //   6 rooftop enclosure cover slabs (mumty-cover), PLUS the 7 OHWT S-COLS and 8 OHWT S-BEAM matching solver L4!
    const scene = projectBuildingScene(building);
    const byFloorKind = (fid: string, kind: string) => scene.meshes.filter((m) => m.floorId === fid && m.kind === kind);
    expect(byFloorKind('floor_stilt_00', 'S-COLS')).toHaveLength(39);
    expect(byFloorKind('floor_stilt_00', 'S-BEAM')).toHaveLength(45);
    expect(byFloorKind('floor_typical_01', 'S-COLS')).toHaveLength(39);
    expect(byFloorKind('floor_typical_01', 'S-BEAM')).toHaveLength(45);
    expect(byFloorKind('floor_level_02', 'S-COLS')).toHaveLength(39);
    expect(byFloorKind('floor_level_02', 'S-BEAM')).toHaveLength(45);
    expect(byFloorKind('floor_terrace_03', 'S-COLS')).toHaveLength(7);
    expect(byFloorKind('floor_terrace_03', 'S-BEAM')).toHaveLength(8);
    expect(byFloorKind('floor_terrace_03', 'slab')).toHaveLength(1);
    expect(byFloorKind('floor_terrace_03', 'mumty-cover')).toHaveLength(6);
    expect(byFloorKind('floor_terrace_03', 'wall').length).toBeGreaterThan(0);

    const gltf = parseGlbJson(exportBuildingToGlb(building));
    expect((gltf.nodes ?? []).filter((n) => (n.name ?? '').includes('S-COLS'))).toHaveLength(124);
    expect((gltf.nodes ?? []).filter((n) => (n.name ?? '').includes('S-BEAM'))).toHaveLength(143);
  });

  it('produces connected orthogonal framing and solver/canonical/CAD/PDF parity for 2BHK, 3BHK, 4BHK, and mixed apartments', async () => {
    const makeCfg = (
      bhkTypes: Array<'2BHK' | '3BHK' | '4BHK'>,
      w: number,
      d: number,
      floors: number,
    ): MultiSheetApartmentConfig => ({
      projectId: `p3_${bhkTypes.join('_')}`,
      projectName: `Parity ${bhkTypes.join('+')}`,
      structuralLayoutMode: 'PROVISIONAL_EXISTING_PROFILE',
      plotWidthMm: w,
      plotDepthMm: d,
      roadWidthMm: 12000,
      roadAccessSides: [Direction.North],
      lotAllotmentMode: 'STATUTORY_SETBACK_100_PERCENT',
      jurisdiction: 'pune_pmc',
      verticalStackType: 'STILT_PLUS_N',
      numTypicalFloors: floors,
      floorToFloorHeightMm: 3000,
      stiltHeightMm: 3000,
      flatsPerFloor: bhkTypes.length as 1 | 2 | 3 | 4 | 5 | 6,
      units: bhkTypes.map((bhkType, idx) => ({ unitIndex: idx + 1, bhkType, hasUtilityBalcony: true })),
      siteAmenities: DEFAULT_SITE_AMENITIES,
      stiltAmenities: DEFAULT_STILT_AMENITIES,
      terraceAmenities: DEFAULT_TERRACE_AMENITIES,
      parkingMode: 'STILT_AND_SURFACE',
      visitorParkingPercent: 10,
      setbacksMm: { front: 3000, rear: 2000, left: 2000, right: 2000 },
      aiPrompt: 'Apartment',
    });

    const cases: Array<[string, MultiSheetApartmentConfig]> = [
      ['40x50-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 40_000, 50_000, 6)],
      ['30x40-mixed-2-3', makeCfg(['2BHK', '2BHK', '3BHK', '3BHK'], 30_000, 40_000, 2)],
      ['30x50-2BHK', makeCfg(['2BHK', '2BHK', '2BHK', '2BHK'], 30_000, 50_000, 3)],
      ['44x36-4BHK', makeCfg(['4BHK', '4BHK', '4BHK', '4BHK'], 44_000, 36_000, 3)],
    ];

    const cadService = new CadExportService();
    const pdfService = new PdfExportService();

    for (const [label, cfg] of cases) {
      const building = solveMultiSheetApartmentProject(cfg).building;
      const derived = buildingToFrame(building, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
      const unified = deriveUnifiedStructuralFrame(building);
      const conn = evaluateFrameConnectivity(derived);

      const canonBeamsTotal = building.floors.reduce((s, f) => s + (f.beams?.length ?? 0), 0);
      const unifiedBeamsTotal = unified.floors.reduce((s, f) => s + f.beams.length, 0);

      if (!conn.connected) {
        console.info('PARITY_DISCONN', label, JSON.stringify({
          strategy: building.metadata?.generationReport?.strategy,
          floors: conn.floors.map((f) => `${f.storyName}:${f.columnCount}c/${f.beamCount}b/comp[${f.components.map((c) => c.size).join(',')}]/${f.framingStatus}`),
        }));
      }
      expect(conn.connected, `${label} frame disconnected`).toBe(true);
      expect(conn.isolatedColumns, `${label} isolated columns`).toEqual([]);
      expect(conn.affectedFloors, `${label} affected floors`).toEqual([]);
      expect(derived.beams.length, `${label} solver vs unified beams mismatch`).toBe(unifiedBeamsTotal);
      expect(canonBeamsTotal, `${label} canonical vs unified beams mismatch`).toBe(unifiedBeamsTotal);

      const floor0Id = [...building.floors].sort((a, b) => a.level - b.level)[0]!.id;
      const dxf = cadService.exportCad(building, { drawingKind: 'STRUCTURAL', floorId: floor0Id });
      const dxfText = Buffer.from(dxf.data).toString('utf8');
      expect(dxfText).toContain('S-COLS');
      expect(dxfText).toContain('S-BEAM');

      const structPdf = pdfService.exportPdf(building, {
        drawingKind: 'STRUCTURAL',
        exportScope: 'all_floors',
        scale: 'FIT_TO_PAGE',
      });
      const structPdfTexts = await extractPdfText(structPdf.data);
      expect(structPdfTexts.length, `${label} PDF page count`).toBe(building.floors.length);
      expect(structPdfTexts[0]).toContain(`C${unified.floors[0]!.columns.length}`);
    }
  });
});
