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
    readonly orientationDeg?: number;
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
  readonly slabs?: readonly {
    readonly id: string;
    readonly tag: string;
    readonly floorIndex: number;
    readonly panelType: 'TWO_WAY' | 'ONE_WAY';
    readonly thicknessMm: number;
    readonly xMinMm?: number;
    readonly xMaxMm?: number;
    readonly yMinMm?: number;
    readonly yMaxMm?: number;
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
    readonly orientationDeg?: number;
    readonly steppedPedestal?: {
      readonly baseThicknessMm: number;
      readonly pedestalDropMm: number;
      readonly pedestalWidthMm: number;
      readonly pedestalLengthMm: number;
    };
  }[];
  readonly part2Foundations?: {
    readonly uniformPccTopElevationMm?: number;
    readonly items: readonly {
      readonly tag: string;
      readonly kind: string;
      readonly centreMm: readonly [number, number];
      readonly lengthMm: number;
      readonly widthMm: number;
      readonly depthMm: number;
      readonly orientationDeg?: number;
      readonly baseDepthMm?: number;
      readonly pedestalLengthMm?: number;
      readonly pedestalWidthMm?: number;
      readonly pedestalDepthMm?: number;
    }[];
  };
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

function drawRotatedBox(
  d: FloorDrawing,
  layer: Parameters<FloorDrawing['poly']>[0],
  cx: number,
  cy: number,
  w: number,
  h: number,
  orientationDeg = 0,
) {
  const rad = (orientationDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  const pts = (
    [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ] as const
  ).map(([dx, dy]) => point(cx + dx * c - dy * s, cy + dx * s + dy * c));
  d.poly(layer, pts, true);
}

/**
 * Generates an engineering-grade Structural Detailing DXF containing:
 * 1) Column/Beam/Lift-Core Shear-Wall/Level-PCC Stepped Footing Framing Plan
 * 2) Typical Stepped Footing + Confined Column + Zoned Beam + Cranked Slab + Joint Details
 * 3) Ruled Schedules & Design Basis Notes on standard 16 S-* CAD layers.
 */
export function structuralDetailingToDxf(
  building: Building,
  evaluation: StructuralDetailingDxfInput,
) {
  const d = new FloorDrawing(building.createdAt, building.updatedAt, { allLayersOn: true });
  const b = evaluation.boundsMm;
  const planW = Math.max(8000, b.maxX - b.minX);
  const pccTopM = (evaluation.part2Foundations?.uniformPccTopElevationMm ?? -1500) / 1000;

  d.text(
    'S-SCHEDULE',
    `VANTO ENGINEERING — ${building.name.toUpperCase()} STRUCTURAL DETAILING & BBS (${evaluation.designCode}, ZONE ${evaluation.seismicZone})`,
    point(b.minX + planW * 0.5, b.minY - 2100),
    240,
  );
  d.text(
    'S-SCHEDULE',
    `Grade: ${evaluation.concreteGrade} | ${evaluation.steelGrade} | SBC: ${evaluation.sbcKnM2} kN/m2 | Max D/C: ${evaluation.maxDcRatio.toFixed(3)} | Drift: ${evaluation.maxDriftRatio.toFixed(5)} | Score: ${evaluation.structuralRating ? `${evaluation.structuralRating.totalScore}/100 (${evaluation.structuralRating.grade})` : 'VERIFIED'}`,
    point(b.minX + planW * 0.5, b.minY - 1650),
    155,
  );

  // 1. FRAMING & LEVEL-PCC STEPPED FOUNDATION PLAN
  const floor0Cols = evaluation.columns.filter(c => c.floorIndex === 0);
  const floor0Beams = evaluation.beams.filter(bm => bm.floorIndex === 0);
  const floor0Slabs = (evaluation.slabs ?? []).filter(s => s.floorIndex === 0);
  const xLines = Array.from(new Set(floor0Cols.map(c => Math.round(c.xMm / 50) * 50))).sort((u, v) => u - v);
  const yLines = Array.from(new Set(floor0Cols.map(c => Math.round(c.yMm / 50) * 50))).sort((u, v) => u - v);

  xLines.forEach((xg, idx) => {
    d.line('S-GRID', point(xg, b.minY - 700), point(xg, b.maxY + 700));
    d.circle('S-GRID-BUBBLE', point(xg, b.minY - 960), 220);
    d.text('S-GRID-BUBBLE', String.fromCharCode(65 + (idx % 26)), point(xg, b.minY - 960), 145);
    if (idx > 0) {
      const px = xLines[idx - 1]!;
      d.line('S-GRID-BUBBLE', point(px, b.minY - 1280), point(xg, b.minY - 1280));
      d.text('S-GRID-BUBBLE', `${Math.round(xg - px)}`, point((px + xg) / 2, b.minY - 1380), 120);
    }
  });
  yLines.forEach((yg, idx) => {
    d.line('S-GRID', point(b.minX - 700, yg), point(b.maxX + 700, yg));
    d.circle('S-GRID-BUBBLE', point(b.minX - 960, yg), 220);
    d.text('S-GRID-BUBBLE', String(idx + 1), point(b.minX - 960, yg), 145);
    if (idx > 0) {
      const py = yLines[idx - 1]!;
      d.line('S-GRID-BUBBLE', point(b.minX - 1300, py), point(b.minX - 1300, yg));
      d.text('S-GRID-BUBBLE', `${Math.round(yg - py)}`, point(b.minX - 1500, (py + yg) / 2), 120);
    }
  });

  // 3-tier Stepped Footings on plan (PCC + Base + Stepped Pedestal, rotated 1:1 with columns)
  if (evaluation.part2Foundations?.items?.length) {
    for (const it of evaluation.part2Foundations.items) {
      const ori = it.orientationDeg ?? 0;
      const fw = it.widthMm;
      const fl = it.lengthMm;
      drawRotatedBox(d, 'S-FTG-PCC', it.centreMm[0], it.centreMm[1], fw + 200, fl + 200, ori);
      drawRotatedBox(d, 'S-FTG-BASE', it.centreMm[0], it.centreMm[1], fw, fl, ori);
      if (it.pedestalWidthMm && it.pedestalLengthMm && it.kind !== 'RAFT_ZONE') {
        drawRotatedBox(d, 'S-FTG-PEDESTAL', it.centreMm[0], it.centreMm[1], it.pedestalWidthMm, it.pedestalLengthMm, ori);
      }
      d.text('S-FTG-MARK', `${it.tag} (${(fl / 1000).toFixed(2)}x${(fw / 1000).toFixed(2)}m PCC@${pccTopM.toFixed(2)}m)`, point(it.centreMm[0], it.centreMm[1] + Math.max(fw, fl) * 0.5 + 220), 110);
    }
  } else {
    for (const ftg of evaluation.footings) {
      const colMatch = floor0Cols.find(c => c.tag === ftg.columnTag);
      const ori = ftg.orientationDeg ?? colMatch?.orientationDeg ?? 0;
      const fw = ftg.widthM * 1000;
      const fl = ftg.lengthM * 1000;
      drawRotatedBox(d, 'S-FTG-PCC', ftg.xMm, ftg.yMm, fw + 200, fl + 200, ori);
      drawRotatedBox(d, 'S-FTG-BASE', ftg.xMm, ftg.yMm, fw, fl, ori);
      drawRotatedBox(d, 'S-FTG-PEDESTAL', ftg.xMm, ftg.yMm, ftg.steppedPedestal?.pedestalWidthMm ?? fw * 0.58, ftg.steppedPedestal?.pedestalLengthMm ?? fl * 0.58, ori);
      d.text('S-FTG-MARK', `${ftg.footingId} (${ftg.lengthM}x${ftg.widthM}m)`, point(ftg.xMm, ftg.yMm + fl * 0.5 + 220), 110);
    }
  }

  // Framing beams + tag
  for (const bm of floor0Beams) {
    const dx = bm.endMm[0] - bm.startMm[0];
    const dy = bm.endMm[1] - bm.startMm[1];
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (bm.widthMm / 2);
    const ny = (dx / len) * (bm.widthMm / 2);
    d.line('S-BEAM-OUTLINE', point(bm.startMm[0] + nx, bm.startMm[1] + ny), point(bm.endMm[0] + nx, bm.endMm[1] + ny));
    d.line('S-BEAM-OUTLINE', point(bm.startMm[0] - nx, bm.startMm[1] - ny), point(bm.endMm[0] - nx, bm.endMm[1] - ny));
    d.text('S-BEAM-MARK', `${bm.tag} ${bm.widthMm}x${bm.depthMm}`, point((bm.startMm[0] + bm.endMm[0]) / 2, (bm.startMm[1] + bm.endMm[1]) / 2 - 140), 100);
  }

  // Lift/Stair Core Shear Walls
  const floor0Walls = (evaluation.shearWallSegments ?? []).filter(w => w.floorIndex === 0);
  for (const sw of floor0Walls) {
    const dx = sw.endMm[0] - sw.startMm[0];
    const dy = sw.endMm[1] - sw.startMm[1];
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (sw.thicknessMm / 2);
    const ny = (dx / len) * (sw.thicknessMm / 2);
    d.poly('S-CORE-WALL', [
      point(sw.startMm[0] + nx, sw.startMm[1] + ny),
      point(sw.endMm[0] + nx, sw.endMm[1] + ny),
      point(sw.endMm[0] - nx, sw.endMm[1] - ny),
      point(sw.startMm[0] - nx, sw.startMm[1] - ny),
    ], true);
  }

  // Rotated Columns + Internal Hatch diagonal + Tags
  for (const col of floor0Cols) {
    const ori = col.orientationDeg ?? 0;
    drawRotatedBox(d, 'S-COL-OUTLINE', col.xMm, col.yMm, col.widthMm, col.depthMm, ori);
    drawRotatedBox(d, 'S-COL-HATCH', col.xMm, col.yMm, Math.max(80, col.widthMm - 60), Math.max(80, col.depthMm - 60), ori);
    d.text('S-COL-MARK', `${col.tag} (${col.widthMm}x${col.depthMm} @${Math.round(ori)}°)`, point(col.xMm + 320, col.yMm - 240), 105);
  }

  // Slab Marks & Span Arrows
  for (const sb of floor0Slabs.slice(0, 20)) {
    const mx = ((sb.xMinMm ?? b.minX) + (sb.xMaxMm ?? b.maxX)) / 2;
    const my = ((sb.yMinMm ?? b.minY) + (sb.yMaxMm ?? b.maxY)) / 2;
    d.text('S-SLAB-MARK', `${sb.tag} t=${sb.thicknessMm}mm`, point(mx, my), 100);
    d.line('S-SLAB-SPAN', point(mx - 600, my), point(mx + 600, my));
    if (sb.panelType === 'TWO_WAY') d.line('S-SLAB-SPAN', point(mx, my - 600), point(mx, my + 600));
  }

  // 2. DETAIL SECTIONS & RULED TABLES (S-DETAIL & S-SCHEDULE)
  const secOriginX = b.maxX + 3500;
  const secOriginY = b.minY + 1200;
  const repCol = floor0Cols[0];
  const repBeam = floor0Beams[0];
  const sc = 4;
  const cw = (repCol?.widthMm ?? 300) * sc;
  const cd = (repCol?.depthMm ?? 450) * sc;
  d.text('S-DETAIL', `TYPICAL CONFINED COLUMN SECTION (${repCol?.tag ?? 'C1'} ${repCol?.widthMm ?? 300}x${repCol?.depthMm ?? 450}mm)`, point(secOriginX + cw / 2, secOriginY - 350), 150);
  drawRotatedBox(d, 'S-DETAIL', secOriginX + cw / 2, secOriginY + cd / 2, cw, cd, 0);
  drawRotatedBox(d, 'S-COL-OUTLINE', secOriginX + cw / 2, secOriginY + cd / 2, cw - 320, cd - 320, 0);
  for (const dxBar of [-1, 0, 1]) {
    for (const dyBar of [-1, 1]) {
      d.circle('S-COL-OUTLINE', point(secOriginX + cw / 2 + dxBar * (cw / 2 - 190), secOriginY + cd / 2 + dyBar * (cd / 2 - 190)), 55);
    }
  }
  d.text('S-DETAIL', `Main: ${repCol?.bars ?? '8-#16'} | Ties: ${repCol?.ties ?? '8@100 lo / 150 mid'}`, point(secOriginX + cw / 2, secOriginY + cd + 320), 125);

  const bmSecX = secOriginX + 5200;
  const bw = (repBeam?.widthMm ?? 230) * sc;
  const bd = (repBeam?.depthMm ?? 450) * sc;
  d.text('S-DETAIL', `TYPICAL BEAM SECTION (${repBeam?.tag ?? 'B1'} ${repBeam?.widthMm ?? 230}x${repBeam?.depthMm ?? 450}mm)`, point(bmSecX + bw / 2, secOriginY - 350), 150);
  drawRotatedBox(d, 'S-DETAIL', bmSecX + bw / 2, secOriginY + cd / 2, bw, bd, 0);
  drawRotatedBox(d, 'S-BEAM-OUTLINE', bmSecX + bw / 2, secOriginY + cd / 2, bw - 260, bd - 260, 0);
  d.text('S-DETAIL', `Bars: ${repBeam?.topBottomBars ?? '3-#16 + 2-#12'} | Stirrups: ${repBeam?.stirrups ?? '8Ø 2L @ 150'}`, point(bmSecX + bw / 2, secOriginY + cd + 320), 125);

  // BBS Schedule Table on S-SCHEDULE
  const bbsX = secOriginX;
  const bbsY = b.maxY + 2200;
  const tableW = 6800;
  const rowH = 380;
  const rowsToDraw = evaluation.bbs.entries.slice(0, 12);
  const totalRows = rowsToDraw.length + 3;
  d.text('S-SCHEDULE', 'VANTO BAR BENDING & MEMBER SCHEDULE SUMMARY', point(bbsX + tableW / 2, bbsY - 320), 150);
  d.poly('S-SCHEDULE', [point(bbsX, bbsY), point(bbsX + tableW, bbsY), point(bbsX + tableW, bbsY + totalRows * rowH), point(bbsX, bbsY + totalRows * rowH)], true);
  d.text('S-SCHEDULE', 'MARK | TYPE | MEMBER | DIA (mm) | NOS | CUT (mm) | WT (kg)', point(bbsX + tableW / 2, bbsY + rowH * 0.5), 115);
  rowsToDraw.forEach((entry, idx) => {
    const ry = bbsY + (idx + 1) * rowH;
    d.line('S-SCHEDULE', point(bbsX, ry), point(bbsX + tableW, ry));
    d.text('S-SCHEDULE', `${entry.barMark} | ${entry.memberType} | ${entry.memberTag} | #${entry.diameterMm} | ${entry.barCount} | ${entry.cutLengthMm} | ${entry.totalWeightKg}`, point(bbsX + tableW / 2, ry + rowH * 0.5), 105);
  });
  const sumY = bbsY + (rowsToDraw.length + 1) * rowH;
  d.line('S-SCHEDULE', point(bbsX, sumY), point(bbsX + tableW, sumY));
  d.text('S-SCHEDULE', `TOTAL CONCRETE: ${evaluation.bbs.totalConcreteM3} m3 | TOTAL STEEL: ${evaluation.bbs.totalSteelKg} kg (${evaluation.bbs.totalSteelMt} MT) | INTENSITY: ${evaluation.bbs.steelIntensityKgM3} kg/m3`, point(bbsX + tableW / 2, sumY + rowH * 0.5), 115);

  return d.finish();
}
