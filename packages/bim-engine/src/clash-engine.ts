import { pointInRing } from './mep-physics.js';
import type { Structural3DConcreteElement, StructuralEvaluationResult } from '@ai-floor-planner/structural-engine';
import type {
  BimAutoRerouteResult,
  BimClashGroups,
  BimClashGroupSummary,
  BimClashItem,
  BimClashPairKind,
  BimClashPhase,
  BimPoint3D,
  BwicSleeveItem,
  Lod350ClearanceBox,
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
export function segmentIntersectsBox(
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

/** Use the same closest points and service envelopes as the clash matrix.
 * Feeds in other flats and risers can cross ELV routes in a shared plenum. */
export function measureHvElvSeparationMm(segments: readonly MepSegment3D[]): number {
  const power = segments.filter(s => s.discipline === 'ELECTRICAL' && s.kind !== 'ELEC_ELV_CONDUIT' && s.kind !== 'CORE_SLEEVE');
  let minimum = Infinity;
  for (const elv of segments) {
    if (elv.kind !== 'ELEC_ELV_CONDUIT') continue;
    const [ax, , az] = segHalfExtents(elv);
    for (const hv of power) {
      if (elv.storyIndex !== hv.storyIndex) continue;
      const [bx, , bz] = segHalfExtents(hv);
      const { c1, c2 } = closestSegmentPoints(elv.startMm, elv.endMm, hv.startMm, hv.endMm);
      const lateral = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]) - ax - bx;
      const vertical = Math.abs(c1[2] - c2[2]) - az - bz;
      minimum = Math.min(minimum, Math.max(lateral, vertical));
    }
  }
  // No measurable pair cannot demonstrate separation.
  return Number.isFinite(minimum) ? Math.max(0, Math.round(minimum)) : 0;
}

function classifyMepPair(a: MepSegment3D, b: MepSegment3D): { pairKind: BimClashPairKind; requiredClearMm: number } {
  const isHvElv =
    (a.kind === 'ELEC_ELV_CONDUIT' && b.discipline === 'ELECTRICAL' && b.kind !== 'ELEC_ELV_CONDUIT') ||
    (b.kind === 'ELEC_ELV_CONDUIT' && a.discipline === 'ELECTRICAL' && a.kind !== 'ELEC_ELV_CONDUIT');
  if (isHvElv) {
    return { pairKind: 'HV_VS_ELV', requiredClearMm: 150 };
  }
  if ((a.discipline === 'ELECTRICAL' && b.discipline === 'PLUMBING') ||
      (b.discipline === 'ELECTRICAL' && a.discipline === 'PLUMBING')) return { pairKind: 'ELEC_VS_PLUMBING', requiredClearMm: 50 };
  if ((a.discipline === 'FIRE' && b.discipline === 'HVAC') ||
      (b.discipline === 'FIRE' && a.discipline === 'HVAC')) return { pairKind: 'HVAC_VS_FIRE', requiredClearMm: 25 };
  return { pairKind: 'PIPE_VS_PIPE', requiredClearMm: 25 };
}

function gridRefAtPoint(pt: BimPoint3D, storyName: string): string {
  const gx = String.fromCharCode(65 + Math.max(0, Math.min(25, Math.floor(Math.max(0, pt[0]) / 4000))));
  const gy = Math.max(1, Math.floor(Math.max(0, pt[1]) / 4000) + 1);
  return `${storyName} · Grid ${gx}${gy}`;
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

function pointsTouch(a: BimPoint3D, b: BimPoint3D): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 45;
}

function sameAssemblyConnected(a: MepSegment3D, b: MepSegment3D): boolean {
  if (a.systemName !== b.systemName && a.discipline !== b.discipline) return false;
  if (a.discipline !== b.discipline) return false;
  return (
    pointsTouch(a.startMm, b.startMm) ||
    pointsTouch(a.startMm, b.endMm) ||
    pointsTouch(a.endMm, b.startMm) ||
    pointsTouch(a.endMm, b.endMm)
  );
}

/**
 * Phased System-Level 3D Geometric Clash Detection Engine:
 * - Phase 1 (CORE_AND_SHELL): 0mm Hard Structural vs Duct/Gravity/Pipe/Tray
 * - Phase 2 (INTERIOR_FIT_OUT): 25mm Gravity vs Duct/Pipe, 50mm Pipe vs Tray, 150mm HV vs ELV
 * - Phase 3 (MAINTENANCE): 150 / 300 / 600-900mm LOD 350 maintenance envelope clashes
 * - Honest suppression ONLY for verified APPROVED BWIC sleeves (host beam + source segment) and same-assembly touches.
 */
/** Screen the vertical service envelope against explicit concrete, including
 * split panels and internal rings. A riser must not create its own void.
 * Edge contact counts conservatively. Check every panel at the actual Z,
 * including the slab below a pipe that begins below its nominal storey. */
export function verticalRiserContacts(segments: readonly MepSegment3D[], structure: StructuralEvaluationResult) {
  const panels = structure.structural3dModel.concreteElements.filter(el => el.memberType === 'SLAB');
  const contacts: { segmentId: string; slabId: string; discipline: MepSegment3D['discipline'] }[] = [];
  for (const s of segments) {
    if (!isVerticalSegment(s) || s.kind === 'CORE_SLEEVE') continue;
    const [x, y, z] = s.startMm;
    const radius = Math.max(s.widthMm, s.heightMm, s.diameterMm ?? 0) / 2;
    const box = {
      minX: Math.min(x, s.endMm[0]) - radius, maxX: Math.max(x, s.endMm[0]) + radius,
      minY: Math.min(y, s.endMm[1]) - radius, maxY: Math.max(y, s.endMm[1]) + radius,
      minZ: 0, maxZ: 0,
    };
    for (const el of panels) {
      if (Math.max(z, s.endMm[2]) <= el.minMm[2] || Math.min(z, s.endMm[2]) >= el.maxMm[2] ||
          box.minX > el.maxMm[0] || box.maxX < el.minMm[0] ||
          box.minY > el.maxMm[1] || box.maxY < el.minMm[1]) continue;
      const intersects = !el.footprintMm?.length || el.footprintMm.some(component => {
        let inside = false;
        for (const ring of component) {
          if (ring.length < 3) return true;
          for (const [i, [ax, ay]] of ring.entries()) {
            const [bx, by] = ring[(i + 1) % ring.length]!;
            if (segmentIntersectsBox([ax, ay, 0], [bx, by, 0], box, 0, 0).hit) return true;
          }
          if (pointInRing(x, y, ring.map(([px, py]) => ({ x: px, y: py })))) inside = !inside;
        }
        return inside;
      });
      if (intersects) contacts.push({ segmentId: s.id, slabId: el.id, discipline: s.discipline });
    }
  }
  return contacts;
}

export function detectBimClashes(
  segments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
  approvedSleeves: readonly BwicSleeveItem[] = [],
  clearanceBoxes: readonly Lod350ClearanceBox[] = [],
): readonly BimClashItem[] {
  const clashes: BimClashItem[] = [];
  const concrete = structural.structural3dModel.concreteElements;
  const activeSegments = segments.filter(s => s.kind !== 'CORE_SLEEVE');

  const approvedKeySet = new Set(
    approvedSleeves
      .filter(s => s.status === 'APPROVED')
      .map(s => `${s.sourceSegmentId}::${s.hostMemberId}`),
  );

  const concreteBoxes = concrete.map(el => ({
    el,
    box: concreteToBox(el),
  }));

  let idx = 1;

  // Phase 1: CORE_AND_SHELL — MEP vs Structural (0mm hard tolerance)
  for (const seg of activeSegments) {
    const [ex, , ez] = segHalfExtents(seg);
    const segVertical = isVerticalSegment(seg);
    const labelA = seg.humanLabel || `${seg.tag} (${seg.systemName})`;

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
          phase: 'CORE_AND_SHELL',
          pairKind: 'MEP_VS_SLAB',
          storyIndex: seg.storyIndex,
          storyName: seg.storyName,
          runKey: `${seg.discipline}:${seg.systemName}`,
          levelGridKey: gridRefAtPoint(hit.center, seg.storyName),
          zoneKey: seg.unitId || seg.roomId || 'Common Core',
          elementAId: seg.id,
          elementAName: labelA,
          elementADiscipline: seg.discipline,
          elementBId: el.id,
          elementBName: el.summary || `RCC Slab ${el.id}`,
          elementBDiscipline: 'STRUCT',
          overlapMm: hit.overlap,
          centerMm: hit.center,
          clearanceMm: hit.signedClearance,
          requiredClearanceMm: 25,
          description: `${labelA} intersects RCC Slab ${el.id} envelope (${hit.overlap[2]}mm Z overlap).`,
          suggestedFix: `Drop ${seg.tag} run below slab soffit (>= 25mm clearance) keeping >= 2400mm headroom.`,
        });
        idx++;
        continue;
      }

      if (el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SHEAR_WALL') {
        const hit = segmentIntersectsBox(seg.startMm, seg.endMm, box, ex, ez);
        if (!hit.hit) continue;

        // Honest suppression ONLY for verified APPROVED IS 456 BWIC beam sleeves
        if (el.memberType === 'BEAM' && approvedKeySet.has(`${seg.id}::${el.id}`)) {
          continue;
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
          phase: 'CORE_AND_SHELL',
          pairKind,
          storyIndex: seg.storyIndex,
          storyName: seg.storyName,
          runKey: `${seg.discipline}:${seg.systemName}`,
          levelGridKey: gridRefAtPoint(hit.center, seg.storyName),
          zoneKey: seg.unitId || seg.roomId || 'Structural Frame',
          elementAId: seg.id,
          elementAName: labelA,
          elementADiscipline: seg.discipline,
          elementBId: el.id,
          elementBName: el.summary || `${el.memberType} ${el.id}`,
          elementBDiscipline: 'STRUCT',
          overlapMm: hit.overlap,
          centerMm: hit.center,
          clearanceMm: hit.signedClearance,
          requiredClearanceMm: 25,
          description: `${labelA} collides with ${el.memberType} ${el.id} by [${hit.overlap.join('x')}]mm.`,
          suggestedFix:
            el.memberType === 'BEAM'
              ? `Drop ${seg.tag} below beam soffit (${Math.round(box.minZ)}mm) or apply IS 456 cast-in sleeve outside 2.0D.`
              : el.memberType === 'SHEAR_WALL'
                ? `Reroute ${seg.tag} outside shear wall boundary zone (core wall perforation prohibited).`
                : `Offset ${seg.tag} laterally around column ${el.id} face (+50mm clearance).`,
        });
        idx++;
      }
    }
  }

  // Phase 2: INTERIOR_FIT_OUT — Inter-Discipline & HV/ELV Clashes (including horizontal vs vertical cross-discipline risers)
  for (let i = 0; i < activeSegments.length; i++) {
    const a = activeSegments[i]!;
    const [ax, , az] = segHalfExtents(a);
    const labelA = a.humanLabel || `${a.tag} (${a.discipline})`;

    for (let j = i + 1; j < activeSegments.length; j++) {
      const b = activeSegments[j]!;
      if (a.storyIndex !== b.storyIndex) continue;
      const { pairKind, requiredClearMm } = classifyMepPair(a, b);
      // Adjacent HV and ELV endpoints do not form a connected assembly.
      if (pairKind !== 'HV_VS_ELV' && sameAssemblyConnected(a, b)) continue;
      // Same discipline checks apply only for HV Band II vs ELV Band I
      if (a.discipline === b.discipline && pairKind !== 'HV_VS_ELV') continue;

      const [bx, , bz] = segHalfExtents(b);
      // Disjoint expanded projections cannot violate the required separation.
      const pad = ax + bx + requiredClearMm;
      if (Math.max(a.startMm[0], a.endMm[0]) + pad < Math.min(b.startMm[0], b.endMm[0]) ||
          Math.max(b.startMm[0], b.endMm[0]) + pad < Math.min(a.startMm[0], a.endMm[0]) ||
          Math.max(a.startMm[1], a.endMm[1]) + pad < Math.min(b.startMm[1], b.endMm[1]) ||
          Math.max(b.startMm[1], b.endMm[1]) + pad < Math.min(a.startMm[1], a.endMm[1])) continue;
      const { c1, c2, midpoint } = closestSegmentPoints(a.startMm, a.endMm, b.startMm, b.endMm);
      const xyDist = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]);
      const zDist = Math.abs(c1[2] - c2[2]);
      const xyClear = Math.round(xyDist - (ax + bx));
      const zClear = Math.round(zDist - (az + bz));
      const clearDist = Math.max(xyClear, zClear);

      if (clearDist < requiredClearMm) {
        const isHard = xyClear < 0 && zClear < 0;
        const penXY = Math.max(5, Math.abs(xyClear));
        const penZ = Math.max(5, Math.abs(zClear));
        const labelB = b.humanLabel || `${b.tag} (${b.discipline})`;
        const phase: BimClashPhase = 'INTERIOR_FIT_OUT';

        clashes.push({
          id: `CLASH-${String(idx).padStart(3, '0')}`,
          code: `CL-${String(idx).padStart(3, '0')}`,
          severity: isHard ? 'HARD' : 'CLEARANCE',
          phase,
          pairKind,
          storyIndex: a.storyIndex,
          storyName: a.storyName,
          runKey: `${a.discipline} vs ${b.discipline}`,
          levelGridKey: gridRefAtPoint(midpoint, a.storyName),
          zoneKey: a.unitId || b.unitId || 'Ceiling Plenum',
          elementAId: a.id,
          elementAName: labelA,
          elementADiscipline: a.discipline,
          elementBId: b.id,
          elementBName: labelB,
          elementBDiscipline: b.discipline,
          overlapMm: isHard ? [penXY, penXY, penZ] : [0, 0, Math.round(requiredClearMm - clearDist)],
          centerMm: midpoint,
          clearanceMm: clearDist,
          requiredClearanceMm: requiredClearMm,
          description: isHard
            ? `Hard intersection between ${labelA} and ${labelB} [clear ${clearDist}mm < ${requiredClearMm}mm].`
            : `${pairKind === 'HV_VS_ELV' ? 'HV/ELV segregation' : 'Clearance'} warning (${clearDist}mm < ${requiredClearMm}mm) between ${labelA} and ${labelB}.`,
          suggestedFix:
            pairKind === 'HV_VS_ELV'
              ? 'Separate ELV Band I conduit >= 150-300mm laterally from HV Band II cable tray or add partitioned divider.'
              : `Separate vertical stratum or lateral corridor lane (>= ${requiredClearMm}mm clear) between ${a.discipline} and ${b.discipline}.`,
        });
        idx++;
      }
    }
  }

  // Phase 3: MAINTENANCE — LOD 350 Valve/Damper/Filter-Pull Envelope Interference
  for (const boxMeta of clearanceBoxes) {
    const cBox: Box3 = {
      minX: boxMeta.minMm[0],
      minY: boxMeta.minMm[1],
      minZ: boxMeta.minMm[2],
      maxX: boxMeta.maxMm[0],
      maxY: boxMeta.maxMm[1],
      maxZ: boxMeta.maxMm[2],
    };
    for (const seg of activeSegments) {
      if (seg.storyIndex !== boxMeta.storyIndex) continue;
      if (seg.id === boxMeta.hostId || seg.discipline === boxMeta.discipline) continue;
      const [ex, , ez] = segHalfExtents(seg);
      const hit = segmentIntersectsBox(seg.startMm, seg.endMm, cBox, ex, ez);
      if (!hit.hit) continue;
      clashes.push({
        id: `CLASH-${String(idx).padStart(3, '0')}`,
        code: `CL-${String(idx).padStart(3, '0')}`,
        severity: 'CLEARANCE',
        phase: 'MAINTENANCE',
        pairKind: 'MAINTENANCE_CLEARANCE',
        storyIndex: seg.storyIndex,
        storyName: seg.storyName,
        runKey: `Maintenance · ${boxMeta.kind}`,
        levelGridKey: gridRefAtPoint(hit.center, seg.storyName),
        zoneKey: boxMeta.hostName,
        elementAId: seg.id,
        elementAName: seg.humanLabel || seg.tag,
        elementADiscipline: seg.discipline,
        elementBId: boxMeta.id,
        elementBName: `${boxMeta.hostName} (${boxMeta.requiredClearanceMm}mm Access Zone)`,
        elementBDiscipline: boxMeta.discipline,
        overlapMm: hit.overlap,
        centerMm: hit.center,
        clearanceMm: hit.signedClearance,
        requiredClearanceMm: boxMeta.requiredClearanceMm,
        description: `${seg.humanLabel || seg.tag} intrudes into ${boxMeta.requiredClearanceMm}mm LOD 350 maintenance zone of ${boxMeta.hostName}.`,
        suggestedFix: `Shift ${seg.tag} outside ${boxMeta.kind} pull/access envelope (>= ${boxMeta.requiredClearanceMm}mm clear).`,
      });
      idx++;
    }
  }

  return clashes;
}

/** Groups clashes by Run, Level+Grid, Zone, and Physical Conflict (preserving underlying segment evidence). */
export function groupBimClashes(clashes: readonly BimClashItem[]): BimClashGroups {
  const aggregate = (keyFn: (c: BimClashItem) => string): readonly BimClashGroupSummary[] => {
    const map = new Map<string, BimClashItem[]>();
    for (const c of clashes) {
      const k = keyFn(c);
      const list = map.get(k) ?? [];
      list.push(c);
      map.set(k, list);
    }
    return Array.from(map.entries())
      .map(([key, items]) => ({
        key,
        total: items.length,
        hard: items.filter(i => i.severity === 'HARD').length,
        clearance: items.filter(i => i.severity === 'CLEARANCE').length,
        clashIds: items.map(i => i.id),
        segmentIds: Array.from(new Set(items.flatMap(i => [i.elementAId, i.elementBId]))),
        sampleDescription: items[0]?.description,
        maxPenetrationMm: Math.max(0, ...items.map(i => Math.max(i.overlapMm[0], i.overlapMm[1], i.overlapMm[2]))),
      }))
      .sort((a, b) => b.hard - a.hard || b.total - a.total || a.key.localeCompare(b.key));
  };

  const baseRunKey = (id: string) => id.replace(/(_H\d+|_R\d+|_DROP_START|_DROP_END|_DOG_[SE]\d*)+$/g, '');

  return {
    byRun: aggregate(c => c.runKey),
    byLevelGrid: aggregate(c => c.levelGridKey),
    byZone: aggregate(c => c.zoneKey),
    byPhysicalConflict: aggregate(c => {
      const pair = [baseRunKey(c.elementAId), baseRunKey(c.elementBId)].sort();
      return `${c.storyIndex}:${c.pairKind}:${pair[0]}::${pair[1]}`;
    }),
  };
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
 * - Relocates clashing horizontal MEP runs strictly below beam soffits (never flattens gravity drainage!)
 * - Shifts vertical risers clear of beams, columns & shear walls
 * - Marks/reroutes REROUTE_REQUIRED beam/shear-wall crossings while keeping verified APPROVED IS 456 sleeves
 * - Reports residual hard clashes and clearance warnings for review.
 */
export function autoRerouteClashes(
  initialSegments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
  approvedSleeves: readonly BwicSleeveItem[] = [],
  clearanceBoxes: readonly Lod350ClearanceBox[] = [],
): { segments: readonly MepSegment3D[]; summary: BimAutoRerouteResult } {
  const initialClashes = detectBimClashes(initialSegments, structural, approvedSleeves, clearanceBoxes);
  const hardBefore = initialClashes.filter(c => c.severity === 'HARD').length;
  const clearBefore = initialClashes.filter(c => c.severity === 'CLEARANCE').length;

  const elevs = storyElevationMap(structural);
  const concrete = structural.structural3dModel.concreteElements;
  const beams = concrete.filter(c => c.memberType === 'BEAM');

  const working: MepSegment3D[] = initialSegments
    .filter(s => !s.id.includes('_DROP_') && s.kind !== 'CORE_SLEEVE')
    .map(s => ({ ...s }));

  const modifiedIds = new Set<string>();
  const reroutedLog: string[] = [];
  const originalEndpoints = new Map<string, { sz: number; ez: number }>();

  for (const s of working) {
    originalEndpoints.set(s.id, { sz: s.startMm[2], ez: s.endMm[2] });
  }

  const bMinX = structural.boundsMm.minX + 360;
  const bMaxX = structural.boundsMm.maxX - 360;
  const bMinY = structural.boundsMm.minY + 360;
  const bMaxY = structural.boundsMm.maxY - 360;
  const clampXY = (px: number, py: number): [number, number] => [
    Math.round(Math.max(bMinX, Math.min(bMaxX, px))),
    Math.round(Math.max(bMinY, Math.min(bMaxY, py))),
  ];

  // Phase A: Keep Vertical Risers Clear of ALL Beams, Columns & Shear Walls across all stories
  for (let i = 0; i < working.length; i++) {
    const seg = working[i]!;
    if (!isVerticalSegment(seg)) continue;

    let rx = seg.startMm[0];
    let ry = seg.startMm[1];
    const [halfW, , halfH] = segHalfExtents(seg);
    const pad = Math.max(halfW, halfH) + 60;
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
      const radii = [260, 520, 820, 1150, 1500, 1900, 2400];
      outer: for (const rad of radii) {
        for (let a = 0; a < 12; a++) {
          const ang = (a * Math.PI) / 6;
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
      reroutedLog.push(`Vertical riser ${seg.humanLabel || seg.tag} realigned into clear shaft zone.`);
    }
  }

  // Helper returning slope drop strictly preserving negative delta Z AND headroom >= minSafeZ
  const gravityEndZFor = (seg: MepSegment3D, sx: number, sy: number, ex: number, ey: number, startZ: number, minSafeZ: number): [number, number] => {
    if (!seg.isGravityDrainage && !(seg.slopeRatio && seg.endMm[2] < seg.startMm[2])) return [startZ, startZ];
    const dxy = Math.max(100, Math.hypot(ex - sx, ey - sy));
    const slope = seg.slopeRatio ?? 1 / 60;
    const desiredDrop = Math.max(8, Math.round(dxy * slope));
    const safeStart = Math.max(minSafeZ + desiredDrop, startZ);
    return [safeStart, Math.round(safeStart - desiredDrop)];
  };

  // Phase B: Multi-Pass Coordinate All Clashing Horizontal Runs (preserving gravity drainage slopes!)
  const workingSleeves: BwicSleeveItem[] = [...approvedSleeves];
  const approvedSet = new Set(
    workingSleeves.filter(s => s.status === 'APPROVED').map(s => `${s.sourceSegmentId}::${s.hostMemberId}`),
  );

  // Track approved mid-span sleeve positions per beam for adjacent-gap (>=150mm) verification
  const beamApprovedAlongMap = new Map<string, Array<{ alongMm: number; diaMm: number }>>();
  for (const s of workingSleeves) {
    if (s.status !== 'APPROVED') continue;
    const beam = beams.find(b => b.id === s.hostMemberId);
    if (!beam) continue;
    const along = (beam.maxMm[0] - beam.minMm[0]) >= (beam.maxMm[1] - beam.minMm[1]) ? s.centerMm[0] : s.centerMm[1];
    const list = beamApprovedAlongMap.get(beam.id) ?? [];
    list.push({ alongMm: along, diaMm: s.diameterMm });
    beamApprovedAlongMap.set(beam.id, list);
  }

  const extraDoglegs: MepSegment3D[] = [];
  const stories = Array.from(new Set(working.map(s => s.storyIndex))).sort((a, b) => a - b);

  for (const sIdx of stories) {
    const storyConcrete = concrete.filter(el => el.storyIndex === sIdx || el.memberType === 'FOOTING');
    const storyConcObj = {
      ...structural,
      structural3dModel: { ...structural.structural3dModel, concreteElements: storyConcrete },
    } as StructuralEvaluationResult;
    const storyBeams = beams.filter(b => b.storyIndex === sIdx);
    const storyConc = storyConcrete.filter(
      el => el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SLAB' || el.memberType === 'SHEAR_WALL',
    );
    const storyConcBoxes = storyConc.map(el => ({ el, box: concreteToBox(el) }));
    const accessZones = clearanceBoxes.filter(zone => zone.storyIndex === sIdx)
      .map(zone => ({ zone, box: {
        minX: zone.minMm[0], minY: zone.minMm[1], minZ: zone.minMm[2],
        maxX: zone.maxMm[0], maxY: zone.maxMm[1], maxZ: zone.maxMm[2],
      } }));
    const storyIndices: number[] = [];
    for (let i = 0; i < working.length; i++) {
      if (working[i]!.storyIndex === sIdx) storyIndices.push(i);
    }

    for (let pass = 0; pass < 8; pass++) {
      const storyWorking = storyIndices.map(i => working[i]!);
      const storySleeves = workingSleeves.filter(s => s.storyIndex === sIdx);
      const curClashes = detectBimClashes(storyWorking, storyConcObj, storySleeves, clearanceBoxes);
      const hardClashes = curClashes.filter(c => c.severity === 'HARD');
      if (curClashes.length === 0) break;

      let anyFixedThisPass = false;
      const movedThisPass = new Set<number>();

      for (const c of hardClashes.length ? hardClashes : curClashes) {
        const idxA = storyIndices.find(idx => working[idx]!.id === c.elementAId) ?? -1;
        const idxB = storyIndices.find(idx => working[idx]!.id === c.elementBId) ?? -1;
        const candidateTargets = [idxA, idxB]
          .filter(idx => idx >= 0 && !movedThisPass.has(idx))
          .sort((i1, i2) => (working[i2]!.plenumTier ?? 5) - (working[i1]!.plenumTier ?? 5));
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
          const isGravity = Boolean(seg.isGravityDrainage || (seg.slopeRatio && seg.endMm[2] < seg.startMm[2]));
          // A clearance-only adjustment must never consume a gravity fall.
          if (isGravity && c.severity === 'CLEARANCE') continue;
          const minSafeCenterZ = st.baseMm + 2400 + Math.ceil(halfH) + 2;
          const maxSafeCenterZ = st.topMm - st.slabThickMm - Math.ceil(halfH) - 22;

          const peerExtents = storyIndices
            .filter(pIdx => {
              if (pIdx === targetIdx) return false;
              const p = working[pIdx]!;
              return p.discipline !== seg.discipline || (p.kind === 'ELEC_ELV_CONDUIT') !== (seg.kind === 'ELEC_ELV_CONDUIT');
            })
            .map(pIdx => {
              const p = working[pIdx]!;
              const [px, , pz] = segHalfExtents(p);
              return {
                p, px, pz, required: classifyMepPair(seg, p).requiredClearMm,
                lowX: Math.min(p.startMm[0], p.endMm[0]) - px,
                highX: Math.max(p.startMm[0], p.endMm[0]) + px,
                lowY: Math.min(p.startMm[1], p.endMm[1]) - px,
                highY: Math.max(p.startMm[1], p.endMm[1]) + px,
                lowZ: Math.min(p.startMm[2], p.endMm[2]) - pz,
                highZ: Math.max(p.startMm[2], p.endMm[2]) + pz,
              };
            });

          let sx = seg.startMm[0];
          let sy = seg.startMm[1];
          let ex = seg.endMm[0];
          let ey = seg.endMm[1];
          const initSz = Math.min(maxSafeCenterZ, Math.max(minSafeCenterZ, seg.startMm[2]));
          let [sz, ez] = gravityEndZFor(seg, sx, sy, ex, ey, initSz, minSafeCenterZ);

          // Push endpoints clear if they sit directly inside a structural column or shear wall
          const wasAlongX = Math.abs(sy - ey) <= 2;
          const wasAlongY = Math.abs(sx - ex) <= 2;
          const colWalls = storyConc.filter(el => el.memberType === 'COLUMN' || el.memberType === 'SHEAR_WALL');
          const startInColWall = colWalls.some(el => segmentIntersectsBox([sx, sy, sz], [sx, sy, sz], concreteToBox(el), halfW, halfH).hit);
          const endInColWall = colWalls.some(el => segmentIntersectsBox([ex, ey, ez], [ex, ey, ez], concreteToBox(el), halfW, halfH).hit);
          for (const conc of colWalls) {
            const box = concreteToBox(conc);
            [sx, sy] = pushPointOutsideBoxXY(sx, sy, box, halfW + 65);
            [ex, ey] = pushPointOutsideBoxXY(ex, ey, box, halfW + 65);
          }
          // Preserve orthogonal alignment when pushing an axis-aligned segment's endpoint clear of a column
          if (wasAlongX && Math.abs(sy - ey) > 2) {
            if (Math.abs(sy - seg.startMm[1]) > Math.abs(ey - seg.endMm[1])) ey = sy;
            else sy = ey;
          } else if (wasAlongY && Math.abs(sx - ex) > 2) {
            if (Math.abs(sx - seg.startMm[0]) > Math.abs(ex - seg.endMm[0])) ex = sx;
            else sx = ex;
          }
          const origSx = sx;
          const origSy = sy;
          const origEx = ex;
          const origEy = ey;

          const isClearCandidate = (
            cx1: number,
            cy1: number,
            cx2: number,
            cy2: number,
            cz1: number,
            cz2: number,
            strictClearances: boolean,
            allowApprovedSleeveBeamId?: string,
          ): boolean => {
            if (Math.min(cz1, cz2) < minSafeCenterZ || Math.max(cz1, cz2) > maxSafeCenterZ) return false;
            const minX = Math.min(cx1, cx2) - halfW;
            const maxX = Math.max(cx1, cx2) + halfW;
            const minY = Math.min(cy1, cy2) - halfW;
            const maxY = Math.max(cy1, cy2) + halfW;
            for (const { el, box } of storyConcBoxes) {
              if (maxX < box.minX || minX > box.maxX || maxY < box.minY || minY > box.maxY) continue;
              if (el.memberType === 'BEAM' && (el.id === allowApprovedSleeveBeamId ||
                  (approvedSet.size && approvedSet.has(`${seg.id}::${el.id}`)))) continue;
              if (segmentIntersectsBox([cx1, cy1, cz1], [cx2, cy2, cz2], box, halfW, halfH).hit) return false;
            }
            if (strictClearances) {
              for (const { zone, box } of accessZones) {
                if (zone.hostId === seg.id || zone.discipline === seg.discipline) continue;
                if (maxX < box.minX || minX > box.maxX || maxY < box.minY || minY > box.maxY) continue;
                if (segmentIntersectsBox([cx1, cy1, cz1], [cx2, cy2, cz2], box, halfW, halfH).hit) return false;
              }
            }
            const minZ = Math.min(cz1, cz2) - halfH;
            const maxZ = Math.max(cz1, cz2) + halfH;
            for (const { p, px, pz, required, lowX, highX, lowY, highY, lowZ, highZ } of peerExtents) {
              // Use each pair's clearance, including HV/ELV in other flats.
              // A last resort hard-clash move remains subject to final checks.
              const minPeerClearMm = strictClearances ? required : 6;
              if (lowX - maxX >= minPeerClearMm || minX - highX >= minPeerClearMm ||
                  lowY - maxY >= minPeerClearMm || minY - highY >= minPeerClearMm ||
                  lowZ - maxZ >= minPeerClearMm || minZ - highZ >= minPeerClearMm) continue;
              const { c1, c2 } = closestSegmentPoints([cx1, cy1, cz1], [cx2, cy2, cz2], p.startMm, p.endMm);
              const xyc = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]) - (halfW + px);
              const zc = Math.abs(c1[2] - c2[2]) - (halfH + pz);
              if (Math.max(xyc, zc) < minPeerClearMm) return false;
            }
            return true;
          };

          // Strictly axis-aligned orthogonal lateral shift vectors (no off-axis diagonals!)
          const orthoShiftVectors: Array<[number, number]> = [
            [0, 0],
            [180, 0], [-180, 0], [0, 180], [0, -180],
            [280, 0], [-280, 0], [0, 280], [0, -280],
            [560, 0], [-560, 0], [0, 560], [0, -560],
            [920, 0], [-920, 0], [0, 920], [0, -920],
            [1400, 0], [-1400, 0], [0, 1400], [0, -1400],
          ];

          const zSet = new Set<number>();
          const zLo = Math.round(isGravity ? minSafeCenterZ + 12 : minSafeCenterZ);
          const zHi = Math.round(maxSafeCenterZ);
          const curMidZ = Math.round((seg.startMm[2] + seg.endMm[2]) * 0.5);
          if (curMidZ >= zLo && curMidZ <= zHi) zSet.add(curMidZ);
          for (const d of [-35, 35, -70, 70, -110, 110]) {
            const zv = curMidZ + d;
            if (zv >= zLo && zv <= zHi) zSet.add(zv);
          }
          for (const bm of storyBeams) {
            const dropZ = Math.round(bm.minMm[2] - halfH - 22);
            if (dropZ >= zLo && dropZ <= zHi) zSet.add(dropZ);
          }
          const zSpan = Math.max(1, zHi - zLo);
          for (let step = 0; step <= 8; step++) {
            zSet.add(Math.round(zHi - (zSpan * step) / 8));
          }
          // Prefer elevations close to the segment's natural plenum tier before jumping across tiers
          const zCands = Array.from(zSet).sort((a, b) => Math.abs(a - curMidZ) - Math.abs(b - curMidZ));

          const startAtStructuralOrBoundary =
            startInColWall ||
            origSx < bMinX - 20 || origSx > bMaxX + 20 || origSy < bMinY - 20 || origSy > bMaxY + 20;
          const endAtStructuralOrBoundary =
            endInColWall ||
            origEx < bMinX - 20 || origEx > bMaxX + 20 || origEy < bMinY - 20 || origEy > bMaxY + 20;

          let found = false;
          let usedLatShift = false;
          // Check the same sloped elbow geometry that will be emitted below.
          const elbowFall = (run: number) => isGravity && run >= 15
            ? Math.max(6, Math.ceil(run * (seg.slopeRatio ?? 1 / 60))) : 0;
          for (const strict of c.severity === 'HARD' ? [true, false] : [true]) {
            if (found) break;
            for (const [ox, oy] of orthoShiftVectors) {
              if (found) break;
              const isHorizX = Math.abs(origEx - origSx) >= Math.abs(origEy - origSy);
              // Only shift perpendicular to segment axis so connecting dogleg stubs remain orthogonal
              if (ox !== 0 && isHorizX) continue;
              if (oy !== 0 && !isHorizX) continue;
              const [tx1, ty1] = ox === 0 && oy === 0 ? [sx, sy] : clampXY(sx + ox, sy + oy);
              const [tx2, ty2] = ox === 0 && oy === 0 ? [ex, ey] : clampXY(ex + ox, ey + oy);
              for (const candSz of zCands) {
                const [adjSz, candEz] = gravityEndZFor(seg, tx1, ty1, tx2, ty2, candSz, minSafeCenterZ);
                if (isClearCandidate(tx1, ty1, tx2, ty2, adjSz, candEz, strict)) {
                  if (ox !== 0 || oy !== 0) {
                    const fallS = elbowFall(Math.hypot(tx1 - origSx, ty1 - origSy));
                    const fallE = elbowFall(Math.hypot(origEx - tx2, origEy - ty2));
                    const startJumperOk = startAtStructuralOrBoundary || isClearCandidate(origSx, origSy, tx1, ty1, adjSz + fallS, adjSz, strict);
                    const endJumperOk = endAtStructuralOrBoundary || isClearCandidate(tx2, ty2, origEx, origEy, candEz, candEz - fallE, strict);
                    if (!startJumperOk || !endJumperOk) continue;
                    usedLatShift = !startAtStructuralOrBoundary || !endAtStructuralOrBoundary;
                  }
                  sx = tx1;
                  sy = ty1;
                  ex = tx2;
                  ey = ty2;
                  sz = adjSz;
                  ez = candEz;
                  found = true;
                  break;
                }
              }
            }
          }

          // Strategy 2 (IS 456 Neutral-Axis Sleeve Alignment for Deep Girders):
          if (!found && c.pairKind === 'MEP_VS_BEAM') {
            const hitBeam = storyBeams.find(b => b.id === c.elementBId);
            if (hitBeam) {
              const bmBox = concreteToBox(hitBeam);
              const beamDepth = Math.max(300, hitBeam.maxMm[2] - hitBeam.minMm[2]);
              const serviceSize = Math.max(seg.diameterMm || seg.widthMm, seg.heightMm);
              const insulPad = seg.insulated ? 30 : 20;
              const sleeveDia = Math.max(80, Math.round(serviceSize + insulPad));
              const maxAllowedDia = Math.floor(beamDepth * 0.28);
              const alongX = hitBeam.maxMm[0] - hitBeam.minMm[0] >= hitBeam.maxMm[1] - hitBeam.minMm[1];
              const spanLo = alongX ? hitBeam.minMm[0] : hitBeam.minMm[1];
              const spanHi = alongX ? hitBeam.maxMm[0] : hitBeam.maxMm[1];
              const margin2d = beamDepth * 2.05;
              if (sleeveDia <= maxAllowedDia && spanHi - spanLo >= 2 * margin2d + 200) {
                const neutralZ = Math.round((hitBeam.minMm[2] + hitBeam.maxMm[2]) * 0.5);
                if (neutralZ - halfH >= st.baseMm + 2400 && neutralZ + halfH <= st.topMm - st.slabThickMm) {
                  const beamMidAlong = Math.round((spanLo + spanHi) * 0.5);
                  const prevAlongs = beamApprovedAlongMap.get(hitBeam.id) ?? [];
                  const candAlongs = [beamMidAlong, Math.round(spanLo + margin2d + 80), Math.round(spanHi - margin2d - 80)];
                  for (const targetAlong of candAlongs) {
                    if (found) break;
                    if (targetAlong < spanLo + margin2d || targetAlong > spanHi - margin2d) continue;
                    const gapOk = prevAlongs.every(p => Math.abs(targetAlong - p.alongMm) - (p.diaMm + sleeveDia) * 0.5 >= 150);
                    if (!gapOk) continue;
                    const crossAlong = alongX ? (sx + ex) * 0.5 : (sy + ey) * 0.5;
                    const shiftDelta = targetAlong - crossAlong;
                    const [tx1, ty1] = alongX ? [Math.round(sx + shiftDelta), sy] : [sx, Math.round(sy + shiftDelta)];
                    const [tx2, ty2] = alongX ? [Math.round(ex + shiftDelta), ey] : [ex, Math.round(ey + shiftDelta)];
                    const [adjSz, candEz] = gravityEndZFor(seg, tx1, ty1, tx2, ty2, neutralZ, minSafeCenterZ);
                    const midCrossingZ = Math.round((adjSz + candEz) * 0.5);
                    const hitChk = segmentIntersectsBox([tx1, ty1, adjSz], [tx2, ty2, candEz], bmBox, halfW, halfH);
                    if (
                      Math.abs(midCrossingZ - neutralZ) <= Math.round(beamDepth * 0.1) &&
                      isClearCandidate(tx1, ty1, tx2, ty2, adjSz, candEz, false, hitBeam.id) &&
                      hitChk.hit
                    ) {
                      const perpOffset = alongX
                        ? Math.hypot(ty1 - origSy, ty2 - origEy)
                        : Math.hypot(tx1 - origSx, tx2 - origEx);
                      if (perpOffset > 5) {
                        usedLatShift = true;
                      }
                      sx = tx1;
                      sy = ty1;
                      ex = tx2;
                      ey = ty2;
                      sz = adjSz;
                      ez = candEz;
                      approvedSet.add(`${seg.id}::${hitBeam.id}`);
                      prevAlongs.push({ alongMm: targetAlong, diaMm: sleeveDia });
                      beamApprovedAlongMap.set(hitBeam.id, prevAlongs);
                      workingSleeves.push({
                        sleeveId: `BWIC-RT-${workingSleeves.length + 1}`,
                        globalId: seg.id,
                        storyIndex: seg.storyIndex,
                        storyName: seg.storyName,
                        hostMemberId: hitBeam.id,
                        hostMemberType: 'BEAM',
                        sourceSegmentId: seg.id,
                        discipline: seg.discipline,
                        systemName: seg.systemName,
                        installationMethod: 'CAST_IN_ONLY',
                        diameterMm: sleeveDia,
                        hostBeamDepthMm: beamDepth,
                        maxAllowedDepthRatio: 0.28,
                        actualDepthRatio: Math.round((sleeveDia / beamDepth) * 1000) / 1000,
                        openingMm: `Ø${sleeveDia} mm Cast-In`,
                        centerMm: hitChk.center,
                        minMm: [hitChk.center[0] - 50, hitChk.center[1] - 50, hitChk.center[2] - 50],
                        maxMm: [hitChk.center[0] + 50, hitChk.center[1] + 50, hitChk.center[2] + 50],
                        neutralAxisOffsetMm: midCrossingZ - neutralZ,
                        inCompressionFace: false,
                        clearGapToAdjacentMm: 999,
                        distanceFromSupportMm: Math.round(margin2d),
                        minRequiredMm: Math.round(beamDepth * 2.0),
                        status: 'APPROVED',
                        note: 'Strategy 2 IS 456 neutral-axis sleeve aligned.',
                      });
                      found = true;
                    }
                  }
                }
              }
            }
          }

          if (found) {
            modifiedIds.add(seg.id);
            movedThisPass.add(targetIdx);
            anyFixedThisPass = true;
            resolvedCurrent = true;
            const pushDogleg = (dog: MepSegment3D) => {
              working.push(dog);
              storyIndices.push(working.length - 1);
            };
            if (usedLatShift) {
              const needDogS = !startAtStructuralOrBoundary && Math.hypot(sx - origSx, sy - origSy) >= 15;
              const needDogE = !endAtStructuralOrBoundary && Math.hypot(origEx - ex, origEy - ey) >= 15;
              if (isGravity) {
                const dogDropS = elbowFall(Math.hypot(sx - origSx, sy - origSy));
                const dogDropE = elbowFall(Math.hypot(origEx - ex, origEy - ey));
                if (needDogS && dogDropS >= 6) {
                  pushDogleg({
                    ...seg,
                    id: `${seg.id}_DOG_S`,
                    tag: `${seg.tag}-D1`,
                    startMm: [Math.round(origSx), Math.round(origSy), Math.round(sz + dogDropS)],
                    endMm: [Math.round(sx), Math.round(sy), Math.round(sz)],
                    isGravityDrainage: true,
                    slopeRatio: seg.slopeRatio ?? 1 / 60,
                    rerouted: true,
                    rerouteReason: 'Sloped orthogonal gravity elbow preserving continuous fall',
                  });
                }
                if (needDogE && dogDropE >= 6) {
                  pushDogleg({
                    ...seg,
                    id: `${seg.id}_DOG_E`,
                    tag: `${seg.tag}-D2`,
                    startMm: [Math.round(ex), Math.round(ey), Math.round(ez)],
                    endMm: [Math.round(origEx), Math.round(origEy), Math.round(ez - dogDropE)],
                    isGravityDrainage: true,
                    slopeRatio: seg.slopeRatio ?? 1 / 60,
                    rerouted: true,
                    rerouteReason: 'Sloped orthogonal gravity elbow preserving continuous fall',
                  });
                }
              } else {
                if (needDogS) {
                  pushDogleg({
                    ...seg,
                    id: `${seg.id}_DOG_S`,
                    tag: `${seg.tag}-D1`,
                    startMm: [Math.round(origSx), Math.round(origSy), Math.round(sz)],
                    endMm: [Math.round(sx), Math.round(sy), Math.round(sz)],
                    isGravityDrainage: false,
                    slopeRatio: undefined,
                    rerouted: true,
                    rerouteReason: 'Orthogonal elbow jumper preserving continuous route',
                  });
                }
                if (needDogE) {
                  pushDogleg({
                    ...seg,
                    id: `${seg.id}_DOG_E`,
                    tag: `${seg.tag}-D2`,
                    startMm: [Math.round(ex), Math.round(ey), Math.round(ez)],
                    endMm: [Math.round(origEx), Math.round(origEy), Math.round(ez)],
                    isGravityDrainage: false,
                    slopeRatio: undefined,
                    rerouted: true,
                    rerouteReason: 'Orthogonal elbow jumper preserving continuous route',
                  });
                }
              }
            }
            working[targetIdx] = {
              ...seg,
              startMm: [Math.round(sx), Math.round(sy), Math.round(sz)],
              endMm: [Math.round(ex), Math.round(ey), Math.round(ez)],
              rerouted: true,
              rerouteReason: `Rerouted below soffit around ${c.pairKind} (${c.code})`,
              clearanceToSlabMm: Math.round(Math.min(sz, ez) - halfH - st.baseMm),
            };
            reroutedLog.push(`${seg.humanLabel || seg.tag} coordinated to Z=${sz}..${ez}mm (clear headroom ${Math.round(Math.min(sz, ez) - halfH - st.baseMm)}mm).`);
          }
        }
      }

      if (!anyFixedThisPass) break;
    }
  }

  // Insert clean vertical 90-deg riser drop/rise stubs where non-gravity horizontal run dropped vertically
  const addedStubs: MepSegment3D[] = [];
  // Where two originally connected runs moved vertically, bridge the actual
  // two elevations once. Restoring both to the old elevation can introduce a
  // doubled-back stub through the very obstruction we routed around.
  const nodeKey = (seg: MepSegment3D, point: BimPoint3D) =>
    JSON.stringify([seg.kind, seg.systemName, seg.unitId, point]);
  const inputs = new Map<string, MepSegment3D | null>();
  const outputs = new Map<string, MepSegment3D | null>();
  for (const seg of initialSegments) {
    const input = nodeKey(seg, seg.startMm);
    const output = nodeKey(seg, seg.endMm);
    inputs.set(input, inputs.has(input) ? null : seg);
    outputs.set(output, outputs.has(output) ? null : seg);
  }
  // A clearance offset can move one side of a previously shared elbow.
  // Only rejoin unbranched segments. Never bridge a gap with a logical port.
  const index = new Map(working.map((seg, i) => [seg.id, i]));
  // The outer end of a lateral bend owns the original joint. Placing
  // a drop on its inner end would create a tee with a dangling branch.
  const terminalId = (id: string, side: 'S' | 'E') => {
    const bend = id + '_DOG_' + side;
    return index.has(bend) ? bend : id;
  };
  const sleeved = new Set(workingSleeves.filter(s => s.status === 'APPROVED').map(s => s.sourceSegmentId));
  const edits = new Map<number, MepSegment3D>();
  const pairs: [number, number][] = [];
  const endpoints = new Map<string, number>();
  for (const segment of initialSegments) {
    for (const p of [segment.startMm, segment.endMm]) {
      endpoints.set(p.join(','), (endpoints.get(p.join(',')) ?? 0) + 1);
    }
  }
  const at = (id: string) => {
    const i = index.get(id);
    return i === undefined ? undefined : edits.get(i) ?? working[i];
  };
  const update = (seg: MepSegment3D, startMm: BimPoint3D, endMm: BimPoint3D) => {
    if (sleeved.has(seg.id) || isVerticalSegment(seg) || !index.has(seg.id)) return;
    const st = elevs.get(seg.storyIndex);
    if (!st) return;
    const halfH = segHalfExtents(seg)[2];
    const clearance = Math.min(startMm[2], endMm[2]) - halfH - st.baseMm;
    if (clearance < 2400 || Math.max(startMm[2], endMm[2]) + halfH > st.topMm - st.slabThickMm) return;
    edits.set(index.get(seg.id)!, { ...seg, startMm, endMm, rerouted: true,
      clearanceToSlabMm: Math.round(clearance), rerouteReason: 'Rejoin the original elbow after a clearance offset' });
  };
  for (const [key, src] of outputs) {
    const dst = inputs.get(key);
    if (!src || !dst || src.storyIndex !== dst.storyIndex || src === dst) continue;
    const a = at(terminalId(src.id, 'E')), b = at(terminalId(dst.id, 'S'));
    if (!a || !b || isVerticalSegment(a) || isVerticalSegment(b) ||
        a.widthMm !== b.widthMm || a.heightMm !== b.heightMm || a.diameterMm !== b.diameterMm) continue;
    const [x, y, z] = a.endMm;
    const [u, v, w] = b.startMm;
    const gap = Math.hypot(x - u, y - v);
    if (a.isGravityDrainage || b.isGravityDrainage || a.kind === 'SWR_BRANCH' || a.kind === 'HVAC_CONDENSATE') {
      if (gap || z === w || !a.slopeRatio || !b.slopeRatio) continue;
      // Move only the end with enough excess fall. Do not flatten a drain.
      const fall = (s: MepSegment3D) => Math.max(1, Math.ceil((s.slopeRatio ?? 0) *
        Math.hypot(s.startMm[0] - s.endMm[0], s.startMm[1] - s.endMm[1])));
      if (z > w) update(b, a.endMm, b.endMm);
      else if (a.startMm[2] - w >= fall(a)) update(a, a.startMm, b.startMm);
      else if (z - b.endMm[2] >= fall(b)) update(b, a.endMm, b.endMm);
      else if (a.id === src.id && a.kind === 'SWR_BRANCH' &&
          terminalId(src.id, 'S') === src.id && endpoints.get(src.startMm.join(',')) === 1 &&
          w - z <= a.heightMm && a.startMm[2] - z >= fall(a)) {
        // Free branch inlet only. Translate both ends together to keep
        // the full fall. A connected upstream run cannot move with it.
        update(a, [a.startMm[0], a.startMm[1], a.startMm[2] + w - z], b.startMm);
      }
      continue;
    }
    if (!gap && z !== w && b.id === dst.id && terminalId(dst.id, 'E') === dst.id &&
        endpoints.get(dst.endMm.join(',')) === 1 && dst.startMm[2] === z && dst.endMm[2] === z &&
        b.endMm[2] === w && b.endMm[0] === dst.endMm[0] && b.endMm[1] === dst.endMm[1]) {
      // Try the original level of a terminal run before adding two risers.
      update(b, a.endMm, dst.endMm);
    }
    if (!gap || gap > Math.max(a.widthMm, a.diameterMm ?? 0)) continue;
    // Follow the original straight axis, without reversing or adding a diagonal.
    const along = (p: BimPoint3D, q: BimPoint3D, tx: number, ty: number) =>
      (p[0] === q[0] && tx === p[0] && (ty - p[1]) * (q[1] - p[1]) > 0) ||
      (p[1] === q[1] && ty === p[1] && (tx - p[0]) * (q[0] - p[0]) > 0);
    if (along(a.startMm, a.endMm, u, v)) update(a, a.startMm, [u, v, z]);
    else if (along(b.endMm, b.startMm, x, y)) update(b, [x, y, w], b.endMm);
    else if (b.id !== dst.id && z === w && !sleeved.has(dst.id)) {
      // A trimmed corner can displace a whole return leg. Slide that
      // leg and trim its parent together, or keep both unchanged.
      const parent = at(dst.id);
      const tx = b.endMm[0] + x - u, ty = b.endMm[1] + y - v;
      if (!parent || b.endMm.some((p, j) => parent.startMm[j] !== p) ||
          !along(parent.endMm, parent.startMm, tx, ty)) continue;
      const joint: BimPoint3D = [tx, ty, b.endMm[2]];
      const i = index.get(b.id)!, j = index.get(dst.id)!;
      if (edits.has(i) || edits.has(j)) continue;
      update(b, a.endMm, joint);
      update(parent, joint, parent.endMm);
      if (edits.has(i) && edits.has(j)) pairs.push([i, j]);
      else { edits.delete(i); edits.delete(j); }
    }
  }
  // Recheck after any rollback. A restored segment can obstruct another edit.
  while (edits.size) {
    const trial = working.map((seg, i) => edits.get(i) ?? seg);
    const conflicts = detectBimClashes(trial, structural, workingSleeves, clearanceBoxes);
    const blocked = new Set(conflicts.flatMap(c => [c.elementAId, c.elementBId]));
    const proposed = edits.size;
    for (const [i, seg] of edits) if (blocked.has(seg.id)) edits.delete(i);
    for (const [i, j] of pairs) {
      if (!edits.has(i) || !edits.has(j)) { edits.delete(i); edits.delete(j); }
    }
    if (proposed !== edits.size) continue;
    for (const [i, seg] of edits) {
      working[i] = seg;
      modifiedIds.add(seg.id);
    }
    break;
  }
  const moved = new Map(working.map(seg => [seg.id, seg]));
  const joinAtEnd = new Map<string, number>();
  const joinedStarts = new Set<string>();
  for (const [key, src] of outputs) {
    const dst = inputs.get(key);
    if (!src || !dst || src === dst || src.storyIndex !== dst.storyIndex ||
        src.isGravityDrainage || dst.isGravityDrainage || src.kind === 'SWR_BRANCH' || src.kind === 'HVAC_CONDENSATE') continue;
    const from = moved.get(terminalId(src.id, 'E'));
    const to = moved.get(terminalId(dst.id, 'S'));
    if (!from || !to || isVerticalSegment(from) || isVerticalSegment(to) ||
        from.widthMm !== to.widthMm || from.heightMm !== to.heightMm || from.diameterMm !== to.diameterMm ||
        from.endMm[0] !== to.startMm[0] || from.endMm[1] !== to.startMm[1]) continue;
    joinAtEnd.set(from.id, to.startMm[2]);
    joinedStarts.add(to.id);
  }
  for (const seg of initialSegments) {
    const start = terminalId(seg.id, 'S');
    const end = terminalId(seg.id, 'E');
    const orig = originalEndpoints.get(seg.id);
    if (!orig) continue;
    if (start !== seg.id) {
      joinedStarts.add(seg.id);
      originalEndpoints.set(start, { sz: orig.sz, ez: moved.get(start)!.endMm[2] });
    }
    if (end !== seg.id) {
      joinAtEnd.set(seg.id, moved.get(end)!.startMm[2]);
      originalEndpoints.set(end, { sz: moved.get(end)!.startMm[2], ez: orig.ez });
    }
  }
  for (const seg of working) {
    if (isVerticalSegment(seg)) continue;
    if (seg.isGravityDrainage || seg.kind === 'SWR_BRANCH' || seg.kind === 'HVAC_CONDENSATE') continue;
    const orig = originalEndpoints.get(seg.id);
    if (!orig) continue;
    const [halfW, , halfH] = segHalfExtents(seg);
    const storyConc = concrete.filter(
      el => el.storyIndex === seg.storyIndex && (el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SLAB' || el.memberType === 'SHEAR_WALL'),
    );
    const storyPeers = working.filter(
      w =>
        w.id !== seg.id &&
        w.storyIndex === seg.storyIndex &&
        (w.discipline !== seg.discipline || (w.kind === 'ELEC_ELV_CONDUIT') !== (seg.kind === 'ELEC_ELV_CONDUIT')),
    );
    const stubClearOfPeers = (a: BimPoint3D, b: BimPoint3D) =>
      !storyPeers.some(p => {
        const [px, , pz] = segHalfExtents(p);
        const { c1, c2 } = closestSegmentPoints(a, b, p.startMm, p.endMm);
        const xyc = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]) - (halfW + px);
        const zc = Math.abs(c1[2] - c2[2]) - (halfH + pz);
        return xyc < 20 && zc < 20;
      });
    if (!joinedStarts.has(seg.id) && Math.abs(seg.startMm[2] - orig.sz) >= 25) {
      const a: BimPoint3D = [seg.startMm[0], seg.startMm[1], orig.sz];
      const b: BimPoint3D = [seg.startMm[0], seg.startMm[1], seg.startMm[2]];
      if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit) && stubClearOfPeers(a, b)) {
        addedStubs.push({
          id: `${seg.id}_DROP_START`,
          tag: `${seg.tag}-R1`,
          humanLabel: `${seg.storyName} · Riser Stub ${seg.tag}`,
          discipline: seg.discipline,
          unitId: seg.unitId,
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
    const targetZ = joinAtEnd.get(seg.id) ?? orig.ez;
    if (Math.abs(seg.endMm[2] - targetZ) >= (joinAtEnd.has(seg.id) ? 1 : 25)) {
      const a: BimPoint3D = [seg.endMm[0], seg.endMm[1], seg.endMm[2]];
      const b: BimPoint3D = [seg.endMm[0], seg.endMm[1], targetZ];
      if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit) && stubClearOfPeers(a, b)) {
        addedStubs.push({
          id: `${seg.id}_DROP_END`,
          tag: `${seg.tag}-R2`,
          humanLabel: `${seg.storyName} · Riser Stub ${seg.tag}`,
          discipline: seg.discipline,
          unitId: seg.unitId,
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

  let finalSegments: MepSegment3D[] = [...working, ...extraDoglegs, ...addedStubs];
  // If a return bend retraces its incoming pipe, terminate the incoming
  // run at the actual new corner. Move any drop to that same corner.
  // Only remove an offset created here, never a source segment.
  const sourceIds = new Set(initialSegments.map(s => s.id));
  const samePoint = (p: BimPoint3D, q: BimPoint3D) => p.every((v, j) => v === q[j]);
  for (const [key, src] of outputs) {
    const dst = inputs.get(key);
    if (!src || !dst || src === dst || src.storyIndex !== dst.storyIndex ||
        src.isGravityDrainage || dst.isGravityDrainage || src.kind === 'SWR_BRANCH' ||
        src.kind === 'HVAC_CONDENSATE' || sleeved.has(src.id) || terminalId(src.id, 'E') !== src.id) continue;
    const dog = moved.get(terminalId(dst.id, 'S'));
    const parent = moved.get(dst.id), incoming = moved.get(src.id);
    if (!dog || !parent || !incoming || sourceIds.has(dog.id) || sleeved.has(dog.id) ||
        !samePoint(dog.endMm, parent.startMm) || dog.startMm[2] !== dog.endMm[2] ||
        incoming.startMm[2] !== incoming.endMm[2] || incoming.widthMm !== dog.widthMm ||
        incoming.heightMm !== dog.heightMm || incoming.diameterMm !== dog.diameterMm) continue;
    const [x, y] = dog.endMm;
    const [ax, ay] = incoming.startMm, [bx, by, z] = incoming.endMm;
    if (!((ax === bx && x === ax && (y - ay) * (y - by) < 0) ||
          (ay === by && y === ay && (x - ax) * (x - bx) < 0))) continue;
    const drop = addedStubs.find(s => s.id === src.id + '_DROP_END');
    if (!samePoint(incoming.endMm, drop?.startMm ?? dog.startMm) ||
        (drop && !samePoint(drop.endMm, dog.startMm))) continue;
    const joint: BimPoint3D = [x, y, z];
    const trial = finalSegments.filter(s => s.id !== dog.id).map(s => {
      if (s.id === incoming.id) return { ...s, endMm: joint, rerouted: true, rerouteReason: 'Trim return to new bend' };
      if (s.id === drop?.id) return { ...s, startMm: joint, endMm: dog.endMm };
      return s;
    });
    const changed = new Set([src.id, drop?.id]);
    const conflicts = detectBimClashes(trial.filter(s => s.storyIndex === src.storyIndex),
      structural, workingSleeves, clearanceBoxes);
    if (conflicts.some(c => changed.has(c.elementAId) || changed.has(c.elementBId))) continue;
    finalSegments = trial;
    modifiedIds.add(src.id);
  }
  const afterClashes = detectBimClashes(finalSegments, structural, workingSleeves, clearanceBoxes);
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
      sleevesAddedCount: workingSleeves.filter(s => s.status === 'APPROVED').length,
      minClearHeadroomMm,
      reroutedLog: reroutedLog.slice(0, 25),
    },
  };
}
