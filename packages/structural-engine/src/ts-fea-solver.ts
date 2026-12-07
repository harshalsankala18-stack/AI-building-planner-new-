
export type Vector3 = readonly [number, number, number];
export type Vector6 = readonly [number, number, number, number, number, number];

export interface FrameNode {
  readonly id: string;
  readonly positionMm: Vector3;
  readonly restraints: readonly [boolean, boolean, boolean, boolean, boolean, boolean];
}

export interface FrameElement {
  readonly id: string;
  readonly start: string;
  readonly end: string;
  readonly widthMm: number;
  readonly depthMm: number;
  readonly elasticModulusMpa: number;
  readonly poissonRatio: number;
  readonly localAxisAngleDeg?: number;
  readonly sectionType?: string;
  readonly sectionGeometry?: Readonly<{kind: string; [key: string]: number | string}>;
  readonly areaOverrideMm2?: number;
  readonly ixxOverrideMm4?: number;
  readonly iyyOverrideMm4?: number;
  readonly jOverrideMm4?: number;
  readonly memberRole?: 'COLUMN' | 'BEAM' | 'WALL' | 'SLAB';
}

export interface FrameModel {
  readonly nodes: readonly FrameNode[];
  readonly elements: readonly FrameElement[];
  readonly loadCases: readonly {
    readonly id: string;
    readonly nodalLoads: readonly { readonly nodeId: string; readonly components: Vector6 }[];
  }[];
  readonly crackedModifiersEnabled?: boolean;
  readonly crackedBeamFactor?: number;
  readonly crackedColumnFactor?: number;
  readonly crackedWallFactor?: number;
  readonly serviceabilityBeamFactor?: number;
  readonly serviceabilityColumnFactor?: number;
  readonly serviceabilityWallFactor?: number;
  readonly serviceabilitySlabFactor?: number;
}

const cross = (a: Vector3, b: Vector3): Vector3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v: Vector3): Vector3 => {
  const length = Math.hypot(...v);
  return [v[0] / length, v[1] / length, v[2] / length];
};

export function frameLocalBasis(from: Vector3, to: Vector3, angleDeg: number) {
  const axis: Vector3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
  const roll = angleDeg * Math.PI / 180;
  const x = unit(axis);
  const reference: Vector3 = Math.abs(x[2]) > 0.99 ? [0, 1, 0] : [0, 0, 1];
  const y = unit(cross(reference, x));
  const z = cross(x, y);
  const yRot = y.map((v, i) => v * Math.cos(roll) + z[i]! * Math.sin(roll));
  const zRot = z.map((v, i) => v * Math.cos(roll) - y[i]! * Math.sin(roll));
  return [x, yRot, zRot] as const;
}

type StiffnessRegime = 'uncracked' | 'serviceability_cracked' | 'ultimate_cracked';

function loadCaseStiffnessRegime(caseId: string, model: FrameModel): StiffnessRegime {
  if (!model.crackedModifiersEnabled) return 'uncracked';
  if (caseId === 'DL' || caseId === 'LL' || caseId === '1.5(DL+LL)' || caseId === 'EQX_UNCRACKED' || caseId === 'EQY_UNCRACKED') {
    return 'uncracked';
  }
  if (caseId === 'WLX' || caseId === 'WLY' || caseId.startsWith('WL_SERV')) {
    return 'serviceability_cracked';
  }
  if (
    caseId.startsWith('EQ')
    || caseId.startsWith('WL')
    || caseId.startsWith('1.2(')
    || caseId.startsWith('0.9DL')
    || caseId.startsWith('1.5(DL+EQ')
    || caseId.startsWith('1.5(DL-EQ')
    || caseId.startsWith('1.5(DL+WL')
    || caseId.startsWith('1.5(DL-WL')
  ) {
    return 'ultimate_cracked';
  }
  return 'uncracked';
}

function elementCrackedFactor(element: FrameElement, model: FrameModel, regime: StiffnessRegime): number {
  if (regime === 'uncracked' || !model.crackedModifiersEnabled) return 1;
  if (element.sectionType === 'peb_tapered_i') return 1;
  if (regime === 'serviceability_cracked') {
    // IS 16700:2023 Table 5 Serviceability cracked modifiers (Slab 0.35, Beam 0.70, Col 0.90, Wall 0.90)
    if (element.memberRole === 'BEAM' || element.id.startsWith('B')) return model.serviceabilityBeamFactor ?? 0.70;
    if (element.memberRole === 'COLUMN' || element.id.startsWith('C')) return model.serviceabilityColumnFactor ?? 0.90;
    if (element.memberRole === 'WALL') return model.serviceabilityWallFactor ?? 0.90;
    if (element.memberRole === 'SLAB') return model.serviceabilitySlabFactor ?? 0.35;
    return 1;
  }
  // IS 16700:2023 Table 5 Ultimate cracked modifiers (Slab 0.25, Beam 0.35, Col 0.70, Wall 0.70)
  if (element.memberRole === 'BEAM' || element.id.startsWith('B')) {
    return model.crackedBeamFactor ?? 0.35;
  }
  if (element.memberRole === 'COLUMN' || element.id.startsWith('C')) {
    return model.crackedColumnFactor ?? 0.70;
  }
  if (element.memberRole === 'WALL') {
    return model.crackedWallFactor ?? 0.70;
  }
  if (element.memberRole === 'SLAB') {
    return 0.25;
  }
  return 1;
}

function writeElementStiffness(
  element: FrameElement,
  from: Vector3,
  to: Vector3,
  inertiaFactor: number,
  localOut: Float64Array,
  globalOut: Float64Array,
) {
  const axisX = to[0] - from[0];
  const axisY = to[1] - from[1];
  const axisZ = to[2] - from[2];
  const length = Math.hypot(axisX, axisY, axisZ);
  const { widthMm: width, depthMm: depth, elasticModulusMpa: young, poissonRatio: poisson } = element;
  const roll = ((element.localAxisAngleDeg ?? 0) * Math.PI) / 180;
  if (
    ![length, width, depth, young].every(value => Number.isFinite(value) && value > 0) ||
    !Number.isFinite(roll) ||
    !(poisson > -1 && poisson < 0.5)
  ) {
    throw new Error('Invalid geometry or elastic properties for frame member ' + element.id + '.');
  }

  const basis = frameLocalBasis(from, to, element.localAxisAngleDeg ?? 0);
  localOut.fill(0);
  globalOut.fill(0);

  const couple = (i: number, j: number, stiffness: number) => {
    localOut[i * 12 + i] = stiffness;
    localOut[j * 12 + j] = stiffness;
    localOut[i * 12 + j] = -stiffness;
    localOut[j * 12 + i] = -stiffness;
  };
  const bend = (i0: number, i1: number, i2: number, i3: number, inertia: number, sign: number) => {
    const a = (12 * young * inertia) / (length * length * length);
    const b = (sign * 6 * young * inertia) / (length * length);
    const c = (4 * young * inertia) / length;
    const d = (2 * young * inertia) / length;
    const idx = [i0, i1, i2, i3];
    const row0 = [a, b, -a, b];
    const row1 = [b, c, -b, d];
    const row2 = [-a, -b, a, -b];
    const row3 = [b, d, -b, c];
    const rows = [row0, row1, row2, row3];
    for (let r = 0; r < 4; r++) {
      const base = idx[r]! * 12;
      const rr = rows[r]!;
      localOut[base + i0] = rr[0]!;
      localOut[base + i1] = rr[1]!;
      localOut[base + i2] = rr[2]!;
      localOut[base + i3] = rr[3]!;
    }
  };

  const longSide = Math.max(width, depth);
  const shortSide = Math.min(width, depth);
  const ratio = shortSide / longSide;
  const torsionConstant =
    element.jOverrideMm4 ?? longSide * shortSide ** 3 * (1 / 3 - 0.21 * ratio * (1 - ratio ** 4 / 12));
  const areaMm2 = element.areaOverrideMm2 ?? width * depth;
  const iyy = (element.iyyOverrideMm4 ?? (depth * width ** 3) / 12) * inertiaFactor;
  const ixx = (element.ixxOverrideMm4 ?? (width * depth ** 3) / 12) * inertiaFactor;
  couple(0, 6, (young * areaMm2) / length);
  couple(3, 9, ((young / (2 * (1 + poisson))) * torsionConstant) / length);
  bend(1, 5, 7, 11, iyy, 1);
  bend(2, 4, 8, 10, ixx, -1);

  const b00 = basis[0]![0]!, b01 = basis[0]![1]!, b02 = basis[0]![2]!;
  const b10 = basis[1]![0]!, b11 = basis[1]![1]!, b12 = basis[1]![2]!;
  const b20 = basis[2]![0]!, b21 = basis[2]![1]!, b22 = basis[2]![2]!;
  for (let row = 0; row < 12; row += 3) {
    const r0 = row * 12, r1 = (row + 1) * 12, r2 = (row + 2) * 12;
    for (let col = 0; col < 12; col += 3) {
      const k00 = localOut[r0 + col]!, k01 = localOut[r0 + col + 1]!, k02 = localOut[r0 + col + 2]!;
      const k10 = localOut[r1 + col]!, k11 = localOut[r1 + col + 1]!, k12 = localOut[r1 + col + 2]!;
      const k20 = localOut[r2 + col]!, k21 = localOut[r2 + col + 1]!, k22 = localOut[r2 + col + 2]!;
      if (
        k00 === 0 && k01 === 0 && k02 === 0 &&
        k10 === 0 && k11 === 0 && k12 === 0 &&
        k20 === 0 && k21 === 0 && k22 === 0
      ) continue;
      const t00 = k00 * b00 + k01 * b10 + k02 * b20;
      const t01 = k00 * b01 + k01 * b11 + k02 * b21;
      const t02 = k00 * b02 + k01 * b12 + k02 * b22;
      const t10 = k10 * b00 + k11 * b10 + k12 * b20;
      const t11 = k10 * b01 + k11 * b11 + k12 * b21;
      const t12 = k10 * b02 + k11 * b12 + k12 * b22;
      const t20 = k20 * b00 + k21 * b10 + k22 * b20;
      const t21 = k20 * b01 + k21 * b11 + k22 * b21;
      const t22 = k20 * b02 + k21 * b12 + k22 * b22;
      globalOut[r0 + col] = b00 * t00 + b10 * t10 + b20 * t20;
      globalOut[r0 + col + 1] = b00 * t01 + b10 * t11 + b20 * t21;
      globalOut[r0 + col + 2] = b00 * t02 + b10 * t12 + b20 * t22;
      globalOut[r1 + col] = b01 * t00 + b11 * t10 + b21 * t20;
      globalOut[r1 + col + 1] = b01 * t01 + b11 * t11 + b21 * t21;
      globalOut[r1 + col + 2] = b01 * t02 + b11 * t12 + b21 * t22;
      globalOut[r2 + col] = b02 * t00 + b12 * t10 + b22 * t20;
      globalOut[r2 + col + 1] = b02 * t01 + b12 * t11 + b22 * t21;
      globalOut[r2 + col + 2] = b02 * t02 + b12 * t12 + b22 * t22;
    }
  }
  return { length, basis };
}

interface SparseStiffness {
  readonly nodeCount: number;
  readonly dofCount: number;
  readonly adjNodes: readonly Int32Array[];
  readonly adjIndex: readonly Map<number, number>[];
  readonly blocks: readonly Float64Array[];
}

function buildSparseGraph(
  nodeCount: number,
  connectivity: readonly { startNode: number; endNode: number }[],
) {
  const adjSets = Array.from({ length: nodeCount }, (_, u) => new Set<number>([u]));
  for (const conn of connectivity) {
    adjSets[conn.startNode]!.add(conn.endNode);
    adjSets[conn.endNode]!.add(conn.startNode);
  }
  const adjNodes = adjSets.map(set => Int32Array.from(Array.from(set).sort((a, b) => a - b)));
  const adjIndex = adjNodes.map(arr => {
    const map = new Map<number, number>();
    for (let i = 0; i < arr.length; i++) map.set(arr[i]!, i);
    return map;
  });
  const offsets = connectivity.map(conn => ({
    u: conn.startNode,
    v: conn.endNode,
    strideU: adjNodes[conn.startNode]!.length * 6,
    strideV: adjNodes[conn.endNode]!.length * 6,
    uSelf: adjIndex[conn.startNode]!.get(conn.startNode)! * 6,
    uToV: adjIndex[conn.startNode]!.get(conn.endNode)! * 6,
    vToU: adjIndex[conn.endNode]!.get(conn.startNode)! * 6,
    vSelf: adjIndex[conn.endNode]!.get(conn.endNode)! * 6,
  }));
  return { nodeCount, dofCount: nodeCount * 6, adjNodes, adjIndex, offsets };
}

function rcmNodeOrder(sparse: SparseStiffness, hasFreeDof: Uint8Array): number[] {
  const { nodeCount, adjNodes } = sparse;
  const visited = new Uint8Array(nodeCount);
  const degree = new Int32Array(nodeCount);
  for (let u = 0; u < nodeCount; u++) {
    if (!hasFreeDof[u]) continue;
    let deg = 0;
    const neighbors = adjNodes[u]!;
    for (let i = 0; i < neighbors.length; i++) {
      const v = neighbors[i]!;
      if (v !== u && hasFreeDof[v]) deg++;
    }
    degree[u] = deg;
  }

  const order: number[] = [];
  for (let seed = 0; seed < nodeCount; seed++) {
    if (!hasFreeDof[seed] || visited[seed]) continue;
    // Start BFS from minimum-degree unvisited node in this connected component
    let start = seed;
    for (let u = seed + 1; u < nodeCount; u++) {
      if (hasFreeDof[u] && !visited[u] && degree[u]! < degree[start]!) {
        // Check connectivity only lazily; picking global min-degree unvisited free node is valid
        start = u;
      }
    }
    const comp: number[] = [];
    const queue: number[] = [start];
    visited[start] = 1;
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++]!;
      comp.push(u);
      const neighbors = adjNodes[u]!;
      const next: number[] = [];
      for (let i = 0; i < neighbors.length; i++) {
        const v = neighbors[i]!;
        if (v !== u && hasFreeDof[v] && !visited[v]) {
          visited[v] = 1;
          next.push(v);
        }
      }
      next.sort((a, b) => degree[a]! - degree[b]!);
      for (let i = 0; i < next.length; i++) queue.push(next[i]!);
    }
    comp.reverse();
    for (let i = 0; i < comp.length; i++) order.push(comp[i]!);
  }
  return order;
}

function factorStiffness(
  sparse: SparseStiffness,
  free: readonly number[],
  cachedOrdering?: { readonly orderedFree: Int32Array; readonly dofToPos: Int32Array },
) {
  const size = free.length;
  let orderedFree: Int32Array;
  let dofToPos: Int32Array;
  if (cachedOrdering) {
    orderedFree = cachedOrdering.orderedFree;
    dofToPos = cachedOrdering.dofToPos;
  } else {
    const hasFreeDof = new Uint8Array(sparse.nodeCount);
    const nodeFreeDofs: number[][] = Array.from({ length: sparse.nodeCount }, () => []);
    for (let i = 0; i < size; i++) {
      const dof = free[i]!;
      const nodeIdx = Math.floor(dof / 6);
      hasFreeDof[nodeIdx] = 1;
      nodeFreeDofs[nodeIdx]!.push(dof);
    }

    const nodeOrder = rcmNodeOrder(sparse, hasFreeDof);
    orderedFree = new Int32Array(size);
    let cursor = 0;
    for (let i = 0; i < nodeOrder.length; i++) {
      const dofs = nodeFreeDofs[nodeOrder[i]!]!;
      for (let j = 0; j < dofs.length; j++) {
        orderedFree[cursor++] = dofs[j]!;
      }
    }

    dofToPos = new Int32Array(sparse.dofCount).fill(-1);
    for (let p = 0; p < size; p++) {
      dofToPos[orderedFree[p]!] = p;
    }
  }
  const scales = new Float64Array(size);
  for (let p = 0; p < size; p++) {
    const origDof = orderedFree[p]!;
    const u = Math.floor(origDof / 6);
    const r = origDof % 6;
    const stride = sparse.adjNodes[u]!.length * 6;
    const selfBlock = sparse.adjIndex[u]!.get(u)! * 6;
    const diag = sparse.blocks[u]![r * stride + selfBlock + r]!;
    const scale = Math.sqrt(diag);
    if (!Number.isFinite(scale) || scale <= 0) {
      throw new Error('The frame has an unrestrained or disconnected degree of freedom.');
    }
    scales[p] = scale;
  }

  // Skyline / envelope Cholesky: rowStart[p] is the smallest column index q <= p with A[p][q] !== 0.
  // All entries of L[p][q] for q < rowStart[p] remain identically zero.
  const rowStart = new Int32Array(size);
  const lower: Float64Array[] = new Array(size);

  for (let p = 0; p < size; p++) {
    const origDof = orderedFree[p]!;
    const u = Math.floor(origDof / 6);
    const r = origDof % 6;
    const neighbors = sparse.adjNodes[u]!;
    const blockU = sparse.blocks[u]!;
    const rowBase = r * neighbors.length * 6;

    let minCol = p;
    for (let b = 0; b < neighbors.length; b++) {
      const vBase = neighbors[b]! * 6;
      const bOff = rowBase + b * 6;
      for (let c = 0; c < 6; c++) {
        const q = dofToPos[vBase + c]!;
        if (q >= 0 && q < minCol && blockU[bOff + c]! !== 0) {
          minCol = q;
        }
      }
    }
    rowStart[p] = minCol;
    const rowLen = p - minCol + 1;
    const rowData = new Float64Array(rowLen);
    const scaleP = scales[p]!;

    for (let b = 0; b < neighbors.length; b++) {
      const vBase = neighbors[b]! * 6;
      const bOff = rowBase + b * 6;
      for (let c = 0; c < 6; c++) {
        const q = dofToPos[vBase + c]!;
        if (q >= minCol && q <= p) {
          rowData[q - minCol] = blockU[bOff + c]! / (scaleP * scales[q]!);
        }
      }
    }
    lower[p] = rowData;
  }

  for (let i = 0; i < size; i++) {
    const rowI = lower[i]!;
    const startI = rowStart[i]!;
    for (let j = startI; j <= i; j++) {
      const rowJ = lower[j]!;
      const startJ = rowStart[j]!;
      const kStart = startI > startJ ? startI : startJ;
      const jOff = j - startI;
      let value = rowI[jOff]!;
      let a = kStart - startI;
      let b = kStart - startJ;
      const end = jOff;
      while (a + 3 < end) {
        value -=
          rowI[a]! * rowJ[b]! +
          rowI[a + 1]! * rowJ[b + 1]! +
          rowI[a + 2]! * rowJ[b + 2]! +
          rowI[a + 3]! * rowJ[b + 3]!;
        a += 4;
        b += 4;
      }
      while (a < end) {
        value -= rowI[a]! * rowJ[b]!;
        a++;
        b++;
      }
      if (i === j) {
        if (!(value > 1e-12)) throw new Error('The frame stiffness is singular or ill-conditioned.');
        rowI[jOff] = Math.sqrt(value);
      } else {
        rowI[jOff] = value / rowJ[j - startJ]!;
      }
    }
  }

  return (loads: Float64Array) => {
    const temp = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      const rowI = lower[i]!;
      const startI = rowStart[i]!;
      let value = loads[orderedFree[i]!]! / scales[i]!;
      for (let j = startI; j < i; j++) {
        value -= rowI[j - startI]! * temp[j]!;
      }
      temp[i] = value / rowI[i - startI]!;
    }
    for (let i = size - 1; i >= 0; i--) {
      const rowI = lower[i]!;
      const startI = rowStart[i]!;
      const xi = temp[i]! / rowI[i - startI]!;
      temp[i] = xi;
      for (let k = startI; k < i; k++) {
        temp[k]! -= rowI[k - startI]! * xi;
      }
    }
    const displacement = new Float64Array(loads.length);
    for (let i = 0; i < size; i++) {
      displacement[orderedFree[i]!] = temp[i]! / scales[i]!;
    }
    return displacement;
  };
}

function computeResiduals(sparse: SparseStiffness, displacement: Float64Array, loads: Float64Array): Float64Array {
  const residuals = new Float64Array(sparse.dofCount);
  for (let u = 0; u < sparse.nodeCount; u++) {
    const neighbors = sparse.adjNodes[u]!;
    const blockU = sparse.blocks[u]!;
    const stride = neighbors.length * 6;
    for (let r = 0; r < 6; r++) {
      const rowBase = r * stride;
      let sum = 0;
      for (let b = 0; b < neighbors.length; b++) {
        const vBase = neighbors[b]! * 6;
        const bOff = rowBase + b * 6;
        for (let c = 0; c < 6; c++) {
          sum += blockU[bOff + c]! * displacement[vBase + c]!;
        }
      }
      residuals[u * 6 + r] = sum - loads[u * 6 + r]!;
    }
  }
  return residuals;
}

/**
 * Small-displacement, linear-elastic, prismatic 3D frame analysis. Input loads
 * are already assembled nodal forces (N) and moments (N·mm). Translations and
 * rotations are mm and radians. Sections stay gross and fully fixed at nodes.
 * Local member forces use the [Fx, Fy, Fz, Mx, My, Mz] order at each end.
 */
export function solveFrame(model: FrameModel) {
  const dofCount = model.nodes.length * 6;
  if (dofCount === 0 || dofCount > 12000 || !model.elements.length || model.elements.length > 10000
    || !model.loadCases.length || model.loadCases.length > 60) {
    throw new Error('Provide a connected frame with up to 2,000 nodes, 10,000 members and 60 explicit load cases.');
  }
  const nodeDofs = new Map<string, number>();
  const free: number[] = [];
  model.nodes.forEach((node, index) => {
    if (!node.id || nodeDofs.has(node.id) || node.positionMm.length !== 3
      || node.positionMm.some(value => !Number.isFinite(value)) || node.restraints.length !== 6
      || node.restraints.some(value => typeof value !== 'boolean')) throw new Error('Invalid or duplicate frame node.');
    nodeDofs.set(node.id, index * 6);
    node.restraints.forEach((fixed, dof) => {
      if (!fixed) free.push(index * 6 + dof);
    });
  });

  let cachedOrdering: { orderedFree: Int32Array; dofToPos: Int32Array } | undefined;
  const parsedElements = model.elements.map((element, elIdx) => {
    const start = nodeDofs.get(element.start);
    const end = nodeDofs.get(element.end);
    if (start === undefined || end === undefined || !element.id) {
      throw new Error('Invalid frame member connectivity or repeated member ID.');
    }
    const startNode = start / 6;
    const endNode = end / 6;
    const dofs = [
      start, start + 1, start + 2, start + 3, start + 4, start + 5,
      end, end + 1, end + 2, end + 3, end + 4, end + 5,
    ];
    return { element, startNode, endNode, dofs, elIdx };
  });

  const elementIds = new Set<string>();
  for (const pe of parsedElements) {
    if (elementIds.has(pe.element.id)) throw new Error('Invalid frame member connectivity or repeated member ID.');
    elementIds.add(pe.element.id);
  }
  const precomputedGraph = buildSparseGraph(model.nodes.length, parsedElements);

  const scratchGlobal = new Float64Array(144);
  const assembleSystem = (regime: StiffnessRegime) => {
    const { nodeCount, dofCount: graphDofs, adjNodes, adjIndex, offsets } = precomputedGraph;
    const blocks = adjNodes.map(arr => new Float64Array(36 * arr.length));
    const members = parsedElements.map((pe, i) => {
      const factor = elementCrackedFactor(pe.element, model, regime);
      const local = new Float64Array(144);
      const data = writeElementStiffness(
        pe.element,
        model.nodes[pe.startNode]!.positionMm,
        model.nodes[pe.endNode]!.positionMm,
        factor,
        local,
        scratchGlobal,
      );
      const off = offsets[i]!;
      const blockU = blocks[off.u]!;
      const blockV = blocks[off.v]!;
      const { strideU, strideV, uSelf, uToV, vToU, vSelf } = off;
      for (let r = 0; r < 6; r++) {
        const gOffU = r * 12;
        const gOffV = (6 + r) * 12;
        const uRowBase = r * strideU;
        const vRowBase = r * strideV;
        for (let c = 0; c < 6; c++) {
          blockU[uRowBase + uSelf + c]! += scratchGlobal[gOffU + c]!;
          blockU[uRowBase + uToV + c]! += scratchGlobal[gOffU + 6 + c]!;
          blockV[vRowBase + vToU + c]! += scratchGlobal[gOffV + c]!;
          blockV[vRowBase + vSelf + c]! += scratchGlobal[gOffV + 6 + c]!;
        }
      }
      return { length: data.length, basis: data.basis, local, id: pe.element.id, dofs: pe.dofs };
    });

    const sparse: SparseStiffness = { nodeCount, dofCount: graphDofs, adjNodes, adjIndex, blocks };
    if (!cachedOrdering) {
      const hasFreeDof = new Uint8Array(sparse.nodeCount);
      const nodeFreeDofs: number[][] = Array.from({ length: sparse.nodeCount }, () => []);
      for (let i = 0; i < free.length; i++) {
        const dof = free[i]!;
        const nodeIdx = Math.floor(dof / 6);
        hasFreeDof[nodeIdx] = 1;
        nodeFreeDofs[nodeIdx]!.push(dof);
      }
      const nodeOrder = rcmNodeOrder(sparse, hasFreeDof);
      const orderedFree = new Int32Array(free.length);
      let cursor = 0;
      for (let i = 0; i < nodeOrder.length; i++) {
        const dofs = nodeFreeDofs[nodeOrder[i]!]!;
        for (let j = 0; j < dofs.length; j++) orderedFree[cursor++] = dofs[j]!;
      }
      const dofToPos = new Int32Array(sparse.dofCount).fill(-1);
      for (let p = 0; p < free.length; p++) dofToPos[orderedFree[p]!] = p;
      cachedOrdering = { orderedFree, dofToPos };
    }
    const solve = factorStiffness(sparse, free, cachedOrdering);
    return { members, sparse, solve };
  };

  let grossSystem: ReturnType<typeof assembleSystem> | null = null;
  let servCrackedSystem: ReturnType<typeof assembleSystem> | null = null;
  let ultCrackedSystem: ReturnType<typeof assembleSystem> | null = null;
  const caseIds = new Set<string>();
  const localDispBuf = new Float64Array(12);
  return {
    backend: 'builtin-fea' as const,
    cases: model.loadCases.map(loadCase => {
      if (!loadCase.id || caseIds.has(loadCase.id)) throw new Error('Invalid or repeated load case ID.');
      caseIds.add(loadCase.id);
      const regime = loadCaseStiffnessRegime(loadCase.id, model);
      const system =
        regime === 'ultimate_cracked'
          ? (ultCrackedSystem ??= assembleSystem('ultimate_cracked'))
          : regime === 'serviceability_cracked'
            ? (servCrackedSystem ??= assembleSystem('serviceability_cracked'))
            : (grossSystem ??= assembleSystem('uncracked'));
      const { members, sparse, solve } = system;
      const loads = new Float64Array(dofCount);
      for (const load of loadCase.nodalLoads) {
        const offset = nodeDofs.get(load.nodeId);
        if (offset === undefined || load.components.length !== 6 || !load.components.every(Number.isFinite)) {
          throw new Error('Invalid or disconnected nodal load.');
        }
        for (let i = 0; i < 6; i++) loads[offset + i] = loads[offset + i]! + load.components[i]!;
      }
      const displacement = solve(loads);
      let residuals = computeResiduals(sparse, displacement, loads);
      let maxLengthMm = 1000;
      for (let m = 0; m < members.length; m++) {
        if (members[m]!.length > maxLengthMm) maxLengthMm = members[m]!.length;
      }
      let forceScale = 1;
      let momentScale = 1000;
      for (let i = 0; i < loads.length; i++) {
        const av = Math.abs(loads[i]!);
        if (i % 6 < 3) { if (av > forceScale) forceScale = av; }
        else { if (av > momentScale) momentScale = av; }
      }
      momentScale = Math.max(momentScale, forceScale * maxLengthMm);
      const calcMaxFreeRes = (res: Float64Array) => {
        let m = 0;
        for (let k = 0; k < free.length; k++) {
          const index = free[k]!;
          const scale = index % 6 < 3 ? forceScale : momentScale;
          const v = Math.abs(res[index]!) / scale;
          if (v > m) m = v;
        }
        return m;
      };
      let normalizedFreeResidual = calcMaxFreeRes(residuals);
      for (let refIter = 0; refIter < 4 && Number.isFinite(normalizedFreeResidual) && normalizedFreeResidual > 5e-7; refIter++) {
        const negRes = new Float64Array(dofCount);
        for (let k = 0; k < free.length; k++) {
          const idx = free[k]!;
          negRes[idx] = -residuals[idx]!;
        }
        const delta = solve(negRes);
        for (let k = 0; k < free.length; k++) {
          const idx = free[k]!;
          displacement[idx]! += delta[idx]!;
        }
        residuals = computeResiduals(sparse, displacement, loads);
        normalizedFreeResidual = calcMaxFreeRes(residuals);
      }
      if (!Number.isFinite(normalizedFreeResidual) || normalizedFreeResidual > 1e-6) {
        throw new Error('The frame solution failed the free-degree equilibrium check.');
      }
      const outNodes = model.nodes.map((node, index) => {
        const base = index * 6;
        const r = node.restraints;
        return {
          id: node.id,
          displacement: [
            displacement[base]!, displacement[base + 1]!, displacement[base + 2]!,
            displacement[base + 3]!, displacement[base + 4]!, displacement[base + 5]!,
          ],
          reactions: [
            r[0] ? residuals[base]! : 0, r[1] ? residuals[base + 1]! : 0, r[2] ? residuals[base + 2]! : 0,
            r[3] ? residuals[base + 3]! : 0, r[4] ? residuals[base + 4]! : 0, r[5] ? residuals[base + 5]! : 0,
          ],
        };
      });
      const outMembers = new Array<{ id: string; lengthMm: number; startForces: number[]; endForces: number[] }>(members.length);
      for (let m = 0; m < members.length; m++) {
        const member = members[m]!;
        const dofs = member.dofs;
        const basis = member.basis;
        for (let blk = 0; blk < 12; blk += 3) {
          const d0 = displacement[dofs[blk]!]!;
          const d1 = displacement[dofs[blk + 1]!]!;
          const d2 = displacement[dofs[blk + 2]!]!;
          for (let ax = 0; ax < 3; ax++) {
            const b = basis[ax]!;
            localDispBuf[blk + ax] = b[0] * d0 + b[1] * d1 + b[2] * d2;
          }
        }
        const loc = member.local;
        const sf = new Array<number>(6);
        const ef = new Array<number>(6);
        for (let r = 0; r < 6; r++) {
          let sumS = 0;
          let sumE = 0;
          const offS = r * 12;
          const offE = (r + 6) * 12;
          for (let c = 0; c < 12; c++) {
            const v = localDispBuf[c]!;
            sumS += loc[offS + c]! * v;
            sumE += loc[offE + c]! * v;
          }
          sf[r] = sumS;
          ef[r] = sumE;
        }
        outMembers[m] = { id: member.id, lengthMm: member.length, startForces: sf, endForces: ef };
      }
      return {
        id: loadCase.id,
        normalizedFreeResidual,
        nodes: outNodes,
        members: outMembers,
      };
    }),
  };
}

