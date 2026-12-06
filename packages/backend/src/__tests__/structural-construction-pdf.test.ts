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
    });
  });
});
