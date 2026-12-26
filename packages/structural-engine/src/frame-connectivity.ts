import type { DerivedBuildingFrame } from './building-to-frame.js';
import { auditSupportPaths, type SupportPathAudit } from './support-paths.js';
export type { SupportPathAudit, SupportPathIssue } from './support-paths.js';

export interface FloorConnectivityComponent {
  readonly size: number;
  readonly columnTags: readonly string[];
  readonly nodeIds: readonly string[];
}

export type FloorFramingStatus =
  | 'CONNECTED'
  | 'DISCONNECTED'
  | 'UNVERIFIED_EMPTY_LEVEL'
  | 'INTENTIONALLY_UNFRAMED';

export interface FloorConnectivitySummary {
  readonly floorIndex: number;
  readonly storyName: string;
  readonly floorUse?: string;
  readonly columnCount: number;
  readonly beamCount: number;
  readonly shearWallCount?: number;
  readonly connected: boolean;
  readonly verified: boolean;
  readonly framingStatus: FloorFramingStatus;
  readonly framingReason: string;
  readonly componentCount: number;
  readonly componentSizes: readonly number[];
  readonly components: readonly FloorConnectivityComponent[];
  readonly isolatedColumnTags: readonly string[];
  readonly isolatedColumnNodeIds: readonly string[];
  readonly alternativeModeledElements: readonly {
    readonly id: string;
    readonly role: 'WALL' | 'SLAB';
    readonly startNodeId: string;
    readonly endNodeId: string;
  }[];
}

export interface FrameConnectivityAudit {
  readonly supportPaths: SupportPathAudit;
  readonly connected: boolean;
  readonly status: 'PASS' | 'FAIL';
  readonly floors: readonly FloorConnectivitySummary[];
  readonly affectedFloors: readonly number[];
  readonly isolatedColumns: readonly {
    readonly floorIndex: number;
    readonly storyName: string;
    readonly tag: string;
    readonly nodeId: string;
    readonly xMm: number;
    readonly yMm: number;
  }[];
  readonly alternativeSystemsModeled: readonly string[];
  readonly unresolvedLoadPath: string | null;
}

/**
 * Evaluates per-floor frame graph connectivity purely from the solver's active
 * column top nodes and connecting structural elements (beams plus any explicitly
 * modeled wall/slab transfer elements). Never fabricates synthetic links.
 */
export function evaluateFrameConnectivity(derived: DerivedBuildingFrame): FrameConnectivityAudit {
  const supportPaths = auditSupportPaths(derived);
  const elementById = new Map(derived.frame.elements.map((e) => [e.id, e]));
  const floors: FloorConnectivitySummary[] = [];
  const affectedFloors: number[] = [];
  const isolatedColumns: Array<{
    floorIndex: number;
    storyName: string;
    tag: string;
    nodeId: string;
    xMm: number;
    yMm: number;
  }> = [];
  const altSystems = new Set<string>();

  for (let floorIndex = 0; floorIndex < derived.levels.length; floorIndex++) {
    const level = derived.levels[floorIndex]!;
    const floorCols = derived.columns.filter((c) => c.floorIndex === floorIndex);
    const floorBeams = derived.beams.filter((b) => b.floorIndex === floorIndex);

    const adj = new Map<string, Set<string>>();
    const colByTopNode = new Map<string, (typeof floorCols)[number]>();

    for (const col of floorCols) {
      const colEl = elementById.get(col.id);
      const topNodeId = colEl?.end ?? `COL_TOP_UNMAPPED_${col.id}`;
      adj.set(topNodeId, new Set());
      colByTopNode.set(topNodeId, col);
    }

    for (const bm of floorBeams) {
      const bmEl = elementById.get(bm.id);
      if (!bmEl) continue;
      if (adj.has(bmEl.start) && adj.has(bmEl.end)) {
        adj.get(bmEl.start)!.add(bmEl.end);
        adj.get(bmEl.end)!.add(bmEl.start);
      }
    }

    // Account for any explicitly modeled WALL / SLAB elements in frame.elements that bridge active column nodes
    const alternativeModeledElements: Array<{
      id: string;
      role: 'WALL' | 'SLAB';
      startNodeId: string;
      endNodeId: string;
    }> = [];
    for (const el of derived.frame.elements) {
      if (el.memberRole !== 'WALL' && el.memberRole !== 'SLAB') continue;
      if (adj.has(el.start) && adj.has(el.end) && el.start !== el.end) {
        adj.get(el.start)!.add(el.end);
        adj.get(el.end)!.add(el.start);
        alternativeModeledElements.push({
          id: el.id,
          role: el.memberRole,
          startNodeId: el.start,
          endNodeId: el.end,
        });
        altSystems.add(el.memberRole);
      }
    }

    const visited = new Set<string>();
    const components: FloorConnectivityComponent[] = [];
    for (const nodeId of adj.keys()) {
      if (visited.has(nodeId)) continue;
      const queue = [nodeId];
      visited.add(nodeId);
      const columnTags: string[] = [];
      const nodeIds: string[] = [];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        nodeIds.push(cur);
        const col = colByTopNode.get(cur);
        if (col) columnTags.push(col.tag);
        for (const nxt of adj.get(cur)!) {
          if (!visited.has(nxt)) {
            visited.add(nxt);
            queue.push(nxt);
          }
        }
      }
      components.push({ size: columnTags.length, columnTags, nodeIds });
    }
    components.sort((a, b) => b.size - a.size);

    const floorIsolatedCols = Array.from(colByTopNode.entries())
      .filter(([nid]) => (adj.get(nid)?.size ?? 0) === 0)
      .map(([nid, c]) => ({ nodeId: nid, col: c }));

    for (const item of floorIsolatedCols) {
      isolatedColumns.push({
        floorIndex,
        storyName: level.storyName,
        tag: item.col.tag,
        nodeId: item.nodeId,
        xMm: item.col.xMm,
        yMm: item.col.yMm,
      });
    }

    const floorShearWalls = derived.shearWalls.filter((sw) => sw.floorIndex === floorIndex);
    const hasEmptyFrame = floorCols.length === 0 && floorBeams.length === 0;
    const isIntentionallyUnframed = Boolean(level.isUnframedLevel);

    let framingStatus: FloorFramingStatus;
    let framingReason: string;
    let connected: boolean;
    let verified: boolean;

    if (hasEmptyFrame && floorShearWalls.length === 0) {
      if (isIntentionallyUnframed) {
        framingStatus = 'INTENTIONALLY_UNFRAMED';
        connected = true;
        verified = true;
        framingReason =
          level.unframedReason?.trim() ||
          `Intentionally unframed level (${level.storyName}, ${level.floorUse ?? 'ROOF'}): deck slab and parapet load carried by framing storey below.`;
      } else {
        framingStatus = 'UNVERIFIED_EMPTY_LEVEL';
        connected = false;
        verified = false;
        framingReason =
          `Unverified empty structural level on ${level.storyName} (${level.floorUse ?? 'STRUCTURAL'}): ` +
          `0 active columns and 0 framing beams — required gravity/lateral load path cannot pass without framing.`;
      }
    } else if (floorCols.length === 0 && floorShearWalls.length > 0) {
      framingStatus = isIntentionallyUnframed ? 'INTENTIONALLY_UNFRAMED' : 'CONNECTED';
      connected = true;
      verified = true;
      framingReason =
        level.unframedReason?.trim() ||
        `${level.storyName} carried by ${floorShearWalls.length} structural shear wall segments without free frame columns.`;
    } else if (components.length === 1 && floorIsolatedCols.length === 0) {
      framingStatus = 'CONNECTED';
      connected = true;
      verified = true;
      framingReason = `Single connected orthogonal structural frame (${floorCols.length} cols, ${floorBeams.length} beams).`;
    } else {
      framingStatus = 'DISCONNECTED';
      connected = false;
      verified = false;
      framingReason =
        `Disconnected structural frame on ${level.storyName}: components ${JSON.stringify(components.map((c) => c.size))}` +
        (floorIsolatedCols.length > 0 ? `; isolated: ${floorIsolatedCols.map((i) => i.col.tag).join(', ')}` : '') +
        `.`;
    }

    const broken = supportPaths.issues.find(i => i.floorIndex === floorIndex);
    if (broken) {
      framingStatus = 'DISCONNECTED';
      connected = false;
      verified = false;
      framingReason = `${broken.memberId} on ${level.storyName}. ${broken.reason}`;
    }
    if (!connected) {
      affectedFloors.push(floorIndex);
    }

    floors.push({
      floorIndex,
      storyName: level.storyName,
      floorUse: level.floorUse,
      columnCount: floorCols.length,
      beamCount: floorBeams.length,
      shearWallCount: floorShearWalls.length,
      connected,
      verified,
      framingStatus,
      framingReason,
      componentCount: components.length,
      componentSizes: components.map((c) => c.size),
      components,
      isolatedColumnTags: floorIsolatedCols.map((i) => i.col.tag),
      isolatedColumnNodeIds: floorIsolatedCols.map((i) => i.nodeId),
      alternativeModeledElements,
    });
  }

  const connected = affectedFloors.length === 0;
  let unresolvedLoadPath: string | null = null;
  if (!connected) {
    const firstBad = floors.find((f) => !f.connected)!;
    if (firstBad.framingStatus === 'UNVERIFIED_EMPTY_LEVEL' ||
        supportPaths.issues.some(i => i.floorIndex === firstBad.floorIndex)) {
      unresolvedLoadPath = firstBad.framingReason;
    } else {
      const isoList = firstBad.isolatedColumnTags.length > 0
        ? `; isolated columns: ${firstBad.isolatedColumnTags.join(', ')}`
        : '';
      unresolvedLoadPath =
        `Disconnected structural frame on floor(s) [${affectedFloors.join(', ')}] ` +
        `(e.g. ${firstBad.storyName}: components ${JSON.stringify(firstBad.componentSizes)}${isoList}); ` +
        `unresolved lateral/gravity load path without continuous framing or modeled wall/slab transfer elements.`;
    }
  }

  return {
    supportPaths,
    connected,
    status: connected ? 'PASS' : 'FAIL',
    floors,
    affectedFloors,
    isolatedColumns,
    alternativeSystemsModeled: Array.from(altSystems),
    unresolvedLoadPath,
  };
}
