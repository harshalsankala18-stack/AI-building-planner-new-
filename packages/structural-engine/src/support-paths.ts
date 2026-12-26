import type { Floor } from '@ai-floor-planner/core';
import type { DerivedBuildingFrame, FrameBeamMeta, FrameColumnMeta } from './building-to-frame.js';

export interface SupportPathIssue {
  readonly floorIndex: number;
  readonly memberId: string;
  readonly reason: string;
}

export interface SupportPathAudit {
  readonly checkedColumns: number;
  readonly rootedColumns: number;
  readonly checkedBeams: number;
  readonly issues: readonly SupportPathIssue[];
  /** A crossing alone contributes no adjacency. Detail it before relying on a joint. */
  readonly crossingsWithoutNode: readonly { floorIndex: number; first: string; second: string }[];
}

function indexed<T extends { readonly id: string }>(items: readonly T[]) {
  const map = new Map<string, T | undefined>();
  for (const item of items) map.set(item.id, map.has(item.id) ? undefined : item);
  return map;
}

// This is a consistency tolerance for two representations of the same solver
// node, not a tolerance for site offsets or the area contract.
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** A coordinated stilt model must survive conversion with the same
 * stations and beam endpoints, including on a stepped roof. */
export function compareCoordinatedFrame(
  floors: readonly Floor[], columns: readonly FrameColumnMeta[], beams: readonly FrameBeamMeta[],
): SupportPathIssue[] {
  const issues: SupportPathIssue[] = [];
  const station = (x: number, y: number) => x + '/' + y;
  const span = (a: string, b: string) => a < b ? a + '-' + b : b + '-' + a;
  for (const [floorIndex, floor] of floors.entries()) {
    const source = new Map(floor.columns.map(c => [c.id, station(c.position.x, c.position.y)]));
    const columnById = new Map(columns.filter(c => c.floorIndex === floorIndex).map(c => [c.id,c]));
    const beamById = new Map(beams.filter(b => b.floorIndex === floorIndex).map(b => [b.id,b]));
    for (const c of floor.columns) {
      const model = columnById.get(c.id);
      if (!model || model.xMm !== c.position.x || model.yMm !== c.position.y ||
          model.widthMm !== c.width || model.depthMm !== c.depth ||
          (model.orientationDeg ?? 0) !== (c.orientationDeg ?? 0)) {
        issues.push({ floorIndex, memberId: c.id, reason: 'Column identity, section or orientation changed on conversion.' });
      }
    }
    const actual = new Set(columns.filter(c => c.floorIndex === floorIndex).map(c => station(c.xMm, c.yMm)));
    if (source.size !== floor.columns.length || actual.size !== source.size ||
        [...source.values()].some(p => !actual.has(p))) {
      issues.push({ floorIndex, memberId: floor.id, reason: 'Column stations differ from the coordinated floor.' });
    }
    const lines = new Set(beams.filter(b => b.floorIndex === floorIndex)
      .map(b => span(station(...b.startMm), station(...b.endMm))));
    for (const b of floor.beams ?? []) {
      const a = station(b.startPoint.x, b.startPoint.y), z = station(b.endPoint.x, b.endPoint.y);
      const model = beamById.get(b.id);
      if (!model || model.widthMm !== b.widthMm || model.depthMm !== b.depthMm ||
          span(station(...model.startMm),station(...model.endMm)) !== span(a,z)) {
        issues.push({ floorIndex, memberId: b.id, reason: 'Beam identity or section changed on conversion.' });
      }
      if (a !== source.get(b.startColumnId ?? '') || z !== source.get(b.endColumnId ?? '') ||
          !lines.delete(span(a, z))) {
        issues.push({ floorIndex, memberId: b.id, reason: 'Beam endpoints differ from the coordinated supports.' });
      }
    }
    if (lines.size) issues.push({ floorIndex, memberId: floor.id, reason: 'Conversion introduced additional beam spans.' });
  }
  return issues;
}
type XY = readonly [number, number];
function properCrossing(a: FrameBeamMeta, b: FrameBeamMeta) {
  const p = a.startMm, q = a.endMm, r = b.startMm, s = b.endMm;
  if (Math.max(p[0], q[0]) < Math.min(r[0], s[0]) || Math.min(p[0], q[0]) > Math.max(r[0], s[0]) ||
      Math.max(p[1], q[1]) < Math.min(r[1], s[1]) || Math.min(p[1], q[1]) > Math.max(r[1], s[1])) return false;
  const side = (u: XY, v: XY, x: XY) =>
    (v[0] - u[0]) * (x[1] - u[1]) - (v[1] - u[1]) * (x[0] - u[0]);
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
}

/** Direct vertical support in the generated column model. A missing link
 * needs review even if a horizontal path on that storey still exists.
 * No transfer member, bearing capacity or foundation is inferred here. */
export function auditSupportPaths(d: DerivedBuildingFrame): SupportPathAudit {
  const nodes = indexed(d.frame.nodes);
  const elements = indexed(d.frame.elements);
  const bases = new Map(d.baseColumnNodes.map(c => [c.baseNodeId, c]));
  const issues: SupportPathIssue[] = [...(d.sourceSupportIssues ?? [])];
  const crossings: SupportPathAudit['crossingsWithoutNode'][number][] = [];
  let rootedColumns = 0;
  let below = new Map<string, string>();
  const fail = (floorIndex: number, memberId: string, reason: string) =>
    issues.push({ floorIndex, memberId, reason });
  const located = (id: string, x: number, y: number, z: number) => {
    const p = nodes.get(id)?.positionMm;
    return !!p && same(p[0], x) && same(p[1], y) && same(p[2], z);
  };
  for (const [floorIndex, level] of d.levels.entries()) {
    const z = level.levelElevationMm;
    const columns = d.columns.filter(c => c.floorIndex === floorIndex);
    const top = new Set<string>();
    const rooted = new Map<string, string>();
    const used = new Set<string>();
    for (const c of columns) {
      const { id, xMm: x, yMm: y, startNodeId: start, endNodeId: end, baseNodeId: base } = c;
      const element = elements.get(id);
      const foundation = bases.get(base);
      if (!element || element.memberRole !== 'COLUMN' || element.start !== start || element.end !== end ||
          start === end || used.has(start) || top.has(end)) {
        fail(floorIndex, id, 'Missing, duplicate or mismatched column connection.');
        continue;
      }
      used.add(start);
      top.add(end);
      if (!(c.lengthMm > 0) || !same(c.levelElevationMm, z) ||
          !located(end, x, y, z) || !located(start, x, y, z - c.lengthMm)) {
        fail(floorIndex, id, 'Column endpoints disagree with the station or storey elevations.');
      } else if (floorIndex === 0 ? start !== base || !foundation || !same(foundation.xMm, x) ||
          !same(foundation.yMm, y) || !nodes.get(base)?.restraints[2] : below.get(start) !== base) {
        fail(floorIndex, id, floorIndex === 0 ? 'Missing or vertically unrestrained base node.' :
          'No continuous column path through the preceding storey to the declared base.');
      } else {
        rooted.set(end, base);
        rootedColumns++;
      }
    }
    below = rooted;
    const beams: FrameBeamMeta[] = [];
    for (const b of d.beams) {
      if (b.floorIndex !== floorIndex) continue;
      const { id, startNodeId: start, endNodeId: end } = b;
      const element = elements.get(id);
      if (!element || element.memberRole !== 'BEAM' || element.start !== start || element.end !== end ||
          start === end || !top.has(start) || !top.has(end) || !same(b.levelElevationMm, z) ||
          !located(start, b.startMm[0], b.startMm[1], z) || !located(end, b.endMm[0], b.endMm[1], z)) {
        fail(floorIndex, id, 'Beam does not join its two declared column heads on this level.');
        continue;
      }
      for (const other of beams) {
        if (properCrossing(other, b)) crossings.push({ floorIndex, first: other.id, second: id });
      }
      beams.push(b);
    }
  }
  return { checkedColumns: d.columns.length, rootedColumns, checkedBeams: d.beams.length,
    issues, crossingsWithoutNode: crossings };
}
