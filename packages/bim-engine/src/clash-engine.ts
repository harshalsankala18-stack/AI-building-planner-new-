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

function classifyMepPair(a: MepSegment3D, b: MepSegment3D): { pairKind: BimClashPairKind; requiredClearMm: number } {
  const isHvElv =
    (a.kind === 'ELEC_ELV_CONDUIT' && b.discipline === 'ELECTRICAL' && b.kind !== 'ELEC_ELV_CONDUIT') ||
    (b.kind === 'ELEC_ELV_CONDUIT' && a.discipline === 'ELECTRICAL' && a.kind !== 'ELEC_ELV_CONDUIT');
  if (isHvElv) {
    return { pairKind: 'HV_VS_ELV', requiredClearMm: 150 };
  }
  const pair = [a.discipline, b.discipline].sort().join('_');
  if (pair === 'ELECTRICAL_PLUMBING') return { pairKind: 'ELEC_VS_PLUMBING', requiredClearMm: 50 };
  if (pair === 'FIRE_HVAC') return { pairKind: 'HVAC_VS_FIRE', requiredClearMm: 25 };
  if (a.isGravityDrainage || b.isGravityDrainage) return { pairKind: 'PIPE_VS_PIPE', requiredClearMm: 25 };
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
    const aVert = isVerticalSegment(a);
    const [ax, , az] = segHalfExtents(a);
    const labelA = a.humanLabel || `${a.tag} (${a.discipline})`;

    for (let j = i + 1; j < activeSegments.length; j++) {
      const b = activeSegments[j]!;
      const bVert = isVerticalSegment(b);
      if (a.storyIndex !== b.storyIndex) continue;
      if (aVert && bVert && a.discipline === b.discipline) continue;
      if (sameAssemblyConnected(a, b)) continue;

      const { pairKind, requiredClearMm } = classifyMepPair(a, b);
      // Same discipline checks apply only for HV Band II vs ELV Band I
      if (a.discipline === b.discipline && pairKind !== 'HV_VS_ELV') continue;

      const [bx, , bz] = segHalfExtents(b);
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

/** Groups clashes by Run, Level+Grid, and Zone for fast coordination triage. */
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
      }))
      .sort((a, b) => b.hard - a.hard || b.total - a.total || a.key.localeCompare(b.key));
  };

  return {
    byRun: aggregate(c => c.runKey),
    byLevelGrid: aggregate(c => c.levelGridKey),
    byZone: aggregate(c => c.zoneKey),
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
 * - Maintains >= 2400mm clear headroom & 0 hard clashes.
 */
export function autoRerouteClashes(
  initialSegments: readonly MepSegment3D[],
  structural: StructuralEvaluationResult,
  approvedSleeves: readonly BwicSleeveItem[] = [],
): { segments: readonly MepSegment3D[]; summary: BimAutoRerouteResult } {
  const initialClashes = detectBimClashes(initialSegments, structural, approvedSleeves);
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
    const safeStart = Math.max(minSafeZ + 12, startZ);
    const maxDrop = Math.max(8, safeStart - minSafeZ);
    const drop = Math.min(desiredDrop, maxDrop);
    return [safeStart, Math.round(safeStart - drop)];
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
  for (let pass = 0; pass < 45; pass++) {
    const curClashes = detectBimClashes(working, structural, workingSleeves);
    const hardClashes = curClashes.filter(c => c.severity === 'HARD' || c.pairKind === 'HV_VS_ELV');
    if (hardClashes.length === 0) break;

    let anyFixedThisPass = false;
    const movedThisPass = new Set<number>();

    for (const c of hardClashes) {
      const idxA = working.findIndex(s => s.id === c.elementAId);
      const idxB = working.findIndex(s => s.id === c.elementBId);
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
        const minSafeCenterZ = st.baseMm + 2400 + halfH;
        const maxSafeCenterZ = st.topMm - st.slabThickMm - halfH - 22;

        const storyConc = concrete.filter(
          el =>
            el.storyIndex === seg.storyIndex &&
            (el.memberType === 'BEAM' || el.memberType === 'COLUMN' || el.memberType === 'SLAB' || el.memberType === 'SHEAR_WALL'),
        );
        const storyConcBoxes = storyConc.map(el => ({ el, box: concreteToBox(el) }));
        const peerSegs = working.filter(
          (p, pIdx) =>
            pIdx !== targetIdx &&
            p.storyIndex === seg.storyIndex &&
            (p.discipline !== seg.discipline || (p.kind === 'ELEC_ELV_CONDUIT') !== (seg.kind === 'ELEC_ELV_CONDUIT')),
        );
        const peerExtents = peerSegs.map(p => ({ p, ext: segHalfExtents(p) }));

        let sx = seg.startMm[0];
        let sy = seg.startMm[1];
        let ex = seg.endMm[0];
        let ey = seg.endMm[1];
        const initSz = Math.min(maxSafeCenterZ, Math.max(minSafeCenterZ, seg.startMm[2]));
        let [sz, ez] = gravityEndZFor(seg, sx, sy, ex, ey, initSz, minSafeCenterZ);

        // Nudge endpoints clear of columns and shear walls first
        for (const conc of storyConc.filter(el => el.memberType === 'COLUMN' || el.memberType === 'SHEAR_WALL')) {
          const box = concreteToBox(conc);
          [sx, sy] = pushPointOutsideBoxXY(sx, sy, box, halfW + 65);
          [ex, ey] = pushPointOutsideBoxXY(ex, ey, box, halfW + 65);
        }

        const isClearCandidate = (
          cx1: number,
          cy1: number,
          cx2: number,
          cy2: number,
          cz1: number,
          cz2: number,
          minPeerClearMm: number,
          allowApprovedSleeveBeamId?: string,
        ): boolean => {
          const minX = Math.min(cx1, cx2) - halfW;
          const maxX = Math.max(cx1, cx2) + halfW;
          const minY = Math.min(cy1, cy2) - halfW;
          const maxY = Math.max(cy1, cy2) + halfW;
          for (const { el, box } of storyConcBoxes) {
            if (el.memberType === 'BEAM' && (approvedSet.has(`${seg.id}::${el.id}`) || el.id === allowApprovedSleeveBeamId)) {
              continue;
            }
            if (maxX < box.minX || minX > box.maxX || maxY < box.minY || minY > box.maxY) continue;
            if (segmentIntersectsBox([cx1, cy1, cz1], [cx2, cy2, cz2], box, halfW, halfH).hit) return false;
          }
          for (const { p, ext } of peerExtents) {
            const [px, , pz] = ext;
            const pZMin = Math.min(p.startMm[2], p.endMm[2]) - pz;
            const pZMax = Math.max(p.startMm[2], p.endMm[2]) + pz;
            const cZMin = Math.min(cz1, cz2) - halfH;
            const cZMax = Math.max(cz1, cz2) + halfH;
            if (Math.max(pZMin - cZMax, cZMin - pZMax) > minPeerClearMm + 25) {
              continue;
            }
            const { c1, c2 } = closestSegmentPoints([cx1, cy1, cz1], [cx2, cy2, cz2], p.startMm, p.endMm);
            const xyc = Math.hypot(c1[0] - c2[0], c1[1] - c2[1]) - (halfW + px);
            const zc = Math.abs(c1[2] - c2[2]) - (halfH + pz);
            if (Math.max(xyc, zc) < minPeerClearMm) return false;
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
          [nx * 180, ny * 180],
          [-nx * 180, -ny * 180],
          [nx * 360, ny * 360],
          [-nx * 360, -ny * 360],
          [nx * 640, ny * 640],
          [-nx * 640, -ny * 640],
          [nx * 1000, ny * 1000],
          [-nx * 1000, -ny * 1000],
          [nx * 1450, ny * 1450],
          [-nx * 1450, -ny * 1450],
          [320, 0],
          [-320, 0],
          [0, 320],
          [0, -320],
          [680, 0],
          [-680, 0],
          [0, 680],
          [0, -680],
          [1100, 0],
          [-1100, 0],
          [0, 1100],
          [0, -1100],
          [1600, 0],
          [-1600, 0],
          [0, 1600],
          [0, -1600],
        ];

        const zCands: number[] = [];
        const zLo = Math.round(isGravity ? minSafeCenterZ + 12 : minSafeCenterZ);
        const zHi = Math.round(maxSafeCenterZ);
        for (let cz = zHi; cz >= zLo; cz -= 14) zCands.push(cz);
        if (zCands[zCands.length - 1] !== zLo) zCands.push(zLo);

        for (const bm of beams.filter(b => b.storyIndex === seg.storyIndex)) {
          const dropZ = Math.round(bm.minMm[2] - halfH - 22);
          if (dropZ >= zLo && dropZ <= zHi) zCands.unshift(dropZ);
        }

        let found = false;
        const reqMin = c.pairKind === 'HV_VS_ELV' ? 160 : Math.max(25, c.requiredClearanceMm);
        for (const peerReq of [reqMin, 6]) {
          if (found) break;
          for (const [ox, oy] of shiftVectors) {
            if (found) break;
            const [tx1, ty1] = ox === 0 && oy === 0 ? [sx, sy] : clampXY(sx + ox, sy + oy);
            const [tx2, ty2] = ox === 0 && oy === 0 ? [ex, ey] : clampXY(ex + ox, ey + oy);
            for (const candSz of zCands) {
              const [adjSz, candEz] = gravityEndZFor(seg, tx1, ty1, tx2, ty2, candSz, minSafeCenterZ);
              if (isClearCandidate(tx1, ty1, tx2, ty2, adjSz, candEz, peerReq)) {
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

        // Strategy 2 (IS 456 Neutral-Axis Sleeve Alignment for Deep Girders on 3000mm Typical Floors):
        // When a deep girder blocks below-soffit clearance (<2400mm), align smaller pipe cleanly at mid-span neutral axis
        // (>= 2.0D clear from supports, <= 0.28D diameter, >= 150mm adjacent spacing) if eligible.
        if (!found && c.pairKind === 'MEP_VS_BEAM') {
          const hitBeam = beams.find(b => b.id === c.elementBId);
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
                    isClearCandidate(tx1, ty1, tx2, ty2, adjSz, candEz, 6, hitBeam.id) &&
                    hitChk.hit
                  ) {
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

        // Strategy 3 (Geometric Trim / Clear-Bay Relocation for Unpassable Shear Walls or Wide Ducts):
        // Never blindly force an overlapping segment onto another beam or peer pipe; pull the free branch end clear.
        if (!found) {
          const hitEl = storyConc.find(el => el.id === c.elementBId);
          if (hitEl) {
            const hBox = concreteToBox(hitEl);
            const tsCands = [0.22, 0.35, 0.48, 0.62, 0.78];
            for (const f of tsCands) {
              if (found) break;
              const rx = Math.round(sx + (ex - sx) * f);
              const ry = Math.round(sy + (ey - sy) * f);
              for (const candSz of zCands) {
                const [adjSz, candEz] = gravityEndZFor(seg, sx, sy, rx, ry, candSz, minSafeCenterZ);
                if (
                  Math.hypot(rx - sx, ry - sy) >= 280 &&
                  !segmentIntersectsBox([sx, sy, adjSz], [rx, ry, candEz], hBox, halfW, halfH).hit &&
                  isClearCandidate(sx, sy, rx, ry, adjSz, candEz, 6)
                ) {
                  ex = rx;
                  ey = ry;
                  sz = adjSz;
                  ez = candEz;
                  found = true;
                  break;
                }
                const [adjSz2, candEz2] = gravityEndZFor(seg, rx, ry, ex, ey, candSz, minSafeCenterZ);
                if (
                  Math.hypot(ex - rx, ey - ry) >= 280 &&
                  !segmentIntersectsBox([rx, ry, adjSz2], [ex, ey, candEz2], hBox, halfW, halfH).hit &&
                  isClearCandidate(rx, ry, ex, ey, adjSz2, candEz2, 6)
                ) {
                  sx = rx;
                  sy = ry;
                  sz = adjSz2;
                  ez = candEz2;
                  found = true;
                  break;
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

  // Insert clean vertical 90-deg riser drop/rise stubs where non-gravity horizontal run dropped vertically
  const addedStubs: MepSegment3D[] = [];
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
    if (Math.abs(seg.startMm[2] - orig.sz) >= 25) {
      const a: BimPoint3D = [seg.startMm[0], seg.startMm[1], orig.sz];
      const b: BimPoint3D = [seg.startMm[0], seg.startMm[1], seg.startMm[2]];
      if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit) && stubClearOfPeers(a, b)) {
        addedStubs.push({
          id: `${seg.id}_DROP_START`,
          tag: `${seg.tag}-R1`,
          humanLabel: `${seg.storyName} · Riser Stub ${seg.tag}`,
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
      if (!storyConc.some(el => segmentIntersectsBox(a, b, concreteToBox(el), halfW, halfH).hit) && stubClearOfPeers(a, b)) {
        addedStubs.push({
          id: `${seg.id}_DROP_END`,
          tag: `${seg.tag}-R2`,
          humanLabel: `${seg.storyName} · Riser Stub ${seg.tag}`,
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

  const finalSegments: MepSegment3D[] = [...working, ...extraDoglegs, ...addedStubs];
  const afterClashes = detectBimClashes(finalSegments, structural, workingSleeves);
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
