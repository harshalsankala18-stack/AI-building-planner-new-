import { createServer, type Server } from 'node:http';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import {
  ColumnShape,
  Direction,
  RoomType,
  createBuilding,
  createRoom,
  type Building,
  type Floor,
} from '@ai-floor-planner/core';
import {
  buildingToFrame,
  buildPart2Outputs,
  evaluateStructuralDesign,
  scoreStructuralDesign,
  solveFrame,
} from '@ai-floor-planner/structural-engine';
import { structuralDetailingToDxf } from '@ai-floor-planner/interop/dxf';
import { renderConsultantConstructionPdf } from '../services/structural-construction-pdf.js';
import { createStructuralAnalysisRoutes } from '../api/structural-analysis-routes.js';
import { registerProjectBuilding } from '../api/pascal-scene-routes.js';
import { createDemoSession } from '../api/auth-routes.js';
import type { ProjectRepository } from '../persistence/project-repository.js';

function makePadApartment(projectId = 'proj-phase5-dxf-pdf'): Building {
  const b = createBuilding({
    projectId,
    name: 'Phase 5 Parity Residency',
    site: {
      plotWidth: 24_000,
      plotDepth: 20_000,
      roadFacing: Direction.North,
      plannedFloorCount: 3,
      setbacks: { front: 3000, rear: 3000, left: 3000, right: 3000 },
    },
    floors: [0, 1, 2].map((level) => ({
      buildingId: projectId,
      level,
      floorHeight: 3000,
      name: level === 2 ? 'Terrace' : `Floor ${level + 1}`,
      floorUse: (level === 2 ? 'ROOF' : 'RESIDENTIAL') as NonNullable<Floor['floorUse']>,
      boundary: { points: [{ x: 0, y: 0 }, { x: 18_000, y: 0 }, { x: 18_000, y: 14_000 }, { x: 0, y: 14_000 }] },
    })),
  });
  return {
    ...b,
    floors: b.floors.map((fl) => ({
      ...fl,
      rooms:
        fl.floorUse === 'ROOF'
          ? []
          : [createRoom({ floorId: fl.id, type: RoomType.LivingRoom, name: 'Hall', x: 0, y: 0, width: 18_000, height: 14_000 })],
      columns: [1000, 6500, 11_500, 17_000].flatMap((x, ix) =>
        [1000, 7000, 13_000].map((y, iy) => ({
          id: `c_${fl.level}_${ix}_${iy}`,
          floorId: fl.id,
          position: { x, y },
          width: 350,
          depth: 450,
          shape: ColumnShape.Rectangle,
          isStructural: true,
        })),
      ),
    })),
  };
}

async function extractPdfAscii(bytes: Uint8Array): Promise<string> {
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

describe('Phase 5 — Cross-surface footing ID, schedule, S-01 PDF, DXF and API parity', () => {
  it('reconciles footing tags, 3D elements, BBS, S-01 PDF, and detailing DXF from one Part 2 model', async () => {
    const bld = makePadApartment();
    const derived = buildingToFrame(bld, { sbcKnM2: 360, footingProfile: 'stepped' });
    const analysis = solveFrame(derived.frame);
    const evaluation = evaluateStructuralDesign(derived, analysis);
    const rating = scoreStructuralDesign(evaluation, bld);
    const part2 = buildPart2Outputs(bld, derived, analysis, evaluation, rating);

    const expectedTags = part2.foundation.footings.map((f) => f.tag);
    expect(expectedTags.length).toBe(12);
    expect(evaluation.footings.map((f) => f.footingId)).toEqual(expectedTags);
    expect(evaluation.consultantDrawingPack.centerlineAndFootingSheet.rows.map((r) => r.footingId)).toEqual(expectedTags);

    const bbsFootingTags = new Set(
      evaluation.bbs.entries.filter((e) => e.memberType === 'Footing').map((e) => e.memberTag),
    );
    const concrete3dTags = new Set(
      evaluation.structural3dModel.concreteElements.filter((e) => e.memberType === 'FOOTING').map((e) => e.id),
    );
    for (const tag of expectedTags) {
      expect(bbsFootingTags.has(tag)).toBe(true);
      expect(concrete3dTags.has(tag)).toBe(true);
    }

    const pdfBytes = await renderConsultantConstructionPdf(
      {
        ...analysis,
        ...evaluation,
        revision: evaluation.revision ?? 'REV-1',
        columnsAnalyzed: evaluation.columns.length,
        beamsAnalyzed: evaluation.beams.length,
        shearWallsAnalyzed: evaluation.shearWalls.length,
        designStatus: 'PRELIMINARY_CODE_CHECKED',
      },
      bld.name,
      evaluation.consultantDrawingPack,
    );
    const pdfText = await extractPdfAscii(pdfBytes);
    for (const tag of expectedTags) {
      expect(pdfText).toContain(tag);
    }

    const dxfOut = structuralDetailingToDxf(bld, {
      ...evaluation,
      boundsMm: derived.boundsMm,
      designCode: derived.designCode,
      seismicZone: derived.seismicZone,
      concreteGrade: derived.concreteGrade,
      steelGrade: derived.steelGrade,
      sbcKnM2: derived.sbcKnM2,
      shearWallSegments: [],
      part2Foundations: part2.canonical.foundations,
      structuralRating: rating,
    } as Parameters<typeof structuralDetailingToDxf>[1]);
    expect(dxfOut.dxfText).toContain('S-FTG-PCC');
    expect(dxfOut.dxfText).toContain('S-FTG-BASE');
    expect(dxfOut.dxfText).toContain('S-FTG-PEDESTAL');
    expect(dxfOut.dxfText).toContain('S-FTG-MARK');
    for (const tag of expectedTags) {
      expect(dxfOut.dxfText).toContain(tag);
    }
  });

  describe('HTTP route /api/projects/:id/structural/analyze honors footingProfile preference and returns 3-profile comparison', () => {
    const bld = makePadApartment('proj-phase5-http-footing');
    const repository = { async getProjectSnapshot() { return null; } } as unknown as ProjectRepository;
    const route = createStructuralAnalysisRoutes();
    const session = createDemoSession();
    let server: Server | undefined;
    let baseUrl = '';

    beforeAll(async () => {
      registerProjectBuilding(bld.projectId, bld);
      server = createServer(async (req, res) => {
        const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
        const readBody = () =>
          new Promise<string>((resolve) => {
            let buf = '';
            req.on('data', (ch) => { buf += String(ch); });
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
      await new Promise<void>((resolve) => {
        server!.listen(0, '127.0.0.1', () => {
          const addr = server!.address();
          if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
    });

    it('switches between stepped and sloped profiles and keeps foundationSummary & part2.foundation synced', async () => {
      const url = `${baseUrl}/api/projects/${bld.projectId}/structural/analyze`;
      const callProfile = async (footingProfile: 'stepped' | 'sloped') => {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
          body: JSON.stringify({ building: bld, sbcKnM2: 360, footingProfile }),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as {
          foundationSummary: {
            footingProfile?: string;
            estimatedSettlementMm: number | null;
            selectedType: string;
            sbcKnM2: number;
          };
          boq: { footingsConcreteM3: number };
          part2: {
            foundation: {
              footingProfile: string;
              concreteM3: number;
              maxSettlementMm: number | null;
              isolatedProfileComparison: Array<{ profile: string; concreteM3: number; installedCostInr: number }>;
            };
          };
        };
      };

      const stepped = await callProfile('stepped');
      const sloped = await callProfile('sloped');
      expect(stepped.foundationSummary.footingProfile).toBe('stepped');
      expect(stepped.part2.foundation.footingProfile).toBe('stepped');
      expect(stepped.foundationSummary.estimatedSettlementMm).toBeNull();
      expect(stepped.part2.foundation.maxSettlementMm).toBeNull();
      expect(stepped.boq.footingsConcreteM3).toBeCloseTo(stepped.part2.foundation.concreteM3, 3);

      expect(sloped.foundationSummary.footingProfile).toBe('sloped');
      expect(sloped.part2.foundation.footingProfile).toBe('sloped');
      expect(sloped.boq.footingsConcreteM3).toBeCloseTo(sloped.part2.foundation.concreteM3, 3);
      expect(sloped.part2.foundation.isolatedProfileComparison.map((r) => r.profile)).toEqual(['stepped', 'uniform', 'sloped']);
    }, 20_000);
  });
});
