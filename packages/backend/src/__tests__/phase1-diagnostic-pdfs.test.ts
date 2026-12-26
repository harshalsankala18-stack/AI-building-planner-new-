import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { inflateSync } from 'node:zlib';
import {
  analyzeFrame,
  buildConsultantDrawingPack,
  buildingToFrame,
  evaluateStructuralDesign,
  scoreStructuralDesign,
} from '@ai-floor-planner/structural-engine';
import { createAuditC24BenchmarkBuilding } from '../../../structural-engine/src/__tests__/fixtures/audit-c24-fixture.js';
import { buildFederatedBimModel } from '@ai-floor-planner/bim-engine';
import { renderConsultingDbrPdf, type DbrReportResult } from '../services/structural-dbr-pdf.js';
import { renderConsultantConstructionPdf } from '../services/structural-construction-pdf.js';
import { renderBimCoordinationPdf } from '../services/bim-coordination-pdf.js';

function decodePdfContentStream(streamText: string): string {
  const parts: string[] = [streamText];
  // pdf-lib writes WinAnsi hex strings <4449...> Tj or literal (TEXT) Tj
  for (const m of streamText.matchAll(/<([0-9A-Fa-f]{4,})>/g)) {
    const hex = m[1]!;
    if (hex.length % 2 === 0) {
      let ascii = '';
      for (let i = 0; i < hex.length; i += 2) {
        const code = Number.parseInt(hex.slice(i, i + 2), 16);
        if (code >= 32 && code <= 126) ascii += String.fromCharCode(code);
      }
      if (ascii) parts.push(ascii);
    }
  }
  return parts.join(' ');
}

async function extractPdfTextBytes(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  const chunks: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      let decoded: string;
      try {
        decoded = inflateSync(obj.contents).toString('latin1');
      } catch {
        decoded = Buffer.from(obj.contents).toString('latin1');
      }
      chunks.push(decodePdfContentStream(decoded));
    }
  }
  return chunks.join('\n');
}

describe('Phase 1 — Diagnostic PDF Watermarks & Status Banners', () => {
  it('stamps DIAGNOSTIC ONLY on DBR and S-01..S-04 Construction PDFs when structural connectivity/veto fails', async () => {
    const bld = createAuditC24BenchmarkBuilding();
    const derived = buildingToFrame(bld, { designCode: 'IS_456_2000', seismicZone: 'III', steelGrade: 'Fe500' });
    const analyzed = await analyzeFrame(derived.frame, 'builtin-fea');
    const passingEval = evaluateStructuralDesign(derived, analyzed);

    const failedEval = {
      ...passingEval,
      overallStatus: 'FAIL' as const,
      connectivityAudit: {
        connected: false,
        status: 'FAIL' as const,
        affectedFloors: [0],
        unresolvedLoadPath: 'Floor 0 Stilt disconnected components [10, 2]',
        floors: passingEval.connectivityAudit.floors.map((fl) => ({ ...fl, connected: false })),
      },
    };
    const rating = scoreStructuralDesign(failedEval, bld);
    const result: DbrReportResult = {
      ...analyzed,
      ...failedEval,
      revision: 'REV-FAIL-1',
      columnsAnalyzed: failedEval.columns.length,
      beamsAnalyzed: failedEval.beams.length,
      designStatus: 'PRELIMINARY_CODE_CHECKED',
      structuralRating: rating,
    };

    const pack = buildConsultantDrawingPack({
      derived,
      columns: failedEval.columns,
      beams: failedEval.beams,
      slabs: failedEval.slabs,
      footings: failedEval.footings,
      specialLoadPaths: failedEval.specialLoadPaths,
      ptComparison: failedEval.ptComparison,
    });
    const dbrBytes = await renderConsultingDbrPdf(result, 'Failed Frame Audit');
    const packBytes = await renderConsultantConstructionPdf(result, 'Failed Frame Audit', pack);

    const dbrText = await extractPdfTextBytes(dbrBytes);
    const packText = await extractPdfTextBytes(packBytes);

    expect(dbrText).toContain('DIAGNOSTIC ONLY');
    expect(dbrText).toContain('FAILED');
    expect(packText).toContain('DIAGNOSTIC ONLY');
    expect(packText).toContain('DO NOT ISSUE FOR CONSTRUCTION');
  });

  it('stamps DIAGNOSTIC ONLY and COORDINATION FAILED on BIM Coordination PDF when hard clashes remain', async () => {
    const bld = createAuditC24BenchmarkBuilding();
    const model = await buildFederatedBimModel({
      building: bld,
      rerouteClashes: false,
      useIfcOpenShell: false,
    });
    const hardCount = model.clashes.filter((c) => c.severity === 'HARD').length;
    expect(hardCount).toBeGreaterThan(0);

    const pdfBytes = await renderBimCoordinationPdf(model);
    const pdfText = await extractPdfTextBytes(pdfBytes);

    expect(pdfText).toContain('DIAGNOSTIC ONLY');
    expect(pdfText).toContain(`${hardCount} HARD CLASHES`);
    expect(pdfText).toContain('FAILED');
  });
});
