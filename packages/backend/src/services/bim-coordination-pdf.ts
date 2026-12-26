import type { BimFederatedModel } from '@ai-floor-planner/bim-engine';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';

const cleanAscii = (value: string, maxLen = 115) =>
  String(value ?? '')
    .replace(/Ø/g, '#')
    .replace(/³/g, '3')
    .replace(/²/g, '2')
    .replace(/·/g, '-')
    .replace(/₹/g, 'INR ')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/—/g, '-')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, maxLen);

function badgeRgb(color: 'emerald' | 'amber' | 'rose') {
  if (color === 'emerald') return rgb(0.05, 0.58, 0.39);
  if (color === 'amber') return rgb(0.84, 0.49, 0.06);
  return rgb(0.86, 0.18, 0.22);
}

function fmtCurrency(amount: number, currency: 'INR' | 'USD'): string {
  if (currency === 'USD') return `$${Math.round(amount).toLocaleString('en-US')}`;
  if (amount >= 10_000_000) return `INR ${(amount / 10_000_000).toFixed(2)} Cr`;
  if (amount >= 100_000) return `INR ${(amount / 100_000).toFixed(2)} L`;
  return `INR ${Math.round(amount).toLocaleString('en-US')}`;
}

function drawChrome(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  title: string,
  pageNum: number,
  totalPages: number,
  buildingName: string,
  diagnosticBanner?: string,
) {
  const { width, height } = page.getSize();
  // Top obsidian banner
  page.drawRectangle({ x: 0, y: height - 54, width, height: 54, color: rgb(0.09, 0.11, 0.14) });
  page.drawRectangle({ x: 0, y: height - 56, width, height: 2, color: diagnosticBanner ? rgb(0.86, 0.18, 0.22) : rgb(0.71, 0.33, 0.04) });
  page.drawText('OPENBIM IFC4 & 3D MEP COORDINATION REPORT', {
    x: 42,
    y: height - 24,
    size: 8,
    font: bold,
    color: rgb(0.96, 0.68, 0.32),
  });
  if (diagnosticBanner) {
    page.drawRectangle({ x: 274, y: height - 27, width: 214, height: 13, color: rgb(0.82, 0.16, 0.20) });
    page.drawText(cleanAscii(diagnosticBanner, 42), {
      x: 279,
      y: height - 23,
      size: 6.8,
      font: bold,
      color: rgb(1, 1, 1),
    });
  }
  page.drawText(cleanAscii(`${title}  -  ${buildingName}`, 95), {
    x: 42,
    y: height - 42,
    size: 12,
    font: bold,
    color: rgb(1, 1, 1),
  });
  page.drawText(`Page ${pageNum} of ${totalPages}`, {
    x: width - 98,
    y: height - 38,
    size: 8.5,
    font,
    color: rgb(0.78, 0.81, 0.85),
  });

  // Bottom hairline footer
  page.drawLine({
    start: { x: 42, y: 34 },
    end: { x: width - 42, y: 34 },
    thickness: 0.6,
    color: rgb(0.84, 0.82, 0.78),
  });
  page.drawText('Architectural Studio · OpenBIM IFC4 Coordination Deliverable · Confidential', {
    x: 42,
    y: 20,
    size: 7.5,
    font,
    color: rgb(0.42, 0.45, 0.50),
  });
  page.drawText('ISO 16739 IFC4 / BCF 2.1 / IDS Audited', {
    x: width - 205,
    y: 20,
    size: 7.5,
    font: bold,
    color: rgb(0.32, 0.36, 0.41),
  });
}

function drawSectionHeading(page: PDFPage, bold: PDFFont, x: number, y: number, text: string) {
  page.drawRectangle({ x, y: y - 4, width: 511, height: 20, color: rgb(0.95, 0.94, 0.91) });
  page.drawRectangle({ x, y: y - 4, width: 3.5, height: 20, color: rgb(0.71, 0.33, 0.04) });
  page.drawText(cleanAscii(text, 90), {
    x: x + 10,
    y: y + 2,
    size: 9.5,
    font: bold,
    color: rgb(0.11, 0.13, 0.17),
  });
}

function drawTableRow(
  page: PDFPage,
  font: PDFFont,
  bold: PDFFont,
  x: number,
  y: number,
  cols: readonly { text: string; w: number; align?: 'left' | 'right' }[],
  isHeader = false,
  zebra = false,
  accentColor?: ReturnType<typeof rgb>,
) {
  const rowH = isHeader ? 18 : 15;
  const totalW = cols.reduce((a, c) => a + c.w, 0);
  if (isHeader) {
    page.drawRectangle({ x, y: y - 4, width: totalW, height: rowH, color: rgb(0.14, 0.17, 0.21) });
  } else if (zebra) {
    page.drawRectangle({ x, y: y - 3, width: totalW, height: rowH, color: rgb(0.97, 0.96, 0.94) });
  }

  let cx = x + 6;
  for (let i = 0; i < cols.length; i++) {
    const col = cols[i]!;
    const txt = cleanAscii(col.text, Math.max(8, Math.floor(col.w / 4.2)));
    const f = isHeader ? bold : i === 0 ? bold : font;
    const colColor = isHeader
      ? rgb(1, 1, 1)
      : accentColor && i === cols.length - 1
        ? accentColor
        : rgb(0.16, 0.19, 0.23);

    const drawX =
      col.align === 'right'
        ? cx + col.w - 12 - f.widthOfTextAtSize(txt, isHeader ? 7.5 : 7.5)
        : cx;

    page.drawText(txt, {
      x: Math.max(cx, drawX),
      y: y + 1,
      size: 7.5,
      font: f,
      color: colColor,
    });
    cx += col.w;
  }
}

/**
 * Renders a multi-page, consulting-grade OpenBIM IFC4 & 3D MEP Coordination PDF report (> 25 KB).
 */
export async function renderBimCoordinationPdf(model: BimFederatedModel): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`OpenBIM Coordination Report - ${cleanAscii(model.buildingName)}`);
  doc.setSubject('IFC4 Federated Model, MEP Routing, 3D Clash Resolution & 5D BOQ');
  doc.setCreator('Architectural BIM & MEP Coordination Studio');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const totalPages = 7;

  const hardCount = model.clashes.filter(c => c.severity === 'HARD').length;
  const clearCount = model.clashes.filter(c => c.severity === 'CLEARANCE').length;
  const coordReady =
    model.idsAudit.coordinationReady ??
    (hardCount === 0 && model.idsAudit.grade !== 'CRITICAL' && model.idsAudit.grade !== 'NEEDS_COORDINATION');
  const diagnosticTag = coordReady ? undefined : `DIAGNOSTIC ONLY - ${hardCount} HARD CLASHES`;

  // ── PAGE 1: Executive BIM Coordination Summary & 5-Pillar IDS Audit ──────────
  const p1 = doc.addPage([595.28, 841.89]);
  drawChrome(p1, font, bold, 'Executive OpenBIM Summary & IDS Audit', 1, totalPages, model.buildingName, diagnosticTag);

  // KPI Cards Row
  const scoreColor = badgeRgb(model.idsAudit.badgeColor);

  const cards = [
    coordReady
      ? { label: 'BIM AUDIT SCORE', val: `${model.idsAudit.bimScore} / 100`, sub: model.idsAudit.grade.replace(/_/g, ' '), accent: scoreColor }
      : { label: 'COORDINATION', val: 'FAILED', sub: `Metadata ${model.idsAudit.bimScore}/100 · ${model.idsAudit.grade.replace(/_/g, ' ')}`, accent: badgeRgb('rose') },
    { label: 'HARD CLASHES', val: `${hardCount}`, sub: `${clearCount} clearance warnings`, accent: hardCount === 0 ? badgeRgb('emerald') : badgeRgb('rose') },
    { label: 'MIN HEADROOM', val: `${model.minHeadroomMm} mm`, sub: model.minHeadroomMm >= 2400 ? 'NBC >= 2400mm PASS' : 'Below 2400mm limit', accent: model.minHeadroomMm >= 2400 ? badgeRgb('emerald') : badgeRgb('amber') },
    { label: '5D PROJECT COST', val: fmtCurrency(model.boq5d.totalProjectCost, model.boq5d.currency), sub: `${model.boq5d.subtotals.length} Trades Quantified`, accent: rgb(0.11, 0.24, 0.45) },
  ];

  cards.forEach((c, idx) => {
    const x = 42 + idx * 130;
    const y = 698;
    p1.drawRectangle({ x, y, width: 121, height: 68, color: rgb(0.98, 0.98, 0.96), borderColor: rgb(0.86, 0.84, 0.80), borderWidth: 0.8 });
    p1.drawRectangle({ x, y: y + 65, width: 121, height: 3, color: c.accent });
    p1.drawText(c.label, { x: x + 8, y: y + 50, size: 7, font: bold, color: rgb(0.42, 0.46, 0.52) });
    p1.drawText(cleanAscii(c.val, 18), { x: x + 8, y: y + 26, size: 13.5, font: bold, color: c.accent });
    p1.drawText(cleanAscii(c.sub, 24), { x: x + 8, y: y + 10, size: 7.2, font, color: rgb(0.32, 0.36, 0.41) });
  });

  // IFC4 Schema Verification Telemetry Box
  drawSectionHeading(p1, bold, 42, 668, '1. OpenBIM Schema Verification & Single-Revision Provenance');
  const metaRows = [
    ['Project / Building ID', `${model.buildingName} (${model.buildingId})`, 'IFC4 Compiler Engine', model.ifcVerification.compilerEngine],
    ['Revision / Arch Hash', `${model.revisionId ?? 'REV-1'} (${model.architectureGeometryHash?.slice(0, 12) ?? model.canonicalRevisionHash})`, 'Code Regime', model.codeRegimeMeta?.label ?? model.codeRegime ?? 'NBC 2016 (15m)'],
    ['Spatial Storeys Contained', `${model.storeys.length} Building Storeys`, '@ifc-lite/sdk Status', `${model.ifcVerification.schema} - ${model.ifcVerification.completeness.toUpperCase()} (${model.ifcVerification.entityCount} Entities)`],
    ['MEP Segments / Equipment', `${model.mep.segments.length} 3D Runs / ${model.mep.equipment.length} Plant Nodes`, 'Generated Timestamp', model.generatedAt],
  ];
  let my = 640;
  metaRows.forEach((r, i) => {
    drawTableRow(
      p1,
      font,
      bold,
      42,
      my,
      [
        { text: r[0]!, w: 125 },
        { text: r[1]!, w: 135 },
        { text: r[2]!, w: 125 },
        { text: r[3]!, w: 126 },
      ],
      false,
      i % 2 === 1,
    );
    my -= 17;
  });

  // 5-Pillar IDS Compliance Audit Table + Visual Progress Bars
  drawSectionHeading(p1, bold, 42, 545, '2. Information Delivery Specification (IDS) 5-Pillar Scorecard');
  let iy = 516;
  drawTableRow(
    p1,
    font,
    bold,
    42,
    iy,
    [
      { text: 'Audit Pillar', w: 175 },
      { text: 'Metric Verified', w: 165 },
      { text: 'Score', w: 70, align: 'right' },
      { text: 'Result', w: 101, align: 'right' },
    ],
    true,
  );
  iy -= 20;

  model.idsAudit.checks.forEach((chk, idx) => {
    const col = chk.status === 'PASS' ? badgeRgb('emerald') : chk.status === 'WARN' ? badgeRgb('amber') : badgeRgb('rose');
    drawTableRow(
      p1,
      font,
      bold,
      42,
      iy,
      [
        { text: chk.title, w: 175 },
        { text: chk.metricLabel, w: 165 },
        { text: `${chk.earnedPoints} / ${chk.maxPoints}`, w: 70, align: 'right' },
        { text: chk.status, w: 101, align: 'right' },
      ],
      false,
      idx % 2 === 1,
      col,
    );
    // Detail sub-line + visual score bar
    p1.drawText(cleanAscii(chk.details, 98), { x: 48, y: iy - 12, size: 6.8, font, color: rgb(0.38, 0.42, 0.47) });
    p1.drawRectangle({ x: 48, y: iy - 19, width: 498, height: 4, color: rgb(0.90, 0.89, 0.86) });
    const fillW = Math.max(4, Math.round((chk.earnedPoints / Math.max(1, chk.maxPoints)) * 498));
    p1.drawRectangle({ x: 48, y: iy - 19, width: fillW, height: 4, color: col });
    iy -= 36;
  });

  // Visual Element Class Breakdown Chart
  drawSectionHeading(p1, bold, 42, 310, '3. IFC4 Element Distribution by Class');
  const classPairs = Object.entries(model.ifcVerification.classCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const maxClassVal = Math.max(1, ...classPairs.map(p => p[1]));
  let cy = 280;
  classPairs.forEach(([cls, cnt]) => {
    p1.drawText(cleanAscii(cls, 28), { x: 48, y: cy, size: 7.5, font: bold, color: rgb(0.20, 0.24, 0.29) });
    p1.drawRectangle({ x: 200, y: cy - 1, width: 295, height: 9, color: rgb(0.93, 0.92, 0.90) });
    p1.drawRectangle({
      x: 200,
      y: cy - 1,
      width: Math.max(6, Math.round((cnt / maxClassVal) * 295)),
      height: 9,
      color: rgb(0.11, 0.36, 0.56),
    });
    p1.drawText(`${cnt}`, { x: 506, y: cy, size: 7.5, font: bold, color: rgb(0.16, 0.19, 0.23) });
    cy -= 19;
  });

  // ── PAGE 2: 3D Clash Resolution Matrix & Reroute Proof ──────────────────────
  const p2 = doc.addPage([595.28, 841.89]);
  drawChrome(p2, font, bold, '3D Clash Coordination & Headroom Verification', 2, totalPages, model.buildingName, diagnosticTag);

  drawSectionHeading(p2, bold, 42, 748, '4. Clash Auto-Reroute Solver Verification');
  const rr = model.rerouteSummary;
  const summaryStats = [
    ['Initial Clashes Detected', `${rr.clashesBeforeCount} (${rr.hardClashesBefore} Hard / ${rr.clearanceClashesBefore} Clearance)`],
    ['Residual Hard Clashes', `${rr.hardClashesAfter} Hard Clashes Remaining (${rr.clearanceClashesAfter} Clearance)`],
    ['Segments Coordinated / Sleeved', `${rr.segmentsModifiedCount} Rerouted Runs · ${rr.sleevesAddedCount} Core/Beam Sleeves`],
    ['Verified Minimum Ceiling Clear', `${rr.minClearHeadroomMm} mm Above Finished Floor Level`],
  ];
  let sy2 = 720;
  summaryStats.forEach((row, idx) => {
    drawTableRow(
      p2,
      font,
      bold,
      42,
      sy2,
      [
        { text: row[0]!, w: 190 },
        { text: row[1]!, w: 321 },
      ],
      false,
      idx % 2 === 1,
      idx === 1 && rr.hardClashesAfter === 0 ? badgeRgb('emerald') : undefined,
    );
    sy2 -= 17;
  });

  drawSectionHeading(p2, bold, 42, 632, '5. Active Clash Matrix (IFC Geometry & Coordinate Audit)');
  let cmy = 602;
  if (model.clashes.length === 0) {
    p2.drawRectangle({ x: 42, y: 550, width: 511, height: 42, color: rgb(0.92, 0.98, 0.95), borderColor: badgeRgb('emerald'), borderWidth: 1 });
    p2.drawText('ZERO CLASHES VERIFIED: All Plumbing, Electrical, HVAC, Fire & Structural runs coordinated.', {
      x: 56,
      y: 572,
      size: 9,
      font: bold,
      color: badgeRgb('emerald'),
    });
    p2.drawText(`Minimum clear soffit headroom maintained at ${model.minHeadroomMm}mm across all stories.`, {
      x: 56,
      y: 558,
      size: 8,
      font,
      color: rgb(0.18, 0.25, 0.22),
    });
    cmy = 524;
  } else {
    drawTableRow(
      p2,
      font,
      bold,
      42,
      cmy,
      [
        { text: 'Code', w: 58 },
        { text: 'Pair Type', w: 105 },
        { text: 'Element A vs Element B', w: 225 },
        { text: 'Story', w: 65 },
        { text: 'Status', w: 58, align: 'right' },
      ],
      true,
    );
    cmy -= 18;
    model.clashes.slice(0, 18).forEach((cl, idx) => {
      const col = cl.severity === 'HARD' ? badgeRgb('rose') : badgeRgb('amber');
      drawTableRow(
        p2,
        font,
        bold,
        42,
        cmy,
        [
          { text: cl.code, w: 58 },
          { text: cl.pairKind, w: 105 },
          { text: `${cl.elementAId} vs ${cl.elementBId}`, w: 225 },
          { text: cl.storyName, w: 65 },
          { text: cl.severity, w: 58, align: 'right' },
        ],
        false,
        idx % 2 === 1,
        col,
      );
      cmy -= 16;
    });
  }

  // Rerouted engineering log
  const logStart = Math.min(cmy - 18, 510);
  drawSectionHeading(p2, bold, 42, logStart, '6. Engineering Reroute & Sleeve Coordination Log');
  let ly = logStart - 24;
  const logs = rr.reroutedLog.length > 0 ? rr.reroutedLog : ['Initial ceiling coordination run verified; invoke 1-Click Auto-Reroute to coordinate clashes below beam soffits.'];
  logs.slice(0, 16).forEach((entry, idx) => {
    if (ly < 62) return;
    p2.drawText(cleanAscii(`${idx + 1}. ${entry}`, 106), { x: 48, y: ly, size: 7.4, font, color: rgb(0.22, 0.25, 0.30) });
    ly -= 14;
  });

  // ── PAGE 3: Multi-Discipline MEP Engineering Schedules ──────────────────────
  const p3 = doc.addPage([595.28, 841.89]);
  drawChrome(p3, font, bold, 'MEP Engineering Calculations & Plant Sizing', 3, totalPages, model.buildingName, diagnosticTag);

  const plm = model.mep.schedules.plumbing;
  const elc = model.mep.schedules.electrical;
  const hvc = model.mep.schedules.hvac;
  const fir = model.mep.schedules.fire;

  drawSectionHeading(p3, bold, 42, 748, '7. Plumbing Water Supply, Drainage & Storage Schedule (NBC 135 LPCD)');
  const plmSummary = [
    ['Estimated Occupancy', `${plm.occupancyCount} Persons @ ${plm.lpcd} LPCD`, 'Daily Domestic Demand', `${plm.dailyDemandLiters.toLocaleString()} Liters/day`],
    ['UGWT Domestic Volume', `${plm.ugwtCapacityLiters.toLocaleString()} Liters`, 'Terrace OHT Volume', `${plm.ohtCapacityLiters.toLocaleString()} Liters`],
    ['Fixture Load (DFU / WSFU)', `${plm.totalDfu} DFU / ${plm.totalWsfu} WSFU`, 'Peak Flow / Booster', `${plm.totalPeakFlowLpm} LPM / ${plm.boosterPumpHp} HP (1W+1S)`],
  ];
  let y3 = 720;
  plmSummary.forEach((r, i) => {
    drawTableRow(p3, font, bold, 42, y3, [{ text: r[0]!, w: 125 }, { text: r[1]!, w: 130 }, { text: r[2]!, w: 125 }, { text: r[3]!, w: 131 }], false, i % 2 === 1);
    y3 -= 16;
  });

  drawSectionHeading(p3, bold, 42, 650, '8. Electrical Load Summary, Rising Main & Standby Power Sizing');
  const elcSummary = [
    ['Connected Building Load', `${elc.totalConnectedLoadKw} kW`, 'Diversified Max Demand', `${elc.diversifiedMaxDemandKw} kW (${elc.apparentPowerKva} kVA @ 0.9 PF)`],
    ['Unit Loads / Common Area', `Common ${elc.commonAreaLoadKw} kW / Lift+Pump ${elc.liftAndPumpLoadKw} kW`, 'Rising Main Busbar', `${elc.risingMainBusbarRatingA} A 415V 3-Ph TPN`],
    ['Substation Transformer', `${elc.recommendedTransformerKva} kVA 11kV/433V Dry Type`, 'Acoustic Standby DG Set', `${elc.recommendedDgSetKva} kVA AMF Auto-Sync`],
  ];
  y3 = 622;
  elcSummary.forEach((r, i) => {
    drawTableRow(p3, font, bold, 42, y3, [{ text: r[0]!, w: 125 }, { text: r[1]!, w: 130 }, { text: r[2]!, w: 125 }, { text: r[3]!, w: 131 }], false, i % 2 === 1);
    y3 -= 16;
  });

  drawSectionHeading(p3, bold, 42, 552, '9. HVAC Thermal Cooling Load & Ventilation Sizing (ASHRAE)');
  const hvcSummary = [
    ['Total Cooling Capacity', `${hvc.totalCoolingLoadTr} TR (${hvc.totalCoolingLoadBtuHr.toLocaleString()} BTU/hr)`, 'Indoor / Outdoor Units', `${hvc.iduCount} IDUs / ${hvc.oduCount} Inverter ODUs`],
    ['Treated Fresh Air Supply', `${hvc.totalSupplyAirCfm} CFM (${hvc.freshAirAch} ACH)`, 'Wet Zone Exhaust Air', `${hvc.totalExhaustCfm} CFM Ducted`],
  ];
  y3 = 524;
  hvcSummary.forEach((r, i) => {
    drawTableRow(p3, font, bold, 42, y3, [{ text: r[0]!, w: 125 }, { text: r[1]!, w: 130 }, { text: r[2]!, w: 125 }, { text: r[3]!, w: 131 }], false, i % 2 === 1);
    y3 -= 16;
  });

  drawSectionHeading(p3, bold, 42, 468, '10. Fire Protection & Life Safety Schedule (NBC Part IV)');
  const firSummary = [
    ['Building Height / Class', `${fir.buildingHeightM} m (${fir.hazardClass})`, 'Wet Riser Main', `${fir.wetRiserCount} x ${fir.wetRiserDiaMm}mm MS Class-C`],
    ['Hydrants & Sprinklers', `${fir.hydrantValveCount} Landing Valves / ${fir.sprinklerHeadCount} Sprinklers`, 'Fire Reserves (UG+OHT)', `${fir.fireReserveUgwtLiters.toLocaleString()} L UGWT + ${fir.fireReserveOhtLiters.toLocaleString()} L OHT`],
    ['Fire Pump Skid', `${fir.firePumpFlowLpm} LPM @ ${fir.firePumpHeadM}m Head`, 'Pressurization Fans', `${fir.pressurizationFansCount} Staircase Fan(s)`],
  ];
  y3 = 440;
  firSummary.forEach((r, i) => {
    drawTableRow(p3, font, bold, 42, y3, [{ text: r[0]!, w: 125 }, { text: r[1]!, w: 130 }, { text: r[2]!, w: 125 }, { text: r[3]!, w: 131 }], false, i % 2 === 1);
    y3 -= 16;
  });

  // Sample HVAC & Electrical Flat Breakdown Table
  drawSectionHeading(p3, bold, 42, 368, '11. Story & Zone Distribution Schedule');
  y3 = 340;
  drawTableRow(
    p3,
    font,
    bold,
    42,
    y3,
    [
      { text: 'Story', w: 100 },
      { text: 'Elevation', w: 80 },
      { text: 'Storey Height', w: 90 },
      { text: 'Federated Elements', w: 120, align: 'right' },
      { text: 'Clashes', w: 121, align: 'right' },
    ],
    true,
  );
  y3 -= 18;
  model.storeys.forEach((st, idx) => {
    const elCnt = model.elements.filter(e => e.storyIndex === st.storyIndex).length;
    const clCnt = model.clashes.filter(c => c.storyIndex === st.storyIndex && c.severity === 'HARD').length;
    drawTableRow(
      p3,
      font,
      bold,
      42,
      y3,
      [
        { text: st.storyName, w: 100 },
        { text: `${(st.elevationMm / 1000).toFixed(2)} m`, w: 80 },
        { text: `${(st.heightMm / 1000).toFixed(2)} m`, w: 90 },
        { text: `${elCnt}`, w: 120, align: 'right' },
        { text: `${clCnt} Hard`, w: 121, align: 'right' },
      ],
      false,
      idx % 2 === 1,
      clCnt === 0 ? badgeRgb('emerald') : badgeRgb('rose'),
    );
    y3 -= 16;
  });

  // ── PAGE 4: Unified 6-Discipline 5D Cost BOQ ─────────────────────────────────
  const p4 = doc.addPage([595.28, 841.89]);
  drawChrome(p4, font, bold, '6-Discipline 5D Quantity & Cost BOQ', 4, totalPages, model.buildingName, diagnosticTag);

  drawSectionHeading(p4, bold, 42, 748, `12. Multi-Discipline 5D Cost Summary (${model.boq5d.currency})`);
  let y4 = 716;
  const maxSub = Math.max(1, ...model.boq5d.subtotals.map(s => s.totalCost));
  model.boq5d.subtotals.forEach(sub => {
    p4.drawText(sub.discipline, { x: 48, y: y4, size: 8, font: bold, color: rgb(0.16, 0.19, 0.24) });
    p4.drawRectangle({ x: 155, y: y4 - 1, width: 250, height: 10, color: rgb(0.93, 0.92, 0.90) });
    p4.drawRectangle({
      x: 155,
      y: y4 - 1,
      width: Math.max(6, Math.round((sub.totalCost / maxSub) * 250)),
      height: 10,
      color: rgb(0.71, 0.33, 0.04),
    });
    p4.drawText(`${fmtCurrency(sub.totalCost, model.boq5d.currency)} (${sub.sharePct.toFixed(1)}%)`, {
      x: 416,
      y: y4,
      size: 7.5,
      font: bold,
      color: rgb(0.15, 0.18, 0.22),
    });
    y4 -= 19;
  });

  drawSectionHeading(p4, bold, 42, 588, '13. Detailed 5D Bill of Quantities Schedule');
  y4 = 558;
  drawTableRow(
    p4,
    font,
    bold,
    42,
    y4,
    [
      { text: 'Code', w: 50 },
      { text: 'Discipline', w: 72 },
      { text: 'Description', w: 196 },
      { text: 'Qty & Unit', w: 68, align: 'right' },
      { text: 'Rate', w: 55, align: 'right' },
      { text: 'Total', w: 70, align: 'right' },
    ],
    true,
  );
  y4 -= 18;

  model.boq5d.items.slice(0, 26).forEach((it, idx) => {
    if (y4 < 78) return;
    drawTableRow(
      p4,
      font,
      bold,
      42,
      y4,
      [
        { text: it.itemCode, w: 50 },
        { text: it.discipline, w: 72 },
        { text: it.description, w: 196 },
        { text: `${it.quantity} ${it.unit}`, w: 68, align: 'right' },
        { text: `${it.unitRate}`, w: 55, align: 'right' },
        { text: fmtCurrency(it.totalCost, it.currency), w: 70, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y4 -= 16;
  });

  // Grand total footer bar
  p4.drawRectangle({ x: 42, y: 48, width: 511, height: 24, color: rgb(0.09, 0.11, 0.14) });
  p4.drawText('TOTAL COORDINATED 5D PROJECT ESTIMATE (6 DISCIPLINES):', {
    x: 52,
    y: 56,
    size: 8.5,
    font: bold,
    color: rgb(0.96, 0.68, 0.32),
  });
  const totalStr = `${fmtCurrency(model.boq5d.totalProjectCost, model.boq5d.currency)}  (${fmtCurrency(model.boq5d.costPerSqM, model.boq5d.currency)}/m2)`;
  p4.drawText(totalStr, {
    x: 542 - bold.widthOfTextAtSize(totalStr, 9),
    y: 56,
    size: 9,
    font: bold,
    color: rgb(1, 1, 1),
  });

  // ── PAGE 5: Complete MEP Plant, Unit DB & HVAC Cooling Register ─────────────
  const p5 = doc.addPage([595.28, 841.89]);
  drawChrome(p5, font, bold, 'MEP Equipment & Unit Distribution Schedules', 5, totalPages, model.buildingName, diagnosticTag);

  drawSectionHeading(p5, bold, 42, 748, '14. Major MEP Plant & Switchgear Equipment Register');
  let y5 = 720;
  drawTableRow(
    p5,
    font,
    bold,
    42,
    y5,
    [
      { text: 'Tag', w: 68 },
      { text: 'Discipline', w: 72 },
      { text: 'Equipment Description', w: 175 },
      { text: 'Rated Capacity', w: 105 },
      { text: 'Design Load', w: 91, align: 'right' },
    ],
    true,
  );
  y5 -= 18;
  model.mep.equipment.slice(0, 18).forEach((eq, idx) => {
    drawTableRow(
      p5,
      font,
      bold,
      42,
      y5,
      [
        { text: eq.tag, w: 68 },
        { text: eq.discipline, w: 72 },
        { text: eq.name, w: 175 },
        { text: eq.capacityLabel, w: 105 },
        { text: eq.loadLabel, w: 91, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y5 -= 15;
  });

  const plmHead = Math.min(y5 - 16, 428);
  drawSectionHeading(p5, bold, 42, plmHead, '15. Unit-Wise Plumbing & Electrical Feeder Schedule');
  y5 = plmHead - 28;
  drawTableRow(
    p5,
    font,
    bold,
    42,
    y5,
    [
      { text: 'Unit / Story', w: 120 },
      { text: 'DFU / WSFU', w: 80 },
      { text: 'Peak Flow', w: 70 },
      { text: 'Connected kW', w: 85, align: 'right' },
      { text: 'Demand kW', w: 78, align: 'right' },
      { text: 'MCB / Phase', w: 78, align: 'right' },
    ],
    true,
  );
  y5 -= 18;
  plm.rows.slice(0, 14).forEach((pr, idx) => {
    const er = elc.rows[idx];
    if (y5 < 65) return;
    drawTableRow(
      p5,
      font,
      bold,
      42,
      y5,
      [
        { text: `${pr.unitId} (${pr.storyName})`, w: 120 },
        { text: `${pr.totalDfu} / ${pr.totalWsfu}`, w: 80 },
        { text: `${pr.peakDemandLpm} LPM`, w: 70 },
        { text: er ? `${er.connectedLoadKw} kW` : '-', w: 85, align: 'right' },
        { text: er ? `${er.maximumDemandKw} kW` : '-', w: 78, align: 'right' },
        { text: er ? `${er.mcbRatingA}A ${er.phaseType === 'THREE_PHASE' ? '3P' : '1P'}` : '-', w: 78, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y5 -= 15;
  });

  // ── PAGE 6: 3D Vertical Riser Stack Vector Schematic & OpenBIM Elements ─────
  const p6 = doc.addPage([595.28, 841.89]);
  drawChrome(p6, font, bold, 'Vertical Shaft Riser Schematic & Element Register', 6, totalPages, model.buildingName, diagnosticTag);

  drawSectionHeading(p6, bold, 42, 748, '16. Multi-Story Shaft Riser & Headroom Elevation Schematic');
  // Draw vector elevation grid of stories and vertical MEP risers
  const diagX = 52;
  const diagY = 530;
  const diagW = 490;
  const diagH = 195;
  p6.drawRectangle({ x: diagX, y: diagY, width: diagW, height: diagH, color: rgb(0.98, 0.98, 0.97), borderColor: rgb(0.84, 0.82, 0.78), borderWidth: 0.8 });

  const numStories = Math.max(1, model.storeys.length);
  const storyH = Math.min(42, (diagH - 28) / numStories);
  for (let s = 0; s < numStories; s++) {
    const ly = diagY + 14 + s * storyH;
    p6.drawLine({ start: { x: diagX + 70, y: ly }, end: { x: diagX + diagW - 18, y: ly }, thickness: 1.5, color: rgb(0.28, 0.32, 0.38) });
    p6.drawText(cleanAscii(model.storeys[s]?.storyName ?? `L${s + 1}`, 12), { x: diagX + 10, y: ly + 4, size: 7, font: bold, color: rgb(0.25, 0.28, 0.33) });
    // Horizontal coordinated branch lines cleanly stratified beneath slab
    p6.drawLine({ start: { x: diagX + 140, y: ly + storyH - 8 }, end: { x: diagX + 430, y: ly + storyH - 8 }, thickness: 1.2, color: rgb(0.92, 0.62, 0.08) });
    p6.drawLine({ start: { x: diagX + 195, y: ly + storyH - 13 }, end: { x: diagX + 445, y: ly + storyH - 13 }, thickness: 1.4, color: rgb(0.06, 0.56, 0.82) });
    p6.drawLine({ start: { x: diagX + 250, y: ly + storyH - 18 }, end: { x: diagX + 460, y: ly + storyH - 18 }, thickness: 1.8, color: rgb(0.07, 0.64, 0.48) });
    p6.drawLine({ start: { x: diagX + 305, y: ly + storyH - 23 }, end: { x: diagX + 470, y: ly + storyH - 23 }, thickness: 1.4, color: rgb(0.85, 0.19, 0.24) });
  }
  const riserSpecs: Array<[number, string, ReturnType<typeof rgb>]> = [
    [diagX + 140, 'LT Bus', rgb(0.92, 0.62, 0.08)],
    [diagX + 195, 'CWS 50mm', rgb(0.06, 0.56, 0.82)],
    [diagX + 250, 'SWR 110mm', rgb(0.04, 0.38, 0.65)],
    [diagX + 305, 'HVAC Duct', rgb(0.07, 0.64, 0.48)],
    [diagX + 360, 'Fire 150mm', rgb(0.85, 0.19, 0.24)],
  ];
  const topRiserY = diagY + 14 + numStories * storyH;
  for (const [rx, label, col] of riserSpecs) {
    p6.drawLine({ start: { x: rx, y: diagY + 10 }, end: { x: rx, y: topRiserY }, thickness: 3, color: col });
    p6.drawText(label, { x: rx - 14, y: topRiserY + 4, size: 6.8, font: bold, color: col });
  }

  drawSectionHeading(p6, bold, 42, 504, '17. Sample Federated IFC4 Elements & GlobalId Audit Register');
  let y6 = 476;
  drawTableRow(
    p6,
    font,
    bold,
    42,
    y6,
    [
      { text: 'IFC4 GlobalId', w: 120 },
      { text: 'IFC Class', w: 92 },
      { text: 'Discipline', w: 68 },
      { text: 'Element Name', w: 165 },
      { text: 'Vol (m3)', w: 66, align: 'right' },
    ],
    true,
  );
  y6 -= 18;
  model.elements.slice(0, 24).forEach((el, idx) => {
    if (y6 < 62) return;
    drawTableRow(
      p6,
      font,
      bold,
      42,
      y6,
      [
        { text: el.globalId, w: 120 },
        { text: el.ifcClass, w: 92 },
        { text: el.discipline, w: 68 },
        { text: el.name, w: 165 },
        { text: el.volumeM3.toFixed(3), w: 66, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y6 -= 15;
  });

  // ── PAGE 7: HVAC Zone Breakdown & Coordinated 3D MEP Segment Register ───────
  const p7 = doc.addPage([595.28, 841.89]);
  drawChrome(p7, font, bold, 'HVAC Room Schedule & Coordinated MEP Run Register', 7, totalPages, model.buildingName, diagnosticTag);

  drawSectionHeading(p7, bold, 42, 748, '18. Room-By-Room HVAC Cooling & Fresh Air Schedule');
  let y7 = 720;
  drawTableRow(
    p7,
    font,
    bold,
    42,
    y7,
    [
      { text: 'Room Name', w: 120 },
      { text: 'Story', w: 80 },
      { text: 'Area m2', w: 60, align: 'right' },
      { text: 'Cooling TR', w: 65, align: 'right' },
      { text: 'BTU/hr', w: 72, align: 'right' },
      { text: 'Fresh CFM', w: 54, align: 'right' },
      { text: 'Terminal Type', w: 60, align: 'right' },
    ],
    true,
  );
  y7 -= 18;
  hvc.rows.slice(0, 14).forEach((hr, idx) => {
    drawTableRow(
      p7,
      font,
      bold,
      42,
      y7,
      [
        { text: hr.roomName, w: 120 },
        { text: hr.storyName, w: 80 },
        { text: `${hr.areaM2}`, w: 60, align: 'right' },
        { text: `${hr.coolingLoadTr}`, w: 65, align: 'right' },
        { text: `${hr.coolingLoadBtuHr}`, w: 72, align: 'right' },
        { text: `${hr.outdoorCfm}`, w: 54, align: 'right' },
        { text: hr.equipmentType.includes('Cassette') ? 'Duct/Cas' : 'VRF Wall', w: 60, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y7 -= 15;
  });

  const segHead = Math.min(y7 - 18, 465);
  drawSectionHeading(p7, bold, 42, segHead, '19. Coordinated 3D MEP Segment Elevations & Clearances');
  y7 = segHead - 28;
  drawTableRow(
    p7,
    font,
    bold,
    42,
    y7,
    [
      { text: 'Tag', w: 68 },
      { text: 'Discipline', w: 70 },
      { text: 'System Name', w: 138 },
      { text: 'Start XYZ (mm)', w: 96 },
      { text: 'End XYZ (mm)', w: 96 },
      { text: 'Headroom', w: 43, align: 'right' },
    ],
    true,
  );
  y7 -= 18;
  model.mep.segments.slice(0, 18).forEach((seg, idx) => {
    if (y7 < 62) return;
    drawTableRow(
      p7,
      font,
      bold,
      42,
      y7,
      [
        { text: seg.tag, w: 68 },
        { text: seg.discipline, w: 70 },
        { text: seg.systemName, w: 138 },
        { text: `${Math.round(seg.startMm[0])},${Math.round(seg.startMm[1])},${Math.round(seg.startMm[2])}`, w: 96 },
        { text: `${Math.round(seg.endMm[0])},${Math.round(seg.endMm[1])},${Math.round(seg.endMm[2])}`, w: 96 },
        { text: seg.clearanceToSlabMm ? `${seg.clearanceToSlabMm}` : 'Riser', w: 43, align: 'right' },
      ],
      false,
      idx % 2 === 1,
    );
    y7 -= 15;
  });

  return doc.save();
}
