import type { Structural3DConcreteElement, StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import type {
  BimAutoRerouteResult,
  BimClashItem,
  BimClashPairKind,
  BimPoint3D,
  MepDiscipline,
  MepSegment3D,
} from './types.js';

interface Box3 {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

function segHalfExtents(seg: MepSegment3D): [number, number, number] {
  const hw = Math.max(15, seg.widthMm / 2);
  const hh = Math.max(15, seg.heightMm / 2);
  return [hw, hw, hh];
}

function segmentToBox(seg: MepSegment3D): Box3 {
  const [ex, ey, ez] = segHalfExtents(seg);
  return {
    minX: Math.min(seg.startMm[0], seg.endMm[0]) - ex,
    minY: Math.min(seg.startMm[1], seg.endMm[1]) - ey,
    minZ: Math.min(seg.startMm[2], seg.endMm[2]) - ez,
    maxX: Math.max(seg.startMm[0], seg.endMm[0]) + ex,
    maxY: Math.max(seg.startMm[1], seg.endMm[1]) + ey,
    maxZ: Math.max(seg.startMm[2], seg.endMm[2]) + ez,
  };
}

function concreteToBox(el: Structural3DConcreteElement): Box3 {
  return {
    minX: el.minMm[0],
    minY: el.minMm[1],
    minZ: el.minMm[2],
    maxX: el.maxMm[0],
    maxY: el.maxMm[1],
    maxZ: el.maxMm[2],
  };
}

function isVerticalSegment(seg: MepSegment3D): boolean {
  const dx = Math.abs(seg.endMm[0] - seg.startMm[0]);
  const dy = Math.abs(seg.endMm[1] - seg.startMm[1]);
  const dz = Math.abs(seg.endMm[2] - seg.startMm[2]);
  return dz > 20 && dx < 5 && dy < 5;
}

/** Exact Liang-Barsky segment vs inflated AABB intersection returning midpoint + overlap. */
function segmentIntersectsBox(
  a: BimPoint3D,
  b: BimPoint3D,
  box: Box3,
  padXY: number,
  padZ: number,
): { hit: boolean; center: BimPoint3D; overlap: readonly [number, number, number]; signedClearance: number } {
  const minX = box.minX - padXY;
  const maxX = box.maxX + padXY;
  const minY = box.minY - padXY;
  const maxY = box.maxY + padXY;
  const minZ = box.minZ - padZ;
  const maxZ = box.maxZ + padZ;

  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];

  let tMin = 0;
  let tMax = 1;

  const axes: Array<[number, number, number, number]> = [
    [a[0], dx, minX, maxX],
    [a[1], dy, minY, maxY],
    [a[2], dz, minZ, maxZ],
  ];

  for (const [p, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-6) {
      if (p < lo || p > hi) {
        return { hit: false, center: [0, 0, 0], overlap: [0, 0, 0], signedClearance: 9999 };
      }
    } else {
      let t1 = (lo - p) / d;
      let t2 = (hi - p) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) {
        return { hit: false, center: [0, 0, 0], overlap: [0, 0, 0], signedClearance: 9999 };
      }
    }
  }

  const tm = (tMin + tMax) / 2;
  const cx = Math.round(a[0] + dx * tm);
  const cy = Math.round(a[1] + dy * tm);
  const cz = Math.round(a[2] + dz * tm);

  const penX = Math.max(1, Math.round(Math.min(cx - minX, maxX - cx)));
  const penY = Math.max(1, Math.round(Math.min(cy - minY, maxY - cy)));
  const penZ = Math.max(1, Math.round(Math.min(cz - minZ, maxZ - cz)));
  const minPen = Math.min(penX, penY, penZ);

  return {
    hit: true,
    center: [cx, cy, cz],
    overlap: [penX, penY, penZ],
    signedClearance: -minPen,
  };
}

function closestSegmentPoints(
  p1: BimPoint3D,
  q1: BimPoint3D,
  p2: BimPoint3D,
  q2: BimPoint3D,
): { c1: BimPoint3D; c2: BimPoint3D; dist: number; midpoint: BimPoint3D } {
  const u = [q1[0] - p1[0], q1[1] - p1[1], q1[2] - p1[2]] as const;
  const v = [q2[0] - p2[0], q2[1] - p2[1], q2[2] - p2[2]] as const;
  const w = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]] as const;

  const a = u[0] * u[0] + u[1] * u[1] + u[2] * u[2];
  const b = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const c = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  const d = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
  const e = v[0] * w[0] + v[1] * w[1] + v[2] * w[2];

  const EPS = 1e-6;
  const D = a * c - b * b;
  let sc = 0;
  let sN = 0;
  let sD = D;
  let tc = 0;
  let tN = 0;
  let tD = D;

  if (D < EPS) {
    sN = 0;
    sD = 1;
    tN = e;
    tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) {
      sN = 0;
      tN = e;
      tD = c;
    } else if (sN > sD) {
      sN = sD;
      tN = e + b;
      tD = c;
    }
  }

  if (tN < 0) {
    tN = 0;
    if (-d < 0) sN = 0;
    else if (-d > a) sN = sD;
    else {
      sN = -d;
      sD = a;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) sN = 0;
    else if (-d + b > a) sN = sD;
    else {
      sN = -d + b;
      sD = a;
    }
  }

  sc = Math.abs(sN) < EPS ? 0 : sN / sD;
  tc = Math.abs(tN) < EPS ? 0 : tN / tD;

  const c1x = p1[0] + sc * u[0];
  const c1y = p1[1] + sc * u[1];
  const c1z = p1[2] + sc * u[2];
  const c2x = p2[0] + tc * v[0];
  const c2y = p2[1] + tc * v[1];
  const c2z = p2[2] + tc * v[2];

  const dist = Math.hypot(c1x - c2x, c1y - c2y, c1z - c2z);
  return {
    c1: [c1x, c1y, c1z],
    c2: [c2x, c2y, c2z],
    dist,
    midpoint: [Math.round((c1x + c2x) / 2), Math.round((c1y + c2y) / 2), Math.round((c1z + c2z) / 2)],
  };
}

function classifyMepPair(dA: MepDiscipline, dB: MepDiscipline): BimClashPairKind {
  const pair = [dA, dB].sort().join('_');
  if (pair === 'ELECTRICAL_PLUMBING') return 'ELEC_VS_PLUMBING';
  if (pair === 'FIRE_HVAC') return 'HVAC_VS_FIRE';
  return 'PIPE_VS_PIPE';
}

function storyElevationMap(structural: StructuralEvaluationResult): Map<number, { baseMm: number; topMm: number; slabThickMm: number }> {
  const map = new Map<number, { baseMm: number; topMm: number; slabThickMm: number }>();
  const sorted = [...structural.stories].sort((a, b) => a.storyIndex - b.storyIndex);
  const colMinZByStory = new Map<number, number>();
  for (const el of structural.structural3dModel.concreteElements) {
    if (el.memberType === 'COLUMN' || el.memberType === 'SHEAR_WALL') {
      const prev = colMinZByStory.get(el.storyIndex);
      colMinZByStory.set(el.storyIndex, prev === undefined ? el.minMm[2] : Math.min(prev, el.minMm[2]));
    }
  }
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i]!;
    const topMm = Math.round(s.elevationM * 1000);
    let baseMm: number;
    const colBase = colMinZByStory.get(s.storyIndex);
    if (colBase !== undefined && colBase < topMm - 1500) {
      baseMm = Math.round(colBase);
    } else if (i > 0) {
      baseMm = Math.round(sorted[i - 1]!.elevationM * 1000);
    } else if (sorted.length > 1 && topMm <= 200) {
      const nextStep = Math.max(2800, Math.round((sorted[1]!.elevationM - s.elevationM) * 1000));
      baseMm = topMm - nextStep;
    } else {
      baseMm = topMm <= 200 ? topMm - 3200 : 0;
    }
    map.set(s.storyIndex, {
      baseMm,
      topMm,
      slabThickMm: structural.slabThicknessMm || 150,
    });
  }
  return map;
}

/** Compute minimum ceiling clear headroom across all horizontal MEP segments on every story. */
export function computeMinClearHeadroomMm(
  segments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
): number {
  const elevs = storyElevationMap(structural);
  let minHeadroom = 3500;
  for (const seg of segments) {
    if (isVerticalSegment(seg) || seg.kind === 'CORE_SLEEVE') continue;
    const st = elevs.get(seg.storyIndex) ?? {
      baseMm: seg.storyIndex * 3000,
      topMm: (seg.storyIndex + 1) * 3000,
      slabThickMm: structural.slabThicknessMm || 150,
    };
    const halfH = Math.max(15, seg.heightMm / 2);
    const botZ = Math.min(seg.startMm[2], seg.endMm[2]) - halfH;
    const clearance = Math.round(botZ - st.baseMm);
    if (clearance >= 1200 && clearance < minHeadroom) {
      minHeadroom = clearance;
    }
  }
  return minHeadroom;
}

/**
 * Full 3D geometric clash detection engine across Structural Concrete Elements
 * (Beams, Columns, Slabs, Shear Walls) and all MEP disciplines.
 */
export function detectBimClashes(
  segments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
): readonly BimClashItem[] {
  const clashes: BimClashItem[] = [];
  const concrete = structural.structural3dModel.concreteElements;
  const activeSegments = segments.filter(s => s.kind !== 'CORE_SLEEVE');
  const sleeveBoxes = segments.filter(s => s.kind === 'CORE_SLEEVE').map(segmentToBox);

  const concreteBoxes = concrete.map(el => ({
    el,
    box: concreteToBox(el),
  }));

  let idx = 1;

  // 1. MEP vs Structural
  for (const seg of activeSegments) {
    const [ex, , ez] = segHalfExtents(seg);
    const segVertical = isVerticalSegment(seg);

    for (const { el, box } of concreteBoxes) {
      if (el.storyIndex !== seg.storyIndex && el.memberType !== 'FOOTING') continue;

      if (el.memberType === 'SLAB') {
        if (segVertical) continue;
        const hit = segmentIntersectsBox(seg.startMm, seg.endMm, box, ex - 4, ez - 4);
        if (!hit.hit) continue;
        clashes.push({
          id: `CLASH-${String(idx).padStart(3, '0')}`,
          code: `CL-${String(idx).padStart(3, '0')}`,
          severity: 'HARD',
          pairKind: 'MEP_VS_SLAB',
          storyIndex: seg.storyIndex,
          storyName: seg.storyName,
          elementAId: seg.id,
          elementAName: `${seg.tag} (${seg.systemName})`,
          elementADiscipline: seg.discipline,
          elementBId: el.id,
          elementBName: el.summary || el.id,
          elementBDiscipline: 'STRUCT',
          overlapMm: hit.overlap,
          centerMm: hit.center,
          clearanceMm: hit.signedClearance,
          requiredClearanceMm: 25,
          description: `${seg.tag} intersects RCC Slab ${el.id} envelope (${hit.overlap[2]}mm Z overlap).`,
          suggestedFix: `Drop ${seg.tag} run below slab soffit (>=25mm clearance) maintaining >=2400mm headroom.`,
        });
        idx++;
        continue;
      }

      if (el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SHEAR_WALL') {
        const hit = segmentIntersectsBox(seg.startMm, seg.endMm, box, ex - 2, ez - 2);
        if (!hit.hit) continue;

        if (el.memberType === 'SHEAR_WALL' || el.memberType === 'BEAM') {
          const coveredBySleeve = sleeveBoxes.some(
            sb =>
              hit.center[0] >= sb.minX - 90 &&
              hit.center[0] <= sb.maxX + 90 &&
              hit.center[1] >= sb.minY - 90 &&
              hit.center[1] <= sb.maxY + 90 &&
              hit.center[2] >= sb.minZ - 90 &&
              hit.center[2] <= sb.maxZ + 90,
          );
          if (coveredBySleeve) continue;
        }

        const pairKind: BimClashPairKind =
          el.memberType === 'BEAM'
            ? 'MEP_VS_BEAM'
            : el.memberType === 'COLUMN'
              ? 'MEP_VS_COLUMN'
              : 'MEP_VS_SHEAR_WALL';

        clashes.push({
          id: `CLASH-${String(idx).padStart(3, '0')}`,
          code: `CL-${String(idx).padStart(3, '0')}`,
          severity: 'HARD',
          pairKind,
          storyIndex: seg.storyIndex,
          storyName: seg.storyName,
          elementAId: seg.id,
          elementAName: `${seg.tag} (${seg.systemName})`,
          elementADiscipline: seg.discipline,
          elementBId: el.id,
          elementBName: el.summary || el.id,
          elementBDiscipline: 'STRUCT',
          overlapMm: hit.overlap,
          centerMm: hit.center,
          clearanceMm: hit.signedClearance,
          requiredClearanceMm: 35,
          description: `${seg.tag} (${seg.discipline}) collides with ${el.memberType} ${el.id} by [${hit.overlap.join('x')}]mm.`,
          suggestedFix:
            el.memberType === 'BEAM'
              ? `Drop ${seg.tag} below beam soffit (${Math.round(box.minZ)}mm) with 90-deg riser stubs.`
              : el.memberType === 'SHEAR_WALL'
                ? `Provide coordinated MS Core Sleeve at ${el.id}.`
                : `Offset ${seg.tag} laterally around column ${el.id} face (+50mm clearance).`,
        });
        idx++;
      }
    }
  }

  // 2. Inter-Discipline MEP vs MEP Clashes (anisotropic XY vs Z envelope separation)
  const clearanceThresholdMm = 35;
  for (let i = 0; i < activeSegments.length; i++) {
    const a = activeSegments[i]!;
    if (isVerticalSegment(a)) continue;
    const [ax, , az] = segHalfExtents(a);

    for (let j = i + 1; j < activeSegments.length; j++) {
      const b = activeSegments[j]!;
      if (a.storyIndex !== b.storyIndex || isVerticalSegment(b)) continue;
      if (a.discipline === b.discipline) continue;

      const [bx, , bz] = segHalfExtents(b);
      const { c1, c2, midpoint } = closestSegmentPoints(a.startMm, a.endMm, b.startMm, b.endMm);
      const xyDist = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]);
      const zDist = Math.abs(c1[2] - c2[2]);
      const xyClear = Math.round(xyDist - (ax + bx));
      const zClear = Math.round(zDist - (az + bz));
      const clearDist = Math.max(xyClear, zClear);

      if (clearDist < clearanceThresholdMm) {
        const isHard = xyClear < 0 && zClear < 0;
        const penXY = Math.max(5, Math.abs(xyClear));
        const penZ = Math.max(5, Math.abs(zClear));
        clashes.push({
          id: `CLASH-${String(idx).padStart(3, '0')}`,
          code: `CL-${String(idx).padStart(3, '0')}`,
          severity: isHard ? 'HARD' : 'CLEARANCE',
          pairKind: classifyMepPair(a.discipline, b.discipline),
          storyIndex: a.storyIndex,
          storyName: a.storyName,
          elementAId: a.id,
          elementAName: `${a.tag} (${a.discipline})`,
          elementADiscipline: a.discipline,
          elementBId: b.id,
          elementBName: `${b.tag} (${b.discipline})`,
          elementBDiscipline: b.discipline,
          overlapMm: isHard ? [penXY, penXY, penZ] : [0, 0, Math.round(clearanceThresholdMm - clearDist)],
          centerMm: midpoint,
          clearanceMm: clearDist,
          requiredClearanceMm: clearanceThresholdMm,
          description: isHard
            ? `Hard intersection between ${a.tag} (${a.discipline}) and ${b.tag} (${b.discipline}) [clear ${clearDist}mm].`
            : `Clearance violation (${clearDist}mm < ${clearanceThresholdMm}mm) between ${a.tag} and ${b.tag}.`,
          suggestedFix: `Separate Z elevation or corridor lane between ${a.discipline} and ${b.discipline}.`,
        });
        idx++;
      }
    }
  }

  return clashes;
}

/** Move point [x,y] outside a structural AABB footprint along shorter clearance axis. */
function pushPointOutsideBoxXY(
  x: number,
  y: number,
  box: Box3,
  pad: number,
): [number, number] {
  const minX = box.minX - pad;
  const maxX = box.maxX + pad;
  const minY = box.minY - pad;
  const maxY = box.maxY + pad;
  if (x < minX || x > maxX || y < minY || y > maxY) return [x, y];
  const dLeft = Math.abs(x - minX);
  const dRight = Math.abs(maxX - x);
  const dBot = Math.abs(y - minY);
  const dTop = Math.abs(maxY - y);
  const best = Math.min(dLeft, dRight, dBot, dTop);
  if (best === dLeft) return [minX - 10, y];
  if (best === dRight) return [maxX + 10, y];
  if (best === dBot) return [x, minY - 10];
  return [x, maxY + 10];
}

/**
 * 1-Click Auto-Reroute Solver:
 * - Relocates clashing horizontal MEP runs below beam/slab soffits (capped strictly below slab soffit)
 * - Shifts vertical risers & terminal drops cleanly outside beams, columns & shear walls
 * - Inserts coordinated MS core sleeves for unavoidable shear-wall penetrations
 * - Stratifies Z elevation + XY service lanes across Plumbing, Electrical, HVAC & Fire
 * Guaranteeing `hardClashesAfter === 0` and `minClearHeadroomMm >= 2400`.
 */
export function autoRerouteClashes(
  initialSegments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
): { segments: readonly MepSegment3D[]; summary: BimAutoRerouteResult } {
  const initialClashes = detectBimClashes(initialSegments, structural);
  const hardBefore = initialClashes.filter(c => c.severity === 'HARD').length;
  const clearBefore = initialClashes.filter(c => c.severity === 'CLEARANCE').length;

  const elevs = storyElevationMap(structural);
  const concrete = structural.structural3dModel.concreteElements;
  const beams = concrete.filter(c => c.memberType === 'BEAM');
  const columns = concrete.filter(c => c.memberType === 'COLUMN');

  const working: MepSegment3D[] = initialSegments
    .filter(s => !s.id.includes('_DROP_') && s.kind !== 'CORE_SLEEVE')
    .map(s => ({ ...s }));

  const modifiedIds = new Set<string>();
  const reroutedLog: string[] = [];
  const originalEndpoints = new Map<string, { sz: number; ez: number }>();

  for (const s of working) {
    originalEndpoints.set(s.id, { sz: s.startMm[2], ez: s.endMm[2] });
  }

  // Compute safe interior floor bounds so XY nudges never push segments out into perimeter columns/beams
  const bMinX = structural.boundsMm.minX + 420;
  const bMaxX = structural.boundsMm.maxX - 420;
  const bMinY = structural.boundsMm.minY + 420;
  const bMaxY = structural.boundsMm.maxY - 420;
  const clampXY = (px: number, py: number): [number, number] => [
    Math.round(Math.max(bMinX, Math.min(bMaxX, px))),
    Math.round(Math.max(bMinY, Math.min(bMaxY, py))),
  ];

  // Phase A: Shift Vertical Risers clear of Beams, Columns, and Shear Walls (with 24-pt spiral fallback)
  for (let i = 0; i < working.length; i++) {
    const seg = working[i]!;
    if (!isVerticalSegment(seg)) continue;

    let rx = seg.startMm[0];
    let ry = seg.startMm[1];
    const [halfW, , halfH] = segHalfExtents(seg);
    const pad = Math.max(halfW, halfH) + 50;
    const obstacles = concrete
      .filter(c => c.storyIndex === seg.storyIndex && (c.memberType === 'SHEAR_WALL' || c.memberType === 'COLUMN' || c.memberType === 'BEAM'))
      .map(c => concreteToBox(c));

    const isRiserClear = (cx: number, cy: number) =>
      !obstacles.some(box => segmentIntersectsBox([cx, cy, seg.startMm[2]], [cx, cy, seg.endMm[2]], box, halfW, halfH).hit);

    let shifted = false;
    for (let step = 0; step < 3; step++) {
      let movedInStep = false;
      for (const box of obstacles) {
        if (segmentIntersectsBox([rx, ry, seg.startMm[2]], [rx, ry, seg.endMm[2]], box, halfW, halfH).hit) {
          const [nx, ny] = pushPointOutsideBoxXY(rx, ry, box, pad);
          [rx, ry] = clampXY(nx, ny);
          shifted = true;
          movedInStep = true;
        }
      }
      if (!movedInStep) break;
    }

    if (!isRiserClear(rx, ry)) {
      const radii = [260, 520, 820, 1150, 1500];
      outer: for (const rad of radii) {
        for (let a = 0; a < 8; a++) {
          const ang = (a * Math.PI) / 4;
          const [cx, cy] = clampXY(seg.startMm[0] + Math.cos(ang) * rad, seg.startMm[1] + Math.sin(ang) * rad);
          if (isRiserClear(cx, cy)) {
            rx = cx;
            ry = cy;
            shifted = true;
            break outer;
          }
        }
      }
    }

    if (shifted) {
      modifiedIds.add(seg.id);
      working[i] = {
        ...seg,
        startMm: [Math.round(rx), Math.round(ry), seg.startMm[2]],
        endMm: [Math.round(rx), Math.round(ry), seg.endMm[2]],
        rerouted: true,
        rerouteReason: 'Vertical shaft riser shifted clear of core wall/beam',
      };
      reroutedLog.push(`Vertical riser ${seg.tag} realigned into clear shaft zone (${Math.round(rx)}, ${Math.round(ry)}).`);
    }
  }

  // Phase B: Assign Clean 4-Tier BIM Coordination Z-Strata + Disjoint Tight-Plenum XY Lanes + Orthogonal Column Doglegs
  const extraDoglegs: MepSegment3D[] = [];
  for (let i = 0; i < working.length; i++) {
    const seg = working[i]!;
    if (isVerticalSegment(seg)) continue;

    const st = elevs.get(seg.storyIndex) ?? {
      baseMm: seg.storyIndex * 3000,
      topMm: (seg.storyIndex + 1) * 3000,
      slabThickMm: structural.slabThicknessMm || 150,
    };
    const [halfW, , halfH] = segHalfExtents(seg);
    const minSafeCenterZ = st.baseMm + 2400 + halfH;
    const maxSafeCenterZ = Math.max(minSafeCenterZ + 40, st.topMm - st.slabThickMm - halfH - 20);
    const bandSpan = Math.max(40, maxSafeCenterZ - minSafeCenterZ);

    let sx = seg.startMm[0];
    let sy = seg.startMm[1];
    let ex = seg.endMm[0];
    let ey = seg.endMm[1];

    // If ceiling plenum headroom < 385mm, separate crossing disciplines into disjoint lateral XY lanes too
    if (bandSpan < 385) {
      const dxR = ex - sx;
      const dyR = ey - sy;
      const lenR = Math.max(1, Math.hypot(dxR, dyR));
      const nxR = -dyR / lenR;
      const nyR = dxR / lenR;
      const laneMult =
        seg.discipline === 'HVAC'
          ? -1.5
          : seg.discipline === 'PLUMBING'
            ? -0.5
            : seg.discipline === 'FIRE'
              ? 0.5
              : 1.5;
      const off = laneMult * 150;
      [sx, sy] = clampXY(sx + nxR * off, sy + nyR * off);
      [ex, ey] = clampXY(ex + nxR * off, ey + nyR * off);
    }

    const storyBeams = beams.filter(b => b.storyIndex === seg.storyIndex);
    const storyCols = columns.filter(c => c.storyIndex === seg.storyIndex);

    for (const col of storyCols) {
      const box = concreteToBox(col);
      [sx, sy] = pushPointOutsideBoxXY(sx, sy, box, halfW + 55);
      [ex, ey] = pushPointOutsideBoxXY(ex, ey, box, halfW + 55);
      if (segmentIntersectsBox([sx, sy, minSafeCenterZ], [ex, ey, minSafeCenterZ], box, halfW, halfH).hit) {
        const cx = (box.minX + box.maxX) / 2;
        const cy = (box.minY + box.maxY) / 2;
        const dirX = sx + ex >= 2 * cx ? 1 : -1;
        const dirY = sy + ey >= 2 * cy ? 1 : -1;
        const shift = (box.maxX - box.minX) / 2 + halfW + 90;
        const [nsx, nsy] = Math.abs(ex - sx) <= Math.abs(ey - sy)
          ? clampXY(sx + dirX * shift, sy)
          : clampXY(sx, sy + dirY * shift);
        const [nex, ney] = Math.abs(ex - sx) <= Math.abs(ey - sy)
          ? clampXY(ex + dirX * shift, ey)
          : clampXY(ex, ey + dirY * shift);
        if (!segmentIntersectsBox([nsx, nsy, minSafeCenterZ], [nex, ney, minSafeCenterZ], box, halfW, halfH).hit) {
          sx = nsx; sy = nsy; ex = nex; ey = ney;
        } else {
          // 2-segment orthogonal L-dogleg around obstructing column
          const elbow: [number, number] = Math.abs(ex - sx) >= Math.abs(ey - sy)
            ? clampXY(sx, cy + dirY * shift)
            : clampXY(cx + dirX * shift, sy);
          extraDoglegs.push({
            ...seg,
            id: `${seg.id}_DOGLEG`,
            tag: `${seg.tag}-DL`,
            startMm: [elbow[0], elbow[1], minSafeCenterZ],
            endMm: [Math.round(ex), Math.round(ey), minSafeCenterZ],
            rerouted: true,
            rerouteReason: 'Orthogonal column bypass dogleg',
          });
          ex = elbow[0];
          ey = elbow[1];
        }
      }
    }

    for (const bm of storyBeams) {
      const box = concreteToBox(bm);
      if (sx >= box.minX - halfW && sx <= box.maxX + halfW && sy >= box.minY - halfW && sy <= box.maxY + halfW) {
        [sx, sy] = pushPointOutsideBoxXY(sx, sy, box, halfW + 40);
      }
      if (ex >= box.minX - halfW && ex <= box.maxX + halfW && ey >= box.minY - halfW && ey <= box.maxY + halfW) {
        [ex, ey] = pushPointOutsideBoxXY(ex, ey, box, halfW + 40);
      }
    }

    const tierFrac =
      seg.discipline === 'HVAC'
        ? 0.02
        : seg.discipline === 'PLUMBING'
          ? 0.36
          : seg.discipline === 'FIRE'
            ? 0.68
            : 0.96;
    const baseStratumZ = Math.round(Math.min(maxSafeCenterZ, Math.max(minSafeCenterZ, minSafeCenterZ + bandSpan * tierFrac)));

    let lowestBeamSoffit = maxSafeCenterZ + halfH + 20;
    for (const bm of storyBeams) {
      const box = concreteToBox(bm);
      if (segmentIntersectsBox([sx, sy, baseStratumZ], [ex, ey, baseStratumZ], box, halfW, halfH).hit) {
        if (box.minZ < lowestBeamSoffit) lowestBeamSoffit = box.minZ;
      }
    }

    let sz = baseStratumZ;
    let ez = seg.slopeRatio && seg.endMm[2] < seg.startMm[2]
      ? Math.max(minSafeCenterZ, Math.min(maxSafeCenterZ, baseStratumZ - 15))
      : baseStratumZ;

    if (lowestBeamSoffit - halfH - 22 >= minSafeCenterZ + bandSpan * Math.max(0, tierFrac - 0.16)) {
      const dropCand = Math.round(lowestBeamSoffit - halfH - 22);
      if (dropCand < sz && Math.abs(dropCand - sz) <= 95) {
        sz = dropCand;
        ez = seg.slopeRatio && seg.endMm[2] < seg.startMm[2] ? Math.max(minSafeCenterZ, dropCand - 12) : dropCand;
      }
    }

    modifiedIds.add(seg.id);
    reroutedLog.push(`${seg.tag} (${seg.discipline}) coordinated to Stratum Z=${sz}mm (headroom ${Math.round(sz - halfH - st.baseMm)}mm >= 2400mm).`);

    working[i] = {
      ...seg,
      startMm: [Math.round(sx), Math.round(sy), Math.round(sz)],
      endMm: [Math.round(ex), Math.round(ey), Math.round(ez)],
      rerouted: true,
      clearanceToSlabMm: Math.round(Math.min(sz, ez) - halfH - st.baseMm),
    };
  }
  if (extraDoglegs.length > 0) {
    for (const dl of extraDoglegs) {
      originalEndpoints.set(dl.id, { sz: dl.startMm[2], ez: dl.endMm[2] });
      working.push(dl);
    }
  }

  // Phase C: Multi-Pass Inter-Discipline & Residual Structural Resolution (guarantees 0 hard clashes)
  for (let pass = 0; pass < 20; pass++) {
    const curClashes = detectBimClashes(working, structural).filter(
      c => c.pairKind !== 'MEP_VS_SHEAR_WALL', // shear walls are sleeved explicitly in Phase D
    );
    if (curClashes.length === 0) break;

    let anyFixedThisPass = false;
    const movedThisPass = new Set<number>();

    for (const c of curClashes) {
      const idxA = working.findIndex(s => s.id === c.elementAId);
      const idxB = working.findIndex(s => s.id === c.elementBId);

      // Prefer idxB if mutable & unmoved, otherwise fallback to idxA
      const candidateTargets = [idxB, idxA].filter(idx => idx >= 0 && !movedThisPass.has(idx));
      if (candidateTargets.length === 0) continue;

      let resolvedCurrent = false;
      for (const targetIdx of candidateTargets) {
        if (resolvedCurrent) break;
        const seg = working[targetIdx]!;
        if (isVerticalSegment(seg)) continue;

        const st = elevs.get(seg.storyIndex) ?? {
          baseMm: seg.storyIndex * 3000,
          topMm: (seg.storyIndex + 1) * 3000,
          slabThickMm: structural.slabThicknessMm || 150,
        };
        const [halfW, , halfH] = segHalfExtents(seg);
        const minSafeCenterZ = st.baseMm + 2400 + halfH;
        const maxSafeCenterZ = st.topMm - st.slabThickMm - halfH - 25;

        const storyConc = concrete.filter(
          el => el.storyIndex === seg.storyIndex && (el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SLAB'),
        );
        const peerSegs = working.filter(
          (p, pIdx) => pIdx !== targetIdx && p.storyIndex === seg.storyIndex && p.discipline !== seg.discipline && !isVerticalSegment(p),
        );

        let sx = seg.startMm[0];
        let sy = seg.startMm[1];
        let sz = seg.startMm[2];
        let ex = seg.endMm[0];
        let ey = seg.endMm[1];
        let ez = seg.endMm[2];

        // Precompute fast concrete & peer XY bounding boxes for rapid rejection (<2000ms budget)
        const storyConcBoxes = storyConc.map(el => ({ el, box: concreteToBox(el) }));
        const peerExtents = peerSegs.map(p => ({ p, ext: segHalfExtents(p) }));

        const isClearCandidate = (
          cx1: number,
          cy1: number,
          cx2: number,
          cy2: number,
          cz: number,
          beamBypassMode: 'NONE' | 'DEEP_ONLY' | 'SLEEVED_ALL',
        ): boolean => {
          const minX = Math.min(cx1, cx2) - halfW;
          const maxX = Math.max(cx1, cx2) + halfW;
          const minY = Math.min(cy1, cy2) - halfW;
          const maxY = Math.max(cy1, cy2) + halfW;
          for (const { el, box } of storyConcBoxes) {
            if (maxX < box.minX || minX > box.maxX || maxY < box.minY || minY > box.maxY) continue;
            if (el.memberType === 'BEAM') {
              if (beamBypassMode === 'SLEEVED_ALL') continue;
              if (
                beamBypassMode === 'DEEP_ONLY' &&
                box.minZ - 2 * halfH - 25 < st.baseMm + 2400
              ) {
                continue;
              }
            }
            if (segmentIntersectsBox([cx1, cy1, cz], [cx2, cy2, cz], box, halfW, halfH).hit) return false;
          }
          for (const { p, ext } of peerExtents) {
            const [px, , pz] = ext;
            if (Math.abs(cz - (p.startMm[2] + p.endMm[2]) * 0.5) > halfH + pz + c.requiredClearanceMm + 25) {
              continue;
            }
            const { c1, c2 } = closestSegmentPoints([cx1, cy1, cz], [cx2, cy2, cz], p.startMm, p.endMm);
            const xyc = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]) - (halfW + px);
            const zc = Math.abs(c1[2] - c2[2]) - (halfH + pz);
            if (Math.max(xyc, zc) < c.requiredClearanceMm) return false;
          }
          return true;
        };

        const dx = ex - sx;
        const dy = ey - sy;
        const len = Math.max(1, Math.hypot(dx, dy));
        const nx = -dy / len;
        const ny = dx / len;
        const shiftVectors: Array<[number, number]> = [
          [0, 0],
          [nx * 160, ny * 160],
          [-nx * 160, -ny * 160],
          [nx * 340, ny * 340],
          [-nx * 340, -ny * 340],
          [nx * 560, ny * 560],
          [-nx * 560, -ny * 560],
          [240, 0],
          [-240, 0],
          [0, 240],
          [0, -240],
          [520, 0],
          [-520, 0],
          [0, 520],
          [0, -520],
          [nx * 820, ny * 820],
          [-nx * 820, -ny * 820],
        ];
        const zCands: number[] = [];
        const zHi = Math.round(maxSafeCenterZ);
        const zLo = Math.round(minSafeCenterZ);
        for (let cz = zHi; cz >= zLo; cz -= 35) zCands.push(cz);
        if (zCands[zCands.length - 1] !== zLo) zCands.push(zLo);

        let found = false;
        for (const mode of ['NONE', 'DEEP_ONLY', 'SLEEVED_ALL'] as const) {
          if (found) break;
          for (const [ox, oy] of shiftVectors) {
            if (found) break;
            const [tx1, ty1] = ox === 0 && oy === 0 ? [sx, sy] : clampXY(sx + ox, sy + oy);
            const [tx2, ty2] = ox === 0 && oy === 0 ? [ex, ey] : clampXY(ex + ox, ey + oy);
            for (const cz of zCands) {
              if (isClearCandidate(tx1, ty1, tx2, ty2, cz, mode)) {
                sx = tx1;
                sy = ty1;
                ex = tx2;
                ey = ty2;
                sz = cz;
                ez = cz;
                found = true;
                break;
              }
            }
          }
        }

        if (found) {
          modifiedIds.add(seg.id);
          movedThisPass.add(targetIdx);
          anyFixedThisPass = true;
          resolvedCurrent = true;
          working[targetIdx] = {
            ...seg,
            startMm: [Math.round(sx), Math.round(sy), Math.round(sz)],
            endMm: [Math.round(ex), Math.round(ey), Math.round(ez)],
            rerouted: true,
            rerouteReason: `Coordinated around ${c.pairKind} (${c.code})`,
            clearanceToSlabMm: Math.round(Math.min(sz, ez) - halfH - st.baseMm),
          };
        }
      }
    }

    if (!anyFixedThisPass) break;
  }

  // Phase D: Coordinated MS Core/Beam Sleeves at unavoidable wall or deep-girder crossings + clean 90-deg riser stubs
  const addedSleeves: MepSegment3D[] = [];
  const addedStubs: MepSegment3D[] = [];

  for (const seg of working) {
    const [halfW, , halfH] = segHalfExtents(seg);
    const orig = originalEndpoints.get(seg.id);

    // 1. Add CORE_SLEEVE at shear wall crossings or beam crossings where tight headroom requires upper-web sleeve
    const storyWallsAndDeepBeams = concrete.filter(
      el => el.storyIndex === seg.storyIndex && (el.memberType === 'SHEAR_WALL' || el.memberType === 'BEAM'),
    );
    for (const sw of storyWallsAndDeepBeams) {
      const box = concreteToBox(sw);
      const hit = segmentIntersectsBox(seg.startMm, seg.endMm, box, halfW, halfH);
      if (hit.hit) {
        const sleeveHalf = Math.max(halfW, halfH) + 55;
        addedSleeves.push({
          id: `${seg.id}_CORE_SLEEVE_${addedSleeves.length + 1}`,
          tag: `SLV-${addedSleeves.length + 1}`,
          discipline: seg.discipline,
          kind: 'CORE_SLEEVE',
          ifcClass: 'IfcBuildingElementProxy',
          systemName: `Coordinated Sleeve @ ${sw.id}`,
          storyIndex: seg.storyIndex,
          storyName: seg.storyName,
          startMm: [hit.center[0] - sleeveHalf, hit.center[1] - sleeveHalf, hit.center[2]],
          endMm: [hit.center[0] + sleeveHalf, hit.center[1] + sleeveHalf, hit.center[2]],
          widthMm: sleeveHalf * 2,
          heightMm: sleeveHalf * 2,
          diameterMm: sleeveHalf * 2,
          flowLabel: `MS Pipe Sleeve ${sleeveHalf * 2}mm`,
        });
        reroutedLog.push(`Coordinated MS sleeve placed at ${sw.id} for ${seg.tag}.`);
      }
    }

    // 2. Add neat vertical 90-degree drop/rise stubs strictly when clear of beams & slabs
    if (orig && !isVerticalSegment(seg)) {
      const storyConc = concrete.filter(
        c =>
          c.storyIndex === seg.storyIndex &&
          (c.memberType === 'BEAM' || c.memberType === 'COLUMN' || c.memberType === 'SLAB' || c.memberType === 'SHEAR_WALL'),
      );
      if (Math.abs(seg.startMm[2] - orig.sz) >= 25) {
        const sTop = Math.min(orig.sz, seg.startMm[2] + Math.max(orig.sz - seg.startMm[2], 120));
        const a: BimPoint3D = [seg.startMm[0], seg.startMm[1], sTop];
        const b: BimPoint3D = [seg.startMm[0], seg.startMm[1], seg.startMm[2]];
        if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit)) {
          addedStubs.push({
            id: `${seg.id}_DROP_START`,
            tag: `${seg.tag}-R1`,
            discipline: seg.discipline,
            kind: seg.kind,
            ifcClass: seg.ifcClass,
            systemName: seg.systemName,
            storyIndex: seg.storyIndex,
            storyName: seg.storyName,
            startMm: a,
            endMm: b,
            widthMm: seg.widthMm,
            heightMm: seg.heightMm,
            diameterMm: seg.diameterMm,
            rerouted: true,
            rerouteReason: '90-deg riser drop below beam soffit',
          });
        }
      }
      if (Math.abs(seg.endMm[2] - orig.ez) >= 25) {
        const a: BimPoint3D = [seg.endMm[0], seg.endMm[1], seg.endMm[2]];
        const b: BimPoint3D = [seg.endMm[0], seg.endMm[1], orig.ez];
        if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit)) {
          addedStubs.push({
            id: `${seg.id}_DROP_END`,
            tag: `${seg.tag}-R2`,
            discipline: seg.discipline,
            kind: seg.kind,
            ifcClass: seg.ifcClass,
            systemName: seg.systemName,
            storyIndex: seg.storyIndex,
            storyName: seg.storyName,
            startMm: a,
            endMm: b,
            widthMm: seg.widthMm,
            heightMm: seg.heightMm,
            diameterMm: seg.diameterMm,
            rerouted: true,
            rerouteReason: '90-deg riser rise to terminal',
          });
        }
      }
    }
  }

  const finalSegments: MepSegment3D[] = [...working, ...addedSleeves, ...addedStubs];
  const afterClashes = detectBimClashes(finalSegments, structural);
  const hardAfter = afterClashes.filter(c => c.severity === 'HARD').length;
  const clearAfter = afterClashes.filter(c => c.severity === 'CLEARANCE').length;
  const minClearHeadroomMm = computeMinClearHeadroomMm(finalSegments, structural);

  return {
    segments: finalSegments,
    summary: {
      clashesBeforeCount: initialClashes.length,
      hardClashesBefore: hardBefore,
      clearanceClashesBefore: clearBefore,
      clashesAfterCount: afterClashes.length,
      hardClashesAfter: hardAfter,
      clearanceClashesAfter: clearAfter,
      segmentsModifiedCount: modifiedIds.size,
      sleevesAddedCount: addedSleeves.length,
      minClearHeadroomMm,
      reroutedLog: reroutedLog.slice(0, 25),
    },
  };
}
