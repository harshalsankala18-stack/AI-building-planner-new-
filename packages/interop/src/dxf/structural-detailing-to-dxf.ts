import type { Building } from '@ai-floor-planner/core';
import { FloorDrawing, point } from './drawing.js';

export interface StructuralDetailingDxfInput {
  readonly designCode: string;
  readonly seismicZone: string;
  readonly concreteGrade: string;
  readonly steelGrade: string;
  readonly concreteDensityKnM3: number;
  readonly steelDensityKgM3: number;
  readonly sbcKnM2: number;
  readonly maxDcRatio: number;
  readonly maxDriftRatio: number;
  readonly boundsMm: { readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number };
  readonly structuralRating?: { readonly totalScore: number; readonly grade: string };
  readonly columns: readonly {
    readonly id: string;
    readonly tag: string;
    readonly floorIndex: number;
    readonly widthMm: number;
    readonly depthMm: number;
    readonly xMm: number;
    readonly yMm: number;
    readonly bars: string;
    readonly ties: string;
    readonly dcRatio: number;
  }[];
  readonly beams: readonly {
    readonly id: string;
    readonly tag: string;
    readonly floorIndex: number;
    readonly spanM: number;
    readonly widthMm: number;
    readonly depthMm: number;
    readonly startMm: readonly [number, number];
    readonly endMm: readonly [number, number];
    readonly topBottomBars: string;
    readonly stirrups: string;
    readonly dcRatio: number;
  }[];
  readonly shearWalls: readonly {
    readonly id: string;
    readonly tag: string;
    readonly coreId: string;
    readonly floorIndex: number;
    readonly lengthMm: number;
    readonly thicknessMm: number;
    readonly verticalCurtain: string;
    readonly horizontalCurtain: string;
    readonly boundaryElementBars: string;
    readonly boundaryHoops: string;
  }[];
  readonly shearWallSegments?: readonly {
    readonly id: string;
    readonly tag: string;
    readonly floorIndex: number;
    readonly startMm: readonly [number, number];
    readonly endMm: readonly [number, number];
    readonly thicknessMm: number;
  }[];
  readonly footings: readonly {
    readonly footingId: string;
    readonly columnTag: string;
    readonly lengthM: number;
    readonly widthM: number;
    readonly depthMm: number;
    readonly rebar: string;
    readonly xMm: number;
    readonly yMm: number;
  }[];
  readonly bbs: {
    readonly totalSteelKg: number;
    readonly totalSteelMt: number;
    readonly totalConcreteM3: number;
    readonly steelIntensityKgM3: number;
    readonly byDiameter: readonly {
      readonly diameterMm: number;
      readonly label: string;
      readonly totalLengthM: number;
      readonly totalWeightKg: number;
    }[];
    readonly entries: readonly {
      readonly barMark: string;
      readonly memberTag: string;
      readonly memberType: string;
      readonly diameterMm: number;
      readonly barCount: number;
      readonly cutLengthMm: number;
      readonly totalWeightKg: number;
    }[];
  };
}

function drawBox(
  d: FloorDrawing,
  layer: Parameters<FloorDrawing['poly']>[0],
  cx: number,
  cy: number,
  w: number,
  h: number,
) {
  d.poly(layer, [
    point(cx - w / 2, cy - h / 2),
    point(cx + w / 2, cy - h / 2),
    point(cx + w / 2, cy + h / 2),
    point(cx - w / 2, cy + h / 2),
  ], true);
}

/**
 * Generates an engineering-grade Structural Detailing DXF containing:
 * 1) Column/Beam/Lift-Core Shear-Wall/Footing Framing Plan
 * 2) Typical Column + Shear-Wall Boundary + Beam Rebar Sections & Elevations
 * 3) Isolated Footing Plan & Section Detail
 * 4) Full BBS Table & Design Basis Notes on dedicated CAD layers.
 */
export function structuralDetailingToDxf(
  building: Building,
  evaluation: StructuralDetailingDxfInput,
) {
  const d = new FloorDrawing(building.createdAt, building.updatedAt, { allLayersOn: true });
  const b = evaluation.boundsMm;
  const planW = Math.max(8000, b.maxX - b.minX);

  // Sheet title banner
  d.text(
    'S-ANNO',
    `${building.name.toUpperCase()} — STRUCTURAL DETAILING & BBS (${evaluation.designCode}, ZONE ${evaluation.seismicZone})`,
    point(b.minX + planW * 0.5, b.minY - 1900),
    280,
  );
  d.text(
    'S-ANNO',
    `Grade: ${evaluation.concreteGrade} (${evaluation.concreteDensityKnM3} kN/m3) | ${evaluation.steelGrade} (${evaluation.steelDensityKgM3} kg/m3) | SBC: ${evaluation.sbcKnM2} kN/m2 | Max D/C: ${evaluation.maxDcRatio.toFixed(3)} | Rating: ${evaluation.structuralRating ? `${evaluation.structuralRating.totalScore}/100 (${evaluation.structuralRating.grade})` : 'VERIFIED'}`,
    point(b.minX + planW * 0.5, b.minY - 1400),
    170,
  );

  // 1. FRAMING & FOUNDATION PLAN (STORY 0 / BASE)
  const floor0Cols = evaluation.columns.filter(c => c.floorIndex === 0);
  const floor0Beams = evaluation.beams.filter(bm => bm.floorIndex === 0);
  const xLines = Array.from(new Set(floor0Cols.map(c => Math.round(c.xMm / 50) * 50))).sort((u, v) => u - v);
  const yLines = Array.from(new Set(floor0Cols.map(c => Math.round(c.yMm / 50) * 50))).sort((u, v) => u - v);

  xLines.forEach((xg, idx) => {
    d.line('S-GRID', point(xg, b.minY - 700), point(xg, b.maxY + 700));
    d.circle('S-GRID', point(xg, b.minY - 950), 220);
    d.text('S-ANNO', String.fromCharCode(65 + (idx % 26)), point(xg, b.minY - 950), 150);
  });
  yLines.forEach((yg, idx) => {
    d.line('S-GRID', point(b.minX - 700, yg), point(b.maxX + 700, yg));
    d.circle('S-GRID', point(b.minX - 950, yg), 220);
    d.text('S-ANNO', String(idx + 1), point(b.minX - 950, yg), 150);
  });

  // Footings on plan
  for (const ftg of evaluation.footings) {
    drawBox(d, 'S-FOOTING', ftg.xMm, ftg.yMm, ftg.widthM * 1000, ftg.lengthM * 1000);
    d.text('S-ANNO', `${ftg.footingId} (${ftg.lengthM}x${ftg.widthM}m)`, point(ftg.xMm, ftg.yMm + ftg.lengthM * 500 + 220), 115);
  }

  // Framing beams + tag
  for (const bm of floor0Beams) {
    const dx = bm.endMm[0] - bm.startMm[0];
    const dy = bm.endMm[1] - bm.startMm[1];
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (bm.widthMm / 2);
    const ny = (dx / len) * (bm.widthMm / 2);
    d.line('S-BEAM', point(bm.startMm[0] + nx, bm.startMm[1] + ny), point(bm.endMm[0] + nx, bm.endMm[1] + ny));
    d.line('S-BEAM', point(bm.startMm[0] - nx, bm.startMm[1] - ny), point(bm.endMm[0] - nx, bm.endMm[1] - ny));
    d.text(
      'S-ANNO',
      `${bm.tag} ${bm.widthMm}x${bm.depthMm}`,
      point((bm.startMm[0] + bm.endMm[0]) / 2, (bm.startMm[1] + bm.endMm[1]) / 2 - 140),
      105,
    );
  }

  // Lift-Core Shear Wall segments
  const floor0Walls = (evaluation.shearWallSegments ?? []).filter(w => w.floorIndex === 0);
  for (const sw of floor0Walls) {
    const dx = sw.endMm[0] - sw.startMm[0];
    const dy = sw.endMm[1] - sw.startMm[1];
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (sw.thicknessMm / 2);
    const ny = (dx / len) * (sw.thicknessMm / 2);
    d.poly('S-SHEAR-WALL', [
      point(sw.startMm[0] + nx, sw.startMm[1] + ny),
      point(sw.endMm[0] + nx, sw.endMm[1] + ny),
      point(sw.endMm[0] - nx, sw.endMm[1] - ny),
      point(sw.startMm[0] - nx, sw.startMm[1] - ny),
    ], true);
    d.text('S-ANNO', `${sw.tag} (${sw.thicknessMm}mm)`, point((sw.startMm[0] + sw.endMm[0]) / 2, (sw.startMm[1] + sw.endMm[1]) / 2), 115);
  }

  // Columns on plan
  for (const col of floor0Cols) {
    drawBox(d, 'S-COLS', col.xMm, col.yMm, col.widthMm, col.depthMm);
    d.text('S-ANNO', `${col.tag} (${col.widthMm}x${col.depthMm})`, point(col.xMm + col.widthMm * 0.65, col.yMm - col.depthMm * 0.55), 110);
  }

  // 2. REBAR SECTIONS & BEAM ELEVATION (OFFSET RIGHT OF PLAN)
  const secOriginX = b.maxX + 3500;
  const secOriginY = b.minY + 1200;
  const repCol = floor0Cols[0];
  const repBeam = floor0Beams[0];

  // Typical Column Cross-Section (magnified 4x for clarity in CAD)
  const sc = 4;
  const cw = (repCol?.widthMm ?? 300) * sc;
  const cd = (repCol?.depthMm ?? 450) * sc;
  d.text('S-ANNO', `TYPICAL COLUMN SECTION (${repCol?.tag ?? 'C1'} ${repCol?.widthMm ?? 300}x${repCol?.depthMm ?? 450}mm)`, point(secOriginX + cw / 2, secOriginY - 350), 150);
  drawBox(d, 'S-COLS', secOriginX + cw / 2, secOriginY + cd / 2, cw, cd);
  drawBox(d, 'S-REBAR-TIES', secOriginX + cw / 2, secOriginY + cd / 2, cw - 320, cd - 320);
  for (const dxBar of [-1, 0, 1]) {
    for (const dyBar of [-1, 1]) {
      d.circle('S-REBAR-MAIN', point(secOriginX + cw / 2 + dxBar * (cw / 2 - 190), secOriginY + cd / 2 + dyBar * (cd / 2 - 190)), 55);
    }
  }
  d.text('S-ANNO', `Main: ${repCol?.bars ?? '8-#20 Ø'} | Ties: ${repCol?.ties ?? '8Ø @ 100 c/c'}`, point(secOriginX + cw / 2, secOriginY + cd + 320), 125);

  // Typical Beam Cross Section + Longitudinal Elevation (IS 13920 confinement zones)
  const bmSecX = secOriginX + 5200;
  const bw = (repBeam?.widthMm ?? 230) * sc;
  const bd = (repBeam?.depthMm ?? 450) * sc;
  d.text('S-ANNO', `TYPICAL BEAM SECTION (${repBeam?.tag ?? 'B1'} ${repBeam?.widthMm ?? 230}x${repBeam?.depthMm ?? 450}mm)`, point(bmSecX + bw / 2, secOriginY - 350), 150);
  drawBox(d, 'S-BEAM', bmSecX + bw / 2, secOriginY + cd / 2, bw, bd);
  drawBox(d, 'S-REBAR-TIES', bmSecX + bw / 2, secOriginY + cd / 2, bw - 260, bd - 260);
  for (const bxRatio of [-0.5, 0.5]) {
    d.circle('S-REBAR-MAIN', point(bmSecX + bw / 2 + bxRatio * (bw - 320), secOriginY + cd / 2 - (bd / 2 - 170)), 45);
    d.circle('S-REBAR-MAIN', point(bmSecX + bw / 2 + bxRatio * (bw - 320), secOriginY + cd / 2 + (bd / 2 - 170)), 50);
  }
  d.text('S-ANNO', `Bars: ${repBeam?.topBottomBars ?? '3-#16 + 3-#16'} | Stirrups: ${repBeam?.stirrups ?? '8Ø 2L @ 150 c/c'}`, point(bmSecX + bw / 2, secOriginY + cd + 320), 125);

  // Beam Longitudinal Elevation
  const elevX = secOriginX;
  const elevY = secOriginY + cd + 1500;
  const beamDrawLen = 5200;
  const beamDrawD = 720;
  d.text('S-ANNO', 'TYPICAL BEAM LONGITUDINAL REINFORCEMENT ELEVATION (DUCTILE L/4 CONFINEMENT)', point(elevX + beamDrawLen / 2, elevY - 260), 140);
  d.poly('S-BEAM', [point(elevX, elevY), point(elevX + beamDrawLen, elevY), point(elevX + beamDrawLen, elevY + beamDrawD), point(elevX, elevY + beamDrawD)], true);
  d.line('S-REBAR-MAIN', point(elevX + 80, elevY + 90), point(elevX + beamDrawLen - 80, elevY + 90));
  d.line('S-REBAR-MAIN', point(elevX + 80, elevY + beamDrawD - 90), point(elevX + beamDrawLen - 80, elevY + beamDrawD - 90));
  for (let x = elevX + 180; x <= elevX + beamDrawLen - 180; x += 220) {
    const inSupportZone = x < elevX + beamDrawLen * 0.25 || x > elevX + beamDrawLen * 0.75;
    d.line('S-REBAR-TIES', point(x, elevY + 90), point(x, elevY + beamDrawD - 90));
    if (inSupportZone && x + 110 < elevX + beamDrawLen - 180) {
      d.line('S-REBAR-TIES', point(x + 110, elevY + 90), point(x + 110, elevY + beamDrawD - 90));
    }
  }

  // Lift-Core Shear Wall Section Detail (if present)
  const repSw = evaluation.shearWalls[0];
  if (repSw) {
    const swSecY = elevY + 1800;
    const swW = Math.min(4800, Math.max(2400, repSw.lengthMm));
    const swT = repSw.thicknessMm * 2.2;
    d.text('S-ANNO', `LIFT-CORE SHEAR WALL (${repSw.tag} ${repSw.coreId}, t=${repSw.thicknessMm}mm IS 13920 CL.10)`, point(elevX + swW / 2, swSecY - 260), 140);
    drawBox(d, 'S-SHEAR-WALL', elevX + swW / 2, swSecY + swT / 2, swW, swT);
    // Confined boundary zones at both ends
    drawBox(d, 'S-REBAR-TIES', elevX + 350, swSecY + swT / 2, 620, swT - 90);
    drawBox(d, 'S-REBAR-TIES', elevX + swW - 350, swSecY + swT / 2, 620, swT - 90);
    for (let px = elevX + 160; px <= elevX + swW - 160; px += 260) {
      d.circle('S-REBAR-MAIN', point(px, swSecY + 90), 32);
      d.circle('S-REBAR-MAIN', point(px, swSecY + swT - 90), 32);
    }
    d.text('S-ANNO', `Curtains: ${repSw.verticalCurtain} V / ${repSw.horizontalCurtain} H | Boundary: ${repSw.boundaryElementBars} + ${repSw.boundaryHoops}`, point(elevX + swW / 2, swSecY + swT + 260), 120);
  }

  // 3. TYPICAL ISOLATED FOOTING DETAIL (BOTTOM-LEFT BELOW PLAN)
  const repFtg = evaluation.footings[0];
  const ftgY = b.maxY + 2600;
  const fW = (repFtg?.widthM ?? 2.0) * 1000;
  const fL = (repFtg?.lengthM ?? 2.2) * 1000;
  d.text('S-ANNO', `TYPICAL ISOLATED FOOTING DETAIL (${repFtg?.footingId ?? 'F1'} ${repFtg?.lengthM ?? 2.2}x${repFtg?.widthM ?? 2.0}m D=${repFtg?.depthMm ?? 450}mm)`, point(b.minX + fW / 2, ftgY - 300), 145);
  drawBox(d, 'S-FOOTING', b.minX + fW / 2, ftgY + fL / 2, fW, fL);
  drawBox(d, 'S-COLS', b.minX + fW / 2, ftgY + fL / 2, (repCol?.widthMm ?? 300), (repCol?.depthMm ?? 450));
  for (let i = 1; i <= 6; i++) {
    const px = b.minX + (i / 7) * fW;
    const py = ftgY + (i / 7) * fL;
    d.line('S-REBAR-MAIN', point(px, ftgY + 80), point(px, ftgY + fL - 80));
    d.line('S-REBAR-MAIN', point(b.minX + 80, py), point(b.minX + fW - 80, py));
  }
  d.text('S-ANNO', `Bottom Mat Both Ways: ${repFtg?.rebar ?? '12Ø @ 150 c/c'}`, point(b.minX + fW / 2, ftgY + fL + 280), 125);

  // 4. BAR BENDING SCHEDULE (BBS) TABLE IN CAD
  const bbsX = secOriginX;
  const bbsY = b.maxY + 2200;
  const tableW = 6800;
  const rowH = 380;
  const rowsToDraw = evaluation.bbs.entries.slice(0, 12);
  const totalRows = rowsToDraw.length + 3;
  d.text('S-ANNO', 'BAR BENDING SCHEDULE (BBS SUMMARY & SAMPLE MARKS)', point(bbsX + tableW / 2, bbsY - 320), 150);
  d.poly('S-ANNO', [point(bbsX, bbsY), point(bbsX + tableW, bbsY), point(bbsX + tableW, bbsY + totalRows * rowH), point(bbsX, bbsY + totalRows * rowH)], true);
  d.text('S-ANNO', 'MARK | TYPE | MEMBER | DIA (mm) | NOS | CUT (mm) | WT (kg)', point(bbsX + tableW / 2, bbsY + rowH * 0.5), 115);

  rowsToDraw.forEach((entry, idx) => {
    const ry = bbsY + (idx + 1) * rowH;
    d.line('S-ANNO', point(bbsX, ry), point(bbsX + tableW, ry));
    d.text(
      'S-ANNO',
      `${entry.barMark} | ${entry.memberType} | ${entry.memberTag} | #${entry.diameterMm} | ${entry.barCount} | ${entry.cutLengthMm} | ${entry.totalWeightKg}`,
      point(bbsX + tableW / 2, ry + rowH * 0.5),
      105,
    );
  });

  const sumY = bbsY + (rowsToDraw.length + 1) * rowH;
  d.line('S-ANNO', point(bbsX, sumY), point(bbsX + tableW, sumY));
  d.text(
    'S-ANNO',
    `TOTAL CONCRETE: ${evaluation.bbs.totalConcreteM3} m3 | TOTAL BBS STEEL: ${evaluation.bbs.totalSteelKg} kg (${evaluation.bbs.totalSteelMt} MT) | INTENSITY: ${evaluation.bbs.steelIntensityKgM3} kg/m3`,
    point(bbsX + tableW / 2, sumY + rowH * 0.5),
    115,
  );
  d.text(
    'S-ANNO',
    `BY DIA: ${evaluation.bbs.byDiameter.map(x => `${x.label}: ${x.totalWeightKg}kg`).join(' | ')}`,
    point(bbsX + tableW / 2, sumY + rowH * 1.5),
    100,
  );

  return d.finish();
}
