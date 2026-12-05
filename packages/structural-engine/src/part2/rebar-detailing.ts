import { clipPlateSegment } from '@ai-floor-planner/geometry-engine';
import type { DerivedBuildingFrame } from '../building-to-frame.js';
import type { StructuralEvaluationResult } from '../code-checks.js';

/**
 * Part 2 rebar cage + joint detailing (IS 456:2000 Cl. 26, IS 13920:2016,
 * SP 34:1987, IS 2502:1963). Produces straight bar segments in frame
 * coordinates (mm, z up) for instanced X-ray rendering, a joint catalogue
 * with bend rules, and an IS 2502 bar bending schedule.
 */
export type RebarKind =
  | 'beam_top'
  | 'beam_bottom'
  | 'cantilever_top'
  | 'stirrup'
  | 'column_long'
  | 'column_tie'
  | 'spiral'
  | 'slab_top'
  | 'slab_bottom'
  | 'dowel';

export const REBAR_COLORS: Record<RebarKind, string> = {
  beam_top: '#EF4444',
  beam_bottom: '#3B82F6',
  cantilever_top: '#F59E0B',
  stirrup: '#10B981',
  column_long: '#94A3B8',
  column_tie: '#10B981',
  spiral: '#06B6D4',
  slab_top: '#F87171',
  slab_bottom: '#60A5FA',
  dowel: '#A78BFA',
};

export interface RebarSegment {
  readonly kind: RebarKind;
  readonly memberId: string;
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  readonly diaMm: number;
}

export interface RebarCage {
  readonly storyIndex: number;
  readonly segments: readonly RebarSegment[];
  readonly counts: Readonly<Record<RebarKind, number>>;
  readonly stirrupSpacing: { readonly hingeZoneMm: number; readonly midspanMm: number; readonly hingeZoneLengthFactor: '2d' };
  readonly curtailmentFraction: 0.3;
}

type V3 = [number, number, number];
const parseBars = (label: string) => [...label.matchAll(/(\d+)\s*-\s*#\s*(\d+)/g)].map(m => ({ n: Number(m[1]), dia: Number(m[2]) }));
const parseDia = (label: string, fallback: number) => Number(/#\s*(\d+)|(\d+)\s*Ø/.exec(label)?.slice(1).find(Boolean) ?? fallback);

/** IS 456 Cl. 26.2.1 development length Ld = 0.87 fy φ / (4 τbd), deformed bars +60 %. */
export function developmentLengthDb(fck: number, fy: number, compression = false): number {
  const tbd = fck >= 40 ? 1.9 : fck >= 35 ? 1.7 : fck >= 30 ? 1.5 : fck >= 25 ? 1.4 : 1.2;
  const tau = tbd * 1.6 * (compression ? 1.25 : 1);
  return Math.ceil((0.87 * fy) / (4 * tau));
}

/** IS 13920 Cl. 6.3.5 / 7.4: hoop spacing in the 2d hinge zone and at midspan. */
export function stirrupSpacings(depthMm: number, mainDiaMm: number) {
  const d = depthMm - 40;
  const hinge = Math.max(75, Math.min(100, Math.floor(Math.min(d / 4, 8 * mainDiaMm) / 25) * 25));
  const mid = Math.max(150, Math.min(200, Math.floor(d / 2 / 25) * 25));
  return { hinge, mid };
}

function beamCage(out: RebarSegment[], id: string, s: V3, e: V3, widthMm: number, depthMm: number, top: string, stirrups: string, cover = 25) {
  const L = Math.hypot(e[0] - s[0], e[1] - s[1]);
  if (L < 1) return;
  const ux = (e[0] - s[0]) / L, uy = (e[1] - s[1]) / L;
  const nx = -uy, ny = ux; // horizontal normal across the width
  const bars = parseBars(top);
  const mainDia = bars[0]?.dia ?? 16;
  const topZ = s[2] - cover - mainDia / 2, botZ = s[2] - depthMm + cover + mainDia / 2;
  const half = widthMm / 2 - cover - 8 - mainDia / 2;
  const at = (t: number, off: number, z: number): V3 => [s[0] + ux * t + nx * off, s[1] + uy * t + ny * off, z];
  // Bottom bars full length; 2 continuous top hangers; extra top bars over supports to 0.3 L (IS 13920 Cl. 6.2.1, SP 34 Fig. 7).
  const nBottom = Math.max(2, bars[0]?.n ?? 2);
  for (let i = 0; i < nBottom; i++) {
    const off = nBottom === 1 ? 0 : -half + (2 * half * i) / (nBottom - 1);
    out.push({ kind: 'beam_bottom', memberId: id, a: at(0, off, botZ), b: at(L, off, botZ), diaMm: mainDia });
  }
  for (const off of [-half, half]) out.push({ kind: 'beam_top', memberId: id, a: at(0, off, topZ), b: at(L, off, topZ), diaMm: mainDia });
  const extra = Math.max(1, bars[1]?.n ?? 1);
  for (let i = 0; i < extra; i++) {
    const off = extra === 1 ? 0 : -half / 2 + (half * i) / (extra - 1);
    out.push({ kind: 'beam_top', memberId: id, a: at(0, off, topZ - 0.1), b: at(0.3 * L, off, topZ - 0.1), diaMm: bars[1]?.dia ?? mainDia });
    out.push({ kind: 'beam_top', memberId: id, a: at(0.7 * L, off, topZ - 0.1), b: at(L, off, topZ - 0.1), diaMm: bars[1]?.dia ?? mainDia });
  }
  // 135° closed stirrups: hinge-zone spacing over 2d from each face, midspan spacing elsewhere.
  const { hinge, mid } = stirrupSpacings(depthMm, mainDia);
  const sDia = parseDia(stirrups, 8);
  const zone = 2 * (depthMm - cover);
  const ys = [-(widthMm / 2 - cover), widthMm / 2 - cover];
  const z1 = s[2] - cover, z2 = s[2] - depthMm + cover;
  for (let t = 50; t < L - 25; ) {
    const c = [at(t, ys[0]!, z1), at(t, ys[1]!, z1), at(t, ys[1]!, z2), at(t, ys[0]!, z2)];
    for (let k = 0; k < 4; k++) out.push({ kind: 'stirrup', memberId: id, a: c[k]!, b: c[(k + 1) % 4]!, diaMm: sDia });
    t += t < zone || t > L - zone ? hinge : mid;
  }
}

function columnCage(out: RebarSegment[], id: string, x: number, y: number, z0: number, z1: number, w: number, d: number, bars: string, ties: string, spiral: boolean, cover = 40) {
  const list = parseBars(bars);
  const n = Math.max(4, list.reduce((s, b) => s + b.n, 0));
  const dia = list[0]?.dia ?? 16;
  const tieDia = parseDia(ties, 8);
  const h = z1 - z0;
  if (spiral) {
    const rad = Math.min(w, d) / 2 - cover - tieDia / 2;
    for (let i = 0; i < n; i++) {
      const th = (2 * Math.PI * i) / n;
      out.push({ kind: 'column_long', memberId: id, a: [x + rad * Math.cos(th), y + rad * Math.sin(th), z0], b: [x + rad * Math.cos(th), y + rad * Math.sin(th), z1], diaMm: dia });
    }
    // IS 456 Cl. 26.5.3.2(d): helix pitch <= 75 mm and <= core/6; drawn as 12 chords per turn.
    const pitch = Math.min(75, Math.max(25, Math.floor((2 * (rad + tieDia)) / 6)));
    const steps = Math.floor(h / pitch) * 12;
    for (let k = 0; k < steps; k++) {
      const a0 = (2 * Math.PI * k) / 12, a1 = (2 * Math.PI * (k + 1)) / 12;
      const R = rad + tieDia;
      out.push({ kind: 'spiral', memberId: id, a: [x + R * Math.cos(a0), y + R * Math.sin(a0), z0 + (pitch * k) / 12], b: [x + R * Math.cos(a1), y + R * Math.sin(a1), z0 + (pitch * (k + 1)) / 12], diaMm: tieDia });
    }
    return;
  }
  const hw = w / 2 - cover - dia / 2, hd = d / 2 - cover - dia / 2;
  const perim: [number, number][] = [];
  const perSide = Math.max(2, Math.round(n / 4) + 1);
  for (let i = 0; i < perSide - 1; i++) {
    const t = i / (perSide - 1);
    perim.push([-hw + 2 * hw * t, -hd], [hw, -hd + 2 * hd * t], [hw - 2 * hw * t, hd], [-hw, hd - 2 * hd * t]);
  }
  for (const [ox, oy] of perim.slice(0, Math.max(4, n))) out.push({ kind: 'column_long', memberId: id, a: [x + ox, y + oy, z0], b: [x + ox, y + oy, z1], diaMm: dia });
  // Confining hoops (IS 13920 Cl. 8.1): lo = max(D, h/6, 450) at both ends at <= 100 mm, 150–200 mm between.
  const lo = Math.max(Math.max(w, d), h / 6, 450);
  const tw = w / 2 - cover, td = d / 2 - cover;
  for (let z = z0 + 50; z < z1 - 25; ) {
    const c: V3[] = [[x - tw, y - td, z], [x + tw, y - td, z], [x + tw, y + td, z], [x - tw, y + td, z]];
    for (let k = 0; k < 4; k++) out.push({ kind: 'column_tie', memberId: id, a: c[k]!, b: c[(k + 1) % 4]!, diaMm: tieDia });
    z += z - z0 < lo || z1 - z < lo ? 100 : Math.min(200, Math.max(150, Math.floor(Math.min(w, d) / 2 / 25) * 25));
  }
}

/** Build the X-ray rebar cage of one storey (beams, columns, slab mesh, cantilever bars, starter dowels). */
export function buildStoreyRebarCage(derived: DerivedBuildingFrame, evaluation: StructuralEvaluationResult, storyIndex: number): RebarCage {
  const out: RebarSegment[] = [];
  const level = derived.levels[storyIndex];
  const topZ = level?.levelElevationMm ?? 3000;
  const colDesign = new Map(evaluation.columns.map(c => [c.id, c]));
  const beamDesign = new Map(evaluation.beams.map(b => [b.id, b]));
  for (const c of derived.columns.filter(cm => cm.floorIndex === storyIndex)) {
    const dsg = colDesign.get(c.id);
    columnCage(out, c.id, c.xMm, c.yMm, c.levelElevationMm - c.lengthMm, c.levelElevationMm, c.widthMm, c.depthMm, dsg?.bars ?? '8-#16', dsg?.ties ?? '8Ø @ 150', c.columnType === 'circular_spiral_rcc');
    if (storyIndex === 0) {
      // Starter dowels: 90° L into the foundation (L leg >= 300 mm).
      const z = c.levelElevationMm - c.lengthMm;
      for (const [ox, oy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        const px = c.xMm + ox * (c.widthMm / 2 - 50), py = c.yMm + oy * (c.depthMm / 2 - 50);
        out.push({ kind: 'dowel', memberId: c.id, a: [px, py, z + 600], b: [px, py, z - 500], diaMm: 16 });
        out.push({ kind: 'dowel', memberId: c.id, a: [px, py, z - 500], b: [px + ox * 300, py + oy * 300, z - 500], diaMm: 16 });
      }
    }
  }
  for (const b of derived.beams.filter(bm => bm.floorIndex === storyIndex)) {
    const dsg = beamDesign.get(b.id);
    beamCage(out, b.id, [b.startMm[0], b.startMm[1], topZ], [b.endMm[0], b.endMm[1], topZ], b.widthMm, b.depthMm, dsg?.topBottomBars ?? '3-#16 + 2-#12', dsg?.stirrups ?? '8Ø 2L @ 150');
  }
  // Slab mesh (bottom main + distribution, top over supports to L/4) at the slab's design spacing.
  const slabs = evaluation.slabs.filter(s => s.floorIndex === storyIndex);
  for (const s of slabs) {
    const t = s.thicknessMm, zb = topZ - t + 20, zt = topZ - 20;
    const sx = Number(/@\s*(\d+)/.exec(s.mainBarX)?.[1] ?? 200), sy = Number(/@\s*(\d+)/.exec(s.distBarY)?.[1] ?? 200);
    const dx = parseDia(s.mainBarX, 8), dy = parseDia(s.distBarY, 8);
    const addSlabBar = (bar: RebarSegment) => {
      if (!s.footprintMm) { out.push(bar); return; }
      for (const { startPoint, endPoint } of clipPlateSegment(s.footprintMm,
        { x: bar.a[0], y: bar.a[1] }, { x: bar.b[0], y: bar.b[1] })) {
        out.push({ ...bar, a: [startPoint.x, startPoint.y, bar.a[2]], b: [endPoint.x, endPoint.y, bar.b[2]] });
      }
    };
    for (let y = s.yMinMm + sx / 2; y < s.yMaxMm; y += sx) addSlabBar({ kind: 'slab_bottom', memberId: s.id, a: [s.xMinMm, y, zb], b: [s.xMaxMm, y, zb], diaMm: dx });
    for (let x = s.xMinMm + sy / 2; x < s.xMaxMm; x += sy) addSlabBar({ kind: 'slab_bottom', memberId: s.id, a: [x, s.yMinMm, zb + dx], b: [x, s.yMaxMm, zb + dx], diaMm: dy });
    const qx = (s.xMaxMm - s.xMinMm) / 4, qy = (s.yMaxMm - s.yMinMm) / 4;
    for (let y = s.yMinMm + sx / 2; y < s.yMaxMm; y += sx) {
      addSlabBar({ kind: 'slab_top', memberId: s.id, a: [s.xMinMm, y, zt], b: [s.xMinMm + qx, y, zt], diaMm: dx });
      addSlabBar({ kind: 'slab_top', memberId: s.id, a: [s.xMaxMm - qx, y, zt], b: [s.xMaxMm, y, zt], diaMm: dx });
    }
    for (let x = s.xMinMm + sy / 2; x < s.xMaxMm; x += sy) {
      addSlabBar({ kind: 'slab_top', memberId: s.id, a: [x, s.yMinMm, zt - dx], b: [x, s.yMinMm + qy, zt - dx], diaMm: dy });
      addSlabBar({ kind: 'slab_top', memberId: s.id, a: [x, s.yMaxMm - qy, zt - dx], b: [x, s.yMaxMm, zt - dx], diaMm: dy });
    }
  }
  // Cantilever (balcony) top bars on the perimeter beams: 90° hook down at the tip, anchored 1.5 Lc back.
  const { minX, maxX } = derived.boundsMm;
  // Balconies cantilever off the outermost column lines (front and rear faces).
  const storyCols = derived.columns.filter(c => c.floorIndex === storyIndex);
  const yMin = Math.min(...storyCols.map(c => c.yMm)), yMax = Math.max(...storyCols.map(c => c.yMm));
  const edgeBeams = storyIndex > 0 && derived.levels[storyIndex]?.floorUse !== 'ROOF'
    ? derived.beams.filter(b => b.floorIndex === storyIndex && Math.abs(b.startMm[1] - b.endMm[1]) < 1 && (Math.abs(b.startMm[1] - yMin) < 1 || Math.abs(b.startMm[1] - yMax) < 1))
    : [];
  for (const b of edgeBeams) {
    const lc = 1200; // typical 1.2 m balcony projection
    const sign = Math.abs(b.startMm[1] - yMin) < 1 ? -1 : 1;
    const x0 = Math.max(minX, Math.min(b.startMm[0], b.endMm[0])), x1 = Math.min(maxX, Math.max(b.startMm[0], b.endMm[0]));
    for (let x = x0 + 100; x < x1; x += 150) {
      const y0 = b.startMm[1] - sign * 1.5 * lc, yTip = b.startMm[1] + sign * lc, z = topZ - 25;
      out.push({ kind: 'cantilever_top', memberId: 'CB_' + b.id, a: [x, y0, z], b: [x, yTip, z], diaMm: 12 });
      out.push({ kind: 'cantilever_top', memberId: 'CB_' + b.id, a: [x, yTip, z], b: [x, yTip, z - 100], diaMm: 12 });
    }
  }
  const counts = Object.fromEntries((Object.keys(REBAR_COLORS) as RebarKind[]).map(k => [k, 0])) as Record<RebarKind, number>;
  for (const s of out) counts[s.kind]++;
  const sample = derived.beams.find(b => b.floorIndex === storyIndex);
  const sp = stirrupSpacings(sample?.depthMm ?? 500, 16);
  return { storyIndex, segments: out, counts, stirrupSpacing: { hingeZoneMm: sp.hinge, midspanMm: sp.mid, hingeZoneLengthFactor: '2d' }, curtailmentFraction: 0.3 };
}

// ─── Joint detailing ────────────────────────────────────────────────────────

export type JointType = 'EXTERIOR' | 'INTERIOR' | 'CORNER_ROOF' | 'CORNER' | 'CANTILEVER' | 'COLUMN_FOUNDATION' | 'SLAB_BEAM';

export interface JointBarSpec {
  readonly mark: string;
  readonly description: string;
  readonly diaMm: number;
  readonly count: number;
  readonly bendAngleDeg: 0 | 45 | 90 | 135 | 180;
  readonly straightMm: number;
  readonly tailMm: number;
  readonly shapeCode: string;
  readonly cutLengthMm: number;
}

export interface JointDetail {
  readonly id: string;
  readonly nodeId: string;
  readonly type: JointType;
  readonly storyName: string;
  readonly columnTag: string;
  readonly positionMm: readonly [number, number, number];
  readonly ldMm: number;
  readonly ldDb: number;
  readonly bars: readonly JointBarSpec[];
  readonly rules: readonly string[];
}

/** IS 2502 bend deductions (Table 1): 45° = 1d, 90° = 2d, 135° = 3d; hook allowance 135° = 10d. */
function cutLength(legs: readonly number[], bends: readonly (45 | 90 | 135)[], dia: number, hooks135 = 0): number {
  const ded = bends.reduce((s, b) => s + (b === 45 ? 1 : b === 90 ? 2 : 3) * dia, 0);
  return Math.round(legs.reduce((s, l) => s + l, 0) - ded + hooks135 * Math.max(10 * dia, 75));
}

export function jointCatalogue(derived: DerivedBuildingFrame, evaluation: StructuralEvaluationResult): JointDetail[] {
  const fck = derived.fckMpa, fy = derived.fyMpa;
  const ldDb = developmentLengthDb(fck, fy);
  const cover = derived.clearCoverColumnMm || 40;
  const beamsAt = new Map<string, typeof derived.beams>();
  for (const b of derived.beams) for (const n of [b.startNodeId, b.endNodeId]) beamsAt.set(n, [...(beamsAt.get(n) ?? []), b]);
  const colTop = new Map(derived.columns.map(c => [c.endNodeId, c]));
  const colBot = new Map(derived.columns.map(c => [c.startNodeId, c]));
  const beamDsg = new Map(evaluation.beams.map(b => [b.id, b]));
  const topStory = derived.levels.length - 1;
  const out: JointDetail[] = [];
  const pick = new Map<JointType, number>();
  const add = (j: JointDetail) => {
    pick.set(j.type, (pick.get(j.type) ?? 0) + 1);
    out.push(j);
  };

  for (const [nodeId, beams] of beamsAt) {
    const below = colTop.get(nodeId);
    if (!below) continue;
    const above = colBot.get(nodeId);
    const dirs = new Set(beams.map(b => (Math.abs(b.endMm[0] - b.startMm[0]) >= Math.abs(b.endMm[1] - b.startMm[1]) ? 'X' : 'Y')));
    const roof = !above || below.floorIndex === topStory;
    const type: JointType = beams.length >= 4 ? 'INTERIOR' : beams.length === 2 && dirs.size === 2 ? (roof ? 'CORNER_ROOF' : 'CORNER') : 'EXTERIOR';
    if ((pick.get(type) ?? 0) >= 6) continue;
    const g = beamDsg.get(beams[0]!.id);
    const dia = parseBars(g?.topBottomBars ?? '3-#16')[0]?.dia ?? 16;
    const ld = ldDb * dia;
    const bc = Math.max(below.widthMm, below.depthMm);
    const straight = bc - cover - 10;
    const tail = Math.max(12 * dia, ld - straight); // SP 34 / IS 13920 Cl. 6.2.5 anchorage
    const bars: JointBarSpec[] = [];
    if (type !== 'INTERIOR') {
      bars.push({ mark: 'J-T', description: 'Beam top bar, 90° anchorage into column core', diaMm: dia, count: 2, bendAngleDeg: 90, straightMm: straight, tailMm: tail, shapeCode: 'IS2502-B (L)', cutLengthMm: cutLength([straight, tail], [90], dia) });
      bars.push({ mark: 'J-B', description: 'Beam bottom bar, 90° anchorage turned up', diaMm: dia, count: 2, bendAngleDeg: 90, straightMm: straight, tailMm: tail, shapeCode: 'IS2502-B (L)', cutLengthMm: cutLength([straight, tail], [90], dia) });
    } else {
      bars.push({ mark: 'J-T', description: 'Continuous top bar through joint (no bend)', diaMm: dia, count: 2, bendAngleDeg: 0, straightMm: 2 * ld + bc, tailMm: 0, shapeCode: 'IS2502-A (straight)', cutLengthMm: 2 * ld + bc });
    }
    bars.push({ mark: 'J-H', description: '135° closed hoop through joint at 100 mm (IS 13920 Cl. 9.1)', diaMm: 8, count: Math.ceil(Math.max(...beams.map(b => b.depthMm)) / 100), bendAngleDeg: 135, straightMm: 2 * (below.widthMm + below.depthMm - 4 * cover), tailMm: Math.max(10 * 8, 75), shapeCode: 'IS2502-E (closed 135°)', cutLengthMm: cutLength([2 * (below.widthMm + below.depthMm - 4 * cover)], [135, 135, 90, 90, 90], 8, 2) });
    if (roof) bars.push({ mark: 'J-C', description: 'Column bar cranked 90° into roof beam, lap >= Ld', diaMm: 20, count: 4, bendAngleDeg: 90, straightMm: Math.max(below.depthMm, 600), tailMm: Math.max(12 * 20, ldDb * 20 - Math.max(below.depthMm, 600)), shapeCode: 'IS2502-B (L)', cutLengthMm: cutLength([Math.max(below.depthMm, 600), Math.max(12 * 20, ldDb * 20 - Math.max(below.depthMm, 600))], [90], 20) });
    const pos = derived.frame.nodes.find(n => n.id === nodeId)?.positionMm ?? [below.xMm, below.yMm, below.levelElevationMm];
    add({
      id: `JT-${type[0]}${(pick.get(type) ?? 0) + 1}`, nodeId, type, storyName: below.floorName, columnTag: below.tag, positionMm: [pos[0], pos[1], pos[2]], ldMm: ld, ldDb,
      bars,
      rules: [
        `Ld = 0.87·fy·φ/(4·τbd) = ${ldDb}φ = ${ld} mm (IS 456 Cl. 26.2.1, ${derived.concreteGrade}/${derived.steelGrade}D).`,
        type === 'INTERIOR' ? 'Top bars continuous through the joint; no laps within the joint or 2d from it.' : `90° anchorage: horizontal ${straight} mm + tail ${tail} mm >= Ld − (bc − cover).`,
        '135° hooks with extension >= max(10db, 75 mm); hoops continue through the joint at 100 mm.',
        'Column laps only in the central half of the clear height, staggered, lap >= max(Ld, 45db), hoops at 100 mm over the lap.',
      ],
    });
  }

  // Column–foundation joint: starter bars with 90° L >= 300 mm resting on the bottom mesh.
  for (const c of derived.columns.filter(cm => cm.floorIndex === 0).slice(0, 4)) {
    const dia = 20, ld = ldDb * dia;
    add({
      id: `JT-F${(pick.get('COLUMN_FOUNDATION') ?? 0) + 1}`, nodeId: c.startNodeId, type: 'COLUMN_FOUNDATION', storyName: 'FOUNDATION', columnTag: c.tag,
      positionMm: [c.xMm, c.yMm, 0], ldMm: ld, ldDb,
      bars: [{ mark: 'J-D', description: 'Starter dowel, 90° L-foot on foundation bottom mesh', diaMm: dia, count: 8, bendAngleDeg: 90, straightMm: ld, tailMm: Math.max(300, 12 * dia), shapeCode: 'IS2502-B (L)', cutLengthMm: cutLength([ld, Math.max(300, 12 * dia)], [90], dia) }],
      rules: ['Starter bars extend Ld above the foundation top before the first lap.', '90° L-foot >= 300 mm, tied to the bottom mesh; 3 ties within the foundation depth.'],
    });
  }
  // Cantilever (balcony) joint: U-hook at the free end, anchorage >= 1.5 Lc back-span.
  const lc = 1200;
  add({
    id: 'JT-K1', nodeId: 'CANTILEVER', type: 'CANTILEVER', storyName: derived.levels[1]?.storyName ?? 'TYPICAL', columnTag: '-', positionMm: [derived.boundsMm.minX, derived.boundsMm.minY, derived.levels[1]?.levelElevationMm ?? 3000], ldMm: ldDb * 12, ldDb,
    bars: [{ mark: 'J-K', description: 'Cantilever top bar, 90° U-hook down at the tip', diaMm: 12, count: 7, bendAngleDeg: 90, straightMm: lc + Math.max(1.5 * lc, ldDb * 12), tailMm: 150, shapeCode: 'IS2502-C (U)', cutLengthMm: cutLength([lc + Math.max(1.5 * lc, ldDb * 12), 150], [90], 12) }],
    rules: [`Anchorage into the back-span >= max(1.5 Lc, Ld) = ${Math.max(1.5 * lc, ldDb * 12)} mm.`, 'Top bars are the main bars; bottom mesh nominal.'],
  });
  // Slab–beam junction: 45° cranked bars at L/7 from the support.
  add({
    id: 'JT-S1', nodeId: 'SLAB', type: 'SLAB_BEAM', storyName: derived.levels[1]?.storyName ?? 'TYPICAL', columnTag: '-', positionMm: [derived.boundsMm.minX, derived.boundsMm.minY, derived.levels[1]?.levelElevationMm ?? 3000], ldMm: ldDb * 10, ldDb,
    bars: [{ mark: 'J-S', description: 'Alternate bottom bar cranked 45° over the support', diaMm: 10, count: 1, bendAngleDeg: 45, straightMm: 4000, tailMm: 0, shapeCode: 'IS2502-F (cranked 45°)', cutLengthMm: cutLength([4000 + 0.42 * 100 * 2], [45, 45, 45, 45], 10) }],
    rules: ['Crank at L/7 from the support face; cranked bar continues to L/4 as top steel (IS 456 Cl. D-1).'],
  });
  return out;
}

/** IS 2502 bar bending schedule CSV for the joint catalogue (included in exports and the DBR PDF). */
export function jointBbsCsv(joints: readonly JointDetail[]): string {
  const rows = ['JointId,JointType,Story,Column,BarMark,Description,ShapeCode,BendAngleDeg,DiaMm,Count,StraightMm,TailMm,CutLengthMm,UnitWtKgM,TotalWtKg'];
  for (const j of joints) {
    for (const b of j.bars) {
      const unit = (b.diaMm * b.diaMm) / 162;
      rows.push([j.id, j.type, j.storyName, j.columnTag, b.mark, `"${b.description}"`, `"${b.shapeCode}"`, b.bendAngleDeg, b.diaMm, b.count, b.straightMm, b.tailMm, b.cutLengthMm, unit.toFixed(3), ((unit * b.cutLengthMm * b.count) / 1000).toFixed(2)].join(','));
    }
  }
  return rows.join('\n') + '\n';
}
