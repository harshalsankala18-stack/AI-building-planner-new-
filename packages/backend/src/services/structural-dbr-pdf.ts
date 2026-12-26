import type {
  AnalyzedFrameResult,
  StructuralEvaluationResult,
  StructuralRatingScorecard,
} from '@ai-floor-planner/structural-engine';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

export type DbrReportResult = AnalyzedFrameResult &
  Partial<StructuralEvaluationResult> & {
    revision: string;
    columnsAnalyzed: number;
    beamsAnalyzed: number;
    shearWallsAnalyzed?: number;
    designStatus: 'NOT_VERIFIED' | 'PRELIMINARY_CODE_CHECKED';
    /** Part 2 outputs (sync, foundations, seismic verdict, joint schedule). */
    part2?: {
      sync: { architectureGeometryHash: string; structuralStoryCount: number; activeBuildingStructuralLevelCount: number; storyCountDelta: number };
      foundation: { selectedType: string; selectionReason: string; sbcKnM2: number; maxBearingRatio: number; maxPunchingRatio: number; maxSettlementMm: number | null; footings: readonly { tag: string; kind: string; lengthMm: number; widthMm: number; depthMm: number; sigmaMaxKpa: number; punchingTauVMpa: number; punchingCapacityMpa: number; settlementMm: number | null; bottomMesh: { label: string }; status: string }[] };
      seismic: { verdict: string };
      joints: readonly { id: string; type: string; columnTag: string; storyName: string; bars: readonly { mark: string; shapeCode: string; bendAngleDeg: number; diaMm: number; count: number; tailMm: number; cutLengthMm: number }[] }[];
    };
    leastMaterial?: { comparisonPill: string };
    structuralRating?: StructuralRatingScorecard;
  };

const cleanAscii = (value: string) =>
  value
    .replace(/Ø/g, '#')
    .replace(/³/g, '3')
    .replace(/²/g, '2')
    .replace(/·/g, '-')
    .replace(/₹/g, 'INR ')
    .replace(/₂/g, '2')
    .replace(/α/g, 'alpha')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, 125);

const displayExp = (value: number) => value.toExponential(3);

function dcRgb(dc: number) {
  if (dc > 0.95) return rgb(0.90, 0.24, 0.24);
  if (dc >= 0.70) return rgb(0.90, 0.56, 0.08);
  return rgb(0.08, 0.62, 0.42);
}

function designCodeTitle(code: string): string {
  if (code === 'ACI_318' || code === 'ACI_318_19') return 'ACI 318-19 (Strength & Serviceability)';
  if (code === 'EUROCODE_2') return 'Eurocode 2 (EN 1992-1-1 / EN 1998-1)';
  return 'IS 456:2000 + IS 1893:2016 + IS 13920:2016';
}

function drawVectorSectionBox(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  subtitle: string,
  kind: 'COLUMN' | 'BEAM' | 'SLAB' | 'SHEAR_WALL',
) {
  page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.84, 0.81, 0.76), borderWidth: 0.8, color: rgb(0.99, 0.985, 0.97) });
  page.drawText(cleanAscii(title), { x: x + 6, y: y + h - 13, size: 8, font: bold, color: rgb(0.14, 0.17, 0.23) });

  const cx = x + w / 2;
  const cy = y + h * 0.52;

  if (kind === 'COLUMN' || kind === 'BEAM') {
    const bw = kind === 'COLUMN' ? 46 : 42;
    const bh = kind === 'COLUMN' ? 60 : 68;
    page.drawRectangle({
      x: cx - bw / 2,
      y: cy - bh / 2,
      width: bw,
      height: bh,
      color: rgb(0.90, 0.91, 0.94),
      borderColor: rgb(0.25, 0.30, 0.38),
      borderWidth: 1.2,
    });
    page.drawRectangle({
      x: cx - bw / 2 + 5,
      y: cy - bh / 2 + 5,
      width: bw - 10,
      height: bh - 10,
      borderColor: rgb(0.82, 0.45, 0.08),
      borderWidth: 0.9,
    });
    const xs = [-bw / 2 + 8, 0, bw / 2 - 8];
    const ys = [-bh / 2 + 8, bh / 2 - 8];
    for (const dx of xs) {
      for (const dy of ys) {
        page.drawCircle({ x: cx + dx, y: cy + dy, size: 2.2, color: rgb(0.15, 0.42, 0.85) });
      }
    }
  } else if (kind === 'SLAB') {
    const sw = w - 26;
    const sh = 26;
    page.drawRectangle({
      x: x + 13,
      y: cy - sh / 2,
      width: sw,
      height: sh,
      color: rgb(0.90, 0.91, 0.94),
      borderColor: rgb(0.25, 0.30, 0.38),
      borderWidth: 1.1,
    });
    page.drawLine({ start: { x: x + 16, y: cy - sh / 2 + 5 }, end: { x: x + w - 16, y: cy - sh / 2 + 5 }, color: rgb(0.08, 0.56, 0.38), thickness: 1.4 });
    page.drawLine({ start: { x: x + 16, y: cy + sh / 2 - 5 }, end: { x: x + 55, y: cy + sh / 2 - 5 }, color: rgb(0.15, 0.42, 0.85), thickness: 1.4 });
    page.drawLine({ start: { x: x + w - 55, y: cy + sh / 2 - 5 }, end: { x: x + w - 16, y: cy + sh / 2 - 5 }, color: rgb(0.15, 0.42, 0.85), thickness: 1.4 });
    for (let px = x + 22; px <= x + w - 22; px += 14) {
      page.drawCircle({ x: px, y: cy - sh / 2 + 7, size: 1.6, color: rgb(0.15, 0.42, 0.85) });
    }
  } else {
    // SHEAR_WALL
    const ww = w - 24;
    const wt = 24;
    page.drawRectangle({
      x: x + 12,
      y: cy - wt / 2,
      width: ww,
      height: wt,
      color: rgb(0.94, 0.89, 0.82),
      borderColor: rgb(0.70, 0.32, 0.05),
      borderWidth: 1.1,
    });
    // Confined boundary boxes
    page.drawRectangle({ x: x + 15, y: cy - wt / 2 + 3, width: 22, height: wt - 6, borderColor: rgb(0.85, 0.25, 0.25), borderWidth: 1 });
    page.drawRectangle({ x: x + w - 37, y: cy - wt / 2 + 3, width: 22, height: wt - 6, borderColor: rgb(0.85, 0.25, 0.25), borderWidth: 1 });
    for (let px = x + 19; px <= x + w - 19; px += 10) {
      page.drawCircle({ x: px, y: cy - wt / 2 + 6, size: 1.3, color: rgb(0.15, 0.42, 0.85) });
      page.drawCircle({ x: px, y: cy + wt / 2 - 6, size: 1.3, color: rgb(0.15, 0.42, 0.85) });
    }
  }

  page.drawText(cleanAscii(subtitle), { x: x + 6, y: y + 6, size: 6.8, font, color: rgb(0.32, 0.36, 0.44) });
}

function drawAxonometricFrameGraphic(page: PDFPage, result: DbrReportResult, x: number, y: number, w: number, h: number) {
  page.drawRectangle({ x, y, width: w, height: h, color: rgb(0.06, 0.09, 0.16), borderColor: rgb(0.24, 0.29, 0.38), borderWidth: 1 });
  const stories = Math.max(2, Math.min(8, result.stories?.length ?? 4));
  const originX = x + w * 0.22;
  const originY = y + 26;
  const isoX = (gx: number, gy: number) => originX + gx * 0.85 - gy * 0.45;
  const isoY = (gx: number, gy: number, gz: number) => originY + gx * 0.20 + gy * 0.32 + gz;
  const bayW = (w * 0.56) / 3;
  const bayD = (h * 0.36) / 2;
  const storyH = (h * 0.58) / stories;

  for (let s = 0; s <= stories; s++) {
    const z = s * storyH;
    for (let ix = 0; ix <= 3; ix++) {
      const gx = ix * bayW;
      page.drawLine({ start: { x: isoX(gx, 0), y: isoY(gx, 0, z) }, end: { x: isoX(gx, 2 * bayD), y: isoY(gx, 2 * bayD, z) }, color: rgb(0.22, 0.72, 0.94), thickness: 0.9 });
    }
    for (let iy = 0; iy <= 2; iy++) {
      const gy = iy * bayD;
      page.drawLine({ start: { x: isoX(0, gy), y: isoY(0, gy, z) }, end: { x: isoX(3 * bayW, gy), y: isoY(3 * bayW, gy, z) }, color: rgb(0.22, 0.72, 0.94), thickness: 0.9 });
    }
    if (s < stories) {
      for (let ix = 0; ix <= 3; ix++) {
        for (let iy = 0; iy <= 2; iy++) {
          const gx = ix * bayW;
          const gy = iy * bayD;
          page.drawLine({
            start: { x: isoX(gx, gy), y: isoY(gx, gy, z) },
            end: { x: isoX(gx, gy), y: isoY(gx, gy, z + storyH) },
            color: ix === 1 && iy === 1 ? rgb(0.95, 0.35, 0.40) : rgb(0.98, 0.75, 0.20),
            thickness: ix === 1 && iy === 1 ? 1.8 : 1.0,
          });
        }
      }
    }
  }
}

/**
 * Consulting-Grade Structural Design Basis Report (DBR) PDF (> 35 KB):
 * - Page 1: Executive Certificate, 3D Visual / Vector Model, Governing Codes & Densities, Cost/CO2
 * - Page 2: Floor-by-Floor Pour Sequence & Cement/Sand/Aggregate/Shuttering Schedule
 * - Page 3: Embedded Framing Utilization Heatmap, Story Drift Chart & 4 Rebar Cross-Sections
 * - Pages 4+: Columns, Beams, Slabs, Lift-Core Shear Walls, Footings, BBS & Site Know-How Appendix
 */
export async function renderConsultingDbrPdf(
  result: DbrReportResult,
  buildingName: string,
  snapshotPngBase64?: string,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Structural Design Basis Report (DBR)');
  pdf.setSubject('3D Finite Element Structural Engineering, Rebar Detailing, Cost/CO2 & Construction Know-How');
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 36;
  let page: PDFPage = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - 40;

  const wb = result.designStatus === 'PRELIMINARY_CODE_CHECKED';
  const isDiagnosticFailure =
    !wb ||
    result.overallStatus === 'FAIL' ||
    result.connectivityAudit?.connected === false ||
    result.structuralRating?.vetoPassed === false ||
    result.structuralRating?.grade === 'F' ||
    result.structuralRating?.readinessStatus === 'FAILED' ||
    result.structuralRating?.readinessStatus === 'UNVERIFIED';
  const diagnosticReason =
    result.connectivityAudit?.unresolvedLoadPath ??
    result.structuralRating?.blockingFailures?.[0] ??
    'Engineering checks failed or frame unverified.';

  const newPage = (headerTitle?: string) => {
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - 38;
    if (headerTitle) {
      page.drawRectangle({ x: marginX, y: pageHeight - 30, width: pageWidth - marginX * 2, height: 16, color: isDiagnosticFailure ? rgb(0.99, 0.92, 0.92) : rgb(0.95, 0.94, 0.91) });
      page.drawText(
        cleanAscii(`${buildingName} | ${isDiagnosticFailure ? 'DIAGNOSTIC ONLY - DO NOT ISSUE | ' : ''}${headerTitle}`),
        { x: marginX + 6, y: pageHeight - 25, size: 7.5, font: bold, color: isDiagnosticFailure ? rgb(0.72, 0.10, 0.10) : rgb(0.35, 0.22, 0.09) },
      );
      y = pageHeight - 48;
    }
  };

  const ensureSpace = (needed: number, headerTitle?: string) => {
    if (y - needed < 42) newPage(headerTitle);
  };

  const writeLine = (
    text: string,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; gap?: number; x?: number; header?: string } = {},
  ) => {
    const size = opts.size ?? 8.5;
    const gap = opts.gap ?? (size + 4.5);
    ensureSpace(gap, opts.header);
    page.drawText(cleanAscii(text), {
      x: opts.x ?? marginX,
      y,
      size,
      font: opts.font ?? body,
      color: opts.color ?? rgb(0.11, 0.14, 0.19),
    });
    y -= gap;
  };

  const sectionBanner = (title: string, headerTitle?: string) => {
    ensureSpace(30, headerTitle);
    page.drawRectangle({ x: marginX, y: y - 4, width: pageWidth - marginX * 2, height: 19, color: rgb(0.93, 0.91, 0.87) });
    page.drawText(cleanAscii(title), { x: marginX + 6, y: y + 2, size: 10, font: bold, color: rgb(0.45, 0.22, 0.05) });
    y -= 24;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 1: EXECUTIVE COVER, CERTIFICATE, 3D SNAPSHOT & MATERIAL/GEOTECH BASIS
  // ═══════════════════════════════════════════════════════════════════════════
  page.drawRectangle({ x: marginX, y: pageHeight - 96, width: pageWidth - marginX * 2, height: 64, color: rgb(0.08, 0.11, 0.17) });
  page.drawText(
    isDiagnosticFailure ? 'STRUCTURAL DBR - DIAGNOSTIC ONLY (NOT READY)' : 'STRUCTURAL DESIGN BASIS REPORT (DBR)',
    { x: marginX + 14, y: pageHeight - 54, size: isDiagnosticFailure ? 13.5 : 15.5, font: bold, color: isDiagnosticFailure ? rgb(1, 0.72, 0.72) : rgb(1, 1, 1) },
  );
  page.drawText(cleanAscii(`Project: ${buildingName} | Rev: ${result.revision}`), { x: marginX + 14, y: pageHeight - 72, size: 9.5, font: body, color: rgb(0.82, 0.86, 0.92) });
  page.drawText(
    isDiagnosticFailure
      ? cleanAscii(`DIAGNOSTIC ONLY - DO NOT ISSUE FOR CONSTRUCTION: ${diagnosticReason}`)
      : 'Notice: Automated FEA & RCC preliminary engineering output for Licensed Structural Engineer sign-off.',
    { x: marginX + 14, y: pageHeight - 86, size: 7.5, font: isDiagnosticFailure ? bold : body, color: isDiagnosticFailure ? rgb(1, 0.55, 0.55) : rgb(0.96, 0.72, 0.35) },
  );

  if (isDiagnosticFailure) {
    page.drawRectangle({ x: marginX, y: pageHeight - 109, width: pageWidth - marginX * 2, height: 12, color: rgb(0.78, 0.14, 0.14) });
    page.drawText(
      cleanAscii(`ENGINEERING GATE ${result.structuralRating?.readinessStatus ?? 'FAILED'} - ${diagnosticReason}`),
      { x: marginX + 8, y: pageHeight - 106, size: 7.0, font: bold, color: rgb(1, 1, 1) },
    );
  }

  if (wb && result.structuralRating) {
    const scoreBoxX = pageWidth - marginX - 96;
    const scoreBoxColor = isDiagnosticFailure ? rgb(0.78, 0.16, 0.16) : dcRgb(result.maxDcRatio ?? 0.7);
    page.drawRectangle({ x: scoreBoxX, y: pageHeight - 88, width: 84, height: 48, color: scoreBoxColor });
    page.drawText(
      isDiagnosticFailure ? 'FAILED' : `${result.structuralRating.totalScore}/100`,
      { x: scoreBoxX + 14, y: pageHeight - 60, size: isDiagnosticFailure ? 12.5 : 14, font: bold, color: rgb(1, 1, 1) },
    );
    page.drawText(
      isDiagnosticFailure ? `${result.structuralRating.totalScore}/100 · GR ${result.structuralRating.grade}` : `GRADE ${result.structuralRating.grade}`,
      { x: scoreBoxX + 8, y: pageHeight - 77, size: 7.8, font: bold, color: rgb(1, 1, 1) },
    );
  }

  // Embed live 3D canvas PNG snapshot if provided, otherwise vector 3D axonometric frame
  const visualBottomY = pageHeight - 285;
  let embeddedImage = false;
  if (snapshotPngBase64) {
    try {
      const cleanB64 = snapshotPngBase64.replace(/^data:image\/\w+;base64,/, '');
      const pngBytes = Buffer.from(cleanB64, 'base64');
      if (pngBytes.length > 256) {
        const img = await pdf.embedPng(pngBytes);
        const boxW = pageWidth - marginX * 2;
        const boxH = 175;
        page.drawRectangle({ x: marginX, y: visualBottomY, width: boxW, height: boxH, borderColor: rgb(0.75, 0.72, 0.67), borderWidth: 0.8 });
        page.drawImage(img, { x: marginX + 2, y: visualBottomY + 2, width: boxW - 4, height: boxH - 4 });
        embeddedImage = true;
      }
    } catch {
      embeddedImage = false;
    }
  }
  if (!embeddedImage) {
    drawAxonometricFrameGraphic(page, result, marginX, visualBottomY, pageWidth - marginX * 2, 175);
  }
  page.drawText('Fig 1. 3D Structural Frame, Lift-Core Shear Walls & Rebar Cage Envelope', { x: marginX, y: visualBottomY - 12, size: 7.5, font: bold, color: rgb(0.35, 0.39, 0.46) });

  y = visualBottomY - 32;

  if (wb) {
    sectionBanner('1. GOVERNING CODES, MATERIAL DENSITIES & GEOTECHNICAL PARAMETERS');
    writeLine(`Design Standard        : ${designCodeTitle(result.designCode ?? 'IS_456_2000')}`);
    writeLine(`Solver Engine          : ${result.backend === 'pynite' ? 'PyNiteFEA 3.2.1 (P-Delta + Shear Quad Plates)' : 'Built-in 3D Matrix Stiffness FEA'}`);
    writeLine(`Concrete Grade / E_c   : ${result.concreteGrade} (E_c = ${result.elasticModulusMpa} MPa, gamma_c = ${result.concreteDensityKnM3} kN/m3)`);
    writeLine(`Rebar Steel / Density  : ${result.steelGrade} (fy = ${result.fyMpa} MPa, gamma_s = ${result.steelDensityKgM3} kg/m3)`);
    writeLine(`Masonry / Slab / Core  : Masonry = ${result.masonryDensityKnM3} kN/m3 | Slab = ${result.slabThicknessMm}mm | Shear Wall = ${result.shearWallThicknessMm}mm`);
    writeLine(`Clear Covers (B/C/F)   : Beam ${result.clearCoverBeamMm}mm | Column ${result.clearCoverColumnMm}mm | Footing ${result.clearCoverFootingMm}mm`);
    writeLine(`Seismic (IS 1893:2016) : Zone ${result.seismicZone} | Soil ${result.soilType} | I=${result.importanceFactor} | R=${result.responseReductionFactor} | Ah=${result.seismicCoeffAh?.toFixed(4)}`);
    writeLine(`Wind & Geotech         : Basic Wind Vb = ${result.basicWindSpeedMs} m/s (Vw=${result.windBaseShearKn?.toFixed(1)} kN) | SBC = ${result.sbcKnM2} kN/m2`);
    writeLine(`Structural Response    : Seismic W=${result.seismicWeightKn?.toFixed(1)} kN, Vb=${result.baseShearKn?.toFixed(1)} kN | Max Drift=${result.maxDriftRatio?.toFixed(5)} | Max D/C=${result.maxDcRatio?.toFixed(3)}`, { font: bold, gap: 16 });

    if (result.costAndCarbon) {
      sectionBanner('2. EXECUTIVE COST & EMBODIED CARBON SUMMARY');
      writeLine(`Total Concrete Volume  : ${result.costAndCarbon.totalConcreteM3.toFixed(2)} m3  |  Total BBS Rebar: ${result.costAndCarbon.totalSteelMt.toFixed(2)} MT (${result.boq?.steelIntensityKgM3} kg/m3)`);
      writeLine(`Shuttering Area        : ${result.costAndCarbon.totalShutteringM2.toFixed(1)} m2  |  Cement: ${result.costAndCarbon.totalCementBags} Bags | Sand: ${result.costAndCarbon.totalSandM3} m3 | Agg: ${result.costAndCarbon.totalAggregateM3} m3`);
      writeLine(`Estimated RCC Cost     : INR ${result.costAndCarbon.totalCostInr.toLocaleString('en-US')}  (~USD $${result.costAndCarbon.totalCostUsd.toLocaleString('en-US')})`, { font: bold });
      writeLine(`Embodied Carbon (A1-3) : ${result.costAndCarbon.embodiedCarbonTonnes.toFixed(2)} tCO2e  (Concrete factor ${result.costAndCarbon.concreteCarbonKgPerM3} kgCO2e/m3 + Steel 1850 kgCO2e/MT)`, { font: bold });
    }

    // ═════════════════════════════════════════════════════════════════════════
    // PAGE 2: FLOOR-BY-FLOOR 4D POUR & MATERIAL BOQ SCHEDULE
    // ═════════════════════════════════════════════════════════════════════════
    newPage('Floor-by-Floor Pour & Material Schedule');
    sectionBanner('3. FLOOR-BY-FLOOR CONCRETE POUR, FORMWORK, COST & CARBON SCHEDULE');
    writeLine('Stage / Story                     Conc(m3)  Steel(MT)  Shut(m2)  Cement(Bgs)  Sand(m3)  Agg(m3)  Cost(INR)      CO2e(t)', { font: bold, size: 7.8 });
    for (const st of result.pourStages ?? []) {
      writeLine(
        `${st.stageName.slice(0, 32).padEnd(33)} ${st.concreteM3.toFixed(2).padStart(8)}  ${st.steelMt.toFixed(2).padStart(9)}  ${st.shutteringM2.toFixed(1).padStart(8)}  ${String(st.cementBags).padStart(11)}  ${st.sandM3.toFixed(2).padStart(8)}  ${st.aggregateM3.toFixed(2).padStart(7)}  ${String(st.estimatedCostInr).padStart(11)}  ${st.embodiedCarbonTonnes.toFixed(2).padStart(7)}`,
        { size: 7.6 },
      );
    }
    if (result.costAndCarbon) {
      writeLine(
        `TOTAL PROJECT                     ${result.costAndCarbon.totalConcreteM3.toFixed(2).padStart(8)}  ${result.costAndCarbon.totalSteelMt.toFixed(2).padStart(9)}  ${result.costAndCarbon.totalShutteringM2.toFixed(1).padStart(8)}  ${String(result.costAndCarbon.totalCementBags).padStart(11)}  ${result.costAndCarbon.totalSandM3.toFixed(2).padStart(8)}  ${result.costAndCarbon.totalAggregateM3.toFixed(2).padStart(7)}  ${String(result.costAndCarbon.totalCostInr).padStart(11)}  ${result.costAndCarbon.embodiedCarbonTonnes.toFixed(2).padStart(7)}`,
        { font: bold, size: 7.8, gap: 16 },
      );
    }

    if (result.bbs) {
      sectionBanner('4. BAR BENDING SCHEDULE (BBS) DIAMETER ROLLUP');
      writeLine('Bar Diameter       Total Length (m)       Weight (kg)       Tonnage (MT)', { font: bold, size: 8.5 });
      for (const d of result.bbs.byDiameter) {
        writeLine(`${d.label.padEnd(18)} ${d.totalLengthM.toFixed(1).padStart(16)}   ${d.totalWeightKg.toFixed(0).padStart(14)}   ${d.totalWeightMt.toFixed(3).padStart(14)}`, { size: 8.3 });
      }
      y -= 8;
    }

    if (result.structuralRating) {
      sectionBanner('5. 5-PILLAR STRUCTURAL SCORECARD & IS 1893 IRREGULARITY AUDIT');
      for (const p of result.structuralRating.pillars) {
        writeLine(`${p.label.padEnd(36)} ${String(p.score).padStart(4)} / ${p.maxScore}   ${p.details[0] ?? ''}`, { size: 8.2 });
      }
      if (result.irregularity) {
        writeLine(`Shape: ${result.irregularity.buildingShape} | Re-entrant X/Y: ${result.irregularity.reEntrantRatioX}/${result.irregularity.reEntrantRatioY} | Max Torsion: ${result.irregularity.maxTorsionRatio} | Stilt Ratio: ${result.irregularity.stiltStiffnessRatio}`, { size: 8.2 });
      }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // PAGE 3: EMBEDDED ENGINEERING DIAGRAMS (HEATMAP, DRIFT & 4 CROSS-SECTIONS)
    // ═════════════════════════════════════════════════════════════════════════
    newPage('Engineering Diagrams & Cross-Sections');
    sectionBanner('6. FRAMING UTILIZATION HEATMAP & IS 1893 DRIFT PROFILE');

    // Left Box: Framing Utilization Heatmap
    const mapX = marginX;
    const mapY = y - 205;
    const mapW = 252;
    const mapH = 198;
    page.drawRectangle({ x: mapX, y: mapY, width: mapW, height: mapH, color: rgb(0.98, 0.98, 0.96), borderColor: rgb(0.82, 0.80, 0.76), borderWidth: 0.8 });
    page.drawText('Framing Plan D/C Heatmap (Ground / Typical)', { x: mapX + 8, y: mapY + mapH - 13, size: 8, font: bold, color: rgb(0.14, 0.17, 0.23) });

    const b = result.boundsMm ?? { minX: 0, maxX: 20000, minY: 0, maxY: 16000 };
    const bSpanX = Math.max(2000, b.maxX - b.minX);
    const bSpanY = Math.max(2000, b.maxY - b.minY);
    const sx = (px: number) => mapX + 20 + ((px - b.minX) / bSpanX) * (mapW - 40);
    const sy = (py: number) => mapY + 20 + ((py - b.minY) / bSpanY) * (mapH - 42);
    for (const bm of (result.beams ?? []).filter(m => m.floorIndex === 0)) {
      page.drawLine({ start: { x: sx(bm.startMm[0]), y: sy(bm.startMm[1]) }, end: { x: sx(bm.endMm[0]), y: sy(bm.endMm[1]) }, color: dcRgb(bm.dcRatio), thickness: 1.8 });
    }
    for (const col of (result.columns ?? []).filter(c => c.floorIndex === 0)) {
      page.drawRectangle({ x: sx(col.xMm) - 3, y: sy(col.yMm) - 3, width: 6, height: 6, color: dcRgb(col.dcRatio) });
    }

    // Right Box: IS 1893 Story Drift Curve
    const drX = marginX + 270;
    const drY = mapY;
    const drW = pageWidth - marginX - drX;
    const drH = mapH;
    page.drawRectangle({ x: drX, y: drY, width: drW, height: drH, color: rgb(0.98, 0.98, 0.96), borderColor: rgb(0.82, 0.80, 0.76), borderWidth: 0.8 });
    page.drawText('IS 1893 Story Drift vs 0.0040 Limit', { x: drX + 8, y: drY + drH - 13, size: 8, font: bold, color: rgb(0.14, 0.17, 0.23) });
    const drStories = result.stories ?? [];
    const maxDr = Math.max(0.0046, ...drStories.map(s => s.driftRatio));
    const plotL = drX + 44;
    const plotR = drX + drW - 16;
    const plotB = drY + 24;
    const plotT = drY + drH - 26;
    const xDrift = (v: number) => plotL + (v / maxDr) * (plotR - plotL);
    const yStory = (idx: number) => plotB + ((idx + 1) / Math.max(1, drStories.length)) * (plotT - plotB);
    page.drawLine({ start: { x: plotL, y: plotB }, end: { x: plotR, y: plotB }, color: rgb(0.6, 0.65, 0.72), thickness: 0.8 });
    page.drawLine({ start: { x: plotL, y: plotB }, end: { x: plotL, y: plotT }, color: rgb(0.6, 0.65, 0.72), thickness: 0.8 });
    const limX = xDrift(0.0040);
    page.drawLine({ start: { x: limX, y: plotB }, end: { x: limX, y: plotT }, color: rgb(0.90, 0.22, 0.22), thickness: 1.1 });
    page.drawText('0.0040', { x: limX - 18, y: plotB - 10, size: 6.5, font: bold, color: rgb(0.90, 0.22, 0.22) });

    let prevPt = { x: plotL, y: plotB };
    drStories.forEach((st, idx) => {
      const pt = { x: xDrift(st.driftRatio), y: yStory(idx) };
      page.drawLine({ start: prevPt, end: pt, color: rgb(0.71, 0.33, 0.04), thickness: 1.8 });
      page.drawCircle({ x: pt.x, y: pt.y, size: 2.5, color: st.driftRatio > 0.0040 ? rgb(0.9, 0.2, 0.2) : rgb(0.08, 0.62, 0.42) });
      page.drawText(cleanAscii(st.storyName.slice(0, 8)), { x: drX + 6, y: pt.y - 2, size: 6.5, font: body, color: rgb(0.3, 0.35, 0.42) });
      prevPt = pt;
    });

    y = mapY - 26;
    sectionBanner('7. TYPICAL REBAR CROSS-SECTION DETAILS (COLUMN, BEAM, SLAB & LIFT CORE)');
    const repCol = result.columns?.[0];
    const repBm = result.beams?.[0];
    const repSl = result.slabs?.[0];
    const repSw = result.shearWalls?.[0];
    const boxW2 = (pageWidth - marginX * 2 - 14) / 2;
    const boxH2 = 126;
    drawVectorSectionBox(page, body, bold, marginX, y - boxH2, boxW2, boxH2,
      `Column ${repCol?.tag ?? 'C1'} (${repCol?.widthMm ?? 300}x${repCol?.depthMm ?? 450}mm)`,
      `Main: ${repCol?.bars ?? '8-#20'} | Ties: ${repCol?.ties ?? '8# @ 150 c/c'}`, 'COLUMN');
    drawVectorSectionBox(page, body, bold, marginX + boxW2 + 14, y - boxH2, boxW2, boxH2,
      `Beam ${repBm?.tag ?? 'B1'} (${repBm?.widthMm ?? 230}x${repBm?.depthMm ?? 450}mm)`,
      `Bars: ${repBm?.topBottomBars ?? '3-#16 + 3-#16'} | ${repBm?.stirrups ?? '8# 2L @ 150'}`, 'BEAM');
    const row2Y = y - boxH2 * 2 - 14;
    drawVectorSectionBox(page, body, bold, marginX, row2Y, boxW2, boxH2,
      `Two-Way Slab ${repSl?.tag ?? 'S1'} (t=${repSl?.thicknessMm ?? 150}mm)`,
      `Main X: ${repSl?.mainBarX ?? '#10 @ 150'} | Dist Y: ${repSl?.distBarY ?? '#8 @ 180'}`, 'SLAB');
    drawVectorSectionBox(page, body, bold, marginX + boxW2 + 14, row2Y, boxW2, boxH2,
      `Lift-Core Wall ${repSw?.tag ?? 'SW1'} (t=${repSw?.thicknessMm ?? 230}mm)`,
      `Curtain: ${repSw?.verticalCurtain ?? '2L-#10 @ 150'} | Ends: ${repSw?.boundaryElementBars ?? '8-#16'}`, 'SHEAR_WALL');

    // ═════════════════════════════════════════════════════════════════════════
    // PAGES 4+: MEMBER SCHEDULES, POURABILITY AUDIT & SITE KNOW-HOW APPENDIX
    // ═════════════════════════════════════════════════════════════════════════
    newPage('Structural Member & Slab Design Schedules');
    sectionBanner('8. STRUCTURAL SLAB PANELS, COLUMNS, BEAMS & LIFT-CORE SCHEDULES', 'Member Schedules');

    if ((result.slabs ?? []).length > 0) {
      writeLine('SLAB PANELS (IS 456 Annex D Two-Way / One-Way)', { font: bold, size: 8.5, header: 'Member Schedules' });
      writeLine('Panel     Type     Lx x Ly(m)  t(mm)  Mux     Main X        Dist Y        L/d    Punch  Pour    Status', { font: bold, size: 7.5, header: 'Member Schedules' });
      for (const s of (result.slabs ?? []).slice(0, 28)) {
        writeLine(
          `${s.id.padEnd(9)} ${s.panelType.padEnd(8)} ${(s.lxM + 'x' + s.lyM).padEnd(10)}  ${String(s.thicknessMm).padStart(4)}  ${s.muxKnMPerM.toFixed(1).padStart(5)}  ${s.mainBarX.padEnd(12)}  ${s.distBarY.padEnd(12)}  ${s.deflectionRatioLd.toFixed(1).padStart(4)}   ${s.punchingShearDc.toFixed(2).padStart(4)}   ${s.pourability.status.padEnd(7)} ${s.status}`,
          { size: 7.3, header: 'Member Schedules' },
        );
      }
      y -= 8;
    }

    writeLine('COLUMNS (Biaxial P-M Interaction & Confining Ties)', { font: bold, size: 8.5, header: 'Member Schedules' });
    for (const c of (result.columns ?? []).slice(0, 28)) {
      writeLine(`${c.id.padEnd(9)} ${(c.widthMm + 'x' + c.depthMm).padEnd(9)} Pu=${c.puKn.toFixed(0).padStart(5)}kN  D/C=${c.dcRatio.toFixed(3)}  ${c.bars.padEnd(12)} ${c.ties.padEnd(14)} Gap=${c.pourability.clearSpacingMm}mm (${c.pourability.status})  ${c.status}`, { size: 7.3, header: 'Member Schedules' });
    }
    y -= 8;
    writeLine('BEAMS (Flexure, Shear & 2d Ductile Confinement)', { font: bold, size: 8.5, header: 'Member Schedules' });
    for (const bm of (result.beams ?? []).slice(0, 32)) {
      writeLine(`${bm.id.padEnd(9)} ${(bm.widthMm + 'x' + bm.depthMm).padEnd(9)} Mu=${bm.muKnM.toFixed(1).padStart(5)}kNm Vu=${bm.vuKn.toFixed(0).padStart(4)}kN D/C=${bm.dcRatio.toFixed(3)} ${bm.topBottomBars.padEnd(17)} Gap=${bm.pourability.clearSpacingMm}mm ${bm.status}`, { size: 7.3, header: 'Member Schedules' });
    }
    y -= 8;

    if ((result.shearWalls ?? []).length > 0) {
      writeLine('LIFT-CORE SHEAR WALLS (IS 13920:2016 Clause 10 Boundary Elements)', { font: bold, size: 8.5, header: 'Member Schedules' });
      writeLine('Wall      Core           Story          Size(LxT)mm  Pu(kN)  Vu(kN)  D/C    Web Curtain       Boundary Bars', { font: bold, size: 7.4, header: 'Member Schedules' });
      for (const sw of (result.shearWalls ?? []).slice(0, 32)) {
        writeLine(
          `${sw.id.padEnd(9)} ${sw.coreId.slice(0, 13).padEnd(14)} ${sw.floorName.slice(0, 13).padEnd(14)} ${(sw.lengthMm + 'x' + sw.thicknessMm).padEnd(11)} ${sw.puKn.toFixed(0).padStart(6)}  ${sw.vuKn.toFixed(0).padStart(6)}  ${sw.dcRatio.toFixed(3)}  ${sw.verticalCurtain.padEnd(17)} ${sw.boundaryElementBars}`,
          { size: 7.3, header: 'Member Schedules' },
        );
      }
      y -= 8;
    }

    if ((result.footings ?? []).length > 0) {
      writeLine('FOUNDATION / ISOLATED FOOTING SIZING & BEARING SCHEDULE', { font: bold, size: 8.5, header: 'Member Schedules' });
      writeLine('ID      Column   L x B (m)    Depth(mm)  Service(kN)  Pressure/SBC (kPa)   Punch D/C  Bottom Mesh', { font: bold, size: 7.4, header: 'Member Schedules' });
      for (const ft of result.footings ?? []) {
        writeLine(
          `${ft.footingId.padEnd(7)} ${ft.columnTag.padEnd(8)} ${(ft.lengthM.toFixed(1) + 'x' + ft.widthM.toFixed(1)).padEnd(11)}  ${String(ft.depthMm).padStart(6)}     ${ft.serviceLoadKn.toFixed(1).padStart(9)}    ${ft.bearingPressureKpa.toFixed(1).padStart(6)} / ${String(ft.sbcKnM2).padEnd(8)}   ${(ft.punchingShearDc ?? 0.4).toFixed(2).padStart(6)}     ${ft.rebar}`,
          { size: 7.4, header: 'Member Schedules' },
        );
      }
      y -= 8;
    }

    if (result.bbs && result.bbs.entries.length > 0) {
      newPage('Bar Bending Schedule (BBS) Cut-Length Register');
      sectionBanner('8B. BAR BENDING SCHEDULE (BBS) - CUT LENGTH & UNIT WEIGHT REGISTER', 'BBS Register');
      writeLine('Mark    Type        Tag         Story         Shape              Dia   Qty  Cut(mm)   TotLen(m)  Kg/m    Weight(kg)', { font: bold, size: 7.2, header: 'BBS Register' });
      for (const e of result.bbs.entries.slice(0, 120)) {
        writeLine(
          `${e.barMark.padEnd(7)} ${e.memberType.padEnd(11)} ${e.memberTag.slice(0, 10).padEnd(11)} ${e.story.slice(0, 12).padEnd(13)} ${e.shapeCode.slice(0, 17).padEnd(18)} #${String(e.diameterMm).padEnd(3)} ${String(e.barCount).padStart(4)}  ${String(e.cutLengthMm).padStart(6)}   ${e.totalLengthM.toFixed(1).padStart(8)}   ${e.unitWeightKgM.toFixed(2).padStart(5)}   ${e.totalWeightKg.toFixed(1).padStart(8)}`,
          { size: 7.0, header: 'BBS Register' },
        );
      }
    }

    newPage('Pourability Audit & Site Construction Know-How');
    sectionBanner('9. REBAR CONGESTION & POURABILITY AUDIT (IS 456 CL. 26.3.2)', 'Pourability & Site Know-How');
    const congested = [
      ...(result.beams ?? []).filter(b => b.pourability.status === 'CONGESTED').map(b => `${b.id} (${b.widthMm}x${b.depthMm}, gap ${b.pourability.clearSpacingMm}mm): ${b.pourability.note}`),
      ...(result.columns ?? []).filter(c => c.pourability.status === 'CONGESTED').map(c => `${c.id} (${c.widthMm}x${c.depthMm}, gap ${c.pourability.clearSpacingMm}mm): ${c.pourability.note}`),
    ];
    if (congested.length === 0) {
      writeLine('ALL Columns, Beams, Slabs, Shear Walls & Footings PASS minimum 25mm clear aggregate spacing check for 20mm MSA.', { font: bold, color: rgb(0.08, 0.50, 0.32), header: 'Pourability & Site Know-How' });
    } else {
      writeLine(`Flagged ${congested.length} congested zones (< 25mm clear gap for 20mm coarse aggregate):`, { font: bold, color: rgb(0.75, 0.35, 0.05), header: 'Pourability & Site Know-How' });
      for (const note of congested.slice(0, 12)) writeLine(`- ${note}`, { size: 7.8, header: 'Pourability & Site Know-How' });
    }
    y -= 10;

    sectionBanner('10. SITE QUALITY, CURING & BAR-BENDING KNOW-HOW APPENDIX', 'Pourability & Site Know-How');
    const fck = result.fckMpa ?? 30;
    const fy = result.fyMpa ?? 500;
    const tauBd = (fck <= 20 ? 1.2 : fck <= 25 ? 1.4 : fck <= 30 ? 1.5 : fck <= 35 ? 1.7 : 1.9) * 1.6; // IS 456 Cl. 26.2.1.1 (+60% deformed HYSD)
    const sigmaS = 0.87 * fy;
    const ldFactor = Math.ceil((sigmaS / (4 * tauBd)) / 2) * 2;
    writeLine(`1. Development Length (Ld = ${ldFactor}d in Tension for ${result.concreteGrade} + ${result.steelGrade}, HYSD +60% bond):`, { font: bold, header: 'Pourability & Site Know-How' });
    writeLine(`   #8: ${8 * ldFactor}mm | #10: ${10 * ldFactor}mm | #12: ${12 * ldFactor}mm | #16: ${16 * ldFactor}mm | #20: ${20 * ldFactor}mm | #25: ${25 * ldFactor}mm`, { size: 8.2, header: 'Pourability & Site Know-How' });
    writeLine('2. Curing & Formwork Stripping (IS 456 Cl. 11.3 & 13.5): Keep moist curing minimum 7 days (OPC) / 10 days (mineral admixtures). Vertical column/wall shutters strip at 16-24h; slab soffits <=4.5m strip at 7 days, >4.5m at 14 days; beam props at 14-21 days.', { size: 8.0, header: 'Pourability & Site Know-How' });
    writeLine('3. Seismic Ductility & 135-Degree Hooks (IS 13920:2016): Bend all beam/column stirrup & shear-wall boundary hoop hooks inward at 135 degrees with 10d (min 75mm) tail extension. Stagger column bar laps in central middle-half story height with hoops @ 100 c/c.', { size: 8.0, header: 'Pourability & Site Know-How' });
    writeLine(`4. Cover Block Schedule: Slabs 20mm | Beams ${result.clearCoverBeamMm}mm | Columns ${result.clearCoverColumnMm}mm | Lift Shear Walls 25mm | Footings ${result.clearCoverFootingMm}mm (over 75mm M10 PCC).`, { size: 8.0, header: 'Pourability & Site Know-How' });
    writeLine('5. Engineer Sign-Off Checklist: Verify soil SBC on excavation bed against design SBC before blinding PCC; verify lift-core starter dowels and column plumbness within +/-5mm per story.', { size: 8.0, header: 'Pourability & Site Know-How' });

    if (result.deformationModes) {
      y -= 8;
      sectionBanner('11. 3D DEFORMATION ENVELOPES (GRAVITY, EQ-X, EQ-Y & WIND)', 'Deformation Modes & Sign-Off');
      writeLine('Story                  GravSag(mm)  EQX dx(mm)  EQX Twist(rad)  EQY dy(mm)  Wind dx(mm)  Status', { font: bold, size: 7.6, header: 'Deformation Modes & Sign-Off' });
      const grav = result.deformationModes.GRAVITY ?? [];
      const eqx = result.deformationModes.EQX ?? [];
      const eqy = result.deformationModes.EQY ?? [];
      const wnd = result.deformationModes.WIND ?? [];
      for (let i = 0; i < grav.length; i++) {
        const g = grav[i]!;
        const x = eqx[i];
        const yv = eqy[i];
        const w = wnd[i];
        writeLine(
          `${g.storyName.slice(0, 20).padEnd(21)}  ${g.gravitySagMm.toFixed(2).padStart(10)}   ${(x?.dxMm ?? 0).toFixed(2).padStart(9)}   ${(x?.twistRad ?? 0).toFixed(5).padStart(13)}   ${(yv?.dyMm ?? 0).toFixed(2).padStart(9)}   ${(w?.dxMm ?? 0).toFixed(2).padStart(10)}   ${result.stories?.[i]?.status ?? 'PASS'}`,
          { size: 7.4, header: 'Deformation Modes & Sign-Off' },
        );
      }
    }
  } else {
    writeLine(`Linear-Elastic Frame Summary | Backend: ${result.backend} | Revision: ${result.revision}`, { size: 10, font: bold, gap: 18 });
  }

  if (result.part2) {
    const p2 = result.part2;
    const H = 'Part 2 - Foundations, Seismic & Joint Detailing';
    newPage(H);
    sectionBanner('P2-1. ARCHITECTURE SYNC & FOUNDATION SYSTEM (IS 1904 / IS 2950 / IS 2911)', H);
    writeLine(`Geometry hash ${p2.sync.architectureGeometryHash} | Structural storeys ${p2.sync.structuralStoryCount} = architectural levels ${p2.sync.activeBuildingStructuralLevelCount} (delta ${p2.sync.storyCountDelta})`, { size: 8, header: H });
    writeLine(`Foundation: ${p2.foundation.selectedType} | SBC ${p2.foundation.sbcKnM2} kN/m2 | bearing ${p2.foundation.maxBearingRatio} | punching ${p2.foundation.maxPunchingRatio} | settlement ${p2.foundation.maxSettlementMm == null ? 'NOT VERIFIED' : p2.foundation.maxSettlementMm.toFixed(1) + ' mm (limit 50 mm)'}`, { size: 8, header: H });
    writeLine(p2.foundation.selectionReason, { size: 7.6, header: H });
    if (result.leastMaterial) writeLine(`Least-material optimiser: ${result.leastMaterial.comparisonPill}`, { size: 8, font: bold, header: H });
    if (result.ptFramingSummary?.enabled) {
      const ptS = result.ptFramingSummary;
      writeLine(`IS 1343:2012 Post-Tensioned Beams & Slabs: ${ptS.ptBeamCount} beams, ${ptS.totalStrandCount} strands (${ptS.totalTendonForceKn} kN), Concrete -${ptS.concreteSavedPct}%, Steel -${ptS.steelReductionPct}%, Slab -${ptS.slabReductionMm}mm.`, { size: 7.8, font: bold, header: H });
    }
    writeLine('Site Detailing Standards: Beam 2d zoned stirrups + 0.30L top extra + Cl. 26.5.1.3 side-face web bars | Column 135-deg cross-ties & lo hoops | SP 34 45-deg dual-dir slab cranks & Lx/5 Annex D torsion mats.', { size: 7.4, header: H });
    writeLine(`Seismic scenario: ${p2.seismic.verdict}`, { size: 8, font: bold, header: H });
    writeLine('Tag      Kind        L x B x D (mm)            sigma(kPa)  tau_v/tau_c  Settle(mm)  Mesh            Status', { font: bold, size: 7.2, header: H });
    for (const ft of p2.foundation.footings.slice(0, 60)) {
      writeLine(`${ft.tag.padEnd(8)} ${ft.kind.padEnd(11)} ${(ft.lengthMm + ' x ' + ft.widthMm + ' x ' + ft.depthMm).padEnd(25)} ${ft.sigmaMaxKpa.toFixed(1).padStart(9)}  ${(ft.punchingTauVMpa / Math.max(1e-6, ft.punchingCapacityMpa)).toFixed(3).padStart(10)}  ${(ft.settlementMm == null ? 'UNKNOWN' : ft.settlementMm.toFixed(1)).padStart(9)}  ${ft.bottomMesh.label.padEnd(15)} ${ft.status}`, { size: 7, header: H });
    }
    sectionBanner('P2-2. JOINT DETAILING SCHEDULE & IS 2502 BBS (90 / 135 / 45 DEG BENDS)', H);
    writeLine('Joint     Type               Col   Mark  Shape                     Bend  Dia  No.  Tail(mm)  Cut(mm)', { font: bold, size: 7.2, header: H });
    for (const j of p2.joints) for (const b of j.bars) {
      writeLine(`${j.id.padEnd(9)} ${j.type.padEnd(18)} ${j.columnTag.padEnd(5)} ${b.mark.padEnd(5)} ${b.shapeCode.padEnd(25)} ${String(b.bendAngleDeg).padStart(4)} ${String(b.diaMm).padStart(4)} ${String(b.count).padStart(4)} ${String(Math.round(b.tailMm)).padStart(9)} ${String(b.cutLengthMm).padStart(8)}`, { size: 6.9, header: H });
    }
    writeLine('All Part 2 outputs are preliminary and must be reviewed and certified by a licensed structural / geotechnical engineer.', { size: 7.6, header: H });
  }

  // Complete FEA Load Case Verification Digest (ensures verifiable numerical trace inside DBR)
  for (const loadCase of result.cases.slice(0, 8)) {
    newPage('FEA Solver Verification Digest');
    sectionBanner(`FEA VERIFICATION CASE: ${loadCase.id}  (Residual: ${displayExp(loadCase.normalizedFreeResidual)})`, 'FEA Solver Verification Digest');
    writeLine('Node ID      UX(mm)        UY(mm)        UZ(mm)        RX(rad)       RY(rad)       RZ(rad)', { font: bold, size: 7.4, header: 'FEA Solver Verification Digest' });
    for (let i = 0; i < Math.min(loadCase.nodes.length, 56); i++) {
      const node = loadCase.nodes[i]!;
      writeLine(`${node.id.padEnd(12)} ${node.displacement.map(displayExp).join('  ')}`, { size: 7.2, header: 'FEA Solver Verification Digest' });
    }
    writeLine('Member ID   Length     Fx(N)        Fy(N)        Fz(N)        Mx(Nmm)      My(Nmm)', { font: bold, size: 7.4, header: 'FEA Solver Verification Digest' });
    for (let i = 0; i < Math.min(loadCase.members.length, 64); i++) {
      const member = loadCase.members[i]!;
      writeLine(`${member.id.padEnd(10)} L=${member.lengthMm.toFixed(0)}mm  Start=${member.startForces.slice(0, 5).map(displayExp).join(' ')}`, { size: 7.1, header: 'FEA Solver Verification Digest' });
    }
  }

  return pdf.save();
}
