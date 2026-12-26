import { createServer, type Server } from 'node:http';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { createBuilding, createRoom, Direction, RoomType, ColumnShape } from '@ai-floor-planner/core';
import {
  analyzeFrame,
  buildingToFrame,
  buildConsultantDrawingPack,
  evaluateStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { renderConsultantConstructionPdf } from '../services/structural-construction-pdf.js';
import { createStructuralAnalysisRoutes } from '../api/structural-analysis-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';

function makeBuilding(projectId = 'proj-construction-pdf') {
  const b = createBuilding({
    projectId,
    name: 'Vanto Test Residency',
    site: { plotWidth: 20_000, plotDepth: 16_000, roadFacing: Direction.North },
    floors: [0, 1, 2, 3].map(level => ({
      buildingId: projectId,
      level,
      floorHeight: 3000,
      name: level === 0 ? 'Stilt' : level === 3 ? 'Terrace' : `Floor ${level}`,
      floorUse: level === 0 ? 'STILT_PARKING' : level === 3 ? 'ROOF' : 'RESIDENTIAL',
      boundary: { points: [{ x: 0, y: 0 }, { x: 16_000, y: 0 }, { x: 16_000, y: 12_000 }, { x: 0, y: 12_000 }] },
    })),
  });
  return {
    ...b,
    floors: b.floors.map(fl => ({
      ...fl,
      rooms: [
        { ...createRoom({ floorId: fl.id, type: RoomType.Lift, name: 'Lift Core', x: 6000, y: 4000, width: 2100, height: 2100 }), architecturalRole: 'LIFT_SHAFT' as const },
        { ...createRoom({ floorId: fl.id, type: RoomType.Corridor, name: 'Lift Lobby', x: 6000, y: 6100, width: 2400, height: 2000 }), architecturalRole: 'LIFT_LOBBY' as const },
      ],
      columns: [0, 8000, 16000].flatMap((x, ix) =>
        [0, 6000, 12000].map((y, iy) => ({
          id: `c_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 300,
          depth: 450,
          shape: ColumnShape.Rectangular,
          isStructural: true,
        })),
      ),
    })),
  };
}

async function extractPdfAsciiText(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const chunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      let decoded = Buffer.from(obj.contents);
      try {
        decoded = Buffer.from(inflateSync(decoded));
      } catch {
        // stream already uncompressed
      }
      const text = decoded.toString('latin1');
      const unhexed = text.replace(/<([0-9A-Fa-f]{2,})>/g, (_, hex: string) =>
        hex.length % 2 === 0 ? Buffer.from(hex, 'hex').toString('latin1') : hex,
      );
      chunks.push(text, unhexed);
    }
  }
  return chunks.join('\n');
}

describe('Vanto Consultant Construction Drawing Pack PDF (Sheets S-01 to S-04)', () => {
  const forbiddenLegacyNames = ['ABBAD', 'PATANGE', 'CHAKARWADI', 'ANDHARE', 'RAHUL BORA', 'BEED', 'MAJALGAON', 'AKOLA'];

  it('renders 4 ISO A3 landscape vector sheets cleanly in Conventional RCC and PT IS 1343 modes with zero legacy leaks', async () => {
    const bld = makeBuilding('proj-direct-pdf');
    for (const mode of ['smrf', 'pt_long_span'] as const) {
      const derived = buildingToFrame(bld, {
        designCode: 'IS_456_2000',
        seismicZone: 'III',
        concreteGrade: mode === 'pt_long_span' ? 'M35' : 'M30',
        steelGrade: 'Fe500',
        framingSystem: mode,
      });
      const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
      const evaluation = evaluateStructuralDesign(derived, analysis);
      const pack =
        evaluation.consultantDrawingPack ??
        buildConsultantDrawingPack({
          derived,
          columns: evaluation.columns,
          beams: evaluation.beams,
          slabs: evaluation.slabs,
          footings: evaluation.footings,
          specialLoadPaths: evaluation.specialLoadPaths!,
          ptComparison: evaluation.ptComparison,
        });

      const bytes = await renderConsultantConstructionPdf(
        {
          ...analysis,
          ...evaluation,
          revision: 'rev-test',
          columnsAnalyzed: evaluation.columns.length,
          beamsAnalyzed: evaluation.beams.length,
          shearWallsAnalyzed: evaluation.shearWalls.length,
          designStatus: 'PRELIMINARY_CODE_CHECKED',
        },
        bld.name,
        pack,
      );

      expect(Buffer.from(bytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
      expect(bytes.length).toBeGreaterThan(15_000);

      const loaded = await PDFDocument.load(bytes);
      expect(loaded.getPageCount()).toBe(4);
      for (const pg of loaded.getPages()) {
        const { width, height } = pg.getSize();
        expect(width).toBeGreaterThan(height);
        expect(Math.round(width)).toBe(1191);
        expect(Math.round(height)).toBe(842);
      }

      const txt = await extractPdfAsciiText(bytes);
      const { staircaseZBeam: beam, foldedStaircase: stair } = pack.slabAndStaircaseSheet;
      expect(txt).toContain(`Z-Beam ${beam.widthMm} x ${beam.waistDepthMm} mm`);
      expect(txt).toContain(`Knee anchorage ${beam.kneeLoopAnchorageMm} mm`);
      expect(txt).toContain(beam.stirrupAtKneeSpec);
      expect(txt).toContain(beam.stirrupMidspanSpec);
      expect(txt).toContain(`Folded stair waist: ${stair.waistThicknessMm} mm`);
      expect(txt).toContain(stair.foldedStepStirrupSpec);
      expect(txt).not.toMatch(/undefined|NaN/);
      expect(txt).toContain('VANTO STRUCTURAL CONSULTING DRAWINGS');
      expect(txt).toContain('SHEET S-01 OF S-04');
      expect(txt).toContain('SHEET S-02 OF S-04');
      expect(txt).toContain('SHEET S-03 OF S-04');
      expect(txt).toContain('SHEET S-04 OF S-04');
      expect(txt).toContain('125mm PCC');
      expect(txt).toContain('1st Stirrup @ 50mm');
      expect(txt).toContain('IS 2502 Bend Deductions');
      if (mode === 'pt_long_span') {
        expect(txt).toContain('PT IS 1343');
      }
      for (const bad of forbiddenLegacyNames) {
        expect(txt.toUpperCase()).not.toContain(bad);
      }
    }
  });

  describe('HTTP route /api/projects/:id/structural/construction-drawings.pdf', () => {
    const repository = { async getProjectSnapshot() { return null; } } as unknown as ProjectRepository;
    const route = createStructuralAnalysisRoutes();
    let server: Server | undefined;
    let baseUrl = '';
    const session = createDemoSession();
    const bld = makeBuilding('proj-http-const-pdf');

    beforeAll(async () => {
      registerProjectBuilding(bld.projectId, bld);
      server = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
        const readBody = () =>
          new Promise<string>(resolve => {
            let buf = '';
            req.on('data', ch => { buf += String(ch); });
            req.on('end', () => resolve(buf));
          });
        const sendJson = (r: typeof res, status: number, body: unknown) => {
          r.writeHead(status, { 'Content-Type': 'application/json' });
          r.end(JSON.stringify(body));
        };
        const handled = await route(req, res, url, readBody, sendJson, {}, repository);
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
      await new Promise<void>(resolve => {
        server!.listen(0, '127.0.0.1', () => {
          const addr = server!.address();
          if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>(resolve => server?.close(() => resolve()));
    });

    it('rejects unauthenticated requests (401) and streams 4-page PDF on authenticated POST/GET', async () => {
      const endpoint = `${baseUrl}/api/projects/${bld.projectId}/structural/construction-drawings.pdf`;
      expect((await fetch(endpoint)).status).toBe(401);

      const postRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
        body: JSON.stringify({ building: bld, floorBeamSystem: 'post_tensioned_is1343', concreteGrade: 'M35' }),
      });
      expect(postRes.status).toBe(200);
      expect(postRes.headers.get('content-type')).toContain('application/pdf');
      const postBytes = new Uint8Array(await postRes.arrayBuffer());
      const loaded = await PDFDocument.load(postBytes);
      expect(loaded.getPageCount()).toBe(4);
    }, 20_000);
  });

  it('S-02 draws beams and supporting columns for the declared level (reopened PDF vectors match Floor 1, reject Floor-0-only columns)', async () => {
    const projectId = 'proj-s02-setback-parity';
    const base = createBuilding({
      projectId,
      name: 'Two-Storey Stepped Offset Parity',
      site: { plotWidth: 22_000, plotDepth: 16_000, roadFacing: Direction.South },
      floors: [
        {
          buildingId: projectId,
          level: 0,
          floorHeight: 3000,
          name: 'Stilt Ground',
          floorUse: 'STILT_PARKING',
          boundary: { points: [{ x: 0, y: 0 }, { x: 18_000, y: 0 }, { x: 18_000, y: 12_000 }, { x: 0, y: 12_000 }] },
        },
        {
          buildingId: projectId,
          level: 1,
          floorHeight: 3000,
          name: 'First Upper',
          floorUse: 'RESIDENTIAL',
          // Stepped back at x=12000 so (18000,0), (18000,6000), (18000,12000) exist ONLY on Floor 0!
          boundary: { points: [{ x: 0, y: 0 }, { x: 12_000, y: 0 }, { x: 12_000, y: 12_000 }, { x: 0, y: 12_000 }] },
        },
      ],
    });

    const bld = {
      ...base,
      floors: [
        {
          ...base.floors[0]!,
          rooms: [createRoom({ floorId: base.floors[0]!.id, type: RoomType.Parking, name: 'Stilt Podium', x: 0, y: 0, width: 18_000, height: 12_000 })],
          columns: [0, 6000, 12_000, 18_000].flatMap((x, ix) =>
            [0, 6000, 12_000].map((y, iy) => ({
              id: `c0_${ix}_${iy}`,
              floorId: base.floors[0]!.id,
              position: { x, y },
              width: 350,
              depth: 350,
              shape: ColumnShape.Rectangular,
              isStructural: true,
            })),
          ),
        },
        {
          ...base.floors[1]!,
          rooms: [createRoom({ floorId: base.floors[1]!.id, type: RoomType.Living, name: 'Upper Residence', x: 0, y: 0, width: 12_000, height: 12_000 })],
          columns: [0, 6000, 12_000].flatMap((x, ix) =>
            [0, 6000, 12_000].map((y, iy) => ({
              id: `c1_${ix}_${iy}`,
              floorId: base.floors[1]!.id,
              position: { x, y },
              width: 350,
              depth: 350,
              shape: ColumnShape.Rectangular,
              isStructural: true,
            })),
          ),
        },
      ],
    };

    const derived = buildingToFrame(bld, {
      designCode: 'IS_456_2000',
      seismicZone: 'III',
      concreteGrade: 'M30',
      steelGrade: 'Fe500',
    });
    const analysis = await analyzeFrame(derived.frame, 'builtin-fea');
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const pack = evaluation.consultantDrawingPack!;

    // Precondition: Floor 0 has 12 columns (up to x=18000) while Floor 1 has 9 columns (up to x=12000)
    const floor0Cols = evaluation.columns.filter(c => c.floorIndex === 0);
    const floor1Cols = evaluation.columns.filter(c => c.floorIndex === 1);
    const floor1Beams = evaluation.beams.filter(b => b.floorIndex === 1);
    expect(floor0Cols).toHaveLength(12);
    expect(floor1Cols).toHaveLength(9);
    expect(pack.plinthAndFloorBeamSheet.declaredFloorIndex).toBe(1);
    expect(pack.plinthAndFloorBeamSheet.declaredStoryName).toBe('First Upper');

    const pdfBytes = await renderConsultantConstructionPdf({
      ...analysis, ...evaluation, revision: 'rev-test',
      columnsAnalyzed: evaluation.columns.length, beamsAnalyzed: evaluation.beams.length,
      shearWallsAnalyzed: evaluation.shearWalls.length, designStatus: 'PRELIMINARY_CODE_CHECKED',
    }, bld.name, pack);
    const reopened = await PDFDocument.load(pdfBytes);
    expect(reopened.getPageCount()).toBe(4);

    // Extract decoded PDF operator stream specifically for Sheet S-02 (Page 2, index 1)
    const s02Page = reopened.getPages()[1]!;
    const contents = s02Page.node.Contents();
    const refs = contents && 'asArray' in contents ? contents.asArray() : contents ? [contents] : [];
    let s02Ops = '';
    for (const ref of refs) {
      const obj = reopened.context.lookup(ref);
      if (obj instanceof PDFRawStream) {
        let rawBuf = Buffer.from(obj.contents);
        try {
          rawBuf = Buffer.from(inflateSync(rawBuf));
        } catch {
          // uncompressed stream
        }
        s02Ops += rawBuf.toString('latin1') + '\n';
      }
    }
    const decodedText =
      s02Ops +
      '\n' +
      s02Ops.replace(/<([0-9A-Fa-f]{2,})>/g, (_, hex: string) =>
        hex.length % 2 === 0 ? Buffer.from(hex, 'hex').toString('latin1') : hex,
      );
    expect(decodedText).toContain('FIRST UPPER (L2)');

    // Box 1 in renderSheetS02 covers x in [34, 524], y in [298, 808].
    // pdf-lib emits drawRectangle as a translation `1 0 0 1 x y cm` followed by `0 0 m 0 8 l 8 8 l 8 0 l h f`.
    const colCentersPdf: Array<{ cx: number; cy: number }> = [];
    const rectRegex = /0\.08 0\.11 0\.16 rg[\s\S]{0,120}?1 0 0 1 (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) cm[\s\S]{0,120}?0 0 m\s+0 8 l\s+8 8 l\s+8 0 l\s+h\s+f/g;
    for (const match of s02Ops.matchAll(rectRegex)) {
      const rx = Number(match[1]);
      const ry = Number(match[2]);
      if (rx >= 34 && rx <= 524 && ry >= 298 && ry <= 808) {
        colCentersPdf.push({ cx: rx + 4, cy: ry + 4 });
      }
    }
    expect(colCentersPdf).toHaveLength(floor1Cols.length);

    // Invert PDF coordinates back to model mm directly from drawn beam span extents (Floor 1 beams cover [0..12000] x [0..12000])
    const colXsPdf = colCentersPdf.map(p => p.cx);
    const colYsPdf = colCentersPdf.map(p => p.cy);
    const pdfMinX = Math.min(...colXsPdf);
    const pdfMaxX = Math.max(...colXsPdf);
    const pdfMinY = Math.min(...colYsPdf);
    const pdfMaxY = Math.max(...colYsPdf);
    // Floor 1 columns span 12000 x 12000 (aspect 1:1); if Floor 0 columns (18000 x 12000) were wrongly drawn, count would be 12 & aspect 1.5!
    const pdfSpanX = pdfMaxX - pdfMinX;
    const pdfSpanY = pdfMaxY - pdfMinY;
    expect(pdfSpanX / pdfSpanY).toBeCloseTo(1.0, 2);

    // Compute exact scale from Floor 1 beam segments inside Box 1 (`2.2 w ... x1 y1 m (x1 y1 m )? x2 y2 l S`)
    const beamPtsPdf: Array<{ x: number; y: number }> = [];
    const lineRegex = /2\.2 w[\s\S]{0,60}?(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+m\s+(?:-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+m\s+)?(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+l\s+S/g;
    for (const m of s02Ops.matchAll(lineRegex)) {
      const x1 = Number(m[1]), y1 = Number(m[2]), x2 = Number(m[3]), y2 = Number(m[4]);
      if (x1 > 40 && x1 < 518 && x2 > 40 && x2 < 518 && y1 > 304 && y1 < 785 && y2 > 304 && y2 < 785) {
        beamPtsPdf.push({ x: x1, y: y1 }, { x: x2, y: y2 });
      }
    }
    const bMinX = Math.min(...beamPtsPdf.map(p => p.x));
    const bMaxX = Math.max(...beamPtsPdf.map(p => p.x));
    const bMinY = Math.min(...beamPtsPdf.map(p => p.y));
    const bMaxY = Math.max(...beamPtsPdf.map(p => p.y));
    const solverBMinX = Math.min(...floor1Beams.flatMap(b => [b.startMm[0], b.endMm[0]]));
    const solverBMaxX = Math.max(...floor1Beams.flatMap(b => [b.startMm[0], b.endMm[0]]));
    const solverBMinY = Math.min(...floor1Beams.flatMap(b => [b.startMm[1], b.endMm[1]]));
    const solverBMaxY = Math.max(...floor1Beams.flatMap(b => [b.startMm[1], b.endMm[1]]));
    const scaleX = (bMaxX - bMinX) / (solverBMaxX - solverBMinX);
    const scaleY = (bMaxY - bMinY) / (solverBMaxY - solverBMinY);

    const recoveredModelCols = colCentersPdf.map(p => ({
      xMm: Math.round(solverBMinX + (p.cx - bMinX) / scaleX),
      yMm: Math.round(solverBMinY + (p.cy - bMinY) / scaleY),
    }));

    for (const expectedCol of floor1Cols) {
      const match = recoveredModelCols.find(
        rc => Math.abs(rc.xMm - expectedCol.xMm) <= 5 && Math.abs(rc.yMm - expectedCol.yMm) <= 5,
      );
      expect(match).toBeDefined();
    }
    // Verify Floor-0-only column positions (x = 18000) are NOT drawn on Floor 1 sheet S-02
    for (const rc of recoveredModelCols) {
      expect(rc.xMm).toBeLessThanOrEqual(12_005);
    }
  });
});
