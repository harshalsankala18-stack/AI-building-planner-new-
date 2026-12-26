import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { DbrReportResult } from './structural-dbr-pdf.js';
import type { ConsultantDrawingPack } from '@ai-floor-planner/structural-engine';

const A3_W = 1190.55;
const A3_H = 841.89;
const MARGIN = 26;

const C_INK = rgb(0.08, 0.11, 0.16);
const C_SUB = rgb(0.32, 0.37, 0.45);
const C_MUTE = rgb(0.55, 0.60, 0.67);
const C_BORDER = rgb(0.18, 0.22, 0.28);
const C_GRID = rgb(0.78, 0.81, 0.85);
const C_BG = rgb(0.97, 0.96, 0.94);
const C_RED = rgb(0.78, 0.16, 0.16);
const C_BLUE = rgb(0.07, 0.44, 0.72);
const C_GREEN = rgb(0.04, 0.50, 0.34);
const C_AMBER = rgb(0.72, 0.36, 0.04);
const C_PURPLE = rgb(0.49, 0.18, 0.78);
const C_CONC = rgb(0.88, 0.90, 0.93);

function cleanAscii(value: string): string {
  return value
    .replace(/[^\x20-\x7E]/g, ch => {
      if (ch === '\u00B0' || ch === '°') return ' deg';
      if (ch === '\u00D7' || ch === '×') return 'x';
      if (ch === '\u2264' || ch === '≤') return '<=';
      if (ch === '\u2265' || ch === '≥') return '>=';
      if (ch === '\u2192' || ch === '→') return '->';
      if (ch === '\u2013' || ch === '\u2014' || ch === '–' || ch === '—') return '-';
      if (ch === '\u00D8' || ch === 'Ø' || ch === 'φ') return 'D';
      if (ch === '\u00B2' || ch === '²') return '2';
      if (ch === '\u00B3' || ch === '³') return '3';
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function fitText(text: string, maxChars: number): string {
  const s = cleanAscii(text);
  return s.length <= maxChars ? s : `${s.slice(0, Math.max(1, maxChars - 2))}..`;
}

function drawBoxTitle(page: PDFPage, bold: PDFFont, x: number, y: number, w: number, h: number, title: string) {
  page.drawRectangle({ x, y, width: w, height: h, borderColor: C_BORDER, borderWidth: 0.9, color: rgb(1, 1, 1) });
  page.drawRectangle({ x, y: y + h - 18, width: w, height: 18, color: C_BG, borderColor: C_BORDER, borderWidth: 0.7 });
  page.drawText(cleanAscii(title), { x: x + 8, y: y + h - 13, size: 7.9, font: bold, color: C_INK });
}

function resolveDiagnosticBanner(result: DbrReportResult): string | undefined {
  const isFailure =
    result.overallStatus === 'FAIL' ||
    result.connectivityAudit?.connected === false ||
    result.structuralRating?.vetoPassed === false ||
    result.structuralRating?.grade === 'F' ||
    result.structuralRating?.readinessStatus === 'FAILED' ||
    result.structuralRating?.readinessStatus === 'UNVERIFIED';
  if (!isFailure) return undefined;
  const reason =
    result.connectivityAudit?.unresolvedLoadPath ??
    result.structuralRating?.blockingFailures?.[0] ??
    'Engineering checks failed or frame unverified.';
  return `DIAGNOSTIC ONLY - DO NOT ISSUE FOR CONSTRUCTION (${reason})`;
}

function drawSheetFrame(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  opts: { sheetNo: string; sheetTitle: string; projectName: string; revision: string; scaleNote: string; summaryChip: string; diagnosticBanner?: string },
) {
  // Outer sheet border & inner drafting margin
  page.drawRectangle({ x: MARGIN, y: MARGIN, width: A3_W - MARGIN * 2, height: A3_H - MARGIN * 2, borderColor: opts.diagnosticBanner ? C_RED : C_BORDER, borderWidth: 1.5 });
  if (opts.diagnosticBanner) {
    page.drawRectangle({ x: MARGIN, y: A3_H - MARGIN + 2, width: A3_W - MARGIN * 2, height: 15, color: C_RED });
    page.drawText(fitText(opts.diagnosticBanner, 155), { x: MARGIN + 8, y: A3_H - MARGIN + 6, size: 7.8, font: bold, color: rgb(1, 1, 1) });
  }
  const tbH = 54;
  const tbY = MARGIN;
  const tbW = A3_W - MARGIN * 2;
  page.drawRectangle({ x: MARGIN, y: tbY, width: tbW, height: tbH, color: C_BG, borderColor: C_BORDER, borderWidth: 1.2 });

  // Title block vertical dividers
  const cols = [278, 690, 932];
  for (const dx of cols) {
    page.drawLine({ start: { x: MARGIN + dx, y: tbY }, end: { x: MARGIN + dx, y: tbY + tbH }, color: C_BORDER, thickness: 0.9 });
  }

  page.drawText('VANTO STRUCTURAL CONSULTING DRAWINGS', { x: MARGIN + 10, y: tbY + 37, size: 9.2, font: bold, color: opts.diagnosticBanner ? C_RED : C_AMBER });
  page.drawText(
    opts.diagnosticBanner ? 'DIAGNOSTIC OUTPUT - ENGINEERING GATE FAILED' : 'Automated IS 456 / IS 13920 / IS 1893 Preliminary Engineering Pack',
    { x: MARGIN + 10, y: tbY + 23, size: 7.2, font: opts.diagnosticBanner ? bold : body, color: opts.diagnosticBanner ? C_RED : C_SUB },
  );
  page.drawText(
    opts.diagnosticBanner ? 'NOT CERTIFIED - DO NOT ISSUE FOR CONSTRUCTION' : 'REVIEW & CERTIFY BY LICENSED PE BEFORE CONSTRUCTION',
    { x: MARGIN + 10, y: tbY + 10, size: 6.8, font: bold, color: C_RED },
  );

  page.drawText(fitText(`PROJECT: ${opts.projectName}`, 62), { x: MARGIN + 288, y: tbY + 37, size: 8.8, font: bold, color: C_INK });
  page.drawText(fitText(opts.sheetTitle, 64), { x: MARGIN + 288, y: tbY + 23, size: 8.3, font: bold, color: opts.diagnosticBanner ? C_RED : C_BLUE });
  page.drawText(fitText(opts.diagnosticBanner ? `DIAGNOSTIC ONLY | ${opts.summaryChip}` : opts.summaryChip, 70), { x: MARGIN + 288, y: tbY + 10, size: 7.4, font: body, color: opts.diagnosticBanner ? C_RED : C_SUB });

  page.drawText(`SCALE: ${opts.scaleNote}`, { x: MARGIN + 700, y: tbY + 36, size: 8.0, font: bold, color: C_INK });
  page.drawText(fitText(`REV: ${opts.revision}`, 32), { x: MARGIN + 700, y: tbY + 22, size: 7.8, font: body, color: C_SUB });
  page.drawText('UNITS: mm (Unless Noted)', { x: MARGIN + 700, y: tbY + 10, size: 7.5, font: body, color: C_SUB });

  page.drawText(`SHEET ${opts.sheetNo} OF S-04`, { x: MARGIN + 944, y: tbY + 30, size: 12.5, font: bold, color: C_INK });
  page.drawText('ISO A3 LANDSCAPE (420 x 297 mm)', { x: MARGIN + 944, y: tbY + 12, size: 7.4, font: body, color: C_SUB });
}

interface TableColumn<T> {
  header: string;
  w: number;
  get: (row: T) => string;
}

function drawVectorTable<T>(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  x: number,
  topY: number,
  rows: readonly T[],
  cols: readonly TableColumn<T>[],
  rowH = 14,
  maxRows = 28,
) {
  const totW = cols.reduce((s, c) => s + c.w, 0);
  page.drawRectangle({ x, y: topY - rowH, width: totW, height: rowH, color: rgb(0.12, 0.16, 0.23) });
  let cx = x;
  for (const col of cols) {
    page.drawText(cleanAscii(col.header), { x: cx + 3, y: topY - rowH + 4, size: 6.7, font: bold, color: rgb(1, 1, 1) });
    cx += col.w;
  }

  let y = topY - rowH;
  const shown = rows.slice(0, maxRows);
  for (let i = 0; i < shown.length; i++) {
    const r = shown[i]!;
    y -= rowH;
    if (i % 2 === 1) {
      page.drawRectangle({ x, y, width: totW, height: rowH, color: rgb(0.97, 0.97, 0.98) });
    }
    page.drawLine({ start: { x, y }, end: { x: x + totW, y }, color: C_GRID, thickness: 0.5 });
    let vx = x;
    for (const col of cols) {
      const maxCh = Math.max(4, Math.floor((col.w - 5) / 3.9));
      page.drawText(fitText(col.get(r), maxCh), { x: vx + 3, y: y + 4, size: 6.5, font: body, color: C_INK });
      vx += col.w;
    }
  }
  return y;
}

function renderSheetS01(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  result: DbrReportResult,
  pack: ConsultantDrawingPack,
  projectName: string,
) {
  const { seismicSummary, centerlineAndFootingSheet, jointsAndGeneralNotesSheet } = pack;
  drawSheetFrame(page, bold, body, {
    sheetNo: 'S-01',
    sheetTitle: 'CENTERLINE GRID, COLUMN GROUPS (CG1/CG2/CG3), STEPPED FOOTING PLAN & GENERAL NOTES',
    projectName,
    revision: result.revision,
    scaleNote: '1:100 PLAN / 1:25 DETAILS',
    summaryChip: `Zone ${seismicSummary.seismicZone} | Conc >= ${result.concreteGrade} (${seismicSummary.minConcreteGrade} min) | ${seismicSummary.ductileSteelGrade} | SBC ${centerlineAndFootingSheet.sbcKnM2} kN/m2`,
    diagnosticBanner: resolveDiagnosticBanner(result),
  });

  const topY = A3_H - MARGIN - 8;
  const botY = MARGIN + 62;

  // LEFT: Vector Centerline & Stepped Footing Plan
  const planX = MARGIN + 8;
  const planW = 540;
  const planY = botY + 190;
  const planH = topY - planY;
  drawBoxTitle(page, bold, planX, planY, planW, planH, '1. FOUNDATION CENTERLINE, GRID DIMENSIONS & STEPPED FOOTING LAYOUT');

  const rows = centerlineAndFootingSheet.rows;
  const xs = centerlineAndFootingSheet.xGridMm.length ? centerlineAndFootingSheet.xGridMm : rows.map(r => r.xMm);
  const ys = centerlineAndFootingSheet.yGridMm.length ? centerlineAndFootingSheet.yGridMm : rows.map(r => r.yMm);
  const minX = Math.min(...xs, 0) - 1800;
  const maxX = Math.max(...xs, 12000) + 1800;
  const minY = Math.min(...ys, 0) - 1800;
  const maxY = Math.max(...ys, 10000) + 1800;
  const sc = Math.min((planW - 86) / Math.max(1000, maxX - minX), (planH - 86) / Math.max(1000, maxY - minY));
  const ox = planX + (planW - (maxX - minX) * sc) / 2;
  const oy = planY + (planH - 22 - (maxY - minY) * sc) / 2;
  const px = (xMm: number) => ox + (xMm - minX) * sc;
  const py = (yMm: number) => oy + (yMm - minY) * sc;

  // Grid lines & Bubbles (A, B, C... along X, 1, 2, 3... along Y)
  xs.forEach((gx, i) => {
    const xPt = px(gx);
    page.drawLine({ start: { x: xPt, y: planY + 24 }, end: { x: xPt, y: planY + planH - 36 }, color: C_GRID, thickness: 0.6 });
    page.drawCircle({ x: xPt, y: planY + planH - 28, size: 7, borderColor: C_AMBER, borderWidth: 0.9, color: rgb(1, 0.98, 0.94) });
    page.drawText(String.fromCharCode(65 + (i % 26)), { x: xPt - 2.5, y: planY + planH - 30.5, size: 6.5, font: bold, color: C_AMBER });
  });
  ys.forEach((gy, i) => {
    const yPt = py(gy);
    page.drawLine({ start: { x: planX + 26, y: yPt }, end: { x: planX + planW - 14, y: yPt }, color: C_GRID, thickness: 0.6 });
    page.drawCircle({ x: planX + 16, y: yPt, size: 7, borderColor: C_BLUE, borderWidth: 0.9, color: rgb(0.94, 0.97, 1) });
    page.drawText(String(i + 1), { x: planX + 13.5, y: yPt - 2.5, size: 6.5, font: bold, color: C_BLUE });
  });

  // Stepped footings + pedestals + columns
  for (const r of rows) {
    const cx = px(r.xMm);
    const cy = py(r.yMm);
    const fw = Math.max(14, r.footingLengthMm * sc);
    const fh = Math.max(14, r.footingWidthMm * sc);
    const pw = Math.max(9, r.pedestalLengthMm * sc);
    const ph = Math.max(9, r.pedestalWidthMm * sc);
    const cw = Math.max(4.5, r.colWidthMm * sc);
    const ch = Math.max(4.5, r.colDepthMm * sc);
    page.drawRectangle({ x: cx - fw / 2, y: cy - fh / 2, width: fw, height: fh, color: rgb(0.95, 0.97, 0.99), borderColor: C_BLUE, borderWidth: 0.85 });
    page.drawRectangle({ x: cx - pw / 2, y: cy - ph / 2, width: pw, height: ph, color: rgb(0.90, 0.92, 0.95), borderColor: C_SUB, borderWidth: 0.7 });
    page.drawRectangle({ x: cx - cw / 2, y: cy - ch / 2, width: cw, height: ch, color: C_INK });
    page.drawText(cleanAscii(`${r.columnTag}(${r.groupTag})`), { x: cx - 14, y: cy - ch / 2 - 8, size: 5.4, font: bold, color: C_INK });
  }
  page.drawText(`Note: Maintain >= ${centerlineAndFootingSheet.septicOrWaterTankMinClearanceMm} mm clear distance from septic / underground water tank.`, {
    x: planX + 10,
    y: planY + 8,
    size: 7.2,
    font: bold,
    color: C_RED,
  });

  // BOTTOM LEFT: Typical Stepped Pedestal Section + Column Multi-Link Schematic
  const detY = botY;
  const detH = planY - botY - 8;
  drawBoxTitle(page, bold, planX, detY, 275, detH, '2. TYPICAL EQUAL-OVERHANG STEPPED PEDESTAL FOOTING');
  const fx0 = planX + 34;
  const fy0 = detY + 34;
  page.drawRectangle({ x: fx0 - 8, y: fy0, width: 222, height: 10, color: C_MUTE, borderColor: C_BORDER, borderWidth: 0.7 });
  page.drawRectangle({ x: fx0, y: fy0 + 10, width: 206, height: 22, color: C_CONC, borderColor: C_BORDER, borderWidth: 1.0 });
  page.drawRectangle({ x: fx0 + 62, y: fy0 + 32, width: 82, height: 20, color: C_CONC, borderColor: C_BORDER, borderWidth: 0.9 });
  page.drawRectangle({ x: fx0 + 84, y: fy0 + 52, width: 38, height: 64, color: rgb(0.84, 0.87, 0.91), borderColor: C_INK, borderWidth: 1.0 });
  // Bottom mesh + 150mm L-hooks + 46d starter dowels
  page.drawLine({ start: { x: fx0 + 6, y: fy0 + 15 }, end: { x: fx0 + 200, y: fy0 + 15 }, color: C_BLUE, thickness: 1.8 });
  page.drawLine({ start: { x: fx0 + 6, y: fy0 + 15 }, end: { x: fx0 + 6, y: fy0 + 30 }, color: C_BLUE, thickness: 1.8 });
  page.drawLine({ start: { x: fx0 + 200, y: fy0 + 15 }, end: { x: fx0 + 200, y: fy0 + 30 }, color: C_BLUE, thickness: 1.8 });
  page.drawLine({ start: { x: fx0 + 90, y: fy0 + 118 }, end: { x: fx0 + 90, y: fy0 + 18 }, color: C_AMBER, thickness: 1.6 });
  page.drawLine({ start: { x: fx0 + 90, y: fy0 + 18 }, end: { x: fx0 + 68, y: fy0 + 18 }, color: C_AMBER, thickness: 1.6 });
  page.drawLine({ start: { x: fx0 + 116, y: fy0 + 118 }, end: { x: fx0 + 116, y: fy0 + 18 }, color: C_AMBER, thickness: 1.6 });
  page.drawLine({ start: { x: fx0 + 116, y: fy0 + 18 }, end: { x: fx0 + 138, y: fy0 + 18 }, color: C_AMBER, thickness: 1.6 });
  page.drawText('125mm PCC (1:2:4) + 100mm Proj | 50mm Clear Cover', { x: planX + 12, y: detY + 19, size: 6.7, font: bold, color: C_INK });
  page.drawText('150mm Perimeter Edge Hooks | 46d Starters + 3 Ties | Depth >=1500mm', { x: planX + 12, y: detY + 8, size: 6.5, font: body, color: C_GREEN });

  // Column Group Multi-Link Detail
  drawBoxTitle(page, bold, planX + 283, detY, 257, detH, '3. COLUMN GROUPS & 135 deg CROSS-TIES (IS 13920)');
  const cgList = ['CG1 (Corner)', 'CG2 (Edge)', 'CG3 (Core/SRC)'];
  cgList.forEach((lbl, idx) => {
    const bx = planX + 298 + idx * 80;
    const by = detY + 72;
    page.drawRectangle({ x: bx, y: by, width: 54, height: 54, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
    page.drawRectangle({ x: bx + 6, y: by + 6, width: 42, height: 42, borderColor: C_GREEN, borderWidth: 1.1 });
    if (idx >= 1) {
      page.drawLine({ start: { x: bx + 27, y: by + 6 }, end: { x: bx + 27, y: by + 48 }, color: C_GREEN, thickness: 0.9 });
      page.drawLine({ start: { x: bx + 6, y: by + 27 }, end: { x: bx + 48, y: by + 27 }, color: C_GREEN, thickness: 0.9 });
    }
    if (idx === 2) {
      page.drawRectangle({ x: bx + 16, y: by + 16, width: 22, height: 22, borderColor: C_PURPLE, borderWidth: 1.1 });
    }
    page.drawText(lbl, { x: bx, y: by - 12, size: 6.4, font: bold, color: C_INK });
  });
  page.drawText('Offset Step <= 100mm: crank 1:6 | > 100mm: L-hook + dowel', { x: planX + 294, y: detY + 26, size: 6.7, font: bold, color: C_AMBER });
  page.drawText('40mm Cover | Hooks >= 10d (75mm min) | Stagger <=50% Laps', { x: planX + 294, y: detY + 12, size: 6.5, font: body, color: C_SUB });

  // RIGHT: Centerline & Footing Schedule + Cover & Deshuttering Tables
  const rightX = planX + planW + 8;
  const rightW = A3_W - MARGIN - 8 - rightX;
  drawBoxTitle(page, bold, rightX, botY + 224, rightW, topY - (botY + 224), '4. COLUMN & STEPPED FOOTING SCHEDULE');
  drawVectorTable(
    page,
    bold,
    body,
    rightX + 6,
    topY - 22,
    rows,
    [
      { header: 'COL', w: 34, get: r => `${r.columnTag}` },
      { header: 'GRP', w: 28, get: r => r.groupTag },
      { header: 'COORD (X,Y)', w: 68, get: r => `${r.xMm},${r.yMm}` },
      { header: 'COL SIZE', w: 52, get: r => `${r.colWidthMm}x${r.colDepthMm}` },
      { header: 'FTG ID', w: 40, get: r => r.footingId },
      { header: 'PAD LxB', w: 60, get: r => `${r.footingLengthMm}x${r.footingWidthMm}` },
      { header: 'BASE+PED', w: 52, get: r => `${r.baseThicknessMm}+${r.pedestalDropMm}` },
      { header: 'OVERHANG', w: 54, get: r => `${r.overhangXMm}/${r.overhangYMm}` },
      { header: 'MESH (150 HK)', w: 168, get: r => r.bottomMeshSpec },
    ],
    13.5,
    30,
  );

  drawBoxTitle(page, bold, rightX, botY, rightW, 216, '5. CONCRETE COVER BLOCKS & IS 456 CL. 11.3 DESHUTTERING');
  const nextY = drawVectorTable(
    page,
    bold,
    body,
    rightX + 6,
    botY + 194,
    jointsAndGeneralNotesSheet.coverTable,
    [
      { header: 'MEMBER', w: 72, get: c => c.element },
      { header: 'NORMAL', w: 56, get: c => `${c.normalCoverMm} mm` },
      { header: 'SEVERE', w: 56, get: c => `${c.severeExposureCoverMm} mm` },
      { header: 'IS 456 CLAUSE', w: 372, get: c => c.codeClause },
    ],
    12.5,
    6,
  );
  drawVectorTable(
    page,
    bold,
    body,
    rightX + 6,
    nextY - 6,
    jointsAndGeneralNotesSheet.deshutteringSchedule,
    [
      { header: 'FORMWORK ELEMENT', w: 174, get: d => d.formworkPart },
      { header: 'STRIP PERIOD', w: 94, get: d => d.minimumStrippingPeriod },
      { header: 'CONDITION NOTE', w: 288, get: d => d.conditionNote },
    ],
    12.5,
    5,
  );
}

function renderSheetS02(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  result: DbrReportResult,
  pack: ConsultantDrawingPack,
  projectName: string,
) {
  const { plinthAndFloorBeamSheet } = pack;
  const ptSum = plinthAndFloorBeamSheet.ptSummary;
  const targetFloorIdx =
    plinthAndFloorBeamSheet.declaredFloorIndex ??
    Math.min(1, Math.max(0, (result.stories?.length ?? 1) - 1));
  const targetStoryName =
    plinthAndFloorBeamSheet.declaredStoryName ??
    result.stories?.[targetFloorIdx]?.storyName ??
    `Level ${targetFloorIdx + 1}`;
  const targetElevMm = plinthAndFloorBeamSheet.declaredElevationMm ?? 0;
  const beams = (result.beams ?? []).filter(b => b.floorIndex === targetFloorIdx);
  const cols = (result.columns ?? []).filter(c => c.floorIndex === targetFloorIdx);
  drawSheetFrame(page, bold, body, {
    sheetNo: 'S-02',
    sheetTitle: `${cleanAscii(targetStoryName).toUpperCase()} BEAM FRAMING PLAN, 4-ZONE SCHEDULE & ${ptSum?.enabled ? 'PT IS 1343 DRAPE' : 'TYPICAL PROFILES'}`,
    projectName,
    revision: result.revision,
    scaleNote: '1:100 PLAN / 1:20 SECTIONS',
    summaryChip: `Plan Level: ${cleanAscii(targetStoryName)} (L${targetFloorIdx + 1}, EL +${(targetElevMm / 1000).toFixed(2)}m) · ${cols.length} Cols / ${beams.length} Beams | Schedule (All Stories): ${plinthAndFloorBeamSheet.totalBeams} Beams`,
    diagnosticBanner: resolveDiagnosticBanner(result),
  });

  const topY = A3_H - MARGIN - 8;
  const botY = MARGIN + 62;
  const leftX = MARGIN + 8;
  const leftW = 490;
  const planY = botY + 210;

  drawBoxTitle(
    page,
    bold,
    leftX,
    planY,
    leftW,
    topY - planY,
    `1. BEAM & SUPPORTING COLUMN FRAMING PLAN - ${cleanAscii(targetStoryName).toUpperCase()} (L${targetFloorIdx + 1})`,
  );
  const bxVals = [...beams.flatMap(b => [b.startMm[0], b.endMm[0]]), ...cols.map(c => c.xMm), 0];
  const byVals = [...beams.flatMap(b => [b.startMm[1], b.endMm[1]]), ...cols.map(c => c.yMm), 0];
  const minX = Math.min(...bxVals) - 1200;
  const maxX = Math.max(...bxVals, 10000) + 1200;
  const minY = Math.min(...byVals) - 1200;
  const maxY = Math.max(...byVals, 8000) + 1200;
  const sc = Math.min((leftW - 40) / Math.max(1000, maxX - minX), (topY - planY - 50) / Math.max(1000, maxY - minY));
  const ox = leftX + (leftW - (maxX - minX) * sc) / 2;
  const oy = planY + (topY - planY - 22 - (maxY - minY) * sc) / 2;
  const px = (xMm: number) => ox + (xMm - minX) * sc;
  const py = (yMm: number) => oy + (yMm - minY) * sc;

  for (const b of beams) {
    const x1 = px(b.startMm[0]);
    const y1 = py(b.startMm[1]);
    const x2 = px(b.endMm[0]);
    const y2 = py(b.endMm[1]);
    const isPt = b.beamDetailing?.ptSpec?.enabled ?? b.crossSection?.beamDetailing?.ptSpec?.enabled;
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, color: isPt ? C_PURPLE : C_BLUE, thickness: 2.2 });
    page.drawText(cleanAscii(b.tag || b.id), { x: (x1 + x2) / 2 - 8, y: (y1 + y2) / 2 + 4, size: 5.8, font: bold, color: C_INK });
  }
  for (const c of cols) {
    page.drawRectangle({ x: px(c.xMm) - 4, y: py(c.yMm) - 4, width: 8, height: 8, color: C_INK });
  }

  // BOTTOM LEFT: Longitudinal Beam Profile + 1st @50 + Support/Midspan Sections + PT Drape
  drawBoxTitle(page, bold, leftX, botY, leftW, planY - botY - 8, '2. BEAM LONGITUDINAL PROFILE, ZONED STIRRUPS & MIXED/PT SECTIONS');
  const pX = leftX + 24;
  const pY = botY + 86;
  page.drawRectangle({ x: pX, y: pY - 12, width: 22, height: 84, color: C_MUTE, borderColor: C_BORDER, borderWidth: 0.9 });
  page.drawRectangle({ x: pX + 272, y: pY - 12, width: 22, height: 84, color: C_MUTE, borderColor: C_BORDER, borderWidth: 0.9 });
  page.drawRectangle({ x: pX + 22, y: pY + 10, width: 250, height: 50, color: C_CONC, borderColor: C_BORDER, borderWidth: 1.0 });
  // Top continuous + 0.30L top extra + bottom + 0.15L bottom cutoff
  page.drawLine({ start: { x: pX + 8, y: pY + 54 }, end: { x: pX + 286, y: pY + 54 }, color: C_RED, thickness: 1.8 });
  page.drawLine({ start: { x: pX + 8, y: pY + 48 }, end: { x: pX + 96, y: pY + 48 }, color: C_AMBER, thickness: 1.9 });
  page.drawLine({ start: { x: pX + 198, y: pY + 48 }, end: { x: pX + 286, y: pY + 48 }, color: C_AMBER, thickness: 1.9 });
  page.drawLine({ start: { x: pX + 8, y: pY + 16 }, end: { x: pX + 286, y: pY + 16 }, color: C_BLUE, thickness: 1.8 });
  page.drawLine({ start: { x: pX + 60, y: pY + 22 }, end: { x: pX + 234, y: pY + 22 }, color: C_BLUE, thickness: 1.4 });
  // Zoned stirrups (50mm first)
  for (const sx of [27, 35, 43, 51, 59, 67, 88, 114, 146, 178, 206, 227, 235, 243, 251, 259, 267]) {
    page.drawLine({ start: { x: pX + sx, y: pY + 12 }, end: { x: pX + sx, y: pY + 58 }, color: C_GREEN, thickness: 0.9 });
  }
  if (ptSum?.enabled) {
    // Segmented parabolic PT tendon polyline
    for (let k = 0; k < 12; k++) {
      const u0 = k / 12;
      const u1 = (k + 1) / 12;
      const yFn = (u: number) => pY + 50 - 30 * 4 * u * (1 - u);
      page.drawLine({
        start: { x: pX + 22 + u0 * 250, y: yFn(u0) },
        end: { x: pX + 22 + u1 * 250, y: yFn(u1) },
        color: C_PURPLE,
        thickness: 2.0,
      });
    }
  }
  // Support & Midspan mini-sections on right inside left box
  for (let sIdx = 0; sIdx < 2; sIdx++) {
    const sx = leftX + 332 + sIdx * 74;
    const sy = pY + 6;
    page.drawRectangle({ x: sx, y: sy, width: 52, height: 64, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
    page.drawRectangle({ x: sx + 5, y: sy + 5, width: 42, height: 54, borderColor: C_GREEN, borderWidth: 1.0 });
    page.drawText(sIdx === 0 ? 'SUPPORT' : 'MIDSPAN', { x: sx + 6, y: sy - 10, size: 6.3, font: bold, color: C_INK });
  }
  page.drawText('1st Stirrup @ 50mm | 2d Support Confinement | Top Extra 0.30L | Bot Cutoff 0.15L', { x: leftX + 14, y: botY + 46, size: 7.0, font: bold, color: C_GREEN });
  page.drawText('D >= 600mm: Cl. 26.5.1.3 Side-Face Web Steel | Cantilever Top >= max(1.5Lc, 60d) + 90 deg Hook', { x: leftX + 14, y: botY + 32, size: 6.7, font: body, color: C_SUB });
  if (ptSum?.enabled) {
    page.drawText(
      cleanAscii(`PT IS 1343: ${ptSum.strandCount}-D${ptSum.strandDiaMm}mm, Pi=${ptSum.jackingForceKn}kN | Concrete -${ptSum.comparisonVsConventionalRcc.concreteSavingsPct}%, Steel -${ptSum.comparisonVsConventionalRcc.steelSavingsPct}%, Depth -${ptSum.comparisonVsConventionalRcc.floorDepthReductionMm}mm`),
      { x: leftX + 14, y: botY + 14, size: 6.8, font: bold, color: C_PURPLE },
    );
  } else {
    page.drawText('Conventional RCC (IS 456 + IS 13920): 25mm Layer-2 Spacer Bars where Congestion Check Requires', { x: leftX + 14, y: botY + 14, size: 6.7, font: bold, color: C_INK });
  }

  // RIGHT: 4-Zone Beam Schedule Table
  const rightX = leftX + leftW + 8;
  const rightW = A3_W - MARGIN - 8 - rightX;
  drawBoxTitle(page, bold, rightX, botY, rightW, topY - botY, '3. ALL-STOREY PLINTH & FLOOR BEAM 4-ZONE REINFORCEMENT SCHEDULE');
  drawVectorTable(
    page,
    bold,
    body,
    rightX + 6,
    topY - 22,
    plinthAndFloorBeamSheet.rows,
    [
      { header: 'BEAM', w: 40, get: r => r.beamTag || r.beamId },
      { header: 'STORY', w: 52, get: r => r.storyName },
      { header: 'b x D', w: 44, get: r => `${r.widthMm}x${r.depthMm}` },
      { header: 'TOP CONT.', w: 68, get: r => r.topContinuousSpec },
      { header: 'TOP EXT (0.3L)', w: 70, get: r => r.topExtraLeftSpec },
      { header: 'BOTTOM (L1/L2)', w: 92, get: r => r.bottomContinuousSpec },
      { header: 'WEB / SF', w: 66, get: r => r.sideFaceWebSpec },
      { header: 'STIRRUPS (50mm 1st)', w: 94, get: r => `${r.stirrupZoneCounts} ${r.stirrupSupportSpec}` },
      { header: 'PT TENDON', w: 74, get: r => r.ptTendonSpec ?? 'RCC' },
    ],
    13.5,
    46,
  );
}

function renderSheetS03(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  result: DbrReportResult,
  pack: ConsultantDrawingPack,
  projectName: string,
) {
  const { slabAndStaircaseSheet } = pack;
  drawSheetFrame(page, bold, body, {
    sheetNo: 'S-03',
    sheetTitle: 'SLAB FRAMING PLAN, IS 456 TABLE 26 DUAL X-X / Y-Y CRANK SECTIONS & CORNER TORSION',
    projectName,
    revision: result.revision,
    scaleNote: '1:100 PLAN / 1:20 SECTIONS',
    summaryChip: `Panels: ${slabAndStaircaseSheet.totalPanels} | SP 34 45 deg Cranks (0.15L / 0.25L / 0.30L) | Annex D Lx/5 Corner Torsion Mesh | 20mm Cover`,
    diagnosticBanner: resolveDiagnosticBanner(result),
  });

  const topY = A3_H - MARGIN - 8;
  const botY = MARGIN + 62;
  const leftX = MARGIN + 8;
  const leftW = 500;
  const planY = botY + 230;

  drawBoxTitle(page, bold, leftX, planY, leftW, topY - planY, '1. FLOOR SLAB FRAMING PLAN & Lx/5 CORNER TORSION ZONES');
  const slabs = (result.slabs ?? []).filter(s => s.floorIndex === Math.min(1, Math.max(0, (result.stories?.length ?? 1) - 1)));
  const sXs = slabs.flatMap(s => [s.xMinMm ?? 0, s.xMaxMm ?? 4000]);
  const sYs = slabs.flatMap(s => [s.yMinMm ?? 0, s.yMaxMm ?? 4000]);
  const minX = Math.min(...sXs, 0) - 800;
  const maxX = Math.max(...sXs, 10000) + 800;
  const minY = Math.min(...sYs, 0) - 800;
  const maxY = Math.max(...sYs, 8000) + 800;
  const sc = Math.min((leftW - 40) / Math.max(1000, maxX - minX), (topY - planY - 50) / Math.max(1000, maxY - minY));
  const ox = leftX + (leftW - (maxX - minX) * sc) / 2;
  const oy = planY + (topY - planY - 22 - (maxY - minY) * sc) / 2;
  const px = (xMm: number) => ox + (xMm - minX) * sc;
  const py = (yMm: number) => oy + (yMm - minY) * sc;

  for (const s of slabs) {
    if (s.xMinMm == null || s.xMaxMm == null || s.yMinMm == null || s.yMaxMm == null) continue;
    const x1 = px(s.xMinMm);
    const y1 = py(s.yMinMm);
    const w = Math.max(12, (s.xMaxMm - s.xMinMm) * sc);
    const h = Math.max(12, (s.yMaxMm - s.yMinMm) * sc);
    page.drawRectangle({ x: x1, y: y1, width: w, height: h, color: rgb(0.95, 0.98, 1), borderColor: C_BLUE, borderWidth: 0.9 });
    // Corner torsion square preview
    const tSz = Math.min(w, h) * 0.2;
    page.drawRectangle({ x: x1, y: y1, width: tSz, height: tSz, color: rgb(1, 0.94, 0.85), borderColor: C_AMBER, borderWidth: 0.6 });
    page.drawText(cleanAscii(`${s.tag || s.id} t=${s.thicknessMm}`), { x: x1 + 4, y: y1 + h / 2, size: 6.0, font: bold, color: C_INK });
  }

  // BOTTOM LEFT: Dual X-X & Y-Y Cranked Cross-Sections + Sunken/Cantilever Detail
  drawBoxTitle(page, bold, leftX, botY, leftW, planY - botY - 8, '2. SECTION X-X & SECTION Y-Y (SP 34 CRANK, SUNKEN & CANTILEVER SLAB)');
  const drawSlabStrip = (sy: number, title: string, twoWay: boolean) => {
    page.drawText(title, { x: leftX + 12, y: sy + 52, size: 7.5, font: bold, color: C_INK });
    page.drawRectangle({ x: leftX + 16, y: sy, width: 18, height: 38, color: C_MUTE, borderColor: C_BORDER, borderWidth: 0.8 });
    page.drawRectangle({ x: leftX + 444, y: sy, width: 18, height: 38, color: C_MUTE, borderColor: C_BORDER, borderWidth: 0.8 });
    page.drawRectangle({ x: leftX + 34, y: sy + 14, width: 410, height: 24, color: C_CONC, borderColor: C_BORDER, borderWidth: 0.9 });
    if (twoWay) {
      // 45 deg alternate cranked profile
      page.drawLine({ start: { x: leftX + 20, y: sy + 33 }, end: { x: leftX + 108, y: sy + 33 }, color: C_BLUE, thickness: 1.6 });
      page.drawLine({ start: { x: leftX + 108, y: sy + 33 }, end: { x: leftX + 124, y: sy + 18 }, color: C_BLUE, thickness: 1.6 });
      page.drawLine({ start: { x: leftX + 124, y: sy + 18 }, end: { x: leftX + 354, y: sy + 18 }, color: C_BLUE, thickness: 1.6 });
      page.drawLine({ start: { x: leftX + 354, y: sy + 18 }, end: { x: leftX + 370, y: sy + 33 }, color: C_BLUE, thickness: 1.6 });
      page.drawLine({ start: { x: leftX + 370, y: sy + 33 }, end: { x: leftX + 458, y: sy + 33 }, color: C_BLUE, thickness: 1.6 });
    } else {
      page.drawLine({ start: { x: leftX + 22, y: sy + 20 }, end: { x: leftX + 456, y: sy + 20 }, color: C_GREEN, thickness: 1.6 });
    }
  };
  drawSlabStrip(botY + 142, 'SECTION X-X (Short Span Lx, Outer Bottom dx, 45 deg Cranks 0.15L/0.25L/0.30L + Chairs @1000)', true);
  drawSlabStrip(botY + 68, 'SECTION Y-Y (Long Span Ly, Inner Layer dy over dx, Clear Cover = 20mm)', true);
  page.drawText('IS 456 Annex D-1.8 Corner Torsion Mesh (Lx/5 x Lx/5 Top & Bottom Mats): 0.75 Ast (2 Discont) | 0.375 Ast (1 Discont) | 0 (Cont)', {
    x: leftX + 12,
    y: botY + 38,
    size: 6.8,
    font: bold,
    color: C_AMBER,
  });
  page.drawText('Sunken Toilet Slab: 200mm step + double mat | Balcony Cantilever at Beam Bottom: closed shear hanger + 1.5Lc back anchor', {
    x: leftX + 12,
    y: botY + 20,
    size: 6.6,
    font: body,
    color: C_SUB,
  });

  // RIGHT: Slab Schedule Table
  const rightX = leftX + leftW + 8;
  const rightW = A3_W - MARGIN - 8 - rightX;
  drawBoxTitle(page, bold, rightX, botY, rightW, topY - botY, '3. TWO-WAY / ONE-WAY / CANTILEVER SLAB SCHEDULE (TABLE 26)');
  drawVectorTable(
    page,
    bold,
    body,
    rightX + 6,
    topY - 22,
    slabAndStaircaseSheet.rows,
    [
      { header: 'SLAB', w: 40, get: r => r.panelTag || r.panelId },
      { header: 'ROLE', w: 64, get: r => r.panelRole },
      { header: 'C#', w: 22, get: r => `T${r.table26CaseId}` },
      { header: 'Lx x Ly (mm)', w: 70, get: r => `${r.lxMm}x${r.lyMm}` },
      { header: 't / dx / dy', w: 64, get: r => `${r.thicknessMm}/${r.dxMm}/${r.dyMm}` },
      { header: 'MAIN X', w: 74, get: r => r.shortSpanSteel },
      { header: 'DIST Y', w: 74, get: r => r.longSpanSteel },
      { header: 'CHAIRS', w: 84, get: r => r.barChairSpec },
      { header: 'TORSION MAT (Lx/5)', w: 98, get: r => r.torsionCornerMatSpec },
    ],
    13.5,
    46,
  );
}

function renderSheetS04(
  page: PDFPage,
  bold: PDFFont,
  body: PDFFont,
  result: DbrReportResult,
  pack: ConsultantDrawingPack,
  projectName: string,
) {
  const { slabAndStaircaseSheet, jointsAndGeneralNotesSheet } = pack;
  drawSheetFrame(page, bold, body, {
    sheetNo: 'S-04',
    sheetTitle: 'BEAM-COLUMN JOINTS, STAIRCASE Z-BEAM & FOLDED STAIR + IS 2502 BBS SUMMARY',
    projectName,
    revision: result.revision,
    scaleNote: '1:20 JOINTS / NTS BBS',
    summaryChip: `Ld Tension = 60d | Lap Comp = 46d | Cantilever >= 1.5Lc | IS 2502: 90 deg=2d, 45 deg=1d, 135 deg=3d`,
    diagnosticBanner: resolveDiagnosticBanner(result),
  });

  const topY = A3_H - MARGIN - 8;
  const botY = MARGIN + 62;
  const midY = botY + 250;
  const fullW = A3_W - MARGIN * 2 - 16;
  const leftX = MARGIN + 8;
  const boxW = (fullW - 24) / 4;
  const boxH = topY - midY;

  // TOP 4 JOINT & STAIRCASE VECTOR DETAIL BOXES
  // Box 1: Exterior & Cantilever Beam-Column Joint
  const b1 = leftX;
  drawBoxTitle(page, bold, b1, midY, boxW, boxH, '1. EXTERIOR & CANTILEVER BEAM-COL JOINT');
  page.drawRectangle({ x: b1 + 30, y: midY + 75, width: 34, height: 145, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
  page.drawRectangle({ x: b1 + 64, y: midY + 122, width: 170, height: 42, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
  page.drawLine({ start: { x: b1 + 228, y: midY + 158 }, end: { x: b1 + 38, y: midY + 158 }, color: C_RED, thickness: 1.9 });
  page.drawLine({ start: { x: b1 + 38, y: midY + 158 }, end: { x: b1 + 38, y: midY + 95 }, color: C_RED, thickness: 1.9 });
  page.drawLine({ start: { x: b1 + 228, y: midY + 128 }, end: { x: b1 + 44, y: midY + 128 }, color: C_BLUE, thickness: 1.9 });
  page.drawLine({ start: { x: b1 + 44, y: midY + 128 }, end: { x: b1 + 44, y: midY + 190 }, color: C_BLUE, thickness: 1.9 });
  for (const hy of [126, 136, 146, 156]) {
    page.drawLine({ start: { x: b1 + 33, y: midY + hy }, end: { x: b1 + 61, y: midY + hy }, color: C_GREEN, thickness: 1.2 });
  }
  page.drawText('90 deg L Anchorage >= Ld (60d) into Core', { x: b1 + 14, y: midY + 46, size: 7.0, font: bold, color: C_RED });
  page.drawText('IS 13920 Joint Core Hoops @ 100 c/c + 1st @50mm', { x: b1 + 14, y: midY + 30, size: 6.7, font: body, color: C_GREEN });
  page.drawText('Cantilever Beam: Top >= max(1.5Lc, 60d) + 90 deg Hook', { x: b1 + 14, y: midY + 14, size: 6.7, font: body, color: C_SUB });

  // Box 2: Interior Continuous Beam-Column Joint
  const b2 = b1 + boxW + 8;
  drawBoxTitle(page, bold, b2, midY, boxW, boxH, '2. INTERIOR BEAM-COL JOINT (NO SPLICE 2d)');
  page.drawRectangle({ x: b2 + 115, y: midY + 75, width: 38, height: 145, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
  page.drawRectangle({ x: b2 + 22, y: midY + 122, width: 224, height: 42, color: C_CONC, borderColor: C_INK, borderWidth: 1.0 });
  page.drawLine({ start: { x: b2 + 26, y: midY + 158 }, end: { x: b2 + 242, y: midY + 158 }, color: C_RED, thickness: 1.9 });
  page.drawLine({ start: { x: b2 + 26, y: midY + 128 }, end: { x: b2 + 242, y: midY + 128 }, color: C_BLUE, thickness: 1.9 });
  for (const sx of [78, 88, 98, 108, 158, 168, 178, 188]) {
    page.drawLine({ start: { x: b2 + sx, y: midY + 125 }, end: { x: b2 + sx, y: midY + 161 }, color: C_GREEN, thickness: 1.1 });
  }
  page.drawText('Continuous Top/Bot Through Joint Core', { x: b2 + 14, y: midY + 46, size: 7.0, font: bold, color: C_INK });
  page.drawText('1st Stirrup @ 50mm Each Face | 2d Confined', { x: b2 + 14, y: midY + 30, size: 6.7, font: bold, color: C_GREEN });
  page.drawText('Zero Lap Splices Within 2d Plastic Hinge Zone', { x: b2 + 14, y: midY + 14, size: 6.7, font: body, color: C_SUB });

  // Box 3: Cantilever Slab Dropped at Beam Bottom
  const b3 = b2 + boxW + 8;
  drawBoxTitle(page, bold, b3, midY, boxW, boxH, '3. CANTILEVER SLAB AT BEAM BOTTOM');
  page.drawRectangle({ x: b3 + 22, y: midY + 165, width: 92, height: 22, color: C_CONC, borderColor: C_INK, borderWidth: 0.9 });
  page.drawRectangle({ x: b3 + 114, y: midY + 108, width: 32, height: 79, color: C_MUTE, borderColor: C_INK, borderWidth: 1.0 });
  page.drawRectangle({ x: b3 + 146, y: midY + 108, width: 94, height: 22, color: rgb(1, 0.96, 0.86), borderColor: C_AMBER, borderWidth: 1.0 });
  page.drawLine({ start: { x: b3 + 28, y: midY + 181 }, end: { x: b3 + 132, y: midY + 181 }, color: C_RED, thickness: 1.8 });
  page.drawLine({ start: { x: b3 + 132, y: midY + 181 }, end: { x: b3 + 134, y: midY + 124 }, color: C_RED, thickness: 1.8 });
  page.drawLine({ start: { x: b3 + 134, y: midY + 124 }, end: { x: b3 + 232, y: midY + 124 }, color: C_RED, thickness: 1.8 });
  page.drawLine({ start: { x: b3 + 232, y: midY + 124 }, end: { x: b3 + 232, y: midY + 112 }, color: C_RED, thickness: 1.8 });
  page.drawRectangle({ x: b3 + 118, y: midY + 112, width: 24, height: 70, borderColor: C_GREEN, borderWidth: 1.3 });
  page.drawText('Closed Shear Hanger Inside Beam Flange', { x: b3 + 14, y: midY + 46, size: 7.0, font: bold, color: C_GREEN });
  page.drawText('Top Bar Anchored >= 1.5Lc Into Back-Span', { x: b3 + 14, y: midY + 30, size: 6.7, font: bold, color: C_RED });
  page.drawText('Sunken Balcony Soffit Flushing Beam Bottom', { x: b3 + 14, y: midY + 14, size: 6.7, font: body, color: C_SUB });

  // Box 4: Staircase Cranked Z-Beam & Folded Waist-Slab
  const b4 = b3 + boxW + 8;
  drawBoxTitle(page, bold, b4, midY, boxW, boxH, '4. STAIRCASE CRANKED Z-BEAM & FOLDED STAIR');
  // Z-beam vector profile
  page.drawLine({ start: { x: b4 + 26, y: midY + 185 }, end: { x: b4 + 102, y: midY + 185 }, color: C_INK, thickness: 1.2 });
  page.drawLine({ start: { x: b4 + 102, y: midY + 185 }, end: { x: b4 + 178, y: midY + 118 }, color: C_INK, thickness: 1.2 });
  page.drawLine({ start: { x: b4 + 178, y: midY + 118 }, end: { x: b4 + 244, y: midY + 118 }, color: C_INK, thickness: 1.2 });
  page.drawLine({ start: { x: b4 + 26, y: midY + 158 }, end: { x: b4 + 92, y: midY + 158 }, color: C_INK, thickness: 1.2 });
  page.drawLine({ start: { x: b4 + 92, y: midY + 158 }, end: { x: b4 + 168, y: midY + 91 }, color: C_INK, thickness: 1.2 });
  page.drawLine({ start: { x: b4 + 168, y: midY + 91 }, end: { x: b4 + 244, y: midY + 91 }, color: C_INK, thickness: 1.2 });
  // Crossed tension bars avoiding re-entrant corner spall!
  page.drawLine({ start: { x: b4 + 30, y: midY + 179 }, end: { x: b4 + 156, y: midY + 102 }, color: C_RED, thickness: 1.8 });
  page.drawLine({ start: { x: b4 + 64, y: midY + 194 }, end: { x: b4 + 240, y: midY + 97 }, color: C_BLUE, thickness: 1.8 });
  for (const kx of [95, 103, 168, 176]) {
    page.drawLine({ start: { x: b4 + kx, y: midY + (kx < 130 ? 156 : 90) }, end: { x: b4 + kx - 6, y: midY + (kx < 130 ? 186 : 120) }, color: C_GREEN, thickness: 1.2 });
  }
  const zb = slabAndStaircaseSheet.staircaseZBeam;
  const fd = slabAndStaircaseSheet.foldedStaircase;
  const stairNotes = [
    `Z-Beam ${zb.widthMm} x ${zb.waistDepthMm} mm | Knee anchorage ${zb.kneeLoopAnchorageMm} mm`,
    `Knee links: ${zb.stirrupAtKneeSpec}`,
    `Midspan links: ${zb.stirrupMidspanSpec}`,
    `Folded stair waist: ${fd.waistThicknessMm} mm`,
    fd.foldedStepStirrupSpec,
  ];
  stairNotes.forEach((note, i) => {
    const font = i === 0 || i === 3 ? bold : body;
    const text = cleanAscii(note);
    const size = Math.min(6.8, (boxW - 20) / font.widthOfTextAtSize(text, 1));
    page.drawText(text, { x: b4 + 10, y: midY + 58 - i * 11, size, font, color: i < 3 ? C_INK : C_SUB });
  });

  // BOTTOM HALF: IS 2502 BBS Summary + General Execution Notes
  drawBoxTitle(page, bold, leftX, botY, 640, midY - botY - 8, '5. IS 2502 BAR BENDING SCHEDULE SUMMARY (60d TENSION / 46d COMP)');
  const bbsRows = result.bbs?.entries ?? [];
  drawVectorTable(
    page,
    bold,
    body,
    leftX + 6,
    midY - 30,
    bbsRows,
    [
      { header: 'MARK', w: 50, get: r => r.barMark },
      { header: 'MEMBER', w: 86, get: r => `${r.memberTag} (${r.memberType})` },
      { header: 'STORY', w: 72, get: r => r.story },
      { header: 'SHAPE (IS 2502)', w: 120, get: r => r.shapeCode },
      { header: 'DIA', w: 36, get: r => `T${r.diameterMm}` },
      { header: 'QTY', w: 40, get: r => String(r.barCount) },
      { header: 'CUT(mm)', w: 54, get: r => String(r.cutLengthMm) },
      { header: 'LEN(m)', w: 54, get: r => r.totalLengthM.toFixed(1) },
      { header: 'WT(kg)', w: 58, get: r => r.totalWeightKg.toFixed(1) },
    ],
    13.0,
    14,
  );

  const notesX = leftX + 648;
  const notesW = A3_W - MARGIN - 8 - notesX;
  drawBoxTitle(page, bold, notesX, botY, notesW, midY - botY - 8, '6. GENERAL STRUCTURAL EXECUTION NOTES');
  let ny = midY - 34;
  for (const note of jointsAndGeneralNotesSheet.generalNotes) {
    page.drawText(fitText(`* ${note}`, 82), { x: notesX + 10, y: ny, size: 7.2, font: body, color: C_INK });
    ny -= 16;
  }
  const lap = jointsAndGeneralNotesSheet.lapAndDevelopmentLengths;
  page.drawText(`Lap & Hook Rules: Tension=${lap.tensionMultiplierD}d | Comp=${lap.compressionMultiplierD}d | Max Lap/Sec=${lap.maxLapPctAtSection}% | Cant>=${lap.cantileverBackAnchorMinRatio}Lc`, {
    x: notesX + 10,
    y: ny - 8,
    size: 7.1,
    font: bold,
    color: C_AMBER,
  });
  page.drawText(`IS 2502 Bend Deductions: ${lap.bendDeductions}`, { x: notesX + 10, y: ny - 24, size: 7.0, font: bold, color: C_BLUE });
  page.drawText(`BOQ Totals: Conc ${(result.concreteM3 ?? 0).toFixed(1)} m3 | Rebar ${(result.steelMt ?? 0).toFixed(2)} MT (${result.concreteGrade}/${result.steelGrade}D)`, {
    x: notesX + 10,
    y: ny - 42,
    size: 7.4,
    font: bold,
    color: C_GREEN,
  });
}

export async function renderConsultantConstructionPdf(
  result: DbrReportResult,
  buildingName: string,
  consultantPack: ConsultantDrawingPack,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const body = await pdf.embedFont(StandardFonts.Helvetica);

  const s01 = pdf.addPage([A3_W, A3_H]);
  renderSheetS01(s01, bold, body, result, consultantPack, buildingName);

  const s02 = pdf.addPage([A3_W, A3_H]);
  renderSheetS02(s02, bold, body, result, consultantPack, buildingName);

  const s03 = pdf.addPage([A3_W, A3_H]);
  renderSheetS03(s03, bold, body, result, consultantPack, buildingName);

  const s04 = pdf.addPage([A3_W, A3_H]);
  renderSheetS04(s04, bold, body, result, consultantPack, buildingName);

  return pdf.save();
}
